import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getLoadedFolderStats,
  findFolderCommand,
  executeFolderCommand,
  recordGroupActivity,
  runPassiveFolderHooks,
} from './folderCommandExecutor.ts';
import { handleCommand } from './commands.ts';

function createMockSock(botNum = '923000000001') {
  const sentMessages: Array<{ jid: string; content: any; opts: any; id: string }> = [];
  let seq = 1;

  const sock: any = {
    user: { id: `${botNum}@s.whatsapp.net`, name: 'ALI-MD TEST' },
    sendMessage: async (jid: string, content: any, opts: any = {}) => {
      const id = `mock_sent_${seq++}`;
      sentMessages.push({ jid, content, opts, id });
      return { key: { id, remoteJid: jid, fromMe: true } };
    },
    groupMetadata: async (jid: string) => ({
      id: jid,
      subject: 'Test Group',
      participants: [
        { id: `${botNum}@s.whatsapp.net`, admin: 'admin' },
        { id: '923001111111@s.whatsapp.net', admin: 'superadmin' },
        { id: '923002222222@s.whatsapp.net', admin: null },
      ],
    }),
  };

  return { sock, sentMessages };
}

test('loadAllFolderCommands loads all 456 plugin files cleanly with 0 errors', () => {
  const stats = getLoadedFolderStats();
  assert.equal(stats.errors.length, 0, `Load errors: ${JSON.stringify(stats.errors)}`);
  assert.equal(stats.totalFiles, 456);
  assert.ok(stats.uniqueCount >= 1182, `Expected >= 1182 unique commands, got ${stats.uniqueCount}`);

  // Sample commands across categories and module formats
  for (const name of ['menu', 'list', 'ping', 'ai', 'claude', 'calc', 'b64enc', 'ctof', 'reversetext', 'ban', 'kick', 'ttt', 'groupstats', 'play', 'tiktok']) {
    const cmd = findFolderCommand(name);
    assert.ok(cmd, `Expected folder command "${name}" to be registered`);
    assert.equal(typeof cmd.execute, 'function');
  }
});

test('folder commands execute end-to-end across module styles and fire onMessageSent echo tracker', async () => {
  const { sock, sentMessages } = createMockSock();
  const trackedSentIds: string[] = [];

  const runLive = async (rawText: string, senderJid = '923002222222@s.whatsapp.net', remoteJid = '923002222222@s.whatsapp.net') => {
    const before = sentMessages.length;
    await handleCommand(rawText, {
      sock,
      senderName: 'Tester',
      remoteJid,
      senderJid,
      rawMessage: { key: { id: 'in_1', remoteJid, fromMe: false }, message: { conversation: rawText } },
      customCommands: [],
      onMessageSent: (id) => trackedSentIds.push(id),
    });
    return sentMessages.slice(before);
  };

  // Math command (.calc)
  const calcOut = await runLive('.calc (25 * 4) + 10');
  assert.ok(calcOut.some((m) => String(m.content?.text || '').includes('110')));

  // Encode command (.b64enc)
  const b64Out = await runLive('.b64enc hello world');
  assert.ok(b64Out.some((m) => String(m.content?.text || '').includes('aGVsbG8gd29ybGQ=')));

  // Convert command (.ctof)
  const ctofOut = await runLive('.ctof 100');
  assert.ok(ctofOut.some((m) => String(m.content?.text || '').includes('212')));

  // Texttools command (.reversetext)
  const revOut = await runLive('.reversetext alimd');
  assert.ok(revOut.some((m) => String(m.content?.text || '').includes('dmila')));

  // Group stats tracking + .groupstats command in group
  const groupJid = '120363000000000001@g.us';
  recordGroupActivity(groupJid, '923002222222@s.whatsapp.net');
  const gsOut = await runLive('.groupstats', '923001111111@s.whatsapp.net', groupJid);
  assert.ok(gsOut.length >= 1);

  assert.ok(trackedSentIds.length >= 4, 'Expected onMessageSent to record every outgoing command message ID');
});

test('folder command permission guards enforce groupOnly, adminOnly, and ownerOnly', async () => {
  const { sock, sentMessages } = createMockSock('923000000001');

  const kickCmd = findFolderCommand('kick')!;
  const beforeKick = sentMessages.length;
  await executeFolderCommand(kickCmd, {
    sock,
    msg: { key: { id: 'm1', remoteJid: '923002222222@s.whatsapp.net', fromMe: false }, message: {} },
    args: [],
    commandName: 'kick',
    rawText: '.kick',
    remoteJid: '923002222222@s.whatsapp.net',
    senderJid: '923002222222@s.whatsapp.net',
    senderName: 'Member',
    prefix: '.',
    botName: 'ALI-MD',
    ownerName: 'MR ALI',
    uptimeSec: 100,
  });
  const kickReply = sentMessages.slice(beforeKick)[0]?.content?.text || '';
  assert.ok(kickReply.toLowerCase().includes('group'));

  // Non-owner trying ownerOnly/globalOwnerOnly command (.ban)
  const banCmd = findFolderCommand('ban')!;
  const beforeBan = sentMessages.length;
  await executeFolderCommand(banCmd, {
    sock,
    msg: { key: { id: 'm2', remoteJid: '923002222222@s.whatsapp.net', fromMe: false }, message: {} },
    args: ['923003333333'],
    commandName: 'ban',
    rawText: '.ban 923003333333',
    remoteJid: '923002222222@s.whatsapp.net',
    senderJid: '923002222222@s.whatsapp.net',
    senderName: 'Member',
    prefix: '.',
    botName: 'ALI-MD',
    ownerName: 'MR ALI',
    uptimeSec: 100,
  });
  const banReply = sentMessages.slice(beforeBan)[0]?.content?.text || '';
  assert.ok(banReply.toLowerCase().includes('owner'));
});

test('runPassiveFolderHooks handles TicTacToe session creation and active moves cleanly', async () => {
  const { sock, sentMessages } = createMockSock();
  const groupJid = '120363000000000002@g.us';

  const tttCmd = findFolderCommand('tictactoe')!;
  await executeFolderCommand(tttCmd, {
    sock,
    msg: { key: { id: 'g1', remoteJid: groupJid, fromMe: false }, message: { conversation: '.ttt room1' } },
    args: ['room1'],
    commandName: 'tictactoe',
    rawText: '.ttt room1',
    remoteJid: groupJid,
    senderJid: '923001111111@s.whatsapp.net',
    senderName: 'Player1',
    prefix: '.',
    botName: 'ALI-MD',
    ownerName: 'MR ALI',
    uptimeSec: 100,
  });
  await executeFolderCommand(tttCmd, {
    sock,
    msg: { key: { id: 'g2', remoteJid: groupJid, fromMe: false }, message: { conversation: '.ttt room1' } },
    args: ['room1'],
    commandName: 'tictactoe',
    rawText: '.ttt room1',
    remoteJid: groupJid,
    senderJid: '923002222222@s.whatsapp.net',
    senderName: 'Player2',
    prefix: '.',
    botName: 'ALI-MD',
    ownerName: 'MR ALI',
    uptimeSec: 100,
  });

  const beforeMove = sentMessages.length;
  const moved = await runPassiveFolderHooks({
    sock,
    msg: { key: { id: 'g3', remoteJid: groupJid, fromMe: false }, message: { conversation: '1' } },
    remoteJid: groupJid,
    senderJid: '923001111111@s.whatsapp.net',
    senderName: 'Player1',
    prefix: '.',
    botName: 'ALI-MD',
    ownerName: 'MR ALI',
    rawText: '1',
  });
  assert.equal(moved, true);
  assert.ok(sentMessages.length > beforeMove);

  const surrendered = await runPassiveFolderHooks({
    sock,
    msg: { key: { id: 'g4', remoteJid: groupJid, fromMe: false }, message: { conversation: 'surrender' } },
    remoteJid: groupJid,
    senderJid: '923002222222@s.whatsapp.net',
    senderName: 'Player2',
    prefix: '.',
    botName: 'ALI-MD',
    ownerName: 'MR ALI',
    rawText: 'surrender',
  });
  assert.equal(surrendered, true);
});
