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
