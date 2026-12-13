import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import type { SyncRecord } from '../../core/types';
import { createAtollDb, type AtollDatabase } from '../../db/atollDb';
import { updateBookmarkUseCase } from '../../db/useCases/bookmarks';
import {
  addTabToIslandUseCase,
  createIslandUseCase,
  deleteIslandUseCase,
} from '../../db/useCases/islands';
import { saveBookmarkUseCase } from '../../db/useCases/saveBookmark';
import { GistAdapter } from '../adapters/gistAdapter';
import { createE2eeMeta, unlockE2eeMeta } from '../cryptoVault';
import { SyncEngine } from '../syncEngine';

interface StoredMockGist {
  id: string;
  htmlUrl: string;
  public: boolean;
  version: number;
  files: Record<string, string>;
}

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

class MockGitHubGistServer {
  readonly validToken: string;
  readonly gists = new Map<string, StoredMockGist>();
  readonly seenIfNoneMatch: Array<string | null> = [];
  forceTruncated = false;
  rawDownloadCount = 0;
  private idCounter = 0;

  constructor(validToken = 'ghp_test_token_123') {
    this.validToken = validToken;
  }

  seedGist(id: string, filename: string, content: string): void {
    this.gists.set(id, {
      id,
      htmlUrl: `https://gist.github.com/atoll/${id}`,
      public: false,
      version: 1,
      files: { [filename]: content },
    });
  }

  createFetch(): typeof fetch {
    return (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = (init?.method ?? 'GET').toUpperCase();

      const auth = getHeader(init?.headers, 'Authorization');
      if (auth !== `Bearer ${this.validToken}`) {
        return new Response(JSON.stringify({ message: 'Bad credentials' }), {
          status: 401,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      // Raw truncated download endpoint
      if (method === 'GET' && url.startsWith('https://gist.githubusercontent.com/raw/')) {
        this.rawDownloadCount += 1;
        const parts = url.replace('https://gist.githubusercontent.com/raw/', '').split('/');
        const gistId = parts[0];
        const filename = decodeURIComponent(parts[1] ?? '');
        const gist = this.gists.get(gistId);
        if (!gist || !(filename in gist.files)) {
          return new Response('Not Found', { status: 404 });
        }
        return new Response(gist.files[filename], {
          status: 200,
          headers: { 'Content-Type': 'text/plain; charset=utf-8' },
        });
      }

      // POST /gists (createVaultGist)
      if (method === 'POST' && url === 'https://api.github.com/gists') {
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          public?: boolean;
          files?: Record<string, { content: string }>;
        };
        this.idCounter += 1;
        const id = `gist-mock-${this.idCounter}`;
        const files: Record<string, string> = {};
        for (const [name, fileObj] of Object.entries(body.files ?? {})) {
          files[name] = fileObj.content;
        }
        const created: StoredMockGist = {
          id,
          htmlUrl: `https://gist.github.com/atoll/${id}`,
          public: Boolean(body.public),
          version: 1,
          files,
        };
        this.gists.set(id, created);

        return new Response(
          JSON.stringify({
            id: created.id,
            html_url: created.htmlUrl,
            public: created.public,
          }),
          {
            status: 201,
            headers: {
              'Content-Type': 'application/json',
              ETag: `"v${created.version}"`,
            },
          },
        );
      }

      // GET /gists/:id
      const gistMatch = /^https:\/\/api\.github\.com\/gists\/([^/?]+)$/.exec(url);
      if (gistMatch && method === 'GET') {
        const gistId = decodeURIComponent(gistMatch[1]);
        const gist = this.gists.get(gistId);
        if (!gist) {
          return new Response(JSON.stringify({ message: 'Not Found' }), {
            status: 404,
            headers: { 'Content-Type': 'application/json' },
          });
        }

        const currentEtag = `"v${gist.version}"`;
        const ifNoneMatch = getHeader(init?.headers, 'If-None-Match');
        this.seenIfNoneMatch.push(ifNoneMatch);

        if (ifNoneMatch && ifNoneMatch === currentEtag) {
          return new Response(null, {
            status: 304,
            headers: { ETag: currentEtag },
          });
        }

        const filesPayload: Record<
          string,
          { filename: string; content: string; truncated: boolean; raw_url: string }
        > = {};
        for (const [name, content] of Object.entries(gist.files)) {
          filesPayload[name] = {
            filename: name,
            content: this.forceTruncated ? content.slice(0, 10) : content,
            truncated: this.forceTruncated,
            raw_url: `https://gist.githubusercontent.com/raw/${gist.id}/${encodeURIComponent(name)}`,
          };
        }

        return new Response(
          JSON.stringify({
            id: gist.id,
            html_url: gist.htmlUrl,
            files: filesPayload,
          }),
          {
            status: 200,
            headers: {
              'Content-Type': 'application/json',
              ETag: currentEtag,
            },
          },
        );
      }

      // PATCH /gists/:id
      if (gistMatch && method === 'PATCH') {
        const gistId = decodeURIComponent(gistMatch[1]);
        const gist = this.gists.get(gistId);
        if (!gist) {
          return new Response(JSON.stringify({ message: 'Not Found' }), {
            status: 404,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          files?: Record<string, { content: string }>;
        };
        for (const [name, fileObj] of Object.entries(body.files ?? {})) {
          gist.files[name] = fileObj.content;
        }
        gist.version += 1;

        return new Response(
          JSON.stringify({
            id: gist.id,
            html_url: gist.htmlUrl,
          }),
          {
            status: 200,
            headers: {
              'Content-Type': 'application/json',
              ETag: `"v${gist.version}"`,
            },
          },
        );
      }

      return new Response(JSON.stringify({ message: `Unhandled ${method} ${url}` }), {
        status: 404,
        headers: { 'Content-Type': 'application/json' },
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

describe('GistAdapter (BYOB GitHub Gist Sync)', () => {
  it('1. honors ETag / If-None-Match 304 Not Modified and downloads full raw_url when truncated', async () => {
    const server = new MockGitHubGistServer();
    const sampleRecord: SyncRecord = {
      id: '01942d8e-7a10-7000-8000-000000000500',
      entityType: 'bookmark',
      updatedAt: 10_000,
      deletedAt: null,
      encrypted: false,
      payload: '{"id":"01942d8e-7a10-7000-8000-000000000500"}',
    };
    server.seedGist(
      'gist-etag-1',
      'atoll-vault.v2.json',
      JSON.stringify({ schemaVersion: 2, updatedAt: 10_000, records: [sampleRecord] }),
    );

    const adapter = new GistAdapter({ fetchImpl: server.createFetch() });
    await adapter.configure({
      token: server.validToken,
      gistId: 'gist-etag-1',
    });

    // First pull returns 200 with ETag "v1" and the record
    const firstPull = await adapter.pullDeltas(null);
    expect(firstPull.nextCursor).toBe('"v1"');
    expect(firstPull.records).toEqual([sampleRecord]);

    // Second pull with '"v1"' sends If-None-Match: "v1" and gets 304 Not Modified
    const secondPull = await adapter.pullDeltas(firstPull.nextCursor);
    expect(server.seenIfNoneMatch[server.seenIfNoneMatch.length - 1]).toBe('"v1"');
    expect(secondPull).toEqual({
      records: [],
      nextCursor: '"v1"',
      hasMore: false,
    });

    // Truncated file triggers raw_url fallback download
    server.forceTruncated = true;
    const truncatedPull = await adapter.pullDeltas(null);
    expect(server.rawDownloadCount).toBe(1);
    expect(truncatedPull.records).toEqual([sampleRecord]);
  });

  it('2. merges concurrent updates with LWW and syncs dbA <-> dbB end-to-end with E2EE and tombstones', async () => {
    const server = new MockGitHubGistServer();
    const fetchMock = server.createFetch();
    const dbA = createIsolatedDb('atoll_gist_a');
    const dbB = createIsolatedDb('atoll_gist_b');

    const adapterA = new GistAdapter({ fetchImpl: fetchMock });
    await adapterA.configure({ token: server.validToken });
    const created = await adapterA.createVaultGist();

    const adapterB = new GistAdapter({ fetchImpl: fetchMock });
    await adapterB.configure({
      token: server.validToken,
      gistId: created.gistId,
    });

    expect((await adapterB.testConnection()).ok).toBe(true);

    // E2EE meta saved by Device A and unlocked by Device B
    const passphrase = 'gist-e2ee-master-pass';
    const { meta, key: keyA } = await createE2eeMeta(passphrase, undefined, undefined, 10_000);
    await adapterA.saveE2eeMeta(meta, 1_000);

    const fetchedMeta = await adapterB.fetchE2eeMeta();
    expect(fetchedMeta).toEqual(meta);
    const keyB = await unlockE2eeMeta(passphrase, fetchedMeta!);

    const engineA = new SyncEngine(dbA, adapterA, { cryptoKey: keyA });
    const engineB = new SyncEngine(dbB, adapterB, { cryptoKey: keyB });

    // Create island + tab + bookmark on Device A and sync to Device B
    const island = await createIslandUseCase(
      dbA,
      { name: 'Pesquisa Gist', colorToken: 'blue' },
      2_000,
    );
    const { tab } = await addTabToIslandUseCase(
      dbA,
      island.id,
      { url: 'https://docs.github.com/en/rest/gists', title: 'GitHub Gists API', sourceDevice: 'pc-a' },
      2_100,
    );
    const { bookmark } = await saveBookmarkUseCase(
      dbA,
      {
        rawUrl: 'https://intranet.empresa.com/segredo-gist',
        title: 'Segredo Gist V1',
        folderPath: 'Privado',
      },
      2_200,
    );

    await engineA.syncOnce(2_300);
    await engineB.syncOnce(2_400);

    // Raw gist content must never contain plaintext URL/title
    const rawGistContent = server.gists.get(created.gistId)!.files['atoll-vault.v2.json'];
    expect(rawGistContent).not.toContain('intranet');
    expect(rawGistContent).not.toContain('Segredo Gist');

    // Concurrent edits: Device B edits at t=4_000 and pushes first; Device A edits at t=3_000 (older) and pushes later
    await updateBookmarkUseCase(
      dbB,
      bookmark.id,
      { title: 'Título Mais Novo (Device B)' },
      4_000,
    );
    await engineB.syncOnce(4_100);

    await updateBookmarkUseCase(
      dbA,
      bookmark.id,
      { title: 'Título Mais Antigo (Device A)' },
      3_000,
    );
    // Device A's push MUST merge via LWW and NOT overwrite Device B's newer t=4_000 record in Gist
    await engineA.syncOnce(4_200);
    await engineB.syncOnce(4_300);

    expect((await dbA.bookmarks.get(bookmark.id))?.title).toBe('Título Mais Novo (Device B)');
    expect((await dbB.bookmarks.get(bookmark.id))?.title).toBe('Título Mais Novo (Device B)');

    // Tombstone propagation
    await deleteIslandUseCase(dbA, island.id, 6_000);
    await engineA.syncOnce(6_100);
    await engineB.syncOnce(6_200);

    expect((await dbB.islands.get(island.id))?.deletedAt).toBe(6_000);
    expect((await dbB.islandTabs.get(tab.id))?.deletedAt).toBe(6_000);
  });

  it('3. createVaultGist creates a private Gist and exportPairingConfig never leaks token', async () => {
    const server = new MockGitHubGistServer();
    const adapter = new GistAdapter({ fetchImpl: server.createFetch() });
    await adapter.configure({
      token: server.validToken,
      filename: 'custom-atoll.v2.json',
      passphrase: 'secret-e2ee-passphrase',
    });

    const created = await adapter.createVaultGist('Meu Cofre Atoll');
    expect(created.gistId).toBe('gist-mock-1');
    expect(created.htmlUrl).toContain('gist.github.com');

    const stored = server.gists.get(created.gistId);
    expect(stored?.public).toBe(false);
    expect(stored?.files['custom-atoll.v2.json']).toBeDefined();

    const pairing = adapter.exportPairingConfig();
    expect(pairing).toEqual({
      v: 2,
      driver: 'gist',
      config: {
        gistId: created.gistId,
        filename: 'custom-atoll.v2.json',
      },
    });
    expect(Object.keys(pairing.config).sort()).toEqual(['filename', 'gistId']);
    const serialized = JSON.stringify(pairing);
    expect(serialized).not.toContain(server.validToken);
    expect(serialized).not.toContain('secret-e2ee-passphrase');
  });
});
