import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import sharp from 'sharp';
import * as baileys from '@whiskeysockets/baileys';
import {
  getLoadedFolderStats,
  findFolderCommand,
  executeFolderCommand,
  recordGroupActivity,
  runPassiveFolderHooks,
  runGroupParticipantsHooks,
} from './folderCommandExecutor.ts';
import { handleCommand } from './commands.ts';
import {
  buildBrandConfig,
  sanitizeBrandText,
  sanitizeOutgoingPayload,
  shouldForwardCommandReply,
} from './brandingSanitizer.ts';
import { cacheIncomingMessage, clearMemoryMessageCache } from './messageCache.ts';
import { tenantPlatform } from '../server/tenantPlatform.ts';

function createMockSock(botNum = '923000000001') {
  const sentMessages: Array<{ jid: string; content: any; opts: any; id: string }> = [];
  const participantActions: Array<{ chatId: string; participants: string[]; action: string }> = [];
  let seq = 1;

  const sock: any = {
    user: { id: `${botNum}@s.whatsapp.net`, lid: '111111111111@lid', name: 'ALI-MD TEST' },
    sendMessage: async (jid: string, content: any, opts: any = {}) => {
      const id = `mock_sent_${seq++}`;
      sentMessages.push({ jid, content, opts, id });
      return { key: { id, remoteJid: jid, fromMe: true } };
    },
    groupMetadata: async (jid: string) => ({
      id: jid,
      subject: 'Test Group',
      participants: [
        { id: `${botNum}@s.whatsapp.net`, lid: '111111111111@lid', admin: 'admin' },
        { id: '923001111111@s.whatsapp.net', lid: '222222222222@lid', phoneNumber: '923001111111', admin: 'superadmin' },
        { id: '333333333333@lid', lid: '333333333333@lid', phoneNumber: '923002222222', admin: null },
      ],
    }),
    groupParticipantsUpdate: async (chatId: string, participants: string[], action: string) => {
      participantActions.push({ chatId, participants, action });
      return [];
    },
    signalRepository: {
      lidMapping: {
        getPNForLID: async (lid: string) => (lid.startsWith('333333') ? '923002222222@s.whatsapp.net' : null),
        getLIDForPN: async (pn: string) => (pn.startsWith('923001111111') ? '222222222222@lid' : null),
      },
    },
  };

  return { sock, sentMessages, participantActions };
}

test('loadAllFolderCommands loads all 478 plugin files cleanly with 0 errors', () => {
  const stats = getLoadedFolderStats();
  assert.equal(stats.errors.length, 0, `Load errors: ${JSON.stringify(stats.errors)}`);
  assert.equal(stats.totalFiles, 478);
  assert.ok(stats.uniqueCount >= 1195, `Expected >= 1195 unique commands, got ${stats.uniqueCount}`);

  for (const name of [
    'menu', 'list', 'ping', 'ai', 'claude', 'calc', 'b64enc', 'ctof', 'reversetext',
    'ban', 'kick', 'ttt', 'groupstats', 'play', 'tiktok', 'getpp', 'gettpp', 'take', 'vv', 'vv2', 'yt',
    'hadith', 'ayah', 'namaz', 'crypto', 'fx', 'imdb', 'tvshow', 'recipe', 'gnews', 'wordinfo', 'askai', 'flux',
    'mindfact', 'nasa', 'country', 'wisdom', 'tinylink', 'pun', 'dns', 'createqr',
  ]) {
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

  const calcOut = await runLive('.calc (25 * 4) + 10');
  assert.ok(calcOut.some((m) => String(m.content?.text || '').includes('110')));

  const b64Out = await runLive('.b64enc hello world');
  assert.ok(b64Out.some((m) => String(m.content?.text || '').includes('aGVsbG8gd29ybGQ=')));

  const ctofOut = await runLive('.ctof 100');
  assert.ok(ctofOut.some((m) => String(m.content?.text || '').includes('212')));

  const revOut = await runLive('.reversetext alimd');
  assert.ok(revOut.some((m) => String(m.content?.text || '').includes('dmila')));

  const groupJid = '120363000000000001@g.us';
  recordGroupActivity(groupJid, '923002222222@s.whatsapp.net');
  const gsOut = await runLive('.groupstats', '923001111111@s.whatsapp.net', groupJid);
  assert.ok(gsOut.length >= 1);

  assert.ok(trackedSentIds.length >= 4, 'Expected onMessageSent to record every outgoing command message ID');
});

test('handleCommand against real seeded botDb executes real plugins instead of returning static text boxes', async () => {
  const { sock, sentMessages } = createMockSock();
  const res = await handleCommand('.calc 7*8', {
    sock,
    senderName: 'Ali',
    remoteJid: '923002222222@s.whatsapp.net',
    senderJid: '923002222222@s.whatsapp.net',
    rawMessage: {
      key: { id: 'realdb_1', remoteJid: '923002222222@s.whatsapp.net', fromMe: false },
      message: { conversation: '.calc 7*8' },
    },
  });

  // Must NOT be the static catalog box
  assert.equal(String(res || '').includes('╭━━〔'), false);
  // Must have actually executed calc.js and sent 56
  assert.ok(sentMessages.some((m) => String(m.content?.text || '').includes('56')));
});

test('.getpp and .gettpp fetch profile picture in DM (fromMe + @lid) and ephemeral group replies', async () => {
  const tinyPng = await sharp({
    create: { width: 8, height: 8, channels: 4, background: { r: 10, g: 120, b: 220, alpha: 1 } },
  }).png().toBuffer();

  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'image/png' });
    res.end(tinyPng);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as any;
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    const { sock, sentMessages } = createMockSock('923000000001');
    const ppCalls: string[] = [];
    sock.profilePictureUrl = async (jid: string) => {
      ppCalls.push(jid);
      if (jid.endsWith('@lid')) throw new Error('item-not-found');
      return `${baseUrl}/pp/${encodeURIComponent(jid)}.png`;
    };

    // 1) Owner runs .gettpp in someone's @lid DM (`fromMe: true`) -> should get partner's PN PP!
    await handleCommand('.gettpp', {
      sock,
      senderName: 'Owner',
      remoteJid: '333333333333@lid',
      senderJid: '923002222222@s.whatsapp.net',
      rawMessage: {
        key: { id: 'pp_1', remoteJid: '333333333333@lid', remoteJidAlt: '923002222222@s.whatsapp.net', fromMe: true },
        message: { ephemeralMessage: { message: { conversation: '.gettpp' } } },
      },
    });

    const isImgMsg = (m: any) => Buffer.isBuffer(m?.content?.image) || typeof m?.content?.image?.url === 'string';

    assert.ok(ppCalls.includes('923002222222@s.whatsapp.net'));
    const ppSent1 = sentMessages.find(isImgMsg);
    assert.ok(ppSent1, `Expected .gettpp in DM to send image, got: ${JSON.stringify(sentMessages.map((m) => ({ jid: m.jid, text: m.content?.text, img: m.content?.image })))}`);
    assert.ok(String(ppSent1?.content?.caption || '').includes('923002222222'));
    assert.equal(/mishu|queen|🌸\s*bot/i.test(String(ppSent1?.content?.caption || '')), false, 'Outgoing caption must not leak foreign branding');
    assert.equal(
      ppSent1?.content?.contextInfo?.forwardedNewsletterMessageInfo,
      undefined,
      'Realistic personal utility (.gettpp) must send natively without forced channel forwarding'
    );
    assert.equal(
      ppSent1?.content?.contextInfo?.isForwarded,
      undefined,
      'Realistic personal utility (.gettpp) must not force isForwarded: true'
    );

    // 2) Ephemeral-wrapped reply in group to @lid participant -> must look up replied user, NOT admin sender
    const before2 = sentMessages.length;
    const beforeCalls2 = ppCalls.length;
    await handleCommand('.getpp', {
      sock,
      senderName: 'Admin',
      remoteJid: '120363000000000001@g.us',
      senderJid: '923001111111@s.whatsapp.net',
      rawMessage: {
        key: { id: 'pp_2', remoteJid: '120363000000000001@g.us', participant: '923001111111@s.whatsapp.net', fromMe: false },
        message: {
          ephemeralMessage: {
            message: {
              extendedTextMessage: {
                text: '.getpp',
                contextInfo: {
                  stanzaId: 'q_1',
                  participant: '333333333333@lid',
                  quotedMessage: { conversation: 'hi' },
                },
              },
            },
          },
        },
      },
    });
    const calls2 = ppCalls.slice(beforeCalls2);
    assert.ok(calls2.includes('333333333333@lid'));
    assert.ok(calls2.includes('923002222222@s.whatsapp.net'), 'Expected replied @lid user to resolve to PN PP, not admin sender');
    const out2 = sentMessages.slice(before2);
    assert.ok(out2.some(isImgMsg), 'Expected .getpp in ephemeral group reply to send image');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('.take steals sticker inside ephemeral chat & updates EXIF packname', async () => {
  const rawWebp = await sharp({
    create: { width: 64, height: 64, channels: 4, background: { r: 255, g: 60, b: 60, alpha: 1 } },
  }).webp().toBuffer();

  const enc = await baileys.encryptedStream(rawWebp, 'sticker');
  const fs = await import('fs');
  const encBuf = fs.readFileSync(enc.encFilePath);
  try { fs.unlinkSync(enc.encFilePath); } catch {}

  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': encBuf.length });
    res.end(encBuf);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as any;
  const mediaUrl = `http://127.0.0.1:${addr.port}/sticker.enc`;

  try {
    const { sock, sentMessages } = createMockSock('923000000001');
    await handleCommand('.take My Custom Pack', {
      sock,
      senderName: 'Ali',
      remoteJid: '923002222222@s.whatsapp.net',
      senderJid: '923002222222@s.whatsapp.net',
      rawMessage: {
        key: { id: 'tk_1', remoteJid: '923002222222@s.whatsapp.net', fromMe: false },
        message: {
          ephemeralMessage: {
            message: {
              extendedTextMessage: {
                text: '.take My Custom Pack',
                contextInfo: {
                  stanzaId: 'stk_1',
                  participant: '923002222222@s.whatsapp.net',
                  quotedMessage: {
                    ephemeralMessage: {
                      message: {
                        stickerMessage: {
                          url: mediaUrl,
                          mediaKey: enc.mediaKey,
                          fileEncSha256: enc.fileEncSha256,
                          fileSha256: enc.fileSha256,
                          fileLength: rawWebp.length,
                          mimetype: 'image/webp',
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
    });

    const stickerMsg = sentMessages.find((m) => Buffer.isBuffer(m.content?.sticker));
    assert.ok(stickerMsg, `Expected .take to send sticker Buffer, got: ${JSON.stringify(sentMessages.map((m) => m.content))}`);

    const { createRequire } = await import('module');
    const webp = createRequire(import.meta.url)('node-webpmux');
    const img = new webp.Image();
    await img.load(stickerMsg!.content.sticker);
    assert.ok(img.exif, 'Expected stolen sticker to contain EXIF metadata');
    assert.ok(img.exif.toString('utf8').includes('My Custom Pack'));
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('.vv reveals view-once in same chat and .vv2 reveals view-once in private self-chat / user DM', async () => {
  const rawImg = await sharp({
    create: { width: 32, height: 32, channels: 3, background: { r: 0, g: 180, b: 90 } },
  }).jpeg().toBuffer();

  const enc = await baileys.encryptedStream(rawImg, 'image');
  const fs = await import('fs');
  const encBuf = fs.readFileSync(enc.encFilePath);
  try { fs.unlinkSync(enc.encFilePath); } catch {}

  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': encBuf.length });
    res.end(encBuf);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as any;
  const mediaUrl = `http://127.0.0.1:${addr.port}/vo.enc`;

  const voQuoted = {
    ephemeralMessage: {
      message: {
        viewOnceMessageV2: {
          message: {
            imageMessage: {
              url: mediaUrl,
              mediaKey: enc.mediaKey,
              fileEncSha256: enc.fileEncSha256,
              fileSha256: enc.fileSha256,
              fileLength: rawImg.length,
              mimetype: 'image/jpeg',
              caption: 'Secret VO',
            },
          },
        },
      },
    },
  };

  try {
    const { sock, sentMessages } = createMockSock('923000000001');
    const groupJid = '120363000000000001@g.us';

    // 1) .vv inside group -> reveals in same group chat
    await handleCommand('.vv', {
      sock,
      senderName: 'Member',
      remoteJid: groupJid,
      senderJid: '923002222222@s.whatsapp.net',
      rawMessage: {
        key: { id: 'vv_1', remoteJid: groupJid, participant: '923002222222@s.whatsapp.net', fromMe: false },
        message: {
          ephemeralMessage: {
            message: {
              extendedTextMessage: {
                text: '.vv',
                contextInfo: { stanzaId: 'vo_1', participant: '923001111111@s.whatsapp.net', quotedMessage: voQuoted },
              },
            },
          },
        },
      },
    });
    const vvOut = sentMessages.find((m) => m.jid === groupJid && Buffer.isBuffer(m.content?.image));
    assert.ok(vvOut, 'Expected .vv to reveal view-once image in the same chat');
    assert.equal(vvOut?.content?.caption, 'Secret VO');

    // 2) Owner runs .vv2 inside a friend's DM (fromMe: true) -> must go to owner self-chat, NOT back to the friend!
    const beforeVv2Dm = sentMessages.length;
    const friendDm = '923005555555@s.whatsapp.net';
    await handleCommand('.vv2', {
      sock,
      senderName: 'Owner',
      remoteJid: friendDm,
      senderJid: friendDm,
      rawMessage: {
        key: { id: 'vv2_dm', remoteJid: friendDm, fromMe: true },
        message: {
          extendedTextMessage: {
            text: '.vv2',
            contextInfo: { stanzaId: 'vo_2', participant: friendDm, quotedMessage: voQuoted },
          },
        },
      },
    });
    const vv2DmOut = sentMessages.slice(beforeVv2Dm);
    assert.ok(
      vv2DmOut.some((m) => m.jid === '923000000001@s.whatsapp.net' && Buffer.isBuffer(m.content?.image)),
      'Expected .vv2 (fromMe in DM) to send revealed image to owner private self-chat'
    );
    assert.equal(
      vv2DmOut.some((m) => m.jid === friendDm && Buffer.isBuffer(m.content?.image)),
      false,
      'Must NOT send revealed view-once back to the partner DM'
    );

    // 3) Member with @lid runs .vv2 inside a group -> must send revealed image to their resolved PN DM
    const beforeVv2Grp = sentMessages.length;
    await handleCommand('.vv2', {
      sock,
      senderName: 'Member',
      remoteJid: groupJid,
      senderJid: '333333333333@lid',
      rawMessage: {
        key: { id: 'vv2_grp', remoteJid: groupJid, participant: '333333333333@lid', fromMe: false },
        message: {
          extendedTextMessage: {
            text: '.vv2',
            contextInfo: { stanzaId: 'vo_3', participant: '923001111111@s.whatsapp.net', quotedMessage: voQuoted },
          },
        },
      },
    });
    const vv2GrpOut = sentMessages.slice(beforeVv2Grp);
    assert.ok(
      vv2GrpOut.some((m) => m.jid === '923002222222@s.whatsapp.net' && Buffer.isBuffer(m.content?.image)),
      'Expected .vv2 from @lid group member to reveal into their PN DM'
    );

    // 4) View-once containing messageContextInfo before imageMessage (would previously fail Object.keys()[0]!)
    const beforeCtxInfo = sentMessages.length;
    await handleCommand('.vv', {
      sock,
      senderName: 'Member',
      remoteJid: groupJid,
      senderJid: '923002222222@s.whatsapp.net',
      rawMessage: {
        key: { id: 'vv_ctx_info', remoteJid: groupJid, participant: '923002222222@s.whatsapp.net', fromMe: false },
        message: {
          extendedTextMessage: {
            text: '.vv',
            contextInfo: {
              stanzaId: 'vo_ctx_1',
              participant: '923001111111@s.whatsapp.net',
              quotedMessage: {
                viewOnceMessageV2Extension: {
                  message: {
                    messageContextInfo: { deviceListMetadataVersion: 2 },
                    ephemeralMessage: {
                      message: {
                        imageMessage: {
                          url: mediaUrl,
                          mediaKey: enc.mediaKey,
                          fileEncSha256: enc.fileEncSha256,
                          fileSha256: enc.fileSha256,
                          fileLength: rawImg.length,
                          mimetype: 'image/jpeg',
                          caption: 'Nested VO',
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
    });
    assert.ok(
      sentMessages.slice(beforeCtxInfo).some((m) => m.jid === groupJid && Buffer.isBuffer(m.content?.image) && m.content?.caption === 'Nested VO'),
      'Expected .vv to skip messageContextInfo and unwrap nested ephemeral view-once media'
    );

    // 5) WhatsApp strips url & directPath from quotedMessage; recovery via messageCache (even after memory clear -> SQLite!)
    const cachedOrigId = `vo_stripped_${Date.now()}`;
    cacheIncomingMessage({
      key: { id: cachedOrigId, remoteJid: groupJid, participant: '923001111111@s.whatsapp.net', fromMe: false },
      message: voQuoted,
    });
    clearMemoryMessageCache();

    const beforeStripped = sentMessages.length;
    await handleCommand('.vv', {
      sock,
      senderName: 'Member',
      remoteJid: groupJid,
      senderJid: '923002222222@s.whatsapp.net',
      rawMessage: {
        key: { id: 'vv_stripped_1', remoteJid: groupJid, participant: '923002222222@s.whatsapp.net', fromMe: false },
        message: {
          extendedTextMessage: {
            text: '.vv',
            contextInfo: {
              stanzaId: cachedOrigId,
              participant: '923001111111@s.whatsapp.net',
              quotedMessage: {
                viewOnceMessageV2: {
                  message: {
                    imageMessage: {
                      viewOnce: true,
                      mimetype: 'image/jpeg',
                    },
                  },
                },
              },
            },
          },
        },
      },
    });
    assert.ok(
      sentMessages.slice(beforeStripped).some((m) => m.jid === groupJid && Buffer.isBuffer(m.content?.image)),
      'Expected .vv to recover stripped url/directPath/mediaKey from durable SQLite/memory messageCache'
    );

    // 6) Never overwrite a full cached message with a later stripped stub
    cacheIncomingMessage({
      key: { id: cachedOrigId, remoteJid: groupJid, fromMe: false },
      message: { viewOnceMessageV2: { message: { imageMessage: { viewOnce: true, mimetype: 'image/jpeg' } } } },
    });
    const beforeNoOverwrite = sentMessages.length;
    await handleCommand('.vv', {
      sock,
      senderName: 'Member',
      remoteJid: groupJid,
      senderJid: '923002222222@s.whatsapp.net',
      rawMessage: {
        key: { id: 'vv_no_ow', remoteJid: groupJid, participant: '923002222222@s.whatsapp.net', fromMe: false },
        message: {
          deviceSentMessage: {
            destinationJid: groupJid,
            message: {
              extendedTextMessage: {
                text: '.vv',
                contextInfo: {
                  stanzaId: cachedOrigId,
                  participant: '923001111111@s.whatsapp.net',
                  quotedMessage: { viewOnceMessageV2: { message: { imageMessage: { viewOnce: true } } } },
                },
              },
            },
          },
        },
      },
    });
    assert.ok(
      sentMessages.slice(beforeNoOverwrite).some((m) => m.jid === groupJid && Buffer.isBuffer(m.content?.image)),
      'Expected .vv inside deviceSentMessage to preserve full cached media and ignore stripped stub overwrite'
    );

    // 7) Cache initially empty -> triggers sock.requestPlaceholderResend and recovers async PDO response
    const pdoOrigId = `vo_pdo_${Date.now()}`;
    let pdoRequestedId = '';
    sock.requestPlaceholderResend = async (key: any) => {
      pdoRequestedId = key?.id || '';
      setTimeout(() => {
        cacheIncomingMessage({
          key: { id: pdoOrigId, remoteJid: groupJid, fromMe: false },
          message: voQuoted,
        });
      }, 200);
      return 'req_pdo_1';
    };

    const beforePdo = sentMessages.length;
    await handleCommand('.vv', {
      sock,
      senderName: 'Member',
      remoteJid: groupJid,
      senderJid: '923002222222@s.whatsapp.net',
      rawMessage: {
        key: { id: 'vv_pdo_1', remoteJid: groupJid, participant: '923002222222@s.whatsapp.net', fromMe: false },
        message: {
          extendedTextMessage: {
            text: '.vv',
            contextInfo: {
              stanzaId: pdoOrigId,
              participant: '923001111111@s.whatsapp.net',
              quotedMessage: {
                viewOnceMessageV2: {
                  message: {
                    imageMessage: { viewOnce: true, mimetype: 'image/jpeg' },
                  },
                },
              },
            },
          },
        },
      },
    });
    assert.equal(pdoRequestedId, pdoOrigId, 'Expected .vv to invoke sock.requestPlaceholderResend when media link missing');
    assert.ok(
      sentMessages.slice(beforePdo).some((m) => m.jid === groupJid && Buffer.isBuffer(m.content?.image)),
      'Expected .vv to reveal image once PDO response arrives in cache'
    );

    // 8) Empty quoted wrapper { viewOnceMessageV2: { message: {} } } recovers asynchronously via PDO without failing early
    const pdoEmptyId = `vo_pdo_empty_${Date.now()}`;
    sock.requestPlaceholderResend = async (key: any) => {
      if (key?.id === pdoEmptyId) {
        setTimeout(() => {
          cacheIncomingMessage({
            key: { id: pdoEmptyId, remoteJid: groupJid, fromMe: false },
            message: voQuoted,
          });
        }, 150);
      }
      return 'req_pdo_empty';
    };
    const beforeEmptyStub = sentMessages.length;
    await handleCommand('.vv', {
      sock,
      senderName: 'Member',
      remoteJid: groupJid,
      senderJid: '923002222222@s.whatsapp.net',
      rawMessage: {
        key: { id: 'vv_empty_stub_1', remoteJid: groupJid, participant: '923002222222@s.whatsapp.net', fromMe: false },
        message: {
          extendedTextMessage: {
            text: '.vv',
            contextInfo: {
              stanzaId: pdoEmptyId,
              participant: '923001111111@s.whatsapp.net',
              quotedMessage: {
                viewOnceMessageV2: { message: {} },
              },
            },
          },
        },
      },
    });
    assert.ok(
      sentMessages.slice(beforeEmptyStub).some((m) => m.jid === groupJid && Buffer.isBuffer(m.content?.image)),
      'Expected .vv to recover empty viewOnceMessageV2 stub via PDO instead of rejecting with unsupported type'
    );

    // 9) Chrome Web session withheld error gives clear QR-companion re-link guidance
    const missingId = `vo_missing_${Date.now()}`;
    sock.requestPlaceholderResend = async () => 'req_missing';
    const beforeMissing = sentMessages.length;
    await handleCommand('.vv', {
      sock,
      senderName: 'Member',
      remoteJid: groupJid,
      senderJid: '923002222222@s.whatsapp.net',
      rawMessage: {
        key: { id: 'vv_missing_1', remoteJid: groupJid, participant: '923002222222@s.whatsapp.net', fromMe: false },
        message: {
          extendedTextMessage: {
            text: '.vv',
            contextInfo: {
              stanzaId: missingId,
              participant: '923001111111@s.whatsapp.net',
              quotedMessage: {
                viewOnceMessageV2: { message: { imageMessage: { viewOnce: true, mimetype: 'image/jpeg' } } },
              },
            },
          },
        },
      },
    });
    const missingReply = sentMessages.slice(beforeMissing).find((m) => typeof m.content?.text === 'string');
    const missingReplyText = String(missingReply?.content?.text || '');
    assert.ok(
      missingReplyText.includes('Chrome Web') &&
        missingReplyText.includes('WhatsApp Business') &&
        missingReplyText.includes('re-pair'),
      `Expected clear Chrome Web re-pair guidance mentioning WhatsApp & WhatsApp Business mode, got: ${missingReplyText}`
    );

    // 10) Verify companion mode helpers return Android browser for QR and Ubuntu Chrome for pairing-code/legacy
    const fsSync = await import('fs');
    const osMod = await import('os');
    const pathMod = await import('path');
    const {
      readCompanionMode,
      writeCompanionMode,
      getBrowserForCompanionMode,
      resolveQrCompanionMode,
      resolvePairingCompanionMode,
      isAndroidCompanionMode,
    } = await import('../server/whatsapp.ts');
    const tmpModeDir = fsSync.mkdtempSync(pathMod.join(osMod.tmpdir(), 'vo-mode-'));
    try {
      assert.equal(resolveQrCompanionMode(undefined), 'android');
      assert.equal(resolveQrCompanionMode('chrome'), 'chrome');
      assert.equal(resolveQrCompanionMode('android'), 'android');
      assert.equal(resolveQrCompanionMode('smb_android'), 'smb_android');
      assert.equal(resolveQrCompanionMode('business'), 'smb_android');
      assert.equal(resolvePairingCompanionMode(undefined), 'android');
      assert.equal(resolvePairingCompanionMode('android'), 'android');
      assert.equal(resolvePairingCompanionMode('smb_android'), 'smb_android');
      assert.equal(resolvePairingCompanionMode('business'), 'smb_android');
      assert.equal(resolvePairingCompanionMode('chrome'), 'chrome');
      assert.equal(isAndroidCompanionMode('android'), true);
      assert.equal(isAndroidCompanionMode('smb_android'), true);
      assert.equal(isAndroidCompanionMode('chrome'), false);
      // Missing companion_mode.json defaults to chrome so legacy Chrome sessions never break on reconnect
      assert.equal(readCompanionMode(tmpModeDir), 'chrome');
      assert.deepEqual(getBrowserForCompanionMode('chrome'), baileys.Browsers.ubuntu('Chrome'));
      writeCompanionMode(tmpModeDir, 'android');
      assert.equal(readCompanionMode(tmpModeDir), 'android');
      assert.deepEqual(getBrowserForCompanionMode('android'), baileys.Browsers.android('Chrome'));
      writeCompanionMode(tmpModeDir, 'smb_android');
      assert.equal(readCompanionMode(tmpModeDir), 'smb_android');
      assert.deepEqual(getBrowserForCompanionMode('smb_android'), ['Chrome', 'SMBAndroid', '']);

      // Verify patched Baileys validate-connection produces exact ANDROID (0), SMB_ANDROID (10), and WEB (14) payloads
      const { generateRegistrationNode } = await import('@whiskeysockets/baileys/lib/Utils/validate-connection.js');
      const fakeRegCreds: any = {
        registrationId: 12345,
        signedPreKey: {
          keyId: 1,
          keyPair: { public: Buffer.alloc(32, 1), private: Buffer.alloc(32, 4) },
          signature: Buffer.alloc(64, 2),
        },
        signedIdentityKey: { public: Buffer.alloc(32, 3), private: Buffer.alloc(32, 5) },
      };
      const baseCfg: any = { version: [2, 3000, 1020000000], syncFullHistory: false, countryCode: 'US' };
      const regAndroid = generateRegistrationNode(fakeRegCreds, {
        ...baseCfg,
        browser: getBrowserForCompanionMode('android'),
      });
      assert.equal(regAndroid.userAgent?.platform, baileys.proto.ClientPayload.UserAgent.Platform.ANDROID);
      assert.equal(regAndroid.webInfo?.webSubPlatform, baileys.proto.ClientPayload.WebInfo.WebSubPlatform.WEB_BROWSER);
      const devAndroid = baileys.proto.DeviceProps.decode(regAndroid.devicePairingData!.deviceProps!);
      assert.equal(devAndroid.platformType, baileys.proto.DeviceProps.PlatformType.ANDROID_PHONE);
      assert.equal(devAndroid.os, 'Chrome');

      const regBusiness = generateRegistrationNode(fakeRegCreds, {
        ...baseCfg,
        browser: getBrowserForCompanionMode('smb_android'),
      });
      assert.equal(regBusiness.userAgent?.platform, baileys.proto.ClientPayload.UserAgent.Platform.SMB_ANDROID);
      assert.equal(regBusiness.webInfo?.webSubPlatform, baileys.proto.ClientPayload.WebInfo.WebSubPlatform.WEB_BROWSER);
      const devBusiness = baileys.proto.DeviceProps.decode(regBusiness.devicePairingData!.deviceProps!);
      assert.equal(devBusiness.platformType, baileys.proto.DeviceProps.PlatformType.ANDROID_PHONE);
      assert.equal(devBusiness.os, 'Chrome');

      const regChrome = generateRegistrationNode(fakeRegCreds, {
        ...baseCfg,
        browser: getBrowserForCompanionMode('chrome'),
      });
      assert.equal(regChrome.userAgent?.platform, baileys.proto.ClientPayload.UserAgent.Platform.WEB);
      assert.ok(regChrome.webInfo);
      const devChrome = baileys.proto.DeviceProps.decode(regChrome.devicePairingData!.deviceProps!);
      assert.equal(devChrome.platformType, baileys.proto.DeviceProps.PlatformType.CHROME);
    } finally {
      fsSync.rmSync(tmpModeDir, { recursive: true, force: true });
    }

    // 11) Pre-downloaded view-once buffer reveals image even when quotedMessage has url/directPath/viewOnce completely stripped after opening on phone
    const { cacheViewOnceBuffer } = await import('./messageCache.ts');
    const preDlId = `vo_predl_${Date.now()}`;
    const preDlChat = '923007778889@s.whatsapp.net';
    cacheViewOnceBuffer({
      msgId: preDlId,
      remoteJid: preDlChat,
      buffer: Buffer.from('FFD8FFE000104A46494600010101006000600000FFD9', 'hex'),
      kind: 'image',
      dlType: 'image',
      mediaKeyName: 'imageMessage',
      mimetype: 'image/jpeg',
      caption: 'PreDownloaded VO',
      timestamp: Date.now(),
    });
    const beforePreDl = sentMessages.length;
    await handleCommand('.vv', {
      sock,
      senderName: 'Member',
      remoteJid: preDlChat,
      senderJid: preDlChat,
      rawMessage: {
        key: { id: 'vv_predl_1', remoteJid: preDlChat, fromMe: false },
        message: {
          extendedTextMessage: {
            text: '.vv',
            contextInfo: {
              stanzaId: preDlId,
              participant: preDlChat,
              // Completely stripped quote stub after user opened view-once on phone
              quotedMessage: {},
            },
          },
        },
      },
    });
    const preDlOut = sentMessages.slice(beforePreDl).find((m) => m.jid === preDlChat && Buffer.isBuffer(m.content?.image));
    assert.ok(preDlOut, 'Expected .vv to reveal pre-downloaded view-once buffer even when quote stub is empty');
    assert.equal(preDlOut?.content?.caption, 'PreDownloaded VO');

    // 12) Unquoted .vv MUST return a clear reply error instead of auto-searching recent chat images
    const beforeUnquotedVv = sentMessages.length;
    await handleCommand('.vv', {
      sock,
      senderName: 'Member',
      remoteJid: preDlChat,
      senderJid: preDlChat,
      rawMessage: {
        key: { id: 'vv_unquoted_1', remoteJid: preDlChat, fromMe: false },
        message: {
          conversation: '.vv',
        },
      },
    });
    const unquotedMsgs = sentMessages.slice(beforeUnquotedVv);
    assert.equal(
      unquotedMsgs.some((m) => m.jid === preDlChat && Buffer.isBuffer(m.content?.image)),
      false,
      'Expected unquoted .vv NOT to auto-search or reveal recent chat images'
    );
    assert.ok(
      unquotedMsgs.some((m) => /reply to a photo, video, voice note, or View-Once media/i.test(String(m.content?.text || ''))),
      'Expected unquoted .vv to instruct user to reply to photo/media'
    );

    // 13) Direct multi-key sendPeerDataOperationMessage recovers view-once in @lid DM chats (resolving LID->PN and both fromMe flags)
    const lidPdoId = `vo_lid_pdo_${Date.now()}`;
    const lidChat = '52266228834483@lid';
    const pnChat = '923402748529@s.whatsapp.net';
    let pdoBatchKeys: any[] = [];
    sock.signalRepository = {
      lidMapping: {
        getPNForLID: async (lid: string) => (lid === lidChat ? pnChat : null),
      },
    };
    sock.sendPeerDataOperationMessage = async (req: any) => {
      pdoBatchKeys = req?.placeholderMessageResendRequest || [];
      setTimeout(() => {
        cacheIncomingMessage({
          key: { id: lidPdoId, remoteJid: lidChat, fromMe: false },
          message: voQuoted,
        });
      }, 120);
      return 'direct_pdo_ok';
    };
    const beforeLidPdo = sentMessages.length;
    await handleCommand('.vv', {
      sock,
      senderName: 'Ali Hx',
      remoteJid: lidChat,
      senderJid: lidChat,
      rawMessage: {
        key: { id: 'vv_lid_pdo_1', remoteJid: lidChat, fromMe: true },
        message: {
          extendedTextMessage: {
            text: '.vv',
            contextInfo: {
              stanzaId: lidPdoId,
              quotedMessage: { viewOnceMessageV2: { message: { imageMessage: { viewOnce: true, mimetype: 'image/jpeg' } } } },
            },
          },
        },
      },
    });
    assert.ok(
      pdoBatchKeys.some((r) => r?.messageKey?.remoteJid === pnChat && r?.messageKey?.fromMe === true) &&
        pdoBatchKeys.some((r) => r?.messageKey?.remoteJid === lidChat && r?.messageKey?.fromMe === false),
      'Expected direct PDO batch to include both @lid and resolved @s.whatsapp.net keys across fromMe true/false'
    );
    assert.ok(
      sentMessages.slice(beforeLidPdo).some((m) => m.jid === lidChat && Buffer.isBuffer(m.content?.image)),
      'Expected .vv to reveal view-once image in @lid chat via direct multi-key PDO'
    );

    // 14) sock.updateMediaMessage (mediaretry) recovers url/directPath when mediaNode only has mediaKey
    const retryId = `vo_mediaretry_${Date.now()}`;
    sock.sendPeerDataOperationMessage = undefined;
    sock.requestPlaceholderResend = undefined;
    sock.updateMediaMessage = async (msgObj: any) => {
      return {
        ...msgObj,
        message: voQuoted,
      };
    };
    const beforeRetry = sentMessages.length;
    await handleCommand('.vv', {
      sock,
      senderName: 'Ali Hx',
      remoteJid: lidChat,
      senderJid: lidChat,
      rawMessage: {
        key: { id: 'vv_retry_1', remoteJid: lidChat, fromMe: true },
        message: {
          extendedTextMessage: {
            text: '.vv',
            contextInfo: {
              stanzaId: retryId,
              quotedMessage: {
                viewOnceMessageV2: {
                  message: {
                    imageMessage: {
                      viewOnce: true,
                      mimetype: 'image/jpeg',
                      mediaKey: Buffer.alloc(32, 7),
                    },
                  },
                },
              },
            },
          },
        },
      },
    });
    assert.ok(
      sentMessages.slice(beforeRetry).some((m) => m.jid === lidChat && Buffer.isBuffer(m.content?.image)),
      'Expected .vv to recover missing url/directPath via sock.updateMediaMessage when mediaKey is present'
    );

    // 15) Fallback to jpegThumbnail (upscaled via sharp) when WhatsApp withholds url/directPath on a Web session
    const thumbId = `vo_thumb_${Date.now()}`;
    sock.updateMediaMessage = undefined;
    const sharpMod = (await import('sharp')).default;
    const tinyJpeg = await sharpMod({
      create: { width: 16, height: 16, channels: 3, background: { r: 220, g: 50, b: 80 } },
    })
      .jpeg()
      .toBuffer();
    const beforeThumb = sentMessages.length;
    await handleCommand('.vv', {
      sock,
      senderName: 'Ali Hx',
      remoteJid: lidChat,
      senderJid: lidChat,
      rawMessage: {
        key: { id: 'vv_thumb_1', remoteJid: lidChat, fromMe: true },
        message: {
          extendedTextMessage: {
            text: '.vv',
            contextInfo: {
              stanzaId: thumbId,
              quotedMessage: {
                viewOnceMessageV2: {
                  message: {
                    imageMessage: {
                      viewOnce: true,
                      mimetype: 'image/jpeg',
                      caption: 'Thumb Revealed',
                      jpegThumbnail: tinyJpeg,
                    },
                  },
                },
              },
            },
          },
        },
      },
    });
    const thumbOut = sentMessages.slice(beforeThumb).find((m) => m.jid === lidChat && Buffer.isBuffer(m.content?.image));
    assert.ok(thumbOut, 'Expected .vv to reveal view-once image from jpegThumbnail when url/directPath are withheld');
    assert.equal(thumbOut?.content?.caption, 'Thumb Revealed');

    // 15b) shouldSyncBotHistoryMessage allows INITIAL_BOOTSTRAP (clean login + LID mappings), ON_DEMAND & NON_BLOCKING_DATA while blocking heavy RECENT/FULL blobs
    const {
      shouldSyncBotHistoryMessage,
      rewriteViewOnceUnavailableStanza,
      shouldSkipAutoReadForMessage,
      refreshViewOnceMediaSafely,
    } = await import('../server/whatsapp.ts');
    assert.equal(shouldSyncBotHistoryMessage({ syncType: baileys.proto.HistorySync.HistorySyncType.INITIAL_BOOTSTRAP }), true);
    assert.equal(shouldSyncBotHistoryMessage({ syncType: baileys.proto.HistorySync.HistorySyncType.ON_DEMAND }), true);
    assert.equal(shouldSyncBotHistoryMessage({ syncType: baileys.proto.HistorySync.HistorySyncType.NON_BLOCKING_DATA }), true);
    assert.equal(shouldSyncBotHistoryMessage({ syncType: baileys.proto.HistorySync.HistorySyncType.RECENT }), false);
    assert.equal(shouldSyncBotHistoryMessage({ syncType: baileys.proto.HistorySync.HistorySyncType.FULL }), false);

    // 15c) rewriteViewOnceUnavailableStanza rewrites view_once_unavailable_fanout -> 'view_once' (preserving decodeMessageNode key.isViewOnce), strips :device@, and resolves fromMe
    const fanoutNode = {
      tag: 'message',
      attrs: {
        id: 'vo_fanout_99',
        from: '923001112222:14@s.whatsapp.net',
        sender_lid: '888877776666:3@lid',
      },
      content: [{ tag: 'unavailable', attrs: { type: 'view_once_unavailable_fanout' } }],
    };
    const rw = rewriteViewOnceUnavailableStanza(fanoutNode, {
      id: '923000000001:4@s.whatsapp.net',
      lid: '111111111111:4@lid',
    });
    assert.equal(rw.matched, true);
    assert.equal(fanoutNode.content[0].attrs.type, 'view_once');
    assert.equal(rw.fromMe, false);
    assert.ok(rw.candidateChats.includes('923001112222@s.whatsapp.net'));
    assert.ok(rw.candidateChats.includes('888877776666@lid'));

    // 15d) Auto-Read must skip View-Once messages so they are never marked opened before .vv runs
    assert.equal(shouldSkipAutoReadForMessage({ key: { id: 'vo_ar_1', isViewOnce: true }, message: { conversation: '' } }), true);
    assert.equal(shouldSkipAutoReadForMessage({ key: { id: 'vo_ar_2' }, message: voQuoted }), true);
    assert.equal(shouldSkipAutoReadForMessage({ key: { id: 'norm_ar_3' }, message: { conversation: 'hello' } }), false);

    // 15e) baileysBridge exports downloadMediaMessage and ptvMessage mediaretry maps safely to videoMessage
    const { createRequire: createReqVo } = await import('module');
    const reqVo = createReqVo(import.meta.url);
    const baileysBridgeMod = reqVo('../bot-runtime/lib/baileysBridge.cjs');
    assert.equal(typeof baileysBridgeMod.downloadMediaMessage, 'function');

    let ptvRetrySawVideoKey = false;
    const ptvRefreshed = await refreshViewOnceMediaSafely(
      {
        updateMediaMessage: async (mObj: any) => {
          if (mObj?.message?.viewOnceMessageV2?.message?.videoMessage) {
            ptvRetrySawVideoKey = true;
            return {
              ...mObj,
              message: {
                viewOnceMessageV2: {
                  message: {
                    videoMessage: {
                      ...mObj.message.viewOnceMessageV2.message.videoMessage,
                      url: mediaUrl,
                      directPath: '/mms/video/recovered',
                    },
                  },
                },
              },
            };
          }
          throw new Error('assertMediaContent failed on ptvMessage');
        },
      },
      {
        key: { id: 'vo_ptv_1', remoteJid: lidChat, fromMe: false },
        message: {
          viewOnceMessageV2: {
            message: {
              ptvMessage: {
                viewOnce: true,
                mimetype: 'video/mp4',
                mediaKey: enc.mediaKey,
              },
            },
          },
        },
      }
    );
    assert.equal(ptvRetrySawVideoKey, true, 'Expected ptvMessage mediaretry to map temporarily to videoMessage');
    assert.equal(ptvRefreshed?.viewOnceMessageV2?.message?.ptvMessage?.url, mediaUrl);

    // 15f) .vv anchors fetchMessageHistory on the .vv trigger message itself so ON_DEMAND sync returns the View-Once
    const histVoId = `vo_hist_${Date.now()}`;
    const histCalls: any[] = [];
    sock.sendPeerDataOperationMessage = undefined;
    sock.requestPlaceholderResend = undefined;
    sock.fetchMessageHistory = async (count: number, oldestKey: any, tsMs: number) => {
      histCalls.push({ count, oldestKey, tsMs });
      if (oldestKey?.id === 'vv_hist_trigger_1') {
        setTimeout(() => {
          cacheIncomingMessage({
            key: { id: histVoId, remoteJid: pnChat, fromMe: false },
            message: voQuoted,
          });
        }, 100);
      }
      return 'hist_req_1';
    };
    const beforeOnDemandHist = sentMessages.length;
    await handleCommand('.vv', {
      sock,
      senderName: 'Ali Hx',
      remoteJid: lidChat,
      senderJid: lidChat,
      rawMessage: {
        key: { id: 'vv_hist_trigger_1', remoteJid: lidChat, fromMe: true },
        messageTimestamp: Math.floor(Date.now() / 1000),
        message: {
          extendedTextMessage: {
            text: '.vv',
            contextInfo: {
              stanzaId: histVoId,
              quotedMessage: { viewOnceMessageV2: { message: {} } },
            },
          },
        },
      },
    });
    assert.ok(
      histCalls.some((c) => c.oldestKey?.id === 'vv_hist_trigger_1' && c.count >= 10),
      'Expected .vv to anchor fetchMessageHistory on the .vv trigger message ID so ON_DEMAND sync includes the View-Once'
    );
    assert.ok(
      sentMessages.slice(beforeOnDemandHist).some((m) => m.jid === lidChat && Buffer.isBuffer(m.content?.image)),
      'Expected .vv to reveal View-Once recovered via ON_DEMAND fetchMessageHistory'
    );
    sock.fetchMessageHistory = undefined;

    // 16) requestVerifiedPairingCode generates random 8-char Crockford codes, sends canonical companion_platform_id '1', and surfaces 429 rate-overlimit cleanly
    const { requestVerifiedPairingCode } = await import('../server/whatsapp.ts');
    let sentPairingIq: any = null;
    let emittedCreds: any = null;
    const fakePairSock: any = {
      authState: {
        creds: {
          pairingEphemeralKeyPair: { public: Buffer.alloc(32, 3) },
          noiseKey: { public: Buffer.alloc(32, 5) },
        },
      },
      ev: {
        emit: (_evt: string, payload: any) => {
          emittedCreds = payload;
        },
      },
      generateMessageTag: () => 'tag_test_1',
      query: async (iq: any) => {
        sentPairingIq = iq;
        return { tag: 'iq', attrs: { type: 'result' } };
      },
    };
    const randomCode = await requestVerifiedPairingCode(fakePairSock, '923402748529', undefined, 'android');
    assert.match(randomCode, /^[1-9A-HJ-NP-TV-Z]{8}$/, 'Expected random 8-char Crockford pairing code');
    assert.equal(emittedCreds?.pairingCode, randomCode);
    assert.equal(emittedCreds?.me?.id, '923402748529@s.whatsapp.net');
    const regContent = sentPairingIq?.content?.[0]?.content || [];
    const platformIdNode = regContent.find((n: any) => n.tag === 'companion_platform_id');
    const platformDisplayNode = regContent.find((n: any) => n.tag === 'companion_platform_display');
    const wrappedPubNode = regContent.find((n: any) => n.tag === 'link_code_pairing_wrapped_companion_ephemeral_pub');
    assert.equal(platformIdNode?.content, '1', 'Expected companion_platform_id to be canonical 1 for Messenger & Business');
    assert.equal(platformDisplayNode?.content, 'Chrome (Ubuntu)');
    assert.equal(wrappedPubNode?.content?.length, 32 + 16 + 32, 'Expected salt(32)+iv(16)+cipheredPub(32) wrapped key');

    await requestVerifiedPairingCode(fakePairSock, '923402748529', undefined, 'smb_android');
    const bizRegContent = sentPairingIq?.content?.[0]?.content || [];
    const bizDisplayNode = bizRegContent.find((n: any) => n.tag === 'companion_platform_display');
    assert.equal(bizDisplayNode?.content, 'Chrome (Ubuntu)');

    // Verify 429 rate-overlimit is caught immediately instead of returning a dead code
    const rateLimitedSock: any = {
      ...fakePairSock,
      query: async () => {
        const e: any = new Error('rate-overlimit');
        e.data = 429;
        throw e;
      },
    };
    await assert.rejects(
      () => requestVerifiedPairingCode(rateLimitedSock, '923402748529'),
      /rate-limited/i,
      'Expected 429 rate-overlimit IQ error to surface clear retry message'
    );

    // 17) Pairing Code 1:1 @lid DM with participant present: non-participant PN key must NOT be pushed past slice cap during mediaretry
    const retryLidDmId = `vo_lid_dm_part_${Date.now()}`;
    const triedMediaRetryKeys: any[] = [];
    sock.sendPeerDataOperationMessage = undefined;
    sock.requestPlaceholderResend = undefined;
    sock.updateMediaMessage = async (msgObj: any) => {
      triedMediaRetryKeys.push(msgObj?.key);
      if (msgObj?.key?.remoteJid === pnChat && !msgObj?.key?.participant) {
        return { ...msgObj, message: voQuoted };
      }
      throw new Error('not on this key');
    };
    const beforeLidRetry = sentMessages.length;
    await handleCommand('.vv', {
      sock,
      senderName: 'Ali Hx',
      remoteJid: lidChat,
      senderJid: lidChat,
      rawMessage: {
        key: { id: 'vv_lid_part_1', remoteJid: lidChat, fromMe: true },
        message: {
          extendedTextMessage: {
            text: '.vv',
            contextInfo: {
              stanzaId: retryLidDmId,
              participant: lidChat,
              quotedMessage: {
                viewOnceMessageV2: {
                  message: {
                    imageMessage: {
                      viewOnce: true,
                      mimetype: 'image/jpeg',
                      mediaKey: Buffer.alloc(32, 9),
                    },
                  },
                },
              },
            },
          },
        },
      },
    });
    assert.ok(
      triedMediaRetryKeys.some((k) => k?.remoteJid === pnChat && !k?.participant),
      'Expected non-participant @s.whatsapp.net key to remain in top priority slots for mediaretry even when contextInfo.participant is set'
    );
    assert.ok(
      sentMessages.slice(beforeLidRetry).some((m) => m.jid === lidChat && Buffer.isBuffer(m.content?.image)),
      'Expected .vv to reveal view-once image in @lid DM via prioritized @s.whatsapp.net mediaretry key'
    );

    // 18) PDO recovers message containing only mediaKey (no url/directPath) -> viewOnceHelper upgrades it via updateMediaMessage
    const pdoKeyOnlyId = `vo_pdo_key_only_${Date.now()}`;
    sock.sendPeerDataOperationMessage = async () => {
      setTimeout(() => {
        cacheIncomingMessage({
          key: { id: pdoKeyOnlyId, remoteJid: lidChat, fromMe: false },
          message: {
            viewOnceMessageV2: {
              message: {
                imageMessage: {
                  viewOnce: true,
                  mimetype: 'image/jpeg',
                  mediaKey: Buffer.alloc(32, 11),
                },
              },
            },
          },
        });
      }, 90);
      return 'pdo_key_only_ok';
    };
    const beforePdoKeyOnly = sentMessages.length;
    await handleCommand('.vv', {
      sock,
      senderName: 'Ali Hx',
      remoteJid: lidChat,
      senderJid: lidChat,
      rawMessage: {
        key: { id: 'vv_pdo_key_only_1', remoteJid: lidChat, fromMe: true },
        message: {
          extendedTextMessage: {
            text: '.vv',
            contextInfo: {
              stanzaId: pdoKeyOnlyId,
              quotedMessage: { viewOnceMessageV2: { message: {} } },
            },
          },
        },
      },
    });
    assert.ok(
      sentMessages.slice(beforePdoKeyOnly).some((m) => m.jid === lidChat && Buffer.isBuffer(m.content?.image)),
      'Expected .vv to chain PDO mediaKey recovery -> updateMediaMessage CDN refresh when PDO omits url/directPath'
    );

    // 19) Group View-Once PDO resolves participant @lid -> @s.whatsapp.net when group sender uses LID
    const grpPartLid = '777888999000@lid';
    const grpPartPn = '923009998887@s.whatsapp.net';
    const grpVoId = `vo_grp_lid_${Date.now()}`;
    let grpPdoKeys: any[] = [];
    sock.signalRepository = {
      lidMapping: {
        getPNForLID: async (lid: string) => (lid === grpPartLid ? grpPartPn : lid === lidChat ? pnChat : null),
      },
    };
    sock.updateMediaMessage = undefined;
    sock.sendPeerDataOperationMessage = async (req: any) => {
      grpPdoKeys = req?.placeholderMessageResendRequest || [];
      setTimeout(() => {
        cacheIncomingMessage({
          key: { id: grpVoId, remoteJid: groupJid, participant: grpPartPn, fromMe: false },
          message: voQuoted,
        });
      }, 100);
      return 'grp_pdo_ok';
    };
    const beforeGrpPdo = sentMessages.length;
    await handleCommand('.vv', {
      sock,
      senderName: 'Group User',
      remoteJid: groupJid,
      senderJid: grpPartPn,
      rawMessage: {
        key: { id: 'vv_grp_lid_1', remoteJid: groupJid, participant: grpPartPn, fromMe: false },
        message: {
          extendedTextMessage: {
            text: '.vv',
            contextInfo: {
              stanzaId: grpVoId,
              participant: grpPartLid,
              quotedMessage: { viewOnceMessageV2: { message: {} } },
            },
          },
        },
      },
    });
    assert.ok(
      grpPdoKeys.some((r) => r?.messageKey?.remoteJid === groupJid && r?.messageKey?.participant === grpPartPn),
      'Expected group PDO batch keys to include resolved PN participant JID alongside LID participant'
    );
    assert.ok(
      sentMessages.slice(beforeGrpPdo).some((m) => m.jid === groupJid && Buffer.isBuffer(m.content?.image)),
      'Expected group .vv to reveal view-once via resolved participant PN PDO'
    );

    // 20) Unquoted .vv MUST NOT auto-trigger PDO even if a recent unavailable placeholder exists in that chat
    const { markKnownViewOnceMessage } = await import('./messageCache.ts');
    const unquotedPlaceholderId = `vo_unquoted_ph_${Date.now()}`;
    const unquotedLidChat = '444555666777@lid';
    const unquotedPnChat = '923112223334@s.whatsapp.net';
    markKnownViewOnceMessage(unquotedPlaceholderId, unquotedLidChat, {
      remoteJidAlt: unquotedPnChat,
      fromMe: false,
    });
    let unquotedPdoCalled = false;
    sock.sendPeerDataOperationMessage = async () => {
      unquotedPdoCalled = true;
      return 'should_not_be_called';
    };
    const beforeUnquotedPh = sentMessages.length;
    await handleCommand('.vv', {
      sock,
      senderName: 'Contact',
      remoteJid: unquotedPnChat,
      senderJid: unquotedPnChat,
      rawMessage: {
        key: { id: 'vv_unquoted_ph_cmd', remoteJid: unquotedPnChat, remoteJidAlt: unquotedLidChat, fromMe: false },
        message: { conversation: '.vv' },
      },
    });
    assert.equal(unquotedPdoCalled, false, 'Expected unquoted .vv NOT to auto-search or invoke PDO');
    assert.ok(
      sentMessages.slice(beforeUnquotedPh).some((m) => /reply to a photo, video, voice note, or View-Once media/i.test(String(m.content?.text || ''))),
      'Expected unquoted .vv to tell user to reply to photo/media'
    );

    // 21) fetchMessageHistory queries distinct @lid & @s.whatsapp.net JIDs and quoted ctx enriches cached key metadata
    const histLidChat = '111222333444@lid';
    const histPnChat = '923221110009@s.whatsapp.net';
    const histId = `vo_hist_multi_jid_${Date.now()}`;
    cacheIncomingMessage({
      key: {
        id: histId,
        remoteJid: histLidChat,
        remoteJidAlt: histPnChat,
        fromMe: true,
      },
      message: {
        viewOnceMessageV2: {
          message: {
            imageMessage: { viewOnce: true, mimetype: 'image/jpeg' },
          },
        },
      },
    });
    const histCalledKeys: any[] = [];
    sock.sendPeerDataOperationMessage = undefined;
    sock.requestPlaceholderResend = undefined;
    sock.signalRepository = {
      lidMapping: {
        getPNForLID: async (lid: string) => (lid === histLidChat ? histPnChat : null),
      },
    };
    sock.fetchMessageHistory = async (_count: number, key: any) => {
      histCalledKeys.push(key);
      if (key?.remoteJid === histPnChat) {
        setTimeout(() => {
          cacheIncomingMessage({
            key: { id: histId, remoteJid: histPnChat, fromMe: true },
            message: voQuoted,
          });
        }, 120);
      }
      return 'hist_ok';
    };
    const beforeHist = sentMessages.length;
    await handleCommand('.vv', {
      sock,
      senderName: 'Owner',
      remoteJid: histLidChat,
      senderJid: histLidChat,
      rawMessage: {
        key: { id: 'vv_hist_cmd_1', remoteJid: histLidChat, fromMe: true },
        message: {
          extendedTextMessage: {
            text: '.vv',
            contextInfo: {
              stanzaId: histId,
              quotedMessage: {
                viewOnceMessageV2: { message: { imageMessage: { viewOnce: true, mimetype: 'image/jpeg' } } },
              },
            },
          },
        },
      },
    });
    const queriedJids = new Set(histCalledKeys.map((k) => k?.remoteJid).filter(Boolean));
    assert.ok(
      queriedJids.has(histLidChat) && queriedJids.has(histPnChat),
      `Expected fetchMessageHistory to query both distinct @lid and @s.whatsapp.net JIDs, got: ${Array.from(queriedJids).join(', ')}`
    );
    assert.ok(
      histCalledKeys.every((k) => k?.fromMe === true),
      'Expected quoted ctx to inherit cached fromMe:true metadata for history lookup'
    );
    assert.ok(
      sentMessages.slice(beforeHist).some((m) => m.jid === histLidChat && Buffer.isBuffer(m.content?.image)),
      'Expected .vv to reveal view-once image recovered via multi-JID fetchMessageHistory'
    );
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('group commands (.tagall, .kick, .antilink) and group participant hooks (.welcome) work end-to-end', async () => {
  const { sock, sentMessages, participantActions } = createMockSock('923000000001');
  const groupJid = '120363000000000099@g.us';

  // 1. .tagall
  await handleCommand('.tagall Hello Team', {
    sock,
    senderName: 'Admin',
    remoteJid: groupJid,
    senderJid: '923001111111@s.whatsapp.net',
    rawMessage: {
      key: { id: 'ta_1', remoteJid: groupJid, participant: '923001111111@s.whatsapp.net', fromMe: false },
      message: { conversation: '.tagall Hello Team' },
    },
  });
  const tagMsg = sentMessages.find((m) => String(m.content?.text || '').includes('Hello Team') && Array.isArray(m.content?.mentions));
  assert.ok(tagMsg, 'Expected .tagall to mention all participants');

  // 2. .kick in ephemeral group
  await handleCommand('.kick', {
    sock,
    senderName: 'Admin',
    remoteJid: groupJid,
    senderJid: '923001111111@s.whatsapp.net',
    rawMessage: {
      key: { id: 'kk_1', remoteJid: groupJid, participant: '923001111111@s.whatsapp.net', fromMe: false },
      message: {
        ephemeralMessage: {
          message: {
            extendedTextMessage: {
              text: '.kick',
              contextInfo: {
                stanzaId: 'bad_msg',
                participant: '333333333333@lid',
                quotedMessage: { conversation: 'spam' },
              },
            },
          },
        },
      },
    },
  });
  assert.ok(participantActions.some((a) => a.action === 'remove' && a.participants.includes('333333333333@lid')));

  // 3. .antilink on + passive link enforcement
  await handleCommand('.antilink on', {
    sock,
    senderName: 'Admin',
    remoteJid: groupJid,
    senderJid: '923001111111@s.whatsapp.net',
    rawMessage: {
      key: { id: 'al_1', remoteJid: groupJid, participant: '923001111111@s.whatsapp.net', fromMe: false },
      message: { conversation: '.antilink on' },
    },
  });

  const beforeLink = sentMessages.length;
  const handled = await runPassiveFolderHooks({
    sock,
    msg: {
      key: { id: 'spam_link_1', remoteJid: groupJid, participant: '333333333333@lid', fromMe: false },
      message: { conversation: 'Join https://chat.whatsapp.com/ABC123' },
    },
    remoteJid: groupJid,
    senderJid: '333333333333@lid',
    senderName: 'Member',
    prefix: '.',
    botName: 'ALI-MD',
    ownerName: 'MR ALI',
    rawText: 'Join https://chat.whatsapp.com/ABC123',
  });
  assert.equal(handled, true);
  assert.ok(sentMessages.slice(beforeLink).some((m) => m.content?.delete?.id === 'spam_link_1'));

  // 4. .welcome on + group-participants.update add
  await handleCommand('.welcome on', {
    sock,
    senderName: 'Admin',
    remoteJid: groupJid,
    senderJid: '923001111111@s.whatsapp.net',
    rawMessage: {
      key: { id: 'wl_1', remoteJid: groupJid, participant: '923001111111@s.whatsapp.net', fromMe: false },
      message: { conversation: '.welcome on' },
    },
  });
  const beforeJoin = sentMessages.length;
  await runGroupParticipantsHooks({
    sock,
    update: { id: groupJid, participants: ['333333333333@lid'], action: 'add' },
  });
  assert.ok(sentMessages.slice(beforeJoin).some((m) => String(m.content?.caption || m.content?.text || '').includes('@923002222222')));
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

test('group moderation (.antisticker, .antibadword) deletes violating captionless/text messages cleanly', async () => {
  const { sock, sentMessages } = createMockSock('923000000001');
  const groupJid = '120363000000000123@g.us';

  await handleCommand('.antisticker on', {
    sock,
    senderName: 'Admin',
    remoteJid: groupJid,
    senderJid: '923001111111@s.whatsapp.net',
    rawMessage: {
      key: { id: 'as_on', remoteJid: groupJid, participant: '923001111111@s.whatsapp.net', fromMe: false },
      message: { conversation: '.antisticker on' },
    },
  });

  const beforeSticker = sentMessages.length;
  const stickerHandled = await runPassiveFolderHooks({
    sock,
    msg: {
      key: { id: 'stk_bad_1', remoteJid: groupJid, participant: '333333333333@lid', fromMe: false },
      message: { stickerMessage: { mimetype: 'image/webp' } },
    },
    remoteJid: groupJid,
    senderJid: '333333333333@lid',
    senderName: 'Member',
    prefix: '.',
    botName: 'ALI-MD',
    ownerName: 'MR ALI',
    rawText: '',
  });
  assert.equal(stickerHandled, true);
  assert.ok(sentMessages.slice(beforeSticker).some((m) => m.content?.delete?.id === 'stk_bad_1'));

  await handleCommand('.antibadword on', {
    sock,
    senderName: 'Admin',
    remoteJid: groupJid,
    senderJid: '923001111111@s.whatsapp.net',
    rawMessage: {
      key: { id: 'ab_on', remoteJid: groupJid, participant: '923001111111@s.whatsapp.net', fromMe: false },
      message: { conversation: '.antibadword on' },
    },
  });

  const beforeBad = sentMessages.length;
  const badHandled = await runPassiveFolderHooks({
    sock,
    msg: {
      key: { id: 'bad_txt_1', remoteJid: groupJid, participant: '333333333333@lid', fromMe: false },
      message: { conversation: 'shut up idiot bastard' },
    },
    remoteJid: groupJid,
    senderJid: '333333333333@lid',
    senderName: 'Member',
    prefix: '.',
    botName: 'ALI-MD',
    ownerName: 'MR ALI',
    rawText: 'shut up idiot bastard',
  });
  assert.equal(badHandled, true);
  assert.ok(sentMessages.slice(beforeBad).some((m) => m.content?.delete?.id === 'bad_txt_1'));
});

test('ytFallbackAxios normalizes YouTube URLs and routes dead third-party APIs cleanly', async () => {
  const { createRequire } = await import('module');
  const req = createRequire(import.meta.url);
  const ytProxy = req('../bot-runtime/utils/ytFallbackAxios.cjs');
  const axios = req('axios');

  assert.equal(ytProxy.extractYouTubeId('https://youtu.be/5Eqb_-j3FDA?si=abc'), '5Eqb_-j3FDA');
  assert.equal(ytProxy.normalizeYouTubeUrl('https://youtu.be/5Eqb_-j3FDA'), 'https://www.youtube.com/watch?v=5Eqb_-j3FDA');

  const origGet = axios.get;
  const requestedUrls: string[] = [];
  axios.get = async (url: string, cfg?: any) => {
    requestedUrls.push(`${url}?${new URLSearchParams(cfg?.params || {}).toString()}`);
    if (url === ytProxy.TIOO_YT_ENDPOINT) {
      return {
        data: {
          status: true,
          title: 'Pasoori',
          author: 'Ali Sethi',
          thumbnail: 'https://i.ytimg.com/vi/5Eqb_-j3FDA/hqdefault.jpg',
          mp3: 'https://cdn.example/pasoori.mp3',
          mp4: 'https://cdn.example/pasoori.mp4',
        },
      };
    }
    throw new Error(`Unexpected URL: ${url}`);
  };

  try {
    const pluginAxios = ytProxy.createPluginAxios();
    const resDavid = await pluginAxios.get('https://apis.davidcyriltech.my.id/download/ytmp3?url=https://youtu.be/5Eqb_-j3FDA');
    assert.equal(resDavid.data.status, true);
    assert.equal(resDavid.data.result.download_url, 'https://cdn.example/pasoori.mp3');

    const resArslanVid = await pluginAxios.get('https://arslan-apis-v2.vercel.app/download/ytmp4', {
      params: { url: 'https://youtu.be/5Eqb_-j3FDA' },
    });
    assert.equal(resArslanVid.data.result.download.url, 'https://cdn.example/pasoori.mp4');

    const resElite = await pluginAxios.get('https://eliteprotech-apis.zone.id/ytdown', {
      params: { url: 'https://youtu.be/5Eqb_-j3FDA', format: 'mp3' },
    });
    assert.equal(resElite.data.success, true);
    assert.equal(resElite.data.downloadURL, 'https://cdn.example/pasoori.mp3');

    assert.ok(
      requestedUrls.every((u) => u.startsWith(ytProxy.TIOO_YT_ENDPOINT) && u.includes('watch%3Fv%3D5Eqb_-j3FDA')),
      `Expected normalized watch URL routed to tioo, got: ${JSON.stringify(requestedUrls)}`
    );

    // End-to-end execution of .yt with a direct URL via handleCommand
    const { sock, sentMessages } = createMockSock('923000000001');
    await handleCommand('.yt https://youtu.be/5Eqb_-j3FDA', {
      sock,
      senderName: 'Ali',
      remoteJid: '923002222222@s.whatsapp.net',
      senderJid: '923002222222@s.whatsapp.net',
      rawMessage: {
        key: { id: 'yt_1', remoteJid: '923002222222@s.whatsapp.net', fromMe: false },
        message: { conversation: '.yt https://youtu.be/5Eqb_-j3FDA' },
      },
    });
    assert.ok(
      sentMessages.some((m) => m.content?.video?.url === 'https://cdn.example/pasoori.mp4'),
      'Expected .yt to send video stream URL returned by fallback'
    );
    const ytMediaMsg = sentMessages.find((m) => m.content?.video?.url === 'https://cdn.example/pasoori.mp4');
    assert.ok(ytMediaMsg, 'Expected .yt video payload to be sent');
    assert.equal(
      ytMediaMsg?.content?.contextInfo?.forwardedNewsletterMessageInfo,
      undefined,
      'Downloaded video payload must not attach raw forwardedNewsletterMessageInfo header'
    );
  } finally {
    axios.get = origGet;
  }
});

test('brandingSanitizer scrubs all foreign bot names/links and enforces user official channel forwarding', () => {
  const brand = buildBrandConfig({
    bot_name: 'ALI-MD BOT',
    owner_name: 'MR ALI MD',
    menu_forward_channel_jid: '120363403978278535@newsletter',
    menu_forward_channel_name: 'ALI-MD Official',
    menu_forward_channel_link: 'https://whatsapp.com/channel/120363403978278535@newsletter',
    menu_forward_channel_enabled: 'true',
  });

  const dirty =
    '🌸 𝗣𝗼𝘄𝗲𝗿𝗲𝗱 𝗯𝘆 𝗠𝗜𝗦𝗛𝗨 𝗤𝗨𝗘𝗘𝗡 💖 | Saved by Queen | TechX MD | KHAN-MD | Knight Bot | ' +
    'https://whatsapp.com/channel/0029Va90zAnIHphOuO8Msp3A | 120363161513685998@newsletter';
  const clean = sanitizeBrandText(dirty, brand);

  assert.equal(/mishu|queen|techx|khan-md|knight bot|0029Va90zAnIHphOuO8Msp3A|120363161513685998/i.test(clean), false, `Found leaked brand in: ${clean}`);
  assert.ok(clean.includes('ALI-MD BOT'));
  assert.ok(clean.includes('https://whatsapp.com/channel/120363403978278535@newsletter'));
  assert.ok(clean.includes('120363403978278535@newsletter'));

  const payload = sanitizeOutgoingPayload(
    {
      text: 'Hello from 🌸 Bot 🌸',
      contextInfo: {
        forwardedNewsletterMessageInfo: {
          newsletterJid: '120363161513685998@newsletter',
          newsletterName: 'KnightBot MD',
        },
      },
    },
    brand
  );
  assert.ok(payload.text.includes('ALI-MD BOT'));
  assert.equal(payload.contextInfo.isForwarded, true);
  assert.equal(payload.contextInfo.forwardedNewsletterMessageInfo.newsletterJid, '120363403978278535@newsletter');
  assert.equal(payload.contextInfo.forwardedNewsletterMessageInfo.newsletterName, 'ALI-MD Official');

  // Protocol control frames must not be mutated
  const reactPayload = { react: { text: '✅', key: { id: 'k1' } } };
  assert.deepEqual(sanitizeOutgoingPayload(reactPayload, brand), reactPayload);
});

test('ytFallbackAxios routes dead AI, Lyrics, TikTok, ImageGen, IMDB, Quotes, Prayer, and Weather hosts to live endpoints', async () => {
  const { createRequire } = await import('module');
  const req = createRequire(import.meta.url);
  const ytProxy = req('../bot-runtime/utils/ytFallbackAxios.cjs');
  const axios = req('axios');

  const origGet = axios.get;
  const origPost = axios.post;

  axios.post = async (url: string) => {
    if (url.includes('text.pollinations.ai/openai')) {
      return { data: { choices: [{ message: { content: 'Live AI Answer 42' } }] } };
    }
    throw new Error(`Unexpected POST URL: ${url}`);
  };

  axios.get = async (url: string) => {
    if (url.includes('lrclib.net/api/search')) {
      return { data: [{ trackName: 'Pasoori', artistName: 'Ali Sethi', plainLyrics: 'Agg lavan majboori nu' }] };
    }
    if (url.includes('tikwm.com/api')) {
      return { data: { data: { play: 'https://cdn.tikwm/video.mp4', title: 'Cool TT', author: { nickname: 'Creator' } } } };
    }
    if (url.includes('image.pollinations.ai/prompt')) {
      return { data: Buffer.from('FAKEPNGDATA'), headers: { 'content-type': 'image/png' } };
    }
    if (url.includes('api.popcat.xyz/imdb')) {
      return { data: { title: 'Inception', year: '2010', rating: '8.8' } };
    }
    if (url.includes('zenquotes.io/api/random')) {
      return { data: [{ q: 'Stay hungry, stay foolish.', a: 'Steve Jobs' }] };
    }
    if (url.includes('api.aladhan.com/v1/timingsByCity')) {
      return { data: { data: { timings: { Fajr: '04:30', Dhuhr: '12:15', Asr: '16:45', Maghrib: '18:55', Isha: '20:15' } } } };
    }
    if (url.includes('wttr.in/Lahore')) {
      return {
        data: {
          current_condition: [{ temp_C: '31', FeelsLikeC: '33', humidity: '45', windspeedKmph: '12', weatherDesc: [{ value: 'Sunny' }] }],
          nearest_area: [{ areaName: [{ value: 'Lahore' }], country: [{ value: 'Pakistan' }] }],
        },
      };
    }
    throw new Error(`Unexpected GET URL: ${url}`);
  };

  try {
    const pluginAxios = ytProxy.createPluginAxios();

    const aiRes = await pluginAxios.get('https://api.princetechn.com/api/ai/claude?q=hello');
    assert.equal(aiRes.data.result, 'Live AI Answer 42');
    assert.equal(aiRes.data.message, 'Live AI Answer 42');

    const lyricsRes = await pluginAxios.get('https://discardapi.dpdns.org/api/lyrics?q=pasoori');
    assert.ok(String(lyricsRes.data.lyrics || '').includes('Agg lavan'));

    const ttRes = await pluginAxios.get('https://api.nexoracle.com/downloader/tiktok?url=https://vt.tiktok.com/abc');
    assert.equal(ttRes.data.result.video, 'https://cdn.tikwm/video.mp4');

    const imgRes = await pluginAxios.get('https://text2img.hideme.eu.org/api?prompt=cyberpunk+cat', { responseType: 'arraybuffer' });
    assert.ok(Buffer.isBuffer(imgRes.data));

    const imdbRes = await pluginAxios.get('https://apis.davidcyriltech.my.id/imdb?query=Inception');
    assert.equal(imdbRes.data.movie.title, 'Inception');

    const quoteRes = await pluginAxios.get('https://apis.davidcyriltech.my.id/random/quotes');
    assert.ok(String(quoteRes.data.quote || '').includes('Stay hungry'));

    const namazRes = await pluginAxios.get('https://api.nexoracle.com/islamic/prayer-times?city=Lahore');
    assert.equal(namazRes.data.result.Fajr, '04:30');

    const weatherRes = await pluginAxios.get('https://api.openweathermap.org/data/2.5/weather?q=Lahore&appid=deadkey');
    assert.equal(weatherRes.data.name, 'Lahore');
    assert.equal(weatherRes.data.main.temp, 31);
  } finally {
    axios.get = origGet;
    axios.post = origPost;
  }
});

test('interactiveSelector parses interactiveResponseMessage, deviceSentMessage, listResponseMessage, and @lid self-chat JIDs', async () => {
  const { createRequire } = await import('module');
  const req = createRequire(import.meta.url);
  const selector = req('../bot-runtime/utils/interactiveSelector.cjs');

  // 1. Native flow interactiveResponseMessage wrapped inside deviceSentMessage + ephemeralMessage (self-chat)
  const nativeMsg = {
    ephemeralMessage: {
      message: {
        deviceSentMessage: {
          destinationJid: '923000000001@s.whatsapp.net',
          message: {
            interactiveResponseMessage: {
              body: { text: '[18+] Animal Instincts (1992)\n🎬 Select movie #19' },
              nativeFlowResponseMessage: {
                name: 'single_select',
                paramsJson: JSON.stringify({ id: 'movie_18', title: '[18+] Animal Instincts' }),
              },
            },
          },
        },
      },
    },
  };
  assert.equal(selector.parseIndexedSelection(nativeMsg, 'movie_', 25), 18);

  // 2. Fallback label parsing when paramsJson lacks id
  const labelOnlyMsg = {
    interactiveResponseMessage: {
      nativeFlowResponseMessage: {
        paramsJson: JSON.stringify({ description: '🎬 Select movie #19' }),
      },
    },
  };
  assert.equal(selector.parseIndexedSelection(labelOnlyMsg, 'movie_', 25), 18);

  // 3. Legacy listResponseMessage & plain numeric reply
  assert.equal(
    selector.parseIndexedSelection({ listResponseMessage: { singleSelectReply: { selectedRowId: 'dl_2' } } }, 'dl_', 5),
    2
  );
  assert.equal(selector.parseIndexedSelection({ conversation: '10' }, 'movie_', 25), 9);

  // 4. Must NOT treat bot commands as selections
  assert.equal(selector.parseIndexedSelection({ conversation: '.movie animal' }, 'movie_', 25), null);
  assert.equal(selector.parseIndexedSelection({ conversation: '.menu' }, 'movie_', 25), null);

  // 5. Same chat JID matching across @lid / remoteJidAlt / self-chat bot LID
  const mockSock = { user: { id: '923000000001:4@s.whatsapp.net', lid: '111111111111:4@lid' } };
  assert.equal(
    selector.isSameChatJid({ remoteJid: '111111111111@lid' }, '923000000001@s.whatsapp.net', mockSock),
    true
  );
  assert.equal(
    selector.isSameChatJid(
      { remoteJid: '333333333333@lid', remoteJidAlt: '923002222222@s.whatsapp.net' },
      '923002222222@s.whatsapp.net',
      mockSock
    ),
    true
  );
  assert.equal(
    selector.isSameChatJid({ remoteJid: '923009999999@s.whatsapp.net' }, '923002222222@s.whatsapp.net', mockSock),
    false
  );
});

test('.movie handles interactiveResponseMessage selection (including dead entry retry) and delivers MP4 document', async () => {
  const { EventEmitter } = await import('events');
  const { createRequire } = await import('module');
  const req = createRequire(import.meta.url);
  const axios = req('axios');

  const { sock, sentMessages } = createMockSock('923000000001');
  sock.ev = new EventEmitter();

  const origGet = axios.get;
  axios.get = async (url: string, cfg?: any) => {
    const u = String(url);
    if (u.includes('/search/animal.html')) {
      return {
        data: `<html><body>
          <div><a href="/c100/first-animal.html"><div><div></div><div>First Animal (2024) Hindi [HDRip]</div></div></a></div>
          <div><a href="/c199/dead-entry.html"><div><div></div><div>Dead Entry (1992)</div></div></a></div>
        </body></html>`,
      };
    }
    if (u.includes('/c199/dead-entry.html')) {
      return { data: '<html><body><h1>Mp4Moviez Home</h1></body></html>' };
    }
    if (u.includes('/c100/first-animal.html')) {
      return {
        data: `<html><body>
          <h1>First Animal (2024)</h1>
          <div class="jatt"><b>Rating:</b><div>8.2/10</div></div>
          <div class="mast"><a href="/first-animal-hd-100.html">Download</a></div>
        </body></html>`,
      };
    }
    if (u.includes('/first-animal-hd-100.html')) {
      return {
        data: `<html><body>
          <div class="mast"><a href="/dl.php?id=100&q=480">First Animal 480p.mp4</a> [350 Mb]</div>
        </body></html>`,
      };
    }
    if (u.includes('/dl.php?id=100&q=480')) {
      return {
        status: 200,
        headers: { 'content-type': 'video/mp4' },
        request: { res: { responseUrl: 'https://cdn.example/first-animal-480p.mp4' } },
        data: { destroy: () => {} },
      };
    }
    if (cfg?.responseType === 'arraybuffer') {
      throw new Error('no poster');
    }
    throw new Error(`Unexpected GET in .movie test: ${u}`);
  };

  const selfJid = '923000000001@s.whatsapp.net';
  try {
    await handleCommand('.movie animal', {
      sock,
      senderName: 'Owner',
      remoteJid: selfJid,
      senderJid: selfJid,
      rawMessage: {
        key: { id: 'mv_cmd_1', remoteJid: selfJid, fromMe: true },
        message: { conversation: '.movie animal' },
      },
    });

    assert.ok(
      sentMessages.some((m) => String(m.content?.text || '').includes('MP4MOVIEZ SEARCH')),
      'Expected .movie search list to be sent'
    );

    // 1. User selects broken entry #2 via interactiveResponseMessage -> bot notifies AND keeps listener active
    const beforeDead = sentMessages.length;
    sock.ev.emit('messages.upsert', {
      type: 'notify',
      messages: [
        {
          key: { id: 'mv_sel_dead', remoteJid: '111111111111@lid', fromMe: true },
          message: {
            deviceSentMessage: {
              message: {
                interactiveResponseMessage: {
                  nativeFlowResponseMessage: {
                    paramsJson: JSON.stringify({ id: 'movie_1', description: '🎬 Select movie #2' }),
                  },
                },
              },
            },
          },
        },
      ],
    });
    await new Promise((r) => setTimeout(r, 40));
    assert.ok(
      sentMessages.slice(beforeDead).some((m) => String(m.content?.text || '').includes('No download links found')),
      'Expected clear message when selected movie entry has no download links'
    );

    // 2. Without re-running .movie, user picks working entry #1 via interactiveResponseMessage
    const beforePick = sentMessages.length;
    sock.ev.emit('messages.upsert', {
      type: 'notify',
      messages: [
        {
          key: { id: 'mv_sel_1', remoteJid: selfJid, fromMe: true },
          message: {
            interactiveResponseMessage: {
              nativeFlowResponseMessage: {
                paramsJson: JSON.stringify({ id: 'movie_0', title: 'First Animal (2024)' }),
              },
            },
          },
        },
      ],
    });
    await new Promise((r) => setTimeout(r, 60));
    assert.ok(
      sentMessages.slice(beforePick).some((m) => String(m.content?.text || '').includes('Select Quality to Download')),
      'Expected download quality list after selecting movie via interactiveResponseMessage'
    );

    // 3. User picks quality #1 via interactiveResponseMessage -> bot sends resolved MP4 document
    const beforeDl = sentMessages.length;
    sock.ev.emit('messages.upsert', {
      type: 'notify',
      messages: [
        {
          key: { id: 'mv_dl_1', remoteJid: selfJid, fromMe: true },
          message: {
            ephemeralMessage: {
              message: {
                interactiveResponseMessage: {
                  nativeFlowResponseMessage: {
                    paramsJson: JSON.stringify({ id: 'dl_0', title: 'First Animal 480p.mp4' }),
                  },
                },
              },
            },
          },
        },
      ],
    });
    await new Promise((r) => setTimeout(r, 60));
    assert.ok(
      sentMessages.slice(beforeDl).some((m) => m.content?.document?.url === 'https://cdn.example/first-animal-480p.mp4'),
      'Expected .movie dlHandler to resolve direct MP4 URL and send document'
    );
  } finally {
    axios.get = origGet;
  }
});

test('.song and ytFallbackAxios recover cleanly via JioSaavn/Audius when YouTube downloader returns empty stream', async () => {
  const { createRequire } = await import('module');
  const req = createRequire(import.meta.url);
  const ytProxy = req('../bot-runtime/utils/ytFallbackAxios.cjs');
  const axios = req('axios');

  const origGet = axios.get;
  let tiooCalls = 0;
  const fakeMp3 = Buffer.concat([Buffer.from('ID3'), Buffer.alloc(6000, 0xaa)]);

  axios.get = async (url: string, cfg?: any) => {
    const u = String(url);
    // Tioo returns { status: true } with NO mp3 or mp4 (the exact bug user hit)
    if (u.startsWith(ytProxy.TIOO_YT_ENDPOINT)) {
      tiooCalls++;
      return { status: 200, data: { status: true } };
    }
    if (u.startsWith('https://www.youtube.com/oembed')) {
      return { status: 200, data: { title: 'Jhol | Coke Studio Pakistan | Season 15', author_name: 'Coke Studio' } };
    }
    if (u.startsWith(ytProxy.SAAVN_SEARCH_ENDPOINT)) {
      return {
        status: 200,
        data: {
          success: true,
          data: {
            results: [
              {
                name: 'Jhol',
                duration: 219,
                artists: { primary: [{ name: 'Maanu' }, { name: 'Annural Khalid' }] },
                image: [{ url: 'https://cdn.example/jhol.jpg' }],
                downloadUrl: [{ quality: '320kbps', url: 'https://cdn.example/jhol_320.mp3' }],
              },
            ],
          },
        },
      };
    }
    if (u === 'https://cdn.example/jhol_320.mp3') {
      return { status: 200, headers: { 'content-type': 'audio/mpeg' }, data: fakeMp3 };
    }
    throw new Error(`Unexpected URL in .song fallback test: ${u}`);
  };

  try {
    // 1. Direct resolveTiooYoutube tries tioo once (no double stall) then falls back to Saavn instead of throwing
    const resolved = await ytProxy.resolveTiooYoutube('https://www.youtube.com/watch?v=-2RAq5o5pwc');
    assert.equal(tiooCalls, 1);
    assert.equal(resolved.mp3, 'https://cdn.example/jhol_320.mp3');
    assert.equal(resolved.provider, 'saavn');

    // 2. End-to-end .song command via URL (even when tioo fails completely) sends verified MP3 Buffer
    const { sock, sentMessages } = createMockSock('923000000001');
    await handleCommand('.song https://www.youtube.com/watch?v=-2RAq5o5pwc', {
      sock,
      senderName: 'Ali',
      remoteJid: '923002222222@s.whatsapp.net',
      senderJid: '923002222222@s.whatsapp.net',
      rawMessage: {
        key: { id: 'song_fb_1', remoteJid: '923002222222@s.whatsapp.net', fromMe: false },
        message: { conversation: '.song https://www.youtube.com/watch?v=-2RAq5o5pwc' },
      },
    });
    assert.ok(
      sentMessages.some((m) => Buffer.isBuffer(m.content?.audio) && m.content.audio.length >= 6000),
      'Expected .song to send verified audio Buffer via fallback when YouTube stream is empty'
    );
  } finally {
    axios.get = origGet;
  }
});

test('.play and .audio transcode fragmented ftypiso5 M4A streams into standard ID3 MP3 (audio/mpeg) so recipients can play them', async () => {
  const { createRequire } = await import('module');
  const { execFileSync } = await import('child_process');
  const fs = await import('fs');
  const os = await import('os');
  const path = await import('path');
  const req = createRequire(import.meta.url);
  const ffmpegPath = req('ffmpeg-static');
  const ytProxy = req('../bot-runtime/utils/ytFallbackAxios.cjs');
  const axios = req('axios');

  // Generate a tiny real fragmented iso5 AAC M4A buffer matching ytdownloader.tech m4a:140
  const tmpFragM4a = path.join(os.tmpdir(), `frag-test-${Date.now()}.m4a`);
  execFileSync(
    ffmpegPath,
    [
      '-y',
      '-f', 'lavfi',
      '-i', 'sine=frequency=440:duration=3',
      '-c:a', 'aac',
      '-b:a', '128k',
      '-movflags', 'frag_keyframe+empty_moov+default_base_moof',
      '-f', 'mp4',
      tmpFragM4a,
    ],
    { stdio: 'ignore' }
  );
  const fragM4aBuf = fs.readFileSync(tmpFragM4a);
  fs.unlinkSync(tmpFragM4a);
  assert.ok(fragM4aBuf.length > 4096);
  assert.equal(fragM4aBuf.toString('ascii', 4, 8), 'ftyp');

  const origGet = axios.get;
  const origPost = axios.post;
  axios.post = async (url: string) => {
    if (String(url) === ytProxy.YTDOWNLOADER_RESOLVE_ENDPOINT) {
      return {
        status: 200,
        data: {
          videoId: 'testPlayVid1',
          title: 'Test Playable Track',
          channel: 'Test Artist',
          prepared: {
            views: {
              'm4a:140': { status: 'ready', saveUrl: '/api/file?token=frag_iso5_tok' },
            },
          },
        },
      };
    }
    throw new Error(`Unexpected POST in .play test: ${url}`);
  };
  axios.get = async (url: string) => {
    const u = String(url);
    if (u.startsWith('https://www.youtube.com/oembed')) {
      return { status: 200, data: { title: 'Test Playable Track', author_name: 'Test Artist' } };
    }
    if (u === 'https://ytdownloader.tech/api/file?token=frag_iso5_tok') {
      return { status: 200, headers: { 'content-type': 'audio/mp4' }, data: fragM4aBuf };
    }
    if (u.startsWith(ytProxy.TIOO_YT_ENDPOINT)) {
      throw new Error('skip tioo');
    }
    throw new Error(`Unexpected GET in .play test: ${u}`);
  };

  try {
    for (const cmdText of [
      '.play https://www.youtube.com/watch?v=testPlayVid1',
      '.audio https://www.youtube.com/watch?v=testPlayVid1',
    ]) {
      const { sock, sentMessages } = createMockSock('923000000001');
      const incoming = {
        key: { id: `play_msg_${Date.now()}`, remoteJid: '120363000000000001@g.us', participant: '923009998888@s.whatsapp.net', fromMe: false },
        message: { conversation: cmdText },
      };
      await handleCommand(cmdText, {
        sock,
        senderName: 'Bilal',
        remoteJid: incoming.key.remoteJid,
        senderJid: incoming.key.participant,
        rawMessage: incoming,
      });
      const audioMsg = sentMessages.find((m) => Buffer.isBuffer(m.content?.audio));
      assert.ok(audioMsg, `Expected ${cmdText} to send an audio buffer`);
      assert.equal(audioMsg.content.mimetype, 'audio/mpeg', `Expected ${cmdText} to send universal audio/mpeg MP3`);
      assert.equal(audioMsg.content.ptt, false);
      assert.equal(audioMsg.content.audio.toString('ascii', 0, 3), 'ID3', 'Transcoded audio buffer must be valid ID3 MP3');
      assert.equal(audioMsg.opts?.quoted?.key?.remoteJid, incoming.key.remoteJid, 'Audio should quote command message cleanly instead of status@broadcast fakevCard');
    }
  } finally {
    axios.get = origGet;
    axios.post = origPost;
    ytProxy.resetTiooCircuitBreaker();
  }
});

test('.song handles empty query, quoted reply rejections, and missing aliases without throwing FolderCommand errors', async () => {
  const { sock, sentMessages } = createMockSock('923000000001');
  const origSend = sock.sendMessage;
  let rejectNextQuoted = true;
  sock.sendMessage = async (jid: string, content: any, opts?: any) => {
    if (rejectNextQuoted && opts?.quoted && content?.text) {
      rejectNextQuoted = false;
      throw new Error('Cannot read properties of undefined (reading \'includes\')');
    }
    return origSend(jid, content, opts);
  };

  // 1. Empty .song even when first quoted send fails -> falls back to unquoted reply cleanly
  const res = await handleCommand('.song', {
    sock,
    senderName: 'Ali',
    remoteJid: '923002222222@s.whatsapp.net',
    senderJid: '923002222222@s.whatsapp.net',
    rawMessage: {
      key: { id: 'song_empty_1', remoteJid: '923002222222@s.whatsapp.net', fromMe: false },
      message: { conversation: '.song' },
    },
  });
  assert.ok(
    res === null || !String(res).includes('Error running'),
    `Expected .song empty query not to leak FolderCommand error, got: ${res}`
  );
  assert.ok(
    sentMessages.some((m) => String(m.content?.text || '').includes('.song pasoori')),
    'Expected .song empty query usage reply after unquoted retry'
  );

  // 2. Custom command record with null/undefined aliases never throws
  const customRes = handleCommand('.ping', {
    senderName: 'Ali',
    customCommands: [
      {
        id: 1,
        name: 'othercmd',
        aliases: undefined as any,
        category: 'General',
        description: 'test',
        response: 'ok',
        enabled: 1,
        is_js: 0,
        source_code: null,
        last_error: null,
        created_at: 0,
        updated_at: 0,
      },
    ],
  });
  assert.ok(customRes === null || typeof customRes === 'string');
});

test('.video and .vdoc download verified MP4 buffers with fallback retry, quote fallback, and AggregateError handling', async () => {
  const { createRequire } = await import('module');
  const req = createRequire(import.meta.url);
  const ytProxy = req('../bot-runtime/utils/ytFallbackAxios.cjs');
  const axios = req('axios');

  const origGet = axios.get;
  const fakeMp4 = Buffer.concat([
    Buffer.from([0x00, 0x00, 0x00, 0x1c, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x35]),
    Buffer.alloc(8192, 0x11),
  ]);
  let tiooCallCount = 0;

  axios.get = async (url: string, cfg?: any) => {
    const u = String(url);
    if (u.startsWith('https://www.youtube.com/oembed')) {
      return { status: 200, data: { title: 'Test Video Clip', thumbnail_url: '' } };
    }
    if (u.startsWith(ytProxy.TIOO_YTS_ENDPOINT)) {
      return {
        status: 200,
        data: {
          status: true,
          videos: [
            {
              title: 'Test Video Clip',
              url: 'https://www.youtube.com/watch?v=5Eqb_-j3FDA',
              thumbnail: '',
              timestamp: '3:44',
              views: 1000,
            },
          ],
        },
      };
    }
    if (u.startsWith(ytProxy.TIOO_YT_ENDPOINT)) {
      tiooCallCount++;
      if (tiooCallCount === 1) {
        return {
          status: 200,
          data: {
            status: true,
            title: 'Test Video Clip',
            mp4: 'https://cdn.example/bad-html.mp4',
          },
        };
      }
      return {
        status: 200,
        data: {
          status: true,
          title: 'Test Video Clip',
          mp4: 'https://cdn.example/good-video.mp4',
        },
      };
    }
    if (u === 'https://cdn.example/bad-html.mp4') {
      return {
        status: 200,
        headers: { 'content-type': 'text/html' },
        data: Buffer.from('<html>blocked</html>'),
      };
    }
    if (u === 'https://cdn.example/good-video.mp4') {
      return {
        status: 200,
        headers: { 'content-type': 'video/mp4' },
        data: fakeMp4,
      };
    }
    throw new Error(`Unexpected URL in .video test: ${u}`);
  };

  try {
    // 1. Empty .video returns help message without throwing
    const { sock: emptySock, sentMessages: emptySent } = createMockSock('923000000001');
    const emptyRes = await handleCommand('.video', {
      sock: emptySock,
      senderName: 'Ali',
      remoteJid: '923002222222@s.whatsapp.net',
      senderJid: '923002222222@s.whatsapp.net',
      rawMessage: {
        key: { id: 'vid_empty_1', remoteJid: '923002222222@s.whatsapp.net', fromMe: false },
        message: { conversation: '.video' },
      },
    });
    assert.ok(emptyRes === null || !String(emptyRes).includes('Error running'));
    assert.ok(
      emptySent.some((m) => String(m.content?.text || '').includes('.video <name or link>')),
      'Expected .video without args to send usage box'
    );

    // 2. .video by YouTube URL recovers when first MP4 URL returns HTML AND quoted send fails once
    const { sock, sentMessages } = createMockSock('923000000001');
    const origSend = sock.sendMessage;
    let failFirstQuotedVideo = true;
    sock.sendMessage = async (jid: string, content: any, opts?: any) => {
      if (failFirstQuotedVideo && opts?.quoted && Buffer.isBuffer(content?.video)) {
        failFirstQuotedVideo = false;
        throw new Error('quoted serialization failed');
      }
      return origSend(jid, content, opts);
    };

    await handleCommand('.video https://youtu.be/5Eqb_-j3FDA', {
      sock,
      senderName: 'Ali',
      remoteJid: '923002222222@s.whatsapp.net',
      senderJid: '923002222222@s.whatsapp.net',
      rawMessage: {
        key: { id: 'vid_dl_1', remoteJid: '923002222222@s.whatsapp.net', fromMe: false },
        message: { conversation: '.video https://youtu.be/5Eqb_-j3FDA' },
      },
    });
    assert.ok(
      sentMessages.some((m) => Buffer.isBuffer(m.content?.video) && m.content.video.length >= 8192),
      'Expected .video to send verified MP4 Buffer after HTML CDN fallback and quote fallback'
    );

    // 3. .vdoc sends verified MP4 document buffer cleanly
    const { sock: docSock, sentMessages: docSent } = createMockSock('923000000001');
    await handleCommand('.vdoc https://youtu.be/5Eqb_-j3FDA', {
      sock: docSock,
      senderName: 'Ali',
      remoteJid: '923002222222@s.whatsapp.net',
      senderJid: '923002222222@s.whatsapp.net',
      rawMessage: {
        key: { id: 'vdoc_dl_1', remoteJid: '923002222222@s.whatsapp.net', fromMe: false },
        message: { conversation: '.vdoc https://youtu.be/5Eqb_-j3FDA' },
      },
    });
    assert.ok(
      docSent.some((m) => Buffer.isBuffer(m.content?.document) && m.content.document.length >= 8192),
      'Expected .vdoc to send verified MP4 document Buffer'
    );
  } finally {
    axios.get = origGet;
  }
});

test('ytFallbackAxios rescues PrinceTech fun/img/wallpaper/ttstalk/apk, Shizo meme, Delirius xstalk, and caches groupMetadata', async () => {
  const { createRequire } = await import('module');
  const req = createRequire(import.meta.url);
  const ytProxy = req('../bot-runtime/utils/ytFallbackAxios.cjs');
  const axios = req('axios');
  const { invalidateGroupMetadataCache } = await import('./folderCommandExecutor.ts');

  const origGet = axios.get;
  const origPost = axios.post;

  axios.post = async (url: string) => {
    if (url.includes('text.pollinations.ai/openai')) {
      return { data: { choices: [{ message: { content: 'Keep pushing forward with courage!' } }] } };
    }
    throw new Error(`Unexpected POST: ${url}`);
  };

  axios.get = async (url: string) => {
    const u = String(url);
    if (u.includes('backend1.tioo.eu.org/pinterest')) {
      return {
        data: {
          status: 200,
          result: [
            { image_url: 'https://i.pinimg.com/originals/a1.jpg', title: 'Pic 1' },
            { image_url: 'https://i.pinimg.com/originals/a2.jpg', title: 'Pic 2' },
          ],
        },
      };
    }
    if (u.includes('jerrycoder.oggyapi.workers.dev/stalk/tiktok')) {
      return {
        data: {
          status: true,
          result: {
            id: '101',
            username: 'khaby.lame',
            nickname: 'Khaby Lame',
            avatar: 'https://cdn.example/khaby.jpg',
            followers: 160000000,
            following: 80,
            likes: 2500000000,
            bio: 'Simple life',
            verified: true,
            private: false,
          },
        },
      };
    }
    if (u.includes('ws75.aptoide.com/api/7/apps/search')) {
      return {
        data: {
          datalist: {
            list: [
              {
                name: 'WhatsApp Messenger',
                package: 'com.whatsapp',
                icon: 'https://cdn.example/wa.png',
                updated: '2026-11-01',
                developer: { name: 'WhatsApp LLC' },
                file: { path: 'https://pool.apk.aptoide.com/wa.apk', filesize: 52428800, vername: '2.26.1' },
              },
            ],
          },
        },
      };
    }
    if (u.includes('meme-api.com/gimme')) {
      return { data: { url: 'https://i.redd.it/meme1.jpg', title: 'Funny Meme' } };
    }
    if (u === 'https://i.redd.it/meme1.jpg' || u.includes('image.pollinations.ai/prompt')) {
      return { data: Buffer.from('FAKE_IMG_BYTES'), headers: { 'content-type': 'image/jpeg' } };
    }
    throw new Error(`Unexpected GET in rescue test: ${u}`);
  };

  try {
    const pluginAxios = ytProxy.createPluginAxios();

    // 1. PrinceTech /api/fun/motivation
    const motRes = await pluginAxios.get('https://api.princetechn.com/api/fun/motivation?apikey=prince');
    assert.equal(motRes.data.status, true);
    assert.ok(String(motRes.data.result).includes('Keep pushing forward'));

    // 2. PrinceTech /api/search/googleimage & /api/search/wallpaper
    const gimgRes = await pluginAxios.get('https://api.princetechn.com/api/search/googleimage?apikey=prince&query=cat');
    assert.equal(gimgRes.data.success, true);
    assert.deepEqual(gimgRes.data.results, [
      'https://i.pinimg.com/originals/a1.jpg',
      'https://i.pinimg.com/originals/a2.jpg',
    ]);

    const wpRes = await pluginAxios.get('https://api.princetechn.com/api/search/wallpaper?apikey=prince&query=galaxy');
    assert.equal(wpRes.data.success, true);
    assert.equal(wpRes.data.results[0].image[0], 'https://i.pinimg.com/originals/a1.jpg');

    // 3. PrinceTech /api/stalk/tiktokstalk
    const ttStalkRes = await pluginAxios.get('https://api.princetechn.com/api/stalk/tiktokstalk?apikey=prince&username=khaby.lame');
    assert.equal(ttStalkRes.data.result.name, 'Khaby Lame');
    assert.equal(ttStalkRes.data.result.followers, 160000000);

    // 4. PrinceTech /api/download/apkdl
    const apkRes = await pluginAxios.get('https://api.princetechn.com/api/download/apkdl?apikey=prince&appName=WhatsApp');
    assert.equal(apkRes.data.success, true);
    assert.equal(apkRes.data.result.appname, 'WhatsApp Messenger');
    assert.equal(apkRes.data.result.download_url, 'https://pool.apk.aptoide.com/wa.apk');

    // 5. Shizo meme-search with arraybuffer
    const memeRes = await pluginAxios.get('https://api.shizo.top/tools/meme-search?apikey=shizo', { responseType: 'arraybuffer' });
    assert.ok(Buffer.isBuffer(memeRes.data));

    // 6. Delirius xstalk & Deline iqc
    const xStalkRes = await pluginAxios.get('https://delirius-apiofc.vercel.app/tools/xstalk?username=elonmusk');
    assert.equal(xStalkRes.data.status, true);
    assert.equal(xStalkRes.data.data.username, 'elonmusk');

    const iqcRes = await pluginAxios.get('https://api.deline.web.id/maker/iqc?text=Hello', { responseType: 'arraybuffer' });
    assert.ok(Buffer.isBuffer(iqcRes.data));
    assert.equal(iqcRes.data.slice(1, 4).toString('ascii'), 'PNG', 'Expected .iqc to generate a real PNG buffer');

    // End-to-end .iqc command execution (direct text + quoted reply + quote rejection fallback)
    const { sock: iqcSock, sentMessages: iqcSent } = createMockSock('923000000001');
    const origIqcSend = iqcSock.sendMessage;
    let rejectFirstIqcQuote = true;
    iqcSock.sendMessage = async (jid: string, content: any, opts?: any) => {
      if (rejectFirstIqcQuote && opts?.quoted && Buffer.isBuffer(content?.image)) {
        rejectFirstIqcQuote = false;
        throw new Error('quote failed');
      }
      return origIqcSend(jid, content, opts);
    };

    await handleCommand('.iqc Ali | Assalamualaikum bhai kya hal ha', {
      sock: iqcSock,
      senderName: 'Ali',
      remoteJid: '923002222222@s.whatsapp.net',
      senderJid: '923002222222@s.whatsapp.net',
      rawMessage: {
        key: { id: 'iqc_1', remoteJid: '923002222222@s.whatsapp.net', fromMe: false },
        message: { conversation: '.iqc Ali | Assalamualaikum bhai kya hal ha' },
      },
    });
    assert.ok(
      iqcSent.some((m) => Buffer.isBuffer(m.content?.image) && m.content.image.slice(1, 4).toString('ascii') === 'PNG'),
      'Expected .iqc command to send a valid PNG buffer even when quoted send throws'
    );

    // .iqc replying to a quoted message without extra args
    const beforeQuotedIqc = iqcSent.length;
    await handleCommand('.iqc', {
      sock: iqcSock,
      senderName: 'Ali',
      remoteJid: '923002222222@s.whatsapp.net',
      senderJid: '923002222222@s.whatsapp.net',
      rawMessage: {
        key: { id: 'iqc_2', remoteJid: '923002222222@s.whatsapp.net', fromMe: false },
        message: {
          extendedTextMessage: {
            text: '.iqc',
            contextInfo: {
              stanzaId: 'q_msg_1',
              participant: '923009999999@s.whatsapp.net',
              quotedMessage: { conversation: 'Quoted message inside iPhone chat' },
            },
          },
        },
      },
    });
    assert.ok(
      iqcSent.slice(beforeQuotedIqc).some((m) => Buffer.isBuffer(m.content?.image) && m.content.image.length > 5000),
      'Expected .iqc to render quoted message text when replied to a message'
    );

    // 7. groupMetadata cache avoids redundant network calls on consecutive group commands
    const { sock } = createMockSock('923000000001');
    const groupJid = '120363000000999888@g.us';
    invalidateGroupMetadataCache(groupJid);
    let metadataCalls = 0;
    const origGroupMeta = sock.groupMetadata;
    sock.groupMetadata = async (jid: string) => {
      metadataCalls++;
      return origGroupMeta(jid);
    };

    await handleCommand('.groupinfo', {
      sock,
      senderName: 'Admin',
      remoteJid: groupJid,
      senderJid: '923001111111@s.whatsapp.net',
      rawMessage: {
        key: { id: 'gm_1', remoteJid: groupJid, participant: '923001111111@s.whatsapp.net', fromMe: false },
        message: { conversation: '.groupinfo' },
      },
    });
    await handleCommand('.tagall hello', {
      sock,
      senderName: 'Admin',
      remoteJid: groupJid,
      senderJid: '923001111111@s.whatsapp.net',
      rawMessage: {
        key: { id: 'gm_2', remoteJid: groupJid, participant: '923001111111@s.whatsapp.net', fromMe: false },
        message: { conversation: '.tagall hello' },
      },
    });
    assert.equal(metadataCalls, 1, `Expected groupMetadata to be cached across group commands, got ${metadataCalls} calls`);
  } finally {
    axios.get = origGet;
    axios.post = origPost;
  }
});

test('Selective channel forwarding forwards showcase/media/islamic/FX commands and keeps realistic commands direct', async () => {
  // Showcase, menus, islamic/news/quotes, and channel broadcasts keep channel forwarding
  for (const [cmd, cat] of [
    ['menu', 'General'],
    ['swipemenu', 'General'],
    ['allmenu', 'General'],
    ['hadith', 'Islamic'],
    ['ayah', 'Islamic'],
    ['prayertime', 'General'],
    ['gnews', 'General'],
    ['quote', 'Fun'],
    ['chcast', 'Owner'],
  ] as const) {
    assert.equal(
      shouldForwardCommandReply(cmd, cat),
      true,
      `Expected .${cmd} (${cat}) to forward from official channel`
    );
  }

  // Personal, privacy, admin, moderation, AI chat, utilities, stickers & fun games stay realistic & direct
  for (const [cmd, cat] of [
    ['ping', 'General'],
    ['uptime', 'General'],
    ['weather', 'General'],
    ['translate', 'General'],
    ['sticker', 'General'],
    ['take', 'General'],
    ['getpp', 'General'],
    ['gettpp', 'General'],
    ['tempmail', 'General'],
    ['ocr', 'AI'],
    ['ai', 'AI'],
    ['gpt', 'AI'],
    ['gemini', 'AI'],
    ['kick', 'Group'],
    ['promote', 'Group'],
    ['antilink', 'Group'],
    ['antibadword', 'Group'],
    ['antisticker', 'Group'],
    ['gctime', 'Group'],
    ['linkgroup', 'Group'],
    ['groupinfo', 'Group'],
    ['calc', 'Convert'],
    ['currency', 'Texttools'],
    ['mybot', 'Owner'],
    ['antiedit', 'Owner'],
    ['antidelete', 'Owner'],
    ['autovv', 'Owner'],
    ['vv', 'Owner'],
    ['vv2', 'Owner'],
    ['afk', 'Owner'],
    ['autoreact', 'Owner'],
    ['autoread', 'Owner'],
    ['public', 'Owner'],
    ['private', 'Owner'],
    ['pair', 'Owner'],
    ['ttt', 'Fun'],
    ['joke', 'Fun'],
    ['truth', 'Fun'],
  ] as const) {
    assert.equal(
      shouldForwardCommandReply(cmd, cat),
      false,
      `Expected .${cmd} (${cat}) NOT to forward from channel (must stay realistic)`
    );
  }

  const brand = buildBrandConfig({
    bot_name: 'MR ALI MD',
    owner_name: 'MR ALI MD',
    menu_forward_channel_jid: '120363403978278535@newsletter',
    menu_forward_channel_name: 'MR ALI MD Official',
    menu_forward_channel_enabled: 'true',
  });

  // Plugin-hardcoded channel forward headers must be stripped when allowChannelForward is false
  const stripped = sanitizeOutgoingPayload(
    {
      text: 'Group link: https://chat.whatsapp.com/ABC123',
      contextInfo: {
        mentionedJid: ['923001111111@s.whatsapp.net'],
        forwardingScore: 999,
        isForwarded: true,
        forwardedNewsletterMessageInfo: {
          newsletterJid: '120363403978278535@newsletter',
          newsletterName: 'MR ALI MD Official',
          serverMessageId: 143,
        },
      },
    },
    brand,
    { allowChannelForward: false }
  );
  assert.equal(stripped.contextInfo?.forwardedNewsletterMessageInfo, undefined);
  assert.equal(stripped.contextInfo?.forwardingScore, undefined);
  assert.equal(stripped.contextInfo?.isForwarded, undefined);
  assert.deepEqual(stripped.contextInfo?.mentionedJid, ['923001111111@s.whatsapp.net']);

  // End-to-end realistic folder command execution (.groupinfo) sends without channel forwarding
  const { sock } = createMockSock('923000000001');
  const sentRealistic: any[] = [];
  const origSend = sock.sendMessage;
  sock.sendMessage = async (jid: string, content: any, opts: any) => {
    sentRealistic.push(content);
    return origSend(jid, content, opts);
  };
  await handleCommand('.ping', {
    sock,
    senderName: 'Ali',
    remoteJid: '923002222222@s.whatsapp.net',
    senderJid: '923002222222@s.whatsapp.net',
    rawMessage: {
      key: { id: 'ping_chk_1', remoteJid: '923002222222@s.whatsapp.net', fromMe: false },
      message: { conversation: '.ping' },
    },
  });
  assert.ok(sentRealistic.length >= 1, 'Expected .ping to send response');
  for (const out of sentRealistic) {
    assert.equal(out?.contextInfo?.forwardedNewsletterMessageInfo, undefined, '.ping must not forward from channel');
    assert.equal(out?.contextInfo?.isForwarded, undefined, '.ping must not set isForwarded');
  }
});

test('.owner sends verified vCard and stylish bold VIP owner card with +923402748529', async () => {
  const { sock } = createMockSock('923000000001');
  const sentMessages: any[] = [];
  const origSend = sock.sendMessage;
  sock.sendMessage = async (jid: string, content: any, opts: any) => {
    sentMessages.push(content);
    return origSend(jid, content, opts);
  };

  await handleCommand('.owner', {
    sock,
    senderName: 'Hamza',
    remoteJid: '923002222222@s.whatsapp.net',
    senderJid: '923002222222@s.whatsapp.net',
    rawMessage: {
      key: { id: 'owner_chk_1', remoteJid: '923002222222@s.whatsapp.net', fromMe: false },
      message: { conversation: '.owner' },
    },
  });

  const vcardMsg = sentMessages.find((m) => m?.contacts?.contacts?.length > 0);
  assert.ok(vcardMsg, 'Expected .owner to send contact vCard');
  const vcardText = String(vcardMsg.contacts.contacts[0]?.vcard || '');
  assert.ok(vcardText.includes('waid=923402748529'), 'vCard must contain official owner waid 923402748529');
  assert.ok(vcardText.includes('+92 340 2748529'), 'vCard must contain formatted +92 340 2748529');

  const textMsg = sentMessages.find((m) => typeof m?.text === 'string' && m.text.includes('+923402748529'));
  assert.ok(textMsg, 'Expected .owner to send stylish bold VIP text card with +923402748529');
  assert.ok(textMsg.text.includes('𝐁𝐎𝐓 𝐎𝐖𝐍𝐄𝐑'), 'Owner card should include bold VIP heading');
  assert.ok(textMsg.text.includes('https://wa.me/923402748529'), 'Owner card should include direct WhatsApp link');
  assert.ok(
    textMsg.text.includes('https://www.google.com/search?q=Ali+Gillani+Bot'),
    'Owner card should include official Google search link'
  );
});

test('.owner on a bot creator tenant session sends creator vCard, wa.me link, and channel URL without primary owner or website links', async () => {
  const suffix = `${Date.now().toString().slice(-6)}${Math.floor(100 + Math.random() * 899)}`;
  const creatorPhone = `92312${suffix.slice(0, 7)}`;
  const visitorPhone = `92313${suffix.slice(0, 7)}`;
  const channelUrl = 'https://whatsapp.com/channel/0029Vb6XMBw5Ui2gB4kmZR0M';

  const creator = tenantPlatform.registerUser({
    username: `owner_test_${suffix}`,
    email: `owner_test_${suffix}@example.com`,
    password: 'Password123!',
  });

  tenantPlatform.upsertBotConfiguration(creator.user.id, {
    bot_name: 'ZAIN VIP BOT',
    owner_name: 'Zain Malik',
    description: 'Zain custom bot',
    custom_slug: `zain-vip-${suffix}`,
    whatsapp_number: creatorPhone,
    channel_url: channelUrl,
    wizard_completed: true,
  });
  tenantPlatform.recordPhonePairedForTenant(creator.user.id, creatorPhone, 'Server 1');

  const { sock } = createMockSock(creatorPhone);
  const sentMessages: any[] = [];
  const origSend = sock.sendMessage;
  sock.sendMessage = async (jid: string, content: any, opts: any) => {
    sentMessages.push(content);
    return origSend(jid, content, opts);
  };

  await handleCommand('.owner', {
    sock,
    ownerPhone: creatorPhone,
    senderName: 'Visitor',
    remoteJid: `${visitorPhone}@s.whatsapp.net`,
    senderJid: `${visitorPhone}@s.whatsapp.net`,
    rawMessage: {
      key: { id: 'tenant_owner_1', remoteJid: `${visitorPhone}@s.whatsapp.net`, fromMe: false },
      message: { conversation: '.owner' },
    },
  });

  const vcardMsg = sentMessages.find((m) => m?.contacts?.contacts?.length > 0);
  assert.ok(vcardMsg, 'Expected .owner to send creator contact vCard');
  assert.equal(vcardMsg.contacts.displayName, 'Zain Malik');
  const vcardText = String(vcardMsg.contacts.contacts[0]?.vcard || '');
  assert.ok(vcardText.includes('FN:Zain Malik'), 'vCard FN must be creator owner name');
  assert.ok(vcardText.includes('ORG:ZAIN VIP BOT;'), 'vCard ORG must be creator bot name');
  assert.ok(vcardText.includes(`waid=${creatorPhone}`), 'vCard must contain creator waid');
  assert.ok(vcardText.includes(`+${creatorPhone}`), 'vCard must contain formatted creator phone');
  assert.ok(vcardText.includes(`URL:${channelUrl}`), 'vCard URL must be creator channel URL');
  assert.ok(!vcardText.includes('923402748529'), 'vCard must never leak primary owner number');
  assert.ok(!vcardText.includes('Ali+Gillani+Bot'), 'vCard must never leak primary Google link');

  const textMsg = sentMessages.find((m) => typeof m?.text === 'string' && m.text.includes(creatorPhone));
  assert.ok(textMsg, 'Expected .owner to send VIP owner text card with creator number');
  assert.ok(textMsg.text.includes('Zain Malik'), 'Owner card must show creator owner name');
  assert.ok(textMsg.text.includes('ZAIN VIP BOT'), 'Owner card must show creator bot name');
  assert.ok(textMsg.text.includes(`https://wa.me/${creatorPhone}`), 'Owner card must link creator WhatsApp');
  assert.ok(textMsg.text.includes(channelUrl), 'Owner card must show creator channel URL');
  assert.ok(!textMsg.text.includes('923402748529'), 'Owner card must never leak primary owner number');
  assert.ok(!/Ali\+Gillani\+Bot|alixbot\.site|aligillani\.dev|MR ALI MD/i.test(textMsg.text), 'Owner card must not leak primary website/Google/brand links');

  // Verify primary website & Google search URL scrubbing in tenant sanitizer
  const brandCfg = buildBrandConfig({ bot_name: 'ZAIN VIP BOT', owner_name: 'Zain Malik' });
  const tenantScrubbed = sanitizeBrandText(
    'Search: https://www.google.com/search?q=Ali+Gillani+Bot',
    { ...brandCfg, isTenantOverride: true }
  );
  assert.ok(!tenantScrubbed.includes('Ali+Gillani+Bot'));
});

test('.owner on a bot creator with blank whatsapp_number falls back to connected_phone and omits Google/website URL when no channel is set', async () => {
  const suffix = `${Date.now().toString().slice(-6)}${Math.floor(100 + Math.random() * 899)}`;
  const connectedPhone = `92314${suffix.slice(0, 7)}`;

  const creator = tenantPlatform.registerUser({
    username: `owner_fallback_${suffix}`,
    email: `owner_fallback_${suffix}@example.com`,
    password: 'Password123!',
  });

  tenantPlatform.upsertBotConfiguration(creator.user.id, {
    bot_name: 'HAMZA BOT',
    owner_name: 'Hamza Khan',
    description: 'Hamza custom bot',
    custom_slug: `hamza-bot-${suffix}`,
    whatsapp_number: '',
    channel_url: '',
    wizard_completed: true,
  });
  tenantPlatform.updateConnectionRecord(creator.user.id, {
    connection_status: 'connected',
    connected_phone: connectedPhone,
  });

  const runtimeBrand = tenantPlatform.getRuntimeBrandByUserId(creator.user.id);
  assert.equal(runtimeBrand?.whatsappNumber, connectedPhone);
  const resolvedBrand = tenantPlatform.resolveTenantBrandByPhone(connectedPhone);
  assert.equal(resolvedBrand?.whatsappNumber, connectedPhone);

  const { sock } = createMockSock(connectedPhone);
  const sentMessages: any[] = [];
  const origSend = sock.sendMessage;
  sock.sendMessage = async (jid: string, content: any, opts: any) => {
    sentMessages.push(content);
    return origSend(jid, content, opts);
  };

  await handleCommand('.owner', {
    sock,
    ownerPhone: connectedPhone,
    senderName: 'Hamza Khan',
    remoteJid: `${connectedPhone}@s.whatsapp.net`,
    senderJid: `${connectedPhone}@s.whatsapp.net`,
    rawMessage: {
      key: { id: 'tenant_owner_2', remoteJid: `${connectedPhone}@s.whatsapp.net`, fromMe: true },
      message: { conversation: '.owner' },
    },
  });

  const vcardMsg = sentMessages.find((m) => m?.contacts?.contacts?.length > 0);
  assert.ok(vcardMsg, 'Expected .owner to send creator vCard from connected_phone fallback');
  const vcardText = String(vcardMsg.contacts.contacts[0]?.vcard || '');
  assert.ok(vcardText.includes(`waid=${connectedPhone}`), 'vCard must fall back to connected_phone');
  assert.ok(!vcardText.includes('URL:'), 'vCard must omit URL when creator has no channel');
  assert.ok(!vcardText.includes('923402748529'));

  const textMsg = sentMessages.find((m) => typeof m?.text === 'string' && m.text.includes(connectedPhone));
  assert.ok(textMsg, 'Expected .owner VIP card to contain connected_phone fallback');
  assert.ok(textMsg.text.includes(`https://wa.me/${connectedPhone}`));
  assert.ok(!/Google:|Ali\+Gillani\+Bot|923402748529|alixbot\.site/i.test(textMsg.text));
});

test('Group commands (.welcome, .goodbye, .setwelcome, .setgoodbye, .antilink, .kick, .promote, .demote, .mute, .unmute, .tagall) and moderation hooks work in pure Baileys v7 @lid groups', async () => {
  const botNum = '923000000001';
  const groupJid = '120363000000777111@g.us';
  const sentMessages: Array<{ jid: string; content: any; opts: any }> = [];
  const participantUpdates: Array<{ chatId: string; participants: string[]; action: string }> = [];
  const settingUpdates: Array<{ chatId: string; setting: string }> = [];

  const mockParticipants = [
    { id: '888888888888@lid', admin: 'superadmin' as string | null },
    { id: '333333333333@lid', admin: null as string | null },
  ];

  // Pure @lid group where participants ONLY have @lid IDs (no phoneNumber property) and sock.user.lid is unset
  const sock: any = {
    user: { id: `${botNum}:4@s.whatsapp.net`, name: 'MR ALI MD' },
    sendMessage: async (jid: string, content: any, opts: any = {}) => {
      sentMessages.push({ jid, content, opts });
      return { key: { id: `lid_msg_${sentMessages.length}`, remoteJid: jid, fromMe: true } };
    },
    groupMetadata: async (jid: string) => ({
      id: jid,
      subject: 'VIP LID Group',
      participants: mockParticipants.map((p) => ({ ...p })),
    }),
    groupParticipantsUpdate: async (chatId: string, participants: string[], action: string) => {
      participantUpdates.push({ chatId, participants, action });
      for (const pid of participants) {
        const found = mockParticipants.find((p) => p.id === pid);
        if (found) {
          if (action === 'promote') found.admin = 'admin';
          if (action === 'demote') found.admin = null;
        }
      }
      return [];
    },
    groupSettingUpdate: async (chatId: string, setting: string) => {
      settingUpdates.push({ chatId, setting });
    },
    signalRepository: {
      lidMapping: {
        getPNForLID: async () => null,
        getLIDForPN: async () => null,
      },
    },
  };

  const runGrpCmd = async (rawText: string, omitParticipant = false, quotedParticipant?: string) => {
    const before = sentMessages.length;
    await handleCommand(rawText, {
      sock,
      senderName: 'Owner',
      remoteJid: groupJid,
      senderJid: omitParticipant ? groupJid : '888888888888@lid',
      rawMessage: {
        key: {
          id: `cmd_${Date.now()}_${Math.random()}`,
          remoteJid: groupJid,
          ...(omitParticipant ? {} : { participant: '888888888888@lid' }),
          fromMe: true,
        },
        message: quotedParticipant
          ? {
              extendedTextMessage: {
                text: rawText,
                contextInfo: {
                  stanzaId: 'q_msg_1',
                  participant: quotedParticipant,
                  quotedMessage: { conversation: 'hello' },
                },
              },
            }
          : { conversation: rawText },
      },
    });
    return sentMessages.slice(before);
  };

  // 1) .welcome on / .welcomeon / .setwelcome (even when msg.key.participant is undefined)
  const wOn = await runGrpCmd('.welcome on');
  assert.ok(
    wOn.some((m) => String(m.content?.text || '').includes('Welcome Messages Enabled')),
    `Expected .welcome on to succeed in @lid group, got: ${JSON.stringify(wOn)}`
  );

  const wSet = await runGrpCmd('.setwelcome Assalam-o-Alaikum @user welcome to @group!', true);
  assert.ok(
    wSet.some((m) => String(m.content?.text || '').includes('Welcome message updated')),
    `Expected .setwelcome without msg.key.participant to succeed without crashing, got: ${JSON.stringify(wSet)}`
  );

  // 2) .goodbye on / .goodbyeon / .setgoodbye (even when msg.key.participant is undefined)
  const gOn = await runGrpCmd('.goodbyeon');
  assert.ok(
    gOn.some((m) => String(m.content?.text || '').includes('Goodbye Messages Enabled')),
    `Expected .goodbyeon to succeed in @lid group, got: ${JSON.stringify(gOn)}`
  );

  const gSet = await runGrpCmd('.setgoodbye Allah Hafiz @user from @group!', true);
  assert.ok(
    gSet.some((m) => String(m.content?.text || '').includes('Goodbye message updated')),
    `Expected .setgoodbye without msg.key.participant to succeed without crashing, got: ${JSON.stringify(gSet)}`
  );

  // 3) Welcome & Goodbye group-participants.update hooks with Baileys v7 object participants [{ id: '... @lid', phoneNumber: '... @s.whatsapp.net' }]
  const beforeWelcomeHook = sentMessages.length;
  await runGroupParticipantsHooks({
    sock,
    update: {
      id: groupJid,
      action: 'add',
      participants: [{ id: '333333333333@lid', phoneNumber: '923002222222@s.whatsapp.net', admin: null }],
    },
    ownerPhone: botNum,
  });
  const welcomeHookOut = sentMessages.slice(beforeWelcomeHook);
  assert.ok(
    welcomeHookOut.some(
      (m) =>
        (Buffer.isBuffer(m.content?.image) || typeof m.content?.text === 'string') &&
        String(m.content?.caption || m.content?.text || '').includes('@923002222222') &&
        String(m.content?.caption || m.content?.text || '').includes('VIP LID Group')
    ),
    `Expected welcome hook to resolve phoneNumber from Baileys v7 object participant and send welcome card, got: ${JSON.stringify(welcomeHookOut)}`
  );

  const beforeGoodbyeHook = sentMessages.length;
  await runGroupParticipantsHooks({
    sock,
    update: {
      id: groupJid,
      action: 'remove',
      participants: [{ id: '333333333333@lid', phoneNumber: '923002222222@s.whatsapp.net', admin: null }],
    },
    ownerPhone: botNum,
  });
  const goodbyeHookOut = sentMessages.slice(beforeGoodbyeHook);
  assert.ok(
    goodbyeHookOut.some(
      (m) =>
        (Buffer.isBuffer(m.content?.image) || typeof m.content?.text === 'string') &&
        String(m.content?.caption || m.content?.text || '').includes('@923002222222') &&
        String(m.content?.caption || m.content?.text || '').includes('Allah Hafiz')
    ),
    `Expected goodbye hook to resolve phoneNumber from Baileys v7 object participant after removal, got: ${JSON.stringify(goodbyeHookOut)}`
  );

  // 4) .antilink on + enforcement in @lid group (both delete and kick actions)
  await runGrpCmd('.antilink delete');
  const alOn = await runGrpCmd('.antilink on');
  assert.ok(
    alOn.some((m) => /Antilink.*ON|already on/i.test(String(m.content?.text || ''))),
    `Expected .antilink on to succeed in @lid group, got: ${JSON.stringify(alOn)}`
  );

  const beforeAlDelete = sentMessages.length;
  const handledDelete = await runPassiveFolderHooks({
    sock,
    msg: {
      key: {
        id: 'spam_link_1',
        remoteJid: groupJid,
        participant: '333333333333@lid',
        participantAlt: '923002222222@s.whatsapp.net',
        fromMe: false,
      },
      message: {
        extendedTextMessage: {
          text: 'Join my group https://chat.whatsapp.com/ABCdefGHIjkl123456',
        },
      },
    },
    remoteJid: groupJid,
    senderJid: '333333333333@lid',
    senderName: 'Spammer',
    ownerPhone: botNum,
    prefix: '.',
    botName: 'MR ALI MD',
    ownerName: 'Mr Ali',
    rawText: 'Join my group https://chat.whatsapp.com/ABCdefGHIjkl123456',
  });
  assert.equal(handledDelete, true, 'Expected runPassiveFolderHooks to intercept prohibited group link');
  const alDeleteOut = sentMessages.slice(beforeAlDelete);
  assert.ok(
    alDeleteOut.some((m) => m.content?.delete?.id === 'spam_link_1' && m.content?.delete?.participant === '333333333333@lid'),
    'Expected antilink delete to send valid delete key with participant'
  );
  assert.ok(
    alDeleteOut.some((m) => String(m.content?.text || '').includes('links are not allowed')),
    'Expected antilink delete to post a visible warning notice in the group'
  );

  await runGrpCmd('.antilink kick');
  const beforeAlKick = participantUpdates.length;
  const handledKick = await runPassiveFolderHooks({
    sock,
    msg: {
      key: {
        id: 'spam_link_2',
        remoteJid: groupJid,
        participant: '333333333333@lid',
        participantAlt: '923002222222@s.whatsapp.net',
        fromMe: false,
      },
      message: {
        conversation: 'https://t.me/some_spam_channel',
      },
    },
    remoteJid: groupJid,
    senderJid: '333333333333@lid',
    senderName: 'Spammer',
    ownerPhone: botNum,
    prefix: '.',
    botName: 'MR ALI MD',
    ownerName: 'Mr Ali',
    rawText: 'https://t.me/some_spam_channel',
  });
  assert.equal(handledKick, true);
  const kickActions = participantUpdates.slice(beforeAlKick);
  assert.ok(
    kickActions.some((u) => u.action === 'remove' && u.participants.includes('333333333333@lid')),
    `Expected antilink kick to remove member using their @lid group participant ID, got: ${JSON.stringify(kickActions)}`
  );

  // 5) .promote, .demote, .kick, .mute, .unmute, .tagall in pure @lid group
  const beforePromote = participantUpdates.length;
  await runGrpCmd('.promote', false, '333333333333@lid');
  assert.ok(
    participantUpdates.slice(beforePromote).some((u) => u.action === 'promote' && u.participants.includes('333333333333@lid')),
    'Expected .promote to work in pure @lid group'
  );

  const beforeDemote = participantUpdates.length;
  await runGrpCmd('.demote', false, '333333333333@lid');
  assert.ok(
    participantUpdates.slice(beforeDemote).some((u) => u.action === 'demote' && u.participants.includes('333333333333@lid')),
    'Expected .demote to work in pure @lid group'
  );

  const beforeKickCmd = participantUpdates.length;
  await runGrpCmd('.kick', false, '333333333333@lid');
  assert.ok(
    participantUpdates.slice(beforeKickCmd).some((u) => u.action === 'remove' && u.participants.includes('333333333333@lid')),
    'Expected .kick to work in pure @lid group'
  );

  await runGrpCmd('.mute');
  assert.ok(settingUpdates.some((s) => s.setting === 'announcement'), 'Expected .mute to close group');
  await runGrpCmd('.unmute');
  assert.ok(settingUpdates.some((s) => s.setting === 'not_announcement'), 'Expected .unmute to open group');

  const tagOut = await runGrpCmd('.tagall Hello everyone');
  assert.ok(
    tagOut.some((m) => String(m.content?.text || '').includes('GROUP ANNOUNCEMENT') && Array.isArray(m.content?.mentions)),
    'Expected .tagall to tag all group members in @lid group'
  );

  // 6) Verify .welcome reset / .goodbye reset restore VIP messages AND member profile picture is embedded even when 'image' fails and 'preview' succeeds on @lid
  await runGrpCmd('.welcome reset');
  await runGrpCmd('.goodbye reset');

  const sharpMod = (await import('sharp')).default;
  const httpMod = await import('http');
  // Create a bright solid magenta 200x200 profile picture so we can verify its pixels inside the 960x420 card's avatar circle
  const magentaDpBuf = await sharpMod({
    create: { width: 200, height: 200, channels: 3, background: { r: 230, g: 20, b: 190 } },
  })
    .jpeg()
    .toBuffer();

  const dpServer = httpMod.createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'image/jpeg' });
    res.end(magentaDpBuf);
  });
  await new Promise<void>((resolve) => dpServer.listen(0, '127.0.0.1', () => resolve()));
  const dpPort = (dpServer.address() as any).port;
  const dpUrl = `http://127.0.0.1:${dpPort}/member-dp.jpg`;

  const picCalls: Array<{ jid: string; type: string }> = [];
  sock.profilePictureUrl = async (jid: string, type = 'preview') => {
    picCalls.push({ jid, type });
    // Simulate WhatsApp rejecting high-res 'image' and only returning 'preview' on @lid or @s.whatsapp.net
    if (type === 'image') {
      throw new Error('item-not-found');
    }
    if (jid === '333333333333@lid' && type === 'preview') {
      return dpUrl;
    }
    throw new Error('not-authorized');
  };

  try {
    const beforeVipWelcome = sentMessages.length;
    await runGroupParticipantsHooks({
      sock,
      update: {
        id: groupJid,
        action: 'add',
        // Bare numeric phoneNumber (without @s.whatsapp.net) + @lid id
        participants: [{ id: '333333333333@lid', phoneNumber: '923002222222', admin: null }],
      },
      ownerPhone: botNum,
    });
    const vipWelcomeMsg = sentMessages.slice(beforeVipWelcome).find((m) => Buffer.isBuffer(m.content?.image));
    assert.ok(vipWelcomeMsg, 'Expected welcome hook to send PNG card image');
    const welcomeCaption = String(vipWelcomeMsg?.content?.caption || '');
    assert.ok(
      welcomeCaption.includes('A NEW MEMBER HAS JOINED') &&
        welcomeCaption.includes('Make yourself comfortable') &&
        welcomeCaption.includes('@923002222222') &&
        welcomeCaption.includes('VIP LID Group'),
      `Expected stylish VIP welcome caption, got: ${welcomeCaption}`
    );
    assert.ok(
      picCalls.some((c) => c.type === 'preview' && c.jid === '333333333333@lid'),
      'Expected profilePictureUrl to try preview type and @lid candidate when high-res image fails'
    );

    // Inspect the pixel at the center of the 1200x520 Welcome avatar circle (x=198, y=250) to confirm the member's magenta DP was embedded
    const { WELCOME_AVATAR_GEOMETRY } = await import('./welcomeCard.ts');
    const cardRaw = await sharpMod(vipWelcomeMsg.content.image).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    assert.equal(cardRaw.info.width, 1200);
    assert.equal(cardRaw.info.height, 520);
    const centerIdx =
      (WELCOME_AVATAR_GEOMETRY.cy * cardRaw.info.width + WELCOME_AVATAR_GEOMETRY.cx) * cardRaw.info.channels;
    const r = cardRaw.data[centerIdx];
    const g = cardRaw.data[centerIdx + 1];
    const b = cardRaw.data[centerIdx + 2];
    assert.ok(
      r > 180 && g < 70 && b > 140,
      `Expected avatar circle center pixel to match member's magenta profile picture, got RGB(${r},${g},${b})`
    );
  } finally {
    dpServer.close();
  }
});

test('Multi-session group isolation: welcome, goodbye, antilink, antisticker stay scoped per session and execute ONLY from Group Admin number', async () => {
  const { isBotGroupAdmin, isGroupAdminProtectedCommand } = await import('./folderCommandExecutor.ts');

  const sharedGroupJid = '120363000099988877@g.us';
  const admin1Phone = '923001111111';
  const admin2Phone = '923004444444';
  const memberPhone = '923002222222';
  const thirdPartyMemberPhone = '923005555555';

  const sharedParticipants = [
    { id: '111111111111@lid', phoneNumber: `${admin1Phone}@s.whatsapp.net`, admin: 'superadmin' },
    { id: '444444444444@lid', phoneNumber: `${admin2Phone}@s.whatsapp.net`, admin: 'admin' },
    { id: '222222222222@lid', phoneNumber: `${memberPhone}@s.whatsapp.net`, admin: null },
    { id: '555555555555@lid', phoneNumber: `${thirdPartyMemberPhone}@s.whatsapp.net`, admin: null },
  ];

  const makeSharedSock = (phone: string, lid: string) => {
    const out: Array<{ jid: string; content: any }> = [];
    const s: any = {
      user: { id: `${phone}:2@s.whatsapp.net`, lid, name: `BOT ${phone}` },
      sendMessage: async (jid: string, content: any) => {
        out.push({ jid, content });
        return { key: { id: `ms_${phone}_${out.length}`, remoteJid: jid, fromMe: true } };
      },
      groupMetadata: async (jid: string) => ({
        id: jid,
        subject: 'Shared Multi-Bot Group',
        participants: sharedParticipants.map((p) => ({ ...p })),
      }),
      groupParticipantsUpdate: async () => [],
      signalRepository: {
        lidMapping: {
          getPNForLID: async () => null,
          getLIDForPN: async () => null,
        },
      },
    };
    return { sock: s, out };
  };

  const admin1 = makeSharedSock(admin1Phone, '111111111111@lid');
  const admin2 = makeSharedSock(admin2Phone, '444444444444@lid');
  const member = makeSharedSock(memberPhone, '222222222222@lid');

  assert.equal(await isBotGroupAdmin(admin1.sock, sharedGroupJid, admin1Phone), true);
  assert.equal(await isBotGroupAdmin(admin2.sock, sharedGroupJid, admin2Phone), true);
  assert.equal(await isBotGroupAdmin(member.sock, sharedGroupJid, memberPhone), false);
  assert.equal(isGroupAdminProtectedCommand('welcome'), true);
  assert.equal(isGroupAdminProtectedCommand('antilink'), true);
  assert.equal(isGroupAdminProtectedCommand('antisticker'), true);
  assert.equal(isGroupAdminProtectedCommand('gctime'), true);
  assert.equal(isGroupAdminProtectedCommand('ping'), false);

  // 1) Group Admin 1 enables welcome, goodbye, antilink, antisticker on Admin 1's session
  for (const cmdText of ['.welcome on', '.goodbye on', '.antilink on', '.antisticker on']) {
    const before = admin1.out.length;
    await handleCommand(cmdText, {
      sock: admin1.sock,
      senderName: 'Admin 1',
      remoteJid: sharedGroupJid,
      senderJid: `${admin1Phone}@s.whatsapp.net`,
      ownerPhone: admin1Phone,
      rawMessage: {
        key: { id: `adm1_${cmdText}`, remoteJid: sharedGroupJid, participant: '111111111111@lid', fromMe: true },
        message: { conversation: cmdText },
      },
    });
    assert.ok(admin1.out.length > before, `Expected Admin 1 to succeed on ${cmdText}`);
  }

  // 2) Non-admin connected member tries to turn ON .welcome / .antilink / .antisticker even on their OWN session (fromMe: true) -> MUST BE BLOCKED
  for (const cmdText of ['.welcome on', '.antilink on', '.antisticker on']) {
    const before = member.out.length;
    await handleCommand(cmdText, {
      sock: member.sock,
      senderName: 'Regular Member',
      remoteJid: sharedGroupJid,
      senderJid: `${memberPhone}@s.whatsapp.net`,
      ownerPhone: memberPhone,
      rawMessage: {
        key: { id: `mem_try_${cmdText}`, remoteJid: sharedGroupJid, participant: '222222222222@lid', fromMe: true },
        message: { conversation: cmdText },
      },
    });
    const memReply = member.out.slice(before).map((m) => String(m.content?.text || '')).join(' ');
    assert.ok(
      memReply.includes('Group Admin Only'),
      `Expected non-admin connected member to be blocked from ${cmdText}, got: ${memReply}`
    );
  }

  // 3) Third-party non-admin member tries .antilink off on Admin 1's bot -> MUST BE BLOCKED
  const beforeThirdParty = admin1.out.length;
  await handleCommand('.antilink off', {
    sock: admin1.sock,
    senderName: 'Random Member',
    remoteJid: sharedGroupJid,
    senderJid: `${thirdPartyMemberPhone}@s.whatsapp.net`,
    ownerPhone: admin1Phone,
    rawMessage: {
      key: { id: 'third_non_admin', remoteJid: sharedGroupJid, participant: '555555555555@lid', fromMe: false },
      message: { conversation: '.antilink off' },
    },
  });
  const tpReply = admin1.out.slice(beforeThirdParty).map((m) => String(m.content?.text || '')).join(' ');
  assert.ok(
    /group admin/i.test(tpReply),
    `Expected third-party non-admin to be blocked from .antilink off, got: ${tpReply}`
  );

  // 4) Member joins & leaves: ONLY Admin 1 sends Welcome / Goodbye; non-admin Member session sends ZERO messages (even if fired first!)
  const newJoiner = { id: '777777777777@lid', phoneNumber: '923007777777@s.whatsapp.net', admin: null };
  const memBeforeJoin = member.out.length;
  await runGroupParticipantsHooks({
    sock: member.sock,
    update: { id: sharedGroupJid, action: 'add', participants: [newJoiner] },
    ownerPhone: memberPhone,
  });
  assert.equal(member.out.length, memBeforeJoin, 'Non-admin session MUST NOT send Welcome message');

  const adm1BeforeJoin = admin1.out.length;
  await runGroupParticipantsHooks({
    sock: admin1.sock,
    update: { id: sharedGroupJid, action: 'add', participants: [newJoiner] },
    ownerPhone: admin1Phone,
  });
  assert.equal(admin1.out.length, adm1BeforeJoin + 1, 'Admin 1 session MUST send exactly one Welcome card');

  // Even if Admin 2 also turns .welcome on in this shared group, Admin 2 is deduplicated for the same join event
  await handleCommand('.welcome on', {
    sock: admin2.sock,
    senderName: 'Admin 2',
    remoteJid: sharedGroupJid,
    senderJid: `${admin2Phone}@s.whatsapp.net`,
    ownerPhone: admin2Phone,
    rawMessage: {
      key: { id: 'adm2_w_on', remoteJid: sharedGroupJid, participant: '444444444444@lid', fromMe: true },
      message: { conversation: '.welcome on' },
    },
  });
  const adm2BeforeJoin = admin2.out.length;
  await runGroupParticipantsHooks({
    sock: admin2.sock,
    update: { id: sharedGroupJid, action: 'add', participants: [newJoiner] },
    ownerPhone: admin2Phone,
  });
  assert.equal(admin2.out.length, adm2BeforeJoin, 'Second Admin session MUST NOT send duplicate Welcome for same event');

  // Goodbye check: non-admin Member session sends 0, Admin 1 sends 1
  const memBeforeLeave = member.out.length;
  await runGroupParticipantsHooks({
    sock: member.sock,
    update: { id: sharedGroupJid, action: 'remove', participants: [newJoiner] },
    ownerPhone: memberPhone,
  });
  assert.equal(member.out.length, memBeforeLeave, 'Non-admin session MUST NOT send Goodbye message');

  const adm1BeforeLeave = admin1.out.length;
  await runGroupParticipantsHooks({
    sock: admin1.sock,
    update: { id: sharedGroupJid, action: 'remove', participants: [newJoiner] },
    ownerPhone: admin1Phone,
  });
  assert.equal(admin1.out.length, adm1BeforeLeave + 1, 'Admin 1 session MUST send exactly one Goodbye card');

  // 5) Link & sticker moderation: Member session MUST NOT trigger antilink/antisticker; ONLY Admin 1 deletes & warns
  const memBeforeLink = member.out.length;
  const memLinkRes = await runPassiveFolderHooks({
    sock: member.sock,
    msg: {
      key: { id: 'shared_link_1', remoteJid: sharedGroupJid, participant: '555555555555@lid', fromMe: false },
      message: { conversation: 'https://chat.whatsapp.com/TestInvite123456' },
    },
    remoteJid: sharedGroupJid,
    senderJid: '555555555555@lid',
    senderName: 'Member 5',
    ownerPhone: memberPhone,
    prefix: '.',
    botName: 'MR ALI MD',
    ownerName: 'Mr Ali',
    rawText: 'https://chat.whatsapp.com/TestInvite123456',
  });
  assert.equal(memLinkRes, false);
  assert.equal(member.out.length, memBeforeLink, 'Non-admin session MUST NOT trigger antilink');

  const adm1BeforeLink = admin1.out.length;
  const adm1LinkRes = await runPassiveFolderHooks({
    sock: admin1.sock,
    msg: {
      key: { id: 'shared_link_1', remoteJid: sharedGroupJid, participant: '555555555555@lid', fromMe: false },
      message: { conversation: 'https://chat.whatsapp.com/TestInvite123456' },
    },
    remoteJid: sharedGroupJid,
    senderJid: '555555555555@lid',
    senderName: 'Member 5',
    ownerPhone: admin1Phone,
    prefix: '.',
    botName: 'MR ALI MD',
    ownerName: 'Mr Ali',
    rawText: 'https://chat.whatsapp.com/TestInvite123456',
  });
  assert.equal(adm1LinkRes, true);
  assert.ok(admin1.out.slice(adm1BeforeLink).some((m) => m.content?.delete?.id === 'shared_link_1'));

  const memBeforeSticker = member.out.length;
  const memStkRes = await runPassiveFolderHooks({
    sock: member.sock,
    msg: {
      key: { id: 'shared_stk_1', remoteJid: sharedGroupJid, participant: '555555555555@lid', fromMe: false },
      message: { stickerMessage: { mimetype: 'image/webp' } },
    },
    remoteJid: sharedGroupJid,
    senderJid: '555555555555@lid',
    senderName: 'Member 5',
    ownerPhone: memberPhone,
    prefix: '.',
    botName: 'MR ALI MD',
    ownerName: 'Mr Ali',
    rawText: '',
  });
  assert.equal(memStkRes, false);
  assert.equal(member.out.length, memBeforeSticker, 'Non-admin session MUST NOT trigger antisticker');

  const adm1BeforeSticker = admin1.out.length;
  const adm1StkRes = await runPassiveFolderHooks({
    sock: admin1.sock,
    msg: {
      key: { id: 'shared_stk_1', remoteJid: sharedGroupJid, participant: '555555555555@lid', fromMe: false },
      message: { stickerMessage: { mimetype: 'image/webp' } },
    },
    remoteJid: sharedGroupJid,
    senderJid: '555555555555@lid',
    senderName: 'Member 5',
    ownerPhone: admin1Phone,
    prefix: '.',
    botName: 'MR ALI MD',
    ownerName: 'Mr Ali',
    rawText: '',
  });
  assert.equal(adm1StkRes, true);
  assert.ok(admin1.out.slice(adm1BeforeSticker).some((m) => m.content?.delete?.id === 'shared_stk_1'));
});

test('VIP Elite Member System handles simultaneous joiners, contact names, long titles, DP errors, image-send failures, and non-join/leave updates safely', async () => {
  const { recordKnownContactName } = await import('./messageCache.ts');
  const { sendGroupNotification } = await import('./folderCommandExecutor.ts');
  const sharpMod = (await import('sharp')).default;
  const httpMod = await import('http');

  const botNum = '923001119999';
  const groupJid = '120363000777666555@g.us';
  const longGroupName = 'Ali Gillani Ultra VIP Tech, AI Automation & Bot Testing Network 2026';

  const tealDp = await sharpMod({
    create: { width: 160, height: 160, channels: 3, background: { r: 20, g: 184, b: 166 } },
  })
    .png()
    .toBuffer();

  const srv = httpMod.createServer((req, res) => {
    if (req.url === '/good-dp.png') {
      res.writeHead(200, { 'Content-Type': 'image/png' });
      res.end(tealDp);
    } else if (req.url === '/bad-html') {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end('<html>not an image</html>');
    } else {
      res.writeHead(404);
      res.end();
    }
  });
  await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', () => resolve()));
  const port = (srv.address() as any).port;

  try {
    const sent: Array<{ jid: string; content: any }> = [];
    let failSecondSend = false;

    const sock: any = {
      user: { id: `${botNum}:1@s.whatsapp.net`, lid: '999999999999@lid', name: 'ALI-MD BOT' },
      sendMessage: async (jid: string, content: any) => {
        if (failSecondSend && content?.image && String(content?.caption || '').includes('923008880002')) {
          throw new Error('simulated transport failure');
        }
        sent.push({ jid, content });
        return { key: { id: `vip_${sent.length}`, remoteJid: jid, fromMe: true } };
      },
      groupMetadata: async (jid: string) => ({
        id: jid,
        subject: longGroupName,
        participants: [
          { id: '999999999999@lid', phoneNumber: `${botNum}@s.whatsapp.net`, admin: 'superadmin' },
          { id: '888888888801@lid', phoneNumber: '923008880001@s.whatsapp.net', admin: null },
          { id: '888888888802@lid', phoneNumber: '923008880002@s.whatsapp.net', admin: null },
          { id: '888888888803@lid', phoneNumber: '923008880003@s.whatsapp.net', admin: null },
        ],
      }),
      profilePictureUrl: async (jid: string) => {
        if (jid.includes('923008880001')) return `http://127.0.0.1:${port}/good-dp.png`;
        if (jid.includes('923008880002')) return `http://127.0.0.1:${port}/bad-html`;
        throw new Error('privacy-hidden');
      },
      signalRepository: {
        lidMapping: { getPNForLID: async () => null, getLIDForPN: async () => null },
      },
    };

    const runAdminCmd = async (text: string) => {
      await handleCommand(text, {
        sock,
        senderName: 'Admin',
        remoteJid: groupJid,
        senderJid: `${botNum}@s.whatsapp.net`,
        ownerPhone: botNum,
        rawMessage: {
          key: { id: `cmd_${Date.now()}_${Math.random()}`, remoteJid: groupJid, participant: '999999999999@lid', fromMe: true },
          message: { conversation: text },
        },
      });
    };

    await runAdminCmd('.welcome on');
    await runAdminCmd('.goodbye on');

    // Record a very long WhatsApp pushName for member 1
    recordKnownContactName(['923008880001@s.whatsapp.net', '888888888801@lid'], 'Muhammad Abdullah Al-Mansoor VIP Developer');

    // Multiple simultaneous joiners (one with valid DP, one returning HTML error, one privacy-hidden)
    const beforeMultiJoin = sent.length;
    await runGroupParticipantsHooks({
      sock,
      update: {
        id: groupJid,
        action: 'add',
        participants: [
          { id: '888888888801@lid', phoneNumber: '923008880001@s.whatsapp.net' },
          { id: '888888888802@lid', phoneNumber: '923008880002@s.whatsapp.net', notify: 'Zainab Fatima' },
          { id: '888888888803@lid', phoneNumber: '923008880003@s.whatsapp.net' },
        ],
      },
      ownerPhone: botNum,
    });

    const multiJoinMsgs = sent.slice(beforeMultiJoin);
    assert.equal(multiJoinMsgs.length, 3, 'Expected one 1200x520 PNG card per simultaneous joiner');
    for (const m of multiJoinMsgs) {
      assert.ok(Buffer.isBuffer(m.content?.image));
      const meta = await sharpMod(m.content.image).metadata();
      assert.equal(meta.width, 1200);
      assert.equal(meta.height, 520);
    }

    // Unrelated group actions (promote / demote / subject) MUST NOT trigger welcome or goodbye
    const beforePromote = sent.length;
    await runGroupParticipantsHooks({
      sock,
      update: {
        id: groupJid,
        action: 'promote',
        participants: [{ id: '888888888801@lid', phoneNumber: '923008880001@s.whatsapp.net' }],
      },
      ownerPhone: botNum,
    });
    assert.equal(sent.length, beforePromote, 'Promote action must not send Welcome or Goodbye notification');

    // Leave event + image send failure resilience: one participant send fails safely without crashing
    failSecondSend = true;
    const beforeMultiLeave = sent.length;
    await runGroupParticipantsHooks({
      sock,
      update: {
        id: groupJid,
        action: 'remove',
        participants: [
          { id: '888888888801@lid', phoneNumber: '923008880001@s.whatsapp.net' },
          { id: '888888888802@lid', phoneNumber: '923008880002@s.whatsapp.net' },
        ],
      },
      ownerPhone: botNum,
    });
    const leaveMsgs = sent.slice(beforeMultiLeave);
    assert.equal(leaveMsgs.length, 1, 'Expected first goodbye card to succeed even when second send throws safely');
    const leaveMeta = await sharpMod(leaveMsgs[0].content.image).metadata();
    assert.equal(leaveMeta.width, 1200);
    assert.equal(leaveMeta.height, 520);
    assert.ok(String(leaveMsgs[0].content.caption || '').includes('A MEMBER HAS LEFT THE GROUP'));

    // Safe error handling when sendMessage throws directly on sendGroupNotification
    const okFailedSend = await sendGroupNotification({
      type: 'welcome',
      sock,
      proxiedSock: {
        ...sock,
        sendMessage: async () => {
          throw new Error('network down');
        },
      },
      groupId: groupJid,
      groupName: longGroupName,
      memberCount: 4,
      botName: 'ALI-MD BOT',
      template: 'Welcome @user to @group!',
      entry: { id: '888888888803@lid', phoneNumber: '923008880003@s.whatsapp.net' },
      mergedParticipants: [],
    });
    assert.equal(okFailedSend, false, 'Expected failed sendMessage to return false gracefully without crashing');
  } finally {
    srv.close();
  }
});

test('Antisticker catches Audio Stickers, Lottie/ephemeral/view-once stickers without false positives, and .asticker creates playable audio stickers', async () => {
  const { detectStickerOrAudioSticker } = await import('./folderCommandExecutor.ts');
  const { sanitizeOutgoingPayload, buildBrandConfig, shouldForwardCommandReply } = await import('./brandingSanitizer.ts');
  const sharpMod = (await import('sharp')).default;
  const fsMod = await import('fs');
  const pathMod = await import('path');
  const { execFileSync } = await import('child_process');
  const ffmpegPathMod = await import('ffmpeg-static');

  // 1) Pure detection coverage across sticker & audio-sticker structures
  assert.equal(detectStickerOrAudioSticker({ stickerMessage: { mimetype: 'image/webp' } }).kind, 'sticker');
  assert.equal(
    detectStickerOrAudioSticker({ ephemeralMessage: { message: { stickerMessage: { isAnimated: true } } } }).kind,
    'sticker'
  );
  assert.equal(
    detectStickerOrAudioSticker({ viewOnceMessageV2: { message: { lottieStickerMessage: { message: {} } } } }).kind,
    'lottie_sticker'
  );
  assert.equal(detectStickerOrAudioSticker({ stickerPackMessage: { name: 'Fun Pack' } }).kind, 'sticker_pack');
  assert.equal(
    detectStickerOrAudioSticker({ documentMessage: { mimetype: 'image/webp', fileName: 'fun.webp' } }).kind,
    'webp_document'
  );
  assert.equal(
    detectStickerOrAudioSticker({
      audioMessage: {
        ptt: true,
        mimetype: 'audio/ogg; codecs=opus',
        contextInfo: {
          externalAdReply: {
            title: 'Audio Sticker',
            mediaType: 1,
            renderLargerThumbnail: true,
            thumbnail: Buffer.from([1, 2, 3]),
          },
        },
      },
    }).kind,
    'audio_sticker'
  );
  assert.equal(
    detectStickerOrAudioSticker({
      audioMessage: {
        ptt: true,
        accessibilityLabel: 'Voice Sticker',
        mimetype: 'audio/ogg; codecs=opus',
      },
    }).kind,
    'audio_sticker'
  );
  // Normal voice notes & normal human voice replies to a real message MUST NOT be flagged
  assert.equal(
    detectStickerOrAudioSticker({
      audioMessage: { ptt: true, seconds: 6, mimetype: 'audio/ogg; codecs=opus', waveform: new Uint8Array([1, 2, 3]) },
    }).isSticker,
    false
  );
  assert.equal(
    detectStickerOrAudioSticker({
      audioMessage: {
        ptt: true,
        seconds: 4,
        mimetype: 'audio/ogg; codecs=opus',
        contextInfo: { stanzaId: 'REAL_MSG_123', quotedMessage: { stickerMessage: { mimetype: 'image/webp' } } },
      },
    }).isSticker,
    false
  );

  // 2) Branding sanitizer preserves local-thumbnail externalAdReply on audio stickers & never marks audiosticker as channel-forwarded
  assert.equal(shouldForwardCommandReply('audiosticker', 'general'), false);
  assert.equal(shouldForwardCommandReply('astick', 'general'), false);
  const sanitizedAudioCard = sanitizeOutgoingPayload(
    {
      audio: Buffer.from('ogg-data'),
      ptt: true,
      mimetype: 'audio/ogg; codecs=opus',
      contextInfo: {
        externalAdReply: {
          title: 'Salam Sticker',
          body: 'ALI-MD BOT',
          mediaType: 1,
          renderLargerThumbnail: true,
          sourceType: 'audio-sticker',
          thumbnail: Buffer.from([0xff, 0xd8, 0xff]),
        },
      },
    },
    buildBrandConfig({ bot_name: 'ALI-MD BOT' }),
    { allowChannelForward: false }
  );
  assert.ok(Buffer.isBuffer(sanitizedAudioCard?.contextInfo?.externalAdReply?.thumbnail));

  // 3) Group antisticker enforcement deletes Audio Sticker AND ignores normal voice note
  const botNum = '923009998877';
  const groupJid = '120363000999111222@g.us';
  const memberJid = '923004443322@s.whatsapp.net';
  const sent: Array<{ jid: string; content: any }> = [];
  const sock: any = {
    user: { id: `${botNum}:1@s.whatsapp.net`, lid: '555111222333@lid', name: 'ALI-MD BOT' },
    sendMessage: async (jid: string, content: any) => {
      sent.push({ jid, content });
      return { key: { id: `as_${sent.length}`, remoteJid: jid, fromMe: true } };
    },
    groupMetadata: async (jid: string) => ({
      id: jid,
      subject: 'Audio Sticker Shield Group',
      participants: [
        { id: '555111222333@lid', phoneNumber: `${botNum}@s.whatsapp.net`, admin: 'admin' },
        { id: '666111222333@lid', phoneNumber: memberJid, admin: null },
      ],
    }),
    signalRepository: { lidMapping: { getPNForLID: async () => null, getLIDForPN: async () => null } },
  };

  await handleCommand('.antisticker on', {
    sock,
    senderName: 'Admin',
    remoteJid: groupJid,
    senderJid: `${botNum}@s.whatsapp.net`,
    ownerPhone: botNum,
    rawMessage: {
      key: { id: 'adm_as_on', remoteJid: groupJid, participant: '555111222333@lid', fromMe: true },
      message: { conversation: '.antisticker on' },
    },
  });

  const normalVoiceAllowed = await runPassiveFolderHooks({
    sock,
    msg: {
      key: { id: 'normal_vn_1', remoteJid: groupJid, participant: '666111222333@lid', fromMe: false },
      message: { audioMessage: { ptt: true, seconds: 5, mimetype: 'audio/ogg; codecs=opus' } },
    },
    remoteJid: groupJid,
    senderJid: memberJid,
    senderName: 'Member',
    ownerPhone: botNum,
    prefix: '.',
    botName: 'ALI-MD BOT',
    ownerName: 'Mr Ali',
    rawText: '',
  });
  assert.equal(normalVoiceAllowed, false, 'Regular voice note must NOT be blocked by antisticker');

  const beforeAudioStk = sent.length;
  const audioStickerBlocked = await runPassiveFolderHooks({
    sock,
    msg: {
      key: { id: 'aud_stk_1', remoteJid: groupJid, participant: '666111222333@lid', fromMe: false },
      message: {
        ephemeralMessage: {
          message: {
            audioMessage: {
              ptt: true,
              seconds: 4,
              mimetype: 'audio/ogg; codecs=opus',
              contextInfo: {
                externalAdReply: {
                  title: 'Funny Sound Sticker',
                  mediaType: 1,
                  renderLargerThumbnail: true,
                  thumbnail: Buffer.from([1, 2, 3, 4]),
                },
              },
            },
          },
        },
      },
    },
    remoteJid: groupJid,
    senderJid: memberJid,
    senderName: 'Member',
    ownerPhone: botNum,
    prefix: '.',
    botName: 'ALI-MD BOT',
    ownerName: 'Mr Ali',
    rawText: '',
  });
  assert.equal(audioStickerBlocked, true, 'Audio sticker MUST be caught and removed by antisticker');
  assert.ok(sent.slice(beforeAudioStk).some((m) => m.content?.delete?.id === 'aud_stk_1'));

  // 4) Native Sound Sticker (.ssound / .stickersound / .audiosticker) end-to-end verification
  const bin = (ffmpegPathMod as any).default && fsMod.existsSync((ffmpegPathMod as any).default)
    ? (ffmpegPathMod as any).default
    : 'ffmpeg';
  const tmpVidPath = pathMod.join(process.cwd(), `.tmp_astk_test_${Date.now()}.mp4`);
  try {
    execFileSync(
      bin,
      [
        '-y',
        '-f',
        'lavfi',
        '-i',
        'color=c=#10b981:s=320x320:d=1',
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=520:duration=1',
        '-c:v',
        'libx264',
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'aac',
        '-shortest',
        tmpVidPath,
      ],
      { stdio: 'ignore' }
    );
    const sampleVidBuf = fsMod.readFileSync(tmpVidPath);
    const baileys = await import('@whiskeysockets/baileys');
    const { proto, encryptedStream } = baileys as any;

    // Verify all 14 requested aliases + legacy aliases resolve to ssound
    const ssoundCmd = findFolderCommand('ssound');
    assert.ok(ssoundCmd, 'Expected .ssound command to be loaded');
    for (const alias of [
      'stickersound', 'soundsticker', 'stikersound', 'stickeraudio', 'saudio',
      'sfxsticker', 'stksound', 'sfx', 'sounds', 'soundstk', 'addsound',
      'audiosticker', 'voicesticker', 'astick',
    ]) {
      assert.equal(findFolderCommand(alias)?.name, 'ssound', `Expected .${alias} to resolve to ssound`);
    }

    // Verify all 10 built-in SFX presets & default_sticker.webp exist and are valid
    const sfxDir = pathMod.resolve(process.cwd(), 'assets', 'sfx');
    for (const presetFile of [
      'sigma.ogg', 'malik.ogg', 'famofc.ogg', 'bondo.ogg', 'boom.ogg',
      'bruh.ogg', 'fah.ogg', 'ding.ogg', 'sad.ogg', 'pad.ogg', 'default_sticker.webp',
    ]) {
      const fp = pathMod.join(sfxDir, presetFile);
      assert.ok(fsMod.existsSync(fp) && fsMod.statSync(fp).size > 1000, `Missing or empty SFX asset: ${presetFile}`);
    }

    // Track relayed Field 134 Sound Sticker payloads & mock waUploadToServer
    const relayed: Array<{ jid: string; message: any; opts: any; encodedBytes: Uint8Array }> = [];
    const uploadedBuffers: Buffer[] = [];
    sock.waUploadToServer = async (filePathOrStream: any, opts: any) => {
      const idx = uploadedBuffers.length;
      const chunks: Buffer[] = [];
      if (typeof filePathOrStream === 'string' && fsMod.existsSync(filePathOrStream)) {
        chunks.push(fsMod.readFileSync(filePathOrStream));
      }
      uploadedBuffers.push(Buffer.concat(chunks));
      return {
        mediaUrl: `https://mmg.whatsapp.net/v/t62.15575-24/mock_${opts?.mediaType || 'media'}_${idx}`,
        directPath: `/v/t62.15575-24/mock_${opts?.mediaType || 'media'}_${idx}`,
      };
    };
    sock.relayMessage = async (jid: string, message: any, opts: any) => {
      const encodedBytes = proto.Message.encode(message).finish();
      relayed.push({ jid, message, opts, encodedBytes });
      return opts?.messageId || `relay_${relayed.length}`;
    };

    // 4a) Test interactive usage guide when called with no media/args
    const beforeHelp = sent.length;
    await handleCommand('.ssound', {
      sock,
      senderName: 'Admin',
      remoteJid: `${botNum}@s.whatsapp.net`,
      senderJid: `${botNum}@s.whatsapp.net`,
      ownerPhone: botNum,
      rawMessage: {
        key: { id: 'cmd_ssound_help', remoteJid: `${botNum}@s.whatsapp.net`, fromMe: true },
        message: { conversation: '.ssound' },
      },
    });
    const helpOut = sent.slice(beforeHelp).map((m) => String(m.content?.text || '')).join('\n');
    assert.ok(helpOut.includes('STICKER SOUND EFFECTS'), `Expected sound sticker guide, got: ${helpOut}`);
    assert.ok(helpOut.includes('.ssound sigma'), 'Expected built-in presets list in guide');

    // 4b) Test direct preset (.ssound sigma) -> native Field 134 Sound Sticker encode + decode round-trip!
    const beforePreset = relayed.length;
    await handleCommand('.ssound sigma', {
      sock,
      senderName: 'Ali',
      remoteJid: `${botNum}@s.whatsapp.net`,
      senderJid: `${botNum}@s.whatsapp.net`,
      ownerPhone: botNum,
      rawMessage: {
        key: { id: 'cmd_ssound_sigma', remoteJid: `${botNum}@s.whatsapp.net`, fromMe: true },
        message: { conversation: '.ssound sigma' },
      },
    });
    assert.equal(relayed.length, beforePreset + 1, 'Expected .ssound sigma to relay a Field 134 Sound Sticker');
    const sigmaRelay = relayed[relayed.length - 1];
    const decodedDirect = proto.Message.decode(sigmaRelay.encodedBytes);
    assert.ok(decodedDirect?.audioStickerMessage?.message?.stickerMessage, 'Decoded Field 134 audioStickerMessage missing');
    assert.equal(decodedDirect.stickerMessage?.emojis, '🗿');
    assert.equal(decodedDirect.stickerMessage?.mimetype, 'image/webp');
    assert.equal(Boolean(decodedDirect.stickerMessage?.isAnimated), false, 'Static preset sound sticker must not be marked animated');
    assert.equal(decodedDirect.stickerMessage?.width, 512);
    assert.equal(decodedDirect.stickerMessage?.height, 512);
    assert.equal(decodedDirect.stickerMessage?.audioMessage?.mimetype, 'audio/ogg; codecs=opus');
    assert.equal(Boolean(decodedDirect.stickerMessage?.audioMessage?.ptt), false, 'Sound sticker audio ptt must be unset');
    // Also verify detectStickerOrAudioSticker catches decoded native Field 134 Sound Stickers!
    assert.equal(detectStickerOrAudioSticker(decodedDirect).kind, 'audio_sticker');

    const soundStickerProtoMod: any = await import('../bot-runtime/lib/soundStickerProto.cjs');
    const detectAnimatedWebp = soundStickerProtoMod.detectAnimatedWebp || soundStickerProtoMod.default?.detectAnimatedWebp;
    assert.equal(
      detectAnimatedWebp(fsMod.readFileSync(pathMod.join(sfxDir, 'default_sticker.webp'))),
      false,
      'Static default_sticker.webp must not be detected as animated'
    );

    // Verify nested deviceSentMessage (Self-DM) encode + decode round-trip!
    const wrappedBytes = proto.Message.encode({
      deviceSentMessage: {
        destinationJid: `${botNum}@s.whatsapp.net`,
        message: sigmaRelay.message,
      },
    }).finish();
    const decodedWrapped = proto.Message.decode(wrappedBytes);
    assert.equal(
      decodedWrapped?.deviceSentMessage?.message?.stickerMessage?.audioMessage?.mimetype,
      'audio/ogg; codecs=opus',
      'Nested Self-DM deviceSentMessage must preserve Field 134 Sound Sticker audio'
    );

    // 4c) Test short video reply (.ssound) -> animated WebP + Opus OGG Sound Sticker
    const httpMod = await import('http');
    if (typeof encryptedStream === 'function') {
      const enc = await encryptedStream(sampleVidBuf, 'video');
      const chunks: Buffer[] = [];
      for await (const c of enc.encFilePath ? fsMod.createReadStream(enc.encFilePath) : enc.stream) {
        chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c));
      }
      const encBuf = Buffer.concat(chunks);
      if (enc.encFilePath) {
        try { fsMod.unlinkSync(enc.encFilePath); } catch {}
      }
      const encSrv = httpMod.createServer((_req, res) => {
        res.writeHead(200, { 'Content-Type': 'application/octet-stream' });
        res.end(encBuf);
      });
      await new Promise<void>((resolve) => encSrv.listen(0, '127.0.0.1', () => resolve()));
      const ePort = (encSrv.address() as any).port;
      try {
        const beforeVid = relayed.length;
        await handleCommand('.ssound', {
          sock,
          senderName: 'Ali',
          remoteJid: `${botNum}@s.whatsapp.net`,
          senderJid: `${botNum}@s.whatsapp.net`,
          ownerPhone: botNum,
          rawMessage: {
            key: { id: 'cmd_ssound_vid', remoteJid: `${botNum}@s.whatsapp.net`, fromMe: true },
            message: {
              extendedTextMessage: {
                text: '.ssound',
                contextInfo: {
                  stanzaId: 'quoted_vid_1',
                  participant: `${botNum}@s.whatsapp.net`,
                  quotedMessage: {
                    videoMessage: {
                      url: `http://127.0.0.1:${ePort}/media.enc`,
                      mimetype: 'video/mp4',
                      seconds: 1,
                      mediaKey: enc.mediaKey,
                      fileSha256: enc.fileSha256,
                      fileEncSha256: enc.fileEncSha256,
                      fileLength: enc.fileLength,
                    },
                  },
                },
              },
            },
          },
        });
        assert.equal(relayed.length, beforeVid + 1, 'Expected .ssound on video to relay Field 134 Sound Sticker');
        const decodedVidStk = proto.Message.decode(relayed[relayed.length - 1].encodedBytes);
        assert.equal(decodedVidStk?.stickerMessage?.audioMessage?.mimetype, 'audio/ogg; codecs=opus');
        assert.equal(decodedVidStk?.stickerMessage?.emojis, '🎬');
        assert.equal(decodedVidStk?.stickerMessage?.isAnimated, true, 'Video sound sticker MUST set isAnimated=true');
        assert.equal(
          decodedVidStk?.audioStickerMessage?.message?.stickerMessage?.isAnimated,
          true,
          'Inner Field 134 video stickerMessage MUST preserve isAnimated=true'
        );
        assert.equal(decodedVidStk?.stickerMessage?.mimetype, 'image/webp');
        assert.equal(decodedVidStk?.stickerMessage?.width, 512);
        assert.equal(decodedVidStk?.stickerMessage?.height, 512);
        const rawVidStickerBytes = Number(decodedVidStk?.stickerMessage?.fileLength || 0);
        assert.ok(
          rawVidStickerBytes > 100 && rawVidStickerBytes <= 500 * 1024,
          `Animated video sound sticker must stay under WhatsApp 500KB limit (got ${rawVidStickerBytes} bytes)`
        );
      } finally {
        encSrv.close();
      }

      // 4d) Two-step pairing (reply audio -> reply photo) + .ssound get extraction from decoded Field 134 Sound Sticker
      const oggBuf = fsMod.readFileSync(pathMod.join(sfxDir, 'boom.ogg'));
      const pngBuf = await sharpMod({
        create: { width: 128, height: 128, channels: 4, background: { r: 16, g: 185, b: 129, alpha: 1 } },
      })
        .png()
        .toBuffer();

      const encryptMedia = async (rawBuf: Buffer, kind: string) => {
        const res = await encryptedStream(rawBuf, kind);
        const bufChunks: Buffer[] = [];
        for await (const c of res.encFilePath ? fsMod.createReadStream(res.encFilePath) : res.stream) {
          bufChunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c));
        }
        if (res.encFilePath) {
          try { fsMod.unlinkSync(res.encFilePath); } catch {}
        }
        return { meta: res, data: Buffer.concat(bufChunks) };
      };

      const encAud = await encryptMedia(oggBuf, 'audio');
      const encImg = await encryptMedia(pngBuf, 'image');
      const pairSrv = httpMod.createServer((req, res) => {
        res.writeHead(200, { 'Content-Type': 'application/octet-stream' });
        res.end(req.url === '/aud' ? encAud.data : encImg.data);
      });
      await new Promise<void>((resolve) => pairSrv.listen(0, '127.0.0.1', () => resolve()));
      const pPort = (pairSrv.address() as any).port;
      try {
        const beforePairStep1 = sent.length;
        await handleCommand('.ssound', {
          sock,
          senderName: 'Ali',
          remoteJid: `${botNum}@s.whatsapp.net`,
          senderJid: `${botNum}@s.whatsapp.net`,
          ownerPhone: botNum,
          rawMessage: {
            key: { id: 'cmd_ssound_pair1', remoteJid: `${botNum}@s.whatsapp.net`, fromMe: true },
            message: {
              extendedTextMessage: {
                text: '.ssound',
                contextInfo: {
                  quotedMessage: {
                    audioMessage: {
                      url: `http://127.0.0.1:${pPort}/aud`,
                      mimetype: 'audio/ogg; codecs=opus',
                      seconds: 2,
                      mediaKey: encAud.meta.mediaKey,
                      fileSha256: encAud.meta.fileSha256,
                      fileEncSha256: encAud.meta.fileEncSha256,
                      fileLength: encAud.meta.fileLength,
                    },
                  },
                },
              },
            },
          },
        });
        assert.ok(
          sent.slice(beforePairStep1).some((m) => String(m.content?.text || '').includes('Audio saved!')),
          'Expected Step 1 audio reply to confirm Audio saved!'
        );

        const beforePairStep2 = relayed.length;
        await handleCommand('.stickersound', {
          sock,
          senderName: 'Ali',
          remoteJid: `${botNum}@s.whatsapp.net`,
          senderJid: `${botNum}@s.whatsapp.net`,
          ownerPhone: botNum,
          rawMessage: {
            key: { id: 'cmd_ssound_pair2', remoteJid: `${botNum}@s.whatsapp.net`, fromMe: true },
            message: {
              extendedTextMessage: {
                text: '.stickersound',
                contextInfo: {
                  quotedMessage: {
                    imageMessage: {
                      url: `http://127.0.0.1:${pPort}/img`,
                      mimetype: 'image/png',
                      mediaKey: encImg.meta.mediaKey,
                      fileSha256: encImg.meta.fileSha256,
                      fileEncSha256: encImg.meta.fileEncSha256,
                      fileLength: encImg.meta.fileLength,
                    },
                  },
                },
              },
            },
          },
        });
        assert.equal(relayed.length, beforePairStep2 + 1, 'Expected 2-step pairing to relay Field 134 Sound Sticker');

        // Extract audio back out of an incoming decoded Field 134 Sound Sticker via .ssound get
        const incomingSoundSticker = proto.Message.decode(relayed[relayed.length - 1].encodedBytes);
        delete incomingSoundSticker.stickerMessage.audioMessage.directPath;
        incomingSoundSticker.stickerMessage.audioMessage.url = `http://127.0.0.1:${pPort}/aud`;
        incomingSoundSticker.stickerMessage.audioMessage.mediaKey = encAud.meta.mediaKey;
        incomingSoundSticker.stickerMessage.audioMessage.fileSha256 = encAud.meta.fileSha256;
        incomingSoundSticker.stickerMessage.audioMessage.fileEncSha256 = encAud.meta.fileEncSha256;
        incomingSoundSticker.stickerMessage.audioMessage.fileLength = encAud.meta.fileLength;

        const beforeExtract = sent.length;
        await handleCommand('.ssound get', {
          sock,
          senderName: 'Ali',
          remoteJid: `${botNum}@s.whatsapp.net`,
          senderJid: `${botNum}@s.whatsapp.net`,
          ownerPhone: botNum,
          rawMessage: {
            key: { id: 'cmd_ssound_get', remoteJid: `${botNum}@s.whatsapp.net`, fromMe: true },
            message: {
              extendedTextMessage: {
                text: '.ssound get',
                contextInfo: {
                  quotedMessage: incomingSoundSticker,
                },
              },
            },
          },
        });
        const extractedAudio = sent.slice(beforeExtract).find((m) => Buffer.isBuffer(m.content?.audio));
        assert.ok(
          extractedAudio && extractedAudio.content.audio.length === oggBuf.length,
          'Expected .ssound get to extract exact audio buffer from incoming Field 134 Sound Sticker'
        );
      } finally {
        pairSrv.close();
      }
    }
  } finally {
    try { fsMod.unlinkSync(tmpVidPath); } catch {}
  }
});

test('group moderation settings fire mutation listener and hot-reload cleanly when SQLite bridge is restored after RAM cache init', async () => {
  const {
    setOnGroupStoreMutatedListener,
    reloadRuntimeDatabaseFromBridge,
  } = await import('./folderCommandExecutor.ts');
  const { botDb } = await import('../server/db.ts');

  const botNum = '923005559988';
  const groupJid = '120363999000111222@g.us';
  const adminJid = '923001111111@s.whatsapp.net';
  const memberJid = '923002222222@s.whatsapp.net';
  const { sock } = createMockSock(botNum);
  const originalStore = botDb.getSettings()['group_moderation_store_json'];

  let mutationCalls = 0;
  setOnGroupStoreMutatedListener(() => {
    mutationCalls++;
  });

  try {
    // 1. Initialize runtime cache first, then toggle .antisticker on via handleCommand
    await handleCommand('.antisticker on', {
      sock,
      senderName: 'Admin',
      remoteJid: groupJid,
      senderJid: adminJid,
      ownerPhone: botNum,
      rawMessage: {
        key: { id: 'persist_ast_on', remoteJid: groupJid, participant: adminJid, fromMe: false },
        message: { conversation: '.antisticker on' },
      },
    });
    assert.ok(mutationCalls >= 1, 'Expected group moderation mutation to trigger Cloud Vault sync listener');
    const persistedJson = botDb.getSettings()['group_moderation_store_json'];
    assert.ok(persistedJson && persistedJson.includes('120363999000111222@g.us'));

    // 2. Simulate late Cloud Vault restore writing newer group toggles directly to SQLite AFTER database.cjs RAM cache initialized
    const lateGroupJid = '120363999000999888@g.us';
    const baseStore = JSON.parse(persistedJson);
    baseStore.groups[`${botNum}::${lateGroupJid}`] = {
      antilink: 'delete',
      antisticker: true,
      welcome: true,
      goodbye: true,
      _updatedAt: Date.now() + 5000,
    };
    botDb.updateSetting('group_moderation_store_json', JSON.stringify(baseStore));
    const callsBeforeReload = mutationCalls;
    reloadRuntimeDatabaseFromBridge();

    // Reloading from SQLite bridge must NOT re-trigger outbound Cloud Vault mutation loop
    assert.equal(mutationCalls, callsBeforeReload);

    // Passive antisticker hook must immediately see late-restored antisticker=true for lateGroupJid!
    const sentMessages: Array<{ jid: string; content: any; opts: any }> = [];
    const checkSock: any = {
      ...sock,
      sendMessage: async (jid: string, content: any, opts: any = {}) => {
        sentMessages.push({ jid, content, opts });
        return { key: { id: `chk_${sentMessages.length}`, remoteJid: jid, fromMe: true } };
      },
    };
    const blocked = await runPassiveFolderHooks({
      sock: checkSock,
      ownerPhone: botNum,
      remoteJid: lateGroupJid,
      senderJid: memberJid,
      senderName: 'Member',
      prefix: '.',
      botName: 'ALI-MD BOT',
      ownerName: 'Mr Ali',
      rawText: '',
      msg: {
        key: {
          id: 'late_restore_stk_1',
          remoteJid: lateGroupJid,
          participant: memberJid,
          fromMe: false,
        },
        message: {
          stickerMessage: { mimetype: 'image/webp' },
        },
      },
    });
    assert.equal(blocked, true);
    assert.ok(
      sentMessages.some((m) => Boolean(m.content?.delete) && m.jid === lateGroupJid),
      'Expected antisticker protection to enforce immediately after reloadRuntimeDatabaseFromBridge()'
    );
  } finally {
    setOnGroupStoreMutatedListener(null);
    if (originalStore !== undefined) {
      botDb.updateSetting('group_moderation_store_json', originalStore);
    } else {
      botDb.updateSetting(
        'group_moderation_store_json',
        JSON.stringify({ groups: {}, chats: {}, warnings: {}, global: {}, sudo: [] })
      );
    }
    reloadRuntimeDatabaseFromBridge();
  }
});

test('primary commands override secondary alias collisions, local sticker fallbacks (.attp, .bratgpt) produce WebP buffers, and all 8 new VIP commands execute cleanly', async () => {
  // 1. Primary commands must win over secondary aliases registered by earlier files
  assert.equal(findFolderCommand('deep')?.name, 'deep');
  assert.equal(findFolderCommand('devil')?.name, 'devil');
  assert.equal(findFolderCommand('heart')?.name, 'heart');
  assert.equal(findFolderCommand('rate')?.name, 'rate');
  assert.equal(findFolderCommand('pickone')?.name, 'pickone');
  assert.equal(findFolderCommand('rolldice')?.name, 'rolldice');
  assert.equal(findFolderCommand('edit')?.name, 'imix');

  const { sock, sentMessages } = createMockSock('923000000001');
  const remoteJid = '923002222222@s.whatsapp.net';

  const runCmd = async (rawText: string) => {
    const before = sentMessages.length;
    await handleCommand(rawText, {
      sock,
      senderName: 'Ali',
      remoteJid,
      senderJid: remoteJid,
      rawMessage: {
        key: { id: `vip_${Date.now()}_${Math.random()}`, remoteJid, fromMe: false },
        message: { conversation: rawText },
      },
      customCommands: [],
    });
    return sentMessages.slice(before);
  };

  // 2. .attp generates a real WebP sticker Buffer via /usr/bin/ffmpeg drawtext or sharp SVG fallback
  const attpMsgs = await runCmd('.attp MR ALI MD');
  assert.ok(
    attpMsgs.some((m) => Buffer.isBuffer(m.content?.sticker)),
    `Expected .attp to send a WebP sticker Buffer, got: ${JSON.stringify(attpMsgs.map((m) => m.content))}`
  );

  // 3. New VIP command: .qibla
  const qiblaMsgs = await runCmd('.qibla Lahore');
  assert.ok(
    qiblaMsgs.some((m) => String(m.content?.text || '').includes('QIBLA COMPASS') && String(m.content?.text || '').includes('Lahore')),
    'Expected .qibla Lahore to return Qibla bearing & distance'
  );

  // 4. New VIP command: .netspeed (and alias .serverping)
  const speedMsgs = await runCmd('.netspeed');
  assert.ok(
    speedMsgs.some((m) => String(m.content?.text || '').includes('SERVER SPEED BENCHMARK')),
    'Expected .netspeed to return live server speed benchmark'
  );

  // 5. New VIP command: .vipbio
  const bioMsgs = await runCmd('.vipbio islamic');
  assert.ok(
    bioMsgs.some((m) => String(m.content?.text || '').includes('VIP BIO GENERATOR') && String(m.content?.text || '').includes('Alhamdulillah')),
    'Expected .vipbio islamic to return Islamic VIP bios'
  );

  // 6. New VIP command: .rizzline
  const rizzMsgs = await runCmd('.rizzline @Sara');
  assert.ok(
    rizzMsgs.some((m) => String(m.content?.text || '').includes('VIP RIZZ LINE')),
    'Expected .rizzline to return a rizz line'
  );

  // 7. New VIP command: .colorinfo
  const colorMsgs = await runCmd('.colorinfo emerald');
  assert.ok(
    colorMsgs.some((m) => String(m.content?.text || '').includes('#10B981') && String(m.content?.text || '').includes('rgb(16, 185, 129)')),
    'Expected .colorinfo emerald to inspect #10B981'
  );

  // 8. New VIP command: .textstats
  const statsMsgs = await runCmd('.textstats MR ALI MD is the fastest WhatsApp bot.');
  assert.ok(
    statsMsgs.some((m) => String(m.content?.text || '').includes('TEXT STATISTICS') && String(m.content?.text || '').includes('Words:')),
    'Expected .textstats to analyze word and character counts'
  );

  // 9. New VIP command: .pomodoro
  const pomoMsgs = await runCmd('.pomodoro 90 Exam Prep');
  assert.ok(
    pomoMsgs.some((m) => String(m.content?.text || '').includes('POMODORO PLANNER') && String(m.content?.text || '').includes('Exam Prep')),
    'Expected .pomodoro to build a study sprint plan'
  );

  // 10. New VIP command: .ghprofile
  const ghMsgs = await runCmd('.ghprofile torvalds');
  assert.ok(
    ghMsgs.some((m) => String(m.content?.text || '').includes('GITHUB DEVELOPER')),
    'Expected .ghprofile to return GitHub developer profile card'
  );
});

test('.song recovers when first CDN URL returns 404, and .video delivers >90MB video as MP4 document without maxContentLength error', async () => {
  const { createRequire } = await import('module');
  const req = createRequire(import.meta.url);
  const ytProxy = req('../bot-runtime/utils/ytFallbackAxios.cjs');
  const axios = req('axios');
  const origGet = axios.get;
  const origPost = axios.post;

  const fakeMp3 = Buffer.concat([Buffer.from('ID3'), Buffer.alloc(6000, 0xbb)]);
  const largeMp4 = Buffer.alloc(91 * 1024 * 1024);
  largeMp4.write('ftypisom', 4, 'ascii');
  let saw404 = false;
  let arslanAttempts = 0;

  try {
    ytProxy.resetTiooCircuitBreaker();

    axios.post = async (url: string) => {
      if (String(url) === ytProxy.YTDOWNLOADER_RESOLVE_ENDPOINT) {
        return {
          status: 200,
          data: {
            videoId: 'LargeVid123',
            title: 'One Hour Documentary',
            prepared: {
              views: {
                'video:360': { status: 'ready', saveUrl: '/api/file?token=large_hour_mp4' },
              },
            },
          },
        };
      }
      throw new Error(`Unexpected POST in 404/large test: ${url}`);
    };

    axios.get = async (url: string, cfg?: any) => {
      const u = String(url);
      // 1) .song 404 recovery flow
      if (u.startsWith('https://www.youtube.com/oembed')) {
        return { status: 200, data: { title: 'Faded', author_name: 'Alan Walker' } };
      }
      if (u.startsWith(ytProxy.TIOO_YT_ENDPOINT)) {
        return {
          status: 200,
          data: { status: true, title: 'Faded', mp3: 'https://cdn.example/dead_404.mp3' },
        };
      }
      if (u === 'https://cdn.example/dead_404.mp3') {
        saw404 = true;
        const err: any = new Error('Request failed with status code 404');
        err.response = { status: 404 };
        throw err;
      }
      if (u.startsWith('https://arslan-apis-v2.vercel.app/download/ytmp3')) {
        arslanAttempts++;
        if (arslanAttempts === 1) {
          throw new Error('Temporary arslan miss on initial resolve');
        }
        return {
          status: 200,
          data: {
            status: true,
            result: {
              status: true,
              metadata: { title: 'Faded' },
              download: { url: 'https://cdn.example/alive_fallback.mp3' },
            },
          },
        };
      }
      if (u === 'https://cdn.example/alive_fallback.mp3') {
        return { status: 200, headers: { 'content-type': 'audio/mpeg' }, data: fakeMp3 };
      }
      if (u.startsWith(ytProxy.SAAVN_SEARCH_ENDPOINT) || u.startsWith('https://www.jiosaavn.com/api.php')) {
        return { status: 200, data: { results: [] } };
      }
      if (u.startsWith(ytProxy.AUDIUS_SEARCH_ENDPOINT)) {
        return { status: 200, data: { data: [] } };
      }
      // 2) .video >90MB download & document delivery
      if (u === 'https://ytdownloader.tech/api/file?token=large_hour_mp4') {
        assert.equal(cfg?.maxContentLength, Infinity, 'Expected .video to set maxContentLength: Infinity');
        return { status: 200, headers: { 'content-type': 'video/mp4' }, data: largeMp4 };
      }
      if (u.startsWith(ytProxy.ASWIN_YTV_ENDPOINT)) {
        return { status: 200, data: { status: false } };
      }
      throw new Error(`Unexpected GET in 404/large test: ${u}`);
    };

    const { sock: songSock, sentMessages: songMsgs } = createMockSock('923000000001');
    await handleCommand('.song https://www.youtube.com/watch?v=Test404Song', {
      sock: songSock,
      senderName: 'Ali',
      remoteJid: '923002222222@s.whatsapp.net',
      senderJid: '923002222222@s.whatsapp.net',
      rawMessage: {
        key: { id: 'song_404_test', remoteJid: '923002222222@s.whatsapp.net', fromMe: false },
        message: { conversation: '.song https://www.youtube.com/watch?v=Test404Song' },
      },
    });
    assert.equal(saw404, true);
    assert.ok(
      songMsgs.some((m) => Buffer.isBuffer(m.content?.audio) && m.content.audio.length >= 6000),
      'Expected .song to recover via alternate provider when primary URL returns HTTP 404'
    );

    const { sock: vidSock, sentMessages: vidMsgs } = createMockSock('923000000001');
    await handleCommand('.video https://youtu.be/LargeVid123', {
      sock: vidSock,
      senderName: 'Ali',
      remoteJid: '923002222222@s.whatsapp.net',
      senderJid: '923002222222@s.whatsapp.net',
      rawMessage: {
        key: { id: 'vid_large_test', remoteJid: '923002222222@s.whatsapp.net', fromMe: false },
        message: { conversation: '.video https://youtu.be/LargeVid123' },
      },
    });
    assert.ok(
      vidMsgs.some(
        (m) =>
          Buffer.isBuffer(m.content?.document) &&
          m.content.document.length === largeMp4.length &&
          m.content.mimetype === 'video/mp4'
      ),
      'Expected .video >90MB to deliver cleanly as an MP4 document without hitting maxContentLength error'
    );
  } finally {
    axios.get = origGet;
    axios.post = origPost;
    ytProxy.resetTiooCircuitBreaker();
  }
});

test('.remini, .enhance, .hd, and .hdr enhance quoted, direct-captioned, view-once, and sticker images reliably without dead external APIs', async () => {
  const fs = await import('fs');

  const smallJpg = await sharp({
    create: { width: 200, height: 150, channels: 3, background: { r: 45, g: 110, b: 195 } },
  })
    .jpeg({ quality: 75 })
    .toBuffer();

  const stickerWebp = await sharp({
    create: { width: 128, height: 128, channels: 4, background: { r: 220, g: 80, b: 90, alpha: 0.5 } },
  })
    .webp()
    .toBuffer();

  const encJpg = await baileys.encryptedStream(smallJpg, 'image');
  const encJpgBuf = fs.readFileSync(encJpg.encFilePath);
  try { fs.unlinkSync(encJpg.encFilePath); } catch {}

  const encSticker = await baileys.encryptedStream(stickerWebp, 'sticker');
  const encStickerBuf = fs.readFileSync(encSticker.encFilePath);
  try { fs.unlinkSync(encSticker.encFilePath); } catch {}

  const server = http.createServer((req, res) => {
    const buf = req.url?.includes('sticker') ? encStickerBuf : encJpgBuf;
    res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': buf.length });
    res.end(buf);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as any;
  const imgUrl = `http://127.0.0.1:${addr.port}/img.enc`;
  const stickerUrl = `http://127.0.0.1:${addr.port}/sticker.enc`;

  try {
    const jid = '923002222222@s.whatsapp.net';

    // 1. .remini replying to a quoted imageMessage -> sends to valid chatJid with upscaled HD JPEG
    const { sock: sock1, sentMessages: msgs1 } = createMockSock('923000000001');
    await handleCommand('.remini', {
      sock: sock1,
      senderName: 'Ali',
      remoteJid: jid,
      senderJid: jid,
      rawMessage: {
        key: { id: 'rem_1', remoteJid: jid, fromMe: false },
        message: {
          extendedTextMessage: {
            text: '.remini',
            contextInfo: {
              stanzaId: 'q_img_1',
              participant: jid,
              quotedMessage: {
                imageMessage: {
                  url: imgUrl,
                  mediaKey: encJpg.mediaKey,
                  fileEncSha256: encJpg.fileEncSha256,
                  fileSha256: encJpg.fileSha256,
                  mimetype: 'image/jpeg',
                },
              },
            },
          },
        },
      },
    });
    const out1 = msgs1.find((m) => Buffer.isBuffer(m.content?.image));
    assert.ok(out1, 'Expected .remini to send an enhanced image buffer');
    assert.equal(out1.jid, jid, 'Expected .remini to send to exact remoteJid (never undefined)');
    const meta1 = await sharp(out1.content.image).metadata();
    assert.ok((meta1.width || 0) >= 600 && (meta1.height || 0) >= 450, `Expected 3x HD upscale, got ${meta1.width}x${meta1.height}`);

    // 2. .enhance sent directly as caption on an imageMessage (no quotedMessage)
    const { sock: sock2, sentMessages: msgs2 } = createMockSock('923000000001');
    await handleCommand('.enhance', {
      sock: sock2,
      senderName: 'Ali',
      remoteJid: jid,
      senderJid: jid,
      rawMessage: {
        key: { id: 'enh_1', remoteJid: jid, fromMe: false },
        message: {
          imageMessage: {
            caption: '.enhance',
            url: imgUrl,
            mediaKey: encJpg.mediaKey,
            fileEncSha256: encJpg.fileEncSha256,
            fileSha256: encJpg.fileSha256,
            mimetype: 'image/jpeg',
          },
        },
      },
    });
    const out2 = msgs2.find((m) => Buffer.isBuffer(m.content?.image));
    assert.ok(out2, 'Expected direct captioned .enhance to send enhanced image buffer');
    assert.equal(out2.jid, jid);
    const meta2 = await sharp(out2.content.image).metadata();
    assert.ok((meta2.width || 0) >= 600);

    // 3. .hd replying to a View-Once wrapped imageMessage inside ephemeral chat
    const { sock: sock3, sentMessages: msgs3 } = createMockSock('923000000001');
    await handleCommand('.hd', {
      sock: sock3,
      senderName: 'Ali',
      remoteJid: jid,
      senderJid: jid,
      rawMessage: {
        key: { id: 'hd_1', remoteJid: jid, fromMe: false },
        message: {
          ephemeralMessage: {
            message: {
              extendedTextMessage: {
                text: '.hd',
                contextInfo: {
                  stanzaId: 'q_vo_1',
                  participant: jid,
                  quotedMessage: {
                    viewOnceMessageV2: {
                      message: {
                        imageMessage: {
                          url: imgUrl,
                          mediaKey: encJpg.mediaKey,
                          fileEncSha256: encJpg.fileEncSha256,
                          fileSha256: encJpg.fileSha256,
                          mimetype: 'image/jpeg',
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
    });
    const out3 = msgs3.find((m) => Buffer.isBuffer(m.content?.image));
    assert.ok(out3, `Expected .hd to send enhanced image buffer, got: ${JSON.stringify(msgs3.map((m) => m.content?.text))}`);
    assert.equal(out3.jid, jid);
    const meta3 = await sharp(out3.content.image).metadata();
    assert.ok((meta3.width || 0) >= 600 && (meta3.height || 0) >= 450);

    // 4. .hdr replying to a WebP stickerMessage -> enhances cleanly to HD JPEG
    const { sock: sock4, sentMessages: msgs4 } = createMockSock('923000000001');
    await handleCommand('.hdr', {
      sock: sock4,
      senderName: 'Ali',
      remoteJid: jid,
      senderJid: jid,
      rawMessage: {
        key: { id: 'hdr_1', remoteJid: jid, fromMe: false },
        message: {
          extendedTextMessage: {
            text: '.hdr',
            contextInfo: {
              stanzaId: 'q_stk_1',
              participant: jid,
              quotedMessage: {
                stickerMessage: {
                  url: stickerUrl,
                  mediaKey: encSticker.mediaKey,
                  fileEncSha256: encSticker.fileEncSha256,
                  fileSha256: encSticker.fileSha256,
                  mimetype: 'image/webp',
                },
              },
            },
          },
        },
      },
    });
    const out4 = msgs4.find((m) => Buffer.isBuffer(m.content?.image));
    assert.ok(out4, 'Expected .hdr on sticker to send enhanced JPEG image');
    const meta4 = await sharp(out4.content.image).metadata();
    assert.equal(meta4.format, 'jpeg');
    assert.ok((meta4.width || 0) >= 384);

    // 5. Missing image -> sends helpful prompt instead of crashing
    const { sock: sock5, sentMessages: msgs5 } = createMockSock('923000000001');
    await handleCommand('.remini', {
      sock: sock5,
      senderName: 'Ali',
      remoteJid: jid,
      senderJid: jid,
      rawMessage: {
        key: { id: 'rem_empty', remoteJid: jid, fromMe: false },
        message: { conversation: '.remini' },
      },
    });
    assert.ok(msgs5.some((m) => /reply to an image/i.test(String(m.content?.text || ''))));
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});





