const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { downloadContentFromMessage } = require('../lib/baileysBridge.cjs');

const MEDIA_TYPES = ['imageMessage', 'videoMessage', 'audioMessage', 'documentMessage', 'stickerMessage'];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function unwrap(raw) {
  let m = raw;
  for (let i = 0; i < 5 && m; i++) {
    if (m.ephemeralMessage?.message) m = m.ephemeralMessage.message;
    else if (m.viewOnceMessage?.message) m = m.viewOnceMessage.message;
    else if (m.viewOnceMessageV2?.message) m = m.viewOnceMessageV2.message;
    else if (m.documentWithCaptionMessage?.message) m = m.documentWithCaptionMessage.message;
    else break;
  }
  return m;
}

function parseChannelLink(link) {
  const m = String(link || '').match(/whatsapp\.com\/channel\/([\w-]+)(?:\/(\d+))?/i);
  if (!m) return null;
  return { code: m[1], postId: m[2] || null };
}

function describeContent(message) {
  const u = unwrap(message);
  if (!u) return null;
  if (u.conversation) return { type: 'conversation', text: u.conversation };
  if (u.extendedTextMessage?.text) return { type: 'extendedTextMessage', text: u.extendedTextMessage.text };
  for (const t of MEDIA_TYPES) {
    if (u[t]) {
      return {
        type: t,
        caption: u[t].caption || '',
        mimetype: u[t].mimetype || '',
        fileName: u[t].fileName || '',
      };
    }
  }
  return { unsupported: true };
}

function fingerprint(post, filePath) {
  const h = crypto.createHash('sha1');
  h.update(JSON.stringify(post || {}));
  if (filePath && fs.existsSync(filePath)) {
    h.update(String(fs.statSync(filePath).size));
  }
  return h.digest('hex').slice(0, 16);
}

async function resolveInvite(sock, code) {
  const raw = await sock.newsletterMetadata('invite', code);
  return { jid: raw?.id || raw?.jid, name: raw?.thread_metadata?.name?.text || raw?.name || '' };
}

async function getPostById(sock, jid, postId) {
  if (!sock?.newsletterFetchMessages) throw new Error('Newsletter fetch not supported');
  const msgs = await sock.newsletterFetchMessages(jid, 20);
  const list = Array.isArray(msgs) ? msgs : msgs?.data || [];
  const found = list.find((x) => String(x.server_id || x.serverId) === String(postId));
  if (!found) throw new Error('Post not found');
  return found;
}

async function saveMedia(sock, key, message, tmpDir, prefixName) {
  try {
    const u = unwrap(message);
    const type = MEDIA_TYPES.find((t) => u?.[t]);
    if (!type) return null;
    const dlType = type.replace('Message', '');
    const stream = await downloadContentFromMessage(u[type], dlType);
    const chunks = [];
    for await (const c of stream) chunks.push(c);
    fs.mkdirSync(tmpDir, { recursive: true });
    const outPath = path.join(tmpDir, `${prefixName}.bin`);
    fs.writeFileSync(outPath, Buffer.concat(chunks));
    return { path: outPath };
  } catch {
    return null;
  }
}

async function myAdminChannels(sock) {
  try {
    if (typeof sock?.newsletterSubscribed === 'function') {
      const list = await sock.newsletterSubscribed();
      return (list || [])
        .filter((c) => ['OWNER', 'ADMIN'].includes(String(c.viewer_metadata?.role || '').toUpperCase()))
        .map((c) => ({ jid: c.id || c.jid, name: c.thread_metadata?.name?.text || c.name || '' }));
    }
  } catch {}
  return [];
}

async function postToChannel(sock, jid, post, filePath, opts = {}) {
  try {
    const ctx = opts.fwd ? { isForwarded: true, forwardingScore: 1 } : undefined;
    if (post.type === 'conversation' || post.type === 'extendedTextMessage') {
      const r = await sock.sendMessage(jid, { text: post.text || '', contextInfo: ctx });
      return { ok: true, serverId: r?.key?.id };
    }
    const buf = filePath && fs.existsSync(filePath) ? fs.readFileSync(filePath) : null;
    if (!buf) return { ok: false, error: 'Media missing' };
    const key = post.type === 'imageMessage' ? 'image' : post.type === 'videoMessage' ? 'video' : post.type === 'audioMessage' ? 'audio' : post.type === 'stickerMessage' ? 'sticker' : 'document';
    const payload = { [key]: buf, caption: post.caption || '', mimetype: post.mimetype || undefined, contextInfo: ctx };
    const r = await sock.sendMessage(jid, payload);
    return { ok: true, serverId: r?.key?.id };
  } catch (e) {
    return { ok: false, error: e?.message || 'Send failed' };
  }
}

module.exports = {
  MEDIA_TYPES,
  sleep,
  unwrap,
  parseChannelLink,
  describeContent,
  fingerprint,
  resolveInvite,
  getPostById,
  saveMedia,
  myAdminChannels,
  postToChannel,
};
