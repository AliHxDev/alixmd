const axios = require('axios');
const https = require('https');
const ffx = require('./ffx.cjs');

const ipv4Agent = new https.Agent({ family: 4, keepAlive: true });
const MAX_CACHE_ITEMS = 48;
const mp4Cache = new Map();

function isMp4Buffer(buf) {
  return Buffer.isBuffer(buf) && buf.length >= 12 && buf.slice(4, 8).toString('ascii') === 'ftyp';
}

function isGifBuffer(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 6) return false;
  const header = buf.slice(0, 6).toString('ascii');
  return header === 'GIF87a' || header === 'GIF89a';
}

function isWebpBuffer(buf) {
  return (
    Buffer.isBuffer(buf) &&
    buf.length >= 12 &&
    buf.slice(0, 4).toString('ascii') === 'RIFF' &&
    buf.slice(8, 12).toString('ascii') === 'WEBP'
  );
}

function isJpegBuffer(buf) {
  return Buffer.isBuffer(buf) && buf.length >= 4 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
}

function isPngBuffer(buf) {
  return (
    Buffer.isBuffer(buf) &&
    buf.length >= 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47
  );
}

function detectMediaKind(buf, contentType = '', url = '') {
  if (!Buffer.isBuffer(buf) || buf.length < 32) return null;
  if (isMp4Buffer(buf)) return { kind: 'mp4', ext: 'mp4', mime: 'video/mp4' };
  if (isGifBuffer(buf)) return { kind: 'gif', ext: 'gif', mime: 'image/gif' };
  if (isWebpBuffer(buf)) return { kind: 'webp', ext: 'webp', mime: 'image/webp' };
  if (isJpegBuffer(buf)) return { kind: 'image', ext: 'jpg', mime: 'image/jpeg' };
  if (isPngBuffer(buf)) return { kind: 'image', ext: 'png', mime: 'image/png' };

  const ct = String(contentType || '').toLowerCase();
  const u = String(url || '').toLowerCase();
  if (ct.includes('video/mp4') || /\.mp4(\?|$)/.test(u)) return { kind: 'mp4', ext: 'mp4', mime: 'video/mp4' };
  if (ct.includes('image/gif') || /\.gif(\?|$)/.test(u)) return { kind: 'gif', ext: 'gif', mime: 'image/gif' };
  if (ct.includes('image/jpeg') || ct.includes('image/jpg')) return { kind: 'image', ext: 'jpg', mime: 'image/jpeg' };
  if (ct.includes('image/png')) return { kind: 'image', ext: 'png', mime: 'image/png' };
  return null;
}

function getCachedMp4(url) {
  const hit = mp4Cache.get(url);
  if (!hit) return null;
  // Refresh LRU recency
  mp4Cache.delete(url);
  mp4Cache.set(url, hit);
  return hit;
}

function setCachedMp4(url, buf) {
  if (!url || !Buffer.isBuffer(buf) || buf.length < 128) return;
  if (mp4Cache.size >= MAX_CACHE_ITEMS) {
    const oldest = mp4Cache.keys().next().value;
    if (oldest) mp4Cache.delete(oldest);
  }
  mp4Cache.set(url, buf);
}

/**
 * Converts a GIF/WebP/video buffer to a WhatsApp-compatible H.264 baseline MP4
 * (yuv420p, even dimensions, +faststart, no audio track) so `gifPlayback: true`
 * opens and auto-loops cleanly on Android, iOS, and WhatsApp Web.
 */
async function convertGifBufferToMp4(buffer, inputExt = 'gif') {
  if (!Buffer.isBuffer(buffer) || buffer.length < 32) {
    throw new Error('Empty GIF buffer');
  }
  const mp4 = await ffx.run(
    buffer,
    inputExt,
    [
      '-an',
      '-movflags',
      '+faststart',
      '-c:v',
      'libx264',
      '-profile:v',
      'baseline',
      '-level',
      '3.0',
      '-pix_fmt',
      'yuv420p',
      '-vf',
      'scale=trunc(iw/2)*2:trunc(ih/2)*2',
      '-preset',
      'veryfast',
      '-crf',
      '26',
      '-r',
      '20',
      '-f',
      'mp4',
    ],
    'mp4'
  );
  if (!isMp4Buffer(mp4)) {
    throw new Error('Converted output is not a valid MP4');
  }
  return mp4;
}

/**
 * Downloads a reaction GIF/MP4/image URL and returns a WhatsApp-ready media payload:
 * - `{ kind: 'video', buffer, mimetype: 'video/mp4', gifPlayback: true }` for GIF/MP4
 * - `{ kind: 'image', buffer, mimetype }` for static JPG/PNG
 * Never returns raw GIF bytes as video!
 */
async function fetchPlayableGifMedia(urlOrCandidates, options = {}) {
  const candidates = Array.isArray(urlOrCandidates)
    ? urlOrCandidates.filter(Boolean)
    : urlOrCandidates
    ? [urlOrCandidates]
    : [];

  const timeoutMs = Number(options.timeoutMs || 14000);
  const fetcher = typeof options.fetchBuffer === 'function' ? options.fetchBuffer : null;
  const converter = typeof options.convertToMp4 === 'function' ? options.convertToMp4 : convertGifBufferToMp4;

  let lastErr = null;
  for (const item of candidates) {
    let url = '';
    try {
      url = typeof item === 'function' ? await item() : String(item || '').trim();
      if (!url || !/^https?:\/\//i.test(url)) continue;

      if (!fetcher) {
        const cached = getCachedMp4(url);
        if (cached) {
          return {
            kind: 'video',
            buffer: cached,
            mimetype: 'video/mp4',
            gifPlayback: true,
            url,
          };
        }
      }

      let buf;
      let contentType = '';
      if (fetcher) {
        const out = await fetcher(url);
        buf = Buffer.isBuffer(out) ? out : Buffer.from(out?.data || out || '');
        contentType = out?.contentType || '';
      } else {
        const res = await axios.get(url, {
          responseType: 'arraybuffer',
          timeout: timeoutMs,
          maxContentLength: 20 * 1024 * 1024,
          httpsAgent: ipv4Agent,
          headers: {
            'User-Agent':
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0.0.0 Safari/537.36',
            Accept: 'video/mp4,image/gif,image/webp,image/*,*/*;q=0.8',
          },
        });
        buf = Buffer.from(res.data || '');
        contentType = String(res.headers?.['content-type'] || '');
      }

      const detected = detectMediaKind(buf, contentType, url);
      if (!detected) {
        lastErr = new Error('Unsupported or empty reaction media');
        continue;
      }

      if (detected.kind === 'mp4') {
        if (!fetcher) setCachedMp4(url, buf);
        return {
          kind: 'video',
          buffer: buf,
          mimetype: 'video/mp4',
          gifPlayback: true,
          url,
        };
      }

      if (detected.kind === 'gif' || detected.kind === 'webp') {
        const mp4Buf = await converter(buf, detected.ext);
        if (!fetcher) setCachedMp4(url, mp4Buf);
        return {
          kind: 'video',
          buffer: mp4Buf,
          mimetype: 'video/mp4',
          gifPlayback: true,
          url,
        };
      }

      if (detected.kind === 'image') {
        return {
          kind: 'image',
          buffer: buf,
          mimetype: detected.mime,
          gifPlayback: false,
          url,
        };
      }
    } catch (err) {
      lastErr = err;
    }
  }

  throw lastErr || new Error('Could not fetch playable GIF media');
}

function buildBaileysGifMessage(media, caption, mentions = []) {
  const base = media.kind === 'video'
    ? {
        video: media.buffer,
        mimetype: 'video/mp4',
        gifPlayback: true,
        caption,
      }
    : {
        image: media.buffer,
        mimetype: media.mimetype || 'image/jpeg',
        caption,
      };
  if (Array.isArray(mentions) && mentions.length > 0) {
    base.mentions = mentions;
  }
  return base;
}

function clearGifMp4Cache() {
  mp4Cache.clear();
}

module.exports = {
  isMp4Buffer,
  isGifBuffer,
  isWebpBuffer,
  isJpegBuffer,
  isPngBuffer,
  detectMediaKind,
  convertGifBufferToMp4,
  fetchPlayableGifMedia,
  buildBaileysGifMessage,
  clearGifMp4Cache,
};
