// commands/gctime.js
// .gctime  -  shows when this group was created and how old it is.
const { sc, box } = require('../../utils/textStyle');

async function gctimeCommand(sock, from, msg) {
    if (!from.endsWith('@g.us')) {
        return sock.sendMessage(from, { text: box(sc('group age'), ['❌ ' + sc('group only command.')]) }, { quoted: msg });
    }

    try {
        const meta = await sock.groupMetadata(from);
        const createdAt = meta.creation ? new Date(meta.creation * 1000) : null;

        if (!createdAt) {
            return sock.sendMessage(from, {
                text: box(sc('group age'), ['❌ ' + sc('could not retrieve group creation date.')])
            }, { quoted: msg });
        }

        const days = Math.floor((new Date() - createdAt) / (1000 * 60 * 60 * 24));
        const years = Math.floor(days / 365);
        const months = Math.floor((days % 365) / 30);
        const remDays = days % 30;

        const ageParts = [];
        if (years) ageParts.push(`${years} year${years > 1 ? 's' : ''}`);
        if (months) ageParts.push(`${months} month${months > 1 ? 's' : ''}`);
        if (remDays) ageParts.push(`${remDays} day${remDays > 1 ? 's' : ''}`);
        const age = ageParts.join(', ') || 'Today';

        const dateStr = createdAt.toLocaleDateString('en-GB', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' });
        const timeStr = createdAt.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' });

        await sock.sendMessage(from, {
            text: box(sc('group age'), [
                `👥 ${meta.subject}`,
                `📅 ${sc('created:')} ${dateStr}`,
                `🕐 ${sc('time:')} ${timeStr} UTC`,
                `🗓️ ${sc('age:')} ${age}`,
                `📊 ${sc('members:')} ${meta.participants.length}`
            ])
        }, { quoted: msg });
    } catch (err) {
        console.error('[gctime]', err.message);
        await sock.sendMessage(from, {
            text: box(sc('group age'), ['❌ ' + sc('could not fetch group info.')])
        }, { quoted: msg });
    }
}


module.exports = require('../../utils/adapter').legacy(gctimeCommand, {"name":"gctime","aliases":[],"category":"group","access":"public","sig":"auto"});
