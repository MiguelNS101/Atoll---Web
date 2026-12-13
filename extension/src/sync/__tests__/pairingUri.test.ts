import { describe, expect, it } from 'vitest';
import type { PairingPayload } from '../../core/types';
import {
  createSyncAdapter,
  decodePairingUri,
  encodePairingUri,
} from '../adapterFactory';
import { bytesToBase64 } from '../cryptoVault';
import {
  clearSyncSettings,
  loadSyncSettings,
  saveDriverConfig,
} from '../syncConfigStorage';

function rawBase64Url(json: Record<string, unknown>): string {
  const bytes = new TextEncoder().encode(JSON.stringify(json));
  return bytesToBase64(bytes)
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

describe('Pairing URI Codec (atoll://pair?v=2) & Sync Config Storage', () => {
  const validPayloads: PairingPayload[] = [
    {
      v: 2,
      driver: 'lan',
      config: { baseUrl: 'http://192.168.1.50:8080' },
    },
    {
      v: 2,
      driver: 'supabase',
      config: {
        url: 'https://demo-project.supabase.co',
        anonKey: 'anon-public-key-xyz',
      },
    },
    {
      v: 2,
      driver: 'firebase',
      config: {
        projectId: 'atoll-byob-project',
        apiKey: 'AIzaPublicWebApiKey',
      },
    },
    {
      v: 2,
      driver: 'gist',
      config: {
        gistId: 'abc123def456',
        filename: 'atoll-vault.v2.json',
      },
    },
  ];

  for (const payload of validPayloads) {
    it(`round-trips encodePairingUri -> decodePairingUri for driver "${payload.driver}"`, () => {
      const uri = encodePairingUri(payload);
      expect(uri.startsWith(`atoll://pair?v=2&d=${payload.driver}&cfg=`)).toBe(true);

      const decoded = decodePairingUri(uri);
      expect(decoded).toEqual(payload);
    });
  }

  it('rejects invalid URIs, unsupported versions, and unknown drivers', () => {
    expect(() => decodePairingUri('https://atoll.app/pair?v=2&d=lan&cfg=e30')).toThrow();
    expect(() => decodePairingUri('atoll://other?v=2&d=lan&cfg=e30')).toThrow();
    expect(() =>
      decodePairingUri(`atoll://pair?v=1&d=lan&cfg=${rawBase64Url({ baseUrl: 'http://10.0.0.2:8080' })}`),
    ).toThrow(/Versão/);
    expect(() =>
      decodePairingUri(`atoll://pair?v=2&d=dropbox&cfg=${rawBase64Url({ url: 'https://x.io' })}`),
    ).toThrow(/desconhecido/);
    expect(() => decodePairingUri('atoll://pair?v=2&d=lan&cfg=***invalid***')).toThrow(
      /Base64URL/,
    );
  });

  it('strictly rejects forbidden secret keys (passphrase, password, token, pin) in both encode and decode', () => {
    const forbiddenCases: Array<{ driver: PairingPayload['driver']; config: Record<string, string> }> = [
      {
        driver: 'lan',
        config: { baseUrl: 'http://192.168.1.50:8080', pin: '4821' },
      },
      {
        driver: 'supabase',
        config: { url: 'https://demo.supabase.co', anonKey: 'pub', password: 'secret' },
      },
      {
        driver: 'firebase',
        config: { projectId: 'p1', apiKey: 'k1', passphrase: 'master-e2ee-password' },
      },
      {
        driver: 'gist',
        config: { gistId: 'g1', token: 'ghp_secret_pat' },
      },
    ];

    for (const testCase of forbiddenCases) {
      expect(() =>
        encodePairingUri({ v: 2, driver: testCase.driver, config: testCase.config }),
      ).toThrow(/proibida/i);

      const craftedUri = `atoll://pair?v=2&d=${testCase.driver}&cfg=${rawBase64Url(testCase.config)}`;
      expect(() => decodePairingUri(craftedUri)).toThrow(/proibida/i);
    }
  });

  it('createSyncAdapter instantiates all 4 concrete drivers cleanly', async () => {
    const lan = await createSyncAdapter('lan', { baseUrl: 'http://127.0.0.1:8080' });
    expect(lan.driverId).toBe('lan');

    const supa = await createSyncAdapter('supabase', {
      url: 'https://demo.supabase.co',
      anonKey: 'anon-key',
    });
    expect(supa.driverId).toBe('supabase');

    const fb = await createSyncAdapter('firebase', {
      projectId: 'proj-1',
      apiKey: 'api-key-1',
    });
    expect(fb.driverId).toBe('firebase');

    const gist = await createSyncAdapter('gist', {
      token: 'ghp_token',
      gistId: 'gist-1',
    });
    expect(gist.driverId).toBe('gist');
  });

  it('syncConfigStorage never persists E2EE passphrases or master keys', async () => {
    await clearSyncSettings();
    await saveDriverConfig('lan', {
      baseUrl: 'http://192.168.1.50:8080',
      passphrase: 'never-save-me',
      e2eePassphrase: 'never-save-me-either',
      masterKey: 'nope',
    });

    const loaded = await loadSyncSettings();
    expect(loaded.driverConfigs.lan).toEqual({
      baseUrl: 'http://192.168.1.50:8080',
    });
    expect(JSON.stringify(loaded)).not.toContain('never-save-me');
    await clearSyncSettings();
  });
});
