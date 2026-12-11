import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SessionCloudSyncService,
  detectCloudVaultProvider,
  encryptVaultPayload,
  decryptVaultPayload,
  selectEssentialAuthFiles,
  resolveExplicitGistId,
  getVaultNodeScope,
  isVaultOwnedByAnotherNode,
  evaluateForeignVaultTakeover,
  evaluateCloudVaultPushSafety,
  mergePreservedVaultSessions,
  mergeRemoteVaultProtection,
  planVaultSessionRestore,
  hasMeaningfulVaultData,
  resolveVaultEncryptionSecret,
  getCandidateVaultDecryptionSecrets,
  decryptVaultWithFallbackSecrets,
  DEFAULT_FALLBACK_RENDER_URL,
  PAIRING_DB_SYNC_DELAY_MS,
  PAIRING_CLOUD_SYNC_DELAY_MS,
  type MultiSessionVault,
  type SettingsVault,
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

test('auto-migrates primary sessions, worker server sessions, & custom commands from GitHub Gist to Upstash Redis even if Redis already had default settings, and survives GITHUB_TOKEN removal', async () => {
  // 1. Verify Redis encryption secret never depends on GITHUB_TOKEN
  assert.equal(
    resolveVaultEncryptionSecret(
      {
        UPSTASH_REDIS_REST_URL: 'https://demo.upstash.io',
        UPSTASH_REDIS_REST_TOKEN: 'upstash_tok_999',
        GITHUB_TOKEN: 'ghp_old_token_123',
      },
      'upstash'
    ),
    'upstash_tok_999'
  );

  assert.equal(hasMeaningfulVaultData(null), false);
  assert.equal(
    hasMeaningfulVaultData({
      version: 1,
      updatedAt: Date.now(),
      primaryPhone: null,
      sessions: {},
      botSettings: { bot_name: 'DEFAULT' },
    }),
    false
  );

  // 2. End-to-end auto-migration test with mocked Upstash + GitHub Gist APIs
  const legacyVault: MultiSessionVault = {
    version: 1,
    updatedAt: 1735000000000,
    primaryPhone: '923402748529',
    knownWorkerUrls: ['https://worker2-bot.herokuapp.com'],
    sessions: {
      '923402748529': {
        phone: '923402748529',
        role: 'primary',
        userJid: '923402748529@s.whatsapp.net',
        updatedAt: 1735000000000,
        files: {
          'creds.json': '{"registered":true,"me":{"id":"923402748529:1@s.whatsapp.net"}}',
          'companion_mode.json': '{"mode":"android","updatedAt":1735000000000}',
        },
      },
    },
    workerVaults: {
      'https://worker2-bot.herokuapp.com': {
        workerUrl: 'https://worker2-bot.herokuapp.com',
        updatedAt: 1735000000500,
        sessions: {
          '923112223334': {
            phone: '923112223334',
            role: 'primary',
            userJid: '923112223334@s.whatsapp.net',
            updatedAt: 1735000000500,
            files: {
              'creds.json': '{"registered":true,"me":{"id":"923112223334:1@s.whatsapp.net"}}',
              'companion_mode.json': '{"mode":"android","updatedAt":1735000000500}',
            },
          },
        },
      },
    },
    customCommands: [
      {
        name: 'vipinfo',
        description: 'Custom VIP command',
        category: 'General',
        response: 'Welcome VIP!',
        aliases: 'vinfo',
        enabled: 1,
        source_code: null,
        file_name: null,
        is_js: 0,
        created_at: 1735000000000,
        updated_at: 1735000000000,
      },
    ],
    botSettings: { bot_name: 'MR ALI MD', prefix: '.', cluster_worker_urls: 'https://worker2-bot.herokuapp.com' },
  };

  // Legacy vault was encrypted using old GITHUB_TOKEN (before Upstash Redis existed)
  const legacyEncrypted = JSON.stringify(encryptVaultPayload(legacyVault, 'ghp_old_token_123'));

  // Simulate user ALREADY adding Upstash Redis to Server 1 BEFORE deploying migration code:
  // Redis already contains a factory-default snapshot with 0 sessions and default botSettings!
  const preExistingDefaultRedisVault: MultiSessionVault = {
    version: 1,
    updatedAt: 1735000009000,
    primaryPhone: null,
    sessions: {},
    botSettings: { bot_name: 'FACTORY DEFAULT', prefix: '!' },
  };
  const redisStore = new Map<string, string>([
    [
      'mr_ali_md:session_vault:v1',
      JSON.stringify(encryptVaultPayload(preExistingDefaultRedisVault, 'upstash_tok_999')),
    ],
  ]);
  let githubCalls = 0;

  const origFetch = globalThis.fetch;
  const origEnv = { ...process.env };
  try {
    process.env.UPSTASH_REDIS_REST_URL = 'https://demo-mig.upstash.io';
    process.env.UPSTASH_REDIS_REST_TOKEN = 'upstash_tok_999';
    process.env.GITHUB_TOKEN = 'ghp_old_token_123';
    process.env.SESSION_GIST_ID = 'gist_legacy_1';
    delete process.env.SESSION_ENCRYPTION_KEY;
    delete process.env.ADMIN_PASSWORD;

    (globalThis as any).fetch = async (url: string, init?: any) => {
      const target = String(url);
      if (target.startsWith('https://demo-mig.upstash.io/get/')) {
        const key = decodeURIComponent(target.split('/get/')[1]);
        return new Response(JSON.stringify({ result: redisStore.get(key) ?? null }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (target.startsWith('https://demo-mig.upstash.io/set/')) {
        const key = decodeURIComponent(target.split('/set/')[1]);
        redisStore.set(key, String(init?.body || ''));
        return new Response(JSON.stringify({ result: 'OK' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (target.startsWith('https://api.github.com/gists/gist_legacy_1')) {
        githubCalls++;
        return new Response(
          JSON.stringify({
            id: 'gist_legacy_1',
            files: {
              'mr-ali-md-session-vault.enc.json': { content: legacyEncrypted },
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      throw new Error(`Unexpected fetch URL in test: ${target}`);
    };

    // Restart #1: Redis had factory-default botSettings + 0 sessions -> STILL auto-migrates EVERYTHING from GitHub Gist!
    const svc1 = new SessionCloudSyncService();
    const restored1 = await svc1.pullVault();
    assert.ok(restored1, 'Expected auto-migrated vault from GitHub Gist');
    assert.equal(restored1.primaryPhone, '923402748529');
    assert.equal(restored1.customCommands?.[0]?.name, 'vipinfo');
    assert.equal(restored1.botSettings?.bot_name, 'MR ALI MD');
    assert.equal(
      restored1.workerVaults?.['https://worker2-bot.herokuapp.com']?.sessions['923112223334']?.phone,
      '923112223334',
      'Expected worker server paired session to migrate into Upstash Redis'
    );
    assert.ok(restored1.migratedFromGistAt, 'Expected migratedFromGistAt marker to be stamped');
    assert.equal(svc1.getStatus().lastMigratedFrom, 'github-gist');
    assert.equal(redisStore.size, 1, 'Expected migrated vault to be persisted to Upstash Redis');
    assert.equal(githubCalls, 1, 'Expected exactly 1 GitHub Gist read during migration');

    // Restart #2: GITHUB_TOKEN is STILL set -> because migratedFromGistAt is stamped, 0 extra GitHub calls happen!
    const svc2 = new SessionCloudSyncService();
    const restored2 = await svc2.pullVault();
    assert.ok(restored2);
    assert.equal(githubCalls, 1, 'Expected zero repeat GitHub API calls once migratedFromGistAt is stamped');
    assert.equal(svc2.getStatus().lastMigratedFrom, 'github-gist');

    // Restart #3: User deletes GITHUB_TOKEN completely -> Redis alone restores primary + worker sessions with 0 GitHub calls!
    delete process.env.GITHUB_TOKEN;
    delete process.env.SESSION_GIST_ID;
    const svc3 = new SessionCloudSyncService();
    const restored3 = await svc3.pullVault();
    assert.ok(restored3, 'Expected Redis vault to decrypt cleanly even after GITHUB_TOKEN is deleted');
    assert.equal(restored3.primaryPhone, '923402748529');
    assert.equal(
      restored3.sessions['923402748529'].files['companion_mode.json'],
      '{"mode":"android","updatedAt":1735000000000}'
    );
    assert.equal(
      restored3.workerVaults?.['https://worker2-bot.herokuapp.com']?.sessions['923112223334']?.phone,
      '923112223334'
    );
    assert.equal(restored3.customCommands?.[0]?.name, 'vipinfo');
    assert.equal(svc3.getStatus().lastMigratedFrom, 'github-gist');
    assert.equal(svc3.getStatus().migrationStatus, 'migrated');
    assert.equal(githubCalls, 1, 'Expected zero GitHub API calls after GITHUB_TOKEN deletion');
  } finally {
    globalThis.fetch = origFetch;
    for (const k of Object.keys(process.env)) {
      if (!(k in origEnv)) delete process.env[k];
    }
    Object.assign(process.env, origEnv);
  }
});

test('runManualGitHubGistMigration triggers live on-demand merge into Upstash Redis and sets migrationStatus=migrated', async () => {
  const legacyVault: MultiSessionVault = {
    version: 1,
    updatedAt: 1735000001000,
    primaryPhone: '923402748529',
    sessions: {
      '923402748529': {
        phone: '923402748529',
        role: 'primary',
        updatedAt: 1735000001000,
        files: { 'creds.json': '{"registered":true}' },
      },
    },
    workerVaults: {
      'https://node2.herokuapp.com': {
        workerUrl: 'https://node2.herokuapp.com',
        updatedAt: 1735000001000,
        sessions: {
          '923009998877': {
            phone: '923009998877',
            role: 'primary',
            updatedAt: 1735000001000,
            files: { 'creds.json': '{"registered":true}' },
          },
        },
      },
    },
  };
  const legacyEncrypted = JSON.stringify(encryptVaultPayload(legacyVault, 'ghp_manual_tok'));
  const redisStore = new Map<string, string>();

  const origFetch = globalThis.fetch;
  const origEnv = { ...process.env };
  try {
    process.env.UPSTASH_REDIS_REST_URL = 'https://manual-mig.upstash.io';
    process.env.UPSTASH_REDIS_REST_TOKEN = 'upstash_manual_tok';
    process.env.GITHUB_TOKEN = 'ghp_manual_tok';
    delete process.env.SESSION_GIST_ID;
    delete process.env.ADMIN_PASSWORD;
    delete process.env.SESSION_ENCRYPTION_KEY;

    (globalThis as any).fetch = async (url: string, init?: any) => {
      const target = String(url);
      if (target.startsWith('https://manual-mig.upstash.io/get/')) {
        const key = decodeURIComponent(target.split('/get/')[1]);
        return new Response(JSON.stringify({ result: redisStore.get(key) ?? null }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (target.startsWith('https://manual-mig.upstash.io/set/')) {
        const key = decodeURIComponent(target.split('/set/')[1]);
        redisStore.set(key, String(init?.body || ''));
        return new Response(JSON.stringify({ result: 'OK' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (target.startsWith('https://api.github.com/gists?per_page=100')) {
        return new Response(
          JSON.stringify([
            {
              id: 'discovered_gist_77',
              description: 'MR ALI MD Multi-Session Encrypted Vault',
              files: { 'mr-ali-md-session-vault.enc.json': {} },
            },
          ]),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (target === 'https://api.github.com/gists/discovered_gist_77') {
        return new Response(
          JSON.stringify({
            id: 'discovered_gist_77',
            files: {
              'mr-ali-md-session-vault.enc.json': { content: legacyEncrypted },
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      throw new Error(`Unexpected fetch URL: ${target}`);
    };

    const svc = new SessionCloudSyncService();
    assert.equal(svc.getStatus().hasLegacyGitHubToken, true);
    assert.equal(svc.getStatus().migrationStatus, 'pending');

    const res = await svc.runManualGitHubGistMigration();
    assert.equal(res.migrated, true);
    assert.equal(res.sessionCount, 1);
    assert.equal(res.workerSessionCount, 1);
    assert.equal(svc.getStatus().migrationStatus, 'migrated');
    assert.equal(svc.getStatus().lastMigratedFrom, 'github-gist');
    assert.ok(svc.getStatus().migrationMessage?.includes('1 worker session'));
  } finally {
    globalThis.fetch = origFetch;
    for (const k of Object.keys(process.env)) {
      if (!(k in origEnv)) delete process.env[k];
    }
    Object.assign(process.env, origEnv);
  }
});

test('SettingsVault pushes and pulls independently via Upstash Redis, and Primary fallback URL does not falsely flip Primary to Worker', async () => {
  const realOwnerVault: MultiSessionVault = {
    version: 1,
    updatedAt: Date.now(),
    ownerUrl: 'https://my-custom-primary.herokuapp.com',
    ownerAppName: 'my-custom-primary',
    knownWorkerUrls: ['https://worker2-node.herokuapp.com'],
    primaryPhone: '923001112233',
    sessions: {},
  };

  // Primary without APP_URL/HEROKU_APP_NAME using DEFAULT_FALLBACK_RENDER_URL must NOT falsely flip to worker
  assert.equal(
    isVaultOwnedByAnotherNode(realOwnerVault, {
      selfUrl: DEFAULT_FALLBACK_RENDER_URL,
      selfAppName: null,
      isWorkerNode: false,
      isSelfUrlFallback: true,
    }),
    false
  );
  // Upgrading / redeploying primary on a new AI Studio preview container (.run.app / ais-dev-*) must NOT falsely flip to worker
  assert.equal(
    isVaultOwnedByAnotherNode(realOwnerVault, {
      selfUrl: 'https://ais-dev-newaccount-123.asia-southeast1.run.app',
      selfAppName: null,
      isWorkerNode: false,
      isSelfUrlFallback: false,
    }),
    false
  );
  // Real worker URL MUST still be isolated as worker
  assert.equal(
    isVaultOwnedByAnotherNode(realOwnerVault, {
      selfUrl: 'https://worker2-node.herokuapp.com',
      selfAppName: 'worker2-node',
      isWorkerNode: false,
      isSelfUrlFallback: false,
    }),
    true
  );

  const redisStore = new Map<string, string>();
  const origFetch = globalThis.fetch;
  const origEnv = { ...process.env };
  try {
    process.env.UPSTASH_REDIS_REST_URL = 'https://settings-vault.upstash.io';
    process.env.UPSTASH_REDIS_REST_TOKEN = 'settings_tok_123';
    delete process.env.GITHUB_TOKEN;
    delete process.env.ADMIN_PASSWORD;
    delete process.env.SESSION_ENCRYPTION_KEY;

    (globalThis as any).fetch = async (url: string, init?: any) => {
      const target = String(url);
      if (target.startsWith('https://settings-vault.upstash.io/get/')) {
        const key = decodeURIComponent(target.split('/get/')[1]);
        return new Response(JSON.stringify({ result: redisStore.get(key) ?? null }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (target.startsWith('https://settings-vault.upstash.io/set/')) {
        const key = decodeURIComponent(target.split('/set/')[1]);
        redisStore.set(key, String(init?.body || ''));
        return new Response(JSON.stringify({ result: 'OK' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      throw new Error(`Unexpected fetch URL: ${target}`);
    };

    const svc1 = new SessionCloudSyncService();
    const sv: SettingsVault = {
      version: 1,
      updatedAt: Date.now(),
      ownerUrl: 'https://my-custom-primary.herokuapp.com',
      ownerAppName: 'my-custom-primary',
      knownWorkerUrls: [],
      botSettings: {
        bot_name: 'VIP SAVED',
        prefix: '!',
        bot_mode_session_923001112233: 'private',
        session_prefs_923001112233: JSON.stringify({
          autoViewOnce: true,
          autoViewOnceTarget: 'dm',
          autoStatusView: true,
          autoReact: true,
        }),
      },
      settingTimestamps: {
        bot_name: 1750000000000,
        bot_mode_session_923001112233: 1750000000500,
        session_prefs_923001112233: 1750000000600,
      },
    };
    const pushed = await svc1.pushSettingsVault(sv);
    assert.equal(pushed, true);
    assert.ok(redisStore.has('mr_ali_md:session_vault:v1:settings'));

    // Fresh service on simulated container restart pulls SettingsVault cleanly
    const svc2 = new SessionCloudSyncService();
    const pulled = await svc2.pullSettingsVault();
    assert.ok(pulled);
    assert.equal(svc2.didLastSettingsPullFail(), false);
    assert.equal(pulled?.botSettings?.bot_name, 'VIP SAVED');
    assert.equal(pulled?.botSettings?.bot_mode_session_923001112233, 'private');
    assert.equal(pulled?.settingTimestamps?.session_prefs_923001112233, 1750000000600);
  } finally {
    globalThis.fetch = origFetch;
    for (const k of Object.keys(process.env)) {
      if (!(k in origEnv)) delete process.env[k];
    }
    Object.assign(process.env, origEnv);
  }
});

test('custom APP_URL domain (alixbot.site) never falsely flips Primary into a foreign Worker, while real worker dynos remain isolated', () => {
  const prodPrimaryVault: MultiSessionVault = {
    version: 1,
    updatedAt: Date.now(),
    ownerUrl: 'https://aligillani-mdbot-50e58574e195.herokuapp.com',
    ownerAppName: 'aligillani-mdbot',
    knownWorkerUrls: ['https://aligillani-node2.herokuapp.com'],
    primaryPhone: '923402748529',
    sessions: {
      '923402748529': {
        phone: '923402748529',
        role: 'primary',
        updatedAt: Date.now(),
        files: { 'creds.json': '{"registered":true}' },
      },
    },
  };

  // Primary migrated to custom domain APP_URL=https://alixbot.site must stay Primary (false)
  assert.equal(
    isVaultOwnedByAnotherNode(prodPrimaryVault, {
      selfUrl: 'https://alixbot.site',
      selfAppName: null,
      isWorkerNode: false,
      isSelfUrlFallback: false,
    }),
    false
  );

  // Distinct second Heroku dyno must still be treated as foreign Worker (true)
  assert.equal(
    isVaultOwnedByAnotherNode(prodPrimaryVault, {
      selfUrl: 'https://aligillani-node3.herokuapp.com',
      selfAppName: null,
      isWorkerNode: false,
      isSelfUrlFallback: false,
    }),
    true
  );

  // Known worker URL must still be treated as foreign Worker (true)
  assert.equal(
    isVaultOwnedByAnotherNode(prodPrimaryVault, {
      selfUrl: 'https://aligillani-node2.herokuapp.com',
      selfAppName: 'aligillani-node2',
      isWorkerNode: false,
      isSelfUrlFallback: false,
    }),
    true
  );
});

test('evaluateCloudVaultPushSafety blocks empty vault overwrites during boot, shutdown, or failed pull and preserves remote sessions on settings saves', () => {
  const unbootstrapped = evaluateCloudVaultPushSafety({
    bootstrapSettled: false,
    isShuttingDown: true,
    lastPullFailed: false,
    isResetting: false,
    allowEmptySessions: true,
    hasPendingAdminMutation: true,
    sessionCount: 0,
    workerVaultCount: 0,
    hasCommandsOrDeletions: false,
  });
  assert.equal(unbootstrapped.allowPush, false);
  assert.equal(unbootstrapped.reason, 'bootstrap_not_settled');

  const emptyShutdown = evaluateCloudVaultPushSafety({
    bootstrapSettled: true,
    isShuttingDown: true,
    lastPullFailed: false,
    isResetting: false,
    allowEmptySessions: true,
    hasPendingAdminMutation: false,
    sessionCount: 0,
    workerVaultCount: 0,
    hasCommandsOrDeletions: false,
  });
  assert.equal(emptyShutdown.allowPush, false);
  assert.equal(emptyShutdown.reason, 'shutdown_with_empty_local_state');

  const failedPull = evaluateCloudVaultPushSafety({
    bootstrapSettled: true,
    isShuttingDown: false,
    lastPullFailed: true,
    isResetting: false,
    allowEmptySessions: true,
    hasPendingAdminMutation: true,
    sessionCount: 0,
    workerVaultCount: 0,
    hasCommandsOrDeletions: true,
  });
  assert.equal(failedPull.allowPush, false);
  assert.equal(failedPull.reason, 'initial_pull_failed_empty_local');

  const settingsSaveWithNoLocalSessions = evaluateCloudVaultPushSafety({
    bootstrapSettled: true,
    isShuttingDown: false,
    lastPullFailed: false,
    isResetting: false,
    allowEmptySessions: true,
    hasPendingAdminMutation: true,
    sessionCount: 0,
    workerVaultCount: 0,
    hasCommandsOrDeletions: false,
  });
  assert.equal(settingsSaveWithNoLocalSessions.allowPush, true);
  assert.equal(settingsSaveWithNoLocalSessions.shouldPreserveRemoteSessions, true);
});

test('pullVault and pullSettingsVault mark pull failed when remote encrypted envelope cannot be decrypted (never overwriting populated vaults)', async () => {
  const prevUrl = process.env.UPSTASH_REDIS_REST_URL;
  const prevToken = process.env.UPSTASH_REDIS_REST_TOKEN;
  const prevEncKey = process.env.SESSION_ENCRYPTION_KEY;
  const prevAdminPass = process.env.ADMIN_PASSWORD;
  const prevFetch = globalThis.fetch;

  try {
    process.env.UPSTASH_REDIS_REST_URL = 'https://mock-upstash.example.test';
    process.env.UPSTASH_REDIS_REST_TOKEN = 'upstash-token-new';
    process.env.SESSION_ENCRYPTION_KEY = 'new-wrong-key-after-change';
    process.env.ADMIN_PASSWORD = 'different-password';

    const originalVault = encryptVaultPayload(
      {
        version: 1,
        updatedAt: Date.now(),
        primaryPhone: '923001112233',
        sessions: {
          '923001112233': {
            phone: '923001112233',
            role: 'primary',
            updatedAt: Date.now(),
            files: { 'creds.json': '{"registered":true}' },
          },
        },
        botSettings: { bot_name: 'MY SAVED BOT', cluster_worker_urls: 'https://w1.herokuapp.com' },
      },
      'old-secret-before-change'
    );

    globalThis.fetch = (async () =>
      ({
        ok: true,
        status: 200,
        json: async () => ({ result: JSON.stringify(originalVault) }),
        text: async () => JSON.stringify(originalVault),
      }) as any) as typeof fetch;

    const svc = new SessionCloudSyncService();
    const pulled = await svc.pullVault();
    assert.equal(pulled, null);
    assert.equal(svc.didLastPullFail(), true, 'Must flag lastPullFailed=true on undecryptable remote vault');

    const pulledSettings = await svc.pullSettingsVault();
    assert.equal(pulledSettings, null);
    assert.equal(
      svc.didLastSettingsPullFail(),
      true,
      'Must flag lastSettingsPullFailed=true on undecryptable remote settings vault'
    );

    const decision = evaluateCloudVaultPushSafety({
      bootstrapSettled: true,
      isShuttingDown: false,
      lastPullFailed: svc.didLastPullFail(),
      isResetting: false,
      allowEmptySessions: true,
      hasPendingAdminMutation: true,
      sessionCount: 0,
      workerVaultCount: 0,
      hasCommandsOrDeletions: false,
    });
    assert.equal(decision.allowPush, false);
    assert.equal(decision.reason, 'initial_pull_failed_empty_local');
  } finally {
    globalThis.fetch = prevFetch;
    if (prevUrl === undefined) delete process.env.UPSTASH_REDIS_REST_URL;
    else process.env.UPSTASH_REDIS_REST_URL = prevUrl;
    if (prevToken === undefined) delete process.env.UPSTASH_REDIS_REST_TOKEN;
    else process.env.UPSTASH_REDIS_REST_TOKEN = prevToken;
    if (prevEncKey === undefined) delete process.env.SESSION_ENCRYPTION_KEY;
    else process.env.SESSION_ENCRYPTION_KEY = prevEncKey;
    if (prevAdminPass === undefined) delete process.env.ADMIN_PASSWORD;
    else process.env.ADMIN_PASSWORD = prevAdminPass;
  }
});

test('evaluateForeignVaultTakeover promotes replacement server when old owner is offline, while keeping real workers isolated', () => {
  // 1. Replacement/relaunched server with 0 local sessions, not listed as worker, old owner unreachable -> recover as Primary
  const takeover = evaluateForeignVaultTakeover({
    foreignVault: true,
    envExplicitWorker: false,
    selfUrl: 'https://new-launched-bot.herokuapp.com',
    ownerUrl: 'https://old-deleted-bot.herokuapp.com',
    knownWorkerUrls: ['https://worker2-bot.herokuapp.com'],
    workerVaults: null,
    hasLocalPrimary: false,
    hasLocalSecondary: false,
    ownerReachable: false,
  });
  assert.equal(takeover.treatAsWorker, false);
  assert.equal(takeover.reason, 'owner_unreachable_takeover');

  // 2. If old owner server IS still online -> stay isolated as worker (never split-brain!)
  const liveOwner = evaluateForeignVaultTakeover({
    foreignVault: true,
    envExplicitWorker: false,
    selfUrl: 'https://new-launched-bot.herokuapp.com',
    ownerUrl: 'https://old-live-bot.herokuapp.com',
    knownWorkerUrls: ['https://worker2-bot.herokuapp.com'],
    workerVaults: null,
    hasLocalPrimary: false,
    hasLocalSecondary: false,
    ownerReachable: true,
  });
  assert.equal(liveOwner.treatAsWorker, true);
  assert.equal(liveOwner.reason, 'owner_node_online');

  // 3. Explicit worker in knownWorkerUrls or workerVaults NEVER takes over Primary even if Primary is offline
  const listedWorker = evaluateForeignVaultTakeover({
    foreignVault: true,
    envExplicitWorker: false,
    selfUrl: 'https://worker2-bot.herokuapp.com',
    ownerUrl: 'https://old-deleted-bot.herokuapp.com',
    knownWorkerUrls: ['https://worker2-bot.herokuapp.com'],
    workerVaults: null,
    hasLocalPrimary: false,
    hasLocalSecondary: false,
    ownerReachable: false,
  });
  assert.equal(listedWorker.treatAsWorker, true);
  assert.equal(listedWorker.reason, 'listed_worker_node');

  // 4. Explicit env worker flags NEVER take over Primary
  const envWorker = evaluateForeignVaultTakeover({
    foreignVault: true,
    envExplicitWorker: true,
    selfUrl: 'https://new-launched-bot.herokuapp.com',
    ownerUrl: 'https://old-deleted-bot.herokuapp.com',
    knownWorkerUrls: [],
    workerVaults: null,
    hasLocalPrimary: false,
    hasLocalSecondary: false,
    ownerReachable: false,
  });
  assert.equal(envWorker.treatAsWorker, true);
  assert.equal(envWorker.reason, 'explicit_worker_env');
});

test('sub-second pairing sync delays and default-password legacy vault recovery work cleanly', () => {
  assert.ok(PAIRING_DB_SYNC_DELAY_MS <= 1000, 'Newly paired sessions must flush to DB within <= 1s');
  assert.ok(PAIRING_CLOUD_SYNC_DELAY_MS <= 1000, 'Newly paired sessions must trigger Cloud Vault sync within <= 1s');

  // Simulate vault encrypted with initial app.json default ADMIN_PASSWORD='admin123'
  const vault: MultiSessionVault = {
    version: 1,
    updatedAt: 1755000000000,
    primaryPhone: '923001112233',
    sessions: {
      '923001112233': {
        phone: '923001112233',
        role: 'primary',
        updatedAt: 1755000000000,
        files: { 'creds.json': '{"registered":true}' },
      },
    },
  };
  const envelope = encryptVaultPayload(vault, 'admin123');
  const candidates = getCandidateVaultDecryptionSecrets(
    {
      SUPABASE_URL: 'https://demo.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'sb_secret_new_key',
      ADMIN_PASSWORD: 'MyNewRotatedPassword99',
    },
    'supabase'
  );
  const recovered = decryptVaultWithFallbackSecrets(envelope, candidates);
  assert.ok(recovered, 'Should recover vault originally encrypted with default app.json password');
  assert.equal(recovered.vault.primaryPhone, '923001112233');
});

test('mergePreservedVaultSessions preserves remaining Cloud Vault sessions during partial updates while honoring explicit deletions', () => {
  const svc = new SessionCloudSyncService();
  svc.recordKnownSessions({
    '923001112233': {
      phone: '923001112233',
      role: 'primary',
      updatedAt: 1000,
      files: { 'creds.json': '{"registered":true}' },
    },
    '923004445566': {
      phone: '923004445566',
      role: 'secondary',
      updatedAt: 1000,
      files: { 'creds.json': '{"registered":true}' },
    },
    '923007778899': {
      phone: '923007778899',
      role: 'secondary',
      updatedAt: 1000,
      files: { 'creds.json': '{"registered":true}' },
    },
  });

  // Explicitly disconnect 923004445566; leave 923007778899 absent only transiently on local disk during update
  svc.removeKnownSession('923004445566');

  // Partial local disk only sees primary right now; recording local must NOT erase 923007778899 from lastKnownSessions
  svc.recordKnownSessions({
    '923001112233': {
      phone: '923001112233',
      role: 'primary',
      updatedAt: 2000,
      files: { 'creds.json': '{"registered":true,"fresh":true}' },
    },
  });

  const merged = mergePreservedVaultSessions({
    localSessions: {
      '923001112233': {
        phone: '923001112233',
        role: 'primary',
        updatedAt: 2000,
        files: { 'creds.json': '{"registered":true,"fresh":true}' },
      },
    },
    lastKnownSessions: svc.getLastKnownSessions(),
    explicitlyRemovedPhones: svc.getExplicitlyRemovedPhones(),
    localPrimaryPhone: '923001112233',
    isResetting: false,
    isWorkerNode: false,
  });

  assert.equal(Object.keys(merged).length, 2);
  assert.ok(merged['923001112233'], 'Active primary must be included');
  assert.ok(merged['923007778899'], 'Un-removed secondary absent on partial local disk must be preserved');
  assert.equal(merged['923004445566'], undefined, 'Explicitly disconnected session must remain removed');
});

test('planVaultSessionRestore never drops extra sessions even when local primary already exists or multiple entries claim primary', () => {
  const plan = planVaultSessionRestore({
    sessions: {
      '923001112233': {
        phone: '923001112233',
        role: 'primary',
        updatedAt: 1000,
        files: { 'creds.json': '{"registered":true}' },
      },
      '923004445566': {
        phone: '923004445566',
        role: 'primary',
        updatedAt: 900,
        files: { 'creds.json': '{"registered":true}' },
      },
      '923007778899': {
        phone: '923007778899',
        role: 'secondary',
        updatedAt: 800,
        files: { 'creds.json': '{"registered":true}' },
      },
      '923009990000': {
        phone: '923009990000',
        role: 'secondary',
        updatedAt: 700,
        files: { 'creds.json': '{"registered":false}' },
      },
    },
    vaultPrimaryPhone: '923001112233',
    hasLocalPrimary: true,
    localPrimaryPhone: '923008881111',
    foreignVault: false,
    isCredsValid: (raw) => JSON.parse(raw).registered === true,
  });

  // 3 valid sessions -> none dropped even though local primary 923008881111 is already registered!
  assert.equal(plan.length, 3);
  assert.equal(plan.every((p) => p.targetRole === 'secondary'), true);
  assert.deepEqual(
    plan.map((p) => p.phone).sort(),
    ['923001112233', '923004445566', '923007778899']
  );
});

test('isVaultOwnedByAnotherNode keeps same HEROKU_APP_NAME as Primary even if deploy domain URL changed', () => {
  const foreign = isVaultOwnedByAnotherNode(
    {
      ownerUrl: 'https://alixbot.site',
      ownerAppName: 'aligillani-mdbot',
      knownWorkerUrls: [],
    },
    {
      selfUrl: 'https://aligillani-mdbot-50e58574e195.herokuapp.com',
      selfAppName: 'aligillani-mdbot',
      isWorkerNode: false,
      isSelfUrlFallback: false,
    }
  );
  assert.equal(foreign, false);
});

test('evaluateCloudVaultPushSafety blocks overwrite after failed pull even if 1 new local session paired, and mergeRemoteVaultProtection preserves all remote sessions & Bot Creators', () => {
  // 1. Even if 1 brand-new session pairs on a fresh dyno whose initial pull failed, push MUST be blocked until pull succeeds!
  const blockedPartial = evaluateCloudVaultPushSafety({
    bootstrapSettled: true,
    isShuttingDown: false,
    lastPullFailed: true,
    isResetting: false,
    allowEmptySessions: false,
    hasPendingAdminMutation: false,
    sessionCount: 1,
    workerVaultCount: 0,
    hasCommandsOrDeletions: false,
  });
  assert.equal(blockedPartial.allowPush, false);
  assert.equal(blockedPartial.reason, 'initial_pull_failed_merge_required');

  // 2. mergeRemoteVaultProtection merges partial local vault with populated remote vault losslessly
  const now = 1_760_000_000_000;
  const remoteVault: MultiSessionVault = {
    version: 1,
    updatedAt: now,
    primaryPhone: '923001112233',
    knownWorkerUrls: ['https://worker2.herokuapp.com'],
    sessions: {
      '923001112233': {
        phone: '923001112233',
        role: 'primary',
        updatedAt: now,
        files: { 'creds.json': '{"registered":true}' },
      },
      '923004445566': {
        phone: '923004445566',
        role: 'secondary',
        updatedAt: now,
        files: { 'creds.json': '{"registered":true}' },
      },
      '923009998877': {
        phone: '923009998877',
        role: 'secondary',
        updatedAt: now,
        files: { 'creds.json': '{"registered":true}' },
      },
    },
    workerVaults: {
      'https://worker2.herokuapp.com': {
        workerUrl: 'https://worker2.herokuapp.com',
        updatedAt: now,
        sessions: {
          '923551234567': {
            phone: '923551234567',
            role: 'primary',
            updatedAt: now,
            files: { 'creds.json': '{"registered":true}' },
          },
        },
      },
    },
    botSettings: {
      cluster_worker_urls: 'https://worker2.herokuapp.com',
      multi_tenant_platform_snapshot_v1: JSON.stringify({
        v: 1,
        updatedAt: now,
        users: [
          { id: 'usr_1', username: 'hamza', email: 'h@test.com', password_hash: 'ph1', created_at: now, updated_at: now },
          { id: 'usr_2', username: 'zain', email: 'z@test.com', password_hash: 'ph2', created_at: now, updated_at: now },
        ],
        configs: [],
        pages: [],
        connections: [],
      }),
    },
    customCommands: [
      {
        name: 'vipcmd',
        description: 'VIP',
        category: 'General',
        response: 'VIP ok',
        aliases: '',
        enabled: 1,
        source_code: null,
        file_name: null,
        is_js: 0,
        created_at: now,
        updated_at: now,
      },
    ],
  };

  // Simulate partial local node with only 1 newly paired number and an empty Bot Creator snapshot
  const partialLocal: MultiSessionVault = {
    version: 1,
    updatedAt: now + 5000,
    primaryPhone: '923117776655',
    knownWorkerUrls: [],
    sessions: {
      '923117776655': {
        phone: '923117776655',
        role: 'primary',
        updatedAt: now + 5000,
        files: { 'creds.json': '{"registered":true}' },
      },
    },
    botSettings: {
      cluster_worker_urls: '',
      multi_tenant_platform_snapshot_v1: JSON.stringify({
        v: 1,
        updatedAt: now + 5000,
        users: [],
        configs: [],
        pages: [],
        connections: [],
      }),
    },
    customCommands: [],
  };

  const merged = mergeRemoteVaultProtection(partialLocal, remoteVault, {
    isResetting: false,
    isWorkerNode: false,
    explicitlyRemovedPhones: ['923009998877'],
    explicitlyClearedAllTenants: false,
  });

  // Keeps new session + un-removed remote sessions, respects explicit removal of 923009998877
  assert.deepEqual(
    Object.keys(merged.sessions).sort(),
    ['923001112233', '923004445566', '923117776655']
  );
  // Keeps workerVaults, worker URLs, custom commands, and ALL Bot Creators!
  assert.ok(merged.workerVaults?.['https://worker2.herokuapp.com']?.sessions['923551234567']);
  assert.deepEqual(merged.knownWorkerUrls, ['https://worker2.herokuapp.com']);
  assert.equal(merged.botSettings?.cluster_worker_urls, 'https://worker2.herokuapp.com');
  assert.equal(merged.customCommands?.length, 1);
  const mergedTenants = JSON.parse(merged.botSettings!.multi_tenant_platform_snapshot_v1);
  assert.equal(mergedTenants.users.length, 2, 'Both remote Bot Creators must survive partial local push');
});







