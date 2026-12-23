import { useCallback, useEffect, useMemo, useState, type MouseEvent } from 'react';
import type { IslandWithTabs } from './useIslands';

export interface LastClickedTab {
  islandId: string;
  tabId: string;
}

export interface UseIslandSelectionResult {
  selectedTabIds: Set<string>;
  selectionMode: boolean;
  lastClickedTab: LastClickedTab | null;
  toggleSelectionMode: () => void;
  clearSelection: () => void;
  toggleTab: (islandId: string, tabId: string) => void;
  handleTabClick: (
    event: MouseEvent<HTMLElement>,
    islandId: string,
    orderedTabIds: string[],
    tabId: string,
  ) => boolean;
  getOrderedSelectedTabIds: () => string[];
  getSourceIslandIdsForTabs: (tabIds: string[]) => string[];
}

export function useIslandSelection(islands: IslandWithTabs[]): UseIslandSelectionResult {
  const [selectedTabIds, setSelectedTabIds] = useState<Set<string>>(() => new Set());
  const [selectionMode, setSelectionMode] = useState<boolean>(false);
  const [lastClickedTab, setLastClickedTab] = useState<LastClickedTab | null>(null);

  const validTabIdToIsland = useMemo(() => {
    const map = new Map<string, string>();
    for (const island of islands) {
      for (const tab of island.tabs) {
        map.set(tab.id, island.id);
      }
    }
    return map;
  }, [islands]);

  // Prune any selected tab IDs that were deleted or removed externally
  useEffect(() => {
    setSelectedTabIds((prev) => {
      if (prev.size === 0) return prev;
      let changed = false;
      const next = new Set<string>();
      for (const id of prev) {
        if (validTabIdToIsland.has(id)) {
          next.add(id);
        } else {
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [validTabIdToIsland]);

  const clearSelection = useCallback(() => {
    setSelectedTabIds(new Set());
    setLastClickedTab(null);
    setSelectionMode(false);
  }, []);

  // Esc clears selection globally
  useEffect(() => {
    if (selectedTabIds.size === 0 && !selectionMode) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        clearSelection();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [selectedTabIds.size, selectionMode, clearSelection]);

  const toggleSelectionMode = useCallback(() => {
    setSelectionMode((prev) => {
      const next = !prev;
      if (!next) {
        setSelectedTabIds(new Set());
        setLastClickedTab(null);
      }
      return next;
    });
  }, []);

  const toggleTab = useCallback((islandId: string, tabId: string) => {
    setSelectedTabIds((prev) => {
      const next = new Set(prev);
      if (next.has(tabId)) {
        next.delete(tabId);
      } else {
        next.add(tabId);
      }
      return next;
    });
    setLastClickedTab({ islandId, tabId });
  }, []);

  const handleTabClick = useCallback(
    (
      event: MouseEvent<HTMLElement>,
      islandId: string,
      orderedTabIds: string[],
      tabId: string,
    ): boolean => {
      const isModifierToggle = event.ctrlKey || event.metaKey;
      const isRangeSelect = event.shiftKey;

      if (!selectionMode && !isModifierToggle && !isRangeSelect) {
        return false;
      }

      event.preventDefault();
      event.stopPropagation();

      if (
        isRangeSelect &&
        lastClickedTab &&
        lastClickedTab.islandId === islandId
      ) {
        const startIdx = orderedTabIds.indexOf(lastClickedTab.tabId);
        const endIdx = orderedTabIds.indexOf(tabId);
        if (startIdx !== -1 && endIdx !== -1) {
          const low = Math.min(startIdx, endIdx);
          const high = Math.max(startIdx, endIdx);
          setSelectedTabIds((prev) => {
            const next = new Set(prev);
            for (let i = low; i <= high; i += 1) {
              next.add(orderedTabIds[i]);
            }
            return next;
          });
          setLastClickedTab({ islandId, tabId });
          return true;
        }
      }

      toggleTab(islandId, tabId);
      return true;
    },
    [selectionMode, lastClickedTab, toggleTab],
  );

  const getOrderedSelectedTabIds = useCallback((): string[] => {
    const ordered: string[] = [];
    for (const island of islands) {
      for (const tab of island.tabs) {
        if (selectedTabIds.has(tab.id)) {
          ordered.push(tab.id);
        }
      }
    }
    return ordered;
  }, [islands, selectedTabIds]);

  const getSourceIslandIdsForTabs = useCallback(
    (tabIds: string[]): string[] => {
      const set = new Set<string>();
      for (const id of tabIds) {
        const islandId = validTabIdToIsland.get(id);
        if (islandId) {
          set.add(islandId);
        }
      }
      return Array.from(set);
    },
    [validTabIdToIsland],
  );

  return {
    selectedTabIds,
    selectionMode,
    lastClickedTab,
    toggleSelectionMode,
    clearSelection,
    toggleTab,
    handleTabClick,
    getOrderedSelectedTabIds,
    getSourceIslandIdsForTabs,
  };
}
