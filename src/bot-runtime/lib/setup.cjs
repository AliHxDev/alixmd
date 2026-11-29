const adminSettings = require('./adminSettings.cjs');
const config = require('../config.cjs');
const channelTools = require('../utils/channelTools.cjs');

async function setChannel(sock, input) {
  const res = await channelTools.resolve(sock, input, { needMeta: true });
  const jid = res.jid;
  const name = res.meta?.name || config.channelName || 'Channel';
  const link = res.meta?.invite ? `https://whatsapp.com/channel/${res.meta.invite}` : config.channelLink;
  adminSettings.set(config.__base, 'newsletterJid', jid);
  adminSettings.set(config.__base, 'newsletterName', name);
  if (link) adminSettings.set(config.__base, 'channelLink', link);
  return { jid, name, link };
}

module.exports = { setChannel };
