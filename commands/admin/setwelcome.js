/**
 * Set Welcome - Customize welcome message
 */

const db = require('../../database');

module.exports = {
  name: 'setwelcome',
  aliases: ['welcometext'],
  category: 'admin',
  desc: 'Set custom welcome message',
  usage: 'setwelcome <message> (use @user for member mention)',
  groupOnly: true,
  adminOnly: true,
  botAdminNeeded: false,
  execute: async (sock, msg, args, extra) => {
    try {
      const groupId = extra?.from || msg.key.remoteJid;

      if (!args.length) {
        const groupSettings = db.getGroupSettings(groupId);
        return await sock.sendMessage(
          groupId,
          {
            text: `📝 *Current Welcome Message*\n\n${groupSettings.welcomeMessage || '🎉 *A NEW MEMBER HAS JOINED!*\n\nWelcome @user to *@group*! Make yourself comfortable and enjoy your stay.'}\n\n*Usage:* .setwelcome <message>\n\n*Placeholders:* @user, @name, @group, @count, @time, @date`,
          },
          { quoted: msg }
        );
      }

      const welcomeMessage = args.join(' ');

      if (welcomeMessage.length > 500) {
        return await sock.sendMessage(
          groupId,
          {
            text: '❌ Welcome message is too long! Maximum 500 characters.',
          },
          { quoted: msg }
        );
      }

      db.updateGroupSettings(groupId, { welcome: true, welcomeMessage });

      const previewSender =
        extra?.sender || msg.key?.participant || msg.key?.participantAlt || '';
      const previewNum = String(previewSender).split('@')[0].split(':')[0] || 'user';
      const groupName = extra?.groupMetadata?.subject || 'Group';

      await sock.sendMessage(
        groupId,
        {
          text: `✅ *Welcome message updated & enabled!*\n\n*Preview:*\n${welcomeMessage
            .replace(/@user|\{user\}/gi, '@' + previewNum)
            .replace(/@group|\{group\}/gi, groupName)}`,
          ...(previewSender ? { mentions: [previewSender] } : {}),
        },
        { quoted: msg }
      );
    } catch (error) {
      console.error('Set Welcome Error:', error);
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
