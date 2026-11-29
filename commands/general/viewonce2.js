const {
  resolveContextOrLatestViewOnce,
  resolveInspectedViewOnce,
  downloadViewOnceMedia,
  buildRevealedPayload,
  sendWithQuoteFallback,
} = require('../../utils/viewOnceHelper');

module.exports = {
  name: 'viewonce2',
  aliases: ['readvo2', 'readvv', 'vvprivate'],
  category: 'general',
  description: 'Reveal view-once media and send it to your own self-chat',
  usage: '.vv2 (reply to view-once message)',

  async execute(sock, msg, args, extra) {
    try {
      const chatId = msg.key.remoteJid;
      const selfJid = extra.sender;
      const fullCtx = resolveContextOrLatestViewOnce(msg, chatId, msg.key?.remoteJidAlt);

      if (!fullCtx?.stanzaId) {
        return await sendWithQuoteFallback(
          sock,
          chatId,
          { text: '🗑️ Reply to a *view-once* message to reveal it in your self-chat.' },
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

      const __declared = Number(inspected.mediaNode?.fileLength?.toString?.() ?? 0) || 0;
      if (!require('../../utils/memoryGuard').canAllocate(__declared || 2 * 1024 * 1024)) {
        return await sendWithQuoteFallback(
          sock,
          msg.key.remoteJid,
          { text: '⚠️ Server memory is low right now. Please try again in a minute.' },
          msg
        );
      }

      const { buffer, inspected: resolved } = await downloadViewOnceMedia(sock, fullCtx, inspected);
      const payload = buildRevealedPayload(buffer, resolved);

      await sock.sendMessage(selfJid, payload);

      await sendWithQuoteFallback(
        sock,
        chatId,
        { text: 'ㅤ' },
        msg
      );
    } catch (error) {
      console.error('[viewonce2]', error);
      await sendWithQuoteFallback(
        sock,
        msg.key.remoteJid,
        { text: '❌ Failed to process: ' + (error.message || 'Unknown error') },
        msg
      );
    }
  },
};