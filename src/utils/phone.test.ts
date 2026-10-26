import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizePhoneNumber,
  validatePhoneNumber,
  formatPairingCode,
  sanitizePairingCode,
  validatePairingCode,
  parseAutoJoinLink,
} from './phone.ts';

test('normalizePhoneNumber removes non-digit characters', () => {
  assert.equal(normalizePhoneNumber('+1 (555) 234-5678', '+1'), '15552345678');
  assert.equal(normalizePhoneNumber('555-234-5678', '+1'), '15552345678');
});

test('normalizePhoneNumber handles Pakistani numbers and strips accidental 0 after country code', () => {
  // Standard with 0
  assert.equal(normalizePhoneNumber('0317 7348529', '+92'), '923177348529');
  // Without leading 0
  assert.equal(normalizePhoneNumber('3177348529', '+92'), '923177348529');
  // Accidental 0 after +92: +92 0300 1234567 -> 923001234567
  assert.equal(normalizePhoneNumber('+92 0300 1234567', '+92'), '923001234567');
  // Accidental 0 after +92 with different country selected
  assert.equal(normalizePhoneNumber('+92 0300 1234567', '+1'), '923001234567');
  // Full international number typed in directly
  assert.equal(normalizePhoneNumber('923177348529', '+92'), '923177348529');
  // 00 international prefix
  assert.equal(normalizePhoneNumber('00923177348529', '+92'), '923177348529');
});

test('normalizePhoneNumber handles UK and other countries correctly', () => {
  // UK leading 0 dropped
  assert.equal(normalizePhoneNumber('07123 456789', '+44'), '447123456789');
  // Accidental 0 after +44
  assert.equal(normalizePhoneNumber('+44 07123 456789', '+44'), '447123456789');
});

test('validatePhoneNumber validates length and format', () => {
  assert.equal(validatePhoneNumber('').valid, false);
  assert.equal(validatePhoneNumber('123').valid, false);
  assert.equal(validatePhoneNumber('0317 7348529', '+92').valid, true);
  assert.equal(validatePhoneNumber('0317 7348529', '+92').normalized, '923177348529');
});

test('formatPairingCode formats 8-character string with middle dash', () => {
  assert.equal(formatPairingCode('12345678'), '1234-5678');
  assert.equal(formatPairingCode('abcdEFGH'), 'ABCD-EFGH');
  assert.equal(formatPairingCode('ABCD-EFGH'), 'ABCD-EFGH');
});

test('sanitizePairingCode handles AL1XMD24 and ALIXMD24 distinctly', () => {
  assert.equal(sanitizePairingCode('AL1XMD24'), 'AL1XMD24');
  assert.equal(sanitizePairingCode('ALIXMD24'), 'ALIXMD24');
  assert.equal(sanitizePairingCode('alixmd24'), 'ALIXMD24');
  assert.equal(sanitizePairingCode('al1xmd24'), 'AL1XMD24');
  assert.equal(sanitizePairingCode('AL1X-MD24'), 'AL1XMD24');
  assert.equal(sanitizePairingCode('ALIX-MD24'), 'ALIXMD24');
  assert.equal(sanitizePairingCode('BOSS7788'), 'BOSS7788');
  assert.equal(sanitizePairingCode(''), 'AL1XMD24');
});

test('validatePairingCode checks length and normalizes', () => {
  assert.equal(validatePairingCode('').valid, false);
  assert.equal(validatePairingCode('12345').valid, false);
  assert.equal(validatePairingCode('1234567890').valid, false);
  const result1 = validatePairingCode('AL1XMD24');
  assert.equal(result1.valid, true);
  assert.equal(result1.normalized, 'AL1XMD24');
  const result2 = validatePairingCode('ALIXMD24');
  assert.equal(result2.valid, true);
  assert.equal(result2.normalized, 'ALIXMD24');
});

test('parseAutoJoinLink handles direct newsletter JIDs, channel URLs, and group URLs', () => {
  // Direct @newsletter JID
  const jidRes = parseAutoJoinLink('120363403978278535@newsletter');
  assert.equal(jidRes.valid, true);
  assert.equal(jidRes.type, 'channel');
  assert.equal(jidRes.resolvedJid, '120363403978278535@newsletter');

  // Channel Invite URL
  const channelUrlRes = parseAutoJoinLink('https://whatsapp.com/channel/0029Va4K0PZ4Crfhj3P5kO2m');
  assert.equal(channelUrlRes.valid, true);
  assert.equal(channelUrlRes.type, 'channel');
  assert.equal(channelUrlRes.inviteCode, '0029Va4K0PZ4Crfhj3P5kO2m');

  // Bare numbers converted to @newsletter
  const numRes = parseAutoJoinLink('120363403978278535');
  assert.equal(numRes.valid, true);
  assert.equal(numRes.type, 'channel');
  assert.equal(numRes.resolvedJid, '120363403978278535@newsletter');

  // Group Invite URL
  const groupUrlRes = parseAutoJoinLink('https://chat.whatsapp.com/AbcDef12345678');
  assert.equal(groupUrlRes.valid, true);
  assert.equal(groupUrlRes.type, 'group');
  assert.equal(groupUrlRes.inviteCode, 'AbcDef12345678');

  // Invalid input
  assert.equal(parseAutoJoinLink('').valid, false);
  assert.equal(parseAutoJoinLink('https://google.com').valid, false);
});
