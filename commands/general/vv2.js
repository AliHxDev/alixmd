/**
 * vv2 — reveal a view-once message into the command user's DM.
 * .vv still reveals it in the same chat.
 */

const {
  extractContextInfo,
  inspectViewOnceQuoted,
  downloadViewOnceMedia,
  buildRevealedPayload,
} = require('../../utils/viewOnceHelper');

function dmJid(extra, msg) {
  let jid = extra?.sender || msg.key.participant || msg.key.remoteJid || '';
  if (String(jid).endsWith('@g.us')) {
    jid = msg.key.participant || '';
  }
  return String(jid).replace(/:\d+@/, '@');
}

module.exports = {
  name: 'vv2',
  category: 'general',
  description: 'Reveal a view-once message into your DM',
  usage: '.vv2 (reply to view-once message)',

  async execute(sock, msg, args, extra) {
    const chatId = msg.key.remoteJid;
    const fail = (text) => sock.sendMessage(chatId, { text }, { quoted: msg });

    try {
      const ctx = extractContextInfo(msg);

      if (!ctx?.quotedMessage || !ctx?.stanzaId) {
        return fail('🗑️ Reply to a *view-once* message.\nIt will be sent to your DM.');
      }

      const inspected = inspectViewOnceQuoted(ctx.quotedMessage);
      if (!inspected.isViewOnce) {
        return fail('❌ This is not a view-once message!');
      }

      if (!inspected.mediaNode || !inspected.dlType) {
        return fail('❌ Unsupported view-once message type.');
      }

      const dest = dmJid(extra, msg);
      if (!dest || dest.endsWith('@g.us') || dest.endsWith('@broadcast')) {
        return fail('❌ Could not find your DM.');
      }

      const buffer = await downloadViewOnceMedia(sock, { ...ctx, remoteJid: chatId }, inspected);
      const payload = buildRevealedPayload(buffer, inspected);

      await sock.sendMessage(dest, payload);

      if (dest !== chatId) {
        await sock.sendMessage(chatId, { text: '✅ Sent to your DM.' }, { quoted: msg });
      }
    } catch (error) {
      console.error('Error in vv2 command:', error);
      await fail('❌ Error processing view-once message: ' + (error.message || 'Unknown error'));
    }
  },
};
