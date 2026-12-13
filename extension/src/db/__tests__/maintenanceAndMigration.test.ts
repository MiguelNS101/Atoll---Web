import 'fake-indexeddb/auto';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { afterEach, describe, expect, it } from 'vitest';
import schemaV2 from '../../../../spec/schema-v2.json';
import vectors from '../../../../spec/test-vectors/import-export-vectors.json';
import type { Bookmark, Island, IslandTab } from '../../core/types';
import { normalizeUrl } from '../../core/urlNormalizer';
import { generateUuidV7 } from '../../core/uuidv7';
import { createAtollDb, type AtollDatabase } from '../atollDb';
import {
  exportBackupJsonV2UseCase,
  importBackupJsonUseCase,
  importNetscapeHtmlUseCase,
  runSmartOrganizerUseCase,
} from '../useCases/maintenance';

const ajv = new Ajv2020({ allErrors: true, strict: true });
addFormats(ajv);
ajv.addSchema(schemaV2);
const validateBackupExportV2 = ajv.getSchema(
  `${schemaV2.$id}#/$defs/BackupExportV2`,
);

function makeBookmark(input: {
  id?: string;
  url: string;
  title: string;
  folderPath: string;
  tags: string[];
  notes?: string;
  isFavorite?: boolean;
  aiCategorized: boolean;
  createdAt: number;
  updatedAt?: number;
  deletedAt?: number | null;
}): Bookmark {
  const normalized = normalizeUrl(input.url);
  return {
    id: input.id ?? generateUuidV7(),
    url: normalized.url,
    canonicalUrl: normalized.canonicalUrl,
    title: input.title,
    domain: normalized.domain,
    subdomain: normalized.subdomain,
    folderPath: input.folderPath,
    tags: [...input.tags],
    notes: input.notes ?? '',
    faviconUrl: null,
    isFavorite: input.isFavorite ?? false,
    aiCategorized: input.aiCategorized,
    createdAt: input.createdAt,
    updatedAt: input.updatedAt ?? input.createdAt,
    deletedAt: input.deletedAt ?? null,
  };
}

describe('Maintenance, Smart Organizer & Backup Migration (M2.4)', () => {
  const openedDbs: AtollDatabase[] = [];

  function createTestDb(): AtollDatabase {
    const db = createAtollDb(`atoll_m24_${Math.random().toString(36).slice(2)}`);
    openedDbs.push(db);
    return db;
  }

  afterEach(async () => {
    while (openedDbs.length > 0) {
      const db = openedDbs.pop()!;
      db.close();
      await db.delete();
    }
  });

  it('1. Runs Smart Organizer incrementally (onlyPending=true), preserving custom folders and syncing only updated items', async () => {
    const db = createTestDb();

    const itemA = makeBookmark({
      url: 'https://github.com/atoll/core',
      title: 'Atoll Core Repository',
      folderPath: 'Geral',
      tags: [],
      aiCategorized: false,
      createdAt: 1735910000001,
    });

    const itemB = makeBookmark({
      url: 'https://www.youtube.com/watch?v=abc123xyz',
      title: 'Apresentação Cliente Demo',
      folderPath: 'Trabalho/Clientes',
      tags: [],
      aiCategorized: false,
      createdAt: 1735910000002,
    });

    const itemC = makeBookmark({
      url: 'https://example.org/guia-estudos',
      title: 'Guia de Estudos',
      folderPath: 'Estudos',
      tags: ['manual'],
      aiCategorized: true,
      createdAt: 1735910000003,
    });

    await db.bookmarks.bulkPut([itemA, itemB, itemC]);
    await db.syncOutbox.clear();

    const nowMs = 1735910100000;
    const result = await runSmartOrganizerUseCase(db, { onlyPending: true }, nowMs);

    expect(result).toEqual({
      totalActive: 3,
      analyzedCount: 2,
      updatedCount: 2,
      skippedCount: 1,
    });

    const updatedA = await db.bookmarks.get(itemA.id);
    const updatedB = await db.bookmarks.get(itemB.id);
    const untouchedC = await db.bookmarks.get(itemC.id);

    expect(updatedA?.folderPath).toBe('Dev & Tech');
    expect(updatedA?.aiCategorized).toBe(true);
    expect(updatedA?.tags.length).toBeGreaterThan(0);
    expect(updatedA?.tags).toContain('github');

    // Custom folder MUST be preserved even while receiving smart video tags
    expect(updatedB?.folderPath).toBe('Trabalho/Clientes');
    expect(updatedB?.aiCategorized).toBe(true);
    expect(updatedB?.tags.length).toBeGreaterThan(0);
    expect(updatedB?.tags.some((t) => t === 'video' || t === 'youtube')).toBe(true);

    // Already categorized item with tags must be skipped
    expect(untouchedC?.folderPath).toBe('Estudos');
    expect(untouchedC?.tags).toEqual(['manual']);
    expect(untouchedC?.updatedAt).toBe(1735910000003);

    const outbox = await db.syncOutbox.toArray();
    expect(outbox).toHaveLength(2);
    expect(outbox.map((e) => e.entityId).sort()).toEqual([itemA.id, itemB.id].sort());
    expect(outbox.every((e) => e.entityType === 'bookmark' && e.operation === 'upsert')).toBe(true);
  });

  it('2. Runs full Smart Organizer (onlyPending=false) across all active bookmarks without overwriting custom folders', async () => {
    const db = createTestDb();

    const itemA = makeBookmark({
      url: 'https://github.com/atoll/core',
      title: 'Atoll Core Repository',
      folderPath: 'Geral',
      tags: [],
      aiCategorized: false,
      createdAt: 1735910200001,
    });

    const itemB = makeBookmark({
      url: 'https://www.youtube.com/watch?v=abc123xyz',
      title: 'Apresentação Cliente Demo',
      folderPath: 'Trabalho/Clientes',
      tags: [],
      aiCategorized: false,
      createdAt: 1735910200002,
    });

    const itemC = makeBookmark({
      url: 'https://example.org/guia-estudos',
      title: 'Guia de Estudos',
      folderPath: 'Estudos',
      tags: ['manual'],
      aiCategorized: true,
      createdAt: 1735910200003,
    });

    await db.bookmarks.bulkPut([itemA, itemB, itemC]);
    await db.syncOutbox.clear();

    const result = await runSmartOrganizerUseCase(
      db,
      { onlyPending: false },
      1735910300000,
    );

    expect(result.totalActive).toBe(3);
    expect(result.analyzedCount).toBe(3);
    expect(result.skippedCount).toBe(0);

    const afterA = await db.bookmarks.get(itemA.id);
    const afterB = await db.bookmarks.get(itemB.id);
    const afterC = await db.bookmarks.get(itemC.id);

    expect(afterA?.folderPath).toBe('Dev & Tech');
    expect(afterB?.folderPath).toBe('Trabalho/Clientes');
    expect(afterC?.folderPath).toBe('Estudos');
    expect(afterC?.tags).toContain('manual');
    expect(afterC?.aiCategorized).toBe(true);
  });

  it('3. Imports hierarchical Netscape HTML (preserving Trabalho/Dev/Android & Pessoal/Dev/Android) idempotently', async () => {
    const db = createTestDb();

    const htmlCase01 = vectors.netscapeHtmlCases.find((c) => c.id === 'HTML-01')!;
    const htmlCase04 = vectors.netscapeHtmlCases.find((c) => c.id === 'HTML-04')!;

    // Combine hierarchical vector HTML-01 and invalid-scheme vector HTML-04
    const combinedHtml = [
      htmlCase01.html,
      htmlCase04.html,
    ].join('\n');

    const pass1 = await importNetscapeHtmlUseCase(db, combinedHtml, 1735910400000);
    expect(pass1.addedCount).toBe(3);
    expect(pass1.mergedCount).toBe(0);
    expect(pass1.skippedInvalid).toBe(2); // javascript: and chrome:

    const storedAfterPass1 = await db.bookmarks.toArray();
    expect(storedAfterPass1).toHaveLength(3);

    const byUrl = new Map(storedAfterPass1.map((b) => [b.canonicalUrl, b]));
    expect(byUrl.get('https://developer.android.com/compose')?.folderPath).toBe(
      'Trabalho/Dev/Android',
    );
    expect(byUrl.get('https://kotlinlang.org/docs/android-overview.html')?.folderPath).toBe(
      'Pessoal/Dev/Android',
    );
    expect(byUrl.get('https://github.com/atoll/spec')?.folderPath).toBe('Geral');

    const outboxAfterPass1 = await db.syncOutbox.toArray();
    expect(outboxAfterPass1).toHaveLength(3);

    // Second pass with identical HTML must be strictly idempotent (zero new items)
    const pass2 = await importNetscapeHtmlUseCase(db, combinedHtml, 1735910500000);
    expect(pass2.addedCount).toBe(0);
    expect(pass2.skippedInvalid).toBe(2);

    const storedAfterPass2 = await db.bookmarks.toArray();
    expect(storedAfterPass2).toHaveLength(3);
  });

  it('4. Migrates legacy NullVault v1 JSON backup and exports strict schema-v2 compliant BackupExportV2 (AJV)', async () => {
    expect(validateBackupExportV2).toBeDefined();

    const db = createTestDb();
    const v1Case = vectors.legacyV1MigrationCases[0];

    const importResult = await importBackupJsonUseCase(
      db,
      JSON.stringify(v1Case.rawJson),
      v1Case.nowMs,
    );

    expect(importResult.sourceVersion).toBe(1);
    expect(importResult.bookmarksAdded).toBe(1);
    expect(importResult.bookmarksMerged).toBe(0);
    expect(importResult.islandsImported).toBe(0);
    expect(importResult.tabsImported).toBe(0);

    const storedBookmarks = await db.bookmarks.toArray();
    expect(storedBookmarks).toHaveLength(1);

    const migrated = storedBookmarks[0];
    expect(migrated.domain).toBe('meusite.com.br');
    expect(migrated.subdomain).toBe('docs');
    expect(Array.isArray(migrated.tags)).toBe(true);
    expect(migrated.tags).toEqual(['dev', 'github', 'kotlin', 'api']);
    expect(migrated.notes).toBe('Usar token Bearer na v2');
    expect(migrated.isFavorite).toBe(true);

    const exported = await exportBackupJsonV2UseCase(db, 1735910600000);
    expect(exported.filename).toBe('atoll_backup_v2_1735910600000.json');
    expect(exported.mimeType).toBe('application/json;charset=utf-8');
    expect(exported.counts).toEqual({ islands: 0, islandTabs: 0, bookmarks: 1 });

    const parsedExport = JSON.parse(exported.content) as unknown;
    const isValid = validateBackupExportV2!(parsedExport);
    if (!isValid) {
      throw new Error(
        `Exported BackupExportV2 failed schema-v2.json validation: ${JSON.stringify(validateBackupExportV2!.errors, null, 2)}`,
      );
    }
    expect(isValid).toBe(true);
  });

  it('5. Executes complete ecosystem round-trip (2 islands, 4 tabs, 2 active bookmarks + 1 tombstone filtered)', async () => {
    const dbA = createTestDb();
    const dbB = createTestDb();

    const datasetIslands = vectors.roundTripDataset.islands as Island[];
    const datasetTabs = vectors.roundTripDataset.islandTabs as IslandTab[];
    const activeBookmark1 = vectors.roundTripDataset.bookmarks[0] as Bookmark;
    const activeBookmark2 = vectors.roundTripDataset.bookmarks[4] as Bookmark;
    const deletedBookmark = vectors.roundTripDataset.bookmarks[7] as Bookmark; // deletedAt !== null

    expect(datasetIslands).toHaveLength(2);
    expect(datasetTabs).toHaveLength(4);
    expect(deletedBookmark.deletedAt).not.toBeNull();

    await dbA.islands.bulkPut(datasetIslands);
    await dbA.islandTabs.bulkPut(datasetTabs);
    await dbA.bookmarks.bulkPut([activeBookmark1, activeBookmark2, deletedBookmark]);

    const exported = await exportBackupJsonV2UseCase(dbA, 1735910700000);
    expect(exported.counts).toEqual({
      islands: 2,
      islandTabs: 4,
      bookmarks: 2,
    });

    const imported = await importBackupJsonUseCase(dbB, exported.content, 1735910800000);
    expect(imported.sourceVersion).toBe(2);
    expect(imported.islandsImported).toBe(2);
    expect(imported.tabsImported).toBe(4);
    expect(imported.bookmarksAdded).toBe(2);
    expect(imported.bookmarksMerged).toBe(0);
    expect(imported.skipped).toBe(0);

    const dbBIslands = await dbB.islands.toArray();
    const dbBTabs = await dbB.islandTabs.toArray();
    const dbBBookmarks = await dbB.bookmarks.toArray();

    expect(dbBIslands).toHaveLength(2);
    expect(dbBTabs).toHaveLength(4);
    expect(dbBBookmarks).toHaveLength(2);
    expect(dbBBookmarks.every((b) => b.deletedAt === null)).toBe(true);

    // Exact preservation of IDs, sortOrders, notes, tags, and metadata
    expect(dbBIslands.map((i) => ({ id: i.id, name: i.name, sortOrder: i.sortOrder, status: i.status }))).toEqual(
      datasetIslands.map((i) => ({ id: i.id, name: i.name, sortOrder: i.sortOrder, status: i.status })),
    );

    const sortedOriginalTabs = [...datasetTabs].sort((a, b) => a.id.localeCompare(b.id));
    const sortedImportedTabs = [...dbBTabs].sort((a, b) => a.id.localeCompare(b.id));
    expect(sortedImportedTabs.map((t) => ({ id: t.id, islandId: t.islandId, sortOrder: t.sortOrder, url: t.url }))).toEqual(
      sortedOriginalTabs.map((t) => ({ id: t.id, islandId: t.islandId, sortOrder: t.sortOrder, url: t.url })),
    );

    const b1 = await dbB.bookmarks.get(activeBookmark1.id);
    const b2 = await dbB.bookmarks.get(activeBookmark2.id);
    expect(b1?.notes).toBe(activeBookmark1.notes);
    expect(b1?.tags).toEqual(activeBookmark1.tags);
    expect(b1?.folderPath).toBe(activeBookmark1.folderPath);
    expect(b2?.notes).toBe(activeBookmark2.notes);
    expect(b2?.tags).toEqual(activeBookmark2.tags);
    expect(b2?.folderPath).toBe(activeBookmark2.folderPath);
    expect(await dbB.bookmarks.get(deletedBookmark.id)).toBeUndefined();

    // Sync outbox in dbB recorded all 8 imported entities (2 islands + 4 tabs + 2 bookmarks)
    const dbBOutbox = await dbB.syncOutbox.toArray();
    expect(dbBOutbox).toHaveLength(8);
  });
});
