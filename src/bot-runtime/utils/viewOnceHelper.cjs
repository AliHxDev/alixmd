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
  const jpegThumbnail = toBufferMaybe(node.jpegThumbnail || node.jpeg_thumbnail);
  return {
    ...node,
    ...(directPath ? { directPath } : {}),
    ...(url ? { url } : {}),
    ...(mediaKey ? { mediaKey } : {}),
    ...(jpegThumbnail ? { jpegThumbnail } : {}),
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

function stripDeviceJid(jid) {
  const s = String(jid || '').trim();
  return s ? s.replace(/:\d+@/, '@') : '';
}

async function buildCandidateMessageKeys(sock, ctx) {
  const stanzaId = ctx?.stanzaId;
  const remoteJid = stripDeviceJid(ctx?.remoteJid);
  const remoteJidAlt = stripDeviceJid(ctx?.remoteJidAlt);
  const quotedRemoteJid = stripDeviceJid(ctx?.quotedRemoteJid);
  if (!stanzaId) return [];

  const jidSet = new Set();
  if (remoteJid) jidSet.add(remoteJid);
  if (remoteJidAlt) jidSet.add(remoteJidAlt);
  if (quotedRemoteJid) jidSet.add(quotedRemoteJid);

  const lidMapping = sock?.signalRepository?.lidMapping;
  if (lidMapping) {
    for (const j of Array.from(jidSet)) {
      try {
        if (j.endsWith('@lid') && typeof lidMapping.getPNForLID === 'function') {
          const pn = stripDeviceJid(await lidMapping.getPNForLID(j));
          if (pn) jidSet.add(pn);
        } else if (j.endsWith('@s.whatsapp.net') && typeof lidMapping.getLIDForPN === 'function') {
          const lid = stripDeviceJid(await lidMapping.getLIDForPN(j));
          if (lid) jidSet.add(lid);
        }
      } catch {}
    }
  }

  const partSet = new Set();
  if (ctx?.participant) partSet.add(stripDeviceJid(ctx.participant));
  if (ctx?.participantAlt) partSet.add(stripDeviceJid(ctx.participantAlt));
  if (ctx?.msgParticipantAlt) partSet.add(stripDeviceJid(ctx.msgParticipantAlt));
  if (lidMapping && partSet.size > 0) {
    for (const p of Array.from(partSet)) {
      try {
        if (p.endsWith('@lid') && typeof lidMapping.getPNForLID === 'function') {
          const pn = stripDeviceJid(await lidMapping.getPNForLID(p));
          if (pn) partSet.add(pn);
        } else if (p.endsWith('@s.whatsapp.net') && typeof lidMapping.getLIDForPN === 'function') {
          const lid = stripDeviceJid(await lidMapping.getLIDForPN(p));
          if (lid) partSet.add(lid);
        }
      } catch {}
    }
  }

  const botNum = normDigits(sock?.user?.id || sock?.authState?.creds?.me?.id);
  const botLidNum = normDigits(sock?.user?.lid || sock?.authState?.creds?.me?.lid);
  const partNums = Array.from(partSet).map((p) => normDigits(p)).filter(Boolean);
  const isLikelyOwnSent =
    typeof ctx?.fromMe === 'boolean'
      ? ctx.fromMe
      : partNums.some((pn) => (botNum && pn === botNum) || (botLidNum && pn === botLidNum));
  const fromMeOrder = isLikelyOwnSent ? [true, false] : [false, true];

  const candidateKeys = [];
  const seen = new Set();

  // First pass: for 1:1 DMs, add ALL non-participant keys (across all LID/PN JIDs and fromMe flags)
  // BEFORE any participant-bearing variants so pnChat/lidChat keys are never pushed past slice caps!
  // For groups, add participant keys covering both LID & PN participant identities first.
  for (const rJid of jidSet) {
    const isGroup = rJid.endsWith('@g.us');
    for (const fromMe of fromMeOrder) {
      if (isGroup && partSet.size > 0) {
        for (const part of partSet) {
          const sig = `${rJid}|${fromMe}|${part}|${stanzaId}`;
          if (!seen.has(sig)) {
            seen.add(sig);
            candidateKeys.push({
              remoteJid: rJid,
              fromMe,
              id: stanzaId,
              participant: part,
            });
          }
        }
      } else {
        const sig = `${rJid}|${fromMe}||${stanzaId}`;
        if (!seen.has(sig)) {
          seen.add(sig);
          candidateKeys.push({
            remoteJid: rJid,
            fromMe,
            id: stanzaId,
          });
        }
      }
    }
  }

  // Second pass: add participant-bearing variants for 1:1 DMs (and bare group fallback if partSet was non-empty)
  for (const rJid of jidSet) {
    const isGroup = rJid.endsWith('@g.us');
    for (const fromMe of fromMeOrder) {
      if (!isGroup && partSet.size > 0) {
        for (const part of partSet) {
          const sigP = `${rJid}|${fromMe}|${part}|${stanzaId}`;
          if (!seen.has(sigP)) {
            seen.add(sigP);
            candidateKeys.push({
              remoteJid: rJid,
              fromMe,
              id: stanzaId,
              participant: part,
            });
          }
        }
      } else if (isGroup) {
        const sig = `${rJid}|${fromMe}||${stanzaId}`;
        if (!seen.has(sig)) {
          seen.add(sig);
          candidateKeys.push({
            remoteJid: rJid,
            fromMe,
            id: stanzaId,
          });
        }
      }
    }
  }

  return candidateKeys;
}

function hasValidThumb(node) {
  const thumb = toBufferMaybe(node?.jpegThumbnail || node?.jpeg_thumbnail);
  return Boolean(Buffer.isBuffer(thumb) && thumb.length >= 32);
}

async function tryRecoverMediaFromCacheOrPhone(sock, ctx) {
  const stanzaId = ctx?.stanzaId;
  const remoteJid = ctx?.remoteJid;
  const remoteJidAlt = ctx?.remoteJidAlt;
  const quotedRemoteJid = ctx?.quotedRemoteJid;
  if (!stanzaId) return null;

  let bestPartial = null;
  const inspectCacheState = () => {
    const preBuf =
      messageCacheBridge.getCachedViewOnceBuffer(stanzaId, remoteJid) ||
      (remoteJidAlt ? messageCacheBridge.getCachedViewOnceBuffer(stanzaId, remoteJidAlt) : null) ||
      (quotedRemoteJid ? messageCacheBridge.getCachedViewOnceBuffer(stanzaId, quotedRemoteJid) : null);
    if (preBuf) {
      return { ready: inspectFromPreDownloaded(preBuf), partial: null };
    }

    const cached =
      messageCacheBridge.getCachedMessage(stanzaId, remoteJid) ||
      (remoteJidAlt ? messageCacheBridge.getCachedMessage(stanzaId, remoteJidAlt) : null) ||
      (quotedRemoteJid ? messageCacheBridge.getCachedMessage(stanzaId, quotedRemoteJid) : null);
    if (cached?.message) {
      const info = inspectViewOnceQuoted(cached.message);
      if (info?.mediaNode) {
        const normalized = { ...info, isViewOnce: true };
        if (info.mediaNode.url || info.mediaNode.directPath) {
          return { ready: normalized, partial: null };
        }
        if (info.mediaNode.mediaKey || hasValidThumb(info.mediaNode)) {
          return { ready: null, partial: normalized };
        }
      }
    }
    return { ready: null, partial: null };
  };

  const immediate = inspectCacheState();
  if (immediate.ready) return immediate.ready;
  if (immediate.partial) bestPartial = immediate.partial;

  if (ctx.__pdoTried) {
    return bestPartial;
  }
  ctx.__pdoTried = true;

  if (sock && (remoteJid || remoteJidAlt || quotedRemoteJid)) {
    const candidateKeys = await buildCandidateMessageKeys(sock, ctx);
    const primaryKey = candidateKeys[0] || {
      remoteJid: remoteJid || remoteJidAlt || quotedRemoteJid,
      fromMe: false,
      id: stanzaId,
    };

    // If a cached/partial entry already has a mediaKey, attempt mediaretry recovery first before blocking on full PDO timeout
    if (bestPartial?.mediaNode?.mediaKey) {
      const retried = await tryMediaRetryRecovery(
        sock,
        ctx,
        bestPartial,
        bestPartial.mediaNode,
        bestPartial.mediaKeyName
      );
      if (retried && (retried.url || retried.directPath)) {
        return { ...bestPartial, mediaNode: retried };
      }
    }

    const hasDirectPdo = typeof sock.sendPeerDataOperationMessage === 'function';
    const hasPdo =
      hasDirectPdo ||
      typeof sock.requestPlaceholderResend === 'function' ||
      typeof sock.fetchMessageHistory === 'function';

    if (hasPdo) {
      try {
        if (hasDirectPdo && candidateKeys.length > 0) {
          // Immediately dispatch a single multi-key PDO batch covering both @lid & @s.whatsapp.net
          // and both fromMe:false & fromMe:true (bypasses Baileys' 2000ms delay & 8s single-key lock!)
          void sock
            .sendPeerDataOperationMessage({
              placeholderMessageResendRequest: candidateKeys.slice(0, 8).map((k) => ({ messageKey: k })),
              peerDataOperationRequestType: 4, // PLACEHOLDER_MESSAGE_RESEND
            })
            .catch((err) => {
              console.warn('[ViewOncePDO] sendPeerDataOperationMessage error:', err?.message || err);
            });
        }
        if (typeof sock.requestPlaceholderResend === 'function') {
          void sock.requestPlaceholderResend(primaryKey, { key: primaryKey }).catch((err) => {
            console.warn('[ViewOncePDO] requestPlaceholderResend error:', err?.message || err);
          });
        }
        if (typeof sock.fetchMessageHistory === 'function') {
          // WhatsApp's HISTORY_SYNC_ON_DEMAND returns the `count` messages OLDER than `oldestMsgKey`.
          // Anchor on the `.vv` trigger message itself (which is newer than the View-Once) first
          // so the primary phone sends back the View-Once message directly!
          const seenHistReq = new Set();
          const histRequests = [];
          const rawTriggerTs = Number(ctx?.triggerTimestamp || 0);
          const triggerTsMs =
            rawTriggerTs > 1_000_000_000_000
              ? rawTriggerTs
              : rawTriggerTs > 0
              ? rawTriggerTs * 1000
              : Date.now();
          const triggerId = ctx?.triggerMsgKey?.id;
          const triggerFromMe = Boolean(ctx?.triggerMsgKey?.fromMe);
          const uniqueChatJids = Array.from(
            new Set(candidateKeys.map((k) => stripDeviceJid(k?.remoteJid)).filter(Boolean))
          );

          if (triggerId) {
            for (const chatJid of uniqueChatJids.slice(0, 2)) {
              const sig = `${chatJid}|${triggerId}`;
              if (!seenHistReq.has(sig)) {
                seenHistReq.add(sig);
                histRequests.push({
                  count: 15,
                  key: { remoteJid: chatJid, fromMe: triggerFromMe, id: triggerId },
                  tsMs: triggerTsMs,
                });
              }
            }
          }
          for (const k of candidateKeys) {
            const chatJid = stripDeviceJid(k?.remoteJid);
            if (!chatJid) continue;
            const sig = `${chatJid}|${k.id}`;
            if (!seenHistReq.has(sig)) {
              seenHistReq.add(sig);
              histRequests.push({
                count: 10,
                key: { ...k, remoteJid: chatJid },
                tsMs: Date.now() + 2000,
              });
              if (histRequests.length >= 4) break;
            }
          }
          for (const reqItem of histRequests) {
            void sock.fetchMessageHistory(reqItem.count, reqItem.key, reqItem.tsMs).catch((err) => {
              console.warn('[ViewOnceHistory] fetchMessageHistory error:', err?.message || err);
            });
          }
        }
      } catch (err) {
        console.warn('[ViewOncePDO] dispatch error:', err?.message || err);
      }

      const startTime = Date.now();
      const deadline = startTime + 6500;
      let retriedDirectPdo = false;
      let triedMediaRetryOnPartial = false;
      while (Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 220));
        const state = inspectCacheState();
        if (state.ready) return state.ready;
        if (state.partial) {
          if (!bestPartial || (state.partial.mediaNode?.mediaKey && !bestPartial.mediaNode?.mediaKey)) {
            bestPartial = state.partial;
          }
          if (!triedMediaRetryOnPartial && bestPartial?.mediaNode?.mediaKey) {
            triedMediaRetryOnPartial = true;
            const retried = await tryMediaRetryRecovery(
              sock,
              ctx,
              bestPartial,
              bestPartial.mediaNode,
              bestPartial.mediaKeyName
            );
            if (retried && (retried.url || retried.directPath)) {
              return { ...bestPartial, mediaNode: retried };
            }
          }
        }

        if (!retriedDirectPdo && hasDirectPdo && Date.now() - startTime > 2400 && candidateKeys.length > 0) {
          retriedDirectPdo = true;
          try {
            void sock
              .sendPeerDataOperationMessage({
                placeholderMessageResendRequest: candidateKeys.slice(0, 8).map((k) => ({ messageKey: k })),
                peerDataOperationRequestType: 4,
              })
              .catch(() => {});
          } catch {}
        }
      }
    }
  }

  return bestPartial;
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
  const msgParticipantAlt = msg?.key?.participantAlt;
  const triggerMsgKey = msg?.key
    ? {
        remoteJid: stripDeviceJid(msg.key.remoteJid || chatId),
        fromMe: Boolean(msg.key.fromMe),
        id: msg.key.id,
        ...(msg.key.participant ? { participant: stripDeviceJid(msg.key.participant) } : {}),
      }
    : undefined;
  const triggerTimestamp = msg?.messageTimestamp;
  if (ctx?.stanzaId) {
    const cached =
      messageCacheBridge.getCachedMessage(ctx.stanzaId, chatId) ||
      (remoteJidAlt ? messageCacheBridge.getCachedMessage(ctx.stanzaId, remoteJidAlt) : null) ||
      (ctx.remoteJid ? messageCacheBridge.getCachedMessage(ctx.stanzaId, ctx.remoteJid) : null);
    const latest =
      messageCacheBridge.getLatestViewOnceForChat(chatId) ||
      (remoteJidAlt ? messageCacheBridge.getLatestViewOnceForChat(remoteJidAlt) : null);
    const matchingLatest = latest?.msgId === ctx.stanzaId ? latest : null;
    const cachedKey = cached?.key || {};
    const effectiveFromMe =
      typeof ctx.fromMe === 'boolean'
        ? ctx.fromMe
        : typeof cachedKey.fromMe === 'boolean'
        ? cachedKey.fromMe
        : typeof matchingLatest?.fromMe === 'boolean'
        ? matchingLatest.fromMe
        : undefined;
    const effectiveRemoteAlt =
      remoteJidAlt || cachedKey.remoteJidAlt || matchingLatest?.remoteJidAlt || undefined;
    const effectiveParticipant =
      ctx.participant || cachedKey.participant || matchingLatest?.participant || undefined;
    const effectiveParticipantAlt =
      ctx.participantAlt || cachedKey.participantAlt || matchingLatest?.participantAlt || undefined;

    return {
      ...ctx,
      quotedRemoteJid: ctx.remoteJid || cachedKey.remoteJid || matchingLatest?.remoteJid,
      remoteJid: chatId,
      ...(triggerMsgKey ? { triggerMsgKey } : {}),
      ...(triggerTimestamp ? { triggerTimestamp } : {}),
      ...(effectiveRemoteAlt ? { remoteJidAlt: effectiveRemoteAlt } : {}),
      ...(effectiveParticipant ? { participant: effectiveParticipant } : {}),
      ...(effectiveParticipantAlt ? { participantAlt: effectiveParticipantAlt } : {}),
      ...(msgParticipantAlt ? { msgParticipantAlt } : {}),
      ...(typeof effectiveFromMe === 'boolean' ? { fromMe: effectiveFromMe } : {}),
    };
  }
  // If user typed .vv without quoting a message, check if there is a recent view-once in this chat
  const latest =
    messageCacheBridge.getLatestViewOnceForChat(chatId) ||
    (remoteJidAlt ? messageCacheBridge.getLatestViewOnceForChat(remoteJidAlt) : null);
  if (latest?.msgId) {
    return {
      stanzaId: latest.msgId,
      quotedMessage: latest.message || { viewOnceMessageV2: { message: {} } },
      quotedRemoteJid: latest.remoteJid,
      remoteJid: chatId,
      remoteJidAlt: remoteJidAlt || latest.remoteJidAlt,
      ...(triggerMsgKey ? { triggerMsgKey } : {}),
      ...(triggerTimestamp ? { triggerTimestamp } : {}),
      ...(latest.participant ? { participant: latest.participant } : {}),
      ...(latest.participantAlt ? { participantAlt: latest.participantAlt } : {}),
      ...(msgParticipantAlt ? { msgParticipantAlt } : {}),
      ...(typeof latest.fromMe === 'boolean' ? { fromMe: latest.fromMe } : {}),
    };
  }
  return ctx
    ? {
        ...ctx,
        quotedRemoteJid: ctx.remoteJid,
        remoteJid: chatId,
        remoteJidAlt,
        ...(triggerMsgKey ? { triggerMsgKey } : {}),
        ...(triggerTimestamp ? { triggerTimestamp } : {}),
        ...(msgParticipantAlt ? { msgParticipantAlt } : {}),
      }
    : null;
}

async function resolveInspectedViewOnce(sock, ctx) {
  if (ctx?.stanzaId) {
    const preBuf =
      messageCacheBridge.getCachedViewOnceBuffer(ctx.stanzaId, ctx.remoteJid) ||
      (ctx.remoteJidAlt ? messageCacheBridge.getCachedViewOnceBuffer(ctx.stanzaId, ctx.remoteJidAlt) : null) ||
      (ctx.quotedRemoteJid ? messageCacheBridge.getCachedViewOnceBuffer(ctx.stanzaId, ctx.quotedRemoteJid) : null);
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
      (ctx.remoteJidAlt ? messageCacheBridge.getCachedMessage(ctx.stanzaId, ctx.remoteJidAlt) : null) ||
      (ctx.quotedRemoteJid ? messageCacheBridge.getCachedMessage(ctx.stanzaId, ctx.quotedRemoteJid) : null);
    if (cached?.message) {
      const fromCache = inspectViewOnceQuoted(cached.message);
      if (fromCache?.mediaNode || fromCache?.isViewOnce) {
        // Merge so we keep jpegThumbnail or mediaKey from quotedMessage if cache didn't have url/directPath
        const mergedMediaNode =
          fromCache.mediaNode && inspected.mediaNode
            ? { ...inspected.mediaNode, ...fromCache.mediaNode }
            : fromCache.mediaNode || inspected.mediaNode;
        inspected = {
          ...inspected,
          ...fromCache,
          mediaNode: mergedMediaNode,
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

async function tryMediaRetryRecovery(sock, ctx, activeInspected, mediaNode, mediaKeyName) {
  if (
    !sock ||
    typeof sock.updateMediaMessage !== 'function' ||
    !ctx?.stanzaId ||
    !mediaNode?.mediaKey ||
    !mediaKeyName
  ) {
    return null;
  }

  const candidateKeys = await buildCandidateMessageKeys(sock, ctx);
  const keysToTry =
    candidateKeys.length > 0
      ? candidateKeys.slice(0, 8)
      : [
          {
            id: ctx.stanzaId,
            remoteJid: ctx.remoteJid || ctx.remoteJidAlt || '',
            participant: ctx.participant || undefined,
            fromMe: false,
          },
        ];

  // Baileys' assertMediaContent does not recognize ptvMessage directly — map to videoMessage for mediaretry
  const retryKeyName = mediaKeyName === 'ptvMessage' ? 'videoMessage' : mediaKeyName;
  const retryDeadline = Date.now() + 7500;

  for (const key of keysToTry) {
    if (Date.now() >= retryDeadline) break;
    try {
      const cloneNode = { ...mediaNode };
      const wrappedMessage = activeInspected?.isViewOnce
        ? { viewOnceMessageV2: { message: { [retryKeyName]: cloneNode } } }
        : { [retryKeyName]: cloneNode };

      const remainingMs = Math.max(800, Math.min(2500, retryDeadline - Date.now()));
      const refreshed = await Promise.race([
        sock.updateMediaMessage({
          key,
          message: wrappedMessage,
        }),
        new Promise((_, reject) => setTimeout(() => reject(new Error('mediaretry timeout')), remainingMs)),
      ]);
      const refreshedInfo = inspectViewOnceQuoted(refreshed?.message || wrappedMessage);
      if (refreshedInfo?.mediaNode && (refreshedInfo.mediaNode.url || refreshedInfo.mediaNode.directPath)) {
        return {
          ...mediaNode,
          ...refreshedInfo.mediaNode,
          mediaKey: refreshedInfo.mediaNode.mediaKey || mediaNode.mediaKey,
        };
      }
    } catch {
      // try next candidate key
    }
  }
  return null;
}

async function extractThumbnailFallbackBuffer(mediaNode, quotedMessage) {
  let thumb = toBufferMaybe(mediaNode?.jpegThumbnail || mediaNode?.jpeg_thumbnail);
  if ((!Buffer.isBuffer(thumb) || thumb.length === 0) && quotedMessage) {
    const { unwrapped } = unwrapMessageContainers(quotedMessage);
    for (const spec of MEDIA_PRIORITY) {
      const candidate = unwrapped?.[spec.key] || quotedMessage?.[spec.key];
      const t = toBufferMaybe(candidate?.jpegThumbnail || candidate?.jpeg_thumbnail);
      if (Buffer.isBuffer(t) && t.length > 0) {
        thumb = t;
        break;
      }
    }
  }
  if (!Buffer.isBuffer(thumb) || thumb.length < 32) {
    return null;
  }
  try {
    const sharp = require('sharp');
    const enhanced = await sharp(thumb)
      .resize({ width: 1080, withoutEnlargement: false, kernel: 'lanczos3' })
      .sharpen()
      .jpeg({ quality: 92 })
      .toBuffer();
    if (Buffer.isBuffer(enhanced) && enhanced.length > 0) {
      return enhanced;
    }
  } catch {}
  return thumb;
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
      (ctx.remoteJidAlt ? messageCacheBridge.getCachedViewOnceBuffer(ctx.stanzaId, ctx.remoteJidAlt) : null) ||
      (ctx.quotedRemoteJid ? messageCacheBridge.getCachedViewOnceBuffer(ctx.stanzaId, ctx.quotedRemoteJid) : null);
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
      activeInspected = {
        ...activeInspected,
        ...recovered,
        mediaNode:
          mediaNode && recovered.mediaNode
            ? { ...mediaNode, ...recovered.mediaNode }
            : recovered.mediaNode || mediaNode,
      };
      mediaNode = activeInspected.mediaNode;
      dlType = activeInspected.dlType;
      mediaKeyName = activeInspected.mediaKeyName;
    }
  }

  const saveBufferToCache = (buf, overrideKind, overrideMimetype) => {
    if (ctx?.stanzaId && Buffer.isBuffer(buf) && buf.length > 0) {
      messageCacheBridge.cacheViewOnceBuffer({
        msgId: ctx.stanzaId,
        remoteJid: ctx.remoteJid || '',
        buffer: buf,
        kind: overrideKind || activeInspected?.kind || 'image',
        dlType: dlType || 'image',
        mediaKeyName: mediaKeyName || 'imageMessage',
        mimetype: overrideMimetype || mediaNode?.mimetype || 'image/jpeg',
        caption: mediaNode?.caption || '',
        ptt: mediaNode?.ptt,
        fileName: mediaNode?.fileName,
        timestamp: Date.now(),
      });
    }
  };

  // If url & directPath are still missing, try WhatsApp's <receipt type="mediaretry"> protocol via sock.updateMediaMessage
  // whenever mediaKey is available on mediaNode!
  if (mediaNode && dlType && !mediaNode.url && !mediaNode.directPath && mediaNode.mediaKey) {
    const retriedNode = await tryMediaRetryRecovery(sock, ctx, activeInspected, mediaNode, mediaKeyName);
    if (retriedNode && (retriedNode.url || retriedNode.directPath)) {
      mediaNode = retriedNode;
      activeInspected = { ...activeInspected, mediaNode };
    }
  }

  if (!mediaNode || !dlType) {
    const thumbBuf = await extractThumbnailFallbackBuffer(mediaNode, ctx?.quotedMessage);
    if (thumbBuf) {
      const fallbackInspected = {
        isViewOnce: true,
        mediaKeyName: 'imageMessage',
        dlType: 'image',
        kind: 'image',
        mediaNode: {
          ...(mediaNode || {}),
          mimetype: 'image/jpeg',
        },
      };
      saveBufferToCache(thumbBuf, 'image', 'image/jpeg');
      return { buffer: thumbBuf, inspected: fallbackInspected };
    }
    if (activeInspected?.isViewOnce) {
      const isAndroid = isAndroidCompanionSocket(sock);
      throw new Error(
        isAndroid
          ? 'WhatsApp did not deliver the media payload for this view-once message (it may have already been opened or sent before the bot connected).'
          : 'WhatsApp did not deliver this view-once media to your Chrome Web linked session (already opened on phone or withheld by primary device). Keep the view-once unopened before replying .vv, or link via QR Code Android mode on regular WhatsApp.'
      );
    }
    throw new Error('Unsupported view-once message type.');
  }

  if (!mediaNode.url && !mediaNode.directPath) {
    // If WhatsApp withheld url/directPath on a Web session, reveal using embedded jpegThumbnail if present!
    const thumbBuf = await extractThumbnailFallbackBuffer(mediaNode, ctx?.quotedMessage);
    if (thumbBuf) {
      const fallbackInspected = {
        ...activeInspected,
        isViewOnce: true,
        mediaKeyName: 'imageMessage',
        dlType: 'image',
        kind: 'image',
        mediaNode: {
          ...mediaNode,
          mimetype: 'image/jpeg',
        },
      };
      saveBufferToCache(thumbBuf, 'image', 'image/jpeg');
      return { buffer: thumbBuf, inspected: fallbackInspected };
    }

    const isAndroid = isAndroidCompanionSocket(sock);
    throw new Error(
      isAndroid
        ? 'WhatsApp stripped the view-once media link (it may have expired or been opened before delivery). Ask the sender to resend it.'
        : 'WhatsApp did not deliver this view-once media to your Chrome Web linked session (already opened on phone or withheld by primary device). Keep the view-once unopened before replying .vv, or link via QR Code Android mode on regular WhatsApp.'
    );
  }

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

    // Fallback 2: try downloadMediaMessage if available (normalize ptvMessage -> videoMessage for Baileys assertMediaContent)
    if (typeof downloadMediaMessage === 'function' && mediaKeyName) {
      try {
        const dlKeyName = mediaKeyName === 'ptvMessage' ? 'videoMessage' : mediaKeyName;
        const fakeWebMsg = {
          key: {
            id: ctx?.stanzaId || `vo_${Date.now()}`,
            remoteJid: stripDeviceJid(ctx?.remoteJid || ''),
          },
          message: { [dlKeyName]: mediaNode },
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

    // Fallback 3: Retry once via tryMediaRetryRecovery if CDN link expired (404/410)
    const msgStr = String(err?.message || '');
    const status = err?.output?.statusCode || err?.statusCode || err?.status;
    if (
      status === 404 ||
      status === 410 ||
      status === 401 ||
      /404|410|expired|empty/i.test(msgStr)
    ) {
      try {
        const refreshedNode = await tryMediaRetryRecovery(sock, ctx, activeInspected, mediaNode, mediaKeyName);
        if (refreshedNode && (refreshedNode.url || refreshedNode.directPath)) {
          const stream2 = await downloadContentFromMessage(refreshedNode, dlType);
          const buffer2 = await streamToBuffer(stream2);
          if (buffer2 && buffer2.length > 0) {
            saveBufferToCache(buffer2);
            return { buffer: buffer2, inspected: activeInspected };
          }
        }
      } catch {}
    }

    // Fallback 4: If download failed completely, still reveal from jpegThumbnail if available
    const thumbBuf = await extractThumbnailFallbackBuffer(mediaNode, ctx?.quotedMessage);
    if (thumbBuf) {
      const fallbackInspected = {
        ...activeInspected,
        isViewOnce: true,
        mediaKeyName: 'imageMessage',
        dlType: 'image',
        kind: 'image',
        mediaNode: {
          ...mediaNode,
          mimetype: 'image/jpeg',
        },
      };
      saveBufferToCache(thumbBuf, 'image', 'image/jpeg');
      return { buffer: thumbBuf, inspected: fallbackInspected };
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

