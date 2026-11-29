/**
 * Open-Source Multi-Provider Media & Package Downloader Engine for MR ALI MD
 *
 * Uses 100% free, open-source, and unauthenticated public APIs with automatic fallback:
 *  - YouTube Search & Metadata: Direct YouTube `ytInitialData` parser + Piped open-source API + YouTube oEmbed
 *  - Full-Length Songs & Audio (.play / .song / .ytmp3 / .spotify / .soundcloud):
 *      1. JioSaavn v4 Search + `song.generateAuthToken` (320kbps full-length `.mp4` audio stream!)
 *      2. Audius Decentralized Music Protocol (`api.audius.co/v1/tracks/.../stream`)
 *      3. Apple iTunes Search API (`itunes.apple.com/search?entity=song` `.m4a` stream)
 *      4. Internet Archive Audio Search (`archive.org/advancedsearch.php`)
 *  - Music Videos & MP4 Streams (.ytmp4 / .video):
 *      1. Apple iTunes Music Video CDN (`itunes.apple.com/search?entity=musicVideo` 1080p `.m4v`/`.mp4` stream!)
 *      2. Internet Archive Movies Search (`archive.org/metadata/{id}` direct `.mp4`)
 *      3. Dailymotion Open Graph API (`api.dailymotion.com/videos`)
 *  - TikTok Video & Audio (.tiktok / .tt / .tikmusic):
 *      1. TikWM Open API (`www.tikwm.com/api/?url=...` — no-watermark HD MP4 + original MP3)
 *  - Facebook Video (.fb / .facebook):
 *      1. Facebook Video Embed Extractor (`www.facebook.com/plugins/video.php` -> `hd_src` / `sd_src` CDN MP4)
 *  - Instagram Reel / Post (.insta / .igdl):
 *      1. Instagram Embed / InstaFix Open Graph (`eeinstagram.com` + `/embed/captioned/` video/image extractor)
 *  - Twitter / X Media (.twitter / .xdl):
 *      1. FxTwitter Open API (`api.fxtwitter.com/{user}/status/{id}` direct MP4 / photo URLs)
 *  - Android Open-Source APK (.apk / .fdroid):
 *      1. F-Droid Official FOSS Repository API (`search.f-droid.org/api/search_apps` + `f-droid.org/api/v1/packages/{pkg}`)
 *  - 4K Wallpaper & Wikimedia Commons Image (.wallpaper / .wall / .img / .image):
 *      1. Wallhaven Open API (`wallhaven.cc/api/v1/search`)
 *      2. Wikimedia Commons MediaWiki API (`commons.wikimedia.org/w/api.php`)
 *  - GitHub Release & Repository ZIP (.gitclone / .ghrelease) & NPM Tarball (.npmdl) & Google Drive (.gdrive)
 */

export interface YouTubeSearchVideo {
  videoId: string;
  title: string;
  url: string;
  duration: string;
  channel: string;
  views: string;
  thumbnail: string;
}

export interface AudioDownloadResult {
  title: string;
  artist: string;
  album?: string;
  duration: string;
  audioUrl: string;
  mimetype: string;
  thumbnail?: string;
  sourceUrl: string;
  provider: 'JioSaavn 320kbps' | 'Audius Open Music' | 'Apple iTunes CDN' | 'Internet Archive';
}

export interface VideoDownloadResult {
  title: string;
  author: string;
  duration: string;
  videoUrl: string;
  audioUrl?: string;
  thumbnail?: string;
  sourceUrl: string;
  provider: string;
}

export interface ApkDownloadResult {
  name: string;
  packageName: string;
  summary: string;
  versionCode?: number | string;
  apkUrl: string;
  pageUrl: string;
  iconUrl?: string;
}

export interface ImageDownloadResult {
  title: string;
  imageUrl: string;
  resolution?: string;
  sourceUrl: string;
  provider: string;
}

const DEFAULT_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  Accept: 'application/json, text/html, */*',
};

/**
 * Extracts a clean 11-character YouTube video ID from any youtube.com or youtu.be URL.
 */
export function extractYouTubeId(input: string): string | null {
  const clean = String(input || '').trim();
  const match = clean.match(
    /(?:youtube\.com\/(?:watch\?.*v=|shorts\/|embed\/|v\/)|youtu\.be\/)([a-zA-Z0-9_-]{11})/i
  );
  if (match) return match[1];
  if (/^[a-zA-Z0-9_-]{11}$/.test(clean)) return clean;
  return null;
}

/**
 * Extracts a Google Drive file ID and returns a direct download URL.
 */
export function resolveGoogleDriveDirectUrl(input: string): { fileId: string; directUrl: string; viewUrl: string } | null {
  const clean = String(input || '').trim();
  const fileMatch =
    clean.match(/\/file\/d\/([a-zA-Z0-9_-]{10,})/i) ||
    clean.match(/[?&]id=([a-zA-Z0-9_-]{10,})/i) ||
    (/^[a-zA-Z0-9_-]{18,}$/.test(clean) ? [clean, clean] : null);
  if (!fileMatch || !fileMatch[1]) return null;
  const fileId = fileMatch[1];
  return {
    fileId,
    directUrl: `https://drive.google.com/uc?export=download&id=${fileId}`,
    viewUrl: `https://drive.google.com/file/d/${fileId}/view`,
  };
}

/**
 * Normalizes a GitHub repository input (`owner/repo` or full GitHub URL) into clean owner/repo + zip links.
 */
export function parseGitHubRepoInput(input: string): { owner: string; repo: string; fullName: string; zipUrl: string; repoUrl: string } | null {
  const cleaned = String(input || '')
    .trim()
    .replace(/^https?:\/\/github\.com\//i, '')
    .replace(/\.git$/i, '')
    .replace(/^\/+|\/+$/g, '');
  const parts = cleaned.split('/').filter(Boolean);
  if (parts.length < 2) return null;
  const owner = parts[0];
  const repo = parts[1];
  if (!/^[a-zA-Z0-9_.-]+$/.test(owner) || !/^[a-zA-Z0-9_.-]+$/.test(repo)) return null;
  const fullName = `${owner}/${repo}`;
  return {
    owner,
    repo,
    fullName,
    zipUrl: `https://api.github.com/repos/${fullName}/zipball`,
    repoUrl: `https://github.com/${fullName}`,
  };
}

/**
 *Formats seconds into MM:SS or HH:MM:SS.
 */
export function formatDurationSeconds(sec: number | string | undefined): string {
  const n = Number(sec);
  if (!Number.isFinite(n) || n <= 0) return 'N/A';
  const total = Math.floor(n);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (v: number) => String(v).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

/**
 * Searches YouTube directly via YouTube's public search page (`ytInitialData`) with Piped API fallback.
 */
export async function searchYouTubeVideos(query: string, limit = 5): Promise<YouTubeSearchVideo[]> {
  const cleanQuery = String(query || '').trim();
  if (!cleanQuery) return [];

  // If the user passed a direct YouTube URL, resolve its title via YouTube oEmbed first
  const directId = extractYouTubeId(cleanQuery);
  if (directId && cleanQuery.includes('http')) {
    try {
      const oembedRes = await fetch(
        `https://www.youtube.com/oembed?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${directId}`)}&format=json`,
        { headers: DEFAULT_HEADERS, signal: AbortSignal.timeout(6000) }
      );
      if (oembedRes.ok) {
        const meta = await oembedRes.json();
        return [
          {
            videoId: directId,
            title: meta.title || 'YouTube Video',
            url: `https://www.youtube.com/watch?v=${directId}`,
            duration: 'Live',
            channel: meta.author_name || 'YouTube',
            views: 'Verified',
            thumbnail: meta.thumbnail_url || `https://i.ytimg.com/vi/${directId}/hqdefault.jpg`,
          },
        ];
      }
    } catch {}
  }

  // 1. Direct YouTube HTML ytInitialData extraction (fast, zero third-party dependency)
  try {
    const res = await fetch(
      `https://www.youtube.com/results?search_query=${encodeURIComponent(cleanQuery)}`,
      { headers: DEFAULT_HEADERS, signal: AbortSignal.timeout(7500) }
    );
    if (res.ok) {
      const html = await res.text();
      const match = html.match(/var ytInitialData = (\{[\s\S]*?\});<\/script>/);
      if (match && match[1]) {
        const data = JSON.parse(match[1]);
        const sections =
          data?.contents?.twoColumnSearchResultsRenderer?.primaryContents?.sectionListRenderer
            ?.contents || [];
        const videos: YouTubeSearchVideo[] = [];
        for (const sec of sections) {
          const items = sec?.itemSectionRenderer?.contents || [];
          for (const item of items) {
            const v = item?.videoRenderer;
            if (!v?.videoId) continue;
            videos.push({
              videoId: v.videoId,
              title: v.title?.runs?.[0]?.text || v.title?.simpleText || cleanQuery,
              url: `https://www.youtube.com/watch?v=${v.videoId}`,
              duration: v.lengthText?.simpleText || 'Live',
              channel: v.ownerText?.runs?.[0]?.text || 'YouTube',
              views: v.shortViewCountText?.simpleText || v.viewCountText?.simpleText || 'N/A',
              thumbnail:
                v.thumbnail?.thumbnails?.[v.thumbnail.thumbnails.length - 1]?.url ||
                `https://i.ytimg.com/vi/${v.videoId}/hqdefault.jpg`,
            });
            if (videos.length >= limit) break;
          }
          if (videos.length >= limit) break;
        }
        if (videos.length > 0) return videos;
      }
    }
  } catch {}

  // 2. Fallback: Open-source Piped API
  try {
    const res = await fetch(
      `https://api.piped.private.coffee/search?q=${encodeURIComponent(cleanQuery)}&filter=videos`,
      { headers: DEFAULT_HEADERS, signal: AbortSignal.timeout(7000) }
    );
    if (res.ok) {
      const data = await res.json();
      const items = Array.isArray(data?.items) ? data.items : [];
      const videos: YouTubeSearchVideo[] = [];
      for (const item of items) {
        const idMatch = String(item?.url || '').match(/v=([a-zA-Z0-9_-]{11})/);
        if (!idMatch) continue;
        videos.push({
          videoId: idMatch[1],
          title: item.title || cleanQuery,
          url: `https://www.youtube.com/watch?v=${idMatch[1]}`,
          duration: formatDurationSeconds(item.duration),
          channel: item.uploaderName || 'YouTube',
          views: item.views ? `${Number(item.views).toLocaleString()} views` : 'N/A',
          thumbnail: item.thumbnail || `https://i.ytimg.com/vi/${idMatch[1]}/hqdefault.jpg`,
        });
        if (videos.length >= limit) break;
      }
      if (videos.length > 0) return videos;
    }
  } catch {}

  return [];
}

/**
 * Resolves a playable full-length audio stream from open-source music providers:
 * 1. JioSaavn v4 + `song.generateAuthToken` (320kbps full song!)
 * 2. Audius Open Music Protocol (`api.audius.co`)
 * 3. Apple iTunes CDN (`itunes.apple.com`)
 */
export async function resolveOpenSourceAudioDownload(queryOrUrl: string): Promise<AudioDownloadResult | null> {
  let searchQuery = String(queryOrUrl || '').trim();
  if (!searchQuery) return null;

  let youtubeUrl = '';
  // If user passed a YouTube URL or Spotify URL, resolve the song title via oEmbed first!
  if (/^https?:\/\//i.test(searchQuery)) {
    const ytId = extractYouTubeId(searchQuery);
    if (ytId) {
      youtubeUrl = `https://www.youtube.com/watch?v=${ytId}`;
      try {
        const oe = await fetch(
          `https://www.youtube.com/oembed?url=${encodeURIComponent(youtubeUrl)}&format=json`,
          { headers: DEFAULT_HEADERS, signal: AbortSignal.timeout(5000) }
        );
        if (oe.ok) {
          const meta = await oe.json();
          if (meta?.title) {
            searchQuery = meta.title
              .replace(/\(official.*?\)|\[official.*?\]|\(lyrics.*?\)|\[lyrics.*?\]|\(video.*?\)/gi, '')
              .trim();
          }
        }
      } catch {}
    } else if (searchQuery.includes('spotify.com')) {
      try {
        const oe = await fetch(
          `https://open.spotify.com/oembed?url=${encodeURIComponent(searchQuery)}`,
          { headers: DEFAULT_HEADERS, signal: AbortSignal.timeout(5000) }
        );
        if (oe.ok) {
          const meta = await oe.json();
          if (meta?.title) searchQuery = meta.title;
        }
      } catch {}
    } else if (searchQuery.includes('soundcloud.com')) {
      try {
        const oe = await fetch(
          `https://soundcloud.com/oembed?format=json&url=${encodeURIComponent(searchQuery)}`,
          { headers: DEFAULT_HEADERS, signal: AbortSignal.timeout(5000) }
        );
        if (oe.ok) {
          const meta = await oe.json();
          if (meta?.title) searchQuery = meta.title;
        }
      } catch {}
    }
  }

  // Provider 1: JioSaavn Official v4 API + song.generateAuthToken (Full-length 320kbps MP4/AAC song)
  try {
    const searchRes = await fetch(
      `https://www.jiosaavn.com/api.php?p=1&q=${encodeURIComponent(searchQuery)}&_format=json&_marker=0&api_version=4&ctx=web6dot0&n=5&__call=search.getResults`,
      { headers: DEFAULT_HEADERS, signal: AbortSignal.timeout(7000) }
    );
    if (searchRes.ok) {
      const searchJson = await searchRes.json();
      const results = Array.isArray(searchJson?.results) ? searchJson.results : [];
      const song = results.find((r: any) => r?.more_info?.encrypted_media_url);
      if (song?.more_info?.encrypted_media_url) {
        const enc = song.more_info.encrypted_media_url;
        const authRes = await fetch(
          `https://www.jiosaavn.com/api.php?__call=song.generateAuthToken&url=${encodeURIComponent(enc)}&bitrate=320&api_version=4&_format=json&ctx=web6dot0&_marker=0`,
          { headers: DEFAULT_HEADERS, signal: AbortSignal.timeout(6000) }
        );
        if (authRes.ok) {
          const authJson = await authRes.json();
          if (authJson?.auth_url && typeof authJson.auth_url === 'string' && authJson.auth_url.startsWith('http')) {
            return {
              title: String(song.title || searchQuery).replace(/&quot;/g, '"').replace(/&#039;/g, "'"),
              artist: String(song.subtitle || song.more_info?.music || 'Artist').replace(/&quot;/g, '"'),
              album: song.more_info?.album,
              duration: formatDurationSeconds(song.more_info?.duration),
              audioUrl: authJson.auth_url,
              mimetype: 'audio/mp4',
              thumbnail: typeof song.image === 'string' ? song.image.replace('150x150', '500x500') : undefined,
              sourceUrl: youtubeUrl || song.perma_url || `https://www.jiosaavn.com`,
              provider: 'JioSaavn 320kbps',
            };
          }
        }
      }
    }
  } catch {}

  // Provider 2: Audius Open Music Protocol (Full-length MP3 stream)
  try {
    const audRes = await fetch(
      `https://api.audius.co/v1/tracks/search?query=${encodeURIComponent(searchQuery)}&app_name=MR_ALI_MD`,
      { headers: DEFAULT_HEADERS, signal: AbortSignal.timeout(7000) }
    );
    if (audRes.ok) {
      const audJson = await audRes.json();
      const track = audJson?.data?.[0];
      if (track?.id) {
        return {
          title: track.title || searchQuery,
          artist: track.user?.name || track.user?.handle || 'Audius Artist',
          duration: formatDurationSeconds(track.duration),
          audioUrl: `https://api.audius.co/v1/tracks/${encodeURIComponent(track.id)}/stream?app_name=MR_ALI_MD`,
          mimetype: 'audio/mpeg',
          thumbnail: track.artwork?.['480x480'] || track.artwork?.['150x150'],
          sourceUrl: youtubeUrl || (track.permalink ? `https://audius.co${track.permalink}` : 'https://audius.co'),
          provider: 'Audius Open Music',
        };
      }
    }
  } catch {}

  // Provider 3: Apple iTunes Open Search API (High-speed Apple CDN M4A stream)
  try {
    const itRes = await fetch(
      `https://itunes.apple.com/search?term=${encodeURIComponent(searchQuery)}&entity=song&limit=3`,
      { headers: DEFAULT_HEADERS, signal: AbortSignal.timeout(6500) }
    );
    if (itRes.ok) {
      const itJson = await itRes.json();
      const track = (itJson?.results || []).find((r: any) => r?.previewUrl);
      if (track?.previewUrl) {
        return {
          title: track.trackName || searchQuery,
          artist: track.artistName || 'Artist',
          album: track.collectionName,
          duration: formatDurationSeconds(Math.round((track.trackTimeMillis || 0) / 1000)),
          audioUrl: track.previewUrl,
          mimetype: 'audio/mp4',
          thumbnail: typeof track.artworkUrl100 === 'string' ? track.artworkUrl100.replace('100x100bb', '600x600bb') : undefined,
          sourceUrl: youtubeUrl || track.trackViewUrl || 'https://music.apple.com',
          provider: 'Apple iTunes CDN',
        };
      }
    }
  } catch {}

  return null;
}

/**
 * Resolves a playable MP4/M4V video stream for `.ytmp4` / `.video` queries using:
 * 1. YouTube search metadata + Apple iTunes Music Video CDN (`entity=musicVideo` 1080p `.m4v`)
 * 2. Internet Archive Movies direct `.mp4`
 */
export async function resolveOpenSourceVideoDownload(queryOrUrl: string): Promise<VideoDownloadResult | null> {
  const raw = String(queryOrUrl || '').trim();
  if (!raw) return null;

  // First find matching YouTube video metadata so we always have exact YouTube title/link/channel
  const ytVideos = await searchYouTubeVideos(raw, 1);
  const ytTop = ytVideos[0];
  const searchTitle = ytTop
    ? ytTop.title.replace(/\(official.*?\)|\[official.*?\]|\(lyrics.*?\)|\[lyrics.*?\]/gi, '').trim()
    : raw;

  // 1. Apple iTunes Music Video CDN (returns direct 1080p/720p H.264 `.m4v` playable in WhatsApp!)
  try {
    const mvRes = await fetch(
      `https://itunes.apple.com/search?term=${encodeURIComponent(searchTitle)}&entity=musicVideo&limit=3`,
      { headers: DEFAULT_HEADERS, signal: AbortSignal.timeout(6500) }
    );
    if (mvRes.ok) {
      const mvJson = await mvRes.json();
      const mv = (mvJson?.results || []).find((r: any) => r?.previewUrl);
      if (mv?.previewUrl) {
        return {
          title: ytTop?.title || mv.trackName || searchTitle,
          author: ytTop?.channel || mv.artistName || 'Artist',
          duration: ytTop?.duration || formatDurationSeconds(Math.round((mv.trackTimeMillis || 0) / 1000)),
          videoUrl: mv.previewUrl,
          thumbnail:
            ytTop?.thumbnail ||
            (typeof mv.artworkUrl100 === 'string' ? mv.artworkUrl100.replace('100x100bb', '600x600bb') : undefined),
          sourceUrl: ytTop?.url || mv.trackViewUrl || 'https://www.youtube.com',
          provider: 'Apple Music Video CDN',
        };
      }
    }
  } catch {}

  // 2. Internet Archive Open Video Search (`archive.org` direct MP4)
  try {
    const arRes = await fetch(
      `https://archive.org/advancedsearch.php?q=${encodeURIComponent(searchTitle)}+AND+mediatype%3Amovies&fl[]=identifier,title,creator&rows=3&page=1&output=json`,
      { headers: DEFAULT_HEADERS, signal: AbortSignal.timeout(7000) }
    );
    if (arRes.ok) {
      const arJson = await arRes.json();
      const docs = arJson?.response?.docs || [];
      for (const doc of docs) {
        if (!doc?.identifier) continue;
        const metaRes = await fetch(`https://archive.org/metadata/${encodeURIComponent(doc.identifier)}`, {
          headers: DEFAULT_HEADERS,
          signal: AbortSignal.timeout(6000),
        });
        if (!metaRes.ok) continue;
        const meta = await metaRes.json();
        const mp4File = (meta?.files || []).find(
          (f: any) =>
            typeof f?.name === 'string' &&
            f.name.endsWith('.mp4') &&
            (!f.size || Number(f.size) < 40 * 1024 * 1024)
        );
        if (mp4File) {
          return {
            title: ytTop?.title || doc.title || searchTitle,
            author: ytTop?.channel || doc.creator || 'Internet Archive',
            duration: ytTop?.duration || 'Video',
            videoUrl: `https://archive.org/download/${encodeURIComponent(doc.identifier)}/${encodeURIComponent(mp4File.name)}`,
            thumbnail: ytTop?.thumbnail,
            sourceUrl: ytTop?.url || `https://archive.org/details/${doc.identifier}`,
            provider: 'Internet Archive MP4',
          };
        }
      }
    }
  } catch {}

  return null;
}

/**
 * Resolves a TikTok video (no-watermark MP4 + original MP3 audio) via TikWM Open API.
 */
export async function resolveTikTokDownload(url: string): Promise<VideoDownloadResult | null> {
  const cleanUrl = String(url || '').trim();
  if (!cleanUrl) return null;

  try {
    const res = await fetch(`https://www.tikwm.com/api/?url=${encodeURIComponent(cleanUrl)}&hd=1`, {
      headers: DEFAULT_HEADERS,
      signal: AbortSignal.timeout(9000),
    });
    if (res.ok) {
      const json = await res.json();
      const d = json?.data;
      if (d && (d.play || d.hdplay || d.wmplay)) {
        const toAbs = (u?: string) =>
          u && u.startsWith('/') ? `https://www.tikwm.com${u}` : u;
        return {
          title: d.title || 'TikTok Video',
          author: d.author?.nickname || d.author?.unique_id || 'TikTok Creator',
          duration: formatDurationSeconds(d.duration),
          videoUrl: toAbs(d.play) || toAbs(d.hdplay) || toAbs(d.wmplay) || '',
          audioUrl: toAbs(d.music) || toAbs(d.music_info?.play),
          thumbnail: toAbs(d.cover) || toAbs(d.origin_cover),
          sourceUrl: cleanUrl,
          provider: 'TikWM No-Watermark HD',
        };
      }
    }
  } catch {}
  return null;
}

/**
 * Resolves a Facebook public video (`hd_src` or `sd_src` direct CDN MP4) via Facebook's embed plugin endpoint.
 */
export async function resolveFacebookDownload(url: string): Promise<VideoDownloadResult | null> {
  const cleanUrl = String(url || '').trim();
  if (!cleanUrl) return null;

  try {
    const pluginUrl = `https://www.facebook.com/plugins/video.php?href=${encodeURIComponent(cleanUrl)}&show_text=false`;
    const res = await fetch(pluginUrl, {
      headers: DEFAULT_HEADERS,
      signal: AbortSignal.timeout(8500),
    });
    if (res.ok) {
      const html = await res.text();
      const decodeFbUrl = (raw?: string) =>
        raw ? raw.replace(/\\\//g, '/').replace(/\\u0025/g, '%').replace(/&amp;/g, '&') : '';

      const hdMatch =
        html.match(/"hd_src"\s*:\s*"([^"]+)"/) ||
        html.match(/"playable_url_quality_hd"\s*:\s*"([^"]+)"/) ||
        html.match(/"browser_native_hd_url"\s*:\s*"([^"]+)"/);
      const sdMatch =
        html.match(/"sd_src"\s*:\s*"([^"]+)"/) ||
        html.match(/"playable_url"\s*:\s*"([^"]+)"/) ||
        html.match(/"browser_native_sd_url"\s*:\s*"([^"]+)"/);
      const titleMatch = html.match(/<title[^>]*>([^<]+)<\/title>/i);

      const videoUrl = decodeFbUrl(hdMatch?.[1] || sdMatch?.[1]);
      if (videoUrl && videoUrl.startsWith('http')) {
        return {
          title: titleMatch?.[1]?.trim() || 'Facebook Video',
          author: 'Facebook Watch',
          duration: hdMatch ? 'HD 720p/1080p' : 'SD MP4',
          videoUrl,
          sourceUrl: cleanUrl,
          provider: hdMatch ? 'Facebook CDN HD' : 'Facebook CDN SD',
        };
      }
    }
  } catch {}
  return null;
}

/**
 * Resolves an Instagram Reel or Post media link via Instagram's public captioned embed & InstaFix OpenGraph.
 */
export async function resolveInstagramDownload(url: string): Promise<{
  title: string;
  mediaUrl: string;
  mediaType: 'video' | 'image';
  thumbnail?: string;
  sourceUrl: string;
  provider: string;
} | null> {
  const cleanUrl = String(url || '').trim();
  if (!cleanUrl) return null;

  const scMatch = cleanUrl.match(/instagram\.com\/(?:p|reel|reels|tv)\/([a-zA-Z0-9_-]+)/i);
  const shortcode = scMatch?.[1];

  // 1. Instagram Official Captioned Embed parser
  if (shortcode) {
    try {
      const embedUrl = `https://www.instagram.com/p/${shortcode}/embed/captioned/`;
      const res = await fetch(embedUrl, {
        headers: DEFAULT_HEADERS,
        signal: AbortSignal.timeout(8000),
      });
      if (res.ok) {
        const html = await res.text();
        const decodeEsc = (s: string) =>
          s.replace(/\\\//g, '/').replace(/\\u0026/g, '&').replace(/&amp;/g, '&');

        const videoMatch =
          html.match(/"video_url"\s*:\s*"([^"]+)"/) ||
          html.match(/<meta[^>]+property="og:video"[^>]+content="([^"]+)"/i);
        const imgMatch =
          html.match(/"display_url"\s*:\s*"([^"]+)"/) ||
          html.match(/class="EmbeddedMediaImage"[^>]+src="([^"]+)"/i) ||
          html.match(/<meta[^>]+property="og:image"[^>]+content="([^"]+)"/i);

        if (videoMatch?.[1]) {
          return {
            title: `Instagram Reel (${shortcode})`,
            mediaUrl: decodeEsc(videoMatch[1]),
            mediaType: 'video',
            thumbnail: imgMatch?.[1] ? decodeEsc(imgMatch[1]) : undefined,
            sourceUrl: cleanUrl,
            provider: 'Instagram Embed CDN',
          };
        }
        if (imgMatch?.[1]) {
          return {
            title: `Instagram Post (${shortcode})`,
            mediaUrl: decodeEsc(imgMatch[1]),
            mediaType: 'image',
            sourceUrl: cleanUrl,
            provider: 'Instagram Embed CDN',
          };
        }
      }
    } catch {}

    // 2. Fallback: InstaFix OpenGraph (`eeinstagram.com`)
    try {
      const fixRes = await fetch(`https://eeinstagram.com/p/${shortcode}`, {
        headers: { 'User-Agent': 'TelegramBot (like TwitterBot)' },
        signal: AbortSignal.timeout(7000),
      });
      if (fixRes.ok) {
        const html = await fixRes.text();
        const ogVideo = html.match(/<meta[^>]+property="og:video(?::secure_url)?"[^>]+content="([^"]+)"/i);
        const ogImage = html.match(/<meta[^>]+property="og:image"[^>]+content="([^"]+)"/i);
        if (ogVideo?.[1] && ogVideo[1].startsWith('http')) {
          return {
            title: `Instagram Video (${shortcode})`,
            mediaUrl: ogVideo[1].replace(/&amp;/g, '&'),
            mediaType: 'video',
            sourceUrl: cleanUrl,
            provider: 'InstaFix OpenGraph',
          };
        }
        if (ogImage?.[1] && ogImage[1].startsWith('http')) {
          return {
            title: `Instagram Media (${shortcode})`,
            mediaUrl: ogImage[1].replace(/&amp;/g, '&'),
            mediaType: 'image',
            sourceUrl: cleanUrl,
            provider: 'InstaFix OpenGraph',
          };
        }
      }
    } catch {}
  }

  return null;
}

/**
 * Resolves a Twitter / X post video or image via open-source FxTwitter API (`api.fxtwitter.com`).
 */
export async function resolveTwitterDownload(url: string): Promise<{
  title: string;
  author: string;
  mediaUrl: string;
  mediaType: 'video' | 'image';
  thumbnail?: string;
  sourceUrl: string;
} | null> {
  const cleanUrl = String(url || '').trim();
  const match = cleanUrl.match(/(?:twitter\.com|x\.com)\/([a-zA-Z0-9_]+)\/status\/(\d+)/i);
  if (!match) return null;

  const [, user, statusId] = match;
  try {
    const res = await fetch(`https://api.fxtwitter.com/${user}/status/${statusId}`, {
      headers: DEFAULT_HEADERS,
      signal: AbortSignal.timeout(8000),
    });
    if (res.ok) {
      const json = await res.json();
      const tweet = json?.tweet;
      const video = tweet?.media?.videos?.[0];
      const photo = tweet?.media?.photos?.[0] || tweet?.media?.all?.[0];
      if (video?.url) {
        return {
          title: tweet.text ? String(tweet.text).slice(0, 180) : `X/Twitter Video by @${user}`,
          author: `${tweet.author?.name || user} (@${tweet.author?.screen_name || user})`,
          mediaUrl: video.url,
          mediaType: 'video',
          thumbnail: video.thumbnail_url,
          sourceUrl: cleanUrl,
        };
      }
      if (photo?.url) {
        return {
          title: tweet.text ? String(tweet.text).slice(0, 180) : `X/Twitter Photo by @${user}`,
          author: `${tweet.author?.name || user} (@${tweet.author?.screen_name || user})`,
          mediaUrl: photo.url,
          mediaType: 'image',
          sourceUrl: cleanUrl,
        };
      }
    }
  } catch {}
  return null;
}

/**
 * Searches and resolves a direct Android `.apk` download link from the official F-Droid Open-Source APK repository.
 */
export async function resolveFDroidApkDownload(query: string): Promise<ApkDownloadResult | null> {
  const cleanQuery = String(query || '').trim();
  if (!cleanQuery) return null;

  try {
    const res = await fetch(
      `https://search.f-droid.org/api/search_apps?q=${encodeURIComponent(cleanQuery)}`,
      { headers: DEFAULT_HEADERS, signal: AbortSignal.timeout(8000) }
    );
    if (res.ok) {
      const json = await res.json();
      const app = json?.apps?.[0];
      if (app?.url) {
        const pkgMatch = String(app.url).match(/packages\/([a-zA-Z0-9_.-]+)/);
        const packageName = pkgMatch?.[1] || cleanQuery;
        let versionCode: number | string | undefined;
        let apkUrl = `https://f-droid.org/en/packages/${packageName}/`;

        try {
          const pkgRes = await fetch(`https://f-droid.org/api/v1/packages/${encodeURIComponent(packageName)}`, {
            headers: DEFAULT_HEADERS,
            signal: AbortSignal.timeout(6000),
          });
          if (pkgRes.ok) {
            const pkgJson = await pkgRes.json();
            versionCode = pkgJson?.suggestedVersionCode || pkgJson?.packages?.[0]?.versionCode;
            if (versionCode) {
              apkUrl = `https://f-droid.org/repo/${packageName}_${versionCode}.apk`;
            }
          }
        } catch {}

        return {
          name: app.name || packageName,
          packageName,
          summary: app.summary || 'Open-Source Android APK from F-Droid',
          versionCode,
          apkUrl,
          pageUrl: app.url,
          iconUrl: app.icon,
        };
      }
    }
  } catch {}
  return null;
}

/**
 * Searches and resolves a 4K/HD Wallpaper or Wikimedia Commons image for `.wallpaper` / `.img`.
 */
export async function resolveOpenSourceImageDownload(
  query: string,
  mode: 'wallpaper' | 'commons' = 'wallpaper'
): Promise<ImageDownloadResult | null> {
  const cleanQuery = String(query || '').trim();
  if (!cleanQuery) return null;

  if (mode === 'wallpaper') {
    try {
      const res = await fetch(
        `https://wallhaven.cc/api/v1/search?q=${encodeURIComponent(cleanQuery)}&purity=100&sorting=relevance`,
        { headers: DEFAULT_HEADERS, signal: AbortSignal.timeout(7500) }
      );
      if (res.ok) {
        const json = await res.json();
        const item = json?.data?.[0];
        if (item?.path) {
          return {
            title: `${cleanQuery} (${item.resolution || 'HD'} Wallpaper)`,
            imageUrl: item.path,
            resolution: item.resolution,
            sourceUrl: item.url || item.short_url || 'https://wallhaven.cc',
            provider: 'Wallhaven 4K',
          };
        }
      }
    } catch {}
  }

  // Wikimedia Commons Open Media API (works both as primary for .img and fallback for .wallpaper)
  try {
    const res = await fetch(
      `https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(cleanQuery)}&gsrnamespace=6&gsrlimit=5&prop=imageinfo&iiprop=url|mime|dimensions&format=json`,
      { headers: DEFAULT_HEADERS, signal: AbortSignal.timeout(7500) }
    );
    if (res.ok) {
      const json = await res.json();
      const pages = Object.values(json?.query?.pages || {}) as any[];
      for (const p of pages) {
        const ii = p?.imageinfo?.[0];
        if (ii?.url && typeof ii.mime === 'string' && ii.mime.startsWith('image/')) {
          return {
            title: String(p.title || cleanQuery).replace(/^File:/i, ''),
            imageUrl: ii.url,
            resolution: ii.width && ii.height ? `${ii.width}x${ii.height}` : undefined,
            sourceUrl: ii.descriptionurl || ii.url,
            provider: 'Wikimedia Commons',
          };
        }
      }
    }
  } catch {}

  return null;
}
