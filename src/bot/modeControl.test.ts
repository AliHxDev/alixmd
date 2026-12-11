import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeBotMode,
  isConnectedSessionOwner,
  shouldExecuteIncomingCommand,
  resolveMultiSessionCommandOwnership,
  buildPublicCommandClaimKey,
  type LiveSessionIdentity,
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
  assert.deepEqual(parseModeCommand('.private', ','), { matched: false, action: 'none' });
  assert.deepEqual(parseModeCommand('.public', ','), { matched: false, action: 'none' });
  assert.deepEqual(parseModeCommand('۔private', ','), { matched: false, action: 'none' });
  assert.deepEqual(parseModeCommand(',private', ','), { matched: true, action: 'set', targetMode: 'private' });
  assert.deepEqual(parseModeCommand(',private', '!'), { matched: false, action: 'none' });
  assert.deepEqual(parseModeCommand('.private', '!'), { matched: false, action: 'none' });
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

test('Multi-session DM: two connected users (Public+Public, Public+Private, Private+Private) never conflict or drop commands', () => {
  const liveSessions: LiveSessionIdentity[] = [
    { sessionKey: '923001111111', phone: '923001111111', lid: '111111111111:4@lid' },
    { sessionKey: '923002222222', phone: '923002222222', lid: '222222222222:7@lid' },
  ];

  // User A sends `.menu` in DM to User B.
  // Case 1: Both Public -> Socket A handles, Socket B yields.
  const aSeesOwn = resolveMultiSessionCommandOwnership({
    mode: 'public',
    fromMe: true,
    remoteJid: '923002222222@s.whatsapp.net',
    senderJid: '923002222222@s.whatsapp.net',
    sessionPhone: '923001111111',
    sessionLid: '111111111111:4@lid',
    currentSessionKey: '923001111111',
    liveSessions,
  });
  assert.deepEqual(aSeesOwn, {
    shouldHandle: true,
    isOwner: true,
    reason: 'owner_self_session',
  });

  const bSeesA = resolveMultiSessionCommandOwnership({
    mode: 'public',
    fromMe: false,
    remoteJid: '923001111111@s.whatsapp.net',
    senderJid: '923001111111@s.whatsapp.net',
    sessionPhone: '923002222222',
    sessionLid: '222222222222:7@lid',
    currentSessionKey: '923002222222',
    liveSessions,
  });
  assert.equal(bSeesA.shouldHandle, false);
  assert.equal(bSeesA.reason, 'yield_to_sender_live_session');
  assert.equal(bSeesA.matchedOtherSessionKey, '923001111111');

  // Case 2: User A is Public, User B is Private -> A sends `.menu` -> B yields, A executes cleanly!
  const bPrivateSeesA = resolveMultiSessionCommandOwnership({
    mode: 'private',
    fromMe: false,
    remoteJid: '923001111111@s.whatsapp.net',
    senderJid: '923001111111@s.whatsapp.net',
    sessionPhone: '923002222222',
    currentSessionKey: '923002222222',
    liveSessions,
  });
  assert.equal(bPrivateSeesA.shouldHandle, false);
  assert.equal(bPrivateSeesA.reason, 'yield_to_sender_live_session');

  // Case 3: Both Private -> User B sends `.menu` in DM with User A -> B handles, A yields!
  const bPrivateOwn = resolveMultiSessionCommandOwnership({
    mode: 'private',
    fromMe: true,
    remoteJid: '923001111111@s.whatsapp.net',
    senderJid: '923001111111@s.whatsapp.net',
    sessionPhone: '923002222222',
    currentSessionKey: '923002222222',
    liveSessions,
  });
  assert.equal(bPrivateOwn.shouldHandle, true);
  assert.equal(bPrivateOwn.isOwner, true);
  assert.equal(bPrivateOwn.reason, 'owner_self_session');

  const aPrivateSeesB = resolveMultiSessionCommandOwnership({
    mode: 'private',
    fromMe: false,
    remoteJid: '923002222222@s.whatsapp.net',
    senderJid: '923002222222@s.whatsapp.net',
    sessionPhone: '923001111111',
    currentSessionKey: '923001111111',
    liveSessions,
  });
  assert.equal(aPrivateSeesB.shouldHandle, false);
  assert.equal(aPrivateSeesB.reason, 'yield_to_sender_live_session');
});

test('Multi-session LID matching and shared group third-party routing work accurately', () => {
  const liveSessions: LiveSessionIdentity[] = [
    { sessionKey: '923001111111', phone: '923001111111', lid: '555111222@lid' },
    { sessionKey: '923002222222', phone: '923002222222', lid: '666333444@lid' },
  ];

  // Shared group: User A sends via LID only -> Socket B matches A's LID and yields
  const bSeesALidInGroup = resolveMultiSessionCommandOwnership({
    mode: 'public',
    fromMe: false,
    remoteJid: '120363012345678901@g.us',
    participant: '555111222@lid',
    senderJid: '555111222@lid',
    sessionPhone: '923002222222',
    sessionLid: '666333444@lid',
    currentSessionKey: '923002222222',
    liveSessions,
  });
  assert.equal(bSeesALidInGroup.shouldHandle, false);
  assert.equal(bSeesALidInGroup.reason, 'yield_to_sender_live_session');

  // Shared group: Third-party User C (not connected) sends `.menu`
  // User A is Private -> blocked; User B is Public -> allowed
  const aPrivateSeesC = resolveMultiSessionCommandOwnership({
    mode: 'private',
    fromMe: false,
    remoteJid: '120363012345678901@g.us',
    participant: '923459998877@s.whatsapp.net',
    senderJid: '923459998877@s.whatsapp.net',
    sessionPhone: '923001111111',
    currentSessionKey: '923001111111',
    liveSessions,
  });
  assert.equal(aPrivateSeesC.shouldHandle, false);
  assert.equal(aPrivateSeesC.reason, 'blocked_by_private_mode');

  const bPublicSeesC = resolveMultiSessionCommandOwnership({
    mode: 'public',
    fromMe: false,
    remoteJid: '120363012345678901@g.us',
    participant: '923459998877@s.whatsapp.net',
    senderJid: '923459998877@s.whatsapp.net',
    sessionPhone: '923002222222',
    currentSessionKey: '923002222222',
    liveSessions,
  });
  assert.equal(bPublicSeesC.shouldHandle, true);
  assert.equal(bPublicSeesC.isOwner, false);
  assert.equal(bPublicSeesC.reason, 'public_third_party_allowed');

  // When User A disconnects (no longer in liveSessions), User B in Public handles User A normally
  const onlyBLive: LiveSessionIdentity[] = [
    { sessionKey: '923002222222', phone: '923002222222', lid: '666333444@lid' },
  ];
  const bPublicSeesOfflineA = resolveMultiSessionCommandOwnership({
    mode: 'public',
    fromMe: false,
    remoteJid: '923001111111@s.whatsapp.net',
    senderJid: '923001111111@s.whatsapp.net',
    sessionPhone: '923002222222',
    currentSessionKey: '923002222222',
    liveSessions: onlyBLive,
  });
  assert.equal(bPublicSeesOfflineA.shouldHandle, true);
  assert.equal(bPublicSeesOfflineA.reason, 'public_third_party_allowed');

  // And User B in Private blocks offline User A
  const bPrivateSeesOfflineA = resolveMultiSessionCommandOwnership({
    mode: 'private',
    fromMe: false,
    remoteJid: '923001111111@s.whatsapp.net',
    senderJid: '923001111111@s.whatsapp.net',
    sessionPhone: '923002222222',
    currentSessionKey: '923002222222',
    liveSessions: onlyBLive,
  });
  assert.equal(bPrivateSeesOfflineA.shouldHandle, false);
  assert.equal(bPrivateSeesOfflineA.reason, 'blocked_by_private_mode');
});

test('buildPublicCommandClaimKey isolates claim keys per session so two Public bots both execute commands', () => {
  const claimA = buildPublicCommandClaimKey('923001111111', 'MSG_DUAL_1');
  const claimB = buildPublicCommandClaimKey('923002222222', 'MSG_DUAL_1');
  assert.notEqual(claimA, claimB);
  assert.equal(claimA, '923001111111:MSG_DUAL_1');
  assert.equal(claimB, '923002222222:MSG_DUAL_1');

  const seen = new Set<string>();
  seen.add(claimA);
  assert.equal(seen.has(claimA), true);
  assert.equal(seen.has(claimB), false);
});

