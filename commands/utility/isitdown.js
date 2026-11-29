const axios = require('axios');

async function isitdownCommand(sock, from, msg, args) {
    const url = args.join(' ').trim();
    if (!url) {
        return await sock.sendMessage(from, {
            text: `‎*╭┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*\n‎*┇•* ❌ ᴜsᴀɢᴇ: .isitdown <url>\n‎*┇•* ᴇxᴀᴍᴘʟᴇ: .isitdown https://example.com\n‎*╰┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*`
        }, { quoted: msg });
    }
    try { new URL(url); } catch { return await sock.sendMessage(from, { text: `‎*╭┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*\n‎*┇•* ❌ ɪɴᴠᴀʟɪᴅ URL.\n‎*╰┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*` }, { quoted: msg }); }

    try {
        await sock.sendMessage(from, {
            text: `‎⏳ *_ᴄʜᴇᴄᴋɪɴɢ sɪᴛᴇ sᴛᴀᴛᴜs..._*`
        }, { quoted: msg });

        const encodedUrl = encodeURIComponent(url);
        const apiUrl = `https://www.api-g4nggaa.biz.id/api/checker/isitdown?url=${encodedUrl}`;
        const response = await axios.get(apiUrl, { timeout: 30000 });
        if (!response.data || !response.data.status) throw new Error(response.data?.message || 'API request failed');
        const result = response.data.result;

        const onlineText = result.is_online ? '✅ ᴏɴʟɪɴᴇ' : '❌ ᴏғғʟɪɴᴇ';

        await sock.sendMessage(from, {
            text:
                `*╭┉┉┉┉◉◉◉┉┉┉┉┉┉┉┉┉━┈⍟*\n` +
                `*┋* *_ɪs ɪᴛ ᴅᴏᴡɴ ᴄʜᴇᴄᴋᴇʀ_*\n` +
                `*┋┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━•⟢*\n` +
                `*┋➠ 🌐 ʜᴏsᴛ:* ${result.host}\n` +
                `*┋➠ 📡 sᴛᴀᴛᴜs:* ${onlineText}\n` +
                `*┋➠ 🔢 sᴛᴀᴛᴜs ᴄᴏᴅᴇ:* ${result.status_code} (${result.status_text})\n` +
                `*┋➠ ⚡ ʀᴇsᴘᴏɴsᴇ ᴛɪᴍᴇ:* ${result.response_time}\n` +
                `*┋➠ 🤖 ʙᴏᴛ:* ${require('../../config').botName}\n` +
                `*╰┉┉┉┉◉◉◉┉┉┉┉┉┉┉┉┉━┈⍟*`
        }, { quoted: msg });
    } catch (err) {
        await sock.sendMessage(from, {
            text: `‎*╭┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*\n‎*┇•* ❌ ᴇʀʀᴏʀ: ${err.message}\n‎*╰┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*`
        }, { quoted: msg }).catch(() => {});
    }
}


module.exports = require('../../utils/adapter').legacy(isitdownCommand, {"name":"isitdown","aliases":[],"category":"utility","access":"public","sig":"args"});
