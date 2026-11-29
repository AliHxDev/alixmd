const axios = require('axios');

async function pixelglitchCommand(sock, from, msg, args) {
    const text = args.join(' ').trim();

    if (!text) {
        return await sock.sendMessage(from, {
            text:
                `‎*╭┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*\n` +
                `‎*┇•* ❌ ᴜsᴀɢᴇ: .pixelglitch <text>\n` +
                `‎*┇•* ᴇxᴀᴍᴘʟᴇ: .pixelglitch ${require('../../config').botName}\n` +
                `‎*╰┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*`
        }, { quoted: msg });
    }

    try {
        await sock.sendMessage(from, {
            text: `‎*╭┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*\n‎*┇•* ⏳ ᴄʀᴇᴀᴛɪɴɢ ᴘɪxᴇʟ ɢʟɪᴛᴄʜ ᴛᴇxᴛ...\n‎*╰┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*`
        }, { quoted: msg }).catch((e) => console.error('[pixelglitch] Loading message failed (continuing anyway):', e.message));

        const apiUrl = `https://jerrycoder.oggyapi.workers.dev/ephoto/pixelglitch?text=${encodeURIComponent(text)}`;
        const { data } = await axios.get(apiUrl, { timeout: 30000 });

        if (!data || data.status !== 'success' || !data.image) {
            throw new Error(data?.message || 'Could not generate the image.');
        }

        await sock.sendMessage(from, {
            image: { url: data.image },
            caption:
                `*╭┉┉┉┉◉◉◉┉┉┉┉┉┉┉┉┉━┈⍟*\n` +
                `*┋* *_ᴘɪxᴇʟ ɢʟɪᴛᴄʜ ᴛᴇxᴛ ᴇғғᴇᴄᴛ_*\n` +
                `*┋┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━•⟢*\n` +
                `*┋➠ 📝 ᴛᴇxᴛ:* ${text}\n` +
                `*┋➠ ✅ sᴛᴀᴛᴜs:* sᴜᴄᴄᴇss\n` +
                `*┋➠ 🤖 ʙᴏᴛ:* ${require('../../config').botName}\n` +
                `*╰┉┉┉┉◉◉◉┉┉┉┉┉┉┉┉┉━┈⍟*`
        }, { quoted: msg });
    } catch (err) {
        await sock.sendMessage(from, {
            text: `‎*╭┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*\n‎*┇•* ❌ ᴇʀʀᴏʀ: ${err.message}\n‎*╰┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*`
        }, { quoted: msg }).catch(() => {});
    }
}


module.exports = require('../../utils/adapter').legacy(pixelglitchCommand, {"name":"pixelglitch","aliases":[],"category":"textmaker","access":"public","sig":"args"});
