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

  // Custom prefix works for all commands
  assert.equal(parseSessionFeatureCommand('!antidelete on', '!').type, 'antidelete');
  assert.equal(parseSessionFeatureCommand('!autotiktok off', '!').type, 'autotiktok');
  assert.equal(parseSessionFeatureCommand('!ss', '!').type, 'savestatus');
  // Anti-lockout: .setprefix still works even when custom prefix is '!'
  assert.equal(parseSessionFeatureCommand('.setprefix .', '!').type, 'setprefix');
  // Other '.' commands do not fire when custom prefix is '!'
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
