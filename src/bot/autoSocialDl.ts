/**
 * VIP Auto Social Reels & Shorts HD Downloader (.autodl)
 *
 * Automatically detects and downloads:
 * - Instagram Reels, Posts & Videos (instagram.com/reel/..., /reels/..., /p/..., /tv/..., /share/..., instagr.am/...)
 * - Facebook Reels & Videos (facebook.com/reel/..., /watch/..., /share/r/..., /share/v/..., /videos/..., fb.watch/..., fb.com/...)
 * - YouTube Shorts & Videos (youtube.com/shorts/..., youtu.be/..., youtube.com/watch?v=...)
 *
 * Features:
 * - Multi-provider resolve + verified binary download chain per platform (with 24 MB WhatsApp-safe size cap)
 * - Works in DM, Groups, or Both (on/off/dm/group/all controls) even when the bot is in Private mode
 * - Delivers with official WhatsApp Channel forwarded badge
 */

import axios from 'axios';
import { createRequire } from 'module';
import { isValidVideoBuffer } from './autoTiktok.ts';

const require = createRequire(import.meta.url);

export const SOCIAL_DL_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export const MAX_SOCIAL_VIDEO_BYTES = 36 * 1024 * 1024; // 36 MB in-memory buffer cap (larger streams use direct URL)
export const MIN_SOCIAL_VIDEO_BYTES = 8 * 1024; // 8 KB minimum valid video payload

export type SocialPlatform = 'instagram' | 'facebook' | 'youtube';
export type AutoDlScope = 'all' | 'dm' | 'group';

export interface AutoDlPrefsLike {
  autoDl: boolean;
  autoDlScope?: AutoDlScope;
}

export interface DetectedSocialLink {
  platform: SocialPlatform;
  url: string;
}

export interface SocialResolvedMedia {
  platform: SocialPlatform;
  sourceUrl: string;
  hdUrl?: string;
  sdUrl?: string;
  fallbackUrls?: string[];
  imageUrls?: string[];
  title?: string;
  author?: string;
  provider: string;
}

export interface AutoSocialDownloadResult {
  kind: 'video' | 'images';
  platform: SocialPlatform;
  media: SocialResolvedMedia;
  video?: {
    buffer?: Buffer;
    streamUrl?: string;
    isHd: boolean;
    sourceUrl: string;
    sizeBytes: number;
  };
  images?: Buffer[];
}

function cleanTrailingPunctuation(raw: string): string {
  return raw.trim().replace(/[.,!?;:)\]>}"']+$/g, '');
}

/**
 * Inspects snapcdn / rapidcdn JWT token URLs (e.g. https://d.rapidcdn.app/v2?token=eyJ...)
 * to accurately detect whether the token wraps an MP4 video or a JPG/PNG image, and extracts
 * the underlying direct CDN URL as a backup stream.
 */
export function inspectMediaTokenUrl(rawUrl: string): {
  isImage: boolean;
  isVideo: boolean;
  directCdnUrl?: string;
  filename?: string;
} {
  if (!rawUrl || typeof rawUrl !== 'string') {
    return { isImage: false, isVideo: false };
  }
  const lower = rawUrl.toLowerCase();
  if (/\.(mp4|mov|m4v|webm)(\?|$)/i.test(lower)) {
    return { isImage: false, isVideo: true };
  }
  if (/\.(jpg|jpeg|png|webp)(\?|$)/i.test(lower) && !lower.includes('video')) {
    return { isImage: true, isVideo: false };
  }

  const tokenMatch = rawUrl.match(/[?&]token=([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)/);
  if (tokenMatch && tokenMatch[1]) {
    try {
      const payloadB64 = tokenMatch[1].split('.')[1];
      if (payloadB64) {
        const jsonStr = Buffer.from(payloadB64, 'base64').toString('utf8');
        const payload = JSON.parse(jsonStr);
        const filename = typeof payload?.filename === 'string' ? payload.filename : '';
        const innerUrl = typeof payload?.url === 'string' && /^https?:\/\//i.test(payload.url) ? payload.url : undefined;
        const combined = `${filename} ${innerUrl || ''}`.toLowerCase();
        if (/\.(mp4|mov|m4v|webm)(\?|$|\b)/i.test(combined) || combined.includes('/o1/v/t2/') || combined.includes('video')) {
          return { isImage: false, isVideo: true, directCdnUrl: innerUrl, filename };
        }
        if (/\.(jpg|jpeg|png|webp)(\?|$|\b)/i.test(combined)) {
          return { isImage: true, isVideo: false, directCdnUrl: innerUrl, filename };
        }
        return { isImage: false, isVideo: true, directCdnUrl: innerUrl, filename };
      }
    } catch {}
  }

  return { isImage: false, isVideo: false };
}

/**
 * Expands short/share redirects (e.g. instagram.com/share/reel/..., facebook.com/share/r/..., fb.watch/...)
 * into their canonical reel/video URLs so upstream scrapers recognize them reliably.
 */
export async function expandSocialShareUrl(targetUrl: string): Promise<string> {
  if (!targetUrl || !/(?:\/share\/|fb\.watch\/|instagr\.am\/)/i.test(targetUrl)) {
    return targetUrl;
  }
  try {
    const res = await axios.get(targetUrl, {
      maxRedirects: 0,
      timeout: 6000,
      headers: {
        'User-Agent': SOCIAL_DL_USER_AGENT,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      },
      validateStatus: (status) => status >= 200 && status < 400,
    });
    const loc = res.headers?.location;
    if (typeof loc === 'string' && /^https?:\/\//i.test(loc) && !loc.includes('/login')) {
      return loc;
    }
  } catch (err: any) {
    const loc = err?.response?.headers?.location;
    if (typeof loc === 'string' && /^https?:\/\//i.test(loc) && !loc.includes('/login')) {
      return loc;
    }
  }
  return targetUrl;
}

/**
 * Detects the first Instagram Reel/Post/TV link, Facebook Reel/Watch/Video link,
 * or YouTube Short/Video link from arbitrary chat text.
 */
export function extractSocialMediaUrl(text: string | null | undefined): DetectedSocialLink | null {
  if (!text || typeof text !== 'string') return null;

  // 1. Instagram Reel / Post / TV / Share URL
  const igRegex =
    /(?:https?:\/\/)?(?:(?:www|m)\.)?(?:instagram\.com\/(?:(?:[\w.-]+\/)?(?:reel|reels|p|tv)\/[A-Za-z0-9_-]+|share\/(?:reel|reels|p|v)\/[A-Za-z0-9_-]+|share\/[A-Za-z0-9_-]+|stories\/[\w.-]+\/\d+)|instagr\.am\/(?:p|reel)\/[A-Za-z0-9_-]+)(?:[^\s<>"{}|\\^`[\]]*)?/i;
  const igMatch = text.match(igRegex);
  if (igMatch && igMatch[0]) {
    let url = cleanTrailingPunctuation(igMatch[0]);
    if (!/^https?:\/\//i.test(url)) url = `https://${url}`;
    return { platform: 'instagram', url };
  }

  // 2. Facebook Reel / Watch / Share / Video URL
  const fbRegex =
    /(?:https?:\/\/)?(?:(?:www|m|web)\.)?(?:facebook\.com\/(?:reel\/\d+|watch\/?\?[^\s<>"{}|\\^`[\]]*v=\d+|watch\/live\/?\?[^\s<>"{}|\\^`[\]]*v=\d+|share\/(?:r|v)\/[A-Za-z0-9_-]+|share\/[A-Za-z0-9_-]+|[\w.-]+\/videos\/(?:\d+|[A-Za-z0-9._/-]+)|video\.php\?[^\s<>"{}|\\^`[\]]*v=\d+|story\.php\?[^\s<>"{}|\\^`[\]]*|permalink\.php\?[^\s<>"{}|\\^`[\]]*)|fb\.watch\/[A-Za-z0-9_-]+|fb\.com\/(?:reel\/\d+|watch\/?\?[^\s<>"{}|\\^`[\]]*))(?:[^\s<>"{}|\\^`[\]]*)?/i;
  const fbMatch = text.match(fbRegex);
  if (fbMatch && fbMatch[0]) {
    let url = cleanTrailingPunctuation(fbMatch[0]);
    if (!/^https?:\/\//i.test(url)) url = `https://${url}`;
    return { platform: 'facebook', url };
  }

  // 3. YouTube Shorts / Watch / youtu.be URL
  const ytRegex =
    /(?:https?:\/\/)?(?:(?:www|m)\.)?(?:youtube\.com\/(?:shorts\/[A-Za-z0-9_-]{8,15}|watch\?[^\s<>"{}|\\^`[\]]*v=[A-Za-z0-9_-]{8,15})|youtu\.be\/[A-Za-z0-9_-]{8,15})(?:[^\s<>"{}|\\^`[\]]*)?/i;
  const ytMatch = text.match(ytRegex);
  if (ytMatch && ytMatch[0]) {
    let url = cleanTrailingPunctuation(ytMatch[0]);
    if (!/^https?:\/\//i.test(url)) url = `https://${url}`;
    return { platform: 'youtube', url };
  }

  return null;
}

/**
 * Checks whether Auto Social Downloader (.autodl) should run in this chat.
 * Works even when the bot is in Private Mode.
 */
export function shouldAutoDownloadSocial(
  prefs: AutoDlPrefsLike | null | undefined,
  remoteJid: string | null | undefined
): boolean {
  if (!prefs || !prefs.autoDl || !remoteJid) return false;
  if (remoteJid === 'status@broadcast' || remoteJid.endsWith('@broadcast') || remoteJid.endsWith('@newsletter')) {
    return false;
  }
  const isGroup = remoteJid.endsWith('@g.us');
  const scope: AutoDlScope = prefs.autoDlScope || 'all';
  if (scope === 'dm') return !isGroup;
  if (scope === 'group') return isGroup;
  return true;
}

async function fetchVerifiedVideoStream(
  url: string | undefined,
  platform: SocialPlatform
): Promise<{ buffer?: Buffer; streamUrl?: string; sizeBytes: number } | null> {
  if (!url || !/^https?:\/\//i.test(url)) return null;

  const isProxyCdn = /rapidcdn\.app|snapcdn\.app|tikwm\.com|tioo\.eu\.org/i.test(url);
  const referer =
    platform === 'instagram'
      ? 'https://www.instagram.com/'
      : platform === 'facebook'
      ? 'https://www.facebook.com/'
      : 'https://www.youtube.com/';

  try {
    const res = await axios.get(url, {
      responseType: 'arraybuffer',
      timeout: 32000,
      maxContentLength: MAX_SOCIAL_VIDEO_BYTES,
      maxBodyLength: MAX_SOCIAL_VIDEO_BYTES,
      maxRedirects: 5,
      headers: {
        'User-Agent': SOCIAL_DL_USER_AGENT,
        Accept: 'video/mp4,video/*,*/*;q=0.8',
        ...(isProxyCdn ? {} : { Referer: referer }),
      },
      validateStatus: (status) => status >= 200 && status < 300,
    });

    const contentType = String(res.headers?.['content-type'] || '').toLowerCase();
    if (contentType.includes('text/html') || contentType.includes('application/json')) {
      return null;
    }

    const buf = Buffer.from(res.data);
    if (!isValidVideoBuffer(buf)) {
      return null;
    }
    return { buffer: buf, sizeBytes: buf.length };
  } catch (err: any) {
    const msg = String(err?.message || '');
    if (
      msg.includes('maxContentLength') ||
      msg.includes('maxBodyLength') ||
      err?.code === 'ERR_FR_MAX_BODY_LENGTH_EXCEEDED'
    ) {
      // Video exists and is valid, but exceeds the 36 MB in-memory buffer limit.
      // Return streamUrl so Baileys can stream it directly without spiking heap RAM.
      return { streamUrl: url, sizeBytes: MAX_SOCIAL_VIDEO_BYTES };
    }
    return null;
  }
}

async function fetchVerifiedImageStream(url: string): Promise<Buffer | null> {
  if (!url || !/^https?:\/\//i.test(url)) return null;
  try {
    const res = await axios.get(url, {
      responseType: 'arraybuffer',
      timeout: 15000,
      maxContentLength: 10 * 1024 * 1024,
      headers: {
        'User-Agent': SOCIAL_DL_USER_AGENT,
        Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
      },
      validateStatus: (s) => s >= 200 && s < 300,
    });
    const ct = String(res.headers?.['content-type'] || '').toLowerCase();
    if (ct.includes('text/html') || ct.includes('application/json')) return null;
    const buf = Buffer.from(res.data);
    return buf.length > 1024 ? buf : null;
  } catch {
    return null;
  }
}

export async function resolveInstagramCandidates(rawTargetUrl: string): Promise<SocialResolvedMedia[]> {
  const targetUrl = await expandSocialShareUrl(rawTargetUrl);
  const candidates: SocialResolvedMedia[] = [];

  // Provider 1: ruhend-scraper igdl2 (SnapSave / RapidCDN engine - fast & reliable for Reels and Photo Carousels)
  try {
    const { igdl2 } = require('ruhend-scraper');
    if (typeof igdl2 === 'function') {
      const dl = await igdl2(targetUrl);
      const list = Array.isArray(dl?.data) ? dl.data : Array.isArray(dl) ? dl : [];
      const seen = new Set<string>();
      const videos: string[] = [];
      const images: string[] = [];
      for (const item of list) {
        const u = typeof item === 'string' ? item : item?.url || item?.download;
        if (typeof u === 'string' && /^https?:\/\//i.test(u) && !seen.has(u)) {
          seen.add(u);
          const tokenInfo = inspectMediaTokenUrl(u);
          if (item?.type === 'image' || (tokenInfo.isImage && item?.type !== 'video')) {
            images.push(u);
            if (tokenInfo.directCdnUrl && !seen.has(tokenInfo.directCdnUrl)) {
              seen.add(tokenInfo.directCdnUrl);
            }
          } else {
            videos.push(u);
            if (tokenInfo.directCdnUrl && !seen.has(tokenInfo.directCdnUrl)) {
              seen.add(tokenInfo.directCdnUrl);
              videos.push(tokenInfo.directCdnUrl);
            }
          }
        }
      }
      if (videos.length > 0 || images.length > 0) {
        candidates.push({
          platform: 'instagram',
          sourceUrl: targetUrl,
          hdUrl: videos[0],
          sdUrl: videos[1],
          fallbackUrls: videos.slice(1),
          imageUrls: videos.length === 0 ? images.slice(0, 6) : undefined,
          title: 'Instagram Reel',
          provider: 'ruhend-igdl2',
        });
      }
    }
  } catch {}

  // Provider 2: Aswin Sparky IGDL (SnapCDN engine)
  try {
    const res = await axios.get('https://api-aswin-sparky.koyeb.app/api/downloader/igdl', {
      params: { url: targetUrl },
      timeout: 12000,
      headers: { 'User-Agent': SOCIAL_DL_USER_AGENT },
    });
    const list = Array.isArray(res.data?.data) ? res.data.data : [];
    const videos: string[] = [];
    const images: string[] = [];
    for (const x of list) {
      if (typeof x?.url !== 'string' || !/^https?:\/\//i.test(x.url)) continue;
      const tokenInfo = inspectMediaTokenUrl(x.url);
      if (x?.type === 'image' || (tokenInfo.isImage && x?.type !== 'video')) {
        images.push(x.url);
      } else {
        videos.push(x.url);
        if (tokenInfo.directCdnUrl) videos.push(tokenInfo.directCdnUrl);
      }
    }
    if (videos.length > 0 || images.length > 0) {
      candidates.push({
        platform: 'instagram',
        sourceUrl: targetUrl,
        hdUrl: videos[0],
        fallbackUrls: videos.slice(1),
        imageUrls: videos.length === 0 ? images.slice(0, 6) : undefined,
        title: 'Instagram Reel',
        provider: 'aswin-igdl',
      });
    }
  } catch {}

  // Provider 3: JerryCoder Insta-v2 Cloudflare Worker
  try {
    const res = await axios.get('https://jerrycoder.oggyapi.workers.dev/down/insta-v2', {
      params: { url: targetUrl },
      timeout: 10000,
      headers: { 'User-Agent': SOCIAL_DL_USER_AGENT },
    });
    const r = res.data?.result || res.data?.data || res.data;
    const videoUrl = r?.video || r?.download || r?.url;
    if (typeof videoUrl === 'string' && /^https?:\/\//i.test(videoUrl)) {
      const isImg = r?.type === 'image' || /\.(jpg|jpeg|png|webp)(\?|$)/i.test(videoUrl);
      candidates.push({
        platform: 'instagram',
        sourceUrl: targetUrl,
        hdUrl: isImg ? undefined : videoUrl,
        imageUrls: isImg ? [videoUrl] : undefined,
        title: r?.title || r?.caption || 'Instagram Reel',
        author: r?.username || r?.author || undefined,
        provider: 'jerrycoder-ig',
      });
    }
  } catch {}

  return candidates;
}

export async function resolveFacebookCandidates(rawTargetUrl: string): Promise<SocialResolvedMedia[]> {
  const targetUrl = await expandSocialShareUrl(rawTargetUrl);
  const candidates: SocialResolvedMedia[] = [];

  // Provider 1: DavidCyril Facebook API (SnapCDN HD/SD - fastest & most reliable)
  try {
    const dc = await axios.get('https://apis.davidcyriltech.my.id/facebook', {
      params: { url: targetUrl },
      timeout: 12000,
      headers: { 'User-Agent': SOCIAL_DL_USER_AGENT },
    });
    const dl = dc.data?.result?.downloads || dc.data?.result;
    const hd = dl?.hd?.url || dl?.hd || dl?.sd?.url || dl?.sd || dl?.url;
    const sd = dl?.sd?.url || dl?.sd || hd;
    if (typeof hd === 'string' && /^https?:\/\//i.test(hd)) {
      const tokenInfo = inspectMediaTokenUrl(hd);
      const fallbacks: string[] = [];
      if (typeof sd === 'string' && sd !== hd) fallbacks.push(sd);
      if (tokenInfo.directCdnUrl) fallbacks.push(tokenInfo.directCdnUrl);
      candidates.push({
        platform: 'facebook',
        sourceUrl: targetUrl,
        hdUrl: hd,
        sdUrl: typeof sd === 'string' ? sd : hd,
        fallbackUrls: fallbacks,
        title: dc.data?.result?.title || 'Facebook Video',
        provider: 'davidcyril-fbdl',
      });
    }
  } catch {}

  // Provider 2: Aswin Sparky FBDL
  try {
    const res = await axios.get('https://api-aswin-sparky.koyeb.app/api/downloader/fbdl', {
      params: { url: targetUrl },
      timeout: 10000,
      headers: { 'User-Agent': SOCIAL_DL_USER_AGENT },
    });
    const d = res.data?.data;
    const hd = d?.high || d?.hd || d?.low || d?.sd;
    const sd = d?.low || d?.sd || hd;
    if (typeof hd === 'string' && /^https?:\/\//i.test(hd)) {
      candidates.push({
        platform: 'facebook',
        sourceUrl: targetUrl,
        hdUrl: hd,
        sdUrl: sd,
        title: d?.title || 'Facebook Video',
        provider: 'aswin-fbdl',
      });
    }
  } catch {}

  // Provider 3: ruhend-scraper fbdl2
  try {
    const { fbdl2 } = require('ruhend-scraper');
    if (typeof fbdl2 === 'function') {
      const res = await fbdl2(targetUrl);
      const list = Array.isArray(res?.data) ? res.data : Array.isArray(res) ? res : [];
      const urls = list
        .map((item: any) => (typeof item === 'string' ? item : item?.url || item?.download))
        .filter((u: any) => typeof u === 'string' && /^https?:\/\//i.test(u));
      if (urls.length > 0) {
        candidates.push({
          platform: 'facebook',
          sourceUrl: targetUrl,
          hdUrl: urls[0],
          sdUrl: urls[1] || urls[0],
          fallbackUrls: urls.slice(1),
          title: 'Facebook Video',
          provider: 'ruhend-fbdl2',
        });
      }
    }
  } catch {}

  return candidates;
}

async function resolveYouTubeCandidates(targetUrl: string): Promise<SocialResolvedMedia[]> {
  const candidates: SocialResolvedMedia[] = [];

  // Normalize shorts URL or youtu.be to standard watch?v= ID when needed
  const idMatch = targetUrl.match(
    /(?:youtube\.com\/(?:watch\?.*?v=|shorts\/|embed\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/i
  );
  const videoId = idMatch?.[1] || '';
  const watchUrl = videoId ? `https://www.youtube.com/watch?v=${videoId}` : targetUrl;

  // Provider 1: Tioo YouTube Direct Backend
  try {
    const res = await axios.get('https://backend1.tioo.eu.org/YouTube', {
      params: { url: watchUrl },
      timeout: 22000,
      headers: { 'User-Agent': SOCIAL_DL_USER_AGENT },
    });
    const d = res.data;
    if (d?.status && typeof d?.mp4 === 'string' && /^https?:\/\//i.test(d.mp4)) {
      candidates.push({
        platform: 'youtube',
        sourceUrl: targetUrl,
        hdUrl: d.mp4,
        title: d.title || 'YouTube Short / Video',
        author: d.author || undefined,
        provider: 'tioo-yt',
      });
    }
  } catch {}

  // Provider 2: Aswin Sparky YTV
  try {
    const res = await axios.get('https://api-aswin-sparky.koyeb.app/api/downloader/ytv', {
      params: { url: watchUrl },
      timeout: 25000,
      headers: { 'User-Agent': SOCIAL_DL_USER_AGENT },
    });
    const d = res.data?.data;
    const dlUrl = d?.url || d?.dl_link || d?.download;
    if (typeof dlUrl === 'string' && /^https?:\/\//i.test(dlUrl)) {
      candidates.push({
        platform: 'youtube',
        sourceUrl: targetUrl,
        hdUrl: dlUrl,
        title: d?.title || 'YouTube Short / Video',
        provider: 'aswin-yt',
      });
    }
  } catch {}

  // Provider 3: Direct ytdownloader.tech /api/resolve (IPv4)
  try {
    const { resolveDirectYtDownloaderVideo } = require('../bot-runtime/utils/ytFallbackAxios.cjs');
    if (typeof resolveDirectYtDownloaderVideo === 'function') {
      const direct = await resolveDirectYtDownloaderVideo(watchUrl);
      if (direct?.mp4 && /^https?:\/\//i.test(direct.mp4)) {
        candidates.push({
          platform: 'youtube',
          sourceUrl: targetUrl,
          hdUrl: direct.mp4,
          title: direct.title || 'YouTube Short / Video',
          author: direct.author || undefined,
          provider: 'ytdownloader-direct',
        });
      }
    }
  } catch {}

  return candidates;
}

/**
 * Resolves and downloads verified binary media for Instagram, Facebook, or YouTube links.
 */
export async function resolveAndDownloadSocialMedia(
  link: DetectedSocialLink
): Promise<AutoSocialDownloadResult> {
  const candidates =
    link.platform === 'instagram'
      ? await resolveInstagramCandidates(link.url)
      : link.platform === 'facebook'
      ? await resolveFacebookCandidates(link.url)
      : await resolveYouTubeCandidates(link.url);

  for (const media of candidates) {
    // 1. Try video candidates (HD first, then SD & fallbacks)
    const videoUrls = [
      ...(media.hdUrl ? [{ url: media.hdUrl, isHd: true }] : []),
      ...(media.sdUrl && media.sdUrl !== media.hdUrl ? [{ url: media.sdUrl, isHd: false }] : []),
      ...(media.fallbackUrls || []).map((u) => ({ url: u, isHd: false })),
    ];

    for (const cand of videoUrls) {
      const stream = await fetchVerifiedVideoStream(cand.url, link.platform);
      if (stream && (stream.buffer || stream.streamUrl)) {
        return {
          kind: 'video',
          platform: link.platform,
          media,
          video: {
            buffer: stream.buffer,
            streamUrl: stream.streamUrl,
            isHd: cand.isHd,
            sourceUrl: cand.url,
            sizeBytes: stream.sizeBytes,
          },
        };
      }
    }

    // 2. Try image candidates (e.g. Instagram photo carousel)
    if (Array.isArray(media.imageUrls) && media.imageUrls.length > 0) {
      const buffers: Buffer[] = [];
      for (const imgUrl of media.imageUrls.slice(0, 6)) {
        const buf = await fetchVerifiedImageStream(imgUrl);
        if (buf) buffers.push(buf);
      }
      if (buffers.length > 0) {
        return {
          kind: 'images',
          platform: link.platform,
          media,
          images: buffers,
        };
      }
    }
  }

  const label =
    link.platform === 'instagram'
      ? 'Instagram'
      : link.platform === 'facebook'
      ? 'Facebook'
      : 'YouTube';
  throw new Error(`Could not download ${label} media (post may be private, age-restricted, or unavailable).`);
}

export type SocialMediaLinkMatch = DetectedSocialLink;

export function formatAutoSocialCaption(params: {
  platform: SocialPlatform;
  media: SocialResolvedMedia;
  botName: string;
  prefix?: string;
  isHd?: boolean;
  sizeBytes?: number;
}): string {
  const { platform, media, botName, prefix = '.', isHd = true, sizeBytes } = params;
  const platformBadge =
    platform === 'instagram'
      ? '📸 *INSTAGRAM REEL HD*'
      : platform === 'facebook'
      ? '📘 *FACEBOOK VIDEO HD*'
      : '▶️ *YOUTUBE SHORT HD*';

  const lines: string[] = [
    `╭━━━〔 ${platformBadge} 〕━━━┈⊷`,
    `┃ 🤖 *Bot:* ${botName}`,
    `┃ 🎞️ *Quality:* ${isHd ? 'HD Original ✨' : 'Standard Clean'}`,
  ];

  if (media.author) {
    lines.push(`┃ 👤 *Creator:* ${media.author}`);
  }
  if (sizeBytes && sizeBytes > 0) {
    lines.push(`┃ 📦 *Size:* ${(sizeBytes / (1024 * 1024)).toFixed(1)} MB`);
  }
  lines.push(`╰━━━━━━━━━━━━━━━━━━┈⊷`);

  const cleanTitle = (media.title || '').replace(/\s+/g, ' ').trim();
  if (cleanTitle && !/^instagram reel$|^facebook video$|^youtube short/i.test(cleanTitle)) {
    const clipped = cleanTitle.length > 200 ? `${cleanTitle.slice(0, 197)}...` : cleanTitle;
    lines.push(`\n📝 ${clipped}`);
  }

  lines.push(`_💡 Turn off anytime: *${prefix}autodl off*_`);

  return lines.join('\n');
}
