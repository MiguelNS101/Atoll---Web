import { useLiveQuery } from 'dexie-react-hooks';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type { PairingPayload } from '../core/types';
import { atollDb } from '../db/atollDb';
import type { CreateVaultGistResult } from './adapters/gistAdapter';
import type { LanSyncAdapter } from './adapters/lanSyncAdapter';
import type { E2eeMeta } from './cryptoVault';
import type { ActiveCloudDriverId, StoredSyncSettings } from './syncConfigStorage';
import { SyncManager, type SyncManagerState } from './syncManager';
import type { ConnectionTestResult, SyncDriverId, SyncRunReport } from './types';

interface SyncContextValue {
  state: SyncManagerState;
  settings: StoredSyncSettings;
  outboxCount: number;
  manager: SyncManager;
  setActiveDriver: (driverId: SyncDriverId) => Promise<SyncManagerState>;
  saveDriverConfig: (
    driverId: ActiveCloudDriverId,
    config: Record<string, string>,
    options?: { activate?: boolean },
  ) => Promise<SyncManagerState>;
  createGistVault: (token: string, filename?: string) => Promise<CreateVaultGistResult>;
  testCurrentConnection: () => Promise<ConnectionTestResult>;
  syncNow: () => Promise<SyncRunReport | null>;
  reconnectAndSync: () => Promise<SyncRunReport | null>;
  setupE2ee: (passphrase: string) => Promise<E2eeMeta>;
  unlockE2ee: (passphrase: string) => Promise<void>;
  lockE2ee: () => void;
  disableE2ee: () => Promise<void>;
  getPairingUri: () => string | null;
  applyPairingUri: (uri: string) => Promise<PairingPayload>;
  getActiveLanAdapter: () => LanSyncAdapter | null;
}

const AUTO_SYNC_DEBOUNCE_MS = 2_500;

const SyncContext = createContext<SyncContextValue | null>(null);

export function SyncProvider({ children }: { children: ReactNode }) {
  const managerRef = useRef<SyncManager | null>(null);
  if (!managerRef.current) {
    managerRef.current = new SyncManager(atollDb);
  }
  const manager = managerRef.current;

  const [state, setState] = useState<SyncManagerState>(() => manager.getState());
  const [settings, setSettings] = useState<StoredSyncSettings>(() => manager.getSettings());

  const outboxCount = useLiveQuery(
    () => atollDb.syncOutbox.count(),
    [],
    0,
  );

  useEffect(() => {
    let active = true;

    const unsubscribe = manager.subscribe((nextState) => {
      if (!active) return;
      setState(nextState);
      setSettings(manager.getSettings());
    });

    void manager.init().then((initialized) => {
      if (!active) return;
      setState(initialized);
      setSettings(manager.getSettings());
      if (initialized.isConfigured && (!initialized.e2eeEnabled || initialized.e2eeUnlocked)) {
        manager.startRealtime();
      }
    });

    return () => {
      active = false;
      unsubscribe();
      manager.stopRealtime();
    };
  }, [manager]);

  // Debounced auto-sync (2500ms) whenever syncOutbox has pending mutations and vault is ready
  useEffect(() => {
    const canAutoSync =
      outboxCount > 0 &&
      state.activeDriver !== 'none' &&
      state.isConfigured &&
      (!state.e2eeEnabled || state.e2eeUnlocked) &&
      state.status !== 'syncing' &&
      state.status !== 'locked';

    if (!canAutoSync) {
      return;
    }

    const timer = window.setTimeout(() => {
      void manager.syncNow();
    }, AUTO_SYNC_DEBOUNCE_MS);

    return () => {
      window.clearTimeout(timer);
    };
  }, [
    manager,
    outboxCount,
    state.activeDriver,
    state.isConfigured,
    state.e2eeEnabled,
    state.e2eeUnlocked,
    state.status,
  ]);

  const setActiveDriver = useCallback(
    async (driverId: SyncDriverId) => {
      const next = await manager.setActiveDriver(driverId);
      if (next.isConfigured && (!next.e2eeEnabled || next.e2eeUnlocked)) {
        manager.startRealtime();
      }
      return next;
    },
    [manager],
  );

  const saveDriverConfig = useCallback(
    async (
      driverId: ActiveCloudDriverId,
      config: Record<string, string>,
      options?: { activate?: boolean },
    ) => {
      const next = await manager.saveDriverConfig(driverId, config, options);
      if (next.isConfigured && (!next.e2eeEnabled || next.e2eeUnlocked)) {
        manager.startRealtime();
      }
      return next;
    },
    [manager],
  );

  const createGistVault = useCallback(
    (token: string, filename?: string) => manager.createGistVault(token, filename),
    [manager],
  );

  const testCurrentConnection = useCallback(
    () => manager.testCurrentConnection(),
    [manager],
  );

  const syncNow = useCallback(() => manager.syncNow(), [manager]);

  const reconnectAndSync = useCallback(() => manager.reconnectAndSync(), [manager]);

  const setupE2ee = useCallback(
    async (passphrase: string) => {
      const meta = await manager.setupE2ee(passphrase);
      manager.startRealtime();
      return meta;
    },
    [manager],
  );

  const unlockE2ee = useCallback(
    async (passphrase: string) => {
      await manager.unlockE2ee(passphrase);
      manager.startRealtime();
    },
    [manager],
  );

  const lockE2ee = useCallback(() => manager.lockE2ee(), [manager]);

  const disableE2ee = useCallback(() => manager.disableE2ee(), [manager]);

  const getPairingUri = useCallback(() => manager.getPairingUri(), [manager]);

  const applyPairingUri = useCallback(
    async (uri: string) => {
      const payload = await manager.applyPairingUri(uri);
      const next = manager.getState();
      if (next.isConfigured && (!next.e2eeEnabled || next.e2eeUnlocked)) {
        manager.startRealtime();
      }
      return payload;
    },
    [manager],
  );

  const getActiveLanAdapter = useCallback(() => manager.getActiveLanAdapter(), [manager]);

  const value = useMemo<SyncContextValue>(
    () => ({
      state,
      settings,
      outboxCount,
      manager,
      setActiveDriver,
      saveDriverConfig,
      createGistVault,
      testCurrentConnection,
      syncNow,
      reconnectAndSync,
      setupE2ee,
      unlockE2ee,
      lockE2ee,
      disableE2ee,
      getPairingUri,
      applyPairingUri,
      getActiveLanAdapter,
    }),
    [
      state,
      settings,
      outboxCount,
      manager,
      setActiveDriver,
      saveDriverConfig,
      createGistVault,
      testCurrentConnection,
      syncNow,
      reconnectAndSync,
      setupE2ee,
      unlockE2ee,
      lockE2ee,
      disableE2ee,
      getPairingUri,
      applyPairingUri,
      getActiveLanAdapter,
    ],
  );

  return <SyncContext.Provider value={value}>{children}</SyncContext.Provider>;
}

export function useSync(): SyncContextValue {
  const ctx = useContext(SyncContext);
  if (!ctx) {
    throw new Error('useSync deve ser usado dentro de <SyncProvider>.');
  }
  return ctx;
}
