import type { PairingPayload, SyncRecord, SyncRecordEntityType } from '../../core/types';
import type { E2eeMeta } from '../cryptoVault';
import {
  E2EE_META_RECORD_ID,
  type ConnectionTestResult,
  type PullResult,
  type SyncAdapter,
} from '../types';

export type FirestoreValue =
  | { stringValue: string }
  | { integerValue: string }
  | { booleanValue: boolean }
  | { nullValue: null };

export interface FirestoreDocument {
  name: string;
  fields: {
    id: { stringValue: string };
    entityType: { stringValue: string };
    updatedAt: { integerValue: string };
    deletedAt: { integerValue: string } | { nullValue: null };
    encrypted: { booleanValue: boolean };
    payload: { stringValue: string };
  };
}

export interface FirebaseAdapterOptions {
  fetchImpl?: typeof fetch;
  pollIntervalMs?: number;
  batchSize?: number;
  now?: () => number;
}

interface FirebaseAdapterConfig {
  projectId: string;
  apiKey: string;
  email?: string;
  password?: string;
}

interface FirebaseAuthState {
  idToken: string;
  refreshToken: string;
  localId: string;
  expiresAt: number;
}

const IDENTITY_TOOLKIT_SIGN_IN_URL =
  'https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword';
const SECURE_TOKEN_URL = 'https://securetoken.googleapis.com/v1/token';
const FIRESTORE_API_BASE = 'https://firestore.googleapis.com/v1';

const DEFAULT_POLL_INTERVAL_MS = 15_000;
const DEFAULT_BATCH_SIZE = 500;
const TOKEN_REFRESH_MARGIN_MS = 60_000;
const VAULT_FIELD_PATHS = [
  'id',
  'entityType',
  'updatedAt',
  'deletedAt',
  'encrypted',
  'payload',
] as const;

export function buildFirestoreDocumentPath(
  projectId: string,
  uid: string,
  recordId: string,
): string {
  return `projects/${projectId}/databases/(default)/documents/users/${encodeURIComponent(
    uid,
  )}/vault_records/${encodeURIComponent(recordId)}`;
}

export function encodeSyncRecordToFirestoreDocument(
  projectId: string,
  uid: string,
  record: SyncRecord,
): FirestoreDocument {
  return {
    name: buildFirestoreDocumentPath(projectId, uid, record.id),
    fields: {
      id: { stringValue: record.id },
      entityType: { stringValue: record.entityType },
      updatedAt: { integerValue: String(Math.trunc(record.updatedAt)) },
      deletedAt:
        record.deletedAt === null
          ? { nullValue: null }
          : { integerValue: String(Math.trunc(record.deletedAt)) },
      encrypted: { booleanValue: Boolean(record.encrypted) },
      payload: { stringValue: record.payload },
    },
  };
}

export function decodeFirestoreDocumentToSyncRecord(doc: FirestoreDocument): SyncRecord {
  const fields = doc.fields;
  const updatedAt = Number(fields.updatedAt?.integerValue ?? '0');

  let deletedAt: number | null = null;
  if (fields.deletedAt && 'integerValue' in fields.deletedAt) {
    const parsed = Number(fields.deletedAt.integerValue);
    deletedAt = Number.isFinite(parsed) ? parsed : null;
  }

  return {
    id: fields.id.stringValue,
    entityType: fields.entityType.stringValue as SyncRecordEntityType,
    updatedAt: Number.isFinite(updatedAt) ? updatedAt : 0,
    deletedAt,
    encrypted: Boolean(fields.encrypted?.booleanValue),
    payload: fields.payload?.stringValue ?? '',
  };
}

function parseNumericCursor(cursor: string | null): number {
  if (!cursor) {
    return 0;
  }
  const parsed = Number.parseInt(cursor, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

async function readErrorMessage(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as {
      error?: { message?: string } | string;
    };
    if (typeof body.error === 'string') {
      return body.error;
    }
    if (body.error?.message) {
      return body.error.message;
    }
  } catch {
    // Fallback to HTTP status text below
  }
  return `HTTP ${response.status} ${response.statusText}`.trim();
}

/**
 * BYOB Cloud SyncAdapter backed by the user's own Firebase project using pure
 * Identity Toolkit REST + Firestore REST API (zero Firebase JS SDK, MV3 CSP safe).
 */
export class FirebaseAdapter implements SyncAdapter {
  readonly driverId = 'firebase' as const;

  private readonly fetchImpl: typeof fetch;
  private readonly pollIntervalMs: number;
  private readonly batchSize: number;
  private readonly now: () => number;

  private config: FirebaseAdapterConfig | null = null;
  private auth: FirebaseAuthState | null = null;
  private lastPulledCursor: string | null = null;

  constructor(options: FirebaseAdapterOptions = {}) {
    this.fetchImpl = options.fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
    this.pollIntervalMs =
      options.pollIntervalMs && options.pollIntervalMs > 0
        ? Math.floor(options.pollIntervalMs)
        : DEFAULT_POLL_INTERVAL_MS;
    this.batchSize =
      options.batchSize && options.batchSize > 0
        ? Math.min(DEFAULT_BATCH_SIZE, Math.floor(options.batchSize))
        : DEFAULT_BATCH_SIZE;
    this.now = options.now ?? (() => Date.now());
  }

  async configure(config: Record<string, string>): Promise<void> {
    const projectId = (config.projectId ?? '').trim();
    const apiKey = (config.apiKey ?? '').trim();

    if (!projectId) {
      throw new Error('Configuração Firebase inválida: campo "projectId" é obrigatório.');
    }
    if (!apiKey) {
      throw new Error('Configuração Firebase inválida: campo "apiKey" é obrigatório.');
    }

    this.config = {
      projectId,
      apiKey,
      email: config.email?.trim() || undefined,
      password: config.password || undefined,
    };

    const idToken = (config.idToken ?? '').trim();
    const refreshToken = (config.refreshToken ?? '').trim();
    const localId = (config.localId ?? '').trim();
    const parsedExpiresAt = config.expiresAt ? Number.parseInt(config.expiresAt, 10) : 0;

    if (idToken || refreshToken) {
      this.auth = {
        idToken,
        refreshToken,
        localId,
        expiresAt: Number.isFinite(parsedExpiresAt) ? parsedExpiresAt : 0,
      };
    } else {
      this.auth = null;
    }

    this.lastPulledCursor = null;
  }

  private requireConfig(): FirebaseAdapterConfig {
    if (!this.config) {
      throw new Error('FirebaseAdapter não configurado. Chame configure() primeiro.');
    }
    return this.config;
  }

  private async signInWithPassword(email: string, password: string): Promise<FirebaseAuthState> {
    const { apiKey } = this.requireConfig();
    const url = `${IDENTITY_TOOLKIT_SIGN_IN_URL}?key=${encodeURIComponent(apiKey)}`;

    const response = await this.fetchImpl(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email,
        password,
        returnSecureToken: true,
      }),
    });

    if (!response.ok) {
      const msg = await readErrorMessage(response);
      throw new Error(`Falha no login Firebase: ${msg}`);
    }

    const data = (await response.json()) as {
      idToken: string;
      refreshToken: string;
      localId: string;
      expiresIn?: string;
    };

    const expiresInSec = Number.parseInt(data.expiresIn ?? '3600', 10);
    const ttlMs = Number.isFinite(expiresInSec) && expiresInSec > 0 ? expiresInSec * 1000 : 3_600_000;

    this.auth = {
      idToken: data.idToken,
      refreshToken: data.refreshToken,
      localId: data.localId,
      expiresAt: this.now() + ttlMs,
    };
    return this.auth;
  }

  private async refreshIdToken(): Promise<FirebaseAuthState> {
    const { apiKey } = this.requireConfig();
    const refreshToken = this.auth?.refreshToken;
    if (!refreshToken) {
      throw new Error('Refresh token Firebase ausente para renovação automática.');
    }

    const url = `${SECURE_TOKEN_URL}?key=${encodeURIComponent(apiKey)}`;
    const body = new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
    }).toString();

    const response = await this.fetchImpl(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
    });

    if (!response.ok) {
      const msg = await readErrorMessage(response);
      throw new Error(`Falha ao renovar token Firebase: ${msg}`);
    }

    const data = (await response.json()) as {
      id_token: string;
      refresh_token?: string;
      user_id?: string;
      expires_in?: string;
    };

    const expiresInSec = Number.parseInt(data.expires_in ?? '3600', 10);
    const ttlMs = Number.isFinite(expiresInSec) && expiresInSec > 0 ? expiresInSec * 1000 : 3_600_000;

    this.auth = {
      idToken: data.id_token,
      refreshToken: data.refresh_token ?? refreshToken,
      localId: data.user_id ?? this.auth?.localId ?? '',
      expiresAt: this.now() + ttlMs,
    };
    return this.auth;
  }

  private async ensureAuthenticated(): Promise<FirebaseAuthState> {
    const config = this.requireConfig();

    if (this.auth) {
      const isExpiringSoon =
        this.auth.expiresAt > 0 && this.now() >= this.auth.expiresAt - TOKEN_REFRESH_MARGIN_MS;

      if ((!this.auth.idToken || isExpiringSoon) && this.auth.refreshToken) {
        return this.refreshIdToken();
      }
      if (this.auth.idToken && this.auth.localId) {
        return this.auth;
      }
    }

    if (config.email && config.password) {
      return this.signInWithPassword(config.email, config.password);
    }

    throw new Error(
      'Sessão Firebase ausente. Forneça email/password ou idToken/refreshToken/localId.',
    );
  }

  private async firestoreRequest(
    url: string,
    init: RequestInit,
  ): Promise<Response> {
    const auth = await this.ensureAuthenticated();

    const doFetch = (token: string) =>
      this.fetchImpl(url, {
        ...init,
        headers: {
          'Content-Type': 'application/json',
          ...(init.headers as Record<string, string> | undefined),
          Authorization: `Bearer ${token}`,
        },
      });

    let response = await doFetch(auth.idToken);

    if (response.status === 401 && this.auth?.refreshToken) {
      const refreshed = await this.refreshIdToken();
      response = await doFetch(refreshed.idToken);
    }

    return response;
  }

  async testConnection(): Promise<ConnectionTestResult> {
    const startedAt = this.now();
    try {
      const { projectId } = this.requireConfig();
      const auth = await this.ensureAuthenticated();
      const url = `${FIRESTORE_API_BASE}/projects/${encodeURIComponent(
        projectId,
      )}/databases/(default)/documents/users/${encodeURIComponent(
        auth.localId,
      )}/vault_records?pageSize=1`;

      const response = await this.firestoreRequest(url, { method: 'GET' });
      const latencyMs = Math.max(0, this.now() - startedAt);

      if (!response.ok) {
        return {
          ok: false,
          latencyMs,
          error: await readErrorMessage(response),
        };
      }

      return {
        ok: true,
        latencyMs,
        message: 'Conectado ao Firebase Firestore com sucesso.',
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

    const { projectId } = this.requireConfig();
    const auth = await this.ensureAuthenticated();
    const commitUrl = `${FIRESTORE_API_BASE}/projects/${encodeURIComponent(
      projectId,
    )}/databases/(default)/documents:commit`;

    for (let offset = 0; offset < records.length; offset += this.batchSize) {
      const slice = records.slice(offset, offset + this.batchSize);
      const writes = slice.map((record) => ({
        update: encodeSyncRecordToFirestoreDocument(projectId, auth.localId, record),
        updateMask: {
          fieldPaths: [...VAULT_FIELD_PATHS],
        },
      }));

      const response = await this.firestoreRequest(commitUrl, {
        method: 'POST',
        body: JSON.stringify({ writes }),
      });

      if (!response.ok) {
        const msg = await readErrorMessage(response);
        throw new Error(`Erro ao enviar deltas para o Firebase Firestore: ${msg}`);
      }
    }
  }

  async pullDeltas(sinceCursor: string | null): Promise<PullResult> {
    const { projectId } = this.requireConfig();
    const auth = await this.ensureAuthenticated();
    const sinceMs = parseNumericCursor(sinceCursor);

    const queryUrl = `${FIRESTORE_API_BASE}/projects/${encodeURIComponent(
      projectId,
    )}/databases/(default)/documents/users/${encodeURIComponent(auth.localId)}:runQuery`;

    const response = await this.firestoreRequest(queryUrl, {
      method: 'POST',
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId: 'vault_records' }],
          where: {
            fieldFilter: {
              field: { fieldPath: 'updatedAt' },
              op: 'GREATER_THAN_OR_EQUAL',
              value: { integerValue: String(sinceMs) },
            },
          },
          orderBy: [
            {
              field: { fieldPath: 'updatedAt' },
              direction: 'ASCENDING',
            },
          ],
        },
      }),
    });

    if (!response.ok) {
      const msg = await readErrorMessage(response);
      throw new Error(`Erro ao consultar deltas no Firebase Firestore: ${msg}`);
    }

    const rows = (await response.json()) as Array<{ document?: FirestoreDocument }>;
    const records: SyncRecord[] = [];
    let maxUpdatedAt = sinceMs;

    for (const row of rows) {
      if (!row.document || !row.document.fields) {
        continue;
      }
      const record = decodeFirestoreDocumentToSyncRecord(row.document);
      records.push(record);
      if (record.updatedAt > maxUpdatedAt) {
        maxUpdatedAt = record.updatedAt;
      }
    }

    const nextCursor = maxUpdatedAt > 0 ? String(maxUpdatedAt) : sinceCursor;
    this.lastPulledCursor = nextCursor;

    return {
      records,
      nextCursor,
      hasMore: false,
    };
  }

  subscribe(onRemoteChange: (records: SyncRecord[]) => void): () => void {
    this.requireConfig();
    let stopped = false;
    let inFlight = false;
    let cursor = this.lastPulledCursor;
    const seenFingerprints = new Map<string, string>();

    const pollOnce = async () => {
      if (stopped || inFlight) {
        return;
      }
      inFlight = true;
      try {
        const result = await this.pullDeltas(cursor);
        if (stopped) {
          return;
        }
        cursor = result.nextCursor;

        const changed: SyncRecord[] = [];
        for (const record of result.records) {
          const key = `${record.entityType}:${record.id}`;
          const fingerprint = `${record.updatedAt}:${record.deletedAt ?? 'null'}:${record.payload}`;
          if (seenFingerprints.get(key) !== fingerprint) {
            seenFingerprints.set(key, fingerprint);
            changed.push(record);
          }
        }

        if (changed.length > 0 && !stopped) {
          onRemoteChange(changed);
        }
      } catch {
        // Polling silently retries on the next interval
      } finally {
        inFlight = false;
      }
    };

    const timer = globalThis.setInterval(() => {
      void pollOnce();
    }, this.pollIntervalMs);

    return () => {
      stopped = true;
      globalThis.clearInterval(timer);
    };
  }

  exportPairingConfig(): PairingPayload {
    const config = this.requireConfig();

    // SECURITY: NEVER include email, password, idToken, refreshToken, localId, or E2EE passphrase
    return {
      v: 2,
      driver: 'firebase',
      config: {
        projectId: config.projectId,
        apiKey: config.apiKey,
      },
    };
  }

  async fetchE2eeMeta(): Promise<E2eeMeta | null> {
    const { projectId } = this.requireConfig();
    const auth = await this.ensureAuthenticated();
    const docPath = buildFirestoreDocumentPath(projectId, auth.localId, E2EE_META_RECORD_ID);
    const url = `${FIRESTORE_API_BASE}/${docPath}`;

    const response = await this.firestoreRequest(url, { method: 'GET' });
    if (response.status === 404) {
      return null;
    }
    if (!response.ok) {
      const msg = await readErrorMessage(response);
      throw new Error(`Erro ao carregar metadados E2EE do Firebase: ${msg}`);
    }

    const doc = (await response.json()) as FirestoreDocument;
    const record = decodeFirestoreDocumentToSyncRecord(doc);
    if (record.deletedAt !== null) {
      return null;
    }
    return JSON.parse(record.payload) as E2eeMeta;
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
