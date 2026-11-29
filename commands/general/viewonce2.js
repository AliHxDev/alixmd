const {
  extractContextInfo,
  resolveInspectedViewOnce,
  downloadViewOnceMedia,
  buildRevealedPayload,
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
      const ctx = extractContextInfo(msg);

      if (!ctx?.stanzaId) {
        return await sock.sendMessage(
          chatId,
          { text: '🗑️ Reply to a *view-once* message to reveal it in your self-chat.' },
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

      const __declared = Number(inspected.mediaNode?.fileLength?.toString?.() ?? 0) || 0;
      if (!require('../../utils/memoryGuard').canAllocate(__declared || 2 * 1024 * 1024)) {
        return await sock.sendMessage(
          msg.key.remoteJid,
          { text: '⚠️ Server memory is low right now. Please try again in a minute.' },
          { quoted: msg }
        );
      }

      const { buffer, inspected: resolved } = await downloadViewOnceMedia(sock, fullCtx, inspected);
      const payload = buildRevealedPayload(buffer, resolved);

      await sock.sendMessage(selfJid, payload);

      await sock.sendMessage(
        chatId,
        { text: 'ㅤ' },
        { quoted: msg }
      );
    } catch (error) {
      console.error('[viewonce2]', error);
      await sock.sendMessage(
        msg.key.remoteJid,
        { text: '❌ Failed to process: ' + (error.message || 'Unknown error') },
        { quoted: msg }
      );
    }
  },
};