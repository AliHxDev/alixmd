// commands/summer3d.js
const axios = require('axios');

async function summer3dCommand(sock, from, msg, args) {
    try {
        const text = args && args.join(' ').trim();
        if (!text) {
            return await sock.sendMessage(from, {
                text:
`‎*╭┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*
‎*┇•* ❌ ᴜsᴀɢᴇ: .sᴜᴍᴍᴇʀ3ᴅ <ᴛᴇxᴛ>
‎*┇•* ᴇxᴀᴍᴘʟᴇ: .sᴜᴍᴍᴇʀ3ᴅ ${require('../../config').botName}‎*╰┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*`
            }, { quoted: msg });
        }

        await sock.sendMessage(from, { react: { text: '🎨', key: msg.key } }).catch(() => {});

        // ── Call BotCahx PhotoOxy 3D Summer API (returns image directly) ──
        const apiUrl = `https://api.botcahx.eu.org/api/photooxy/3d-summer?text1=${encodeURIComponent(text)}&apikey=MbhfLd5Y`;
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
‎*┋* *_${require('../../config').botName} 3ᴅ sᴜᴍᴍᴇʀ_* 
‎*┋┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣┄᛭*
‎*┋* *_ᴘᴏᴡᴇʀᴇᴅ ʙʏ ${require('../../config').botName}_*
‎*╰┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣┄᛭*`
        }, { quoted: msg });

        await sock.sendMessage(from, { react: { text: '✅', key: msg.key } }).catch(() => {});

    } catch (err) {
        console.error('[summer3d] Error:', err.message);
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


module.exports = require('../../utils/adapter').legacy(summer3dCommand, {"name":"summer3d","aliases":[],"category":"textmaker","access":"public","sig":"args"});
