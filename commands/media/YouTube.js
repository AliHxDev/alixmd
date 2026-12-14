/**
 * YouTube Downloader Plugin – Lightweight API
 * Uses:
 *   - https://backend1.tioo.eu.org/YouTube?url=<url> for direct download
 *   - https://backend1.tioo.eu.org/yts?q=<query> for search
 */

const axios = require('axios');
const https = require('https');
const yts = require('yt-search');
const config = require('../../config');
const {
  resolveTiooYoutube,
  extractYouTubeId,
  normalizeYouTubeUrl,
} = require('../../utils/ytFallbackAxios');
const {
  INLINE_VIDEO_LIMIT_BYTES,
  MAX_VIDEO_DOCUMENT_BYTES,
  parseDurationToSeconds,
  streamVideoToTempFile,
} = require('../../utils/ytVideoUtils');

const ipv4HttpsAgent = new https.Agent({ family: 4, keepAlive: true });
const ipv4FreshAgent = new https.Agent({ family: 4, keepAlive: false });
const STD_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0.0.0 Safari/537.36';

// Helper: Check if text contains a YouTube URL
function isYoutubeUrl(text) {
  const patterns = [
    /youtube\.com\/watch\?.*v=/i,
    /youtu\.be\//i,
    /youtube\.com\/shorts\//i,
    /youtube\.com\/embed\//i,
    /youtube\.com\/live\//i,
    /m\.youtube\.com\/watch\?.*v=/i,
    /music\.youtube\.com\/watch\?.*v=/i
  ];
  return patterns.some(pattern => pattern.test(text));
}

function extractCleanYoutubeUrl(text) {
  const m = String(text || '').match(/https?:\/\/[^\s<>"{}|\\^`[\]]+/i);
  return normalizeYouTubeUrl(m ? m[0] : String(text || '').trim());
}

function looksLikeMp4Buffer(buf, contentType) {
  const ct = String(contentType || '').toLowerCase();
  if (ct.includes('text/html') || ct.includes('application/json')) return false;
  if (!Buffer.isBuffer(buf) || buf.length < 4096) return false;
  if (buf.slice(4, 8).toString('ascii') === 'ftyp') return true;
  if (buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) return true;
  return ct.includes('video/');
}

// Helper: Race yt-search and tioo /yts concurrently for instant search
async function searchYoutube(query) {
  const ytsTask = Promise.race([
    yts(query).then((search) => {
      const top = search?.videos?.[0];
      if (!top?.url) throw new Error('empty yts');
      return {
        title: top.title || query,
        videoUrl: normalizeYouTubeUrl(top.url),
        author: top.author?.name || 'Unknown',
        durationSeconds: parseDurationToSeconds(top.seconds ?? top.timestamp),
      };
    }),
    new Promise((_, reject) => setTimeout(() => reject(new Error('yts timeout')), 4500)),
  ]);

  const tiooTask = axios.get(`https://backend1.tioo.eu.org/yts?q=${encodeURIComponent(query)}`, {
    httpsAgent: ipv4HttpsAgent,
    timeout: 5500,
    headers: { 'User-Agent': STD_UA },
  }).then((response) => {
    const data = response.data;
    if (!data?.status || !data?.videos || data.videos.length === 0) {
      throw new Error('empty tioo yts');
    }
    const topVideo = data.videos[0];
    return {
      title: topVideo.title,
      videoUrl: normalizeYouTubeUrl(topVideo.url),
      author: topVideo.author?.name || 'Unknown',
      durationSeconds: parseDurationToSeconds(topVideo.seconds ?? topVideo.timestamp),
    };
  });

  try {
    return await Promise.any([ytsTask, tiooTask]);
  } catch {
    throw new Error('No videos found for your query.');
  }
}

// Helper: Resolve direct MP4 stream via parallel multi-provider racing with long-video support
async function downloadYoutube(url, hintTitle = '', options = {}) {
  const cleanUrl = extractCleanYoutubeUrl(url);
  const yt = await resolveTiooYoutube(cleanUrl, {
    videoOnly: true,
    preferDirectFirst: true,
    queryHint: hintTitle,
    durationSeconds: options.durationSeconds || 0,
    bypassCache: Boolean(options.bypassCache),
    excludeUrls: options.excludeUrls,
    excludeProviders: options.excludeProviders,
  });

  if (!yt?.mp4) {
    throw new Error('Could not extract video URL.');
  }

  return {
    mp4: yt.mp4,
    fallbackUrls: Array.isArray(yt.fallbackUrls) ? yt.fallbackUrls : [],
    provider: yt.provider || 'direct',
    quality: yt.quality || '360p',
    title: yt.title || hintTitle || 'YouTube Video',
    author: yt.author || 'Unknown',
    thumbnail: yt.thumbnail || null,
    sourceUrl: yt.sourceUrl || cleanUrl,
  };
}

/**
 * Memory-safe verified video downloader:
 * Streams directly to a temp file on disk in live mode (<2 MB RAM even for 1-hour 350MB+ videos!)
 * and falls back cleanly to in-memory Buffer validation when axios is mocked in tests.
 */
async function fetchVideoMediaSafe(videoUrl) {
  let lastErr;
  const isYtDownloaderHost = /ytdownloader\.tech/i.test(String(videoUrl || ''));
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const res = await axios.get(videoUrl, {
        responseType: 'stream',
        httpsAgent: isYtDownloaderHost || attempt > 1 ? ipv4FreshAgent : ipv4HttpsAgent,
        timeout: attempt === 1 ? 45000 : 60000,
        maxContentLength: Infinity,
        maxBodyLength: Infinity,
        headers: {
          'User-Agent': STD_UA,
          Accept: 'video/mp4,video/*,*/*',
        },
        validateStatus: (s) => s >= 200 && s < 400,
      });
      const ct = res.headers?.['content-type'] || '';
      const contentLength = Number(res.headers?.['content-length'] || 0);
      if (contentLength > MAX_VIDEO_DOCUMENT_BYTES) {
        try { res.data?.destroy?.(); } catch {}
        throw new Error('Video file exceeds WhatsApp 1.9 GB upload limit.');
      }

      if (res.data && typeof res.data.pipe === 'function') {
        return await streamVideoToTempFile(res.data, ct, {
          maxBytes: MAX_VIDEO_DOCUMENT_BYTES,
        });
      }

      const buf = Buffer.isBuffer(res.data) ? res.data : Buffer.from(res.data);
      if (!looksLikeMp4Buffer(buf, ct)) {
        throw new Error('Upstream returned invalid or empty video stream');
      }
      return {
        buffer: buf,
        filePath: null,
        sizeBytes: buf.length,
        cleanup: () => {},
      };
    } catch (err) {
      lastErr = err;
      const status = err?.response?.status;
      if (status === 404 || status === 403 || status === 410 || /Unexpected URL|invalid or HTML|invalid or empty|WhatsApp 1\.9 GB/i.test(String(err?.message || ''))) break;
    }
  }
  throw lastErr || new Error('Failed to download video buffer');
}

module.exports = {
  name: 'yt',
  aliases: ['youtube', 'ytdl'],
  category: 'media',
  description: '🎬 Download YouTube videos (supports URL or search query)',
  usage: '.yt <url or search query>',

  async execute(sock, msg, args, extra) {
    const { from, reply, react } = extra;

    const input = args.join(' ').trim();
    if (!input) {
      return reply(`❌ Please provide a YouTube URL or search query.\nExample: ${this.usage}`);
    }

    try {
      react('⏳').catch(() => {});

      let videoInfo;
      let targetWatchUrl = '';
      let durationSeconds = 0;

      if (isYoutubeUrl(input)) {
        targetWatchUrl = extractCleanYoutubeUrl(input);
        videoInfo = await downloadYoutube(targetWatchUrl);
      } else {
        const searchInfo = await searchYoutube(input);
        targetWatchUrl = searchInfo.videoUrl;
        durationSeconds = searchInfo.durationSeconds || 0;
        videoInfo = await downloadYoutube(targetWatchUrl, searchInfo.title, { durationSeconds });
        if (videoInfo.author === 'Unknown' && searchInfo.author !== 'Unknown') {
          videoInfo.author = searchInfo.author;
        }
      }

      const botName = config.botName || 'MR ALI MD';
      const cleanTitle = String(videoInfo.title || 'YouTube Video').replace(/\s+/g, ' ').trim();

      const triedUrls = new Set();
      const failedProviders = new Set();
      let downloadedMedia = null;

      const tryInfoUrls = async (info) => {
        const urls = [info.mp4, ...(Array.isArray(info.fallbackUrls) ? info.fallbackUrls : [])].filter(
          (u) => typeof u === 'string' && /^https?:\/\//i.test(u)
        );
        for (const u of urls) {
          if (triedUrls.has(u)) continue;
          triedUrls.add(u);
          try {
            return await fetchVideoMediaSafe(u);
          } catch (err) {
            if (/Unexpected URL|WhatsApp 1\.9 GB/i.test(String(err?.message || ''))) throw err;
          }
        }
        if (info.provider) failedProviders.add(info.provider);
        return null;
      };

      try {
        downloadedMedia = await tryInfoUrls(videoInfo);
      } catch (firstErr) {
        if (/WhatsApp 1\.9 GB/i.test(String(firstErr?.message || ''))) throw firstErr;
      }

      if (!downloadedMedia && extractYouTubeId(targetWatchUrl)) {
        for (let retry = 0; retry < 2 && !downloadedMedia; retry++) {
          const alt = await downloadYoutube(targetWatchUrl, cleanTitle, {
            bypassCache: true,
            durationSeconds,
            excludeUrls: triedUrls,
            excludeProviders: failedProviders,
          }).catch(() => null);
          if (!alt?.mp4) break;
          downloadedMedia = await tryInfoUrls(alt).catch(() => null);
        }
      }

      try {
        const totalBytes = downloadedMedia?.sizeBytes || 0;
        const sizeMb = totalBytes > 0 ? (totalBytes / (1024 * 1024)).toFixed(1) : null;
        const sendAsDoc = totalBytes > INLINE_VIDEO_LIMIT_BYTES;
        const caption = [
          `╭━━━〔 ▶️ *YOUTUBE VIDEO HD* 〕━━━┈⊷`,
          `┃ 🎬 *Title:* ${cleanTitle}`,
          `┃ 🎞️ *Quality:* ${videoInfo.quality || 'HD MP4'} ✨`,
          ...(sizeMb ? [`┃ 📦 *Size:* ${sizeMb} MB`] : []),
          `┃ ✅ *Status:* ${sendAsDoc ? 'Sent as Document (Large File)' : 'Downloaded'}`,
          `┃ 🤖 *Bot:* ${botName}`,
          `╰━━━━━━━━━━━━━━━━━━┈⊷`,
          ``,
          `> ⚡ *Powered by ${botName}*`,
        ].join('\n');

        const safeFileName = cleanTitle.replace(/[^\w\s-]/g, '').trim().slice(0, 50) || 'youtube_video';
        const mediaSource = downloadedMedia?.filePath
          ? { url: downloadedMedia.filePath }
          : (downloadedMedia?.buffer || { url: videoInfo.mp4 });

        const payload = sendAsDoc
          ? {
              document: mediaSource,
              mimetype: 'video/mp4',
              fileName: `${safeFileName}.mp4`,
              caption,
            }
          : {
              video: mediaSource,
              mimetype: 'video/mp4',
              caption,
            };
        try {
          await sock.sendMessage(from, payload, { quoted: msg });
        } catch (sendErr) {
          const code = sendErr?.output?.statusCode ?? sendErr?.statusCode ?? sendErr?.data;
          if (code === 429 || /rate[-_\s]?overlimit|too\s+many\s+requests|\b429\b/i.test(String(sendErr?.message || ''))) {
            throw sendErr;
          }
          await sock.sendMessage(from, payload);
        }
      } finally {
        downloadedMedia?.cleanup?.();
      }

      await react('✅');
    } catch (error) {
      console.error('YouTube plugin error:', error);
      const code = error?.output?.statusCode ?? error?.statusCode ?? error?.data;
      if (code === 429 || /rate[-_\s]?overlimit|too\s+many\s+requests|\b429\b/i.test(String(error?.message || ''))) {
        await reply('⏳ WhatsApp temporarily throttled media delivery. Please try again in a few seconds.');
        await react('⏳');
        return;
      }
      let errorMsg = '❌ Failed to download.';
      if (error.code === 'ECONNABORTED') errorMsg += ' Request timed out.';
      else errorMsg += ` ${error.message}`;
      await reply(errorMsg);
      await react('❌');
    }
  }
};


