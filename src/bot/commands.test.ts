import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isMenuCommand,
  isSwipeCarouselCommand,
  isPairCommand,
  parsePairCommandArgs,
  resolveRenderPairingApiUrl,
  isBotCommand,
  resolveIncomingCommand,
  resolveSectionFromMenuQuery,
  extractMessageContentText,
  handleCommand,
  formatUptime,
  getCategorySubmenuMessage,
} from './commands.ts';
import { FEI_COMMANDS_CATALOG, FEI_MENU_SECTIONS } from './commandCatalog.ts';
import { buildUniformSwipeMenuCards, packCommandsIntoCompactLines } from './swipeMenuBuilder.ts';

test('FEI_COMMANDS_CATALOG contains ONLY .menu, .swipemenu, and .pair', () => {
  assert.equal(FEI_MENU_SECTIONS.length, 1);
  assert.equal(FEI_COMMANDS_CATALOG.length, 3);
  assert.deepEqual(
    FEI_COMMANDS_CATALOG.map((c) => c.name),
    ['menu', 'swipemenu', 'pair']
  );
});

test('isMenuCommand, isSwipeCarouselCommand, and isPairCommand match variations accurately', () => {
  assert.equal(isMenuCommand('.menu'), true);
  assert.equal(isMenuCommand('۔menu'), true);
  assert.equal(isMenuCommand('.MENU'), true);
  assert.equal(isMenuCommand('  .menu  '), true);
  assert.equal(isMenuCommand('.allmenu'), true);
  assert.equal(isMenuCommand('!menu', '!'), true);
  assert.equal(isMenuCommand('menu'), true);
  assert.equal(isMenuCommand('allmenu'), true);
  assert.equal(isMenuCommand('.swipe menu'), false);

  assert.equal(isSwipeCarouselCommand('.swipemenu'), true);
  assert.equal(isSwipeCarouselCommand('۔swipemenu'), true);
  assert.equal(isSwipeCarouselCommand('.swipe menu'), true);
  assert.equal(isSwipeCarouselCommand('۔swipe menu'), true);
  assert.equal(isSwipeCarouselCommand('swipe menu'), true);
  assert.equal(isSwipeCarouselCommand('🎠 Swipe Card Menu'), true);

  assert.equal(isPairCommand('.pair'), true);
  assert.equal(isPairCommand('۔pair 923001234567'), true);
  assert.equal(isPairCommand('.paircode 923001234567'), true);
  assert.equal(isPairCommand('!pair 923001234567', '!'), true);
  assert.equal(isPairCommand('🔗 Pair Usage'), true);
  assert.equal(isPairCommand('🔗 Pair New Number'), true);
  assert.equal(isPairCommand('.menu'), false);

  // Deleted commands must not trigger menu/prefixless bots
  assert.equal(isMenuCommand('.help'), false);
  assert.equal(isMenuCommand('help'), false);
  assert.equal(isBotCommand('alive'), false);
  assert.equal(isBotCommand('ping'), false);
  assert.equal(isBotCommand('joke'), false);
  assert.equal(isBotCommand('random message'), false);
});

test('parsePairCommandArgs and resolveRenderPairingApiUrl parse phone, custom code, and URL safely', () => {
  const empty = parsePairCommandArgs('');
  assert.equal(empty.valid, false);

  const valid = parsePairCommandArgs('+92 300 1234567');
  assert.equal(valid.valid, true);
  assert.equal(valid.phone, '923001234567');
  assert.equal(valid.customCode, undefined);

  const validCustom = parsePairCommandArgs('923001234567 MRAL1V1P');
  assert.equal(validCustom.valid, true);
  assert.equal(validCustom.phone, '923001234567');
  assert.equal(validCustom.customCode, 'MRAL1V1P');

  assert.equal(
    resolveRenderPairingApiUrl({ keep_alive_url: 'http://localhost:3000' }, ''),
    'https://alixmd-7de8.onrender.com/api/pair/code'
  );
  assert.equal(
    resolveRenderPairingApiUrl({ keep_alive_url: 'https://alixmd-7de8.onrender.com' }, ''),
    'https://alixmd-7de8.onrender.com/api/pair/code'
  );
});

test('extractMessageContentText handles various structures and unwrapping', () => {
  assert.equal(extractMessageContentText({ conversation: '.menu' }), '.menu');
  assert.equal(extractMessageContentText({ extendedTextMessage: { text: '.swipemenu' } }), '.swipemenu');
  assert.equal(
    extractMessageContentText({ ephemeralMessage: { message: { conversation: '.menu' } } }),
    '.menu'
  );
  assert.equal(
    extractMessageContentText({ buttonsResponseMessage: { selectedButtonId: '.swipemenu' } }),
    '.swipemenu'
  );
  assert.equal(
    extractMessageContentText({
      interactiveResponseMessage: {
        nativeFlowResponseMessage: { paramsJson: JSON.stringify({ id: '.pair' }) },
      },
    }),
    '.pair'
  );
});

test('handleCommand responds to .menu, .swipemenu, .pair, and custom DB plugins while rejecting all deleted commands', async () => {
  const menuRes = handleCommand('.menu', { senderName: 'Ali', customCommands: [] });
  assert.ok(menuRes?.includes('Hello, Ali!'));
  assert.ok(menuRes?.includes('.menu'));
  assert.ok(menuRes?.includes('.swipemenu'));
  assert.ok(menuRes?.includes('.pair'));

  const swipeRes = handleCommand('.swipemenu', { senderName: 'Ali', customCommands: [] });
  assert.ok(swipeRes?.includes('Hello, Ali!'));
  assert.ok(swipeRes?.includes('.swipemenu'));

  const pairUsageRes = handleCommand('.pair', { senderName: 'Ali', customCommands: [] });
  assert.ok(pairUsageRes?.includes('PAIRING'));
  assert.ok(pairUsageRes?.includes('.pair 923001234567'));

  const pairRunRes = handleCommand('.pair 923001234567', { senderName: 'Ali', customCommands: [] });
  assert.ok(pairRunRes?.includes('+923001234567'));

  // All previously deleted commands must return "not recognized"
  const removedCommands = [
    '.alive',
    '.ping',
    '.runtime',
    '.owner',
    '.dla shape of you',
    '.play believer',
    '.ytmp4 test',
    '.tiktok https://tiktok.com/1',
    '.ai hello',
    '.joke',
    '.tagall',
    '.hidetag',
    '.calc 2+2',
    '.vv',
    '.vv2',
    '.viewonce',
    '.help',
    '.support',
  ];

  for (const cmd of removedCommands) {
    const res = String(await handleCommand(cmd, { customCommands: [] }));
    assert.ok(res.includes('not recognized'), `Expected ${cmd} to be deleted/unrecognized, got: ${res}`);
  }

  // Non-commands return null
  assert.equal(handleCommand('hello there'), null);
});

test('formatUptime formats seconds correctly', () => {
  assert.equal(formatUptime(45), '45s');
  assert.equal(formatUptime(125), '2m 5s');
  assert.equal(formatUptime(3665), '1h 1m 5s');
});

test('handleCommand still supports future dynamic custom commands when explicitly registered', () => {
  const dynamicCommands = [
    {
      id: 99,
      name: 'hello',
      description: 'Greets user',
      category: 'General',
      response: 'Hello {sender}! Welcome to {botName}.',
      aliases: 'hi',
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

  const resAlias = handleCommand('.hi', { senderName: 'Fatima', customCommands: dynamicCommands });
  assert.ok(resAlias?.includes('Hello Fatima!'));

  const resDisabled = handleCommand('.disabledcmd', { customCommands: dynamicCommands });
  assert.ok(resDisabled?.includes('not recognized'));
});

test('getCategorySubmenuMessage renders General commands (.menu, .swipemenu, and .pair) cleanly', () => {
  const rendered = getCategorySubmenuMessage('General', 'Ali', [], {
    prefix: '.',
    botName: 'ALI-MD BOT',
    uptime: '5h',
  });
  assert.ok(rendered.includes('GENERAL COMMANDS'));
  assert.ok(rendered.includes('Hello, Ali!'));
  assert.ok(rendered.includes('.menu'));
  assert.ok(rendered.includes('.swipemenu'));
  assert.ok(rendered.includes('.pair'));
  assert.equal(rendered.includes('.alive'), false);
  assert.equal(rendered.includes('.calc'), false);
});

test('resolveIncomingCommand resolves menu, swipemenu, pair, and button aliases', () => {
  assert.equal(resolveIncomingCommand('.menu'), '.menu');
  assert.equal(resolveIncomingCommand('۔menu'), '.menu');
  assert.equal(resolveIncomingCommand('menu'), '.menu');
  assert.equal(resolveIncomingCommand('allmenu'), '.menu');
  assert.equal(resolveIncomingCommand('.swipemenu'), '.swipemenu');
  assert.equal(resolveIncomingCommand('۔swipemenu'), '.swipemenu');
  assert.equal(resolveIncomingCommand('.swipe menu'), '.swipemenu');
  assert.equal(resolveIncomingCommand('۔swipe menu'), '.swipemenu');
  assert.equal(resolveIncomingCommand('swipe menu'), '.swipemenu');
  assert.equal(resolveIncomingCommand('.pair 923001234567'), '.pair 923001234567');
  assert.equal(resolveIncomingCommand('🔗 Pair Usage'), '.pair');
  assert.equal(resolveIncomingCommand('🔗 Pair New Number'), '.pair');
  assert.equal(resolveIncomingCommand('📋 Main Menu'), '.menu');
  assert.equal(resolveIncomingCommand('!menu', '!'), '!menu');
  assert.equal(resolveIncomingCommand('not a command at all'), null);
});

test('buildUniformSwipeMenuCards renders uniform cards for ONLY .menu, .swipemenu, and .pair (and optional custom plugins)', () => {
  const cards = buildUniformSwipeMenuCards({
    prefix: '.',
    ownerName: 'MR ALI MD',
    customCommands: [],
  });

  assert.equal(cards.length, 3);
  const expectedLineCount = cards[0].formattedLines.length;
  const expectedBodyLines = cards[0].bodyText.split('\n').length;

  for (const card of cards) {
    assert.equal(card.totalCards, 3);
    assert.equal(card.formattedLines.length, expectedLineCount);
    assert.equal(card.bodyText.split('\n').length, expectedBodyLines);
    assert.ok(card.buttonId.startsWith('.menu') || card.buttonId === '.pair');
    assert.ok(resolveIncomingCommand(card.buttonLabel, '.'));
  }

  const combinedBody = cards.map((c) => c.bodyText).join('\n');
  assert.ok(combinedBody.includes('*.menu*'));
  assert.ok(combinedBody.includes('*.swipemenu*'));
  assert.ok(combinedBody.includes('*.pair*'));
  assert.equal(combinedBody.includes('.alive'), false);
  assert.equal(combinedBody.includes('.play'), false);
  assert.equal(combinedBody.includes('.dla'), false);
  assert.ok(resolveSectionFromMenuQuery('.menu 1', '.') === 'General');

  const packed = packCommandsIntoCompactLines(['menu', 'swipemenu', 'pair'], '.');
  assert.ok(packed.length >= 1);
});
