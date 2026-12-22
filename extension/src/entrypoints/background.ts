import {
  handleBrowserTabCreated,
  handleBrowserTabRemoved,
  handleBrowserTabUpdated,
  type LiveTabCreatedInfo,
  type LiveTabSnapshot,
  type LiveTabUpdateChangeInfo,
} from '../browser/liveIslandSync';
import {
  TabPreviewTracker,
  type TrackedTabMeta,
} from '../browser/tabPreviewTracker';
import { atollDb } from '../db/atollDb';
import {
  compressThumbnailToBlob,
  saveLocalThumbnail,
  THUMBNAIL_MAX_WIDTH,
  THUMBNAIL_WEBP_QUALITY,
} from '../db/thumbnailCache';

type BackgroundTabMeta = TrackedTabMeta & LiveTabSnapshot;

interface BackgroundBrowserApi {
  sidePanel?: {
    setPanelBehavior?: (options: { openPanelOnActionClick: boolean }) => Promise<void>;
  };
  tabs?: {
    get?: (tabId: number) => Promise<BackgroundTabMeta>;
    captureVisibleTab?: (
      windowId?: number,
      options?: { format?: 'jpeg' | 'png'; quality?: number },
    ) => Promise<string>;
    onCreated?: {
      addListener: (cb: (tab: LiveTabCreatedInfo) => void) => void;
    };
    onUpdated?: {
      addListener: (
        cb: (
          tabId: number,
          changeInfo: LiveTabUpdateChangeInfo,
          tab: BackgroundTabMeta,
        ) => void,
      ) => void;
    };
    onRemoved?: {
      addListener: (cb: (tabId: number) => void) => void;
    };
    onActivated?: {
      addListener: (cb: (activeInfo: { tabId: number; windowId?: number }) => void) => void;
    };
  };
  windows?: {
    onFocusChanged?: {
      addListener: (cb: (windowId: number) => void) => void;
    };
  };
}

export default defineBackground(() => {
  const api = browser as unknown as BackgroundBrowserApi;

  const configureSidePanel = async (): Promise<void> => {
    try {
      if (api.sidePanel?.setPanelBehavior) {
        await api.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
      }
    } catch {
      // Ignore on browsers without sidePanel API (e.g. Firefox uses sidebar_action)
    }
  };

  void configureSidePanel();

  browser.runtime.onInstalled.addListener(() => {
    void configureSidePanel();
  });

  if (browser.runtime.onStartup) {
    browser.runtime.onStartup.addListener(() => {
      void configureSidePanel();
    });
  }

  // Event-driven, zero-RAM local preview capture:
  // "Entrou, carregou e saiu = salvou; não recarregou = mantém o mesmo."
  const previewTracker = new TabPreviewTracker({
    captureVisibleTab: async (windowId?: number) => {
      if (typeof api.tabs?.captureVisibleTab !== 'function') {
        return null;
      }
      try {
        const dataUrl = await api.tabs.captureVisibleTab(windowId, {
          format: 'jpeg',
          quality: 60,
        });
        return typeof dataUrl === 'string' && dataUrl.startsWith('data:image/')
          ? dataUrl
          : null;
      } catch {
        return null;
      }
    },
    compressToBlob: (rawDataUrl: string) =>
      compressThumbnailToBlob(rawDataUrl, THUMBNAIL_MAX_WIDTH, THUMBNAIL_WEBP_QUALITY),
    saveThumbnail: (canonicalUrl: string, blob: Blob) =>
      saveLocalThumbnail(atollDb, canonicalUrl, blob),
    getTab: async (tabId: number) => {
      if (typeof api.tabs?.get !== 'function') {
        return null;
      }
      try {
        return await api.tabs.get(tabId);
      } catch {
        return null;
      }
    },
  });

  api.tabs?.onCreated?.addListener((tab) => {
    void handleBrowserTabCreated(atollDb, tab);
  });

  api.tabs?.onUpdated?.addListener((tabId, changeInfo, tab) => {
    previewTracker.handleTabUpdated(tabId, changeInfo, tab);
    void handleBrowserTabUpdated(atollDb, tabId, changeInfo, tab);
  });

  api.tabs?.onRemoved?.addListener((tabId) => {
    previewTracker.handleTabRemoved(tabId);
    void handleBrowserTabRemoved(atollDb, tabId);
  });

  api.tabs?.onActivated?.addListener((activeInfo) => {
    void previewTracker.handleTabActivated(activeInfo);
  });

  api.windows?.onFocusChanged?.addListener((windowId) => {
    void previewTracker.handleWindowFocusChanged(windowId);
  });
});
