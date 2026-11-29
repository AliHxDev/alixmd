const { downloadContentFromMessage } = require('@whiskeysockets/baileys');

async function ptvCommand(sock, from, msg, args) {
    try {
        const quoted = msg.message?.extendedTextMessage?.contextInfo?.quotedMessage;
        const videoMsg = quoted?.videoMessage || msg.message?.videoMessage;

        if (!videoMsg) {
            return await sock.sendMessage(from, {
                text:
                    `‎*╭┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*\n` +
                    `‎*┇•* ❌ ʀᴇᴘʟʏ ᴛᴏ ᴀ ᴠɪᴅᴇᴏ ᴡɪᴛʜ \`.ptv\`\n` +
                    `‎*┇•* (ᴄᴏɴᴠᴇʀᴛs ɪᴛ ᴛᴏ ᴀ ʀᴏᴜɴᴅ ᴘᴛᴠ ᴠɪᴅᴇᴏ ɴᴏᴛᴇ)\n` +
                    `‎*╰┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*`
            }, { quoted: msg });
        }

        const stream = await downloadContentFromMessage(videoMsg, 'video');
        const chunks = [];
        for await (const chunk of stream) chunks.push(chunk);
        const buffer = Buffer.concat(chunks);

        await sock.sendMessage(from, {
            video: buffer,
            ptv: true,
            mimetype: 'video/mp4'
        }, { quoted: msg });

    } catch (err) {
        await sock.sendMessage(from, {
            text:
                `‎*╭┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*\n` +
                `‎*┇•* ❌ ғᴀɪʟᴇᴅ ᴛᴏ ᴄᴏɴᴠᴇʀᴛ ᴛᴏ ᴘᴛᴠ: ${err.message}\n` +
                `‎*╰┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*`
        }, { quoted: msg }).catch(() => {});
    }
}


module.exports = require('../../utils/adapter').legacy(ptvCommand, {"name":"ptv","aliases":[],"category":"download","access":"public","sig":"args"});
