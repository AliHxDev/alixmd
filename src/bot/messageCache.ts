import crypto from 'node:crypto';
import fs from 'fs';
import path from 'path';
import * as baileysModule from '@whiskeysockets/baileys';
import { botDb } from '../server/db.ts';

const MAX_MEMORY_CACHE = 220;
const memoryStore = new Map<string, any>();

const MAX_VO_BUFFER_ENTRIES = 5;
const MAX_VO_BUFFER_BYTES = 2 * 1024 * 1024; // 2 MB RAM cap under Render 350MB RAM Shield
export interface CachedViewOnceBufferEntry {
  msgId: string;
  remoteJid: string;
  buffer: Buffer;
  kind: 'image' | 'video' | 'audio' | 'document' | 'sticker';
  dlType: 'image' | 'video' | 'audio' | 'document' | 'sticker';
  mediaKeyName: string;
  mimetype: string;
  caption: string;
  ptt?: boolean;
  fileName?: string;
  timestamp: number;
}

const viewOnceBufferStore = new Map<string, CachedViewOnceBufferEntry>();
let viewOnceBufferTotalBytes = 0;
const inFlightPreDownloads = new Set<string>();
const MAX_CONCURRENT_PRE_DOWNLOADS = 2;
const MAX_EAGER_VO_PRE_DOWNLOAD_BYTES = 2.5 * 1024 * 1024;
const knownViewOnceIds = new Set<string>();
interface RecentViewOnceRecord {
  msgId: string;
  timestamp: number;
  remoteJid?: string;
  remoteJidAlt?: string;
  participant?: string;
  participantAlt?: string;
  fromMe?: boolean;
}
const recentViewOnceByChat = new Map<string, RecentViewOnceRecord[]>();

const BASE_DATA_DIR = process.env.DATA_DIR
  ? path.resolve(process.env.DATA_DIR)
  : path.resolve(process.cwd(), 'data');
const VO_DISK_CACHE_DIR = path.join(BASE_DATA_DIR, '.tmp_viewonce_cache');
const MAX_VO_DISK_FILES = 10;
try {
  if (!fs.existsSync(VO_DISK_CACHE_DIR)) {
    fs.mkdirSync(VO_DISK_CACHE_DIR, { recursive: true });
  }
} catch {}

function pruneViewOnceDiskCache(maxFiles: number = MAX_VO_DISK_FILES, maxAgeMs: number = 30 * 60 * 1000): void {
  try {
    if (!fs.existsSync(VO_DISK_CACHE_DIR)) return;
    const now = Date.now();
    const files: Array<{ fullPath: string; mtimeMs: number }> = [];
    for (const name of fs.readdirSync(VO_DISK_CACHE_DIR)) {
      const fullPath = path.join(VO_DISK_CACHE_DIR, name);
      try {
        const st = fs.statSync(fullPath);
        if (!st.isFile()) continue;
        if (now - st.mtimeMs > maxAgeMs) {
          fs.unlinkSync(fullPath);
        } else {
          files.push({ fullPath, mtimeMs: st.mtimeMs });
        }
      } catch {}
    }
    if (files.length > maxFiles) {
      files.sort((a, b) => a.mtimeMs - b.mtimeMs);
      const toRemove = files.slice(0, files.length - maxFiles);
      for (const f of toRemove) {
        try {
          fs.unlinkSync(f.fullPath);
        } catch {}
      }
    }
  } catch {}
}

const MEDIA_KEYS = [
  'imageMessage',
  'videoMessage',
  'ptvMessage',
  'audioMessage',
  'documentMessage',
  'stickerMessage',
] as const;

const MEDIA_SPEC_MAP: Record<
  string,
  { dlType: 'image' | 'video' | 'audio' | 'document' | 'sticker'; kind: 'image' | 'video' | 'audio' | 'document' | 'sticker'; defaultMime: string }
> = {
  imageMessage: { dlType: 'image', kind: 'image', defaultMime: 'image/jpeg' },
  videoMessage: { dlType: 'video', kind: 'video', defaultMime: 'video/mp4' },
  ptvMessage: { dlType: 'video', kind: 'video', defaultMime: 'video/mp4' },
  audioMessage: { dlType: 'audio', kind: 'audio', defaultMime: 'audio/ogg; codecs=opus' },
  documentMessage: { dlType: 'document', kind: 'document', defaultMime: 'application/octet-stream' },
  stickerMessage: { dlType: 'sticker', kind: 'sticker', defaultMime: 'image/webp' },
};

const CONTAINER_KEYS = [
  'ephemeralMessage',
  'deviceSentMessage',
  'futureProofMessage',
  'documentWithCaptionMessage',
  'editedMessage',
  'associatedChildMessage',
  'botInvokeMessage',
  'groupStatusMessage',
  'groupStatusMessageV2',
  'groupStatusMentionMessage',
  'viewOnceMessageV2Extension',
  'viewOnceMessageV2',
  'viewOnceMessage',
  'viewOnce',
] as const;

function unwrapDeep(msgObj: any): { inner: any; isViewOnce: boolean; viewOnceWrapperKey: string | null } {
  let curr = msgObj;
  let isViewOnce = false;
  let viewOnceWrapperKey: string | null = null;

  for (let i = 0; i < 8 && curr && typeof curr === 'object'; i++) {
    if (curr.viewOnce === true) {
      isViewOnce = true;
    }
    let matched = false;
    for (const k of CONTAINER_KEYS) {
      if (curr[k] && typeof curr[k] === 'object') {
        if (k.toLowerCase().includes('viewonce')) {
          isViewOnce = true;
          if (!viewOnceWrapperKey) viewOnceWrapperKey = k;
        }
        if (curr[k].message && typeof curr[k].message === 'object') {
          curr = curr[k].message;
          matched = true;
          break;
        }
      }
    }
    if (!matched) break;
  }

  return { inner: curr, isViewOnce, viewOnceWrapperKey };
}

function findMediaEntry(msgObj: any): { key: string; node: any; isViewOnce: boolean } | null {
  if (!msgObj || typeof msgObj !== 'object') return null;
  const { inner, isViewOnce } = unwrapDeep(msgObj);
  if (!inner || typeof inner !== 'object') return null;

  for (const mk of MEDIA_KEYS) {
    if (inner[mk] && typeof inner[mk] === 'object') {
      return {
        key: mk,
        node: inner[mk],
        isViewOnce: isViewOnce || Boolean(inner[mk].viewOnce),
      };
    }
  }
  return null;
}

function toBufferMaybe(val: any): Buffer | undefined {
  if (!val) return undefined;
  if (Buffer.isBuffer(val)) return val;
  if (val instanceof Uint8Array) return Buffer.from(val);
  if (typeof val === 'string') {
    return Buffer.from(val.replace(/^data:[^;]+;base64,/, ''), 'base64');
  }
  if (typeof val === 'object') {
    if (val.type === 'Buffer' && Array.isArray(val.data)) {
      return Buffer.from(val.data);
    }
    const keys = Object.keys(val);
    if (keys.length > 0 && keys.every((k) => /^\d+$/.test(k))) {
      const arr: number[] = [];
      for (let i = 0; i < keys.length; i++) arr.push(val[i]);
      return Buffer.from(arr);
    }
  }
  return undefined;
}

function encodeMessageToBase64(message: any): string | null {
  try {
    const protoMsg = (baileysModule as any).proto?.Message;
    if (!protoMsg) return null;
    const obj = protoMsg.fromObject(message);
    const bytes = protoMsg.encode(obj).finish();
    return Buffer.from(bytes).toString('base64');
  } catch {
    return null;
  }
}

function decodeMessageFromBase64(b64: string): any | null {
  try {
    const protoMsg = (baileysModule as any).proto?.Message;
    if (!protoMsg || !b64) return null;
    const buf = Buffer.from(b64, 'base64');
    return protoMsg.decode(buf);
  } catch {
    return null;
  }
}

function setMemoryEntry(cacheKey: string, val: any): void {
  if (!cacheKey) return;
  if (memoryStore.has(cacheKey)) {
    memoryStore.delete(cacheKey);
  }
  memoryStore.set(cacheKey, val);
  while (memoryStore.size > MAX_MEMORY_CACHE) {
    const oldest = memoryStore.keys().next().value;
    if (!oldest) break;
    memoryStore.delete(oldest);
  }
}

function normalizeCacheJid(jid?: string | null): string {
  const clean = String(jid || '').trim();
  return clean ? clean.replace(/:\d+@/, '@') : '';
}

function recordChatViewOnce(
  msgId: string,
  remoteJid?: string | null,
  meta?: {
    remoteJidAlt?: string | null;
    participant?: string | null;
    participantAlt?: string | null;
    fromMe?: boolean;
  }
): void {
  const cleanId = String(msgId || '').trim();
  if (!cleanId) return;
  knownViewOnceIds.add(cleanId);
  if (knownViewOnceIds.size > 2000) {
    const oldest = knownViewOnceIds.values().next().value;
    if (oldest) knownViewOnceIds.delete(oldest);
  }

  const cleanJid = normalizeCacheJid(remoteJid);
  const cleanAlt = normalizeCacheJid(meta?.remoteJidAlt);
  const cleanPart = normalizeCacheJid(meta?.participant);
  const cleanPartAlt = normalizeCacheJid(meta?.participantAlt);

  const keys = ['__global__'];
  if (cleanAlt && cleanAlt !== cleanJid) keys.unshift(cleanAlt);
  if (cleanJid) keys.unshift(cleanJid);

  const now = Date.now();
  for (const k of keys) {
    const existingList = recentViewOnceByChat.get(k) || [];
    const prev = existingList.find((item) => item.msgId === cleanId);
    const merged: RecentViewOnceRecord = {
      msgId: cleanId,
      timestamp: prev?.timestamp || now,
      remoteJid: cleanJid || prev?.remoteJid,
      remoteJidAlt: cleanAlt || prev?.remoteJidAlt,
      participant: cleanPart || prev?.participant,
      participantAlt: cleanPartAlt || prev?.participantAlt,
      fromMe: typeof meta?.fromMe === 'boolean' ? meta.fromMe : prev?.fromMe,
    };
    const list = existingList.filter((item) => item.msgId !== cleanId);
    list.unshift(merged);
    if (list.length > 10) list.length = 10;
    recentViewOnceByChat.set(k, list);
  }
  while (recentViewOnceByChat.size > 120) {
    const oldestChat = recentViewOnceByChat.keys().next().value;
    if (!oldestChat || oldestChat === '__global__') break;
    recentViewOnceByChat.delete(oldestChat);
  }
}

export function markKnownViewOnceMessage(
  msgId?: string | null,
  remoteJid?: string | null,
  meta?: {
    remoteJidAlt?: string | null;
    participant?: string | null;
    participantAlt?: string | null;
    fromMe?: boolean;
  }
): void {
  const cleanId = String(msgId || '').trim();
  if (!cleanId) return;
  recordChatViewOnce(cleanId, remoteJid, meta);
}

export function isKnownViewOnceId(msgId?: string | null): boolean {
  const cleanId = String(msgId || '').trim();
  return Boolean(cleanId && knownViewOnceIds.has(cleanId));
}

function safeDiskFileName(msgId: string): string {
  return String(msgId || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '_');
}

export function cacheViewOnceBuffer(entry: CachedViewOnceBufferEntry): void {
  if (!entry?.msgId || !Buffer.isBuffer(entry.buffer) || entry.buffer.length === 0) return;
  const cleanId = String(entry.msgId).trim();
  if (!cleanId) return;

  recordChatViewOnce(cleanId, entry.remoteJid);

  const existing = viewOnceBufferStore.get(cleanId);
  if (existing) {
    viewOnceBufferTotalBytes -= existing.buffer.length;
    viewOnceBufferStore.delete(cleanId);
  }

  viewOnceBufferStore.set(cleanId, entry);
  viewOnceBufferTotalBytes += entry.buffer.length;

  while (
    viewOnceBufferStore.size > MAX_VO_BUFFER_ENTRIES ||
    (viewOnceBufferTotalBytes > MAX_VO_BUFFER_BYTES && viewOnceBufferStore.size > 1)
  ) {
    const oldestKey = viewOnceBufferStore.keys().next().value;
    if (!oldestKey) break;
    const oldEntry = viewOnceBufferStore.get(oldestKey);
    if (oldEntry) viewOnceBufferTotalBytes -= oldEntry.buffer.length;
    viewOnceBufferStore.delete(oldestKey);
  }

  // Persist to overlay disk cache (not /tmp tmpfs RAM) if <= 4MB so it survives restarts without eating RAM
  if (entry.buffer.length <= 4 * 1024 * 1024) {
    try {
      const fpath = path.join(VO_DISK_CACHE_DIR, `${safeDiskFileName(cleanId)}.json`);
      const payload = {
        msgId: cleanId,
        remoteJid: entry.remoteJid || '',
        kind: entry.kind,
        dlType: entry.dlType,
        mediaKeyName: entry.mediaKeyName,
        mimetype: entry.mimetype,
        caption: entry.caption || '',
        ptt: entry.ptt,
        fileName: entry.fileName,
        timestamp: entry.timestamp || Date.now(),
        b64: entry.buffer.toString('base64'),
      };
      fs.writeFileSync(fpath, JSON.stringify(payload), 'utf-8');
      pruneViewOnceDiskCache(MAX_VO_DISK_FILES);
    } catch {}
  }
}

export function getCachedViewOnceBuffer(
  msgId?: string | null,
  _remoteJid?: string | null
): CachedViewOnceBufferEntry | null {
  const cleanId = String(msgId || '').trim();
  if (!cleanId) return null;

  const mem = viewOnceBufferStore.get(cleanId);
  if (mem && Buffer.isBuffer(mem.buffer) && mem.buffer.length > 0) {
    return mem;
  }

  try {
    const fpath = path.join(VO_DISK_CACHE_DIR, `${safeDiskFileName(cleanId)}.json`);
    if (fs.existsSync(fpath)) {
      const raw = JSON.parse(fs.readFileSync(fpath, 'utf-8'));
      if (raw?.b64) {
        const buf = Buffer.from(raw.b64, 'base64');
        if (buf.length > 0) {
          const restored: CachedViewOnceBufferEntry = {
            msgId: cleanId,
            remoteJid: raw.remoteJid || _remoteJid || '',
            buffer: buf,
            kind: raw.kind || 'image',
            dlType: raw.dlType || 'image',
            mediaKeyName: raw.mediaKeyName || 'imageMessage',
            mimetype: raw.mimetype || 'image/jpeg',
            caption: raw.caption || '',
            ptt: raw.ptt,
            fileName: raw.fileName,
            timestamp: raw.timestamp || Date.now(),
          };
          viewOnceBufferStore.set(cleanId, restored);
          viewOnceBufferTotalBytes += buf.length;
          return restored;
        }
      }
    }
  } catch {}

  return null;
}

export function getLatestViewOnceForChat(
  remoteJid?: string | null,
  maxAgeMs = 30 * 60 * 1000
): {
  msgId: string;
  message?: any;
  bufferEntry?: CachedViewOnceBufferEntry | null;
  isPlaceholder?: boolean;
  remoteJid?: string;
  remoteJidAlt?: string;
  participant?: string;
  participantAlt?: string;
  fromMe?: boolean;
} | null {
  const cleanJid = normalizeCacheJid(remoteJid);
  const now = Date.now();
  const chatList = cleanJid ? recentViewOnceByChat.get(cleanJid) || [] : [];
  const globalList = recentViewOnceByChat.get('__global__') || [];

  for (const item of chatList) {
    if (now - item.timestamp > maxAgeMs) continue;
    const bufEntry = getCachedViewOnceBuffer(item.msgId, cleanJid);
    const cachedMsg = getCachedMessage(item.msgId, cleanJid) || (item.remoteJidAlt ? getCachedMessage(item.msgId, item.remoteJidAlt) : null);
    if (bufEntry || cachedMsg?.message) {
      return {
        msgId: item.msgId,
        message: cachedMsg?.message,
        bufferEntry: bufEntry,
        remoteJid: item.remoteJid,
        remoteJidAlt: item.remoteJidAlt,
        participant: item.participant || cachedMsg?.key?.participant,
        participantAlt: item.participantAlt || cachedMsg?.key?.participantAlt,
        fromMe: typeof item.fromMe === 'boolean' ? item.fromMe : cachedMsg?.key?.fromMe,
      };
    }
  }

  for (const item of globalList) {
    if (now - item.timestamp > maxAgeMs) continue;
    const bufEntry = getCachedViewOnceBuffer(item.msgId, cleanJid);
    const cachedMsg = getCachedMessage(item.msgId, cleanJid);
    if (bufEntry || cachedMsg?.message) {
      return {
        msgId: item.msgId,
        message: cachedMsg?.message,
        bufferEntry: bufEntry,
        remoteJid: item.remoteJid,
        remoteJidAlt: item.remoteJidAlt,
        participant: item.participant || cachedMsg?.key?.participant,
        participantAlt: item.participantAlt || cachedMsg?.key?.participantAlt,
        fromMe: typeof item.fromMe === 'boolean' ? item.fromMe : cachedMsg?.key?.fromMe,
      };
    }
  }

  // If the exact chat recently received a known view-once placeholder stub whose PDO/history
  // payload hasn't finished arriving yet, return its placeholder metadata so unquoted .vv can trigger PDO recovery.
  for (const item of chatList) {
    if (now - item.timestamp > maxAgeMs) continue;
    return {
      msgId: item.msgId,
      message: { viewOnceMessageV2: { message: {} } },
      bufferEntry: null,
      isPlaceholder: true,
      remoteJid: item.remoteJid,
      remoteJidAlt: item.remoteJidAlt,
      participant: item.participant,
      participantAlt: item.participantAlt,
      fromMe: item.fromMe,
    };
  }
  return null;
}

function triggerEagerViewOncePreDownload(
  msgId: string,
  remoteJid: string,
  mediaEntry: { key: string; node: any; isViewOnce: boolean }
): void {
  if (!msgId || !mediaEntry?.node) return;
  if (
    viewOnceBufferStore.has(msgId) ||
    inFlightPreDownloads.has(msgId) ||
    inFlightPreDownloads.size >= MAX_CONCURRENT_PRE_DOWNLOADS
  ) {
    return;
  }

  const fileLen = Number(mediaEntry.node?.fileLength || mediaEntry.node?.file_length || 0);
  // Skip huge view-once videos for eager RAM pre-download; .vv still downloads them on demand
  if (fileLen > MAX_EAGER_VO_PRE_DOWNLOAD_BYTES) return;

  const spec = MEDIA_SPEC_MAP[mediaEntry.key];
  if (!spec) return;

  const directPath = mediaEntry.node.directPath || mediaEntry.node.direct_path;
  const url = mediaEntry.node.url || mediaEntry.node.staticUrl;
  const mediaKey = toBufferMaybe(mediaEntry.node.mediaKey || mediaEntry.node.media_key);
  if ((!directPath && !url) || !mediaKey) return;

  const downloadFn =
    (baileysModule as any).downloadContentFromMessage ||
    (baileysModule as any).default?.downloadContentFromMessage;
  if (typeof downloadFn !== 'function') return;

  inFlightPreDownloads.add(msgId);
  void (async () => {
    try {
      const normalizedNode = {
        ...mediaEntry.node,
        ...(directPath ? { directPath } : {}),
        ...(url ? { url } : {}),
        mediaKey,
      };
      const stream = await downloadFn(normalizedNode, spec.dlType);
      const chunks: Buffer[] = [];
      for await (const chunk of stream) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
      const buffer = Buffer.concat(chunks);
      if (buffer.length > 0) {
        cacheViewOnceBuffer({
          msgId,
          remoteJid,
          buffer,
          kind: spec.kind,
          dlType: spec.dlType,
          mediaKeyName: mediaEntry.key,
          mimetype: mediaEntry.node.mimetype || spec.defaultMime,
          caption: mediaEntry.node.caption || '',
          ptt: mediaEntry.node.ptt !== undefined ? Boolean(mediaEntry.node.ptt) : undefined,
          fileName: mediaEntry.node.fileName || undefined,
          timestamp: Date.now(),
        });
      }
    } catch {
      // Non-fatal: will retry on demand when user runs .vv
    } finally {
      inFlightPreDownloads.delete(msgId);
    }
  })();
}

export function inspectMessageMediaMeta(message: any): {
  isViewOnce: boolean;
  mediaKeyName: string | null;
  hasUrl: boolean;
  hasDirectPath: boolean;
  hasMediaKey: boolean;
} {
  const entry = findMediaEntry(message);
  if (!entry) {
    const { isViewOnce } = unwrapDeep(message);
    return { isViewOnce, mediaKeyName: null, hasUrl: false, hasDirectPath: false, hasMediaKey: false };
  }
  return {
    isViewOnce: entry.isViewOnce,
    mediaKeyName: entry.key,
    hasUrl: Boolean(entry.node?.url || entry.node?.staticUrl),
    hasDirectPath: Boolean(entry.node?.directPath || entry.node?.direct_path),
    hasMediaKey: Boolean(entry.node?.mediaKey || entry.node?.media_key),
  };
}

export interface EditedMessageDetails {
  isEdit: boolean;
  originalMsgId: string;
  newText: string;
  editedMessageProto: any;
  editorJid?: string;
  needsPlaceholderResend?: boolean;
}

const editedMessageHistoryStore = new Map<string, string>();
const initialMessageTextStore = new Map<string, string>();
const messageSecretStore = new Map<string, Buffer>();
const knownSessionJids = new Set<string>();
const MAX_EDIT_HISTORY = 200;

export function registerKnownSessionJids(jids: Array<string | null | undefined>): void {
  const jidNormalizedUser =
    (baileysModule as any).jidNormalizedUser || (baileysModule as any).default?.jidNormalizedUser;
  for (const raw of jids) {
    const clean = String(raw || '').trim();
    if (!clean) continue;
    knownSessionJids.add(clean);
    if (typeof jidNormalizedUser === 'function') {
      try {
        const norm = jidNormalizedUser(clean);
        if (norm) knownSessionJids.add(norm);
      } catch {}
    }
    const bare = clean.split(':')[0].split('@')[0].trim();
    const domain = clean.includes('@') ? clean.split('@')[1] : '';
    if (bare && domain) {
      knownSessionJids.add(`${bare}@${domain}`);
    }
  }
  while (knownSessionJids.size > 200) {
    const oldest = knownSessionJids.values().next().value;
    if (!oldest) break;
    knownSessionJids.delete(oldest);
  }
}

const knownContactNames = new Map<string, string>();
const MAX_KNOWN_CONTACT_NAMES = 600;

function sanitizeDisplayName(rawName?: string | null): string {
  const clean = String(rawName || '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean || clean.length < 2) return '';
  const lower = clean.toLowerCase();
  if (
    lower === 'user' ||
    lower === 'owner' ||
    lower === 'unknown' ||
    lower === 'member' ||
    lower === 'whatsapp' ||
    lower === 'status@broadcast'
  ) {
    return '';
  }
  // Ignore bare phone numbers or JIDs masquerading as names
  if (/^@?\+?\d[\d\s-]{5,}$/.test(clean) || /@(s\.whatsapp\.net|lid|g\.us|c\.us)$/i.test(clean)) {
    return '';
  }
  return clean.slice(0, 64);
}

export function recordKnownContactName(
  jids: Array<string | null | undefined>,
  rawName?: string | null
): void {
  const cleanName = sanitizeDisplayName(rawName);
  if (!cleanName || !Array.isArray(jids) || jids.length === 0) return;

  for (const raw of jids) {
    const jid = String(raw || '').trim();
    if (!jid || jid.endsWith('@g.us') || jid.endsWith('@newsletter') || jid === 'status@broadcast') {
      continue;
    }
    const norm = normalizeCacheJid(jid);
    const bare = jid.split(':')[0].split('@')[0].replace(/[^\w.-]/g, '').trim();
    const keys = new Set<string>();
    if (norm) keys.add(norm);
    if (jid !== norm) keys.add(jid);
    if (bare && bare.length >= 6) keys.add(bare);

    for (const k of keys) {
      if (knownContactNames.has(k)) knownContactNames.delete(k);
      knownContactNames.set(k, cleanName);
    }
  }

  while (knownContactNames.size > MAX_KNOWN_CONTACT_NAMES) {
    const oldest = knownContactNames.keys().next().value;
    if (!oldest) break;
    knownContactNames.delete(oldest);
  }
}

export function getKnownContactName(jids: Array<string | null | undefined>): string {
  if (!Array.isArray(jids) || jids.length === 0) return '';
  for (const raw of jids) {
    const jid = String(raw || '').trim();
    if (!jid) continue;
    const norm = normalizeCacheJid(jid);
    const bare = jid.split(':')[0].split('@')[0].replace(/[^\w.-]/g, '').trim();
    const found =
      knownContactNames.get(jid) ||
      (norm ? knownContactNames.get(norm) : '') ||
      (bare ? knownContactNames.get(bare) : '');
    if (found) return found;
  }
  return '';
}

function extractPlainTextFromProto(m: any): string {
  if (!m || typeof m !== 'object') return '';
  let curr = m;
  for (let depth = 0; depth < 8 && curr && typeof curr === 'object'; depth++) {
    const { inner } = unwrapDeep(curr);
    const target = inner && typeof inner === 'object' ? inner : curr;
    if (
      target.protocolMessage?.editedMessage &&
      typeof target.protocolMessage.editedMessage === 'object'
    ) {
      curr = target.protocolMessage.editedMessage;
      continue;
    }
    if (
      target.editedMessage?.message &&
      typeof target.editedMessage.message === 'object'
    ) {
      curr = target.editedMessage.message;
      continue;
    }
    const txt = String(
      target.conversation ||
        target.extendedTextMessage?.text ||
        target.imageMessage?.caption ||
        target.videoMessage?.caption ||
        target.documentMessage?.caption ||
        ''
    ).trim();
    if (txt) return txt;
    break;
  }
  return '';
}

const EDIT_UNWRAP_CONTAINERS = [
  'ephemeralMessage',
  'deviceSentMessage',
  'futureProofMessage',
  'botInvokeMessage',
  'documentWithCaptionMessage',
  'associatedChildMessage',
  'groupMentionedMessage',
  'viewOnceMessageV2Extension',
  'viewOnceMessageV2',
  'viewOnceMessage',
] as const;

function extractMessageSecretDeep(msgOrProto: any): Buffer | null {
  if (!msgOrProto || typeof msgOrProto !== 'object') return null;
  const directCandidates = [
    msgOrProto.messageSecret,
    msgOrProto.messageContextInfo?.messageSecret,
    msgOrProto.message?.messageSecret,
    msgOrProto.message?.messageContextInfo?.messageSecret,
  ];
  for (const c of directCandidates) {
    const buf = toBufferMaybe(c);
    if (buf && buf.length === 32) return buf;
  }
  let curr =
    msgOrProto.message && typeof msgOrProto.message === 'object' ? msgOrProto.message : msgOrProto;
  for (let depth = 0; depth < 8 && curr && typeof curr === 'object'; depth++) {
    const buf = toBufferMaybe(curr.messageContextInfo?.messageSecret || curr.messageSecret);
    if (buf && buf.length === 32) return buf;
    let next: any = null;
    for (const k of EDIT_UNWRAP_CONTAINERS) {
      if (curr[k]?.message && typeof curr[k].message === 'object') {
        next = curr[k].message;
        break;
      }
    }
    if (!next && curr.editedMessage?.message && typeof curr.editedMessage.message === 'object') {
      next = curr.editedMessage.message;
    }
    if (!next) break;
    curr = next;
  }
  return null;
}

function tryDecryptSecretEncryptedEdit(
  msg: any,
  secNode: any
): { originalMsgId: string; decodedProto: any } | null {
  try {
    const targetKey = secNode?.targetMessageKey;
    const parentMsgId = String(targetKey?.id || msg?.key?.id || '').trim();
    if (!parentMsgId) return null;

    const remoteJid = String(msg?.key?.remoteJid || targetKey?.remoteJid || '').trim();
    const cachedOrig = getCachedMessage(parentMsgId, remoteJid);
    const messageSecret =
      messageSecretStore.get(parentMsgId) ||
      extractMessageSecretDeep(cachedOrig) ||
      extractMessageSecretDeep(msg);

    const encPayload = toBufferMaybe(secNode?.encPayload);
    const encIv = toBufferMaybe(secNode?.encIv);
    if (
      !messageSecret ||
      messageSecret.length !== 32 ||
      !encPayload ||
      encPayload.length <= 16 ||
      !encIv ||
      encIv.length !== 12
    ) {
      return null;
    }

    const protoMsg =
      (baileysModule as any).proto?.Message || (baileysModule as any).default?.proto?.Message;
    if (!protoMsg || typeof protoMsg.decode !== 'function') {
      return null;
    }

    const jidNormalizedUser =
      (baileysModule as any).jidNormalizedUser || (baileysModule as any).default?.jidNormalizedUser;

    const rawCandidates = [
      msg?.key?.participant,
      msg?.key?.participantAlt,
      (msg as any)?.participant,
      targetKey?.participant,
      (targetKey as any)?.participantAlt,
      msg?.key?.remoteJid,
      msg?.key?.remoteJidAlt,
      targetKey?.remoteJid,
      (targetKey as any)?.remoteJidAlt,
      cachedOrig?.key?.participant,
      cachedOrig?.key?.participantAlt,
      cachedOrig?.key?.remoteJid,
      cachedOrig?.key?.remoteJidAlt,
      ...Array.from(knownSessionJids),
    ];

    const jidPool: string[] = [];
    const addJidCandidate = (val: any) => {
      const s = String(val || '').trim();
      if (!s) return;
      if (typeof jidNormalizedUser === 'function') {
        try {
          const norm = jidNormalizedUser(s);
          if (norm && !jidPool.includes(norm)) jidPool.push(norm);
        } catch {}
      }
      const bare = s.split(':')[0].split('@')[0].trim();
      const domain = s.includes('@') ? s.split('@')[1] : '';
      if (bare && domain) {
        const cleanBare = `${bare}@${domain}`;
        if (!jidPool.includes(cleanBare)) jidPool.push(cleanBare);
      }
      if (!jidPool.includes(s)) jidPool.push(s);
    };

    for (const c of rawCandidates) {
      addJidCandidate(c);
    }

    const key0 = crypto.createHmac('sha256', Buffer.alloc(32)).update(messageSecret).digest();
    const ciphertext = encPayload.subarray(0, encPayload.length - 16);
    const authTag = encPayload.subarray(encPayload.length - 16);
    const useCaseBuf = Buffer.from('Message Edit', 'utf8');
    const parentIdBuf = Buffer.from(parentMsgId, 'utf8');
    const oneByte = Buffer.from([1]);

    const trySignAndAad = (sign: Buffer, aadList: Buffer[]): any | null => {
      const decKey = crypto.createHmac('sha256', key0).update(sign).digest();
      for (const aad of aadList) {
        try {
          const decipher = crypto.createDecipheriv('aes-256-gcm', decKey, encIv);
          if (aad.length > 0) {
            decipher.setAAD(aad);
          }
          decipher.setAuthTag(authTag);
          const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
          const decoded = protoMsg.decode(decrypted);
          if (decoded && typeof decoded === 'object') {
            return decoded;
          }
        } catch {}
      }
      return null;
    };

    // Build pairs to test: first (j, j) where originalSender === modificationSender, then cross-pairs (j1, j2)
    const pairs: Array<[string, string]> = [];
    for (const j of jidPool) {
      pairs.push([j, j]);
    }
    for (const j1 of jidPool) {
      for (const j2 of jidPool) {
        if (j1 !== j2) pairs.push([j1, j2]);
      }
    }

    // 1. Standard WhatsApp HKDF-Expand info layout: [parentMsgId, creatorJid, senderJid, 'Message Edit', 0x01]
    for (const [creatorJid, senderJid] of pairs) {
      const sign = Buffer.concat([
        parentIdBuf,
        Buffer.from(creatorJid, 'utf8'),
        Buffer.from(senderJid, 'utf8'),
        useCaseBuf,
        oneByte,
      ]);
      const decoded = trySignAndAad(sign, [
        Buffer.alloc(0),
        Buffer.from(`${parentMsgId}\u0000${senderJid}`, 'utf8'),
        sign,
      ]);
      if (decoded) {
        return { originalMsgId: parentMsgId, decodedProto: decoded };
      }
    }

    // 2. Single-JID & JID-less HKDF-Expand fallback layouts
    for (const senderJid of jidPool) {
      const senderBuf = Buffer.from(senderJid, 'utf8');
      const altSigns = [
        Buffer.concat([parentIdBuf, senderBuf, useCaseBuf, oneByte]),
        Buffer.concat([parentIdBuf, useCaseBuf, senderBuf, oneByte]),
      ];
      for (const sign of altSigns) {
        const decoded = trySignAndAad(sign, [
          Buffer.alloc(0),
          Buffer.from(`${parentMsgId}\u0000${senderJid}`, 'utf8'),
          sign,
        ]);
        if (decoded) {
          return { originalMsgId: parentMsgId, decodedProto: decoded };
        }
      }
    }

    for (const sign of [
      Buffer.concat([parentIdBuf, useCaseBuf, oneByte]),
      Buffer.concat([useCaseBuf, oneByte]),
    ]) {
      const decoded = trySignAndAad(sign, [Buffer.alloc(0), sign]);
      if (decoded) {
        return { originalMsgId: parentMsgId, decodedProto: decoded };
      }
    }
  } catch {}
  return null;
}

export function extractEditedMessageDetails(msg: any): EditedMessageDetails | null {
  if (!msg || !msg.message || typeof msg.message !== 'object') return null;

  let curr = msg.message;
  let protoMsg: any = null;
  let innerEdited: any = null;
  let fallbackKeyId = '';
  let sawEditedWrapper: any = null;
  let unresolvableSecretEditParentId = '';
  let unresolvableSecretEditParticipant = '';

  for (let depth = 0; depth < 10 && curr && typeof curr === 'object'; depth++) {
    // 1. Direct protocolMessage (type 14 / MESSAGE_EDIT / has editedMessage)
    if (
      curr.protocolMessage &&
      typeof curr.protocolMessage === 'object' &&
      (curr.protocolMessage.type === 14 ||
        curr.protocolMessage.type === 'MESSAGE_EDIT' ||
        curr.protocolMessage.editedMessage)
    ) {
      protoMsg = curr.protocolMessage;
      innerEdited = protoMsg.editedMessage;
      fallbackKeyId = String(protoMsg.key?.id || sawEditedWrapper?.key?.id || '').trim();
      break;
    }

    // 2. secretEncryptedMessage edit (secretEncType === 2 or MESSAGE_EDIT)
    if (
      curr.secretEncryptedMessage &&
      typeof curr.secretEncryptedMessage === 'object' &&
      (curr.secretEncryptedMessage.secretEncType === 2 ||
        curr.secretEncryptedMessage.secretEncType === 'MESSAGE_EDIT' ||
        curr.secretEncryptedMessage.targetMessageKey?.id)
    ) {
      const dec = tryDecryptSecretEncryptedEdit(msg, curr.secretEncryptedMessage);
      if (dec?.decodedProto) {
        innerEdited = dec.decodedProto;
        fallbackKeyId = dec.originalMsgId;
        break;
      }
      if (
        curr.secretEncryptedMessage.secretEncType === 2 ||
        curr.secretEncryptedMessage.secretEncType === 'MESSAGE_EDIT'
      ) {
        unresolvableSecretEditParentId = String(
          curr.secretEncryptedMessage.targetMessageKey?.id || fallbackKeyId || msg?.key?.id || ''
        ).trim();
        unresolvableSecretEditParticipant = String(
          curr.secretEncryptedMessage.targetMessageKey?.participant || ''
        ).trim();
      }
    }

    // 3. editedMessage container: unwrap and keep searching inside in case protocolMessage or ephemeralMessage is nested inside
    if (curr.editedMessage && typeof curr.editedMessage === 'object') {
      sawEditedWrapper = curr.editedMessage;
      if (curr.editedMessage.key?.id && !fallbackKeyId) {
        fallbackKeyId = String(curr.editedMessage.key.id).trim();
      }
      if (curr.editedMessage.message && typeof curr.editedMessage.message === 'object') {
        curr = curr.editedMessage.message;
        continue;
      }
    }

    // 4. Standard outer containers (ephemeralMessage, deviceSentMessage, futureProofMessage, etc.)
    let unwrapped = false;
    for (const k of EDIT_UNWRAP_CONTAINERS) {
      if (curr[k]?.message && typeof curr[k].message === 'object') {
        curr = curr[k].message;
        unwrapped = true;
        break;
      }
    }
    if (unwrapped) continue;

    break;
  }

  // If we unwrapped an editedMessage container that held a direct message proto (like in Baileys messages.update)
  if (!innerEdited && sawEditedWrapper && curr && typeof curr === 'object') {
    innerEdited = curr;
  }

  const editorJid = String(
    msg?.key?.participantAlt ||
      msg?.key?.participant ||
      protoMsg?.key?.participant ||
      unresolvableSecretEditParticipant ||
      (!String(msg?.key?.remoteJid || '').endsWith('@g.us')
        ? msg?.key?.remoteJidAlt || msg?.key?.remoteJid
        : '') ||
      ''
  ).trim();

  if (!innerEdited || typeof innerEdited !== 'object') {
    if (unresolvableSecretEditParentId) {
      return {
        isEdit: true,
        originalMsgId: unresolvableSecretEditParentId,
        newText: '',
        editedMessageProto: null,
        editorJid: editorJid || undefined,
        needsPlaceholderResend: true,
      };
    }
    return null;
  }

  const originalMsgId = String(protoMsg?.key?.id || fallbackKeyId || msg?.key?.id || '').trim();
  if (!originalMsgId) return null;

  const newText = extractPlainTextFromProto(innerEdited);
  if (!newText) {
    if (unresolvableSecretEditParentId) {
      return {
        isEdit: true,
        originalMsgId: unresolvableSecretEditParentId,
        newText: '',
        editedMessageProto: null,
        editorJid: editorJid || undefined,
        needsPlaceholderResend: true,
      };
    }
    return null;
  }

  return {
    isEdit: true,
    originalMsgId,
    newText,
    editedMessageProto: innerEdited,
    editorJid: editorJid || undefined,
  };
}

export function getPreviousTextForEditedMessage(
  originalMsgId: string,
  remoteJid?: string | null,
  newText?: string | null
): string | null {
  const cleanId = String(originalMsgId || '').trim();
  if (!cleanId) return null;
  const cleanNew = String(newText || '').trim();
  if (cleanNew) {
    const exactHistory = editedMessageHistoryStore.get(`${cleanId}::${cleanNew}`);
    if (exactHistory && exactHistory !== cleanNew) return exactHistory;
  }
  const latestHistory = editedMessageHistoryStore.get(cleanId);
  if (latestHistory && (!cleanNew || latestHistory !== cleanNew)) {
    return latestHistory;
  }
  const cached = getCachedMessage(cleanId, remoteJid);
  if (cached?.message) {
    const cachedText = extractPlainTextFromProto(cached.message);
    if (cachedText && (!cleanNew || cachedText !== cleanNew)) {
      return cachedText;
    }
  }
  const initialText = initialMessageTextStore.get(cleanId);
  if (initialText && (!cleanNew || initialText !== cleanNew)) {
    return initialText;
  }
  return null;
}

export interface CacheIncomingMessageOptions {
  skipPersistence?: boolean;
  skipEagerDownload?: boolean;
}

export function cacheIncomingMessage(msg: any, options?: CacheIncomingMessageOptions): void {
  if (!msg || !msg.key?.id) return;
  const msgId = String(msg.key.id).trim();
  const remoteJid = normalizeCacheJid(msg.key.remoteJid);
  const remoteJidAlt = normalizeCacheJid(msg.key.remoteJidAlt);
  if (!msgId) return;

  if (msg.pushName) {
    const isGrpOrBcast =
      !remoteJid || remoteJid.endsWith('@g.us') || remoteJid.endsWith('@newsletter') || remoteJid === 'status@broadcast';
    recordKnownContactName(
      [
        msg.key?.participant,
        (msg.key as any)?.participantAlt,
        (msg as any)?.participant,
        !isGrpOrBcast ? remoteJid : '',
        !isGrpOrBcast ? remoteJidAlt : '',
      ],
      msg.pushName
    );
  }

  if (msg.key?.isViewOnce || knownViewOnceIds.has(msgId)) {
    recordChatViewOnce(msgId, remoteJid, {
      remoteJidAlt,
      participant: msg.key?.participant,
      participantAlt: msg.key?.participantAlt,
      fromMe: typeof msg.key?.fromMe === 'boolean' ? msg.key.fromMe : undefined,
    });
  }

  if (!msg.message) return;

  // Preserve 32-byte messageSecret for future SecretEncryptedMessage edit / reaction decryption
  const extractedSecret = extractMessageSecretDeep(msg);
  if (extractedSecret && extractedSecret.length === 32 && !messageSecretStore.has(msgId)) {
    messageSecretStore.set(msgId, extractedSecret);
    while (messageSecretStore.size > MAX_EDIT_HISTORY) {
      const oldestKey = messageSecretStore.keys().next().value;
      if (!oldestKey) break;
      messageSecretStore.delete(oldestKey);
    }
  }

  // Check if this incoming message is an EDIT of a previously cached message.
  // If so, preserve the previous text in editedMessageHistoryStore BEFORE updating the cached message!
  const editDetails = extractEditedMessageDetails(msg);
  if (editDetails && editDetails.isEdit && editDetails.originalMsgId) {
    if (editDetails.needsPlaceholderResend || !editDetails.newText || !editDetails.editedMessageProto) {
      return;
    }
    const targetId = editDetails.originalMsgId;
    const prevCached =
      (remoteJid ? memoryStore.get(`${remoteJid}:${targetId}`) : null) ||
      (remoteJidAlt ? memoryStore.get(`${remoteJidAlt}:${targetId}`) : null) ||
      memoryStore.get(targetId);
    let prevText = prevCached?.message ? extractPlainTextFromProto(prevCached.message) : '';
    if (!prevText || prevText === editDetails.newText) {
      prevText =
        editedMessageHistoryStore.get(targetId) ||
        initialMessageTextStore.get(targetId) ||
        '';
    }
    if (prevText && prevText !== editDetails.newText) {
      editedMessageHistoryStore.set(`${targetId}::${editDetails.newText}`, prevText);
      editedMessageHistoryStore.set(targetId, prevText);
      while (editedMessageHistoryStore.size > MAX_EDIT_HISTORY) {
        const oldestKey = editedMessageHistoryStore.keys().next().value;
        if (!oldestKey) break;
        editedMessageHistoryStore.delete(oldestKey);
      }
    }
    const updatedContainer = {
      ...(prevCached || msg),
      key: prevCached?.key ? { ...prevCached.key } : { ...msg.key, id: targetId },
      message: editDetails.editedMessageProto,
    };
    if (remoteJid) {
      setMemoryEntry(`${remoteJid}:${targetId}`, updatedContainer);
    }
    if (remoteJidAlt) {
      setMemoryEntry(`${remoteJidAlt}:${targetId}`, updatedContainer);
    }
    setMemoryEntry(targetId, updatedContainer);
    return;
  }

  // Record the initial plain text for this message ID (never overwritten by subsequent edits)
  const plainInitial = extractPlainTextFromProto(msg.message);
  if (plainInitial && !initialMessageTextStore.has(msgId)) {
    initialMessageTextStore.set(msgId, plainInitial);
    while (initialMessageTextStore.size > MAX_EDIT_HISTORY) {
      const oldestKey = initialMessageTextStore.keys().next().value;
      if (!oldestKey) break;
      initialMessageTextStore.delete(oldestKey);
    }
  }

  const { isViewOnce: wrapperIsViewOnce } = unwrapDeep(msg.message);
  const mediaEntry = findMediaEntry(msg.message);
  const isVO = Boolean(
    msg.key?.isViewOnce ||
      wrapperIsViewOnce ||
      mediaEntry?.isViewOnce ||
      knownViewOnceIds.has(msgId)
  );

  if (isVO) {
    const voMeta = {
      remoteJidAlt,
      participant: msg.key?.participant || msg.participant,
      participantAlt: msg.key?.participantAlt,
      fromMe: typeof msg.key?.fromMe === 'boolean' ? msg.key.fromMe : undefined,
    };
    recordChatViewOnce(msgId, remoteJid, voMeta);
    if (remoteJidAlt) recordChatViewOnce(msgId, remoteJidAlt, voMeta);
  }

  const incomingHasPath = Boolean(
    mediaEntry?.node?.url ||
      mediaEntry?.node?.staticUrl ||
      mediaEntry?.node?.directPath ||
      mediaEntry?.node?.direct_path
  );

  // Never overwrite an already-cached message that has valid url/directPath with a stripped stub!
  const existing = (remoteJid ? memoryStore.get(`${remoteJid}:${msgId}`) : null) || memoryStore.get(msgId);
  if (existing?.message) {
    const existingEntry = findMediaEntry(existing.message);
    const existingHasPath = Boolean(
      existingEntry?.node?.url ||
        existingEntry?.node?.staticUrl ||
        existingEntry?.node?.directPath ||
        existingEntry?.node?.direct_path
    );
    if (existingHasPath && !incomingHasPath) {
      return;
    }
  }

  const clonedEntry = {
    ...msg,
    key: msg.key ? { ...msg.key } : msg.key,
    message: msg.message,
  };
  if (remoteJid) {
    setMemoryEntry(`${remoteJid}:${msgId}`, clonedEntry);
  }
  if (remoteJidAlt) {
    setMemoryEntry(`${remoteJidAlt}:${msgId}`, clonedEntry);
  }
  setMemoryEntry(msgId, clonedEntry);

  if (mediaEntry && (incomingHasPath || isVO)) {
    if (!options?.skipPersistence) {
      const b64 = encodeMessageToBase64(msg.message);
      if (b64) {
        botDb.saveCachedMediaProto(msgId, remoteJid, b64);
      }
    }
    if (isVO && incomingHasPath && !options?.skipEagerDownload) {
      triggerEagerViewOncePreDownload(msgId, remoteJid, {
        ...mediaEntry,
        isViewOnce: true,
      });
    }
  }
}

export function getCachedMessage(msgId?: string | null, remoteJid?: string | null): any | null {
  const cleanId = String(msgId || '').trim();
  if (!cleanId) return null;
  const cleanJid = normalizeCacheJid(remoteJid);

  if (cleanJid) {
    const exact = memoryStore.get(`${cleanJid}:${cleanId}`);
    if (exact) return exact;
  }
  const byId = memoryStore.get(cleanId);
  if (byId) return byId;

  // Fallback to SQLite durable media proto cache (survives server restarts!)
  const persisted = botDb.getCachedMediaProto(cleanId);
  if (persisted?.proto_b64) {
    const decoded = decodeMessageFromBase64(persisted.proto_b64);
    if (decoded) {
      const reconstructed = {
        key: { id: cleanId, remoteJid: persisted.remote_jid || cleanJid || undefined },
        message: decoded,
      };
      setMemoryEntry(cleanId, reconstructed);
      if (persisted.remote_jid) {
        setMemoryEntry(`${persisted.remote_jid}:${cleanId}`, reconstructed);
      }
      return reconstructed;
    }
  }

  return null;
}

export function getBaileysMessageForRetry(key: { id?: string | null; remoteJid?: string | null }): any | undefined {
  const cached = getCachedMessage(key?.id, key?.remoteJid);
  return cached?.message || undefined;
}

export function enrichQuotedMessageFromCache(
  quotedMsg: any,
  stanzaId?: string | null,
  remoteJid?: string | null,
  remoteJidAlt?: string | null
): any {
  const cached =
    getCachedMessage(stanzaId, remoteJid) ||
    (remoteJidAlt ? getCachedMessage(stanzaId, remoteJidAlt) : null);
  if (!cached?.message) return quotedMsg;

  if (!quotedMsg || typeof quotedMsg !== 'object') {
    return cached.message;
  }

  const qUnwrapped = unwrapDeep(quotedMsg);
  const qEntry = findMediaEntry(quotedMsg);
  const cEntry = findMediaEntry(cached.message);

  // If quotedMsg already has valid url/directPath + mediaKey, keep it untouched
  const qHasPath = Boolean(
    qEntry?.node?.url || qEntry?.node?.staticUrl || qEntry?.node?.directPath || qEntry?.node?.direct_path
  );
  const qHasKey = Boolean(qEntry?.node?.mediaKey || qEntry?.node?.media_key);
  if (qHasPath && qHasKey) {
    return quotedMsg;
  }

  const cHasPath = Boolean(
    cEntry?.node?.url || cEntry?.node?.staticUrl || cEntry?.node?.directPath || cEntry?.node?.direct_path
  );
  const cHasKey = Boolean(cEntry?.node?.mediaKey || cEntry?.node?.media_key);
  const cHasThumb = Boolean(cEntry?.node?.jpegThumbnail || cEntry?.node?.jpeg_thumbnail);

  // Restore full or partial media payload (url/directPath, mediaKey for mediaretry, or jpegThumbnail fallback)
  if (cEntry && (cHasPath || (cHasKey && !qHasKey) || (cHasThumb && !qEntry))) {
    const preserveViewOnce = Boolean(
      qUnwrapped.isViewOnce ||
        qEntry?.isViewOnce ||
        cEntry.isViewOnce ||
        isKnownViewOnceId(stanzaId)
    );
    const mergedNode =
      qEntry?.node && qEntry.key === cEntry.key
        ? { ...qEntry.node, ...cEntry.node }
        : cEntry.node;
    if (preserveViewOnce && !cEntry.isViewOnce) {
      return {
        viewOnceMessageV2: {
          message: {
            [cEntry.key]: {
              ...mergedNode,
              viewOnce: true,
            },
          },
        },
      };
    }
    if (qEntry?.node && qEntry.key === cEntry.key && preserveViewOnce) {
      return {
        viewOnceMessageV2: {
          message: {
            [cEntry.key]: {
              ...mergedNode,
              viewOnce: true,
            },
          },
        },
      };
    }
    return cached.message;
  }

  return quotedMsg;
}

export interface CachedMediaBuffer {
  msgId: string;
  remoteJid: string;
  buffer: Buffer;
  kind: 'image' | 'video' | 'audio' | 'document' | 'sticker';
  mimetype: string;
  caption: string;
  ptt?: boolean;
  fileName?: string;
  timestamp: number;
}

const MAX_GENERAL_MEDIA_ENTRIES = 4;
const MAX_GENERAL_MEDIA_BYTES = 1536 * 1024; // 1.5 MB strict cap
const generalMediaBufferStore = new Map<string, CachedMediaBuffer>();
let generalMediaTotalBytes = 0;

const MAX_STATUS_ENTRIES = 8;
const statusCacheBySession = new Map<string, Array<{ msgId: string; participant: string; pushName: string; msg: any; timestamp: number }>>();

export function cacheStatusMessage(sessionKey: string, msg: any): void {
  const msgId = String(msg?.key?.id || '').trim();
  if (!msgId || !msg?.message) return;
  const key = String(sessionKey || 'primary').trim() || 'primary';
  const participant = String(msg.key?.participant || msg.key?.remoteJid || '').trim();
  const pushName = String(msg.pushName || '').trim();

  setMemoryEntry(msgId, msg);
  setMemoryEntry(`status@broadcast:${msgId}`, msg);

  const list = (statusCacheBySession.get(key) || []).filter((item) => item.msgId !== msgId);
  list.unshift({ msgId, participant, pushName, msg, timestamp: Date.now() });
  if (list.length > MAX_STATUS_ENTRIES) list.length = MAX_STATUS_ENTRIES;
  statusCacheBySession.set(key, list);
}

export function getCachedStatusMessage(
  sessionKey: string,
  msgId?: string | null
): { msgId: string; participant: string; pushName: string; msg: any; timestamp: number } | null {
  const key = String(sessionKey || 'primary').trim() || 'primary';
  const list = statusCacheBySession.get(key) || [];
  if (msgId) {
    const cleanId = String(msgId).trim();
    const found = list.find((item) => item.msgId === cleanId);
    if (found) return found;
    // Also search across all sessions just in case
    for (const items of statusCacheBySession.values()) {
      const match = items.find((item) => item.msgId === cleanId);
      if (match) return match;
    }
    const rawCached = getCachedMessage(cleanId, 'status@broadcast');
    if (rawCached?.message) {
      return {
        msgId: cleanId,
        participant: String(rawCached.key?.participant || ''),
        pushName: String(rawCached.pushName || ''),
        msg: rawCached,
        timestamp: Date.now(),
      };
    }
    return null;
  }
  return list[0] || null;
}

export async function downloadMediaBufferFromMessage(
  msgObj: any,
  maxBytes: number = 12 * 1024 * 1024
): Promise<Omit<CachedMediaBuffer, 'msgId' | 'remoteJid' | 'timestamp'> | null> {
  try {
    const entry = findMediaEntry(msgObj);
    if (!entry) return null;
    const spec = MEDIA_SPEC_MAP[entry.key];
    if (!spec) return null;
    const node = entry.node;
    const fileLen = Number(node.fileLength || node.file_length || 0);
    if (fileLen > maxBytes) return null;
    const hasPath = Boolean(node.url || node.staticUrl || node.directPath || node.direct_path);
    const hasKey = Boolean(node.mediaKey || node.media_key);
    if (!hasPath || !hasKey) return null;

    const dlFn = (baileysModule as any).downloadContentFromMessage;
    if (typeof dlFn !== 'function') return null;

    const normalizedNode = {
      ...node,
      mediaKey: toBufferMaybe(node.mediaKey || node.media_key),
      fileEncSha256: toBufferMaybe(node.fileEncSha256),
      fileSha256: toBufferMaybe(node.fileSha256),
      directPath: node.directPath || node.direct_path,
      url: node.url || node.staticUrl,
    };

    const stream = await dlFn(normalizedNode, spec.dlType);
    const chunks: Buffer[] = [];
    let total = 0;
    for await (const chunk of stream) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      total += buf.length;
      if (total > maxBytes) {
        return null;
      }
      chunks.push(buf);
    }
    const buffer = Buffer.concat(chunks);
    if (buffer.length === 0) return null;

    return {
      buffer,
      kind: spec.kind,
      mimetype: String(node.mimetype || spec.defaultMime),
      caption: String(node.caption || ''),
      ptt: Boolean(node.ptt),
      fileName: typeof node.fileName === 'string' ? node.fileName : undefined,
    };
  } catch {
    return null;
  }
}

export function getCachedGeneralMediaBuffer(msgId?: string | null): CachedMediaBuffer | null {
  const cleanId = String(msgId || '').trim();
  if (!cleanId) return null;
  return generalMediaBufferStore.get(cleanId) || null;
}

export function triggerGeneralMediaPreDownload(msgId: string, remoteJid: string, msgObj: any): void {
  const cleanId = String(msgId || '').trim();
  if (
    !cleanId ||
    !msgObj ||
    generalMediaBufferStore.has(cleanId) ||
    inFlightPreDownloads.has(`gen:${cleanId}`) ||
    inFlightPreDownloads.size >= MAX_CONCURRENT_PRE_DOWNLOADS
  ) {
    return;
  }
  const entry = findMediaEntry(msgObj);
  if (!entry) return;
  const fileLen = Number(entry.node?.fileLength || entry.node?.file_length || 0);
  // Cap eager Anti-Delete RAM pre-download to 1.5 MB (images, stickers, voice notes)
  if (fileLen > 1536 * 1024) return;

  inFlightPreDownloads.add(`gen:${cleanId}`);
  void (async () => {
    try {
      const downloaded = await downloadMediaBufferFromMessage(msgObj, 1536 * 1024);
      if (!downloaded) return;

      const existing = generalMediaBufferStore.get(cleanId);
      if (existing) {
        generalMediaTotalBytes -= existing.buffer.length;
        generalMediaBufferStore.delete(cleanId);
      }

      generalMediaBufferStore.set(cleanId, {
        msgId: cleanId,
        remoteJid: String(remoteJid || ''),
        ...downloaded,
        timestamp: Date.now(),
      });
      generalMediaTotalBytes += downloaded.buffer.length;

      while (
        generalMediaBufferStore.size > MAX_GENERAL_MEDIA_ENTRIES ||
        (generalMediaTotalBytes > MAX_GENERAL_MEDIA_BYTES && generalMediaBufferStore.size > 1)
      ) {
        const oldestKey = generalMediaBufferStore.keys().next().value;
        if (!oldestKey) break;
        const oldEntry = generalMediaBufferStore.get(oldestKey);
        if (oldEntry) generalMediaTotalBytes -= oldEntry.buffer.length;
        generalMediaBufferStore.delete(oldestKey);
      }
    } catch {
      // ignore background media cache errors
    } finally {
      inFlightPreDownloads.delete(`gen:${cleanId}`);
    }
  })();
}

/**
 * Proactively trims or purges volatile in-memory media buffers when container RSS
 * approaches Render's 512 MB limit. View-Once buffers remain recoverable from `/tmp`
 * disk cache and media protos remain recoverable from SQLite.
 */
export function trimMemoryCachesForPressure(level: 'elevated' | 'critical'): void {
  // Always clear general media RAM buffers first (view-once is backed by disk & SQLite)
  generalMediaBufferStore.clear();
  generalMediaTotalBytes = 0;

  if (level === 'critical') {
    viewOnceBufferStore.clear();
    viewOnceBufferTotalBytes = 0;
    memoryStore.clear();
    statusCacheBySession.clear();
    editedMessageHistoryStore.clear();
    initialMessageTextStore.clear();
    messageSecretStore.clear();
    pruneViewOnceDiskCache(3, 10 * 60 * 1000);
  } else {
    // Elevated: trim viewOnceBufferStore & memoryStore tightly under 350MB shield
    while (viewOnceBufferStore.size > 2) {
      const oldestKey = viewOnceBufferStore.keys().next().value;
      if (!oldestKey) break;
      const oldEntry = viewOnceBufferStore.get(oldestKey);
      if (oldEntry) viewOnceBufferTotalBytes -= oldEntry.buffer.length;
      viewOnceBufferStore.delete(oldestKey);
    }
    while (memoryStore.size > 100) {
      const oldestKey = memoryStore.keys().next().value;
      if (!oldestKey) break;
      memoryStore.delete(oldestKey);
    }
    while (messageSecretStore.size > 100) {
      const oldestKey = messageSecretStore.keys().next().value;
      if (!oldestKey) break;
      messageSecretStore.delete(oldestKey);
    }
    for (const [k, list] of statusCacheBySession.entries()) {
      if (list.length > 4) {
        list.length = 4;
        statusCacheBySession.set(k, list);
      }
    }
    pruneViewOnceDiskCache(6, 20 * 60 * 1000);
  }
}

export function clearMemoryMessageCache(): void {
  memoryStore.clear();
  viewOnceBufferStore.clear();
  viewOnceBufferTotalBytes = 0;
  generalMediaBufferStore.clear();
  generalMediaTotalBytes = 0;
  statusCacheBySession.clear();
  knownViewOnceIds.clear();
  recentViewOnceByChat.clear();
}
