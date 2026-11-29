const axios = require('axios');

async function youtubestalkCommand(sock, from, msg, args) {
    const query = args.join(' ').trim();
    if (!query) {
        return await sock.sendMessage(from, {
            text:
                `‎*╭┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*\n` +
                `‎*┇•* ❌ ᴜsᴀɢᴇ: .ʏᴏᴜᴛᴜʙᴇsᴛᴀʟᴋ <ᴄʜᴀɴɴᴇʟ ɴᴀᴍᴇ>\n` +
                `‎*┇•* ᴇxᴀᴍᴘʟᴇ: .ʏᴏᴜᴛᴜʙᴇsᴛᴀʟᴋ MrBeast\n` +
                `‎*╰┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*`
        }, { quoted: msg });
    }

    try {
        await sock.sendMessage(from, { text: `‎🔍 *_ғᴇᴛᴄʜɪɴɢ ʏᴏᴜᴛᴜʙᴇ ᴄʜᴀɴɴᴇʟ..._*` }, { quoted: msg });

        const apiUrl = `https://jerrycoder.oggyapi.workers.dev/stalk/youtube?user=${encodeURIComponent(query)}`;
        const response = await axios.get(apiUrl, { timeout: 30000 });

        if (!response.data || response.data.status !== 'success') {
            throw new Error(response.data?.message || 'Channel not found.');
        }

        const r = response.data.result;
        if (!r) throw new Error('No data found');

        const caption =
            `‎*╭┉┉┉┉◉◉◉┉┉┉┉┉┉┉┉┉━┈⍟*\n` +
            `‎*┋* *_ʏᴏᴜᴛᴜʙᴇ sᴛᴀʟᴋ_*\n` +
            `‎*┋┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━•⟢*\n` +
            `‎*┋➠ 📺 ᴄʜᴀɴɴᴇʟ:* ${r.name || r.title || query}\n` +
            `‎*┋➠ 📝 ᴅᴇsᴄʀɪᴘᴛɪᴏɴ:* ${(r.description || 'N/A').toString().substring(0, 150)}\n` +
            `‎*┋➠ 👥 sᴜʙsᴄʀɪʙᴇʀs:* ${r.subscriberCount || r.subscribers || 'N/A'}\n` +
            `‎*┋➠ 🎬 ᴠɪᴅᴇᴏs:* ${r.videoCount || r.videos || 'N/A'}\n` +
            `‎*┋➠ 👁️ ᴛᴏᴛᴀʟ ᴠɪᴇᴡs:* ${r.viewCount || r.views || 'N/A'}\n` +
            `‎*┋➠ ✅ ᴠᴇʀɪғɪᴇᴅ:* ${r.verified ? 'Yes' : 'No'}\n` +
            `‎*╰┉┉┉┉◉◉◉┉┉┉┉┉┉┉┉┉━┈⍟*`;

        const avatar = r.avatar || r.thumbnail || r.profilePic;
        if (avatar) {
            await sock.sendMessage(from, { image: { url: avatar }, caption }, { quoted: msg });
        } else {
            await sock.sendMessage(from, { text: caption }, { quoted: msg });
        }
    } catch (err) {
        await sock.sendMessage(from, {
            text: `‎*┇•* ❌ ᴇʀʀᴏʀ: ${err.message}`
        }, { quoted: msg }).catch(() => {});
    }
}


module.exports = require('../../utils/adapter').legacy(youtubestalkCommand, {"name":"youtubestalk","aliases":[],"category":"utility","access":"public","sig":"args"});
