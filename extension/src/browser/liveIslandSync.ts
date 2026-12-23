import { inferTitleFromUrl, normalizeUrl } from '../core/urlNormalizer';
import type { AtollDatabase } from '../db/atollDb';
import { getOrCreateDeviceId } from '../db/localSettings';
import { softDeleteEntity, upsertIslandTab } from '../db/outboxRepository';
import { addTabToIslandUseCase } from '../db/useCases/islands';
import {
  addTabToBinding,
  findBindingByBrowserGroupId,
  findBindingByBrowserTabId,
  getIslandBinding,
  isIslandMarkedAsOpening,
  isTabMarkedAsParking,
  markIslandAsOpening,
  markTabsAsParking,
  removeTabFromBinding,
  unmarkIslandAsOpening,
  unmarkTabsAsParking,
  type IslandSessionBinding,
} from './islandSessionStore';
import {
  getExtensionBrowserApi,
  webExtensionTabsAdapter,
  type BrowserTabsAdapter,
} from './tabsAdapter';

export const LIVE_ISLANDS_CHANNEL = 'atoll.islands.live';

export interface LiveTabCreatedInfo {
  id?: number;
  incognito?: boolean;
  groupId?: number | null;
  url?: string;
  pendingUrl?: string;
  title?: string;
  favIconUrl?: string;
  pinned?: boolean;
}

export interface LiveTabUpdateChangeInfo {
  status?: string;
  url?: string;
  title?: string;
  favIconUrl?: string;
  groupId?: number;
}

export interface LiveTabSnapshot {
  id?: number;
  incognito?: boolean;
  groupId?: number | null;
  url?: string;
  pendingUrl?: string;
  title?: string;
  favIconUrl?: string;
  pinned?: boolean;
}

export interface LiveSyncHandlerOptions {
  sourceDevice?: string;
  nowMs?: number;
}

const tabEventQueues = new Map<number, Promise<unknown>>();

function runWithTabLock<T>(tabId: number, fn: () => Promise<T>): Promise<T> {
  const prev = tabEventQueues.get(tabId) ?? Promise.resolve();
  const next = prev.then(fn, fn);
  const cleanup = next.then(
    () => {
      if (tabEventQueues.get(tabId) === cleanup) {
        tabEventQueues.delete(tabId);
      }
    },
    () => {
      if (tabEventQueues.get(tabId) === cleanup) {
        tabEventQueues.delete(tabId);
      }
    },
  );
  tabEventQueues.set(tabId, cleanup);
  return next;
}

export function notifyIslandsMutated(at: number = Date.now()): void {
  try {
    if (typeof BroadcastChannel !== 'undefined') {
      const channel = new BroadcastChannel(LIVE_ISLANDS_CHANNEL);
      channel.postMessage({ type: 'islands-mutated', at });
      channel.close();
    }
  } catch {
    // Ignore when BroadcastChannel is unavailable
  }
}

/**
 * Returns true ONLY for standard `http://` or `https://` web URLs (non-incognito),
 * ignoring internal browser pages (`chrome://`, `opera://`, `edge://`, `about:`,
 * `chrome-extension://`, `moz-extension://`) and empty strings.
 */
export function isTrackableWebUrl(url?: string, incognito?: boolean): url is string {
  if (incognito) {
    return false;
  }
  if (typeof url !== 'string') {
    return false;
  }
  const trimmed = url.trim();
  if (!/^https?:\/\//i.test(trimmed)) {
    return false;
  }
  try {
    const parsed = new URL(trimmed);
    return (
      (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
      parsed.hostname.length > 0
    );
  } catch {
    return false;
  }
}

async function resolveSourceDevice(explicit?: string): Promise<string> {
  if (explicit && explicit.trim().length > 0) {
    return explicit.trim();
  }
  try {
    return await getOrCreateDeviceId();
  } catch {
    return 'browser-extension';
  }
}

async function addBrowserTabToBoundIsland(
  db: AtollDatabase,
  islandId: string,
  browserTabId: number,
  url: string,
  meta: { title?: string; favIconUrl?: string; pinned?: boolean },
  nowMs: number,
  explicitSourceDevice?: string,
): Promise<boolean> {
  if (await isIslandMarkedAsOpening(islandId)) {
    return false;
  }

  const island = await db.islands.get(islandId);
  if (!island || island.deletedAt !== null || island.status !== 'active') {
    return false;
  }

  const sourceDevice = await resolveSourceDevice(explicitSourceDevice);
  const result = await addTabToIslandUseCase(
    db,
    island.id,
    {
      url,
      title: meta.title,
      faviconUrl: meta.favIconUrl ?? null,
      isPinned: Boolean(meta.pinned),
      sourceDevice,
    },
    nowMs,
  );

  await addTabToBinding(island.id, result.tab.id, browserTabId);
  return true;
}

/**
 * Handles `tabs.onCreated` for live-bound active islands:
 * - Ignores incognito tabs, ungrouped tabs, non-web URLs (e.g. `opera://startpage`),
 *   and islands currently locked in `openingIslandIds`.
 * - Adds new trackable web tabs opened inside a bound Tab Island / Tab Group
 *   directly into Dexie + `syncOutbox` and binds them in `islandSessionStore`.
 */
export async function handleBrowserTabCreated(
  db: AtollDatabase,
  tab: LiveTabCreatedInfo,
  options: LiveSyncHandlerOptions = {},
): Promise<boolean> {
  const browserTabId = tab.id;
  if (typeof browserTabId !== 'number' || !Number.isInteger(browserTabId)) {
    return false;
  }

  if (tab.incognito) {
    return false;
  }

  const groupId = tab.groupId;
  if (typeof groupId !== 'number' || !Number.isInteger(groupId) || groupId <= -1) {
    return false;
  }

  const nowMs = options.nowMs ?? Date.now();

  return runWithTabLock(browserTabId, async () => {
    if (await isTabMarkedAsParking(browserTabId)) {
      return false;
    }

    const groupMatch = await findBindingByBrowserGroupId(groupId);
    if (!groupMatch) {
      return false;
    }

    if (await isIslandMarkedAsOpening(groupMatch.islandId)) {
      return false;
    }

    const candidateUrl = tab.url || tab.pendingUrl;
    if (!isTrackableWebUrl(candidateUrl, tab.incognito)) {
      return false;
    }

    const alreadyMapped = Object.values(groupMatch.binding.tabMap).includes(browserTabId);
    if (alreadyMapped) {
      return false;
    }

    const added = await addBrowserTabToBoundIsland(
      db,
      groupMatch.islandId,
      browserTabId,
      candidateUrl,
      {
        title: tab.title,
        favIconUrl: tab.favIconUrl,
        pinned: tab.pinned,
      },
      nowMs,
      options.sourceDevice,
    );

    if (added) {
      notifyIslandsMutated(nowMs);
    }

    return added;
  });
}

/**
 * Handles `tabs.onRemoved` for live-bound active islands:
 * - Ignores tabs temporarily locked by `markTabsAsParking` (Estacionar flow)
 *   or belonging to islands currently in `openingIslandIds`.
 * - Otherwise soft-deletes the corresponding `island_tab` in Dexie + `syncOutbox`
 *   and removes it from the local session binding.
 */
export async function handleBrowserTabRemoved(
  db: AtollDatabase,
  browserTabId: number,
  nowMs: number = Date.now(),
): Promise<boolean> {
  if (!Number.isInteger(browserTabId)) {
    return false;
  }

  return runWithTabLock(browserTabId, async () => {
    if (await isTabMarkedAsParking(browserTabId)) {
      return false;
    }

    const found = await findBindingByBrowserTabId(browserTabId);
    if (!found) {
      return false;
    }

    if (await isIslandMarkedAsOpening(found.islandId)) {
      return false;
    }

    const island = await db.islands.get(found.islandId);
    const removedTabId = (await removeTabFromBinding(found.islandId, browserTabId)) ?? found.islandTabId;

    if (!island || island.deletedAt !== null || island.status !== 'active') {
      return false;
    }

    const existingTab = await db.islandTabs.get(removedTabId);
    if (!existingTab || existingTab.deletedAt !== null) {
      return false;
    }

    await softDeleteEntity(db, 'island_tab', removedTabId, nowMs);
    notifyIslandsMutated(nowMs);
    return true;
  });
}

/**
 * Handles `tabs.onUpdated` for live-bound active islands:
 * - Immediately ignores tabs in `parkingTabIds` or incognito tabs.
 * - Case A (`changeInfo.groupId !== undefined`): handles tabs dragged out of a bound
 *   active island (soft-delete + unbind) and/or dragged into a bound active island
 *   (add to island + bind).
 * - Case B (`changeInfo.status === 'complete'` or `changeInfo.url !== undefined`):
 *   - If already bound: updates `url`, `canonicalUrl`, `title`, `domain`, `faviconUrl`.
 *   - If not bound yet, but `tab.groupId > -1` matches a bound active island (e.g. `+`
 *     button -> Speed Dial -> navigated to web URL): adds and binds the tab automatically.
 */
export async function handleBrowserTabUpdated(
  db: AtollDatabase,
  browserTabId: number,
  changeInfo: LiveTabUpdateChangeInfo,
  tab?: LiveTabSnapshot,
  nowMs: number = Date.now(),
  options: Omit<LiveSyncHandlerOptions, 'nowMs'> = {},
): Promise<boolean> {
  if (!Number.isInteger(browserTabId)) {
    return false;
  }

  if (tab?.incognito) {
    return false;
  }

  return runWithTabLock(browserTabId, async () => {
    if (await isTabMarkedAsParking(browserTabId)) {
      return false;
    }

    let mutated = false;

    // Case A: Tab moved between Tab Groups / Tab Islands (drag in / drag out)
    if (changeInfo.groupId !== undefined) {
      const nextGroupId =
        typeof changeInfo.groupId === 'number'
          ? changeInfo.groupId
          : typeof tab?.groupId === 'number'
            ? tab.groupId
            : -1;

      const prevBinding = await findBindingByBrowserTabId(browserTabId);
      if (prevBinding && nextGroupId !== prevBinding.binding.browserGroupId) {
        if (!(await isIslandMarkedAsOpening(prevBinding.islandId))) {
          const prevIsland = await db.islands.get(prevBinding.islandId);
          if (prevIsland && prevIsland.deletedAt === null && prevIsland.status === 'active') {
            const removedIslandTabId =
              (await removeTabFromBinding(prevBinding.islandId, browserTabId)) ??
              prevBinding.islandTabId;
            const existingPrevTab = await db.islandTabs.get(removedIslandTabId);
            if (existingPrevTab && existingPrevTab.deletedAt === null) {
              await softDeleteEntity(db, 'island_tab', removedIslandTabId, nowMs);
              mutated = true;
            }
          }
        }
      }

      if (nextGroupId > -1) {
        const targetGroup = await findBindingByBrowserGroupId(nextGroupId);
        if (targetGroup && !(await isIslandMarkedAsOpening(targetGroup.islandId))) {
          const alreadyInTarget = Object.values(targetGroup.binding.tabMap).includes(
            browserTabId,
          );
          const candidateUrl = tab?.url || tab?.pendingUrl || changeInfo.url;
          if (!alreadyInTarget && isTrackableWebUrl(candidateUrl, tab?.incognito)) {
            const added = await addBrowserTabToBoundIsland(
              db,
              targetGroup.islandId,
              browserTabId,
              candidateUrl,
              {
                title: tab?.title ?? changeInfo.title,
                favIconUrl: tab?.favIconUrl ?? changeInfo.favIconUrl,
                pinned: tab?.pinned,
              },
              nowMs,
              options.sourceDevice,
            );
            if (added) {
              mutated = true;
            }
          }
        }
      }

      if (changeInfo.status !== 'complete' && changeInfo.url === undefined) {
        if (mutated) {
          notifyIslandsMutated(nowMs);
        }
        return mutated;
      }
    }

    // Case B: Navigation / load completion inside a bound active island
    const isLoadOrUrlEvent =
      changeInfo.status === 'complete' || changeInfo.url !== undefined;
    if (!isLoadOrUrlEvent) {
      if (mutated) {
        notifyIslandsMutated(nowMs);
      }
      return mutated;
    }

    const candidateUrl = tab?.url || changeInfo.url || tab?.pendingUrl;
    if (!isTrackableWebUrl(candidateUrl, tab?.incognito)) {
      if (mutated) {
        notifyIslandsMutated(nowMs);
      }
      return mutated;
    }

    const found = await findBindingByBrowserTabId(browserTabId);
    if (found) {
      if (await isIslandMarkedAsOpening(found.islandId)) {
        return mutated;
      }

      const island = await db.islands.get(found.islandId);
      if (!island || island.deletedAt !== null || island.status !== 'active') {
        return mutated;
      }

      const existingTab = await db.islandTabs.get(found.islandTabId);
      if (!existingTab || existingTab.deletedAt !== null) {
        return mutated;
      }

      let normalized;
      try {
        normalized = normalizeUrl(candidateUrl);
      } catch {
        return mutated;
      }

      const rawTitle = (tab?.title ?? changeInfo.title ?? '').trim();
      const urlChanged = existingTab.canonicalUrl !== normalized.canonicalUrl;
      const nextTitle =
        rawTitle.length > 0
          ? rawTitle
          : urlChanged
            ? inferTitleFromUrl(normalized)
            : existingTab.title;
      const rawFavicon = (tab?.favIconUrl ?? changeInfo.favIconUrl ?? '').trim();
      const nextFaviconUrl = rawFavicon.length > 0 ? rawFavicon : existingTab.faviconUrl;

      const hasChanged =
        existingTab.url !== normalized.url ||
        existingTab.canonicalUrl !== normalized.canonicalUrl ||
        existingTab.title !== nextTitle ||
        existingTab.domain !== normalized.domain ||
        existingTab.faviconUrl !== nextFaviconUrl;

      if (hasChanged) {
        await upsertIslandTab(
          db,
          {
            ...existingTab,
            url: normalized.url,
            canonicalUrl: normalized.canonicalUrl,
            title: nextTitle,
            domain: normalized.domain,
            faviconUrl: nextFaviconUrl,
            updatedAt: nowMs,
          },
          nowMs,
        );
        mutated = true;
      }
    } else {
      // Tab is not bound yet, but resides inside a bound active group (e.g. '+' button -> Speed Dial -> URL)
      const effectiveGroupId =
        typeof tab?.groupId === 'number'
          ? tab.groupId
          : typeof changeInfo.groupId === 'number'
            ? changeInfo.groupId
            : -1;

      if (effectiveGroupId > -1) {
        const groupMatch = await findBindingByBrowserGroupId(effectiveGroupId);
        if (groupMatch && !(await isIslandMarkedAsOpening(groupMatch.islandId))) {
          const added = await addBrowserTabToBoundIsland(
            db,
            groupMatch.islandId,
            browserTabId,
            candidateUrl,
            {
              title: tab?.title ?? changeInfo.title,
              favIconUrl: tab?.favIconUrl ?? changeInfo.favIconUrl,
              pinned: tab?.pinned,
            },
            nowMs,
            options.sourceDevice,
          );
          if (added) {
            mutated = true;
          }
        }
      }
    }

    if (mutated) {
      notifyIslandsMutated(nowMs);
    }

    return mutated;
  });
}

export interface SourceIslandBindingEntry {
  islandId: string;
  binding: IslandSessionBinding;
}

export interface SyncMovedTabsOptions {
  adapter?: BrowserTabsAdapter;
  mergedSourceTabIds?: string[];
  unlockDelayMs?: number;
}

export interface SyncMovedTabsResult {
  groupedInBrowser: number;
  closedInBrowser: number;
}

/**
 * Snapshot local session bindings for the provided island IDs right before moving tabs.
 */
export async function collectBindingsForIslands(
  islandIds: string[],
): Promise<SourceIslandBindingEntry[]> {
  const uniqueIds = Array.from(new Set(islandIds.filter((id) => id.length > 0)));
  const entries: SourceIslandBindingEntry[] = [];
  for (const islandId of uniqueIds) {
    const binding = await getIslandBinding(islandId);
    if (binding) {
      entries.push({ islandId, binding });
    }
  }
  return entries;
}

/**
 * Synchronizes real browser tabs after `moveTabsToIslandUseCase`:
 * - If the target island is Active with an open `browserGroupId`, temporarily locks all
 *   involved islands in `openingIslandIds`, moves the real browser tabs into that Tab Group
 *   (when supported), and transfers the `tabMap` entries in `islandSessionStore`.
 * - If the target island is Parked (no open browser group), detaches the moved tabs from
 *   the source binding and closes them safely under `markTabsAsParking` so `tabs.onRemoved`
 *   never deletes them from Atoll.
 * - Silent no-op outside extension runtimes (Web Preview) or when no local binding exists.
 */
export async function syncMovedTabsInBrowser(
  tabIds: string[],
  sourceBindings: SourceIslandBindingEntry[],
  targetIslandId: string,
  options: SyncMovedTabsOptions = {},
): Promise<SyncMovedTabsResult> {
  const tabIdSet = new Set(tabIds);
  const movedEntries: Array<{
    sourceIslandId: string;
    islandTabId: string;
    browserTabId: number;
  }> = [];

  for (const { islandId, binding } of sourceBindings) {
    if (islandId === targetIslandId) continue;
    for (const [islandTabId, browserTabId] of Object.entries(binding.tabMap)) {
      if (tabIdSet.has(islandTabId) && Number.isInteger(browserTabId)) {
        movedEntries.push({ sourceIslandId: islandId, islandTabId, browserTabId });
      }
    }
  }

  if (movedEntries.length === 0) {
    return { groupedInBrowser: 0, closedInBrowser: 0 };
  }

  const unlockDelayMs = options.unlockDelayMs ?? 400;
  const adapter = options.adapter ?? webExtensionTabsAdapter;
  const mergedSet = new Set(options.mergedSourceTabIds ?? []);
  const targetBinding = await getIslandBinding(targetIslandId);

  const transferEntries = movedEntries.filter((e) => !mergedSet.has(e.islandTabId));
  const mergedEntries = movedEntries.filter((e) => mergedSet.has(e.islandTabId));

  let groupedInBrowser = 0;
  let closedInBrowser = 0;

  if (
    targetBinding &&
    targetBinding.browserGroupId !== null &&
    targetBinding.browserGroupId > -1
  ) {
    const involvedIslandIds = Array.from(
      new Set([...movedEntries.map((e) => e.sourceIslandId), targetIslandId]),
    );

    for (const id of involvedIslandIds) {
      await markIslandAsOpening(id);
    }

    const mergedBrowserTabIds = Array.from(
      new Set(mergedEntries.map((e) => e.browserTabId)),
    );
    if (mergedBrowserTabIds.length > 0) {
      await markTabsAsParking(mergedBrowserTabIds);
    }

    try {
      const api = getExtensionBrowserApi();
      const transferBrowserTabIds = Array.from(
        new Set(transferEntries.map((e) => e.browserTabId)),
      );

      if (transferBrowserTabIds.length > 0 && typeof api?.tabs?.group === 'function') {
        try {
          await api.tabs.group({
            tabIds: transferBrowserTabIds,
            groupId: targetBinding.browserGroupId,
          });
          groupedInBrowser = transferBrowserTabIds.length;
        } catch {
          // Browser declined regrouping or tab was already closed
        }
      }

      for (const entry of transferEntries) {
        await removeTabFromBinding(entry.sourceIslandId, entry.browserTabId);
        await addTabToBinding(targetIslandId, entry.islandTabId, entry.browserTabId);
      }

      if (mergedBrowserTabIds.length > 0) {
        for (const entry of mergedEntries) {
          await removeTabFromBinding(entry.sourceIslandId, entry.browserTabId);
        }
        try {
          await adapter.closeTabsSafely(mergedBrowserTabIds);
          closedInBrowser = mergedBrowserTabIds.length;
        } catch {
          // Ignore close failures outside extension runtime
        }
      }
    } finally {
      if (unlockDelayMs > 0) {
        await new Promise<void>((resolve) => setTimeout(resolve, unlockDelayMs));
      }
      for (const id of involvedIslandIds) {
        await unmarkIslandAsOpening(id);
      }
      if (mergedBrowserTabIds.length > 0) {
        await unmarkTabsAsParking(mergedBrowserTabIds);
      }
    }

    notifyIslandsMutated();
    return { groupedInBrowser, closedInBrowser };
  }

  // Target island is Parked (no active browser group): detach from source and safely close
  const allBrowserTabIds = Array.from(
    new Set(movedEntries.map((e) => e.browserTabId)),
  );

  for (const entry of movedEntries) {
    await removeTabFromBinding(entry.sourceIslandId, entry.browserTabId);
  }

  if (allBrowserTabIds.length > 0) {
    await markTabsAsParking(allBrowserTabIds);
    try {
      await adapter.closeTabsSafely(allBrowserTabIds);
      closedInBrowser = allBrowserTabIds.length;
    } catch {
      // No-op in Web Preview or when browser tabs are already gone
    } finally {
      if (unlockDelayMs > 0) {
        await new Promise<void>((resolve) => setTimeout(resolve, unlockDelayMs));
      }
      await unmarkTabsAsParking(allBrowserTabIds);
    }
  }

  notifyIslandsMutated();
  return { groupedInBrowser, closedInBrowser };
}
