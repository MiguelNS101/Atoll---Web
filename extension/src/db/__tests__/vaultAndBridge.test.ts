import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import type {
  BrowserTabsAdapter,
  OpenBrowserTab,
  OpenTabsAsGroupResult,
  TabGroupMeta,
} from '../../browser/tabsAdapter';
import {
  aggregateDomains,
  aggregateTags,
  buildFolderTree,
  searchAllEntities,
} from '../../core/vaultQueries';
import { createAtollDb, type AtollDatabase } from '../atollDb';
import {
  batchAddTagsToBookmarksUseCase,
  batchDeleteBookmarksUseCase,
  batchMoveBookmarksUseCase,
  toggleBookmarkFavoriteUseCase,
  updateBookmarkUseCase,
} from '../useCases/bookmarks';
import {
  openFolderAsIslandUseCase,
  promoteIslandToFolderUseCase,
} from '../useCases/islandBookmarkBridge';
import { addTabToIslandUseCase, createIslandUseCase } from '../useCases/islands';
import { saveBookmarkUseCase } from '../useCases/saveBookmark';

class InMemoryTabsAdapter implements BrowserTabsAdapter {
  private nextTabId = 200;
  public openTabs: OpenBrowserTab[] = [];
  public groupedCalls: Array<{ urls: string[]; meta: TabGroupMeta }> = [];

  supportsTabGroups(): boolean {
    return true;
  }

  async getCurrentWindowTabs(): Promise<OpenBrowserTab[]> {
    return this.openTabs.map((t) => ({ ...t }));
  }

  async getCurrentWindowTabGroups() {
    return [];
  }

  async getActiveTab(): Promise<OpenBrowserTab | null> {
    return this.openTabs.find((t) => t.active) ?? null;
  }

  async openTab(
    url: string,
    options?: { active?: boolean; pinned?: boolean },
  ): Promise<number | null> {
    const tabId = this.nextTabId++;
    this.openTabs.push({
      tabId,
      windowId: 1,
      url,
      title: url,
      faviconUrl: null,
      pinned: Boolean(options?.pinned),
      active: options?.active ?? true,
      groupId: null,
      index: this.openTabs.length,
    });
    return tabId;
  }

  async openTabsAsGroup(
    tabs: Array<{ url: string; pinned?: boolean }>,
    groupMeta: TabGroupMeta,
  ): Promise<OpenTabsAsGroupResult> {
    const openedTabIds: number[] = [];
    for (const item of tabs) {
      const id = await this.openTab(item.url, { active: false, pinned: item.pinned });
      if (id !== null) openedTabIds.push(id);
    }
    this.groupedCalls.push({
      urls: tabs.map((t) => t.url),
      meta: groupMeta,
    });
    return { openedTabIds, groupedNatively: true };
  }

  async focusTab(): Promise<void> {}

  async closeTabsSafely(tabIds: number[]): Promise<void> {
    const toClose = new Set(tabIds);
    this.openTabs = this.openTabs.filter((t) => !toClose.has(t.tabId));
  }
}

const openedDatabases: AtollDatabase[] = [];

function createTestDb(): AtollDatabase {
  const db = createAtollDb(`atoll_m23_${Math.random().toString(36).slice(2)}`);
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

describe('Vault Library, Unified Search & Island-Folder Bridge (M2.3)', () => {
  it('1. Deduplicates URLs with PSL (.com.br) and merges tags via saveBookmarkUseCase', async () => {
    const db = createTestDb();

    const first = await saveBookmarkUseCase(
      db,
      {
        rawUrl: 'https://docs.meusite.com.br/guia/',
        title: 'Guia MeuSite',
        tags: ['estudo'],
      },
      1735900000000,
    );
    expect(first.status).toBe('created');

    const second = await saveBookmarkUseCase(
      db,
      {
        rawUrl: 'https://docs.meusite.com.br/guia?utm_source=ig',
        title: 'Guia MeuSite',
        tags: ['android'],
      },
      1735900100000,
    );
    expect(second.status).toBe('merged');

    const activeBookmarks = (await db.bookmarks.toArray()).filter((b) => b.deletedAt === null);
    expect(activeBookmarks).toHaveLength(1);

    const stored = activeBookmarks[0];
    expect(stored.domain).toBe('meusite.com.br');
    expect(stored.subdomain).toBe('docs');
    expect(stored.tags).toContain('estudo');
    expect(stored.tags).toContain('android');
  });

  it('2. Updates bookmark fields inline, toggles favorite, and logs outbox entry', async () => {
    const db = createTestDb();
    const { bookmark } = await saveBookmarkUseCase(
      db,
      {
        rawUrl: 'https://kotlinlang.org/docs/home.html',
        title: 'Kotlin',
      },
      1735900200000,
    );

    await db.syncOutbox.clear();

    const updated = await updateBookmarkUseCase(
      db,
      bookmark.id,
      {
        title: 'Kotlin Official Docs',
        folderPath: '  Trabalho//Dev/Kotlin/ ',
        notes: 'Consultar seção de coroutines',
        isFavorite: true,
      },
      1735900300000,
    );

    expect(updated.title).toBe('Kotlin Official Docs');
    expect(updated.folderPath).toBe('Trabalho/Dev/Kotlin');
    expect(updated.notes).toBe('Consultar seção de coroutines');
    expect(updated.isFavorite).toBe(true);

    const toggled = await toggleBookmarkFavoriteUseCase(db, bookmark.id, 1735900400000);
    expect(toggled.isFavorite).toBe(false);

    const fromDb = await db.bookmarks.get(bookmark.id);
    expect(fromDb?.title).toBe('Kotlin Official Docs');
    expect(fromDb?.isFavorite).toBe(false);

    const outbox = await db.syncOutbox.toArray();
    expect(outbox).toHaveLength(1);
    expect(outbox[0]).toEqual({
      entityType: 'bookmark',
      entityId: bookmark.id,
      operation: 'upsert',
      updatedAt: 1735900400000,
    });
  });

  it('3. Executes transactional batch move, batch add tags (cap 8), and batch soft-delete with syncOutbox', async () => {
    const db = createTestDb();
    const createdIds: string[] = [];

    for (let i = 1; i <= 4; i += 1) {
      const { bookmark } = await saveBookmarkUseCase(
        db,
        {
          rawUrl: `https://example.org/item-${i}`,
          title: `Item ${i}`,
          tags: ['t1', 't2', 't3', 't4', 't5', 't6'],
        },
        1735900500000 + i,
      );
      createdIds.push(bookmark.id);
    }

    await db.syncOutbox.clear();

    // Move first 3 to Trabalho/Frontend
    const moved = await batchMoveBookmarksUseCase(
      db,
      createdIds.slice(0, 3),
      'Trabalho/Frontend',
      1735900600000,
    );
    expect(moved).toBe(3);

    for (const id of createdIds.slice(0, 3)) {
      expect((await db.bookmarks.get(id))?.folderPath).toBe('Trabalho/Frontend');
    }
    expect((await db.bookmarks.get(createdIds[3]))?.folderPath).not.toBe('Trabalho/Frontend');

    // Add tags ['urgente', 'review'] -> must respect max 8 tags cap (7 existing -> adds 'urgente', caps 'review')
    const tagged = await batchAddTagsToBookmarksUseCase(
      db,
      createdIds.slice(0, 3),
      ['urgente', 'review'],
      1735900700000,
    );
    expect(tagged).toBe(3);

    for (const id of createdIds.slice(0, 3)) {
      const b = await db.bookmarks.get(id);
      expect(b?.tags).toHaveLength(8);
      expect(b?.tags).toContain('urgente');
      expect(b?.tags).not.toContain('review');
    }

    // Batch soft-delete 2 items
    const deleted = await batchDeleteBookmarksUseCase(
      db,
      createdIds.slice(0, 2),
      1735900800000,
    );
    expect(deleted).toBe(2);

    expect((await db.bookmarks.get(createdIds[0]))?.deletedAt).toBe(1735900800000);
    expect((await db.bookmarks.get(createdIds[1]))?.deletedAt).toBe(1735900800000);
    expect((await db.bookmarks.get(createdIds[2]))?.deletedAt).toBeNull();

    const outbox = await db.syncOutbox.toArray();
    const deleteEntries = outbox.filter((e) => e.operation === 'delete');
    expect(deleteEntries).toHaveLength(2);
  });

  it('4. Builds non-flattened folder tree with accurate directCount and totalCount plus domain/tag aggregations', async () => {
    const db = createTestDb();

    await saveBookmarkUseCase(db, {
      rawUrl: 'https://developer.android.com/compose',
      title: 'Compose',
      folderPath: 'Trabalho/Dev/Android',
    });
    await saveBookmarkUseCase(db, {
      rawUrl: 'https://react.dev/learn',
      title: 'React',
      folderPath: 'Trabalho/Dev/Web',
    });
    await saveBookmarkUseCase(db, {
      rawUrl: 'https://kotlinlang.org/docs/android-overview.html',
      title: 'Kotlin Android',
      folderPath: 'Pessoal/Dev/Android',
    });
    await saveBookmarkUseCase(db, {
      rawUrl: 'https://www.gov.br/pt-br',
      title: 'Gov BR',
      folderPath: 'Geral',
    });

    const all = await db.bookmarks.toArray();
    const tree = buildFolderTree(all);

    const trabalho = tree.find((n) => n.name === 'Trabalho');
    const pessoal = tree.find((n) => n.name === 'Pessoal');
    const geral = tree.find((n) => n.name === 'Geral');

    expect(trabalho?.directCount).toBe(0);
    expect(trabalho?.totalCount).toBe(2);
    expect(trabalho?.children[0]?.fullPath).toBe('Trabalho/Dev');
    expect(trabalho?.children[0]?.totalCount).toBe(2);
    expect(trabalho?.children[0]?.children.map((c) => c.fullPath)).toEqual([
      'Trabalho/Dev/Android',
      'Trabalho/Dev/Web',
    ]);

    expect(pessoal?.totalCount).toBe(1);
    expect(pessoal?.children[0]?.fullPath).toBe('Pessoal/Dev');
    expect(pessoal?.children[0]?.children[0]?.fullPath).toBe('Pessoal/Dev/Android');

    expect(geral?.directCount).toBe(1);
    expect(geral?.totalCount).toBe(1);

    const domains = aggregateDomains(all);
    expect(domains).toHaveLength(4);

    const tags = aggregateTags(all);
    expect(tags.some((t) => t.tag === 'android')).toBe(true);
  });

  it('5. Unified search finds island, islandTab, and bookmark (including notes & accent-insensitive)', async () => {
    const db = createTestDb();

    const parkedIsland = await createIslandUseCase(
      db,
      { name: 'Estudos de Vídeo', colorToken: 'orange', status: 'parked' },
      1735901000000,
    );

    const otherIsland = await createIslandUseCase(
      db,
      { name: 'Trabalho', colorToken: 'blue', status: 'active' },
      1735901001000,
    );

    await addTabToIslandUseCase(
      db,
      otherIsland.id,
      {
        url: 'https://vimeo.com/123456',
        title: 'Vídeo de Arquitetura',
        sourceDevice: 'pc',
      },
      1735901002000,
    );

    await saveBookmarkUseCase(
      db,
      {
        rawUrl: 'https://example.org/docs/streaming',
        title: 'HLS Guide',
        notes: 'Ótimo vídeo explicando codecs modernos',
      },
      1735901003000,
    );

    const [islands, islandTabs, bookmarks] = await Promise.all([
      db.islands.toArray(),
      db.islandTabs.toArray(),
      db.bookmarks.toArray(),
    ]);

    // Search without accent ("video") must match "Vídeo" in island, tab, AND bookmark notes
    const results = searchAllEntities('video', { islands, islandTabs, bookmarks });

    expect(results.islands.map((i) => i.id)).toEqual([parkedIsland.id]);
    expect(results.islandTabs).toHaveLength(1);
    expect(results.islandTabs[0].islandName).toBe('Trabalho');
    expect(results.bookmarks).toHaveLength(1);
    expect(results.bookmarks[0].title).toBe('HLS Guide');
    expect(results.totalCount).toBe(3);
  });

  it('6. Promotes an island to a Library folder with deduplication, tag merging, and afterAction=park', async () => {
    const db = createTestDb();

    // Pre-existing bookmark in Library with custom tag
    await saveBookmarkUseCase(
      db,
      {
        rawUrl: 'https://github.com/atoll/core',
        title: 'Atoll Core',
        folderPath: 'Dev & Tech',
        tags: ['prioridade'],
      },
      1735902000000,
    );

    const island = await createIslandUseCase(
      db,
      { name: 'Estudos', colorToken: 'purple', status: 'active' },
      1735902100000,
    );

    await addTabToIslandUseCase(
      db,
      island.id,
      { url: 'https://github.com/atoll/core?utm_source=tab', title: 'Atoll Core', sourceDevice: 'pc' },
      1735902100001,
    );
    await addTabToIslandUseCase(
      db,
      island.id,
      { url: 'https://docs.rs/tokio', title: 'Tokio Docs', sourceDevice: 'pc' },
      1735902100002,
    );
    await addTabToIslandUseCase(
      db,
      island.id,
      { url: 'https://owasp.org/www-project-top-ten', title: 'OWASP Top Ten', sourceDevice: 'pc' },
      1735902100003,
    );

    const promo = await promoteIslandToFolderUseCase(
      db,
      island.id,
      { afterAction: 'park' },
      1735902200000,
    );

    expect(promo.folderPath).toBe('Ilhas/Estudos');
    expect(promo.createdCount).toBe(2);
    expect(promo.mergedCount).toBe(1);

    const refreshedIsland = await db.islands.get(island.id);
    expect(refreshedIsland?.status).toBe('parked');

    const bookmarks = (await db.bookmarks.toArray()).filter((b) => b.deletedAt === null);
    expect(bookmarks).toHaveLength(3);

    const newInIlhasFolder = bookmarks.filter((b) => b.folderPath === 'Ilhas/Estudos');
    expect(newInIlhasFolder).toHaveLength(2);

    const existingDuplicate = bookmarks.find(
      (b) => b.canonicalUrl === 'https://github.com/atoll/core',
    );
    expect(existingDuplicate?.tags).toContain('prioridade');
    expect(existingDuplicate?.tags).toContain('estudos');
  });

  it('7. Opens a Library folder with subfolders as a new Island and groups tabs in browser', async () => {
    const db = createTestDb();
    const adapter = new InMemoryTabsAdapter();

    await saveBookmarkUseCase(db, {
      rawUrl: 'https://developer.android.com/compose',
      title: 'Compose',
      folderPath: 'Trabalho/Dev/Android',
    });
    await saveBookmarkUseCase(db, {
      rawUrl: 'https://react.dev/reference',
      title: 'React Reference',
      folderPath: 'Trabalho/Dev/Web',
    });
    await saveBookmarkUseCase(db, {
      rawUrl: 'https://github.com/atoll/spec',
      title: 'Atoll Spec',
      folderPath: 'Trabalho/Dev',
    });
    await saveBookmarkUseCase(db, {
      rawUrl: 'https://www.gov.br/pt-br',
      title: 'Unrelated',
      folderPath: 'Pessoal',
    });

    const result = await openFolderAsIslandUseCase(
      db,
      adapter,
      'Trabalho/Dev',
      {
        includeSubfolders: true,
        openInBrowser: true,
        colorToken: 'green',
        sourceDevice: 'pc-dev',
      },
      1735903000000,
    );

    expect(result.island.name).toBe('Dev');
    expect(result.island.status).toBe('active');
    expect(result.tabCount).toBe(3);
    expect(result.groupedNatively).toBe(true);
    expect(adapter.groupedCalls).toHaveLength(1);
    expect(adapter.groupedCalls[0].urls).toHaveLength(3);
    expect(adapter.groupedCalls[0].meta).toEqual({
      title: 'Dev',
      colorToken: 'green',
    });
  });
});
