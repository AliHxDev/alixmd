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

function enrichQuotedMessageFromCache(quotedMsg, stanzaId, remoteJid) {
  try {
    if (cacheApi && typeof cacheApi.enrichQuotedMessageFromCache === 'function') {
      return cacheApi.enrichQuotedMessageFromCache(quotedMsg, stanzaId, remoteJid);
    }
  } catch {}
  return quotedMsg;
}

module.exports = {
  setMessageCacheApi,
  getCachedMessage,
  enrichQuotedMessageFromCache,
};
