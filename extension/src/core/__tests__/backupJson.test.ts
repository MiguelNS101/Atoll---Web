import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { describe, expect, it } from 'vitest';
import schemaV2 from '../../../../spec/schema-v2.json';
import vectors from '../../../../spec/test-vectors/import-export-vectors.json';
import {
  exportBackupV2,
  mergeImportedBookmarks,
  parseBackupJson,
} from '../backupJson';
import { exportNetscapeHtml, parseNetscapeHtml } from '../netscapeHtml';
import type { Bookmark, Island, IslandTab } from '../types';

const ajv = new Ajv2020({ allErrors: true, strict: true });
addFormats(ajv);
ajv.addSchema(schemaV2);
const validateBackupExportV2 = ajv.getSchema(
  `${schemaV2.$id}#/$defs/BackupExportV2`,
);

describe('BackupExportV2, Legacy NullVault v1 Migration & Idempotent Merge', () => {
  describe('Golden Test Vectors (legacyV1MigrationCases)', () => {
    it('V1-01: migrates legacy NullVault v1 backup to v2 format with PSL fix and tag normalization', () => {
      const testCase = vectors.legacyV1MigrationCases[0];
      const parsed = parseBackupJson(JSON.stringify(testCase.rawJson), testCase.nowMs);

      expect(parsed.sourceVersion).toBe(testCase.expected!.sourceVersion);
      expect(parsed.skipped).toBe(testCase.expected!.skipped);
      expect(parsed.islands).toHaveLength(testCase.expected!.islandsCount);
      expect(parsed.islandTabs).toHaveLength(testCase.expected!.islandTabsCount);
      expect(parsed.bookmarks).toHaveLength(testCase.expected!.bookmarks.length);

      const actual = parsed.bookmarks[0];
      const expected = testCase.expected!.bookmarks[0];

      expect(actual.canonicalUrl).toBe(expected.canonicalUrl);
      expect(actual.title).toBe(expected.title);
      expect(actual.domain).toBe(expected.domain);
      expect(actual.subdomain).toBe(expected.subdomain);
      expect(actual.folderPath).toBe(expected.folderPath);
      expect(actual.tags).toEqual(expected.tags);
      expect(actual.notes).toBe(expected.notes);
      expect(actual.isFavorite).toBe(expected.isFavorite);
      expect(actual.aiCategorized).toBe(expected.aiCategorized);
      expect(actual.createdAt).toBe(expected.createdAt);
      expect(actual.updatedAt).toBe(expected.updatedAt);
      expect(actual.deletedAt).toBe(expected.deletedAt);
    });

    it('V1-02: deduplicates equivalent URLs inside a legacy v1 batch during mergeImportedBookmarks', () => {
      const testCase = vectors.legacyV1MigrationCases[1];
      const parsed = parseBackupJson(JSON.stringify(testCase.rawJson), testCase.nowMs);
      expect(parsed.sourceVersion).toBe(1);
      expect(parsed.bookmarks).toHaveLength(2);

      const mergedResult = mergeImportedBookmarks([], parsed.bookmarks, testCase.nowMs);
      const expected = testCase.expectedAfterMerge!;

      expect(mergedResult.merged).toHaveLength(expected.count);
      expect(mergedResult.addedCount).toBe(expected.addedCount);
      expect(mergedResult.updatedCount).toBe(expected.updatedCount);

      const b = mergedResult.merged[0];
      expect(b.canonicalUrl).toBe(expected.bookmark.canonicalUrl);
      expect(b.title).toBe(expected.bookmark.title);
      expect(b.domain).toBe(expected.bookmark.domain);
      expect(b.subdomain).toBe(expected.bookmark.subdomain);
      expect(b.folderPath).toBe(expected.bookmark.folderPath);
      expect(b.tags).toEqual(expected.bookmark.tags);
      expect(b.notes).toBe(expected.bookmark.notes);
      expect(b.isFavorite).toBe(expected.bookmark.isFavorite);
      expect(b.deletedAt).toBeNull();
    });
  });

  it('validates exportBackupV2 output strictly against spec/schema-v2.json ($defs/BackupExportV2)', () => {
    expect(validateBackupExportV2).toBeDefined();

    const dataset = {
      islands: vectors.roundTripDataset.islands as Island[],
      islandTabs: vectors.roundTripDataset.islandTabs as IslandTab[],
      bookmarks: vectors.roundTripDataset.bookmarks as Bookmark[],
      exportedAt: vectors.roundTripDataset.exportedAt,
    };

    const exported = exportBackupV2(dataset);
    const isValid = validateBackupExportV2!(exported);
    if (!isValid) {
      throw new Error(
        `Schema validation failed: ${JSON.stringify(validateBackupExportV2!.errors, null, 2)}`,
      );
    }

    expect(isValid).toBe(true);
    expect(exported.schemaVersion).toBe(2);
    expect(exported.islands).toHaveLength(2);
    expect(exported.islandTabs).toHaveLength(4);
    expect(exported.bookmarks).toHaveLength(7); // excludes 1 deleted tombstone
  });

  it('filters tombstones when includeDeleted=false and keeps them when includeDeleted=true', () => {
    const dataset = {
      islands: vectors.roundTripDataset.islands as Island[],
      islandTabs: vectors.roundTripDataset.islandTabs as IslandTab[],
      bookmarks: vectors.roundTripDataset.bookmarks as Bookmark[],
      exportedAt: vectors.roundTripDataset.exportedAt,
    };

    const withoutDeleted = exportBackupV2({ ...dataset, includeDeleted: false });
    const withDeleted = exportBackupV2({ ...dataset, includeDeleted: true });

    expect(withoutDeleted.bookmarks.every((b) => b.deletedAt === null)).toBe(true);
    expect(withoutDeleted.bookmarks).toHaveLength(7);

    expect(withDeleted.bookmarks).toHaveLength(8);
    expect(withDeleted.bookmarks.filter((b) => b.deletedAt !== null)).toHaveLength(1);
    expect(validateBackupExportV2!(withDeleted)).toBe(true);
  });

  it('guarantees strict idempotency when re-importing the same HTML and BackupExportV2 JSON twice', () => {
    const dataset = {
      islands: vectors.roundTripDataset.islands as Island[],
      islandTabs: vectors.roundTripDataset.islandTabs as IslandTab[],
      bookmarks: vectors.roundTripDataset.bookmarks as Bookmark[],
      exportedAt: vectors.roundTripDataset.exportedAt,
    };

    // 1. HTML double import idempotency
    const html = exportNetscapeHtml(dataset.bookmarks);
    const htmlImport1 = parseNetscapeHtml(html, 1735692000000);
    const htmlPass1 = mergeImportedBookmarks([], htmlImport1.bookmarks, 1735692000000);
    expect(htmlPass1.addedCount).toBe(7);
    expect(htmlPass1.merged).toHaveLength(7);

    const htmlImport2 = parseNetscapeHtml(html, 1735692100000);
    const htmlPass2 = mergeImportedBookmarks(
      htmlPass1.merged,
      htmlImport2.bookmarks,
      1735692100000,
    );
    expect(htmlPass2.addedCount).toBe(0);
    expect(htmlPass2.merged).toHaveLength(7);

    // 2. JSON v2 double import idempotency
    const jsonV2 = JSON.stringify(exportBackupV2(dataset));
    const jsonImport1 = parseBackupJson(jsonV2, 1735692200000);
    expect(jsonImport1.sourceVersion).toBe(2);

    const jsonPass1 = mergeImportedBookmarks([], jsonImport1.bookmarks, 1735692200000);
    expect(jsonPass1.addedCount).toBe(7);
    expect(jsonPass1.merged).toHaveLength(7);

    const jsonImport2 = parseBackupJson(jsonV2, 1735692300000);
    const jsonPass2 = mergeImportedBookmarks(
      jsonPass1.merged,
      jsonImport2.bookmarks,
      1735692300000,
    );
    expect(jsonPass2.addedCount).toBe(0);
    expect(jsonPass2.merged).toHaveLength(7);
  });

  it('throws descriptive errors for invalid JSON or unsupported backup versions', () => {
    expect(() => parseBackupJson('{not valid json')).toThrow(/Invalid backup JSON/);
    expect(() => parseBackupJson(JSON.stringify({ schemaVersion: 99 }))).toThrow(
      /Unsupported backup JSON version/,
    );
  });
});
