import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizePhoneNumber,
  normalizePairingCodeDraft,
  sanitizePairingCode,
  parseAutoJoinLink,
  CROCKFORD_PAIRING_CHARS,
} from './phone';

test('normalizePairingCodeDraft converts I->1, 0/O->8, U->V live without padding short drafts', () => {
  assert.deepEqual(normalizePairingCodeDraft('ALIX'), { value: 'AL1X', adjusted: true });
  assert.deepEqual(normalizePairingCodeDraft('MRAL1V1P'), { value: 'MRAL1V1P', adjusted: false });
  assert.deepEqual(normalizePairingCodeDraft('0OIU-1234'), { value: '881V1234', adjusted: true });
  assert.deepEqual(normalizePairingCodeDraft('al1xmd2499'), { value: 'AL1XMD24', adjusted: false });
});

test('sanitizePairingCode converts custom codes to valid 8-char WhatsApp Crockford keypad characters', () => {
  const mrali = sanitizePairingCode('MRALIVIP');
  assert.equal(mrali, 'MRAL1V1P');
  assert.equal(mrali.length, 8);
  for (const ch of mrali) {
    assert.ok(CROCKFORD_PAIRING_CHARS.includes(ch), `Unexpected char ${ch}`);
  }

  const withForbidden = sanitizePairingCode('0OIU1234');
  assert.equal(withForbidden, '881V1234');
  assert.match(withForbidden, /^[1-9A-HJ-NP-TV-Z]{8}$/);

  const shortCode = sanitizePairingCode('ALI');
  assert.equal(shortCode.length, 8);
  assert.match(shortCode, /^[1-9A-HJ-NP-TV-Z]{8}$/);
});

test('normalizePhoneNumber strips leading trunk zeros and formats international numbers cleanly', () => {
  assert.equal(normalizePhoneNumber('+92 300 1234567'), '923001234567');
  assert.equal(normalizePhoneNumber('+92 0300 1234567'), '923001234567');
  assert.equal(normalizePhoneNumber('03001234567', '+92'), '923001234567');
  assert.equal(normalizePhoneNumber('923001234567', '+92'), '923001234567');
});

test('parseAutoJoinLink handles WhatsApp channel links, newsletter JIDs, and group invites', () => {
  const ch = parseAutoJoinLink('https://whatsapp.com/channel/0029VaoRxGmJpe8lgCqT1T2h');
  assert.equal(ch.valid, true);
  assert.equal(ch.type, 'channel');
  assert.equal(ch.inviteCode, '0029VaoRxGmJpe8lgCqT1T2h');

  const newsletter = parseAutoJoinLink('120363403978278535@newsletter');
  assert.equal(newsletter.valid, true);
  assert.equal(newsletter.type, 'channel');
  assert.equal(newsletter.resolvedJid, '120363403978278535@newsletter');

  const grp = parseAutoJoinLink('https://chat.whatsapp.com/AbCdEf123456789');
  assert.equal(grp.valid, true);
  assert.equal(grp.type, 'group');
  assert.equal(grp.inviteCode, 'AbCdEf123456789');
});
