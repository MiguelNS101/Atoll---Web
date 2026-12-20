import type { BrowserTabsAdapter, OpenBrowserTab } from '../../browser/tabsAdapter';
import {
  parseIslandsImportJson,
  type IslandsImportRules,
} from '../../core/islandsTransfer';
import type { Island, IslandTab } from '../../core/types';
import { inferTitleFromUrl, normalizeUrl } from '../../core/urlNormalizer';
import { generateUuidV7, isValidUuidV7 } from '../../core/uuidv7';
import type { AtollDatabase } from '../atollDb';
import { softDeleteEntity, upsertIsland, upsertIslandTab } from '../outboxRepository';

export interface CreateIslandInput {
  name: string;
  colorToken?: Island['colorToken'];
  icon?: string;
  status?: Island['status'];
}

export type UpdateIslandPatch = Partial<
  Pick<Island, 'name' | 'colorToken' | 'icon' | 'status' | 'isPinned'>
>;

export interface AddTabToIslandInput {
  url: string;
  title?: string;
  faviconUrl?: string | null;
  isPinned?: boolean;
  sourceDevice: string;
}

export interface AddTabToIslandResult {
  tab: IslandTab;
  status: 'created' | 'updated';
}

export interface CaptureAndParkTabsOptions {
  islandId?: string;
  newIsland?: {
    name: string;
    colorToken: Island['colorToken'];
  };
  tabs: OpenBrowserTab[];
  closeAfterSave: boolean;
  sourceDevice: string;
}

export interface CaptureAndParkTabsResult {
  island: Island;
  savedCount: number;
  updatedCount: number;
  closedCount: number;
}

export interface RestoreIslandResult {
  openedCount: number;
  alreadyOpenCount: number;
  groupedNatively: boolean;
}

export interface ParkOpenIslandTabsResult {
  closedCount: number;
}

function validateIslandName(rawName: string): string {
  const trimmed = rawName.trim();
  if (trimmed.length === 0) {
    throw new Error('Island name cannot be empty');
  }
  if (trimmed.length > 80) {
    return trimmed.slice(0, 80);
  }
  return trimmed;
}

export async function createIslandUseCase(
  db: AtollDatabase,
  input: CreateIslandInput,
  nowMs: number = Date.now(),
): Promise<Island> {
  const name = validateIslandName(input.name);
  const existingIslands = (await db.islands.toArray()).filter((item) => item.deletedAt === null);
  const maxOrder = existingIslands.reduce(
    (max, item) => (item.sortOrder > max ? item.sortOrder : max),
    -1,
  );

  const island: Island = {
    id: generateUuidV7(nowMs),
    name,
    colorToken: input.colorToken ?? 'blue',
    icon: input.icon ?? 'layers',
    status: input.status ?? 'active',
    sortOrder: maxOrder + 1,
    isPinned: false,
    createdAt: nowMs,
    updatedAt: nowMs,
    deletedAt: null,
  };

  return upsertIsland(db, island, nowMs);
}

export async function updateIslandUseCase(
  db: AtollDatabase,
  islandId: string,
  patch: UpdateIslandPatch,
  nowMs: number = Date.now(),
): Promise<Island> {
  const existing = await db.islands.get(islandId);
  if (!existing || existing.deletedAt !== null) {
    throw new Error(`Island not found: ${islandId}`);
  }

  const nextName =
    patch.name !== undefined ? validateIslandName(patch.name) : existing.name;

  const updated: Island = {
    ...existing,
    ...patch,
    name: nextName,
    updatedAt: nowMs,
  };

  return upsertIsland(db, updated, nowMs);
}

export async function deleteIslandUseCase(
  db: AtollDatabase,
  islandId: string,
  nowMs: number = Date.now(),
): Promise<void> {
  await softDeleteEntity(db, 'island', islandId, nowMs);
}

export async function addTabToIslandUseCase(
  db: AtollDatabase,
  islandId: string,
  input: AddTabToIslandInput,
  nowMs: number = Date.now(),
): Promise<AddTabToIslandResult> {
  const island = await db.islands.get(islandId);
  if (!island || island.deletedAt !== null) {
    throw new Error(`Island not found: ${islandId}`);
  }

  const normalized = normalizeUrl(input.url);
  const explicitTitle = (input.title ?? '').trim();

  const matches = await db.islandTabs
    .where('[islandId+canonicalUrl]')
    .equals([islandId, normalized.canonicalUrl])
    .toArray();
  const activeExisting = matches.find((item) => item.deletedAt === null);

  if (activeExisting) {
    const updated: IslandTab = {
      ...activeExisting,
      url: normalized.url,
      title: explicitTitle.length > 0 ? explicitTitle : activeExisting.title,
      faviconUrl:
        input.faviconUrl !== undefined ? input.faviconUrl : activeExisting.faviconUrl,
      isPinned: input.isPinned !== undefined ? input.isPinned : activeExisting.isPinned,
      sourceDevice: input.sourceDevice,
      updatedAt: nowMs,
    };

    const saved = await upsertIslandTab(db, updated, nowMs);
    return { tab: saved, status: 'updated' };
  }

  const islandTabs = (
    await db.islandTabs.where('islandId').equals(islandId).toArray()
  ).filter((item) => item.deletedAt === null);

  const maxOrder = islandTabs.reduce(
    (max, item) => (item.sortOrder > max ? item.sortOrder : max),
    -1,
  );

  const created: IslandTab = {
    id: generateUuidV7(nowMs),
    islandId,
    url: normalized.url,
    canonicalUrl: normalized.canonicalUrl,
    title: explicitTitle.length > 0 ? explicitTitle : inferTitleFromUrl(normalized),
    domain: normalized.domain,
    faviconUrl: input.faviconUrl ?? null,
    sortOrder: maxOrder + 1,
    isPinned: Boolean(input.isPinned),
    sourceDevice: input.sourceDevice,
    createdAt: nowMs,
    updatedAt: nowMs,
    deletedAt: null,
  };

  const saved = await upsertIslandTab(db, created, nowMs);
  return { tab: saved, status: 'created' };
}

export async function removeTabFromIslandUseCase(
  db: AtollDatabase,
  tabId: string,
  nowMs: number = Date.now(),
): Promise<void> {
  await softDeleteEntity(db, 'island_tab', tabId, nowMs);
}

export async function reorderIslandTabsUseCase(
  db: AtollDatabase,
  islandId: string,
  orderedTabIds: string[],
  nowMs: number = Date.now(),
): Promise<void> {
  await db.transaction('rw', db.islandTabs, db.syncOutbox, async () => {
    const activeTabs = (
      await db.islandTabs.where('islandId').equals(islandId).toArray()
    )
      .filter((item) => item.deletedAt === null)
      .sort((a, b) => a.sortOrder - b.sortOrder);

    const byId = new Map(activeTabs.map((tab) => [tab.id, tab]));
    const ordered: IslandTab[] = [];
    const seen = new Set<string>();

    for (const id of orderedTabIds) {
      const tab = byId.get(id);
      if (tab && !seen.has(id)) {
        seen.add(id);
        ordered.push(tab);
      }
    }

    for (const tab of activeTabs) {
      if (!seen.has(tab.id)) {
        seen.add(tab.id);
        ordered.push(tab);
      }
    }

    for (let index = 0; index < ordered.length; index += 1) {
      const tab = ordered[index];
      if (tab.sortOrder !== index) {
        const updated: IslandTab = {
          ...tab,
          sortOrder: index,
          updatedAt: nowMs,
        };
        await db.islandTabs.put(updated);
        await db.syncOutbox.put({
          entityType: 'island_tab',
          entityId: tab.id,
          operation: 'upsert',
          updatedAt: nowMs,
        });
      }
    }
  });
}

export async function captureAndParkTabsUseCase(
  db: AtollDatabase,
  adapter: BrowserTabsAdapter,
  options: CaptureAndParkTabsOptions,
  nowMs: number = Date.now(),
): Promise<CaptureAndParkTabsResult> {
  let targetIsland: Island;

  if (options.newIsland) {
    targetIsland = await createIslandUseCase(
      db,
      {
        name: options.newIsland.name,
        colorToken: options.newIsland.colorToken,
        status: options.closeAfterSave ? 'parked' : 'active',
      },
      nowMs,
    );
  } else if (options.islandId) {
    const existing = await db.islands.get(options.islandId);
    if (!existing || existing.deletedAt !== null) {
      throw new Error(`Island not found: ${options.islandId}`);
    }
    targetIsland = existing;
  } else {
    throw new Error('Either islandId or newIsland must be provided');
  }

  // Deduplicate incoming tabs by canonicalUrl while preserving original order
  // and tracking all captured tabIds to close if closeAfterSave is enabled.
  const uniqueBatchTabs: OpenBrowserTab[] = [];
  const seenCanonicals = new Set<string>();
  const capturedTabIds: number[] = [];

  for (const tab of options.tabs) {
    let canonicalUrl: string;
    try {
      canonicalUrl = normalizeUrl(tab.url).canonicalUrl;
    } catch {
      continue;
    }

    capturedTabIds.push(tab.tabId);

    if (!seenCanonicals.has(canonicalUrl)) {
      seenCanonicals.add(canonicalUrl);
      uniqueBatchTabs.push(tab);
    }
  }

  let savedCount = 0;
  let updatedCount = 0;

  for (const tab of uniqueBatchTabs) {
    const result = await addTabToIslandUseCase(
      db,
      targetIsland.id,
      {
        url: tab.url,
        title: tab.title,
        faviconUrl: tab.faviconUrl,
        isPinned: tab.pinned,
        sourceDevice: options.sourceDevice,
      },
      nowMs,
    );

    if (result.status === 'created') {
      savedCount += 1;
    } else {
      updatedCount += 1;
    }
  }

  let closedCount = 0;

  if (options.closeAfterSave) {
    if (targetIsland.status !== 'parked') {
      targetIsland = await upsertIsland(
        db,
        {
          ...targetIsland,
          status: 'parked',
        },
        nowMs,
      );
    }

    if (capturedTabIds.length > 0) {
      await adapter.closeTabsSafely(capturedTabIds);
      closedCount = capturedTabIds.length;
    }
  }

  return {
    island: targetIsland,
    savedCount,
    updatedCount,
    closedCount,
  };
}

export interface CaptureGroupedBucketInput {
  name: string;
  colorToken: Island['colorToken'];
  tabs: OpenBrowserTab[];
}

export interface CaptureGroupedTabsOptions {
  buckets: CaptureGroupedBucketInput[];
  closeAfterSave: boolean;
  sourceDevice: string;
}

export interface CaptureGroupedTabsResult {
  islands: Island[];
  savedCount: number;
  updatedCount: number;
  closedCount: number;
}

/**
 * Captures multiple separated browser groups / islands into individual Atoll islands
 * (persisting every island + tab into Dexie + syncOutbox) and closes ONLY the selected
 * captured browser tab IDs in a single safe call when `closeAfterSave` is enabled.
 */
export async function captureGroupedTabsUseCase(
  db: AtollDatabase,
  adapter: BrowserTabsAdapter,
  options: CaptureGroupedTabsOptions,
  nowMs: number = Date.now(),
): Promise<CaptureGroupedTabsResult> {
  const createdIslands: Island[] = [];
  const allCapturedTabIds: number[] = [];
  let totalSaved = 0;
  let totalUpdated = 0;

  for (let i = 0; i < options.buckets.length; i += 1) {
    const bucket = options.buckets[i];
    if (bucket.tabs.length === 0) {
      continue;
    }

    const uniqueBatchTabs: OpenBrowserTab[] = [];
    const seenCanonicals = new Set<string>();
    const bucketTabIds: number[] = [];

    for (const tab of bucket.tabs) {
      let canonicalUrl: string;
      try {
        canonicalUrl = normalizeUrl(tab.url).canonicalUrl;
      } catch {
        continue;
      }

      bucketTabIds.push(tab.tabId);

      if (!seenCanonicals.has(canonicalUrl)) {
        seenCanonicals.add(canonicalUrl);
        uniqueBatchTabs.push(tab);
      }
    }

    if (uniqueBatchTabs.length === 0) {
      continue;
    }

    const timestamp = nowMs + i;
    const island = await createIslandUseCase(
      db,
      {
        name: bucket.name,
        colorToken: bucket.colorToken,
        status: options.closeAfterSave ? 'parked' : 'active',
      },
      timestamp,
    );

    for (const tab of uniqueBatchTabs) {
      const result = await addTabToIslandUseCase(
        db,
        island.id,
        {
          url: tab.url,
          title: tab.title,
          faviconUrl: tab.faviconUrl,
          isPinned: tab.pinned,
          sourceDevice: options.sourceDevice,
        },
        timestamp,
      );

      if (result.status === 'created') {
        totalSaved += 1;
      } else {
        totalUpdated += 1;
      }
    }

    createdIslands.push(island);
    allCapturedTabIds.push(...bucketTabIds);
  }

  let closedCount = 0;
  if (options.closeAfterSave && allCapturedTabIds.length > 0) {
    const uniqueIdsToClose = Array.from(new Set(allCapturedTabIds));
    await adapter.closeTabsSafely(uniqueIdsToClose);
    closedCount = uniqueIdsToClose.length;
  }

  return {
    islands: createdIslands,
    savedCount: totalSaved,
    updatedCount: totalUpdated,
    closedCount,
  };
}

export async function restoreIslandUseCase(
  db: AtollDatabase,
  adapter: BrowserTabsAdapter,
  islandId: string,
  nowMs: number = Date.now(),
): Promise<RestoreIslandResult> {
  const island = await db.islands.get(islandId);
  if (!island || island.deletedAt !== null) {
    throw new Error(`Island not found: ${islandId}`);
  }

  const islandTabs = (
    await db.islandTabs.where('islandId').equals(islandId).toArray()
  )
    .filter((item) => item.deletedAt === null)
    .sort((a, b) => a.sortOrder - b.sortOrder);

  const openTabs = await adapter.getCurrentWindowTabs();
  const openTabIdByCanonical = new Map<string, number>();

  for (const openTab of openTabs) {
    try {
      const canonical = normalizeUrl(openTab.url).canonicalUrl;
      if (!openTabIdByCanonical.has(canonical)) {
        openTabIdByCanonical.set(canonical, openTab.tabId);
      }
    } catch {
      // Ignore non-normalizable URLs
    }
  }

  const alreadyOpenTabIds: number[] = [];
  const missingTabs: Array<{ url: string; pinned?: boolean }> = [];

  for (const tab of islandTabs) {
    const openTabId = openTabIdByCanonical.get(tab.canonicalUrl);
    if (openTabId !== undefined) {
      alreadyOpenTabIds.push(openTabId);
    } else {
      missingTabs.push({ url: tab.url, pinned: tab.isPinned });
    }
  }

  let openedCount = 0;
  let groupedNatively = false;

  if (missingTabs.length > 0) {
    const opened = await adapter.openTabsAsGroup(missingTabs, {
      title: island.name,
      colorToken: island.colorToken,
    });
    openedCount = opened.openedTabIds.length;
    groupedNatively = opened.groupedNatively;
  } else if (alreadyOpenTabIds.length > 0) {
    await adapter.focusTab(alreadyOpenTabIds[0]);
  }

  await upsertIsland(
    db,
    {
      ...island,
      status: 'active',
    },
    nowMs,
  );

  return {
    openedCount,
    alreadyOpenCount: alreadyOpenTabIds.length,
    groupedNatively,
  };
}

export async function parkOpenIslandTabsUseCase(
  db: AtollDatabase,
  adapter: BrowserTabsAdapter,
  islandId: string,
  nowMs: number = Date.now(),
): Promise<ParkOpenIslandTabsResult> {
  const island = await db.islands.get(islandId);
  if (!island || island.deletedAt !== null) {
    throw new Error(`Island not found: ${islandId}`);
  }

  const islandTabs = (
    await db.islandTabs.where('islandId').equals(islandId).toArray()
  ).filter((item) => item.deletedAt === null);

  const islandCanonicals = new Set(islandTabs.map((tab) => tab.canonicalUrl));
  const openTabs = await adapter.getCurrentWindowTabs();

  const matchingTabIds: number[] = [];
  for (const openTab of openTabs) {
    try {
      const canonical = normalizeUrl(openTab.url).canonicalUrl;
      if (islandCanonicals.has(canonical)) {
        matchingTabIds.push(openTab.tabId);
      }
    } catch {
      // Ignore non-web URLs
    }
  }

  if (matchingTabIds.length > 0) {
    await adapter.closeTabsSafely(matchingTabIds);
  }

  await upsertIsland(
    db,
    {
      ...island,
      status: 'parked',
    },
    nowMs,
  );

  return {
    closedCount: matchingTabIds.length,
  };
}

export interface ImportIslandsResult {
  islandsImported: number;
  tabsImported: number;
  skipped: number;
}

/**
 * Imports islands & tabs from an `atoll-islands` v2 JSON file or a full Atoll `BackupExportV2`
 * JSON file inside a single atomic Dexie transaction, recording all created records in `syncOutbox`.
 *
 * - If an active island with the same `id` already exists locally, preserves it safely and
 *   appends only missing tabs (deduplicated by `canonicalUrl`).
 * - If an island `id` collides with a soft-deleted tombstone or is not a valid UUIDv7,
 *   generates a fresh UUIDv7 so existing sync tombstones are never corrupted.
 */
export async function importIslandsUseCase(
  db: AtollDatabase,
  jsonContent: string,
  rules?: IslandsImportRules,
  nowMs: number = Date.now(),
): Promise<ImportIslandsResult> {
  const parsed = parseIslandsImportJson(jsonContent, rules, nowMs);

  let islandsImported = 0;
  let tabsImported = 0;
  let skipped = parsed.skipped;

  await db.transaction('rw', db.islands, db.islandTabs, db.syncOutbox, async () => {
    const existingIslands = await db.islands.toArray();
    const existingTabs = await db.islandTabs.toArray();

    const existingIslandById = new Map<string, Island>(
      existingIslands.map((island) => [island.id, island]),
    );
    const existingTabIdSet = new Set<string>(existingTabs.map((tab) => tab.id));

    let nextIslandSortOrder =
      existingIslands
        .filter((island) => island.deletedAt === null)
        .reduce((max, island) => (island.sortOrder > max ? island.sortOrder : max), -1) + 1;

    // Group incoming tabs by their source islandId (already sorted by sortOrder ASC)
    const incomingTabsByIslandId = new Map<string, IslandTab[]>();
    for (const tab of parsed.islandTabs) {
      const list = incomingTabsByIslandId.get(tab.islandId) ?? [];
      list.push(tab);
      incomingTabsByIslandId.set(tab.islandId, list);
    }

    for (let idx = 0; idx < parsed.islands.length; idx += 1) {
      const importedIsland = parsed.islands[idx];
      const incomingTabs = incomingTabsByIslandId.get(importedIsland.id) ?? [];
      const existingIsland = existingIslandById.get(importedIsland.id);

      if (existingIsland && existingIsland.deletedAt === null) {
        // Safe merge: keep existing island intact and add only missing tabs by canonicalUrl
        const currentActiveTabs = existingTabs.filter(
          (tab) => tab.islandId === existingIsland.id && tab.deletedAt === null,
        );
        const existingCanonicals = new Set(currentActiveTabs.map((tab) => tab.canonicalUrl));
        let nextTabOrder =
          currentActiveTabs.reduce(
            (max, tab) => (tab.sortOrder > max ? tab.sortOrder : max),
            -1,
          ) + 1;

        for (const tab of incomingTabs) {
          if (existingCanonicals.has(tab.canonicalUrl)) {
            skipped += 1;
            continue;
          }

          const tabId =
            isValidUuidV7(tab.id) && !existingTabIdSet.has(tab.id)
              ? tab.id
              : generateUuidV7(nowMs);
          existingTabIdSet.add(tabId);
          existingCanonicals.add(tab.canonicalUrl);

          const tabRecord: IslandTab = {
            ...tab,
            id: tabId,
            islandId: existingIsland.id,
            sortOrder: nextTabOrder++,
            updatedAt: nowMs,
            deletedAt: null,
          };

          await db.islandTabs.put(tabRecord);
          await db.syncOutbox.put({
            entityType: 'island_tab',
            entityId: tabRecord.id,
            operation: 'upsert',
            updatedAt: nowMs,
          });
          existingTabs.push(tabRecord);
          tabsImported += 1;
        }
        continue;
      }

      // Create new island (fresh UUIDv7 if colliding with a tombstone or non-UUIDv7)
      const targetIslandId =
        isValidUuidV7(importedIsland.id) && !existingIslandById.has(importedIsland.id)
          ? importedIsland.id
          : generateUuidV7(nowMs);

      const islandRecord: Island = {
        ...importedIsland,
        id: targetIslandId,
        sortOrder: nextIslandSortOrder++,
        updatedAt: nowMs,
        deletedAt: null,
      };

      await db.islands.put(islandRecord);
      await db.syncOutbox.put({
        entityType: 'island',
        entityId: islandRecord.id,
        operation: 'upsert',
        updatedAt: nowMs,
      });
      existingIslandById.set(islandRecord.id, islandRecord);
      islandsImported += 1;

      const seenCanonicals = new Set<string>();
      let nextTabOrder = 0;

      for (const tab of incomingTabs) {
        if (seenCanonicals.has(tab.canonicalUrl)) {
          skipped += 1;
          continue;
        }
        seenCanonicals.add(tab.canonicalUrl);

        const tabId =
          isValidUuidV7(tab.id) && !existingTabIdSet.has(tab.id)
            ? tab.id
            : generateUuidV7(nowMs);
        existingTabIdSet.add(tabId);

        const tabRecord: IslandTab = {
          ...tab,
          id: tabId,
          islandId: targetIslandId,
          sortOrder: nextTabOrder++,
          updatedAt: nowMs,
          deletedAt: null,
        };

        await db.islandTabs.put(tabRecord);
        await db.syncOutbox.put({
          entityType: 'island_tab',
          entityId: tabRecord.id,
          operation: 'upsert',
          updatedAt: nowMs,
        });
        existingTabs.push(tabRecord);
        tabsImported += 1;
      }
    }
  });

  return {
    islandsImported,
    tabsImported,
    skipped,
  };
}
