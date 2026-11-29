// commands/shazam.js
const axios = require("axios");
const FormData = require("form-data");
const { downloadContentFromMessage } = require("@whiskeysockets/baileys");

const plugin = {
    pattern: "shazam",
    desc: "Identify a song from a replied audio/voice note",
    category: "utility",
    react: "🎼",
    filename: __filename,
    use: "<reply to audio>",

    execute: async (conn, message, m, { from, reply }) => {
        try {
            const quoted = message.message?.extendedTextMessage?.contextInfo?.quotedMessage;
            const node = quoted?.audioMessage;
            if (!node) return reply("❌ Reply to an audio/voice note with *.shazam*");

            await conn.sendMessage(from, { react: { text: "🎼", key: message.key } });

            const stream = await downloadContentFromMessage(node, "audio");
            let buffer = Buffer.from([]);
            for await (const chunk of stream) buffer = Buffer.concat([buffer, chunk]);

            const form = new FormData();
            form.append("file", buffer, { filename: "audio.mp3" });

            const { data } = await axios.post("https://api.audd.io/", form, {
                headers: form.getHeaders(),
                params: { api_token: process.env.AUDD_API_KEY || "test" },
                timeout: 30000
            });

            const track = data?.result;
            if (!track) return reply("❌ Couldn't identify that song. Try a clearer clip.");

            await conn.sendMessage(from, {
                text: `🎼 *Song Found!*\n\n📖 *Title:* ${track.title}\n👤 *Artist:* ${track.artist}\n💿 *Album:* ${track.album || "Unknown"}\n🔗 ${track.song_link || ""}`,
                contextInfo: { forwardingScore: 999, isForwarded: true, forwardedNewsletterMessageInfo: { newsletterJid: require('../../config').newsletterJid, newsletterName: require('../../config').newsletterName, serverMessageId: 200 } }
            }, { quoted: message });

        } catch (err) {
            console.error("❌ shazam command error:", err.message);
            await reply(`⚠️ Error: ${err.message}`);
        }
    }
};


module.exports = require('../../utils/adapter').fromObject(plugin);
