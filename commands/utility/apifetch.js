// commands/apifetch.js
const fs = require('fs-extra');
const path = require('path');

async function apifetchCommand(sock, from, msg, args) {
    try {
        const q = args.join(' ').trim();

        if (!q) {
            return await sock.sendMessage(from, {
                text:
`‎*╭┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*
‎*┇•* ❌ ᴜsᴀɢᴇ: .ᴀᴘɪғᴇᴛᴄʜ <ᴜʀʟ>
‎*┇•* (ᴀʟɪᴀs: .ᴀᴘɪ)
‎*┇•* ᴇxᴀᴍᴘʟᴇ: .ᴀᴘɪғᴇᴛᴄʜ https://api.example.com/data
‎*╰┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*`
            }, { quoted: msg });
        }

        if (!/^https?:\/\//i.test(q)) {
            return await sock.sendMessage(from, {
                text: `‎*┇•* ❌ ᴜʀʟ ᴍᴜsᴛ sᴛᴀʀᴛ ᴡɪᴛʜ http:// ᴏʀ https://.`
            }, { quoted: msg });
        }

        await sock.sendMessage(from, { react: { text: '🌐', key: msg.key } }).catch(() => {});

        // ── Use Node's native fetch (built into Node 18+) instead of axios. ──
        // The axios + follow-redirects stack has a long-standing bug that
        // throws "Cannot read properties of undefined (reading 'toString')"
        // on certain redirect chains / missing headers / binary responses.
        // Native fetch does its own redirect + header handling and is not
        // affected by that bug, so we bypass it completely.
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 30000);

        let fetchResponse;
        try {
            fetchResponse = await fetch(q, {
                method: 'GET',
                redirect: 'follow',
                signal: controller.signal,
                headers: {
                    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
                    'Accept': '*/*'
                }
            });
        } finally {
            clearTimeout(timeoutId);
        }

        if (!fetchResponse.ok) {
            throw new Error(`API returned HTTP ${fetchResponse.status} ${fetchResponse.statusText || ''}`.trim());
        }

        const contentType = (fetchResponse.headers.get('content-type') || '').toLowerCase();
        const arrayBuf = await fetchResponse.arrayBuffer();
        const rawBuffer = Buffer.from(arrayBuf);

        // ── Case 1: Response is an image ──
        if (contentType.startsWith('image/')) {
            const isWebp = contentType.includes('webp');
            await sock.sendMessage(from, isWebp
                ? { sticker: rawBuffer }
                : { image: rawBuffer, caption: `‎*┇•* 🔍 ғᴇᴛᴄʜᴇᴅ ɪᴍᴀɢᴇ (${contentType})` }
            , { quoted: msg });

        // ── Case 2: Response is a video ──
        } else if (contentType.startsWith('video/')) {
            await sock.sendMessage(from, {
                video: rawBuffer,
                mimetype: contentType,
                caption: `‎*┇•* 🔍 ғᴇᴛᴄʜᴇᴅ ᴠɪᴅᴇᴏ (${contentType})`
            }, { quoted: msg });

        // ── Case 3: Response is audio ──
        } else if (contentType.startsWith('audio/')) {
            await sock.sendMessage(from, {
                audio: rawBuffer,
                mimetype: contentType
            }, { quoted: msg });

        // ── Case 4: JSON or plain text ──
        } else {
            const text = rawBuffer.toString('utf8');
            let content;
            try {
                content = JSON.stringify(JSON.parse(text), null, 2);
            } catch {
                content = text;
            }

            if (content.length < 3000) {
                await sock.sendMessage(from, {
                    text:
`‎*╭┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*
‎*┇•* 🔍 ғᴇᴛᴄʜᴇᴅ ᴅᴀᴛᴀ
‎*┇•* 📊 sɪᴢᴇ: ${content.length} ᴄʜᴀʀs
‎*╰┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*
\`\`\`
${content}
\`\`\``
                }, { quoted: msg });
            } else {
                const tempDir = path.join(__dirname, '..', 'temp');
                await fs.ensureDir(tempDir);
                const fileName = `apifetch_${Date.now()}.txt`;
                const filePath = path.join(tempDir, fileName);
                await fs.writeFile(filePath, content, 'utf8');

                await sock.sendMessage(from, {
                    document: fs.createReadStream(filePath),
                    fileName: fileName,
                    mimetype: 'text/plain',
                    caption:
`‎*╭┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*
‎*┇•* 🔍 ғᴇᴛᴄʜᴇᴅ ᴅᴀᴛᴀ
‎*┇•* 📊 sɪᴢᴇ: ${content.length} ᴄʜᴀʀs
‎*┇•* 📁 ғɪʟᴇ: ${fileName}
‎*╰┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*`
                }, { quoted: msg });

                fs.unlink(filePath).catch(() => {});
            }
        }

        await sock.sendMessage(from, { react: { text: '✅', key: msg.key } }).catch(() => {});

    } catch (err) {
        console.error('[apifetch] Error:', err);
        let errorMsg = err.message || 'Unknown error occurred.';
        if (err.name === 'AbortError') errorMsg = 'Request timed out.';
        else if (err.code === 'ENOTFOUND' || err.code === 'EAI_AGAIN' || err.cause?.code === 'ENOTFOUND') errorMsg = 'Could not resolve host — check the URL.';

        await sock.sendMessage(from, {
            text:
`‎*╭┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*
‎*┇•* ❌ ᴇʀʀᴏʀ: ${errorMsg}
‎*╰┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*`
        }, { quoted: msg }).catch(() => {});
        await sock.sendMessage(from, { react: { text: '❌', key: msg.key } }).catch(() => {});
    }
}


module.exports = require('../../utils/adapter').legacy(apifetchCommand, {"name":"apifetch","aliases":[],"category":"utility","access":"public","sig":"args"});
