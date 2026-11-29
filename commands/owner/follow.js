/**
 * Follow - follow a WhatsApp channel from THIS session only
 */
const config = require('../../config');

module.exports = {
  name: 'follow',
  aliases: ['followchannel'],
  category: 'owner',
  description: 'Follow a WhatsApp channel with this number (owner only)',
  usage: '.follow <channel link>',
  ownerOnly: true,

  async execute(sock, msg, args, extra) {
    const m = String(args[0] || '').match(/whatsapp\.com\/channel\/([A-Za-z0-9_-]+)/);
    if (!m) return extra.reply(`❌ Usage: ${config.prefix}follow https://whatsapp.com/channel/xxxxxxxx`);
    try {
      const meta = await sock.newsletterMetadata('invite', m[1]);
      const jid = meta?.id;
      if (!jid) return extra.reply('❌ Channel not found.');
      await sock.newsletterFollow(jid);
      return extra.reply(`✅ Followed: *${meta?.thread_metadata?.name?.text || jid}*`);
    } catch (e) {
      const t = String(e?.message || e);
      if (/already|subscribed|409/i.test(t)) return extra.reply('ℹ️ This number already follows that channel.');
      return extra.reply(`❌ Could not follow: ${t}`);
    }
  },
};
