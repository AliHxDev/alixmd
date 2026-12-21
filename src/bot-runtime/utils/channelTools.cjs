const fs = require('fs');
const path = require('path');
const config = require('../config.cjs');
const sessionContext = require('../lib/sessionContext.cjs');

const gapMin = 2500;
const gapMax = 5500;

const NEWSLETTER_JID_REGEX = /(120363\d{8,20}@newsletter|\d{14,22}@newsletter)/i;
const CHANNEL_LINK_REGEX = /(?:https?:\/\/)?(?:www\.)?(?:whatsapp\.com|wa\.me)\/channel\/([a-zA-Z0-9_-]{8,})(?:\/(\d+))?/i;

function num(n) {
  return Number(n || 0).toLocaleString('en-US');
}

function ago(ts) {
  if (!ts) return '-';
  const numTs = Number(ts);
  if (!Number.isFinite(numTs) || numTs <= 0) return '-';
  const secVal = numTs > 1e12 ? Math.floor(numTs / 1000) : numTs;
  const sec = Math.floor(Date.now() / 1000) - secVal;
  if (sec < 60) return `${Math.max(0, sec)}s ago`;
  if (sec < 3600) return `${Math.floor(sec / 60)}m ago`;
  if (sec < 86400) return `${Math.floor(sec / 3600)}h ago`;
  return `${Math.floor(sec / 86400)}d ago`;
}

function formatDate(ts) {
  const numTs = Number(ts);
  if (!Number.isFinite(numTs) || numTs <= 0) return '';
  const ms = numTs > 1e12 ? numTs : numTs * 1000;
  try {
    return new Date(ms).toLocaleDateString('en-GB', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });
  } catch {
    return '';
  }
}

function decodeContentToUtf8(content) {
  if (content === null || content === undefined) return '';
  if (typeof content === 'string') return content;
  if (Buffer.isBuffer(content)) return content.toString('utf8');
  if (content instanceof Uint8Array) {
    return Buffer.from(content.buffer, content.byteOffset, content.byteLength).toString('utf8');
  }
  if (content instanceof ArrayBuffer) {
    return Buffer.from(content).toString('utf8');
  }
  if (ArrayBuffer.isView(content)) {
    return Buffer.from(content.buffer, content.byteOffset, content.byteLength).toString('utf8');
  }
  return String(content);
}

function parseMexPayloadSafely(content) {
  const rawText = decodeContentToUtf8(content);
  const trimmed = rawText.trim();
  if (!trimmed) return { data: null, rawText, isBinaryFallback: false, extractedJid: null };

  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      const data = JSON.parse(trimmed);
      const jidMatch = rawText.match(NEWSLETTER_JID_REGEX);
      return {
        data,
        rawText,
        isBinaryFallback: false,
        extractedJid: jidMatch ? jidMatch[1].toLowerCase() : null,
      };
    } catch {}
  }

  const firstBrace = rawText.indexOf('{');
  const lastBrace = rawText.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    try {
      const data = JSON.parse(rawText.slice(firstBrace, lastBrace + 1));
      const jidMatch = rawText.match(NEWSLETTER_JID_REGEX);
      return {
        data,
        rawText,
        isBinaryFallback: false,
        extractedJid: jidMatch ? jidMatch[1].toLowerCase() : null,
      };
    } catch {}
  }

  const jidMatch = rawText.match(NEWSLETTER_JID_REGEX);
  return {
    data: null,
    rawText,
    isBinaryFallback: true,
    extractedJid: jidMatch ? jidMatch[1].toLowerCase() : null,
  };
}

function resolvePictureUrl(rawPicture, rawPreview) {
  for (const item of [rawPicture, rawPreview]) {
    if (!item) continue;
    if (typeof item === 'string') {
      const s = item.trim();
      if (/^https?:\/\//i.test(s)) return s;
      if (s.startsWith('/')) return `https://pps.whatsapp.net${s}`;
    } else if (typeof item === 'object') {
      const url = item.url || item.fullUrl || item.preview;
      if (typeof url === 'string' && /^https?:\/\//i.test(url.trim())) return url.trim();
      const dp = item.direct_path || item.directPath;
      if (typeof dp === 'string' && dp.trim()) {
        return dp.startsWith('http') ? dp.trim() : `https://pps.whatsapp.net${dp.startsWith('/') ? '' : '/'}${dp.trim()}`;
      }
    }
  }
  return '';
}

function flat(m, fallbackInvite = '', fallbackJid = '') {
  if (!m && !fallbackJid) return null;

  if (typeof m === 'string' || Buffer.isBuffer(m) || m instanceof Uint8Array) {
    const parsed = parseMexPayloadSafely(m);
    if (parsed.data) return flat(parsed.data, fallbackInvite, fallbackJid);
    const jid = parsed.extractedJid || (/@newsletter$/i.test(String(fallbackJid)) ? String(fallbackJid).toLowerCase() : '');
    if (!jid) return null;
    return {
      id: jid,
      jid,
      name: '',
      description: '',
      subscribers: 0,
      invite: String(fallbackInvite || '').trim(),
      verified: false,
      created: 0,
      role: '',
      pictureUrl: '',
      state: 'ACTIVE',
    };
  }

  // Walk nested objects (e.g. MEX GraphQL { data: { xwa2_newsletter: { ... } } } or XML IQ)
  let bestNode = null;
  let bestScore = -1;
  let discoveredJid = '';

  const walk = (node, depth) => {
    if (!node || depth > 10) return;
    if (typeof node === 'string') {
      if (!discoveredJid) {
        const jm = node.match(NEWSLETTER_JID_REGEX);
        if (jm) discoveredJid = jm[1].toLowerCase();
      }
      return;
    }
    if (Buffer.isBuffer(node) || node instanceof Uint8Array) {
      if (!discoveredJid) {
        const jm = decodeContentToUtf8(node).match(NEWSLETTER_JID_REGEX);
        if (jm) discoveredJid = jm[1].toLowerCase();
      }
      return;
    }
    if (Array.isArray(node)) {
      for (const item of node) walk(item, depth + 1);
      return;
    }
    if (typeof node !== 'object') return;

    const rawId = node.id || node.jid || node.newsletter_id || node.attrs?.jid || node.attrs?.id;
    const jid = typeof rawId === 'string' && /@newsletter$/i.test(rawId.trim()) ? rawId.trim().toLowerCase() : '';
    const tm = node.thread_metadata || node.metadata || node;
    const hasName = Boolean(tm?.name?.text || (typeof tm?.name === 'string' && tm.name.trim()));
    const hasDesc = Boolean(tm?.description?.text || (typeof tm?.description === 'string' && tm.description.trim()));
    const hasSubs = tm?.subscribers_count !== undefined || node.subscribers !== undefined || node.subscriberCount !== undefined;
    const hasInvite = Boolean(tm?.invite || node.invite);

    if (jid) {
      if (!discoveredJid) discoveredJid = jid;
      const score = 10 + (hasName ? 4 : 0) + (hasDesc ? 2 : 0) + (hasSubs ? 3 : 0) + (hasInvite ? 2 : 0) + (node.thread_metadata ? 3 : 0);
      if (score > bestScore) {
        bestScore = score;
        bestNode = node;
      }
    }

    for (const val of Object.values(node)) {
      if (val && (typeof val === 'object' || typeof val === 'string')) walk(val, depth + 1);
    }
  };

  walk(m, 0);

  const target = bestNode || (m && typeof m === 'object' ? m : {});
  const tm = target.thread_metadata || target.metadata || target;
  const rawId = target.id || target.jid || target.newsletter_id || target.attrs?.jid || target.attrs?.id || discoveredJid || fallbackJid || '';
  let id = '';
  if (typeof rawId === 'string' && /@newsletter$/i.test(rawId.trim())) {
    id = rawId.trim().toLowerCase();
  } else {
    const jm = String(rawId || '').match(NEWSLETTER_JID_REGEX);
    if (jm) id = jm[1].toLowerCase();
  }
  if (!id) return null;

  const subsRaw = tm?.subscribers_count ?? target.subscribers ?? target.subscriberCount ?? 0;
  const createdRaw = tm?.creation_time ?? target.creation_time ?? target.creationTime ?? target.created ?? 0;
  const verRaw = String(tm?.verification || target.verification || '').toUpperCase();

  return {
    id,
    jid: id,
    name: String(
      tm?.name?.text ||
        (typeof tm?.name === 'string' ? tm.name : '') ||
        target.name?.text ||
        (typeof target.name === 'string' ? target.name : '') ||
        ''
    ).trim(),
    description: String(
      tm?.description?.text ||
        (typeof tm?.description === 'string' ? tm.description : '') ||
        target.description?.text ||
        (typeof target.description === 'string' ? target.description : '') ||
        ''
    ).trim(),
    subscribers: Number.isFinite(Number(subsRaw)) ? Number(subsRaw) : 0,
    invite: String(tm?.invite || target.invite || target.attrs?.invite || fallbackInvite || '').trim(),
    verified: verRaw === 'VERIFIED' || Boolean(target.verified),
    created: Number.isFinite(Number(createdRaw)) ? Number(createdRaw) : 0,
    role: String(target.viewer_metadata?.role || target.role || '').trim(),
    pictureUrl: resolvePictureUrl(tm?.picture || target.picture || target.image, tm?.preview || target.preview),
    state: String(target.state?.type || target.state || 'ACTIVE').trim(),
  };
}

function postsOf(res) {
  if (!res) return [];
  if (Array.isArray(res)) return res;
  if (Array.isArray(res.data)) return res.data;
  if (Array.isArray(res.messages)) return res.messages;
  if (typeof res === 'object') {
    const collected = [];
    const seen = new Set();
    const walk = (n, depth) => {
      if (!n || depth > 8) return;
      if (Array.isArray(n)) {
        for (const item of n) walk(item, depth + 1);
        return;
      }
      if (typeof n !== 'object') return;
      const rawSid = n.attrs?.server_id ?? n.server_id ?? n.serverMessageId ?? n.serverId;
      if (rawSid !== undefined && rawSid !== null) {
        const sid = String(rawSid).trim();
        if (/^\d{1,12}$/.test(sid) && !seen.has(sid)) {
          seen.add(sid);
          collected.push({ ...n, server_id: sid, serverId: sid });
        }
      }
      if (n.content) walk(n.content, depth + 1);
      if (n.messages) walk(n.messages, depth + 1);
      if (n.data) walk(n.data, depth + 1);
    };
    walk(res, 0);
    collected.sort((a, b) => Number(b.server_id || 0) - Number(a.server_id || 0));
    return collected;
  }
  return [];
}

function savedFile() {
  return sessionContext.dbFile('channels.json');
}

function loadSaved() {
  try {
    const f = savedFile();
    if (fs.existsSync(f)) return JSON.parse(fs.readFileSync(f, 'utf8') || '{}');
  } catch {}
  return {};
}

function saveSaved(obj) {
  try {
    const f = savedFile();
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, JSON.stringify(obj || {}, null, 2));
  } catch {}
}

function withTimeout(promise, ms, label = 'Timeout') {
  let timer;
  return Promise.race([
    Promise.resolve(promise),
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(label)), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

const META_CACHE_TTL_MS = 5 * 60 * 1000;
const PIC_BUF_CACHE_TTL_MS = 5 * 60 * 1000;
const MAX_META_CACHE_PER_SOCK = 150;
const MAX_PIC_BUF_CACHE = 40;
const MAX_WEB_PREVIEW_CACHE = 100;
const sockMetaCaches = new WeakMap();
const pictureBufferCache = new Map();
const webPreviewCache = new Map();

function decodeHtmlEntities(str) {
  return String(str || '')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&apos;|&#0?39;|&#x0?27;/gi, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const cp = parseInt(hex, 16);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : '';
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      const cp = parseInt(dec, 10);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : '';
    });
}

function parseFollowersNumber(rawText) {
  const m = String(rawText || '').match(/([\d.,]+)\s*([KMB])?\s+followers?/i);
  if (!m) return { followersText: '', subscribers: 0 };
  const numPart = m[1];
  const suffix = (m[2] || '').toUpperCase();
  const display = `${numPart}${suffix}`;
  const base = parseFloat(numPart.replace(/,/g, ''));
  if (!Number.isFinite(base)) return { followersText: display, subscribers: 0 };
  const mult = suffix === 'B' ? 1e9 : suffix === 'M' ? 1e6 : suffix === 'K' ? 1e3 : 1;
  return { followersText: display, subscribers: Math.round(base * mult) };
}

function extractMetaTagContent(html, attrName, attrVal) {
  const escaped = attrVal.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re1 = new RegExp(`<meta[^>]+${attrName}=["']${escaped}["'][^>]+content=["']([^"']+)["']`, 'i');
  const re2 = new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]+${attrName}=["']${escaped}["']`, 'i');
  const match = html.match(re1) || html.match(re2);
  return match && match[1] ? decodeHtmlEntities(match[1]).trim() : '';
}

function parseChannelWebHtml(html) {
  const raw = String(html || '');
  if (!raw) return null;

  let name = extractMetaTagContent(raw, 'property', 'og:title');
  if (!name) {
    const tMatch = raw.match(/<title[^>]*>([^<]+)<\/title>/i);
    if (tMatch && tMatch[1]) {
      name = decodeHtmlEntities(tMatch[1]).replace(/\s*[-|•]\s*WhatsApp\s*channel\s*$/i, '').trim();
    }
  }
  if (/^(?:whatsapp|whatsapp\s+channel)$/i.test(name)) {
    name = '';
  }

  const ogDesc = extractMetaTagContent(raw, 'property', 'og:description');
  const metaDesc = extractMetaTagContent(raw, 'name', 'description');
  const followersInfo = parseFollowersNumber(ogDesc) || { followersText: '', subscribers: 0 };
  const resolvedFollowers = followersInfo.followersText
    ? followersInfo
    : parseFollowersNumber(metaDesc);

  let description = '';
  if (ogDesc) {
    const parts = ogDesc
      .split(/\s*[•·|]\s*/)
      .map((s) => s.trim())
      .filter(Boolean);
    const cleanedParts = parts.filter(
      (p) => !/^channel$/i.test(p) && !/^[\d.,]+\s*[KMB]?\s+followers?$/i.test(p)
    );
    description = cleanedParts.join(' • ').trim();
  }

  let pictureUrl = extractMetaTagContent(raw, 'property', 'og:image');
  if (pictureUrl && (!/^https?:\/\//i.test(pictureUrl) || pictureUrl.includes('static.whatsapp.net/rsrc.php'))) {
    pictureUrl = '';
  }

  if (!name && !resolvedFollowers.followersText && !pictureUrl && !description) {
    return null;
  }

  return {
    name,
    description,
    subscribers: resolvedFollowers.subscribers,
    followersText: resolvedFollowers.followersText,
    pictureUrl,
  };
}

async function fetchChannelWebPreview(inviteCode) {
  const clean = String(inviteCode || '').trim();
  if (!clean) return null;
  const cacheKey = clean.toLowerCase();
  const cached = webPreviewCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.value ? { ...cached.value } : null;
  }

  try {
    const axios = require('axios');
    const res = await axios.get(`https://whatsapp.com/channel/${encodeURIComponent(clean)}`, {
      timeout: 2400,
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36',
        Accept: 'text/html',
      },
      responseType: 'text',
    });
    const parsed = parseChannelWebHtml(res?.data || '');
    if (webPreviewCache.size >= MAX_WEB_PREVIEW_CACHE) {
      const oldest = webPreviewCache.keys().next().value;
      if (oldest) webPreviewCache.delete(oldest);
    }
    webPreviewCache.set(cacheKey, { value: parsed, expiresAt: Date.now() + META_CACHE_TTL_MS });
    return parsed ? { ...parsed } : null;
  } catch {
    return null;
  }
}

function mergeWebPreviewIntoMeta(meta, preview, inviteCode = '') {
  if (!meta) return meta;
  if (!preview) return meta;
  return {
    ...meta,
    name: meta.name || preview.name || '',
    description: meta.description || preview.description || '',
    subscribers: meta.subscribers > 0 ? meta.subscribers : preview.subscribers || 0,
    followersText:
      meta.subscribers > 0
        ? ''
        : meta.followersText || preview.followersText || '',
    pictureUrl: meta.pictureUrl || preview.pictureUrl || '',
    invite: meta.invite || inviteCode || '',
  };
}

function getSockCache(sock) {
  if (!sock || typeof sock !== 'object') return null;
  let cache = sockMetaCaches.get(sock);
  if (!cache) {
    cache = new Map();
    sockMetaCaches.set(sock, cache);
  }
  return cache;
}

function readCachedMeta(sock, key) {
  const cache = getSockCache(sock);
  if (!cache || !key) return null;
  const entry = cache.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    cache.delete(key);
    return null;
  }
  return { ...entry.value };
}

function writeCachedMeta(sock, meta, inviteCode = '') {
  const cache = getSockCache(sock);
  if (!cache || !meta || !meta.jid) return;
  const expiresAt = Date.now() + META_CACHE_TTL_MS;
  const snapshot = { ...meta };
  const keys = [`jid:${String(meta.jid).toLowerCase()}`];
  const inv = String(inviteCode || meta.invite || '').trim().toLowerCase();
  if (inv) keys.push(`invite:${inv}`);

  for (const k of keys) {
    if (cache.size >= MAX_META_CACHE_PER_SOCK) {
      const oldest = cache.keys().next().value;
      if (oldest) cache.delete(oldest);
    }
    cache.set(k, { value: snapshot, expiresAt });
  }
}

function clearCache(sock) {
  if (sock && typeof sock === 'object') {
    sockMetaCaches.delete(sock);
  }
  pictureBufferCache.clear();
  webPreviewCache.clear();
}

/**
 * Resolves immediately with the FIRST value matching `isPreferred(val)`.
 * If none match `isPreferred`, falls back to the first value matching `isAcceptable(val)`.
 * Never rejects; returns null if all promises fail or return falsy.
 */
function raceBest(promises, isPreferred, isAcceptable = Boolean) {
  if (!Array.isArray(promises) || promises.length === 0) return Promise.resolve(null);
  return new Promise((resolve) => {
    let remaining = promises.length;
    let settled = false;
    let fallbackVal = null;

    const finish = (val) => {
      if (settled) return;
      settled = true;
      resolve(val);
    };

    for (const p of promises) {
      Promise.resolve(p)
        .then((val) => {
          if (settled) return;
          if (val && isPreferred(val)) {
            finish(val);
            return;
          }
          if (!fallbackVal && val && isAcceptable(val)) {
            fallbackVal = val;
          }
        })
        .catch(() => {})
        .finally(() => {
          remaining -= 1;
          if (!settled && remaining <= 0) {
            finish(fallbackVal);
          }
        });
    }
  });
}

async function runSafeMexQuery(sock, queryId, variables, timeoutMs = 2400) {
  if (typeof sock?.query !== 'function') return null;
  const msgTag =
    typeof sock.generateMessageTag === 'function'
      ? sock.generateMessageTag()
      : `mex_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const iq = await withTimeout(
    sock.query({
      tag: 'iq',
      attrs: {
        id: msgTag,
        type: 'get',
        to: 's.whatsapp.net',
        xmlns: 'w:mex',
      },
      content: [
        {
          tag: 'query',
          attrs: { query_id: queryId },
          content: Buffer.from(JSON.stringify({ variables }), 'utf-8'),
        },
      ],
    }),
    timeoutMs,
    'MEX channel query timeout'
  );
  const children = Array.isArray(iq?.content) ? iq.content : [];
  const resultNode = children.find((c) => c?.tag === 'result');
  if (resultNode?.content) {
    const parsed = parseMexPayloadSafely(resultNode.content);
    if (parsed.data) return parsed.data;
    return {
      id: parsed.extractedJid,
      jid: parsed.extractedJid,
      __rawText: parsed.rawText,
      iq,
    };
  }
  return iq;
}

const MEX_CHANNEL_QUERY_IDS = ['6620195908089573', '6563316087068696', '29204558215804877'];

function isRichMeta(parsed) {
  return Boolean(parsed?.jid && (parsed.name || parsed.subscribers > 0 || parsed.invite));
}

async function metaByJid(sock, jid) {
  const cleanJid = String(jid || '').trim().toLowerCase();
  if (!cleanJid || !cleanJid.endsWith('@newsletter')) return null;

  const cached = readCachedMeta(sock, `jid:${cleanJid}`);
  if (cached && isRichMeta(cached)) return cached;

  // Strategy 1: Baileys built-in newsletterMetadata('jid', jid) (fast path)
  if (typeof sock?.newsletterMetadata === 'function') {
    try {
      const raw = await withTimeout(sock.newsletterMetadata('jid', cleanJid), 2400, 'newsletterMetadata jid timeout');
      const parsed = flat(raw, '', cleanJid);
      if (parsed?.jid) {
        writeCachedMeta(sock, parsed);
        if (parsed.name || parsed.subscribers > 0) return parsed;
      }
    } catch {}
  }

  // Strategy 2: Parallel binary-safe w:mex metadata lookup by JID (first rich hit wins immediately)
  if (typeof sock?.query === 'function') {
    const mexTasks = MEX_CHANNEL_QUERY_IDS.map((qid) =>
      runSafeMexQuery(
        sock,
        qid,
        {
          input: { key: cleanJid, type: 'JID' },
          fetch_creation_time: true,
          fetch_full_image: true,
          fetch_viewer_metadata: true,
        },
        2400
      )
        .then((raw) => flat(raw, '', cleanJid))
        .catch(() => null)
    );
    const winner = await raceBest(mexTasks, isRichMeta, (p) => Boolean(p?.jid));
    if (winner?.jid) {
      writeCachedMeta(sock, winner);
      return winner;
    }
  }

  return cached || null;
}

async function resolveByInviteMultiStrategy(sock, code) {
  const cleanCode = String(code || '').trim();
  if (!cleanCode) return null;

  const cached = readCachedMeta(sock, `invite:${cleanCode.toLowerCase()}`);
  if (cached && isRichMeta(cached) && cached.name) return cached;

  let bestMeta = cached || null;
  // Run WhatsApp public channel web preview in parallel so binary MEX responses immediately get Name, Followers, Description & Profile Pic!
  const webPreviewPromise = fetchChannelWebPreview(cleanCode).catch(() => null);

  // Strategy 1: Baileys built-in newsletterMetadata('invite', code) (fast path ~300-600ms)
  if (typeof sock?.newsletterMetadata === 'function') {
    try {
      const raw = await withTimeout(sock.newsletterMetadata('invite', cleanCode), 2400, 'newsletterMetadata invite timeout');
      const parsed = flat(raw, cleanCode);
      if (parsed?.jid) {
        bestMeta = parsed;
        if (parsed.name && (parsed.subscribers > 0 || parsed.pictureUrl)) {
          writeCachedMeta(sock, parsed, cleanCode);
          return parsed;
        }
      }
    } catch {}
  }

  // Strategy 2: Run all binary-safe w:mex query IDs IN PARALLEL (standard + view_role: GUEST)
  if (typeof sock?.query === 'function' && (!bestMeta?.jid || !bestMeta.name)) {
    const mexTasks = MEX_CHANNEL_QUERY_IDS.flatMap((qid) => [
      runSafeMexQuery(
        sock,
        qid,
        {
          input: { key: cleanCode, type: 'INVITE' },
          fetch_creation_time: true,
          fetch_full_image: true,
          fetch_viewer_metadata: true,
        },
        2600
      )
        .then((raw) => flat(raw, cleanCode))
        .catch(() => null),
      runSafeMexQuery(
        sock,
        qid,
        {
          input: { key: cleanCode, type: 'INVITE', view_role: 'GUEST' },
          fetch_creation_time: true,
          fetch_full_image: false,
          fetch_viewer_metadata: false,
        },
        2600
      )
        .then((raw) => flat(raw, cleanCode))
        .catch(() => null),
    ]);
    const mexWinner = await raceBest(
      mexTasks,
      (p) => Boolean(p?.jid && (p.name || p.subscribers > 0)),
      (p) => Boolean(p?.jid)
    );
    if (mexWinner?.jid) {
      bestMeta = bestMeta ? { ...bestMeta, ...mexWinner, invite: mexWinner.invite || bestMeta.invite || cleanCode } : mexWinner;
      if (bestMeta.name && (bestMeta.subscribers > 0 || bestMeta.pictureUrl)) {
        writeCachedMeta(sock, bestMeta, cleanCode);
        return bestMeta;
      }
    }
  }

  // Strategy 3: Classic XML newsletter IQ fallback (only if JID still unknown)
  if (!bestMeta?.jid && typeof sock?.query === 'function') {
    const msgTag = typeof sock.generateMessageTag === 'function' ? sock.generateMessageTag() : `nl_${Date.now()}`;
    const fbWinner = await withTimeout(
      sock.query({
        tag: 'iq',
        attrs: { id: msgTag, type: 'get', to: 's.whatsapp.net', xmlns: 'newsletter' },
        content: [{ tag: 'query', attrs: { type: 'invite', key: cleanCode } }],
      }),
      2600,
      'XML newsletter IQ timeout'
    )
      .then((iq) => flat(iq, cleanCode))
      .catch(() => null);
    if (fbWinner?.jid) bestMeta = fbWinner;
  }

  // Enrich minimal binary/XML JID result in parallel with JID metadata lookup + web preview (Name, Followers, DP)
  if (bestMeta?.jid && (!bestMeta.name || !bestMeta.subscribers || !bestMeta.pictureUrl)) {
    const [enriched, webPreview] = await Promise.all([
      !bestMeta.name ? metaByJid(sock, bestMeta.jid).catch(() => null) : Promise.resolve(null),
      webPreviewPromise,
    ]);
    if (enriched) {
      bestMeta = {
        ...bestMeta,
        ...enriched,
        name: enriched.name || bestMeta.name || '',
        description: enriched.description || bestMeta.description || '',
        subscribers: enriched.subscribers > 0 ? enriched.subscribers : bestMeta.subscribers || 0,
        pictureUrl: enriched.pictureUrl || bestMeta.pictureUrl || '',
        invite: enriched.invite || bestMeta.invite || cleanCode,
      };
    }
    bestMeta = mergeWebPreviewIntoMeta(bestMeta, webPreview, cleanCode);
  }

  if (bestMeta?.jid) {
    writeCachedMeta(sock, bestMeta, cleanCode);
  }

  return bestMeta;
}

/**
 * Extracts channel intent (link, @newsletter JID, invite code, or forwarded channel post info)
 * from command arguments and/or replied message context.
 */
function extractChannelTarget(msg, argsText = '') {
  const cleanArgs = String(argsText || '').trim();

  // 1. Channel link in args
  const argLink = cleanArgs.match(CHANNEL_LINK_REGEX);
  if (argLink) {
    return {
      source: 'link',
      inviteCode: argLink[1],
      serverId: argLink[2] || null,
      jid: null,
      forwardedName: '',
    };
  }

  // 2. Direct @newsletter JID in args
  const argJid = cleanArgs.match(NEWSLETTER_JID_REGEX);
  if (argJid) {
    return {
      source: 'jid',
      inviteCode: null,
      serverId: null,
      jid: argJid[1].toLowerCase(),
      forwardedName: '',
    };
  }

  // 3. Bare channel invite code (starts with 0029...)
  if (/^0029[a-zA-Z0-9_-]{10,30}$/.test(cleanArgs)) {
    return {
      source: 'code',
      inviteCode: cleanArgs,
      serverId: null,
      jid: null,
      forwardedName: '',
    };
  }

  // 4. Replied message context (forwarded channel post OR channel link inside replied message)
  const msgContent = msg?.message || {};
  const ctx =
    msgContent?.extendedTextMessage?.contextInfo ||
    msgContent?.imageMessage?.contextInfo ||
    msgContent?.videoMessage?.contextInfo ||
    msgContent?.documentMessage?.contextInfo ||
    null;

  if (ctx?.quotedMessage) {
    const q = ctx.quotedMessage;
    const qInner =
      q.ephemeralMessage?.message ||
      q.viewOnceMessage?.message ||
      q.viewOnceMessageV2?.message ||
      q;

    // 4a. Check forwardedNewsletterMessageInfo on quoted message itself
    const qNodes = [
      qInner?.extendedTextMessage,
      qInner?.imageMessage,
      qInner?.videoMessage,
      qInner?.audioMessage,
      qInner?.documentMessage,
      qInner?.stickerMessage,
      qInner?.newsletterAdminInviteMessage,
    ];
    for (const node of qNodes) {
      const fwd = node?.contextInfo?.forwardedNewsletterMessageInfo;
      if (fwd?.newsletterJid) {
        return {
          source: 'forwarded',
          inviteCode: null,
          serverId: fwd.serverMessageId ? String(fwd.serverMessageId) : null,
          jid: String(fwd.newsletterJid).trim().toLowerCase(),
          forwardedName: String(fwd.newsletterName || '').trim(),
        };
      }
      if (node?.newsletterJid) {
        return {
          source: 'invite_card',
          inviteCode: null,
          serverId: null,
          jid: String(node.newsletterJid).trim().toLowerCase(),
          forwardedName: String(node.newsletterName || '').trim(),
        };
      }
    }

    // 4b. Check text/caption of quoted message for a channel link or @newsletter JID
    const qText = String(
      qInner?.conversation ||
        qInner?.extendedTextMessage?.text ||
        qInner?.imageMessage?.caption ||
        qInner?.videoMessage?.caption ||
        qInner?.documentMessage?.caption ||
        ''
    );
    const qLink = qText.match(CHANNEL_LINK_REGEX);
    if (qLink) {
      return {
        source: 'quoted_link',
        inviteCode: qLink[1],
        serverId: qLink[2] || null,
        jid: null,
        forwardedName: '',
      };
    }
    const qJid = qText.match(NEWSLETTER_JID_REGEX);
    if (qJid) {
      return {
        source: 'quoted_jid',
        inviteCode: null,
        serverId: null,
        jid: qJid[1].toLowerCase(),
        forwardedName: '',
      };
    }
  }

  // 5. Command sent inside a channel or with forwardedNewsletterMessageInfo on the command msg itself
  const ownFwd = ctx?.forwardedNewsletterMessageInfo;
  if (ownFwd?.newsletterJid) {
    return {
      source: 'forwarded',
      inviteCode: null,
      serverId: ownFwd.serverMessageId ? String(ownFwd.serverMessageId) : null,
      jid: String(ownFwd.newsletterJid).trim().toLowerCase(),
      forwardedName: String(ownFwd.newsletterName || '').trim(),
    };
  }

  if (typeof msg?.key?.remoteJid === 'string' && msg.key.remoteJid.endsWith('@newsletter')) {
    return {
      source: 'current_channel',
      inviteCode: null,
      serverId: null,
      jid: msg.key.remoteJid.toLowerCase(),
      forwardedName: '',
    };
  }

  return null;
}

function formatMissingChannelLinkPrompt(commandName = 'getcid', prefix = '.', invalidLink = false) {
  const p = String(prefix || '.');
  const cmd = String(commandName || 'getcid').replace(/^\./, '');
  const header = invalidLink
    ? '❌ *Invalid link! Please enter a valid WhatsApp Channel link.*'
    : '❌ *Please enter a WhatsApp Channel link!*';
  return `${header}\n\n📌 *Usage:*\n• \`${p}${cmd} https://whatsapp.com/channel/0029Vb78kB48kyyJDcRGII1m\`\n• Or reply to a forwarded channel post with \`${p}${cmd}\``;
}

async function resolve(sock, input, opts = {}) {
  const clean = String(input || '').trim();
  let jid = null;
  let serverId = null;
  let meta = null;

  const linkMatch = clean.match(CHANNEL_LINK_REGEX);
  if (linkMatch) {
    const code = linkMatch[1];
    serverId = linkMatch[2] || null;
    meta = await resolveByInviteMultiStrategy(sock, code);
    jid = meta?.jid || null;
  } else if (NEWSLETTER_JID_REGEX.test(clean)) {
    const jm = clean.match(NEWSLETTER_JID_REGEX);
    jid = jm[1].toLowerCase();
  } else if (/^0029[a-zA-Z0-9_-]{10,30}$/.test(clean)) {
    meta = await resolveByInviteMultiStrategy(sock, clean);
    jid = meta?.jid || null;
  } else if (clean && loadSaved()[clean.toLowerCase()]) {
    jid = loadSaved()[clean.toLowerCase()].jid;
  } else if (!clean && !opts.requireInput) {
    jid = config.newsletterJid;
  }

  if (!jid) throw new Error('Could not resolve channel JID. Please enter a valid WhatsApp channel link and try again.');

  if (opts.needMeta && (!meta || !meta.name)) {
    try {
      const fetched = await metaByJid(sock, jid);
      if (fetched) {
        meta = {
          ...(meta || {}),
          ...fetched,
          invite: fetched.invite || meta?.invite || (linkMatch ? linkMatch[1] : ''),
        };
      }
    } catch {}
  }

  if (!meta) {
    meta = {
      id: jid,
      jid,
      name: '',
      description: '',
      subscribers: 0,
      invite: linkMatch ? linkMatch[1] : '',
      verified: false,
      created: 0,
      role: '',
      pictureUrl: '',
      state: 'ACTIVE',
    };
  }

  return { jid, serverId, meta };
}

function formatChannelInfoCard(meta, opts = {}) {
  const m = meta || {};
  const jid = m.jid || m.id || opts.jid || 'N/A';
  const name = m.name || opts.fallbackName || 'WhatsApp Channel';
  const verifiedBadge = m.verified ? '✅ Verified' : 'Standard';
  const followers =
    m.followersText
      ? m.followersText
      : typeof m.subscribers === 'number' && m.subscribers > 0
      ? num(m.subscribers)
      : 'N/A';
  const inviteCode = m.invite || opts.inviteCode || '';
  const inviteUrl = inviteCode ? `https://whatsapp.com/channel/${inviteCode}` : '';
  const createdStr = m.created ? `${formatDate(m.created)} (${ago(m.created)})` : '';
  const postId = opts.serverId || '';
  const desc = m.description ? String(m.description).trim().slice(0, 450) : '';
  const botName = config.botName || 'MR ALI MD';

  const lines = [
    `╭───〔 📢 *CHANNEL INFO & JID* 〕`,
    `│ 🏷️ *Name:* ${name}`,
    `│ 🆔 *Newsletter JID:* \`${jid}\``,
    `│ 👥 *Followers:* ${followers}`,
    `│ 🛡️ *Status:* ${verifiedBadge}${m.state && m.state !== 'ACTIVE' ? ` (${m.state})` : ''}`,
  ];

  if (inviteUrl) {
    lines.push(`│ 🔗 *Channel Link:* ${inviteUrl}`);
  }
  if (inviteCode) {
    lines.push(`│ 🔑 *Invite Code:* \`${inviteCode}\``);
  }
  if (postId) {
    lines.push(`│ 📰 *Post ID:* #${postId}`);
  }
  if (createdStr) {
    lines.push(`│ 📅 *Created:* ${createdStr}`);
  }
  if (m.role) {
    lines.push(`│ 👤 *Your Role:* ${m.role}`);
  }
  lines.push(`╰────────────────────────`);

  if (desc) {
    lines.push('', `📝 *Description:*\n${desc}`);
  }

  lines.push('', `> ⚡ _Powered by ${botName}_`);
  return lines.join('\n');
}

async function fetchChannelPictureUrl(sock, meta, jid) {
  if (meta?.pictureUrl && /^https?:\/\//i.test(String(meta.pictureUrl).trim())) {
    return String(meta.pictureUrl).trim();
  }

  const tasks = [];
  const targetJid = String(jid || meta?.jid || meta?.id || '').trim();
  if (targetJid && typeof sock?.profilePictureUrl === 'function') {
    tasks.push(
      withTimeout(sock.profilePictureUrl(targetJid, 'image'), 2000, 'profilePictureUrl image timeout')
        .then((u) => (typeof u === 'string' && /^https?:\/\//i.test(u.trim()) ? u.trim() : ''))
        .catch(() => '')
    );
    tasks.push(
      withTimeout(sock.profilePictureUrl(targetJid, 'preview'), 2000, 'profilePictureUrl preview timeout')
        .then((u) => (typeof u === 'string' && /^https?:\/\//i.test(u.trim()) ? u.trim() : ''))
        .catch(() => '')
    );
  }

  const invite = String(meta?.invite || '').trim();
  if (invite) {
    tasks.push(
      fetchChannelWebPreview(invite)
        .then((p) => p?.pictureUrl || '')
        .catch(() => '')
    );
  }

  if (tasks.length === 0) return '';
  const winner = await raceBest(tasks, (u) => typeof u === 'string' && /^https?:\/\//i.test(u));
  if (winner && meta && !meta.pictureUrl) {
    meta.pictureUrl = winner;
    writeCachedMeta(sock, meta, invite);
  }
  return winner || '';
}

async function downloadChannelPictureBuffer(picUrl) {
  if (!picUrl) return null;
  const cachedPic = pictureBufferCache.get(picUrl);
  if (cachedPic && cachedPic.expiresAt > Date.now() && Buffer.isBuffer(cachedPic.buf)) {
    return cachedPic.buf;
  }
  try {
    const axios = require('axios');
    const imgRes = await axios.get(picUrl, {
      responseType: 'arraybuffer',
      timeout: 2400,
      maxContentLength: 5 * 1024 * 1024,
      maxBodyLength: 5 * 1024 * 1024,
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36',
      },
    });
    const contentType = String(imgRes?.headers?.['content-type'] || '').toLowerCase();
    const buf = Buffer.from(imgRes.data || '');
    if (buf.length > 256 && (!contentType || contentType.startsWith('image/') || contentType.includes('octet-stream'))) {
      if (buf.length <= 512 * 1024) {
        if (pictureBufferCache.size >= MAX_PIC_BUF_CACHE) {
          const oldest = pictureBufferCache.keys().next().value;
          if (oldest) pictureBufferCache.delete(oldest);
        }
        pictureBufferCache.set(picUrl, { buf, expiresAt: Date.now() + PIC_BUF_CACHE_TTL_MS });
      }
      return buf;
    }
  } catch {}
  return null;
}

async function sendInteractiveChannelCardWithCopy(sock, chatId, msg, card, targetNewsletterJid, picBuf, picUrl) {
  if (!targetNewsletterJid || typeof sock?.relayMessage !== 'function') return null;

  let baileys = null;
  try {
    const baileysBridge = require('../lib/baileysBridge.cjs');
    baileys = baileysBridge.getBaileys();
  } catch {}
  if (!baileys) {
    try {
      baileys = require('@whiskeysockets/baileys');
    } catch {}
  }

  const proto = baileys?.proto;
  const generateWAMessageFromContent = baileys?.generateWAMessageFromContent;
  const prepareWAMessageMedia = baileys?.prepareWAMessageMedia;
  if (!proto?.Message?.InteractiveMessage || typeof generateWAMessageFromContent !== 'function') {
    return null;
  }

  let headerObj = {
    title: '',
    subtitle: '',
    hasMediaAttachment: false,
  };

  if (
    (picBuf || picUrl) &&
    typeof sock?.waUploadToServer === 'function' &&
    typeof prepareWAMessageMedia === 'function'
  ) {
    try {
      const prepared = await withTimeout(
        prepareWAMessageMedia(
          { image: picBuf || { url: picUrl } },
          { upload: sock.waUploadToServer, mediaUploadTimeoutMs: 6000 }
        ),
        6000,
        'Interactive channel image upload timeout'
      );
      if (prepared?.imageMessage) {
        headerObj = {
          title: '',
          subtitle: '',
          hasMediaAttachment: true,
          imageMessage: prepared.imageMessage,
        };
      }
    } catch {}
  }

  // If the caller's channel card has a profile picture available but waUploadToServer isn't available
  // (e.g. lightweight mock socket without upload), let caller decide whether to use interactive or image fallback
  const botName = config.botName || 'ALI-MD BOT';
  const bodyWithoutFooter = String(card || '')
    .replace(/\n\n>\s*⚡\s*_?Powered by[^\n]*$/i, '')
    .trim();

  const copyButtons = [
    {
      name: 'cta_copy',
      buttonParamsJson: JSON.stringify({
        display_text: '📋 Copy Newsletter JID',
        id: `copy_cid_${targetNewsletterJid}`,
        copy_code: targetNewsletterJid,
      }),
    },
  ];

  const interactiveMessage = proto.Message.InteractiveMessage.create({
    body: proto.Message.InteractiveMessage.Body.create({ text: bodyWithoutFooter || card }),
    footer: proto.Message.InteractiveMessage.Footer.create({
      text: `⚡ Powered by ${botName}`,
    }),
    header: proto.Message.InteractiveMessage.Header.create(headerObj),
    nativeFlowMessage: proto.Message.InteractiveMessage.NativeFlowMessage.create({
      buttons: copyButtons,
      messageParamsJson: JSON.stringify({
        from: 'api',
        templateId: `cid_${Date.now()}`,
      }),
    }),
  });

  const messageContent = {
    viewOnceMessage: {
      message: {
        messageContextInfo: {
          deviceListMetadata: {},
          deviceListMetadataVersion: 2,
        },
        interactiveMessage,
      },
    },
  };

  const waMsg = generateWAMessageFromContent(chatId, messageContent, {
    quoted: msg,
    userJid: sock.user?.id || '123456789@s.whatsapp.net',
  });

  await withTimeout(
    sock.relayMessage(chatId, waMsg.message, {
      messageId: waMsg.key.id,
      additionalNodes: [
        {
          tag: 'biz',
          attrs: {},
          content: [
            {
              tag: 'interactive',
              attrs: { type: 'native_flow', v: '1' },
              content: [
                {
                  tag: 'native_flow',
                  attrs: { v: '9', name: 'mixed' },
                },
              ],
            },
          ],
        },
      ],
    }),
    5000,
    'Interactive channel relay timeout'
  );

  return {
    sentImage: Boolean(headerObj.hasMediaAttachment),
    sentInteractive: true,
    picUrl: picUrl || '',
    copiedJid: targetNewsletterJid,
  };
}

async function sendChannelInfoCard(sock, chatId, msg, card, meta, jid, fallbackReply) {
  const targetNewsletterJid = String(jid || meta?.jid || meta?.id || '').trim();
  const picUrl = await fetchChannelPictureUrl(sock, meta, targetNewsletterJid);
  const picBuf = picUrl ? await downloadChannelPictureBuffer(picUrl) : null;

  // Primary: Native WhatsApp Interactive Card with Channel Profile Picture + One-Tap "Copy Newsletter JID" button!
  // Only attempt when socket supports relayMessage (and if a picture exists, waUploadToServer so we never drop the DP).
  const canRelayInteractive =
    Boolean(targetNewsletterJid) &&
    typeof sock?.relayMessage === 'function' &&
    (!picUrl || typeof sock?.waUploadToServer === 'function');

  if (canRelayInteractive) {
    try {
      const interactiveResult = await sendInteractiveChannelCardWithCopy(
        sock,
        chatId,
        msg,
        card,
        targetNewsletterJid,
        picBuf,
        picUrl
      );
      if (interactiveResult?.sentInteractive) {
        return interactiveResult;
      }
    } catch {}
  }

  // Fallback 1: Image + Caption card (when relayMessage isn't supported or interactive relay fails)
  if (picUrl && typeof sock?.sendMessage === 'function') {
    if (picBuf) {
      try {
        await sock.sendMessage(chatId, { image: picBuf, caption: card }, { quoted: msg });
        return { sentImage: true, sentInteractive: false, picUrl };
      } catch {}
    }

    try {
      await withTimeout(
        sock.sendMessage(chatId, { image: { url: picUrl }, caption: card }, { quoted: msg }),
        3000,
        'Channel image send timeout'
      );
      return { sentImage: true, sentInteractive: false, picUrl };
    } catch {
      // Fall through to text reply
    }
  }

  // Fallback 2: Clean text card
  if (typeof fallbackReply === 'function') {
    await fallbackReply(card);
  } else if (typeof sock?.sendMessage === 'function') {
    await sock.sendMessage(chatId, { text: card }, { quoted: msg });
  }
  return { sentImage: false, sentInteractive: false, picUrl: '' };
}

module.exports = {
  gapMin,
  gapMax,
  num,
  ago,
  formatDate,
  decodeContentToUtf8,
  parseMexPayloadSafely,
  resolvePictureUrl,
  flat,
  postsOf,
  loadSaved,
  saveSaved,
  clearCache,
  metaByJid,
  resolveByInviteMultiStrategy,
  extractChannelTarget,
  formatMissingChannelLinkPrompt,
  resolve,
  decodeHtmlEntities,
  parseChannelWebHtml,
  fetchChannelWebPreview,
  formatChannelInfoCard,
  fetchChannelPictureUrl,
  sendChannelInfoCard,
};


