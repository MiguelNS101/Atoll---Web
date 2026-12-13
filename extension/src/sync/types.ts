import type { PairingPayload, SyncRecord } from '../core/types';
import type { E2eeMeta } from './cryptoVault';

export const E2EE_META_RECORD_ID = '_e2ee_meta' as const;

export type SyncDriverId = 'none' | 'lan' | 'supabase' | 'firebase' | 'gist';

export interface PullResult {
  records: SyncRecord[];
  nextCursor: string | null;
  hasMore?: boolean;
}

export interface ConnectionTestResult {
  ok: boolean;
  latencyMs?: number;
  message?: string;
  error?: string;
}

export interface SyncRunReport {
  pushedCount: number;
  pulledCount: number;
  appliedCount: number;
  skippedOlderCount: number;
  nextCursor: string | null;
}

export interface SyncAdapter {
  readonly driverId: Exclude<SyncDriverId, 'none'>;
  configure(config: Record<string, string>): Promise<void>;
  testConnection(): Promise<ConnectionTestResult>;
  pushDeltas(records: SyncRecord[]): Promise<void>;
  pullDeltas(sinceCursor: string | null): Promise<PullResult>;
  subscribe?(onRemoteChange: (records: SyncRecord[]) => void): () => void;
  exportPairingConfig(): PairingPayload;
  fetchE2eeMeta?(): Promise<E2eeMeta | null>;
  saveE2eeMeta?(meta: E2eeMeta, nowMs?: number): Promise<void>;
}
