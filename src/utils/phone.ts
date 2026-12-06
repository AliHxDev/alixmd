/**
 * Utility functions for validating and normalizing phone numbers for WhatsApp Baileys pairing.
 */

// List of common country dial codes to correctly detect when users enter full international numbers
const KNOWN_COUNTRY_CODES = [
  '92', // Pakistan
  '91', // India
  '1',  // US / Canada
  '44', // UK
  '234', // Nigeria
  '62', // Indonesia
  '55', // Brazil
  '27', // South Africa
  '971', // UAE
  '966', // Saudi Arabia
  '880', // Bangladesh
  '20',  // Egypt
  '60',  // Malaysia
  '63',  // Philippines
  '49',  // Germany
  '33',  // France
  '39',  // Italy
  '34',  // Spain
  '7',   // Russia / Kazakhstan
  '90',  // Turkey
];

/**
 * Normalizes phone numbers handling country codes, leading zeros, and international prefixes.
 * Examples:
 * - "+92 317 7348529" -> "923177348529"
 * - "+92 0300 1234567" -> "923001234567" (strips accidental 0 after country code!)
 * - "0317 7348529" with country "+92" -> "923177348529" (strips local trunk 0)
 * - "923177348529" with country "+92" -> "923177348529" (prevents duplicate 9292...)
 * - "00923177348529" -> "923177348529" (strips 00 international exit prefix)
 * - "07123 456789" with country "+44" -> "447123456789"
 */
export function normalizePhoneNumber(
  raw: string,
  selectedCountryCode: string = '+92'
): string {
  if (!raw || typeof raw !== 'string') return '';

  let str = raw.trim();

  // If user included international exit code 00 (e.g. 0092...), replace with +
  if (str.startsWith('00')) {
    str = '+' + str.slice(2);
  }

  // Country code digits (e.g. "+92" -> "92")
  const ccDigits = selectedCountryCode.replace(/\D/g, '');

  let digits: string;

  if (str.startsWith('+')) {
    // Explicit full international number provided by user
    digits = str.replace(/\D/g, '');
  } else {
    // User entered digits without a leading '+'
    const rawDigits = str.replace(/\D/g, '');

    // Check if the user already typed a full international number with a known country code
    let matchedPrefix = '';
    for (const prefix of KNOWN_COUNTRY_CODES) {
      if (rawDigits.startsWith(prefix) && rawDigits.length >= 10) {
        matchedPrefix = prefix;
        break;
      }
    }

    if (matchedPrefix && (ccDigits === matchedPrefix || rawDigits.length >= 11)) {
      digits = rawDigits;
    } else {
      // User entered a local number
      let localDigits = rawDigits;
      // In national dialing, a leading '0' is the national trunk prefix (e.g. 0300... in Pakistan, 07... in UK)
      if (localDigits.startsWith('0')) {
        localDigits = localDigits.slice(1);
      }
      digits = `${ccDigits}${localDigits}`;
    }
  }

  // CRITICAL FIX FOR "INCORRECT CODE" ERROR:
  // If there is an accidental trunk '0' right after the country code (e.g. 9203001234567 or 4407123456789),
  // strip that '0'! WhatsApp numbers NEVER have a 0 after the country code.
  for (const cc of KNOWN_COUNTRY_CODES) {
    if (digits.startsWith(cc + '0')) {
      digits = cc + digits.slice(cc.length + 1);
      break;
    }
  }

  return digits;
}

export function validatePhoneNumber(
  raw: string,
  selectedCountryCode: string = '+92'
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
