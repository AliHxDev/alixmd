/**
 * Kick Command
 * Remove mentioned or replied users from the group
 * Includes robust self-kick prevention for PN/LID IDs
 */

const config = require('../../config');
const handler = require('../../handler');

module.exports = {
  name: 'kick',
  aliases: ['remove', 'fuck'],
  category: 'admin',
  description: 'Kick mentioned/replied members from the group',
  usage: '.kick @user',
  groupOnly: true,
  adminOnly: true,
  botAdminNeeded: true,
  
  async execute(sock, msg, args, extra) {
    try {
      const chatId = extra.from;
      const ctx = msg.message?.extendedTextMessage?.contextInfo;
      const mentioned = ctx?.mentionedJid || [];
      let usersToKick = [];
      
      if (mentioned && mentioned.length > 0) {
        usersToKick = mentioned;
      } else if (ctx?.participant && ctx.stanzaId && ctx.quotedMessage) {
        usersToKick = [ctx.participant];
      } else if (args[0] && /\d{7,16}/.test(args[0])) {
        const cleanNum = String(args[0]).replace(/\D/g, '');
        if (cleanNum) usersToKick = [`${cleanNum}@s.whatsapp.net`];
      }
      
      if (usersToKick.length === 0) {
        return extra.reply('👤 Mention or reply to the user you want to kick.');
      }
      
      const botId = sock.user?.id || '';
      const botLid = sock.user?.lid || '';
      const botPhoneNumber = botId.includes(':') ? botId.split(':')[0] : (botId.includes('@') ? botId.split('@')[0] : botId);
      const botIdFormatted = botPhoneNumber + '@s.whatsapp.net';
      const botLidNumeric = botLid.includes(':') ? botLid.split(':')[0] : (botLid.includes('@') ? botLid.split('@')[0] : botLid);
      const botLidWithoutSuffix = botLid.includes('@') ? botLid.split('@')[0] : botLid;
      
      const metadata = await sock.groupMetadata(chatId);
      const participants = metadata.participants || [];
      
      const isTryingToKickBot = usersToKick.some((userId) => {
        const userPhoneNumber = userId.includes(':') ? userId.split(':')[0] : (userId.includes('@') ? userId.split('@')[0] : userId);
        const userLidNumeric = userId.includes('@lid') ? userId.split('@')[0].split(':')[0] : '';
        
        const directMatch = Boolean(
          (botId && userId === botId) ||
          (botLid && userId === botLid) ||
          (botPhoneNumber && userId === botIdFormatted) ||
          (botPhoneNumber && userPhoneNumber === botPhoneNumber) ||
          (userLidNumeric && botLidNumeric && userLidNumeric === botLidNumeric)
        );
        
        if (directMatch) return true;
        
        const participantMatch = participants.some((p) => {
          const pPhoneNumber = p.phoneNumber ? p.phoneNumber.split('@')[0] : '';
          const pId = p.id ? p.id.split('@')[0] : '';
          const pLid = p.lid ? p.lid.split('@')[0] : '';
          const pFullId = p.id || '';
          const pFullLid = p.lid || '';
          const pLidNumeric = pLid.includes(':') ? pLid.split(':')[0] : pLid;
          
          const isThisParticipantBot = Boolean(
            (botId && pFullId === botId) ||
            (botLid && pFullLid && pFullLid === botLid) ||
            (pLidNumeric && botLidNumeric && pLidNumeric === botLidNumeric) ||
            (pPhoneNumber && botPhoneNumber && pPhoneNumber === botPhoneNumber) ||
            (pId && botPhoneNumber && pId === botPhoneNumber) ||
            (botPhoneNumber && p.phoneNumber === botIdFormatted) ||
            (botLidWithoutSuffix && pLid && botLidWithoutSuffix === pLid)
          );
          
          if (!isThisParticipantBot) return false;
          
          return Boolean(
            (pFullId && userId === pFullId) ||
            (pFullLid && userId === pFullLid) ||
            (pPhoneNumber && userPhoneNumber === pPhoneNumber) ||
            (pId && userPhoneNumber === pId) ||
            (p.phoneNumber && userId === p.phoneNumber) ||
            (pLid && userLidNumeric && userLidNumeric === pLidNumeric) ||
            (userLidNumeric && pLidNumeric && userLidNumeric === pLidNumeric)
          );
        });
        
        return participantMatch;
      });
      
      if (isTryingToKickBot) {
        await extra.reply('❌ Cannot kick myself!');
        return;
      }
      
      const resolvedJidsToKick = usersToKick.map((targetJid) => {
        const targetNum = String(targetJid || '').split('@')[0].split(':')[0].replace(/\D/g, '');
        const found = participants.find((p) => {
          const pId = String(p.id || '').split('@')[0].split(':')[0].replace(/\D/g, '');
          const pPhone = String(p.phoneNumber || '').split('@')[0].split(':')[0].replace(/\D/g, '');
          const pLid = String(p.lid || '').split('@')[0].split(':')[0].replace(/\D/g, '');
          return (
            p.id === targetJid ||
            p.lid === targetJid ||
            (targetNum && (pId === targetNum || pPhone === targetNum || pLid === targetNum))
          );
        });
        return found?.id || targetJid;
      });
      
      await sock.groupParticipantsUpdate(chatId, resolvedJidsToKick, 'remove');
      
      const usernames = usersToKick.map((jid) => `@${jid.split('@')[0]}`);
      const verb = extra.commandName === 'fuck' ? 'fu*ked' : 'kicked';
      const text = `✅ ${usernames.join(', ')} has been ${verb} successfully.`;
      
      await sock.sendMessage(extra.from, { text, mentions: usersToKick }, { quoted: msg });
    } catch (error) {
      console.error('Kick command error:', error);
      await extra.reply('❌ Failed to kick user(s). Make sure I am admin.');
    }
  },
};
