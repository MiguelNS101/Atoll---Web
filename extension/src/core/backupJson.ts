import smartRules from '../../../spec/smart-rules.json';
import { mergeBookmarkDuplicate } from './bookmarkMerge';
import { normalizeTag } from './smartCategorizer';
import type { BackupExportV2, Bookmark, ColorToken, Island, IslandStatus, IslandTab } from './types';
import { inferTitleFromUrl, normalizeUrl } from './urlNormalizer';
import { generateUuidV7 } from './uuidv7';

export interface ExportBackupV2Input {
  islands: Island[];
  islandTabs: IslandTab[];
  bookmarks: Bookmark[];
  exportedAt?: number;
  includeDeleted?: boolean;
}

export interface ParseBackupJsonResult {
  sourceVersion: 1 | 2;
  islands: Island[];
  islandTabs: IslandTab[];
  bookmarks: Bookmark[];
  skipped: number;
}

export interface MergeImportedBookmarksResult {
  merged: Bookmark[];
  addedCount: number;
  updatedCount: number;
}

const VALID_COLOR_TOKENS = new Set<ColorToken>([
  'blue',
  'purple',
  'green',
  'orange',
  'red',
  'cyan',
  'pink',
  'yellow',
]);

const VALID_ISLAND_STATUSES = new Set<IslandStatus>(['active', 'parked']);

function compareStrings(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function sanitizeTags(rawTags: unknown): string[] {
  const candidates: string[] = [];

  if (typeof rawTags === 'string') {
    for (const part of rawTags.split(',')) {
      candidates.push(part);
    }
  } else if (Array.isArray(rawTags)) {
    for (const item of rawTags) {
      if (typeof item === 'string') {
        candidates.push(item);
      }
    }
  }

  const result: string[] = [];
  const seen = new Set<string>();

  for (const raw of candidates) {
    if (result.length >= smartRules.limits.maxTagsPerBookmark) {
      break;
    }
    const normalized = normalizeTag(raw);
    if (normalized.length === 0 || seen.has(normalized)) {
      continue;
    }
    seen.add(normalized);
    result.push(normalized);
  }

  return result;
}

function toStrictIsland(item: Island): Island {
  return {
    id: item.id,
    name: item.name,
    colorToken: item.colorToken,
    icon: item.icon,
    status: item.status,
    sortOrder: item.sortOrder,
    isPinned: item.isPinned,
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
    deletedAt: item.deletedAt,
  };
}

function toStrictIslandTab(item: IslandTab): IslandTab {
  return {
    id: item.id,
    islandId: item.islandId,
    url: item.url,
    canonicalUrl: item.canonicalUrl,
    title: item.title,
    domain: item.domain,
    faviconUrl: item.faviconUrl,
    sortOrder: item.sortOrder,
    isPinned: item.isPinned,
    sourceDevice: item.sourceDevice,
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
    deletedAt: item.deletedAt,
  };
}

function toStrictBookmark(item: Bookmark): Bookmark {
  return {
    id: item.id,
    url: item.url,
    canonicalUrl: item.canonicalUrl,
    title: item.title,
    domain: item.domain,
    subdomain: item.subdomain,
    folderPath: item.folderPath,
    tags: [...item.tags],
    notes: item.notes,
    faviconUrl: item.faviconUrl,
    isFavorite: item.isFavorite,
    aiCategorized: item.aiCategorized,
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
    deletedAt: item.deletedAt,
  };
}

/**
 * Exports Atoll data into a strictly spec-compliant BackupExportV2 JSON structure.
 * By default filters tombstones (deletedAt !== null) and orphan islandTabs.
 */
export function exportBackupV2(data: ExportBackupV2Input): BackupExportV2 {
  const includeDeleted = data.includeDeleted ?? false;
  const exportedAt = data.exportedAt ?? Date.now();

  const filteredIslands = includeDeleted
    ? [...data.islands]
    : data.islands.filter((island) => island.deletedAt === null);

  const validIslandIds = new Set(filteredIslands.map((island) => island.id));

  const filteredTabs = includeDeleted
    ? [...data.islandTabs]
    : data.islandTabs.filter(
        (tab) => tab.deletedAt === null && validIslandIds.has(tab.islandId),
      );

  const filteredBookmarks = includeDeleted
    ? [...data.bookmarks]
    : data.bookmarks.filter((bookmark) => bookmark.deletedAt === null);

  const islands = filteredIslands
    .sort((a, b) => {
      if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
      if (a.createdAt !== b.createdAt) return a.createdAt - b.createdAt;
      return compareStrings(a.id, b.id);
    })
    .map(toStrictIsland);

  const islandTabs = filteredTabs
    .sort((a, b) => {
      const byIsland = compareStrings(a.islandId, b.islandId);
      if (byIsland !== 0) return byIsland;
      if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
      if (a.createdAt !== b.createdAt) return a.createdAt - b.createdAt;
      return compareStrings(a.id, b.id);
    })
    .map(toStrictIslandTab);

  const bookmarks = filteredBookmarks
    .sort((a, b) => {
      if (a.createdAt !== b.createdAt) return b.createdAt - a.createdAt;
      const byUrl = compareStrings(a.canonicalUrl, b.canonicalUrl);
      if (byUrl !== 0) return byUrl;
      return compareStrings(a.id, b.id);
    })
    .map(toStrictBookmark);

  return {
    schemaVersion: 2,
    exportedAt,
    islands,
    islandTabs,
    bookmarks,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asTimestamp(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? Math.floor(value)
    : fallback;
}

function asNullableTimestamp(value: unknown): number | null {
  if (value === null || value === undefined) {
    return null;
  }
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
    return Math.floor(value);
  }
  return null;
}

/**
 * Parses and normalizes either an Atoll BackupExportV2 JSON file (schemaVersion: 2)
 * or automatically migrates a legacy NullVault v1 JSON backup (version: 1).
 */
export function parseBackupJson(
  rawJson: string,
  nowMs: number = Date.now(),
): ParseBackupJsonResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch (err) {
    throw new Error(
      `Invalid backup JSON: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  if (!isRecord(parsed)) {
    throw new Error('Invalid backup JSON: root value must be an object');
  }

  // Atoll BackupExportV2
  if (parsed.schemaVersion === 2) {
    if (
      !Array.isArray(parsed.islands) ||
      !Array.isArray(parsed.islandTabs) ||
      !Array.isArray(parsed.bookmarks)
    ) {
      throw new Error(
        'Invalid BackupExportV2: islands, islandTabs, and bookmarks must be arrays',
      );
    }

    let skipped = 0;

    const islands: Island[] = [];
    for (const raw of parsed.islands) {
      if (!isRecord(raw) || typeof raw.id !== 'string' || typeof raw.name !== 'string') {
        skipped += 1;
        continue;
      }
      const colorToken =
        typeof raw.colorToken === 'string' && VALID_COLOR_TOKENS.has(raw.colorToken as ColorToken)
          ? (raw.colorToken as ColorToken)
          : 'blue';
      const status =
        typeof raw.status === 'string' && VALID_ISLAND_STATUSES.has(raw.status as IslandStatus)
          ? (raw.status as IslandStatus)
          : 'active';

      const createdAt = asTimestamp(raw.createdAt, nowMs);
      islands.push({
        id: raw.id,
        name: raw.name.trim() || 'Untitled Island',
        colorToken,
        icon: typeof raw.icon === 'string' && raw.icon.trim().length > 0 ? raw.icon : 'layers',
        status,
        sortOrder:
          typeof raw.sortOrder === 'number' && Number.isInteger(raw.sortOrder) && raw.sortOrder >= 0
            ? raw.sortOrder
            : islands.length,
        isPinned: Boolean(raw.isPinned),
        createdAt,
        updatedAt: asTimestamp(raw.updatedAt, createdAt),
        deletedAt: asNullableTimestamp(raw.deletedAt),
      });
    }

    const islandTabs: IslandTab[] = [];
    for (const raw of parsed.islandTabs) {
      if (
        !isRecord(raw) ||
        typeof raw.id !== 'string' ||
        typeof raw.islandId !== 'string' ||
        typeof raw.url !== 'string'
      ) {
        skipped += 1;
        continue;
      }

      let normalized;
      try {
        normalized = normalizeUrl(raw.url);
      } catch {
        skipped += 1;
        continue;
      }

      const createdAt = asTimestamp(raw.createdAt, nowMs);
      const rawTitle = typeof raw.title === 'string' ? raw.title.trim() : '';

      islandTabs.push({
        id: raw.id,
        islandId: raw.islandId,
        url: normalized.url,
        canonicalUrl: normalized.canonicalUrl,
        title: rawTitle.length > 0 ? rawTitle : inferTitleFromUrl(normalized),
        domain: normalized.domain,
        faviconUrl: typeof raw.faviconUrl === 'string' && raw.faviconUrl.length > 0 ? raw.faviconUrl : null,
        sortOrder:
          typeof raw.sortOrder === 'number' && Number.isInteger(raw.sortOrder) && raw.sortOrder >= 0
            ? raw.sortOrder
            : islandTabs.length,
        isPinned: Boolean(raw.isPinned),
        sourceDevice:
          typeof raw.sourceDevice === 'string' && raw.sourceDevice.trim().length > 0
            ? raw.sourceDevice
            : 'unknown',
        createdAt,
        updatedAt: asTimestamp(raw.updatedAt, createdAt),
        deletedAt: asNullableTimestamp(raw.deletedAt),
      });
    }

    const bookmarks: Bookmark[] = [];
    for (const raw of parsed.bookmarks) {
      if (!isRecord(raw) || typeof raw.url !== 'string') {
        skipped += 1;
        continue;
      }

      let normalized;
      try {
        normalized = normalizeUrl(raw.url);
      } catch {
        skipped += 1;
        continue;
      }

      const createdAt = asTimestamp(raw.createdAt, nowMs);
      const rawTitle = typeof raw.title === 'string' ? raw.title.trim() : '';
      const rawFolder = typeof raw.folderPath === 'string' ? raw.folderPath.trim() : '';

      bookmarks.push({
        id: typeof raw.id === 'string' && raw.id.length > 0 ? raw.id : generateUuidV7(),
        url: normalized.url,
        canonicalUrl: normalized.canonicalUrl,
        title: rawTitle.length > 0 ? rawTitle : inferTitleFromUrl(normalized),
        domain: normalized.domain,
        subdomain: normalized.subdomain,
        folderPath: rawFolder.length > 0 ? rawFolder : smartRules.defaultFolder,
        tags: sanitizeTags(raw.tags),
        notes: typeof raw.notes === 'string' ? raw.notes : '',
        faviconUrl: typeof raw.faviconUrl === 'string' && raw.faviconUrl.length > 0 ? raw.faviconUrl : null,
        isFavorite: Boolean(raw.isFavorite),
        aiCategorized: Boolean(raw.aiCategorized),
        createdAt,
        updatedAt: asTimestamp(raw.updatedAt, createdAt),
        deletedAt: asNullableTimestamp(raw.deletedAt),
      });
    }

    return {
      sourceVersion: 2,
      islands,
      islandTabs,
      bookmarks,
      skipped,
    };
  }

  // Legacy NullVault v1 Migration
  if (parsed.version === 1) {
    if (!Array.isArray(parsed.bookmarks)) {
      throw new Error('Invalid legacy NullVault v1 backup: bookmarks must be an array');
    }

    let skipped = 0;
    const bookmarks: Bookmark[] = [];

    for (const raw of parsed.bookmarks) {
      if (!isRecord(raw) || typeof raw.url !== 'string') {
        skipped += 1;
        continue;
      }

      let normalized;
      try {
        normalized = normalizeUrl(raw.url);
      } catch {
        skipped += 1;
        continue;
      }

      const tags = sanitizeTags(raw.tags);
      const createdAt = asTimestamp(raw.createdAt, nowMs);
      const rawTitle = typeof raw.title === 'string' ? raw.title.trim() : '';
      const rawFolder = typeof raw.folderPath === 'string' ? raw.folderPath.trim() : '';

      bookmarks.push({
        id: generateUuidV7(),
        url: normalized.url,
        canonicalUrl: normalized.canonicalUrl,
        title: rawTitle.length > 0 ? rawTitle : inferTitleFromUrl(normalized),
        domain: normalized.domain,
        subdomain: normalized.subdomain,
        folderPath: rawFolder.length > 0 ? rawFolder : smartRules.defaultFolder,
        tags,
        notes: typeof raw.notes === 'string' ? raw.notes : '',
        faviconUrl: typeof raw.faviconUrl === 'string' && raw.faviconUrl.length > 0 ? raw.faviconUrl : null,
        isFavorite: Boolean(raw.isFavorite),
        aiCategorized: tags.length > 0,
        createdAt,
        updatedAt: createdAt,
        deletedAt: null,
      });
    }

    return {
      sourceVersion: 1,
      islands: [],
      islandTabs: [],
      bookmarks,
      skipped,
    };
  }

  throw new Error(
    `Unsupported backup JSON version: expected schemaVersion 2 or legacy version 1`,
  );
}

/**
 * Idempotently merges an incoming batch of bookmarks into an existing collection:
 * deduplicates intra-batch duplicates first, then merges duplicates against active
 * existing records via mergeBookmarkDuplicate().
 */
export function mergeImportedBookmarks(
  existing: Bookmark[],
  incoming: Bookmark[],
  nowMs: number,
): MergeImportedBookmarksResult {
  // 1. Deduplicate incoming batch internally by canonicalUrl
  const dedupedIncoming: Bookmark[] = [];
  const incomingIndexByCanonical = new Map<string, number>();

  for (const item of incoming) {
    if (item.deletedAt !== null) {
      continue;
    }
    const existingBatchIdx = incomingIndexByCanonical.get(item.canonicalUrl);
    if (existingBatchIdx === undefined) {
      incomingIndexByCanonical.set(item.canonicalUrl, dedupedIncoming.length);
      dedupedIncoming.push(toStrictBookmark(item));
    } else {
      const mergedBatchItem = mergeBookmarkDuplicate(
        dedupedIncoming[existingBatchIdx],
        item,
        nowMs,
      );
      dedupedIncoming[existingBatchIdx] = toStrictBookmark(mergedBatchItem);
    }
  }

  // 2. Index active existing records by canonicalUrl (preserving deleted tombstones untouched)
  const merged: Bookmark[] = existing.map(toStrictBookmark);
  const activeIndexByCanonical = new Map<string, number>();

  for (let i = 0; i < merged.length; i += 1) {
    if (merged[i].deletedAt === null) {
      activeIndexByCanonical.set(merged[i].canonicalUrl, i);
    }
  }

  let addedCount = 0;
  let updatedCount = 0;

  // 3. Merge deduplicated incoming records into active existing collection
  for (const item of dedupedIncoming) {
    const existingIdx = activeIndexByCanonical.get(item.canonicalUrl);
    if (existingIdx !== undefined) {
      const updated = mergeBookmarkDuplicate(merged[existingIdx], item, nowMs);
      merged[existingIdx] = toStrictBookmark(updated);
      updatedCount += 1;
    } else {
      activeIndexByCanonical.set(item.canonicalUrl, merged.length);
      merged.push(toStrictBookmark(item));
      addedCount += 1;
    }
  }

  return {
    merged,
    addedCount,
    updatedCount,
  };
}
