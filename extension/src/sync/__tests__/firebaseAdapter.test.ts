import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SyncRecord } from '../../core/types';
import { createAtollDb, type AtollDatabase } from '../../db/atollDb';
import {
  addTabToIslandUseCase,
  createIslandUseCase,
  deleteIslandUseCase,
} from '../../db/useCases/islands';
import { saveBookmarkUseCase } from '../../db/useCases/saveBookmark';
import {
  decodeFirestoreDocumentToSyncRecord,
  encodeSyncRecordToFirestoreDocument,
  FirebaseAdapter,
  type FirestoreDocument,
} from '../adapters/firebaseAdapter';
import { createE2eeMeta, unlockE2eeMeta } from '../cryptoVault';
import { SyncEngine } from '../syncEngine';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

interface MockFirebaseServerOptions {
  projectId?: string;
  apiKey?: string;
  email?: string;
  password?: string;
  uid?: string;
  expireTokenOnce?: boolean;
}

class MockFirebaseServer {
  readonly projectId: string;
  readonly apiKey: string;
  readonly email: string;
  readonly password: string;
  readonly uid: string;
  readonly documents = new Map<string, FirestoreDocument>();

  validIdToken = 'id-token-v1';
  validRefreshToken = 'refresh-token-v1';
  expireTokenOnce: boolean;
  refreshCalls = 0;
  signInCalls = 0;

  constructor(options: MockFirebaseServerOptions = {}) {
    this.projectId = options.projectId ?? 'atoll-byob-demo';
    this.apiKey = options.apiKey ?? 'AIzaMockWebApiKey123';
    this.email = options.email ?? 'user@atoll.app';
    this.password = options.password ?? 'firebase-pass-123';
    this.uid = options.uid ?? 'uid-firebase-001';
    this.expireTokenOnce = options.expireTokenOnce ?? false;
  }

  private checkAuthHeader(headers: HeadersInit | undefined): boolean {
    const authHeader =
      headers instanceof Headers
        ? headers.get('Authorization')
        : Array.isArray(headers)
          ? headers.find(([k]) => k.toLowerCase() === 'authorization')?.[1]
          : (headers as Record<string, string> | undefined)?.Authorization;

    if (this.expireTokenOnce && authHeader === `Bearer ${this.validIdToken}`) {
      this.expireTokenOnce = false;
      this.validIdToken = 'id-token-v2-refreshed';
      return false;
    }

    return authHeader === `Bearer ${this.validIdToken}`;
  }

  createFetch(): typeof fetch {
    return (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = (init?.method ?? 'GET').toUpperCase();

      // 1. Identity Toolkit signInWithPassword
      if (url.startsWith('https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword')) {
        this.signInCalls += 1;
        const parsedUrl = new URL(url);
        if (parsedUrl.searchParams.get('key') !== this.apiKey) {
          return jsonResponse({ error: { message: 'API_KEY_INVALID' } }, 400);
        }
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          email?: string;
          password?: string;
        };
        if (body.email !== this.email || body.password !== this.password) {
          return jsonResponse({ error: { message: 'INVALID_LOGIN_CREDENTIALS' } }, 400);
        }
        return jsonResponse({
          idToken: this.validIdToken,
          refreshToken: this.validRefreshToken,
          localId: this.uid,
          expiresIn: '3600',
        });
      }

      // 2. Secure Token Refresh
      if (url.startsWith('https://securetoken.googleapis.com/v1/token')) {
        this.refreshCalls += 1;
        const params = new URLSearchParams(String(init?.body ?? ''));
        if (
          params.get('grant_type') !== 'refresh_token' ||
          params.get('refresh_token') !== this.validRefreshToken
        ) {
          return jsonResponse({ error: { message: 'INVALID_REFRESH_TOKEN' } }, 400);
        }
        return jsonResponse({
          id_token: this.validIdToken,
          refresh_token: this.validRefreshToken,
          user_id: this.uid,
          expires_in: '3600',
        });
      }

      // 3. Firestore REST API endpoints (require Bearer idToken)
      if (url.startsWith('https://firestore.googleapis.com/v1/')) {
        if (!this.checkAuthHeader(init?.headers)) {
          return jsonResponse({ error: { message: 'UNAUTHENTICATED' } }, 401);
        }

        // 3a. documents:commit
        if (method === 'POST' && url.endsWith('/documents:commit')) {
          const body = JSON.parse(String(init?.body ?? '{}')) as {
            writes: Array<{ update: FirestoreDocument }>;
          };
          for (const write of body.writes) {
            const doc = write.update;
            const existing = this.documents.get(doc.name);
            const incomingUpdatedAt = Number(doc.fields.updatedAt.integerValue);
            const existingUpdatedAt = existing
              ? Number(existing.fields.updatedAt.integerValue)
              : -1;
            if (!existing || incomingUpdatedAt >= existingUpdatedAt) {
              this.documents.set(doc.name, structuredClone(doc));
            }
          }
          return jsonResponse({ writeResults: body.writes.map(() => ({})) });
        }

        // 3b. users/{uid}:runQuery
        if (method === 'POST' && url.includes(':runQuery')) {
          const body = JSON.parse(String(init?.body ?? '{}')) as {
            structuredQuery: {
              where?: {
                fieldFilter?: {
                  value?: { integerValue?: string };
                };
              };
            };
          };
          const sinceMs = Number(
            body.structuredQuery.where?.fieldFilter?.value?.integerValue ?? '0',
          );
          const prefix = `projects/${this.projectId}/databases/(default)/documents/users/${this.uid}/vault_records/`;
          const matching = Array.from(this.documents.values())
            .filter(
              (doc) =>
                doc.name.startsWith(prefix) &&
                Number(doc.fields.updatedAt.integerValue) >= sinceMs,
            )
            .sort(
              (a, b) =>
                Number(a.fields.updatedAt.integerValue) -
                Number(b.fields.updatedAt.integerValue),
            )
            .map((document) => ({ document: structuredClone(document) }));

          return jsonResponse(matching.length > 0 ? matching : [{ readTime: '2026-01-01T00:00:00Z' }]);
        }

        // 3c. GET collection (testConnection pageSize=1)
        if (method === 'GET' && url.includes('/vault_records?')) {
          const docs = Array.from(this.documents.values()).slice(0, 1);
          return jsonResponse({ documents: docs });
        }

        // 3d. GET single document (e.g. _e2ee_meta)
        if (method === 'GET' && url.includes('/vault_records/')) {
          const docName = url.replace('https://firestore.googleapis.com/v1/', '');
          const found = this.documents.get(docName);
          if (!found) {
            return jsonResponse({ error: { message: 'NOT_FOUND' } }, 404);
          }
          return jsonResponse(structuredClone(found));
        }
      }

      return jsonResponse({ error: { message: `Unhandled mock request: ${method} ${url}` } }, 404);
    }) as typeof fetch;
  }
}

const createdDbs: AtollDatabase[] = [];

function createIsolatedDb(prefix: string): AtollDatabase {
  const db = createAtollDb(`${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`);
  createdDbs.push(db);
  return db;
}

afterEach(async () => {
  vi.useRealTimers();
  while (createdDbs.length > 0) {
    const db = createdDbs.pop();
    if (db) {
      db.close();
      await db.delete();
    }
  }
});

describe('FirebaseAdapter (BYOB Firestore REST + Identity Toolkit)', () => {
  it('1. converts SyncRecord <-> Firestore typed values accurately (including nullValue & integerValue deletedAt)', () => {
    const activeRecord: SyncRecord = {
      id: '01942d8e-7a10-7000-8000-000000000100',
      entityType: 'bookmark',
      updatedAt: 1700000000123,
      deletedAt: null,
      encrypted: true,
      payload: '{"v":1,"iv":"abc","ct":"def"}',
    };

    const encodedActive = encodeSyncRecordToFirestoreDocument(
      'proj-1',
      'user-1',
      activeRecord,
    );
    expect(encodedActive.name).toBe(
      'projects/proj-1/databases/(default)/documents/users/user-1/vault_records/01942d8e-7a10-7000-8000-000000000100',
    );
    expect(encodedActive.fields).toEqual({
      id: { stringValue: activeRecord.id },
      entityType: { stringValue: 'bookmark' },
      updatedAt: { integerValue: '1700000000123' },
      deletedAt: { nullValue: null },
      encrypted: { booleanValue: true },
      payload: { stringValue: activeRecord.payload },
    });
    expect(decodeFirestoreDocumentToSyncRecord(encodedActive)).toEqual(activeRecord);

    const tombstoneRecord: SyncRecord = {
      id: '01942d8e-7a10-7000-8000-000000000101',
      entityType: 'island',
      updatedAt: 1700000000000,
      deletedAt: 1700000000000,
      encrypted: false,
      payload: '{"id":"01942d8e-7a10-7000-8000-000000000101"}',
    };

    const encodedTombstone = encodeSyncRecordToFirestoreDocument(
      'proj-1',
      'user-1',
      tombstoneRecord,
    );
    expect(encodedTombstone.fields.deletedAt).toEqual({ integerValue: '1700000000000' });
    expect(encodedTombstone.fields.encrypted).toEqual({ booleanValue: false });
    expect(decodeFirestoreDocumentToSyncRecord(encodedTombstone)).toEqual(tombstoneRecord);
  });

  it('2. integrates end-to-end with SyncEngine across dbA <-> dbB (including tombstones and E2EE)', async () => {
    const server = new MockFirebaseServer();
    const fetchMock = server.createFetch();
    const dbA = createIsolatedDb('atoll_fb_a');
    const dbB = createIsolatedDb('atoll_fb_b');

    const adapterA = new FirebaseAdapter({ fetchImpl: fetchMock });
    const adapterB = new FirebaseAdapter({ fetchImpl: fetchMock });

    const cfg = {
      projectId: server.projectId,
      apiKey: server.apiKey,
      email: server.email,
      password: server.password,
    };
    await adapterA.configure(cfg);
    await adapterB.configure(cfg);

    expect((await adapterA.testConnection()).ok).toBe(true);

    // Setup E2EE meta through FirebaseAdapter
    const passphrase = 'firebase-e2ee-master-password';
    const { meta, key: keyA } = await createE2eeMeta(passphrase, undefined, undefined, 10_000);
    await adapterA.saveE2eeMeta(meta, 1_000);

    const fetchedMeta = await adapterB.fetchE2eeMeta();
    expect(fetchedMeta).toEqual(meta);
    const keyB = await unlockE2eeMeta(passphrase, fetchedMeta!);

    const engineA = new SyncEngine(dbA, adapterA, { cryptoKey: keyA });
    const engineB = new SyncEngine(dbB, adapterB, { cryptoKey: keyB });

    const island = await createIslandUseCase(
      dbA,
      { name: 'Pesquisa Firebase', colorToken: 'purple' },
      2_000,
    );
    const { tab } = await addTabToIslandUseCase(
      dbA,
      island.id,
      { url: 'https://firebase.google.com/docs/firestore', title: 'Firestore Docs', sourceDevice: 'pc-a' },
      2_100,
    );
    const { bookmark } = await saveBookmarkUseCase(
      dbA,
      {
        rawUrl: 'https://intranet.empresa.com/segredo-fb',
        title: 'Segredo Firebase',
        folderPath: 'Privado',
      },
      2_200,
    );

    await engineA.syncOnce(2_300);

    // Verify encrypted payload stored in Firestore never leaks plaintext
    const storedBookmarkDoc = Array.from(server.documents.values()).find(
      (doc) => doc.fields.id.stringValue === bookmark.id,
    );
    expect(storedBookmarkDoc?.fields.encrypted.booleanValue).toBe(true);
    expect(storedBookmarkDoc?.fields.payload.stringValue).not.toContain('intranet');
    expect(storedBookmarkDoc?.fields.payload.stringValue).not.toContain('Segredo');

    // Sync to Device B
    await engineB.syncOnce(2_400);
    expect(await dbB.islands.get(island.id)).toEqual(island);
    expect(await dbB.islandTabs.get(tab.id)).toEqual(tab);
    expect(await dbB.bookmarks.get(bookmark.id)).toEqual(bookmark);
    expect(await dbB.syncOutbox.count()).toBe(0);

    // Propagate island + child tab tombstones
    await deleteIslandUseCase(dbA, island.id, 5_000);
    await engineA.syncOnce(5_100);
    await engineB.syncOnce(5_200);

    expect((await dbB.islands.get(island.id))?.deletedAt).toBe(5_000);
    expect((await dbB.islandTabs.get(tab.id))?.deletedAt).toBe(5_000);
  });

  it('3. automatically refreshes idToken via securetoken when Firestore returns 401 on first attempt', async () => {
    const server = new MockFirebaseServer({ expireTokenOnce: true });
    const adapter = new FirebaseAdapter({ fetchImpl: server.createFetch() });

    await adapter.configure({
      projectId: server.projectId,
      apiKey: server.apiKey,
      idToken: server.validIdToken,
      refreshToken: server.validRefreshToken,
      localId: server.uid,
    });

    const conn = await adapter.testConnection();
    expect(conn.ok).toBe(true);
    expect(server.refreshCalls).toBe(1);
    expect(server.signInCalls).toBe(0);

    // Subsequent push succeeds with the newly refreshed idToken without another refresh
    await adapter.pushDeltas([
      {
        id: '01942d8e-7a10-7000-8000-000000000200',
        entityType: 'bookmark',
        updatedAt: 10_000,
        deletedAt: null,
        encrypted: false,
        payload: '{"ok":true}',
      },
    ]);
    expect(server.refreshCalls).toBe(1);
    expect(server.documents.size).toBe(1);
  });

  it('4. exportPairingConfig exposes ONLY projectId and apiKey (zero credentials or passphrases)', async () => {
    const server = new MockFirebaseServer();
    const adapter = new FirebaseAdapter({ fetchImpl: server.createFetch() });

    await adapter.configure({
      projectId: server.projectId,
      apiKey: server.apiKey,
      email: server.email,
      password: server.password,
      idToken: 'secret-id-token',
      refreshToken: 'secret-refresh-token',
      localId: server.uid,
      passphrase: 'secret-e2ee-passphrase',
    });

    const pairing = adapter.exportPairingConfig();
    expect(pairing).toEqual({
      v: 2,
      driver: 'firebase',
      config: {
        projectId: server.projectId,
        apiKey: server.apiKey,
      },
    });
    expect(Object.keys(pairing.config).sort()).toEqual(['apiKey', 'projectId']);
    const serialized = JSON.stringify(pairing);
    expect(serialized).not.toContain(server.password);
    expect(serialized).not.toContain('secret-id-token');
    expect(serialized).not.toContain('secret-refresh-token');
    expect(serialized).not.toContain('secret-e2ee-passphrase');
  });

  it('5. subscribe polls incrementally and stops cleanly when unsubscribe is called', async () => {
    vi.useFakeTimers();
    const server = new MockFirebaseServer();
    const fetchMock = server.createFetch();

    const writer = new FirebaseAdapter({ fetchImpl: fetchMock });
    const listener = new FirebaseAdapter({ fetchImpl: fetchMock, pollIntervalMs: 1_000 });

    const cfg = {
      projectId: server.projectId,
      apiKey: server.apiKey,
      email: server.email,
      password: server.password,
    };
    await writer.configure(cfg);
    await listener.configure(cfg);

    const received: SyncRecord[] = [];
    const unsubscribe = listener.subscribe((records) => {
      received.push(...records);
    });

    await writer.pushDeltas([
      {
        id: '01942d8e-7a10-7000-8000-000000000300',
        entityType: 'bookmark',
        updatedAt: 12_000,
        deletedAt: null,
        encrypted: false,
        payload: '{"v":1}',
      },
    ]);

    await vi.advanceTimersByTimeAsync(1_050);
    expect(received).toHaveLength(1);
    expect(received[0].id).toBe('01942d8e-7a10-7000-8000-000000000300');

    unsubscribe();

    await writer.pushDeltas([
      {
        id: '01942d8e-7a10-7000-8000-000000000301',
        entityType: 'bookmark',
        updatedAt: 13_000,
        deletedAt: null,
        encrypted: false,
        payload: '{"v":2}',
      },
    ]);

    await vi.advanceTimersByTimeAsync(2_500);
    expect(received).toHaveLength(1);
  });
});
