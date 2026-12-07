'use strict';

const { revealViewOnceCommand } = require('../../utils/viewOnceHelper');

module.exports = {
  name: 'vv2',
  aliases: ['vvdm', 'vvme'],
  category: 'general',
  description: 'Reveal a View-Once photo, video, video note, or voice note privately in your DM',
  usage: '.vv2 (reply to a view-once message)',

  async execute(sock, msg, args, extra) {
    await revealViewOnceCommand(sock, msg, extra, { mode: 'dm' });
  },
};
