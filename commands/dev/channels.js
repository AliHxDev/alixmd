/**
 * .channels - list the WhatsApp channels this session's account owns / administers (checked live with WhatsApp).
 * Only this session's own account is queried.
 */
const config = require('../../config');
const cp = require('../../utils/channelPost');

module.exports = {
  name: 'channels',
  aliases: ['mychannels'],
  category: 'dev',
  description: 'List the channels this account owns/admins (use --sync to refresh)',
  usage: `${config.prefix}channels [--sync]`,
  ownerOnly: true,

  async execute(sock, msg, args, extra) {
    try {
      const list = await cp.myAdminChannels(sock, { force: args.includes('--sync') });
      if (!list.length) return extra.reply('ℹ️ This account is not owner/admin of any channel.');
      const rows = list.slice(0, 40).map((c, i) => `${i + 1}. ${c.name || c.jid}\n   ${c.jid} • ${c.role}${c.subscribers != null ? ` • ${c.subscribers} followers` : ''}`);
      await extra.reply(`*📢 My channels (${list.length})*\n\n${rows.join('\n')}${list.length > 40 ? `\n…and ${list.length - 40} more` : ''}`);
    } catch (e) {
      await extra.reply(`❌ Could not read channels: ${e.message}`);
    }
  },
};
