/**
 * Account tools (owner of the session): .getbio .blocklist .getprivacy .setmyname .setonline
 */
const config = require('../../config');

const cmd = (o) => ({
  name: o.name, aliases: o.aliases || [], category: 'owner', description: o.description, usage: o.usage || `.${o.name}`, ownerOnly: true,
  async execute(sock, msg, args, extra) {
    try { return await o.run(sock, msg, args, extra); } catch (e) { return extra.reply(`❌ ${String(e?.message || e).slice(0, 200)}`); }
  },
});
const jidOf = (msg, args, extra) => {
  const ctx = msg.message?.extendedTextMessage?.contextInfo;
  const m = ctx?.mentionedJid?.[0] || ctx?.participant;
  const d = String(args[0] || '').replace(/\D/g, '');
  if (d.length >= 8) return `${d}@s.whatsapp.net`;
  if (m) return m;
  if (!extra.isGroup) return extra.from;
  return null;
};

module.exports = [
  cmd({ name: 'getbio', aliases: ['userbio'], description: 'Read the bio (about) of a number', usage: '.getbio <number> (or reply / mention)',
    async run(sock, msg, args, extra) {
      const jid = jidOf(msg, args, extra); if (!jid) return extra.reply('Use: .getbio <number>, or reply to / mention someone.');
      const r = await sock.fetchStatus(jid); const s = Array.isArray(r) ? r[0] : r;
      const text = s?.status?.status ?? s?.status ?? '';
      return extra.reply(text ? `📝 *Bio of ${jid.split('@')[0]}*\n\n${text}${s?.status?.setAt ? `\n\n🕒 ${new Date(s.status.setAt).toISOString().slice(0, 10)}` : ''}` : 'No bio found (empty or hidden).');
    } }),
  cmd({ name: 'blocklist', aliases: ['blockedlist'], description: 'Numbers you have blocked', usage: '.blocklist',
    async run(sock, msg, args, extra) {
      const l = await sock.fetchBlocklist();
      if (!l?.length) return extra.reply('✅ You have not blocked anyone.');
      return extra.reply(`🚫 *Blocked (${l.length})*\n\n` + l.slice(0, 60).map((j, i) => `${i + 1}. ${String(j).split('@')[0]}`).join('\n') + (l.length > 60 ? `\n…and ${l.length - 60} more` : ''));
    } }),
  cmd({ name: 'getprivacy', aliases: ['privacyinfo'], description: 'Your WhatsApp privacy settings', usage: '.getprivacy',
    async run(sock, msg, args, extra) {
      const p = await sock.fetchPrivacySettings(true);
      const L = { all: 'Everyone', contacts: 'My contacts', contact_blacklist: 'Contacts except…', none: 'Nobody', match_last_seen: 'Same as last seen' };
      const v = (k) => L[p?.[k]] || p?.[k] || '-';
      return extra.reply(`🔐 *Privacy*\n\n👁️ Last seen: ${v('last')}\n🟢 Online: ${v('online')}\n🖼️ Profile photo: ${v('profile')}\n📝 About: ${v('status')}\n✔️ Read receipts: ${v('readreceipts')}\n👥 Groups add: ${v('groupadd')}`);
    } }),
  cmd({ name: 'setmyname', aliases: ['setprofilename'], description: 'Change your WhatsApp profile name', usage: '.setmyname <name>',
    async run(sock, msg, args, extra) {
      const name = args.join(' ').trim(); if (!name || name.length > 25) return extra.reply('Use: .setmyname <name> (up to 25 characters)');
      await sock.updateProfileName(name); return extra.reply('✅ Profile name changed.');
    } }),
  cmd({ name: 'setonline', description: 'Show yourself online or offline', usage: '.setonline <on|off>',
    async run(sock, msg, args, extra) {
      const v = String(args[0] || '').toLowerCase(); if (!['on', 'off'].includes(v)) return extra.reply(`Use: ${config.prefix}setonline on | off`);
      await sock.sendPresenceUpdate(v === 'on' ? 'available' : 'unavailable'); return extra.reply(`✅ Presence: ${v === 'on' ? 'online' : 'offline'}`);
    } }),
];
