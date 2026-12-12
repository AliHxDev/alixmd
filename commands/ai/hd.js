'use strict';

const config = require('../../config');
const { extractImageInput, enhanceImageBuffer } = require('../../utils/imageEnhance');

async function hdCommand(sock, from, msg, args = [], extra = {}) {
  const chatJid = from || extra?.from || msg?.key?.remoteJid;
  const botName = String(extra?.botName || config.botName || 'ALI-MD BOT').trim();

  try {
    await sock.sendMessage(chatJid, { react: { text: '🖼️', key: msg.key } }).catch(() => {});

    const extracted = await extractImageInput(msg, extra, args);
    if (!extracted || !extracted.buffer?.length) {
      return await sock.sendMessage(
        chatJid,
        {
          text:
            `❌ ʀᴇᴘʟʏ ᴛᴏ ᴀɴ ɪᴍᴀɢᴇ ᴏʀ sᴇɴᴅ ᴀɴ ɪᴍᴀɢᴇ ᴡɪᴛʜ ᴄᴀᴘᴛɪᴏɴ.\n` +
            `📸 ᴛʜᴇɴ ᴜsᴇ *.hd*`,
        },
        { quoted: msg }
      );
    }

    const result = await enhanceImageBuffer(extracted.buffer, 'hd');

    await sock.sendMessage(
      chatJid,
      {
        image: result.buffer,
        caption:
          `‎*╭ׂ┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣┄─̇┄̣┄᛭*\n` +
          `‎*┋* *_${botName} ʜᴅ ᴄᴏɴᴠᴇʀᴛᴇʀ_*\n` +
          `‎*┋* 📐 ${result.originalWidth}×${result.originalHeight} ➔ ${result.width}×${result.height}\n` +
          `‎*┋┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣┄᛭*\n` +
          `‎*┋* *_ᴘᴏᴡᴇʀᴇᴅ ʙʏ ${botName}_*\n` +
          `‎*╰┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣┄᛭*`,
      },
      { quoted: msg }
    );

    await sock.sendMessage(chatJid, { react: { text: '✅', key: msg.key } }).catch(() => {});
  } catch (err) {
    console.error('[hd] Error:', err?.message || err);
    const errorMsg = String(err?.message || 'Failed to enhance image to HD.');

    await sock
      .sendMessage(
        chatJid,
        {
          text:
            `‎*╭┉┉┉┉◉◉◉┉┉┉┉┉┉┉┉┉┉━┈⍟*\n` +
            `‎*┋*  *_${botName} ʜᴅ_*\n` +
            `‎*┋┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━•⟢*\n` +
            `‎*┋⋄ ➠ ❌ ᴇʀʀᴏʀ: ${errorMsg}*\n` +
            `‎*╰┉┉┉┉◉◉◉┉┉┉┉┉┉┉┉┉━┈┈⍟*`,
        },
        { quoted: msg }
      )
      .catch(() => {});
    await sock.sendMessage(chatJid, { react: { text: '❌', key: msg.key } }).catch(() => {});
  }
}

module.exports = require('../../utils/adapter').legacy(hdCommand, {
  name: 'hd',
  aliases: ['hdr'],
  category: 'ai',
  access: 'public',
  sig: 'args',
});
