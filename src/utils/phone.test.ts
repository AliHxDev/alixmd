import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizePhoneNumber,
  validatePhoneNumber,
  detectCountryDialCode,
  stripInvisibleAndNormalizeDigits,
  getAlternateWhatsAppPairingPhones,
  classifyWhatsAppPairingError,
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
  assert.equal(normalizePhoneNumber('07911 123456', '+44'), '447911123456');
  assert.equal(normalizePhoneNumber('447911123456', '+44'), '447911123456');
  // Pasted foreign E.164 number even when UI dropdown is on +92 must NOT prepend 92
  assert.equal(normalizePhoneNumber('254712345678', '+92'), '254712345678');
  assert.equal(normalizePhoneNumber('97455123456', '+92'), '97455123456');
});

test('validatePhoneNumber and normalizePhoneNumber detect all international country codes without forcing +92', () => {
  const internationalSamples: Array<[string, string, string]> = [
    ['97455123456', '97455123456', '974'],          // Qatar
    ['+974 5512 3456', '97455123456', '974'],       // Qatar formatted
    ['93701234567', '93701234567', '93'],           // Afghanistan
    ['+93 070 123 4567', '93701234567', '93'],      // Afghanistan with trunk 0
    ['254712345678', '254712345678', '254'],        // Kenya
    ['+254 0712 345678', '254712345678', '254'],    // Kenya with trunk 0
    ['9647701234567', '9647701234567', '964'],      // Iraq
    ['96891234567', '96891234567', '968'],          // Oman
    ['96551234567', '96551234567', '965'],          // Kuwait
    ['97336123456', '97336123456', '973'],          // Bahrain
    ['9779841234567', '9779841234567', '977'],      // Nepal
    ['94771234567', '94771234567', '94'],           // Sri Lanka
    ['6591234567', '6591234567', '65'],             // Singapore (10 digits)
    ['61412345678', '61412345678', '61'],           // Australia
    ['+61 0412 345 678', '61412345678', '61'],      // Australia with trunk 0
    ['212612345678', '212612345678', '212'],        // Morocco
    ['233241234567', '233241234567', '233'],        // Ghana
    ['31612345678', '31612345678', '31'],           // Netherlands
    ['+49 1512 3456 789', '4915123456789', '49'],   // Germany
    ['+39 02 12345678', '390212345678', '39'],      // Italy (keeps significant 0!)
    ['5215512345678', '5215512345678', '52'],       // Mexico
    ['998901234567', '998901234567', '998'],        // Uzbekistan
    ['919876543210', '919876543210', '91'],         // India
    ['+44 07911 123456', '447911123456', '44'],     // UK with trunk 0
    ['+1 (415) 555-2671', '14155552671', '1'],      // USA
    ['00971501234567', '971501234567', '971'],      // UAE with 00 prefix
    ['00966501234567', '966501234567', '966'],      // Saudi with 00 prefix
    ['8801712345678', '8801712345678', '880'],      // Bangladesh
    ['201012345678', '201012345678', '20'],         // Egypt
  ];

  for (const [input, expectedNormalized, expectedDialCode] of internationalSamples) {
    const res = validatePhoneNumber(input);
    assert.equal(res.valid, true, `Expected "${input}" to be valid, got error: ${res.error}`);
    assert.equal(res.normalized, expectedNormalized, `Wrong normalization for "${input}"`);
    assert.equal(
      detectCountryDialCode(res.normalized!),
      expectedDialCode,
      `Wrong country dial code for "${input}"`
    );
  }

  // Single leading 0 without explicit country selector must fail cleanly instead of forcing +92
  const localWithoutCC = validatePhoneNumber('03001234567');
  assert.equal(localWithoutCC.valid, false);
  assert.ok(localWithoutCC.error?.toLowerCase().includes('country code'));

  // With explicit country selector, local leading 0 works cleanly
  const localWithPK = validatePhoneNumber('03001234567', '+92');
  assert.equal(localWithPK.valid, true);
  assert.equal(localWithPK.normalized, '923001234567');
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

test('handles invisible bidi marks, Arabic/Urdu digits, 7-digit E.164, and expanded trunk-0 vs significant-0 countries', () => {
  // WhatsApp / iOS copy-paste invisible directional characters
  assert.equal(
    validatePhoneNumber('\u202a+971 50 123 4567\u202c').normalized,
    '971501234567'
  );
  assert.equal(
    validatePhoneNumber('\u200f00971 50 123 4567\u200e').normalized,
    '971501234567'
  );

  // Eastern Arabic & Persian/Urdu digits
  assert.equal(stripInvisibleAndNormalizeDigits('+\u202a۹۲ ۳۰۰ ۱۲۳۴۵۶۷\u202c'), '+92 300 1234567');
  assert.equal(validatePhoneNumber('۹۲۳۰۰۱۲۳۴۵۶۷').normalized, '923001234567');
  assert.equal(validatePhoneNumber('+٩٧١ ٥٠ ١٢٣ ٤٥٦٧').normalized, '971501234567');

  // Valid 7-digit E.164 countries & Vatican +379
  assert.equal(validatePhoneNumber('+683 4123').normalized, '6834123');
  assert.equal(validatePhoneNumber('+690 2345').normalized, '6902345');
  assert.equal(validatePhoneNumber('+290 22123').normalized, '29022123');
  assert.equal(validatePhoneNumber('+379 0669812345').normalized, '3790669812345');

  // Newly supported trunk-0 countries strip accidental 0 (including 8-digit Lebanon +961 03)
  assert.equal(validatePhoneNumber('+961 03 123456').normalized, '9613123456');
  assert.equal(validatePhoneNumber('+963 0944 123456').normalized, '963944123456');
  assert.equal(validatePhoneNumber('+967 0771 234567').normalized, '967771234567');
  assert.equal(validatePhoneNumber('+249 091 2345678').normalized, '249912345678');
  assert.equal(validatePhoneNumber('+251 091 1234567').normalized, '251911234567');
  assert.equal(validatePhoneNumber('+218 091 2345678').normalized, '218912345678');
  assert.equal(validatePhoneNumber('+855 012 123456').normalized, '85512123456');
  assert.equal(validatePhoneNumber('+381 064 1234567').normalized, '381641234567');
  assert.equal(validatePhoneNumber('+387 061 123456').normalized, '38761123456');
  assert.equal(validatePhoneNumber('+355 069 1234567').normalized, '355691234567');

  // Countries where leading '0' in national subscriber number MUST be preserved
  assert.equal(validatePhoneNumber('+39 02 12345678').normalized, '390212345678');
  assert.equal(validatePhoneNumber('+225 07 12 34 56 78').normalized, '2250712345678');
  assert.equal(validatePhoneNumber('+229 01 61 23 45 67').normalized, '2290161234567');
  assert.equal(validatePhoneNumber('+226 07 12 34 56').normalized, '22607123456');
});

test('getAlternateWhatsAppPairingPhones and classifyWhatsAppPairingError handle Argentina, Mexico, Brazil, Russia, and IQ errors', () => {
  // Argentina +54 <-> 549 and domestic '15' stripping
  assert.deepEqual(getAlternateWhatsAppPairingPhones('541112345678'), ['5491112345678']);
  assert.deepEqual(getAlternateWhatsAppPairingPhones('549111512345678'), ['5491112345678']);
  assert.deepEqual(getAlternateWhatsAppPairingPhones('5491112345678'), ['541112345678']);

  // Mexico +52 <-> 521
  assert.deepEqual(getAlternateWhatsAppPairingPhones('525512345678'), ['5215512345678']);
  assert.deepEqual(getAlternateWhatsAppPairingPhones('5215512345678'), ['525512345678']);

  // Brazil +55 9th mobile digit toggle
  assert.deepEqual(getAlternateWhatsAppPairingPhones('5511987654321'), ['551187654321']);
  assert.deepEqual(getAlternateWhatsAppPairingPhones('551187654321'), ['5511987654321']);

  // Russia / Kazakhstan +7 trunk 8
  assert.deepEqual(getAlternateWhatsAppPairingPhones('789161234567'), ['79161234567']);

  // Standard countries should NOT generate spurious alternate numbers
  assert.deepEqual(getAlternateWhatsAppPairingPhones('923001234567'), []);
  assert.deepEqual(getAlternateWhatsAppPairingPhones('971501234567'), []);

  // Error classification
  const iq400 = classifyWhatsAppPairingError({ data: 400, message: 'bad-request' }, '541112345678');
  assert.equal(iq400.retryAlternatePhone, true);
  assert.equal(iq400.retryTransient, false);

  const iq429 = classifyWhatsAppPairingError({ data: 429, message: 'rate-overlimit' }, '923001234567');
  assert.equal(iq429.retryAlternatePhone, false);
  assert.equal(iq429.retryTransient, false);
  assert.ok(/rate-limited/i.test(iq429.userMessage));

  const iq503 = classifyWhatsAppPairingError({ data: 503, message: 'unavailable' }, '447911123456');
  assert.equal(iq503.retryTransient, true);
});

