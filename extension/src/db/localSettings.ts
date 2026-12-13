import { isExtensionRuntime } from '../browser/tabsAdapter';
import { generateUuidV7 } from '../core/uuidv7';

export interface LocalSettings {
  selectedThemeId: string;
  deviceId: string;
  onboardingCompleted: boolean;
}

const STORAGE_KEYS = {
  selectedThemeId: 'atoll.selectedThemeId',
  deviceId: 'atoll.deviceId',
  onboardingCompleted: 'atoll.onboardingCompleted',
} as const;

const DEFAULT_THEME_ID = 'clean_light';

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

export async function getLocalSettings(): Promise<LocalSettings> {
  const [selectedThemeId, deviceId, onboardingCompleted] = await Promise.all([
    getSelectedThemeId(),
    getOrCreateDeviceId(),
    getOnboardingCompleted(),
  ]);

  return {
    selectedThemeId,
    deviceId,
    onboardingCompleted,
  };
}
