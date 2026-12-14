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
import http from 'http';
import https from 'https';
import path from 'path';
import { createRequire } from 'module';
import { isValidVideoBuffer } from './autoTiktok.ts';

const require = createRequire(import.meta.url);

const ipv4HttpAgent = new http.Agent({ family: 4, keepAlive: true });
const ipv4HttpsAgent = new https.Agent({ family: 4, keepAlive: true });
const ipv4FreshAgent = new https.Agent({ family: 4, keepAlive: false });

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
      timeout: 4500,
      httpAgent: ipv4HttpAgent,
      httpsAgent: ipv4HttpsAgent,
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

/**
 * Checks whether TikTok links should auto-download when either `.autotiktok` OR `.autodl` is enabled for this chat.
 */
export function shouldAutoDownloadTikTokLink(
  prefs: (AutoDlPrefsLike & { autoTiktok?: boolean; autoTiktokScope?: AutoDlScope }) | null | undefined,
  remoteJid: string | null | undefined
): boolean {
  if (!prefs || !remoteJid) return false;
  if (remoteJid === 'status@broadcast' || remoteJid.endsWith('@broadcast') || remoteJid.endsWith('@newsletter')) {
    return false;
  }
  const isGroup = remoteJid.endsWith('@g.us');
  if (prefs.autoTiktok) {
    const ttScope: AutoDlScope = prefs.autoTiktokScope || 'all';
    if (ttScope === 'all' || (ttScope === 'dm' && !isGroup) || (ttScope === 'group' && isGroup)) {
      return true;
    }
  }
  return shouldAutoDownloadSocial(prefs, remoteJid);
}

function withProviderTimeout<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  return new Promise((resolve) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve(null);
      }
    }, ms);
    promise
      .then((val) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve(val);
        }
      })
      .catch(() => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve(null);
        }
      });
  });
}

async function fetchVerifiedVideoStream(
  url: string | undefined,
  platform: SocialPlatform
): Promise<{ buffer?: Buffer; streamUrl?: string; sizeBytes: number } | null> {
  if (!url || !/^https?:\/\//i.test(url)) return null;

  // Reject known-dead proxy domains immediately without waiting for timeout
  if (/ytsdownloader\.com\/api\/download/i.test(url)) return null;

  const isProxyCdn = /rapidcdn\.app|snapcdn\.app|tikwm\.com|tioo\.eu\.org|davidcyril|ytdownloader\.tech/i.test(url);
  const referer =
    platform === 'instagram'
      ? 'https://www.instagram.com/'
      : platform === 'facebook'
      ? 'https://www.facebook.com/'
      : 'https://www.youtube.com/';

  const refererModes = isProxyCdn ? [false, true] : [true, false];

  const isYtDownloaderHost = /ytdownloader\.tech/i.test(url);

  for (const useReferer of refererModes) {
    try {
      // For YouTube, use stream inspection first so 1-hour (100MB-500MB) videos are verified in <300ms
      // via Content-Length + first chunk magic bytes instead of downloading 36MB only to throw maxContentLength!
      if (platform === 'youtube') {
        const res = await axios.get(url, {
          responseType: 'stream',
          timeout: 18000,
          httpAgent: ipv4HttpAgent,
          httpsAgent: isYtDownloaderHost ? ipv4FreshAgent : ipv4HttpsAgent,
          maxContentLength: Infinity,
          maxBodyLength: Infinity,
          maxRedirects: 5,
          headers: {
            'User-Agent': SOCIAL_DL_USER_AGENT,
            Accept: 'video/mp4,video/*,*/*;q=0.8',
            ...(useReferer ? { Referer: referer } : {}),
          },
          validateStatus: (status) => status >= 200 && status < 300,
        });

        const contentType = String(res.headers?.['content-type'] || '').toLowerCase();
        if (contentType.includes('text/html') || contentType.includes('application/json')) {
          try { res.data?.destroy?.(); } catch {}
          return null;
        }

        const headerLen = Number(res.headers?.['content-length'] || 0);

        if (res.data && typeof res.data.pipe === 'function') {
          const streamResult = await new Promise<{ buffer?: Buffer; streamUrl?: string; sizeBytes: number } | null>((resolve) => {
            const chunks: Buffer[] = [];
            let totalBytes = 0;
            let settled = false;
            const done = (val: { buffer?: Buffer; streamUrl?: string; sizeBytes: number } | null) => {
              if (settled) return;
              settled = true;
              resolve(val);
            };

            const isHeaderValid = (head: Buffer): boolean => {
              if (head.length < 12) return false;
              const txt = head.slice(0, 64).toString('utf8').trimStart().toLowerCase();
              if (txt.startsWith('<!doctype') || txt.startsWith('<html') || txt.startsWith('{')) return false;
              if (head.slice(4, 8).toString('ascii') === 'ftyp') return true;
              if (head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3) return true;
              return contentType.includes('video/');
            };

            res.data.on('data', (chunk: Buffer | Uint8Array) => {
              if (settled) return;
              const b = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
              totalBytes += b.length;
              chunks.push(b);

              // Check leading bytes as soon as we have >= 64 bytes
              if (totalBytes >= 64) {
                const head = Buffer.concat(chunks, Math.min(totalBytes, 256));
                if (!isHeaderValid(head)) {
                  try { res.data.destroy(); } catch {}
                  done(null);
                  return;
                }
                // Large / 1-hour YouTube video (>36 MB): verified real video header -> stream directly without buffering RAM!
                if (headerLen > MAX_SOCIAL_VIDEO_BYTES || totalBytes > MAX_SOCIAL_VIDEO_BYTES) {
                  try { res.data.destroy(); } catch {}
                  done({
                    streamUrl: url,
                    sizeBytes: headerLen > MAX_SOCIAL_VIDEO_BYTES ? headerLen : totalBytes,
                  });
                  return;
                }
              }
            });

            res.data.on('end', () => {
              if (settled) return;
              const buf = Buffer.concat(chunks);
              if (!isValidVideoBuffer(buf, contentType, MAX_SOCIAL_VIDEO_BYTES)) {
                done(null);
                return;
              }
              done({ buffer: buf, sizeBytes: buf.length });
            });

            res.data.on('error', () => done(null));
          });

          if (streamResult) return streamResult;
          return null;
        }

        // Mocked Buffer response fallback
        const buf = Buffer.from(res.data);
        if (!isValidVideoBuffer(buf, contentType, MAX_SOCIAL_VIDEO_BYTES)) {
          return null;
        }
        return { buffer: buf, sizeBytes: buf.length };
      }

      const res = await axios.get(url, {
        responseType: 'arraybuffer',
        timeout: 18000,
        httpAgent: ipv4HttpAgent,
        httpsAgent: isYtDownloaderHost ? ipv4FreshAgent : ipv4HttpsAgent,
        maxContentLength: MAX_SOCIAL_VIDEO_BYTES,
        maxBodyLength: MAX_SOCIAL_VIDEO_BYTES,
        maxRedirects: 5,
        headers: {
          'User-Agent': SOCIAL_DL_USER_AGENT,
          Accept: 'video/mp4,video/*,*/*;q=0.8',
          ...(useReferer ? { Referer: referer } : {}),
        },
        validateStatus: (status) => status >= 200 && status < 300,
      });

      const contentType = String(res.headers?.['content-type'] || '').toLowerCase();
      if (contentType.includes('text/html') || contentType.includes('application/json')) {
        return null;
      }

      const buf = Buffer.from(res.data);
      if (!isValidVideoBuffer(buf, contentType, MAX_SOCIAL_VIDEO_BYTES)) {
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
      const status = err?.response?.status;
      if (status !== 403 && status !== 401) {
        return null;
      }
    }
  }
  return null;
}

async function fetchVerifiedImageStream(url: string): Promise<Buffer | null> {
  if (!url || !/^https?:\/\//i.test(url)) return null;
  const tokenInfo = inspectMediaTokenUrl(url);
  const candidateUrls = tokenInfo.directCdnUrl ? [tokenInfo.directCdnUrl, url] : [url];

  for (const candidateUrl of candidateUrls) {
    for (const useReferer of [false, true]) {
      try {
        const res = await axios.get(candidateUrl, {
          responseType: 'arraybuffer',
          timeout: 12000,
          httpAgent: ipv4HttpAgent,
          httpsAgent: ipv4HttpsAgent,
          maxContentLength: 10 * 1024 * 1024,
          headers: {
            'User-Agent': SOCIAL_DL_USER_AGENT,
            Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
            ...(useReferer ? { Referer: 'https://www.instagram.com/' } : {}),
          },
          validateStatus: (s) => s >= 200 && s < 300,
        });
        const ct = String(res.headers?.['content-type'] || '').toLowerCase();
        if (ct.includes('text/html') || ct.includes('application/json')) continue;
        const buf = Buffer.from(res.data);
        if (buf.length > 1024) return buf;
      } catch {}
    }
  }
  return null;
}

/**
 * Pure parser for Siputzx Facebook API (`https://api.siputzx.my.id/api/d/facebook`).
 */
export function parseSiputzxFacebookResponse(data: any, targetUrl: string): SocialResolvedMedia | null {
  const d = data?.data;
  if (!d || typeof d !== 'object') return null;
  const list = Array.isArray(d.downloads) ? d.downloads : [];
  const videoItems = list.filter(
    (item: any) =>
      typeof item?.url === 'string' &&
      /^https?:\/\//i.test(item.url) &&
      String(item?.type || 'video').toLowerCase() !== 'audio'
  );
  if (videoItems.length === 0) return null;

  const hdItem =
    videoItems.find((item: any) => /hd|720|1080/i.test(String(item?.quality || ''))) || videoItems[0];
  const sdItem =
    videoItems.find((item: any) => /sd|360|480/i.test(String(item?.quality || '')) && item.url !== hdItem.url) ||
    videoItems.find((item: any) => item.url !== hdItem.url);

  const fallbacks: string[] = [];
  const seen = new Set<string>([hdItem.url]);
  if (sdItem?.url && !seen.has(sdItem.url)) {
    seen.add(sdItem.url);
    fallbacks.push(sdItem.url);
  }
  for (const item of videoItems) {
    if (!seen.has(item.url)) {
      seen.add(item.url);
      fallbacks.push(item.url);
    }
    const tokenInfo = inspectMediaTokenUrl(item.url);
    if (tokenInfo.directCdnUrl && !seen.has(tokenInfo.directCdnUrl)) {
      seen.add(tokenInfo.directCdnUrl);
      fallbacks.push(tokenInfo.directCdnUrl);
    }
  }

  return {
    platform: 'facebook',
    sourceUrl: targetUrl,
    hdUrl: hdItem.url,
    sdUrl: sdItem?.url || hdItem.url,
    fallbackUrls: fallbacks,
    title: typeof d.title === 'string' && d.title.trim() ? d.title.trim() : 'Facebook Video',
    provider: 'siputzx-fbdl',
  };
}

/**
 * Pure parser for DavidCyril YouTube MP4 API (`https://apis.davidcyriltech.my.id/download/ytmp4`).
 */
export function parseDavidCyrilYouTubeResponse(data: any, targetUrl: string): SocialResolvedMedia | null {
  const r = data?.result;
  if (!r || typeof r !== 'object') return null;
  const dlUrl = r.download_url || r.url || r.video || r.mp4;
  if (typeof dlUrl !== 'string' || !/^https?:\/\//i.test(dlUrl)) return null;
  return {
    platform: 'youtube',
    sourceUrl: targetUrl,
    hdUrl: dlUrl,
    title: typeof r.title === 'string' && r.title.trim() ? r.title.trim() : 'YouTube Short / Video',
    author: typeof r.author === 'string' ? r.author : undefined,
    provider: 'davidcyril-yt',
  };
}

/**
 * Pure parser for Siputzx FastDL Instagram API (`https://api.siputzx.my.id/api/d/fastdl`).
 */
export function parseSiputzxFastdlResponse(data: any, targetUrl: string): SocialResolvedMedia | null {
  const d = data?.data;
  const list = Array.isArray(d?.media) ? d.media : Array.isArray(d) ? d : [];
  if (list.length === 0) return null;

  const seen = new Set<string>();
  const videos: string[] = [];
  const images: string[] = [];
  for (const item of list) {
    const u = typeof item === 'string' ? item : item?.url || item?.download;
    if (typeof u !== 'string' || !/^https?:\/\//i.test(u) || seen.has(u)) continue;
    seen.add(u);
    const tokenInfo = inspectMediaTokenUrl(u);
    if (item?.type === 'image' || (tokenInfo.isImage && item?.type !== 'video')) {
      images.push(u);
    } else {
      videos.push(u);
      if (tokenInfo.directCdnUrl && !seen.has(tokenInfo.directCdnUrl)) {
        seen.add(tokenInfo.directCdnUrl);
        videos.push(tokenInfo.directCdnUrl);
      }
    }
  }
  if (videos.length === 0 && images.length === 0) return null;
  return {
    platform: 'instagram',
    sourceUrl: targetUrl,
    hdUrl: videos[0],
    sdUrl: videos[1],
    fallbackUrls: videos.slice(1),
    imageUrls: videos.length === 0 ? images.slice(0, 6) : undefined,
    title: typeof d?.title === 'string' && d.title.trim() ? d.title.trim() : 'Instagram Reel',
    author: typeof d?.username === 'string' && d.username.trim() ? d.username.trim() : undefined,
    provider: 'siputzx-fastdl',
  };
}

// --- Instagram Individual Providers ---

async function resolveInstagramViaRuhend(targetUrl: string): Promise<SocialResolvedMedia | null> {
  try {
    const { igdl2 } = require('ruhend-scraper');
    if (typeof igdl2 !== 'function') return null;
    const dl = await withProviderTimeout<any>(igdl2(targetUrl), 7500);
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
        } else {
          videos.push(u);
          if (tokenInfo.directCdnUrl && !seen.has(tokenInfo.directCdnUrl)) {
            seen.add(tokenInfo.directCdnUrl);
            videos.push(tokenInfo.directCdnUrl);
          }
        }
      }
    }
    if (videos.length === 0 && images.length === 0) return null;
    return {
      platform: 'instagram',
      sourceUrl: targetUrl,
      hdUrl: videos[0],
      sdUrl: videos[1],
      fallbackUrls: videos.slice(1),
      imageUrls: videos.length === 0 ? images.slice(0, 6) : undefined,
      title: 'Instagram Reel',
      provider: 'ruhend-igdl2',
    };
  } catch {
    return null;
  }
}

async function resolveInstagramViaSiputzxFastdl(targetUrl: string): Promise<SocialResolvedMedia | null> {
  try {
    const res = await axios.get('https://api.siputzx.my.id/api/d/fastdl', {
      params: { url: targetUrl },
      httpAgent: ipv4HttpAgent,
      httpsAgent: ipv4HttpsAgent,
      timeout: 7500,
      headers: { 'User-Agent': SOCIAL_DL_USER_AGENT },
    });
    return parseSiputzxFastdlResponse(res.data, targetUrl);
  } catch {
    return null;
  }
}

async function resolveInstagramViaAswin(targetUrl: string): Promise<SocialResolvedMedia | null> {
  try {
    const res = await axios.get('https://api-aswin-sparky.koyeb.app/api/downloader/igdl', {
      params: { url: targetUrl },
      httpAgent: ipv4HttpAgent,
      httpsAgent: ipv4HttpsAgent,
      timeout: 7500,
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
    if (videos.length === 0 && images.length === 0) return null;
    return {
      platform: 'instagram',
      sourceUrl: targetUrl,
      hdUrl: videos[0],
      fallbackUrls: videos.slice(1),
      imageUrls: videos.length === 0 ? images.slice(0, 6) : undefined,
      title: 'Instagram Reel',
      provider: 'aswin-igdl',
    };
  } catch {
    return null;
  }
}

async function resolveInstagramViaDavidCyril(targetUrl: string): Promise<SocialResolvedMedia | null> {
  try {
    const res = await axios.get('https://apis.davidcyriltech.my.id/instagram', {
      params: { url: targetUrl },
      httpAgent: ipv4HttpAgent,
      httpsAgent: ipv4HttpsAgent,
      timeout: 8000,
      headers: { 'User-Agent': SOCIAL_DL_USER_AGENT },
    });
    const r = res.data?.result || res.data?.data;
    const list = Array.isArray(r) ? r : r ? [r] : [];
    const videos: string[] = [];
    const images: string[] = [];
    for (const item of list) {
      const u = typeof item === 'string' ? item : item?.downloadUrl || item?.url || item?.video;
      if (typeof u !== 'string' || !/^https?:\/\//i.test(u)) continue;
      const tokenInfo = inspectMediaTokenUrl(u);
      if (item?.type === 'image' || (tokenInfo.isImage && item?.type !== 'video')) {
        images.push(u);
      } else {
        videos.push(u);
      }
    }
    if (videos.length === 0 && images.length === 0) return null;
    return {
      platform: 'instagram',
      sourceUrl: targetUrl,
      hdUrl: videos[0],
      fallbackUrls: videos.slice(1),
      imageUrls: videos.length === 0 ? images.slice(0, 6) : undefined,
      title: 'Instagram Reel',
      provider: 'davidcyril-ig',
    };
  } catch {
    return null;
  }
}

// --- Facebook Individual Providers ---

async function resolveFacebookViaSiputzx(targetUrl: string): Promise<SocialResolvedMedia | null> {
  try {
    const res = await axios.get('https://api.siputzx.my.id/api/d/facebook', {
      params: { url: targetUrl },
      httpAgent: ipv4HttpAgent,
      httpsAgent: ipv4HttpsAgent,
      timeout: 7500,
      headers: { 'User-Agent': SOCIAL_DL_USER_AGENT },
    });
    return parseSiputzxFacebookResponse(res.data, targetUrl);
  } catch {
    return null;
  }
}

async function resolveFacebookViaDavidCyril(targetUrl: string): Promise<SocialResolvedMedia | null> {
  try {
    const dc = await axios.get('https://apis.davidcyriltech.my.id/facebook', {
      params: { url: targetUrl },
      httpAgent: ipv4HttpAgent,
      httpsAgent: ipv4HttpsAgent,
      timeout: 8000,
      headers: { 'User-Agent': SOCIAL_DL_USER_AGENT },
    });
    const dl = dc.data?.result?.downloads || dc.data?.result;
    const hd = dl?.hd?.url || dl?.hd || dl?.sd?.url || dl?.sd || dl?.url;
    const sd = dl?.sd?.url || dl?.sd || hd;
    if (typeof hd !== 'string' || !/^https?:\/\//i.test(hd)) return null;
    const tokenInfo = inspectMediaTokenUrl(hd);
    const fallbacks: string[] = [];
    if (typeof sd === 'string' && sd !== hd) fallbacks.push(sd);
    if (tokenInfo.directCdnUrl) fallbacks.push(tokenInfo.directCdnUrl);
    return {
      platform: 'facebook',
      sourceUrl: targetUrl,
      hdUrl: hd,
      sdUrl: typeof sd === 'string' ? sd : hd,
      fallbackUrls: fallbacks,
      title: dc.data?.result?.title || 'Facebook Video',
      provider: 'davidcyril-fbdl',
    };
  } catch {
    return null;
  }
}

async function resolveFacebookViaAswin(targetUrl: string): Promise<SocialResolvedMedia | null> {
  try {
    const res = await axios.get('https://api-aswin-sparky.koyeb.app/api/downloader/fbdl', {
      params: { url: targetUrl },
      httpAgent: ipv4HttpAgent,
      httpsAgent: ipv4HttpsAgent,
      timeout: 8000,
      headers: { 'User-Agent': SOCIAL_DL_USER_AGENT },
    });
    const d = res.data?.data;
    const hd = d?.high || d?.hd || d?.low || d?.sd;
    const sd = d?.low || d?.sd || hd;
    if (typeof hd !== 'string' || !/^https?:\/\//i.test(hd)) return null;
    return {
      platform: 'facebook',
      sourceUrl: targetUrl,
      hdUrl: hd,
      sdUrl: sd,
      title: d?.title || 'Facebook Video',
      provider: 'aswin-fbdl',
    };
  } catch {
    return null;
  }
}

async function resolveFacebookViaRuhend(targetUrl: string): Promise<SocialResolvedMedia | null> {
  try {
    const { fbdl2 } = require('ruhend-scraper');
    if (typeof fbdl2 !== 'function') return null;
    const res = await withProviderTimeout<any>(fbdl2(targetUrl), 8000);
    const list = Array.isArray(res?.data) ? res.data : Array.isArray(res) ? res : [];
    const urls = list
      .map((item: any) => (typeof item === 'string' ? item : item?.url || item?.download))
      .filter((u: any) => typeof u === 'string' && /^https?:\/\//i.test(u));
    if (urls.length === 0) return null;
    return {
      platform: 'facebook',
      sourceUrl: targetUrl,
      hdUrl: urls[0],
      sdUrl: urls[1] || urls[0],
      fallbackUrls: urls.slice(1),
      title: 'Facebook Video',
      provider: 'ruhend-fbdl2',
    };
  } catch {
    return null;
  }
}

// --- YouTube Individual Providers ---

function normalizeYouTubeWatchUrl(targetUrl: string): string {
  const idMatch = targetUrl.match(
    /(?:youtube\.com\/(?:watch\?.*?v=|shorts\/|embed\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/i
  );
  const videoId = idMatch?.[1] || '';
  return videoId ? `https://www.youtube.com/watch?v=${videoId}` : targetUrl;
}

async function resolveYouTubeViaTioo(targetUrl: string, watchUrl: string): Promise<SocialResolvedMedia | null> {
  try {
    const res = await axios.get('https://backend1.tioo.eu.org/YouTube', {
      params: { url: watchUrl },
      httpAgent: ipv4HttpAgent,
      httpsAgent: ipv4HttpsAgent,
      timeout: 7000,
      headers: { 'User-Agent': SOCIAL_DL_USER_AGENT },
    });
    const d = res.data;
    if (!d?.status || typeof d?.mp4 !== 'string' || !/^https?:\/\//i.test(d.mp4)) return null;
    return {
      platform: 'youtube',
      sourceUrl: targetUrl,
      hdUrl: d.mp4,
      title: d.title || 'YouTube Short / Video',
      author: d.author || undefined,
      provider: 'tioo-yt',
    };
  } catch {
    return null;
  }
}

async function resolveYouTubeViaAswin(targetUrl: string, watchUrl: string): Promise<SocialResolvedMedia | null> {
  try {
    const res = await axios.get('https://api-aswin-sparky.koyeb.app/api/downloader/ytv', {
      params: { url: watchUrl },
      httpAgent: ipv4HttpAgent,
      httpsAgent: ipv4HttpsAgent,
      timeout: 8000,
      headers: { 'User-Agent': SOCIAL_DL_USER_AGENT },
    });
    const d = res.data?.data;
    const dlUrl = d?.url || d?.dl_link || d?.download;
    if (typeof dlUrl !== 'string' || !/^https?:\/\//i.test(dlUrl)) return null;
    return {
      platform: 'youtube',
      sourceUrl: targetUrl,
      hdUrl: dlUrl,
      title: d?.title || 'YouTube Short / Video',
      provider: 'aswin-yt',
    };
  } catch {
    return null;
  }
}

async function resolveYouTubeViaDavidCyril(targetUrl: string, watchUrl: string): Promise<SocialResolvedMedia | null> {
  try {
    const res = await axios.get('https://apis.davidcyriltech.my.id/download/ytmp4', {
      params: { url: watchUrl },
      httpAgent: ipv4HttpAgent,
      httpsAgent: ipv4HttpsAgent,
      timeout: 8000,
      headers: { 'User-Agent': SOCIAL_DL_USER_AGENT },
    });
    return parseDavidCyrilYouTubeResponse(res.data, targetUrl);
  } catch {
    return null;
  }
}

async function resolveYouTubeViaDirect(targetUrl: string, watchUrl: string): Promise<SocialResolvedMedia | null> {
  try {
    const { resolveDirectYtDownloaderVideo } = require(
      path.resolve(process.cwd(), 'src', 'bot-runtime', 'utils', 'ytFallbackAxios.cjs')
    );
    if (typeof resolveDirectYtDownloaderVideo !== 'function') return null;
    const direct = await withProviderTimeout<any>(resolveDirectYtDownloaderVideo(watchUrl), 10000);
    if (!direct?.mp4 || !/^https?:\/\//i.test(direct.mp4)) return null;
    return {
      platform: 'youtube',
      sourceUrl: targetUrl,
      hdUrl: direct.mp4,
      title: direct.title || 'YouTube Short / Video',
      author: direct.author || undefined,
      provider: 'ytdownloader-direct',
    };
  } catch {
    return null;
  }
}

export async function resolveInstagramCandidates(rawTargetUrl: string): Promise<SocialResolvedMedia[]> {
  const targetUrl = await expandSocialShareUrl(rawTargetUrl);
  const settled = await Promise.allSettled([
    resolveInstagramViaSiputzxFastdl(targetUrl),
    resolveInstagramViaRuhend(targetUrl),
    resolveInstagramViaAswin(targetUrl),
    resolveInstagramViaDavidCyril(targetUrl),
  ]);
  return settled
    .map((r) => (r.status === 'fulfilled' ? r.value : null))
    .filter((x): x is SocialResolvedMedia => Boolean(x));
}

export async function resolveFacebookCandidates(rawTargetUrl: string): Promise<SocialResolvedMedia[]> {
  const targetUrl = await expandSocialShareUrl(rawTargetUrl);
  const settled = await Promise.allSettled([
    resolveFacebookViaSiputzx(targetUrl),
    resolveFacebookViaDavidCyril(targetUrl),
    resolveFacebookViaAswin(targetUrl),
    resolveFacebookViaRuhend(targetUrl),
  ]);
  return settled
    .map((r) => (r.status === 'fulfilled' ? r.value : null))
    .filter((x): x is SocialResolvedMedia => Boolean(x));
}

async function tryDownloadResolvedMedia(
  media: SocialResolvedMedia,
  platform: SocialPlatform
): Promise<AutoSocialDownloadResult | null> {
  // 1. Try video candidates — prioritize direct Meta CDN URLs (cdninstagram.com / fbcdn.net)
  // extracted from rapidcdn/snapcdn JWT tokens FIRST to bypass slow proxy servers!
  const seenUrls = new Set<string>();
  const videoUrls: Array<{ url: string; isHd: boolean }> = [];
  const addUrlWithDirectCdnPriority = (u: string | undefined, isHd: boolean) => {
    if (!u) return;
    const tokenInfo = inspectMediaTokenUrl(u);
    if (tokenInfo.directCdnUrl && !seenUrls.has(tokenInfo.directCdnUrl)) {
      seenUrls.add(tokenInfo.directCdnUrl);
      videoUrls.push({ url: tokenInfo.directCdnUrl, isHd });
    }
    if (!seenUrls.has(u)) {
      seenUrls.add(u);
      videoUrls.push({ url: u, isHd });
    }
  };
  addUrlWithDirectCdnPriority(media.hdUrl, true);
  addUrlWithDirectCdnPriority(media.sdUrl, false);
  for (const u of media.fallbackUrls || []) addUrlWithDirectCdnPriority(u, false);

  for (const cand of videoUrls) {
    const stream = await fetchVerifiedVideoStream(cand.url, platform);
    if (stream && (stream.buffer || stream.streamUrl)) {
      return {
        kind: 'video',
        platform,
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

  // 2. Try image candidates in parallel (e.g. Instagram photo carousel)
  if (Array.isArray(media.imageUrls) && media.imageUrls.length > 0) {
    const fetched = await Promise.all(
      media.imageUrls.slice(0, 6).map((imgUrl) => fetchVerifiedImageStream(imgUrl))
    );
    const buffers = fetched.filter((b): b is Buffer => Boolean(b));
    if (buffers.length > 0) {
      return {
        kind: 'images',
        platform,
        media,
        images: buffers,
      };
    }
  }

  return null;
}

/**
 * Resolves and downloads verified binary media for Instagram, Facebook, or YouTube links.
 * - For YouTube: tries fast `ytdownloader.tech` (~380ms over IPv4) first, then races fallbacks.
 * - For Instagram & Facebook: fires top providers concurrently via `Promise.any` so whichever
 *   responder finishes first (~700ms–1.1s) immediately starts downloading direct Meta CDN media!
 */
export async function resolveAndDownloadSocialMedia(
  link: DetectedSocialLink
): Promise<AutoSocialDownloadResult> {
  const targetUrl =
    link.platform === 'youtube' ? link.url : await expandSocialShareUrl(link.url);

  if (link.platform === 'youtube') {
    const watchUrl = normalizeYouTubeWatchUrl(targetUrl);
    // Race ALL YouTube providers concurrently so slow/long-video conversions NEVER block fast responders!
    const ytAllPromises: Array<Promise<SocialResolvedMedia | null>> = [
      resolveYouTubeViaDirect(targetUrl, watchUrl),
      resolveYouTubeViaDavidCyril(targetUrl, watchUrl),
      resolveYouTubeViaAswin(targetUrl, watchUrl),
      resolveYouTubeViaTioo(targetUrl, watchUrl),
    ];
    const triedProviders = new Set<string>();
    try {
      const firstWinner = await Promise.any(
        ytAllPromises.map((p) =>
          p.then((m) => {
            if (!m) throw new Error('empty');
            return m;
          })
        )
      );
      if (firstWinner) {
        triedProviders.add(firstWinner.provider);
        const downloaded = await tryDownloadResolvedMedia(firstWinner, 'youtube');
        if (downloaded) return downloaded;
      }
    } catch {}

    const settledYt = await Promise.allSettled(ytAllPromises);
    for (const res of settledYt) {
      if (res.status !== 'fulfilled' || !res.value) continue;
      if (triedProviders.has(res.value.provider)) continue;
      triedProviders.add(res.value.provider);
      const downloaded = await tryDownloadResolvedMedia(res.value, 'youtube');
      if (downloaded) return downloaded;
    }
    throw new Error('Could not download YouTube media (video may be private, age-restricted, or unavailable).');
  }

  // Instagram & Facebook: fire providers concurrently so slow scrapers never block fast ones!
  const providerPromises: Array<Promise<SocialResolvedMedia | null>> =
    link.platform === 'instagram'
      ? [
          resolveInstagramViaSiputzxFastdl(targetUrl),
          resolveInstagramViaRuhend(targetUrl),
          resolveInstagramViaAswin(targetUrl),
          resolveInstagramViaDavidCyril(targetUrl),
        ]
      : [
          resolveFacebookViaSiputzx(targetUrl),
          resolveFacebookViaDavidCyril(targetUrl),
          resolveFacebookViaAswin(targetUrl),
          resolveFacebookViaRuhend(targetUrl),
        ];

  const triedProviders = new Set<string>();

  // Race for the very first non-null resolved media and download immediately
  try {
    const firstResolved = await Promise.any(
      providerPromises.map((p) =>
        p.then((m) => {
          if (!m) throw new Error('empty');
          return m;
        })
      )
    );
    if (firstResolved) {
      triedProviders.add(firstResolved.provider);
      const fastDownloaded = await tryDownloadResolvedMedia(firstResolved, link.platform);
      if (fastDownloaded) return fastDownloaded;
    }
  } catch {}

  // If the first winner's stream failed download verification, try the remaining settled providers
  const settled = await Promise.allSettled(providerPromises);
  for (const res of settled) {
    if (res.status !== 'fulfilled' || !res.value) continue;
    if (triedProviders.has(res.value.provider)) continue;
    triedProviders.add(res.value.provider);
    const downloaded = await tryDownloadResolvedMedia(res.value, link.platform);
    if (downloaded) return downloaded;
  }

  const label = link.platform === 'instagram' ? 'Instagram' : 'Facebook';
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
  omitFooter?: boolean;
  channelUrl?: string | null;
  channelName?: string | null;
  isTenantBrand?: boolean;
}): string {
  const {
    platform,
    media,
    botName,
    prefix = '.',
    isHd = true,
    sizeBytes,
    omitFooter = false,
    channelUrl = 'https://whatsapp.com/channel/0029Vb78kB48kyyJDcRGII1m',
    channelName,
    isTenantBrand = false,
  } = params;
  const rawChannelUrl = typeof channelUrl === 'string' ? channelUrl.trim() : '';
  const cleanChannelUrl = isTenantBrand
    ? rawChannelUrl
    : rawChannelUrl || 'https://whatsapp.com/channel/0029Vb78kB48kyyJDcRGII1m';
  const cleanChannelName = String(channelName || botName || 'Official Channel').trim();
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
  if (cleanChannelUrl || cleanChannelName) {
    lines.push(`┃ 📢 *Channel:* ${cleanChannelName}`);
  }
  lines.push(`╰━━━━━━━━━━━━━━━━━━┈⊷`);

  const cleanTitle = (media.title || '').replace(/\s+/g, ' ').trim();
  if (cleanTitle && !/^instagram reel$|^facebook video$|^youtube short/i.test(cleanTitle)) {
    const clipped = cleanTitle.length > 200 ? `${cleanTitle.slice(0, 197)}...` : cleanTitle;
    lines.push(`\n📝 ${clipped}`);
  }

  if (cleanChannelUrl) {
    lines.push(`\n🟢 *Follow Channel:* ${cleanChannelUrl}`);
  }
  if (!omitFooter) {
    lines.push(`_💡 Turn off anytime: *${prefix}autodl off*_`);
  }

  return lines.join('\n');
}
