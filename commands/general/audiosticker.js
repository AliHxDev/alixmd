/**
 * Audio Sticker Command (.audiosticker / .astick / .saudio)
 *
 * Creates playable WhatsApp Audio Sticker cards from:
 * 1) Replied Video (extracts audio track as Opus PTT + frame artwork thumbnail)
 * 2) Replied Sticker / Image + Text (uses TTS voice + sticker/image artwork)
 * 3) Replied Sticker / Image (stashed) -> then reply to any Audio / Voice Note
 * 4) Direct Audio / Voice Note reply (pairs with stashed image or generates sleek cover art)
 * 5) Direct Text only (e.g. `.audiosticker Salam dosto!` -> TTS voice + typographic sticker cover)
 */

const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const sharp = require('sharp');
const ffmpegPath = require('ffmpeg-static');
const { downloadMediaMessage } = require('@whiskeysockets/baileys');
const config = require('../../config');
const { getTempDir, deleteTempFile } = require('../../utils/tempManager');
const { generateSpeech, parseTtsInput } = require('../../utils/tts');
const { toPTT } = require('../../utils/converter');
const { convertStickerToImage } = require('../../utils/stickerMaker');

const MAX_INPUT_BYTES = 35 * 1024 * 1024;
const STASH_TTL_MS = 10 * 60 * 1000;
const artworkStash = new Map();

function getStashKey(chatId, sender) {
  const cleanChat = String(chatId || '').trim();
  const cleanSender = String(sender || '').split('@')[0].split(':')[0].trim();
  return `${cleanChat}::${cleanSender}`;
}

function setStashedArtwork(key, thumbBuffer) {
  if (!key || !Buffer.isBuffer(thumbBuffer) || thumbBuffer.length === 0) return;
  if (artworkStash.has(key)) artworkStash.delete(key);
  artworkStash.set(key, { thumbBuffer, timestamp: Date.now() });
  while (artworkStash.size > 60) {
    const oldest = artworkStash.keys().next().value;
    if (!oldest) break;
    artworkStash.delete(oldest);
  }
}

function getStashedArtwork(key) {
  const entry = artworkStash.get(key);
  if (!entry) return null;
  if (Date.now() - entry.timestamp > STASH_TTL_MS) {
    artworkStash.delete(key);
    return null;
  }
  return entry.thumbBuffer;
}

function unwrapMediaMessage(rawMsg) {
  let m = rawMsg;
  for (let i = 0; i < 8 && m && typeof m === 'object'; i++) {
    if (m.ephemeralMessage?.message) m = m.ephemeralMessage.message;
    else if (m.viewOnceMessage?.message) m = m.viewOnceMessage.message;
    else if (m.viewOnceMessageV2?.message) m = m.viewOnceMessageV2.message;
    else if (m.viewOnceMessageV2Extension?.message) m = m.viewOnceMessageV2Extension.message;
    else if (m.deviceSentMessage?.message) m = m.deviceSentMessage.message;
    else if (m.documentWithCaptionMessage?.message) m = m.documentWithCaptionMessage.message;
    else if (m.editedMessage?.message) m = m.editedMessage.message;
    else break;
  }
  return m || {};
}

function execFileAsync(bin, args, timeoutMs = 45000) {
  return new Promise((resolve, reject) => {
    execFile(bin, args, { timeout: timeoutMs }, (err, stdout, stderr) => {
      if (err) {
        const msg = String(stderr || err.message || 'FFmpeg failed').trim();
        return reject(new Error(msg));
      }
      resolve({ stdout, stderr });
    });
  });
}

function resolveFfmpegBin() {
  if (ffmpegPath && fs.existsSync(ffmpegPath)) return ffmpegPath;
  return 'ffmpeg';
}

function escapeXml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

async function generateDefaultStickerCover(titleText, subtitleText) {
  const cleanTitle = String(titleText || 'AUDIO STICKER').trim().slice(0, 26) || 'AUDIO STICKER';
  const cleanSub = String(subtitleText || 'VIP VOICE STICKER').trim().slice(0, 34);
  const svg = `
  <svg width="512" height="512" viewBox="0 0 512 512" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <linearGradient id="bg" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="#050B18"/>
        <stop offset="50%" stop-color="#0F172A"/>
        <stop offset="100%" stop-color="#042F2E"/>
      </linearGradient>
      <linearGradient id="ring" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="#10B981"/>
        <stop offset="100%" stop-color="#06B6D4"/>
      </linearGradient>
    </defs>
    <rect width="512" height="512" rx="48" fill="url(#bg)"/>
    <rect x="20" y="20" width="472" height="472" rx="40" fill="none" stroke="url(#ring)" stroke-opacity="0.45" stroke-width="3"/>
    <circle cx="256" cy="212" r="106" fill="#0B1F2E" stroke="url(#ring)" stroke-width="5"/>
    <g fill="url(#ring)">
      <rect x="192" y="192" width="14" height="40" rx="7"/>
      <rect x="218" y="166" width="14" height="92" rx="7"/>
      <rect x="244" y="144" width="14" height="136" rx="7"/>
      <rect x="270" y="168" width="14" height="88" rx="7"/>
      <rect x="296" y="188" width="14" height="48" rx="7"/>
    </g>
    <text x="256" y="376" text-anchor="middle" fill="#FFFFFF" font-family="DejaVu Sans, Arial, sans-serif" font-size="30" font-weight="800">${escapeXml(cleanTitle)}</text>
    <text x="256" y="418" text-anchor="middle" fill="#6EE7B7" font-family="DejaVu Sans, Arial, sans-serif" font-size="18" font-weight="600" letter-spacing="1.4">${escapeXml(cleanSub)}</text>
  </svg>`;
  return sharp(Buffer.from(svg)).jpeg({ quality: 90 }).toBuffer();
}

async function normalizeArtworkToJpeg(rawBuf) {
  try {
    return await sharp(rawBuf, { pages: 1 })
      .rotate()
      .resize(512, 512, { fit: 'cover', position: 'centre' })
      .jpeg({ quality: 88 })
      .toBuffer();
  } catch {
    const pngBuf = await convertStickerToImage(rawBuf);
    return sharp(pngBuf)
      .rotate()
      .resize(512, 512, { fit: 'cover', position: 'centre' })
      .jpeg({ quality: 88 })
      .toBuffer();
  }
}

module.exports = {
  name: 'audiosticker',
  aliases: ['astick', 'saudio', 'stickeraudio', 'voicesticker', 'vsticker'],
  category: 'general',
  description: 'Create playable audio stickers from video, sticker/image + audio, or text',
  usage: '.audiosticker (reply to video, audio, or sticker/image + text)',

  async execute(sock, msg, args, extra) {
    const chatId = extra?.from || msg?.key?.remoteJid;
    const p = extra?.prefix || '.';
    const sender = extra?.sender || msg?.key?.participant || msg?.key?.remoteJid || '';
    const stashKey = getStashKey(chatId, sender);
    const customTitleArg = args.join(' ').trim();

    const tempDir = getTempDir();
    const stamp = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const tempFiles = [];

    try {
      const ownMsg = unwrapMediaMessage(msg.message);
      const ctxInfo =
        ownMsg?.extendedTextMessage?.contextInfo ||
        ownMsg?.imageMessage?.contextInfo ||
        ownMsg?.videoMessage?.contextInfo ||
        ownMsg?.audioMessage?.contextInfo ||
        msg.message?.extendedTextMessage?.contextInfo;

      let targetMsg = msg;
      let targetContent = ownMsg;
      if (ctxInfo?.quotedMessage) {
        targetMsg = {
          key: {
            remoteJid: chatId,
            id: ctxInfo.stanzaId,
            participant: ctxInfo.participant,
          },
          message: ctxInfo.quotedMessage,
        };
        targetContent = unwrapMediaMessage(ctxInfo.quotedMessage);
      }

      const imageOrStickerNode = targetContent.stickerMessage || targetContent.imageMessage;
      const videoNode = targetContent.videoMessage || targetContent.ptvMessage;
      const audioNode = targetContent.audioMessage;
      const docNode = targetContent.documentMessage;
      const isDocVideo = Boolean(docNode && String(docNode.mimetype || '').toLowerCase().includes('video/'));
      const isDocAudio = Boolean(docNode && String(docNode.mimetype || '').toLowerCase().includes('audio/'));
      const isDocImage = Boolean(
        docNode &&
          (String(docNode.mimetype || '').toLowerCase().includes('image/') ||
            /\.(png|jpe?g|webp)$/i.test(String(docNode.fileName || '')))
      );

      // Nothing provided at all -> show interactive usage guide
      if (!imageOrStickerNode && !videoNode && !audioNode && !isDocVideo && !isDocAudio && !isDocImage && !customTitleArg) {
        return extra.reply(
          `╭━━━〔 🔊 *AUDIO STICKER MAKER* 〕━━━┈⊷\n` +
          `┃ Create playable WhatsApp Audio Stickers!\n` +
          `╰━━━━━━━━━━━━━━━━━━━━┈⊷\n\n` +
          `📌 *How to Use:*\n` +
          `1️⃣ *From Video:* Reply to any video with *${p}audiosticker [title]*\n` +
          `2️⃣ *Sticker/Photo + Voice:* Reply to a sticker or image with *${p}audiosticker Salam dosto!*\n` +
          `3️⃣ *Sticker/Photo + Audio File:* First reply to a sticker/photo with *${p}audiosticker*, then reply to any audio/voice note with *${p}audiosticker*\n` +
          `4️⃣ *Text Only:* Type *${p}audiosticker Assalam o Alaikum*`
        );
      }

      const downloadTargetBuffer = async () => {
        const buf = await downloadMediaMessage(
          targetMsg,
          'buffer',
          {},
          { logger: undefined, reuploadRequest: sock.updateMediaMessage }
        );
        if (!buf || !Buffer.isBuffer(buf) || buf.length === 0) {
          throw new Error('Could not download replied media.');
        }
        if (buf.length > MAX_INPUT_BYTES) {
          throw new Error('Media is too large (max 35 MB).');
        }
        return buf;
      };

      const bin = resolveFfmpegBin();
      const botTitle = customTitleArg
        ? customTitleArg.slice(0, 48)
        : `${extra?.pushName || 'Audio'} Sticker`;
      const packSubtitle = `${extra?.botName || config.packname || 'ALI-MD BOT'} • Audio Sticker`;

      let finalAudioOgg = null;
      let finalThumbJpg = null;

      // Case 1: Sticker / Image replied
      if (imageOrStickerNode || isDocImage) {
        const mediaBuf = await downloadTargetBuffer();
        const thumbJpg = await normalizeArtworkToJpeg(mediaBuf);

        // If user didn't pass TTS text, stash the sticker/image so they can reply to an audio next
        if (!customTitleArg) {
          setStashedArtwork(stashKey, thumbJpg);
          return extra.reply(
            `✅ *Sticker / Artwork Saved!*\n\n` +
            `🎧 Now reply to any *Audio / Voice Note* with *${p}audiosticker* (optional title) to combine them!\n` +
            `💡 Or reply to a sticker with text like *${p}audiosticker Salam dosto!* to auto-generate voice.`
          );
        }

        // Generate TTS voice paired with the replied sticker/image
        try { await extra.react('🎙️'); } catch {}
        const { text: ttsText, lang } = parseTtsInput(args);
        const mp3Buf = await generateSpeech(ttsText || customTitleArg, lang);
        finalAudioOgg = await toPTT(mp3Buf, 'mp3');
        finalThumbJpg = thumbJpg;
      }
      // Case 2: Video replied -> extract Opus PTT audio + square thumbnail frame
      else if (videoNode || isDocVideo) {
        try { await extra.react('🎬'); } catch {}
        const videoBuf = await downloadTargetBuffer();
        const inVid = path.join(tempDir, `astk_in_${stamp}.mp4`);
        const outOgg = path.join(tempDir, `astk_out_${stamp}.ogg`);
        const outFrame = path.join(tempDir, `astk_frame_${stamp}.jpg`);
        tempFiles.push(inVid, outOgg, outFrame);
        fs.writeFileSync(inVid, videoBuf);

        try {
          await execFileAsync(bin, [
            '-y',
            '-i',
            inVid,
            '-vn',
            '-t',
            '35',
            '-c:a',
            'libopus',
            '-b:a',
            '64k',
            '-ar',
            '48000',
            '-ac',
            '1',
            '-f',
            'ogg',
            outOgg,
          ]);
        } catch (audioErr) {
          throw new Error('This video does not contain a valid audio track.');
        }

        await execFileAsync(bin, [
          '-y',
          '-i',
          inVid,
          '-frames:v',
          '1',
          '-q:v',
          '2',
          outFrame,
        ]);

        finalAudioOgg = fs.readFileSync(outOgg);
        finalThumbJpg = await normalizeArtworkToJpeg(fs.readFileSync(outFrame));
      }
      // Case 3: Audio / Voice note replied -> convert to Opus PTT + pair with stashed artwork or cover card
      else if (audioNode || isDocAudio) {
        try { await extra.react('🎵'); } catch {}
        const audBuf = await downloadTargetBuffer();
        const inAud = path.join(tempDir, `astk_aud_${stamp}`);
        const outOgg = path.join(tempDir, `astk_aud_out_${stamp}.ogg`);
        tempFiles.push(inAud, outOgg);
        fs.writeFileSync(inAud, audBuf);

        await execFileAsync(bin, [
          '-y',
          '-i',
          inAud,
          '-vn',
          '-t',
          '45',
          '-c:a',
          'libopus',
          '-b:a',
          '64k',
          '-ar',
          '48000',
          '-ac',
          '1',
          '-f',
          'ogg',
          outOgg,
        ]);

        finalAudioOgg = fs.readFileSync(outOgg);
        const stashedThumb = getStashedArtwork(stashKey);
        finalThumbJpg = stashedThumb || (await generateDefaultStickerCover(botTitle, packSubtitle));
      }
      // Case 4: Text only -> TTS speech + generated cover artwork
      else {
        try { await extra.react('🎙️'); } catch {}
        const { text: ttsText, lang } = parseTtsInput(args);
        const mp3Buf = await generateSpeech(ttsText || customTitleArg, lang);
        finalAudioOgg = await toPTT(mp3Buf, 'mp3');
        finalThumbJpg = await generateDefaultStickerCover(ttsText || customTitleArg, packSubtitle);
      }

      if (!finalAudioOgg || finalAudioOgg.length === 0) {
        throw new Error('Generated audio sticker buffer is empty.');
      }

      await sock.sendMessage(
        chatId,
        {
          audio: finalAudioOgg,
          mimetype: 'audio/ogg; codecs=opus',
          ptt: true,
          contextInfo: {
            externalAdReply: {
              title: botTitle,
              body: packSubtitle,
              mediaType: 1,
              renderLargerThumbnail: true,
              showAdAttribution: false,
              sourceType: 'audio-sticker',
              thumbnail: finalThumbJpg,
            },
          },
        },
        { quoted: msg }
      );

      try { await extra.react('✅'); } catch {}
    } catch (error) {
      console.error('AudioSticker error:', error);
      try { await extra.react('❌'); } catch {}
      await extra.reply(`❌ Failed to create audio sticker: ${error.message || 'Invalid media'}`);
    } finally {
      tempFiles.forEach((f) => deleteTempFile(f));
    }
  },
};
