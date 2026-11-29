const { define: cmd } = require('../../utils/adapter');

const config = require('../../utils/adapterSettings');

const crypto = require('crypto');

const axios = require('axios');

cmd({
    pattern: 'uppercase',
    alias: ['upper'],
    desc: 'Text uppercase',
    category: 'utility',
    react: '🔠',
    filename: __filename
}, async (conn, mek, m, ctx) => {
    if (!ctx.q) return ctx.reply('Use: *.uppercase hello*');
    return ctx.reply(`🔠 ${ctx.q.toUpperCase()}`);
});

cmd({
    pattern: 'lowercase',
    alias: ['lower'],
    desc: 'Text lowercase',
    category: 'utility',
    react: '🔡',
    filename: __filename
}, async (conn, mek, m, ctx) => {
    if (!ctx.q) return ctx.reply('Use: *.lowercase HELLO*');
    return ctx.reply(`🔡 ${ctx.q.toLowerCase()}`);
});

cmd({
    pattern: 'length',
    alias: ['count'],
    desc: 'Text ki length',
    category: 'utility',
    react: '📏',
    filename: __filename
}, async (conn, mek, m, ctx) => {
    if (!ctx.q) return ctx.reply('Use: *.length hello*');
    return ctx.reply([
        `📏 *TEXT STATS*`,
        '',
        `📝 Text: ${ctx.q}`,
        `🔢 Characters: *${ctx.q.length}*`,
        `📄 Words: *${ctx.q.split(/\s+/).length}*`,
        `📃 Lines: *${ctx.q.split('\n').length}*`
    ].join('\n'));
});

cmd({
    pattern: 'tobin',
    alias: ['text2bin'],
    desc: 'Text to binary',
    category: 'utility',
    react: '💻',
    use: '.tobin hi',
    filename: __filename
}, async (conn, mek, m, ctx) => {
    if (!ctx.q) return ctx.reply('Use: *.tobin hello*');
    const binary = ctx.q.split('').map(c => c.charCodeAt(0).toString(2).padStart(8, '0')).join(' ');
    return ctx.reply(`💻 ${binary}`);
});

cmd({
    pattern: 'frombin',
    alias: ['bin2text'],
    desc: 'Binary to text',
    category: 'utility',
    react: '💬',
    use: '.frombin 01001000 01101001',
    filename: __filename
}, async (conn, mek, m, ctx) => {
    if (!ctx.q) return ctx.reply('Use: *.frombin 01001000 01101001*');
    try {
        const text = ctx.q.split(/\s+/).map(b => String.fromCharCode(parseInt(b, 2))).join('');
        return ctx.reply(`💬 ${text}`);
    } catch (e) { return ctx.reply('❌ Invalid binary.'); }
});
module.exports = require('../../utils/adapter').flush();
