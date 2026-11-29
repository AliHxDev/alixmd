async function acceptCommand(sock, from, msg, isAdmin) {
    if (!from.endsWith('@g.us')) {
        return await sock.sendMessage(from, {
            text: `*╭┉┉┉┉◉◉◉┉┉┉┉┉┉┉┉┉┉━┈⍟*
*┋*  *_${require('../../config').botName} ᴀᴄᴄᴇᴘᴛ_*
*┋┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━•⟢*
*┋⋄ ➠ ❌ ᴛʜɪs ᴄᴏᴍᴍᴀɴᴅ ɪs ғᴏʀ ɢʀᴏᴜᴘs ᴏɴʟʏ.*
*╰┉┉┉┉◉◉◉┉┉┉┉┉┉┉┉┉━┈⍟*`
        }, { quoted: msg });
    }

    if (!isAdmin) {
        return await sock.sendMessage(from, {
            text: `*╭┉┉┉┉◉◉◉┉┉┉┉┉┉┉┉┉┉━┈⍟*
*┋*  *_${require('../../config').botName} ᴀᴄᴄᴇᴘᴛ_*
*┋┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━•⟢*
*┋⋄ ➠ ❌ ᴏɴʟʏ ɢʀᴏᴜᴘ ᴀᴅᴍɪɴs ᴄᴀɴ ᴜsᴇ ᴛʜɪs.*
*╰┉┉┉┉◉◉◉┉┉┉┉┉┉┉┉┉━┈⍟*`
        }, { quoted: msg });
    }

    try {
        await sock.sendMessage(from, {
            react: { text: '⏳', key: msg.key }
        });

        const requests = await sock.groupRequestParticipantsList(from);

        if (!requests || requests.length === 0) {
            return await sock.sendMessage(from, {
                text: `*╭┉┉┉┉┈┈┈┈┈┈┈┈┈┈┈┉┉┉┉᛫᛭*
*┇ɴᴏ ᴘᴇɴᴅɪɴɢ ᴊᴏɪɴ ʀᴇǫᴜᴇsᴛs ғᴏᴜɴᴅ.*
*╰┉┉┉┉┈┈┈┈┈┈┈┈┈┈┈┉┉┉┉᛫᛭*`
            }, { quoted: msg });
        }

        await sock.sendMessage(from, {
            text: `‎*╭┉┉┉┉┈┈┈┈┈┈┈┈┈┈┈┉┉┉┉᛫᛭*
‎*┇• ⏳ sᴄᴀɴɴɪɴɢ ᴘᴇɴᴅɪɴɢ ʀᴇǫᴜᴇsᴛs...*
*┇• 📥 ғᴏᴜɴᴅ :* ${requests.length}
*┇• 🚀 sᴛᴀʀᴛɪɴɢ ᴀᴜᴛᴏ ᴀᴄᴄᴇᴘᴛ...*
‎*╰┉┉┉┉┈┈┈┈┈┈┈┈┈┈┈┉┉┉┉᛫᛭*`
        }, { quoted: msg });

        let accepted = 0;

        for (const user of requests) {
            try {
                await sock.groupRequestParticipantsUpdate(
                    from,
                    [user.jid],
                    'approve'
                );

                accepted++;
                await new Promise(resolve => setTimeout(resolve, 1500));
            } catch {}
        }

        await sock.sendMessage(from, {
            react: { text: '✅', key: msg.key }
        });

        await sock.sendMessage(from, {
            text: `*╭┉┉┉┉┈┈┈┈┈┈┈┈┈┈┈┉┉┉┉᛫᛭*
*┇• ✅ ᴀʟʟ ᴘᴇɴᴅɪɴɢ ʀᴇǫᴜᴇsᴛs ᴀᴄᴄᴇᴘᴛᴇᴅ.*
*┇• 👥 ᴀᴄᴄᴇᴘᴛᴇᴅ :* ${accepted}
*┇• 🏅 sᴜᴄᴄᴇssғᴜʟʟʏ ᴄᴏᴍᴘʟᴇᴛᴇᴅ.*
*╰┉┉┉┉┈┈┈┈┈┈┈┈┈┈┈┉┉┉┉᛫᛭*`
        }, { quoted: msg });

    } catch (e) {
        await sock.sendMessage(from, {
            react: { text: '❌', key: msg.key }
        });

        await sock.sendMessage(from, {
            text: `*╭┉┉┉┉◉◉◉┉┉┉┉┉┉┉┉┉┉━┈⍟*
*┋*  *_${require('../../config').botName} ᴀᴄᴄᴇᴘᴛ_*
*┋┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━•⟢*
*┋⋄ ➠ ❌ ғᴀɪʟᴇᴅ ᴛᴏ ᴀᴄᴄᴇᴘᴛ ʀᴇǫᴜᴇsᴛs.*
*┋⋄ ➠ ⚠️ ${e.message}*
*╰┉┉┉┉◉◉◉┉┉┉┉┉┉┉┉┉━┈⍟*`
        }, { quoted: msg });
    }
}


module.exports = require('../../utils/adapter').legacy(acceptCommand, {"name":"accept","aliases":[],"category":"group","access":"groupAdmin","sig":"admin"});
