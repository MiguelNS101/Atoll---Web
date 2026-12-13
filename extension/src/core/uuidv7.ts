const UUID_V7_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const MAX_TIMESTAMP_MS = 0xffffffffffff; // 48-bit unsigned integer max
const MAX_COUNTER = 0x0fff; // 12-bit monotonic counter (0..4095)

let lastAutoMs = -1;
let lastAutoCounter = 0;

let lastExplicitMs = -1;
let lastExplicitCounter = 0;

function fillRandomBytes(target: Uint8Array<ArrayBuffer>): void {
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(target);
    return;
  }
  for (let i = 0; i < target.length; i += 1) {
    target[i] = Math.floor(Math.random() * 256);
  }
}

function byteToHex(value: number): string {
  return value.toString(16).padStart(2, '0');
}

/**
 * Generates an RFC 9562 compliant UUIDv7 string with a 12-bit monotonic counter
 * for strictly increasing ordering across multiple calls within the same millisecond.
 */
export function generateUuidV7(timestampMs?: number): string {
  let effectiveMs: number;
  let counter: number;

  if (timestampMs === undefined) {
    const now = Date.now();
    if (now > lastAutoMs) {
      lastAutoMs = now;
      lastAutoCounter = 0;
    } else {
      lastAutoCounter += 1;
      if (lastAutoCounter > MAX_COUNTER) {
        lastAutoMs += 1;
        lastAutoCounter = 0;
      }
    }
    effectiveMs = lastAutoMs;
    counter = lastAutoCounter;
  } else {
    if (!Number.isInteger(timestampMs) || timestampMs < 0 || timestampMs > MAX_TIMESTAMP_MS) {
      throw new RangeError(
        `Invalid timestampMs for UUIDv7: expected integer in [0, ${MAX_TIMESTAMP_MS}], got ${String(timestampMs)}`,
      );
    }

    if (timestampMs === lastExplicitMs) {
      lastExplicitCounter += 1;
      if (lastExplicitCounter > MAX_COUNTER) {
        lastExplicitMs += 1;
        lastExplicitCounter = 0;
      }
    } else {
      lastExplicitMs = timestampMs;
      lastExplicitCounter = 0;
    }
    effectiveMs = lastExplicitMs;
    counter = lastExplicitCounter;
  }

  const bytes = new Uint8Array(16);

  // 48-bit big-endian Unix timestamp in milliseconds
  const tsBigInt = BigInt(effectiveMs);
  bytes[0] = Number((tsBigInt >> 40n) & 0xffn);
  bytes[1] = Number((tsBigInt >> 32n) & 0xffn);
  bytes[2] = Number((tsBigInt >> 24n) & 0xffn);
  bytes[3] = Number((tsBigInt >> 16n) & 0xffn);
  bytes[4] = Number((tsBigInt >> 8n) & 0xffn);
  bytes[5] = Number(tsBigInt & 0xffn);

  // 4-bit version (0111 = 7) + 12-bit monotonic counter (rand_a)
  bytes[6] = 0x70 | ((counter >> 8) & 0x0f);
  bytes[7] = counter & 0xff;

  // 64 random bits for bytes[8..15], with variant 10xx applied to bytes[8]
  const randB = new Uint8Array(8);
  fillRandomBytes(randB);
  bytes.set(randB, 8);
  bytes[8] = (bytes[8] & 0x3f) | 0x80;

  return [
    byteToHex(bytes[0]) + byteToHex(bytes[1]) + byteToHex(bytes[2]) + byteToHex(bytes[3]),
    byteToHex(bytes[4]) + byteToHex(bytes[5]),
    byteToHex(bytes[6]) + byteToHex(bytes[7]),
    byteToHex(bytes[8]) + byteToHex(bytes[9]),
    byteToHex(bytes[10]) +
      byteToHex(bytes[11]) +
      byteToHex(bytes[12]) +
      byteToHex(bytes[13]) +
      byteToHex(bytes[14]) +
      byteToHex(bytes[15]),
  ].join('-');
}

/**
 * Validates whether a string is a properly formatted RFC 9562 UUIDv7.
 */
export function isValidUuidV7(value: string): boolean {
  return UUID_V7_REGEX.test(value);
}
