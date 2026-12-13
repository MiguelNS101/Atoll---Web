import type { CryptoEnvelope } from '../core/types';

export const E2EE_VERSION = 1 as const;
export const PBKDF2_ITERATIONS = 600_000;
export const SALT_BYTES = 16;
export const IV_BYTES = 12;
export const VERIFIER_SENTINEL = 'atoll-e2ee-v1';

export interface E2eeMeta {
  v: typeof E2EE_VERSION;
  kdf: 'PBKDF2-SHA256';
  iterations: number;
  salt: string;
  verifier: CryptoEnvelope;
}

export class E2eeDecryptionError extends Error {
  constructor(message = 'Falha ao decifrar payload E2EE (chave incorreta ou conteúdo corrompido).') {
    super(message);
    this.name = 'E2eeDecryptionError';
  }
}

export class E2eeWrongPassphraseError extends Error {
  constructor(message = 'Senha mestra E2EE incorreta.') {
    super(message);
    this.name = 'E2eeWrongPassphraseError';
  }
}

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder('utf-8', { fatal: true });
const BASE64_REGEX = /^[A-Za-z0-9+/]+={0,2}$/;

function getWebCrypto(): Crypto {
  const cryptoObj = globalThis.crypto;
  if (!cryptoObj || !cryptoObj.subtle) {
    throw new Error('Web Crypto API (crypto.subtle) não disponível neste runtime.');
  }
  return cryptoObj;
}

function toExactArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

/**
 * Encodes raw bytes to standard Base64 across Browser, Service Worker, and Node 20+.
 */
export function bytesToBase64(bytes: Uint8Array): string {
  const maybeBuffer = (globalThis as unknown as { Buffer?: typeof Buffer }).Buffer;
  if (typeof maybeBuffer === 'function' && typeof maybeBuffer.from === 'function') {
    return maybeBuffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64');
  }

  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode(...chunk);
  }
  return globalThis.btoa(binary);
}

/**
 * Decodes standard Base64 into a Uint8Array across Browser, Service Worker, and Node 20+.
 */
export function base64ToBytes(base64: string): Uint8Array<ArrayBuffer> {
  const cleaned = base64.trim();
  if (cleaned.length === 0 || cleaned.length % 4 !== 0 || !BASE64_REGEX.test(cleaned)) {
    throw new E2eeDecryptionError('Base64 inválido no envelope E2EE.');
  }

  const maybeBuffer = (globalThis as unknown as { Buffer?: typeof Buffer }).Buffer;
  if (typeof maybeBuffer === 'function' && typeof maybeBuffer.from === 'function') {
    const buf = maybeBuffer.from(cleaned, 'base64');
    const out = new Uint8Array(new ArrayBuffer(buf.length));
    out.set(buf);
    return out;
  }

  let binary: string;
  try {
    binary = globalThis.atob(cleaned);
  } catch {
    throw new E2eeDecryptionError('Falha ao decodificar Base64 do envelope E2EE.');
  }

  const out = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

/**
 * Derives a non-extractable 256-bit AES-GCM CryptoKey using PBKDF2-HMAC-SHA256.
 */
export async function deriveMasterKey(
  passphrase: string,
  salt: Uint8Array,
  iterations: number = PBKDF2_ITERATIONS,
): Promise<CryptoKey> {
  if (!passphrase || passphrase.length === 0) {
    throw new Error('A senha mestra E2EE não pode ser vazia.');
  }
  if (salt.byteLength !== SALT_BYTES) {
    throw new Error(`Salt E2EE inválido: esperado ${SALT_BYTES} bytes, recebido ${salt.byteLength}.`);
  }
  if (!Number.isInteger(iterations) || iterations < 1) {
    throw new Error('Número de iterações PBKDF2 inválido.');
  }

  const { subtle } = getWebCrypto();
  const passphraseKey = await subtle.importKey(
    'raw',
    toExactArrayBuffer(textEncoder.encode(passphrase)),
    { name: 'PBKDF2' },
    false,
    ['deriveKey'],
  );

  return subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: toExactArrayBuffer(salt),
      iterations,
      hash: 'SHA-256',
    },
    passphraseKey,
    {
      name: 'AES-GCM',
      length: 256,
    },
    false,
    ['encrypt', 'decrypt'],
  );
}

/**
 * Encrypts a UTF-8 JSON payload using AES-256-GCM into a spec-compliant CryptoEnvelope (v: 1).
 */
export async function encryptJsonPayload(
  plaintext: string,
  key: CryptoKey,
  ivOverride?: Uint8Array,
): Promise<CryptoEnvelope> {
  const cryptoObj = getWebCrypto();
  let iv: Uint8Array<ArrayBuffer>;

  if (ivOverride !== undefined) {
    if (ivOverride.byteLength !== IV_BYTES) {
      throw new Error(`IV AES-GCM inválido: esperado ${IV_BYTES} bytes, recebido ${ivOverride.byteLength}.`);
    }
    iv = new Uint8Array(new ArrayBuffer(IV_BYTES));
    iv.set(ivOverride);
  } else {
    iv = new Uint8Array(new ArrayBuffer(IV_BYTES));
    cryptoObj.getRandomValues(iv);
  }

  const encryptedBuffer = await cryptoObj.subtle.encrypt(
    {
      name: 'AES-GCM',
      iv,
      tagLength: 128,
    },
    key,
    toExactArrayBuffer(textEncoder.encode(plaintext)),
  );

  return {
    v: E2EE_VERSION,
    iv: bytesToBase64(iv),
    ct: bytesToBase64(new Uint8Array(encryptedBuffer)),
  };
}

/**
 * Decrypts a spec-compliant CryptoEnvelope (v: 1) using AES-256-GCM and returns UTF-8 plaintext.
 * Throws E2eeDecryptionError if version is unsupported, key is wrong, or ciphertext is tampered.
 */
export async function decryptJsonPayload(
  envelope: CryptoEnvelope,
  key: CryptoKey,
): Promise<string> {
  if (!envelope || typeof envelope !== 'object' || envelope.v !== E2EE_VERSION) {
    throw new E2eeDecryptionError(`Versão de envelope E2EE não suportada: ${String(envelope?.v)}.`);
  }

  const iv = base64ToBytes(envelope.iv);
  if (iv.byteLength !== IV_BYTES) {
    throw new E2eeDecryptionError(`Tamanho de IV inválido no envelope: ${iv.byteLength} bytes.`);
  }

  const ct = base64ToBytes(envelope.ct);
  if (ct.byteLength < 16) {
    throw new E2eeDecryptionError('Ciphertext AES-GCM incompleto (tag de autenticação ausente).');
  }

  const { subtle } = getWebCrypto();
  try {
    const decryptedBuffer = await subtle.decrypt(
      {
        name: 'AES-GCM',
        iv,
        tagLength: 128,
      },
      key,
      ct,
    );
    return textDecoder.decode(new Uint8Array(decryptedBuffer));
  } catch {
    throw new E2eeDecryptionError();
  }
}

/**
 * Creates E2EE vault metadata containing salt, KDF params, and encrypted VERIFIER_SENTINEL
 * so other devices can validate the master passphrase locally before syncing.
 */
export async function createE2eeMeta(
  passphrase: string,
  saltOverride?: Uint8Array,
  ivOverride?: Uint8Array,
  iterations: number = PBKDF2_ITERATIONS,
): Promise<{ meta: E2eeMeta; key: CryptoKey }> {
  const cryptoObj = getWebCrypto();
  let salt: Uint8Array<ArrayBuffer>;

  if (saltOverride !== undefined) {
    if (saltOverride.byteLength !== SALT_BYTES) {
      throw new Error(`Salt E2EE inválido: esperado ${SALT_BYTES} bytes, recebido ${saltOverride.byteLength}.`);
    }
    salt = new Uint8Array(new ArrayBuffer(SALT_BYTES));
    salt.set(saltOverride);
  } else {
    salt = new Uint8Array(new ArrayBuffer(SALT_BYTES));
    cryptoObj.getRandomValues(salt);
  }

  const key = await deriveMasterKey(passphrase, salt, iterations);
  const verifier = await encryptJsonPayload(VERIFIER_SENTINEL, key, ivOverride);

  return {
    meta: {
      v: E2EE_VERSION,
      kdf: 'PBKDF2-SHA256',
      iterations,
      salt: bytesToBase64(salt),
      verifier,
    },
    key,
  };
}

/**
 * Derives the master key from E2eeMeta and verifies the passphrase against VERIFIER_SENTINEL.
 * Throws E2eeWrongPassphraseError if decryption fails or sentinel does not match exactly.
 */
export async function unlockE2eeMeta(
  passphrase: string,
  meta: E2eeMeta,
): Promise<CryptoKey> {
  if (!meta || meta.v !== E2EE_VERSION || meta.kdf !== 'PBKDF2-SHA256') {
    throw new E2eeWrongPassphraseError('Metadados E2EE incompatíveis ou corrompidos.');
  }

  let salt: Uint8Array<ArrayBuffer>;
  try {
    salt = base64ToBytes(meta.salt);
  } catch {
    throw new E2eeWrongPassphraseError('Salt E2EE inválido nos metadados.');
  }

  const key = await deriveMasterKey(passphrase, salt, meta.iterations);

  let decodedSentinel: string;
  try {
    decodedSentinel = await decryptJsonPayload(meta.verifier, key);
  } catch {
    throw new E2eeWrongPassphraseError();
  }

  if (decodedSentinel !== VERIFIER_SENTINEL) {
    throw new E2eeWrongPassphraseError();
  }

  return key;
}
