/**
 * Channel (WhatsApp newsletter) commands. All of them are owner commands of the session.
 * A channel can be given as: link | …@newsletter id | name saved with .chsave | nothing (= the main channel).
 */
const T = require('../../utils/channelTools');
const config = require('../../config');
const { downloadMediaMessage } = require('@whiskeysockets/baileys');

const P = () => config.prefix;
const quoted = (msg) => msg.message?.extendedTextMessage?.contextInfo?.quotedMessage || null;
const fail = (extra, e) => extra.reply(`❌ ${String(e?.message || e).slice(0, 200)}`);

/** small factory: { name, aliases, description, usage, run(sock, msg, args, extra) } */
const cmd = (o) => ({
  name: o.name, aliases: o.aliases || [], category: 'channel', description: o.description, usage: o.usage || `.${o.name}`,
  ownerOnly: o.ownerOnly !== false,
  async execute(sock, msg, args, extra) {
    try { return await o.run(sock, msg, args, extra); } catch (e) { return fail(extra, e); }
  },
});
const needArg = (args, extra, usage) => { if (!args.length) { extra.reply(`Use: ${usage}`); return true; } return false; };

module.exports = [
  cmd({ name: 'chinfo', aliases: ['channelstats'], description: 'Details of a channel (name, newsletter JID, profile picture, followers, link)', usage: '.chinfo <link|id|name> (or reply to forwarded channel post)', ownerOnly: false,
    async run(sock, msg, args, extra) {
      const prefix = extra.prefix || P() || '.';
      const argsText = Array.isArray(args) ? args.join(' ').trim() : String(args || '').trim();
      const target = T.extractChannelTarget(msg, argsText);
      if (!target) {
        const saved = argsText ? T.loadSaved()[argsText.toLowerCase()] : null;
        if (!saved) {
          return extra.reply(T.formatMissingChannelLinkPrompt(extra.commandName || 'chinfo', prefix, Boolean(argsText)));
        }
      }
      if (typeof extra.react === 'function') void extra.react('⏳').catch(() => {});
      const input = target?.inviteCode || target?.jid || argsText;
      const { jid, serverId, meta } = await T.resolve(sock, input, { needMeta: true, requireInput: true });
      if (!meta && !jid) throw new Error('Could not read that channel.');
      if (meta && !meta.name && target?.forwardedName) {
        meta.name = target.forwardedName;
      }
      const card = T.formatChannelInfoCard(meta, {
        jid,
        inviteCode: target?.inviteCode || meta?.invite || '',
        serverId: target?.serverId || serverId || null,
        fallbackName: target?.forwardedName || 'WhatsApp Channel',
      });
      await T.sendChannelInfoCard(sock, extra.from || msg.key.remoteJid, msg, card, meta, jid, extra.reply);
      if (typeof extra.react === 'function') void extra.react('✅').catch(() => {});
    } }),
  cmd({ name: 'chid', aliases: ['channeljid', 'chjid'], description: 'Get the id (…@newsletter) of a channel link or forwarded post', usage: '.chid <channel link> (or reply to forwarded post)', ownerOnly: false,
    async run(sock, msg, args, extra) {
      const target = T.extractChannelTarget(msg, args.join(' '));
      const input = target?.inviteCode || target?.jid || args[0] || '';
      if (!input) return extra.reply('Use: .chid <channel link> (or reply to a forwarded channel post)');
      const r = await T.resolve(sock, input);
      return extra.reply(r.jid);
    } }),
  cmd({ name: 'chlink', aliases: ['channellink'], description: 'Invite link of a channel', usage: '.chlink <id|name>',
    async run(sock, msg, args, extra) { const { meta } = await T.resolve(sock, args[0], { needMeta: true }); return extra.reply(meta?.invite ? `https://whatsapp.com/channel/${meta.invite}` : '❌ No invite link.'); } }),
  cmd({ name: 'chfollow', aliases: ['channelfollow'], description: 'Follow a channel', usage: '.chfollow <link>',
    async run(sock, msg, args, extra) { if (needArg(args, extra, '.chfollow <link>')) return; const r = await T.resolve(sock, args[0]); await sock.newsletterFollow(r.jid); return extra.reply('✅ Followed.'); } }),
  cmd({ name: 'chunfollow', aliases: ['channelunfollow'], description: 'Unfollow a channel', usage: '.chunfollow <link|id|name>',
    async run(sock, msg, args, extra) { if (needArg(args, extra, '.chunfollow <link>')) return; const r = await T.resolve(sock, args[0]); await sock.newsletterUnfollow(r.jid); return extra.reply('✅ Unfollowed.'); } }),
  cmd({ name: 'chmute', description: 'Mute a channel', usage: '.chmute <link|id|name>',
    async run(sock, msg, args, extra) { const r = await T.resolve(sock, args[0]); await sock.newsletterMute(r.jid); return extra.reply('🔕 Muted.'); } }),
  cmd({ name: 'chunmute', description: 'Unmute a channel', usage: '.chunmute <link|id|name>',
    async run(sock, msg, args, extra) { const r = await T.resolve(sock, args[0]); await sock.newsletterUnmute(r.jid); return extra.reply('🔔 Unmuted.'); } }),
  cmd({ name: 'chcreate', aliases: ['createchannel'], description: 'Create a new channel', usage: '.chcreate <name> | <description>',
    async run(sock, msg, args, extra) {
      const [name, ...d] = args.join(' ').split('|');
      if (!name?.trim()) return extra.reply('Use: .chcreate <name> | <description>');
      const m = T.flat(await sock.newsletterCreate(name.trim().slice(0, 100), d.join('|').trim().slice(0, 500) || null));
      return extra.reply(`✅ Channel created\n\n📢 ${m?.name || name}\n🆔 ${m?.id || '-'}\n🔗 ${m?.invite ? 'https://whatsapp.com/channel/' + m.invite : '-'}`);
    } }),
  cmd({ name: 'chname', aliases: ['setchname'], description: 'Change the name of your channel', usage: '.chname <id|name> | <new name>',
    async run(sock, msg, args, extra) {
      const [who, ...n] = args.join(' ').split('|'); const name = n.join('|').trim();
      if (!name) return extra.reply('Use: .chname <id or saved name> | <new name>');
      const r = await T.resolve(sock, who.trim()); await sock.newsletterUpdateName(r.jid, name.slice(0, 100)); return extra.reply('✅ Name changed.');
    } }),
  cmd({ name: 'chdesc', aliases: ['setchdesc'], description: 'Change the description of your channel', usage: '.chdesc <id|name> | <text>',
    async run(sock, msg, args, extra) {
      const [who, ...n] = args.join(' ').split('|'); const text = n.join('|').trim();
      if (!text) return extra.reply('Use: .chdesc <id or saved name> | <description>');
      const r = await T.resolve(sock, who.trim()); await sock.newsletterUpdateDescription(r.jid, text.slice(0, 500)); return extra.reply('✅ Description changed.');
    } }),
  cmd({ name: 'chpic', aliases: ['setchpic'], description: 'Set the picture of your channel (reply to an image)', usage: '.chpic <id|name> (reply to an image)',
    async run(sock, msg, args, extra) {
      const q = quoted(msg); const img = q?.imageMessage;
      if (!img) return extra.reply('Reply to an image with: .chpic <id or saved name>');
      const buf = await downloadMediaMessage({ key: msg.key, message: q }, 'buffer', {});
      const r = await T.resolve(sock, args[0]); await sock.newsletterUpdatePicture(r.jid, buf); return extra.reply('✅ Picture changed.');
    } }),
  cmd({ name: 'chrmpic', description: 'Remove the picture of your channel', usage: '.chrmpic <id|name>',
    async run(sock, msg, args, extra) { const r = await T.resolve(sock, args[0]); await sock.newsletterRemovePicture(r.jid); return extra.reply('✅ Picture removed.'); } }),
  cmd({ name: 'chdelete', aliases: ['deletechannel'], description: 'Delete your channel (needs "confirm")', usage: '.chdelete <id|name> confirm',
    async run(sock, msg, args, extra) {
      if (String(args[args.length - 1]).toLowerCase() !== 'confirm') return extra.reply('⚠️ This deletes the channel for ever.\nUse: .chdelete <id or saved name> confirm');
      const r = await T.resolve(sock, args[0] === 'confirm' ? '' : args[0]); await sock.newsletterDelete(r.jid); return extra.reply('🗑️ Channel deleted.');
    } }),
  cmd({ name: 'chsubs', aliases: ['chfollowers'], description: 'Number of followers', usage: '.chsubs <link|id|name>',
    async run(sock, msg, args, extra) { const { meta } = await T.resolve(sock, args[0], { needMeta: true }); return extra.reply(`👥 ${meta?.name || 'Channel'}: *${T.num(meta?.subscribers)}* followers`); } }),
  cmd({ name: 'chadmins', description: 'Number of admins of a channel', usage: '.chadmins <id|name>',
    async run(sock, msg, args, extra) { const r = await T.resolve(sock, args[0]); return extra.reply(`🛡️ Admins: *${await sock.newsletterAdminCount(r.jid)}*`); } }),
  cmd({ name: 'chdemote', description: 'Remove an admin of your channel', usage: '.chdemote <id|name> <number>',
    async run(sock, msg, args, extra) {
      const who = String(args[1] || '').replace(/\D/g, ''); if (!who) return extra.reply('Use: .chdemote <id or saved name> <number>');
      const r = await T.resolve(sock, args[0]); await sock.newsletterDemote(r.jid, `${who}@s.whatsapp.net`); return extra.reply('✅ Admin removed.');
    } }),
  cmd({ name: 'chpost', aliases: ['channelpost', 'postch'], description: 'Post a text (or the replied media) to your channel', usage: '.chpost <id|name> | <text>   (or reply to a media)',
    async run(sock, msg, args, extra) {
      const [who, ...t] = args.join(' ').split('|'); const text = t.join('|').trim();
      const r = await T.resolve(sock, who.trim()); const q = quoted(msg);
      if (q && (q.imageMessage || q.videoMessage || q.audioMessage)) {
        const buf = await downloadMediaMessage({ key: msg.key, message: q }, 'buffer', {});
        const body = q.imageMessage ? { image: buf, caption: text } : q.videoMessage ? { video: buf, caption: text } : { audio: buf, mimetype: 'audio/mp4' };
        await sock.sendMessage(r.jid, body);
      } else {
        if (!text) return extra.reply('Use: .chpost <id or saved name> | <text>   (or reply to an image/video/audio)');
        await sock.sendMessage(r.jid, { text });
      }
      return extra.reply('✅ Posted.');
    } }),
  cmd({ name: 'chposts', aliases: ['chlatest'], description: 'Latest posts (ids) of a channel', usage: '.chposts <link|id|name> [count]',
    async run(sock, msg, args, extra) {
      const r = await T.resolve(sock, args[0]); const n = Math.min(Math.max(parseInt(args[1]) || 5, 1), 20);
      const res = await sock.newsletterFetchMessages(r.jid, n);
      const posts = T.postsOf(res);
      if (!posts.length) return extra.reply('No posts found (or the channel is private).');
      return extra.reply(`📰 *Latest posts*\n\n` + posts.slice(-n).reverse().map((p) => `• #${p.serverId}${p.t ? ' — ' + new Date(p.t * 1000).toISOString().slice(0, 16).replace('T', ' ') : ''}`).join('\n') + `\n\nReact: ${P()}chreact <link of post> 🔥`);
    } }),
  cmd({ name: 'chreact', aliases: ['channelreact'], description: 'React to a channel post (post link or id)', usage: '.chreact <post link> <emoji>',
    async run(sock, msg, args, extra) {
      if (needArg(args, extra, '.chreact <post link> <emoji>')) return;
      const r = await T.resolve(sock, args[0]);
      if (!r.serverId) return extra.reply('Use the link of one post (…/channel/<code>/<number>).');
      await sock.newsletterReactMessage(r.jid, r.serverId, args[1] || '👍'); return extra.reply('✅ Reacted.');
    } }),
  cmd({ name: 'chreactall', description: 'React to the last posts of a channel', usage: '.chreactall <link|id|name> <emoji> [count]',
    async run(sock, msg, args, extra) {
      const r = await T.resolve(sock, args[0]); const emoji = args[1] || '❤️'; const n = Math.min(Math.max(parseInt(args[2]) || 5, 1), 10);
      const posts = T.postsOf(await sock.newsletterFetchMessages(r.jid, n)); let ok = 0;
      for (const p of posts.slice(-n)) { try { await sock.newsletterReactMessage(r.jid, p.serverId, emoji); ok++; } catch {} await new Promise((s) => setTimeout(s, 1200 + Math.random() * 1500)); }
      return extra.reply(`✅ Reacted to ${ok} post${ok === 1 ? '' : 's'}.`);
    } }),
  cmd({ name: 'chunreact', description: 'Remove your reaction from a post', usage: '.chunreact <post link>',
    async run(sock, msg, args, extra) { const r = await T.resolve(sock, args[0]); if (!r.serverId) return extra.reply('Use the link of one post.'); await sock.newsletterReactMessage(r.jid, r.serverId); return extra.reply('✅ Reaction removed.'); } }),
  cmd({ name: 'chsave', description: 'Save a channel under a short name', usage: '.chsave <name> <link|id>',
    async run(sock, msg, args, extra) {
      if (args.length < 2) return extra.reply('Use: .chsave <name> <link or id>');
      const name = args[0].toLowerCase().replace(/[^\w-]/g, '').slice(0, 20); if (!name) return extra.reply('Pick a simple name (letters, numbers).');
      const r = await T.resolve(sock, args[1], { needMeta: true }); const all = T.loadSaved();
      if (Object.keys(all).length >= 50 && !all[name]) return extra.reply('You can save up to 50 channels.');
      all[name] = { jid: r.jid, title: r.meta?.name || '' }; T.saveSaved(all); return extra.reply(`✅ Saved *${name}* → ${r.meta?.name || r.jid}`);
    } }),
  cmd({ name: 'chlist', aliases: ['mychannels'], description: 'Your saved channels', usage: '.chlist',
    async run(sock, msg, args, extra) {
      const all = T.loadSaved(); const k = Object.keys(all);
      return extra.reply(k.length ? `📢 *Saved channels* (${k.length})\n\n` + k.map((n) => `• *${n}* — ${all[n].title || all[n].jid}`).join('\n') : `Nothing saved yet.\nUse ${P()}chsave <name> <link>`);
    } }),
  cmd({ name: 'chdel', aliases: ['chunsave'], description: 'Remove a saved channel name', usage: '.chdel <name>',
    async run(sock, msg, args, extra) { const all = T.loadSaved(); const n = String(args[0] || '').toLowerCase(); if (!all[n]) return extra.reply('❌ No saved channel with that name.'); delete all[n]; T.saveSaved(all); return extra.reply('🗑️ Removed.'); } }),
  cmd({ name: 'chjoinall', description: 'Follow all saved channels', usage: '.chjoinall',
    async run(sock, msg, args, extra) {
      const all = T.loadSaved(); let ok = 0, bad = 0;
      for (const v of Object.values(all)) { try { await sock.newsletterFollow(v.jid); ok++; } catch { bad++; } await new Promise((s) => setTimeout(s, 2500 + Math.random() * 3000)); }
      return extra.reply(`✅ Followed ${ok}${bad ? `, ${bad} already followed / failed` : ''}.`);
    } }),
  cmd({ name: 'chcast', aliases: ['chbroadcast'], description: 'Post one text to all saved channels you own', usage: '.chcast <text>',
    async run(sock, msg, args, extra) {
      const text = args.join(' ').trim(); if (!text) return extra.reply('Use: .chcast <text>');
      const all = T.loadSaved(); let ok = 0, bad = 0;
      for (const v of Object.values(all)) { try { await sock.sendMessage(v.jid, { text }); ok++; } catch { bad++; } await new Promise((s) => setTimeout(s, 3000 + Math.random() * 3000)); }
      return extra.reply(`📣 Posted to ${ok} channel${ok === 1 ? '' : 's'}${bad ? `, ${bad} failed (not yours?)` : ''}.`);
    } }),
  cmd({ name: 'chfwd', aliases: ['forwardtochannel'], description: 'Forward the replied message to a channel', usage: '.chfwd <id|name> (reply to a message)',
    async run(sock, msg, args, extra) {
      const q = quoted(msg); if (!q) return extra.reply('Reply to a message with: .chfwd <id or saved name>');
      const r = await T.resolve(sock, args[0]);
      const text = q.conversation || q.extendedTextMessage?.text;
      if (text) await sock.sendMessage(r.jid, { text });
      else if (q.imageMessage || q.videoMessage || q.audioMessage) {
        const buf = await downloadMediaMessage({ key: msg.key, message: q }, 'buffer', {});
        await sock.sendMessage(r.jid, q.imageMessage ? { image: buf, caption: q.imageMessage.caption || '' } : q.videoMessage ? { video: buf, caption: q.videoMessage.caption || '' } : { audio: buf, mimetype: 'audio/mp4' });
      } else return extra.reply('That type of message cannot be forwarded to a channel.');
      return extra.reply('✅ Sent to the channel.');
    } }),
  cmd({ name: 'chhelp', aliases: ['channelhelp', 'chmenu'], description: 'All channel commands', usage: '.chhelp', ownerOnly: false,
    async run(sock, msg, args, extra) {
      const p = P();
      return extra.reply(`📢 *Channel commands*\n\n*Info*  ${p}chinfo ${p}chid ${p}chlink ${p}chsubs ${p}chadmins ${p}chposts\n*Follow*  ${p}chfollow ${p}chunfollow ${p}chmute ${p}chunmute ${p}chjoinall\n*Manage*  ${p}chcreate ${p}chname ${p}chdesc ${p}chpic ${p}chrmpic ${p}chdelete ${p}chdemote\n*Post*  ${p}chpost ${p}chfwd ${p}chcast ${p}schedule <channel id> …\n*React & Boost*  ${p}autochreact ${p}chreactboost ${p}chreact ${p}chreactall ${p}chunreact\n*Saved*  ${p}chsave ${p}chlist ${p}chdel ${p}chfind ${p}chrename ${p}chcount ${p}chexport ${p}chimport\n*More*  ${p}chlinks ${p}chtop ${p}chfollowlinks ${p}chunfollowall ${p}chmuteall ${p}chunmuteall ${p}chreactmulti ${p}chemojis ${p}chfwdall ${p}chschedule ${p}chlinkpost\n\nA channel can be a link, a …@newsletter id, or a name from ${p}chsave.`);
    } }),
];
