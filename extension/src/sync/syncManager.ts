import type { PairingPayload, SyncRecord } from '../core/types';
import type { AtollDatabase } from '../db/atollDb';
import { createSyncAdapter, decodePairingUri, encodePairingUri } from './adapterFactory';
import { GistAdapter, type CreateVaultGistResult } from './adapters/gistAdapter';
import { LanSyncAdapter, type LanEndpointLabel } from './adapters/lanSyncAdapter';
import {
  createE2eeMeta,
  PBKDF2_ITERATIONS,
  unlockE2eeMeta,
  type E2eeMeta,
} from './cryptoVault';
import {
  DEFAULT_SYNC_SETTINGS,
  loadSyncSettings,
  saveSyncSettings,
  type ActiveCloudDriverId,
  type StoredSyncSettings,
} from './syncConfigStorage';
import { SyncEngine } from './syncEngine';
import type {
  ConnectionTestResult,
  SyncAdapter,
  SyncDriverId,
  SyncRunReport,
} from './types';

export type SyncManagerStatus = 'idle' | 'syncing' | 'synced' | 'locked' | 'error';

export interface SyncManagerState {
  activeDriver: SyncDriverId;
  status: SyncManagerStatus;
  lastSyncAt: number | null;
  lastError: string | null;
  lastReport: SyncRunReport | null;
  e2eeEnabled: boolean;
  e2eeUnlocked: boolean;
  realtimeConnected: boolean;
  lanOnline: boolean;
  lanEndpointLabel: LanEndpointLabel | null;
  isConfigured: boolean;
}

export interface SyncSettingsStoragePort {
  load: () => Promise<StoredSyncSettings>;
  save: (settings: StoredSyncSettings) => Promise<StoredSyncSettings>;
}

export type SyncAdapterFactoryFn = (
  driverId: ActiveCloudDriverId,
  config: Record<string, string>,
) => Promise<SyncAdapter>;

export interface SyncManagerOptions {
  storage?: SyncSettingsStoragePort;
  adapterFactory?: SyncAdapterFactoryFn;
  kdfIterations?: number;
  now?: () => number;
}

const DEFAULT_STORAGE_PORT: SyncSettingsStoragePort = {
  load: loadSyncSettings,
  save: saveSyncSettings,
};

function createInitialState(): SyncManagerState {
  return {
    activeDriver: 'none',
    status: 'idle',
    lastSyncAt: null,
    lastError: null,
    lastReport: null,
    e2eeEnabled: false,
    e2eeUnlocked: false,
    realtimeConnected: false,
    lanOnline: false,
    lanEndpointLabel: null,
    isConfigured: false,
  };
}

function toFriendlyError(err: unknown): string {
  if (err instanceof Error && err.message.trim().length > 0) {
    return err.message;
  }
  return 'Erro inesperado durante a sincronização.';
}

/**
 * Framework-agnostic synchronization orchestrator coordinating AtollDatabase,
 * StoredSyncSettings, SyncEngine, Web Crypto E2EE vault, and the active SyncAdapter.
 *
 * SECURITY: Master passphrases and derived CryptoKeys live STRICTLY in memory
 * and are NEVER written to chrome.storage.local, localStorage, or pairing URIs.
 */
export class SyncManager {
  private readonly db: AtollDatabase;
  private readonly storage: SyncSettingsStoragePort;
  private readonly adapterFactory: SyncAdapterFactoryFn;
  private readonly kdfIterations: number;
  private readonly now: () => number;

  private settings: StoredSyncSettings = {
    ...DEFAULT_SYNC_SETTINGS,
    driverConfigs: {},
  };
  private state: SyncManagerState = createInitialState();

  private cryptoKey: CryptoKey | null = null;
  private adapter: SyncAdapter | null = null;
  private engine: SyncEngine | null = null;
  private cachedLanAdapter: LanSyncAdapter | null = null;
  private realtimeUnsubscribe: (() => void) | null = null;
  private syncInFlight: Promise<SyncRunReport | null> | null = null;

  private readonly listeners = new Set<(state: SyncManagerState) => void>();

  constructor(db: AtollDatabase, options: SyncManagerOptions = {}) {
    this.db = db;
    this.storage = options.storage ?? DEFAULT_STORAGE_PORT;
    this.adapterFactory = options.adapterFactory ?? createSyncAdapter;
    this.kdfIterations = options.kdfIterations ?? PBKDF2_ITERATIONS;
    this.now = options.now ?? (() => Date.now());
  }

  getState(): SyncManagerState {
    return { ...this.state };
  }

  getSettings(): StoredSyncSettings {
    return {
      ...this.settings,
      driverConfigs: { ...this.settings.driverConfigs },
    };
  }

  subscribe(listener: (state: SyncManagerState) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(patch: Partial<SyncManagerState>): void {
    this.state = {
      ...this.state,
      ...patch,
    };
    const snapshot = this.getState();
    for (const listener of this.listeners) {
      listener(snapshot);
    }
  }

  private async rebuildLanAdapterCache(): Promise<void> {
    const lanConfig = this.settings.driverConfigs.lan;
    if (!lanConfig?.baseUrl) {
      this.cachedLanAdapter = null;
      return;
    }

    if (this.settings.activeDriver === 'lan' && this.adapter instanceof LanSyncAdapter) {
      this.cachedLanAdapter = this.adapter;
      return;
    }

    try {
      const lan = new LanSyncAdapter();
      await lan.configure(lanConfig);
      this.cachedLanAdapter = lan;
    } catch {
      this.cachedLanAdapter = null;
    }
  }

  private async rebuildActiveAdapter(): Promise<boolean> {
    this.stopRealtime();
    this.adapter = null;
    this.engine = null;

    const driver = this.settings.activeDriver;
    if (driver === 'none') {
      await this.rebuildLanAdapterCache();
      return false;
    }

    const config = this.settings.driverConfigs[driver];
    if (!config || Object.keys(config).length === 0) {
      await this.rebuildLanAdapterCache();
      return false;
    }

    try {
      const adapter = await this.adapterFactory(driver, config);
      this.adapter = adapter;
      this.engine = new SyncEngine(this.db, adapter, {
        cryptoKey: this.cryptoKey,
        onE2eeMetaRecord: async (meta: E2eeMeta) => {
          if (!this.settings.e2eeMeta) {
            this.settings = await this.storage.save({
              ...this.settings,
              e2eeMeta: meta,
            });
          }
        },
      });
      await this.rebuildLanAdapterCache();
      return true;
    } catch {
      await this.rebuildLanAdapterCache();
      return false;
    }
  }

  private computeIdleOrLockedStatus(): SyncManagerStatus {
    if (this.settings.e2eeEnabled && !this.cryptoKey) {
      return 'locked';
    }
    return 'idle';
  }

  async init(): Promise<SyncManagerState> {
    this.settings = await this.storage.load();
    const isConfigured = await this.rebuildActiveAdapter();

    let lastSyncAt: number | null = null;
    if (this.settings.activeDriver !== 'none') {
      try {
        const storedState = await this.db.syncState.get(this.settings.activeDriver);
        if (storedState && storedState.lastSyncedAt > 0) {
          lastSyncAt = storedState.lastSyncedAt;
        }
      } catch {
        // Ignore if IndexedDB not yet initialized
      }
    }

    this.emit({
      activeDriver: this.settings.activeDriver,
      status: this.computeIdleOrLockedStatus(),
      lastSyncAt,
      lastError: null,
      e2eeEnabled: this.settings.e2eeEnabled,
      e2eeUnlocked: this.settings.e2eeEnabled && this.cryptoKey !== null,
      realtimeConnected: false,
      lanOnline: false,
      lanEndpointLabel:
        this.adapter instanceof LanSyncAdapter ? this.adapter.activeEndpointLabel : null,
      isConfigured,
    });

    return this.getState();
  }

  async setActiveDriver(driverId: SyncDriverId): Promise<SyncManagerState> {
    this.settings = await this.storage.save({
      ...this.settings,
      activeDriver: driverId,
    });

    const isConfigured = await this.rebuildActiveAdapter();
    this.emit({
      activeDriver: driverId,
      status: this.computeIdleOrLockedStatus(),
      lastError: null,
      isConfigured,
      realtimeConnected: false,
      lanOnline: false,
      lanEndpointLabel:
        this.adapter instanceof LanSyncAdapter ? this.adapter.activeEndpointLabel : null,
    });

    return this.getState();
  }

  async saveDriverConfig(
    driverId: ActiveCloudDriverId,
    config: Record<string, string>,
    options: { activate?: boolean } = {},
  ): Promise<SyncManagerState> {
    const activate = options.activate !== false;
    const nextDriver = activate ? driverId : this.settings.activeDriver;

    this.settings = await this.storage.save({
      ...this.settings,
      activeDriver: nextDriver,
      driverConfigs: {
        ...this.settings.driverConfigs,
        [driverId]: { ...config },
      },
    });

    const isConfigured = await this.rebuildActiveAdapter();
    this.emit({
      activeDriver: this.settings.activeDriver,
      status: this.computeIdleOrLockedStatus(),
      lastError: null,
      isConfigured,
      realtimeConnected: false,
      lanOnline: false,
      lanEndpointLabel:
        this.adapter instanceof LanSyncAdapter ? this.adapter.activeEndpointLabel : null,
    });

    return this.getState();
  }

  async createGistVault(
    token: string,
    filename: string = 'atoll-vault.v2.json',
  ): Promise<CreateVaultGistResult> {
    const trimmedToken = token.trim();
    if (!trimmedToken) {
      throw new Error('Informe o Personal Access Token do GitHub (escopo gist).');
    }

    const gistAdapter = new GistAdapter();
    await gistAdapter.configure({
      token: trimmedToken,
      filename: filename.trim() || 'atoll-vault.v2.json',
    });
    const created = await gistAdapter.createVaultGist();

    await this.saveDriverConfig('gist', {
      token: trimmedToken,
      gistId: created.gistId,
      filename: filename.trim() || 'atoll-vault.v2.json',
    });

    return created;
  }

  async testCurrentConnection(): Promise<ConnectionTestResult> {
    if (!this.adapter) {
      return {
        ok: false,
        error: 'Nenhum provedor de sincronização configurado.',
      };
    }

    try {
      const result = await this.adapter.testConnection();
      const lanPatch: Partial<SyncManagerState> =
        this.adapter instanceof LanSyncAdapter
          ? {
              lanOnline: result.ok,
              lanEndpointLabel: this.adapter.activeEndpointLabel,
            }
          : {};

      if (!result.ok && result.error) {
        this.emit({ lastError: result.error, ...lanPatch });
      } else if (result.ok) {
        this.emit({ lastError: null, ...lanPatch });
      }
      return result;
    } catch (err) {
      const error = toFriendlyError(err);
      this.emit({
        lastError: error,
        ...(this.adapter instanceof LanSyncAdapter ? { lanOnline: false } : {}),
      });
      return { ok: false, error };
    }
  }

  async setupE2ee(passphrase: string): Promise<E2eeMeta> {
    const trimmed = passphrase.trim();
    if (trimmed.length < 4) {
      throw new Error('A senha mestra E2EE deve ter pelo menos 4 caracteres.');
    }

    const { meta, key } = await createE2eeMeta(
      trimmed,
      undefined,
      undefined,
      this.kdfIterations,
    );

    this.cryptoKey = key;
    this.engine?.setCryptoKey(key);

    this.settings = await this.storage.save({
      ...this.settings,
      e2eeEnabled: true,
      e2eeMeta: meta,
    });

    if (this.adapter?.saveE2eeMeta) {
      try {
        await this.adapter.saveE2eeMeta(meta, this.now());
      } catch {
        // Metadata remains saved locally and can be published once online
      }
    }

    this.emit({
      e2eeEnabled: true,
      e2eeUnlocked: true,
      status: 'idle',
      lastError: null,
    });

    return meta;
  }

  async unlockE2ee(passphrase: string): Promise<void> {
    let meta = this.settings.e2eeMeta;

    if (!meta && this.adapter?.fetchE2eeMeta) {
      try {
        const remoteMeta = await this.adapter.fetchE2eeMeta();
        if (remoteMeta) {
          meta = remoteMeta;
          this.settings = await this.storage.save({
            ...this.settings,
            e2eeEnabled: true,
            e2eeMeta: remoteMeta,
          });
        }
      } catch {
        // Handled below if meta is still null
      }
    }

    if (!meta) {
      throw new Error(
        'Metadados E2EE não encontrados localmente nem no provedor configurado.',
      );
    }

    const key = await unlockE2eeMeta(passphrase.trim(), meta);
    this.cryptoKey = key;
    this.engine?.setCryptoKey(key);

    this.emit({
      e2eeEnabled: true,
      e2eeUnlocked: true,
      status: 'idle',
      lastError: null,
    });
  }

  lockE2ee(): void {
    this.cryptoKey = null;
    this.engine?.setCryptoKey(null);
    this.stopRealtime();

    this.emit({
      e2eeUnlocked: false,
      status: this.settings.e2eeEnabled ? 'locked' : 'idle',
      realtimeConnected: false,
      lanOnline: false,
    });
  }

  async disableE2ee(): Promise<void> {
    this.stopRealtime();
    this.cryptoKey = null;
    this.engine?.setCryptoKey(null);

    this.settings = await this.storage.save({
      ...this.settings,
      e2eeEnabled: false,
      e2eeMeta: null,
    });

    this.emit({
      e2eeEnabled: false,
      e2eeUnlocked: false,
      status: 'idle',
      lastError: null,
      realtimeConnected: false,
      lanOnline: false,
    });
  }

  async syncNow(): Promise<SyncRunReport | null> {
    if (this.settings.activeDriver === 'none' || !this.adapter || !this.engine) {
      return null;
    }

    // STRICT E2EE GUARD: never push or pull encrypted payloads when vault is locked
    if (this.settings.e2eeEnabled && !this.cryptoKey) {
      this.emit({
        status: 'locked',
        e2eeUnlocked: false,
        lastError: 'Cofre E2EE bloqueado. Destrave com a senha mestra para sincronizar.',
      });
      return null;
    }

    if (this.syncInFlight) {
      return this.syncInFlight;
    }

    let runPromise: Promise<SyncRunReport | null> | null = null;
    runPromise = (async (): Promise<SyncRunReport | null> => {
      this.emit({
        status: 'syncing',
        lastError: null,
      });

      try {
        const nowMs = this.now();
        const report = await this.engine!.syncOnce(nowMs);
        const lanPatch: Partial<SyncManagerState> =
          this.adapter instanceof LanSyncAdapter
            ? {
                lanOnline: true,
                lanEndpointLabel: this.adapter.activeEndpointLabel,
              }
            : {};

        this.emit({
          status: 'synced',
          lastSyncAt: nowMs,
          lastReport: report,
          lastError: null,
          ...lanPatch,
        });
        return report;
      } catch (err) {
        const error = toFriendlyError(err);
        this.emit({
          status: 'error',
          lastError: error,
          ...(this.adapter instanceof LanSyncAdapter ? { lanOnline: false } : {}),
        });
        return null;
      } finally {
        if (this.syncInFlight === runPromise) {
          this.syncInFlight = null;
        }
      }
    })();

    this.syncInFlight = runPromise;
    return runPromise;
  }

  startRealtime(): boolean {
    if (!this.adapter?.subscribe || !this.engine) {
      return false;
    }
    if (this.settings.e2eeEnabled && !this.cryptoKey) {
      return false;
    }

    this.stopRealtime();

    const engineRef = this.engine;
    const handleRemoteRecords = (records: SyncRecord[]) => {
      if (this.settings.e2eeEnabled && !this.cryptoKey) {
        return;
      }
      void engineRef
        .applyRemoteRecords(records)
        .then((applied) => {
          if (applied.appliedCount > 0) {
            this.emit({
              status: 'synced',
              lastSyncAt: this.now(),
              lastError: null,
            });
          }
        })
        .catch((err) => {
          this.emit({
            status: 'error',
            lastError: toFriendlyError(err),
          });
        });
    };

    if (this.adapter instanceof LanSyncAdapter) {
      const lanAdapter = this.adapter;
      const unsubscribe = lanAdapter.subscribe(handleRemoteRecords, {
        onConnectionChange: (conn) => {
          if (conn.connected) {
            this.emit({
              realtimeConnected: true,
              lanOnline: true,
              lanEndpointLabel: conn.endpointLabel,
              lastError: null,
            });
            // Silent flush as soon as the phone server comes online / reconnects
            if (!this.settings.e2eeEnabled || this.cryptoKey) {
              void this.syncNow();
            }
          } else {
            this.emit({
              realtimeConnected: false,
              lanOnline: false,
              lanEndpointLabel: conn.endpointLabel,
            });
          }
        },
      });
      this.realtimeUnsubscribe = unsubscribe;
      return true;
    }

    const unsubscribe = this.adapter.subscribe(handleRemoteRecords);
    this.realtimeUnsubscribe = unsubscribe;
    this.emit({ realtimeConnected: true });
    return true;
  }

  /**
   * Forces a fresh LAN endpoint probe + WebSocket reconnect (when using LAN)
   * and immediately runs a sync cycle.
   */
  async reconnectAndSync(): Promise<SyncRunReport | null> {
    if (this.settings.activeDriver === 'lan' && this.adapter instanceof LanSyncAdapter) {
      await this.adapter.resolveActiveBaseUrl(true);
      this.startRealtime();
    }
    return this.syncNow();
  }

  stopRealtime(): void {
    if (this.realtimeUnsubscribe) {
      const fn = this.realtimeUnsubscribe;
      this.realtimeUnsubscribe = null;
      try {
        fn();
      } catch {
        // Ignore cleanup errors
      }
    }
    if (this.state.realtimeConnected || this.state.lanOnline) {
      this.emit({ realtimeConnected: false, lanOnline: false });
    }
  }

  getPairingUri(): string | null {
    if (this.settings.activeDriver === 'none' || !this.adapter) {
      return null;
    }
    try {
      const payload = this.adapter.exportPairingConfig();
      return encodePairingUri(payload);
    } catch {
      return null;
    }
  }

  async applyPairingUri(uri: string): Promise<PairingPayload> {
    const payload = decodePairingUri(uri);
    const existingDriverConfig = this.settings.driverConfigs[payload.driver] ?? {};
    const mergedConfig: Record<string, string> = {
      ...existingDriverConfig,
      ...payload.config,
    };

    this.settings = await this.storage.save({
      ...this.settings,
      activeDriver: payload.driver,
      driverConfigs: {
        ...this.settings.driverConfigs,
        [payload.driver]: mergedConfig,
      },
    });

    const isConfigured = await this.rebuildActiveAdapter();
    this.emit({
      activeDriver: payload.driver,
      status: this.computeIdleOrLockedStatus(),
      lastError: null,
      isConfigured,
      realtimeConnected: false,
      lanOnline: false,
      lanEndpointLabel:
        this.adapter instanceof LanSyncAdapter ? this.adapter.activeEndpointLabel : null,
    });

    return payload;
  }

  getActiveLanAdapter(): LanSyncAdapter | null {
    if (this.settings.activeDriver === 'lan' && this.adapter instanceof LanSyncAdapter) {
      return this.adapter;
    }
    return this.cachedLanAdapter;
  }

  dispose(): void {
    this.stopRealtime();
    this.listeners.clear();
  }
}
