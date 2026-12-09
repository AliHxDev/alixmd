import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createRequire } from 'node:module';
import {
  decodeBinaryContentToUtf8,
  parseMexPayloadSafely,
  extractRichNewsletterMeta,
  isBenignNewsletterFollowError,
} from './newsletterPayload';
import { extractNewsletterFromMexPayload } from '../bot/autoTiktok';

const require = createRequire(import.meta.url);

test('parseMexPayloadSafely handles binary protobuf payload starting with control byte + ":12036340..." without throwing SyntaxError', () => {
  // Exact failure shape reported by user: Unexpected token ' ', " :12036340"... is not valid JSON
  const binaryBuf = Buffer.from('\x12:120363403978278535@newsletter\x1a\x0bMR ALI TEST', 'utf8');
  const res = parseMexPayloadSafely(binaryBuf);

  assert.equal(res.isBinaryFallback, true);
  assert.equal(res.data, null);
  assert.equal(res.extractedJid, '120363403978278535@newsletter');
});

test('parseMexPayloadSafely handles Uint8Array JSON and binary-prefixed JSON slices safely', () => {
  const jsonBytes = new Uint8Array(
    Buffer.from(
      JSON.stringify({
        data: {
          xwa2_newsletter: {
            id: '120363409988776655@newsletter',
            thread_metadata: {
              name: { text: 'Ali Tech Channel' },
              subscribers_count: '4210',
              verification: 'VERIFIED',
              invite: '0029Vb78kB48kyyJDcRGII1m',
            },
          },
        },
      }),
      'utf8'
    )
  );
  const parsed = parseMexPayloadSafely(jsonBytes);
  assert.equal(parsed.isBinaryFallback, false);
  assert.equal(parsed.extractedJid, '120363409988776655@newsletter');
  assert.equal(parsed.data?.data?.xwa2_newsletter?.id, '120363409988776655@newsletter');

  // Leading binary framing bytes before valid JSON
  const framed = Buffer.from('\x01\x02{"id":"120363401122334455@newsletter","name":"Framed"}\x00', 'utf8');
  const framedRes = parseMexPayloadSafely(framed);
  assert.equal(framedRes.isBinaryFallback, false);
  assert.equal(framedRes.data?.id, '120363401122334455@newsletter');

  // Rich metadata extraction from nested MEX payload
  const rich = extractRichNewsletterMeta(parsed.data);
  assert.ok(rich);
  assert.equal(rich.jid, '120363409988776655@newsletter');
  assert.equal(rich.name, 'Ali Tech Channel');
  assert.equal(rich.subscribers, 4210);
  assert.equal(rich.verified, true);
  assert.equal(rich.invite, '0029Vb78kB48kyyJDcRGII1m');
});

test('extractNewsletterFromMexPayload decodes raw Buffer/Uint8Array binary responses containing @newsletter', () => {
  const binaryBuf = Buffer.from('\x0a:120363405566778899@newsletter\x12\x05hello', 'utf8');
  const extracted = extractNewsletterFromMexPayload(binaryBuf, '0029Vb78kB48kyyJDcRGII1m');
  assert.ok(extracted);
  assert.equal(extracted.jid, '120363405566778899@newsletter');

  const uint8 = new Uint8Array(binaryBuf);
  assert.equal(decodeBinaryContentToUtf8(uint8).includes('120363405566778899@newsletter'), true);
});

test('isBenignNewsletterFollowError recognizes both 409 already-following and binary JSON.parse errors', () => {
  assert.equal(isBenignNewsletterFollowError(new Error('already subscribed (409)')), true);
  assert.equal(
    isBenignNewsletterFollowError(new SyntaxError(`Unexpected token '\x12', "\x12:12036340"... is not valid JSON`)),
    true
  );
  assert.equal(isBenignNewsletterFollowError(new Error('Network connection reset')), false);
});

test('patched Baileys executeWMexQuery never throws SyntaxError on binary newsletter result node', async () => {
  const mexMod = await import('@whiskeysockets/baileys/lib/Socket/mex.js');
  const binaryNode = {
    tag: 'iq',
    attrs: { type: 'result' },
    content: [
      {
        tag: 'result',
        attrs: {},
        content: Buffer.from('\x12:120363403978278535@newsletter\x1a\x04join', 'utf8'),
      },
    ],
  };

  const res: any = await mexMod.executeWMexQuery(
    { newsletter_id: '120363403978278535@newsletter' },
    '24404358912487870',
    'xwa2_newsletter_join_v2',
    async () => binaryNode,
    () => 'tag_1'
  );

  assert.equal(res.id, '120363403978278535@newsletter');
  assert.equal(res.__binaryResult, true);
});

test('.getcid replaces .getjid and resolves full Channel Info + Newsletter JID from channel link even when newsletterMetadata throws JSON error', async () => {
  const { findFolderCommand, executeFolderCommand } = await import('../bot/folderCommandExecutor');
  assert.equal(findFolderCommand('getjid'), undefined, 'Expected .getjid to be removed in favor of .getcid');
  const foundGetCid = findFolderCommand('getcid');
  assert.ok(foundGetCid);
  assert.equal(foundGetCid.name, 'getcid');
  assert.ok(findFolderCommand('jid'));
  assert.ok(findFolderCommand('getnewsletter'));
  assert.ok(findFolderCommand('chinfo'));
  assert.ok(findFolderCommand('chid'));

  const sent: any[] = [];

  // Mock socket where newsletterMetadata('invite') throws the exact binary JSON error,
  // forcing fallback to safe w:mex query + JID metadata enrichment!
  const mockSock: any = {
    user: { id: '923000000001@s.whatsapp.net', name: 'ALI-MD TEST' },
    generateMessageTag: () => 't1',
    async sendMessage(jid: string, content: any) {
      sent.push({ jid, content });
      return { key: { id: `m_${sent.length}`, remoteJid: jid, fromMe: true } };
    },
    async newsletterMetadata(type: string, key: string) {
      if (type === 'invite') {
        throw new SyntaxError(`Unexpected token ' ', " :12036340"... is not valid JSON`);
      }
      if (type === 'jid' && key === '120363409876543210@newsletter') {
        return {
          id: '120363409876543210@newsletter',
          thread_metadata: {
            name: { text: 'MR ALI OFFICIAL' },
            description: { text: 'Official bot updates & tools' },
            subscribers_count: '15840',
            verification: 'VERIFIED',
            invite: '0029Vb78kB48kyyJDcRGII1m',
            creation_time: '1710000000',
          },
        };
      }
      return null;
    },
    async query() {
      return {
        tag: 'iq',
        attrs: { type: 'result' },
        content: [
          {
            tag: 'result',
            attrs: {},
            content: Buffer.from('\x12:120363409876543210@newsletter', 'utf8'),
          },
        ],
      };
    },
  };

  const mockMsg: any = {
    key: { remoteJid: '923001234567@s.whatsapp.net', fromMe: false, id: 'm1' },
    message: { conversation: '.getcid https://whatsapp.com/channel/0029Vb78kB48kyyJDcRGII1m/142' },
  };

  await executeFolderCommand(foundGetCid, {
    sock: mockSock,
    msg: mockMsg,
    args: ['https://whatsapp.com/channel/0029Vb78kB48kyyJDcRGII1m/142'],
    commandName: 'getcid',
    rawText: '.getcid https://whatsapp.com/channel/0029Vb78kB48kyyJDcRGII1m/142',
    remoteJid: '923001234567@s.whatsapp.net',
    senderJid: '923001234567@s.whatsapp.net',
    senderName: 'Test User',
    ownerPhone: '923000000001',
    prefix: '.',
    botName: 'MR ALI MD',
    ownerName: 'MR ALI',
    uptimeSec: 120,
  });

  const msgPayload = sent.find((s) => typeof s.content?.caption === 'string' || typeof s.content?.text === 'string');
  const textReply = msgPayload?.content?.caption || msgPayload?.content?.text || '';
  assert.match(textReply, /MR ALI OFFICIAL/);
  assert.match(textReply, /120363409876543210@newsletter/);
  assert.match(textReply, /15,840/);
  assert.match(textReply, /Verified/);
  assert.match(textReply, /#142/);
  assert.match(textReply, /https:\/\/whatsapp\.com\/channel\/0029Vb78kB48kyyJDcRGII1m/);
});

test('.getcid and .chinfo extract Newsletter JID & Channel Info from forwarded channel post, and .jid preserves normal chat JID lookup', async () => {
  const { findFolderCommand, executeFolderCommand } = await import('../bot/folderCommandExecutor');
  const getCidCmd = findFolderCommand('getcid');
  const chInfoCmd = findFolderCommand('chinfo');
  const jidCmd = findFolderCommand('jid');
  assert.ok(getCidCmd);
  assert.ok(chInfoCmd);
  assert.ok(jidCmd);

  const sentFwd: any[] = [];
  const mockSock: any = {
    user: { id: '923000000001@s.whatsapp.net', name: 'ALI-MD TEST' },
    async sendMessage(jid: string, content: any) {
      sentFwd.push({ jid, content });
      return { key: { id: `f_${sentFwd.length}`, remoteJid: jid, fromMe: true } };
    },
    async newsletterMetadata(type: string, key: string) {
      if (type === 'jid' && key === '120363401111222233@newsletter') {
        return {
          id: '120363401111222233@newsletter',
          name: 'Ali Updates',
          subscribers: 920,
          invite: '0029VaTestCode12345',
          description: 'Daily updates',
        };
      }
      return null;
    },
  };

  // Case A: Reply to a forwarded WhatsApp Channel post with .getcid
  const fwdMsg: any = {
    key: { remoteJid: '120363000000000000@g.us', fromMe: false, id: 'm2' },
    message: {
      extendedTextMessage: {
        text: '.getcid',
        contextInfo: {
          quotedMessage: {
            extendedTextMessage: {
              text: 'Hello subscribers!',
              contextInfo: {
                forwardedNewsletterMessageInfo: {
                  newsletterJid: '120363401111222233@newsletter',
                  newsletterName: 'Ali Updates',
                  serverMessageId: 55,
                },
              },
            },
          },
        },
      },
    },
  };

  await executeFolderCommand(getCidCmd, {
    sock: mockSock,
    msg: fwdMsg,
    args: [],
    commandName: 'getcid',
    rawText: '.getcid',
    remoteJid: '120363000000000000@g.us',
    senderJid: '923001234567@s.whatsapp.net',
    senderName: 'Test User',
    ownerPhone: '923000000001',
    prefix: '.',
    botName: 'MR ALI MD',
    ownerName: 'MR ALI',
    uptimeSec: 120,
  });

  const fwdText = sentFwd.find((s) => typeof s.content?.text === 'string')?.content?.text || '';
  assert.match(fwdText, /120363401111222233@newsletter/);
  assert.match(fwdText, /Ali Updates/);
  assert.match(fwdText, /#55/);

  // Case B: Regular group chat with .jid still returns group JID cleanly
  const sentPlain: any[] = [];
  const plainSock: any = {
    user: { id: '923000000001@s.whatsapp.net', name: 'ALI-MD TEST' },
    async sendMessage(jid: string, content: any) {
      sentPlain.push({ jid, content });
      return { key: { id: `p_${sentPlain.length}`, remoteJid: jid, fromMe: true } };
    },
  };
  const plainMsg: any = {
    key: { remoteJid: '120363000000000000@g.us', fromMe: false, id: 'm3' },
    message: { conversation: '.jid' },
  };
  await executeFolderCommand(jidCmd, {
    sock: plainSock,
    msg: plainMsg,
    args: [],
    commandName: 'jid',
    rawText: '.jid',
    remoteJid: '120363000000000000@g.us',
    senderJid: '923001234567@s.whatsapp.net',
    senderName: 'Test User',
    ownerPhone: '923000000001',
    prefix: '.',
    botName: 'MR ALI MD',
    ownerName: 'MR ALI',
    uptimeSec: 120,
  });
  const plainText = sentPlain.find((s) => typeof s.content?.text === 'string')?.content?.text || '';
  assert.equal(plainText, '120363000000000000@g.us');
});

test('.getcid and .chinfo both send channel profile picture (from picture direct_path or profilePictureUrl fallback) with Channel Info & Newsletter JID caption', async () => {
  const { findFolderCommand, executeFolderCommand } = await import('../bot/folderCommandExecutor');
  const getCidCmd = findFolderCommand('getcid');
  const chInfoCmd = findFolderCommand('chinfo');
  assert.ok(getCidCmd);
  assert.ok(chInfoCmd);

  const sent: any[] = [];
  const mockSock: any = {
    user: { id: '923000000001@s.whatsapp.net', name: 'ALI-MD TEST' },
    async sendMessage(jid: string, content: any) {
      sent.push({ jid, content });
      return { key: { id: `c_${sent.length}`, remoteJid: jid, fromMe: true } };
    },
    async newsletterMetadata(type: string, key: string) {
      if (type === 'invite' && key === '0029Vb78kB48kyyJDcRGII1m') {
        return {
          id: '120363409876543210@newsletter',
          thread_metadata: {
            name: { text: 'MR ALI OFFICIAL' },
            subscribers_count: '24500',
            verification: 'VERIFIED',
            invite: '0029Vb78kB48kyyJDcRGII1m',
            picture: { direct_path: '/v/t61.24694-24/channel-dp-sample.jpg' },
          },
        };
      }
      return null;
    },
  };

  const mockMsg: any = {
    key: { remoteJid: '923001234567@s.whatsapp.net', fromMe: false, id: 'm_cid_1' },
    message: { conversation: '.getcid https://whatsapp.com/channel/0029Vb78kB48kyyJDcRGII1m' },
  };

  await executeFolderCommand(getCidCmd, {
    sock: mockSock,
    msg: mockMsg,
    args: ['https://whatsapp.com/channel/0029Vb78kB48kyyJDcRGII1m'],
    commandName: 'getcid',
    rawText: '.getcid https://whatsapp.com/channel/0029Vb78kB48kyyJDcRGII1m',
    remoteJid: '923001234567@s.whatsapp.net',
    senderJid: '923001234567@s.whatsapp.net',
    senderName: 'Test User',
    ownerPhone: '923000000001',
    prefix: '.',
    botName: 'MR ALI MD',
    ownerName: 'MR ALI',
    uptimeSec: 120,
  });

  const imgMsg = sent.find((s) => s.content?.image);
  assert.ok(imgMsg, 'Expected .getcid to send an image message with the channel profile picture');
  assert.equal(imgMsg.content.image.url, 'https://pps.whatsapp.net/v/t61.24694-24/channel-dp-sample.jpg');
  assert.match(imgMsg.content.caption, /120363409876543210@newsletter/);
  assert.match(imgMsg.content.caption, /MR ALI OFFICIAL/);
  assert.match(imgMsg.content.caption, /24,500/);

  // Also test .chinfo with profilePictureUrl fallback when metadata omits picture
  const sentFallback: any[] = [];
  const fallbackSock: any = {
    user: { id: '923000000001@s.whatsapp.net', name: 'ALI-MD TEST' },
    async sendMessage(jid: string, content: any) {
      sentFallback.push({ jid, content });
      return { key: { id: `cf_${sentFallback.length}`, remoteJid: jid, fromMe: true } };
    },
    async newsletterMetadata() {
      return {
        id: '120363401234123412@newsletter',
        name: 'Fallback DP Channel',
        subscribers: 500,
      };
    },
    async profilePictureUrl(jid: string) {
      if (jid === '120363401234123412@newsletter') {
        return 'https://pps.whatsapp.net/v/t61.24694-24/fallback-dp.jpg';
      }
      return '';
    },
  };

  await executeFolderCommand(chInfoCmd, {
    sock: fallbackSock,
    msg: {
      key: { remoteJid: '923001234567@s.whatsapp.net', fromMe: false, id: 'm_chinfo_2' },
      message: { conversation: '.chinfo 120363401234123412@newsletter' },
    },
    args: ['120363401234123412@newsletter'],
    commandName: 'chinfo',
    rawText: '.chinfo 120363401234123412@newsletter',
    remoteJid: '923001234567@s.whatsapp.net',
    senderJid: '923001234567@s.whatsapp.net',
    senderName: 'Test User',
    ownerPhone: '923000000001',
    prefix: '.',
    botName: 'MR ALI MD',
    ownerName: 'MR ALI',
    uptimeSec: 120,
  });

  const fallbackImgMsg = sentFallback.find((s) => s.content?.image);
  assert.ok(fallbackImgMsg, 'Expected .chinfo to fall back to profilePictureUrl when metadata omits picture');
  assert.equal(fallbackImgMsg.content.image.url, 'https://pps.whatsapp.net/v/t61.24694-24/fallback-dp.jpg');
  assert.match(fallbackImgMsg.content.caption, /120363401234123412@newsletter/);
});

test('.getcid and .chinfo immediately ask to enter a channel link when run without a link, and route cleanly via handleCommand', async () => {
  const { handleCommand } = await import('../bot/commands');

  for (const rawCmd of ['.getcid', '.chinfo', '.getcid randomtext', '.chinfo randomtext']) {
    const sent: any[] = [];
    let metadataCalls = 0;
    const mockSock: any = {
      user: { id: '923000000001@s.whatsapp.net', name: 'ALI-MD TEST' },
      async sendMessage(jid: string, content: any) {
        sent.push({ jid, content });
        return { key: { id: `e_${sent.length}`, remoteJid: jid, fromMe: true } };
      },
      async newsletterMetadata() {
        metadataCalls++;
        throw new Error('Should NOT query newsletterMetadata when no valid link is given');
      },
    };

    const start = Date.now();
    const res = await handleCommand(rawCmd, {
      senderName: 'Test User',
      sock: mockSock,
      remoteJid: '923001234567@s.whatsapp.net',
      senderJid: '923001234567@s.whatsapp.net',
      ownerPhone: '923000000001',
      prefixOverride: '.',
      rawMessage: {
        key: { remoteJid: '923001234567@s.whatsapp.net', fromMe: false, id: 'm_empty' },
        message: { conversation: rawCmd },
      },
    });
    const elapsed = Date.now() - start;

    assert.equal(metadataCalls, 0, `Expected 0 metadata calls for "${rawCmd}"`);
    assert.ok(elapsed < 500, `Expected instant response for "${rawCmd}", took ${elapsed}ms`);

    const replyText =
      (typeof res === 'string' ? res : '') ||
      sent.find((s) => typeof s.content?.text === 'string')?.content?.text ||
      '';
    assert.equal(/not recognized|command not found/i.test(replyText), false, `Command "${rawCmd}" was rejected: ${replyText}`);
    assert.match(replyText, /enter a.*WhatsApp Channel link/i, `Expected enter-link prompt for "${rawCmd}", got: ${replyText}`);
  }
});

test('channelTools races MEX queries in parallel and caches per socket for ultra-fast .chinfo / .getcid responses', async () => {
  const channelTools = require('../bot-runtime/utils/channelTools.cjs');
  let queryCount = 0;
  const mockSock: any = {
    generateMessageTag: () => `tag_${++queryCount}`,
    async newsletterMetadata() {
      throw new SyntaxError('Unexpected token binary');
    },
    async query(iq: any) {
      const qid = iq?.content?.[0]?.attrs?.query_id;
      if (qid === '6620195908089573') {
        // Simulate a hanging/slow first query ID that used to block for 4.5s sequentially
        await new Promise((r) => setTimeout(r, 1800));
        return null;
      }
      if (qid === '6563316087068696') {
        // Second query ID responds fast in 20ms — parallel race must win immediately!
        await new Promise((r) => setTimeout(r, 20));
        return {
          tag: 'iq',
          attrs: { type: 'result' },
          content: [
            {
              tag: 'result',
              content: Buffer.from(
                JSON.stringify({
                  data: {
                    xwa2_newsletter: {
                      id: '120363409998887776@newsletter',
                      thread_metadata: {
                        name: { text: 'Fast Parallel Channel' },
                        subscribers_count: '42000',
                        invite: '0029VaFastParallelTest1',
                      },
                    },
                  },
                }),
                'utf8'
              ),
            },
          ],
        };
      }
      return null;
    },
  };

  const t1 = Date.now();
  const first = await channelTools.resolve(mockSock, 'https://whatsapp.com/channel/0029VaFastParallelTest1', {
    needMeta: true,
    requireInput: true,
  });
  const firstMs = Date.now() - t1;

  assert.equal(first.jid, '120363409998887776@newsletter');
  assert.equal(first.meta.name, 'Fast Parallel Channel');
  assert.equal(first.meta.subscribers, 42000);
  assert.ok(firstMs < 800, `Expected parallel race to finish in <800ms instead of waiting for 1800ms slow query, took ${firstMs}ms`);

  // Second call on same socket must return from per-socket cache in <10ms with 0 extra queries
  const queriesBeforeCacheHit = queryCount;
  const t2 = Date.now();
  const second = await channelTools.resolve(mockSock, 'https://whatsapp.com/channel/0029VaFastParallelTest1', {
    needMeta: true,
    requireInput: true,
  });
  const secondMs = Date.now() - t2;

  assert.equal(second.jid, '120363409998887776@newsletter');
  assert.equal(second.meta.name, 'Fast Parallel Channel');
  assert.equal(queryCount, queriesBeforeCacheHit, 'Expected cached lookup to issue 0 extra queries');
  assert.ok(secondMs < 50, `Expected cached lookup to be instant, took ${secondMs}ms`);
});



