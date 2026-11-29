/**
 * AutoTyping - show "typing..." before a command answers (this session only)
 */
const config = require('../../config');

module.exports = {
  name: 'autotyping',
  aliases: ['atyping'],
  category: 'owner',
  description: 'Show "typing..." before answering commands (owner only)',
  usage: '.autotyping on/off',
  ownerOnly: true,

  async execute(sock, msg, args, extra) {
    const opt = String(args[0] || '').toLowerCase();
    if (opt !== 'on' && opt !== 'off') {
      return extra.reply(`⌨️ *Auto typing*\n\nStatus: *${config.autoTyping ? 'ON ✅' : 'OFF ❌'}*\n\nUse: ${config.prefix}autotyping on / off`);
    }
    config.autoTyping = opt === 'on';
    return extra.reply(`✅ Auto typing is now *${opt.toUpperCase()}*`);
  },
};
