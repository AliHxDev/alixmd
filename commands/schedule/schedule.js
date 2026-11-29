/**
 * .schedule <who> <when> <message>   — send a message later (once or repeating)
 */
const sched = require('../../lib/scheduler');
const sc = require('../../lib/sessionContext');

const HELP = (p) =>
`⏰ *Schedule a message*

${p}schedule <who> <when> <message>

*Who*
• number with country code → 923001234567
• me  → your own chat
• here → this chat
• group id (…@g.us) or channel id (…@newsletter)

*When* (your time zone: ${'{tz}'})
• 21:30  /  9pm  → next time it is that time
• tomorrow 8:00  /  today 23:00
• 25-12 09:30  /  25-12-2026 09:30
• in 30m  /  in 2h  /  in 1h30m  /  +10m
• daily 08:00
• weekly fri 18:00
• monthly 5 10:00

*Example*
${p}schedule 923001234567 25-12 09:30 Happy birthday!
${p}schedule me daily 07:00 Good morning, drink water

Other: ${p}schedules · ${p}unschedule <id|all> · ${p}schedtz <Zone>`;

function toJid(word, extra, msg) {
  const w = String(word || '').trim();
  if (/^me$/i.test(w)) return `${sc.current().number}@s.whatsapp.net`;
  if (/^here$/i.test(w)) return extra.from;
  if (/@(g\.us|newsletter|s\.whatsapp\.net|lid)$/i.test(w)) return w;
  const ment = msg.message?.extendedTextMessage?.contextInfo?.mentionedJid?.[0];
  if (/^@\d+$/.test(w) && ment) return ment;
  const d = w.replace(/[^\d]/g, '');
  if (/^\+?[\d\s-]{8,16}$/.test(w) && d.length >= 8 && d.length <= 15) return `${d}@s.whatsapp.net`;
  return null;
}

module.exports = {
  name: 'schedule',
  aliases: ['sched', 'schedmsg', 'later'],
  category: 'schedule',
  description: 'Schedule a message (which message, to whom, at what time)',
  usage: '.schedule <number|me|here> <when> <message>',
  ownerOnly: true,

  async execute(sock, msg, args, extra) {
    const number = sc.current()?.number;
    const tz = sched.getTz(number);
    const p = require('../../config').prefix;
    if (!args.length) return extra.reply(HELP(p).replace('{tz}', tz));

    const to = toJid(args[0], extra, msg);
    if (!to) return extra.reply(`❌ I could not understand *who* (${args[0]}).\n\n` + HELP(p).replace('{tz}', tz));

    const w = sched.parseWhen(args.slice(1), tz);
    if (w.error) return extra.reply(`❌ ${w.error}\n\nYour time zone: ${tz}`);

    let text = args.slice(1 + w.used).join(' ').trim();
    if (!text) {
      const q = msg.message?.extendedTextMessage?.contextInfo?.quotedMessage;
      text = (q?.conversation || q?.extendedTextMessage?.text || '').trim();
    }
    if (!text) return extra.reply('❌ Write the message after the time (or reply to a text message).');

    try {
      const job = sched.add(number, { to, text, at: w.at, repeat: w.repeat, rep: w.rep });
      return extra.reply(
        `✅ *Scheduled* [${job.id}]\n\n` +
        `👤 To: ${String(to).split('@')[0]}${to.endsWith('@g.us') ? ' (group)' : to.endsWith('@newsletter') ? ' (channel)' : ''}\n` +
        `🕒 Next: ${sched.fmt(job.at, tz)} (${tz})\n` +
        `🔁 Repeat: ${job.repeat || 'no'}\n` +
        `💬 ${text.length > 120 ? text.slice(0, 117) + '…' : text}\n\n` +
        `${p}schedules → list · ${p}unschedule ${job.id} → cancel`
      );
    } catch (e) {
      return extra.reply(`❌ ${e.message}`);
    }
  },
};
