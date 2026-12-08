/**
 * Warn Command - Warn a user
 */

const database = require('../../database');
const config = require('../../config');

module.exports = {
  name: 'warn',
  aliases: ['warning'],
  category: 'admin',
  description: 'Warn a user',
  usage: '.warn @user <reason>',
  groupOnly: true,
  adminOnly: true,
  botAdminNeeded: false,
  async execute(sock, msg, args, extra) {
    try {
      let target;
      const ctx = msg.message?.extendedTextMessage?.contextInfo;
      const mentioned = ctx?.mentionedJid || [];
      
      if (mentioned && mentioned.length > 0) {
        target = mentioned[0];
      } else if (ctx?.participant && ctx.stanzaId && ctx.quotedMessage) {
        target = ctx.participant;
      } else {
        return extra.reply('❌ Please mention or reply to the user to warn!\n\nExample: .warn @user Breaking rules');
      }
      
      const reason = args.slice(mentioned.length > 0 ? 1 : 0).join(' ') || 'No reason specified';
      const meta = extra.groupMetadata || (await sock.groupMetadata(extra.from));
      const participants = meta?.participants || [];
      const targetNum = String(target || '').split('@')[0].split(':')[0].replace(/\D/g, '');
      
      // Cannot warn admins
      const foundParticipant = participants.find((p) => {
        const pId = String(p.id || '').split('@')[0].split(':')[0].replace(/\D/g, '');
        const pPhone = String(p.phoneNumber || '').split('@')[0].split(':')[0].replace(/\D/g, '');
        const pLid = String(p.lid || '').split('@')[0].split(':')[0].replace(/\D/g, '');
        return (
          p.id === target ||
          p.lid === target ||
          (targetNum && (pId === targetNum || pPhone === targetNum || pLid === targetNum))
        );
      });
      
      if (foundParticipant && (foundParticipant.admin === 'admin' || foundParticipant.admin === 'superadmin')) {
        return extra.reply('❌ Cannot warn an admin!');
      }
      
      const warnings = database.addWarning(extra.from, target, reason);
      
      let text = `⚠️ *USER WARNING*\n\n`;
      text += `👤 User: @${target.split('@')[0]}\n`;
      text += `📝 Reason: ${reason}\n`;
      text += `⚠️ Warnings: ${warnings.count}/${config.maxWarnings}\n\n`;
      
      if (warnings.count >= config.maxWarnings) {
        text += `❌ User has reached maximum warnings and will be removed!`;
        
        await sock.sendMessage(extra.from, {
          text,
          mentions: [target]
        }, { quoted: msg });
        
        try {
          const jidToRemove = foundParticipant?.id || target;
          await sock.groupParticipantsUpdate(extra.from, [jidToRemove], 'remove');
          database.clearWarnings(extra.from, target);
        } catch {}
      } else {
        text += `⚠️ Next warning will result in removal!`;
        
        await sock.sendMessage(extra.from, {
          text,
          mentions: [target]
        }, { quoted: msg });
      }
      
    } catch (error) {
      await extra.reply(`❌ Error: ${error.message}`);
    }
  }
};
