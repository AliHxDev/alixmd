'use strict';

const { revealViewOnceCommand } = require('../../utils/viewOnceHelper');

module.exports = {
  name: 'vv',
  aliases: ['viewonce', 'readvo', 'read', 'readviewonce'],
  category: 'general',
  description: 'Reveal a View-Once photo, video, video note, or voice note in the same chat',
  usage: '.vv (reply to a view-once message)',

  async execute(sock, msg, args, extra) {
    await revealViewOnceCommand(sock, msg, extra, { mode: 'chat' });
  },
};
