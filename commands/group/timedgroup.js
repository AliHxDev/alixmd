/**
 * .closetime / .opentime — close or open this group at a set time (once or repeating)
 * Uses the same time words as .schedule. The bot must be a group admin.
 */
const sched = require('../../lib/scheduler');
const sc = require('../../lib/sessionContext');
const config = require('../../config');

const make = (name, aliases, action, label, emoji) => ({
  name, aliases, category: 'group', description: `${label} the group at a set time`, usage: `.${name} <when> [message]`,
  groupOnly: true, adminOnly: true, botAdminOnly: true,
  async execute(sock, msg, args, extra) {
    const p = config.prefix;
    const number = sc.current()?.number; const tz = sched.getTz(number);
    if (!args.length) return extra.reply(`${emoji} *${label} the group later*\n\n${p}${name} 22:00\n${p}${name} daily 23:30 Good night everyone\n${p}${name} in 2h\n\nTimes like ${p}schedule. Time zone: ${tz}\nList: ${p}schedules · Cancel: ${p}unschedule <id>`);
    const w = sched.parseWhen(args, tz);
    if (w.error) return extra.reply(`❌ ${w.error}`);
    const text = args.slice(w.used).join(' ').trim() || (action === 'announcement' ? '🔒 The group is now closed. Only admins can send messages.' : '🔓 The group is open. Everyone can send messages.');
    try {
      const job = sched.add(number, { to: extra.from, text, at: w.at, repeat: w.repeat, rep: w.rep, action });
      return extra.reply(`✅ ${emoji} Will ${label.toLowerCase()} this group at *${sched.fmt(job.at, tz)}* (${tz})${job.repeat ? ` — ${job.repeat}` : ''}\nid: ${job.id}`);
    } catch (e) { return extra.reply(`❌ ${e.message}`); }
  },
});

module.exports = [
  make('closetime', ['closegclater', 'timedclose'], 'announcement', 'Close', '🔒'),
  make('opentime', ['opengclater', 'timedopen'], 'not_announcement', 'Open', '🔓'),
];
