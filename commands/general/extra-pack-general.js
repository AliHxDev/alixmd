const { define: cmd } = require('../../utils/adapter');

const config = require('../../utils/adapterSettings');

const crypto = require('crypto');

const axios = require('axios');

cmd({
    pattern: 'ping2',
    alias: ['speedtest2'],
    desc: 'Advanced ping',
    category: 'general',
    react: '📡',
    filename: __filename
}, async (conn, mek, m, ctx) => {
    const t1 = Date.now();
    await ctx.reply('📡 Testing…');
    const t2 = Date.now();
    const sm = require('../../lib/sessionManager');
    const info = require('../../lib/capacity').snapshot(sm.count(), sm.liveSessions().length);
    return ctx.reply([
        '📡 *PING DETAILS*',
        '',
        `⚡ Latency: *${t2 - t1}ms*`,
        `⏱ Uptime: *${Math.floor(info.uptimeSec / 60)}m*`,
        `💾 Bot RAM: *${info.processMB} MB*`,
        `🌐 Node: *${process.version}*`,
        `📱 Devices: *${info.connected}/${info.devices}* connected`,
        `🖥 Platform: *${require('os').platform()}*`
    ].join('\n'));
});

cmd({
    pattern: 'server',
    alias: ['serverinfo'],
    desc: 'Server info',
    category: 'general',
    react: '🖥️',
    filename: __filename
}, async (conn, mek, m, ctx) => {
    const sm = require('../../lib/sessionManager');
    const i = require('../../lib/capacity').snapshot(sm.count(), sm.liveSessions().length);
    const pct = i.ramLimitMB ? Math.min(100, Math.round(i.ramUsedMB / i.ramLimitMB * 100)) : 0;
    const fmtRam = (mb) => mb >= 1024 ? `${(mb / 1024).toFixed(mb % 1024 === 0 ? 0 : 1)} GB (${mb} MB)` : `${mb} MB`;
    const lines = [
        '🖥️ *SERVER INFO*',
        '',
        `📱 Devices: *${i.connected}* connected / *${i.devices}* linked`,
        `💎 Server RAM: *${fmtRam(i.ramLimitMB)}*`,
        ...(i.hostTotalMemMB && i.hostTotalMemMB > i.ramLimitMB + 512 ? [`🖥️ Host RAM: *${fmtRam(i.hostTotalMemMB)}*`] : []),
        `💾 Used RAM: *${i.ramUsedMB} MB* / *${fmtRam(i.ramLimitMB)}* (${pct}%) · free *${fmtRam(i.freeMemMB)}*`,
        `⚙ CPU: *${i.cpuPercent}%* of one core · ${i.cores} core${i.cores === 1 ? '' : 's'}`,
        `💽 Bot data: *${i.dataMB} MB*${i.diskFreeMB === null ? '' : ` · disk free ${i.diskFreeMB} MB`}`,
        `➕ New devices: *${i.canAccept ? 'accepted' : 'server full'}*`,
        `⏱ Uptime: *${Math.floor(i.uptimeSec / 3600)}h ${Math.floor(i.uptimeSec % 3600 / 60)}m*`
    ];
    return ctx.reply(lines.join('\n'));
});

cmd({
    pattern: 'date',
    alias: [],
    desc: 'Current date and time',
    category: 'general',
    react: '📅',
    filename: __filename
}, async (conn, mek, m, ctx) => {
    const moment = require('moment-timezone');
    const time = moment().tz('Asia/Karachi').format('HH:mm:ss');
    const date = moment().tz('Asia/Karachi').format('dddd, MMMM Do YYYY');
    const hijri = moment().tz('Asia/Karachi').format('DD-MM-YYYY');

    return ctx.reply([
        '📅 *DATE & TIME*',
        '',
        `🕐 Time: *${time}*`,
        `📆 Date: *${date}*`,
        `🌙 Timezone: *Asia/Karachi (PKT)*`,
        `📅 Year: *${new Date().getFullYear()}*`
    ].join('\n'));
});
module.exports = require('../../utils/adapter').flush();
