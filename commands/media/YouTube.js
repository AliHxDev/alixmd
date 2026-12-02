/**
 * YouTube Downloader Plugin – Lightweight API
 * Uses:
 *   - https://backend1.tioo.eu.org/YouTube?url=<url> for direct download
 *   - https://backend1.tioo.eu.org/yts?q=<query> for search
 */

const axios = require('axios');
const config = require('../../config');

const USER_AGENTS = [
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.2 Safari/605.1.15',
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.2 Mobile/15E148 Safari/604.1',
  'okhttp/4.9.3'
];

async function fetchWithRetry(url, maxRetries = 3, timeout = 15000) {
  let lastError;
  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      const userAgent = USER_AGENTS[(attempt - 1) % USER_AGENTS.length];
      const response = await axios.get(url, {
        timeout,
        headers: { 'User-Agent': userAgent }
      });
      return response;
    } catch (err) {
      lastError = err;
      if (attempt === maxRetries) break;
      await new Promise(resolve => setTimeout(resolve, Math.pow(2, attempt - 1) * 1000));
    }
  }
  throw lastError;
}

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
  return m ? m[0] : String(text || '').trim();
}

// Helper: Search YouTube and get top video info
async function searchYoutube(query) {
  const apiUrl = `https://backend1.tioo.eu.org/yts?q=${encodeURIComponent(query)}`;
  const response = await fetchWithRetry(apiUrl, 3, 20000);
  const data = response.data;

  if (!data?.status || !data?.videos || data.videos.length === 0) {
    throw new Error('No videos found for your query.');
  }

  const topVideo = data.videos[0];
  return {
    title: topVideo.title,
    videoUrl: topVideo.url,
    author: topVideo.author?.name || 'Unknown'
  };
}

// Helper: Download video info from URL
async function downloadYoutube(url) {
  const cleanUrl = extractCleanYoutubeUrl(url);
  const apiUrl = `https://backend1.tioo.eu.org/YouTube?url=${encodeURIComponent(cleanUrl)}`;
  let lastError;
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const response = await fetchWithRetry(apiUrl, 2, 30000);
      const data = response.data;

      if (!data?.status || !data?.mp4) {
        throw new Error('Could not extract video URL.');
      }

      return {
        mp4: data.mp4,
        title: data.title || 'YouTube Video',
        author: data.author || 'Unknown',
        thumbnail: data.thumbnail || null
      };
    } catch (err) {
      lastError = err;
      if (attempt < 2) {
        await new Promise(resolve => setTimeout(resolve, 600));
      }
    }
  }
  throw lastError || new Error('Could not extract video URL.');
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

      if (isYoutubeUrl(input)) {
        // Direct URL – download directly
        videoInfo = await downloadYoutube(input);
      } else {
        // Search query
        const searchInfo = await searchYoutube(input);
        videoInfo = await downloadYoutube(searchInfo.videoUrl);
        // If the download didn't return an author, use the search one
        if (videoInfo.author === 'Unknown' && searchInfo.author !== 'Unknown') {
          videoInfo.author = searchInfo.author;
        }
      }

      const botName = config.botName || 'MR ALI MD';
      const cleanTitle = String(videoInfo.title || 'YouTube Video').replace(/\s+/g, ' ').trim();

      // Build professional VIP caption (no third-party Author credit)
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

      // Send clean native video (official channel forwarding badge is attached automatically by sanitizer)
      const payload = {
        video: { url: videoInfo.mp4 },
        mimetype: 'video/mp4',
        caption: caption,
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


