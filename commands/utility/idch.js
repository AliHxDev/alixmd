// commands/idch.js
const axios = require('axios');

async function idchCommand(sock, from, msg, args) {
    try {
        // ── Check if URL is provided ──
        if (!args || args.length === 0) {
            return await sock.sendMessage(from, {
                text:
`‎*╭┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*
‎*┇•* ❌ ᴜsᴀɢᴇ: .ɪᴅᴄʜ <ᴄʜᴀɴɴᴇʟ ʟɪɴᴋ>
‎*┇•* ᴇxᴀᴍᴘʟᴇ: .ɪᴅᴄʜ https://whatsapp.com/channel/xxxxx
‎*╰┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*`
            }, { quoted: msg });
        }

        // ── Extract channel invite code from URL ──
        let text = args.join(' ').trim();
        let code = '';
        if (text.includes('https://whatsapp.com/channel/')) {
            code = text.split('https://whatsapp.com/channel/')[1] || '';
            code = code.split(/[\s/\n]/)[0].trim();
        } else {
            code = text;
        }

        if (!code) {
            return await sock.sendMessage(from, {
                text:
`‎*╭┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*
‎*┇•* ❌ ɪɴᴠᴀʟɪᴅ ᴄʜᴀɴɴᴇʟ ʟɪɴᴋ ᴏʀ ᴄᴏᴅᴇ.
‎*┇•* 💡 ᴜsᴇ ᴀ ᴠᴀʟɪᴅ ʟɪɴᴋ ʟɪᴋᴇ: https://whatsapp.com/channel/xxxxx
‎*╰┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*`
            }, { quoted: msg });
        }

        // ── React with search emoji ──
        await sock.sendMessage(from, { react: { text: '🔍', key: msg.key } }).catch(() => {});

        // ── Fetch channel metadata ──
        const res = await sock.newsletterMetadata('invite', code);
        if (!res) {
            throw new Error('Channel not found');
        }

        const name = res.name || 'N/A';
        const id = res.id || 'N/A';
        const subscribers = res.subscribers ?? 'N/A';
        const verified = res.verification === 'VERIFIED' ? '✅ Yᴇs' : '❌ Nᴏ';
        const description = res.description || '';
        const picture = res.picture || '';

        // ── Build info text ──
        let infoText =
`‎*╭┉┉┉┉◉◉◉┉┉┉┉┉┉┉┉┉┉━┈⍟*
‎*┋* *_ᴄʜᴀɴɴᴇʟ ɪɴғᴏʀᴍᴀᴛɪᴏɴ_* 📢
‎*┋┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━•⟢*
‎*┇•* 🗒️ *ɴᴀᴍᴇ:* ${name}
‎*┇•* 🆔 *ɪᴅ:* ${id}
‎*┇•* 👥 *sᴜʙsᴄʀɪʙᴇʀs:* ${subscribers}
‎*┇•* ✅ *ᴠᴇʀɪғɪᴇᴅ:* ${verified}
‎*┇•* 🔗 *ɪɴᴠɪᴛᴇ:* https://whatsapp.com/channel/${code}`;

        if (description) {
            infoText += `\n‎*┇•* 📝 *ᴅᴇsᴄʀɪᴘᴛɪᴏɴ:* ${description}`;
        }

        infoText +=
`\n‎*┇•* 
‎*┇•*  ᴘᴏᴡᴇʀᴇᴅ ʙʏ ${require('../../config').botName}
‎*╰┉┉┉┉◉◉◉┉┉┉┉┉┉┉┉┉━┈┈⍟*`;

        // ── Send picture if available ──
        if (picture) {
            try {
                const thumbRes = await axios.get(picture, { responseType: 'arraybuffer', timeout: 10000 });
                await sock.sendMessage(from, {
                    image: Buffer.from(thumbRes.data),
                    caption: infoText
                }, { quoted: msg });
            } catch (e) {
                await sock.sendMessage(from, { text: infoText }, { quoted: msg });
            }
        } else {
            await sock.sendMessage(from, { text: infoText }, { quoted: msg });
        }

        // ── Success reaction ──
        await sock.sendMessage(from, { react: { text: '✅', key: msg.key } }).catch(() => {});

    } catch (err) {
        console.error('[idch] Error:', err);
        await sock.sendMessage(from, {
            text:
`‎*╭┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*
‎*┇•* ❌ ғᴀɪʟᴇᴅ ᴛᴏ ғᴇᴛᴄʜ ᴄʜᴀɴɴᴇʟ: ${err.message}
‎*┇•* 💡 ᴘʟᴇᴀsᴇ ᴄʜᴇᴄᴋ ᴛʜᴇ ʟɪɴᴋ ᴀɴᴅ ᴛʀʏ ᴀɢᴀɪɴ.
‎*╰┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*`
        }, { quoted: msg }).catch(() => {});
        await sock.sendMessage(from, { react: { text: '❌', key: msg.key } }).catch(() => {});
    }
}


module.exports = require('../../utils/adapter').legacy(idchCommand, {"name":"idch","aliases":[],"category":"utility","access":"public","sig":"args"});
