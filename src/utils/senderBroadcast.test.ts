import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSenderBroadcastSummary,
  findSenderSessionMatch,
  normalizeBroadcastPhone,
  validateSenderBroadcastRequest,
} from './senderBroadcast.ts';

test('normalizeBroadcastPhone cleans international formats and trunk zeros', () => {
  assert.equal(normalizeBroadcastPhone('+92 300 1234567'), '923001234567');
  assert.equal(normalizeBroadcastPhone('0092-300-1234567'), '923001234567');
  assert.equal(normalizeBroadcastPhone('+92 03001234567'), '923001234567');
  assert.equal(normalizeBroadcastPhone('+44 7911 123456'), '447911123456');
});

test('validateSenderBroadcastRequest rejects invalid sender, empty recipients, or blank message', () => {
  const badSender = validateSenderBroadcastRequest({
    senderPhone: '0300',
    recipients: ['923001112233'],
    message: 'Hello',
  });
  assert.equal(badSender.valid, false);

  const emptyRecipients = validateSenderBroadcastRequest({
    senderPhone: '+923001234567',
    recipients: [],
    message: 'Hello',
  });
  assert.equal(emptyRecipients.valid, false);

  const blankMessage = validateSenderBroadcastRequest({
    senderPhone: '+923001234567',
    recipients: ['+923001112233'],
    message: '   \n  ',
  });
  assert.equal(blankMessage.valid, false);

  const tooLongMessage = validateSenderBroadcastRequest({
    senderPhone: '+923001234567',
    recipients: ['+923001112233'],
    message: 'a'.repeat(4097),
  });
  assert.equal(tooLongMessage.valid, false);
});

test('validateSenderBroadcastRequest normalizes, deduplicates, and preserves valid recipients', () => {
  const res = validateSenderBroadcastRequest({
    senderPhone: ' +92 300-1234567 ',
    recipients: ['+923001112233', '923001112233', '0044 7911 123456', 'bad-num'],
    message: '  *System Update* live now!  ',
  });

  assert.equal(res.valid, true);
  if (res.valid) {
    assert.equal(res.senderPhone, '923001234567');
    assert.deepEqual(res.recipients, ['923001112233', '447911123456']);
    assert.deepEqual(res.invalidRecipients, ['bad-num']);
    assert.equal(res.message, '*System Update* live now!');
  }
});

test('findSenderSessionMatch distinguishes empty, invalid, online, standby, and not_found', () => {
  const sessions = [
    { phoneNumber: '923001111111', connectionStatus: 'close', serverName: 'Server 1 (Primary)' },
    { phoneNumber: '923001111111', connectionStatus: 'open', serverName: 'Server 2', workerUrl: 'https://w2.example.com' },
    { phoneNumber: '923002222222', connectionStatus: 'close', serverName: 'Server 1 (Primary)' },
  ];

  assert.equal(findSenderSessionMatch('', sessions).matchStatus, 'empty');
  assert.equal(findSenderSessionMatch('123', sessions).matchStatus, 'invalid');

  const online = findSenderSessionMatch('+92 300 1111111', sessions);
  assert.equal(online.matchStatus, 'online');
  assert.equal(online.session?.serverName, 'Server 2');

  const standby = findSenderSessionMatch('923002222222', sessions);
  assert.equal(standby.matchStatus, 'standby');
  assert.equal(standby.session?.serverName, 'Server 1 (Primary)');

  const missing = findSenderSessionMatch('+14155552671', sessions);
  assert.equal(missing.matchStatus, 'not_found');
  assert.equal(missing.session, null);
});

test('buildSenderBroadcastSummary counts successes and failures cleanly', () => {
  const summary = buildSenderBroadcastSummary({
    senderPhone: '923001234567',
    results: [
      { phone: '923001111111', jid: '923001111111@s.whatsapp.net', ok: true, messageId: 'm1' },
      { phone: '923002222222', jid: '923002222222@s.whatsapp.net', ok: false, error: 'Timed out' },
      { phone: '923003333333', jid: '923003333333@s.whatsapp.net', ok: true, messageId: 'm2' },
    ],
  });

  assert.equal(summary.senderPhone, '923001234567');
  assert.equal(summary.total, 3);
  assert.equal(summary.sent, 2);
  assert.equal(summary.failed, 1);
  assert.deepEqual(summary.errors, ['+923002222222: Timed out']);
});
