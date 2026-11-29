const axios = require('axios');
const FormData = require('form-data');
const { downloadContentFromMessage } = require('@whiskeysockets/baileys');
const { uploadImageBuffer } = require('../../utils/imageHelpers');

const BROWSER_HEADERS = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
    'Accept': '*/*'
};

// ── Backup upload hosts, only used if the project's own server upload
// fails. Kept as last resort, not relied on. ──
async function tryCatbox(buffer) {
    const form = new FormData();
    form.append('reqtype', 'fileupload');
    form.append('fileToUpload', buffer, { filename: `a2r_${Date.now()}.jpg` });
    const res = await axios.post('https://catbox.moe/user/api.php', form, {
        headers: { ...form.getHeaders(), ...BROWSER_HEADERS },
        maxBodyLength: Infinity,
        maxContentLength: Infinity,
        timeout: 20000
    });
    const url = res.data?.trim();
    if (!url || !url.startsWith('http')) throw new Error('catbox.moe returned no URL.');
    return url;
}

async function tryTelegraph(buffer) {
    const form = new FormData();
    form.append('file', buffer, { filename: `a2r_${Date.now()}.jpg`, contentType: 'image/jpeg' });
    const res = await axios.post('https://telegra.ph/upload', form, {
        headers: { ...form.getHeaders(), ...BROWSER_HEADERS },
        maxBodyLength: Infinity,
        maxContentLength: Infinity,
        timeout: 20000
    });
    const src = res.data?.[0]?.src;
    if (!src) throw new Error('telegra.ph returned no URL.');
    return 'https://telegra.ph' + src;
}

// ── Resolve a public URL for the buffer: project's own server (same
// uploader as .hd / .remini / .oilpaint / .nano / .nanopro) first —
// backup hosts only kick in if that one is ever down. ──
async function resolveImageUrl(buffer) {
    const mainUrl = await uploadImageBuffer(buffer);
    if (mainUrl) return mainUrl;

    const backups = [
        { name: 'catbox.moe', fn: tryCatbox },
        { name: 'telegra.ph', fn: tryTelegraph }
    ];
    const errors = ['tmp.malvryx.dev: upload failed'];
    for (const backup of backups) {
        try {
            return await backup.fn(buffer);
        } catch (e) {
            errors.push(`${backup.name}: ${e.response?.status ? `HTTP ${e.response.status}` : e.message}`);
        }
    }
    throw new Error(`All upload services failed (${errors.join(' | ')}).`);
}

async function anime2realCommand(sock, from, msg) {
    try {
        await sock.sendMessage(from, { react: { text: '🎭', key: msg.key } }).catch(() => {});

        const quoted = msg.message?.extendedTextMessage?.contextInfo?.quotedMessage || msg.message;

        if (!quoted?.imageMessage) {
            return await sock.sendMessage(from, {
                text:
`‎*╭┉┉┉┉◉◉◉┉┉┉┉┉┉┉┉┉┉━┈⍟*
‎*┋*  *_${require('../../config').botName} ᴀɴɪᴍᴇ2ʀᴇᴀʟ_*
‎*┋┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━•⟢*
‎*┋⋄ ➠ ❌ ʀᴇᴘʟʏ ᴛᴏ ᴀɴ ᴀɴɪᴍᴇ ɪᴍᴀɢᴇ.*
‎*┋⋄ ➠ 📸 ᴛʜᴇɴ ᴜsᴇ .anime2real*
‎*╰┉┉┉┉◉◉◉┉┉┉┉┉┉┉┉┉━┈┈⍟*`
            }, { quoted: msg });
        }

        // ── Step 1: download the replied image ──
        const stream = await downloadContentFromMessage(quoted.imageMessage, 'image');
        const chunks = [];
        for await (const chunk of stream) chunks.push(chunk);
        const buffer = Buffer.concat(chunks);

        // ── Step 2: upload it somewhere public so the API (which takes
        //    a "url" param) can fetch it. Same uploader as .hd / .remini. ──
        const imageUrl = await resolveImageUrl(buffer);

        // ── Step 3: call the ikyyxd anime2real API with that URL ──
        const apiUrl = `https://api.ikyyxd.my.id/edit/anime2real?url=${encodeURIComponent(imageUrl)}`;
        const response = await axios.get(apiUrl, {
            timeout: 90000,
            headers: BROWSER_HEADERS
        });

        if (!response.data || response.data.status !== true || !response.data.result?.result_url) {
            throw new Error(response.data?.message || 'Anime2Real API request failed.');
        }

        const { result_url } = response.data.result;

        await sock.sendMessage(from, {
            image: { url: result_url },
            caption:
`‎‎‎*╭ׂ┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣┄─̇┄̣┄᛭*
‎*┋* *_${require('../../config').botName} ᴀɴɪᴍᴇ2ʀᴇᴀʟ_* 
‎*┋┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣┄᛭*
‎*┋* *_ᴘᴏᴡᴇʀᴇᴅ ʙʏ ${require('../../config').botName}_*
‎*╰┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣┄᛭*`
        }, { quoted: msg });

        await sock.sendMessage(from, { react: { text: '✅', key: msg.key } }).catch(() => {});

    } catch (err) {
        console.error('[anime2real] Error:', err.message);

        let errorMsg = err.message;
        if (err.response) {
            const detail = err.response.data?.message || err.response.data?.error;
            errorMsg = `Request failed with status code ${err.response.status}${detail ? ` — ${detail}` : ''}`;
        } else if (err.code === 'ECONNABORTED') {
            errorMsg = 'Request timed out.';
        }

        await sock.sendMessage(from, {
            text:
`‎*╭┉┉┉┉◉◉◉┉┉┉┉┉┉┉┉┉┉━┈⍟*
‎*┋*  *_${require('../../config').botName} ᴀɴɪᴍᴇ2ʀᴇᴀʟ_*
‎*┋┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━•⟢*
‎*┋⋄ ➠ ❌ ᴇʀʀᴏʀ: ${errorMsg}*
‎*╰┉┉┉┉◉◉◉┉┉┉┉┉┉┉┉┉━┈┈⍟*`
        }, { quoted: msg }).catch(() => {});
        await sock.sendMessage(from, { react: { text: '❌', key: msg.key } }).catch(() => {});
    }
}


module.exports = require('../../utils/adapter').legacy(anime2realCommand, {"name":"anime2real","aliases":[],"category":"ai","access":"public","sig":"basic"});
