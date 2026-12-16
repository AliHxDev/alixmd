import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDeleteChatPayloads,
  buildSenderBroadcastSummary,
  buildSpamReportIqPayloads,
  collectAuthorizedCandidateWorkerUrls,
  findBlockedTargetJid,
  MAX_SENDER_BROADCAST_REPEAT_COUNT,
  normalizeBaileysTimestampSec,
  normalizeBroadcastPhone,
  parseSenderBroadcastRepeatCount,
  parseTargetPhoneInput,
  runWithConcurrency,
  SENDER_BROADCAST_FAST_TIMINGS,
  validateSenderBroadcastRequest,
} from './senderBroadcast.ts';

test('normalizeBroadcastPhone cleans international formats and trunk zeros', () => {
  assert.equal(normalizeBroadcastPhone('+92 300 1234567'), '923001234567');
  assert.equal(normalizeBroadcastPhone('0092-300-1234567'), '923001234567');
  assert.equal(normalizeBroadcastPhone('+92 03001234567'), '923001234567');
  assert.equal(normalizeBroadcastPhone('+44 7911 123456'), '447911123456');
});

test('parseTargetPhoneInput splits, validates, and deduplicates single or multi-number entries', () => {
  const single = parseTargetPhoneInput('+92 340 2748529');
  assert.deepEqual(single.validTargets, ['923402748529']);
  assert.deepEqual(single.invalidTargets, []);

  const multi = parseTargetPhoneInput('+92 300 1112233, 0044 7911 123456\n923001112233; badnum');
  assert.deepEqual(multi.validTargets, ['923001112233', '447911123456']);
  assert.deepEqual(multi.invalidTargets, ['badnum']);
});

test('validateSenderBroadcastRequest rejects missing senders, invalid target, or blank message', () => {
  const noSenders = validateSenderBroadcastRequest({
    senderPhones: [],
    targetPhones: '+923402748529',
    message: 'Salam',
  });
  assert.equal(noSenders.valid, false);

  const badTarget = validateSenderBroadcastRequest({
    senderPhones: ['923001112233'],
    targetPhones: '0300',
    message: 'Salam',
  });
  assert.equal(badTarget.valid, false);

  const blankTarget = validateSenderBroadcastRequest({
    senderPhones: ['923001112233'],
    targetPhones: '   ',
    message: 'Salam',
  });
  assert.equal(blankTarget.valid, false);

  const blankMessage = validateSenderBroadcastRequest({
    senderPhones: ['923001112233'],
    targetPhones: '+923402748529',
    message: '  \n ',
  });
  assert.equal(blankMessage.valid, false);

  const tooLongMessage = validateSenderBroadcastRequest({
    senderPhones: ['923001112233'],
    targetPhones: '+923402748529',
    message: 'a'.repeat(4097),
  });
  assert.equal(tooLongMessage.valid, false);
});

test('validateSenderBroadcastRequest accepts selected connected senders and typed target number', () => {
  const res = validateSenderBroadcastRequest({
    senderPhones: ['+92 300 1112233', '923001112233', '447911123456'],
    targetPhones: '+92 340 2748529',
    message: '  Hello from selected bots!  ',
  });

  assert.equal(res.valid, true);
  if (res.valid) {
    assert.deepEqual(res.senderPhones, ['923001112233', '447911123456']);
    assert.deepEqual(res.targetPhones, ['923402748529']);
    assert.equal(res.message, 'Hello from selected bots!');
  }
});

test('buildSenderBroadcastSummary aggregates deliveries, unblockedCount, blockedCount, and chatDeletedCount across senders and targets', () => {
  const summary = buildSenderBroadcastSummary({
    senderPhones: ['923001112233', '447911123456'],
    targetPhones: ['923402748529'],
    deliveries: [
      {
        senderPhone: '923001112233',
        targetPhone: '923402748529',
        targetJid: '923402748529@s.whatsapp.net',
        ok: true,
        unblocked: true,
        blockedAfterSend: true,
        chatDeletedAfterSend: true,
        messageId: 'm1',
        serverName: 'Server 1 (Primary)',
      },
      {
        senderPhone: '447911123456',
        targetPhone: '923402748529',
        targetJid: '923402748529@s.whatsapp.net',
        ok: false,
        error: 'Timed out',
        serverName: 'Server 2 (Worker)',
      },
    ],
  });

  assert.equal(summary.totalSenders, 2);
  assert.equal(summary.totalTargets, 1);
  assert.equal(summary.totalAttempted, 2);
  assert.equal(summary.sent, 1);
  assert.equal(summary.failed, 1);
  assert.equal(summary.unblockedCount, 1);
  assert.equal(summary.blockedCount, 1);
  assert.equal(summary.chatDeletedCount, 1);
  assert.deepEqual(summary.errors, ['+447911123456 → +923402748529: Timed out']);
});

test('collectAuthorizedCandidateWorkerUrls prioritizes authorized hints and blocks untrusted URLs', () => {
  const list = collectAuthorizedCandidateWorkerUrls({
    authorizedWorkerUrls: [
      'https://worker-a.herokuapp.com/',
      'https://primary.herokuapp.com',
      'https://worker-b.herokuapp.com',
    ],
    preferredUrls: [
      'https://evil.attacker.com',
      'https://worker-b.herokuapp.com/',
      'https://primary.herokuapp.com',
    ],
    selfAliases: ['https://primary.herokuapp.com/'],
  });

  assert.deepEqual(list, [
    'https://worker-b.herokuapp.com',
    'https://worker-a.herokuapp.com',
  ]);
});

test('findBlockedTargetJid matches phone JID, trunk/device suffix, or linked LID in sender blocklist', () => {
  const list = ['923402748529@s.whatsapp.net', '112233445566@lid', '447911123456:1@s.whatsapp.net'];

  assert.equal(findBlockedTargetJid(list, '923402748529'), '923402748529@s.whatsapp.net');
  assert.equal(findBlockedTargetJid(list, '447911123456'), '447911123456:1@s.whatsapp.net');
  assert.equal(
    findBlockedTargetJid(list, '923999999999', ['923999999999@s.whatsapp.net', '112233445566@lid']),
    '112233445566@lid'
  );
  // Baileys v7: lidMapping returns :0@lid or @hosted.lid while fetchBlocklist returns bare @lid
  assert.equal(
    findBlockedTargetJid(list, '923999999999', ['923999999999@s.whatsapp.net', '112233445566:0@lid']),
    '112233445566@lid'
  );
  assert.equal(
    findBlockedTargetJid(list, '923999999999', ['923999999999@s.whatsapp.net'], {
      '112233445566@lid': ['923999999999:0@s.whatsapp.net'],
    }),
    '112233445566@lid'
  );
  // Raw LID number should never accidentally match an unrelated PN
  assert.equal(findBlockedTargetJid(['923001112233@lid'], '923001112233', ['923001112233@s.whatsapp.net']), null);
  assert.equal(findBlockedTargetJid(list, '923001112233'), null);
});

test('normalizeBaileysTimestampSec converts ms, Long objects, and missing timestamps into Unix seconds', () => {
  assert.equal(normalizeBaileysTimestampSec(1765810000, 1765810000_000), 1765810000);
  assert.equal(normalizeBaileysTimestampSec(1765810005_000, 1000), 1765810005);
  assert.equal(normalizeBaileysTimestampSec({ toNumber: () => 1765810010 }, 1000), 1765810010);
  assert.equal(normalizeBaileysTimestampSec({ low: 1765810020 }, 1000), 1765810020);
  assert.equal(normalizeBaileysTimestampSec(undefined, 1765810030_500), 1765810030);
});

test('buildDeleteChatPayloads deduplicates device suffixes and orders PN and LID chat targets for chatModify', () => {
  const payloads = buildDeleteChatPayloads({
    sentKeyRemoteJid: '923402748529:0@s.whatsapp.net',
    targetJid: '923402748529@s.whatsapp.net',
    candidateLids: ['18492837192837:0@lid', '18492837192837@lid'],
    messageId: 'BAE5999',
    messageTimestamp: 1765810000,
  });

  assert.deepEqual(payloads, [
    {
      chatJid: '923402748529@s.whatsapp.net',
      mod: {
        delete: true,
        lastMessages: [
          {
            key: {
              remoteJid: '923402748529@s.whatsapp.net',
              fromMe: true,
              id: 'BAE5999',
            },
            messageTimestamp: 1765810000,
          },
        ],
      },
    },
    {
      chatJid: '18492837192837@lid',
      mod: {
        delete: true,
        lastMessages: [
          {
            key: {
              remoteJid: '18492837192837@lid',
              fromMe: true,
              id: 'BAE5999',
            },
            messageTimestamp: 1765810000,
          },
        ],
      },
    },
  ]);
});

test('parseSenderBroadcastRepeatCount and validateSenderBroadcastRequest validate repeat limits cleanly', () => {
  assert.deepEqual(parseSenderBroadcastRepeatCount(undefined), { valid: true, value: 1 });
  assert.deepEqual(parseSenderBroadcastRepeatCount(3), { valid: true, value: 3 });
  assert.deepEqual(parseSenderBroadcastRepeatCount(' 5 '), { valid: true, value: 5 });
  assert.deepEqual(parseSenderBroadcastRepeatCount(MAX_SENDER_BROADCAST_REPEAT_COUNT), {
    valid: true,
    value: MAX_SENDER_BROADCAST_REPEAT_COUNT,
  });

  for (const invalid of ['', '  ', '0', '-2', '1.5', 'abc', 0, -1, 2.5, MAX_SENDER_BROADCAST_REPEAT_COUNT + 1]) {
    assert.equal(parseSenderBroadcastRepeatCount(invalid).valid, false);
  }

  const validReq = validateSenderBroadcastRequest({
    senderPhones: ['923001112233'],
    targetPhones: '+923402748529',
    message: 'Repeat test',
    repeatCount: '3',
  });
  assert.equal(validReq.valid, true);
  if (validReq.valid) {
    assert.equal(validReq.repeatCount, 3);
  }

  const defaultReq = validateSenderBroadcastRequest({
    senderPhones: ['923001112233'],
    targetPhones: '+923402748529',
    message: 'Default once',
  });
  assert.equal(defaultReq.valid, true);
  if (defaultReq.valid) {
    assert.equal(defaultReq.repeatCount, 1);
  }

  const badReq = validateSenderBroadcastRequest({
    senderPhones: ['923001112233'],
    targetPhones: '+923402748529',
    message: 'Too many',
    repeatCount: MAX_SENDER_BROADCAST_REPEAT_COUNT + 1,
  });
  assert.equal(badReq.valid, false);
});

test('buildSenderBroadcastSummary aggregates repeatCount and totalMessagesSent across deliveries', () => {
  const summary = buildSenderBroadcastSummary({
    senderPhones: ['923001112233', '447911123456'],
    targetPhones: ['923402748529'],
    repeatCount: 3,
    deliveries: [
      {
        senderPhone: '923001112233',
        targetPhone: '923402748529',
        targetJid: '923402748529@s.whatsapp.net',
        ok: true,
        repeatCount: 3,
        sentCount: 3,
        reportedBeforeBlock: true,
        blockedAfterSend: true,
        chatDeletedAfterSend: true,
      },
      {
        senderPhone: '447911123456',
        targetPhone: '923402748529',
        targetJid: '923402748529@s.whatsapp.net',
        ok: true,
        repeatCount: 3,
        sentCount: 2,
        error: 'Timed out on 3rd send',
      },
    ],
  });

  assert.equal(summary.repeatCount, 3);
  assert.equal(summary.sent, 2);
  assert.equal(summary.failed, 0);
  assert.equal(summary.reportedCount, 1);
  assert.equal(summary.totalMessagesSent, 5);
});

test('buildSpamReportIqPayloads builds ordered PN and LID w:spam IQ stanzas and strips device suffixes', () => {
  const payloads = buildSpamReportIqPayloads({
    targetJid: '923402748529:0@s.whatsapp.net',
    candidateLids: ['18492837192837:2@lid'],
    messageId: 'MSG_LAST_3',
    messageTimestamp: 1765820003,
    generateId: (idx) => `tag-${idx}`,
  });

  assert.equal(payloads.length, 3);
  assert.equal(payloads[0].format, 'item_type_spam');
  assert.equal(payloads[0].iq.attrs.xmlns, 'w:spam');
  assert.equal(payloads[0].iq.attrs.id, 'tag-0');
  assert.equal(payloads[0].iq.content?.[0].content?.[0].attrs.jid, '923402748529@s.whatsapp.net');
  assert.equal(payloads[0].iq.content?.[0].content?.[0].attrs.type, 'spam');
  assert.equal(payloads[0].iq.content?.[0].content?.[0].content?.[0].attrs.id, 'MSG_LAST_3');
  assert.equal(payloads[0].iq.content?.[0].content?.[0].content?.[0].attrs.t, '1765820003');

  assert.equal(payloads[1].format, 'spam_wrapper');
  assert.equal(payloads[1].iq.content?.[0].content?.[0].content?.[0].tag, 'spam');
  assert.equal(payloads[1].iq.content?.[0].content?.[0].content?.[0].content?.[0].attrs.id, 'MSG_LAST_3');

  assert.equal(payloads[2].format, 'lid_item_type_spam');
  assert.equal(payloads[2].jid, '18492837192837@lid');
  assert.equal(payloads[2].iq.content?.[0].content?.[0].attrs.jid, '18492837192837@lid');

  assert.deepEqual(
    buildSpamReportIqPayloads({
      targetJid: '923402748529@s.whatsapp.net',
      messageId: '   ',
    }),
    []
  );
});

test('runWithConcurrency bounds parallel work and preserves item output order', async () => {
  let active = 0;
  let maxActive = 0;
  const inputs = [10, 20, 30, 40, 50, 60];
  const out = await runWithConcurrency(inputs, 3, async (val, idx) => {
    active += 1;
    if (active > maxActive) maxActive = active;
    await new Promise((r) => setTimeout(r, (inputs.length - idx) * 4));
    active -= 1;
    return val * 2;
  });

  assert.deepEqual(out, [20, 40, 60, 80, 100, 120]);
  assert.equal(maxActive, 3);
  assert.deepEqual(await runWithConcurrency([], 4, async (v) => v), []);
  assert.ok(SENDER_BROADCAST_FAST_TIMINGS.repeatDelayMs <= 50);
  assert.ok(SENDER_BROADCAST_FAST_TIMINGS.reportTotalBudgetMs <= 3000);
});
