import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_HEROKU_WORKER_URLS,
  getDefaultHerokuWorkerUrls,
  parseClusterWorkerUrls,
} from './clusterBalancer.ts';
import {
  GITHUB_BOT_SETTINGS_PATH,
  GITHUB_HEROKU_SERVERS_PATH,
  buildPortableBotSettingsPayload,
  clearGitHubConfigSyncCaches,
  pullBotConfigFromGitHub,
  pushBotSettingsToGitHub,
  pushHerokuServersToGitHub,
} from './githubConfigSync.ts';
import { clearGitHubRepoVaultCaches } from './githubRepoVault.ts';

test('DEFAULT_HEROKU_WORKER_URLS contains all 9 Heroku worker servers and excludes selfOrigin', () => {
  assert.equal(DEFAULT_HEROKU_WORKER_URLS.length, 9);
  assert.ok(DEFAULT_HEROKU_WORKER_URLS.includes('https://aligillani-node2-4a2fa6aa2ec0.herokuapp.com'));
  assert.ok(DEFAULT_HEROKU_WORKER_URLS.includes('https://aligillani-node10-50d1c069ac90.herokuapp.com'));

  const filtered = getDefaultHerokuWorkerUrls('https://aligillani-node5-011430042a9f.herokuapp.com/');
  assert.equal(filtered.length, 8);
  assert.equal(filtered.includes('https://aligillani-node5-011430042a9f.herokuapp.com'), false);

  // Concatenated URLs pasted back-to-back must split into clean individual origins
  const pasted =
    'https://aligillani-node2-4a2fa6aa2ec0.herokuapp.com/https://aligillani-node3-94ebf2d946da.herokuapp.com/';
  assert.deepEqual(parseClusterWorkerUrls(pasted), [
    'https://aligillani-node2-4a2fa6aa2ec0.herokuapp.com',
    'https://aligillani-node3-94ebf2d946da.herokuapp.com',
  ]);
});

test('buildPortableBotSettingsPayload excludes secrets, node-local keys, and oversized values', () => {
  const payload = buildPortableBotSettingsPayload(
    {
      bot_name: 'MR ALI MD',
      prefix: '!',
      owner_name: 'Ali',
      github_commands_token: 'ghp_secret_must_not_leak',
      supabase_url: 'https://secret.supabase.co',
      api_key_custom: 'sk-secret',
      render_url: 'https://self.herokuapp.com',
      cluster_worker_urls: 'https://node2.herokuapp.com',
      multi_tenant_platform_snapshot_v1: '{"big":true}',
      session_prefs_923001112233: '{"mode":"public"}',
      oversized_blob: 'x'.repeat(70_000),
    },
    { bot_name: 12345, prefix: 22345, github_commands_token: 99999 },
    50000
  );

  assert.deepEqual(payload.botSettings, {
    bot_name: 'MR ALI MD',
    owner_name: 'Ali',
    prefix: '!',
  });
  assert.deepEqual(payload.settingTimestamps, {
    bot_name: 12345,
    prefix: 22345,
  });
});

test('GitHub bot settings & Heroku servers push, skip unchanged writes, and pull back cleanly', async () => {
  clearGitHubConfigSyncCaches();
  clearGitHubRepoVaultCaches();

  const remote = new Map<string, { content: string; sha: string }>();
  let putCount = 0;
  let seq = 1;
  const origFetch = globalThis.fetch;

  globalThis.fetch = (async (input: any, init?: RequestInit) => {
    const url = String(input);
    const method = String(init?.method || 'GET').toUpperCase();
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;

    if (method === 'GET' && /\/repos\/org1\/botrepo$/.test(url)) {
      return new Response(JSON.stringify({ private: true, default_branch: 'main' }), { status: 200 });
    }
    const m = url.match(/\/repos\/org1\/botrepo\/contents\/([^?]+)/);
    if (m) {
      const p = decodeURIComponent(m[1]);
      if (method === 'GET') {
        const hit = remote.get(p);
        if (!hit) return new Response('Not found', { status: 404 });
        return new Response(
          JSON.stringify({
            sha: hit.sha,
            encoding: 'base64',
            content: Buffer.from(hit.content, 'utf8').toString('base64'),
          }),
          { status: 200 }
        );
      }
      if (method === 'PUT') {
        putCount++;
        const content = Buffer.from(String(body.content || ''), 'base64').toString('utf8');
        const sha = `sha_${seq++}`;
        remote.set(p, { content, sha });
        return new Response(
          JSON.stringify({ content: { sha }, commit: { sha: `commit_${seq++}` } }),
          { status: 200 }
        );
      }
    }
    return new Response('Unhandled', { status: 404 });
  }) as any;

  const env: NodeJS.ProcessEnv = {
    GITHUB_REPO: 'https://github.com/org1/botrepo',
    GITHUB_TOKEN: 'ghp_test_token_12345',
  };

  try {
    const s1 = await pushBotSettingsToGitHub(
      { bot_name: 'MR ALI MD', prefix: '.', github_commands_token: 'ghp_never' },
      { bot_name: 1000, prefix: 2000 },
      { env }
    );
    assert.equal(s1.synced, true);
    assert.equal(s1.skipped, false);
    assert.equal(putCount, 1);
    assert.equal(remote.has(GITHUB_BOT_SETTINGS_PATH), true);
    assert.equal(remote.get(GITHUB_BOT_SETTINGS_PATH)!.content.includes('ghp_never'), false);

    // Repeating identical settings skips the commit
    const s2 = await pushBotSettingsToGitHub(
      { bot_name: 'MR ALI MD', prefix: '.' },
      { bot_name: 9999, prefix: 9999 },
      { env }
    );
    assert.equal(s2.synced, true);
    assert.equal(s2.skipped, true);
    assert.equal(putCount, 1);

    const h1 = await pushHerokuServersToGitHub(
      {
        workers: ['https://aligillani-node2-4a2fa6aa2ec0.herokuapp.com/'],
        strategy: 'least_loaded',
        updatedAt: 5000,
      },
      {},
      { env }
    );
    assert.equal(h1.synced, true);
    assert.equal(putCount, 2);
    assert.equal(remote.has(GITHUB_HEROKU_SERVERS_PATH), true);

    clearGitHubConfigSyncCaches();
    const pulled = await pullBotConfigFromGitHub({}, env);
    assert.equal(pulled.ok, true);
    assert.equal(pulled.settings?.botSettings.bot_name, 'MR ALI MD');
    assert.deepEqual(pulled.servers?.workers, [
      'https://aligillani-node2-4a2fa6aa2ec0.herokuapp.com',
    ]);

    // Cold-boot dedup: clearing caches (like after a restart) must still skip commits
    // when remote content hash already matches — prevents Heroku auto-deploy restart loops!
    clearGitHubConfigSyncCaches();
    const sCold = await pushBotSettingsToGitHub(
      { bot_name: 'MR ALI MD', prefix: '.', github_commands_token: 'ghp_never' },
      { bot_name: 99999, prefix: 99999 },
      { env }
    );
    assert.equal(sCold.synced, true);
    assert.equal(sCold.skipped, true);
    assert.equal(putCount, 2, 'Cold-boot identical bot settings must not trigger a duplicate commit');

    const hCold = await pushHerokuServersToGitHub(
      {
        workers: ['https://aligillani-node2-4a2fa6aa2ec0.herokuapp.com'],
        strategy: 'least_loaded',
        updatedAt: 99999,
      },
      {},
      { env }
    );
    assert.equal(hCold.synced, true);
    assert.equal(hCold.skipped, true);
    assert.equal(putCount, 2, 'Cold-boot identical Heroku servers must not trigger a duplicate commit');
  } finally {
    globalThis.fetch = origFetch;
    clearGitHubConfigSyncCaches();
    clearGitHubRepoVaultCaches();
  }
});

test('loadLocalBotConfigFromDisk reads committed config/bot-settings.json cleanly', async () => {
  const { loadLocalBotConfigFromDisk } = await import('./githubConfigSync.ts');
  const localCfg = loadLocalBotConfigFromDisk(process.cwd());
  assert.ok(localCfg.settings, 'Expected config/bot-settings.json to load from disk');
  assert.ok(Object.keys(localCfg.settings.botSettings).length >= 10);
  assert.ok(Object.keys(localCfg.settings.settingTimestamps).length >= 1);
});

