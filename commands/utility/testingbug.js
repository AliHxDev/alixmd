'use strict';

module.exports = {
    name: 'testbug',
    aliases: ['tbug', 'fakebug', 'bugtest'],
    category: 'Owner',
    description: 'Safe antibug test payload - never actually crashes',
    usage: '.testbug <target> [keyword|length|unicode|combo]',

    async execute(sock, msg, args, ctx) {
        args = args || [];

        async function safeReact(e) {
            try { if (ctx && typeof ctx.react === 'function') await ctx.react(e); } catch (x) {}
        }
        async function safeReply(t) {
            try { if (ctx && typeof ctx.reply === 'function') return await ctx.reply(t); } catch (x) {}
        }

        // ── Owner check (DM safe) ──
        var sender = '';
        if (msg && msg.senderJid) sender = msg.senderJid;
        else if (msg && msg.key && msg.key.participant) sender = msg.key.participant;
        else if (msg && msg.key && msg.key.remoteJid && !String(msg.key.remoteJid).endsWith('@g.us')) {
            sender = msg.key.remoteJid;
        } else if (ctx && ctx.senderJid) sender = ctx.senderJid;

        sender = String(sender).split('@')[0].split(':')[0].replace(/[^0-9]/g, '');

        if (sender !== '923402748529' && sender !== '03402748529') {
            await safeReact('\u274C');
            await safeReply('[ERROR] Owner only command.');
            return;
        }

        var target = args[0];
        var mode = (args[1] || 'combo').toLowerCase();

        if (!target) {
            await safeReact('\u274C');
            await safeReply(
                '[ERROR] Usage: .testbug <target> [mode]\n\n' +
                'Modes:\n' +
                '  keyword  - Bug keywords (~7KB)\n' +
                '  length   - Long text (~20KB)\n' +
                '  unicode  - Special chars (~4KB)\n' +
                '  combo    - All combined (DEFAULT)\n\n' +
                'Example: .testbug 923001234567 combo'
            );
            return;
        }

        target = target.replace(/[^0-9]/g, '');
        if (target.startsWith('0')) target = '92' + target.slice(1);
        var targetJid = target + '@s.whatsapp.net';

        // ── SAFE Payload Builder ──
        // Har payload safe hai - agar antibug miss kare to bhi crash nahi hoga
        var payload = '';
        switch (mode) {
            case 'keyword':
                // ~7KB of bug keywords
                payload = 'BUG_CRASH_EXPLOIT_NULL_REPORT_SPAM '.repeat(200);
                break;

            case 'length':
                // 20KB (WhatsApp limit se ~3x chhota, safe)
                payload = 'A'.repeat(20000);
                break;

            case 'unicode':
                // RTL + Zero-width + ZWJ chars, moderate size
                payload = '\u202E\u200B\u200C\u200D\u202C testbug payload '.repeat(200);
                break;

            case 'combo':
            default:
                // All together: unicode + keywords + length
                payload = '\u202E\u200B' +
                          'BUG_CRASH_EXPLOIT_NULL_REPORT_SPAM '.repeat(50) +
                          'X'.repeat(5000) +
                          '\u202C';
                break;
        }

        try {
            await sock.sendMessage(targetJid, { text: payload });
            await safeReact('\u2705');
            await safeReply(
                '[ TESTBUG SENT ]\n' +
                '----------------------------------\n' +
                'Target:     ' + target + '\n' +
                'Mode:       ' + mode + '\n' +
                'Size:       ' + payload.length + ' chars\n' +
                '----------------------------------\n' +
                'Ab target bot ke antibug ko check karo.\n' +
                'Agar kaam kar raha hai to yeh number block ho jana chahiye.\n' +
                'Verify: target se message bhej ke dekho - "Message not delivered" aana chahiye.'
            );
        } catch (err) {
            await safeReact('\u274C');
            await safeReply('[ERROR] Send failed: ' + (err && err.message));
        }
    }
};
