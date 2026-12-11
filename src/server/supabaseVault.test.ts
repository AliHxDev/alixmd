import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import {
  detectCloudVaultProvider,
  encryptVaultPayload,
  encryptSettingsVaultAsync,
  resolveVaultEncryptionSecret,
  sanitizeUpstashRestConfig,
  SessionCloudSyncService,
  type MultiSessionVault,
  type SettingsVault,
} from './sessionCloudSync.ts';
import {
  testSupabaseVaultConnection,
  SUPABASE_SETUP_SQL,
  getSupabaseConfig,
  resolveSupabasePostgresUrl,
  resolveSupabaseServiceKey,
  detectSupabaseKeyRoleWarning,
  isSupabaseConfigured,
} from './supabaseVault.ts';
import { TenantPlatformService } from './tenantPlatform.ts';
import { BotDatabase } from './db.ts';

function startMockCloudServers() {
  const supabaseVaultStore = new Map<string, any>();
  const supabaseCommandsMirror = new Map<string, any>();
  const supabaseTenantsMirror = new Map<string, any>();
  const upstashStore = new Map<string, string>();
  let simulateMissingTable = false;

  const supabaseServer = http.createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    const body = Buffer.concat(chunks).toString('utf8');
    const url = new URL(req.url || '/', 'http://127.0.0.1');

    if (req.headers.apikey !== 'sb_service_role_test_key') {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ message: 'Invalid API key' }));
      return;
    }

    if (url.pathname === '/rest/v1/alix_cloud_vault') {
      if (simulateMissingTable) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ code: 'PGRST205', message: "Could not find the table 'public.alix_cloud_vault'" }));
        return;
      }
      if (req.method === 'GET') {
        const keyFilter = url.searchParams.get('vault_key');
        if (keyFilter && keyFilter.startsWith('eq.')) {
          const k = keyFilter.slice(3);
          const row = supabaseVaultStore.get(k);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(row ? [row] : []));
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(Array.from(supabaseVaultStore.values()).slice(0, 1)));
        return;
      }
      if (req.method === 'POST') {
        const rows = JSON.parse(body || '[]');
        for (const r of rows) {
          supabaseVaultStore.set(r.vault_key, r);
        }
        res.writeHead(201, { 'Content-Type': 'application/json' });
        res.end('');
        return;
      }
    }

    if (url.pathname === '/rest/v1/alix_custom_commands' && req.method === 'POST') {
      const rows = JSON.parse(body || '[]');
      for (const r of rows) supabaseCommandsMirror.set(r.name, r);
      res.writeHead(201, { 'Content-Type': 'application/json' });
      res.end('');
      return;
    }

    if (url.pathname === '/rest/v1/alix_tenant_accounts' && req.method === 'POST') {
      const rows = JSON.parse(body || '[]');
      for (const r of rows) supabaseTenantsMirror.set(r.user_id, r);
      res.writeHead(201, { 'Content-Type': 'application/json' });
      res.end('');
      return;
    }

    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ message: 'Not found' }));
  });

  const upstashServer = http.createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    const body = Buffer.concat(chunks).toString('utf8');
    const url = new URL(req.url || '/', 'http://127.0.0.1');

    if (req.headers.authorization !== 'Bearer upstash_test_token') {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Unauthorized' }));
      return;
    }

    if (url.pathname.startsWith('/get/')) {
      const key = decodeURIComponent(url.pathname.slice(5));
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ result: upstashStore.get(key) ?? null }));
      return;
    }
    if (url.pathname.startsWith('/set/') && req.method === 'POST') {
      const key = decodeURIComponent(url.pathname.slice(5));
      upstashStore.set(key, body);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ result: 'OK' }));
      return;
    }

    res.writeHead(404).end();
  });

  return {
    supabaseServer,
    upstashServer,
    supabaseVaultStore,
    supabaseCommandsMirror,
    supabaseTenantsMirror,
    upstashStore,
    setMissingTable(flag: boolean) {
      simulateMissingTable = flag;
    },
  };
}

test('Supabase takes Priority #1 and keeps encryption secret independent of Redis/GitHub tokens', () => {
  const envWithBoth: NodeJS.ProcessEnv = {
    SUPABASE_URL: 'https://demo.supabase.co',
    SUPABASE_SERVICE_ROLE_KEY: 'sb_secret_123',
    UPSTASH_REDIS_REST_URL: 'https://demo.upstash.io',
    UPSTASH_REDIS_REST_TOKEN: 'upstash_tok_456',
    GITHUB_TOKEN: 'ghp_tok_789',
  };
  assert.equal(detectCloudVaultProvider(envWithBoth), 'supabase');
  const secretWithRedis = resolveVaultEncryptionSecret(envWithBoth, 'supabase');
  assert.equal(secretWithRedis, 'sb_secret_123');

  // After user deletes Upstash Redis & GitHub tokens, Supabase encryption secret stays identical!
  const envAfterDeletingRedis: NodeJS.ProcessEnv = {
    SUPABASE_URL: 'https://demo.supabase.co',
    SUPABASE_SERVICE_ROLE_KEY: 'sb_secret_123',
  };
  assert.equal(detectCloudVaultProvider(envAfterDeletingRedis), 'supabase');
  assert.equal(resolveVaultEncryptionSecret(envAfterDeletingRedis, 'supabase'), secretWithRedis);
  assert.ok(SUPABASE_SETUP_SQL.includes('CREATE TABLE IF NOT EXISTS public.alix_cloud_vault'));
});

test('End-to-end Upstash Redis -> Supabase zero-loss migration preserves ALL custom commands, sessions & tenant accounts even AFTER deleting Redis', async () => {
  const mocks = startMockCloudServers();
  await new Promise<void>((resolve) => mocks.supabaseServer.listen(0, '127.0.0.1', resolve));
  await new Promise<void>((resolve) => mocks.upstashServer.listen(0, '127.0.0.1', resolve));

  const sbAddr = mocks.supabaseServer.address() as { port: number };
  const upAddr = mocks.upstashServer.address() as { port: number };
  const sbUrl = `http://127.0.0.1:${sbAddr.port}`;
  const upUrl = `http://127.0.0.1:${upAddr.port}`;

  const savedEnv = { ...process.env };
  try {
    // 1. Seed legacy Upstash Redis with encrypted Main Vault (commands + sessions + workerVaults) + Settings Vault (tenant accounts)
    const legacyRedisToken = 'upstash_test_token';
    const tenantSnapshot = JSON.stringify({
      version: 1,
      users: [{ id: 'usr_1', username: 'aliking', email: 'ali@example.com', updated_at: 1700000000 }],
      configs: [{ user_id: 'usr_1', bot_name: 'ALI KING MD', custom_slug: 'aliking', whatsapp_number: '923001112233', updated_at: 1700000000 }],
      pages: [],
      connections: [],
    });

    const legacyVault: MultiSessionVault = {
      version: 1,
      updatedAt: 1700000100,
      primaryPhone: '923001112233',
      sessions: {
        '923001112233': {
          phone: '923001112233',
          role: 'primary',
          updatedAt: 1700000100,
          files: { 'creds.json': '{"me":{"id":"923001112233@s.whatsapp.net"}}' },
        },
      },
      customCommands: [
        {
          name: 'vipmenu',
          description: 'VIP Menu JS',
          category: 'VIP',
          response: '',
          aliases: 'vm,vip',
          enabled: 1,
          source_code: 'module.exports = async () => "VIP";',
          file_name: 'vipmenu.js',
          is_js: 1,
          created_at: 1700000001,
          updated_at: 1700000002,
        },
        {
          name: 'fastping',
          description: 'Fast ping command',
          category: 'General',
          response: 'Pong!',
          aliases: 'fp',
          enabled: 1,
          source_code: null,
          file_name: null,
          is_js: 0,
          created_at: 1700000001,
          updated_at: 1700000003,
        },
      ],
      deletedBuiltInCommands: ['oldcmd'],
      botSettings: {
        bot_name: 'MR ALI MD PRO',
        cluster_worker_urls: 'https://worker2.herokuapp.com',
      },
    };
    const legacySettings: SettingsVault = {
      version: 1,
      updatedAt: 1700000200,
      botSettings: {
        bot_name: 'MR ALI MD PRO',
        cluster_worker_urls: 'https://worker2.herokuapp.com',
        multi_tenant_platform_snapshot_v1: tenantSnapshot,
      },
    };

    const mainEnv = encryptVaultPayload(legacyVault, legacyRedisToken);
    const settingsEnv = await encryptSettingsVaultAsync(legacySettings, legacyRedisToken);
    mocks.upstashStore.set('mr_ali_md:session_vault:v1', JSON.stringify(mainEnv));
    mocks.upstashStore.set('mr_ali_md:session_vault:v1:settings', JSON.stringify(settingsEnv));

    // 2. Configure Supabase alongside Upstash Redis (simulating migration window)
    delete process.env.SESSION_ENCRYPTION_KEY;
    delete process.env.ADMIN_PASSWORD;
    delete process.env.GITHUB_TOKEN;
    delete process.env.GH_TOKEN;
    delete process.env.PRIMARY_SERVER_URL;
    delete process.env.IS_CLUSTER_WORKER;
    process.env.SUPABASE_URL = sbUrl;
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'sb_service_role_test_key';
    process.env.UPSTASH_REDIS_REST_URL = upUrl;
    process.env.UPSTASH_REDIS_REST_TOKEN = legacyRedisToken;

    // 2a. Verify missing table detection works cleanly
    mocks.setMissingTable(true);
    const healthMissing = await testSupabaseVaultConnection();
    assert.equal(healthMissing.connected, true);
    assert.equal(healthMissing.needsTableSetup, true);
    mocks.setMissingTable(false);

    const healthOk = await testSupabaseVaultConnection();
    assert.equal(healthOk.connected, true);
    assert.equal(healthOk.needsTableSetup, false);

    // 3. Boot cloud sync -> triggers automatic zero-loss Upstash Redis -> Supabase migration!
    const sync1 = new SessionCloudSyncService();
    const migratedVault = await sync1.pullVault();
    assert.ok(migratedVault, 'Expected migrated vault from Upstash Redis');
    assert.equal(migratedVault!.customCommands?.length, 2, 'Both custom commands must migrate to Supabase');
    assert.equal(migratedVault!.customCommands![0].name, 'vipmenu');
    assert.equal(migratedVault!.sessions['923001112233']?.role, 'primary');
    assert.equal(migratedVault!.botSettings?.bot_name, 'MR ALI MD PRO');
    assert.ok(migratedVault!.botSettings?.multi_tenant_platform_snapshot_v1?.includes('aliking'));
    assert.ok(migratedVault!.migratedFromUpstashAt, 'migratedFromUpstashAt must be stamped');
    assert.equal(sync1.getStatus().lastMigratedFrom, 'upstash');

    // Allow fire-and-forget mirror writes to settle
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(mocks.supabaseCommandsMirror.size, 2, 'Readable alix_custom_commands mirror should contain both commands');
    assert.equal(mocks.supabaseTenantsMirror.size, 1, 'Readable alix_tenant_accounts mirror should contain tenant account');

    // 4. NOW DELETE UPSTASH REDIS COMPLETELY!
    delete process.env.UPSTASH_REDIS_REST_URL;
    delete process.env.UPSTASH_REDIS_REST_TOKEN;
    mocks.upstashStore.clear();

    // 5. Cold reboot with ONLY Supabase configured -> 100% of commands, sessions, settings & accounts restore cleanly!
    const sync2 = new SessionCloudSyncService();
    const restoredFromSupabase = await sync2.pullVault();
    const restoredSettings = await sync2.pullSettingsVault();

    assert.ok(restoredFromSupabase, 'Must restore cleanly from Supabase alone after Redis deletion');
    assert.equal(restoredFromSupabase!.customCommands?.length, 2);
    assert.equal(restoredFromSupabase!.customCommands!.find((c) => c.name === 'vipmenu')?.file_name, 'vipmenu.js');
    assert.equal(restoredFromSupabase!.customCommands!.find((c) => c.name === 'fastping')?.response, 'Pong!');
    assert.equal(restoredFromSupabase!.sessions['923001112233']?.phone, '923001112233');
    assert.equal(restoredSettings?.botSettings?.bot_name, 'MR ALI MD PRO');
    assert.ok(restoredSettings?.botSettings?.multi_tenant_platform_snapshot_v1?.includes('aliking'));
    assert.equal(sync2.didLastPullFail(), false);
  } finally {
    process.env = savedEnv;
    mocks.supabaseServer.close();
    mocks.upstashServer.close();
  }
});

test('Async tenant account signup & login run cleanly and fast without blocking', async () => {
  const memDb = new DatabaseSync(':memory:');
  const svc = new TenantPlatformService(memDb);

  const t0 = Date.now();
  const created = await svc.registerUserAsync({
    username: 'speedtester',
    email: 'speedtester@example.com',
    password: 'MyStrongPassword123',
  });
  const signupMs = Date.now() - t0;

  assert.equal(created.user.username, 'speedtester');
  assert.ok(created.token.startsWith('tnt_'));
  assert.ok(signupMs < 1500, `Async signup should be fast (took ${signupMs}ms)`);

  const t1 = Date.now();
  const loggedIn = await svc.loginUserAsync({
    identifier: 'speedtester@example.com',
    password: 'MyStrongPassword123',
  });
  const loginMs = Date.now() - t1;

  assert.equal(loggedIn.user.id, created.user.id);
  assert.ok(loggedIn.token.startsWith('tnt_'));
  assert.ok(loginMs < 1500, `Async login should be fast (took ${loginMs}ms)`);

  await assert.rejects(
    () => svc.loginUserAsync({ identifier: 'speedtester', password: 'WrongPassword' }),
    /Invalid email\/username or password/
  );
  memDb.close();
});

test('Direct Supabase PostgreSQL URI (SUPABASE_URL=postgresql://... or DATABASE_URL) is auto-detected for auto-migrations', () => {
  const pgUri = 'postgresql://postgres.demo123:supersecret@aws-0-ap-southeast-1.pooler.supabase.com:6543/postgres';

  // Case 1: User pastes Postgres URI directly into SUPABASE_URL
  const envInSupabaseUrl: NodeJS.ProcessEnv = {
    SUPABASE_URL: pgUri,
  };
  assert.equal(isSupabaseConfigured(envInSupabaseUrl), true);
  assert.equal(detectCloudVaultProvider(envInSupabaseUrl), 'supabase');
  assert.equal(resolveSupabasePostgresUrl(envInSupabaseUrl), pgUri);
  const cfg1 = getSupabaseConfig(envInSupabaseUrl);
  assert.equal(cfg1?.mode, 'postgres');
  assert.equal(cfg1?.postgresUrl, pgUri);
  assert.ok(resolveSupabaseServiceKey(envInSupabaseUrl).length >= 16);

  // Case 2: User sets standard DATABASE_URL or SUPABASE_DB_URL
  const envInDatabaseUrl: NodeJS.ProcessEnv = {
    DATABASE_URL: pgUri,
  };
  assert.equal(isSupabaseConfigured(envInDatabaseUrl), true);
  assert.equal(detectCloudVaultProvider(envInDatabaseUrl), 'supabase');
  assert.equal(resolveSupabaseServiceKey(envInDatabaseUrl), resolveSupabaseServiceKey(envInSupabaseUrl));

  // Case 3: Both HTTPS REST + Postgres URI -> rest mode with postgresUrl attached for auto-migrations
  const envHybrid: NodeJS.ProcessEnv = {
    SUPABASE_URL: 'https://demo123.supabase.co',
    SUPABASE_SERVICE_ROLE_KEY: 'sb_secret_xyz123',
    SUPABASE_DB_URL: pgUri,
  };
  const cfgHybrid = getSupabaseConfig(envHybrid);
  assert.equal(cfgHybrid?.mode, 'rest');
  assert.equal(cfgHybrid?.url, 'https://demo123.supabase.co');
  assert.equal(cfgHybrid?.postgresUrl, pgUri);
});

test('detectSupabaseKeyRoleWarning catches publishable/anon keys that silently break RLS persistence', () => {
  assert.ok(detectSupabaseKeyRoleWarning('sb_publishable_abc123456')?.includes('publishable (anon)'));

  // Build synthetic unsigned JWT with role=anon
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const anonPayload = Buffer.from(JSON.stringify({ role: 'anon', ref: 'demo' })).toString('base64url');
  const servicePayload = Buffer.from(JSON.stringify({ role: 'service_role', ref: 'demo' })).toString('base64url');

  assert.ok(detectSupabaseKeyRoleWarning(`${header}.${anonPayload}.sig`)?.includes('anon'));
  assert.equal(detectSupabaseKeyRoleWarning(`${header}.${servicePayload}.sig`), null);
  assert.equal(detectSupabaseKeyRoleWarning('sb_secret_prod_key_999'), null);
});

test('Full restart-survival roundtrip preserves tenant accounts, bot configs, worker URLs, and settings across fresh DB wipe', async () => {
  // 1. Instance A (before restart/deploy): create tenant account + custom bot + worker URL + settings
  const dbA = new BotDatabase(':memory:');
  const tenantMemA = new DatabaseSync(':memory:');
  const tenantA = new TenantPlatformService(tenantMemA);

  const created = await tenantA.registerUserAsync({
    username: 'restart_king',
    email: 'restart_king@example.com',
    password: 'StrongPassword999',
  });
  tenantA.upsertBotConfiguration(created.user.id, {
    bot_name: 'RESTART PROOF MD',
    owner_name: 'Restart King',
    custom_slug: 'restartking',
  });

  // Simulate flushTenantSnapshotToDbNow() + settings snapshot push before shutdown
  const snapshotJson = tenantA.exportPlatformSnapshotJson();
  dbA.updateSetting('bot_name', 'PRIMARY PRO BOT');
  dbA.updateSetting('cluster_worker_urls', 'https://worker-a.herokuapp.com\nhttps://worker-b.herokuapp.com');
  dbA.updateSetting('multi_tenant_platform_snapshot_v1', snapshotJson);
  const exportedSettings = dbA.getSettings() as unknown as Record<string, string>;

  // 2. Instance B (freshly wiped container after restart/update): restore settings with allowUntimestampedOverwrite=true
  const dbB = new BotDatabase(':memory:');
  dbB.restoreSettingsSnapshot(exportedSettings, { allowUntimestampedOverwrite: true });
  const tenantMemB = new DatabaseSync(':memory:');
  const tenantB = new TenantPlatformService(tenantMemB);
  const restoredCount = tenantB.restorePlatformSnapshotJson(
    dbB.getSettings().multi_tenant_platform_snapshot_v1
  );

  assert.equal(restoredCount, 1, 'Tenant account must survive fresh container wipe');
  assert.equal(dbB.getSettings().bot_name, 'PRIMARY PRO BOT');
  assert.ok(dbB.getSettings().cluster_worker_urls.includes('worker-a.herokuapp.com'));

  // 3. Verify user can log in immediately after restart and their custom bot config is intact
  const loginAfterRestart = await tenantB.loginUserAsync({
    identifier: 'restart_king@example.com',
    password: 'StrongPassword999',
  });
  assert.equal(loginAfterRestart.user.username, 'restart_king');
  const restoredBot = tenantB.getBotConfigBySlug('restartking');
  assert.equal(restoredBot?.bot_name, 'RESTART PROOF MD');
  assert.equal(restoredBot?.owner_name, 'Restart King');

  dbA.close();
  dbB.close();
  tenantMemA.close();
  tenantMemB.close();
});

test('sanitizeUpstashRestConfig strips accidental .env quotes, Bearer prefix, and trailing slashes', () => {
  const cfg = sanitizeUpstashRestConfig({
    UPSTASH_REDIS_REST_URL: ' "https://demo-redis.upstash.io/" ',
    UPSTASH_REDIS_REST_TOKEN: ' "Bearer AX_test_token_123" ',
  });
  assert.deepEqual(cfg, {
    baseUrl: 'https://demo-redis.upstash.io',
    token: 'AX_test_token_123',
  });
});

test('Upstash GET 403 falls back to POST JSON ["GET", key] and migrates seamlessly, while true 403 marks legacy_redis_unreachable without breaking Supabase', async () => {
  const mocks = startMockCloudServers();
  const savedEnv = { ...process.env };

  // Custom Upstash mock that returns 403 on GET path, then either succeeds on POST or returns 403 everywhere
  let allowPostFallback = true;
  const customUpstashStore = new Map<string, string>();
  const customUpstashServer = http.createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    const body = Buffer.concat(chunks).toString('utf8');

    if (req.method === 'GET') {
      res.writeHead(403, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Forbidden path GET' }));
      return;
    }

    if (req.method === 'POST' && allowPostFallback) {
      try {
        const cmd = JSON.parse(body) as string[];
        if (Array.isArray(cmd) && cmd[0] === 'GET') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ result: customUpstashStore.get(cmd[1]) ?? null }));
          return;
        }
      } catch {}
    }

    res.writeHead(403, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'ERR max daily request limit exceeded' }));
  });

  await new Promise<void>((resolve) => customUpstashServer.listen(0, '127.0.0.1', resolve));
  const customUpstashPort = (customUpstashServer.address() as any).port;

  try {
    await new Promise<void>((resolve) => mocks.supabaseServer.listen(0, '127.0.0.1', resolve));
    const supabasePort = (mocks.supabaseServer.address() as { port: number }).port;
    process.env = {
      ...savedEnv,
      ADMIN_PASSWORD: 'test-admin-password',
      SUPABASE_URL: `http://127.0.0.1:${supabasePort}`,
      SUPABASE_SERVICE_ROLE_KEY: 'sb_service_role_test_key',
      UPSTASH_REDIS_REST_URL: `"http://127.0.0.1:${customUpstashPort}/"`,
      UPSTASH_REDIS_REST_TOKEN: `"Bearer upstash_secret_token"`,
    };

    const sync1 = new SessionCloudSyncService();
    const secret = resolveVaultEncryptionSecret(process.env, 'supabase');
    const legacyVault: MultiSessionVault = {
      version: 1,
      updatedAt: Date.now(),
      primaryPhone: '923009998877',
      sessions: {
        '923009998877': {
          phone: '923009998877',
          role: 'primary',
          updatedAt: Date.now(),
          files: { 'creds.json': '{"me":{"id":"923009998877@s.whatsapp.net"}}' },
        },
      },
      customCommands: [
        {
          name: 'fallbackcmd',
          description: 'Migrated via POST fallback',
          category: 'Custom',
          response: 'Works!',
          aliases: '',
          enabled: 1,
          source_code: null,
          file_name: null,
          is_js: 0,
          created_at: Date.now(),
          updated_at: Date.now(),
        },
      ],
    };
    customUpstashStore.set(
      'mr_ali_md:session_vault:v1',
      JSON.stringify(encryptVaultPayload(legacyVault, secret))
    );

    // Case 1: GET returns 403 -> POST ["GET", key] fallback succeeds and migrates cleanly!
    const migrated = await sync1.pullVault();
    assert.ok(migrated, 'POST fallback should recover legacy Upstash vault when GET path returns 403');
    assert.equal(migrated!.customCommands?.[0]?.name, 'fallbackcmd');
    assert.equal(sync1.getStatus().migrationStatus, 'migrated');
    assert.equal(sync1.didLastPullFail(), false);

    // Case 2: Both GET and POST return 403 (deleted/paused/quota-exceeded Upstash DB) on a fresh Supabase vault
    mocks.supabaseVaultStore.clear();
    allowPostFallback = false;
    const sync2 = new SessionCloudSyncService();
    const pulled = await sync2.pullVault();
    const status2 = sync2.getStatus();
    assert.equal(pulled, null);
    assert.equal(sync2.didLastPullFail(), false, 'Dead legacy Redis 403 must NOT mark Supabase pull as failed');
    assert.equal(status2.lastError, null, 'Supabase lastError must stay clean when only legacy Redis returns 403');
    assert.equal(status2.migrationStatus, 'legacy_redis_unreachable');
    assert.ok(
      status2.migrationMessage?.includes('limit exceeded') &&
        status2.migrationMessage?.includes('UPSTASH_REDIS_REST_URL'),
      `Expected clear actionable message, got: ${status2.migrationMessage}`
    );
  } finally {
    process.env = savedEnv;
    customUpstashServer.close();
    mocks.supabaseServer.close();
    mocks.upstashServer.close();
  }
});


