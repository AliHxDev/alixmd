import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeBotMode,
  isConnectedSessionOwner,
  shouldExecuteIncomingCommand,
  parseModeCommand,
  formatModeStatusMessage,
  formatModeChangedMessage,
} from './modeControl.ts';

test('normalizeBotMode defaults to public and maps private/self variants safely', () => {
  assert.equal(normalizeBotMode(undefined), 'public');
  assert.equal(normalizeBotMode(''), 'public');
  assert.equal(normalizeBotMode('public'), 'public');
  assert.equal(normalizeBotMode(false), 'public');
  assert.equal(normalizeBotMode('private'), 'private');
  assert.equal(normalizeBotMode('PRIVATE'), 'private');
  assert.equal(normalizeBotMode('priv'), 'private');
  assert.equal(normalizeBotMode('self'), 'private');
  assert.equal(normalizeBotMode(true), 'private');
});

test('Public mode allows commands from everyone in DM and groups', () => {
  // Another user in DM
  assert.equal(
    shouldExecuteIncomingCommand({
      mode: 'public',
      fromMe: false,
      remoteJid: '923119999999@s.whatsapp.net',
      senderJid: '923119999999@s.whatsapp.net',
      sessionPhone: '923001234567',
    }),
    true
  );

  // Another user in Group
  assert.equal(
    shouldExecuteIncomingCommand({
      mode: 'public',
      fromMe: false,
      remoteJid: '120363012345678901@g.us',
      participant: '923119999999@s.whatsapp.net',
      senderJid: '923119999999@s.whatsapp.net',
      sessionPhone: '923001234567',
    }),
    true
  );

  // Connected user in Group
  assert.equal(
    shouldExecuteIncomingCommand({
      mode: 'public',
      fromMe: true,
      remoteJid: '120363012345678901@g.us',
      participant: '923001234567@s.whatsapp.net',
      sessionPhone: '923001234567',
    }),
    true
  );
});

test('Private mode blocks other users in DM and groups, but allows connected user in ANY chat', () => {
  // Other user in DM -> BLOCKED
  assert.equal(
    shouldExecuteIncomingCommand({
      mode: 'private',
      fromMe: false,
      remoteJid: '923119999999@s.whatsapp.net',
      senderJid: '923119999999@s.whatsapp.net',
      sessionPhone: '923001234567',
    }),
    false
  );

  // Other user in Group -> BLOCKED
  assert.equal(
    shouldExecuteIncomingCommand({
      mode: 'private',
      fromMe: false,
      remoteJid: '120363012345678901@g.us',
      participant: '923119999999@s.whatsapp.net',
      senderJid: '923119999999@s.whatsapp.net',
      sessionPhone: '923001234567',
    }),
    false
  );

  // Other user with @lid in Group -> BLOCKED
  assert.equal(
    shouldExecuteIncomingCommand({
      mode: 'private',
      fromMe: false,
      remoteJid: '120363012345678901@g.us',
      participant: '888888888888@lid',
      sessionPhone: '923001234567',
      sessionLid: '111111111111@lid',
    }),
    false
  );

  // Connected user typing in ANOTHER person's DM (fromMe: true) -> ALLOWED
  assert.equal(
    shouldExecuteIncomingCommand({
      mode: 'private',
      fromMe: true,
      remoteJid: '923119999999@s.whatsapp.net',
      senderJid: '923119999999@s.whatsapp.net',
      sessionPhone: '923001234567',
    }),
    true
  );

  // Connected user typing in their OWN self-chat -> ALLOWED
  assert.equal(
    shouldExecuteIncomingCommand({
      mode: 'private',
      fromMe: true,
      remoteJid: '923001234567@s.whatsapp.net',
      senderJid: '923001234567@s.whatsapp.net',
      sessionPhone: '923001234567',
    }),
    true
  );

  // Connected user typing in ANY Group (fromMe: true) -> ALLOWED
  assert.equal(
    shouldExecuteIncomingCommand({
      mode: 'private',
      fromMe: true,
      remoteJid: '120363012345678901@g.us',
      participant: '923001234567@s.whatsapp.net',
      sessionPhone: '923001234567',
    }),
    true
  );

  // Connected user in Group matched by LID even if fromMe is false -> ALLOWED
  assert.equal(
    isConnectedSessionOwner({
      fromMe: false,
      remoteJid: '120363012345678901@g.us',
      participant: '111111111111@lid',
      sessionPhone: '923001234567',
      sessionLid: '111111111111:12@lid',
    }),
    true
  );
});

test('parseModeCommand handles .private, .public, .self, .mode, Urdu dot, and custom prefix', () => {
  assert.deepEqual(parseModeCommand('.mode'), { matched: true, action: 'status' });
  assert.deepEqual(parseModeCommand('.mode private'), { matched: true, action: 'set', targetMode: 'private' });
  assert.deepEqual(parseModeCommand('.mode public'), { matched: true, action: 'set', targetMode: 'public' });
  assert.deepEqual(parseModeCommand('.mode self'), { matched: true, action: 'set', targetMode: 'private' });
  assert.deepEqual(parseModeCommand('.private'), { matched: true, action: 'set', targetMode: 'private' });
  assert.deepEqual(parseModeCommand('۔private'), { matched: true, action: 'set', targetMode: 'private' });
  assert.deepEqual(parseModeCommand('.public'), { matched: true, action: 'set', targetMode: 'public' });
  assert.deepEqual(parseModeCommand('.self'), { matched: true, action: 'set', targetMode: 'private' });
  assert.deepEqual(parseModeCommand('!private', '!'), { matched: true, action: 'set', targetMode: 'private' });
  assert.deepEqual(parseModeCommand('!mode public', '!'), { matched: true, action: 'set', targetMode: 'public' });
  assert.deepEqual(parseModeCommand('.mode xyz'), { matched: true, action: 'invalid', invalidArg: 'xyz' });
  assert.deepEqual(parseModeCommand('.menu'), { matched: false, action: 'none' });
  assert.deepEqual(parseModeCommand('private'), { matched: false, action: 'none' });
});

test('formatModeStatusMessage and formatModeChangedMessage produce clear user feedback', () => {
  const pubStatus = formatModeStatusMessage('public', '.', 'ALI-MD');
  assert.ok(pubStatus.includes('PUBLIC'));
  assert.ok(pubStatus.includes('.private'));

  const privChanged = formatModeChangedMessage('private', false, '.', 'ALI-MD');
  assert.ok(privChanged.includes('PRIVATE'));
  assert.ok(privChanged.includes('.public'));
});
