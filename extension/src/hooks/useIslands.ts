import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useState } from 'react';
import { LIVE_ISLANDS_CHANNEL } from '../browser/liveIslandSync';
import type { Island, IslandTab } from '../core/types';
import { atollDb, type AtollDatabase } from '../db/atollDb';

export interface IslandWithTabs extends Island {
  tabs: IslandTab[];
}

export function useIslandsWithTabs(db: AtollDatabase = atollDb): IslandWithTabs[] {
  const [liveRevision, setLiveRevision] = useState(0);

  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') {
      return;
    }

    let channel: BroadcastChannel | null = null;
    try {
      channel = new BroadcastChannel(LIVE_ISLANDS_CHANNEL);
      channel.onmessage = () => {
        setLiveRevision((prev) => prev + 1);
      };
    } catch {
      return;
    }

    return () => {
      channel?.close();
    };
  }, []);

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
  }, [db, liveRevision]);

  return result ?? [];
}
