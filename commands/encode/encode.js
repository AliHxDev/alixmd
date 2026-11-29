/**
 * Encoders, decoders, hashes (all offline)
 */
const crypto = require('crypto');
const { make } = require('../../utils/mini');

const MORSE = { a: '.-', b: '-...', c: '-.-.', d: '-..', e: '.', f: '..-.', g: '--.', h: '....', i: '..', j: '.---', k: '-.-', l: '.-..', m: '--', n: '-.', o: '---', p: '.--.', q: '--.-', r: '.-.', s: '...', t: '-', u: '..-', v: '...-', w: '.--', x: '-..-', y: '-.--', z: '--..', 0: '-----', 1: '.----', 2: '..---', 3: '...--', 4: '....-', 5: '.....', 6: '-....', 7: '--...', 8: '---..', 9: '----.', '.': '.-.-.-', ',': '--..--', '?': '..--..', '!': '-.-.--', '/': '-..-.', '@': '.--.-.', '-': '-....-', ':': '---...' };
const UNMORSE = Object.fromEntries(Object.entries(MORSE).map(([k, v]) => [v, k]));
const NATO = { a: 'Alfa', b: 'Bravo', c: 'Charlie', d: 'Delta', e: 'Echo', f: 'Foxtrot', g: 'Golf', h: 'Hotel', i: 'India', j: 'Juliett', k: 'Kilo', l: 'Lima', m: 'Mike', n: 'November', o: 'Oscar', p: 'Papa', q: 'Quebec', r: 'Romeo', s: 'Sierra', t: 'Tango', u: 'Uniform', v: 'Victor', w: 'Whiskey', x: 'X-ray', y: 'Yankee', z: 'Zulu' };

const rot = (s, n) => s.replace(/[a-z]/gi, (c) => { const b = c <= 'Z' ? 65 : 97; return String.fromCharCode((c.charCodeAt(0) - b + n + 26) % 26 + b); });
const rot47 = (s) => s.replace(/[!-~]/g, (c) => String.fromCharCode(33 + ((c.charCodeAt(0) - 33 + 47) % 94)));
const crc32 = (s) => { let c, crc = 0xFFFFFFFF; for (const b of Buffer.from(s)) { c = (crc ^ b) & 0xFF; for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xEDB88320 : c >>> 1; crc = (crc >>> 8) ^ c; } return ((crc ^ 0xFFFFFFFF) >>> 0).toString(16).padStart(8, '0'); };
const h = (algo) => ({ text }) => crypto.createHash(algo).update(text).digest('hex');
const toBase = (text, b, w) => [...text].map((c) => c.codePointAt(0).toString(b).padStart(w, '0')).join(' ');
const fromBase = (text, b) => text.trim().split(/\s+/).map((x) => { const n = parseInt(x, b); if (Number.isNaN(n)) throw new Error('That is not valid input.'); return String.fromCodePoint(n); }).join('');
const b64url = (s) => Buffer.from(s).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

module.exports = make('encode', [
  { n: 'b64enc', a: ['base64enc'], d: 'Text → Base64', u: '<text>', need: true, ex: 'hello', run: ({ text }) => Buffer.from(text).toString('base64') },
  { n: 'b64dec', a: ['base64dec'], d: 'Base64 → text', u: '<base64>', need: true, ex: 'aGVsbG8=', run: ({ text }) => Buffer.from(text, 'base64').toString('utf8') },
  { n: 'b64urlenc', d: 'Text → URL-safe Base64', u: '<text>', need: true, ex: 'hello??', run: ({ text }) => b64url(text) },
  { n: 'hexenc', d: 'Text → hex', u: '<text>', need: true, ex: 'hi', run: ({ text }) => Buffer.from(text).toString('hex') },
  { n: 'hexdec', d: 'Hex → text', u: '<hex>', need: true, ex: '6869', run: ({ text }) => Buffer.from(text.replace(/\s/g, ''), 'hex').toString('utf8') },
  { n: 'binenc',  d: 'Text → binary', u: '<text>', need: true, ex: 'hi', run: ({ text }) => toBase(text, 2, 8) },
  { n: 'bindec',  d: 'Binary → text', u: '<01000001 …>', need: true, ex: '01101000 01101001', run: ({ text }) => fromBase(text, 2) },
  { n: 'octenc', d: 'Text → octal', u: '<text>', need: true, ex: 'hi', run: ({ text }) => toBase(text, 8, 3) },
  { n: 'octdec', d: 'Octal → text', u: '<octal numbers>', need: true, ex: '150 151', run: ({ text }) => fromBase(text, 8) },
  { n: 'asciienc', a: ['text2ascii'], d: 'Text → ASCII codes', u: '<text>', need: true, ex: 'Hi', run: ({ text }) => [...text].map((c) => c.codePointAt(0)).join(' ') },
  { n: 'asciidec', a: ['ascii2text'], d: 'ASCII codes → text', u: '<72 105 …>', need: true, ex: '72 105', run: ({ text }) => fromBase(text, 10) },
  { n: 'morseenc', a: ['tomorse'], d: 'Text → Morse code', u: '<text>', need: true, ex: 'sos', run: ({ text }) => [...text.toLowerCase()].map((c) => (c === ' ' ? '/' : MORSE[c] || '')).filter(Boolean).join(' ') },
  { n: 'morsedec', a: ['frommorse'], d: 'Morse code → text', u: '<.-- ...>', need: true, ex: '... --- ...', run: ({ text }) => text.trim().split(/\s+/).map((c) => (c === '/' ? ' ' : UNMORSE[c] || '?')).join('') },
  { n: 'rot13', d: 'ROT13 (encodes and decodes)', u: '<text>', need: true, ex: 'Hello', run: ({ text }) => rot(text, 13) },
  { n: 'rot47', d: 'ROT47 (encodes and decodes)', u: '<text>', need: true, ex: 'Hello', run: ({ text }) => rot47(text) },
  { n: 'atbash', d: 'Atbash cipher (A↔Z)', u: '<text>', need: true, ex: 'Hello', run: ({ text }) => text.replace(/[a-z]/gi, (c) => { const b = c <= 'Z' ? 65 : 97; return String.fromCharCode(b + 25 - (c.charCodeAt(0) - b)); }) },
  { n: 'caesar', d: 'Caesar cipher: shift then text', u: '<shift> <text>', need: true, ex: '3 hello', run: ({ args }) => { const n = parseInt(args[0], 10); if (!Number.isInteger(n) || args.length < 2) throw new Error('Use: .caesar 3 hello'); return rot(args.slice(1).join(' '), n % 26); } },
  { n: 'uncaesar', d: 'Undo a Caesar shift', u: '<shift> <text>', need: true, ex: '3 khoor', run: ({ args }) => { const n = parseInt(args[0], 10); if (!Number.isInteger(n) || args.length < 2) throw new Error('Use: .uncaesar 3 khoor'); return rot(args.slice(1).join(' '), -n % 26); } },
  { n: 'vigenere', d: 'Vigenère encode: key then text', u: '<key> <text>', need: true, ex: 'key hello', run: ({ args }) => { const k = (args[0] || '').toLowerCase().replace(/[^a-z]/g, ''); if (!k || args.length < 2) throw new Error('Use: .vigenere key hello'); let i = 0; return args.slice(1).join(' ').replace(/[a-z]/gi, (c) => { const b = c <= 'Z' ? 65 : 97; return String.fromCharCode((c.charCodeAt(0) - b + k.charCodeAt(i++ % k.length) - 97) % 26 + b); }); } },
  { n: 'unvigenere', d: 'Vigenère decode: key then text', u: '<key> <text>', need: true, ex: 'key rijvs', run: ({ args }) => { const k = (args[0] || '').toLowerCase().replace(/[^a-z]/g, ''); if (!k || args.length < 2) throw new Error('Use: .unvigenere key text'); let i = 0; return args.slice(1).join(' ').replace(/[a-z]/gi, (c) => { const b = c <= 'Z' ? 65 : 97; return String.fromCharCode((c.charCodeAt(0) - b - (k.charCodeAt(i++ % k.length) - 97) + 26) % 26 + b); }); } },
  { n: 'nato', d: 'Spell with the NATO alphabet', u: '<text>', need: true, ex: 'abc', run: ({ text }) => [...text.toLowerCase()].map((c) => NATO[c] || (c === ' ' ? '/' : c)).join(' ') },
  { n: 'urlenc', d: 'URL-encode text', u: '<text>', need: true, ex: 'a b&c', run: ({ text }) => encodeURIComponent(text) },
  { n: 'urldec', d: 'URL-decode text', u: '<text>', need: true, ex: 'a%20b%26c', run: ({ text }) => decodeURIComponent(text) },
  { n: 'htmlenc', d: 'Escape HTML characters', u: '<text>', need: true, ex: '<b>"hi"</b>', run: ({ text }) => text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])) },
  { n: 'htmldec', d: 'Unescape HTML characters', u: '<text>', need: true, ex: '&lt;b&gt;', run: ({ text }) => text.replace(/&(amp|lt|gt|quot|#39);/g, (m, c) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" }[c])) },
  { n: 'md5', d: 'MD5 hash', u: '<text>', need: true, ex: 'hello', run: h('md5') },
  { n: 'sha1', d: 'SHA-1 hash', u: '<text>', need: true, ex: 'hello', run: h('sha1') },
  { n: 'sha256', d: 'SHA-256 hash', u: '<text>', need: true, ex: 'hello', run: h('sha256') },
  { n: 'sha512', d: 'SHA-512 hash', u: '<text>', need: true, ex: 'hello', run: h('sha512') },
  { n: 'crc32', d: 'CRC32 checksum', u: '<text>', need: true, ex: 'hello', run: ({ text }) => crc32(text) },
  { n: 'hmac', d: 'HMAC-SHA256: key then text', u: '<key> <text>', need: true, ex: 'k hello', run: ({ args }) => { if (args.length < 2) throw new Error('Use: .hmac <key> <text>'); return crypto.createHmac('sha256', args[0]).update(args.slice(1).join(' ')).digest('hex'); } },
  { n: 'uuid', a: ['guid'], d: 'New random UUID', ex: '', run: () => crypto.randomUUID() },
  { n: 'jwtdecode', a: ['jwt'], d: 'Read the content of a JWT (not verified)', u: '<token>', need: true, ex: 'eyJhbGciOiJIUzI1NiJ9.eyJhIjoxfQ.x', run: ({ text }) => { const [h1, p] = text.trim().split('.'); if (!p) throw new Error('That is not a JWT.'); const d = (s) => JSON.parse(Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8')); return `🔑 *Header*\n${JSON.stringify(d(h1), null, 1)}\n\n📦 *Payload*\n${JSON.stringify(d(p), null, 1)}\n\n⚠️ Not verified.`; } },
  { n: 'randhex', d: 'Random hex string (length 1-64)', u: '[length]', ex: '16', run: ({ args }) => crypto.randomBytes(32).toString('hex').slice(0, Math.min(Math.max(parseInt(args[0], 10) || 16, 1), 64)) },
  { n: 'textbytes', d: 'Size of a text in bytes and characters', u: '<text>', need: true, ex: 'héllo', run: ({ text }) => `📏 ${[...text].length} characters, ${Buffer.byteLength(text)} bytes (UTF-8)` },
]);
