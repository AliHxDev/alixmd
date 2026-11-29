// commands/creategc.js
// the bot — ported from patron MD's .creategc (owner only)
const { isOwner } = require('../../utils/ownerCheck');

const plugin = {
    pattern: "creategc",
    alias: ["creategroup"],
    desc: "Create a new WhatsApp group (owner only)",
    category: "owner",
    react: "📦",
    filename: __filename,
    use: ".creategc <group name>",

    execute: async (conn, message, m, { args, from, reply, sender }) => {
        try {
            if (!isOwner(sender)) {
                return reply("❌ This command is restricted to the bot owner only.");
            }

            const groupName = args.join(" ").trim();
            if (!groupName) {
                return reply("❌ Usage: *.creategc <group name>*");
            }

            const created = await conn.groupCreate(groupName, []);
            const inviteCode = await conn.groupInviteCode(created.id);
            const link = `https://chat.whatsapp.com/${inviteCode}`;

            const text = `╔═══〔 📦 𝗚𝗿𝗼𝘂𝗽 𝗖𝗿𝗲𝗮𝘁𝗲𝗱 〕═══❒
║ ⿻ 𝗡𝗮𝗺𝗲: ${created.subject}
║ ⿻ 𝗚𝗿𝗼𝘂𝗽 𝗜𝗗: ${created.id}
║ ⿻ 𝗟𝗶𝗻𝗸: ${link}
╚════════════════❒
> 𝐏𝐎𝐖𝐄𝐑𝐄𝐃 𝐁𝐘 𝐒𝐔𝐁𝐇𝐀𝐍 𝐌𝐃`;

            return await conn.sendMessage(from, { text }, { quoted: message });
        } catch (err) {
            console.error("❌ creategc error:", err.message);
            return reply(`❌ Failed to create group: ${err.message}`);
        }
    }
};


module.exports = require('../../utils/adapter').fromObject(plugin);
