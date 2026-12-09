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
      const prefix = extra.prefix || '.';
      const argsText = Array.isArray(args) ? args.join(' ').trim() : String(args || '').trim();
      const target = channelTools.extractChannelTarget(msg, argsText);

      if (!target) {
        const saved = argsText ? channelTools.loadSaved()[argsText.toLowerCase()] : null;
        if (!saved) {
          return extra.reply(
            channelTools.formatMissingChannelLinkPrompt(extra.commandName || 'newsletter', prefix, Boolean(argsText))
          );
        }
      }

      const lookupInput = target?.inviteCode || target?.jid || argsText;
      const { jid, serverId, meta } = await channelTools.resolve(sock, lookupInput, {
        needMeta: true,
        requireInput: true,
      });

      if (!jid) {
        return extra.reply('❌ Newsletter not found! Please check the channel link and try again.');
      }

      if (meta && !meta.name && target?.forwardedName) {
        meta.name = target.forwardedName;
      }

      const infoText = channelTools.formatChannelInfoCard(meta, {
        jid,
        inviteCode: target?.inviteCode || meta?.invite || '',
        serverId: target?.serverId || serverId || null,
        fallbackName: target?.forwardedName || 'WhatsApp Channel',
      });

      await channelTools.sendChannelInfoCard(sock, chatId, msg, infoText, meta, jid, extra.reply);
    } catch (error) {
      console.error('Newsletter command error:', error);
      await extra.reply(`❌ Failed to get newsletter information: ${error.message || 'Unknown error'}`);
    }
  },
};
