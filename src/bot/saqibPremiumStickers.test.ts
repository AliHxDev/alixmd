import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { proto } from '@whiskeysockets/baileys';
import { findFolderCommand, executeFolderCommand } from './folderCommandExecutor.ts';
import { handleCommand } from './commands.ts';

const TEST_SESSION_PHONE = '923999887766';
const USER_A_JID = '923001112233@s.whatsapp.net';
const USER_B_JID = '923009998877@s.whatsapp.net';
const GROUP_JID = '120363012345678901@g.us';

function cleanupSessionData() {
  const sessionDir = path.resolve(process.cwd(), 'data', 'sessions', TEST_SESSION_PHONE);
  try {
    fs.rmSync(sessionDir, { recursive: true, force: true });
  } catch {}
}

function createMockSock() {
  const sent: Array<{ jid: string; content: any; options?: any }> = [];
  const relayed: Array<{ jid: string; message: any; options?: any }> = [];

  const sock = {
    user: {
      id: `${TEST_SESSION_PHONE}:1@s.whatsapp.net`,
      lid: '11223344556677@lid',
      name: 'ALI-MD TEST',
    },
    async sendMessage(jid: string, content: any, options?: any) {
      sent.push({ jid, content, options });
      return { key: { id: `sent_${sent.length}`, remoteJid: jid, fromMe: true } };
    },
    async relayMessage(jid: string, message: any, options?: any) {
      relayed.push({ jid, message, options });
      return `relayed_${relayed.length}`;
    },
  };

  return { sock, sent, relayed };
}

function findDeletedIds(sent: Array<{ jid: string; content: any }>, fromIdx = 0): string[] {
  return sent
    .slice(fromIdx)
    .filter((s) => s.content && typeof s.content === 'object' && s.content.delete?.id)
    .map((s) => s.content.delete.id);
}

async function runCmd(params: {
  sock: any;
  msg: any;
  commandName: string;
  args: string[];
  rawText: string;
}) {
  const cmd = findFolderCommand(params.commandName);
  assert.ok(cmd, `Expected command "${params.commandName}" to exist`);
  const remoteJid = params.msg.key.remoteJid;
  const senderJid = params.msg.key.participant || remoteJid;
  return executeFolderCommand(cmd, {
    sock: params.sock,
    msg: params.msg,
    args: params.args,
    commandName: params.commandName,
    rawText: params.rawText,
    remoteJid,
    senderJid,
    senderName: 'TestUser',
    ownerPhone: TEST_SESSION_PHONE,
    prefix: '.',
    botName: 'MR ALI MD',
    ownerName: 'MR ALI',
    uptimeSec: 120,
  });
}

function makeSampleStickerMessage(opts?: { isLottie?: boolean; isAnimated?: boolean; tag?: string }) {
  const isLottie = Boolean(opts?.isLottie);
  const tag = opts?.tag || 'sample';
  const sha = Buffer.alloc(32, tag.charCodeAt(0));
  const encSha = Buffer.alloc(32, tag.charCodeAt(0) + 1);
  const mediaKey = Buffer.alloc(32, tag.charCodeAt(0) + 2);

  const stickerMessage = {
    url: `https://mmg.whatsapp.net/v/t62.15575-24/${tag}.enc`,
    fileSha256: sha,
    fileEncSha256: encSha,
    mediaKey,
    mimetype: isLottie ? 'application/was' : 'image/webp',
    height: isLottie ? 64 : 512,
    width: isLottie ? 64 : 512,
    directPath: `/v/t62.15575-24/${tag}.enc`,
    fileLength: 18432,
    mediaKeyTimestamp: 1795153103,
    isAnimated: Boolean(opts?.isAnimated || isLottie),
    isLottie,
    stickerSentTs: String(Date.now()),
  };

  if (isLottie) {
    return {
      lottieStickerMessage: {
        message: {
          stickerMessage,
        },
      },
    };
  }
  return { stickerMessage };
}

function assertValidProtoEncode(relayedMessage: any) {
  const msgObj = proto.Message.fromObject(relayedMessage);
  const bytes = proto.Message.encode(msgObj).finish();
  assert.ok(bytes.length > 10, 'Expected non-empty protobuf encoding');
  const decoded = proto.Message.decode(bytes);
  return decoded;
}

test('All ALI Lottie, Premium Sticker, and Sticker React aliases resolve cleanly and legacy .saqib is removed', () => {
  assert.equal(findFolderCommand('saqib'), undefined, 'Expected .saqib to be replaced by .ali');

  const aliAliases = [
    'ali', 'alisticker', 'alisend', 'alireact', 'alidirect', 'alilottie', 'aliprem', 'aliofc',
    'lottie', 'lottie2', 'was2', 'premiumsticker', 'lottiesticker', 'sendlottie',
  ];
  for (const alias of aliAliases) {
    const cmd = findFolderCommand(alias);
    assert.ok(cmd, `Expected .${alias} to be registered`);
    assert.equal(cmd.name, 'ali', `Expected .${alias} to resolve to ali`);
  }

  const savePremAliases = ['saveprem', 'sprem', 'setprem', 'saveprs', 'premsave'];
  for (const alias of savePremAliases) {
    const cmd = findFolderCommand(alias);
    assert.ok(cmd, `Expected .${alias} to be registered`);
    assert.equal(cmd.name, 'saveprem', `Expected .${alias} to resolve to saveprem`);
  }

  const prsAliases = [
    'prs', 'prs1', 'prs2', 'prs3', 'prs4', 'prs5', 'prs6', 'prs7', 'prs8', 'prs9', 'prs10',
    'prem', 'prem1', 'prem2', 'prem3', 'prem4', 'prem5', 'prem6', 'prem7', 'prem8', 'prem9', 'prem10',
  ];
  for (const alias of prsAliases) {
    const cmd = findFolderCommand(alias);
    assert.ok(cmd, `Expected .${alias} to be registered`);
    assert.equal(cmd.name, 'prs', `Expected .${alias} to resolve to prs`);
  }

  assert.equal(findFolderCommand('sts')?.name, 'sts');
  assert.equal(findFolderCommand('savesticker')?.name, 'sts');
  for (const alias of ['rs', 'rs10', 'rs20', 'sreact', 'was']) {
    assert.equal(findFolderCommand(alias)?.name, 'rs', `Expected .${alias} to resolve to rs`);
  }
  for (const alias of ['stssend', 'getsticker', 'sendsts']) {
    assert.equal(findFolderCommand(alias)?.name, 'stssend', `Expected .${alias} to resolve to stssend`);
  }
});

test('ALI Lottie (.ali, .alisend, .alireact, .ali info, .ali <phone>, .ali save) relays intact Buffer keys and auto-deletes trigger commands', async () => {
  cleanupSessionData();
  try {
    const { sock, sent, relayed } = createMockSock();

    // 1. Standalone .ali via full handleCommand router -> relays lottieStickerMessage AND auto-deletes trigger message!
    const sentBefore1 = sent.length;
    await handleCommand('.ali', {
      sock,
      rawMessage: {
        key: { id: 'm_ali_1', remoteJid: USER_A_JID, fromMe: true },
        message: { conversation: '.ali' },
      },
      remoteJid: USER_A_JID,
      senderJid: USER_A_JID,
      senderName: 'Ali',
      ownerPhone: TEST_SESSION_PHONE,
      customCommands: [],
    });
    assert.equal(relayed.length, 1);
    assert.equal(relayed[0].jid, USER_A_JID);
    const sm1 = relayed[0].message?.lottieStickerMessage?.message?.stickerMessage;
    assert.ok(sm1, 'Expected lottieStickerMessage.message.stickerMessage');
    assert.equal(Buffer.isBuffer(sm1.fileSha256), true, 'fileSha256 must remain a real Buffer after sanitizer');
    assert.equal(Buffer.isBuffer(sm1.fileEncSha256), true, 'fileEncSha256 must remain a real Buffer');
    assert.equal(Buffer.isBuffer(sm1.mediaKey), true, 'mediaKey must remain a real Buffer');
    assert.equal(sm1.isLottie, true);
    assert.equal(sm1.mimetype, 'application/was');
    const decoded1 = assertValidProtoEncode(relayed[0].message);
    assert.ok(decoded1.lottieStickerMessage?.message?.stickerMessage?.mediaKey?.length);
    assert.deepEqual(findDeletedIds(sent, sentBefore1), ['m_ali_1'], 'Expected .ali trigger message to be auto-deleted');

    // 2. Reply with .ali -> reaction mode (associationType: 11) AND auto-deletes trigger message!
    const sentBefore2 = sent.length;
    await runCmd({
      sock,
      msg: {
        key: { id: 'm_ali_2', remoteJid: GROUP_JID, participant: USER_A_JID, fromMe: false },
        message: {
          extendedTextMessage: {
            text: '.ali',
            contextInfo: {
              stanzaId: 'target_msg_101',
              participant: USER_B_JID,
              quotedMessage: { conversation: 'hello' },
            },
          },
        },
      },
      commandName: 'ali',
      args: [],
      rawText: '.ali',
    });
    assert.equal(relayed.length, 2);
    assert.equal(relayed[1].jid, GROUP_JID);
    assert.equal(relayed[1].message?.messageContextInfo?.messageAssociation?.associationType, 11);
    assert.equal(relayed[1].message?.messageContextInfo?.messageAssociation?.parentMessageKey?.id, 'target_msg_101');
    assertValidProtoEncode(relayed[1].message);
    assert.deepEqual(findDeletedIds(sent, sentBefore2), ['m_ali_2'], 'Expected replied .ali command message to be auto-deleted');

    // 3. Reply with .alisend -> FORCES standalone send even when replying AND auto-deletes trigger message!
    const sentBefore3 = sent.length;
    await runCmd({
      sock,
      msg: {
        key: { id: 'm_ali_3', remoteJid: GROUP_JID, participant: USER_A_JID, fromMe: false },
        message: {
          extendedTextMessage: {
            text: '.alisend',
            contextInfo: {
              stanzaId: 'target_msg_102',
              participant: USER_B_JID,
              quotedMessage: { conversation: 'hello' },
            },
          },
        },
      },
      commandName: 'alisend',
      args: [],
      rawText: '.alisend',
    });
    assert.equal(relayed.length, 3);
    assert.equal(relayed[2].message?.messageContextInfo?.messageAssociation, undefined);
    assert.ok(relayed[2].message?.lottieStickerMessage?.message?.stickerMessage);
    assert.deepEqual(findDeletedIds(sent, sentBefore3), ['m_ali_3'], 'Expected .alisend command message to be auto-deleted');

    // 4. .alireact without reply reacts onto command message itself (so it MUST NOT delete its own target!)
    const sentBefore4 = sent.length;
    await runCmd({
      sock,
      msg: {
        key: { id: 'm_ali_4', remoteJid: USER_A_JID, fromMe: false },
        message: { conversation: '.alireact' },
      },
      commandName: 'alireact',
      args: [],
      rawText: '.alireact',
    });
    assert.equal(relayed.length, 4);
    assert.equal(relayed[3].message?.messageContextInfo?.messageAssociation?.associationType, 11);
    assert.equal(relayed[3].message?.messageContextInfo?.messageAssociation?.parentMessageKey?.id, 'm_ali_4');
    assert.deepEqual(findDeletedIds(sent, sentBefore4), [], 'Unquoted .alireact attaches to own msg so must not delete it');

    // 5. .ali info prints ALI Lottie specs and does NOT delete trigger message
    const sentBeforeInfo = sent.length;
    await runCmd({
      sock,
      msg: {
        key: { id: 'm_ali_5', remoteJid: USER_A_JID, fromMe: false },
        message: { conversation: '.ali info' },
      },
      commandName: 'ali',
      args: ['info'],
      rawText: '.ali info',
    });
    const infoMsg = sent.slice(sentBeforeInfo).find((s) => typeof s.content?.text === 'string');
    assert.ok(infoMsg?.content.text.includes('ALI LOTTIE ANIMATED STICKER'));
    assert.ok(infoMsg?.content.text.includes('application/was'));
    assert.deepEqual(findDeletedIds(sent, sentBeforeInfo), []);

    // 6. .ali <phone> sends directly to target JID and auto-deletes trigger command
    const sentBefore6 = sent.length;
    await runCmd({
      sock,
      msg: {
        key: { id: 'm_ali_6', remoteJid: USER_A_JID, fromMe: false },
        message: { conversation: '.ali 923112223344' },
      },
      commandName: 'ali',
      args: ['923112223344'],
      rawText: '.ali 923112223344',
    });
    assert.equal(relayed.length, 5);
    assert.equal(relayed[4].jid, '923112223344@s.whatsapp.net');
    assert.deepEqual(findDeletedIds(sent, sentBefore6), ['m_ali_6']);

    // 7. .ali save mylottie -> saves to personal pool & .was mylottie reacts with Lottie AND auto-deletes .was command!
    const sentBeforeSave = sent.length;
    await runCmd({
      sock,
      msg: {
        key: { id: 'm_ali_7', remoteJid: USER_A_JID, fromMe: false },
        message: { conversation: '.ali save mylottie' },
      },
      commandName: 'ali',
      args: ['save', 'mylottie'],
      rawText: '.ali save mylottie',
    });
    const saveReply = sent.slice(sentBeforeSave).find((s) => typeof s.content?.text === 'string');
    assert.ok(saveReply?.content.text.includes('mylottie'), 'Expected .ali save confirmation');

    const sentBeforeWas = sent.length;
    await runCmd({
      sock,
      msg: {
        key: { id: 'm_was_1', remoteJid: GROUP_JID, participant: USER_A_JID, fromMe: false },
        message: {
          extendedTextMessage: {
            text: '.was mylottie',
            contextInfo: {
              stanzaId: 'target_was_201',
              participant: USER_B_JID,
              quotedMessage: { conversation: 'react me' },
            },
          },
        },
      },
      commandName: 'was',
      args: ['mylottie'],
      rawText: '.was mylottie',
    });
    assert.equal(relayed.length, 6);
    assert.equal(relayed[5].message?.messageContextInfo?.messageAssociation?.associationType, 11);
    assert.ok(
      relayed[5].message?.lottieStickerMessage?.message?.stickerMessage?.isLottie,
      'Expected .was on saved Lottie sticker to preserve lottieStickerMessage wrapper'
    );
    assertValidProtoEncode(relayed[5].message);
    assert.deepEqual(findDeletedIds(sent, sentBeforeWas), ['m_was_1'], 'Expected .was command message to be auto-deleted');
  } finally {
    cleanupSessionData();
  }
});

test('Premium Sticker Vault (.saveprem, .prs1..10, .prem1..10, list, del) auto-deletes trigger commands and enforces user isolation', async () => {
  cleanupSessionData();
  try {
    const { sock, sent, relayed } = createMockSock();

    // 1. Default .prs1 via full handleCommand router reacts on replied message AND auto-deletes trigger command
    const sentBeforePrs1 = sent.length;
    await handleCommand('.prs1', {
      sock,
      rawMessage: {
        key: { id: 'm_prs_1', remoteJid: GROUP_JID, participant: USER_A_JID, fromMe: false },
        message: {
          extendedTextMessage: {
            text: '.prs1',
            contextInfo: {
              stanzaId: 'quoted_prs_1',
              participant: USER_B_JID,
              quotedMessage: { conversation: 'nice' },
            },
          },
        },
      },
      remoteJid: GROUP_JID,
      senderJid: USER_A_JID,
      senderName: 'Ali',
      ownerPhone: TEST_SESSION_PHONE,
      customCommands: [],
    });
    assert.equal(relayed.length, 1);
    assert.equal(relayed[0].message?.messageContextInfo?.messageAssociation?.associationType, 11);
    assert.ok(relayed[0].message?.lottieStickerMessage?.message?.stickerMessage);
    assertValidProtoEncode(relayed[0].message);
    assert.deepEqual(findDeletedIds(sent, sentBeforePrs1), ['m_prs_1'], 'Expected .prs1 command message to be auto-deleted');

    // 2. User A saves a custom Lottie sticker to Slot 2 via .saveprem 2 (save command is NOT deleted)
    const sentBeforeSavePrem = sent.length;
    await runCmd({
      sock,
      msg: {
        key: { id: 'm_saveprem_2', remoteJid: GROUP_JID, participant: USER_A_JID, fromMe: false },
        message: {
          extendedTextMessage: {
            text: '.saveprem 2',
            contextInfo: {
              stanzaId: 'sticker_src_2',
              participant: USER_A_JID,
              quotedMessage: makeSampleStickerMessage({ isLottie: true, tag: 'slot2_lottie' }),
            },
          },
        },
      },
      commandName: 'saveprem',
      args: ['2'],
      rawText: '.saveprem 2',
    });
    const savePremMsg = sent.slice(sentBeforeSavePrem).find((s) => typeof s.content?.text === 'string');
    assert.ok(savePremMsg?.content.text.includes('SLOT 2'));
    assert.deepEqual(findDeletedIds(sent, sentBeforeSavePrem), []);

    // 3. User A reacts with .prem2 -> relays Slot 2 Lottie sticker AND auto-deletes .prem2 trigger message!
    const sentBeforePrem2 = sent.length;
    await runCmd({
      sock,
      msg: {
        key: { id: 'm_prem2', remoteJid: GROUP_JID, participant: USER_A_JID, fromMe: false },
        message: {
          extendedTextMessage: {
            text: '.prem2',
            contextInfo: {
              stanzaId: 'quoted_prem_2',
              participant: USER_B_JID,
              quotedMessage: { conversation: 'cool' },
            },
          },
        },
      },
      commandName: 'prem2',
      args: [],
      rawText: '.prem2',
    });
    assert.equal(relayed.length, 2);
    const slot2Sm = relayed[1].message?.lottieStickerMessage?.message?.stickerMessage;
    assert.ok(slot2Sm?.url?.includes('slot2_lottie'));
    assert.equal(Buffer.isBuffer(slot2Sm.mediaKey), true);
    assert.equal(relayed[1].message?.messageContextInfo?.messageAssociation?.associationType, 11);
    assertValidProtoEncode(relayed[1].message);
    assert.deepEqual(findDeletedIds(sent, sentBeforePrem2), ['m_prem2'], 'Expected .prem2 command message to be auto-deleted');

    // 4. User A standalone sends .prs2 send -> no messageAssociation AND auto-deletes trigger message!
    const sentBeforePrs2Send = sent.length;
    await runCmd({
      sock,
      msg: {
        key: { id: 'm_prs2_send', remoteJid: GROUP_JID, participant: USER_A_JID, fromMe: false },
        message: {
          extendedTextMessage: {
            text: '.prs2 send',
            contextInfo: {
              stanzaId: 'quoted_ignored',
              participant: USER_B_JID,
              quotedMessage: { conversation: 'ignore' },
            },
          },
        },
      },
      commandName: 'prs2',
      args: ['send'],
      rawText: '.prs2 send',
    });
    assert.equal(relayed.length, 3);
    assert.equal(relayed[2].message?.messageContextInfo?.messageAssociation, undefined);
    assert.deepEqual(findDeletedIds(sent, sentBeforePrs2Send), ['m_prs2_send'], 'Expected .prs2 send command message to be auto-deleted');

    // 5. Strict Isolation: User B trying .prs2 gets empty slot message, NOT User A's sticker!
    const sentBeforeUserB = sent.length;
    await runCmd({
      sock,
      msg: {
        key: { id: 'm_userb_prs2', remoteJid: GROUP_JID, participant: USER_B_JID, fromMe: false },
        message: { conversation: '.prs2' },
      },
      commandName: 'prs2',
      args: [],
      rawText: '.prs2',
    });
    assert.equal(relayed.length, 3, 'User B must NOT relay User A slot 2');
    const userBReply = sent.slice(sentBeforeUserB).find((s) => typeof s.content?.text === 'string');
    assert.ok(userBReply?.content.text.includes('Slot 2 mein koi sticker save nahi hai'));

    // 6. User A deletes Slot 2 via .prs del 2
    const sentBeforeDel = sent.length;
    await runCmd({
      sock,
      msg: {
        key: { id: 'm_prs_del', remoteJid: GROUP_JID, participant: USER_A_JID, fromMe: false },
        message: { conversation: '.prs del 2' },
      },
      commandName: 'prs',
      args: ['del', '2'],
      rawText: '.prs del 2',
    });
    const delReply = sent.slice(sentBeforeDel).find((s) => typeof s.content?.text === 'string');
    assert.ok(delReply?.content.text.includes('Slot 2 se sticker delete'));
  } finally {
    cleanupSessionData();
  }
});

test('Personal Sticker React (.sts, .rs, .stssend, .sts del) auto-deletes trigger commands after sending/reacting', async () => {
  cleanupSessionData();
  try {
    const { sock, sent, relayed } = createMockSock();

    // 1. Save a normal WebP animated sticker via .sts fire
    const sentBeforeSts = sent.length;
    await runCmd({
      sock,
      msg: {
        key: { id: 'm_sts_save', remoteJid: USER_A_JID, fromMe: false },
        message: {
          extendedTextMessage: {
            text: '.sts fire',
            contextInfo: {
              stanzaId: 'webp_src_1',
              participant: USER_A_JID,
              quotedMessage: makeSampleStickerMessage({ isLottie: false, isAnimated: true, tag: 'fire_webp' }),
            },
          },
        },
      },
      commandName: 'sts',
      args: ['fire'],
      rawText: '.sts fire',
    });
    const stsReply = sent.slice(sentBeforeSts).find((s) => typeof s.content?.text === 'string');
    assert.ok(stsReply?.content.text.includes('fire'));
    assert.deepEqual(findDeletedIds(sent, sentBeforeSts), []);

    // 2. React 2 times via .rs fire 2 -> relays 2 reactions AND auto-deletes trigger message!
    const sentBeforeRs = sent.length;
    await runCmd({
      sock,
      msg: {
        key: { id: 'm_rs_2', remoteJid: USER_A_JID, fromMe: false },
        message: {
          extendedTextMessage: {
            text: '.rs fire 2',
            contextInfo: {
              stanzaId: 'target_rs_99',
              quotedMessage: { conversation: 'hello' },
            },
          },
        },
      },
      commandName: 'rs',
      args: ['fire', '2'],
      rawText: '.rs fire 2',
    });
    assert.equal(relayed.length, 2);
    assert.equal(relayed[0].message?.messageContextInfo?.messageAssociation?.associationType, 11);
    assert.equal(Buffer.isBuffer(relayed[0].message?.stickerMessage?.mediaKey), true);
    assertValidProtoEncode(relayed[0].message);
    assert.deepEqual(findDeletedIds(sent, sentBeforeRs), ['m_rs_2'], 'Expected .rs command message to be auto-deleted');

    // 3. Send standalone via .stssend fire -> relays standalone AND auto-deletes trigger message!
    const sentBeforeStsSend = sent.length;
    await runCmd({
      sock,
      msg: {
        key: { id: 'm_stssend', remoteJid: USER_A_JID, fromMe: false },
        message: { conversation: '.stssend fire' },
      },
      commandName: 'stssend',
      args: ['fire'],
      rawText: '.stssend fire',
    });
    assert.equal(relayed.length, 3);
    assert.equal(relayed[2].message?.messageContextInfo?.messageAssociation, undefined);
    assert.ok(relayed[2].message?.stickerMessage?.url?.includes('fire_webp'));
    assertValidProtoEncode(relayed[2].message);
    assert.deepEqual(findDeletedIds(sent, sentBeforeStsSend), ['m_stssend'], 'Expected .stssend command message to be auto-deleted');

    // 4. Delete via .sts del fire
    const sentBeforeStsDel = sent.length;
    await runCmd({
      sock,
      msg: {
        key: { id: 'm_sts_del', remoteJid: USER_A_JID, fromMe: false },
        message: { conversation: '.sts del fire' },
      },
      commandName: 'sts',
      args: ['del', 'fire'],
      rawText: '.sts del fire',
    });
    const stsDelReply = sent.slice(sentBeforeStsDel).find((s) => typeof s.content?.text === 'string');
    assert.ok(stsDelReply?.content.text.includes('delete ho gaya'));
  } finally {
    cleanupSessionData();
  }
});
