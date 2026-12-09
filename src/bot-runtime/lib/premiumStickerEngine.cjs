'use strict';

/**
 * PREMIUM STICKER VAULT & DYNAMIC REACTION ENGINE
 * ============================================================================
 * Allows users to save ANY Premium/Lottie/Animated Sticker into numbered slots
 * (Slot 1 to 10) and react onto replied messages or send them with instant
 * shortcut commands:
 *   - .saveprem [1-10] / .sprem / .setprem / .saveprs / .premsave
 *   - .prs1 .. .prs10  / .prem1 .. .prem10 / .prs [1-10]
 *   - .prs list / .saveprem list
 *   - .prs del [1-10] / .saveprem del [1-10]
 * ============================================================================
 */

const fs = require('fs');
const path = require('path');
const config = require('../config.cjs');
const { downloadContentFromMessage } = require('./baileysBridge.cjs');
const {
  extractUserIdentifiers,
  safeJidNormalizedUser,
  toBase64,
  ensureBuffer,
  streamToBuffer,
  unwrapMessageContent,
  getContextInfoFromMsg,
  getStoragePaths,
  autoDeleteCommandMessage,
} = require('./stickerReactEngine.cjs');
const { getStickerSpec } = require('./saqibLottieEngine.cjs');

function getPremiumPaths() {
  const { baseDir, stickersDir } = getStoragePaths();
  return {
    baseDir,
    stickersDir,
    premFile: path.join(baseDir, 'saved_premium_stickers.json'),
    premBakFile: path.join(baseDir, 'saved_premium_stickers.bak.json'),
  };
}

function loadPremiumStore() {
  const { premFile, premBakFile } = getPremiumPaths();
  try {
    if (fs.existsSync(premFile)) {
      const data = JSON.parse(fs.readFileSync(premFile, 'utf8'));
      if (data && typeof data === 'object') return data;
    }
  } catch (e1) {
    console.warn('[PremiumStickers] Main file load failed, attempting backup:', e1.message);
    try {
      if (fs.existsSync(premBakFile)) {
        const bak = JSON.parse(fs.readFileSync(premBakFile, 'utf8'));
        if (bak && typeof bak === 'object') return bak;
      }
    } catch {}
  }
  return { _version: 1, users: {} };
}

function savePremiumStore(store) {
  try {
    const { baseDir, premFile, premBakFile } = getPremiumPaths();
    fs.mkdirSync(baseDir, { recursive: true });
    const json = JSON.stringify(store || { _version: 1, users: {} }, null, 2);
    if (fs.existsSync(premFile)) {
      try {
        fs.copyFileSync(premFile, premBakFile);
      } catch {}
    }
    const tmpFile = path.join(
      baseDir,
      `saved_prem_${Date.now()}_${Math.random().toString(36).slice(2, 6)}.tmp`
    );
    fs.writeFileSync(tmpFile, json, 'utf8');
    fs.renameSync(tmpFile, premFile);
    return true;
  } catch (err) {
    console.error('[PremiumStickers] Save error:', err.message);
    return false;
  }
}

function getUserSlots(store, canonicalId) {
  if (!store.users) store.users = {};
  if (!store.users[canonicalId]) {
    store.users[canonicalId] = {
      canonicalId,
      slots: {},
      updatedAt: Date.now(),
    };
  }
  return store.users[canonicalId];
}

function extractStickerFromMsg(msg) {
  if (!msg) return null;

  const outer = unwrapMessageContent(msg.message);
  const contextInfo = getContextInfoFromMsg(msg);
  const quoted = unwrapMessageContent(contextInfo?.quotedMessage);

  if (quoted) {
    if (quoted.lottieStickerMessage?.message?.stickerMessage) {
      return {
        sticker: quoted.lottieStickerMessage.message.stickerMessage,
        isLottie: true,
        source: 'quoted_lottie',
      };
    }
    if (quoted.stickerMessage) {
      const sm = quoted.stickerMessage;
      const isLottie = Boolean(sm.isLottie || sm.mimetype === 'application/was');
      return {
        sticker: sm,
        isLottie,
        source: 'quoted_sticker',
      };
    }
  }

  if (outer?.lottieStickerMessage?.message?.stickerMessage) {
    return {
      sticker: outer.lottieStickerMessage.message.stickerMessage,
      isLottie: true,
      source: 'direct_lottie',
    };
  }
  if (outer?.stickerMessage) {
    const sm = outer.stickerMessage;
    const isLottie = Boolean(sm.isLottie || sm.mimetype === 'application/was');
    return {
      sticker: sm,
      isLottie,
      source: 'direct_sticker',
    };
  }

  return null;
}

async function listPremiumSlots(sock, from, msg, userRec) {
  const slots = userRec?.slots || {};
  let text = `╭━━━〔 💎 *AAPKE SAVED PREMIUM STICKERS* 〕━━━┈⊷\n`;

  for (let i = 1; i <= 10; i++) {
    const item = slots[i];
    if (item) {
      const t = item.isLottie ? '🔮 Lottie (.was)' : item.isAnimated ? '✨ Animated' : '🖼️ Static';
      text += `┃ 🔹 *Slot ${i}:* [ ${t} ] ➜ \`.prs${i}\`\n`;
    } else if (i === 1) {
      text += `┃ 🔹 *Slot 1:* [ 👑 Default ALI Lottie ] ➜ \`.prs1\`\n`;
    } else {
      text += `┃ ▫️ *Slot ${i}:* _Khali (Use .saveprem ${i})_\n`;
    }
  }

  text += `╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┈⊷\n\n`;
  text += `💡 *Commands Guide:*\n`;
  text += `👉 *.prs1* tak *.prs10* ➜ Message par sticker react karein\n`;
  text += `👉 *.prem1* tak *.prem10* ➜ Shortcut alias\n`;
  text += `👉 *.saveprem <1-10>* ➜ Reply karke new sticker save karein\n`;
  text += `👉 *.prs del <1-10>* ➜ Slot clear karein`;

  return await sock.sendMessage(from, { text }, { quoted: msg });
}

async function deletePremiumSlot(sock, from, msg, store, userRec, slotArg) {
  const slotToDel = parseInt(slotArg || '', 10);
  if (!slotToDel || slotToDel < 1 || slotToDel > 10) {
    return await sock.sendMessage(
      from,
      {
        text: '❌ *Slot number batayein delete karne ke liye! (1-10)*\n\nExample: `.saveprem del 2` ya `.prs del 2`',
      },
      { quoted: msg }
    );
  }

  if (userRec.slots[slotToDel]) {
    const s = userRec.slots[slotToDel];
    if (s.localFile) {
      const { stickersDir } = getPremiumPaths();
      try {
        fs.unlinkSync(path.join(stickersDir, s.localFile));
      } catch {}
    }
    delete userRec.slots[slotToDel];
    userRec.updatedAt = Date.now();
    savePremiumStore(store);
    await sock.sendMessage(from, { react: { text: '🗑️', key: msg.key } }).catch(() => {});
    return await sock.sendMessage(
      from,
      { text: `✅ *Slot ${slotToDel} se sticker delete kar diya gaya!*` },
      { quoted: msg }
    );
  }

  return await sock.sendMessage(
    from,
    { text: `⚠️ *Slot ${slotToDel} pehle se khali hai!*` },
    { quoted: msg }
  );
}

/**
 * SAVE PREMIUM STICKER COMMAND
 * .saveprem [1-10] / .sprem / .setprem / .saveprs / .premsave
 */
async function savePremiumCommand(sock, from, msg, args = []) {
  try {
    const store = loadPremiumStore();
    const userIds = await extractUserIdentifiers(sock, from, msg);
    const userRec = getUserSlots(store, userIds.canonicalId);
    const sub = String(args[0] || '').toLowerCase().trim();

    if (sub === 'list' || sub === 'ls' || sub === 'all') {
      return await listPremiumSlots(sock, from, msg, userRec);
    }

    if (sub === 'del' || sub === 'delete' || sub === 'rm') {
      return await deletePremiumSlot(sock, from, msg, store, userRec, args[1]);
    }

    const extracted = extractStickerFromMsg(msg);
    if (!extracted || !extracted.sticker) {
      const botName = config.botName || 'MR ALI MD';
      return await sock.sendMessage(
        from,
        {
          text:
            `╭━━━〔 💎 *SAVE PREMIUM STICKER* 〕━━━┈⊷\n` +
            `┃ 📌 *Sticker Save Karne Ka Tarika:*\n` +
            `┃ 1️⃣ Kisi bhi Animated / Premium / Lottie sticker ko *Reply* karein.\n` +
            `┃ 2️⃣ Type karein: *.saveprem [1-10]*\n` +
            `┃    Examples:\n` +
            `┃    • *.saveprem 1*  ➜ Slot 1 mein save karega\n` +
            `┃    • *.saveprem 2*  ➜ Slot 2 mein save karega\n` +
            `┃    • *.saveprem*    ➜ Agli khali slot mein save karega\n` +
            `┃\n` +
            `┃ ⚡ *React Karne Ka Tarika:*\n` +
            `┃    Kisi bhi message ko reply karke likhein:\n` +
            `┃    👉 *.prs1*  ya  *.prem1*  ➜ Slot 1 react hoga!\n` +
            `┃    👉 *.prs2*  ya  *.prem2*  ➜ Slot 2 react hoga!\n` +
            `┃    👉 *.prs3*  ya  *.prem3*  ➜ Slot 3 react hoga!\n` +
            `╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┈⊷\n` +
            `> ⚡ _Powered by ${botName}_`,
        },
        { quoted: msg }
      );
    }

    await sock.sendMessage(from, { react: { text: '⏳', key: msg.key } }).catch(() => {});

    const st = extracted.sticker;
    const isLottie = Boolean(extracted.isLottie || st.isLottie || st.mimetype === 'application/was');

    let targetSlot = parseInt(args[0] || '', 10);
    if (!targetSlot || isNaN(targetSlot) || targetSlot < 1 || targetSlot > 10) {
      targetSlot = 0;
      for (let i = 1; i <= 10; i++) {
        if (!userRec.slots[i]) {
          targetSlot = i;
          break;
        }
      }
      if (!targetSlot) targetSlot = 1;
    }

    let stickerBuffer = null;
    try {
      const stream = await downloadContentFromMessage(st, 'sticker');
      stickerBuffer = await streamToBuffer(stream);
    } catch {}

    const { stickersDir } = getPremiumPaths();
    const ext = isLottie ? 'was' : 'webp';
    const localFileName = `prem_${userIds.canonicalId}_slot${targetSlot}.${ext}`;
    const localFilePath = path.join(stickersDir, localFileName);

    if (stickerBuffer && stickerBuffer.length > 0) {
      try {
        await fs.promises.writeFile(localFilePath, stickerBuffer);
      } catch {}
    }

    const finalFileLength = st.fileLength
      ? Number(st.fileLength)
      : stickerBuffer?.length || 203306;
    const e2eKey = st.contextInfo?.mediaDomainInfo?.e2EeMediaKey || st.mediaKey;

    userRec.slots[targetSlot] = {
      slot: targetSlot,
      url: st.url || '',
      fileSha256: toBase64(st.fileSha256),
      fileEncSha256: toBase64(st.fileEncSha256),
      mediaKey: toBase64(st.mediaKey),
      fileLength: finalFileLength,
      height: Number(st.height) || (isLottie ? 64 : 512),
      width: Number(st.width) || (isLottie ? 64 : 512),
      mimetype: st.mimetype || (isLottie ? 'application/was' : 'image/webp'),
      directPath: st.directPath || '',
      isAnimated: Boolean(st.isAnimated || isLottie),
      isLottie,
      isAvatar: Boolean(st.isAvatar),
      premium: Number(st.premium || 1),
      mediaKeyTimestamp: Number(st.mediaKeyTimestamp) || Math.floor(Date.now() / 1000),
      contextInfo: {
        mediaDomainInfo: {
          mediaKeyDomain: 1,
          e2EeMediaKey: toBase64(e2eKey),
        },
      },
      stickerSentTs: String(st.stickerSentTs || Date.now()),
      localFile: localFileName,
      savedAt: Date.now(),
    };

    userRec.updatedAt = Date.now();
    savePremiumStore(store);

    await sock.sendMessage(from, { react: { text: '💎', key: msg.key } }).catch(() => {});

    const typeBadge = isLottie
      ? '🔮 Lottie Vector (.was)'
      : st.isAnimated
        ? '✨ Animated Sticker'
        : '🖼️ Static Sticker';

    return await sock.sendMessage(
      from,
      {
        text:
          `╭━━━〔 💎 *PREMIUM STICKER SAVED TO SLOT ${targetSlot}!* 〕━━━┈⊷\n` +
          `┃ 🔢 *Slot Number:* [ *Slot ${targetSlot}* ]\n` +
          `┃ 🎭 *Sticker Type:* ${typeBadge}\n` +
          `┃ 📦 *Size:* ${(finalFileLength / 1024).toFixed(1)} KB\n` +
          `┃ 👤 *Saved For:* You (100% Private to your account)\n` +
          `╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┈⊷\n\n` +
          `💡 *Ab kaise react karein?*\n` +
          `👉 Kisi bhi message ko reply karke likhein:\n` +
          `   *• .prs${targetSlot}*  ya  *• .prem${targetSlot}*\n` +
          `   ➜ *Ye sticker foran us message par react ho jayega!*\n\n` +
          `👉 Standalone bhejney ke liye:\n` +
          `   *• .prs${targetSlot} send*`,
      },
      { quoted: msg }
    );
  } catch (err) {
    console.error('[savePremiumCommand Error]:', err);
    await sock
      .sendMessage(from, { text: `❌ *Error saving premium sticker:* ${err.message}` }, { quoted: msg })
      .catch(() => {});
  }
}

/**
 * REACT OR SEND PREMIUM STICKER FROM SLOT (1 to 10)
 * .prs / .prs1 .. .prs10 / .prem / .prem1 .. .prem10
 */
async function reactPremiumCommand(sock, from, msg, args = [], commandName = 'prs1') {
  try {
    const cmd = String(commandName || 'prs1').toLowerCase().trim();
    const store = loadPremiumStore();
    const userIds = await extractUserIdentifiers(sock, from, msg);
    const userRec = getUserSlots(store, userIds.canonicalId);
    const sub = String(args[0] || '').toLowerCase().trim();

    if (sub === 'list' || sub === 'ls' || sub === 'all') {
      return await listPremiumSlots(sock, from, msg, userRec);
    }

    if (sub === 'del' || sub === 'delete' || sub === 'rm') {
      return await deletePremiumSlot(sock, from, msg, store, userRec, args[1]);
    }

    let slot = null;
    const match = cmd.match(/^(?:prs|prem)(\d+)$/);
    if (match) {
      slot = parseInt(match[1], 10);
    } else {
      const numArg = parseInt(args[0] || '', 10);
      if (numArg && numArg >= 1 && numArg <= 10) {
        slot = numArg;
      }
    }

    if (!slot || slot < 1 || slot > 10) slot = 1;

    let item = userRec.slots[slot];

    // Slot 1 default fallback: built-in SAQIB Lottie sticker
    if (!item && slot === 1) {
      const spec = getStickerSpec();
      item = {
        slot: 1,
        url: spec.url,
        fileSha256: spec.fileSha256,
        fileEncSha256: spec.fileEncSha256,
        mediaKey: spec.mediaKey,
        fileLength: spec.fileLength,
        height: spec.height,
        width: spec.width,
        mimetype: spec.mimetype || 'application/was',
        directPath: spec.directPath,
        isAnimated: true,
        isLottie: true,
        premium: 1,
        contextInfo: {
          mediaDomainInfo: {
            mediaKeyDomain: 1,
            e2EeMediaKey: spec.mediaKey,
          },
        },
        stickerSentTs: String(spec.stickerSentTs || Date.now()),
      };
    }

    if (!item) {
      return await sock.sendMessage(
        from,
        {
          text:
            `❌ *Slot ${slot} mein koi sticker save nahi hai!*\n\n` +
            `💡 *Save karne ke liye:*\n` +
            `Kisi bhi sticker ko *Reply* karein aur likhein:\n` +
            `👉 *.saveprem ${slot}*`,
        },
        { quoted: msg }
      );
    }

    const contextInfo = getContextInfoFromMsg(msg);
    const quoted = contextInfo?.quotedMessage;
    const stanzaId = contextInfo?.stanzaId;
    const participant = contextInfo?.participant;

    const isExplicitSend = args.some((a) => {
      const s = String(a).toLowerCase();
      return s === 'send' || s === 's';
    });
    const hasQuoted = Boolean(stanzaId && (quoted || participant));

    const isLottie = Boolean(item.isLottie || item.mimetype === 'application/was');
    const e2eKey = item.contextInfo?.mediaDomainInfo?.e2EeMediaKey || item.mediaKey;

    const stickerObj = {
      url: item.url,
      fileSha256: ensureBuffer(item.fileSha256),
      fileEncSha256: ensureBuffer(item.fileEncSha256),
      mediaKey: ensureBuffer(item.mediaKey),
      mimetype: item.mimetype || (isLottie ? 'application/was' : 'image/webp'),
      height: Number(item.height) || (isLottie ? 64 : 512),
      width: Number(item.width) || (isLottie ? 64 : 512),
      directPath: item.directPath,
      fileLength: Number(item.fileLength) || 203306,
      mediaKeyTimestamp: Number(item.mediaKeyTimestamp) || 1795153103,
      isAnimated: Boolean(item.isAnimated || isLottie),
      isLottie,
      isAvatar: Boolean(item.isAvatar),
      premium: Number(item.premium || 1),
      contextInfo: {
        mediaDomainInfo: {
          mediaKeyDomain: 1,
          e2EeMediaKey: ensureBuffer(e2eKey) || ensureBuffer(item.mediaKey),
        },
      },
      stickerSentTs: String(item.stickerSentTs || Date.now()),
    };

    // 1. REACTION MODE
    if (hasQuoted && !isExplicitSend) {
      const isGroup = from.endsWith('@g.us');
      const myJid = sock.user?.id ? safeJidNormalizedUser(sock.user.id) : '';
      const myLid = sock.user?.lid ? safeJidNormalizedUser(sock.user.lid) : '';
      const quotedNorm = participant ? safeJidNormalizedUser(participant) : '';

      let isFromMe = false;
      if (quotedNorm) {
        if (quotedNorm === myJid || quotedNorm === myLid) isFromMe = true;
      } else if (!isGroup && msg.key.fromMe) {
        isFromMe = true;
      }

      const targetKey = {
        remoteJid: from,
        fromMe: isFromMe,
        id: stanzaId || msg.key.id,
        ...(isGroup && quotedNorm ? { participant: quotedNorm } : {}),
      };

      const reactPayload = isLottie
        ? {
            messageContextInfo: {
              messageAssociation: {
                associationType: 11,
                parentMessageKey: targetKey,
              },
            },
            lottieStickerMessage: {
              message: {
                stickerMessage: stickerObj,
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
            stickerMessage: stickerObj,
          };

      try {
        await sock.relayMessage(from, reactPayload, {});
      } catch {
        await sock.relayMessage(
          from,
          {
            messageContextInfo: {
              messageAssociation: {
                associationType: 11,
                parentMessageKey: targetKey,
              },
            },
            stickerMessage: stickerObj,
          },
          {}
        );
      }
      if (stanzaId) {
        await autoDeleteCommandMessage(sock, from, msg);
      }
      return;
    }

    // 2. STANDALONE SEND MODE
    const standalonePayload = isLottie
      ? {
          lottieStickerMessage: {
            message: {
              stickerMessage: stickerObj,
            },
          },
        }
      : {
          stickerMessage: stickerObj,
        };

    try {
      await sock.relayMessage(from, standalonePayload, {});
    } catch {
      const { stickersDir } = getPremiumPaths();
      const localPath = item.localFile ? path.join(stickersDir, item.localFile) : '';
      if (localPath && fs.existsSync(localPath) && !isLottie) {
        const buf = fs.readFileSync(localPath);
        await sock.sendMessage(from, { sticker: buf }, { quoted: msg });
      } else {
        await sock.relayMessage(from, { stickerMessage: stickerObj }, {});
      }
    }

    await autoDeleteCommandMessage(sock, from, msg);
  } catch (err) {
    console.error('[reactPremiumCommand Error]:', err);
    await sock
      .sendMessage(from, { text: `❌ *Sticker Error:* ${err.message}` }, { quoted: msg })
      .catch(() => {});
  }
}

module.exports = {
  savePremiumCommand,
  reactPremiumCommand,
  loadPremiumStore,
  savePremiumStore,
  getUserSlots,
  extractStickerFromMsg,
};
