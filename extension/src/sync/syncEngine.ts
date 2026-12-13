import type {
  Bookmark,
  CryptoEnvelope,
  Island,
  IslandTab,
  SyncEntityType,
  SyncRecord,
} from '../core/types';
import type { AtollDatabase, SyncOutboxEntry, SyncStateEntry } from '../db/atollDb';
import {
  decryptJsonPayload,
  E2eeDecryptionError,
  encryptJsonPayload,
  type E2eeMeta,
} from './cryptoVault';
import type { SyncAdapter, SyncRunReport } from './types';

export interface SyncEngineOptions {
  cryptoKey?: CryptoKey | null;
  batchSize?: number;
  onE2eeMetaRecord?: (meta: E2eeMeta, record: SyncRecord) => Promise<void> | void;
}

export interface PushPendingResult {
  pushedCount: number;
}

export interface ApplyRemoteResult {
  appliedCount: number;
  skippedOlderCount: number;
}

export interface PullChangesResult {
  pulledCount: number;
  appliedCount: number;
  skippedOlderCount: number;
  nextCursor: string | null;
}

export class E2eeKeyRequiredError extends Error {
  constructor(message = 'Registro remoto criptografado recebido, mas a chave E2EE não está destravada.') {
    super(message);
    this.name = 'E2eeKeyRequiredError';
  }
}

type SyncableEntity = Island | IslandTab | Bookmark;

interface DecodedRemoteEntity {
  entityType: SyncEntityType;
  entity: SyncableEntity;
}

interface PendingOutboxPayload {
  entry: SyncOutboxEntry;
  record: SyncRecord;
}

const DEFAULT_BATCH_SIZE = 100;

const ENTITY_APPLY_PRIORITY: Record<SyncEntityType, number> = {
  island: 0,
  island_tab: 1,
  bookmark: 2,
};

function shouldApplyRemote(
  local: { updatedAt: number; deletedAt: number | null } | undefined,
  remote: { updatedAt: number; deletedAt: number | null },
): boolean {
  if (!local) {
    return true;
  }
  if (remote.updatedAt > local.updatedAt) {
    return true;
  }
  if (remote.updatedAt === local.updatedAt) {
    // Tombstones win on equal timestamps so deletions never resurrect
    return remote.deletedAt !== null && local.deletedAt === null;
  }
  return false;
}

function parseDecodedEntity(record: SyncRecord, rawJson: string): SyncableEntity {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    throw new E2eeDecryptionError(
      `Payload JSON inválido para ${record.entityType}:${record.id}.`,
    );
  }

  if (!parsed || typeof parsed !== 'object') {
    throw new E2eeDecryptionError(
      `Entidade inválida no payload de ${record.entityType}:${record.id}.`,
    );
  }

  const entity = parsed as SyncableEntity;
  return {
    ...entity,
    id: record.id,
    updatedAt: record.updatedAt,
    deletedAt: record.deletedAt,
  };
}

/**
 * Offline-first delta sync engine over Dexie + pluggable SyncAdapter.
 * Guarantees LWW + Tombstone convergence, outbox race safety, and zero sync loops.
 */
export class SyncEngine {
  private readonly db: AtollDatabase;
  private readonly adapter: SyncAdapter;
  private cryptoKey: CryptoKey | null;
  private readonly batchSize: number;
  private readonly onE2eeMetaRecord?: (
    meta: E2eeMeta,
    record: SyncRecord,
  ) => Promise<void> | void;
  private activeSync: Promise<SyncRunReport> | null = null;

  constructor(
    db: AtollDatabase,
    adapter: SyncAdapter,
    options: SyncEngineOptions = {},
  ) {
    this.db = db;
    this.adapter = adapter;
    this.cryptoKey = options.cryptoKey ?? null;
    this.batchSize =
      options.batchSize && options.batchSize > 0
        ? Math.floor(options.batchSize)
        : DEFAULT_BATCH_SIZE;
    this.onE2eeMetaRecord = options.onE2eeMetaRecord;
  }

  setCryptoKey(key: CryptoKey | null): void {
    this.cryptoKey = key;
  }

  getCryptoKey(): CryptoKey | null {
    return this.cryptoKey;
  }

  private async loadLocalEntity(
    entityType: SyncEntityType,
    entityId: string,
  ): Promise<SyncableEntity | undefined> {
    if (entityType === 'island') {
      return this.db.islands.get(entityId);
    }
    if (entityType === 'island_tab') {
      return this.db.islandTabs.get(entityId);
    }
    return this.db.bookmarks.get(entityId);
  }

  private async buildSyncRecord(
    entityType: SyncEntityType,
    entity: SyncableEntity,
  ): Promise<SyncRecord> {
    const serialized = JSON.stringify(entity);

    if (this.cryptoKey) {
      const envelope = await encryptJsonPayload(serialized, this.cryptoKey);
      return {
        id: entity.id,
        entityType,
        updatedAt: entity.updatedAt,
        deletedAt: entity.deletedAt,
        encrypted: true,
        payload: JSON.stringify(envelope),
      };
    }

    return {
      id: entity.id,
      entityType,
      updatedAt: entity.updatedAt,
      deletedAt: entity.deletedAt,
      encrypted: false,
      payload: serialized,
    };
  }

  private async upsertSyncState(patch: Partial<SyncStateEntry>): Promise<SyncStateEntry> {
    const existing = await this.db.syncState.get(this.adapter.driverId);
    const next: SyncStateEntry = {
      driverId: this.adapter.driverId,
      lastSyncedAt: patch.lastSyncedAt ?? existing?.lastSyncedAt ?? 0,
      cursor: patch.cursor !== undefined ? patch.cursor : (existing?.cursor ?? null),
      status: patch.status ?? existing?.status ?? 'idle',
      lastError: patch.lastError !== undefined ? patch.lastError : (existing?.lastError ?? null),
    };
    await this.db.syncState.put(next);
    return next;
  }

  /**
   * Reads pending syncOutbox entries ordered by updatedAt ASC in batches, encrypts if E2EE is
   * unlocked, pushes to the adapter, and removes ONLY entries whose local updatedAt has not
   * advanced during the async network call (outbox race-condition safety).
   */
  async pushPending(nowMs: number = Date.now()): Promise<PushPendingResult> {
    const orderedOutbox = await this.db.syncOutbox.orderBy('updatedAt').toArray();
    if (orderedOutbox.length === 0) {
      return { pushedCount: 0 };
    }

    let pushedCount = 0;

    for (let offset = 0; offset < orderedOutbox.length; offset += this.batchSize) {
      const slice = orderedOutbox.slice(offset, offset + this.batchSize);
      const batchPayloads: PendingOutboxPayload[] = [];
      const orphanedKeys: Array<[SyncEntityType, string]> = [];

      for (const entry of slice) {
        const entity = await this.loadLocalEntity(entry.entityType, entry.entityId);
        if (!entity) {
          orphanedKeys.push([entry.entityType, entry.entityId]);
          continue;
        }
        const record = await this.buildSyncRecord(entry.entityType, entity);
        batchPayloads.push({ entry, record });
      }

      if (orphanedKeys.length > 0) {
        await this.db.syncOutbox.bulkDelete(orphanedKeys);
      }

      if (batchPayloads.length === 0) {
        continue;
      }

      await this.adapter.pushDeltas(batchPayloads.map((item) => item.record));

      // Race-safe outbox cleanup: keep any entry modified locally while pushDeltas was in flight
      await this.db.transaction('rw', this.db.syncOutbox, async () => {
        for (const item of batchPayloads) {
          const key: [SyncEntityType, string] = [item.entry.entityType, item.entry.entityId];
          const current = await this.db.syncOutbox.get(key);
          const pushedTimestamp = Math.max(item.entry.updatedAt, item.record.updatedAt);
          if (current && current.updatedAt <= pushedTimestamp) {
            await this.db.syncOutbox.delete(key);
          }
        }
      });

      pushedCount += batchPayloads.length;
    }

    await this.upsertSyncState({
      lastSyncedAt: nowMs,
      status: 'idle',
      lastError: null,
    });

    return { pushedCount };
  }

  /**
   * Decrypts (outside IDB transaction) and applies remote SyncRecords atomically using
   * LWW + Tombstone precedence in referential order (island -> island_tab -> bookmark).
   * STRICT ANTI-LOOP: NEVER writes to db.syncOutbox.
   */
  async applyRemoteRecords(records: readonly SyncRecord[]): Promise<ApplyRemoteResult> {
    if (records.length === 0) {
      return { appliedCount: 0, skippedOlderCount: 0 };
    }

    // 1. Decrypt & parse all records BEFORE opening the IndexedDB RW transaction
    const decoded: DecodedRemoteEntity[] = [];

    for (const record of records) {
      if (record.entityType === 'e2ee_meta') {
        if (this.onE2eeMetaRecord && record.deletedAt === null) {
          try {
            const parsedMeta = JSON.parse(record.payload) as E2eeMeta;
            await this.onE2eeMetaRecord(parsedMeta, record);
          } catch {
            // Ignore malformed metadata payload so entity sync is not blocked
          }
        }
        continue;
      }

      let plaintext: string;
      if (record.encrypted) {
        if (!this.cryptoKey) {
          throw new E2eeKeyRequiredError();
        }
        let envelope: CryptoEnvelope;
        try {
          envelope = JSON.parse(record.payload) as CryptoEnvelope;
        } catch {
          throw new E2eeDecryptionError(
            `Envelope E2EE malformado para ${record.entityType}:${record.id}.`,
          );
        }
        plaintext = await decryptJsonPayload(envelope, this.cryptoKey);
      } else {
        plaintext = record.payload;
      }

      decoded.push({
        entityType: record.entityType,
        entity: parseDecodedEntity(record, plaintext),
      });
    }

    if (decoded.length === 0) {
      return { appliedCount: 0, skippedOlderCount: 0 };
    }

    // 2. Apply in strict referential order: island -> island_tab -> bookmark
    decoded.sort((a, b) => {
      const orderDiff = ENTITY_APPLY_PRIORITY[a.entityType] - ENTITY_APPLY_PRIORITY[b.entityType];
      if (orderDiff !== 0) return orderDiff;
      return a.entity.updatedAt - b.entity.updatedAt;
    });

    let appliedCount = 0;
    let skippedOlderCount = 0;

    // 3. Single atomic transaction writing ONLY to entity tables (NEVER syncOutbox)
    await this.db.transaction(
      'rw',
      this.db.islands,
      this.db.islandTabs,
      this.db.bookmarks,
      async () => {
        for (const item of decoded) {
          if (item.entityType === 'island') {
            const remote = item.entity as Island;
            const local = await this.db.islands.get(remote.id);
            if (shouldApplyRemote(local, remote)) {
              await this.db.islands.put(remote);
              appliedCount += 1;
            } else {
              skippedOlderCount += 1;
            }
          } else if (item.entityType === 'island_tab') {
            const remote = item.entity as IslandTab;
            const local = await this.db.islandTabs.get(remote.id);
            if (shouldApplyRemote(local, remote)) {
              await this.db.islandTabs.put(remote);
              appliedCount += 1;
            } else {
              skippedOlderCount += 1;
            }
          } else {
            const remote = item.entity as Bookmark;
            const local = await this.db.bookmarks.get(remote.id);
            if (shouldApplyRemote(local, remote)) {
              await this.db.bookmarks.put(remote);
              appliedCount += 1;
            } else {
              skippedOlderCount += 1;
            }
          }
        }
      },
    );

    return { appliedCount, skippedOlderCount };
  }

  /**
   * Pulls deltas since the stored cursor for adapter.driverId, applies them atomically
   * without touching syncOutbox, and advances cursor + lastSyncedAt in db.syncState.
   */
  async pullChanges(nowMs: number = Date.now()): Promise<PullChangesResult> {
    const state = await this.db.syncState.get(this.adapter.driverId);
    const sinceCursor = state?.cursor ?? null;

    const pullResult = await this.adapter.pullDeltas(sinceCursor);
    const { appliedCount, skippedOlderCount } = await this.applyRemoteRecords(pullResult.records);

    await this.upsertSyncState({
      lastSyncedAt: nowMs,
      cursor: pullResult.nextCursor,
      status: 'idle',
      lastError: null,
    });

    return {
      pulledCount: pullResult.records.length,
      appliedCount,
      skippedOlderCount,
      nextCursor: pullResult.nextCursor,
    };
  }

  /**
   * Runs pushPending followed by pullChanges with an internal lock preventing concurrent runs.
   */
  async syncOnce(nowMs: number = Date.now()): Promise<SyncRunReport> {
    if (this.activeSync) {
      return this.activeSync;
    }

    const run = (async (): Promise<SyncRunReport> => {
      await this.upsertSyncState({
        status: 'syncing',
        lastError: null,
      });

      try {
        const pushRes = await this.pushPending(nowMs);
        const pullRes = await this.pullChanges(nowMs);
        return {
          pushedCount: pushRes.pushedCount,
          pulledCount: pullRes.pulledCount,
          appliedCount: pullRes.appliedCount,
          skippedOlderCount: pullRes.skippedOlderCount,
          nextCursor: pullRes.nextCursor,
        };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        await this.upsertSyncState({
          status: 'error',
          lastError: message,
        });
        throw err;
      } finally {
        this.activeSync = null;
      }
    })();

    this.activeSync = run;
    return run;
  }
}
