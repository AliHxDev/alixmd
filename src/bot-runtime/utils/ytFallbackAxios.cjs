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
    (host === 'api.botcahx.eu.org' && pathname.includes('/photooxy/')) ||
    (host === 'api.deline.web.id' && pathname.includes('/maker/iqc'));

  if (isImageGenDeadHost) {
    const styleName = pathname.split('/').filter(Boolean).pop() || '';
    const baseText = promptParam || parsed.searchParams.get('text1') || 'MR ALI MD';
    const richPrompt = pathname.includes('/maker/iqc')
      ? `Clean modern iOS iPhone dark mode iMessage chat bubble screenshot displaying the message "${baseText}", sharp UI typography`
      : pathname.includes('ephoto') || pathname.includes('photooxy')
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
    (host === 'luxurystudioweb.com' && pathname.startsWith('/ai/api/') && pathname.length > '/ai/api/'.length) ||
    (host === 'apis.sandarux.sbs' && pathname.includes('/ai/')) ||
    (host === 'zelapioffciall.koyeb.app' && pathname.includes('/ai/')) ||
    host === 'ymd-ai.onrender.com' ||
    host === 'proboy-ai.vercel.app';

  if (isDeadAiChat && promptParam) {
    const answer = await queryLiveAI(promptParam, sysParam);
    return buildUniversalAiResponse(answer);
  }

  // 6. Dead TikTok Stalker endpoint (api.princetechn.com/api/stalk/tiktokstalk) -> Live JerryCoder TikTok Stalk
  if (host === 'api.princetechn.com' && pathname.includes('tiktokstalk')) {
    const username = (parsed.searchParams.get('username') || parsed.searchParams.get('user') || promptParam || '')
      .replace(/^@/, '')
      .trim();
    const r = await axios.get('https://jerrycoder.oggyapi.workers.dev/stalk/tiktok', {
      params: { user: username },
      timeout: 15000,
    });
    const res = r.data?.result || {};
    return {
      status: 200,
      headers: { 'content-type': 'application/json' },
      data: {
        status: true,
        success: true,
        result: {
          id: res.id || username,
          username: res.username || username,
          name: res.nickname || res.name || username,
          avatar: res.avatar || null,
          followers: res.followers ?? 0,
          following: res.following ?? 0,
          likes: res.likes ?? 0,
          bio: res.bio || '',
          verified: Boolean(res.verified),
          private: Boolean(res.private),
        },
      },
    };
  }

  // 6b. Dead TikTok Downloader endpoints -> Live TikWM API
  const isDeadTikTok =
    (host === 'api.nexoracle.com' && pathname.includes('tiktok')) ||
    (host === 'jerrycoder.oggyapi.workers.dev' && pathname.includes('tiktok') && !pathname.includes('/stalk/')) ||
    (host === 'api.princetechn.com' && pathname.includes('tiktok')) ||
    (host === 'api.giftedtech.co.ke' && pathname.includes('tiktok')) ||
    (host === 'apis.davidcyriltech.my.id' && pathname.includes('tiktok'));

  if (isDeadTikTok && targetUrlParam) {
    const tt = await resolveTikTokLive(targetUrlParam);
    return { status: 200, headers: { 'content-type': 'application/json' }, data: tt };
  }

  // 7. Dead Pinterest / Google Image / Wallpaper Search endpoints -> Live tioo Pinterest
  const isDeadPinterestSearch =
    (host === 'api.siputzx.my.id' && pathname.includes('pinterest')) ||
    (host === 'api.princetechn.com' && pathname.includes('pinterest'));

  if (isDeadPinterestSearch && (promptParam || parsed.searchParams.get('query'))) {
    const q = promptParam || parsed.searchParams.get('query');
    const r = await axios.get(TIOO_PIN_ENDPOINT, { params: { q }, timeout: 15000 });
    const rawItems = Array.isArray(r.data?.result)
      ? r.data.result
      : Array.isArray(r.data?.result?.result)
      ? r.data.result.result
      : [];
    const mapped = rawItems
      .map((it) => {
        const img = typeof it === 'string' ? it : it.image_url || it.images?.large || it.image || it.images_url || it.url;
        return {
          title: (typeof it === 'object' && (it.caption || it.title || it.grid_title)) || q,
          image: img,
          image_url: img,
          images_url: img,
          url: img,
        };
      })
      .filter((x) => x.image);
    return {
      status: 200,
      headers: { 'content-type': 'application/json' },
      data: { status: true, success: true, data: mapped, result: mapped },
    };
  }

  // 7b. Dead PrinceTech Google Image Search & Wallpaper Search -> Live tioo Pinterest HD images
  if (host === 'api.princetechn.com' && (pathname.includes('/search/googleimage') || pathname.includes('/search/wallpaper'))) {
    const rawQuery = parsed.searchParams.get('query') || promptParam || 'wallpaper';
    const isWallpaper = pathname.includes('/search/wallpaper');
    const q = isWallpaper ? `${rawQuery} hd wallpaper` : rawQuery;
    const r = await axios.get(TIOO_PIN_ENDPOINT, { params: { q }, timeout: 15000 });
    const rawItems = Array.isArray(r.data?.result)
      ? r.data.result
      : Array.isArray(r.data?.result?.result)
      ? r.data.result.result
      : [];
    const urls = rawItems
      .map((it) => (typeof it === 'string' ? it : it.image_url || it.images?.large || it.image || it.url))
      .filter(Boolean);
    if (!urls.length) {
      urls.push(`${POLLINATIONS_IMG_BASE}${encodeURIComponent(q)}?width=1024&height=1024&nologo=true`);
    }
    const results = isWallpaper
      ? urls.map((u) => ({ type: 'HD Wallpaper', image: [u, u] }))
      : urls;
    return {
      status: 200,
      headers: { 'content-type': 'application/json' },
      data: { status: true, success: true, results, result: results },
    };
  }

  // 7c. Dead PrinceTech Fun / Wishes / Quotes / Shayari endpoints (/api/fun/*)
  if (host === 'api.princetechn.com' && pathname.includes('/api/fun/')) {
    const topic = pathname.split('/').filter(Boolean).pop() || 'quotes';
    const FALLBACK_FUN_LINES = {
      motivation: 'Success is not final, failure is not fatal: it is the courage to continue that counts. Keep pushing forward every single day!',
      shayari: 'Dil ki dhadkan aur meri sada hai tu,\nMeri pehli aur aakhri wafa hai tu,\nChaha hai tujhe chahat se bhi barh kar,\nMeri chahat aur chahat ki inteha hai tu.',
      quotes: 'The best way to predict the future is to create it. — Abraham Lincoln',
      gratitude: 'Gratitude turns what we have into enough, and more. Thank you for always bringing light and positivity into every moment!',
      heartbreak: 'Sometimes the person you would take a bullet for ends up being the one behind the trigger. Heal, grow stronger, and never lose your worth.',
      lovequote: 'In all the world, there is no heart for me like yours. In all the world, there is no love for you like mine.',
      bfsday: 'Happy Boyfriend\'s Day! Thank you for being my rock, my best friend, and my favorite adventure.',
      gfsday: 'Happy Girlfriend\'s Day! You make every single day brighter, warmer, and full of love.',
      mothersday: 'Happy Mother\'s Day! Your love, strength, and prayers are the foundation of everything good in my life.',
      fathersday: 'Happy Father\'s Day! Thank you for your endless guidance, sacrifices, and unwavering support.',
      valentine: 'Happy Valentine\'s Day! Every moment with you feels like magic.',
      halloween: 'Happy Halloween! May your night be filled with spooky fun, thrills, and sweet treats!',
      christmas: 'Merry Christmas! Wishing you peace, warmth, joy, and unforgettable memories with your loved ones.',
      newyear: 'Happy New Year! May this new chapter bring you health, massive success, and endless happiness.',
      goodnight: 'Good Night! Let go of today\'s worries, rest peacefully, and wake up ready to shine tomorrow.',
      thankyou: 'Thank you from the bottom of my heart for your kindness, support, and generosity!',
    };
    let textResult = FALLBACK_FUN_LINES[topic] || FALLBACK_FUN_LINES.quotes;
    try {
      const aiText = await queryLiveAI(
        `Write one short, inspiring, heartfelt ${topic} message or quote (2-4 lines max, no markdown headers).`
      );
      if (aiText && aiText.length > 10) textResult = aiText;
    } catch {}
    return {
      status: 200,
      headers: { 'content-type': 'application/json' },
      data: { status: true, success: true, result: textResult, message: textResult },
    };
  }

  // 7d. Dead APK Downloaders (PrinceTech / NexOracle / EliteProTech F-Droid) -> Live Aptoide API
  const isDeadApk =
    (host === 'api.princetechn.com' && pathname.includes('/download/apkdl')) ||
    (host === 'api.nexoracle.com' && pathname.includes('/downloader/apk')) ||
    (host === 'eliteprotech-apis.zone.id' && pathname.includes('/fdriod'));

  if (isDeadApk) {
    const appQuery =
      parsed.searchParams.get('appName') ||
      parsed.searchParams.get('q') ||
      parsed.searchParams.get('query') ||
      promptParam ||
      'WhatsApp';
    const r = await axios.get('https://ws75.aptoide.com/api/7/apps/search', {
      params: { query: appQuery, limit: 1 },
      timeout: 15000,
    });
    const app = r.data?.datalist?.list?.[0];
    if (!app || !app.file?.path) {
      return {
        status: 200,
        headers: { 'content-type': 'application/json' },
        data: { status: 404, success: false, result: null },
      };
    }
    const sizeMb = app.file?.filesize ? (Number(app.file.filesize) / (1024 * 1024)).toFixed(2) : '15.00';
    const dlUrl = app.file.path;
    const appName = app.name || appQuery;
    const pkg = app.package || 'com.android.app';
    const icon = app.icon || null;
    const dev = app.developer?.name || 'Android Developer';
    const updated = app.updated || new Date().toISOString().slice(0, 10);
    const ver = app.file?.vername || 'Latest';
    return {
      status: 200,
      headers: { 'content-type': 'application/json' },
      data: {
        status: 200,
        success: true,
        result: {
          appname: appName,
          name: appName,
          appicon: icon,
          icon,
          developer: dev,
          package: pkg,
          size: sizeMb,
          lastup: updated,
          download_url: dlUrl,
          dllink: dlUrl,
          apkUrl: dlUrl,
          version: ver,
          summary: `${appName} (${ver}) for Android`,
          license: 'Free',
          added: updated,
          source: `https://en.aptoide.com/`,
        },
      },
    };
  }

  // 7e. Dead Twitter / X Video Downloaders (PrinceTech & EliteProTech) -> Live FxTwitter / VxTwitter API
  const isDeadTwitter =
    (host === 'api.princetechn.com' && (pathname.includes('/download/twitter') || pathname.includes('/download/twitterdl'))) ||
    (host === 'eliteprotech-apis.zone.id' && pathname === '/x');

  if (isDeadTwitter && targetUrlParam) {
    const match = String(targetUrlParam).match(/(?:twitter\.com|x\.com)\/([^/?#]+)\/status\/(\d+)/i);
    const user = match?.[1] || 'x';
    const tweetId = match?.[2] || '';
    if (tweetId) {
      const fxRes = await axios.get(`https://api.fxtwitter.com/${user}/status/${tweetId}`, { timeout: 15000 });
      const tweet = fxRes.data?.tweet || {};
      const mediaVideos = tweet.media?.videos || tweet.media?.all?.filter((m) => m.type === 'video' || m.type === 'gif') || [];
      const bestVid = mediaVideos[0]?.url || tweet.media?.photos?.[0]?.url || null;
      if (bestVid) {
        return {
          status: 200,
          headers: { 'content-type': 'application/json' },
          data: {
            status: 'success',
            success: true,
            videos: [{ url: bestVid, quality: 'HD' }],
            result: {
              title: tweet.text || 'Twitter / X Media',
              caption: tweet.text || '',
              hd: bestVid,
              sd: bestVid,
              url: bestVid,
              video: bestVid,
              videoUrls: [{ url: bestVid, quality: 'HD' }],
            },
          },
        };
      }
    }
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

  // 11b. Dead Shizo Meme Search & Pies image endpoints (api.shizo.top)
  if (host === 'api.shizo.top' && (pathname.includes('/meme-search') || pathname.includes('/pies/'))) {
    if (pathname.includes('/meme-search')) {
      const memeRes = await axios.get('https://meme-api.com/gimme', { timeout: 12000 });
      const imgUrl = memeRes.data?.url;
      if (imgUrl && config?.responseType === 'arraybuffer') {
        const imgBufRes = await axios.get(imgUrl, { responseType: 'arraybuffer', timeout: 15000 });
        return {
          status: 200,
          headers: { 'content-type': imgBufRes.headers?.['content-type'] || 'image/jpeg' },
          data: imgBufRes.data,
        };
      }
      return {
        status: 200,
        headers: { 'content-type': 'application/json' },
        data: { status: true, url: imgUrl, title: memeRes.data?.title || 'Meme' },
      };
    }

    const country = pathname.split('/').filter(Boolean).pop() || 'aesthetic';
    const pinRes = await axios.get(TIOO_PIN_ENDPOINT, {
      params: { q: `${country} traditional fashion portrait photography` },
      timeout: 15000,
    });
    const list = Array.isArray(pinRes.data?.result) ? pinRes.data.result : [];
    const firstUrl =
      list.map((it) => (typeof it === 'string' ? it : it.image_url || it.images?.large || it.image)).find(Boolean) ||
      `${POLLINATIONS_IMG_BASE}${encodeURIComponent(country + ' portrait photography')}?width=768&height=768&nologo=true`;
    if (config?.responseType === 'arraybuffer') {
      const imgBufRes = await axios.get(firstUrl, { responseType: 'arraybuffer', timeout: 15000 });
      return {
        status: 200,
        headers: { 'content-type': imgBufRes.headers?.['content-type'] || 'image/jpeg' },
        data: imgBufRes.data,
      };
    }
    return { status: 200, headers: { 'content-type': 'application/json' }, data: { status: true, url: firstUrl } };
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
        const rawList = Array.isArray(pinRes.data?.result) ? pinRes.data.result : [];
        const list = rawList
          .map((it) => ({ url: typeof it === 'string' ? it : it.image_url || it.images?.large || it.image }))
          .filter((x) => x.url);
        if (!list.length) {
          list.push({ url: `https://image.pollinations.ai/prompt/${encodeURIComponent(q)}?width=800&height=800` });
        }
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

  // 17. Dead Ringtone API (www.dark-yasiya-api.site/download/ringtone) -> Live JioSaavn / Audius
  if (host === 'www.dark-yasiya-api.site' && pathname.includes('ringtone')) {
    const q = parsed.searchParams.get('text') || promptParam || 'iphone ringtone';
    const r = await axios.get(SAAVN_SEARCH_ENDPOINT, {
      params: { query: `${q} ringtone`, limit: 5 },
      timeout: 12000,
      headers: { 'User-Agent': STD_UA },
    });
    const songs = Array.isArray(r.data?.data?.results) ? r.data.data.results : [];
    const results = songs
      .map((s) => {
        const dlArr = Array.isArray(s?.downloadUrl) ? s.downloadUrl : [];
        const dl = dlArr[dlArr.length - 1]?.url || dlArr[0]?.url;
        return dl ? { title: s.name || q, dl_link: dl } : null;
      })
      .filter(Boolean);
    if (!results.length) {
      const audius = await resolveAudiusAudio(q).catch(() => null);
      if (audius?.mp3) results.push({ title: audius.title || q, dl_link: audius.mp3 });
    }
    return {
      status: 200,
      headers: { 'content-type': 'application/json' },
      data: { status: true, result: results },
    };
  }

  // 18. Dead Delirius & Starlights endpoints (ytstalk, xstalk, tiktoksearch)
  if (host === 'delirius-apiofc.vercel.app' || host === 'apis-starlights-team.koyeb.app') {
    if (pathname.includes('ytstalk')) {
      const channelQuery = parsed.searchParams.get('channel') || promptParam || 'MrBeast';
      const search = await yts(channelQuery);
      const ch = search?.channels?.[0];
      const firstVid = search?.videos?.[0];
      return {
        status: 200,
        headers: { 'content-type': 'application/json' },
        data: {
          status: true,
          data: {
            username: ch?.name || firstVid?.author?.name || channelQuery,
            subscriber_count: ch?.subCountLabel || 'Verified Creator',
            video_count: ch?.videoCount ?? (search?.videos?.length || 10),
            channel: ch?.url || firstVid?.author?.url || `https://www.youtube.com/@${encodeURIComponent(channelQuery)}`,
            avatar: ch?.image || firstVid?.thumbnail || 'https://cdn-icons-png.flaticon.com/512/1384/1384060.png',
          },
        },
      };
    }

    if (pathname.includes('xstalk')) {
      const user = (parsed.searchParams.get('username') || promptParam || 'x').replace(/^@/, '').trim();
      return {
        status: 200,
        headers: { 'content-type': 'application/json' },
        data: {
          status: true,
          data: {
            name: user,
            username: user,
            description: `Official X / Twitter profile for @${user}`,
            avatar: `https://unavatar.io/x/${encodeURIComponent(user)}`,
            banner: null,
            followers_count: 'Active',
            following_count: 'Active',
            tweets_count: 'Public',
            likes_count: '-',
            created: 'Verified Account',
            verified: true,
            url: `https://x.com/${encodeURIComponent(user)}`,
          },
        },
      };
    }

    if (pathname.includes('tiktoksearch')) {
      const q = parsed.searchParams.get('query') || parsed.searchParams.get('text') || promptParam || 'trending';
      const search = await yts(`${q} tiktok shorts`);
      const topVideos = (search?.videos || []).slice(0, 3);
      const resolvedItems = [];
      for (const v of topVideos) {
        try {
          const yt = await resolveTiooYoutube(v.url, { videoOnly: true, queryHint: v.title });
          if (yt?.mp4) {
            resolvedItems.push({
              title: v.title || q,
              author: v.author?.name || 'Creator',
              duration: v.seconds || 30,
              like: v.views || 1200,
              coment: 45,
              share: 80,
              region: 'Global',
              hd: yt.mp4,
              nowm: yt.mp4,
              link: v.url,
            });
          }
        } catch {}
        if (resolvedItems.length >= 2) break;
      }
      return {
        status: 200,
        headers: { 'content-type': 'application/json' },
        data: {
          status: true,
          meta: resolvedItems,
          data: resolvedItems,
        },
      };
    }
  }

  // 19. Dead Arslan Facebook Downloader (arslan-apis-v2.vercel.app/download/fbdown) -> Live Aswin / DavidCyril FB API
  if (host === 'arslan-apis-v2.vercel.app' && pathname.includes('fbdown')) {
    const fbUrl = targetUrlParam;
    let hdUrl = null;
    let sdUrl = null;
    let title = 'Facebook Video';
    let thumb = null;
    try {
      const aswin = await axios.get('https://api-aswin-sparky.koyeb.app/api/downloader/fbdl', {
        params: { url: fbUrl },
        timeout: 18000,
      });
      if (aswin.data?.status && aswin.data?.data) {
        hdUrl = aswin.data.data.high || aswin.data.data.hd || aswin.data.data.low;
        sdUrl = aswin.data.data.low || aswin.data.data.sd || hdUrl;
        title = aswin.data.data.title || title;
        thumb = aswin.data.data.thumbnail || null;
      }
    } catch {}
    if (!hdUrl && !sdUrl) {
      try {
        const dc = await axios.get('https://apis.davidcyriltech.my.id/facebook', {
          params: { url: fbUrl },
          timeout: 18000,
        });
        const dl = dc.data?.result?.downloads;
        hdUrl = dl?.hd?.url || dl?.sd?.url || null;
        sdUrl = dl?.sd?.url || hdUrl;
        title = dc.data?.result?.title || title;
      } catch {}
    }
    return {
      status: 200,
      headers: { 'content-type': 'application/json' },
      data: {
        status: Boolean(hdUrl || sdUrl),
        result: {
          status: Boolean(hdUrl || sdUrl),
          download: { hd: hdUrl, sd: sdUrl },
          metadata: { title, thumbnail: thumb, duration: 'HD' },
        },
      },
    };
  }

  // 20. Dead Couple Profile Pics (okatsu-rolezapiiz.vercel.app/random/ppcp) & Random Wallpaper (pikabotzapi.vercel.app)
  if (host === 'okatsu-rolezapiiz.vercel.app' && pathname.includes('ppcp')) {
    const r = await axios.get(TIOO_PIN_ENDPOINT, {
      params: { q: 'anime couple matching pfp icons' },
      timeout: 15000,
    });
    const list = (Array.isArray(r.data?.result) ? r.data.result : [])
      .map((it) => (typeof it === 'string' ? it : it.image_url || it.images?.large || it.image))
      .filter(Boolean);
    const male = list[0] || `${POLLINATIONS_IMG_BASE}anime%20boy%20pfp%20aesthetic?width=600&height=600&nologo=true`;
    const female = list[1] || list[0] || `${POLLINATIONS_IMG_BASE}anime%20girl%20pfp%20aesthetic?width=600&height=600&nologo=true`;
    return {
      status: 200,
      headers: { 'content-type': 'application/json' },
      data: { status: true, male, female },
    };
  }

  if (host === 'pikabotzapi.vercel.app' && pathname.includes('randomwall')) {
    const r = await axios.get(TIOO_PIN_ENDPOINT, {
      params: { q: '4k aesthetic phone wallpaper' },
      timeout: 15000,
    });
    const list = (Array.isArray(r.data?.result) ? r.data.result : [])
      .map((it) => (typeof it === 'string' ? it : it.image_url || it.images?.large || it.image))
      .filter(Boolean);
    const pick = list[Math.floor(Math.random() * Math.max(list.length, 1))] ||
      `${POLLINATIONS_IMG_BASE}4k%20aesthetic%20wallpaper?width=1024&height=1024&nologo=true`;
    return {
      status: 200,
      headers: { 'content-type': 'application/json' },
      data: { status: true, imgUrl: pick, url: pick },
    };
  }

  // 21. Dead Phone Info endpoint (api.yabes-desu.workers.dev/tools/phone-info)
  if (host === 'api.yabes-desu.workers.dev' && pathname.includes('phone-info')) {
    const model = parsed.searchParams.get('model') || promptParam || 'Smartphone';
    let imageUrl = null;
    try {
      const pin = await axios.get(TIOO_PIN_ENDPOINT, { params: { q: `${model} official smartphone photo` }, timeout: 10000 });
      const list = Array.isArray(pin.data?.result) ? pin.data.result : [];
      imageUrl = list.map((it) => (typeof it === 'string' ? it : it.image_url || it.image)).find(Boolean) || null;
    } catch {}
    let specs = {
      Network: { Technology: 'GSM / HSPA / LTE / 5G' },
      Display: { Type: 'AMOLED / Super Retina HD, 120Hz', Protection: 'Gorilla Glass / Ceramic Shield' },
      Platform: { OS: 'Latest OS', Chipset: 'Flagship Octa-Core Processor' },
      Memory: { Internal: '128GB / 256GB / 512GB, 8GB / 12GB RAM' },
      Battery: { Type: 'Li-Ion High-Capacity Fast Charging' },
    };
    try {
      const aiJson = await queryLiveAI(
        `Return ONLY a valid JSON object (no markdown fences) with specifications for smartphone "${model}" in format: {"Display":{"Type":"...","Size":"..."},"Platform":{"OS":"...","Chipset":"..."},"Memory":{"Internal":"..."},"Camera":{"Main":"...","Selfie":"..."},"Battery":{"Capacity":"...","Charging":"..."}}`
      );
      const cleaned = aiJson.replace(/```json|```/gi, '').trim();
      const parsedSpecs = JSON.parse(cleaned);
      if (parsedSpecs && typeof parsedSpecs === 'object') specs = parsedSpecs;
    } catch {}
    return {
      status: 200,
      headers: { 'content-type': 'application/json' },
      data: {
        success: true,
        phoneName: model.toUpperCase(),
        imageUrl,
        specs,
        prices: {},
      },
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
