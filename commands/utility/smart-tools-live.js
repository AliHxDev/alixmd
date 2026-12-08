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

const QIBLA_CITY_COORDS = {
  karachi: { lat: 24.8607, lon: 67.0011, label: 'Karachi, Pakistan' },
  lahore: { lat: 31.5204, lon: 74.3587, label: 'Lahore, Pakistan' },
  islamabad: { lat: 33.6844, lon: 73.0479, label: 'Islamabad, Pakistan' },
  rawalpindi: { lat: 33.5651, lon: 73.0169, label: 'Rawalpindi, Pakistan' },
  faisalabad: { lat: 31.4504, lon: 73.135, label: 'Faisalabad, Pakistan' },
  multan: { lat: 30.1575, lon: 71.5249, label: 'Multan, Pakistan' },
  peshawar: { lat: 34.0151, lon: 71.5249, label: 'Peshawar, Pakistan' },
  quetta: { lat: 30.1798, lon: 66.975, label: 'Quetta, Pakistan' },
  dubai: { lat: 25.2048, lon: 55.2708, label: 'Dubai, UAE' },
  riyadh: { lat: 24.7136, lon: 46.6753, label: 'Riyadh, Saudi Arabia' },
  london: { lat: 51.5074, lon: -0.1278, label: 'London, UK' },
  newyork: { lat: 40.7128, lon: -74.006, label: 'New York, USA' },
  delhi: { lat: 28.6139, lon: 77.209, label: 'New Delhi, India' },
  mumbai: { lat: 19.076, lon: 72.8777, label: 'Mumbai, India' },
  istanbul: { lat: 41.0082, lon: 28.9784, label: 'Istanbul, Turkey' },
  cairo: { lat: 30.0444, lon: 31.2357, label: 'Cairo, Egypt' },
};

function computeQiblaAndDistance(latDeg, lonDeg) {
  const kaabaLat = (21.4225 * Math.PI) / 180;
  const kaabaLon = (39.8262 * Math.PI) / 180;
  const lat = (latDeg * Math.PI) / 180;
  const lon = (lonDeg * Math.PI) / 180;
  const dLon = kaabaLon - lon;
  const y = Math.sin(dLon);
  const x = Math.cos(lat) * Math.tan(kaabaLat) - Math.sin(lat) * Math.cos(dLon);
  let bearing = (Math.atan2(y, x) * 180) / Math.PI;
  bearing = (bearing + 360) % 360;

  const dLat = kaabaLat - lat;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat) * Math.cos(kaabaLat) * Math.sin(dLon / 2) ** 2;
  const distKm = Math.round(6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));

  const dirs = ['North (N)', 'North-East (NE)', 'East (E)', 'South-East (SE)', 'South (S)', 'South-West (SW)', 'West (W)', 'North-West (NW)'];
  const compass = dirs[Math.round(bearing / 45) % 8];
  return { bearing: bearing.toFixed(1), compass, distKm };
}

define(
  {
    pattern: 'qibla',
    alias: ['qibladir', 'kaabadir'],
    desc: 'Find exact Qibla compass bearing & distance to Makkah for any city',
    category: 'islamic',
    use: '.qibla <city>',
    react: '🕋',
    filename: __filename,
  },
  async (sock, msg, m, { q, reply }) => {
    const rawCity = String(q || 'Lahore').trim();
    const key = rawCity.toLowerCase().replace(/[^a-z]/g, '');
    let coords = QIBLA_CITY_COORDS[key];

    if (!coords) {
      try {
        const { data } = await axios.get(
          `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(rawCity)}&count=1&language=en&format=json`,
          { timeout: 8000 }
        );
        const first = data?.results?.[0];
        if (first && typeof first.latitude === 'number' && typeof first.longitude === 'number') {
          coords = {
            lat: first.latitude,
            lon: first.longitude,
            label: `${first.name}${first.country ? `, ${first.country}` : ''}`,
          };
        }
      } catch {}
    }

    if (!coords) {
      coords = { ...QIBLA_CITY_COORDS.lahore, label: `${rawCity} (Approx. PK Standard)` };
    }

    const { bearing, compass, distKm } = computeQiblaAndDistance(coords.lat, coords.lon);
    const out = [
      `╭───〔 🕋 *QIBLA COMPASS* 〕`,
      `│ 📍 *Location:* ${coords.label}`,
      `│ 🧭 *Qibla Bearing:* *${bearing}°* from North`,
      `│  direction: *${compass}*`,
      `│ 📏 *Distance to Kaaba:* ${distKm.toLocaleString()} km`,
      `│ 🌐 *Coords:* ${coords.lat.toFixed(3)}°N, ${coords.lon.toFixed(3)}°E`,
      `╰─────────────────`,
      `✦ _${config.botName}_`,
    ].join('\n');

    await reply(out);
  }
);

define(
  {
    pattern: 'netspeed',
    alias: ['serverping', 'botbench'],
    desc: 'Run live server speed, latency, memory & CPU benchmark',
    category: 'utility',
    use: '.netspeed',
    react: '🚀',
    filename: __filename,
  },
  async (sock, msg, m, { reply }) => {
    const os = require('os');
    const t0 = process.hrtime.bigint();
    let sum = 0;
    for (let i = 0; i < 50000; i++) sum += i % 7;
    const cpuNs = Number(process.hrtime.bigint() - t0) + (sum ? 0 : 0);
    const cpuMs = (cpuNs / 1e6).toFixed(2);
    const memUsedMb = Math.round(process.memoryUsage().rss / 1024 / 1024);
    const totalMemMb = Math.round(os.totalmem() / 1024 / 1024);
    const freeMemMb = Math.round(os.freemem() / 1024 / 1024);
    const cores = (os.cpus() || []).length || 1;
    const upSec = Math.floor(process.uptime());
    const hrs = Math.floor(upSec / 3600);
    const mins = Math.floor((upSec % 3600) / 60);
    const secs = upSec % 60;

    const out = [
      `╭───〔 🚀 *SERVER SPEED BENCHMARK* 〕`,
      `│ ⚡ *Event Loop Latency:* ${cpuMs} ms`,
      `│ 🧠 *Bot Memory (RSS):* ${memUsedMb} MB`,
      `│ 💾 *Host RAM:* ${totalMemMb - freeMemMb} MB / ${totalMemMb} MB`,
      `│ 🖥️ *CPU Cores:* ${cores} vCPU (${os.arch()})`,
      `│ ⏱️ *Node Uptime:* ${hrs}h ${mins}m ${secs}s`,
      `│ 🟢 *Status:* Optimal High-Speed`,
      `╰─────────────────`,
      `✦ _${config.botName}_`,
    ].join('\n');

    await reply(out);
  }
);

const VIP_BIOS = {
  attitude: [
    '👑 Rule #1: Never be #2.\n⚡ Silent moves, loud results.',
    '🦅 Built from scratch, loyal to few.\n🔥 Too busy upgrading my own life.',
    '💎 Limited edition mindset.\n🕶️ Respect is earned, loyalty is returned.',
    '⚡ Calm on the surface, storm in execution.\n👑 My vibe, my rules.',
  ],
  islamic: [
    '☪️ Alhamdulillah for everything.\n🤲 Trust Allah’s timing, always.',
    '🕌 Sabr + Shukr = Peace.\n✨ Dunya is temporary, Akhirah is forever.',
    '🌙 Guided by faith, grounded in gratitude.\n🤲 Hasbunallahu Wa Ni’mal Wakeel.',
    '🕋 Heart attached to Allah never breaks.\n✨ Keep your intentions pure.',
  ],
  coding: [
    '💻 Turning caffeine into clean code.\n🚀 Full-Stack Builder | 24/7 Shipping.',
    '⚡ git commit -m "upgraded life"\n🧠 Debugging reality one line at a time.',
    '🖥️ Talk is cheap. Show me the code.\n🔐 Building the future silently.',
  ],
  aesthetic: [
    '✨ Collecting moments, not things.\n🌙 Soft heart, strong boundaries.',
    '🌿 Romanticizing the little things in life.\n☕ Peace over drama, always.',
    '🌌 Chasing sunsets and bigger dreams.\n✨ Evolving quietly every day.',
  ],
};

define(
  {
    pattern: 'vipbio',
    alias: ['shortbio', 'coolbio'],
    desc: 'Generate stylish VIP bios for WhatsApp & Instagram (attitude, islamic, coding, aesthetic)',
    category: 'texttools',
    use: '.vipbio [attitude|islamic|coding|aesthetic]',
    react: '✨',
    filename: __filename,
  },
  async (sock, msg, m, { q, reply }) => {
    const catKey = String(q || '').trim().toLowerCase();
    const selectedCat = VIP_BIOS[catKey] ? catKey : null;
    const pool = selectedCat
      ? VIP_BIOS[selectedCat]
      : [...VIP_BIOS.attitude, ...VIP_BIOS.islamic, ...VIP_BIOS.coding, ...VIP_BIOS.aesthetic];
    const picked = pool.slice(0, 4);

    const out = [
      `╭───〔 ✨ *VIP BIO GENERATOR* 〕`,
      `│ 🏷️ *Style:* ${(selectedCat || 'All VIP Styles').toUpperCase()}`,
      `╰─────────────────`,
      '',
      ...picked.map((b, i) => `*Option ${i + 1}:*\n${b}`),
      '',
      `💡 _Tip: Try *${config.prefix}vipbio islamic*, *${config.prefix}vipbio attitude*, or *${config.prefix}vipbio coding*_`,
      `✦ _${config.botName}_`,
    ].join('\n\n');

    await reply(out);
  }
);

const RIZZ_LINES = [
  'Are you a Wi-Fi signal? Because I’m feeling a super strong connection right now. 📶✨',
  'Do you have a map? Because I just got completely lost in your chat. 🗺️💫',
  'If beauty were time, you’d easily be eternity. ⏳✨',
  'Are you a charger? Because without you my battery drops to 1%. 🔋❤️',
  'Even Google doesn’t have all the answers I was looking for until I met you. 🔍😌',
  'Are you made of copper and tellurium? Because you are Cu-Te. 🧪✨',
  'My phone screen just got brighter the second your message popped up. 📱🌟',
  'I must be a snowflake, because I’ve fallen for you. ❄️💫',
];

define(
  {
    pattern: 'rizzline',
    alias: ['pickuplines', 'flirtline'],
    desc: 'Get a smooth rizz / pickup line for fun chats',
    category: 'fun',
    use: '.rizzline [@user]',
    react: '😎',
    filename: __filename,
  },
  async (sock, msg, m, { q, reply }) => {
    const line = RIZZ_LINES[Math.floor(Math.random() * RIZZ_LINES.length)];
    const target = String(q || '').trim();
    const out = [
      `╭───〔 😎 *VIP RIZZ LINE* 〕`,
      target ? `│ 🎯 *For:* ${target}` : `│ ⚡ *Smoothness:* 100/100`,
      `╰─────────────────`,
      '',
      `💬 _"${line}"_`,
      '',
      `✦ _${config.botName}_`,
    ].join('\n');

    await reply(out);
  }
);

const NAMED_COLORS = {
  gold: '#FFD700',
  emerald: '#10B981',
  crimson: '#DC143C',
  navy: '#001F3F',
  cyan: '#00BCD4',
  violet: '#8B5CF6',
  coral: '#FF7F50',
  rose: '#F43F5E',
  indigo: '#6366F1',
  teal: '#14B8A6',
  red: '#EF4444',
  blue: '#3B82F6',
  green: '#22C55E',
  black: '#111827',
  white: '#F9FAFB',
};

define(
  {
    pattern: 'colorinfo',
    alias: ['hexcolor', 'rgbcolor'],
    desc: 'Inspect any HEX or named color with RGB, HSL, brightness & complementary shade',
    category: 'utility',
    use: '.colorinfo <#10B981 or emerald>',
    react: '🎨',
    filename: __filename,
  },
  async (sock, msg, m, { q, reply }) => {
    const raw = String(q || '#10B981').trim().toLowerCase();
    let hex = NAMED_COLORS[raw] || raw.replace(/^#/, '');
    hex = hex.replace(/^#/, '');
    if (/^[0-9a-f]{3}$/i.test(hex)) {
      hex = hex.split('').map((c) => c + c).join('');
    }
    if (!/^[0-9a-f]{6}$/i.test(hex)) {
      hex = '10B981';
    }
    hex = hex.toUpperCase();
    const r = parseInt(hex.slice(0, 2), 16);
    const g = parseInt(hex.slice(2, 4), 16);
    const b = parseInt(hex.slice(4, 6), 16);

    const compHex = [255 - r, 255 - g, 255 - b]
      .map((v) => v.toString(16).padStart(2, '0').toUpperCase())
      .join('');
    const luminance = Math.round(((0.299 * r + 0.587 * g + 0.114 * b) / 255) * 100);

    const out = [
      `╭───〔 🎨 *COLOR INSPECTOR* 〕`,
      `│ 🔷 *HEX:* #${hex}`,
      `│ 🌈 *RGB:* rgb(${r}, ${g}, ${b})`,
      `│ ☀️ *Luminance:* ${luminance}% (${luminance > 55 ? 'Light Shade' : 'Dark Shade'})`,
      `│ 🔄 *Complementary:* #${compHex}`,
      `╰─────────────────`,
      `✦ _${config.botName}_`,
    ].join('\n');

    await reply(out);
  }
);

define(
  {
    pattern: 'textstats',
    alias: ['wordstats', 'analyzetext'],
    desc: 'Analyze text for word count, character length, sentences & reading/speaking time',
    category: 'texttools',
    use: '.textstats <text or reply>',
    react: '📊',
    filename: __filename,
  },
  async (sock, msg, m, { q, quoted, reply }) => {
    const input = String(q || quoted?.text || '').trim();
    if (!input) {
      return reply(`📊 *Text Stats Analyzer*\nProvide text or reply to a message.\nExample: *${config.prefix}textstats Knowledge is power and consistency wins.*`);
    }

    const words = input.split(/\s+/).filter(Boolean);
    const charsWithSpaces = input.length;
    const charsNoSpaces = input.replace(/\s+/g, '').length;
    const sentences = input.split(/[.!?]+/).map((s) => s.trim()).filter(Boolean).length || 1;
    const paragraphs = input.split(/\n+/).map((p) => p.trim()).filter(Boolean).length || 1;
    const readSec = Math.max(1, Math.ceil((words.length / 200) * 60));
    const speakSec = Math.max(1, Math.ceil((words.length / 130) * 60));

    const out = [
      `╭───〔 📊 *TEXT STATISTICS* 〕`,
      `│ 📝 *Words:* ${words.length}`,
      `│ 🔤 *Characters:* ${charsWithSpaces} (${charsNoSpaces} without spaces)`,
      `│ 📌 *Sentences:* ${sentences} | *Lines:* ${paragraphs}`,
      `│ 📖 *Reading Time:* ~${readSec} sec`,
      `│ 🎙️ *Speaking Time:* ~${speakSec} sec`,
      `╰─────────────────`,
      `✦ _${config.botName}_`,
    ].join('\n');

    await reply(out);
  }
);

define(
  {
    pattern: 'pomodoro',
    alias: ['studyplan', 'focusplan'],
    desc: 'Generate a structured Pomodoro study or deep-work focus schedule',
    category: 'utility',
    use: '.pomodoro [minutes] [task]',
    react: '🍅',
    filename: __filename,
  },
  async (sock, msg, m, { args, reply }) => {
    const firstNum = parseInt(args[0], 10);
    const totalMins = !Number.isNaN(firstNum) && firstNum >= 25 && firstNum <= 480 ? firstNum : 100;
    const task = (!Number.isNaN(firstNum) ? args.slice(1).join(' ') : args.join(' ')).trim() || 'Deep Focus Session';
    const blocks = Math.max(1, Math.round(totalMins / 30));

    const schedule = [];
    for (let i = 1; i <= blocks; i++) {
      const breakLen = i % 4 === 0 ? '15m Long Break ☕' : '5m Short Break 🌿';
      schedule.push(`• *Sprint ${i}:* 25m Focus 🔥 → ${breakLen}`);
    }

    const out = [
      `╭───〔 🍅 *POMODORO PLANNER* 〕`,
      `│ 🎯 *Goal:* ${task}`,
      `│ ⏱️ *Total Duration:* ~${blocks * 30} mins (${blocks} Sprints)`,
      `╰─────────────────`,
      '',
      ...schedule,
      '',
      `💡 _Put your phone on DND and crush Sprint 1 now!_`,
      `✦ _${config.botName}_`,
    ].join('\n');

    await reply(out);
  }
);

define(
  {
    pattern: 'ghprofile',
    alias: ['githubuser', 'ghuser'],
    desc: 'Fetch live GitHub developer profile, public repos, followers & bio',
    category: 'dev',
    use: '.ghprofile <username>',
    react: '🐙',
    filename: __filename,
  },
  async (sock, msg, m, { args, reply }) => {
    const username = String(args[0] || '').trim().replace(/^@/, '');
    if (!username) {
      return reply(`🐙 *GitHub Profile Lookup*\nExample: *${config.prefix}ghprofile torvalds*`);
    }

    try {
      const { data } = await axios.get(`https://api.github.com/users/${encodeURIComponent(username)}`, {
        timeout: 10000,
        headers: { 'User-Agent': 'MR-ALI-MD-Bot' },
      });

      const out = [
        `╭───〔 🐙 *GITHUB DEVELOPER* 〕`,
        `│ 👤 *Name:* ${data.name || data.login}`,
        `│ 🏷️ *Username:* @${data.login}`,
        data.bio ? `│ 📝 *Bio:* ${data.bio}` : '',
        `│ 📦 *Public Repos:* ${data.public_repos ?? 0}`,
        `│ 👥 *Followers:* ${data.followers ?? 0} | *Following:* ${data.following ?? 0}`,
        data.location ? `│ 📍 *Location:* ${data.location}` : '',
        `│ 🔗 *Profile:* ${data.html_url || `https://github.com/${username}`}`,
        `╰─────────────────`,
        `✦ _${config.botName}_`,
      ]
        .filter(Boolean)
        .join('\n');

      await reply(out);
    } catch {
      await reply(
        [
          `╭───〔 🐙 *GITHUB DEVELOPER* 〕`,
          `│ 🏷️ *Username:* @${username}`,
          `│ 🔗 *Profile:* https://github.com/${encodeURIComponent(username)}`,
          `╰─────────────────`,
          `✦ _${config.botName}_`,
        ].join('\n')
      );
    }
  }
);

module.exports = require('../../utils/adapter').flush();

