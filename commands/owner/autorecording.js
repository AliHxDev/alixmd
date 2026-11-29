/**
 * AutoRecording - show "recording audio..." before a command answers (this session only)
 */
const config = require('../../config');

module.exports = {
  name: 'autorecording',
  aliases: ['arecording', 'autorecord'],
  category: 'owner',
  description: 'Show "recording audio..." before answering commands (owner only)',
  usage: '.autorecording on/off',
  ownerOnly: true,

  async execute(sock, msg, args, extra) {
    const opt = String(args[0] || '').toLowerCase();
    if (opt !== 'on' && opt !== 'off') {
      return extra.reply(`🎙️ *Auto recording*\n\nStatus: *${config.autoRecording ? 'ON ✅' : 'OFF ❌'}*\n\nUse: ${config.prefix}autorecording on / off`);
    }
    config.autoRecording = opt === 'on';
    return extra.reply(`✅ Auto recording is now *${opt.toUpperCase()}*`);
  },
};
