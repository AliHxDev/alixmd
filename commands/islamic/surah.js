// commands/surah.js
const axios = require('axios');

const API_URL = 'https://api.nexoracle.com/islamic/surah-details';
const API_KEY = '58b3609c238b2b6bb6';

let cache = null;
let cacheTime = 0;
const CACHE_TTL = 1000 * 60 * 60; // 1 hour — full list rarely changes

async function fetchSurahs() {
    if (cache && (Date.now() - cacheTime) < CACHE_TTL) return cache;

    const { data } = await axios.get(API_URL, {
        params: { apikey: API_KEY },
        timeout: 20000
    });

    if (!data || data.status !== 200 || !Array.isArray(data.result) || data.result.length === 0) {
        throw new Error('Surah data unavailable right now.');
    }

    cache = data.result;
    cacheTime = Date.now();
    return cache;
}

function buildListText(surahs) {
    let text = `‎*╭ׂ┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣─̇─̣┈᛭*
‎*┊* *_${require('../../config').botName} ǫᴜʀᴀɴ sᴜʀᴀʜs_*
‎*┊┈─̇─̣┈┄┄┄┄┄┄┄┄┄┄┄─̇─̣┈᛭*
`;
    surahs.forEach(s => {
        text += `‎*┊• ${parseInt(s.index)}. ${s.title_en} - ${s.title_ar}*\n`;
    });
    text += `‎*┊┈─̇─̣┈┄┄┄┄┄┄┄┄┄┄┄─̇─̣┈᛭*
‎*┊• 📝 ᴜsᴇ:*
‎*┊• .surah <1-114>*
‎*┊• .surah <name>*
‎*┊• 📌 ᴇxᴀᴍᴘʟᴇ:*
‎*┊• .surah 1  or  .surah baqara*
‎*╰┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣─̇─̣┈᛭*`;
    return text;
}

function buildDetailText(s) {
    const juzList = s.juz.map(j => `ᴊᴜᴢ ${parseInt(j.index)} (${j.verse.start.replace('verse_', 'ᴀʏᴀʜ ')} - ${j.verse.end.replace('verse_', 'ᴀʏᴀʜ ')})`).join(', ');

    return `‎*╭ׂ┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣─̇─̣┈᛭*
‎*┊* *_${require('../../config').botName} sᴜʀᴀʜ ᴅᴇᴛᴀɪʟs_*
‎*┊┈─̇─̣┈┄┄┄┄┄┄┄┄┄┄┄─̇─̣┈᛭*
‎*┊• 🔢 sᴜʀᴀʜ ɴᴏ:* ${parseInt(s.index)}
‎*┊• 📖 ɴᴀᴍᴇ:* ${s.title_en}
‎*┊• ☪️ ᴀʀᴀʙɪᴄ:* ${s.title_ar}
‎*┊• 📍 ʀᴇᴠᴇᴀʟᴇᴅ ɪɴ:* ${s.place} (${s.type})
‎*┊• 🔡 ᴠᴇʀsᴇs:* ${s.verses}
‎*┊• 📄 sᴛᴀʀᴛs ᴘᴀɢᴇ:* ${s.pages}
‎*┊• 📚 ᴊᴜᴢ:* ${juzList}
‎*╰┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣─̇─̣┈᛭*`;
}

async function surahCommand(sock, from, msg, args) {
    try {
        await sock.sendMessage(from, { react: { text: '☪️', key: msg.key } }).catch(() => {});

        const surahs = await fetchSurahs();
        const query = args.join(' ').trim();

        if (!query) {
            await sock.sendMessage(from, { text: buildListText(surahs) }, { quoted: msg });
            await sock.sendMessage(from, { react: { text: '✅', key: msg.key } }).catch(() => {});
            return;
        }

        const num = parseInt(query);
        let match = null;

        if (num && num >= 1 && num <= 114) {
            match = surahs.find(s => parseInt(s.index) === num);
        } else {
            const q = query.toLowerCase();
            match = surahs.find(s => s.title_en.toLowerCase().includes(q));
        }

        if (!match) {
            return await sock.sendMessage(from, {
                text: `‎*╭ׂ┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣─̇─̣┈᛭*
‎*┊• ❌ sᴜʀᴀʜ ɴᴏᴛ ꜰᴏᴜɴᴅ: "${query}"*
‎*┊• ᴜsᴇ: .surah <1-114> ᴏʀ .surah <name>*
‎*╰┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣─̇─̣┈᛭*`
            }, { quoted: msg });
        }

        await sock.sendMessage(from, { text: buildDetailText(match) }, { quoted: msg });
        await sock.sendMessage(from, { react: { text: '✅', key: msg.key } }).catch(() => {});

    } catch (err) {
        console.error('[surah] Error:', err.message);
        await sock.sendMessage(from, {
            text: `‎*╭ׂ┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣─̇─̣┈᛭*
‎*┊• ❌ ᴇʀʀᴏʀ: ${err.message}*
‎*╰┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣─̇─̣┈᛭*`
        }, { quoted: msg }).catch(() => {});
        await sock.sendMessage(from, { react: { text: '❌', key: msg.key } }).catch(() => {});
    }
}


module.exports = require('../../utils/adapter').legacy(surahCommand, {"name":"surah","aliases":[],"category":"islamic","access":"public","sig":"args"});
