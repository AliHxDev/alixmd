const axios = require('axios');

async function tiktokstalkCommand(sock, from, msg, args) {
    const username = (args[0] || '').replace('@', '').trim();
    if (!username) {
        return await sock.sendMessage(from, {
            text:
                `‎*╭┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*\n` +
                `‎*┇•* ❌ ᴜsᴀɢᴇ: .ᴛɪᴋᴛᴏᴋsᴛᴀʟᴋ <ᴜsᴇʀɴᴀᴍᴇ>\n` +
                `‎*┇•* ᴇxᴀᴍᴘʟᴇ: .ᴛɪᴋᴛᴏᴋsᴛᴀʟᴋ ${require('../../config').botName}\n` +
                `‎*╰┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*`
        }, { quoted: msg });
    }

    try {
        await sock.sendMessage(from, { text: `‎🔍 *_ғᴇᴛᴄʜɪɴɢ ᴛɪᴋᴛᴏᴋ ᴘʀᴏғɪʟᴇ..._*` }, { quoted: msg });

        const apiUrl = `https://jerrycoder.oggyapi.workers.dev/stalk/tiktok?user=${encodeURIComponent(username)}`;
        const response = await axios.get(apiUrl, { timeout: 30000 });

        if (!response.data || response.data.status !== 'success') {
            throw new Error(response.data?.message || 'Profile not found.');
        }

        const r = response.data.result;
        if (!r) throw new Error('No data found');

        const caption =
            `‎*╭┉┉┉┉◉◉◉┉┉┉┉┉┉┉┉┉━┈⍟*\n` +
            `‎*┋* *_ᴛɪᴋᴛᴏᴋ sᴛᴀʟᴋ_*\n` +
            `‎*┋┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━•⟢*\n` +
            `‎*┋➠ 👤 ɴᴀᴍᴇ:* ${r.nickname || r.name || username}\n` +
            `‎*┋➠ 🆔 ᴜsᴇʀɴᴀᴍᴇ:* @${r.username || username}\n` +
            `‎*┋➠ 📝 ʙɪᴏ:* ${r.signature || r.bio || 'N/A'}\n` +
            `‎*┋➠ 👥 ғᴏʟʟᴏᴡᴇʀs:* ${(r.followerCount ?? r.followers ?? 'N/A').toLocaleString?.() || r.followerCount || r.followers || 'N/A'}\n` +
            `‎*┋➠ ➡️ ғᴏʟʟᴏᴡɪɴɢ:* ${r.followingCount ?? r.following ?? 'N/A'}\n` +
            `‎*┋➠ ❤️ ʟɪᴋᴇs:* ${r.heartCount ?? r.likes ?? 'N/A'}\n` +
            `‎*┋➠ 🎬 ᴠɪᴅᴇᴏs:* ${r.videoCount ?? r.videos ?? 'N/A'}\n` +
            `‎*┋➠ ✅ ᴠᴇʀɪғɪᴇᴅ:* ${r.verified ? 'Yes' : 'No'}\n` +
            `‎*╰┉┉┉┉◉◉◉┉┉┉┉┉┉┉┉┉━┈⍟*`;

        const avatar = r.avatar || r.avatarLarger || r.profilePic;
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


module.exports = require('../../utils/adapter').legacy(tiktokstalkCommand, {"name":"tiktokstalk","aliases":[],"category":"utility","access":"public","sig":"args"});
