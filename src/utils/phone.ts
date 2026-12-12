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
  '370', '371', '372', '373', '374', '375', '376', '377', '378', '379', '380', '381', '382', '383', '385', '386', '387', '389',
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

// Countries where national dialing uses a leading trunk '0' that users often accidentally keep after the country code.
// Deliberately excludes countries where subscriber numbers legitimately start with '0' (Italy '39', Ivory Coast '225',
// Burkina Faso '226', Benin '229', San Marino '378') or no trunk '0' is used ('1', '7', '34', '65', etc.).
const TRUNK_ZERO_COUNTRY_CODES: readonly string[] = [
  '211', '212', '213', '218', '233', '234', '243', '249', '250', '251', '252', '254', '255', '256',
  '260', '261', '263', '264', '265',
  '353', '355', '358', '359', '373', '374', '380', '381', '382', '383', '385', '386', '387', '389',
  '421', '855', '856', '880', '886',
  '961', '962', '963', '964', '966', '967', '970', '971', '972', '977', '994', '996',
  '20', '27', '31', '32', '33', '36', '40', '41', '43', '44', '46', '49',
  '51', '54', '58', '60', '61', '62', '63', '64', '66',
  '81', '82', '84', '90', '91', '92', '93', '94', '95', '98',
];

/**
 * Strips invisible Unicode bidi/formatting marks (very common when copy-pasting from WhatsApp/iOS Contacts)
 * and converts Eastern Arabic (٠-٩), Persian/Urdu (۰-۹), and Fullwidth (０-９) numerals into ASCII 0-9.
 */
export function stripInvisibleAndNormalizeDigits(raw: string): string {
  if (!raw || typeof raw !== 'string') return '';
  return raw
    .replace(/[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g, '')
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06F0))
    .replace(/[\uFF10-\uFF19]/g, (d) => String(d.charCodeAt(0) - 0xFF10))
    .replace(/\u00A0/g, ' ')
    .trim();
}

export function detectCountryDialCode(digits: string): string {
  const clean = stripInvisibleAndNormalizeDigits(String(digits || '')).replace(/\D/g, '');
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
 */
export function normalizePhoneNumber(
  raw: string,
  selectedCountryCode: string = ''
): string {
  if (!raw || typeof raw !== 'string') return '';

  let str = stripInvisibleAndNormalizeDigits(raw);
  if (!str) return '';

  // Convert international exit prefix "00..." (e.g. 0092..., 0044..., 00974...) into "+..."
  if (str.startsWith('00')) {
    str = '+' + str.slice(2).trimStart();
  }

  // Optional country code digits from an explicit UI selector (e.g. "+92" -> "92")
  const ccDigits = stripInvisibleAndNormalizeDigits(String(selectedCountryCode || '')).replace(/\D/g, '');

  let digits: string;

  if (str.startsWith('+')) {
    // Explicit full international number provided by user
    digits = str.replace(/\D/g, '');
    // Handle "+ 00..." accidentally entered together
    if (digits.startsWith('00') && digits.length >= 10) {
      digits = digits.slice(2);
    }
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

  // Strip accidental national trunk '0' placed immediately after a country code (e.g. +92 0300..., +44 07123..., +961 03...)
  // Only applies to countries that use trunk '0' AND when remaining subscriber part is at least 7 digits.
  for (const cc of TRUNK_ZERO_COUNTRY_CODES) {
    if (digits.startsWith(cc + '0') && digits.length >= cc.length + 8 && digits.length <= 16) {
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
  if (!raw || typeof raw !== 'string' || !stripInvisibleAndNormalizeDigits(raw)) {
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

  // ITU-T E.164 international numbers range from 7 digits (e.g. +683/+690/+290) up to 15 digits
  if (normalized.length < 7) {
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

/**
 * Generates alternate WhatsApp JID phone candidates for countries where WhatsApp's
 * registered server JID frequently differs from standard E.164 dialing
 * (Argentina +54 vs 549 / local 15, Mexico +52 vs 521, Brazil +55 9th digit, Russia/KZ +7 trunk 8).
 *
 * Used strictly as an automatic fallback ONLY when WhatsApp rejects the primary number's pairing IQ.
 */
export function getAlternateWhatsAppPairingPhones(normalizedPhone: string): string[] {
  const clean = String(normalizedPhone || '').replace(/\D/g, '');
  if (!clean) return [];

  const candidates: string[] = [];
  const push = (c: string) => {
    if (c && c !== clean && c.length >= 7 && c.length <= 15 && !candidates.includes(c)) {
      candidates.push(c);
    }
  };

  // 1. Argentina (+54): WhatsApp mobile JIDs use 549 + 10 digits (13 digits), without domestic '15'
  if (clean.startsWith('54')) {
    if (!clean.startsWith('549')) {
      if (clean.length === 12) {
        push(`549${clean.slice(2)}`);
      } else if (clean.length === 14) {
        // User entered 54 + area + 15 + subscriber without the 9
        for (const areaLen of [2, 3, 4]) {
          const idx = 2 + areaLen;
          if (clean.slice(idx, idx + 2) === '15') {
            push(`549${clean.slice(2, idx)}${clean.slice(idx + 2)}`);
          }
        }
      }
    } else {
      if (clean.length === 15) {
        // User entered 549 + area + 15 + subscriber
        for (const areaLen of [2, 3, 4]) {
          const idx = 3 + areaLen;
          if (clean.slice(idx, idx + 2) === '15') {
            push(`549${clean.slice(3, idx)}${clean.slice(idx + 2)}`);
          }
        }
      }
      if (clean.length === 13) {
        // Fallback for fixed-line / WhatsApp Business numbers registered without 9
        push(`54${clean.slice(3)}`);
      }
    }
  }

  // 2. Mexico (+52): Older WA accounts use 521 + 10 digits (13 digits); newer accounts use 52 + 10 digits (12 digits)
  if (clean.startsWith('52')) {
    if (clean.startsWith('521') && clean.length === 13) {
      push(`52${clean.slice(3)}`);
    } else if (!clean.startsWith('521') && clean.length === 12) {
      push(`521${clean.slice(2)}`);
    }
  }

  // 3. Brazil (+55): Many DDD regions / older WA accounts omit or include the extra mobile '9' (12 vs 13 digits)
  if (clean.startsWith('55')) {
    if (clean.length === 13 && clean[4] === '9') {
      push(`55${clean.slice(2, 4)}${clean.slice(5)}`);
    } else if (clean.length === 12 && /^[6-9]$/.test(clean[4])) {
      push(`55${clean.slice(2, 4)}9${clean.slice(4)}`);
    }
  }

  // 4. Russia / Kazakhstan (+7): Users sometimes include domestic trunk '8' right after +7 (12 digits: 78XXXXXXXXXX)
  if (clean.startsWith('78') && clean.length === 12) {
    push(`7${clean.slice(2)}`);
  }

  return candidates;
}

export interface WhatsAppPairingErrorDecision {
  iqCode: number;
  retryAlternatePhone: boolean;
  retryTransient: boolean;
  userMessage: string;
}

/**
 * Classifies WhatsApp Baileys IQ / WebSocket pairing failures into actionable retry decisions
 * and clear user-facing diagnostics.
 */
export function classifyWhatsAppPairingError(err: any, phone: string): WhatsAppPairingErrorDecision {
  const cleanPhone = String(phone || '').replace(/\D/g, '');
  const iqCode = Number(err?.iqCode || err?.data || err?.output?.statusCode || 0);
  const rawMsg = String(err?.message || '');

  if (iqCode === 429 || /rate-overlimit|rate-limit|429/i.test(rawMsg)) {
    return {
      iqCode: 429,
      retryAlternatePhone: false,
      retryTransient: false,
      userMessage:
        'WhatsApp temporarily rate-limited pairing codes for this number. Please wait 2–3 minutes and try once.',
    };
  }

  if (iqCode === 400 || iqCode === 404 || /bad-request|item-not-found/i.test(rawMsg)) {
    return {
      iqCode: iqCode || 400,
      retryAlternatePhone: true,
      retryTransient: false,
      userMessage: `WhatsApp could not pair +${cleanPhone}. Please verify the country code & number digits, and ensure WhatsApp is active on this number.`,
    };
  }

  if (iqCode === 406 || /not-acceptable/i.test(rawMsg)) {
    return {
      iqCode: 406,
      retryAlternatePhone: true,
      retryTransient: false,
      userMessage: `WhatsApp declined the pairing request for +${cleanPhone}. Try switching Regular WhatsApp vs WhatsApp Business or retry in a minute.`,
    };
  }

  if (iqCode === 401 || iqCode === 403 || iqCode === 475 || /not-authorized|forbidden/i.test(rawMsg)) {
    return {
      iqCode: iqCode || 401,
      retryAlternatePhone: false,
      retryTransient: false,
      userMessage: `WhatsApp blocked device linking for +${cleanPhone}. Check that you have not reached the 4 Linked Devices limit on your phone.`,
    };
  }

  if (
    iqCode === 405 ||
    iqCode === 408 ||
    iqCode === 500 ||
    iqCode === 502 ||
    iqCode === 503 ||
    iqCode === 515 ||
    /timed out|connection closed|closed before pairing|internal-server-error|unavailable|405|408|515/i.test(rawMsg)
  ) {
    return {
      iqCode: iqCode || 503,
      retryAlternatePhone: false,
      retryTransient: true,
      userMessage: 'WhatsApp pairing server is temporarily busy or took too long. Please retry in a few seconds.',
    };
  }

  return {
    iqCode,
    retryAlternatePhone: false,
    retryTransient: false,
    userMessage: rawMsg || `Failed to generate WhatsApp pairing code for +${cleanPhone}. Please check the number and try again.`,
  };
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
