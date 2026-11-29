const axios = require('axios');
const config = require('../config.cjs');

function createReactionCommand(opts = {}) {
  const pattern = String(opts.pattern || 'hug').toLowerCase();
  const gifName = opts.gif || pattern;
  const emoji = opts.emoji || '✨';
  const desc = opts.desc || `${pattern} reaction`;
  const captionFn = typeof opts.caption === 'function'
    ? opts.caption
    : (self, target) => (target ? `${emoji} ${self} ${pattern}s ${target}` : `${emoji} ${self} ${pattern}s`);

  return {
    name: pattern,
    aliases: Array.isArray(opts.aliases) ? opts.aliases : [],
    category: 'fun',
    description: desc,
    usage: `${config.prefix}${pattern} [@user]`,
    async execute(sock, msg, args, extra) {
      const ctx = msg?.message?.extendedTextMessage?.contextInfo;
      const mentioned = ctx?.mentionedJid || [];
      const targetJid = mentioned[0] || (ctx?.stanzaId ? ctx?.participant : null);
      const selfName = extra.pushName || `@${String(extra.sender).split('@')[0]}`;
      const targetName = targetJid ? `@${String(targetJid).split('@')[0]}` : null;
      const caption = captionFn(selfName, targetName);
      const mentions = [extra.sender, ...(targetJid ? [targetJid] : [])].filter(Boolean);

      try {
        const res = await axios.get(`https://api.waifu.pics/sfw/${encodeURIComponent(gifName)}`, { timeout: 10000 });
        const imgUrl = res.data?.url;
        if (imgUrl) {
          const bufRes = await axios.get(imgUrl, { responseType: 'arraybuffer', timeout: 15000 });
          const buf = Buffer.from(bufRes.data);
          if (/\.gif$/i.test(imgUrl)) {
            return sock.sendMessage(extra.from, { image: buf, caption, mentions }, { quoted: msg });
          }
          return sock.sendMessage(extra.from, { image: buf, caption, mentions }, { quoted: msg });
        }
      } catch {}

      return sock.sendMessage(extra.from, { text: caption, mentions }, { quoted: msg });
    },
  };
}

module.exports = createReactionCommand;
