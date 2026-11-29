const database = require('../../database');
const config = require('../../config');
const { downloadMediaMessage } = require('@whiskeysockets/baileys');

const getBotJid = (sock) => {
  const id = sock.user?.id ? sock.user.id.split(':')[0] : null;
  return id ? `${id}@s.whatsapp.net` : null;
};

module.exports = {
  name: 'antiviewonce',
  aliases: ['avo'],
  category: 'group',
  description: 'Save view-once media by forwarding to the bot number',
  usage: '.antiviewonce <on/off/status>',

  async execute(sock, msg, args, extra) {
    try {
      const { from, reply, react } = extra;
      const sub = (args[0] || '').toLowerCase();
      const s = database.getChatSettings(from);

      if (!sub || sub === 'help') {
        return reply(`*AntiViewOnce*\n\n.antiviewonce on/off\n.antiviewonce status`);
      }

      await react('⏳');

      if (sub === 'on') {
        database.updateChatSettings(from, { antiviewonce: true });
        await reply('✅ AntiViewOnce enabled for this chat.');
      } else if (sub === 'off') {
        database.updateChatSettings(from, { antiviewonce: false });
        await reply('❌ AntiViewOnce disabled for this chat.');
      } else if (sub === 'status') {
        await reply(`AntiViewOnce: ${s.antiviewonce ? '✅ ON' : '❌ OFF'}`);
      } else {
        await reply('❌ Unknown option. Type: .antiviewonce help');
      }

      await react('✅');
    } catch (e) {
      await extra.reply(`❌ ${e.message}`);
      await extra.react('❌');
    }
  },

  async handleMessage(sock, msg, extra) {
    try {
      const from = extra.from;
      const s = database.getChatSettings(from);
      if (!s.antiviewonce) return;

      const { inspectViewOnceQuoted, downloadViewOnceMedia, buildRevealedPayload } = require('../../utils/viewOnceHelper');
      const inspected = inspectViewOnceQuoted(msg.message);
      if (!inspected.isViewOnce || !inspected.mediaNode) return;

      const botJid = getBotJid(sock);
      if (!botJid) return;

      const caption = inspected.mediaNode.caption || '';
      const header =
        `*AntiViewOnce*\n` +
        `From: ${from}\n` +
        `Sender: ${extra.sender?.split('@')[0] || 'unknown'}\n\n` +
        (caption ? `Caption:\n${caption}` : '');

      const buffer = await downloadViewOnceMedia(
        sock,
        { stanzaId: msg.key?.id, remoteJid: from, participant: msg.key?.participant, quotedMessage: msg.message },
        inspected
      );
      const payload = buildRevealedPayload(buffer, inspected);

      if (inspected.kind === 'audio') {
        await sock.sendMessage(botJid, { text: header.trim() });
        await sock.sendMessage(botJid, payload);
      } else if (inspected.kind === 'sticker') {
        await sock.sendMessage(botJid, { text: header.trim() });
        await sock.sendMessage(botJid, payload);
      } else {
        await sock.sendMessage(botJid, { ...payload, caption: header.trim() });
      }
    } catch {
      // ignore
    }
  }
};

