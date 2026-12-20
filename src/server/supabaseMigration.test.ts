import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {
  buildLabeledEncryptionCandidates,
  encryptRowPayloadWithSecret,
  redactSecrets,
  runSessionMigration,
} from '../../scripts/migrate-supabase-sessions.js';
import { supabaseVault } from './supabaseVault.ts';

interface MockDbState {
  hasSessionsTable: boolean;
  hasVaultTable: boolean;
  hasClusterTable: boolean;
  sessions: Array<{
    scope: string;
    node_scope: string;
    phone: string;
    role: string;
    user_jid: string;
    payload_enc: string;
    updated_at: number;
  }>;
  vaultRows: Array<{
    scope: string;
    snapshot_json: string;
    user_count: number;
    updated_at: number;
  }>;
  postCalls: number;
}

function startMockSupabaseServer(state: MockDbState, expectedKey: string) {
  const server = http.createServer((req, res) => {
    const apiKey = req.headers['apikey'];
    if (apiKey !== expectedKey) {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ message: 'Invalid API key' }));
      return;
    }

    const url = new URL(req.url || '/', 'http://127.0.0.1');
    const path = url.pathname;

    const sendJson = (status: number, body: unknown) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(body));
    };

    if (req.method === 'GET' && path === '/rest/v1/alix_wa_sessions') {
      if (!state.hasSessionsTable) {
        return sendJson(404, { code: 'PGRST205', message: 'Could not find the table public.alix_wa_sessions' });
      }
      const scopeEq = url.searchParams.get('scope');
      const limit = Number(url.searchParams.get('limit') || 1000);
      const offset = Number(url.searchParams.get('offset') || 0);
      let rows = [...state.sessions];
      if (scopeEq?.startsWith('eq.')) {
        rows = rows.filter((r) => r.scope === scopeEq.slice(3));
      }
      rows.sort((a, b) => a.updated_at - b.updated_at);
      return sendJson(200, rows.slice(offset, offset + limit));
    }

    if (req.method === 'GET' && path === '/rest/v1/alix_bot_accounts_vault') {
      if (!state.hasVaultTable) {
        return sendJson(404, { code: 'PGRST205', message: 'Could not find the table public.alix_bot_accounts_vault' });
      }
      const scopeLike = url.searchParams.get('scope');
      let rows = [...state.vaultRows];
      if (scopeLike?.startsWith('like.')) {
        const pattern = scopeLike.slice(5).replace(/\*$/, '');
        rows = rows.filter((r) => r.scope.startsWith(pattern));
      }
      return sendJson(200, rows);
    }

    if (req.method === 'GET' && path === '/rest/v1/alix_cluster_servers') {
      if (!state.hasClusterTable) {
        return sendJson(404, { code: 'PGRST205', message: 'Could not find the table public.alix_cluster_servers' });
      }
      return sendJson(200, []);
    }

    if (req.method === 'POST' && path === '/rest/v1/alix_wa_sessions') {
      if (!state.hasSessionsTable) {
        return sendJson(404, { code: 'PGRST205', message: 'Missing table' });
      }
      const chunks: Buffer[] = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        state.postCalls++;
        const incoming = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        for (const row of incoming) {
          const idx = state.sessions.findIndex(
            (s) => s.scope === row.scope && s.node_scope === row.node_scope && s.phone === row.phone
          );
          if (idx >= 0) state.sessions[idx] = row;
          else state.sessions.push(row);
        }
        res.writeHead(201);
        res.end('');
      });
      return;
    }

    sendJson(404, { message: 'Not found' });
  });

  return new Promise<{ server: http.Server; baseUrl: string }>((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address() as { port: number };
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

function makeEncryptedSession(phone: string, role: 'primary' | 'secondary', secret: string, updatedAt: number) {
  return {
    scope: 'primary',
    node_scope: 'primary',
    phone,
    role,
    user_jid: `${phone}@s.whatsapp.net`,
    payload_enc: encryptRowPayloadWithSecret(
      {
        phone,
        role,
        userJid: `${phone}@s.whatsapp.net`,
        files: { 'creds.json': JSON.stringify({ me: { id: `${phone}:1@s.whatsapp.net` } }) },
        updatedAt,
      },
      secret
    ),
    updated_at: updatedAt,
  };
}

test('redactSecrets scrubs service keys, JWTs, DB URLs, and GitHub tokens', () => {
  const raw =
    'err postgresql://user:pass@host/db sb_secret_AbCdEf123456 eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sig ghp_1234567890';
  const safe = redactSecrets(raw);
  assert.equal(safe.includes('pass@'), false);
  assert.equal(safe.includes('sb_secret_AbCdEf123456'), false);
  assert.equal(safe.includes('eyJhbGciOiJIUzI1NiJ9'), false);
  assert.equal(safe.includes('ghp_1234567890'), false);
});

test('migration script copies only session rows (including fallback sessions), preserves ciphertext, excludes Bot Creator snapshots, handles idempotent reruns & newer-wins sync', async () => {
  const sharedKey = 'shared-encryption-secret-xyz';
  const oldState: MockDbState = {
    hasSessionsTable: true,
    hasVaultTable: true,
    hasClusterTable: true,
    sessions: [
      makeEncryptedSession('923001111111', 'primary', sharedKey, 1000),
      makeEncryptedSession('923002222222', 'secondary', sharedKey, 2000),
    ],
    vaultRows: [
      // Bot Creator snapshot MUST BE IGNORED
      { scope: 'primary', snapshot_json: '{"users":[{"id":"u1"}]}', user_count: 1, updated_at: 3000 },
      // Fallback session row MUST BE MIGRATED
      {
        scope: 'wa_session::primary::worker-2::923003333333',
        snapshot_json: makeEncryptedSession('923003333333', 'secondary', sharedKey, 2500).payload_enc,
        user_count: 0,
        updated_at: 2500,
      },
    ],
    postCalls: 0,
  };
  const newState: MockDbState = {
    hasSessionsTable: true,
    hasVaultTable: false,
    hasClusterTable: false,
    sessions: [],
    vaultRows: [],
    postCalls: 0,
  };

  const oldSrv = await startMockSupabaseServer(oldState, 'sb_secret_OLD_KEY_0001');
  const newSrv = await startMockSupabaseServer(newState, 'sb_secret_NEW_KEY_0002');
  const env = {
    OLD_SUPABASE_URL: oldSrv.baseUrl,
    OLD_SUPABASE_SERVICE_ROLE_KEY: 'sb_secret_OLD_KEY_0001',
    NEW_SUPABASE_URL: newSrv.baseUrl,
    NEW_SUPABASE_SERVICE_ROLE_KEY: 'sb_secret_NEW_KEY_0002',
    SESSION_ENCRYPTION_KEY: sharedKey,
  };

  try {
    // 1. Dry-run makes zero writes
    const dry = await runSessionMigration({ env, mode: 'initial', dryRun: true, delayMs: 0 });
    assert.equal(dry.ok, true);
    assert.equal(dry.sourceCount, 3);
    assert.equal(dry.fallbackSessionRowsFound, 1);
    assert.equal(newState.postCalls, 0);

    // 2. Initial migration preserves payload_enc byte-for-byte
    const init: any = await runSessionMigration({ env, mode: 'initial', batchSize: 2, delayMs: 0 });
    assert.equal(init.ok, true);
    assert.equal(init.uploaded, 3);
    assert.equal(newState.sessions.length, 3);
    assert.equal(newState.postCalls, 2);
    const copiedPrimary = newState.sessions.find((s) => s.phone === '923001111111');
    assert.equal(copiedPrimary?.payload_enc, oldState.sessions[0].payload_enc);
    assert.equal(init.verification?.verifiedDecryptableCount, 3);
    assert.equal(init.verification?.ok, true);

    // 3. Re-running initial is completely idempotent (0 writes)
    const beforeRerun = newState.postCalls;
    const rerun = await runSessionMigration({ env, mode: 'initial', delayMs: 0 });
    assert.equal(rerun.ok, true);
    assert.equal(rerun.uploaded, 0);
    assert.equal(rerun.skippedCount, 3);
    assert.equal(newState.postCalls, beforeRerun);

    // 4. Incremental sync never overwrites a NEWER row in destination, while syncing newer source updates
    const destRow = newState.sessions.find((s) => s.phone === '923002222222')!;
    destRow.updated_at = 9999; // newer in NEW
    oldState.sessions[0] = makeEncryptedSession('923001111111', 'primary', sharedKey, 5000); // newer in OLD
    const syncRes = await runSessionMigration({ env, mode: 'sync', delayMs: 0 });
    assert.equal(syncRes.ok, true);
    assert.equal(syncRes.uploaded, 1);
    assert.equal(newState.sessions.find((s) => s.phone === '923002222222')?.updated_at, 9999);
    assert.equal(newState.sessions.find((s) => s.phone === '923001111111')?.updated_at, 5000);
  } finally {
    oldSrv.server.close();
    newSrv.server.close();
  }
});

test('migration script flags OLD-only encryption key parity failure and supports opt-in --re-encrypt-for-new plus corrupt row reporting', async () => {
  const oldKey = 'sb_secret_OLD_ONLY_SECRET';
  const newKey = 'sb_secret_NEW_ONLY_SECRET';
  const oldState: MockDbState = {
    hasSessionsTable: true,
    hasVaultTable: false,
    hasClusterTable: false,
    sessions: [
      makeEncryptedSession('923004444444', 'primary', oldKey, 1000),
      {
        scope: 'primary',
        node_scope: 'primary',
        phone: '923005555555',
        role: 'secondary',
        user_jid: '923005555555@s.whatsapp.net',
        payload_enc: 'not-valid-json',
        updated_at: 1000,
      },
    ],
    vaultRows: [],
    postCalls: 0,
  };
  const newState: MockDbState = {
    hasSessionsTable: true,
    hasVaultTable: false,
    hasClusterTable: false,
    sessions: [],
    vaultRows: [],
    postCalls: 0,
  };
  const oldSrv = await startMockSupabaseServer(oldState, oldKey);
  const newSrv = await startMockSupabaseServer(newState, newKey);
  const env = {
    OLD_SUPABASE_URL: oldSrv.baseUrl,
    OLD_SUPABASE_SERVICE_ROLE_KEY: oldKey,
    NEW_SUPABASE_URL: newSrv.baseUrl,
    NEW_SUPABASE_SERVICE_ROLE_KEY: newKey,
  };

  try {
    // Without --re-encrypt-for-new: refuses to copy incompatible key row and reports exact failure reasons
    const blocked: any = await runSessionMigration({ env, mode: 'initial', delayMs: 0 });
    assert.equal(blocked.ok, false);
    assert.equal(blocked.uploaded, 0);
    assert.equal(blocked.keyWarnings.length, 1);
    assert.equal(blocked.keyWarnings[0].action, 'blocked_incompatible_key');
    assert.equal(blocked.failedRows.length, 2);
    assert.equal(blocked.failedRows.some((r: any) => r.reason === 'invalid_json_envelope'), true);

    // With --re-encrypt-for-new: re-encrypts the valid row for NEW and verifies decryption with NEW's key
    const reenc = await runSessionMigration({
      env,
      mode: 'initial',
      reEncryptForNew: true,
      delayMs: 0,
    });
    assert.equal(reenc.reEncryptedCount, 1);
    assert.equal(reenc.uploaded, 1);
    assert.equal(reenc.failedRows.length, 1);
    assert.equal(newState.sessions.length, 1);
    const newCandidates = buildLabeledEncryptionCandidates(env, {
      serviceRoleKey: newKey,
      serviceKeyLabel: 'NEW_SUPABASE_SERVICE_ROLE_KEY',
    });
    assert.equal(newCandidates[0].label, 'NEW_SUPABASE_SERVICE_ROLE_KEY');
    assert.notEqual(newState.sessions[0].payload_enc, oldState.sessions[0].payload_enc);
  } finally {
    oldSrv.server.close();
    newSrv.server.close();
  }
});

test('supabaseVault.testConnection() reports connected=true for a sessions-only NEW Supabase project', async () => {
  const newState: MockDbState = {
    hasSessionsTable: true,
    hasVaultTable: false,
    hasClusterTable: false,
    sessions: [],
    vaultRows: [],
    postCalls: 0,
  };
  const srv = await startMockSupabaseServer(newState, 'sb_secret_NEW_SESSIONS_ONLY');
  try {
    await supabaseVault.resetForReconfiguration();
    const probe = await supabaseVault.testConnection(
      {
        SUPABASE_URL: srv.baseUrl,
        SUPABASE_SERVICE_ROLE_KEY: 'sb_secret_NEW_SESSIONS_ONLY',
        SUPABASE_BACKUP_SCOPE: 'primary',
      } as NodeJS.ProcessEnv,
      { force: true }
    );
    assert.equal(probe.connected, true);
    assert.equal(probe.tablesReady, true);
    assert.equal(probe.needsSqlSetup, false);
    assert.equal(probe.incrementalStoreActive, true);
  } finally {
    srv.server.close();
  }
});
