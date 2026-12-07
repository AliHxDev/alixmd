'use strict';

const { revealViewOnceCommand } = require('../../utils/viewOnceHelper');

module.exports = {
  name: 'viewonce2',
  aliases: ['readvo2', 'readvv', 'vvprivate'],
  category: 'general',
  description: 'Silently save a View-Once photo, video, video note, or voice note to your private DM',
  usage: '.viewonce2 (reply to a view-once message)',

  async execute(sock, msg, args, extra) {
    await revealViewOnceCommand(sock, msg, extra, { mode: 'silent_dm' });
  },
};
