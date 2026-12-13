import { describe, expect, it } from 'vitest';
import e2eeVectorsFile from '../../../../spec/test-vectors/e2ee-vectors.json';
import {
  base64ToBytes,
  bytesToBase64,
  createE2eeMeta,
  decryptJsonPayload,
  deriveMasterKey,
  E2EE_VERSION,
  E2eeDecryptionError,
  E2eeWrongPassphraseError,
  encryptJsonPayload,
  PBKDF2_ITERATIONS,
  unlockE2eeMeta,
  VERIFIER_SENTINEL,
  type E2eeMeta,
} from '../cryptoVault';

describe('cryptoVault (Web Crypto E2EE)', () => {
  it('exposes official Atoll E2EE v1 constants and round-trips Base64 bytes', () => {
    expect(E2EE_VERSION).toBe(1);
    expect(PBKDF2_ITERATIONS).toBe(600_000);
    expect(VERIFIER_SENTINEL).toBe('atoll-e2ee-v1');

    const sample = new Uint8Array([0, 1, 2, 127, 128, 254, 255]);
    const encoded = bytesToBase64(sample);
    const decoded = base64ToBytes(encoded);
    expect(Array.from(decoded)).toEqual(Array.from(sample));
  });

  for (const vector of e2eeVectorsFile.vectors) {
    it(
      `matches cross-platform test vector "${vector.id}" (${vector.iterations} iterations)`,
      async () => {
        const salt = base64ToBytes(vector.saltBase64);
        const iv = base64ToBytes(vector.ivBase64);
        const verifierIv = base64ToBytes(vector.verifierIvBase64);

        // 1. Deterministic encryption matches expectedEnvelope exactly
        const derivedKey = await deriveMasterKey(
          vector.passphrase,
          salt,
          vector.iterations,
        );
        expect(derivedKey.extractable).toBe(false);

        const envelope = await encryptJsonPayload(vector.plaintext, derivedKey, iv);
        expect(envelope).toEqual(vector.expectedEnvelope);

        // 2. Deterministic metadata generation matches expectedMeta exactly
        const created = await createE2eeMeta(
          vector.passphrase,
          salt,
          verifierIv,
          vector.iterations,
        );
        expect(created.meta).toEqual(vector.expectedMeta);

        // 3. Decryption of expectedEnvelope returns exact plaintext
        const decrypted = await decryptJsonPayload(
          vector.expectedEnvelope as { v: 1; iv: string; ct: string },
          derivedKey,
        );
        expect(decrypted).toBe(vector.plaintext);

        // 4. unlockE2eeMeta accepts correct passphrase and rejects wrong passphrase
        const unlockedKey = await unlockE2eeMeta(
          vector.passphrase,
          vector.expectedMeta as E2eeMeta,
        );
        const decryptedWithUnlocked = await decryptJsonPayload(
          vector.expectedEnvelope as { v: 1; iv: string; ct: string },
          unlockedKey,
        );
        expect(decryptedWithUnlocked).toBe(vector.plaintext);

        await expect(
          unlockE2eeMeta(`${vector.passphrase}-wrong`, vector.expectedMeta as E2eeMeta),
        ).rejects.toBeInstanceOf(E2eeWrongPassphraseError);

        // 5. Tampering 1 byte of ciphertext fails GCM authentication with E2eeDecryptionError
        const tamperedCtBytes = base64ToBytes(vector.expectedEnvelope.ct);
        tamperedCtBytes[0] ^= 0x01;
        const tamperedEnvelope = {
          v: 1 as const,
          iv: vector.expectedEnvelope.iv,
          ct: bytesToBase64(tamperedCtBytes),
        };

        await expect(
          decryptJsonPayload(tamperedEnvelope, derivedKey),
        ).rejects.toBeInstanceOf(E2eeDecryptionError);
      },
      20_000,
    );
  }

  it('generates distinct random IVs for repeated encryptions of identical plaintext', async () => {
    const { key } = await createE2eeMeta('random-iv-passphrase', undefined, undefined, 10_000);
    const first = await encryptJsonPayload('{"hello":"atoll"}', key);
    const second = await encryptJsonPayload('{"hello":"atoll"}', key);

    expect(first.iv).not.toBe(second.iv);
    expect(first.ct).not.toBe(second.ct);
    expect(await decryptJsonPayload(first, key)).toBe('{"hello":"atoll"}');
    expect(await decryptJsonPayload(second, key)).toBe('{"hello":"atoll"}');
  });
});
