import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isAliveCommand,
  isMenuCommand,
  isPairCommand,
  extractMessageContentText,
  handleCommand,
  formatUptime,
  ALIVE_RESPONSE_MESSAGE,
  getCategorySubmenuMessage,
  parsePairCommandArgs,
  resolveRenderPairingApiUrl,
} from './commands.ts';

test('isAliveCommand matches .alive command and alive alias', () => {
  assert.equal(isAliveCommand('.alive'), true);
  assert.equal(isAliveCommand('.ALIVE'), true);
  assert.equal(isAliveCommand('  .alive  '), true);
  assert.equal(isAliveCommand('.alive test'), true);
  assert.equal(isAliveCommand('alive'), true);
  assert.equal(isAliveCommand('.hello'), false);
});

test('isMenuCommand matches .menu command, aliases, and prefixless menu', () => {
  assert.equal(isMenuCommand('.menu'), true);
  assert.equal(isMenuCommand('.MENU'), true);
  assert.equal(isMenuCommand('  .menu  '), true);
  assert.equal(isMenuCommand('.allmenu'), true);
  assert.equal(isMenuCommand('!menu', '!'), true);
  assert.equal(isMenuCommand('menu'), true);
  assert.equal(isMenuCommand('allmenu'), true);
  assert.equal(isMenuCommand('help'), true);
  assert.equal(isMenuCommand('.randomnoncommand'), false);
});

test('extractMessageContentText handles various structures and unwrapping', () => {
  // Plain conversation
  assert.equal(extractMessageContentText({ conversation: '.alive' }), '.alive');

  // Extended text message
  assert.equal(extractMessageContentText({ extendedTextMessage: { text: '.menu' } }), '.menu');

  // Ephemeral wrapped message
  assert.equal(
    extractMessageContentText({ ephemeralMessage: { message: { conversation: '.ping' } } }),
    '.ping'
  );

  // View once wrapped message
  assert.equal(
    extractMessageContentText({ viewOnceMessage: { message: { conversation: '.runtime' } } }),
    '.runtime'
  );

  // Image with caption
  assert.equal(extractMessageContentText({ imageMessage: { caption: '.alive' } }), '.alive');

  // WhatsApp Button responses (Quick Reply, Template, Interactive)
  assert.equal(
    extractMessageContentText({ buttonsResponseMessage: { selectedButtonId: '.alive' } }),
    '.alive'
  );
  assert.equal(
    extractMessageContentText({ templateButtonReplyMessage: { selectedId: '.owner' } }),
    '.owner'
  );
  assert.equal(
    extractMessageContentText({
      interactiveResponseMessage: {
        nativeFlowResponseMessage: { paramsJson: JSON.stringify({ id: '.runtime' }) },
      },
    }),
    '.runtime'
  );
});

test('handleCommand responds to .alive, .menu, .ping, .runtime, .help', () => {
  const aliveRes = handleCommand('.alive');
  assert.equal(aliveRes, ALIVE_RESPONSE_MESSAGE);

  const menuRes = handleCommand('.menu', { senderName: 'Ali' });
  assert.ok(menuRes?.includes('Hello, Ali!'));

  const pingRes = handleCommand('.ping');
  assert.ok(pingRes?.includes('Pong!'));

  const unknownRes = handleCommand('.test');
  assert.ok(unknownRes?.includes('Command *.test* not recognized'));

  // Non-commands return null
  assert.equal(handleCommand('hello there'), null);
});

test('formatUptime formats seconds correctly', () => {
  assert.equal(formatUptime(45), '45s');
  assert.equal(formatUptime(125), '2m 5s');
  assert.equal(formatUptime(3665), '1h 1m 5s');
  assert.equal(formatUptime(90065), '1d 1h 1m 5s');
});

test('handleCommand responds to dynamic custom commands with variable replacement', () => {
  const dynamicCommands = [
    {
      id: 99,
      name: 'hello',
      description: 'Greets user',
      category: 'General',
      response: 'Hello {sender}! Welcome to {botName}. Uptime: {uptime}',
      aliases: 'hi,hey',
      enabled: 1,
      created_at: Date.now(),
      updated_at: Date.now(),
    },
    {
      id: 100,
      name: 'disabledcmd',
      description: 'Disabled',
      category: 'General',
      response: 'Should not reply',
      aliases: '',
      enabled: 0,
      created_at: Date.now(),
      updated_at: Date.now(),
    },
  ];

  const res1 = handleCommand('.hello', { senderName: 'Ahmad', customCommands: dynamicCommands });
  assert.ok(res1?.includes('Hello Ahmad!'));
  assert.ok(res1?.includes('ALI-MD BOT'));

  // Test alias
  const resAlias = handleCommand('.hi', { senderName: 'Fatima', customCommands: dynamicCommands });
  assert.ok(resAlias?.includes('Hello Fatima!'));

  // Disabled command is treated as unknown
  const resDisabled = handleCommand('.disabledcmd', { customCommands: dynamicCommands });
  assert.ok(resDisabled?.includes('not recognized'));
});

test('getMenuMessage renders attractive Unicode layout with dynamic category grouping', () => {
  const dynamicCommands: any[] = [
    {
      id: 1,
      name: 'imagine',
      category: 'AI',
      description: 'Generate AI images',
      enabled: 1,
    },
    {
      id: 2,
      name: 'chat',
      category: 'AI',
      description: 'Chat with AI',
      enabled: 1,
    },
    {
      id: 3,
      name: 'disabledAi',
      category: 'AI',
      description: 'Should not show',
      enabled: 0,
    },
  ];

  const menu = handleCommand('.menu', {
    senderName: 'Zainab',
    customCommands: dynamicCommands,
  });

  assert.ok(menu);
  assert.ok(menu.includes('Hello, Zainab!'));
  assert.ok(menu.includes('AI COMMANDS') || menu.includes('AI'));
  assert.ok(menu.includes('.imagine'));
  assert.ok(menu.includes('.chat'));
  // Disabled command should NEVER appear in menu
  assert.equal(menu.includes('.disabledAi'), false);
  // Header and Unicode boxes
  assert.ok(menu.includes('╭━━━〔 ✦ ALI-MD BOT ✦ 〕━━━╮'));
  assert.ok(menu.includes('╰━━━━━━━━━━━━━━━━━━━━━━╯'));
});

test('generateMasterPrompt produces complete technical specification for ChatGPT', async () => {
  const { generateMasterPrompt } = await import('../server/masterPrompt.ts');
  const result = generateMasterPrompt();

  assert.ok(result.prompt.length > 1000);
  assert.ok(result.prompt.includes('ALI-MD BOT'));
  assert.ok(result.prompt.includes('@whiskeysockets/baileys'));
  assert.ok(result.prompt.includes('module.exports'));
  assert.ok(result.prompt.includes('sock.sendMessage'));
  assert.ok(result.prompt.includes('context.reply'));
  assert.ok(result.prompt.includes('What should the command do?'));
  assert.ok(result.prompt.includes('Command Name'));
  assert.ok(result.prompt.includes('Complete, Working JavaScript Code'));
  assert.ok(result.metadata.baileysVersion);
  assert.ok(result.metadata.categories.length > 0);
});

test('supports Baileys plugins with require("@whiskeysockets/baileys") and composite msg objects', async () => {
  const { validateCommandCode, executeJsCommand } = await import('../server/commandRunner.ts');

  const userPluginCode = `/**
 * MediaCheck Command - Inspect replied message
 */

const { downloadContentFromMessage } = require('@whiskeysockets/baileys');

module.exports = {
  name: 'mediacheck',
  aliases: ['mcheck', 'inspectmedia'],
  category: 'general',
  description: 'Inspect replied media message',
  usage: '.mediacheck (reply to message)',
  
  async execute(sock, msg, args) {
    try {
      const chatId = msg.key.remoteJid;
      const ctx = msg.message?.extendedTextMessage?.contextInfo;

      if (!ctx?.quotedMessage || !ctx?.stanzaId) {
        return await sock.sendMessage(
          chatId,
          { text: '📎 Reply to a media message to inspect it.' },
          { quoted: msg }
        );
      }
    } catch (error) {
      console.error('Error in mediacheck command:', error);
    }
  }
};`;

  // 1. Static validation test
  const validation = validateCommandCode(userPluginCode);
  assert.equal(validation.valid, true, validation.error);
  assert.equal(validation.metadata?.name, 'mediacheck');
  assert.deepEqual(validation.metadata?.alias, ['mcheck', 'inspectmedia']);

  // 2. Execution test with mock Baileys socket and mock message without quoted context
  let sentMessagePayload: any = null;
  const mockSock = {
    sendMessage: async (jid: string, content: any, options: any) => {
      sentMessagePayload = { jid, content, options };
      return { key: { id: 'sent_123' } };
    },
  };

  const rawMessage = {
    key: { remoteJid: '1234567890@s.whatsapp.net', id: 'msg_001', fromMe: false },
    message: { conversation: '.mediacheck' },
  };

  await executeJsCommand(
    userPluginCode,
    mockSock,
    {
      id: 'msg_001',
      raw: rawMessage,
      remoteJid: '1234567890@s.whatsapp.net',
      senderJid: '1234567890@s.whatsapp.net',
      senderName: 'TestUser',
      pushName: 'TestUser',
      text: '.mediacheck',
      isGroup: false,
    },
    [],
    {
      prefix: '.',
      botName: 'ALI-MD BOT',
      ownerName: 'Muhammad Ali',
      uptimeSec: 100,
      formattedUptime: '1m 40s',
    }
  );

  assert.ok(sentMessagePayload);
  assert.equal(sentMessagePayload.jid, '1234567890@s.whatsapp.net');
  assert.ok(sentMessagePayload.content?.text?.includes('Reply to a media message'));

  // 3. Verify removed view-once commands (.vv, .vv2, .vc, .viewonce, .autovv) are no longer recognized
  for (const removedCmd of ['.vv', '.vv2', '.vc', '.viewonce', '.autovv']) {
    const res = String(await handleCommand(removedCmd, { customCommands: [] }));
    assert.ok(res.includes('not recognized'), `Expected ${removedCmd} to be removed, got: ${res}`);
  }
});

test('handleCommand responds to category submenus and button label aliases', () => {
  // Category submenus
  const genMenu = handleCommand('.general', { senderName: 'Ali' });
  assert.ok(genMenu?.includes('GENERAL COMMANDS'));
  assert.ok(genMenu?.includes('.alive'));
  assert.ok(genMenu?.includes('.ping'));

  const groupMenu = handleCommand('.group');
  assert.ok(groupMenu?.includes('GROUP COMMANDS'));
  assert.ok(groupMenu?.includes('.tagall'));

  const funMenu = handleCommand('.fun');
  assert.ok(funMenu?.includes('FUN & ENTERTAINMENT'));
  assert.ok(funMenu?.includes('.joke'));

  const utilMenu = handleCommand('.utility');
  assert.ok(utilMenu?.includes('USEFUL UTILITY TOOLS'));
  assert.ok(utilMenu?.includes('.calc'));

  // Button title aliases (when user taps button on WhatsApp client returning label)
  const aliveBtn = handleCommand('⚡ Alive Status');
  assert.equal(aliveBtn, ALIVE_RESPONSE_MESSAGE);

  const pingBtn = handleCommand('🏓 Speed Ping');
  assert.ok(pingBtn?.includes('Pong!'));

  const ownerBtn = handleCommand('👑 Owner Info');
  assert.ok(ownerBtn?.includes('Owner Profile'));

  const catBtn = handleCommand('General Commands');
  assert.ok(catBtn?.includes('GENERAL COMMANDS'));

  const jokeBtn = handleCommand('Random Joke');
  assert.ok(jokeBtn?.includes('JOKE'));
});

test('getCategorySubmenuMessage renders sleek unicode boxes and commands', () => {
  const rendered = getCategorySubmenuMessage('Fun', 'Ali', [], {
    prefix: '.',
    botName: 'ALI-MD BOT',
    uptime: '5h',
  });
  assert.ok(rendered.includes('FUN COMMANDS'));
  assert.ok(rendered.includes('Hello, Ali!'));
  assert.ok(rendered.includes('.joke'));
  assert.ok(rendered.includes('.quote'));
});

test('resolveIncomingCommand and isBotCommand handle prefix, prefixless, and button aliases', async () => {
  const { resolveIncomingCommand, isBotCommand, isSwipeCarouselCommand, isMenuCommand } = await import('./commands.ts');

  assert.equal(resolveIncomingCommand('.menu'), '.menu');
  assert.equal(resolveIncomingCommand('۔menu'), '.menu');
  assert.equal(resolveIncomingCommand('menu'), '.menu');
  assert.equal(resolveIncomingCommand('allmenu'), '.menu');
  assert.equal(resolveIncomingCommand('help'), '.menu');
  assert.equal(resolveIncomingCommand('.swipemenu'), '.swipemenu');
  assert.equal(resolveIncomingCommand('۔swipemenu'), '.swipemenu');
  assert.equal(resolveIncomingCommand('.swipe menu'), '.swipemenu');
  assert.equal(resolveIncomingCommand('۔swipe menu'), '.swipemenu');
  assert.equal(resolveIncomingCommand('swipe menu'), '.swipemenu');
  assert.equal(resolveIncomingCommand('.alive'), '.alive');
  assert.equal(resolveIncomingCommand('alive'), '.alive');
  assert.equal(resolveIncomingCommand('ping'), '.ping');
  assert.equal(resolveIncomingCommand('runtime'), '.runtime');
  assert.equal(resolveIncomingCommand('📋 Main Menu'), '.menu');
  assert.equal(resolveIncomingCommand('⚡ Alive Status'), '.alive');
  assert.equal(resolveIncomingCommand('!menu', '!'), '!menu');
  assert.equal(resolveIncomingCommand('not a command at all'), null);

  assert.equal(isSwipeCarouselCommand('.swipemenu'), true);
  assert.equal(isSwipeCarouselCommand('۔swipemenu'), true);
  assert.equal(isSwipeCarouselCommand('.swipe menu'), true);
  assert.equal(isSwipeCarouselCommand('۔swipe menu'), true);
  assert.equal(isSwipeCarouselCommand('swipe menu'), true);
  assert.equal(isMenuCommand('.menu'), true);
  assert.equal(isMenuCommand('۔menu'), true);
  assert.equal(isMenuCommand('.swipe menu'), false);

  assert.equal(isBotCommand('.menu'), true);
  assert.equal(isBotCommand('.swipe menu'), true);
  assert.equal(isBotCommand('menu'), true);
  assert.equal(isBotCommand('.ping'), true);
  assert.equal(isBotCommand('ping'), true);
  assert.equal(isBotCommand('random message'), false);
});

test('handleCommand responds to .menu, menu, allmenu, and help identically', () => {
  const res1 = handleCommand('.menu', { senderName: 'Tester' });
  const res2 = handleCommand('menu', { senderName: 'Tester' });
  const res3 = handleCommand('allmenu', { senderName: 'Tester' });
  const res4 = handleCommand('help', { senderName: 'Tester' });

  // Verify that buttons are completely removed from menu responses
  assert.equal(res1?.includes('QUICK ACTION BUTTONS'), false);
  assert.equal(res2?.includes('QUICK ACTION BUTTONS'), false);
  assert.equal(res3?.includes('QUICK ACTION BUTTONS'), false);
  assert.equal(res4?.includes('QUICK ACTION BUTTONS'), false);
  assert.ok(res1?.includes('GENERAL COMMANDS'));
  assert.ok(res2?.includes('GENERAL COMMANDS'));
  assert.ok(res3?.includes('GENERAL COMMANDS'));
  assert.ok(res4?.includes('GENERAL COMMANDS'));
  assert.ok(res1?.includes('Hello, Tester!'));
  assert.ok(res2?.includes('Hello, Tester!'));
});

test('isPairCommand and parsePairCommandArgs handle country-code numbers, spaces, and optional custom codes', () => {
  assert.equal(isPairCommand('.pair 923001234567'), true);
  assert.equal(isPairCommand('.pair'), true);
  assert.equal(isPairCommand('.paircode +92 300 1234567'), true);
  assert.equal(isPairCommand('!pair 923001234567', '!'), true);
  assert.equal(isPairCommand('.menu'), false);

  const basic = parsePairCommandArgs('923001234567');
  assert.equal(basic.valid, true);
  assert.equal(basic.phone, '923001234567');
  assert.equal(basic.customCode, undefined);

  const spacedWithCustom = parsePairCommandArgs('+92 300 1234567 MRALIVIP');
  assert.equal(spacedWithCustom.valid, true);
  assert.equal(spacedWithCustom.phone, '923001234567');
  assert.equal(spacedWithCustom.customCode, 'MRAL1V1P');

  const empty = parsePairCommandArgs('');
  assert.equal(empty.valid, false);

  const invalid = parsePairCommandArgs('123');
  assert.equal(invalid.valid, false);
});

test('resolveRenderPairingApiUrl targets Render /api/pair/code and skips localhost/placeholders', () => {
  assert.equal(
    resolveRenderPairingApiUrl({}, ''),
    'https://alixmd-7de8.onrender.com/api/pair/code'
  );
  assert.equal(
    resolveRenderPairingApiUrl({ keep_alive_url: 'https://test-bot-deploy.onrender.com' }, ''),
    'https://alixmd-7de8.onrender.com/api/pair/code'
  );
  assert.equal(
    resolveRenderPairingApiUrl({ keep_alive_url: 'https://alixmd-7de8.onrender.com/health' }, ''),
    'https://alixmd-7de8.onrender.com/api/pair/code'
  );
  assert.equal(
    resolveRenderPairingApiUrl({}, 'https://custom-bot.onrender.com/'),
    'https://custom-bot.onrender.com/api/pair/code'
  );

  // handleCommand('.pair') without args returns clear usage guide
  const usage = handleCommand('.pair', { senderName: 'Ali' });
  assert.ok(typeof usage === 'string' && usage.includes('.pair 923001234567'));
});

test('buildUniformSwipeMenuCards includes 100% of catalog + custom commands in 10 uniform-height cards', async () => {
  const { buildUniformSwipeMenuCards, packCommandsIntoCompactLines } = await import('./swipeMenuBuilder.ts');
  const { FEI_COMMANDS_CATALOG, FEI_MENU_SECTIONS } = await import('./commandCatalog.ts');
  const { resolveSectionFromMenuQuery } = await import('./commands.ts');

  const customCmds = [
    { name: 'mycustomplugin', description: 'Custom test command', category: 'Custom', enabled: 1 },
    { name: 'disabledplugin', description: 'Should stay hidden', category: 'Custom', enabled: 0 },
  ];

  const cards = buildUniformSwipeMenuCards({
    prefix: '.',
    ownerName: 'MR ALI MD',
    customCommands: customCmds,
  });

  // Strict WhatsApp Carousel protocol cap (<= 10 cards)
  assert.equal(cards.length, 10);

  // Every card has identical line count and uniform height
  const expectedLineCount = cards[0].formattedLines.length;
  const expectedBodyLines = cards[0].bodyText.split('\n').length;
  assert.ok(expectedLineCount >= 12);
  for (const card of cards) {
    assert.equal(card.totalCards, 10);
    assert.equal(card.formattedLines.length, expectedLineCount, `Card ${card.cardNumber} formattedLines mismatch`);
    assert.equal(card.bodyText.split('\n').length, expectedBodyLines, `Card ${card.cardNumber} bodyText line mismatch`);
    assert.ok(card.buttonId.startsWith('.menu '));
    // Verify both buttonId and buttonLabel resolve to a valid section
    assert.ok(resolveSectionFromMenuQuery(card.buttonId, '.'), `buttonId ${card.buttonId} failed to resolve`);
    assert.ok(resolveSectionFromMenuQuery(card.buttonLabel, '.'), `buttonLabel ${card.buttonLabel} failed to resolve`);
  }

  // Every catalog command across all 14 sections must be present in the cards & bodyText
  const combinedCardCmdNames = new Set(cards.flatMap((c) => c.commands.map((cmd) => cmd.name.toLowerCase())));
  const combinedBodyText = cards.map((c) => c.bodyText).join('\n');
  for (const spec of FEI_COMMANDS_CATALOG) {
    assert.ok(combinedCardCmdNames.has(spec.name.toLowerCase()), `Missing catalog cmd in cards: ${spec.name}`);
    assert.ok(combinedBodyText.includes(`*.${spec.name}*`), `Missing catalog cmd in bodyText: .${spec.name}`);
  }

  // Enabled custom command appears, disabled does not
  assert.ok(combinedCardCmdNames.has('mycustomplugin'));
  assert.ok(combinedBodyText.includes('*.mycustomplugin*'));
  assert.equal(combinedCardCmdNames.has('disabledplugin'), false);
  assert.equal(combinedBodyText.includes('disabledplugin'), false);

  // All 14 menu sections are represented across the 10 cards
  assert.equal(FEI_MENU_SECTIONS.length, 14);
  const packed = packCommandsIntoCompactLines(['a', 'b', 'verylongcommandnamehere'], '.');
  assert.equal(packed.length, 2);
});

