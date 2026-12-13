import { createClient } from '@supabase/supabase-js';
import type { PairingPayload, SyncRecord, SyncRecordEntityType } from '../../core/types';
import type { E2eeMeta } from '../cryptoVault';
import {
  E2EE_META_RECORD_ID,
  type ConnectionTestResult,
  type PullResult,
  type SyncAdapter,
} from '../types';

export interface SupabaseVaultRow {
  user_id?: string;
  id: string;
  entity_type: SyncRecordEntityType;
  updated_at: number | string;
  deleted_at: number | string | null;
  encrypted: boolean;
  payload: string;
  server_seq?: number | string;
}

export interface SupabaseRealtimePayload {
  eventType?: string;
  new?: Partial<SupabaseVaultRow> | null;
  old?: Partial<SupabaseVaultRow> | null;
}

export interface SupabaseSessionLike {
  user: { id: string };
  access_token?: string;
  refresh_token?: string;
}

export interface SupabaseErrorLike {
  message: string;
  code?: string;
}

export interface SupabaseSelectBuilderLike {
  limit(count: number): Promise<{ data: SupabaseVaultRow[] | null; error: SupabaseErrorLike | null }>;
  eq(
    column: string,
    value: string,
  ): {
    maybeSingle(): Promise<{ data: SupabaseVaultRow | null; error: SupabaseErrorLike | null }>;
  };
  gt(
    column: string,
    value: number,
  ): {
    order(
      column: string,
      options: { ascending: boolean },
    ): {
      limit(
        count: number,
      ): Promise<{ data: SupabaseVaultRow[] | null; error: SupabaseErrorLike | null }>;
    };
  };
}

export interface SupabaseTableQueryLike {
  select(columns: string): SupabaseSelectBuilderLike;
  upsert(
    rows: SupabaseVaultRow[],
    options: { onConflict: string },
  ): Promise<{ error: SupabaseErrorLike | null }>;
}

export interface SupabaseRealtimeChannelLike {
  on(
    type: 'postgres_changes',
    filter: {
      event: '*' | 'INSERT' | 'UPDATE' | 'DELETE';
      schema: string;
      table: string;
      filter?: string;
    },
    callback: (payload: SupabaseRealtimePayload) => void,
  ): SupabaseRealtimeChannelLike;
  subscribe(callback?: (status: string) => void): SupabaseRealtimeChannelLike;
}

export interface SupabaseLikeClient {
  auth: {
    getSession(): Promise<{
      data: { session: SupabaseSessionLike | null };
      error: SupabaseErrorLike | null;
    }>;
    signInWithPassword(credentials: { email: string; password: string }): Promise<{
      data: { session: SupabaseSessionLike | null; user?: { id: string } | null };
      error: SupabaseErrorLike | null;
    }>;
    setSession(tokens: { access_token: string; refresh_token: string }): Promise<{
      data: { session: SupabaseSessionLike | null };
      error: SupabaseErrorLike | null;
    }>;
  };
  from(table: string): SupabaseTableQueryLike;
  channel(name: string): SupabaseRealtimeChannelLike;
  removeChannel(channel: SupabaseRealtimeChannelLike): Promise<unknown> | unknown;
}

export type SupabaseClientFactory = (
  url: string,
  anonKey: string,
  options?: { fetchImpl?: typeof fetch },
) => SupabaseLikeClient;

export interface SupabaseAdapterOptions {
  clientFactory?: SupabaseClientFactory;
  fetchImpl?: typeof fetch;
  batchSize?: number;
  pageSize?: number;
  now?: () => number;
}

interface SupabaseAdapterConfig {
  url: string;
  anonKey: string;
  email?: string;
  password?: string;
  accessToken?: string;
  refreshToken?: string;
}

const DEFAULT_BATCH_SIZE = 500;
const DEFAULT_PAGE_SIZE = 500;

function defaultClientFactory(
  url: string,
  anonKey: string,
  options?: { fetchImpl?: typeof fetch },
): SupabaseLikeClient {
  const client = createClient(url, anonKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: true,
      detectSessionInUrl: false,
    },
    global: options?.fetchImpl ? { fetch: options.fetchImpl } : undefined,
  });
  return client as unknown as SupabaseLikeClient;
}

export function mapSyncRecordToSupabaseRow(
  record: SyncRecord,
  userId: string,
): SupabaseVaultRow {
  return {
    user_id: userId,
    id: record.id,
    entity_type: record.entityType,
    updated_at: Math.trunc(record.updatedAt),
    deleted_at: record.deletedAt === null ? null : Math.trunc(record.deletedAt),
    encrypted: Boolean(record.encrypted),
    payload: record.payload,
  };
}

export function mapSupabaseRowToSyncRecord(row: SupabaseVaultRow): SyncRecord {
  const updatedAt = Number(row.updated_at);
  const deletedAt =
    row.deleted_at === null || row.deleted_at === undefined ? null : Number(row.deleted_at);

  return {
    id: String(row.id),
    entityType: row.entity_type,
    updatedAt: Number.isFinite(updatedAt) ? updatedAt : 0,
    deletedAt: deletedAt !== null && Number.isFinite(deletedAt) ? deletedAt : null,
    encrypted: Boolean(row.encrypted),
    payload: String(row.payload),
  };
}

function parseNumericCursor(cursor: string | null): number {
  if (!cursor) {
    return 0;
  }
  const parsed = Number.parseInt(cursor, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

function normalizeUrlBase(rawUrl: string): string {
  return rawUrl.trim().replace(/\/+$/, '');
}

/**
 * BYOB Cloud SyncAdapter backed by the user's own Supabase project
 * (PostgreSQL `public.vault_records` + RLS + Realtime).
 */
export class SupabaseAdapter implements SyncAdapter {
  readonly driverId = 'supabase' as const;

  private readonly clientFactory: SupabaseClientFactory;
  private readonly fetchImpl?: typeof fetch;
  private readonly batchSize: number;
  private readonly pageSize: number;
  private readonly now: () => number;

  private config: SupabaseAdapterConfig | null = null;
  private client: SupabaseLikeClient | null = null;
  private authenticatedUserId: string | null = null;

  constructor(options: SupabaseAdapterOptions = {}) {
    this.clientFactory = options.clientFactory ?? defaultClientFactory;
    this.fetchImpl = options.fetchImpl;
    this.batchSize =
      options.batchSize && options.batchSize > 0
        ? Math.floor(options.batchSize)
        : DEFAULT_BATCH_SIZE;
    this.pageSize =
      options.pageSize && options.pageSize > 0
        ? Math.floor(options.pageSize)
        : DEFAULT_PAGE_SIZE;
    this.now = options.now ?? (() => Date.now());
  }

  async configure(config: Record<string, string>): Promise<void> {
    const url = normalizeUrlBase(config.url ?? '');
    const anonKey = (config.anonKey ?? '').trim();

    if (!url) {
      throw new Error('Configuração Supabase inválida: campo "url" é obrigatório.');
    }
    if (!anonKey) {
      throw new Error('Configuração Supabase inválida: campo "anonKey" é obrigatório.');
    }

    this.config = {
      url,
      anonKey,
      email: config.email?.trim() || undefined,
      password: config.password || undefined,
      accessToken: config.accessToken?.trim() || undefined,
      refreshToken: config.refreshToken?.trim() || undefined,
    };

    this.authenticatedUserId = null;
    this.client = this.clientFactory(url, anonKey, {
      fetchImpl: this.fetchImpl,
    });
  }

  private requireClient(): SupabaseLikeClient {
    if (!this.client || !this.config) {
      throw new Error('SupabaseAdapter não configurado. Chame configure() primeiro.');
    }
    return this.client;
  }

  private async ensureAuthenticated(): Promise<string> {
    const client = this.requireClient();
    const config = this.config!;

    const sessionRes = await client.auth.getSession();
    if (sessionRes.error) {
      throw new Error(`Falha ao verificar sessão Supabase: ${sessionRes.error.message}`);
    }
    if (sessionRes.data.session?.user?.id) {
      this.authenticatedUserId = sessionRes.data.session.user.id;
      return this.authenticatedUserId;
    }

    if (config.accessToken && config.refreshToken) {
      const setRes = await client.auth.setSession({
        access_token: config.accessToken,
        refresh_token: config.refreshToken,
      });
      if (setRes.error || !setRes.data.session?.user?.id) {
        throw new Error(
          `Falha ao restaurar sessão Supabase: ${setRes.error?.message ?? 'Sessão inválida.'}`,
        );
      }
      this.authenticatedUserId = setRes.data.session.user.id;
      return this.authenticatedUserId;
    }

    if (config.email && config.password) {
      const signInRes = await client.auth.signInWithPassword({
        email: config.email,
        password: config.password,
      });
      const userId = signInRes.data.session?.user?.id ?? signInRes.data.user?.id;
      if (signInRes.error || !userId) {
        throw new Error(
          `Falha na autenticação Supabase: ${signInRes.error?.message ?? 'Credenciais inválidas.'}`,
        );
      }
      this.authenticatedUserId = userId;
      return this.authenticatedUserId;
    }

    throw new Error(
      'Sessão Supabase ausente. Forneça email/password ou accessToken/refreshToken.',
    );
  }

  async testConnection(): Promise<ConnectionTestResult> {
    const startedAt = this.now();
    try {
      await this.ensureAuthenticated();
      const client = this.requireClient();
      const { error } = await client.from('vault_records').select('id').limit(1);
      const latencyMs = Math.max(0, this.now() - startedAt);

      if (error) {
        return {
          ok: false,
          latencyMs,
          error: error.message,
        };
      }

      return {
        ok: true,
        latencyMs,
        message: 'Conectado ao Supabase com sucesso.',
      };
    } catch (err) {
      const latencyMs = Math.max(0, this.now() - startedAt);
      return {
        ok: false,
        latencyMs,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  async pushDeltas(records: SyncRecord[]): Promise<void> {
    if (records.length === 0) {
      return;
    }

    const userId = await this.ensureAuthenticated();
    const client = this.requireClient();

    for (let offset = 0; offset < records.length; offset += this.batchSize) {
      const slice = records.slice(offset, offset + this.batchSize);
      const rows = slice.map((record) => mapSyncRecordToSupabaseRow(record, userId));
      const { error } = await client
        .from('vault_records')
        .upsert(rows, { onConflict: 'user_id,id' });

      if (error) {
        throw new Error(`Erro ao enviar deltas para o Supabase: ${error.message}`);
      }
    }
  }

  async pullDeltas(sinceCursor: string | null): Promise<PullResult> {
    await this.ensureAuthenticated();
    const client = this.requireClient();

    let cursorSeq = parseNumericCursor(sinceCursor);
    let maxSeq = cursorSeq;
    const allRecords: SyncRecord[] = [];

    while (true) {
      const { data, error } = await client
        .from('vault_records')
        .select('id,entity_type,updated_at,deleted_at,encrypted,payload,server_seq')
        .gt('server_seq', cursorSeq)
        .order('server_seq', { ascending: true })
        .limit(this.pageSize);

      if (error) {
        throw new Error(`Erro ao buscar deltas do Supabase: ${error.message}`);
      }

      const rows = data ?? [];
      if (rows.length === 0) {
        break;
      }

      for (const row of rows) {
        allRecords.push(mapSupabaseRowToSyncRecord(row));
        const rowSeq = Number(row.server_seq ?? 0);
        if (Number.isFinite(rowSeq) && rowSeq > maxSeq) {
          maxSeq = rowSeq;
        }
      }

      if (rows.length < this.pageSize || maxSeq <= cursorSeq) {
        break;
      }
      cursorSeq = maxSeq;
    }

    return {
      records: allRecords,
      nextCursor: maxSeq > 0 ? String(maxSeq) : sinceCursor,
      hasMore: false,
    };
  }

  subscribe(onRemoteChange: (records: SyncRecord[]) => void): () => void {
    const client = this.requireClient();
    let unsubscribed = false;
    let activeChannel: SupabaseRealtimeChannelLike | null = null;

    const attachChannel = (userId: string) => {
      if (unsubscribed) {
        return;
      }
      const channelName = `atoll_vault_${userId}_${this.now()}`;
      const channel = client
        .channel(channelName)
        .on(
          'postgres_changes',
          {
            event: '*',
            schema: 'public',
            table: 'vault_records',
            filter: `user_id=eq.${userId}`,
          },
          (payload) => {
            if (unsubscribed || !payload.new || !payload.new.id || !payload.new.entity_type) {
              return;
            }
            const record = mapSupabaseRowToSyncRecord(payload.new as SupabaseVaultRow);
            onRemoteChange([record]);
          },
        )
        .subscribe();

      activeChannel = channel;
    };

    if (this.authenticatedUserId) {
      attachChannel(this.authenticatedUserId);
    } else {
      void this.ensureAuthenticated()
        .then((uid) => attachChannel(uid))
        .catch(() => {
          // Subscription stays inactive if session cannot be established
        });
    }

    return () => {
      unsubscribed = true;
      if (activeChannel) {
        const channelToRemove = activeChannel;
        activeChannel = null;
        void client.removeChannel(channelToRemove);
      }
    };
  }

  exportPairingConfig(): PairingPayload {
    if (!this.config) {
      throw new Error('SupabaseAdapter não configurado. Chame configure() primeiro.');
    }

    // SECURITY: NEVER include email, password, accessToken, refreshToken, or E2EE passphrase
    return {
      v: 2,
      driver: 'supabase',
      config: {
        url: this.config.url,
        anonKey: this.config.anonKey,
      },
    };
  }

  async fetchE2eeMeta(): Promise<E2eeMeta | null> {
    await this.ensureAuthenticated();
    const client = this.requireClient();

    const { data, error } = await client
      .from('vault_records')
      .select('id,entity_type,updated_at,deleted_at,encrypted,payload')
      .eq('id', E2EE_META_RECORD_ID)
      .maybeSingle();

    if (error) {
      throw new Error(`Erro ao carregar metadados E2EE do Supabase: ${error.message}`);
    }
    if (!data || data.deleted_at !== null) {
      return null;
    }

    return JSON.parse(data.payload) as E2eeMeta;
  }

  async saveE2eeMeta(meta: E2eeMeta, nowMs: number = this.now()): Promise<void> {
    const record: SyncRecord = {
      id: E2EE_META_RECORD_ID,
      entityType: 'e2ee_meta',
      updatedAt: nowMs,
      deletedAt: null,
      encrypted: false,
      payload: JSON.stringify(meta),
    };
    await this.pushDeltas([record]);
  }
}
