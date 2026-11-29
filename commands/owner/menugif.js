/**
 * Menu animation (GIF): .setmenugif (reply to a GIF/short video) | .delmenugif | .menustyle gif|image|text
 * Saved in this session's database folder (so it is included in the GitHub backup).
 */
const fs = require('fs');
const { downloadMediaMessage } = require('@whiskeysockets/baileys');
const sc = require('../../lib/sessionContext');
const config = require('../../config');

const MAX_BYTES = 2 * 1024 * 1024; // larger files are not part of the backup

module.exports = [
  {
    name: 'setmenugif',
    aliases: ['setmenuanimation', 'menugif'],
    category: 'owner',
    description: 'Set the animated GIF of the menu (reply to a GIF / short video)',
    usage: '.setmenugif (reply to a GIF or short video, max 2 MB)',
    ownerOnly: true,
    async execute(sock, msg, args, extra) {
      try {
        const q = msg.message?.extendedTextMessage?.contextInfo?.quotedMessage;
        const vid = q?.videoMessage;
        if (!vid) return extra.reply('🎞️ Reply to a *GIF* or a short *video* with .setmenugif');
        if ((vid.seconds || 0) > 15) return extra.reply('❌ Use a clip of up to 15 seconds.');
        const buf = await downloadMediaMessage({ key: msg.key, message: q }, 'buffer', {}, { logger: undefined, reuploadRequest: sock.updateMediaMessage });
        if (!buf?.length) return extra.reply('❌ Could not download it. Try again.');
        if (buf.length > MAX_BYTES) return extra.reply(`❌ File is ${(buf.length / 1048576).toFixed(1)} MB. Please use one up to 2 MB.`);
        fs.mkdirSync(sc.dbDir(), { recursive: true });
        fs.writeFileSync(sc.dbFile('menu_gif.mp4'), buf);
        config.menuStyle = 'gif';
        return extra.reply(`✅ Menu GIF saved. Try ${config.prefix}menu`);
      } catch (e) { return extra.reply(`❌ ${e.message}`); }
    },
  },
  {
    name: 'delmenugif',
    aliases: ['resetmenugif'],
    category: 'owner',
    description: 'Go back to the default menu animation',
    usage: '.delmenugif',
    ownerOnly: true,
    async execute(sock, msg, args, extra) {
      try { fs.rmSync(sc.dbFile('menu_gif.mp4'), { force: true }); } catch {}
      return extra.reply('✅ The default menu animation is used again.');
    },
  },
  {
    name: 'menustyle',
    aliases: ['setmenustyle'],
    category: 'owner',
    description: 'Menu style: gif, image or text',
    usage: '.menustyle <gif|image|text>',
    ownerOnly: true,
    async execute(sock, msg, args, extra) {
      const v = String(args[0] || '').toLowerCase();
      if (!['gif', 'image', 'text'].includes(v)) return extra.reply(`🎨 Menu style: *${config.menuStyle || 'gif'}*\n\nChange: ${config.prefix}menustyle gif | image | text`);
      config.menuStyle = v;
      return extra.reply(`✅ Menu style: *${v}*`);
    },
  },
];
