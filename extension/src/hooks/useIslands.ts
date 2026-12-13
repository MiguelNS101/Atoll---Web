import { useLiveQuery } from 'dexie-react-hooks';
import type { Island, IslandTab } from '../core/types';
import { atollDb, type AtollDatabase } from '../db/atollDb';

export interface IslandWithTabs extends Island {
  tabs: IslandTab[];
}

export function useIslandsWithTabs(db: AtollDatabase = atollDb): IslandWithTabs[] {
  const result = useLiveQuery(async () => {
    const [allIslands, allTabs] = await Promise.all([
      db.islands.toArray(),
      db.islandTabs.toArray(),
    ]);

    const activeTabsByIsland = new Map<string, IslandTab[]>();
    for (const tab of allTabs) {
      if (tab.deletedAt !== null) continue;
      const list = activeTabsByIsland.get(tab.islandId);
      if (list) {
        list.push(tab);
      } else {
        activeTabsByIsland.set(tab.islandId, [tab]);
      }
    }

    for (const tabs of activeTabsByIsland.values()) {
      tabs.sort((a, b) => a.sortOrder - b.sortOrder || a.createdAt - b.createdAt);
    }

    const activeIslands = allIslands
      .filter((island) => island.deletedAt === null)
      .sort((a, b) => {
        if (a.isPinned !== b.isPinned) {
          return a.isPinned ? -1 : 1;
        }
        if (a.status !== b.status) {
          return a.status === 'active' ? -1 : 1;
        }
        if (a.sortOrder !== b.sortOrder) {
          return a.sortOrder - b.sortOrder;
        }
        return a.createdAt - b.createdAt;
      });

    return activeIslands.map<IslandWithTabs>((island) => ({
      ...island,
      tabs: activeTabsByIsland.get(island.id) ?? [],
    }));
  }, [db]);

  return result ?? [];
}
