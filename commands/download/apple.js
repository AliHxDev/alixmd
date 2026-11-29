const axios = require('axios');

async function appleCommand(sock, from, msg, args, prefix) {
    const query = args.join(' ').trim();
    if (!query) {
        return await sock.sendMessage(from, {
            text:
                `‎*╭┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*\n` +
                `‎*┇•* ❌ ᴜsᴀɢᴇ: ${prefix || '.'}ᴀᴘᴘʟᴇ <ᴀᴘᴘ ɴᴀᴍᴇ>\n` +
                `‎*┇•* ᴇxᴀᴍᴘʟᴇ: ${prefix || '.'}ᴀᴘᴘʟᴇ Instagram\n` +
                `‎*╰┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*`
        }, { quoted: msg });
    }

    try {
        const { data } = await axios.get('https://itunes.apple.com/search', {
            params: { term: query, entity: 'software', limit: 1 },
            timeout: 20000
        });

        const app = data?.results?.[0];
        if (!app) throw new Error('App not found on the App Store.');

        const caption =
            `‎*╭┉┉┉┉◉◉◉┉┉┉┉┉┉┉┉┉━┈⍟*\n` +
            `‎*┋* *_ᴀᴘᴘ sᴛᴏʀᴇ ʀᴇsᴜʟᴛ_*\n` +
            `‎*┋┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━•⟢*\n` +
            `‎*┋➠ 📦 ɴᴀᴍᴇ:* ${app.trackName}\n` +
            `‎*┋➠ 👨‍💻 ᴅᴇᴠᴇʟᴏᴘᴇʀ:* ${app.artistName || 'N/A'}\n` +
            `‎*┋➠ ⭐ ʀᴀᴛɪɴɢ:* ${app.averageUserRating ? app.averageUserRating.toFixed(1) : 'N/A'} (${app.userRatingCount || 0} ʀᴀᴛɪɴɢs)\n` +
            `‎*┋➠ 💰 ᴘʀɪᴄᴇ:* ${app.formattedPrice || 'Free'}\n` +
            `‎*┋➠ 🏷️ ᴄᴀᴛᴇɢᴏʀʏ:* ${app.primaryGenreName || 'N/A'}\n` +
            `‎*┋➠ 🔗 ʟɪɴᴋ:* ${app.trackViewUrl}\n` +
            `‎*╰┉┉┉┉◉◉◉┉┉┉┉┉┉┉┉┉━┈⍟*`;

        if (app.artworkUrl512 || app.artworkUrl100) {
            await sock.sendMessage(from, { image: { url: app.artworkUrl512 || app.artworkUrl100 }, caption }, { quoted: msg });
        } else {
            await sock.sendMessage(from, { text: caption }, { quoted: msg });
        }
    } catch (err) {
        await sock.sendMessage(from, {
            text: `‎*┇•* ❌ ᴇʀʀᴏʀ: ${err.message}`
        }, { quoted: msg }).catch(() => {});
    }
}


module.exports = require('../../utils/adapter').legacy(appleCommand, {"name":"apple","aliases":[],"category":"download","access":"public","sig":"auto"});
