import smartRules from '../../../../spec/smart-rules.json';
import type { BrowserTabsAdapter } from '../../browser/tabsAdapter';
import { sanitizeFolderSegment } from '../../core/netscapeHtml';
import type { Island } from '../../core/types';
import type { AtollDatabase } from '../atollDb';
import { sanitizeFolderPath } from './bookmarks';
import {
  addTabToIslandUseCase,
  createIslandUseCase,
  deleteIslandUseCase,
  restoreIslandUseCase,
  updateIslandUseCase,
} from './islands';
import { saveBookmarkUseCase } from './saveBookmark';

export interface PromoteIslandToFolderOptions {
  folderPath?: string;
  afterAction?: 'keep' | 'park' | 'delete';
}

export interface PromoteIslandToFolderResult {
  folderPath: string;
  createdCount: number;
  mergedCount: number;
}

export interface OpenFolderAsIslandOptions {
  includeSubfolders?: boolean;
  openInBrowser?: boolean;
  colorToken?: Island['colorToken'];
  sourceDevice: string;
}

export interface OpenFolderAsIslandResult {
  island: Island;
  tabCount: number;
  groupedNatively: boolean;
}

/**
 * Promotes all active tabs of an Island into Library bookmarks under a target folder,
 * applying full deduplication, tag merging, and Smart Organizer enrichment.
 */
export async function promoteIslandToFolderUseCase(
  db: AtollDatabase,
  islandId: string,
  options?: PromoteIslandToFolderOptions,
  nowMs: number = Date.now(),
): Promise<PromoteIslandToFolderResult> {
  const island = await db.islands.get(islandId);
  if (!island || island.deletedAt !== null) {
    throw new Error(`Island not found: ${islandId}`);
  }

  const activeTabs = (
    await db.islandTabs.where('islandId').equals(islandId).toArray()
  )
    .filter((tab) => tab.deletedAt === null)
    .sort((a, b) => a.sortOrder - b.sortOrder || a.createdAt - b.createdAt);

  const rawCustomFolder = (options?.folderPath ?? '').trim();
  const targetFolder =
    rawCustomFolder.length > 0
      ? sanitizeFolderPath(rawCustomFolder)
      : `Ilhas/${sanitizeFolderSegment(island.name) || 'Sem Nome'}`;

  let createdCount = 0;
  let mergedCount = 0;

  for (const tab of activeTabs) {
    const res = await saveBookmarkUseCase(
      db,
      {
        rawUrl: tab.url,
        title: tab.title,
        folderPath: targetFolder,
        faviconUrl: tab.faviconUrl,
      },
      nowMs,
    );

    if (res.status === 'created') {
      createdCount += 1;
    } else {
      mergedCount += 1;
    }
  }

  const afterAction = options?.afterAction ?? 'keep';
  if (afterAction === 'park') {
    await updateIslandUseCase(db, island.id, { status: 'parked' }, nowMs);
  } else if (afterAction === 'delete') {
    await deleteIslandUseCase(db, island.id, nowMs);
  }

  return {
    folderPath: targetFolder,
    createdCount,
    mergedCount,
  };
}

/**
 * Opens a Library folder (and optionally its subfolders) as a new Tab Island,
 * deduplicating URLs and optionally opening/grouping them in the browser.
 */
export async function openFolderAsIslandUseCase(
  db: AtollDatabase,
  adapter: BrowserTabsAdapter,
  folderPath: string,
  options: OpenFolderAsIslandOptions,
  nowMs: number = Date.now(),
): Promise<OpenFolderAsIslandResult> {
  const normalizedFolder = sanitizeFolderPath(folderPath);
  const includeSubfolders = options.includeSubfolders !== false;
  const openInBrowser = Boolean(options.openInBrowser);

  const allBookmarks = await db.bookmarks.toArray();
  const matchingBookmarks = allBookmarks
    .filter((bookmark) => {
      if (bookmark.deletedAt !== null) return false;
      if (bookmark.folderPath === normalizedFolder) return true;
      return includeSubfolders && bookmark.folderPath.startsWith(`${normalizedFolder}/`);
    })
    .sort((a, b) => {
      if (a.isFavorite !== b.isFavorite) {
        return a.isFavorite ? -1 : 1;
      }
      return b.createdAt - a.createdAt;
    });

  const segments = normalizedFolder.split('/').filter((s) => s.length > 0);
  const islandName = segments[segments.length - 1] ?? smartRules.defaultFolder;

  const island = await createIslandUseCase(
    db,
    {
      name: islandName,
      colorToken: options.colorToken ?? 'blue',
      status: openInBrowser ? 'active' : 'parked',
    },
    nowMs,
  );

  for (const bookmark of matchingBookmarks) {
    await addTabToIslandUseCase(
      db,
      island.id,
      {
        url: bookmark.url,
        title: bookmark.title,
        faviconUrl: bookmark.faviconUrl,
        isPinned: false,
        sourceDevice: options.sourceDevice,
      },
      nowMs,
    );
  }

  const savedTabs = (
    await db.islandTabs.where('islandId').equals(island.id).toArray()
  ).filter((tab) => tab.deletedAt === null);

  let groupedNatively = false;

  if (openInBrowser && savedTabs.length > 0) {
    const restored = await restoreIslandUseCase(db, adapter, island.id, nowMs);
    groupedNatively = restored.groupedNatively;
  }

  const finalIsland = (await db.islands.get(island.id)) ?? island;

  return {
    island: finalIsland,
    tabCount: savedTabs.length,
    groupedNatively,
  };
}
