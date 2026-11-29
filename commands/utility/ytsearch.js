// commands/ytsearch.js
const axios = require("axios");

const plugin = {
    pattern: "ytsearch",
    desc: "Search YouTube videos",
    react: "🔍",
    category: "utility",
    filename: __filename,
    use: ".ytsearch <query>",

    execute: async (conn, mek, m, { from, q, args }) => {
        const send = (text) => conn.sendMessage(from, {
            text, contextInfo: { forwardingScore: 999, isForwarded: true, forwardedNewsletterMessageInfo: { newsletterJid: require('../../config').newsletterJid, newsletterName: require('../../config').newsletterName, serverMessageId: 200 } }
        }, { quoted: mek });

        try {
            const query = (q || args.join(" ")).trim();
            if (!query) return send("❎ Provide a search term.\n\n📌 Example: .ytsearch lofi beats");

            await conn.sendMessage(from, { react: { text: "🔍", key: mek.key } });

            const { data } = await axios.get(`https://api.princetechn.com/api/search/ytsearch`, { params: { apikey: "prince", query }, timeout: 15000 });
            const results = (data?.results || data?.result || []).slice(0, 8);
            if (!results.length) return send("❌ No results found.");

            const text = `🔍 *YouTube Search: ${query}*\n\n` + results.map((r, i) =>
                `${i + 1}. *${r.title}*\n   👤 ${r.channel || r.author || "Unknown"} | ⏱️ ${r.duration || "?"}\n   🔗 ${r.url}`
            ).join("\n\n");

            await send(text);

        } catch (err) {
            console.error("❌ ytsearch command error:", err.message);
            await send(`⚠️ Error: ${err.message}`);
        }
    }
};


module.exports = require('../../utils/adapter').fromObject(plugin);
