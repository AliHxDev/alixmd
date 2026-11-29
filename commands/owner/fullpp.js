const { downloadContentFromMessage } = require('@whiskeysockets/baileys');
const sharp = require('sharp');

async function fullppCommand(sock, from, msg, isAdmin) {
    if (!isAdmin) {
        return await sock.sendMessage(from, {
            text:
`*╭┉┉┉┉◉◉◉┉┉┉┉┉┉┉┉┉┉━┈⍟*
*┋*  *_${require('../../config').botName} ғᴜʟʟᴘᴘ_*
*┋┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━•⟢*
*┋⋄ ➠ ❌ ᴏɴʟʏ ᴏᴡɴᴇʀ ᴄᴀɴ ᴜsᴇ ᴛʜɪs ᴄᴏᴍᴍᴀɴᴅ.*
*╰┉┉┉┉◉◉◉┉┉┉┉┉┉┉┉┉━┈┈⍟*`
        }, { quoted: msg });
    }

    const quoted = msg.message.extendedTextMessage?.contextInfo?.quotedMessage;
    const type = quoted ? Object.keys(quoted)[0] : Object.keys(msg.message)[0];

    const isImage =
        type === 'imageMessage' ||
        (type === 'viewOnceMessageV2' &&
            quoted?.[type]?.message?.imageMessage) ||
        (type === 'viewOnceMessage' &&
            quoted?.[type]?.message?.imageMessage);

    if (!isImage) {
        return await sock.sendMessage(from, {
            text:
`*❌ ʀᴇᴘʟʏ ᴛᴏ ᴀɴ ɪᴍᴀɢᴇ.*
*🖼️ ᴜsᴀɢᴇ: .fullpp / .fulldp*`
        }, { quoted: msg });
    }

    try {
        await sock.sendMessage(from, { react: { text: '⏳', key: msg.key } }).catch(() => {});

        const imageMessage = quoted
            ? (quoted.imageMessage || quoted[type]?.message?.imageMessage)
            : msg.message.imageMessage;

        const stream = await downloadContentFromMessage(imageMessage, 'image');

        const chunks = [];
        for await (const chunk of stream) {
            chunks.push(chunk);
        }
        const buffer = Buffer.concat(chunks);

        // ── Pad to square (instead of cropping) so the whole image stays
        //    visible inside WhatsApp's circular/square DP frame. ──
        const image = sharp(buffer);
        const metadata = await image.metadata();
        const size = Math.max(metadata.width, metadata.height);

        const processedBuffer = await image
            .extend({
                top: Math.floor((size - metadata.height) / 2),
                bottom: Math.ceil((size - metadata.height) / 2),
                left: Math.floor((size - metadata.width) / 2),
                right: Math.ceil((size - metadata.width) / 2),
                background: { r: 0, g: 0, b: 0, alpha: 1 }
            })
            .resize(720, 720)
            .toBuffer();

        const botNumber = sock.user.id.split(':')[0] + '@s.whatsapp.net';
        await sock.updateProfilePicture(botNumber, processedBuffer);

        await sock.sendMessage(from, {
            text:
`*╭┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣┄᛭*‎‎
*┊ғᴜʟʟ ᴘʀᴏғɪʟᴇ ᴘɪᴄᴛᴜʀᴇ ᴜᴘᴅᴀᴛᴇᴅ.*
*┊ᴡʜᴏʟᴇ ɪᴍᴀɢᴇ ᴋᴇᴘᴛ ɴᴏ ᴄʀᴏᴘᴘɪɴɢ.*
‎*╰┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣┄᛭*`
        }, { quoted: msg });

        await sock.sendMessage(from, { react: { text: '✅', key: msg.key } }).catch(() => {});

    } catch (e) {
        console.error('[fullpp] Error:', e.message);
        await sock.sendMessage(from, {
            text:
`*╭┉┉┉┉◉◉◉┉┉┉┉┉┉┉┉┉┉━┈⍟*
*┋*  *_${require('../../config').botName} ғᴜʟʟᴘᴘ_*
*┋┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━•⟢*
*┋⋄ ➠ ❌ ғᴀɪʟᴇᴅ ᴛᴏ ᴜᴘᴅᴀᴛᴇ: ${e.message}*
*╰┉┉┉┉◉◉◉┉┉┉┉┉┉┉┉┉━┈┈⍟*`
        }, { quoted: msg }).catch(() => {});
        await sock.sendMessage(from, { react: { text: '❌', key: msg.key } }).catch(() => {});
    }
}


module.exports = require('../../utils/adapter').legacy(fullppCommand, {"name":"fullpp","aliases":[],"category":"owner","access":"owner","sig":"owner"});
