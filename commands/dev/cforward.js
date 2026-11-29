/**
 * .cforward - post one message to the channels this session's account owns / administers.
 *
 *   Reply to a post with  .cforward                      -> all channels THIS session owns/admins
 *   .cforward https://whatsapp.com/channel/<code>/<id>   -> forward that channel post
 *   .cforward 1203...@newsletter,1204...@newsletter      -> only these channels (reply to a post / give a link)
 *   .cforward -a -s   (reply to a post or give a link)   -> EVERY connected session posts to the channels IT owns/admins
 *                                                           (each channel once). Only the main owner from config.js.
 *   .cforward stop | status                              -> control the running -a -s job
 *
 * Flags: --force (resend duplicates)  --sync (re-check channels with WhatsApp)
 *        --plain (no "Forwarded" label)  --fwd (add the label even if the source is not a channel post)
 *
 * Isolation: a normal call only ever uses the socket + files of the session that received the command.
 * Only -a -s (main owner) uses the other sessions' sockets, and only to post to their own channels.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const config = require('../../config');
const sc = require('../../lib/sessionContext');
const cp = require('../../utils/channelPost');

const TEST = config.__base?.cforwardTiming || {}; // tests may shorten the pauses
const DELAY_MIN = TEST.min ?? 4000, DELAY_MAX = TEST.max ?? 8000, SESSION_GAP_MIN = TEST.gapMin ?? 2000, SESSION_GAP_MAX = TEST.gapMax ?? 5000;
const rand = (a, b) => a + Math.floor(Math.random() * (b - a + 1));
const fmtMin = (ms) => { const m = Math.round(ms / 60000); return m < 1 ? '<1 min' : `~${m} min`; };
const nm = (r) => r.name || r.jid;
const MEDIA = cp.MEDIA_TYPES;

let job = null; // the running -a -s forward (one at a time)

// per-session duplicate record (sessions/<n>/database/cforward.json): fingerprint -> [jid]
const dupFile = (dbDir) => path.join(dbDir, 'cforward.json');
const readDup = (dbDir) => { try { return JSON.parse(fs.readFileSync(dupFile(dbDir), 'utf8')); } catch { return {}; } };
const writeDup = (dbDir, obj) => {
  const keys = Object.keys(obj);
  while (keys.length > 40) delete obj[keys.shift()];
  try { fs.writeFileSync(dupFile(dbDir), JSON.stringify(obj)); } catch {}
};

/**
 * Post to many channels. `sessions` = [{ number, dbDir, sock }]. Each channel is posted once,
 * by the first session that is owner/admin of it, using THAT session's socket.
 */
async function forward({ post, file, fwd, sessions, targets, sourceJid, force, shouldStop, onProgress }) {
  const res = { sent: [], failed: [], skipped: [], problems: [], stopped: false, plan: 0 };
  const plan = new Map(); // jid -> { rec, s }
  for (const s of sessions) {
    try {
      const list = targets ? targets.map((jid) => ({ jid, name: null })) : await cp.myAdminChannels(s.sock, { force: s.force });
      for (const rec of list) if (rec.jid !== sourceJid && !plan.has(rec.jid)) plan.set(rec.jid, { rec, s });
    } catch (e) { res.problems.push({ number: s.number, error: String(e?.message || e).slice(0, 120) }); }
  }
  res.plan = plan.size;
  const fp = cp.fingerprint(post, file);
  const dups = new Map(); // dbDir -> record
  let lastNumber = null;
  for (const [jid, { rec, s }] of plan) {
    if (shouldStop?.()) { res.stopped = true; break; }
    if (!dups.has(s.dbDir)) dups.set(s.dbDir, readDup(s.dbDir));
    const d = dups.get(s.dbDir);
    if (!force && d[fp]?.includes(jid)) { res.skipped.push({ rec, s }); onProgress?.(res); continue; }
    if (lastNumber !== null) await cp.sleep(rand(DELAY_MIN, DELAY_MAX) + (lastNumber !== s.number ? rand(SESSION_GAP_MIN, SESSION_GAP_MAX) : 0));
    lastNumber = s.number;
    const r = await cp.postToChannel(s.sock, jid, post, file, { fwd });
    if (r.ok) {
      res.sent.push({ rec, s, r });
      (d[fp] = d[fp] || []).push(jid);
      writeDup(s.dbDir, d);
    } else res.failed.push({ rec, s, reason: r.error || 'failed' });
    onProgress?.(res);
  }
  return res;
}

module.exports = {
  name: 'cforward',
  aliases: ['chforward'],
  category: 'dev',
  description: 'Forward a replied post / channel post link to your channels (-a -s: all sessions, main owner only)',
  usage: `${config.prefix}cforward [-a -s] [jid,jid] [post link] [--force] [--sync] [--plain] [--fwd]`,
  ownerOnly: true,

  async execute(sock, msg, args, extra) {
    const { reply, react } = extra;
    const low = args.map((a) => a.toLowerCase());
    const flag = (f) => low.includes(f);
    const force = flag('--force'), plain = flag('--plain'), forceFwd = flag('--fwd');
    const allSessions = flag('--all-sessions') || (flag('-a') && flag('-s')) || flag('-as') || flag('-sa');
    const rest = args.filter((a) => !a.startsWith('-'));
    const number = sc.sessionId();
    const tmpDir = path.join(os.tmpdir(), `cforward_${number}`);
    let tmpFile = null, deferCleanup = false;

    try {
      if (low[0] === 'stop' || low[0] === 'status') {
        if (!extra.isGlobalOwner) return reply('⛔ Only the main owner can control the all-sessions job.');
        if (!job) return reply('ℹ️ No all-sessions forward is running.');
        if (low[0] === 'stop') { job.stop = true; return reply('🛑 Stopping after the post that is being sent right now...'); }
        return reply(`📊 Progress: ${job.done}/${job.total}  (✅ ${job.sent} • ❌ ${job.failed} • ⏭️ ${job.skipped})\nRunning for ${fmtMin(Date.now() - job.startedAt)}`);
      }

      if (allSessions) {
        if (!extra.isGlobalOwner) return reply('⛔ *Restricted*\n-a -s can only be used by the main owner (config.js).\nNormal .cforward (this session\'s own channels) works for you.');
        if (job) return reply(`⏳ An all-sessions forward is already running (${job.done}/${job.total}). Use ${config.prefix}cforward stop`);
      }

      const linkArg = rest.find((a) => /whatsapp\.com\/channel\//i.test(a));
      const targets = [...new Set(rest.filter((a) => a !== linkArg).join(',').split(/[,\s]+/).map((t) => t.trim()).filter(Boolean)
        .map((t) => (/@newsletter$/i.test(t) ? t.toLowerCase() : (/^\d{8,}$/.test(t) ? `${t}@newsletter` : null))).filter(Boolean))];
      if (allSessions && targets.length) return reply('❌ -a -s cannot be combined with explicit target channels.');

      let post = null, sourceJid = null, sourceLabel = '', fwdInfo = null;

      if (linkArg) {
        const parsed = cp.parseChannelLink(linkArg);
        if (!parsed?.postId || !/^\d+$/.test(parsed.postId)) return reply('❌ Give the link of a single post: https://whatsapp.com/channel/CODE/POST_ID');
        await react('⏳');
        let meta;
        try { meta = await cp.resolveInvite(sock, parsed.code); } catch (e) { await react('❌'); return reply(`❌ Could not resolve the channel: ${e.message}`); }
        sourceJid = meta.jid;
        let got;
        try { got = await cp.getPostById(sock, sourceJid, parsed.postId); } catch (e) {
          await react('❌');
          return reply(`❌ Could not retrieve that post.\nReason: ${e.message}\n\n✅ Alternative: forward the post to this chat, reply to it and send ${config.prefix}cforward`);
        }
        const d = cp.describeContent(got.message);
        if (!d || d.unsupported) { await react('❌'); return reply('❌ That post type cannot be forwarded.'); }
        post = d;
        if (MEDIA.includes(d.type)) {
          const saved = await cp.saveMedia(sock, { remoteJid: sourceJid, id: parsed.postId }, got.message, tmpDir, `fw${parsed.postId}`);
          if (!saved) { await react('❌'); return reply('❌ Could not download the media of that post. Nothing was forwarded.'); }
          tmpFile = saved.path;
        }
        sourceLabel = `${meta.name || sourceJid} / post ${parsed.postId}`;
        fwdInfo = { jid: sourceJid, serverId: parsed.postId, name: meta.name || undefined };
      } else {
        const content = extra.utils?.getMessageContent ? extra.utils.getMessageContent(msg) : msg.message;
        const ctx = content?.extendedTextMessage?.contextInfo || null;
        const quoted = ctx?.quotedMessage;
        if (!quoted) {
          return reply(`ℹ️ *How to use ${config.prefix}cforward*\n\n1) Reply to a post (text/image/video/document/audio/sticker) with ${config.prefix}cforward → all channels this session owns/admins\n2) ${config.prefix}cforward 1203...@newsletter,1204...@newsletter (reply) → only those\n3) ${config.prefix}cforward https://whatsapp.com/channel/CODE/POST_ID\n\nFlags: --force resend • --sync re-check channels • --plain no "Forwarded" label • --fwd force the label${extra.isGlobalOwner ? `\n\nAll sessions (you are the main owner): ${config.prefix}cforward -a -s (reply or link)` : ''}`);
        }
        const q = cp.unwrap(quoted);
        const d = cp.describeContent(quoted);
        if (!d || d.unsupported) return reply('❌ That message type cannot be posted to a channel (text, image, video, audio, document, sticker).');
        post = d;
        const inner = q?.[d.type];
        const fni = inner?.contextInfo?.forwardedNewsletterMessageInfo;
        sourceJid = fni?.newsletterJid || (String(ctx?.remoteJid || '').endsWith('@newsletter') ? ctx.remoteJid : null);
        await react('⏳');
        if (MEDIA.includes(d.type)) {
          const saved = await cp.saveMedia(sock, { remoteJid: extra.from, id: ctx.stanzaId, participant: ctx.participant }, quoted, tmpDir, `fw${Date.now()}`);
          if (!saved) { await react('❌'); return reply('❌ Could not download the media of the replied message (too large / expired). Nothing was forwarded.'); }
          tmpFile = saved.path;
        }
        sourceLabel = sourceJid ? `${fni?.newsletterName || sourceJid} (replied post)` : 'replied message';
        if (sourceJid) fwdInfo = { jid: sourceJid, serverId: fni?.serverMessageId || undefined, name: fni?.newsletterName || undefined };
      }
      const fwd = plain ? null : (fwdInfo || (forceFwd ? {} : null));
      const style = fwd ? (fwd.jid ? 'forwarded from channel' : 'forwarded') : 'normal post';

      // ─────────── all sessions (background) ───────────
      if (allSessions) {
        const sessionManager = require('../../lib/sessionManager');
        const sessions = sessionManager.liveSessions().map((i) => ({ number: i.number, dbDir: i.dbDir, sock: i.getSock(), force: flag('--sync') })).filter((s) => s.sock);
        if (!sessions.length) { await react('❌'); return reply('❌ No connected session.'); }
        job = { startedAt: Date.now(), total: 0, done: 0, sent: 0, failed: 0, skipped: 0, stop: false };
        deferCleanup = true;
        await reply(`🚀 All-sessions forward started (${sessions.length} session(s)). Style: ${style}\nRandom pause ${DELAY_MIN / 1000}-${DELAY_MAX / 1000}s between posts.\nStop: ${config.prefix}cforward stop • Progress: ${config.prefix}cforward status`);
        const file = tmpFile;
        (async () => {
          try {
            const res = await forward({
              post, file, fwd, sessions, sourceJid, force,
              shouldStop: () => job.stop,
              onProgress: (r) => { job.total = r.plan; job.done = r.sent.length + r.failed.length + r.skipped.length; job.sent = r.sent.length; job.failed = r.failed.length; job.skipped = r.skipped.length; },
            });
            const by = new Map();
            for (const x of res.sent) { const v = by.get(x.s.number) || { ok: 0, bad: 0 }; v.ok++; by.set(x.s.number, v); }
            for (const x of res.failed) { const v = by.get(x.s.number) || { ok: 0, bad: 0 }; v.bad++; by.set(x.s.number, v); }
            let out = `*📢 ALL-SESSIONS FORWARD ${res.stopped ? '— STOPPED' : 'DONE'}*\nSource: ${sourceLabel}\nType: ${post.type.replace('Message', '')}\nStyle: ${style}\nTook: ${fmtMin(Date.now() - job.startedAt)}\n\n✅ Sent: ${res.sent.length}  ❌ Failed: ${res.failed.length}  ⏭️ Skipped: ${res.skipped.length}\n\n*By session*`;
            for (const [n, v] of [...by].slice(0, 40)) out += `\n📱 +${n}: ✅ ${v.ok}${v.bad ? `  ❌ ${v.bad}` : ''}`;
            if (res.failed.length) out += `\n\n❌ *Failures*\n` + res.failed.slice(0, 15).map((f) => `• ${nm(f.rec)} (+${f.s.number}) — ${f.reason}`).join('\n');
            if (res.problems.length) out += `\n\n⚠️ Sessions not used:\n` + res.problems.slice(0, 8).map((p) => `• +${p.number}: ${p.error}`).join('\n');
            await reply(out);
          } catch (e) {
            console.error('[cforward all-sessions]', e);
            try { await reply(`❌ All-sessions forward crashed: ${e.message}`); } catch {}
          } finally {
            job = null;
            if (file) { try { fs.unlinkSync(file); } catch {} }
          }
        })();
        return;
      }

      // ─────────── this session only ───────────
      const me = { number, dbDir: sc.dbDir(), sock, force: flag('--sync') };
      await reply(targets.length ? `🎯 Posting to ${targets.length} target channel(s)...` : '📢 Posting to the channels this session owns/admins...');
      const res = await forward({ post, file: tmpFile, fwd, sessions: [me], targets: targets.length ? targets : null, sourceJid, force });
      if (!res.plan && !res.problems.length) { await react('❌'); return reply(`❌ This account is not owner/admin of any channel${sourceJid ? ' (other than the source channel)' : ''}.\nGive targets directly: ${config.prefix}cforward 1203...@newsletter`); }
      const list = (arr, f) => arr.slice(0, 15).map(f).join('\n') + (arr.length > 15 ? `\n…and ${arr.length - 15} more` : '');
      let out = `*📢 CFORWARD SUMMARY*\nSession: +${number}\nSource: ${sourceLabel}\nType: ${post.type.replace('Message', '')}\nStyle: ${style}\n\n✅ *Sent: ${res.sent.length}*`;
      if (res.sent.length) out += `\n${list(res.sent, (x) => `${x.r.serverId ? '✅' : '📤'} ${nm(x.rec)}${x.r.note && x.r.note !== 'forwarded label' ? `\n   ↳ ${x.r.note}` : ''}`)}`;
      if (res.skipped.length) out += `\n\n⏭️ *Skipped (already sent): ${res.skipped.length}* — use --force to resend`;
      if (res.failed.length) out += `\n\n❌ *Failed: ${res.failed.length}*\n${list(res.failed, (f) => `• ${nm(f.rec)} — ${f.reason}`)}`;
      if (res.problems.length) out += `\n\n⚠️ ${res.problems[0].error}`;
      await reply(out);
      await react(res.failed.length && !res.sent.length ? '❌' : '✅');
    } catch (e) {
      console.error('[cforward]', e);
      await reply(`❌ ${e.message}`);
      await react('❌');
    } finally {
      if (!deferCleanup && tmpFile) { try { fs.unlinkSync(tmpFile); } catch {} }
    }
  },
};
