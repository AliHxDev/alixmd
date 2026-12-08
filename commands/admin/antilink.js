/**
 * Antilink Command - Toggle antilink protection with delete/kick options
 */

const database = require('../../database');

module.exports = {
  name: 'antilink',
  aliases: ['antilinkon', 'antilinkoff'],
  category: 'admin',
  description: 'Configure antilink protection (delete/warn/kick)',
  usage: '.antilink <on/off/delete/warn/kick/set/get>',
  groupOnly: true,
  adminOnly: true,
  botAdminNeeded: false,
  
  async execute(sock, msg, args, extra) {
    try {
      const invokedCmd = String(extra?.commandName || '').toLowerCase();
      if (!args[0] && invokedCmd === 'antilinkon') args = ['on'];
      if (!args[0] && invokedCmd === 'antilinkoff') args = ['off'];
      if (!args[0]) {
        const settings = database.getGroupSettings(extra.from);
        const status = settings.antilink ? 'ON' : 'OFF';
        const action = settings.antilinkAction || 'delete';
        return extra.reply(
          `🔗 *Antilink Status*\n\n` +
          `Status: *${status}*\n` +
          `Action: *${action}*\n\n` +
          `Usage:\n` +
          `  .antilink on\n` +
          `  .antilink off\n` +
          `  .antilink set delete | warn | kick\n` +
          `  .antilink warn | kick | delete\n` +
          `  .antilink get`
        );
      }
      
      const opt = args[0].toLowerCase();
      
      if (opt === 'on') {
        if (database.getGroupSettings(extra.from).antilink) {
          return extra.reply('*Antilink is already on*');
        }
        database.updateGroupSettings(extra.from, { antilink: true });
        return extra.reply('*Antilink has been turned ON*');
      }
      
      if (opt === 'off') {
        database.updateGroupSettings(extra.from, { antilink: false });
        return extra.reply('*Antilink has been turned OFF*');
      }

      if (['delete', 'warn', 'kick'].includes(opt)) {
        database.updateGroupSettings(extra.from, {
          antilinkAction: opt,
          antilink: true,
        });
        return extra.reply(`✅ *Antilink enabled* with action: *${opt.toUpperCase()}*`);
      }
      
      if (opt === 'set') {
        if (args.length < 2) {
          return extra.reply('*Please specify an action: .antilink set delete | warn | kick*');
        }
        
        const setAction = args[1].toLowerCase();
        if (!['delete', 'warn', 'kick'].includes(setAction)) {
          return extra.reply('*Invalid action. Choose delete, warn, or kick.*');
        }
        
        database.updateGroupSettings(extra.from, { 
          antilinkAction: setAction,
          antilink: true // Auto-enable when setting action
        });
        return extra.reply(`✅ *Antilink action set to ${setAction.toUpperCase()}*`);
      }
      
      if (opt === 'get') {
        const settings = database.getGroupSettings(extra.from);
        const status = settings.antilink ? 'ON' : 'OFF';
        const action = settings.antilinkAction || 'delete';
        return extra.reply(`*Antilink Configuration:*\nStatus: ${status}\nAction: ${action}`);
      }
      
      return extra.reply('*Use .antilink for usage.*');
      
    } catch (error) {
      await extra.reply(`❌ Error: ${error.message}`);
    }
  }
};
