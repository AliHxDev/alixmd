const fs = require('fs');
const os = require('os');
const { execFile } = require('child_process');
const ffmpegPath = require('ffmpeg-static');
const { downloadContentFromMessage } = require('../lib/baileysBridge.cjs');
const { createTempFile, deleteTempFile } = require('./tempManager.cjs');

const MAX_MEDIA_INPUT_BYTES = 25 * 1024 * 1024;
const MAX_MEDIA_OUTPUT_BYTES = 25 * 1024 * 1024;

function isLowRamContainer() {
  const envMemMb = Number(process.env.WEB_MEMORY || process.env.MEMORY_LIMIT_MB || 0);
  if (envMemMb > 0) return envMemMb <= 640;
  if (process.env.DYNO) return true;
  return os.totalmem() <= 1024 * 1024 * 1024;
}

const MAX_CONCURRENT_FFMPEG = isLowRamContainer() ? 1 : 2;
let activeFfmpegJobs = 0;
const ffmpegQueue = [];

function acquireFfmpegSlot() {
  if (activeFfmpegJobs < MAX_CONCURRENT_FFMPEG) {
    activeFfmpegJobs++;
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    ffmpegQueue.push(() => {
      activeFfmpegJobs++;
      resolve();
    });
  });
}

function releaseFfmpegSlot() {
  activeFfmpegJobs = Math.max(0, activeFfmpegJobs - 1);
  if (activeFfmpegJobs < MAX_CONCURRENT_FFMPEG && ffmpegQueue.length > 0) {
    const next = ffmpegQueue.shift();
    if (next) next();
  }
}

function normalizeFfmpegArgs(ffmpegArgs = []) {
  const list = Array.isArray(ffmpegArgs) ? [...ffmpegArgs] : [];
  const hasThreads = list.some((a) => String(a || '').toLowerCase() === '-threads');
  if (!hasThreads) {
    return ['-threads', '1', ...list];
  }
  return list;
}

async function readStreamWithLimit(stream, maxBytes = MAX_MEDIA_INPUT_BYTES, label = 'media') {
  const chunks = [];
  let total = 0;
  for await (const c of stream) {
    const chunkBuf = Buffer.isBuffer(c) ? c : Buffer.from(c);
    total += chunkBuf.length;
    if (total > maxBytes) {
      if (typeof stream?.destroy === 'function') {
        try { stream.destroy(); } catch {}
      }
      const mb = Math.round(maxBytes / (1024 * 1024));
      throw new Error(`This ${label} is too large (max ${mb}MB allowed).`);
    }
    chunks.push(chunkBuf);
  }
  return Buffer.concat(chunks, total);
}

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
      const buf = await readStreamWithLimit(stream, MAX_MEDIA_INPUT_BYTES, 'image');
      return { buf, mime: src.imageMessage.mimetype || 'image/jpeg', kind: 'image' };
    }
    if ((allowedTypes.includes('image') || allowedTypes.includes('sticker')) && src.stickerMessage) {
      const stream = await downloadContentFromMessage(src.stickerMessage, 'sticker');
      const buf = await readStreamWithLimit(stream, MAX_MEDIA_INPUT_BYTES, 'sticker');
      return { buf, mime: src.stickerMessage.mimetype || 'image/webp', kind: 'sticker' };
    }
    if (allowedTypes.includes('video') && src.videoMessage) {
      const declaredBytes = Number(src.videoMessage.fileLength?.low ?? src.videoMessage.fileLength ?? 0);
      if (declaredBytes > MAX_MEDIA_INPUT_BYTES) {
        const mb = Math.round(MAX_MEDIA_INPUT_BYTES / (1024 * 1024));
        throw new Error(`This video is too large (max ${mb}MB allowed).`);
      }
      const stream = await downloadContentFromMessage(src.videoMessage, 'video');
      const buf = await readStreamWithLimit(stream, MAX_MEDIA_INPUT_BYTES, 'video');
      return { buf, mime: src.videoMessage.mimetype || 'video/mp4', kind: 'video' };
    }
    if (allowedTypes.includes('audio') && src.audioMessage) {
      const declaredBytes = Number(src.audioMessage.fileLength?.low ?? src.audioMessage.fileLength ?? 0);
      if (declaredBytes > MAX_MEDIA_INPUT_BYTES) {
        const mb = Math.round(MAX_MEDIA_INPUT_BYTES / (1024 * 1024));
        throw new Error(`This audio is too large (max ${mb}MB allowed).`);
      }
      const stream = await downloadContentFromMessage(src.audioMessage, 'audio');
      const buf = await readStreamWithLimit(stream, MAX_MEDIA_INPUT_BYTES, 'audio');
      return { buf, mime: src.audioMessage.mimetype || 'audio/mpeg', kind: 'audio' };
    }
  }
  throw new Error(`Please reply to a ${allowedTypes.join('/')} message.`);
}

async function run(buffer, inExt = 'bin', ffmpegArgs = [], outExt = 'bin') {
  if (buffer && buffer.length > MAX_MEDIA_INPUT_BYTES) {
    const mb = Math.round(MAX_MEDIA_INPUT_BYTES / (1024 * 1024));
    throw new Error(`Input media is too large (max ${mb}MB allowed).`);
  }

  await acquireFfmpegSlot();
  try {
    return await new Promise((resolve, reject) => {
      const bin = ffmpegPath || 'ffmpeg';
      const inFile = createTempFile(inExt);
      const outFile = createTempFile(outExt);
      try {
        fs.writeFileSync(inFile, buffer);
      } catch (e) {
        deleteTempFile(inFile);
        deleteTempFile(outFile);
        return reject(e);
      }

      const safeArgs = normalizeFfmpegArgs(ffmpegArgs);
      const args = ['-y', '-i', inFile, ...safeArgs, outFile];
      execFile(bin, args, { timeout: 60000, maxBuffer: 8 * 1024 * 1024 }, (err) => {
        try {
          if (err) {
            return reject(new Error(err.message || 'FFmpeg processing failed'));
          }
          if (!fs.existsSync(outFile)) {
            return reject(new Error('FFmpeg produced no output file'));
          }
          const stat = fs.statSync(outFile);
          if (stat.size > MAX_MEDIA_OUTPUT_BYTES) {
            const mb = Math.round(MAX_MEDIA_OUTPUT_BYTES / (1024 * 1024));
            return reject(new Error(`Processed output is too large (max ${mb}MB allowed).`));
          }
          const outBuf = fs.readFileSync(outFile);
          resolve(outBuf);
        } finally {
          deleteTempFile(inFile);
          deleteTempFile(outFile);
        }
      });
    });
  } finally {
    releaseFfmpegSlot();
  }
}

module.exports = {
  MAX_MEDIA_INPUT_BYTES,
  MAX_MEDIA_OUTPUT_BYTES,
  isLowRamContainer,
  normalizeFfmpegArgs,
  readStreamWithLimit,
  getMedia,
  extOf,
  run,
};
