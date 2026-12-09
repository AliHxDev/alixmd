/**
 * .wachannel command — Fetch WhatsApp Channel info & Newsletter JID via binary-safe channelTools
 */
const channelTools = require('../../utils/channelTools');

async function wachannelCommand(sock, from, msg, args) {
    const input = (Array.isArray(args) ? args.join(' ') : String(args || '')).trim();
    const target = channelTools.extractChannelTarget(msg, input);

    if (!target && !input) {
        return await sock.sendMessage(from, {
            text:
                `╭───〔 📢 *WHATSAPP CHANNEL INFO* 〕\n` +
                `│ ❌ *Usage:* .wachannel <channel link>\n` +
                `│ 💡 *Example:* .wachannel https://whatsapp.com/channel/0029Vb78kB48kyyJDcRGII1m\n` +
                `╰────────────────────────`
        }, { quoted: msg });
    }

    try {
        const lookupInput = target?.inviteCode || target?.jid || input;
        const { jid, serverId, meta } = await channelTools.resolve(sock, lookupInput, { needMeta: true });
        if (!jid) throw new Error('Channel not found.');

        const caption = channelTools.formatChannelInfoCard(meta, {
            jid,
            inviteCode: target?.inviteCode || meta?.invite || '',
            serverId: target?.serverId || serverId || null,
            fallbackName: target?.forwardedName || 'WhatsApp Channel',
        });

        if (meta?.pictureUrl) {
            try {
                await sock.sendMessage(from, { image: { url: meta.pictureUrl }, caption }, { quoted: msg });
                return;
            } catch {}
        }
        await sock.sendMessage(from, { text: caption }, { quoted: msg });
    } catch (err) {
        await sock.sendMessage(from, {
            text: `❌ Error: ${err.message || 'Could not fetch channel info.'}`
        }, { quoted: msg }).catch(() => {});
    }
}

module.exports = require('../../utils/adapter').legacy(wachannelCommand, {
    name: 'wachannel',
    aliases: [],
    category: 'utility',
    access: 'public',
    sig: 'args'
});
