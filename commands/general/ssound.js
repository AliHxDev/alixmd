'use strict';

/**
 * ALI-MD BOT :: WhatsApp Native Sound Sticker Creator (.ssound / .stickersound)
 * ============================================================================
 * Creates genuine WhatsApp Sound Stickers (field 134 audioStickerMessage) from:
 *  - Replied Sticker / Photo / Short Video + Built-in SFX preset (sigma, boom, fah, ...)
 *  - Replied Sticker / Photo + YouTube / JioSaavn / Audius Song or Audio Link (.ssound <song name / url>)
 *  - Two-step Sticker + Voice Note / MP3 pairing in chat
 *  - Short Video (<= 15s) -> Animated Sticker + its own audio track
 *  - .ssound get / extract -> Downloads playable audio from an incoming Sound Sticker
 * ============================================================================
 */

const fs = require('fs');
const fsp = fs.promises;
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');
const axios = require('axios');
const sharp = require('sharp');
const yts = require('yt-search');
const { downloadContentFromMessage, jidNormalizedUser } = require('@whiskeysockets/baileys');
const config = require('../../config');
const { sendSoundStickerMessage, detectAnimatedWebp } = require('../../lib/soundStickerProto');
const {
  resolveSaavnAudio,
  resolveArslanYoutubeAudio,
  resolveTiooYoutube,
  resolveAudiusAudio,
} = require('../../utils/ytFallbackAxios');
const { isLikelyHtmlBuffer } = require('../../utils/songFastUtils');

let webpmux = null;
try {
  webpmux = require('node-webpmux');
} catch (_) {}

function resolveFfmpegBin() {
  try {
    const ff = require('ffmpeg-static');
    if (ff && fs.existsSync(ff)) return ff;
  } catch (_) {}
  try {
    const ff2 = require('@ffmpeg-installer/ffmpeg');
    if (ff2?.path && fs.existsSync(ff2.path)) return ff2.path;
  } catch (_) {}
  return 'ffmpeg';
}

const FFMPEG_BIN = resolveFfmpegBin();

function resolveSfxDir() {
  const candidates = [
    path.resolve(__dirname, '..', '..', 'assets', 'sfx'),
    path.resolve(process.cwd(), 'assets', 'sfx'),
  ];
  for (const dir of candidates) {
    if (fs.existsSync(dir)) return dir;
  }
  return candidates[0];
}

const SFX_DIR = resolveSfxDir();
const DEFAULT_STICKER_PATH = path.join(SFX_DIR, 'default_sticker.webp');
const MAX_AUDIO_BYTES = 920000;
const MAX_ANIMATED_STICKER_BYTES = 490 * 1024; // WhatsApp strictly caps animated stickers at 500 KB
const PENDING_TTL_MS = 5 * 60 * 1000;

const PRESET_LIST = [
  { key: 'sigma', file: 'sigma.ogg', emoji: '🗿', label: 'Sigma Boy Meme' },
  { key: 'malik', file: 'malik.ogg', emoji: '👑', label: 'Malik Viral Voice' },
  { key: 'famofc', file: 'famofc.ogg', emoji: '⚡', label: 'FAM OFC Track' },
  { key: 'bondo', file: 'bondo.ogg', emoji: '🔥', label: 'Bondo Dialogue' },
  { key: 'boom', file: 'boom.ogg', emoji: '💥', label: 'Vine Boom Impact' },
  { key: 'bruh', file: 'bruh.ogg', emoji: '😑', label: 'Bruh Sound' },
  { key: 'fah', file: 'fah.ogg', emoji: '📉', label: 'Fah Drop Horn' },
  { key: 'ding', file: 'ding.ogg', emoji: '🔔', label: 'Bright Notification Ding' },
  { key: 'sad', file: 'sad.ogg', emoji: '🎺', label: 'Sad Trombone' },
  { key: 'pad', file: 'pad.ogg', emoji: '🎧', label: 'Soft Ambient Pad' },
];

const PRESET_ALIASES = {
  faah: 'fah',
  vineboom: 'boom',
  vine: 'boom',
  chime: 'ding',
  bell: 'ding',
  bgm: 'pad',
  ambient: 'pad',
  trombone: 'sad',
  sigh: 'bruh',
};

// Bounded 5-min RAM pairer: lets user send Sticker + Voice in 2 quick messages
const pendingPairCache = new Map();

function capSetPending(key, patch) {
  const now = Date.now();
  for (const [k, v] of pendingPairCache.entries()) {
    if (now - v.updatedAt > PENDING_TTL_MS) pendingPairCache.delete(k);
  }
  if (pendingPairCache.size >= 60) {
    const first = pendingPairCache.keys().next().value;
    if (first) pendingPairCache.delete(first);
  }
  const prev = pendingPairCache.get(key) || {};
  const next = { ...prev, ...patch, updatedAt: now };
  pendingPairCache.set(key, next);
  return next;
}

function getCallerKey(from, msg, extra) {
  const sender = extra?.sender || msg?.key?.participant || msg?.key?.remoteJid || from;
  const normSender = sender
    ? (typeof jidNormalizedUser === 'function' ? jidNormalizedUser(sender) : String(sender))
        .split('@')[0]
        .split(':')[0]
    : 'anon';
  return `${from}:${normSender}`;
}

function runFfmpeg(args, timeoutMs = 45000) {
  return new Promise((resolve, reject) => {
    execFile(
      FFMPEG_BIN,
      ['-y', '-hide_banner', '-loglevel', 'error', ...args],
      { timeout: timeoutMs },
      (err, _out, stderr) => {
        if (err) {
          reject(new Error(String(stderr || err.message || 'FFmpeg failed').slice(0, 180)));
        } else {
          resolve();
        }
      }
    );
  });
}

async function addStickerExif(webpBuffer, packname, author) {
  if (!webpmux) return webpBuffer;
  try {
    const img = new webpmux.Image();
    await img.load(webpBuffer);
    const json = {
      'sticker-pack-id': config.channelLink || 'https://whatsapp.com/channel/0029Vb7bRaeAYlUTWchwPV44',
      'sticker-pack-name': packname || config.packname || 'ALI-MD BOT',
      'sticker-pack-publisher': author || config.author || 'Mr Ali',
      emojis: ['🎵', '⚡', '👑'],
    };
    const exifAttr = Buffer.from([
      0x49, 0x49, 0x2a, 0x00, 0x08, 0x00, 0x00, 0x00,
      0x01, 0x00, 0x41, 0x57, 0x07, 0x00, 0x00, 0x00,
      0x00, 0x00, 0x16, 0x00, 0x00, 0x00,
    ]);
    const jsonBuffer = Buffer.from(JSON.stringify(json), 'utf8');
    const exif = Buffer.concat([exifAttr, jsonBuffer]);
    exif.writeUIntLE(jsonBuffer.length, 14, 4);
    img.exif = exif;
    return await img.save(null);
  } catch (_) {
    return webpBuffer;
  }
}

async function convertAnyToOpusOgg(inputBuf, maxSec = 18) {
  const tmpDir = os.tmpdir();
  const id = crypto.randomBytes(6).toString('hex');
  const inPath = path.join(tmpDir, `ssound_in_${id}`);
  const outPath = path.join(tmpDir, `ssound_out_${id}.ogg`);

  try {
    await fsp.writeFile(inPath, inputBuf);
    await runFfmpeg([
      '-i', inPath,
      '-vn', '-map', '0:a:0',
      '-t', String(maxSec),
      '-ac', '1', '-ar', '48000',
      '-c:a', 'libopus', '-b:a', '32k',
      '-f', 'ogg', outPath,
    ]);
    let outBuf = await fsp.readFile(outPath);
    if (outBuf.length > MAX_AUDIO_BYTES) {
      await runFfmpeg([
        '-i', inPath,
        '-vn', '-map', '0:a:0',
        '-t', '14',
        '-ac', '1', '-ar', '48000',
        '-c:a', 'libopus', '-b:a', '20k',
        '-f', 'ogg', outPath,
      ]);
      outBuf = await fsp.readFile(outPath);
    }
    if (!outBuf || outBuf.length < 32) {
      throw new Error('Converted OGG audio buffer is empty.');
    }
    return outBuf;
  } finally {
    await fsp.unlink(inPath).catch(() => {});
    await fsp.unlink(outPath).catch(() => {});
  }
}

async function imageBufferToWebpSticker(imgBuf, packname, author) {
  const raw = await sharp(imgBuf, { pages: 1 })
    .rotate()
    .resize(512, 512, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .webp({ quality: 80 })
    .toBuffer();
  return addStickerExif(raw, packname, author);
}

async function videoBufferToWebpSticker(vidBuf, packname, author, durationHintSec = 0) {
  const tmpDir = os.tmpdir();
  const id = crypto.randomBytes(6).toString('hex');
  const inPath = path.join(tmpDir, `ssound_vid_${id}.mp4`);
  const outPath = path.join(tmpDir, `ssound_vid_${id}.webp`);

  const targetSec = durationHintSec > 0 ? Math.min(8, Math.max(2, Math.ceil(durationHintSec))) : 8;
  // Adaptive compression ladder to GUARANTEE WhatsApp's 500 KB animated sticker ceiling while keeping 512x512 canvas & smooth motion
  const passes = [
    { sec: Math.min(targetSec, 8), fps: 12, quality: 52, innerSize: 512 },
    { sec: Math.min(targetSec, 7), fps: 10, quality: 36, innerSize: 512 },
    { sec: Math.min(targetSec, 6), fps: 8, quality: 24, innerSize: 448 },
    { sec: Math.min(targetSec, 5), fps: 7, quality: 16, innerSize: 360 },
    { sec: Math.min(targetSec, 4), fps: 6, quality: 10, innerSize: 280 },
  ];

  try {
    await fsp.writeFile(inPath, vidBuf);
    let bestBuf = null;
    let preferredCodec = 'libwebp_anim';

    for (const p of passes) {
      const vf =
        `scale=${p.innerSize}:${p.innerSize}:force_original_aspect_ratio=decrease,` +
        `fps=${p.fps},` +
        `pad=512:512:(ow-iw)/2:(oh-ih)/2:color=#00000000`;

      const buildArgs = (codec) => [
        '-ss', '0',
        '-i', inPath,
        '-t', String(p.sec),
        '-vf', vf,
        '-c:v', codec,
        '-pix_fmt', 'yuva420p',
        '-preset', 'default',
        '-quality', String(p.quality),
        '-compression_level', '6',
        '-loop', '0',
        '-an',
        outPath,
      ];

      try {
        await runFfmpeg(buildArgs(preferredCodec));
      } catch (err) {
        if (preferredCodec === 'libwebp_anim') {
          preferredCodec = 'libwebp';
          await runFfmpeg(buildArgs('libwebp'));
        } else {
          throw err;
        }
      }

      const raw = await fsp.readFile(outPath);
      if (raw && raw.length > 64) {
        bestBuf = raw;
        if (raw.length <= MAX_ANIMATED_STICKER_BYTES) {
          break;
        }
      }
    }

    if (!bestBuf || bestBuf.length < 64) {
      throw new Error('Animated WebP sticker conversion empty.');
    }

    const withExif = await addStickerExif(bestBuf, packname, author);
    // Keep EXIF version ONLY if it preserves animation chunks AND stays under WhatsApp's 500 KB limit
    if (
      withExif &&
      withExif.length <= 500 * 1024 &&
      (!detectAnimatedWebp(bestBuf) || detectAnimatedWebp(withExif))
    ) {
      return withExif;
    }
    return bestBuf;
  } finally {
    await fsp.unlink(inPath).catch(() => {});
    await fsp.unlink(outPath).catch(() => {});
  }
}

function resolvePreset(query) {
  const clean = String(query || '').toLowerCase().trim();
  if (!clean) return null;
  let hit = null;
  if (/^\d+$/.test(clean)) {
    const idx = parseInt(clean, 10) - 1;
    if (idx >= 0 && idx < PRESET_LIST.length) hit = PRESET_LIST[idx];
  }
  if (!hit) {
    const mapped = PRESET_ALIASES[clean] || clean;
    hit = PRESET_LIST.find((p) => p.key === mapped) || null;
  }
  if (!hit) return null;
  const fp = path.join(resolveSfxDir(), hit.file);
  if (!fs.existsSync(fp)) return null;
  return { ...hit, buffer: fs.readFileSync(fp) };
}

function unwrapMessageNode(node) {
  let cur = node;
  for (let i = 0; i < 8 && cur && typeof cur === 'object'; i++) {
    if (cur.ephemeralMessage?.message) { cur = cur.ephemeralMessage.message; continue; }
    if (cur.viewOnceMessage?.message) { cur = cur.viewOnceMessage.message; continue; }
    if (cur.viewOnceMessageV2?.message) { cur = cur.viewOnceMessageV2.message; continue; }
    if (cur.viewOnceMessageV2Extension?.message) { cur = cur.viewOnceMessageV2Extension.message; continue; }
    if (cur.deviceSentMessage?.message) { cur = cur.deviceSentMessage.message; continue; }
    if (cur.documentWithCaptionMessage?.message) { cur = cur.documentWithCaptionMessage.message; continue; }
    if (cur.editedMessage?.message) { cur = cur.editedMessage.message; continue; }
    if (cur.audioStickerMessage?.message) { cur = cur.audioStickerMessage.message; continue; }
    break;
  }
  return cur || null;
}

function extractQuotedRaw(msg) {
  const unwrappedOwn = unwrapMessageNode(msg?.message);
  return (
    unwrappedOwn?.extendedTextMessage?.contextInfo?.quotedMessage ||
    unwrappedOwn?.imageMessage?.contextInfo?.quotedMessage ||
    unwrappedOwn?.videoMessage?.contextInfo?.quotedMessage ||
    unwrappedOwn?.ptvMessage?.contextInfo?.quotedMessage ||
    unwrappedOwn?.audioMessage?.contextInfo?.quotedMessage ||
    unwrappedOwn?.stickerMessage?.contextInfo?.quotedMessage ||
    unwrappedOwn?.documentMessage?.contextInfo?.quotedMessage ||
    msg?.message?.extendedTextMessage?.contextInfo?.quotedMessage ||
    null
  );
}

async function downloadBaileysBuffer(mediaObj, kind) {
  const stream = await downloadContentFromMessage(mediaObj, kind);
  const chunks = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const buf = Buffer.concat(chunks);
  if (!buf || buf.length === 0) {
    throw new Error('Media download khali raha.');
  }
  return buf;
}

async function downloadVerifiedAudioUrl(url) {
  const res = await axios.get(url, {
    responseType: 'arraybuffer',
    timeout: 22000,
    maxContentLength: 18 * 1024 * 1024,
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0.0.0 Safari/537.36',
    },
  });
  const buf = Buffer.from(res.data);
  const ct = res.headers?.['content-type'] || '';
  if (buf.length < 1024 || isLikelyHtmlBuffer(buf, ct)) {
    throw new Error('Invalid audio stream received');
  }
  return buf;
}

async function fetchSongClipBuffer(query) {
  const cleanQuery = String(query || '').trim();
  if (!cleanQuery) throw new Error('Song name ya URL likhein.');

  // 1. Direct non-YouTube HTTP(S) audio link
  if (/^https?:\/\//i.test(cleanQuery) && !/(youtube\.com|youtu\.be)/i.test(cleanQuery)) {
    return downloadVerifiedAudioUrl(cleanQuery);
  }

  const candidateUrls = [];
  const isYtUrl = /(youtube\.com|youtu\.be)/i.test(cleanQuery);

  if (isYtUrl) {
    try {
      const arslan = await resolveArslanYoutubeAudio(cleanQuery);
      if (arslan?.mp3) candidateUrls.push(arslan.mp3);
    } catch (_) {}
    try {
      const tioo = await resolveTiooYoutube(cleanQuery);
      if (tioo?.mp3) candidateUrls.push(tioo.mp3);
    } catch (_) {}
  } else {
    // Search JioSaavn, Tioo YouTube, and Audius in parallel for instant results
    const [saavn, tioo, audius] = await Promise.all([
      resolveSaavnAudio(cleanQuery).catch(() => null),
      resolveTiooYoutube(cleanQuery).catch(() => null),
      resolveAudiusAudio(cleanQuery).catch(() => null),
    ]);

    if (saavn?.mp3) candidateUrls.push(saavn.mp3);
    if (tioo?.mp3) candidateUrls.push(tioo.mp3);
    if (audius?.mp3) candidateUrls.push(audius.mp3);

    // Fallback: yt-search + Arslan YouTube audio resolver
    if (candidateUrls.length === 0) {
      try {
        const sr = await yts(cleanQuery);
        const firstVideo = sr?.videos?.[0];
        if (firstVideo?.url) {
          const arslan = await resolveArslanYoutubeAudio(firstVideo.url).catch(() => null);
          if (arslan?.mp3) candidateUrls.push(arslan.mp3);
        }
      } catch (_) {}
    }
  }

  for (const url of candidateUrls) {
    try {
      const buf = await downloadVerifiedAudioUrl(url);
      if (buf && buf.length > 1024) return buf;
    } catch (_) {}
  }

  throw new Error('Koi song / sound result download nahi ho saka. Kisi aur naam ya direct audio se try karein.');
}

function buildUsageGuide(prefix = '.') {
  const presetLines = PRESET_LIST.map(
    (p, i) => `┃ ${i + 1}. ${p.emoji} *${prefix}ssound ${p.key}* — ${p.label}`
  ).join('\n');
  return (
    `╭━━━〔 🔊 *STICKER SOUND EFFECTS* 〕━━━┈⊷\n` +
    `┃ Ab kisi bhi *Sticker, Photo, ya Video* par\n` +
    `┃ WhatsApp ka *Sound Effect / Song* lagayein!\n` +
    `╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┈⊷\n\n` +
    `📌 *KAISE USE KAREIN:*\n` +
    `1️⃣ *Preset Sound:* Kisi sticker/photo par reply karein:\n` +
    `   👉 *${prefix}ssound sigma* | *boom* | *fah* | *malik*\n` +
    `2️⃣ *Apni Voice / Audio + Sticker:*\n` +
    `   • Pehle Voice/Audio par reply karke *${prefix}ssound* likhein\n` +
    `   • Phir Sticker/Photo par reply karke *${prefix}ssound* likhein!\n` +
    `3️⃣ *YouTube Song on Sticker:*\n` +
    `   👉 Sticker par reply karke *${prefix}ssound <song name>* likhein\n` +
    `4️⃣ *Video to Sound Sticker:*\n` +
    `   👉 Kisi short video (<=15s) par reply karke *${prefix}ssound* likhein!\n` +
    `5️⃣ *Extract Sound:* Sound sticker par reply *${prefix}ssound get*\n\n` +
    `🎵 *BUILT-IN PRESETS (Direct Bhi Chalega):*\n` +
    `╭━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┈⊷\n` +
    `${presetLines}\n` +
    `╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┈⊷`
  );
}

async function soundStickerCommand(sock, from, msg, args = [], extra = {}) {
  const prefix = extra?.prefix || '.';
  const packname = extra?.botName || config.packname || 'ALI-MD BOT';
  const author = extra?.ownerName || config.author || 'Mr Ali';

  try {
    const fullArg = (args || []).join(' ').trim();
    const lowerArg = fullArg.toLowerCase();

    if (['help', 'list', 'presets', 'guide'].includes(lowerArg)) {
      return await sock.sendMessage(from, { text: buildUsageGuide(prefix) }, { quoted: msg });
    }

    const quotedRaw = extractQuotedRaw(msg);
    const quoted = unwrapMessageNode(quotedRaw);
    const direct = unwrapMessageNode(msg?.message);

    // Extract audio track from an incoming WhatsApp Sound Sticker
    if (['get', 'extract', 'audio', 'tomp3'].includes(lowerArg)) {
      const embeddedAudio =
        quoted?.stickerMessage?.audioMessage ||
        quotedRaw?.audioStickerMessage?.message?.stickerMessage?.audioMessage ||
        quoted?.audioStickerMessage?.message?.stickerMessage?.audioMessage;

      if (!embeddedAudio?.url && !embeddedAudio?.directPath) {
        return await sock.sendMessage(
          from,
          { text: `❌ Kisi *Sound Sticker* par reply karke \`${prefix}ssound get\` likhein!` },
          { quoted: msg }
        );
      }
      await sock.sendMessage(from, { react: { text: '🎵', key: msg.key } }).catch(() => {});
      const audioBuf = await downloadBaileysBuffer(embeddedAudio, 'audio');
      await sock.sendMessage(
        from,
        { audio: audioBuf, mimetype: 'audio/ogg; codecs=opus', ptt: false },
        { quoted: msg }
      );
      await sock.sendMessage(from, { react: { text: '✅', key: msg.key } }).catch(() => {});
      return;
    }

    const callerKey = getCallerKey(from, msg, extra);
    const srcMedia = quoted || direct;

    const stickerMsg = srcMedia?.stickerMessage || null;
    const docMsg = srcMedia?.documentMessage || null;
    const isDocImage = Boolean(
      docMsg &&
        (/^image\//i.test(docMsg.mimetype || '') || /\.(png|jpe?g|webp)$/i.test(docMsg.fileName || ''))
    );
    const isDocAudio = Boolean(docMsg && /^audio\//i.test(docMsg.mimetype || ''));
    const isDocVideo = Boolean(docMsg && /^video\//i.test(docMsg.mimetype || ''));

    const imageMsg = !stickerMsg ? srcMedia?.imageMessage || (isDocImage ? docMsg : null) : null;
    const videoMsg =
      !stickerMsg && !imageMsg ? srcMedia?.videoMessage || srcMedia?.ptvMessage || (isDocVideo ? docMsg : null) : null;
    const audioMsg = srcMedia?.audioMessage || (isDocAudio ? docMsg : null);

    // React processing immediately in background
    sock.sendMessage(from, { react: { text: '🔊', key: msg.key } }).catch(() => {});

    const presetMatch = fullArg ? resolvePreset(lowerArg) : null;

    // Case 1: Replied to a Voice Note / Audio / MP3
    if (audioMsg && !stickerMsg && !imageMsg && !videoMsg) {
      const rawAudio = await downloadBaileysBuffer(audioMsg, audioMsg === docMsg ? 'document' : 'audio');
      const cleanOgg = await convertAnyToOpusOgg(rawAudio, 18);
      const cached = capSetPending(callerKey, { audioBuffer: cleanOgg, audioSec: audioMsg.seconds || null });

      if (cached.stickerBuffer) {
        pendingPairCache.delete(callerKey);
        await sendSoundStickerMessage(sock, from, {
          stickerBuffer: cached.stickerBuffer,
          audioBuffer: cleanOgg,
          durationSec: audioMsg.seconds || null,
          emoji: '🎵',
          isAnimated: cached.isAnimated ?? detectAnimatedWebp(cached.stickerBuffer),
          quoted: msg,
        });
        sock.sendMessage(from, { react: { text: '✅', key: msg.key } }).catch(() => {});
        return;
      }
      return await sock.sendMessage(
        from,
        {
          text: `✅ *Audio saved!*\nAb kisi bhi *Sticker* ya *Photo* par reply karke \`${prefix}ssound\` likhein — Sound Sticker ban kar send ho jayega!`,
        },
        { quoted: msg }
      );
    }

    // Case 2: Replied to a Short Video -> animated WebP sticker + audio track (or custom preset/song)
    if (videoMsg) {
      const vidSec = Number(videoMsg.seconds || 0);
      if (vidSec > 16) {
        return await sock.sendMessage(
          from,
          {
            text: '⚠️ Video bohot lambi hai! Sound sticker ke liye maximum *15 seconds* tak ki video par reply karein.',
          },
          { quoted: msg }
        );
      }
      const rawVid = await downloadBaileysBuffer(videoMsg, videoMsg === docMsg ? 'document' : 'video');
      const stickerWebp = await videoBufferToWebpSticker(rawVid, packname, author, vidSec);

      let audioOgg = null;
      let emoji = '🎬';
      if (presetMatch) {
        audioOgg = presetMatch.buffer;
        emoji = presetMatch.emoji;
      } else if (fullArg) {
        const songRaw = await fetchSongClipBuffer(fullArg);
        audioOgg = await convertAnyToOpusOgg(songRaw, 18);
      } else {
        const pending = pendingPairCache.get(callerKey);
        if (pending?.audioBuffer && Date.now() - pending.updatedAt <= PENDING_TTL_MS) {
          audioOgg = pending.audioBuffer;
          pendingPairCache.delete(callerKey);
        } else {
          try {
            audioOgg = await convertAnyToOpusOgg(rawVid, 15);
          } catch (_) {
            return await sock.sendMessage(
              from,
              {
                text: `❌ Is video mein audio track nahi mila! Saath preset dein, jaise: \`${prefix}ssound sigma\``,
              },
              { quoted: msg }
            );
          }
        }
      }

      await sendSoundStickerMessage(sock, from, {
        stickerBuffer: stickerWebp,
        audioBuffer: audioOgg,
        durationSec: vidSec || null,
        emoji,
        isAnimated: true,
        quoted: msg,
      });
      sock.sendMessage(from, { react: { text: '✅', key: msg.key } }).catch(() => {});
      return;
    }

    // Case 3: Replied to a Sticker or Photo
    if (stickerMsg || imageMsg) {
      let stickerBuf;
      let stickerIsAnimated = false;
      if (stickerMsg) {
        stickerBuf = await downloadBaileysBuffer(stickerMsg, 'sticker');
        stickerIsAnimated = Boolean(stickerMsg.isAnimated) || detectAnimatedWebp(stickerBuf);
      } else {
        const rawImg = await downloadBaileysBuffer(imageMsg, imageMsg === docMsg ? 'document' : 'image');
        stickerBuf = await imageBufferToWebpSticker(rawImg, packname, author);
      }

      let audioBuf = null;
      let emoji = '🎵';
      if (presetMatch) {
        audioBuf = presetMatch.buffer;
        emoji = presetMatch.emoji;
      } else if (fullArg) {
        const songRaw = await fetchSongClipBuffer(fullArg);
        audioBuf = await convertAnyToOpusOgg(songRaw, 18);
      } else {
        const pending = pendingPairCache.get(callerKey);
        if (pending?.audioBuffer && Date.now() - pending.updatedAt <= PENDING_TTL_MS) {
          audioBuf = pending.audioBuffer;
          pendingPairCache.delete(callerKey);
        } else {
          capSetPending(callerKey, { stickerBuffer: stickerBuf, isAnimated: stickerIsAnimated });
          return await sock.sendMessage(
            from,
            {
              text:
                `✅ *Sticker saved!*\nAb:\n` +
                `• Kisi *Voice / Audio* par reply karke \`${prefix}ssound\` likhein,\n` +
                `• YA yahin likhein: \`${prefix}ssound sigma\` / \`${prefix}ssound boom\` / \`${prefix}ssound fah\`!`,
            },
            { quoted: msg }
          );
        }
      }

      await sendSoundStickerMessage(sock, from, {
        stickerBuffer: stickerBuf,
        audioBuffer: audioBuf,
        emoji,
        isAnimated: stickerIsAnimated,
        quoted: msg,
      });
      sock.sendMessage(from, { react: { text: '✅', key: msg.key } }).catch(() => {});
      return;
    }

    // Case 4: No quoted media — check if user passed a preset or song name
    const defaultStickerPath = path.join(resolveSfxDir(), 'default_sticker.webp');
    if (presetMatch) {
      const pending = pendingPairCache.get(callerKey);
      const fallbackSticker =
        pending?.stickerBuffer && Date.now() - pending.updatedAt <= PENDING_TTL_MS
          ? pending.stickerBuffer
          : fs.existsSync(defaultStickerPath)
            ? fs.readFileSync(defaultStickerPath)
            : null;

      if (!fallbackSticker) {
        return await sock.sendMessage(from, { text: buildUsageGuide(prefix) }, { quoted: msg });
      }
      if (pending?.stickerBuffer) pendingPairCache.delete(callerKey);

      await sendSoundStickerMessage(sock, from, {
        stickerBuffer: fallbackSticker,
        audioBuffer: presetMatch.buffer,
        emoji: presetMatch.emoji,
        isAnimated: pending?.stickerBuffer ? Boolean(pending.isAnimated) : undefined,
        quoted: msg,
      });
      sock.sendMessage(from, { react: { text: '✅', key: msg.key } }).catch(() => {});
      return;
    }

    if (fullArg) {
      const pending = pendingPairCache.get(callerKey);
      const targetSticker =
        pending?.stickerBuffer && Date.now() - pending.updatedAt <= PENDING_TTL_MS
          ? pending.stickerBuffer
          : fs.existsSync(defaultStickerPath)
            ? fs.readFileSync(defaultStickerPath)
            : null;

      if (!targetSticker) {
        return await sock.sendMessage(
          from,
          { text: `❌ Pehle kisi Sticker par reply karke \`${prefix}ssound ${fullArg}\` likhein!` },
          { quoted: msg }
        );
      }
      const songRaw = await fetchSongClipBuffer(fullArg);
      const audioOgg = await convertAnyToOpusOgg(songRaw, 18);
      if (pending?.stickerBuffer) pendingPairCache.delete(callerKey);

      await sendSoundStickerMessage(sock, from, {
        stickerBuffer: targetSticker,
        audioBuffer: audioOgg,
        emoji: '🎵',
        isAnimated: pending?.stickerBuffer ? Boolean(pending.isAnimated) : undefined,
        quoted: msg,
      });
      sock.sendMessage(from, { react: { text: '✅', key: msg.key } }).catch(() => {});
      return;
    }

    return await sock.sendMessage(from, { text: buildUsageGuide(prefix) }, { quoted: msg });
  } catch (err) {
    console.error('[SoundSticker Error]:', err);
    await sock.sendMessage(from, { react: { text: '❌', key: msg.key } }).catch(() => {});
    await sock
      .sendMessage(
        from,
        { text: `❌ *Sound Sticker Error:* ${err.message || 'Conversion fail ho gayi.'}` },
        { quoted: msg }
      )
      .catch(() => {});
  }
}

module.exports = {
  name: 'ssound',
  aliases: [
    'stickersound',
    'soundsticker',
    'stikersound',
    'stickeraudio',
    'saudio',
    'sfxsticker',
    'stksound',
    'sfx',
    'sounds',
    'soundstk',
    'addsound',
    'audiosticker',
    'voicesticker',
    'astick',
    'vsticker',
  ],
  category: 'general',
  description: 'Create genuine WhatsApp Native Sound Stickers (preset SFX, song, voice note, or short video)',
  usage: '.ssound <preset|song|get> (reply to sticker, photo, video, or audio)',
  PRESET_LIST,
  soundStickerCommand,

  async execute(sock, msg, args, extra) {
    const from = extra?.from || msg?.key?.remoteJid;
    return soundStickerCommand(sock, from, msg, args, extra);
  },
};
