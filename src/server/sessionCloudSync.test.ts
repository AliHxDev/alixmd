import test from 'node:test';
import assert from 'node:assert/strict';
import {
  detectCloudVaultProvider,
  encryptVaultPayload,
  decryptVaultPayload,
  selectEssentialAuthFiles,
  type MultiSessionVault,
} from './sessionCloudSync.ts';

test('selectEssentialAuthFiles preserves creds, Signal keys, LID mappings, and caps pre-keys cleanly', () => {
  const rawFiles: Record<string, string> = {
    'creds.json': '{"registered":true,"me":{"id":"923001234567:1@s.whatsapp.net"}}',
    'companion_mode.json': '{"mode":"android","updatedAt":1730000000000}',
    'session-923111111111.0.json': '{"chains":{}}',
    'sender-key-120363@g.us--923001234567.json': '{"key":1}',
    'lid-mapping-12345.json': '"923001234567"',
    'app-state-sync-key-AAAA.json': '{"keyData":"abc"}',
    'random-junk.txt': 'ignored',
  };
  for (let i = 1; i <= 100; i++) {
    rawFiles[`pre-key-${i}.json`] = `{"id":${i}}`;
  }

  const filtered = selectEssentialAuthFiles(rawFiles, 25);
  assert.ok(filtered['creds.json']);
  assert.ok(filtered['companion_mode.json']);
  assert.ok(filtered['session-923111111111.0.json']);
  assert.ok(filtered['sender-key-120363@g.us--923001234567.json']);
  assert.ok(filtered['lid-mapping-12345.json']);
  assert.ok(filtered['app-state-sync-key-AAAA.json']);
  assert.equal(filtered['random-junk.txt'], undefined);

  // Kept the 25 highest-numbered pre-keys (76..100), dropped 1..75
  assert.ok(filtered['pre-key-100.json']);
  assert.ok(filtered['pre-key-76.json']);
  assert.equal(filtered['pre-key-1.json'], undefined);
  assert.equal(filtered['pre-key-75.json'], undefined);
});

test('encryptVaultPayload and decryptVaultPayload round-trip primary + multiple secondary sessions securely', () => {
  const vault: MultiSessionVault = {
    version: 1,
    updatedAt: 1730000000000,
    primaryPhone: '923001234567',
    sessions: {
      '923001234567': {
        phone: '923001234567',
        role: 'primary',
        userJid: '923001234567@s.whatsapp.net',
        updatedAt: 1730000000000,
        files: {
          'creds.json': '{"registered":true,"me":{"id":"923001234567:1@s.whatsapp.net"}}',
          'lid-mapping-1.json': '"923001234567"',
        },
      },
      '923119998888': {
        phone: '923119998888',
        role: 'secondary',
        userJid: '923119998888@s.whatsapp.net',
        updatedAt: 1730000000500,
        files: {
          'creds.json': '{"registered":true,"me":{"id":"923119998888:2@s.whatsapp.net"}}',
        },
      },
    },
  };

  const envelope = encryptVaultPayload(vault, 'super-secret-admin-key');
  assert.equal(envelope.v, 1);
  assert.equal(envelope.alg, 'aes-256-gcm+gzip');
  assert.equal(envelope.sessionCount, 2);
  assert.ok(!envelope.data.includes('923001234567')); // ciphertext hides phone & creds

  // Wrong key fails authentication cleanly
  assert.equal(decryptVaultPayload(envelope, 'wrong-key'), null);

  // Correct key restores exact multi-session vault
  const restored = decryptVaultPayload(JSON.stringify(envelope), 'super-secret-admin-key');
  assert.ok(restored);
  assert.equal(restored.primaryPhone, '923001234567');
  assert.equal(Object.keys(restored.sessions).length, 2);
  assert.equal(restored.sessions['923119998888'].role, 'secondary');
  assert.equal(
    restored.sessions['923001234567'].files['creds.json'],
    vault.sessions['923001234567'].files['creds.json']
  );
});

test('detectCloudVaultProvider picks upstash, github-gist, custom-url, or none deterministically', () => {
  assert.equal(detectCloudVaultProvider({}), 'none');
  assert.equal(
    detectCloudVaultProvider({
      UPSTASH_REDIS_REST_URL: 'https://demo.upstash.io',
      UPSTASH_REDIS_REST_TOKEN: 'tok',
    }),
    'upstash'
  );
  assert.equal(detectCloudVaultProvider({ GITHUB_TOKEN: 'ghp_test123' }), 'github-gist');
  assert.equal(
    detectCloudVaultProvider({ SESSION_CLOUD_URL: 'https://kv.example.com/vault' }),
    'custom-url'
  );
});
