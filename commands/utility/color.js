// commands/color.js
const plugin = {
    pattern: "color",
    desc: "Preview a hex color",
    category: "utility",
    react: "🎨",
    filename: __filename,
    use: ".color #ff5733",

    execute: async (conn, message, m, { from, args, q, reply }) => {
        try {
            let hex = (q || args.join(" ") || "").trim().replace("#", "");
            if (!/^[0-9a-fA-F]{6}$/.test(hex)) {
                return reply("❌ Give a valid 6-digit hex code.\n\n📌 Example: *.color ff5733*");
            }

            await conn.sendMessage(from, { react: { text: "🎨", key: message.key } });

            const r = parseInt(hex.slice(0, 2), 16);
            const g = parseInt(hex.slice(2, 4), 16);
            const b = parseInt(hex.slice(4, 6), 16);

            const swatchUrl = `https://singlecolorimage.com/get/${hex}/400x200`;

            await conn.sendMessage(from, {
                image: { url: swatchUrl },
                caption: `🎨 *Color Preview*\n\n🔸 HEX: #${hex.toUpperCase()}\n🔸 RGB: ${r}, ${g}, ${b}\n\n> _ᴘᴏᴡᴇʀᴇᴅ ʙʏ ${require('../../config').botName}_`
            }, { quoted: message });

        } catch (err) {
            console.error("❌ color command error:", err.message);
            await reply(`⚠️ Error: ${err.message}`);
        }
    }
};


module.exports = require('../../utils/adapter').fromObject(plugin);
