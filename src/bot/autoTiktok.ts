/**
 * VIP Auto TikTok HD (No-Watermark) Downloader & Detector.
 *
 * - Detects all TikTok video/photo/short links in any DM or Group message.
 * - Resolves true HD (1080p) without watermark via multi-provider fallback chain:
 *   1. TikWM (www + api mirrors, hd=1) — HD no-watermark + SD fallback + Photo Slideshows
 *   2. Tiklydown v3 API — HD no-watermark + slideshows
 *   3. Siputzx API — fast no-watermark mirror
 *   4. DavidCyril API — reliable no-watermark mirror
 *   5. ruhend-scraper (ttdl) — local scraper safety net
 * - Validates binary video buffers (rejects HTML/JSON error pages, enforces RAM-safe size limits)
 *   and automatically falls back from HD to SD no-watermark if HD exceeds WhatsApp limits.
 */

import axios from 'axios';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);

export const TIKTOK_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export const MAX_TIKTOK_VIDEO_BYTES = 45 * 1024 * 1024; // 45 MB (WhatsApp + 512MB RAM safe)
export const MIN_TIKTOK_VIDEO_BYTES = 8 * 1024; // 8 KB minimum valid video payload
export const MAX_SLIDESHOW_IMAGES = 8;

export type AutoTikTokScope = 'all' | 'dm' | 'group';

export interface AutoTikTokPrefsLike {
  autoTiktok: boolean;
  autoTiktokScope?: AutoTikTokScope;
}

export interface TikTokResolvedMedia {
  url: string;
  hdUrl?: string;
  sdUrl?: string;
  images?: string[];
  musicUrl?: string;
  title?: string;
  authorName?: string;
  authorHandle?: string;
  durationSec?: number;
  views?: number;
  likes?: number;
  comments?: number;
  shares?: number;
  provider: string;
}

export interface DownloadedTikTokVideo {
  buffer: Buffer;
  isHd: boolean;
  sourceUrl: string;
  sizeBytes: number;
}

/**
 * Extracts the first valid TikTok video/photo/short URL from arbitrary chat text.
 * Ignores bare domain mentions like "tiktok.com" or "https://www.tiktok.com/" with no content path.
 */
export function extractTikTokUrl(text: string | null | undefined): string | null {
  if (!text || typeof text !== 'string') return null;

  const regex =
    /(?:https?:\/\/)?(?:(?:www|m|vm|vt|lite)\.)?tiktok\.com\/(?:@[\w.-]+\/(?:video|photo)\/\d+|t\/[A-Za-z0-9_-]+|v\/\d+(?:\.html)?|embed\/v2\/\d+|[A-Za-z0-9_-]{5,})(?:[^\s<>"{}|\\^`[\]]*)?/i;

  const match = text.match(regex);
  if (!match || !match[0]) return null;

  let raw = match[0].trim();
  // Strip trailing punctuation often typed right after a pasted link
  raw = raw.replace(/[.,!?;:)\]>}"']+$/g, '');

  if (!/^https?:\/\//i.test(raw)) {
    raw = `https://${raw}`;
  }

  try {
    const parsed = new URL(raw);
    const host = parsed.hostname.toLowerCase();
    if (!host.endsWith('tiktok.com')) return null;
    const cleanPath = parsed.pathname.replace(/\/+$/, '');
    // Reject bare homepage or generic non-video routes
    if (
      !cleanPath ||
      cleanPath === '/' ||
      /^\/(foryou|following|explore|live|friends|messages|upload|login|signup|tag|music|discover)$/i.test(
        cleanPath
      )
    ) {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

/**
 * Determines whether Auto-TikTok should run for this chat based on the session's toggle & scope.
 * Intentionally independent of Public/Private mode so TikTok links auto-download even in Private mode.
 */
export function shouldAutoDownloadTikTok(
  prefs: AutoTikTokPrefsLike | null | undefined,
  remoteJid: string | null | undefined
): boolean {
  if (!prefs || !prefs.autoTiktok) return false;
  if (!remoteJid || remoteJid === 'status@broadcast' || remoteJid.endsWith('@broadcast')) {
    return false;
  }

  const isGroup = remoteJid.endsWith('@g.us');
  const scope: AutoTikTokScope = prefs.autoTiktokScope || 'all';
  if (scope === 'dm' && isGroup) return false;
  if (scope === 'group' && !isGroup) return false;
  return true;
}

export function formatCompactCount(value?: number | null): string {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return '';
  if (value >= 1_000_000_000) return `${(value / 1_000_000_000).toFixed(1).replace(/\.0$/, '')}B`;
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(1).replace(/\.0$/, '')}K`;
  return String(Math.round(value));
}

export function formatDurationSeconds(sec?: number | null): string {
  if (typeof sec !== 'number' || !Number.isFinite(sec) || sec <= 0) return '';
  const total = Math.round(sec);
  const mins = Math.floor(total / 60);
  const rem = total % 60;
  return `${mins}:${rem.toString().padStart(2, '0')}`;
}

export function formatAutoTikTokCaption(
  media: TikTokResolvedMedia,
  options: {
    botName?: string;
    prefix?: string;
    isHd?: boolean;
    isSlideshow?: boolean;
    slideCount?: number;
  } = {}
): string {
  const botName = (options.botName || 'MR ALI MD').toUpperCase();
  const prefix = options.prefix || '.';
  const qualityBadge = options.isSlideshow
    ? `📸 HD Slideshow (${options.slideCount || media.images?.length || 1} Photos)`
    : options.isHd
    ? '🎬 HD 1080p • No Watermark'
    : '🎬 Clean • No Watermark';

  const creator = media.authorHandle
    ? `@${media.authorHandle.replace(/^@/, '')}`
    : media.authorName || '';

  const rawTitle = (media.title || '').replace(/\s+/g, ' ').trim();
  const shortTitle = rawTitle.length > 150 ? `${rawTitle.slice(0, 147)}...` : rawTitle;

  const statParts: string[] = [];
  const dur = formatDurationSeconds(media.durationSec);
  if (dur) statParts.push(`⏱️ ${dur}`);
  const views = formatCompactCount(media.views);
  if (views) statParts.push(`👁️ ${views}`);
  const likes = formatCompactCount(media.likes);
  if (likes) statParts.push(`❤️ ${likes}`);

  const lines: string[] = [`╭━━━〔 🎵 *${botName} • TIKTOK VIP* 〕━━━┈⊷`];
  lines.push(`┃ ✨ *Quality:* ${qualityBadge}`);
  if (creator) lines.push(`┃ 👤 *Creator:* ${creator}`);
  if (statParts.length > 0) lines.push(`┃ 📊 ${statParts.join('  •  ')}`);
  lines.push(`╰━━━━━━━━━━━━━━━━━━┈⊷`);

  if (shortTitle) {
    lines.push(`\n📝 ${shortTitle}`);
  }
  lines.push(`\n_⚡ Auto TikTok HD • Turn off: ${prefix}autotiktok off_`);
  return lines.join('\n');
}

/**
 * Validates that a downloaded buffer is a genuine binary media video (not HTML/JSON/truncated).
 */
export function isValidVideoBuffer(
  buf: Buffer | null | undefined,
  contentType?: string | null
): boolean {
  if (!buf || !Buffer.isBuffer(buf)) return false;
  if (buf.length < MIN_TIKTOK_VIDEO_BYTES || buf.length > MAX_TIKTOK_VIDEO_BYTES) return false;

  const ct = String(contentType || '').toLowerCase();
  if (ct.includes('text/html') || ct.includes('application/json') || ct.includes('text/plain')) {
    return false;
  }

  // Inspect opening bytes for accidental HTML / JSON error pages
  const head = buf.subarray(0, 64).toString('utf8').trimStart().toLowerCase();
  if (
    head.startsWith('<!doctype') ||
    head.startsWith('<html') ||
    head.startsWith('<head') ||
    head.startsWith('{"') ||
    head.startsWith('[{')
  ) {
    return false;
  }

  return true;
}

function normalizeUrl(raw: unknown, baseHost?: string): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (trimmed.startsWith('//')) return `https:${trimmed}`;
  if (baseHost && trimmed.startsWith('/')) return `${baseHost}${trimmed}`;
  return undefined;
}

async function resolveViaTikWM(url: string): Promise<TikTokResolvedMedia | null> {
  for (const host of ['https://www.tikwm.com', 'https://api.tikwm.com']) {
    try {
      const { data } = await axios.get(`${host}/api/`, {
        params: { url, hd: 1 },
        timeout: 15000,
        headers: {
          'User-Agent': TIKTOK_USER_AGENT,
          Accept: 'application/json',
        },
      });

      const d = data?.data;
      if (data?.code !== 0 || !d) continue;

      const hdUrl = normalizeUrl(d.hdplay, host);
      const sdUrl = normalizeUrl(d.play, host);
      const images = Array.isArray(d.images)
        ? d.images
            .map((img: unknown) => normalizeUrl(img, host))
            .filter((x: string | undefined): x is string => Boolean(x))
            .slice(0, MAX_SLIDESHOW_IMAGES)
        : [];
      const musicUrl = normalizeUrl(d.music || d.music_info?.play, host);

      if (!hdUrl && !sdUrl && images.length === 0) continue;

      return {
        url,
        hdUrl,
        sdUrl,
        images: images.length > 0 ? images : undefined,
        musicUrl,
        title: typeof d.title === 'string' ? d.title : undefined,
        authorName: typeof d.author?.nickname === 'string' ? d.author.nickname : undefined,
        authorHandle: typeof d.author?.unique_id === 'string' ? d.author.unique_id : undefined,
        durationSec: typeof d.duration === 'number' ? d.duration : undefined,
        views: typeof d.play_count === 'number' ? d.play_count : undefined,
        likes: typeof d.digg_count === 'number' ? d.digg_count : undefined,
        comments: typeof d.comment_count === 'number' ? d.comment_count : undefined,
        shares: typeof d.share_count === 'number' ? d.share_count : undefined,
        provider: 'tikwm',
      };
    } catch {
      // Try next mirror
    }
  }
  return null;
}

async function resolveViaTiklydown(url: string): Promise<TikTokResolvedMedia | null> {
  try {
    const { data } = await axios.get('https://api.tiklydown.eu.org/api/download/v3', {
      params: { url },
      timeout: 14000,
      headers: {
        'User-Agent': TIKTOK_USER_AGENT,
        Accept: 'application/json',
      },
    });
    const res = data?.result;
    if (!res) return null;

    const hdUrl = normalizeUrl(res.videoHD || res.video_hd);
    const sdUrl = normalizeUrl(res.video || res.video1 || res.video2);
    const images = Array.isArray(res.images)
      ? res.images
          .map((item: any) => normalizeUrl(typeof item === 'string' ? item : item?.url))
          .filter((x: string | undefined): x is string => Boolean(x))
          .slice(0, MAX_SLIDESHOW_IMAGES)
      : [];

    if (!hdUrl && !sdUrl && images.length === 0) return null;

    return {
      url,
      hdUrl,
      sdUrl,
      images: images.length > 0 ? images : undefined,
      musicUrl: normalizeUrl(res.music),
      title: typeof res.desc === 'string' ? res.desc : typeof res.title === 'string' ? res.title : undefined,
      authorName: typeof res.author?.nickname === 'string' ? res.author.nickname : undefined,
      authorHandle: typeof res.author?.unique_id === 'string' ? res.author.unique_id : undefined,
      provider: 'tiklydown',
    };
  } catch {
    return null;
  }
}

async function resolveViaSiputzx(url: string): Promise<TikTokResolvedMedia | null> {
  try {
    const { data } = await axios.get('https://api.siputzx.my.id/api/d/tiktok', {
      params: { url },
      timeout: 14000,
      headers: {
        'User-Agent': TIKTOK_USER_AGENT,
        Accept: 'application/json',
      },
    });
    const d = data?.data;
    if (!d) return null;

    const urls: string[] = Array.isArray(d.urls)
      ? d.urls.map((u: unknown) => normalizeUrl(u)).filter((x: string | undefined): x is string => Boolean(x))
      : [];
    const hdUrl = normalizeUrl(d.hdplay) || urls[0];
    const sdUrl = normalizeUrl(d.play) || urls[1] || urls[0];
    if (!hdUrl && !sdUrl) return null;

    return {
      url,
      hdUrl,
      sdUrl,
      title: typeof d.metadata?.title === 'string' ? d.metadata.title : undefined,
      authorName: typeof d.metadata?.creator === 'string' ? d.metadata.creator : undefined,
      provider: 'siputzx',
    };
  } catch {
    return null;
  }
}

async function resolveViaDavidCyril(url: string): Promise<TikTokResolvedMedia | null> {
  try {
    const { data } = await axios.get('https://apis.davidcyriltech.my.id/download/tiktok', {
      params: { url },
      timeout: 14000,
      headers: {
        'User-Agent': TIKTOK_USER_AGENT,
        Accept: 'application/json',
      },
    });
    const r = data?.result;
    if (!r) return null;

    const hdUrl = normalizeUrl(r.video_hd || r.hd || r.video);
    const sdUrl = normalizeUrl(r.video || r.video_sd);
    if (!hdUrl && !sdUrl) return null;

    return {
      url,
      hdUrl,
      sdUrl,
      musicUrl: normalizeUrl(r.music),
      title: typeof r.desc === 'string' ? r.desc : typeof r.title === 'string' ? r.title : undefined,
      authorName: typeof r.author?.nickname === 'string' ? r.author.nickname : undefined,
      provider: 'davidcyril',
    };
  } catch {
    return null;
  }
}

async function resolveViaRuhendScraper(url: string): Promise<TikTokResolvedMedia | null> {
  try {
    const mod = require('ruhend-scraper');
    const ttdl = mod?.ttdl;
    if (typeof ttdl !== 'function') return null;

    const res = await ttdl(url);
    const list = Array.isArray(res?.data) ? res.data : [];
    const videoEntry =
      list.find((m: any) => m?.type === 'video' || /\.(mp4|mov|webm)/i.test(String(m?.url || ''))) ||
      list[0];

    const dlUrl = normalizeUrl(videoEntry?.url || res?.video || res?.wm);
    if (!dlUrl) return null;

    return {
      url,
      sdUrl: dlUrl,
      title: typeof res?.title === 'string' ? res.title : undefined,
      authorName: typeof res?.author === 'string' ? res.author : undefined,
      provider: 'ruhend-scraper',
    };
  } catch {
    return null;
  }
}

/**
 * Resolves a TikTok URL to HD no-watermark video (or photo slideshow) using a 5-provider chain.
 */
export async function resolveTikTokMedia(url: string): Promise<TikTokResolvedMedia> {
  const providers: Array<() => Promise<TikTokResolvedMedia | null>> = [
    () => resolveViaTikWM(url),
    () => resolveViaTiklydown(url),
    () => resolveViaSiputzx(url),
    () => resolveViaDavidCyril(url),
    () => resolveViaRuhendScraper(url),
  ];

  for (const runProvider of providers) {
    try {
      const result = await runProvider();
      if (result && (result.hdUrl || result.sdUrl || (result.images && result.images.length > 0))) {
        return result;
      }
    } catch {
      // Continue to next fallback provider
    }
  }

  throw new Error('All TikTok HD download providers failed to resolve this link.');
}

async function fetchMediaBuffer(mediaUrl: string, maxBytes: number): Promise<{ buffer: Buffer; contentType: string }> {
  const response = await axios.get<ArrayBuffer>(mediaUrl, {
    responseType: 'arraybuffer',
    timeout: 35000,
    maxContentLength: maxBytes,
    maxBodyLength: maxBytes,
    headers: {
      'User-Agent': TIKTOK_USER_AGENT,
      Accept: '*/*',
      Referer: 'https://www.tiktok.com/',
    },
  });

  const buffer = Buffer.from(response.data);
  const contentType = String(response.headers?.['content-type'] || '');
  return { buffer, contentType };
}

/**
 * Downloads the video buffer preferring true HD no-watermark, with automatic seamless fallback
 * to SD no-watermark if the HD stream fails or exceeds WhatsApp/RAM size limits.
 */
export async function downloadTikTokVideoWithFallback(
  media: TikTokResolvedMedia
): Promise<DownloadedTikTokVideo> {
  const candidates: Array<{ url: string; isHd: boolean }> = [];
  if (media.hdUrl) candidates.push({ url: media.hdUrl, isHd: true });
  if (media.sdUrl && media.sdUrl !== media.hdUrl) {
    candidates.push({ url: media.sdUrl, isHd: false });
  }

  let lastError: Error | null = null;
  for (const candidate of candidates) {
    try {
      const { buffer, contentType } = await fetchMediaBuffer(candidate.url, MAX_TIKTOK_VIDEO_BYTES);
      if (isValidVideoBuffer(buffer, contentType)) {
        return {
          buffer,
          isHd: candidate.isHd,
          sourceUrl: candidate.url,
          sizeBytes: buffer.length,
        };
      }
      lastError = new Error(`Invalid video payload (${contentType || 'unknown'}, ${buffer.length} bytes)`);
    } catch (err: any) {
      lastError = err instanceof Error ? err : new Error(String(err));
    }
  }

  throw lastError || new Error('Failed to download TikTok video stream.');
}

/**
 * Downloads a single TikTok photo slideshow image safely (max 10 MB).
 */
export async function downloadTikTokImageBuffer(imageUrl: string): Promise<Buffer | null> {
  try {
    const { buffer, contentType } = await fetchMediaBuffer(imageUrl, 10 * 1024 * 1024);
    if (!buffer || buffer.length < 1024) return null;
    if (contentType.toLowerCase().includes('text/html')) return null;
    return buffer;
  } catch {
    return null;
  }
}
