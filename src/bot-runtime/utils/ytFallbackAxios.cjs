const axios = require('axios');
const yts = require('yt-search');

const YT_WATCH_BASE = 'https://www.youtube.com/watch?v=';
const TIOO_YT_ENDPOINT = 'https://backend1.tioo.eu.org/YouTube';
const TIOO_YTS_ENDPOINT = 'https://backend1.tioo.eu.org/yts';

function extractYouTubeId(input) {
  const s = String(input || '').trim();
  const match = s.match(/(?:youtube\.com\/(?:watch\?.*?v=|embed\/|shorts\/|live\/)|youtu\.be\/)([a-zA-Z0-9_-]{11})/i);
  if (match && match[1]) return match[1];
  if (/^[a-zA-Z0-9_-]{11}$/.test(s)) return s;
  return null;
}

function normalizeYouTubeUrl(input) {
  const id = extractYouTubeId(input);
  return id ? `${YT_WATCH_BASE}${id}` : String(input || '').trim();
}

async function resolveTiooYoutube(rawUrlOrQuery) {
  let targetUrl = String(rawUrlOrQuery || '').trim();
  let metaFromSearch = null;

  if (!extractYouTubeId(targetUrl)) {
    const search = await yts(targetUrl);
    const vid = search?.videos?.[0];
    if (!vid?.url) throw new Error('No YouTube results found');
    targetUrl = vid.url;
    metaFromSearch = vid;
  } else {
    targetUrl = normalizeYouTubeUrl(targetUrl);
  }

  const res = await axios.get(TIOO_YT_ENDPOINT, {
    params: { url: targetUrl },
    timeout: 45000,
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0.0.0 Safari/537.36',
    },
  });

  const data = res.data;
  if (!data?.status || (!data?.mp3 && !data?.mp4)) {
    throw new Error('YouTube downloader returned no media stream');
  }

  return {
    status: true,
    title: data.title || metaFromSearch?.title || 'YouTube Media',
    author: data.author || metaFromSearch?.author?.name || 'Unknown',
    thumbnail: data.thumbnail || metaFromSearch?.thumbnail || null,
    duration: metaFromSearch?.timestamp || '',
    views: metaFromSearch?.views || '',
    mp3: data.mp3 || null,
    mp4: data.mp4 || null,
    sourceUrl: targetUrl,
  };
}

function buildUrlWithParams(url, config) {
  try {
    const parsed = new URL(url);
    if (config?.params && typeof config.params === 'object') {
      for (const [k, v] of Object.entries(config.params)) {
        if (v !== undefined && v !== null) parsed.searchParams.set(k, String(v));
      }
    }
    return parsed;
  } catch {
    return null;
  }
}

async function handleYouTubeApiIntercept(urlStr, config = {}) {
  const parsed = buildUrlWithParams(urlStr, config);
  if (!parsed) return null;

  const host = parsed.hostname.toLowerCase();
  const pathname = parsed.pathname.toLowerCase();
  const targetUrlParam = parsed.searchParams.get('url') || parsed.searchParams.get('query') || '';
  const formatParam = (parsed.searchParams.get('format') || '').toLowerCase();

  // 1. tioo /yts search with resilient yt-search fallback
  if (host === 'backend1.tioo.eu.org' && pathname === '/yts') {
    const q = parsed.searchParams.get('q') || '';
    try {
      const r = await axios.get(parsed.toString(), { ...config, timeout: Math.max(Number(config.timeout || 0), 20000) });
      if (r.data?.status && Array.isArray(r.data?.videos) && r.data.videos.length > 0) {
        return r;
      }
    } catch {}
    const search = await yts(q);
    return {
      status: 200,
      headers: { 'content-type': 'application/json' },
      data: {
        status: true,
        videos: (search?.videos || []).map((v) => ({
          title: v.title,
          url: v.url,
          thumbnail: v.thumbnail,
          timestamp: v.timestamp,
          views: v.views,
          author: v.author || { name: 'Unknown' },
        })),
      },
    };
  }

  // 2. tioo /YouTube — normalize youtu.be -> watch?v= and give sufficient timeout
  if (host === 'backend1.tioo.eu.org' && pathname === '/youtube') {
    const yt = await resolveTiooYoutube(targetUrlParam);
    return {
      status: 200,
      headers: { 'content-type': 'application/json' },
      data: yt,
    };
  }

  // 3. Dead/broken third-party YouTube downloader APIs used by /commands/**
  const isDavidCyrilYt = host === 'apis.davidcyriltech.my.id' && /^\/download\/yt(mp3|mp4)/.test(pathname);
  const isArslanYt = host === 'arslan-apis-v2.vercel.app' && /^\/download\/yt(mp3|mp4)/.test(pathname);
  const isEliteProYt = host === 'eliteprotech-apis.zone.id' && pathname === '/ytdown';
  const isGiftedYt = host === 'api.giftedtech.co.ke' && /^\/api\/download\/(yt|ytaudio|ytmp3|ytmp4|alldl)/.test(pathname);
  const isPrinceYt = host === 'api.princetechn.com' && /^\/api\/download\/yt/.test(pathname);
  const isHectorYt = host === 'yt-dl.officialhectormanuel.workers.dev';
  const isPrexzyYt = host === 'prexzyapis.com' && /^\/download\/yt/.test(pathname);

  if (isDavidCyrilYt || isArslanYt || isEliteProYt || isGiftedYt || isPrinceYt || isHectorYt || isPrexzyYt) {
    if (isGiftedYt && pathname.includes('alldl') && !extractYouTubeId(targetUrlParam)) {
      return null;
    }

    const wantVideo =
      pathname.includes('ytmp4') ||
      pathname.includes('ytvideo') ||
      formatParam === 'mp4' ||
      /^\d{3,4}p$/.test(formatParam);

    const yt = await resolveTiooYoutube(targetUrlParam);
    const dlUrl = wantVideo ? (yt.mp4 || yt.mp3) : (yt.mp3 || yt.mp4);

    if (isEliteProYt) {
      return {
        status: 200,
        headers: { 'content-type': 'application/json' },
        data: { success: true, downloadURL: dlUrl, title: yt.title },
      };
    }

    if (isHectorYt) {
      return {
        status: 200,
        headers: { 'content-type': 'application/json' },
        data: {
          status: true,
          title: yt.title,
          thumbnail: yt.thumbnail,
          audio: yt.mp3,
          videos: yt.mp4 ? { '720': yt.mp4, '360': yt.mp4 } : {},
        },
      };
    }

    if (isPrexzyYt) {
      return {
        status: 200,
        headers: { 'content-type': 'application/json' },
        data: {
          status: true,
          download_url: dlUrl,
          info: { title: yt.title, thumbnail: yt.thumbnail },
        },
      };
    }

    // DavidCyril, Arslan, Gifted, Prince unified shape
    return {
      status: 200,
      headers: { 'content-type': 'application/json' },
      data: {
        status: true,
        success: true,
        result: {
          title: yt.title,
          thumbnail: yt.thumbnail,
          download_url: dlUrl,
          downloadUrl: dlUrl,
          download: wantVideo ? { url: dlUrl } : dlUrl,
          url: dlUrl,
          quality: wantVideo ? '720p' : '128kbps',
          metadata: {
            title: yt.title,
            channel: yt.author,
            duration: yt.duration,
            thumbnail: yt.thumbnail,
            views: yt.views,
            quality: wantVideo ? '720p' : '128kbps',
          },
        },
      },
    };
  }

  return null;
}

function createPluginAxios() {
  return new Proxy(axios, {
    async apply(target, thisArg, argArray) {
      const [urlOrConfig, maybeConfig] = argArray;
      if (typeof urlOrConfig === 'string') {
        const intercepted = await handleYouTubeApiIntercept(urlOrConfig, maybeConfig || {});
        if (intercepted) return intercepted;
      } else if (urlOrConfig && typeof urlOrConfig === 'object') {
        if ((!urlOrConfig.method || String(urlOrConfig.method).toUpperCase() === 'GET') && urlOrConfig.url) {
          const intercepted = await handleYouTubeApiIntercept(urlOrConfig.url, urlOrConfig);
          if (intercepted) return intercepted;
        }
      }
      return Reflect.apply(target, thisArg, argArray);
    },
    get(target, prop, receiver) {
      if (prop === 'get') {
        return async (url, config = {}) => {
          const intercepted = await handleYouTubeApiIntercept(url, config);
          if (intercepted) return intercepted;
          return target.get(url, config);
        };
      }
      if (prop === 'request') {
        return async (config = {}) => {
          if ((!config.method || String(config.method).toUpperCase() === 'GET') && config.url) {
            const intercepted = await handleYouTubeApiIntercept(config.url, config);
            if (intercepted) return intercepted;
          }
          return target.request(config);
        };
      }
      const val = Reflect.get(target, prop, receiver);
      return typeof val === 'function' ? val.bind(target) : val;
    },
  });
}

module.exports = {
  createPluginAxios,
  resolveTiooYoutube,
  normalizeYouTubeUrl,
  extractYouTubeId,
  TIOO_YT_ENDPOINT,
  TIOO_YTS_ENDPOINT,
};
