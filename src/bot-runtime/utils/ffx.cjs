const fs = require('fs');
const { execFile } = require('child_process');
const ffmpegPath = require('ffmpeg-static');
const { downloadContentFromMessage } = require('../lib/baileysBridge.cjs');
const { createTempFile, deleteTempFile } = require('./tempManager.cjs');

function unwrap(raw) {
  let m = raw;
  for (let i = 0; i < 6 && m; i++) {
    if (m.ephemeralMessage?.message) m = m.ephemeralMessage.message;
    else if (m.viewOnceMessage?.message) m = m.viewOnceMessage.message;
    else if (m.viewOnceMessageV2?.message) m = m.viewOnceMessageV2.message;
    else if (m.documentWithCaptionMessage?.message) m = m.documentWithCaptionMessage.message;
    else break;
  }
  return m;
}

function extOf(mime, fallback = 'bin') {
  const m = String(mime || '').toLowerCase();
  if (m.includes('png')) return 'png';
  if (m.includes('webp')) return 'webp';
  if (m.includes('jpeg') || m.includes('jpg')) return 'jpg';
  if (m.includes('gif')) return 'gif';
  if (m.includes('mp4')) return 'mp4';
  if (m.includes('mpeg') || m.includes('mp3')) return 'mp3';
  if (m.includes('ogg') || m.includes('opus')) return 'ogg';
  if (m.includes('wav')) return 'wav';
  if (fallback === 'image') return 'jpg';
  if (fallback === 'video') return 'mp4';
  if (fallback === 'audio') return 'mp3';
  return fallback;
}

async function getMedia(sock, msg, allowedTypes = ['image', 'video', 'audio', 'sticker']) {
  const own = unwrap(msg?.message);
  const ctx =
    own?.extendedTextMessage?.contextInfo ||
    own?.imageMessage?.contextInfo ||
    own?.videoMessage?.contextInfo;
  const quoted = unwrap(ctx?.quotedMessage);

  const sources = [quoted, own].filter(Boolean);
  for (const src of sources) {
    if (allowedTypes.includes('image') && src.imageMessage) {
      const stream = await downloadContentFromMessage(src.imageMessage, 'image');
      const chunks = [];
      for await (const c of stream) chunks.push(c);
      return { buf: Buffer.concat(chunks), mime: src.imageMessage.mimetype || 'image/jpeg', kind: 'image' };
    }
    if ((allowedTypes.includes('image') || allowedTypes.includes('sticker')) && src.stickerMessage) {
      const stream = await downloadContentFromMessage(src.stickerMessage, 'sticker');
      const chunks = [];
      for await (const c of stream) chunks.push(c);
      return { buf: Buffer.concat(chunks), mime: src.stickerMessage.mimetype || 'image/webp', kind: 'sticker' };
    }
    if (allowedTypes.includes('video') && src.videoMessage) {
      const stream = await downloadContentFromMessage(src.videoMessage, 'video');
      const chunks = [];
      for await (const c of stream) chunks.push(c);
      return { buf: Buffer.concat(chunks), mime: src.videoMessage.mimetype || 'video/mp4', kind: 'video' };
    }
    if (allowedTypes.includes('audio') && src.audioMessage) {
      const stream = await downloadContentFromMessage(src.audioMessage, 'audio');
      const chunks = [];
      for await (const c of stream) chunks.push(c);
      return { buf: Buffer.concat(chunks), mime: src.audioMessage.mimetype || 'audio/mpeg', kind: 'audio' };
    }
  }
  throw new Error(`Please reply to a ${allowedTypes.join('/')} message.`);
}

function run(buffer, inExt = 'bin', ffmpegArgs = [], outExt = 'bin') {
  return new Promise((resolve, reject) => {
    const bin = ffmpegPath || 'ffmpeg';
    const inFile = createTempFile(inExt);
    const outFile = createTempFile(outExt);
    try {
      fs.writeFileSync(inFile, buffer);
    } catch (e) {
      deleteTempFile(inFile);
      return reject(e);
    }

    const args = ['-y', '-i', inFile, ...(Array.isArray(ffmpegArgs) ? ffmpegArgs : []), outFile];
    execFile(bin, args, { timeout: 90000, maxBuffer: 25 * 1024 * 1024 }, (err) => {
      try {
        if (err) {
          return reject(new Error(err.message || 'FFmpeg processing failed'));
        }
        if (!fs.existsSync(outFile)) {
          return reject(new Error('FFmpeg produced no output file'));
        }
        const outBuf = fs.readFileSync(outFile);
        resolve(outBuf);
      } finally {
        deleteTempFile(inFile);
        deleteTempFile(outFile);
      }
    });
  });
}

module.exports = {
  getMedia,
  extOf,
  run,
};
