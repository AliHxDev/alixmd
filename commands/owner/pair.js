/**
 * .pair <number> — link another WhatsApp number from inside this session.
 * The new session is independent (own owner, settings and database); it only takes over the
 * look (name, image, prefix, owner name, pack name, channel) of the session that paired it.
 * Works only while the main owner has Customize ON.
 */
const cooldown = new Map(); // session -> last use

module.exports = {
  name: 'pair',
  aliases: ['linkdevice', 'getpair'],
  category: 'owner',
  description: 'Link another number to this bot (it keeps your customization)',
  usage: '.pair 923001234567',
  ownerOnly: true,
  feature: 'customize',

  async execute(sock, msg, args, extra) {
    const sessions = require('../../lib/sessionManager');
    const me = require('../../lib/sessionContext').current();
    if (!me) return extra.reply('❌ Not available here.');
    if (me.parentNumber) return extra.reply('❌ This number was linked with .pair, it cannot link more numbers.');
    let rawArg = args.join('').trim();
    if (!rawArg) {
      const senderCandidate = msg?.key?.fromMe
        ? me.number
        : msg?.key?.participantAlt || msg?.key?.participant || msg?.key?.remoteJidAlt || extra.sender || extra.from || '';
      if (senderCandidate && !String(senderCandidate).endsWith('@lid') && !String(senderCandidate).endsWith('@g.us')) {
        rawArg = String(senderCandidate).split('@')[0].split(':')[0];
      }
    }
    const number = sessions.normalizeNumber(rawArg);
    if (!sessions.isValidNumber(number)) return extra.reply('❌ Send the number with country code.\nExample: .pair 923001234567');
    if (Date.now() - (cooldown.get(me.number) || 0) < 30000) return extra.reply('⏳ Please wait 30 seconds between pair requests.');
    cooldown.set(me.number, Date.now());
    try {
      const { code } = await sessions.createSession(number, { id: null, name: `.pair by ${me.number}`, parent: me.number });
      return extra.reply(
        `🔑 *Pairing code for +${number}*\n\n*${code}*\n\nWhatsApp → Settings → Linked devices → Link a device → *Link with phone number instead*, then enter the code.\n⌛ Valid for about 3 minutes.`);
    } catch (e) {
      return extra.reply(e.code === 'FULL' ? `🚫 ${e.message}` : `❌ ${e.message}`);
    }
  },
};
