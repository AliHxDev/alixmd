/**
 * .schedtz <Zone>  — time zone used by .schedule (example: Asia/Karachi, Asia/Dubai, Europe/London)
 */
const sched = require('../../lib/scheduler');
const sc = require('../../lib/sessionContext');

const SHORT = { pk: 'Asia/Karachi', pakistan: 'Asia/Karachi', karachi: 'Asia/Karachi', india: 'Asia/Kolkata', dubai: 'Asia/Dubai', uae: 'Asia/Dubai', saudi: 'Asia/Riyadh', riyadh: 'Asia/Riyadh', uk: 'Europe/London', london: 'Europe/London', usa: 'America/New_York', newyork: 'America/New_York', la: 'America/Los_Angeles', turkey: 'Europe/Istanbul', bangladesh: 'Asia/Dhaka', utc: 'UTC' };

module.exports = {
  name: 'schedtz',
  aliases: ['timezone', 'settz'],
  category: 'schedule',
  description: 'Set the time zone for scheduled messages',
  usage: '.schedtz <Asia/Karachi | pk | dubai | utc ...>',
  ownerOnly: true,

  async execute(sock, msg, args, extra) {
    const number = sc.current()?.number;
    const raw = String(args[0] || '').trim();
    if (!raw) return extra.reply(`🌍 Time zone: *${sched.getTz(number)}*\nNow: ${sched.fmt(Date.now(), sched.getTz(number))}\n\nChange: .schedtz Asia/Karachi (or pk, dubai, uk, usa, utc …)\nFull list: any IANA name like Europe/Paris`);
    const tz = SHORT[raw.toLowerCase()] || raw;
    if (!sched.setTz(number, tz)) return extra.reply('❌ Unknown time zone. Use a name like Asia/Karachi, Europe/London, America/New_York.');
    return extra.reply(`✅ Time zone set to *${tz}*\nNow: ${sched.fmt(Date.now(), tz)}\n\nOld scheduled messages keep their own time.`);
  },
};
