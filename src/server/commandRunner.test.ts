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

test('executeJsCommand supports context.sendButtons for Copy Box (cta_copy), Quick Reply (quick_reply), and URL (cta_url) buttons', async () => {
  const btnPluginCode = `
    module.exports = {
      name: 'btntest',
      category: 'Utility',
      description: 'Test buttons and copy box',
      usage: '.btntest',
      async execute(sock, msg, args, context) {
        const code = args[0] || 'ABC123XYZ';
        await context.sendButtons({
          title: '✦ CODE GENERATED ✦',
          text: 'Aapka code ready hai: ' + code,
          footer: 'Tap button below',
          buttons: [
            { type: 'copy', displayText: '📋 Copy Code', copyCode: code },
            { type: 'reply', displayText: '🔍 Check Status', id: '.check ' + code },
            { type: 'url', displayText: '🟢 WA Channel', url: 'https://whatsapp.com/channel/0029Vb78kB48kyyJDcRGII1m' }
          ]
        });
      }
    };
  `;

  const validation = validateCommandCode(btnPluginCode);
  assert.equal(validation.valid, true, validation.error);

  const relayed: any[] = [];
  const mockSock = {
    user: { id: '923001234567@s.whatsapp.net', name: 'MR ALI MD' },
    sendMessage: async () => ({ key: { id: 'fallback-1' } }),
    relayMessage: async (jid: string, message: any, opts: any) => {
      relayed.push({ jid, message, opts });
      return { key: { id: opts?.messageId || 'relay-1' } };
    },
  };

  const out = await executeJsCommand(
    btnPluginCode,
    mockSock,
    {
      id: 'in-btn-1',
      raw: { key: { remoteJid: '923001234567@s.whatsapp.net', id: 'in-btn-1', fromMe: false }, message: { conversation: '.btntest 778899' } },
      remoteJid: '923001234567@s.whatsapp.net',
      senderJid: '923001234567@s.whatsapp.net',
      senderName: 'Ali',
      text: '.btntest 778899',
      isGroup: false,
    },
    ['778899'],
    {
      prefix: '.',
      botName: 'MR ALI MD',
      ownerName: 'Ali',
      uptimeSec: 60,
      formattedUptime: '1m',
    }
  );

  assert.equal(out, null); // alreadySent=true prevents duplicate plain text reply
  assert.equal(relayed.length, 1);
  const interactive = relayed[0].message?.viewOnceMessage?.message?.interactiveMessage;
  assert.ok(interactive, 'Expected interactiveMessage inside viewOnceMessage');
  assert.equal(interactive.body?.text, 'Aapka code ready hai: 778899');
  const btns = interactive.nativeFlowMessage?.buttons || [];
  assert.equal(btns.length, 3);
  assert.equal(btns[0].name, 'cta_copy');
  assert.equal(JSON.parse(btns[0].buttonParamsJson).copy_code, '778899');
  assert.equal(btns[1].name, 'quick_reply');
  assert.equal(JSON.parse(btns[1].buttonParamsJson).id, '.check 778899');
  assert.equal(btns[2].name, 'cta_url');
});

test('validateCommandCode auto-repairs smart quotes, zero-width/bidi chars, NBSP, fullwidth punctuation, and shebangs while preserving emoji ZWJ', async () => {
  const dirtyCode = [
    '#!/usr/bin/env node',
    '# Generated for WhatsApp Bot',
    '\uFEFFconst\u00A0label\u200B\u200E\u200F\u00A0＝\u00A0“Hello\u00A0👨‍💻”;',
    'module.exports = {',
    '  name: ‘smartcmd’,',
    '  category: ‘Utility’,',
    '  async execute() {',
    '    return label + " — It’s ok";',
    '  }',
    '};',
  ].join('\n');

  const res = validateCommandCode(dirtyCode);
  assert.equal(res.valid, true, res.error || 'Expected smart quotes and invisible chars to be repaired');
  assert.equal(res.metadata?.name, 'smartcmd');
  assert.ok(res.sanitizedCode, 'Expected sanitizedCode to be returned');

  const mockSock = {
    user: { id: '923001234567@s.whatsapp.net', name: 'MR ALI MD' },
    sendMessage: async () => ({ key: { id: 'msg-smart' } }),
  };

  const out = await executeJsCommand(
    res.sanitizedCode!,
    mockSock,
    {
      id: 'in-smart',
      raw: {},
      remoteJid: '923001234567@s.whatsapp.net',
      senderJid: '923001234567@s.whatsapp.net',
      senderName: 'Ali',
      text: '.smartcmd',
      isGroup: false,
    },
    [],
    { prefix: '.', botName: 'MR ALI MD', ownerName: 'Ali', uptimeSec: 10, formattedUptime: '10s' }
  );

  assert.equal(out, 'Hello\u00A0👨‍💻 — It’s ok');
});

test('validateCommandCode repairs UTF-16 null bytes, markdown fences with prose, raw newlines inside quotes, and ESM imports/exports', async () => {
  // 1. UTF-16 null-byte interleaved string
  const asciiSource = `module.exports = { name: 'utf16cmd', async execute() { return 'utf16-ok'; } };`;
  const utf16Dirty = asciiSource.split('').join('\u0000') + '\u0000';
  const utf16Res = validateCommandCode(utf16Dirty);
  assert.equal(utf16Res.valid, true, utf16Res.error);
  assert.equal(utf16Res.metadata?.name, 'utf16cmd');

  // 2. Markdown fence + surrounding ChatGPT prose + raw unescaped newline in quotes
  const markdownWrapped = `Here is your command:\n\n\`\`\`javascript\nmodule.exports = {\n  name: "multilinecmd",\n  async execute() {\n    const text = "Line 1\nLine 2";\n    return text;\n  }\n};\n\`\`\`\n\nUpload this in your Admin Panel!`;
  const mdRes = validateCommandCode(markdownWrapped);
  assert.equal(mdRes.valid, true, mdRes.error);
  assert.equal(mdRes.metadata?.name, 'multilinecmd');
  assert.ok(!mdRes.sanitizedCode?.includes('```'));

  // 3. ESM import/export default
  const esmCode = `
    import axios from 'axios';
    export default {
      name: 'esmcmd',
      async execute() {
        return typeof axios;
      }
    };
  `;
  const esmRes = validateCommandCode(esmCode);
  assert.equal(esmRes.valid, true, esmRes.error);
  assert.equal(esmRes.metadata?.name, 'esmcmd');
});

test('validateCommandCode does not false-positive block RegExp.exec(), supports exports.* pattern, lazy cheerio/form-data require, and reports exact line on broken JS', () => {
  // 1. RegExp.exec() + exports.name / exports.execute
  const regexExecCode = `
    const cheerio = require('cheerio');
    const FormData = require('form-data');
    exports.name = 'retest';
    exports.execute = async (sock, msg, args) => {
      const m = /code=([A-Z0-9]+)/i.exec(args.join(' '));
      return (typeof cheerio.load) + '|' + (typeof FormData) + '|' + (m ? m[1] : 'none');
    };
  `;
  const okRes = validateCommandCode(regexExecCode);
  assert.equal(okRes.valid, true, okRes.error);
  assert.equal(okRes.metadata?.name, 'retest');

  // 2. Genuinely broken syntax reports exact line number
  const brokenCode = `module.exports = {\n  name: 'broken',\n  execute() {\n    const a = ;\n  }\n};`;
  const badRes = validateCommandCode(brokenCode);
  assert.equal(badRes.valid, false);
  assert.match(badRes.error || '', /Line 4/);
});

test('validateCommandCode and executeJsCommand support CommonJS top-level return, repair premature brace before return, and handle nested templates', async () => {
  // 1. Valid Node.js CommonJS module using top-level return
  const cjsTopReturn = `
    'use strict';
    if (false) return;
    module.exports = {
      name: 'cjsreturn',
      async execute() {
        return 'cjs-ok';
      }
    };
    return;
  `;
  const cjsRes = validateCommandCode(cjsTopReturn);
  assert.equal(cjsRes.valid, true, cjsRes.error || 'Expected valid CommonJS top-level return to pass');
  assert.equal(cjsRes.metadata?.name, 'cjsreturn');

  const mockSock = {
    user: { id: '923001234567@s.whatsapp.net', name: 'MR ALI MD' },
    sendMessage: async () => ({ key: { id: 'msg-cjs' } }),
  };

  const cjsOut = await executeJsCommand(
    cjsRes.sanitizedCode || cjsTopReturn,
    mockSock,
    {
      id: 'in-cjs',
      raw: {},
      remoteJid: '923001234567@s.whatsapp.net',
      senderJid: '923001234567@s.whatsapp.net',
      senderName: 'Ali',
      text: '.cjsreturn',
      isGroup: false,
    },
    [],
    { prefix: '.', botName: 'MR ALI MD', ownerName: 'Ali', uptimeSec: 10, formattedUptime: '10s' }
  );
  assert.equal(cjsOut, 'cjs-ok');

  // 2. Premature closing brace right before `return` (e.g. `};return handleDel(...);\n}`)
  const prematureBrace = `
    async function handleDel(sock, msg, rest, context) {
      return 'deleted:' + rest.join(' ');
    }
    const mainCmd = async (sock, msg, args, context) => {
      const rest = args.slice(1);
      if (args[0] === 'list') {
        return 'listed';
      }
    };return handleDel(sock, msg, rest, context);
    };
    module.exports = {
      name: 'delwrap',
      execute: mainCmd
    };
  `;
  const braceRes = validateCommandCode(prematureBrace);
  assert.equal(braceRes.valid, true, braceRes.error || 'Expected premature closing brace before return to be repaired');
  assert.equal(braceRes.metadata?.name, 'delwrap');

  const delOut = await executeJsCommand(
    braceRes.sanitizedCode!,
    mockSock,
    {
      id: 'in-del',
      raw: {},
      remoteJid: '923001234567@s.whatsapp.net',
      senderJid: '923001234567@s.whatsapp.net',
      senderName: 'Ali',
      text: '.delwrap del 123',
      isGroup: false,
    },
    ['del', '123'],
    { prefix: '.', botName: 'MR ALI MD', ownerName: 'Ali', uptimeSec: 10, formattedUptime: '10s' }
  );
  assert.equal(delOut, 'deleted:123');

  // 3. Nested template literal + smart quote + regex inside ${...}
  const nestedTpl = `
    module.exports = {
      name: ‘tplcmd’,
      async execute(sock, msg, args) {
        return \`Items: \${args.map(x => \`[\${x.replace(/[{}]/g, '')}]\`).join(', ')}\`;
      }
    };
  `;
  const tplRes = validateCommandCode(nestedTpl);
  assert.equal(tplRes.valid, true, tplRes.error);
  assert.equal(tplRes.metadata?.name, 'tplcmd');

  // 4. Unfixable illegal return with broken object syntax shows clear line hint
  const unfixableIllegalReturn = `module.exports = {\n  name: 'badret',\n  execute() {\n    if (true) {}\n  }\n};return handleDel(sock, msg, rest, context);\n};`;
  const badRetRes = validateCommandCode(unfixableIllegalReturn);
  assert.equal(badRetRes.valid, false);
  assert.match(badRetRes.error || '', /Line 6/);
  assert.match(badRetRes.error || '', /Illegal return statement/);
});



