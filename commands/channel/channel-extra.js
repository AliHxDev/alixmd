/**
 * More channel commands (owner of the session). Same rules as channel.js:
 * a channel is a link, a …@newsletter id or a name saved with .chsave
 */
const T = require('../../utils/channelTools');
const sched = require('../../lib/scheduler');
const sc = require('../../lib/sessionContext');
const config = require('../../config');
const { downloadMediaMessage } = require('@whiskeysockets/baileys');

const P = () => config.prefix;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const gap = (a = 2500, b = 5500) => sleep(a + Math.random() * (b - a));
const quoted = (msg) => msg.message?.extendedTextMessage?.contextInfo?.quotedMessage || null;
const LINKS = /https?:\/\/(?:www\.)?whatsapp\.com\/channel\/[\w-]+(?:\/\d+)?/gi;

const cmd = (o) => ({
  name: o.name, aliases: o.aliases || [], category: 'channel', description: o.description, usage: o.usage || `.${o.name}`,
  ownerOnly: true,
  async execute(sock, msg, args, extra) {
    try { return await o.run(sock, msg, args, extra); } catch (e) { return extra.reply(`❌ ${String(e?.message || e).slice(0, 200)}`); }
  },
});

/** saved channels as [name, {jid,title}] */
const saved = () => Object.entries(T.loadSaved());

const eachSaved = async (extra, label, fn) => {
  const list = saved();
  if (!list.length) return extra.reply(`Nothing saved yet. Use ${P()}chsave <name> <link>`);
  let ok = 0, bad = 0;
  for (const [, v] of list) { try { await fn(v); ok++; } catch { bad++; } await gap(); }
  return extra.reply(`${label}: ${ok} done${bad ? `, ${bad} failed` : ''}.`);
};

module.exports = [
  cmd({ name: 'chlinks', description: 'Invite links of all saved channels', usage: '.chlinks',
    async run(sock, msg, args, extra) {
      const list = saved(); if (!list.length) return extra.reply('Nothing saved yet.');
      const out = [];
      for (const [n, v] of list.slice(0, 25)) { try { const f = await T.metaByJid(sock, v.jid); out.push(f?.invite ? `• *${n}* — https://whatsapp.com/channel/${f.invite}` : `• *${n}* — (link not available)`); } catch { out.push(`• *${n}* — (link not available)`); } }
      return extra.reply('🔗 *Saved channel links*\n\n' + out.join('\n'));
    } }),
  cmd({ name: 'chexport', description: 'Export the saved channels as text (to keep or move to another number)', usage: '.chexport',
    async run(sock, msg, args, extra) {
      const list = saved(); if (!list.length) return extra.reply('Nothing saved yet.');
      return extra.reply(`${P()}chimport\n` + list.map(([n, v]) => `${n}=${v.jid}`).join('\n'));
    } }),
  cmd({ name: 'chimport', description: 'Import channels exported with .chexport (name=id lines)', usage: '.chimport <lines>',
    async run(sock, msg, args, extra) {
      const text = (msg.message?.conversation || msg.message?.extendedTextMessage?.text || '').split('\n').slice(1).join('\n') || args.join('\n');
      const all = T.loadSaved(); let n = 0;
      for (const line of text.split(/\n+/)) {
        const m = /^\s*([\w-]{1,20})\s*=\s*(\d+@newsletter)\s*$/.exec(line);
        if (m && Object.keys(all).length < 50) { all[m[1].toLowerCase()] = { jid: m[2], title: '' }; n++; }
      }
      if (!n) return extra.reply(`Paste the lines after the command:\n${P()}chimport\nname=1203...@newsletter`);
      T.saveSaved(all); return extra.reply(`✅ Imported ${n} channel${n > 1 ? 's' : ''}.`);
    } }),
  cmd({ name: 'chfollowlinks', aliases: ['chfollowmany'], description: 'Follow every channel link found in your message (or the replied one)', usage: '.chfollowlinks <link1> <link2> …',
    async run(sock, msg, args, extra) {
      const q = quoted(msg);
      const text = `${args.join(' ')} ${q?.conversation || q?.extendedTextMessage?.text || ''}`;
      const links = [...new Set(text.match(LINKS) || [])].slice(0, 15);
      if (!links.length) return extra.reply('Send channel links after the command (or reply to a message that has them).');
      let ok = 0, bad = 0;
      for (const l of links) { try { const r = await T.resolve(sock, l); await sock.newsletterFollow(r.jid); ok++; } catch { bad++; } await gap(); }
      return extra.reply(`✅ Followed ${ok}${bad ? `, ${bad} failed or already followed` : ''}.`);
    } }),
  cmd({ name: 'chunfollowall', description: 'Unfollow all saved channels', usage: '.chunfollowall',
    async run(sock, msg, args, extra) { return eachSaved(extra, '🚪 Unfollow', (v) => sock.newsletterUnfollow(v.jid)); } }),
  cmd({ name: 'chmuteall', description: 'Mute all saved channels', usage: '.chmuteall',
    async run(sock, msg, args, extra) { return eachSaved(extra, '🔕 Mute', (v) => sock.newsletterMute(v.jid)); } }),
  cmd({ name: 'chunmuteall', description: 'Unmute all saved channels', usage: '.chunmuteall',
    async run(sock, msg, args, extra) { return eachSaved(extra, '🔔 Unmute', (v) => sock.newsletterUnmute(v.jid)); } }),
  cmd({ name: 'chreactmulti', description: 'React to one post with several emojis (one after another)', usage: '.chreactmulti <post link> 🔥 ❤️ 😂',
    async run(sock, msg, args, extra) {
      const r = await T.resolve(sock, args[0]);
      if (!r.serverId) return extra.reply('Use the link of one post (…/channel/<code>/<number>).');
      const emojis = args.slice(1).filter(Boolean).slice(0, 6); if (!emojis.length) return extra.reply('Add emojis after the link.');
      for (const e of emojis) { await sock.newsletterReactMessage(r.jid, r.serverId, e); await gap(1500, 3000); }
      return extra.reply('✅ Done.');
    } }),
  cmd({ name: 'chfwdall', aliases: ['chrepostall'], description: 'Forward the replied message to all saved channels', usage: '.chfwdall (reply to a message)',
    async run(sock, msg, args, extra) {
      const q = quoted(msg); if (!q) return extra.reply('Reply to a message with .chfwdall');
      const text = q.conversation || q.extendedTextMessage?.text;
      let body;
      if (text) body = { text };
      else if (q.imageMessage || q.videoMessage || q.audioMessage) {
        const buf = await downloadMediaMessage({ key: msg.key, message: q }, 'buffer', {});
        body = q.imageMessage ? { image: buf, caption: q.imageMessage.caption || '' } : q.videoMessage ? { video: buf, caption: q.videoMessage.caption || '' } : { audio: buf, mimetype: 'audio/mp4' };
      } else return extra.reply('That type of message cannot be posted to a channel.');
      return eachSaved(extra, '📣 Posted', (v) => sock.sendMessage(v.jid, body));
    } }),
  cmd({ name: 'chschedule', aliases: ['chsched', 'schedulech'], description: 'Schedule a text post to a channel', usage: '.chschedule <id|name> <when> <text>',
    async run(sock, msg, args, extra) {
      if (args.length < 3) return extra.reply(`Use: ${P()}chschedule <id or saved name> <when> <text>\nExample: ${P()}chschedule news 20:00 Good evening everyone!\nTimes: see ${P()}schedule`);
      const r = await T.resolve(sock, args[0]);
      const number = sc.current()?.number; const tz = sched.getTz(number);
      const w = sched.parseWhen(args.slice(1), tz); if (w.error) return extra.reply(`❌ ${w.error}`);
      const text = args.slice(1 + w.used).join(' ').trim(); if (!text) return extra.reply('❌ Write the text after the time.');
      const job = sched.add(number, { to: r.jid, text, at: w.at, repeat: w.repeat, rep: w.rep });
      return extra.reply(`✅ Channel post scheduled [${job.id}]\n🕒 ${sched.fmt(job.at, tz)} (${tz})${job.repeat ? `\n🔁 ${job.repeat}` : ''}`);
    } }),
  cmd({ name: 'chtop', aliases: ['chrank'], description: 'Saved channels ranked by followers', usage: '.chtop',
    async run(sock, msg, args, extra) {
      const list = saved(); if (!list.length) return extra.reply('Nothing saved yet.');
      const rows = [];
      for (const [n, v] of list.slice(0, 20)) { try { const f = await T.metaByJid(sock, v.jid); rows.push([n, Number(f?.subscribers || 0)]); } catch { rows.push([n, 0]); } await sleep(700); }
      rows.sort((a, b) => b[1] - a[1]);
      return extra.reply('🏆 *Your channels by followers*\n\n' + rows.map(([n, c], i) => `${i + 1}. *${n}* — ${T.num ? T.num(c) : c}`).join('\n'));
    } }),
  cmd({ name: 'chfind', description: 'Search your saved channels by name', usage: '.chfind <text>',
    async run(sock, msg, args, extra) {
      const q = args.join(' ').toLowerCase(); if (!q) return extra.reply('Use: .chfind <text>');
      const hit = saved().filter(([n, v]) => n.includes(q) || String(v.title).toLowerCase().includes(q));
      return extra.reply(hit.length ? hit.map(([n, v]) => `• *${n}* — ${v.title || v.jid}`).join('\n') : 'No saved channel matches.');
    } }),
  cmd({ name: 'chrename', description: 'Rename a saved channel (only the short name here)', usage: '.chrename <old> <new>',
    async run(sock, msg, args, extra) {
      const all = T.loadSaved(); const a = String(args[0] || '').toLowerCase(); const b = String(args[1] || '').toLowerCase().replace(/[^\w-]/g, '').slice(0, 20);
      if (!all[a] || !b) return extra.reply('Use: .chrename <old name> <new name>');
      if (all[b]) return extra.reply('That name is already used.');
      all[b] = all[a]; delete all[a]; T.saveSaved(all); return extra.reply('✅ Renamed.');
    } }),
  cmd({ name: 'chcount', description: 'How many channels are saved', usage: '.chcount',
    async run(sock, msg, args, extra) { return extra.reply(`📢 Saved channels: ${saved().length}/50`); } }),
  cmd({ name: 'chlinkpost', description: 'Post a text with a link preview line to a channel', usage: '.chlinkpost <id|name> <url> <text>',
    async run(sock, msg, args, extra) {
      if (args.length < 3 || !/^https?:\/\//i.test(args[1])) return extra.reply('Use: .chlinkpost <id or name> <https://link> <text>');
      const r = await T.resolve(sock, args[0]);
      await sock.sendMessage(r.jid, { text: `${args.slice(2).join(' ')}\n\n${args[1]}` });
      return extra.reply('✅ Posted.');
    } }),
  cmd({ name: 'chemojis', aliases: ['chrandomreact'], description: 'React with random emojis to the latest posts of a channel', usage: '.chemojis <link|id|name> [count]',
    async run(sock, msg, args, extra) {
      const r = await T.resolve(sock, args[0]); const n = Math.min(Math.max(parseInt(args[1]) || 5, 1), 10);
      const E = ['❤️', '🔥', '👍', '😍', '🎉', '👏', '💯', '😂'];
      const posts = T.postsOf(await sock.newsletterFetchMessages(r.jid, n)); let ok = 0;
      for (const p of posts.slice(-n)) { try { await sock.newsletterReactMessage(r.jid, p.serverId, E[Math.floor(Math.random() * E.length)]); ok++; } catch {} await gap(1200, 2800); }
      return extra.reply(`✅ Reacted to ${ok} post${ok === 1 ? '' : 's'}.`);
    } }),
];
