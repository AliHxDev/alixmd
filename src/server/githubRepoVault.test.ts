import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_GITHUB_BACKUP_PATH,
  parseGitHubRepoSpec,
  sanitizeGitHubVaultPath,
  sanitizeGitHubBranch,
  buildGitHubVaultFilePaths,
  githubRepoGetFile,
  githubRepoPutFile,
  testGitHubRepoVaultConnection,
  clearGitHubRepoVaultCaches,
} from './githubRepoVault.ts';

test('parseGitHubRepoSpec parses owner/repo, HTTPS, SSH, bare repo and rejects SSRF/traversal', () => {
  assert.deepEqual(parseGitHubRepoSpec('alixbot/vault-backup'), {
    owner: 'alixbot',
    repo: 'vault-backup',
    needsOwnerLookup: false,
  });
  assert.deepEqual(parseGitHubRepoSpec('https://github.com/alixbot/vault-backup.git'), {
    owner: 'alixbot',
    repo: 'vault-backup',
    needsOwnerLookup: false,
  });
  assert.deepEqual(parseGitHubRepoSpec('git@github.com:alixbot/vault-backup.git'), {
    owner: 'alixbot',
    repo: 'vault-backup',
    needsOwnerLookup: false,
  });
  assert.deepEqual(parseGitHubRepoSpec('alixbot-vault-backup'), {
    owner: '',
    repo: 'alixbot-vault-backup',
    needsOwnerLookup: true,
  });

  // Security rejections: non-github hosts, path traversal, invalid characters
  assert.equal(parseGitHubRepoSpec('https://evil.example.com/owner/repo'), null);
  assert.equal(parseGitHubRepoSpec('../etc/passwd'), null);
  assert.equal(parseGitHubRepoSpec('owner/../../secret'), null);
  assert.equal(parseGitHubRepoSpec('http://127.0.0.1/a/b'), null);
  assert.equal(parseGitHubRepoSpec(''), null);
});

test('sanitizeGitHubVaultPath and sanitizeGitHubBranch reject traversal and unsafe chars', () => {
  assert.equal(sanitizeGitHubVaultPath('vault/prod'), 'vault/prod');
  assert.equal(sanitizeGitHubVaultPath('/vault/sub/'), 'vault/sub');
  assert.equal(sanitizeGitHubVaultPath('../escape'), DEFAULT_GITHUB_BACKUP_PATH);
  assert.equal(sanitizeGitHubVaultPath('vault/../../etc'), DEFAULT_GITHUB_BACKUP_PATH);
  assert.equal(sanitizeGitHubVaultPath(''), DEFAULT_GITHUB_BACKUP_PATH);

  assert.equal(sanitizeGitHubBranch('main'), 'main');
  assert.equal(sanitizeGitHubBranch('backups/prod-1'), 'backups/prod-1');
  assert.equal(sanitizeGitHubBranch('main..evil'), 'main');
  assert.equal(sanitizeGitHubBranch('bad branch name'), 'main');
});

test('buildGitHubVaultFilePaths generates safe scoped file names', () => {
  const p = buildGitHubVaultFilePaths('alix-vault', 'primary');
  assert.equal(p.vaultPath, 'alix-vault/vault-primary.enc.json');
  assert.equal(p.settingsPath, 'alix-vault/settings-primary.enc.json');
  assert.equal(p.lastKnownGoodPath, 'alix-vault/last-known-good-primary.enc.json');
  assert.equal(p.manifestPath, 'alix-vault/manifest-primary.json');
});

test('githubRepoGetFile reads inline base64 and falls back to Git Blobs API for >1MB files', async () => {
  clearGitHubRepoVaultCaches();
  const mockEnv: NodeJS.ProcessEnv = {
    GITHUB_TOKEN: 'ghp_test_token_123456',
    GITHUB_BACKUP_REPO: 'owner1/bot-vault',
  };

  const originalFetch = globalThis.fetch;
  try {
    // 1. Inline base64 content
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          sha: 'abc123',
          content: Buffer.from('{"hello":"vault"}', 'utf-8').toString('base64'),
          encoding: 'base64',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )) as any;

    const inlineRes = await githubRepoGetFile('alix-vault/vault-primary.enc.json', mockEnv);
    assert.equal(inlineRes.exists, true);
    assert.equal(inlineRes.sha, 'abc123');
    assert.equal(inlineRes.content, '{"hello":"vault"}');

    // 2. Large file (>1MB): contents API omits content & returns sha -> fetch /git/blobs/{sha}
    const calls: string[] = [];
    globalThis.fetch = (async (input: any) => {
      const url = String(input);
      calls.push(url);
      if (url.includes('/contents/')) {
        return new Response(
          JSON.stringify({
            sha: 'large_blob_sha_999',
            size: 1_500_000,
            content: '',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/git/blobs/large_blob_sha_999')) {
        return new Response(
          JSON.stringify({
            sha: 'large_blob_sha_999',
            content: Buffer.from('{"large":true}', 'utf-8').toString('base64'),
            encoding: 'base64',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('Not Found', { status: 404 });
    }) as any;

    const largeRes = await githubRepoGetFile('alix-vault/vault-primary.enc.json', mockEnv);
    assert.equal(largeRes.exists, true);
    assert.equal(largeRes.sha, 'large_blob_sha_999');
    assert.equal(largeRes.content, '{"large":true}');
    assert.ok(calls.some((u) => u.includes('/git/blobs/large_blob_sha_999')));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('githubRepoPutFile auto-creates missing private repo and retries HTTP 409 conflict with merge callback', async () => {
  clearGitHubRepoVaultCaches();
  const mockEnv: NodeJS.ProcessEnv = {
    GITHUB_TOKEN: 'ghp_test_token_987654',
    GITHUB_BACKUP_REPO: 'owner1/auto-vault-repo',
    GITHUB_AUTO_CREATE_REPO: 'true',
  };

  const originalFetch = globalThis.fetch;
  let repoCreatedPrivate: boolean | null = null;
  let putAttempts = 0;
  let finalPutContent = '';

  try {
    globalThis.fetch = (async (input: any, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method || 'GET').toUpperCase();

      // Repo check -> 404 initially, then created via POST /user/repos
      if (url === 'https://api.github.com/repos/owner1/auto-vault-repo' && method === 'GET') {
        if (repoCreatedPrivate === null) {
          return new Response(JSON.stringify({ message: 'Not Found' }), { status: 404 });
        }
        return new Response(JSON.stringify({ private: true, default_branch: 'main' }), { status: 200 });
      }
      if (url === 'https://api.github.com/user/repos' && method === 'POST') {
        const body = JSON.parse(String(init?.body || '{}'));
        repoCreatedPrivate = body.private === true;
        return new Response(JSON.stringify({ full_name: 'owner1/auto-vault-repo', private: true }), {
          status: 201,
        });
      }
      if (url.includes('/contents/alix-vault/vault-primary.enc.json') && method === 'GET') {
        if (putAttempts === 0) {
          return new Response(JSON.stringify({ message: 'Not Found' }), { status: 404 });
        }
        return new Response(
          JSON.stringify({
            sha: 'remote_sha_v2',
            content: Buffer.from('REMOTE_DATA', 'utf-8').toString('base64'),
            encoding: 'base64',
          }),
          { status: 200 }
        );
      }
      if (url.includes('/contents/alix-vault/vault-primary.enc.json') && method === 'PUT') {
        putAttempts++;
        const body = JSON.parse(String(init?.body || '{}'));
        finalPutContent = Buffer.from(body.content, 'base64').toString('utf-8');
        if (putAttempts === 1) {
          return new Response(JSON.stringify({ message: 'Conflict' }), { status: 409 });
        }
        return new Response(
          JSON.stringify({
            content: { sha: 'new_sha_v3' },
            commit: { sha: 'commit_sha_777' },
          }),
          { status: 200 }
        );
      }
      return new Response('Unexpected URL: ' + url, { status: 500 });
    }) as any;

    const putRes = await githubRepoPutFile(
      'alix-vault/vault-primary.enc.json',
      'LOCAL_DATA',
      'vault(primary): test commit',
      {
        env: mockEnv,
        onConflictMerge: (remoteRaw) => `${remoteRaw}+LOCAL_DATA`,
      }
    );

    assert.equal(repoCreatedPrivate, true, 'auto-created backup repo MUST be private');
    assert.equal(putRes.ok, true);
    assert.equal(putRes.commitSha, 'commit_sha_777');
    assert.equal(putAttempts, 2, 'must retry after HTTP 409 SHA conflict');
    assert.equal(finalPutContent, 'REMOTE_DATA+LOCAL_DATA');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('testGitHubRepoVaultConnection reports clear diagnostic status', async () => {
  clearGitHubRepoVaultCaches();
  const unconfigured = await testGitHubRepoVaultConnection({});
  assert.equal(unconfigured.configured, false);
  assert.equal(unconfigured.connected, false);

  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = (async (input: any) => {
      const url = String(input);
      if (url === 'https://api.github.com/repos/owner1/bot-vault') {
        return new Response(
          JSON.stringify({
            private: true,
            default_branch: 'main',
          }),
          { status: 200 }
        );
      }
      if (url.includes('/contents/alix-vault/manifest-primary.json')) {
        return new Response(
          JSON.stringify({
            sha: 'man_sha',
            content: Buffer.from(
              JSON.stringify({
                v: 1,
                updatedAt: 1700000000000,
                updatedAtIso: new Date(1700000000000).toISOString(),
                nodeScope: 'primary',
                encryption: 'aes-256-gcm+gzip',
                sessionCount: 5,
                workerServerCount: 2,
                workerSessionCount: 4,
                commandCount: 12,
                tenantCount: 6,
                autoJoinCount: 3,
              }),
              'utf-8'
            ).toString('base64'),
            encoding: 'base64',
          }),
          { status: 200 }
        );
      }
      return new Response('Not Found', { status: 404 });
    }) as any;

    const health = await testGitHubRepoVaultConnection({
      GITHUB_TOKEN: 'ghp_live_token_abc',
      GITHUB_BACKUP_REPO: 'owner1/bot-vault',
    });
    assert.equal(health.configured, true);
    assert.equal(health.connected, true);
    assert.equal(health.repo, 'owner1/bot-vault');
    assert.equal(health.repoExists, true);
    assert.equal(health.isPrivate, true);
    assert.equal(health.manifest?.sessionCount, 5);
    assert.equal(health.manifest?.tenantCount, 6);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('master default_branch repo recovers cleanly after cold-boot cache wipe without GITHUB_BACKUP_BRANCH', async () => {
  clearGitHubRepoVaultCaches();
  const originalFetch = globalThis.fetch;
  let storedContent = '';
  let storedBranch = '';

  try {
    globalThis.fetch = (async (input: any, init?: any) => {
      const url = String(input);
      const method = String(init?.method || 'GET').toUpperCase();
      if (url === 'https://api.github.com/repos/legacyowner/old-repo' && method === 'GET') {
        return new Response(JSON.stringify({ private: true, default_branch: 'master' }), { status: 200 });
      }
      if (url.includes('/contents/alix-vault/vault-primary.enc.json') && method === 'PUT') {
        const body = JSON.parse(String(init?.body || '{}'));
        storedBranch = body.branch;
        storedContent = Buffer.from(body.content, 'base64').toString('utf8');
        return new Response(
          JSON.stringify({ content: { sha: 'sha_master_1' }, commit: { sha: 'commit_master_1' } }),
          { status: 200 }
        );
      }
      if (url.includes('/contents/alix-vault/vault-primary.enc.json') && method === 'GET') {
        // Simulate GitHub returning 404 if caller wrongly passed ?ref=main on a master-only repo
        if (url.includes('ref=main')) {
          return new Response('Not Found', { status: 404 });
        }
        if (!storedContent) {
          return new Response('Not Found', { status: 404 });
        }
        return new Response(
          JSON.stringify({
            sha: 'sha_master_1',
            content: Buffer.from(storedContent, 'utf8').toString('base64'),
            encoding: 'base64',
          }),
          { status: 200 }
        );
      }
      return new Response('Not Found', { status: 404 });
    }) as any;

    const env = {
      GITHUB_TOKEN: 'ghp_master_test_123',
      GITHUB_BACKUP_REPO: 'legacyowner/old-repo',
    };

    const putRes = await githubRepoPutFile('alix-vault/vault-primary.enc.json', '{"ok":true}', 'save', { env });
    assert.equal(putRes.ok, true);
    assert.equal(storedBranch, 'master');

    // Simulate 24h Heroku dyno cold restart wiping all in-memory caches
    clearGitHubRepoVaultCaches();

    const getRes = await githubRepoGetFile('alix-vault/vault-primary.enc.json', env);
    assert.equal(getRes.exists, true);
    assert.equal(getRes.content, '{"ok":true}');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('concurrent githubRepoPutFile calls to the same repo are strictly serialized to prevent HTTP 409 collisions', async () => {
  clearGitHubRepoVaultCaches();
  const originalFetch = globalThis.fetch;
  let activePutCount = 0;
  let maxConcurrentPuts = 0;

  try {
    globalThis.fetch = (async (input: any, init?: any) => {
      const url = String(input);
      const method = String(init?.method || 'GET').toUpperCase();
      if (url === 'https://api.github.com/repos/owner1/serial-vault' && method === 'GET') {
        return new Response(JSON.stringify({ private: true, default_branch: 'main' }), { status: 200 });
      }
      if (url.includes('/contents/') && method === 'GET') {
        return new Response('Not Found', { status: 404 });
      }
      if (url.includes('/contents/') && method === 'PUT') {
        activePutCount++;
        maxConcurrentPuts = Math.max(maxConcurrentPuts, activePutCount);
        await new Promise((r) => setTimeout(r, 25));
        activePutCount--;
        return new Response(
          JSON.stringify({ content: { sha: 'sha_ok' }, commit: { sha: 'commit_ok' } }),
          { status: 200 }
        );
      }
      return new Response('Not Found', { status: 404 });
    }) as any;

    const env = {
      GITHUB_TOKEN: 'ghp_serial_test_123',
      GITHUB_BACKUP_REPO: 'owner1/serial-vault',
    };

    const [r1, r2] = await Promise.all([
      githubRepoPutFile('alix-vault/vault-primary.enc.json', '{"v":1}', 'vault', { env }),
      githubRepoPutFile('alix-vault/settings-primary.enc.json', '{"s":1}', 'settings', { env }),
    ]);
    assert.equal(r1.ok, true);
    assert.equal(r2.ok, true);
    assert.equal(maxConcurrentPuts, 1, 'PUT commits to the same repo must never overlap');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('githubRepoPutFile flags HTTP 403 Repository is above its size quota without misleading token permission hint', async () => {
  clearGitHubRepoVaultCaches();
  const { isGitHubRepoQuotaError } = await import('./githubRepoVault.ts');

  assert.equal(
    isGitHubRepoQuotaError(403, '{"message":"Repository is above its size quota."}'),
    true
  );
  assert.equal(
    isGitHubRepoQuotaError(403, '{"message":"Resource not accessible by integration"}'),
    false
  );

  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = (async (input: any, init?: any) => {
      const url = String(input);
      const method = String(init?.method || 'GET').toUpperCase();
      if (url === 'https://api.github.com/repos/owner1/full-repo' && method === 'GET') {
        return new Response(JSON.stringify({ private: true, default_branch: 'main' }), { status: 200 });
      }
      if (url.includes('/contents/') && method === 'GET') {
        return new Response(JSON.stringify({ sha: 'existing_sha', content: '' }), { status: 200 });
      }
      if (url.includes('/contents/') && method === 'PUT') {
        return new Response(
          JSON.stringify({
            message: 'Repository is above its size quota.',
            documentation_url: 'https://docs.github.com/rest',
          }),
          { status: 403 }
        );
      }
      return new Response('Not Found', { status: 404 });
    }) as any;

    const res = await githubRepoPutFile('alix-vault/vault-primary.enc.json', '{"v":1}', 'sync', {
      env: {
        GITHUB_TOKEN: 'ghp_quota_test_123',
        GITHUB_BACKUP_REPO: 'owner1/full-repo',
      },
    });
    assert.equal(res.ok, false);
    assert.equal(res.quotaExceeded, true);
    assert.equal(String(res.error || '').includes('size quota'), true);
    assert.equal(String(res.error || '').includes('Check GITHUB_TOKEN permissions'), false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});


