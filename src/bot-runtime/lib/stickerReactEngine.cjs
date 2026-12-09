'use strict';

/**
 * Sticker Saver & Multi-Sticker Reaction Engine (V2 User Isolated)
 * ============================================================================
 * - 100% User Personal Isolation (each user has their own private sticker pool)
 * - Auto-resolves & links WhatsApp LID <-> Phone JID permanently
 * - Atomic disk writes with rolling backup recovery (.bak)
 * - Supports both standard WebP stickers AND Lottie (.was) animated stickers
 * - Commands:
 *   - .sts [name] / .sts list / .sts del <name>
 *   - .rs [count] / .rs <name> [count] / .rs10 / .sreact / .was [name]
 *   - .stssend [name] / .getsticker [name] / .sendsts [name]
 * ============================================================================
 */

const fs = require('fs');
const path = require('path');
const { getBaileys, downloadContentFromMessage } = require('./baileysBridge.cjs');
const sessionContext = require('./sessionContext.cjs');

// In-memory group metadata cache (TTL: 5 minutes) to avoid socket flood
const groupMetaCache = new Map();
const GROUP_META_TTL_MS = 5 * 60 * 1000;

function safeJidNormalizedUser(jid) {
  if (!jid || typeof jid !== 'string') return '';
  try {
    const b = getBaileys();
    if (typeof b?.jidNormalizedUser === 'function') {
      return b.jidNormalizedUser(jid);
    }
  } catch {}
  return jid.replace(/:\d+@/, '@');
}

function getStoragePaths() {
  const baseDir = sessionContext.dbDir();
  const stickersDir = path.join(baseDir, 'stickers_vault');
  try {
    fs.mkdirSync(stickersDir, { recursive: true });
  } catch {}
  return {
    baseDir,
    stickersDir,
    stickersFile: path.join(baseDir, 'saved_stickers.json'),
    stickersBakFile: path.join(baseDir, 'saved_stickers.bak.json'),
  };
}

function toBase64(val) {
  if (!val) return '';
  if (Buffer.isBuffer(val)) return val.toString('base64');
  if (val instanceof Uint8Array) return Buffer.from(val).toString('base64');
  if (typeof val === 'string') return val;
  return '';
}

function ensureBuffer(val) {
  if (!val) return null;
  if (Buffer.isBuffer(val)) return val;
  if (val instanceof Uint8Array) return Buffer.from(val);
  if (typeof val === 'string') return Buffer.from(val, 'base64');
  if (val && typeof val === 'object' && val.type === 'Buffer' && Array.isArray(val.data)) {
    return Buffer.from(val.data);
  }
  return null;
}

async function streamToBuffer(stream) {
  const chunks = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

function unwrapMessageContent(raw) {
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

function getContextInfoFromMsg(msg) {
  const outer = unwrapMessageContent(msg?.message);
  return (
    outer?.extendedTextMessage?.contextInfo ||
    outer?.imageMessage?.contextInfo ||
    outer?.videoMessage?.contextInfo ||
    outer?.audioMessage?.contextInfo ||
    outer?.stickerMessage?.contextInfo ||
    outer?.documentMessage?.contextInfo ||
    null
  );
}

function migrateToV2(raw) {
  if (raw && raw._version === 2 && raw.users && typeof raw.users === 'object') {
    raw.identityMap = raw.identityMap || {};
    return raw;
  }

  const store = {
    _version: 2,
    users: {},
    identityMap: {},
  };

  if (raw && typeof raw === 'object') {
    for (const [key, item] of Object.entries(raw)) {
      if (key.startsWith('_') || !item || typeof item !== 'object') continue;
      const digitsCandidate = String(
        item.savedByDigits || item.savedByPhone || item.savedByLid || item.savedBy || ''
      ).replace(/[^0-9]/g, '');

      const ownerDigits = store.identityMap[digitsCandidate] || digitsCandidate || 'default';
      if (!store.users[ownerDigits]) {
        store.users[ownerDigits] = {
          canonicalId: ownerDigits,
          phone: item.savedByPhone || '',
          lid: item.savedByLid || '',
          latest: key,
          stickers: {},
        };
      }
      store.users[ownerDigits].stickers[key] = {
        ...item,
        name: key,
        savedByDigits: ownerDigits,
      };
      store.users[ownerDigits].latest = key;
    }
  }

  persistStickers(store);
  return store;
}

function loadSavedStickers() {
  const { stickersFile, stickersBakFile } = getStoragePaths();
  try {
    if (fs.existsSync(stickersFile)) {
      const data = JSON.parse(fs.readFileSync(stickersFile, 'utf8'));
      if (data && typeof data === 'object') {
        return migrateToV2(data);
      }
    }
  } catch (e) {
    console.warn('[StickerStore] Main file load failed, attempting backup:', e.message);
    try {
      if (fs.existsSync(stickersBakFile)) {
        const bakData = JSON.parse(fs.readFileSync(stickersBakFile, 'utf8'));
        if (bakData && typeof bakData === 'object') {
          return migrateToV2(bakData);
        }
      }
    } catch {}
  }

  return {
    _version: 2,
    users: {},
    identityMap: {},
  };
}

function persistStickers(store) {
  try {
    const { baseDir, stickersFile, stickersBakFile } = getStoragePaths();
    fs.mkdirSync(baseDir, { recursive: true });

    if (fs.existsSync(stickersFile)) {
      try {
        fs.copyFileSync(stickersFile, stickersBakFile);
      } catch {}
    }

    const tmpFile = path.join(
      baseDir,
      `saved_stickers_${Date.now()}_${Math.random().toString(36).slice(2, 6)}.tmp`
    );
    fs.writeFileSync(tmpFile, JSON.stringify(store || { _version: 2, users: {}, identityMap: {} }, null, 2), 'utf8');
    fs.renameSync(tmpFile, stickersFile);
    return true;
  } catch (e) {
    console.error('[StickerStore] Persist error:', e.message);
    return false;
  }
}

async function extractUserIdentifiers(sock, from, msg, store = null) {
  const rawSender =
    msg?.key?.participant ||
    msg?.participant ||
    (msg?.key?.fromMe ? sock?.user?.id : from) ||
    '';
  const cleanRaw = String(rawSender).split(':')[0];
  let phoneJid = '';
  let lidJid = '';

  if (cleanRaw.endsWith('@lid')) {
    lidJid = cleanRaw;
  } else if (cleanRaw.endsWith('@s.whatsapp.net')) {
    phoneJid = cleanRaw;
  }

  if (msg?.key?.fromMe && sock?.user) {
    if (sock.user.id) phoneJid = safeJidNormalizedUser(sock.user.id);
    if (sock.user.lid) lidJid = safeJidNormalizedUser(sock.user.lid);
  }

  let phoneDigits = phoneJid ? phoneJid.split('@')[0].replace(/[^0-9]/g, '') : '';
  let lidDigits = lidJid ? lidJid.split('@')[0].replace(/[^0-9]/g, '') : '';
  const rawDigits = cleanRaw.split('@')[0].replace(/[^0-9]/g, '');

  if (from && from.endsWith('@g.us') && typeof sock?.groupMetadata === 'function') {
    try {
      const now = Date.now();
      let meta = groupMetaCache.get(from);
      if (!meta || now - meta.cachedAt > GROUP_META_TTL_MS) {
        const fresh = await sock.groupMetadata(from).catch(() => null);
        if (fresh) {
          meta = { data: fresh, cachedAt: now };
          groupMetaCache.set(from, meta);
        }
      }

      if (meta?.data?.participants) {
        for (const part of meta.data.participants) {
          const pPhone = String(part.phoneNumber || part.id || '').split(':')[0].replace(/[^0-9]/g, '');
          const pLid = String(part.lid || '').split(':')[0].replace(/[^0-9]/g, '');

          if (store && store.identityMap && pPhone && pLid && pPhone !== pLid) {
            store.identityMap[pLid] = pPhone;
          }

          const pRawId = String(part.id || '').split(':')[0];
          const pRawLid = String(part.lid || '').split(':')[0];
          if (
            (pRawId && (pRawId === cleanRaw || pPhone === phoneDigits || pPhone === rawDigits)) ||
            (pRawLid && (pRawLid === cleanRaw || pLid === lidDigits || pLid === rawDigits))
          ) {
            if (part.id && String(part.id).endsWith('@s.whatsapp.net')) {
              phoneJid = safeJidNormalizedUser(part.id);
              phoneDigits = phoneJid.split('@')[0].replace(/[^0-9]/g, '');
            } else if (pPhone && pPhone.length >= 8 && pPhone.length <= 15) {
              phoneJid = `${pPhone}@s.whatsapp.net`;
              phoneDigits = pPhone;
            }
            if (part.lid) {
              lidJid = safeJidNormalizedUser(part.lid);
              lidDigits = lidJid.split('@')[0].replace(/[^0-9]/g, '');
            }
          }
        }
      }
    } catch {}
  }

  const activeStore = store || loadSavedStickers();
  if (!activeStore.identityMap) activeStore.identityMap = {};

  if (lidDigits && activeStore.identityMap[lidDigits]) {
    phoneDigits = phoneDigits || activeStore.identityMap[lidDigits];
  }
  if (phoneDigits && lidDigits && phoneDigits !== lidDigits) {
    activeStore.identityMap[lidDigits] = phoneDigits;
  }

  const canonicalId =
    phoneDigits ||
    (lidDigits ? activeStore.identityMap[lidDigits] || lidDigits : rawDigits) ||
    'unknown';

  // Auto-merge if user previously saved stickers under LID
  if (phoneDigits && lidDigits && phoneDigits !== lidDigits && activeStore.users) {
    if (activeStore.users[lidDigits] && !activeStore.users[phoneDigits]) {
      activeStore.users[phoneDigits] = {
        ...activeStore.users[lidDigits],
        canonicalId: phoneDigits,
        phone: phoneJid || `${phoneDigits}@s.whatsapp.net`,
      };
      delete activeStore.users[lidDigits];
      persistStickers(activeStore);
    } else if (activeStore.users[lidDigits] && activeStore.users[phoneDigits]) {
      Object.assign(activeStore.users[phoneDigits].stickers, activeStore.users[lidDigits].stickers);
      delete activeStore.users[lidDigits];
      persistStickers(activeStore);
    }
  }

  const allIds = new Set(
    [cleanRaw, phoneJid, lidJid, phoneDigits, lidDigits, rawDigits, canonicalId]
      .filter(Boolean)
      .map((s) => String(s).toLowerCase())
  );

  return {
    canonicalId,
    rawSender: cleanRaw,
    phoneJid,
    lidJid,
    phoneDigits,
    lidDigits,
    rawDigits,
    allIds,
  };
}

function getUserRecord(store, canonicalId) {
  if (!store.users) store.users = {};
  if (!store.users[canonicalId]) {
    store.users[canonicalId] = {
      canonicalId,
      stickers: {},
      latest: null,
    };
  }
  return store.users[canonicalId];
}

function isStickerOwnedByUser(s, userIds) {
  if (!s) return false;
  const sDigits = String(
    s.savedByDigits || s.savedByPhone || s.savedByLid || s.savedBy || ''
  ).replace(/[^0-9]/g, '');
  if (!sDigits) return false;

  if (typeof userIds === 'string') {
    return sDigits === userIds.replace(/[^0-9]/g, '');
  }
  if (userIds?.canonicalId && sDigits === userIds.canonicalId) return true;
  if (userIds?.allIds && userIds.allIds.has(sDigits)) return true;
  return false;
}

function getUserStickers(storeOrStickers, userIdsOrCanonicalId) {
  let canonicalId = null;
  if (typeof userIdsOrCanonicalId === 'string') {
    canonicalId = userIdsOrCanonicalId;
  } else if (userIdsOrCanonicalId?.canonicalId) {
    canonicalId = userIdsOrCanonicalId.canonicalId;
  }

  if (storeOrStickers?.users) {
    if (canonicalId && storeOrStickers.users[canonicalId]?.stickers) {
      return Object.keys(storeOrStickers.users[canonicalId].stickers);
    }
    if (userIdsOrCanonicalId?.allIds) {
      for (const id of userIdsOrCanonicalId.allIds) {
        if (storeOrStickers.users[id]?.stickers) {
          return Object.keys(storeOrStickers.users[id].stickers);
        }
      }
    }
    return [];
  }

  if (storeOrStickers && typeof storeOrStickers === 'object') {
    const keys = Object.keys(storeOrStickers).filter((k) => !k.startsWith('_'));
    if (!userIdsOrCanonicalId) return keys;
    return keys.filter((k) => isStickerOwnedByUser(storeOrStickers[k], userIdsOrCanonicalId));
  }

  return [];
}

function buildStickerPayloadFromRecord(s) {
  const isLottie = Boolean(s.isLottie || s.mimetype === 'application/was');
  const e2eKey = s.contextInfo?.mediaDomainInfo?.e2EeMediaKey || s.mediaKey;
  const obj = {
    url: s.url || '',
    fileSha256: ensureBuffer(s.fileSha256),
    fileEncSha256: ensureBuffer(s.fileEncSha256),
    mediaKey: ensureBuffer(s.mediaKey),
    fileLength: Number(s.fileLength) || (isLottie ? 203306 : 134248),
    height: Number(s.height) || (isLottie ? 64 : 512),
    width: Number(s.width) || (isLottie ? 64 : 512),
    mimetype: s.mimetype || (isLottie ? 'application/was' : 'image/webp'),
    directPath: s.directPath || '',
    isAnimated: Boolean(s.isAnimated || isLottie),
    isAvatar: Boolean(s.isAvatar),
    isLottie,
  };
  if (isLottie) {
    obj.premium = Number(s.premium || 1);
    obj.mediaKeyTimestamp = Number(s.mediaKeyTimestamp) || 1795153103;
    obj.stickerSentTs = String(s.stickerSentTs || Date.now());
    obj.contextInfo = {
      mediaDomainInfo: {
        mediaKeyDomain: 1,
        e2EeMediaKey: ensureBuffer(e2eKey) || ensureBuffer(s.mediaKey),
      },
    };
  }
  return { stickerObj: obj, isLottie };
}

/**
 * .sts / .savesticker
 */
async function saveStickerCommand(sock, from, msg, args = []) {
  try {
    const rawArgs = (args || []).map((a) => String(a).trim()).filter(Boolean);
    const firstArg = (rawArgs[0] || '').toLowerCase();

    const store = loadSavedStickers();
    const userIds = await extractUserIdentifiers(sock, from, msg, store);
    const userRecord = getUserRecord(store, userIds.canonicalId);
    userRecord.phone = userIds.phoneJid || userRecord.phone || '';
    userRecord.lid = userIds.lidJid || userRecord.lid || '';

    // 1. LIST MY STICKERS (.sts list)
    if (['list', 'all', 'ls', 'my'].includes(firstArg)) {
      const myStickerKeys = Object.keys(userRecord.stickers || {});

      if (myStickerKeys.length === 0) {
        return await sock.sendMessage(
          from,
          {
            text:
              `╭━━━〔 💾 *SAVED STICKERS MANAGER* 〕━━━┈⊷\n` +
              `┃ 📭 *Aapke personal collection mein abhi koi sticker nahi hai.*\n` +
              `┃\n` +
              `┃ 💡 *Sticker Save Karne Ka Tarika:*\n` +
              `┃ 1️⃣ Kisi bhi sticker ko *Reply* karein.\n` +
              `┃ 2️⃣ Type karein: *.sts <name>*  (e.g. *.sts dog* ya sirf *.sts*)\n` +
              `┃ 3️⃣ Phir message ko reply karke likhein: *.rs 5*\n` +
              `┃    ➜ *Aapke apne stickers react honge!*\n` +
              `╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┈⊷`,
          },
          { quoted: msg }
        );
      }

      let listText = `╭━━━〔 💾 *AAPKE PERSONAL STICKERS* 〕━━━┈⊷\n`;
      listText += `┃ 👤 *Total Stickers:* ${myStickerKeys.length}\n┃\n`;
      myStickerKeys.forEach((k, idx) => {
        const s = userRecord.stickers[k];
        const typeLabel = s.isLottie ? 'Lottie (.was)' : s.isAnimated ? 'Animated' : 'Static';
        listText += `┃  ${idx + 1}. *${k}* ➜ _${typeLabel}_\n`;
      });
      listText += `╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┈⊷\n\n`;
      listText += `💡 *React Karne Ke Tareeqay:*\n`;
      listText += `👉 *.rs 5*  _(Aapke apne ${myStickerKeys.length} stickers ka Mixup combo!)_\n`;
      listText += `👉 *.rs 10*  _(10 bar aapke stickers ka combo react)_\n`;
      const sampleKey = myStickerKeys[0];
      listText += `👉 *.rs ${sampleKey} 5*  _(Sirf ${sampleKey} react hoga)_\n`;
      listText += `👉 *.was*  _(Single sticker reaction)_\n`;
      listText += `👉 *.sts del ${sampleKey}*  _(Sticker delete karne ke liye)_`;

      return await sock.sendMessage(from, { text: listText }, { quoted: msg });
    }

    // 2. DELETE STICKER (.sts del <name>)
    if (['del', 'delete', 'remove', 'rm'].includes(firstArg)) {
      const targetName = (rawArgs[1] || '').toLowerCase().replace(/[^a-z0-9_-]/g, '');
      if (!targetName) {
        return await sock.sendMessage(
          from,
          { text: '❌ *Usage:* `.sts del <sticker_name>`\n\n💡 Example: `.sts del dog`' },
          { quoted: msg }
        );
      }

      if (!userRecord.stickers || !userRecord.stickers[targetName]) {
        return await sock.sendMessage(
          from,
          {
            text: `❌ Sticker *"${targetName}"* aapke personal collection mein nahi mila.\n\n💡 Apne saved stickers dekhne ke liye likhein: *.sts list*`,
          },
          { quoted: msg }
        );
      }

      const { stickersDir } = getStoragePaths();
      const localFile = userRecord.stickers[targetName].localFile;
      if (localFile) {
        try {
          fs.unlinkSync(path.join(stickersDir, localFile));
        } catch {}
      }

      delete userRecord.stickers[targetName];
      if (userRecord.latest === targetName) {
        const remaining = Object.keys(userRecord.stickers);
        userRecord.latest = remaining[remaining.length - 1] || null;
      }

      persistStickers(store);

      await sock.sendMessage(from, { react: { text: '🗑️', key: msg.key } }).catch(() => {});
      return await sock.sendMessage(
        from,
        { text: `✅ Sticker *"${targetName}"* aapke personal collection se kamyabi se delete ho gaya!` },
        { quoted: msg }
      );
    }

    // 3. SAVE STICKER (.sts [name])
    const ctx = getContextInfoFromMsg(msg);
    const quoted = unwrapMessageContent(ctx?.quotedMessage);
    const outer = unwrapMessageContent(msg?.message);

    const targetSticker =
      quoted?.lottieStickerMessage?.message?.stickerMessage ||
      quoted?.stickerMessage ||
      outer?.lottieStickerMessage?.message?.stickerMessage ||
      outer?.stickerMessage;

    const isLottie = Boolean(
      quoted?.lottieStickerMessage?.message?.stickerMessage ||
        outer?.lottieStickerMessage?.message?.stickerMessage ||
        targetSticker?.isLottie ||
        targetSticker?.mimetype === 'application/was'
    );

    if (!targetSticker) {
      return await sock.sendMessage(
        from,
        {
          text:
            `╭━━━〔 💾 *SAVE STICKER ENGINE* 〕━━━┈⊷\n` +
            `┃ 📌 *Sticker Save Karne Ka Tarika:*\n` +
            `┃ 1️⃣ Apne phone ke kisi bhi sticker ko *Reply* karein.\n` +
            `┃ 2️⃣ Type karein: *.sts <name>*\n` +
            `┃    Example: *.sts dog* ya *.sts fire* ya sirf *.sts*\n` +
            `┃\n` +
            `┃ 🔒 *100% Personal & Private:*\n` +
            `┃    Jo sticker aap save karenge wo sirf *Aapke*\n` +
            `┃    inbox aur account se react hoga (.rs).\n` +
            `┃\n` +
            `┃ 📋 *Commands:*\n` +
            `┃ 👉 *.sts list* ➜ Aapke saved stickers\n` +
            `┃ 👉 *.sts del <name>* ➜ Sticker delete karein\n` +
            `┃ 👉 *.rs 5* ➜ Apne stickers react karein\n` +
            `╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┈⊷`,
        },
        { quoted: msg }
      );
    }

    await sock.sendMessage(from, { react: { text: '⏳', key: msg.key } }).catch(() => {});

    let stickerName = (rawArgs[0] || '').toLowerCase().replace(/[^a-z0-9_-]/g, '');
    if (!stickerName) {
      const userExistingCount = Object.keys(userRecord.stickers || {}).length;
      let counter = userExistingCount + 1;
      while (userRecord.stickers && userRecord.stickers[`stk_${counter}`]) {
        counter++;
      }
      stickerName = `stk_${counter}`;
    }

    let stickerBuffer = null;
    try {
      const stream = await downloadContentFromMessage(targetSticker, 'sticker');
      stickerBuffer = await streamToBuffer(stream);
    } catch {}

    const { stickersDir } = getStoragePaths();
    const ext = isLottie ? 'was' : 'webp';
    const localFileName = `${userIds.canonicalId}_${stickerName}.${ext}`;
    const localFilePath = path.join(stickersDir, localFileName);

    if (stickerBuffer && stickerBuffer.length > 0) {
      try {
        await fs.promises.writeFile(localFilePath, stickerBuffer);
      } catch {}
    }

    const finalFileLength = targetSticker.fileLength
      ? Number(targetSticker.fileLength)
      : stickerBuffer?.length || (isLottie ? 203306 : 134248);

    userRecord.stickers[stickerName] = {
      name: stickerName,
      url: targetSticker.url || '',
      fileSha256: toBase64(targetSticker.fileSha256),
      fileEncSha256: toBase64(targetSticker.fileEncSha256),
      mediaKey: toBase64(targetSticker.mediaKey),
      fileLength: finalFileLength,
      height: Number(targetSticker.height) || (isLottie ? 64 : 512),
      width: Number(targetSticker.width) || (isLottie ? 64 : 512),
      mimetype: targetSticker.mimetype || (isLottie ? 'application/was' : 'image/webp'),
      directPath: targetSticker.directPath || '',
      isAnimated: Boolean(targetSticker.isAnimated || isLottie),
      isAvatar: Boolean(targetSticker.isAvatar),
      isLottie,
      premium: Number(targetSticker.premium || (isLottie ? 1 : 0)),
      savedAt: Date.now(),
      localFile: localFileName,
      savedByDigits: userIds.canonicalId,
      savedByPhone: userIds.phoneJid || '',
      savedByLid: userIds.lidJid || '',
      savedByPushName: msg.pushName || '',
    };

    userRecord.latest = stickerName;
    persistStickers(store);

    const myTotal = Object.keys(userRecord.stickers).length;
    await sock.sendMessage(from, { react: { text: '✅', key: msg.key } }).catch(() => {});

    return await sock.sendMessage(
      from,
      {
        text:
          `╭━━━〔 ✅ *STICKER SAVED TO YOUR PERSONAL POOL!* 〕━━━┈⊷\n` +
          `┃ 🏷️ *Name:* ${stickerName}\n` +
          `┃ ✨ *Type:* ${isLottie ? 'Lottie (.was)' : targetSticker.isAnimated ? 'Animated' : 'Static'}\n` +
          `┃ 👤 *Aapke Total Saved Stickers:* ${myTotal} Stickers\n` +
          `╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┈⊷\n\n` +
          `💡 *Ab kisi bhi message ko reply karke likhein:*\n` +
          `👉 *.rs 5*  _(Aapke save kiye hue ${myTotal} stickers ka Mixup/Combo react hoga!)_\n` +
          `👉 *.rs 10*  _(10 bar Mixup combo reaction)_\n` +
          `👉 *.rs ${stickerName} 5*  _(Sirf ${stickerName} react hoga)_\n` +
          `👉 *.was*  _(Single sticker reaction)_`,
      },
      { quoted: msg }
    );
  } catch (e) {
    console.error('[saveStickerCommand Error]:', e);
    await sock.sendMessage(from, { react: { text: '❌', key: msg.key } }).catch(() => {});
    return await sock.sendMessage(from, { text: `❌ Error: ${e.message}` }, { quoted: msg });
  }
}

/**
 * .rs / .rs10 / .sreact / .was
 */
async function repeatReactCommand(sock, from, msg, args = [], commandName = 'rs') {
  try {
    const rawArgs = (args || []).map((a) => String(a).trim()).filter(Boolean);
    const contextInfo = getContextInfoFromMsg(msg);
    const stanzaId = contextInfo?.stanzaId;
    const participant = contextInfo?.participant;
    const quotedMsgContent = unwrapMessageContent(contextInfo?.quotedMessage);

    if (!stanzaId) {
      return await sock.sendMessage(
        from,
        {
          text:
            `╭━━━〔 ⚡ *STICKER REACTION (.rs)* 〕━━━┈⊷\n` +
            `┃ ⚠️ *Jis message par sticker react karna hai,*\n` +
            `┃    *us message ko Reply karein!*\n` +
            `┃\n` +
            `┃ 📌 *Syntax:*\n` +
            `┃ 👉 *.rs 5*  _(Aapke apne saved stickers ka Mixup/Combo react)_\n` +
            `┃ 👉 *.rs 10* / *.rs 20*  _(10 ya 20 bar stickers ka combo react)_\n` +
            `┃ 👉 *.rs <name> <times>*  _(e.g. *.rs dog 5* - Sirf ek sticker)_\n` +
            `┃ 👉 *.was*  _(Single sticker reaction)_\n` +
            `┃\n` +
            `┃ 💡 *Saved stickers dekhne ke liye:* *.sts list*\n` +
            `╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┈⊷`,
        },
        { quoted: msg }
      );
    }

    const cmdLower = String(commandName || 'rs').toLowerCase();
    let count = cmdLower === 'was' ? 1 : 5;
    let specifiedName = null;

    const numInCmd = cmdLower.replace(/[^0-9]/g, '');
    if (numInCmd) {
      count = parseInt(numInCmd, 10);
    }

    for (const arg of rawArgs) {
      const num = parseInt(arg, 10);
      if (!isNaN(num) && num > 0) {
        count = num;
      } else if (!specifiedName) {
        specifiedName = arg.toLowerCase().replace(/[^a-z0-9_-]/g, '');
      }
    }

    if (count < 1) count = 1;
    if (count > 20) count = 20;

    const isGroup = from.endsWith('@g.us');
    const myJid = sock.user?.id ? safeJidNormalizedUser(sock.user.id) : '';
    const myLid = sock.user?.lid ? safeJidNormalizedUser(sock.user.lid) : '';
    const quotedNorm = participant ? safeJidNormalizedUser(participant) : '';

    let isFromMe = false;
    if (quotedNorm) {
      if (quotedNorm === myJid || quotedNorm === myLid) {
        isFromMe = true;
      }
    } else if (!isGroup && msg.key.fromMe) {
      isFromMe = true;
    }

    let poolEntries = [];

    const quotedSticker =
      quotedMsgContent?.lottieStickerMessage?.message?.stickerMessage ||
      quotedMsgContent?.stickerMessage;

    if (quotedSticker && !specifiedName) {
      const isLottie = Boolean(
        quotedMsgContent?.lottieStickerMessage?.message?.stickerMessage ||
          quotedSticker.isLottie ||
          quotedSticker.mimetype === 'application/was'
      );
      poolEntries = [
        buildStickerPayloadFromRecord({
          ...quotedSticker,
          isLottie,
        }),
      ];
    } else {
      const store = loadSavedStickers();
      const userIds = await extractUserIdentifiers(sock, from, msg, store);
      const userRecord = getUserRecord(store, userIds.canonicalId);
      const userStickers = userRecord.stickers || {};
      const myKeys = Object.keys(userStickers);

      if (myKeys.length === 0) {
        return await sock.sendMessage(
          from,
          {
            text:
              `╭━━━〔 ⚠️ *NO PERSONAL STICKERS SAVED* 〕━━━┈⊷\n` +
              `┃ 👤 *Aapne abhi tak apna koi sticker save nahi kiya!*\n` +
              `┃\n` +
              `┃ 💡 *Apna Sticker Save Kaise Karein:*\n` +
              `┃ 1️⃣ Apne phone ke kisi bhi sticker ko *Reply* karein.\n` +
              `┃ 2️⃣ Type karein: *.sts*  (ya *.sts <name>*)\n` +
              `┃ 3️⃣ Phir message ko reply karke likhein: *.rs 5*\n` +
              `╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┈⊷`,
          },
          { quoted: msg }
        );
      }

      if (
        specifiedName &&
        !['my', 'mine', 'me', 'mix', 'combo', 'random', 'all'].includes(specifiedName)
      ) {
        const matchedKey = myKeys.find((k) => k.toLowerCase() === specifiedName);
        if (!matchedKey) {
          return await sock.sendMessage(
            from,
            {
              text:
                `❌ Sticker *"${specifiedName}"* aapke personal collection mein nahi mila!\n\n` +
                `💡 *Aapke apne stickers dekhne ke liye:* *.sts list*\n` +
                `👉 *Apne tamam stickers ka combo react karne ke liye:* *.rs 5*`,
            },
            { quoted: msg }
          );
        }
        poolEntries = [buildStickerPayloadFromRecord(userStickers[matchedKey])];
      } else {
        for (const k of myKeys) {
          const s = userStickers[k];
          if (s && (s.url || s.fileSha256)) {
            poolEntries.push(buildStickerPayloadFromRecord(s));
          }
        }
      }
    }

    if (!poolEntries.length) {
      return await sock.sendMessage(
        from,
        {
          text:
            `⚠️ *Koi valid sticker nahi mila!*\n` +
            `💡 Pehle kisi sticker ko reply karke *.sts* likhein, phir *.rs 5* karein.`,
        },
        { quoted: msg }
      );
    }

    await sock.sendMessage(from, { react: { text: '⚡', key: msg.key } }).catch(() => {});

    const targetKey = {
      remoteJid: from,
      fromMe: isFromMe,
      id: stanzaId,
      ...(isGroup && quotedNorm ? { participant: quotedNorm } : {}),
    };

    for (let i = 0; i < count; i++) {
      const entry = poolEntries[i % poolEntries.length];
      if (!entry) continue;

      const relayBody = entry.isLottie
        ? {
            messageContextInfo: {
              messageAssociation: {
                associationType: 11,
                parentMessageKey: targetKey,
              },
            },
            lottieStickerMessage: {
              message: {
                stickerMessage: entry.stickerObj,
              },
            },
          }
        : {
            messageContextInfo: {
              messageAssociation: {
                associationType: 11,
                parentMessageKey: targetKey,
              },
            },
            stickerMessage: entry.stickerObj,
          };

      try {
        await sock.relayMessage(from, relayBody, {});
      } catch {
        try {
          await sock.relayMessage(
            from,
            {
              messageContextInfo: {
                messageAssociation: {
                  associationType: 11,
                  parentMessageKey: targetKey,
                },
              },
              stickerMessage: entry.stickerObj,
            },
            {}
          );
        } catch (sendErr) {
          console.error(`[StickerReact Relay Error ${i + 1}]:`, sendErr?.message || sendErr);
        }
      }

      if (i < count - 1) {
        await new Promise((r) => setTimeout(r, 260));
      }
    }

    await autoDeleteCommandMessage(sock, from, msg);
  } catch (e) {
    console.error('[repeatReactCommand Error]:', e);
    await sock.sendMessage(from, { react: { text: '❌', key: msg.key } }).catch(() => {});
    return await sock.sendMessage(from, { text: `❌ Error: ${e.message}` }, { quoted: msg });
  }
}

/**
 * Safely deletes the command message after a sticker send/react finishes.
 */
async function autoDeleteCommandMessage(sock, from, msg) {
  if (!sock || typeof sock.sendMessage !== 'function' || !msg?.key?.id) return false;
  try {
    const deleteKey = {
      remoteJid: msg.key.remoteJid || from,
      fromMe: Boolean(msg.key.fromMe),
      id: msg.key.id,
      ...(msg.key.participant ? { participant: msg.key.participant } : {}),
    };
    await sock.sendMessage(from, { delete: deleteKey });
    return true;
  } catch {
    return false;
  }
}

/**
 * .stssend [name] | .getsticker [name] | .sendsts [name]
 */
async function sendSavedStickerCommand(sock, from, msg, args = []) {
  try {
    const store = loadSavedStickers();
    const userIds = await extractUserIdentifiers(sock, from, msg, store);
    const userRecord = getUserRecord(store, userIds.canonicalId);
    const userStickers = userRecord.stickers || {};
    const myKeys = Object.keys(userStickers);

    if (myKeys.length === 0) {
      return await sock.sendMessage(
        from,
        {
          text: `⚠️ *Aapka personal sticker collection khali hai!*\n💡 Pehle kisi sticker par reply karke *.sts [name]* likhein, phir *.stssend [name]* se direct send karein.`,
        },
        { quoted: msg }
      );
    }

    const requestedName = (args[0] || '').toLowerCase().replace(/[^a-z0-9_-]/g, '');
    const matchedKey = requestedName
      ? myKeys.find((k) => k.toLowerCase() === requestedName)
      : userRecord.latest && userStickers[userRecord.latest]
        ? userRecord.latest
        : myKeys[myKeys.length - 1];

    if (!matchedKey || !userStickers[matchedKey]) {
      return await sock.sendMessage(
        from,
        { text: `❌ Sticker *"${requestedName}"* nahi mila!\n📋 Apne stickers dekhne ke liye likhein: *.sts list*` },
        { quoted: msg }
      );
    }

    const s = userStickers[matchedKey];
    const { stickerObj, isLottie } = buildStickerPayloadFromRecord(s);
    const payload = isLottie
      ? { lottieStickerMessage: { message: { stickerMessage: stickerObj } } }
      : { stickerMessage: stickerObj };

    try {
      await sock.relayMessage(from, payload, {});
    } catch {
      const { stickersDir } = getStoragePaths();
      const localPath = s.localFile ? path.join(stickersDir, s.localFile) : '';
      if (localPath && fs.existsSync(localPath) && !isLottie) {
        const buf = fs.readFileSync(localPath);
        await sock.sendMessage(from, { sticker: buf }, { quoted: msg });
      } else {
        await sock.relayMessage(from, { stickerMessage: stickerObj }, {});
      }
    }

    await autoDeleteCommandMessage(sock, from, msg);
  } catch (e) {
    console.error('[sendSavedStickerCommand Error]:', e);
    return await sock.sendMessage(from, { text: `❌ Sticker send error: ${e.message}` }, { quoted: msg });
  }
}

module.exports = {
  saveStickerCommand,
  repeatReactCommand,
  sendSavedStickerCommand,
  autoDeleteCommandMessage,
  loadSavedStickers,
  persistStickers,
  saveSavedStickers: persistStickers,
  extractUserIdentifiers,
  isStickerOwnedByUser,
  getUserStickers,
  getUserRecord,
  safeJidNormalizedUser,
  toBase64,
  ensureBuffer,
  streamToBuffer,
  unwrapMessageContent,
  getContextInfoFromMsg,
  getStoragePaths,
};
