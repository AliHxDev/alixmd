/**
 * .idch command — Get WhatsApp Channel Info & Newsletter JID safely via multi-strategy resolver
 */
const channelTools = require('../../utils/channelTools');

async function idchCommand(sock, from, msg, args) {
    try {
        const argsText = Array.isArray(args) ? args.join(' ').trim() : String(args || '').trim();
        const target = channelTools.extractChannelTarget(msg, argsText);

        if (!target && !argsText) {
            return await sock.sendMessage(from, {
                text:
`╭───〔 📢 *CHANNEL INFO* 〕
│ ❌ *Usage:* .idch <channel link>
│ 💡 *Example:* .idch https://whatsapp.com/channel/0029Vb78kB48kyyJDcRGII1m
│ 💡 Or reply to a forwarded channel post with *.idch*
╰────────────────────────`
            }, { quoted: msg });
        }

        await sock.sendMessage(from, { react: { text: '🔍', key: msg.key } }).catch(() => {});

        const lookupInput = target?.inviteCode || target?.jid || argsText;
        const { jid, serverId, meta } = await channelTools.resolve(sock, lookupInput, { needMeta: true });

        const infoText = channelTools.formatChannelInfoCard(meta, {
            jid,
            inviteCode: target?.inviteCode || meta?.invite || '',
            serverId: target?.serverId || serverId || null,
            fallbackName: target?.forwardedName || 'WhatsApp Channel',
        });

        if (meta?.pictureUrl) {
            try {
                await sock.sendMessage(from, {
                    image: { url: meta.pictureUrl },
                    caption: infoText
                }, { quoted: msg });
            } catch {
                await sock.sendMessage(from, { text: infoText }, { quoted: msg });
            }
        } else {
            await sock.sendMessage(from, { text: infoText }, { quoted: msg });
        }

        await sock.sendMessage(from, { react: { text: '✅', key: msg.key } }).catch(() => {});
    } catch (err) {
        console.error('[idch] Error:', err);
        await sock.sendMessage(from, {
            text: `❌ Failed to fetch channel info: ${err.message || 'Please check the link and try again.'}`
        }, { quoted: msg }).catch(() => {});
        await sock.sendMessage(from, { react: { text: '❌', key: msg.key } }).catch(() => {});
    }
}

module.exports = require('../../utils/adapter').legacy(idchCommand, {
    name: 'idch',
    aliases: [],
    category: 'utility',
    access: 'public',
    sig: 'args'
});
