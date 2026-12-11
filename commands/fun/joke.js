/**
 * Joke Command - Send localized random jokes (Urglish for PK/IN bots, English for others)
 */

const { getLocalizedJoke } = require('../../utils/jokesEngine');

module.exports = {
  name: 'joke',
  aliases: ['jokes'],
  category: 'fun',
  description: 'Get random joke',
  usage: '.joke',

  async execute(sock, msg, args, extra) {
    try {
      const chatId = extra?.from || msg?.key?.remoteJid;
      const { joke } = await getLocalizedJoke({
        sock,
        extra,
        args: args || [],
        chatId,
        style: 'joke',
        preferLive: true,
      });

      await extra.reply(`😂 *Joke*\n\n${joke}`);
    } catch (error) {
      await extra.reply(`❌ Error: ${error.message}`);
    }
  }
};
