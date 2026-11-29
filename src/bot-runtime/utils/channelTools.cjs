const fs = require('fs');
const path = require('path');
const config = require('../config.cjs');
const sessionContext = require('../lib/sessionContext.cjs');

const gapMin = 2500;
const gapMax = 5500;

function num(n) {
  return Number(n || 0).toLocaleString('en-US');
}

function ago(ts) {
  if (!ts) return '-';
  const sec = Math.floor(Date.now() / 1000) - Number(ts);
  if (sec < 60) return `${Math.max(0, sec)}s ago`;
  if (sec < 3600) return `${Math.floor(sec / 60)}m ago`;
  if (sec < 86400) return `${Math.floor(sec / 3600)}h ago`;
  return `${Math.floor(sec / 86400)}d ago`;
}

function flat(m) {
  if (!m) return null;
  const tm = m.thread_metadata || m;
  return {
    id: m.id || m.jid,
    jid: m.id || m.jid,
    name: tm.name?.text || tm.name || m.name || '',
    description: tm.description?.text || tm.description || m.description || '',
    subscribers: Number(tm.subscribers_count || m.subscribers || 0),
    invite: tm.invite || m.invite || '',
    verified: tm.verification === 'VERIFIED' || Boolean(m.verified),
    created: tm.creation_time || m.created || 0,
    role: m.viewer_metadata?.role || m.role || '',
  };
}

function postsOf(res) {
  if (!res) return [];
  if (Array.isArray(res)) return res;
  if (Array.isArray(res.data)) return res.data;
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

async function metaByJid(sock, jid) {
  if (!sock?.newsletterMetadata) return null;
  const raw = await sock.newsletterMetadata('jid', jid);
  return flat(raw);
}

async function resolve(sock, input, opts = {}) {
  const clean = String(input || '').trim();
  let jid = null;
  let serverId = null;
  let meta = null;

  const linkMatch = clean.match(/whatsapp\.com\/channel\/([\w-]+)(?:\/(\d+))?/i);
  if (linkMatch) {
    const code = linkMatch[1];
    serverId = linkMatch[2] || null;
    if (sock?.newsletterMetadata) {
      meta = flat(await sock.newsletterMetadata('invite', code));
      jid = meta?.jid || null;
    }
  } else if (/@newsletter$/i.test(clean)) {
    jid = clean.toLowerCase();
  } else if (clean && loadSaved()[clean.toLowerCase()]) {
    jid = loadSaved()[clean.toLowerCase()].jid;
  } else if (!clean) {
    jid = config.newsletterJid;
  }

  if (!jid) throw new Error('Could not resolve channel JID.');
  if (opts.needMeta && !meta) {
    try {
      meta = await metaByJid(sock, jid);
    } catch {}
  }
  return { jid, serverId, meta };
}

module.exports = {
  gapMin,
  gapMax,
  num,
  ago,
  flat,
  postsOf,
  loadSaved,
  saveSaved,
  metaByJid,
  resolve,
};
