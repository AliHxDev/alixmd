const axios = require('axios');

async function amongustextCommand(sock, from, msg, args) {
    const text = args.join(' ').trim();
    if (!text) {
        return await sock.sendMessage(from, {
            text:
                `‎*╭┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*\n` +
                `‎*┇•* ❌ ᴜsᴀɢᴇ: .ᴀᴍᴏɴɢᴜsᴛᴇxᴛ <ᴛᴇxᴛ>\n` +
                `‎*┇•* ᴇxᴀᴍᴘʟᴇ: .ᴀᴍᴏɴɢᴜsᴛᴇxᴛ ${require('../../config').botName}\n` +
                `‎*╰┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*`
        }, { quoted: msg });
    }

    try {
        await sock.sendMessage(from, { react: { text: '🎨', key: msg.key } }).catch(() => {});

        const apiUrl = `https://jerrycoder.oggyapi.workers.dev/ephoto/amongus?text=${encodeURIComponent(text)}`;
        const response = await axios.get(apiUrl, { timeout: 30000 });

        if (!response.data || response.data.status !== 'success' || !response.data.image) {
            throw new Error(response.data?.message || 'API request failed');
        }

        await sock.sendMessage(from, {
            image: { url: response.data.image },
            caption:
`‎‎*╭ׂ┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣┄─̇┄̣┄᛭*
‎*┋* *_${require('../../config').botName} ᴀᴍᴏɴɢ ᴜs ᴛᴇxᴛ_*
‎*┋┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣┄᛭*
‎*┋* *_ᴘᴏᴡᴇʀᴇᴅ ʙʏ ${require('../../config').botName}_*
‎*╰┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣┄᛭*`
        }, { quoted: msg });

        await sock.sendMessage(from, { react: { text: '✅', key: msg.key } }).catch(() => {});
    } catch (err) {
        await sock.sendMessage(from, {
            text: `‎*┇•* ❌ ᴇʀʀᴏʀ: ${err.message}`
        }, { quoted: msg }).catch(() => {});
    }
}


module.exports = require('../../utils/adapter').legacy(amongustextCommand, {"name":"amongustext","aliases":[],"category":"textmaker","access":"public","sig":"args"});
