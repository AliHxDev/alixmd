// commands/simdata.js
const axios = require('axios');
const settings = require('../../utils/adapterSettings');

const API_BASE = 'https://ft-simdb.ftshehryar10044.workers.dev/ft/api';

async function simdataCommand(sock, from, msg, args) {
    try {
        // ── Check usage ──
        if (!args || args.length === 0) {
            return await sock.sendMessage(from, {
                text:
`‎*╭ׂ┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣─̇─̣┈᛭*
‎*┊*      *_${require('../../config').botName} sɪᴍ ᴅʙ_*
‎*┊┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣─̇─̣┈᛭*
‎*┊• 📝 ᴜsᴀɢᴇ: .sɪᴍ <ɴᴜᴍʙᴇʀ ᴏʀ ᴄɴɪᴄ>*
‎*┊• *
‎*┊• 📱 ɴᴜᴍʙᴇʀ ᴇxᴀᴍᴘʟᴇs:*
‎*┊• .sɪᴍ 03001234567*
‎*┊• .sɪᴍ 923001234567*
‎*┊• *
‎*┊• 🆔 ᴄɴɪᴄ ᴇxᴀᴍᴘʟᴇs:*
‎*┊• .sɪᴍ 1710183324939*
‎*┊• .sɪᴍ 17101-8332493-9*
‎*╰ׂ┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣─̇─̣┈᛭*`
            }, { quoted: msg });
        }

        // ── Strip everything except digits ──
        let rawDigits = args[0].replace(/[^0-9]/g, '');

        if (!rawDigits || rawDigits.length < 7) {
            return await sock.sendMessage(from, {
                text:
`‎*╭ׂ┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣─̇─̣┈᛭*
‎*┊*      *_${require('../../config').botName} sɪᴍ ᴅʙ_*
‎*┊┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣─̇─̣┈᛭*
‎*┊• ❌ ᴇɴᴛᴇʀ ᴀ ᴠᴀʟɪᴅ ɴᴜᴍʙᴇʀ ᴏʀ ᴄɴɪᴄ*
‎*╰ׂ┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣─̇─̣┈᛭*`
            }, { quoted: msg });
        }

        // ── Detect CNIC (13 digits) vs phone number ──
        const isCnic = rawDigits.length === 13;
        const searchType = isCnic ? 'ᴄɴɪᴄ' : 'ɴᴜᴍʙᴇʀ';

        // ── Normalize: strip +92, 92, or leading 0 ──
        let searchValue = rawDigits;
        if (!isCnic) {
            if (searchValue.startsWith('92') && searchValue.length >= 12) {
                searchValue = searchValue.slice(2);   // 923001234567 → 3001234567
            } else if (searchValue.startsWith('0')) {
                searchValue = searchValue.slice(1);   // 03001234567 → 3001234567
            }
        }

        await sock.sendMessage(from, { react: { text: '🔎', key: msg.key } }).catch(() => {});

        // ── Call FT SIMDB API ──
        const apiUrl = `${API_BASE}?num=${encodeURIComponent(searchValue)}`;
        const { data: body } = await axios.get(apiUrl, { timeout: 30000 });

        if (!body || body.status !== 'success' || !Array.isArray(body.records) || !body.records.length) {
            return await sock.sendMessage(from, {
                text:
`‎*╭ׂ┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣─̇─̣┈᛭*
‎*┊*      *_${require('../../config').botName} sɪᴍ ᴅʙ_*
‎*┊┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣─̇─̣┈᛭*
‎*┊• ❌ ɴᴏ ʀᴇᴄᴏʀᴅs ꜰᴏᴜɴᴅ*
‎*┊• 🔎 sᴇᴀʀᴄʜᴇᴅ: ${rawDigits}*
‎*┊• 🏷️ ᴛʏᴘᴇ: ${searchType}*
‎*╰ׂ┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣─̇─̣┈᛭*`
            }, { quoted: msg });
        }

        const records = body.records;
        const recordsCount = body.count || records.length;

        // ── Build styled result ──
        let resultText =
`‎*╭ׂ┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣─̇─̣┈᛭*
‎*┊* *_${require('../../config').botName} sɪᴍᴅᴀᴛᴀʙᴀsᴇ_*
‎*┊┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣─̇─̣┈᛭*
‎*┊• 🔎 sᴇᴀʀᴄʜᴇᴅ: ${rawDigits}*
‎*┊• 🏷️ ᴛʏᴘᴇ: ${searchType}*
‎*┊• 📊 ʀᴇᴄᴏʀᴅs: ${recordsCount}*
‎*╰ׂ┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣─̇─̣┈᛭*`;

        records.forEach((rec, i) => {
            const cleanAddr = (rec.address || 'N/A').replace(/[\r\n]+/g, ' ').trim();
            resultText +=
`
‎*╭ׂ┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣─̇─̣┈᛭*
‎*┊*      *_ʀᴇᴄᴏʀᴅ ${i + 1}_*
‎*┊┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣─̇─̣┈᛭*
‎*┊• 👤 ɴᴀᴍᴇ: ${rec.name || 'N/A'}*
‎*┊• 📱 ᴍᴏʙɪʟᴇ: ${rec.mobile || 'N/A'}*
‎*┊• 🆔 ᴄɴɪᴄ: ${rec.cnic || 'N/A'}*
‎*┊• 📡 ɴᴇᴛᴡᴏʀᴋ: ${rec.network || 'N/A'}*
‎*┊• 🏠 ᴀᴅᴅʀᴇss: ${cleanAddr}*
‎*╰ׂ┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣─̇─̣┈᛭*`;
        });

        resultText +=
`
‎*╭ׂ┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣─̇─̣┈᛭*
‎*┊• ᴘᴏᴡᴇʀᴇᴅ ʙʏ ${require('../../config').botName}*
‎*╰ׂ┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣─̇─̣┈᛭*`;

        // ── Plain-text copy payload ──
        let copyText = `SIM Database Result\nSearched: ${rawDigits}\nType: ${isCnic ? 'CNIC' : 'Number'}\nRecords: ${recordsCount}\n`;
        records.forEach((rec, i) => {
            const cleanAddr = (rec.address || 'N/A').replace(/[\r\n]+/g, ' ').trim();
            copyText += `\nRecord ${i + 1}\nName: ${rec.name || 'N/A'}\nMobile: ${rec.mobile || 'N/A'}\nCNIC: ${rec.cnic || 'N/A'}\nNetwork: ${rec.network || 'N/A'}\nAddress: ${cleanAddr}\n`;
        });

        // ── Interactive buttons ──
        try {
            const { sendInteractiveMessage } = require('gifted-btns');

            const channelUrl = body.channel || settings.channelLink;

            const interactiveButtons = [
                {
                    name: 'cta_copy',
                    buttonParamsJson: JSON.stringify({
                        display_text: '📋 ᴄᴏᴘʏ ᴅᴀᴛᴀ',
                        id: 'copy_simdata',
                        copy_code: copyText
                    })
                },
                {
                    name: 'cta_url',
                    buttonParamsJson: JSON.stringify({
                        display_text: '📢 ᴊᴏɪɴ ᴄʜᴀɴɴᴇʟ',
                        url: channelUrl
                    })
                },
                {
                    name: 'cta_url',
                    buttonParamsJson: JSON.stringify({
                        display_text: '👨‍💻 ᴅᴇᴠᴇʟᴏᴘᴇʀ',
                        url: `https://wa.me/${settings.ownerNumber}`
                    })
                }
            ];

            await sendInteractiveMessage(sock, from, {
                text: resultText,
                footer: '© ' + require('../../config').botName + '',
                interactiveButtons
            }, { quoted: msg });
        } catch (e) {
            const textWithLink =
                `${resultText}\n‎*📢 ᴄʜᴀɴɴᴇʟ:* ${body.channel || settings.channelLink}` +
                `\n‎*👨‍💻 ᴅᴇᴠᴇʟᴏᴘᴇʀ:* https://wa.me/${settings.ownerNumber}`;
            await sock.sendMessage(from, { text: textWithLink }, { quoted: msg });
        }

        await sock.sendMessage(from, { react: { text: '✅', key: msg.key } }).catch(() => {});

    } catch (err) {
        console.error('[simdata] Error:', err.message);

        let errorMsg = err.message;
        if (err.code === 'ECONNABORTED') errorMsg = 'Request timed out.';
        else if (err.response?.status === 404) errorMsg = 'API not found.';

        await sock.sendMessage(from, {
            text:
`‎*╭ׂ┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣─̇─̣┈᛭*
‎*┊*      *_${require('../../config').botName} sɪᴍ ᴅʙ_*
‎*┊┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣─̇─̣┈᛭*
‎*┊• ❌ ᴇʀʀᴏʀ: ${errorMsg}*
‎*╰ׂ┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣─̇─̣┈᛭*`
        }, { quoted: msg }).catch(() => {});

        await sock.sendMessage(from, { react: { text: '❌', key: msg.key } }).catch(() => {});
    }
}


module.exports = require('../../utils/adapter').legacy(simdataCommand, {"name":"simdata","aliases":[],"category":"utility","access":"public","sig":"args"});
