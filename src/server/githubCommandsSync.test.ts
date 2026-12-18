import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import {
  buildCommandJsFileContent,
  buildGitHubCommandRelPath,
  deleteCommandFromGitHubAndDisk,
  isCustomSaveableCommand,
  maskGitHubToken,
  parseGitHubCommandModuleToSnapshotEntry,
  pullCustomCommandsFromGitHub,
  resolveGitHubCommandsConfig,
  sanitizeCommandFileName,
  sanitizeCommandFolderCategory,
  selectGitHubCommandPullCandidates,
  syncAllCustomCommandsToGitHub,
  syncCommandToGitHubAndDisk,
  verifyGeneratedCommandModuleSyntax,
} from './githubCommandsSync.ts';
import { clearGitHubRepoVaultCaches, computeGitBlobSha1 } from './githubRepoVault.ts';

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

test('selectGitHubCommandPullCandidates & parseGitHubCommandModuleToSnapshotEntry skip unchanged built-ins, respect tombstones, and extract new commands', () => {
  const builtinSha = 'a'.repeat(40);
  const newRemoteSha = 'b'.repeat(40);
  const diskOnlySha = 'c'.repeat(40);

  const candidates = selectGitHubCommandPullCandidates({
    treeFiles: [
      { path: 'commands/general/ping.js', sha: builtinSha, size: 120 },
      { path: 'commands/ai/newai.js', sha: newRemoteSha, size: 300 },
      { path: 'commands/utility/diskcustom.js', sha: diskOnlySha, size: 220 },
      { path: 'commands/utility/_helper.js', sha: 'd'.repeat(40), size: 90 },
    ],
    builtInPathsLower: new Set(['commands/general/ping.js']),
    getLocalBlobSha: (rel) => {
      if (rel === 'commands/general/ping.js') return builtinSha;
      if (rel === 'commands/utility/diskcustom.js') return diskOnlySha;
      return null;
    },
    existingCommands: [],
  });

  assert.equal(candidates.length, 2);
  assert.deepEqual(
    candidates.map((c) => [c.relPath, c.source]),
    [
      ['commands/ai/newai.js', 'remote'],
      ['commands/utility/diskcustom.js', 'disk'],
    ]
  );

  // Respects deleted tombstones
  const tombstoneRes = parseGitHubCommandModuleToSnapshotEntry({
    relPath: 'commands/ai/deletedcmd.js',
    rawCode: 'module.exports = { name: "deletedcmd", category: "ai", async execute() {} };',
    source: 'remote',
    deletedCustomNames: new Set(['deletedcmd']),
  });
  assert.equal(tombstoneRes.ok, false);
  if (!tombstoneRes.ok) assert.equal(tombstoneRes.skipped, true);

  // Valid custom module normalizes category & metadata cleanly
  const okRes = parseGitHubCommandModuleToSnapshotEntry({
    relPath: 'commands/ai/newai.js',
    rawCode:
      'module.exports = { name: "newai", aliases: ["na"], category: "ai", description: "New AI tool", async execute() {} };',
    source: 'remote',
    now: 123456,
  });
  assert.equal(okRes.ok, true);
  if (okRes.ok) {
    assert.equal(okRes.entry.name, 'newai');
    assert.equal(okRes.entry.category, 'AI');
    assert.equal(okRes.entry.aliases, 'na');
    assert.equal(okRes.entry.is_js, 1);
    assert.equal(okRes.entry.created_at, 123456);
  }
});

test('pullCustomCommandsFromGitHub restores missing custom commands across restart while skipping untouched built-ins and tombstones', async () => {
  clearGitHubRepoVaultCaches();
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'gh-cmd-pull-'));
  const originalFetch = globalThis.fetch;

  const builtInContent = 'module.exports = { name: "ping", category: "general", async execute() {} };\n';
  fs.mkdirSync(path.join(tempRoot, 'commands', 'general'), { recursive: true });
  fs.writeFileSync(path.join(tempRoot, 'commands', 'general', 'ping.js'), builtInContent, 'utf8');
  fs.mkdirSync(path.join(tempRoot, 'src', 'bot-runtime'), { recursive: true });
  fs.writeFileSync(
    path.join(tempRoot, 'src', 'bot-runtime', 'commandIndex.json'),
    JSON.stringify({ files: ['commands/general/ping.js'] }),
    'utf8'
  );

  const builtInSha = computeGitBlobSha1(builtInContent);
  const restoredCode =
    'module.exports = { name: "customhello", aliases: ["ch"], category: "utility", description: "Custom Hello", async execute(sock, msg, args, extra) { return extra.reply("hi"); } };\n';
  const deletedCode =
    'module.exports = { name: "removedcmd", category: "general", async execute() {} };\n';

  const blobs = new Map<string, string>([
    ['sha_restored', restoredCode],
    ['sha_deleted', deletedCode],
  ]);

  globalThis.fetch = (async (input: any) => {
    const url = String(input);
    if (/\/repos\/owner2\/coderepo$/.test(url)) {
      return new Response(JSON.stringify({ default_branch: 'main' }), { status: 200 });
    }
    if (/\/repos\/owner2\/coderepo\/git\/trees\/main\?recursive=1$/.test(url)) {
      return new Response(
        JSON.stringify({
          truncated: false,
          tree: [
            { path: 'commands/general/ping.js', type: 'blob', sha: builtInSha, size: builtInContent.length },
            { path: 'commands/utility/customhello.js', type: 'blob', sha: 'sha_restored', size: restoredCode.length },
            { path: 'commands/general/removedcmd.js', type: 'blob', sha: 'sha_deleted', size: deletedCode.length },
          ],
        }),
        { status: 200 }
      );
    }
    const blobMatch = url.match(/\/git\/blobs\/([^/?]+)/);
    if (blobMatch) {
      const content = blobs.get(blobMatch[1]);
      if (!content) return new Response('Not Found', { status: 404 });
      return new Response(
        JSON.stringify({
          encoding: 'base64',
          content: Buffer.from(content, 'utf8').toString('base64'),
        }),
        { status: 200 }
      );
    }
    return new Response('Not Found', { status: 404 });
  }) as any;

  try {
    const pullRes = await pullCustomCommandsFromGitHub({
      env: { GITHUB_COMMANDS_REPO: 'owner2/coderepo', GITHUB_TOKEN: 'ghp_pull_test_123' },
      rootDir: tempRoot,
      existingCommands: [],
      deletedCustomNames: ['removedcmd'],
      deletedBuiltInNames: [],
      writeLocalDisk: true,
    });

    assert.equal(pullRes.synced, true);
    assert.equal(pullRes.inspectedCount, 3);
    assert.equal(pullRes.pulledCommands.length, 1);
    assert.equal(pullRes.pulledCommands[0].name, 'customhello');
    assert.equal(pullRes.pulledCommands[0].category, 'Utility');
    assert.equal(pullRes.writtenDiskCount, 1);
    assert.ok(fs.existsSync(path.join(tempRoot, 'commands', 'utility', 'customhello.js')));
    assert.equal(fs.existsSync(path.join(tempRoot, 'commands', 'general', 'removedcmd.js')), false);
  } finally {
    globalThis.fetch = originalFetch;
    fs.rmSync(tempRoot, { recursive: true, force: true });
    clearGitHubRepoVaultCaches();
  }
});

