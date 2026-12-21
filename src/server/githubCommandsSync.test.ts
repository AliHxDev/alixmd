import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import {
  buildCommandJsFileContent,
  buildGitHubCommandRelPath,
  computeGitBlobSha,
  deleteCommandFromGitHubAndDisk,
  hydrateCommandsFromGitHubRepo,
  isCustomSaveableCommand,
  isGitHubCommandsSyncActive,
  maskGitHubToken,
  parseCommandHeaderMetadata,
  resolveGitHubCommandsConfig,
  sanitizeCommandFileName,
  sanitizeCommandFolderCategory,
  syncAllCustomCommandsToGitHub,
  syncCommandToGitHubAndDisk,
  verifyGeneratedCommandModuleSyntax,
} from './githubCommandsSync.ts';
import { clearGitHubRepoVaultCaches } from './githubRepoVault.ts';

test('sanitizeCommandFolderCategory and sanitizeCommandFileName build safe commands/<category>/<file>.js paths without traversal', () => {
  assert.equal(sanitizeCommandFolderCategory('AI'), 'ai');
  assert.equal(sanitizeCommandFolderCategory('Downloader'), 'download');
  assert.equal(sanitizeCommandFolderCategory('Utilities'), 'utility');
  assert.equal(sanitizeCommandFolderCategory('../../etc/passwd'), 'etc-passwd');
  assert.equal(sanitizeCommandFolderCategory(''), 'general');

  assert.equal(sanitizeCommandFileName('../../evil.js', 'ping'), 'evil.js');
  assert.equal(sanitizeCommandFileName('myTool', 'mytool'), 'mytool.js');
  assert.equal(sanitizeCommandFileName('', 'Custom.Cmd'), 'custom-cmd.js');

  assert.equal(
    buildGitHubCommandRelPath({ name: 'gptpro', category: 'AI', file_name: '../gptpro.js' }),
    'commands/ai/gptpro.js'
  );
});

test('isCustomSaveableCommand skips untouched built-in catalog stubs and accepts custom templates & JS plugins', () => {
  assert.equal(
    isCustomSaveableCommand({
      name: 'ping',
      is_js: 0,
      response: '╭━━〔 PING 〕━━┈⊷\n│ Speed\n╰━━━━━━━━━━━━━━┈⊷',
    }),
    false
  );
  assert.equal(
    isCustomSaveableCommand({
      name: 'myreply',
      is_js: 0,
      response: 'Hello {sender} from {botName}!',
    }),
    true
  );
  assert.equal(
    isCustomSaveableCommand({
      name: 'myjs',
      is_js: 1,
      source_code: 'module.exports = { name: "myjs", async execute() {} };',
    }),
    true
  );
});

test('buildCommandJsFileContent compiles cleanly and executes template replacements as a standard CJS plugin', async () => {
  const code = buildCommandJsFileContent({
    name: 'greet',
    description: 'Greet sender dynamically',
    category: 'General',
    aliases: 'hi,hello',
    response: 'Salam {sender} from {botName}! Args: {args}',
    is_js: 0,
  });

  const syntax = verifyGeneratedCommandModuleSyntax(code);
  assert.equal(syntax.valid, true, syntax.error);

  const mod = { exports: {} as any };
  vm.runInNewContext(code, { module: mod, exports: mod.exports });
  assert.equal(mod.exports.name, 'greet');
  assert.deepEqual(Array.from(mod.exports.aliases), ['hi', 'hello']);
  assert.equal(mod.exports.category, 'general');

  let replied = '';
  await mod.exports.execute(
    null,
    { key: { remoteJid: '123@s.whatsapp.net' }, pushName: 'Ali' },
    ['test', 'arg'],
    {
      pushName: 'Ali',
      botName: 'ALI-MD',
      reply: async (txt: string) => {
        replied = txt;
      },
    }
  );
  assert.equal(replied, 'Salam Ali from ALI-MD! Args: test arg');
});

test('resolveGitHubCommandsConfig applies repo & token priority and masks tokens cleanly', () => {
  const envPriority = resolveGitHubCommandsConfig(
    { github_commands_repo: 'adminuser/adminrepo', github_commands_token: 'ghp_admin_123456789' },
    {
      GITHUB_COMMANDS_REPO: 'envuser/bot-code',
      GITHUB_COMMANDS_BRANCH: 'master',
      GITHUB_BACKUP_REPO: 'envuser/vault-backup',
      GITHUB_TOKEN: 'ghp_shared_abcdef123',
    }
  );
  assert.equal(envPriority.configured, true);
  assert.equal(envPriority.fullName, 'envuser/bot-code');
  assert.equal(envPriority.branch, 'master');
  assert.equal(envPriority.source, 'env_commands');
  assert.equal(envPriority.tokenSource, 'admin_settings');
  assert.equal(envPriority.sameAsVaultRepo, false);

  const adminRepoOverBackup = resolveGitHubCommandsConfig(
    { github_commands_repo: 'https://github.com/aligillani/alixbot.git' },
    {
      GITHUB_BACKUP_REPO: 'aligillani/vault-backup',
      GITHUB_TOKEN: 'ghp_shared_abcdef123',
    }
  );
  assert.equal(adminRepoOverBackup.fullName, 'aligillani/alixbot');
  assert.equal(adminRepoOverBackup.source, 'admin_settings');
  assert.equal(adminRepoOverBackup.sameAsVaultRepo, false);

  const backupFallback = resolveGitHubCommandsConfig(
    {},
    { GITHUB_BACKUP_REPO: 'aligillani/vault-backup', GITHUB_TOKEN: 'ghp_shared_abcdef123' }
  );
  assert.equal(backupFallback.fullName, 'aligillani/vault-backup');
  assert.equal(backupFallback.source, 'env_backup_repo');
  assert.equal(backupFallback.sameAsVaultRepo, true);

  assert.equal(maskGitHubToken('ghp_1234567890abcdef'), 'ghp_••••cdef');
});

test('syncCommandToGitHubAndDisk, category move cleanup, deleteCommandFromGitHubAndDisk, and bulk sync push to GitHub commands/', async () => {
  clearGitHubRepoVaultCaches();
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'gh-cmd-sync-'));
  const remoteFiles = new Map<string, { content: string; sha: string }>();
  const requests: Array<{ method: string; url: string; body?: any }> = [];
  const originalFetch = globalThis.fetch;

  let seq = 1;
  globalThis.fetch = (async (input: any, init?: RequestInit) => {
    const url = String(input);
    const method = String(init?.method || 'GET').toUpperCase();
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    requests.push({ method, url, body });

    if (method === 'GET' && /\/repos\/owner1\/botrepo$/.test(url)) {
      return new Response(JSON.stringify({ private: false, default_branch: 'main' }), { status: 200 });
    }

    const contentsMatch = url.match(/\/repos\/owner1\/botrepo\/contents\/([^?]+)/);
    if (contentsMatch) {
      const decodedPath = decodeURIComponent(contentsMatch[1]);
      if (method === 'GET') {
        const hit = remoteFiles.get(decodedPath);
        if (!hit) return new Response('Not Found', { status: 404 });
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
        const decodedContent = Buffer.from(String(body.content || ''), 'base64').toString('utf8');
        const nextSha = `sha_${seq++}`;
        const commitSha = `commit_${seq++}`;
        remoteFiles.set(decodedPath, { content: decodedContent, sha: nextSha });
        return new Response(
          JSON.stringify({ content: { sha: nextSha }, commit: { sha: commitSha } }),
          { status: 200 }
        );
      }

      if (method === 'DELETE') {
        remoteFiles.delete(decodedPath);
        return new Response(JSON.stringify({ commit: { sha: `del_${seq++}` } }), { status: 200 });
      }
    }

    return new Response('Unhandled', { status: 404 });
  }) as any;

  try {
    const env: NodeJS.ProcessEnv = {
      GITHUB_COMMANDS_REPO: 'owner1/botrepo',
      GITHUB_TOKEN: 'ghp_test_token_999',
    };

    // 1. Create JS command -> pushes to GitHub commands/ai/myai.js & disk
    const createRes = await syncCommandToGitHubAndDisk(
      {
        name: 'myai',
        category: 'AI',
        file_name: 'myai.js',
        is_js: 1,
        source_code: 'module.exports = { name: "myai", category: "ai", async execute() {} };',
      },
      { action: 'create', env, rootDir: tempRoot }
    );
    assert.equal(createRes.synced, true);
    assert.equal(createRes.relPath, 'commands/ai/myai.js');
    assert.equal(createRes.localSaved, true);
    assert.ok(remoteFiles.has('commands/ai/myai.js'));
    assert.ok(fs.existsSync(path.join(tempRoot, 'commands/ai/myai.js')));

    // 2. Move category AI -> Utility on update -> puts new path & deletes old path
    const moveRes = await syncCommandToGitHubAndDisk(
      {
        name: 'myai',
        category: 'Utility',
        file_name: 'myai.js',
        is_js: 1,
        source_code: 'module.exports = { name: "myai", category: "utility", async execute() {} };',
      },
      {
        action: 'update',
        previousCmd: { name: 'myai', category: 'AI', file_name: 'myai.js' },
        env,
        rootDir: tempRoot,
      }
    );
    assert.equal(moveRes.synced, true);
    assert.equal(moveRes.relPath, 'commands/utility/myai.js');
    assert.equal(moveRes.previousDeleted, true);
    assert.equal(remoteFiles.has('commands/ai/myai.js'), false);
    assert.equal(remoteFiles.has('commands/utility/myai.js'), true);
    assert.equal(fs.existsSync(path.join(tempRoot, 'commands/ai/myai.js')), false);
    assert.equal(fs.existsSync(path.join(tempRoot, 'commands/utility/myai.js')), true);

    // 3. Bulk sync skips untouched stubs, skips already identical utility/myai.js, and pushes new custom template command
    const bulkRes = await syncAllCustomCommandsToGitHub(
      [
        {
          name: 'ping',
          category: 'General',
          is_js: 0,
          response: '╭━━〔 PING 〕━━┈⊷\n│ Speed\n╰━━━━━━━━━━━━━━┈⊷',
        },
        {
          name: 'myai',
          category: 'Utility',
          file_name: 'myai.js',
          is_js: 1,
          source_code: 'module.exports = { name: "myai", category: "utility", async execute() {} };',
        },
        {
          name: 'rules',
          category: 'Group',
          is_js: 0,
          response: 'Be respectful to everyone!',
        },
      ],
      { env, rootDir: tempRoot }
    );
    assert.equal(bulkRes.total, 2);
    assert.equal(bulkRes.skippedCount, 1);
    assert.equal(bulkRes.syncedCount, 1);
    assert.equal(bulkRes.failedCount, 0);
    assert.ok(remoteFiles.has('commands/group/rules.js'));

    // 4. Delete command removes from GitHub and local disk
    const delRes = await deleteCommandFromGitHubAndDisk(
      { name: 'myai', category: 'Utility', file_name: 'myai.js' },
      { env, rootDir: tempRoot }
    );
    assert.equal(delRes.synced, true);
    assert.equal(delRes.localDeleted, true);
    assert.equal(remoteFiles.has('commands/utility/myai.js'), false);
    assert.equal(fs.existsSync(path.join(tempRoot, 'commands/utility/myai.js')), false);
  } finally {
    globalThis.fetch = originalFetch;
    fs.rmSync(tempRoot, { recursive: true, force: true });
    clearGitHubRepoVaultCaches();
  }
});

test('syncCommandToGitHubAndDisk writes locally and reports skippedReason when GitHub is unconfigured or paused', async () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'gh-cmd-noconf-'));
  try {
    const unconfRes = await syncCommandToGitHubAndDisk(
      {
        name: 'localtest',
        category: 'General',
        is_js: 0,
        response: 'Local response text',
      },
      { env: {}, settings: {}, rootDir: tempRoot }
    );
    assert.equal(unconfRes.configured, false);
    assert.equal(unconfRes.synced, false);
    assert.equal(unconfRes.localSaved, true);
    assert.equal(unconfRes.error, null);
    assert.ok(unconfRes.skippedReason);
    assert.ok(fs.existsSync(path.join(tempRoot, 'commands/general/localtest.js')));

    const pausedRes = await syncCommandToGitHubAndDisk(
      {
        name: 'pausedcmd',
        category: 'General',
        is_js: 0,
        response: 'Paused text',
      },
      {
        env: { GITHUB_COMMANDS_REPO: 'o/r', GITHUB_TOKEN: 'ghp_123456' },
        settings: { github_commands_enabled: 'false' },
        rootDir: tempRoot,
      }
    );
    assert.equal(pausedRes.enabled, false);
    assert.equal(pausedRes.synced, false);
    assert.equal(pausedRes.action, 'skip');
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});

test('hydrateCommandsFromGitHubRepo supports env aliases, skips unchanged files via Git blob SHA, and downloads only missing/updated valid commands', async () => {
  clearGitHubRepoVaultCaches();
  assert.equal(
    isGitHubCommandsSyncActive({}, { GITHUB_LINK: 'https://github.com/myorg/mybot', GITHUB_SECRET_TOKEN: 'ghp_secret_123456' }),
    true
  );
  assert.equal(
    isGitHubCommandsSyncActive({ github_commands_enabled: 'false' }, { GITHUB_REPO: 'myorg/mybot', GITHUB_TOKEN: 'ghp_secret_123456' }),
    false
  );

  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'gh-cmd-hydrate-'));
  const unchangedCode = 'module.exports = {\n  name: "unchanged",\n  category: "general",\n  async execute() {}\n};\n';
  const updatedOldCode = 'module.exports = {\n  name: "updated",\n  category: "utility",\n  async execute() { return 1; }\n};\n';
  const updatedNewCode = 'module.exports = {\n  name: "updated",\n  aliases: ["upd"],\n  category: "utility",\n  description: "Updated plugin",\n  async execute() { return 2; }\n};\n';
  const missingNewCode = 'module.exports = {\n  name: "freshcmd",\n  aliases: ["fc", "fresh"],\n  category: "ai",\n  description: "Fresh command from GitHub",\n  async execute() { return "ok"; }\n};\n';

  fs.mkdirSync(path.join(tempRoot, 'commands', 'general'), { recursive: true });
  fs.mkdirSync(path.join(tempRoot, 'commands', 'utility'), { recursive: true });
  // Write CRLF locally to confirm LF/CRLF mismatch does NOT trigger a redundant download
  fs.writeFileSync(path.join(tempRoot, 'commands', 'general', 'unchanged.js'), unchangedCode.replace(/\n/g, '\r\n'), 'utf8');
  fs.writeFileSync(path.join(tempRoot, 'commands', 'utility', 'updated.js'), updatedOldCode, 'utf8');

  const meta = parseCommandHeaderMetadata(missingNewCode, 'commands/ai/freshcmd.js');
  assert.equal(meta.name, 'freshcmd');
  assert.equal(meta.aliases, 'fc,fresh');
  assert.equal(meta.category, 'ai');
  assert.equal(meta.description, 'Fresh command from GitHub');

  const remoteFiles = new Map<string, string>([
    ['commands/general/unchanged.js', unchangedCode],
    ['commands/utility/updated.js', updatedNewCode],
    ['commands/ai/freshcmd.js', missingNewCode],
    ['commands/general/broken.js', 'module.exports = { invalid syntax ((( '],
  ]);

  let treeCalls = 0;
  const fetchedPaths: string[] = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: any) => {
    const url = String(input);
    if (/\/repos\/myorg\/mybot$/.test(url)) {
      return new Response(JSON.stringify({ private: true, default_branch: 'main' }), { status: 200 });
    }
    if (/\/git\/trees\/main\?recursive=1/.test(url)) {
      treeCalls++;
      return new Response(
        JSON.stringify({
          truncated: false,
          tree: [
            ...Array.from(remoteFiles.entries()).map(([p, c]) => ({
              path: p,
              mode: '100644',
              type: 'blob',
              sha: computeGitBlobSha(c),
            })),
            // Must be ignored (outside commands/ or traversal)
            { path: 'src/server/index.js', mode: '100644', type: 'blob', sha: 'deadbeef' },
            { path: 'commands/../secret.js', mode: '100644', type: 'blob', sha: 'cafebabe' },
          ],
        }),
        { status: 200 }
      );
    }
    const m = url.match(/\/repos\/myorg\/mybot\/contents\/([^?]+)/);
    if (m) {
      const p = decodeURIComponent(m[1]);
      fetchedPaths.push(p);
      const c = remoteFiles.get(p);
      if (c === undefined) return new Response('Not found', { status: 404 });
      return new Response(
        JSON.stringify({
          sha: computeGitBlobSha(c),
          encoding: 'base64',
          content: Buffer.from(c, 'utf8').toString('base64'),
        }),
        { status: 200 }
      );
    }
    return new Response('Unhandled', { status: 404 });
  }) as any;

  try {
    const res = await hydrateCommandsFromGitHubRepo({
      env: {
        GITHUB_LINK: 'https://github.com/myorg/mybot',
        GITHUB_SECRET_TOKEN: 'ghp_secret_123456',
      },
      rootDir: tempRoot,
    });
    assert.equal(res.ok, true);
    assert.equal(treeCalls, 1);
    assert.equal(res.scannedRemote, 4);
    assert.equal(res.skippedCount, 1);
    assert.equal(res.localMatchedPaths.length, 1);
    assert.equal(res.hydratedCount, 2);
    assert.equal(res.failedCount, 1);
    assert.deepEqual(fetchedPaths.sort(), [
      'commands/ai/freshcmd.js',
      'commands/general/broken.js',
      'commands/utility/updated.js',
    ]);
    assert.equal(fs.existsSync(path.join(tempRoot, 'commands/ai/freshcmd.js')), true);
    assert.equal(fs.existsSync(path.join(tempRoot, 'commands/general/broken.js')), false);
    assert.equal(
      fs.readFileSync(path.join(tempRoot, 'commands/utility/updated.js'), 'utf8'),
      updatedNewCode
    );
  } finally {
    globalThis.fetch = originalFetch;
    fs.rmSync(tempRoot, { recursive: true, force: true });
    clearGitHubRepoVaultCaches();
  }
});

test('buildCommandJsFileContent embeds @ali-custom-meta header, avoids duplicate headers, and scanLocalCustomCommandFiles finds only tagged custom commands', async () => {
  const { scanLocalCustomCommandFiles } = await import('./githubCommandsSync.ts');
  const rawJs = `module.exports = {\n  name: 'orig',\n  async execute() { return { name: 'catbox.moe' }; }\n};`;
  const first = buildCommandJsFileContent({
    name: 'ping',
    category: 'utility',
    description: 'Custom ping override',
    aliases: 'p2,pong2',
    enabled: false,
    is_js: 1,
    source_code: rawJs,
    file_name: 'ping.js',
  });
  const second = buildCommandJsFileContent({
    name: 'ping',
    category: 'utility',
    description: 'Custom ping override v2',
    aliases: 'p2',
    enabled: true,
    is_js: 1,
    source_code: first,
    file_name: 'ping.js',
  });
  assert.equal((second.match(/@ali-custom-meta/g) || []).length, 1, 'Header must not duplicate on re-save');
  const meta = parseCommandHeaderMetadata(second, 'commands/utility/ping.js');
  assert.equal(meta.isCustomTagged, true);
  assert.equal(meta.name, 'ping');
  assert.equal(meta.category, 'utility');
  assert.equal(meta.aliases, 'p2');
  assert.equal(meta.enabled, true);

  // Nested { name: 'catbox.moe' } inside execute() body must NOT be parsed as command name
  const untagged = `module.exports = {\n  async execute() {\n    return { name: 'catbox.moe' };\n  }\n};`;
  const untaggedMeta = parseCommandHeaderMetadata(untagged, 'commands/ai/anime2real.js');
  assert.equal(untaggedMeta.isCustomTagged, false);
  assert.equal(untaggedMeta.name, 'anime2real');

  // Offline scan must return ONLY @ali-custom-meta tagged files
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ali-cmd-scan-'));
  try {
    fs.mkdirSync(path.join(tmpDir, 'commands', 'utility'), { recursive: true });
    fs.mkdirSync(path.join(tmpDir, 'commands', 'ai'), { recursive: true });
    fs.writeFileSync(path.join(tmpDir, 'commands', 'utility', 'ping.js'), second, 'utf8');
    fs.writeFileSync(path.join(tmpDir, 'commands', 'ai', 'anime2real.js'), untagged, 'utf8');
    const scanned = scanLocalCustomCommandFiles(tmpDir);
    assert.equal(scanned.length, 1);
    assert.equal(scanned[0].relPath, 'commands/utility/ping.js');
    assert.equal(scanned[0].isCustomTagged, true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

