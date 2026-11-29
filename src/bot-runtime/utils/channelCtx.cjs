const config = require('../config.cjs');

function channelCtx() {
  if (!config.newsletterJid) return undefined;
  return {
    forwardingScore: 999,
    isForwarded: true,
    forwardedNewsletterMessageInfo: {
      newsletterJid: config.newsletterJid,
      newsletterName: config.channelName || config.botName || 'MR ALI MD',
      serverMessageId: 143,
    },
  };
}

module.exports = channelCtx;
