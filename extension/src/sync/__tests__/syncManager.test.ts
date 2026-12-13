import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import { createAtollDb, type AtollDatabase } from '../../db/atollDb';
import { createIslandUseCase } from '../../db/useCases/islands';
import { saveBookmarkUseCase } from '../../db/useCases/saveBookmark';
import { E2eeWrongPassphraseError } from '../cryptoVault';
import {
  DEFAULT_SYNC_SETTINGS,
  type StoredSyncSettings,
} from '../syncConfigStorage';
import { SyncManager, type SyncSettingsStoragePort } from '../syncManager';
import { createInMemorySyncAdapter, InMemorySyncHub } from './inMemorySyncAdapter';

const createdDbs: AtollDatabase[] = [];

function createIsolatedDb(prefix: string): AtollDatabase {
  const db = createAtollDb(`${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`);
  createdDbs.push(db);
  return db;
}

function createMemoryStoragePort(): {
  port: SyncSettingsStoragePort;
  getSerialized: () => string;
  getRaw: () => StoredSyncSettings;
} {
  let current: StoredSyncSettings = {
    ...DEFAULT_SYNC_SETTINGS,
    driverConfigs: {},
  };

  return {
    port: {
      load: async () => structuredClone(current),
      save: async (next) => {
        current = structuredClone(next);
        return structuredClone(current);
      },
    },
    getSerialized: () => JSON.stringify(current),
    getRaw: () => structuredClone(current),
  };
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

describe('SyncManager (Orchestrator, E2EE Lock & Pairing)', () => {
  it('1. completes config + sync + outbox flush lifecycle cleanly', async () => {
    const hub = new InMemorySyncHub();
    const db = createIsolatedDb('atoll_mgr_basic');
    const storage = createMemoryStoragePort();

    const manager = new SyncManager(db, {
      storage: storage.port,
      adapterFactory: async (driverId, config) => {
        const adapter = createInMemorySyncAdapter(hub, { driverId });
        await adapter.configure(config);
        return adapter;
      },
      kdfIterations: 10_000,
    });

    await manager.init();
    await manager.saveDriverConfig('lan', { baseUrl: 'http://192.168.1.50:8080' });

    await createIslandUseCase(db, { name: 'Ilha Sync', colorToken: 'blue' }, 1_000);
    await saveBookmarkUseCase(
      db,
      { rawUrl: 'https://atoll.app/docs', title: 'Atoll Docs', folderPath: 'Docs' },
      1_100,
    );

    expect(await db.syncOutbox.count()).toBe(2);

    const report = await manager.syncNow();
    expect(report).not.toBeNull();
    expect(report?.pushedCount).toBe(2);

    const state = manager.getState();
    expect(state.status).toBe('synced');
    expect(state.lastReport?.pushedCount).toBe(2);
    expect(state.lastSyncAt).not.toBeNull();
    expect(await db.syncOutbox.count()).toBe(0);

    manager.dispose();
  });

  it('2. blocks sync with zero plaintext leakage while E2EE is locked and pushes encrypted once unlocked', async () => {
    const hub = new InMemorySyncHub();
    const db = createIsolatedDb('atoll_mgr_e2ee_lock');
    const storage = createMemoryStoragePort();

    const manager = new SyncManager(db, {
      storage: storage.port,
      adapterFactory: async (driverId, config) => {
        const adapter = createInMemorySyncAdapter(hub, { driverId });
        await adapter.configure(config);
        return adapter;
      },
      kdfIterations: 10_000,
    });

    await manager.init();
    await manager.saveDriverConfig('lan', { baseUrl: 'http://192.168.1.50:8080' });

    // Enable E2EE then lock session
    await manager.setupE2ee('senha-forte-123');
    manager.lockE2ee();

    expect(manager.getState().status).toBe('locked');
    expect(manager.getState().e2eeUnlocked).toBe(false);

    // Create a sensitive bookmark while locked and attempt syncNow()
    await saveBookmarkUseCase(
      db,
      {
        rawUrl: 'https://intranet.empresa.com/segredo-bloqueado',
        title: 'Segredo Bloqueado',
        folderPath: 'Confidencial',
      },
      2_000,
    );

    const lockedResult = await manager.syncNow();
    expect(lockedResult).toBeNull();
    expect(manager.getState().status).toBe('locked');
    // ZERO records leaked to hub while locked
    expect(hub.getRawRecords()).toHaveLength(0);
    expect(await db.syncOutbox.count()).toBe(1);

    // Wrong passphrase must fail
    await expect(manager.unlockE2ee('senha-errada')).rejects.toBeInstanceOf(
      E2eeWrongPassphraseError,
    );
    expect(manager.getState().e2eeUnlocked).toBe(false);

    // Correct passphrase unlocks and syncs encrypted payload
    await manager.unlockE2ee('senha-forte-123');
    expect(manager.getState().e2eeUnlocked).toBe(true);

    const unlockedReport = await manager.syncNow();
    expect(unlockedReport?.pushedCount).toBe(1);
    expect(manager.getState().status).toBe('synced');
    expect(await db.syncOutbox.count()).toBe(0);

    const rawHubRecords = hub.getRawRecords();
    expect(rawHubRecords).toHaveLength(1);
    expect(rawHubRecords[0].encrypted).toBe(true);
    expect(rawHubRecords[0].payload.toLowerCase()).not.toContain('intranet');
    expect(rawHubRecords[0].payload.toLowerCase()).not.toContain('segredo');

    manager.dispose();
  });

  it('3. never persists the E2EE master passphrase in syncConfigStorage', async () => {
    const db = createIsolatedDb('atoll_mgr_no_pass_persist');
    const storage = createMemoryStoragePort();

    const manager = new SyncManager(db, {
      storage: storage.port,
      kdfIterations: 10_000,
    });

    await manager.init();
    await manager.setupE2ee('senha-forte-123');

    const persistedJson = storage.getSerialized();
    expect(persistedJson).not.toContain('senha-forte-123');

    const rawSettings = storage.getRaw();
    expect(rawSettings.e2eeEnabled).toBe(true);
    expect(rawSettings.e2eeMeta).not.toBeNull();
    expect(rawSettings.e2eeMeta?.v).toBe(1);

    manager.dispose();
  });

  it('4. round-trips atoll://pair URI between managerA and managerB without leaking secrets', async () => {
    const dbA = createIsolatedDb('atoll_mgr_pair_a');
    const dbB = createIsolatedDb('atoll_mgr_pair_b');
    const storageA = createMemoryStoragePort();
    const storageB = createMemoryStoragePort();

    const managerA = new SyncManager(dbA, {
      storage: storageA.port,
      kdfIterations: 10_000,
    });
    const managerB = new SyncManager(dbB, {
      storage: storageB.port,
      kdfIterations: 10_000,
    });

    await managerA.init();
    await managerB.init();

    await managerA.saveDriverConfig('supabase', {
      url: 'https://atoll-demo.supabase.co',
      anonKey: 'anon-public-key-xyz',
      email: 'user@atoll.app',
      password: 'super-secret-db-password',
    });

    const pairingUri = managerA.getPairingUri();
    expect(pairingUri).not.toBeNull();
    expect(pairingUri!).toContain('atoll://pair?v=2&d=supabase&cfg=');
    expect(pairingUri!).not.toContain('super-secret-db-password');

    const appliedPayload = await managerB.applyPairingUri(pairingUri!);
    expect(appliedPayload).toEqual({
      v: 2,
      driver: 'supabase',
      config: {
        url: 'https://atoll-demo.supabase.co',
        anonKey: 'anon-public-key-xyz',
      },
    });

    expect(managerB.getState().activeDriver).toBe('supabase');
    expect(managerB.getSettings().driverConfigs.supabase).toEqual({
      url: 'https://atoll-demo.supabase.co',
      anonKey: 'anon-public-key-xyz',
    });
    expect(storageB.getSerialized()).not.toContain('super-secret-db-password');

    managerA.dispose();
    managerB.dispose();
  });
});
