// commands/linkgroup.js
const plugin = {
    pattern: "linkgroup",
    alias: ["gclink", "grouplink"],
    desc: "Get the group's invite link (Admin/Owner only)",
    category: "group",
    react: "🔗",
    filename: __filename,
    use: ".linkgroup",

    execute: async (conn, message, m, { from, isGroup, reply, sender }) => {
        try {
            if (!isGroup) return reply("❌ This command can only be used in groups.");

            let metadata;
            try {
                metadata = await conn.groupMetadata(from);
            } catch {
                return reply("❌ Failed to get group info.");
            }

            const participant = metadata.participants.find(p => p.id === sender);
            const isAdmin = participant?.admin === "admin" || participant?.admin === "superadmin";
            const botNum = conn.user.id.split(":")[0];
            const senderNum = sender.split("@")[0];
            const isOwner = botNum === senderNum || require('../../utils/ownerCheck').isOwner(sender);

            if (!isAdmin && !isOwner) return reply("❌ Only admins can use this command.");

            await conn.sendMessage(from, { react: { text: "🔗", key: message.key } });

            const code = await conn.groupInviteCode(from);
            const link = `https://chat.whatsapp.com/${code}`;

            await conn.sendMessage(from, {
                text: `🔗 *Group Link*\n\n📛 *Name:* ${metadata.subject}\n🌐 *Link:* ${link}`,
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

        } catch (e) {
            console.error("linkgroup error:", e.message);
            await reply("⚠️ Failed to fetch group link. Make sure I'm an admin.");
        }
    }
};


module.exports = require('../../utils/adapter').fromObject(plugin);
