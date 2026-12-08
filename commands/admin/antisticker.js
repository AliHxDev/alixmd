/**
 * Antisticker Command - Toggle anti-sticker / anti-sticker-spam protection with delete/warn/kick
 */

const database = require('../../database');

module.exports = {
  name: 'antisticker',
  aliases: ['nosticker', 'antistickerspam'],
  category: 'admin',
  description: 'Configure anti-sticker & sticker-spam protection (delete/warn/kick)',
  usage: '.antisticker <on/off/spam/all/delete/warn/kick>',
  groupOnly: true,
  adminOnly: true,
  botAdminNeeded: false,

  async execute(sock, msg, args, extra) {
    try {
      const p = extra.prefix || '.';
      const settings = database.getGroupSettings(extra.from);
      const mode = settings.antistickerMode === 'spam' ? 'Spam Only (3+ in 10s)' : 'All Stickers';

      if (!args[0]) {
        const status = settings.antisticker ? '✅ ON' : '❌ OFF';
        const action = (settings.antistickerAction || 'delete').toUpperCase();
        return extra.reply(
          `╭━━━〔 🖼️ *ANTI-STICKER PROTECTION* 〕━━━┈⊷\n` +
          `┃ 📡 *Status:* ${status}\n` +
          `┃ 🎯 *Mode:* ${mode}\n` +
          `┃ ⚡ *Action:* ${action}\n` +
          `╰━━━━━━━━━━━━━━━━━━┈⊷\n\n` +
          `📌 *Commands:*\n` +
          `• *${p}antisticker on* / *off*\n` +
          `• *${p}antisticker spam* — Only block sticker spammers (3+ stickers in 10s)\n` +
          `• *${p}antisticker all* — Block all stickers (normal, animated & audio stickers)\n` +
          `• *${p}antisticker warn* — Delete + Warn (3 warns = Kick)\n` +
          `• *${p}antisticker kick* — Delete + Instant Kick\n` +
          `• *${p}antisticker delete* — Delete sticker only`
        );
      }

      const opt = args[0].toLowerCase();

      if (opt === 'on' || opt === 'all') {
        database.updateGroupSettings(extra.from, {
          antisticker: true,
          ...(opt === 'all' ? { antistickerMode: 'all' } : {}),
        });
        return extra.reply(
          `✅ *Anti-Sticker Enabled!*\n` +
          `• *Mode:* ${opt === 'all' || settings.antistickerMode !== 'spam' ? 'All Stickers (incl. Audio Stickers)' : 'Sticker Spam (3+ in 10s)'}\n` +
          `• *Action:* ${(settings.antistickerAction || 'delete').toUpperCase()}`
        );
      }

      if (opt === 'off') {
        database.updateGroupSettings(extra.from, { antisticker: false });
        return extra.reply('❌ *Anti-Sticker Disabled.*');
      }

      if (opt === 'spam') {
        const second = (args[1] || '').toLowerCase();
        const act = ['delete', 'warn', 'kick'].includes(second)
          ? second
          : settings.antistickerAction || 'warn';
        database.updateGroupSettings(extra.from, {
          antisticker: true,
          antistickerMode: 'spam',
          antistickerAction: act,
        });
        return extra.reply(
          `✅ *Anti-Sticker Spam Mode Enabled!*\n` +
          `• *Rule:* 3+ stickers within 10 seconds\n` +
          `• *Action:* ${act.toUpperCase()}`
        );
      }

      if (['delete', 'warn', 'kick'].includes(opt)) {
        database.updateGroupSettings(extra.from, {
          antisticker: true,
          antistickerAction: opt,
        });
        return extra.reply(`✅ *Anti-Sticker Enabled (${opt.toUpperCase()})!*`);
      }

      if (opt === 'set') {
        const setAction = (args[1] || '').toLowerCase();
        if (!['delete', 'warn', 'kick'].includes(setAction)) {
          return extra.reply(`*Invalid action. Choose: ${p}antisticker set delete | warn | kick*`);
        }

        database.updateGroupSettings(extra.from, {
          antistickerAction: setAction,
          antisticker: true,
        });
        return extra.reply(`✅ *Anti-Sticker action set to ${setAction.toUpperCase()}*`);
      }

      if (opt === 'get' || opt === 'status') {
        const status = settings.antisticker ? '✅ ON' : '❌ OFF';
        const action = (settings.antistickerAction || 'delete').toUpperCase();
        return extra.reply(
          `🖼️ *Anti-Sticker Configuration*\n• *Status:* ${status}\n• *Mode:* ${mode}\n• *Action:* ${action}`
        );
      }

      return extra.reply(`*Use ${p}antisticker for usage options.*`);
    } catch (error) {
      await extra.reply(`❌ Error: ${error.message}`);
    }
  },
};
