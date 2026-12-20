import { describe, expect, it, vi } from 'vitest';
import {
  isCapturableTabUrl,
  TabPreviewTracker,
  type TrackedTabMeta,
} from '../tabPreviewTracker';

describe('TabPreviewTracker (Event-Driven dirtyTabIds & Zero-RAM Rules)', () => {
  it('captures a reloaded tab ONCE when leaving, does NOT recapture without reload, and recaptures only after reload', async () => {
    const saved: Array<{ canonicalUrl: string; blob: Blob }> = [];
    const tabMap = new Map<number, TrackedTabMeta>([
      [10, { id: 10, url: 'https://docs.example.com/guide?b=2&a=1', incognito: false, windowId: 1 }],
      [20, { id: 20, url: 'https://news.example.com/', incognito: false, windowId: 1 }],
    ]);

    const captureVisibleTab = vi.fn(async () => 'data:image/jpeg;base64,AAAA');
    const compressToBlob = vi.fn(async () => new Blob([new Uint8Array([1, 2, 3])], { type: 'image/webp' }));
    const saveThumbnail = vi.fn(async (canonicalUrl: string, blob: Blob) => {
      saved.push({ canonicalUrl, blob });
    });

    const tracker = new TabPreviewTracker({
      captureVisibleTab,
      compressToBlob,
      saveThumbnail,
      getTab: async (tabId) => tabMap.get(tabId) ?? null,
    });

    // 1. User enters Tab 10 and page finishes loading -> marked dirty, 0 captures yet
    tracker.handleTabUpdated(
      10,
      { status: 'complete' },
      { id: 10, url: 'https://docs.example.com/guide?b=2&a=1', active: true, incognito: false, windowId: 1 },
    );
    expect(tracker.getDirtyTabIds().has(10)).toBe(true);
    expect(captureVisibleTab).toHaveBeenCalledTimes(0);

    // 2. User switches to Tab 20 -> Tab 10 was dirty, so capture ONCE and clear dirty flag
    const capturedFirst = await tracker.handleTabActivated({ tabId: 20, windowId: 1 });
    expect(capturedFirst).toBe(true);
    expect(captureVisibleTab).toHaveBeenCalledTimes(1);
    expect(saved).toHaveLength(1);
    expect(saved[0].canonicalUrl).toBe('https://docs.example.com/guide?a=1&b=2');
    expect(saved[0].blob).toBeInstanceOf(Blob);
    expect(tracker.getDirtyTabIds().has(10)).toBe(false);

    // 3. User switches back to Tab 10 WITHOUT reloading, then leaves to Tab 20 -> ZERO new captures
    await tracker.handleTabActivated({ tabId: 10, windowId: 1 });
    expect(tracker.getDirtyTabIds().has(10)).toBe(false);

    const capturedWithoutReload = await tracker.handleTabActivated({ tabId: 20, windowId: 1 });
    expect(capturedWithoutReload).toBe(false);
    expect(captureVisibleTab).toHaveBeenCalledTimes(1);
    expect(saved).toHaveLength(1);

    // 4. User returns to Tab 10 and reloads -> dirty again; leaving window captures ONCE more
    await tracker.handleTabActivated({ tabId: 10, windowId: 1 });
    tracker.handleTabUpdated(
      10,
      { status: 'complete' },
      { id: 10, url: 'https://docs.example.com/guide?b=2&a=1', active: true, incognito: false, windowId: 1 },
    );
    expect(tracker.getDirtyTabIds().has(10)).toBe(true);

    const capturedOnBlur = await tracker.handleWindowFocusChanged(-1);
    expect(capturedOnBlur).toBe(true);
    expect(captureVisibleTab).toHaveBeenCalledTimes(2);
    expect(saved).toHaveLength(2);
    expect(tracker.getDirtyTabIds().has(10)).toBe(false);
  });

  it('strictly ignores incognito tabs and internal browser URLs (opera://, chrome://, edge://, about:, extensions)', async () => {
    expect(isCapturableTabUrl('https://github.com/atoll')).toBe(true);
    expect(isCapturableTabUrl('http://localhost:3000/app')).toBe(true);
    expect(isCapturableTabUrl('opera://settings')).toBe(false);
    expect(isCapturableTabUrl('chrome://extensions')).toBe(false);
    expect(isCapturableTabUrl('edge://flags')).toBe(false);
    expect(isCapturableTabUrl('about:blank')).toBe(false);
    expect(isCapturableTabUrl('chrome-extension://abcdef/sidepanel.html')).toBe(false);
    expect(isCapturableTabUrl('moz-extension://123456/sidebar.html')).toBe(false);

    const captureVisibleTab = vi.fn(async () => 'data:image/jpeg;base64,AAAA');
    const compressToBlob = vi.fn(async () => new Blob(['x'], { type: 'image/webp' }));
    const saveThumbnail = vi.fn(async () => {});

    const tracker = new TabPreviewTracker({
      captureVisibleTab,
      compressToBlob,
      saveThumbnail,
    });

    // Incognito tab finishes loading
    tracker.handleTabUpdated(
      101,
      { status: 'complete' },
      { id: 101, url: 'https://private.example.com', active: true, incognito: true, windowId: 2 },
    );
    expect(tracker.getDirtyTabIds().size).toBe(0);
    expect(await tracker.handleTabActivated({ tabId: 102, windowId: 2 })).toBe(false);

    // Internal URLs finish loading
    for (const [idx, internalUrl] of [
      'opera://startpage',
      'chrome://settings',
      'edge://newtab',
      'about:config',
      'chrome-extension://id/panel.html',
      'moz-extension://id/panel.html',
    ].entries()) {
      const tabId = 200 + idx;
      tracker.handleTabUpdated(
        tabId,
        { status: 'complete', url: internalUrl },
        { id: tabId, url: internalUrl, active: true, incognito: false, windowId: 1 },
      );
      expect(tracker.getDirtyTabIds().has(tabId)).toBe(false);
      await tracker.handleTabActivated({ tabId: 999, windowId: 1 });
    }

    expect(captureVisibleTab).not.toHaveBeenCalled();
    expect(saveThumbnail).not.toHaveBeenCalled();
  });

  it('cleans up dirtyTabIds when a tab is closed (onRemoved)', () => {
    const tracker = new TabPreviewTracker({
      captureVisibleTab: async () => null,
      compressToBlob: async () => null,
      saveThumbnail: async () => {},
    });

    tracker.handleTabUpdated(
      55,
      { status: 'complete' },
      { id: 55, url: 'https://example.org', active: true, incognito: false },
    );
    expect(tracker.getDirtyTabIds().has(55)).toBe(true);

    tracker.handleTabRemoved(55);
    expect(tracker.getDirtyTabIds().has(55)).toBe(false);
    expect(tracker.getActiveTab()).toBeNull();
  });
});
