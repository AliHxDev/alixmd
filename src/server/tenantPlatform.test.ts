import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import http from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { BotDatabase, botDb } from './db.ts';
import {
  compactTenantSnapshotForClusterSync,
  mergeTenantPlatformSnapshotJson,
  pickBestMediaValue,
} from './tenantSnapshotMerge.ts';
import {
  compactTenantBrandForBindingFile,
  writeTenantBinding,
  readTenantBinding,
  ensureTenantBindingFileForPhone,
  applyTenantBindingForPhone,
} from './whatsapp.ts';
import {
  TenantPlatformService,
  tenantPlatform,
  createTenantRouter,
  TENANT_THEME_PRESETS,
  sanitizePageCustomization,
  extractTenantCustomPairingCode,
  hashTenantPassword,
  verifyTenantPassword,
  validateTenantUsername,
  validateTenantSlug,
  validateTenantEmail,
  validateWhatsAppChannelUrl,
  validateAndDecodeLogoUpload,
  markTenantSnapshotClean,
  flushTenantSnapshotToDbNow,
} from './tenantPlatform.ts';
import {
  TENANT_STUDIO_PRESETS,
  TENANT_BACKGROUND_STYLE_OPTIONS,
  normalizePresetKey,
  getContrastTextForHex,
} from '../utils/tenantPresets.ts';
import { sanitizePairingCode } from '../utils/phone.ts';
import {
  handleCommand,
  formatConnectionWelcomeMessage,
  getMenuMessage,
  buildMenuGooglePromoPayload,
} from '../bot/commands.ts';
import {
  buildTenantBrandConfig,
  sanitizeBrandText,
  sanitizeOutgoingPayload,
  shouldForwardCommandReply,
} from '../bot/brandingSanitizer.ts';
import { formatAutoTikTokCaption } from '../bot/autoTiktok.ts';
import { formatAutoSocialCaption } from '../bot/autoSocialDl.ts';
import { sessionCloudSync } from './sessionCloudSync.ts';
import { clusterBalancer } from './clusterBalancer.ts';

test('scrypt password hashing and verification works and rejects wrong password', () => {
  const hash = hashTenantPassword('SuperSecret123!');
  assert.ok(hash.startsWith('scrypt$'));
  assert.equal(verifyTenantPassword('SuperSecret123!', hash), true);
  assert.equal(verifyTenantPassword('WrongPassword', hash), false);
});

test('validators enforce strict slug, email, channel URL, and PNG/WEBP magic bytes', () => {
  assert.equal(validateTenantUsername('ali_md-01').valid, true);
  assert.equal(validateTenantSlug('Ali_MD-01').valid, true);
  assert.equal(validateTenantSlug('admin').valid, false); // reserved
  assert.equal(validateTenantSlug('admindemohx').valid, false); // reserved
  assert.equal(validateTenantSlug('studio').valid, false); // reserved

  assert.equal(validateTenantEmail('User@Example.com').valid, true);
  assert.equal(validateTenantEmail('invalid-email').valid, false);

  const chan = validateWhatsAppChannelUrl(
    'https://whatsapp.com/channel/0029Va9UwP7BVJl6dLfckI1I'
  );
  assert.equal(chan.valid, true);
  assert.equal(chan.inviteCode, '0029Va9UwP7BVJl6dLfckI1I');

  // Valid 1x1 PNG data URL
  const validPng =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  assert.equal(validateAndDecodeLogoUpload(validPng).valid, true);

  // Fake PNG header with non-PNG payload
  const fakePng = 'data:image/png;base64,SGVsbG9Xb3JsZFRoaXNJc05vdEFQbmc=';
  assert.equal(validateAndDecodeLogoUpload(fakePng).valid, false);
});

test('Multi-tenant isolation across 3 users (ALI MD, SAQIB MD, HASSAN MD)', () => {
  const suffix = Date.now().toString().slice(-5);

  // User A: ALI MD
  const userA = tenantPlatform.registerUser({
    username: `alimd_${suffix}`,
    email: `ali_${suffix}@example.com`,
    password: 'PasswordA123!',
  });

  // User B: SAQIB MD
  const userB = tenantPlatform.registerUser({
    username: `saqibmd_${suffix}`,
    email: `saqib_${suffix}@example.com`,
    password: 'PasswordB123!',
  });

  // User C: HASSAN MD
  const userC = tenantPlatform.registerUser({
    username: `hassanmd_${suffix}`,
    email: `hassan_${suffix}@example.com`,
    password: 'PasswordC123!',
  });

  const phoneA = `92301${suffix}11`;
  const phoneB = `92302${suffix}22`;
  const phoneC = `92303${suffix}33`;

  // Complete 5-step wizard for User A, User B, User C
  tenantPlatform.upsertBotConfiguration(userA.user.id, {
    bot_name: 'ALI MD',
    owner_name: 'Mr Ali',
    description: 'Ali official bot instance',
    custom_slug: `ali-md-${suffix}`,
    whatsapp_number: phoneA,
    channel_url: 'https://whatsapp.com/channel/0029Va9UwP7BVJl6dLfckI1I',
    wizard_completed: true,
  });

  tenantPlatform.upsertBotConfiguration(userB.user.id, {
    bot_name: 'SAQIB MD',
    owner_name: 'Saqib Khan',
    description: 'Saqib official bot instance',
    custom_slug: `saqib-md-${suffix}`,
    whatsapp_number: phoneB,
    channel_url: 'https://whatsapp.com/channel/0029Vb6XMBw5Ui2gB4kmZR0M',
    wizard_completed: true,
  });

  tenantPlatform.upsertBotConfiguration(userC.user.id, {
    bot_name: 'HASSAN MD',
    owner_name: 'Hassan Shah',
    description: 'Hassan official bot instance',
    custom_slug: `hassan-md-${suffix}`,
    whatsapp_number: phoneC,
    channel_url: 'https://whatsapp.com/channel/0029Vb78kB48kyyJDcRGII1m',
    wizard_completed: true,
  });

  // Update theme customization + wallpaper_url for User B independently
  const sampleWallpaper =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  tenantPlatform.updatePageCustomization(userB.user.id, {
    preset_name: 'linear-indigo',
    primary_color: '#6366f1',
    theme_mode: 'dark',
    page_heading: 'Connect to SAQIB MD Cloud',
    wallpaper_url: sampleWallpaper,
  });

  // Verify slug lookup & page customization isolation
  const cfgA = tenantPlatform.getBotConfigBySlug(`ali-md-${suffix}`);
  const cfgB = tenantPlatform.getBotConfigBySlug(`saqib-md-${suffix}`);
  const cfgC = tenantPlatform.getBotConfigBySlug(`hassan-md-${suffix}`);

  assert.ok(cfgA && cfgB && cfgC);
  assert.equal(cfgA.bot_name, 'ALI MD');
  assert.equal(cfgB.bot_name, 'SAQIB MD');
  assert.equal(cfgC.bot_name, 'HASSAN MD');

  const pageA = tenantPlatform.getPageCustomization(userA.user.id);
  const pageB = tenantPlatform.getPageCustomization(userB.user.id);
  assert.equal(pageB.primary_color, '#6366f1');
  assert.equal(pageB.wallpaper_url, sampleWallpaper);
  assert.equal(pageA.primary_color, '#10b981');
  assert.equal(pageA.wallpaper_url || '', '');

  // Verify unverified wizard whatsapp_number alone NEVER hijacks main-site phones
  assert.equal(tenantPlatform.resolveTenantBrandByPhone(phoneA), null);
  assert.equal(tenantPlatform.resolveTenantBrandByPhone(phoneB), null);
  assert.equal(tenantPlatform.resolveTenantBrandByPhone(phoneC), null);

  // Pair phones through each creator's verified /pair/:slug flow
  tenantPlatform.recordPhonePairedForTenant(userA.user.id, phoneA, 'Server 1');
  tenantPlatform.recordPhonePairedForTenant(userB.user.id, phoneB, 'Server 1');
  tenantPlatform.recordPhonePairedForTenant(userC.user.id, phoneC, 'Server 1');

  // Verify runtime phone -> tenant brand isolation
  const brandA = tenantPlatform.resolveTenantBrandByPhone(phoneA);
  const brandB = tenantPlatform.resolveTenantBrandByPhone(phoneB);
  const brandC = tenantPlatform.resolveTenantBrandByPhone(phoneC);

  assert.equal(brandA?.botName, 'ALI MD');
  assert.equal(brandA?.ownerName, 'Mr Ali');
  assert.equal(brandB?.botName, 'SAQIB MD');
  assert.equal(brandB?.ownerName, 'Saqib Khan');
  assert.equal(brandC?.botName, 'HASSAN MD');
  assert.equal(brandC?.ownerName, 'Hassan Shah');

  // Verify handleCommand('.menu') uses each tenant's isolated botName & ownerName
  const menuA = handleCommand('.menu', { ownerPhone: phoneA });
  const menuB = handleCommand('.menu', { ownerPhone: phoneB });
  const menuC = handleCommand('.menu', { ownerPhone: phoneC });

  assert.ok(menuA && menuA.includes('ALI MD'));
  assert.ok(menuB && menuB.includes('SAQIB MD'));
  assert.ok(menuC && menuC.includes('HASSAN MD'));
  assert.ok(!menuB.includes('HASSAN MD'));
});

test('15-session cluster topology discovery records all worker and primary URLs and detects true self origin', () => {
  sessionCloudSync.recordClusterTopology({
    ownerUrl: 'https://aligillani-mdbot-50e58574e195.herokuapp.com',
    knownWorkerUrls: [
      'https://ali-worker-2.herokuapp.com',
      'https://ali-worker-3.herokuapp.com',
      'https://ali-worker-4.herokuapp.com',
    ],
    workerVaults: {
      'https://ali-worker-5.herokuapp.com': {
        workerUrl: 'https://ali-worker-5.herokuapp.com',
        updatedAt: Date.now(),
        sessions: {},
      },
    },
  });

  const known = sessionCloudSync.getKnownClusterUrls();
  assert.ok(known.includes('https://aligillani-mdbot-50e58574e195.herokuapp.com'));
  assert.ok(known.includes('https://ali-worker-2.herokuapp.com'));
  assert.ok(known.includes('https://ali-worker-5.herokuapp.com'));

  clusterBalancer.recordDetectedSelfOrigin('https://ali-worker-3.herokuapp.com');
  assert.equal(clusterBalancer.getDetectedSelfOrigin(), 'https://ali-worker-3.herokuapp.com');
});

test('Tenant logo precedence, resolved channel metadata, external worker brand sync, and rollback', () => {
  const suffix = `${Date.now().toString().slice(-5)}b`;
  const creator = tenantPlatform.registerUser({
    username: `nova_${suffix}`,
    email: `nova_${suffix}@example.com`,
    password: 'PasswordNova123!',
  });

  const baseLogo =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  const webStudioLogo =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAEklEQVR42mP8z8BQzwAEjDAGACbeBf5sP9X6AAAAAElFTkSuQmCC';

  const ownerPhone = `92304${suffix.slice(0, 5)}44`;
  tenantPlatform.upsertBotConfiguration(creator.user.id, {
    bot_name: 'NOVA MD',
    owner_name: 'Nova Malik',
    description: 'Nova cloud bot',
    custom_slug: `nova-md-${suffix}`,
    whatsapp_number: ownerPhone,
    logo_url: baseLogo,
    channel_url: 'https://whatsapp.com/channel/0029Vb6XMBw5Ui2gB4kmZR0M',
    wizard_completed: true,
  });

  // Updating Web Studio logo overrides base bot_configurations.logo_url
  tenantPlatform.updatePageCustomization(creator.user.id, {
    logo_url: webStudioLogo,
  });

  const linkedPhone = `92305${suffix.slice(0, 5)}55`;
  assert.equal(tenantPlatform.isPhonePairedForTenant(creator.user.id, linkedPhone), false);
  tenantPlatform.recordPhonePairedForTenant(creator.user.id, linkedPhone, 'Server 1');
  assert.equal(tenantPlatform.isPhonePairedForTenant(creator.user.id, linkedPhone), true);

  // Persisting resolved channel metadata updates the runtime brand cache
  tenantPlatform.updateResolvedChannelMeta(creator.user.id, {
    channelJid: '120363999888777666@newsletter',
    channelName: 'Nova Official Channel',
  });

  const resolvedLinked = tenantPlatform.resolveTenantBrandByPhone(linkedPhone);
  assert.ok(resolvedLinked);
  assert.equal(resolvedLinked.botName, 'NOVA MD');
  assert.equal(resolvedLinked.ownerName, 'Nova Malik');
  assert.equal(resolvedLinked.logoUrl, webStudioLogo);
  assert.equal(resolvedLinked.channelJid, '120363999888777666@newsletter');
  assert.equal(resolvedLinked.channelName, 'Nova Official Channel');

  // Rollback removes newly bound phone
  tenantPlatform.removePhonePairedForTenant(creator.user.id, linkedPhone);
  assert.equal(tenantPlatform.isPhonePairedForTenant(creator.user.id, linkedPhone), false);
  assert.equal(tenantPlatform.resolveTenantBrandByPhone(linkedPhone), null);

  // Worker node external brand registration works without local DB record
  const workerPhone = `92306${suffix.slice(0, 5)}66`;
  tenantPlatform.registerExternalPhoneBrand(workerPhone, {
    userId: 'remote-user-1',
    slug: 'remote-sigma',
    botName: 'SIGMA WORKER',
    ownerName: 'Worker Owner',
    description: '',
    whatsappNumber: workerPhone,
    logoUrl: webStudioLogo,
    channelUrl: 'https://whatsapp.com/channel/0029Vb6XMBw5Ui2gB4kmZR0M',
    channelJid: '120363111222333444@newsletter',
    channelName: 'Sigma Worker Channel',
    channelForwardingEnabled: true,
  });
  const remoteResolved = tenantPlatform.resolveTenantBrandByPhone(workerPhone);
  assert.equal(remoteResolved?.botName, 'SIGMA WORKER');
  assert.equal(remoteResolved?.channelJid, '120363111222333444@newsletter');
});

test('Tenant sanitizer, forwarding rules, and message builders scrub primary MR ALI MD identity & keep aligillani.dev', () => {
  const brandWithChannel = buildTenantBrandConfig(
    {},
    {
      botName: 'ZAIN MD',
      ownerName: 'Zain Raza',
      channelUrl: 'https://whatsapp.com/channel/0029Vb6XMBw5Ui2gB4kmZR0M',
      channelJid: '120363555444333222@newsletter',
      channelName: 'Zain Updates',
      channelForwardingEnabled: true,
    }
  );

  // Scrubs MR ALI MD / ALI-MD BOT / Ali Gillani and primary channel link, preserves aligillani.dev
  const scrubbed = sanitizeBrandText(
    'Powered by MR ALI MD • ALI-MD BOT • Owner: Ali Gillani\nPortal: https://aligillani.dev/bot\nChannel: https://whatsapp.com/channel/0029Vb78kB48kyyJDcRGII1m',
    brandWithChannel
  );
  assert.ok(scrubbed.includes('ZAIN MD'));
  assert.ok(scrubbed.includes('Zain Raza'));
  assert.ok(scrubbed.includes('https://aligillani.dev/bot'));
  assert.ok(scrubbed.includes('https://whatsapp.com/channel/0029Vb6XMBw5Ui2gB4kmZR0M'));
  assert.ok(!/MR\s+ALI\s+MD|ALI[\s-]+MD|Ali\s+Gillani|0029Vb78kB48kyyJDcRGII1m/i.test(scrubbed));

  // Tenant without channel must omit primary default channel link instead of leaking it
  const brandNoChannel = buildTenantBrandConfig(
    {},
    {
      botName: 'ZAIN MD',
      ownerName: 'Zain Raza',
      channelUrl: '',
      channelJid: '',
    }
  );
  assert.equal(brandNoChannel.forwardEnabled, false);
  const scrubbedNoChan = sanitizeBrandText(
    'Join https://whatsapp.com/channel/0029Vb78kB48kyyJDcRGII1m via MR ALI MD',
    brandNoChannel
  );
  assert.ok(!scrubbedNoChan.includes('0029Vb78kB48kyyJDcRGII1m'));
  assert.ok(!scrubbedNoChan.includes('MR ALI MD'));

  // Forwarding rules for tenants: normal commands forward from creator channel, stickers/vv/dp/save/del do not
  assert.equal(shouldForwardCommandReply('ping', 'general', true), true);
  assert.equal(shouldForwardCommandReply('sticker', 'sticker', true), false);
  assert.equal(shouldForwardCommandReply('vv', 'tools', true), false);
  assert.equal(shouldForwardCommandReply('dp', 'tools', true), false);

  const textOut = sanitizeOutgoingPayload(
    { text: 'Hello from ALI-MD BOT' },
    brandWithChannel,
    { allowChannelForward: true }
  );
  assert.equal(textOut.text, 'Hello from ZAIN MD');
  assert.equal(textOut.contextInfo?.isForwarded, true);
  assert.equal(
    textOut.contextInfo?.forwardedNewsletterMessageInfo?.newsletterJid,
    '120363555444333222@newsletter'
  );
  assert.equal(
    textOut.contextInfo?.forwardedNewsletterMessageInfo?.newsletterName,
    'Zain Updates'
  );

  const stickerOut = sanitizeOutgoingPayload(
    {
      sticker: Buffer.from([1, 2, 3]),
      contextInfo: {
        isForwarded: true,
        forwardingScore: 999,
        forwardedNewsletterMessageInfo: { newsletterJid: '120363403978278535@newsletter' },
      },
    },
    brandWithChannel,
    { allowChannelForward: true }
  );
  assert.equal(stickerOut.contextInfo?.forwardedNewsletterMessageInfo, undefined);
  assert.equal(stickerOut.contextInfo?.isForwarded, undefined);

  // Welcome, menu, promo, TikTok, and Social formatters have zero primary-brand leakage
  const welcome = formatConnectionWelcomeMessage({
    botName: 'ZAIN MD',
    ownerName: 'Zain Raza',
    channelUrl: 'https://whatsapp.com/channel/0029Vb6XMBw5Ui2gB4kmZR0M',
    isTenantBrand: true,
  });
  assert.ok(welcome.includes('ZAIN MD'));
  assert.ok(welcome.includes('Zain Raza'));
  assert.ok(welcome.includes('0029Vb6XMBw5Ui2gB4kmZR0M'));
  assert.ok(!/MR\s+ALI\s+MD|ALI[\s-]+MD|0029Vb78kB48kyyJDcRGII1m/i.test(welcome));

  const menu = getMenuMessage('Zain', undefined, {
    botName: 'ZAIN MD',
    ownerName: 'Zain Raza',
    channelUrl: 'https://whatsapp.com/channel/0029Vb6XMBw5Ui2gB4kmZR0M',
    isTenantBrand: true,
  });
  assert.ok(menu.includes('ZAIN MD'));
  assert.ok(menu.includes('Zain Raza'));
  assert.ok(!/ALI-MD|MR ALI MD|0029Vb78kB48kyyJDcRGII1m/i.test(menu));

  const promo = buildMenuGooglePromoPayload({
    botName: 'ZAIN MD',
    channelUrl: 'https://whatsapp.com/channel/0029Vb6XMBw5Ui2gB4kmZR0M',
    channelJid: '120363555444333222@newsletter',
    channelName: 'Zain Updates',
    isTenantBrand: true,
  });
  assert.ok(promo.text.includes('ZAIN MD'));
  assert.ok(promo.text.includes('0029Vb6XMBw5Ui2gB4kmZR0M'));
  assert.ok(!/Ali\+Gillani\+Bot|MR\s+ALI\s+MD|0029Vb78kB48kyyJDcRGII1m/i.test(promo.text));
  assert.equal(
    promo.contextInfo?.forwardedNewsletterMessageInfo?.newsletterJid,
    '120363555444333222@newsletter'
  );

  const ttCap = formatAutoTikTokCaption(
    { url: 'https://example.com/v.mp4', title: 'Cool Clip', authorHandle: 'zain', provider: 'tikwm' },
    { botName: 'ZAIN MD', channelUrl: '', isTenantBrand: true }
  );
  assert.ok(ttCap.includes('ZAIN MD'));
  assert.ok(!ttCap.includes('0029Vb78kB48kyyJDcRGII1m'));

  const socCap = formatAutoSocialCaption({
    platform: 'instagram',
    media: {
      platform: 'instagram',
      sourceUrl: 'https://instagram.com/reel/xyz',
      hdUrl: 'https://example.com/r.mp4',
      provider: 'fastdl',
      title: 'Reel',
    },
    botName: 'ZAIN MD',
    channelUrl: '',
    isTenantBrand: true,
  });
  assert.ok(socCap.includes('ZAIN MD'));
  assert.ok(!socCap.includes('0029Vb78kB48kyyJDcRGII1m'));
});

test('Tenant custom 8-char pairing code persists with Crockford normalization, preserves pairedPhones, propagates to brand/external/snapshot', () => {
  const suffix = `${Date.now().toString().slice(-5)}c`;
  const creator = tenantPlatform.registerUser({
    username: `custom_${suffix}`,
    email: `custom_${suffix}@example.com`,
    password: 'PasswordCustom123!',
  });

  const ownerPhone = `92307${suffix.slice(0, 5)}77`;
  const linkedPhone = `92308${suffix.slice(0, 5)}88`;

  // Validation rejects < 3 alphanumeric characters
  assert.throws(
    () =>
      tenantPlatform.upsertBotConfiguration(creator.user.id, {
        bot_name: 'CUSTOM BOT',
        owner_name: 'Custom Owner',
        custom_slug: `custom-bot-${suffix}`,
        whatsapp_number: ownerPhone,
        custom_pairing_code: 'AB',
      }),
    /3 to 8/i
  );

  const expectedCode = sanitizePairingCode('MyBot01'); // MYB8T81A
  const updated = tenantPlatform.upsertBotConfiguration(creator.user.id, {
    bot_name: 'CUSTOM BOT',
    owner_name: 'Custom Owner',
    custom_slug: `custom-bot-${suffix}`,
    whatsapp_number: ownerPhone,
    custom_pairing_code: 'MyBot01',
    wizard_completed: true,
  });

  assert.equal(extractTenantCustomPairingCode(updated.whatsapp_config_json), expectedCode);
  assert.equal(tenantPlatform.getTenantCustomPairingCode(creator.user.id), expectedCode);

  // Pair a visitor number, then clear custom_pairing_code -> pairedPhones must remain intact!
  tenantPlatform.recordPhonePairedForTenant(creator.user.id, linkedPhone, 'Server 1');
  assert.equal(tenantPlatform.isPhonePairedForTenant(creator.user.id, linkedPhone), true);
  assert.equal(tenantPlatform.resolveTenantBrandByPhone(linkedPhone)?.customPairingCode, expectedCode);

  // Snapshot export/restore preserves customPairingCode
  const snapJson = tenantPlatform.exportPlatformSnapshotJson();
  assert.ok(snapJson.includes(expectedCode));

  // Clear custom pairing code
  tenantPlatform.upsertBotConfiguration(creator.user.id, {
    custom_pairing_code: '',
  });
  assert.equal(tenantPlatform.getTenantCustomPairingCode(creator.user.id), '');
  assert.equal(tenantPlatform.isPhonePairedForTenant(creator.user.id, linkedPhone), true);
  assert.equal(tenantPlatform.resolveTenantBrandByPhone(linkedPhone)?.customPairingCode, undefined);

  // External worker registration preserves customPairingCode
  const remotePhone = `92309${suffix.slice(0, 5)}99`;
  tenantPlatform.registerExternalPhoneBrand(remotePhone, {
    userId: 'remote-custom-user',
    slug: 'remote-custom',
    botName: 'REMOTE CUSTOM',
    ownerName: 'Remote Owner',
    description: '',
    whatsappNumber: remotePhone,
    logoUrl: '',
    channelUrl: '',
    channelJid: '',
    channelName: '',
    channelForwardingEnabled: false,
    customPairingCode: expectedCode,
  });
  assert.equal(tenantPlatform.resolveTenantBrandByPhone(remotePhone)?.customPairingCode, expectedCode);
});

test('createTenantRouter auto-applies creator custom pairing code across public /pair and owner /reconnect endpoints until cleared', async () => {
  const suffix = `${Date.now().toString().slice(-5)}d`;
  const creator = tenantPlatform.registerUser({
    username: `router_${suffix}`,
    email: `router_${suffix}@example.com`,
    password: 'PasswordRouter123!',
  });

  const slug = `router-bot-${suffix}`;
  const ownerPhone = `92311${suffix.slice(0, 5)}11`;
  tenantPlatform.upsertBotConfiguration(creator.user.id, {
    bot_name: 'ROUTER BOT',
    owner_name: 'Router Owner',
    custom_slug: slug,
    whatsapp_number: ownerPhone,
    wizard_completed: true,
  });

  const pairCalls: Array<{ phone: string; customCode?: string }> = [];
  const router = createTenantRouter({
    syncClusterState: () => {},
    pairWhatsAppPhone: async ({ phone, customCode }) => {
      pairCalls.push({ phone, customCode });
      const resolved = customCode || 'RAND1234';
      return {
        pairingCode: resolved,
        formattedCode: `${resolved.slice(0, 4)}-${resolved.slice(4)}`,
        phone,
        node: 'Server 1',
        routedNodeId: 'local',
      };
    },
    checkPhoneLiveStatus: async () => ({ connected: false }),
    disconnectPhoneSession: async () => {},
    reconnectPhoneSession: async () => {},
    fetchChannelPreview: async (url) => ({
      name: 'Channel',
      subscribers: null,
      description: '',
      imageUrl: null,
      inviteCode: url.split('/').pop() || '',
    }),
  });

  const app = express();
  app.use(express.json());
  app.use('/api/tenants', router);

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const baseUrl = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}/api/tenants`;

  try {
    // 1. Set creator custom pairing code via PUT /bot-settings ('SAQIBVIP' -> 'SAQ1BV1P')
    const saveRes = await fetch(`${baseUrl}/bot-settings`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${creator.token}`,
      },
      body: JSON.stringify({
        botName: 'ROUTER BOT',
        ownerName: 'Router Owner',
        whatsappNumber: ownerPhone,
        customSlug: slug,
        customPairingCode: 'SAQIBVIP',
      }),
    });
    assert.equal(saveRes.status, 200);
    const saveJson = await saveRes.json();
    assert.equal(saveJson.data?.botConfig?.custom_pairing_code, 'SAQ1BV1P');

    // 2. Public profile exposes customPairingCode and hasCustomPairingCode
    const pubRes = await fetch(`${baseUrl}/public/${slug}`);
    assert.equal(pubRes.status, 200);
    const pubJson = await pubRes.json();
    assert.equal(pubJson.data?.customPairingCode, 'SAQ1BV1P');
    assert.equal(pubJson.data?.hasCustomPairingCode, true);

    // 3. Public pair request WITHOUT customCode in body automatically receives SAQ1BV1P
    const visitorPhone = `92312${suffix.slice(0, 5)}22`;
    const pairRes1 = await fetch(`${baseUrl}/public/${slug}/pair`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phoneNumber: visitorPhone }),
    });
    assert.equal(pairRes1.status, 200);
    const pairJson1 = await pairRes1.json();
    assert.equal(pairJson1.code, 'SAQ1BV1P');
    assert.equal(pairCalls[0].customCode, 'SAQ1BV1P');

    // 4. Public pair request WITH explicit visitor override honors override
    const pairRes2 = await fetch(`${baseUrl}/public/${slug}/pair`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phoneNumber: visitorPhone, customCode: 'TEST8888' }),
    });
    assert.equal(pairRes2.status, 200);
    const pairJson2 = await pairRes2.json();
    assert.equal(pairJson2.code, 'TEST8888');
    assert.equal(pairCalls[1].customCode, 'TEST8888');

    // 5. Owner /connection/reconnect without customCode in body uses SAQ1BV1P
    const reconRes = await fetch(`${baseUrl}/connection/reconnect`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${creator.token}`,
      },
      body: JSON.stringify({ phoneNumber: ownerPhone }),
    });
    assert.equal(reconRes.status, 200);
    assert.equal(pairCalls[2].customCode, 'SAQ1BV1P');

    // 6. Clearing customPairingCode stops auto-applying it
    const clearRes = await fetch(`${baseUrl}/bot-settings`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${creator.token}`,
      },
      body: JSON.stringify({
        botName: 'ROUTER BOT',
        ownerName: 'Router Owner',
        whatsappNumber: ownerPhone,
        customSlug: slug,
        customPairingCode: '',
      }),
    });
    assert.equal(clearRes.status, 200);

    const pubCleared = await (await fetch(`${baseUrl}/public/${slug}`)).json();
    assert.equal(pubCleared.data?.hasCustomPairingCode, false);
    assert.equal(pubCleared.data?.customPairingCode, '');

    const pairRes3 = await fetch(`${baseUrl}/public/${slug}/pair`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phoneNumber: visitorPhone }),
    });
    assert.equal(pairRes3.status, 200);
    assert.equal(pairCalls[3].customCode, undefined);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('Auto-join & cluster session deduplication prevent duplicate records', async () => {
  const { botDb } = await import('./db.ts');
  const { mergeClusterSessions } = await import('./clusterBalancer.ts');

  const suffix = `${Date.now().toString().slice(-5)}e`;
  const testLink = `https://whatsapp.com/channel/0029VbDedup${suffix}`;
  const first = botDb.createAutoJoin({
    type: 'channel',
    original_link: testLink,
    invite_code: `0029VbDedup${suffix}`,
    resolved_jid: `12036399${suffix.slice(0, 5)}001@newsletter`,
    title: 'Dedup Test Channel',
    enabled: true,
  });
  const second = botDb.createAutoJoin({
    type: 'channel',
    original_link: testLink,
    invite_code: `0029VbDedup${suffix}`,
    title: 'Dedup Test Channel Updated',
    enabled: true,
  });
  assert.equal(first.id, second.id);
  const matching = botDb.getAutoJoins().filter((j) => j.id === first.id);
  assert.equal(matching.length, 1);
  assert.equal(matching[0].title, 'Dedup Test Channel Updated');
  botDb.deleteAutoJoin(first.id);

  // Cluster session deduplication keeps single entry per phone and prefers open/primary
  const merged = mergeClusterSessions({
    localSessions: [
      {
        id: 'session-primary',
        phoneNumber: '923001112233',
        connectionStatus: 'open',
        botWorkerStatus: 'operational',
        connectedAt: 1000,
        lastActivityAt: 2000,
        processedMessagesCount: 5,
        executedCommandsCount: 2,
        sessionHealth: 'Optimal',
        userJid: '923001112233@s.whatsapp.net',
        displayName: 'Primary',
        isPrimary: true,
      },
    ],
    remoteResults: [
      {
        serverId: '2',
        serverName: 'Server 2',
        workerUrl: 'https://worker2.example.com',
        online: true,
        activeCount: 1,
        sessions: [
          {
            id: 'sec-923001112233',
            phoneNumber: '+923001112233',
            connectionStatus: 'close',
            botWorkerStatus: 'operational',
            connectedAt: 900,
            lastActivityAt: 1500,
            processedMessagesCount: 0,
            executedCommandsCount: 0,
            sessionHealth: 'Offline',
            userJid: '923001112233@s.whatsapp.net',
            displayName: 'Stale Worker Duplicate',
          },
          {
            id: 'sec-923009998877',
            phoneNumber: '923009998877',
            connectionStatus: 'open',
            botWorkerStatus: 'operational',
            connectedAt: 1200,
            lastActivityAt: 2500,
            processedMessagesCount: 1,
            executedCommandsCount: 1,
            sessionHealth: 'Optimal',
            userJid: '923009998877@s.whatsapp.net',
            displayName: 'Worker 2 Active',
          },
        ],
      },
    ],
  });
  assert.equal(merged.sessions.length, 2);
  const primaryMatch = merged.sessions.filter((s) => s.phoneNumber === '923001112233');
  assert.equal(primaryMatch.length, 1);
  assert.equal(primaryMatch[0].displayName, 'Primary');
});

test('Admin registry shows all created bots + Link 1 details without cross-tenant duplicate phones and consistent API errors', async () => {
  const suffix = `${Date.now().toString().slice(-5)}f`;
  const creatorA = tenantPlatform.registerUser({
    username: `regA_${suffix}`,
    email: `rega_${suffix}@example.com`,
    password: 'PasswordA123!',
  });
  const creatorB = tenantPlatform.registerUser({
    username: `regB_${suffix}`,
    email: `regb_${suffix}@example.com`,
    password: 'PasswordB123!',
  });

  const sharedVisitorPhone = `92315${suffix.slice(0, 5)}15`;
  const slugA = `reg-a-${suffix}`;
  const slugB = `reg-b-${suffix}`;

  tenantPlatform.upsertBotConfiguration(creatorA.user.id, {
    bot_name: 'ALPHA BOT',
    owner_name: 'Alpha Owner',
    custom_slug: slugA,
    whatsapp_number: `92316${suffix.slice(0, 5)}16`,
    channel_url: 'https://whatsapp.com/channel/0029Va9UwP7BVJl6dLfckI1I',
    channel_jid: '120363111000111001@newsletter',
    channel_name: 'Alpha News',
    custom_pairing_code: 'ALPHA123',
    wizard_completed: true,
  });
  tenantPlatform.upsertBotConfiguration(creatorB.user.id, {
    bot_name: 'BETA BOT',
    owner_name: 'Beta Owner',
    custom_slug: slugB,
    whatsapp_number: `92317${suffix.slice(0, 5)}17`,
    wizard_completed: true,
  });

  tenantPlatform.recordPhonePairedForTenant(creatorA.user.id, sharedVisitorPhone, 'Server 1');
  assert.equal(tenantPlatform.isPhonePairedForTenant(creatorA.user.id, sharedVisitorPhone), true);

  // Re-pairing the same phone through Creator B's Link 1 removes it from Creator A (no duplicate attribution)
  tenantPlatform.recordPhonePairedForTenant(creatorB.user.id, sharedVisitorPhone, 'Server 2');
  assert.equal(tenantPlatform.isPhonePairedForTenant(creatorA.user.id, sharedVisitorPhone), false);
  assert.equal(tenantPlatform.isPhonePairedForTenant(creatorB.user.id, sharedVisitorPhone), true);
  assert.equal(tenantPlatform.resolveTenantBrandByPhone(sharedVisitorPhone)?.botName, 'BETA BOT');

  const adminRows = tenantPlatform.listAllTenantRecordsForAdmin();
  const rowA = adminRows.find((r) => r.userId === creatorA.user.id);
  const rowB = adminRows.find((r) => r.userId === creatorB.user.id);
  assert.ok(rowA && rowB);
  assert.equal(rowA.customSlug, slugA);
  assert.equal(rowA.channelJid, '120363111000111001@newsletter');
  assert.equal(rowA.channelName, 'Alpha News');
  assert.equal(rowA.pairedPhones.includes(sharedVisitorPhone), false);
  assert.equal(rowB.pairedPhones.includes(sharedVisitorPhone), true);

  // Error consistency on signup / reset-password
  const router = createTenantRouter({
    syncClusterState: () => {},
    pairWhatsAppPhone: async ({ phone }) => ({
      pairingCode: 'TEST1234',
      formattedCode: 'TEST-1234',
      phone,
      node: 'Server 1',
      routedNodeId: '1',
    }),
    checkPhoneLiveStatus: async () => ({ connected: false }),
    disconnectPhoneSession: async () => {},
    reconnectPhoneSession: async () => {},
    fetchChannelPreview: async () => ({
      name: 'Preview',
      subscribers: null,
      description: '',
      imageUrl: null,
      inviteCode: '',
    }),
  });
  const app = express();
  app.use(express.json());
  app.use('/api/tenants', router);
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const baseUrl = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}/api/tenants`;
  try {
    const mismatchRes = await fetch(`${baseUrl}/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: `err_${suffix}`,
        email: `err_${suffix}@example.com`,
        password: 'Password1!',
        confirmPassword: 'Password2!',
      }),
    });
    assert.equal(mismatchRes.status, 400);
    const mismatchJson = await mismatchRes.json();
    assert.ok(mismatchJson.message && mismatchJson.error);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('Strict Bot Creator channel auto-join isolation: only users paired via a creator link join that creator channel', async () => {
  const { botDb } = await import('./db.ts');
  const { whatsappService } = await import('./whatsapp.ts');

  const suffix = `${Date.now().toString().slice(-5)}g`;
  const creatorA = tenantPlatform.registerUser({
    username: `isoa_${suffix}`,
    email: `isoa_${suffix}@example.com`,
    password: 'PasswordIso123!',
  });
  const creatorB = tenantPlatform.registerUser({
    username: `isob_${suffix}`,
    email: `isob_${suffix}@example.com`,
    password: 'PasswordIso123!',
  });

  const phoneA = `92319${suffix.slice(0, 5)}19`;
  const phoneB = `92318${suffix.slice(0, 5)}18`;
  const mainUserPhone = `92317${suffix.slice(0, 5)}17`;
  const creatorAChannelJid = `12036388${suffix.slice(0, 5)}881@newsletter`;
  const creatorBChannelJid = `12036388${suffix.slice(0, 5)}882@newsletter`;
  const adminAutoJoinJid = `12036377${suffix.slice(0, 5)}777@newsletter`;
  const adminForwardJid = `12036366${suffix.slice(0, 5)}666@newsletter`;

  tenantPlatform.upsertBotConfiguration(creatorA.user.id, {
    bot_name: 'ISOLATED CREATOR A',
    owner_name: 'Iso Owner A',
    custom_slug: `iso-a-${suffix}`,
    whatsapp_number: phoneA,
    channel_url: `https://whatsapp.com/channel/0029VbIsoA${suffix}`,
    channel_jid: creatorAChannelJid,
    channel_name: 'Iso Creator A Channel',
    wizard_completed: true,
  });
  tenantPlatform.recordPhonePairedForTenant(creatorA.user.id, phoneA, 'Server 1');

  tenantPlatform.upsertBotConfiguration(creatorB.user.id, {
    bot_name: 'ISOLATED CREATOR B',
    owner_name: 'Iso Owner B',
    custom_slug: `iso-b-${suffix}`,
    whatsapp_number: phoneB,
    channel_url: `https://whatsapp.com/channel/0029VbIsoB${suffix}`,
    channel_jid: creatorBChannelJid,
    channel_name: 'Iso Creator B Channel',
    wizard_completed: true,
  });
  tenantPlatform.recordPhonePairedForTenant(creatorB.user.id, phoneB, 'Server 1');

  // Verify saving creator channels never pollutes global bot_auto_joins
  assert.ok(
    !botDb.getAutoJoins().some((j) => j.resolved_jid === creatorAChannelJid || j.resolved_jid === creatorBChannelJid),
    'Creator channel links must never leak into global bot_auto_joins'
  );

  const adminItem = botDb.createAutoJoin({
    type: 'channel',
    original_link: `https://whatsapp.com/channel/0029VbAdmin${suffix}`,
    invite_code: `0029VbAdmin${suffix}`,
    resolved_jid: adminAutoJoinJid,
    title: 'Main Admin AutoJoin Channel',
    enabled: true,
  });

  const prevForwardEnabled = botDb.getSettings().menu_forward_channel_enabled;
  const prevForwardJid = botDb.getSettings().menu_forward_channel_jid;
  const prevAutoJoinEnabled = botDb.getSettings().auto_join_on_connect_enabled;
  botDb.updateSetting('auto_join_on_connect_enabled', 'true');
  botDb.updateSetting('menu_forward_channel_enabled', 'true');
  botDb.updateSetting('menu_forward_channel_jid', adminForwardJid);

  const followedA: string[] = [];
  const followedB: string[] = [];
  const followedMainUser: string[] = [];
  const ownerFollowed: string[] = [];

  const mockSockA: any = {
    user: { id: `${phoneA}@s.whatsapp.net` },
    newsletterFollow: async (jid: string) => { followedA.push(jid); },
    newsletterUnmute: async () => {},
  };
  const mockSockB: any = {
    user: { id: `${phoneB}@s.whatsapp.net` },
    newsletterFollow: async (jid: string) => { followedB.push(jid); },
    newsletterUnmute: async () => {},
  };
  const mockMainUserSock: any = {
    user: { id: `${mainUserPhone}@s.whatsapp.net` },
    newsletterFollow: async (jid: string) => { followedMainUser.push(jid); },
    newsletterUnmute: async () => {},
  };

  const mockOwnerSock: any = {
    user: { id: '923402748529@s.whatsapp.net' },
    newsletterFollow: async (jid: string) => { ownerFollowed.push(jid); },
    newsletterUnmute: async () => {},
    query: async () => ({
      tag: 'iq',
      attrs: { type: 'result' },
      content: [
        {
          tag: 'result',
          content: Buffer.from(
            JSON.stringify({
              data: {
                xwa2_newsletter: {
                  id: `12036355${suffix.slice(0, 5)}555@newsletter`,
                  thread_metadata: { name: { text: 'Resolved Creator Channel' } },
                },
              },
            }),
            'utf-8'
          ),
        },
      ],
    }),
  };

  const prevPrimarySock = (whatsappService as any).sock;
  try {
    (whatsappService as any).sock = mockOwnerSock;

    // 1. User paired via Creator A's link follows Creator A's channel + Admin links, NEVER Creator B's
    const summaryA = await whatsappService.runAutoJoinForSocketNow(mockSockA, phoneA);
    assert.equal(summaryA.followedTenantChannel, true);
    assert.ok(followedA.includes(creatorAChannelJid));
    assert.ok(!followedA.includes(creatorBChannelJid));
    assert.ok(followedA.includes(adminAutoJoinJid));
    assert.ok(followedA.includes(adminForwardJid));

    // 2. User paired via Creator B's link follows Creator B's channel + Admin links, NEVER Creator A's
    const summaryB = await whatsappService.runAutoJoinForSocketNow(mockSockB, phoneB);
    assert.equal(summaryB.followedTenantChannel, true);
    assert.ok(followedB.includes(creatorBChannelJid));
    assert.ok(!followedB.includes(creatorAChannelJid));
    assert.ok(followedB.includes(adminAutoJoinJid));
    assert.ok(followedB.includes(adminForwardJid));

    // 3. User paired via Main pairing system NEVER follows Creator A's or Creator B's channel
    const summaryMain = await whatsappService.runAutoJoinForSocketNow(mockMainUserSock, mainUserPhone);
    assert.equal(summaryMain.followedTenantChannel, false);
    assert.ok(!followedMainUser.includes(creatorAChannelJid));
    assert.ok(!followedMainUser.includes(creatorBChannelJid));
    assert.ok(followedMainUser.includes(adminAutoJoinJid));
    assert.ok(followedMainUser.includes(adminForwardJid));

    // 4. Owner Main Bot socket NEVER follows any creator channel (even if phone matched)
    const summaryOwner = await whatsappService.runAutoJoinForSocketNow(mockOwnerSock, phoneA);
    assert.equal(summaryOwner.followedTenantChannel, false);
    assert.ok(!ownerFollowed.includes(creatorAChannelJid));
    assert.ok(!ownerFollowed.includes(creatorBChannelJid));

    // 5. After re-pairing phoneA on Main site (unbind), it must NOT follow Creator A's channel anymore
    tenantPlatform.unbindPhoneFromTenants(phoneA, Date.now() + 5000);
    const followedReboundMain: string[] = [];
    const mockReboundSock: any = {
      user: { id: `${phoneA}@s.whatsapp.net` },
      newsletterFollow: async (jid: string) => { followedReboundMain.push(jid); },
      newsletterUnmute: async () => {},
    };
    const summaryRebound = await whatsappService.runAutoJoinForSocketNow(mockReboundSock, phoneA);
    assert.equal(summaryRebound.followedTenantChannel, false);
    assert.ok(!followedReboundMain.includes(creatorAChannelJid));

    // 6. Read-only ensureTenantChannelResolved lookup using Owner's socket NEVER follows creator's channel
    const ownerFollowsBefore = ownerFollowed.length;
    const failingTenantSock: any = {
      user: { id: `${phoneB}@s.whatsapp.net` },
      newsletterFollow: async (jid: string) => { followedB.push(jid); },
      newsletterUnmute: async () => {},
      query: async () => {
        throw new Error('local lookup failed');
      },
    };
    const res = await whatsappService.ensureTenantChannelResolved(
      failingTenantSock,
      {
        userId: creatorB.user.id,
        slug: `iso-b-${suffix}`,
        botName: 'ISOLATED CREATOR B',
        ownerName: 'Iso Owner B',
        description: '',
        logoUrl: '',
        whatsappNumber: phoneB,
        channelUrl: `https://whatsapp.com/channel/0029VbNewInvite${suffix}`,
        channelJid: '',
        channelName: 'New Invite',
        channelForwardingEnabled: true,
      },
      1500
    );
    assert.equal(res.channelJid, `12036355${suffix.slice(0, 5)}555@newsletter`);
    assert.equal(ownerFollowed.length, ownerFollowsBefore);
    assert.ok(!followedB.includes(`12036355${suffix.slice(0, 5)}555@newsletter`));
  } finally {
    (whatsappService as any).sock = prevPrimarySock;
    botDb.deleteAutoJoin(adminItem.id);
    if (prevForwardEnabled !== undefined) botDb.updateSetting('menu_forward_channel_enabled', prevForwardEnabled);
    if (prevForwardJid !== undefined) botDb.updateSetting('menu_forward_channel_jid', prevForwardJid);
    if (prevAutoJoinEnabled !== undefined) botDb.updateSetting('auto_join_on_connect_enabled', prevAutoJoinEnabled);
  }
});

test('Per-Bot Behavior & Prefix Controls, Custom Connected & Menu Templates, and No-Code Auto-Reply Rules sync and execute in isolation', async () => {
  const { botDb } = await import('./db.ts');
  const suffix = `${Date.now().toString().slice(-5)}h`;
  const creator = tenantPlatform.registerUser({
    username: `studio_${suffix}`,
    email: `studio_${suffix}@example.com`,
    password: 'PasswordStudio123!',
  });

  const ownerPhone = `92321${suffix.slice(0, 5)}21`;
  const visitorPhone = `92322${suffix.slice(0, 5)}22`;

  tenantPlatform.upsertBotConfiguration(creator.user.id, {
    bot_name: 'APEX CLOUD MD',
    owner_name: 'Apex Creator',
    custom_slug: `apex-md-${suffix}`,
    whatsapp_number: ownerPhone,
    channel_url: 'https://whatsapp.com/channel/0029Va9UwP7BVJl6dLfckI1I',
    wizard_completed: true,
  });
  tenantPlatform.recordPhonePairedForTenant(creator.user.id, visitorPhone, 'Server 1');

  // 1. Update behavior (! prefix, private mode, status view/react, anti-delete) and custom templates
  const controls = tenantPlatform.updateTenantBotControls(creator.user.id, {
    behavior: {
      prefix: '!',
      botMode: 'private',
      autoStatusView: true,
      autoStatusReact: true,
      autoStatusEmoji: '🔥',
      antiDelete: true,
      antiDeleteTarget: 'chat',
      autoTyping: true,
      autoRecord: false,
      autoRead: true,
      alwaysOnline: true,
    },
    templates: {
      connectedMessage: 'Welcome to *{botName}* by {ownerName}! Use *{prefix}menu* to start.',
      menuBio: 'Official High-Speed Cloud Bot',
      menuFooter: 'APEX CLOUD • All Rights Reserved',
      socialYoutube: 'https://youtube.com/@apexcloud',
      socialInstagram: 'https://instagram.com/apexcloud',
      socialTiktok: 'https://tiktok.com/@apexcloud',
    },
  });

  assert.equal(controls.behavior.prefix, '!');
  assert.equal(controls.behavior.botMode, 'private');
  assert.equal(controls.behavior.autoStatusEmoji, '🔥');

  // Verify session prefs synced to both ownerPhone and visitorPhone
  const ownerPrefs = botDb.getSessionFeaturePrefs(ownerPhone);
  const visitorPrefs = botDb.getSessionFeaturePrefs(visitorPhone);
  assert.equal(ownerPrefs.customPrefix, '!');
  assert.equal(visitorPrefs.customPrefix, '!');
  assert.equal(visitorPrefs.autoStatusView, true);
  assert.equal(visitorPrefs.autoStatusReact, true);
  assert.equal(visitorPrefs.autoStatusEmoji, '🔥');
  assert.equal(visitorPrefs.antiDeleteTarget, 'chat');
  assert.equal(visitorPrefs.autoTyping, true);
  assert.equal(visitorPrefs.autoRead, true);
  assert.equal(visitorPrefs.alwaysOnline, true);
  assert.equal(botDb.getSessionBotMode(visitorPhone), 'private');

  // 2. Verify formatConnectionWelcomeMessage and getMenuMessage render creator templates & socials
  const welcomeMsg = formatConnectionWelcomeMessage({
    botName: 'APEX CLOUD MD',
    ownerName: 'Apex Creator',
    prefix: controls.behavior.prefix,
    channelUrl: 'https://whatsapp.com/channel/0029Va9UwP7BVJl6dLfckI1I',
    isTenantBrand: true,
    customConnectedMessage: controls.templates.connectedMessage,
    menuFooter: controls.templates.menuFooter,
    menuBio: controls.templates.menuBio,
  });
  assert.ok(welcomeMsg.includes('Welcome to *APEX CLOUD MD* by Apex Creator! Use *!menu* to start.'));
  assert.ok(welcomeMsg.includes('APEX CLOUD • All Rights Reserved'));

  const menuText = handleCommand('!menu', { ownerPhone: visitorPhone, prefix: '!' });
  assert.ok(menuText);
  assert.ok(menuText.includes('APEX CLOUD MD'));
  assert.ok(menuText.includes('Official High-Speed Cloud Bot'));
  assert.ok(menuText.includes('https://youtube.com/@apexcloud'));
  assert.ok(menuText.includes('https://instagram.com/apexcloud'));
  assert.ok(menuText.includes('https://tiktok.com/@apexcloud'));
  assert.ok(menuText.includes('APEX CLOUD • All Rights Reserved'));

  // 3. Add, execute, toggle, and delete No-Code Auto-Reply / Custom Command rules
  const rulesAfterAdd = tenantPlatform.addOrUpdateAutoReplyRule(creator.user.id, {
    trigger: 'pricing',
    response: '[{botName}] Our Pro Plan is $5/month with 10 paired numbers!',
    matchMode: 'contains',
    enabled: true,
  });
  assert.equal(rulesAfterAdd.length, 1);
  const ruleId = rulesAfterAdd[0].id;

  // Custom command execution via !pricing
  const customCmdReply = handleCommand('!pricing', { ownerPhone: visitorPhone, prefix: '!' });
  assert.ok(customCmdReply && customCmdReply.includes('Our Pro Plan is $5/month'));
  assert.ok(customCmdReply.includes('APEX CLOUD MD'));

  // Toggle pause rule -> command no longer fires
  tenantPlatform.toggleAutoReplyRule(creator.user.id, ruleId, false);
  const pausedReply = handleCommand('!pricing', { ownerPhone: visitorPhone, prefix: '!' });
  assert.match(String(pausedReply || ''), /not recognized/i);

  // Delete rule
  const rulesAfterDel = tenantPlatform.deleteAutoReplyRule(creator.user.id, ruleId);
  assert.equal(rulesAfterDel.length, 0);
});

test('New bot creators default to a 50 paired-number limit without referrals and Admin Plan controls enforce custom limits & expiry', () => {
  const suffix = `${Date.now().toString().slice(-5)}j`;
  const creator = tenantPlatform.registerUser({
    username: `limithost_${suffix}`,
    email: `limithost_${suffix}@example.com`,
    password: 'PasswordRef123!',
  });

  const hostPhone1 = `92331${suffix.slice(0, 5)}11`;
  const hostPhone2 = `92332${suffix.slice(0, 5)}22`;
  const hostPhone3 = `92333${suffix.slice(0, 5)}33`;

  tenantPlatform.upsertBotConfiguration(creator.user.id, {
    bot_name: 'LIMIT HOST BOT',
    owner_name: 'Limit Host',
    custom_slug: `limit-host-${suffix}`,
    whatsapp_number: hostPhone1,
    wizard_completed: true,
  });

  const initialControls = tenantPlatform.getTenantBotControls(creator.user.id);
  assert.equal(initialControls.plan.tier, 'free');
  assert.equal(initialControls.plan.maxPairedLimit, 50);
  assert.equal(initialControls.effectivePairedLimit, 50);

  // Admin overrides Free limit down to 2 paired numbers to test enforcement
  const loweredPlan = tenantPlatform.updateTenantPlanByAdmin(creator.user.id, {
    tier: 'free',
    maxPairedNumbers: 2,
    expiresAt: '',
  });
  assert.ok(loweredPlan);
  assert.equal(loweredPlan.maxPairedNumbers, 2);
  assert.equal(loweredPlan.effectivePairedLimit, 2);

  tenantPlatform.recordPhonePairedForTenant(creator.user.id, hostPhone1, 'Server 1');
  tenantPlatform.recordPhonePairedForTenant(creator.user.id, hostPhone2, 'Server 1');
  assert.equal(tenantPlatform.getTenantPairedPhones(creator.user.id).length, 2);

  // 3rd phone is blocked at 2/2 without any referral prompt
  const blockedCheck = tenantPlatform.checkTenantPairingAllowance(creator.user.id, hostPhone3);
  assert.equal(blockedCheck.allowed, false);
  assert.match(blockedCheck.reason || '', /Pairing limit reached/i);
  assert.doesNotMatch(blockedCheck.reason || '', /referral/i);

  // Existing paired phone is still allowed to reconnect
  const reconnectCheck = tenantPlatform.checkTenantPairingAllowance(creator.user.id, hostPhone2);
  assert.equal(reconnectCheck.allowed, true);

  // Admin upgrades plan to Pro (default 100 or explicit 60)
  const updatedPlan = tenantPlatform.updateTenantPlanByAdmin(creator.user.id, {
    tier: 'pro',
    maxPairedNumbers: 60,
    expiresAt: '',
  });
  assert.ok(updatedPlan);
  assert.equal(updatedPlan.tier, 'pro');
  assert.equal(updatedPlan.maxPairedNumbers, 60);
  const proCheck = tenantPlatform.checkTenantPairingAllowance(creator.user.id, hostPhone3);
  assert.equal(proCheck.allowed, true);
  assert.equal(proCheck.effectiveLimit, 60);

  // Setting a past expiry date blocks new pairings
  tenantPlatform.updateTenantPlanByAdmin(creator.user.id, {
    tier: 'pro',
    maxPairedNumbers: 60,
    expiresAt: new Date(Date.now() - 86400_000).toISOString(),
  });
  const expiredCheck = tenantPlatform.checkTenantPairingAllowance(creator.user.id, hostPhone3);
  assert.equal(expiredCheck.allowed, false);
  assert.match(expiredCheck.reason || '', /expired/i);

  tenantPlatform.deleteAccount(creator.user.id);
});

test('10 animated theme presets sync between server and client and WCAG contrast helper picks readable CTA foreground', () => {
  assert.equal(TENANT_THEME_PRESETS.length, 10);
  assert.equal(TENANT_STUDIO_PRESETS.length, 10);
  assert.equal(TENANT_BACKGROUND_STYLE_OPTIONS.length, 10);

  for (const studioPreset of TENANT_STUDIO_PRESETS) {
    const serverPreset = TENANT_THEME_PRESETS.find((p) => p.id === studioPreset.key);
    assert.ok(serverPreset, `Missing server preset for key ${studioPreset.key}`);
    assert.equal(serverPreset.background_style, studioPreset.background_style);
    assert.equal(serverPreset.theme_mode, studioPreset.theme_mode);

    const sanitized = sanitizePageCustomization(
      {
        preset_name: studioPreset.key,
        background_style: studioPreset.background_style,
      },
      'user_preset_test',
      'PRESET BOT'
    );
    assert.equal(sanitized.preset_name, studioPreset.key);
    assert.equal(sanitized.background_style, studioPreset.background_style);
  }

  // Legacy preset alias normalization
  assert.equal(normalizePresetKey('vercel-mono'), 'vercel-monochrome');
  const legacySanitized = sanitizePageCustomization(
    { preset_name: 'vercel-mono' },
    'user_preset_legacy',
    'LEGACY BOT'
  );
  assert.equal(legacySanitized.preset_name, 'vercel-monochrome');
  assert.equal(legacySanitized.background_style, 'grid-carbon');

  // WCAG luminance contrast helper: light & amber gold surfaces get dark slate text; deep indigo gets white
  assert.equal(getContrastTextForHex('#f8fafc'), '#061018');
  assert.equal(getContrastTextForHex('#f59e0b'), '#061018');
  assert.equal(getContrastTextForHex('#25d366'), '#061018');
  assert.equal(getContrastTextForHex('#4338ca'), '#FFFFFF');
  assert.equal(getContrastTextForHex('#f43f5e'), '#FFFFFF');
});

test('Public tenant QR pairing endpoint, status?qr=1 polling, and wizard presetKey persist cleanly', async () => {
  const suffix = `${Date.now().toString().slice(-5)}q`;
  const creator = tenantPlatform.registerUser({
    username: `qrcreator_${suffix}`,
    email: `qrcreator_${suffix}@example.com`,
    password: 'PasswordQr123!',
  });

  const slug = `qr-portal-${suffix}`;
  const scannedPhone = `92341${suffix.slice(0, 5)}88`;
  let liveConnected = false;
  const qrCalls: Array<{ userId: string; slug: string; companionMode?: string }> = [];

  const router = createTenantRouter({
    syncClusterState: () => {},
    pairWhatsAppPhone: async ({ phone }) => ({
      phone,
      pairingCode: '22334455',
      formattedCode: '2233-4455',
      node: 'Server 1',
      routedNodeId: 'local',
    }),
    requestTenantQrSession: async ({ userId, slug: s, companionMode }) => {
      qrCalls.push({ userId, slug: s, companionMode });
      return {
        qr: `2@MOCK_QR_TOKEN_${suffix},pub,identity,key`,
        expiresIn: 60,
        companionMode: companionMode || 'android',
        node: 'Server 1',
        routedNodeId: 'local',
      };
    },
    checkPhoneLiveStatus: async (phone) => ({
      connected: liveConnected && phone === scannedPhone,
      serverName: 'Server 1',
    }),
    disconnectPhoneSession: async () => {},
    reconnectPhoneSession: async () => {},
    fetchChannelPreview: async (url) => ({
      name: 'QR Channel',
      subscribers: null,
      description: '',
      imageUrl: null,
      inviteCode: url.split('/').pop() || '',
    }),
  });

  const app = express();
  app.use(express.json());
  app.use('/api/tenants', router);
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const baseUrl = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}/api/tenants`;

  try {
    // 1. Complete 5-step wizard with presetKey = 'royal-gold'
    const wizRes = await fetch(`${baseUrl}/wizard/complete`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${creator.token}`,
      },
      body: JSON.stringify({
        botName: 'ROYAL QR BOT',
        ownerName: 'Royal Owner',
        customSlug: slug,
        whatsappNumber: `92340${suffix.slice(0, 5)}11`,
        presetKey: 'royal-gold',
      }),
    });
    assert.equal(wizRes.status, 200);
    const wizJson = await wizRes.json();
    assert.equal(wizJson.data?.customization?.preset_name, 'royal-gold');
    assert.equal(wizJson.data?.customization?.background_style, 'royal-vault');

    // 2. Request QR session on public portal
    const qrStartTs = Date.now() - 500;
    const qrRes = await fetch(`${baseUrl}/public/${slug}/qr`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ companionMode: 'smb_android' }),
    });
    assert.equal(qrRes.status, 200);
    const qrJson = await qrRes.json();
    assert.match(String(qrJson.qr || ''), /^2@MOCK_QR_TOKEN_/);
    assert.equal(qrJson.expiresIn, 60);
    assert.equal(qrCalls.length, 1);
    assert.equal(qrCalls[0].companionMode, 'smb_android');

    // 3. Before scan, status?qr=1 reports connected: false
    const statusBefore = await (await fetch(`${baseUrl}/public/${slug}/status?qr=1&since=${qrStartTs}`)).json();
    assert.equal(statusBefore.data?.connected, false);

    // 4. Simulate QR scan completion bound to creator tenant
    liveConnected = true;
    tenantPlatform.recordTenantQrScanCompleted(creator.user.id, scannedPhone, 'Server 1');

    const statusAfter = await (await fetch(`${baseUrl}/public/${slug}/status?qr=1&since=${qrStartTs}`)).json();
    assert.equal(statusAfter.data?.connected, true);
    assert.equal(statusAfter.data?.phone, scannedPhone);
    assert.equal(tenantPlatform.isPhonePairedForTenant(creator.user.id, scannedPhone), true);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('resolvePairingHandshakeMode keeps native Android & SMB_ANDROID companion identities for .vv while preserving Chrome Web option', async () => {
  const {
    resolvePairingHandshakeMode,
    resolvePairingCompanionMode,
    getBrowserForCompanionMode,
    reconcileCompanionModeWithCredsPlatform,
    shouldFireInitQueriesForCreds,
    shouldSyncBotHistoryMessage,
  } = await import('./whatsapp.ts');
  assert.equal(resolvePairingHandshakeMode('android'), 'android');
  assert.equal(resolvePairingHandshakeMode('smb_android'), 'smb_android');
  assert.equal(resolvePairingHandshakeMode('business'), 'smb_android');
  assert.equal(resolvePairingHandshakeMode(undefined), 'android');
  assert.equal(resolvePairingHandshakeMode('chrome'), 'chrome');

  assert.equal(resolvePairingCompanionMode('android'), 'android');
  assert.equal(resolvePairingCompanionMode('smb_android'), 'smb_android');
  assert.equal(getBrowserForCompanionMode('chrome')[0], 'Ubuntu');
  assert.equal(getBrowserForCompanionMode('chrome')[1], 'Chrome');
  assert.equal(getBrowserForCompanionMode('android')[0], 'Chrome');
  assert.equal(getBrowserForCompanionMode('android')[1], 'Android');
  assert.equal(getBrowserForCompanionMode('smb_android')[0], 'Chrome');
  assert.equal(getBrowserForCompanionMode('smb_android')[1], 'SMBAndroid');
  assert.equal(reconcileCompanionModeWithCredsPlatform('android', 'smba'), 'smb_android');
  assert.equal(reconcileCompanionModeWithCredsPlatform('smb_android', 'android'), 'android');

  // Freshly paired session (accountSyncCounter === 0, not a restore) MUST fire init queries to exit "Logging in..."
  assert.equal(shouldFireInitQueriesForCreds({}, false), true);
  assert.equal(shouldFireInitQueriesForCreds({ accountSyncCounter: 0 }, false), true);
  // Already-synced sessions & startup restores MUST skip init queries to avoid boot 429 storms
  assert.equal(shouldFireInitQueriesForCreds({ accountSyncCounter: 1 }, false), false);
  assert.equal(shouldFireInitQueriesForCreds({ accountSyncCounter: 0 }, true), false);

  // INITIAL_BOOTSTRAP allowed for clean login & LID mappings, while heavy RECENT/FULL stay disabled
  assert.equal(shouldSyncBotHistoryMessage({ syncType: 0 }), true);
  assert.equal(shouldSyncBotHistoryMessage({ syncType: 3 }), false);
});

test('unbindPhoneFromTenants detaches another creator custom pairing code (e.g. WAQAR5AL) when pairing on the main site', () => {
  const suffix = `${Date.now().toString().slice(-5)}u`;
  const victimPhone = `92341${suffix}11`;
  const otherVisitorPhone = `92341${suffix}22`;
  const waqar = tenantPlatform.registerUser({
    username: `waqar_${suffix}`,
    email: `waqar_${suffix}@example.com`,
    password: 'PasswordWaqar123!',
  });

  tenantPlatform.upsertBotConfiguration(waqar.user.id, {
    bot_name: 'WAQAR MD',
    owner_name: 'Waqar',
    custom_slug: `waqar-bot-${suffix}`,
    whatsapp_number: victimPhone,
    custom_pairing_code: 'WAQAR5AL',
    wizard_completed: true,
  });
  tenantPlatform.recordPhonePairedForTenant(waqar.user.id, victimPhone, 'Server 1');
  tenantPlatform.recordPhonePairedForTenant(waqar.user.id, otherVisitorPhone, 'Server 1');

  assert.equal(tenantPlatform.resolveTenantBrandByPhone(victimPhone)?.customPairingCode, 'WAQAR5AL');

  // Unbinding victimPhone when pairing on the main portal cleanly removes Waqar's binding
  const detached = tenantPlatform.unbindPhoneFromTenants(victimPhone);
  assert.equal(detached, true);
  assert.equal(tenantPlatform.resolveTenantBrandByPhone(victimPhone), null);
  assert.equal(tenantPlatform.isPhonePairedForTenant(waqar.user.id, victimPhone), false);

  // Other phones legitimately paired under Waqar remain untouched
  assert.equal(tenantPlatform.resolveTenantBrandByPhone(otherVisitorPhone)?.customPairingCode, 'WAQAR5AL');
  assert.equal(tenantPlatform.isPhonePairedForTenant(waqar.user.id, otherVisitorPhone), true);
});

test('restorePlatformSnapshotJson preserves existing WhatsApp user toggles (autovv, autostatus, antidelete, mode) on startup restore', async () => {
  const { botDb } = await import('./db.ts');
  const suffix = String(Date.now()).slice(-6);
  const userPhone = `92340${suffix}77`;
  const creator = tenantPlatform.registerUser({
    username: `snapshot_keep_${suffix}`,
    email: `snapshot_keep_${suffix}@example.com`,
    password: 'Pass1234!',
  });
  const slug = `keep-prefs-${suffix}`;
  tenantPlatform.upsertBotConfiguration(creator.user.id, {
    bot_name: 'KEEP PREFS BOT',
    owner_name: 'Keep Owner',
    custom_slug: slug,
    whatsapp_number: userPhone,
    wizard_completed: true,
  });
  tenantPlatform.recordPhonePairedForTenant(creator.user.id, userPhone, 'Server 1');
  tenantPlatform.updateTenantBotControls(creator.user.id, {
    behavior: {
      prefix: '!',
      botMode: 'public',
      autoStatusView: false,
      autoStatusReact: false,
      antiDelete: false,
    },
  });

  // User later enables autovv, autostatus, antidelete, and private mode via WhatsApp commands
  const tsLater = Date.now() + 5000;
  botDb.updateSessionFeaturePrefs(
    userPhone,
    {
      customPrefix: '.',
      autoVv: true,
      autoVvTarget: 'dm',
      autoStatusView: true,
      autoStatusReact: true,
      antiDelete: true,
    },
    { timestamp: tsLater }
  );
  botDb.setSessionBotMode(userPhone, 'private', false, { timestamp: tsLater });

  // Simulate server restart restoring the tenant platform snapshot
  const snapshotJson = tenantPlatform.exportPlatformSnapshotJson();
  tenantPlatform.restorePlatformSnapshotJson(snapshotJson);

  const prefsAfter = botDb.getSessionFeaturePrefs(userPhone);
  assert.equal(prefsAfter.autoVv, true);
  assert.equal(prefsAfter.autoVvTarget, 'dm');
  assert.equal(prefsAfter.autoStatusView, true);
  assert.equal(prefsAfter.autoStatusReact, true);
  assert.equal(prefsAfter.antiDelete, true);
  assert.equal(prefsAfter.customPrefix, '.');
  assert.equal(botDb.getSessionBotMode(userPhone), 'private');
});

test('POST /wizard/complete and GET /public/:slug return fast without blocking on slow channel scrape or remote worker probes', async () => {
  const suffix = `${Date.now().toString().slice(-5)}f`;
  const creator = tenantPlatform.registerUser({
    username: `fastbot_${suffix}`,
    email: `fastbot_${suffix}@example.com`,
    password: 'PasswordFast123!',
  });

  const slug = `fast-bot-${suffix}`;
  const ownerPhone = `92345${suffix.slice(0, 5)}99`;
  let liveProbeCalls = 0;
  let channelScrapeCalls = 0;

  const router = createTenantRouter({
    syncClusterState: () => {},
    pairWhatsAppPhone: async ({ phone }) => ({
      phone,
      pairingCode: '11223344',
      formattedCode: '1122-3344',
      node: 'Server 1',
      routedNodeId: 'local',
    }),
    checkPhoneLiveStatus: async () => {
      liveProbeCalls += 1;
      await new Promise((r) => setTimeout(r, 3000));
      return { connected: true, serverName: 'Server 1' };
    },
    getPhoneSessionDetails: (phone) => ({
      connected: phone === ownerPhone,
      node: 'Server 1',
      connectedAt: Date.now(),
    }),
    disconnectPhoneSession: async () => {},
    reconnectPhoneSession: async () => {},
    fetchChannelPreview: async (url) => {
      channelScrapeCalls += 1;
      await new Promise((r) => setTimeout(r, 150));
      return {
        name: 'Async Resolved Channel',
        subscribers: null,
        description: '',
        imageUrl: null,
        inviteCode: url.split('/').pop() || '',
      };
    },
  });

  const app = express();
  app.use(express.json());
  app.use('/api/tenants', router);
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const baseUrl = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}/api/tenants`;

  try {
    const t0 = Date.now();
    const wizRes = await fetch(`${baseUrl}/wizard/complete`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${creator.token}`,
      },
      body: JSON.stringify({
        botName: 'TURBO BOT MD',
        ownerName: 'Speed Tester',
        customSlug: slug,
        whatsappNumber: ownerPhone,
        channelUrl: `https://whatsapp.com/channel/0029VbFast${suffix}`,
        presetKey: 'arctic-frost',
      }),
    });
    const wizElapsed = Date.now() - t0;
    assert.equal(wizRes.status, 200);
    assert.ok(wizElapsed < 500, `Expected POST /wizard/complete < 500ms, got ${wizElapsed}ms`);
    assert.equal(liveProbeCalls, 0, 'POST /wizard/complete must not trigger blocking remote live probes');

    const t1 = Date.now();
    const pubRes = await fetch(`${baseUrl}/public/${slug}`);
    const pubElapsed = Date.now() - t1;
    assert.equal(pubRes.status, 200);
    assert.ok(pubElapsed < 300, `Expected GET /public/:slug < 300ms, got ${pubElapsed}ms`);
    assert.equal(liveProbeCalls, 0, 'GET /public/:slug must not call blocking remote checkPhoneLiveStatus');
    assert.match(pubRes.headers.get('cache-control') || '', /stale-while-revalidate/i);

    const pubJson = await pubRes.json();
    assert.equal(pubJson.data?.botOnline, true);
    assert.equal(pubJson.data?.botName, 'TURBO BOT MD');
    assert.equal(pubJson.data?.customization?.preset_name, 'arctic-frost');
    assert.equal(pubJson.data?.effectivePairedLimit, 50);
    assert.equal(pubJson.data?.pairedCount, 1);
    assert.equal(pubJson.data?.remainingPairedSlots, 49);

    // Wait briefly for the non-blocking background channel preview to finish
    await new Promise((r) => setTimeout(r, 260));
    assert.equal(channelScrapeCalls, 1, 'Background channel scrape should still run asynchronously');
    const updatedCfg = tenantPlatform.getBotConfigBySlug(slug);
    assert.equal(updatedCfg?.channel_name, 'Async Resolved Channel');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    tenantPlatform.deleteAccount(creator.user.id);
  }
});

test('phoneToTenantCache stores lazy tenant-logo://<userId> ref for >32KB base64 logos and resolves on demand', () => {
  const suffix = String(Date.now()).slice(-6);
  const creator = tenantPlatform.registerUser({
    username: `biglogo_${suffix}`,
    email: `biglogo_${suffix}@example.com`,
    password: 'StrongPassword123!',
  });

  try {
    const ownerPhone = `92308${suffix.slice(0, 5)}88`;
    const bigBase64Logo = 'data:image/png;base64,' + 'A'.repeat(48_000);
    tenantPlatform.upsertBotConfiguration(creator.user.id, {
      bot_name: 'BIGLOGO MD',
      owner_name: 'Logo Tester',
      custom_slug: `biglogo-md-${suffix}`,
      whatsapp_number: ownerPhone,
      logo_url: bigBase64Logo,
      wizard_completed: true,
    });
    tenantPlatform.updatePageCustomization(creator.user.id, {
      logo_url: bigBase64Logo,
    });
    tenantPlatform.recordPhonePairedForTenant(creator.user.id, ownerPhone, 'Server 1');

    assert.ok(tenantPlatform.getTenantUserCount() >= 1);
    const brand = tenantPlatform.resolveTenantBrandByPhone(ownerPhone);
    assert.ok(brand, 'Brand should resolve by owner phone');
    assert.equal(
      brand.logoUrl,
      `tenant-logo://${creator.user.id}`,
      'Large >32KB base64 logo must NOT be pinned directly inside phoneToTenantCache'
    );
    assert.equal(
      tenantPlatform.resolveTenantLogoDataUrl(brand.logoUrl),
      bigBase64Logo,
      'resolveTenantLogoDataUrl must fetch the full base64 data URI lazily from SQLite'
    );

    tenantPlatform.clearRuntimeCaches();
    const reResolved = tenantPlatform.resolveTenantBrandByPhone(ownerPhone);
    assert.equal(reResolved?.logoUrl, `tenant-logo://${creator.user.id}`);
  } finally {
    tenantPlatform.deleteAccount(creator.user.id);
  }
});

test('Admin listing returns lazy /api/tenants/logo/:userId URL for >32KB logos, streams image, counts overview lightly, and skips clean snapshot flushes', async () => {
  const suffix = `${Date.now().toString().slice(-5)}k`;
  const beforeCounts = tenantPlatform.getAdminTenantCountsSummary();
  const creator = tenantPlatform.registerUser({
    username: `adminram_${suffix}`,
    email: `adminram_${suffix}@example.com`,
    password: 'StrongPassword123!',
  });

  const ownerPhone = `92327${suffix.slice(0, 5)}27`;
  const linkedPhone = `92328${suffix.slice(0, 5)}28`;
  // Valid PNG magic bytes + padding > 32KB base64 so lazy logo substitution triggers
  const pngPayload = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    Buffer.alloc(36_000, 0x42),
  ]);
  const bigPngDataUrl = `data:image/png;base64,${pngPayload.toString('base64')}`;

  const router = createTenantRouter({
    syncClusterState: () => {},
    pairWhatsAppPhone: async ({ phone }) => ({
      pairingCode: 'TEST1234',
      formattedCode: 'TEST-1234',
      phone,
      node: 'Server 1',
      routedNodeId: 'local',
    }),
    checkPhoneLiveStatus: async () => ({ connected: false }),
    disconnectPhoneSession: async () => {},
    reconnectPhoneSession: async () => {},
    fetchChannelPreview: async () => ({
      name: 'Preview',
      subscribers: null,
      description: '',
      imageUrl: null,
      inviteCode: '',
    }),
  });
  const app = express();
  app.use(express.json());
  app.use('/api/tenants', router);
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const baseUrl = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}/api/tenants`;

  const origExport = tenantPlatform.exportPlatformSnapshotJson.bind(tenantPlatform);
  let exportCalls = 0;

  try {
    tenantPlatform.upsertBotConfiguration(creator.user.id, {
      bot_name: 'ADMIN RAM MD',
      owner_name: 'RAM Guard',
      custom_slug: `admin-ram-${suffix}`,
      whatsapp_number: ownerPhone,
      logo_url: bigPngDataUrl,
      wizard_completed: true,
    });
    tenantPlatform.updatePageCustomization(creator.user.id, {
      logo_url: bigPngDataUrl,
    });
    tenantPlatform.recordPhonePairedForTenant(creator.user.id, linkedPhone, 'Server 1');

    // 1. listAllTenantRecordsForAdmin() must NOT embed the >32KB raw base64 logo
    const rows = tenantPlatform.listAllTenantRecordsForAdmin();
    const row = rows.find((r) => r.userId === creator.user.id);
    assert.ok(row, 'Creator should appear in admin tenant listing');
    assert.equal(
      row.logoUrl,
      `/api/tenants/logo/${creator.user.id}`,
      'Admin listing must return lazy URL for >32KB logos instead of raw base64'
    );

    // 2. getAdminTenantCountsSummary() reflects the new creator & paired phone without loading logos
    const afterCounts = tenantPlatform.getAdminTenantCountsSummary();
    assert.equal(afterCounts.totalCreatedBots, beforeCounts.totalCreatedBots + 1);
    assert.ok(afterCounts.totalTenantPairedPhones >= beforeCounts.totalTenantPairedPhones + 1);

    // 3. Public lazy logo endpoint streams binary image/png with long cache header
    const logoRes = await fetch(`${baseUrl}/logo/${creator.user.id}`);
    assert.equal(logoRes.status, 200);
    assert.match(logoRes.headers.get('content-type') || '', /image\/png/i);
    assert.match(logoRes.headers.get('cache-control') || '', /max-age=3600/i);
    const streamedBytes = Buffer.from(await logoRes.arrayBuffer());
    assert.equal(streamedBytes.length, pngPayload.length);
    assert.equal(streamedBytes.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');

    // 4. markTenantSnapshotClean() causes flushTenantSnapshotToDbNow() to skip redundant export
    (tenantPlatform as any).exportPlatformSnapshotJson = () => {
      exportCalls++;
      return origExport();
    };
    markTenantSnapshotClean();
    flushTenantSnapshotToDbNow(false);
    assert.equal(exportCalls, 0, 'Clean snapshot must skip redundant exportPlatformSnapshotJson()');

    flushTenantSnapshotToDbNow(true);
    assert.equal(exportCalls, 1, 'Forced flush must still export when explicitly requested');
  } finally {
    (tenantPlatform as any).exportPlatformSnapshotJson = origExport;
    await new Promise<void>((resolve) => server.close(() => resolve()));
    tenantPlatform.deleteAccount(creator.user.id);
  }
});

test('Public portal routes wait for waitForBootstrap before returning 404 and pass skipFullCloudVault=true during pairing', async () => {
  const suffix = `${Date.now().toString().slice(-5)}b`;
  const delayedSlug = `bootwait-${suffix}`;
  let restoredUserId: string | null = null;
  let syncCalls: Array<any> = [];
  let waitBootstrapCalled = 0;

  let triggerRestore!: () => void;
  const restorePromise = new Promise<void>((resolve) => {
    triggerRestore = resolve;
  });

  const router = createTenantRouter({
    syncClusterState: (opts) => {
      syncCalls.push(opts ?? null);
    },
    waitForBootstrap: async () => {
      waitBootstrapCalled++;
      await restorePromise;
    },
    pairWhatsAppPhone: async ({ phone }) => ({
      pairingCode: 'BOOT1234',
      formattedCode: 'BOOT-1234',
      phone,
      node: 'Server 1',
      routedNodeId: 'local',
    }),
    checkPhoneLiveStatus: async () => ({ connected: false }),
    disconnectPhoneSession: async () => {},
    reconnectPhoneSession: async () => {},
    fetchChannelPreview: async () => ({
      name: 'Preview',
      subscribers: null,
      description: '',
      imageUrl: null,
      inviteCode: '',
    }),
  });

  const app = express();
  app.use(express.json());
  app.use('/api/tenants', router);
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const baseUrl = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}/api/tenants`;

  try {
    // Request arrives BEFORE bootstrap restores the creator account
    const pendingReq = fetch(`${baseUrl}/public/${delayedSlug}`);

    // Simulate async cloud restore finishing after 40ms
    await new Promise((r) => setTimeout(r, 40));
    const creator = tenantPlatform.registerUser({
      username: `bootuser_${suffix}`,
      email: `bootuser_${suffix}@example.com`,
      password: 'StrongPassword123!',
    });
    restoredUserId = creator.user.id;
    tenantPlatform.upsertBotConfiguration(creator.user.id, {
      bot_name: 'BOOT WAIT BOT',
      owner_name: 'Boot Tester',
      custom_slug: delayedSlug,
      whatsapp_number: `92301${suffix.slice(0, 5)}01`,
      wizard_completed: true,
    });
    triggerRestore();

    const getRes = await pendingReq;
    assert.equal(getRes.status, 200, 'GET /public/:slug must wait for bootstrap instead of returning transient 404');
    assert.equal(waitBootstrapCalled, 1);
    const getJson = (await getRes.json()) as any;
    assert.equal(getJson.success, true);
    assert.equal(getJson.data.slug, delayedSlug);

    // Pairing must succeed and pass { skipFullCloudVault: true } to avoid heavy vault sync mid-handshake
    const pairRes = await fetch(`${baseUrl}/public/${delayedSlug}/pair`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phoneNumber: `92302${suffix.slice(0, 5)}02` }),
    });
    assert.equal(pairRes.status, 200);
    const pairJson = (await pairRes.json()) as any;
    assert.equal(pairJson.code, 'BOOT1234');
    assert.deepEqual(syncCalls[syncCalls.length - 1], { skipFullCloudVault: true });

    // Unknown slug still returns 404 cleanly once bootstrap settles
    const missRes = await fetch(`${baseUrl}/public/non-existent-${suffix}`);
    assert.equal(missRes.status, 404);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    if (restoredUserId) tenantPlatform.deleteAccount(restoredUserId);
  }
});

test('Cluster sync propagates tenant branding & pairedPhones to workers without leaking secrets or overwriting with main owner settings', () => {
  const tmpSuffix = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const primaryDbPath = path.join(os.tmpdir(), `ali-md-tenant-primary-${tmpSuffix}.sqlite`);
  const workerDbPath = path.join(os.tmpdir(), `ali-md-tenant-worker-${tmpSuffix}.sqlite`);

  try {
    const primaryDb = new BotDatabase(primaryDbPath);
    const workerDb = new BotDatabase(workerDbPath);

    const largeLogo = `data:image/png;base64,${'A'.repeat(24 * 1024)}`;
    const giantWallpaper = `data:image/png;base64,${'W'.repeat(420 * 1024)}`;
    const tenantSnapshot = JSON.stringify({
      v: 1,
      updatedAt: 1760000000000,
      users: [
        {
          id: 'tenant-u1',
          username: 'zainbot',
          email: 'zain@example.com',
          password_hash: 'SECRET_HASH_MUST_NOT_SYNC',
          created_at: 1760000000000,
          updated_at: 1760000000000,
        },
      ],
      configs: [
        {
          id: 'cfg-1',
          user_id: 'tenant-u1',
          bot_name: 'ZAIN XMD',
          owner_name: 'Zain Malik',
          description: 'Custom bot',
          logo_url: largeLogo,
          whatsapp_number: '923009991122',
          connection_method: 'cloud_companion',
          whatsapp_config_json: JSON.stringify({ pairedPhones: ['923009991122', '923118882233'] }),
          channel_url: 'https://whatsapp.com/channel/0029VaZainCustom123',
          channel_jid: '120363999111222333@newsletter',
          channel_name: 'Zain Official Channel',
          channel_forwarding_enabled: 1,
          custom_slug: 'zain-xmd',
          wizard_completed: 1,
          created_at: 1760000000000,
          updated_at: 1760000000000,
        },
      ],
      pages: [
        {
          user_id: 'tenant-u1',
          logo_url: largeLogo,
          wallpaper_url: giantWallpaper,
          updated_at: 1760000000000,
        },
      ],
      connections: [
        {
          id: 'conn-1',
          user_id: 'tenant-u1',
          connection_status: 'connected',
          connected_phone: '923009991122',
          routed_node: 'Server 2',
          created_at: 1760000000000,
          updated_at: 1760000000000,
        },
      ],
      sessions: [{ token: 'SECRET_SESSION_TOKEN', user_id: 'tenant-u1', expires_at: Date.now() + 999999 }],
    });

    primaryDb.updateSetting('multi_tenant_platform_snapshot_v1', tenantSnapshot);

    // 1. Vault compaction strips giant wallpaper FIRST and preserves tenant logo instead of blanking it!
    const vaultSnap = primaryDb.getSettingsSnapshotForSettingsVault(false);
    const parsedVaultTenant = JSON.parse(vaultSnap.multi_tenant_platform_snapshot_v1);
    assert.equal(parsedVaultTenant.pages[0].wallpaper_url, '', 'Giant wallpaper must be stripped first');
    assert.equal(
      parsedVaultTenant.configs[0].logo_url,
      largeLogo,
      'Tenant DP must survive vault compaction once giant wallpaper is stripped'
    );

    // 2. Cluster sync snapshot includes compact secret-free tenantSnapshot with tenant-logo:// pointer
    const compactCluster = compactTenantSnapshotForClusterSync(tenantSnapshot);
    assert.ok(compactCluster.length > 10 && compactCluster.length < 4096);
    assert.ok(!compactCluster.includes('SECRET_HASH_MUST_NOT_SYNC'));
    assert.ok(!compactCluster.includes('SECRET_SESSION_TOKEN'));
    const parsedCluster = JSON.parse(compactCluster);
    assert.equal(parsedCluster.configs[0].bot_name, 'ZAIN XMD');
    assert.equal(parsedCluster.configs[0].logo_url, 'tenant-logo://tenant-u1');
    assert.equal(parsedCluster.configs[0].channel_url, 'https://whatsapp.com/channel/0029VaZainCustom123');

    // 3. Merging a compacted pointer into a full snapshot NEVER overwrites the real base64 DP!
    assert.equal(pickBestMediaValue('tenant-logo://tenant-u1', largeLogo, true), largeLogo);
    assert.equal(pickBestMediaValue('', 'tenant-logo://tenant-u1', true), 'tenant-logo://tenant-u1');
    const mergedBack = mergeTenantPlatformSnapshotJson(tenantSnapshot, compactCluster, { allowDeletion: false });
    const parsedMergedBack = JSON.parse(mergedBack);
    assert.equal(parsedMergedBack.configs[0].logo_url, largeLogo);

    // 4. Primary updates Main Owner settings -> Worker syncs BOTH main owner settings AND tenant branding
    let workerRestoredTenantJson = '';
    workerDb.setOnTenantSnapshotRestored((json) => {
      workerRestoredTenantJson = json;
    });
    primaryDb.updateSetting('bot_name', 'MAIN OWNER UPDATED MD');
    primaryDb.updateSetting('menu_forward_channel_link', 'https://whatsapp.com/channel/0029VaOwnerMain999');

    const clusterSnap = primaryDb.getClusterSyncSnapshot('https://primary.herokuapp.com');
    assert.ok(clusterSnap.tenantSnapshot, 'Cluster sync snapshot must carry compact tenant branding');
    const applied = workerDb.applyClusterSyncSnapshot(clusterSnap);
    assert.equal(applied.syncHash, primaryDb.getClusterConfigSyncHash());
    assert.equal(
      workerDb.getClusterConfigSyncHash(),
      primaryDb.getClusterConfigSyncHash(),
      'Worker and Primary cluster sync hashes must match after applying tenantSnapshot'
    );
    assert.ok(workerRestoredTenantJson, 'Worker must invoke onTenantSnapshotRestored after cluster sync');
    const workerTenant = JSON.parse(workerDb.getSetting('multi_tenant_platform_snapshot_v1') || '{}');
    assert.equal(workerTenant.configs[0].bot_name, 'ZAIN XMD');
    assert.equal(workerTenant.configs[0].owner_name, 'Zain Malik');
    assert.equal(workerTenant.configs[0].logo_url, 'tenant-logo://tenant-u1');
    assert.equal(workerTenant.configs[0].channel_url, 'https://whatsapp.com/channel/0029VaZainCustom123');
    assert.deepEqual(JSON.parse(workerTenant.configs[0].whatsapp_config_json).pairedPhones, [
      '923009991122',
      '923118882233',
    ]);

    primaryDb.close();
    workerDb.close();
  } finally {
    for (const base of [primaryDbPath, workerDbPath]) {
      for (const suffix of ['', '-wal', '-shm']) {
        if (fs.existsSync(`${base}${suffix}`)) fs.unlinkSync(`${base}${suffix}`);
      }
    }
  }
});

test('tenant_binding.json compacts large DPs, writes for pairing code sessions, and restores branding after cache clear', () => {
  const suffix = `${Date.now().toString().slice(-5)}c`;
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), `ali-md-binding-${suffix}-`));
  const phone = `92309${suffix.slice(0, 5)}77`;
  const bigLogo = `data:image/png;base64,${'B'.repeat(20 * 1024)}`;

  try {
    const compacted = compactTenantBrandForBindingFile({
      userId: `u-bind-${suffix}`,
      slug: `bind-${suffix}`,
      botName: 'BIND TEST MD',
      ownerName: 'Bind Owner',
      description: 'Test',
      logoUrl: bigLogo,
      whatsappNumber: phone,
      channelUrl: 'https://whatsapp.com/channel/0029VaBindTest999',
      channelJid: '120363888777666555@newsletter',
      channelName: 'Bind Channel',
      channelForwardingEnabled: true,
    });
    assert.equal(compacted?.logoUrl, `tenant-logo://u-bind-${suffix}`);

    // Register external brand (simulating Worker forwarded pairing), write binding file, then clear caches
    tenantPlatform.registerExternalPhoneBrand(phone, compacted!);
    ensureTenantBindingFileForPhone(tmpDir, phone);

    const readBack = readTenantBinding(tmpDir);
    assert.ok(readBack, 'tenant_binding.json must be written by ensureTenantBindingFileForPhone');
    assert.equal(readBack?.tenantUserId, `u-bind-${suffix}`);
    assert.equal(readBack?.tenantBrand?.botName, 'BIND TEST MD');
    assert.equal(readBack?.tenantBrand?.logoUrl, `tenant-logo://u-bind-${suffix}`);
    assert.equal(readBack?.tenantBrand?.channelUrl, 'https://whatsapp.com/channel/0029VaBindTest999');

    // Simulate Worker reboot where RAM caches & externalPhoneBrands were wiped
    (tenantPlatform as any).externalPhoneBrands.delete(phone);
    tenantPlatform.clearRuntimeCaches();
    assert.equal(tenantPlatform.resolveTenantBrandByPhone(phone), null);

    // Re-applying tenant_binding.json restores exact tenant branding immediately
    applyTenantBindingForPhone(tmpDir, phone);
    const restored = tenantPlatform.resolveTenantBrandByPhone(phone);
    assert.ok(restored, 'applyTenantBindingForPhone must restore tenant brand after restart');
    assert.equal(restored?.botName, 'BIND TEST MD');
    assert.equal(restored?.ownerName, 'Bind Owner');
    assert.equal(restored?.logoUrl, `tenant-logo://u-bind-${suffix}`);
    assert.equal(restored?.channelUrl, 'https://whatsapp.com/channel/0029VaBindTest999');

    // Clean up external binding
    writeTenantBinding(tmpDir, null);
    assert.equal(readTenantBinding(tmpDir), null);
  } finally {
    (tenantPlatform as any).externalPhoneBrands.delete(phone);
    tenantPlatform.clearRuntimeCaches();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

function createIsolatedTenantService() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tenant-iso-'));
  const dbPath = path.join(dir, 'tenant.sqlite');
  const db = new DatabaseSync(dbPath);
  const svc = new TenantPlatformService(db);
  return {
    db,
    svc,
    cleanup: () => {
      try {
        db.close();
      } catch {}
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

test('Direction 1: Main-Site unbind tombstone survives Cloud Vault & Worker snapshot merges without resurrecting old creator link', () => {
  const { svc, cleanup } = createIsolatedTenantService();
  const phone = '923008811223';
  try {
    const reg = svc.registerUser({
      username: 'creator_leak_a',
      email: 'creator_leak_a@example.com',
      password: 'Password123!',
    });
    svc.upsertBotConfiguration(reg.user.id, {
      bot_name: 'CREATOR A MD',
      owner_name: 'Creator A',
      whatsapp_number: phone,
      channel_url: 'https://whatsapp.com/channel/0029VaCreatorALeak',
      channel_name: 'Creator A Official',
      custom_slug: 'creator-a-leak',
      wizard_completed: 1,
    });
    svc.recordPhonePairedForTenant(reg.user.id, phone, 'Server 2');
    assert.equal(svc.resolveTenantBrandByPhone(phone)?.botName, 'CREATOR A MD');

    // Simulate stale Cloud Vault / Worker snapshot captured BEFORE Main-Site unbind
    const staleVaultSnap = svc.exportPlatformSnapshotJson();

    // User reconnects on Main Site -> unbind with tombstone newer than pairing
    const unbindTs = Date.now() + 5_000;
    svc.unbindPhoneFromTenants(phone, unbindTs);
    assert.equal(svc.resolveTenantBrandByPhone(phone), null, 'Phone must immediately resolve to Main Bot after unbind');

    const freshLocalSnap = svc.exportPlatformSnapshotJson();
    const parsedFresh = JSON.parse(freshLocalSnap);
    assert.ok(
      Array.isArray(parsedFresh.unboundPhones) &&
        parsedFresh.unboundPhones.some((u: any) => u.phone === phone && u.unboundAt >= unbindTs),
      'Exported snapshot must carry durable unboundPhones tombstone'
    );

    // Compact snapshot for Worker sync MUST also carry unboundPhones tombstone
    const compacted = compactTenantSnapshotForClusterSync(freshLocalSnap);
    const parsedCompact = JSON.parse(compacted);
    assert.ok(
      Array.isArray(parsedCompact.unboundPhones) &&
        parsedCompact.unboundPhones.some((u: any) => u.phone === phone),
      'Compacted cluster snapshot must propagate unboundPhones tombstones to Workers'
    );

    // Merge in BOTH orders against stale Cloud Vault snapshot (which still has phone in pairedPhones, whatsapp_number, connected_phone)
    const mergedLocalFirst = mergeTenantPlatformSnapshotJson(freshLocalSnap, staleVaultSnap);
    const mergedStaleFirst = mergeTenantPlatformSnapshotJson(staleVaultSnap, freshLocalSnap);

    for (const merged of [mergedLocalFirst, mergedStaleFirst]) {
      const mObj = JSON.parse(merged);
      const cfg = mObj.configs.find((c: any) => c.user_id === reg.user.id);
      const conn = mObj.connections.find((c: any) => c.user_id === reg.user.id);
      const cfgJson = JSON.parse(cfg.whatsapp_config_json || '{}');
      assert.equal(cfg.whatsapp_number, '', 'Stale whatsapp_number must NOT be resurrected after unbind');
      assert.ok(
        !Array.isArray(cfgJson.pairedPhones) || !cfgJson.pairedPhones.includes(phone),
        'Stale pairedPhones must NOT resurrect unbound phone'
      );
      assert.equal(conn?.connected_phone || '', '', 'Stale connected_phone must NOT be resurrected after unbind');
    }

    // Restoring stale Cloud Vault snapshot directly into SQLite also MUST NOT resurrect the phone!
    svc.restorePlatformSnapshotJson(staleVaultSnap);
    assert.equal(
      svc.resolveTenantBrandByPhone(phone),
      null,
      'Restoring older Cloud Vault snapshot must NEVER resurrect a Main-Site unbound phone'
    );
  } finally {
    cleanup();
  }
});

test('Direction 1: Unverified whatsapp_number wizard input cannot hijack another creator verified phone or an unbound Main-Site phone', () => {
  const { svc, cleanup } = createIsolatedTenantService();
  const phone = '923008811225';
  try {
    const a = svc.registerUser({
      username: 'verified_owner_a',
      email: 'verified_owner_a@example.com',
      password: 'Password123!',
    });
    const b = svc.registerUser({
      username: 'hijacker_b',
      email: 'hijacker_b@example.com',
      password: 'Password123!',
    });

    svc.upsertBotConfiguration(a.user.id, {
      bot_name: 'GENUINE BOT A',
      owner_name: 'Owner A',
      channel_url: 'https://whatsapp.com/channel/0029VaGenuineA',
      custom_slug: 'genuine-bot-a',
      wizard_completed: 1,
    });
    // Creator A legitimately pairs the phone
    svc.recordPhonePairedForTenant(a.user.id, phone, 'Server 1');

    // Later, Creator B types the SAME phone into their wizard whatsapp_number field WITHOUT pairing it!
    svc.upsertBotConfiguration(b.user.id, {
      bot_name: 'FAKE HIJACK BOT B',
      owner_name: 'Hijacker B',
      whatsapp_number: phone,
      channel_url: 'https://whatsapp.com/channel/0029VaHijackB',
      custom_slug: 'fake-hijack-b',
      wizard_completed: 1,
    });

    svc.clearRuntimeCaches();
    assert.equal(
      svc.resolveTenantBrandByPhone(phone)?.botName,
      'GENUINE BOT A',
      'Verified pairing on Creator A must ALWAYS take priority over unverified whatsapp_number on Creator B'
    );

    // Now the user moves back to Main Site -> unbind clears BOTH and prevents B from hijacking
    svc.unbindPhoneFromTenants(phone, Date.now() + 5_000);
    svc.clearRuntimeCaches();
    assert.equal(
      svc.resolveTenantBrandByPhone(phone),
      null,
      'After Main-Site unbind, phone must resolve to Main Bot (null)'
    );
  } finally {
    cleanup();
  }
});

test('Direction 1: Stale disk tenant_binding.json is scrubbed after Main-Site unbind, and mainSiteOnly marker cleanly detaches on connect', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tenant-unbind-disk-'));
  const phone = `92377${Math.floor(1000000 + Math.random() * 8999999)}`;
  const t1 = Date.now() - 10_000;
  const t2 = Date.now() + 2_000;
  try {
    // 1. Write an older creator binding file on disk (as if from an older session backup)
    writeTenantBinding(tmpDir, {
      tenantUserId: 'u-old-creator',
      tenantBrand: {
        userId: 'u-old-creator',
        slug: 'old-creator',
        botName: 'OLD CREATOR MD',
        ownerName: 'Old Creator',
        description: '',
        logoUrl: '',
        whatsappNumber: phone,
        channelUrl: 'https://whatsapp.com/channel/0029VaOldCreator',
        channelJid: '',
        channelName: 'Old Creator Channel',
        channelForwardingEnabled: true,
      },
      updatedAt: t1,
    });

    // 2. User unbinds on Main Site at t2 > t1
    tenantPlatform.unbindPhoneFromTenants(phone, t2);

    // 3. Reconnect/restore calls applyTenantBindingForPhone -> stale file MUST be ignored & deleted!
    applyTenantBindingForPhone(tmpDir, phone);
    assert.equal(
      tenantPlatform.resolveTenantBrandByPhone(phone),
      null,
      'Stale tenant_binding.json older than unbind tombstone must NEVER re-apply old creator brand'
    );
    assert.equal(readTenantBinding(tmpDir), null, 'Stale tenant_binding.json must be deleted from disk');

    // 4. Now suppose phone legitimately pairs on a new creator at t3 > t2, then later scans Main-Site QR (mainSiteOnly: true)
    const t3 = t2 + 5_000;
    tenantPlatform.registerExternalPhoneBrand(
      phone,
      {
        userId: 'u-new-creator',
        slug: 'new-creator',
        botName: 'NEW CREATOR MD',
        ownerName: 'New Creator',
        description: '',
        logoUrl: '',
        whatsappNumber: phone,
        channelUrl: 'https://whatsapp.com/channel/0029VaNewCreator',
        channelJid: '',
        channelName: 'New Creator Channel',
        channelForwardingEnabled: true,
      },
      t3
    );
    assert.equal(tenantPlatform.resolveTenantBrandByPhone(phone)?.botName, 'NEW CREATOR MD');

    const t4 = t3 + 5_000;
    writeTenantBinding(tmpDir, { mainSiteOnly: true, updatedAt: t4 });
    applyTenantBindingForPhone(tmpDir, phone);
    assert.equal(
      tenantPlatform.resolveTenantBrandByPhone(phone),
      null,
      'mainSiteOnly binding applied on connect must cleanly detach creator branding'
    );
    assert.equal(readTenantBinding(tmpDir), null, 'mainSiteOnly marker file must be removed after applying');
  } finally {
    (tenantPlatform as any).externalPhoneBrands.delete(phone);
    (tenantPlatform as any).externalPhoneBrandTimestamps?.delete(phone);
    (tenantPlatform as any).unboundPhoneMap?.delete(phone);
    try {
      botDb.getRawDatabase().prepare('DELETE FROM tenant_phone_unbinds WHERE phone = ?').run(phone);
    } catch {}
    tenantPlatform.clearRuntimeCaches();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Direction 2: Worker server cluster sync hydrates Bot Creator branding & channel updates without falling back to Main Bot', () => {
  const primaryTenant = createIsolatedTenantService();
  const workerTenant = createIsolatedTenantService();
  const workerDbDir = fs.mkdtempSync(path.join(os.tmpdir(), 'worker-cluster-hydrate-'));
  const workerDb = new BotDatabase(path.join(workerDbDir, 'worker.sqlite'));
  const phone = '923008811226';

  try {
    const reg = primaryTenant.svc.registerUser({
      username: 'nova_creator',
      email: 'nova_creator@example.com',
      password: 'Password123!',
    });
    primaryTenant.svc.upsertBotConfiguration(reg.user.id, {
      bot_name: 'NOVA MD',
      owner_name: 'Nova Owner',
      channel_url: 'https://whatsapp.com/channel/0029VaNovaV1',
      channel_name: 'Nova Channel V1',
      custom_slug: 'nova-md',
      wizard_completed: 1,
    });
    primaryTenant.svc.recordPhonePairedForTenant(reg.user.id, phone, 'Server 3');

    // Primary compacts tenant snapshot for Cluster Sync
    const fullPrimarySnap = primaryTenant.svc.exportPlatformSnapshotJson();
    const compactSnap = compactTenantSnapshotForClusterSync(fullPrimarySnap);
    assert.ok(compactSnap.length > 20, 'Compacted cluster snapshot must be non-empty');

    // Worker receives ClusterSyncSnapshot (simulating applyIncomingClusterSnapshot)
    workerDb.applyClusterSyncSnapshot({ tenantSnapshot: compactSnap });
    const workerMergedSnap = workerDb.getSetting('multi_tenant_platform_snapshot_v1');
    const restoredCount = workerTenant.svc.restorePlatformSnapshotJson(workerMergedSnap);
    assert.ok(restoredCount >= 1, 'Worker tenantPlatform must hydrate creator configs from compacted snapshot');

    const resolvedV1 = workerTenant.svc.resolveTenantBrandByPhone(phone);
    assert.ok(resolvedV1, 'Worker must resolve creator brand (never fall back to Main Bot)');
    assert.equal(resolvedV1?.botName, 'NOVA MD');
    assert.equal(resolvedV1?.channelUrl, 'https://whatsapp.com/channel/0029VaNovaV1');

    // Creator updates channel link on Primary -> Worker receives updated snapshot and refreshes brand (even with RAM externalPhoneBrands!)
    workerTenant.svc.registerExternalPhoneBrand(phone, resolvedV1!, Date.now());
    primaryTenant.svc.upsertBotConfiguration(reg.user.id, {
      bot_name: 'NOVA PRO MD',
      channel_url: 'https://whatsapp.com/channel/0029VaNovaV2',
      channel_name: 'Nova Channel V2',
    });
    // Ensure strictly newer timestamp for the updated config
    primaryTenant.db
      .prepare('UPDATE bot_configurations SET updated_at = updated_at + 5000 WHERE user_id = ?')
      .run(reg.user.id);

    const compactSnapV2 = compactTenantSnapshotForClusterSync(
      primaryTenant.svc.exportPlatformSnapshotJson()
    );
    workerDb.applyClusterSyncSnapshot({ tenantSnapshot: compactSnapV2 });
    workerTenant.svc.restorePlatformSnapshotJson(workerDb.getSetting('multi_tenant_platform_snapshot_v1'));

    const resolvedV2 = workerTenant.svc.resolveTenantBrandByPhone(phone);
    assert.equal(resolvedV2?.botName, 'NOVA PRO MD', 'Worker must reflect updated creator bot name');
    assert.equal(
      resolvedV2?.channelUrl,
      'https://whatsapp.com/channel/0029VaNovaV2',
      'Worker must reflect updated creator channel link'
    );
  } finally {
    primaryTenant.cleanup();
    workerTenant.cleanup();
    workerDb.close();
    fs.rmSync(workerDbDir, { recursive: true, force: true });
  }
});

test('Cross-tenant move (Creator A -> Creator B) survives stale snapshot merges without Creator A resurrecting the phone', () => {
  const { svc, db, cleanup } = createIsolatedTenantService();
  const phone = '923008811227';
  try {
    const a = svc.registerUser({
      username: 'move_creator_a',
      email: 'move_creator_a@example.com',
      password: 'Password123!',
    });
    const b = svc.registerUser({
      username: 'move_creator_b',
      email: 'move_creator_b@example.com',
      password: 'Password123!',
    });
    svc.upsertBotConfiguration(a.user.id, {
      bot_name: 'CREATOR A',
      owner_name: 'A',
      channel_url: 'https://whatsapp.com/channel/0029VaMoveA',
      custom_slug: 'move-a',
      wizard_completed: 1,
    });
    svc.upsertBotConfiguration(b.user.id, {
      bot_name: 'CREATOR B',
      owner_name: 'B',
      channel_url: 'https://whatsapp.com/channel/0029VaMoveB',
      custom_slug: 'move-b',
      wizard_completed: 1,
    });

    // Step 1: Phone pairs on Creator A at t1
    svc.recordPhonePairedForTenant(a.user.id, phone, 'Server 1');
    const staleSnapA = svc.exportPlatformSnapshotJson();

    // Step 2: Advance timestamps so Creator B pairing is strictly newer (t2 > t1)
    db.prepare('UPDATE bot_configurations SET updated_at = updated_at - 10000 WHERE user_id = ?').run(a.user.id);
    db.prepare('UPDATE connection_records SET updated_at = updated_at - 10000 WHERE user_id = ?').run(a.user.id);
    svc.recordPhonePairedForTenant(b.user.id, phone, 'Server 2');
    // Push B's pairedPhoneTimestamp forward slightly so it is strictly newer than staleSnapA
    const bCfg = svc.getBotConfigByUserId(b.user.id)!;
    const bJson = JSON.parse(bCfg.whatsapp_config_json || '{}');
    bJson.pairedPhoneTimestamps = { ...(bJson.pairedPhoneTimestamps || {}), [phone]: Date.now() + 10_000 };
    db.prepare('UPDATE bot_configurations SET whatsapp_config_json = ?, updated_at = ? WHERE user_id = ?').run(
      JSON.stringify(bJson),
      Date.now() + 10_000,
      b.user.id
    );
    db.prepare('UPDATE connection_records SET updated_at = ? WHERE user_id = ?').run(
      Date.now() + 10_000,
      b.user.id
    );

    const freshSnapB = svc.exportPlatformSnapshotJson();
    const merged = mergeTenantPlatformSnapshotJson(staleSnapA, freshSnapB);
    const parsedMerged = JSON.parse(merged);

    const mergedA = parsedMerged.configs.find((c: any) => c.user_id === a.user.id);
    const mergedB = parsedMerged.configs.find((c: any) => c.user_id === b.user.id);
    const mergedAJson = JSON.parse(mergedA.whatsapp_config_json || '{}');
    const mergedBJson = JSON.parse(mergedB.whatsapp_config_json || '{}');

    assert.ok(
      !Array.isArray(mergedAJson.pairedPhones) || !mergedAJson.pairedPhones.includes(phone),
      'Creator A must NOT resurrect moved phone from stale snapshot'
    );
    assert.ok(
      Array.isArray(mergedBJson.pairedPhones) && mergedBJson.pairedPhones.includes(phone),
      'Creator B must retain ownership of the moved phone'
    );

    svc.restorePlatformSnapshotJson(merged);
    assert.equal(svc.resolveTenantBrandByPhone(phone)?.botName, 'CREATOR B');
  } finally {
    cleanup();
  }
});

test('Baileys pairing patches emit webInfo for SMB_ANDROID/ANDROID, canonical CHROME platform ID, and safe link_code_companion_reg guard', async () => {
  const { proto } = await import('@whiskeysockets/baileys');
  const validateConnPath = path.resolve(
    process.cwd(),
    'node_modules',
    '@whiskeysockets',
    'baileys',
    'lib',
    'Utils',
    'validate-connection.js'
  );
  const regUtilsPath = path.resolve(
    process.cwd(),
    'node_modules',
    '@whiskeysockets',
    'baileys',
    'lib',
    'Utils',
    'companion-reg-client-utils.js'
  );
  const recvPath = path.resolve(
    process.cwd(),
    'node_modules',
    '@whiskeysockets',
    'baileys',
    'lib',
    'Socket',
    'messages-recv.js'
  );

  const { generateRegistrationNode, generateLoginNode } = await import(validateConnPath);
  const { getCompanionPlatformId } = await import(regUtilsPath);

  const fakeCreds = {
    registrationId: 12345,
    signedIdentityKey: { public: Buffer.alloc(32, 1), private: Buffer.alloc(32, 2) },
    signedPreKey: {
      keyId: 1,
      keyPair: { public: Buffer.alloc(32, 3), private: Buffer.alloc(32, 4) },
      signature: Buffer.alloc(64, 5),
    },
  };

  const smbConfig = {
    version: [2, 3000, 1058919562],
    browser: ['Chrome', 'SMBAndroid', ''],
    countryCode: 'US',
    syncFullHistory: false,
  };
  const androidConfig = {
    version: [2, 3000, 1058919562],
    browser: ['Chrome', 'Android', ''],
    countryCode: 'US',
    syncFullHistory: false,
  };

  const smbReg = generateRegistrationNode(fakeCreds, smbConfig);
  assert.equal(smbReg.userAgent?.platform, proto.ClientPayload.UserAgent.Platform.SMB_ANDROID);
  assert.equal(
    smbReg.webInfo?.webSubPlatform,
    proto.ClientPayload.WebInfo.WebSubPlatform.WEB_BROWSER,
    'SMB_ANDROID registration MUST include webInfo.webSubPlatform=WEB_BROWSER for WhatsApp Business linking'
  );
  const smbDeviceProps = proto.DeviceProps.decode(smbReg.devicePairingData.deviceProps);
  assert.equal(smbDeviceProps.platformType, proto.DeviceProps.PlatformType.ANDROID_PHONE);

  const smbLogin = generateLoginNode('923710988026:1@s.whatsapp.net', smbConfig);
  assert.equal(smbLogin.userAgent?.platform, proto.ClientPayload.UserAgent.Platform.SMB_ANDROID);
  assert.equal(smbLogin.webInfo?.webSubPlatform, proto.ClientPayload.WebInfo.WebSubPlatform.WEB_BROWSER);

  const androidReg = generateRegistrationNode(fakeCreds, androidConfig);
  assert.equal(androidReg.userAgent?.platform, proto.ClientPayload.UserAgent.Platform.ANDROID);
  assert.equal(androidReg.webInfo?.webSubPlatform, proto.ClientPayload.WebInfo.WebSubPlatform.WEB_BROWSER);

  // Canonical CHROME ('1') platform ID for Android & SMBAndroid QR/native pairing
  assert.equal(getCompanionPlatformId(['Chrome', 'SMBAndroid', '']), '1');
  assert.equal(getCompanionPlatformId(['Chrome', 'Android', '']), '1');
  assert.equal(getCompanionPlatformId(['Ubuntu', 'Chrome', '22.04.4']), '1');

  // Guard against Invalid buffer crash on non-primary_hello link_code_companion_reg notifications
  const recvSrc = fs.readFileSync(recvPath, 'utf-8');
  assert.ok(
    recvSrc.includes('__ALIX_SAFE_LINK_CODE_REG__') ||
      recvSrc.includes("if (linkCodeCompanionReg?.attrs.stage !== 'primary_hello')")
  );
  assert.ok(recvSrc.includes('__ALIX_LOG_LINK_CODE_ERROR__'));

  const socketPath = path.resolve(process.cwd(), 'node_modules', '@whiskeysockets', 'baileys', 'lib', 'Socket', 'socket.js');
  const socketSrc = fs.readFileSync(socketPath, 'utf-8');
  assert.ok(socketSrc.includes('__ALIX_FAST_INITIAL_PREKEYS__'));
  assert.ok(socketSrc.includes('CB:notification,type:companion_reg_refresh'));
});

test('WhatsApp Business pairing helpers accurately detect business profiles, align creds.platform, and preserve sessions across 515/516/isNewLogin closes', async () => {
  const {
    isBusinessProfileDetected,
    reconcileCompanionModeWithCredsPlatform,
    shouldFinalizePairedSessionOnClose,
  } = await import('./whatsapp.ts');

  // Business profile detection: zero false positives on personal stubs, true on real WA Business
  assert.equal(isBusinessProfileDetected(null), false);
  assert.equal(isBusinessProfileDetected(undefined), false);
  assert.equal(isBusinessProfileDetected({ wid: '923710988026@s.whatsapp.net', description: '', website: [] }), false);
  assert.equal(isBusinessProfileDetected({ wid: '923710988026@s.whatsapp.net', category: 'Shopping & retail' }), true);
  assert.equal(isBusinessProfileDetected({ description: 'Official Store' }), true);
  assert.equal(isBusinessProfileDetected({ website: ['https://example.com'] }), true);
  assert.equal(isBusinessProfileDetected({ business_hours: { timezone: 'Asia/Karachi' } }), true);

  // Post-pair platform alignment
  assert.equal(reconcileCompanionModeWithCredsPlatform('android', 'smba'), 'smb_android');
  assert.equal(reconcileCompanionModeWithCredsPlatform('android', 'smbi'), 'smb_android');
  assert.equal(reconcileCompanionModeWithCredsPlatform('smb_android', 'android'), 'android');
  assert.equal(reconcileCompanionModeWithCredsPlatform('smb_android', 'iphone'), 'android');
  assert.equal(reconcileCompanionModeWithCredsPlatform('chrome', 'smba'), 'chrome');
  assert.equal(reconcileCompanionModeWithCredsPlatform('android', undefined), 'android');

  // Finalization on close after pairing
  assert.equal(shouldFinalizePairedSessionOnClose({ statusCode: 515 }), true);
  assert.equal(shouldFinalizePairedSessionOnClose({ statusCode: 516, isNewLoginReceived: true }), true);
  assert.equal(
    shouldFinalizePairedSessionOnClose({
      statusCode: 516,
      creds: { account: { details: Buffer.from('x') }, me: { id: '923710988026:1@s.whatsapp.net' } },
    }),
    true
  );
  assert.equal(shouldFinalizePairedSessionOnClose({ statusCode: 428, isNewLoginReceived: true }), true);
  assert.equal(shouldFinalizePairedSessionOnClose({ statusCode: 516, isNewLoginReceived: false }), false);
  assert.equal(shouldFinalizePairedSessionOnClose({ statusCode: 408, isNewLoginReceived: false }), false);
  assert.equal(shouldFinalizePairedSessionOnClose({ statusCode: 401, isNewLoginReceived: true }), false);
});
