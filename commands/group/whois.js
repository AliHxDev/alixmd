const { getCachedGroupMetadata } = require('../../utils/groupCache');
async function whoisCommand(sock, from, msg) {
    if (!from.endsWith('@g.us')) {
        return sock.sendMessage(from, {
            text: "❌ This command can only be used in groups."
        }, { quoted: msg });
    }

    const mentioned = msg.message?.extendedTextMessage?.contextInfo?.mentionedJid || [];
    const quoted = msg.message?.extendedTextMessage?.contextInfo?.participant;
    const target = mentioned[0] || quoted;

    if (!target) {
        return sock.sendMessage(from, {
            text:
`*╭┉┉┉┉◉◉◉┉┉┉┉┉┉┉┉┉┉━┈⍟*
*┋*  *_${require('../../config').botName} ᴡʜᴏɪs_*
*┋┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━•⟢*
*┋⋄ ➠ ❌ ᴛᴀɢ ᴏʀ ʀᴇᴘʟʏ ᴛᴏ ᴀ ᴍᴇᴍʙᴇʀ.*
*╰┉┉┉┉◉◉◉┉┉┉┉┉┉┉┉┉━┈┈⍟*`
        }, { quoted: msg });
    }

    try {
        const meta = await getCachedGroupMetadata(sock, from);
        const member = meta.participants.find(p => p.id === target);

        if (!member) {
            return sock.sendMessage(from, {
                text:
`*╭┉┉┉┉◉◉◉┉┉┉┉┉┉┉┉┉┉━┈⍟*
*┋*  *_${require('../../config').botName} ᴡʜᴏɪs_*
*┋┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━•⟢*
*┋⋄ ➠ ❌ ᴍᴇᴍʙᴇʀ ɴᴏᴛ ғᴏᴜɴᴅ.*
*╰┉┉┉┉◉◉◉┉┉┉┉┉┉┉┉┉━┈┈⍟*`
            }, { quoted: msg });
        }

        const role =
            member.admin === "superadmin"
                ? "👑 ꜱᴜᴘᴇʀ ᴀᴅᴍɪɴ"
                : member.admin === "admin"
                ? "🛡️ ᴀᴅᴍɪɴ"
                : "👤 ᴍᴇᴍʙᴇʀ";

        await sock.sendMessage(from, {
            text:
`*╭┉┉┉┉◉◉◉┉┉┉┉┉┉┉┉┉┉━┈⍟*
*┋*  *_${require('../../config').botName} ᴡʜᴏɪs_*
*┋┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━•⟢*
*┋⋄ ➠ 👤 ɴᴜᴍʙᴇʀ:* @${target.split("@")[0]}
*┋⋄ ➠ 🛡️ ʀᴏʟᴇ:* ${role}
*┋⋄ ➠ 👥 ɢʀᴏᴜᴘ:* ${meta.subject}
*╰┉┉┉┉◉◉◉┉┉┉┉┉┉┉┉┉━┈┈⍟*`,
            mentions: [target]
        }, { quoted: msg });

    } catch (e) {
        await sock.sendMessage(from, {
            text:
`*╭┉┉┉┉◉◉◉┉┉┉┉┉┉┉┉┉┉━┈⍟*
*┋*  *_${require('../../config').botName} ᴡʜᴏɪs_*
*┋┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━•⟢*
*┋⋄ ➠ ❌ ꜰᴀɪʟᴇᴅ ᴛᴏ ꜰᴇᴛᴄʜ ᴍᴇᴍʙᴇʀ ɪɴꜰᴏ.*
*╰┉┉┉┉◉◉◉┉┉┉┉┉┉┉┉┉━┈┈⍟*`
        }, { quoted: msg });
    }
}


module.exports = require('../../utils/adapter').legacy(whoisCommand, {"name":"whois","aliases":[],"category":"group","access":"public","sig":"basic"});
