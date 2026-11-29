const { downloadContentFromMessage } = require('../lib/baileysBridge.cjs');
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
    let stepped = false;
    for (const k of WRAPPER_KEYS) {
      if (curr[k]?.message && typeof curr[k].message === 'object') {
        if (k.toLowerCase().includes('viewonce')) {
          hasViewOnceWrapper = true;
        }
        curr = curr[k].message;
        stepped = true;
        break;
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
  if (Buffer.isBuffer(val) || val instanceof Uint8Array) return val;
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
      const isVO = Boolean(hasViewOnceWrapper || quotedMsg.viewOnce || rawNode.viewOnce);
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
    chunks.push(chunk);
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
    const cached =
      messageCacheBridge.getCachedMessage(stanzaId, remoteJid) ||
      (remoteJidAlt ? messageCacheBridge.getCachedMessage(stanzaId, remoteJidAlt) : null);
    if (cached?.message) {
      const info = inspectViewOnceQuoted(cached.message);
      if (info?.mediaNode && (info.mediaNode.url || info.mediaNode.directPath)) {
        return info;
      }
    }
    return null;
  };

  const immediate = checkCache();
  if (immediate) return immediate;

  if (sock && typeof sock.requestPlaceholderResend === 'function' && (remoteJid || remoteJidAlt)) {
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

    try {
      void sock.requestPlaceholderResend(msgKey).catch(() => {});
    } catch {}

    // Baileys delays 2s internally before sending PDO request, then awaits primary phone reply
    const deadline = Date.now() + 7500;
    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 300));
      const recovered = checkCache();
      if (recovered) return recovered;
    }
  }

  return null;
}

function isAndroidCompanionSocket(sock) {
  const browser = sock?.authState?.creds ? undefined : undefined;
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

async function resolveInspectedViewOnce(sock, ctx) {
  const quoted = ctx?.quotedMessage;
  let inspected = inspectViewOnceQuoted(quoted);

  // Even if quotedMessage was stripped down to an empty stub / placeholder,
  // check cache + PDO before rejecting!
  if ((!inspected.isViewOnce || !inspected.mediaNode || (!inspected.mediaNode.url && !inspected.mediaNode.directPath)) && ctx?.stanzaId) {
    const cached =
      messageCacheBridge.getCachedMessage(ctx.stanzaId, ctx.remoteJid) ||
      (ctx.remoteJidAlt ? messageCacheBridge.getCachedMessage(ctx.stanzaId, ctx.remoteJidAlt) : null);
    if (cached?.message) {
      const fromCache = inspectViewOnceQuoted(cached.message);
      if (fromCache?.mediaNode) {
        inspected = {
          ...fromCache,
          isViewOnce: Boolean(fromCache.isViewOnce || inspected.isViewOnce),
        };
      }
    }
  }

  return inspected;
}

async function downloadViewOnceMedia(sock, ctx, inspected) {
  let activeInspected = inspected;
  let { mediaNode, dlType, mediaKeyName } = activeInspected || {};

  if (!mediaNode || !dlType || (!mediaNode.url && !mediaNode.directPath)) {
    const recovered = await tryRecoverMediaFromCacheOrPhone(sock, ctx);
    if (recovered) {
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

  try {
    const stream = await downloadContentFromMessage(mediaNode, dlType);
    return { buffer: await streamToBuffer(stream), inspected: activeInspected };
  } catch (err) {
    // Retry once via sock.updateMediaMessage if CDN link expired (404/410)
    const msgStr = String(err?.message || '');
    const status = err?.output?.statusCode || err?.statusCode || err?.status;
    if (
      sock &&
      typeof sock.updateMediaMessage === 'function' &&
      ctx?.stanzaId &&
      (status === 404 || status === 410 || status === 401 || /404|410|expired/i.test(msgStr))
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
          return { buffer: await streamToBuffer(stream2), inspected: activeInspected };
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
    };
  }

  if (kind === 'audio') {
    return {
      audio: buffer,
      ptt: mediaNode?.ptt !== undefined ? Boolean(mediaNode.ptt) : true,
      mimetype: mediaNode?.mimetype || 'audio/ogg; codecs=opus',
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

module.exports = {
  unwrapMessageContainers,
  extractContextInfo,
  inspectViewOnceQuoted,
  resolveInspectedViewOnce,
  downloadViewOnceMedia,
  buildRevealedPayload,
};
