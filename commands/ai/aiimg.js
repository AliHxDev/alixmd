// commands/aiimg.js
const axios = require('axios');

async function aiimgCommand(sock, from, msg, args) {
    let loadingMsg = null;
    try {
        // ── Check usage ──
        if (!args || args.length === 0) {
            return await sock.sendMessage(from, {
                text:
`‎*╭┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*
‎*┇•* ❌ ᴜsᴀɢᴇ: .ᴀɪɪᴍɢ <ᴘʀᴏᴍᴘᴛ>
‎*┇•* ᴇxᴀᴍᴘʟᴇ: .ᴀɪɪᴍɢ ᴀ ᴄᴀᴛ ᴘʟᴀʏɪɴɢ ᴡɪᴛʜ ᴀ ʙᴀʟʟ
‎*╰┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*`
            }, { quoted: msg });
        }

        const prompt = args.join(' ').trim();
        if (!prompt) {
            return await sock.sendMessage(from, {
                text:
`‎*╭┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*
‎*┇•* ❌ ᴘʟᴇᴀsᴇ ᴘʀᴏᴠɪᴅᴇ ᴀ ᴘʀᴏᴍᴘᴛ.
‎*╰┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*`
            }, { quoted: msg });
        }

        // ── Loading reactions (quick) ──
        const loadEmojis = ['🎨', '⏳', '🖼️'];
        for (const emoji of loadEmojis) {
            await sock.sendMessage(from, { react: { text: emoji, key: msg.key } }).catch(() => {});
        }

        // ── Send initial loading message with progress bar ──
        loadingMsg = await sock.sendMessage(from, {
            text:
`‎⏳ *sᴛᴀᴛᴜs: ɪɴɪᴛɪᴀʟɪᴢɪɴɢ... 🌀*
‎     *██░░░░░░░░░░░░░░░░ 10%*
     ‎         *ᴘʟᴇᴀsᴇ ᴡᴀɪᴛ...*`
        }, { quoted: msg });

        // ── Update to 50% after a short delay (simulate progress) ──
        setTimeout(async () => {
            try {
                await sock.sendMessage(from, {
                    text:
`‎⏳ *sᴛᴀᴛᴜs: ᴘʀᴏᴄᴇssɪɴɢ...* 🎨
‎      *██████░░░░░░░░░░░░ 50%*
‎               *ᴀʟᴍᴏsᴛ ᴛʜᴇʀᴇ...*`,
                    edit: loadingMsg.key
                }).catch(() => {});
            } catch (e) {}
        }, 1000);

        // ── Call JerryCoder API ──
        const apiUrl = `https://jerrycoder.oggyapi.workers.dev/ai/poll?prompt=${encodeURIComponent(prompt)}`;
        const response = await axios.get(apiUrl, { timeout: 60000 });

        if (!response.data || response.data.status !== 'success') {
            throw new Error(response.data?.message || 'API request failed');
        }

        const imageUrl = response.data.image;
        if (!imageUrl) throw new Error('No image URL found');

        // ── Download image ──
        const imageRes = await axios.get(imageUrl, { responseType: 'arraybuffer', timeout: 30000 });
        const imageBuffer = Buffer.from(imageRes.data);

        // ── Edit loading to success message ──
        await sock.sendMessage(from, {
            text:
`‎✅ *sᴛᴀᴛᴜs: ᴄᴏᴍᴘʟᴇᴛᴇᴅ!*
      *████████████████████ 100%*
             *ɪᴍᴀɢᴇ ɪs ʀᴇᴀᴅʏ!*`,
            edit: loadingMsg.key
        }).catch(() => {});

        // ── Send the generated image ──
        await sock.sendMessage(from, {
            image: imageBuffer,
            caption:
`‎‎‎*╭ׂ┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣┄─̇┄̣┄᛭*
‎*┋* *_${require('../../config').botName} ᴀɪ ɪᴍᴀɢᴇ_* 
‎*┋┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣┄᛭*
‎*┋* *_ᴘᴏᴡᴇʀᴇᴅ ʙʏ ${require('../../config').botName}_*
‎*╰┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣┄᛭*`
        }, { quoted: msg });

        // ── Success reaction ──
        await sock.sendMessage(from, { react: { text: '✅', key: msg.key } }).catch(() => {});

    } catch (err) {
        console.error('[aiimg] Error:', err);
        let errorMsg = err.message;
        if (err.code === 'ECONNABORTED') errorMsg = 'Request timed out.';
        else if (err.response?.status === 404) errorMsg = 'API not found.';

        // ── If error, edit the loading to error (if it exists) ──
        if (loadingMsg) {
            await sock.sendMessage(from, {
                text:
`‎*╭┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*
‎*┇•* ❌ ᴇʀʀᴏʀ: ${errorMsg}
‎*┇•* 💡 ᴘʟᴇᴀsᴇ ᴛʀʏ ᴀɢᴀɪɴ ᴡɪᴛʜ ᴀ ᴅɪғғᴇʀᴇɴᴛ ᴘʀᴏᴍᴘᴛ.
‎*╰┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*`,
                edit: loadingMsg.key
            }).catch(() => {});
        } else {
            await sock.sendMessage(from, {
                text:
`‎*╭┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*
‎*┇•* ❌ ᴇʀʀᴏʀ: ${errorMsg}
‎*┇•* 💡 ᴘʟᴇᴀsᴇ ᴛʀʏ ᴀɢᴀɪɴ.
‎*╰┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*`
            }, { quoted: msg }).catch(() => {});
        }
        await sock.sendMessage(from, { react: { text: '❌', key: msg.key } }).catch(() => {});
    }
}

module.exports = require('../../utils/adapter').legacy(aiimgCommand, {"name":"aiimg","aliases":[],"category":"ai","access":"public","sig":"args"});
