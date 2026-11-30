/**
 * Group Time Schedule / Auto Mute-Unmute Command (.gctime)
 * Execution is intercepted by the per-session feature engine in src/server/whatsapp.ts
 * with background 20-second schedule checking & official channel forward headers.
 */

module.exports = {
  name: 'gctime',
  aliases: ['gcmute', 'gcschedule', 'autotime'],
  category: 'admin',
  description: 'Auto-open and auto-close group at specific daily times or countdown timers',
  usage: '.gctime <close 23:00 open 07:00 | close 30m | open 1h | off>',
  groupOnly: true,
  adminOnly: true,
  botAdminNeeded: true,

  async execute(sock, msg, args, extra) {
    const p = extra.prefix || '.';
    return extra.reply(
      `⏰ *VIP Group Time Scheduler*\n\n` +
        `• *${p}gctime close 23:00 open 07:00* — Daily auto-close & auto-open\n` +
        `• *${p}gctime close 30m* — Auto-close group in 30 minutes\n` +
        `• *${p}gctime open 1h* — Auto-open group in 1 hour\n` +
        `• *${p}gctime off* — Clear active schedule`
    );
  },
};
