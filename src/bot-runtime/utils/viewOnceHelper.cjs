'use strict';

const baileysBridge = require('../lib/baileysBridge.cjs');
const messageCacheBridge = require('../lib/messageCacheBridge.cjs');

let sharpLib = null;
let sharpTried = false;
function getSharp() {
  if (!sharpTried) {
    sharpTried = true;
    try {
      sharpLib = require('sharp');
    } catch {
      sharpLib = null;
    }
  }
  return sharpLib;
}

const CONTAINER_KEYS = [
  'ephemeralMessage',
  'deviceSentMessage',
  'futureProofMessage',
  'documentWithCaptionMessage',
  'editedMessage',
  'associatedChildMessage',
  'botInvokeMessage',
];

const VIEW_ONCE_WRAPPERS = [
  'viewOnceMessage',
  'viewOnceMessageV2',
  'viewOnceMessageV2Extension',
];

const MEDIA_SPECS = {
  imageMessage: {
    kind: 'image',
    dlType: 'image',
    dlKey: 'imageMessage',
    defaultMime: 'image/jpeg',
    label: 'Photo',
  },
  videoMessage: {
    kind: 'video',
    dlType: 'video',
    dlKey: 'videoMessage',
    defaultMime: 'video/mp4',
    label: 'Video',
  },
  ptvMessage: {
    kind: 'video',
    dlType: 'video',
    dlKey: 'videoMessage',
    defaultMime: 'video/mp4',
    label: 'Video Note',
    isPtv: true,
  },
  audioMessage: {
    kind: 'audio',
    dlType: 'audio',
    dlKey: 'audioMessage',
    defaultMime: 'audio/ogg; codecs=opus',
    label: 'Voice Note',
  },
  documentMessage: {
    kind: 'document',
    dlType: 'document',
    dlKey: 'documentMessage',
    defaultMime: 'application/octet-stream',
    label: 'Document',
  },
  stickerMessage: {
    kind: 'sticker',
    dlType: 'sticker',
    dlKey: 'stickerMessage',
    defaultMime: 'image/webp',
    label: 'Sticker',
  },
};

const CONTEXT_HOLDERS = [
  'extendedTextMessage',
  'imageMessage',
  'videoMessage',
  'ptvMessage',
  'audioMessage',
  'documentMessage',
  'stickerMessage',
  'buttonsResponseMessage',
  'listResponseMessage',
  'interactiveResponseMessage',
  'templateButtonReplyMessage',
];

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function stripDeviceJid(jid) {
  const s = String(jid || '').trim();
  return s ? s.replace(/:\d+@/, '@') : '';
}

function normalizePhoneFromJid(jid) {
  return String(jid || '').split('@')[0].split(':')[0].replace(/\D/g, '');
}

function toBufferMaybe(val) {
  if (!val) return null;
  if (Buffer.isBuffer(val)) return val.length > 0 ? val : null;
  if (val instanceof Uint8Array) return val.length > 0 ? Buffer.from(val) : null;
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (!trimmed) return null;
    try {
      const b = Buffer.from(trimmed, 'base64');
      return b.length > 0 ? b : null;
    } catch {
      return null;
    }
  }
  if (typeof val === 'object') {
    if (val.type === 'Buffer' && Array.isArray(val.data)) {
      return val.data.length > 0 ? Buffer.from(val.data) : null;
    }
    const keys = Object.keys(val);
    if (keys.length > 0 && keys.every((k) => /^\d+$/.test(k))) {
      const len = keys.length;
      const arr = new Uint8Array(len);
      for (let i = 0; i < len; i++) arr[i] = Number(val[i]) || 0;
      return arr.length > 0 ? Buffer.from(arr) : null;
    }
  }
  return null;
}

function isAndroidCompanionSocket(sock) {
  if (!sock) return false;
  if (sock.__isAndroidCompanion === true) return true;
  const browser = sock?.config?.browser;
  if (Array.isArray(browser) && typeof browser[1] === 'string') {
    const b = browser[1].toLowerCase();
    if (b.includes('android')) return true;
  }
  return false;
}

function unwrapMessageDeep(rawMessage) {
  let current = rawMessage;
  let isViewOnce = false;
  for (let depth = 0; depth < 12 && current && typeof current === 'object'; depth++) {
    let advanced = false;
    for (const vw of VIEW_ONCE_WRAPPERS) {
      if (current[vw]?.message && typeof current[vw].message === 'object') {
        isViewOnce = true;
        current = current[vw].message;
        advanced = true;
        break;
      }
      if (current[vw] && typeof current[vw] === 'object') {
        isViewOnce = true;
      }
    }
    if (advanced) continue;

    for (const ck of CONTAINER_KEYS) {
      if (current[ck]?.message && typeof current[ck].message === 'object') {
        current = current[ck].message;
        advanced = true;
        break;
      }
    }
    if (advanced) continue;

    if (current.protocolMessage?.editedMessage && typeof current.protocolMessage.editedMessage === 'object') {
      current = current.protocolMessage.editedMessage;
      continue;
    }
    break;
  }
  return { inner: current, isViewOnce };
}

function inspectViewOnceQuoted(rawMessage) {
  if (!rawMessage || typeof rawMessage !== 'object') {
    return {
      isViewOnce: false,
      mediaNode: null,
      mediaKeyName: null,
      kind: null,
      dlType: null,
      dlKey: null,
      defaultMime: null,
      label: null,
      hasDownloadSource: false,
      hasMediaKey: false,
      hasThumbnail: false,
      isPtv: false,
    };
  }

  const { inner, isViewOnce: wrappedViewOnce } = unwrapMessageDeep(rawMessage);
  let isViewOnce = wrappedViewOnce;

  if (inner && typeof inner === 'object') {
    for (const [keyName, spec] of Object.entries(MEDIA_SPECS)) {
      const node = inner[keyName];
      if (node && typeof node === 'object') {
        if (node.viewOnce === true) {
          isViewOnce = true;
        }
        const directPath = node.directPath || node.direct_path || null;
        const url = node.url || node.staticUrl || null;
        const mediaKey = toBufferMaybe(node.mediaKey || node.media_key);
        const thumb = toBufferMaybe(node.jpegThumbnail || node.jpeg_thumbnail);
        return {
          isViewOnce,
          mediaNode: node,
          mediaKeyName: keyName,
          kind: spec.kind,
          dlType: spec.dlType,
          dlKey: spec.dlKey,
          defaultMime: spec.defaultMime,
          label: spec.label,
          hasDownloadSource: Boolean(directPath || url),
          hasMediaKey: Boolean(mediaKey),
          hasThumbnail: Boolean(thumb),
          isPtv: Boolean(spec.isPtv),
        };
      }
    }
  }

  return {
    isViewOnce,
    mediaNode: null,
    mediaKeyName: null,
    kind: null,
    dlType: null,
    dlKey: null,
    defaultMime: null,
    label: null,
    hasDownloadSource: false,
    hasMediaKey: false,
    hasThumbnail: false,
    isPtv: false,
  };
}

function mergeInspectedMedia(primary, secondary) {
  if (!primary?.mediaNode && !secondary?.mediaNode) {
    return {
      ...(primary || secondary || inspectViewOnceQuoted(null)),
      isViewOnce: Boolean(primary?.isViewOnce || secondary?.isViewOnce),
    };
  }
  if (!primary?.mediaNode) {
    return { ...secondary, isViewOnce: Boolean(primary?.isViewOnce || secondary?.isViewOnce) };
  }
  if (!secondary?.mediaNode) {
    return { ...primary, isViewOnce: Boolean(primary?.isViewOnce || secondary?.isViewOnce) };
  }

  const primaryScore =
    (primary.hasDownloadSource ? 4 : 0) +
    (primary.hasMediaKey ? 2 : 0) +
    (primary.hasThumbnail ? 1 : 0);
  const secondaryScore =
    (secondary.hasDownloadSource ? 4 : 0) +
    (secondary.hasMediaKey ? 2 : 0) +
    (secondary.hasThumbnail ? 1 : 0);

  const base = secondaryScore > primaryScore ? secondary : primary;
  const donor = base === primary ? secondary : primary;

  const mergedNode = {
    ...donor.mediaNode,
    ...base.mediaNode,
    caption: base.mediaNode.caption || donor.mediaNode.caption || '',
    mimetype: base.mediaNode.mimetype || donor.mediaNode.mimetype || base.defaultMime,
    directPath: base.mediaNode.directPath || base.mediaNode.direct_path || donor.mediaNode.directPath || donor.mediaNode.direct_path,
    url: base.mediaNode.url || base.mediaNode.staticUrl || donor.mediaNode.url || donor.mediaNode.staticUrl,
    mediaKey: base.mediaNode.mediaKey || base.mediaNode.media_key || donor.mediaNode.mediaKey || donor.mediaNode.media_key,
    jpegThumbnail: base.mediaNode.jpegThumbnail || base.mediaNode.jpeg_thumbnail || donor.mediaNode.jpegThumbnail || donor.mediaNode.jpeg_thumbnail,
  };

  return {
    ...base,
    mediaNode: mergedNode,
    isViewOnce: Boolean(primary.isViewOnce || secondary.isViewOnce),
    hasDownloadSource: Boolean(mergedNode.directPath || mergedNode.url),
    hasMediaKey: Boolean(toBufferMaybe(mergedNode.mediaKey)),
    hasThumbnail: Boolean(toBufferMaybe(mergedNode.jpegThumbnail)),
  };
}

function extractContextInfo(msg) {
  if (!msg || typeof msg !== 'object') return null;
  const { inner } = unwrapMessageDeep(msg.message);
  if (!inner || typeof inner !== 'object') return null;

  let ctx = null;
  for (const key of CONTEXT_HOLDERS) {
    if (inner[key]?.contextInfo) {
      ctx = inner[key].contextInfo;
      break;
    }
  }
  if (!ctx && inner.contextInfo) {
    ctx = inner.contextInfo;
  }
  if (!ctx) return null;

  const stanzaId = String(ctx.stanzaId || '').trim();
  const quotedMessage = ctx.quotedMessage || null;
  if (!stanzaId && !quotedMessage) return null;

  return {
    stanzaId,
    quotedMessage,
    participant: ctx.participant ? stripDeviceJid(ctx.participant) : undefined,
    remoteJid: stripDeviceJid(ctx.remoteJid || msg.key?.remoteJid || ''),
    remoteJidAlt: msg.key?.remoteJidAlt ? stripDeviceJid(msg.key.remoteJidAlt) : undefined,
    quotedRemoteJid: ctx.remoteJid ? stripDeviceJid(ctx.remoteJid) : undefined,
    triggerKey: msg.key || null,
    triggerTimestamp: msg.messageTimestamp || null,
  };
}

function lookupCachedMessageMulti(stanzaId, chatJids) {
  if (!stanzaId || typeof messageCacheBridge.getCachedMessage !== 'function') return null;
  const seen = new Set();
  for (const jid of chatJids) {
    const clean = stripDeviceJid(jid);
    for (const candidate of [jid, clean]) {
      if (!candidate || seen.has(candidate)) continue;
      seen.add(candidate);
      const found = messageCacheBridge.getCachedMessage(stanzaId, candidate);
      if (found) return found;
    }
  }
  return messageCacheBridge.getCachedMessage(stanzaId);
}

function lookupCachedBufferMulti(stanzaId, chatJids) {
  if (!stanzaId || typeof messageCacheBridge.getCachedViewOnceBuffer !== 'function') return null;
  const seen = new Set();
  for (const jid of chatJids) {
    const clean = stripDeviceJid(jid);
    for (const candidate of [jid, clean]) {
      if (!candidate || seen.has(candidate)) continue;
      seen.add(candidate);
      const found = messageCacheBridge.getCachedViewOnceBuffer(stanzaId, candidate);
      if (found && Buffer.isBuffer(found.buffer) && found.buffer.length > 0) {
        return found;
      }
    }
  }
  const fallback = messageCacheBridge.getCachedViewOnceBuffer(stanzaId);
  return fallback && Buffer.isBuffer(fallback.buffer) && fallback.buffer.length > 0 ? fallback : null;
}

function resolveViewOnceTarget(msg, extra) {
  const chatJid = stripDeviceJid(extra?.from || msg?.key?.remoteJid || '');
  const altJid = msg?.key?.remoteJidAlt ? stripDeviceJid(msg.key.remoteJidAlt) : '';
  const ctx = extractContextInfo(msg);

  // Path A: User replied to a specific message
  if (ctx) {
    const chatCandidates = [ctx.remoteJid, ctx.quotedRemoteJid, ctx.remoteJidAlt, chatJid, altJid].filter(Boolean);
    const cachedBuf = ctx.stanzaId ? lookupCachedBufferMulti(ctx.stanzaId, chatCandidates) : null;
    const cachedEntry = ctx.stanzaId ? lookupCachedMessageMulti(ctx.stanzaId, chatCandidates) : null;

    const fromQuoted = inspectViewOnceQuoted(ctx.quotedMessage);
    const fromCached = inspectViewOnceQuoted(cachedEntry?.message);
    let inspected = mergeInspectedMedia(fromQuoted, fromCached);

    const knownVo = Boolean(
      ctx.stanzaId &&
        typeof messageCacheBridge.isKnownViewOnceId === 'function' &&
        messageCacheBridge.isKnownViewOnceId(ctx.stanzaId)
    );
    if (knownVo || cachedBuf) {
      inspected = { ...inspected, isViewOnce: true };
    }

    if (cachedBuf && !inspected.kind) {
      const spec = MEDIA_SPECS[cachedBuf.mediaKeyName] || MEDIA_SPECS.imageMessage;
      inspected = {
        ...inspected,
        isViewOnce: true,
        kind: cachedBuf.kind || spec.kind,
        dlType: cachedBuf.dlType || spec.dlType,
        dlKey: spec.dlKey,
        mediaKeyName: cachedBuf.mediaKeyName || 'imageMessage',
        defaultMime: cachedBuf.mimetype || spec.defaultMime,
        label: spec.label,
        mediaNode: inspected.mediaNode || {
          caption: cachedBuf.caption || '',
          mimetype: cachedBuf.mimetype || spec.defaultMime,
          ptt: cachedBuf.ptt,
          fileName: cachedBuf.fileName,
        },
      };
    }

    return {
      found: Boolean(inspected.isViewOnce || inspected.mediaNode || cachedBuf),
      isQuoted: true,
      context: {
        ...ctx,
        remoteJid: ctx.remoteJid || chatJid,
        remoteJidAlt: ctx.remoteJidAlt || altJid || cachedEntry?.remoteJidAlt,
        participant: ctx.participant || cachedEntry?.participant,
        participantAlt: cachedEntry?.participantAlt,
        fromMe: typeof cachedEntry?.fromMe === 'boolean' ? cachedEntry.fromMe : undefined,
        cachedBufferEntry: cachedBuf,
      },
      inspected,
    };
  }

  // Path B: User ran .vv / .vv2 directly without replying -> grab latest View-Once in this chat
  if (typeof messageCacheBridge.getLatestViewOnceForChat === 'function') {
    const latest =
      (chatJid ? messageCacheBridge.getLatestViewOnceForChat(chatJid) : null) ||
      (altJid ? messageCacheBridge.getLatestViewOnceForChat(altJid) : null);
    if (latest) {
      const fromLatest = inspectViewOnceQuoted(latest.message);
      let inspected = { ...fromLatest, isViewOnce: true };
      const bufEntry = latest.bufferEntry || null;
      if (bufEntry && !inspected.kind) {
        const spec = MEDIA_SPECS[bufEntry.mediaKeyName] || MEDIA_SPECS.imageMessage;
        inspected = {
          ...inspected,
          kind: bufEntry.kind || spec.kind,
          dlType: bufEntry.dlType || spec.dlType,
          dlKey: spec.dlKey,
          mediaKeyName: bufEntry.mediaKeyName || 'imageMessage',
          defaultMime: bufEntry.mimetype || spec.defaultMime,
          label: spec.label,
          mediaNode: inspected.mediaNode || {
            caption: bufEntry.caption || '',
            mimetype: bufEntry.mimetype || spec.defaultMime,
            ptt: bufEntry.ptt,
            fileName: bufEntry.fileName,
          },
        };
      }
      return {
        found: true,
        isQuoted: false,
        context: {
          stanzaId: latest.msgId,
          quotedMessage: latest.message,
          remoteJid: stripDeviceJid(latest.remoteJid || chatJid),
          remoteJidAlt: stripDeviceJid(latest.remoteJidAlt || altJid) || undefined,
          participant: latest.participant ? stripDeviceJid(latest.participant) : undefined,
          participantAlt: latest.participantAlt ? stripDeviceJid(latest.participantAlt) : undefined,
          fromMe: typeof latest.fromMe === 'boolean' ? latest.fromMe : undefined,
          triggerKey: msg?.key || null,
          triggerTimestamp: msg?.messageTimestamp || null,
          cachedBufferEntry: bufEntry,
        },
        inspected,
      };
    }
  }

  return {
    found: false,
    isQuoted: false,
    context: null,
    inspected: inspectViewOnceQuoted(null),
  };
}

function normalizeDownloadNode(mediaNode) {
  if (!mediaNode || typeof mediaNode !== 'object') return null;
  const directPath = mediaNode.directPath || mediaNode.direct_path || undefined;
  const url = mediaNode.url || mediaNode.staticUrl || undefined;
  const mediaKey = toBufferMaybe(mediaNode.mediaKey || mediaNode.media_key);
  return {
    ...mediaNode,
    ...(directPath ? { directPath } : {}),
    ...(url ? { url } : {}),
    ...(mediaKey ? { mediaKey } : {}),
  };
}

async function streamToBuffer(stream) {
  const chunks = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

async function downloadDirectly(sock, context, inspected) {
  if (!inspected?.mediaNode || !inspected?.dlType) return null;
  const node = normalizeDownloadNode(inspected.mediaNode);
  if (!node || !node.mediaKey || (!node.directPath && !node.url)) {
    return null;
  }

  const baileys = baileysBridge.getBaileys() || {};
  const downloadContentFromMessage =
    baileys.downloadContentFromMessage || baileys.default?.downloadContentFromMessage;
  const downloadMediaMessage =
    baileys.downloadMediaMessage || baileys.default?.downloadMediaMessage;

  // Attempt 1: downloadContentFromMessage (fastest, works directly on any media node)
  if (typeof downloadContentFromMessage === 'function') {
    try {
      const stream = await downloadContentFromMessage(node, inspected.dlType);
      const buf = await streamToBuffer(stream);
      if (buf && buf.length > 0) return buf;
    } catch {
      // Fall through to downloadMediaMessage
    }
  }

  // Attempt 2: downloadMediaMessage with reuploadRequest support
  if (typeof downloadMediaMessage === 'function') {
    try {
      const dlKey = inspected.dlKey || 'imageMessage';
      const fakeMsg = {
        key: {
          remoteJid: stripDeviceJid(context?.remoteJid || ''),
          fromMe: Boolean(context?.fromMe),
          id: context?.stanzaId || `vv_${Date.now()}`,
          ...(context?.participant ? { participant: stripDeviceJid(context.participant) } : {}),
        },
        message: {
          [dlKey]: { ...node, viewOnce: false },
        },
      };
      const opts =
        sock && typeof sock.updateMediaMessage === 'function'
          ? { reuploadRequest: sock.updateMediaMessage.bind(sock) }
          : {};
      const buf = await downloadMediaMessage(fakeMsg, 'buffer', {}, opts);
      if (Buffer.isBuffer(buf) && buf.length > 0) return buf;
    } catch {
      // Fall through to mediaretry
    }
  }

  return null;
}

async function expandJidsWithLidMapping(sock, initialJids) {
  const out = new Set();
  for (const j of initialJids) {
    const clean = stripDeviceJid(j);
    if (clean) out.add(clean);
  }
  const lidMapping = sock?.signalRepository?.lidMapping;
  if (!lidMapping) return Array.from(out);

  for (const j of Array.from(out)) {
    try {
      if (j.endsWith('@lid') && typeof lidMapping.getPNForLID === 'function') {
        const pn = await lidMapping.getPNForLID(j);
        if (pn) out.add(stripDeviceJid(pn));
      } else if (j.endsWith('@s.whatsapp.net') && typeof lidMapping.getLIDForPN === 'function') {
        const lid = await lidMapping.getLIDForPN(j);
        if (lid) out.add(stripDeviceJid(lid));
      }
    } catch {}
  }
  return Array.from(out);
}

function buildKeyVariants(stanzaId, chatJids, participantJids, fromMeHint) {
  const variants = [];
  const seen = new Set();
  const fromMeOrder =
    typeof fromMeHint === 'boolean' ? [fromMeHint, !fromMeHint] : [false, true];

  for (const rJid of chatJids) {
    const isGroup = rJid.endsWith('@g.us');
    for (const fm of fromMeOrder) {
      if (isGroup && participantJids.length > 0) {
        for (const pJid of participantJids) {
          const sig = `${rJid}|${fm}|${pJid}`;
          if (seen.has(sig)) continue;
          seen.add(sig);
          variants.push({ remoteJid: rJid, fromMe: fm, id: stanzaId, participant: pJid });
        }
      } else {
        const sig = `${rJid}|${fm}|`;
        if (seen.has(sig)) continue;
        seen.add(sig);
        variants.push({ remoteJid: rJid, fromMe: fm, id: stanzaId });
      }
    }
  }
  return variants;
}

async function refreshMediaViaUpdateMediaMessage(sock, context, inspected) {
  if (!sock || typeof sock.updateMediaMessage !== 'function') return null;
  if (!context?.stanzaId || !inspected?.mediaNode) return null;
  const node = normalizeDownloadNode(inspected.mediaNode);
  if (!node?.mediaKey) return null;

  const chatJids = await expandJidsWithLidMapping(sock, [
    context.remoteJid,
    context.quotedRemoteJid,
    context.remoteJidAlt,
  ]);
  const participantJids = await expandJidsWithLidMapping(sock, [
    context.participant,
    context.participantAlt,
  ]);
  const keyVariants = buildKeyVariants(
    context.stanzaId,
    chatJids,
    participantJids,
    context.fromMe
  );

  const dlKey = inspected.dlKey || 'imageMessage';
  for (const key of keyVariants.slice(0, 4)) {
    try {
      const targetMsg = {
        key,
        message: {
          viewOnceMessageV2: {
            message: {
              [dlKey]: { ...node },
            },
          },
        },
      };
      const updated = await Promise.race([
        sock.updateMediaMessage(targetMsg),
        sleep(3000).then(() => null),
      ]);
      const updatedInspected = inspectViewOnceQuoted(updated?.message);
      if (updatedInspected?.mediaNode && updatedInspected.hasDownloadSource) {
        return mergeInspectedMedia(inspected, updatedInspected);
      }
    } catch {
      // try next key variant
    }
  }
  return null;
}

async function recoverStrippedViewOnceFromPhone(sock, context) {
  if (!sock || !context?.stanzaId) return { bufferEntry: null, inspected: null };

  const chatJids = await expandJidsWithLidMapping(sock, [
    context.remoteJid,
    context.quotedRemoteJid,
    context.remoteJidAlt,
  ]);
  const participantJids = await expandJidsWithLidMapping(sock, [
    context.participant,
    context.participantAlt,
  ]);
  const keyVariants = buildKeyVariants(
    context.stanzaId,
    chatJids,
    participantJids,
    context.fromMe
  );

  // Fire PDO placeholder resend + fetchMessageHistory concurrently
  const fireRequests = [];
  if (typeof sock.sendPeerDataOperationMessage === 'function' && keyVariants.length > 0) {
    fireRequests.push(
      sock
        .sendPeerDataOperationMessage({
          placeholderMessageResendRequest: keyVariants.slice(0, 8).map((k) => ({ messageKey: k })),
          peerDataOperationRequestType: 4,
        })
        .catch(() => {})
    );
  }
  if (typeof sock.requestPlaceholderResend === 'function' && keyVariants[0]) {
    fireRequests.push(
      sock.requestPlaceholderResend(keyVariants[0]).catch(() => {})
    );
  }
  if (typeof sock.fetchMessageHistory === 'function' && context.triggerKey?.id) {
    const rawTs = Number(context.triggerTimestamp || 0);
    const tsMs =
      rawTs > 1_000_000_000_000
        ? rawTs
        : (rawTs || Math.floor(Date.now() / 1000)) * 1000;
    for (const rJid of chatJids.slice(0, 2)) {
      fireRequests.push(
        sock
          .fetchMessageHistory(
            10,
            {
              remoteJid: rJid,
              fromMe: Boolean(context.triggerKey.fromMe),
              id: context.triggerKey.id,
            },
            tsMs + 1000
          )
          .catch(() => {})
      );
    }
  }

  if (fireRequests.length === 0) {
    return { bufferEntry: null, inspected: null };
  }

  await Promise.race([Promise.allSettled(fireRequests), sleep(1200)]);

  // Poll cache briefly for phone PDO / history sync delivery
  const maxWaitMs = 4200;
  const startedAt = Date.now();
  while (Date.now() - startedAt < maxWaitMs) {
    const bufEntry = lookupCachedBufferMulti(context.stanzaId, chatJids);
    if (bufEntry) {
      return { bufferEntry: bufEntry, inspected: null };
    }
    const cached = lookupCachedMessageMulti(context.stanzaId, chatJids);
    if (cached?.message) {
      const recovered = inspectViewOnceQuoted(cached.message);
      if (recovered.mediaNode && (recovered.hasDownloadSource || recovered.hasMediaKey)) {
        return { bufferEntry: null, inspected: recovered };
      }
    }
    await sleep(220);
  }

  return { bufferEntry: null, inspected: null };
}

async function buildThumbnailFallback(inspected) {
  const thumb = toBufferMaybe(
    inspected?.mediaNode?.jpegThumbnail || inspected?.mediaNode?.jpeg_thumbnail
  );
  if (!thumb || thumb.length < 40) return null;

  const sharp = getSharp();
  if (sharp) {
    try {
      const enhanced = await sharp(thumb)
        .resize({ width: 720, withoutEnlargement: false, kernel: 'lanczos3' })
        .sharpen()
        .jpeg({ quality: 92 })
        .toBuffer();
      if (enhanced && enhanced.length > 0) {
        return { buffer: enhanced, fromThumbnail: true };
      }
    } catch {
      // fall back to raw thumbnail buffer
    }
  }
  return { buffer: thumb, fromThumbnail: true };
}

function cacheDownloadedViewOnce(context, inspected, buffer) {
  try {
    if (typeof messageCacheBridge.cacheViewOnceBuffer !== 'function' || !context?.stanzaId) return;
    if (!Buffer.isBuffer(buffer) || buffer.length === 0) return;
    messageCacheBridge.cacheViewOnceBuffer({
      msgId: context.stanzaId,
      remoteJid: stripDeviceJid(context.remoteJid || ''),
      buffer,
      kind: inspected.kind || 'image',
      dlType: inspected.dlType || 'image',
      mediaKeyName: inspected.mediaKeyName || 'imageMessage',
      mimetype: inspected.mediaNode?.mimetype || inspected.defaultMime || 'image/jpeg',
      caption: inspected.mediaNode?.caption || '',
      ptt: inspected.mediaNode?.ptt !== undefined ? Boolean(inspected.mediaNode.ptt) : undefined,
      fileName: inspected.mediaNode?.fileName || undefined,
      timestamp: Date.now(),
    });
  } catch {}
}

async function downloadViewOnceMedia(sock, context, initialInspected) {
  let inspected = initialInspected || inspectViewOnceQuoted(context?.quotedMessage);
  const chatCandidates = [
    context?.remoteJid,
    context?.quotedRemoteJid,
    context?.remoteJidAlt,
  ].filter(Boolean);

  // Tier 1: Pre-downloaded buffer already in memory/disk cache (instant!)
  const preCached =
    context?.cachedBufferEntry ||
    (context?.stanzaId ? lookupCachedBufferMulti(context.stanzaId, chatCandidates) : null);
  if (preCached && Buffer.isBuffer(preCached.buffer) && preCached.buffer.length > 0) {
    const spec = MEDIA_SPECS[preCached.mediaKeyName] || MEDIA_SPECS.imageMessage;
    const resolvedInspected = {
      ...inspected,
      isViewOnce: true,
      kind: preCached.kind || inspected.kind || spec.kind,
      dlType: preCached.dlType || inspected.dlType || spec.dlType,
      dlKey: inspected.dlKey || spec.dlKey,
      mediaKeyName: preCached.mediaKeyName || inspected.mediaKeyName || 'imageMessage',
      defaultMime: preCached.mimetype || inspected.defaultMime || spec.defaultMime,
      label: inspected.label || spec.label,
      mediaNode: {
        ...(inspected.mediaNode || {}),
        caption: inspected.mediaNode?.caption || preCached.caption || '',
        mimetype: inspected.mediaNode?.mimetype || preCached.mimetype || spec.defaultMime,
        ...(preCached.ptt !== undefined ? { ptt: preCached.ptt } : {}),
        ...(preCached.fileName ? { fileName: preCached.fileName } : {}),
      },
    };
    return { buffer: preCached.buffer, inspected: resolvedInspected, source: 'cache' };
  }

  // Tier 2 & 3: Direct download if mediaKey + directPath/url are present
  if (inspected?.mediaNode && inspected.hasMediaKey && inspected.hasDownloadSource) {
    const directBuf = await downloadDirectly(sock, context, inspected);
    if (directBuf && directBuf.length > 0) {
      cacheDownloadedViewOnce(context, inspected, directBuf);
      return { buffer: directBuf, inspected, source: 'direct' };
    }
  }

  // Tier 4: Refresh expired/stripped URL via sock.updateMediaMessage when mediaKey exists
  if (inspected?.mediaNode && inspected.hasMediaKey) {
    const refreshed = await refreshMediaViaUpdateMediaMessage(sock, context, inspected);
    if (refreshed) {
      inspected = refreshed;
      const refreshedBuf = await downloadDirectly(sock, context, inspected);
      if (refreshedBuf && refreshedBuf.length > 0) {
        cacheDownloadedViewOnce(context, inspected, refreshedBuf);
        return { buffer: refreshedBuf, inspected, source: 'mediaretry' };
      }
    }
  }

  // Tier 5: On-demand recovery from primary phone via PDO + fetchMessageHistory
  if (context?.stanzaId) {
    const recovered = await recoverStrippedViewOnceFromPhone(sock, context);
    if (recovered.bufferEntry && Buffer.isBuffer(recovered.bufferEntry.buffer)) {
      const b = recovered.bufferEntry;
      const spec = MEDIA_SPECS[b.mediaKeyName] || MEDIA_SPECS.imageMessage;
      const resolvedInspected = {
        ...inspected,
        isViewOnce: true,
        kind: b.kind || spec.kind,
        dlType: b.dlType || spec.dlType,
        dlKey: spec.dlKey,
        mediaKeyName: b.mediaKeyName || 'imageMessage',
        defaultMime: b.mimetype || spec.defaultMime,
        label: spec.label,
        mediaNode: {
          ...(inspected.mediaNode || {}),
          caption: b.caption || inspected.mediaNode?.caption || '',
          mimetype: b.mimetype || spec.defaultMime,
          ...(b.ptt !== undefined ? { ptt: b.ptt } : {}),
          ...(b.fileName ? { fileName: b.fileName } : {}),
        },
      };
      return { buffer: b.buffer, inspected: resolvedInspected, source: 'pdo-cache' };
    }
    if (recovered.inspected) {
      inspected = mergeInspectedMedia(inspected, recovered.inspected);
      if (inspected.hasMediaKey && !inspected.hasDownloadSource) {
        const refreshed = await refreshMediaViaUpdateMediaMessage(sock, context, inspected);
        if (refreshed) inspected = refreshed;
      }
      const recoveredBuf = await downloadDirectly(sock, context, inspected);
      if (recoveredBuf && recoveredBuf.length > 0) {
        cacheDownloadedViewOnce(context, inspected, recoveredBuf);
        return { buffer: recoveredBuf, inspected, source: 'pdo-download' };
      }
    }
  }

  // Tier 6: Crisp thumbnail fallback if WhatsApp only provided jpegThumbnail
  const thumbResult = await buildThumbnailFallback(inspected);
  if (thumbResult) {
    const thumbInspected = {
      ...inspected,
      kind: 'image',
      dlType: 'image',
      dlKey: 'imageMessage',
      defaultMime: 'image/jpeg',
      fromThumbnail: true,
    };
    return { buffer: thumbResult.buffer, inspected: thumbInspected, source: 'thumbnail' };
  }

  // Tier 7: Honest, clear error only after every recovery path exhausted
  const isAndroid = isAndroidCompanionSocket(sock);
  if (isAndroid) {
    throw new Error(
      'WhatsApp did not deliver this View-Once media (it may already be opened on your phone or expired). Reply .vv BEFORE opening the View-Once.'
    );
  }
  throw new Error(
    'WhatsApp withheld this View-Once media on this Chrome Web session. Please re-pair once from the Pairing Portal in WhatsApp or WhatsApp Business mode, and reply .vv before opening the media.'
  );
}

function buildRevealedPayload(buffer, inspected, options = {}) {
  const kind = inspected?.kind || 'image';
  const node = inspected?.mediaNode || {};
  const baseCaption = String(node.caption || '').trim();
  const extraHeader = options.header ? String(options.header).trim() : '';
  const captionParts = [extraHeader, baseCaption].filter(Boolean);
  const finalCaption = captionParts.join('\n\n');

  if (kind === 'video') {
    return {
      video: buffer,
      mimetype: node.mimetype || 'video/mp4',
      ...(finalCaption ? { caption: finalCaption } : {}),
      ...(node.gifPlayback ? { gifPlayback: true } : {}),
      viewOnce: false,
    };
  }

  if (kind === 'audio') {
    const isVoiceNote = node.ptt !== undefined ? Boolean(node.ptt) : true;
    return {
      audio: buffer,
      mimetype: node.mimetype || 'audio/ogg; codecs=opus',
      ptt: isVoiceNote,
      viewOnce: false,
    };
  }

  if (kind === 'document') {
    return {
      document: buffer,
      mimetype: node.mimetype || 'application/octet-stream',
      fileName: node.fileName || 'viewonce_file',
      ...(finalCaption ? { caption: finalCaption } : {}),
      viewOnce: false,
    };
  }

  if (kind === 'sticker') {
    return {
      sticker: buffer,
    };
  }

  return {
    image: buffer,
    mimetype: node.mimetype || 'image/jpeg',
    ...(finalCaption ? { caption: finalCaption } : {}),
    viewOnce: false,
  };
}

async function resolvePrivateDmJid(sock, msg, extra) {
  const selfNum = normalizePhoneFromJid(sock?.user?.id || sock?.authState?.creds?.me?.id);
  const selfPnJid = selfNum ? `${selfNum}@s.whatsapp.net` : '';

  // Owner triggered .vv2 from any chat (friend DM or group) -> ALWAYS send to owner's own self-chat!
  if (msg?.key?.fromMe) {
    return selfPnJid || stripDeviceJid(extra?.from || msg?.key?.remoteJid || '');
  }

  // Group or DM requester -> resolve their PN JID so we send directly to their private inbox
  const candidates = [
    extra?.sender,
    msg?.key?.participantAlt,
    msg?.key?.participant,
    msg?.key?.remoteJidAlt,
    msg?.key?.remoteJid,
  ]
    .map(stripDeviceJid)
    .filter((j) => j && !j.endsWith('@g.us'));

  for (const j of candidates) {
    if (j.endsWith('@s.whatsapp.net')) return j;
  }

  const lidMapping = sock?.signalRepository?.lidMapping;
  if (lidMapping && typeof lidMapping.getPNForLID === 'function') {
    for (const j of candidates) {
      if (j.endsWith('@lid')) {
        try {
          const pn = await lidMapping.getPNForLID(j);
          if (pn) return stripDeviceJid(pn);
        } catch {}
      }
    }
  }

  return candidates[0] || selfPnJid || stripDeviceJid(extra?.from || '');
}

async function revealViewOnceCommand(sock, msg, extra, options = {}) {
  const mode = options.mode || 'chat'; // 'chat' (.vv) | 'dm' (.vv2) | 'silent_dm' (.viewonce2)
  const from = extra?.from || msg?.key?.remoteJid;

  const reactSafe = async (emoji) => {
    try {
      if (typeof extra?.react === 'function') await extra.react(emoji);
    } catch {}
  };
  const replySafe = async (text) => {
    try {
      if (typeof extra?.reply === 'function') {
        await extra.reply(text);
      } else if (from) {
        await sock.sendMessage(from, { text }, { quoted: msg });
      }
    } catch {}
  };

  try {
    const target = resolveViewOnceTarget(msg, extra);
    if (!target.found || !target.context) {
      const cmdHint = mode === 'chat' ? '.vv' : '.vv2';
      await replySafe(`❌ Reply to a View-Once photo, video, or voice note with *${cmdHint}*!`);
      await reactSafe('❌');
      return;
    }

    await reactSafe('⏳');

    const { buffer, inspected } = await downloadViewOnceMedia(
      sock,
      target.context,
      target.inspected
    );

    if (mode === 'chat') {
      const payload = buildRevealedPayload(buffer, inspected);
      await sock.sendMessage(from, payload, { quoted: msg });
      await reactSafe('✅');
      return;
    }

    // Private DM reveal (.vv2 / .viewonce2)
    const dmJid = await resolvePrivateDmJid(sock, msg, extra);
    if (!dmJid) {
      throw new Error('Could not resolve your private DM inbox.');
    }

    const sourceTag =
      mode === 'silent_dm'
        ? `🔓 *View-Once Saved*\n• Chat: ${String(from || '').split('@')[0]}`
        : '';

    const payload = buildRevealedPayload(buffer, inspected, {
      header: inspected.kind === 'audio' || inspected.kind === 'sticker' ? '' : sourceTag,
    });

    if (sourceTag && (inspected.kind === 'audio' || inspected.kind === 'sticker')) {
      await sock.sendMessage(dmJid, { text: sourceTag });
    }
    await sock.sendMessage(dmJid, payload);
    await reactSafe('✅');
  } catch (err) {
    await reactSafe('❌');
    await replySafe(`❌ View-Once reveal failed: ${err?.message || 'Unable to download media.'}`);
  }
}

module.exports = {
  inspectViewOnceQuoted,
  downloadViewOnceMedia,
  buildRevealedPayload,
  extractContextInfo,
  resolveViewOnceTarget,
  resolvePrivateDmJid,
  isAndroidCompanionSocket,
  revealViewOnceCommand,
};
