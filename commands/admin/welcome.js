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

      const DEFAULT_WELCOME_TEXT =
        `╭━━━〔 🌟 *WELCOME TO GROUP* 🌟 〕━━━┈⊷\n` +
        `┃ 👋 *Assalam-o-Alaikum* @user!\n` +
        `┃ 🏠 *Group:* *@group*\n` +
        `┃ 👥 *Member #:* @count\n` +
        `┃ 🕒 *Joined:* @time\n` +
        `╰━━━━━━━━━━━━━━━━━━━━━━━┈⊷\n\n` +
        `✨ *Khush Aamdeed!* Group me ane ka shukriya.\n` +
        `📌 Kindly group rules follow karein aur sab ke sath respect se pesh ayein. Enjoy your stay! 🤝`;

      if (!action) {
        const groupSettings = db.getGroupSettings(groupId);
        const status = groupSettings.welcome ? '✅ ON' : '❌ OFF';
        const rawMsg = (groupSettings.welcomeMessage || '').trim();
        const currentMsg =
          !rawMsg || rawMsg === '👋 Welcome @user to *@group*!'
            ? DEFAULT_WELCOME_TEXT
            : rawMsg;
        return await sock.sendMessage(
          groupId,
          {
            text:
              `╭━━━〔 👋 *GROUP WELCOME SYSTEM* 〕━━━┈⊷\n` +
              `┃ 📡 *Status:* ${status}\n` +
              `╰━━━━━━━━━━━━━━━━━━┈⊷\n\n` +
              `📝 *Active Welcome Message:*\n${currentMsg}\n\n` +
              `📌 *Commands:*\n` +
              `• *${p}welcome on* — Enable welcome card & message\n` +
              `• *${p}welcome off* — Disable welcome messages\n` +
              `• *${p}welcome reset* — Restore default VIP welcome message\n` +
              `• *${p}setwelcome <text>* — Set custom message (@user, @group, @count, @time)`,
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
              `New members joining this group will now receive a welcome card with their profile picture & VIP welcome message.\n` +
              `💡 Customize text anytime: *${p}setwelcome <text>* or *${p}welcome reset*`,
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

      if (action === 'reset' || action === 'default') {
        db.updateGroupSettings(groupId, { welcome: true, welcomeMessage: '' });
        return await sock.sendMessage(
          groupId,
          {
            text: `✅ *Default VIP Welcome Message Restored & Enabled!*\n\n${DEFAULT_WELCOME_TEXT}`,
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
