import type { PairingPayload, SyncRecord } from '../../core/types';
import type { E2eeMeta } from '../cryptoVault';
import {
  E2EE_META_RECORD_ID,
  type ConnectionTestResult,
  type PullResult,
  type SyncAdapter,
} from '../types';

export type LanEndpointLabel = 'Wi-Fi LAN' | 'Tailscale / Fallback';

export interface LanConnectionStatus {
  connected: boolean;
  endpointLabel: LanEndpointLabel | null;
  activeBaseUrl: string | null;
}

export interface LanSubscribeOptions {
  onConnectionChange?: (status: LanConnectionStatus) => void;
}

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
  reconnectDelaysMs?: readonly number[];
  reconnectBaseDelayMs?: number;
  reconnectMaxDelayMs?: number;
  probeTimeoutMs?: number;
  now?: () => number;
}

interface LanAdapterConfig {
  baseUrl: string;
  fallbackUrl?: string;
  pin?: string;
}

export const DEFAULT_LAN_RECONNECT_DELAYS_MS: readonly number[] = [
  3_000,
  6_000,
  15_000,
  30_000,
];
export const DEFAULT_LAN_PROBE_TIMEOUT_MS = 1_500;
const ENDPOINT_CACHE_TTL_MS = 15_000;
const DEFAULT_RECONNECT_MAX_MS = 30_000;

function validateAndNormalizeUrl(rawUrl: string, fieldName: string): string {
  const trimmed = rawUrl.trim().replace(/\/+$/, '');
  if (!trimmed) {
    throw new Error(`Configuração LAN inválida: campo "${fieldName}" é obrigatório.`);
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`URL do servidor LAN inválida (${fieldName}): "${rawUrl}".`);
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
 * Atoll's `/api/v2/*` server contract (HTTP + WebSocket push + PIN auth),
 * with automatic Wi-Fi LAN -> Tailscale fallback and backoff auto-reconnect.
 */
export class LanSyncAdapter implements SyncAdapter {
  readonly driverId = 'lan' as const;

  private readonly fetchImpl: typeof fetch;
  private readonly webSocketFactory: WebSocketFactory;
  private readonly reconnectDelaysMs: readonly number[] | null;
  private readonly reconnectBaseDelayMs: number | null;
  private readonly reconnectMaxDelayMs: number;
  private readonly probeTimeoutMs: number;
  private readonly now: () => number;

  private config: LanAdapterConfig | null = null;
  private resolvedBaseUrl: string | null = null;
  private endpointLabel: LanEndpointLabel = 'Wi-Fi LAN';
  private endpointResolvedAt = 0;

  constructor(options: LanSyncAdapterOptions = {}) {
    this.fetchImpl = options.fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
    this.webSocketFactory = options.webSocketFactory ?? defaultWebSocketFactory;

    if (options.reconnectDelaysMs && options.reconnectDelaysMs.length > 0) {
      this.reconnectDelaysMs = options.reconnectDelaysMs.map((d) => Math.max(50, Math.floor(d)));
      this.reconnectBaseDelayMs = null;
    } else if (options.reconnectBaseDelayMs && options.reconnectBaseDelayMs > 0) {
      this.reconnectDelaysMs = null;
      this.reconnectBaseDelayMs = Math.floor(options.reconnectBaseDelayMs);
    } else {
      this.reconnectDelaysMs = DEFAULT_LAN_RECONNECT_DELAYS_MS;
      this.reconnectBaseDelayMs = null;
    }

    this.reconnectMaxDelayMs =
      options.reconnectMaxDelayMs && options.reconnectMaxDelayMs > 0
        ? Math.floor(options.reconnectMaxDelayMs)
        : DEFAULT_RECONNECT_MAX_MS;

    this.probeTimeoutMs =
      options.probeTimeoutMs && options.probeTimeoutMs > 0
        ? Math.floor(options.probeTimeoutMs)
        : DEFAULT_LAN_PROBE_TIMEOUT_MS;

    this.now = options.now ?? (() => Date.now());
  }

  get activeEndpointLabel(): LanEndpointLabel {
    return this.endpointLabel;
  }

  get activeBaseUrl(): string | null {
    return this.resolvedBaseUrl ?? this.config?.baseUrl ?? null;
  }

  async configure(config: Record<string, string>): Promise<void> {
    const baseUrl = validateAndNormalizeUrl(config.baseUrl ?? '', 'baseUrl');
    const rawFallback = (config.fallbackUrl ?? '').trim();
    const fallbackUrl =
      rawFallback.length > 0
        ? validateAndNormalizeUrl(rawFallback, 'fallbackUrl')
        : undefined;
    const pin = (config.pin ?? '').trim() || undefined;

    this.config = {
      baseUrl,
      fallbackUrl: fallbackUrl && fallbackUrl !== baseUrl ? fallbackUrl : undefined,
      pin,
    };
    this.resolvedBaseUrl = baseUrl;
    this.endpointLabel = 'Wi-Fi LAN';
    this.endpointResolvedAt = 0;
  }

  private requireConfig(): LanAdapterConfig {
    if (!this.config) {
      throw new Error('LanSyncAdapter não configurado. Chame configure() primeiro.');
    }
    return this.config;
  }

  private computeReconnectDelay(attempt: number): number {
    if (this.reconnectDelaysMs && this.reconnectDelaysMs.length > 0) {
      const idx = Math.min(attempt, this.reconnectDelaysMs.length - 1);
      return this.reconnectDelaysMs[idx];
    }
    const base = this.reconnectBaseDelayMs ?? DEFAULT_LAN_RECONNECT_DELAYS_MS[0];
    return Math.min(base * Math.pow(2, attempt), this.reconnectMaxDelayMs);
  }

  private async probeMetaEndpoint(targetBaseUrl: string): Promise<boolean> {
    const controller =
      typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller
      ? globalThis.setTimeout(() => {
          controller.abort();
        }, this.probeTimeoutMs)
      : null;

    try {
      const response = await this.fetchImpl(`${targetBaseUrl}/api/v2/meta`, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        ...(controller ? { signal: controller.signal } : {}),
      });
      return response.ok;
    } catch {
      return false;
    } finally {
      if (timer !== null) {
        globalThis.clearTimeout(timer);
      }
    }
  }

  /**
   * Probes `${baseUrl}/api/v2/meta` with a short timeout (1500ms).
   * If primary Wi-Fi LAN is unreachable and `fallbackUrl` is configured,
   * automatically switches to `fallbackUrl` (`Tailscale / Fallback`).
   */
  async resolveActiveBaseUrl(forceProbe: boolean = false): Promise<string> {
    const { baseUrl, fallbackUrl } = this.requireConfig();

    if (!fallbackUrl) {
      this.resolvedBaseUrl = baseUrl;
      this.endpointLabel = 'Wi-Fi LAN';
      return baseUrl;
    }

    const nowMs = this.now();
    if (
      !forceProbe &&
      this.resolvedBaseUrl &&
      this.endpointResolvedAt > 0 &&
      nowMs - this.endpointResolvedAt < ENDPOINT_CACHE_TTL_MS
    ) {
      return this.resolvedBaseUrl;
    }

    const primaryAlive = await this.probeMetaEndpoint(baseUrl);
    if (primaryAlive) {
      this.resolvedBaseUrl = baseUrl;
      this.endpointLabel = 'Wi-Fi LAN';
      this.endpointResolvedAt = this.now();
      return baseUrl;
    }

    this.resolvedBaseUrl = fallbackUrl;
    this.endpointLabel = 'Tailscale / Fallback';
    this.endpointResolvedAt = this.now();
    return fallbackUrl;
  }

  private async fetchWithActiveEndpoint(
    path: string,
    init: RequestInit,
    forceProbe: boolean = false,
  ): Promise<Response> {
    const config = this.requireConfig();
    const initialBaseUrl = await this.resolveActiveBaseUrl(forceProbe);

    try {
      return await this.fetchImpl(`${initialBaseUrl}${path}`, init);
    } catch (err) {
      // If cached Wi-Fi LAN fails mid-session and fallbackUrl exists, fail over once immediately
      if (config.fallbackUrl && initialBaseUrl === config.baseUrl) {
        this.resolvedBaseUrl = config.fallbackUrl;
        this.endpointLabel = 'Tailscale / Fallback';
        this.endpointResolvedAt = this.now();
        return this.fetchImpl(`${config.fallbackUrl}${path}`, init);
      }
      throw err;
    }
  }

  private buildAuthHeaders(extra?: Record<string, string>): Record<string, string> {
    const { pin } = this.requireConfig();
    const headers: Record<string, string> = { ...extra };
    if (pin) {
      headers['x-auth-pin'] = pin;
    }
    return headers;
  }

  async getServerMeta(forceProbe: boolean = false): Promise<LanServerMeta> {
    const response = await this.fetchWithActiveEndpoint(
      '/api/v2/meta',
      {
        method: 'GET',
        headers: { Accept: 'application/json' },
      },
      forceProbe,
    );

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
      const meta = await this.getServerMeta(true);
      const activeBaseUrl = this.resolvedBaseUrl ?? this.requireConfig().baseUrl;
      const endpointSuffix = this.config?.fallbackUrl ? ` (${this.endpointLabel})` : '';

      if (meta.pinRequired) {
        const verifyRes = await this.fetchImpl(`${activeBaseUrl}/api/v2/auth/verify`, {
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
            ? `Conectado a ${meta.deviceName}${endpointSuffix} (PIN verificado).`
            : `Conectado ao servidor LAN${endpointSuffix} (PIN verificado).`,
        };
      }

      const latencyMs = Math.max(0, this.now() - startedAt);
      return {
        ok: true,
        latencyMs,
        message: meta.deviceName
          ? `Conectado a ${meta.deviceName}${endpointSuffix}.`
          : `Conectado ao servidor LAN${endpointSuffix} com sucesso.`,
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

    const response = await this.fetchWithActiveEndpoint('/api/v2/sync/push', {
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
    const since = encodeURIComponent(sinceCursor ?? '0');
    const response = await this.fetchWithActiveEndpoint(`/api/v2/sync/pull?since=${since}`, {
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

  subscribe(
    onRemoteChange: (records: SyncRecord[]) => void,
    options?: LanSubscribeOptions,
  ): () => void {
    const config = this.requireConfig();
    const { pin } = config;
    const onConnectionChange = options?.onConnectionChange;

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
      const delay = this.computeReconnectDelay(attempt);
      attempt += 1;
      reconnectTimer = globalThis.setTimeout(() => {
        reconnectTimer = null;
        if (!closed) {
          void resolveAndConnect(true);
        }
      }, delay);
    };

    const openSocketForBaseUrl = (targetBaseUrl: string) => {
      if (closed) {
        return;
      }

      const wsBase = toWebSocketBaseUrl(targetBaseUrl);
      const wsUrl = pin
        ? `${wsBase}/api/v2/ws?pin=${encodeURIComponent(pin)}`
        : `${wsBase}/api/v2/ws`;

      let ws: WebSocketLike;
      try {
        ws = this.webSocketFactory(wsUrl);
      } catch {
        onConnectionChange?.({
          connected: false,
          endpointLabel: this.endpointLabel,
          activeBaseUrl: targetBaseUrl,
        });
        scheduleReconnect();
        return;
      }

      socket = ws;

      ws.onopen = () => {
        if (closed) {
          return;
        }
        attempt = 0;
        onConnectionChange?.({
          connected: true,
          endpointLabel: this.endpointLabel,
          activeBaseUrl: targetBaseUrl,
        });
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
          onConnectionChange?.({
            connected: false,
            endpointLabel: this.endpointLabel,
            activeBaseUrl: targetBaseUrl,
          });
          scheduleReconnect();
        }
      };
    };

    const resolveAndConnect = async (forceProbe: boolean) => {
      if (closed) {
        return;
      }
      try {
        const activeUrl = await this.resolveActiveBaseUrl(forceProbe);
        if (!closed) {
          openSocketForBaseUrl(activeUrl);
        }
      } catch {
        if (!closed) {
          onConnectionChange?.({
            connected: false,
            endpointLabel: this.endpointLabel,
            activeBaseUrl: this.activeBaseUrl,
          });
          scheduleReconnect();
        }
      }
    };

    // Fast synchronous path when no fallbackUrl is configured; async probe when fallbackUrl exists
    if (!config.fallbackUrl) {
      openSocketForBaseUrl(config.baseUrl);
    } else {
      void resolveAndConnect(true);
    }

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
    const response = await this.fetchWithActiveEndpoint('/api/v2/sync/e2ee-meta', {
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
    const response = await this.fetchWithActiveEndpoint('/api/v2/sync/e2ee-meta', {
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
    const { baseUrl, fallbackUrl } = this.requireConfig();

    // SECURITY: NEVER include PIN or E2EE passphrase
    return {
      v: 2,
      driver: 'lan',
      config: {
        baseUrl,
        ...(fallbackUrl ? { fallbackUrl } : {}),
      },
    };
  }

  // ---------------------------------------------------------------------------
  // LAN File Transfer Hub Client (/api/v2/files, /api/v2/upload, /api/v2/download)
  // ---------------------------------------------------------------------------

  async listFiles(): Promise<TransferFileMeta[]> {
    const response = await this.fetchWithActiveEndpoint('/api/v2/files', {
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

    const response = await this.fetchWithActiveEndpoint('/api/v2/upload', {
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
    const response = await this.fetchWithActiveEndpoint(
      `/api/v2/download?file=${encodeURIComponent(fileName)}`,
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
    const response = await this.fetchWithActiveEndpoint(
      `/api/v2/files?file=${encodeURIComponent(fileName)}`,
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
