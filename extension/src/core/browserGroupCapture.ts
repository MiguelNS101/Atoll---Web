import { parse as parseDomain } from 'tldts';
import {
  mapBrowserGroupColorToToken,
  UNGROUPED_TAB_GROUP_ID,
  type BrowserTab,
  type BrowserTabGroup,
  type IslandColorToken,
} from '../browser/tabsAdapter';
import { normalizeUrl } from './urlNormalizer';

export const UNGROUPED_BUCKET_LABEL = 'Abas soltas';

export interface CapturedTabBucket {
  /** Stable identifier for UI selection state (`group:<id>` or `ungrouped`). */
  key: string;
  /** Native browser groupId (>= 0) or `-1` for loose/ungrouped tabs. */
  groupId: number;
  /** True when this bucket contains tabs outside any native browser group (`groupId === -1`). */
  isUngrouped: boolean;
  /** True when the browser group provided a non-empty user title. */
  hasExplicitTitle: boolean;
  /** Initial suggested Atoll island name (editable in the capture modal). */
  suggestedName: string;
  /** Suggested Atoll color token mapped from the browser group's native color. */
  suggestedColorToken: IslandColorToken;
  /** Raw browser tabGroup metadata when exposed by the browser API. */
  browserGroup: BrowserTabGroup | null;
  /** Tabs belonging to this bucket, sorted in their original tab-bar order. */
  tabs: BrowserTab[];
}

const KNOWN_HOST_BRANDS: Record<string, string> = {
  'docs.google.com': 'Google Docs',
  'drive.google.com': 'Google Drive',
  'mail.google.com': 'Gmail',
  'calendar.google.com': 'Google Calendar',
  'meet.google.com': 'Google Meet',
  'developer.mozilla.org': 'MDN',
  'firebase.google.com': 'Firebase',
  'console.firebase.google.com': 'Firebase',
  'studio.firebase.google.com': 'Firebase',
  'aistudio.google.com': 'AI Studio',
};

const KNOWN_DOMAIN_BRANDS: Record<string, string> = {
  'github.com': 'GitHub',
  'gitlab.com': 'GitLab',
  'youtube.com': 'YouTube',
  'youtu.be': 'YouTube',
  'stackoverflow.com': 'Stack Overflow',
  'linkedin.com': 'LinkedIn',
  'whatsapp.com': 'WhatsApp',
  'chatgpt.com': 'ChatGPT',
  'openai.com': 'OpenAI',
  'reddit.com': 'Reddit',
  'notion.so': 'Notion',
  'notion.site': 'Notion',
  'figma.com': 'Figma',
  'discord.com': 'Discord',
  'twitch.tv': 'Twitch',
  'x.com': 'X',
  'twitter.com': 'X',
  'google.com': 'Google',
  'npmjs.com': 'npm',
  'vercel.com': 'Vercel',
  'supabase.com': 'Supabase',
  'spotify.com': 'Spotify',
  'netflix.com': 'Netflix',
  'wikipedia.org': 'Wikipedia',
  'amazon.com': 'Amazon',
  'amazon.com.br': 'Amazon',
  'mercadolivre.com.br': 'Mercado Livre',
  'trello.com': 'Trello',
  'linear.app': 'Linear',
  'slack.com': 'Slack',
  'claude.ai': 'Claude',
};

function capitalizeFirst(value: string): string {
  if (value.length === 0) return value;
  return value.charAt(0).toUpperCase() + value.slice(1);
}

function extractTabDomainInfo(rawUrl: string): { domain: string; fullHost: string } | null {
  try {
    const normalized = normalizeUrl(rawUrl);
    const fullHost =
      normalized.subdomain !== '@'
        ? `${normalized.subdomain}.${normalized.domain}`
        : normalized.domain;
    return {
      domain: normalized.domain,
      fullHost,
    };
  } catch {
    try {
      const parsed = new URL(rawUrl);
      const hostname = parsed.hostname.toLowerCase().replace(/^www\./, '');
      if (!hostname) return null;
      return { domain: hostname, fullHost: hostname };
    } catch {
      return null;
    }
  }
}

function formatBrandLabel(domain: string, uniformHost?: string | null): string {
  if (uniformHost && KNOWN_HOST_BRANDS[uniformHost]) {
    return KNOWN_HOST_BRANDS[uniformHost];
  }
  if (KNOWN_DOMAIN_BRANDS[domain]) {
    return KNOWN_DOMAIN_BRANDS[domain];
  }

  const psl = parseDomain(domain, { allowPrivateDomains: false });
  if (psl.domainWithoutSuffix && !psl.isIp) {
    return capitalizeFirst(psl.domainWithoutSuffix);
  }

  const firstLabel = domain.split('.')[0] ?? domain;
  return capitalizeFirst(firstLabel);
}

function inferGroupNameFromTabs(tabs: readonly BrowserTab[], fallbackNumber: number): string {
  const domainCounts = new Map<string, number>();
  const hostCounts = new Map<string, number>();

  for (const tab of tabs) {
    const info = extractTabDomainInfo(tab.url);
    if (!info) continue;

    domainCounts.set(info.domain, (domainCounts.get(info.domain) ?? 0) + 1);
    hostCounts.set(info.fullHost, (hostCounts.get(info.fullHost) ?? 0) + 1);
  }

  if (domainCounts.size === 0) {
    return `Ilha ${fallbackNumber}`;
  }

  // Pick the most frequent domain (preserving tab-bar order on ties)
  let topDomain = '';
  let topCount = -1;
  for (const [domain, count] of domainCounts.entries()) {
    if (count > topCount) {
      topDomain = domain;
      topCount = count;
    }
  }

  const uniformHost = hostCounts.size === 1 ? Array.from(hostCounts.keys())[0] : null;
  const label = formatBrandLabel(topDomain, uniformHost);

  if (domainCounts.size === 1) {
    return label.slice(0, 80);
  }

  return `Ilha • ${label}`.slice(0, 80);
}

function normalizeGroupId(groupId: number | null | undefined): number {
  return typeof groupId === 'number' && Number.isInteger(groupId) && groupId >= 0
    ? groupId
    : UNGROUPED_TAB_GROUP_ID;
}

/**
 * Pure partitioning of open browser tabs by native Tab Islands (Opera / Opera GX)
 * and Tab Groups (Chrome / Edge / Brave / Firefox), preserving tab-bar order.
 *
 * - Native groups (`groupId >= 0`) appear first in their exact left-to-right appearance order.
 * - Untitled groups (common in Opera GX Tab Islands) are auto-named using the dominant domain.
 * - Even when `groups` metadata is empty (e.g. browser denies `tabGroups.query`), tabs with
 *   distinct `groupId >= 0` are still cleanly partitioned into separate buckets.
 * - Loose tabs (`groupId === -1`, `null`, or `undefined`) are grouped into a single
 *   `"Abas soltas"` bucket at the end (when present).
 */
export function partitionTabsByBrowserGroup(
  tabs: readonly BrowserTab[],
  groups: readonly BrowserTabGroup[],
): CapturedTabBucket[] {
  if (tabs.length === 0) {
    return [];
  }

  const orderedTabs = tabs
    .map((tab, originalPos) => ({ tab, originalPos }))
    .sort((a, b) => {
      const idxDiff = (a.tab.index ?? a.originalPos) - (b.tab.index ?? b.originalPos);
      return idxDiff !== 0 ? idxDiff : a.originalPos - b.originalPos;
    })
    .map((entry) => entry.tab);

  const groupMetaById = new Map<number, BrowserTabGroup>();
  for (const group of groups) {
    if (typeof group.id === 'number' && group.id >= 0) {
      groupMetaById.set(group.id, group);
    }
  }

  const orderedGroupIds: number[] = [];
  const tabsByGroupId = new Map<number, BrowserTab[]>();
  const ungroupedTabs: BrowserTab[] = [];

  for (const tab of orderedTabs) {
    const groupId = normalizeGroupId(tab.groupId);
    if (groupId === UNGROUPED_TAB_GROUP_ID) {
      ungroupedTabs.push(tab);
      continue;
    }

    let bucketTabs = tabsByGroupId.get(groupId);
    if (!bucketTabs) {
      bucketTabs = [];
      tabsByGroupId.set(groupId, bucketTabs);
      orderedGroupIds.push(groupId);
    }
    bucketTabs.push(tab);
  }

  const buckets: CapturedTabBucket[] = [];

  orderedGroupIds.forEach((groupId, idx) => {
    const groupTabs = tabsByGroupId.get(groupId) ?? [];
    if (groupTabs.length === 0) {
      return;
    }

    const browserGroup = groupMetaById.get(groupId) ?? null;
    const explicitTitle = (browserGroup?.title ?? '').trim();
    const hasExplicitTitle = explicitTitle.length > 0;
    const suggestedName = hasExplicitTitle
      ? explicitTitle.slice(0, 80)
      : inferGroupNameFromTabs(groupTabs, idx + 1);

    buckets.push({
      key: `group:${groupId}`,
      groupId,
      isUngrouped: false,
      hasExplicitTitle,
      suggestedName,
      suggestedColorToken: mapBrowserGroupColorToToken(browserGroup?.color),
      browserGroup,
      tabs: groupTabs,
    });
  });

  if (ungroupedTabs.length > 0) {
    buckets.push({
      key: 'ungrouped',
      groupId: UNGROUPED_TAB_GROUP_ID,
      isUngrouped: true,
      hasExplicitTitle: false,
      suggestedName: UNGROUPED_BUCKET_LABEL,
      suggestedColorToken: 'blue',
      browserGroup: null,
      tabs: ungroupedTabs,
    });
  }

  return buckets;
}
