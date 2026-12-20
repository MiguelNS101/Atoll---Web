import { describe, expect, it } from 'vitest';
import {
  getUpdateLocalSettings,
  setCachedUpdateInfo,
  setIgnoredUpdateVersion,
  setLastUpdateCheckAt,
  setUpdateGithubRepo,
} from '../../db/localSettings';
import {
  canReloadExtension,
  checkExtensionUpdate,
  DEFAULT_EXTENSION_REPO,
  detectBrowserTarget,
  detectInstalledExtensionVersion,
  isPlaceholderGithubRepo,
  reloadExtensionSafely,
} from '../releaseUpdater';
import { isRemoteVersionNewer, parseSemVer } from '../semver';

describe('SemVer & GitHub Releases Extension Updater', () => {
  it('1. compares SemVer tags accurately (1.2.10 > 1.2.2, v1.0.0 == 1.0.0, v2.0.0 > 1.9.9)', () => {
    expect(parseSemVer('v1.2.10')).toEqual({ major: 1, minor: 2, patch: 10 });
    expect(parseSemVer('0.0.0-preview')).toEqual({ major: 0, minor: 0, patch: 0 });
    expect(parseSemVer('not-a-version')).toBeNull();

    expect(isRemoteVersionNewer('1.2.2', '1.2.10')).toBe(true);
    expect(isRemoteVersionNewer('1.2.2', 'v1.2.10')).toBe(true);
    expect(isRemoteVersionNewer('1.0.0', 'v1.0.0')).toBe(false);
    expect(isRemoteVersionNewer('v1.0.0', '1.0.0')).toBe(false);
    expect(isRemoteVersionNewer('1.9.9', 'v2.0.0')).toBe(true);
    expect(isRemoteVersionNewer('2.0.0', 'v1.9.9')).toBe(false);
    expect(isRemoteVersionNewer('0.0.0-preview', 'v0.1.0')).toBe(true);
  });

  it('2. selects the matching Chromium vs Firefox .zip asset automatically and detects up-to-date vs update-available', async () => {
    const mockReleasePayload = {
      tag_name: 'v1.4.2',
      html_url: 'https://github.com/acme/atoll-extension/releases/tag/v1.4.2',
      body: '- Melhorias no Sync LAN\n- Previews WebP ultra leves',
      assets: [
        {
          name: 'checksums.txt',
          browser_download_url: 'https://example.com/checksums.txt',
        },
        {
          name: 'Atoll-firefox-1.4.2.zip',
          browser_download_url: 'https://example.com/Atoll-firefox-1.4.2.zip',
        },
        {
          name: 'Atoll-chromium-1.4.2.zip',
          browser_download_url: 'https://example.com/Atoll-chromium-1.4.2.zip',
        },
      ],
    };

    const mockFetch: typeof fetch = async () =>
      new Response(JSON.stringify(mockReleasePayload), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });

    // Chromium update available
    const chromiumResult = await checkExtensionUpdate(
      'acme/atoll-extension',
      '1.2.9',
      'chromium',
      { fetchImpl: mockFetch, nowMs: 1_700_000_000_000 },
    );
    expect(chromiumResult).toEqual({
      status: 'update-available',
      currentVersion: '1.2.9',
      latestVersion: '1.4.2',
      releaseNotes: '- Melhorias no Sync LAN\n- Previews WebP ultra leves',
      downloadUrl: 'https://example.com/Atoll-chromium-1.4.2.zip',
      releasePageUrl: 'https://github.com/acme/atoll-extension/releases/tag/v1.4.2',
      checkedAt: 1_700_000_000_000,
    });

    // Firefox update available -> picks Atoll-firefox-*.zip
    const firefoxResult = await checkExtensionUpdate(
      'acme/atoll-extension',
      '1.2.9',
      'firefox',
      { fetchImpl: mockFetch, nowMs: 1_700_000_000_001 },
    );
    expect(firefoxResult.status).toBe('update-available');
    expect(firefoxResult.downloadUrl).toBe('https://example.com/Atoll-firefox-1.4.2.zip');

    // Already on 1.4.2 -> up-to-date
    const upToDateResult = await checkExtensionUpdate(
      'acme/atoll-extension',
      '1.4.2',
      'chromium',
      { fetchImpl: mockFetch, nowMs: 1_700_000_000_002 },
    );
    expect(upToDateResult.status).toBe('up-to-date');
    expect(upToDateResult.latestVersion).toBe('1.4.2');

    // Fallback to first .zip when browser-specific naming isn't present
    const fallbackFetch: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          tag_name: 'v2.0.0',
          html_url: 'https://github.com/acme/atoll-extension/releases/tag/v2.0.0',
          assets: [
            {
              name: 'atoll-generic-bundle.zip',
              browser_download_url: 'https://example.com/atoll-generic-bundle.zip',
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );

    const fallbackResult = await checkExtensionUpdate(
      'acme/atoll-extension',
      '1.4.2',
      'firefox',
      { fetchImpl: fallbackFetch },
    );
    expect(fallbackResult.status).toBe('update-available');
    expect(fallbackResult.downloadUrl).toBe('https://example.com/atoll-generic-bundle.zip');
  });

  it('3. handles HTTP 404 and network errors cleanly without throwing', async () => {
    const fetch404: typeof fetch = async () =>
      new Response(JSON.stringify({ message: 'Not Found' }), { status: 404 });

    const notFoundResult = await checkExtensionUpdate(
      'acme/missing-repo',
      '0.1.0',
      'chromium',
      { fetchImpl: fetch404, nowMs: 1234 },
    );
    expect(notFoundResult.status).toBe('error');
    expect(notFoundResult.error).toContain('404');
    expect(notFoundResult.currentVersion).toBe('0.1.0');

    const fetchNetworkFailure: typeof fetch = async () => {
      throw new Error('Failed to fetch');
    };

    const offlineResult = await checkExtensionUpdate(
      'acme/atoll-extension',
      '0.1.0',
      'chromium',
      { fetchImpl: fetchNetworkFailure, nowMs: 5678 },
    );
    expect(offlineResult.status).toBe('error');
    expect(offlineResult.error).toContain('Failed to fetch');
  });

  it('4. provides safe Web Preview fallbacks and persists update settings cleanly', async () => {
    expect(detectInstalledExtensionVersion()).toBe('0.0.0-preview');
    expect(canReloadExtension()).toBe(false);
    expect(reloadExtensionSafely()).toBe(false);
    expect(detectBrowserTarget('Mozilla/5.0 (Windows NT 10.0; rv:128.0) Gecko/20100101 Firefox/128.0')).toBe('firefox');
    expect(detectBrowserTarget('Mozilla/5.0 Chrome/130.0.0.0 Safari/537.36 OPR/114.0.0.0')).toBe('chromium');
    expect(isPlaceholderGithubRepo(DEFAULT_EXTENSION_REPO)).toBe(true);
    expect(isPlaceholderGithubRepo('acme/atoll-extension')).toBe(false);

    await setUpdateGithubRepo('acme/atoll-extension');
    await setLastUpdateCheckAt(1_700_000_000_000);
    await setIgnoredUpdateVersion('1.4.2');
    await setCachedUpdateInfo({
      status: 'update-available',
      currentVersion: '0.1.0',
      latestVersion: '1.4.2',
      downloadUrl: 'https://example.com/Atoll-chromium-1.4.2.zip',
      checkedAt: 1_700_000_000_000,
    });

    const loaded = await getUpdateLocalSettings();
    expect(loaded.updateGithubRepo).toBe('acme/atoll-extension');
    expect(loaded.lastUpdateCheckAt).toBe(1_700_000_000_000);
    expect(loaded.ignoredUpdateVersion).toBe('1.4.2');
    expect(loaded.cachedUpdateInfo?.latestVersion).toBe('1.4.2');
  });
});
