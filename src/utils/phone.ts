/**
 * Utility functions for validating and normalizing phone numbers for WhatsApp Baileys pairing.
 */

// Comprehensive ITU-T E.164 international calling codes (sorted longest-first for unambiguous prefix matching)
const ALL_E164_COUNTRY_CODES: readonly string[] = [
  // 3-digit codes
  '211', '212', '213', '216', '218', '220', '221', '222', '223', '224', '225', '226', '227', '228', '229',
  '230', '231', '232', '233', '234', '235', '236', '237', '238', '239', '240', '241', '242', '243', '244',
  '245', '246', '247', '248', '249', '250', '251', '252', '253', '254', '255', '256', '257', '258', '260',
  '261', '262', '263', '264', '265', '266', '267', '268', '269', '290', '291', '297', '298', '299',
  '350', '351', '352', '353', '354', '355', '356', '357', '358', '359',
  '370', '371', '372', '373', '374', '375', '376', '377', '378', '380', '381', '382', '383', '385', '386', '387', '389',
  '420', '421', '423',
  '500', '501', '502', '503', '504', '505', '506', '507', '508', '509',
  '590', '591', '592', '593', '594', '595', '596', '597', '598', '599',
  '670', '672', '673', '674', '675', '676', '677', '678', '679', '680', '681', '682', '683', '685', '686', '687', '688', '689', '690', '691', '692',
  '850', '852', '853', '855', '856', '880', '886',
  '960', '961', '962', '963', '964', '965', '966', '967', '968',
  '970', '971', '972', '973', '974', '975', '976', '977',
  '992', '993', '994', '995', '996', '998',
  // 2-digit codes
  '20', '27', '30', '31', '32', '33', '34', '36', '39', '40', '41', '43', '44', '45', '46', '47', '48', '49',
  '51', '52', '53', '54', '55', '56', '57', '58', '60', '61', '62', '63', '64', '65', '66',
  '81', '82', '84', '86', '90', '91', '92', '93', '94', '95', '98',
  // 1-digit codes
  '1', '7',
];

// Countries where national dialing uses a leading trunk '0' that users often accidentally keep after the country code
// (Sorted longest-first; deliberately excludes countries like Italy '39', US/Canada '1', Russia '7')
const TRUNK_ZERO_COUNTRY_CODES: readonly string[] = [
  '212', '213', '233', '234', '254', '255', '256', '263',
  '353', '358', '380', '880', '886',
  '962', '964', '966', '970', '971', '972', '977',
  '20', '27', '31', '32', '33', '36', '40', '41', '43', '44', '46', '49',
  '51', '54', '58', '60', '61', '62', '63', '64', '66',
  '81', '82', '84', '90', '91', '92', '93', '94', '95', '98',
];

export function detectCountryDialCode(digits: string): string {
  const clean = String(digits || '').replace(/\D/g, '');
  if (!clean || clean.startsWith('0')) return '';
  for (const cc of ALL_E164_COUNTRY_CODES) {
    if (clean.startsWith(cc)) return cc;
  }
  return '';
}

/**
 * Normalizes phone numbers handling country codes, leading zeros, and international prefixes.
 *
 * IMPORTANT: When `selectedCountryCode` is omitted or empty (default `''`), this function
 * treats input as a full international E.164 number and NEVER forces `+92` onto other countries.
 *
 * Examples:
 * - "+92 317 7348529" -> "923177348529"
 * - "+92 0300 1234567" -> "923001234567" (strips accidental trunk 0 after country code)
 * - "97455123456" -> "97455123456" (Qatar — preserved cleanly!)
 * - "254712345678" -> "254712345678" (Kenya — preserved cleanly!)
 * - "93701234567" -> "93701234567" (Afghanistan — preserved cleanly!)
 * - "0317 7348529" with selectedCountryCode "+92" -> "923177348529"
 * - "00971501234567" -> "971501234567" (strips 00 international exit prefix)
 * - "07123 456789" with selectedCountryCode "+44" -> "447123456789"
 */
export function normalizePhoneNumber(
  raw: string,
  selectedCountryCode: string = ''
): string {
  if (!raw || typeof raw !== 'string') return '';

  let str = raw.trim();
  if (!str) return '';

  // Convert international exit prefix "00..." (e.g. 0092..., 0044..., 00974...) into "+..."
  if (str.startsWith('00')) {
    str = '+' + str.slice(2);
  }

  // Optional country code digits from an explicit UI selector (e.g. "+92" -> "92")
  const ccDigits = String(selectedCountryCode || '').replace(/\D/g, '');

  let digits: string;

  if (str.startsWith('+')) {
    // Explicit full international number provided by user
    digits = str.replace(/\D/g, '');
  } else {
    const rawDigits = str.replace(/\D/g, '');
    if (!rawDigits) return '';

    if (!ccDigits) {
      // International auto-detect mode (e.g. .pair command, API routes, JID extraction):
      // NEVER prepend +92 or any hardcoded country code!
      digits = rawDigits;
    } else if (rawDigits.startsWith('0')) {
      // Local national number with leading trunk '0' paired with an explicit country dropdown
      digits = `${ccDigits}${rawDigits.slice(1)}`;
    } else if (rawDigits.startsWith(ccDigits) && rawDigits.length >= ccDigits.length + 7) {
      // Already includes the selected country code (prevents duplicate 9292...)
      digits = rawDigits;
    } else if (rawDigits.length >= 11 && detectCountryDialCode(rawDigits)) {
      // User pasted a full international number from another country even while a dropdown country was selected
      digits = rawDigits;
    } else {
      // Local number without leading '0' paired with an explicit country dropdown
      digits = `${ccDigits}${rawDigits}`;
    }
  }

  // Strip accidental national trunk '0' placed immediately after a country code (e.g. +92 0300..., +44 07123..., 25407...)
  // Only applies to countries that use trunk '0' AND when remaining length is a valid mobile/phone length.
  for (const cc of TRUNK_ZERO_COUNTRY_CODES) {
    if (digits.startsWith(cc + '0') && digits.length >= cc.length + 9 && digits.length <= 16) {
      digits = cc + digits.slice(cc.length + 1);
      break;
    }
  }

  return digits;
}

export function validatePhoneNumber(
  raw: string,
  selectedCountryCode: string = ''
): {
  valid: boolean;
  error?: string;
  normalized?: string;
} {
  if (!raw || typeof raw !== 'string' || !raw.trim()) {
    return { valid: false, error: 'Phone number is required' };
  }

  const normalized = normalizePhoneNumber(raw, selectedCountryCode);

  if (normalized.length === 0) {
    return { valid: false, error: 'Please enter a valid phone number' };
  }

  // E.164 international phone numbers NEVER start with '0'
  if (normalized.startsWith('0')) {
    return {
      valid: false,
      error:
        'Please include your country code without a leading 0 (e.g. 923001234567, 919876543210, 447911123456, 14155552671, 971501234567).',
    };
  }

  // International phone numbers typically range from 8 to 15 digits (E.164 standard)
  if (normalized.length < 8) {
    return {
      valid: false,
      error: 'Phone number is too short. Please include a valid number with country code.',
    };
  }

  if (normalized.length > 15) {
    return {
      valid: false,
      error: 'Phone number is too long (maximum 15 digits according to international standard).',
    };
  }

  if (!detectCountryDialCode(normalized)) {
    return {
      valid: false,
      error: 'Unrecognized country code. Please enter a valid international number with country code (e.g. 92..., 91..., 44..., 1..., 971...).',
    };
  }

  return { valid: true, normalized };
}

export const CROCKFORD_PAIRING_CHARS = '123456789ABCDEFGHJKLMNPQRSTVWXYZ';

/**
 * Normalizes a custom pairing code to guarantee 100% compatibility with
 * WhatsApp's mobile app keypad and Baileys PBKDF2 cryptographic derivation.
 *
 * WhatsApp Keypad / Crockford Base32 rules:
 * - Must be exactly 8 uppercase alphanumeric characters
 * - WhatsApp's pairing keypad has NO 'I' key (maps 'I' to '1')
 * - WhatsApp's pairing keypad has NO 'O' key (maps 'O' to '8' or '0')
 * - WhatsApp's pairing keypad has NO 'U' key (maps 'U' to 'V')
 *
 * Example: 'ALIXMD24' -> 'AL1XMD24' (renders as 'AL1X-MD24')
 */
export function normalizePairingCodeDraft(raw: string): {
  value: string;
  adjusted: boolean;
} {
  if (!raw || typeof raw !== 'string') {
    return { value: '', adjusted: false };
  }
  const alnum = raw.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
  const normalized = alnum
    .replace(/I/g, '1')
    .replace(/[0O]/g, '8')
    .replace(/U/g, 'V');
  return {
    value: normalized,
    adjusted: normalized !== alnum,
  };
}

export function sanitizePairingCode(raw: string, fallback: string = 'AL1XMD24'): string {
  if (!raw || typeof raw !== 'string') return fallback;

  // Uppercase, strip spaces/hyphens/non-alphanumeric, and map chars missing from WhatsApp's pairing keypad
  // WhatsApp / Baileys Crockford Base32 alphabet: 123456789ABCDEFGHJKLMNPQRSTVWXYZ (no 0, I, O, U)
  let clean = normalizePairingCodeDraft(raw.trim()).value;

  // If clean is empty, return fallback
  if (!clean) return fallback;

  // Truncate to 8 chars or pad with fallback
  if (clean.length > 8) {
    clean = clean.slice(0, 8);
  } else if (clean.length < 8) {
    clean = (clean + fallback).slice(0, 8);
  }

  return clean;
}

export function validatePairingCode(code: string): {
  valid: boolean;
  normalized?: string;
  error?: string;
} {
  if (!code || typeof code !== 'string' || !code.trim()) {
    return { valid: false, error: 'Pairing code cannot be empty.' };
  }

  const rawClean = code.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (rawClean.length !== 8) {
    return {
      valid: false,
      error: `Pairing code must be exactly 8 characters (current: ${rawClean.length}).`,
    };
  }

  const normalized = sanitizePairingCode(rawClean);
  return { valid: true, normalized };
}

export function formatPairingCode(code: string): string {
  if (!code) return '';
  const clean = code.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (clean.length === 8) {
    return `${clean.slice(0, 4)}-${clean.slice(4)}`;
  }
  return code;
}

export interface ParsedAutoJoin {
  valid: boolean;
  type: 'channel' | 'group';
  inviteCode?: string | null;
  resolvedJid?: string | null;
  displayHint?: string;
  error?: string;
}

/**
 * Extracts a clean WhatsApp group invite code from any group link or raw code.
 * Handles:
 * - https://chat.whatsapp.com/AbCdEfGhIjKlMnOpQrStUv
 * - https://chat.whatsapp.com/invite/AbCdEfGhIjKlMnOpQrStUv?mode=gi_t
 * - Bare 20-24 char invite codes
 * - Recovering from previously misparsed "invite" code when fallback original_link is provided
 */
export function extractGroupInviteCode(linkOrCode?: string | null, fallbackLink?: string | null): string {
  const candidates = [linkOrCode, fallbackLink].filter((x): x is string => typeof x === 'string' && x.trim().length > 0);
  for (const raw of candidates) {
    const clean = raw.trim();
    const urlMatch = clean.match(/chat\.whatsapp\.com\/(?:invite\/)?([a-zA-Z0-9_-]{10,32})/i);
    if (urlMatch && urlMatch[1] && urlMatch[1].toLowerCase() !== 'invite') {
      return urlMatch[1];
    }
    const stripped = clean
      .replace(/^https?:\/\/(www\.)?chat\.whatsapp\.com\/(invite\/)?/i, '')
      .replace(/^invite\//i, '')
      .split(/[?#&\s/]/)[0]
      .trim();
    if (
      /^[a-zA-Z0-9_-]{10,32}$/.test(stripped) &&
      stripped.toLowerCase() !== 'invite' &&
      !stripped.includes('@') &&
      !/^[0-9]+$/.test(stripped)
    ) {
      return stripped;
    }
  }
  return '';
}

/**
 * Parses and validates WhatsApp Channel and Group invite links or JIDs.
 * Automatically handles:
 * - Channel URLs: https://whatsapp.com/channel/0029Va...
 * - Group URLs: https://chat.whatsapp.com/... and https://chat.whatsapp.com/invite/...
 * - Direct Newsletter JIDs: 120363403978278535@newsletter
 * - Direct Group JIDs: 120363...@g.us
 * - Direct raw numbers: 120363403978278535 -> 120363403978278535@newsletter
 * - Bare Channel & Group invite codes
 */
export function parseAutoJoinLink(input: string): ParsedAutoJoin {
  if (!input || typeof input !== 'string') {
    return { valid: false, type: 'channel', error: 'Link or JID cannot be empty.' };
  }
  const clean = input.trim();

  // 1. Direct Newsletter JID (e.g. 120363403978278535@newsletter)
  if (clean.includes('@newsletter')) {
    const match = clean.match(/([0-9]{15,25}@newsletter)/i);
    if (match) {
      return {
        valid: true,
        type: 'channel',
        resolvedJid: match[1].toLowerCase(),
        displayHint: 'Direct Newsletter JID',
      };
    }
  }

  // 2. Direct Group JID (e.g. 120363...@g.us)
  if (clean.includes('@g.us')) {
    const match = clean.match(/([0-9-]+@g\.us)/i);
    if (match) {
      return {
        valid: true,
        type: 'group',
        resolvedJid: match[1].toLowerCase(),
        displayHint: 'Direct Group JID',
      };
    }
  }

  // 3. WhatsApp Channel link (e.g. https://whatsapp.com/channel/0029Va4K0PZ4Crfhj3P5kO2m)
  const channelMatch = clean.match(/whatsapp\.com\/channel\/([a-zA-Z0-9_-]+)/i);
  if (channelMatch) {
    const code = channelMatch[1];
    if (code.endsWith('@newsletter')) {
      return {
        valid: true,
        type: 'channel',
        resolvedJid: code.toLowerCase(),
        displayHint: 'Newsletter JID',
      };
    }
    return {
      valid: true,
      type: 'channel',
      inviteCode: code,
      displayHint: 'Channel Invite Link (Auto-converts to @newsletter)',
    };
  }

  // 4. WhatsApp Group invite link (e.g. https://chat.whatsapp.com/AbcDef123456 or https://chat.whatsapp.com/invite/AbcDef123456)
  if (/chat\.whatsapp\.com\//i.test(clean)) {
    const groupCode = extractGroupInviteCode(clean);
    if (groupCode) {
      return {
        valid: true,
        type: 'group',
        inviteCode: groupCode,
        displayHint: 'WhatsApp Group Invite Link',
      };
    }
  }

  // 5. Bare invite code for channel (starts with 0029V...)
  if (/^0029[a-zA-Z0-9_-]{10,25}$/.test(clean)) {
    return {
      valid: true,
      type: 'channel',
      inviteCode: clean,
      displayHint: 'Channel Invite Code',
    };
  }

  // 6. Bare digits (e.g. 120363403978278535) -> convert to newsletter JID!
  if (/^[0-9]{15,25}$/.test(clean)) {
    return {
      valid: true,
      type: 'channel',
      resolvedJid: `${clean}@newsletter`,
      displayHint: 'Converted to @newsletter JID',
    };
  }

  // 7. Bare WhatsApp Group invite code (typically 20-24 alphanumeric characters, mixed case)
  if (/^[a-zA-Z0-9_-]{20,24}$/.test(clean) && !/^0029/.test(clean) && !/^[0-9]+$/.test(clean)) {
    return {
      valid: true,
      type: 'group',
      inviteCode: clean,
      displayHint: 'WhatsApp Group Invite Code',
    };
  }

  return {
    valid: false,
    type: 'channel',
    error: 'Please enter a valid WhatsApp channel link (whatsapp.com/channel/...), group invite link (chat.whatsapp.com/...), or @newsletter JID.',
  };
}
