// commands/report.js
const settings = require('../../utils/adapterSettings');

function toSmallCaps(text) {
    const map = {
        'a':'ᴀ','b':'ʙ','c':'ᴄ','d':'ᴅ','e':'ᴇ','f':'ғ','g':'ɢ','h':'ʜ','i':'ɪ',
        'j':'ᴊ','k':'ᴋ','l':'ʟ','m':'ᴍ','n':'ɴ','o':'ᴏ','p':'ᴘ','q':'ǫ','r':'ʀ',
        's':'s','t':'ᴛ','u':'ᴜ','v':'ᴠ','w':'ᴡ','x':'x','y':'ʏ','z':'ᴢ',
        'A':'ᴀ','B':'ʙ','C':'ᴄ','D':'ᴅ','E':'ᴇ','F':'ғ','G':'ɢ','H':'ʜ','I':'ɪ',
        'J':'ᴊ','K':'ᴋ','L':'ʟ','M':'ᴍ','N':'ɴ','O':'ᴏ','P':'ᴘ','Q':'ǫ','R':'ʀ',
        'S':'s','T':'ᴛ','U':'ᴜ','V':'ᴠ','W':'ᴡ','X':'x','Y':'ʏ','Z':'ᴢ',
        '0':'𝟬','1':'𝟭','2':'𝟮','3':'𝟯','4':'𝟰','5':'𝟱','6':'𝟲','7':'𝟳','8':'𝟴','9':'𝟵'
    };
    return String(text).split('').map(ch => map[ch] || ch).join('');
}

function styleBox(lines) {
    const top = `*╭┉┉┉┉┈┈┈┈┈┈┈┈┈┉┉┉┉᛫᛭*`;
    const bottom = `*╰┉┉┉┉┈┈┈┈┈┈┈┈┈┉┉┉┉᛫᛭*`;
    const body = lines.map(l => `*┇•* ${l}`).join('\n');
    return [top, body, bottom].join('\n');
}

// ── In-memory store for reported message IDs (prevents double-submitting
//    the exact same message if a command somehow gets processed twice) ──
const reportedMessages = new Set();

// ── Per-user cooldown so this being open to everyone can't be used to
//    flood the owner's DMs. ──
const reportCooldowns = new Map();
const COOLDOWN_MS = 60 * 1000;

async function reportCommand(sock, from, msg, args, prefix) {
    try {
        const sender = msg.key.participant || msg.key.remoteJid || from;
        const pushName = msg.pushName || 'User';
        const ownerNumber = settings.ownerNumber || '';

        // ── Check if args provided ──
        if (!args || args.length === 0) {
            return await sock.sendMessage(from, {
                text: styleBox([
                    `❌ ${toSmallCaps('Please provide a bug report or feature request.')}`,
                    ``,
                    `💡 ${toSmallCaps('Usage')}: .ʀᴇᴘᴏʀᴛ <ʏᴏᴜʀ ᴍᴇssᴀɢᴇ>`,
                    `💡 ${toSmallCaps('Aliases')}: .ᴀsᴋ, .ʙᴜɢ, .ʀᴇǫᴜᴇsᴛ`,
                    `💡 ${toSmallCaps('Example')}: .ʀᴇᴘᴏʀᴛ Video command is not working`
                ])
            }, { quoted: msg });
        }

        // ── Per-user cooldown ──
        const now = Date.now();
        const lastReport = reportCooldowns.get(sender);
        if (lastReport && (now - lastReport) < COOLDOWN_MS) {
            const waitSec = Math.ceil((COOLDOWN_MS - (now - lastReport)) / 1000);
            return await sock.sendMessage(from, {
                text: styleBox([
                    `⏳ ${toSmallCaps('Please wait')} ${waitSec}s ${toSmallCaps('before sending another report.')}`
                ])
            }, { quoted: msg });
        }

        const messageId = msg.key.id;
        const reportText = args.join(' ').trim();

        // ── Check if already reported ──
        if (reportedMessages.has(messageId)) {
            return await sock.sendMessage(from, {
                text: styleBox([
                    `⚠️ ${toSmallCaps('This report has already been forwarded.')}`,
                    `💡 ${toSmallCaps('Please wait for a response.')}`
                ])
            }, { quoted: msg });
        }
        reportedMessages.add(messageId);
        reportCooldowns.set(sender, now);

        setTimeout(() => {
            reportedMessages.delete(messageId);
        }, 5 * 60 * 1000);

        // ── Periodically prune old cooldown entries so the map doesn't
        //    grow forever across many different users. ──
        if (reportCooldowns.size > 500) {
            for (const [key, ts] of reportCooldowns) {
                if (now - ts > COOLDOWN_MS) reportCooldowns.delete(key);
            }
        }

        // ── Build report message for owner ──
        const senderNumber = sender.split('@')[0];
        const reportMsg =
`*╭┉┉┉┉┈┈┈┈┈┈┈┈┈┉┉┉┉᛫᛭*
*┇•* 📢 ${toSmallCaps('' + require('../../config').botName + ' REPORT')}
*┇•* 
*┇•* 👤 ${toSmallCaps('User')}: @${senderNumber}
*┇•* 📝 ${toSmallCaps('Report')}: ${reportText}
*┇•* 🕐 ${toSmallCaps('Time')}: ${new Date().toLocaleString()}
*╰┉┉┉┉┈┈┈┈┈┈┈┈┈┉┉┉┉᛫᛭*`;

        // ── Send report to owner ──
        const ownerJid = ownerNumber.includes('@') ? ownerNumber : `${ownerNumber.replace(/[^0-9]/g, '')}@s.whatsapp.net`;
        await sock.sendMessage(ownerJid, {
            text: reportMsg,
            mentions: [sender]
        });

        // ── Send confirmation to user ──
        const confirmMsg = styleBox([
            `✅ ${toSmallCaps('Your report has been forwarded to the owner.')}`,
            `💡 ${toSmallCaps('Please wait for a response.')}`,
            ``,
            `📝 ${toSmallCaps('Report')}: ${reportText.substring(0, 50)}${reportText.length > 50 ? '...' : ''}`
        ]);

        await sock.sendMessage(from, { text: confirmMsg }, { quoted: msg });
        await sock.sendMessage(from, { react: { text: '✅', key: msg.key } }).catch(() => {});

    } catch (err) {
        console.error('[report] Error:', err.message);
        await sock.sendMessage(from, {
            text: styleBox([
                `❌ ${toSmallCaps('Error')}: ${err.message}`,
                `💡 ${toSmallCaps('Please try again later.')}`
            ])
        }, { quoted: msg }).catch(() => {});
    }
}


module.exports = require('../../utils/adapter').legacy(reportCommand, {"name":"report","aliases":[],"category":"utility","access":"public","sig":"argsPrefix"});
