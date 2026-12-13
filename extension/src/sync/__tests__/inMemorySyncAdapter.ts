import type { PairingDriver, PairingPayload, SyncRecord } from '../../core/types';
import type { ConnectionTestResult, PullResult, SyncAdapter } from '../types';

interface StoredHubRecord {
  record: SyncRecord;
  seq: number;
}

function recordKey(record: Pick<SyncRecord, 'entityType' | 'id'>): string {
  return `${record.entityType}:${record.id}`;
}

function shouldServerAccept(
  existing: SyncRecord | undefined,
  incoming: SyncRecord,
): boolean {
  if (!existing) {
    return true;
  }
  if (incoming.updatedAt > existing.updatedAt) {
    return true;
  }
  if (incoming.updatedAt === existing.updatedAt) {
    return incoming.deletedAt !== null && existing.deletedAt === null;
  }
  return false;
}

function cloneSyncRecord(record: SyncRecord): SyncRecord {
  return {
    id: record.id,
    entityType: record.entityType,
    updatedAt: record.updatedAt,
    deletedAt: record.deletedAt,
    encrypted: record.encrypted,
    payload: record.payload,
  };
}

/**
 * In-memory multi-device Sync Hub simulating a server with LWW + Tombstone
 * resolution and a monotonic numeric cursor.
 */
export class InMemorySyncHub {
  private readonly records = new Map<string, StoredHubRecord>();
  private readonly listeners = new Set<(records: SyncRecord[]) => void>();
  private seq = 0;

  push(incomingRecords: readonly SyncRecord[]): SyncRecord[] {
    const accepted: SyncRecord[] = [];

    for (const incoming of incomingRecords) {
      const key = recordKey(incoming);
      const current = this.records.get(key);

      if (shouldServerAccept(current?.record, incoming)) {
        this.seq += 1;
        const stored = cloneSyncRecord(incoming);
        this.records.set(key, { record: stored, seq: this.seq });
        accepted.push(cloneSyncRecord(stored));
      }
    }

    if (accepted.length > 0) {
      for (const listener of this.listeners) {
        listener(accepted.map(cloneSyncRecord));
      }
    }

    return accepted;
  }

  pull(sinceCursor: string | null): PullResult {
    const sinceSeq = sinceCursor !== null ? Number.parseInt(sinceCursor, 10) : 0;
    const safeSince = Number.isFinite(sinceSeq) && sinceSeq > 0 ? sinceSeq : 0;

    const changed = Array.from(this.records.values())
      .filter((entry) => entry.seq > safeSince)
      .sort((a, b) => a.seq - b.seq)
      .map((entry) => cloneSyncRecord(entry.record));

    return {
      records: changed,
      nextCursor: this.seq > 0 ? String(this.seq) : sinceCursor,
      hasMore: false,
    };
  }

  subscribe(listener: (records: SyncRecord[]) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /**
   * Exposes raw records stored in the hub for test assertions (e.g., E2EE inspection).
   */
  getRawRecords(): SyncRecord[] {
    return Array.from(this.records.values())
      .sort((a, b) => a.seq - b.seq)
      .map((entry) => cloneSyncRecord(entry.record));
  }

  getCursor(): string | null {
    return this.seq > 0 ? String(this.seq) : null;
  }
}

export interface InMemorySyncAdapterOptions {
  driverId?: PairingDriver;
  beforePush?: (records: SyncRecord[]) => Promise<void> | void;
  afterPush?: (records: SyncRecord[]) => Promise<void> | void;
}

export function createInMemorySyncAdapter(
  hub: InMemorySyncHub,
  options: InMemorySyncAdapterOptions = {},
): SyncAdapter {
  const driverId: PairingDriver = options.driverId ?? 'lan';
  let currentConfig: Record<string, string> = {};

  return {
    driverId,

    async configure(config: Record<string, string>): Promise<void> {
      currentConfig = { ...config };
    },

    async testConnection(): Promise<ConnectionTestResult> {
      return {
        ok: true,
        latencyMs: 0,
        message: 'In-memory sync hub connected',
      };
    },

    async pushDeltas(records: SyncRecord[]): Promise<void> {
      const cloned = records.map(cloneSyncRecord);
      if (options.beforePush) {
        await options.beforePush(cloned);
      }
      hub.push(cloned);
      if (options.afterPush) {
        await options.afterPush(cloned);
      }
    },

    async pullDeltas(sinceCursor: string | null): Promise<PullResult> {
      return hub.pull(sinceCursor);
    },

    subscribe(onRemoteChange: (records: SyncRecord[]) => void): () => void {
      return hub.subscribe(onRemoteChange);
    },

    exportPairingConfig(): PairingPayload {
      return {
        v: 2,
        driver: driverId,
        config: { ...currentConfig },
      };
    },
  };
}
