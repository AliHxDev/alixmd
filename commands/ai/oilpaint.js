const axios = require('axios');
const FormData = require('form-data');
const { downloadContentFromMessage } = require('@whiskeysockets/baileys');
const { uploadImageBuffer } = require('../../utils/imageHelpers');

const BROWSER_HEADERS = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
    'Accept': '*/*'
};

// Pulls an image URL out of a variety of possible response shapes, since
// different APIs (and even the same API over time) return the result under
// different keys.
function extractUrl(data) {
    if (!data) return null;
    if (typeof data === 'string' && /^https?:\/\//i.test(data)) return data;
    if (typeof data.result === 'string' && /^https?:\/\//i.test(data.result)) return data.result;
    const candidates = [
        data.url, data.result?.url, data.result?.result_url, data.result?.image,
        data.result?.output, data.image, data.output
    ];
    return candidates.find(u => typeof u === 'string' && /^https?:\/\//i.test(u)) || null;
}

// ── Backup upload hosts, only used if the project's main uploader fails.
// These were confirmed BLOCKED from this bot's server (catbox: HTTP 412,
// telegra.ph: HTTP 400, 0x0.st: timeout) — likely a hosting-IP block on
// their end — so they're kept only as a last resort, not relied on. ──
async function tryCatbox(buffer) {
    const form = new FormData();
    form.append('reqtype', 'fileupload');
    form.append('fileToUpload', buffer, { filename: `oilpaint_${Date.now()}.jpg` });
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
    form.append('file', buffer, { filename: `oilpaint_${Date.now()}.jpg`, contentType: 'image/jpeg' });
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

// ── Resolve a public URL for the buffer: project's proven uploader first,
// backup hosts only if that fails. ──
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

async function oilpaintCommand(sock, from, msg) {
    try {
        await sock.sendMessage(from, { react: { text: '🎨', key: msg.key } }).catch(() => {});

        const quoted = msg.message?.extendedTextMessage?.contextInfo?.quotedMessage || msg.message;

        if (!quoted?.imageMessage) {
            return await sock.sendMessage(from, {
                text:
`‎*╭┉┉┉┉◉◉◉┉┉┉┉┉┉┉┉┉┉━┈⍟*
‎*┋*  *_${require('../../config').botName} ᴏɪʟᴘᴀɪɴᴛ_*
‎*┋┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━•⟢*
‎*┋⋄ ➠ ❌ ʀᴇᴘʟʏ ᴛᴏ ᴀɴ ɪᴍᴀɢᴇ.*
‎*┋⋄ ➠ 📸 ᴛʜᴇɴ ᴜsᴇ .oilpaint*
‎*╰┉┉┉┉◉◉◉┉┉┉┉┉┉┉┉┉━┈┈⍟*`
            }, { quoted: msg });
        }

        // ── Step 1: download the replied image ──
        const stream = await downloadContentFromMessage(quoted.imageMessage, 'image');
        const chunks = [];
        for await (const chunk of stream) chunks.push(chunk);
        const buffer = Buffer.concat(chunks);

        // ── Step 2: upload it somewhere public so the API (which takes a
        //    "url" param) can fetch it. Uses the same uploader as .nano /
        //    .nanopro (proven to work from this server); backup hosts only
        //    kick in if that one is ever down. ──
        const imageUrl = await resolveImageUrl(buffer);

        // ── Step 3: call the ikyyxd oil-paint edit API with that URL ──
        const apiUrl = `https://api.ikyyxd.my.id/edit/mewarnai?url=${encodeURIComponent(imageUrl)}`;
        const response = await axios.get(apiUrl, {
            timeout: 90000,
            headers: BROWSER_HEADERS
        });

        if (!response.data || response.data.status === false) {
            throw new Error(response.data?.message || 'Oil paint API request failed.');
        }

        const outputUrl = extractUrl(response.data);
        if (!outputUrl) throw new Error('No oil-painted image received from API.');

        await sock.sendMessage(from, {
            image: { url: outputUrl },
            caption:
`‎‎*╭ׂ┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣┄─̇┄̣┄᛭*
‎*┋*  *_${require('../../config').botName} ᴏɪʟᴘᴀɪɴᴛ_*
‎*┋ׂ┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣┄─̇┄̣┄᛭*
‎*┋* *_ᴘᴏᴡᴇʀᴇᴅ ʙʏ ${require('../../config').botName}_*
‎*╰ׂ┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣┄─̇┄̣┄᛭*`
        }, { quoted: msg });

        await sock.sendMessage(from, { react: { text: '✅', key: msg.key } }).catch(() => {});

    } catch (err) {
        console.error('[oilpaint] Error:', err.message);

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
‎*┋*  *_${require('../../config').botName} ᴏɪʟᴘᴀɪɴᴛ_*
‎*┋┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━•⟢*
‎*┋⋄ ➠ ❌ ᴇʀʀᴏʀ: ${errorMsg}*
‎*╰┉┉┉┉◉◉◉┉┉┉┉┉┉┉┉┉━┈┈⍟*`
        }, { quoted: msg }).catch(() => {});
        await sock.sendMessage(from, { react: { text: '❌', key: msg.key } }).catch(() => {});
    }
}


module.exports = require('../../utils/adapter').legacy(oilpaintCommand, {"name":"oilpaint","aliases":[],"category":"ai","access":"public","sig":"args"});
