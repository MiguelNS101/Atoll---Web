import smartRules from '../../../spec/smart-rules.json';
import type { Bookmark, ColorToken, Island, IslandStatus, IslandTab } from './types';

export interface FolderTreeNode {
  name: string;
  fullPath: string;
  directCount: number;
  totalCount: number;
  children: FolderTreeNode[];
}

export interface DomainAggregation {
  domain: string;
  count: number;
}

export interface TagAggregation {
  tag: string;
  count: number;
}

export interface IslandTabSearchMatch {
  tab: IslandTab;
  islandName: string;
  islandColorToken: ColorToken;
  islandStatus: IslandStatus;
}

export interface UnifiedSearchResult {
  islands: Island[];
  islandTabs: IslandTabSearchMatch[];
  bookmarks: Bookmark[];
  totalCount: number;
}

function compareStrings(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

/**
 * Accent-insensitive, case-insensitive normalization (Unicode NFD) for unified search.
 */
export function normalizeSearchText(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

interface MutableFolderNode {
  name: string;
  fullPath: string;
  directCount: number;
  children: Map<string, MutableFolderNode>;
}

function finalizeFolderNode(node: MutableFolderNode): FolderTreeNode {
  const children = Array.from(node.children.values())
    .map(finalizeFolderNode)
    .sort((a, b) => compareStrings(a.name.toLowerCase(), b.name.toLowerCase()));

  const childrenTotal = children.reduce((sum, child) => sum + child.totalCount, 0);

  return {
    name: node.name,
    fullPath: node.fullPath,
    directCount: node.directCount,
    totalCount: node.directCount + childrenTotal,
    children,
  };
}

/**
 * Builds a deterministic hierarchical folder tree from active bookmarks without
 * ever flattening identically named subfolders under different parents.
 */
export function buildFolderTree(bookmarks: readonly Bookmark[]): FolderTreeNode[] {
  const roots = new Map<string, MutableFolderNode>();

  for (const bookmark of bookmarks) {
    if (bookmark.deletedAt !== null) {
      continue;
    }

    const segments = bookmark.folderPath
      .split('/')
      .map((s) => s.trim())
      .filter((s) => s.length > 0);

    const effectiveSegments =
      segments.length > 0 ? segments : [smartRules.defaultFolder];

    let currentMap = roots;
    let currentNode: MutableFolderNode | null = null;
    let currentFullPath = '';

    for (const segment of effectiveSegments) {
      currentFullPath = currentFullPath ? `${currentFullPath}/${segment}` : segment;
      let node = currentMap.get(segment);
      if (!node) {
        node = {
          name: segment,
          fullPath: currentFullPath,
          directCount: 0,
          children: new Map<string, MutableFolderNode>(),
        };
        currentMap.set(segment, node);
      }
      currentNode = node;
      currentMap = node.children;
    }

    if (currentNode) {
      currentNode.directCount += 1;
    }
  }

  return Array.from(roots.values())
    .map(finalizeFolderNode)
    .sort((a, b) => compareStrings(a.name.toLowerCase(), b.name.toLowerCase()));
}

/**
 * Flattens all unique folder paths from a FolderTreeNode hierarchy in alphabetical order.
 */
export function flattenFolderPaths(nodes: readonly FolderTreeNode[]): string[] {
  const paths: string[] = [];
  const walk = (list: readonly FolderTreeNode[]) => {
    for (const node of list) {
      paths.push(node.fullPath);
      if (node.children.length > 0) {
        walk(node.children);
      }
    }
  };
  walk(nodes);
  return paths;
}

/**
 * Aggregates active bookmarks by registrable domain sorted by count DESC, domain ASC.
 */
export function aggregateDomains(bookmarks: readonly Bookmark[]): DomainAggregation[] {
  const counts = new Map<string, number>();

  for (const bookmark of bookmarks) {
    if (bookmark.deletedAt !== null) continue;
    const domain = bookmark.domain.toLowerCase();
    counts.set(domain, (counts.get(domain) ?? 0) + 1);
  }

  return Array.from(counts.entries())
    .map(([domain, count]) => ({ domain, count }))
    .sort((a, b) => {
      if (b.count !== a.count) return b.count - a.count;
      return compareStrings(a.domain, b.domain);
    });
}

/**
 * Aggregates active bookmarks by normalized tag sorted by count DESC, tag ASC.
 */
export function aggregateTags(bookmarks: readonly Bookmark[]): TagAggregation[] {
  const counts = new Map<string, number>();

  for (const bookmark of bookmarks) {
    if (bookmark.deletedAt !== null) continue;
    for (const tag of bookmark.tags) {
      counts.set(tag, (counts.get(tag) ?? 0) + 1);
    }
  }

  return Array.from(counts.entries())
    .map(([tag, count]) => ({ tag, count }))
    .sort((a, b) => {
      if (b.count !== a.count) return b.count - a.count;
      return compareStrings(a.tag, b.tag);
    });
}

function matchesAllTokens(haystack: string, tokens: readonly string[]): boolean {
  const normalizedHaystack = normalizeSearchText(haystack);
  return tokens.every((token) => normalizedHaystack.includes(token));
}

/**
 * Accent-insensitive unified search across Islands, IslandTabs (linked to parent island),
 * and Bookmarks (title, url, domain, folderPath, tags, notes).
 */
export function searchAllEntities(
  query: string,
  data: {
    islands: readonly Island[];
    islandTabs: readonly IslandTab[];
    bookmarks: readonly Bookmark[];
  },
): UnifiedSearchResult {
  const normalizedQuery = normalizeSearchText(query).trim();
  const tokens = normalizedQuery.length > 0 ? normalizedQuery.split(/\s+/) : [];

  const activeIslands = data.islands.filter((island) => island.deletedAt === null);
  const activeIslandMap = new Map<string, Island>(
    activeIslands.map((island) => [island.id, island]),
  );

  if (tokens.length === 0) {
    return {
      islands: [],
      islandTabs: [],
      bookmarks: [],
      totalCount: 0,
    };
  }

  const matchedIslands = activeIslands
    .filter((island) => matchesAllTokens(island.name, tokens))
    .sort((a, b) => b.updatedAt - a.updatedAt);

  const matchedIslandTabs: IslandTabSearchMatch[] = [];
  for (const tab of data.islandTabs) {
    if (tab.deletedAt !== null) continue;
    const parent = activeIslandMap.get(tab.islandId);
    if (!parent) continue;

    const haystack = `${tab.title} ${tab.url} ${tab.domain}`;
    if (matchesAllTokens(haystack, tokens)) {
      matchedIslandTabs.push({
        tab,
        islandName: parent.name,
        islandColorToken: parent.colorToken,
        islandStatus: parent.status,
      });
    }
  }
  matchedIslandTabs.sort((a, b) => b.tab.updatedAt - a.tab.updatedAt);

  const matchedBookmarks = data.bookmarks
    .filter((bookmark) => {
      if (bookmark.deletedAt !== null) return false;
      const haystack = [
        bookmark.title,
        bookmark.url,
        bookmark.domain,
        bookmark.folderPath,
        bookmark.tags.join(' '),
        bookmark.notes,
      ].join(' ');
      return matchesAllTokens(haystack, tokens);
    })
    .sort((a, b) => {
      if (a.isFavorite !== b.isFavorite) {
        return a.isFavorite ? -1 : 1;
      }
      return b.updatedAt - a.updatedAt;
    });

  return {
    islands: matchedIslands,
    islandTabs: matchedIslandTabs,
    bookmarks: matchedBookmarks,
    totalCount:
      matchedIslands.length + matchedIslandTabs.length + matchedBookmarks.length,
  };
}
