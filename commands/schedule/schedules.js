/**
 * .schedules — list of waiting scheduled messages (+ last results)
 */
const sched = require('../../lib/scheduler');
const sc = require('../../lib/sessionContext');

module.exports = {
  name: 'schedules',
  aliases: ['schedlist', 'scheduled'],
  category: 'schedule',
  description: 'Show scheduled messages',
  usage: '.schedules [history]',
  ownerOnly: true,

  async execute(sock, msg, args, extra) {
    const number = sc.current()?.number;
    const tz = sched.getTz(number);
    if (/^hist/i.test(args[0] || '')) {
      const h = sched.history(number);
      if (!h.length) return extra.reply('No scheduled message has been sent yet.');
      return extra.reply('📜 *Last scheduled sends*\n\n' + h.map((x) => `${x.status === 'sent' ? '✅' : x.status === 'missed' ? '⏭️' : '❌'} [${x.id}] ${sched.fmt(x.at, tz)} → ${String(x.to).split('@')[0]}\n   ${x.text}`).join('\n'));
    }
    const jobs = sched.list(number);
    if (!jobs.length) return extra.reply(`📭 No scheduled messages.\n\nUse *${require('../../config').prefix}schedule* to add one.\nTime zone: ${tz}`);
    const lines = jobs.slice(0, 40).map((j) =>
      `🔹 [${j.id}] ${sched.fmt(j.at, tz)}${j.repeat ? ` 🔁${j.repeat}` : ''}\n   → ${String(j.to).split('@')[0]}${j.to.endsWith('@g.us') ? ' (group)' : ''}\n   ${j.action ? (j.action === 'announcement' ? '🔒 close group' : '🔓 open group') : (j.text.length > 60 ? j.text.slice(0, 57) + '…' : j.text)}${j.last ? `\n   ${j.last}` : ''}`);
    return extra.reply(`⏰ *Scheduled (${jobs.length}/${sched.MAX_JOBS})* — ${tz}\n\n${lines.join('\n\n')}${jobs.length > 40 ? '\n…' : ''}`);
  },
};
