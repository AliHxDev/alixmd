/**
 * .unschedule <id|all>
 */
const sched = require('../../lib/scheduler');
const sc = require('../../lib/sessionContext');

module.exports = {
  name: 'unschedule',
  aliases: ['schedcancel', 'schedremove', 'schedel'],
  category: 'schedule',
  description: 'Cancel a scheduled message (by id) or all of them',
  usage: '.unschedule <id|all>',
  ownerOnly: true,

  async execute(sock, msg, args, extra) {
    const id = String(args[0] || '').trim().toLowerCase();
    if (!id) return extra.reply('Usage: .unschedule <id|all>\nSee ids with .schedules');
    const n = sched.remove(sc.current()?.number, id);
    return extra.reply(n ? `🗑️ Removed ${n} scheduled message${n > 1 ? 's' : ''}.` : '❌ No scheduled message with that id.');
  },
};
