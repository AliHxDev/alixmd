const {
  extractContextInfo,
  inspectViewOnceQuoted,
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

      if (!ctx?.quotedMessage || !ctx?.stanzaId) {
        return await sock.sendMessage(
          chatId,
          { text: '🗑️ Reply to a *view-once* message to reveal it in your self-chat.' },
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

      const __declared = Number(inspected.mediaNode?.fileLength?.toString?.() ?? 0) || 0;
      if (!require('../../utils/memoryGuard').canAllocate(__declared || 2 * 1024 * 1024)) {
        return await sock.sendMessage(
          msg.key.remoteJid,
          { text: '⚠️ Server memory is low right now. Please try again in a minute.' },
          { quoted: msg }
        );
      }

      const buffer = await downloadViewOnceMedia(sock, { ...ctx, remoteJid: chatId }, inspected);
      const payload = buildRevealedPayload(buffer, inspected);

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