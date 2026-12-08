/**
 * Goodbye - Enable/disable goodbye messages
 */

const db = require('../../database');

module.exports = {
  name: 'goodbye',
  aliases: ['goodbyeon', 'goodbyeoff', 'left'],
  category: 'admin',
  desc: 'Enable/disable goodbye messages',
  usage: '.goodbye <on/off/set>',
  groupOnly: true,
  adminOnly: true,
  botAdminNeeded: false,
  execute: async (sock, msg, args, extra) => {
    try {
      const groupId = extra?.from || msg?.key?.remoteJid;
      const p = extra?.prefix || '.';
      const invokedCmd = String(extra?.commandName || '').toLowerCase();
      let action = args[0]?.toLowerCase();
      if (!action && invokedCmd === 'goodbyeon') action = 'on';
      if (!action && invokedCmd === 'goodbyeoff') action = 'off';

      const DEFAULT_GOODBYE_TEXT =
        `╭━━━〔 👋 *MEMBER LEFT GROUP* 👋 〕━━━┈⊷\n` +
        `┃ 👤 *Member:* @user\n` +
        `┃ 🏠 *Group:* *@group*\n` +
        `┃ 👥 *Remaining:* @count Members\n` +
        `┃ 🕒 *Left At:* @time\n` +
        `╰━━━━━━━━━━━━━━━━━━━━━━━┈⊷\n\n` +
        `🥀 *Allah Hafiz!* Humari duaen apke sath hain. Take care & best wishes! ✨`;

      if (!action) {
        const groupSettings = db.getGroupSettings(groupId);
        const status = groupSettings.goodbye ? '✅ ON' : '❌ OFF';
        const rawMsg = (groupSettings.goodbyeMessage || '').trim();
        const currentMsg =
          !rawMsg || rawMsg === '👋 Goodbye @user from *@group*.'
            ? DEFAULT_GOODBYE_TEXT
            : rawMsg;
        return await sock.sendMessage(
          groupId,
          {
            text:
              `╭━━━〔 👋 *GROUP GOODBYE SYSTEM* 〕━━━┈⊷\n` +
              `┃ 📡 *Status:* ${status}\n` +
              `╰━━━━━━━━━━━━━━━━━━┈⊷\n\n` +
              `📝 *Active Goodbye Message:*\n${currentMsg}\n\n` +
              `📌 *Commands:*\n` +
              `• *${p}goodbye on* — Enable goodbye card & message\n` +
              `• *${p}goodbye off* — Disable goodbye messages\n` +
              `• *${p}goodbye reset* — Restore default VIP goodbye message\n` +
              `• *${p}setgoodbye <text>* — Set custom message (@user, @group, @count, @time)`,
          },
          { quoted: msg }
        );
      }

      if (action === 'on' || action === 'enable' || action === '1' || action === 'true') {
        db.updateGroupSettings(groupId, { goodbye: true });
        return await sock.sendMessage(
          groupId,
          {
            text:
              `✅ *Goodbye Messages Enabled!*\n\n` +
              `Leaving or removed members will now receive a goodbye card with their profile picture & VIP farewell message.\n` +
              `💡 Customize text anytime: *${p}setgoodbye <text>* or *${p}goodbye reset*`,
          },
          { quoted: msg }
        );
      }

      if (action === 'off' || action === 'disable' || action === '0' || action === 'false') {
        db.updateGroupSettings(groupId, { goodbye: false });
        return await sock.sendMessage(
          groupId,
          {
            text: `❌ *Goodbye Messages Disabled!*`,
          },
          { quoted: msg }
        );
      }

      if (action === 'reset' || action === 'default') {
        db.updateGroupSettings(groupId, { goodbye: true, goodbyeMessage: '' });
        return await sock.sendMessage(
          groupId,
          {
            text: `✅ *Default VIP Goodbye Message Restored & Enabled!*\n\n${DEFAULT_GOODBYE_TEXT}`,
          },
          { quoted: msg }
        );
      }

      if (action === 'set') {
        const customText = args.slice(1).join(' ').trim();
        if (!customText) {
          return await sock.sendMessage(
            groupId,
            {
              text: `Usage: *${p}goodbye set Goodbye @user from @group!*`,
            },
            { quoted: msg }
          );
        }
        db.updateGroupSettings(groupId, { goodbye: true, goodbyeMessage: customText });
        return await sock.sendMessage(
          groupId,
          {
            text: `✅ *Goodbye Message Updated & Enabled!*\n\n📝 *Template:* ${customText}`,
          },
          { quoted: msg }
        );
      }

      const directCustom = args.join(' ').trim();
      if (directCustom.length > 3) {
        db.updateGroupSettings(groupId, { goodbye: true, goodbyeMessage: directCustom });
        return await sock.sendMessage(
          groupId,
          {
            text: `✅ *Goodbye Message Updated & Enabled!*\n\n📝 *Template:* ${directCustom}`,
          },
          { quoted: msg }
        );
      }

      return await sock.sendMessage(
        groupId,
        {
          text: `Usage: *${p}goodbye on*, *${p}goodbye off*, or *${p}setgoodbye <message>*`,
        },
        { quoted: msg }
      );
    } catch (error) {
      console.error('Goodbye Error:', error);
      await sock.sendMessage(
        extra?.from || msg.key.remoteJid,
        {
          text: `❌ Error: ${error.message}`,
        },
        { quoted: msg }
      );
    }
  },
};
