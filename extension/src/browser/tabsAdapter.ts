import type { ColorToken, Island } from '../core/types';

export interface OpenBrowserTab {
  tabId: number;
  windowId: number;
  url: string;
  title: string;
  faviconUrl: string | null;
  pinned: boolean;
  active: boolean;
  groupId: number | null;
  index: number;
}

export interface TabGroupMeta {
  title: string;
  colorToken: Island['colorToken'];
}

export interface OpenTabsAsGroupResult {
  openedTabIds: number[];
  groupedNatively: boolean;
}

export interface BrowserTabsAdapter {
  supportsTabGroups(): boolean;
  getCurrentWindowTabs(): Promise<OpenBrowserTab[]>;
  getActiveTab(): Promise<OpenBrowserTab | null>;
  openTab(url: string, options?: { active?: boolean; pinned?: boolean }): Promise<number | null>;
  openTabsAsGroup(
    tabs: Array<{ url: string; pinned?: boolean }>,
    groupMeta: TabGroupMeta,
  ): Promise<OpenTabsAsGroupResult>;
  focusTab(tabId: number): Promise<void>;
  closeTabsSafely(tabIds: number[]): Promise<void>;
}

const WEB_URL_REGEX = /^https?:\/\//i;

const COLOR_TOKEN_TO_NATIVE_GROUP_COLOR: Record<ColorToken, string> = {
  blue: 'blue',
  purple: 'purple',
  green: 'green',
  orange: 'orange',
  red: 'red',
  cyan: 'cyan',
  pink: 'pink',
  yellow: 'yellow',
};

interface RawBrowserTab {
  id?: number;
  windowId?: number;
  url?: string;
  pendingUrl?: string;
  title?: string;
  favIconUrl?: string;
  pinned?: boolean;
  active?: boolean;
  groupId?: number;
  index?: number;
}

export interface BrowserTabEventTarget {
  addListener?: (fn: () => void) => void;
  removeListener?: (fn: () => void) => void;
}

export interface BrowserWithOptionalTabGroups {
  runtime?: {
    id?: string;
  };
  tabs?: {
    query?: (queryInfo: Record<string, unknown>) => Promise<RawBrowserTab[]>;
    create?: (createProperties: Record<string, unknown>) => Promise<RawBrowserTab>;
    update?: (tabId: number, updateProperties: Record<string, unknown>) => Promise<RawBrowserTab>;
    remove?: (tabIds: number | number[]) => Promise<void>;
    group?: (options: { tabIds: number | number[] }) => Promise<number>;
    onCreated?: BrowserTabEventTarget;
    onRemoved?: BrowserTabEventTarget;
    onUpdated?: BrowserTabEventTarget;
  };
  tabGroups?: {
    update?: (
      groupId: number,
      updateProperties: { title?: string; color?: string; collapsed?: boolean },
    ) => Promise<unknown>;
  };
}

/**
 * Runtime guard distinguishing real WebExtension contexts (Chrome/Edge/Brave/Opera/Firefox)
 * from standard browser/Web Preview environments where extension APIs are unavailable.
 */
export function isExtensionRuntime(): boolean {
  const g = globalThis as unknown as {
    chrome?: { runtime?: { id?: unknown } };
    browser?: { runtime?: { id?: unknown } };
  };
  return Boolean(g.chrome?.runtime?.id || g.browser?.runtime?.id);
}

/**
 * Dynamically accesses `globalThis.browser ?? globalThis.chrome` ONLY inside an active
 * extension runtime, avoiding any static `wxt/browser` import that throws outside extensions.
 */
export function getExtensionBrowserApi(): BrowserWithOptionalTabGroups | null {
  if (!isExtensionRuntime()) {
    return null;
  }
  const g = globalThis as unknown as {
    browser?: BrowserWithOptionalTabGroups;
    chrome?: BrowserWithOptionalTabGroups;
  };
  return g.browser ?? g.chrome ?? null;
}

function isWebUrl(url: string | undefined): url is string {
  return typeof url === 'string' && WEB_URL_REGEX.test(url);
}

function mapRawTab(raw: RawBrowserTab): OpenBrowserTab | null {
  const url = raw.url || raw.pendingUrl;
  if (typeof raw.id !== 'number' || !isWebUrl(url)) {
    return null;
  }

  return {
    tabId: raw.id,
    windowId: typeof raw.windowId === 'number' ? raw.windowId : -1,
    url,
    title: typeof raw.title === 'string' ? raw.title : '',
    faviconUrl:
      typeof raw.favIconUrl === 'string' && raw.favIconUrl.trim().length > 0
        ? raw.favIconUrl
        : null,
    pinned: Boolean(raw.pinned),
    active: Boolean(raw.active),
    groupId: typeof raw.groupId === 'number' && raw.groupId >= 0 ? raw.groupId : null,
    index: typeof raw.index === 'number' ? raw.index : 0,
  };
}

/**
 * Safe Web Preview adapter used automatically when running outside a WebExtension runtime.
 * Never invents fake tabs (Clean Start) and opens links safely in new browser tabs.
 */
export function createWebPreviewTabsAdapter(): BrowserTabsAdapter {
  const openExternalSafe = (url: string): void => {
    if (typeof window !== 'undefined' && typeof window.open === 'function') {
      window.open(url, '_blank', 'noopener,noreferrer');
    }
  };

  return {
    supportsTabGroups: () => false,
    getCurrentWindowTabs: async () => [],
    getActiveTab: async () => null,
    openTab: async (url: string) => {
      openExternalSafe(url);
      return null;
    },
    openTabsAsGroup: async (tabs) => {
      for (const item of tabs) {
        openExternalSafe(item.url);
      }
      return { openedTabIds: [], groupedNatively: false };
    },
    focusTab: async () => {
      // No-op outside extension runtime
    },
    closeTabsSafely: async () => {
      // No-op outside extension runtime
    },
  };
}

export function createWebExtensionTabsAdapter(): BrowserTabsAdapter {
  const previewFallback = createWebPreviewTabsAdapter();

  const supportsTabGroups = (): boolean => {
    const api = getExtensionBrowserApi();
    if (!api) return false;
    return (
      typeof api.tabs?.group === 'function' &&
      typeof api.tabGroups?.update === 'function'
    );
  };

  const getCurrentWindowTabs = async (): Promise<OpenBrowserTab[]> => {
    const api = getExtensionBrowserApi();
    if (!api || typeof api.tabs?.query !== 'function') {
      return previewFallback.getCurrentWindowTabs();
    }

    const rawTabs = await api.tabs.query({ currentWindow: true });
    const mapped: OpenBrowserTab[] = [];

    for (const raw of rawTabs) {
      const tab = mapRawTab(raw);
      if (tab) {
        mapped.push(tab);
      }
    }

    return mapped.sort((a, b) => a.index - b.index);
  };

  const getActiveTab = async (): Promise<OpenBrowserTab | null> => {
    const api = getExtensionBrowserApi();
    if (!api || typeof api.tabs?.query !== 'function') {
      return previewFallback.getActiveTab();
    }

    const rawTabs = await api.tabs.query({ active: true, currentWindow: true });
    for (const raw of rawTabs) {
      const mapped = mapRawTab(raw);
      if (mapped) {
        return mapped;
      }
    }
    return null;
  };

  const openTab = async (
    url: string,
    options?: { active?: boolean; pinned?: boolean },
  ): Promise<number | null> => {
    const api = getExtensionBrowserApi();
    if (!api || typeof api.tabs?.create !== 'function') {
      return previewFallback.openTab(url, options);
    }

    const created = await api.tabs.create({
      url,
      active: options?.active ?? true,
      pinned: options?.pinned ?? false,
    });

    return typeof created?.id === 'number' ? created.id : null;
  };

  const openTabsAsGroup = async (
    tabs: Array<{ url: string; pinned?: boolean }>,
    groupMeta: TabGroupMeta,
  ): Promise<OpenTabsAsGroupResult> => {
    const api = getExtensionBrowserApi();
    if (!api || typeof api.tabs?.create !== 'function') {
      return previewFallback.openTabsAsGroup(tabs, groupMeta);
    }

    if (tabs.length === 0) {
      return { openedTabIds: [], groupedNatively: false };
    }

    const openedTabIds: number[] = [];
    const unpinnedTabIds: number[] = [];

    for (const item of tabs) {
      const pinned = Boolean(item.pinned);
      const created = await api.tabs.create({
        url: item.url,
        active: false,
        pinned,
      });

      if (typeof created?.id === 'number') {
        openedTabIds.push(created.id);
        if (!pinned) {
          unpinnedTabIds.push(created.id);
        }
      }
    }

    let groupedNatively = false;

    if (supportsTabGroups() && unpinnedTabIds.length > 0) {
      try {
        const groupId = await api.tabs!.group!({ tabIds: unpinnedTabIds });
        await api.tabGroups!.update!(groupId, {
          title: groupMeta.title,
          color: COLOR_TOKEN_TO_NATIVE_GROUP_COLOR[groupMeta.colorToken],
        });
        groupedNatively = true;
      } catch {
        // Degrade silently when browser declines native grouping (e.g. Opera/Firefox)
        groupedNatively = false;
      }
    }

    return { openedTabIds, groupedNatively };
  };

  const focusTab = async (tabId: number): Promise<void> => {
    const api = getExtensionBrowserApi();
    if (!api || typeof api.tabs?.update !== 'function') {
      return previewFallback.focusTab(tabId);
    }
    await api.tabs.update(tabId, { active: true });
  };

  const closeTabsSafely = async (tabIds: number[]): Promise<void> => {
    const api = getExtensionBrowserApi();
    const uniqueIds = Array.from(new Set(tabIds.filter((id) => Number.isInteger(id))));
    if (!api || uniqueIds.length === 0 || typeof api.tabs?.remove !== 'function') {
      return previewFallback.closeTabsSafely(tabIds);
    }

    if (typeof api.tabs?.query === 'function' && typeof api.tabs?.create === 'function') {
      const allWindowTabs = await api.tabs.query({ currentWindow: true });
      const idsToClose = new Set(uniqueIds);
      const remainingCount = allWindowTabs.filter(
        (tab) => typeof tab.id === 'number' && !idsToClose.has(tab.id),
      ).length;

      if (remainingCount === 0) {
        // Protect the browser window from closing when all tabs are parked
        await api.tabs.create({ active: true });
      }
    }

    try {
      await api.tabs.remove(uniqueIds);
    } catch {
      // Ignore if some tabs were already closed by the user
    }
  };

  return {
    supportsTabGroups,
    getCurrentWindowTabs,
    getActiveTab,
    openTab,
    openTabsAsGroup,
    focusTab,
    closeTabsSafely,
  };
}

export const webExtensionTabsAdapter: BrowserTabsAdapter = isExtensionRuntime()
  ? createWebExtensionTabsAdapter()
  : createWebPreviewTabsAdapter();
