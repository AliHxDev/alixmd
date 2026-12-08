/**
 * Antibadword Command - Detect and moderate bad words (delete/warn/kick + custom word list)
 */

const database = require('../../database');

const DEFAULT_WORDS = [
  'fuck', 'bitch', 'asshole', 'bastard', 'motherfucker', 'madarchod',
  'bhenchod', 'chutiya', 'gandu', 'randi', 'harami', 'kamina', 'bsdk',
];

module.exports = {
  name: 'antibadword',
  aliases: ['antibad', 'nobadword', 'antigali'],
  category: 'admin',
  description: 'Configure anti-badword protection (delete/warn/kick + custom words)',
  usage: '.antibadword <on/off/warn/kick/delete/add/del/list>',
  groupOnly: true,
  adminOnly: true,
  botAdminNeeded: false,

  async execute(sock, msg, args, extra) {
    try {
      const p = extra.prefix || '.';
      const settings = database.getGroupSettings(extra.from);
      const customWords = Array.isArray(settings.badWords) ? settings.badWords : [];

      if (!args[0]) {
        const status = settings.antibadword ? '✅ ON' : '❌ OFF';
        const action = (settings.antibadwordAction || 'delete').toUpperCase();
        return extra.reply(
          `╭━━━〔 🤬 *ANTI-BADWORD PROTECTION* 〕━━━┈⊷\n` +
          `┃ 📡 *Status:* ${status}\n` +
          `┃ ⚡ *Action:* ${action}\n` +
          `┃ 📝 *Custom Words:* ${customWords.length} (+${DEFAULT_WORDS.length} built-in)\n` +
          `╰━━━━━━━━━━━━━━━━━━┈⊷\n\n` +
          `📌 *Commands:*\n` +
          `• *${p}antibadword on* / *off*\n` +
          `• *${p}antibadword warn* — Delete + Warn (3 warns = Kick)\n` +
          `• *${p}antibadword kick* — Delete + Instant Kick\n` +
          `• *${p}antibadword delete* — Delete message only\n` +
          `• *${p}antibadword add <word>* — Add custom bad word\n` +
          `• *${p}antibadword del <word>* — Remove custom bad word\n` +
          `• *${p}antibadword list* — View active words`
        );
      }

      const opt = args[0].toLowerCase();

      if (opt === 'on') {
        database.updateGroupSettings(extra.from, { antibadword: true });
        return extra.reply(
          `✅ *Anti-Badword Enabled!*\n` +
          `• *Action:* ${(settings.antibadwordAction || 'delete').toUpperCase()}\n` +
          `Messages containing abusive/bad words will be moderated automatically.`
        );
      }

      if (opt === 'off') {
        database.updateGroupSettings(extra.from, { antibadword: false });
        return extra.reply('❌ *Anti-Badword Disabled.*');
      }

      if (['delete', 'warn', 'kick'].includes(opt)) {
        database.updateGroupSettings(extra.from, {
          antibadword: true,
          antibadwordAction: opt,
        });
        return extra.reply(`✅ *Anti-Badword Enabled (${opt.toUpperCase()})!*`);
      }

      if (opt === 'set') {
        const setAction = (args[1] || '').toLowerCase();
        if (!['delete', 'kick', 'warn'].includes(setAction)) {
          return extra.reply(`*Invalid action. Choose: ${p}antibadword set delete | warn | kick*`);
        }
        database.updateGroupSettings(extra.from, {
          antibadwordAction: setAction,
          antibadword: true,
        });
        return extra.reply(`✅ *Anti-Badword action set to ${setAction.toUpperCase()}*`);
      }

      if (opt === 'add') {
        const toAdd = args
          .slice(1)
          .map((w) => String(w || '').trim().toLowerCase())
          .filter((w) => w.length >= 2);
        if (!toAdd.length) {
          return extra.reply(`Usage: *${p}antibadword add <word>*`);
        }
        const merged = Array.from(new Set([...customWords, ...toAdd]));
        database.updateGroupSettings(extra.from, {
          antibadword: true,
          badWords: merged,
        });
        return extra.reply(`✅ Added *${toAdd.join(', ')}* to group bad-word list (${merged.length} custom words).`);
      }

      if (opt === 'del' || opt === 'remove' || opt === 'rm') {
        const target = String(args[1] || '').trim().toLowerCase();
        if (!target) {
          return extra.reply(`Usage: *${p}antibadword del <word>*`);
        }
        const filtered = customWords.filter((w) => String(w).toLowerCase() !== target);
        database.updateGroupSettings(extra.from, { badWords: filtered });
        return extra.reply(`🗑️ Removed *${target}* from custom bad-word list.`);
      }

      if (opt === 'get' || opt === 'list') {
        const status = settings.antibadword ? '✅ ON' : '❌ OFF';
        const action = (settings.antibadwordAction || 'delete').toUpperCase();
        return extra.reply(
          `🤬 *Anti-Badword Configuration*\n` +
          `• *Status:* ${status}\n` +
          `• *Action:* ${action}\n` +
          `• *Custom Words (${customWords.length}):* ${customWords.length ? customWords.join(', ') : 'None'}\n` +
          `• *Built-in Filter:* Active (${DEFAULT_WORDS.length} Urdu/Hindi/English bad words)`
        );
      }

      return extra.reply(`*Use ${p}antibadword for usage options.*`);
    } catch (error) {
      await extra.reply(`❌ Error: ${error.message}`);
    }
  },
};
