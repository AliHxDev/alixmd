/**
 * Set Bot Name Command - Change bot name in config
 */

const config = require('../../config');

module.exports = {
  name: 'setbotname',
  aliases: ['setname', 'botname'],
  category: 'owner',
  description: 'Change bot name',
  usage: '.setbotname <new name> or reply to a message with .setbotname',
  ownerOnly: true,
  feature: 'customize', // works only while the main owner has Customize ON
  
  async execute(sock, msg, args, extra) {
    try {
      let newBotName = '';
      
      // Check if message is a reply
      const quotedMsg = msg.message?.extendedTextMessage?.contextInfo?.quotedMessage;
      if (quotedMsg) {
        // Get text from quoted message
        const quotedText = quotedMsg.conversation || 
                          quotedMsg.extendedTextMessage?.text || 
                          quotedMsg.imageMessage?.caption ||
                          quotedMsg.videoMessage?.caption ||
                          '';
        newBotName = quotedText.trim();
      } else {
        // Get name from command arguments
        newBotName = args.join(' ').trim();
      }
      
      // Validate
      if (!newBotName) {
        return extra.reply(
          `📝 *Set Bot Name*\n\n` +
          `Current bot name: *${config.botName}*\n\n` +
          `Usage:\n` +
          `  .setbotname <new name>\n` +
          `  Or reply to a message with .setbotname`
        );
      }
      
      if (newBotName.length > 50) {
        return extra.reply('❌ Bot name must be 50 characters or less!');
      }
      
      // Saved in this session's settings (other sessions keep their own name)
      config.botName = newBotName;
      
      await extra.reply(`✅ Bot name changed to: *${newBotName}*\n\nThe new name will be used in menus and other places.`);
      
    } catch (error) {
      console.error('Setbotname command error:', error);
      await extra.reply(`❌ Error: ${error.message}`);
    }
  }
};

