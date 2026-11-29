/**
 * ViewOnce Command - Reveal view-once messages
 */

const {
  extractContextInfo,
  inspectViewOnceQuoted,
  downloadViewOnceMedia,
  buildRevealedPayload,
} = require('../../utils/viewOnceHelper');

module.exports = {
  name: 'viewonce',
  aliases: ['readvo', 'read', 'vv', 'readviewonce'],
  category: 'general',
  description: 'Reveal view-once messages (images/videos/audio)',
  usage: '.viewonce (reply to view-once message)',

  async execute(sock, msg, args) {
    try {
      const chatId = msg.key.remoteJid;
      const ctx = extractContextInfo(msg);

      if (!ctx?.quotedMessage || !ctx?.stanzaId) {
        return await sock.sendMessage(
          chatId,
          { text: '🗑️ Reply to a *view-once* message to reveal it.' },
          { quoted: msg }
        );
      }

      const inspected = inspectViewOnceQuoted(ctx.quotedMessage);
      if (!inspected.isViewOnce) {
        return await sock.sendMessage(
          chatId,
          { text: '❌ This is not a view-once message!' },
          { quoted: msg }
        );
      }

      if (!inspected.mediaNode || !inspected.dlType) {
        return await sock.sendMessage(
          chatId,
          { text: '❌ Unsupported view-once message type.' },
          { quoted: msg }
        );
      }

      const buffer = await downloadViewOnceMedia(sock, { ...ctx, remoteJid: chatId }, inspected);
      const payload = buildRevealedPayload(buffer, inspected);

      await sock.sendMessage(chatId, payload, { quoted: msg });
    } catch (error) {
      console.error('Error in viewonce command:', error);
      await sock.sendMessage(
        msg.key.remoteJid,
        {
          text:
            '❌ Error processing view-once message: ' +
            (error.message || 'Unknown error'),
        },
        { quoted: msg }
      );
    }
  },
};
