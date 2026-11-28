import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ViewOnceMessageStore,
  buildQuotedMessageKey,
  buildRevealedMediaPayload,
  extractQuotedContext,
  extractViewOnceMedia,
  unwrapNestedMessage,
} from './viewOnce.ts';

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
  assert.ok(String(imgPayload.caption).includes('View-Once Photo Revealed'));
  assert.ok(String(imgPayload.caption).includes('Hello view once'));
});

test('ViewOnceMessageStore caches incoming view-once messages and retrieves them by remoteJid + stanzaId', () => {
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

  // Incoming view-once voice note MUST be stored
  assert.equal(
    store.rememberMessage(
      {
        key: { remoteJid: '12345@s.whatsapp.net', id: 'VO_VOICE_1' },
        message: {
          viewOnceMessageV2Extension: {
            message: {
              audioMessage: { mimetype: 'audio/ogg; codecs=opus', ptt: true, seconds: 8 },
            },
          },
        },
      },
      t0
    ),
    true
  );

  const hit = store.get('12345@s.whatsapp.net', 'VO_VOICE_1', t0 + 5_000);
  assert.ok(hit);
  assert.equal(hit.key.id, 'VO_VOICE_1');

  // Expired after TTL
  assert.equal(store.get('12345@s.whatsapp.net', 'VO_VOICE_1', t0 + 70_000), null);
});
