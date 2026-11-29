import * as baileysModule from '@whiskeysockets/baileys';
import { botDb } from '../server/db.ts';

const MAX_MEMORY_CACHE = 2500;
const memoryStore = new Map<string, any>();

const MEDIA_KEYS = [
  'imageMessage',
  'videoMessage',
  'ptvMessage',
  'audioMessage',
  'documentMessage',
  'stickerMessage',
] as const;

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
    let matched = false;
    for (const k of CONTAINER_KEYS) {
      if (curr[k]?.message && typeof curr[k].message === 'object') {
        if (k.toLowerCase().includes('viewonce')) {
          isViewOnce = true;
          if (!viewOnceWrapperKey) viewOnceWrapperKey = k;
        }
        curr = curr[k].message;
        matched = true;
        break;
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

export function inspectMessageMediaMeta(message: any): {
  isViewOnce: boolean;
  mediaKeyName: string | null;
  hasUrl: boolean;
  hasDirectPath: boolean;
  hasMediaKey: boolean;
} {
  const entry = findMediaEntry(message);
  if (!entry) {
    return { isViewOnce: false, mediaKeyName: null, hasUrl: false, hasDirectPath: false, hasMediaKey: false };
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
  if (!msg || !msg.message || !msg.key?.id) return;
  const msgId = String(msg.key.id).trim();
  const remoteJid = String(msg.key.remoteJid || '').trim();
  if (!msgId) return;

  const mediaEntry = findMediaEntry(msg.message);
  const incomingHasPath = Boolean(
    mediaEntry?.node?.url || mediaEntry?.node?.directPath || mediaEntry?.node?.direct_path
  );

  // Never overwrite an already-cached message that has valid url/directPath with a stripped stub!
  const existing = (remoteJid ? memoryStore.get(`${remoteJid}:${msgId}`) : null) || memoryStore.get(msgId);
  if (existing?.message) {
    const existingEntry = findMediaEntry(existing.message);
    const existingHasPath = Boolean(
      existingEntry?.node?.url || existingEntry?.node?.directPath || existingEntry?.node?.direct_path
    );
    if (existingHasPath && !incomingHasPath) {
      return;
    }
  }

  if (remoteJid) {
    setMemoryEntry(`${remoteJid}:${msgId}`, msg);
  }
  setMemoryEntry(msgId, msg);

  if (mediaEntry && (incomingHasPath || mediaEntry.isViewOnce)) {
    const b64 = encodeMessageToBase64(msg.message);
    if (b64) {
      botDb.saveCachedMediaProto(msgId, remoteJid, b64);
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

  const qEntry = findMediaEntry(quotedMsg);
  const cEntry = findMediaEntry(cached.message);

  // If quotedMsg already has valid url/directPath + mediaKey, keep it untouched
  const qHasPath = Boolean(qEntry?.node?.url || qEntry?.node?.directPath || qEntry?.node?.direct_path);
  const qHasKey = Boolean(qEntry?.node?.mediaKey || qEntry?.node?.media_key);
  if (qHasPath && qHasKey) {
    return quotedMsg;
  }

  // If cached message has url/directPath, restore the complete media message!
  if (cEntry && (cEntry.node.url || cEntry.node.directPath)) {
    const preserveViewOnce = Boolean(qEntry?.isViewOnce || cEntry.isViewOnce);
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
}
