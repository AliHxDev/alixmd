// commands/pubgstalk.js
const axios = require("axios");

const plugin = {
    pattern: "pubgstalk",
    alias: ["pubginfo"],
    desc: "Look up public PUBG Mobile player stats",
    category: "utility",
    react: "🎮",
    filename: __filename,
    use: ".pubgstalk <player name>",

    execute: async (conn, mek, m, { from, q, args }) => {
        const send = (text) => conn.sendMessage(from, {
            text, contextInfo: { forwardingScore: 999, isForwarded: true, forwardedNewsletterMessageInfo: { newsletterJid: require('../../config').newsletterJid, newsletterName: require('../../config').newsletterName, serverMessageId: 200 } }
        }, { quoted: mek });

        try {
            const name = (q || args.join(" ")).trim();
            if (!name) return send("❎ Provide a PUBG player name.\n\n📌 Example: .pubgstalk ShroudYT");

            await conn.sendMessage(from, { react: { text: "🎮", key: mek.key } });

            const { data } = await axios.get(`https://api.princetechn.com/api/stalk/pubg`, { params: { apikey: "prince", name }, timeout: 20000 });
            const info = data?.result;
            if (!info) return send("❌ Player not found.");

            await send(`🎮 *PUBG Player Info*\n\n👤 *Name:* ${info.name || name}\n🆔 *ID:* ${info.id || "Unknown"}\n🏆 *Tier:* ${info.tier || "Unknown"}\n\n> _ᴘᴏᴡᴇʀᴇᴅ ʙʏ ${require('../../config').botName}_`);

        } catch (err) {
            console.error("❌ pubgstalk command error:", err.message);
            await send(`⚠️ Error: ${err.message}`);
        }
    }
};


module.exports = require('../../utils/adapter').fromObject(plugin);
