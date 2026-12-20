import { normalizeUrl } from '../core/urlNormalizer';

export interface TrackedTabMeta {
  id?: number;
  url?: string;
  incognito?: boolean;
  active?: boolean;
  windowId?: number;
}

export interface TabUpdateChangeInfo {
  status?: string;
  url?: string;
}

export interface TabPreviewTrackerDeps {
  captureVisibleTab: (windowId?: number) => Promise<string | null>;
  compressToBlob: (rawDataUrl: string) => Promise<Blob | null>;
  saveThumbnail: (canonicalUrl: string, blob: Blob) => Promise<void>;
  getTab?: (tabId: number) => Promise<TrackedTabMeta | null>;
}

const INTERNAL_SCHEME_PREFIXES = [
  'chrome://',
  'opera://',
  'edge://',
  'about:',
  'chrome-extension://',
  'moz-extension://',
  'brave://',
  'vivaldi://',
  'file://',
  'data:',
  'javascript:',
] as const;

/**
 * Strictly allows `http://` and `https://` pages and rejects browser internal schemes.
 */
export function isCapturableTabUrl(url: string | null | undefined): boolean {
  if (!url) {
    return false;
  }
  const trimmed = url.trim();
  if (!trimmed) {
    return false;
  }
  const lower = trimmed.toLowerCase();
  for (const prefix of INTERNAL_SCHEME_PREFIXES) {
    if (lower.startsWith(prefix)) {
      return false;
    }
  }
  return lower.startsWith('http://') || lower.startsWith('https://');
}

interface ActiveTrackedTab {
  id: number;
  url: string;
  windowId?: number;
}

/**
 * Event-driven tab preview tracker implementing the strict rule:
 * "Entrou, carregou e saiu = salvou; não recarregou = mantém o mesmo."
 *
 * - Keeps only a lightweight `Set<number>` (`dirtyTabIds`) in memory (zero image buffers).
 * - Never captures internal browser pages or incognito tabs.
 * - Immediately clears `tabId` from `dirtyTabIds` once captured so revisiting without
 *   reloading never triggers redundant captures.
 */
export class TabPreviewTracker {
  private readonly deps: TabPreviewTrackerDeps;
  private readonly dirtyTabIds = new Set<number>();
  private activeTab: ActiveTrackedTab | null = null;

  constructor(deps: TabPreviewTrackerDeps) {
    this.deps = deps;
  }

  getDirtyTabIds(): ReadonlySet<number> {
    return this.dirtyTabIds;
  }

  getActiveTab(): Readonly<ActiveTrackedTab> | null {
    return this.activeTab;
  }

  /**
   * Call when `tabs.onUpdated` fires.
   * Marks the tab dirty when it completes loading or changes URL to an http/https non-incognito page.
   */
  handleTabUpdated(
    tabId: number,
    changeInfo: TabUpdateChangeInfo,
    tab?: TrackedTabMeta,
  ): void {
    if (tab?.incognito === true) {
      this.dirtyTabIds.delete(tabId);
      if (this.activeTab?.id === tabId) {
        this.activeTab = null;
      }
      return;
    }

    const candidateUrl = changeInfo.url ?? tab?.url;
    const isRelevantChange =
      changeInfo.status === 'complete' || typeof changeInfo.url === 'string';

    if (!isRelevantChange) {
      return;
    }

    if (!isCapturableTabUrl(candidateUrl)) {
      this.dirtyTabIds.delete(tabId);
      if (this.activeTab?.id === tabId) {
        this.activeTab = null;
      }
      return;
    }

    const url = candidateUrl!.trim();
    this.dirtyTabIds.add(tabId);

    if (tab?.active === true || this.activeTab?.id === tabId) {
      this.activeTab = {
        id: tabId,
        url,
        windowId: tab?.windowId ?? this.activeTab?.windowId,
      };
    }
  }

  /**
   * Call when `tabs.onRemoved` fires.
   */
  handleTabRemoved(tabId: number): void {
    this.dirtyTabIds.delete(tabId);
    if (this.activeTab?.id === tabId) {
      this.activeTab = null;
    }
  }

  /**
   * Call when `tabs.onActivated` fires.
   * If the previously active tab is in `dirtyTabIds`, captures its thumbnail ONCE
   * and immediately removes it from `dirtyTabIds`.
   */
  async handleTabActivated(activeInfo: {
    tabId: number;
    windowId?: number;
  }): Promise<boolean> {
    const previous = this.activeTab;
    let captured = false;

    if (previous && previous.id !== activeInfo.tabId && this.dirtyTabIds.has(previous.id)) {
      captured = await this.captureAndClearDirtyTab(previous);
    }

    // Track the newly activated tab (without marking it dirty unless it reloads)
    if (this.deps.getTab) {
      try {
        const nextTab = await this.deps.getTab(activeInfo.tabId);
        if (
          nextTab &&
          !nextTab.incognito &&
          isCapturableTabUrl(nextTab.url)
        ) {
          this.activeTab = {
            id: activeInfo.tabId,
            url: nextTab.url!.trim(),
            windowId: nextTab.windowId ?? activeInfo.windowId,
          };
        } else {
          this.activeTab = null;
        }
      } catch {
        this.activeTab = null;
      }
    } else if (previous?.id !== activeInfo.tabId) {
      this.activeTab = null;
    }

    return captured;
  }

  /**
   * Call when `windows.onFocusChanged` fires (e.g. user leaves browser window or switches windows).
   * If the currently tracked active tab is dirty, captures it ONCE and clears its dirty flag.
   */
  async handleWindowFocusChanged(windowId: number): Promise<boolean> {
    if (!this.activeTab) {
      return false;
    }
    // Only trigger when leaving the active tab's window
    if (this.activeTab.windowId !== undefined && windowId === this.activeTab.windowId) {
      return false;
    }
    if (!this.dirtyTabIds.has(this.activeTab.id)) {
      return false;
    }
    return this.captureAndClearDirtyTab(this.activeTab);
  }

  /**
   * Explicitly captures the active tab if (and only if) it is currently dirty
   * (e.g., right before capturing an island).
   */
  async captureActiveTabIfDirty(): Promise<boolean> {
    if (!this.activeTab || !this.dirtyTabIds.has(this.activeTab.id)) {
      return false;
    }
    return this.captureAndClearDirtyTab(this.activeTab);
  }

  private async captureAndClearDirtyTab(target: ActiveTrackedTab): Promise<boolean> {
    // Immediately mark clean so re-entering without reload never recaptures
    this.dirtyTabIds.delete(target.id);

    if (!isCapturableTabUrl(target.url)) {
      return false;
    }

    let canonicalUrl: string;
    try {
      canonicalUrl = normalizeUrl(target.url).canonicalUrl;
    } catch {
      return false;
    }

    try {
      const rawDataUrl = await this.deps.captureVisibleTab(target.windowId);
      if (!rawDataUrl) {
        return false;
      }
      const compressedBlob = await this.deps.compressToBlob(rawDataUrl);
      if (!compressedBlob) {
        return false;
      }
      await this.deps.saveThumbnail(canonicalUrl, compressedBlob);
      return true;
    } catch {
      return false;
    }
  }
}
