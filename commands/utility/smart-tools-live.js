const axios = require('axios');
const config = require('../../config');
const { define } = require('../../utils/adapter');

define(
  {
    pattern: 'recipe',
    alias: ['cook', 'meal'],
    desc: 'Find dish recipes with ingredients, steps & photo',
    category: 'utility',
    use: '.recipe <dish name>',
    react: '🍽️',
    filename: __filename,
  },
  async (sock, msg, m, { from, q, reply }) => {
    try {
      const endpoint = q
        ? `https://www.themealdb.com/api/json/v1/1/search.php?s=${encodeURIComponent(q)}`
        : 'https://www.themealdb.com/api/json/v1/1/random.php';

      const { data } = await axios.get(endpoint, { timeout: 12000 });
      const meal = data?.meals?.[0];
      if (!meal) {
        return reply(`❌ No recipe found for *${q}*. Try *${config.prefix}recipe biryani* or *${config.prefix}recipe pasta*.`);
      }

      const ingredients = [];
      for (let i = 1; i <= 15; i++) {
        const ing = String(meal[`strIngredient${i}`] || '').trim();
        const meas = String(meal[`strMeasure${i}`] || '').trim();
        if (ing) ingredients.push(`• ${ing}${meas ? ` (${meas})` : ''}`);
      }

      const steps = String(meal.strInstructions || '').trim().slice(0, 1200);
      const caption = [
        `╭───〔 🍽️ *${meal.strMeal}* 〕`,
        `│ 🗂️ *Category:* ${meal.strCategory || 'Meal'}`,
        `│ 🌍 *Origin:* ${meal.strArea || 'International'}`,
        `╰─────────────────`,
        '',
        `*Ingredients:*`,
        ingredients.slice(0, 12).join('\n'),
        '',
        `*Instructions:*`,
        steps,
        '',
        `✦ _${config.botName}_`,
      ].join('\n');

      if (meal.strMealThumb) {
        await sock.sendMessage(from, { image: { url: meal.strMealThumb }, caption }, { quoted: msg });
      } else {
        await reply(caption);
      }
    } catch {
      await reply(`❌ Could not fetch recipe right now.\nExample: *${config.prefix}recipe biryani*`);
    }
  }
);

define(
  {
    pattern: 'gnews',
    alias: ['headlines', 'breaking'],
    desc: 'Read live breaking news headlines (Pakistan, World, or any topic)',
    category: 'utility',
    use: '.gnews [topic]',
    react: '📰',
    filename: __filename,
  },
  async (sock, msg, m, { q, reply }) => {
    try {
      const rssUrl = q
        ? `https://news.google.com/rss/search?q=${encodeURIComponent(q)}&hl=en-PK&gl=PK&ceid=PK:en`
        : 'https://news.google.com/rss?hl=en-PK&gl=PK&ceid=PK:en';

      const { data } = await axios.get(rssUrl, { timeout: 12000 });
      const xml = String(data || '');
      const items = [...xml.matchAll(/<item>[\s\S]*?<title>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/title>[\s\S]*?<\/item>/gi)]
        .map((match) => match[1].replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").trim())
        .filter(Boolean)
        .slice(0, 8);

      if (items.length === 0) {
        return reply('❌ No news headlines found right now.');
      }

      const out = [
        `╭───〔 📰 *LIVE HEADLINES* 〕`,
        `│ 🔍 *Topic:* ${q || 'Top Stories'}`,
        `╰─────────────────`,
        '',
        ...items.map((title, idx) => `*${idx + 1}.* ${title}`),
        '',
        `✦ _${config.botName}_`,
      ].join('\n');

      await reply(out);
    } catch {
      await reply('❌ Could not fetch live news right now.');
    }
  }
);

define(
  {
    pattern: 'wordinfo',
    alias: ['dict', 'meaning'],
    desc: 'Look up English dictionary definitions, phonetics & examples',
    category: 'utility',
    use: '.wordinfo <word>',
    react: '📚',
    filename: __filename,
  },
  async (sock, msg, m, { args, reply }) => {
    try {
      const word = (args[0] || '').trim();
      if (!word) {
        return reply(`📚 *Dictionary Lookup*\nExample: *${config.prefix}wordinfo resilient*`);
      }

      const { data } = await axios.get(`https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(word)}`, {
        timeout: 12000,
      });

      const entry = Array.isArray(data) ? data[0] : null;
      if (!entry) {
        return reply(`❌ No dictionary entry found for *${word}*.`);
      }

      const phonetic = entry.phonetic || entry.phonetics?.find((p) => p.text)?.text || '';
      const meanings = (entry.meanings || []).slice(0, 3);
      const lines = [];

      for (const mn of meanings) {
        const def = mn.definitions?.[0];
        if (!def) continue;
        lines.push(`*${mn.partOfSpeech}:* ${def.definition}`);
        if (def.example) lines.push(`_Example: "${def.example}"_`);
      }

      const out = [
        `╭───〔 📚 *DICTIONARY* 〕`,
        `│ 🔤 *Word:* ${entry.word}`,
        phonetic ? `│ 🔊 *Phonetic:* ${phonetic}` : '',
        `╰─────────────────`,
        '',
        ...lines,
        '',
        `✦ _${config.botName}_`,
      ].filter(Boolean).join('\n');

      await reply(out);
    } catch {
      await reply(`❌ Word not found in dictionary.\nExample: *${config.prefix}wordinfo awesome*`);
    }
  }
);

module.exports = require('../../utils/adapter').flush();
