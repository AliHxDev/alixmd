import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSenderBroadcastSummary,
  collectAuthorizedCandidateWorkerUrls,
  findBlockedTargetJid,
  normalizeBroadcastPhone,
  parseTargetPhoneInput,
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

test('buildSenderBroadcastSummary aggregates deliveries and unblockedCount across senders and targets', () => {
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
