const fs = require('fs');
const os = require('os');
const path = require('path');

const INLINE_VIDEO_LIMIT_BYTES = 90 * 1024 * 1024;
const MAX_VIDEO_DOCUMENT_BYTES = 1900 * 1024 * 1024; // 1.9 GB (WhatsApp document limit is 2 GB)
const LONG_VIDEO_THRESHOLD_SECONDS = 20 * 60; // 20+ minutes (covers 1-hour+ videos)
const DEFAULT_STALL_TIMEOUT_MS = 35_000; // Abort only if zero bytes arrive for 35s
const DEFAULT_MAX_STREAM_MS = 10 * 60 * 1000; // Up to 10 min total for 1-2 hour videos

/**
 * Parses YouTube duration strings ("1:04:12", "59:30", "3600") or numeric seconds into seconds.
 */
function parseDurationToSeconds(durationInput) {
  if (typeof durationInput === 'number' && Number.isFinite(durationInput) && durationInput >= 0) {
    return Math.floor(durationInput);
  }
  const raw = String(durationInput || '').trim();
  if (!raw) return 0;
  if (/^\d+$/.test(raw)) {
    return parseInt(raw, 10) || 0;
  }
  const parts = raw.split(':').map((p) => parseInt(p.trim(), 10));
  if (parts.some((n) => !Number.isFinite(n) || n < 0)) return 0;
  if (parts.length === 3) {
    return parts[0] * 3600 + parts[1] * 60 + parts[2];
  }
  if (parts.length === 2) {
    return parts[0] * 60 + parts[1];
  }
  return parts[0] || 0;
}

/**
 * Returns true if the video duration is >= 20 minutes (e.g. 1-hour podcasts, lectures, movies).
 */
function isLongYouTubeVideo(durationInput) {
  return parseDurationToSeconds(durationInput) >= LONG_VIDEO_THRESHOLD_SECONDS;
}

/**
 * Picks optimal MP4 quality keys for a video based on its duration.
 * Long videos (20m–3h+) strongly prefer 360p/240p progressive MP4 so file size stays compact
 * (~120–250 MB for 1 hour) and downloads/uploads quickly without hitting timeouts or RAM limits.
 */
function selectPreferredVideoQualities(durationInput) {
  if (isLongYouTubeVideo(durationInput)) {
    return ['360', '240', '480', '144', '720'];
  }
  return ['360', '480', '720', '240'];
}

/**
 * Returns a generous upstream resolve timeout for long videos while keeping normal videos snappy.
 */
function getVideoResolveTimeoutMs(durationInput, baseMs = 9000) {
  const secs = parseDurationToSeconds(durationInput);
  if (secs >= 3000) return Math.max(baseMs, 24000); // ~50m+ / 1hr+
  if (secs >= LONG_VIDEO_THRESHOLD_SECONDS) return Math.max(baseMs, 18000);
  return baseMs;
}

/**
 * Checks whether the leading bytes + Content-Type header look like a real binary video
 * (MP4/MOV `ftyp`, MKV/WebM EBML, FLV, AVI/RIFF, MPEG-TS, or video/* MIME) and NOT HTML/JSON.
 */
function isLikelyHtmlOrJsonHead(buf, contentType) {
  const ct = String(contentType || '').toLowerCase();
  if (ct.includes('text/html') || ct.includes('application/json') || ct.includes('text/plain')) {
    return true;
  }
  if (!Buffer.isBuffer(buf) || buf.length < 12) return false;
  const head = buf.slice(0, 64).toString('utf8').trimStart().toLowerCase();
  return (
    head.startsWith('<!doctype') ||
    head.startsWith('<html') ||
    head.startsWith('<?xml') ||
    head.startsWith('{') ||
    head.startsWith('[')
  );
}

function looksLikeVideoHeader(buf, contentType) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return false;
  if (isLikelyHtmlOrJsonHead(buf, contentType)) return false;
  // MP4 / MOV / M4V ISO BMFF box (`....ftyp`)
  if (buf.length >= 8 && buf.slice(4, 8).toString('ascii') === 'ftyp') return true;
  // WebM / MKV EBML header
  if (buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) return true;
  // FLV
  if (buf[0] === 0x46 && buf[1] === 0x4c && buf[2] === 0x56) return true;
  // AVI / RIFF
  if (buf.slice(0, 4).toString('ascii') === 'RIFF') return true;
  // MPEG-TS sync byte
  if (buf[0] === 0x47 && buf.length >= 189 && buf[188] === 0x47) return true;
  // Content-Type fallback when server serves binary video stream
  if (String(contentType || '').toLowerCase().includes('video/')) return true;
  return false;
}

/**
 * Streams an HTTP video Readable stream directly to a temporary MP4 file on disk
 * with near-zero heap memory usage (~1-2 MB even for 1-hour 300MB+ videos).
 *
 * - Validates magic bytes on the very first chunk so HTML/JSON error pages fail in <200ms
 * - Uses an inactivity/stall timeout (aborts only if zero bytes arrive for `stallTimeoutMs`)
 * - Enforces `maxBytes` live while streaming so runaway responses cannot fill disk
 * - Cleans up partial temp files automatically on any error
 */
function streamVideoToTempFile(readableStream, contentType, options = {}) {
  const tempDir = options.tempDir || path.join(os.tmpdir(), 'cmd_tmp');
  const maxBytes = Number.isFinite(options.maxBytes) ? options.maxBytes : MAX_VIDEO_DOCUMENT_BYTES;
  const minBytes = Number.isFinite(options.minBytes) ? options.minBytes : 4096;
  const stallTimeoutMs = Number.isFinite(options.stallTimeoutMs) ? options.stallTimeoutMs : DEFAULT_STALL_TIMEOUT_MS;
  const maxTotalMs = Number.isFinite(options.maxTotalMs) ? options.maxTotalMs : DEFAULT_MAX_STREAM_MS;

  if (!fs.existsSync(tempDir)) {
    fs.mkdirSync(tempDir, { recursive: true });
  }

  const stamp = `${Date.now()}_${Math.random().toString(16).slice(2, 10)}`;
  const filePath = path.join(tempDir, `yt_vid_${stamp}.mp4`);

  return new Promise((resolve, reject) => {
    let settled = false;
    let bytesWritten = 0;
    let headerChecked = false;
    let headChunks = [];
    let headLen = 0;

    const writeStream = fs.createWriteStream(filePath);
    let stallTimer = null;
    let totalTimer = null;

    const safeUnlink = () => {
      try {
        if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
      } catch {}
    };

    const clearTimers = () => {
      if (stallTimer) {
        clearTimeout(stallTimer);
        stallTimer = null;
      }
      if (totalTimer) {
        clearTimeout(totalTimer);
        totalTimer = null;
      }
    };

    const fail = (err) => {
      if (settled) return;
      settled = true;
      clearTimers();
      try {
        if (typeof readableStream.destroy === 'function') readableStream.destroy();
      } catch {}
      try {
        writeStream.destroy();
      } catch {}
      safeUnlink();
      reject(err instanceof Error ? err : new Error(String(err)));
    };

    const resetStallTimer = () => {
      if (stallTimer) clearTimeout(stallTimer);
      stallTimer = setTimeout(() => {
        fail(new Error('Video stream stalled (no data received from upstream server)'));
      }, stallTimeoutMs);
    };

    totalTimer = setTimeout(() => {
      fail(new Error('Video download exceeded maximum time limit'));
    }, maxTotalMs);
    resetStallTimer();

    readableStream.on('data', (chunk) => {
      if (settled) return;
      const bufChunk = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      if (!bufChunk.length) return;

      resetStallTimer();
      bytesWritten += bufChunk.length;

      if (bytesWritten > maxBytes) {
        fail(new Error('Video file exceeds WhatsApp 1.9 GB upload limit. Please use trim or a shorter link.'));
        return;
      }

      if (!headerChecked) {
        headChunks.push(bufChunk);
        headLen += bufChunk.length;
        if (headLen >= 64) {
          headerChecked = true;
          const headBuf = Buffer.concat(headChunks, Math.min(headLen, 256));
          headChunks = [];
          if (!looksLikeVideoHeader(headBuf, contentType)) {
            fail(new Error('Upstream returned invalid or empty video stream'));
            return;
          }
        }
      }
    });

    readableStream.on('error', (err) => fail(err));
    writeStream.on('error', (err) => fail(err));

    writeStream.on('finish', () => {
      if (settled) return;
      clearTimers();

      if (!headerChecked && headChunks.length > 0) {
        const headBuf = Buffer.concat(headChunks);
        headChunks = [];
        if (!looksLikeVideoHeader(headBuf, contentType)) {
          fail(new Error('Upstream returned invalid or empty video stream'));
          return;
        }
      }

      if (bytesWritten < minBytes) {
        fail(new Error('Upstream returned invalid or empty video stream'));
        return;
      }

      settled = true;
      resolve({
        filePath,
        sizeBytes: bytesWritten,
        cleanup: safeUnlink,
      });
    });

    readableStream.pipe(writeStream);
  });
}

module.exports = {
  INLINE_VIDEO_LIMIT_BYTES,
  MAX_VIDEO_DOCUMENT_BYTES,
  LONG_VIDEO_THRESHOLD_SECONDS,
  parseDurationToSeconds,
  isLongYouTubeVideo,
  selectPreferredVideoQualities,
  getVideoResolveTimeoutMs,
  isLikelyHtmlOrJsonHead,
  looksLikeVideoHeader,
  streamVideoToTempFile,
};
