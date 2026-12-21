import test from 'node:test';
import assert from 'node:assert/strict';
import { proto, generateWAMessageFromContent } from '@whiskeysockets/baileys';
import { encodeWAMessage } from '@whiskeysockets/baileys/lib/Utils/generics.js';
import {
  isPrivateDirectChatJid,
  resolveInteractiveUserJid,
  buildInteractiveRelayAdditionalNodes,
  buildTopLevelInteractiveMessageContent,
} from './interactivePayload';
import { buildUniformSwipeMenuCards } from './swipeMenuBuilder';
import { sanitizeOutgoingMessageProto, buildBrandConfig } from './brandingSanitizer';

test('isPrivateDirectChatJid identifies 1:1 chats vs groups/newsletters/broadcast', () => {
  assert.equal(isPrivateDirectChatJid('923001234567@s.whatsapp.net'), true);
  assert.equal(isPrivateDirectChatJid('1999888777666@lid'), true);
  assert.equal(isPrivateDirectChatJid('120363000000000@g.us'), false);
  assert.equal(isPrivateDirectChatJid('120363403978278535@newsletter'), false);
  assert.equal(isPrivateDirectChatJid('status@broadcast'), false);
});

test('resolveInteractiveUserJid uses LID identity in @lid chats and PN id in PN/group chats', () => {
  const sockUser = {
    id: '923001234567:12@s.whatsapp.net',
    lid: '100200300400:12@lid',
  };
  assert.equal(resolveInteractiveUserJid('555666777@lid', sockUser), '100200300400:12@lid');
  assert.equal(
    resolveInteractiveUserJid('923009998888@s.whatsapp.net', sockUser),
    '923001234567:12@s.whatsapp.net'
  );
  assert.equal(
    resolveInteractiveUserJid('120363000000000@g.us', sockUser),
    '923001234567:12@s.whatsapp.net'
  );
});

test('buildInteractiveRelayAdditionalNodes injects biz + biz_bot node for 1:1 private chats and only biz for groups', () => {
  const dmNodes = buildInteractiveRelayAdditionalNodes('923001234567@s.whatsapp.net', 'native_flow');
  assert.equal(dmNodes.length, 2);
  assert.equal(dmNodes[0].tag, 'biz');
  assert.equal(dmNodes[0].content?.[0]?.content?.[0]?.attrs?.v, '9');
  assert.deepEqual(dmNodes[1], { tag: 'bot', attrs: { biz_bot: '1' } });

  const lidCarouselNodes = buildInteractiveRelayAdditionalNodes('1234567890@lid', 'carousel');
  assert.equal(lidCarouselNodes.length, 2);
  assert.equal(lidCarouselNodes[0].content?.[0]?.content?.[0]?.attrs?.v, '2');
  assert.deepEqual(lidCarouselNodes[1], { tag: 'bot', attrs: { biz_bot: '1' } });

  const groupNodes = buildInteractiveRelayAdditionalNodes('120363000000000@g.us', 'carousel');
  assert.equal(groupNodes.length, 1);
  assert.equal(groupNodes[0].tag, 'biz');
  assert.equal(groupNodes[0].content?.[0]?.content?.[0]?.attrs?.v, '2');
});

test('.menu interactive message encodes at top-level without viewOnceMessage and supports Baileys reporting token', async () => {
  const interactiveMessage = proto.Message.InteractiveMessage.create({
    header: proto.Message.InteractiveMessage.Header.create({
      title: '✦ MR ALI MD ✦',
      hasMediaAttachment: false,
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
  const waMsg = generateWAMessageFromContent('923009998888@s.whatsapp.net', payload as any, {
    userJid: '923001234567:12@s.whatsapp.net',
  });

  assert.equal(waMsg.message?.viewOnceMessage, null);
  assert.ok(waMsg.message?.interactiveMessage);
  assert.equal(waMsg.message?.interactiveMessage?.nativeFlowMessage?.buttons?.length, 3);
  assert.equal(waMsg.message?.messageContextInfo?.messageSecret?.length, 32);

  const encoded = encodeWAMessage(waMsg.message!);
  assert.ok(encoded.length > 50);
});

test('.swipemenu 10-card carousel encodes at top-level without viewOnceMessage and with 32-byte messageSecret', async () => {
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
        hasMediaAttachment: false,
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
    userJid: '999888777666:2@lid',
  });

  assert.equal(waMsg.message?.viewOnceMessage, null);
  assert.equal(waMsg.message?.interactiveMessage?.carouselMessage?.cards?.length, 10);
  assert.equal(waMsg.message?.messageContextInfo?.messageSecret?.length, 32);

  const encoded = encodeWAMessage(waMsg.message!);
  assert.ok(encoded.length > 500);
});

test('sanitizeOutgoingMessageProto preserves binary media keys inside top-level interactiveMessage and carouselMessage', () => {
  const mediaKey = Uint8Array.from([1, 2, 3, 4, 5, 6, 7, 8]);
  const brand = buildBrandConfig({});

  const topInteractive = {
    messageContextInfo: { deviceListMetadataVersion: 2 },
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
    messageContextInfo: { deviceListMetadataVersion: 2 },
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
