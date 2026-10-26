import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import { BotDatabase } from './db.ts';

test('Session lifecycle: unlinking removes stale session and allows clean re-pairing', async () => {
  const tempDbPath = path.resolve(process.cwd(), 'temp_test_session_lifecycle.sqlite');
  if (fs.existsSync(tempDbPath)) fs.unlinkSync(tempDbPath);

  const db = new BotDatabase(tempDbPath);
  const testPhone = '923402748529';

  // 1. Simulate initial paired session saved to DB
  db.saveSessionBackup({
    sessionId: testPhone,
    phoneNumber: testPhone,
    userJid: `${testPhone}@s.whatsapp.net`,
    credsJson: JSON.stringify({ me: { id: `${testPhone}:1@s.whatsapp.net` }, registered: true }),
    sessionString: 'ALIXMD~testlifecycle',
  });
  db.saveSessionAuthFile(testPhone, 'creds.json', '{"registered":true}');
  db.upsertConnectedAccount({
    phoneNumber: testPhone,
    status: 'active',
  });

  assert.equal(db.getLatestSessionBackup()?.phone_number, testPhone);
  assert.equal(db.getSessionAuthFiles(testPhone).length, 1);

  // 2. Simulate unlinking: proper cleanup removes session backups & auth files
  db.deleteSessionBackup(testPhone);
  db.upsertConnectedAccount({
    phoneNumber: testPhone,
    status: 'disconnected',
  });

  // Verify DB state is pristine
  assert.equal(db.getLatestSessionBackup(), null, 'Stale session backup must be removed on unlink');
  assert.equal(db.getSessionAuthFiles(testPhone).length, 0, 'Stale auth files must be removed on unlink');

  const accounts = db.getConnectedAccounts();
  const acc = accounts.find((a) => a.phone_number === testPhone);
  assert.ok(acc);
  assert.equal(acc?.status, 'disconnected', 'Account status should reflect disconnected');

  // 3. Simulate re-pairing the same account:
  // Since stale files were cleaned, saving fresh pairing session succeeds with zero collision
  db.saveSessionBackup({
    sessionId: testPhone,
    phoneNumber: testPhone,
    userJid: `${testPhone}@s.whatsapp.net`,
    credsJson: JSON.stringify({ me: { id: `${testPhone}:2@s.whatsapp.net` }, registered: true }),
    sessionString: 'ALIXMD~freshpairing',
  });
  db.upsertConnectedAccount({
    phoneNumber: testPhone,
    status: 'active',
  });

  const repairedBackup = db.getLatestSessionBackup();
  assert.ok(repairedBackup);
  assert.equal(repairedBackup?.phone_number, testPhone);

  db.close();
  if (fs.existsSync(tempDbPath)) fs.unlinkSync(tempDbPath);
});

test('Auto-join lifecycle: newly added targets are tracked and updated properly', async () => {
  const tempDbPath = path.resolve(process.cwd(), 'temp_test_autojoin_lifecycle.sqlite');
  if (fs.existsSync(tempDbPath)) fs.unlinkSync(tempDbPath);

  const db = new BotDatabase(tempDbPath);

  // 1. Initially paired targets
  const initialChannel = db.createAutoJoin({
    type: 'channel',
    original_link: 'https://whatsapp.com/channel/0029VaInitial',
    invite_code: '0029VaInitial',
    title: 'Initial Channel',
    enabled: true,
  });
  assert.equal(initialChannel.title, 'Initial Channel');

  // 2. Later: Admin adds a brand new channel while bot is running
  const newlyAddedChannel = db.createAutoJoin({
    type: 'channel',
    original_link: 'https://whatsapp.com/channel/0029VaNewlyAdded',
    invite_code: '0029VaNewlyAdded',
    title: 'Newly Added VIP Channel',
    enabled: true,
  });
  assert.ok(newlyAddedChannel.id > initialChannel.id);

  // Simulate successful background join by connected bot
  db.updateAutoJoinStatus(newlyAddedChannel.id, 'success', null, '120363999999999999@newsletter');

  const verified = db.getAutoJoinById(newlyAddedChannel.id);
  assert.equal(verified?.last_status, 'success');
  assert.equal(verified?.resolved_jid, '120363999999999999@newsletter');
  assert.ok(verified?.last_joined_at);

  // 3. Verify toggle from disabled to enabled
  const toggledOff = db.toggleAutoJoin(newlyAddedChannel.id, false);
  assert.equal(toggledOff.enabled, 0);

  const toggledOn = db.toggleAutoJoin(newlyAddedChannel.id, true);
  assert.equal(toggledOn.enabled, 1);

  db.close();
  if (fs.existsSync(tempDbPath)) fs.unlinkSync(tempDbPath);
});
