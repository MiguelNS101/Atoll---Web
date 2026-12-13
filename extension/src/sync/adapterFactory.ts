import type { PairingDriver, PairingPayload } from '../core/types';
import { FirebaseAdapter } from './adapters/firebaseAdapter';
import { GistAdapter } from './adapters/gistAdapter';
import { LanSyncAdapter } from './adapters/lanSyncAdapter';
import { SupabaseAdapter } from './adapters/supabaseAdapter';
import { base64ToBytes, bytesToBase64 } from './cryptoVault';
import type { SyncAdapter, SyncDriverId } from './types';

const VALID_PAIRING_DRIVERS: ReadonlySet<string> = new Set<PairingDriver>([
  'lan',
  'supabase',
  'firebase',
  'gist',
]);

/**
 * Forbidden secret keys that must NEVER appear inside an `atoll://pair` URI payload.
 */
const FORBIDDEN_PAIRING_KEY_PATTERN =
  /^(pass(word|phrase)|token|access_?token|refresh_?token|id_?token|pin|auth_?pin|secret.*|e2ee.*|encryption.*key|master.*key)$/i;

const REQUIRED_PAIRING_KEYS: Record<PairingDriver, readonly string[]> = {
  lan: ['baseUrl'],
  supabase: ['url', 'anonKey'],
  firebase: ['projectId', 'apiKey'],
  gist: ['gistId'],
};

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder('utf-8', { fatal: true });

function utf8ToBase64Url(input: string): string {
  const bytes = textEncoder.encode(input);
  return bytesToBase64(bytes)
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function base64UrlToUtf8(base64Url: string): string {
  const trimmed = base64Url.trim();
  if (!trimmed || !/^[A-Za-z0-9_-]+$/.test(trimmed)) {
    throw new Error('Codificação Base64URL inválida no URI de pareamento.');
  }
  const paddedLength = trimmed.length + ((4 - (trimmed.length % 4)) % 4);
  const standardBase64 = trimmed
    .replace(/-/g, '+')
    .replace(/_/g, '/')
    .padEnd(paddedLength, '=');

  const bytes = base64ToBytes(standardBase64);
  return textDecoder.decode(bytes);
}

function validatePairingPayload(payload: PairingPayload): void {
  if (!payload || typeof payload !== 'object') {
    throw new Error('Payload de pareamento inválido.');
  }
  if (payload.v !== 2) {
    throw new Error(`Versão de pareamento não suportada: ${String((payload as { v?: unknown }).v)}.`);
  }
  if (!VALID_PAIRING_DRIVERS.has(payload.driver)) {
    throw new Error(`Driver de pareamento desconhecido: ${String(payload.driver)}.`);
  }
  if (!payload.config || typeof payload.config !== 'object' || Array.isArray(payload.config)) {
    throw new Error('Campo "config" do payload de pareamento é obrigatório.');
  }

  for (const [key, value] of Object.entries(payload.config)) {
    if (FORBIDDEN_PAIRING_KEY_PATTERN.test(key)) {
      throw new Error(
        `Chave sensível proibida no payload de pareamento: "${key}". Credenciais e senhas nunca devem ser exportadas.`,
      );
    }
    if (typeof value !== 'string' || value.trim().length === 0) {
      throw new Error(`Valor inválido para chave "${key}" no payload de pareamento.`);
    }
  }

  for (const requiredKey of REQUIRED_PAIRING_KEYS[payload.driver]) {
    if (!payload.config[requiredKey] || payload.config[requiredKey].trim().length === 0) {
      throw new Error(
        `Configuração de pareamento incompleta para driver "${payload.driver}": campo "${requiredKey}" ausente.`,
      );
    }
  }
}

/**
 * Instantiates and configures the concrete SyncAdapter matching driverId.
 */
export async function createSyncAdapter(
  driverId: Exclude<SyncDriverId, 'none'>,
  config: Record<string, string>,
): Promise<SyncAdapter> {
  let adapter: SyncAdapter;

  switch (driverId) {
    case 'lan':
      adapter = new LanSyncAdapter();
      break;
    case 'supabase':
      adapter = new SupabaseAdapter();
      break;
    case 'firebase':
      adapter = new FirebaseAdapter();
      break;
    case 'gist':
      adapter = new GistAdapter();
      break;
    default: {
      const exhaustive: never = driverId;
      throw new Error(`Driver de sincronização não suportado: ${String(exhaustive)}`);
    }
  }

  await adapter.configure(config);
  return adapter;
}

/**
 * Encodes a validated v2 PairingPayload into `atoll://pair?v=2&d=<driver>&cfg=<base64url>`.
 */
export function encodePairingUri(payload: PairingPayload): string {
  validatePairingPayload(payload);
  const encodedCfg = utf8ToBase64Url(JSON.stringify(payload.config));
  return `atoll://pair?v=2&d=${encodeURIComponent(payload.driver)}&cfg=${encodedCfg}`;
}

/**
 * Parses and strictly validates an `atoll://pair?v=2&d=<driver>&cfg=<base64url>` URI.
 */
export function decodePairingUri(uri: string): PairingPayload {
  const trimmed = uri.trim();
  if (!trimmed.toLowerCase().startsWith('atoll://pair')) {
    throw new Error('URI de pareamento inválido: deve iniciar com "atoll://pair".');
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(trimmed);
  } catch {
    throw new Error('Formato de URI de pareamento inválido.');
  }

  if (parsedUrl.protocol !== 'atoll:' || parsedUrl.hostname !== 'pair') {
    throw new Error('URI de pareamento inválido: esquema ou host incorreto.');
  }

  const versionParam = parsedUrl.searchParams.get('v');
  if (versionParam !== '2') {
    throw new Error(`Versão de pareamento não suportada: "${versionParam ?? ''}".`);
  }

  const driverParam = parsedUrl.searchParams.get('d') ?? '';
  if (!VALID_PAIRING_DRIVERS.has(driverParam)) {
    throw new Error(`Driver de pareamento desconhecido: "${driverParam}".`);
  }

  const cfgParam = parsedUrl.searchParams.get('cfg');
  if (!cfgParam) {
    throw new Error('Parâmetro "cfg" ausente no URI de pareamento.');
  }

  let parsedConfig: unknown;
  try {
    const jsonText = base64UrlToUtf8(cfgParam);
    parsedConfig = JSON.parse(jsonText);
  } catch (err) {
    if (err instanceof Error && err.message.includes('Base64URL')) {
      throw err;
    }
    throw new Error('JSON de configuração corrompido no URI de pareamento.');
  }

  if (!parsedConfig || typeof parsedConfig !== 'object' || Array.isArray(parsedConfig)) {
    throw new Error('Configuração de pareamento deve ser um objeto JSON.');
  }

  const payload: PairingPayload = {
    v: 2,
    driver: driverParam as PairingDriver,
    config: parsedConfig as Record<string, string>,
  };

  validatePairingPayload(payload);
  return payload;
}
