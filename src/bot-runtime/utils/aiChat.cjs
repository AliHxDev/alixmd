const config = require('../config.cjs');

function createAiCommand(opts = {}) {
  const pattern = String(opts.pattern || 'ai').toLowerCase();
  const label = opts.label || pattern.toUpperCase();
  const emoji = opts.emoji || '🤖';
  const providers = Array.isArray(opts.providers) ? opts.providers : [];

  return {
    name: pattern,
    aliases: Array.isArray(opts.aliases) ? opts.aliases : [],
    category: opts.category || 'ai',
    description: opts.desc || opts.description || `Ask ${label} AI`,
    usage: `${config.prefix}${pattern} <question>`,
    async execute(sock, msg, args, extra) {
      const q = args.join(' ').trim();
      if (!q) {
        return extra.reply(`${emoji} *${label}*\nUsage: ${config.prefix}${pattern} <your question>`);
      }
      if (extra.react) extra.react(emoji).catch(() => {});
      let lastErr = null;
      for (const provider of providers) {
        try {
          const answer = await provider(q);
          if (answer && String(answer).trim()) {
            return extra.reply(String(answer).trim());
          }
        } catch (err) {
          lastErr = err;
        }
      }
      return extra.reply(`❌ ${label} is temporarily unavailable${lastErr ? `: ${lastErr.message}` : '.'}`);
    },
  };
}

module.exports = createAiCommand;
