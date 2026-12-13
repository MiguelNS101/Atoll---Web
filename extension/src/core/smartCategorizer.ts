import { parse as parseDomain } from 'tldts';
import smartRules from '../../../spec/smart-rules.json';
import type { NormalizedUrl } from './urlNormalizer';

export interface CategorizeBookmarkInput {
  normalizedUrl: NormalizedUrl;
  title: string;
  currentFolderPath?: string;
  existingTags?: string[];
}

export interface CategorizeBookmarkResult {
  folderPath: string;
  tags: string[];
  matchedCategoryId: string | null;
}

const HAS_UNICODE_LETTER_REGEX = /\p{L}/u;

const STOP_WORDS = new Set<string>([
  ...smartRules.stopWords.pt,
  ...smartRules.stopWords.en,
  ...smartRules.stopWords.technical,
].map((word) => word.normalize('NFC').toLowerCase()));

/**
 * Normalizes a single tag deterministically for TS <-> Kotlin parity:
 * Unicode NFC, lowercase, preserving Unicode letters and digits.
 */
export function normalizeTag(raw: string): string {
  return raw
    .normalize('NFC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}_-]+/gu, '-')
    .replace(/^-+|-+$/g, '');
}

/**
 * Tokenizes arbitrary text deterministically for keyword matching and dynamic tag extraction:
 * Unicode NFC, lowercase, keeping Unicode letters and digits ([\p{L}\p{N}]).
 */
export function tokenizeText(raw: string): string[] {
  const cleaned = raw
    .normalize('NFC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

  if (cleaned.length === 0) {
    return [];
  }

  return cleaned.split(/\s+/).filter((token) => token.length > 0);
}

function decodePathForTokens(pathSegments: readonly string[]): string {
  return pathSegments
    .map((segment) => {
      try {
        return decodeURIComponent(segment);
      } catch {
        return segment;
      }
    })
    .join(' ');
}

function domainMatchesRule(domain: string, fullHost: string, ruleDomain: string): boolean {
  const target = ruleDomain.toLowerCase();
  return (
    domain === target ||
    domain.endsWith(`.${target}`) ||
    fullHost === target ||
    fullHost.endsWith(`.${target}`)
  );
}

function extractDomainBase(domain: string): string | null {
  const psl = parseDomain(`https://${domain}`, { allowPrivateDomains: false });
  if (psl.isIp) {
    return null;
  }
  if (psl.domainWithoutSuffix) {
    return normalizeTag(psl.domainWithoutSuffix);
  }
  return null;
}

function extractFolderTag(folderPath: string): string | null {
  const segments = folderPath
    .split('/')
    .map((segment) => segment.trim())
    .filter((segment) => segment.length > 0);

  const lastSegment = segments[segments.length - 1];
  if (!lastSegment) {
    return null;
  }

  const normalized = normalizeTag(lastSegment);
  if (
    normalized.length === 0 ||
    normalized === 'geral' ||
    normalized.length < smartRules.limits.minFolderTagLength ||
    normalized.length > smartRules.limits.maxFolderTagLength
  ) {
    return null;
  }

  return normalized;
}

/**
 * Offline Smart Organizer: classifies a bookmark into a folder and builds up to 8
 * deterministic tags using spec/smart-rules.json as the single source of truth.
 */
export function categorizeBookmark(input: CategorizeBookmarkInput): CategorizeBookmarkResult {
  const { normalizedUrl, title, currentFolderPath, existingTags = [] } = input;
  const domain = normalizedUrl.domain.toLowerCase();
  const subdomain = normalizedUrl.subdomain.toLowerCase();
  const fullHost = subdomain !== '@' ? `${subdomain}.${domain}` : domain;

  const decodedPath = decodePathForTokens(normalizedUrl.pathSegments);
  const combinedTokens = tokenizeText(`${title} ${decodedPath}`);
  const combinedTokenSet = new Set<string>(combinedTokens);

  // Layer 1 — Category Rules: domain match takes precedence over keyword match
  let matchedCategory: (typeof smartRules.categories)[number] | null = null;

  for (const category of smartRules.categories) {
    if (category.domains.some((catDomain) => domainMatchesRule(domain, fullHost, catDomain))) {
      matchedCategory = category;
      break;
    }
  }

  if (!matchedCategory) {
    for (const category of smartRules.categories) {
      const matchedByKeyword = category.keywords.some((kw) =>
        combinedTokenSet.has(kw.normalize('NFC').toLowerCase()),
      );
      if (matchedByKeyword) {
        matchedCategory = category;
        break;
      }
    }
  }

  // Folder preservation rule: never overwrite an existing custom folderPath
  const trimmedCurrentFolder = (currentFolderPath ?? '').trim();
  const hasCustomFolder =
    trimmedCurrentFolder.length > 0 && trimmedCurrentFolder !== smartRules.defaultFolder;

  const folderPath = hasCustomFolder
    ? trimmedCurrentFolder
    : (matchedCategory?.folderName ?? smartRules.defaultFolder);

  // Layer 2 — Dynamic Tags
  const dynamicTags: string[] = [];

  // 2.1 Domain base (before public TLD) if length >= 3
  const domainBase = extractDomainBase(domain);
  if (domainBase && domainBase.length >= 3) {
    dynamicTags.push(domainBase);
  }

  // 2.2 Relevant subdomain if not '@' or 'www' and length >= 2
  if (subdomain !== '@' && subdomain !== 'www') {
    const subTag = normalizeTag(subdomain);
    if (subTag.length >= 2) {
      dynamicTags.push(subTag);
    }
  }

  // 2.3 Last segment of folderPath (normalized) within configured folder tag bounds (excluding 'geral')
  const folderTag = extractFolderTag(folderPath);
  if (folderTag) {
    dynamicTags.push(folderTag);
  }

  // 2.4 Up to maxDynamicKeywords (3) tokens from title + pathname
  const extractedKeywords: string[] = [];
  const seenKeywords = new Set<string>();

  for (const token of combinedTokens) {
    if (extractedKeywords.length >= smartRules.limits.maxDynamicKeywords) {
      break;
    }
    if (
      token.length < smartRules.limits.minKeywordLength ||
      token.length > smartRules.limits.maxKeywordLength
    ) {
      continue;
    }
    if (!HAS_UNICODE_LETTER_REGEX.test(token)) {
      continue;
    }
    if (STOP_WORDS.has(token)) {
      continue;
    }
    if (seenKeywords.has(token)) {
      continue;
    }
    seenKeywords.add(token);
    extractedKeywords.push(token);
  }

  dynamicTags.push(...extractedKeywords);

  // Deterministic merge: existingTags -> category.baseTags -> dynamicTags
  const orderedCandidates: string[] = [
    ...existingTags,
    ...(matchedCategory ? matchedCategory.baseTags : []),
    ...dynamicTags,
  ];

  const finalTags: string[] = [];
  const seenFinal = new Set<string>();

  for (const rawTag of orderedCandidates) {
    if (finalTags.length >= smartRules.limits.maxTagsPerBookmark) {
      break;
    }
    const normalized = normalizeTag(rawTag);
    if (normalized.length === 0 || seenFinal.has(normalized)) {
      continue;
    }
    seenFinal.add(normalized);
    finalTags.push(normalized);
  }

  return {
    folderPath,
    tags: finalTags,
    matchedCategoryId: matchedCategory ? matchedCategory.id : null,
  };
}
