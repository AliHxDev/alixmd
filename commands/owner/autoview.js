/**
 * AutoView - automatically view contacts' statuses (this session only)
 */
const { load, save } = require('../../utils/autostatus');
const config = require('../../config');

module.exports = {
  name: 'autoview',
  aliases: ['autoviewstatus', 'autoseen'],
  category: 'owner',
  description: 'Auto view statuses on/off (owner only)',
  usage: '.autoview on/off',
  ownerOnly: true,

  async execute(sock, msg, args, extra) {
    const cfg = load();
    const opt = String(args[0] || '').toLowerCase();
    if (opt !== 'on' && opt !== 'off') {
      return extra.reply(`👁️ *Auto view status*\n\nStatus: *${cfg.view ? 'ON ✅' : 'OFF ❌'}*\n\nUse: ${config.prefix}autoview on / off`);
    }
    cfg.view = opt === 'on';
    save(cfg);
    return extra.reply(`✅ Auto view status is now *${opt.toUpperCase()}*`);
  },
};
