import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  clearIslandSessionStore,
  getIslandBinding,
  isIslandMarkedAsOpening,
  isTabMarkedAsParking,
  setIslandBinding,
} from '../../browser/islandSessionStore';
import {
  collectBindingsForIslands,
  handleBrowserTabRemoved,
  syncMovedTabsInBrowser,
} from '../../browser/liveIslandSync';
import type { BrowserTabsAdapter } from '../../browser/tabsAdapter';
import { createAtollDb, type AtollDatabase } from '../atollDb';
import {
  addTabToIslandUseCase,
  createIslandFromTabs,
  createIslandUseCase,
  moveTabsToIsland,
  removeTabsBatch,
  reorderIslands,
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

describe('Islands Full Drag-and-Drop & Multi-Select Use Cases', () => {
  it('1. reorderIslands updates sortOrder and records ONLY modified islands in syncOutbox', async () => {
    const db = createIsolatedDb('atoll_dnd_reorder_islands');

    const islandA = await createIslandUseCase(db, { name: 'Alpha', colorToken: 'blue' }, 1_000);
    const islandB = await createIslandUseCase(db, { name: 'Beta', colorToken: 'green' }, 1_010);
    const islandC = await createIslandUseCase(db, { name: 'Gamma', colorToken: 'purple' }, 1_020);

    expect([islandA.sortOrder, islandB.sortOrder, islandC.sortOrder]).toEqual([0, 1, 2]);

    // Clear outbox so we can assert strictly that unchanged islandB is NOT re-enqueued
    await db.syncOutbox.clear();

    await reorderIslands(db, [islandC.id, islandB.id, islandA.id], 5_000);

    const reloadedA = await db.islands.get(islandA.id);
    const reloadedB = await db.islands.get(islandB.id);
    const reloadedC = await db.islands.get(islandC.id);

    expect(reloadedC?.sortOrder).toBe(0);
    expect(reloadedB?.sortOrder).toBe(1);
    expect(reloadedA?.sortOrder).toBe(2);

    expect(reloadedC?.updatedAt).toBe(5_000);
    expect(reloadedA?.updatedAt).toBe(5_000);
    expect(reloadedB?.updatedAt).toBe(1_010);

    const outbox = await db.syncOutbox.toArray();
    const outboxIds = outbox.map((entry) => entry.entityId).sort();
    expect(outboxIds).toEqual([islandA.id, islandC.id].sort());
    expect(outbox.every((entry) => entry.entityType === 'island' && entry.operation === 'upsert')).toBe(
      true,
    );
  });

  it('2. moveTabsToIsland moves multiple tabs into targetIndex 1 and compacts sortOrder in both islands + syncOutbox', async () => {
    const db = createIsolatedDb('atoll_dnd_move_batch');

    const islandA = await createIslandUseCase(db, { name: 'Origem', colorToken: 'cyan' }, 1_000);
    const islandB = await createIslandUseCase(db, { name: 'Destino', colorToken: 'orange' }, 1_010);

    const a0 = (
      await addTabToIslandUseCase(
        db,
        islandA.id,
        { url: 'https://a.example.com/0', title: 'A0', sourceDevice: 'pc' },
        1_100,
      )
    ).tab;
    const a1 = (
      await addTabToIslandUseCase(
        db,
        islandA.id,
        { url: 'https://a.example.com/1', title: 'A1', sourceDevice: 'pc' },
        1_110,
      )
    ).tab;
    const a2 = (
      await addTabToIslandUseCase(
        db,
        islandA.id,
        { url: 'https://a.example.com/2', title: 'A2', sourceDevice: 'pc' },
        1_120,
      )
    ).tab;

    const b0 = (
      await addTabToIslandUseCase(
        db,
        islandB.id,
        { url: 'https://b.example.com/0', title: 'B0', sourceDevice: 'pc' },
        1_200,
      )
    ).tab;
    const b1 = (
      await addTabToIslandUseCase(
        db,
        islandB.id,
        { url: 'https://b.example.com/1', title: 'B1', sourceDevice: 'pc' },
        1_210,
      )
    ).tab;

    await db.syncOutbox.clear();

    const result = await moveTabsToIsland(db, [a0.id, a2.id], islandB.id, 1, 6_000);

    expect(result.movedCount).toBe(2);
    expect(result.mergedCount).toBe(0);
    expect(result.affectedSourceIslandIds).toEqual([islandA.id]);

    const tabsB = (await db.islandTabs.where('islandId').equals(islandB.id).toArray())
      .filter((t) => t.deletedAt === null)
      .sort((x, y) => x.sortOrder - y.sortOrder);

    expect(tabsB.map((t) => [t.id, t.sortOrder, t.islandId])).toEqual([
      [b0.id, 0, islandB.id],
      [a0.id, 1, islandB.id],
      [a2.id, 2, islandB.id],
      [b1.id, 3, islandB.id],
    ]);

    const tabsA = (await db.islandTabs.where('islandId').equals(islandA.id).toArray())
      .filter((t) => t.deletedAt === null)
      .sort((x, y) => x.sortOrder - y.sortOrder);

    expect(tabsA.map((t) => [t.id, t.sortOrder])).toEqual([[a1.id, 0]]);

    // Moved tabs (a0, a2), shifted target tab (b1), and compacted source tab (a1) are all in syncOutbox
    const outbox = await db.syncOutbox.toArray();
    const outboxIds = new Set(outbox.map((e) => e.entityId));
    expect(outboxIds.has(a0.id)).toBe(true);
    expect(outboxIds.has(a2.id)).toBe(true);
    expect(outboxIds.has(b1.id)).toBe(true);
    expect(outboxIds.has(a1.id)).toBe(true);
    expect(outboxIds.has(b0.id)).toBe(false);
  });

  it('3. cross-island deduplication soft-deletes duplicate source tab and preserves single active canonicalUrl in target', async () => {
    const db = createIsolatedDb('atoll_dnd_dedup');

    const islandA = await createIslandUseCase(db, { name: 'A', colorToken: 'blue' }, 1_000);
    const islandB = await createIslandUseCase(db, { name: 'B', colorToken: 'red' }, 1_010);

    const aDup = (
      await addTabToIslandUseCase(
        db,
        islandA.id,
        {
          url: 'https://github.com/a/b?utm_source=share',
          title: 'Repo From A',
          sourceDevice: 'pc',
        },
        1_100,
      )
    ).tab;
    const aUnique = (
      await addTabToIslandUseCase(
        db,
        islandA.id,
        { url: 'https://example.org/unique', title: 'Unique', sourceDevice: 'pc' },
        1_110,
      )
    ).tab;

    const bExisting = (
      await addTabToIslandUseCase(
        db,
        islandB.id,
        { url: 'https://github.com/a/b', title: 'Repo In B', sourceDevice: 'android' },
        1_200,
      )
    ).tab;

    await db.syncOutbox.clear();

    const result = await moveTabsToIsland(db, [aDup.id, aUnique.id], islandB.id, undefined, 7_000);

    expect(result.movedCount).toBe(1);
    expect(result.mergedCount).toBe(1);
    expect(result.affectedSourceIslandIds).toEqual([islandA.id]);
    expect(result.mergedSourceTabIds).toEqual([aDup.id]);

    // Source duplicate received soft-delete + delete outbox entry
    const reloadedADup = await db.islandTabs.get(aDup.id);
    expect(reloadedADup?.deletedAt).toBe(7_000);
    expect((await db.syncOutbox.get(['island_tab', aDup.id]))?.operation).toBe('delete');

    // Target island keeps exactly 1 active entry for https://github.com/a/b plus the moved unique tab
    const activeTabsB = (await db.islandTabs.where('islandId').equals(islandB.id).toArray())
      .filter((t) => t.deletedAt === null)
      .sort((x, y) => x.sortOrder - y.sortOrder);

    expect(activeTabsB).toHaveLength(2);
    expect(activeTabsB.map((t) => [t.id, t.canonicalUrl, t.sortOrder])).toEqual([
      [bExisting.id, 'https://github.com/a/b', 0],
      [aUnique.id, 'https://example.org/unique', 1],
    ]);

    expect((await db.syncOutbox.get(['island_tab', bExisting.id]))?.operation).toBe('upsert');
    expect((await db.syncOutbox.get(['island_tab', aUnique.id]))?.operation).toBe('upsert');
  });

  it('4. createIslandFromTabs detaches 3 selected tabs into a new island preserving exact order', async () => {
    const db = createIsolatedDb('atoll_dnd_create_from_tabs');

    const islandA = await createIslandUseCase(db, { name: 'A', colorToken: 'blue' }, 1_000);
    const islandB = await createIslandUseCase(db, { name: 'B', colorToken: 'green' }, 1_010);

    const t1 = (
      await addTabToIslandUseCase(
        db,
        islandA.id,
        { url: 'https://one.example.com', title: 'One', sourceDevice: 'pc' },
        1_100,
      )
    ).tab;
    const t2 = (
      await addTabToIslandUseCase(
        db,
        islandA.id,
        { url: 'https://two.example.com', title: 'Two', sourceDevice: 'pc' },
        1_110,
      )
    ).tab;
    const t3 = (
      await addTabToIslandUseCase(
        db,
        islandB.id,
        { url: 'https://three.example.com', title: 'Three', sourceDevice: 'pc' },
        1_120,
      )
    ).tab;
    const t4 = (
      await addTabToIslandUseCase(
        db,
        islandB.id,
        { url: 'https://four.example.com', title: 'Four', sourceDevice: 'pc' },
        1_130,
      )
    ).tab;

    await db.syncOutbox.clear();

    const created = await createIslandFromTabs(
      db,
      'Destacadas',
      'pink',
      [t1.id, t3.id, t2.id],
      8_000,
    );

    expect(created.island.name).toBe('Destacadas');
    expect(created.island.colorToken).toBe('pink');
    expect(created.island.status).toBe('parked');
    expect(created.movedCount).toBe(3);

    const newIslandTabs = (
      await db.islandTabs.where('islandId').equals(created.island.id).toArray()
    )
      .filter((t) => t.deletedAt === null)
      .sort((x, y) => x.sortOrder - y.sortOrder);

    expect(newIslandTabs.map((t) => [t.id, t.sortOrder])).toEqual([
      [t1.id, 0],
      [t3.id, 1],
      [t2.id, 2],
    ]);

    const remainingA = (await db.islandTabs.where('islandId').equals(islandA.id).toArray()).filter(
      (t) => t.deletedAt === null,
    );
    const remainingB = (await db.islandTabs.where('islandId').equals(islandB.id).toArray()).filter(
      (t) => t.deletedAt === null,
    );

    expect(remainingA).toHaveLength(0);
    expect(remainingB.map((t) => [t.id, t.sortOrder])).toEqual([[t4.id, 0]]);
    expect((await db.syncOutbox.get(['island', created.island.id]))?.operation).toBe('upsert');

    // Also verify removeTabsBatch soft-deletes selected tabs and compacts sortOrder
    const batchDel = await removeTabsBatch(db, [t1.id, t2.id], 9_000);
    expect(batchDel.removedCount).toBe(2);
    const afterDel = (
      await db.islandTabs.where('islandId').equals(created.island.id).toArray()
    ).filter((t) => t.deletedAt === null);
    expect(afterDel.map((t) => [t.id, t.sortOrder])).toEqual([[t3.id, 0]]);
  });

  it('5. syncMovedTabsInBrowser moves real browser tabs between active groups and safely closes tabs moved to parked islands', async () => {
    const db = createIsolatedDb('atoll_dnd_browser_sync');
    const islandActiveA = await createIslandUseCase(
      db,
      { name: 'Ativa A', colorToken: 'blue', status: 'active' },
      1_000,
    );
    const islandActiveB = await createIslandUseCase(
      db,
      { name: 'Ativa B', colorToken: 'green', status: 'active' },
      1_010,
    );
    const islandParked = await createIslandUseCase(
      db,
      { name: 'Estacionada', colorToken: 'purple', status: 'parked' },
      1_020,
    );

    const tA1 = (
      await addTabToIslandUseCase(
        db,
        islandActiveA.id,
        { url: 'https://a1.example.com', title: 'A1', sourceDevice: 'pc' },
        1_100,
      )
    ).tab;
    const tA2 = (
      await addTabToIslandUseCase(
        db,
        islandActiveA.id,
        { url: 'https://a2.example.com', title: 'A2', sourceDevice: 'pc' },
        1_110,
      )
    ).tab;
    const tB1 = (
      await addTabToIslandUseCase(
        db,
        islandActiveB.id,
        { url: 'https://b1.example.com', title: 'B1', sourceDevice: 'pc' },
        1_120,
      )
    ).tab;

    await setIslandBinding(islandActiveA.id, {
      browserGroupId: 50,
      windowId: 1,
      tabMap: { [tA1.id]: 701, [tA2.id]: 702 },
    });
    await setIslandBinding(islandActiveB.id, {
      browserGroupId: 60,
      windowId: 1,
      tabMap: { [tB1.id]: 703 },
    });

    // 5a. Active A -> Active B: calls chrome.tabs.group under openingIslandIds lock
    const groupCalls: Array<{ tabIds: number | number[]; groupId?: number }> = [];
    let locksHeldDuringGroup = false;

    (globalThis as Record<string, unknown>).chrome = {
      runtime: { id: 'test-ext-id' },
      tabs: {
        group: async (opts: { tabIds: number | number[]; groupId?: number }) => {
          locksHeldDuringGroup =
            (await isIslandMarkedAsOpening(islandActiveA.id)) &&
            (await isIslandMarkedAsOpening(islandActiveB.id));
          groupCalls.push(opts);
          return opts.groupId ?? 60;
        },
      },
    };

    const bindingsBeforeActiveMove = await collectBindingsForIslands([islandActiveA.id]);
    await moveTabsToIsland(db, [tA1.id], islandActiveB.id, undefined, 2_000);
    const activeSyncResult = await syncMovedTabsInBrowser(
      [tA1.id],
      bindingsBeforeActiveMove,
      islandActiveB.id,
      { unlockDelayMs: 0 },
    );

    expect(locksHeldDuringGroup).toBe(true);
    expect(activeSyncResult).toEqual({ groupedInBrowser: 1, closedInBrowser: 0 });
    expect(groupCalls).toEqual([{ tabIds: [701], groupId: 60 }]);
    expect(await isIslandMarkedAsOpening(islandActiveA.id)).toBe(false);
    expect(await isIslandMarkedAsOpening(islandActiveB.id)).toBe(false);
    expect((await getIslandBinding(islandActiveA.id))?.tabMap).toEqual({ [tA2.id]: 702 });
    expect((await getIslandBinding(islandActiveB.id))?.tabMap).toEqual({
      [tB1.id]: 703,
      [tA1.id]: 701,
    });

    // 5b. Active A -> Parked: closes browser tab 702 under markTabsAsParking without deleting tA2
    const closedBatches: number[][] = [];
    const onRemovedDuringClose: boolean[] = [];
    const mockAdapter: BrowserTabsAdapter = {
      supportsTabGroups: () => true,
      getCurrentWindowTabs: async () => [],
      getCurrentWindowTabGroups: async () => [],
      getActiveTab: async () => null,
      openTab: async () => null,
      openTabsAsGroup: async () => ({ openedTabIds: [], groupedNatively: false }),
      focusTab: async () => {},
      closeTabsSafely: async (ids) => {
        closedBatches.push([...ids]);
        for (const id of ids) {
          onRemovedDuringClose.push(await handleBrowserTabRemoved(db, id, 3_050));
        }
      },
    };

    const bindingsBeforeParkMove = await collectBindingsForIslands([islandActiveA.id]);
    await moveTabsToIsland(db, [tA2.id], islandParked.id, undefined, 3_000);
    const parkSyncResult = await syncMovedTabsInBrowser(
      [tA2.id],
      bindingsBeforeParkMove,
      islandParked.id,
      { adapter: mockAdapter, unlockDelayMs: 0 },
    );

    expect(parkSyncResult).toEqual({ groupedInBrowser: 0, closedInBrowser: 1 });
    expect(closedBatches).toEqual([[702]]);
    expect(onRemovedDuringClose).toEqual([false]);
    expect(await isTabMarkedAsParking(702)).toBe(false);
    expect((await db.islandTabs.get(tA2.id))?.deletedAt).toBeNull();
    expect((await db.islandTabs.get(tA2.id))?.islandId).toBe(islandParked.id);
  });
});
