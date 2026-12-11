import test from 'node:test';
import assert from 'node:assert/strict';
import {
  mergeTenantPlatformSnapshotJson,
  mergePairedPhonesIntoConfigJson,
  countTenantUsersInSnapshot,
} from './tenantSnapshotMerge.ts';

test('mergeTenantPlatformSnapshotJson protects Bot Creators from empty local or remote snapshots', () => {
  const now = 1_760_000_000_000;
  const emptySnap = JSON.stringify({
    v: 1,
    updatedAt: now + 5000,
    users: [],
    configs: [],
    pages: [],
    connections: [],
    sessions: [],
  });

  const populatedSnap = JSON.stringify({
    v: 1,
    updatedAt: now,
    users: [
      {
        id: 'usr_1',
        username: 'darkprince',
        email: 'dp@example.com',
        password_hash: 'hash_abc',
        created_at: now - 10000,
        updated_at: now,
      },
    ],
    configs: [
      {
        id: 'cfg_1',
        user_id: 'usr_1',
        bot_name: 'DARKPRINCE MD',
        owner_name: 'DarkPrince',
        custom_slug: 'darkprince',
        logo_url: 'data:image/png;base64,' + 'A'.repeat(6000),
        whatsapp_number: '263789016433',
        whatsapp_config_json: JSON.stringify({ pairedPhones: ['923001112233'] }),
        updated_at: now,
      },
    ],
    pages: [
      {
        user_id: 'usr_1',
        theme_mode: 'dark',
        logo_url: 'data:image/png;base64,' + 'B'.repeat(6000),
        wallpaper_url: 'data:image/jpeg;base64,' + 'C'.repeat(6000),
        updated_at: now,
      },
    ],
    connections: [
      {
        id: 'con_1',
        user_id: 'usr_1',
        connection_status: 'connected',
        connected_phone: '263789016433',
        updated_at: now,
      },
    ],
    sessions: [
      {
        token: 'tnt_live_session',
        user_id: 'usr_1',
        expires_at: now + 86_400_000,
        created_at: now - 1000,
      },
      {
        token: 'tnt_expired_session',
        user_id: 'usr_1',
        expires_at: now - 500,
        created_at: now - 90_000,
      },
    ],
  });

  // Case 1: Fresh empty container merges with remote populated snapshot
  const mergedFromRemote = mergeTenantPlatformSnapshotJson(emptySnap, populatedSnap, {
    allowDeletion: false,
    now,
  });
  assert.equal(countTenantUsersInSnapshot(mergedFromRemote), 1);
  const parsed1 = JSON.parse(mergedFromRemote);
  assert.equal(parsed1.users[0].username, 'darkprince');
  assert.equal(parsed1.configs[0].bot_name, 'DARKPRINCE MD');
  assert.equal(parsed1.sessions.length, 1);
  assert.equal(parsed1.sessions[0].token, 'tnt_live_session');

  // Case 2: Populated local container receives an empty incoming snapshot
  const mergedFromEmpty = mergeTenantPlatformSnapshotJson(populatedSnap, emptySnap, {
    allowDeletion: false,
    now,
  });
  assert.equal(countTenantUsersInSnapshot(mergedFromEmpty), 1);
  const parsed2 = JSON.parse(mergedFromEmpty);
  assert.equal(parsed2.users[0].username, 'darkprince');
  assert.equal(parsed2.pages[0].wallpaper_url.length, 6000 + 'data:image/jpeg;base64,'.length);
});

test('mergeTenantPlatformSnapshotJson preserves full logos/wallpapers over compactedMedia snapshots and unions pairedPhones', () => {
  const now = 1_760_000_000_000;
  const fullLogo = 'data:image/png;base64,' + 'L'.repeat(8000);
  const fullWallpaper = 'data:image/jpeg;base64,' + 'W'.repeat(9000);

  const localFull = JSON.stringify({
    v: 1,
    updatedAt: now,
    users: [
      {
        id: 'usr_1',
        username: 'creator1',
        email: 'c1@example.com',
        password_hash: 'h1',
        created_at: now - 5000,
        updated_at: now,
      },
    ],
    configs: [
      {
        id: 'cfg_1',
        user_id: 'usr_1',
        bot_name: 'OLD BOT NAME',
        owner_name: 'Creator One',
        custom_slug: 'creator1',
        logo_url: fullLogo,
        whatsapp_number: '923001112233',
        whatsapp_config_json: JSON.stringify({ pairedPhones: ['923001112233', '923111111111'] }),
        updated_at: now,
      },
    ],
    pages: [
      {
        user_id: 'usr_1',
        page_title: 'Old Title',
        logo_url: fullLogo,
        wallpaper_url: fullWallpaper,
        updated_at: now,
      },
    ],
    connections: [],
  });

  // Newer SettingsVault snapshot had large base64 images stripped (`compactedMedia: true`) + new visitor paired
  const incomingCompacted = JSON.stringify({
    v: 1,
    updatedAt: now + 2000,
    compactedMedia: true,
    users: [
      {
        id: 'usr_1',
        username: 'creator1',
        email: 'c1@example.com',
        password_hash: 'h1',
        created_at: now - 5000,
        updated_at: now + 2000,
      },
    ],
    configs: [
      {
        id: 'cfg_1',
        user_id: 'usr_1',
        bot_name: 'UPGRADED VIP BOT',
        owner_name: 'Creator One',
        custom_slug: 'creator1',
        logo_url: '',
        whatsapp_number: '923001112233',
        whatsapp_config_json: JSON.stringify({ pairedPhones: ['923222222222'] }),
        updated_at: now + 2000,
      },
    ],
    pages: [
      {
        user_id: 'usr_1',
        page_title: 'New VIP Title',
        logo_url: '',
        wallpaper_url: '',
        updated_at: now + 2000,
      },
    ],
    connections: [],
  });

  const merged = JSON.parse(
    mergeTenantPlatformSnapshotJson(localFull, incomingCompacted, { allowDeletion: false, now: now + 2000 })
  );

  // Adopts newer text fields while keeping full logos & wallpapers intact!
  assert.equal(merged.configs[0].bot_name, 'UPGRADED VIP BOT');
  assert.equal(merged.configs[0].logo_url, fullLogo);
  assert.equal(merged.pages[0].page_title, 'New VIP Title');
  assert.equal(merged.pages[0].logo_url, fullLogo);
  assert.equal(merged.pages[0].wallpaper_url, fullWallpaper);

  // Unions pairedPhones from both sides without dropping any visitor
  const mergedCfgObj = JSON.parse(merged.configs[0].whatsapp_config_json);
  assert.deepEqual(
    mergedCfgObj.pairedPhones.sort(),
    ['923001112233', '923111111111', '923222222222']
  );

  // Also test mergePairedPhonesIntoConfigJson directly
  const directMerged = JSON.parse(
    mergePairedPhonesIntoConfigJson(
      JSON.stringify({ pairedPhones: ['+92 300 111 2233'], behavior: { prefix: '!' } }),
      JSON.stringify({ pairedPhones: ['923445556677@s.whatsapp.net'], behavior: { prefix: '.' } }),
      true
    )
  );
  assert.deepEqual(directMerged.pairedPhones.sort(), ['923001112233', '923445556677']);
  assert.equal(directMerged.behavior.prefix, '.');
});
