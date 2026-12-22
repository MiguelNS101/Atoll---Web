import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  clearIslandSessionStore,
  getIslandBinding,
  isTabMarkedAsParking,
  setIslandBinding,
} from '../../browser/islandSessionStore';
import {
  handleBrowserTabRemoved,
  handleBrowserTabUpdated,
} from '../../browser/liveIslandSync';
import {
  createWebExtensionTabsAdapter,
  type BrowserTabsAdapter,
  type OpenBrowserTab,
} from '../../browser/tabsAdapter';
import { createAtollDb, type AtollDatabase } from '../atollDb';
import {
  addTabToIslandUseCase,
  createIslandUseCase,
  parkIslandUseCase,
  restoreIslandUseCase,
} from '../useCases/islands';

const openedDatabases: AtollDatabase[] = [];

function createIsolatedDb(prefix: string): AtollDatabase {
  const db = createAtollDb(`${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);
  openedDatabases.push(db);
  return db;
}

const originalChrome = (globalThis as Record<string, unknown>).chrome;
const originalBrowser = (globalThis as Record<string, unknown>).browser;

beforeEach(async () => {
  await clearIslandSessionStore();
});

afterEach(async () => {
  await clearIslandSessionStore();

  if (originalChrome === undefined) {
    delete (globalThis as Record<string, unknown>).chrome;
  } else {
    (globalThis as Record<string, unknown>).chrome = originalChrome;
  }

  if (originalBrowser === undefined) {
    delete (globalThis as Record<string, unknown>).browser;
  } else {
    (globalThis as Record<string, unknown>).browser = originalBrowser;
  }

  while (openedDatabases.length > 0) {
    const db = openedDatabases.pop()!;
    db.close();
    await db.delete();
  }
});

describe('Live Island Binding & Park Flow', () => {
  it('1. manual tab close soft-deletes the bound island_tab in Dexie + syncOutbox while keeping others', async () => {
    const db = createIsolatedDb('atoll_live_manual_close');
    const island = await createIslandUseCase(
      db,
      { name: 'Pesquisa', colorToken: 'cyan', status: 'active' },
      1_000,
    );

    const t1 = (
      await addTabToIslandUseCase(
        db,
        island.id,
        { url: 'https://example.com/1', title: 'Tab 1', sourceDevice: 'pc' },
        1_010,
      )
    ).tab;
    const t2 = (
      await addTabToIslandUseCase(
        db,
        island.id,
        { url: 'https://example.com/2', title: 'Tab 2', sourceDevice: 'pc' },
        1_020,
      )
    ).tab;
    const t3 = (
      await addTabToIslandUseCase(
        db,
        island.id,
        { url: 'https://example.com/3', title: 'Tab 3', sourceDevice: 'pc' },
        1_030,
      )
    ).tab;

    await setIslandBinding(island.id, {
      browserGroupId: 55,
      windowId: 1,
      tabMap: {
        [t1.id]: 101,
        [t2.id]: 102,
        [t3.id]: 103,
      },
    });

    const deleted = await handleBrowserTabRemoved(db, 102, 2_000);
    expect(deleted).toBe(true);

    const reloaded1 = await db.islandTabs.get(t1.id);
    const reloaded2 = await db.islandTabs.get(t2.id);
    const reloaded3 = await db.islandTabs.get(t3.id);

    expect(reloaded1?.deletedAt).toBeNull();
    expect(reloaded2?.deletedAt).toBe(2_000);
    expect(reloaded3?.deletedAt).toBeNull();

    const outboxEntry = await db.syncOutbox.get(['island_tab', t2.id]);
    expect(outboxEntry?.operation).toBe('delete');
    expect(outboxEntry?.updatedAt).toBe(2_000);

    const bindingAfter = await getIslandBinding(island.id);
    expect(bindingAfter?.tabMap).toEqual({
      [t1.id]: 101,
      [t3.id]: 103,
    });
  });

  it('2. parkIslandUseCase reconciles closed tabs, updates navigated URLs, locks onRemoved, and closes 100% of remaining tabs', async () => {
    const db = createIsolatedDb('atoll_live_park_reconcile');
    const island = await createIslandUseCase(
      db,
      { name: 'Dev Sprint', colorToken: 'purple', status: 'parked' },
      1_000,
    );

    const t1 = (
      await addTabToIslandUseCase(
        db,
        island.id,
        { url: 'https://github.com/atoll/core', title: 'Core Repo', sourceDevice: 'pc' },
        1_010,
      )
    ).tab;
    const t2 = (
      await addTabToIslandUseCase(
        db,
        island.id,
        { url: 'https://docs.example.com/closed', title: 'Will Close', sourceDevice: 'pc' },
        1_020,
      )
    ).tab;
    const t3 = (
      await addTabToIslandUseCase(
        db,
        island.id,
        { url: 'https://developer.mozilla.org/en-US/', title: 'MDN Home', sourceDevice: 'pc' },
        1_030,
      )
    ).tab;

    let openTabs: OpenBrowserTab[] = [];
    let nextTabId = 201;
    const closedBatches: number[][] = [];
    const onRemovedResultsDuringPark: boolean[] = [];

    const mockAdapter: BrowserTabsAdapter = {
      supportsTabGroups: () => true,
      getCurrentWindowTabs: async () => [...openTabs],
      getAllOpenTabs: async () => [...openTabs],
      getCurrentWindowTabGroups: async () => [],
      getActiveTab: async () => openTabs[0] ?? null,
      openTab: async () => null,
      openTabsAsGroup: async (tabs) => {
        const openedTabIds: number[] = [];
        const openedTabs: Array<{ islandTabId?: string; browserTabId: number }> = [];
        for (let i = 0; i < tabs.length; i += 1) {
          const id = nextTabId++;
          openedTabIds.push(id);
          openedTabs.push({ islandTabId: tabs[i].islandTabId, browserTabId: id });
          openTabs.push({
            tabId: id,
            windowId: 1,
            url: tabs[i].url,
            title: '',
            faviconUrl: null,
            pinned: Boolean(tabs[i].pinned),
            active: false,
            groupId: 77,
            index: openTabs.length,
          });
        }
        return {
          openedTabIds,
          groupedNatively: true,
          openedTabs,
          groupId: 77,
          windowId: 1,
        };
      },
      focusTab: async () => {},
      closeTabsSafely: async (tabIds) => {
        closedBatches.push([...tabIds]);
        // Simulate real browser firing tabs.onRemoved while closing during Estacionar!
        for (const id of tabIds) {
          openTabs = openTabs.filter((t) => t.tabId !== id);
          const didDelete = await handleBrowserTabRemoved(db, id, 3_050);
          onRemovedResultsDuringPark.push(didDelete);
        }
      },
    };

    // Restore island -> binds t1->201, t2->202, t3->203
    const restored = await restoreIslandUseCase(db, mockAdapter, island.id, 2_000);
    expect(restored.openedCount).toBe(3);

    const bindingBeforePark = await getIslandBinding(island.id);
    expect(bindingBeforePark).toEqual({
      browserGroupId: 77,
      windowId: 1,
      tabMap: {
        [t1.id]: 201,
        [t2.id]: 202,
        [t3.id]: 203,
      },
    });

    // User closes tab 2 (202) without background listener firing, and navigates tab 3 (203)
    openTabs = openTabs
      .filter((tab) => tab.tabId !== 202)
      .map((tab) =>
        tab.tabId === 203
          ? {
              ...tab,
              url: 'https://web.dev/articles/pwa?utm_source=test',
              title: 'Web.dev PWA Guide',
            }
          : tab,
      );

    // Park the island
    const parkResult = await parkIslandUseCase(db, mockAdapter, island.id, {
      nowMs: 3_000,
      unmarkDelayMs: 0,
    });

    expect(parkResult).toEqual({
      closedCount: 2,
      keptCount: 2,
      removedClosedCount: 1,
      updatedCount: 1,
      hadLocalSession: true,
    });

    // Both remaining tabs were closed 100%, and tabs.onRemoved was locked/ignored for both!
    expect(closedBatches).toEqual([[201, 203]]);
    expect(onRemovedResultsDuringPark).toEqual([false, false]);
    expect(openTabs).toHaveLength(0);

    // Verify Dexie state: t2 deleted, t1 kept, t3 kept + URL/title/domain updated
    const reloadedIsland = await db.islands.get(island.id);
    const reloaded1 = await db.islandTabs.get(t1.id);
    const reloaded2 = await db.islandTabs.get(t2.id);
    const reloaded3 = await db.islandTabs.get(t3.id);

    expect(reloadedIsland?.status).toBe('parked');
    expect(reloaded1?.deletedAt).toBeNull();
    expect(reloaded2?.deletedAt).toBe(3_000);
    expect(reloaded3?.deletedAt).toBeNull();
    expect(reloaded3?.canonicalUrl).toBe('https://web.dev/articles/pwa');
    expect(reloaded3?.title).toBe('Web.dev PWA Guide');
    expect(reloaded3?.domain).toBe('web.dev');

    // Local session binding cleared & parking lock released
    expect(await getIslandBinding(island.id)).toBeNull();
    expect(await isTabMarkedAsParking(201)).toBe(false);
    expect(await isTabMarkedAsParking(203)).toBe(false);
  });

  it('3. protects remote/Android active islands (no local binding & 0 open tabs) from deleting saved tabs on park', async () => {
    const db = createIsolatedDb('atoll_live_remote_protect');
    const island = await createIslandUseCase(
      db,
      { name: 'Ilha do Android', colorToken: 'green', status: 'active' },
      1_000,
    );

    const t1 = (
      await addTabToIslandUseCase(
        db,
        island.id,
        { url: 'https://news.ycombinator.com', title: 'HN', sourceDevice: 'android-pixel' },
        1_010,
      )
    ).tab;
    const t2 = (
      await addTabToIslandUseCase(
        db,
        island.id,
        { url: 'https://kotlinlang.org', title: 'Kotlin', sourceDevice: 'android-pixel' },
        1_020,
      )
    ).tab;

    let closeCalled = false;
    const emptyBrowserAdapter: BrowserTabsAdapter = {
      supportsTabGroups: () => false,
      getCurrentWindowTabs: async () => [],
      getAllOpenTabs: async () => [],
      getCurrentWindowTabGroups: async () => [],
      getActiveTab: async () => null,
      openTab: async () => null,
      openTabsAsGroup: async () => ({ openedTabIds: [], groupedNatively: false }),
      focusTab: async () => {},
      closeTabsSafely: async () => {
        closeCalled = true;
      },
    };

    const result = await parkIslandUseCase(db, emptyBrowserAdapter, island.id, {
      nowMs: 4_000,
      unmarkDelayMs: 0,
    });

    expect(closeCalled).toBe(false);
    expect(result).toEqual({
      closedCount: 0,
      keptCount: 2,
      removedClosedCount: 0,
      updatedCount: 0,
      hadLocalSession: false,
    });

    const reloadedIsland = await db.islands.get(island.id);
    const reloaded1 = await db.islandTabs.get(t1.id);
    const reloaded2 = await db.islandTabs.get(t2.id);

    expect(reloadedIsland?.status).toBe('parked');
    expect(reloaded1?.deletedAt).toBeNull();
    expect(reloaded2?.deletedAt).toBeNull();
  });

  it('4a. closeTabsSafely creates 1 safety tab, ungroups it on Opera GX/Chrome, and closes 100% of island tabs in full window', async () => {
    const callLog: string[] = [];
    let allTabs = [
      { id: 301, windowId: 7, groupId: 42, url: 'https://a.example.com' },
      { id: 302, windowId: 7, groupId: 42, url: 'https://b.example.com' },
      { id: 303, windowId: 7, groupId: 42, url: 'https://c.example.com' },
    ];

    (globalThis as Record<string, unknown>).chrome = {
      runtime: { id: 'test-ext-id' },
      tabs: {
        query: async () => [...allTabs],
        create: async (props: Record<string, unknown>) => {
          callLog.push(`create:win=${String(props.windowId)}:active=${String(props.active)}`);
          // Simulate Opera GX inheriting groupId 42 on the newly created blank tab
          const created = {
            id: 999,
            windowId: Number(props.windowId),
            groupId: 42,
            url: 'opera://startpage',
          };
          allTabs.push(created);
          return created;
        },
        ungroup: async (tabIds: number | number[]) => {
          callLog.push(`ungroup:${Array.isArray(tabIds) ? tabIds.join(',') : String(tabIds)}`);
          const set = new Set(Array.isArray(tabIds) ? tabIds : [tabIds]);
          allTabs = allTabs.map((t) => (set.has(t.id) ? { ...t, groupId: -1 } : t));
        },
        remove: async (ids: number | number[]) => {
          callLog.push(`remove:${Array.isArray(ids) ? ids.join(',') : String(ids)}`);
          const set = new Set(Array.isArray(ids) ? ids : [ids]);
          allTabs = allTabs.filter((t) => !set.has(t.id));
        },
      },
    };

    const adapter = createWebExtensionTabsAdapter();
    await adapter.closeTabsSafely([301, 302, 303]);

    expect(callLog).toEqual([
      'create:win=7:active=true',
      'ungroup:999',
      'remove:301,302,303',
    ]);
    expect(allTabs).toEqual([
      { id: 999, windowId: 7, groupId: -1, url: 'opera://startpage' },
    ]);
  });

  it('4b. closeTabsSafely falls back to closing individually via Promise.allSettled when batch remove fails', async () => {
    const individualCalls: number[] = [];
    let allTabs = [
      { id: 401, windowId: 1, url: 'https://one.example.com' },
      { id: 402, windowId: 1, url: 'https://two.example.com' },
      { id: 499, windowId: 1, url: 'https://keep.example.com' },
    ];

    (globalThis as Record<string, unknown>).chrome = {
      runtime: { id: 'test-ext-id' },
      tabs: {
        query: async () => [...allTabs],
        remove: async (ids: number | number[]) => {
          if (Array.isArray(ids)) {
            throw new Error('No tab with id: 401');
          }
          individualCalls.push(ids);
          if (ids === 401) {
            throw new Error('Already closed');
          }
          allTabs = allTabs.filter((t) => t.id !== ids);
        },
      },
    };

    const adapter = createWebExtensionTabsAdapter();
    await adapter.closeTabsSafely([401, 402]);

    expect(individualCalls).toEqual([401, 402]);
    expect(allTabs.map((t) => t.id)).toEqual([401, 499]);
  });

  it('5. handleBrowserTabUpdated syncs live URL/title changes to Dexie + syncOutbox without leaking local session data', async () => {
    const db = createIsolatedDb('atoll_live_update');
    const island = await createIslandUseCase(
      db,
      { name: 'Leitura', colorToken: 'orange', status: 'active' },
      1_000,
    );
    const tab = (
      await addTabToIslandUseCase(
        db,
        island.id,
        { url: 'https://example.com/start', title: 'Start', sourceDevice: 'pc' },
        1_010,
      )
    ).tab;

    await setIslandBinding(island.id, {
      browserGroupId: 9,
      windowId: 2,
      tabMap: { [tab.id]: 505 },
    });

    const updated = await handleBrowserTabUpdated(
      db,
      505,
      { status: 'complete' },
      { url: 'https://example.com/article?utm_medium=social', title: 'Article Final' },
      2_500,
    );

    expect(updated).toBe(true);
    const reloaded = await db.islandTabs.get(tab.id);
    expect(reloaded?.canonicalUrl).toBe('https://example.com/article');
    expect(reloaded?.title).toBe('Article Final');
    expect(reloaded?.updatedAt).toBe(2_500);

    // Verify syncOutbox only contains valid schema-v2 entity types (never session bindings)
    const outbox = await db.syncOutbox.toArray();
    expect(outbox.every((item) => item.entityType === 'island' || item.entityType === 'island_tab')).toBe(
      true,
    );
  });
});
