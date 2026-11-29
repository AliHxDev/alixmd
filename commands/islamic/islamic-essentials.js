const axios = require('axios');
const config = require('../../config');
const { define } = require('../../utils/adapter');

const FAMOUS_AYAHS = ['1:1', '2:255', '2:286', '3:139', '13:28', '36:58', '55:13', '94:5', '94:6', '112:1'];

define(
  {
    pattern: 'hadith',
    alias: ['bukhari', 'hadees'],
    desc: 'Read authentic Sahih al-Bukhari Hadith (random or by number)',
    category: 'islamic',
    use: '.hadith [number]',
    react: '🕌',
    filename: __filename,
  },
  async (sock, msg, m, { args, reply }) => {
    try {
      const requested = parseInt(args[0], 10);
      const num = !isNaN(requested) && requested >= 1 && requested <= 7563
        ? requested
        : Math.floor(Math.random() * 500) + 1;

      const url = `https://cdn.jsdelivr.net/gh/fawazahmed0/hadith-api@1/editions/eng-bukhari/${num}.json`;
      const { data } = await axios.get(url, { timeout: 12000 });
      const item = data?.hadiths?.[0];
      if (!item?.text) {
        return reply('❌ Hadith not found for that number. Try `.hadith 1` or `.hadith`.');
      }

      const text = String(item.text).trim().slice(0, 3200);
      const book = data?.metadata?.name || 'Sahih al-Bukhari';
      const out = [
        `╭───〔 🕌 *SAHIH AL-BUKHARI* 〕`,
        `│ 📖 *Book:* ${book}`,
        `│ 🔢 *Hadith #:* ${item.hadithnumber || num}`,
        `╰─────────────────`,
        '',
        text,
        '',
        `✦ _${config.botName}_`,
      ].join('\n');

      await reply(out);
    } catch {
      await reply('❌ Could not load Hadith right now. Please try again.');
    }
  }
);

define(
  {
    pattern: 'ayah',
    alias: ['ayat', 'verse'],
    desc: 'Read Quran Ayah with Arabic, Urdu & English translation',
    category: 'islamic',
    use: '.ayah [surah:ayah]',
    react: '📖',
    filename: __filename,
  },
  async (sock, msg, m, { args, reply }) => {
    try {
      const ref = (args[0] && /^\d{1,3}:\d{1,3}$/.test(args[0].trim()))
        ? args[0].trim()
        : FAMOUS_AYAHS[Math.floor(Math.random() * FAMOUS_AYAHS.length)];

      const url = `https://api.alquran.cloud/v1/ayah/${encodeURIComponent(ref)}/editions/quran-uthmani,ur.jalandhry,en.sahih`;
      const { data } = await axios.get(url, { timeout: 12000 });
      const editions = Array.isArray(data?.data) ? data.data : [];
      if (editions.length === 0) {
        return reply(`❌ Invalid Ayah reference.\nExample: *${config.prefix}ayah 2:255*`);
      }

      const ar = editions[0];
      const ur = editions[1];
      const en = editions[2];
      const surahName = ar?.surah?.englishName || 'Quran';
      const surahNum = ar?.surah?.number || '';
      const ayahNum = ar?.numberInSurah || '';

      const out = [
        `╭───〔 📖 *AL-QURAN* 〕`,
        `│ 🕌 *Surah:* ${surahName} (${surahNum}:${ayahNum})`,
        `╰─────────────────`,
        '',
        `*Arabic:*`,
        `${ar?.text || ''}`,
        '',
        ur?.text ? `*Urdu:*\n${ur.text}\n` : '',
        en?.text ? `*English:*\n${en.text}` : '',
        '',
        `✦ _${config.botName}_`,
      ].filter((line, i, arr) => !(line === '' && arr[i - 1] === '')).join('\n');

      await reply(out);
    } catch {
      await reply(`❌ Could not fetch Ayah. Example: *${config.prefix}ayah 2:255*`);
    }
  }
);

define(
  {
    pattern: 'namaz',
    alias: ['salat', 'prayertimes', 'azan'],
    desc: 'Get accurate daily Prayer / Namaz times for any city',
    category: 'islamic',
    use: '.namaz <city> [country]',
    react: '🕋',
    filename: __filename,
  },
  async (sock, msg, m, { args, reply }) => {
    try {
      const city = args[0] || 'Lahore';
      const country = args.slice(1).join(' ') || 'Pakistan';

      const { data } = await axios.get('https://api.aladhan.com/v1/timingsByCity', {
        params: { city, country, method: 1 },
        timeout: 12000,
      });

      const t = data?.data?.timings;
      const dateInfo = data?.data?.date;
      if (!t) {
        return reply(`❌ Could not find prayer times for *${city}*.`);
      }

      const hijri = dateInfo?.hijri
        ? `${dateInfo.hijri.day} ${dateInfo.hijri.month?.en || ''} ${dateInfo.hijri.year} AH`
        : '';

      const out = [
        `╭───〔 🕋 *NAMAZ TIMINGS* 〕`,
        `│ 📍 *City:* ${city}, ${country}`,
        `│ 📅 *Date:* ${dateInfo?.readable || ''}`,
        hijri ? `│ 🌙 *Hijri:* ${hijri}` : '',
        `╰─────────────────`,
        '',
        `🌅 *Fajr:* ${t.Fajr}`,
        `☀️ *Sunrise:* ${t.Sunrise}`,
        `🕛 *Dhuhr:* ${t.Dhuhr}`,
        `🌇 *Asr:* ${t.Asr}`,
        `🌆 *Maghrib:* ${t.Maghrib}`,
        `🌙 *Isha:* ${t.Isha}`,
        '',
        `✦ _${config.botName}_`,
      ].filter(Boolean).join('\n');

      await reply(out);
    } catch {
      await reply(`❌ Failed to fetch prayer timings.\nExample: *${config.prefix}namaz Lahore Pakistan*`);
    }
  }
);

module.exports = require('../../utils/adapter').flush();
