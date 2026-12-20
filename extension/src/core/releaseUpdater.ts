import { isExtensionRuntime } from '../browser/tabsAdapter';
import { isRemoteVersionNewer, stripLeadingV } from './semver';

export const DEFAULT_EXTENSION_REPO = 'SEU_USUARIO/atoll-extension';
export const UPDATE_CHECK_INTERVAL_MS = 12 * 60 * 60 * 1000;

export type BrowserTarget = 'chromium' | 'firefox';

export type ExtensionUpdateStatus = 'up-to-date' | 'update-available' | 'error';

export interface ExtensionUpdateCheckResult {
  status: ExtensionUpdateStatus;
  currentVersion: string;
  latestVersion?: string;
  releaseNotes?: string;
  downloadUrl?: string;
  releasePageUrl?: string;
  checkedAt?: number;
  error?: string;
}

interface GitHubReleaseAsset {
  name?: string;
  browser_download_url?: string;
}

interface GitHubLatestReleasePayload {
  tag_name?: string;
  name?: string;
  body?: string;
  html_url?: string;
  assets?: GitHubReleaseAsset[];
}

export interface CheckExtensionUpdateOptions {
  fetchImpl?: typeof fetch;
  nowMs?: number;
}

const GITHUB_REPO_SLUG_REGEX = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

/**
 * Normalizes a repository input such as "user/repo" or "https://github.com/user/repo".
 */
export function normalizeGithubRepoSlug(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  const withoutOrigin = trimmed
    .replace(/^https?:\/\/(?:www\.)?github\.com\//i, '')
    .replace(/\.git$/i, '')
    .replace(/^\/+|\/+$/g, '');
  return withoutOrigin;
}

export function isValidGithubRepoSlug(raw: string): boolean {
  const normalized = normalizeGithubRepoSlug(raw);
  return GITHUB_REPO_SLUG_REGEX.test(normalized);
}

export function isPlaceholderGithubRepo(raw: string): boolean {
  const normalized = normalizeGithubRepoSlug(raw);
  if (!normalized || !GITHUB_REPO_SLUG_REGEX.test(normalized)) {
    return true;
  }
  return normalized.toUpperCase().includes('SEU_USUARIO');
}

/**
 * Detects the installed extension version via WebExtension manifest API,
 * safely returning `'0.0.0-preview'` in Web Preview or Node environments.
 */
export function detectInstalledExtensionVersion(): string {
  try {
    const g = globalThis as unknown as {
      browser?: { runtime?: { getManifest?: () => { version?: string } } };
      chrome?: { runtime?: { getManifest?: () => { version?: string } } };
    };
    const manifest =
      g.browser?.runtime?.getManifest?.() ?? g.chrome?.runtime?.getManifest?.();
    if (manifest && typeof manifest.version === 'string' && manifest.version.trim().length > 0) {
      return manifest.version.trim();
    }
  } catch {
    // Ignore in preview / non-extension runtimes
  }
  return '0.0.0-preview';
}

/**
 * Detects whether the extension is running on Firefox or a Chromium-based browser
 * (Chrome, Opera, Opera GX, Edge, Brave, Vivaldi).
 */
export function detectBrowserTarget(userAgent?: string): BrowserTarget {
  const ua = (
    userAgent ??
    (typeof navigator !== 'undefined' && typeof navigator.userAgent === 'string'
      ? navigator.userAgent
      : '')
  ).toLowerCase();
  return ua.includes('firefox') ? 'firefox' : 'chromium';
}

/**
 * Returns true if `runtime.reload()` is available (installed WebExtension runtime).
 */
export function canReloadExtension(): boolean {
  if (!isExtensionRuntime()) {
    return false;
  }
  const g = globalThis as unknown as {
    browser?: { runtime?: { reload?: () => void } };
    chrome?: { runtime?: { reload?: () => void } };
  };
  return (
    typeof g.browser?.runtime?.reload === 'function' ||
    typeof g.chrome?.runtime?.reload === 'function'
  );
}

/**
 * Safely invokes `chrome.runtime.reload()` / `browser.runtime.reload()` in extension runtime.
 * Returns false (no-op) in Web Preview.
 */
export function reloadExtensionSafely(): boolean {
  if (!canReloadExtension()) {
    return false;
  }
  try {
    const g = globalThis as unknown as {
      browser?: { runtime?: { reload?: () => void } };
      chrome?: { runtime?: { reload?: () => void } };
    };
    if (typeof g.browser?.runtime?.reload === 'function') {
      g.browser.runtime.reload();
      return true;
    }
    if (typeof g.chrome?.runtime?.reload === 'function') {
      g.chrome.runtime.reload();
      return true;
    }
  } catch {
    // Ignore reload errors
  }
  return false;
}

function selectReleaseZipAsset(
  assets: GitHubReleaseAsset[] | undefined,
  browserTarget: BrowserTarget,
): GitHubReleaseAsset | null {
  if (!Array.isArray(assets) || assets.length === 0) {
    return null;
  }

  const targetPrefix = `atoll-${browserTarget}-`;
  const exactMatch = assets.find((asset) => {
    const name = (asset.name ?? '').trim().toLowerCase();
    return (
      name.startsWith(targetPrefix) &&
      name.endsWith('.zip') &&
      typeof asset.browser_download_url === 'string' &&
      asset.browser_download_url.length > 0
    );
  });
  if (exactMatch) {
    return exactMatch;
  }

  // Fallback to the first .zip asset available
  const firstZip = assets.find((asset) => {
    const name = (asset.name ?? '').trim().toLowerCase();
    return (
      name.endsWith('.zip') &&
      typeof asset.browser_download_url === 'string' &&
      asset.browser_download_url.length > 0
    );
  });

  return firstZip ?? null;
}

/**
 * Queries GitHub Releases (`/releases/latest`) for the configured repository,
 * selects the matching `Atoll-${browserTarget}-*.zip` asset (fallback: first `.zip`),
 * and compares versions with SemVer parity.
 */
export async function checkExtensionUpdate(
  repoSlug: string,
  currentVersion: string = detectInstalledExtensionVersion(),
  browserTarget: BrowserTarget = detectBrowserTarget(),
  options: CheckExtensionUpdateOptions = {},
): Promise<ExtensionUpdateCheckResult> {
  const checkedAt = options.nowMs ?? Date.now();
  const fetchImpl =
    options.fetchImpl ?? ((input: RequestInfo | URL, init?: RequestInit) => globalThis.fetch(input, init));

  const normalizedSlug = normalizeGithubRepoSlug(repoSlug);
  if (!GITHUB_REPO_SLUG_REGEX.test(normalizedSlug)) {
    return {
      status: 'error',
      currentVersion,
      checkedAt,
      error: 'Repositório GitHub inválido. Use o formato "usuario/repositorio".',
    };
  }

  const endpoint = `https://api.github.com/repos/${normalizedSlug}/releases/latest`;

  let response: Response;
  try {
    response = await fetchImpl(endpoint, {
      method: 'GET',
      headers: {
        Accept: 'application/vnd.github+json',
      },
    });
  } catch (err) {
    return {
      status: 'error',
      currentVersion,
      checkedAt,
      error:
        err instanceof Error && err.message.trim().length > 0
          ? `Falha de rede ao consultar GitHub Releases: ${err.message}`
          : 'Falha de rede ao consultar GitHub Releases.',
    };
  }

  if (response.status === 404) {
    return {
      status: 'error',
      currentVersion,
      checkedAt,
      error: `Nenhuma release encontrada em "${normalizedSlug}" (HTTP 404).`,
    };
  }

  if (!response.ok) {
    return {
      status: 'error',
      currentVersion,
      checkedAt,
      error: `GitHub API retornou HTTP ${response.status}.`,
    };
  }

  let payload: GitHubLatestReleasePayload;
  try {
    payload = (await response.json()) as GitHubLatestReleasePayload;
  } catch {
    return {
      status: 'error',
      currentVersion,
      checkedAt,
      error: 'Resposta inválida da API de Releases do GitHub.',
    };
  }

  const rawTag = (payload.tag_name ?? '').trim();
  if (!rawTag) {
    return {
      status: 'error',
      currentVersion,
      checkedAt,
      error: 'A última release não contém tag de versão (tag_name).',
    };
  }

  const latestVersion = stripLeadingV(rawTag);
  const selectedAsset = selectReleaseZipAsset(payload.assets, browserTarget);
  const releasePageUrl =
    typeof payload.html_url === 'string' && payload.html_url.trim().length > 0
      ? payload.html_url.trim()
      : `https://github.com/${normalizedSlug}/releases/latest`;
  const downloadUrl = selectedAsset?.browser_download_url ?? releasePageUrl;
  const releaseNotes = typeof payload.body === 'string' ? payload.body.trim() : '';

  const newer = isRemoteVersionNewer(currentVersion, rawTag);

  return {
    status: newer ? 'update-available' : 'up-to-date',
    currentVersion,
    latestVersion,
    releaseNotes,
    downloadUrl,
    releasePageUrl,
    checkedAt,
  };
}
