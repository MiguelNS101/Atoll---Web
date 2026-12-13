import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import type { Island, IslandTab } from '../../core/types';
import { generateUuidV7 } from '../../core/uuidv7';
import { createAtollDb, type AtollDatabase } from '../atollDb';
import { softDeleteEntity, upsertIsland, upsertIslandTab } from '../outboxRepository';
import { saveBookmarkUseCase } from '../useCases/saveBookmark';

const openedDatabases: AtollDatabase[] = [];

function createTestDb(): AtollDatabase {
  const db = createAtollDb(`atoll_test_${Math.random().toString(36).slice(2)}`);
  openedDatabases.push(db);
  return db;
}

afterEach(async () => {
  while (openedDatabases.length > 0) {
    const db = openedDatabases.pop()!;
    db.close();
    await db.delete();
  }
});

describe('AtollDatabase, OutboxRepository & saveBookmarkUseCase', () => {
  it('creates a normalized and categorized bookmark and writes 1 entry in syncOutbox', async () => {
    const db = createTestDb();
    const now = 1735700000000;

    const result = await saveBookmarkUseCase(
      db,
      {
        rawUrl: '  https://docs.meusite.com.br/guia/docker-setup/?utm_source=twitter&b=2&a=1  ',
        title: 'Guia Docker Setup',
      },
      now,
    );

    expect(result.status).toBe('created');
    expect(result.bookmark.canonicalUrl).toBe(
      'https://docs.meusite.com.br/guia/docker-setup?a=1&b=2',
    );
    expect(result.bookmark.domain).toBe('meusite.com.br');
    expect(result.bookmark.subdomain).toBe('docs');
    expect(result.bookmark.folderPath).toBe('Dev & Tech');
    expect(result.bookmark.tags).toContain('docker');
    expect(result.bookmark.deletedAt).toBeNull();

    const storedBookmarks = await db.bookmarks.toArray();
    expect(storedBookmarks).toHaveLength(1);
    expect(storedBookmarks[0].id).toBe(result.bookmark.id);

    const outbox = await db.syncOutbox.toArray();
    expect(outbox).toHaveLength(1);
    expect(outbox[0]).toEqual({
      entityType: 'bookmark',
      entityId: result.bookmark.id,
      operation: 'upsert',
      updatedAt: now,
    });
  });

  it('deduplicates equivalent canonical URLs, returns created then merged, and merges tags', async () => {
    const db = createTestDb();
    const t1 = 1735700100000;
    const t2 = 1735700200000;

    const first = await saveBookmarkUseCase(
      db,
      {
        rawUrl: 'https://github.com/org/repo/',
        title: 'Org Repo',
        tags: ['favorito'],
      },
      t1,
    );
    expect(first.status).toBe('created');

    const second = await saveBookmarkUseCase(
      db,
      {
        rawUrl: 'https://github.com/org/repo?utm_source=x',
        title: 'Org Repo',
        tags: ['sync', 'offline'],
      },
      t2,
    );
    expect(second.status).toBe('merged');
    expect(second.bookmark.id).toBe(first.bookmark.id);
    expect(second.bookmark.createdAt).toBe(t1);
    expect(second.bookmark.updatedAt).toBe(t2);
    expect(second.bookmark.tags).toContain('favorito');
    expect(second.bookmark.tags).toContain('sync');
    expect(second.bookmark.tags).toContain('offline');
    expect(second.bookmark.tags.length).toBeLessThanOrEqual(8);

    const activeBookmarks = (await db.bookmarks.toArray()).filter((b) => b.deletedAt === null);
    expect(activeBookmarks).toHaveLength(1);

    const outbox = await db.syncOutbox.toArray();
    expect(outbox).toHaveLength(1);
    expect(outbox[0].entityId).toBe(first.bookmark.id);
    expect(outbox[0].updatedAt).toBe(t2);
  });

  it('cascades soft-delete tombstones from an island to its 2 child islandTabs and queues 3 outbox entries', async () => {
    const db = createTestDb();
    const createdAt = 1735700300000;
    const deletedAt = 1735700400000;

    const island: Island = {
      id: generateUuidV7(createdAt),
      name: 'Projeto Atoll',
      colorToken: 'blue',
      icon: 'layers',
      status: 'active',
      sortOrder: 0,
      isPinned: false,
      createdAt,
      updatedAt: createdAt,
      deletedAt: null,
    };

    const tab1: IslandTab = {
      id: generateUuidV7(createdAt + 1),
      islandId: island.id,
      url: 'https://github.com/atoll/core',
      canonicalUrl: 'https://github.com/atoll/core',
      title: 'Atoll Core',
      domain: 'github.com',
      faviconUrl: null,
      sortOrder: 0,
      isPinned: false,
      sourceDevice: 'pc-dev',
      createdAt: createdAt + 1,
      updatedAt: createdAt + 1,
      deletedAt: null,
    };

    const tab2: IslandTab = {
      id: generateUuidV7(createdAt + 2),
      islandId: island.id,
      url: 'https://developer.android.com/compose',
      canonicalUrl: 'https://developer.android.com/compose',
      title: 'Jetpack Compose',
      domain: 'android.com',
      faviconUrl: null,
      sortOrder: 1,
      isPinned: false,
      sourceDevice: 'pc-dev',
      createdAt: createdAt + 2,
      updatedAt: createdAt + 2,
      deletedAt: null,
    };

    await upsertIsland(db, island, createdAt);
    await upsertIslandTab(db, tab1, createdAt + 1);
    await upsertIslandTab(db, tab2, createdAt + 2);

    await softDeleteEntity(db, 'island', island.id, deletedAt);

    const storedIsland = await db.islands.get(island.id);
    const storedTab1 = await db.islandTabs.get(tab1.id);
    const storedTab2 = await db.islandTabs.get(tab2.id);

    expect(storedIsland?.deletedAt).toBe(deletedAt);
    expect(storedIsland?.updatedAt).toBe(deletedAt);
    expect(storedTab1?.deletedAt).toBe(deletedAt);
    expect(storedTab1?.updatedAt).toBe(deletedAt);
    expect(storedTab2?.deletedAt).toBe(deletedAt);
    expect(storedTab2?.updatedAt).toBe(deletedAt);

    const outbox = await db.syncOutbox.toArray();
    expect(outbox).toHaveLength(3);
    expect(outbox.every((entry) => entry.operation === 'delete')).toBe(true);
    expect(outbox.every((entry) => entry.updatedAt === deletedAt)).toBe(true);

    const outboxKeys = outbox.map((entry) => `${entry.entityType}:${entry.entityId}`).sort();
    expect(outboxKeys).toEqual(
      [
        `island:${island.id}`,
        `island_tab:${tab1.id}`,
        `island_tab:${tab2.id}`,
      ].sort(),
    );
  });
});
