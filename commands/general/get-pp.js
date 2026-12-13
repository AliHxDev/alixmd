const { define } = require('../../utils/adapter');

const { fakevCard } = require('../../utils/fakeCard');

define({
    pattern: "getpp",
    alias: ["dlpp", "profilepic", "getdp", "pp", "profile"],
    desc: "🌸 Get user profile picture",
    category: "general",
    react: "🌸",
    filename: __filename
},
async (sock, mek, m, { from, reply, text, isGroup, sender, args, pushname, isReply, quoted, repliedType }) => {
    try {
        let target = null;
        let displayName = 'Unknown';
        let displayNumber = '';

        // ============================================
        // 🔥 FIXED: REPLY DETECTION
        // ============================================

        // ── Method 1: Check if reply to a message ──
        if (isReply && quoted) {
            const quotedMsg = quoted.msg || quoted;
            // Get sender from quoted message
            if (quotedMsg?.participant) {
                target = quotedMsg.participant;
            } else if (quotedMsg?.key?.participant) {
                target = quotedMsg.key.participant;
            } else if (quotedMsg?.sender) {
                target = quotedMsg.sender;
            }
            
            // Get name from quoted message
            if (quotedMsg?.pushName) {
                displayName = quotedMsg.pushName;
            } else if (quotedMsg?.notify) {
                displayName = quotedMsg.notify;
            }
        }

        // ── Method 2: Check if mentioned someone ──
        if (!target) {
            const mentionedJid = mek.message?.extendedTextMessage?.contextInfo?.mentionedJid;
            if (mentionedJid && mentionedJid.length > 0) {
                target = mentionedJid[0];
            }
        }

        // ── Method 3: Check if number provided in args ──
        if (!target && text) {
            const cleanText = text.trim().toLowerCase();
            
            if (cleanText === 'me') {
                target = sender;
            } else {
                const input = text.replace(/[^0-9]/g, '');
                if (input.length >= 10) {
                    target = `${input}@s.whatsapp.net`;
                    displayNumber = `+${input}`;
                } else {
                    return reply(`🌸 Invalid number. Use format: 923051234567 or +923051234567 💕`);
                }
            }
        }

        // ── Method 4: If no target, use sender ──
        if (!target) {
            target = sender;
        }

        // ── Get name ──
        try {
            const name = await sock.getName(target);
            if (name && !name.startsWith('+') && name !== 'Unknown') {
                displayName = name;
            }
        } catch (e) {
            // Use fallback name
        }

        // ── Get number for display ──
        if (!displayNumber && target) {
            const num = target.split('@')[0];
            if (num && num.length >= 10) {
                displayNumber = `+${num}`;
            }
        }

        // ============================================
        // 🔥 GET PROFILE PICTURE
        // ============================================

        let ppUrl = null;
        const isRateLimitErr = (err) =>
            err?.output?.statusCode === 429 ||
            err?.data === 429 ||
            /rate[-_\s]?overlimit|rate[-_\s]?limit|too many requests|\b429\b/i.test(String(err?.message || ''));
        try {
            ppUrl = await sock.profilePictureUrl(target, 'image');
        } catch (e) {
            if (isRateLimitErr(e)) {
                return reply(`⏳ WhatsApp temporarily rate-limited profile picture lookup. Please wait a few seconds and try again.`);
            }
            const participantJid = target.includes('@') ? target : `${target}@s.whatsapp.net`;
            try {
                if (participantJid !== target) {
                    ppUrl = await sock.profilePictureUrl(participantJid, 'image');
                } else {
                    ppUrl = await sock.profilePictureUrl(target, 'preview');
                }
            } catch (e2) {
                if (isRateLimitErr(e2)) {
                    return reply(`⏳ WhatsApp temporarily rate-limited profile picture lookup. Please wait a few seconds and try again.`);
                }
                return reply(`🌸 No profile picture found for *${displayName}* ${displayNumber ? `(${displayNumber})` : ''} 💕`);
            }
        }

        // ============================================
        // 🔥 SEND PROFILE PICTURE
        // ============================================

        const caption = `
╭═══✿══════════════╗
│  ✿ 𝗣𝗥𝗢𝗙𝗜𝗟𝗘 𝗣𝗜𝗖𝗧𝗨𝗥𝗘 ✿
│  ✿━━━━━━━━━━━━━━━✿
${displayName && displayName !== 'Unknown' ? `│  ✿ 👤 *Name:* ${displayName}` : ''}
${displayNumber ? `│  ✿ 📱 *Number:* ${displayNumber}` : ''}
│  ✿ 👑 Saved by ALI-MD
╰═══✿══════════════╝

⚡ Powered by ALI-MD`;

        // ── Send PP ──
        await sock.sendMessage(from, {
            image: { url: ppUrl },
            caption: caption,
            contextInfo: {
                mentionedJid: [target],
                forwardingScore: 999,
                isForwarded: true,
                forwardedNewsletterMessageInfo: {
                    newsletterJid: require('../../config').newsletterJid,
                    newsletterName: 'ALI-MD Official',
                    serverMessageId: 143
                }
            }
        }, { quoted: fakevCard });

        // ── Reaction ──
        await sock.sendMessage(from, {
            react: { text: '💖', key: mek.key }
        }).catch(() => {});

    } catch (err) {
        console.error('🌸 GetPP Error:', err);
        if (err?.output?.statusCode === 429 || err?.data === 429 || /rate[-_\s]?overlimit|rate[-_\s]?limit|\b429\b/i.test(String(err?.message || ''))) {
            return reply(`⏳ WhatsApp temporarily rate-limited this request. Please wait a few seconds and try again.`);
        }
        reply(`🌸 Failed to fetch profile picture.\nError: ${err.message || 'Unknown error'} 💕`);
    }
});

define({
    pattern: "allpp",
    alias: ["grouppp", "gpp", "allpic"],
    desc: "🌸 Get all group members profile pictures",
    category: "general",
    react: "👑",
    filename: __filename
},
async (sock, mek, m, { from, reply, isGroup, groupName, participants, isOwner }) => {
    try {
        if (!isGroup) {
            return reply(`🌸 This command only works in groups! 💕`);
        }

        // ── Only owner can use ──
        if (!isOwner) {
            return reply(`🌸 Only owner can use this command! 👑`);
        }

        await sock.sendMessage(from, {
            react: { text: "🌸", key: mek.key }
        });

        let ppList = '';
        let count = 0;
        const total = participants.length;

        for (const participant of participants) {
            const pJid = typeof participant === 'string' ? participant : (participant?.id || participant?.jid || '');
            if (!pJid) continue;
            try {
                const pp = await sock.profilePictureUrl(pJid, 'image');
                if (pp) {
                    const name = await sock.getName(pJid);
                    ppList += `👤 ${name || pJid.split('@')[0]}\n📸 ${pp}\n\n`;
                    count++;
                }
                await new Promise((r) => setTimeout(r, 250));
            } catch (e) {
                if (e?.output?.statusCode === 429 || e?.data === 429 || /rate[-_\s]?overlimit/i.test(String(e?.message || ''))) {
                    break;
                }
            }
        }

        if (count === 0) {
            return reply(`🌸 No profile pictures found in this group! 💕`);
        }

        const caption = `
╭═══✿══════════════╗
│  ✿ 𝗚𝗥𝗢𝗨𝗣 𝗣𝗥𝗢𝗙𝗜𝗟𝗘𝗦 ✿
│  ✿━━━━━━━━━━━━━━━✿
│  ✿ 👥 ${groupName || 'Group'}
│  ✿ 📸 ${count}/${total} members
│  ✿ 👑 Saved by ALI-MD
╰═══✿══════════════╝

⚡ Powered by ALI-MD`;

        const ppText = `🌸 GROUP PPs - ${groupName || 'Group'}\n\n${ppList}`;
        
        await sock.sendMessage(from, {
            document: Buffer.from(ppText, 'utf-8'),
            mimetype: 'text/plain',
            fileName: `Group_PPs_${Date.now()}.txt`,
            caption: caption
        }, { quoted: fakevCard });

        await sock.sendMessage(from, {
            react: { text: "💖", key: mek.key }
        });

    } catch (err) {
        console.error('🌸 AllPP Error:', err);
        reply(`🌸 Error: ${err.message} 💕`);
    }
});

define({
    pattern: "savepp",
    alias: ["savedp", "downloadpp"],
    desc: "🌸 Save profile picture to gallery",
    category: "general",
    react: "💕",
    filename: __filename
},
async (sock, mek, m, { from, reply, text, sender, isOwner, isCreator, isReply, quoted }) => {
    try {
        if (!isOwner && !isCreator) {
            return reply(`⛔ Only Owner can use this!`);
        }

        let target = sender;
        let displayName = 'Your';

        // ── Check if replying to someone ──
        if (isReply && quoted) {
            const quotedMsg = quoted.msg || quoted;
            if (quotedMsg?.participant) {
                target = quotedMsg.participant;
            } else if (quotedMsg?.key?.participant) {
                target = quotedMsg.key.participant;
            }
            
            if (quotedMsg?.pushName) {
                displayName = quotedMsg.pushName;
            } else if (quotedMsg?.notify) {
                displayName = quotedMsg.notify;
            }
        }

        // ── Get PP ──
        let ppUrl;
        try {
            ppUrl = await sock.profilePictureUrl(target, 'image');
        } catch (e) {
            if (e?.output?.statusCode === 429 || e?.data === 429 || /rate[-_\s]?overlimit|rate[-_\s]?limit|\b429\b/i.test(String(e?.message || ''))) {
                return reply(`⏳ WhatsApp temporarily rate-limited profile picture lookup. Please wait a few seconds and try again.`);
            }
            return reply(`🌸 No profile picture found! 💕`);
        }

        const caption = `
╭═══✿══════════════╗
│  ✿ 𝗣𝗥𝗢𝗙𝗜𝗟𝗘 𝗦𝗔𝗩𝗘𝗗 ✿
│  ✿━━━━━━━━━━━━━━━✿
│  ✿ 💾 Saved to gallery
│  ✿ 👤 ${displayName}
│  ✿ 👑 By Bot
╰═══✿══════════════╝

⚡ Powered by ALI-MD`;

        await sock.sendMessage(from, {
            image: { url: ppUrl },
            caption: caption
        }, { quoted: fakevCard });

        await sock.sendMessage(from, {
            react: { text: "💖", key: mek.key }
        }).catch(() => {});

    } catch (err) {
        console.error('🌸 SavePP Error:', err);
        if (err?.output?.statusCode === 429 || err?.data === 429 || /rate[-_\s]?overlimit|rate[-_\s]?limit|\b429\b/i.test(String(err?.message || ''))) {
            return reply(`⏳ WhatsApp temporarily rate-limited this request. Please wait a few seconds and try again.`);
        }
        reply(`🌸 Error: ${err.message} 💕`);
    }
});

module.exports = require('../../utils/adapter').flush();
