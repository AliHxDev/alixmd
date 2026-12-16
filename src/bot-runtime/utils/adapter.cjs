const config = require('../config.cjs');
const { downloadContentFromMessage } = require('../lib/baileysBridge.cjs');

let buffer = [];

function resetBuffer() {
  buffer = [];
}

function unwrapMessage(raw) {
  let m = raw;
  for (let i = 0; i < 6 && m && typeof m === 'object'; i++) {
    if (m.ephemeralMessage?.message) m = m.ephemeralMessage.message;
    else if (m.viewOnceMessage?.message) m = m.viewOnceMessage.message;
    else if (m.viewOnceMessageV2?.message) m = m.viewOnceMessageV2.message;
    else if (m.viewOnceMessageV2Extension?.message) m = m.viewOnceMessageV2Extension.message;
    else if (m.documentWithCaptionMessage?.message) m = m.documentWithCaptionMessage.message;
    else break;
  }
  return m;
}

function detectType(msgObj) {
  if (!msgObj || typeof msgObj !== 'object') return '';
  if (msgObj.imageMessage) return 'imageMessage';
  if (msgObj.videoMessage) return 'videoMessage';
  if (msgObj.audioMessage) return 'audioMessage';
  if (msgObj.stickerMessage) return 'stickerMessage';
  if (msgObj.documentMessage) return 'documentMessage';
  if (msgObj.extendedTextMessage) return 'extendedTextMessage';
  if (msgObj.conversation) return 'conversation';
  return Object.keys(msgObj)[0] || '';
}

function shortRepliedType(mtype) {
  if (!mtype) return '';
  if (mtype === 'imageMessage') return 'image';
  if (mtype === 'videoMessage') return 'video';
  if (mtype === 'audioMessage') return 'audio';
  if (mtype === 'stickerMessage') return 'sticker';
  if (mtype === 'documentMessage') return 'document';
  if (mtype === 'conversation' || mtype === 'extendedTextMessage') return 'text';
  return mtype.replace(/Message$/, '');
}

async function downloadBaileysMedia(innerMsg, mtype) {
  const streamType = mtype === 'imageMessage'
    ? 'image'
    : mtype === 'videoMessage'
    ? 'video'
    : mtype === 'audioMessage'
    ? 'audio'
    : mtype === 'stickerMessage'
    ? 'sticker'
    : 'document';
  const mediaNode = innerMsg[mtype] || innerMsg;
  const stream = await downloadContentFromMessage(mediaNode, streamType);
  const chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  return Buffer.concat(chunks);
}

function buildQuotedWrapper(msg) {
  const unwrapped = unwrapMessage(msg?.message);
  if (!unwrapped) return null;
  const ownType = detectType(unwrapped);
  const ctxInfo = unwrapped[ownType]?.contextInfo || unwrapped.extendedTextMessage?.contextInfo;
  if (!ctxInfo?.quotedMessage) return null;

  const qRaw = ctxInfo.quotedMessage;
  const qUnwrapped = unwrapMessage(qRaw);
  const qType = detectType(qUnwrapped);
  const innerNode = qUnwrapped?.[qType] || {};
  const shortType = shortRepliedType(qType);

  return {
    key: {
      remoteJid: ctxInfo.remoteJid || msg?.key?.remoteJid,
      id: ctxInfo.stanzaId,
      participant: ctxInfo.participant,
      fromMe: false,
    },
    id: ctxInfo.stanzaId,
    sender: ctxInfo.participant,
    participant: ctxInfo.participant,
    type: qType,
    mtype: shortType,
    mimetype: innerNode.mimetype || '',
    seconds: innerNode.seconds || 0,
    caption: innerNode.caption || '',
    text:
      qUnwrapped?.conversation ||
      qUnwrapped?.extendedTextMessage?.text ||
      innerNode.caption ||
      '',
    msg: {
      ...innerNode,
      ...qUnwrapped,
      key: {
        remoteJid: ctxInfo.remoteJid || msg?.key?.remoteJid,
        id: ctxInfo.stanzaId,
        participant: ctxInfo.participant,
        fromMe: false,
      },
      participant: ctxInfo.participant,
      sender: ctxInfo.participant,
      mimetype: innerNode.mimetype || '',
      seconds: innerNode.seconds || 0,
    },
    message: qRaw,
    quotedMessage: qRaw,
    imageMessage: qUnwrapped?.imageMessage,
    videoMessage: qUnwrapped?.videoMessage,
    audioMessage: qUnwrapped?.audioMessage,
    stickerMessage: qUnwrapped?.stickerMessage,
    documentMessage: qUnwrapped?.documentMessage,
    download: () => downloadBaileysMedia(qUnwrapped, qType),
  };
}

function buildAdapterContext(sock, msg, args, extra) {
  const from = extra.from || msg?.key?.remoteJid || '';
  const sender = extra.sender || msg?.key?.participant || from;
  const senderNumber = String(sender).split('@')[0].split(':')[0].replace(/\D/g, '');
  const qText = args.join(' ').trim();
  const quoted = extra.quoted || buildQuotedWrapper(msg);
  const ctxInfo =
    msg?.message?.extendedTextMessage?.contextInfo ||
    msg?.message?.imageMessage?.contextInfo ||
    msg?.message?.videoMessage?.contextInfo ||
    null;

  const reply = extra.reply || ((text, opts) => sock.sendMessage(from, { text: String(text) }, { quoted: msg, ...(opts || {}) }));
  const react = extra.react || ((emoji) => sock.sendMessage(from, { react: { text: emoji, key: msg.key } }).catch(() => {}));

  const mObj = {
    from,
    chat: from,
    remoteJid: from,
    sender,
    senderNumber,
    pushname: extra.pushName || msg?.pushName || 'User',
    pushName: extra.pushName || msg?.pushName || 'User',
    args,
    q: qText,
    text: qText,
    body: extra.rawText || `${extra.prefix || '.'}${extra.commandName || ''} ${qText}`.trim(),
    command: extra.commandName || '',
    commandName: extra.commandName || '',
    prefix: extra.prefix || config.prefix || '.',
    isGroup: Boolean(extra.isGroup),
    isOwner: Boolean(extra.isOwner),
    isCreator: Boolean(extra.isOwner),
    isSudo: Boolean(extra.isSudo),
    isAdmins: Boolean(extra.isAdmin),
    isAdmin: Boolean(extra.isAdmin),
    isBotAdmins: Boolean(extra.isBotAdmin),
    isBotAdmin: Boolean(extra.isBotAdmin),
    isMe: Boolean(msg?.key?.fromMe),
    groupMetadata: extra.groupMetadata || null,
    participants: extra.participants || extra.groupMetadata?.participants || [],
    mentionedJid: ctxInfo?.mentionedJid || [],
    isReply: Boolean(quoted),
    quoted,
    quotedMessage: quoted?.quotedMessage || ctxInfo?.quotedMessage || null,
    repliedType: quoted?.mtype || '',
    type: quoted?.type || detectType(msg?.message),
    key: msg?.key,
    message: msg?.message,
    reply,
    react,
    sock,
    conn: sock,
    client: sock,
    bot: sock,
    sendMessage: typeof sock?.sendMessage === 'function' ? sock.sendMessage.bind(sock) : undefined,
    botName: extra.botName || config.botName,
    sessionPhone: extra.sessionPhone || sock?.__sessionPhoneOverride || '',
    botNumber: extra.botNumber || sock?.user?.id || '',
    ownerPhone: extra.ownerPhone || '',
    config,
  };

  if (msg && typeof msg === 'object') {
    if (!msg.quoted && quoted) msg.quoted = quoted;
    if (typeof msg.reply !== 'function') msg.reply = reply;
    if (!msg.sender) msg.sender = sender;
    if (sock) {
      for (const k of ['sock', 'conn', 'client']) {
        if (!(k in msg)) {
          try {
            Object.defineProperty(msg, k, {
              value: sock,
              enumerable: false,
              configurable: true,
              writable: true,
            });
          } catch {}
        }
      }
    }
  }

  return mObj;
}

function normalizeMeta(meta, fn, kind = 'cmd') {
  const name = String(meta.pattern || meta.name || '').trim().toLowerCase();
  if (!name) return null;
  const aliases = Array.isArray(meta.alias)
    ? meta.alias
    : Array.isArray(meta.aliases)
    ? meta.aliases
    : [];
  const cleanAliases = aliases.map((a) => String(a).trim().toLowerCase()).filter(Boolean);
  const category = String(meta.category || 'general').trim().toLowerCase();
  const description = String(meta.desc || meta.description || '').trim();
  const usage = String(meta.use || meta.usage || `.${name}`).trim();

  const access = String(meta.access || '').toLowerCase();
  const ownerOnly = Boolean(meta.ownerOnly || meta.isOwner || meta.fromMe || access === 'owner');
  const modOnly = Boolean(meta.modOnly || access === 'mod');
  const globalOwnerOnly = Boolean(meta.globalOwnerOnly || meta.isCreator);
  const groupOnly = Boolean(meta.groupOnly || meta.isGroup);
  const privateOnly = Boolean(meta.privateOnly || meta.isPrivate);
  const adminOnly = Boolean(meta.adminOnly || meta.isAdmin);
  const botAdminNeeded = Boolean(meta.botAdminNeeded || meta.isBotAdmin);

  return {
    name,
    aliases: cleanAliases,
    category,
    description,
    usage,
    react: meta.react || null,
    ownerOnly,
    modOnly,
    globalOwnerOnly,
    groupOnly,
    privateOnly,
    adminOnly,
    botAdminNeeded,
    hidden: Boolean(meta.hidden),
    feature: meta.feature || null,
    filename: meta.filename || null,
    async execute(sock, msg, args, extra) {
      if (meta.react && extra?.react) {
        extra.react(meta.react).catch(() => {});
      }
      if (kind === 'legacy') {
        const sig = meta.sig || 'args';
        if (sig === 'basic') {
          return fn(sock, extra.from, msg, extra);
        }
        return fn(sock, extra.from, msg, args, extra);
      }
      const ctx = buildAdapterContext(sock, msg, args, extra);
      return fn(sock, msg, ctx, ctx);
    },
  };
}

function define(meta, fn) {
  if (typeof meta === 'string' && typeof fn === 'function') {
    meta = { pattern: meta };
  }
  const normalized = normalizeMeta(meta || {}, fn, 'cmd');
  if (normalized) buffer.push(normalized);
  return normalized;
}

const cmd = define;

function flush() {
  const out = buffer;
  buffer = [];
  return out;
}

function legacy(fn, meta = {}) {
  const normalized = normalizeMeta(meta, fn, 'legacy');
  return normalized || { name: meta.name || '', execute: fn };
}

function fromObject(plugin) {
  if (!plugin || typeof plugin !== 'object') return plugin;
  if (typeof plugin.execute === 'function' && plugin.name) {
    return plugin;
  }
  const fn = plugin.function || plugin.execute || plugin.run || plugin.handler;
  if (typeof fn !== 'function') return plugin;
  return normalizeMeta(plugin, fn, 'cmd');
}

module.exports = {
  define,
  cmd,
  flush,
  legacy,
  fromObject,
  resetBuffer,
  buildQuotedWrapper,
  buildAdapterContext,
  get commands() {
    return buffer;
  },
};
