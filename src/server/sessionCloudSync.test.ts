import test from 'node:test';
import assert from 'node:assert/strict';
import {
  detectCloudVaultProvider,
  encryptVaultPayload,
  decryptVaultPayload,
  selectEssentialAuthFiles,
  resolveExplicitGistId,
  getVaultNodeScope,
  isVaultOwnedByAnotherNode,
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

test('encryptVaultPayload and decryptVaultPayload preserve autoJoins and all botSettings across redeploys', () => {
  const vault: MultiSessionVault = {
    version: 1,
    updatedAt: 1730000099999,
    primaryPhone: null,
    sessions: {},
    botSettings: {
      bot_name: 'ALI GILLANI VIP',
      prefix: '!',
      owner_name: 'Mr Ali',
      bot_mode: 'private',
      auto_join_on_connect_enabled: 'false',
      menu_forward_channel_link: 'https://whatsapp.com/channel/CUSTOM123456',
      keep_alive_interval_minutes: '10',
    },
    autoJoins: [
      {
        type: 'channel',
        original_link: 'https://whatsapp.com/channel/CUSTOM123456',
        invite_code: 'CUSTOM123456',
        resolved_jid: '120363999999999999@newsletter',
        title: 'Custom VIP Channel',
        enabled: 1,
        last_joined_at: 1730000001000,
        last_status: 'success',
        last_error: null,
        created_at: 1730000000000,
        updated_at: 1730000001000,
      },
      {
        type: 'group',
        original_link: 'https://chat.whatsapp.com/ABC123DEF456',
        invite_code: 'ABC123DEF456',
        resolved_jid: null,
        title: 'VIP Support Group',
        enabled: 0,
        last_joined_at: null,
        last_status: 'pending',
        last_error: null,
        created_at: 1730000002000,
        updated_at: 1730000002000,
      },
    ],
  };

  const envelope = encryptVaultPayload(vault, 'vault-secret-key');
  const restored = decryptVaultPayload(JSON.stringify(envelope), 'vault-secret-key');
  assert.ok(restored);
  assert.equal(restored.botSettings?.bot_name, 'ALI GILLANI VIP');
  assert.equal(restored.botSettings?.prefix, '!');
  assert.equal(restored.botSettings?.auto_join_on_connect_enabled, 'false');
  assert.equal(restored.botSettings?.keep_alive_interval_minutes, '10');
  assert.ok(Array.isArray(restored.autoJoins));
  assert.equal(restored.autoJoins?.length, 2);
  assert.equal(restored.autoJoins?.[0].title, 'Custom VIP Channel');
  assert.equal(restored.autoJoins?.[0].resolved_jid, '120363999999999999@newsletter');
  assert.equal(restored.autoJoins?.[1].type, 'group');
  assert.equal(restored.autoJoins?.[1].enabled, 0);
});

test('resolveExplicitGistId supports both SESSION_GIST_ID and GITHUB_GIST_ID, and worker nodes stay isolated from Primary vaults', () => {
  assert.equal(resolveExplicitGistId({ SESSION_GIST_ID: 'gist_a' }), 'gist_a');
  assert.equal(resolveExplicitGistId({ GITHUB_GIST_ID: 'gist_b' }), 'gist_b');
  assert.equal(getVaultNodeScope({}), 'primary');
  assert.equal(
    getVaultNodeScope({
      PRIMARY_SERVER_URL: 'https://main-bot.herokuapp.com',
      HEROKU_APP_NAME: 'worker-bot-2',
    }),
    'worker-worker-bot-2'
  );

  const primaryVault: MultiSessionVault = {
    version: 1,
    updatedAt: Date.now(),
    primaryPhone: '923001112233',
    ownerUrl: 'https://main-bot.herokuapp.com',
    ownerAppName: 'main-bot',
    knownWorkerUrls: ['https://worker2-bot.herokuapp.com'],
    sessions: {
      '923001112233': {
        phone: '923001112233',
        role: 'primary',
        updatedAt: Date.now(),
        files: { 'creds.json': '{"registered":true}' },
      },
    },
    workerVaults: {
      'https://worker2-bot.herokuapp.com': {
        workerUrl: 'https://worker2-bot.herokuapp.com',
        updatedAt: Date.now(),
        sessions: {
          '923451112233': {
            phone: '923451112233',
            role: 'primary',
            updatedAt: Date.now(),
            files: { 'creds.json': '{"registered":true}' },
          },
        },
      },
    },
  };

  assert.equal(
    isVaultOwnedByAnotherNode(primaryVault, {
      selfUrl: 'https://main-bot.herokuapp.com',
      selfAppName: 'main-bot',
      isWorkerNode: false,
    }),
    false
  );
  assert.equal(
    isVaultOwnedByAnotherNode(primaryVault, {
      selfUrl: 'https://worker2-bot.herokuapp.com',
      selfAppName: 'worker2-bot',
      isWorkerNode: false,
    }),
    true
  );

  const env = encryptVaultPayload(primaryVault, 'cluster-secret');
  const dec = decryptVaultPayload(env, 'cluster-secret');
  assert.ok(dec?.workerVaults?.['https://worker2-bot.herokuapp.com']);
  assert.equal(
    dec?.workerVaults?.['https://worker2-bot.herokuapp.com']?.sessions['923451112233']?.phone,
    '923451112233'
  );
});


