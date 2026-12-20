import { isExtensionRuntime } from '../browser/tabsAdapter';
import {
  DEFAULT_EXTENSION_REPO,
  type ExtensionUpdateCheckResult,
} from '../core/releaseUpdater';
import { generateUuidV7 } from '../core/uuidv7';

export type IslandsViewMode = 'list' | 'grid';

export interface LocalSettings {
  selectedThemeId: string;
  deviceId: string;
  onboardingCompleted: boolean;
  islandsViewMode: IslandsViewMode;
  updateGithubRepo: string;
  lastUpdateCheckAt: number;
  ignoredUpdateVersion: string;
  cachedUpdateInfo: ExtensionUpdateCheckResult | null;
}

export interface UpdateLocalSettings {
  updateGithubRepo: string;
  lastUpdateCheckAt: number;
  ignoredUpdateVersion: string;
  cachedUpdateInfo: ExtensionUpdateCheckResult | null;
}

const STORAGE_KEYS = {
  selectedThemeId: 'atoll.selectedThemeId',
  deviceId: 'atoll.deviceId',
  onboardingCompleted: 'atoll.onboardingCompleted',
  islandsViewMode: 'atoll.islandsViewMode',
  updateGithubRepo: 'atoll.updateGithubRepo',
  lastUpdateCheckAt: 'atoll.lastUpdateCheckAt',
  ignoredUpdateVersion: 'atoll.ignoredUpdateVersion',
  cachedUpdateInfo: 'atoll.cachedUpdateInfo',
} as const;

const DEFAULT_THEME_ID = 'clean_light';
const DEFAULT_ISLANDS_VIEW_MODE: IslandsViewMode = 'list';

const memoryStore = new Map<string, unknown>();

interface ExtensionStorageArea {
  get: (keys: string | string[]) => Promise<Record<string, unknown>>;
  set: (items: Record<string, unknown>) => Promise<void>;
}

function getExtensionStorage(): ExtensionStorageArea | null {
  if (!isExtensionRuntime()) {
    return null;
  }

  const g = globalThis as unknown as {
    browser?: { storage?: { local?: ExtensionStorageArea } };
    chrome?: {
      storage?: {
        local?: {
          get: (
            keys: string | string[],
            cb?: (result: Record<string, unknown>) => void,
          ) => Promise<Record<string, unknown>> | void;
          set: (items: Record<string, unknown>, cb?: () => void) => Promise<void> | void;
        };
      };
    };
  };

  if (g.browser?.storage?.local) {
    return g.browser.storage.local;
  }

  const chromeLocal = g.chrome?.storage?.local;
  if (chromeLocal) {
    return {
      get: (keys) =>
        new Promise<Record<string, unknown>>((resolve) => {
          const maybePromise = chromeLocal.get(keys, (res) => resolve(res ?? {}));
          if (maybePromise && typeof (maybePromise as Promise<Record<string, unknown>>).then === 'function') {
            (maybePromise as Promise<Record<string, unknown>>).then((res) => resolve(res ?? {}));
          }
        }),
      set: (items) =>
        new Promise<void>((resolve) => {
          const maybePromise = chromeLocal.set(items, () => resolve());
          if (maybePromise && typeof (maybePromise as Promise<void>).then === 'function') {
            (maybePromise as Promise<void>).then(() => resolve());
          }
        }),
    };
  }

  return null;
}

async function readValue<T>(key: string): Promise<T | undefined> {
  const extStorage = getExtensionStorage();
  if (extStorage) {
    try {
      const result = await extStorage.get(key);
      return result[key] as T | undefined;
    } catch {
      // Fall through to localStorage / memory fallback
    }
  }

  try {
    if (typeof globalThis.localStorage !== 'undefined') {
      const raw = globalThis.localStorage.getItem(key);
      if (raw === null) return undefined;
      try {
        return JSON.parse(raw) as T;
      } catch {
        return raw as unknown as T;
      }
    }
  } catch {
    // Fall through to in-memory fallback when localStorage is blocked
  }

  return memoryStore.get(key) as T | undefined;
}

async function writeValue(key: string, value: unknown): Promise<void> {
  const extStorage = getExtensionStorage();
  if (extStorage) {
    try {
      await extStorage.set({ [key]: value });
      return;
    } catch {
      // Fall through to localStorage / memory fallback
    }
  }

  try {
    if (typeof globalThis.localStorage !== 'undefined') {
      globalThis.localStorage.setItem(key, JSON.stringify(value));
      return;
    }
  } catch {
    // Fall through to in-memory fallback when localStorage is blocked
  }

  memoryStore.set(key, value);
}

export async function getSelectedThemeId(): Promise<string> {
  const stored = await readValue<string>(STORAGE_KEYS.selectedThemeId);
  return typeof stored === 'string' && stored.length > 0 ? stored : DEFAULT_THEME_ID;
}

export async function setSelectedThemeId(themeId: string): Promise<void> {
  await writeValue(STORAGE_KEYS.selectedThemeId, themeId);
}

export async function getOrCreateDeviceId(): Promise<string> {
  const existing = await readValue<string>(STORAGE_KEYS.deviceId);
  if (typeof existing === 'string' && existing.length > 0) {
    return existing;
  }
  const generated = generateUuidV7();
  await writeValue(STORAGE_KEYS.deviceId, generated);
  return generated;
}

export async function getOnboardingCompleted(): Promise<boolean> {
  const stored = await readValue<boolean>(STORAGE_KEYS.onboardingCompleted);
  return Boolean(stored);
}

export async function setOnboardingCompleted(completed: boolean): Promise<void> {
  await writeValue(STORAGE_KEYS.onboardingCompleted, completed);
}

export async function getIslandsViewMode(): Promise<IslandsViewMode> {
  const stored = await readValue<string>(STORAGE_KEYS.islandsViewMode);
  return stored === 'grid' || stored === 'list' ? stored : DEFAULT_ISLANDS_VIEW_MODE;
}

export async function setIslandsViewMode(mode: IslandsViewMode): Promise<void> {
  await writeValue(STORAGE_KEYS.islandsViewMode, mode);
}

export async function getUpdateGithubRepo(): Promise<string> {
  const stored = await readValue<string>(STORAGE_KEYS.updateGithubRepo);
  return typeof stored === 'string' && stored.trim().length > 0
    ? stored.trim()
    : DEFAULT_EXTENSION_REPO;
}

export async function setUpdateGithubRepo(repoSlug: string): Promise<void> {
  const normalized = repoSlug.trim() || DEFAULT_EXTENSION_REPO;
  await writeValue(STORAGE_KEYS.updateGithubRepo, normalized);
}

export async function getLastUpdateCheckAt(): Promise<number> {
  const stored = await readValue<number>(STORAGE_KEYS.lastUpdateCheckAt);
  return typeof stored === 'number' && Number.isFinite(stored) && stored > 0 ? stored : 0;
}

export async function setLastUpdateCheckAt(timestampMs: number): Promise<void> {
  await writeValue(STORAGE_KEYS.lastUpdateCheckAt, Math.max(0, Math.floor(timestampMs)));
}

export async function getIgnoredUpdateVersion(): Promise<string> {
  const stored = await readValue<string>(STORAGE_KEYS.ignoredUpdateVersion);
  return typeof stored === 'string' ? stored.trim() : '';
}

export async function setIgnoredUpdateVersion(version: string): Promise<void> {
  await writeValue(STORAGE_KEYS.ignoredUpdateVersion, version.trim());
}

export async function getCachedUpdateInfo(): Promise<ExtensionUpdateCheckResult | null> {
  const stored = await readValue<ExtensionUpdateCheckResult | null>(STORAGE_KEYS.cachedUpdateInfo);
  if (
    stored &&
    typeof stored === 'object' &&
    typeof stored.status === 'string' &&
    typeof stored.currentVersion === 'string'
  ) {
    return stored;
  }
  return null;
}

export async function setCachedUpdateInfo(
  info: ExtensionUpdateCheckResult | null,
): Promise<void> {
  await writeValue(STORAGE_KEYS.cachedUpdateInfo, info);
}

export async function getUpdateLocalSettings(): Promise<UpdateLocalSettings> {
  const [updateGithubRepo, lastUpdateCheckAt, ignoredUpdateVersion, cachedUpdateInfo] =
    await Promise.all([
      getUpdateGithubRepo(),
      getLastUpdateCheckAt(),
      getIgnoredUpdateVersion(),
      getCachedUpdateInfo(),
    ]);

  return {
    updateGithubRepo,
    lastUpdateCheckAt,
    ignoredUpdateVersion,
    cachedUpdateInfo,
  };
}

export async function getLocalSettings(): Promise<LocalSettings> {
  const [selectedThemeId, deviceId, onboardingCompleted, islandsViewMode, updateSettings] =
    await Promise.all([
      getSelectedThemeId(),
      getOrCreateDeviceId(),
      getOnboardingCompleted(),
      getIslandsViewMode(),
      getUpdateLocalSettings(),
    ]);

  return {
    selectedThemeId,
    deviceId,
    onboardingCompleted,
    islandsViewMode,
    ...updateSettings,
  };
}
