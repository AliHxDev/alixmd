// commands/druginfo.js
const axios = require('axios');

function truncate(str, max = 350) {
    if (!str) return null;
    str = Array.isArray(str) ? str.join(' ') : str;
    return str.length > max ? str.slice(0, max).trim() + '...' : str;
}

async function druginfoCommand(sock, from, msg, args) {
    try {
        const query = args && args.join(' ').trim();
        if (!query) {
            return await sock.sendMessage(from, {
                text:
`‎*╭ׂ┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣─̇─̣┈᛭*
‎*┊ ─̣─̇─̣⚞ 𝐑𝐀𝐇𝐌𝐀𝐍-𝐌𝐃 ⚟─̇─̣─̇*
‎*┊┈─̇─̣┈┄┄┄┄┄┄┄┄┄┄┄─̇─̣┈᛭*
‎*┊❀ ❌ ᴜsᴀɢᴇ: .ᴅʀᴜɢɪɴғᴏ <ᴅʀᴜɢ ɴᴀᴍᴇ>*
‎*┊❀ ᴇxᴀᴍᴘʟᴇ: .ᴅʀᴜɢɪɴғᴏ ᴘᴀʀᴀᴄᴇᴛᴀᴍᴏʟ*
‎*╰┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣─̇─̣┈᛭*`
            }, { quoted: msg });
        }

        await sock.sendMessage(from, { react: { text: '💊', key: msg.key } }).catch(() => {});

        // ── Call openFDA Drug Label API (no key required) ──
        const apiUrl = `https://api.fda.gov/drug/label.json?search=${encodeURIComponent(query)}&limit=1`;
        const { data } = await axios.get(apiUrl, { timeout: 20000 });

        const result = data?.results?.[0];
        if (!result) {
            throw new Error('No drug information found for that name.');
        }

        const openfda = result.openfda || {};
        const brandName = openfda.brand_name?.[0] || 'ɴ/ᴀ';
        const genericName = openfda.generic_name?.[0] || 'ɴ/ᴀ';
        const manufacturer = openfda.manufacturer_name?.[0] || 'ɴ/ᴀ';
        const route = openfda.route?.[0] || 'ɴ/ᴀ';
        const substance = openfda.substance_name?.[0] || 'ɴ/ᴀ';
        const productType = openfda.product_type?.[0] || 'ɴ/ᴀ';

        const purpose = truncate(result.purpose);
        const indications = truncate(result.indications_and_usage);
        const dosage = truncate(result.dosage_and_administration);
        const warnings = truncate(result.warnings);
        const activeIngredient = truncate(result.active_ingredient);

        let text =
`‎*╭ׂ┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣─̇─̣┈᛭*
‎*┊ ─̣─̇─̣⚞ 𝐑𝐀𝐇𝐌𝐀𝐍-𝐌𝐃 ⚟─̇─̣─̇*
‎*┊┈─̇─̣┈┄┄┄┄┄┄┄┄┄┄┄─̇─̣┈᛭*
‎*┊💊 ʙʀᴀɴᴅ: ${brandName}*
‎*┊🧪 ɢᴇɴᴇʀɪᴄ: ${genericName}*
‎*┊🏭 ᴍᴀɴᴜғᴀᴄᴛᴜʀᴇʀ: ${manufacturer}*
‎*┊🧬 sᴜʙsᴛᴀɴᴄᴇ: ${substance}*
‎*┊💉 ʀᴏᴜᴛᴇ: ${route}*
‎*┊📦 ᴛʏᴘᴇ: ${productType}*`;

        if (activeIngredient) text += `\n‎*┊⚗️ ᴀᴄᴛɪᴠᴇ ɪɴɢʀᴇᴅɪᴇɴᴛ: ${activeIngredient}*`;
        if (purpose) text += `\n‎*┊🎯 ᴘᴜʀᴘᴏsᴇ: ${purpose}*`;
        if (indications) text += `\n‎*┊📋 ɪɴᴅɪᴄᴀᴛɪᴏɴs: ${indications}*`;
        if (dosage) text += `\n‎*┊⏰ ᴅᴏsᴀɢᴇ: ${dosage}*`;
        if (warnings) text += `\n‎*┊⚠️ ᴡᴀʀɴɪɴɢs: ${warnings}*`;

        text += `\n‎*┊⚕️ sᴏᴜʀᴄᴇ: ᴏᴘᴇɴғᴅᴀ (ᴜ.s. ғᴅᴀ)*
‎*┊⚠️ ᴅɪsᴄʟᴀɪᴍᴇʀ: ɴᴏᴛ ᴍᴇᴅɪᴄᴀʟ ᴀᴅᴠɪᴄᴇ, ᴄᴏɴsᴜʟᴛ ᴀ ᴅᴏᴄᴛᴏʀ.*
‎*╰┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣─̇─̣┈᛭*`;

        await sock.sendMessage(from, { text }, { quoted: msg });
        await sock.sendMessage(from, { react: { text: '✅', key: msg.key } }).catch(() => {});

    } catch (err) {
        console.error('[druginfo] Error:', err.message);
        let errorMsg = err.message;
        if (err.response?.status === 404) errorMsg = 'No drug information found for that name.';
        else if (err.code === 'ECONNABORTED') errorMsg = 'Request timed out.';

        await sock.sendMessage(from, {
            text:
`‎*╭ׂ┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣─̇─̣┈᛭*
‎*┊ ─̣─̇─̣⚞ 𝐑𝐀𝐇𝐌𝐀𝐍-𝐌𝐃 ⚟─̇─̣─̇*
‎*┊┈─̇─̣┈┄┄┄┄┄┄┄┄┄┄┄─̇─̣┈᛭*
‎*┊❀ ❌ ᴇʀʀᴏʀ: ${errorMsg}*
‎*╰┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣─̇─̣┈᛭*`
        }, { quoted: msg }).catch(() => {});
        await sock.sendMessage(from, { react: { text: '❌', key: msg.key } }).catch(() => {});
    }
}


module.exports = require('../../utils/adapter').legacy(druginfoCommand, {"name":"druginfo","aliases":[],"category":"utility","access":"public","sig":"args"});
