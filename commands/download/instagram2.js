// commands/instagram2.js
const axios = require('axios');

async function instagram2Command(sock, from, msg, args) {
    try {
        if (!args || args.length === 0) {
            return await sock.sendMessage(from, {
                text:
`‎*╭┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*
‎*┇•* ❌ ᴜsᴀɢᴇ: .ɪɴsᴛᴀɢʀᴀᴍ2 <ɪɴsᴛᴀɢʀᴀᴍ ᴜʀʟ>
‎*┇•* ᴇxᴀᴍᴘʟᴇ: .ɪɴsᴛᴀɢʀᴀᴍ2 https://www.instagram.com/reel/xxxxx
‎*╰┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*`
            }, { quoted: msg });
        }

        const url = args[0].trim();
        if (!url.includes('instagram.com')) {
            return await sock.sendMessage(from, {
                text:
`‎*╭┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*
‎*┇•* ❌ ɪɴᴠᴀʟɪᴅ ɪɴsᴛᴀɢʀᴀᴍ ᴜʀʟ.
‎*╰┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*`
            }, { quoted: msg });
        }

        const loadEmojis = ['📥', '⏳', '📸'];
        for (const emoji of loadEmojis) {
            await sock.sendMessage(from, { react: { text: emoji, key: msg.key } }).catch(() => {});
        }

        const apiUrl = `https://jerrycoder.oggyapi.workers.dev/down/insta-v2?url=${encodeURIComponent(url)}`;
        const response = await axios.get(apiUrl, { timeout: 60000 });

        if (!response.data || response.data.status !== 'success') {
            throw new Error(response.data?.message || 'API request failed');
        }

        const result = response.data.result;
        if (!result || !result.success) {
            throw new Error(result?.message || 'Failed to fetch media');
        }

        const mediaType = result.type || 'video';
        const thumbnail = result.thumbnail || '';
        const videoUrl = result.video || result.download || '';

        if (!videoUrl) throw new Error('No media URL found');

        const caption =
`‎*╭┉┉┉┉◉◉◉┉┉┉┉┉┉┉┉━┈⍟*
‎*┋*  *_${require('../../config').botName} ɪɴsᴛᴀ ᴅʟ_*
‎*┋┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━•⟢*
‎*┇•* 📌 *ᴛʏᴘᴇ:* ${mediaType.toUpperCase()}
‎*┇•* ✅ *sᴛᴀᴛᴜs:* ᴅᴏᴡɴʟᴏᴀᴅ ʀᴇᴀᴅʏ
‎*┇•* 🤖 *ʙᴏᴛ:* ${require('../../config').botName}
‎*╰┉┉┉┉◉◉◉┉┉┉┉┉┉┉━┈┈⍟*`;

        if (thumbnail) {
            try {
                const thumbRes = await axios.get(thumbnail, { responseType: 'arraybuffer', timeout: 10000 });
                await sock.sendMessage(from, { image: Buffer.from(thumbRes.data), caption }, { quoted: msg });
            } catch (e) {
                await sock.sendMessage(from, { text: caption }, { quoted: msg });
            }
        } else {
            await sock.sendMessage(from, { text: caption }, { quoted: msg });
        }

        if (mediaType === 'video') {
            await sock.sendMessage(from, {
                video: { url: videoUrl },
                mimetype: 'video/mp4',
                caption:
`‎*╭┉┉┉┉◉◉◉┉┉┉┈◦ೋ•◦❥•◦*
‎*┋* *_ᴘᴏᴡᴇʀᴇᴅ ʙʏ ${require('../../config').botName}_* 
‎*╰┉┉┉┉◉◉◉┉┉┉┉┉┉┉━┈៚*`
            }, { quoted: msg });
        } else {
            await sock.sendMessage(from, {
                image: { url: videoUrl },
                caption:
`‎*╭┉┉┉┉◉◉◉┉┉┉┈◦ೋ•◦❥•◦*
‎*┋* *_ᴘᴏᴡᴇʀᴇᴅ ʙʏ ${require('../../config').botName}_* 
‎*╰┉┉┉┉◉◉◉┉┉┉┉┉┉┉━┈៚*`
            }, { quoted: msg });
        }

        await sock.sendMessage(from, { react: { text: '✅', key: msg.key } }).catch(() => {});

    } catch (err) {
        console.error('[instagram2] Error:', err);
        let errorMsg = err.message;
        if (err.code === 'ECONNABORTED') errorMsg = 'Request timed out.';
        else if (err.response?.status === 404) errorMsg = 'API not found.';

        await sock.sendMessage(from, {
            text:
`‎*╭┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*
‎*┇•* ❌ ᴇʀʀᴏʀ: ${errorMsg}
‎*┇•* 💡 ᴘʟᴇᴀsᴇ ᴄʜᴇᴄᴋ ᴛʜᴇ ᴜʀʟ.
‎*╰┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*`
        }, { quoted: msg }).catch(() => {});
        await sock.sendMessage(from, { react: { text: '❌', key: msg.key } }).catch(() => {});
    }
}

module.exports = require('../../utils/adapter').legacy(instagram2Command, {"name":"instagram2","aliases":[],"category":"download","access":"public","sig":"auto"});
