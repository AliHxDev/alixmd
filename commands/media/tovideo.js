// commands/tovideo.js
// Reply to an animated ("gif") sticker with .tovideo to convert it into an
// HD mp4. Named .tovideo (not a bare "video" trigger) because 'video' is
// already the YouTube search/download command — reusing that word as a
// no-prefix trigger would collide with it. Matches this project's existing
// .toimg / .tomp3 naming convention.
//
// FIX NOTE: the old version fed the .webp straight into ffmpeg. ffmpeg's
// built-in WebP decoder cannot read ANIMATED WebP (ANIM/ANMF chunks), so it
// decoded 0 frames and died with "frame=0 ... Conversion failed! (code 69)".
// Now sharp (libwebp animation decoder) splits the sticker into real PNG
// frames first, and ffmpeg only ever sees a normal PNG sequence.
const { downloadContentFromMessage } = require('@whiskeysockets/baileys');
const fs = require('fs-extra');
const path = require('path');
const os = require('os');
const sharp = require('sharp');
const ffmpeg = require('fluent-ffmpeg');
const ffmpegStatic = require('ffmpeg-static');
const safety = require('../../utils/runLimiter');

ffmpeg.setFfmpegPath(ffmpegStatic);

const MAX_FRAMES = 300;      // safety cap for absurdly long stickers
const CHUNK = 10;            // frames decoded per pass (keeps RAM low + fast)
const DEFAULT_DELAY_MS = 100; // browsers treat 0/≤10ms frame delays as 100ms

function box(lines) {
    return `‎*╭ׂ┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣─̇─̣┈᛭*
‎*┊* *_${require('../../config').botName} ᴛᴏᴠɪᴅᴇᴏ_*
‎*┊┈─̇─̣┈┄┄┄┄┄┄┄┄┄┄┄─̇─̣┈᛭*
${lines.map(l => `‎*┊• ${l}*`).join('\n')}
‎*╰┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣─̇─̣┈᛭*`;
}

// One-line, markdown-safe text so an error can never break the box.
function cleanErr(text) {
    return String(text || 'unknown error').replace(/[*_~`\r\n]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 160);
}

function unwrap(m) {
    return m?.ephemeralMessage?.message
        || m?.viewOnceMessage?.message
        || m?.viewOnceMessageV2?.message
        || m?.documentWithCaptionMessage?.message
        || m;
}

function getQuotedSticker(msg) {
    const content = unwrap(msg.message);
    const ctx = content?.extendedTextMessage?.contextInfo
        || content?.imageMessage?.contextInfo
        || content?.videoMessage?.contextInfo;
    return unwrap(ctx?.quotedMessage)?.stickerMessage || null;
}

// ── Split the animated webp into PNG frames + a concat list with the
//    sticker's real per-frame timing. Returns { listPath, frames }. ──
async function extractFrames(buffer, dir) {
    const meta = await sharp(buffer, { animated: true }).metadata();
    const pages = meta.pages || 1;
    if (pages < 2) {
        const e = new Error('Sticker is not animated.');
        e.code = 'NOT_ANIMATED';
        throw e;
    }

    const width = meta.width;
    const height = meta.pageHeight; // NOTE: meta.height is pages*height for animated input
    const total = Math.min(pages, MAX_FRAMES);
    const delays = Array.isArray(meta.delay) ? meta.delay : [];

    const names = [];
    for (let start = 0; start < total; start += CHUNK) {
        const k = Math.min(CHUNK, total - start);
        const { data, info } = await sharp(buffer, { animated: true, page: start, pages: k })
            .ensureAlpha()
            .raw()
            .toBuffer({ resolveWithObject: true });

        const frameBytes = width * height * info.channels;
        if (data.length < frameBytes * k) throw new Error('Could not decode sticker frames.');

        for (let j = 0; j < k; j++) {
            const idx = start + j;
            const name = `frame_${String(idx).padStart(4, '0')}.png`;
            await sharp(data.subarray(j * frameBytes, (j + 1) * frameBytes), {
                raw: { width, height, channels: info.channels }
            })
                // mp4 has no transparency — put the sticker on a black background
                .flatten({ background: '#000000' })
                .png({ compressionLevel: 1 })
                .toFile(path.join(dir, name));
            names.push(name);
        }
    }

    // concat demuxer list: every frame keeps its own duration.
    // (the last frame must be listed twice, otherwise its duration is ignored)
    let list = '';
    names.forEach((name, i) => {
        const ms = delays[i] > 10 ? delays[i] : DEFAULT_DELAY_MS;
        list += `file '${name}'\nduration ${(ms / 1000).toFixed(3)}\n`;
    });
    list += `file '${names[names.length - 1]}'\n`;

    const listPath = path.join(dir, 'frames.txt');
    await fs.writeFile(listPath, list);
    return { listPath, frames: names.length };
}

function encodeMp4(listPath, outputPath) {
    return new Promise((resolve, reject) => {
        ffmpeg()
            .input(listPath)
            .inputOptions(['-f', 'concat'])
            // 2x upscale (lanczos) for the "HD" look — always gives even
            // dimensions, which yuv420p/h264 require
            .videoFilters('scale=iw*2:ih*2:flags=lanczos')
            .outputOptions([
                '-c:v', 'libx264',
                '-preset', 'veryfast',
                '-crf', '18',
                '-pix_fmt', 'yuv420p',
                '-r', '30',
                // LOW MEMORY: small hosts (e.g. 354 MB limit) get killed if ffmpeg
                // spreads x264 over many threads + lookahead. 1 thread and no
                // lookahead/B-frames cut ffmpeg from ~140-195 MB to ~83 MB.
                '-threads', '1',
                '-x264-params', 'rc-lookahead=0:bframes=0',
                '-movflags', '+faststart'
            ])
            .on('error', (err, stdout, stderr) => {
                console.error('[tovideo] ffmpeg stderr:', String(stderr || err.message).split('\n').slice(-12).join('\n'));
                reject(new Error('Video encoding failed.'));
            })
            .on('end', resolve)
            .save(outputPath);
    });
}

async function tovideoCommand(sock, from, msg) {
    let workDir;
    try {
        const stickerMsg = getQuotedSticker(msg);

        if (!stickerMsg) {
            return await sock.sendMessage(from, {
                text: box(['❌ ʀᴇᴘʟʏ ᴛᴏ ᴀɴ ᴀɴɪᴍᴀᴛᴇᴅ (ɢɪғ) sᴛɪᴄᴋᴇʀ ᴡɪᴛʜ .tovideo'])
            }, { quoted: msg });
        }

        const notAnimatedReply = () => sock.sendMessage(from, {
            text: box(['❌ ᴛʜɪs sᴛɪᴄᴋᴇʀ ɪsɴ\'ᴛ ᴀɴɪᴍᴀᴛᴇᴅ.', '💡 ᴜsᴇ .toimg ғᴏʀ ᴀ sᴛᴀᴛɪᴄ sᴛɪᴄᴋᴇʀ ɪɴsᴛᴇᴀᴅ.'])
        }, { quoted: msg });

        if (stickerMsg.isAnimated === false) return await notAnimatedReply();

        if (stickerMsg.isLottie) {
            return await sock.sendMessage(from, {
                text: box(['❌ ʟᴏᴛᴛɪᴇ (ᴀɴɪᴍᴀᴛᴇᴅ ᴀᴠᴀᴛᴀʀ) sᴛɪᴄᴋᴇʀs ᴀʀᴇ ɴᴏᴛ sᴜᴘᴘᴏʀᴛᴇᴅ.'])
            }, { quoted: msg });
        }

        await sock.sendMessage(from, { react: { text: '⏳', key: msg.key } }).catch(() => {});

        // ── Download the animated sticker (webp) ──
        const stream = await downloadContentFromMessage(stickerMsg, 'sticker');
        const chunks = [];
        for await (const chunk of stream) chunks.push(chunk);
        const buffer = Buffer.concat(chunks);
        if (!buffer.length) throw new Error('Could not download the sticker.');

        workDir = await fs.mkdtemp(path.join(os.tmpdir(), 'tovideo-'));
        const outputPath = path.join(workDir, 'output.mp4');

        // Heavy job (sharp + x264) — runs one at a time so a small host can't OOM.
        await safety.runHeavy(async () => {
            const { listPath } = await extractFrames(buffer, workDir);
            await encodeMp4(listPath, outputPath);
        });

        const videoBuffer = await fs.readFile(outputPath);
        if (!videoBuffer.length) throw new Error('Video encoding produced an empty file.');

        await sock.sendMessage(from, {
            video: videoBuffer,
            mimetype: 'video/mp4',
            caption: box(['✅ ᴄᴏɴᴠᴇʀᴛᴇᴅ ᴛᴏ ʜᴅ ᴠɪᴅᴇᴏ'])
        }, { quoted: msg });

        await sock.sendMessage(from, { react: { text: '✅', key: msg.key } }).catch(() => {});

    } catch (err) {
        console.error('[tovideo] Error:', err.message);
        if (err.code === 'NOT_ANIMATED') {
            await sock.sendMessage(from, {
                text: box(['❌ ᴛʜɪs sᴛɪᴄᴋᴇʀ ɪsɴ\'ᴛ ᴀɴɪᴍᴀᴛᴇᴅ.', '💡 ᴜsᴇ .toimg ғᴏʀ ᴀ sᴛᴀᴛɪᴄ sᴛɪᴄᴋᴇʀ ɪɴsᴛᴇᴀᴅ.'])
            }, { quoted: msg }).catch(() => {});
        } else {
            await sock.sendMessage(from, {
                text: box([`❌ ᴇʀʀᴏʀ: ${cleanErr(err.message)}`])
            }, { quoted: msg }).catch(() => {});
        }
        await sock.sendMessage(from, { react: { text: '❌', key: msg.key } }).catch(() => {});
    } finally {
        if (workDir) await fs.remove(workDir).catch(() => {});
    }
}


module.exports = require('../../utils/adapter').legacy(tovideoCommand, {"name":"tovideo","aliases":[],"category":"media","access":"public","sig":"basic"});
