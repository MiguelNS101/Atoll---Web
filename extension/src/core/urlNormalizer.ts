import { parse as parseDomain } from 'tldts';
import smartRules from '../../../spec/smart-rules.json';

export interface NormalizedUrl {
  url: string;
  canonicalUrl: string;
  domain: string;
  subdomain: string;
  pathSegments: string[];
}

export interface ExtractedUrlResult {
  url: string | null;
  residualText: string;
}

const URL_IN_TEXT_REGEX = /https?:\/\/[^\s"'<>]+/i;
const SCHEME_PREFIX_REGEX = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//;

interface TrackingRuleSet {
  exact: Set<string>;
  prefixes: string[];
}

function buildTrackingRuleSet(patterns: readonly string[]): TrackingRuleSet {
  const exact = new Set<string>();
  const prefixes: string[] = [];

  for (const pattern of patterns) {
    const lower = pattern.toLowerCase();
    if (lower.endsWith('*')) {
      prefixes.push(lower.slice(0, -1));
    } else {
      exact.add(lower);
    }
  }

  return { exact, prefixes };
}

const TRACKING_RULES = buildTrackingRuleSet(smartRules.trackingParams);

function isTrackingParam(paramName: string): boolean {
  const lower = paramName.toLowerCase();
  if (TRACKING_RULES.exact.has(lower)) {
    return true;
  }
  for (const prefix of TRACKING_RULES.prefixes) {
    if (lower.startsWith(prefix)) {
      return true;
    }
  }
  return false;
}

function stripTrailingPunctuation(raw: string): string {
  let cleaned = raw;
  while (cleaned.length > 0) {
    const last = cleaned[cleaned.length - 1];
    if (
      last === '.' ||
      last === ',' ||
      last === ';' ||
      last === '!' ||
      last === '?' ||
      last === ':'
    ) {
      cleaned = cleaned.slice(0, -1);
      continue;
    }
    if (last === ')') {
      const opens = (cleaned.match(/\(/g) ?? []).length;
      const closes = (cleaned.match(/\)/g) ?? []).length;
      if (closes > opens) {
        cleaned = cleaned.slice(0, -1);
        continue;
      }
    }
    if (last === ']') {
      const opens = (cleaned.match(/\[/g) ?? []).length;
      const closes = (cleaned.match(/\]/g) ?? []).length;
      if (closes > opens) {
        cleaned = cleaned.slice(0, -1);
        continue;
      }
    }
    break;
  }
  return cleaned;
}

function cleanResidualText(text: string): string {
  return text
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[\s:\-–—|]+$/, '')
    .trim()
    .slice(0, 100);
}

/**
 * Extracts the first valid HTTP(S) URL from arbitrary shared text and returns
 * the cleaned residual text (max 100 chars) for title fallback in Direct Share.
 */
export function extractUrlFromText(rawText: string): ExtractedUrlResult {
  const match = URL_IN_TEXT_REGEX.exec(rawText);
  if (!match || match.index === undefined) {
    return {
      url: null,
      residualText: cleanResidualText(rawText),
    };
  }

  const rawMatch = match[0];
  const candidate = stripTrailingPunctuation(rawMatch);

  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return {
        url: null,
        residualText: cleanResidualText(rawText),
      };
    }

    const before = rawText.slice(0, match.index);
    const after = rawText.slice(match.index + rawMatch.length);
    return {
      url: candidate,
      residualText: cleanResidualText(`${before} ${after}`),
    };
  } catch {
    return {
      url: null,
      residualText: cleanResidualText(rawText),
    };
  }
}

/**
 * Deterministically normalizes a URL, strips tracking query parameters defined in
 * spec/smart-rules.json, sorts remaining query parameters lexicographically, and
 * extracts PSL-aware domain and subdomain via tldts.
 */
export function normalizeUrl(rawUrl: string): NormalizedUrl {
  const trimmed = rawUrl.trim();
  if (trimmed.length === 0) {
    throw new Error('URL cannot be empty');
  }

  const withScheme = SCHEME_PREFIX_REGEX.test(trimmed) ? trimmed : `https://${trimmed}`;
  const parsed = new URL(withScheme);

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Unsupported URL protocol: ${parsed.protocol}`);
  }

  // Filter out tracking parameters and sort remaining query parameters lexicographically
  const keptParams: Array<[string, string]> = [];
  parsed.searchParams.forEach((value, key) => {
    if (!isTrackingParam(key)) {
      keptParams.push([key, value]);
    }
  });

  keptParams.sort(([k1, v1], [k2, v2]) => {
    if (k1 < k2) return -1;
    if (k1 > k2) return 1;
    if (v1 < v2) return -1;
    if (v1 > v2) return 1;
    return 0;
  });

  const sortedSearchParams = new URLSearchParams();
  for (const [key, value] of keptParams) {
    sortedSearchParams.append(key, value);
  }
  const searchString = sortedSearchParams.toString();
  const normalizedSearch = searchString.length > 0 ? `?${searchString}` : '';

  // Remove trailing slash except when path is root '/'
  let normalizedPathname = parsed.pathname || '/';
  if (normalizedPathname.length > 1) {
    normalizedPathname = normalizedPathname.replace(/\/+$/, '') || '/';
  }

  // Remove empty '#' fragment while preserving real fragments (e.g. '#section-2')
  const normalizedHash = parsed.hash.length > 1 ? parsed.hash : '';

  const canonicalUrl = `${parsed.origin}${normalizedPathname}${normalizedSearch}${normalizedHash}`;

  const pathSegments = normalizedPathname
    .split('/')
    .filter((segment) => segment.length > 0);

  // Extract PSL-based domain and subdomain using tldts
  const psl = parseDomain(canonicalUrl, { allowPrivateDomains: false });
  const hostname = parsed.hostname.toLowerCase();

  let domain: string;
  let subdomain: string;

  if (psl.isIp || hostname === 'localhost' || !psl.domain) {
    domain = hostname;
    subdomain = '@';
  } else if (psl.domainWithoutSuffix === 'www' && psl.publicSuffix && !psl.subdomain) {
    domain = psl.publicSuffix.toLowerCase();
    subdomain = '@';
  } else {
    domain = psl.domain.toLowerCase();
    let rawSub = (psl.subdomain ?? '').toLowerCase();
    if (rawSub === 'www') {
      rawSub = '';
    } else if (rawSub.startsWith('www.')) {
      rawSub = rawSub.slice(4);
    }
    subdomain = rawSub.length > 0 ? rawSub : '@';
  }

  return {
    url: parsed.href,
    canonicalUrl,
    domain,
    subdomain,
    pathSegments,
  };
}

function capitalizeFirst(value: string): string {
  if (value.length === 0) return value;
  return value.charAt(0).toUpperCase() + value.slice(1);
}

/**
 * Infers a human-readable fallback title from the last non-empty path segment
 * combined with the registrable domain, or falls back to the capitalized domain.
 */
export function inferTitleFromUrl(normalized: NormalizedUrl): string {
  const lastSegment = normalized.pathSegments[normalized.pathSegments.length - 1];
  if (lastSegment) {
    let decoded = lastSegment;
    try {
      decoded = decodeURIComponent(lastSegment);
    } catch {
      decoded = lastSegment;
    }

    const humanSegment = decoded
      .replace(/[-_]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    if (humanSegment.length > 0) {
      return `${capitalizeFirst(humanSegment)} — ${normalized.domain}`;
    }
  }

  return capitalizeFirst(normalized.domain);
}
