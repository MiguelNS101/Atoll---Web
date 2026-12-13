import smartRules from '../../../../spec/smart-rules.json';
import {
  exportBackupV2,
  mergeImportedBookmarks,
  parseBackupJson,
} from '../../core/backupJson';
import { exportNetscapeHtml, parseNetscapeHtml } from '../../core/netscapeHtml';
import { categorizeBookmark } from '../../core/smartCategorizer';
import type { Bookmark, IslandTab } from '../../core/types';
import { normalizeUrl } from '../../core/urlNormalizer';
import type { AtollDatabase, SyncOutboxEntry } from '../atollDb';
import { normalizeBookmarkTags } from './bookmarks';

export interface SmartOrganizerOptions {
  onlyPending?: boolean;
}

export interface SmartOrganizerResult {
  totalActive: number;
  analyzedCount: number;
  updatedCount: number;
  skippedCount: number;
}

export interface ImportNetscapeHtmlResult {
  addedCount: number;
  mergedCount: number;
  skippedInvalid: number;
}

export interface ImportBackupJsonResult {
  sourceVersion: 1 | 2;
  bookmarksAdded: number;
  bookmarksMerged: number;
  islandsImported: number;
  tabsImported: number;
  skipped: number;
}

export interface ExportNetscapeHtmlResult {
  filename: string;
  mimeType: 'text/html;charset=utf-8';
  content: string;
  count: number;
}

export interface ExportBackupJsonV2Result {
  filename: string;
  mimeType: 'application/json;charset=utf-8';
  content: string;
  counts: {
    islands: number;
    islandTabs: number;
    bookmarks: number;
  };
}

function makeUpsertOutboxEntry(
  entityType: SyncOutboxEntry['entityType'],
  entityId: string,
  updatedAt: number,
): SyncOutboxEntry {
  return {
    entityType,
    entityId,
    operation: 'upsert',
    updatedAt,
  };
}

function areStringArraysEqual(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

/**
 * Runs the 100% offline deterministic Smart Organizer across active bookmarks.
 * Always preserves custom folder paths (anything other than "" or default "Geral").
 * Persists changed bookmarks and syncOutbox entries atomically in a single transaction.
 */
export async function runSmartOrganizerUseCase(
  db: AtollDatabase,
  options: SmartOrganizerOptions = { onlyPending: true },
  nowMs: number = Date.now(),
): Promise<SmartOrganizerResult> {
  const onlyPending = options.onlyPending ?? true;

  return db.transaction('rw', db.bookmarks, db.syncOutbox, async () => {
    const allBookmarks = await db.bookmarks.toArray();
    const activeBookmarks = allBookmarks.filter((b) => b.deletedAt === null);
    const totalActive = activeBookmarks.length;

    const targets = onlyPending
      ? activeBookmarks.filter((b) => !b.aiCategorized || b.tags.length === 0)
      : activeBookmarks;

    const analyzedCount = targets.length;
    const skippedCount = totalActive - analyzedCount;
    let updatedCount = 0;

    for (const bookmark of targets) {
      let normalized;
      try {
        normalized = normalizeUrl(bookmark.url);
      } catch {
        continue;
      }

      const categorized = categorizeBookmark({
        normalizedUrl: normalized,
        title: bookmark.title,
        currentFolderPath: bookmark.folderPath,
        existingTags: bookmark.tags,
      });

      const trimmedFolder = bookmark.folderPath.trim();
      const hasCustomFolder =
        trimmedFolder.length > 0 && trimmedFolder !== smartRules.defaultFolder;
      const nextFolderPath = hasCustomFolder ? bookmark.folderPath : categorized.folderPath;
      const nextTags = normalizeBookmarkTags([...bookmark.tags, ...categorized.tags]);

      const changed =
        !bookmark.aiCategorized ||
        nextFolderPath !== bookmark.folderPath ||
        !areStringArraysEqual(nextTags, bookmark.tags) ||
        normalized.domain !== bookmark.domain ||
        normalized.subdomain !== bookmark.subdomain ||
        normalized.canonicalUrl !== bookmark.canonicalUrl;

      if (!changed) {
        continue;
      }

      const updatedBookmark: Bookmark = {
        ...bookmark,
        url: normalized.url,
        canonicalUrl: normalized.canonicalUrl,
        domain: normalized.domain,
        subdomain: normalized.subdomain,
        folderPath: nextFolderPath,
        tags: nextTags,
        aiCategorized: true,
        updatedAt: nowMs,
      };

      await db.bookmarks.put(updatedBookmark);
      await db.syncOutbox.put(makeUpsertOutboxEntry('bookmark', updatedBookmark.id, nowMs));
      updatedCount += 1;
    }

    return {
      totalActive,
      analyzedCount,
      updatedCount,
      skippedCount,
    };
  });
}

/**
 * Imports a Netscape Bookmark HTML file idempotently in a single Dexie transaction,
 * deduplicating by canonicalUrl and queuing all added/merged bookmarks in syncOutbox.
 */
export async function importNetscapeHtmlUseCase(
  db: AtollDatabase,
  htmlContent: string,
  nowMs: number = Date.now(),
): Promise<ImportNetscapeHtmlResult> {
  const parsed = parseNetscapeHtml(htmlContent, nowMs);

  return db.transaction('rw', db.bookmarks, db.syncOutbox, async () => {
    const allBookmarks = await db.bookmarks.toArray();
    const activeExisting = allBookmarks.filter((b) => b.deletedAt === null);

    const existingById = new Map<string, Bookmark>();
    for (const item of activeExisting) {
      existingById.set(item.id, item);
    }

    const incomingCanonicals = new Set<string>(
      parsed.bookmarks.map((b) => b.canonicalUrl),
    );

    const mergeResult = mergeImportedBookmarks(activeExisting, parsed.bookmarks, nowMs);

    for (const item of mergeResult.merged) {
      const isNew = !existingById.has(item.id);
      const isTouched = incomingCanonicals.has(item.canonicalUrl);
      if (!isNew && !isTouched) {
        continue;
      }

      const outboxTimestamp = isNew ? nowMs : item.updatedAt;
      await db.bookmarks.put(item);
      await db.syncOutbox.put(makeUpsertOutboxEntry('bookmark', item.id, outboxTimestamp));
    }

    return {
      addedCount: mergeResult.addedCount,
      mergedCount: mergeResult.updatedCount,
      skippedInvalid: parsed.skipped,
    };
  });
}

/**
 * Imports a BackupExportV2 JSON file or automatically migrates a legacy NullVault v1 JSON backup.
 * Executes atomically across islands, islandTabs, bookmarks, and syncOutbox.
 */
export async function importBackupJsonUseCase(
  db: AtollDatabase,
  jsonContent: string,
  nowMs: number = Date.now(),
): Promise<ImportBackupJsonResult> {
  const parsed = parseBackupJson(jsonContent, nowMs);

  return db.transaction(
    'rw',
    db.islands,
    db.islandTabs,
    db.bookmarks,
    db.syncOutbox,
    async () => {
      let skipped = parsed.skipped;

      // 1. Merge bookmarks idempotently by canonicalUrl
      const allBookmarks = await db.bookmarks.toArray();
      const activeExistingBookmarks = allBookmarks.filter((b) => b.deletedAt === null);
      const existingBookmarkIds = new Set(activeExistingBookmarks.map((b) => b.id));
      const incomingBookmarkCanonicals = new Set(
        parsed.bookmarks.filter((b) => b.deletedAt === null).map((b) => b.canonicalUrl),
      );

      const bookmarkMerge = mergeImportedBookmarks(
        activeExistingBookmarks,
        parsed.bookmarks,
        nowMs,
      );

      for (const item of bookmarkMerge.merged) {
        const isNew = !existingBookmarkIds.has(item.id);
        const isTouched = incomingBookmarkCanonicals.has(item.canonicalUrl);
        if (!isNew && !isTouched) {
          continue;
        }
        const outboxTimestamp = isNew ? nowMs : item.updatedAt;
        await db.bookmarks.put(item);
        await db.syncOutbox.put(makeUpsertOutboxEntry('bookmark', item.id, outboxTimestamp));
      }

      // 2. Import islands (upsert by id, preserving newest updatedAt on conflict)
      const existingIslands = await db.islands.toArray();
      const existingIslandsById = new Map(existingIslands.map((isl) => [isl.id, isl]));
      const validActiveIslandIds = new Set(
        existingIslands.filter((isl) => isl.deletedAt === null).map((isl) => isl.id),
      );

      let islandsImported = 0;

      for (const island of parsed.islands) {
        if (island.deletedAt !== null) {
          skipped += 1;
          continue;
        }

        const existing = existingIslandsById.get(island.id);
        if (!existing || island.updatedAt > existing.updatedAt) {
          await db.islands.put(island);
          await db.syncOutbox.put(makeUpsertOutboxEntry('island', island.id, nowMs));
          existingIslandsById.set(island.id, island);
          validActiveIslandIds.add(island.id);
          islandsImported += 1;
        } else if (existing.deletedAt === null) {
          validActiveIslandIds.add(existing.id);
        }
      }

      // 3. Import islandTabs (dedup active tabs by [islandId+canonicalUrl], skip orphan tabs)
      const existingTabs = await db.islandTabs.toArray();
      const existingTabsById = new Map<string, IslandTab>();
      const activeTabByCompositeKey = new Map<string, IslandTab>();

      for (const tab of existingTabs) {
        existingTabsById.set(tab.id, tab);
        if (tab.deletedAt === null) {
          activeTabByCompositeKey.set(`${tab.islandId}::${tab.canonicalUrl}`, tab);
        }
      }

      let tabsImported = 0;

      for (const tab of parsed.islandTabs) {
        if (tab.deletedAt !== null) {
          skipped += 1;
          continue;
        }

        if (!validActiveIslandIds.has(tab.islandId)) {
          skipped += 1;
          continue;
        }

        const compositeKey = `${tab.islandId}::${tab.canonicalUrl}`;
        const existingByKey = activeTabByCompositeKey.get(compositeKey);

        if (existingByKey) {
          if (tab.updatedAt > existingByKey.updatedAt) {
            const updatedTab: IslandTab = {
              ...tab,
              id: existingByKey.id,
              createdAt: existingByKey.createdAt,
            };
            await db.islandTabs.put(updatedTab);
            await db.syncOutbox.put(makeUpsertOutboxEntry('island_tab', updatedTab.id, nowMs));
            activeTabByCompositeKey.set(compositeKey, updatedTab);
            existingTabsById.set(updatedTab.id, updatedTab);
            tabsImported += 1;
          }
          continue;
        }

        const existingById = existingTabsById.get(tab.id);
        if (existingById && existingById.updatedAt >= tab.updatedAt) {
          continue;
        }

        await db.islandTabs.put(tab);
        await db.syncOutbox.put(makeUpsertOutboxEntry('island_tab', tab.id, nowMs));
        activeTabByCompositeKey.set(compositeKey, tab);
        existingTabsById.set(tab.id, tab);
        tabsImported += 1;
      }

      return {
        sourceVersion: parsed.sourceVersion,
        bookmarksAdded: bookmarkMerge.addedCount,
        bookmarksMerged: bookmarkMerge.updatedCount,
        islandsImported,
        tabsImported,
        skipped,
      };
    },
  );
}

/**
 * Exports all active bookmarks from Dexie as a standards-compliant Netscape HTML file.
 */
export async function exportNetscapeHtmlUseCase(
  db: AtollDatabase,
  nowMs: number = Date.now(),
): Promise<ExportNetscapeHtmlResult> {
  const allBookmarks = await db.bookmarks.toArray();
  const activeBookmarks = allBookmarks.filter((b) => b.deletedAt === null);
  const content = exportNetscapeHtml(activeBookmarks);

  return {
    filename: `atoll_bookmarks_${nowMs}.html`,
    mimeType: 'text/html;charset=utf-8',
    content,
    count: activeBookmarks.length,
  };
}

/**
 * Exports active islands, islandTabs, and bookmarks from Dexie as a strict BackupExportV2 JSON file.
 */
export async function exportBackupJsonV2UseCase(
  db: AtollDatabase,
  nowMs: number = Date.now(),
): Promise<ExportBackupJsonV2Result> {
  const [islands, islandTabs, bookmarks] = await Promise.all([
    db.islands.toArray(),
    db.islandTabs.toArray(),
    db.bookmarks.toArray(),
  ]);

  const payload = exportBackupV2({
    islands,
    islandTabs,
    bookmarks,
    exportedAt: nowMs,
    includeDeleted: false,
  });

  return {
    filename: `atoll_backup_v2_${nowMs}.json`,
    mimeType: 'application/json;charset=utf-8',
    content: JSON.stringify(payload, null, 2),
    counts: {
      islands: payload.islands.length,
      islandTabs: payload.islandTabs.length,
      bookmarks: payload.bookmarks.length,
    },
  };
}
