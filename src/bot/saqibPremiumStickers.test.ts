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

test('All requested SAQIB Lottie, Premium Sticker, and Sticker React aliases resolve cleanly with zero collisions', () => {
  const saqibAliases = [
    'saqib', 'saq', 'saqibsticker', 'saqsticker', 'saqibsend', 'saqsend',
    'sendlottie', 'saqibdirect', 'saqdirect', 'saqibreact', 'saqreact',
    'saqibofc', 'lottie2', 'was2', 'premiumsticker', 'lottiesticker',
  ];
  for (const alias of saqibAliases) {
    const cmd = findFolderCommand(alias);
    assert.ok(cmd, `Expected .${alias} to be registered`);
    assert.equal(cmd.name, 'saqib', `Expected .${alias} to resolve to saqib`);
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
  for (const alias of ['rs', 'rs10', 'sreact', 'was']) {
    assert.equal(findFolderCommand(alias)?.name, 'rs', `Expected .${alias} to resolve to rs`);
  }
  for (const alias of ['stssend', 'getsticker', 'sendsts']) {
    assert.equal(findFolderCommand(alias)?.name, 'stssend', `Expected .${alias} to resolve to stssend`);
  }
});

test('SAQIB Lottie (.saqib, .saqibsend, .saqibreact, .saqib info, .saqib <phone>, .saqib save) relays intact Buffer keys and valid protobuf', async () => {
  cleanupSessionData();
  try {
    const { sock, sent, relayed } = createMockSock();

    // 1. Standalone .saqib via full handleCommand router -> relays lottieStickerMessage with intact Buffer fields
    await handleCommand('.saqib', {
      sock,
      rawMessage: {
        key: { id: 'm_saqib_1', remoteJid: USER_A_JID, fromMe: false },
        message: { conversation: '.saqib' },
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

    // 2. Reply with .saqib -> reaction mode (associationType: 11)
    await runCmd({
      sock,
      msg: {
        key: { id: 'm_saqib_2', remoteJid: GROUP_JID, participant: USER_A_JID, fromMe: false },
        message: {
          extendedTextMessage: {
            text: '.saqib',
            contextInfo: {
              stanzaId: 'target_msg_101',
              participant: USER_B_JID,
              quotedMessage: { conversation: 'hello' },
            },
          },
        },
      },
      commandName: 'saqib',
      args: [],
      rawText: '.saqib',
    });
    assert.equal(relayed.length, 2);
    assert.equal(relayed[1].jid, GROUP_JID);
    assert.equal(relayed[1].message?.messageContextInfo?.messageAssociation?.associationType, 11);
    assert.equal(relayed[1].message?.messageContextInfo?.messageAssociation?.parentMessageKey?.id, 'target_msg_101');
    assertValidProtoEncode(relayed[1].message);

    // 3. Reply with .saqibsend -> FORCES standalone send even when replying!
    await runCmd({
      sock,
      msg: {
        key: { id: 'm_saqib_3', remoteJid: GROUP_JID, participant: USER_A_JID, fromMe: false },
        message: {
          extendedTextMessage: {
            text: '.saqibsend',
            contextInfo: {
              stanzaId: 'target_msg_102',
              participant: USER_B_JID,
              quotedMessage: { conversation: 'hello' },
            },
          },
        },
      },
      commandName: 'saqibsend',
      args: [],
      rawText: '.saqibsend',
    });
    assert.equal(relayed.length, 3);
    assert.equal(relayed[2].message?.messageContextInfo?.messageAssociation, undefined);
    assert.ok(relayed[2].message?.lottieStickerMessage?.message?.stickerMessage);

    // 4. .saqibreact without reply reacts directly onto the command message itself (associationType: 11)
    await runCmd({
      sock,
      msg: {
        key: { id: 'm_saqib_4', remoteJid: USER_A_JID, fromMe: false },
        message: { conversation: '.saqibreact' },
      },
      commandName: 'saqibreact',
      args: [],
      rawText: '.saqibreact',
    });
    assert.equal(relayed.length, 4);
    assert.equal(relayed[3].message?.messageContextInfo?.messageAssociation?.associationType, 11);
    assert.equal(relayed[3].message?.messageContextInfo?.messageAssociation?.parentMessageKey?.id, 'm_saqib_4');
    assertValidProtoEncode(relayed[3].message);

    // 5. .saqib info prints specs
    const sentBeforeInfo = sent.length;
    await runCmd({
      sock,
      msg: {
        key: { id: 'm_saqib_5', remoteJid: USER_A_JID, fromMe: false },
        message: { conversation: '.saqib info' },
      },
      commandName: 'saqib',
      args: ['info'],
      rawText: '.saqib info',
    });
    const infoMsg = sent.slice(sentBeforeInfo).find((s) => typeof s.content?.text === 'string');
    assert.ok(infoMsg?.content.text.includes('application/was'));

    // 6. .saqib <phone> sends directly to target JID
    await runCmd({
      sock,
      msg: {
        key: { id: 'm_saqib_6', remoteJid: USER_A_JID, fromMe: false },
        message: { conversation: '.saqib 923112223344' },
      },
      commandName: 'saqib',
      args: ['923112223344'],
      rawText: '.saqib 923112223344',
    });
    assert.equal(relayed.length, 5);
    assert.equal(relayed[4].jid, '923112223344@s.whatsapp.net');

    // 7. .saqib save mylottie -> saves to personal pool (verifies fixed saveSavedStickers export!) and .was mylottie reacts with Lottie!
    const sentBeforeSave = sent.length;
    await runCmd({
      sock,
      msg: {
        key: { id: 'm_saqib_7', remoteJid: USER_A_JID, fromMe: false },
        message: { conversation: '.saqib save mylottie' },
      },
      commandName: 'saqib',
      args: ['save', 'mylottie'],
      rawText: '.saqib save mylottie',
    });
    const saveReply = sent.slice(sentBeforeSave).find((s) => typeof s.content?.text === 'string');
    assert.ok(saveReply?.content.text.includes('mylottie'), 'Expected .saqib save confirmation');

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
  } finally {
    cleanupSessionData();
  }
});

test('Premium Sticker Vault (.saveprem, .prs1..10, .prem1..10, list, del) works with strict per-user isolation', async () => {
  cleanupSessionData();
  try {
    const { sock, sent, relayed } = createMockSock();

    // 1. Default .prs1 via full handleCommand router falls back to built-in SAQIB Lottie and reacts on replied message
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

    // 2. User A saves a custom Lottie sticker to Slot 2 via .saveprem 2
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

    // 3. User A reacts with .prem2 -> relays Slot 2 Lottie sticker with intact Buffer media keys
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

    // 4. User A standalone sends .prs2 send -> no messageAssociation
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

test('Personal Sticker React (.sts, .sts list, .rs, .stssend, .sts del) works end-to-end with Buffer integrity', async () => {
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

    // 2. React 2 times via .rs fire 2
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

    // 3. Send standalone via .stssend fire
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
