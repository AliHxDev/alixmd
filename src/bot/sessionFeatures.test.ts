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
  formatAutoStatusMenuMessage,
  parseToggleBooleanArg,
  extractAutoStatusReplyArg,
  isViewableStatusMessage,
  isOwnStatusBroadcast,
  buildStatusReadKeys,
  dispatchStatusViewReceipt,
  DEFAULT_STATUS_REPLY_TEXT,
  buildStatusReactCandidates,
  dispatchStatusReaction,
  buildStatusReplyTargets,
  dispatchStatusReply,
  resolvePresenceTargetJids,
  shouldTriggerPresenceForMessage,
  buildPresencePulseSequence,
  buildMessageReadKeys,
  applyAutoReplyCommandAction,
  findMatchingAutoReplyRule,
  formatAutoReplyMenuMessage,
  applyAntiBugCommandAction,
  inspectBugMessagePayload,
  evaluateBugBotBurst,
  isEligibleForBugBurstTracking,
  measureNonBinaryProtobufSize,
  parseBugTestCommandArgs,
  shouldInspectForAntiBug,
  buildAntiBugTestPayload,
  formatAntiBugMenuMessage,
  DEFAULT_VV_REACT_EMOJIS,
  normalizeEmojiForMatch,
  parseEmojiListInput,
  matchesViewOnceReactEmoji,
  applyAutoVvCommandAction,
  formatAutoVvMenuMessage,
  type BugBurstState,
} from './sessionFeatures.ts';
import {
  generateMemberCard,
  generateWelcomeCard,
  generateGoodbyeCard,
  VIP_CARD_WIDTH,
  VIP_CARD_HEIGHT,
  WELCOME_AVATAR_GEOMETRY,
  GOODBYE_AVATAR_GEOMETRY,
} from './welcomeCard.ts';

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

test('generateWelcomeCard and generateGoodbyeCard output 1200x520 PNGs with DP, monogram/crest fallback, and long-text resilience', async () => {
  const welcomeNoDp = await generateWelcomeCard({
    memberName: 'Hamza <Dev> & Friends',
    memberPhone: '923001234567',
    groupName: 'MR ALI MD Official VIP Developers & Automation Community Hub 2026',
    memberCount: 42,
    botName: 'ALI-MD BOT',
    avatarBuffer: null,
  });
  assert.ok(Buffer.isBuffer(welcomeNoDp) && welcomeNoDp.length > 5000);
  const meta1 = await sharp(welcomeNoDp).metadata();
  assert.equal(meta1.format, 'png');
  assert.equal(meta1.width, VIP_CARD_WIDTH);
  assert.equal(meta1.height, VIP_CARD_HEIGHT);
  assert.equal(meta1.width, 1200);
  assert.equal(meta1.height, 520);

  // Create a bright emerald/magenta sample avatar image to test circular DP compositing
  const sampleAvatar = await sharp({
    create: { width: 200, height: 200, channels: 3, background: { r: 230, g: 20, b: 190 } },
  })
    .jpeg()
    .toBuffer();

  const welcomeWithDp = await generateMemberCard({
    type: 'welcome',
    memberName: 'Muhammad Abdullah Al-Mansoor Official Extremely Long Name',
    memberPhone: '923001234567',
    groupName: 'Ali Gillani Bot Testing',
    memberCount: 56,
    botName: 'ALI-MD BOT',
    avatarBuffer: sampleAvatar,
  });
  const metaW = await sharp(welcomeWithDp).metadata();
  assert.equal(metaW.width, 1200);
  assert.equal(metaW.height, 520);

  const rawW = await sharp(welcomeWithDp).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const wIdx = (WELCOME_AVATAR_GEOMETRY.cy * rawW.info.width + WELCOME_AVATAR_GEOMETRY.cx) * rawW.info.channels;
  assert.ok(rawW.data[wIdx] > 180 && rawW.data[wIdx + 1] < 70 && rawW.data[wIdx + 2] > 140);

  const goodbyeWithDp = await generateGoodbyeCard({
    memberName: 'Ali Khan',
    memberPhone: '923119876543',
    groupName: 'VIP Bot Testers',
    memberCount: 19,
    botName: 'ALI-MD BOT',
    avatarBuffer: sampleAvatar,
  });
  assert.ok(Buffer.isBuffer(goodbyeWithDp) && goodbyeWithDp.length > 5000);
  const meta2 = await sharp(goodbyeWithDp).metadata();
  assert.equal(meta2.format, 'png');
  assert.equal(meta2.width, 1200);
  assert.equal(meta2.height, 520);

  const rawG = await sharp(goodbyeWithDp).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const gIdx = (GOODBYE_AVATAR_GEOMETRY.cy * rawG.info.width + GOODBYE_AVATAR_GEOMETRY.cx) * rawG.info.channels;
  assert.ok(rawG.data[gIdx] > 180 && rawG.data[gIdx + 1] < 70 && rawG.data[gIdx + 2] > 140);

  // Number-only + corrupt image buffer must fall back gracefully without crashing
  const corruptFallback = await generateGoodbyeCard({
    memberName: '@923451112223',
    memberPhone: '923451112223',
    groupName: 'Fallback Check',
    memberCount: 0,
    botName: '',
    avatarBuffer: Buffer.from('not-an-image-at-all'),
  });
  const meta3 = await sharp(corruptFallback).metadata();
  assert.equal(meta3.format, 'png');
  assert.equal(meta3.width, 1200);
  assert.equal(meta3.height, 520);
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
  assert.ok(AUTO_REACT_RANDOM_EMOJIS.length >= 60, 'Random emoji pool should contain plenty of emojis');
  assert.equal(
    new Set(AUTO_REACT_RANDOM_EMOJIS).size,
    AUTO_REACT_RANDOM_EMOJIS.length,
    'Random emoji pool should not contain duplicate emojis'
  );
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

  // 4. Default antiEdit & antiDelete are true with 'dm' target, and support explicit overrides
  assert.equal(normalizeSessionFeaturePrefs({}).antiEdit, true);
  assert.equal(normalizeSessionFeaturePrefs({ antiEdit: false }).antiEdit, false);
  assert.equal(normalizeSessionFeaturePrefs({}).antiEditTarget, 'dm');
  assert.equal(normalizeSessionFeaturePrefs({ antiEditTarget: 'chat' }).antiEditTarget, 'chat');
  assert.equal(normalizeSessionFeaturePrefs({ antiEditTarget: 'dm' }).antiEditTarget, 'dm');
  assert.equal(normalizeSessionFeaturePrefs({ antiEditTarget: 'both' }).antiEditTarget, 'both');
  assert.equal(normalizeSessionFeaturePrefs({}).antiDelete, true);
  assert.equal(normalizeSessionFeaturePrefs({}).antiDeleteTarget, 'dm');
  assert.equal(parseSessionFeatureCommand('.antiedir on').type, 'antiedit');
  assert.equal(parseSessionFeatureCommand('.antiedir on').subCommand, 'on');
});

import crypto from 'node:crypto';
import * as baileysModule from '@whiskeysockets/baileys';
import { registerKnownSessionJids } from './messageCache.ts';

test('Anti-Edit decrypts modern WhatsApp secretEncryptedMessage (MESSAGE_EDIT) in @lid and @s.whatsapp.net chats across consecutive edits', () => {
  const lidRemoteJid = '208353930309813@lid';
  const ownerPnJid = '923402748529@s.whatsapp.net';
  const origMsgId = '3EB0SECRETEDIT991';
  const messageSecret = crypto.randomBytes(32);

  registerKnownSessionJids([ownerPnJid, lidRemoteJid]);

  // 1. Original message arrives with 32-byte messageSecret inside messageContextInfo
  cacheIncomingMessage({
    key: { id: origMsgId, remoteJid: lidRemoteJid, fromMe: true },
    message: {
      extendedTextMessage: { text: 'Original secret message before edit' },
      messageContextInfo: { messageSecret },
    },
  });

  // Helper to encrypt a protobuf edit message using WhatsApp's SecretEncryptedMessage algorithm
  const protoMsg =
    (baileysModule as any).proto?.Message || (baileysModule as any).default?.proto?.Message;
  const encryptEditPayload = (newText: string, creatorJid: string, senderJid: string, useAad: boolean) => {
    const encoded = Buffer.from(
      protoMsg.encode(protoMsg.fromObject({ extendedTextMessage: { text: newText } })).finish()
    );
    const key0 = crypto.createHmac('sha256', Buffer.alloc(32)).update(messageSecret).digest();
    const sign = Buffer.concat([
      Buffer.from(origMsgId, 'utf8'),
      Buffer.from(creatorJid, 'utf8'),
      Buffer.from(senderJid, 'utf8'),
      Buffer.from('Message Edit', 'utf8'),
      Buffer.from([1]),
    ]);
    const encKey = crypto.createHmac('sha256', key0).update(sign).digest();
    const encIv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', encKey, encIv);
    if (useAad) {
      cipher.setAAD(Buffer.from(`${origMsgId}\u0000${senderJid}`, 'utf8'));
    }
    const encrypted = Buffer.concat([cipher.update(encoded), cipher.final()]);
    const tag = cipher.getAuthTag();
    return {
      encPayload: Buffer.concat([encrypted, tag]),
      encIv,
    };
  };

  // 2. First edit arrives wrapped in secretEncryptedMessage (signed with ownerPnJid while chat is lidRemoteJid)
  const firstEnc = encryptEditPayload('First encrypted edit text!', ownerPnJid, ownerPnJid, false);
  const firstEditMsg = {
    key: { id: '3EB0SECRETEDIT992', remoteJid: lidRemoteJid, fromMe: true },
    message: {
      secretEncryptedMessage: {
        targetMessageKey: { id: origMsgId, remoteJid: lidRemoteJid, fromMe: true },
        encPayload: firstEnc.encPayload,
        encIv: firstEnc.encIv,
        secretEncType: 2, // MESSAGE_EDIT
      },
    },
  };

  cacheIncomingMessage(firstEditMsg);
  const parsedFirst = extractEditedMessageDetails(firstEditMsg);
  assert.ok(parsedFirst);
  assert.equal(parsedFirst.isEdit, true);
  assert.equal(parsedFirst.originalMsgId, origMsgId);
  assert.equal(parsedFirst.newText, 'First encrypted edit text!');
  assert.equal(
    getPreviousTextForEditedMessage(origMsgId, lidRemoteJid, parsedFirst.newText),
    'Original secret message before edit'
  );

  // 3. Second edit of the same message arrives (signed with lidRemoteJid and non-empty AAD)
  const secondEnc = encryptEditPayload('Second encrypted edit text!', lidRemoteJid, lidRemoteJid, true);
  const secondEditMsg = {
    key: { id: '3EB0SECRETEDIT993', remoteJid: lidRemoteJid, fromMe: true },
    message: {
      editedMessage: {
        message: {
          secretEncryptedMessage: {
            targetMessageKey: { id: origMsgId, remoteJid: lidRemoteJid, fromMe: true },
            encPayload: secondEnc.encPayload,
            encIv: secondEnc.encIv,
            secretEncType: 2,
          },
        },
      },
    },
  };

  cacheIncomingMessage(secondEditMsg);
  const parsedSecond = extractEditedMessageDetails(secondEditMsg);
  assert.ok(parsedSecond);
  assert.equal(parsedSecond.isEdit, true);
  assert.equal(parsedSecond.originalMsgId, origMsgId);
  assert.equal(parsedSecond.newText, 'Second encrypted edit text!');
  assert.equal(
    getPreviousTextForEditedMessage(origMsgId, lidRemoteJid, parsedSecond.newText),
    'First encrypted edit text!'
  );
});

import {
  applyAutoReactCommandAction,
  shouldAutoReactToMessage,
} from './sessionFeatures.ts';

test('applyAutoReactCommandAction supports all subcommands cleanly and never turns autoReact off on typos', () => {
  const base = normalizeSessionFeaturePrefs({ autoReact: false });

  // Status check when empty or explicit status keyword
  assert.equal(applyAutoReactCommandAction(base, '').action, 'status');
  assert.equal(applyAutoReactCommandAction(base, 'status').action, 'status');

  // Enable variations
  assert.deepEqual(applyAutoReactCommandAction(base, 'on'), {
    action: 'update',
    patch: { autoReact: true },
  });
  assert.deepEqual(applyAutoReactCommandAction(base, 'enable dm'), {
    action: 'update',
    patch: { autoReact: true, autoReactScope: 'dm' },
  });
  assert.deepEqual(applyAutoReactCommandAction(base, 'on group'), {
    action: 'update',
    patch: { autoReact: true, autoReactScope: 'group' },
  });
  assert.deepEqual(applyAutoReactCommandAction(base, 'on 🔥'), {
    action: 'update',
    patch: { autoReact: true, autoReactMode: 'fixed', autoReactEmoji: '🔥' },
  });

  // Scope and target shortcuts
  assert.deepEqual(applyAutoReactCommandAction(base, 'dm'), {
    action: 'update',
    patch: { autoReact: true, autoReactScope: 'dm' },
  });
  assert.deepEqual(applyAutoReactCommandAction(base, 'group'), {
    action: 'update',
    patch: { autoReact: true, autoReactScope: 'group' },
  });
  assert.deepEqual(applyAutoReactCommandAction(base, 'set all'), {
    action: 'update',
    patch: { autoReact: true, autoReactScope: 'all', autoReactTarget: 'all' },
  });
  assert.deepEqual(applyAutoReactCommandAction(base, 'set bot'), {
    action: 'update',
    patch: { autoReact: true, autoReactTarget: 'bot' },
  });

  // Fixed emoji & random mode
  assert.deepEqual(applyAutoReactCommandAction(base, '❤️'), {
    action: 'update',
    patch: { autoReact: true, autoReactMode: 'fixed', autoReactEmoji: '❤️' },
  });
  assert.deepEqual(applyAutoReactCommandAction(base, 'emoji 🚀'), {
    action: 'update',
    patch: { autoReact: true, autoReactMode: 'fixed', autoReactEmoji: '🚀' },
  });
  assert.deepEqual(applyAutoReactCommandAction(base, 'random'), {
    action: 'update',
    patch: { autoReact: true, autoReactMode: 'random' },
  });

  // Disable variations
  assert.deepEqual(applyAutoReactCommandAction({ ...base, autoReact: true }, 'off'), {
    action: 'update',
    patch: { autoReact: false },
  });
  assert.deepEqual(applyAutoReactCommandAction({ ...base, autoReact: true }, 'disable'), {
    action: 'update',
    patch: { autoReact: false },
  });

  // Unknown alphanumeric args must return invalid (never disable autoReact)
  assert.deepEqual(applyAutoReactCommandAction({ ...base, autoReact: true }, 'typoarg'), {
    action: 'invalid',
  });
  assert.deepEqual(applyAutoReactCommandAction({ ...base, autoReact: true }, 'set unknown'), {
    action: 'invalid',
  });
});

test('shouldAutoReactToMessage enforces enabled flag, DM/group scope, and all/bot target filters', () => {
  const dmJid = '923001234567@s.whatsapp.net';
  const lidJid = '208353930309813@lid';
  const groupJid = '120363025999999999@g.us';

  assert.equal(
    shouldAutoReactToMessage({ autoReact: false, autoReactScope: 'all', autoReactTarget: 'all' }, dmJid, true),
    false
  );
  assert.equal(
    shouldAutoReactToMessage({ autoReact: true, autoReactScope: 'all', autoReactTarget: 'all' }, lidJid, false),
    true
  );
  assert.equal(
    shouldAutoReactToMessage({ autoReact: true, autoReactScope: 'dm', autoReactTarget: 'all' }, groupJid, false),
    false
  );
  assert.equal(
    shouldAutoReactToMessage({ autoReact: true, autoReactScope: 'dm', autoReactTarget: 'all' }, lidJid, false),
    true
  );
  assert.equal(
    shouldAutoReactToMessage({ autoReact: true, autoReactScope: 'group', autoReactTarget: 'all' }, dmJid, false),
    false
  );
  assert.equal(
    shouldAutoReactToMessage({ autoReact: true, autoReactScope: 'group', autoReactTarget: 'all' }, groupJid, false),
    true
  );
  assert.equal(
    shouldAutoReactToMessage({ autoReact: true, autoReactScope: 'all', autoReactTarget: 'bot' }, dmJid, false),
    false
  );
  assert.equal(
    shouldAutoReactToMessage({ autoReact: true, autoReactScope: 'all', autoReactTarget: 'bot' }, dmJid, true),
    true
  );
});

test('autoseen command parsing, status read keys, and autotyping presence helpers work reliably', () => {
  // .autoseen must route to the live sessionFeatures autostatus/view handler
  const seenOn = parseSessionFeatureCommand('.autoseen on');
  assert.equal(seenOn.matched, true);
  assert.equal(seenOn.type, 'autostatus');
  assert.equal(seenOn.subCommand, 'view');
  assert.deepEqual(seenOn.args, ['view', 'on']);

  const seenStatus = parseSessionFeatureCommand('.autoseen');
  assert.equal(seenStatus.matched, true);
  assert.equal(seenStatus.type, 'autostatus');
  assert.deepEqual(seenStatus.args, ['view']);

  assert.equal(parseSessionFeatureCommand('.autotype on').type, 'autotyping');
  assert.equal(parseToggleBooleanArg('on'), true);
  assert.equal(parseToggleBooleanArg('enable'), true);
  assert.equal(parseToggleBooleanArg('off'), false);
  assert.equal(parseToggleBooleanArg('disable'), false);
  assert.equal(parseToggleBooleanArg(''), null);

  // Viewable status detection supports audio & wrapped statuses while rejecting revokes
  assert.equal(
    isViewableStatusMessage({
      key: { remoteJid: 'status@broadcast', id: 'ST1' },
      message: { audioMessage: { url: 'https://mmg.whatsapp.net/audio' } },
    }),
    true
  );
  assert.equal(
    isViewableStatusMessage({
      key: { remoteJid: 'status@broadcast', id: 'ST2' },
      message: { ephemeralMessage: { message: { imageMessage: { url: 'https://mmg.whatsapp.net/img' } } } },
    }),
    true
  );
  assert.equal(
    isViewableStatusMessage({
      key: { remoteJid: 'status@broadcast', id: 'ST3' },
      message: { protocolMessage: { type: 0 } },
    }),
    false
  );

  // Status read keys include canonical @s.whatsapp.net participantAlt + @lid participant without duplicates
  const statusKeys = buildStatusReadKeys({
    remoteJid: 'status@broadcast',
    id: 'ST_LID_1',
    participant: '208353930309813@lid',
    participantAlt: '923001234567@s.whatsapp.net',
  });
  assert.equal(statusKeys.length, 2);
  assert.equal(statusKeys[0].participant, '923001234567@s.whatsapp.net');
  assert.equal(statusKeys[1].participant, '208353930309813@lid');

  // Auto-typing target JIDs prefer @s.whatsapp.net for @lid DMs, keep single JID for groups, skip channels
  assert.deepEqual(
    resolvePresenceTargetJids({
      remoteJid: '208353930309813@lid',
      remoteJidAlt: '923001234567@s.whatsapp.net',
    }),
    ['923001234567@s.whatsapp.net', '208353930309813@lid']
  );
  assert.deepEqual(resolvePresenceTargetJids({ remoteJid: '120363025999999999@g.us' }), [
    '120363025999999999@g.us',
  ]);
  assert.deepEqual(resolvePresenceTargetJids({ remoteJid: '120363403978278535@newsletter' }), []);

  // Presence trigger allows real chat messages and skips reactions/protocols/self messages
  assert.equal(
    shouldTriggerPresenceForMessage({
      key: { remoteJid: '923001234567@s.whatsapp.net', fromMe: false, id: 'M1' },
      message: { conversation: 'Salam' },
    }),
    true
  );
  assert.equal(
    shouldTriggerPresenceForMessage({
      key: { remoteJid: '923001234567@s.whatsapp.net', fromMe: false, id: 'M2' },
      message: { reactionMessage: { text: '👍' } },
    }),
    false
  );
  assert.equal(
    shouldTriggerPresenceForMessage({
      key: { remoteJid: '923001234567@s.whatsapp.net', fromMe: true, id: 'M3' },
      message: { conversation: 'Self message' },
    }),
    false
  );

  // Combined typing + recording mode: composing first, then recording, then paused
  const combo = buildPresencePulseSequence(true, true);
  assert.equal(combo[0].state, 'composing');
  assert.equal(combo[0].delayMs, 0);
  const firstRecordingIdx = combo.findIndex((s) => s.state === 'recording');
  const lastComposingIdx = combo.map((s) => s.state).lastIndexOf('composing');
  assert.ok(firstRecordingIdx > lastComposingIdx && lastComposingIdx >= 0);
  assert.equal(combo[combo.length - 1].state, 'paused');

  // Single modes & disabled mode
  assert.equal(buildPresencePulseSequence(true, false)[0].state, 'composing');
  assert.equal(buildPresencePulseSequence(true, false).some((s) => s.state === 'recording'), false);
  assert.equal(buildPresencePulseSequence(false, true)[0].state, 'recording');
  assert.equal(buildPresencePulseSequence(false, true).some((s) => s.state === 'composing'), false);
  assert.deepEqual(buildPresencePulseSequence(false, false), []);

  // .msgseen / .autoseenmsg / .readall aliases map cleanly to autoread
  assert.equal(parseSessionFeatureCommand('.msgseen on').type, 'autoread');
  assert.equal(parseSessionFeatureCommand('.autoseenmsg on').type, 'autoread');
  assert.equal(parseSessionFeatureCommand('.readall off').type, 'autoread');

  // buildMessageReadKeys covers @lid DM + remoteJidAlt, group participant + participantAlt, and skips self/channels
  const dmReadKeys = buildMessageReadKeys({
    remoteJid: '208353930309813@lid',
    remoteJidAlt: '923001234567@s.whatsapp.net',
    id: 'DM_1',
    fromMe: false,
  });
  assert.equal(dmReadKeys.length, 2);
  assert.equal(dmReadKeys[0].remoteJid, '208353930309813@lid');
  assert.equal(dmReadKeys[1].remoteJid, '923001234567@s.whatsapp.net');

  const gcReadKeys = buildMessageReadKeys({
    remoteJid: '120363025999999999@g.us',
    participant: '208353930309813@lid',
    participantAlt: '923001234567@s.whatsapp.net',
    id: 'GC_1',
    fromMe: false,
  });
  assert.equal(gcReadKeys.length, 2);
  assert.equal(gcReadKeys[0].participant, '208353930309813@lid');
  assert.equal(gcReadKeys[1].participant, '923001234567@s.whatsapp.net');

  assert.deepEqual(
    buildMessageReadKeys({ remoteJid: '923001234567@s.whatsapp.net', id: 'SELF_1', fromMe: true }),
    []
  );
  assert.deepEqual(
    buildMessageReadKeys({ remoteJid: '120363403978278535@newsletter', id: 'NL_1', fromMe: false }),
    []
  );
});

test('autostatusseen command parsing, Baileys v7 remoteJidAlt keys, own-status LID guard, and direct read receipt dispatch', async () => {
  // .autostatusseen variants route cleanly to autostatus/view with preserved commandName
  const seenCmdOn = parseSessionFeatureCommand('.autostatusseen on');
  assert.equal(seenCmdOn.matched, true);
  assert.equal(seenCmdOn.type, 'autostatus');
  assert.equal(seenCmdOn.subCommand, 'view');
  assert.equal(seenCmdOn.commandName, 'autostatusseen');
  assert.deepEqual(seenCmdOn.args, ['view', 'on']);

  const seenCmdNested = parseSessionFeatureCommand('.autostatusseen view off');
  assert.equal(seenCmdNested.subCommand, 'view');
  assert.deepEqual(seenCmdNested.args, ['view', 'off']);

  const seenCmdReceipts = parseSessionFeatureCommand('.autostatusseen readreceipts on');
  assert.equal(seenCmdReceipts.subCommand, 'readreceipts');
  assert.deepEqual(seenCmdReceipts.args, ['readreceipts', 'on']);

  assert.equal(parseSessionFeatureCommand('.statusseen on').subCommand, 'view');
  assert.equal(parseSessionFeatureCommand('.autostatus_seen off').subCommand, 'view');

  // Baileys v7 stores status participant_pn in key.remoteJidAlt (with participantAlt undefined!)
  const baileysV7Keys = buildStatusReadKeys(
    {
      remoteJid: 'status@broadcast',
      id: 'V7_ST_1',
      participant: '208353930309813:0@lid',
      remoteJidAlt: '923001234567@s.whatsapp.net',
      fromMe: false,
    },
    ['923001234567@s.whatsapp.net', '208353930309813@lid']
  );
  assert.equal(baileysV7Keys.length, 2);
  assert.equal(baileysV7Keys[0].participant, '923001234567@s.whatsapp.net');
  assert.equal(baileysV7Keys[1].participant, '208353930309813@lid');

  // Supports modern wrapped/document statuses while still skipping pure SKD stubs
  assert.equal(
    isViewableStatusMessage({
      key: { remoteJid: 'status@broadcast', id: 'ST_WRAP' },
      message: { associatedChildMessage: { message: { videoMessage: { url: 'https://mmg.whatsapp.net/vid' } } } },
    }),
    true
  );
  assert.equal(
    isViewableStatusMessage({
      key: { remoteJid: 'status@broadcast', id: 'ST_SKD' },
      message: { senderKeyDistributionMessage: { groupId: 'status@broadcast' } },
    }),
    false
  );

  // Own status detection works even when Baileys leaves fromMe=false for our own LID
  assert.equal(
    isOwnStatusBroadcast(
      { remoteJid: 'status@broadcast', id: 'OWN_1', fromMe: false, participant: '9988776655@lid' },
      '923001234567',
      '9988776655:0@lid'
    ),
    true
  );
  assert.equal(
    isOwnStatusBroadcast(
      { remoteJid: 'status@broadcast', id: 'OTHER_1', fromMe: false, participant: '1122334455@lid' },
      '923001234567',
      '9988776655:0@lid'
    ),
    false
  );

  // dispatchStatusViewReceipt prefers sendReceipts(keys, 'read') over readMessages() so read-self never hides views
  const dispatched: Array<{ method: string; keys?: any; type?: string }> = [];
  const res1 = await dispatchStatusViewReceipt(
    {
      sendReceipts: async (keys: any, type: string) => {
        dispatched.push({ method: 'sendReceipts', keys, type });
      },
      readMessages: async (keys: any) => {
        dispatched.push({ method: 'readMessages', keys });
      },
    },
    baileysV7Keys
  );
  assert.equal(res1.sent, 2);
  assert.equal(res1.error, undefined);
  assert.equal(dispatched.length, 2);
  assert.equal(dispatched[0].method, 'sendReceipts');
  assert.equal(dispatched[0].type, 'read');

  // If first participant throws and second succeeds, second still succeeds cleanly
  let callNum = 0;
  const resPartial = await dispatchStatusViewReceipt(
    {
      sendReceipts: async () => {
        callNum++;
        if (callNum === 1) throw new Error('lid_rejected');
      },
    },
    baileysV7Keys
  );
  assert.equal(resPartial.sent, 1);
  assert.equal(resPartial.error, undefined);

  // If all fail, returns sent=0 with captured error message
  const resFail = await dispatchStatusViewReceipt(
    {
      sendReceipts: async () => {
        throw new Error('socket_closed');
      },
    },
    baileysV7Keys
  );
  assert.equal(resFail.sent, 0);
  assert.equal(resFail.error, 'socket_closed');
});

test('unified auto-status menu, .autostatus seen parsing, and 479 ack fallback dispatch', async () => {
  const seenOn = parseSessionFeatureCommand('.autostatus seen on');
  assert.equal(seenOn.matched, true);
  assert.equal(seenOn.type, 'autostatus');
  assert.equal(seenOn.subCommand, 'view');
  assert.deepEqual(seenOn.args, ['view', 'on']);

  const seenMenu = parseSessionFeatureCommand('.autostatus seen');
  assert.equal(seenMenu.subCommand, 'view');
  assert.deepEqual(seenMenu.args, ['view']);

  const receiptsOn = parseSessionFeatureCommand('.autostatus receipts on');
  assert.equal(receiptsOn.subCommand, 'readreceipts');

  const menuAll = formatAutoStatusMenuMessage({
    prefs: normalizeSessionFeaturePrefs({ autoStatusView: true, autoStatusReact: false, autoStatusEmoji: '❤️' }),
    prefix: '.',
    botName: 'MR ALI MD',
    readReceiptsPrivacy: 'none',
  });
  assert.ok(menuAll.includes('AUTO STATUS'));
  assert.ok(menuAll.includes('Auto Seen'));
  assert.ok(menuAll.includes('.autoseen receipts on'));

  const readKeys = buildStatusReadKeys({
    remoteJid: 'status@broadcast',
    id: 'ACK_ST_1',
    participant: '1122334455@lid',
    remoteJidAlt: '923001234567@s.whatsapp.net',
    fromMe: false,
  });

  // 1) Stops immediately after first confirmed ack (does not spam duplicate key)
  let attemptsConfirmed = 0;
  const confirmedRes = await dispatchStatusViewReceipt(
    {
      sendReceipts: async () => {
        attemptsConfirmed++;
      },
    },
    readKeys,
    {
      waitForReceiptAck: async () => ({ ok: true }),
    }
  );
  assert.equal(attemptsConfirmed, 1);
  assert.equal(confirmedRes.sent, 1);
  assert.equal(confirmedRes.ackConfirmed, true);

  // 2) Falls back to next candidate when WhatsApp returns error 479 on first candidate
  let attempts479 = 0;
  let ackChecks = 0;
  const fallbackRes = await dispatchStatusViewReceipt(
    {
      sendReceipts: async () => {
        attempts479++;
      },
    },
    readKeys,
    {
      waitForReceiptAck: async () => {
        ackChecks++;
        await Promise.resolve();
        return ackChecks === 1 ? { ok: false, error: '479' } : { ok: true };
      },
    }
  );
  assert.equal(attempts479, 2);
  assert.equal(fallbackRes.sent, 1);
  assert.equal(fallbackRes.ackConfirmed, true);
  assert.equal(fallbackRes.error, undefined);
});

test('buildStatusReactCandidates separates PN/LID, strips device suffixes, and dispatchStatusReaction retries on 479', async () => {
  // 1) LID-addressed status with device suffixes and resolved PN alt
  const lidFirst = buildStatusReactCandidates({
    key: {
      remoteJid: 'status@broadcast',
      id: 'ST_REACT_1',
      fromMe: false,
      participant: '1122334455:0@lid',
      remoteJidAlt: '923001234567@s.whatsapp.net',
      addressingMode: 'lid',
    },
    extraParticipants: ['923001234567:0@s.whatsapp.net', '1122334455@lid'],
    selfId: '923286037243:14@s.whatsapp.net',
    selfLid: '9988776655:14@lid',
  });

  assert.equal(lidFirst.length, 3);
  assert.equal(lidFirst[0].mode, 'lid');
  assert.deepEqual(lidFirst[0].statusJidList, ['1122334455@lid']);
  assert.deepEqual(lidFirst[0].reactKey, {
    remoteJid: 'status@broadcast',
    id: 'ST_REACT_1',
    fromMe: false,
    participant: '1122334455@lid',
  });

  assert.equal(lidFirst[1].mode, 'pn');
  assert.deepEqual(lidFirst[1].statusJidList, [
    '923001234567@s.whatsapp.net',
    '923286037243@s.whatsapp.net',
  ]);
  assert.equal(lidFirst[1].reactKey.participant, '923001234567@s.whatsapp.net');

  assert.equal(lidFirst[2].mode, 'pn-poster-only');
  assert.deepEqual(lidFirst[2].statusJidList, ['923001234567@s.whatsapp.net']);

  // Verify zero mixed PN+LID and zero :device suffixes or selfLid in any candidate
  for (const cand of lidFirst) {
    const hasPn = cand.statusJidList.some((j) => j.endsWith('@s.whatsapp.net'));
    const hasLid = cand.statusJidList.some((j) => j.endsWith('@lid'));
    assert.ok(!(hasPn && hasLid), 'must never mix PN and LID in one statusJidList');
    assert.ok(
      cand.statusJidList.every((j) => !j.includes(':')),
      'must strip :device suffixes from statusJidList'
    );
    assert.ok(
      !cand.statusJidList.some((j) => j.startsWith('9988776655')),
      'must not include selfLid in statusJidList'
    );
  }

  // 2) PN-addressed status prefers PN first, then LID fallback
  const pnFirst = buildStatusReactCandidates({
    key: {
      remoteJid: 'status@broadcast',
      id: 'ST_REACT_2',
      fromMe: false,
      participant: '923001234567@s.whatsapp.net',
      addressingMode: 'pn',
    },
    extraParticipants: ['1122334455@lid'],
    selfId: '923286037243:14@s.whatsapp.net',
    selfLid: '9988776655:14@lid',
  });
  assert.equal(pnFirst[0].mode, 'pn');
  assert.equal(pnFirst[1].mode, 'lid');
  assert.equal(pnFirst[2].mode, 'pn-poster-only');

  // 3) dispatchStatusReaction retries cleanly when Attempt 1 returns ack error 479, and records sent IDs
  const sentIds: string[] = [];
  const calls: Array<{ jids: string[]; participant?: string; emoji: string }> = [];
  let seq = 0;
  const mockSock = {
    sendMessage: async (_jid: string, content: any, opts: any) => {
      seq++;
      calls.push({
        jids: opts?.statusJidList || [],
        participant: content?.react?.key?.participant,
        emoji: content?.react?.text,
      });
      return { key: { id: `OUT_${seq}` } };
    },
  };
  const ackRes = await dispatchStatusReaction(mockSock, lidFirst, '', {
    onSentMessageId: (id) => sentIds.push(id),
    waitForMessageAck: async (id) => {
      await Promise.resolve();
      return id === 'OUT_1' ? { ok: false, error: '479' } : { ok: true };
    },
  });
  assert.equal(seq, 2);
  assert.deepEqual(sentIds, ['OUT_1', 'OUT_2']);
  assert.equal(calls[0].emoji, '💚');
  assert.deepEqual(calls[0].jids, ['1122334455@lid']);
  assert.deepEqual(calls[1].jids, ['923001234567@s.whatsapp.net', '923286037243@s.whatsapp.net']);
  assert.equal(ackRes.sent, 1);
  assert.equal(ackRes.mode, 'pn');
  assert.equal(ackRes.ackConfirmed, true);
  assert.equal(ackRes.error, undefined);

  // 4) dispatchStatusReaction also falls back when Attempt 1 throws locally
  let throwSeq = 0;
  const throwRes = await dispatchStatusReaction(
    {
      sendMessage: async () => {
        throwSeq++;
        if (throwSeq === 1) throw new Error('All encryptions failed');
        return { key: { id: 'OUT_RECOVER' } };
      },
    },
    lidFirst,
    '❤️'
  );
  assert.equal(throwSeq, 2);
  assert.equal(throwRes.sent, 1);
  assert.equal(throwRes.mode, 'pn');
  assert.equal(throwRes.messageId, 'OUT_RECOVER');
});

test('Auto Status Reply command parsing, prefs normalization, target building, and 479 fallback dispatch', async () => {
  const defPrefs = normalizeSessionFeaturePrefs(null);
  assert.equal(defPrefs.autoStatusReply, false);
  assert.equal(defPrefs.autoStatusReplyText, DEFAULT_STATUS_REPLY_TEXT);

  const customPrefs = normalizeSessionFeaturePrefs({
    autoStatusReply: true,
    autoStatusReplyText: '  MashAllah bhai ❤️  ',
  });
  assert.equal(customPrefs.autoStatusReply, true);
  assert.equal(customPrefs.autoStatusReplyText, 'MashAllah bhai ❤️');

  const parsedOn = parseSessionFeatureCommand('.autostatus reply on');
  assert.equal(parsedOn.matched, true);
  assert.equal(parsedOn.type, 'autostatus');
  assert.equal(parsedOn.subCommand, 'reply');
  assert.deepEqual(parsedOn.args, ['reply', 'on']);

  const parsedText = parseSessionFeatureCommand('.autostatus reply Zabardast status! 🔥');
  assert.equal(parsedText.matched, true);
  assert.equal(parsedText.subCommand, 'reply');
  assert.equal(parsedText.rawArgs, 'reply Zabardast status! 🔥');

  const parsedAlias = parseSessionFeatureCommand('.autostatusreply Awesome!');
  assert.equal(parsedAlias.matched, true);
  assert.equal(parsedAlias.subCommand, 'reply');
  assert.equal(parsedAlias.rawArgs, 'reply Awesome!');

  const parsedReplyMsg = parseSessionFeatureCommand('.autostatus msg Hello friend');
  assert.equal(parsedReplyMsg.matched, true);
  assert.equal(parsedReplyMsg.subCommand, 'replymsg');
  assert.equal(extractAutoStatusReplyArg(parsedReplyMsg.rawArgs), 'Hello friend');
  assert.equal(extractAutoStatusReplyArg(parseSessionFeatureCommand('.autostatus reply').rawArgs), '');
  assert.equal(extractAutoStatusReplyArg(parseSessionFeatureCommand('.autostatus msg').rawArgs), '');
  assert.equal(extractAutoStatusReplyArg(parsedAlias.rawArgs), 'Awesome!');

  const menuText = formatAutoStatusMenuMessage({
    prefs: customPrefs,
    prefix: '.',
    botName: 'MR ALI MD',
  });
  assert.ok(menuText.includes('Auto Reply:'));
  assert.ok(menuText.includes('MashAllah bhai ❤️'));
  assert.ok(menuText.includes('.autostatus reply on'));

  const statusMsg = {
    key: {
      remoteJid: 'status@broadcast',
      id: 'ST_REPLY_1',
      fromMe: false,
      participant: '1122334455:0@lid',
      remoteJidAlt: '923001234567@s.whatsapp.net',
    },
    message: { imageMessage: { caption: 'Trip vibes' } },
  };
  const targets = buildStatusReplyTargets({
    msg: statusMsg,
    selfId: '923286037243:14@s.whatsapp.net',
    selfLid: '9988776655:14@lid',
  });
  assert.equal(targets.length, 2);
  assert.equal(targets[0].targetJid, '923001234567@s.whatsapp.net');
  assert.equal(targets[1].targetJid, '1122334455@lid');
  assert.equal(targets[0].quotedStatus.key.remoteJid, 'status@broadcast');
  assert.equal(targets[0].quotedStatus.key.participant, '1122334455@lid');

  const dispatched: Array<{ jid: string; text: string; quotedId?: string }> = [];
  const sentIds: string[] = [];
  let seq = 0;
  const replyRes = await dispatchStatusReply(
    {
      sendMessage: async (jid: string, content: any, opts: any) => {
        seq++;
        dispatched.push({
          jid,
          text: content?.text,
          quotedId: opts?.quoted?.key?.id,
        });
        return { key: { id: `REPLY_OUT_${seq}` } };
      },
    },
    targets,
    'MashAllah bhai ❤️',
    {
      onSentMessageId: (id) => sentIds.push(id),
      waitForMessageAck: async (id) => {
        await Promise.resolve();
        return id === 'REPLY_OUT_1' ? { ok: false, error: '479' } : { ok: true };
      },
    }
  );

  assert.equal(seq, 2);
  assert.deepEqual(sentIds, ['REPLY_OUT_1', 'REPLY_OUT_2']);
  assert.equal(dispatched[0].jid, '923001234567@s.whatsapp.net');
  assert.equal(dispatched[1].jid, '1122334455@lid');
  assert.equal(dispatched[1].text, 'MashAllah bhai ❤️');
  assert.equal(dispatched[1].quotedId, 'ST_REPLY_1');
  assert.equal(replyRes.sent, 1);
  assert.equal(replyRes.targetJid, '1122334455@lid');
  assert.equal(replyRes.ackConfirmed, true);
});

test('Auto Status Save command parsing, manual .ss/.save preservation, prefs, and menu formatting', () => {
  const def = normalizeSessionFeaturePrefs(null);
  assert.equal(def.autoStatusSave, false);

  const enabledPrefs = normalizeSessionFeaturePrefs({ autoStatusSave: true });
  assert.equal(enabledPrefs.autoStatusSave, true);

  // `.status save on/off` & `.autostatus save on/off` & `.autosave on/off` & `.savestatus on/off`
  const statusSaveOn = parseSessionFeatureCommand('.status save on');
  assert.equal(statusSaveOn.matched, true);
  assert.equal(statusSaveOn.type, 'autostatus');
  assert.equal(statusSaveOn.subCommand, 'save');
  assert.deepEqual(statusSaveOn.args, ['save', 'on']);

  const autoStatusSaveOff = parseSessionFeatureCommand('.autostatus save off');
  assert.equal(autoStatusSaveOff.type, 'autostatus');
  assert.equal(autoStatusSaveOff.subCommand, 'save');
  assert.deepEqual(autoStatusSaveOff.args, ['save', 'off']);

  const autoSaveAlias = parseSessionFeatureCommand('.autosave on');
  assert.equal(autoSaveAlias.type, 'autostatus');
  assert.equal(autoSaveAlias.subCommand, 'save');
  assert.deepEqual(autoSaveAlias.args, ['save', 'on']);

  const saveStatusToggle = parseSessionFeatureCommand('.savestatus on');
  assert.equal(saveStatusToggle.type, 'autostatus');
  assert.equal(saveStatusToggle.subCommand, 'save');
  assert.deepEqual(saveStatusToggle.args, ['save', 'on']);

  // Plain manual `.ss`, `.save`, and `.savestatus` (no on/off arg) must still route to manual savestatus
  assert.equal(parseSessionFeatureCommand('.ss').type, 'savestatus');
  assert.equal(parseSessionFeatureCommand('.save').type, 'savestatus');
  assert.equal(parseSessionFeatureCommand('.savestatus').type, 'savestatus');

  const menuMsg = formatAutoStatusMenuMessage({
    prefs: enabledPrefs,
    prefix: '.',
    botName: 'MR ALI MD',
  });
  assert.ok(menuMsg.includes('Auto Save:* ✅ ON'));
  assert.ok(menuMsg.includes('.status save on'));
});

test('Custom Keyword Auto-Reply command parsing, normalization, scoping, and smart rule matching', () => {
  const def = normalizeSessionFeaturePrefs(null);
  assert.equal(def.autoReply, false);
  assert.equal(def.autoReplyScope, 'all');
  assert.equal(def.autoReplyMatchMode, 'contains');
  assert.deepEqual(def.autoReplyRules, []);

  // Normalization deduplicates case-insensitively keeping newest rule
  const normalized = normalizeSessionFeaturePrefs({
    autoReply: true,
    autoReplyScope: 'dm',
    autoReplyMatchMode: 'exact',
    autoReplyRules: [
      { trigger: 'hi', response: 'Old hi' },
      { trigger: 'HI', response: 'Wa Alaikum Salam!' },
      { trigger: 'price', response: 'Rs. 500' },
      { trigger: '', response: 'invalid' },
    ],
  });
  assert.equal(normalized.autoReplyRules.length, 2);
  assert.equal(normalized.autoReplyRules[0].response, 'Wa Alaikum Salam!');
  assert.equal(normalized.autoReplyScope, 'dm');
  assert.equal(normalized.autoReplyMatchMode, 'exact');

  // Command routing
  const arCmd = parseSessionFeatureCommand('.autoreply add hi | Salam! Call +923001234567');
  assert.equal(arCmd.matched, true);
  assert.equal(arCmd.type, 'autoreply');
  assert.equal(arCmd.ownerOnly, true);

  let state = { ...def };

  // Add with `|` containing `+` inside reply text (must split on `|`, not `+`)
  const addPipe = applyAutoReplyCommandAction(state, 'add hi | Salam! Call +923001234567');
  assert.equal(addPipe.action, 'update');
  assert.equal(addPipe.addedRule?.trigger, 'hi');
  assert.equal(addPipe.addedRule?.response, 'Salam! Call +923001234567');
  assert.equal(addPipe.patch?.autoReply, true);
  state = { ...state, ...(addPipe.patch as any) };

  // Add with `+` legacy format
  const addPlus = applyAutoReplyCommandAction(state, 'good morning+Subah Bakhair!');
  assert.equal(addPlus.action, 'update');
  assert.equal(addPlus.addedRule?.trigger, 'good morning');
  assert.equal(addPlus.addedRule?.response, 'Subah Bakhair!');
  state = { ...state, ...(addPlus.patch as any) };

  // Scope & mode toggles
  const setDm = applyAutoReplyCommandAction(state, 'dm');
  assert.equal(setDm.patch?.autoReplyScope, 'dm');
  state = { ...state, ...(setDm.patch as any) };

  // Contains matching respects word boundaries & longest-first specificity
  const dmJid = '923001234567@s.whatsapp.net';
  const gcJid = '120363025999999999@g.us';

  assert.equal(findMatchingAutoReplyRule(state, 'Hi bro!', dmJid, false)?.response, 'Salam! Call +923001234567');
  assert.equal(findMatchingAutoReplyRule(state, 'this is cool', dmJid, false), null);
  assert.equal(findMatchingAutoReplyRule(state, 'good morning everyone', dmJid, false)?.response, 'Subah Bakhair!');
  // Blocked in group when scope = dm
  assert.equal(findMatchingAutoReplyRule(state, 'hi', gcJid, false), null);
  // Ignored when isCommand = true
  assert.equal(findMatchingAutoReplyRule(state, '.hi', dmJid, true), null);

  // Exact mode skips substring matches
  const setExact = applyAutoReplyCommandAction(state, 'exact');
  state = { ...state, ...(setExact.patch as any) };
  assert.equal(findMatchingAutoReplyRule(state, 'hi bro!', dmJid, false), null);
  assert.equal(findMatchingAutoReplyRule(state, 'HI', dmJid, false)?.trigger, 'hi');

  // Menu formatting includes active rules & status
  const arMenu = formatAutoReplyMenuMessage({ prefs: state, prefix: '.', botName: 'MR ALI MD' });
  assert.ok(arMenu.includes('AUTO REPLY'));
  assert.ok(arMenu.includes('DM Only'));
  assert.ok(arMenu.includes('good morning'));

  // Delete by 1-based index and clear
  const delIdx = applyAutoReplyCommandAction(state, 'del 1');
  assert.equal(delIdx.action, 'update');
  assert.equal(delIdx.removedTrigger, 'hi');
  state = { ...state, ...(delIdx.patch as any) };
  assert.equal(state.autoReplyRules.length, 1);

  const clr = applyAutoReplyCommandAction(state, 'clear');
  assert.equal(clr.cleared, true);
  assert.deepEqual(clr.patch?.autoReplyRules, []);
});

test('Auto-Reply supports bulk keyword adding (comma triggers, multiline, semicolon) and bulk delete', () => {
  let state = { ...normalizeSessionFeaturePrefs(null) };

  // 1) Multi-line bulk with comma-separated triggers sharing one reply + `=>` separator
  const bulkRes = applyAutoReplyCommandAction(
    state,
    `bulk\nhi, hello, salam | Wa Alaikum Salam!\nprice => Rs. 1500\ntiming | 9am - 10pm`
  );
  assert.equal(bulkRes.action, 'update');
  assert.equal(bulkRes.addedCount, 5);
  assert.equal(bulkRes.updatedCount, 0);
  assert.equal(bulkRes.patch?.autoReply, true);
  assert.equal(bulkRes.patch?.autoReplyRules?.length, 5);
  state = { ...state, ...(bulkRes.patch as any) };

  const dmJid = '923001234567@s.whatsapp.net';
  assert.equal(findMatchingAutoReplyRule(state, 'salam bro', dmJid, false)?.response, 'Wa Alaikum Salam!');
  assert.equal(findMatchingAutoReplyRule(state, 'hello there', dmJid, false)?.response, 'Wa Alaikum Salam!');
  assert.equal(findMatchingAutoReplyRule(state, 'what is price?', dmJid, false)?.response, 'Rs. 1500');
  assert.equal(findMatchingAutoReplyRule(state, 'timing please', dmJid, false)?.response, '9am - 10pm');

  // 2) Semicolon-separated inline bulk + updating an existing trigger (`price`)
  const semiRes = applyAutoReplyCommandAction(
    state,
    'add price | Rs. 1200 ;; owner | Hamza ;; bye+Allah Hafiz'
  );
  assert.equal(semiRes.action, 'update');
  assert.equal(semiRes.addedCount, 2);
  assert.equal(semiRes.updatedCount, 1);
  state = { ...state, ...(semiRes.patch as any) };
  assert.equal(findMatchingAutoReplyRule(state, 'price', dmJid, false)?.response, 'Rs. 1200');
  assert.equal(findMatchingAutoReplyRule(state, 'bye', dmJid, false)?.response, 'Allah Hafiz');

  // 3) Single multi-line response with phone number (+92...) must NOT split on `+`
  const multiLineSingle = applyAutoReplyCommandAction(
    state,
    'add contact | Contact Hamza:\nCall +923001234567\nLahore, PK'
  );
  assert.equal(multiLineSingle.action, 'update');
  assert.equal(multiLineSingle.addedCount, 1);
  assert.equal(
    multiLineSingle.addedRule?.response,
    'Contact Hamza:\nCall +923001234567\nLahore, PK'
  );
  state = { ...state, ...(multiLineSingle.patch as any) };

  // 4) Bulk delete by comma-separated triggers & 1-based rule indices
  const beforeCount = state.autoReplyRules.length;
  const bulkDel = applyAutoReplyCommandAction(state, 'del hi, hello, bye');
  assert.equal(bulkDel.action, 'update');
  assert.deepEqual(bulkDel.removedTriggers, ['hi', 'hello', 'bye']);
  assert.equal(bulkDel.patch?.autoReplyRules?.length, beforeCount - 3);
});

test('Anti-Bug (.antibug) and Test Bug (.bug) command parsing, detection engine, and scope rules', () => {
  const def = normalizeSessionFeaturePrefs(null);
  assert.equal(def.antiBug, false);
  assert.equal(def.antiBugAction, 'warn');
  assert.equal(def.antiBugScope, 'all');

  // Command parsing for .antibug and .bug / .testbug / .virtex
  const abCmd = parseSessionFeatureCommand('.antibug on');
  assert.equal(abCmd.matched, true);
  assert.equal(abCmd.type, 'antibug');
  assert.equal(abCmd.ownerOnly, true);

  const bugCmd = parseSessionFeatureCommand('.bug');
  assert.equal(bugCmd.matched, true);
  assert.equal(bugCmd.type, 'testbug');
  assert.equal(bugCmd.ownerOnly, true);

  const testBugAlias = parseSessionFeatureCommand('.testbug demo');
  assert.equal(testBugAlias.type, 'testbug');

  // applyAntiBugCommandAction transitions
  let state = { ...def };
  const turnOn = applyAntiBugCommandAction(state, 'on');
  assert.equal(turnOn.action, 'update');
  assert.equal(turnOn.patch?.antiBug, true);
  state = { ...state, ...(turnOn.patch as any) };

  const setKickGroup = applyAntiBugCommandAction(state, 'kick group');
  assert.equal(setKickGroup.action, 'update');
  assert.equal(setKickGroup.patch?.antiBugAction, 'kick');
  assert.equal(setKickGroup.patch?.antiBugScope, 'group');
  state = { ...state, ...(setKickGroup.patch as any) };

  const dmJid = '923001234567@s.whatsapp.net';
  const gcJid = '120363025999999999@g.us';
  assert.equal(shouldInspectForAntiBug(state, dmJid), false);
  assert.equal(shouldInspectForAntiBug(state, gcJid), true);

  const setAll = applyAntiBugCommandAction(state, 'all block');
  state = { ...state, ...(setAll.patch as any) };
  assert.equal(state.antiBugScope, 'all');
  assert.equal(state.antiBugAction, 'block');
  assert.equal(shouldInspectForAntiBug(state, dmJid), true);

  // Test payload builder & detector
  const testPayload = buildAntiBugTestPayload('Owner Check');
  const testInspect = inspectBugMessagePayload(testPayload);
  assert.equal(testInspect.isBug, true);
  assert.equal(testInspect.isTestPayload, true);
  assert.ok(testInspect.zeroWidthCount >= 45);

  // Zero-width flood detection
  const zwFlood = 'Hello' + '\u200B\u200C\u200E'.repeat(25);
  const zwInspect = inspectBugMessagePayload(zwFlood);
  assert.equal(zwInspect.isBug, true);
  assert.ok(zwInspect.reason?.includes('Zero-Width'));

  // Zalgo diacritic bomb detection
  const zalgoFlood = 'A' + '\u0300\u0301\u0302'.repeat(30);
  const zalgoInspect = inspectBugMessagePayload(zalgoFlood);
  assert.equal(zalgoInspect.isBug, true);
  assert.ok(zalgoInspect.reason?.includes('Zalgo'));

  // 10K+ lag flood detection
  const longFlood = 'X'.repeat(10500);
  const longInspect = inspectBugMessagePayload(longFlood);
  assert.equal(longInspect.isBug, true);
  assert.ok(longInspect.reason?.includes('Oversized'));

  // Oversized vCard bomb detection
  const vcardInspect = inspectBugMessagePayload('', {
    contactMessage: { vcard: 'BEGIN:VCARD\n' + 'A'.repeat(26000) },
  });
  assert.equal(vcardInspect.isBug, true);
  assert.ok(vcardInspect.reason?.includes('vCard'));

  // Normal human chat & long normal articles do not false-positive
  assert.equal(inspectBugMessagePayload('Assalam o Alaikum bhai kaise ho? ❤️🔥').isBug, false);
  assert.equal(inspectBugMessagePayload('Normal paragraph. '.repeat(100)).isBug, false);

  const menuText = formatAntiBugMenuMessage({ prefs: state, prefix: '.', botName: 'MR ALI MD' });
  assert.ok(menuText.includes('ANTI-CRASH & ANTI-BUG SHIELD'));
  assert.ok(menuText.includes('.bug'));

  // 1) Targeted `.bug <number>` / `.crash <number>` argument parser
  const targetParsed = parseBugTestCommandArgs('923001234567 Heavy Test');
  assert.equal(targetParsed.targetNumber, '923001234567');
  assert.equal(targetParsed.label, 'Heavy Test');

  const crashCmd = parseSessionFeatureCommand('.crash 923001234567');
  assert.equal(crashCmd.matched, true);
  assert.equal(crashCmd.type, 'testbug');

  // 2) NativeFlow / Interactive JSON parameter crash bomb
  const nfCrash = inspectBugMessagePayload('', {
    interactiveMessage: {
      body: { text: 'Click' },
      nativeFlowMessage: {
        buttons: [
          {
            name: 'galaxy_message',
            buttonParamsJson: '{"flow_cta":"' + 'X'.repeat(4500) + '"}',
          },
        ],
      },
    },
  });
  assert.equal(nfCrash.isBug, true);
  assert.equal(nfCrash.category, 'interactive_crash');
  assert.ok(nfCrash.score >= 95);

  // 3) Mention-Bomb UI freeze exploit (120 fake mentioned JIDs)
  const mentionBomb = inspectBugMessagePayload('Hi', {
    extendedTextMessage: {
      text: 'Hi',
      contextInfo: {
        mentionedJid: Array.from({ length: 120 }, (_, i) => `92300000${1000 + i}@s.whatsapp.net`),
      },
    },
  });
  assert.equal(mentionBomb.isBug, true);
  assert.equal(mentionBomb.category, 'mention_bomb');

  // 4) Location / LiveLocation metadata & thumbnail crash bomb
  const locBomb = inspectBugMessagePayload('', {
    locationMessage: {
      degreesLatitude: 31.5204,
      degreesLongitude: 74.3587,
      name: 'L'.repeat(2600),
      address: 'Crash Map',
    },
  });
  assert.equal(locBomb.isBug, true);
  assert.equal(locBomb.category, 'location_bomb');

  // 5) Media / Document fake 2GB fileLength allocation crash bomb & 100K pageCount bomb
  const docAllocBomb = inspectBugMessagePayload('', {
    documentMessage: {
      fileName: 'invoice.pdf',
      mimetype: 'application/pdf',
      fileLength: 2_500_000_000,
      pageCount: 99999,
    },
  });
  assert.equal(docAllocBomb.isBug, true);
  assert.equal(docAllocBomb.category, 'media_alloc_bomb');

  // 6) Quoted-message hidden crash bomb (short outer message quoting a massive crash vCard)
  const quotedCrash = inspectBugMessagePayload('.', {
    extendedTextMessage: {
      text: '.',
      contextInfo: {
        quotedMessage: {
          contactMessage: {
            displayName: 'Crash',
            vcard: 'BEGIN:VCARD\n' + 'V'.repeat(20000),
          },
        },
      },
    },
  });
  assert.equal(quotedCrash.isBug, true);
  assert.ok(quotedCrash.reason?.includes('Quoted-Message Crash Exploit'));

  // 7) Rapid Bug-Bot Burst detector (simulating `.bug <number>` sending multiple heavy packets in 3 seconds)
  const tracker = new Map<string, BugBurstState>();
  const now = 1_700_000_000_000;
  assert.equal(evaluateBugBotBurst(tracker, 'attacker1', 2500, now).isBurstBug, false);
  assert.equal(evaluateBugBotBurst(tracker, 'attacker1', 2500, now + 400).isBurstBug, false);
  assert.equal(evaluateBugBotBurst(tracker, 'attacker1', 2500, now + 800).isBurstBug, false);
  const fourthBurst = evaluateBugBotBurst(tracker, 'attacker1', 2500, now + 1200);
  assert.equal(fourthBurst.isBurstBug, true);
  assert.ok(fourthBurst.reason?.includes('Targeted Bug-Bot Rapid Flood Attack'));
});

test('Anti-Bug (.antibug) never false-positives on multiple HD videos, media albums, long normal Urdu/Arabic/English text, or fast chatting', () => {
  // 1) Sending 15 normal HD videos rapidly (each with realistic 18KB Buffer jpegThumbnail + scansSidecar)
  const hdVideoMsg = {
    videoMessage: {
      url: 'https://mmg.whatsapp.net/v/t62.7161-24/1234567890_normal_video.enc',
      mimetype: 'video/mp4',
      fileLength: 45_000_000,
      seconds: 120,
      mediaKey: Buffer.alloc(32, 7),
      fileSha256: Buffer.alloc(32, 9),
      fileEncSha256: Buffer.alloc(32, 11),
      jpegThumbnail: Buffer.alloc(18_000, 216),
      streamingSidecar: Buffer.alloc(4_096, 42),
      caption: 'Yeh dekho shaadi ki video part 1',
    },
  };
  // JSON.stringify would inflate 18KB Buffer to >65KB, whereas non-binary structural size stays tiny
  assert.ok(measureNonBinaryProtobufSize(hdVideoMsg) < 1_000);
  for (let i = 0; i < 15; i++) {
    const res = inspectBugMessagePayload('Yeh dekho shaadi ki video', hdVideoMsg);
    assert.equal(res.isBug, false);
    assert.equal(isEligibleForBugBurstTracking('Yeh dekho shaadi ki video', hdVideoMsg), false);
  }

  // 2) Normal photos, voice notes, stickers, documents, and albums never flag or enter burst tracker
  const normalMediaMessages = [
    {
      imageMessage: {
        mimetype: 'image/jpeg',
        fileLength: 2_400_000,
        jpegThumbnail: Buffer.alloc(22_000, 120),
        scansSidecar: Buffer.alloc(2_048, 33),
        caption: 'Family photo from trip',
      },
    },
    {
      audioMessage: {
        mimetype: 'audio/ogg; codecs=opus',
        fileLength: 350_000,
        seconds: 45,
        ptt: true,
        waveform: Buffer.alloc(128, 64),
      },
    },
    {
      stickerMessage: {
        mimetype: 'image/webp',
        fileLength: 95_000,
        isAnimated: true,
        mediaKey: Buffer.alloc(32, 5),
      },
    },
    {
      documentMessage: {
        fileName: 'semester_notes.pdf',
        mimetype: 'application/pdf',
        fileLength: 12_500_000,
        pageCount: 140,
        jpegThumbnail: Buffer.alloc(15_000, 99),
      },
    },
    {
      albumMessage: {
        expectedImageCount: 8,
        expectedVideoCount: 5,
      },
    },
  ];
  for (const mediaMsg of normalMediaMessages) {
    assert.equal(inspectBugMessagePayload('', mediaMsg).isBug, false);
    assert.equal(isEligibleForBugBurstTracking('', mediaMsg), false);
  }

  // 3) Normal 16,000+ character readable long article/story (English + Roman Urdu) does not false-positive
  const articleTopics = [
    'Assalam o Alaikum dosto! Aaj hum ek tafseeli kahani aur maloomati mazmoon share kar rahe hain jo mukhtalif topics par mabni hai.',
    'Technology aur internet ke is daur mein har banda rozana WhatsApp par lambay notes, university lectures, aur news articles bhejta hai.',
    'Kabhi kabhi log ek hi message mein poora novel chapter, poetry collection, ya business catalog send kar dete hain jo bilkul normal hota hai.',
    'Important baat yeh hai ke real crash bugs mein repetitive virtex patterns, invisible zero-width floods, ya malformed interactive payloads hote hain.',
    'University exams ke notes, Islamic bayan transcript, aur daily business price lists aksar 12 hazar se 25 hazar characters tak lambi hoti hain.',
    'Jab koi dost lambi story forward kare to bot ko usay normal message samajhna chahiye aur sirf asli crash bug par hi action lena chahiye.',
  ];
  const cities = ['Lahore', 'Karachi', 'Islamabad', 'Peshawar', 'Quetta', 'Multan', 'Faisalabad', 'Rawalpindi', 'Sialkot', 'Gujranwala'];
  let longReadableArticle = '';
  for (let i = 0; i < 105; i++) {
    const city = cities[i % cities.length];
    const topic = articleTopics[i % articleTopics.length];
    longReadableArticle += `Chapter ${i + 1} (${city} Edition - Item ${1000 + i * 37}): ${topic} Updated on day ${(i % 28) + 1} with code MK-${(i * 97 + 13).toString(36).toUpperCase()}.\n\n`;
  }
  assert.ok(longReadableArticle.length > 15_000);
  const longArticleObj = { extendedTextMessage: { text: longReadableArticle } };
  assert.equal(inspectBugMessagePayload(longReadableArticle, longArticleObj).isBug, false);
  assert.equal(isEligibleForBugBurstTracking(longReadableArticle, longArticleObj), false);

  // 4) Normal Quranic / Arabic text with 150+ normal harakaat (Zabar/Zer/Pesh/Shadda) never false-positives
  const quranicLine =
    'بِسْمِ اللَّهِ الرَّحْمَٰنِ الرَّحِيمِ ۝ الْحَمْدُ لِلَّهِ رَبِّ الْعَالَمِينَ ۝ الرَّحْمَٰنِ الرَّحِيمِ ۝ مَالِكِ يَوْمِ الدِّينِ ';
  const longQuranicDua = quranicLine.repeat(8);
  assert.equal(inspectBugMessagePayload(longQuranicDua).isBug, false);

  // 5) Normal Urdu text with 60+ single ZWNJ (\u200C) and 30+ compound ZWJ emojis (\u200D) never false-positives
  const urduZwnjSentence = 'می\u200Cخواہم کہ آپ سب خیریت سے ہوں اور خوش\u200Cحال رہیں۔ ';
  const compoundEmojiLine = '👨‍👩‍👧‍👦 ❤️‍🔥 🏳️‍🌈 👩‍💻 🧑‍🚀 ';
  const urduAndEmojiMsg = urduZwnjSentence.repeat(35) + compoundEmojiLine.repeat(10);
  assert.equal(inspectBugMessagePayload(urduAndEmojiMsg).isBug, false);

  // 6) Fast normal chat (12 quick short messages in 4 seconds) never triggers burst blocking
  const burstTracker = new Map<string, BugBurstState>();
  const t0 = 1_710_000_000_000;
  for (let i = 0; i < 12; i++) {
    const chatText = `Bhai message number ${i + 1} suno`;
    const chatObj = { conversation: chatText };
    assert.equal(isEligibleForBugBurstTracking(chatText, chatObj), false);
    const res = evaluateBugBotBurst(burstTracker, 'normal_chatter', chatText.length, t0 + i * 300);
    assert.equal(res.isBurstBug, false);
  }

  // 7) Genuine crash bugs STILL get caught reliably!
  // 7a. Fake 2GB video allocation bomb
  assert.equal(
    inspectBugMessagePayload('', {
      videoMessage: { mimetype: 'video/mp4', fileLength: 2_000_000_000, seconds: 10 },
    }).isBug,
    true
  );
  // 7b. Giant 400KB thumbnail memory bomb
  assert.equal(
    inspectBugMessagePayload('', {
      videoMessage: { mimetype: 'video/mp4', fileLength: 5_000_000, jpegThumbnail: Buffer.alloc(400_000) },
    }).isBug,
    true
  );
  // 7c. Repetitive Virtex lag flood (11,000 chars of repeating virtex pattern)
  assert.equal(inspectBugMessagePayload('۝۞⚡'.repeat(4000)).isBug, true);
  // 7d. Clustered ZWNJ flood (malicious consecutive \u200C\u200C...)
  assert.equal(inspectBugMessagePayload('Bug' + '\u200C'.repeat(80)).isBug, true);
  // 7e. Stacked Zalgo bomb
  assert.equal(inspectBugMessagePayload('X' + '\u0300\u0301\u0302\u0303'.repeat(25)).isBug, true);
  // 7f. Suspicious interactive packet burst IS eligible for burst tracking
  const suspiciousInteractive = {
    interactiveMessage: {
      body: { text: 'Spam' },
      nativeFlowMessage: {
        buttons: [{ name: 'quick_reply', buttonParamsJson: '{"id":"' + 'A'.repeat(2600) + '"}' }],
      },
    },
  };
  assert.equal(isEligibleForBugBurstTracking('', suspiciousInteractive), true);
  assert.ok(measureNonBinaryProtobufSize(suspiciousInteractive) >= 2500);
});

test('Auto View-Once (.autovv) destinations and Secret Emoji Reaction trigger logic', () => {
  const def = normalizeSessionFeaturePrefs(null);
  assert.equal(def.autoVv, false);
  assert.equal(def.autoVvTarget, 'dm');
  assert.equal(def.vvReactEnabled, true);
  assert.deepEqual(def.vvReactEmojis, DEFAULT_VV_REACT_EMOJIS);

  // 1) Emoji normalization handles variation selectors across Android/iOS/Web (❤ vs ❤️, ⚡ vs ⚡️)
  assert.equal(normalizeEmojiForMatch('❤️'), normalizeEmojiForMatch('❤'));
  assert.equal(normalizeEmojiForMatch('⚡️'), normalizeEmojiForMatch('⚡'));
  assert.equal(matchesViewOnceReactEmoji('❤', def), true);
  assert.equal(matchesViewOnceReactEmoji('👀', def), true);
  assert.equal(matchesViewOnceReactEmoji('🔥', def), true);
  assert.equal(matchesViewOnceReactEmoji('🔓', def), true);
  assert.equal(matchesViewOnceReactEmoji('', def), false); // un-react must never trigger
  assert.equal(matchesViewOnceReactEmoji('😂', def), false); // non-trigger emoji must not trigger

  // 2) Emoji parser supports both space-separated and adjacent emoji strings
  assert.deepEqual(parseEmojiListInput('👀 🔥 🔓'), ['👀', '🔥', '🔓']);
  assert.deepEqual(parseEmojiListInput('👀🔥❤'), ['👀', '🔥', '❤']);

  // 3) .autovv command parsing supports single-word and two-word destinations (dm/private/inbox/chat/same)
  let state = { ...def };
  const statusRes = applyAutoVvCommandAction(state, '');
  assert.equal(statusRes.action, 'status');

  const onPrivate = applyAutoVvCommandAction(state, 'on private');
  assert.equal(onPrivate.action, 'update');
  assert.equal(onPrivate.patch?.autoVv, true);
  assert.equal(onPrivate.patch?.autoVvTarget, 'dm');
  state = normalizeSessionFeaturePrefs({ ...state, ...onPrivate.patch });
  assert.equal(state.autoVv, true);
  assert.equal(state.autoVvTarget, 'dm');

  const onChat = applyAutoVvCommandAction(state, 'on chat');
  assert.equal(onChat.action, 'update');
  assert.equal(onChat.patch?.autoVv, true);
  assert.equal(onChat.patch?.autoVvTarget, 'chat');
  state = normalizeSessionFeaturePrefs({ ...state, ...onChat.patch });
  assert.equal(state.autoVvTarget, 'chat');

  const directInbox = applyAutoVvCommandAction(state, 'inbox');
  assert.equal(directInbox.action, 'update');
  assert.equal(directInbox.patch?.autoVv, true);
  assert.equal(directInbox.patch?.autoVvTarget, 'dm');
  state = normalizeSessionFeaturePrefs({ ...state, ...directInbox.patch });

  // 4) Custom trigger emojis & toggle off/on
  const customEmoji = applyAutoVvCommandAction(state, 'emoji 🕵️ 💎');
  assert.equal(customEmoji.action, 'update');
  assert.deepEqual(customEmoji.patch?.vvReactEmojis, ['🕵️', '💎']);
  state = normalizeSessionFeaturePrefs({ ...state, ...customEmoji.patch });
  assert.equal(matchesViewOnceReactEmoji('💎', state), true);
  assert.equal(matchesViewOnceReactEmoji('👀', state), false);

  const reactOff = applyAutoVvCommandAction(state, 'react off');
  state = normalizeSessionFeaturePrefs({ ...state, ...reactOff.patch });
  assert.equal(matchesViewOnceReactEmoji('💎', state), false);

  const resetEmojis = applyAutoVvCommandAction(state, 'emoji reset');
  state = normalizeSessionFeaturePrefs({ ...state, ...resetEmojis.patch });
  assert.equal(state.vvReactEnabled, true);
  assert.equal(matchesViewOnceReactEmoji('👀', state), true);

  const menu = formatAutoVvMenuMessage({ prefs: state, prefix: '.', botName: 'MR ALI MD' });
  assert.ok(menu.includes('.vv'));
  assert.ok(menu.includes('.vv2'));
  assert.ok(menu.includes('👀'));
});

