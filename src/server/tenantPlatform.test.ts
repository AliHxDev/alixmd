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
import { handleCommand } from '../bot/commands.ts';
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
