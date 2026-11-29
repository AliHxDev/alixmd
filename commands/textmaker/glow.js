// commands/glow.js
const axios = require('axios');

async function glowCommand(sock, from, msg, args) {
    try {
        if (!args || args.length === 0) {
            return await sock.sendMessage(from, {
                text:
`‎*╭┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*
‎*┇•* ❌ ᴜsᴀɢᴇ: .ɢʟᴏᴡ <ᴛᴇxᴛ>
‎*┇•* ᴇxᴀᴍᴘʟᴇ: .ɢʟᴏᴡ ${require('../../config').botName}
‎*╰┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*`
            }, { quoted: msg });
        }

        const text = args.join(' ').trim();
        if (!text) {
            return await sock.sendMessage(from, {
                text:
`‎*╭┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*
‎*┇•* ❌ ᴘʟᴇᴀsᴇ ᴘʀᴏᴠɪᴅᴇ ᴛᴇxᴛ.
‎*╰┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*`
            }, { quoted: msg });
        }

        const loadEmojis = ['🎨', '⏳', '✨'];
        for (const emoji of loadEmojis) {
            await sock.sendMessage(from, { react: { text: emoji, key: msg.key } }).catch(() => {});
        }

        await sock.sendMessage(from, {
            text:
`‎*╭┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*
‎*┇•* 🎨 ɢᴇɴᴇʀᴀᴛɪɴɢ ɢʟᴏᴡ ᴇғғᴇᴄᴛ...
‎*┇•* 📝 ᴛᴇxᴛ: ${text}
‎*╰┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*`
        }, { quoted: msg }).catch(() => {});

        const apiUrl = `https://jerrycoder.oggyapi.workers.dev/ephoto/advancedglow?text=${encodeURIComponent(text)}`;
        const response = await axios.get(apiUrl, { timeout: 60000 });

        if (!response.data || response.data.status !== 'success') {
            throw new Error(response.data?.message || 'API request failed');
        }

        const imageUrl = response.data.image;
        if (!imageUrl) throw new Error('No image URL found');

        const imageRes = await axios.get(imageUrl, { responseType: 'arraybuffer', timeout: 30000 });
        const imageBuffer = Buffer.from(imageRes.data);

        await sock.sendMessage(from, {
            image: imageBuffer,
            caption:
`‎*╭┉┉┉┉◉◉◉┉┉┉┉┉┉┉┉┉━┈⍟*
‎*┋* *_ɢʟᴏᴡ ᴛᴇxᴛ ɢᴇɴᴇʀᴀᴛᴏʀ_*
‎*┋┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━•⟢*
‎*┇•* 📝 *ᴛᴇxᴛ:* ${text}
‎*╰┉┉┉┉◉◉◉┉┉┉┉┉┉┉┉━┈┈⍟*
*╭┉┉┉┉◉◉◉┉┉┉┉┈◦ೋ•◦❥•◦*
‎*┋* *_ᴘᴏᴡᴇʀᴇᴅ ʙʏ ${require('../../config').botName}_* 
‎*╰┉┉┉┉◉◉◉┉┉┉┉┉┉┉━┈៚*`
        }, { quoted: msg });

        await sock.sendMessage(from, { react: { text: '✅', key: msg.key } }).catch(() => {});

    } catch (err) {
        console.error('[glow] Error:', err);
        let errorMsg = err.message;
        if (err.code === 'ECONNABORTED') errorMsg = 'Request timed out.';
        else if (err.response?.status === 404) errorMsg = 'API not found.';

        await sock.sendMessage(from, {
            text:
`‎*╭┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*
‎*┇•* ❌ ᴇʀʀᴏʀ: ${errorMsg}
‎*┇•* 💡 ᴛʀʏ ᴀɢᴀɪɴ.
‎*╰┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*`
        }, { quoted: msg }).catch(() => {});
        await sock.sendMessage(from, { react: { text: '❌', key: msg.key } }).catch(() => {});
    }
}

module.exports = require('../../utils/adapter').legacy(glowCommand, {"name":"glow","aliases":[],"category":"textmaker","access":"public","sig":"args"});
