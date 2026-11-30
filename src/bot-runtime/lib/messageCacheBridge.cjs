let cacheApi = null;

function setMessageCacheApi(api) {
  cacheApi = api;
}

function getCachedMessage(msgId, remoteJid) {
  try {
    if (cacheApi && typeof cacheApi.getCachedMessage === 'function') {
      return cacheApi.getCachedMessage(msgId, remoteJid);
    }
  } catch {}
  return null;
}

function enrichQuotedMessageFromCache(quotedMsg, stanzaId, remoteJid, remoteJidAlt) {
  try {
    if (cacheApi && typeof cacheApi.enrichQuotedMessageFromCache === 'function') {
      return cacheApi.enrichQuotedMessageFromCache(quotedMsg, stanzaId, remoteJid, remoteJidAlt);
    }
  } catch {}
  return quotedMsg;
}

function getCachedViewOnceBuffer(msgId, remoteJid) {
  try {
    if (cacheApi && typeof cacheApi.getCachedViewOnceBuffer === 'function') {
      return cacheApi.getCachedViewOnceBuffer(msgId, remoteJid);
    }
  } catch {}
  return null;
}

function cacheViewOnceBuffer(entry) {
  try {
    if (cacheApi && typeof cacheApi.cacheViewOnceBuffer === 'function') {
      cacheApi.cacheViewOnceBuffer(entry);
    }
  } catch {}
}

function getLatestViewOnceForChat(remoteJid, maxAgeMs) {
  try {
    if (cacheApi && typeof cacheApi.getLatestViewOnceForChat === 'function') {
      return cacheApi.getLatestViewOnceForChat(remoteJid, maxAgeMs);
    }
  } catch {}
  return null;
}

function isKnownViewOnceId(msgId) {
  try {
    if (cacheApi && typeof cacheApi.isKnownViewOnceId === 'function') {
      return Boolean(cacheApi.isKnownViewOnceId(msgId));
    }
  } catch {}
  return false;
}

function markKnownViewOnceMessage(msgId, remoteJid, meta) {
  try {
    if (cacheApi && typeof cacheApi.markKnownViewOnceMessage === 'function') {
      cacheApi.markKnownViewOnceMessage(msgId, remoteJid, meta);
    }
  } catch {}
}

module.exports = {
  setMessageCacheApi,
  getCachedMessage,
  enrichQuotedMessageFromCache,
  getCachedViewOnceBuffer,
  cacheViewOnceBuffer,
  getLatestViewOnceForChat,
  isKnownViewOnceId,
  markKnownViewOnceMessage,
};

