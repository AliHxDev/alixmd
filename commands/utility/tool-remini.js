// commands/utility/tool-remini.js - Fast & Reliable Remini / Enhance HD Upscaler
'use strict';

const config = require('../../config');
const { extractImageInput, enhanceImageBuffer } = require('../../utils/imageEnhance');
const { define: cmd } = require('../../utils/adapter');

cmd({
  pattern: 'remini',
  alias: ['enhance', 'upscale'],
  react: '✨',
  desc: 'Enhance and upscale photo quality to crisp HD',
  category: 'utility',
  use: '.remini [reply to image or send image with caption]',
  filename: __filename,
}, async (client, message, m) => {
  const chatJid = m?.chat || m?.from || message?.key?.remoteJid;
  const botName = String(m?.botName || config.botName || 'ALI-MD BOT').trim();

  try {
    const extracted = await extractImageInput(message, m, m?.args || m?.q || '');
    if (!extracted || !extracted.buffer?.length) {
      return await client.sendMessage(
        chatJid,
        {
          text:
            `❌ *Please reply to an image (or send a photo with caption .${m?.commandName || 'remini'}).*\n` +
            `Supported: Photos, View-Once images, Image documents, Stickers, or Image URLs.`,
        },
        { quoted: message }
      );
    }

    const result = await enhanceImageBuffer(extracted.buffer, m?.commandName || 'remini');

    await client.sendMessage(
      chatJid,
      {
        image: result.buffer,
        caption:
          `- *✅ Image Enhanced to HD Quality*\n` +
          `📐 *Resolution:* ${result.originalWidth}×${result.originalHeight} ➔ ${result.width}×${result.height}\n\n` +
          `🚀 _${botName}_`,
      },
      { quoted: message }
    );

    if (typeof m?.react === 'function') {
      await m.react('✅').catch(() => {});
    }
  } catch (error) {
    console.error('[remini/enhance] Error:', error);
    if (typeof m?.react === 'function') {
      await m.react('❌').catch(() => {});
    }
    const errText = `❌ Error: ${error?.message || 'Failed to enhance image.'}`;
    if (typeof m?.reply === 'function') {
      await m.reply(errText).catch(() => {});
    } else if (chatJid) {
      await client.sendMessage(chatJid, { text: errText }, { quoted: message }).catch(() => {});
    }
  }
});

module.exports = require('../../utils/adapter').flush();
