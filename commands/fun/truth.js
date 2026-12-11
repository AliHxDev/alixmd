/**
 * Truth - AI-Powered Infinite Truth Question System
 * Modes: classic (default), funny, hard, couple, urdu, or any custom topic + @mention support
 */

const {
  getTruthOrDare,
  parseTruthOrDareArgs,
  resolveTruthOrDareLanguage,
  extractTargetPlayer,
  formatTruthOrDareMessage,
} = require('../../utils/truthOrDareEngine');

module.exports = {
  name: 'truth',
  aliases: [],
  category: 'fun',
  desc: 'Get a fresh AI-generated truth question (Urglish for PK/IN bots, English for other countries)',
  usage: 'truth [funny|hard|couple|urdu|english|topic] [@user]',
  execute: async (sock, msg, args, extra) => {
    const chatId = extra?.from || msg?.key?.remoteJid;
    const prefix = extra?.prefix || '.';
    try {
      const { mode, customTopic } = parseTruthOrDareArgs(args, 'classic');
      const language = resolveTruthOrDareLanguage(args, sock, extra, mode);
      const targetPlayer = extractTargetPlayer(msg, extra);

      if (sock?.sendMessage && msg?.key) {
        sock.sendMessage(chatId, { react: { text: '🎯', key: msg.key } }).catch(() => {});
      }

      const result = await getTruthOrDare({
        type: 'truth',
        mode,
        language,
        customTopic,
        chatId,
      });

      const text = formatTruthOrDareMessage({
        type: 'truth',
        mode: result.mode,
        question: result.question,
        source: result.source,
        prefix,
        targetPlayer,
        customTopic,
      });

      if (targetPlayer.mentions.length > 0 && sock?.sendMessage) {
        await sock.sendMessage(
          chatId,
          { text, mentions: targetPlayer.mentions },
          { quoted: msg }
        );
      } else if (extra?.reply) {
        await extra.reply(text);
      } else {
        await sock.sendMessage(chatId, { text }, { quoted: msg });
      }
    } catch (error) {
      console.error('Truth Error:', error);
      const errText = `❌ Truth error: ${error?.message || 'Please try again.'}`;
      if (extra?.reply) {
        await extra.reply(errText);
      } else if (sock?.sendMessage && chatId) {
        await sock.sendMessage(chatId, { text: errText }, { quoted: msg });
      }
    }
  },
};