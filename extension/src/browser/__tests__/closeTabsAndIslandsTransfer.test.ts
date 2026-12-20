import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import { exportBackupV2 } from '../../core/backupJson';
import {
  exportIslandsJson,
  ISLANDS_EXPORT_FORMAT,
  parseIslandsImportJson,
  slugifyIslandFilename,
} from '../../core/islandsTransfer';
import { createAtollDb, type AtollDatabase } from '../../db/atollDb';
import {
  addTabToIslandUseCase,
  createIslandUseCase,
  deleteIslandUseCase,
  importIslandsUseCase,
} from '../../db/useCases/islands';
import { createWebExtensionTabsAdapter } from '../tabsAdapter';

const openedDatabases: AtollDatabase[] = [];

function createIsolatedDb(prefix: string): AtollDatabase {
  const db = createAtollDb(`${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);
  openedDatabases.push(db);
  return db;
}

const originalChrome = (globalThis as Record<string, unknown>).chrome;
const originalBrowser = (globalThis as Record<string, unknown>).browser;

afterEach(async () => {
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

describe('closeTabsSafely (WebExtension runtime)', () => {
  it('1. closes 100% of 3 island tabs without opening a blank tab when other tabs remain open', async () => {
    const callLog: string[] = [];
    const removedBatches: Array<number | number[]> = [];
    let createCalls = 0;

    let windowTabs = [
      { id: 10, url: 'https://github.com/a' },
      { id: 11, url: 'https://github.com/b' },
      { id: 12, url: 'https://github.com/c' },
      { id: 99, url: 'https://docs.example.com/keep-open' },
    ];

    (globalThis as Record<string, unknown>).chrome = {
      runtime: { id: 'test-ext-id' },
      tabs: {
        query: async () => [...windowTabs],
        create: async () => {
          createCalls += 1;
          callLog.push('create');
          const created = { id: 500, url: 'about:blank' };
          windowTabs.push(created);
          return created;
        },
        remove: async (ids: number | number[]) => {
          callLog.push('remove');
          removedBatches.push(ids);
          const idSet = new Set(Array.isArray(ids) ? ids : [ids]);
          windowTabs = windowTabs.filter((t) => !idSet.has(t.id));
        },
      },
    };

    const adapter = createWebExtensionTabsAdapter();
    // Includes duplicate 11 and stale ID 777 that is not in the window
    await adapter.closeTabsSafely([10, 11, 11, 12, 777]);

    expect(createCalls).toBe(0);
    expect(callLog).toEqual(['remove']);
    expect(removedBatches).toEqual([[10, 11, 12]]);
    expect(windowTabs.map((t) => t.id)).toEqual([99]);
  });

  it('2. opens 1 empty tab BEFORE closing 100% of 3 tabs when the window only contains those 3 tabs', async () => {
    const callLog: string[] = [];
    const removedBatches: Array<number | number[]> = [];
    let createCalls = 0;

    let windowTabs = [
      { id: 20, url: 'https://a.example.com' },
      { id: 21, url: 'https://b.example.com' },
      { id: 22, url: 'https://c.example.com' },
    ];

    (globalThis as Record<string, unknown>).chrome = {
      runtime: { id: 'test-ext-id' },
      tabs: {
        query: async () => [...windowTabs],
        create: async (props: Record<string, unknown>) => {
          createCalls += 1;
          callLog.push(`create:active=${String(props.active)}`);
          const created = { id: 999, url: 'about:blank' };
          windowTabs.push(created);
          return created;
        },
        remove: async (ids: number | number[]) => {
          callLog.push(`remove:${Array.isArray(ids) ? ids.join(',') : String(ids)}`);
          removedBatches.push(ids);
          const idSet = new Set(Array.isArray(ids) ? ids : [ids]);
          windowTabs = windowTabs.filter((t) => !idSet.has(t.id));
        },
      },
    };

    const adapter = createWebExtensionTabsAdapter();
    await adapter.closeTabsSafely([20, 21, 22]);

    // Strictly created 1 new active tab FIRST, then closed ALL 3 island tabs (never leaving tab 22 open)
    expect(createCalls).toBe(1);
    expect(callLog).toEqual(['create:active=true', 'remove:20,21,22']);
    expect(removedBatches).toEqual([[20, 21, 22]]);
    expect(windowTabs.map((t) => t.id)).toEqual([999]);
  });
});

describe('Islands Transfer (exportIslandsJson -> importIslandsUseCase)', () => {
  it('3a. round-trips a single island export -> import preserving color, order, and syncOutbox', async () => {
    const sourceDb = createIsolatedDb('atoll_src_single');
    const targetDb = createIsolatedDb('atoll_dst_single');

    const islandA = await createIslandUseCase(
      sourceDb,
      { name: 'Trabalho Dev', colorToken: 'purple', status: 'parked' },
      1_000,
    );
    const islandB = await createIslandUseCase(
      sourceDb,
      { name: 'Ignorada', colorToken: 'orange', status: 'active' },
      1_100,
    );

    await addTabToIslandUseCase(
      sourceDb,
      islandA.id,
      { url: 'https://github.com/atoll/web?utm_source=x', title: 'Repo Web', sourceDevice: 'pc' },
      1_200,
    );
    await addTabToIslandUseCase(
      sourceDb,
      islandA.id,
      { url: 'https://developer.mozilla.org/en-US/', title: 'MDN', sourceDevice: 'pc' },
      1_300,
    );
    await addTabToIslandUseCase(
      sourceDb,
      islandB.id,
      { url: 'https://example.org/other', title: 'Other', sourceDevice: 'pc' },
      1_400,
    );

    const exportedSingleJson = exportIslandsJson(
      await sourceDb.islands.toArray(),
      await sourceDb.islandTabs.toArray(),
      [islandA.id],
      2_000,
    );

    const parsedPreview = JSON.parse(exportedSingleJson);
    expect(parsedPreview.format).toBe(ISLANDS_EXPORT_FORMAT);
    expect(parsedPreview.schemaVersion).toBe(2);
    expect(parsedPreview.islands).toHaveLength(1);
    expect(parsedPreview.islandTabs).toHaveLength(2);
    expect(slugifyIslandFilename('Trabalho Dev — Ação!')).toBe('trabalho-dev-acao');

    const importResult = await importIslandsUseCase(targetDb, exportedSingleJson, undefined, 3_000);
    expect(importResult).toEqual({
      islandsImported: 1,
      tabsImported: 2,
      skipped: 0,
    });

    const targetIslands = await targetDb.islands.toArray();
    const targetTabs = (await targetDb.islandTabs.toArray()).sort(
      (a, b) => a.sortOrder - b.sortOrder,
    );
    expect(targetIslands).toHaveLength(1);
    expect(targetIslands[0].name).toBe('Trabalho Dev');
    expect(targetIslands[0].colorToken).toBe('purple');
    expect(targetIslands[0].status).toBe('parked');
    expect(targetTabs.map((t) => t.title)).toEqual(['Repo Web', 'MDN']);
    expect(targetTabs.map((t) => t.sortOrder)).toEqual([0, 1]);

    // 1 island + 2 island_tabs recorded in syncOutbox
    const outbox = await targetDb.syncOutbox.toArray();
    expect(outbox).toHaveLength(3);
    expect(outbox.filter((e) => e.entityType === 'island')).toHaveLength(1);
    expect(outbox.filter((e) => e.entityType === 'island_tab')).toHaveLength(2);
  });

  it('3b. round-trips multiple islands, ignores tombstones, and merges missing tabs safely on re-import', async () => {
    const sourceDb = createIsolatedDb('atoll_src_multi');
    const targetDb = createIsolatedDb('atoll_dst_multi');

    const first = await createIslandUseCase(
      sourceDb,
      { name: 'Pesquisa IA', colorToken: 'cyan', status: 'active' },
      10_000,
    );
    const second = await createIslandUseCase(
      sourceDb,
      { name: 'Finanças', colorToken: 'green', status: 'parked' },
      10_100,
    );
    const deleted = await createIslandUseCase(
      sourceDb,
      { name: 'Removida', colorToken: 'red', status: 'active' },
      10_200,
    );

    await addTabToIslandUseCase(
      sourceDb,
      first.id,
      { url: 'https://openai.com', title: 'OpenAI', sourceDevice: 'pc' },
      10_300,
    );
    await addTabToIslandUseCase(
      sourceDb,
      second.id,
      { url: 'https://invest.example.com/1', title: 'Carteira', sourceDevice: 'pc' },
      10_400,
    );
    await addTabToIslandUseCase(
      sourceDb,
      second.id,
      { url: 'https://invest.example.com/2', title: 'Relatórios', sourceDevice: 'pc' },
      10_500,
    );
    await deleteIslandUseCase(sourceDb, deleted.id, 10_600);

    const exportedAllJson = exportIslandsJson(
      await sourceDb.islands.toArray(),
      await sourceDb.islandTabs.toArray(),
      undefined,
      11_000,
    );

    const firstImport = await importIslandsUseCase(targetDb, exportedAllJson, undefined, 12_000);
    expect(firstImport).toEqual({
      islandsImported: 2,
      tabsImported: 3,
      skipped: 0,
    });

    const importedIslands = (await targetDb.islands.toArray()).sort(
      (a, b) => a.sortOrder - b.sortOrder,
    );
    expect(importedIslands.map((i) => ({ name: i.name, color: i.colorToken, order: i.sortOrder }))).toEqual([
      { name: 'Pesquisa IA', color: 'cyan', order: 0 },
      { name: 'Finanças', color: 'green', order: 1 },
    ]);

    expect(await targetDb.syncOutbox.count()).toBe(5);

    // Add 1 extra tab in sourceDb to `first` and re-import into targetDb
    await addTabToIslandUseCase(
      sourceDb,
      first.id,
      { url: 'https://anthropic.com', title: 'Anthropic', sourceDevice: 'pc' },
      13_000,
    );
    await targetDb.syncOutbox.clear();

    const updatedExportJson = exportIslandsJson(
      await sourceDb.islands.toArray(),
      await sourceDb.islandTabs.toArray(),
      undefined,
      14_000,
    );

    const secondImport = await importIslandsUseCase(targetDb, updatedExportJson, undefined, 15_000);
    expect(secondImport.islandsImported).toBe(0);
    expect(secondImport.tabsImported).toBe(1);
    expect(secondImport.skipped).toBe(3);

    const outboxAfterMerge = await targetDb.syncOutbox.toArray();
    expect(outboxAfterMerge).toHaveLength(1);
    expect(outboxAfterMerge[0].entityType).toBe('island_tab');
  });

  it('3c. parses BackupExportV2 JSON extracting only islands/islandTabs and skipping non-web URLs', () => {
    const backup = exportBackupV2({
      islands: [
        {
          id: '01942d8e-7a10-7000-8000-000000000010',
          name: 'Do Backup',
          colorToken: 'yellow',
          icon: 'layers',
          status: 'active',
          sortOrder: 0,
          isPinned: true,
          createdAt: 1000,
          updatedAt: 1000,
          deletedAt: null,
        },
      ],
      islandTabs: [
        {
          id: '01942d8e-7a10-7000-8000-000000000011',
          islandId: '01942d8e-7a10-7000-8000-000000000010',
          url: 'https://atoll.app/docs?utm_medium=email',
          canonicalUrl: 'https://atoll.app/docs',
          title: 'Atoll Docs',
          domain: 'atoll.app',
          faviconUrl: null,
          sortOrder: 0,
          isPinned: false,
          sourceDevice: 'pc',
          createdAt: 1000,
          updatedAt: 1000,
          deletedAt: null,
        },
      ],
      bookmarks: [],
      exportedAt: 2000,
    });

    // Inject an invalid non-web URL tab into the JSON payload
    const rawWithInvalid = {
      ...backup,
      islandTabs: [
        ...backup.islandTabs,
        {
          ...backup.islandTabs[0],
          id: '01942d8e-7a10-7000-8000-000000000012',
          url: 'chrome://settings',
        },
      ],
    };

    const parsed = parseIslandsImportJson(JSON.stringify(rawWithInvalid));
    expect(parsed.sourceFormat).toBe('backup-v2');
    expect(parsed.islands).toHaveLength(1);
    expect(parsed.islandTabs).toHaveLength(1);
    expect(parsed.islandTabs[0].canonicalUrl).toBe('https://atoll.app/docs');
    expect(parsed.skipped).toBe(1);
  });
});
