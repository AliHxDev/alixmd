import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ViewOnceMessageStore,
  buildQuotedMessageKey,
  buildRevealedMediaPayload,
  extractQuotedContext,
  extractViewOnceMedia,
  hasDownloadableMediaUrl,
  resolvePrivateVvTargetJid,
  unwrapNestedMessage,
} from './viewOnce.ts';
import { validateCommandCode, executeJsCommand } from '../server/commandRunner.ts';

test('unwrapNestedMessage unwraps multi-layer ephemeral, deviceSent, and viewOnceV2Extension envelopes', () => {
  const nestedVoice = {
    ephemeralMessage: {
      message: {
        viewOnceMessageV2Extension: {
          message: {
            audioMessage: {
              mimetype: 'audio/ogg; codecs=opus',
              ptt: true,
              seconds: 14,
              mediaKey: new Uint8Array([1, 2, 3]),
            },
          },
        },
      },
    },
  };

  const { inner, hadViewOnceWrapper } = unwrapNestedMessage(nestedVoice);
  assert.equal(hadViewOnceWrapper, true);
  assert.ok(inner.audioMessage);
  assert.equal(inner.audioMessage.ptt, true);
  assert.equal(inner.audioMessage.seconds, 14);
});

test('extractViewOnceMedia handles view-once photo, video, round ptv video, and voice notes', () => {
  // 1. View-once image
  const img = extractViewOnceMedia(
    {
      viewOnceMessageV2: {
        message: {
          imageMessage: {
            mimetype: 'image/jpeg',
            caption: 'Secret snap',
          },
        },
      },
    },
    { requireViewOnceFlag: true }
  );
  assert.ok(img);
  assert.equal(img.kind, 'image');
  assert.equal(img.isViewOnce, true);
  assert.equal(img.caption, 'Secret snap');

  // 2. View-once video
  const vid = extractViewOnceMedia(
    {
      videoMessage: {
        viewOnce: true,
        mimetype: 'video/mp4',
        caption: 'Clip',
      },
    },
    { requireViewOnceFlag: true }
  );
  assert.ok(vid);
  assert.equal(vid.kind, 'video');
  assert.equal(vid.isViewOnce, true);

  // 3. View-once voice note (viewOnceMessageV2Extension + ptt)
  const voice = extractViewOnceMedia(
    {
      viewOnceMessageV2Extension: {
        message: {
          audioMessage: {
            mimetype: 'audio/ogg; codecs=opus',
            ptt: true,
            seconds: 9,
          },
        },
      },
    },
    { requireViewOnceFlag: true }
  );
  assert.ok(voice);
  assert.equal(voice.kind, 'audio');
  assert.equal(voice.ptt, true);
  assert.equal(voice.mimetype, 'audio/ogg; codecs=opus');
  assert.equal(voice.seconds, 9);

  // 4. Direct audioMessage with viewOnce: true (even if ptt omitted, defaults to voice note playable opus)
  const directVoice = extractViewOnceMedia(
    {
      audioMessage: {
        viewOnce: true,
        seconds: 5,
      },
    },
    { requireViewOnceFlag: true }
  );
  assert.ok(directVoice);
  assert.equal(directVoice.kind, 'audio');
  assert.equal(directVoice.ptt, true);
  assert.equal(directVoice.mimetype, 'audio/ogg; codecs=opus');
});

test('extractQuotedContext finds quoted view-once message even inside ephemeral or deviceSent reply', () => {
  const replyMsg = {
    key: { remoteJid: '923001234567@s.whatsapp.net', id: 'REPLY_ID_1' },
    message: {
      ephemeralMessage: {
        message: {
          extendedTextMessage: {
            text: '.vv',
            contextInfo: {
              stanzaId: 'ORIG_VO_VOICE_99',
              participant: '923009998888@s.whatsapp.net',
              quotedMessage: {
                viewOnceMessageV2Extension: {
                  message: {
                    audioMessage: { ptt: true, mimetype: 'audio/ogg; codecs=opus', seconds: 7 },
                  },
                },
              },
            },
          },
        },
      },
    },
  };

  const ctx = extractQuotedContext(replyMsg);
  assert.ok(ctx);
  assert.equal(ctx.stanzaId, 'ORIG_VO_VOICE_99');
  assert.equal(ctx.participant, '923009998888@s.whatsapp.net');

  const key = buildQuotedMessageKey(replyMsg, ctx, ['923001112222:14@s.whatsapp.net']);
  assert.equal(key.id, 'ORIG_VO_VOICE_99');
  assert.equal(key.remoteJid, '923001234567@s.whatsapp.net');
  assert.equal(key.fromMe, false);
  assert.equal(key.participant, '923009998888@s.whatsapp.net');
});

test('buildRevealedMediaPayload preserves playable Opus PTT voice note settings and image/video captions', () => {
  const voiceExtracted = extractViewOnceMedia({
    viewOnceMessageV2Extension: {
      message: {
        audioMessage: { mimetype: 'audio/ogg; codecs=opus', ptt: true, seconds: 12 },
      },
    },
  })!;

  const voicePayload = buildRevealedMediaPayload(voiceExtracted, Buffer.from([1, 2, 3]), '⚡ MR ALI MD');
  assert.equal(voicePayload.ptt, true);
  assert.equal(voicePayload.mimetype, 'audio/ogg; codecs=opus');
  assert.equal(voicePayload.seconds, 12);
  assert.ok(Buffer.isBuffer(voicePayload.audio));

  const imgExtracted = extractViewOnceMedia({
    viewOnceMessageV2: {
      message: {
        imageMessage: { mimetype: 'image/jpeg', caption: 'Hello view once' },
      },
    },
  })!;
  const imgPayload = buildRevealedMediaPayload(imgExtracted, Buffer.from([4, 5, 6]), '⚡ MR ALI MD');
  assert.equal(imgPayload.mimetype, 'image/jpeg');
  assert.ok(String(imgPayload.caption).includes('View-Once Image Downloaded'));
  assert.ok(String(imgPayload.caption).includes('Hello view once'));
});

test('ViewOnceMessageStore caches incoming view-once messages and retrieves across @lid and @s.whatsapp.net', () => {
  const store = new ViewOnceMessageStore({ maxEntries: 10, ttlMs: 60_000 });
  const t0 = 1_700_000_000_000;

  // Normal text message should NOT be stored
  assert.equal(
    store.rememberMessage(
      {
        key: { remoteJid: '12345@s.whatsapp.net', id: 'TXT_1' },
        message: { conversation: 'hello' },
      },
      t0
    ),
    false
  );

  // Incoming view-once voice note arriving under @lid MUST be stored
  assert.equal(
    store.rememberMessage(
      {
        key: { remoteJid: '9988776655@lid', id: 'VO_VOICE_1' },
        message: {
          viewOnceMessageV2Extension: {
            message: {
              audioMessage: {
                mimetype: 'audio/ogg; codecs=opus',
                ptt: true,
                seconds: 8,
                directPath: '/v/t62.7117-24/abc123',
                mediaKey: new Uint8Array([9, 8, 7]),
              },
            },
          },
        },
      },
      t0
    ),
    true
  );

  // Lookup by exact @lid works
  const exactHit = store.get('9988776655@lid', 'VO_VOICE_1', t0 + 5_000);
  assert.ok(exactHit);
  assert.equal(exactHit.key.id, 'VO_VOICE_1');

  // Cross-JID lookup when reply .vv arrives under @s.whatsapp.net ALSO hits the cached message!
  const crossLidHit = store.get('923001234567@s.whatsapp.net', 'VO_VOICE_1', t0 + 6_000);
  assert.ok(crossLidHit);
  assert.equal(crossLidHit.key.id, 'VO_VOICE_1');

  // Expired after TTL
  assert.equal(store.get('923001234567@s.whatsapp.net', 'VO_VOICE_1', t0 + 70_000), null);
});

test('hasDownloadableMediaUrl detects missing directPath/url vs valid media links', () => {
  assert.equal(hasDownloadableMediaUrl(null), false);
  assert.equal(hasDownloadableMediaUrl({ mediaKey: new Uint8Array([1]) }), false);
  assert.equal(hasDownloadableMediaUrl({ directPath: '/v/t62.7118-24/12345' }), true);
  assert.equal(hasDownloadableMediaUrl({ url: 'https://mmg.whatsapp.net/o1/v/t62.7118-24/12345' }), true);
});

test('resolvePrivateVvTargetJid always routes .vv2 to private DM and never leaks into friend chat or group', () => {
  // 1. Owner replies .vv2 in Friend's 1-on-1 chat -> Owner's Saved Messages DM (NOT Friend's chat!)
  const ownerInFriendChat = resolvePrivateVvTargetJid({
    remoteJid: '923119998888@s.whatsapp.net',
    fromMe: true,
    ownerPhone: '923001234567',
    sockUserId: '923001234567:42@s.whatsapp.net',
  });
  assert.equal(ownerInFriendChat.targetJid, '923001234567@s.whatsapp.net');
  assert.equal(ownerInFriendChat.isSameChat, false);

  // 2. Owner replies .vv2 when sock.user.id is a @lid -> uses ownerPhone cleanly (never creates bogus LID@s.whatsapp.net)
  const ownerWithLidSock = resolvePrivateVvTargetJid({
    remoteJid: '120363012345678901@g.us',
    fromMe: true,
    ownerPhone: '923001234567',
    sockUserId: '1849302849201:12@lid',
  });
  assert.equal(ownerWithLidSock.targetJid, '923001234567@s.whatsapp.net');
  assert.equal(ownerWithLidSock.isSameChat, false);

  // 3. Another user replies .vv2 in a Group -> that user's private DM (prefers participantAlt phone JID over @lid)
  const memberInGroup = resolvePrivateVvTargetJid({
    remoteJid: '120363012345678901@g.us',
    fromMe: false,
    participant: '5544332211@lid',
    participantAlt: '923225554444@s.whatsapp.net',
    ownerPhone: '923001234567',
  });
  assert.equal(memberInGroup.targetJid, '923225554444@s.whatsapp.net');
  assert.equal(memberInGroup.isSameChat, false);

  // 4. Another user replies .vv2 in 1-on-1 chat with bot -> Owner's private DM (does NOT echo in same chat)
  const friendInDm = resolvePrivateVvTargetJid({
    remoteJid: '923119998888@s.whatsapp.net',
    senderJid: '923119998888@s.whatsapp.net',
    fromMe: false,
    ownerPhone: '923001234567',
  });
  assert.equal(friendInDm.targetJid, '923001234567@s.whatsapp.net');
  assert.equal(friendInDm.isSameChat, false);
});

test('commandRunner validates and executes direct function plugins like vvCommand(sock, from, msg)', async () => {
  const pluginCode = `
    const { downloadContentFromMessage } = require('@whiskeysockets/baileys');
    async function vvCommand(sock, from, msg) {
      const loadEmojis = ['⏳', '🔓', '👁️'];
      for (const emoji of loadEmojis) {
        await sock.sendMessage(from, { react: { text: emoji, key: msg.key } });
      }
      const quoted = msg.message?.extendedTextMessage?.contextInfo?.quotedMessage;
      if (!quoted) return await sock.sendMessage(from, { text: '❌ Please reply to a View-Once message.' }, { quoted: msg });
    }
    module.exports = vvCommand;
  `;

  const validation = validateCommandCode(pluginCode);
  assert.equal(validation.valid, true);
  assert.equal(validation.metadata?.name, 'vv');

  const sentCalls: Array<{ jid: string; content: any }> = [];
  const fakeSock = {
    sendMessage: async (jid: string, content: any) => {
      sentCalls.push({ jid, content });
      return { key: { id: `sent_${sentCalls.length}` } };
    },
  };

  await executeJsCommand(
    pluginCode,
    fakeSock,
    {
      id: 'MSG_1',
      raw: { key: { remoteJid: '923001234567@s.whatsapp.net', id: 'MSG_1' }, message: { conversation: '.vv' } },
      remoteJid: '923001234567@s.whatsapp.net',
      senderJid: '923001234567@s.whatsapp.net',
      senderName: 'Ali',
      text: '.vv',
      isGroup: false,
    },
    [],
    {
      prefix: '.',
      botName: 'MR ALI MD',
      ownerName: 'MR ALI',
      uptimeSec: 100,
      formattedUptime: '1m 40s',
    }
  );

  assert.equal(sentCalls.length, 4);
  assert.deepEqual(
    sentCalls.slice(0, 3).map((c) => c.content?.react?.text),
    ['⏳', '🔓', '👁️']
  );
  assert.equal(sentCalls[3].content?.text, '❌ Please reply to a View-Once message.');
});


