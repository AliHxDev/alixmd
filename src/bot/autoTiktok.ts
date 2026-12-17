/**
 * VIP Auto TikTok HD (No-Watermark) Downloader & Detector.
 *
 * Architecture:
 * - Detects ALL TikTok video, photo slideshow, and mobile short links (vt/vm/lite/m/www).
 * - Expands mobile short links (vt.tiktok.com / vm.tiktok.com / tiktok.com/t/...) to canonical URLs.
 * - Uses a unified 5-provider resolve + verified-download pipeline so if ANY provider rate-limits,
 *   returns a dead proxy, or serves a 403/oversized CDN stream, it seamlessly tries the next provider:
 *   1. JerryCoder Cloudflare Worker (fast ~700ms HD + SD + Slideshows, no Render IP rate-limit)
 *   2. Siputzx API (fastdl.muscdn.app HD + SD + Slideshows)
 *   3. TikWM Official (POST hd=1 with 1.2s rate-limit retry)
 *   4. SSSTik Direct (tikcdn.io clean no-watermark streams)
 *   5. ruhend-scraper (local ttdl fallback)
 * - Enforces WhatsApp-safe size cap (24 MB) on HD streams with automatic SD no-watermark fallback
 *   so videos NEVER fail upload or OOM on 512MB RAM servers.
 */

import axios from 'axios';
import http from 'http';
import https from 'https';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);

const ipv4HttpAgent = new http.Agent({ family: 4, keepAlive: true });
const ipv4HttpsAgent = new https.Agent({ family: 4, keepAlive: true });

export const TIKTOK_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export const MAX_TIKTOK_VIDEO_BYTES = 24 * 1024 * 1024; // 24 MB (WhatsApp upload + 512MB RAM safe)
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
  hdFallbackUrls?: string[];
  sdUrl?: string;
  sdFallbackUrls?: string[];
  coverUrl?: string;
  hdSizeBytes?: number;
  sdSizeBytes?: number;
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

export interface AutoTikTokDownloadResult {
  kind: 'video' | 'slideshow';
  media: TikTokResolvedMedia;
  video?: DownloadedTikTokVideo;
  images?: Buffer[];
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
  if (
    !remoteJid ||
    remoteJid === 'status@broadcast' ||
    remoteJid.endsWith('@broadcast') ||
    remoteJid.endsWith('@newsletter')
  ) {
    return false;
  }

  const isGroup = remoteJid.endsWith('@g.us');
  const scope: AutoTikTokScope = prefs.autoTiktokScope || 'all';
  if (scope === 'dm' && isGroup) return false;
  if (scope === 'group' && !isGroup) return false;
  return true;
}

export interface AutoTikTokCommandTransition {
  handled: boolean;
  patch?: { autoTiktok: boolean; autoTiktokScope?: AutoTikTokScope };
  label?: string;
}

/**
 * Pure state-transition resolver for `.autotiktok` / `.att` subcommands:
 * supports `on`, `off`, `dm`, `dm on/off`, `group`, `groups`, `group on/off`, `all`.
 */
export function applyAutoTikTokCommandAction(
  current: AutoTikTokPrefsLike,
  rawSub: string | null | undefined,
  rawSecondArg?: string | null
): AutoTikTokCommandTransition {
  const sub = String(rawSub || '').trim().toLowerCase();
  const second = String(rawSecondArg || '').trim().toLowerCase();
  const currentScope: AutoTikTokScope = current.autoTiktokScope || 'all';

  if (sub === 'on' || sub === 'enable') {
    return {
      handled: true,
      patch: { autoTiktok: true, autoTiktokScope: currentScope },
      label: currentScope === 'dm' ? 'DM Only' : currentScope === 'group' ? 'Groups Only' : 'DM + Groups',
    };
  }

  if (sub === 'off' || sub === 'disable') {
    return {
      handled: true,
      patch: { autoTiktok: false },
      label: 'OFF',
    };
  }

  if (sub === 'dm' || sub === 'private' || sub === 'inbox') {
    if (second === 'off' || second === 'disable') {
      if (current.autoTiktok && currentScope === 'all') {
        return {
          handled: true,
          patch: { autoTiktok: true, autoTiktokScope: 'group' },
          label: 'Groups Only (DM Disabled)',
        };
      }
      return {
        handled: true,
        patch: { autoTiktok: false },
        label: 'OFF',
      };
    }
    return {
      handled: true,
      patch: { autoTiktok: true, autoTiktokScope: 'dm' },
      label: 'DM Only',
    };
  }

  if (sub === 'group' || sub === 'groups' || sub === 'gc') {
    if (second === 'off' || second === 'disable') {
      if (current.autoTiktok && currentScope === 'all') {
        return {
          handled: true,
          patch: { autoTiktok: true, autoTiktokScope: 'dm' },
          label: 'DM Only (Groups Disabled)',
        };
      }
      return {
        handled: true,
        patch: { autoTiktok: false },
        label: 'OFF',
      };
    }
    return {
      handled: true,
      patch: { autoTiktok: true, autoTiktokScope: 'group' },
      label: 'Groups Only',
    };
  }

  if (sub === 'all' || sub === 'both') {
    return {
      handled: true,
      patch: { autoTiktok: true, autoTiktokScope: 'all' },
      label: 'DM + Groups',
    };
  }

  return { handled: false };
}

export const LEGACY_REMOVED_CHANNEL_JID = '120363403978278535@newsletter';
export const DEFAULT_OFFICIAL_CHANNEL_URL = 'https://whatsapp.com/channel/0029Vb78kB48kyyJDcRGII1m';

export function normalizeNewsletterJid(raw?: string | null): string {
  const cleaned = String(raw || '').trim();
  if (!cleaned) return '';
  if (cleaned.endsWith('@newsletter')) return cleaned;
  if (/^\d{12,}$/.test(cleaned)) return `${cleaned}@newsletter`;
  return '';
}

export function buildChannelForwardContext(params: {
  newsletterJid?: string | null;
  newsletterName?: string | null;
  serverMessageId?: number;
}): {
  forwardingScore: number;
  isForwarded: boolean;
  forwardedNewsletterMessageInfo: {
    newsletterJid: string;
    newsletterName: string;
    serverMessageId: number;
    contentType: number;
  };
} {
  const jid = normalizeNewsletterJid(params.newsletterJid) || LEGACY_REMOVED_CHANNEL_JID;
  const name = String(params.newsletterName || 'MR ALI MD Official').trim() || 'MR ALI MD Official';
  return {
    forwardingScore: 999,
    isForwarded: true,
    forwardedNewsletterMessageInfo: {
      newsletterJid: jid,
      newsletterName: name,
      serverMessageId: typeof params.serverMessageId === 'number' ? params.serverMessageId : 100,
      contentType: 1,
    },
  };
}

export function buildViewChannelInteractiveButton(
  channelUrl?: string | null,
  displayText: string = 'View channel'
): {
  name: 'cta_url';
  buttonParamsJson: string;
} {
  const rawUrl = String(channelUrl || '').trim();
  const safeUrl =
    rawUrl.startsWith('http://') || rawUrl.startsWith('https://')
      ? rawUrl
      : DEFAULT_OFFICIAL_CHANNEL_URL;
  const label = String(displayText || 'View channel').trim() || 'View channel';
  return {
    name: 'cta_url',
    buttonParamsJson: JSON.stringify({
      display_text: label,
      url: safeUrl,
      merchant_url: safeUrl,
    }),
  };
}

export function buildChannelForwardContextOrFallback(params: {
  newsletterJid?: string | null;
  newsletterName?: string | null;
  channelUrl?: string | null;
  botName?: string | null;
  serverMessageId?: number;
}): {
  forwardingScore: number;
  isForwarded: boolean;
  forwardedNewsletterMessageInfo?: {
    newsletterJid: string;
    newsletterName: string;
    serverMessageId: number;
    contentType: number;
  };
  externalAdReply?: {
    title: string;
    body: string;
    sourceUrl: string;
    mediaType: number;
  };
} {
  const normalizedJid = normalizeNewsletterJid(params.newsletterJid);
  const channelUrl = String(params.channelUrl || DEFAULT_OFFICIAL_CHANNEL_URL).trim() || DEFAULT_OFFICIAL_CHANNEL_URL;
  const isLegacyUnrequested =
    normalizedJid === LEGACY_REMOVED_CHANNEL_JID && !channelUrl.includes('120363403978278535');
  const effectiveJid = isLegacyUnrequested ? '' : normalizedJid;
  const name =
    String(params.newsletterName || params.botName || 'MR ALI MD Official').trim() || 'MR ALI MD Official';

  if (effectiveJid) {
    return buildChannelForwardContext({
      newsletterJid: effectiveJid,
      newsletterName: name,
      serverMessageId: params.serverMessageId,
    });
  }

  return {
    forwardingScore: 999,
    isForwarded: true,
    externalAdReply: {
      title: name,
      body: String(params.botName || name).trim() || 'MR ALI MD',
      sourceUrl: channelUrl,
      mediaType: 1,
    },
  };
}

/**
 * Media-safe Official Channel Forward contextInfo builder for video/image messages.
 *
 * CRITICAL: WhatsApp mobile/Business recipients reject or drop `videoMessage` payloads that
 * carry `externalAdReply` + fake `forwardingScore: 999` without a real `forwardedNewsletterMessageInfo`
 * (causing single-tick non-delivery). Therefore:
 * - When a genuine `@newsletter` JID is resolved, attach ONLY clean `forwardedNewsletterMessageInfo`
 *   with `forwardingScore: 1, isForwarded: true` (renders "Forwarded from <Channel>" natively!).
 * - When no real `@newsletter` JID is resolved yet, return `undefined` so the video delivers reliably.
 */
export function buildMediaChannelForwardContext(params: {
  newsletterJid?: string | null;
  newsletterName?: string | null;
  channelUrl?: string | null;
  botName?: string | null;
  serverMessageId?: number | null;
}):
  | {
      forwardingScore: number;
      isForwarded: boolean;
      forwardedNewsletterMessageInfo: {
        newsletterJid: string;
        newsletterName: string;
        serverMessageId: number;
        contentType: number;
      };
    }
  | undefined {
  const normalizedJid = normalizeNewsletterJid(params.newsletterJid);
  const channelUrl = String(params.channelUrl || DEFAULT_OFFICIAL_CHANNEL_URL).trim();
  const isLegacyUnrequested =
    normalizedJid === LEGACY_REMOVED_CHANNEL_JID && !channelUrl.includes('120363403978278535');
  const effectiveJid = isLegacyUnrequested ? '' : normalizedJid;
  if (!effectiveJid) {
    return undefined;
  }

  const name =
    String(params.newsletterName || params.botName || 'MR ALI MD Official').trim() || 'MR ALI MD Official';
  const msgId =
    typeof params.serverMessageId === 'number' &&
    Number.isFinite(params.serverMessageId) &&
    params.serverMessageId > 0
      ? Math.floor(params.serverMessageId)
      : 100;

  return {
    forwardingScore: 999,
    isForwarded: true,
    forwardedNewsletterMessageInfo: {
      newsletterJid: effectiveJid,
      newsletterName: name,
      serverMessageId: msgId,
      contentType: 1,
    },
  };
}

const GENERIC_CHANNEL_PLACEHOLDER_LABELS = new Set([
  'official whatsapp channel',
  'whatsapp channel',
  'official channel',
  'whatsapp',
  'channel',
]);

/**
 * Extracts a newsletter JID (`120363...@newsletter`) and display name from any Baileys
 * `newsletterMetadata`, `xwa2_newsletter_metadata`, `xwa2_newsletter_subscribed`, or XML IQ response.
 */
export function extractNewsletterFromMexPayload(
  payload: any,
  targetInviteCode?: string | null,
  targetChannelName?: string | string[] | null,
  options?: { requireMatch?: boolean }
): { jid: string; name?: string } | null {
  if (!payload) return null;

  const cleanInvite = String(targetInviteCode || '').trim().toLowerCase();
  const rawNames = Array.isArray(targetChannelName) ? targetChannelName : [targetChannelName];
  const candidateNames = Array.from(
    new Set(
      rawNames
        .map((n) => String(n || '').trim().toLowerCase())
        .filter((n) => Boolean(n) && !GENERIC_CHANNEL_PLACEHOLDER_LABELS.has(n))
    )
  );

  const entriesMap = new Map<string, { jid: string; name?: string; invite?: string }>();
  const upsertEntry = (jid: string, name?: string, invite?: string) => {
    if (!jid) return;
    if (jid === LEGACY_REMOVED_CHANNEL_JID && cleanInvite) return;
    const existing = entriesMap.get(jid);
    if (!existing) {
      entriesMap.set(jid, {
        jid,
        name: name || undefined,
        invite: invite || undefined,
      });
      return;
    }
    if (!existing.name && name) existing.name = name;
    if (!existing.invite && invite) existing.invite = invite;
  };

  const collect = (node: any, depth: number) => {
    if (!node || depth > 10) return;
    if (Buffer.isBuffer(node) || node instanceof Uint8Array) {
      const decoded = Buffer.isBuffer(node)
        ? node.toString('utf8')
        : Buffer.from(node.buffer, node.byteOffset, node.byteLength).toString('utf8');
      collect(decoded, depth + 1);
      return;
    }
    if (typeof node === 'string') {
      const matches = node.match(/(120363\d{8,20}@newsletter|\d{14,22}@newsletter)/gi);
      if (matches) {
        for (const rawMatch of matches) {
          const jid = normalizeNewsletterJid(rawMatch);
          if (jid) upsertEntry(jid);
        }
      }
      return;
    }
    if (Array.isArray(node)) {
      for (const item of node) collect(item, depth + 1);
      return;
    }
    if (typeof node !== 'object') return;

    const rawId =
      node.id ||
      node.jid ||
      node.newsletter_id ||
      node.channel_id ||
      node.attrs?.jid ||
      node.attrs?.id ||
      node.attrs?.newsletter_jid;
    const jid = normalizeNewsletterJid(typeof rawId === 'string' ? rawId : '');
    if (jid) {
      const thread = node.thread_metadata || node.metadata || node;
      const name = String(
        thread?.name?.text ||
          (typeof thread?.name === 'string' ? thread.name : '') ||
          node.name?.text ||
          (typeof node.name === 'string' ? node.name : '') ||
          thread?.title ||
          node.title ||
          ''
      ).trim();
      const invite = String(
        thread?.invite || node.invite || node.invite_code || node.attrs?.invite || ''
      ).trim();
      upsertEntry(jid, name || undefined, invite || undefined);
    }

    for (const val of Object.values(node)) {
      if (val && (typeof val === 'object' || typeof val === 'string')) {
        collect(val, depth + 1);
      }
    }
  };

  collect(payload, 0);
  const entries = Array.from(entriesMap.values());
  if (entries.length === 0) return null;

  if (cleanInvite) {
    const exactInvite = entries.find((e) => e.invite && e.invite.toLowerCase() === cleanInvite);
    if (exactInvite) return { jid: exactInvite.jid, name: exactInvite.name };
  }
  if (candidateNames.length > 0) {
    for (const targetName of candidateNames) {
      const exactName = entries.find((e) => e.name && e.name.trim().toLowerCase() === targetName);
      if (exactName) return { jid: exactName.jid, name: exactName.name };
    }
    for (const targetName of candidateNames) {
      if (targetName.length < 4) continue;
      const partialName = entries.find((e) => {
        const entryName = e.name?.trim().toLowerCase() || '';
        if (entryName.length < 4) return false;
        return entryName.includes(targetName) || targetName.includes(entryName);
      });
      if (partialName) return { jid: partialName.jid, name: partialName.name };
    }
  }
  // If only 1 channel was returned (e.g. direct invite metadata lookup), return it ONLY if its invite code does not conflict
  // and caller did not explicitly require an invite/name match (such as xwa2_newsletter_subscribed).
  if (!options?.requireMatch && entries.length === 1) {
    const only = entries[0];
    if (cleanInvite && only.invite && only.invite.toLowerCase() !== cleanInvite) {
      return null;
    }
    return { jid: only.jid, name: only.name };
  }
  return null;
}

/**
 * Extracts the latest numeric `server_id` from a Baileys `newsletterFetchMessages` XML node.
 */
export function extractLatestNewsletterServerMsgId(node: any): number | undefined {
  if (!node || typeof node !== 'object') return undefined;
  let maxId = 0;
  const walk = (n: any, depth: number) => {
    if (!n || depth > 8) return;
    if (Array.isArray(n)) {
      for (const item of n) walk(item, depth + 1);
      return;
    }
    if (typeof n !== 'object') return;
    const rawSid = n.attrs?.server_id || n.server_id || n.serverMessageId || n.serverId;
    if (rawSid !== undefined && rawSid !== null) {
      const parsed = Number(rawSid);
      if (Number.isFinite(parsed) && parsed > maxId && parsed < 2_000_000_000) {
        maxId = Math.floor(parsed);
      }
    }
    if (n.content) walk(n.content, depth + 1);
    if (n.messages) walk(n.messages, depth + 1);
    if (n.data) walk(n.data, depth + 1);
  };
  walk(node, 0);
  return maxId > 0 ? maxId : undefined;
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
    omitFooter?: boolean;
    channelUrl?: string | null;
    channelName?: string | null;
    isTenantBrand?: boolean;
  } = {}
): string {
  const botName = (options.botName || 'MR ALI MD').toUpperCase();
  const prefix = options.prefix || '.';
  const rawChannelUrl = typeof options.channelUrl === 'string' ? options.channelUrl.trim() : '';
  const channelUrl = options.isTenantBrand
    ? rawChannelUrl
    : rawChannelUrl || DEFAULT_OFFICIAL_CHANNEL_URL;
  const channelLabel = String(options.channelName || options.botName || 'Official Channel').trim();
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
  if (channelUrl || channelLabel) {
    lines.push(`┃ 📢 *Channel:* ${channelLabel}`);
  }
  lines.push(`╰━━━━━━━━━━━━━━━━━━┈⊷`);

  if (shortTitle) {
    lines.push(`\n📝 ${shortTitle}`);
  }
  if (channelUrl) {
    lines.push(`\n🟢 *Follow Channel:* ${channelUrl}`);
  }
  if (!options.omitFooter) {
    lines.push(`_⚡ Auto TikTok HD • Turn off: ${prefix}autotiktok off_`);
  }
  return lines.join('\n');
}

/**
 * Validates that a downloaded buffer is a genuine binary media video (not HTML/JSON/truncated).
 */
export function isValidVideoBuffer(
  buf: Buffer | null | undefined,
  contentType?: string | null,
  maxBytes: number = MAX_TIKTOK_VIDEO_BYTES
): boolean {
  if (!buf || !Buffer.isBuffer(buf)) return false;
  if (buf.length < MIN_TIKTOK_VIDEO_BYTES || buf.length > maxBytes) return false;

  const ct = String(contentType || '').toLowerCase();
  if (ct.includes('text/html') || ct.includes('application/json') || ct.includes('text/plain')) {
    return false;
  }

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

function parseOptionalNumber(raw: unknown): number | undefined {
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  if (typeof raw === 'string') {
    const cleaned = raw.replace(/[.,\s]/g, '');
    if (/^\d+$/.test(cleaned)) {
      const n = Number(cleaned);
      if (Number.isFinite(n)) return n;
    }
  }
  return undefined;
}

/**
 * Expands mobile TikTok short links (vt.tiktok.com, vm.tiktok.com, lite.tiktok.com, /t/...)
 * to the canonical tiktok.com/@user/video/<id> URL so every downstream API handles them reliably.
 */
export async function expandTikTokShortUrl(url: string): Promise<string> {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    const needsExpand =
      host.startsWith('vt.') ||
      host.startsWith('vm.') ||
      host.startsWith('lite.') ||
      host.startsWith('m.') ||
      parsed.pathname.startsWith('/t/') ||
      !/\/(video|photo)\/\d+/i.test(parsed.pathname);

    if (!needsExpand) return url;

    const resp = await axios.get(url, {
      maxRedirects: 8,
      timeout: 5500,
      httpAgent: ipv4HttpAgent,
      httpsAgent: ipv4HttpsAgent,
      validateStatus: (s) => s >= 200 && s < 400,
      headers: {
        'User-Agent': TIKTOK_USER_AGENT,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      },
    });

    const finalUrl: string | undefined =
      (resp.request as any)?.res?.responseUrl ||
      (typeof resp.headers?.location === 'string' ? resp.headers.location : undefined);

    if (finalUrl && /tiktok\.com\/.*(?:video|photo)\/\d+/i.test(finalUrl)) {
      // Strip noisy tracking query params from canonical video URL
      const clean = new URL(finalUrl);
      clean.search = '';
      return clean.toString();
    }
  } catch {
    // Keep original short URL; APIs also accept short URLs directly
  }
  return url;
}

function parseTikWMData(d: any, url: string, provider: string, baseHost?: string): TikTokResolvedMedia | null {
  if (!d || typeof d !== 'object') return null;

  const hdUrl = normalizeUrl(d.hdplay, baseHost);
  const sdUrl = normalizeUrl(d.play, baseHost);
  const images = Array.isArray(d.images)
    ? d.images
        .map((img: unknown) => normalizeUrl(img, baseHost))
        .filter((x: string | undefined): x is string => Boolean(x))
        .slice(0, MAX_SLIDESHOW_IMAGES)
    : [];
  const musicUrl = normalizeUrl(d.music || d.music_info?.play, baseHost);

  if (!hdUrl && !sdUrl && images.length === 0) return null;

  const coverUrl = normalizeUrl(d.origin_cover || d.cover || d.ai_dynamic_cover, baseHost);

  return {
    url,
    hdUrl,
    sdUrl,
    coverUrl,
    hdSizeBytes: parseOptionalNumber(d.hd_size),
    sdSizeBytes: parseOptionalNumber(d.size),
    images: images.length > 0 ? images : undefined,
    musicUrl,
    title: typeof d.title === 'string' ? d.title : undefined,
    authorName: typeof d.author?.nickname === 'string' ? d.author.nickname : undefined,
    authorHandle: typeof d.author?.unique_id === 'string' ? d.author.unique_id : undefined,
    durationSec: parseOptionalNumber(d.duration),
    views: parseOptionalNumber(d.play_count),
    likes: parseOptionalNumber(d.digg_count),
    comments: parseOptionalNumber(d.comment_count),
    shares: parseOptionalNumber(d.share_count),
    provider,
  };
}

/**
 * Provider 2: DavidCyril TikTok API (fast ~900ms no-watermark video + proxy stream)
 */
export function parseDavidCyrilTikTokResponse(data: any, url: string): TikTokResolvedMedia | null {
  const r = data?.result;
  if (!r || typeof r !== 'object') return null;

  const hdUrl = normalizeUrl(r.video_hd || r.hd || r.hdplay);
  const sdCandidates = [
    normalizeUrl(r.video),
    normalizeUrl(r.video_sd),
    normalizeUrl(r.sd),
    normalizeUrl(r.play),
    normalizeUrl(r.nowm),
  ].filter((x: string | undefined): x is string => Boolean(x));

  const images = Array.isArray(r.images)
    ? r.images
        .map((img: any) => normalizeUrl(typeof img === 'string' ? img : img?.url))
        .filter((x: string | undefined): x is string => Boolean(x))
        .slice(0, MAX_SLIDESHOW_IMAGES)
    : [];

  if (!hdUrl && sdCandidates.length === 0 && images.length === 0) return null;

  return {
    url,
    hdUrl: hdUrl || sdCandidates[0],
    sdUrl: sdCandidates[0] || hdUrl,
    sdFallbackUrls: sdCandidates.slice(1),
    coverUrl: normalizeUrl(r.cover || r.thumbnail || r.origin_cover || r.image),
    images: images.length > 0 ? images : undefined,
    musicUrl: normalizeUrl(r.music || r.audio),
    title:
      typeof r.title === 'string'
        ? r.title
        : typeof r.desc === 'string'
        ? r.desc
        : typeof r.description === 'string'
        ? r.description
        : undefined,
    authorName:
      typeof r.author === 'string'
        ? r.author
        : typeof r.author?.nickname === 'string'
        ? r.author.nickname
        : typeof r.nickname === 'string'
        ? r.nickname
        : undefined,
    authorHandle:
      typeof r.username === 'string'
        ? r.username
        : typeof r.author?.unique_id === 'string'
        ? r.author.unique_id
        : undefined,
    durationSec: parseOptionalNumber(r.duration),
    views: parseOptionalNumber(r.views || r.play_count),
    likes: parseOptionalNumber(r.likes || r.like || r.digg_count),
    provider: 'davidcyril',
  };
}

async function resolveViaDavidCyril(url: string): Promise<TikTokResolvedMedia | null> {
  try {
    const { data } = await axios.get('https://apis.davidcyriltech.my.id/download/tiktok', {
      params: { url },
      httpAgent: ipv4HttpAgent,
      httpsAgent: ipv4HttpsAgent,
      timeout: 5500,
      headers: { 'User-Agent': TIKTOK_USER_AGENT, Accept: 'application/json' },
    });
    return parseDavidCyrilTikTokResponse(data, url);
  } catch {
    return null;
  }
}

/**
 * Provider 2: Siputzx API (returns proxied fastdl.muscdn.app HD + SD streams + slideshows)
 */
export function parseSiputzxResponse(data: any, url: string): TikTokResolvedMedia | null {
  const d = data?.data;
  if (!d || typeof d !== 'object') return null;

  const hdCandidates = [
    normalizeUrl(d.video?.hd?.url),
    normalizeUrl(d.video?.hd?.source),
    normalizeUrl(d.hdplay),
  ].filter((x: string | undefined): x is string => Boolean(x));

  const sdCandidates = [
    normalizeUrl(d.video?.sd?.url),
    normalizeUrl(d.video?.sd?.source),
    normalizeUrl(d.play),
    ...(Array.isArray(d.urls) ? d.urls.map((u: unknown) => normalizeUrl(u)).filter((x: string | undefined): x is string => Boolean(x)) : []),
  ].filter((x: string | undefined): x is string => Boolean(x));

  const images = Array.isArray(d.images)
    ? d.images
        .map((item: any) => normalizeUrl(typeof item === 'string' ? item : item?.url || item?.source))
        .filter((x: string | undefined): x is string => Boolean(x))
        .slice(0, MAX_SLIDESHOW_IMAGES)
    : [];

  if (hdCandidates.length === 0 && sdCandidates.length === 0 && images.length === 0) {
    return null;
  }

  return {
    url,
    hdUrl: hdCandidates[0],
    hdFallbackUrls: hdCandidates.slice(1),
    sdUrl: sdCandidates[0],
    sdFallbackUrls: sdCandidates.slice(1),
    coverUrl: normalizeUrl(d.cover || d.thumbnail || d.origin_cover || d.metadata?.cover || d.metadata?.thumbnail),
    images: images.length > 0 ? images : undefined,
    musicUrl: normalizeUrl(d.music?.url || d.music?.source || d.music),
    title:
      typeof d.description === 'string'
        ? d.description
        : typeof d.metadata?.title === 'string'
        ? d.metadata.title
        : undefined,
    authorName:
      typeof d.author === 'string'
        ? d.author
        : typeof d.metadata?.creator === 'string'
        ? d.metadata.creator
        : undefined,
    authorHandle: typeof d.username === 'string' ? d.username : undefined,
    provider: 'siputzx',
  };
}

async function resolveViaSiputzx(url: string): Promise<TikTokResolvedMedia | null> {
  try {
    const { data } = await axios.get('https://api.siputzx.my.id/api/d/tiktok', {
      params: { url },
      httpAgent: ipv4HttpAgent,
      httpsAgent: ipv4HttpsAgent,
      timeout: 5500,
      headers: { 'User-Agent': TIKTOK_USER_AGENT, Accept: 'application/json' },
    });
    return parseSiputzxResponse(data, url);
  } catch {
    return null;
  }
}

/**
 * Provider 3: TikWM Official (POST hd=1 with mirror host fallback & fast retry on 1-req/sec limit)
 */
async function resolveViaTikWM(url: string): Promise<TikTokResolvedMedia | null> {
  const hosts = ['https://www.tikwm.com', 'https://api.tikwm.com'];
  for (let attempt = 0; attempt < 2; attempt++) {
    const host = hosts[attempt % hosts.length];
    try {
      const body = new URLSearchParams({ url, hd: '1' });
      const { data } = await axios.post(`${host}/api/`, body.toString(), {
        httpAgent: ipv4HttpAgent,
        httpsAgent: ipv4HttpsAgent,
        timeout: attempt === 0 ? 5500 : 6500,
        headers: {
          'User-Agent': TIKTOK_USER_AGENT,
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/json',
        },
      });
      if (data?.code === 0 && data?.data) {
        return parseTikWMData(data.data, url, 'tikwm', host);
      }
      // Free API 1 req/sec rate limit — brief retry on mirror host
      if (attempt === 0 && String(data?.msg || '').toLowerCase().includes('limit')) {
        await new Promise((r) => setTimeout(r, 450));
        continue;
      }
      return null;
    } catch {
      if (attempt === 0) continue;
      return null;
    }
  }
  return null;
}

/**
 * Provider 4: SSSTik Direct (tikcdn.io no-watermark streams)
 */
async function resolveViaSSSTik(url: string): Promise<TikTokResolvedMedia | null> {
  try {
    const body = new URLSearchParams({ id: url, locale: 'en', tt: 'RFBiZ3Bi' });
    const { data } = await axios.post('https://ssstik.io/abc?url=dl', body.toString(), {
      httpAgent: ipv4HttpAgent,
      httpsAgent: ipv4HttpsAgent,
      timeout: 6500,
      headers: {
        'User-Agent': TIKTOK_USER_AGENT,
        'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
        Origin: 'https://ssstik.io',
        Referer: 'https://ssstik.io/en',
      },
    });
    const html = String(data || '');
    const allLinks = html.match(/https:\/\/[^\s"'<>]+/g) || [];
    const videoLinks = Array.from(
      new Set(
        allLinks.filter(
          (l) =>
            /https:\/\/tikcdn\.io\/ssstik\/(?:v\/)?\d+/i.test(l) &&
            !/\/(p|a|m)\//i.test(l)
        )
      )
    );
    if (videoLinks.length === 0) return null;

    const hdLink = videoLinks.find((l) => /\/ssstik\/v\//i.test(l));
    const sdLink = videoLinks.find((l) => !/\/ssstik\/v\//i.test(l)) || videoLinks[0];
    return {
      url,
      hdUrl: hdLink,
      sdUrl: sdLink,
      provider: 'ssstik',
    };
  } catch {
    return null;
  }
}

/**
 * Provider 5: ruhend-scraper (local ttdl fallback — handles top-level video_hd / video fields)
 */
export function parseRuhendResponse(res: any, url: string): TikTokResolvedMedia | null {
  if (!res || typeof res !== 'object') return null;
  const list = Array.isArray(res.data) ? res.data : [];
  const videoEntry =
    list.find((m: any) => m?.type === 'video' || /\.(mp4|mov|webm)/i.test(String(m?.url || ''))) ||
    list[0];

  const hdUrl = normalizeUrl(res.video_hd);
  const sdUrl = normalizeUrl(res.video || videoEntry?.url);
  if (!hdUrl && !sdUrl) return null;

  return {
    url,
    hdUrl,
    sdUrl,
    coverUrl: normalizeUrl(res.cover || res.thumbnail || res.origin_cover),
    musicUrl: normalizeUrl(res.music),
    title: typeof res.title === 'string' ? res.title : undefined,
    authorName: typeof res.author === 'string' ? res.author : undefined,
    authorHandle: typeof res.username === 'string' ? res.username : undefined,
    views: parseOptionalNumber(res.views),
    likes: parseOptionalNumber(res.like),
    provider: 'ruhend-scraper',
  };
}

async function resolveViaRuhendScraper(url: string): Promise<TikTokResolvedMedia | null> {
  try {
    const mod = require('ruhend-scraper');
    const ttdl = mod?.ttdl;
    if (typeof ttdl !== 'function') return null;
    const res = await Promise.race([
      ttdl(url),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 6500)),
    ]);
    return parseRuhendResponse(res, url);
  } catch {
    return null;
  }
}

async function fetchMediaBuffer(
  mediaUrl: string,
  maxBytes: number,
  includeReferer: boolean = false
): Promise<{ buffer: Buffer; contentType: string }> {
  const headers: Record<string, string> = {
    'User-Agent': TIKTOK_USER_AGENT,
    Accept: '*/*',
  };
  if (includeReferer) {
    headers.Referer = 'https://www.tiktok.com/';
  }

  const response = await axios.get<ArrayBuffer>(mediaUrl, {
    responseType: 'arraybuffer',
    httpAgent: ipv4HttpAgent,
    httpsAgent: ipv4HttpsAgent,
    timeout: 14000,
    maxContentLength: maxBytes,
    maxBodyLength: maxBytes,
    headers,
  });

  const buffer = Buffer.from(response.data);
  const contentType = String(response.headers?.['content-type'] || '');
  return { buffer, contentType };
}

/**
 * Downloads the video buffer preferring true HD no-watermark (when <= 24 MB),
 * with automatic seamless fallback to SD no-watermark AND referer-less/with-referer retry.
 */
export async function downloadTikTokVideoWithFallback(
  media: TikTokResolvedMedia
): Promise<DownloadedTikTokVideo> {
  const candidates: Array<{ url: string; isHd: boolean }> = [];
  const seen = new Set<string>();

  const pushCandidate = (u: string | undefined, isHd: boolean) => {
    if (!u || seen.has(u)) return;
    seen.add(u);
    candidates.push({ url: u, isHd });
  };

  // Skip HD upfront if provider already reports HD size > WhatsApp 24 MB safe limit
  const skipHdForSize =
    typeof media.hdSizeBytes === 'number' &&
    media.hdSizeBytes > MAX_TIKTOK_VIDEO_BYTES &&
    Boolean(media.sdUrl);

  if (!skipHdForSize) {
    pushCandidate(media.hdUrl, true);
    for (const u of media.hdFallbackUrls || []) pushCandidate(u, true);
  }
  pushCandidate(media.sdUrl, false);
  for (const u of media.sdFallbackUrls || []) pushCandidate(u, false);

  let lastError: Error | null = null;
  for (const candidate of candidates) {
    for (const withReferer of [false, true]) {
      try {
        const { buffer, contentType } = await fetchMediaBuffer(
          candidate.url,
          MAX_TIKTOK_VIDEO_BYTES,
          withReferer
        );
        if (isValidVideoBuffer(buffer, contentType)) {
          return {
            buffer,
            isHd: candidate.isHd,
            sourceUrl: candidate.url,
            sizeBytes: buffer.length,
          };
        }
        lastError = new Error(
          `Invalid video payload from ${media.provider} (${contentType || 'unknown'}, ${buffer.length} bytes)`
        );
        // No need to retry with referer if response was 200 OK non-video payload
        break;
      } catch (err: any) {
        const status = err?.response?.status;
        lastError = err instanceof Error ? err : new Error(String(err));
        // Only retry with Referer on 403/401; for size limit / 404 / timeout move to next candidate immediately
        if (status !== 403 && status !== 401) {
          break;
        }
      }
    }
  }

  throw lastError || new Error(`Failed to download TikTok video stream from ${media.provider}.`);
}

/**
 * Downloads a single TikTok photo slideshow image safely (max 10 MB).
 */
export async function downloadTikTokImageBuffer(imageUrl: string): Promise<Buffer | null> {
  for (const withReferer of [false, true]) {
    try {
      const { buffer, contentType } = await fetchMediaBuffer(imageUrl, 10 * 1024 * 1024, withReferer);
      if (!buffer || buffer.length < 1024) continue;
      if (contentType.toLowerCase().includes('text/html')) continue;
      return buffer;
    } catch {
      // try next header mode
    }
  }
  return null;
}

const tikTokMediaCache = new Map<string, { at: number; media: TikTokResolvedMedia }>();
const TIKTOK_CACHE_TTL_MS = 2 * 60 * 1000;

function getCachedTikTokMedia(url: string): TikTokResolvedMedia | null {
  const entry = tikTokMediaCache.get(url);
  if (!entry) return null;
  if (Date.now() - entry.at > TIKTOK_CACHE_TTL_MS) {
    tikTokMediaCache.delete(url);
    return null;
  }
  return entry.media;
}

function setCachedTikTokMedia(url: string, media: TikTokResolvedMedia): void {
  if (!url || !media) return;
  if (tikTokMediaCache.size >= 60) {
    const oldest = tikTokMediaCache.keys().next().value;
    if (oldest) tikTokMediaCache.delete(oldest);
  }
  tikTokMediaCache.set(url, { at: Date.now(), media });
}

export interface TikTokProviderEntry {
  name: string;
  fn: (u: string) => Promise<TikTokResolvedMedia | null>;
}

function hasPlayableMedia(m: TikTokResolvedMedia | null | undefined): m is TikTokResolvedMedia {
  return Boolean(m && (m.hdUrl || m.sdUrl || (m.images && m.images.length > 0)));
}

/**
 * Pure parallel TikTok provider racer:
 * Launches all providers concurrently and immediately downloads from whichever resolves FIRST.
 * If that winner's CDN download fails, falls back to the remaining already-settled providers
 * in the same batch with ZERO extra API wait! Slideshow images are downloaded in parallel.
 */
export async function raceTikTokProvidersAndDownload(
  providers: TikTokProviderEntry[],
  url: string,
  helpers?: {
    downloadVideo?: (media: TikTokResolvedMedia) => Promise<DownloadedTikTokVideo>;
    downloadImage?: (imgUrl: string) => Promise<Buffer | null>;
  }
): Promise<AutoTikTokDownloadResult> {
  const downloadVideo = helpers?.downloadVideo || downloadTikTokVideoWithFallback;
  const downloadImage = helpers?.downloadImage || downloadTikTokImageBuffer;
  const errors: string[] = [];

  const attemptDownload = async (media: TikTokResolvedMedia): Promise<AutoTikTokDownloadResult> => {
    if (media.images && media.images.length > 0 && !media.hdUrl && !media.sdUrl) {
      const fetched = await Promise.all(
        media.images.slice(0, MAX_SLIDESHOW_IMAGES).map((imgUrl) => downloadImage(imgUrl))
      );
      const downloadedImages = fetched.filter((b): b is Buffer => Boolean(b));
      if (downloadedImages.length > 0) {
        return { kind: 'slideshow', media, images: downloadedImages };
      }
      throw new Error('slideshow images failed');
    }
    const video = await downloadVideo(media);
    return { kind: 'video', media, video };
  };

  // Start every provider in parallel — slow/dead providers NEVER block fast ones!
  const tasks = providers.map((provider) =>
    Promise.resolve()
      .then(() => provider.fn(url))
      .then((media) => {
        if (!hasPlayableMedia(media)) {
          throw new Error(`${provider.name}: no media`);
        }
        return { name: provider.name, media };
      })
      .catch((err: any) => {
        const msg = `${provider.name}: ${String(err?.message || err).slice(0, 80)}`;
        errors.push(msg);
        throw new Error(msg);
      })
  );

  // Race every resolved provider end-to-end: as soon as ANY provider resolves AND its media downloads cleanly, return immediately!
  const endToEndTasks = tasks.map((taskPromise) =>
    taskPromise.then(async ({ name, media }) => {
      try {
        return await attemptDownload(media);
      } catch (err: any) {
        const msg = `${name}: ${String(err?.message || err).slice(0, 80)}`;
        errors.push(msg);
        throw new Error(msg);
      }
    })
  );

  try {
    return await Promise.any(endToEndTasks);
  } catch {
    throw new Error(errors.length > 0 ? errors.join(' | ') : 'no providers resolved');
  }
}

/**
 * Fast parallel metadata resolver (kept exported for compatibility).
 */
export async function resolveTikTokMedia(rawUrl: string): Promise<TikTokResolvedMedia> {
  const cached = getCachedTikTokMedia(rawUrl);
  if (cached) return cached;

  const fastProviders: TikTokProviderEntry[] = [
    { name: 'tikwm', fn: resolveViaTikWM },
    { name: 'siputzx', fn: resolveViaSiputzx },
    { name: 'davidcyril', fn: resolveViaDavidCyril },
    { name: 'ssstik', fn: resolveViaSSSTik },
  ];

  try {
    const winner = await Promise.any(
      fastProviders.map((p) =>
        p.fn(rawUrl).then((m) => {
          if (!hasPlayableMedia(m)) throw new Error(`${p.name}: empty`);
          return m;
        })
      )
    );
    setCachedTikTokMedia(rawUrl, winner);
    return winner;
  } catch {}

  const expandedUrl = await expandTikTokShortUrl(rawUrl);
  const backupProviders: TikTokProviderEntry[] =
    expandedUrl !== rawUrl
      ? [...fastProviders, { name: 'ruhend-scraper', fn: resolveViaRuhendScraper }]
      : [{ name: 'ruhend-scraper', fn: resolveViaRuhendScraper }];

  try {
    const backup = await Promise.any(
      backupProviders.map((p) =>
        p.fn(expandedUrl).then((m) => {
          if (!hasPlayableMedia(m)) throw new Error(`${p.name}: empty`);
          return m;
        })
      )
    );
    setCachedTikTokMedia(rawUrl, backup);
    return backup;
  } catch {}

  throw new Error('All TikTok HD download providers failed to resolve this link.');
}

/**
 * Unified VIP Fast Parallel Resolve + Verified Download pipeline:
 * 1. Immediately races top 4 fast providers (TikWM, Siputzx, DavidCyril, SSSTik) in parallel on rawUrl
 *    with ZERO blocking pre-wait on short-URL expansion — first valid MP4/slideshow wins in ~1–2s!
 * 2. Only if all 4 fast providers fail, expands short URLs and tries backup scrapers in parallel.
 */
export async function resolveAndDownloadTikTok(rawUrl: string): Promise<AutoTikTokDownloadResult> {
  // Fast cache hit for repeated links in groups
  const cached = getCachedTikTokMedia(rawUrl);
  if (cached) {
    try {
      if (cached.images && cached.images.length > 0 && !cached.hdUrl && !cached.sdUrl) {
        const fetched = await Promise.all(
          cached.images.slice(0, MAX_SLIDESHOW_IMAGES).map((u) => downloadTikTokImageBuffer(u))
        );
        const imgs = fetched.filter((b): b is Buffer => Boolean(b));
        if (imgs.length > 0) return { kind: 'slideshow', media: cached, images: imgs };
      } else {
        const video = await downloadTikTokVideoWithFallback(cached);
        return { kind: 'video', media: cached, video };
      }
    } catch {
      tikTokMediaCache.delete(rawUrl);
    }
  }

  const fastProviders: TikTokProviderEntry[] = [
    { name: 'tikwm', fn: resolveViaTikWM },
    { name: 'siputzx', fn: resolveViaSiputzx },
    { name: 'davidcyril', fn: resolveViaDavidCyril },
    { name: 'ssstik', fn: resolveViaSSSTik },
  ];

  const allErrors: string[] = [];

  try {
    const fastResult = await raceTikTokProvidersAndDownload(fastProviders, rawUrl);
    setCachedTikTokMedia(rawUrl, fastResult.media);
    return fastResult;
  } catch (err: any) {
    allErrors.push(String(err?.message || err));
  }

  // Backup stage: expand short URL (vt/vm) + try ruhend-scraper (and fast providers on canonical URL if changed)
  const expandedUrl = await expandTikTokShortUrl(rawUrl);
  const backupProviders: TikTokProviderEntry[] =
    expandedUrl !== rawUrl
      ? [...fastProviders, { name: 'ruhend-scraper', fn: resolveViaRuhendScraper }]
      : [{ name: 'ruhend-scraper', fn: resolveViaRuhendScraper }];

  try {
    const backupResult = await raceTikTokProvidersAndDownload(backupProviders, expandedUrl);
    setCachedTikTokMedia(rawUrl, backupResult.media);
    return backupResult;
  } catch (err: any) {
    allErrors.push(String(err?.message || err));
  }

  throw new Error(`All 5 TikTok HD providers failed (${allErrors.join(' | ')})`);
}

