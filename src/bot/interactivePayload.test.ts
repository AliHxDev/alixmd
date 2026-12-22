import test from 'node:test';
import assert from 'node:assert/strict';
import { proto, generateWAMessageFromContent } from '@whiskeysockets/baileys';
import { encodeWAMessage } from '@whiskeysockets/baileys/lib/Utils/generics.js';
import {
  isPrivateDirectChatJid,
  isRecipientSelfChat,
  resolveInteractiveUserJid,
  buildInteractiveRelayAdditionalNodes,
  buildTopLevelInteractiveMessageContent,
  sanitizeInteractiveContextInfo,
  shouldSendPairFallbackOnOutcome,
  shouldTriggerInteractiveFallback,
} from './interactivePayload';
import { buildPairStep2InteractiveOptions } from './commands';
import { buildUniformSwipeMenuCards } from './swipeMenuBuilder';
import { sanitizeOutgoingMessageProto, buildBrandConfig } from './brandingSanitizer';

test('isPrivateDirectChatJid identifies 1:1 chats vs groups/newsletters/broadcast', () => {
  assert.equal(isPrivateDirectChatJid('923001234567@s.whatsapp.net'), true);
  assert.equal(isPrivateDirectChatJid('1999888777666@lid'), true);
  assert.equal(isPrivateDirectChatJid('120363000000000@g.us'), false);
  assert.equal(isPrivateDirectChatJid('120363403978278535@newsletter'), false);
  assert.equal(isPrivateDirectChatJid('status@broadcast'), false);
});

test('resolveInteractiveUserJid prefers primary socket id matching gifted-btns and Baileys sendMessage', () => {
  const sockUser = {
    id: '923001234567:12@s.whatsapp.net',
    lid: '100200300400:12@lid',
  };
  assert.equal(
    resolveInteractiveUserJid('555666777@lid', sockUser),
    '923001234567:12@s.whatsapp.net'
  );
  assert.equal(
    resolveInteractiveUserJid('923009998888@s.whatsapp.net', sockUser),
    '923001234567:12@s.whatsapp.net'
  );
  assert.equal(
    resolveInteractiveUserJid('120363000000000@g.us', sockUser),
    '923001234567:12@s.whatsapp.net'
  );
  assert.equal(
    resolveInteractiveUserJid('555666777@lid', { lid: '100200300400:12@lid' }),
    '100200300400:12@lid'
  );
});

test('buildInteractiveRelayAdditionalNodes emits ONLY <biz> native_flow v=9 and NO <bot biz_bot="1"/> node', () => {
  for (const [jid, variant] of [
    ['923001234567@s.whatsapp.net', 'native_flow'],
    ['1234567890@lid', 'carousel'],
    ['120363000000000@g.us', 'carousel'],
  ] as const) {
    const nodes = buildInteractiveRelayAdditionalNodes(jid, variant);
    assert.equal(nodes.length, 1);
    assert.equal(nodes[0].tag, 'biz');
    assert.equal(nodes[0].content?.[0]?.tag, 'interactive');
    assert.equal(nodes[0].content?.[0]?.attrs?.type, 'native_flow');
    assert.equal(nodes[0].content?.[0]?.content?.[0]?.attrs?.v, '9');
    assert.equal(nodes[0].content?.[0]?.content?.[0]?.attrs?.name, 'mixed');
    assert.equal(
      nodes.some((n) => n.tag === 'bot'),
      false
    );
  }
});

test('sanitizeInteractiveContextInfo removes forwarding/ad fields while keeping mentions', () => {
  const dirty = {
    forwardingScore: 999,
    isForwarded: true,
    forwardedNewsletterMessageInfo: { newsletterJid: '120363@newsletter', newsletterName: 'Test' },
    externalAdReply: { title: 'Test', sourceUrl: 'https://whatsapp.com/channel/123' },
  };
  assert.equal(sanitizeInteractiveContextInfo(dirty), undefined);

  const withMentions = sanitizeInteractiveContextInfo(dirty, ['923001112233@s.whatsapp.net']);
  assert.deepEqual(withMentions, { mentionedJid: ['923001112233@s.whatsapp.net'] });

  const withExpiry = sanitizeInteractiveContextInfo({ ...dirty, expiration: 86400 });
  assert.deepEqual(withExpiry, { expiration: 86400 });
});

test('.menu interactive message encodes directly at top-level without viewOnceMessage or empty deviceListMetadata', async () => {
  const interactiveMessage = proto.Message.InteractiveMessage.create({
    header: proto.Message.InteractiveMessage.Header.create({
      title: '✦ MR ALI MD ✦',
    }),
    body: proto.Message.InteractiveMessage.Body.create({
      text: 'Main VIP Menu Body',
    }),
    footer: proto.Message.InteractiveMessage.Footer.create({
      text: '✦ Powered by ALI-MD Owner',
    }),
    nativeFlowMessage: proto.Message.InteractiveMessage.NativeFlowMessage.create({
      buttons: [
        {
          name: 'single_select',
          buttonParamsJson: JSON.stringify({ title: 'Browse 10 Categories', sections: [] }),
        },
        {
          name: 'quick_reply',
          buttonParamsJson: JSON.stringify({ display_text: '🎠 Swipe Card Menu', id: '.swipemenu' }),
        },
        {
          name: 'cta_url',
          buttonParamsJson: JSON.stringify({
            display_text: '🟢 WA Channel',
            url: 'https://whatsapp.com/channel/0029Vb78kB48kyyJDcRGII1m',
            merchant_url: 'https://whatsapp.com/channel/0029Vb78kB48kyyJDcRGII1m',
          }),
        },
      ],
    }),
  });

  const payload = buildTopLevelInteractiveMessageContent(interactiveMessage);
  assert.deepEqual(Object.keys(payload), ['interactiveMessage']);

  const waMsg = generateWAMessageFromContent('923009998888@s.whatsapp.net', payload as any, {
    userJid: '923001234567:12@s.whatsapp.net',
  });

  assert.equal(waMsg.message?.viewOnceMessage, null);
  assert.equal(waMsg.message?.messageContextInfo, null);
  assert.ok(waMsg.message?.interactiveMessage);
  assert.equal(waMsg.message?.interactiveMessage?.nativeFlowMessage?.buttons?.length, 3);

  const encoded = encodeWAMessage(waMsg.message!);
  assert.ok(encoded.length > 50);
});

test('.pair interactive card encodes cleanly with cta_copy and cta_url buttons', async () => {
  const interactiveMessage = proto.Message.InteractiveMessage.create({
    header: proto.Message.InteractiveMessage.Header.create({
      title: '🔗 PAIR CODE READY',
    }),
    body: proto.Message.InteractiveMessage.Body.create({
      text: 'Code: ABCD-1234',
    }),
    footer: proto.Message.InteractiveMessage.Footer.create({
      text: 'Tap below to copy',
    }),
    nativeFlowMessage: proto.Message.InteractiveMessage.NativeFlowMessage.create({
      buttons: [
        {
          name: 'cta_copy',
          buttonParamsJson: JSON.stringify({ display_text: '📋 Copy Code', copy_code: 'ABCD1234' }),
        },
        {
          name: 'cta_url',
          buttonParamsJson: JSON.stringify({
            display_text: '🌐 Open Pairing Portal',
            url: 'https://alixbot.site',
            merchant_url: 'https://alixbot.site',
          }),
        },
      ],
    }),
  });

  const payload = buildTopLevelInteractiveMessageContent(interactiveMessage);
  const waMsg = generateWAMessageFromContent('923009998888@s.whatsapp.net', payload as any, {
    userJid: '923001234567:12@s.whatsapp.net',
  });

  assert.equal(waMsg.message?.viewOnceMessage, null);
  assert.equal(waMsg.message?.messageContextInfo, null);
  assert.equal(waMsg.message?.interactiveMessage?.nativeFlowMessage?.buttons?.length, 2);

  const encoded = encodeWAMessage(waMsg.message!);
  assert.ok(encoded.length > 50);
});

test('.swipemenu 10-card carousel encodes directly at top-level without viewOnceMessage or empty deviceListMetadata', async () => {
  const uniformCards = buildUniformSwipeMenuCards({
    prefix: '.',
    ownerName: 'ALI-MD Owner',
  });
  assert.equal(uniformCards.length, 10);

  const cards = uniformCards.map((card) =>
    proto.Message.InteractiveMessage.create({
      header: proto.Message.InteractiveMessage.Header.create({
        title: card.title,
        subtitle: card.subtitle,
      }),
      body: proto.Message.InteractiveMessage.Body.create({ text: card.bodyText }),
      footer: proto.Message.InteractiveMessage.Footer.create({ text: card.footerText }),
      nativeFlowMessage: proto.Message.InteractiveMessage.NativeFlowMessage.create({
        buttons: [
          {
            name: 'quick_reply',
            buttonParamsJson: JSON.stringify({ display_text: card.buttonLabel, id: card.buttonId }),
          },
        ],
      }),
    })
  );

  const carouselInteractive = proto.Message.InteractiveMessage.create({
    body: proto.Message.InteractiveMessage.Body.create({ text: 'Interactive Swipe Menu' }),
    footer: proto.Message.InteractiveMessage.Footer.create({ text: 'Swipe Cards' }),
    carouselMessage: proto.Message.InteractiveMessage.CarouselMessage.create({
      cards,
      messageVersion: 1,
    }),
  });

  const payload = buildTopLevelInteractiveMessageContent(carouselInteractive);
  const waMsg = generateWAMessageFromContent('1234567890@lid', payload as any, {
    userJid: '923001234567:12@s.whatsapp.net',
  });

  assert.equal(waMsg.message?.viewOnceMessage, null);
  assert.equal(waMsg.message?.messageContextInfo, null);
  assert.equal(waMsg.message?.interactiveMessage?.carouselMessage?.cards?.length, 10);

  const encoded = encodeWAMessage(waMsg.message!);
  assert.ok(encoded.length > 500);
});

test('sanitizeOutgoingMessageProto preserves binary media keys inside top-level interactiveMessage and carouselMessage', () => {
  const mediaKey = Uint8Array.from([1, 2, 3, 4, 5, 6, 7, 8]);
  const brand = buildBrandConfig({});

  const topInteractive = {
    interactiveMessage: {
      header: {
        title: 'Menu',
        hasMediaAttachment: true,
        imageMessage: { url: 'https://mmg.whatsapp.net/test', mediaKey },
      },
      body: { text: 'Body' },
      nativeFlowMessage: { buttons: [] },
    },
  };
  const outInteractive = sanitizeOutgoingMessageProto(topInteractive, brand);
  assert.equal(outInteractive, topInteractive);
  assert.ok(outInteractive.interactiveMessage.header.imageMessage.mediaKey instanceof Uint8Array);

  const topCarousel = {
    interactiveMessage: {
      body: { text: 'Swipe' },
      carouselMessage: {
        cards: [
          {
            header: {
              hasMediaAttachment: true,
              imageMessage: { mediaKey },
            },
          },
        ],
      },
    },
  };
  const outCarousel = sanitizeOutgoingMessageProto(topCarousel, brand);
  assert.equal(outCarousel, topCarousel);
});

test('isRecipientSelfChat distinguishes self PN/LID from other DMs and groups', () => {
  const sockUser = {
    id: '923001234567:12@s.whatsapp.net',
    lid: '100200300400:12@lid',
  };
  assert.equal(isRecipientSelfChat('923001234567@s.whatsapp.net', sockUser), true);
  assert.equal(isRecipientSelfChat('100200300400@lid', sockUser), true);
  assert.equal(isRecipientSelfChat('923009998888@s.whatsapp.net', sockUser), false);
  assert.equal(isRecipientSelfChat('120363000000000@g.us', sockUser), false);
});

test('shouldTriggerInteractiveFallback triggers fallback for undelivered/errored non-self chats', () => {
  assert.equal(shouldTriggerInteractiveFallback({ delivered: true, errored: false, isSelfChat: false }), false);
  assert.equal(shouldTriggerInteractiveFallback({ delivered: false, errored: false, isSelfChat: false }), true);
  assert.equal(shouldTriggerInteractiveFallback({ delivered: false, errored: true, isSelfChat: true }), true);
  assert.equal(shouldTriggerInteractiveFallback({ delivered: false, errored: false, isSelfChat: true }), false);
});

test('buildPairStep2InteractiveOptions includes id and copy_code in cta_copy plus full fallbackText', () => {
  const step2 = buildPairStep2InteractiveOptions({
    phone: '923001234567',
    rawCode: 'ABCD1234',
    portalUrl: 'https://alixbot.site',
  });
  const copyBtn = step2.buttons.find((b) => b.name === 'cta_copy');
  assert.ok(copyBtn);
  const parsed = JSON.parse(copyBtn.buttonParamsJson);
  assert.equal(parsed.id, 'copy_ABCD1234');
  assert.equal(parsed.copy_code, 'ABCD1234');
  assert.ok(step2.fallbackText.includes('ABCD-1234'));
});

test('shouldSendPairFallbackOnOutcome triggers fallback only on explicit delivery error', () => {
  assert.equal(shouldSendPairFallbackOnOutcome({ delivered: false, errored: false }), false);
  assert.equal(shouldSendPairFallbackOnOutcome({ delivered: true, errored: false }), false);
  assert.equal(shouldSendPairFallbackOnOutcome({ delivered: true, errored: true }), false);
  assert.equal(shouldSendPairFallbackOnOutcome({ delivered: false, errored: true }), true);
});


