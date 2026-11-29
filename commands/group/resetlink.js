// commands/resetlink.js
// the bot — ported from patron MD's .resetlink
// Revokes the current group invite link and generates a fresh one.
const { isOwner } = require('../../utils/ownerCheck');

const plugin = {
    pattern: "resetlink",
    alias: ["revoke"],
    desc: "Revoke the old group link and generate a new one (Admin/Owner only)",
    category: "group",
    react: "🔄",
    filename: __filename,
    use: ".resetlink",

    execute: async (conn, message, m, { from, isGroup, isAdmins, reply, sender }) => {
        try {
            if (!isGroup) return reply("❌ This command can only be used in groups.");
            if (!isAdmins && !isOwner(sender)) {
                return reply("❌ Only group admins or the bot owner can use this command.");
            }

            let botIsAdmin = false;
            try {
                const metadata = await conn.groupMetadata(from);
                const botNumber = conn.user.id.split(":")[0].split("@")[0];
                const botParticipant = metadata.participants.find(p => p.id.split("@")[0] === botNumber);
                botIsAdmin = botParticipant?.admin === "admin" || botParticipant?.admin === "superadmin";
            } catch {}

            if (!botIsAdmin) {
                return reply("❌ I need to be an admin in this group to reset the link.");
            }

            await conn.groupRevokeInvite(from);
            const newCode = await conn.groupInviteCode(from);
            const newLink = `https://chat.whatsapp.com/${newCode}`;

            return reply(`✅ Group link reset successfully!\n\n🔗 New link: ${newLink}`);
        } catch (err) {
            console.error("❌ resetlink error:", err.message);
            return reply(`❌ Failed to reset the group link: ${err.message}`);
        }
    }
};


module.exports = require('../../utils/adapter').fromObject(plugin);
