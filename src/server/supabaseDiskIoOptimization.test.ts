import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SupabaseHybridVault,
  computeSessionContentHash,
  computeBotStateContentHash,
  computeClusterServersHash,
  computeAccountsSnapshotStableHash,
  computeCreatorRowHash,
  type NormalizedBotCreatorRow,
} from './supabaseVault.ts';
import { RetryBackoff } from '../bot/runtimeResilience.ts';

const FAKE_REST_ENV: NodeJS.ProcessEnv = {
  SUPABASE_URL: 'https://disk-io-test.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: 'sb_secret_test_key_12345',
  SUPABASE_SCOPE: 'primary',
};

function makeSnapshot(
  users: Array<{ id: string; username: string; botName?: string; updatedAt?: number }>,
  updatedAt: number
): string {
  return JSON.stringify({
    v: 1,
    updatedAt,
    users: users.map((u) => ({
      id: u.id,
      username: u.username,
      email: `${u.username}@example.com`,
      password_hash: 'hash_' + u.id,
      created_at: 1700000000000,
      updated_at: u.updatedAt ?? 1700000000000,
    })),
    configs: users.map((u, idx) => {
      const phone = `9230011122${String(idx).padStart(2, '0')}`;
      return {
        id: `cfg_${u.id}`,
        user_id: u.id,
        bot_name: u.botName || `${u.username} Bot`,
        custom_slug: u.username,
        whatsapp_number: phone,
        whatsapp_config_json: JSON.stringify({ pairedPhones: [phone], plan: { tier: 'free' } }),
        created_at: 1700000000000,
        updated_at: u.updatedAt ?? 1700000000000,
      };
    }),
    pages: [],
    connections: users.map((u) => ({
      id: `conn_${u.id}`,
      user_id: u.id,
      connection_status: 'connected',
      routed_node: 'primary',
      created_at: 1700000000000,
      updated_at: u.updatedAt ?? 1700000000000,
    })),
    sessions: [],
  });
}

test('Canonical hashing is invariant to object key order and ephemeral updatedAt timestamps', () => {
  const hSess1 = computeSessionContentHash(
    { 'creds.json': '{"a":1}', 'session-1.json': '{"b":2}', 'pre-key-1.json': '{"c":3}' },
    'secondary',
    '923001234567@s.whatsapp.net'
  );
  const hSess2 = computeSessionContentHash(
    { 'pre-key-1.json': '{"c":3}', 'creds.json': '{"a":1}', 'session-1.json': '{"b":2}' },
    'secondary',
    '923001234567@s.whatsapp.net'
  );
  const hSessChanged = computeSessionContentHash(
    { 'pre-key-1.json': '{"c":4}', 'creds.json': '{"a":1}', 'session-1.json': '{"b":2}' },
    'secondary',
    '923001234567@s.whatsapp.net'
  );
  assert.equal(hSess1, hSess2);
  assert.notEqual(hSess1, hSessChanged);

  const hState1 = computeBotStateContentHash({
    updatedAt: 1000,
    botSettings: { b: '2', a: '1' },
    knownWorkerUrls: ['https://w1.example.com'],
  });
  const hState2 = computeBotStateContentHash({
    knownWorkerUrls: ['https://w1.example.com'],
    botSettings: { a: '1', b: '2' },
    updatedAt: 999999,
  });
  const hStateChanged = computeBotStateContentHash({
    knownWorkerUrls: ['https://w1.example.com'],
    botSettings: { a: '1', b: '3' },
    updatedAt: 999999,
  });
  assert.equal(hState1, hState2);
  assert.notEqual(hState1, hStateChanged);

  const hSrv1 = computeClusterServersHash({
    workerUrls: ['https://b.herokuapp.com/', 'https://a.herokuapp.com'],
    strategy: 'least_loaded',
    primaryUrl: 'https://primary.herokuapp.com/',
    updatedAt: 100,
  });
  const hSrv2 = computeClusterServersHash({
    workerUrls: ['https://A.herokuapp.com', 'https://b.herokuapp.com'],
    strategy: 'least_loaded',
    primaryUrl: 'https://primary.herokuapp.com',
    updatedAt: 999999,
  });
  assert.equal(hSrv1, hSrv2);

  const snap1 = makeSnapshot([{ id: 'u1', username: 'ali' }], 1000);
  const snap2 = makeSnapshot([{ id: 'u1', username: 'ali' }], 2000);
  assert.equal(computeAccountsSnapshotStableHash(snap1), computeAccountsSnapshotStableHash(snap2));
  const snap3 = makeSnapshot([{ id: 'u1', username: 'ali', botName: 'Ali v2' }], 2000);
  assert.notEqual(computeAccountsSnapshotStableHash(snap2), computeAccountsSnapshotStableHash(snap3));

  const rowA: NormalizedBotCreatorRow = {
    id: 'u1',
    scope: 'primary',
    username: 'ali',
    email: 'ali@example.com',
    bot_name: 'AliBot',
    custom_slug: 'ali',
    whatsapp_number: '923001112223',
    paired_phones_json: '["923001112223"]',
    plan_tier: 'free',
    connection_status: 'connected',
    routed_node: 'primary',
    created_at: 1000,
    updated_at: 1000,
  };
  assert.equal(computeCreatorRowHash(rowA), computeCreatorRowHash({ ...rowA, updated_at: 9999 }));
  assert.notEqual(computeCreatorRowHash(rowA), computeCreatorRowHash({ ...rowA, bot_name: 'AliBot v2' }));
});

test('pushClusterServers skips DB writes when remote state matches and skips both read+write on repeated identical pushes', async () => {
  const vault = new SupabaseHybridVault();
  let reads = 0;
  let writes = 0;
  const remoteRow = {
    worker_urls_json: JSON.stringify(['https://w1.herokuapp.com', 'https://w2.herokuapp.com']),
    strategy: 'least_loaded',
    primary_url: 'https://primary.herokuapp.com',
    explicit_empty: false,
    updated_at: 1000,
  };

  (vault as any).restRequest = async (_cfg: any, relPath: string, init?: RequestInit) => {
    const method = String(init?.method || 'GET').toUpperCase();
    if (relPath.startsWith('alix_cluster_servers') && method === 'GET') {
      reads++;
      return { ok: true, status: 200, data: [remoteRow], missingTable: false, errorText: '' };
    }
    if (relPath.startsWith('alix_cluster_servers') && method === 'POST') {
      writes++;
      const body = JSON.parse(String(init?.body || '[]'));
      if (body[0]) Object.assign(remoteRow, body[0]);
      return { ok: true, status: 201, data: [], missingTable: false, errorText: '' };
    }
    return { ok: false, status: 404, data: null, missingTable: false, errorText: 'unexpected' };
  };

  const state = {
    workerUrls: ['https://w2.herokuapp.com/', 'https://w1.herokuapp.com'],
    strategy: 'least_loaded' as const,
    primaryUrl: 'https://primary.herokuapp.com',
    updatedAt: 2000,
  };

  // Call 1: pulls remote, sees canonical match -> 1 read, 0 writes!
  const r1 = await vault.pushClusterServers(state, { env: FAKE_REST_ENV });
  assert.equal(r1.ok, true);
  assert.equal(reads, 1);
  assert.equal(writes, 0);

  // Calls 2-5 with different updatedAt timestamps -> 0 additional reads, 0 additional writes!
  for (let i = 0; i < 4; i++) {
    const rx = await vault.pushClusterServers({ ...state, updatedAt: 3000 + i * 1000 }, { env: FAKE_REST_ENV });
    assert.equal(rx.ok, true);
  }
  assert.equal(reads, 1, 'Repeated unchanged cluster server pushes must skip DB reads');
  assert.equal(writes, 0, 'Repeated unchanged cluster server pushes must skip DB writes');

  // Actual mutation (add w3) -> 1 read + 1 write
  const rChanged = await vault.pushClusterServers(
    { ...state, workerUrls: [...state.workerUrls, 'https://w3.herokuapp.com'], updatedAt: 9000 },
    { env: FAKE_REST_ENV }
  );
  assert.equal(rChanged.ok, true);
  assert.equal(reads, 2);
  assert.equal(writes, 1);

  const metrics = vault.getIoMetrics();
  assert.equal(metrics.skippedReads, 4);
  assert.equal(metrics.skippedWrites, 5);
});

test('pushBotAccounts skips unchanged snapshots (ignoring top-level updatedAt) and only upserts changed creator rows', async () => {
  const vault = new SupabaseHybridVault();
  let vaultReads = 0;
  let vaultWrites = 0;
  let creatorPosts: Array<NormalizedBotCreatorRow[]> = [];
  let storedSnapshot: string | null = null;

  (vault as any).restRequest = async (_cfg: any, relPath: string, init?: RequestInit) => {
    const method = String(init?.method || 'GET').toUpperCase();
    if (relPath.startsWith('alix_bot_accounts_vault') && method === 'GET') {
      vaultReads++;
      return {
        ok: true,
        status: 200,
        data: storedSnapshot ? [{ snapshot_json: storedSnapshot, user_count: 10, updated_at: 1000 }] : [],
        missingTable: false,
        errorText: '',
      };
    }
    if (relPath.startsWith('alix_bot_accounts_vault') && method === 'POST') {
      vaultWrites++;
      const body = JSON.parse(String(init?.body || '[]'));
      storedSnapshot = body[0]?.snapshot_json || null;
      return { ok: true, status: 201, data: [], missingTable: false, errorText: '' };
    }
    if (relPath.startsWith('alix_bot_creator_users') && method === 'POST') {
      const rows = JSON.parse(String(init?.body || '[]'));
      creatorPosts.push(rows);
      return { ok: true, status: 201, data: [], missingTable: false, errorText: '' };
    }
    return { ok: false, status: 404, data: null, missingTable: false, errorText: 'unexpected' };
  };

  const baseUsers = Array.from({ length: 10 }, (_, idx) => ({
    id: `u${idx + 1}`,
    username: `user${idx + 1}`,
    botName: `Bot ${idx + 1}`,
  }));
  const snapV1 = makeSnapshot(baseUsers, 1000);

  // First push: writes vault + all 10 normalized users
  const p1 = await vault.pushBotAccounts(snapV1, { env: FAKE_REST_ENV });
  assert.equal(p1.ok, true);
  assert.equal(vaultReads, 1);
  assert.equal(vaultWrites, 1);
  assert.equal(creatorPosts.length, 1);
  assert.equal(creatorPosts[0].length, 10);

  // Second push: same data, ONLY top-level updatedAt changed -> 0 reads, 0 writes!
  const parsedV1 = JSON.parse(snapV1);
  parsedV1.updatedAt = 999999;
  const p2 = await vault.pushBotAccounts(JSON.stringify(parsedV1), { env: FAKE_REST_ENV });
  assert.equal(p2.ok, true);
  assert.equal(vaultReads, 1, 'Top-level updatedAt change alone must skip DB read');
  assert.equal(vaultWrites, 1, 'Top-level updatedAt change alone must skip DB write');

  // Third push: ONLY user3's botName changed -> 1 vault write + ONLY 1 creator row written (9 skipped!)
  const modifiedUsers = baseUsers.map((u) =>
    u.id === 'u3' ? { ...u, botName: 'Bot 3 Renamed', updatedAt: 1700000005000 } : u
  );
  const snapV2 = makeSnapshot(modifiedUsers, 1000);
  const p3 = await vault.pushBotAccounts(snapV2, { env: FAKE_REST_ENV });
  assert.equal(p3.ok, true);
  assert.equal(vaultWrites, 2);
  assert.equal(creatorPosts.length, 2);
  assert.equal(creatorPosts[1].length, 1, 'Only the 1 changed Bot Creator user should be upserted');
  assert.equal(creatorPosts[1][0].id, 'u3');

  const metrics = vault.getIoMetrics();
  assert.equal(metrics.creatorRowWrites, 11); // 10 initial + 1 changed
  assert.equal(metrics.creatorRowSkips, 9);
});

test('upsertSessionsBatch and upsertBotStateRow skip writes across reordered keys and single-row changes', async () => {
  const vault = new SupabaseHybridVault();
  let sessionWrites = 0;
  let stateWrites = 0;

  (vault as any).restRequest = async (_cfg: any, relPath: string, init?: RequestInit) => {
    const method = String(init?.method || 'GET').toUpperCase();
    if (relPath.startsWith('alix_wa_sessions') && method === 'POST') {
      sessionWrites += JSON.parse(String(init?.body || '[]')).length;
      return { ok: true, status: 201, data: [], missingTable: false, errorText: '' };
    }
    if (relPath.startsWith('alix_bot_state') && method === 'POST') {
      stateWrites += JSON.parse(String(init?.body || '[]')).length;
      return { ok: true, status: 201, data: [], missingTable: false, errorText: '' };
    }
    return { ok: false, status: 404, data: null, missingTable: false, errorText: 'unexpected' };
  };

  const sessions = Array.from({ length: 5 }, (_, i) => ({
    phone: `92300100000${i}`,
    role: (i === 0 ? 'primary' : 'secondary') as 'primary' | 'secondary',
    userJid: `92300100000${i}@s.whatsapp.net`,
    updatedAt: 1000,
    files: { 'creds.json': `{"me":{"id":"92300100000${i}@s.whatsapp.net"}}`, 'session-1.json': `{"k":${i}}` },
  }));

  await vault.upsertSessionsBatch('primary', sessions, FAKE_REST_ENV);
  assert.equal(sessionWrites, 5);

  // Re-send same 5 sessions with reversed key order -> 0 writes!
  const reordered = sessions.map((s) => ({
    ...s,
    updatedAt: 2000,
    files: { 'session-1.json': s.files['session-1.json'], 'creds.json': s.files['creds.json'] },
  }));
  await vault.upsertSessionsBatch('primary', reordered, FAKE_REST_ENV);
  assert.equal(sessionWrites, 5, 'Reordered session file keys must produce 0 DB writes');

  // Rotate 1 key on 1 session -> only 1 write!
  reordered[2].files = {
    'session-1.json': '{"k":999}',
    'creds.json': reordered[2].files['creds.json'],
  };
  await vault.upsertSessionsBatch('primary', reordered, FAKE_REST_ENV);
  assert.equal(sessionWrites, 6);

  // Bot state: write 3 rows, then update only bot_settings with reordered keys on unchanged rows
  await vault.upsertBotStateRow('bot_settings', { botSettings: { a: '1', b: '2' }, updatedAt: 1 }, FAKE_REST_ENV);
  await vault.upsertBotStateRow('commands_snapshot', { customCommands: [], customCategories: [], updatedAt: 1 }, FAKE_REST_ENV);
  await vault.upsertBotStateRow('auto_joins', { autoJoins: [], updatedAt: 1 }, FAKE_REST_ENV);
  assert.equal(stateWrites, 3);

  await vault.upsertBotStateRow('bot_settings', { botSettings: { b: '2', a: '3' }, updatedAt: 2 }, FAKE_REST_ENV);
  await vault.upsertBotStateRow('commands_snapshot', { customCategories: [], customCommands: [], updatedAt: 2 }, FAKE_REST_ENV);
  await vault.upsertBotStateRow('auto_joins', { autoJoins: [], updatedAt: 2 }, FAKE_REST_ENV);
  assert.equal(stateWrites, 4, 'Only the modified bot_settings row should write');
});

test('testConnection coalesces concurrent probes and caches healthy results within TTL', async () => {
  const vault = new SupabaseHybridVault();
  let restCalls = 0;

  (vault as any).restRequest = async (_cfg: any, relPath: string) => {
    restCalls++;
    await new Promise((r) => setTimeout(r, 25));
    if (relPath.startsWith('alix_bot_accounts_vault')) {
      return { ok: true, status: 200, data: [{ user_count: 7 }], missingTable: false, errorText: '' };
    }
    if (relPath.startsWith('alix_cluster_servers')) {
      return { ok: true, status: 200, data: [{ worker_urls_json: '[]' }], missingTable: false, errorText: '' };
    }
    return { ok: false, status: 404, data: null, missingTable: false, errorText: 'unexpected' };
  };

  // 3 concurrent calls -> coalesced into 1 probe (2 REST calls total instead of 6)
  const [c1, c2, c3] = await Promise.all([
    vault.testConnection(FAKE_REST_ENV),
    vault.testConnection(FAKE_REST_ENV),
    vault.testConnection(FAKE_REST_ENV),
  ]);
  assert.equal(c1.connected, true);
  assert.equal(c2.accountCount, 7);
  assert.equal(c3.connected, true);
  assert.equal(restCalls, 2);

  // 2 more sequential calls inside 20s TTL -> 0 extra REST calls
  await vault.testConnection(FAKE_REST_ENV);
  await vault.testConnection(FAKE_REST_ENV);
  assert.equal(restCalls, 2);

  // force: true bypasses TTL -> +2 REST calls
  await vault.testConnection(FAKE_REST_ENV, { force: true });
  assert.equal(restCalls, 4);
});

test('refreshIncrementalSessionCount caches results within TTL and honors force', async () => {
  const vault = new SupabaseHybridVault();
  let fetchCalls = 0;
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async () => {
    fetchCalls++;
    return new Response(null, {
      status: 200,
      headers: { 'content-range': '0-11/12' },
    });
  }) as typeof fetch;

  try {
    const c1 = await vault.refreshIncrementalSessionCount(FAKE_REST_ENV);
    const c2 = await vault.refreshIncrementalSessionCount(FAKE_REST_ENV);
    const c3 = await vault.refreshIncrementalSessionCount(FAKE_REST_ENV);
    assert.equal(c1, 12);
    assert.equal(c2, 12);
    assert.equal(c3, 12);
    assert.equal(fetchCalls, 1, 'Repeated count checks within 60s TTL should hit DB only once');

    await vault.refreshIncrementalSessionCount(FAKE_REST_ENV, { force: true });
    assert.equal(fetchCalls, 2);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('RetryBackoff applies exponential delays, caps retries, resets on success, and honors force', () => {
  const backoff = new RetryBackoff([5_000, 15_000, 45_000, 120_000, 300_000], 5);
  const t0 = 1_000_000;
  assert.equal(backoff.canAttempt('92300111', t0), true);

  const f1 = backoff.recordFailure('92300111', t0);
  assert.equal(f1.delayMs, 5_000);
  assert.equal(f1.exhausted, false);
  assert.equal(backoff.canAttempt('92300111', t0 + 4_999), false);
  assert.equal(backoff.canAttempt('92300111', t0 + 5_000), true);
  assert.equal(backoff.canAttempt('92300111', t0 + 1, true), true);

  const f2 = backoff.recordFailure('92300111', t0 + 5_000);
  const f3 = backoff.recordFailure('92300111', t0 + 20_000);
  const f4 = backoff.recordFailure('92300111', t0 + 65_000);
  const f5 = backoff.recordFailure('92300111', t0 + 185_000);
  assert.equal(f2.delayMs, 15_000);
  assert.equal(f3.delayMs, 45_000);
  assert.equal(f4.delayMs, 120_000);
  assert.equal(f5.delayMs, 300_000);
  assert.equal(f5.exhausted, true);
  assert.equal(backoff.canAttempt('92300111', t0 + 10_000_000), false);

  backoff.recordSuccess('92300111');
  assert.equal(backoff.canAttempt('92300111', t0), true);
  assert.equal(backoff.getAttempts('92300111'), 0);
});
