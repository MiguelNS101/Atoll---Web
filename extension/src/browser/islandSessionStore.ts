export interface IslandSessionBinding {
  browserGroupId: number | null;
  windowId: number | null;
  tabMap: Record<string, number>;
}

export interface IslandSessionState {
  bindings: Record<string, IslandSessionBinding>;
  parkingTabIds: number[];
}

export interface FoundIslandBinding {
  islandId: string;
  islandTabId: string;
  binding: IslandSessionBinding;
}

interface SessionStorageAreaLike {
  get(keys: string | string[]): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
  remove?(keys: string | string[]): Promise<void>;
}

interface BrowserWithSessionStorage {
  storage?: {
    session?: SessionStorageAreaLike;
  };
}

const STORAGE_KEY = 'atoll.liveIslandSession.v1';

let memoryState: IslandSessionState = {
  bindings: {},
  parkingTabIds: [],
};

let opQueue: Promise<unknown> = Promise.resolve();

function enqueue<T>(fn: () => Promise<T>): Promise<T> {
  const next = opQueue.then(fn, fn);
  opQueue = next.then(
    () => undefined,
    () => undefined,
  );
  return next;
}

function getSessionStorageArea(): SessionStorageAreaLike | null {
  const g = globalThis as unknown as {
    browser?: BrowserWithSessionStorage;
    chrome?: BrowserWithSessionStorage;
  };
  const area = g.chrome?.storage?.session ?? g.browser?.storage?.session;
  if (area && typeof area.get === 'function' && typeof area.set === 'function') {
    return area;
  }
  return null;
}

function normalizeBinding(raw: unknown): IslandSessionBinding | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const browserGroupId =
    typeof obj.browserGroupId === 'number' && Number.isInteger(obj.browserGroupId)
      ? obj.browserGroupId
      : null;
  const windowId =
    typeof obj.windowId === 'number' && Number.isInteger(obj.windowId)
      ? obj.windowId
      : null;
  const tabMap: Record<string, number> = {};
  if (obj.tabMap && typeof obj.tabMap === 'object') {
    for (const [islandTabId, browserTabId] of Object.entries(
      obj.tabMap as Record<string, unknown>,
    )) {
      if (
        typeof islandTabId === 'string' &&
        islandTabId.length > 0 &&
        typeof browserTabId === 'number' &&
        Number.isInteger(browserTabId)
      ) {
        tabMap[islandTabId] = browserTabId;
      }
    }
  }
  return { browserGroupId, windowId, tabMap };
}

function normalizeState(raw: unknown): IslandSessionState {
  if (!raw || typeof raw !== 'object') {
    return { bindings: {}, parkingTabIds: [] };
  }
  const obj = raw as Record<string, unknown>;
  const bindings: Record<string, IslandSessionBinding> = {};
  if (obj.bindings && typeof obj.bindings === 'object') {
    for (const [islandId, rawBinding] of Object.entries(
      obj.bindings as Record<string, unknown>,
    )) {
      if (!islandId) continue;
      const normalized = normalizeBinding(rawBinding);
      if (normalized) {
        bindings[islandId] = normalized;
      }
    }
  }
  const parkingSet = new Set<number>();
  if (Array.isArray(obj.parkingTabIds)) {
    for (const id of obj.parkingTabIds) {
      if (typeof id === 'number' && Number.isInteger(id)) {
        parkingSet.add(id);
      }
    }
  }
  return {
    bindings,
    parkingTabIds: Array.from(parkingSet),
  };
}

function cloneState(state: IslandSessionState): IslandSessionState {
  const bindings: Record<string, IslandSessionBinding> = {};
  for (const [islandId, binding] of Object.entries(state.bindings)) {
    bindings[islandId] = {
      browserGroupId: binding.browserGroupId,
      windowId: binding.windowId,
      tabMap: { ...binding.tabMap },
    };
  }
  return {
    bindings,
    parkingTabIds: [...state.parkingTabIds],
  };
}

async function readStateUnlocked(): Promise<IslandSessionState> {
  const area = getSessionStorageArea();
  if (!area) {
    return cloneState(memoryState);
  }
  try {
    const result = await area.get(STORAGE_KEY);
    const normalized = normalizeState(result?.[STORAGE_KEY]);
    memoryState = cloneState(normalized);
    return normalized;
  } catch {
    return cloneState(memoryState);
  }
}

async function writeStateUnlocked(state: IslandSessionState): Promise<void> {
  const normalized = normalizeState(state);
  memoryState = cloneState(normalized);
  const area = getSessionStorageArea();
  if (!area) return;
  try {
    await area.set({ [STORAGE_KEY]: normalized });
  } catch {
    // Keep memoryState fallback intact if storage.session is temporarily unavailable.
  }
}

export async function setIslandBinding(
  islandId: string,
  binding: IslandSessionBinding,
): Promise<IslandSessionBinding> {
  return enqueue(async () => {
    const state = await readStateUnlocked();
    const cleanTabMap: Record<string, number> = {};
    for (const [islandTabId, browserTabId] of Object.entries(binding.tabMap)) {
      if (
        islandTabId &&
        typeof browserTabId === 'number' &&
        Number.isInteger(browserTabId)
      ) {
        cleanTabMap[islandTabId] = browserTabId;
      }
    }

    // Ensure a browserTabId is never simultaneously bound to two islands.
    const claimedBrowserTabIds = new Set(Object.values(cleanTabMap));
    for (const [otherIslandId, otherBinding] of Object.entries(state.bindings)) {
      if (otherIslandId === islandId) continue;
      for (const [otherTabId, otherBrowserTabId] of Object.entries(
        otherBinding.tabMap,
      )) {
        if (claimedBrowserTabIds.has(otherBrowserTabId)) {
          delete otherBinding.tabMap[otherTabId];
        }
      }
      if (Object.keys(otherBinding.tabMap).length === 0) {
        delete state.bindings[otherIslandId];
      }
    }

    const nextBinding: IslandSessionBinding = {
      browserGroupId:
        typeof binding.browserGroupId === 'number' &&
        Number.isInteger(binding.browserGroupId)
          ? binding.browserGroupId
          : null,
      windowId:
        typeof binding.windowId === 'number' && Number.isInteger(binding.windowId)
          ? binding.windowId
          : null,
      tabMap: cleanTabMap,
    };

    if (Object.keys(cleanTabMap).length === 0) {
      delete state.bindings[islandId];
    } else {
      state.bindings[islandId] = nextBinding;
    }

    await writeStateUnlocked(state);
    return {
      browserGroupId: nextBinding.browserGroupId,
      windowId: nextBinding.windowId,
      tabMap: { ...nextBinding.tabMap },
    };
  });
}

export async function getIslandBinding(
  islandId: string,
): Promise<IslandSessionBinding | null> {
  return enqueue(async () => {
    const state = await readStateUnlocked();
    const binding = state.bindings[islandId];
    if (!binding) return null;
    return {
      browserGroupId: binding.browserGroupId,
      windowId: binding.windowId,
      tabMap: { ...binding.tabMap },
    };
  });
}

export async function removeIslandBinding(islandId: string): Promise<void> {
  return enqueue(async () => {
    const state = await readStateUnlocked();
    if (!(islandId in state.bindings)) return;
    delete state.bindings[islandId];
    await writeStateUnlocked(state);
  });
}

export async function removeTabFromBinding(
  islandId: string,
  islandTabId: string,
): Promise<void> {
  return enqueue(async () => {
    const state = await readStateUnlocked();
    const binding = state.bindings[islandId];
    if (!binding || !(islandTabId in binding.tabMap)) return;
    delete binding.tabMap[islandTabId];
    if (Object.keys(binding.tabMap).length === 0) {
      delete state.bindings[islandId];
    }
    await writeStateUnlocked(state);
  });
}

export async function findBindingByBrowserTabId(
  browserTabId: number,
): Promise<FoundIslandBinding | null> {
  if (!Number.isInteger(browserTabId)) return null;
  return enqueue(async () => {
    const state = await readStateUnlocked();
    for (const [islandId, binding] of Object.entries(state.bindings)) {
      for (const [islandTabId, mappedBrowserTabId] of Object.entries(
        binding.tabMap,
      )) {
        if (mappedBrowserTabId === browserTabId) {
          return {
            islandId,
            islandTabId,
            binding: {
              browserGroupId: binding.browserGroupId,
              windowId: binding.windowId,
              tabMap: { ...binding.tabMap },
            },
          };
        }
      }
    }
    return null;
  });
}

export async function markTabsAsParking(tabIds: number[]): Promise<void> {
  const validIds = tabIds.filter((id) => typeof id === 'number' && Number.isInteger(id));
  if (validIds.length === 0) return;
  return enqueue(async () => {
    const state = await readStateUnlocked();
    const set = new Set(state.parkingTabIds);
    for (const id of validIds) {
      set.add(id);
    }
    state.parkingTabIds = Array.from(set);
    await writeStateUnlocked(state);
  });
}

export async function unmarkTabsAsParking(tabIds: number[]): Promise<void> {
  const validIds = new Set(
    tabIds.filter((id) => typeof id === 'number' && Number.isInteger(id)),
  );
  if (validIds.size === 0) return;
  return enqueue(async () => {
    const state = await readStateUnlocked();
    state.parkingTabIds = state.parkingTabIds.filter((id) => !validIds.has(id));
    await writeStateUnlocked(state);
  });
}

export async function isTabMarkedAsParking(browserTabId: number): Promise<boolean> {
  if (!Number.isInteger(browserTabId)) return false;
  return enqueue(async () => {
    const state = await readStateUnlocked();
    return state.parkingTabIds.includes(browserTabId);
  });
}

export async function clearIslandSessionStore(): Promise<void> {
  return enqueue(async () => {
    memoryState = { bindings: {}, parkingTabIds: [] };
    const area = getSessionStorageArea();
    if (!area) return;
    try {
      if (typeof area.remove === 'function') {
        await area.remove(STORAGE_KEY);
      } else {
        await area.set({ [STORAGE_KEY]: { bindings: {}, parkingTabIds: [] } });
      }
    } catch {
      // Ignore storage cleanup errors outside extension contexts.
    }
  });
}
