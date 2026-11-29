const { downloadContentFromMessage, downloadMediaMessage } = require('../lib/baileysBridge.cjs');
const messageCacheBridge = require('../lib/messageCacheBridge.cjs');

const MEDIA_PRIORITY = [
  { key: 'imageMessage', dlType: 'image', kind: 'image' },
  { key: 'videoMessage', dlType: 'video', kind: 'video' },
  { key: 'ptvMessage', dlType: 'video', kind: 'video' },
  { key: 'audioMessage', dlType: 'audio', kind: 'audio' },
  { key: 'documentMessage', dlType: 'document', kind: 'document' },
  { key: 'stickerMessage', dlType: 'sticker', kind: 'sticker' },
];

const WRAPPER_KEYS = [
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
];

function unwrapMessageContainers(rawMsg) {
  let curr = rawMsg;
  let hasViewOnceWrapper = false;
  for (let i = 0; i < 8 && curr && typeof curr === 'object'; i++) {
    if (curr.viewOnce === true) {
      hasViewOnceWrapper = true;
    }
    let stepped = false;
    for (const k of WRAPPER_KEYS) {
      if (curr[k] && typeof curr[k] === 'object') {
        if (k.toLowerCase().includes('viewonce')) {
          hasViewOnceWrapper = true;
        }
        if (curr[k].message && typeof curr[k].message === 'object') {
          curr = curr[k].message;
          stepped = true;
          break;
        }
      }
    }
    if (!stepped) break;
  }
  return { unwrapped: curr, hasViewOnceWrapper };
}

function extractContextInfo(msg) {
  if (!msg || !msg.message) return null;
  const { unwrapped } = unwrapMessageContainers(msg.message);
  const candidates = [unwrapped, msg.message];
  for (const container of candidates) {
    if (!container || typeof container !== 'object') continue;
    const directKeys = [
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
    for (const k of directKeys) {
      if (container[k]?.contextInfo?.quotedMessage || container[k]?.contextInfo?.stanzaId) {
        return container[k].contextInfo;
      }
    }
    for (const val of Object.values(container)) {
      if (val && typeof val === 'object' && val.contextInfo && (val.contextInfo.quotedMessage || val.contextInfo.stanzaId)) {
        return val.contextInfo;
      }
    }
  }
  return null;
}

function toBufferMaybe(val) {
  if (!val) return val;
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
      const arr = [];
      for (let i = 0; i < keys.length; i++) arr.push(val[i]);
      return Buffer.from(arr);
    }
  }
  return val;
}

function normalizeMediaNode(node) {
  if (!node || typeof node !== 'object') return node;
  const directPath = node.directPath || node.direct_path || undefined;
  const url = node.url || node.staticUrl || undefined;
  const mediaKey = toBufferMaybe(node.mediaKey || node.media_key);
  return {
    ...node,
    ...(directPath ? { directPath } : {}),
    ...(url ? { url } : {}),
    ...(mediaKey ? { mediaKey } : {}),
  };
}

function inspectFromPreDownloaded(bufEntry) {
  if (!bufEntry || !Buffer.isBuffer(bufEntry.buffer) || bufEntry.buffer.length === 0) {
    return null;
  }
  return {
    isViewOnce: true,
    mediaKeyName: bufEntry.mediaKeyName || 'imageMessage',
    dlType: bufEntry.dlType || 'image',
    kind: bufEntry.kind || 'image',
    preDownloadedBuffer: bufEntry.buffer,
    mediaNode: {
      mimetype: bufEntry.mimetype,
      caption: bufEntry.caption || '',
      ptt: bufEntry.ptt,
      fileName: bufEntry.fileName,
    },
  };
}

function inspectViewOnceQuoted(quotedMsg) {
  if (!quotedMsg || typeof quotedMsg !== 'object') {
    return { isViewOnce: false, mediaKeyName: null, dlType: null, kind: null, mediaNode: null };
  }

  const { unwrapped, hasViewOnceWrapper } = unwrapMessageContainers(quotedMsg);
  if (!unwrapped || typeof unwrapped !== 'object') {
    return { isViewOnce: hasViewOnceWrapper, mediaKeyName: null, dlType: null, kind: null, mediaNode: null };
  }

  for (const spec of MEDIA_PRIORITY) {
    const rawNode = unwrapped[spec.key];
    if (rawNode && typeof rawNode === 'object') {
      const isVO = Boolean(
        hasViewOnceWrapper ||
          quotedMsg.viewOnce ||
          unwrapped.viewOnce ||
          rawNode.viewOnce
      );
      return {
        isViewOnce: isVO,
        mediaKeyName: spec.key,
        dlType: spec.dlType,
        kind: spec.kind,
        mediaNode: normalizeMediaNode(rawNode),
      };
    }
  }

  return { isViewOnce: hasViewOnceWrapper, mediaKeyName: null, dlType: null, kind: null, mediaNode: null };
}

async function streamToBuffer(stream) {
  const chunks = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

function normDigits(jid) {
  return String(jid || '').split('@')[0].split(':')[0].replace(/\D/g, '');
}

async function tryRecoverMediaFromCacheOrPhone(sock, ctx) {
  const stanzaId = ctx?.stanzaId;
  const remoteJid = ctx?.remoteJid;
  const remoteJidAlt = ctx?.remoteJidAlt;
  if (!stanzaId) return null;

  const checkCache = () => {
    const preBuf =
      messageCacheBridge.getCachedViewOnceBuffer(stanzaId, remoteJid) ||
      (remoteJidAlt ? messageCacheBridge.getCachedViewOnceBuffer(stanzaId, remoteJidAlt) : null);
    if (preBuf) {
      return inspectFromPreDownloaded(preBuf);
    }

    const cached =
      messageCacheBridge.getCachedMessage(stanzaId, remoteJid) ||
      (remoteJidAlt ? messageCacheBridge.getCachedMessage(stanzaId, remoteJidAlt) : null);
    if (cached?.message) {
      const info = inspectViewOnceQuoted(cached.message);
      if (info?.mediaNode && (info.mediaNode.url || info.mediaNode.directPath)) {
        return {
          ...info,
          isViewOnce: true,
        };
      }
    }
    return null;
  };

  const immediate = checkCache();
  if (immediate) return immediate;

  if (ctx.__pdoTried) {
    return null;
  }
  ctx.__pdoTried = true;

  if (sock && (remoteJid || remoteJidAlt)) {
    const botNum = normDigits(sock.user?.id);
    const botLidNum = normDigits(sock.user?.lid);
    const partNum = normDigits(ctx.participant);
    const isOwnSent = Boolean(partNum && (partNum === botNum || (botLidNum && partNum === botLidNum)));
    const targetJid = remoteJid || remoteJidAlt;
    const isGroup = String(targetJid).endsWith('@g.us');

    const msgKey = {
      remoteJid: targetJid,
      fromMe: isOwnSent,
      id: stanzaId,
      ...(isGroup && ctx.participant ? { participant: ctx.participant } : {}),
    };

    const hasPdo =
      typeof sock.requestPlaceholderResend === 'function' ||
      typeof sock.fetchMessageHistory === 'function';

    if (hasPdo) {
      try {
        if (typeof sock.requestPlaceholderResend === 'function') {
          void sock.requestPlaceholderResend(msgKey, { key: msgKey }).catch(() => {});
        }
        if (typeof sock.fetchMessageHistory === 'function') {
          void sock.fetchMessageHistory(5, msgKey, Date.now()).catch(() => {});
        }
      } catch {}

      // Baileys delays 2s internally before sending PDO request, then awaits primary phone reply
      const deadline = Date.now() + 7200;
      while (Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 250));
        const recovered = checkCache();
        if (recovered) return recovered;
      }
    }
  }

  return null;
}

function isAndroidCompanionSocket(sock) {
  const osOrBrowser = Array.isArray(sock?.ws?.config?.browser)
    ? sock.ws.config.browser
    : Array.isArray(sock?.config?.browser)
    ? sock.config.browser
    : null;
  if (osOrBrowser && String(osOrBrowser[1] || '').toLowerCase().includes('android')) {
    return true;
  }
  return Boolean(sock?.__isAndroidCompanion);
}

function resolveContextOrLatestViewOnce(msg, chatId, remoteJidAlt) {
  const ctx = extractContextInfo(msg);
  if (ctx?.stanzaId) {
    return { ...ctx, remoteJid: chatId, remoteJidAlt };
  }
  // If user typed .vv without quoting a message, check if there is a recent view-once in this chat
  const latest =
    messageCacheBridge.getLatestViewOnceForChat(chatId) ||
    (remoteJidAlt ? messageCacheBridge.getLatestViewOnceForChat(remoteJidAlt) : null);
  if (latest?.msgId) {
    return {
      stanzaId: latest.msgId,
      quotedMessage: latest.message || { viewOnceMessageV2: { message: {} } },
      remoteJid: chatId,
      remoteJidAlt,
    };
  }
  return ctx ? { ...ctx, remoteJid: chatId, remoteJidAlt } : null;
}

async function resolveInspectedViewOnce(sock, ctx) {
  if (ctx?.stanzaId) {
    const preBuf =
      messageCacheBridge.getCachedViewOnceBuffer(ctx.stanzaId, ctx.remoteJid) ||
      (ctx.remoteJidAlt ? messageCacheBridge.getCachedViewOnceBuffer(ctx.stanzaId, ctx.remoteJidAlt) : null);
    if (preBuf) {
      return inspectFromPreDownloaded(preBuf);
    }
  }

  const quoted = ctx?.quotedMessage;
  let inspected = inspectViewOnceQuoted(quoted);

  if (ctx?.stanzaId && messageCacheBridge.isKnownViewOnceId(ctx.stanzaId)) {
    inspected.isViewOnce = true;
  }

  // Even if quotedMessage was stripped down to an empty stub / placeholder,
  // check cache + PDO before rejecting!
  if (
    (!inspected.isViewOnce ||
      !inspected.mediaNode ||
      (!inspected.mediaNode.url && !inspected.mediaNode.directPath)) &&
    ctx?.stanzaId
  ) {
    const cached =
      messageCacheBridge.getCachedMessage(ctx.stanzaId, ctx.remoteJid) ||
      (ctx.remoteJidAlt ? messageCacheBridge.getCachedMessage(ctx.stanzaId, ctx.remoteJidAlt) : null);
    if (cached?.message) {
      const fromCache = inspectViewOnceQuoted(cached.message);
      if (fromCache?.mediaNode || fromCache?.isViewOnce) {
        inspected = {
          ...fromCache,
          isViewOnce: Boolean(
            fromCache.isViewOnce ||
              inspected.isViewOnce ||
              Boolean(fromCache.mediaNode)
          ),
        };
      }
    }
  }

  // If user explicitly ran .vv on a quoted media message (image/video/ptv/audio) where
  // WhatsApp's quote preview omitted the viewOnce boolean, allow revealing it!
  if (
    !inspected.isViewOnce &&
    inspected.mediaNode &&
    (inspected.kind === 'image' || inspected.kind === 'video' || inspected.kind === 'audio')
  ) {
    inspected.isViewOnce = true;
  }

  // If still not identified as view-once or missing media node, try PDO recovery right now
  if ((!inspected.isViewOnce || !inspected.mediaNode) && ctx?.stanzaId) {
    const recovered = await tryRecoverMediaFromCacheOrPhone(sock, ctx);
    if (recovered) {
      return recovered;
    }
  }

  return inspected;
}

async function downloadViewOnceMedia(sock, ctx, inspected) {
  let activeInspected = inspected;

  if (
    activeInspected?.preDownloadedBuffer &&
    Buffer.isBuffer(activeInspected.preDownloadedBuffer) &&
    activeInspected.preDownloadedBuffer.length > 0
  ) {
    return { buffer: activeInspected.preDownloadedBuffer, inspected: activeInspected };
  }

  if (ctx?.stanzaId) {
    const preBuf =
      messageCacheBridge.getCachedViewOnceBuffer(ctx.stanzaId, ctx.remoteJid) ||
      (ctx.remoteJidAlt ? messageCacheBridge.getCachedViewOnceBuffer(ctx.stanzaId, ctx.remoteJidAlt) : null);
    if (preBuf && Buffer.isBuffer(preBuf.buffer) && preBuf.buffer.length > 0) {
      const fromPre = inspectFromPreDownloaded(preBuf);
      return { buffer: preBuf.buffer, inspected: fromPre };
    }
  }

  let { mediaNode, dlType, mediaKeyName } = activeInspected || {};

  if (!mediaNode || !dlType || (!mediaNode.url && !mediaNode.directPath)) {
    const recovered = await tryRecoverMediaFromCacheOrPhone(sock, ctx);
    if (recovered) {
      if (recovered.preDownloadedBuffer && Buffer.isBuffer(recovered.preDownloadedBuffer)) {
        return { buffer: recovered.preDownloadedBuffer, inspected: recovered };
      }
      activeInspected = recovered;
      mediaNode = recovered.mediaNode;
      dlType = recovered.dlType;
      mediaKeyName = recovered.mediaKeyName;
    }
  }

  if (!mediaNode || !dlType) {
    if (activeInspected?.isViewOnce) {
      const isAndroid = isAndroidCompanionSocket(sock);
      throw new Error(
        isAndroid
          ? 'WhatsApp did not deliver the media payload for this view-once message (it may have already been opened or sent before the bot connected).'
          : 'WhatsApp withheld this view-once media because this session is linked as a Web device (Pairing Code). To enable .vv / View-Once reveal, disconnect & re-link using QR Code (Android Companion mode).'
      );
    }
    throw new Error('Unsupported view-once message type.');
  }

  if (!mediaNode.url && !mediaNode.directPath) {
    const isAndroid = isAndroidCompanionSocket(sock);
    throw new Error(
      isAndroid
        ? 'WhatsApp stripped the view-once media link (it may have expired or been opened before delivery). Ask the sender to resend it.'
        : 'WhatsApp withheld this view-once media because this session is linked as a Web device (Pairing Code). To enable .vv / View-Once reveal, disconnect & re-link using QR Code (Android Companion mode).'
    );
  }

  const saveBufferToCache = (buf) => {
    if (ctx?.stanzaId && Buffer.isBuffer(buf) && buf.length > 0) {
      messageCacheBridge.cacheViewOnceBuffer({
        msgId: ctx.stanzaId,
        remoteJid: ctx.remoteJid || '',
        buffer: buf,
        kind: activeInspected.kind || 'image',
        dlType: dlType || 'image',
        mediaKeyName: mediaKeyName || 'imageMessage',
        mimetype: mediaNode?.mimetype || 'image/jpeg',
        caption: mediaNode?.caption || '',
        ptt: mediaNode?.ptt,
        fileName: mediaNode?.fileName,
        timestamp: Date.now(),
      });
    }
  };

  try {
    const stream = await downloadContentFromMessage(mediaNode, dlType);
    const buffer = await streamToBuffer(stream);
    if (!buffer || buffer.length === 0) {
      throw new Error('Empty view-once media stream');
    }
    saveBufferToCache(buffer);
    return { buffer, inspected: activeInspected };
  } catch (err) {
    // Fallback 1: check if background pre-downloader finished while we were trying
    if (ctx?.stanzaId) {
      const preBuf = messageCacheBridge.getCachedViewOnceBuffer(ctx.stanzaId, ctx.remoteJid);
      if (preBuf && Buffer.isBuffer(preBuf.buffer) && preBuf.buffer.length > 0) {
        return { buffer: preBuf.buffer, inspected: inspectFromPreDownloaded(preBuf) };
      }
    }

    // Fallback 2: try downloadMediaMessage if available
    if (typeof downloadMediaMessage === 'function' && mediaKeyName) {
      try {
        const fakeWebMsg = {
          key: {
            id: ctx?.stanzaId || `vo_${Date.now()}`,
            remoteJid: ctx?.remoteJid || '',
          },
          message: { [mediaKeyName]: mediaNode },
        };
        const buf2 = await downloadMediaMessage(
          fakeWebMsg,
          'buffer',
          {},
          sock?.updateMediaMessage ? { reuploadRequest: sock.updateMediaMessage } : undefined
        );
        if (Buffer.isBuffer(buf2) && buf2.length > 0) {
          saveBufferToCache(buf2);
          return { buffer: buf2, inspected: activeInspected };
        }
      } catch {}
    }

    // Fallback 3: Retry once via sock.updateMediaMessage if CDN link expired (404/410)
    const msgStr = String(err?.message || '');
    const status = err?.output?.statusCode || err?.statusCode || err?.status;
    if (
      sock &&
      typeof sock.updateMediaMessage === 'function' &&
      ctx?.stanzaId &&
      (status === 404 || status === 410 || status === 401 || /404|410|expired|empty/i.test(msgStr))
    ) {
      try {
        const botNum = normDigits(sock.user?.id);
        const botLidNum = normDigits(sock.user?.lid);
        const partNum = normDigits(ctx.participant);
        const isOwnSent = Boolean(partNum && (partNum === botNum || (botLidNum && partNum === botLidNum)));
        const wrappedMessage = activeInspected?.isViewOnce
          ? { viewOnceMessageV2: { message: { [mediaKeyName]: mediaNode } } }
          : { [mediaKeyName]: mediaNode };

        const refreshed = await sock.updateMediaMessage({
          key: {
            id: ctx.stanzaId,
            remoteJid: ctx.remoteJid || '',
            participant: ctx.participant || undefined,
            fromMe: isOwnSent,
          },
          message: wrappedMessage,
        });
        const refreshedInfo = inspectViewOnceQuoted(refreshed?.message || ctx.quotedMessage);
        if (refreshedInfo.mediaNode && (refreshedInfo.mediaNode.url || refreshedInfo.mediaNode.directPath)) {
          const stream2 = await downloadContentFromMessage(refreshedInfo.mediaNode, dlType);
          const buffer2 = await streamToBuffer(stream2);
          if (buffer2 && buffer2.length > 0) {
            saveBufferToCache(buffer2);
            return { buffer: buffer2, inspected: activeInspected };
          }
        }
      } catch {
        // fall through to original error
      }
    }
    throw err;
  }
}

function buildRevealedPayload(buffer, inspected) {
  const { kind, mediaKeyName, mediaNode } = inspected;
  const caption = mediaNode?.caption || '';

  if (kind === 'video') {
    const payload = {
      video: buffer,
      caption,
      mimetype: mediaNode?.mimetype || 'video/mp4',
      viewOnce: false,
    };
    if (mediaKeyName === 'ptvMessage') {
      payload.ptv = true;
    }
    return payload;
  }

  if (kind === 'image') {
    return {
      image: buffer,
      caption,
      mimetype: mediaNode?.mimetype || 'image/jpeg',
      viewOnce: false,
    };
  }

  if (kind === 'audio') {
    return {
      audio: buffer,
      ptt: mediaNode?.ptt !== undefined ? Boolean(mediaNode.ptt) : true,
      mimetype: mediaNode?.mimetype || 'audio/ogg; codecs=opus',
      viewOnce: false,
    };
  }

  if (kind === 'document') {
    return {
      document: buffer,
      mimetype: mediaNode?.mimetype || 'application/octet-stream',
      fileName: mediaNode?.fileName || 'viewonce_document',
      caption,
    };
  }

  if (kind === 'sticker') {
    return {
      sticker: buffer,
    };
  }

  throw new Error('Unsupported view-once media format.');
}

async function sendWithQuoteFallback(sock, jid, payload, quotedMsg) {
  if (!quotedMsg) {
    return await sock.sendMessage(jid, payload);
  }
  try {
    return await sock.sendMessage(jid, payload, { quoted: quotedMsg });
  } catch {
    return await sock.sendMessage(jid, payload);
  }
}

module.exports = {
  unwrapMessageContainers,
  extractContextInfo,
  resolveContextOrLatestViewOnce,
  inspectViewOnceQuoted,
  resolveInspectedViewOnce,
  downloadViewOnceMedia,
  buildRevealedPayload,
  sendWithQuoteFallback,
};

