'use strict';

/**
 * SAQIB PREMIUM LOTTIE ANIMATED STICKER ENGINE
 * ============================================================================
 * Official WhatsApp Vector Animated Lottie Sticker (application/was, isLottie: true)
 *
 * Commands:
 *  - .saqib / .saq / .saqibsticker / .saqsticker
 *  - .saqibsend / .saqsend / .sendlottie / .saqibdirect / .saqdirect
 *  - .saqibreact / .saqreact / .saqibofc
 *  - .lottie2 / .was2 / .premiumsticker / .lottiesticker
 * ============================================================================
 */

const fs = require('fs');
const path = require('path');
const config = require('../config.cjs');
const {
  loadSavedStickers,
  saveSavedStickers,
  extractUserIdentifiers,
  getUserRecord,
  safeJidNormalizedUser,
  ensureBuffer,
  getContextInfoFromMsg,
  getStoragePaths,
} = require('./stickerReactEngine.cjs');

const BACKUP_PAYLOAD_PATH = path.resolve(process.cwd(), 'data', 'famofc_sticker_payload.js');

/**
 * Built-in Official WhatsApp Vector Lottie (.was) Sticker Specification
 */
const DEFAULT_LOTTIE_DATA = {
  url: 'https://mmg.whatsapp.net/v/t62.15575-24/794216400_2681851755606780_6350216626531860890_n.enc?ccb=11-4&oh=01_Q5Aa6AFI7CtaCTex7vSp7AlDdsdj8W2YSMYAms_0gHHTx_1OyA&oe=6B275890&_nc_sid=5e03e0&mms3=true',
  fileSha256: 'dGTbwUdXJ/LwvvA3aJHZb0wX7k4dAONvAnfqpJwXcz0=',
  fileEncSha256: 'RJC8mqwEwC5tsNUWLiXe2/OF2Du4BTuEaZF/P9vtBXo=',
  mediaKey: 'QyeKmO8jYOnjHf6aWLFbRaC2aQm8PNAe8XS/ff4Vd+8=',
  mimetype: 'application/was',
  height: 64,
  width: 64,
  directPath: '/v/t62.15575-24/794216400_2681851755606780_6350216626531860890_n.enc?ccb=11-4&oh=01_Q5Aa6AFI7CtaCTex7vSp7AlDdsdj8W2YSMYAms_0gHHTx_1OyA&oe=6B275890&_nc_sid=5e03e0',
  fileLength: 203306,
  mediaKeyTimestamp: 1795153103,
  isAnimated: true,
  contextInfo: {
    mediaDomainInfo: {
      mediaKeyDomain: 1, // MEDIA_KEY_DOMAIN_E2EE
      e2EeMediaKey: 'QyeKmO8jYOnjHf6aWLFbRaC2aQm8PNAe8XS/ff4Vd+8=',
    },
  },
  stickerSentTs: '1795153161253',
  isAvatar: false,
  isAiSticker: false,
  isLottie: true,
  premium: 1,
};

function getStickerSpec() {
  try {
    if (fs.existsSync(BACKUP_PAYLOAD_PATH)) {
      delete require.cache[require.resolve(BACKUP_PAYLOAD_PATH)];
      const backup = require(BACKUP_PAYLOAD_PATH);
      const raw = backup?.message?.lottieStickerMessage?.message?.stickerMessage;
      if (raw && raw.url) {
        return { ...DEFAULT_LOTTIE_DATA, ...raw };
      }
    }
  } catch {}
  return { ...DEFAULT_LOTTIE_DATA };
}

function buildStickerMessageObject(spec) {
  const s = spec || getStickerSpec();
  const e2eKey = s.contextInfo?.mediaDomainInfo?.e2EeMediaKey;

  return {
    url: s.url,
    fileSha256: ensureBuffer(s.fileSha256),
    fileEncSha256: ensureBuffer(s.fileEncSha256),
    mediaKey: ensureBuffer(s.mediaKey),
    mimetype: s.mimetype || 'application/was',
    height: Number(s.height) || 64,
    width: Number(s.width) || 64,
    directPath: s.directPath,
    fileLength: Number(s.fileLength) || 203306,
    mediaKeyTimestamp: Number(s.mediaKeyTimestamp) || 1795153103,
    isAnimated: true,
    contextInfo: {
      mediaDomainInfo: {
        mediaKeyDomain: 1,
        e2EeMediaKey: ensureBuffer(e2eKey) || ensureBuffer(s.mediaKey),
      },
    },
    stickerSentTs: String(s.stickerSentTs || Date.now()),
    isAvatar: false,
    isAiSticker: false,
    isLottie: true,
    premium: 1,
  };
}

async function saqibLottieCommand(sock, from, msg, args = [], commandName = 'saqib') {
  try {
    const cmd = String(commandName || 'saqib').toLowerCase().trim();
    const sub = String(args[0] || '').toLowerCase().trim();
    const contextInfo = getContextInfoFromMsg(msg);
    const quoted = contextInfo?.quotedMessage;
    const stanzaId = contextInfo?.stanzaId;
    const participant = contextInfo?.participant;

    await sock.sendMessage(from, { react: { text: '✨', key: msg.key } }).catch(() => {});

    // 1. INFO / HELP Subcommand
    if (sub === 'info' || sub === 'help' || sub === 'specs') {
      const spec = getStickerSpec();
      const { stickersDir } = getStoragePaths();
      const localWasFile = path.join(stickersDir, 'famofc_lottie.was');
      const hasLocalFile = fs.existsSync(localWasFile);
      const localSize = hasLocalFile ? `${(fs.statSync(localWasFile).size / 1024).toFixed(1)} KB` : 'Cached online';
      const botName = config.botName || 'MR ALI MD';

      const card =
        `╭━━━〔 🌟 *SAQIB LOTTIE ANIMATED STICKER* 〕━━━┈⊷\n` +
        `┃ 🎭 *Format:* WhatsApp Native Vector Lottie (\`.was\`)\n` +
        `┃ 💎 *MIME:* \`${spec.mimetype}\`\n` +
        `┃ ⚡ *Engine:* Airbnb Lottie v2 (Vector Scalable)\n` +
        `┃ 📦 *Payload Size:* ${(spec.fileLength / 1024).toFixed(1)} KB (Local: ${localSize})\n` +
        `┃ 👑 *Tier:* Premium Level 1 (WhatsApp Official)\n` +
        `┃ 🔒 *Cipher:* AES256-CBC with E2EE Domain Key\n` +
        `┃ 🎨 *Dimensions:* ${spec.width}x${spec.height} (Infinite Vector DPI)\n` +
        `╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┈⊷\n` +
        `╭━━━〔 🚀 *AVAILABLE COMMANDS* 〕━━━┈⊷\n` +
        `┃ 🔹 *.saqib* / *.saq* : Send standalone animated Lottie sticker\n` +
        `┃ 🔹 *.saqreact* / *.saqibreact* (or reply to any message with *.saqib*):\n` +
        `┃    Attach Lottie sticker as reaction on that message!\n` +
        `┃ 🔹 *.saqibsend* / *.saqsend* / *.sendlottie* / *.saqibsticker* :\n` +
        `┃    Direct standalone animated Lottie sticker send karein (reply par bhi send hoga!)\n` +
        `┃ 🔹 *.saqib send* : Force standalone send even in reply\n` +
        `┃ 🔹 *.saqib save [name]* : Save into your personal \`.sts\` collection\n` +
        `┃ 🔹 *.saqib <number>* : Forward sticker to specific contact\n` +
        `┃ 🔹 *.lottie2* / *.was2* / *.premiumsticker* : Quick aliases\n` +
        `╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┈⊷\n` +
        `> ⚡ _Powered by ${botName}_`;

      return await sock.sendMessage(from, { text: card }, { quoted: msg });
    }

    // 2. SAVE Subcommand: Save into caller's private personal sticker pool
    if (sub === 'save' || sub === 'sts' || sub === 'add') {
      const customName = String(args[1] || 'saqib').toLowerCase().replace(/[^a-z0-9_-]/g, '') || 'saqib';
      const spec = getStickerSpec();
      const store = loadSavedStickers();
      const userIds = await extractUserIdentifiers(sock, from, msg, store);
      const userRecord = getUserRecord(store, userIds.canonicalId);

      if (!userRecord.stickers) userRecord.stickers = {};

      userRecord.stickers[customName] = {
        name: customName,
        url: spec.url,
        fileSha256: spec.fileSha256,
        fileEncSha256: spec.fileEncSha256,
        mediaKey: spec.mediaKey,
        fileLength: spec.fileLength,
        height: spec.height,
        width: spec.width,
        mimetype: spec.mimetype,
        directPath: spec.directPath,
        isAnimated: true,
        isAvatar: false,
        isLottie: true,
        premium: 1,
        savedAt: Date.now(),
        savedBy: userIds.canonicalId,
        savedByDigits: userIds.canonicalId,
      };
      userRecord.latest = customName;
      saveSavedStickers(store);

      return await sock.sendMessage(
        from,
        {
          text:
            `✅ *Saqib Lottie Sticker Saved Successfully!*\n\n` +
            `🏷️ *Name:* \`${customName}\`\n` +
            `💎 *Format:* WhatsApp Native Animated Lottie (\`.was\`)\n\n` +
            `💡 *How to use:*\n` +
            `• Reply to any message with: *.was ${customName}*\n` +
            `• Or use *.rs ${customName}* to react with it!`,
        },
        { quoted: msg }
      );
    }

    // 3. TARGET DESTINATION Subcommand (e.g. .saqib 923001234567)
    let targetDestination = from;
    const potentialNum = sub.replace(/[^0-9]/g, '');
    if (potentialNum.length >= 10 && potentialNum.length <= 15) {
      targetDestination = `${potentialNum}@s.whatsapp.net`;
    }

    const stickerObj = buildStickerMessageObject();

    // 4. REACTION MODE (Quoted message present OR user called .saqreact / .saqibreact)
    const isExplicitSend =
      sub === 'send' ||
      sub === 's' ||
      cmd === 'saqsticker' ||
      cmd === 'saqibsticker' ||
      cmd === 'saqibsend' ||
      cmd === 'saqsend' ||
      cmd === 'sendlottie' ||
      cmd === 'saqibdirect' ||
      cmd === 'saqdirect';

    const isExplicitReact =
      sub === 'react' ||
      sub === 'r' ||
      sub === 'reaction' ||
      cmd === 'saqreact' ||
      cmd === 'saqibreact';

    const hasQuoted = Boolean(stanzaId && (quoted || participant));

    if ((hasQuoted && !isExplicitSend) || isExplicitReact) {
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

      const reactPayload = {
        messageContextInfo: {
          messageAssociation: {
            associationType: 11, // STICKER_ANNOTATION
            parentMessageKey: targetKey,
          },
        },
        lottieStickerMessage: {
          message: {
            stickerMessage: stickerObj,
          },
        },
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
      return;
    }

    // 5. STANDALONE SEND MODE
    const standalonePayload = {
      lottieStickerMessage: {
        message: {
          stickerMessage: stickerObj,
        },
      },
    };

    try {
      await sock.relayMessage(targetDestination, standalonePayload, {});
    } catch {
      await sock.relayMessage(targetDestination, { stickerMessage: stickerObj }, {});
    }

    if (targetDestination !== from) {
      await sock
        .sendMessage(
          from,
          { text: `✅ *Saqib Lottie Sticker forwarded to:* +${potentialNum}` },
          { quoted: msg }
        )
        .catch(() => {});
    }
  } catch (err) {
    console.error('[SaqibLottie Command Error]:', err);
    await sock
      .sendMessage(
        from,
        { text: `❌ *Saqib Sticker Error:* ${err.message}\n\n💡 Try *.saqib info* for help.` },
        { quoted: msg }
      )
      .catch(() => {});
  }
}

module.exports = {
  saqibLottieCommand,
  getStickerSpec,
  buildStickerMessageObject,
  DEFAULT_LOTTIE_DATA,
};
