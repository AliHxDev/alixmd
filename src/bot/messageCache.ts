import fs from 'fs';
import path from 'path';
import * as baileysModule from '@whiskeysockets/baileys';
import { botDb } from '../server/db.ts';

const MAX_MEMORY_CACHE = 2500;
const memoryStore = new Map<string, any>();

const MAX_VO_BUFFER_ENTRIES = 40;
const MAX_VO_BUFFER_BYTES = 25 * 1024 * 1024; // 25 MB cap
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
const knownViewOnceIds = new Set<string>();
const recentViewOnceByChat = new Map<string, Array<{ msgId: string; timestamp: number }>>();

const VO_DISK_CACHE_DIR = path.join('/tmp', 'ali_md_viewonce_cache');
try {
  if (!fs.existsSync(VO_DISK_CACHE_DIR)) {
    fs.mkdirSync(VO_DISK_CACHE_DIR, { recursive: true });
  }
} catch {}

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

function recordChatViewOnce(msgId: string, remoteJid?: string | null): void {
  const cleanId = String(msgId || '').trim();
  if (!cleanId) return;
  knownViewOnceIds.add(cleanId);
  if (knownViewOnceIds.size > 2000) {
    const oldest = knownViewOnceIds.values().next().value;
    if (oldest) knownViewOnceIds.delete(oldest);
  }

  const keys = ['__global__'];
  const cleanJid = String(remoteJid || '').trim();
  if (cleanJid) keys.unshift(cleanJid);

  const now = Date.now();
  for (const k of keys) {
    const list = (recentViewOnceByChat.get(k) || []).filter((item) => item.msgId !== cleanId);
    list.unshift({ msgId: cleanId, timestamp: now });
    if (list.length > 15) list.length = 15;
    recentViewOnceByChat.set(k, list);
  }
}

export function markKnownViewOnceMessage(msgId?: string | null, remoteJid?: string | null): void {
  const cleanId = String(msgId || '').trim();
  if (!cleanId) return;
  recordChatViewOnce(cleanId, remoteJid);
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

  // Persist to /tmp disk cache if <= 10MB so it survives restarts
  if (entry.buffer.length <= 10 * 1024 * 1024) {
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
): { msgId: string; message?: any; bufferEntry?: CachedViewOnceBufferEntry | null } | null {
  const cleanJid = String(remoteJid || '').trim();
  const now = Date.now();
  const listsToCheck: Array<{ msgId: string; timestamp: number }> = [];
  if (cleanJid && recentViewOnceByChat.has(cleanJid)) {
    listsToCheck.push(...(recentViewOnceByChat.get(cleanJid) || []));
  }
  if (recentViewOnceByChat.has('__global__')) {
    listsToCheck.push(...(recentViewOnceByChat.get('__global__') || []));
  }

  for (const item of listsToCheck) {
    if (now - item.timestamp > maxAgeMs) continue;
    const bufEntry = getCachedViewOnceBuffer(item.msgId, cleanJid);
    const cachedMsg = getCachedMessage(item.msgId, cleanJid);
    if (bufEntry || cachedMsg?.message) {
      return {
        msgId: item.msgId,
        message: cachedMsg?.message,
        bufferEntry: bufEntry,
      };
    }
  }
  return null;
}

function triggerEagerViewOncePreDownload(
  msgId: string,
  remoteJid: string,
  mediaEntry: { key: string; node: any; isViewOnce: boolean }
): void {
  if (!msgId || !mediaEntry?.node) return;
  if (viewOnceBufferStore.has(msgId) || inFlightPreDownloads.has(msgId)) return;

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

export function cacheIncomingMessage(msg: any): void {
  if (!msg || !msg.key?.id) return;
  const msgId = String(msg.key.id).trim();
  const remoteJid = String(msg.key.remoteJid || '').trim();
  const remoteJidAlt = String(msg.key.remoteJidAlt || '').trim();
  if (!msgId) return;

  if (msg.key?.isViewOnce) {
    recordChatViewOnce(msgId, remoteJid);
    if (remoteJidAlt) recordChatViewOnce(msgId, remoteJidAlt);
  }

  if (!msg.message) return;

  const { isViewOnce: wrapperIsViewOnce } = unwrapDeep(msg.message);
  const mediaEntry = findMediaEntry(msg.message);
  const isVO = Boolean(
    msg.key?.isViewOnce ||
      wrapperIsViewOnce ||
      mediaEntry?.isViewOnce ||
      knownViewOnceIds.has(msgId)
  );

  if (isVO) {
    recordChatViewOnce(msgId, remoteJid);
    if (remoteJidAlt) recordChatViewOnce(msgId, remoteJidAlt);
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

  if (remoteJid) {
    setMemoryEntry(`${remoteJid}:${msgId}`, msg);
  }
  if (remoteJidAlt) {
    setMemoryEntry(`${remoteJidAlt}:${msgId}`, msg);
  }
  setMemoryEntry(msgId, msg);

  if (mediaEntry && (incomingHasPath || isVO)) {
    const b64 = encodeMessageToBase64(msg.message);
    if (b64) {
      botDb.saveCachedMediaProto(msgId, remoteJid, b64);
    }
    if (isVO && incomingHasPath) {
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
  const cleanJid = String(remoteJid || '').trim();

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
  remoteJid?: string | null
): any {
  const cached = getCachedMessage(stanzaId, remoteJid);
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

  // If cached message has url/directPath, restore the complete media message!
  if (cEntry && (cEntry.node.url || cEntry.node.staticUrl || cEntry.node.directPath || cEntry.node.direct_path)) {
    const preserveViewOnce = Boolean(
      qUnwrapped.isViewOnce ||
        qEntry?.isViewOnce ||
        cEntry.isViewOnce ||
        isKnownViewOnceId(stanzaId)
    );
    if (preserveViewOnce && !cEntry.isViewOnce) {
      return {
        viewOnceMessageV2: {
          message: {
            [cEntry.key]: {
              ...cEntry.node,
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

export function clearMemoryMessageCache(): void {
  memoryStore.clear();
  viewOnceBufferStore.clear();
  viewOnceBufferTotalBytes = 0;
  knownViewOnceIds.clear();
  recentViewOnceByChat.clear();
}

