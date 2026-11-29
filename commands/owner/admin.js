/**
 * .admin — hidden admin panel (main owner from config.js only, private chat).
 * Nobody else gets any reply and the command is not listed in any menu.
 * Settings saved here are layered over config.js (lib/adminSettings.js); editing config.js by hand always wins.
 */
const { downloadMediaMessage } = require('@whiskeysockets/baileys');
const config = require('../../config');
const adminSettings = require('../../lib/adminSettings');
const features = require('../../lib/features');
const registry = require('../../lib/commandRegistry');
const sessions = require('../../lib/sessionManager');
const capacity = require('../../lib/capacity');

const base = config.__base;
const tf = (v) => (v ? 'ON' : 'OFF');
const mark = (k) => (adminSettings.isOverridden(k) ? ' ✎' : '');

function overview(p) {
  const rows = registry.list();
  const custom = rows.filter((r) => r.custom).length;
  const off = rows.filter((r) => r.disabledAll || r.disabledSessions.length).length;
  const s = capacity.snapshot(sessions.localCount(), sessions.liveSessions().length);
  const f = features.publicView();
  const ch = base.newsletterJid ? `${base.newsletterName || base.newsletterJid}` : 'not set';
  return `🔐 *ADMIN PANEL* — ${base.botName} v${base.version}

📱 Devices: ${s.connected}/${s.devices} · RAM ${s.ramUsedMB}/${s.ramLimitMB} MB · CPU ${s.cpuPercent}%
🤖 Bot: *${base.botName}*${mark('botName')} · prefix *${base.prefix}*${mark('prefix')} · owner name *${(base.ownerName || [])[0] || '-'}*${mark('ownerName')} · pack *${base.packname}*${mark('packname')}
📢 Channel: ${ch}${mark('newsletterJid')} · auto react *${tf(base.channelAutoReact !== false)}*${mark('channelAutoReact')}
🧩 Commands: ${rows.length} (${custom} custom, ${off} disabled)
🎛️ Customize: *${tf(f.customize)}* · Update URL: *${f.updateUrl || base.updateZipUrl || process.env.UPDATE_ZIP_URL ? 'set' : 'not set'}* · Backup: *${tf(require('../../lib/backup').enabled())}*
(✎ = changed from WhatsApp; a value you edit in config.js always wins)

*Commands*
${p}admin sessions
${p}admin remove <number> confirm
${p}admin server
${p}admin bot name|prefix|owner|pack <text>
${p}admin bot image  (send or reply to a picture)
${p}admin bot reset <name|prefix|owner|pack|image>
${p}admin channel <link or id>
${p}admin channel react on|off
${p}admin channel emojis ❤️ 🔥 👍
${p}admin channel name|link <text>
${p}admin channel reset
${p}admin customize on|off
${p}admin updateurl <url|clear>
${p}admin backup  (status)
${p}admin backup now | auth | verify | history | restore confirm
${p}admin workers  (hosts, move, rebalance, logs ...)
${p}admin update  (check for an update now)
${p}admin cmd list [category]
${p}admin cmd off|on <command> [all|number]
${p}admin cmd install <gist/github link>  (or reply to code)
${p}admin cmd remove <custom command>
${p}admin max <number>  (0 = by memory)`;
}

async function pickImage(sock, msg, extra) {
  const own = msg.message?.imageMessage;
  const ctx = msg.message?.extendedTextMessage?.contextInfo;
  const quoted = ctx?.quotedMessage;
  const media = own ? msg : (quoted?.imageMessage || quoted?.stickerMessage) ? {
    key: { remoteJid: extra.from, id: ctx.stanzaId, participant: ctx.participant },
    message: quoted,
  } : null;
  if (!media) return null;
  return downloadMediaMessage(media, 'buffer', {}, { logger: undefined, reuploadRequest: sock.updateMediaMessage });
}

const BOT_KEYS = { name: 'botName', prefix: 'prefix', owner: 'ownerName', pack: 'packname' };

async function handleBot(sock, msg, args, extra, reply) {
  const sub = String(args[0] || '').toLowerCase();
  const value = args.slice(1).join(' ').trim();
  if (sub === 'image') {
    const buf = await pickImage(sock, msg, extra);
    if (!buf) return reply('📷 Send a picture with the caption `.admin bot image`, or reply to a picture with it.');
    let jpeg = buf;
    try { jpeg = await require('sharp')(buf).jpeg({ quality: 85 }).resize({ width: 1280, withoutEnlargement: true }).toBuffer(); } catch {}
    adminSettings.setImage(jpeg);
    return reply('✅ Default menu image updated.');
  }
  if (sub === 'reset') {
    const what = String(args[1] || '').toLowerCase();
    if (what === 'image') { adminSettings.setImage(null); return reply('✅ Menu image back to the built-in one.'); }
    if (!BOT_KEYS[what]) return reply('Use: reset name|prefix|owner|pack|image');
    adminSettings.reset(base, BOT_KEYS[what]);
    return reply(`✅ ${what} is back to the value in config.js.`);
  }
  if (!BOT_KEYS[sub]) return reply('Use: bot name|prefix|owner|pack <text>, bot image, bot reset <what>');
  if (!value) return reply(`Send a value. Example: .admin bot ${sub} <text>`);
  const v = adminSettings.set(base, BOT_KEYS[sub], value);
  return reply(`✅ ${sub}: *${Array.isArray(v) ? v[0] : v}*`);
}

async function handleChannel(sock, args, p, reply) {
  const sub = String(args[0] || '').toLowerCase();
  if (!sub) {
    return reply(`📢 *Channel*\nName: ${base.newsletterName || '-'}\nId: ${base.newsletterJid || 'not set'}\nLink: ${base.channelLink || '-'}\nAuto react: *${tf(base.channelAutoReact !== false)}*\nEmojis: ${(base.channelReactions || []).join(' ') || '-'}\n\nSet: ${p}admin channel <link or id>`);
  }
  if (sub === 'react') {
    const v = String(args[1] || '').toLowerCase();
    if (!['on', 'off'].includes(v)) return reply('Use: channel react on|off');
    adminSettings.set(base, 'channelAutoReact', v === 'on');
    return reply(`✅ Channel auto react: *${v.toUpperCase()}*`);
  }
  if (sub === 'emojis') {
    const list = args.slice(1);
    if (!list.length) return reply('Send emojis. Example: channel emojis ❤️ 🔥 👍');
    return reply(`✅ Reaction emojis: ${adminSettings.set(base, 'channelReactions', list).join(' ')}`);
  }
  if (sub === 'name' || sub === 'link') {
    const v = args.slice(1).join(' ').trim();
    adminSettings.set(base, sub === 'name' ? 'newsletterName' : 'channelLink', v);
    return reply(`✅ Channel ${sub} saved.`);
  }
  if (sub === 'reset') {
    for (const k of ['newsletterJid', 'newsletterName', 'channelLink']) adminSettings.reset(base, k);
    adminSettings.setFlag('newsletterSkipped', false);
    return reply('✅ Channel settings are back to config.js.');
  }
  const r = await require('../../lib/setup').setChannel(sock, args.join(' '));
  return reply(`✅ Channel saved: *${r.name}*\n${r.link || r.jid}\nAll connected devices will follow it.`);
}

async function handleBackup(args, p, reply) {
  const backup = require('../../lib/backup');
  const sub = String(args[0] || '').toLowerCase();
  const st = backup.status();
  const when = (ms) => (ms ? new Date(ms).toISOString().replace('T', ' ').slice(0, 19) : 'never');
  if (!sub || sub === 'status') {
    if (!st.enabled) return reply('☁️ *Backup* is OFF.\nSet GITHUB_TOKEN and BACKUP_ENCRYPTION_KEY in .env and restart.');
    const f = st.full; const c = st.checkpoint;
    return reply(`☁️ *Backup* (encrypted ZIP, private GitHub repo)\nRepo: ${st.repo}\n\n📦 Full (hourly): ${f.ok === null ? 'not yet' : f.ok ? '✅' : '❌'} ${when(f.at)}${f.info ? ` · ${f.info.files} files · ${f.info.sizeMB} MB${f.info.partial ? ' · PARTIAL' : ''}` : ''}${f.error ? `\n⚠️ ${f.error}` : ''}${f.nextInMin !== null ? `\nNext in ~${f.nextInMin} min` : ''}\n🔑 Auth checkpoint: ${c.ok === null ? 'not yet' : c.ok ? '✅' : '❌'} ${when(c.at)}${c.error ? `\n⚠️ ${c.error}` : ''}\n🛟 Recovery: level ${st.recovery.level}${st.recovery.pending ? ` · waiting for GitHub (${st.recovery.error})` : ''}\n\n${p}admin backup now | auth | verify | history | restore confirm`);
  }
  if (!st.enabled) return reply('☁️ Backup is OFF (GITHUB_TOKEN / BACKUP_ENCRYPTION_KEY missing).');
  if (sub === 'now') { await reply('⏳ Backing up…'); const r = await backup.runBackup(); return reply(r.ok ? `✅ Backup done: ${r.files} files, ${r.sizeMB} MB${r.partial ? ' (PARTIAL: ' + (r.skipped || []).slice(0, 3).join(', ') + ')' : ''}. Verified before it replaced the old one.` : `❌ ${r.error}\nThe previous backup is untouched.`); }
  if (sub === 'auth') { const r = await backup.runCheckpoint(); return reply(r.ok ? `✅ Auth checkpoint saved (${r.files} files).` : `❌ ${r.error}`); }
  if (sub === 'verify') { const r = await backup.verify(); return reply(r.ok ? `✅ Backup is good: ${r.files} files, ${r.sessions} session(s), ${r.sizeMB} MB, ${r.status}, ${when(r.createdAt)}` : `❌ ${r.error}`); }
  if (sub === 'history') { const h = backup.history().slice(0, 10); return reply(h.length ? '🧾 *Backup history*\n' + h.map((x) => `${when(x.at)} ${x.kind} ${x.ok ? '✅' : '❌'}${x.files ? ` ${x.files}f` : ''}${x.error ? ` ${x.error.slice(0, 60)}` : ''}`).join('\n') : 'No backups yet.'); }
  if (sub === 'restore') {
    if (String(args[1] || '').toLowerCase() !== 'confirm') return reply(`⚠️ Restore puts back files that are missing or damaged (newer local files are kept).\nSend: ${p}admin backup restore confirm`);
    const r = await backup.restore();
    return reply(r.ok ? `✅ Restored ${r.restored} file(s), kept ${r.kept}${r.started?.length ? `, started ${r.started.length} session(s)` : ''}.` : `❌ ${r.error}`);
  }
  return reply('Use: backup | now | auth | verify | history | restore confirm');
}

async function handleWorkers(args, p, reply) {
  const cluster = require('../../lib/cluster');
  const workers = require('../../lib/workers');
  if (!workers.isRunning()) return reply('🖥️ Workers are OFF. Set WORKER_API_SECRET and WORKER_1_URL (WORKER_2_URL ...) in .env on Main and restart.');
  const sub = String(args[0] || '').toLowerCase();
  const fmt = (h) => `• *${h.id}* ${h.status === 'online' ? '🟢' : '🔴'}${h.enabled === false ? ' (disabled)' : ''} — ${h.connected}/${h.sessions} devices${h.ramRatio != null ? ` · RAM ${Math.round(h.ramRatio * 100)}%` : ''}${h.cpu != null ? ` · CPU ${h.cpu}%` : ''}${h.rttMs != null ? ` · ${h.rttMs}ms` : ''}${h.needsUpdate ? ' · ⬆️ update available' : ''}${h.error ? `\n  ⚠️ ${h.error}` : ''}`;
  if (!sub || sub === 'list') {
    const o = cluster.overview();
    return reply(`🖥️ *Hosts*\n${o.hosts.map(fmt).join('\n')}\n\nWaiting pairings: ${o.totals.pendingPairings}\n\n${p}admin workers info <id> | enable <id> | disable <id> [drain] | drain <id>\n${p}admin workers move <number> <local|id> | rebalance [dry]\n${p}admin workers logs <id> | restart <id> | update <id> | events`);
  }
  if (sub === 'events') { const e = workers.recent().slice(0, 15); return reply(e.length ? '🧾 *Recent*\n' + e.map((x) => `${new Date(x.at).toISOString().slice(11, 19)} ${x.kind}: ${x.msg}`).join('\n') : 'No events yet.'); }
  if (sub === 'move') {
    const r = await cluster.assignSession(args[1], String(args[2] || ''));
    return reply(`✅ +${r.number} moved ${r.from} → ${r.to}.`);
  }
  if (sub === 'rebalance') {
    const r = await cluster.rebalance({ dry: String(args[1] || '') === 'dry' });
    return reply(r.plan ? `⚖️ ${r.result ? `Moved +${r.plan.number} ${r.plan.from} → ${r.plan.to}` : r.error ? `❌ ${r.error}` : `Plan: move +${r.plan.number} ${r.plan.from} → ${r.plan.to} (${r.plan.reason})`}` : '⚖️ Nothing needs to move.');
  }
  const id = String(args[1] || '');
  if (!id) return reply(`Use: ${p}admin workers ${sub} <worker id>`);
  const r = await cluster.exec(id, sub, { drain: String(args[2] || '') === 'drain' ? '1' : '' });
  if (sub === 'logs') return reply(`📜 *${id}*\n${r.logs.slice(-25).join('\n')}`.slice(0, 3500));
  if (sub === 'info') return reply(`🖥️ *${id}* ${r.worker.status}\nVersion ${r.worker.version} · RTT ${r.worker.rttMs ?? '?'}ms\nRAM ${r.worker.stats?.usedMB ?? '?'}/${r.worker.stats?.limitMB ?? '?'} MB · CPU ${r.worker.stats?.cpu ?? '?'}% · up ${r.worker.stats?.uptimeSec ?? '?'}s\nDevices: ${r.assigned.map((s) => `+${s.number}`).join(', ') || 'none'}${r.worker.error ? `\n⚠️ ${r.worker.error}` : ''}`);
  return reply(`✅ ${sub} ${id}: done.`);
}

async function handleCmd(sock, msg, args, extra, p, reply) {
  const sub = String(args[0] || '').toLowerCase();
  if (sub === 'list') {
    const cat = String(args[1] || '').toLowerCase();
    const rows = registry.list();
    if (!cat) {
      const by = {};
      for (const r of rows) (by[r.category] = by[r.category] || []).push(r);
      return reply('🧩 *Commands per category*\n' + Object.entries(by).map(([k, v]) => `• ${k}: ${v.length}${v.some((x) => x.disabledAll) ? ` (${v.filter((x) => x.disabledAll).length} off)` : ''}`).join('\n') + `\n\n${p}admin cmd list <category>`);
    }
    const sel = rows.filter((r) => r.category === cat);
    if (!sel.length) return reply('Category not found.');
    return reply(`🧩 *${cat}* (${sel.length})\n` + sel.map((r) => `${r.disabledAll ? '⛔' : r.disabledSessions.length ? '🚫' : '▫️'} ${r.name}${r.custom ? ' (custom)' : ''}`).join('\n'));
  }
  if (sub === 'off' || sub === 'on') {
    const name = String(args[1] || '').toLowerCase();
    if (!name) return reply(`Use: cmd ${sub} <command> [all|number]`);
    const scope = String(args[2] || 'all').toLowerCase();
    const r = registry.setDisabled(name, scope === 'all' ? 'all' : sessions.normalizeNumber(scope), sub === 'off');
    return reply(r.ok ? `✅ ${name} is now *${sub === 'off' ? 'disabled' : 'enabled'}* for ${scope === 'all' ? 'all devices' : scope}.` : `❌ ${r.error}`);
  }
  if (sub === 'remove') {
    const r = registry.removeCustom(args[1]);
    return reply(r.ok ? `✅ Custom command *${r.name}* removed.` : `❌ ${r.error}`);
  }
  if (sub === 'install') {
    let code = null, fileName = null;
    const link = args[1];
    if (link) { const got = await require('../../lib/codeFetcher').fetchCode(link); code = got.code; fileName = got.fileName; }
    else {
      const q = msg.message?.extendedTextMessage?.contextInfo?.quotedMessage;
      code = q?.conversation || q?.extendedTextMessage?.text || null;
    }
    if (!code) return reply('Send a gist/GitHub link, or reply to a message that contains the command code.');
    const r = registry.installCustom(code.replace(/^```(?:js|javascript)?\n?|```$/g, ''), { fileName });
    return reply(r.ok ? `✅ Installed: ${r.names.join(', ')} (${r.file})${r.replaced ? ' — replaced' : ''}\n⚠️ Custom commands run with full bot access.` : `❌ ${r.error}`);
  }
  return reply('Use: cmd list|off|on|install|remove');
}

module.exports = {
  name: 'admin',
  aliases: ['adminpanel'],
  category: 'owner',
  description: 'Hidden admin panel (main owner only)',
  usage: '.admin',
  hidden: true,
  globalOwnerOnly: true,
  privateOnly: true,

  async execute(sock, msg, args, extra) {
    const p = config.prefix;
    const reply = (t) => extra.reply(t);
    try {
      const sub = String(args[0] || '').toLowerCase();
      const rest = args.slice(1);
      if (!sub || sub === 'help') return reply(overview(p));

      if (sub === 'sessions') {
        const list = sessions.list();
        return reply(list.length ? `📱 *Devices (${list.length})*\n` + list.map((s) => `• +${s.number} — ${s.status}${s.parent ? ` (via ${s.parent})` : ''}`).join('\n') : '📱 No devices linked yet.');
      }
      if (sub === 'remove') {
        const n = sessions.normalizeNumber(rest[0]);
        if (!sessions.isValidNumber(n)) return reply('Use: remove <number> confirm');
        if (String(rest[1] || '').toLowerCase() !== 'confirm') return reply(`⚠️ This logs +${n} out and deletes its data.\nSend: ${p}admin remove ${n} confirm`);
        return reply((await sessions.removeSession(n)) ? `✅ +${n} removed.` : '❌ That number is not linked.');
      }
      if (sub === 'server') {
        const i = capacity.snapshot(sessions.localCount(), sessions.liveSessions().length);
        return reply(`🖥️ *Server*\nDevices: ${i.connected}/${i.devices}\nRAM: ${i.ramUsedMB}/${i.ramLimitMB} MB (bot ${i.processMB} MB, ~${i.perDeviceMB} MB per device)\nCPU: ${i.cpuPercent}% of one core\nBot data: ${i.dataMB} MB · disk free ${i.diskFreeMB ?? '?'} MB\nNew devices: ${i.canAccept ? 'accepted' : 'full'}`);
      }
      if (sub === 'bot') return await handleBot(sock, msg, rest, extra, reply);
      if (sub === 'channel' || sub === 'newsletter') return await handleChannel(sock, rest, p, reply);
      if (sub === 'customize') {
        const v = String(rest[0] || '').toLowerCase();
        if (!['on', 'off'].includes(v)) return reply(`Customize is *${tf(features.customize())}*. Use: customize on|off`);
        features.setCustomize(v === 'on');
        return reply(`✅ Customize: *${v.toUpperCase()}*. ${v === 'on' ? 'Device owners can now use .customize and .pair for their own bot.' : 'Device owners can no longer change the look of their bot.'}`);
      }
      if (sub === 'updateurl') {
        const v = rest.join(' ').trim();
        if (!v) return reply(`Update URL: ${features.updateUrl() || config.updateZipUrl || 'not set'}\nUse: updateurl <https link to a zip|clear>`);
        if (/^clear$/i.test(v)) { features.setUpdateUrl(''); return reply('✅ Update URL cleared.'); }
        if (!/^https:\/\/\S+$/i.test(v)) return reply('❌ Send an https link.');
        features.setUpdateUrl(v);
        return reply('✅ Update URL saved. Note: .update will now download from this link instead of the original owner\'s.');
      }
      if (sub === 'backup') return await handleBackup(rest, p, reply);
      if (sub === 'servers' || sub === 'workers') return await handleWorkers(rest, p, reply);
      if (sub === 'update') {
        const r = await require('../../lib/updater').check({ force: true });
        if (!r.checked) return reply(`❌ ${r.reason}`);
        if (r.error) return reply(`❌ ${r.error}`);
        return reply(r.changed ? `✅ Updated (${r.files} files${r.installed ? ', packages installed' : ''}). Restarting…` : r.baseline ? '✅ Update link remembered. Nothing applied; the next change of the zip will be installed.' : '✅ Already up to date.');
      }
      if (sub === 'cmd') return await handleCmd(sock, msg, rest, extra, p, reply);
      if (sub === 'max') {
        if (rest[0] === undefined) return reply(`Max devices: ${base.maxSessions || 'by server memory'}`);
        return reply(`✅ Max devices: ${adminSettings.set(base, 'maxSessions', rest[0]) || 'by server memory'}`);
      }
      return reply(`❓ Unknown option.\n\n${overview(p)}`);
    } catch (e) {
      return reply(`❌ ${String(e.message || e).slice(0, 300)}`);
    }
  },
};
