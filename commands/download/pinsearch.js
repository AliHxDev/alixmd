// commands/pinsearch.js
const axios = require('axios');

async function pinsearchCommand(sock, from, msg, args) {
    try {
        const query = args && args.join(' ').trim();
        if (!query) {
            return await sock.sendMessage(from, {
                text:
`‎*╭┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*
‎*┇•* ❌ ᴜsᴀɢᴇ: .ᴘɪɴsᴇᴀʀᴄʜ <ǫᴜᴇʀʏ>
‎*┇•* ᴇxᴀᴍᴘʟᴇ: .ᴘɪɴsᴇᴀʀᴄʜ ᴀɴɪᴍᴇ ɢɪʀʟ
‎*╰┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*`
            }, { quoted: msg });
        }

        await sock.sendMessage(from, { react: { text: '🔎', key: msg.key } }).catch(() => {});

        const loadingMsg = await sock.sendMessage(from, {
            text:
`‎🔍*_Rʌʜɱʌŋ-ɱɗ sєʌʀcʜɩŋʛ ƴoʋʀ ɩɱʌʛє wʌɩt..._*`
        }, { quoted: msg });

        // ── Call MakLuxNXX Pinterest Search API ──
        const apiUrl = `https://api.makluxnxx.my.id/v1/search/pinterest?q=${encodeURIComponent(query)}`;
        const { data } = await axios.get(apiUrl, { timeout: 30000 });

        if (!data || data.status !== true) {
            throw new Error(data?.message || 'Pinterest search failed.');
        }

        // ── Actual API shape: { status, result: { query, count, results: [...] } } ──
        // Keep fallbacks in case the API structure varies.
        const results = data.result?.results || data.results || data.result || data.data;
        if (!Array.isArray(results) || results.length === 0) {
            throw new Error('No results found for that query.');
        }

        // ── Limit how many images we send (avoid flooding the chat) ──
        const MAX_RESULTS = 5;
        const picks = results.slice(0, MAX_RESULTS);

        await sock.sendMessage(from, {
            text:
`‎*╭┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*
‎*┇•* *_ғᴏᴜɴᴅ ${results.length} ʀᴇsᴜʟᴛs, sᴇɴᴅɪɴɢ_*
‎*╰┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*`,
            edit: loadingMsg.key
        }).catch(() => {});

        for (let i = 0; i < picks.length; i++) {
            const item = picks[i];
            const title = item.title || 'ɴᴏ ᴛɪᴛʟᴇ';
            const uploader = item.uploader?.name || item.uploader?.username || 'ᴜɴᴋɴᴏᴡɴ';
            const source = item.source || '';

            const caption =
`‎‎*╭ׂ┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣┄─̇┄̣┄᛭*
‎*┊* *_ᴘɪɴᴛᴇʀᴇsᴛ sᴇᴀʀᴄʜ ${i + 1}/${picks.length}_*
‎*┊┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣┄─̇┄̣┄᛭*
‎*┊* *_ᴘᴏᴡᴇʀᴇᴅ ʙʏ ${require('../../config').botName}_*
‎*╰ׂ┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣┄─̇┄̣┄᛭*`;

            try {
                await sock.sendMessage(from, {
                    image: { url: item.image_url },
                    caption
                }, { quoted: msg });
            } catch (e) {
                // Skip a broken image link but keep sending the rest
            }
        }

        await sock.sendMessage(from, { react: { text: '✅', key: msg.key } }).catch(() => {});

    } catch (err) {
        console.error('[pinsearch] Error:', err);
        await sock.sendMessage(from, {
            text:
`‎*╭┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*
‎*┇•* ❌ ᴇʀʀᴏʀ: ${err.message}
‎*╰┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*`
        }, { quoted: msg }).catch(() => {});
        await sock.sendMessage(from, { react: { text: '❌', key: msg.key } }).catch(() => {});
    }
}


module.exports = require('../../utils/adapter').legacy(pinsearchCommand, {"name":"pinsearch","aliases":[],"category":"download","access":"public","sig":"auto"});
