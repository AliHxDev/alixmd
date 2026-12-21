import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isMenuCommand,
  isMenuOverviewQuery,
  MENU_GOOGLE_SEARCH_URL,
  shouldSendMenuGooglePromo,
  shouldAttachBannerToCommandReply,
  buildMenuGooglePromoMessage,
  buildMenuGooglePromoPayload,
  isSwipeCarouselCommand,
  isPairCommand,
  parsePairCommandArgs,
  resolveEffectivePairCustomCode,
  parsePairCompanionModeToken,
  resolvePendingPairModeReply,
  formatPairAppSelectionMessage,
  formatPairCodeMessage,
  buildPairStep1InteractiveOptions,
  buildPairStep2InteractiveOptions,
  extractSenderPhoneForPair,
  resolveRenderPairingApiUrl,
  isBotCommand,
  resolveIncomingCommand,
  resolveSectionFromMenuQuery,
  extractMessageContentText,
  handleCommand,
  formatUptime,
  formatBotLocalTime,
  formatBotLocalDate,
  getMenuMessage,
  getCategorySubmenuMessage,
} from './commands.ts';
import { FEI_COMMANDS_CATALOG, FEI_MENU_SECTIONS } from './commandCatalog.ts';
import { buildUniformSwipeMenuCards, packCommandsIntoCompactLines } from './swipeMenuBuilder.ts';

test('FEI_COMMANDS_CATALOG unifies into 10 VIP categories covering all 1,233 active commands (.menu, .swipemenu, .pair + folder plugins + VIP automation)', () => {
  assert.equal(FEI_MENU_SECTIONS.length, 10);
  assert.equal(FEI_COMMANDS_CATALOG.length, 1233);

  const names = new Set(FEI_COMMANDS_CATALOG.map((c) => c.name));
  for (const name of [
    'menu', 'swipemenu', 'pair', 'calc', 'b64enc', 'kick', 'audio', 'ssound',
    'ali', 'saveprem', 'prs', 'sts', 'rs', 'stssend',
    'hadith', 'ayah', 'namaz', 'crypto', 'fx', 'imdb', 'tvshow', 'recipe', 'gnews', 'wordinfo', 'askai', 'flux',
    'mindfact', 'nasa', 'country', 'wisdom', 'tinylink', 'pun', 'dns', 'createqr',
    'qibla', 'netspeed', 'vipbio', 'rizzline', 'colorinfo', 'textstats', 'pomodoro', 'ghprofile',
    'autoreact', 'antiedit', 'afk', 'autoread', 'autovv', 'autodl', 'autotiktok',
    'autostatus', 'antidelete', 'anticall', 'alwaysonline', 'autotyping', 'autorecord',
    'gctime', 'antibadword', 'antisticker', 'setprefix', 'resetprefix', 'setbotname', 'setownername',
    'mybot', 'public', 'private', 'mode', 'ss',
  ]) {
    assert.ok(names.has(name), `Expected catalog command "${name}"`);
  }
});

test('isMenuCommand, isMenuOverviewQuery, isSwipeCarouselCommand, and isPairCommand match variations accurately', () => {
  assert.equal(isMenuCommand('.menu'), true);
  assert.equal(isMenuCommand('۔menu'), true);
  assert.equal(isMenuCommand('.MENU'), true);
  assert.equal(isMenuCommand('  .menu  '), true);
  assert.equal(isMenuCommand('.allmenu'), true);
  assert.equal(isMenuCommand('!menu', '!'), true);
  assert.equal(isMenuCommand('menu'), true);
  assert.equal(isMenuCommand('allmenu'), true);
  assert.equal(isMenuCommand('.swipe menu'), false);

  assert.equal(isMenuOverviewQuery('.menu'), true);
  assert.equal(isMenuOverviewQuery('mnu_home'), true);
  assert.equal(isMenuOverviewQuery('.menu 1'), false);
  assert.equal(isMenuOverviewQuery('.menu all'), false);
  assert.equal(isMenuOverviewQuery('.menu kick'), false);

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
  assert.equal(isPairCommand('📱 WhatsApp (Simple)'), true);
  assert.equal(isPairCommand('💼 WhatsApp Business'), true);
  assert.equal(isPairCommand('.menu'), false);

  assert.equal(isBotCommand('random message without prefix'), false);
  assert.equal(isBotCommand('.calc 2+2'), true);
  assert.equal(isBotCommand('.play believer'), true);
});

test('parsePairCommandArgs and resolveRenderPairingApiUrl parse phone, companionMode (wa vs business), custom 8-char/8-digit code, and URL safely', () => {
  const empty = parsePairCommandArgs('');
  assert.equal(empty.valid, false);

  const valid = parsePairCommandArgs('+92 300 1234567');
  assert.equal(valid.valid, true);
  assert.equal(valid.phone, '923001234567');
  assert.equal(valid.customCode, undefined);
  assert.equal(valid.companionMode, undefined);

  const validWa = parsePairCommandArgs('923001234567 wa');
  assert.equal(validWa.valid, true);
  assert.equal(validWa.phone, '923001234567');
  assert.equal(validWa.companionMode, 'android');
  assert.equal(validWa.customCode, undefined);

  const validBusiness = parsePairCommandArgs('923001234567 business');
  assert.equal(validBusiness.valid, true);
  assert.equal(validBusiness.phone, '923001234567');
  assert.equal(validBusiness.companionMode, 'smb_android');
  assert.equal(validBusiness.customCode, undefined);

  const validBusinessWithCustom = parsePairCommandArgs('923001234567 business MRAL1V1P');
  assert.equal(validBusinessWithCustom.valid, true);
  assert.equal(validBusinessWithCustom.phone, '923001234567');
  assert.equal(validBusinessWithCustom.companionMode, 'smb_android');
  assert.equal(validBusinessWithCustom.customCode, 'MRAL1V1P');

  const validWaWithCustomSuffix = parsePairCommandArgs('923001234567 MRAL1V1P simple');
  assert.equal(validWaWithCustomSuffix.valid, true);
  assert.equal(validWaWithCustomSuffix.phone, '923001234567');
  assert.equal(validWaWithCustomSuffix.companionMode, 'android');
  assert.equal(validWaWithCustomSuffix.customCode, 'MRAL1V1P');

  const modeOnlyWa = parsePairCommandArgs('wa');
  assert.equal(modeOnlyWa.valid, false);
  assert.equal(modeOnlyWa.companionMode, 'android');

  const modeOnlyBiz = parsePairCommandArgs('business');
  assert.equal(modeOnlyBiz.valid, false);
  assert.equal(modeOnlyBiz.companionMode, 'smb_android');

  assert.equal(parsePairCompanionModeToken('whatsapp'), 'android');
  assert.equal(parsePairCompanionModeToken('smb'), 'smb_android');

  const validSpacedUs = parsePairCommandArgs('+1 234 567 8901');
  assert.equal(validSpacedUs.valid, true);
  assert.equal(validSpacedUs.phone, '12345678901');
  assert.equal(validSpacedUs.customCode, undefined);

  const validCustom = parsePairCommandArgs('923001234567 MRAL1V1P');
  assert.equal(validCustom.valid, true);
  assert.equal(validCustom.phone, '923001234567');
  assert.equal(validCustom.customCode, 'MRAL1V1P');

  const valid8Digits = parsePairCommandArgs('923001234567 12345678');
  assert.equal(valid8Digits.valid, true);
  assert.equal(valid8Digits.phone, '923001234567');
  assert.equal(valid8Digits.customCode, '12345678');

  const validHyphen8Digits = parsePairCommandArgs('923001234567 1234-5678');
  assert.equal(validHyphen8Digits.valid, true);
  assert.equal(validHyphen8Digits.phone, '923001234567');
  assert.equal(validHyphen8Digits.customCode, '12345678');

  const validSplit4x4 = parsePairCommandArgs('923001234567 1234 5678');
  assert.equal(validSplit4x4.valid, true);
  assert.equal(validSplit4x4.phone, '923001234567');
  assert.equal(validSplit4x4.customCode, '12345678');

  const validComma = parsePairCommandArgs('923001234567, ALIXMD24');
  assert.equal(validComma.valid, true);
  assert.equal(validComma.phone, '923001234567');
  assert.equal(validComma.customCode, 'AL1XMD24');
  assert.equal(validComma.rawCustomCode, 'ALIXMD24');

  const validSpacedPhoneWithCustom = parsePairCommandArgs('+92 300 1234567 87654321');
  assert.equal(validSpacedPhoneWithCustom.valid, true);
  assert.equal(validSpacedPhoneWithCustom.phone, '923001234567');
  assert.equal(validSpacedPhoneWithCustom.customCode, '87654321');

  const tooShortCustom = parsePairCommandArgs('923001234567 12345');
  assert.equal(tooShortCustom.valid, false);
  assert.ok(tooShortCustom.error?.includes('8'));

  const tooLongCustom = parsePairCommandArgs('923001234567 123456789');
  assert.equal(tooLongCustom.valid, false);
  assert.ok(tooLongCustom.error?.includes('8'));

  const selectionMsg = formatPairAppSelectionMessage({
    phone: '923001234567',
    prefix: '.',
    botName: 'MR ALI MD',
    customCode: 'MRAL1V1P',
  });
  assert.ok(selectionMsg.includes('Step 1 of 2'));
  assert.ok(selectionMsg.includes('.pair 923001234567 wa MRAL1V1P'));
  assert.ok(selectionMsg.includes('.pair 923001234567 business MRAL1V1P'));
  assert.ok(selectionMsg.includes('Reply with 1 or 2'));

  const codeMsgBiz = formatPairCodeMessage({
    phone: '923001234567',
    rawCode: 'MRAL1V1P',
    companionMode: 'smb_android',
    portalUrl: 'https://alixbot.site/pair/darkprince',
  });
  assert.ok(codeMsgBiz.includes('WhatsApp Business'));
  assert.ok(codeMsgBiz.includes('https://alixbot.site/pair/darkprince'));
  assert.ok(codeMsgBiz.includes('Copy the standalone code message sent right below'));
  assert.ok(codeMsgBiz.includes('Powered by'));

  const codeMsgInteractive = formatPairCodeMessage({
    phone: '923001234567',
    rawCode: 'MRAL1V1P',
    ownerName: 'darkprince',
    companionMode: 'android',
    portalUrl: 'https://alixbot.site/pair/darkprince',
    omitFooter: true,
  });
  assert.ok(codeMsgInteractive.includes('Tap *Copy Code* button'));
  assert.ok(!codeMsgInteractive.includes('Powered by *darkprince*'));
  assert.ok(!codeMsgInteractive.includes('https://alixbot.site/pair/darkprince'));

  const step1 = buildPairStep1InteractiveOptions({
    phone: '923001234567',
    prefix: '.',
    botName: 'DARKPRINCE MD',
    ownerName: 'darkprince',
    customCode: 'AL1XMD24',
    buttonCodeToken: 'AL1XMD24',
  });
  assert.equal(step1.buttons.length, 2);
  assert.equal(step1.buttons[0].name, 'quick_reply');
  assert.equal(JSON.parse(step1.buttons[0].buttonParamsJson).id, '.pair 923001234567 wa AL1XMD24');
  assert.equal(JSON.parse(step1.buttons[1].buttonParamsJson).id, '.pair 923001234567 business AL1XMD24');

  const step2 = buildPairStep2InteractiveOptions({
    phone: '263789016433',
    rawCode: 'AL1XMD24',
    expiresIn: 120,
    botName: 'DARKPRINCE MD',
    ownerName: 'darkprince',
    isCustomCode: true,
    companionMode: 'android',
    portalUrl: 'https://alixbot.site/pair/darkprince',
  });
  assert.equal(step2.formattedDisplay, 'AL1X-MD24');
  assert.equal(step2.buttons.length, 2);
  assert.equal(step2.buttons[0].name, 'cta_copy');
  assert.deepEqual(JSON.parse(step2.buttons[0].buttonParamsJson), {
    display_text: '📋 Copy Code (AL1X-MD24)',
    id: 'copy_AL1XMD24',
    copy_code: 'AL1XMD24',
  });
  assert.equal(step2.buttons[1].name, 'cta_url');
  assert.deepEqual(JSON.parse(step2.buttons[1].buttonParamsJson), {
    display_text: '🌐 Open Pairing Portal',
    url: 'https://alixbot.site/pair/darkprince',
    merchant_url: 'https://alixbot.site/pair/darkprince',
  });
  assert.ok(step2.readySummaryText.includes('AL1X-MD24'));
  assert.ok(step2.readySummaryText.includes('https://alixbot.site/pair/darkprince'));

  assert.equal(resolvePendingPairModeReply('1'), 'wa');
  assert.equal(resolvePendingPairModeReply('wa'), 'wa');
  assert.equal(resolvePendingPairModeReply('WhatsApp'), 'wa');
  assert.equal(resolvePendingPairModeReply('2'), 'business');
  assert.equal(resolvePendingPairModeReply('business'), 'business');
  assert.equal(resolvePendingPairModeReply('wa business'), 'business');
  assert.equal(resolvePendingPairModeReply('hello world'), null);

  assert.equal(
    resolveRenderPairingApiUrl({ keep_alive_url: 'http://localhost:3000' }, ''),
    'https://aligillani-mdbot-50e58574e195.herokuapp.com/api/pair/code'
  );
  assert.equal(
    resolveRenderPairingApiUrl({ keep_alive_url: 'https://aligillani-mdbot-50e58574e195.herokuapp.com' }, ''),
    'https://aligillani-mdbot-50e58574e195.herokuapp.com/api/pair/code'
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

test('handleCommand responds to .menu, .swipemenu, .pair, .menu <section|cmd>, folder catalog hints, and custom plugins', async () => {
  const menuRes = handleCommand('.menu', { senderName: 'Ali', customCommands: [] });
  assert.ok(menuRes?.includes('Hello, *Ali*!'));
  assert.ok(menuRes?.includes('General'));
  assert.ok(menuRes?.includes('10 Categories'));
  assert.equal(menuRes?.includes('google.com/search?q=mr+ali+md'), false);
  assert.ok(menuRes?.includes('╭───〔'));

  const swipeRes = handleCommand('.swipemenu', { senderName: 'Ali', customCommands: [] });
  assert.ok(swipeRes?.includes('Hello, *Ali*!'));
  assert.ok(swipeRes?.includes('.swipemenu'));

  const pairUsageRes = handleCommand('.pair', { senderName: 'Ali', customCommands: [] });
  assert.ok(pairUsageRes?.includes('PAIRING'));
  assert.ok(pairUsageRes?.includes('.pair 923001234567'));

  const pairRunRes = handleCommand('.pair 923001234567', { senderName: 'Ali', customCommands: [] });
  assert.ok(pairRunRes?.includes('+923001234567'));
  assert.ok(pairRunRes?.includes('Step 1 of 2'));

  const pairWaRes = handleCommand('.pair 923001234567 wa', { senderName: 'Ali', customCommands: [] });
  assert.ok(pairWaRes?.includes('+923001234567'));
  assert.ok(pairWaRes?.includes('WhatsApp (Simple)'));

  const pairBizRes = handleCommand('.pair 923001234567 business', { senderName: 'Ali', customCommands: [] });
  assert.ok(pairBizRes?.includes('+923001234567'));
  assert.ok(pairBizRes?.includes('WhatsApp Business'));

  const menuKickHelp = handleCommand('.menu kick', { senderName: 'Ali', customCommands: [] });
  assert.ok(menuKickHelp?.includes('.kick'));
  assert.ok(menuKickHelp?.includes('Group'));

  // Without a live socket, recognized folder commands describe their usage; unknown commands report not recognized
  const calcDesc = handleCommand('.calc 2+2', { customCommands: [] });
  assert.ok(calcDesc?.includes('.calc'));

  const unknownRes = String(await handleCommand('.nonexistentcmdxyz123', { customCommands: [] }));
  assert.ok(unknownRes.includes('not recognized'));

  // Non-commands return null
  assert.equal(handleCommand('hello there'), null);
});

test('formatUptime formats seconds correctly', () => {
  assert.equal(formatUptime(45), '45s');
  assert.equal(formatUptime(125), '2m 5s');
  assert.equal(formatUptime(3665), '1h 1m 5s');
});

test('handleCommand supports dynamic custom commands and disabled overrides', () => {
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
  assert.ok(resDisabled?.includes('disabled'));
});

test('getCategorySubmenuMessage renders all 10 categories cleanly with Key Commands, thematic sub-groups, and VIP commands under WhatsApp limits', () => {
  const rendered = getCategorySubmenuMessage('General', 'Ali', [], {
    prefix: '.',
    botName: 'ALI-MD BOT',
    uptime: '5h',
  });
  assert.ok(rendered.includes('GENERAL'));
  assert.ok(rendered.includes('Hello, *Ali*!'));
  assert.ok(rendered.includes('⭐ KEY COMMANDS & USAGE'));
  assert.ok(rendered.includes('CORE & STICKERS'));
  assert.ok(rendered.includes('.menu'));
  assert.ok(rendered.includes('.swipemenu'));
  assert.ok(rendered.includes('.ping'));

  const ownerRendered = getCategorySubmenuMessage('Owner', 'Ali', [], {
    prefix: '.',
    botName: 'ALI-MD BOT',
    uptime: '5h',
  });
  assert.ok(ownerRendered.includes('VIP AUTOMATION & PRIVACY'));
  assert.ok(ownerRendered.includes('BOT MODE & SETUP'));
  for (const vip of ['.autoreact', '.antiedit', '.afk', '.autovv', '.autoread', '.mybot', '.public', '.private']) {
    assert.ok(ownerRendered.includes(vip), `Expected ${vip} in Owner menu`);
  }

  for (const sec of FEI_MENU_SECTIONS) {
    const out = getCategorySubmenuMessage(sec.key, 'Ali', [], {
      prefix: '.',
      botName: 'ALI-MD BOT',
      uptime: '5h',
    });
    assert.ok(out.includes('⭐ KEY COMMANDS & USAGE'), `Expected Key Commands section in ${sec.key}`);
    assert.ok(out.length < 3800, `Expected compact ${sec.key} submenu under 3800 chars, got ${out.length}`);
  }

  const swipeCards = buildUniformSwipeMenuCards({ prefix: '.', ownerName: 'MR ALI MD', customCommands: [] });
  const ownerCard = swipeCards.find((c) => c.primarySectionKey === 'Owner')!;
  const dlCard = swipeCards.find((c) => c.primarySectionKey === 'Download')!;
  assert.ok(ownerCard.bodyText.includes('.autoreact') || ownerCard.bodyText.includes('.mybot'));
  assert.ok(dlCard.bodyText.includes('.autodl') || dlCard.bodyText.includes('.autotiktok') || dlCard.bodyText.includes('.song'));
});

test('resolveIncomingCommand resolves menu, swipemenu, pair, mnu_* buttons, and folder commands', () => {
  assert.equal(resolveIncomingCommand('.menu'), '.menu');
  assert.equal(resolveIncomingCommand('۔menu'), '.menu');
  assert.equal(resolveIncomingCommand('menu'), '.menu');
  assert.equal(resolveIncomingCommand('allmenu'), '.menu');
  assert.equal(resolveIncomingCommand('mnu_ai'), '.menu ai');
  assert.equal(resolveIncomingCommand('mnu_home'), '.menu');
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

test('Strict custom prefix: changing . -> , -> ! immediately disables old prefixes across all command matchers', () => {
  // When active prefix is ',' -> ',' works, '.' and '!' MUST NOT work
  assert.equal(isBotCommand(',menu', ','), true);
  assert.equal(isBotCommand(',ping', ','), true);
  assert.equal(isBotCommand(',calc 2+2', ','), true);
  assert.equal(isMenuCommand(',menu', ','), true);
  assert.equal(isMenuOverviewQuery(',menu', ','), true);
  assert.equal(isSwipeCarouselCommand(',swipemenu', ','), true);
  assert.equal(isSwipeCarouselCommand(',swipe menu', ','), true);
  assert.equal(isPairCommand(',pair 923001234567', ','), true);
  assert.equal(resolveIncomingCommand(',calc 2+2', ','), ',calc 2+2');
  assert.ok(handleCommand(',calc 2+2', { prefixOverride: ',', customCommands: [] })?.includes(',calc'));

  assert.equal(isBotCommand('.menu', ','), false);
  assert.equal(isBotCommand('۔menu', ','), false);
  assert.equal(isBotCommand('.ping', ','), false);
  assert.equal(isBotCommand('.calc 2+2', ','), false);
  assert.equal(isMenuCommand('.menu', ','), false);
  assert.equal(isMenuOverviewQuery('.menu', ','), false);
  assert.equal(isSwipeCarouselCommand('.swipemenu', ','), false);
  assert.equal(isSwipeCarouselCommand('.swipe menu', ','), false);
  assert.equal(isPairCommand('.pair 923001234567', ','), false);
  assert.equal(resolveIncomingCommand('.menu', ','), null);
  assert.equal(resolveIncomingCommand('.calc 2+2', ','), null);
  assert.equal(handleCommand('.menu', { prefixOverride: ',', customCommands: [] }), null);
  assert.equal(handleCommand('.calc 2+2', { prefixOverride: ',', customCommands: [] }), null);

  // When active prefix changes again to '!' -> ONLY '!' works; BOTH '.' AND ',' MUST NOT work
  assert.equal(isBotCommand('!menu', '!'), true);
  assert.equal(isBotCommand('!calc 2+2', '!'), true);
  assert.equal(isMenuCommand('!menu', '!'), true);
  assert.equal(isPairCommand('!pair 923001234567', '!'), true);
  assert.ok(handleCommand('!calc 2+2', { prefixOverride: '!', customCommands: [] })?.includes('!calc'));

  for (const rejected of ['.menu', '.ping', '.pair 923001234567', '.swipemenu', ',menu', ',ping', ',pair 923001234567', ',swipemenu', ',calc 2+2']) {
    assert.equal(isBotCommand(rejected, '!'), false, `Expected "${rejected}" to be rejected under prefix "!"`);
    assert.equal(isMenuCommand(rejected, '!'), false, `Expected "${rejected}" not to match menu under prefix "!"`);
    assert.equal(isPairCommand(rejected, '!'), false, `Expected "${rejected}" not to match pair under prefix "!"`);
    assert.equal(isSwipeCarouselCommand(rejected, '!'), false, `Expected "${rejected}" not to match swipemenu under prefix "!"`);
    assert.equal(handleCommand(rejected, { prefixOverride: '!', customCommands: [] }), null, `Expected handleCommand("${rejected}") to return null under prefix "!"`);
  }

  // Interactive WhatsApp buttons still work cleanly and map onto the active prefix
  assert.equal(resolveIncomingCommand('📋 Main Menu', '!'), '!menu');
  assert.equal(resolveIncomingCommand('mnu_ai', '!'), '!menu ai');
  assert.equal(resolveIncomingCommand('⚡ Open General', ','), ',menu 1');
  assert.equal(resolveIncomingCommand('⚡ Open AI', ','), ',menu ai');
});

test('buildUniformSwipeMenuCards renders 10 uniform-height cards matching all 10 categories 1-to-1 and covering all 1,231 commands', () => {
  const cards = buildUniformSwipeMenuCards({
    prefix: '.',
    ownerName: 'MR ALI MD',
    customCommands: [],
  });

  assert.equal(cards.length, 10);
  const expectedLineCount = cards[0].formattedLines.length;
  const expectedBodyLines = cards[0].bodyText.split('\n').length;

  for (const card of cards) {
    assert.equal(card.totalCards, 10);
    assert.equal(card.formattedLines.length, expectedLineCount);
    assert.equal(card.bodyText.split('\n').length, expectedBodyLines);
    assert.ok(card.buttonId.startsWith('.menu'));
    assert.ok(resolveIncomingCommand(card.buttonLabel, '.'));
  }

  const totalCommandsInCards = cards.reduce((acc, c) => acc + c.commands.length, 0);
  assert.equal(totalCommandsInCards, 1233);
  assert.equal(resolveSectionFromMenuQuery('.menu 1', '.'), 'General');
  assert.equal(resolveSectionFromMenuQuery('.menu admin', '.'), 'Group');
  assert.equal(resolveSectionFromMenuQuery('.menu utility', '.'), 'General');
  assert.equal(resolveSectionFromMenuQuery('mnu_ai', '.'), 'AI');

  const packed = packCommandsIntoCompactLines(['menu', 'swipemenu', 'pair'], '.');
  assert.ok(packed.length >= 1);

  const allMenuText = String(handleCommand('.menu all', { senderName: 'Ali', customCommands: [] }) || '');
  const chunks = allMenuText.split('\n\n---\n\n');
  assert.ok(chunks.length >= 3, `Expected .menu all to split into safe chunks, got ${chunks.length}`);
  for (const chunk of chunks) {
    assert.ok(chunk.length <= 3700, `Expected .menu all chunk <= 3700 chars, got ${chunk.length}`);
  }
  for (const sec of FEI_MENU_SECTIONS) {
    assert.ok(allMenuText.includes(sec.key.toUpperCase()), `Expected ${sec.key} in .menu all`);
  }
  for (const vip of ['.autoreact', '.antiedit', '.afk', '.autovv', '.autodl', '.autotiktok', '.mybot', '.gctime', '.antibadword', '.antisticker']) {
    assert.ok(allMenuText.includes(vip), `Expected ${vip} in .menu all`);
  }
});

test('shouldSendMenuGooglePromo and buildMenuGooglePromoMessage produce VIP follow-up after .menu only', () => {
  assert.equal(shouldSendMenuGooglePromo('.menu', '.'), true);
  assert.equal(shouldSendMenuGooglePromo('.MENU', '.'), true);
  assert.equal(shouldSendMenuGooglePromo('۔menu', '.'), true);
  assert.equal(shouldSendMenuGooglePromo('menu', '.'), true);
  assert.equal(shouldSendMenuGooglePromo('.allmenu', '.'), true);
  assert.equal(shouldSendMenuGooglePromo('!menu', '!'), true);

  assert.equal(shouldSendMenuGooglePromo('.menu 1', '.'), false);
  assert.equal(shouldSendMenuGooglePromo('.menu kick', '.'), false);
  assert.equal(shouldSendMenuGooglePromo('.swipemenu', '.'), false);
  assert.equal(shouldSendMenuGooglePromo('.ping', '.'), false);
  assert.equal(shouldSendMenuGooglePromo('.menu', ','), false);

  const promo = buildMenuGooglePromoMessage('MR ALI MD');
  assert.ok(promo.includes('Search on Google'), 'Promo should include Search on Google heading');
  assert.ok(promo.includes('MR ALI MD'), 'Promo should include bot name');
  assert.ok(
    promo.includes('https://whatsapp.com/channel/0029Vb78kB48kyyJDcRGII1m'),
    'Promo should include the official WhatsApp channel link'
  );
  const menuText = getMenuMessage('Ali');
  assert.ok(
    menuText.includes('https://whatsapp.com/channel/0029Vb78kB48kyyJDcRGII1m'),
    'Menu message should include the official WhatsApp channel link'
  );
  assert.ok(
    promo.split('\n').some((line) => line.trim() === MENU_GOOGLE_SEARCH_URL),
    'Google Search URL should appear cleanly on its own line for clickable WhatsApp link preview'
  );
  assert.equal(MENU_GOOGLE_SEARCH_URL, 'https://www.google.com/search?q=Ali+Gillani+Bot');

  const payload = buildMenuGooglePromoPayload({
    botName: 'MR ALI MD',
    channelJid: '120363403978278535@newsletter',
    channelName: 'MR ALI MD Channel',
  });
  assert.equal(payload.text, promo);
  assert.equal(payload.linkPreview, null, 'Promo payload must set linkPreview: null to skip slow Baileys getUrlInfo scraping');
  assert.ok(payload.contextInfo);
  assert.equal(payload.contextInfo.isForwarded, true);
  assert.equal(payload.contextInfo.forwardingScore, 999);
  assert.equal(payload.contextInfo.forwardedNewsletterMessageInfo?.newsletterJid, '120363403978278535@newsletter');
  assert.equal(payload.contextInfo.forwardedNewsletterMessageInfo?.newsletterName, 'MR ALI MD Channel');

  const fallbackPayload = buildMenuGooglePromoPayload({ botName: 'MR ALI MD', channelJid: 'invalid-jid' });
  assert.equal(fallbackPayload.linkPreview, null);
  assert.equal(
    fallbackPayload.contextInfo?.forwardedNewsletterMessageInfo?.newsletterJid,
    '120363403978278535@newsletter'
  );

  const tenantPromoPayload = buildMenuGooglePromoPayload({
    botName: 'MY BOT',
    channelUrl: 'https://whatsapp.com/channel/0029VaTest123456',
    isTenantBrand: true,
  });
  assert.equal(tenantPromoPayload.linkPreview, null);
});

test('shouldAttachBannerToCommandReply skips banner image on unknown command, disabled, timeout, and error replies', () => {
  assert.equal(
    shouldAttachBannerToCommandReply(
      '⚠️ Command *.doesnotexist* not recognized.\nType *.menu* or *.swipemenu* to view available commands.'
    ),
    false
  );
  assert.equal(shouldAttachBannerToCommandReply('⚠️ Command *.test* is disabled.'), false);
  assert.equal(shouldAttachBannerToCommandReply('⏱️ Command *.yt* timed out. Please try again.'), false);
  assert.equal(shouldAttachBannerToCommandReply('❌ Failed to process request.'), false);
  assert.equal(shouldAttachBannerToCommandReply(''), false);

  assert.equal(shouldAttachBannerToCommandReply('🏓 *Pong!* Latency: 12ms'), true);
  assert.equal(shouldAttachBannerToCommandReply('👑 *MR ALI MD* — Bot Info'), true);
});

test('formatBotLocalTime and formatBotLocalDate render accurate Pakistan Standard Time (Asia/Karachi, UTC+5) regardless of UTC server clock', () => {
  // 2026-11-30T16:25:00Z is exactly 09:25 PM PKT on 30/11/2026
  const sampleUtc = new Date('2026-11-30T16:25:09Z');
  assert.equal(formatBotLocalTime(sampleUtc), '09:25 PM PKT');
  assert.equal(formatBotLocalTime(sampleUtc, { includeSeconds: true }), '09:25:09 PM PKT');
  assert.equal(formatBotLocalDate(sampleUtc), '30/11/2026');

  // Midnight rollover check: 2026-11-30T19:15:00Z is 12:15 AM PKT on 01/12/2026
  const rolloverUtc = new Date('2026-11-30T19:15:00Z');
  assert.equal(formatBotLocalTime(rolloverUtc), '12:15 AM PKT');
  assert.equal(formatBotLocalDate(rolloverUtc), '01/12/2026');

  // Unix seconds timestamp (WhatsApp messageTimestamp format) converts cleanly
  const unixSeconds = Math.floor(sampleUtc.getTime() / 1000);
  assert.equal(formatBotLocalTime(unixSeconds), '09:25 PM PKT');

  // Invalid timezone falls back gracefully to Asia/Karachi without throwing
  assert.equal(formatBotLocalTime(sampleUtc, { timeZone: 'Invalid/Timezone' }), '09:25 PM PKT');
});

test('extractSenderPhoneForPair and .pair auto-pair sender number when no number is written, or explicit number when written', () => {
  // 1) DM from another user
  assert.equal(
    extractSenderPhoneForPair({
      fromMe: false,
      remoteJid: '923112233445@s.whatsapp.net',
      senderJid: '923112233445@s.whatsapp.net',
    }),
    '923112233445'
  );

  // 2) DM with @lid remoteJid + remoteJidAlt phone JID
  assert.equal(
    extractSenderPhoneForPair({
      fromMe: false,
      remoteJid: '188429001234567@lid',
      remoteJidAlt: '923221112233@s.whatsapp.net',
      senderJid: '188429001234567@lid',
    }),
    '923221112233'
  );

  // 3) Group message from a participant (with LID participant + participantAlt)
  assert.equal(
    extractSenderPhoneForPair({
      fromMe: false,
      remoteJid: '120363011223344556@g.us',
      participant: '188429001234567@lid',
      participantAlt: '923339998877@s.whatsapp.net',
    }),
    '923339998877'
  );

  // 4) Message sent by the session owner (fromMe) inside someone else's DM uses the owner's own number
  assert.equal(
    extractSenderPhoneForPair({
      fromMe: true,
      remoteJid: '923112233445@s.whatsapp.net',
      sessionPhone: '923402748529',
    }),
    '923402748529'
  );

  // 5) Unresolved @lid never gets mistakenly treated as a phone number
  assert.equal(
    extractSenderPhoneForPair({
      fromMe: false,
      remoteJid: '188429001234567@lid',
      senderJid: '188429001234567@lid',
    }),
    null
  );

  // 6) `.pair` without number pairs the sender's own number; `.pair <number>` pairs the explicit number
  const selfPairRes = handleCommand('.pair', {
    senderName: 'Hamza',
    remoteJid: '923112233445@s.whatsapp.net',
    senderJid: '923112233445@s.whatsapp.net',
    customCommands: [],
  });
  assert.ok(selfPairRes?.includes('+923112233445'));

  const explicitPairRes = handleCommand('.pair 923009998877', {
    senderName: 'Hamza',
    remoteJid: '923112233445@s.whatsapp.net',
    senderJid: '923112233445@s.whatsapp.net',
    customCommands: [],
  });
  assert.ok(explicitPairRes?.includes('+923009998877'));
  assert.equal(explicitPairRes?.includes('+923112233445'), false);
});

test('parsePairCommandArgs and extractSenderPhoneForPair support worldwide country codes without forcing +92', () => {
  // Countries previously corrupted by +92 prefixing
  const qatar = parsePairCommandArgs('97455123456');
  assert.equal(qatar.valid, true);
  assert.equal(qatar.phone, '97455123456');

  const kenya = parsePairCommandArgs('254712345678 business');
  assert.equal(kenya.valid, true);
  assert.equal(kenya.phone, '254712345678');
  assert.equal(kenya.companionMode, 'smb_android');

  const afghan = parsePairCommandArgs('+93 70 123 4567 wa');
  assert.equal(afghan.valid, true);
  assert.equal(afghan.phone, '93701234567');
  assert.equal(afghan.companionMode, 'android');

  const germanySpaced = parsePairCommandArgs('+49 1512 3456 789');
  assert.equal(germanySpaced.valid, true);
  assert.equal(germanySpaced.phone, '4915123456789');

  const singapore = parsePairCommandArgs('6591234567');
  assert.equal(singapore.valid, true);
  assert.equal(singapore.phone, '6591234567');

  const ukTrunkZero = parsePairCommandArgs('+44 07911 123456');
  assert.equal(ukTrunkZero.valid, true);
  assert.equal(ukTrunkZero.phone, '447911123456');

  const uaeDoubleZero = parsePairCommandArgs('00971501234567');
  assert.equal(uaeDoubleZero.valid, true);
  assert.equal(uaeDoubleZero.phone, '971501234567');

  // Local number starting with 0 must return a helpful country-code error instead of forcing +92
  const leadingZero = parsePairCommandArgs('03001234567');
  assert.equal(leadingZero.valid, false);
  assert.ok(leadingZero.error?.toLowerCase().includes('country code'));

  // Auto-detect sender phone from non-Pakistan WhatsApp JIDs (never prepend 92!)
  assert.equal(
    extractSenderPhoneForPair({
      fromMe: false,
      remoteJid: '97455123456@s.whatsapp.net',
      senderJid: '97455123456@s.whatsapp.net',
    }),
    '97455123456'
  );
  assert.equal(
    extractSenderPhoneForPair({
      fromMe: false,
      remoteJid: '254712345678@s.whatsapp.net',
      senderJid: '254712345678@s.whatsapp.net',
    }),
    '254712345678'
  );
  assert.equal(
    extractSenderPhoneForPair({
      fromMe: false,
      remoteJid: '93701234567@s.whatsapp.net',
      senderJid: '93701234567@s.whatsapp.net',
    }),
    '93701234567'
  );

  // Full handleCommand `.pair` flow with foreign numbers
  const foreignPairRes = handleCommand('.pair 254712345678', {
    senderName: 'John',
    remoteJid: '254712345678@s.whatsapp.net',
    senderJid: '254712345678@s.whatsapp.net',
    customCommands: [],
  });
  assert.ok(foreignPairRes?.includes('+254712345678'));
  assert.equal(foreignPairRes?.includes('+92254'), false);
});

test('resolveEffectivePairCustomCode and .pair honor Admin Panel and Bot Creator custom pairing codes', () => {
  // 1) Admin Panel enabled -> applies Admin custom code (normalized to Crockford Base32)
  const fromAdmin = resolveEffectivePairCustomCode({
    adminSettings: {
      custom_pairing_code_enabled: 'true',
      custom_pairing_code: 'ALIXMD24',
    },
  });
  assert.equal(fromAdmin.isCustomCode, true);
  assert.equal(fromAdmin.customCode, 'AL1XMD24');

  // 2) Bot Creator custom code overrides Admin global custom code
  const fromSessionCreator = resolveEffectivePairCustomCode({
    sessionTenantBrand: { userId: 'u1', customPairingCode: 'SAQ1BV1P' },
    adminSettings: {
      custom_pairing_code_enabled: 'true',
      custom_pairing_code: 'AL1XMD24',
    },
  });
  assert.equal(fromSessionCreator.isCustomCode, true);
  assert.equal(fromSessionCreator.customCode, 'SAQ1BV1P');

  // 3) Target phone registered to another creator must NEVER leak that creator's custom code when pairing from the main bot
  const fromTargetCreator = resolveEffectivePairCustomCode({
    targetPhoneTenantBrand: { userId: 'u2', customPairingCode: 'WAQAR5AL' },
    adminSettings: {
      custom_pairing_code_enabled: 'false',
      custom_pairing_code: 'AL1XMD24',
    },
  });
  assert.equal(fromTargetCreator.isCustomCode, false);
  assert.equal(fromTargetCreator.customCode, undefined);

  // 4) Explicit code in `.pair <num> <code>` overrides Creator & Admin defaults
  const fromExplicit = resolveEffectivePairCustomCode({
    explicitCode: 'CUST1234',
    explicitRawCode: 'CUST1234',
    sessionTenantBrand: { userId: 'u1', customPairingCode: 'SAQ1BV1P' },
    adminSettings: {
      custom_pairing_code_enabled: 'true',
      custom_pairing_code: 'AL1XMD24',
    },
  });
  assert.equal(fromExplicit.isCustomCode, true);
  assert.equal(fromExplicit.customCode, 'CVST1234');

  // 5) Disabled Admin + no Creator code -> random dynamic (undefined)
  const randomMode = resolveEffectivePairCustomCode({
    adminSettings: {
      custom_pairing_code_enabled: 'false',
      custom_pairing_code: 'AL1XMD24',
    },
  });
  assert.equal(randomMode.isCustomCode, false);
  assert.equal(randomMode.customCode, undefined);

  // 6) handleCommand `.pair` carries Admin custom code in both Step 1 prompt & Step 2 confirmation
  const step1 = handleCommand('.pair 923001112233', {
    senderName: 'Ali',
    remoteJid: '923001112233@s.whatsapp.net',
    customCommands: [],
    settings: {
      custom_pairing_code_enabled: 'true',
      custom_pairing_code: 'MRAL1V1P',
    },
  });
  assert.ok(step1?.includes('MRAL-1V1P'), `Expected Step 1 to include Admin custom code, got:\n${step1}`);

  const step2 = handleCommand('.pair 923001112233 wa', {
    senderName: 'Ali',
    remoteJid: '923001112233@s.whatsapp.net',
    customCommands: [],
    settings: {
      custom_pairing_code_enabled: 'true',
      custom_pairing_code: 'MRAL1V1P',
    },
  });
  assert.ok(step2?.includes('MRAL-1V1P'), `Expected Step 2 to include Admin custom code, got:\n${step2}`);
});

test('parsePairCommandArgs handles spaced international chunks, 00 prefixes, bidi copy-paste, and Arabic/Urdu numerals', () => {
  const spaced00De = parsePairCommandArgs('0049 151234 56789');
  assert.equal(spaced00De.valid, true);
  assert.equal(spaced00De.phone, '4915123456789');

  const spaced00Bd = parsePairCommandArgs('00880 17123 45678');
  assert.equal(spaced00Bd.valid, true);
  assert.equal(spaced00Bd.phone, '8801712345678');

  const split8De = parsePairCommandArgs('+49 1512 34567890');
  assert.equal(split8De.valid, true);
  assert.equal(split8De.phone, '49151234567890');

  const bidiCopy = parsePairCommandArgs('\u202a+971 50 123 4567\u202c business');
  assert.equal(bidiCopy.valid, true);
  assert.equal(bidiCopy.phone, '971501234567');
  assert.equal(bidiCopy.companionMode, 'smb_android');

  const urduDigits = parsePairCommandArgs('+۹۲ ۳۰۰ ۱۲۳۴۵۶۷');
  assert.equal(urduDigits.valid, true);
  assert.equal(urduDigits.phone, '923001234567');

  const niue7Digits = parsePairCommandArgs('+683 4123');
  assert.equal(niue7Digits.valid, true);
  assert.equal(niue7Digits.phone, '6834123');
});
