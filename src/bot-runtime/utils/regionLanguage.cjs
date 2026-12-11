/**
 * Country-based language detector for connected WhatsApp bot sessions.
 * - Pakistan (+92) and India (+91) -> 'urglish' (Roman Urdu / Hinglish)
 * - All other countries -> 'english'
 */

function cleanPhoneDigits(raw) {
  if (!raw) return '';
  let s = String(raw).trim();
  if (!s) return '';
  // Strip WhatsApp JID suffix and device suffix (e.g. "923001234567:42@s.whatsapp.net" -> "923001234567")
  s = s.split('@')[0].split(':')[0];
  s = s.replace(/\D/g, '');
  if (s.startsWith('00') && s.length >= 12) {
    s = s.slice(2);
  }
  return s;
}

/**
 * Extracts the connected bot's own WhatsApp phone digits from sock / extra / ctx.
 */
function extractBotPhoneDigits(sock, extra) {
  const candidates = [
    extra?.sessionPhone,
    extra?.botNumber,
    sock?.__sessionPhoneOverride,
    sock?.user?.id,
    sock?.user?.jid,
    extra?.ownerPhone,
  ];
  for (const cand of candidates) {
    const digits = cleanPhoneDigits(cand);
    if (digits.length >= 7) return digits;
  }
  return '';
}

/**
 * Returns true if the connected bot phone number belongs to Pakistan (+92) or India (+91).
 */
function isUrglishCountryPhone(phoneDigits) {
  const digits = cleanPhoneDigits(phoneDigits);
  if (digits.length < 10) return false;
  return digits.startsWith('92') || digits.startsWith('91');
}

/**
 * Resolves the default fun language ('urglish' | 'english') based on the connected bot's number.
 * - Pakistan (+92) / India (+91) -> 'urglish'
 * - Any other country (or unknown/test context) -> 'english'
 */
function resolveBotFunLanguage(sock, extra) {
  const digits = extractBotPhoneDigits(sock, extra);
  return isUrglishCountryPhone(digits) ? 'urglish' : 'english';
}

/**
 * Detects an explicit language override in command arguments, if the user typed one.
 * Returns 'urglish' | 'english' | null.
 */
function detectExplicitLanguageArg(args) {
  const list = Array.isArray(args) ? args : typeof args === 'string' ? args.trim().split(/\s+/) : [];
  for (const raw of list) {
    const t = String(raw || '').trim().toLowerCase();
    if (!t || t.startsWith('@')) continue;
    if (['en', 'eng', 'english'].includes(t)) return 'english';
    if (['ur', 'urdu', 'urglish', 'roman', 'desi', 'hindi', 'hinglish', 'pk', 'in'].includes(t)) {
      return 'urglish';
    }
  }
  return null;
}

module.exports = {
  cleanPhoneDigits,
  extractBotPhoneDigits,
  isUrglishCountryPhone,
  resolveBotFunLanguage,
  detectExplicitLanguageArg,
};
