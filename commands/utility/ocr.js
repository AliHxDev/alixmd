// commands/ocr.js
const axios = require("axios");
const FormData = require("form-data");
const { downloadContentFromMessage } = require("@whiskeysockets/baileys");

const plugin = {
    pattern: "ocr",
    alias: ["readtext"],
    desc: "Extract text from an image",
    category: "utility",
    react: "📄",
    filename: __filename,
    use: "<reply to an image>",

    execute: async (conn, message, m, { from, reply }) => {
        try {
            const quoted = message.message?.extendedTextMessage?.contextInfo?.quotedMessage;
            const imgNode = quoted?.imageMessage;
            if (!imgNode) return reply("❌ Reply to an image with *.ocr*");

            await conn.sendMessage(from, { react: { text: "📄", key: message.key } });

            const stream = await downloadContentFromMessage(imgNode, "image");
            let buffer = Buffer.from([]);
            for await (const chunk of stream) buffer = Buffer.concat([buffer, chunk]);

            const form = new FormData();
            form.append("apikey", process.env.OCR_API_KEY || "K81241004488957"); // OCR.space free demo key
            form.append("language", "eng");
            form.append("isOverlayRequired", "false");
            form.append("file", buffer, { filename: "image.jpg", contentType: "image/jpeg" });

            const { data } = await axios.post("https://api.ocr.space/parse/image", form, {
                headers: form.getHeaders(),
                maxBodyLength: Infinity,
                timeout: 30000
            });

            const text = data?.ParsedResults?.[0]?.ParsedText?.trim();
            if (!text) return reply("❌ Couldn't extract any text from that image.");

            await conn.sendMessage(from, {
                text: `📄 *Extracted Text*\n\n${text}`,
                contextInfo: {
                    forwardingScore: 999,
                    isForwarded: true,
                    forwardedNewsletterMessageInfo: {
                        newsletterJid: require('../../config').newsletterJid,
                        newsletterName: require('../../config').newsletterName,
                        serverMessageId: 200
                    }
                }
            }, { quoted: message });

        } catch (err) {
            console.error("❌ ocr command error:", err.message);
            await reply(`⚠️ Error: ${err.message}`);
        }
    }
};


module.exports = require('../../utils/adapter').fromObject(plugin);
