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

export function formatPairingCode(code: string): string {
  if (!code) return '';
  const clean = code.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (clean.length === 8) {
    return `${clean.slice(0, 4)}-${clean.slice(4)}`;
  }
  return code;
}
