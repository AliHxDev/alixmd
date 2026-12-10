import test from 'node:test';
import assert from 'node:assert/strict';
import {
  tenantPlatform,
  hashTenantPassword,
  verifyTenantPassword,
  validateTenantUsername,
  validateTenantSlug,
  validateTenantEmail,
  validateWhatsAppChannelUrl,
  validateAndDecodeLogoUpload,
} from './tenantPlatform.ts';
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

