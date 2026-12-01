/**
 * Song Downloader - Download audio from YouTube
 */

const yts = require('yt-search');
const fs = require('fs');
const path = require('path');
const axios = require('axios');
const APIs = require('../../utils/api');
const { toAudio } = require('../../utils/converter');
const config = require('../../config');
const { knightDownload, getMediaApiConfig, maskKey, UA } = require('../../utils/mediaApi');

const AXIOS_DEFAULTS = {
  timeout: 18000,
  headers: {
    'User-Agent': UA,
    Accept: 'application/json, text/plain, */*',
  },
};

function princeApiCreds() {
  const { prince, princeKey } = getMediaApiConfig();
  return {
    base: prince || String(config.princeApiUrl || 'https://api.princetechn.com').replace(/\/$/, ''),
    key: princeKey || config.princeApiKey || 'prince_tech_api_azfsbshfb',
  };
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function pickUrl(result) {
  const url = result?.download || result?.dl_url || result?.dl;
  return url && /^https?:\/\//i.test(url) ? url : null;
}

function isIpLockedCdn(url) {
  // Prexzy (and similar) return googlevideo links bound to THEIR server IP → 403 elsewhere
  return /googlevideo\.com|youtube\.com\/videoplayback/i.test(String(url || ''));
}

function extractYouTubeId(input) {
  const text = String(input || '').trim();
  const patterns = [
    /(?:youtube\.com\/(?:watch\?.*?v=|embed\/|shorts\/|live\/)|youtu\.be\/)([a-zA-Z0-9_-]{11})/i,
    /^([a-zA-Z0-9_-]{11})$/,
  ];
  for (const pattern of patterns) {
    const match = text.match(pattern);
    if (match?.[1]) return match[1];
  }
  return null;
}

async function resolveVideoInfo(text) {
  const safeText = String(text || '').trim();
  if (!safeText) return null;
  if (safeText.includes('youtube.com') || safeText.includes('youtu.be')) {
    const videoId = extractYouTubeId(safeText);
    if (videoId) {
      try {
        const info = await yts({ videoId });
        if (info?.videoId || info?.url) {
          return {
            url: info.url || `https://www.youtube.com/watch?v=${videoId}`,
            title: info.title || 'YouTube Audio',
            thumbnail: info.thumbnail || info.image || null,
            timestamp: info.timestamp || info.duration?.timestamp || '—',
          };
        }
      } catch (err) {
        console.log('[song] yts videoId lookup failed:', err?.message || err);
      }
    }
    return {
      url: safeText,
      title: 'YouTube Audio',
      thumbnail: null,
      timestamp: '—',
    };
  }

  try {
    const search = await yts(safeText);
    if (search && Array.isArray(search.videos) && search.videos.length) {
      return search.videos[0];
    }
  } catch {}

  try {
    const { resolveTiooYoutube } = require('../../utils/ytFallbackAxios');
    const fb = await resolveTiooYoutube(safeText);
    if (fb && (fb.mp3 || fb.sourceUrl)) {
      return {
        url: fb.sourceUrl || fb.mp3,
        title: fb.title || safeText,
        thumbnail: fb.thumbnail || null,
        timestamp: fb.duration || '—',
        directAudioUrl: fb.mp3 || null,
      };
    }
  } catch {}
  return null;
}

function toYouTubeWatchUrl(input) {
  const id = extractYouTubeId(input);
  return id ? `https://youtu.be/${id}` : String(input || '').trim();
}

async function princeSongDownload(url, attempts = 1) {
  const watchUrl = toYouTubeWatchUrl(url);
  const { base: PRINCE_API, key: PRINCE_API_KEY } = princeApiCreds();
  let lastError;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      const endpoint = new URL('/api/download/ytmp3', PRINCE_API);
      endpoint.searchParams.set('apikey', PRINCE_API_KEY);
      endpoint.searchParams.set('url', watchUrl);
      const { data, status } = await axios.get(endpoint.toString(), {
        timeout: 15000,
        validateStatus: () => true,
        headers: { Accept: 'application/json', 'User-Agent': UA },
      });

      if (status >= 400 || data?.success === false) {
        throw new Error(data?.message || data?.error || `Prince API HTTP ${status}`);
      }

      const result = data?.result || data;
      const download = result?.downloadUrl || pickUrl(result);
      if (!download) throw new Error('Prince API returned no download URL');

      return {
        download,
        title: result?.title,
        thumbnail: result?.thumbnail || null,
      };
    } catch (err) {
      lastError = err;
      console.log(`[song] Prince attempt ${attempt}/${attempts}:`, err.message, watchUrl);
      if (attempt < attempts) await sleep(500 * attempt);
    }
  }
  throw lastError || new Error('Prince API failed');
}

const HECTOR_API = 'https://yt-dl.officialhectormanuel.workers.dev';

async function hectorSongDownload(url, attempts = 1) {
  let lastError;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      const { data, status } = await axios.get(HECTOR_API, {
        params: { url },
        timeout: 15000,
        validateStatus: () => true,
        headers: { Accept: 'application/json', 'User-Agent': UA },
      });

      if (status >= 400 || data?.status === false) {
        throw new Error(data?.message || data?.error || `Hector API HTTP ${status}`);
      }

      const download = data?.audio;
      if (!download || !/^https?:\/\//i.test(download)) {
        throw new Error('Hector API returned no audio URL');
      }

      return {
        download,
        title: data?.title,
        thumbnail: data?.thumbnail || null,
      };
    } catch (err) {
      lastError = err;
      console.log(`[song] Hector attempt ${attempt}/${attempts}:`, err.message);
      if (attempt < attempts) await sleep(500 * attempt);
    }
  }
  throw lastError || new Error('Hector API failed');
}

async function knightSongDownload(url) {
  const { base, key } = getMediaApiConfig();
  console.log(`[song] Knight primary → ${base} (key=${maskKey(key)})`);
  return knightDownload(
    '/api/download/ytaudio',
    { format: '128kbps', url },
    { timeout: 15000, attemptsPerBase: 1 }
  );
}

async function prexzySongDownload(url) {
  const { data } = await axios.get('https://prexzyapis.com/download/ytmp3', {
    params: { url },
    timeout: 15000,
    headers: AXIOS_DEFAULTS.headers,
  });

  if (!data?.status || !data?.download_url) {
    throw new Error(data?.message || data?.error || 'Prexzy ytmp3 returned no download_url');
  }

  // These URLs include Prexzy's IP — bot cannot fetch them (always 403)
  if (isIpLockedCdn(data.download_url)) {
    throw new Error('Prexzy returned IP-locked googlevideo URL (403 for bots)');
  }

  const info = data.info || {};
  return {
    download: data.download_url,
    title: info.title || null,
    thumbnail: info.thumbnail || null,
    referer: 'https://www.youtube.com/',
  };
}

async function fetchAudioBuffer(audioUrl, headers, attempts = 2) {
  let lastError;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      const audioResponse = await axios.get(audioUrl, {
        responseType: 'arraybuffer',
        timeout: 35000,
        maxContentLength: Infinity,
        maxBodyLength: Infinity,
        decompress: true,
        validateStatus: (s) => s >= 200 && s < 400,
        headers,
      });
      const buf = Buffer.from(audioResponse.data);
      if (buf.length > 0) return buf;
      throw new Error('Empty audio buffer');
    } catch (err) {
      lastError = err;
      const status = err.response?.status;
      // IP-locked / forbidden — no point retrying
      if (status === 403 || status === 451) throw err;
      console.log(`[song] file fetch attempt ${attempt}/${attempts}:`, status || err.code || err.message);
      if (attempt < attempts) await sleep(600 * attempt);
    }
  }
  throw lastError || new Error('Failed to fetch audio file');
}

function detectAudioFormat(buf) {
  if (!buf || buf.length < 12) return null;
  if (buf.toString('ascii', 4, 8) === 'ftyp') return { name: 'M4A/MP4', ext: 'm4a' };
  if (buf.toString('ascii', 0, 3) === 'ID3' || (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0)) {
    return { name: 'MP3', ext: 'mp3' };
  }
  if (buf.toString('ascii', 0, 4) === 'OggS') return { name: 'OGG/Opus', ext: 'ogg' };
  if (buf.toString('ascii', 0, 4) === 'RIFF') return { name: 'WAV', ext: 'wav' };
  if (buf.readUInt32BE(0) === 0x1a45dfa3) return { name: 'WebM', ext: 'webm' };
  return null;
}

module.exports = {
  name: 'song',
  aliases: ['play', 'music', 'yta'],
  category: 'media',
  description: 'Download audio from YouTube',
  usage: '.song <song name or YouTube link>',

  async execute(sock, msg, args) {
    try {
      const text = (Array.isArray(args) ? args : []).join(' ').trim();
      const chatId = msg?.key?.remoteJid;

      if (!text) {
        return await sock.sendMessage(
          chatId,
          { text: 'Usage: .song <song name or YouTube link>' },
          { quoted: msg }
        );
      }
      
      const video = await resolveVideoInfo(text);
      if (!video?.url) {
        return await sock.sendMessage(chatId, { text: 'No results found.' }, { quoted: msg });
      }

      const caption = `🎵 Downloading: *${video.title || 'YouTube Audio'}*\n⏱ Duration: ${video.timestamp || '—'}`;
      const cardPromise = (video.thumbnail && /^https?:\/\//i.test(video.thumbnail)
        ? sock.sendMessage(chatId, { image: { url: video.thumbnail }, caption }, { quoted: msg })
        : sock.sendMessage(chatId, { text: caption }, { quoted: msg })
      ).catch(() => {});

      let audioData;
      let audioBuffer;
      let downloadSuccess = false;
      let lastFailReason = '';

      // Try direct resolved fallback URL first if already found, then downloaders
      const apiMethods = [
        ...(video.directAudioUrl
          ? [{ name: 'Direct Fallback', method: async () => ({ download: video.directAudioUrl, title: video.title }) }]
          : []),
        { name: 'Media API', method: () => knightSongDownload(video.url) },
        { name: 'Prince API', method: () => princeSongDownload(video.url) },
        { name: 'Hector', method: () => hectorSongDownload(video.url) },
        { name: 'Prexzy', method: () => prexzySongDownload(video.url) },
        { name: 'EliteProTech', method: () => APIs.getEliteProTechDownloadByUrl(video.url) },
        { name: 'Yupra', method: () => APIs.getYupraDownloadByUrl(video.url) },
        { name: 'Okatsu', method: () => APIs.getOkatsuDownloadByUrl(video.url) },
        { name: 'Izumi', method: () => APIs.getIzumiDownloadByUrl(video.url) },
      ];

      for (const apiMethod of apiMethods) {
        try {
          audioData = await apiMethod.method();
          const audioUrl = audioData.download || audioData.audio || audioData.downloadUrl || audioData.dl || audioData.url;

          if (!audioUrl) {
            lastFailReason = `${apiMethod.name}: no download URL`;
            console.log(`${apiMethod.name} returned no download URL, trying next API...`);
            continue;
          }

          if (isIpLockedCdn(audioUrl)) {
            lastFailReason = `${apiMethod.name}: IP-locked CDN URL`;
            console.log(`${apiMethod.name} gave IP-locked CDN URL, trying next API...`);
            continue;
          }

          const downloadHeaders = {
            'User-Agent': UA,
            Accept: '*/*',
            'Accept-Encoding': 'identity',
          };
          if (audioData.referer) downloadHeaders.Referer = audioData.referer;

          try {
            audioBuffer = await fetchAudioBuffer(audioUrl, downloadHeaders);
            if (audioBuffer?.length) {
              if (!detectAudioFormat(audioBuffer)) {
                const head = audioBuffer.slice(0, 60).toString('utf8').replace(/\s+/g, ' ');
                lastFailReason = `${apiMethod.name}: non-audio response`;
                console.log(`${apiMethod.name} returned non-audio (${audioBuffer.length} bytes): ${head}`);
                audioBuffer = null;
                continue;
              }
              downloadSuccess = true;
              console.log(`[song] OK via ${apiMethod.name}${audioData.base ? ` @ ${audioData.base}` : ''} (${audioBuffer.length} bytes)`);
              break;
            }
          } catch (downloadErr) {
            const statusCode = downloadErr.response?.status || downloadErr.status;
            lastFailReason = `${apiMethod.name}: download ${statusCode || downloadErr.code || downloadErr.message}`;
            console.log(
              `Download failed from ${apiMethod.name}:`,
              statusCode || downloadErr.code || downloadErr.message
            );
            continue;
          }
        } catch (apiErr) {
          // Keep Knight's "too long" reason; later backup-host errors would hide it.
          if (!/max duration/i.test(lastFailReason)) lastFailReason = `${apiMethod.name}: ${apiErr.message}`;
          console.log(`${apiMethod.name} API failed:`, apiErr.message);
          continue;
        }
      }

      if (!downloadSuccess || !audioBuffer) {
        throw new Error(
          lastFailReason
            ? `All download sources failed. Last: ${lastFailReason}`
            : 'All download sources failed.'
        );
      }

      if (!audioBuffer || audioBuffer.length === 0) {
        throw new Error('Downloaded audio buffer is empty');
      }

      const detected = detectAudioFormat(audioBuffer) || { name: 'MP3', ext: 'mp3' };
      const { name: detectedFormat, ext: fileExtension } = detected;

      let finalBuffer = audioBuffer;
      let finalMimetype = 'audio/mpeg';
      let finalExtension = 'mp3';

      if (fileExtension === 'm4a') {
        finalMimetype = 'audio/mp4';
        finalExtension = 'm4a';
      } else if (fileExtension === 'ogg') {
        finalMimetype = 'audio/ogg; codecs=opus';
        finalExtension = 'ogg';
      } else if (fileExtension !== 'mp3') {
        try {
          finalBuffer = await toAudio(audioBuffer, fileExtension);
          if (!finalBuffer || finalBuffer.length === 0) {
            throw new Error('Conversion returned empty buffer');
          }
          finalMimetype = 'audio/mpeg';
          finalExtension = 'mp3';
        } catch (convErr) {
          throw new Error(`Failed to convert ${detectedFormat} to MP3: ${convErr?.message || convErr}`);
        }
      }

      await Promise.race([cardPromise, sleep(3500)]);

      await sock.sendMessage(
        chatId,
        {
          audio: finalBuffer,
          mimetype: finalMimetype,
          fileName: `${(audioData.title || video.title || 'song').replace(/[^\w\s-]/g, '')}.${finalExtension}`,
          ptt: false,
        },
        { quoted: msg }
      );

      try {
        const tempDir = path.join(__dirname, '../../temp');
        if (fs.existsSync(tempDir)) {
          const files = fs.readdirSync(tempDir);
          const now = Date.now();
          files.forEach((file) => {
            const filePath = path.join(tempDir, file);
            try {
              const stats = fs.statSync(filePath);
              if (now - stats.mtimeMs > 10000) {
                if (file.endsWith('.mp3') || file.endsWith('.m4a') || /^\d+\.(mp3|m4a)$/.test(file)) {
                  fs.unlinkSync(filePath);
                }
              }
            } catch (e) {}
          });
        }
      } catch (cleanupErr) {}
    } catch (err) {
      console.error('Song command error:', err);

      let errorMessage = '❌ Failed to download song.';
      if (err.response?.status === 451 || err.status === 451) {
        errorMessage =
          '❌ Content unavailable (451). This may be due to legal restrictions or regional blocking.';
      } else if (/max duration/i.test(err.message || '')) {
        // Safe to show: Knight's own text, e.g. "Max duration is 10 minutes (video is 68m 32s)"
        errorMessage = `❌ Song too long. ${err.message.replace(/^.*?(Max duration)/i, '$1')}`;
      }
      // Other raw errors can contain API URLs/keys — keep them in the console only.

      await sock.sendMessage(msg.key.remoteJid, { text: errorMessage }, { quoted: msg });
    }
  },
};
