import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import { createWebPreviewTabsAdapter } from '../../browser/tabsAdapter';
import { createAtollDb, type AtollDatabase } from '../atollDb';
import { getIslandsViewMode, setIslandsViewMode } from '../localSettings';
import {
  captureCompressedActiveTabThumbnail,
  clearLocalThumbnailCache,
  countLocalThumbnails,
  MAX_LOCAL_THUMBNAILS,
  saveLocalThumbnail,
} from '../thumbnailCache';
import { saveBookmarkUseCase } from '../useCases/saveBookmark';

const openedDatabases: AtollDatabase[] = [];

function createIsolatedDb(prefix: string): AtollDatabase {
  const db = createAtollDb(`${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);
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

describe('Local Thumbnail Cache (Blob Storage, LRU 150 & Zero Sync Outbox Pollution)', () => {
  it('stores Blobs, enforces the 150-entry LRU limit when inserting 160 thumbnails, and never writes to syncOutbox', async () => {
    const db = createIsolatedDb('atoll_thumbs_lru');

    for (let i = 1; i <= 160; i += 1) {
      const blob = new Blob([`webp-binary-frame-${i}`], { type: 'image/webp' });
      await saveLocalThumbnail(
        db,
        `https://example.com/page-${i}`,
        blob,
        1_000_000 + i,
      );
    }

    const totalStored = await countLocalThumbnails(db);
    expect(totalStored).toBe(MAX_LOCAL_THUMBNAILS);
    expect(totalStored).toBe(150);

    // Oldest 10 entries (page-1 .. page-10) must have been evicted
    for (let i = 1; i <= 10; i += 1) {
      const evicted = await db.tabThumbnails.get(`https://example.com/page-${i}`);
      expect(evicted).toBeUndefined();
    }

    // Most recent 150 entries (page-11 .. page-160) must be preserved as Blobs
    const oldestKept = await db.tabThumbnails.get('https://example.com/page-11');
    const newestKept = await db.tabThumbnails.get('https://example.com/page-160');
    expect(oldestKept?.blob).toBeInstanceOf(Blob);
    expect(newestKept?.blob).toBeInstanceOf(Blob);
    expect(await oldestKept!.blob!.text()).toBe('webp-binary-frame-11');
    expect(await newestKept!.blob!.text()).toBe('webp-binary-frame-160');

    // CRITICAL: local thumbnails MUST NEVER touch syncOutbox
    expect(await db.syncOutbox.count()).toBe(0);
  });

  it('refreshes updatedAt in-place when updating an existing canonicalUrl and supports legacy dataUrl conversion', async () => {
    const db = createIsolatedDb('atoll_thumbs_refresh');

    await saveLocalThumbnail(
      db,
      'https://github.com/atoll/web',
      new Blob(['old-frame'], { type: 'image/webp' }),
      1_000,
    );
    await saveLocalThumbnail(
      db,
      'https://github.com/atoll/web',
      'data:image/webp;base64,bmV3LWZyYW1l', // "new-frame"
      2_000,
    );

    expect(await db.tabThumbnails.count()).toBe(1);
    const stored = await db.tabThumbnails.get('https://github.com/atoll/web');
    expect(stored?.blob).toBeInstanceOf(Blob);
    expect(await stored!.blob!.text()).toBe('new-frame');
    expect(stored?.updatedAt).toBe(2_000);
    expect(await db.syncOutbox.count()).toBe(0);
  });

  it('clearLocalThumbnailCache removes only local previews without touching bookmarks or syncOutbox', async () => {
    const db = createIsolatedDb('atoll_thumbs_clear');

    await saveBookmarkUseCase(
      db,
      { rawUrl: 'https://atoll.app', title: 'Atoll', folderPath: 'Geral' },
      5_000,
    );
    await saveLocalThumbnail(
      db,
      'https://atoll.app',
      new Blob(['preview-bytes'], { type: 'image/webp' }),
      5_100,
    );

    expect(await db.tabThumbnails.count()).toBe(1);
    expect(await db.bookmarks.count()).toBe(1);
    expect(await db.syncOutbox.count()).toBe(1);

    await clearLocalThumbnailCache(db);

    expect(await db.tabThumbnails.count()).toBe(0);
    expect(await db.bookmarks.count()).toBe(1);
    expect(await db.syncOutbox.count()).toBe(1);
  });

  it('returns null safely from captureCompressedActiveTabThumbnail in Web Preview runtime', async () => {
    const previewAdapter = createWebPreviewTabsAdapter();
    const captured = await captureCompressedActiveTabThumbnail(previewAdapter);
    expect(captured).toBeNull();
  });

  it('defaults islandsViewMode to "list" and persists "grid" cleanly', async () => {
    expect(await getIslandsViewMode()).toBe('list');
    await setIslandsViewMode('grid');
    expect(await getIslandsViewMode()).toBe('grid');
    await setIslandsViewMode('list');
    expect(await getIslandsViewMode()).toBe('list');
  });
});
