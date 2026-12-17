'use strict';

console.log('[gjid] 📦 FILE LOADED');

const INVITE_RE = /chat\.whatsapp\.com\/(?:invite\/)?([A-Za-z0-9_-]{10,})/i;

function findInviteCode(...texts) {
  for (const t of texts) {
    if (!t) continue;
    const m = String(t).match(INVITE_RE);
    if (m) return m[1];
  }
  return null;
}

function withTimeout(promise, ms, label) {
  return new Promise((resolve) => {
    let done = false;
    const timer = setTimeout(() => {
      if (done) return;
      done = true;
      resolve({ timeout: true, label });
    }, ms);
    Promise.resolve(promise).then(
      (v) => { if (!done) { done = true; clearTimeout(timer); resolve({ ok: true, value: v }); } },
      (e) => { if (!done) { done = true; clearTimeout(timer); resolve({ ok: false, error: e }); } }
    );
  });
}

module.exports = {
  name: 'gjid',
  category: 'General',

  async execute(...allArgs) {
    const log = (m) => console.log(`[gjid] ${m}`);
    log('=== TRIGGERED ===');
    log(`arg count: ${allArgs.length}`);

    let sock = null, msg = null, args = [], ctx = null;

    for (let i = 0; i < allArgs.length; i++) {
      const a = allArgs[i];
      if (!a) continue;

      if (typeof a !== 'object') {
        if (typeof a === 'string') log(`string arg[${i}]: ${a.slice(0, 80)}`);
        continue;
      }

      // ── sock detection (FIX: user ki condition hata di) ──────────
      if (!sock && typeof a.sendMessage === 'function') {
        // Baileys sock me in me se koi ek zaroor hota hai
        if (a.groupFetchAllParticipating ||
            a.groupGetInviteInfo ||
            a.groupMetadata ||
            a.authState ||
            a.ws ||
            a.user !== undefined) {
          sock = a;
          log(`sock at arg[${i}]`);
          continue;
        }
      }

      if (!ctx && typeof a.reply === 'function') {
        ctx = a;
        log(`ctx at arg[${i}]`);
        continue;
      }

      if (!msg && a.key && (a.message || a.msg)) {
        msg = a;
        log(`msg at arg[${i}]`);
        continue;
      }

      if (!args.length && Array.isArray(a)) {
        args = a;
        log(`args array at arg[${i}]: ${JSON.stringify(a)}`);
        continue;
      }
    }

    // ── Extra fallbacks (bohot important) ──────────────────────────
    if (!sock && ctx?.sock) sock = ctx.sock;
    if (!sock && msg?.sock) sock = msg.sock;
    if (!sock && msg?.client) sock = msg.client;
    if (!args.length && ctx?.args) args = Array.isArray(ctx.args) ? ctx.args : [ctx.args];
    if (!msg && ctx?.msg) msg = ctx.msg;
    if (!msg && ctx?.message) msg = ctx.message;
    if (!ctx && msg && typeof msg.reply === 'function') ctx = msg;

    log(`resolved → sock:${!!sock} msg:${!!msg} ctx:${!!ctx} args:${args.length}`);

    // ── Reply helper ──────────────────────────────────────────────
    const reply = async (text) => {
      log(`REPLY: ${String(text).slice(0, 100)}`);
      if (ctx?.reply) {
        try { await ctx.reply(text); return true; }
        catch (e) { log(`ctx.reply err: ${e.message}`); }
      }
      const jid = msg?.key?.remoteJid || ctx?.from || ctx?.chat;
      if (sock && jid) {
        try { await sock.sendMessage(jid, { text }); return true; }
        catch (e) { log(`sock.sendMessage err: ${e.message}`); }
      }
      log('❌ No reply method available');
      return false;
    };

    try {
      const from = msg?.key?.remoteJid || ctx?.from || ctx?.chat || '';
      const argText = args.join(' ').trim();
      const fullText = ctx?.text || ctx?.body || msg?.message?.conversation || '';

      log(`from: ${from}`);
      log(`argText: "${argText}"`);

      if (!sock) {
        await reply('❌ sock not found in any arg. Command framework apna (sock, msg, args) pass kar raha hai kya?');
        return;
      }

      // ── PATH 1: invite link ─────────────────────────────────────
      const code = findInviteCode(argText, fullText, ...args);
      if (code) {
        log(`invite code: ${code}`);

        if (typeof sock.groupGetInviteInfo !== 'function') {
          await reply(`❌ groupGetInviteInfo missing in this Baileys build.\nCode: ${code}`);
          return;
        }

        const r = await withTimeout(sock.groupGetInviteInfo(code), 15000, 'invite');
        if (r.timeout) { await reply('⏱️ Timeout resolving invite'); return; }
        if (!r.ok) {
          log(`invite error: ${r.error?.stack || r.error}`);
          await reply(`❌ ${r.error?.message || 'unknown error'}\nCode: ${code}`);
          return;
        }

        const info = r.value || {};
        const jid = info.id || info.jid;
        if (!jid) {
          await reply(`⚠️ No JID in response. Keys: ${Object.keys(info).join(', ')}`);
          return;
        }

        await reply(
          `✅ *Group JID*\n\n` +
          `📛 ${info.subject || 'Unknown'}\n` +
          `🆔 ${jid}\n` +
          `👥 ${info.size || '?'}`
        );
        return;
      }

      // ── PATH 2: list ────────────────────────────────────────────
      if (/^list$/i.test(argText)) {
        if (typeof sock.groupFetchAllParticipating !== 'function') {
          await reply('❌ groupFetchAllParticipating missing');
          return;
        }
        const r = await withTimeout(sock.groupFetchAllParticipating(), 20000, 'list');
        if (r.timeout) { await reply('⏱️ Timeout'); return; }
        if (!r.ok) { await reply(`❌ ${r.error?.message}`); return; }

        const groups = Object.values(r.value || {});
        if (!groups.length) { await reply('❌ No groups joined'); return; }

        const lines = ['📋 *Groups*', ''];
        for (const g of groups.slice(0, 50)) {
          lines.push(`• *${g.subject || '?'}*`);
          lines.push(`  ${g.id}`);
        }
        if (groups.length > 50) lines.push(`\n… +${groups.length - 50} more`);
        await reply(lines.join('\n'));
        return;
      }

      // ── PATH 3: name search ─────────────────────────────────────
      if (argText) {
        if (typeof sock.groupFetchAllParticipating !== 'function') {
          await reply('❌ groupFetchAllParticipating missing');
          return;
        }
        const r = await withTimeout(sock.groupFetchAllParticipating(), 20000, 'search');
        if (r.timeout) { await reply('⏱️ Timeout'); return; }
        if (!r.ok) { await reply(`❌ ${r.error?.message}`); return; }

        const groups = Object.values(r.value || {});
        const needle = argText.toLowerCase();
        const matches = groups.filter((g) =>
          String(g.subject || '').toLowerCase().includes(needle)
        );

        if (!matches.length) { await reply(`❌ No match for "${argText}"`); return; }

        const lines = [`🔍 *"${argText}"*`, ''];
        for (const g of matches.slice(0, 20)) {
          lines.push(`• *${g.subject || '?'}*`);
          lines.push(`  ${g.id}`);
        }
        await reply(lines.join('\n'));
        return;
      }

      // ── PATH 4: current group ───────────────────────────────────
      if (String(from).endsWith('@g.us')) {
        let subject = 'Unknown';
        try {
          if (typeof sock.groupMetadata === 'function') {
            const r = await withTimeout(sock.groupMetadata(from), 8000, 'meta');
            if (r.ok && r.value) subject = r.value.subject || 'Unknown';
          }
        } catch (_) {}

        await reply(`✅ *Group JID*\n\n📛 ${subject}\n🆔 ${from}`);
        return;
      }

      await reply('❌ Usage:\n.gjid <link>\n.gjid <name>\n.gjid list\n(or run in group)');
    } catch (e) {
      log(`TOP ERROR: ${e.stack || e}`);
      await reply(`❌ ${e.message}`);
    }
  },
};
