// commands/tweet.js
const axios = require("axios");

const plugin = {
    pattern: "tweet",
    alias: ["twitter", "x"],
    desc: "Download a Twitter/X video",
    react: "🐦",
    category: "download",
    filename: __filename,
    use: ".tweet <link>",

    execute: async (conn, mek, m, { from, q }) => {
        const send = (text) => conn.sendMessage(from, {
            text, contextInfo: { forwardingScore: 999, isForwarded: true, forwardedNewsletterMessageInfo: { newsletterJid: require('../../config').newsletterJid, newsletterName: require('../../config').newsletterName, serverMessageId: 200 } }
        }, { quoted: mek });

        try {
            if (!q || !(q.includes("twitter.com") || q.includes("x.com"))) return send("❎ Please provide a valid Twitter/X link.");

            await conn.sendMessage(from, { react: { text: "🐦", key: mek.key } });

            const { data } = await axios.get(`https://api.princetechn.com/api/download/twitterdl`, { params: { apikey: "prince", url: q }, timeout: 25000 });
            const url = data?.result?.hd || data?.result?.sd || data?.result?.url;
            if (!url) return send("❌ Failed to fetch that video.");

            await conn.sendMessage(from, { video: { url }, caption: "> _ᴘᴏᴡᴇʀᴇᴅ ʙʏ " + require('../../config').botName + "_" }, { quoted: mek });

        } catch (err) {
            console.error("❌ tweet command error:", err.message);
            await send(`⚠️ Error: ${err.message}`);
        }
    }
};


module.exports = require('../../utils/adapter').fromObject(plugin);
