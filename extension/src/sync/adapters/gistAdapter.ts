import type { PairingPayload, SyncRecord } from '../../core/types';
import type { E2eeMeta } from '../cryptoVault';
import {
  E2EE_META_RECORD_ID,
  type ConnectionTestResult,
  type PullResult,
  type SyncAdapter,
} from '../types';

export interface GistVaultFilePayload {
  schemaVersion: 2;
  updatedAt: number;
  records: SyncRecord[];
}

export interface CreateVaultGistResult {
  gistId: string;
  htmlUrl: string;
}

export interface GistAdapterOptions {
  fetchImpl?: typeof fetch;
  apiBaseUrl?: string;
  now?: () => number;
}

interface GistAdapterConfig {
  token: string;
  gistId: string | null;
  filename: string;
}

interface GitHubGistFileResponse {
  filename?: string;
  content?: string;
  truncated?: boolean;
  raw_url?: string;
}

interface GitHubGistApiResponse {
  id: string;
  html_url?: string;
  files?: Record<string, GitHubGistFileResponse | undefined>;
}

const DEFAULT_API_BASE_URL = 'https://api.github.com';
const DEFAULT_VAULT_FILENAME = 'atoll-vault.v2.json';

function normalizeBaseUrl(raw: string): string {
  return raw.trim().replace(/\/+$/, '');
}

function recordCompositeKey(record: Pick<SyncRecord, 'entityType' | 'id'>): string {
  return `${record.entityType}:${record.id}`;
}

function shouldIncomingWin(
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

function sortRecordsDeterministically(records: SyncRecord[]): SyncRecord[] {
  return [...records].sort((a, b) => {
    if (a.id < b.id) return -1;
    if (a.id > b.id) return 1;
    if (a.entityType < b.entityType) return -1;
    if (a.entityType > b.entityType) return 1;
    return 0;
  });
}

async function readGitHubError(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as { message?: string };
    if (body?.message) {
      return `${body.message} (HTTP ${response.status})`;
    }
  } catch {
    // Fallback to status text
  }
  return `HTTP ${response.status} ${response.statusText}`.trim();
}

/**
 * BYOB Cloud SyncAdapter backed by a private GitHub Gist JSON snapshot
 * with ETag / If-None-Match conditional polling and LWW merge on push.
 */
export class GistAdapter implements SyncAdapter {
  readonly driverId = 'gist' as const;

  private readonly fetchImpl: typeof fetch;
  private readonly apiBaseUrl: string;
  private readonly now: () => number;

  private config: GistAdapterConfig | null = null;

  constructor(options: GistAdapterOptions = {}) {
    this.fetchImpl = options.fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
    this.apiBaseUrl = normalizeBaseUrl(options.apiBaseUrl ?? DEFAULT_API_BASE_URL);
    this.now = options.now ?? (() => Date.now());
  }

  async configure(config: Record<string, string>): Promise<void> {
    const token = (config.token ?? '').trim();
    if (!token) {
      throw new Error('Configuração GitHub Gist inválida: campo "token" é obrigatório.');
    }

    const gistId = (config.gistId ?? '').trim() || null;
    const filename = (config.filename ?? '').trim() || DEFAULT_VAULT_FILENAME;

    this.config = {
      token,
      gistId,
      filename,
    };
  }

  private requireConfig(): GistAdapterConfig {
    if (!this.config) {
      throw new Error('GistAdapter não configurado. Chame configure() primeiro.');
    }
    return this.config;
  }

  private requireGistId(): { token: string; gistId: string; filename: string } {
    const config = this.requireConfig();
    if (!config.gistId) {
      throw new Error(
        'Configuração GitHub Gist incompleta: "gistId" é obrigatório (ou chame createVaultGist() primeiro).',
      );
    }
    return {
      token: config.token,
      gistId: config.gistId,
      filename: config.filename,
    };
  }

  private buildHeaders(extra?: Record<string, string>): Record<string, string> {
    const { token } = this.requireConfig();
    return {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      ...extra,
    };
  }

  private async extractRecordsFromGist(gist: GitHubGistApiResponse): Promise<SyncRecord[]> {
    const { filename, token } = this.requireConfig();
    const file = gist.files?.[filename];
    if (!file) {
      return [];
    }

    let rawContent = file.content ?? '';
    if (file.truncated === true && file.raw_url) {
      const rawResponse = await this.fetchImpl(file.raw_url, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });
      if (!rawResponse.ok) {
        const msg = await readGitHubError(rawResponse);
        throw new Error(`Falha ao baixar arquivo truncado do Gist: ${msg}`);
      }
      rawContent = await rawResponse.text();
    }

    if (!rawContent.trim()) {
      return [];
    }

    let parsed: Partial<GistVaultFilePayload>;
    try {
      parsed = JSON.parse(rawContent) as Partial<GistVaultFilePayload>;
    } catch {
      throw new Error(`Conteúdo JSON inválido no arquivo "${filename}" do Gist.`);
    }

    if (!Array.isArray(parsed.records)) {
      return [];
    }

    return parsed.records.map((rec) => ({
      id: rec.id,
      entityType: rec.entityType,
      updatedAt: Number(rec.updatedAt),
      deletedAt: rec.deletedAt === null || rec.deletedAt === undefined ? null : Number(rec.deletedAt),
      encrypted: Boolean(rec.encrypted),
      payload: String(rec.payload),
    }));
  }

  private async fetchGistSnapshot(
    ifNoneMatch?: string | null,
  ): Promise<{ notModified: true; etag: string | null } | { notModified: false; etag: string | null; records: SyncRecord[] }> {
    const { gistId } = this.requireGistId();
    const extraHeaders: Record<string, string> = {};
    if (ifNoneMatch) {
      extraHeaders['If-None-Match'] = ifNoneMatch;
    }

    const response = await this.fetchImpl(
      `${this.apiBaseUrl}/gists/${encodeURIComponent(gistId)}`,
      {
        method: 'GET',
        headers: this.buildHeaders(extraHeaders),
      },
    );

    if (response.status === 304) {
      return {
        notModified: true,
        etag: ifNoneMatch ?? null,
      };
    }

    if (!response.ok) {
      const msg = await readGitHubError(response);
      throw new Error(`Erro ao ler Gist do GitHub: ${msg}`);
    }

    const newEtag = response.headers.get('etag');
    const gist = (await response.json()) as GitHubGistApiResponse;
    const records = await this.extractRecordsFromGist(gist);

    return {
      notModified: false,
      etag: newEtag,
      records,
    };
  }

  /**
   * Creates a new private GitHub Gist initialized with an empty Atoll Vault v2 file
   * and binds its gistId to this adapter instance.
   */
  async createVaultGist(
    description: string = 'Atoll Sync Vault v2',
  ): Promise<CreateVaultGistResult> {
    const config = this.requireConfig();
    const initialPayload: GistVaultFilePayload = {
      schemaVersion: 2,
      updatedAt: this.now(),
      records: [],
    };

    const response = await this.fetchImpl(`${this.apiBaseUrl}/gists`, {
      method: 'POST',
      headers: this.buildHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        description,
        public: false,
        files: {
          [config.filename]: {
            content: JSON.stringify(initialPayload, null, 2),
          },
        },
      }),
    });

    if (!response.ok) {
      const msg = await readGitHubError(response);
      throw new Error(`Falha ao criar Gist privado no GitHub: ${msg}`);
    }

    const created = (await response.json()) as GitHubGistApiResponse;
    if (!created.id) {
      throw new Error('Resposta inválida do GitHub ao criar Gist (id ausente).');
    }

    config.gistId = created.id;
    return {
      gistId: created.id,
      htmlUrl: created.html_url ?? `https://gist.github.com/${created.id}`,
    };
  }

  async testConnection(): Promise<ConnectionTestResult> {
    const startedAt = this.now();
    try {
      const { gistId } = this.requireGistId();
      const response = await this.fetchImpl(
        `${this.apiBaseUrl}/gists/${encodeURIComponent(gistId)}`,
        {
          method: 'GET',
          headers: this.buildHeaders(),
        },
      );
      const latencyMs = Math.max(0, this.now() - startedAt);

      if (response.status !== 200) {
        return {
          ok: false,
          latencyMs,
          error: await readGitHubError(response),
        };
      }

      return {
        ok: true,
        latencyMs,
        message: 'Conectado ao GitHub Gist com sucesso.',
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

  async pullDeltas(sinceCursor: string | null): Promise<PullResult> {
    const snapshot = await this.fetchGistSnapshot(sinceCursor);

    if (snapshot.notModified) {
      return {
        records: [],
        nextCursor: sinceCursor,
        hasMore: false,
      };
    }

    return {
      records: snapshot.records,
      nextCursor: snapshot.etag ?? sinceCursor,
      hasMore: false,
    };
  }

  async pushDeltas(records: SyncRecord[]): Promise<void> {
    if (records.length === 0) {
      return;
    }

    const { gistId, filename } = this.requireGistId();

    // Always pull latest remote snapshot before patching so concurrent devices are merged via LWW
    const remote = await this.fetchGistSnapshot(null);
    const mergedMap = new Map<string, SyncRecord>();

    if (!remote.notModified) {
      for (const existing of remote.records) {
        mergedMap.set(recordCompositeKey(existing), existing);
      }
    }

    for (const incoming of records) {
      const key = recordCompositeKey(incoming);
      const existing = mergedMap.get(key);
      if (shouldIncomingWin(existing, incoming)) {
        mergedMap.set(key, {
          id: incoming.id,
          entityType: incoming.entityType,
          updatedAt: incoming.updatedAt,
          deletedAt: incoming.deletedAt,
          encrypted: incoming.encrypted,
          payload: incoming.payload,
        });
      }
    }

    const nextFile: GistVaultFilePayload = {
      schemaVersion: 2,
      updatedAt: this.now(),
      records: sortRecordsDeterministically(Array.from(mergedMap.values())),
    };

    const response = await this.fetchImpl(
      `${this.apiBaseUrl}/gists/${encodeURIComponent(gistId)}`,
      {
        method: 'PATCH',
        headers: this.buildHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          files: {
            [filename]: {
              content: JSON.stringify(nextFile, null, 2),
            },
          },
        }),
      },
    );

    if (!response.ok) {
      const msg = await readGitHubError(response);
      throw new Error(`Erro ao atualizar GitHub Gist: ${msg}`);
    }
  }

  async fetchE2eeMeta(): Promise<E2eeMeta | null> {
    const snapshot = await this.fetchGistSnapshot(null);
    if (snapshot.notModified) {
      return null;
    }

    const metaRecord = snapshot.records.find(
      (rec) =>
        rec.id === E2EE_META_RECORD_ID &&
        rec.entityType === 'e2ee_meta' &&
        rec.deletedAt === null,
    );
    if (!metaRecord) {
      return null;
    }

    return JSON.parse(metaRecord.payload) as E2eeMeta;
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

  exportPairingConfig(): PairingPayload {
    const { gistId, filename } = this.requireGistId();

    // SECURITY: NEVER include GitHub PAT token or E2EE passphrase
    return {
      v: 2,
      driver: 'gist',
      config: {
        gistId,
        filename,
      },
    };
  }
}
