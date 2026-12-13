import Dexie, { type Table } from 'dexie';
import type { Bookmark, Island, IslandTab, SyncEntityType } from '../core/types';

export interface SyncOutboxEntry {
  entityType: SyncEntityType;
  entityId: string;
  operation: 'upsert' | 'delete';
  updatedAt: number;
}

export interface SyncStateEntry {
  driverId: string;
  lastSyncedAt: number;
  cursor: string | null;
  status: 'idle' | 'syncing' | 'error';
  lastError: string | null;
}

export class AtollDatabase extends Dexie {
  islands!: Table<Island, string>;
  islandTabs!: Table<IslandTab, string>;
  bookmarks!: Table<Bookmark, string>;
  syncOutbox!: Table<SyncOutboxEntry, [SyncEntityType, string]>;
  syncState!: Table<SyncStateEntry, string>;

  constructor(name: string = 'atoll_v2') {
    super(name);
    this.version(1).stores({
      islands: 'id, status, sortOrder, isPinned, updatedAt, deletedAt',
      islandTabs:
        'id, islandId, [islandId+canonicalUrl], [islandId+sortOrder], canonicalUrl, domain, updatedAt, deletedAt',
      bookmarks:
        'id, canonicalUrl, folderPath, domain, isFavorite, aiCategorized, createdAt, updatedAt, deletedAt',
      syncOutbox: '[entityType+entityId], updatedAt',
      syncState: 'driverId',
    });
  }
}

export function createAtollDb(name: string = 'atoll_v2'): AtollDatabase {
  return new AtollDatabase(name);
}

export const atollDb = createAtollDb('atoll_v2');
