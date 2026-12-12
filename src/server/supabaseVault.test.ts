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


