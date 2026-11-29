/**
 * ViewOnce Command - Reveal view-once messages
 */

const {
  resolveContextOrLatestViewOnce,
  resolveInspectedViewOnce,
  downloadViewOnceMedia,
  buildRevealedPayload,
  sendWithQuoteFallback,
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
      const fullCtx = resolveContextOrLatestViewOnce(msg, chatId, msg.key?.remoteJidAlt);

      if (!fullCtx?.stanzaId) {
        return await sendWithQuoteFallback(
          sock,
          chatId,
          { text: '🗑️ Reply to a *view-once* message to reveal it.' },
          msg
        );
      }

      const inspected = await resolveInspectedViewOnce(sock, fullCtx);
      if (!inspected.isViewOnce) {
        return await sendWithQuoteFallback(
          sock,
          chatId,
          { text: '❌ This is not a view-once message!' },
          msg
        );
      }

      const { buffer, inspected: resolved } = await downloadViewOnceMedia(sock, fullCtx, inspected);
      const payload = buildRevealedPayload(buffer, resolved);

      await sendWithQuoteFallback(sock, chatId, payload, msg);
    } catch (error) {
      console.error('Error in viewonce command:', error);
      await sendWithQuoteFallback(
        sock,
        msg.key.remoteJid,
        {
          text:
            '❌ Error processing view-once message: ' +
            (error.message || 'Unknown error'),
        },
        msg
      );
    }
  },
};

