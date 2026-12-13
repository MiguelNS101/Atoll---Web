import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import { createAtollDb, type AtollDatabase } from '../../db/atollDb';
import { addTabToIslandUseCase, createIslandUseCase } from '../../db/useCases/islands';
import { saveBookmarkUseCase } from '../../db/useCases/saveBookmark';
import {
  SupabaseAdapter,
  type SupabaseLikeClient,
  type SupabaseRealtimeChannelLike,
  type SupabaseRealtimePayload,
  type SupabaseSessionLike,
  type SupabaseVaultRow,
} from '../adapters/supabaseAdapter';
import { createE2eeMeta, unlockE2eeMeta } from '../cryptoVault';
import { SyncEngine } from '../syncEngine';

interface MockSupabaseBackendOptions {
  validEmail?: string;
  validPassword?: string;
  userId?: string;
}

class MockSupabaseBackend {
  readonly rows = new Map<string, SupabaseVaultRow & { server_seq: number }>();
  private seq = 0;
  private readonly channels = new Set<{
    filter?: string;
    callback: (payload: SupabaseRealtimePayload) => void;
    channelRef: SupabaseRealtimeChannelLike;
  }>();
  readonly validEmail: string;
  readonly validPassword: string;
  readonly userId: string;
  removedChannelCount = 0;

  constructor(options: MockSupabaseBackendOptions = {}) {
    this.validEmail = options.validEmail ?? 'user@atoll.app';
    this.validPassword = options.validPassword ?? 'super-secret-pass';
    this.userId = options.userId ?? '00000000-0000-4000-8000-000000000001';
  }

  private keyFor(userId: string, id: string): string {
    return `${userId}:${id}`;
  }

  upsertRows(incoming: SupabaseVaultRow[]): void {
    for (const row of incoming) {
      const uid = row.user_id ?? this.userId;
      const key = this.keyFor(uid, row.id);
      const existing = this.rows.get(key);
      const incomingUpdatedAt = Number(row.updated_at);
      const incomingDeletedAt = row.deleted_at === null ? null : Number(row.deleted_at);

      if (existing) {
        const existingUpdatedAt = Number(existing.updated_at);
        const existingDeletedAt =
          existing.deleted_at === null ? null : Number(existing.deleted_at);
        if (
          incomingUpdatedAt < existingUpdatedAt ||
          (incomingUpdatedAt === existingUpdatedAt &&
            existingDeletedAt !== null &&
            incomingDeletedAt === null)
        ) {
          continue;
        }
      }

      this.seq += 1;
      const stored: SupabaseVaultRow & { server_seq: number } = {
        ...row,
        user_id: uid,
        updated_at: incomingUpdatedAt,
        deleted_at: incomingDeletedAt,
        server_seq: this.seq,
      };
      this.rows.set(key, stored);
    }
  }

  emitRealtimeChange(row: SupabaseVaultRow): void {
    const uid = row.user_id ?? this.userId;
    const expectedFilter = `user_id=eq.${uid}`;
    for (const entry of this.channels) {
      if (!entry.filter || entry.filter === expectedFilter) {
        entry.callback({ eventType: 'INSERT', new: { ...row, user_id: uid } });
      }
    }
  }

  createClient(): SupabaseLikeClient {
    let session: SupabaseSessionLike | null = null;

    return {
      auth: {
        getSession: async () => ({
          data: { session },
          error: null,
        }),
        signInWithPassword: async ({ email, password }) => {
          if (email === this.validEmail && password === this.validPassword) {
            session = {
              user: { id: this.userId },
              access_token: 'mock-access-token',
              refresh_token: 'mock-refresh-token',
            };
            return { data: { session, user: session.user }, error: null };
          }
          return {
            data: { session: null, user: null },
            error: { message: 'Invalid login credentials' },
          };
        },
        setSession: async ({ access_token, refresh_token }) => {
          if (access_token === 'valid-token' && refresh_token === 'valid-refresh') {
            session = {
              user: { id: this.userId },
              access_token,
              refresh_token,
            };
            return { data: { session }, error: null };
          }
          return {
            data: { session: null },
            error: { message: 'Invalid session token' },
          };
        },
      },
      from: (table: string) => {
        if (table !== 'vault_records') {
          throw new Error(`Unexpected table: ${table}`);
        }
        return {
          select: () => ({
            limit: async (count: number) => {
              if (!session) {
                return { data: null, error: { message: 'JWT required' } };
              }
              const list = Array.from(this.rows.values())
                .filter((r) => r.user_id === session!.user.id)
                .slice(0, count);
              return { data: list, error: null };
            },
            eq: (col: string, value: string) => ({
              maybeSingle: async () => {
                if (!session) {
                  return { data: null, error: { message: 'JWT required' } };
                }
                const match = Array.from(this.rows.values()).find(
                  (r) =>
                    r.user_id === session!.user.id &&
                    String((r as unknown as Record<string, unknown>)[col]) === value,
                );
                return { data: match ? { ...match } : null, error: null };
              },
            }),
            gt: (_col: string, seqValue: number) => ({
              order: (_orderCol: string, { ascending }: { ascending: boolean }) => ({
                limit: async (count: number) => {
                  if (!session) {
                    return { data: null, error: { message: 'JWT required' } };
                  }
                  const list = Array.from(this.rows.values())
                    .filter((r) => r.user_id === session!.user.id && r.server_seq > seqValue)
                    .sort((a, b) =>
                      ascending ? a.server_seq - b.server_seq : b.server_seq - a.server_seq,
                    )
                    .slice(0, count)
                    .map((r) => ({ ...r }));
                  return { data: list, error: null };
                },
              }),
            }),
          }),
          upsert: async (rows: SupabaseVaultRow[], opts: { onConflict: string }) => {
            if (!session) {
              return { error: { message: 'JWT required' } };
            }
            if (opts.onConflict !== 'user_id,id') {
              return { error: { message: `Unexpected onConflict: ${opts.onConflict}` } };
            }
            this.upsertRows(rows);
            return { error: null };
          },
        };
      },
      channel: () => {
        let registeredFilter: string | undefined;
        let registeredCb: ((payload: SupabaseRealtimePayload) => void) | null = null;

        const channelRef: SupabaseRealtimeChannelLike = {
          on: (_type, filter, cb) => {
            registeredFilter = filter.filter;
            registeredCb = cb;
            return channelRef;
          },
          subscribe: () => {
            if (registeredCb) {
              this.channels.add({
                filter: registeredFilter,
                callback: registeredCb,
                channelRef,
              });
            }
            return channelRef;
          },
        };
        return channelRef;
      },
      removeChannel: async (ch: SupabaseRealtimeChannelLike) => {
        for (const entry of this.channels) {
          if (entry.channelRef === ch) {
            this.channels.delete(entry);
            this.removedChannelCount += 1;
          }
        }
      },
    };
  }
}

const createdDbs: AtollDatabase[] = [];

function createIsolatedDb(prefix: string): AtollDatabase {
  const db = createAtollDb(`${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`);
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

describe('SupabaseAdapter (BYOB Cloud Sync)', () => {
  it('1. testConnection returns ok: true when authenticated and ok: false on invalid credentials', async () => {
    const backend = new MockSupabaseBackend();

    const validAdapter = new SupabaseAdapter({
      clientFactory: () => backend.createClient(),
    });
    await validAdapter.configure({
      url: 'https://demo-project.supabase.co/',
      anonKey: 'anon-public-key-123',
      email: backend.validEmail,
      password: backend.validPassword,
    });

    const okRes = await validAdapter.testConnection();
    expect(okRes.ok).toBe(true);
    expect(typeof okRes.latencyMs).toBe('number');
    expect(okRes.error).toBeUndefined();

    const badAdapter = new SupabaseAdapter({
      clientFactory: () => backend.createClient(),
    });
    await badAdapter.configure({
      url: 'https://demo-project.supabase.co',
      anonKey: 'anon-public-key-123',
      email: backend.validEmail,
      password: 'wrong-password',
    });

    const failRes = await badAdapter.testConnection();
    expect(failRes.ok).toBe(false);
    expect(failRes.error).toContain('Invalid login credentials');
  });

  it('2. maps camelCase <-> snake_case, respects incremental server_seq, and syncs dbA <-> dbB with E2EE', async () => {
    const backend = new MockSupabaseBackend();
    const dbA = createIsolatedDb('atoll_supa_a');
    const dbB = createIsolatedDb('atoll_supa_b');

    // Use pageSize: 2 to also exercise multi-page pull pagination
    const adapterA = new SupabaseAdapter({
      clientFactory: () => backend.createClient(),
      pageSize: 2,
    });
    const adapterB = new SupabaseAdapter({
      clientFactory: () => backend.createClient(),
      pageSize: 2,
    });

    const baseConfig = {
      url: 'https://demo-project.supabase.co',
      anonKey: 'anon-public-key-123',
      email: backend.validEmail,
      password: backend.validPassword,
    };
    await adapterA.configure(baseConfig);
    await adapterB.configure(baseConfig);

    // Save E2EE metadata from Device A and unlock on Device B
    const passphrase = 'supabase-byob-e2ee-pass';
    const { meta, key: keyA } = await createE2eeMeta(passphrase, undefined, undefined, 10_000);
    await adapterA.saveE2eeMeta(meta, 1_000);

    const fetchedMeta = await adapterB.fetchE2eeMeta();
    expect(fetchedMeta).toEqual(meta);
    const keyB = await unlockE2eeMeta(passphrase, fetchedMeta!);

    const engineA = new SyncEngine(dbA, adapterA, { cryptoKey: keyA });
    const engineB = new SyncEngine(dbB, adapterB, { cryptoKey: keyB });

    const island = await createIslandUseCase(
      dbA,
      { name: 'Projeto Supabase', colorToken: 'green' },
      1_100,
    );
    const { tab } = await addTabToIslandUseCase(
      dbA,
      island.id,
      { url: 'https://supabase.com/docs', title: 'Supabase Docs', sourceDevice: 'pc-a' },
      1_200,
    );
    const { bookmark } = await saveBookmarkUseCase(
      dbA,
      {
        rawUrl: 'https://intranet.acme.dev/roadmap',
        title: 'Roadmap Confidencial',
        folderPath: 'Trabalho/Cloud',
        tags: ['supabase', 'sync'],
      },
      1_300,
    );

    const pushReport = await engineA.syncOnce(1_400);
    expect(pushReport.pushedCount).toBe(3);

    // Verify snake_case storage and E2EE confidentiality on server
    const storedBookmarkRow = Array.from(backend.rows.values()).find(
      (r) => r.id === bookmark.id,
    );
    expect(storedBookmarkRow).toBeDefined();
    expect(storedBookmarkRow?.entity_type).toBe('bookmark');
    expect(storedBookmarkRow?.updated_at).toBe(1_300);
    expect(storedBookmarkRow?.deleted_at).toBeNull();
    expect(storedBookmarkRow?.encrypted).toBe(true);
    expect(storedBookmarkRow?.payload).not.toContain('intranet');
    expect(storedBookmarkRow?.payload).not.toContain('Roadmap');

    // Pull on Device B across multiple pages (4 rows total including _e2ee_meta)
    const pullReport = await engineB.syncOnce(1_500);
    expect(pullReport.pulledCount).toBe(4);
    expect(pullReport.appliedCount).toBe(3); // _e2ee_meta ignored cleanly by SyncEngine
    expect(Number(pullReport.nextCursor)).toBe(4);
    expect(await dbB.syncOutbox.count()).toBe(0);

    expect(await dbB.islands.get(island.id)).toEqual(island);
    expect(await dbB.islandTabs.get(tab.id)).toEqual(tab);
    expect(await dbB.bookmarks.get(bookmark.id)).toEqual(bookmark);

    // Subsequent pull with saved cursor returns 0 records
    const incrementalPull = await engineB.pullChanges(1_600);
    expect(incrementalPull.pulledCount).toBe(0);
    expect(incrementalPull.nextCursor).toBe('4');
  });

  it('3. subscribe fires onRemoteChange on Realtime events and stops cleanly after unsubscribe', async () => {
    const backend = new MockSupabaseBackend();
    const adapter = new SupabaseAdapter({
      clientFactory: () => backend.createClient(),
    });
    await adapter.configure({
      url: 'https://demo-project.supabase.co',
      anonKey: 'anon-public-key-123',
      email: backend.validEmail,
      password: backend.validPassword,
    });
    await adapter.testConnection();

    const received: Array<{ id: string; entityType: string }> = [];
    const unsubscribe = adapter.subscribe((records) => {
      for (const r of records) {
        received.push({ id: r.id, entityType: r.entityType });
      }
    });

    backend.emitRealtimeChange({
      user_id: backend.userId,
      id: '01942d8e-7a10-7000-8000-000000000010',
      entity_type: 'bookmark',
      updated_at: 5_000,
      deleted_at: null,
      encrypted: false,
      payload: '{}',
    });

    expect(received).toHaveLength(1);
    expect(received[0]).toEqual({
      id: '01942d8e-7a10-7000-8000-000000000010',
      entityType: 'bookmark',
    });

    unsubscribe();
    expect(backend.removedChannelCount).toBe(1);

    backend.emitRealtimeChange({
      user_id: backend.userId,
      id: '01942d8e-7a10-7000-8000-000000000011',
      entity_type: 'bookmark',
      updated_at: 6_000,
      deleted_at: null,
      encrypted: false,
      payload: '{}',
    });

    expect(received).toHaveLength(1);
  });

  it('4. exportPairingConfig exposes ONLY url and anonKey (zero credentials or passphrases)', async () => {
    const backend = new MockSupabaseBackend();
    const adapter = new SupabaseAdapter({
      clientFactory: () => backend.createClient(),
    });
    await adapter.configure({
      url: 'https://demo-project.supabase.co/',
      anonKey: 'anon-public-key-123',
      email: backend.validEmail,
      password: backend.validPassword,
      accessToken: 'secret-access-token',
      refreshToken: 'secret-refresh-token',
      passphrase: 'secret-e2ee-passphrase',
    });

    const pairing = adapter.exportPairingConfig();
    expect(pairing).toEqual({
      v: 2,
      driver: 'supabase',
      config: {
        url: 'https://demo-project.supabase.co',
        anonKey: 'anon-public-key-123',
      },
    });
    expect(Object.keys(pairing.config).sort()).toEqual(['anonKey', 'url']);
    const serialized = JSON.stringify(pairing);
    expect(serialized).not.toContain(backend.validPassword);
    expect(serialized).not.toContain('secret-access-token');
    expect(serialized).not.toContain('secret-refresh-token');
    expect(serialized).not.toContain('secret-e2ee-passphrase');
  });
});
