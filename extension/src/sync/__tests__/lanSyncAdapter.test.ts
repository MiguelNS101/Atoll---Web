import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import type { SyncRecord } from '../../core/types';
import { createAtollDb, type AtollDatabase } from '../../db/atollDb';
import { saveBookmarkUseCase } from '../../db/useCases/saveBookmark';
import {
  LanSyncAdapter,
  type WebSocketLike,
} from '../adapters/lanSyncAdapter';
import { createE2eeMeta, unlockE2eeMeta, type E2eeMeta } from '../cryptoVault';
import { SyncEngine } from '../syncEngine';

function getHeader(headers: HeadersInit | undefined, name: string): string | null {
  if (!headers) return null;
  if (headers instanceof Headers) {
    return headers.get(name);
  }
  if (Array.isArray(headers)) {
    const found = headers.find(([k]) => k.toLowerCase() === name.toLowerCase());
    return found ? found[1] : null;
  }
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === name.toLowerCase()) {
      return v;
    }
  }
  return null;
}

class MockWebSocket implements WebSocketLike {
  readonly url: string;
  readyState = 1;
  closed = false;
  closeCode?: number;
  onopen: ((event?: unknown) => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: ((event?: unknown) => void) | null = null;
  onclose: ((event?: unknown) => void) | null = null;

  constructor(url: string) {
    this.url = url;
  }

  emitOpen(): void {
    this.onopen?.({});
  }

  emitJson(payload: unknown): void {
    this.onmessage?.({ data: JSON.stringify(payload) });
  }

  close(code?: number): void {
    this.closed = true;
    this.closeCode = code;
    this.readyState = 3;
  }
}

class MockLanServerV2 {
  readonly expectedPin: string;
  readonly records = new Map<string, { record: SyncRecord; seq: number }>();
  readonly files = new Map<string, { data: Uint8Array; modified: number }>();
  readonly receivedUploadHeaders: Array<{ rawFileNameHeader: string | null; contentType: string | null }> = [];
  e2eeMeta: E2eeMeta | null = null;
  private seq = 0;

  constructor(expectedPin = '4821') {
    this.expectedPin = expectedPin;
  }

  private isAuthorized(headers: HeadersInit | undefined): boolean {
    if (!this.expectedPin) return true;
    return getHeader(headers, 'x-auth-pin') === this.expectedPin;
  }

  createFetch(): typeof fetch {
    return (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const urlStr = typeof input === 'string' ? input : input.toString();
      const parsed = new URL(urlStr);
      const method = (init?.method ?? 'GET').toUpperCase();

      // GET /api/v2/meta (public)
      if (method === 'GET' && parsed.pathname === '/api/v2/meta') {
        return new Response(
          JSON.stringify({
            version: 2,
            deviceName: 'Pixel 9 Pro (Atoll LAN)',
            pinRequired: Boolean(this.expectedPin),
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      // All remaining endpoints require PIN when enabled
      if (!this.isAuthorized(init?.headers)) {
        return new Response(JSON.stringify({ error: 'PIN inválido' }), {
          status: 401,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      // POST /api/v2/auth/verify
      if (method === 'POST' && parsed.pathname === '/api/v2/auth/verify') {
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      // POST /api/v2/sync/push
      if (method === 'POST' && parsed.pathname === '/api/v2/sync/push') {
        const body = JSON.parse(String(init?.body ?? '{}')) as { records: SyncRecord[] };
        for (const rec of body.records ?? []) {
          const key = `${rec.entityType}:${rec.id}`;
          const existing = this.records.get(key)?.record;
          if (
            !existing ||
            rec.updatedAt > existing.updatedAt ||
            (rec.updatedAt === existing.updatedAt &&
              rec.deletedAt !== null &&
              existing.deletedAt === null)
          ) {
            this.seq += 1;
            this.records.set(key, { record: { ...rec }, seq: this.seq });
          }
        }
        return new Response(JSON.stringify({ ok: true, seq: this.seq }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      // GET /api/v2/sync/pull?since=...
      if (method === 'GET' && parsed.pathname === '/api/v2/sync/pull') {
        const since = Number.parseInt(parsed.searchParams.get('since') ?? '0', 10) || 0;
        const matched = Array.from(this.records.values())
          .filter((entry) => entry.seq > since)
          .sort((a, b) => a.seq - b.seq)
          .map((entry) => ({ ...entry.record }));

        return new Response(
          JSON.stringify({
            records: matched,
            nextCursor: this.seq > 0 ? String(this.seq) : String(since),
            hasMore: false,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      // GET / PUT /api/v2/sync/e2ee-meta
      if (parsed.pathname === '/api/v2/sync/e2ee-meta') {
        if (method === 'GET') {
          return new Response(JSON.stringify({ meta: this.e2eeMeta }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (method === 'PUT') {
          const body = JSON.parse(String(init?.body ?? '{}')) as { meta: E2eeMeta };
          this.e2eeMeta = body.meta;
          return new Response(JSON.stringify({ ok: true }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
      }

      // POST /api/v2/upload
      if (method === 'POST' && parsed.pathname === '/api/v2/upload') {
        const rawFileNameHeader = getHeader(init?.headers, 'x-file-name');
        const contentType = getHeader(init?.headers, 'Content-Type');
        this.receivedUploadHeaders.push({ rawFileNameHeader, contentType });

        if (!rawFileNameHeader) {
          return new Response(JSON.stringify({ error: 'x-file-name missing' }), { status: 400 });
        }
        const fileName = decodeURIComponent(rawFileNameHeader);
        let bytes: Uint8Array;
        if (init?.body instanceof ArrayBuffer) {
          bytes = new Uint8Array(init.body);
        } else if (init?.body instanceof Uint8Array) {
          bytes = new Uint8Array(init.body);
        } else if (init?.body instanceof Blob) {
          bytes = new Uint8Array(await init.body.arrayBuffer());
        } else {
          bytes = new TextEncoder().encode(String(init?.body ?? ''));
        }
        this.files.set(fileName, { data: bytes, modified: 1_700_000_000_000 });
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }

      // GET /api/v2/files
      if (method === 'GET' && parsed.pathname === '/api/v2/files') {
        const list = Array.from(this.files.entries()).map(([name, info]) => ({
          name,
          size: info.data.byteLength,
          modified: info.modified,
        }));
        return new Response(JSON.stringify(list), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      // GET /api/v2/download?file=...
      if (method === 'GET' && parsed.pathname === '/api/v2/download') {
        const fileName = parsed.searchParams.get('file') ?? '';
        const stored = this.files.get(fileName);
        if (!stored) {
          return new Response(JSON.stringify({ error: 'File not found' }), { status: 404 });
        }
        const copy = new Uint8Array(stored.data.byteLength);
        copy.set(stored.data);
        return new Response(copy.buffer, {
          status: 200,
          headers: { 'Content-Type': 'application/octet-stream' },
        });
      }

      // DELETE /api/v2/files?file=...
      if (method === 'DELETE' && parsed.pathname === '/api/v2/files') {
        const fileName = parsed.searchParams.get('file') ?? '';
        if (!this.files.has(fileName)) {
          return new Response(JSON.stringify({ error: 'File not found' }), { status: 404 });
        }
        this.files.delete(fileName);
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }

      return new Response(JSON.stringify({ error: `Unhandled ${method} ${parsed.pathname}` }), {
        status: 404,
      });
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
  while (createdDbs.length > 0) {
    const db = createdDbs.pop();
    if (db) {
      db.close();
      await db.delete();
    }
  }
});

describe('LanSyncAdapter (LAN v2 Sync + WebSocket + File Hub)', () => {
  it('1. rejects invalid PIN with clear error and syncs dbA <-> dbB with E2EE when PIN is valid', async () => {
    const server = new MockLanServerV2('4821');
    const fetchMock = server.createFetch();

    const wrongPinAdapter = new LanSyncAdapter({ fetchImpl: fetchMock });
    await wrongPinAdapter.configure({
      baseUrl: 'http://192.168.1.50:8080/',
      pin: '0000',
    });

    const failedConn = await wrongPinAdapter.testConnection();
    expect(failedConn.ok).toBe(false);
    expect(failedConn.error).toContain('PIN inválido');

    await expect(wrongPinAdapter.pullDeltas(null)).rejects.toThrow(/PIN inválido/);

    // Valid PIN end-to-end sync with E2EE
    const dbA = createIsolatedDb('atoll_lan_a');
    const dbB = createIsolatedDb('atoll_lan_b');

    const adapterA = new LanSyncAdapter({ fetchImpl: fetchMock });
    const adapterB = new LanSyncAdapter({ fetchImpl: fetchMock });
    await adapterA.configure({ baseUrl: 'http://192.168.1.50:8080', pin: '4821' });
    await adapterB.configure({ baseUrl: 'http://192.168.1.50:8080', pin: '4821' });

    expect((await adapterA.testConnection()).ok).toBe(true);

    const passphrase = 'lan-tailscale-e2ee-pass';
    const { meta, key: keyA } = await createE2eeMeta(passphrase, undefined, undefined, 10_000);
    await adapterA.saveE2eeMeta(meta, 1_000);

    const fetchedMeta = await adapterB.fetchE2eeMeta();
    expect(fetchedMeta).toEqual(meta);
    const keyB = await unlockE2eeMeta(passphrase, fetchedMeta!);

    const engineA = new SyncEngine(dbA, adapterA, { cryptoKey: keyA });
    const engineB = new SyncEngine(dbB, adapterB, { cryptoKey: keyB });

    const { bookmark } = await saveBookmarkUseCase(
      dbA,
      {
        rawUrl: 'https://intranet.local/segredo-lan',
        title: 'Segredo LAN',
        folderPath: 'Local/Privado',
      },
      2_000,
    );

    await engineA.syncOnce(2_100);

    const rawServerRec = server.records.get(`bookmark:${bookmark.id}`)?.record;
    expect(rawServerRec?.encrypted).toBe(true);
    expect(rawServerRec?.payload).not.toContain('intranet');
    expect(rawServerRec?.payload).not.toContain('Segredo LAN');

    await engineB.syncOnce(2_200);
    expect(await dbB.bookmarks.get(bookmark.id)).toEqual(bookmark);
    expect(await dbB.syncOutbox.count()).toBe(0);
  });

  it('2. subscribes over WebSocket ws://.../api/v2/ws?pin=..., delivers deltas, and closes cleanly on unsubscribe', async () => {
    const sockets: MockWebSocket[] = [];
    const adapter = new LanSyncAdapter({
      webSocketFactory: (url) => {
        const ws = new MockWebSocket(url);
        sockets.push(ws);
        return ws;
      },
    });

    await adapter.configure({
      baseUrl: 'http://192.168.1.50:8080',
      pin: '4821',
    });

    const received: SyncRecord[] = [];
    const unsubscribe = adapter.subscribe((records) => {
      received.push(...records);
    });

    expect(sockets).toHaveLength(1);
    expect(sockets[0].url).toBe('ws://192.168.1.50:8080/api/v2/ws?pin=4821');

    sockets[0].emitOpen();
    sockets[0].emitJson({
      type: 'delta',
      records: [
        {
          id: '01942d8e-7a10-7000-8000-000000000700',
          entityType: 'bookmark',
          updatedAt: 5_000,
          deletedAt: null,
          encrypted: false,
          payload: '{}',
        },
      ],
    });

    expect(received).toHaveLength(1);
    expect(received[0].id).toBe('01942d8e-7a10-7000-8000-000000000700');

    unsubscribe();
    expect(sockets[0].closed).toBe(true);
    expect(sockets[0].closeCode).toBe(1000);

    // Messages after unsubscribe must be ignored
    sockets[0].emitJson({
      type: 'delta',
      records: [
        {
          id: '01942d8e-7a10-7000-8000-000000000701',
          entityType: 'bookmark',
          updatedAt: 6_000,
          deletedAt: null,
          encrypted: false,
          payload: '{}',
        },
      ],
    });
    expect(received).toHaveLength(1);
  });

  it('3. File Hub client uploads (URL-encoded x-file-name), lists, downloads identical bytes, and deletes files', async () => {
    const server = new MockLanServerV2('4821');
    const adapter = new LanSyncAdapter({ fetchImpl: server.createFetch() });
    await adapter.configure({
      baseUrl: 'http://100.64.0.12:8080',
      pin: '4821',
    });

    const fileName = 'relatório final 2026.bin';
    const payloadBytes = new Uint8Array([0, 1, 2, 42, 128, 254, 255]);

    await adapter.uploadFile({ name: fileName, data: payloadBytes });

    expect(server.receivedUploadHeaders).toHaveLength(1);
    expect(server.receivedUploadHeaders[0].rawFileNameHeader).toBe(
      encodeURIComponent(fileName),
    );
    expect(server.receivedUploadHeaders[0].contentType).toBe('application/octet-stream');

    const files = await adapter.listFiles();
    expect(files).toEqual([
      {
        name: fileName,
        size: payloadBytes.byteLength,
        modified: 1_700_000_000_000,
      },
    ]);

    const downloaded = await adapter.downloadFile(fileName);
    expect(Array.from(downloaded)).toEqual(Array.from(payloadBytes));

    await adapter.deleteFile(fileName);
    expect(await adapter.listFiles()).toEqual([]);
  });

  it('4. exportPairingConfig exposes ONLY baseUrl (zero PIN or passphrase leakage)', async () => {
    const adapter = new LanSyncAdapter();
    await adapter.configure({
      baseUrl: 'http://192.168.1.50:8080/',
      pin: '9988',
      passphrase: 'secret-e2ee-passphrase',
    });

    const pairing = adapter.exportPairingConfig();
    expect(pairing).toEqual({
      v: 2,
      driver: 'lan',
      config: {
        baseUrl: 'http://192.168.1.50:8080',
      },
    });
    expect(Object.keys(pairing.config)).toEqual(['baseUrl']);
    const serialized = JSON.stringify(pairing);
    expect(serialized).not.toContain('9988');
    expect(serialized).not.toContain('secret-e2ee-passphrase');
  });

  it('5. automatically falls back from offline primary Wi-Fi baseUrl to Tailscale fallbackUrl for HTTP, File Hub, and WebSocket', async () => {
    const tailscaleServer = new MockLanServerV2('4821');
    const tailscaleFetch = tailscaleServer.createFetch();

    const routedFetch: typeof fetch = async (input, init) => {
      const urlStr = typeof input === 'string' ? input : input.toString();
      if (urlStr.startsWith('http://192.168.1.50:8080')) {
        throw new Error('EHOSTUNREACH: Wi-Fi LAN offline');
      }
      return tailscaleFetch(input, init);
    };

    const openedSockets: MockWebSocket[] = [];
    const adapter = new LanSyncAdapter({
      fetchImpl: routedFetch,
      probeTimeoutMs: 200,
      webSocketFactory: (url) => {
        const ws = new MockWebSocket(url);
        openedSockets.push(ws);
        return ws;
      },
    });

    await adapter.configure({
      baseUrl: 'http://192.168.1.50:8080',
      fallbackUrl: 'http://100.64.0.12:8080/',
      pin: '4821',
    });

    // Pairing config exports both baseUrl and fallbackUrl (zero PIN)
    expect(adapter.exportPairingConfig()).toEqual({
      v: 2,
      driver: 'lan',
      config: {
        baseUrl: 'http://192.168.1.50:8080',
        fallbackUrl: 'http://100.64.0.12:8080',
      },
    });

    // HTTP testConnection probes primary (fails) and switches seamlessly to Tailscale fallback
    const conn = await adapter.testConnection();
    expect(conn.ok).toBe(true);
    expect(adapter.activeEndpointLabel).toBe('Tailscale / Fallback');
    expect(adapter.activeBaseUrl).toBe('http://100.64.0.12:8080');

    // File Hub works over the resolved Tailscale fallback
    await adapter.uploadFile({
      name: 'backup.bin',
      data: new Uint8Array([9, 8, 7]),
    });
    const listed = await adapter.listFiles();
    expect(listed.map((f) => f.name)).toEqual(['backup.bin']);

    // WebSocket connects to ws://100.64.0.12:8080/api/v2/ws?pin=4821
    const statusEvents: Array<{ connected: boolean; endpointLabel: string | null }> = [];
    const unsubscribe = adapter.subscribe(() => {}, {
      onConnectionChange: (s) => statusEvents.push({ connected: s.connected, endpointLabel: s.endpointLabel }),
    });

    // Allow async probe microtasks to resolve
    await new Promise((r) => setTimeout(r, 20));
    expect(openedSockets).toHaveLength(1);
    expect(openedSockets[0].url).toBe('ws://100.64.0.12:8080/api/v2/ws?pin=4821');

    openedSockets[0].emitOpen();
    expect(statusEvents).toEqual([
      { connected: true, endpointLabel: 'Tailscale / Fallback' },
    ]);

    unsubscribe();
  });

  it('6. SyncManager triggers a silent outbox flush immediately when LAN WebSocket connects or reconnects', async () => {
    const { SyncManager } = await import('../syncManager');
    const { DEFAULT_SYNC_SETTINGS } = await import('../syncConfigStorage');

    const server = new MockLanServerV2('');
    const sockets: MockWebSocket[] = [];
    const db = createIsolatedDb('atoll_lan_silent_flush');

    let storedSettings = { ...DEFAULT_SYNC_SETTINGS, driverConfigs: {} };
    const manager = new SyncManager(db, {
      storage: {
        load: async () => structuredClone(storedSettings),
        save: async (next) => {
          storedSettings = structuredClone(next);
          return structuredClone(storedSettings);
        },
      },
      adapterFactory: async (_driverId, config) => {
        const lan = new LanSyncAdapter({
          fetchImpl: server.createFetch(),
          webSocketFactory: (url) => {
            const ws = new MockWebSocket(url);
            sockets.push(ws);
            return ws;
          },
        });
        await lan.configure(config);
        return lan;
      },
    });

    await manager.init();
    await manager.saveDriverConfig('lan', { baseUrl: 'http://192.168.1.50:8080' });

    // Queue an offline bookmark mutation while phone is offline
    await saveBookmarkUseCase(
      db,
      { rawUrl: 'https://offline-first.atoll.app', title: 'Offline First', folderPath: 'Geral' },
      8_000,
    );
    expect(await db.syncOutbox.count()).toBe(1);

    manager.startRealtime();
    expect(sockets).toHaveLength(1);
    expect(manager.getState().lanOnline).toBe(false);

    // Phone comes online -> WS onopen fires -> silent flush pushes outbox automatically
    sockets[0].emitOpen();
    await new Promise((r) => setTimeout(r, 40));

    expect(manager.getState().lanOnline).toBe(true);
    expect(manager.getState().lanEndpointLabel).toBe('Wi-Fi LAN');
    expect(await db.syncOutbox.count()).toBe(0);
    expect(server.records.size).toBe(1);

    manager.dispose();
  });
});
