import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import { createAtollDb, type AtollDatabase } from '../../db/atollDb';
import {
  addTabToIslandUseCase,
  captureAndParkTabsUseCase,
  captureGroupedTabsUseCase,
  createIslandUseCase,
  deleteIslandUseCase,
  removeTabFromIslandUseCase,
  reorderIslandTabsUseCase,
  restoreIslandUseCase,
} from '../../db/useCases/islands';
import type {
  BrowserTabsAdapter,
  OpenBrowserTab,
  OpenTabsAsGroupResult,
  TabGroupMeta,
} from '../tabsAdapter';

interface GroupedCallRecord {
  tabIds: number[];
  groupMeta: TabGroupMeta;
}

class MockBrowserTabsAdapter implements BrowserTabsAdapter {
  private readonly tabGroupsSupported: boolean;
  private nextTabId = 100;
  private nextGroupId = 1;

  public openTabs: OpenBrowserTab[] = [];
  public groupedCalls: GroupedCallRecord[] = [];
  public closedTabIds: number[] = [];
  public openedUrls: string[] = [];
  public focusedTabIds: number[] = [];
  public safeBlankTabsCreated = 0;

  constructor(options: { supportsTabGroups: boolean; initialTabs?: OpenBrowserTab[] }) {
    this.tabGroupsSupported = options.supportsTabGroups;
    if (options.initialTabs) {
      this.openTabs = options.initialTabs.map((t) => ({ ...t }));
      const maxId = this.openTabs.reduce((max, t) => (t.tabId > max ? t.tabId : max), 99);
      this.nextTabId = maxId + 1;
    }
  }

  supportsTabGroups(): boolean {
    return this.tabGroupsSupported;
  }

  async getCurrentWindowTabs(): Promise<OpenBrowserTab[]> {
    return this.openTabs
      .filter((t) => /^https?:\/\//i.test(t.url))
      .sort((a, b) => a.index - b.index)
      .map((t) => ({ ...t }));
  }

  async getCurrentWindowTabGroups() {
    return [];
  }

  async getActiveTab(): Promise<OpenBrowserTab | null> {
    const active = this.openTabs.find((t) => t.active && /^https?:\/\//i.test(t.url));
    return active ? { ...active } : null;
  }

  async openTab(
    url: string,
    options?: { active?: boolean; pinned?: boolean },
  ): Promise<number | null> {
    const tabId = this.nextTabId++;
    const active = options?.active ?? true;
    if (active) {
      for (const tab of this.openTabs) {
        tab.active = false;
      }
    }
    this.openTabs.push({
      tabId,
      windowId: 1,
      url,
      title: url,
      faviconUrl: null,
      pinned: Boolean(options?.pinned),
      active,
      groupId: null,
      index: this.openTabs.length,
    });
    this.openedUrls.push(url);
    return tabId;
  }

  async openTabsAsGroup(
    tabs: Array<{ url: string; pinned?: boolean }>,
    groupMeta: TabGroupMeta,
  ): Promise<OpenTabsAsGroupResult> {
    const openedTabIds: number[] = [];
    const unpinnedIds: number[] = [];

    for (const item of tabs) {
      const id = await this.openTab(item.url, { active: false, pinned: item.pinned });
      if (id !== null) {
        openedTabIds.push(id);
        if (!item.pinned) {
          unpinnedIds.push(id);
        }
      }
    }

    let groupedNatively = false;
    if (this.tabGroupsSupported && unpinnedIds.length > 0) {
      const groupId = this.nextGroupId++;
      for (const tab of this.openTabs) {
        if (unpinnedIds.includes(tab.tabId)) {
          tab.groupId = groupId;
        }
      }
      this.groupedCalls.push({
        tabIds: [...unpinnedIds],
        groupMeta: { ...groupMeta },
      });
      groupedNatively = true;
    }

    return { openedTabIds, groupedNatively };
  }

  async focusTab(tabId: number): Promise<void> {
    this.focusedTabIds.push(tabId);
    for (const tab of this.openTabs) {
      tab.active = tab.tabId === tabId;
    }
  }

  async closeTabsSafely(tabIds: number[]): Promise<void> {
    const toClose = new Set(tabIds);
    const remaining = this.openTabs.filter((t) => !toClose.has(t.tabId));

    if (remaining.length === 0) {
      // Simulate creating a safe blank tab so the browser window stays alive
      this.safeBlankTabsCreated += 1;
      const blankId = this.nextTabId++;
      this.openTabs.push({
        tabId: blankId,
        windowId: 1,
        url: 'about:blank',
        title: 'New Tab',
        faviconUrl: null,
        pinned: false,
        active: true,
        groupId: null,
        index: this.openTabs.length,
      });
    }

    this.closedTabIds.push(...tabIds);
    this.openTabs = this.openTabs.filter((t) => !toClose.has(t.tabId));
  }
}

const openedDatabases: AtollDatabase[] = [];

function createTestDb(): AtollDatabase {
  const db = createAtollDb(`atoll_m22_${Math.random().toString(36).slice(2)}`);
  openedDatabases.push(db);
  return db;
}

function buildTwentyTwoTabsWithTwoDuplicates(): OpenBrowserTab[] {
  const tabs: OpenBrowserTab[] = [];
  for (let i = 1; i <= 20; i += 1) {
    tabs.push({
      tabId: i,
      windowId: 1,
      url: `https://docs.example.com/section-${i}`,
      title: `Section ${i}`,
      faviconUrl: null,
      pinned: false,
      active: i === 1,
      groupId: null,
      index: i - 1,
    });
  }

  // Add 2 duplicates with tracking params (total 22 open tabs)
  tabs.push({
    tabId: 21,
    windowId: 1,
    url: 'https://docs.example.com/section-1?utm_source=test',
    title: 'Section 1 Duplicate',
    faviconUrl: null,
    pinned: false,
    active: false,
    groupId: null,
    index: 20,
  });
  tabs.push({
    tabId: 22,
    windowId: 1,
    url: 'https://docs.example.com/section-2/?utm_source=test',
    title: 'Section 2 Duplicate',
    faviconUrl: null,
    pinned: false,
    active: false,
    groupId: null,
    index: 21,
  });

  return tabs;
}

afterEach(async () => {
  while (openedDatabases.length > 0) {
    const db = openedDatabases.pop()!;
    db.close();
    await db.delete();
  }
});

describe('Islands Workflow (M2.2)', () => {
  it('1. Parks and restores 20 tabs WITH native tabGroups (Chrome/Brave) while keeping window alive', async () => {
    const db = createTestDb();
    const initialTabs = buildTwentyTwoTabsWithTwoDuplicates();
    const adapter = new MockBrowserTabsAdapter({
      supportsTabGroups: true,
      initialTabs,
    });

    const t1 = 1735800000000;
    const captureResult = await captureAndParkTabsUseCase(
      db,
      adapter,
      {
        newIsland: { name: 'Sprint Dev', colorToken: 'cyan' },
        tabs: initialTabs,
        closeAfterSave: true,
        sourceDevice: 'pc-chrome',
      },
      t1,
    );

    expect(captureResult.savedCount).toBe(20);
    expect(captureResult.updatedCount).toBe(0);
    expect(captureResult.closedCount).toBe(22);
    expect(captureResult.island.status).toBe('parked');

    // Exactly 20 active islandTabs stored (0 duplicates)
    const activeTabs = (await db.islandTabs.toArray()).filter((t) => t.deletedAt === null);
    expect(activeTabs).toHaveLength(20);

    // syncOutbox contains 1 island + 20 tabs = 21 entries
    const outbox = await db.syncOutbox.toArray();
    expect(outbox).toHaveLength(21);

    // closeTabsSafely kept the browser window alive with 1 safe tab before closing all 22
    expect(adapter.safeBlankTabsCreated).toBe(1);
    expect(adapter.openTabs).toHaveLength(1);
    expect(adapter.closedTabIds).toHaveLength(22);

    // Restore island
    const t2 = 1735800100000;
    const restoreResult = await restoreIslandUseCase(db, adapter, captureResult.island.id, t2);

    expect(restoreResult.groupedNatively).toBe(true);
    expect(restoreResult.openedCount).toBe(20);
    expect(restoreResult.alreadyOpenCount).toBe(0);

    expect(adapter.groupedCalls).toHaveLength(1);
    expect(adapter.groupedCalls[0].tabIds).toHaveLength(20);
    expect(adapter.groupedCalls[0].groupMeta).toEqual({
      title: 'Sprint Dev',
      colorToken: 'cyan',
    });

    const refreshedIsland = await db.islands.get(captureResult.island.id);
    expect(refreshedIsland?.status).toBe('active');
  });

  it('2. Parks and restores 20 tabs WITHOUT tabGroups (Opera/Firefox fallback)', async () => {
    const db = createTestDb();
    const initialTabs = buildTwentyTwoTabsWithTwoDuplicates().slice(0, 20);
    const adapter = new MockBrowserTabsAdapter({
      supportsTabGroups: false,
      initialTabs,
    });

    const captureResult = await captureAndParkTabsUseCase(
      db,
      adapter,
      {
        newIsland: { name: 'Pesquisa Firefox', colorToken: 'purple' },
        tabs: initialTabs,
        closeAfterSave: true,
        sourceDevice: 'pc-firefox',
      },
      1735800200000,
    );

    expect(captureResult.savedCount).toBe(20);
    expect(captureResult.island.status).toBe('parked');

    const restoreResult = await restoreIslandUseCase(
      db,
      adapter,
      captureResult.island.id,
      1735800300000,
    );

    expect(restoreResult.groupedNatively).toBe(false);
    expect(restoreResult.openedCount).toBe(20);
    expect(adapter.groupedCalls).toHaveLength(0);
    expect(adapter.openedUrls).toHaveLength(20);

    const refreshedIsland = await db.islands.get(captureResult.island.id);
    expect(refreshedIsland?.status).toBe('active');
  });

  it('3. Guarantees idempotency across Park -> Restore -> Park cycles (0 duplicates)', async () => {
    const db = createTestDb();
    const initialTabs = buildTwentyTwoTabsWithTwoDuplicates().slice(0, 20);
    const adapter = new MockBrowserTabsAdapter({
      supportsTabGroups: true,
      initialTabs,
    });

    // Cycle 1: Park
    const firstCapture = await captureAndParkTabsUseCase(
      db,
      adapter,
      {
        newIsland: { name: 'Arquitetura', colorToken: 'green' },
        tabs: initialTabs,
        closeAfterSave: true,
        sourceDevice: 'pc-linux',
      },
      1735800400000,
    );
    expect(firstCapture.savedCount).toBe(20);

    // Cycle 2: Restore
    await restoreIslandUseCase(db, adapter, firstCapture.island.id, 1735800500000);
    const reopenedTabs = await adapter.getCurrentWindowTabs();
    expect(reopenedTabs).toHaveLength(20);

    // Cycle 3: Park again into the same island
    const secondCapture = await captureAndParkTabsUseCase(
      db,
      adapter,
      {
        islandId: firstCapture.island.id,
        tabs: reopenedTabs,
        closeAfterSave: true,
        sourceDevice: 'pc-linux',
      },
      1735800600000,
    );

    expect(secondCapture.savedCount).toBe(0);
    expect(secondCapture.updatedCount).toBe(20);

    const activeTabs = (await db.islandTabs.toArray()).filter((t) => t.deletedAt === null);
    expect(activeTabs).toHaveLength(20);
  });

  it('4. Smart restoration skips tabs already open in the window (including tracking-param variants)', async () => {
    const db = createTestDb();
    const island = await createIslandUseCase(
      db,
      { name: 'Estudos', colorToken: 'orange', status: 'parked' },
      1735800700000,
    );

    for (let i = 1; i <= 5; i += 1) {
      await addTabToIslandUseCase(
        db,
        island.id,
        {
          url: `https://example.org/lesson-${i}`,
          title: `Lesson ${i}`,
          sourceDevice: 'pc-linux',
        },
        1735800700000 + i,
      );
    }

    // 2 of the 5 tabs are already open (one with ?fbclid=999)
    const adapter = new MockBrowserTabsAdapter({
      supportsTabGroups: true,
      initialTabs: [
        {
          tabId: 50,
          windowId: 1,
          url: 'https://example.org/lesson-1',
          title: 'Lesson 1',
          faviconUrl: null,
          pinned: false,
          active: true,
          groupId: null,
          index: 0,
        },
        {
          tabId: 51,
          windowId: 1,
          url: 'https://example.org/lesson-3?fbclid=999',
          title: 'Lesson 3',
          faviconUrl: null,
          pinned: false,
          active: false,
          groupId: null,
          index: 1,
        },
      ],
    });

    const restore = await restoreIslandUseCase(db, adapter, island.id, 1735800800000);
    expect(restore.alreadyOpenCount).toBe(2);
    expect(restore.openedCount).toBe(3);
    expect(adapter.openedUrls).toEqual([
      'https://example.org/lesson-2',
      'https://example.org/lesson-4',
      'https://example.org/lesson-5',
    ]);
  });

  it('5. Deterministically reorders island tabs with sequential sortOrder 0..N-1 and syncOutbox updates', async () => {
    const db = createTestDb();
    const island = await createIslandUseCase(db, { name: 'Ordem' }, 1735800900000);

    const tA = (
      await addTabToIslandUseCase(
        db,
        island.id,
        { url: 'https://a.example.com', title: 'A', sourceDevice: 'pc' },
        1735800900001,
      )
    ).tab;
    const tB = (
      await addTabToIslandUseCase(
        db,
        island.id,
        { url: 'https://b.example.com', title: 'B', sourceDevice: 'pc' },
        1735800900002,
      )
    ).tab;
    const tC = (
      await addTabToIslandUseCase(
        db,
        island.id,
        { url: 'https://c.example.com', title: 'C', sourceDevice: 'pc' },
        1735800900003,
      )
    ).tab;

    await db.syncOutbox.clear();

    // Move last tab (C) to first position: [C, A, B]
    const reorderTime = 1735801000000;
    await reorderIslandTabsUseCase(db, island.id, [tC.id, tA.id, tB.id], reorderTime);

    const sorted = (await db.islandTabs.where('islandId').equals(island.id).toArray()).sort(
      (a, b) => a.sortOrder - b.sortOrder,
    );

    expect(sorted.map((t) => t.id)).toEqual([tC.id, tA.id, tB.id]);
    expect(sorted.map((t) => t.sortOrder)).toEqual([0, 1, 2]);

    const outbox = await db.syncOutbox.toArray();
    expect(outbox).toHaveLength(3);
    expect(outbox.every((e) => e.updatedAt === reorderTime && e.operation === 'upsert')).toBe(true);
  });

  it('6. Soft-deletes a single tab and cascades soft-delete tombstones on island deletion', async () => {
    const db = createTestDb();
    const island = await createIslandUseCase(db, { name: 'Temporária' }, 1735801100000);

    const tab1 = (
      await addTabToIslandUseCase(
        db,
        island.id,
        { url: 'https://one.example.com', title: 'One', sourceDevice: 'pc' },
        1735801100001,
      )
    ).tab;
    const tab2 = (
      await addTabToIslandUseCase(
        db,
        island.id,
        { url: 'https://two.example.com', title: 'Two', sourceDevice: 'pc' },
        1735801100002,
      )
    ).tab;
    const tab3 = (
      await addTabToIslandUseCase(
        db,
        island.id,
        { url: 'https://three.example.com', title: 'Three', sourceDevice: 'pc' },
        1735801100003,
      )
    ).tab;

    // Remove only tab1
    const removeTabAt = 1735801200000;
    await removeTabFromIslandUseCase(db, tab1.id, removeTabAt);

    expect((await db.islandTabs.get(tab1.id))?.deletedAt).toBe(removeTabAt);
    expect((await db.islandTabs.get(tab2.id))?.deletedAt).toBeNull();
    expect((await db.islandTabs.get(tab3.id))?.deletedAt).toBeNull();

    // Delete entire island -> cascades to tab2 and tab3 (leaving tab1's earlier tombstone untouched)
    const deleteIslandAt = 1735801300000;
    await deleteIslandUseCase(db, island.id, deleteIslandAt);

    expect((await db.islands.get(island.id))?.deletedAt).toBe(deleteIslandAt);
    expect((await db.islandTabs.get(tab1.id))?.deletedAt).toBe(removeTabAt);
    expect((await db.islandTabs.get(tab2.id))?.deletedAt).toBe(deleteIslandAt);
    expect((await db.islandTabs.get(tab3.id))?.deletedAt).toBe(deleteIslandAt);

    const outbox = await db.syncOutbox.toArray();
    const deleteEntries = outbox.filter((entry) => entry.operation === 'delete');
    expect(deleteEntries).toHaveLength(4);
  });

  it('7. Captures multiple browser tab groups as separate islands and closes ONLY selected tab IDs', async () => {
    const db = createTestDb();
    const allTabs: OpenBrowserTab[] = [
      {
        tabId: 1,
        windowId: 1,
        url: 'https://linear.app/atoll',
        title: 'Linear',
        faviconUrl: null,
        pinned: false,
        active: true,
        groupId: 10,
        index: 0,
      },
      {
        tabId: 2,
        windowId: 1,
        url: 'https://github.com/atoll/web',
        title: 'GitHub Web',
        faviconUrl: null,
        pinned: false,
        active: false,
        groupId: 20,
        index: 1,
      },
      {
        tabId: 3,
        windowId: 1,
        url: 'https://github.com/atoll/android',
        title: 'GitHub Android',
        faviconUrl: null,
        pinned: false,
        active: false,
        groupId: 20,
        index: 2,
      },
      {
        tabId: 4,
        windowId: 1,
        url: 'https://news.ycombinator.com',
        title: 'HN (unselected loose tab)',
        faviconUrl: null,
        pinned: false,
        active: false,
        groupId: -1,
        index: 3,
      },
    ];

    const adapter = new MockBrowserTabsAdapter({
      supportsTabGroups: true,
      initialTabs: allTabs,
    });

    // User selected only groups 10 and 20, leaving loose tabId 4 unselected
    const result = await captureGroupedTabsUseCase(
      db,
      adapter,
      {
        buckets: [
          { name: 'Trabalho', colorToken: 'blue', tabs: [allTabs[0]] },
          { name: 'GitHub', colorToken: 'purple', tabs: [allTabs[1], allTabs[2]] },
        ],
        closeAfterSave: true,
        sourceDevice: 'pc-opera-gx',
      },
      1735802000000,
    );

    expect(result.islands).toHaveLength(2);
    expect(result.islands.map((i) => ({ name: i.name, color: i.colorToken, status: i.status }))).toEqual([
      { name: 'Trabalho', color: 'blue', status: 'parked' },
      { name: 'GitHub', color: 'purple', status: 'parked' },
    ]);
    expect(result.savedCount).toBe(3);
    expect(result.closedCount).toBe(3);

    // Only tabIds 1, 2, 3 were closed; unselected tab 4 stays open!
    expect(adapter.closedTabIds).toEqual([1, 2, 3]);
    expect(adapter.openTabs.map((t) => t.tabId)).toEqual([4]);

    // Dexie + syncOutbox contain 2 islands + 3 island_tabs = 5 entries
    const outbox = await db.syncOutbox.toArray();
    expect(outbox).toHaveLength(5);
  });
});
