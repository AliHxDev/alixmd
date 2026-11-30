/**
 * Owner Command - Sends bot owner's verified vCard and stylish VIP profile card
 */

const config = require('../../config');

const OFFICIAL_OWNER_NUMBER = '923402748529';
const OFFICIAL_OWNER_DISPLAY = '+92 340 2748529';
const OFFICIAL_GOOGLE_URL = 'https://www.google.com/search?q=Ali+Gillani+Bot';

module.exports = {
    name: 'owner',
    aliases: ['creator', 'dev', 'botowner'],
    category: 'general',
    description: 'Show bot owner contact information',
    usage: '.owner',
    ownerOnly: false,

    async execute(sock, msg, args, extra) {
        try {
            const chatId = extra.from;
            const ownerNames = Array.isArray(config.ownerName) ? config.ownerName : [config.ownerName];
            const rawOwnerName = (ownerNames[0] || config.OWNER_NAME || 'MR ALI MD').trim();
            const displayName =
                !rawOwnerName || rawOwnerName.toLowerCase() === 'ali-md owner'
                    ? 'MR ALI MD'
                    : rawOwnerName;
            const botName = (config.botName || 'MR ALI MD').trim() || 'MR ALI MD';

            const vCards = [
                {
                    vcard: [
                        'BEGIN:VCARD',
                        'VERSION:3.0',
                        `FN:${displayName}`,
                        `ORG:${botName} Official;`,
                        'TITLE:Founder & Lead Developer',
                        `TEL;type=CELL;type=VOICE;waid=${OFFICIAL_OWNER_NUMBER}:${OFFICIAL_OWNER_DISPLAY}`,
                        `URL:${OFFICIAL_GOOGLE_URL}`,
                        'END:VCARD',
                    ].join('\n'),
                },
            ];

            await sock.sendMessage(
                chatId,
                {
                    contacts: {
                        displayName,
                        contacts: vCards,
                    },
                },
                { quoted: msg }
            );

            const vipOwnerCard = [
                '╔══════════════════════╗',
                '   👑 *𝐁𝐎𝐓 𝐎𝐖𝐍𝐄𝐑 — 𝐕𝐈𝐏 𝐈𝐍𝐅𝐎* 👑',
                '╚══════════════════════╝',
                '',
                `✨ *𝐍𝐚𝐦𝐞:* *${displayName}*`,
                `🤖 *𝐁𝐨𝐭:* *${botName}*`,
                '🛡️ *𝐑𝐨𝐥𝐞:* *Founder & Lead Developer*',
                `📱 *𝐍𝐮𝐦𝐛𝐞𝐫:* *+${OFFICIAL_OWNER_NUMBER}*`,
                `💬 *𝐖𝐡𝐚𝐭𝐬𝐀𝐩𝐩:* https://wa.me/${OFFICIAL_OWNER_NUMBER}`,
                `🔍 *𝐆𝐨𝐨𝐠𝐥𝐞:* ${OFFICIAL_GOOGLE_URL}`,
                '',
                '━━━━━━━━━━━━━━━━━━━━━━',
                '⚡ *𝐎𝐟𝐟𝐢𝐜𝐢𝐚𝐥 𝐒𝐮𝐩𝐩𝐨𝐫𝐭 & 𝐕𝐈𝐏 𝐈𝐧𝐪𝐮𝐢𝐫𝐢𝐞𝐬*',
                '_Save the contact card above or tap the link to reach out directly._',
            ].join('\n');

            await extra.reply(vipOwnerCard);
        } catch (error) {
            console.error('Owner command error:', error);
            await extra.reply(`❌ Error: ${error.message}`);
        }
    },
};
