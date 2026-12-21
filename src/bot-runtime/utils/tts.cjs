const axios = require('axios');

const MAX_CHARS = 500;
const SUPPORTED_LANGS = new Set(['en', 'hi', 'ur', 'id', 'es', 'fr', 'de', 'pt', 'ar', 'ja', 'ko', 'tr', 'ru', 'it', 'zh']);

function parseTtsInput(args = []) {
  if (!Array.isArray(args) || !args.length) return { text: '', lang: 'en' };
  const first = String(args[0] || '').toLowerCase();
  if (SUPPORTED_LANGS.has(first) && args.length > 1) {
    return { lang: first, text: args.slice(1).join(' ').trim().slice(0, MAX_CHARS) };
  }
  return { lang: 'en', text: args.join(' ').trim().slice(0, MAX_CHARS) };
}

async function generateSpeech(text, lang = 'en') {
  const cleanText = String(text || '').trim().slice(0, MAX_CHARS);
  if (!cleanText) throw new Error('Text is empty');
  const url = `https://translate.google.com/translate_tts?ie=UTF-8&tl=${encodeURIComponent(lang || 'en')}&client=tw-ob&q=${encodeURIComponent(cleanText)}`;
  const res = await axios.get(url, {
    responseType: 'arraybuffer',
    timeout: 20000,
    maxContentLength: 5 * 1024 * 1024,
    maxBodyLength: 5 * 1024 * 1024,
    headers: { 'User-Agent': 'Mozilla/5.0' },
  });
  return Buffer.from(res.data);
}

module.exports = {
  MAX_CHARS,
  parseTtsInput,
  generateSpeech,
};
