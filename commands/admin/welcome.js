/**
 * Welcome - Enable/disable welcome messages & live card preview
 */

const db = require('../../database');

module.exports = {
  name: 'welcome',
  aliases: ['welcomeon', 'welcomeoff'],
  category: 'admin',
  desc: 'Enable/disable welcome messages',
  usage: '.welcome <on/off/set/test>',
  groupOnly: true,
  adminOnly: true,
  botAdminNeeded: false,
  execute: async (sock, msg, args, extra) => {
    try {
      const groupId = extra?.from || msg?.key?.remoteJid;
      const p = extra?.prefix || '.';
      const invokedCmd = String(extra?.commandName || '').toLowerCase();
      let action = args[0]?.toLowerCase();
      if (!action && invokedCmd === 'welcomeon') action = 'on';
      if (!action && invokedCmd === 'welcomeoff') action = 'off';

      if (!action) {
        const groupSettings = db.getGroupSettings(groupId);
        const status = groupSettings.welcome ? '✅ ON' : '❌ OFF';
        const currentMsg =
          groupSettings.welcomeMessage?.trim() || '👋 Welcome @user to *@group*!';
        return await sock.sendMessage(
          groupId,
          {
            text:
              `╭━━━〔 👋 *GROUP WELCOME SYSTEM* 〕━━━┈⊷\n` +
              `┃ 📡 *Status:* ${status}\n` +
              `┃ 📝 *Message:* ${currentMsg}\n` +
              `╰━━━━━━━━━━━━━━━━━━┈⊷\n\n` +
              `📌 *Commands:*\n` +
              `• *${p}welcome on* — Enable welcome card & message\n` +
              `• *${p}welcome off* — Disable welcome messages\n` +
              `• *${p}welcome set <text>* — Set custom message (use @user & @group)\n` +
              `• *${p}setwelcome <text>* — Set custom welcome message`,
          },
          { quoted: msg }
        );
      }

      if (action === 'on' || action === 'enable' || action === '1' || action === 'true') {
        db.updateGroupSettings(groupId, { welcome: true });
        return await sock.sendMessage(
          groupId,
          {
            text:
              `✅ *Welcome Messages Enabled!*\n\n` +
              `New members joining this group will now receive a welcome card & message.\n` +
              `💡 Customize text anytime: *${p}setwelcome Welcome @user to @group!*`,
          },
          { quoted: msg }
        );
      }

      if (action === 'off' || action === 'disable' || action === '0' || action === 'false') {
        db.updateGroupSettings(groupId, { welcome: false });
        return await sock.sendMessage(
          groupId,
          {
            text: `❌ *Welcome Messages Disabled!*`,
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
              text: `Usage: *${p}welcome set Welcome @user to @group!*`,
            },
            { quoted: msg }
          );
        }
        db.updateGroupSettings(groupId, { welcome: true, welcomeMessage: customText });
        return await sock.sendMessage(
          groupId,
          {
            text: `✅ *Welcome Message Updated & Enabled!*\n\n📝 *Template:* ${customText}`,
          },
          { quoted: msg }
        );
      }

      // If user passed custom text directly after .welcome (e.g. .welcome Hello @user!)
      const directCustom = args.join(' ').trim();
      if (directCustom.length > 3) {
        db.updateGroupSettings(groupId, { welcome: true, welcomeMessage: directCustom });
        return await sock.sendMessage(
          groupId,
          {
            text: `✅ *Welcome Message Updated & Enabled!*\n\n📝 *Template:* ${directCustom}`,
          },
          { quoted: msg }
        );
      }

      return await sock.sendMessage(
        groupId,
        {
          text: `Usage: *${p}welcome on*, *${p}welcome off*, or *${p}setwelcome <message>*`,
        },
        { quoted: msg }
      );
    } catch (error) {
      console.error('Welcome Error:', error);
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
