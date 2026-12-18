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

test('getSupabaseVaultConfig normalizes Heroku aliases, protocol-less URLs, Bearer keys, and isolates Heroku Postgres DATABASE_URL', async () => {
  const { getSupabaseVaultConfig } = await import('./supabaseVault');

  // 1. Heroku env aliases + protocol-less URL + /rest/v1 suffix + Bearer key + non-Supabase DATABASE_URL
  const herokuEnv = {
    NEXT_PUBLIC_SUPABASE_URL: '  https://myherokuref.supabase.co/rest/v1/ ',
    SUPABASE_SERVICE_KEY: 'Bearer sb_secret_heroku_test_key_1234\u200B',
    DATABASE_URL: 'postgres://u123:pass@ec2-1-2-3-4.compute-1.amazonaws.com:5432/d123',
  } as unknown as NodeJS.ProcessEnv;

  const cfg1 = getSupabaseVaultConfig(herokuEnv);
  assert.equal(cfg1.configured, true);
  assert.equal(cfg1.mode, 'rest');
  assert.equal(cfg1.restUrl, 'https://myherokuref.supabase.co');
  assert.equal(cfg1.serviceRoleKey, 'sb_secret_heroku_test_key_1234');
  assert.equal(cfg1.dbUrl, null, 'Non-Supabase Heroku DATABASE_URL must be ignored when Supabase REST is configured');

  // 2. Protocol-less host + VITE_SUPABASE_ANON_KEY alias
  const bareEnv = {
    SUPABASE_URL: 'bareproj.supabase.co/',
    SUPABASE_API_KEY: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.test',
  } as unknown as NodeJS.ProcessEnv;

  const cfg2 = getSupabaseVaultConfig(bareEnv);
  assert.equal(cfg2.configured, true);
  assert.equal(cfg2.restUrl, 'https://bareproj.supabase.co');
  assert.equal(cfg2.serviceRoleKey, 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.test');

  // 3. Explicit SUPABASE_DB_URL alongside REST keeps hybrid mode
  const hybridEnv = {
    SUPABASE_URL: 'https://hybproj.supabase.co',
    SUPABASE_SERVICE_ROLE_KEY: 'sb_secret_hybrid_key',
    SUPABASE_DB_URL: 'postgresql://postgres:secret@db.hybproj.supabase.co:5432/postgres',
  } as unknown as NodeJS.ProcessEnv;

  const cfg3 = getSupabaseVaultConfig(hybridEnv);
  assert.equal(cfg3.configured, true);
  assert.equal(cfg3.mode, 'postgres+rest');
  assert.ok(cfg3.dbUrl?.includes('db.hybproj.supabase.co'));
});

test('SupabaseHybridVault bypasses unreachable Postgres after failure and testConnection accurately reports needsSqlSetup', async () => {
  const envHybrid = {
    SUPABASE_URL: 'https://pgfallback.supabase.co',
    SUPABASE_SERVICE_ROLE_KEY: 'sb_secret_pg_fallback_key',
    SUPABASE_DB_URL: 'postgresql://postgres:secret@db.pgfallback.supabase.co:5432/postgres',
  } as unknown as NodeJS.ProcessEnv;

  const svc = new SupabaseHybridVault();
  let pgAttempts = 0;
  let restCalls = 0;

  // Simulate ENETUNREACH on Postgres pool while REST tables are missing (PGRST205)
  (svc as any).getOrCreatePool = () => {
    pgAttempts++;
    return {
      query: async () => {
        const e: any = new Error('connect ENETUNREACH 2406:da00::1:5432');
        e.code = 'ENETUNREACH';
        throw e;
      },
      connect: async () => {
        const e: any = new Error('connect ENETUNREACH 2406:da00::1:5432');
        e.code = 'ENETUNREACH';
        throw e;
      },
      end: async () => {},
    };
  };
  (svc as any).ensurePostgresSchema = async () => {
    const e: any = new Error('connect ENETUNREACH 2406:da00::1:5432');
    e.code = 'ENETUNREACH';
    throw e;
  };
  (svc as any).restRequest = async (_cfg: any, relPath: string) => {
    restCalls++;
    if (relPath.startsWith('alix_bot_accounts_vault')) {
      return { ok: true, status: 200, data: [], missingTable: false, errorText: '' };
    }
    if (relPath.startsWith('alix_cluster_servers')) {
      return {
        ok: false,
        status: 404,
        data: null,
        missingTable: true,
        errorText: 'PGRST205 missing table alix_cluster_servers',
      };
    }
    return { ok: false, status: 404, data: null, missingTable: true, errorText: 'missing' };
  };

  const health1 = await svc.testConnection(envHybrid);
  assert.equal(health1.needsSqlSetup, true, 'Missing cluster_servers table must set needsSqlSetup=true even when accounts_vault succeeds');
  assert.equal(health1.tablesReady, false);
  const attemptsAfterFirstProbe = pgAttempts;
  assert.ok(attemptsAfterFirstProbe >= 1);

  // Subsequent probe must bypass unreachable Postgres immediately (no repeat PG dials)
  const health2 = await svc.testConnection(envHybrid);
  assert.equal(health2.needsSqlSetup, true);
  assert.equal(pgAttempts, attemptsAfterFirstProbe, 'Postgres must be bypassed during cooldown after ENETUNREACH');
  assert.ok(restCalls >= 4);

  // Reconfiguration clears the cooldown
  await svc.resetForReconfiguration();
  await svc.testConnection(envHybrid);
  assert.ok(pgAttempts > attemptsAfterFirstProbe);
});

test('normalizeSupabaseRestUrl & getSupabaseVaultConfig handle dashboard URLs, bare refs, db hosts, and extra Heroku env aliases', async () => {
  const { normalizeSupabaseRestUrl, getSupabaseVaultConfig } = await import('./supabaseVault');

  assert.equal(
    normalizeSupabaseRestUrl('https://supabase.com/dashboard/project/abcdefghijklmnopqrst/settings/api'),
    'https://abcdefghijklmnopqrst.supabase.co'
  );
  assert.equal(
    normalizeSupabaseRestUrl('https://db.abcdefghijklmnopqrst.supabase.co:5432'),
    'https://abcdefghijklmnopqrst.supabase.co'
  );
  assert.equal(
    normalizeSupabaseRestUrl('abcdefghijklmnopqrst'),
    'https://abcdefghijklmnopqrst.supabase.co'
  );

  const aliasEnv = {
    SUPABASE_PROJECT_REF: 'zyxwvutsrqponmlkjihg',
    SUPABASE_SERVICE_ROLE: 'sb_secret_role_alias_1234',
    SUPABASE_DB_URI: 'postgresql://postgres:secret@db.zyxwvutsrqponmlkjihg.supabase.co:5432/postgres',
  } as unknown as NodeJS.ProcessEnv;

  const cfg = getSupabaseVaultConfig(aliasEnv);
  assert.equal(cfg.configured, true);
  assert.equal(cfg.mode, 'postgres+rest');
  assert.equal(cfg.restUrl, 'https://zyxwvutsrqponmlkjihg.supabase.co');
  assert.equal(cfg.serviceRoleKey, 'sb_secret_role_alias_1234');
});

test('testConnection clears stale Postgres error when HTTPS REST fallback succeeds across all tables', async () => {
  const envHybrid = {
    SUPABASE_URL: 'https://restclearerr.supabase.co',
    SUPABASE_SERVICE_ROLE_KEY: 'sb_secret_rest_clear_err_key',
    SUPABASE_DB_URL: 'postgresql://postgres:secret@db.restclearerr.supabase.co:5432/postgres',
  } as unknown as NodeJS.ProcessEnv;

  const svc = new SupabaseHybridVault();
  (svc as any).getOrCreatePool = () => ({
    query: async () => {
      const e: any = new Error('connect ENETUNREACH 2406:da00::1:5432');
      e.code = 'ENETUNREACH';
      throw e;
    },
    connect: async () => {
      const e: any = new Error('connect ENETUNREACH 2406:da00::1:5432');
      e.code = 'ENETUNREACH';
      throw e;
    },
    end: async () => {},
  });
  (svc as any).ensurePostgresSchema = async () => {
    const e: any = new Error('connect ENETUNREACH 2406:da00::1:5432');
    e.code = 'ENETUNREACH';
    throw e;
  };
  (svc as any).restRequest = async () => ({
    ok: true,
    status: 200,
    data: [],
    missingTable: false,
    errorText: '',
  });

  const origFetch = globalThis.fetch;
  globalThis.fetch = (async () =>
    new Response('', {
      status: 200,
      headers: { 'content-range': '0-0/3' },
    })) as any;

  try {
    const health = await svc.testConnection(envHybrid);
    assert.equal(health.connected, true);
    assert.equal(health.tablesReady, true);
    assert.equal(health.needsSqlSetup, false);
    assert.equal(health.lastError, null, 'REST fallback success must clear transient pg error');
    assert.equal(health.incrementalSessionCount, 3);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('buildSupabaseRestHeaders omits Authorization Bearer for sb_secret_/sb_publishable_ keys and includes it for legacy JWTs', async () => {
  const { buildSupabaseRestHeaders, isSupabaseOpaqueApiKey } = await import('./supabaseVault');

  assert.equal(isSupabaseOpaqueApiKey('sb_secret_abc123_eN9U'), true);
  assert.equal(isSupabaseOpaqueApiKey('sb_publishable_xyz'), true);
  assert.equal(isSupabaseOpaqueApiKey('eyJhbGciOiJIUzI1NiJ9.payload.sig'), false);

  const secretHeaders = buildSupabaseRestHeaders('sb_secret_abc123_eN9U', { 'Content-Type': 'application/json' });
  assert.equal(secretHeaders.apikey, 'sb_secret_abc123_eN9U');
  assert.equal(secretHeaders.Authorization, undefined);

  const jwtHeaders = buildSupabaseRestHeaders('eyJhbGciOiJIUzI1NiJ9.payload.sig');
  assert.equal(jwtHeaders.apikey, 'eyJhbGciOiJIUzI1NiJ9.payload.sig');
  assert.equal(jwtHeaders.Authorization, 'Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig');
});

test('testConnection probes lightweight account metadata without snapshot_json and retries once on transient timeout', async () => {
  const { sanitizeSupabaseError } = await import('./supabaseVault');
  const timeoutErr = new DOMException('The operation was aborted due to timeout', 'TimeoutError');
  assert.match(sanitizeSupabaseError(timeoutErr), /timed out/i);

  const envRest = {
    SUPABASE_URL: 'https://nauasxbszrwbrdoyveib.supabase.co',
    SUPABASE_SERVICE_ROLE_KEY: 'sb_secret_test_key_eN9U',
  } as unknown as NodeJS.ProcessEnv;

  const svc = new SupabaseHybridVault();
  const seenUrls: string[] = [];
  const seenHeaders: Array<Record<string, string>> = [];
  let summaryAttempts = 0;

  const origFetch = globalThis.fetch;
  globalThis.fetch = (async (input: any, init?: any) => {
    const url = String(input);
    seenUrls.push(url);
    seenHeaders.push(Object.fromEntries(Object.entries((init?.headers || {}) as Record<string, string>)));

    if (url.includes('alix_bot_accounts_vault')) {
      summaryAttempts++;
      if (summaryAttempts === 1) {
        throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
      }
      return new Response(JSON.stringify([{ user_count: 14, updated_at: Date.now() }]), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    if (url.includes('alix_cluster_servers')) {
      return new Response(
        JSON.stringify([{ worker_urls_json: '["https://w1.herokuapp.com"]', strategy: 'least_loaded', updated_at: 100 }]),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }
    if (url.includes('alix_bot_state')) {
      return new Response(JSON.stringify([]), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    if (url.includes('alix_wa_sessions')) {
      return new Response('', {
        status: 200,
        headers: { 'content-range': '0-0/42' },
      });
    }
    return new Response('[]', { status: 200 });
  }) as any;

  try {
    const health = await svc.testConnection(envRest);
    assert.equal(health.connected, true);
    assert.equal(health.tablesReady, true);
    assert.equal(health.lastError, null);
    assert.equal(health.accountCount, 14);
    assert.equal(health.serverCount, 1);
    assert.equal(health.incrementalSessionCount, 42);
    assert.equal(summaryAttempts, 2, 'must retry once on transient TimeoutError');
    assert.ok(
      seenUrls.some((u) => u.includes('alix_bot_accounts_vault') && !u.includes('snapshot_json')),
      'testConnection must NOT download heavy snapshot_json during health check'
    );
    assert.ok(
      seenUrls.some((u) => u.includes('alix_bot_state') && !u.includes('payload_enc')),
      'testConnection must probe lightweight bot_state columns without downloading heavy payload_enc blobs'
    );
    assert.ok(
      seenHeaders.every((h) => h.apikey === 'sb_secret_test_key_eN9U' && h.Authorization === undefined),
      'all REST calls with sb_secret_ key must omit Authorization Bearer header'
    );
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('pullNodeSessions adaptively falls back from limit=1000 to limit=100 on transient timeout', async () => {
  const { encryptSupabaseRowPayload } = await import('./supabaseVault');

  const envRest = {
    SESSION_CLOUD_SECRET: 'adaptive-page-secret',
    SUPABASE_URL: 'https://adaptivetest.supabase.co',
    SUPABASE_SERVICE_ROLE_KEY: 'sb_secret_adaptive_test_key',
  } as unknown as NodeJS.ProcessEnv;

  const svc = new SupabaseHybridVault();
  const seededRows = Array.from({ length: 150 }, (_, i) => {
    const phone = `9234${String(1000000 + i)}`;
    const role = i === 0 ? 'primary' : 'secondary';
    const enc = encryptSupabaseRowPayload(
      {
        phone,
        role,
        userJid: `${phone}@s.whatsapp.net`,
        files: { 'creds.json': `{"registered":true,"i":${i}}` },
        updatedAt: 2000 + i,
      },
      envRest
    );
    return {
      phone,
      role,
      user_jid: `${phone}@s.whatsapp.net`,
      payload_enc: enc,
      updated_at: 2000 + i,
    };
  });

  const requestedLimits: number[] = [];
  (svc as any).restRequest = async (_cfg: any, relPath: string) => {
    const limit = Number(relPath.match(/limit=(\d+)/)?.[1] || 1000);
    const offset = Number(relPath.match(/offset=(\d+)/)?.[1] || 0);
    requestedLimits.push(limit);
    if (limit === 1000) {
      throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
    }
    return {
      ok: true,
      status: 200,
      data: seededRows.slice(offset, offset + limit),
      missingTable: false,
      errorText: '',
    };
  };

  const pulled = await svc.pullNodeSessions('primary', envRest);
  assert.equal(pulled.ok, true);
  assert.equal(Object.keys(pulled.sessions).length, 150);
  assert.equal(pulled.primaryPhone, '92341000000');
  assert.deepEqual(requestedLimits, [1000, 100, 100]);
});

test('SupabaseHybridVault native IPv4 http transport handles gzip JSON and count=planned fallback on HEAD timeout', async () => {
  const http = await import('node:http');
  const zlib = await import('node:zlib');

  const server = http.createServer((req, res) => {
    const url = String(req.url || '');
    if (url.includes('alix_bot_accounts_vault')) {
      const payload = zlib.gzipSync(JSON.stringify([{ user_count: 9, updated_at: 12345 }]));
      res.writeHead(200, {
        'Content-Type': 'application/json',
        'Content-Encoding': 'gzip',
      });
      res.end(payload);
      return;
    }
    if (url.includes('alix_cluster_servers')) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify([{ worker_urls_json: '["https://w1.example.com","https://w2.example.com"]', strategy: 'least_loaded', updated_at: 500 }]));
      return;
    }
    if (url.includes('alix_bot_state')) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify([{ state_key: 'bot_settings', updated_at: 777 }]));
      return;
    }
    if (url.includes('alix_wa_sessions')) {
      const prefer = String(req.headers.prefer || '');
      if (req.method === 'HEAD' && prefer.includes('count=exact')) {
        // Return error status so exact check falls cleanly without stalling test, OR close socket abruptly
        res.destroy();
        return;
      }
      res.writeHead(200, {
        'Content-Type': 'application/json',
        'Content-Range': '0-0/64',
      });
      res.end(JSON.stringify([{ phone: '923001112233' }]));
      return;
    }
    res.writeHead(404);
    res.end('[]');
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as any;
  const localEnv = {
    SUPABASE_URL: `http://127.0.0.1:${addr.port}`,
    SUPABASE_SERVICE_ROLE_KEY: 'sb_secret_native_socket_test_key',
  } as unknown as NodeJS.ProcessEnv;

  try {
    const svc = new SupabaseHybridVault();
    const health = await svc.testConnection(localEnv);
    assert.equal(health.connected, true);
    assert.equal(health.tablesReady, true);
    assert.equal(health.accountCount, 9);
    assert.equal(health.serverCount, 2);
    assert.equal(health.incrementalSessionCount, 64);
    assert.equal(health.lastError, null);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

