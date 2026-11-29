/**
 * .customize — session owner customizes THIS session's bot (only visible/usable while the main owner has Customize ON)
 *   .customize                      show current values
 *   .customize name <text>          bot name
 *   .customize image                (send/reply to a picture) menu image
 *   .customize prefix <x>           command prefix
 *   .customize owner <text>         owner name shown in the menu
 *   .customize pack <text>          sticker pack name
 *   .customize channel <jid>        newsletter (channel) JID used in the menu
 * Sessions that were paired with `.pair` follow the look of the session that paired them.
 */
const config = require('../../config');
const registry = require('../../lib/commandRegistry');

module.exports = {
  name: 'customize',
  aliases: ['custom', 'mybot'],
  category: 'owner',
  description: 'Customize your bot: name, image, prefix, owner name, pack name, channel',
  usage: '.customize [name|image|prefix|owner|pack|channel] <value>',
  ownerOnly: true,
  feature: 'customize',

  async execute(sock, msg, args, extra) {
    const sub = String(args[0] || '').toLowerCase();
    const value = args.slice(1).join(' ').trim();
    const p = config.prefix;
    const owner = [].concat(config.ownerName || [])[0] || '-';

    if (!sub) {
      return extra.reply(
        `🎛️ *Customize your bot*\n\n` +
        `• Name: *${config.botName}*\n• Prefix: *${p}*\n• Owner name: *${owner}*\n• Pack name: *${config.packname || config.botName}*\n• Channel: ${config.newsletterJid || '-'}\n\n` +
        `*Change:*\n${p}customize name <text>\n${p}customize image  (send or reply to a picture)\n${p}customize prefix <x>\n${p}customize owner <text>\n${p}customize pack <text>\n${p}customize channel <jid>`);
    }
    if (sub === 'image') {
      const cmd = registry.commands.get('setmenuimage');
      return cmd ? cmd.execute(sock, msg, [], extra) : extra.reply('❌ Not available.');
    }
    if (!value) return extra.reply(`❌ Send a value. Example: ${p}customize ${sub} <value>`);

    if (sub === 'name') {
      if (value.length > 50) return extra.reply('❌ Name must be 50 characters or less.');
      config.botName = value;
      return extra.reply(`✅ Bot name: *${value}*`);
    }
    if (sub === 'prefix') {
      if (value.length > 3 || /\s/.test(value)) return extra.reply('❌ Prefix must be 1-3 characters without spaces.');
      config.prefix = value;
      return extra.reply(`✅ Prefix: ${value}`);
    }
    if (sub === 'owner') {
      if (value.length > 40) return extra.reply('❌ 40 characters at most.');
      config.ownerName = [value];
      return extra.reply(`✅ Owner name: *${value}*`);
    }
    if (sub === 'pack') {
      if (value.length > 40) return extra.reply('❌ 40 characters at most.');
      config.packname = value;
      return extra.reply(`✅ Sticker pack name: *${value}*`);
    }
    if (sub === 'channel') {
      if (!/^\d{10,}@newsletter$/.test(value)) return extra.reply('❌ Send a channel JID like 1203630xxxxxxxxx@newsletter');
      config.newsletterJid = value;
      return extra.reply('✅ Channel updated.');
    }
    return extra.reply(`❌ Unknown option. Send ${p}customize to see them.`);
  },
};
