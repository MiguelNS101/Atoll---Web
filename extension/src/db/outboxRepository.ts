import type { Bookmark, Island, IslandTab, SyncEntityType } from '../core/types';
import type { AtollDatabase, SyncOutboxEntry } from './atollDb';

function toOutboxEntry(
  entityType: SyncEntityType,
  entityId: string,
  deletedAt: number | null,
  updatedAt: number,
): SyncOutboxEntry {
  return {
    entityType,
    entityId,
    operation: deletedAt !== null ? 'delete' : 'upsert',
    updatedAt,
  };
}

function toCleanBookmark(bookmark: Bookmark, updatedAt: number): Bookmark {
  return {
    id: bookmark.id,
    url: bookmark.url,
    canonicalUrl: bookmark.canonicalUrl,
    title: bookmark.title,
    domain: bookmark.domain,
    subdomain: bookmark.subdomain,
    folderPath: bookmark.folderPath,
    tags: [...bookmark.tags],
    notes: bookmark.notes,
    faviconUrl: bookmark.faviconUrl,
    isFavorite: bookmark.isFavorite,
    aiCategorized: bookmark.aiCategorized,
    createdAt: bookmark.createdAt,
    updatedAt,
    deletedAt: bookmark.deletedAt,
  };
}

/**
 * Atomically upserts an Island and queues its change in syncOutbox.
 */
export async function upsertIsland(
  db: AtollDatabase,
  island: Island,
  nowMs: number = Date.now(),
): Promise<Island> {
  const record: Island = {
    ...island,
    updatedAt: nowMs,
  };

  await db.transaction('rw', db.islands, db.syncOutbox, async () => {
    await db.islands.put(record);
    await db.syncOutbox.put(toOutboxEntry('island', record.id, record.deletedAt, nowMs));
  });

  return record;
}

/**
 * Atomically upserts an IslandTab enforcing active uniqueness on [islandId+canonicalUrl]
 * and queues its change in syncOutbox.
 */
export async function upsertIslandTab(
  db: AtollDatabase,
  tab: IslandTab,
  nowMs: number = Date.now(),
): Promise<IslandTab> {
  return db.transaction('rw', db.islandTabs, db.syncOutbox, async () => {
    let record: IslandTab = {
      ...tab,
      updatedAt: nowMs,
    };

    if (record.deletedAt === null) {
      const duplicates = await db.islandTabs
        .where('[islandId+canonicalUrl]')
        .equals([record.islandId, record.canonicalUrl])
        .toArray();

      const activeExisting = duplicates.find(
        (existing) => existing.deletedAt === null && existing.id !== record.id,
      );

      if (activeExisting) {
        record = {
          ...record,
          id: activeExisting.id,
          createdAt: activeExisting.createdAt,
          updatedAt: nowMs,
        };
      }
    }

    await db.islandTabs.put(record);
    await db.syncOutbox.put(toOutboxEntry('island_tab', record.id, record.deletedAt, nowMs));
    return record;
  });
}

/**
 * Atomically upserts a Bookmark and queues its change in syncOutbox.
 */
export async function upsertBookmark(
  db: AtollDatabase,
  bookmark: Bookmark,
  nowMs: number = Date.now(),
): Promise<Bookmark> {
  const record = toCleanBookmark(bookmark, nowMs);

  await db.transaction('rw', db.bookmarks, db.syncOutbox, async () => {
    await db.bookmarks.put(record);
    await db.syncOutbox.put(toOutboxEntry('bookmark', record.id, record.deletedAt, nowMs));
  });

  return record;
}

/**
 * Soft-deletes an entity (tombstone with deletedAt = nowMs) and records the tombstone
 * in syncOutbox atomically. Deleting an Island cascades soft-delete tombstones to all
 * active child IslandTabs within the same transaction.
 */
export async function softDeleteEntity(
  db: AtollDatabase,
  entityType: SyncEntityType,
  entityId: string,
  nowMs: number = Date.now(),
): Promise<void> {
  await db.transaction('rw', db.islands, db.islandTabs, db.bookmarks, db.syncOutbox, async () => {
    if (entityType === 'island') {
      const island = await db.islands.get(entityId);
      if (!island) {
        return;
      }

      const deletedIsland: Island = {
        ...island,
        updatedAt: nowMs,
        deletedAt: nowMs,
      };
      await db.islands.put(deletedIsland);
      await db.syncOutbox.put(toOutboxEntry('island', island.id, nowMs, nowMs));

      const childTabs = await db.islandTabs.where('islandId').equals(entityId).toArray();
      for (const tab of childTabs) {
        if (tab.deletedAt === null) {
          const deletedTab: IslandTab = {
            ...tab,
            updatedAt: nowMs,
            deletedAt: nowMs,
          };
          await db.islandTabs.put(deletedTab);
          await db.syncOutbox.put(toOutboxEntry('island_tab', tab.id, nowMs, nowMs));
        }
      }
      return;
    }

    if (entityType === 'island_tab') {
      const tab = await db.islandTabs.get(entityId);
      if (!tab) {
        return;
      }
      const deletedTab: IslandTab = {
        ...tab,
        updatedAt: nowMs,
        deletedAt: nowMs,
      };
      await db.islandTabs.put(deletedTab);
      await db.syncOutbox.put(toOutboxEntry('island_tab', tab.id, nowMs, nowMs));
      return;
    }

    const bookmark = await db.bookmarks.get(entityId);
    if (!bookmark) {
      return;
    }
    const deletedBookmark: Bookmark = {
      ...bookmark,
      updatedAt: nowMs,
      deletedAt: nowMs,
    };
    await db.bookmarks.put(deletedBookmark);
    await db.syncOutbox.put(toOutboxEntry('bookmark', bookmark.id, nowMs, nowMs));
  });
}
