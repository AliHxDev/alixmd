const { getCachedGroupMetadata } = require('../../utils/groupCache');
async function admintagCommand(sock, from, msg, isSenderAdmin, isBotAdmin, botData, saveBotData, args) {
    if (!from.endsWith('@g.us')) {
        return await sock.sendMessage(from, {
            text: "‎*┇•* ❌ ᴛʜɪs ᴄᴏᴍᴍᴀɴᴅ ᴏɴʟʏ ᴡᴏʀᴋs ɪɴ ɢʀᴏᴜᴘs."
        }, { quoted: msg });
    }
    if (!isSenderAdmin) {
        return await sock.sendMessage(from, {
            text: "‎*┇•* ❌ ᴏɴʟʏ ɢʀᴏᴜᴘ ᴀᴅᴍɪɴs ᴄᴀɴ ᴜsᴇ ᴛʜɪs ᴄᴏᴍᴍᴀɴᴅ."
        }, { quoted: msg });
    }

    const note = args.join(' ').trim();

    try {
        const metadata = await getCachedGroupMetadata(sock, from);
        const admins = metadata.participants.filter(p => p.admin === 'admin' || p.admin === 'superadmin');

        if (admins.length === 0) {
            return await sock.sendMessage(from, {
                text: "‎*┇•* ❌ ɴᴏ ᴀᴅᴍɪɴs ғᴏᴜɴᴅ ɪɴ ᴛʜɪs ɢʀᴏᴜᴘ."
            }, { quoted: msg });
        }

        const adminJids = admins.map(a => a.id);

        let text =
            `‎*╭┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*\n` +
            `‎*┇•* 👮 ᴀᴅᴍɪɴ ᴛᴀɢ\n` +
            (note ? `‎*┇•* ${note}\n` : ``) +
            `‎*╰┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*\n\n`;

        for (const admin of admins) {
            const role = admin.admin === 'superadmin' ? '👑' : '🛡';
            text += `${role} @${admin.id.split('@')[0]}\n`;
        }

        await sock.sendMessage(from, { text, mentions: adminJids }, { quoted: msg });
    } catch (e) {
        await sock.sendMessage(from, {
            text: `‎*┇•* ❌ ғᴀɪʟᴇᴅ ᴛᴏ ᴛᴀɢ ᴀᴅᴍɪɴs: ${e.message}`
        }, { quoted: msg }).catch(() => {});
    }
}


module.exports = require('../../utils/adapter').legacy(admintagCommand, {"name":"admintag","aliases":[],"category":"group","access":"groupAdmin","sig":"adminBotData"});
