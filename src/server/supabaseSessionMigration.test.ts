import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {
  executeSessionMigration,
  getSessionMigrationEnvStatus,
  resetSessionMigrationStateForTests,
  sanitizeMigrationMode,
} from './supabaseSessionMigration.ts';
import { encryptRowPayloadWithSecret } from '../../scripts/migrate-supabase-sessions.js';

function createSessionMockServer(initialRows: any[]) {
  const rows = new Map<string, any>();
  for (const r of initialRows) {
    rows.set(`${r.scope}::${r.node_scope}::${r.phone}`, { ...r });
  }
  const server = http.createServer((req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    if (url.pathname === '/rest/v1/alix_wa_sessions' && req.method === 'GET') {
      const list = Array.from(rows.values());
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(list));
      return;
    }
    if (url.pathname === '/rest/v1/alix_wa_sessions' && req.method === 'POST') {
      let body = '';
      req.on('data', (c) => {
        body += c;
      });
      req.on('end', () => {
        const parsed = JSON.parse(body || '[]');
        for (const r of parsed) {
          rows.set(`${r.scope}::${r.node_scope}::${r.phone}`, { ...r });
        }
        res.writeHead(201, { 'Content-Type': 'application/json' });
        res.end('[]');
      });
      return;
    }
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ code: 'PGRST205', message: 'Table not found' }));
  });
  return { server, rows };
}

test('getSessionMigrationEnvStatus reports missing vars and never leaks secret values', () => {
  const missing = getSessionMigrationEnvStatus({});
  assert.equal(missing.configured, false);
  assert.deepEqual(missing.missingVars, [
    'OLD_SUPABASE_URL',
    'OLD_SUPABASE_SERVICE_ROLE_KEY',
    'NEW_SUPABASE_URL',
    'NEW_SUPABASE_SERVICE_ROLE_KEY',
  ]);

  const secretA = 'sb_secret_SUPER_SECRET_OLD_999';
  const secretB = 'sb_secret_SUPER_SECRET_NEW_888';
  const pw = 'my-ultra-admin-password-123';
  const ready = getSessionMigrationEnvStatus({
    OLD_SUPABASE_URL: 'https://old-demo.supabase.co',
    OLD_SUPABASE_SERVICE_ROLE_KEY: secretA,
    NEW_SUPABASE_URL: 'https://new-demo.supabase.co',
    NEW_SUPABASE_SERVICE_ROLE_KEY: secretB,
    ADMIN_PASSWORD: pw,
  });
  assert.equal(ready.configured, true);
  assert.equal(ready.oldHost, 'old-demo.supabase.co');
  assert.equal(ready.newHost, 'new-demo.supabase.co');
  assert.equal(ready.hasSharedEncryptionSecret, true);
  assert.deepEqual(ready.encryptionKeySourceNames, ['ADMIN_PASSWORD']);

  const serialized = JSON.stringify(ready);
  assert.ok(!serialized.includes(secretA));
  assert.ok(!serialized.includes(secretB));
  assert.ok(!serialized.includes(pw));
});

test('getSessionMigrationEnvStatus blocks identical OLD and NEW project URLs', () => {
  const same = getSessionMigrationEnvStatus({
    OLD_SUPABASE_URL: 'https://same.supabase.co/',
    OLD_SUPABASE_SERVICE_ROLE_KEY: 'sb_secret_old',
    NEW_SUPABASE_URL: 'https://same.supabase.co',
    NEW_SUPABASE_SERVICE_ROLE_KEY: 'sb_secret_new',
  });
  assert.equal(same.configured, false);
  assert.equal(same.sameProjectError, true);
});

test('sanitizeMigrationMode allows only safe supported modes', () => {
  assert.equal(sanitizeMigrationMode('inspect'), 'inspect');
  assert.equal(sanitizeMigrationMode('INITIAL'), 'initial');
  assert.equal(sanitizeMigrationMode('sync'), 'sync');
  assert.equal(sanitizeMigrationMode('verify'), 'verify');
  assert.throws(() => sanitizeMigrationMode('drop-all'));
});

test('executeSessionMigration runs inspect -> initial -> verify against mock servers', async () => {
  resetSessionMigrationStateForTests();
  const sharedPw = 'shared-test-encryption-secret';
  const encrypted = encryptRowPayloadWithSecret(
    { files: { 'creds.json': JSON.stringify({ me: { id: '923001234567@s.whatsapp.net' } }) } },
    sharedPw
  );

  const oldMock = createSessionMockServer([
    {
      scope: 'primary',
      node_scope: 'primary',
      phone: '923001234567',
      role: 'primary',
      user_jid: '923001234567@s.whatsapp.net',
      payload_enc: encrypted,
      updated_at: 1700000000000,
    },
  ]);
  const newMock = createSessionMockServer([]);

  await new Promise<void>((r) => oldMock.server.listen(0, '127.0.0.1', r));
  await new Promise<void>((r) => newMock.server.listen(0, '127.0.0.1', r));
  const oldPort = (oldMock.server.address() as any).port;
  const newPort = (newMock.server.address() as any).port;

  const env: NodeJS.ProcessEnv = {
    OLD_SUPABASE_URL: `http://127.0.0.1:${oldPort}`,
    OLD_SUPABASE_SERVICE_ROLE_KEY: 'sb_secret_mock_old_1',
    NEW_SUPABASE_URL: `http://127.0.0.1:${newPort}`,
    NEW_SUPABASE_SERVICE_ROLE_KEY: 'sb_secret_mock_new_2',
    ADMIN_PASSWORD: sharedPw,
  };

  try {
    const inspect = await executeSessionMigration({ mode: 'inspect', env });
    assert.equal(inspect.ok, true);
    assert.equal(inspect.sourceCount, 1);
    assert.equal(inspect.destCountBefore, 0);

    const migrate = await executeSessionMigration({
      mode: 'initial',
      dryRun: false,
      batchSize: 10,
      delayMs: 0,
      env,
    });
    assert.equal(migrate.ok, true);
    assert.equal(migrate.uploaded, 1);
    assert.equal(migrate.destCountAfter, 1);

    const verify = await executeSessionMigration({ mode: 'verify', env });
    assert.equal(verify.ok, true);
    assert.equal(verify.destCountAfter, 1);
  } finally {
    await new Promise((r) => oldMock.server.close(r));
    await new Promise((r) => newMock.server.close(r));
    resetSessionMigrationStateForTests();
  }
});
