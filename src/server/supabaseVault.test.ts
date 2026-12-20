import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getSupabaseVaultConfig,
  isSupabaseVaultConfigured,
  sanitizeSupabaseError,
  buildNormalizedCreatorRowsFromSnapshot,
  mergeClusterServerStates,
  SupabaseHybridVault,
} from './supabaseVault';

test('getSupabaseVaultConfig detects Postgres, REST, or hybrid modes cleanly', () => {
  const noneCfg = getSupabaseVaultConfig({} as NodeJS.ProcessEnv);
  assert.equal(noneCfg.configured, false);
  assert.equal(noneCfg.mode, 'none');

  const sqliteIgnored = getSupabaseVaultConfig({
    DATABASE_URL: 'file:./data/bot.sqlite',
  } as unknown as NodeJS.ProcessEnv);
  assert.equal(sqliteIgnored.configured, false);

  const pgOnly = getSupabaseVaultConfig({
    SUPABASE_DB_URL: '"postgresql://postgres:secret@aws-0-ap-south-1.pooler.supabase.com:6543/postgres"',
  } as unknown as NodeJS.ProcessEnv);
  assert.equal(pgOnly.configured, true);
  assert.equal(pgOnly.mode, 'postgres');
  assert.equal(pgOnly.hostLabel, 'aws-0-ap-south-1.pooler.supabase.com');

  const restOnly = getSupabaseVaultConfig({
    SUPABASE_URL: 'https://xyzproj.supabase.co/',
    SUPABASE_SERVICE_ROLE_KEY: 'service-role-secret',
  } as unknown as NodeJS.ProcessEnv);
  assert.equal(restOnly.configured, true);
  assert.equal(restOnly.mode, 'rest');
  assert.equal(restOnly.restUrl, 'https://xyzproj.supabase.co');

  const both = getSupabaseVaultConfig({
    DATABASE_URL: 'postgresql://postgres:secret@db.xyz.supabase.co:5432/postgres',
    SUPABASE_URL: 'https://xyz.supabase.co',
    SUPABASE_SERVICE_ROLE_KEY: 'service-role-secret',
    SUPABASE_BACKUP_SCOPE: 'Main Cluster!',
  } as unknown as NodeJS.ProcessEnv);
  assert.equal(both.configured, true);
  assert.equal(both.mode, 'postgres+rest');
  assert.equal(both.scope, 'main-cluster-');
  assert.equal(isSupabaseVaultConfigured({ SUPABASE_URL: 'https://a.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'k' } as any), true);
});

test('sanitizeSupabaseError redacts connection credentials and JWT tokens', () => {
  const err = new Error(
    'Failed connecting to postgresql://postgres:SuperSecret99@db.test.supabase.co:5432/postgres with key eyJhbGciOiJIUzI1NiJ9.payload.sig'
  );
  const clean = sanitizeSupabaseError(err);
  assert.equal(clean.includes('SuperSecret99'), false);
  assert.equal(clean.includes('eyJhbGci'), false);
  assert.equal(clean.includes('[REDACTED]'), true);
  assert.equal(clean.includes('[REDACTED_JWT]'), true);
});

test('buildNormalizedCreatorRowsFromSnapshot strips sensitive fields and collects paired phones', () => {
  const snapshot = JSON.stringify({
    v: 1,
    users: [
      {
        id: 'u1',
        username: 'aliking',
        email: 'ali@example.com',
        password_hash: 'scrypt$salt$secret',
        created_at: 1000,
        updated_at: 2000,
      },
    ],
    configs: [
      {
        id: 'c1',
        user_id: 'u1',
        bot_name: 'ALI VIP BOT',
        custom_slug: 'alivip',
        whatsapp_number: '923001234567',
        whatsapp_config_json: JSON.stringify({
          pairedPhones: ['923001234567', '923119876543'],
          plan: { tier: 'vip' },
        }),
      },
    ],
    connections: [
      {
        id: 'cn1',
        user_id: 'u1',
        connection_status: 'connected',
        routed_node: 'Worker #2',
      },
    ],
  });

  const rows = buildNormalizedCreatorRowsFromSnapshot(snapshot, 'primary');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].username, 'aliking');
  assert.equal(rows[0].bot_name, 'ALI VIP BOT');
  assert.equal(rows[0].plan_tier, 'vip');
  assert.equal(rows[0].connection_status, 'connected');
  assert.equal(rows[0].routed_node, 'Worker #2');
  assert.deepEqual(JSON.parse(rows[0].paired_phones_json), ['923001234567', '923119876543']);
  assert.equal('password_hash' in rows[0], false);
});

test('mergeClusterServerStates never wipes saved Heroku servers on empty cold-boot dyno', () => {
  const remote = {
    workerUrls: ['https://worker-a.herokuapp.com', 'https://worker-b.herokuapp.com'],
    strategy: 'fill_local_first' as const,
    primaryUrl: 'https://primary-bot.herokuapp.com',
    updatedAt: 5000,
  };
  const coldLocal = {
    workerUrls: [],
    strategy: 'least_loaded' as const,
    primaryUrl: '',
    updatedAt: 1000,
  };

  const merged = mergeClusterServerStates(coldLocal, remote, { now: 6000 });
  assert.deepEqual(merged.workerUrls, [
    'https://worker-a.herokuapp.com',
    'https://worker-b.herokuapp.com',
  ]);
  assert.equal(merged.strategy, 'fill_local_first');
  assert.equal(merged.primaryUrl, 'https://primary-bot.herokuapp.com');
});

test('mergeClusterServerStates honors explicit worker removal and explicit clear', () => {
  const remote = {
    workerUrls: ['https://worker-a.herokuapp.com', 'https://worker-b.herokuapp.com'],
    strategy: 'least_loaded' as const,
    primaryUrl: 'https://primary-bot.herokuapp.com',
    updatedAt: 5000,
  };
  const updatedLocal = {
    workerUrls: ['https://worker-a.herokuapp.com', 'https://worker-c.herokuapp.com'],
    strategy: 'fill_local_first' as const,
    primaryUrl: 'https://primary-bot.herokuapp.com',
    updatedAt: 7000,
  };

  const afterRemove = mergeClusterServerStates(updatedLocal, remote, {
    explicitlyRemovedUrls: ['https://worker-b.herokuapp.com'],
    now: 8000,
  });
  assert.deepEqual(afterRemove.workerUrls, [
    'https://worker-a.herokuapp.com',
    'https://worker-c.herokuapp.com',
  ]);
  assert.equal(afterRemove.strategy, 'fill_local_first');

  const afterClear = mergeClusterServerStates(
    {
      workerUrls: [],
      strategy: 'least_loaded',
      primaryUrl: 'https://primary-bot.herokuapp.com',
      explicitEmpty: true,
      updatedAt: 9000,
    },
    remote,
    { allowEmptyOverwrite: true, now: 9500 }
  );
  assert.deepEqual(afterClear.workerUrls, []);
  assert.equal(afterClear.explicitEmpty, true);
});

test('SupabaseHybridVault aborts pushBotAccounts and pushClusterServers whenever pre-write read fails even with non-empty local data', async () => {
  const svc = new SupabaseHybridVault();
  const fakeEnv = {
    SUPABASE_URL: 'https://testproj.supabase.co',
    SUPABASE_SERVICE_ROLE_KEY: 'service-role-test-key',
  } as unknown as NodeJS.ProcessEnv;

  let writeAttempts = 0;
  (svc as any).restRequest = async () => {
    writeAttempts++;
    return { ok: true, status: 200, data: [], missingTable: false, errorText: '' };
  };
  svc.pullBotAccounts = async () => ({
    ok: false,
    snapshotJson: null,
    userCount: 0,
    updatedAt: 0,
  });
  svc.pullClusterServers = async () => ({
    ok: false,
    state: null,
  });

  // 1. Restarted dyno has 1 local Bot Creator account while Supabase read fails -> MUST ABORT (0 writes)
  const oneUserSnapshot = JSON.stringify({
    v: 1,
    users: [{ id: 'u-new', username: 'newuser', email: 'new@example.com', created_at: 1000, updated_at: 2000 }],
    configs: [],
    pages: [],
    connections: [],
    sessions: [],
  });
  const accRes = await svc.pushBotAccounts(oneUserSnapshot, { allowDeletion: true, env: fakeEnv });
  assert.equal(accRes.ok, false, 'pushBotAccounts must abort when pre-write read fails');
  assert.equal(writeAttempts, 0, 'No write request may be issued when pullBotAccounts fails');

  // 2. Restarted dyno has 1 local Heroku server while Supabase read fails -> MUST ABORT (0 writes)
  const srvRes = await svc.pushClusterServers(
    {
      workerUrls: ['https://worker-1.herokuapp.com'],
      strategy: 'least_loaded',
      primaryUrl: 'https://primary.herokuapp.com',
      updatedAt: Date.now(),
    },
    { allowEmptyOverwrite: true, env: fakeEnv }
  );
  assert.equal(srvRes.ok, false, 'pushClusterServers must abort when pre-write read fails');
  assert.equal(writeAttempts, 0, 'No write request may be issued when pullClusterServers fails');
});

test('SupabaseHybridVault.pushBotAccounts skips redundant writes when snapshot matches last pushed hash or remote copy', async () => {
  const svc = new SupabaseHybridVault();
  const fakeEnv = {
    SUPABASE_URL: 'https://testproj.supabase.co',
    SUPABASE_SERVICE_ROLE_KEY: 'service-role-test-key',
  } as unknown as NodeJS.ProcessEnv;

  const snap = JSON.stringify({
    v: 1,
    users: [{ id: 'u1', username: 'ali', email: 'ali@example.com', created_at: 1000, updated_at: 2000 }],
    configs: [],
    pages: [],
    connections: [],
    sessions: [],
  });

  let pullCalls = 0;
  let writeCalls = 0;
  svc.pullBotAccounts = async () => {
    pullCalls++;
    return { ok: true, snapshotJson: snap, userCount: 1, updatedAt: 2000 };
  };
  (svc as any).restRequest = async () => {
    writeCalls++;
    return { ok: true, status: 200, data: [], missingTable: false, errorText: '' };
  };

  // First push: remote already has exact same snapshot, so after recording hash it should still succeed cleanly
  const first = await svc.pushBotAccounts(snap, { env: fakeEnv });
  assert.equal(first.ok, true);
  assert.equal(first.userCount, 1);

  const pullsAfterFirst = pullCalls;
  const writesAfterFirst = writeCalls;

  // Second push with identical snapshot: must short-circuit with 0 extra pulls and 0 extra writes!
  const second = await svc.pushBotAccounts(snap, { env: fakeEnv });
  assert.equal(second.ok, true);
  assert.equal(second.userCount, 1);
  assert.equal(pullCalls, pullsAfterFirst, 'Identical snapshot must skip redundant remote pull');
  assert.equal(writeCalls, writesAfterFirst, 'Identical snapshot must skip redundant remote write');
});

test('Lightweight Supabase Row Store: AES-256-GCM+gzip roundtrip, per-row session CRUD, and bot-state hash dedup', async () => {
  const {
    encryptSupabaseRowPayload,
    decryptSupabaseRowPayload,
    sanitizeNodeScope,
  } = await import('./supabaseVault');

  assert.equal(sanitizeNodeScope('https://Worker-1.HerokuApp.com/api'), 'worker-1.herokuapp.com');
  assert.equal(sanitizeNodeScope(''), 'primary');

  const envA = {
    SESSION_CLOUD_SECRET: 'super-strong-test-secret',
    SUPABASE_URL: 'https://testproj.supabase.co',
    SUPABASE_SERVICE_ROLE_KEY: 'service-role-test-key',
  } as unknown as NodeJS.ProcessEnv;

  const original = {
    phone: '923001234567',
    role: 'primary',
    files: { 'creds.json': '{"registered":true,"me":{"id":"923001234567@s.whatsapp.net"}}' },
  };
  const encrypted = encryptSupabaseRowPayload(original, envA);
  assert.equal(encrypted.includes('923001234567'), false, 'Encrypted row must not leak phone or creds in plaintext');
  const decrypted = decryptSupabaseRowPayload<typeof original>(encrypted, envA);
  assert.deepEqual(decrypted, original);

  // In-memory mock of Supabase REST rows for alix_wa_sessions & alix_bot_state
  const sessionStore = new Map<string, any>();
  const stateStore = new Map<string, any>();
  let sessionWrites = 0;
  let stateWrites = 0;

  const svc = new SupabaseHybridVault();
  (svc as any).restRequest = async (_cfg: any, relPath: string, init?: RequestInit) => {
    const method = (init?.method || 'GET').toUpperCase();
    if (relPath.startsWith('alix_wa_sessions')) {
      if (method === 'POST') {
        sessionWrites++;
        const rows = JSON.parse(String(init?.body || '[]'));
        for (const r of rows) {
          sessionStore.set(`${r.scope}:${r.node_scope}:${r.phone}`, r);
        }
        return { ok: true, status: 201, data: [], missingTable: false, errorText: '' };
      }
      if (method === 'GET') {
        const match = relPath.match(/node_scope=eq\.([^&]+)/);
        const targetNode = match ? decodeURIComponent(match[1]) : 'primary';
        const rows = Array.from(sessionStore.values()).filter((r) => r.node_scope === targetNode);
        return { ok: true, status: 200, data: rows, missingTable: false, errorText: '' };
      }
      if (method === 'DELETE') {
        const phoneMatch = relPath.match(/phone=eq\.([^&]+)/);
        const nodeMatch = relPath.match(/node_scope=eq\.([^&]+)/);
        const key = `primary:${decodeURIComponent(nodeMatch?.[1] || '')}:${decodeURIComponent(phoneMatch?.[1] || '')}`;
        sessionStore.delete(key);
        return { ok: true, status: 204, data: null, missingTable: false, errorText: '' };
      }
    }
    if (relPath.startsWith('alix_bot_state')) {
      if (method === 'POST') {
        stateWrites++;
        const rows = JSON.parse(String(init?.body || '[]'));
        for (const r of rows) {
          stateStore.set(`${r.scope}:${r.state_key}`, r);
        }
        return { ok: true, status: 201, data: [], missingTable: false, errorText: '' };
      }
      if (method === 'GET') {
        return { ok: true, status: 200, data: Array.from(stateStore.values()), missingTable: false, errorText: '' };
      }
    }
    return { ok: false, status: 404, data: null, missingTable: true, errorText: 'not found' };
  };

  // 1. Upsert single session row + verify identical second upsert skips network write
  const up1 = await svc.upsertSessionRow(
    'worker-w1',
    {
      phone: '923001112233',
      role: 'primary',
      userJid: '923001112233@s.whatsapp.net',
      updatedAt: 1000,
      files: { 'creds.json': '{"registered":true}' },
    },
    envA
  );
  assert.equal(up1, true);
  assert.equal(sessionWrites, 1);
  assert.equal(svc.isIncrementalStoreActive(), true);

  const up2 = await svc.upsertSessionRow(
    'worker-w1',
    {
      phone: '923001112233',
      role: 'primary',
      userJid: '923001112233@s.whatsapp.net',
      updatedAt: 2000,
      files: { 'creds.json': '{"registered":true}' },
    },
    envA
  );
  assert.equal(up2, true);
  assert.equal(sessionWrites, 1, 'Identical session auth files must skip redundant Supabase write');

  // 2. Pull only worker-w1 sessions
  const pulled = await svc.pullNodeSessions('worker-w1', envA);
  assert.equal(pulled.ok, true);
  assert.equal(pulled.tableReady, true);
  assert.equal(pulled.primaryPhone, '923001112233');
  assert.equal(pulled.sessions['923001112233']?.files['creds.json'], '{"registered":true}');

  // 3. Delete single session row
  const delOk = await svc.deleteSessionRow('worker-w1', '923001112233', envA);
  assert.equal(delOk, true);
  const pulledAfterDel = await svc.pullNodeSessions('worker-w1', envA);
  assert.equal(Object.keys(pulledAfterDel.sessions).length, 0);

  // 4. Bot state independent row upsert + hash dedup + pull
  const st1 = await svc.upsertBotStateRow(
    'bot_settings',
    { botSettings: { prefix: '!', bot_name: 'ALI MD' }, updatedAt: 1000 },
    envA
  );
  const st2 = await svc.upsertBotStateRow(
    'bot_settings',
    { botSettings: { prefix: '!', bot_name: 'ALI MD' }, updatedAt: 9999 },
    envA
  );
  assert.equal(st1, true);
  assert.equal(st2, true);
  assert.equal(stateWrites, 1, 'Identical bot_settings ignoring updatedAt must skip redundant write');

  const pulledState = await svc.pullAllBotStateRows(envA);
  assert.equal(pulledState.ok, true);
  assert.equal(pulledState.botSettings?.botSettings?.prefix, '!');
});

test('Zero-SQL PGRST205 fallback transparently stores WhatsApp sessions, worker sessions & bot state in alix_bot_accounts_vault without touching Bot Creator accounts', async () => {
  const { buildWorkerNodeScope } = await import('./supabaseVault');

  const worker8Scope = buildWorkerNodeScope('https://aligillani-node8-7a6e458be34c.herokuapp.com/');
  assert.equal(worker8Scope, 'worker-aligillani-node8-7a6e458be34c.herokuapp.com');

  const envRest = {
    SESSION_CLOUD_SECRET: 'fallback-test-secret',
    SUPABASE_URL: 'https://testproj.supabase.co',
    SUPABASE_SERVICE_ROLE_KEY: 'service-role-test-key',
  } as unknown as NodeJS.ProcessEnv;

  const existingAccountsSnap = JSON.stringify({
    v: 1,
    users: [{ id: 'u1', username: 'owner1', email: 'owner@example.com', created_at: 1000, updated_at: 2000 }],
    configs: [],
    pages: [],
    connections: [],
    sessions: [],
  });

  // Only alix_bot_accounts_vault exists; alix_wa_sessions & alix_bot_state return PGRST205 404!
  const accountsVaultTable = new Map<string, any>([
    [
      'primary',
      {
        scope: 'primary',
        snapshot_json: existingAccountsSnap,
        user_count: 1,
        updated_at: 2000,
        writer_node: 'primary',
      },
    ],
  ]);

  const svc = new SupabaseHybridVault();
  (svc as any).restRequest = async (_cfg: any, relPath: string, init?: RequestInit) => {
    const method = (init?.method || 'GET').toUpperCase();
    if (relPath.startsWith('alix_wa_sessions') || relPath.startsWith('alix_bot_state')) {
      return {
        ok: false,
        status: 404,
        data: null,
        missingTable: true,
        errorText:
          '{"code":"PGRST205","details":null,"hint":null,"message":"Could not find the table \'public.alix_bot_state\' in the schema cache"}',
      };
    }
    if (relPath.startsWith('alix_bot_accounts_vault')) {
      if (method === 'POST') {
        const rows = JSON.parse(String(init?.body || '[]'));
        for (const r of rows) {
          accountsVaultTable.set(r.scope, r);
        }
        return { ok: true, status: 201, data: [], missingTable: false, errorText: '' };
      }
      if (method === 'GET') {
        const eqMatch = relPath.match(/scope=eq\.([^&]+)/);
        if (eqMatch) {
          const targetScope = decodeURIComponent(eqMatch[1]);
          const row = accountsVaultTable.get(targetScope);
          return { ok: true, status: 200, data: row ? [row] : [], missingTable: false, errorText: '' };
        }
        const likeMatch = relPath.match(/scope=like\.([^&]+)/);
        if (likeMatch) {
          const pattern = decodeURIComponent(likeMatch[1]);
          const prefix = pattern.endsWith('*') ? pattern.slice(0, -1) : pattern;
          const rows = Array.from(accountsVaultTable.values()).filter((r) =>
            String(r.scope || '').startsWith(prefix)
          );
          return { ok: true, status: 200, data: rows, missingTable: false, errorText: '' };
        }
      }
      if (method === 'DELETE') {
        const eqMatch = relPath.match(/scope=eq\.([^&]+)/);
        if (eqMatch) {
          accountsVaultTable.delete(decodeURIComponent(eqMatch[1]));
        }
        return { ok: true, status: 204, data: null, missingTable: false, errorText: '' };
      }
    }
    return { ok: false, status: 404, data: null, missingTable: true, errorText: 'not found' };
  };

  // 1. Upsert primary session + worker 8 session via PGRST205 fallback
  const okPrimary = await svc.upsertSessionRow(
    'primary',
    {
      phone: '923474354673',
      role: 'primary',
      userJid: '923474354673@s.whatsapp.net',
      updatedAt: 5000,
      files: { 'creds.json': '{"registered":true,"me":{"id":"923474354673@s.whatsapp.net"}}' },
    },
    envRest
  );
  const okWorker = await svc.upsertSessionRow(
    worker8Scope,
    {
      phone: '923136648529',
      role: 'secondary',
      userJid: '923136648529@s.whatsapp.net',
      updatedAt: 6000,
      files: { 'creds.json': '{"registered":true,"me":{"id":"923136648529@s.whatsapp.net"}}' },
    },
    envRest
  );
  assert.equal(okPrimary, true);
  assert.equal(okWorker, true);

  // 2. Upsert bot_settings & migration_state via PGRST205 fallback
  const okSettings = await svc.upsertBotStateRow(
    'bot_settings',
    { botSettings: { prefix: '.', bot_name: 'ALI-MD' }, updatedAt: 7000 },
    envRest
  );
  const okMigration = await svc.upsertBotStateRow(
    'migration_state',
    { githubVaultMigratedV1: true, migratedAt: 7001, sessionCount: 2, workerCount: 1, updatedAt: 7001 },
    envRest
  );
  assert.equal(okSettings, true);
  assert.equal(okMigration, true);

  // 3. Status must be clean: active, fallback enabled, zero PGRST205 error!
  const status = svc.getStatus(envRest);
  assert.equal(status.incrementalStoreActive, true);
  assert.equal(status.incrementalFallbackMode, true);
  assert.equal(status.incrementalSessionCount, 2);
  assert.equal(status.lastError, null);
  assert.equal(status.needsSqlSetup, false);

  // 4. Pull isolated per-node sessions & verify restart recovery
  const primaryPulled = await svc.pullNodeSessions('primary', envRest);
  assert.equal(primaryPulled.ok, true);
  assert.equal(primaryPulled.tableReady, true);
  assert.deepEqual(Object.keys(primaryPulled.sessions), ['923474354673']);
  assert.equal(primaryPulled.primaryPhone, '923474354673');

  const workerPulled = await svc.pullNodeSessions(worker8Scope, envRest);
  assert.equal(workerPulled.ok, true);
  assert.deepEqual(Object.keys(workerPulled.sessions), ['923136648529']);

  // 5. Pull bot state including migration_state
  const statePulled = await svc.pullAllBotStateRows(envRest);
  assert.equal(statePulled.ok, true);
  assert.equal(statePulled.tableReady, true);
  assert.equal(statePulled.botSettings?.botSettings?.bot_name, 'ALI-MD');
  assert.equal(statePulled.migrationState?.githubVaultMigratedV1, true);

  // 6. Verify Bot Creator accounts row (scope='primary') is 100% intact & isolated
  const accountsPulled = await svc.pullBotAccounts(envRest);
  assert.equal(accountsPulled.ok, true);
  assert.equal(accountsPulled.userCount, 1);
  assert.equal(accountsPulled.snapshotJson, existingAccountsSnap);

  // 7. Delete worker session row cleanly
  const delWorker = await svc.deleteSessionRow(worker8Scope, '923136648529', envRest);
  assert.equal(delWorker, true);
  const workerAfterDel = await svc.pullNodeSessions(worker8Scope, envRest);
  assert.equal(Object.keys(workerAfterDel.sessions).length, 0);
});

test('SupabaseHybridVault marks pull failed on decryption errors and supports SESSION_ENCRYPTION_KEY across redeploys', async () => {
  const { encryptSupabaseRowPayload, decryptSupabaseRowPayload } = await import('./supabaseVault');

  const envWithSessionEncKey = {
    SESSION_ENCRYPTION_KEY: 'github-vault-shared-key',
    SUPABASE_URL: 'https://testproj.supabase.co',
    SUPABASE_SERVICE_ROLE_KEY: 'service-role-test-key',
  } as unknown as NodeJS.ProcessEnv;

  const wrongEnv = {
    SESSION_ENCRYPTION_KEY: 'wrong-key-after-edit',
    ADMIN_PASSWORD: 'different-password',
    SUPABASE_URL: 'https://testproj.supabase.co',
    SUPABASE_SERVICE_ROLE_KEY: 'wrong-service-key',
  } as unknown as NodeJS.ProcessEnv;

  const encSession = encryptSupabaseRowPayload(
    {
      phone: '923001112233',
      role: 'primary',
      files: { 'creds.json': '{"registered":true}' },
      updatedAt: 5000,
    },
    envWithSessionEncKey
  );
  assert.ok(decryptSupabaseRowPayload(encSession, envWithSessionEncKey));

  const encState = encryptSupabaseRowPayload(
    {
      customCommands: [],
      deletedBuiltInCommands: [],
      deletedCustomCommands: [{ name: 'oldcmd', deletedAt: 4000 }],
      customCategories: [],
      updatedAt: 5000,
    },
    envWithSessionEncKey
  );

  const svc = new SupabaseHybridVault();
  (svc as any).restRequest = async (_cfg: any, relPath: string) => {
    if (relPath.startsWith('alix_wa_sessions')) {
      return {
        ok: true,
        status: 200,
        data: [
          {
            phone: '923001112233',
            role: 'primary',
            user_jid: '923001112233@s.whatsapp.net',
            payload_enc: encSession,
            updated_at: 5000,
          },
        ],
        missingTable: false,
        errorText: '',
      };
    }
    if (relPath.startsWith('alix_bot_state')) {
      return {
        ok: true,
        status: 200,
        data: [{ state_key: 'commands_snapshot', payload_enc: encState, updated_at: 5000 }],
        missingTable: false,
        errorText: '',
      };
    }
    return { ok: false, status: 404, data: null, missingTable: true, errorText: 'not found' };
  };

  // Mismatched secret must NOT silently return ok=true with 0 sessions/state
  const failedSessPull = await svc.pullNodeSessions('primary', wrongEnv);
  assert.equal(failedSessPull.ok, false);
  assert.equal(svc.didLastPullFail(), true);

  const failedStatePull = await svc.pullAllBotStateRows(wrongEnv);
  assert.equal(failedStatePull.ok, false);
  assert.equal(svc.didLastPullFail(), true);

  // Matching SESSION_ENCRYPTION_KEY clears pull failure flags and decodes tombstones
  const okSessPull = await svc.pullNodeSessions('primary', envWithSessionEncKey);
  assert.equal(okSessPull.ok, true);
  assert.ok(okSessPull.sessions['923001112233']);

  const okStatePull = await svc.pullAllBotStateRows(envWithSessionEncKey);
  assert.equal(okStatePull.ok, true);
  assert.deepEqual(okStatePull.commands?.deletedCustomCommands, [{ name: 'oldcmd', deletedAt: 4000 }]);
  assert.equal(svc.didLastPullFail(), false);
});

test('Runtime Admin Supabase config validation, encrypted persistence, masking, and cleanup', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const {
    validateAndSaveRuntimeSupabaseConfig,
    loadRuntimeSupabaseConfig,
    clearRuntimeSupabaseConfig,
    maskSecretValue,
    maskPostgresUrl,
  } = await import('./supabaseVault');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'alix-sb-cfg-test-'));
  try {
    clearRuntimeSupabaseConfig(tmpDir);

    // Reject missing credentials
    const emptyRes = validateAndSaveRuntimeSupabaseConfig({}, tmpDir);
    assert.equal(emptyRes.ok, false);

    // Reject localhost / non-HTTPS URLs
    const localRes = validateAndSaveRuntimeSupabaseConfig(
      { supabaseUrl: 'https://localhost:54321', apiKey: 'sb_secret_1234567890' },
      tmpDir
    );
    assert.equal(localRes.ok, false);

    const httpRes = validateAndSaveRuntimeSupabaseConfig(
      { supabaseUrl: 'http://myproj.supabase.co', apiKey: 'sb_secret_1234567890' },
      tmpDir
    );
    assert.equal(httpRes.ok, false);

    // Reject URL without API key
    const missingKeyRes = validateAndSaveRuntimeSupabaseConfig(
      { supabaseUrl: 'https://myproj.supabase.co', apiKey: '' },
      tmpDir
    );
    assert.equal(missingKeyRes.ok, false);

    // Reject malformed Postgres URL
    const badDbRes = validateAndSaveRuntimeSupabaseConfig(
      {
        supabaseUrl: 'https://myproj.supabase.co',
        apiKey: 'sb_secret_abcdefghijklmnop',
        dbUrl: 'mysql://user:pass@host/db',
      },
      tmpDir
    );
    assert.equal(badDbRes.ok, false);

    // Accept valid HTTPS Supabase URL + Service Role key + optional Postgres URL
    const validRes = validateAndSaveRuntimeSupabaseConfig(
      {
        supabaseUrl: 'https://myproj.supabase.co/',
        apiKey: 'sb_secret_abcdefghijklmnop1234',
        dbUrl: 'postgresql://postgres:MyDbSecret@db.myproj.supabase.co:5432/postgres',
        scope: 'Prod Cluster',
      },
      tmpDir
    );
    assert.equal(validRes.ok, true);
    assert.equal(validRes.override?.restUrl, 'https://myproj.supabase.co');
    assert.equal(validRes.override?.scope, 'prod-cluster');

    // Verify encrypted file does not expose secrets in plaintext & loads back cleanly
    const cfgFile = path.join(tmpDir, 'supabase-config.enc.json');
    const rawDisk = fs.readFileSync(cfgFile, 'utf8');
    assert.equal(rawDisk.includes('sb_secret_abcdefghijklmnop1234'), false);
    assert.equal(rawDisk.includes('MyDbSecret'), false);

    const loaded = loadRuntimeSupabaseConfig(tmpDir);
    assert.ok(loaded);
    assert.equal(loaded?.restUrl, 'https://myproj.supabase.co');
    assert.equal(loaded?.serviceRoleKey, 'sb_secret_abcdefghijklmnop1234');
    assert.equal(loaded?.scope, 'prod-cluster');

    // Verify secret masking helpers
    const maskedKey = maskSecretValue('sb_secret_abcdefghijklmnop1234');
    assert.equal(maskedKey.includes('abcdefghijklmnop'), false);
    assert.equal(maskedKey.startsWith('sb_sec'), true);
    assert.equal(maskedKey.endsWith('1234'), true);

    const maskedDb = maskPostgresUrl('postgresql://postgres:MyDbSecret@db.myproj.supabase.co:5432/postgres');
    assert.equal(maskedDb.includes('MyDbSecret'), false);
    assert.equal(maskedDb.includes('db.myproj.supabase.co:5432'), true);

    clearRuntimeSupabaseConfig(tmpDir);
    assert.equal(loadRuntimeSupabaseConfig(tmpDir), null);
  } finally {
    clearRuntimeSupabaseConfig(tmpDir);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('SupabaseHybridVault.upsertSessionsBatch deduplicates unchanged hashes and pullNodeSessions paginates >1,000 sessions', async () => {
  const { encryptSupabaseRowPayload } = await import('./supabaseVault');

  const envRest = {
    SESSION_CLOUD_SECRET: 'batch-and-pagination-secret',
    SUPABASE_URL: 'https://scaletest.supabase.co',
    SUPABASE_SERVICE_ROLE_KEY: 'service-role-scale-key',
  } as unknown as NodeJS.ProcessEnv;

  const svc = new SupabaseHybridVault();
  const remoteRows = new Map<string, any>();
  let postBatches = 0;
  const requestedRanges: string[] = [];

  (svc as any).restRequest = async (_cfg: any, relPath: string, init?: RequestInit) => {
    const method = (init?.method || 'GET').toUpperCase();
    if (relPath.startsWith('alix_wa_sessions')) {
      if (method === 'POST') {
        postBatches++;
        const rows = JSON.parse(String(init?.body || '[]'));
        for (const r of rows) {
          remoteRows.set(r.phone, r);
        }
        return { ok: true, status: 201, data: [], missingTable: false, errorText: '' };
      }
      if (method === 'GET') {
        const headers = (init?.headers || {}) as Record<string, string>;
        if (headers.Range) requestedRanges.push(headers.Range);
        const offsetMatch = relPath.match(/offset=(\d+)/);
        const limitMatch = relPath.match(/limit=(\d+)/);
        const offset = Number(offsetMatch?.[1] || 0);
        const limit = Number(limitMatch?.[1] || 1000);
        const all = Array.from(remoteRows.values());
        return {
          ok: true,
          status: 200,
          data: all.slice(offset, offset + limit),
          missingTable: false,
          errorText: '',
        };
      }
    }
    return { ok: false, status: 404, data: null, missingTable: true, errorText: 'not found' };
  };

  // Batch upsert 25 sessions (chunks of 20 -> 2 POST calls)
  const batchEntries = Array.from({ length: 25 }, (_, i) => {
    const phone = `92300000${String(1000 + i)}`;
    return {
      phone,
      role: (i === 0 ? 'primary' : 'secondary') as 'primary' | 'secondary',
      userJid: `${phone}@s.whatsapp.net`,
      updatedAt: 1000 + i,
      files: { 'creds.json': `{"id":"${phone}"}` },
    };
  });

  const firstBatch = await svc.upsertSessionsBatch('primary', batchEntries, envRest);
  assert.equal(firstBatch.synced, 25);
  assert.equal(firstBatch.failed, 0);
  assert.equal(postBatches, 2);

  // Re-submitting identical batch must skip all network writes cleanly
  const secondBatch = await svc.upsertSessionsBatch('primary', batchEntries, envRest);
  assert.equal(secondBatch.synced, 25);
  assert.equal(secondBatch.failed, 0);
  assert.equal(postBatches, 2, 'Unchanged batch entries must be deduplicated via SHA-256 hash');

  // Seed 1,250 encrypted sessions in mock table to verify >1,000 pagination loop
  remoteRows.clear();
  for (let i = 0; i < 1250; i++) {
    const phone = `9231${String(1000000 + i)}`;
    const role = i === 0 ? 'primary' : 'secondary';
    const enc = encryptSupabaseRowPayload(
      {
        phone,
        role,
        userJid: `${phone}@s.whatsapp.net`,
        files: { 'creds.json': `{"registered":true,"n":${i}}` },
        updatedAt: 5000 + i,
      },
      envRest
    );
    remoteRows.set(phone, {
      phone,
      role,
      user_jid: `${phone}@s.whatsapp.net`,
      payload_enc: enc,
      updated_at: 5000 + i,
    });
  }

  const pulledAll = await svc.pullNodeSessions('primary', envRest);
  assert.equal(pulledAll.ok, true);
  assert.equal(Object.keys(pulledAll.sessions).length, 1250);
  assert.equal(pulledAll.primaryPhone, '92311000000');
  assert.deepEqual(requestedRanges, ['0-999', '1000-1999']);
});

test('SupabaseHybridVault trips Postgres circuit breaker on timeout, falls back cleanly via REST, and exposes clean connected boolean', async () => {
  const envHybrid = {
    SESSION_CLOUD_SECRET: 'circuit-breaker-test-secret',
    SUPABASE_DB_URL: 'postgresql://postgres:secret@db.circuit.supabase.co:5432/postgres',
    SUPABASE_URL: 'https://circuit.supabase.co',
    SUPABASE_SERVICE_ROLE_KEY: 'service-role-circuit-key',
  } as unknown as NodeJS.ProcessEnv;

  const svc = new SupabaseHybridVault();
  let pgAttempts = 0;
  let restPaths: string[] = [];

  (svc as any).getOrCreatePool = () => ({
    query: async () => {
      pgAttempts++;
      const err: any = new Error('Connection terminated due to connection timeout');
      err.code = 'ETIMEDOUT';
      throw err;
    },
  });
  (svc as any).ensurePostgresSchema = async (pool: any) => {
    await pool.query('SELECT 1');
  };
  (svc as any).restRequest = async (_cfg: any, relPath: string) => {
    restPaths.push(relPath);
    if (relPath.startsWith('alix_bot_accounts_vault')) {
      return { ok: true, status: 200, data: [{ user_count: 14 }], missingTable: false, errorText: '' };
    }
    if (relPath.startsWith('alix_cluster_servers')) {
      return {
        ok: true,
        status: 200,
        data: [{ worker_urls_json: '["https://w1.herokuapp.com","https://w2.herokuapp.com"]' }],
        missingTable: false,
        errorText: '',
      };
    }
    if (relPath.startsWith('alix_bot_state')) {
      return { ok: true, status: 201, data: [], missingTable: false, errorText: '' };
    }
    return { ok: false, status: 404, data: null, missingTable: false, errorText: 'not found' };
  };

  // Initial unprobed state shows connected: true once configured and no errors yet
  assert.equal(svc.getStatus(envHybrid).connected, true);

  // First call hits PG timeout once, trips 120s PG circuit breaker, and falls back to REST cleanly
  const probe1 = await svc.testConnection(envHybrid);
  assert.equal(probe1.connected, true);
  assert.equal(probe1.accountCount, 14);
  assert.equal(probe1.serverCount, 2);
  assert.equal(pgAttempts, 1);
  assert.equal(
    restPaths.some((p) => p.includes('snapshot_json')),
    false,
    'testConnection must stay lightweight without downloading snapshot_json'
  );

  // Subsequent write immediately skips PG while circuit breaker is open
  const saved = await svc.upsertBotStateRow(
    'commands_snapshot',
    { customCommands: [], updatedAt: Date.now() },
    envHybrid
  );
  assert.equal(saved, true);
  assert.equal(pgAttempts, 1, 'Circuit breaker must skip PG queries for 120s after timeout');

  // Reconfiguration clears the circuit breaker so PG is retried
  await svc.resetForReconfiguration();
  await svc.testConnection(envHybrid);
  assert.equal(pgAttempts, 2);
});

test('getSupabaseVaultConfig normalizes Heroku aliases and ignores unrelated Heroku Postgres DATABASE_URL when REST is configured', () => {
  const aliasEnv = {
    NEXT_PUBLIC_SUPABASE_URL: '  "https://ali-heroku.supabase.co/rest/v1/\u200B"  ',
    SUPABASE_SERVICE_KEY: '\n"Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig\r\n"',
    DATABASE_URL: 'postgres://u123:pass@ec2-54-12-34-56.compute-1.amazonaws.com:5432/d9876',
  } as unknown as NodeJS.ProcessEnv;

  const restCfg = getSupabaseVaultConfig(aliasEnv);
  assert.equal(restCfg.configured, true);
  assert.equal(restCfg.mode, 'rest');
  assert.equal(restCfg.restUrl, 'https://ali-heroku.supabase.co');
  assert.equal(restCfg.serviceRoleKey, 'eyJhbGciOiJIUzI1NiJ9.payload.sig');
  assert.equal(restCfg.dbUrl, null);
  assert.equal(restCfg.hostLabel, 'ali-heroku.supabase.co');

  const explicitHybridEnv = {
    NEXT_PUBLIC_SUPABASE_URL: 'https://ali-heroku.supabase.co/rest/v1/',
    SUPABASE_SERVICE_KEY: 'Bearer sb_secret_value',
    SUPABASE_DB_URL: 'postgresql://postgres:pw@aws-0-ap-south-1.pooler.supabase.com:6543/postgres',
  } as unknown as NodeJS.ProcessEnv;

  const hybridCfg = getSupabaseVaultConfig(explicitHybridEnv);
  assert.equal(hybridCfg.configured, true);
  assert.equal(hybridCfg.mode, 'postgres+rest');
  assert.equal(hybridCfg.hostLabel, 'ali-heroku.supabase.co');
});

test('testConnection reports needsSqlSetup when alix_cluster_servers table is missing even if accounts vault exists', async () => {
  const envRest = {
    SUPABASE_URL: 'https://partial-schema.supabase.co',
    SUPABASE_SERVICE_ROLE_KEY: 'service-role-key',
  } as unknown as NodeJS.ProcessEnv;

  const svc = new SupabaseHybridVault();
  (svc as any).restRequest = async (_cfg: any, relPath: string) => {
    if (relPath.startsWith('alix_bot_accounts_vault')) {
      return { ok: true, status: 200, data: [{ user_count: 3 }], missingTable: false, errorText: '' };
    }
    if (relPath.startsWith('alix_cluster_servers')) {
      return {
        ok: false,
        status: 404,
        data: null,
        missingTable: true,
        errorText: 'relation "public.alix_cluster_servers" does not exist',
      };
    }
    return { ok: false, status: 404, data: null, missingTable: false, errorText: 'not found' };
  };

  const status = await svc.testConnection(envRest);
  assert.equal(status.needsSqlSetup, true);
  assert.equal(status.tablesReady, false);
  assert.equal(status.connected, true);
});

test('buildSupabaseRestHeaders omits Authorization Bearer for sb_secret_/sb_publishable_ keys and preserves it for legacy JWT keys', async () => {
  const {
    isModernSupabaseApiKey,
    buildSupabaseRestHeaders,
    normalizeSupabaseRestUrl,
    formatSupabaseRestError,
    sanitizeSupabaseError,
  } = await import('./supabaseVault');

  assert.equal(isModernSupabaseApiKey('sb_secret_abc123XYZ'), true);
  assert.equal(isModernSupabaseApiKey('Bearer sb_secret_abc123XYZ'), true);
  assert.equal(isModernSupabaseApiKey('sb_publishable_abc123XYZ'), true);
  assert.equal(isModernSupabaseApiKey('eyJhbGciOiJIUzI1NiJ9.payload.sig'), false);

  const secretHeaders = buildSupabaseRestHeaders('Bearer sb_secret_live_key_999', {
    Prefer: 'count=exact',
  });
  assert.equal(secretHeaders.apikey, 'sb_secret_live_key_999');
  assert.equal(secretHeaders.Authorization, undefined);
  assert.equal(secretHeaders.Prefer, 'count=exact');
  assert.equal(secretHeaders['Content-Type'], 'application/json');

  const headHeaders = buildSupabaseRestHeaders(
    'sb_secret_live_key_999',
    { Prefer: 'count=exact' },
    { includeContentType: false }
  );
  assert.equal(headHeaders.apikey, 'sb_secret_live_key_999');
  assert.equal(headHeaders.Authorization, undefined);
  assert.equal(headHeaders['Content-Type'], undefined);

  const jwtHeaders = buildSupabaseRestHeaders('eyJhbGciOiJIUzI1NiJ9.payload.sig');
  assert.equal(jwtHeaders.apikey, 'eyJhbGciOiJIUzI1NiJ9.payload.sig');
  assert.equal(jwtHeaders.Authorization, 'Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig');

  // Truncated URL ending with trailing dot must be rejected
  assert.equal(normalizeSupabaseRestUrl('https://nauasxbszrwbrdoyveib.supabase.'), null);
  assert.equal(
    normalizeSupabaseRestUrl('https://nauasxbszrwbrdoyveib.supabase.co/'),
    'https://nauasxbszrwbrdoyveib.supabase.co'
  );

  // Error formatting & redaction
  const pubErr = formatSupabaseRestError(401, '{"message":"Invalid API key"}', 'sb_publishable_secret123');
  assert.equal(pubErr.includes('Publishable key'), true);
  assert.equal(pubErr.includes('sb_publishable_secret123'), false);

  const authErr = formatSupabaseRestError(
    401,
    '{"message":"Invalid API key","hint":"Use sb_secret_abcDEF123"}',
    'sb_secret_abcDEF123'
  );
  assert.equal(authErr.includes('HTTP 401 Unauthorized'), true);
  assert.equal(authErr.includes('Invalid API key'), true);
  assert.equal(authErr.includes('sb_secret_abcDEF123'), false);

  assert.equal(
    sanitizeSupabaseError('leak sb_publishable_xyz987 and sb_secret_uvw654').includes('xyz987'),
    false
  );
  assert.equal(
    sanitizeSupabaseError('leak sb_publishable_xyz987 and sb_secret_uvw654').includes('uvw654'),
    false
  );
});

test('SupabaseHybridVault.testConnection omits Authorization header on real fetch for sb_secret_ keys and detects HTML 404 vs PGRST205', async () => {
  const originalFetch = globalThis.fetch;
  const capturedCalls: Array<{ url: string; headers: Record<string, string> }> = [];

  try {
    globalThis.fetch = (async (input: any, init?: RequestInit) => {
      const headers = (init?.headers || {}) as Record<string, string>;
      capturedCalls.push({ url: String(input), headers });
      return new Response(JSON.stringify([{ user_count: 5 }]), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    const svc = new SupabaseHybridVault();
    const res = await svc.testConnection({
      SUPABASE_URL: 'https://test-modern-key.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'sb_secret_real_format_test_key_1234',
    } as unknown as NodeJS.ProcessEnv);

    assert.equal(res.connected, true);
    assert.equal(res.tablesReady, true);
    assert.equal(capturedCalls.length, 2);
    for (const call of capturedCalls) {
      assert.equal(call.headers.apikey, 'sb_secret_real_format_test_key_1234');
      assert.equal(call.headers.Authorization, undefined);
    }

    // HTML 404 page should NOT be misclassified as missing PostgREST table (needsSqlSetup=false)
    globalThis.fetch = (async () => {
      return new Response('<!DOCTYPE html><html><body>Not Found</body></html>', {
        status: 404,
        headers: { 'Content-Type': 'text/html' },
      });
    }) as typeof fetch;

    const svcHtml = new SupabaseHybridVault();
    const htmlRes = await svcHtml.testConnection({
      SUPABASE_URL: 'https://wrong-path.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'sb_secret_real_format_test_key_1234',
    } as unknown as NodeJS.ProcessEnv);
    assert.equal(htmlRes.connected, false);
    assert.equal(htmlRes.needsSqlSetup, false);
    assert.ok(htmlRes.lastError);

    // JSON PGRST205 404 MUST set needsSqlSetup=true
    globalThis.fetch = (async () => {
      return new Response(
        JSON.stringify({ code: 'PGRST205', message: "Could not find the table 'public.alix_bot_accounts_vault' in the schema cache" }),
        {
          status: 404,
          headers: { 'Content-Type': 'application/json' },
        }
      );
    }) as typeof fetch;

    const svcMissing = new SupabaseHybridVault();
    const missingRes = await svcMissing.testConnection({
      SUPABASE_URL: 'https://fresh-proj.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'sb_secret_real_format_test_key_1234',
    } as unknown as NodeJS.ProcessEnv);
    assert.equal(missingRes.connected, false);
    assert.equal(missingRes.needsSqlSetup, true);
    assert.equal(missingRes.tablesReady, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('loadRuntimeSupabaseConfig ignores incomplete override files missing an API key or DB URL so server env stays active', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const crypto = await import('node:crypto');
  const { loadRuntimeSupabaseConfig, clearRuntimeSupabaseConfig } = await import('./supabaseVault');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'alix-sb-incomplete-'));
  try {
    const secret =
      process.env.SESSION_ENCRYPTION_KEY ||
      process.env.ADMIN_PASSWORD ||
      process.env.SESSION_CLOUD_SECRET ||
      'alix-md-runtime-supabase-config-v1';
    const key = crypto.createHash('sha256').update(`alix-sb-cfg:${secret}`, 'utf8').digest();
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const payload = JSON.stringify({
      restUrl: 'https://stale-proj.supabase.co',
      serviceRoleKey: '',
      dbUrl: null,
      updatedAt: Date.now(),
    });
    const encrypted = Buffer.concat([cipher.update(payload, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    fs.writeFileSync(
      path.join(tmpDir, 'supabase-config.enc.json'),
      JSON.stringify({ v: 1, iv: iv.toString('base64'), tag: tag.toString('base64'), data: encrypted.toString('base64') })
    );

    assert.equal(loadRuntimeSupabaseConfig(tmpDir), null);
  } finally {
    clearRuntimeSupabaseConfig(tmpDir);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('isSupabaseTimeoutOrNetworkError classifies timeout/network errors and excludes auth/SQL errors', async () => {
  const { isSupabaseTimeoutOrNetworkError } = await import('./supabaseVault');

  const timeoutDom = new Error('The operation was aborted due to timeout');
  timeoutDom.name = 'TimeoutError';
  assert.equal(isSupabaseTimeoutOrNetworkError(timeoutDom), true);

  const eai = Object.assign(new Error('getaddrinfo EAI_AGAIN'), { code: 'EAI_AGAIN' });
  assert.equal(isSupabaseTimeoutOrNetworkError(eai), true);

  const undiciErr = Object.assign(new Error('fetch failed'), {
    cause: { code: 'UND_ERR_CONNECT_TIMEOUT' },
  });
  assert.equal(isSupabaseTimeoutOrNetworkError(undiciErr), true);

  assert.equal(isSupabaseTimeoutOrNetworkError(new Error('HTTP 401 Unauthorized: Invalid API key')), false);
  assert.equal(isSupabaseTimeoutOrNetworkError(new Error('PGRST205 missing table')), false);
});

test('fetchSupabaseViaNodeHttp and restRequest IPv4 fallback recover when fetch throws TimeoutError', async () => {
  const http = await import('node:http');
  const { fetchSupabaseViaNodeHttp } = await import('./supabaseVault');

  const seenHeaders: Array<Record<string, string | string[] | undefined>> = [];
  const server = http.createServer((req, res) => {
    seenHeaders.push(req.headers);
    if (req.url?.includes('slow')) {
      setTimeout(() => {
        res.writeHead(200);
        res.end('[]');
      }, 2500);
      return;
    }
    if (req.url?.includes('alix_cluster_servers')) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify([{ worker_urls_json: '["https://w1.herokuapp.com"]' }]));
      return;
    }
    if (req.url?.includes('alix_bot_accounts_vault')) {
      res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Range': '0-0/42' });
      res.end(JSON.stringify([{ user_count: 9 }]));
      return;
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end('{"info":"ok"}');
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  const originalFetch = globalThis.fetch;

  try {
    // 1. Direct loopback IPv4 request returns JSON and lowercased headers
    const directRes = await fetchSupabaseViaNodeHttp(
      `${baseUrl}/rest/v1/alix_bot_accounts_vault`,
      { method: 'GET', headers: { apikey: 'sb_secret_loopback_test' } },
      { timeoutMs: 3000, family: 4 }
    );
    assert.equal(directRes.ok, true);
    assert.equal(directRes.status, 200);
    assert.equal(directRes.headers['content-range'], '0-0/42');
    assert.equal(seenHeaders[0].apikey, 'sb_secret_loopback_test');
    assert.equal(seenHeaders[0].authorization, undefined);

    // 2. Timeout fires cleanly with TimeoutError
    await assert.rejects(
      () => fetchSupabaseViaNodeHttp(`${baseUrl}/slow`, { method: 'GET' }, { timeoutMs: 1000, family: 4 }),
      (err: any) => err?.name === 'TimeoutError'
    );

    // 3. When globalThis.fetch throws TimeoutError, testConnection falls back to IPv4 node:http and succeeds!
    globalThis.fetch = (async () => {
      const err = new Error('The operation was aborted due to timeout');
      err.name = 'TimeoutError';
      throw err;
    }) as typeof fetch;

    const svc = new SupabaseHybridVault();
    const probe = await svc.testConnection({
      SUPABASE_URL: baseUrl,
      SUPABASE_SERVICE_ROLE_KEY: 'sb_secret_loopback_test',
    } as unknown as NodeJS.ProcessEnv);

    assert.equal(probe.connected, true);
    assert.equal(probe.tablesReady, true);
    assert.equal(probe.accountCount, 9);
    assert.equal(probe.serverCount, 1);
  } finally {
    globalThis.fetch = originalFetch;
    server.close();
  }
});

test('testConnection uses Promise.allSettled to stay connected on partial timeout and reports gateway reachability when both tables time out', async () => {
  const http = await import('node:http');
  const originalFetch = globalThis.fetch;

  const gatewayServer = http.createServer((req, res) => {
    if (req.url === '/rest/v1/' || req.url === '/rest/v1') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('{"swagger":"2.0"}');
      return;
    }
    // Hang table queries beyond probe timeout so gateway diagnostic path executes
    setTimeout(() => {
      res.writeHead(504);
      res.end('timeout');
    }, 10_000);
  });

  await new Promise<void>((resolve) => gatewayServer.listen(0, '127.0.0.1', resolve));
  const addr = gatewayServer.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    // Part 1: Partial timeout (alix_bot_accounts_vault throws TimeoutError, alix_cluster_servers succeeds)
    const svcPartial = new SupabaseHybridVault();
    (svcPartial as any).restRequest = async (_cfg: any, relPath: string) => {
      if (relPath.startsWith('alix_bot_accounts_vault')) {
        const err = new Error('The operation was aborted due to timeout');
        err.name = 'TimeoutError';
        throw err;
      }
      return {
        ok: true,
        status: 200,
        data: [{ worker_urls_json: '["https://w1.herokuapp.com"]' }],
        missingTable: false,
        errorText: '',
      };
    };

    const partial = await svcPartial.testConnection({
      SUPABASE_URL: baseUrl,
      SUPABASE_SERVICE_ROLE_KEY: 'sb_secret_partial_test',
    } as unknown as NodeJS.ProcessEnv);
    assert.equal(partial.connected, true);
    assert.equal(partial.serverCount, 1);
    assert.ok(partial.lastError?.includes('timeout'));

    // Part 2: Both table queries time out, gateway /rest/v1/ answers 200 OK -> clear diagnostic message
    globalThis.fetch = (async () => {
      const err = new Error('The operation was aborted due to timeout');
      err.name = 'TimeoutError';
      throw err;
    }) as typeof fetch;

    const svcGw = new SupabaseHybridVault();
    // Speed up gateway test by stubbing restRequest to reject immediately with TimeoutError
    (svcGw as any).restRequest = async () => {
      const err = new Error('The operation was aborted due to timeout');
      err.name = 'TimeoutError';
      throw err;
    };
    const gwProbe = await svcGw.testConnection({
      SUPABASE_URL: baseUrl,
      SUPABASE_SERVICE_ROLE_KEY: 'sb_secret_gw_test',
    } as unknown as NodeJS.ProcessEnv);

    assert.equal(gwProbe.connected, false);
    assert.equal(
      gwProbe.lastError?.includes('Supabase API is reachable and key is valid'),
      true,
      `Expected clear gateway diagnostic, got: ${gwProbe.lastError}`
    );
  } finally {
    globalThis.fetch = originalFetch;
    gatewayServer.close();
  }
});

test('resolveSupabaseIpv4Addresses skips literals/localhost and fetchSupabaseViaNodeHttp preserves Host header and timeout phase', async () => {
  const http = await import('node:http');
  const { resolveSupabaseIpv4Addresses, fetchSupabaseViaNodeHttp } = await import('./supabaseVault');

  assert.deepEqual(await resolveSupabaseIpv4Addresses('localhost'), []);
  assert.deepEqual(await resolveSupabaseIpv4Addresses('127.0.0.1'), []);
  assert.deepEqual(await resolveSupabaseIpv4Addresses('104.18.38.10'), []);

  let receivedHost = '';
  const srv = http.createServer((req, res) => {
    receivedHost = String(req.headers.host || '');
    if (req.url?.includes('hang')) {
      return; // leave open to trigger timeout phase
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end('{"ok":true}');
  });

  await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const { port } = srv.address() as { port: number };
  try {
    const res = await fetchSupabaseViaNodeHttp(
      `http://example.supabase.co:${port}/rest/v1/`,
      { method: 'GET' },
      { connectIp: '127.0.0.1', timeoutMs: 2500 }
    );
    assert.equal(res.ok, true);
    assert.equal(receivedHost, `example.supabase.co:${port}`);

    await assert.rejects(
      () =>
        fetchSupabaseViaNodeHttp(
          `http://example.supabase.co:${port}/hang`,
          { method: 'GET' },
          { connectIp: '127.0.0.1', timeoutMs: 1000 }
        ),
      (err: any) => err?.name === 'TimeoutError' && /phase=awaiting-headers via 127\.0\.0\.1/.test(String(err?.message))
    );
  } finally {
    srv.close();
  }
});

test('fetchSupabaseViaNodeHttp sends User-Agent and testConnection distinguishes Auth 200 healthy edge vs 401 bad key when PostgREST times out', async () => {
  const http = await import('node:http');
  const { fetchSupabaseViaNodeHttp } = await import('./supabaseVault');

  let receivedUserAgent = '';
  let authHealthMode: '200' | '401' = '200';
  const edgeOnlyServer = http.createServer((req, res) => {
    receivedUserAgent = String(req.headers['user-agent'] || '');
    if (req.url === '/auth/v1/health') {
      if (authHealthMode === '401') {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end('{"message":"Invalid API key"}');
      } else {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end('{"name":"GoTrue","version":"2.0"}');
      }
      return;
    }
    // Simulate PostgREST hanging on both table queries and /rest/v1/ OpenAPI schema introspection
    setTimeout(() => {
      if (!res.headersSent) {
        res.writeHead(504);
        res.end('timeout');
      }
    }, 10_000).unref?.();
  });

  await new Promise<void>((resolve) => edgeOnlyServer.listen(0, '127.0.0.1', resolve));
  const addr = edgeOnlyServer.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    const directRes = await fetchSupabaseViaNodeHttp(
      `${baseUrl}/auth/v1/health`,
      { method: 'GET' },
      { connectIp: '127.0.0.1', timeoutMs: 2500 }
    );
    assert.equal(directRes.status, 200);
    assert.ok(receivedUserAgent.includes('AliXBot-Server'), `Expected AliXBot-Server User-Agent, got: ${receivedUserAgent}`);

    const svc = new SupabaseHybridVault();
    (svc as any).restRequest = async () => {
      const err = new Error('The operation was aborted due to timeout');
      err.name = 'TimeoutError';
      throw err;
    };

    authHealthMode = '200';
    const healthyAuthProbe = await svc.testConnection({
      SUPABASE_URL: baseUrl,
      SUPABASE_SERVICE_ROLE_KEY: 'sb_secret_edge_test',
    } as unknown as NodeJS.ProcessEnv);
    assert.equal(healthyAuthProbe.connected, false);
    assert.equal(
      healthyAuthProbe.lastError?.includes('Supabase Auth/Edge is healthy & key is valid, but Postgres/PostgREST timed out'),
      true,
      `Expected healthy Auth + PostgREST timeout diagnostic, got: ${healthyAuthProbe.lastError}`
    );

    authHealthMode = '401';
    const badKeyProbe = await svc.testConnection({
      SUPABASE_URL: baseUrl,
      SUPABASE_SERVICE_ROLE_KEY: 'sb_secret_bad_key',
    } as unknown as NodeJS.ProcessEnv);
    assert.equal(badKeyProbe.connected, false);
    assert.equal(
      badKeyProbe.lastError?.includes('HTTP 401'),
      true,
      `Expected HTTP 401 diagnostic, got: ${badKeyProbe.lastError}`
    );
  } finally {
    edgeOnlyServer.close();
  }
});


