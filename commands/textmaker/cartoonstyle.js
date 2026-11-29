// commands/cartoonstyle.js
const axios = require('axios');

async function cartoonstyleCommand(sock, from, msg, args) {
    try {
        const text = args.join(' ').trim();
        if (!text) {
            return await sock.sendMessage(from, {
                text:
`‎*╭┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*
‎*┇•* ❌ ᴜsᴀɢᴇ: .ᴄᴀʀᴛᴏᴏɴsᴛʏʟᴇ <ᴛᴇxᴛ>
‎*┇•* ᴇxᴀᴍᴘʟᴇ: .ᴄᴀʀᴛᴏᴏɴsᴛʏʟᴇ ${require('../../config').botName}‎*╰┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*`
            }, { quoted: msg });
        }

        await sock.sendMessage(from, { react: { text: '🎨', key: msg.key } }).catch(() => {});

        const apiUrl = `https://jerrycoder.oggyapi.workers.dev/ephoto/cartoonstyle?text=${encodeURIComponent(text)}`;
        const response = await axios.get(apiUrl, { timeout: 30000 });

        if (!response.data || response.data.status !== 'success' || !response.data.image) {
            throw new Error(response.data?.message || 'API request failed');
        }

        const imageUrl = response.data.image;

        await sock.sendMessage(from, {
            image: { url: imageUrl },
            caption:
`‎‎*╭ׂ┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣┄─̇┄̣┄᛭*
‎*┋* *_${require('../../config').botName} ᴄᴀʀᴛᴏᴏɴ sᴛʏʟᴇ_* 
‎*┋┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣┄᛭*
‎*┋* *_ᴘᴏᴡᴇʀᴇᴅ ʙʏ ${require('../../config').botName}_*
‎*╰┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣┄᛭*`
        }, { quoted: msg });

        await sock.sendMessage(from, { react: { text: '✅', key: msg.key } }).catch(() => {});

    } catch (err) {
        console.error('[cartoonstyle] Error:', err.message);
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


module.exports = require('../../utils/adapter').legacy(cartoonstyleCommand, {"name":"cartoonstyle","aliases":[],"category":"textmaker","access":"public","sig":"args"});
