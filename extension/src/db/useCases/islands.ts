import {
  getIslandBinding,
  markIslandAsOpening,
  markTabsAsParking,
  removeIslandBinding,
  setIslandBinding,
  unmarkIslandAsOpening,
  unmarkTabsAsParking,
} from '../../browser/islandSessionStore';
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

export interface RestoreIslandOptions {
  openingUnlockDelayMs?: number;
}

export interface RestoreIslandResult {
  openedCount: number;
  alreadyOpenCount: number;
  groupedNatively: boolean;
}

export interface ParkIslandOptions {
  nowMs?: number;
  unmarkDelayMs?: number;
}

export interface ParkIslandResult {
  closedCount: number;
  keptCount: number;
  removedClosedCount: number;
  updatedCount: number;
  hadLocalSession: boolean;
}

export type ParkOpenIslandTabsResult = ParkIslandResult;

function inferSessionMetaFromTabs(tabs: OpenBrowserTab[]): {
  browserGroupId: number | null;
  windowId: number | null;
} {
  let windowId: number | null = null;
  const groupIds = new Set<number>();

  for (const tab of tabs) {
    if (windowId === null && typeof tab.windowId === 'number' && tab.windowId >= 0) {
      windowId = tab.windowId;
    }
    if (typeof tab.groupId === 'number' && tab.groupId >= 0) {
      groupIds.add(tab.groupId);
    }
  }

  return {
    browserGroupId: groupIds.size === 1 ? Array.from(groupIds)[0] : null,
    windowId,
  };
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
  await removeIslandBinding(islandId);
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

export async function reorderIslandsUseCase(
  db: AtollDatabase,
  orderedIslandIds: string[],
  nowMs: number = Date.now(),
): Promise<void> {
  await db.transaction('rw', db.islands, db.syncOutbox, async () => {
    const activeIslands = (await db.islands.toArray())
      .filter((item) => item.deletedAt === null)
      .sort((a, b) => a.sortOrder - b.sortOrder || a.createdAt - b.createdAt);

    const byId = new Map(activeIslands.map((island) => [island.id, island]));
    const ordered: Island[] = [];
    const seen = new Set<string>();

    for (const id of orderedIslandIds) {
      const island = byId.get(id);
      if (island && !seen.has(id)) {
        seen.add(id);
        ordered.push(island);
      }
    }

    for (const island of activeIslands) {
      if (!seen.has(island.id)) {
        seen.add(island.id);
        ordered.push(island);
      }
    }

    for (let index = 0; index < ordered.length; index += 1) {
      const island = ordered[index];
      if (island.sortOrder !== index) {
        const updated: Island = {
          ...island,
          sortOrder: index,
          updatedAt: nowMs,
        };
        await db.islands.put(updated);
        await db.syncOutbox.put({
          entityType: 'island',
          entityId: island.id,
          operation: 'upsert',
          updatedAt: nowMs,
        });
      }
    }
  });
}

export const reorderIslands = reorderIslandsUseCase;

export interface MoveTabsToIslandResult {
  movedCount: number;
  mergedCount: number;
  affectedSourceIslandIds: string[];
  movedTabIds: string[];
  mergedSourceTabIds: string[];
}

/**
 * Moves one or more active tabs to `targetIslandId` inside a single Dexie transaction,
 * enforcing `(island_id, canonical_url)` uniqueness parity with Android Room:
 * - If `targetIslandId` already has an active tab with the same `canonicalUrl`,
 *   soft-deletes the source tab and updates the existing target tab.
 * - Recomputes sequential `sortOrder` (`0..N-1`) on target and all affected source islands.
 * - Enqueues every mutated record in `syncOutbox`.
 */
export async function moveTabsToIslandUseCase(
  db: AtollDatabase,
  tabIds: string[],
  targetIslandId: string,
  targetIndex?: number,
  nowMs: number = Date.now(),
): Promise<MoveTabsToIslandResult> {
  const uniqueRequestedIds = Array.from(new Set(tabIds.filter((id) => typeof id === 'string' && id.length > 0)));
  if (uniqueRequestedIds.length === 0) {
    return {
      movedCount: 0,
      mergedCount: 0,
      affectedSourceIslandIds: [],
      movedTabIds: [],
      mergedSourceTabIds: [],
    };
  }

  let movedCount = 0;
  let mergedCount = 0;
  const affectedSourceSet = new Set<string>();
  const movedTabIds: string[] = [];
  const mergedSourceTabIds: string[] = [];

  await db.transaction('rw', db.islands, db.islandTabs, db.syncOutbox, async () => {
    const targetIsland = await db.islands.get(targetIslandId);
    if (!targetIsland || targetIsland.deletedAt !== null) {
      throw new Error(`Island not found: ${targetIslandId}`);
    }

    const loadedTabs = await db.islandTabs.bulkGet(uniqueRequestedIds);
    const sourceTabs: IslandTab[] = [];
    for (const tab of loadedTabs) {
      if (tab && tab.deletedAt === null) {
        sourceTabs.push(tab);
      }
    }

    if (sourceTabs.length === 0) {
      return;
    }

    const currentTargetTabs = (
      await db.islandTabs.where('islandId').equals(targetIslandId).toArray()
    )
      .filter((item) => item.deletedAt === null)
      .sort((a, b) => a.sortOrder - b.sortOrder || a.createdAt - b.createdAt);

    const sameIslandMovedIdSet = new Set(
      sourceTabs.filter((t) => t.islandId === targetIslandId).map((t) => t.id),
    );

    const remainingTargetTabs: IslandTab[] = currentTargetTabs.filter(
      (t) => !sameIslandMovedIdSet.has(t.id),
    );

    const targetByCanonical = new Map<string, IslandTab>();
    for (const tab of remainingTargetTabs) {
      targetByCanonical.set(tab.canonicalUrl, tab);
    }

    const insertedTabs: IslandTab[] = [];
    const dirtyTabIds = new Set<string>();

    for (const sourceTab of sourceTabs) {
      if (sourceTab.islandId === targetIslandId) {
        insertedTabs.push(sourceTab);
        targetByCanonical.set(sourceTab.canonicalUrl, sourceTab);
        continue;
      }

      affectedSourceSet.add(sourceTab.islandId);
      const duplicateInTarget = targetByCanonical.get(sourceTab.canonicalUrl);

      if (duplicateInTarget && duplicateInTarget.id !== sourceTab.id) {
        // Soft-delete source tab to preserve Android Room partial unique index (island_id, canonical_url)
        const deletedSource: IslandTab = {
          ...sourceTab,
          deletedAt: nowMs,
          updatedAt: nowMs,
        };
        await db.islandTabs.put(deletedSource);
        await db.syncOutbox.put({
          entityType: 'island_tab',
          entityId: deletedSource.id,
          operation: 'delete',
          updatedAt: nowMs,
        });

        const mergedTarget: IslandTab = {
          ...duplicateInTarget,
          title:
            duplicateInTarget.title.trim().length > 0
              ? duplicateInTarget.title
              : sourceTab.title,
          faviconUrl: duplicateInTarget.faviconUrl ?? sourceTab.faviconUrl,
          isPinned: duplicateInTarget.isPinned || sourceTab.isPinned,
          updatedAt: nowMs,
        };
        targetByCanonical.set(mergedTarget.canonicalUrl, mergedTarget);
        const remIdx = remainingTargetTabs.findIndex((t) => t.id === mergedTarget.id);
        if (remIdx !== -1) {
          remainingTargetTabs[remIdx] = mergedTarget;
        } else {
          const insIdx = insertedTabs.findIndex((t) => t.id === mergedTarget.id);
          if (insIdx !== -1) {
            insertedTabs[insIdx] = mergedTarget;
          }
        }
        dirtyTabIds.add(mergedTarget.id);

        mergedCount += 1;
        mergedSourceTabIds.push(sourceTab.id);
      } else {
        const movedTab: IslandTab = {
          ...sourceTab,
          islandId: targetIslandId,
          updatedAt: nowMs,
        };
        targetByCanonical.set(movedTab.canonicalUrl, movedTab);
        insertedTabs.push(movedTab);
        dirtyTabIds.add(movedTab.id);

        movedCount += 1;
        movedTabIds.push(movedTab.id);
      }
    }

    const insertAt =
      targetIndex === undefined
        ? remainingTargetTabs.length
        : Math.max(0, Math.min(targetIndex, remainingTargetTabs.length));

    const finalTargetTabs = [
      ...remainingTargetTabs.slice(0, insertAt),
      ...insertedTabs,
      ...remainingTargetTabs.slice(insertAt),
    ];

    for (let index = 0; index < finalTargetTabs.length; index += 1) {
      const tab = finalTargetTabs[index];
      const mustWrite = dirtyTabIds.has(tab.id) || tab.sortOrder !== index;
      if (mustWrite) {
        const updated: IslandTab = {
          ...tab,
          sortOrder: index,
          updatedAt: nowMs,
        };
        await db.islandTabs.put(updated);
        await db.syncOutbox.put({
          entityType: 'island_tab',
          entityId: updated.id,
          operation: 'upsert',
          updatedAt: nowMs,
        });
      }
    }

    // Compact sortOrder sequentially in every affected source island
    for (const sourceIslandId of affectedSourceSet) {
      const sourceRemaining = (
        await db.islandTabs.where('islandId').equals(sourceIslandId).toArray()
      )
        .filter((item) => item.deletedAt === null)
        .sort((a, b) => a.sortOrder - b.sortOrder || a.createdAt - b.createdAt);

      for (let index = 0; index < sourceRemaining.length; index += 1) {
        const tab = sourceRemaining[index];
        if (tab.sortOrder !== index) {
          const updated: IslandTab = {
            ...tab,
            sortOrder: index,
            updatedAt: nowMs,
          };
          await db.islandTabs.put(updated);
          await db.syncOutbox.put({
            entityType: 'island_tab',
            entityId: updated.id,
            operation: 'upsert',
            updatedAt: nowMs,
          });
        }
      }
    }
  });

  return {
    movedCount,
    mergedCount,
    affectedSourceIslandIds: Array.from(affectedSourceSet),
    movedTabIds,
    mergedSourceTabIds,
  };
}

export const moveTabsToIsland = moveTabsToIslandUseCase;

export interface CreateIslandFromTabsResult extends MoveTabsToIslandResult {
  island: Island;
}

/**
 * Creates a new island (parked by default) and moves the selected tabs into it,
 * preserving their relative order and recording all mutations in `syncOutbox`.
 */
export async function createIslandFromTabsUseCase(
  db: AtollDatabase,
  name: string,
  colorToken: Island['colorToken'],
  tabIds: string[],
  nowMs: number = Date.now(),
): Promise<CreateIslandFromTabsResult> {
  const island = await createIslandUseCase(
    db,
    {
      name,
      colorToken,
      status: 'parked',
    },
    nowMs,
  );

  const moveResult = await moveTabsToIslandUseCase(db, tabIds, island.id, 0, nowMs);

  return {
    island,
    ...moveResult,
  };
}

export const createIslandFromTabs = createIslandFromTabsUseCase;

export interface RemoveTabsBatchResult {
  removedCount: number;
  affectedIslandIds: string[];
}

export async function removeTabsBatchUseCase(
  db: AtollDatabase,
  tabIds: string[],
  nowMs: number = Date.now(),
): Promise<RemoveTabsBatchResult> {
  const uniqueIds = Array.from(new Set(tabIds.filter((id) => typeof id === 'string' && id.length > 0)));
  if (uniqueIds.length === 0) {
    return { removedCount: 0, affectedIslandIds: [] };
  }

  let removedCount = 0;
  const affectedIslandSet = new Set<string>();

  await db.transaction('rw', db.islandTabs, db.syncOutbox, async () => {
    const loaded = await db.islandTabs.bulkGet(uniqueIds);
    for (const tab of loaded) {
      if (!tab || tab.deletedAt !== null) continue;
      affectedIslandSet.add(tab.islandId);
      await db.islandTabs.put({
        ...tab,
        deletedAt: nowMs,
        updatedAt: nowMs,
      });
      await db.syncOutbox.put({
        entityType: 'island_tab',
        entityId: tab.id,
        operation: 'delete',
        updatedAt: nowMs,
      });
      removedCount += 1;
    }

    for (const islandId of affectedIslandSet) {
      const remaining = (
        await db.islandTabs.where('islandId').equals(islandId).toArray()
      )
        .filter((item) => item.deletedAt === null)
        .sort((a, b) => a.sortOrder - b.sortOrder || a.createdAt - b.createdAt);

      for (let index = 0; index < remaining.length; index += 1) {
        const tab = remaining[index];
        if (tab.sortOrder !== index) {
          await db.islandTabs.put({
            ...tab,
            sortOrder: index,
            updatedAt: nowMs,
          });
          await db.syncOutbox.put({
            entityType: 'island_tab',
            entityId: tab.id,
            operation: 'upsert',
            updatedAt: nowMs,
          });
        }
      }
    }
  });

  return {
    removedCount,
    affectedIslandIds: Array.from(affectedIslandSet),
  };
}

export const removeTabsBatch = removeTabsBatchUseCase;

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
  const capturedTabMap: Record<string, number> = {};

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

    capturedTabMap[result.tab.id] = tab.tabId;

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

    await removeIslandBinding(targetIsland.id);

    if (capturedTabIds.length > 0) {
      await markTabsAsParking(capturedTabIds);
      try {
        await adapter.closeTabsSafely(capturedTabIds);
        closedCount = capturedTabIds.length;
      } finally {
        await unmarkTabsAsParking(capturedTabIds);
      }
    }
  } else if (targetIsland.status === 'active' && Object.keys(capturedTabMap).length > 0) {
    const existingBinding = await getIslandBinding(targetIsland.id);
    const inferred = inferSessionMetaFromTabs(uniqueBatchTabs);
    await setIslandBinding(targetIsland.id, {
      browserGroupId: inferred.browserGroupId ?? existingBinding?.browserGroupId ?? null,
      windowId: inferred.windowId ?? existingBinding?.windowId ?? null,
      tabMap: {
        ...(existingBinding?.tabMap ?? {}),
        ...capturedTabMap,
      },
    });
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

    const bucketTabMap: Record<string, number> = {};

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

      bucketTabMap[result.tab.id] = tab.tabId;

      if (result.status === 'created') {
        totalSaved += 1;
      } else {
        totalUpdated += 1;
      }
    }

    if (!options.closeAfterSave && Object.keys(bucketTabMap).length > 0) {
      const inferred = inferSessionMetaFromTabs(uniqueBatchTabs);
      await setIslandBinding(island.id, {
        browserGroupId: inferred.browserGroupId,
        windowId: inferred.windowId,
        tabMap: bucketTabMap,
      });
    }

    createdIslands.push(island);
    allCapturedTabIds.push(...bucketTabIds);
  }

  let closedCount = 0;
  if (options.closeAfterSave && allCapturedTabIds.length > 0) {
    const uniqueIdsToClose = Array.from(new Set(allCapturedTabIds));
    await markTabsAsParking(uniqueIdsToClose);
    try {
      await adapter.closeTabsSafely(uniqueIdsToClose);
      closedCount = uniqueIdsToClose.length;
    } finally {
      await unmarkTabsAsParking(uniqueIdsToClose);
    }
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
  options: RestoreIslandOptions = {},
): Promise<RestoreIslandResult> {
  const openingUnlockDelayMs = options.openingUnlockDelayMs ?? 400;
  const island = await db.islands.get(islandId);
  if (!island || island.deletedAt !== null) {
    throw new Error(`Island not found: ${islandId}`);
  }

  const islandTabs = (
    await db.islandTabs.where('islandId').equals(islandId).toArray()
  )
    .filter((item) => item.deletedAt === null)
    .sort((a, b) => a.sortOrder - b.sortOrder);

  const openTabs = adapter.getAllOpenTabs
    ? await adapter.getAllOpenTabs()
    : await adapter.getCurrentWindowTabs();
  const openTabByCanonical = new Map<string, OpenBrowserTab>();

  for (const openTab of openTabs) {
    try {
      const canonical = normalizeUrl(openTab.url).canonicalUrl;
      if (!openTabByCanonical.has(canonical)) {
        openTabByCanonical.set(canonical, openTab);
      }
    } catch {
      // Ignore non-normalizable URLs
    }
  }

  const alreadyOpenTabs: OpenBrowserTab[] = [];
  const missingTabs: Array<{ islandTabId: string; url: string; pinned?: boolean }> = [];
  const tabMap: Record<string, number> = {};

  for (const tab of islandTabs) {
    const existingOpenTab = openTabByCanonical.get(tab.canonicalUrl);
    if (existingOpenTab !== undefined) {
      alreadyOpenTabs.push(existingOpenTab);
      tabMap[tab.id] = existingOpenTab.tabId;
    } else {
      missingTabs.push({ islandTabId: tab.id, url: tab.url, pinned: tab.isPinned });
    }
  }

  let openedCount = 0;
  let groupedNatively = false;
  let resolvedGroupId: number | null = null;
  let resolvedWindowId: number | null = null;

  await markIslandAsOpening(island.id);
  try {
    if (missingTabs.length > 0) {
      const opened = await adapter.openTabsAsGroup(missingTabs, {
        title: island.name,
        colorToken: island.colorToken,
      });
      openedCount = opened.openedTabIds.length;
      groupedNatively = opened.groupedNatively;
      resolvedGroupId = opened.groupId ?? null;
      resolvedWindowId = opened.windowId ?? null;

      if (Array.isArray(opened.openedTabs) && opened.openedTabs.length > 0) {
        for (const entry of opened.openedTabs) {
          if (entry.islandTabId && Number.isInteger(entry.browserTabId)) {
            tabMap[entry.islandTabId] = entry.browserTabId;
          }
        }
      } else {
        const pairCount = Math.min(missingTabs.length, opened.openedTabIds.length);
        for (let i = 0; i < pairCount; i += 1) {
          const browserTabId = opened.openedTabIds[i];
          if (Number.isInteger(browserTabId)) {
            tabMap[missingTabs[i].islandTabId] = browserTabId;
          }
        }
      }
    } else if (alreadyOpenTabs.length > 0) {
      await adapter.focusTab(alreadyOpenTabs[0].tabId);
      const inferred = inferSessionMetaFromTabs(alreadyOpenTabs);
      resolvedGroupId = inferred.browserGroupId;
      resolvedWindowId = inferred.windowId;
    }

    await upsertIsland(
      db,
      {
        ...island,
        status: 'active',
      },
      nowMs,
    );

    if (Object.keys(tabMap).length > 0 || resolvedGroupId !== null) {
      await setIslandBinding(island.id, {
        browserGroupId: resolvedGroupId,
        windowId: resolvedWindowId,
        tabMap,
      });
    }
  } finally {
    if (openingUnlockDelayMs > 0) {
      await new Promise<void>((resolve) => setTimeout(resolve, openingUnlockDelayMs));
    }
    await unmarkIslandAsOpening(island.id);
  }

  return {
    openedCount,
    alreadyOpenCount: alreadyOpenTabs.length,
    groupedNatively,
  };
}

/**
 * Parks an active island safely:
 * 1. Reconciles live open browser tabs (by exact `browserTabId` binding first, then `canonicalUrl`).
 * 2. Protects remote/Android islands: if there is NO local session binding AND 0 open matching tabs,
 *    preserves 100% of saved tabs and only marks the island as `parked`.
 * 3. When a local session exists: soft-deletes tabs that were already closed by the user, updates
 *    URL/title/domain of tabs that navigated, locks `idsToClose` via `markTabsAsParking` BEFORE
 *    closing 100% of them via `closeTabsSafely`, marks the island `parked`, and clears the binding.
 */
export async function parkIslandUseCase(
  db: AtollDatabase,
  adapter: BrowserTabsAdapter,
  islandId: string,
  options: ParkIslandOptions = {},
): Promise<ParkIslandResult> {
  const nowMs = options.nowMs ?? Date.now();
  const unmarkDelayMs = options.unmarkDelayMs ?? 400;

  const island = await db.islands.get(islandId);
  if (!island || island.deletedAt !== null) {
    throw new Error(`Island not found: ${islandId}`);
  }

  const islandTabs = (
    await db.islandTabs.where('islandId').equals(islandId).toArray()
  )
    .filter((item) => item.deletedAt === null)
    .sort((a, b) => a.sortOrder - b.sortOrder);

  const binding = await getIslandBinding(islandId);
  const openTabs = adapter.getAllOpenTabs
    ? await adapter.getAllOpenTabs()
    : await adapter.getCurrentWindowTabs();

  const openByTabId = new Map<number, OpenBrowserTab>();
  const openByCanonical = new Map<string, OpenBrowserTab[]>();

  for (const openTab of openTabs) {
    openByTabId.set(openTab.tabId, openTab);
    try {
      const canonical = normalizeUrl(openTab.url).canonicalUrl;
      const list = openByCanonical.get(canonical) ?? [];
      list.push(openTab);
      openByCanonical.set(canonical, list);
    } catch {
      // Ignore non-web URLs
    }
  }

  const claimedOpenTabIds = new Set<number>();
  const matchedPairs: Array<{ islandTab: IslandTab; openTab: OpenBrowserTab }> = [];
  const unmatchedTabs: IslandTab[] = [];

  // Pass 1: exact browserTabId binding matches take priority (handles navigated URLs!)
  const pendingFallbackTabs: IslandTab[] = [];
  for (const islandTab of islandTabs) {
    const boundBrowserTabId = binding?.tabMap[islandTab.id];
    if (
      typeof boundBrowserTabId === 'number' &&
      !claimedOpenTabIds.has(boundBrowserTabId) &&
      openByTabId.has(boundBrowserTabId)
    ) {
      claimedOpenTabIds.add(boundBrowserTabId);
      matchedPairs.push({ islandTab, openTab: openByTabId.get(boundBrowserTabId)! });
    } else {
      pendingFallbackTabs.push(islandTab);
    }
  }

  // Pass 2: fallback canonicalUrl match for tabs without an active session binding
  for (const islandTab of pendingFallbackTabs) {
    const candidates = openByCanonical.get(islandTab.canonicalUrl) ?? [];
    const available = candidates.find((candidate) => !claimedOpenTabIds.has(candidate.tabId));
    if (available) {
      claimedOpenTabIds.add(available.tabId);
      matchedPairs.push({ islandTab, openTab: available });
    } else {
      unmatchedTabs.push(islandTab);
    }
  }

  const hadLocalSession = binding !== null || matchedPairs.length > 0;

  // Remote / Android island protection: never wipe saved tabs when there was no local session
  if (!hadLocalSession) {
    await upsertIsland(
      db,
      {
        ...island,
        status: 'parked',
      },
      nowMs,
    );
    return {
      closedCount: 0,
      keptCount: islandTabs.length,
      removedClosedCount: 0,
      updatedCount: 0,
      hadLocalSession: false,
    };
  }

  let removedClosedCount = 0;
  for (const missingTab of unmatchedTabs) {
    await softDeleteEntity(db, 'island_tab', missingTab.id, nowMs);
    removedClosedCount += 1;
  }

  let updatedCount = 0;
  const idsToCloseSet = new Set<number>();

  for (const { islandTab, openTab } of matchedPairs) {
    idsToCloseSet.add(openTab.tabId);
    try {
      const normalized = normalizeUrl(openTab.url);
      const rawTitle = openTab.title.trim();
      const urlChanged = islandTab.canonicalUrl !== normalized.canonicalUrl;
      const nextTitle =
        rawTitle.length > 0
          ? rawTitle
          : urlChanged
            ? inferTitleFromUrl(normalized)
            : islandTab.title;
      const nextFavicon =
        openTab.faviconUrl && openTab.faviconUrl.trim().length > 0
          ? openTab.faviconUrl
          : islandTab.faviconUrl;

      const changed =
        islandTab.url !== normalized.url ||
        islandTab.canonicalUrl !== normalized.canonicalUrl ||
        islandTab.title !== nextTitle ||
        islandTab.domain !== normalized.domain ||
        islandTab.faviconUrl !== nextFavicon;

      if (changed) {
        await upsertIslandTab(
          db,
          {
            ...islandTab,
            url: normalized.url,
            canonicalUrl: normalized.canonicalUrl,
            title: nextTitle,
            domain: normalized.domain,
            faviconUrl: nextFavicon,
            updatedAt: nowMs,
          },
          nowMs,
        );
        updatedCount += 1;
      }
    } catch {
      // Keep original saved metadata if the browser tab is on a non-web URL
    }
  }

  const idsToClose = Array.from(idsToCloseSet);

  // Critical: lock all closing tabIds BEFORE calling closeTabsSafely so tabs.onRemoved
  // ignores them and never deletes the parked tabs from Dexie / syncOutbox.
  if (idsToClose.length > 0) {
    await markTabsAsParking(idsToClose);
  }

  try {
    if (idsToClose.length > 0) {
      await adapter.closeTabsSafely(idsToClose);
    }

    await upsertIsland(
      db,
      {
        ...island,
        status: 'parked',
      },
      nowMs,
    );

    await removeIslandBinding(island.id);
  } finally {
    if (idsToClose.length > 0) {
      if (unmarkDelayMs > 0) {
        await new Promise<void>((resolve) => setTimeout(resolve, unmarkDelayMs));
      }
      await unmarkTabsAsParking(idsToClose);
    }
  }

  return {
    closedCount: idsToClose.length,
    keptCount: matchedPairs.length,
    removedClosedCount,
    updatedCount,
    hadLocalSession: true,
  };
}

export async function parkOpenIslandTabsUseCase(
  db: AtollDatabase,
  adapter: BrowserTabsAdapter,
  islandId: string,
  nowMs: number = Date.now(),
  options?: Omit<ParkIslandOptions, 'nowMs'>,
): Promise<ParkIslandResult> {
  return parkIslandUseCase(db, adapter, islandId, {
    nowMs,
    unmarkDelayMs: options?.unmarkDelayMs,
  });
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
