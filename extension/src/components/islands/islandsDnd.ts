export const MIME_ATOLL_TABS = 'application/x-atoll-tabs';
export const MIME_ATOLL_ISLAND = 'application/x-atoll-island';

export type ActiveDragState =
  | {
      kind: 'tabs';
      tabIds: string[];
      sourceIslandIds: string[];
    }
  | {
      kind: 'island';
      islandId: string;
    }
  | null;

export interface TabsDragPayload {
  kind: 'tabs';
  tabIds: string[];
  sourceIslandIds: string[];
}

export interface IslandDragPayload {
  kind: 'island';
  islandId: string;
}

export function writeTabsDragData(
  dataTransfer: DataTransfer,
  tabIds: string[],
  sourceIslandIds: string[],
): void {
  const payload: TabsDragPayload = {
    kind: 'tabs',
    tabIds,
    sourceIslandIds,
  };
  dataTransfer.effectAllowed = 'move';
  dataTransfer.setData(MIME_ATOLL_TABS, JSON.stringify(payload));
  dataTransfer.setData('text/plain', tabIds.join(','));
}

export function readTabsDragData(dataTransfer: DataTransfer): TabsDragPayload | null {
  try {
    const raw = dataTransfer.getData(MIME_ATOLL_TABS);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<TabsDragPayload>;
    if (
      parsed.kind === 'tabs' &&
      Array.isArray(parsed.tabIds) &&
      parsed.tabIds.length > 0
    ) {
      return {
        kind: 'tabs',
        tabIds: parsed.tabIds.filter((id): id is string => typeof id === 'string'),
        sourceIslandIds: Array.isArray(parsed.sourceIslandIds)
          ? parsed.sourceIslandIds.filter((id): id is string => typeof id === 'string')
          : [],
      };
    }
  } catch {
    // Ignore malformed payload
  }
  return null;
}

export function writeIslandDragData(
  dataTransfer: DataTransfer,
  islandId: string,
): void {
  const payload: IslandDragPayload = {
    kind: 'island',
    islandId,
  };
  dataTransfer.effectAllowed = 'move';
  dataTransfer.setData(MIME_ATOLL_ISLAND, JSON.stringify(payload));
  dataTransfer.setData('text/plain', islandId);
}

export function readIslandDragData(dataTransfer: DataTransfer): IslandDragPayload | null {
  try {
    const raw = dataTransfer.getData(MIME_ATOLL_ISLAND);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<IslandDragPayload>;
    if (parsed.kind === 'island' && typeof parsed.islandId === 'string' && parsed.islandId.length > 0) {
      return {
        kind: 'island',
        islandId: parsed.islandId,
      };
    }
  } catch {
    // Ignore malformed payload
  }
  return null;
}
