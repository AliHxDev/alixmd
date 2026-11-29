/**
 * Group helpers: .memberscount .randommember .setgcname .wapoll
 */
const { pick } = require('../../utils/mini');
const config = require('../../config');

const g = (o) => ({
  name: o.name, aliases: o.aliases || [], category: 'group', description: o.description, usage: o.usage || `.${o.name}`,
  groupOnly: true, ...(o.adminOnly ? { adminOnly: true } : {}), ...(o.botAdminOnly ? { botAdminOnly: true } : {}),
  async execute(sock, msg, args, extra) {
    try { return await o.run(sock, msg, args, extra); } catch (e) { return extra.reply(`❌ ${String(e?.message || e).slice(0, 200)}`); }
  },
});

module.exports = [
  g({ name: 'memberscount', aliases: ['gcmembers'], description: 'How many members and admins this group has', usage: '.memberscount',
    async run(sock, msg, args, extra) {
      const m = extra.groupMetadata || await sock.groupMetadata(extra.from);
      const ps = m.participants || []; const admins = ps.filter((p) => p.admin).length;
      return extra.reply(`👥 *${m.subject}*\n\nMembers: ${ps.length}\nAdmins: ${admins}\nOthers: ${ps.length - admins}`);
    } }),
  g({ name: 'randommember', aliases: ['pickmember'], description: 'Pick a random member of the group', usage: '.randommember',
    async run(sock, msg, args, extra) {
      const m = extra.groupMetadata || await sock.groupMetadata(extra.from);
      const p = pick((m.participants || []).filter((x) => x.id));
      const num = String(p.jid || p.id).split('@')[0];
      return sock.sendMessage(extra.from, { text: `🎯 Chosen: @${num}`, mentions: [p.jid || p.id] }, { quoted: msg });
    } }),
  g({ name: 'setgcname', aliases: ['renamegc'], description: 'Change the group name', usage: '.setgcname <new name>', adminOnly: true, botAdminOnly: true,
    async run(sock, msg, args, extra) {
      const n = args.join(' ').trim(); if (!n || n.length > 100) return extra.reply('Use: .setgcname <new name> (up to 100 characters)');
      await sock.groupUpdateSubject(extra.from, n); return extra.reply('✅ Group name changed.');
    } }),
  g({ name: 'wapoll', aliases: ['makepoll'], description: 'Create a poll: question | option 1 | option 2 …', usage: '.wapoll <question> | <option> | <option>',
    async run(sock, msg, args, extra) {
      const parts = args.join(' ').split('|').map((s) => s.trim()).filter(Boolean);
      if (parts.length < 3 || parts.length > 13) return extra.reply(`Use: ${config.prefix}wapoll Best fruit? | Mango | Apple | Banana\n(2 to 12 options)`);
      await sock.sendMessage(extra.from, { poll: { name: parts[0].slice(0, 100), values: parts.slice(1).map((x) => x.slice(0, 100)), selectableCount: 1 } });
    } }),
];
