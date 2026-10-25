import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizePhoneNumber, validatePhoneNumber, formatPairingCode } from './phone.ts';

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
