const STOP_WORDS = new Set([
  'song',
  'songs',
  'mp3',
  'audio',
  'music',
  'full',
  'hd',
  'hq',
  'official',
  'video',
  'lyric',
  'lyrics',
  'new',
  'latest',
  'download',
  'by',
  'feat',
  'ft',
  'the',
  'a',
  'an',
  'of',
]);

const COVER_PENALTY_RE = /\b(8-?bit|karaoke|instrumental|originally\s*perf?ormed|tribute|ringtone|lofi|lo-fi|slowed|reverb|sped\s*up|female\s*cover|male\s*cover|piano\s*cover|guitar\s*cover|acoustic\s*cover|piano\s*version|cover\s*version|mashup|remix|acoustic|reprise|unplugged|different\s*version|bgm|dj\s*mix|8d\s*audio)\b/i;
const KARAOKE_ARTIST_RE = /\b(karaoke|instrumental|tribute|ringtone|lullaby|music\s*box|8-?bit|backing\s*track)\b/i;
const SEQUEL_NUM_RE = /\b([2-9]|10|ii|iii|iv|part\s*[2-9]|vol\.?\s*[2-9])\b/gi;

function extractSequelMarkers(str) {
  const matches = String(str || '').toLowerCase().match(SEQUEL_NUM_RE) || [];
  return new Set(matches.map((m) => m.replace(/\s+/g, ' ').trim()));
}

function hasUnrequestedSequelNumber(query, title) {
  const titleMarkers = extractSequelMarkers(title);
  if (!titleMarkers.size) return false;
  const queryMarkers = extractSequelMarkers(query);
  for (const marker of titleMarkers) {
    if (!queryMarkers.has(marker)) return true;
  }
  return false;
}

function stripSoundtrackParen(title) {
  return String(title || '')
    .replace(/\(\s*from\s+["']?[^)"']+["']?\s*\)/gi, ' ')
    .replace(/\(\s*(?:official|full|audio|video|song|hd|hq|lyrics?)[^)]*\)/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function isTokenPartialMatch(a, b) {
  if (!a || !b || a.length < 4 || b.length < 4) return false;
  return a.startsWith(b) || b.startsWith(a);
}

function cleanSongQuery(raw) {
  return (
    String(raw || '')
      .replace(/\([^)]*(?:official|video|audio|lyrics?|mv|hd|4k|full song|feat\.?|ft\.?)[^)]*\)/gi, ' ')
      .replace(/\[[^\]]*(?:official|video|audio|lyrics?|mv|hd|4k)[^\]]*\]/gi, ' ')
      .replace(/\|.*$/g, ' ')
      .replace(/\s+/g, ' ')
      .trim() || String(raw || '').trim()
  );
}

function tokenizeNormalized(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/&amp;|&quot;|&#0?39;/g, ' ')
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !STOP_WORDS.has(w));
}

/**
 * Selects optimal JioSaavn bitrate for WhatsApp delivery:
 * 160kbps AAC-LC (~3.5MB) sounds studio-clear while downloading and uploading 2x faster
 * than 320kbps (~7.5MB) and cutting RAM pressure in half on 512MB hosts.
 */
function pickOptimalSaavnDownloadUrl(downloadUrls) {
  const list = Array.isArray(downloadUrls) ? downloadUrls.filter((d) => d && typeof d.url === 'string' && d.url) : [];
  if (!list.length) return '';

  const preferredQualities = ['160kbps', '128kbps', '96kbps', '320kbps'];
  for (const q of preferredQualities) {
    const match = list.find((item) => String(item.quality || '').toLowerCase() === q);
    if (match?.url) return match.url;
  }
  return list[list.length - 1]?.url || list[0]?.url || '';
}

function scoreSaavnMatch(query, song) {
  const queryTokens = tokenizeNormalized(cleanSongQuery(query));
  if (!queryTokens.length || !song) {
    return { score: 0, isStrongMatch: false };
  }

  const title = String(song.name || song.title || '');
  const baseTitle = stripSoundtrackParen(title) || title;
  const artists = Array.isArray(song?.artists?.primary)
    ? song.artists.primary.map((a) => a?.name).filter(Boolean).join(' ')
    : String(song.artist || '');
  const titleTokenList = tokenizeNormalized(baseTitle);
  const titleTokens = new Set(titleTokenList);
  const artistTokens = new Set(tokenizeNormalized(artists));
  const combinedTokens = new Set([...titleTokens, ...artistTokens]);

  let exactTitleHits = 0;
  let titleHits = 0;
  let combinedHits = 0;
  for (const qt of queryTokens) {
    const exactTitle = titleTokens.has(qt);
    const partialTitle = !exactTitle && [...titleTokens].some((t) => isTokenPartialMatch(t, qt));
    if (exactTitle) {
      exactTitleHits++;
      titleHits++;
    } else if (partialTitle) {
      titleHits += 0.45;
    }

    const exactComb = combinedTokens.has(qt);
    const partialComb = !exactComb && [...combinedTokens].some((t) => isTokenPartialMatch(t, qt));
    if (exactComb) combinedHits++;
    else if (partialComb) combinedHits += 0.5;
  }

  const coverage = combinedHits / queryTokens.length;
  const titleCoverage = titleHits / queryTokens.length;
  const exactTitleCoverage = exactTitleHits / queryTokens.length;

  let score = coverage * 90 + titleCoverage * 40 + exactTitleCoverage * 45;

  // Exact normalized title match bonus (e.g. query "pasoori" vs title "Pasoori" over "Pasoorian")
  if (titleTokenList.join(' ') === queryTokens.join(' ')) {
    score += 35;
  }

  // Prefer higher playCount (originals usually have far more plays than obscure covers)
  const plays = Number(song.playCount || 0);
  if (plays > 0) {
    score += Math.min(25, Math.log10(plays + 1) * 4);
  }

  // Strongly reject karaoke/covers/instrumental/tribute tracks unless explicitly requested
  const queryLower = String(query || '').toLowerCase();
  const unwantedCoverOrKaraoke =
    (COVER_PENALTY_RE.test(title) || KARAOKE_ARTIST_RE.test(artists)) &&
    !COVER_PENALTY_RE.test(queryLower) &&
    !KARAOKE_ARTIST_RE.test(queryLower);
  if (unwantedCoverOrKaraoke) {
    score -= 160;
  }

  // Reject unmatched sequel numbers (e.g. "Tu Hai Kahan 2" when user searched "Tu Hai Kahan")
  const unwantedSequel = hasUnrequestedSequelNumber(queryLower, baseTitle);
  if (unwantedSequel) {
    score -= 110;
  }

  const titleSelfCoverage = exactTitleHits / Math.max(1, titleTokenList.length);

  // Strong match requires exact title hits, no unwanted karaoke/cover/sequel, and high coverage
  const isStrongMatch =
    !unwantedCoverOrKaraoke &&
    !unwantedSequel &&
    exactTitleHits > 0 &&
    (queryTokens.length <= 2
      ? coverage >= 0.95 && titleCoverage >= 0.5 && titleSelfCoverage >= 0.5
      : coverage >= 0.8 && (titleCoverage >= 0.45 || titleSelfCoverage >= 0.65));

  return { score, isStrongMatch };
}

function selectBestSaavnSong(query, results, options = {}) {
  const list = Array.isArray(results) ? results : [];
  let best = null;
  let bestScore = -Infinity;
  let bestStrong = false;

  for (const song of list) {
    const dlUrl = pickOptimalSaavnDownloadUrl(song?.downloadUrl);
    if (!dlUrl) continue;

    const { score, isStrongMatch } = scoreSaavnMatch(query, song);
    if (score > bestScore) {
      bestScore = score;
      bestStrong = isStrongMatch;
      best = { song, downloadUrl: dlUrl, score, isStrongMatch };
    }
  }

  if (!best) return null;
  if (options.requireStrongMatch && !bestStrong) return null;
  if (!bestStrong && bestScore < 60) return null;

  const { song, downloadUrl } = best;
  const imgs = Array.isArray(song?.image) ? song.image : [];
  const thumb = imgs[imgs.length - 1]?.url || imgs[0]?.url || null;
  const artists = Array.isArray(song?.artists?.primary)
    ? song.artists.primary.map((a) => a.name).filter(Boolean).join(', ')
    : '';
  const durSec = Number(song?.duration || 0);
  const durStr = durSec > 0 ? `${Math.floor(durSec / 60)}:${String(durSec % 60).padStart(2, '0')}` : '';

  return {
    title: song.name || cleanSongQuery(query),
    artist: artists || 'Unknown Artist',
    duration: durStr,
    thumbnail: thumb,
    views: '',
    downloadUrl,
    source: 'saavn',
    isStrongMatch: bestStrong,
    score: bestScore,
  };
}

const YT_JUNK_RE = /\b(#?shorts?|reaction|reacts|review|explained|tutorial|roast|spoof|parody|meme|tiktok|status|whatsapp\s*status|ringtone|8d\s*audio|bass\s*boosted|nightcore|chipmunk|teaser|trailer|promo|making\s*of|behind\s*the\s*scenes|interview|podcast|gameplay)\b/i;
const YT_COMPILATION_RE = /\b(jukebox|full\s*album|nonstop|non-stop|1\s*hour|2\s*hour|playlist|collection|back\s*to\s*back|evergreen\s*hits)\b/i;
const YT_OFFICIAL_SONG_RE = /\b(official\s*(music\s*)?(video|audio)|lyrical|lyrics|topic|vevo|coke\s*studio|ost)\b/i;
const YT_OFFICIAL_CHANNEL_RE = /\b(vevo|topic|coke\s*studio|t-?series|sony\s*music|zee\s*music|tips\s*official|yrf|saregama|speed\s*records|ary\s*digital|hum\s*tv|geo\s*tv|har\s*pal\s*geo|universal\s*music|warner\s*music|atlantic\s*records)\b/i;

function parseDurationSeconds(video) {
  if (!video) return 0;
  const direct = Number(video.seconds ?? video.duration?.seconds ?? 0);
  if (Number.isFinite(direct) && direct > 0) return direct;
  const ts = String(video.timestamp || video.duration?.timestamp || '').trim();
  if (!ts) return 0;
  const parts = ts.split(':').map((p) => Number(p));
  if (parts.some((n) => !Number.isFinite(n))) return 0;
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return 0;
}

function selectBestYouTubeVideo(query, videos, options = {}) {
  const list = Array.isArray(videos) ? videos.filter((v) => v && (v.url || v.videoId)) : [];
  if (!list.length) return null;

  const mode = options.mode === 'video' ? 'video' : 'song';
  const cleaned = cleanSongQuery(query);
  let queryTokens = tokenizeNormalized(cleaned);
  if (!queryTokens.length) {
    queryTokens = String(cleaned || '').toLowerCase().replace(/[^\p{L}\p{N}\s]+/gu, ' ').split(/\s+/).filter(Boolean);
  }
  const queryLower = String(query || '').toLowerCase();

  let best = list[0];
  let bestScore = -Infinity;

  for (let i = 0; i < Math.min(list.length, 10); i++) {
    const vid = list[i];
    const title = String(vid.title || '');
    const author = String(vid.author?.name || vid.author || '');
    const urlLower = String(vid.url || '').toLowerCase();
    const titleTokenList = tokenizeNormalized(title);
    const titleTokens = new Set(titleTokenList);
    const combinedTokens = new Set([...titleTokens, ...tokenizeNormalized(author)]);

    let exactTitleHits = 0;
    let titleHits = 0;
    let combinedHits = 0;
    for (const qt of queryTokens) {
      const exactTitle = titleTokens.has(qt);
      const partialTitle = !exactTitle && [...titleTokens].some((t) => isTokenPartialMatch(t, qt));
      if (exactTitle) {
        exactTitleHits++;
        titleHits++;
      } else if (partialTitle) {
        titleHits += 0.45;
      }
      const exactComb = combinedTokens.has(qt);
      const partialComb = !exactComb && [...combinedTokens].some((t) => isTokenPartialMatch(t, qt));
      if (exactComb) combinedHits++;
      else if (partialComb) combinedHits += 0.5;
    }

    const denom = Math.max(1, queryTokens.length);
    const coverage = combinedHits / denom;
    const titleCoverage = titleHits / denom;
    const exactTitleCoverage = exactTitleHits / denom;

    let score = coverage * 95 + titleCoverage * 55 + exactTitleCoverage * 48 - i * 3;

    // YouTube's organic #1 result gets a modest relevance boost when query tokens actually match
    if (i === 0 && coverage >= 0.75) {
      score += 14;
    }

    if (queryTokens.length > 0 && titleTokenList.join(' ') === queryTokens.join(' ')) {
      score += 10;
    }
    const cleanLower = cleanSongQuery(queryLower).toLowerCase();
    if (cleanLower && title.toLowerCase().includes(cleanLower)) {
      score += 24;
    }

    if (mode === 'song' && YT_OFFICIAL_SONG_RE.test(title)) {
      score += 24;
    }
    if (mode === 'song' && YT_OFFICIAL_CHANNEL_RE.test(author)) {
      score += 18;
    }

    if (
      (COVER_PENALTY_RE.test(title) || KARAOKE_ARTIST_RE.test(author)) &&
      !COVER_PENALTY_RE.test(queryLower) &&
      !KARAOKE_ARTIST_RE.test(queryLower)
    ) {
      score -= mode === 'song' ? 52 : 18;
    }
    if (mode === 'song' && hasUnrequestedSequelNumber(queryLower, title)) {
      score -= 32;
    }
    if ((YT_JUNK_RE.test(title) || urlLower.includes('/shorts/')) && !YT_JUNK_RE.test(queryLower)) {
      score -= 48;
    }
    if (YT_COMPILATION_RE.test(title) && !YT_COMPILATION_RE.test(queryLower)) {
      score -= 38;
    }

    const seconds = parseDurationSeconds(vid);
    if (mode === 'song' && seconds > 0) {
      if (seconds < 45 && !/\b(short|ringtone|status|clip)\b/i.test(queryLower)) {
        score -= 48;
      } else if (seconds >= 90 && seconds <= 480) {
        score += 14;
      } else if (seconds > 900 && !YT_COMPILATION_RE.test(queryLower) && !/\b(full|live|naat|qawali|qawwali|bayans?|lecture|podcast)\b/i.test(queryLower)) {
        score -= 34;
      }
    }

    const views = Number(vid.views || 0);
    if (views > 0) {
      score += Math.min(34, Math.log10(views + 1) * 4.2);
    }

    if (score > bestScore) {
      bestScore = score;
      best = vid;
    }
  }

  return best;
}

function selectBestAudiusTrack(query, tracks, options = {}) {
  const list = Array.isArray(tracks) ? tracks.filter((t) => t && t.id) : [];
  if (!list.length) return null;

  const requireStrong = options.requireStrongMatch !== false;
  const queryLower = String(query || '').toLowerCase();
  let best = null;
  let bestScore = -Infinity;
  let bestStrong = false;

  for (const track of list) {
    const title = String(track.title || '');
    const artist = String(track.user?.name || '');
    const normalized = {
      name: title,
      playCount: Number(track.play_count || 0),
      artists: { primary: artist ? [{ name: artist }] : [] },
    };
    const { score, isStrongMatch } = scoreSaavnMatch(query, normalized);
    const hasUnwantedRemix = COVER_PENALTY_RE.test(title) && !COVER_PENALTY_RE.test(queryLower);
    const strong = Boolean(isStrongMatch && !hasUnwantedRemix);
    if (score > bestScore) {
      bestScore = score;
      bestStrong = strong;
      best = track;
    }
  }

  if (!best) return null;
  if (requireStrong && !bestStrong) return null;
  if (!bestStrong && bestScore < 65) return null;

  return {
    track: best,
    score: bestScore,
    isStrongMatch: bestStrong,
  };
}

function isLikelyHtmlBuffer(buf, contentType) {
  const ct = String(contentType || '').toLowerCase();
  if (ct.includes('text/html')) return true;
  if (!Buffer.isBuffer(buf) || buf.length < 16) return true;
  const head = buf.slice(0, 64).toString('utf8').trim().toLowerCase();
  return head.startsWith('<!doctype') || head.startsWith('<html');
}

/**
 * Determines whether a downloaded audio buffer can be sent natively to WhatsApp
 * with zero FFmpeg CPU overhead.
 * - MP3 (ID3 / MPEG frame sync) -> audio/mpeg (.mp3)
 * - Pure AAC in MP4/M4A container (audio/mp4, saavncdn, .m4a) -> audio/mp4 (.m4a)
 * - OGG/Opus -> audio/ogg; codecs=opus (.ogg)
 * - Video MP4 or WebM -> needsTranscode: true
 */
function detectNativeWhatsAppAudio(buf, contentType = '', sourceUrl = '') {
  if (!Buffer.isBuffer(buf) || buf.length < 12) {
    return { valid: false, needsTranscode: false, mimetype: 'audio/mpeg', ext: 'mp3' };
  }

  const ct = String(contentType || '').toLowerCase();
  const urlStr = String(sourceUrl || '').toLowerCase();

  // Genuine MP3 (ID3 tag or MPEG Layer I/II/III frame sync — exclude ADTS AAC 0xFF 0xF1/0xF9 where layer bits == 00)
  if (
    buf.toString('ascii', 0, 3) === 'ID3' ||
    (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0 && (buf[1] & 0x06) !== 0x00)
  ) {
    return { valid: true, needsTranscode: false, mimetype: 'audio/mpeg', ext: 'mp3' };
  }

  // Raw ADTS AAC stream -> must transcode to MP3
  if (buf[0] === 0xff && (buf[1] & 0xf6) === 0xf0) {
    return { valid: true, needsTranscode: true, inputExt: 'aac', mimetype: 'audio/mpeg', ext: 'mp3' };
  }

  // OGG / Opus
  if (buf.toString('ascii', 0, 4) === 'OggS') {
    return { valid: true, needsTranscode: false, mimetype: 'audio/ogg; codecs=opus', ext: 'ogg' };
  }

  // ISO BMFF / MP4 / M4A container (ftyp — including fragmented iso5/dash and progressive mp4/m4a)
  // Transcode to standard MP3 (audio/mpeg) so every WhatsApp Android/WA Business/iOS recipient can play it reliably.
  if (buf.toString('ascii', 4, 8) === 'ftyp') {
    const isExplicitAudio =
      ct.includes('audio/mp4') ||
      ct.includes('audio/x-m4a') ||
      ct.includes('audio/aac') ||
      urlStr.includes('saavncdn.com') ||
      urlStr.endsWith('.m4a');
    return {
      valid: true,
      needsTranscode: true,
      inputExt: isExplicitAudio ? 'm4a' : 'mp4',
      mimetype: 'audio/mpeg',
      ext: 'mp3',
    };
  }

  // WebM / Matroska (must transcode for WhatsApp iOS/Android audio player compatibility)
  if (buf.readUInt32BE(0) === 0x1a45dfa3) {
    return { valid: true, needsTranscode: true, inputExt: 'webm', mimetype: 'audio/mpeg', ext: 'mp3' };
  }

  // WAV
  if (buf.toString('ascii', 0, 4) === 'RIFF') {
    return { valid: true, needsTranscode: true, inputExt: 'wav', mimetype: 'audio/mpeg', ext: 'mp3' };
  }

  // Fallback by Content-Type if magic bytes were offset
  if (ct.includes('audio/mpeg') || ct.includes('audio/mp3')) {
    return { valid: true, needsTranscode: false, mimetype: 'audio/mpeg', ext: 'mp3' };
  }
  if (ct.includes('audio/mp4') || ct.includes('audio/m4a') || ct.includes('audio/aac')) {
    return { valid: true, needsTranscode: true, inputExt: 'm4a', mimetype: 'audio/mpeg', ext: 'mp3' };
  }

  return { valid: false, needsTranscode: false, mimetype: 'audio/mpeg', ext: 'mp3' };
}

function decodeHtmlEntities(str) {
  return String(str || '')
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/&#0?39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .trim();
}

/**
 * Converts an official JioSaavn `song.generateAuthToken` signed URL into a direct,
 * fast `https://aac.saavncdn.com/..._160.mp4` CDN stream URL.
 */
function convertJioSaavnAuthUrl(authUrl, preferredBitrate = '160') {
  if (!authUrl || typeof authUrl !== 'string') return '';
  const base = authUrl.split('?')[0].trim();
  if (!base || !/^https?:\/\//i.test(base)) return '';
  return base
    .replace(/^https?:\/\/web\.saavncdn\.com/i, 'https://aac.saavncdn.com')
    .replace(/_(48|96|160|320)\.(mp4|m4a)$/i, `_${preferredBitrate}.$2`);
}

/**
 * Ranks raw results from official JioSaavn `search.getResults` (`https://www.jiosaavn.com/api.php`)
 * and returns the best candidate with its `encryptedMediaUrl` so only 1 token request is needed.
 */
function selectBestOfficialJioSaavnCandidate(query, rawResults, options = {}) {
  const list = Array.isArray(rawResults) ? rawResults : [];
  let best = null;
  let bestScore = -Infinity;
  let bestStrong = false;

  for (const item of list) {
    const encUrl = item?.more_info?.encrypted_media_url || item?.encrypted_media_url;
    if (!encUrl || typeof encUrl !== 'string') continue;

    const cleanTitle = decodeHtmlEntities(item?.title || item?.name || '');
    const primaryArr = Array.isArray(item?.more_info?.artistMap?.primary_artists)
      ? item.more_info.artistMap.primary_artists
      : [];
    const primaryNames = primaryArr.map((a) => decodeHtmlEntities(a?.name)).filter(Boolean);
    const fallbackArtist = decodeHtmlEntities(item?.more_info?.music || item?.subtitle || '');

    const normalizedForScoring = {
      name: cleanTitle,
      playCount: Number(item?.play_count || item?.playCount || 0),
      artists: {
        primary: primaryNames.length
          ? primaryNames.map((name) => ({ name }))
          : fallbackArtist
          ? [{ name: fallbackArtist }]
          : [],
      },
    };

    const { score, isStrongMatch } = scoreSaavnMatch(query, normalizedForScoring);
    if (score > bestScore) {
      bestScore = score;
      bestStrong = isStrongMatch;
      best = {
        item,
        cleanTitle,
        artist: primaryNames.length ? primaryNames.join(', ') : fallbackArtist || 'Unknown Artist',
        encryptedMediaUrl: encUrl,
        score,
        isStrongMatch,
      };
    }
  }

  if (!best) return null;
  if (options.requireStrongMatch && !bestStrong) return null;

  const durSec = Number(best.item?.more_info?.duration || best.item?.duration || 0);
  const durStr = durSec > 0 ? `${Math.floor(durSec / 60)}:${String(durSec % 60).padStart(2, '0')}` : '';
  const rawImg = String(best.item?.image || '').trim();
  const thumbnail = rawImg ? rawImg.replace(/150x150|50x50/g, '500x500') : null;

  return {
    title: best.cleanTitle || cleanSongQuery(query),
    artist: best.artist || 'Unknown Artist',
    duration: durStr,
    thumbnail,
    views: 'HD Audio',
    encryptedMediaUrl: best.encryptedMediaUrl,
    source: 'saavn',
    isStrongMatch: bestStrong,
    score: bestScore,
  };
}

module.exports = {
  cleanSongQuery,
  pickOptimalSaavnDownloadUrl,
  scoreSaavnMatch,
  selectBestSaavnSong,
  selectBestYouTubeVideo,
  selectBestAudiusTrack,
  decodeHtmlEntities,
  convertJioSaavnAuthUrl,
  selectBestOfficialJioSaavnCandidate,
  isLikelyHtmlBuffer,
  detectNativeWhatsAppAudio,
};

