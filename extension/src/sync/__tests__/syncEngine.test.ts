import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import { createAtollDb, type AtollDatabase } from '../../db/atollDb';
import { updateBookmarkUseCase } from '../../db/useCases/bookmarks';
import {
  addTabToIslandUseCase,
  createIslandUseCase,
  deleteIslandUseCase,
  updateIslandUseCase,
} from '../../db/useCases/islands';
import { saveBookmarkUseCase } from '../../db/useCases/saveBookmark';
import { createE2eeMeta, unlockE2eeMeta } from '../cryptoVault';
import { E2eeKeyRequiredError, SyncEngine } from '../syncEngine';
import { createInMemorySyncAdapter, InMemorySyncHub } from './inMemorySyncAdapter';

const createdDbs: AtollDatabase[] = [];

function createIsolatedDb(prefix: string): AtollDatabase {
  const uniqueName = `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  const db = createAtollDb(uniqueName);
  createdDbs.push(db);
  return db;
}

afterEach(async () => {
  while (createdDbs.length > 0) {
    const db = createdDbs.pop();
    if (db) {
      db.close();
      await db.delete();
    }
  }
});

describe('SyncEngine (Multi-Device Offline-First)', () => {
  it('1. syncs plaintext entities across devices with strict anti-loop (outbox stays empty on receiver)', async () => {
    const hub = new InMemorySyncHub();
    const dbDeviceA = createIsolatedDb('atoll_sync_plain_a');
    const dbDeviceB = createIsolatedDb('atoll_sync_plain_b');

    const engineA = new SyncEngine(dbDeviceA, createInMemorySyncAdapter(hub));
    const engineB = new SyncEngine(dbDeviceB, createInMemorySyncAdapter(hub));

    const island = await createIslandUseCase(
      dbDeviceA,
      { name: 'Arquitetura Sync', colorToken: 'cyan' },
      1_000,
    );
    const { tab } = await addTabToIslandUseCase(
      dbDeviceA,
      island.id,
      {
        url: 'https://developer.mozilla.org/en-US/docs/Web/API/SubtleCrypto',
        title: 'SubtleCrypto MDN',
        sourceDevice: 'device-a',
      },
      1_050,
    );
    const { bookmark } = await saveBookmarkUseCase(
      dbDeviceA,
      {
        rawUrl: 'https://vitest.dev/guide/',
        title: 'Vitest Guide',
        folderPath: 'Dev/Testing',
        tags: ['vitest', 'testing'],
      },
      1_100,
    );

    expect(await dbDeviceA.syncOutbox.count()).toBe(3);

    const reportA = await engineA.syncOnce(1_200);
    expect(reportA.pushedCount).toBe(3);
    expect(await dbDeviceA.syncOutbox.count()).toBe(0);

    const reportB = await engineB.syncOnce(1_300);
    expect(reportB.pulledCount).toBe(3);
    expect(reportB.appliedCount).toBe(3);
    expect(reportB.skippedOlderCount).toBe(0);

    // STRICT ANTI-LOOP: applying remote records must NEVER enqueue outbox entries
    expect(await dbDeviceB.syncOutbox.count()).toBe(0);

    expect(await dbDeviceB.islands.get(island.id)).toEqual(island);
    expect(await dbDeviceB.islandTabs.get(tab.id)).toEqual(tab);
    expect(await dbDeviceB.bookmarks.get(bookmark.id)).toEqual(bookmark);
  });

  it('2. encrypts payloads end-to-end so the hub never sees plaintext URLs or secrets', async () => {
    const hub = new InMemorySyncHub();
    const dbDeviceA = createIsolatedDb('atoll_sync_e2ee_a');
    const dbDeviceB = createIsolatedDb('atoll_sync_e2ee_b');
    const dbLockedDevice = createIsolatedDb('atoll_sync_e2ee_locked');

    const passphrase = 'minha-senha-corporativa-ultra-secreta';
    const { meta, key: keyA } = await createE2eeMeta(
      passphrase,
      undefined,
      undefined,
      10_000,
    );
    const keyB = await unlockE2eeMeta(passphrase, meta);

    const engineA = new SyncEngine(dbDeviceA, createInMemorySyncAdapter(hub), {
      cryptoKey: keyA,
    });
    const engineB = new SyncEngine(dbDeviceB, createInMemorySyncAdapter(hub), {
      cryptoKey: keyB,
    });
    const lockedEngine = new SyncEngine(dbLockedDevice, createInMemorySyncAdapter(hub));

    const { bookmark } = await saveBookmarkUseCase(
      dbDeviceA,
      {
        rawUrl: 'https://intranet.empresa.com/segredo',
        title: 'Relatório Confidencial Intranet',
        folderPath: 'Trabalho/Segredo',
        tags: ['intranet', 'confidencial'],
        notes: 'Acesso restrito ao segredo financeiro',
      },
      2_000,
    );

    await engineA.syncOnce(2_100);

    // Inspect raw payloads stored on the remote hub
    const rawHubRecords = hub.getRawRecords();
    expect(rawHubRecords).toHaveLength(1);
    for (const raw of rawHubRecords) {
      expect(raw.encrypted).toBe(true);
      expect(raw.payload.toLowerCase()).not.toContain('intranet');
      expect(raw.payload.toLowerCase()).not.toContain('segredo');
      expect(raw.payload.toLowerCase()).not.toContain('empresa.com');
    }

    // A locked device without cryptoKey cannot apply encrypted remote records
    await expect(lockedEngine.pullChanges(2_150)).rejects.toBeInstanceOf(
      E2eeKeyRequiredError,
    );

    // Device B with unlocked key decrypts transparently and leaves outbox empty
    const reportB = await engineB.syncOnce(2_200);
    expect(reportB.pulledCount).toBe(1);
    expect(reportB.appliedCount).toBe(1);
    expect(await dbDeviceB.syncOutbox.count()).toBe(0);

    const syncedBookmark = await dbDeviceB.bookmarks.get(bookmark.id);
    expect(syncedBookmark).toBeDefined();
    expect(syncedBookmark?.url).toBe('https://intranet.empresa.com/segredo');
    expect(syncedBookmark?.title).toBe('Relatório Confidencial Intranet');
    expect(syncedBookmark?.notes).toBe('Acesso restrito ao segredo financeiro');
  });

  it('3. resolves offline LWW conflicts so both devices converge to the newer updatedAt', async () => {
    const hub = new InMemorySyncHub();
    const dbDeviceA = createIsolatedDb('atoll_sync_lww_a');
    const dbDeviceB = createIsolatedDb('atoll_sync_lww_b');

    const engineA = new SyncEngine(dbDeviceA, createInMemorySyncAdapter(hub));
    const engineB = new SyncEngine(dbDeviceB, createInMemorySyncAdapter(hub));

    // Initial bookmark synced to both devices
    const { bookmark } = await saveBookmarkUseCase(
      dbDeviceA,
      {
        rawUrl: 'https://docs.example.com/spec',
        title: 'Versão Inicial',
        folderPath: 'Docs',
      },
      1_000,
    );
    await engineA.syncOnce(1_100);
    await engineB.syncOnce(1_200);

    // Both devices edit the SAME bookmark offline; Device B has the higher updatedAt
    await updateBookmarkUseCase(
      dbDeviceA,
      bookmark.id,
      { title: 'Edição Offline Device A', folderPath: 'DeviceA' },
      2_000,
    );
    await updateBookmarkUseCase(
      dbDeviceB,
      bookmark.id,
      { title: 'Edição Offline Device B (Mais Recente)', folderPath: 'DeviceB' },
      3_000,
    );

    // Sync Device A first, then Device B, then Device A again
    await engineA.syncOnce(3_100);
    await engineB.syncOnce(3_200);
    await engineA.syncOnce(3_300);

    const finalA = await dbDeviceA.bookmarks.get(bookmark.id);
    const finalB = await dbDeviceB.bookmarks.get(bookmark.id);

    expect(finalA?.title).toBe('Edição Offline Device B (Mais Recente)');
    expect(finalA?.folderPath).toBe('DeviceB');
    expect(finalA?.updatedAt).toBe(3_000);
    expect(finalB).toEqual(finalA);

    expect(await dbDeviceA.syncOutbox.count()).toBe(0);
    expect(await dbDeviceB.syncOutbox.count()).toBe(0);
  });

  it('4. propagates island + tabs tombstones without resurrecting regardless of sync order', async () => {
    const hub = new InMemorySyncHub();
    const dbDeviceA = createIsolatedDb('atoll_sync_tombstone_a');
    const dbDeviceB = createIsolatedDb('atoll_sync_tombstone_b');

    const engineA = new SyncEngine(dbDeviceA, createInMemorySyncAdapter(hub));
    const engineB = new SyncEngine(dbDeviceB, createInMemorySyncAdapter(hub));

    // Create island + 2 tabs on Device A and sync to Device B
    const island = await createIslandUseCase(
      dbDeviceA,
      { name: 'Ilha Temporária', colorToken: 'orange' },
      1_000,
    );
    const { tab: tab1 } = await addTabToIslandUseCase(
      dbDeviceA,
      island.id,
      { url: 'https://example.org/tab-1', title: 'Tab 1', sourceDevice: 'device-a' },
      1_010,
    );
    const { tab: tab2 } = await addTabToIslandUseCase(
      dbDeviceA,
      island.id,
      { url: 'https://example.org/tab-2', title: 'Tab 2', sourceDevice: 'device-a' },
      1_020,
    );

    await engineA.syncOnce(1_100);
    await engineB.syncOnce(1_200);

    // Device B makes an older offline edit BEFORE Device A deletes the island + 2 tabs
    await updateIslandUseCase(
      dbDeviceB,
      island.id,
      { name: 'Ilha Renomeada Offline (Stale)' },
      2_000,
    );

    // Device A deletes the island (cascades tombstones to both tabs at t = 4_000)
    await deleteIslandUseCase(dbDeviceA, island.id, 4_000);

    // Sync in opposite order: B pushes stale edit first, then A pushes tombstone, then B pulls
    await engineB.syncOnce(4_100);
    await engineA.syncOnce(4_200);
    await engineB.syncOnce(4_300);

    for (const db of [dbDeviceA, dbDeviceB]) {
      const storedIsland = await db.islands.get(island.id);
      const storedTab1 = await db.islandTabs.get(tab1.id);
      const storedTab2 = await db.islandTabs.get(tab2.id);

      expect(storedIsland?.deletedAt).toBe(4_000);
      expect(storedTab1?.deletedAt).toBe(4_000);
      expect(storedTab2?.deletedAt).toBe(4_000);
    }

    // Even if Device A pulls again later, nothing resurrects
    await engineA.syncOnce(4_400);
    expect((await dbDeviceA.islands.get(island.id))?.deletedAt).toBe(4_000);
    expect((await dbDeviceA.islandTabs.get(tab1.id))?.deletedAt).toBe(4_000);
    expect((await dbDeviceA.islandTabs.get(tab2.id))?.deletedAt).toBe(4_000);
  });

  it('5. preserves newer local mutations made while pushDeltas is in flight (outbox race safety)', async () => {
    const hub = new InMemorySyncHub();
    const dbDeviceA = createIsolatedDb('atoll_sync_race_a');
    const dbDeviceB = createIsolatedDb('atoll_sync_race_b');

    const { bookmark } = await saveBookmarkUseCase(
      dbDeviceA,
      {
        rawUrl: 'https://atoll.app/race-test',
        title: 'Título V1',
        folderPath: 'Geral',
      },
      1_000,
    );

    let injectedConcurrentEdit = false;

    const raceAdapterA = createInMemorySyncAdapter(hub, {
      beforePush: async () => {
        if (!injectedConcurrentEdit) {
          injectedConcurrentEdit = true;
          // Mutate the EXACT SAME bookmark locally while the V1 push is in flight
          await updateBookmarkUseCase(
            dbDeviceA,
            bookmark.id,
            { title: 'Título V2 (Durante Push)' },
            2_000,
          );
        }
      },
    });

    const engineA = new SyncEngine(dbDeviceA, raceAdapterA);
    const engineB = new SyncEngine(dbDeviceB, createInMemorySyncAdapter(hub));

    const firstPush = await engineA.pushPending(1_500);
    expect(firstPush.pushedCount).toBe(1);
    expect(injectedConcurrentEdit).toBe(true);

    // The V2 mutation (updatedAt: 2_000 > pushed updatedAt: 1_000) MUST remain in syncOutbox!
    const remainingOutbox = await dbDeviceA.syncOutbox.toArray();
    expect(remainingOutbox).toHaveLength(1);
    expect(remainingOutbox[0].entityType).toBe('bookmark');
    expect(remainingOutbox[0].entityId).toBe(bookmark.id);
    expect(remainingOutbox[0].updatedAt).toBe(2_000);

    // Next sync flushes V2 to the hub and replicates it to Device B
    const secondSyncA = await engineA.syncOnce(2_500);
    expect(secondSyncA.pushedCount).toBe(1);
    expect(await dbDeviceA.syncOutbox.count()).toBe(0);

    await engineB.syncOnce(2_600);
    const replicatedOnB = await dbDeviceB.bookmarks.get(bookmark.id);
    expect(replicatedOnB?.title).toBe('Título V2 (Durante Push)');
    expect(replicatedOnB?.updatedAt).toBe(2_000);
  });
});
