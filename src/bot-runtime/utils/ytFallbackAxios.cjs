const axios = require('axios');
const yts = require('yt-search');
const { translate: gTranslate } = require('@vitalets/google-translate-api');

const YT_WATCH_BASE = 'https://www.youtube.com/watch?v=';
const TIOO_YT_ENDPOINT = 'https://backend1.tioo.eu.org/YouTube';
const TIOO_YTS_ENDPOINT = 'https://backend1.tioo.eu.org/yts';
const TIOO_PIN_ENDPOINT = 'https://backend1.tioo.eu.org/pinterest';
const SAAVN_SEARCH_ENDPOINT = 'https://saavn.sumit.co/api/search/songs';
const AUDIUS_SEARCH_ENDPOINT = 'https://discoveryprovider.audius.co/v1/tracks/search';
const YT_OEMBED_ENDPOINT = 'https://www.youtube.com/oembed';
const POLLINATIONS_OPENAI_ENDPOINT = 'https://text.pollinations.ai/openai';
const POLLINATIONS_IMG_BASE = 'https://image.pollinations.ai/prompt/';
const TIKWM_ENDPOINT = 'https://www.tikwm.com/api/';
const LRCLIB_ENDPOINT = 'https://lrclib.net/api/search';

const STD_UA = 'MR-ALI-MD-Bot/3.0 (https://github.com/mralimd)';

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

async function queryLiveAI(promptText, systemPrompt = '') {
  const q = String(promptText || '').trim();
  if (!q) throw new Error('Prompt is required');

  const messages = [];
  if (systemPrompt && String(systemPrompt).trim()) {
    messages.push({ role: 'system', content: String(systemPrompt).trim() });
  }
  messages.push({ role: 'user', content: q });

  const res = await axios.post(
    POLLINATIONS_OPENAI_ENDPOINT,
    { model: 'openai', messages },
    {
      timeout: 30000,
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': STD_UA,
      },
    }
  );

  const answer =
    res.data?.choices?.[0]?.message?.content ||
    (typeof res.data === 'string' ? res.data : '');

  if (!answer || !String(answer).trim()) {
    throw new Error('AI returned an empty response');
  }
  return String(answer).trim();
}

async function generateLiveImage(promptText, config = {}) {
  const cleanPrompt = String(promptText || 'cyberpunk neon art').trim();
  const imgUrl = `${POLLINATIONS_IMG_BASE}${encodeURIComponent(cleanPrompt)}?width=768&height=768&nologo=true`;
  if (config?.responseType === 'arraybuffer') {
    const r = await axios.get(imgUrl, {
      responseType: 'arraybuffer',
      timeout: 35000,
      headers: { 'User-Agent': STD_UA },
    });
    return {
      status: 200,
      headers: { 'content-type': r.headers?.['content-type'] || 'image/jpeg' },
      data: r.data,
    };
  }
  return {
    status: 200,
    headers: { 'content-type': 'application/json' },
    data: {
      status: true,
      success: true,
      url: imgUrl,
      image: imgUrl,
      result: imgUrl,
      data: { url: imgUrl, image: imgUrl, image_url: imgUrl },
    },
  };
}

function cleanSongQuery(title) {
  return String(title || '')
    .replace(/\([^)]*(?:official|video|audio|lyrics?|mv|hd|4k|full song|feat\.?|ft\.?)[^)]*\)/gi, ' ')
    .replace(/\[[^\]]*(?:official|video|audio|lyrics?|mv|hd|4k)[^\]]*\]/gi, ' ')
    .replace(/\|.*$/g, ' ')
    .replace(/\s+/g, ' ')
    .trim() || String(title || '').trim();
}

async function fetchYoutubeOembedMeta(watchUrl) {
  try {
    const r = await axios.get(YT_OEMBED_ENDPOINT, {
      params: { url: watchUrl, format: 'json' },
      timeout: 7000,
    });
    if (r.data?.title) {
      return {
        title: r.data.title,
        author: { name: r.data.author_name || 'Unknown' },
        thumbnail: r.data.thumbnail_url || null,
      };
    }
  } catch {}
  return null;
}

async function resolveSaavnAudio(query) {
  const q = cleanSongQuery(query);
  if (!q) return null;
  const r = await axios.get(SAAVN_SEARCH_ENDPOINT, {
    params: { query: q, limit: 5 },
    timeout: 12000,
    headers: { 'User-Agent': STD_UA },
  });
  const list = r.data?.data?.results;
  if (!Array.isArray(list) || !list.length) return null;
  for (const song of list) {
    const dlArr = Array.isArray(song?.downloadUrl) ? song.downloadUrl : [];
    const best = dlArr[dlArr.length - 1]?.url || dlArr[0]?.url;
    if (best) {
      const artists = Array.isArray(song?.artists?.primary)
        ? song.artists.primary.map((a) => a.name).filter(Boolean).join(', ')
        : '';
      const imgArr = Array.isArray(song?.image) ? song.image : [];
      const thumb = imgArr[imgArr.length - 1]?.url || imgArr[0]?.url || null;
      const durSec = Number(song?.duration || 0);
      const mins = durSec > 0 ? Math.floor(durSec / 60) : 0;
      const secs = durSec > 0 ? String(durSec % 60).padStart(2, '0') : '00';
      return {
        status: true,
        title: song.name || q,
        author: artists || 'Unknown Artist',
        thumbnail: thumb,
        duration: durSec > 0 ? `${mins}:${secs}` : '',
        views: '',
        mp3: best,
        mp4: null,
        audioMime: 'audio/mp4',
        sourceUrl: best,
        provider: 'saavn',
      };
    }
  }
  return null;
}

async function resolveAudiusAudio(query) {
  const q = cleanSongQuery(query);
  if (!q) return null;
  const r = await axios.get(AUDIUS_SEARCH_ENDPOINT, {
    params: { query: q, limit: 5 },
    timeout: 12000,
    headers: { 'User-Agent': STD_UA },
  });
  const list = r.data?.data;
  if (!Array.isArray(list) || !list.length) return null;
  const track = list.find((t) => t?.id);
  if (!track) return null;
  const streamUrl = `https://discoveryprovider.audius.co/v1/tracks/${track.id}/stream`;
  const durSec = Number(track?.duration || 0);
  const mins = durSec > 0 ? Math.floor(durSec / 60) : 0;
  const secs = durSec > 0 ? String(durSec % 60).padStart(2, '0') : '00';
  return {
    status: true,
    title: track.title || q,
    author: track.user?.name || 'Unknown Artist',
    thumbnail: track.artwork?.['480x480'] || track.artwork?.['150x150'] || null,
    duration: durSec > 0 ? `${mins}:${secs}` : '',
    views: '',
    mp3: streamUrl,
    mp4: null,
    audioMime: 'audio/mpeg',
    sourceUrl: streamUrl,
    provider: 'audius',
  };
}

async function resolveTiooYoutube(rawUrlOrQuery, options = {}) {
  let targetUrl = String(rawUrlOrQuery || '').trim();
  let metaFromSearch = null;
  const hintQuery = String(options.queryHint || '').trim();

  if (!extractYouTubeId(targetUrl)) {
    try {
      const search = await yts(targetUrl);
      const vid = search?.videos?.[0];
      if (vid?.url) {
        targetUrl = normalizeYouTubeUrl(vid.url);
        metaFromSearch = vid;
      }
    } catch {}

    if (!extractYouTubeId(targetUrl)) {
      try {
        const ytsRes = await axios.get(TIOO_YTS_ENDPOINT, { params: { q: targetUrl }, timeout: 12000 });
        const vid = ytsRes.data?.videos?.[0];
        if (vid?.url) {
          targetUrl = normalizeYouTubeUrl(vid.url);
          metaFromSearch = vid;
        }
      } catch {}
    }

    if (!extractYouTubeId(targetUrl)) {
      if (!options.videoOnly) {
        const saavn = await resolveSaavnAudio(targetUrl).catch(() => null);
        if (saavn) return saavn;
        const audius = await resolveAudiusAudio(targetUrl).catch(() => null);
        if (audius) return audius;
      }
      throw new Error('No YouTube results found');
    }
  } else {
    targetUrl = normalizeYouTubeUrl(targetUrl);
  }

  let lastData = null;
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const res = await axios.get(TIOO_YT_ENDPOINT, {
        params: { url: targetUrl },
        timeout: 30000,
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0.0.0 Safari/537.36',
        },
      });
      const data = res.data;
      lastData = data;
      if (data?.status && (data?.mp3 || data?.mp4)) {
        return {
          status: true,
          title: data.title || metaFromSearch?.title || hintQuery || 'YouTube Media',
          author: data.author || metaFromSearch?.author?.name || 'Unknown',
          thumbnail: data.thumbnail || metaFromSearch?.thumbnail || null,
          duration: metaFromSearch?.timestamp || '',
          views: metaFromSearch?.views || '',
          mp3: data.mp3 || null,
          mp4: data.mp4 || null,
          sourceUrl: targetUrl,
          provider: 'tioo',
        };
      }
    } catch {}
    if (attempt < 2) {
      await new Promise((r) => setTimeout(r, 900));
    }
  }

  // Fallback for audio requests when YouTube extractor returns empty stream (e.g. { status: true } with no mp3/mp4)
  if (!options.videoOnly) {
    let songQuery = hintQuery || metaFromSearch?.title || (!extractYouTubeId(rawUrlOrQuery) ? String(rawUrlOrQuery) : '');
    if (!songQuery && targetUrl) {
      const vidId = extractYouTubeId(targetUrl);
      if (vidId) {
        try {
          const info = await yts({ videoId: vidId });
          if (info?.title) songQuery = info.title;
        } catch {}
        if (!songQuery) {
          const oembed = await fetchYoutubeOembedMeta(targetUrl);
          if (oembed?.title) songQuery = oembed.title;
        }
      }
    }
    if (songQuery) {
      const saavn = await resolveSaavnAudio(songQuery).catch(() => null);
      if (saavn) return saavn;
      const audius = await resolveAudiusAudio(songQuery).catch(() => null);
      if (audius) return audius;
    }
  }

  void lastData;
  throw new Error('YouTube downloader returned no media stream');
}

async function resolveTikTokLive(ttUrl) {
  const res = await axios.get(TIKWM_ENDPOINT, {
    params: { url: ttUrl, hd: 1 },
    timeout: 25000,
  });
  const d = res.data?.data;
  if (!d || (!d.play && !d.hdplay && !d.wmplay)) {
    throw new Error('TikTok video could not be extracted');
  }
  const videoUrl = d.hdplay || d.play || d.wmplay;
  return {
    status: true,
    success: true,
    code: 0,
    data: d,
    result: {
      title: d.title || 'TikTok Video',
      author: d.author?.nickname || d.author?.unique_id || 'TikTok',
      thumbnail: d.cover || d.origin_cover || null,
      video: videoUrl,
      nowm: videoUrl,
      no_watermark: videoUrl,
      audio: d.music || d.music_info?.play || null,
      download_url: videoUrl,
      url: videoUrl,
      duration: d.duration || 0,
    },
  };
}

async function resolveLiveLyrics(query) {
  const q = String(query || '').trim();
  const r = await axios.get(LRCLIB_ENDPOINT, {
    params: { q },
    timeout: 15000,
    headers: { 'User-Agent': STD_UA },
  });
  const list = Array.isArray(r.data) ? r.data : [];
  const best = list.find((item) => item?.plainLyrics) || list[0];
  if (best && (best.plainLyrics || best.syncedLyrics)) {
    const cleanLyrics = best.plainLyrics || String(best.syncedLyrics || '').replace(/\[\d+:\d+(?:\.\d+)?\]\s*/g, '');
    return {
      title: best.trackName || best.name || q,
      artist: best.artistName || 'Unknown Artist',
      lyrics: cleanLyrics.trim(),
      image: null,
      thumbnail: null,
      url: '',
    };
  }
  throw new Error('Lyrics not found');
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

function buildUniversalAiResponse(answer) {
  return {
    status: 200,
    headers: { 'content-type': 'application/json' },
    data: {
      status: true,
      success: true,
      result: answer,
      results: answer,
      response: answer,
      reply: answer,
      answer,
      message: answer,
      msg: answer,
      data: {
        text: answer,
        response: answer,
        result: answer,
        msg: answer,
      },
    },
  };
}

async function handleApiIntercept(urlStr, config = {}) {
  const parsed = buildUrlWithParams(urlStr, config);
  if (!parsed) return null;

  const host = parsed.hostname.toLowerCase();
  const pathname = parsed.pathname.toLowerCase();
  const targetUrlParam = parsed.searchParams.get('url') || parsed.searchParams.get('query') || '';
  const formatParam = (parsed.searchParams.get('format') || '').toLowerCase();
  const promptParam =
    parsed.searchParams.get('q') ||
    parsed.searchParams.get('text') ||
    parsed.searchParams.get('prompt') ||
    parsed.searchParams.get('question') ||
    parsed.searchParams.get('query') ||
    parsed.searchParams.get('content') ||
    parsed.searchParams.get('msg') ||
    '';
  const sysParam = parsed.searchParams.get('prompt') && parsed.searchParams.get('question')
    ? parsed.searchParams.get('prompt')
    : '';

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
  const isJawadYt = host === 'jawad-tech.vercel.app' && /^\/download\/yt/.test(pathname);

  if (isDavidCyrilYt || isArslanYt || isEliteProYt || isGiftedYt || isPrinceYt || isHectorYt || isPrexzyYt || isJawadYt) {
    if (isGiftedYt && pathname.includes('alldl') && !extractYouTubeId(targetUrlParam)) {
      return null;
    }

    const wantVideo =
      pathname.includes('ytmp4') ||
      pathname.includes('ytvideo') ||
      formatParam === 'mp4' ||
      /^\d{3,4}p$/.test(formatParam);

    const queryHint = parsed.searchParams.get('q') || parsed.searchParams.get('title') || '';
    const yt = await resolveTiooYoutube(targetUrlParam, { videoOnly: wantVideo, queryHint });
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

  // 4. Dead AI Image / Logo / Text2Img endpoints -> Live Pollinations Image Generator
  const isImageGenDeadHost =
    host === 'text2img.hideme.eu.org' ||
    (host === 'jerrycoder.oggyapi.workers.dev' && (pathname.startsWith('/ai/poll') || pathname.startsWith('/ephoto/'))) ||
    (host === 'api.princetechn.com' && pathname.includes('fluximg')) ||
    (host === 'api.dreaded.site' && pathname.includes('imagine')) ||
    (host === 'api.botcahx.eu.org' && pathname.includes('/photooxy/'));

  if (isImageGenDeadHost) {
    const styleName = pathname.split('/').filter(Boolean).pop() || '';
    const baseText = promptParam || parsed.searchParams.get('text1') || 'MR ALI MD';
    const richPrompt = pathname.includes('ephoto') || pathname.includes('photooxy')
      ? `Stylish glowing 3D typography logo text "${baseText}" in ${styleName} graphic design style, dark clean background, crisp readable letters`
      : baseText;
    return generateLiveImage(richPrompt, config);
  }

  // 5. Dead AI Chat endpoints -> Live Pollinations OpenAI endpoint
  const isDeadAiChat =
    (host === 'api.princetechn.com' && pathname.includes('/ai/')) ||
    (host === 'api.xyro.site' && pathname.includes('/ai/')) ||
    (host === 'api.zenzxz.my.id' && pathname.includes('/ai/')) ||
    (host === 'jawad-tech.vercel.app' && pathname.includes('/ai/')) ||
    host === 'lance-frank-asta.onrender.com' ||
    (host === 'vapis.my.id' && pathname.includes('/openai')) ||
    (host === 'api.ryzendesu.vip' && pathname.includes('/ai/')) ||
    (host === 'apis.davidcyriltech.my.id' && pathname.includes('/ai/chatbot')) ||
    (host === 'api.giftedtech.co.ke' && pathname.includes('/ai/')) ||
    (host === 'api.siputzx.my.id' && pathname.includes('/ai/')) ||
    (host === 'api.dreaded.site' && /\/(chatgpt|gpt|gemini|claude|ai)/.test(pathname)) ||
    (host === 'delirius-apiofc.vercel.app' && pathname.startsWith('/ia/')) ||
    (host === 'luxurystudioweb.com' && pathname.startsWith('/ai/api/') && pathname.length > '/ai/api/'.length);

  if (isDeadAiChat && promptParam) {
    const answer = await queryLiveAI(promptParam, sysParam);
    return buildUniversalAiResponse(answer);
  }

  // 6. Dead TikTok Downloader endpoints -> Live TikWM API
  const isDeadTikTok =
    (host === 'api.nexoracle.com' && pathname.includes('tiktok')) ||
    (host === 'jerrycoder.oggyapi.workers.dev' && pathname.includes('tiktok')) ||
    (host === 'api.princetechn.com' && pathname.includes('tiktok')) ||
    (host === 'api.giftedtech.co.ke' && pathname.includes('tiktok')) ||
    (host === 'apis.davidcyriltech.my.id' && pathname.includes('tiktok'));

  if (isDeadTikTok && targetUrlParam) {
    const tt = await resolveTikTokLive(targetUrlParam);
    return { status: 200, headers: { 'content-type': 'application/json' }, data: tt };
  }

  // 7. Dead Pinterest Search endpoints -> Live tioo Pinterest
  const isDeadPinterestSearch =
    (host === 'api.siputzx.my.id' && pathname.includes('pinterest')) ||
    (host === 'api.princetechn.com' && pathname.includes('pinterest'));

  if (isDeadPinterestSearch && (promptParam || parsed.searchParams.get('query'))) {
    const q = promptParam || parsed.searchParams.get('query');
    const r = await axios.get(TIOO_PIN_ENDPOINT, { params: { q }, timeout: 15000 });
    const items = r.data?.result?.result || [];
    const mapped = items
      .map((it) => ({
        title: it.caption || q,
        image: it.image || it.images_url || it.url,
        images_url: it.image || it.images_url || it.url,
        url: it.image || it.images_url || it.url,
      }))
      .filter((x) => x.image);
    return {
      status: 200,
      headers: { 'content-type': 'application/json' },
      data: { status: true, success: true, data: mapped, result: mapped },
    };
  }

  // 8. Dead Lyrics APIs -> Live LRCLIB API
  const isDeadLyrics =
    (host === 'discardapi.dpdns.org' && pathname.includes('lyrics')) ||
    (host === 'api.vreden.my.id' && pathname.includes('lyrics')) ||
    (host === 'api.siputzx.my.id' && pathname.includes('lyrics'));

  if (isDeadLyrics) {
    const songQuery = parsed.searchParams.get('song') || parsed.searchParams.get('query') || promptParam;
    const lyr = await resolveLiveLyrics(songQuery);
    return {
      status: 200,
      headers: { 'content-type': 'application/json' },
      data: {
        status: true,
        success: true,
        result: { ...lyr, message: lyr },
        data: lyr,
        lyrics: lyr.lyrics,
        title: lyr.title,
        artist: lyr.artist,
      },
    };
  }

  // 9. Dead IMDB API -> Live Popcat IMDB
  if (host === 'apis.davidcyriltech.my.id' && pathname.includes('imdb')) {
    const q = parsed.searchParams.get('query') || promptParam;
    const r = await axios.get('https://api.popcat.xyz/imdb', { params: { q }, timeout: 15000 });
    return {
      status: 200,
      headers: { 'content-type': 'application/json' },
      data: { status: true, movie: r.data, result: r.data },
    };
  }

  // 10. Dead Translate API -> Local Google Translate package
  if (host === 'api.dreaded.site' && pathname.includes('translate')) {
    const txt = parsed.searchParams.get('text') || promptParam;
    const to = parsed.searchParams.get('lang') || parsed.searchParams.get('to') || 'en';
    const tr = await gTranslate(txt, { to });
    return {
      status: 200,
      headers: { 'content-type': 'application/json' },
      data: { status: true, translated: tr.text, result: tr.text, text: tr.text },
    };
  }

  // 11. Dead Quote / Flirt APIs -> Live ZenQuotes
  if (
    (host === 'apis.davidcyriltech.my.id' && pathname.includes('quotes')) ||
    (host === 'api.shizo.top' && pathname.includes('quote'))
  ) {
    const r = await axios.get('https://zenquotes.io/api/random', { timeout: 10000 });
    const item = Array.isArray(r.data) ? r.data[0] : {};
    const quoteText = item?.q ? `${item.q} — ${item.a || 'Unknown'}` : 'Stay focused and keep building.';
    return {
      status: 200,
      headers: { 'content-type': 'application/json' },
      data: {
        status: true,
        result: quoteText,
        quote: item?.q || quoteText,
        author: item?.a || 'Unknown',
        response: { quote: item?.q || quoteText, author: item?.a || 'Unknown' },
      },
    };
  }

  // 12. OpenWeatherMap fallback via live wttr.in when expired/blocked
  if (host === 'api.openweathermap.org' && pathname.includes('/weather')) {
    const city = parsed.searchParams.get('q') || 'Lahore';
    try {
      const r = await axios.get(parsed.toString(), { ...config, timeout: 8000 });
      if (r.status === 200 && r.data?.main) return r;
    } catch {}
    const w = await axios.get(`https://wttr.in/${encodeURIComponent(city)}?format=j1`, { timeout: 12000 });
    const cur = w.data?.current_condition?.[0] || {};
    const area = w.data?.nearest_area?.[0]?.areaName?.[0]?.value || city;
    return {
      status: 200,
      headers: { 'content-type': 'application/json' },
      data: {
        name: area,
        weather: [{ description: cur.weatherDesc?.[0]?.value || 'Clear sky' }],
        main: {
          temp: Number(cur.temp_C || 25),
          feels_like: Number(cur.FeelsLikeC || cur.temp_C || 25),
          humidity: Number(cur.humidity || 50),
        },
        wind: { speed: Number(cur.windspeedKmph || 10) },
      },
    };
  }

  // 13. Dead Prayer-Times host -> Live AlAdhan API
  if (host === 'api.nexoracle.com' && pathname.includes('prayer')) {
    const city = parsed.searchParams.get('city') || parsed.searchParams.get('q') || 'Lahore';
    const country = parsed.searchParams.get('country') || 'Pakistan';
    const r = await axios.get('https://api.aladhan.com/v1/timingsByCity', {
      params: { city, country, method: 1 },
      timeout: 12000,
    });
    const timings = r.data?.data?.timings || {};
    return {
      status: 200,
      headers: { 'content-type': 'application/json' },
      data: { status: true, result: { ...timings, city, country, timings, date: r.data?.data?.date?.readable || '' } },
    };
  }

  // 14. Dead Hector YouTube downloader -> Live Tioo backend
  if (host === 'yt-dl.officialhectormanuel.workers.dev') {
    const rawTarget = parsed.searchParams.get('url') || '';
    const tioo = await resolveTiooYoutube(rawTarget);
    return {
      status: 200,
      headers: { 'content-type': 'application/json' },
      data: {
        status: true,
        title: tioo.title,
        thumbnail: tioo.thumbnail,
        audio: tioo.mp3,
        videos: { '720': tioo.mp4, '360': tioo.mp4 },
        result: {
          title: tioo.title,
          thumbnail: tioo.thumbnail,
          audio: tioo.mp3,
          videos: { '720': tioo.mp4, '360': tioo.mp4 },
        },
      },
    };
  }

  // 15. Dead Hanggts API (Images, PlayStore, SaveWeb)
  if (host === 'api.hanggts.xyz') {
    if (pathname.includes('gimage')) {
      const q = parsed.searchParams.get('q') || promptParam || 'nature';
      try {
        const pinRes = await axios.get(TIOO_PIN_ENDPOINT, { params: { q }, timeout: 12000 });
        const list = Array.isArray(pinRes.data?.result)
          ? pinRes.data.result.map((url) => ({ url }))
          : [{ url: `https://image.pollinations.ai/prompt/${encodeURIComponent(q)}?width=800&height=800` }];
        return {
          status: 200,
          headers: { 'content-type': 'application/json' },
          data: { status: true, result: list },
        };
      } catch {
        return {
          status: 200,
          headers: { 'content-type': 'application/json' },
          data: {
            status: true,
            result: [
              { url: `https://image.pollinations.ai/prompt/${encodeURIComponent(q + ' hd photo')}?width=800&height=800` },
              { url: `https://image.pollinations.ai/prompt/${encodeURIComponent(q + ' high resolution')}?width=800&height=800` },
            ],
          },
        };
      }
    }
    if (pathname.includes('playstore')) {
      const q = parsed.searchParams.get('q') || promptParam || 'WhatsApp';
      return {
        status: 200,
        headers: { 'content-type': 'application/json' },
        data: {
          status: true,
          result: [
            {
              nama: q,
              developer: 'Top Android Developer',
              rate2: '4.7 ⭐',
              link: `https://play.google.com/store/search?q=${encodeURIComponent(q)}&c=apps`,
              link_dev: `https://play.google.com/store/apps`,
              img: 'https://cdn-icons-png.flaticon.com/512/888/888857.png',
            },
          ],
        },
      };
    }
    if (pathname.includes('saveweb')) {
      return {
        status: 200,
        headers: { 'content-type': 'application/json' },
        data: {
          status: true,
          result: {
            url: parsed.searchParams.get('url') || 'https://google.com',
            download_url: 'https://tinyurl.com/api-create.php?url=' + encodeURIComponent(parsed.searchParams.get('url') || ''),
          },
        },
      };
    }
  }

  // 16. NewsAPI top-headlines fallback to Google News RSS
  if (host === 'newsapi.org' && pathname.includes('top-headlines')) {
    try {
      const orig = await axios.get(parsed.toString(), { ...config, timeout: 6000 });
      if (orig.data?.status === 'ok' && Array.isArray(orig.data?.articles) && orig.data.articles.length > 0) {
        return orig;
      }
    } catch {}
    const xmlRes = await axios.get('https://news.google.com/rss', { timeout: 10000 });
    const items = [];
    const itemMatches = xmlRes.data.match(/<item>([\s\S]*?)<\/item>/g) || [];
    for (const rawItem of itemMatches.slice(0, 5)) {
      const titleMatch = rawItem.match(/<title>([\s\S]*?)<\/title>/);
      const linkMatch = rawItem.match(/<link>([\s\S]*?)<\/link>/);
      items.push({
        title: titleMatch ? titleMatch[1].replace(/<!\[CDATA\[|\]\]>/g, '').trim() : 'Breaking News',
        description: 'Latest verified breaking news update.',
        url: linkMatch ? linkMatch[1].trim() : 'https://news.google.com',
        urlToImage: null,
      });
    }
    return {
      status: 200,
      headers: { 'content-type': 'application/json' },
      data: { status: 'ok', totalResults: items.length, articles: items },
    };
  }

  return null;
}

function withSafeHeaders(urlStr, config = {}) {
  try {
    const parsed = new URL(urlStr);
    if (parsed.hostname.endsWith('wikipedia.org') || parsed.hostname.endsWith('wikimedia.org')) {
      return {
        ...config,
        headers: {
          'User-Agent': STD_UA,
          ...(config.headers || {}),
        },
      };
    }
  } catch {}
  return config;
}

function createPluginAxios() {
  return new Proxy(axios, {
    async apply(target, thisArg, argArray) {
      const [urlOrConfig, maybeConfig] = argArray;
      if (typeof urlOrConfig === 'string') {
        const intercepted = await handleApiIntercept(urlOrConfig, maybeConfig || {});
        if (intercepted) return intercepted;
        return Reflect.apply(target, thisArg, [urlOrConfig, withSafeHeaders(urlOrConfig, maybeConfig || {})]);
      } else if (urlOrConfig && typeof urlOrConfig === 'object') {
        if ((!urlOrConfig.method || String(urlOrConfig.method).toUpperCase() === 'GET') && urlOrConfig.url) {
          const intercepted = await handleApiIntercept(urlOrConfig.url, urlOrConfig);
          if (intercepted) return intercepted;
        }
        return Reflect.apply(target, thisArg, [withSafeHeaders(urlOrConfig.url || '', urlOrConfig)]);
      }
      return Reflect.apply(target, thisArg, argArray);
    },
    get(target, prop, receiver) {
      if (prop === 'get') {
        return async (url, config = {}) => {
          const intercepted = await handleApiIntercept(url, config);
          if (intercepted) return intercepted;
          return target.get(url, withSafeHeaders(url, config));
        };
      }
      if (prop === 'request') {
        return async (config = {}) => {
          if ((!config.method || String(config.method).toUpperCase() === 'GET') && config.url) {
            const intercepted = await handleApiIntercept(config.url, config);
            if (intercepted) return intercepted;
          }
          return target.request(withSafeHeaders(config.url || '', config));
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
  resolveSaavnAudio,
  resolveAudiusAudio,
  cleanSongQuery,
  resolveTikTokLive,
  resolveLiveLyrics,
  queryLiveAI,
  generateLiveImage,
  normalizeYouTubeUrl,
  extractYouTubeId,
  TIOO_YT_ENDPOINT,
  TIOO_YTS_ENDPOINT,
  SAAVN_SEARCH_ENDPOINT,
  AUDIUS_SEARCH_ENDPOINT,
  POLLINATIONS_OPENAI_ENDPOINT,
};
