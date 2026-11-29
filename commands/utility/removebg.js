// commands/removebg.js
const axios = require('axios');
const { downloadContentFromMessage } = require('@whiskeysockets/baileys');
const settings = require('../../utils/adapterSettings');

// ── Remove.bg API key ── (edit settings.js -> removebgApiKey, not here)
const REMOVEBG_API_KEY = settings.removebgApiKey;

function toSmallCaps(text) {
    const map = {
        'a':'ᴀ','b':'ʙ','c':'ᴄ','d':'ᴅ','e':'ᴇ','f':'ғ','g':'ɢ','h':'ʜ','i':'ɪ',
        'j':'ᴊ','k':'ᴋ','l':'ʟ','m':'ᴍ','n':'ɴ','o':'ᴏ','p':'ᴘ','q':'ǫ','r':'ʀ',
        's':'s','t':'ᴛ','u':'ᴜ','v':'ᴠ','w':'ᴡ','x':'x','y':'ʏ','z':'ᴢ',
        'A':'ᴀ','B':'ʙ','C':'ᴄ','D':'ᴅ','E':'ᴇ','F':'ғ','G':'ɢ','H':'ʜ','I':'ɪ',
        'J':'ᴊ','K':'ᴋ','L':'ʟ','M':'ᴍ','N':'ɴ','O':'ᴏ','P':'ᴘ','Q':'ǫ','R':'ʀ',
        'S':'s','T':'ᴛ','U':'ᴜ','V':'ᴠ','W':'ᴡ','X':'x','Y':'ʏ','Z':'ᴢ',
        '0':'𝟬','1':'𝟭','2':'𝟮','3':'𝟯','4':'𝟰','5':'𝟱','6':'𝟲','7':'𝟳','8':'𝟴','9':'𝟵'
    };
    return String(text).split('').map(ch => map[ch] || ch).join('');
}

function box(title, lines) {
    const top = `╭ׂ┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̇─̣─̇─̣┈᛭`;
    const header = `┊   ─̇─̣⚞𝐑𝐀𝐇𝐌𝐀𝐍-𝐌𝐃⚟─̇─̣`;
    const divider = `┊┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̇─̣─̇─̣┈᛭`;
    const body = lines.map(l => `┊• ${l}`).join('\n');
    const bottom = `╰┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̇─̣─̇─̣┈᛭`;
    return [top, header, divider, body, bottom].join('\n');
}

async function removebgCommand(sock, from, msg, args) {
    try {
        // ── Accept EITHER a reply to an image OR an image sent directly
        //    with .removebg as the caption — matches how .nano / .oilpaint
        //    behave elsewhere in this project. ──
        const quotedMessage = msg.message?.extendedTextMessage?.contextInfo?.quotedMessage;
        const imageMsg = quotedMessage?.imageMessage || msg.message?.imageMessage;

        if (!imageMsg) {
            return await sock.sendMessage(from, {
                text: box('', [
                    `❌ ${toSmallCaps('Please reply to an image, or send an image with this as the caption.')}`,
                    `💡 ${toSmallCaps('Usage')}: .removebg (reply to an image)`,
                    `💡 ${toSmallCaps('Alias')}: .nobg`
                ])
            }, { quoted: msg });
        }

        await sock.sendMessage(from, { react: { text: '🎨', key: msg.key } }).catch(() => {});

        // ── Download image ──
        const stream = await downloadContentFromMessage(imageMsg, 'image');
        const chunks = [];
        for await (const chunk of stream) {
            chunks.push(chunk);
        }
        const buffer = Buffer.concat(chunks);

        const base64 = buffer.toString('base64');

        // ── Call remove.bg API ──
        const response = await axios.post(
            'https://api.remove.bg/v1.0/removebg',
            { image_file_b64: base64, size: 'auto' },
            {
                headers: {
                    'Content-Type': 'application/json',
                    'X-Api-Key': REMOVEBG_API_KEY
                },
                responseType: 'arraybuffer',
                timeout: 30000
            }
        );

        const resultBuffer = Buffer.from(response.data);

        // ── Send result ──
        await sock.sendMessage(from, {
            image: resultBuffer,
            caption: box('', [
                `${toSmallCaps('successfully removed')}`,
                `${toSmallCaps('Powered by ' + require('../../config').botName + '')}`
            ])
        }, { quoted: msg });

        await sock.sendMessage(from, { react: { text: '✅', key: msg.key } }).catch(() => {});

    } catch (err) {
        console.error('[removebg] Error:', err.message);
        let errorMsg = err.message;
        if (err.code === 'ECONNABORTED') errorMsg = 'Request timed out.';
        else if (err.response?.status === 402) errorMsg = 'API key invalid or quota exceeded.';
        else if (err.response?.status === 403) errorMsg = 'API key invalid.';

        await sock.sendMessage(from, {
            text: box('', [
                `❌ ${toSmallCaps('Error')}: ${errorMsg}`,
                `💡 ${toSmallCaps('Please try again with a valid image.')}`,
                `⚠️ ${toSmallCaps('Requires a valid remove.bg API key.')}`
            ])
        }, { quoted: msg }).catch(() => {});
        await sock.sendMessage(from, { react: { text: '❌', key: msg.key } }).catch(() => {});
    }
}


module.exports = require('../../utils/adapter').legacy(removebgCommand, {"name":"removebg","aliases":[],"category":"utility","access":"public","sig":"args"});
