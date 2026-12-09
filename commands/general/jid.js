/**
 * .jid / .getjid command – Get WhatsApp JID + full Channel Info & Newsletter JID
 *
 * Supports:
 * - WhatsApp Channel links: `.getjid https://whatsapp.com/channel/0029...` (and post links)
 * - Direct Newsletter JIDs: `.getjid 120363...@newsletter`
 * - Bare channel invite codes: `.getjid 0029...`
 * - Reply to a forwarded WhatsApp Channel post (extracts Newsletter JID + Channel Info!)
 * - Reply to a message containing a channel link
 * - Reply / @mention / current group or private chat JID lookup
 */
const channelTools = require('../../utils/channelTools');

module.exports = {
    name: 'jid',
    aliases: ['getjid', 'jidinfo', 'getnewsletter', 'newsletterjid'],
    category: 'general',
    description: 'Get WhatsApp JID of any user, group, or Channel Info + Newsletter JID from a channel link or forwarded post',
    usage: '.getjid [channel link | @newsletter | reply to forwarded channel post / user / @mention]',

    async execute(sock, msg, args, extra) {
        try {
            const argsText = Array.isArray(args) ? args.join(' ').trim() : String(args || '').trim();

            // ── 1. WhatsApp Channel / Newsletter detection (link, JID, invite code, forwarded post, or channel chat) ──
            const channelTarget = channelTools.extractChannelTarget(msg, argsText);
            if (channelTarget) {
                await extra.react('🔍').catch(() => {});

                let resolvedJid = channelTarget.jid || null;
                let serverId = channelTarget.serverId || null;
                let meta = null;

                if (channelTarget.inviteCode) {
                    const resolved = await channelTools.resolve(sock, channelTarget.inviteCode, { needMeta: true });
                    resolvedJid = resolved.jid;
                    meta = resolved.meta;
                } else if (resolvedJid) {
                    meta = await channelTools.metaByJid(sock, resolvedJid).catch(() => null);
                    if (!meta) {
                        meta = {
                            id: resolvedJid,
                            jid: resolvedJid,
                            name: channelTarget.forwardedName || 'WhatsApp Channel',
                            description: '',
                            subscribers: 0,
                            invite: '',
                            verified: false,
                            created: 0,
                            role: '',
                            pictureUrl: '',
                            state: 'ACTIVE',
                        };
                    } else if (!meta.name && channelTarget.forwardedName) {
                        meta.name = channelTarget.forwardedName;
                    }
                }

                if (!resolvedJid) {
                    await extra.react('❌').catch(() => {});
                    return await extra.reply(
                        '❌ Could not resolve that WhatsApp Channel link.\nPlease check the link and try again.\n\nExample:\n*.getjid https://whatsapp.com/channel/0029Vb78kB48kyyJDcRGII1m*'
                    );
                }

                const card = channelTools.formatChannelInfoCard(meta, {
                    jid: resolvedJid,
                    inviteCode: channelTarget.inviteCode || meta?.invite || '',
                    serverId,
                    fallbackName: channelTarget.forwardedName || 'WhatsApp Channel',
                });

                // Send with channel profile image when available, with automatic text fallback
                if (meta?.pictureUrl && typeof sock?.sendMessage === 'function') {
                    try {
                        await sock.sendMessage(
                            extra.from || msg.key.remoteJid,
                            {
                                image: { url: meta.pictureUrl },
                                caption: card,
                            },
                            { quoted: msg }
                        );
                        await extra.react('✅').catch(() => {});
                        return;
                    } catch {
                        // Fall through to clean text reply
                    }
                }

                await extra.reply(card);
                await extra.react('✅').catch(() => {});
                return;
            }

            // ── 2. Standard User / Group / Mention / Reply JID lookup ──
            let targetJid = null;
            let sourceType = '';

            const ctx = msg.message?.extendedTextMessage?.contextInfo;
            if (ctx?.quotedMessage) {
                if (ctx.participant) {
                    targetJid = ctx.participant;
                    sourceType = 'Reply (Sender)';
                } else if (ctx.remoteJid) {
                    targetJid = ctx.remoteJid;
                    sourceType = targetJid.endsWith('@g.us') ? 'Reply (Group)' : 'Reply (User)';
                }
            }

            if (!targetJid) {
                const mentions = ctx?.mentionedJid || [];
                if (mentions.length > 0) {
                    targetJid = mentions[0];
                    sourceType = 'Mention';
                }
            }

            if (!targetJid) {
                targetJid = msg.key.remoteJid;
                sourceType = targetJid.endsWith('@g.us') ? 'Current Group' : 'Private Chat';
            }

            await extra.reply(`${targetJid}`);
            await extra.react('✅').catch(() => {});
        } catch (error) {
            console.error('jid command error:', error);
            await extra.reply(`❌ Error: ${error.message || 'Could not fetch JID / channel info.'}`);
            await extra.react('❌').catch(() => {});
        }
    }
};
