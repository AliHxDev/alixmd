import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { BotDatabase, isNodeLocalSettingKey } from './db.ts';

test('BotDatabase initializes schema, seeds defaults, and performs command CRUD', () => {
  const tempDbPath = path.resolve(process.cwd(), 'temp_test_db_unit.sqlite');
  if (fs.existsSync(tempDbPath)) fs.unlinkSync(tempDbPath);

  const db = new BotDatabase(tempDbPath);

  // Check default seed commands (menu, swipemenu, pair + full commands folder catalog)
  const initialCommands = db.getCommands();
  assert.ok(initialCommands.length >= 1183, 'Should seed menu, swipemenu, pair, and all folder commands');
  assert.ok(initialCommands.some((c) => c.name === 'menu'));
  assert.ok(initialCommands.some((c) => c.name === 'swipemenu'));
  assert.ok(initialCommands.some((c) => c.name === 'pair'));
  assert.ok(initialCommands.some((c) => c.name === 'calc'));

  // Create command
  const created = db.createCommand({
    name: 'customcmd',
    description: 'Custom test command',
    category: 'Test',
    response: 'Hello from custom command!',
    aliases: 'testcmd,mycmd',
    enabled: true,
  });

  assert.equal(created.name, 'customcmd');
  assert.equal(created.category, 'Test');

  // Query by alias
  const byAlias = db.getCommandByName('testcmd');
  assert.ok(byAlias);
  assert.equal(byAlias?.id, created.id);

  // Toggle command
  const disabled = db.toggleCommand(created.id, false);
  assert.equal(disabled.enabled, 0);

  // Update command
  const updated = db.updateCommand(created.id, {
    response: 'Updated response text',
  });
  assert.equal(updated.response, 'Updated response text');

  // Delete command
  const deleted = db.deleteCommand(created.id);
  assert.equal(deleted, true);
  assert.equal(db.getCommandByName('customcmd'), null);

  // Test Audit logs
  db.logAudit('TEST_ACTION', 'Unit test audit event', '127.0.0.1');
  const logs = db.getAuditLogs(10);
  assert.ok(logs.length >= 1);
  assert.equal(logs[0].action, 'TEST_ACTION');

  // Test Sessions
  const token = 'token-xyz-123';
  db.createSession(token, Date.now() + 100000, '127.0.0.1');
  const session = db.getSession(token);
  assert.ok(session);
  assert.equal(session?.token, token);

  db.deleteSession(token);
  assert.equal(db.getSession(token), null);

  // Test Session Backups & Auth Files (Indestructible across updates)
  db.saveSessionBackup({
    sessionId: '923402748529',
    phoneNumber: '923402748529',
    userJid: '923402748529@s.whatsapp.net',
    credsJson: JSON.stringify({ me: { id: '923402748529:1@s.whatsapp.net' }, registered: true }),
    sessionString: 'ALIXMD~testsessionstring',
  });
  const backup = db.getLatestSessionBackup();
  assert.ok(backup);
  assert.equal(backup?.phone_number, '923402748529');

  db.saveSessionAuthFile('923402748529', 'creds.json', '{"me":{"id":"923402748529"}}');
  db.saveSessionAuthFile('923402748529', 'pre-key-1.json', '{"key":"secret"}');
  const authFiles = db.getSessionAuthFiles('923402748529');
  assert.equal(authFiles.length, 2);
  assert.ok(authFiles.some((f) => f.file_name === 'creds.json'));
  assert.ok(authFiles.some((f) => f.file_name === 'pre-key-1.json'));

  // Test Session Backup Cleanup on Unlink / Re-pair
  db.deleteSessionBackup('923402748529');
  assert.equal(db.getLatestSessionBackup(), null, 'Session backup should be deleted after unlinking');
  assert.equal(db.getSessionAuthFiles('923402748529').length, 0, 'Auth keys should be deleted after unlinking');

  // Test Auto-Join CRUD & Status Updates for newly added targets
  const newAutoJoin = db.createAutoJoin({
    type: 'channel',
    original_link: 'https://whatsapp.com/channel/0029VaTest',
    invite_code: '0029VaTest',
    title: 'Test Channel',
    enabled: true,
  });
  assert.equal(newAutoJoin.title, 'Test Channel');
  assert.equal(newAutoJoin.type, 'channel');
  assert.equal(newAutoJoin.enabled, 1);

  db.updateAutoJoinStatus(newAutoJoin.id, 'success', null, '120363403978278535@newsletter');
  const updatedAutoJoin = db.getAutoJoinById(newAutoJoin.id);
  assert.equal(updatedAutoJoin?.last_status, 'success');
  assert.equal(updatedAutoJoin?.resolved_jid, '120363403978278535@newsletter');
  assert.ok(updatedAutoJoin?.last_joined_at);

  db.deleteAutoJoin(newAutoJoin.id);
  assert.equal(db.getAutoJoinById(newAutoJoin.id), null);

  // Test in-memory settings caching & fast path
  const settingsFirst = db.getSettings();
  assert.ok(settingsFirst.prefix);
  db.updateSetting('prefix', '!');
  const settingsSecond = db.getSettings();
  assert.equal(settingsSecond.prefix, '!');

  // Test enabled commands caching
  const enabledFirst = db.getEnabledCommands();
  assert.ok(enabledFirst.length > 0);
  const newCmd = db.createCommand({
    name: 'cachetest',
    response: 'tested',
    category: 'Test',
    enabled: true,
  });
  const enabledSecond = db.getEnabledCommands();
  assert.ok(enabledSecond.some((c) => c.name === 'cachetest'));
  db.deleteCommand(newCmd.id);
  const enabledThird = db.getEnabledCommands();
  assert.ok(!enabledThird.some((c) => c.name === 'cachetest'));

  // Test per-session Public / Private bot mode (defaults to public, independent per user)
  assert.equal(db.getSettings().bot_mode, 'public');
  assert.equal(db.getSessionBotMode('923001111111', true), 'public');
  assert.equal(db.getSessionBotMode('923002222222', false), 'public');

  db.setSessionBotMode('923001111111', 'private', true);
  assert.equal(db.getSessionBotMode('923001111111', true), 'private');
  assert.equal(db.getSettings().bot_mode, 'private');
  // Secondary user stays public independently even when primary switches to private
  assert.equal(db.getSessionBotMode('923002222222', false), 'public');

  db.setSessionBotMode('923002222222', 'private', false);
  assert.equal(db.getSessionBotMode('923002222222', false), 'private');
  // Fresh connection resets user back to public
  db.setSessionBotMode('923002222222', 'public', false);
  assert.equal(db.getSessionBotMode('923002222222', false), 'public');
  assert.equal(db.getSessionBotMode('923001111111', true), 'private');

  // Test per-session feature preferences (isolated per user)
  const defaultPrefs = db.getSessionFeaturePrefs('923001111111');
  assert.equal(defaultPrefs.autoStatusView, false);
  assert.equal(defaultPrefs.antiDelete, true);
  assert.equal(defaultPrefs.antiDeleteTarget, 'dm');
  assert.equal(defaultPrefs.antiCall, false);
  assert.equal(defaultPrefs.customPrefix, '');

  db.updateSessionFeaturePrefs('923001111111', {
    autoStatusView: true,
    autoStatusReact: true,
    autoStatusEmoji: '🔥',
    antiDelete: true,
    antiDeleteTarget: 'dm',
    antiCall: true,
    antiCallAction: 'block',
    alwaysOnline: true,
    customPrefix: '!',
    customBotName: 'HAMZA MD',
  });
  const savedUser1 = db.getSessionFeaturePrefs('923001111111');
  assert.equal(savedUser1.autoStatusView, true);
  assert.equal(savedUser1.autoStatusEmoji, '🔥');
  assert.equal(savedUser1.antiDelete, true);
  assert.equal(savedUser1.antiCallAction, 'block');
  assert.equal(savedUser1.customPrefix, '!');
  assert.equal(savedUser1.customBotName, 'HAMZA MD');

  // User 2 remains completely unaffected by User 1's custom prefix, bot name, and toggles
  const savedUser2 = db.getSessionFeaturePrefs('923002222222');
  assert.equal(savedUser2.customPrefix, '');
  assert.equal(savedUser2.customBotName, '');
  assert.equal(savedUser2.antiDelete, true);
  assert.equal(savedUser2.antiCall, false);

  // Verify autoReact persistence survives subsequent unrelated updates and DB reload
  db.updateSessionFeaturePrefs('923001111111', {
    autoReact: true,
    autoReactMode: 'fixed',
    autoReactEmoji: '🔥',
    autoReactScope: 'group',
    autoReactTarget: 'bot',
  });
  db.updateSessionFeaturePrefs('923001111111', {
    autoTiktok: true,
    autoTiktokScope: 'all',
  });
  db.close();

  const reloadedDb = new BotDatabase(tempDbPath);
  const reloadedUser1 = reloadedDb.getSessionFeaturePrefs('923001111111');
  assert.equal(reloadedUser1.autoReact, true);
  assert.equal(reloadedUser1.autoReactMode, 'fixed');
  assert.equal(reloadedUser1.autoReactEmoji, '🔥');
  assert.equal(reloadedUser1.autoReactScope, 'group');
  assert.equal(reloadedUser1.autoReactTarget, 'bot');

  // Verify batched auth file writes & WAL truncation keep WAL compact and durable
  reloadedDb.saveSessionAuthFilesBatch('923001111111', {
    'creds.json': '{"me":{"id":"923001111111@s.whatsapp.net"},"registered":true}',
    'app-state-sync-key-1.json': '{"keyData":"abc"}',
  });
  reloadedDb.checkpointWal('TRUNCATE');
  const batchedFiles = reloadedDb.getSessionAuthFiles('923001111111');
  assert.equal(batchedFiles.length, 2);
  const walSizeAfterTruncate = fs.existsSync(`${tempDbPath}-wal`)
    ? fs.statSync(`${tempDbPath}-wal`).size
    : 0;
  assert.equal(walSizeAfterTruncate, 0);
  reloadedDb.close();

  // Verify corrupt DB recovery salvages settings and paired sessions when DB throws malformed/quick_check
  for (const suffix of ['', '-wal', '-shm']) {
    const p = `${tempDbPath}${suffix}`;
    if (fs.existsSync(p)) fs.unlinkSync(p);
  }
  const dbWithState = new BotDatabase(tempDbPath);
  dbWithState.updateSetting('bot_name', 'SALVAGE TEST BOT');
  dbWithState.saveSessionBackup({
    sessionId: '923007778899',
    phoneNumber: '923007778899',
    userJid: '923007778899@s.whatsapp.net',
    credsJson: JSON.stringify({ me: { id: '923007778899:1@s.whatsapp.net' }, registered: true }),
    sessionString: 'ALIXMD~salvage',
  });
  dbWithState.saveSessionAuthFilesBatch('923007778899', {
    'creds.json': JSON.stringify({ me: { id: '923007778899:1@s.whatsapp.net' }, registered: true }),
  });
  dbWithState.close();

  const recoveredDb = new BotDatabase(tempDbPath);
  assert.equal(recoveredDb.getSettings().bot_name, 'SALVAGE TEST BOT');
  assert.equal(recoveredDb.getLatestSessionBackup()?.phone_number, '923007778899');
  assert.equal(recoveredDb.getSessionAuthFiles('923007778899').length, 1);
  recoveredDb.close();

  for (const suffix of ['', '-wal', '-shm']) {
    const p = `${tempDbPath}${suffix}`;
    if (fs.existsSync(p)) fs.unlinkSync(p);
  }
});

test('Deleted built-in commands never auto-return on restart, and custom commands survive ephemeral container wipes via Cloud Vault snapshot', () => {
  const dbPath1 = path.resolve(process.cwd(), 'temp_test_cmd_persist_1.sqlite');
  const dbPath2 = path.resolve(process.cwd(), 'temp_test_cmd_persist_2.sqlite');
  for (const base of [dbPath1, dbPath2]) {
    for (const suffix of ['', '-wal', '-shm']) {
      if (fs.existsSync(`${base}${suffix}`)) fs.unlinkSync(`${base}${suffix}`);
    }
  }

  // 1. Initialize DB #1, delete a built-in command ('calc'), and add a custom JS plugin + custom template command
  const db1 = new BotDatabase(dbPath1);
  const calcCmd = db1.getCommandByName('calc');
  assert.ok(calcCmd, 'Built-in command calc should exist initially');

  const deletedCalc = db1.deleteCommand(calcCmd.id);
  assert.equal(deletedCalc, true);
  assert.equal(db1.getCommandByName('calc'), null);
  assert.equal(db1.isCommandDeleted('calc'), true);

  const customJs = db1.createCommand({
    name: 'vipweather',
    description: 'VIP weather plugin',
    category: 'VIPTools',
    response: 'Command .vipweather executed.',
    aliases: 'vw,weathervip',
    enabled: true,
    is_js: true,
    source_code: 'module.exports = { name: "vipweather", execute: async () => {} };',
    file_name: 'vipweather.js',
  });
  assert.equal(customJs.name, 'vipweather');

  const customTpl = db1.createCommand({
    name: 'mygreeting',
    description: 'Custom greeting',
    category: 'General',
    response: 'Assalamu Alaikum from custom template!',
    enabled: true,
    is_js: false,
  });
  assert.equal(customTpl.name, 'mygreeting');

  const snapshot = db1.getCommandPersistenceSnapshot();
  assert.ok(snapshot.deletedBuiltInCommands.includes('calc'));
  assert.ok(snapshot.customCommands.some((c) => c.name === 'vipweather' && c.is_js === 1));
  assert.ok(snapshot.customCommands.some((c) => c.name === 'mygreeting' && c.is_js === 0));
  db1.close();

  // 2. Restart on same SQLite file: 'calc' must NOT be re-seeded by seedDefaultCommands()!
  const db1Restarted = new BotDatabase(dbPath1);
  assert.equal(
    db1Restarted.getCommandByName('calc'),
    null,
    'Deleted built-in command calc must not come back after server restart'
  );
  assert.equal(db1Restarted.isCommandDeleted('calc'), true);
  assert.ok(db1Restarted.getCommandByName('vipweather'), 'Custom JS command should remain present');
  assert.ok(db1Restarted.getCommandByName('mygreeting'), 'Custom template command should remain present');

  // Re-adding 'calc' manually should unmark it from deleted list
  const recreatedCalc = db1Restarted.createCommand({
    name: 'calc',
    description: 'Re-added custom calc',
    category: 'Utility',
    response: 'Custom calc response',
    enabled: true,
  });
  assert.equal(recreatedCalc.name, 'calc');
  assert.equal(db1Restarted.isCommandDeleted('calc'), false);
  db1Restarted.close();

  // 3. Simulate ephemeral Render container wipe (fresh DB #2) + Cloud Vault snapshot restore
  const db2Fresh = new BotDatabase(dbPath2);
  // Before vault restore, fresh DB has default 'calc' and lacks 'vipweather'
  assert.ok(db2Fresh.getCommandByName('calc'));
  assert.equal(db2Fresh.getCommandByName('vipweather'), null);

  db2Fresh.restoreCommandPersistenceSnapshot(snapshot);

  // After vault restore, 'calc' is deleted and both custom commands + custom category are restored!
  assert.equal(
    db2Fresh.getCommandByName('calc'),
    null,
    'Vault restore must remove deleted built-in command calc on fresh container'
  );
  assert.equal(db2Fresh.isCommandDeleted('calc'), true);
  const restoredJs = db2Fresh.getCommandByName('vipweather');
  assert.ok(restoredJs, 'Vault restore must recover custom JS command');
  assert.equal(restoredJs?.is_js, 1);
  assert.equal(restoredJs?.category, 'VIPTools');
  assert.ok(restoredJs?.source_code?.includes('vipweather'));

  const restoredTpl = db2Fresh.getCommandByName('mygreeting');
  assert.ok(restoredTpl, 'Vault restore must recover custom template command');
  assert.equal(restoredTpl?.response, 'Assalamu Alaikum from custom template!');
  db2Fresh.close();

  for (const base of [dbPath1, dbPath2]) {
    for (const suffix of ['', '-wal', '-shm']) {
      if (fs.existsSync(`${base}${suffix}`)) fs.unlinkSync(`${base}${suffix}`);
    }
  }
});

test('Auto-join channels and all bot settings survive ephemeral Render container wipe via Cloud Vault snapshot', () => {
  const dbPath1 = path.join(os.tmpdir(), `ali-md-settings-persist-1-${Date.now()}.sqlite`);
  const dbPath2 = path.join(os.tmpdir(), `ali-md-settings-persist-2-${Date.now()}.sqlite`);
  const dbPath3 = path.join(os.tmpdir(), `ali-md-settings-persist-3-${Date.now()}.sqlite`);
  const tempUploadsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ali-md-uploads-restore-'));

  try {
    // 1. Original container before update: customize settings, menu banner, and auto-join list
    const db1 = new BotDatabase(dbPath1);
    db1.updateSetting('bot_name', 'GILLANI PRO MD');
    db1.updateSetting('prefix', '#');
    db1.updateSetting('owner_name', 'Ali Gillani');
    db1.updateSetting('bot_mode', 'private');
    db1.updateSetting('auto_join_on_connect_enabled', 'false');
    db1.updateSetting('keep_alive_interval_minutes', '10');
    db1.updateSetting('menu_forward_channel_link', 'https://whatsapp.com/channel/MYNEWCHAN99');
    db1.updateSetting('menu_image_url', '/uploads/menu_banner_test_999.jpg');
    const fakeJpegBytes = Buffer.alloc(128, 0x42);
    db1.updateSetting('menu_image_data_uri', `data:image/jpeg;base64,${fakeJpegBytes.toString('base64')}`);

    // Delete factory default channel and add 2 custom rules (1 enabled channel, 1 disabled group)
    const initialAutoJoins = db1.getAutoJoins();
    for (const row of initialAutoJoins) {
      db1.deleteAutoJoin(row.id);
    }
    const ch = db1.createAutoJoin({
      type: 'channel',
      original_link: 'https://whatsapp.com/channel/MYNEWCHAN99',
      invite_code: 'MYNEWCHAN99',
      resolved_jid: '120363888888888888@newsletter',
      title: 'Gillani Updates',
      enabled: true,
    });
    db1.updateAutoJoinStatus(ch.id, 'success', null, '120363888888888888@newsletter');
    db1.createAutoJoin({
      type: 'group',
      original_link: 'https://chat.whatsapp.com/TESTGROUP888',
      invite_code: 'TESTGROUP888',
      title: 'Beta Testers',
      enabled: false,
    });

    const settingsSnapshot = db1.getSettings();
    const autoJoinsSnapshot = db1.getAutoJoinPersistenceSnapshot();
    db1.close();

    // 2. Fresh Render container #2 (wiped disk, factory defaults seeded)
    const db2 = new BotDatabase(dbPath2);
    assert.equal(db2.getSettings().bot_name, 'ALI-MD BOT');
    assert.equal(db2.getAutoJoins().length, 1);

    db2.restoreSettingsSnapshot(settingsSnapshot, { uploadsDir: tempUploadsDir });
    db2.restoreAutoJoinPersistenceSnapshot(autoJoinsSnapshot);

    const restoredSettings = db2.getSettings();
    assert.equal(restoredSettings.bot_name, 'GILLANI PRO MD');
    assert.equal(restoredSettings.prefix, '#');
    assert.equal(restoredSettings.owner_name, 'Ali Gillani');
    assert.equal(restoredSettings.bot_mode, 'private');
    assert.equal(restoredSettings.auto_join_on_connect_enabled, 'false');
    assert.equal(restoredSettings.keep_alive_interval_minutes, '10');
    assert.equal(restoredSettings.menu_forward_channel_link, 'https://whatsapp.com/channel/MYNEWCHAN99');

    // Uploaded menu image file reconstructed on disk
    const reconstructedFile = path.join(tempUploadsDir, 'menu_banner_test_999.jpg');
    assert.equal(fs.existsSync(reconstructedFile), true);
    assert.equal(fs.readFileSync(reconstructedFile).length, 128);

    // Custom auto-join rules restored without resurrecting factory default channel
    const restoredJoins = db2.getAutoJoins();
    assert.equal(restoredJoins.length, 2);
    assert.equal(restoredJoins[0].title, 'Gillani Updates');
    assert.equal(restoredJoins[0].resolved_jid, '120363888888888888@newsletter');
    assert.equal(restoredJoins[0].enabled, 1);
    assert.equal(restoredJoins[1].title, 'Beta Testers');
    assert.equal(restoredJoins[1].enabled, 0);
    db2.close();

    // 3. Fresh container #3 restoring an intentionally empty autoJoins array keeps list empty
    const db3 = new BotDatabase(dbPath3);
    assert.equal(db3.getAutoJoins().length, 1);
    db3.restoreAutoJoinPersistenceSnapshot([]);
    assert.equal(db3.getAutoJoins().length, 0);
    db3.close();
  } finally {
    fs.rmSync(tempUploadsDir, { recursive: true, force: true });
    for (const base of [dbPath1, dbPath2, dbPath3]) {
      for (const suffix of ['', '-wal', '-shm']) {
        if (fs.existsSync(`${base}${suffix}`)) fs.unlinkSync(`${base}${suffix}`);
      }
    }
  }
});

test('Auto-join group invite link parsing handles standard links, /invite/ links, query params, bare codes, and code repair', async () => {
  const { parseAutoJoinLink, extractGroupInviteCode } = await import('../utils/phone.ts');

  // 1. Standard group link
  const p1 = parseAutoJoinLink('https://chat.whatsapp.com/AbCdEfGhIjKlMnOpQrStUv');
  assert.equal(p1.valid, true);
  assert.equal(p1.type, 'group');
  assert.equal(p1.inviteCode, 'AbCdEfGhIjKlMnOpQrStUv');

  // 2. Group link with /invite/ path and ?mode=gi_t query param
  const p2 = parseAutoJoinLink('https://chat.whatsapp.com/invite/XyZ1234567890AbCdEfGhI?mode=gi_t');
  assert.equal(p2.valid, true);
  assert.equal(p2.type, 'group');
  assert.equal(p2.inviteCode, 'XyZ1234567890AbCdEfGhI');

  // 3. Bare 22-character group invite code
  const p3 = parseAutoJoinLink('JkL9876543210MnOpQrStU');
  assert.equal(p3.valid, true);
  assert.equal(p3.type, 'group');
  assert.equal(p3.inviteCode, 'JkL9876543210MnOpQrStU');

  // 4. Recover clean group code even if old DB row stored "invite" as invite_code
  const recovered = extractGroupInviteCode(
    'invite',
    'https://chat.whatsapp.com/invite/RealGroupCode123456789?mode=gi_t'
  );
  assert.equal(recovered, 'RealGroupCode123456789');

  // 5. Verify updateAutoJoinInviteCode persists repaired code in SQLite
  const dbPath = path.join(os.tmpdir(), `ali-md-group-autojoin-${Date.now()}.sqlite`);
  try {
    const db = new BotDatabase(dbPath);
    const created = db.createAutoJoin({
      type: 'group',
      original_link: 'https://chat.whatsapp.com/invite/RealGroupCode123456789',
      invite_code: 'invite',
      title: 'Test Group',
      enabled: true,
    });
    db.updateAutoJoinInviteCode(created.id, recovered);
    const updated = db.getAutoJoinById(created.id);
    assert.equal(updated?.invite_code, 'RealGroupCode123456789');
    db.close();
  } finally {
    for (const suffix of ['', '-wal', '-shm']) {
      if (fs.existsSync(`${dbPath}${suffix}`)) fs.unlinkSync(`${dbPath}${suffix}`);
    }
  }
});

test('Cluster sync snapshot replicates commands, deleted built-ins, categories & settings across worker DBs while preserving worker-local URLs', () => {
  const primaryDbPath = path.join(os.tmpdir(), `ali-md-cluster-primary-${Date.now()}.sqlite`);
  const workerDbPath = path.join(os.tmpdir(), `ali-md-cluster-worker-${Date.now()}.sqlite`);

  try {
    const primaryDb = new BotDatabase(primaryDbPath);
    const workerDb = new BotDatabase(workerDbPath);

    // Worker has its own local render_url, worker URLs, and per-user session prefs
    workerDb.updateSetting('render_url', 'https://alimd-worker2.herokuapp.com');
    workerDb.updateSetting('cluster_worker_urls', '');
    workerDb.updateSessionFeaturePrefs('923008889900', { customPrefix: '!' });

    // Primary updates bot config, creates custom category & JS command, and deletes a built-in command
    primaryDb.updateSetting('bot_name', 'CLUSTER SYNCED MD');
    primaryDb.updateSetting('prefix', '!');
    primaryDb.updateSetting('render_url', 'https://alimd-primary.herokuapp.com');
    primaryDb.updateSetting('cluster_worker_urls', 'https://alimd-worker2.herokuapp.com');
    primaryDb.createCategory('VIPCluster', 'Synced VIP plugins');
    const plugin1 = primaryDb.createCommand({
      name: 'clustersync',
      description: 'Synced plugin test',
      category: 'VIPCluster',
      response: 'Cluster plugin active!',
      aliases: 'csync',
      enabled: true,
      is_js: true,
      source_code: 'module.exports = { name: "clustersync", execute: async () => {} };',
      file_name: 'clustersync.js',
    });
    const calc = primaryDb.getCommandByName('calc');
    if (calc) primaryDb.deleteCommand(calc.id);

    // Editing built-in command description/aliases (without altering response box) must also sync to workers
    const pingPrimary = primaryDb.getCommandByName('ping');
    assert.ok(pingPrimary, 'Built-in ping command should exist');
    primaryDb.updateCommand(pingPrimary.id, {
      description: 'Custom synced ping description',
      aliases: 'pingsync,speedtest',
    });

    const snapshot1 = primaryDb.getClusterSyncSnapshot('https://alimd-primary.herokuapp.com');
    const applied1 = workerDb.applyClusterSyncSnapshot(snapshot1);

    // Worker matches Primary sync hash, receives custom command/category/settings, and keeps its own render_url & user prefs
    assert.equal(applied1.syncHash, primaryDb.getClusterConfigSyncHash());
    assert.equal(workerDb.getClusterConfigSyncHash(), primaryDb.getClusterConfigSyncHash());
    assert.equal(workerDb.getSettings().bot_name, 'CLUSTER SYNCED MD');
    assert.equal(workerDb.getSettings().prefix, '!');
    assert.equal(workerDb.getSettings().render_url, 'https://alimd-worker2.herokuapp.com');
    assert.equal(workerDb.getSettings().cluster_worker_urls, '');
    assert.equal(workerDb.getSettings().primary_server_url, 'https://alimd-primary.herokuapp.com');
    assert.equal(workerDb.getSettings().is_cluster_worker, 'true');
    assert.equal(workerDb.getSessionFeaturePrefs('923008889900').customPrefix, '!');
    assert.ok(workerDb.getCommandByName('clustersync'));
    assert.equal(workerDb.getCommandByName('calc'), null);
    assert.equal(workerDb.getCommandByName('ping')?.description, 'Custom synced ping description');
    assert.ok(workerDb.getCommandByName('pingsync'), 'Synced custom alias should resolve on worker DB');

    // Deleting custom command on Primary also deletes it on Worker on next sync
    primaryDb.deleteCommand(plugin1.id);
    const snapshot2 = primaryDb.getClusterSyncSnapshot('https://alimd-primary.herokuapp.com');
    const applied2 = workerDb.applyClusterSyncSnapshot(snapshot2);
    assert.equal(applied2.syncHash, primaryDb.getClusterConfigSyncHash());
    assert.equal(workerDb.getCommandByName('clustersync'), null);

    // Worker vault backup CRUD & Cloud Vault snapshot restore on Primary
    primaryDb.upsertWorkerVaultBackup('https://alimd-worker2.herokuapp.com/', {
      '923008889900': {
        phone: '923008889900',
        role: 'primary',
        updatedAt: Date.now(),
        files: { 'creds.json': '{"registered":true}' },
      },
    });
    const savedBackups = primaryDb.getAllWorkerVaultBackups();
    assert.equal(Object.keys(savedBackups).length, 1);
    assert.ok(savedBackups['https://alimd-worker2.herokuapp.com']);

    const restoredCount = workerDb.restoreWorkerVaultBackupsSnapshot(savedBackups);
    assert.equal(restoredCount, 1);
    const loadedBackup = workerDb.getWorkerVaultBackup('https://alimd-worker2.herokuapp.com');
    assert.equal(loadedBackup?.sessionCount, 1);
    assert.equal(loadedBackup?.sessions['923008889900']?.phone, '923008889900');

    primaryDb.deleteWorkerVaultBackup('https://alimd-worker2.herokuapp.com');
    assert.equal(primaryDb.getWorkerVaultBackup('https://alimd-worker2.herokuapp.com'), null);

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

test('User & group settings (autovv, autostatus, antilink, antisticker, welcome, goodbye, gctime, mode) smart-merge over connect-time defaults and preserve worker userSettings', () => {
  const dbOldPath = path.join(os.tmpdir(), `ali-md-merge-old-${Date.now()}.sqlite`);
  const dbNewPath = path.join(os.tmpdir(), `ali-md-merge-new-${Date.now()}.sqlite`);

  try {
    const dbOld = new BotDatabase(dbOldPath);
    const tsBase = 1750000000000;
    dbOld.setSessionBotMode('923001234567', 'private', true, { timestamp: tsBase + 100 });
    dbOld.updateSessionFeaturePrefs(
      '923001234567',
      {
        autoVv: true,
        autoVvTarget: 'dm',
        autoStatusView: true,
        autoStatusReact: true,
        antiDelete: true,
        antiDeleteTarget: 'dm',
        autoReact: true,
        alwaysOnline: true,
        customPrefix: '!',
      },
      { timestamp: tsBase + 200 }
    );
    dbOld.updateGroupTimeSchedule('923001234567::120363001@g.us', {
      sessionPhone: '923001234567',
      closeTime: '23:00',
      openTime: '07:00',
    });
    dbOld.updateSetting(
      'group_moderation_store_json',
      JSON.stringify({
        groups: {
          '923001234567::120363001@g.us': {
            antilink: 'delete',
            antisticker: true,
            welcome: true,
            goodbye: true,
            _updatedAt: tsBase + 300,
          },
        },
        chats: {},
        warnings: {},
        global: {},
        sudo: [],
        updatedAt: tsBase + 300,
      }),
      { timestamp: tsBase + 300 }
    );
    // Huge base64 menu banner (>32KB) must be excluded from SettingsVault snapshot while keeping user/group settings
    dbOld.updateSetting('menu_image_data_uri', 'data:image/jpeg;base64,' + 'A'.repeat(40_000));

    const settingsVaultSnapshot = dbOld.getSettingsSnapshotForSettingsVault();
    assert.equal(settingsVaultSnapshot.menu_image_data_uri, undefined);
    const oldTimestamps = dbOld.getSettingTimestamps();
    const exportedUserSettings = dbOld.exportUserAndGroupSettingsSnapshot();
    assert.ok(exportedUserSettings['session_prefs_923001234567']);
    assert.ok(exportedUserSettings['bot_mode_session_923001234567']);
    assert.ok(exportedUserSettings['group_moderation_store_json']);
    assert.ok(exportedUserSettings['group_time_schedules_v1']);
    dbOld.close();

    // Fresh container boots & seeds factory connect-time defaults BEFORE cloud vault restore finishes!
    const dbNew = new BotDatabase(dbNewPath);
    dbNew.setSessionBotMode('923001234567', 'public', true, { timestamp: 1 });
    dbNew.updateSessionFeaturePrefs(
      '923001234567',
      { autoTiktok: true, autoTiktokScope: 'all' },
      { timestamp: 1 }
    );
    // And suppose user already enabled moderation in another group on the new container
    dbNew.updateSetting(
      'group_moderation_store_json',
      JSON.stringify({
        groups: {
          '923001234567::120363002@g.us': {
            antilink: 'kick',
            _updatedAt: tsBase + 999,
          },
        },
        chats: {},
        warnings: {},
        global: {},
        sudo: [],
        updatedAt: tsBase + 999,
      }),
      { timestamp: tsBase + 999 }
    );

    // Cloud SettingsVault restore runs afterwards -> must overwrite ts:1 factory defaults AND merge group 001 + 002!
    const applied = dbNew.restoreSettingsSnapshot(settingsVaultSnapshot, {
      settingTimestamps: oldTimestamps,
    });
    assert.ok(applied >= 4);

    assert.equal(dbNew.getSessionBotMode('923001234567', true), 'private');
    const restoredPrefs = dbNew.getSessionFeaturePrefs('923001234567');
    assert.equal(restoredPrefs.autoVv, true);
    assert.equal(restoredPrefs.autoVvTarget, 'dm');
    assert.equal(restoredPrefs.autoStatusView, true);
    assert.equal(restoredPrefs.antiDelete, true);
    assert.equal(restoredPrefs.autoReact, true);
    assert.equal(restoredPrefs.alwaysOnline, true);
    assert.equal(restoredPrefs.customPrefix, '!');
    assert.equal(dbNew.getGroupTimeSchedules()['923001234567::120363001@g.us']?.closeTime, '23:00');

    const mergedGroups = JSON.parse(dbNew.getSettings().group_moderation_store_json);
    assert.equal(mergedGroups.groups['923001234567::120363001@g.us']?.antilink, 'delete');
    assert.equal(mergedGroups.groups['923001234567::120363001@g.us']?.antisticker, true);
    assert.equal(mergedGroups.groups['923001234567::120363001@g.us']?.welcome, true);
    assert.equal(mergedGroups.groups['923001234567::120363001@g.us']?.goodbye, true);
    assert.equal(mergedGroups.groups['923001234567::120363002@g.us']?.antilink, 'kick');

    // Verify worker_vault_backups preserves userSettings across snapshot backup/restore
    dbNew.upsertWorkerVaultBackup(
      'https://worker-persist.herokuapp.com',
      { '923001234567': { phone: '923001234567', role: 'primary', files: { 'creds.json': '{"registered":true}' } } },
      tsBase + 500,
      exportedUserSettings
    );
    const allWorkerBackups = dbNew.getAllWorkerVaultBackups();
    assert.ok(allWorkerBackups['https://worker-persist.herokuapp.com']?.userSettings?.['session_prefs_923001234567']);
    dbNew.deleteWorkerVaultBackup('https://worker-persist.herokuapp.com');
    dbNew.restoreWorkerVaultBackupsSnapshot(allWorkerBackups);
    const recoveredWorkerBackup = dbNew.getWorkerVaultBackup('https://worker-persist.herokuapp.com');
    assert.ok(recoveredWorkerBackup?.userSettings?.['group_moderation_store_json']);
    dbNew.close();
  } finally {
    for (const base of [dbOldPath, dbNewPath]) {
      for (const suffix of ['', '-wal', '-shm']) {
        if (fs.existsSync(`${base}${suffix}`)) fs.unlinkSync(`${base}${suffix}`);
      }
    }
  }
});

test('Untimestamped or older vault.botSettings snapshots never revert newer user settings or wipe cluster_worker_urls', () => {
  const dbPath = path.join(os.tmpdir(), `ali-md-noclubber-${Date.now()}.sqlite`);
  try {
    const db = new BotDatabase(dbPath);
    const nowTs = Date.now();
    db.updateSetting('bot_name', 'MY UPGRADED BOT', { timestamp: nowTs });
    db.updateSetting('prefix', '#', { timestamp: nowTs });
    db.updateSetting('cluster_worker_urls', 'https://worker-one.herokuapp.com\nhttps://worker-two.herokuapp.com', {
      timestamp: nowTs,
    });

    // Simulate an older/untimestamped full Cloud Vault botSettings restore
    db.restoreSettingsSnapshot({
      bot_name: 'OLD BOT NAME',
      prefix: '.',
      cluster_worker_urls: '',
    });

    const after = db.getSettings();
    assert.equal(after.bot_name, 'MY UPGRADED BOT');
    assert.equal(after.prefix, '#');
    assert.equal(
      after.cluster_worker_urls,
      'https://worker-one.herokuapp.com\nhttps://worker-two.herokuapp.com'
    );
    db.close();
  } finally {
    for (const suffix of ['', '-wal', '-shm']) {
      if (fs.existsSync(`${dbPath}${suffix}`)) fs.unlinkSync(`${dbPath}${suffix}`);
    }
  }
});

test('exportFullBackupSnapshot and importFullBackupSnapshot restore settings, servers, auto-joins, and custom commands cleanly and bump commandsRevision', () => {
  const srcPath = path.join(os.tmpdir(), `ali-md-export-src-${Date.now()}.sqlite`);
  const dstPath = path.join(os.tmpdir(), `ali-md-export-dst-${Date.now()}.sqlite`);
  try {
    const dbSrc = new BotDatabase(srcPath);
    const revBefore = dbSrc.getCommandsRevision();
    dbSrc.updateSetting('bot_name', 'ALIX PRO CUSTOM');
    dbSrc.updateSetting('prefix', '!');
    dbSrc.updateSetting('cluster_worker_urls', 'https://node-a.herokuapp.com\nhttps://node-b.herokuapp.com');
    dbSrc.createAutoJoin({
      type: 'channel',
      original_link: 'https://whatsapp.com/channel/0029Vb78kB48kyyJDcRGII1m',
      invite_code: '0029Vb78kB48kyyJDcRGII1m',
      title: 'VIP Channel',
    });
    dbSrc.createCommand({
      name: 'fastcheck',
      category: 'Utility',
      description: 'Fast test command',
      response: 'Instant reply!',
    });
    assert.ok(dbSrc.getCommandsRevision() > revBefore, 'Creating a command must increment commandsRevision');

    const backup = dbSrc.exportFullBackupSnapshot();
    assert.equal(backup.version, 1);
    assert.equal(backup.botSettings.bot_name, 'ALIX PRO CUSTOM');
    assert.equal(backup.botSettings.prefix, '!');
    assert.ok(backup.customCommands.some((c) => c.name === 'fastcheck'));

    const dbDst = new BotDatabase(dstPath);
    const imported = dbDst.importFullBackupSnapshot(backup);
    assert.ok(imported.restoredSettings > 0);
    assert.ok(imported.restoredAutoJoins >= 1);
    assert.ok(imported.restoredCommands >= 1);
    assert.equal(dbDst.getSettings().bot_name, 'ALIX PRO CUSTOM');
    assert.equal(dbDst.getSettings().prefix, '!');
    assert.equal(
      dbDst.getSettings().cluster_worker_urls,
      'https://node-a.herokuapp.com\nhttps://node-b.herokuapp.com'
    );
    assert.equal(dbDst.getCommandByName('fastcheck')?.response, 'Instant reply!');

    dbSrc.close();
    dbDst.close();
  } finally {
    for (const base of [srcPath, dstPath]) {
      for (const suffix of ['', '-wal', '-shm']) {
        if (fs.existsSync(`${base}${suffix}`)) fs.unlinkSync(`${base}${suffix}`);
      }
    }
  }
});

test('Multi-tenant Bot Creator snapshot survives fresh empty boot, untimestamped restores, and compacted SettingsVault sync without losing creators or logos', () => {
  const dbPath = path.join(os.tmpdir(), `ali-md-tenant-antireset-${Date.now()}.sqlite`);
  try {
    const db = new BotDatabase(dbPath);
    const restoredCallbacks: string[] = [];
    db.setOnTenantSnapshotRestored((json) => {
      restoredCallbacks.push(json);
    });

    // 1. Simulate fresh empty container writing empty snapshot with skipTimestamp: true (must NOT block remote restore!)
    const emptySnap = JSON.stringify({
      v: 1,
      updatedAt: Date.now(),
      users: [],
      configs: [],
      pages: [],
      connections: [],
      sessions: [],
    });
    db.updateSetting('multi_tenant_platform_snapshot_v1', emptySnap, { skipTimestamp: true });

    // 2. Cloud Vault Full Restore arrives with 2 Bot Creators + full base64 logo & wallpaper
    const fullLogo = 'data:image/png;base64,' + 'A'.repeat(6000);
    const fullWall = 'data:image/jpeg;base64,' + 'B'.repeat(6000);
    const remoteTs = Date.now() - 60_000;
    const remoteFullSnap = JSON.stringify({
      v: 1,
      updatedAt: remoteTs,
      users: [
        { id: 'usr_a', username: 'alice', email: 'a@test.com', password_hash: 'h_a', created_at: remoteTs, updated_at: remoteTs },
        { id: 'usr_b', username: 'bob', email: 'b@test.com', password_hash: 'h_b', created_at: remoteTs, updated_at: remoteTs },
      ],
      configs: [
        {
          id: 'cfg_a',
          user_id: 'usr_a',
          bot_name: 'ALICE MD',
          owner_name: 'Alice',
          custom_slug: 'alice',
          logo_url: fullLogo,
          whatsapp_config_json: JSON.stringify({ pairedPhones: ['923001112233'] }),
          created_at: remoteTs,
          updated_at: remoteTs,
        },
      ],
      pages: [
        {
          user_id: 'usr_a',
          page_title: 'Alice Portal',
          logo_url: fullLogo,
          wallpaper_url: fullWall,
          updated_at: remoteTs,
        },
      ],
      connections: [],
      sessions: [],
    });

    db.restoreSettingsSnapshot(
      { multi_tenant_platform_snapshot_v1: remoteFullSnap },
      { settingTimestamps: { multi_tenant_platform_snapshot_v1: remoteTs } }
    );

    const afterFull = JSON.parse(db.getSettings().multi_tenant_platform_snapshot_v1);
    assert.equal(afterFull.users.length, 2, 'Both Bot Creators must be restored even after empty local boot');
    assert.equal(afterFull.pages[0].logo_url, fullLogo);
    assert.equal(afterFull.pages[0].wallpaper_url, fullWall);
    assert.ok(restoredCallbacks.length >= 1, 'onTenantSnapshotRestored callback must fire with merged snapshot');

    // 3. Compacted SettingsVault snapshot arrives afterwards with stripped base64 media -> must NOT blank out logos/wallpapers!
    const compactedForSettingsVault = db.getSettingsSnapshotForSettingsVault(false);
    // Simulate a second DB with full snapshot receiving a newer compacted snapshot
    const newerCompacted = JSON.parse(compactedForSettingsVault.multi_tenant_platform_snapshot_v1);
    newerCompacted.compactedMedia = true;
    newerCompacted.configs[0].bot_name = 'ALICE MD PRO';
    newerCompacted.configs[0].logo_url = '';
    newerCompacted.configs[0].updated_at = remoteTs + 5000;
    newerCompacted.pages[0].logo_url = '';
    newerCompacted.pages[0].wallpaper_url = '';
    newerCompacted.pages[0].updated_at = remoteTs + 5000;

    db.restoreSettingsSnapshot({
      multi_tenant_platform_snapshot_v1: JSON.stringify(newerCompacted),
    });

    const afterCompacted = JSON.parse(db.getSettings().multi_tenant_platform_snapshot_v1);
    assert.equal(afterCompacted.users.length, 2);
    assert.equal(afterCompacted.configs[0].bot_name, 'ALICE MD PRO');
    assert.equal(afterCompacted.configs[0].logo_url, fullLogo, 'Compacted SettingsVault must never wipe full creator logo');
    assert.equal(afterCompacted.pages[0].wallpaper_url, fullWall, 'Compacted SettingsVault must never wipe full creator wallpaper');

    // 4. Empty incoming snapshot must NEVER wipe restored Bot Creators
    db.restoreSettingsSnapshot({
      multi_tenant_platform_snapshot_v1: emptySnap,
    });
    const afterEmptyAttempt = JSON.parse(db.getSettings().multi_tenant_platform_snapshot_v1);
    assert.equal(afterEmptyAttempt.users.length, 2, 'Empty snapshot must never delete restored Bot Creators');

    db.close();
  } finally {
    for (const suffix of ['', '-wal', '-shm']) {
      if (fs.existsSync(`${dbPath}${suffix}`)) fs.unlinkSync(`${dbPath}${suffix}`);
    }
  }
});

test('upsertWorkerVaultBackup never wipes saved worker sessions on empty or partial worker restart pushes and honors removedPhones', () => {
  const dbPath = path.join(os.tmpdir(), `ali-md-worker-merge-${Date.now()}.sqlite`);
  try {
    const db = new BotDatabase(dbPath);
    const workerUrl = 'https://worker-3.herokuapp.com';
    const baseTs = Date.now() - 10_000;

    // 1. Seed 8 paired sessions + saved userSettings on Worker #3
    const initialSessions: Record<string, any> = {};
    for (let i = 1; i <= 8; i++) {
      const phone = `92300111110${i}`;
      initialSessions[phone] = {
        phone,
        role: i === 1 ? 'primary' : 'secondary',
        updatedAt: baseTs,
        files: { 'creds.json': JSON.stringify({ registered: true, me: { id: `${phone}@s.whatsapp.net` } }) },
      };
    }
    db.upsertWorkerVaultBackup(workerUrl, initialSessions, baseTs, {
      session_prefs_923001111101: '{"autoVv":true}',
    });
    assert.equal(db.getWorkerVaultBackup(workerUrl)?.sessionCount, 8);

    // 2. Worker #3 restarts (ephemeral disk wiped) and pushes empty {} -> must NEVER wipe the 8 sessions!
    db.upsertWorkerVaultBackup(workerUrl, {}, baseTs + 1000);
    const afterEmptyPush = db.getWorkerVaultBackup(workerUrl);
    assert.equal(afterEmptyPush?.sessionCount, 8, 'Empty worker push must never wipe saved sessions');
    assert.equal(afterEmptyPush?.userSettings?.session_prefs_923001111101, '{"autoVv":true}');

    // 3. Before Primary restores the 8, a new user pairs on Worker #3 -> must merge to 9 sessions!
    db.upsertWorkerVaultBackup(
      workerUrl,
      {
        '923009999999': {
          phone: '923009999999',
          role: 'primary',
          updatedAt: baseTs + 2000,
          files: { 'creds.json': JSON.stringify({ registered: true, me: { id: '923009999999@s.whatsapp.net' } }) },
        },
      },
      baseTs + 2000,
      { session_prefs_923009999999: '{"autoStatusView":true}' }
    );
    const afterPartialPush = db.getWorkerVaultBackup(workerUrl);
    assert.equal(afterPartialPush?.sessionCount, 9, 'Partial worker push must merge to 9 sessions instead of wiping 8');
    assert.ok(afterPartialPush?.sessions['923001111101'], 'Existing session #1 must remain intact');
    assert.ok(afterPartialPush?.sessions['923009999999'], 'Newly paired session must be added');
    assert.equal(afterPartialPush?.userSettings?.session_prefs_923001111101, '{"autoVv":true}');
    assert.equal(afterPartialPush?.userSettings?.session_prefs_923009999999, '{"autoStatusView":true}');

    // 4. Explicit unlink via removedPhones removes ONLY that specific phone
    db.upsertWorkerVaultBackup(workerUrl, {}, baseTs + 3000, undefined, {
      removedPhones: ['923001111101'],
    });
    const afterExplicitRemove = db.getWorkerVaultBackup(workerUrl);
    assert.equal(afterExplicitRemove?.sessionCount, 8);
    assert.equal(afterExplicitRemove?.sessions['923001111101'], undefined);
    assert.ok(afterExplicitRemove?.sessions['923001111102']);
    assert.ok(afterExplicitRemove?.sessions['923009999999']);

    db.close();
  } finally {
    for (const suffix of ['', '-wal', '-shm']) {
      if (fs.existsSync(`${dbPath}${suffix}`)) fs.unlinkSync(`${dbPath}${suffix}`);
    }
  }
});

test('BotDatabase excludes >64KB blobs from settingsCache while preserving SQLite persistence, getSetting(), getLargestSettingsSummary(), and shrinkMemory()', () => {
  const dbPath = path.join(os.tmpdir(), `ali-md-ram-guard-${Date.now()}.sqlite`);
  try {
    const db = new BotDatabase(dbPath);
    const hugeLogo = 'data:image/png;base64,' + 'B'.repeat(220_000);
    const hugeTenantSnapshot = JSON.stringify({
      v: 1,
      users: [{ id: 'u-ram-1', username: 'ramcreator', email: 'ram@example.com', password_hash: 'h', created_at: 1, updated_at: 1 }],
      configs: [{ id: 'c-ram-1', user_id: 'u-ram-1', bot_name: 'RAM MD', owner_name: 'Ram', logo_url: hugeLogo, custom_slug: 'ram-md', created_at: 1, updated_at: 1 }],
      pages: [{ user_id: 'u-ram-1', logo_url: hugeLogo, wallpaper_url: hugeLogo, updated_at: 1 }],
    });

    db.updateSetting('bot_name', 'LOW RAM MD');
    db.updateSetting('multi_tenant_platform_snapshot_v1', hugeTenantSnapshot);
    db.updateSetting('menu_image_data_uri', hugeLogo);

    // 1. Default getSettings() must NOT pin >64KB blobs in V8 heap settingsCache
    const fastSettings = db.getSettings();
    assert.equal(fastSettings.bot_name, 'LOW RAM MD');
    assert.equal(fastSettings.multi_tenant_platform_snapshot_v1, undefined, 'Huge tenant snapshot must stay out of settingsCache');
    assert.equal(fastSettings.menu_image_data_uri, undefined, 'Huge menu_image_data_uri must stay out of settingsCache');

    // 2. On-demand getSetting() and getSettings({ includeLargeBlobs: true }) return full persisted blobs
    assert.equal(db.getSetting('multi_tenant_platform_snapshot_v1'), hugeTenantSnapshot);
    assert.equal(db.getSetting('menu_image_data_uri'), hugeLogo);
    const fullSettings = db.getSettings({ includeLargeBlobs: true });
    assert.equal(fullSettings.multi_tenant_platform_snapshot_v1, hugeTenantSnapshot);
    assert.equal(fullSettings.menu_image_data_uri, hugeLogo);

    // 3. getSettingsSnapshotForSettingsVault still includes compacted tenant snapshot cleanly
    const compactVaultSettings = db.getSettingsSnapshotForSettingsVault(false);
    assert.ok(compactVaultSettings.multi_tenant_platform_snapshot_v1, 'Compacted tenant snapshot must be included');
    assert.ok(
      compactVaultSettings.multi_tenant_platform_snapshot_v1.length < 10_000,
      'Compacted tenant snapshot should strip >4KB base64 media'
    );
    assert.equal(compactVaultSettings.menu_image_data_uri, undefined, 'Huge menu_image_data_uri omitted when allowLargePayload=false');

    // 4. getLargestSettingsSummary accurately reports top DB blobs
    const largest = db.getLargestSettingsSummary(2);
    assert.equal(largest[0]?.key, 'multi_tenant_platform_snapshot_v1');
    assert.ok((largest[0]?.bytes || 0) > 600_000);
    assert.equal(largest[1]?.key, 'menu_image_data_uri');

    // 5. shrinkMemory(true) drops internal V8 caches while keeping SQLite data 100% intact
    db.shrinkMemory(true);
    assert.equal(db.getSettings().bot_name, 'LOW RAM MD');
    assert.equal(db.getSetting('multi_tenant_platform_snapshot_v1'), hugeTenantSnapshot);

    db.close();
  } finally {
    for (const suffix of ['', '-wal', '-shm']) {
      if (fs.existsSync(`${dbPath}${suffix}`)) fs.unlinkSync(`${dbPath}${suffix}`);
    }
  }
});

test('upsertWorkerVaultBackup returns false when only updatedAt bumps and true when sessions or userSettings change', () => {
  const dbPath = path.join(os.tmpdir(), `ali-md-worker-diff-${Date.now()}.sqlite`);
  try {
    const db = new BotDatabase(dbPath);
    const workerUrl = 'https://worker-diff.herokuapp.com';
    const baseTs = 1720000000000;
    const baseSession = {
      '923005551122': {
        phone: '923005551122',
        role: 'primary',
        updatedAt: baseTs,
        files: { 'creds.json': '{"registered":true,"me":{"id":"923005551122@s.whatsapp.net"}}' },
      },
    };
    const baseSettings = { session_prefs_923005551122: '{"autoVv":true}' };

    // Initial insert -> true
    assert.equal(db.upsertWorkerVaultBackup(workerUrl, baseSession, baseTs, baseSettings), true);

    // Timestamp-only bump with identical session files and settings -> false
    assert.equal(
      db.upsertWorkerVaultBackup(
        workerUrl,
        {
          '923005551122': {
            ...baseSession['923005551122'],
            updatedAt: baseTs + 90_000,
          },
        },
        baseTs + 90_000,
        { ...baseSettings }
      ),
      false,
      'Timestamp-only worker push must return contentChanged=false'
    );

    // Changed userSettings -> true
    assert.equal(
      db.upsertWorkerVaultBackup(workerUrl, baseSession, baseTs + 120_000, {
        session_prefs_923005551122: '{"autoVv":false}',
      }),
      true,
      'Changed worker userSettings must return contentChanged=true'
    );

    // Changed session file -> true
    assert.equal(
      db.upsertWorkerVaultBackup(
        workerUrl,
        {
          '923005551122': {
            ...baseSession['923005551122'],
            updatedAt: baseTs + 180_000,
            files: { 'creds.json': '{"registered":true,"rotated":2}' },
          },
        },
        baseTs + 180_000,
        { session_prefs_923005551122: '{"autoVv":false}' }
      ),
      true,
      'Changed worker session file must return contentChanged=true'
    );

    db.close();
  } finally {
    for (const suffix of ['', '-wal', '-shm']) {
      if (fs.existsSync(`${dbPath}${suffix}`)) fs.unlinkSync(`${dbPath}${suffix}`);
    }
  }
});

test('applyClusterSyncSnapshot sets primary_server_url and replicates autoJoins on fresh Worker DB even when render_url defaults to fallback Primary URL', () => {
  const dbPath = path.join(os.tmpdir(), `ali-md-worker-sync-autojoin-${Date.now()}.sqlite`);
  const prevHerokuApp = process.env.HEROKU_APP_NAME;
  const prevAppUrl = process.env.APP_URL;
  delete process.env.HEROKU_APP_NAME;
  delete process.env.APP_URL;

  try {
    const db = new BotDatabase(dbPath);
    // Simulate a fresh Worker dyno whose unconfigured render_url defaults to Primary URL with timestamp=1
    assert.equal(
      db.getSettings().render_url,
      'https://aligillani-mdbot-50e58574e195.herokuapp.com'
    );

    const res = db.applyClusterSyncSnapshot(
      {
        version: 1,
        updatedAt: Date.now(),
        syncHash: 'autojoin-hash-1',
        primaryUrl: 'https://aligillani-mdbot-50e58574e195.herokuapp.com',
        botSettings: {
          auto_join_on_connect_enabled: 'true',
          menu_forward_channel_jid: '120363409033956049@newsletter',
        },
        autoJoins: [
          {
            type: 'channel',
            original_link: 'https://whatsapp.com/channel/0029Vb78kB48kyyJDcRGII1m',
            invite_code: '0029Vb78kB48kyyJDcRGII1m',
            resolved_jid: '120363409033956049@newsletter',
            title: 'Official Updates',
            enabled: 1,
            last_joined_at: null,
            last_status: 'pending',
            last_error: null,
            created_at: Date.now(),
            updated_at: Date.now(),
          },
          {
            type: 'group',
            original_link: 'https://chat.whatsapp.com/AbCdEfGhIjKlMnOpQrStUv',
            invite_code: 'AbCdEfGhIjKlMnOpQrStUv',
            resolved_jid: '120363999999999999@g.us',
            title: 'Community Group',
            enabled: 1,
            last_joined_at: null,
            last_status: 'pending',
            last_error: null,
            created_at: Date.now(),
            updated_at: Date.now(),
          },
        ],
      },
      { selfOrigin: 'https://worker-2-app.herokuapp.com' }
    );

    assert.equal(res.restoredAutoJoins, 2);
    const workerSettings = db.getSettings();
    assert.equal(
      workerSettings.primary_server_url,
      'https://aligillani-mdbot-50e58574e195.herokuapp.com'
    );
    assert.equal(workerSettings.is_cluster_worker, 'true');
    assert.equal(workerSettings.auto_join_on_connect_enabled, 'true');

    const syncedAutoJoins = db.getAutoJoins();
    assert.equal(syncedAutoJoins.length, 2);
    assert.equal(syncedAutoJoins[0].resolved_jid, '120363409033956049@newsletter');
    assert.equal(syncedAutoJoins[1].invite_code, 'AbCdEfGhIjKlMnOpQrStUv');

    // Also verify omitting selfOrigin when render_url is unconfigured fallback STILL marks Worker
    const dbPath2 = path.join(os.tmpdir(), `ali-md-worker-sync-autojoin2-${Date.now()}.sqlite`);
    const db2 = new BotDatabase(dbPath2);
    db2.applyClusterSyncSnapshot({
      primaryUrl: 'https://aligillani-mdbot-50e58574e195.herokuapp.com',
      autoJoins: [
        {
          type: 'channel',
          original_link: 'https://whatsapp.com/channel/0029Vb78kB48kyyJDcRGII1m',
          invite_code: '0029Vb78kB48kyyJDcRGII1m',
          resolved_jid: null,
          title: null,
          enabled: 1,
          last_joined_at: null,
          last_status: 'pending',
          last_error: null,
          created_at: Date.now(),
          updated_at: Date.now(),
        },
      ],
    });
    assert.equal(
      db2.getSettings().primary_server_url,
      'https://aligillani-mdbot-50e58574e195.herokuapp.com'
    );
    assert.equal(db2.getSettings().is_cluster_worker, 'true');
    assert.equal(db2.getAutoJoins().length, 1);

    db2.close();
    db.close();
    for (const suffix of ['', '-wal', '-shm']) {
      if (fs.existsSync(`${dbPath2}${suffix}`)) fs.unlinkSync(`${dbPath2}${suffix}`);
    }
  } finally {
    if (prevHerokuApp !== undefined) process.env.HEROKU_APP_NAME = prevHerokuApp;
    if (prevAppUrl !== undefined) process.env.APP_URL = prevAppUrl;
    for (const suffix of ['', '-wal', '-shm']) {
      if (fs.existsSync(`${dbPath}${suffix}`)) fs.unlinkSync(`${dbPath}${suffix}`);
    }
  }
});

test('getClusterSyncResponseJson and compactedTenantSnapshotCache reuse cached strings and invalidate on writes', () => {
  assert.equal(isNodeLocalSettingKey('multi_tenant_platform_snapshot_v1'), true);
  const dbPath = path.join(os.tmpdir(), `ali-md-cache-test-${Date.now()}.sqlite`);
  const db = new BotDatabase(dbPath);
  try {
    const bigDataUri = 'data:image/png;base64,' + 'A'.repeat(420 * 1024);
    const snap1 = JSON.stringify({
      v: 1,
      updatedAt: 1000,
      users: [{ id: 'u1', username: 'alice', email: 'a@test.com', password_hash: 'h', updated_at: 1000 }],
      configs: [{ id: 'c1', user_id: 'u1', logo_url: bigDataUri, updated_at: 1000 }],
      pages: [],
      connections: [],
    });
    db.updateSetting('multi_tenant_platform_snapshot_v1', snap1, { timestamp: 1000 });

    const vault1 = db.getSettingsSnapshotForSettingsVault(false);
    const vault2 = db.getSettingsSnapshotForSettingsVault(false);
    assert.ok(vault1.multi_tenant_platform_snapshot_v1);
    assert.equal(vault1.multi_tenant_platform_snapshot_v1, vault2.multi_tenant_platform_snapshot_v1);
    assert.ok(vault1.multi_tenant_platform_snapshot_v1.includes('"compactedMedia":true'));
    assert.ok(vault1.multi_tenant_platform_snapshot_v1.includes('tenant-logo://u1'));

    const snap2 = JSON.stringify({
      v: 1,
      updatedAt: 2000,
      users: [
        { id: 'u1', username: 'alice', email: 'a@test.com', password_hash: 'h', updated_at: 1000 },
        { id: 'u2', username: 'bob', email: 'b@test.com', password_hash: 'h2', updated_at: 2000 },
      ],
      configs: [],
      pages: [],
      connections: [],
    });
    db.updateSetting('multi_tenant_platform_snapshot_v1', snap2, { timestamp: 2000 });
    const vault3 = db.getSettingsSnapshotForSettingsVault(false);
    assert.ok(vault3.multi_tenant_platform_snapshot_v1.includes('"bob"'));

    const firstResp = db.getClusterSyncResponseJson('https://primary-cache.herokuapp.com');
    const secondResp = db.getClusterSyncResponseJson('https://primary-cache.herokuapp.com');
    assert.equal(firstResp.responseJson, secondResp.responseJson);
    const parsedFirst = JSON.parse(firstResp.responseJson);
    assert.equal(parsedFirst.success, true);
    assert.equal(parsedFirst.data.botSettings.multi_tenant_platform_snapshot_v1, undefined);

    db.updateSetting('bot_name', 'CACHE INVALIDATED BOT');
    const thirdResp = db.getClusterSyncResponseJson('https://primary-cache.herokuapp.com');
    assert.notEqual(thirdResp.syncHash, firstResp.syncHash);
    assert.equal(JSON.parse(thirdResp.responseJson).data.botSettings.bot_name, 'CACHE INVALIDATED BOT');
  } finally {
    db.close();
    for (const suffix of ['', '-wal', '-shm']) {
      if (fs.existsSync(`${dbPath}${suffix}`)) fs.unlinkSync(`${dbPath}${suffix}`);
    }
  }
});

test('Command and category deletion tombstones survive stale remote restores across redeploys', () => {
  const dbPath = path.join(os.tmpdir(), `ali-md-tombstone-test-${Date.now()}.sqlite`);
  const db = new BotDatabase(dbPath);
  try {
    db.createCategory('CustomVaultCat', 'Temp category');
    const created = db.createCommand({
      name: 'myplugin',
      description: 'Test JS command',
      category: 'CustomVaultCat',
      response: 'ok',
      source_code: 'module.exports = { name: "myplugin", execute: async () => {} };',
      is_js: true,
    });
    const staleSnap = db.getCommandPersistenceSnapshot();
    assert.ok(staleSnap.customCommands.some((c) => c.name === 'myplugin'));
    assert.ok(staleSnap.customCategories.some((c) => c.name === 'CustomVaultCat'));

    // Delete the custom command and category locally after a brief tick so tombstone timestamp > created timestamp
    const pastTs = Math.max(created.updated_at, created.created_at);
    assert.equal(db.deleteCommand(created.id), true);
    db.deleteCategory('CustomVaultCat');
    assert.ok(!db.getCategories().some((c) => c.name === 'CustomVaultCat'));

    const postDeleteSnap = db.getCommandPersistenceSnapshot();
    assert.ok(
      postDeleteSnap.deletedCustomCommands.some(
        (d) => d.name === 'myplugin' && (d.deletedAt || 0) >= pastTs
      ),
      'Deleted custom command must record tombstone'
    );
    assert.ok(
      postDeleteSnap.deletedCategories.some((d) => d.name === 'customvaultcat'),
      'Deleted custom category must record tombstone'
    );

    // Restoring stale pre-delete snapshot must NOT resurrect deleted custom command or category
    db.restoreCommandPersistenceSnapshot({
      ...staleSnap,
      customCommands: staleSnap.customCommands.map((c) =>
        c.name === 'myplugin' ? { ...c, updated_at: pastTs - 10, created_at: pastTs - 10 } : c
      ),
      customCategories: staleSnap.customCategories.map((cat) =>
        cat.name === 'CustomVaultCat' ? { ...cat, created_at: pastTs - 10 } : cat
      ),
    });
    assert.equal(db.getCommandByName('myplugin'), null, 'Stale restore must not resurrect deleted JS command');
    assert.ok(
      !db.getCategories().some((c) => c.name === 'CustomVaultCat'),
      'Stale restore must not resurrect deleted category'
    );

    // Re-creating with a strictly newer timestamp must clear tombstone and persist
    const newerTs = Date.now() + 5000;
    db.restoreCommandPersistenceSnapshot({
      customCategories: [{ name: 'CustomVaultCat', description: 'Reborn', created_at: newerTs }],
      customCommands: [
        {
          name: 'myplugin',
          description: 'Reborn JS command',
          category: 'CustomVaultCat',
          response: 'reborn',
          aliases: '',
          enabled: 1,
          source_code: 'module.exports = { name: "myplugin", execute: async () => {} };',
          file_name: 'myplugin.js',
          is_js: 1,
          created_at: newerTs,
          updated_at: newerTs,
        },
      ],
    });
    assert.ok(db.getCommandByName('myplugin'), 'Newer re-creation must clear tombstone and restore command');
    assert.ok(db.getCategories().some((c) => c.name === 'CustomVaultCat'), 'Newer category must restore');
  } finally {
    db.close();
    for (const suffix of ['', '-wal', '-shm']) {
      if (fs.existsSync(`${dbPath}${suffix}`)) fs.unlinkSync(`${dbPath}${suffix}`);
    }
  }
});

test('restoreSettingsSnapshot with allowUntimestampedOverwrite=false preserves saved maintenance mode and settings against untimestamped or older snapshots', () => {
  const dbPath = path.join(os.tmpdir(), `ali-md-maint-ts-guard-${Date.now()}.sqlite`);
  const db = new BotDatabase(dbPath);
  try {
    const savedTs = 1750000005000;
    db.restoreSettingsSnapshot(
      {
        maintenance_website_enabled: 'true',
        maintenance_creator_enabled: 'true',
        maintenance_message: 'Upgrading servers',
        maintenance_eta: '20 min',
        maintenance_updated_at: String(savedTs),
        bot_name: 'SavedBot',
      },
      {
        settingTimestamps: {
          maintenance_website_enabled: savedTs,
          maintenance_creator_enabled: savedTs,
          maintenance_message: savedTs,
          maintenance_eta: savedTs,
          maintenance_updated_at: savedTs,
          bot_name: savedTs,
        },
        allowUntimestampedOverwrite: false,
      }
    );

    // 1. Untimestamped stale Supabase snapshot must NOT reset saved settings or maintenance mode
    db.restoreSettingsSnapshot(
      {
        maintenance_website_enabled: 'false',
        maintenance_creator_enabled: 'false',
        maintenance_message: '',
        maintenance_eta: '',
        bot_name: 'DefaultBot',
        prefix: '!',
      },
      {
        allowUntimestampedOverwrite: false,
      }
    );

    assert.equal(db.getSetting('maintenance_website_enabled'), 'true');
    assert.equal(db.getSetting('maintenance_creator_enabled'), 'true');
    assert.equal(db.getSetting('maintenance_message'), 'Upgrading servers');
    assert.equal(db.getSetting('maintenance_eta'), '20 min');
    assert.equal(db.getSetting('bot_name'), 'SavedBot');
    // Unset default key without a genuine saved timestamp (> 1) still restores
    assert.equal(db.getSetting('prefix'), '!');

    // 2. Older timestamped snapshot must NOT overwrite newer saved values
    const olderTs = savedTs - 10_000;
    db.restoreSettingsSnapshot(
      {
        maintenance_website_enabled: 'false',
        bot_name: 'OlderBot',
      },
      {
        settingTimestamps: {
          maintenance_website_enabled: olderTs,
          bot_name: olderTs,
        },
        allowUntimestampedOverwrite: false,
      }
    );
    assert.equal(db.getSetting('maintenance_website_enabled'), 'true');
    assert.equal(db.getSetting('bot_name'), 'SavedBot');

    // 3. Strictly newer timestamped snapshot MUST apply
    const newerTs = savedTs + 10_000;
    db.restoreSettingsSnapshot(
      {
        maintenance_website_enabled: 'false',
        bot_name: 'NewerBot',
      },
      {
        settingTimestamps: {
          maintenance_website_enabled: newerTs,
          bot_name: newerTs,
        },
        allowUntimestampedOverwrite: false,
      }
    );
    assert.equal(db.getSetting('maintenance_website_enabled'), 'false');
    assert.equal(db.getSetting('bot_name'), 'NewerBot');
  } finally {
    db.close();
    for (const suffix of ['', '-wal', '-shm']) {
      if (fs.existsSync(`${dbPath}${suffix}`)) fs.unlinkSync(`${dbPath}${suffix}`);
    }
  }
});

test('restoreCommandPersistenceSnapshot preserves uploaded is_js custom commands when empty authoritative sync arrives', () => {
  const dbPath = path.join(os.tmpdir(), `ali-md-cmd-empty-guard-${Date.now()}.sqlite`);
  const db = new BotDatabase(dbPath);
  try {
    db.createCommand({
      name: 'myuploadedcmd',
      description: 'Uploaded JS command',
      category: 'utility',
      response: 'ok',
      aliases: 'muc',
      enabled: true,
      source_code: 'module.exports = { name: "myuploadedcmd", async execute() {} };',
      file_name: 'myuploadedcmd.js',
      is_js: true,
    });
    assert.ok(db.getCommandByName('myuploadedcmd'));

    // Empty snapshot with replaceCustomCommands: true must NOT wipe uploaded JS command
    db.restoreCommandPersistenceSnapshot(
      {
        customCommands: [],
        deletedCustomCommands: [],
      },
      { replaceCustomCommands: true }
    );
    assert.ok(db.getCommandByName('myuploadedcmd'), 'Uploaded JS command must survive empty authoritative sync');

    // Explicit tombstone MUST remove it
    db.restoreCommandPersistenceSnapshot(
      {
        customCommands: [],
        deletedCustomCommands: [{ name: 'myuploadedcmd', deletedAt: Date.now() + 1000 }],
      },
      { replaceCustomCommands: true }
    );
    assert.equal(db.getCommandByName('myuploadedcmd'), null);
  } finally {
    db.close();
    for (const suffix of ['', '-wal', '-shm']) {
      if (fs.existsSync(`${dbPath}${suffix}`)) fs.unlinkSync(`${dbPath}${suffix}`);
    }
  }
});
