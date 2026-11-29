/**
 * ViewOnce Command - Reveal view-once messages
 */

const {
  extractContextInfo,
  resolveInspectedViewOnce,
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

      if (!ctx?.stanzaId || (!ctx?.quotedMessage && !ctx?.stanzaId)) {
        return await sock.sendMessage(
          chatId,
          { text: '🗑️ Reply to a *view-once* message to reveal it.' },
          { quoted: msg }
        );
      }

      const fullCtx = { ...ctx, remoteJid: chatId, remoteJidAlt: msg.key?.remoteJidAlt };
      const inspected = await resolveInspectedViewOnce(sock, fullCtx);
      if (!inspected.isViewOnce) {
        return await sock.sendMessage(
          chatId,
          { text: '❌ This is not a view-once message!' },
          { quoted: msg }
        );
      }

      const { buffer, inspected: resolved } = await downloadViewOnceMedia(sock, fullCtx, inspected);
      const payload = buildRevealedPayload(buffer, resolved);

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
