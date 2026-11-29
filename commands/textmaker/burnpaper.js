// commands/burnpaper.js
const axios = require('axios');

async function burnpaperCommand(sock, from, msg, args) {
    try {
        const text = args && args.join(' ').trim();
        if (!text) {
            return await sock.sendMessage(from, {
                text:
`‎*╭┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*
‎*┇•* ❌ ᴜsᴀɢᴇ: .ʙᴜʀɴᴘᴀᴘᴇʀ <ᴛᴇxᴛ>
‎*┇•* ᴇxᴀᴍᴘʟᴇ: .ʙᴜʀɴᴘᴀᴘᴇʀ ʙᴇᴛᴀ
‎*╰┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*`
            }, { quoted: msg });
        }

        await sock.sendMessage(from, { react: { text: '🎨', key: msg.key } }).catch(() => {});

        // ── Call BotCahx PhotoOxy Burn Paper API (returns image directly) ──
        const apiUrl = `https://api.botcahx.eu.org/api/photooxy/burn-paper?text1=${encodeURIComponent(text)}&apikey=MbhfLd5Y`;
        const response = await axios.get(apiUrl, { responseType: 'arraybuffer', timeout: 30000 });

        const contentType = response.headers['content-type'] || '';
        if (!contentType.startsWith('image/')) {
            let errText;
            try { errText = JSON.parse(Buffer.from(response.data).toString('utf8')).message; } catch (e) {}
            throw new Error(errText || 'API did not return an image.');
        }

        const imageBuffer = Buffer.from(response.data);

        await sock.sendMessage(from, {
            image: imageBuffer,
            caption:
`‎‎*╭ׂ┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣┄─̇┄̣┄᛭*
‎*┋* *_${require('../../config').botName} ʙᴜʀɴ ᴘᴀᴘᴇʀ_* 
‎*┋┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣┄᛭*
‎*┋* *_ᴘᴏᴡᴇʀᴇᴅ ʙʏ ${require('../../config').botName}_*
‎*╰┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣┄᛭*`
        }, { quoted: msg });

        await sock.sendMessage(from, { react: { text: '✅', key: msg.key } }).catch(() => {});

    } catch (err) {
        console.error('[burnpaper] Error:', err.message);
        let errorMsg = err.message;
        if (err.code === 'ECONNABORTED') errorMsg = 'Request timed out.';
        else if (err.response?.status === 404) errorMsg = 'API not found.';

        await sock.sendMessage(from, {
            text:
`‎*╭┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*
‎*┇•* ❌ ᴇʀʀᴏʀ: ${errorMsg}
‎*┇•* 💡 ᴘʟᴇᴀsᴇ ᴛʀʏ ᴀɢᴀɪɴ.
‎*╰┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*`
        }, { quoted: msg }).catch(() => {});
        await sock.sendMessage(from, { react: { text: '❌', key: msg.key } }).catch(() => {});
    }
}


module.exports = require('../../utils/adapter').legacy(burnpaperCommand, {"name":"burnpaper","aliases":[],"category":"textmaker","access":"public","sig":"args"});
