import { useLiveQuery } from 'dexie-react-hooks';
import type { Bookmark } from '../core/types';
import {
  aggregateDomains,
  aggregateTags,
  buildFolderTree,
  flattenFolderPaths,
  type DomainAggregation,
  type FolderTreeNode,
  type TagAggregation,
} from '../core/vaultQueries';
import { atollDb, type AtollDatabase } from '../db/atollDb';

export interface VaultData {
  bookmarks: Bookmark[];
  folderTree: FolderTreeNode[];
  folderPaths: string[];
  domains: DomainAggregation[];
  tags: TagAggregation[];
}

const EMPTY_VAULT: VaultData = {
  bookmarks: [],
  folderTree: [],
  folderPaths: [],
  domains: [],
  tags: [],
};

export function useVaultData(db: AtollDatabase = atollDb): VaultData {
  const result = useLiveQuery(async () => {
    const allBookmarks = await db.bookmarks.toArray();
    const active = allBookmarks
      .filter((bookmark) => bookmark.deletedAt === null)
      .sort((a, b) => {
        if (a.isFavorite !== b.isFavorite) {
          return a.isFavorite ? -1 : 1;
        }
        return b.createdAt - a.createdAt;
      });

    const folderTree = buildFolderTree(active);
    return {
      bookmarks: active,
      folderTree,
      folderPaths: flattenFolderPaths(folderTree),
      domains: aggregateDomains(active),
      tags: aggregateTags(active),
    };
  }, [db]);

  return result ?? EMPTY_VAULT;
}
