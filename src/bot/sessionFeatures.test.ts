import test from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import {
  DEFAULT_SESSION_FEATURE_PREFS,
  normalizeSessionFeaturePrefs,
  validateCustomPrefix,
  validateCustomBotName,
  parseSessionFeatureCommand,
  containsProhibitedGroupLink,
  formatMyBotDashboard,
} from './sessionFeatures.ts';
import { generateMemberCard } from './welcomeCard.ts';

test('normalizeSessionFeaturePrefs returns safe defaults and sanitizes overrides', () => {
  const def = normalizeSessionFeaturePrefs(null);
  assert.deepEqual(def, DEFAULT_SESSION_FEATURE_PREFS);

  const custom = normalizeSessionFeaturePrefs({
    autoStatusView: true,
    autoStatusReact: true,
    autoStatusEmoji: '🔥',
    antiDelete: true,
    antiDeleteTarget: 'chat',
    antiCall: true,
    antiCallAction: 'block',
    alwaysOnline: true,
    autoTyping: true,
    autoRecord: false,
    customPrefix: '!',
    customBotName: 'HAMZA MD',
  });
  assert.equal(custom.autoStatusView, true);
  assert.equal(custom.autoStatusEmoji, '🔥');
  assert.equal(custom.antiDeleteTarget, 'chat');
  assert.equal(custom.antiCallAction, 'block');
  assert.equal(custom.customPrefix, '!');
  assert.equal(custom.customBotName, 'HAMZA MD');
});

test('validateCustomPrefix and validateCustomBotName enforce safe symbols and lengths', () => {
  assert.equal(validateCustomPrefix('!').valid, true);
  assert.equal(validateCustomPrefix('#').valid, true);
  assert.equal(validateCustomPrefix('/').valid, true);
  assert.equal(validateCustomPrefix('!!').valid, true);
  assert.equal(validateCustomPrefix('').valid, false);
  assert.equal(validateCustomPrefix('abc').valid, false);
  assert.equal(validateCustomPrefix('! !').valid, false);
  assert.equal(validateCustomPrefix('!!!!').valid, false);

  assert.equal(validateCustomBotName('HAMZA MD').valid, true);
  assert.equal(validateCustomBotName('A').valid, false);
  assert.equal(validateCustomBotName('X'.repeat(40)).valid, false);
});

test('parseSessionFeatureCommand matches all 6 pro feature commands across default and custom prefixes', () => {
  assert.equal(parseSessionFeatureCommand('.autostatus on').type, 'autostatus');
  assert.equal(parseSessionFeatureCommand('.autoview on').type, 'autostatus');
  assert.equal(parseSessionFeatureCommand('.autolike on').type, 'autostatus');
  assert.equal(parseSessionFeatureCommand('.ss').type, 'savestatus');
  assert.equal(parseSessionFeatureCommand('.save').type, 'savestatus');
  assert.equal(parseSessionFeatureCommand('.antidelete on').type, 'antidelete');
  assert.equal(parseSessionFeatureCommand('.antidelete dm').subCommand, 'dm');
  assert.equal(parseSessionFeatureCommand('.anticall block').type, 'anticall');
  assert.equal(parseSessionFeatureCommand('.alwaysonline on').type, 'alwaysonline');
  assert.equal(parseSessionFeatureCommand('.autotyping on').type, 'autotyping');
  assert.equal(parseSessionFeatureCommand('.autorecord on').type, 'autorecord');
  assert.equal(parseSessionFeatureCommand('.autotiktok off').type, 'autotiktok');
  assert.equal(parseSessionFeatureCommand('.autotiktok off').subCommand, 'off');
  assert.equal(parseSessionFeatureCommand('.att on').type, 'autotiktok');
  assert.equal(parseSessionFeatureCommand('.att dm').subCommand, 'dm');
  assert.equal(parseSessionFeatureCommand('.setprefix !').type, 'setprefix');
  assert.equal(parseSessionFeatureCommand('.setbotname HAMZA MD').rawArgs, 'HAMZA MD');
  assert.equal(parseSessionFeatureCommand('.mybot').type, 'mybot');

  // Strict custom prefix: changing '.' -> ',' immediately disables '.' for ALL feature commands (including setprefix)
  assert.equal(validateCustomPrefix(',').valid, true);
  assert.equal(parseSessionFeatureCommand(',antidelete on', ',').type, 'antidelete');
  assert.equal(parseSessionFeatureCommand(',autotiktok off', ',').type, 'autotiktok');
  assert.equal(parseSessionFeatureCommand(',ss', ',').type, 'savestatus');
  assert.equal(parseSessionFeatureCommand(',setprefix !', ',').type, 'setprefix');
  assert.equal(parseSessionFeatureCommand(',prefix !', ',').type, 'setprefix');
  assert.equal(parseSessionFeatureCommand(',prefix !', ',').rawArgs, '!');
  assert.equal(parseSessionFeatureCommand('.antidelete on', ',').matched, false);
  assert.equal(parseSessionFeatureCommand('.setprefix !', ',').matched, false);
  assert.equal(parseSessionFeatureCommand('.mybot', ',').matched, false);
  assert.equal(parseSessionFeatureCommand('.autotiktok off', ',').matched, false);

  // Changing prefix again ',' -> '!' immediately disables BOTH '.' AND ','
  assert.equal(parseSessionFeatureCommand('!setprefix #', '!').type, 'setprefix');
  assert.equal(parseSessionFeatureCommand('!resetprefix', '!').type, 'setprefix');
  assert.equal(parseSessionFeatureCommand('!resetprefix', '!').subCommand, 'reset');
  assert.equal(parseSessionFeatureCommand('!antidelete on', '!').type, 'antidelete');
  assert.equal(parseSessionFeatureCommand(',antidelete on', '!').matched, false);
  assert.equal(parseSessionFeatureCommand(',setprefix #', '!').matched, false);
  assert.equal(parseSessionFeatureCommand(',prefix #', '!').matched, false);
  assert.equal(parseSessionFeatureCommand('.setprefix .', '!').matched, false);
  assert.equal(parseSessionFeatureCommand('.antidelete on', '!').matched, false);

  // autoTiktok defaults to ON for new/legacy sessions, while explicit false is preserved
  assert.equal(normalizeSessionFeaturePrefs({}).autoTiktok, true);
  assert.equal(normalizeSessionFeaturePrefs({ autoTiktok: false }).autoTiktok, false);
  assert.equal(normalizeSessionFeaturePrefs({ autoTiktokScope: 'group' }).autoTiktokScope, 'group');
});

test('containsProhibitedGroupLink detects WhatsApp, Telegram, shortlinks, and social links without false positives', () => {
  assert.equal(containsProhibitedGroupLink('Join https://chat.whatsapp.com/ABC123xyz'), true);
  assert.equal(containsProhibitedGroupLink('Visit www.example.com now'), true);
  assert.equal(containsProhibitedGroupLink('DM wa.me/923001234567'), true);
  assert.equal(containsProhibitedGroupLink('Channel t.me/mychannel'), true);
  assert.equal(containsProhibitedGroupLink('Check bit.ly/promo123'), true);
  assert.equal(containsProhibitedGroupLink('Hello everyone how are you doing today?'), false);
  assert.equal(containsProhibitedGroupLink('Price is 2.5k rupees'), false);
});

test('formatMyBotDashboard renders active user configuration cleanly', () => {
  const card = formatMyBotDashboard({
    prefs: normalizeSessionFeaturePrefs({
      autoStatusView: true,
      antiDelete: true,
      antiCall: true,
      alwaysOnline: true,
      customPrefix: '!',
      customBotName: 'HAMZA MD',
    }),
    mode: 'public',
    effectivePrefix: '!',
    effectiveBotName: 'HAMZA MD',
    effectiveOwnerName: 'Hamza',
  });
  assert.ok(card.includes('HAMZA MD SETTINGS'));
  assert.ok(card.includes('PUBLIC'));
  assert.ok(card.includes('`!`'));
  assert.ok(card.includes('✅ ON'));
});

test('generateMemberCard outputs valid 960x420 PNG for welcome and goodbye with and without DP buffer', async () => {
  const welcomeNoDp = await generateMemberCard({
    type: 'welcome',
    memberName: 'Hamza <Dev> & Friends',
    memberPhone: '923001234567',
    groupName: 'MR ALI MD Official Group',
    memberCount: 42,
    botName: 'MR ALI MD',
    avatarBuffer: null,
  });
  assert.ok(Buffer.isBuffer(welcomeNoDp) && welcomeNoDp.length > 2000);
  const meta1 = await sharp(welcomeNoDp).metadata();
  assert.equal(meta1.format, 'png');
  assert.equal(meta1.width, 960);
  assert.equal(meta1.height, 420);

  // Create a tiny valid sample avatar image to test circular DP compositing
  const sampleAvatar = await sharp({
    create: { width: 120, height: 120, channels: 3, background: { r: 22, g: 163, b: 74 } },
  })
    .jpeg()
    .toBuffer();

  const goodbyeWithDp = await generateMemberCard({
    type: 'goodbye',
    memberName: 'Ali Khan',
    memberPhone: '923119876543',
    groupName: 'VIP Bot Testers',
    memberCount: 19,
    botName: 'HAMZA MD',
    avatarBuffer: sampleAvatar,
  });
  assert.ok(Buffer.isBuffer(goodbyeWithDp) && goodbyeWithDp.length > 2000);
  const meta2 = await sharp(goodbyeWithDp).metadata();
  assert.equal(meta2.format, 'png');
  assert.equal(meta2.width, 960);
  assert.equal(meta2.height, 420);
});

import {
  pickAutoReactEmoji,
  formatAfkDuration,
  applyAutoSocialDlCommandAction,
  parseGcTimeCommandArgs,
  AUTO_REACT_RANDOM_EMOJIS,
} from './sessionFeatures.ts';
import {
  cacheIncomingMessage,
  extractEditedMessageDetails,
  getPreviousTextForEditedMessage,
} from './messageCache.ts';

test('parseSessionFeatureCommand matches autodl, autovv, autoread, autoreact, antiedit, afk, and gctime', () => {
  assert.equal(parseSessionFeatureCommand('.autodl on').type, 'autodl');
  assert.equal(parseSessionFeatureCommand('.adl dm').type, 'autodl');
  assert.equal(parseSessionFeatureCommand('.adl dm').subCommand, 'dm');
  assert.equal(parseSessionFeatureCommand('.autovv on').type, 'autovv');
  assert.equal(parseSessionFeatureCommand('.antiviewonce chat').type, 'autovv');
  assert.equal(parseSessionFeatureCommand('.antiviewonce chat').subCommand, 'chat');
  assert.equal(parseSessionFeatureCommand('.autoread on').type, 'autoread');
  assert.equal(parseSessionFeatureCommand('.autoreact ❤️').type, 'autoreact');
  assert.equal(parseSessionFeatureCommand('.antiedit dm').type, 'antiedit');
  assert.equal(parseSessionFeatureCommand('.afk Eating dinner').type, 'afk');
  assert.equal(parseSessionFeatureCommand('.afk Eating dinner').rawArgs, 'Eating dinner');
  assert.equal(parseSessionFeatureCommand('.gctime close 23:00 open 07:00').type, 'gctime');
  assert.equal(parseSessionFeatureCommand('.gctime close 23:00 open 07:00').ownerOnly, false);

  // Respects custom prefix strictly
  assert.equal(parseSessionFeatureCommand(',autodl group', ',').type, 'autodl');
  assert.equal(parseSessionFeatureCommand('.autodl group', ',').matched, false);
  assert.equal(parseSessionFeatureCommand(',afk Busy now', ',').type, 'afk');
  assert.equal(parseSessionFeatureCommand('.afk Busy now', ',').matched, false);
});

test('applyAutoSocialDlCommandAction, pickAutoReactEmoji, formatAfkDuration, and parseGcTimeCommandArgs work accurately', () => {
  const t1 = applyAutoSocialDlCommandAction({ autoDl: true, autoDlScope: 'all' }, 'dm');
  assert.equal(t1.handled, true);
  assert.deepEqual(t1.patch, { autoDl: true, autoDlScope: 'dm' });

  const t2 = applyAutoSocialDlCommandAction({ autoDl: true, autoDlScope: 'dm' }, 'off');
  assert.equal(t2.handled, true);
  assert.deepEqual(t2.patch, { autoDl: false });

  assert.equal(pickAutoReactEmoji({ autoReactMode: 'fixed', autoReactEmoji: '🔥' }), '🔥');
  assert.ok(AUTO_REACT_RANDOM_EMOJIS.includes(pickAutoReactEmoji({ autoReactMode: 'random', autoReactEmoji: '❤️' })));

  assert.equal(formatAfkDuration(1000, 1000 + 65_000), '1m 5s');
  assert.equal(formatAfkDuration(1000, 1000 + 3660_000), '1h 1m');

  const gcDaily = parseGcTimeCommandArgs('close 23:00 open 07:00');
  assert.equal(gcDaily.action, 'daily_schedule');
  assert.equal(gcDaily.closeTime, '23:00');
  assert.equal(gcDaily.openTime, '07:00');

  const gcShort = parseGcTimeCommandArgs('22:30 06:30');
  assert.equal(gcShort.action, 'daily_schedule');
  assert.equal(gcShort.closeTime, '22:30');
  assert.equal(gcShort.openTime, '06:30');

  const gcTimerClose = parseGcTimeCommandArgs('close 30m');
  assert.equal(gcTimerClose.action, 'timer_close');
  assert.equal(gcTimerClose.durationMs, 30 * 60 * 1000);
  assert.equal(gcTimerClose.durationLabel, '30m');

  const gcTimerOpen = parseGcTimeCommandArgs('open 2h');
  assert.equal(gcTimerOpen.action, 'timer_open');
  assert.equal(gcTimerOpen.durationMs, 2 * 3600 * 1000);

  assert.equal(parseGcTimeCommandArgs('off').action, 'off');
  assert.equal(parseGcTimeCommandArgs('').action, 'status');
});

test('Anti-Edit cache preserves original text across protocolMessage, ephemeral nested edits, messages.update, and consecutive edits', () => {
  const remoteJid = '120363025999999999@g.us';
  const origMsgId = 'MSG_EDIT_TEST_101';

  // 1. Original message arrives
  cacheIncomingMessage({
    key: { id: origMsgId, remoteJid, fromMe: false, participant: '923001112233@s.whatsapp.net' },
    message: { conversation: 'Meeting is at 5 PM today' },
  });

  // 2. Edited message arrives via editedMessage.message.protocolMessage
  const editPacket = {
    key: { id: 'EDIT_PACKET_202', remoteJid, fromMe: false, participant: '923001112233@s.whatsapp.net' },
    message: {
      editedMessage: {
        message: {
          protocolMessage: {
            key: { id: origMsgId, remoteJid, fromMe: false },
            type: 14,
            editedMessage: {
              extendedTextMessage: { text: 'Meeting is at 8 PM tomorrow' },
            },
          },
        },
      },
    },
  };

  cacheIncomingMessage(editPacket);
  // Simulate messages.update also calling cacheIncomingMessage with key.id === origMsgId
  cacheIncomingMessage({
    key: { id: origMsgId, remoteJid, fromMe: false },
    message: {
      editedMessage: {
        message: {
          extendedTextMessage: { text: 'Meeting is at 8 PM tomorrow' },
        },
      },
    },
  });

  const parsedEdit = extractEditedMessageDetails(editPacket);
  assert.ok(parsedEdit);
  assert.equal(parsedEdit.isEdit, true);
  assert.equal(parsedEdit.originalMsgId, origMsgId);
  assert.equal(parsedEdit.newText, 'Meeting is at 8 PM tomorrow');

  const recoveredOriginal = getPreviousTextForEditedMessage(origMsgId, remoteJid, parsedEdit.newText);
  assert.equal(recoveredOriginal, 'Meeting is at 5 PM today');

  // 3. Nested ephemeral edit: editedMessage -> ephemeralMessage -> protocolMessage -> ephemeralMessage -> extendedTextMessage
  const ephemOrigId = 'MSG_EPHEM_EDIT_303';
  cacheIncomingMessage({
    key: { id: ephemOrigId, remoteJid, fromMe: true },
    message: {
      ephemeralMessage: {
        message: {
          extendedTextMessage: { text: 'Original ephemeral self message' },
        },
      },
    },
  });

  const ephemEditPacket = {
    key: { id: ephemOrigId, remoteJid, fromMe: true },
    message: {
      ephemeralMessage: {
        message: {
          editedMessage: {
            message: {
              ephemeralMessage: {
                message: {
                  protocolMessage: {
                    key: { id: ephemOrigId, remoteJid, fromMe: true },
                    type: 14,
                    editedMessage: {
                      ephemeralMessage: {
                        message: {
                          extendedTextMessage: { text: 'Edited ephemeral self message' },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
    },
  };

  cacheIncomingMessage(ephemEditPacket);
  const parsedEphem = extractEditedMessageDetails(ephemEditPacket);
  assert.ok(parsedEphem);
  assert.equal(parsedEphem.isEdit, true);
  assert.equal(parsedEphem.originalMsgId, ephemOrigId);
  assert.equal(parsedEphem.newText, 'Edited ephemeral self message');
  assert.equal(
    getPreviousTextForEditedMessage(ephemOrigId, remoteJid, parsedEphem.newText),
    'Original ephemeral self message'
  );

  // 4. Default antiEditTarget is 'chat' and supports 'dm' and 'both'
  assert.equal(normalizeSessionFeaturePrefs({}).antiEditTarget, 'chat');
  assert.equal(normalizeSessionFeaturePrefs({ antiEditTarget: 'dm' }).antiEditTarget, 'dm');
  assert.equal(normalizeSessionFeaturePrefs({ antiEditTarget: 'both' }).antiEditTarget, 'both');
});
