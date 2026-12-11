const axios = require('axios');
const { define: cmd } = require('../../utils/adapter');
const config = require('../../config');

// 1. .mindfact / .fact2
cmd({
  pattern: 'mindfact',
  alias: ['fact2', 'trivia2'],
  desc: 'Get an interesting verified random fact',
  category: 'random',
  react: '💡',
  filename: __filename,
}, async (sock, mek, m, { from, reply }) => {
  try {
    const res = await axios.get('https://uselessfacts.jsph.pl/api/v2/facts/random', { timeout: 10000 });
    const factText = res.data?.text || 'Honey never spoils. Archaeologists have found pots of honey in ancient Egyptian tombs that are over 3,000 years old and still perfectly edible.';
    const bot = config.botName || 'ALI-MD';
    const out = `╭───❮ 💡 *MIND FACT* ❯───╮\n│\n│ ${factText}\n│\n╰─────────────────────────╯\n> ⚡ *Powered by ${bot}*`;
    await sock.sendMessage(from, { text: out }, { quoted: mek });
  } catch (err) {
    reply(`❌ Error fetching fact: ${err.message}`);
  }
});

// 2. .nasa / .apod
cmd({
  pattern: 'nasa',
  alias: ['apod', 'space'],
  desc: 'NASA Astronomy Picture of the Day with HD photo',
  category: 'utility',
  react: '🪐',
  filename: __filename,
}, async (sock, mek, m, { from, reply }) => {
  try {
    const res = await axios.get('https://api.nasa.gov/planetary/apod?api_key=DEMO_KEY', { timeout: 15000 });
    const data = res.data || {};
    const title = data.title || 'Astronomy Picture of the Day';
    const date = data.date || new Date().toISOString().split('T')[0];
    const explanation = data.explanation ? (data.explanation.length > 500 ? data.explanation.slice(0, 500) + '...' : data.explanation) : '';
    const imgUrl = data.hdurl || data.url;
    const bot = config.botName || 'ALI-MD';

    const caption = `╭───❮ 🪐 *NASA APOD* ❯───╮\n│ 🌟 *Title:* ${title}\n│ 📅 *Date:* ${date}\n╰─────────────────────────╯\n\n${explanation}\n\n> ⚡ *Powered by ${bot}*`;

    if (imgUrl && /^https?:\/\//i.test(imgUrl) && !imgUrl.includes('youtube.com')) {
      await sock.sendMessage(from, { image: { url: imgUrl }, caption }, { quoted: mek });
    } else {
      await sock.sendMessage(from, { text: `${caption}\n🔗 ${imgUrl || ''}` }, { quoted: mek });
    }
  } catch (err) {
    reply(`❌ NASA APOD error: ${err.message}`);
  }
});

// 3. .country / .countryinfo
cmd({
  pattern: 'country',
  alias: ['countryinfo', 'nation'],
  desc: 'Lookup country details, population, capital & flag',
  category: 'utility',
  react: '🌍',
  filename: __filename,
}, async (sock, mek, m, { from, args, text, reply }) => {
  const query = (text || args.join(' ')).trim();
  if (!query) return reply('📍 *Usage:* `.country <country name>`\n_Example: .country Pakistan_');

  try {
    const res = await axios.get(`https://restcountries.com/v3.1/name/${encodeURIComponent(query)}`, { timeout: 15000 });
    const c = Array.isArray(res.data) ? res.data[0] : null;
    if (!c) return reply(`❌ Country *"${query}"* not found.`);

    const name = c.name?.common || query;
    const official = c.name?.official || name;
    const capital = (c.capital || ['N/A']).join(', ');
    const population = (c.population || 0).toLocaleString();
    const region = `${c.region || ''} (${c.subregion || ''})`;
    const currencies = c.currencies ? Object.values(c.currencies).map((curr) => `${curr.name} (${curr.symbol || ''})`).join(', ') : 'N/A';
    const languages = c.languages ? Object.values(c.languages).join(', ') : 'N/A';
    const flag = c.flag || '🏳️';
    const maps = c.maps?.googleMaps || '';
    const bot = config.botName || 'ALI-MD';

    const out = `╭───❮ ${flag} *COUNTRY INFO: ${name.toUpperCase()}* ❯───╮
│ 🏛️ *Official:* ${official}
│ 🏙️ *Capital:* ${capital}
│ 👥 *Population:* ${population}
│ 🌐 *Region:* ${region}
│ 💵 *Currency:* ${currencies}
│ 🗣️ *Languages:* ${languages}
│ 🗺️ *Map:* ${maps}
╰─────────────────────────╯
> ⚡ *Powered by ${bot}*`;

    if (c.flags?.png) {
      await sock.sendMessage(from, { image: { url: c.flags.png }, caption: out }, { quoted: mek });
    } else {
      await sock.sendMessage(from, { text: out }, { quoted: mek });
    }
  } catch (err) {
    reply(`❌ Error: ${err.response?.status === 404 ? 'Country not found' : err.message}`);
  }
});

// 4. .wisdom / .lifeadvice
cmd({
  pattern: 'wisdom',
  alias: ['lifeadvice', 'lifetip'],
  desc: 'Get meaningful wisdom & life advice',
  category: 'quotes',
  react: '💎',
  filename: __filename,
}, async (sock, mek, m, { from, reply }) => {
  try {
    const res = await axios.get('https://api.adviceslip.com/advice', { timeout: 10000 });
    const advice = res.data?.slip?.advice || 'Always trust your instincts.';
    const bot = config.botName || 'ALI-MD';
    const out = `╭───❮ 💎 *DAILY WISDOM* ❯───╮\n│\n│ "${advice}"\n│\n╰─────────────────────────╯\n> ⚡ *Powered by ${bot}*`;
    await sock.sendMessage(from, { text: out }, { quoted: mek });
  } catch (err) {
    reply(`❌ Advice error: ${err.message}`);
  }
});

// 5. .tinylink / .shorturl2
cmd({
  pattern: 'tinylink',
  alias: ['shorturl2', 'makelink'],
  desc: 'Shorten long URLs using TinyURL',
  category: 'utility',
  react: '🔗',
  filename: __filename,
}, async (sock, mek, m, { from, args, text, reply }) => {
  const target = (text || args[0] || '').trim();
  if (!target || !/^https?:\/\//i.test(target)) {
    return reply('🔗 *Usage:* `.tinylink <https://full-url>`\n_Example: .tinylink https://www.google.com_');
  }

  try {
    const res = await axios.get(`https://tinyurl.com/api-create.php?url=${encodeURIComponent(target)}`, { timeout: 10000 });
    const short = String(res.data || '').trim();
    const bot = config.botName || 'ALI-MD';
    const out = `╭───❮ 🔗 *URL SHORTENER* ❯───╮\n│ 📥 *Original:* ${target}\n│ ⚡ *Short Link:* ${short}\n╰─────────────────────────╯\n> ⚡ *Powered by ${bot}*`;
    await sock.sendMessage(from, { text: out }, { quoted: mek });
  } catch (err) {
    reply(`❌ Failed to shorten URL: ${err.message}`);
  }
});

// 6. .pun / .jokes2
cmd({
  pattern: 'pun',
  alias: ['jokes2', 'laugh'],
  desc: 'Get a hilarious clean joke or pun',
  category: 'fun',
  react: '😂',
  filename: __filename,
}, async (sock, mek, m, extra) => {
  const { from, args, reply } = extra;
  try {
    const { getLocalizedJoke } = require('../../utils/jokesEngine');
    const { joke: jokeText } = await getLocalizedJoke({
      sock,
      extra,
      args: args || [],
      chatId: from || mek?.key?.remoteJid,
      style: 'joke',
      preferLive: true,
    });
    const bot = config.botName || 'ALI-MD';
    const out = `╭───❮ 😂 *CLEAN JOKE & PUN* ❯───╮\n│\n│ ${jokeText.replace(/\n/g, '\n│ ')}\n│\n╰─────────────────────────╯\n> ⚡ *Powered by ${bot}*`;
    await sock.sendMessage(from, { text: out }, { quoted: mek });
  } catch (err) {
    reply(`❌ Error fetching joke: ${err.message}`);
  }
});

// 7. .dns / .whois
cmd({
  pattern: 'dns',
  alias: ['whois', 'lookup'],
  desc: 'Cloudflare DNS lookup for any domain',
  category: 'dev',
  react: '🌐',
  filename: __filename,
}, async (sock, mek, m, { from, args, text, reply }) => {
  let domain = (text || args[0] || '').trim().replace(/^https?:\/\//i, '').split('/')[0];
  if (!domain) return reply('🌐 *Usage:* `.dns <domain>`\n_Example: .dns google.com_');

  try {
    const res = await axios.get(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(domain)}&type=A`, {
      headers: { Accept: 'application/dns-json' },
      timeout: 10000,
    });
    const answers = res.data?.Answer || [];
    const ips = answers.map((a) => a.data).join(', ') || 'No A records found';
    const bot = config.botName || 'ALI-MD';
    const out = `╭───❮ 🌐 *DNS LOOKUP* ❯───╮\n│ 🏷️ *Domain:* ${domain}\n│ 📡 *Status:* ${res.data?.Status === 0 ? 'Resolved (NOERROR)' : 'Status ' + res.data?.Status}\n│ 🖥️ *IPv4:* ${ips}\n╰─────────────────────────╯\n> ⚡ *Powered by ${bot}*`;
    await sock.sendMessage(from, { text: out }, { quoted: mek });
  } catch (err) {
    reply(`❌ DNS lookup error: ${err.message}`);
  }
});

// 8. .createqr / .makeqr
cmd({
  pattern: 'createqr',
  alias: ['qr2', 'makeqr'],
  desc: 'Generate a clean QR Code image',
  category: 'utility',
  react: '🏁',
  filename: __filename,
}, async (sock, mek, m, { from, args, text, reply }) => {
  const content = (text || args.join(' ')).trim();
  if (!content) return reply('🏁 *Usage:* `.createqr <text or link>`\n_Example: .createqr https://whatsapp.com_');

  try {
    const qrUrl = `https://api.qrserver.com/v1/create-qr-code/?size=500x500&margin=15&data=${encodeURIComponent(content)}`;
    const bot = config.botName || 'ALI-MD';
    const caption = `╭───❮ 🏁 *QR CODE GENERATED* ❯───╮\n│ 📄 *Data:* ${content.length > 50 ? content.slice(0, 50) + '...' : content}\n╰─────────────────────────╯\n> ⚡ *Powered by ${bot}*`;
    await sock.sendMessage(from, { image: { url: qrUrl }, caption }, { quoted: mek });
  } catch (err) {
    reply(`❌ Failed to create QR code: ${err.message}`);
  }
});

module.exports = require('../../utils/adapter').flush();
