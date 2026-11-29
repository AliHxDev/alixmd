// commands/pastebin.js
const axios = require("axios");

const plugin = {
    pattern: "pastebin",
    alias: ["paste"],
    desc: "Paste text and get a shareable link",
    category: "utility",
    react: "📋",
    filename: __filename,
    use: ".pastebin <text>",

    execute: async (conn, mek, m, { from, q, args }) => {
        const send = (text) => conn.sendMessage(from, {
            text, contextInfo: { forwardingScore: 999, isForwarded: true, forwardedNewsletterMessageInfo: { newsletterJid: require('../../config').newsletterJid, newsletterName: require('../../config').newsletterName, serverMessageId: 200 } }
        }, { quoted: mek });

        try {
            const content = (q || args.join(" ")).trim();
            if (!content) return send("❎ Provide the text to paste.\n\n📌 Example: .pastebin hello world");

            await conn.sendMessage(from, { react: { text: "📋", key: mek.key } });

            const { data } = await axios.get(`https://dpaste.org/api/`, {
                params: { content, format: "url" }
            }).catch(async () => {
                // fallback provider
                return axios.post("https://api.paste.ee/v1/pastes", { sections: [{ contents: content }] }, {
                    headers: { "X-Auth-Token": process.env.PASTEE_KEY || "public" }
                });
            });

            const url = typeof data === "string" ? data.trim() : (data?.link || data?.url);
            if (!url) return send("❌ Failed to create paste, try again.");

            await send(`📋 *Pasted!*\n\n🔗 ${url}`);

        } catch (err) {
            console.error("❌ pastebin command error:", err.message);
            await send(`⚠️ Error: ${err.message}`);
        }
    }
};


module.exports = require('../../utils/adapter').fromObject(plugin);
