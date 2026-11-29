/**
 * AutoLike - automatically react to contacts' statuses (this session only)
 */
const { load, save } = require('../../utils/autostatus');
const config = require('../../config');

module.exports = {
  name: 'autolike',
  aliases: ['autostatusreact', 'autolikestatus'],
  category: 'owner',
  description: 'Auto react (like) to statuses on/off (owner only)',
  usage: '.autolike on/off',
  ownerOnly: true,

  async execute(sock, msg, args, extra) {
    const cfg = load();
    const opt = String(args[0] || '').toLowerCase();
    if (opt !== 'on' && opt !== 'off') {
      return extra.reply(`❤️ *Auto like status*\n\nStatus: *${cfg.react ? 'ON ✅' : 'OFF ❌'}*\n\nUse: ${config.prefix}autolike on / off`);
    }
    cfg.react = opt === 'on';
    save(cfg);
    return extra.reply(`✅ Auto like status is now *${opt.toUpperCase()}*`);
  },
};
