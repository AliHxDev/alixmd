/**
 * Get WhatsApp Channel ID (Newsletter JID), Info & Channel Profile Picture
 * Uses binary-safe multi-strategy channelTools resolver.
 */
const channelTools = require('../../utils/channelTools');

module.exports = {
  name: 'getcid',
  aliases: ['getchannelid', 'cid', 'channelid'],
  category: 'utility',
  ownerOnly: false,
  description: '📢 Get WhatsApp Channel Info, Profile Picture & Newsletter JID from invite link or forwarded post',
  usage: '.getcid <channel-invite-link> (or reply to forwarded channel post)',

  async execute(sock, msg, args, extra) {
    const { reply, react } = extra;
    const chatId = extra.from || msg.key.remoteJid;
    const prefix = extra.prefix || '.';
    const argsText = Array.isArray(args) ? args.join(' ').trim() : String(args || '').trim();
    const target = channelTools.extractChannelTarget(msg, argsText);

    if (!target) {
      const saved = argsText ? channelTools.loadSaved()[argsText.toLowerCase()] : null;
      if (!saved) {
        return reply(channelTools.formatMissingChannelLinkPrompt(extra.commandName || 'getcid', prefix, Boolean(argsText)));
      }
    }

    try {
      if (typeof react === 'function') void react('⏳').catch(() => {});
      const lookupInput = target?.inviteCode || target?.jid || argsText;
      const { jid, serverId, meta } = await channelTools.resolve(sock, lookupInput, {
        needMeta: true,
        requireInput: true,
      });

      if (!jid) {
        throw new Error('No channel information found.');
      }

      if (meta && !meta.name && target?.forwardedName) {
        meta.name = target.forwardedName;
      }

      const card = channelTools.formatChannelInfoCard(meta, {
        jid,
        inviteCode: target?.inviteCode || meta?.invite || '',
        serverId: target?.serverId || serverId || null,
        fallbackName: target?.forwardedName || 'WhatsApp Channel',
      });

      await channelTools.sendChannelInfoCard(sock, chatId, msg, card, meta, jid, reply);
      if (typeof react === 'function') void react('✅').catch(() => {});
    } catch (error) {
      console.error('Get channel ID error:', error);
      await reply(`❌ Failed to get channel info: ${error.message || 'Unknown error'}`);
      if (typeof react === 'function') void react('❌').catch(() => {});
    }
  }
};
