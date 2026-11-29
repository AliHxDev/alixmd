function unwrapIncomingMessage(raw) {
  let m = raw;
  for (let i = 0; i < 8 && m && typeof m === 'object'; i++) {
    if (m.ephemeralMessage?.message) m = m.ephemeralMessage.message;
    else if (m.deviceSentMessage?.message) m = m.deviceSentMessage.message;
    else if (m.futureProofMessage?.message) m = m.futureProofMessage.message;
    else if (m.viewOnceMessage?.message) m = m.viewOnceMessage.message;
    else if (m.viewOnceMessageV2?.message) m = m.viewOnceMessageV2.message;
    else if (m.viewOnceMessageV2Extension?.message) m = m.viewOnceMessageV2Extension.message;
    else if (m.documentWithCaptionMessage?.message) m = m.documentWithCaptionMessage.message;
    else if (m.editedMessage?.message) m = m.editedMessage.message;
    else if (m.associatedChildMessage?.message) m = m.associatedChildMessage.message;
    else if (m.botInvokeMessage?.message) m = m.botInvokeMessage.message;
    else break;
  }
  return m;
}

function normalizeBareJid(jid) {
  const s = String(jid || '').trim();
  if (!s) return '';
  const atIdx = s.indexOf('@');
  if (atIdx === -1) return s;
  const user = s.slice(0, atIdx).split(':')[0];
  const server = s.slice(atIdx + 1);
  return `${user}@${server}`;
}

function collectKnownChatIds(keyOrJid, sock) {
  const set = new Set();
  const add = (val) => {
    const bare = normalizeBareJid(val);
    if (bare) set.add(bare);
  };
  if (typeof keyOrJid === 'string') {
    add(keyOrJid);
  } else if (keyOrJid && typeof keyOrJid === 'object') {
    add(keyOrJid.remoteJid);
    add(keyOrJid.remoteJidAlt);
  }
  const botId = normalizeBareJid(sock?.user?.id);
  const botLid = normalizeBareJid(sock?.user?.lid);
  if (botId && botLid && (set.has(botId) || set.has(botLid))) {
    set.add(botId);
    set.add(botLid);
  }
  return set;
}

function isSameChatJid(incomingKey, expectedFrom, sock) {
  if (!incomingKey || !expectedFrom) return false;
  const expectedSet = collectKnownChatIds(expectedFrom, sock);
  const incomingSet = collectKnownChatIds(incomingKey, sock);
  for (const id of expectedSet) {
    if (incomingSet.has(id)) return true;
  }
  return false;
}

function extractSelectionCandidates(rawMessage) {
  const m = unwrapIncomingMessage(rawMessage);
  if (!m || typeof m !== 'object') return [];

  const candidates = [];
  const pushVal = (v) => {
    if (typeof v === 'string' && v.trim()) candidates.push(v.trim());
  };

  const interactive = m.interactiveResponseMessage;
  if (interactive) {
    const nf =
      interactive.nativeFlowResponseMessage ||
      interactive.native_flow_response_message;
    const paramsRaw = nf?.paramsJson ?? nf?.params_json;
    if (paramsRaw) {
      try {
        const parsed = typeof paramsRaw === 'string' ? JSON.parse(paramsRaw) : paramsRaw;
        pushVal(parsed?.id);
        pushVal(parsed?.selectedId);
        pushVal(parsed?.selected_id);
        pushVal(parsed?.rowId);
        pushVal(parsed?.row_id);
        pushVal(parsed?.selectedRowId);
        pushVal(parsed?.selected_row_id);
        pushVal(parsed?.value);
        pushVal(parsed?.command);
        pushVal(parsed?.description);
        pushVal(parsed?.title);
        pushVal(parsed?.display_text);
      } catch {
        if (typeof paramsRaw === 'string') pushVal(paramsRaw);
      }
    }
    pushVal(interactive.body?.text);
  }

  if (m.listResponseMessage) {
    pushVal(m.listResponseMessage.singleSelectReply?.selectedRowId);
    pushVal(m.listResponseMessage.description);
    pushVal(m.listResponseMessage.title);
  }

  if (m.buttonsResponseMessage) {
    pushVal(m.buttonsResponseMessage.selectedButtonId);
    pushVal(m.buttonsResponseMessage.selectedDisplayText);
  }
  if (m.templateButtonReplyMessage) {
    pushVal(m.templateButtonReplyMessage.selectedId);
    pushVal(m.templateButtonReplyMessage.selectedDisplayText);
  }

  pushVal(m.conversation);
  pushVal(m.extendedTextMessage?.text);

  return candidates;
}

function parseIndexedSelection(rawMessage, idPrefix, totalCount) {
  const candidates = extractSelectionCandidates(rawMessage);
  if (!candidates.length || totalCount <= 0) return null;

  for (const raw of candidates) {
    const trimmed = raw.trim();
    const cleaned = trimmed.replace(/^[\.\#\$\!\/]+/, '');

    if (cleaned.toLowerCase().startsWith(idPrefix.toLowerCase())) {
      const idxStr = cleaned.slice(idPrefix.length).trim();
      if (/^\d+$/.test(idxStr)) {
        const idx = parseInt(idxStr, 10);
        if (idx >= 0 && idx < totalCount) return idx;
      }
    }
  }

  for (const raw of candidates) {
    const trimmed = raw.trim();
    if (/^[\.\!\/]/.test(trimmed)) continue;

    if (/^\d+$/.test(trimmed)) {
      const num = parseInt(trimmed, 10);
      if (num >= 1 && num <= totalCount) return num - 1;
    }

    const hashMatch = trimmed.match(/#\s*(\d+)\b/);
    if (hashMatch) {
      const num = parseInt(hashMatch[1], 10);
      if (num >= 1 && num <= totalCount) return num - 1;
    }
  }

  return null;
}

function findMp4MoviezSecondPage($, selectedUrl) {
  let secondPage = null;

  const isMovieDownloadPageHref = (href) => {
    if (!href) return false;
    const lower = href.toLowerCase();
    if (!lower.includes('.html')) return false;
    if (lower.includes('/genre') || lower.includes('/category') || lower.includes('/c/') || lower.includes('/search/')) return false;
    if (/\/c\d+\//.test(lower)) return false;
    return true;
  };

  $('body > div.mast > a, .mast a').each((_, el) => {
    if (secondPage) return;
    const href = $(el).attr('href');
    if (isMovieDownloadPageHref(href)) {
      secondPage = new URL(href, selectedUrl).href;
    }
  });

  if (!secondPage) {
    $('a[href*="-hd-"][href$=".html"], a[href*="-download-"][href$=".html"]').each((_, el) => {
      if (secondPage) return;
      const href = $(el).attr('href');
      if (isMovieDownloadPageHref(href)) {
        secondPage = new URL(href, selectedUrl).href;
      }
    });
  }

  return secondPage;
}

module.exports = {
  unwrapIncomingMessage,
  normalizeBareJid,
  isSameChatJid,
  extractSelectionCandidates,
  parseIndexedSelection,
  findMp4MoviezSecondPage,
};
