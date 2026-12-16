import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  SessionCloudSyncService,
  detectCloudVaultProvider,
  encryptVaultPayload,
  encryptSettingsVaultAsync,
  decryptVaultPayload,
  selectEssentialAuthFiles,
  compactMultiSessionVault,
  compactWorkerVaultSessions,
  getVaultNodeScope,
  isVaultOwnedByAnotherNode,
  evaluateForeignVaultTakeover,
  probeVaultOwnerHealth,
  evaluateCloudVaultPushSafety,
  evaluateVaultShrinkGuard,
  mergePreservedVaultSessions,
  mergeRemoteVaultProtection,
  mergeProtectedBotSettings,
  mergeRemoteSettingsVaultProtection,
  FACTORY_DEFAULT_BOT_SETTINGS,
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
import { clearGitHubRepoVaultCaches } from './githubRepoVault.ts';
import { BotDatabase } from './db.ts';

test('selectEssentialAuthFiles preserves creds, Signal keys, LID mappings, tenant_binding, and caps pre-keys cleanly', () => {
  const rawFiles: Record<string, string> = {
    'creds.json': '{"registered":true,"me":{"id":"923001234567:1@s.whatsapp.net"}}',
    'companion_mode.json': '{"mode":"android","updatedAt":1730000000000}',
    'tenant_binding.json': '{"tenantUserId":"u-1","tenantBrand":{"botName":"ZAIN MD"}}',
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
  assert.ok(filtered['tenant_binding.json']);
  assert.ok(filtered['session-923111111111.0.json']);
  assert.ok(filtered['sender-key-120363@g.us--923001234567.json']);
  assert.ok(filtered['lid-mapping-12345.json']);
  assert.ok(filtered['app-state-sync-key-AAAA.json']);
  assert.equal(filtered['random-junk.txt'], undefined);

  const workerCompact = selectEssentialAuthFiles(rawFiles, 15, { compactForWorkerVault: true });
  assert.equal(workerCompact['tenant_binding.json'], rawFiles['tenant_binding.json']);

  // Kept the 25 highest-numbered pre-keys (76..100), dropped 1..75
  assert.ok(filtered['pre-key-100.json']);
  assert.ok(filtered['pre-key-76.json']);
  assert.equal(filtered['pre-key-1.json'], undefined);
  assert.equal(filtered['pre-key-75.json'], undefined);
});

test('selectEssentialAuthFiles unconditionally preserves owner phone/LID Signal keys and keeps newest chat ratchets in worker compact mode', () => {
  const rawFiles: Record<string, string> = {
    'creds.json': JSON.stringify({
      registered: true,
      me: {
        id: '923136648529:4@s.whatsapp.net',
        lid: '299888777666555:4@lid',
      },
    }),
  };
  const fileMtimes: Record<string, number> = {};
  for (let i = 0; i < 80; i++) {
    const id = String(100000000000 + i);
    const sKey = `session-${id}.0.json`;
    const lKey = `lid-mapping-${id}.json`;
    rawFiles[sKey] = `{"chain":${i}}`;
    rawFiles[lKey] = `"${id}"`;
    fileMtimes[sKey] = 1000 + i;
    fileMtimes[lKey] = 1000 + i;
  }
  rawFiles['session-923136648529.0.json'] = '{"ownerChain":99}';
  rawFiles['session-299888777666555_0.json'] = '{"ownerLidChain":99}';
  rawFiles['lid-mapping-299888777666555_reverse.json'] = '"923136648529"';
  rawFiles['session-923402748529.0.json'] = '{"recentChat":1}';
  fileMtimes['session-923402748529.0.json'] = 999_999_999;

  const compact = selectEssentialAuthFiles(rawFiles, 20, {
    compactForWorkerVault: true,
    maxSessions: 5,
    maxLidMappings: 5,
    fileMtimes,
  });

  assert.equal(compact['session-923136648529.0.json'], '{"ownerChain":99}');
  assert.equal(compact['session-299888777666555_0.json'], '{"ownerLidChain":99}');
  assert.equal(compact['lid-mapping-299888777666555_reverse.json'], '"923136648529"');
  assert.equal(compact['session-923402748529.0.json'], '{"recentChat":1}');
  assert.equal(compact['session-100000000000.0.json'], undefined);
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

test('detectCloudVaultProvider picks github-repo, custom-url, or none deterministically (ignoring legacy Supabase/Upstash vars)', () => {
  assert.equal(detectCloudVaultProvider({}), 'none');
  assert.equal(
    detectCloudVaultProvider({
      SUPABASE_URL: 'https://demo.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'sb_secret_123',
      UPSTASH_REDIS_REST_URL: 'https://demo.upstash.io',
      UPSTASH_REDIS_REST_TOKEN: 'tok',
      GITHUB_TOKEN: 'ghp_test123',
    }),
    'none'
  );
  assert.equal(
    detectCloudVaultProvider({
      GITHUB_TOKEN: 'ghp_test123',
      GITHUB_BACKUP_REPO: 'owner/vault-repo',
    }),
    'github-repo'
  );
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

test('worker nodes stay isolated from Primary vaults and preserve workerVaults', () => {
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

test('SettingsVault pushes and pulls autovv/antilink/antisticker/autostatus & group schedules independently via GitHub Repo, and Primary fallback URL does not falsely flip Primary to Worker', async () => {
  clearGitHubRepoVaultCaches();
  const realOwnerVault: MultiSessionVault = {
    version: 1,
    updatedAt: Date.now(),
    ownerUrl: 'https://my-custom-primary.herokuapp.com',
    ownerAppName: 'my-custom-primary',
    knownWorkerUrls: ['https://worker2-node.herokuapp.com'],
    primaryPhone: '923001112233',
    sessions: {},
  };

  assert.equal(
    isVaultOwnedByAnotherNode(realOwnerVault, {
      selfUrl: DEFAULT_FALLBACK_RENDER_URL,
      selfAppName: null,
      isWorkerNode: false,
      isSelfUrlFallback: true,
    }),
    false
  );
  assert.equal(
    isVaultOwnedByAnotherNode(realOwnerVault, {
      selfUrl: 'https://ais-dev-newaccount-123.asia-southeast1.run.app',
      selfAppName: null,
      isWorkerNode: false,
      isSelfUrlFallback: false,
    }),
    false
  );
  assert.equal(
    isVaultOwnedByAnotherNode(realOwnerVault, {
      selfUrl: 'https://worker2-node.herokuapp.com',
      selfAppName: 'worker2-node',
      isWorkerNode: false,
      isSelfUrlFallback: false,
    }),
    true
  );

  const repoFiles = new Map<string, { content: string; sha: string }>();
  let shaSeq = 1;
  const origFetch = globalThis.fetch;
  const origEnv = { ...process.env };
  try {
    process.env.GITHUB_TOKEN = 'ghp_settings_vault_tok_123';
    process.env.GITHUB_BACKUP_REPO = 'alixowner/settings-vault-test';
    delete process.env.ADMIN_PASSWORD;
    delete process.env.SESSION_ENCRYPTION_KEY;

    (globalThis as any).fetch = async (url: string, init?: any) => {
      const target = String(url);
      const method = String(init?.method || 'GET').toUpperCase();
      if (target === 'https://api.github.com/repos/alixowner/settings-vault-test' && method === 'GET') {
        return new Response(JSON.stringify({ private: true, default_branch: 'main' }), { status: 200 });
      }
      const match = target.match(/\/contents\/([^?]+)/);
      if (match) {
        const filePath = decodeURIComponent(match[1]);
        if (method === 'GET') {
          const item = repoFiles.get(filePath);
          if (!item) return new Response(JSON.stringify({ message: 'Not Found' }), { status: 404 });
          return new Response(
            JSON.stringify({
              sha: item.sha,
              content: Buffer.from(item.content, 'utf-8').toString('base64'),
              encoding: 'base64',
            }),
            { status: 200 }
          );
        }
        if (method === 'PUT') {
          const body = JSON.parse(String(init?.body || '{}'));
          const decoded = Buffer.from(body.content, 'base64').toString('utf-8');
          const nextSha = `ssha_${shaSeq++}`;
          repoFiles.set(filePath, { content: decoded, sha: nextSha });
          return new Response(
            JSON.stringify({ content: { sha: nextSha }, commit: { sha: `c_${nextSha}` } }),
            { status: 200 }
          );
        }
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
        auto_view_once: 'true',
        auto_status_view: 'true',
        anti_link: 'true',
        anti_sticker: 'true',
        group_moderation_store_json: JSON.stringify({ '120363000@g.us': { antilink: true, antisticker: true } }),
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
        auto_view_once: 1750000000200,
        anti_link: 1750000000300,
        anti_sticker: 1750000000400,
        bot_mode_session_923001112233: 1750000000500,
        session_prefs_923001112233: 1750000000600,
      },
    };
    const pushed = await svc1.pushSettingsVault(sv);
    assert.equal(pushed, true);
    assert.ok(repoFiles.has('alix-vault/settings-primary.enc.json'));

    // Fresh service on simulated container restart pulls SettingsVault cleanly
    const svc2 = new SessionCloudSyncService();
    const pulled = await svc2.pullSettingsVault();
    assert.ok(pulled);
    assert.equal(svc2.didLastSettingsPullFail(), false);
    assert.equal(pulled?.botSettings?.bot_name, 'VIP SAVED');
    assert.equal(pulled?.botSettings?.auto_view_once, 'true');
    assert.equal(pulled?.botSettings?.anti_link, 'true');
    assert.equal(pulled?.botSettings?.anti_sticker, 'true');
    assert.equal(pulled?.botSettings?.bot_mode_session_923001112233, 'private');
    assert.equal(pulled?.settingTimestamps?.session_prefs_923001112233, 1750000000600);
  } finally {
    globalThis.fetch = origFetch;
    for (const k of Object.keys(process.env)) {
      if (!(k in origEnv)) delete process.env[k];
    }
    Object.assign(process.env, origEnv);
    clearGitHubRepoVaultCaches();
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
  clearGitHubRepoVaultCaches();
  const prevEnv = { ...process.env };
  const prevFetch = globalThis.fetch;

  try {
    process.env.GITHUB_TOKEN = 'ghp_decrypt_fail_tok_123';
    process.env.GITHUB_BACKUP_REPO = 'alixowner/decrypt-fail-test';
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
    const originalSettings = await encryptSettingsVaultAsync(
      {
        version: 1,
        updatedAt: Date.now(),
        botSettings: { bot_name: 'MY SAVED BOT', anti_link: 'true' },
      },
      'old-secret-before-change'
    );

    globalThis.fetch = (async (input: any) => {
      const url = String(input);
      if (url === 'https://api.github.com/repos/alixowner/decrypt-fail-test') {
        return new Response(JSON.stringify({ private: true, default_branch: 'main' }), { status: 200 });
      }
      if (url.includes('settings-primary.enc.json')) {
        return new Response(
          JSON.stringify({
            sha: 'sha_s_1',
            content: Buffer.from(JSON.stringify(originalSettings), 'utf-8').toString('base64'),
            encoding: 'base64',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('vault-primary.enc.json')) {
        return new Response(
          JSON.stringify({
            sha: 'sha_v_1',
            content: Buffer.from(JSON.stringify(originalVault), 'utf-8').toString('base64'),
            encoding: 'base64',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('Not Found', { status: 404 });
    }) as typeof fetch;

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
    for (const k of Object.keys(process.env)) {
      if (!(k in prevEnv)) delete process.env[k];
    }
    Object.assign(process.env, prevEnv);
    clearGitHubRepoVaultCaches();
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
      GITHUB_TOKEN: 'ghp_repo_secret',
      GITHUB_BACKUP_REPO: 'owner/repo',
      ADMIN_PASSWORD: 'MyNewRotatedPassword99',
    },
    'github-repo'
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

test('mergeProtectedBotSettings & mergeRemoteVaultProtection never let a fresh dyno overwrite custom bot settings, Heroku workers, or custom auto-joins with factory defaults', () => {
  const now = Date.now();
  const remoteVault: MultiSessionVault = {
    version: 1,
    updatedAt: now - 10_000,
    primaryPhone: '923001112233',
    knownWorkerUrls: ['https://worker-1.herokuapp.com', 'https://worker-2.herokuapp.com'],
    sessions: {
      '923001112233': {
        phone: '923001112233',
        role: 'primary',
        updatedAt: now - 10_000,
        files: { 'creds.json': '{"registered":true}' },
      },
    },
    botSettings: {
      bot_name: 'DARKPRINCE MD',
      prefix: '!',
      owner_name: 'DarkPrince',
      bot_mode: 'private',
      menu_image_url: 'https://cdn.example.com/custom-menu.jpg',
      cluster_worker_urls: 'https://worker-1.herokuapp.com\nhttps://worker-2.herokuapp.com',
      session_prefs_923001112233: JSON.stringify({ autovv: true, antilink: true }),
      render_url: 'https://my-primary-bot.herokuapp.com',
    },
    autoJoins: [
      {
        type: 'channel',
        original_link: 'https://whatsapp.com/channel/CUSTOMCHANNEL12345',
        invite_code: 'CUSTOMCHANNEL12345',
        resolved_jid: '120363999999999@newsletter',
        title: 'Owner Custom Channel',
        enabled: 1,
        last_joined_at: now - 10_000,
        last_status: 'joined',
        last_error: null,
        created_at: now - 10_000,
        updated_at: now - 10_000,
      },
    ],
  };

  // Freshly restarted dyno seeded with factory defaults & empty workers + low-priority auto-detected render_url (ts=1)
  const freshLocalVault: MultiSessionVault = {
    version: 1,
    updatedAt: now,
    primaryPhone: null,
    knownWorkerUrls: [],
    sessions: {},
    botSettings: {
      ...FACTORY_DEFAULT_BOT_SETTINGS,
      render_url: 'https://temp-preview.example.com',
      bot_settings_timestamps_v1: JSON.stringify({ render_url: 1 }),
    },
    autoJoins: [
      {
        type: 'channel',
        original_link: 'https://whatsapp.com/channel/0029Vb78kB48kyyJDcRGII1m',
        invite_code: '0029Vb78kB48kyyJDcRGII1m',
        resolved_jid: null,
        title: 'Official Default',
        enabled: 1,
        last_joined_at: null,
        last_status: 'pending',
        last_error: null,
        created_at: now,
        updated_at: now,
      },
    ],
  };

  const merged = mergeRemoteVaultProtection(freshLocalVault, remoteVault, {
    isResetting: false,
    isWorkerNode: false,
  });

  assert.equal(merged.botSettings?.bot_name, 'DARKPRINCE MD');
  assert.equal(merged.botSettings?.prefix, '!');
  assert.equal(merged.botSettings?.owner_name, 'DarkPrince');
  assert.equal(merged.botSettings?.bot_mode, 'private');
  assert.equal(merged.botSettings?.menu_image_url, 'https://cdn.example.com/custom-menu.jpg');
  assert.equal(merged.botSettings?.render_url, 'https://my-primary-bot.herokuapp.com');
  assert.ok(merged.botSettings?.session_prefs_923001112233?.includes('autovv'));
  assert.deepEqual(merged.knownWorkerUrls, [
    'https://worker-1.herokuapp.com',
    'https://worker-2.herokuapp.com',
  ]);
  assert.equal(
    merged.botSettings?.cluster_worker_urls,
    'https://worker-1.herokuapp.com\nhttps://worker-2.herokuapp.com'
  );
  assert.equal(merged.autoJoins?.[0]?.invite_code, 'CUSTOMCHANNEL12345');
  assert.ok(merged.sessions['923001112233'], 'Remote primary session must survive fresh dyno push');
});

test('mergeRemoteSettingsVaultProtection preserves remote settings & Heroku workers while honoring explicit admin worker removals', () => {
  const svc = new SessionCloudSyncService();
  const remoteSettings: SettingsVault = {
    version: 1,
    updatedAt: 1000,
    ownerUrl: 'https://primary.herokuapp.com',
    knownWorkerUrls: ['https://worker-a.herokuapp.com', 'https://worker-b.herokuapp.com'],
    botSettings: {
      bot_name: 'CUSTOM ULTRA BOT',
      prefix: '#',
      cluster_worker_urls: 'https://worker-a.herokuapp.com\nhttps://worker-b.herokuapp.com',
    },
    settingTimestamps: {
      bot_name: 1000,
      prefix: 1000,
      cluster_worker_urls: 1000,
    },
  };

  // Case 1: Fresh dyno with factory defaults & empty workers (NO explicit removal) -> ALL remote settings & workers preserved!
  const freshPush: SettingsVault = {
    version: 1,
    updatedAt: 2000,
    ownerUrl: DEFAULT_FALLBACK_RENDER_URL,
    knownWorkerUrls: [],
    botSettings: {
      bot_name: 'ALI-MD BOT',
      prefix: '.',
      cluster_worker_urls: '',
    },
    settingTimestamps: {},
  };

  const protectedFresh = mergeRemoteSettingsVaultProtection(freshPush, remoteSettings, null, {
    explicitlyRemovedWorkerUrls: svc.getExplicitlyRemovedWorkerUrls(),
  });
  assert.equal(protectedFresh.botSettings.bot_name, 'CUSTOM ULTRA BOT');
  assert.equal(protectedFresh.botSettings.prefix, '#');
  assert.deepEqual(protectedFresh.knownWorkerUrls, [
    'https://worker-a.herokuapp.com',
    'https://worker-b.herokuapp.com',
  ]);

  // Case 2: Admin explicitly deletes worker-b and renames bot_name with a newer timestamp -> respected cleanly!
  svc.recordClusterWorkerListChange(
    ['https://worker-a.herokuapp.com', 'https://worker-b.herokuapp.com'],
    ['https://worker-a.herokuapp.com']
  );
  const adminEditPush: SettingsVault = {
    version: 1,
    updatedAt: 3000,
    ownerUrl: 'https://primary.herokuapp.com',
    knownWorkerUrls: ['https://worker-a.herokuapp.com'],
    botSettings: {
      bot_name: 'RENAMED BOT V2',
      prefix: '#',
      cluster_worker_urls: 'https://worker-a.herokuapp.com',
    },
    settingTimestamps: {
      bot_name: 3000,
      cluster_worker_urls: 3000,
    },
  };

  const protectedEdit = mergeRemoteSettingsVaultProtection(adminEditPush, remoteSettings, null, {
    explicitlyRemovedWorkerUrls: svc.getExplicitlyRemovedWorkerUrls(),
  });
  assert.equal(protectedEdit.botSettings.bot_name, 'RENAMED BOT V2');
  assert.deepEqual(protectedEdit.knownWorkerUrls, ['https://worker-a.herokuapp.com']);
  assert.equal(protectedEdit.botSettings.cluster_worker_urls, 'https://worker-a.herokuapp.com');
});

test('probeVaultOwnerHealth returns false on self-ping matching instanceId to prevent Primary self-lockout as worker', async () => {
  const originalFetch = globalThis.fetch;
  try {
    // 1. Self-ping: /api/health returns our own PROCESS_BOOT_INSTANCE_ID -> must return false (NOT another live server)
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ status: 'ok', instanceId: 'proc-self-uuid-123' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })) as typeof fetch;

    const selfResult = await probeVaultOwnerHealth(
      'https://primary-bot.herokuapp.com',
      2000,
      'proc-self-uuid-123'
    );
    assert.equal(selfResult, false, 'Self-ping must return false so Primary never demotes itself to Worker');

    // 2. Different live server: /api/health returns a DIFFERENT instanceId -> must return true
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ status: 'ok', instanceId: 'proc-other-uuid-999' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })) as typeof fetch;

    const otherResult = await probeVaultOwnerHealth(
      'https://primary-bot.herokuapp.com',
      2000,
      'proc-self-uuid-123'
    );
    assert.equal(otherResult, true, 'Distinct live Primary instanceId must return true');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('pullVaultWithRetry & pullSettingsVaultWithRetry recover automatically after transient startup network/503 failure on GitHub Repo', async () => {
  clearGitHubRepoVaultCaches();
  const originalFetch = globalThis.fetch;
  const savedEnv = { ...process.env };
  try {
    process.env.GITHUB_TOKEN = 'ghp_retry_test_token';
    process.env.GITHUB_BACKUP_REPO = 'alixowner/retry-test-vault';
    process.env.ADMIN_PASSWORD = 'retry-admin-password';
    delete process.env.SESSION_ENCRYPTION_KEY;

    const sampleVault: MultiSessionVault = {
      version: 1,
      updatedAt: Date.now(),
      primaryPhone: '923001234567',
      knownWorkerUrls: ['https://worker-retry.herokuapp.com'],
      sessions: {
        '923001234567': {
          phone: '923001234567',
          role: 'primary',
          updatedAt: Date.now(),
          files: { 'creds.json': '{"registered":true}' },
        },
      },
      botSettings: { bot_name: 'RECOVERED BOT' },
    };
    const sampleSettings: SettingsVault = {
      version: 1,
      updatedAt: Date.now(),
      knownWorkerUrls: ['https://worker-retry.herokuapp.com'],
      botSettings: { bot_name: 'RECOVERED BOT', cluster_worker_urls: 'https://worker-retry.herokuapp.com' },
    };

    const secret = resolveVaultEncryptionSecret(process.env, 'github-repo');
    const encryptedMain = JSON.stringify(encryptVaultPayload(sampleVault, secret));
    const encryptedSettings = JSON.stringify(await encryptSettingsVaultAsync(sampleSettings, secret));

    let mainCalls = 0;
    let settingsCalls = 0;
    globalThis.fetch = (async (input: any) => {
      const url = String(input);
      if (url === 'https://api.github.com/repos/alixowner/retry-test-vault') {
        return new Response(JSON.stringify({ private: true, default_branch: 'main' }), { status: 200 });
      }
      if (url.includes('settings-primary.enc.json')) {
        settingsCalls++;
        if (settingsCalls === 1) {
          return new Response('Service Unavailable', { status: 503 });
        }
        return new Response(
          JSON.stringify({
            sha: 's_1',
            content: Buffer.from(encryptedSettings, 'utf-8').toString('base64'),
            encoding: 'base64',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('vault-primary.enc.json')) {
        mainCalls++;
        if (mainCalls === 1) {
          return new Response('Bad Gateway', { status: 502 });
        }
        return new Response(
          JSON.stringify({
            sha: 'v_1',
            content: Buffer.from(encryptedMain, 'utf-8').toString('base64'),
            encoding: 'base64',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('Not Found', { status: 404 });
    }) as typeof fetch;

    const svc = new SessionCloudSyncService();
    const [pulledMain, pulledSettings] = await Promise.all([
      svc.pullVaultWithRetry(3, 50),
      svc.pullSettingsVaultWithRetry(3, 50),
    ]);

    assert.equal(mainCalls, 2);
    assert.equal(settingsCalls, 2);
    assert.equal(svc.didLastPullFail(), false);
    assert.equal(svc.didLastSettingsPullFail(), false);
    assert.equal(pulledMain?.botSettings?.bot_name, 'RECOVERED BOT');
    assert.equal(pulledSettings?.botSettings?.cluster_worker_urls, 'https://worker-retry.herokuapp.com');
  } finally {
    globalThis.fetch = originalFetch;
    process.env = savedEnv;
    clearGitHubRepoVaultCaches();
  }
});

test('mergeProtectedBotSettings honors newer local timestamp edits while preserving untimestamped remote settings', () => {
  const res = mergeProtectedBotSettings(
    {
      bot_name: 'NEW ADMIN NAME',
      prefix: '.',
      owner_name: 'ALI-MD Owner',
    },
    {
      bot_name: 'OLD NAME',
      prefix: '!',
      owner_name: 'Real Owner',
    },
    {
      localTimestamps: { bot_name: 5000 },
      remoteTimestamps: { bot_name: 2000, prefix: 2000, owner_name: 2000 },
    }
  );
  assert.equal(res.botSettings.bot_name, 'NEW ADMIN NAME');
  assert.equal(res.botSettings.prefix, '!');
  assert.equal(res.botSettings.owner_name, 'Real Owner');
});

test('detectCloudVaultProvider prioritizes github-repo -> custom-url -> none exclusively', () => {
  assert.equal(
    detectCloudVaultProvider({
      GITHUB_TOKEN: 'ghp_123',
      GITHUB_BACKUP_REPO: 'user/vault',
      SESSION_CLOUD_URL: 'https://kv.example.com/vault',
    }),
    'github-repo'
  );
  assert.equal(
    detectCloudVaultProvider({
      SESSION_CLOUD_URL: 'https://kv.example.com/vault',
    }),
    'custom-url'
  );
  assert.equal(
    detectCloudVaultProvider({
      GITHUB_TOKEN: 'ghp_123',
    }),
    'none'
  );
});

test('GitHub Private Repo Vault round-trip encrypts payload, writes non-secret manifest, and falls back to last-known-good snapshot', async () => {
  clearGitHubRepoVaultCaches();
  const savedEnv = { ...process.env };
  const originalFetch = globalThis.fetch;

  // In-memory mock GitHub Repo store (path -> { content, sha })
  const repoFiles = new Map<string, { content: string; sha: string }>();
  let shaSeq = 1;

  try {
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    delete process.env.SUPABASE_DB_URL;
    delete process.env.DATABASE_URL;
    delete process.env.UPSTASH_REDIS_REST_URL;
    delete process.env.UPSTASH_REDIS_REST_TOKEN;
    process.env.GITHUB_TOKEN = 'ghp_repo_vault_secret_123';
    process.env.GITHUB_BACKUP_REPO = 'alixowner/alixbot-private-vault';
    process.env.ADMIN_PASSWORD = 'super-vault-password';

    globalThis.fetch = (async (input: any, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method || 'GET').toUpperCase();

      if (url === 'https://api.github.com/repos/alixowner/alixbot-private-vault' && method === 'GET') {
        return new Response(JSON.stringify({ private: true, default_branch: 'main' }), { status: 200 });
      }
      const match = url.match(/\/contents\/([^?]+)/);
      if (match) {
        const filePath = decodeURIComponent(match[1]);
        if (method === 'GET') {
          const item = repoFiles.get(filePath);
          if (!item) return new Response(JSON.stringify({ message: 'Not Found' }), { status: 404 });
          return new Response(
            JSON.stringify({
              sha: item.sha,
              content: Buffer.from(item.content, 'utf-8').toString('base64'),
              encoding: 'base64',
            }),
            { status: 200 }
          );
        }
        if (method === 'PUT') {
          const body = JSON.parse(String(init?.body || '{}'));
          const decoded = Buffer.from(body.content, 'base64').toString('utf-8');
          const nextSha = `sha_${shaSeq++}`;
          repoFiles.set(filePath, { content: decoded, sha: nextSha });
          return new Response(
            JSON.stringify({ content: { sha: nextSha }, commit: { sha: `commit_${nextSha}` } }),
            { status: 200 }
          );
        }
      }
      return new Response('Not Found', { status: 404 });
    }) as typeof fetch;

    const svc = new SessionCloudSyncService();
    assert.equal(svc.getProvider(), 'github-repo');

    const sampleVault: MultiSessionVault = {
      version: 1,
      updatedAt: 1765000000000,
      primaryPhone: '923001112233',
      ownerUrl: 'https://main-bot.herokuapp.com',
      knownWorkerUrls: ['https://worker-a.herokuapp.com', 'https://worker-b.herokuapp.com'],
      sessions: {
        '923001112233': {
          phone: '923001112233',
          role: 'primary',
          updatedAt: 1765000000000,
          files: { 'creds.json': '{"registered":true,"secretNoise":"sensitive_key_xyz"}' },
        },
      },
      botSettings: {
        bot_name: 'DARKPRINCE MD',
        cluster_worker_urls: 'https://worker-a.herokuapp.com\nhttps://worker-b.herokuapp.com',
        multi_tenant_platform_snapshot_v1: JSON.stringify({
          v: 1,
          updatedAt: 1765000000000,
          users: [{ id: 'u1', username: 'creator1', email: 'creator1@example.com' }],
          configs: [],
          pages: [],
          connections: [],
        }),
      },
    };

    const pushed = await svc.pushVault(sampleVault);
    assert.equal(pushed, true);

    const rawVaultFile = repoFiles.get('alix-vault/vault-primary.enc.json')?.content || '';
    const rawLkgFile = repoFiles.get('alix-vault/last-known-good-primary.enc.json')?.content || '';
    const rawManifestFile = repoFiles.get('alix-vault/manifest-primary.json')?.content || '';

    assert.ok(rawVaultFile.includes('"aes-256-gcm+gzip"'));
    assert.equal(rawVaultFile.includes('923001112233'), false, 'Encrypted vault must not expose plaintext phone');
    assert.equal(rawVaultFile.includes('sensitive_key_xyz'), false, 'Encrypted vault must not expose plaintext creds');
    assert.ok(rawLkgFile.includes('"aes-256-gcm+gzip"'), 'Must write monotonic last-known-good snapshot');

    // Verify manifest contains aggregate counts ONLY (zero PII / secrets)
    const manifest = JSON.parse(rawManifestFile);
    assert.equal(manifest.sessionCount, 1);
    assert.equal(manifest.workerServerCount, 2);
    assert.equal(manifest.tenantCount, 1);
    assert.equal(rawManifestFile.includes('923001112233'), false, 'Manifest must never leak phone numbers');
    assert.equal(rawManifestFile.includes('creator1@example.com'), false, 'Manifest must never leak emails');

    // Simulate main vault file getting corrupted/emptied -> must recover automatically from last-known-good!
    repoFiles.set('alix-vault/vault-primary.enc.json', { content: '{}', sha: 'corrupt_sha' });
    const freshSvc = new SessionCloudSyncService();
    const recovered = await freshSvc.pullVault();
    assert.ok(recovered, 'Must recover from last-known-good snapshot when main file is empty');
    assert.equal(recovered!.primaryPhone, '923001112233');
    assert.equal(recovered!.botSettings?.bot_name, 'DARKPRINCE MD');
    assert.deepEqual(recovered!.knownWorkerUrls, [
      'https://worker-a.herokuapp.com',
      'https://worker-b.herokuapp.com',
    ]);
  } finally {
    globalThis.fetch = originalFetch;
    process.env = savedEnv;
  }
});

test('GitHub Private Repo Vault automatically falls back to legacy vault/ path when GITHUB_BACKUP_PATH is unset', async () => {
  clearGitHubRepoVaultCaches();
  const savedEnv = { ...process.env };
  const originalFetch = globalThis.fetch;

  const repoFiles = new Map<string, { content: string; sha: string }>();

  try {
    process.env.GITHUB_TOKEN = 'ghp_legacy_vault_path_tok';
    process.env.GITHUB_BACKUP_REPO = 'alixowner/alixbot-legacy-path';
    process.env.ADMIN_PASSWORD = 'legacy-path-admin-pass';
    delete process.env.GITHUB_BACKUP_PATH;

    const secret = resolveVaultEncryptionSecret(process.env, 'github-repo');
    const legacyVault: MultiSessionVault = {
      version: 1,
      updatedAt: 1766000000000,
      primaryPhone: '923445556677',
      knownWorkerUrls: ['https://worker-legacy.herokuapp.com'],
      sessions: {
        '923445556677': {
          phone: '923445556677',
          role: 'primary',
          updatedAt: 1766000000000,
          files: { 'creds.json': '{"registered":true}' },
        },
      },
      botSettings: { bot_name: 'LEGACY FOLDER BOT', anti_link: 'true' },
    };
    const legacySettings: SettingsVault = {
      version: 1,
      updatedAt: 1766000000000,
      knownWorkerUrls: ['https://worker-legacy.herokuapp.com'],
      botSettings: { bot_name: 'LEGACY FOLDER BOT', anti_link: 'true' },
    };

    repoFiles.set('vault/vault-primary.enc.json', {
      content: JSON.stringify(encryptVaultPayload(legacyVault, secret)),
      sha: 'l_sha_1',
    });
    repoFiles.set('vault/settings-primary.enc.json', {
      content: JSON.stringify(await encryptSettingsVaultAsync(legacySettings, secret)),
      sha: 'l_sha_2',
    });

    globalThis.fetch = (async (input: any, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method || 'GET').toUpperCase();
      if (url === 'https://api.github.com/repos/alixowner/alixbot-legacy-path' && method === 'GET') {
        return new Response(JSON.stringify({ private: true, default_branch: 'main' }), { status: 200 });
      }
      const ghMatch = url.match(/\/contents\/([^?]+)/);
      if (ghMatch && method === 'GET') {
        const filePath = decodeURIComponent(ghMatch[1]);
        const item = repoFiles.get(filePath);
        if (!item) return new Response(JSON.stringify({ message: 'Not Found' }), { status: 404 });
        return new Response(
          JSON.stringify({
            sha: item.sha,
            content: Buffer.from(item.content, 'utf-8').toString('base64'),
            encoding: 'base64',
          }),
          { status: 200 }
        );
      }
      return new Response('Not Found', { status: 404 });
    }) as typeof fetch;

    const coldBootSvc = new SessionCloudSyncService();
    const [recoveredVault, recoveredSettings] = await Promise.all([
      coldBootSvc.pullVault(),
      coldBootSvc.pullSettingsVault(),
    ]);
    assert.ok(recoveredVault, 'Must recover vault stored under legacy vault/ folder');
    assert.equal(coldBootSvc.didLastPullFail(), false);
    assert.equal(recoveredVault!.primaryPhone, '923445556677');
    assert.equal(recoveredVault!.botSettings?.anti_link, 'true');
    assert.ok(recoveredSettings, 'Must recover settings stored under legacy vault/ folder');
    assert.equal(coldBootSvc.didLastSettingsPullFail(), false);
    assert.equal(recoveredSettings!.botSettings.bot_name, 'LEGACY FOLDER BOT');
  } finally {
    globalThis.fetch = originalFetch;
    process.env = savedEnv;
    clearGitHubRepoVaultCaches();
  }
});

test('evaluateVaultShrinkGuard blocks unexplained session, worker, and tenant wipes while honoring explicit removals', () => {
  const remote: MultiSessionVault = {
    version: 1,
    updatedAt: 1000,
    primaryPhone: '923001112233',
    knownWorkerUrls: ['https://w1.herokuapp.com', 'https://w2.herokuapp.com'],
    sessions: {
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
    },
    botSettings: {
      cluster_worker_urls: 'https://w1.herokuapp.com\nhttps://w2.herokuapp.com',
      multi_tenant_platform_snapshot_v1: JSON.stringify({
        v: 1,
        users: [{ id: 'u1' }, { id: 'u2' }],
      }),
    },
  };

  // Unexplained drop of sessions -> BLOCKED
  const droppedSession = evaluateVaultShrinkGuard({
    outgoing: { ...remote, sessions: { '923001112233': remote.sessions['923001112233'] } },
    remoteBaseline: remote,
    explicitlyRemovedPhones: [],
  });
  assert.equal(droppedSession.blocked, true);

  // Explicit removal of 923004445566 -> ALLOWED
  const explicitRemoval = evaluateVaultShrinkGuard({
    outgoing: { ...remote, sessions: { '923001112233': remote.sessions['923001112233'] } },
    remoteBaseline: remote,
    explicitlyRemovedPhones: ['923004445566'],
  });
  assert.equal(explicitRemoval.blocked, false);

  // Unexplained wipe of Heroku worker URLs -> BLOCKED
  const wipedWorkers = evaluateVaultShrinkGuard({
    outgoing: {
      ...remote,
      knownWorkerUrls: [],
      botSettings: { ...remote.botSettings, cluster_worker_urls: '' },
    },
    remoteBaseline: remote,
    explicitlyRemovedWorkerUrls: [],
  });
  assert.equal(wipedWorkers.blocked, true);

  // Unexplained wipe of Bot Creator tenant accounts -> BLOCKED
  const wipedTenants = evaluateVaultShrinkGuard({
    outgoing: {
      ...remote,
      botSettings: {
        ...remote.botSettings,
        multi_tenant_platform_snapshot_v1: JSON.stringify({ v: 1, users: [] }),
      },
    },
    remoteBaseline: remote,
    explicitlyClearedAllTenants: false,
  });
  assert.equal(wipedTenants.blocked, true);
});

test('local encrypted disaster-recovery mirror round-trips vault and settings atomically', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'alixbot-mirror-'));
  try {
    const svc = new SessionCloudSyncService();
    const vault: MultiSessionVault = {
      version: 1,
      updatedAt: 1767000000000,
      primaryPhone: '923112223344',
      knownWorkerUrls: ['https://w-local.herokuapp.com'],
      sessions: {
        '923112223344': {
          phone: '923112223344',
          role: 'primary',
          updatedAt: 1767000000000,
          files: { 'creds.json': '{"registered":true}' },
        },
      },
      botSettings: { bot_name: 'LOCAL MIRROR BOT' },
    };
    const settingsVault: SettingsVault = {
      version: 1,
      updatedAt: 1767000000000,
      botSettings: { bot_name: 'LOCAL MIRROR BOT', prefix: '!' },
    };

    assert.equal(svc.writeLocalEncryptedVaultMirror(vault, tmpDir), true);
    assert.equal(svc.writeLocalEncryptedSettingsMirror(settingsVault, tmpDir), true);

    const restoredVault = svc.readLocalEncryptedVaultMirror(tmpDir);
    const restoredSettings = svc.readLocalEncryptedSettingsMirror(tmpDir);
    assert.ok(restoredVault);
    assert.equal(restoredVault!.primaryPhone, '923112223344');
    assert.equal(restoredVault!.botSettings?.bot_name, 'LOCAL MIRROR BOT');
    assert.ok(restoredSettings);
    assert.equal(restoredSettings!.botSettings.prefix, '!');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('github-repo content-hash deduplication skips redundant commits on periodic heartbeat and commits immediately on real data changes', async () => {
  const prevEnv = { ...process.env };
  const originalFetch = globalThis.fetch;
  let vaultPutCount = 0;

  try {
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    delete process.env.UPSTASH_REDIS_REST_URL;
    delete process.env.UPSTASH_REDIS_REST_TOKEN;
    process.env.ADMIN_PASSWORD = 'dedupe-test-password';
    process.env.GITHUB_TOKEN = 'ghp_dedupe_test_token';
    process.env.GITHUB_BACKUP_REPO = 'dedupeowner/vault-dedupe';

    clearGitHubRepoVaultCaches();

    globalThis.fetch = (async (input: any, init?: any) => {
      const url = String(input);
      const method = String(init?.method || 'GET').toUpperCase();
      if (url === 'https://api.github.com/repos/dedupeowner/vault-dedupe' && method === 'GET') {
        return new Response(JSON.stringify({ private: true, default_branch: 'main' }), { status: 200 });
      }
      if (url.includes('/contents/') && method === 'GET') {
        return new Response('Not Found', { status: 404 });
      }
      if (url.includes('/contents/alix-vault/vault-primary.enc.json') && method === 'PUT') {
        vaultPutCount++;
        return new Response(
          JSON.stringify({ content: { sha: `sha_${vaultPutCount}` }, commit: { sha: `c_${vaultPutCount}` } }),
          { status: 200 }
        );
      }
      if (url.includes('/contents/') && method === 'PUT') {
        return new Response(
          JSON.stringify({ content: { sha: 'sha_aux' }, commit: { sha: 'c_aux' } }),
          { status: 200 }
        );
      }
      return new Response('Not Found', { status: 404 });
    }) as any;

    const svc = new SessionCloudSyncService();
    const baseVault: MultiSessionVault = {
      version: 1,
      updatedAt: 1700000001000,
      primaryPhone: '923001112233',
      knownWorkerUrls: ['https://w1.herokuapp.com'],
      sessions: {
        '923001112233': {
          phone: '923001112233',
          role: 'primary',
          updatedAt: 1700000001000,
          files: { 'creds.json': '{"registered":true}' },
        },
      },
      botSettings: { bot_name: 'DEDUPE BOT' },
    };

    assert.equal(await svc.pushVault(baseVault), true);
    assert.equal(vaultPutCount, 1);

    // Periodic heartbeat with identical data (only updatedAt bumped) -> must skip redundant commit!
    assert.equal(await svc.pushVault({ ...baseVault, updatedAt: 1700000999000 }), true);
    assert.equal(vaultPutCount, 1, 'Identical vault content must not trigger redundant GitHub commits');

    // Real data change (new worker server added) -> must commit immediately!
    assert.equal(
      await svc.pushVault({
        ...baseVault,
        updatedAt: 1700001999000,
        knownWorkerUrls: ['https://w1.herokuapp.com', 'https://w2.herokuapp.com'],
      }),
      true
    );
    assert.equal(vaultPutCount, 2, 'Changed vault content must commit immediately to GitHub Repo');
  } finally {
    globalThis.fetch = originalFetch;
    for (const k of Object.keys(process.env)) {
      if (!(k in prevEnv)) delete process.env[k];
    }
    Object.assign(process.env, prevEnv);
    clearGitHubRepoVaultCaches();
  }
});

test('GitHub Private Repo handles brand-new empty repo HTTP 409 on boot pull and commits initial paired session + settings cleanly', async () => {
  const prevEnv = { ...process.env };
  const originalFetch = globalThis.fetch;
  const writtenPaths: string[] = [];

  try {
    process.env.ADMIN_PASSWORD = 'empty-repo-password';
    process.env.GITHUB_TOKEN = 'ghp_empty_repo_123';
    process.env.GITHUB_BACKUP_REPO = 'aligillanidev/alixbot';
    clearGitHubRepoVaultCaches();

    globalThis.fetch = (async (input: any, init?: any) => {
      const url = String(input);
      const method = String(init?.method || 'GET').toUpperCase();
      if (url === 'https://api.github.com/repos/aligillanidev/alixbot' && method === 'GET') {
        return new Response(JSON.stringify({ private: true, default_branch: 'main' }), { status: 200 });
      }
      if (url.includes('/contents/') && method === 'GET') {
        return new Response(JSON.stringify({ message: 'This repository is empty.' }), { status: 409 });
      }
      if (url.includes('/contents/') && method === 'PUT') {
        const match = url.match(/\/contents\/(.+)$/);
        if (match) writtenPaths.push(decodeURIComponent(match[1]));
        return new Response(
          JSON.stringify({ content: { sha: 'sha_ok_1' }, commit: { sha: 'commit_ok_1' } }),
          { status: 201 }
        );
      }
      return new Response('Not Found', { status: 404 });
    }) as any;

    const svc = new SessionCloudSyncService();
    assert.equal(svc.getProvider(), 'github-repo');

    // Brand-new empty repo returns HTTP 409 -> must return null cleanly WITHOUT flagging pull failed!
    const pulled = await svc.pullVault();
    assert.equal(pulled, null);
    assert.equal(svc.didLastPullFail(), false);

    // Newly paired session & settings MUST push cleanly into alix-vault/
    const pairedVault: MultiSessionVault = {
      version: 1,
      updatedAt: Date.now(),
      primaryPhone: '923009998877',
      sessions: {
        '923009998877': {
          phone: '923009998877',
          role: 'primary',
          updatedAt: Date.now(),
          files: { 'creds.json': '{"registered":true,"me":{"id":"923009998877:1@s.whatsapp.net"}}' },
        },
      },
      botSettings: { bot_name: 'ALIXBOT', auto_view_once: 'true', anti_link: 'true' },
    };

    const ok = await svc.pushVault(pairedVault);
    assert.equal(ok, true, 'Empty GitHub repo must accept first vault push cleanly');
    assert.ok(writtenPaths.includes('alix-vault/vault-primary.enc.json'));
    assert.ok(writtenPaths.includes('alix-vault/last-known-good-primary.enc.json'));
    assert.ok(writtenPaths.includes('alix-vault/manifest-primary.json'));
  } finally {
    globalThis.fetch = originalFetch;
    for (const k of Object.keys(process.env)) {
      if (!(k in prevEnv)) delete process.env[k];
    }
    Object.assign(process.env, prevEnv);
    clearGitHubRepoVaultCaches();
  }
});

test('compactMultiSessionVault trims bloated 9-worker Signal ratchet files while preserving all 9 workers, sessions, 12 Bot Creators, and 192 settings', () => {
  const now = Date.now();
  const makeBloatedFiles = (phone: string): Record<string, string> => {
    const files: Record<string, string> = {
      'creds.json': JSON.stringify({ registered: true, me: { id: `${phone}:1@s.whatsapp.net` } }),
      'companion_mode.json': JSON.stringify({ mode: 'android', updatedAt: now }),
      'app-state-sync-key-AAAA.json': '{"keyData":"abc"}',
    };
    const filler = 'x'.repeat(1800);
    for (let i = 1; i <= 120; i++) {
      files[`pre-key-${i}.json`] = JSON.stringify({ id: i, k: filler.slice(0, 400) });
      files[`session-92300${String(i).padStart(7, '0')}.0.json`] = JSON.stringify({ c: filler });
      files[`sender-key-120363${i}@g.us--${phone}.json`] = JSON.stringify({ s: filler });
      files[`lid-mapping-${i}.json`] = `"${phone}"`;
    }
    return files;
  };

  const workerVaults: NonNullable<MultiSessionVault['workerVaults']> = {};
  const workerUrls: string[] = [];
  for (let w = 1; w <= 9; w++) {
    const url = `https://worker-${w}-alixbot.herokuapp.com`;
    workerUrls.push(url);
    const wSessions: Record<string, any> = {};
    for (let s = 1; s <= 4; s++) {
      const phone = `9230${w}000000${s}`;
      wSessions[phone] = {
        phone,
        role: s === 1 ? 'primary' : 'secondary',
        userJid: `${phone}@s.whatsapp.net`,
        updatedAt: now,
        files: makeBloatedFiles(phone),
      };
    }
    workerVaults[url] = { workerUrl: url, updatedAt: now, sessions: wSessions };
  }

  const botSettings: Record<string, string> = {
    cluster_worker_urls: workerUrls.join('\n'),
    multi_tenant_platform_snapshot_v1: JSON.stringify({
      v: 1,
      updatedAt: now,
      users: Array.from({ length: 12 }, (_, idx) => ({
        id: `usr_${idx + 1}`,
        username: `creator_${idx + 1}`,
        email: `creator_${idx + 1}@alixbot.site`,
        password_hash: 'hash_ok',
        created_at: now,
        updated_at: now,
      })),
      configs: [],
      pages: [],
      connections: [],
    }),
  };
  for (let i = 1; i <= 190; i++) {
    botSettings[`setting_key_${i}`] = `🚀 value_${i}`;
  }

  const bloatedVault: MultiSessionVault = {
    version: 1,
    updatedAt: now,
    primaryPhone: '923001112233',
    knownWorkerUrls: workerUrls,
    sessions: {
      '923001112233': {
        phone: '923001112233',
        role: 'primary',
        updatedAt: now,
        files: makeBloatedFiles('923001112233'),
      },
      '923004445566': {
        phone: '923004445566',
        role: 'secondary',
        updatedAt: now,
        files: makeBloatedFiles('923004445566'),
      },
    },
    workerVaults,
    botSettings,
  };

  const beforeBytes = JSON.stringify(bloatedVault).length;
  const { vault: compacted, trimmedFiles } = compactMultiSessionVault(bloatedVault);
  const afterBytes = JSON.stringify(compacted).length;

  assert.ok(trimmedFiles > 10_000, `Expected >10,000 stale auth files trimmed, got ${trimmedFiles}`);
  assert.ok(afterBytes < beforeBytes * 0.25, `Expected >75% size reduction (${beforeBytes} -> ${afterBytes})`);
  assert.equal(Object.keys(compacted.sessions).length, 2);
  assert.equal(Object.keys(compacted.workerVaults || {}).length, 9);
  assert.equal(Object.keys(compacted.botSettings || {}).length, 192);
  const creators = JSON.parse(compacted.botSettings!.multi_tenant_platform_snapshot_v1);
  assert.equal(creators.users.length, 12);

  for (const wUrl of workerUrls) {
    const wEntry = compacted.workerVaults![wUrl];
    assert.equal(Object.keys(wEntry.sessions).length, 4);
    for (const sess of Object.values(wEntry.sessions)) {
      assert.ok(sess.files['creds.json'], 'creds.json must always survive compaction');
      assert.ok(sess.files['companion_mode.json'], 'companion_mode.json must always survive compaction');
      assert.ok(sess.files['app-state-sync-key-AAAA.json'], 'app-state-sync keys must survive compaction');
      assert.ok(sess.files['pre-key-120.json'], 'highest-numbered pre-key must survive compaction');
      assert.equal(sess.files['pre-key-1.json'], undefined, 'oldest pre-key must be trimmed');
      const sessFileBytes = Object.entries(sess.files).reduce((acc, [k, v]) => acc + k.length + v.length, 0);
      assert.ok(sessFileBytes <= 170 * 1024, `Worker backup session must stay compact (got ${sessFileBytes} bytes)`);
    }
  }
});

test('BotDatabase caches getClusterConfigSyncHash, invalidates on mutations, and compacts worker vault backups', () => {
  const db = new BotDatabase(':memory:');
  assert.equal(db.hasWorkerVaultBackups(), false);

  const hash1 = db.getClusterConfigSyncHash();
  const hash2 = db.getClusterConfigSyncHash();
  assert.equal(hash1, hash2);

  db.updateSetting('bot_name', 'ALIX ULTRA BOT');
  const hash3 = db.getClusterConfigSyncHash();
  assert.notEqual(hash3, hash1, 'Updating a syncable setting must invalidate cached syncHash');

  const addedJoin = db.createAutoJoin({
    type: 'channel',
    original_link: 'https://whatsapp.com/channel/0029VaTEST123456',
    title: 'Test Channel',
    enabled: true,
  });
  const hash4 = db.getClusterConfigSyncHash();
  assert.notEqual(hash4, hash3, 'Adding an auto-join rule must invalidate cached syncHash');

  db.deleteAutoJoin(addedJoin.id);
  const hash5 = db.getClusterConfigSyncHash();
  assert.equal(hash5, hash3, 'Deleting the auto-join rule must restore the previous hash');

  const bloatedWorkerSessions: Record<string, any> = {
    '923007778899': {
      phone: '923007778899',
      role: 'primary',
      updatedAt: Date.now(),
      files: {
        'creds.json': '{"registered":true}',
        ...Object.fromEntries(
          Array.from({ length: 150 }, (_, i) => [`session-peer-${i}.0.json`, JSON.stringify({ d: 'a'.repeat(1200) })])
        ),
      },
    },
  };
  const { sessions: expectedCompact } = compactWorkerVaultSessions(bloatedWorkerSessions);
  db.upsertWorkerVaultBackup('https://worker-a.herokuapp.com', bloatedWorkerSessions);
  assert.equal(db.hasWorkerVaultBackups(), true);

  const restored = db.getWorkerVaultBackup('https://worker-a.herokuapp.com');
  assert.ok(restored);
  assert.equal(restored!.sessionCount, 1);
  assert.ok(restored!.sessions['923007778899'].files['creds.json']);
  assert.equal(
    Object.keys(restored!.sessions['923007778899'].files).length,
    Object.keys(expectedCompact['923007778899'].files).length
  );
  assert.ok(Object.keys(restored!.sessions['923007778899'].files).length <= 26);
});

test('github-repo ignores nested volatile timestamps (session/worker updatedAt, last_cluster_sync_at) and throttles duplicate LKG uploads within 6h', async () => {
  const prevEnv = { ...process.env };
  const originalFetch = globalThis.fetch;
  let vaultPutCount = 0;
  let lkgPutCount = 0;

  try {
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    delete process.env.UPSTASH_REDIS_REST_URL;
    delete process.env.UPSTASH_REDIS_REST_TOKEN;
    process.env.ADMIN_PASSWORD = 'nested-dedupe-password';
    process.env.GITHUB_TOKEN = 'ghp_nested_dedupe_token';
    process.env.GITHUB_BACKUP_REPO = 'dedupeowner/nested-vault-dedupe';

    clearGitHubRepoVaultCaches();

    globalThis.fetch = (async (input: any, init?: any) => {
      const url = String(input);
      const method = String(init?.method || 'GET').toUpperCase();
      if (url === 'https://api.github.com/repos/dedupeowner/nested-vault-dedupe' && method === 'GET') {
        return new Response(JSON.stringify({ private: true, default_branch: 'main' }), { status: 200 });
      }
      if (url.includes('/contents/') && method === 'GET') {
        return new Response('Not Found', { status: 404 });
      }
      if (url.includes('/contents/alix-vault/vault-primary.enc.json') && method === 'PUT') {
        vaultPutCount++;
        return new Response(
          JSON.stringify({ content: { sha: `vsha_${vaultPutCount}` }, commit: { sha: `vc_${vaultPutCount}` } }),
          { status: 200 }
        );
      }
      if (url.includes('/contents/alix-vault/last-known-good-primary.enc.json') && method === 'PUT') {
        lkgPutCount++;
        return new Response(
          JSON.stringify({ content: { sha: `lsha_${lkgPutCount}` }, commit: { sha: `lc_${lkgPutCount}` } }),
          { status: 200 }
        );
      }
      if (url.includes('/contents/') && method === 'PUT') {
        return new Response(
          JSON.stringify({ content: { sha: 'sha_aux' }, commit: { sha: 'c_aux' } }),
          { status: 200 }
        );
      }
      return new Response('Not Found', { status: 404 });
    }) as any;

    const svc = new SessionCloudSyncService();
    const baseTime = 1710000000000;
    const baseVault: MultiSessionVault = {
      version: 1,
      updatedAt: baseTime,
      primaryPhone: '923001112233',
      knownWorkerUrls: ['https://w1.herokuapp.com'],
      sessions: {
        '923001112233': {
          phone: '923001112233',
          role: 'primary',
          updatedAt: baseTime,
          files: { 'creds.json': '{"registered":true}' },
        },
      },
      workerVaults: {
        'https://w1.herokuapp.com': {
          workerUrl: 'https://w1.herokuapp.com',
          updatedAt: baseTime,
          sessions: {
            '923441112233': {
              phone: '923441112233',
              role: 'primary',
              updatedAt: baseTime,
              files: { 'creds.json': '{"registered":true}' },
            },
          },
        },
      },
      botSettings: {
        bot_name: 'NESTED DEDUPE BOT',
        last_cluster_sync_at: String(baseTime),
        bot_settings_timestamps_v1: JSON.stringify({
          bot_name: baseTime,
          last_cluster_sync_at: baseTime,
          master_prompt_generated_at: baseTime,
        }),
      },
    };

    assert.equal(await svc.pushVault(baseVault), true);
    assert.equal(vaultPutCount, 1);
    assert.equal(lkgPutCount, 1);

    // Bump ONLY nested session/worker updatedAt & last_cluster_sync_at timestamps -> must NOT commit!
    assert.equal(
      await svc.pushVault({
        ...baseVault,
        updatedAt: baseTime + 60_000,
        sessions: {
          '923001112233': {
            ...baseVault.sessions['923001112233'],
            updatedAt: baseTime + 60_000,
          },
        },
        workerVaults: {
          'https://w1.herokuapp.com': {
            workerUrl: 'https://w1.herokuapp.com',
            updatedAt: baseTime + 60_000,
            sessions: {
              '923441112233': {
                ...baseVault.workerVaults!['https://w1.herokuapp.com'].sessions['923441112233'],
                updatedAt: baseTime + 60_000,
              },
            },
          },
        },
        botSettings: {
          bot_name: 'NESTED DEDUPE BOT',
          last_cluster_sync_at: String(baseTime + 60_000),
          bot_settings_timestamps_v1: JSON.stringify({
            bot_name: baseTime,
            last_cluster_sync_at: baseTime + 60_000,
            master_prompt_generated_at: baseTime + 60_000,
          }),
        },
      }),
      true
    );
    assert.equal(vaultPutCount, 1, 'Volatile nested updatedAt and cluster sync timestamps must not trigger GitHub commits');

    // Change actual session creds with same richness -> main vault commits immediately, duplicate LKG skipped within 6h!
    assert.equal(
      await svc.pushVault({
        ...baseVault,
        updatedAt: baseTime + 120_000,
        sessions: {
          '923001112233': {
            phone: '923001112233',
            role: 'primary',
            updatedAt: baseTime + 120_000,
            files: { 'creds.json': '{"registered":true,"noiseKey":"rotated"}' },
          },
        },
      }),
      true
    );
    assert.equal(vaultPutCount, 2, 'Real creds.json change must commit immediately');
    assert.equal(lkgPutCount, 1, 'Same-richness LKG commit should be throttled within 6h');
    const baseline = svc.getLastPulledVaultSettingsBaseline();
    assert.ok(baseline, 'Lightweight settings baseline should be populated after pushVault');
    assert.equal(baseline?.botSettings?.bot_name, 'NESTED DEDUPE BOT');
    assert.deepEqual(baseline?.knownWorkerUrls, ['https://w1.herokuapp.com']);
    assert.deepEqual(baseline?.sessions, {});
    assert.equal(baseline?.workerVaults, undefined);
  } finally {
    globalThis.fetch = originalFetch;
    for (const k of Object.keys(process.env)) {
      if (!(k in prevEnv)) delete process.env[k];
    }
    Object.assign(process.env, prevEnv);
    clearGitHubRepoVaultCaches();
  }
});

test('mergeRemoteVaultProtection preserves deletedCustomCommands and deletedCategories without resurrecting from remoteVault', () => {
  const remoteVault: MultiSessionVault = {
    version: 1,
    updatedAt: 1000,
    primaryPhone: '923001112233',
    sessions: {
      '923001112233': {
        phone: '923001112233',
        role: 'primary',
        updatedAt: 1000,
        files: { 'creds.json': '{"registered":true}' },
      },
    },
    customCommands: [
      {
        name: 'deletedplugin',
        description: 'Should stay deleted',
        category: 'OldCat',
        response: 'hi',
        aliases: '',
        enabled: 1,
        source_code: null,
        file_name: null,
        is_js: 0,
        created_at: 800,
        updated_at: 900,
      },
      {
        name: 'keptplugin',
        description: 'Should stay',
        category: 'General',
        response: 'kept',
        aliases: '',
        enabled: 1,
        source_code: null,
        file_name: null,
        is_js: 0,
        created_at: 800,
        updated_at: 900,
      },
    ],
    customCategories: [{ name: 'OldCat', description: 'Old', created_at: 800 }],
    deletedBuiltInCommands: ['rebornbuiltin'],
  };

  const localVault: MultiSessionVault = {
    version: 1,
    updatedAt: 2500,
    primaryPhone: '923001112233',
    sessions: remoteVault.sessions,
    customCommands: [
      {
        name: 'rebornbuiltin',
        description: 'Re-added built-in',
        category: 'General',
        response: 'reborn',
        aliases: '',
        enabled: 1,
        source_code: null,
        file_name: null,
        is_js: 0,
        created_at: 2000,
        updated_at: 2100,
      },
    ],
    customCategories: [],
    deletedBuiltInCommands: [],
    deletedCustomCommands: [{ name: 'deletedplugin', deletedAt: 2000 }],
    deletedCategories: [{ name: 'OldCat', deletedAt: 2000 }],
  };

  const merged = mergeRemoteVaultProtection(localVault, remoteVault);
  assert.ok(!merged.customCommands?.some((c) => c.name === 'deletedplugin'), 'Deleted custom command must not resurrect');
  assert.ok(merged.customCommands?.some((c) => c.name === 'keptplugin'), 'Non-deleted remote command preserved');
  assert.ok(merged.customCommands?.some((c) => c.name === 'rebornbuiltin'), 'Reborn built-in preserved');
  assert.ok(!merged.deletedBuiltInCommands?.includes('rebornbuiltin'), 'Reborn built-in cleared from deletedBuiltIns');
  assert.ok(!merged.customCategories?.some((c) => c.name === 'OldCat'), 'Deleted category must not resurrect');
  assert.equal(merged.deletedCustomCommands?.[0]?.name, 'deletedplugin');
  assert.equal(merged.deletedCategories?.[0]?.name, 'oldcat');
});




