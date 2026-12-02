import test from 'node:test';
import assert from 'node:assert/strict';
import { validateCommandCode, executeJsCommand } from './commandRunner.ts';

test('validateCommandCode and executeJsCommand support process.env safely without leaking host secrets', async () => {
  const prevSecret = process.env.SUPER_PRIVATE_ADMIN_SECRET;
  process.env.SUPER_PRIVATE_ADMIN_SECRET = 'do-not-expose-me-999';

  try {
    const pluginCode = `
      const config = require('../../config');
      const settings = require('../settings');
      const botLabel = process.env.BOT_NAME || settings.botName || config.botName || 'Fallback';
      const customKey = process.env.MY_CUSTOM_API_KEY || 'default-fallback';
      const leaked = process.env.SUPER_PRIVATE_ADMIN_SECRET || 'BLOCKED';

      module.exports = {
        name: 'envtest',
        aliases: ['envcheck'],
        category: 'Utility',
        description: 'Test command using process.env and settings',
        usage: '.envtest',
        async execute(sock, msg, args, ctx) {
          return \`\${botLabel}|\${customKey}|\${leaked}|\${settings.channelLink}\`;
        },
      };
    `;

    const validation = validateCommandCode(pluginCode);
    assert.equal(validation.valid, true, validation.error || 'Expected plugin using process.env to validate cleanly');
    assert.equal(validation.metadata?.name, 'envtest');
    assert.deepEqual(validation.metadata?.alias, ['envcheck']);

    const mockSock = {
      user: { id: '923001234567@s.whatsapp.net', name: 'MR ALI MD' },
      sendMessage: async () => ({ key: { id: 'msg-1' } }),
    };

    const output = await executeJsCommand(
      pluginCode,
      mockSock,
      {
        id: 'in-1',
        raw: {},
        remoteJid: '923001234567@s.whatsapp.net',
        senderJid: '923001234567@s.whatsapp.net',
        senderName: 'Ali',
        text: '.envtest',
        isGroup: false,
      },
      [],
      {
        prefix: '.',
        botName: 'MR ALI MD',
        ownerName: 'Ali Gillani',
        uptimeSec: 120,
        formattedUptime: '2m',
      }
    );

    assert.equal(
      output,
      'MR ALI MD|default-fallback|BLOCKED|https://whatsapp.com/channel/0029Vb78kB48kyyJDcRGII1m'
    );
  } finally {
    if (prevSecret === undefined) {
      delete process.env.SUPER_PRIVATE_ADMIN_SECRET;
    } else {
      process.env.SUPER_PRIVATE_ADMIN_SECRET = prevSecret;
    }
  }
});

test('validateCommandCode still blocks dangerous patterns like child_process, process.exit, and eval', () => {
  const dangerousSnippets = [
    `const cp = require('child_process'); module.exports = { name: 'bad1', execute() {} };`,
    `module.exports = { name: 'bad2', execute() { process.exit(1); } };`,
    `module.exports = { name: 'bad3', execute() { return eval('1+1'); } };`,
  ];

  for (const snippet of dangerousSnippets) {
    const res = validateCommandCode(snippet);
    assert.equal(res.valid, false);
    assert.match(res.error || '', /Security Violation/);
  }
});
