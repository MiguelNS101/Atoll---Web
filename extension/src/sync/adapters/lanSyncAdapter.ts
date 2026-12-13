import type { PairingPayload, SyncRecord } from '../../core/types';
import type { E2eeMeta } from '../cryptoVault';
import {
  E2EE_META_RECORD_ID,
  type ConnectionTestResult,
  type PullResult,
  type SyncAdapter,
} from '../types';

export interface LanServerMeta {
  version?: number;
  deviceName?: string;
  pinRequired: boolean;
  [key: string]: unknown;
}

export interface TransferFileMeta {
  name: string;
  size: number;
  modified: number;
}

export interface UploadFileInput {
  name: string;
  data: Blob | ArrayBuffer | Uint8Array;
}

export interface WebSocketLike {
  readyState: number;
  onopen: ((event?: unknown) => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onerror: ((event?: unknown) => void) | null;
  onclose: ((event?: unknown) => void) | null;
  close(code?: number, reason?: string): void;
}

export type WebSocketFactory = (url: string) => WebSocketLike;

export interface LanSyncAdapterOptions {
  fetchImpl?: typeof fetch;
  webSocketFactory?: WebSocketFactory;
  reconnectBaseDelayMs?: number;
  reconnectMaxDelayMs?: number;
  now?: () => number;
}

interface LanAdapterConfig {
  baseUrl: string;
  pin?: string;
}

const DEFAULT_RECONNECT_BASE_MS = 1_000;
const DEFAULT_RECONNECT_MAX_MS = 30_000;

function validateAndNormalizeBaseUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim().replace(/\/+$/, '');
  if (!trimmed) {
    throw new Error('Configuração LAN inválida: campo "baseUrl" é obrigatório.');
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`URL do servidor LAN inválida: "${rawUrl}".`);
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(
      `Protocolo não suportado para servidor LAN: "${parsed.protocol}" (use http:// ou https://).`,
    );
  }

  return trimmed;
}

function toWebSocketBaseUrl(httpBaseUrl: string): string {
  if (httpBaseUrl.startsWith('https://')) {
    return `wss://${httpBaseUrl.slice('https://'.length)}`;
  }
  return `ws://${httpBaseUrl.slice('http://'.length)}`;
}

async function readLanError(response: Response): Promise<string> {
  if (response.status === 401) {
    return 'PIN inválido ou ausente (HTTP 401).';
  }
  try {
    const body = (await response.json()) as { error?: string; message?: string };
    if (body?.error) {
      return body.error;
    }
    if (body?.message) {
      return body.message;
    }
  } catch {
    // Ignore non-JSON error body
  }
  return `HTTP ${response.status} ${response.statusText}`.trim();
}

function defaultWebSocketFactory(url: string): WebSocketLike {
  if (typeof globalThis.WebSocket === 'undefined') {
    throw new Error('WebSocket não disponível neste ambiente.');
  }
  return new globalThis.WebSocket(url) as unknown as WebSocketLike;
}

/**
 * Local Network / Tailscale SyncAdapter & File Hub client aligned 1:1 with
 * Atoll's `/api/v2/*` server contract (HTTP + WebSocket push + PIN auth).
 */
export class LanSyncAdapter implements SyncAdapter {
  readonly driverId = 'lan' as const;

  private readonly fetchImpl: typeof fetch;
  private readonly webSocketFactory: WebSocketFactory;
  private readonly reconnectBaseDelayMs: number;
  private readonly reconnectMaxDelayMs: number;
  private readonly now: () => number;

  private config: LanAdapterConfig | null = null;

  constructor(options: LanSyncAdapterOptions = {}) {
    this.fetchImpl = options.fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
    this.webSocketFactory = options.webSocketFactory ?? defaultWebSocketFactory;
    this.reconnectBaseDelayMs =
      options.reconnectBaseDelayMs && options.reconnectBaseDelayMs > 0
        ? Math.floor(options.reconnectBaseDelayMs)
        : DEFAULT_RECONNECT_BASE_MS;
    this.reconnectMaxDelayMs =
      options.reconnectMaxDelayMs && options.reconnectMaxDelayMs > 0
        ? Math.floor(options.reconnectMaxDelayMs)
        : DEFAULT_RECONNECT_MAX_MS;
    this.now = options.now ?? (() => Date.now());
  }

  async configure(config: Record<string, string>): Promise<void> {
    const baseUrl = validateAndNormalizeBaseUrl(config.baseUrl ?? '');
    const pin = (config.pin ?? '').trim() || undefined;
    this.config = { baseUrl, pin };
  }

  private requireConfig(): LanAdapterConfig {
    if (!this.config) {
      throw new Error('LanSyncAdapter não configurado. Chame configure() primeiro.');
    }
    return this.config;
  }

  private buildAuthHeaders(extra?: Record<string, string>): Record<string, string> {
    const { pin } = this.requireConfig();
    const headers: Record<string, string> = { ...extra };
    if (pin) {
      headers['x-auth-pin'] = pin;
    }
    return headers;
  }

  async getServerMeta(): Promise<LanServerMeta> {
    const { baseUrl } = this.requireConfig();
    const response = await this.fetchImpl(`${baseUrl}/api/v2/meta`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
    });

    if (!response.ok) {
      const msg = await readLanError(response);
      throw new Error(`Falha ao consultar metadados do servidor LAN: ${msg}`);
    }

    const meta = (await response.json()) as Partial<LanServerMeta>;
    return {
      ...meta,
      pinRequired: Boolean(meta.pinRequired),
    };
  }

  async testConnection(): Promise<ConnectionTestResult> {
    const startedAt = this.now();
    try {
      const { baseUrl } = this.requireConfig();
      const meta = await this.getServerMeta();

      if (meta.pinRequired) {
        const verifyRes = await this.fetchImpl(`${baseUrl}/api/v2/auth/verify`, {
          method: 'POST',
          headers: this.buildAuthHeaders({ Accept: 'application/json' }),
        });
        const latencyMs = Math.max(0, this.now() - startedAt);
        if (!verifyRes.ok) {
          return {
            ok: false,
            latencyMs,
            error: await readLanError(verifyRes),
          };
        }
        return {
          ok: true,
          latencyMs,
          message: meta.deviceName
            ? `Conectado a ${meta.deviceName} (PIN verificado).`
            : 'Conectado ao servidor LAN (PIN verificado).',
        };
      }

      const latencyMs = Math.max(0, this.now() - startedAt);
      return {
        ok: true,
        latencyMs,
        message: meta.deviceName
          ? `Conectado a ${meta.deviceName}.`
          : 'Conectado ao servidor LAN com sucesso.',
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

    const { baseUrl } = this.requireConfig();
    const response = await this.fetchImpl(`${baseUrl}/api/v2/sync/push`, {
      method: 'POST',
      headers: this.buildAuthHeaders({
        'Content-Type': 'application/json',
        Accept: 'application/json',
      }),
      body: JSON.stringify({ records }),
    });

    if (!response.ok) {
      const msg = await readLanError(response);
      throw new Error(`Erro ao enviar deltas ao servidor LAN: ${msg}`);
    }
  }

  async pullDeltas(sinceCursor: string | null): Promise<PullResult> {
    const { baseUrl } = this.requireConfig();
    const since = encodeURIComponent(sinceCursor ?? '0');
    const response = await this.fetchImpl(`${baseUrl}/api/v2/sync/pull?since=${since}`, {
      method: 'GET',
      headers: this.buildAuthHeaders({ Accept: 'application/json' }),
    });

    if (!response.ok) {
      const msg = await readLanError(response);
      throw new Error(`Erro ao buscar deltas do servidor LAN: ${msg}`);
    }

    const data = (await response.json()) as {
      records?: SyncRecord[];
      nextCursor?: string | null;
      hasMore?: boolean;
    };

    return {
      records: Array.isArray(data.records) ? data.records : [],
      nextCursor: data.nextCursor !== undefined ? data.nextCursor : sinceCursor,
      hasMore: Boolean(data.hasMore),
    };
  }

  subscribe(onRemoteChange: (records: SyncRecord[]) => void): () => void {
    const { baseUrl, pin } = this.requireConfig();
    const wsBase = toWebSocketBaseUrl(baseUrl);
    const wsUrl = pin
      ? `${wsBase}/api/v2/ws?pin=${encodeURIComponent(pin)}`
      : `${wsBase}/api/v2/ws`;

    let closed = false;
    let attempt = 0;
    let socket: WebSocketLike | null = null;
    let reconnectTimer: ReturnType<typeof globalThis.setTimeout> | null = null;

    const clearReconnectTimer = () => {
      if (reconnectTimer !== null) {
        globalThis.clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
    };

    const scheduleReconnect = () => {
      if (closed) {
        return;
      }
      clearReconnectTimer();
      const delay = Math.min(
        this.reconnectBaseDelayMs * Math.pow(2, attempt),
        this.reconnectMaxDelayMs,
      );
      attempt += 1;
      reconnectTimer = globalThis.setTimeout(() => {
        reconnectTimer = null;
        if (!closed) {
          connect();
        }
      }, delay);
    };

    const connect = () => {
      if (closed) {
        return;
      }

      let ws: WebSocketLike;
      try {
        ws = this.webSocketFactory(wsUrl);
      } catch {
        scheduleReconnect();
        return;
      }

      socket = ws;

      ws.onopen = () => {
        attempt = 0;
      };

      ws.onmessage = (event) => {
        if (closed || typeof event?.data !== 'string') {
          return;
        }
        try {
          const parsed = JSON.parse(event.data) as {
            type?: string;
            records?: SyncRecord[];
          };
          if (parsed?.type === 'delta' && Array.isArray(parsed.records) && parsed.records.length > 0) {
            onRemoteChange(parsed.records);
          }
        } catch {
          // Ignore non-JSON or unrecognized WS messages
        }
      };

      ws.onerror = () => {
        // Reconnection is handled cleanly in onclose
      };

      ws.onclose = () => {
        if (socket === ws) {
          socket = null;
        }
        if (!closed) {
          scheduleReconnect();
        }
      };
    };

    connect();

    return () => {
      closed = true;
      clearReconnectTimer();
      if (socket) {
        const activeSocket = socket;
        socket = null;
        activeSocket.onopen = null;
        activeSocket.onmessage = null;
        activeSocket.onerror = null;
        activeSocket.onclose = null;
        activeSocket.close(1000, 'unsubscribe');
      }
    };
  }

  async fetchE2eeMeta(): Promise<E2eeMeta | null> {
    const { baseUrl } = this.requireConfig();
    const response = await this.fetchImpl(`${baseUrl}/api/v2/sync/e2ee-meta`, {
      method: 'GET',
      headers: this.buildAuthHeaders({ Accept: 'application/json' }),
    });

    if (response.status === 401) {
      throw new Error(`Erro ao carregar metadados E2EE da LAN: ${await readLanError(response)}`);
    }

    if (response.ok) {
      const body = (await response.json()) as E2eeMeta | { meta?: E2eeMeta | null } | null;
      if (!body) {
        return null;
      }
      if ('meta' in body) {
        return body.meta ?? null;
      }
      if ('v' in body && 'verifier' in body) {
        return body;
      }
      return null;
    }

    if (response.status === 404 || response.status === 405) {
      const pulled = await this.pullDeltas('0');
      const found = pulled.records.find(
        (rec) =>
          rec.id === E2EE_META_RECORD_ID &&
          rec.entityType === 'e2ee_meta' &&
          rec.deletedAt === null,
      );
      return found ? (JSON.parse(found.payload) as E2eeMeta) : null;
    }

    throw new Error(`Erro ao carregar metadados E2EE da LAN: ${await readLanError(response)}`);
  }

  async saveE2eeMeta(meta: E2eeMeta, nowMs: number = this.now()): Promise<void> {
    const { baseUrl } = this.requireConfig();
    const response = await this.fetchImpl(`${baseUrl}/api/v2/sync/e2ee-meta`, {
      method: 'PUT',
      headers: this.buildAuthHeaders({
        'Content-Type': 'application/json',
        Accept: 'application/json',
      }),
      body: JSON.stringify({ meta, updatedAt: nowMs }),
    });

    if (response.ok) {
      return;
    }

    if (response.status === 404 || response.status === 405) {
      await this.pushDeltas([
        {
          id: E2EE_META_RECORD_ID,
          entityType: 'e2ee_meta',
          updatedAt: nowMs,
          deletedAt: null,
          encrypted: false,
          payload: JSON.stringify(meta),
        },
      ]);
      return;
    }

    throw new Error(`Erro ao salvar metadados E2EE na LAN: ${await readLanError(response)}`);
  }

  exportPairingConfig(): PairingPayload {
    const { baseUrl } = this.requireConfig();

    // SECURITY: NEVER include PIN or E2EE passphrase
    return {
      v: 2,
      driver: 'lan',
      config: {
        baseUrl,
      },
    };
  }

  // ---------------------------------------------------------------------------
  // LAN File Transfer Hub Client (/api/v2/files, /api/v2/upload, /api/v2/download)
  // ---------------------------------------------------------------------------

  async listFiles(): Promise<TransferFileMeta[]> {
    const { baseUrl } = this.requireConfig();
    const response = await this.fetchImpl(`${baseUrl}/api/v2/files`, {
      method: 'GET',
      headers: this.buildAuthHeaders({ Accept: 'application/json' }),
    });

    if (!response.ok) {
      const msg = await readLanError(response);
      throw new Error(`Erro ao listar arquivos da LAN: ${msg}`);
    }

    const body = (await response.json()) as TransferFileMeta[] | { files?: TransferFileMeta[] };
    const list = Array.isArray(body) ? body : Array.isArray(body?.files) ? body.files : [];

    return list.map((item) => ({
      name: String(item.name),
      size: Number(item.size),
      modified: Number(item.modified),
    }));
  }

  async uploadFile(file: UploadFileInput): Promise<void> {
    const { baseUrl } = this.requireConfig();
    const trimmedName = file.name.trim();
    if (!trimmedName) {
      throw new Error('Nome do arquivo não pode ser vazio.');
    }

    let bodyPayload: BodyInit;
    if (file.data instanceof Uint8Array) {
      const exactBuffer = new ArrayBuffer(file.data.byteLength);
      new Uint8Array(exactBuffer).set(file.data);
      bodyPayload = exactBuffer;
    } else {
      bodyPayload = file.data;
    }

    const response = await this.fetchImpl(`${baseUrl}/api/v2/upload`, {
      method: 'POST',
      headers: this.buildAuthHeaders({
        'x-file-name': encodeURIComponent(trimmedName),
        'Content-Type': 'application/octet-stream',
      }),
      body: bodyPayload,
    });

    if (!response.ok) {
      const msg = await readLanError(response);
      throw new Error(`Erro ao enviar arquivo "${trimmedName}" para a LAN: ${msg}`);
    }
  }

  async downloadFile(fileName: string): Promise<Uint8Array> {
    const { baseUrl } = this.requireConfig();
    const response = await this.fetchImpl(
      `${baseUrl}/api/v2/download?file=${encodeURIComponent(fileName)}`,
      {
        method: 'GET',
        headers: this.buildAuthHeaders(),
      },
    );

    if (!response.ok) {
      const msg = await readLanError(response);
      throw new Error(`Erro ao baixar arquivo "${fileName}" da LAN: ${msg}`);
    }

    const buffer = await response.arrayBuffer();
    return new Uint8Array(buffer);
  }

  async deleteFile(fileName: string): Promise<void> {
    const { baseUrl } = this.requireConfig();
    const response = await this.fetchImpl(
      `${baseUrl}/api/v2/files?file=${encodeURIComponent(fileName)}`,
      {
        method: 'DELETE',
        headers: this.buildAuthHeaders(),
      },
    );

    if (!response.ok) {
      const msg = await readLanError(response);
      throw new Error(`Erro ao remover arquivo "${fileName}" da LAN: ${msg}`);
    }
  }
}
