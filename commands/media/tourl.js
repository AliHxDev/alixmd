const { downloadContentFromMessage } = require('@whiskeysockets/baileys');
const axios = require('axios');
const FormData = require('form-data');

async function tourlCommand(sock, from, msg) {
    try {
        const messageContent = msg.message?.ephemeralMessage?.message || msg.message?.viewOnceMessage?.message || msg.message?.viewOnceMessageV2?.message || msg.message;
        const quoted = messageContent?.extendedTextMessage?.contextInfo?.quotedMessage;

        let mediaMsg = null;
        let mediaType = '';
        let ext = '';

        const source = quoted || messageContent;

        if (source?.imageMessage) {
            mediaMsg = source.imageMessage; mediaType = 'image'; ext = 'jpg';
        } else if (source?.videoMessage) {
            mediaMsg = source.videoMessage; mediaType = 'video'; ext = 'mp4';
        } else if (source?.audioMessage) {
            mediaMsg = source.audioMessage; mediaType = 'audio'; ext = 'mp3';
        } else if (source?.stickerMessage) {
            mediaMsg = source.stickerMessage; mediaType = 'sticker'; ext = 'webp';
        } else if (source?.documentMessage) {
            mediaMsg = source.documentMessage; mediaType = 'document'; ext = (source.documentMessage.fileName || 'file').split('.').pop();
        }

        if (!mediaMsg) {
            return await sock.sendMessage(from, {
                text:
                    `‎*╭┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*\n` +
                    `‎*┇•* ❌ ʀᴇᴘʟʏ ᴛᴏ ᴀɴ ɪᴍᴀɢᴇ/ᴠɪᴅᴇᴏ/ᴀᴜᴅɪᴏ/sᴛɪᴄᴋᴇʀ/ᴅᴏᴄᴜᴍᴇɴᴛ ᴡɪᴛʜ \`.tourl\`\n` +
                    `‎*╰┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*`
            }, { quoted: msg });
        }

        await sock.sendMessage(from, {
            text:
                `‎*╭┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*\n` +
                `‎*┇•* ⏳ ᴜᴘʟᴏᴀᴅɪɴɢ...\n` +
                `‎*╰┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*`
        }, { quoted: msg });

        const stream = await downloadContentFromMessage(mediaMsg, mediaType === 'document' ? 'document' : mediaType);
        const chunks = [];
        let total = 0;
        const MAX_SIZE = 100 * 1024 * 1024; // 100MB cap
        for await (const chunk of stream) {
            chunks.push(chunk);
            total += chunk.length;
            if (total > MAX_SIZE) {
                throw new Error('File too large (max 100MB).');
            }
        }
        const buffer = Buffer.concat(chunks);

        const form = new FormData();
        form.append('reqtype', 'fileupload');
        form.append('fileToUpload', buffer, { filename: `file_${Date.now()}.${ext}` });

        const response = await axios.post('https://catbox.moe/user/api.php', form, {
            headers: form.getHeaders(),
            maxBodyLength: Infinity,
            maxContentLength: Infinity,
            timeout: 120000
        });

        const url = response.data?.trim();
        if (!url || !url.startsWith('http')) {
            throw new Error(`Upload failed: ${url || 'no response from catbox.moe'}`);
        }

        await sock.sendMessage(from, {
            text:
                `‎*╭┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*\n` +
                `‎*┇•* ✅ ᴜᴘʟᴏᴀᴅᴇᴅ\n` +
                `‎*┇•* 🔗 ${url}\n` +
                `‎*╰┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*`
        }, { quoted: msg });

    } catch (err) {
        await sock.sendMessage(from, {
            text:
                `‎*╭┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*\n` +
                `‎*┇•* ❌ ᴜᴘʟᴏᴀᴅ ғᴀɪʟᴇᴅ: ${err.message}\n` +
                `‎*╰┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*`
        }, { quoted: msg }).catch(() => {});
    }
}


module.exports = require('../../utils/adapter').legacy(tourlCommand, {"name":"tourl","aliases":[],"category":"media","access":"public","sig":"basic"});
