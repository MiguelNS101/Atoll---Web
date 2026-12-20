import { describe, expect, it } from 'vitest';
import {
  createWebPreviewTabsAdapter,
  getExtensionBrowserApi,
  isExtensionRuntime,
} from '../tabsAdapter';
import {
  getOrCreateDeviceId,
  getSelectedThemeId,
  setSelectedThemeId,
} from '../../db/localSettings';

describe('Web Preview Runtime Fallback', () => {
  it('detects non-extension runtime and returns null browser API safely', () => {
    expect(isExtensionRuntime()).toBe(false);
    expect(getExtensionBrowserApi()).toBeNull();
  });

  it('provides Clean Start safe no-op Web Preview tabs adapter', async () => {
    const adapter = createWebPreviewTabsAdapter();

    expect(adapter.supportsTabGroups()).toBe(false);
    expect(await adapter.getCurrentWindowTabs()).toEqual([]);
    expect(await adapter.getCurrentWindowTabGroups()).toEqual([]);
    expect(await adapter.getActiveTab()).toBeNull();
    expect(await adapter.openTab('https://example.com')).toBeNull();
    expect(
      await adapter.openTabsAsGroup([{ url: 'https://example.com' }], {
        title: 'Test',
        colorToken: 'blue',
      }),
    ).toEqual({ openedTabIds: [], groupedNatively: false });

    await expect(adapter.focusTab(1)).resolves.toBeUndefined();
    await expect(adapter.closeTabsSafely([1, 2])).resolves.toBeUndefined();
  });

  it('persists localSettings safely without chrome.storage', async () => {
    await setSelectedThemeId('cyber_neon');
    expect(await getSelectedThemeId()).toBe('cyber_neon');
    const deviceId = await getOrCreateDeviceId();
    expect(deviceId.length).toBeGreaterThan(10);
  });
});
