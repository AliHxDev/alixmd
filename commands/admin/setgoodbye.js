/**
 * Set Goodbye - Customize goodbye message
 */

const db = require('../../database');

module.exports = {
  name: 'setgoodbye',
  aliases: ['goodbyetext'],
  category: 'admin',
  desc: 'Set custom goodbye message',
  usage: 'setgoodbye <message> (use @user for member mention)',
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
            text: `📝 *Current Goodbye Message*\n\n${groupSettings.goodbyeMessage || '👋 *A MEMBER HAS LEFT THE GROUP.*\n\nGoodbye @user from *@group*. Wishing you the best ahead!'}\n\n*Usage:* .setgoodbye <message>\n\n*Placeholders:* @user, @name, @group, @count, @time, @date`,
          },
          { quoted: msg }
        );
      }

      const goodbyeMessage = args.join(' ');

      if (goodbyeMessage.length > 500) {
        return await sock.sendMessage(
          groupId,
          {
            text: '❌ Goodbye message is too long! Maximum 500 characters.',
          },
          { quoted: msg }
        );
      }

      db.updateGroupSettings(groupId, { goodbye: true, goodbyeMessage });

      const previewSender =
        extra?.sender || msg.key?.participant || msg.key?.participantAlt || '';
      const previewNum = String(previewSender).split('@')[0].split(':')[0] || 'user';
      const groupName = extra?.groupMetadata?.subject || 'Group';

      await sock.sendMessage(
        groupId,
        {
          text: `✅ *Goodbye message updated & enabled!*\n\n*Preview:*\n${goodbyeMessage
            .replace(/@user|\{user\}/gi, '@' + previewNum)
            .replace(/@group|\{group\}/gi, groupName)}`,
          ...(previewSender ? { mentions: [previewSender] } : {}),
        },
        { quoted: msg }
      );
    } catch (error) {
      console.error('Set Goodbye Error:', error);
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
