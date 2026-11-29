async function wachannelCommand(sock, from, msg, args) {
    const input = args.join(' ').trim();
    if (!input) {
        return await sock.sendMessage(from, {
            text:
                `‎*╭┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*\n` +
                `‎*┇•* ❌ ᴜsᴀɢᴇ: .ᴡᴀᴄʜᴀɴɴᴇʟ <ᴄʜᴀɴɴᴇʟ ʟɪɴᴋ>\n` +
                `‎*┇•* ᴇxᴀᴍᴘʟᴇ: .ᴡᴀᴄʜᴀɴɴᴇʟ https://whatsapp.com/channel/xxxx\n` +
                `‎*╰┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*`
        }, { quoted: msg });
    }

    try {
        const match = input.match(/channel\/([A-Za-z0-9]+)/);
        const inviteCode = match ? match[1] : input;

        const metadata = await sock.newsletterMetadata('invite', inviteCode);
        if (!metadata) throw new Error('Channel not found.');

        const caption =
            `‎*╭┉┉┉┉◉◉◉┉┉┉┉┉┉┉┉┉━┈⍟*\n` +
            `‎*┋* *_ᴡʜᴀᴛsᴀᴘᴘ ᴄʜᴀɴɴᴇʟ ɪɴғᴏ_*\n` +
            `‎*┋┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━•⟢*\n` +
            `‎*┋➠ 📛 ɴᴀᴍᴇ:* ${metadata.name || 'N/A'}\n` +
            `‎*┋➠ 📝 ᴅᴇsᴄʀɪᴘᴛɪᴏɴ:* ${metadata.description || 'N/A'}\n` +
            `‎*┋➠ 👥 ғᴏʟʟᴏᴡᴇʀs:* ${metadata.subscribers ?? 'N/A'}\n` +
            `‎*┋➠ 🆔 ɪᴅ:* ${metadata.id || 'N/A'}\n` +
            `‎*┋➠ ✅ ᴠᴇʀɪғɪᴇᴅ:* ${metadata.verified ? 'Yes' : 'No'}\n` +
            `‎*╰┉┉┉┉◉◉◉┉┉┉┉┉┉┉┉┉━┈⍟*`;

        if (metadata.preview || metadata.picture) {
            await sock.sendMessage(from, { image: { url: metadata.preview || metadata.picture }, caption }, { quoted: msg });
        } else {
            await sock.sendMessage(from, { text: caption }, { quoted: msg });
        }
    } catch (err) {
        await sock.sendMessage(from, {
            text: `‎*┇•* ❌ ᴇʀʀᴏʀ: ${err.message || 'Could not fetch channel info.'}`
        }, { quoted: msg }).catch(() => {});
    }
}


module.exports = require('../../utils/adapter').legacy(wachannelCommand, {"name":"wachannel","aliases":[],"category":"utility","access":"public","sig":"args"});
