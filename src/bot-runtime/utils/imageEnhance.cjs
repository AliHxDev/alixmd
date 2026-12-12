'use strict';

const axios = require('axios');
const sharp = require('sharp');
const { downloadContentFromMessage } = require('../lib/baileysBridge.cjs');
const { runHeavy } = require('./runLimiter.cjs');

// Keep libvips memory bounded on 512MB Heroku dynos
try {
  sharp.cache(false);
  sharp.concurrency(1);
} catch {}

const MAX_INPUT_BYTES = 15 * 1024 * 1024;
const MAX_OUTPUT_EDGE = 2048;
const MAX_PASSTHROUGH_EDGE = 2400;

function unwrapContainer(raw) {
  let m = raw;
  for (let i = 0; i < 8 && m && typeof m === 'object'; i++) {
    if (m.ephemeralMessage?.message) m = m.ephemeralMessage.message;
    else if (m.viewOnceMessage?.message) m = m.viewOnceMessage.message;
    else if (m.viewOnceMessageV2?.message) m = m.viewOnceMessageV2.message;
    else if (m.viewOnceMessageV2Extension?.message) m = m.viewOnceMessageV2Extension.message;
    else if (m.documentWithCaptionMessage?.message) m = m.documentWithCaptionMessage.message;
    else if (m.deviceSentMessage?.message) m = m.deviceSentMessage.message;
    else if (m.editedMessage?.message) m = m.editedMessage.message;
    else break;
  }
  return m;
}

function getContextInfo(content) {
  if (!content || typeof content !== 'object') return null;
  for (const key of [
    'extendedTextMessage',
    'imageMessage',
    'videoMessage',
    'documentMessage',
    'stickerMessage',
    'audioMessage',
    'buttonsResponseMessage',
    'templateButtonReplyMessage',
  ]) {
    if (content[key]?.contextInfo) {
      return content[key].contextInfo;
    }
  }
  return null;
}

function pickImageMediaNode(container) {
  const unwrapped = unwrapContainer(container);
  if (!unwrapped || typeof unwrapped !== 'object') return null;

  if (unwrapped.imageMessage) {
    return { streamType: 'image', mediaNode: unwrapped.imageMessage, sourceType: 'image' };
  }
  if (unwrapped.stickerMessage) {
    return { streamType: 'sticker', mediaNode: unwrapped.stickerMessage, sourceType: 'sticker' };
  }
  if (unwrapped.documentMessage) {
    const doc = unwrapped.documentMessage;
    const mime = String(doc.mimetype || '').toLowerCase();
    const fname = String(doc.fileName || doc.title || '').toLowerCase();
    if (
      mime.startsWith('image/') ||
      /\.(jpe?g|png|webp|bmp|tiff?|avif)$/i.test(fname)
    ) {
      return { streamType: 'document', mediaNode: doc, sourceType: 'document' };
    }
  }
  return null;
}

async function downloadMediaNodeBuffer(mediaNode, streamType) {
  if (!mediaNode) return null;
  try {
    const stream = await downloadContentFromMessage(mediaNode, streamType);
    const chunks = [];
    for await (const chunk of stream) {
      chunks.push(chunk);
    }
    const buf = Buffer.concat(chunks);
    if (buf.length > 0) return buf;
  } catch (err) {
    // Fallback to jpegThumbnail if WhatsApp withheld media keys/URL on web/view-once
    if (mediaNode.jpegThumbnail) {
      const thumb = Buffer.isBuffer(mediaNode.jpegThumbnail)
        ? mediaNode.jpegThumbnail
        : Buffer.from(mediaNode.jpegThumbnail, 'base64');
      if (thumb.length > 0) return thumb;
    }
    throw err;
  }
  return null;
}

function extractHttpImageUrl(argsOrText) {
  const raw = Array.isArray(argsOrText)
    ? argsOrText.join(' ')
    : String(argsOrText || '');
  const match = raw.match(/https?:\/\/[^\s"'<>]+/i);
  return match ? match[0] : '';
}

/**
 * Resolves an input image Buffer from:
 * 1. Quoted/replied message (image, viewOnce image, ephemeral image, image document, or sticker)
 * 2. Direct captioned message (`msg.message`)
 * 3. `extra.quoted` adapter wrapper
 * 4. Optional `https://...` URL argument
 */
async function extractImageInput(msg, extra = {}, argsOrText = '') {
  const unwrappedMsg = unwrapContainer(msg?.message);
  const ctxInfo = getContextInfo(unwrappedMsg);

  // 1. Check quoted message inside msg.message
  if (ctxInfo?.quotedMessage) {
    const pickedQuoted = pickImageMediaNode(ctxInfo.quotedMessage);
    if (pickedQuoted) {
      const buf = await downloadMediaNodeBuffer(pickedQuoted.mediaNode, pickedQuoted.streamType);
      if (buf && buf.length > 0) {
        return { buffer: buf, sourceType: pickedQuoted.sourceType };
      }
    }
  }

  // 2. Check adapter's extra.quoted wrapper if caller didn't pass standard Baileys contextInfo
  const qAdapter = extra?.quoted || msg?.quoted;
  if (qAdapter) {
    const adapterPicked =
      pickImageMediaNode(qAdapter.message || qAdapter.quotedMessage || qAdapter) ||
      (() => {
        const mime = String(qAdapter.mimetype || qAdapter.msg?.mimetype || '').toLowerCase();
        if (mime.startsWith('image/') || mime.includes('webp') || qAdapter.mtype === 'sticker') {
          return {
            adapterOnly: true,
            sourceType: qAdapter.mtype === 'sticker' ? 'sticker' : 'image',
          };
        }
        return null;
      })();

    if (adapterPicked) {
      if (typeof qAdapter.download === 'function') {
        const buf = await qAdapter.download();
        if (buf && buf.length > 0) {
          return { buffer: buf, sourceType: adapterPicked.sourceType };
        }
      }
      if (adapterPicked.mediaNode) {
        const buf = await downloadMediaNodeBuffer(adapterPicked.mediaNode, adapterPicked.streamType);
        if (buf && buf.length > 0) {
          return { buffer: buf, sourceType: adapterPicked.sourceType };
        }
      }
    }
  }

  // 3. Check direct message itself (when user sends an image WITH caption .remini / .hd / .enhance)
  const pickedSelf = pickImageMediaNode(unwrappedMsg);
  if (pickedSelf) {
    const buf = await downloadMediaNodeBuffer(pickedSelf.mediaNode, pickedSelf.streamType);
    if (buf && buf.length > 0) {
      return { buffer: buf, sourceType: pickedSelf.sourceType };
    }
  }

  // 4. Optional HTTP/HTTPS image URL passed in args/text
  const targetUrl = extractHttpImageUrl(argsOrText || extra?.q || '');
  if (targetUrl) {
    const res = await axios.get(targetUrl, {
      responseType: 'arraybuffer',
      timeout: 15000,
      maxContentLength: MAX_INPUT_BYTES,
      maxBodyLength: MAX_INPUT_BYTES,
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0.0.0 Safari/537.36',
        Accept: 'image/*,*/*;q=0.8',
      },
    });
    const ct = String(res.headers?.['content-type'] || '').toLowerCase();
    const buf = Buffer.from(res.data);
    if (!buf.length || (ct && !ct.startsWith('image/') && !ct.includes('octet-stream'))) {
      throw new Error('The provided URL did not return a valid image.');
    }
    return { buffer: buf, sourceType: 'url' };
  }

  return null;
}

/**
 * Fast, zero-dependency-failure local HD / Remini / HDR enhancement engine using Sharp (Lanczos3).
 * Caps output edge to stay safely inside 512MB Heroku dyno memory.
 */
async function enhanceImageBuffer(inputBuffer, mode = 'remini') {
  if (!Buffer.isBuffer(inputBuffer) || inputBuffer.length === 0) {
    throw new Error('Empty image buffer.');
  }
  if (inputBuffer.length > MAX_INPUT_BYTES) {
    throw new Error('Image is too large (max 15 MB).');
  }

  return runHeavy(async () => {
    const normalizedMode = String(mode || 'remini').toLowerCase();
    const isHdrMode = normalizedMode === 'hd' || normalizedMode === 'hdr';

    // Decode page 0 only so animated WebP stickers do not balloon memory
    const baseProbe = sharp(inputBuffer, { pages: 1, limitInputPixels: 40_000_000 }).rotate();
    const meta = await baseProbe.metadata();
    const origW = Number(meta.width || 0);
    const origH = Number(meta.pageHeight || meta.height || 0);
    if (!origW || !origH) {
      throw new Error('Unsupported or corrupted image format.');
    }

    const maxEdge = Math.max(origW, origH);
    let targetW = origW;
    let targetH = origH;

    if (maxEdge < 600) {
      const factor = Math.min(3, MAX_OUTPUT_EDGE / maxEdge);
      targetW = Math.round(origW * factor);
      targetH = Math.round(origH * factor);
    } else if (maxEdge < 1400) {
      const factor = Math.min(2, MAX_OUTPUT_EDGE / maxEdge);
      targetW = Math.round(origW * factor);
      targetH = Math.round(origH * factor);
    } else if (maxEdge < MAX_OUTPUT_EDGE) {
      const factor = Math.min(1.35, MAX_OUTPUT_EDGE / maxEdge);
      targetW = Math.round(origW * factor);
      targetH = Math.round(origH * factor);
    } else if (maxEdge > MAX_PASSTHROUGH_EDGE) {
      const factor = MAX_PASSTHROUGH_EDGE / maxEdge;
      targetW = Math.round(origW * factor);
      targetH = Math.round(origH * factor);
    }

    let pipeline = sharp(inputBuffer, { pages: 1, limitInputPixels: 40_000_000 }).rotate();

    if (meta.hasAlpha) {
      pipeline = pipeline.flatten({ background: '#ffffff' });
    }

    // Light JPEG block denoising on small/low-res compressed WhatsApp photos before upscaling
    if (maxEdge < 750) {
      pipeline = pipeline.median(3);
    }

    if (targetW !== origW || targetH !== origH) {
      pipeline = pipeline.resize({
        width: targetW,
        height: targetH,
        fit: 'fill',
        kernel: sharp.kernel.lanczos3,
      });
    }

    if (isHdrMode) {
      pipeline = pipeline
        .normalize({ lower: 1, upper: 99 })
        .gamma(1.06)
        .modulate({ brightness: 1.02, saturation: 1.15 })
        .sharpen({ sigma: 1.45, m1: 1.0, m2: 1.9, x1: 2.0, y2: 10.0, y3: 18.0 });
    } else {
      pipeline = pipeline
        .normalize({ lower: 1, upper: 99 })
        .modulate({ brightness: 1.03, saturation: 1.11 })
        .sharpen({ sigma: 1.35, m1: 0.9, m2: 1.75, x1: 2.0, y2: 10.0, y3: 16.0 });
    }

    const { data, info } = await pipeline
      .jpeg({
        quality: 94,
        progressive: true,
        chromaSubsampling: '4:4:4',
      })
      .toBuffer({ resolveWithObject: true });

    return {
      buffer: data,
      originalWidth: origW,
      originalHeight: origH,
      width: info.width || targetW,
      height: info.height || targetH,
    };
  });
}

module.exports = {
  extractImageInput,
  enhanceImageBuffer,
  unwrapContainer,
};
