const { define: cmd } = require('../../utils/adapter');
const config = require('../../utils/adapterSettings');
const crypto = require('crypto');
const axios = require('axios');

// ===========================================================
// 👥 GROUP COMMANDS (1-15)
// ===========================================================

// 1. GROUPSTATS — Group ki detailed stats


// 2. TOPACTIVE — Top active members (approx)
cmd({
    pattern: 'topactive',
    alias: [],
    desc: 'Top active members (approx)',
    category: 'fun',
    react: '🏆',
    filename: __filename
}, async (conn, mek, m, ctx) => {
    if (!ctx.isGroup) return ctx.reply('❌ Group only.');
    try {
        const meta = await conn.groupMetadata(ctx.from);
        // Random pick for demo — real data ke liye database chahiye
        const members = [...meta.participants].sort(() => 0.5 - Math.random()).slice(0, 5);
        const lines = members.map((p, i) => {
            const medal = ['🥇', '🥈', '🥉', '4️⃣', '5️⃣'][i];
            return `${medal} @${p.id.split('@')[0]}`;
        });
        return conn.sendMessage(ctx.from, {
            text: `🏆 *TOP ACTIVE MEMBERS*\n\n${lines.join('\n')}\n\n_Approx ranking_`,
            mentions: members.map(p => p.id)
        }, { quoted: mek });
    } catch (e) { return ctx.reply('❌ ' + e.message); }
});

// 3. SILENTTAG — Silent tag (mention without name visible)
cmd({
    pattern: 'silenttag',
    alias: ['sttag'],
    desc: 'Silent tag — sabko tag karo bina naam',
    category: 'fun',
    react: '👻',
    use: '.silenttag <message>',
    filename: __filename
}, async (conn, mek, m, ctx) => {
    if (!ctx.isGroup) return ctx.reply('❌ Group only.');
    const meta = await conn.groupMetadata(ctx.from);
    const jids = meta.participants.map(p => p.id);
    await conn.sendMessage(ctx.from, { text: ctx.q || '👻', mentions: jids }, { quoted: mek });
});

// 4. GROUPNAME — Group ka naam change (admin only)


// 5. GROUPDESC — Group description change


// 6. POLL — Group poll


// 7. WARN — User ko warn
const warns = new Map();


// 8. WARNS — Warnings check
cmd({
    pattern: 'warns',
    alias: ['checkwarn'],
    desc: 'User ke warnings check karo',
    category: 'fun',
    react: '📋',
    filename: __filename
}, async (conn, mek, m, ctx) => {
    const mentioned = mek.message?.extendedTextMessage?.contextInfo?.mentionedJid || [];
    const target = mentioned[0] || ctx.sender;
    const key = `${ctx.from}:${target}`;
    const count = warns.get(key) || 0;
    return ctx.reply(`⚠️ @${target.split('@')[0]} — *${count}/3* warnings`, { mentions: [target] });
});

// 9. RESETWARN — Warnings reset


// 10. ADDMEMBER — Member add karo


// 11. KICKALL — Sab members remove (dangerous!)


// 12. LOCK — Group lock karo


// 13. UNLOCK — Group unlock


// 14. GROUPJOIN — Group invite link


// 15. REVOKE — Invite link revoke
cmd({
    pattern: 'grevoke',
    alias: ['revokeinvite'],
    desc: 'Admin: Invite link revoke',
    category: 'fun',
    react: '🔄',
    filename: __filename
}, async (conn, mek, m, ctx) => {
    if (!ctx.isGroup) return ctx.reply('❌ Group only.');
    if (!ctx.isAdmins && !ctx.isOwner) return ctx.reply('⛔ Admin only.');
    try {
        await conn.groupRevokeInvite(ctx.from);
        return ctx.reply('🔄 Invite link revoke ho gaya.');
    } catch (e) { return ctx.reply('❌ ' + e.message); }
});

// ===========================================================
// 🎮 FUN COMMANDS (16-30)
// ===========================================================

// 16. TRUTH — Truth question


// 17. DARE — Dare challenge


// 18. WOULD YOU — Would you rather
cmd({
    pattern: 'wouldyourather',
    alias: ['wyr'],
    desc: 'Would you rather question',
    category: 'fun',
    react: '🤷',
    filename: __filename
}, async (conn, mek, m, ctx) => {
    const questions = [
        '🤔 *Would you rather:*\n\nA) Har waqt sach bolo\nB) Har waqt jhoot bolo',
        '🤔 *Would you rather:*\n\nA) 1 crore rupay lo\nB) Sab ki respect lo',
        '🤔 *Would you rather:*\n\nA) Hamesha ameer raho\nB) Hamesha khush raho',
        '🤔 *Would you rather:*\n\nA) Mobile na ho\nB) Internet na ho',
        '🤔 *Would you rather:*\n\nA) Purani zindagi wapas\nB) Naya future dekho'
    ];
    return ctx.reply(questions[crypto.randomInt(questions.length)]);
});

// 19. NEVER HAVE — Never have I ever
cmd({
    pattern: 'neverhave',
    alias: ['nhie'],
    desc: 'Never have I ever',
    category: 'fun',
    react: '🙈',
    filename: __filename
}, async (conn, mek, m, ctx) => {
    const statements = [
        'Never have I ever lied to my parents.',
        'Never have I ever broken someone\'s heart.',
        'Never have I ever cheated in an exam.',
        'Never have I ever stalked my ex.',
        'Never have I ever cried watching a movie.',
        'Never have I ever sent a message to wrong person.',
        'Never have I ever pretended to be sick.'
    ];
    return ctx.reply(`🙈 *NEVER HAVE I EVER*\n\n${statements[crypto.randomInt(statements.length)]}`);
});

// 20. SHIP — Ship two users


// 21. GAYMETER — Fun gay meter
cmd({
    pattern: 'gaymeter',
    alias: ['gaytest'],
    desc: 'Fun gay meter',
    category: 'fun',
    react: '🏳️‍🌈',
    filename: __filename
}, async (conn, mek, m, ctx) => {
    const mentioned = mek.message?.extendedTextMessage?.contextInfo?.mentionedJid || [];
    const target = mentioned[0] || ctx.sender;
    const percent = crypto.randomInt(0, 101);
    const bar = '█'.repeat(Math.floor(percent / 10)) + '░'.repeat(10 - Math.floor(percent / 10));

    return conn.sendMessage(ctx.from, {
        text: `🏳️‍🌈 *GAY METER*\n\n@${target.split('@')[0]}\n${bar} *${percent}%*`,
        mentions: [target]
    }, { quoted: mek });
});

// 22. RATE — Rate someone
cmd({
    pattern: 'rate',
    alias: ['rating'],
    desc: 'Kisi ko rate karo',
    category: 'fun',
    react: '⭐',
    filename: __filename
}, async (conn, mek, m, ctx) => {
    const mentioned = mek.message?.extendedTextMessage?.contextInfo?.mentionedJid || [];
    const target = mentioned[0] || ctx.sender;
    const rate = crypto.randomInt(1, 11);
    const stars = '⭐'.repeat(rate) + '☆'.repeat(10 - rate);

    return conn.sendMessage(ctx.from, {
        text: `⭐ *RATING*\n\n@${target.split('@')[0]}\n\n${stars}\n*${rate}/10*`,
        mentions: [target]
    }, { quoted: mek });
});

// 23. HACK — Fake hack prank


// 24. SLAP — Slap someone
cmd({
    pattern: 'slap',
    alias: ['thappar'],
    desc: 'Kisi ko slap karo (fun)',
    category: 'fun',
    react: '👋',
    filename: __filename
}, async (conn, mek, m, ctx) => {
    const mentioned = mek.message?.extendedTextMessage?.contextInfo?.mentionedJid || [];
    const target = mentioned[0] || ctx.sender;

    return conn.sendMessage(ctx.from, {
        text: `👋 @${ctx.senderNumber} ne @${target.split('@')[0]} ko *thappar* maara! 😂`,
        mentions: [ctx.sender, target]
    }, { quoted: mek });
});

// 25. HUG — Hug someone
cmd({
    pattern: 'hug',
    alias: ['galey'],
    desc: 'Kisi ko hug karo',
    category: 'fun',
    react: '🤗',
    filename: __filename
}, async (conn, mek, m, ctx) => {
    const mentioned = mek.message?.extendedTextMessage?.contextInfo?.mentionedJid || [];
    const target = mentioned[0] || ctx.sender;

    return conn.sendMessage(ctx.from, {
        text: `🤗 @${ctx.senderNumber} ne @${target.split('@')[0]} ko *hug* kiya! 💗`,
        mentions: [ctx.sender, target]
    }, { quoted: mek });
});

// 26. KISS — Kiss someone (fun)
cmd({
    pattern: 'kiss',
    alias: ['pappi'],
    desc: 'Kisi ko kiss karo (fun)',
    category: 'fun',
    react: '😘',
    filename: __filename
}, async (conn, mek, m, ctx) => {
    const mentioned = mek.message?.extendedTextMessage?.contextInfo?.mentionedJid || [];
    const target = mentioned[0] || ctx.sender;

    return conn.sendMessage(ctx.from, {
        text: `😘 @${ctx.senderNumber} ne @${target.split('@')[0]} ko *kiss* kiya! 💋`,
        mentions: [ctx.sender, target]
    }, { quoted: mek });
});

// 27. PUNCH — Punch someone
cmd({
    pattern: 'punch',
    alias: ['mukka'],
    desc: 'Kisi ko punch (fun)',
    category: 'fun',
    react: '👊',
    filename: __filename
}, async (conn, mek, m, ctx) => {
    const mentioned = mek.message?.extendedTextMessage?.contextInfo?.mentionedJid || [];
    const target = mentioned[0] || ctx.sender;

    return conn.sendMessage(ctx.from, {
        text: `👊 @${ctx.senderNumber} ne @${target.split('@')[0]} ko *punch* kiya! 💥`,
        mentions: [ctx.sender, target]
    }, { quoted: mek });
});

// 28. KILL — Kill someone (fun)
cmd({
    pattern: 'kill',
    alias: ['maar'],
    desc: 'Kisi ko kill (fun)',
    category: 'fun',
    react: '🔪',
    filename: __filename
}, async (conn, mek, m, ctx) => {
    const mentioned = mek.message?.extendedTextMessage?.contextInfo?.mentionedJid || [];
    const target = mentioned[0] || ctx.sender;

    return conn.sendMessage(ctx.from, {
        text: `🔪 @${ctx.senderNumber} ne @${target.split('@')[0]} ko *kill* kar diya! 💀\n\n_RIP_ 🪦`,
        mentions: [ctx.sender, target]
    }, { quoted: mek });
});

// NOTE: The following command in the supplied ZIP was truncated and has been omitted
// so this plugin can load safely. Restore it from a complete source before re-adding.

module.exports = require('../../utils/adapter').flush();
