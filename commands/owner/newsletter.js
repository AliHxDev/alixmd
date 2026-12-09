/**
 * Newsletter Command - Get newsletter JID & channel information from WhatsApp channel link or forwarded post
 */
const channelTools = require('../../utils/channelTools');

module.exports = {
  name: 'newsletter',
  aliases: ['channel', 'channelinfo', 'nl'],
  category: 'owner',
  description: 'Get newsletter JID and full channel information from WhatsApp channel link or forwarded post',
  usage: '.newsletter <channel link | @newsletter | reply to forwarded post>',
  ownerOnly: false,
  async execute(sock, msg, args, extra) {
    try {
      const chatId = extra.from || msg.key.remoteJid;
      const argsText = Array.isArray(args) ? args.join(' ').trim() : String(args || '').trim();
      const target = channelTools.extractChannelTarget(msg, argsText);

      if (!target && !argsText) {
        return extra.reply(
          '❌ Please provide a WhatsApp channel link or reply to a forwarded channel post!\n\nExample:\n*.newsletter https://whatsapp.com/channel/0029Vb78kB48kyyJDcRGII1m*'
        );
      }

      const lookupInput = target?.inviteCode || target?.jid || argsText;
      const { jid, serverId, meta } = await channelTools.resolve(sock, lookupInput, { needMeta: true });

      if (!jid) {
        return extra.reply('❌ Newsletter not found! Please check the channel link and try again.');
      }

      const infoText = channelTools.formatChannelInfoCard(meta, {
        jid,
        inviteCode: target?.inviteCode || meta?.invite || '',
        serverId: target?.serverId || serverId || null,
        fallbackName: target?.forwardedName || 'WhatsApp Channel',
      });

      if (meta?.pictureUrl && typeof sock?.sendMessage === 'function') {
        try {
          await sock.sendMessage(
            chatId,
            {
              image: { url: meta.pictureUrl },
              caption: infoText,
            },
            { quoted: msg }
          );
          return;
        } catch {}
      }

      await extra.reply(infoText);
    } catch (error) {
      console.error('Newsletter command error:', error);
      await extra.reply(`❌ Failed to get newsletter information: ${error.message || 'Unknown error'}`);
    }
  },
};
