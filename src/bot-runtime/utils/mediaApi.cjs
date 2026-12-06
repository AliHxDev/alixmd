const axios = require('axios');
const config = require('../config.cjs');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0.0.0 Safari/537.36';

function getMediaApiConfig() {
  return {
    baseUrl: config.knightApiUrl || 'https://api.giftedtech.co.ke',
    apiKey: config.knightApiKey || 'gifted',
  };
}

function maskKey(k) {
  const s = String(k || '');
  if (s.length <= 4) return '****';
  return s.slice(0, 2) + '***' + s.slice(-2);
}

const { resolveTiooYoutube } = require('./ytFallbackAxios.cjs');

async function knightDownload(endpoint, params = {}, opts = {}) {
  const cleanEp = String(endpoint || '').toLowerCase();
  const urlOrQuery = params?.url || params?.query || '';
  if (urlOrQuery && (cleanEp.includes('yt') || /youtube\.com|youtu\.be/i.test(String(urlOrQuery)))) {
    const wantVideo = cleanEp.includes('ytmp4') || cleanEp.includes('ytvideo') || cleanEp.includes('video');
    const queryHint = String(params?.title || params?.queryHint || params?.query || '').trim();
    const yt = await resolveTiooYoutube(urlOrQuery, { videoOnly: wantVideo, queryHint, preferDirectFirst: true });
    const dlUrl = wantVideo ? yt.mp4 : (yt.mp3 || yt.mp4);
    if (!dlUrl) {
      throw new Error(wantVideo ? 'No MP4 video stream available' : 'No audio stream available');
    }
    return {
      download: dlUrl,
      title: yt.title || queryHint || '',
      url: yt.sourceUrl,
      raw: {
        title: yt.title,
        thumbnail: yt.thumbnail,
        download: dlUrl,
        download_url: dlUrl,
        url: yt.sourceUrl,
      },
    };
  }

  const { baseUrl, apiKey } = getMediaApiConfig();
  const ep = String(endpoint || '').startsWith('/') ? endpoint : `/${endpoint}`;
  const fullUrl = `${baseUrl.replace(/\/+$/, '')}${ep}`;
  const res = await axios.get(fullUrl, {
    params: { apikey: apiKey, ...params },
    timeout: Math.min(Number(opts.timeout) || 12000, 20000),
    headers: { 'User-Agent': UA },
  });
  const data = res.data;
  const result = data?.result || data?.data || data;
  return {
    download: result?.download_url || result?.download || result?.url || result?.video || result?.audio || null,
    title: result?.title || '',
    raw: result,
  };
}

module.exports = {
  knightDownload,
  getMediaApiConfig,
  maskKey,
  UA,
};
