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

// Helper: Search YouTube via fast local yt-search (~1.1s), falling back to tioo /yts only if empty
async function searchYoutube(query) {
  try {
    const search = await Promise.race([
      yts(query).catch(() => null),
      new Promise((resolve) => setTimeout(() => resolve(null), 4500)),
    ]);
    const top = search?.videos?.[0];
    if (top?.url) {
      return {
        title: top.title || query,
        videoUrl: normalizeYouTubeUrl(top.url),
        author: top.author?.name || 'Unknown',
      };
    }
  } catch {}

  const apiUrl = `https://backend1.tioo.eu.org/yts?q=${encodeURIComponent(query)}`;
  const response = await axios.get(apiUrl, {
    httpsAgent: ipv4HttpsAgent,
    timeout: 6000,
    headers: { 'User-Agent': STD_UA },
  });
  const data = response.data;

  if (!data?.status || !data?.videos || data.videos.length === 0) {
    throw new Error('No videos found for your query.');
  }

  const topVideo = data.videos[0];
  return {
    title: topVideo.title,
    videoUrl: normalizeYouTubeUrl(topVideo.url),
    author: topVideo.author?.name || 'Unknown'
  };
}

// Helper: Resolve direct MP4 stream via fast direct IPv4 provider (~310ms) with resilient fallback
async function downloadYoutube(url, hintTitle = '') {
  const cleanUrl = extractCleanYoutubeUrl(url);
  const yt = await resolveTiooYoutube(cleanUrl, {
    videoOnly: true,
    preferDirectFirst: true,
    queryHint: hintTitle,
  });

  if (!yt?.mp4) {
    throw new Error('Could not extract video URL.');
  }

  return {
    mp4: yt.mp4,
    title: yt.title || hintTitle || 'YouTube Video',
    author: yt.author || 'Unknown',
    thumbnail: yt.thumbnail || null,
    sourceUrl: yt.sourceUrl || cleanUrl,
  };
}

async function fetchVideoBufferSafe(videoUrl) {
  let lastErr;
  const isYtDownloaderHost = /ytdownloader\.tech/i.test(String(videoUrl || ''));
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const res = await axios.get(videoUrl, {
        responseType: 'arraybuffer',
        httpsAgent: isYtDownloaderHost || attempt > 1 ? ipv4FreshAgent : ipv4HttpsAgent,
        timeout: attempt === 1 ? 180000 : 300000,
        maxContentLength: Infinity,
        maxBodyLength: Infinity,
        headers: {
          'User-Agent': STD_UA,
          Accept: 'video/mp4,video/*,*/*',
        },
        validateStatus: (s) => s >= 200 && s < 400,
      });
      const buf = Buffer.from(res.data);
      const ct = res.headers?.['content-type'] || '';
      if (!looksLikeMp4Buffer(buf, ct)) {
        throw new Error('Upstream returned invalid or empty video stream');
      }
      return buf;
    } catch (err) {
      lastErr = err;
      const status = err?.response?.status;
      if (status === 404 || status === 403 || status === 410 || /Unexpected URL|invalid or HTML|invalid or empty/i.test(String(err?.message || ''))) break;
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
      await react('⏳');

      let videoInfo;
      let targetWatchUrl = '';

      if (isYoutubeUrl(input)) {
        targetWatchUrl = extractCleanYoutubeUrl(input);
        videoInfo = await downloadYoutube(targetWatchUrl);
      } else {
        const searchInfo = await searchYoutube(input);
        targetWatchUrl = searchInfo.videoUrl;
        videoInfo = await downloadYoutube(targetWatchUrl, searchInfo.title);
        if (videoInfo.author === 'Unknown' && searchInfo.author !== 'Unknown') {
          videoInfo.author = searchInfo.author;
        }
      }

      const botName = config.botName || 'MR ALI MD';
      const cleanTitle = String(videoInfo.title || 'YouTube Video').replace(/\s+/g, ' ').trim();

      const caption = [
        `╭━━━〔 ▶️ *YOUTUBE VIDEO HD* 〕━━━┈⊷`,
        `┃ 🎬 *Title:* ${cleanTitle}`,
        `┃ 🎞️ *Quality:* HD MP4 ✨`,
        `┃ ✅ *Status:* Downloaded`,
        `┃ 🤖 *Bot:* ${botName}`,
        `╰━━━━━━━━━━━━━━━━━━┈⊷`,
        ``,
        `> ⚡ *Powered by ${botName}*`,
      ].join('\n');

      // Download into verified Buffer via IPv4 keepAlive socket so Baileys doesn't hang on IPv6 fetch()
      let videoMedia = null;
      try {
        videoMedia = await fetchVideoBufferSafe(videoInfo.mp4);
      } catch (bufErr) {
        if (!/Unexpected URL/i.test(String(bufErr?.message || '')) && extractYouTubeId(targetWatchUrl)) {
          // Retry resolution bypassing cache if primary CDN failed
          const alt = await resolveTiooYoutube(targetWatchUrl, {
            videoOnly: true,
            bypassCache: true,
            queryHint: cleanTitle,
          }).catch(() => null);
          if (alt?.mp4 && alt.mp4 !== videoInfo.mp4) {
            try {
              videoMedia = await fetchVideoBufferSafe(alt.mp4);
            } catch {}
          }
        }
      }

      const safeFileName = cleanTitle.replace(/[^\w\s-]/g, '').trim().slice(0, 50) || 'youtube_video';
      const sendAsDoc = Buffer.isBuffer(videoMedia) && videoMedia.length > 90 * 1024 * 1024;
      const payload = sendAsDoc
        ? {
            document: videoMedia,
            mimetype: 'video/mp4',
            fileName: `${safeFileName}.mp4`,
            caption,
          }
        : {
            video: videoMedia || { url: videoInfo.mp4 },
            mimetype: 'video/mp4',
            caption,
          };
      try {
        await sock.sendMessage(from, payload, { quoted: msg });
      } catch {
        await sock.sendMessage(from, payload);
      }

      await react('✅');
    } catch (error) {
      console.error('YouTube plugin error:', error);
      let errorMsg = '❌ Failed to download.';
      if (error.code === 'ECONNABORTED') errorMsg += ' Request timed out.';
      else errorMsg += ` ${error.message}`;
      await reply(errorMsg);
      await react('❌');
    }
  }
};


