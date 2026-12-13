import { isExtensionRuntime } from '../browser/tabsAdapter';
import type { E2eeMeta } from './cryptoVault';
import type { SyncDriverId } from './types';

export type ActiveCloudDriverId = Exclude<SyncDriverId, 'none'>;

export interface StoredSyncSettings {
  activeDriver: SyncDriverId;
  driverConfigs: Partial<Record<ActiveCloudDriverId, Record<string, string>>>;
  e2eeEnabled: boolean;
  e2eeMeta: E2eeMeta | null;
}

export const SYNC_SETTINGS_STORAGE_KEY = 'atoll.syncSettings.v2';

export const DEFAULT_SYNC_SETTINGS: StoredSyncSettings = {
  activeDriver: 'none',
  driverConfigs: {},
  e2eeEnabled: false,
  e2eeMeta: null,
};

const VALID_DRIVERS: ReadonlySet<string> = new Set<SyncDriverId>([
  'none',
  'lan',
  'supabase',
  'firebase',
  'gist',
]);

const VALID_ACTIVE_DRIVERS: ReadonlySet<string> = new Set<ActiveCloudDriverId>([
  'lan',
  'supabase',
  'firebase',
  'gist',
]);

/**
 * Keys that represent E2EE master secrets and must NEVER be persisted to disk
 * (chrome.storage.local or localStorage). Master passphrases live strictly in memory.
 */
const FORBIDDEN_PERSISTED_E2EE_KEY_PATTERN =
  /^(passphrase|e2ee.*|master.*key|encryption.*key)$/i;

const memoryStore = new Map<string, unknown>();

interface ExtensionStorageArea {
  get: (keys: string | string[]) => Promise<Record<string, unknown>>;
  set: (items: Record<string, unknown>) => Promise<void>;
  remove: (keys: string | string[]) => Promise<void>;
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
          remove: (keys: string | string[], cb?: () => void) => Promise<void> | void;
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
      remove: (keys) =>
        new Promise<void>((resolve) => {
          const maybePromise = chromeLocal.remove(keys, () => resolve());
          if (maybePromise && typeof (maybePromise as Promise<void>).then === 'function') {
            (maybePromise as Promise<void>).then(() => resolve());
          }
        }),
    };
  }

  return null;
}

function sanitizeDriverConfig(config: Record<string, string>): Record<string, string> {
  const clean: Record<string, string> = {};
  for (const [key, value] of Object.entries(config)) {
    if (FORBIDDEN_PERSISTED_E2EE_KEY_PATTERN.test(key)) {
      continue;
    }
    if (typeof value === 'string') {
      clean[key] = value;
    }
  }
  return clean;
}

function normalizeStoredSyncSettings(raw: unknown): StoredSyncSettings {
  if (!raw || typeof raw !== 'object') {
    return {
      ...DEFAULT_SYNC_SETTINGS,
      driverConfigs: {},
    };
  }

  const candidate = raw as Partial<StoredSyncSettings>;
  const activeDriver: SyncDriverId =
    typeof candidate.activeDriver === 'string' && VALID_DRIVERS.has(candidate.activeDriver)
      ? (candidate.activeDriver as SyncDriverId)
      : 'none';

  const driverConfigs: Partial<Record<ActiveCloudDriverId, Record<string, string>>> = {};
  if (candidate.driverConfigs && typeof candidate.driverConfigs === 'object') {
    for (const [driverKey, cfg] of Object.entries(candidate.driverConfigs)) {
      if (VALID_ACTIVE_DRIVERS.has(driverKey) && cfg && typeof cfg === 'object') {
        driverConfigs[driverKey as ActiveCloudDriverId] = sanitizeDriverConfig(
          cfg as Record<string, string>,
        );
      }
    }
  }

  const e2eeMeta =
    candidate.e2eeMeta &&
    typeof candidate.e2eeMeta === 'object' &&
    candidate.e2eeMeta.v === 1 &&
    candidate.e2eeMeta.kdf === 'PBKDF2-SHA256'
      ? candidate.e2eeMeta
      : null;

  return {
    activeDriver,
    driverConfigs,
    e2eeEnabled: Boolean(candidate.e2eeEnabled),
    e2eeMeta,
  };
}

async function readRawSettings(): Promise<unknown> {
  const extStorage = getExtensionStorage();
  if (extStorage) {
    try {
      const result = await extStorage.get(SYNC_SETTINGS_STORAGE_KEY);
      return result[SYNC_SETTINGS_STORAGE_KEY];
    } catch {
      // Fall through to localStorage / memory fallback
    }
  }

  try {
    if (typeof globalThis.localStorage !== 'undefined') {
      const raw = globalThis.localStorage.getItem(SYNC_SETTINGS_STORAGE_KEY);
      if (raw === null) return undefined;
      return JSON.parse(raw);
    }
  } catch {
    // Fall through to memory store
  }

  return memoryStore.get(SYNC_SETTINGS_STORAGE_KEY);
}

async function writeRawSettings(settings: StoredSyncSettings): Promise<void> {
  const extStorage = getExtensionStorage();
  if (extStorage) {
    try {
      await extStorage.set({ [SYNC_SETTINGS_STORAGE_KEY]: settings });
      return;
    } catch {
      // Fall through to localStorage / memory fallback
    }
  }

  try {
    if (typeof globalThis.localStorage !== 'undefined') {
      globalThis.localStorage.setItem(SYNC_SETTINGS_STORAGE_KEY, JSON.stringify(settings));
      return;
    }
  } catch {
    // Fall through to memory store
  }

  memoryStore.set(SYNC_SETTINGS_STORAGE_KEY, settings);
}

/**
 * Loads persisted sync settings from chrome.storage.local (or localStorage in Web Preview).
 */
export async function loadSyncSettings(): Promise<StoredSyncSettings> {
  const raw = await readRawSettings();
  return normalizeStoredSyncSettings(raw);
}

/**
 * Saves sanitized sync settings. Automatically strips any E2EE passphrase/master-key fields
 * so master encryption secrets are NEVER persisted to storage.
 */
export async function saveSyncSettings(
  settings: StoredSyncSettings,
): Promise<StoredSyncSettings> {
  const sanitized = normalizeStoredSyncSettings(settings);
  await writeRawSettings(sanitized);
  return sanitized;
}

export async function updateSyncSettings(
  patch: Partial<StoredSyncSettings>,
): Promise<StoredSyncSettings> {
  const current = await loadSyncSettings();
  const next: StoredSyncSettings = {
    activeDriver: patch.activeDriver ?? current.activeDriver,
    driverConfigs: patch.driverConfigs
      ? { ...current.driverConfigs, ...patch.driverConfigs }
      : current.driverConfigs,
    e2eeEnabled: patch.e2eeEnabled !== undefined ? patch.e2eeEnabled : current.e2eeEnabled,
    e2eeMeta: patch.e2eeMeta !== undefined ? patch.e2eeMeta : current.e2eeMeta,
  };
  return saveSyncSettings(next);
}

export async function saveDriverConfig(
  driverId: ActiveCloudDriverId,
  config: Record<string, string>,
): Promise<StoredSyncSettings> {
  const current = await loadSyncSettings();
  return saveSyncSettings({
    ...current,
    driverConfigs: {
      ...current.driverConfigs,
      [driverId]: sanitizeDriverConfig(config),
    },
  });
}

export async function clearSyncSettings(): Promise<void> {
  const extStorage = getExtensionStorage();
  if (extStorage) {
    try {
      await extStorage.remove(SYNC_SETTINGS_STORAGE_KEY);
    } catch {
      // Continue clearing fallbacks
    }
  }
  try {
    if (typeof globalThis.localStorage !== 'undefined') {
      globalThis.localStorage.removeItem(SYNC_SETTINGS_STORAGE_KEY);
    }
  } catch {
    // Ignore
  }
  memoryStore.delete(SYNC_SETTINGS_STORAGE_KEY);
}
