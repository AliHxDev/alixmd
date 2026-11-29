// commands/countryinfo.js
const axios = require('axios');

async function countryinfoCommand(sock, from, msg, args) {
    const query = args.join(' ').trim();
    if (!query) {
        return await sock.sendMessage(from, {
            text:
                `‎*╭┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*\n` +
                `‎*┇•* ❌ ᴜsᴀɢᴇ: .ᴄᴏᴜɴᴛʀʏɪɴғᴏ <ᴄᴏᴜɴᴛʀʏ ɴᴀᴍᴇ>\n` +
                `‎*┇•* ᴇxᴀᴍᴘʟᴇ: .ᴄᴏᴜɴᴛʀʏɪɴғᴏ Pakistan\n` +
                `‎*╰┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*`
        }, { quoted: msg });
    }

    await sock.sendMessage(from, { react: { text: '⏳', key: msg.key } }).catch(() => {});

    try {
        const apiUrl = `https://api.siputzx.my.id/api/tools/countryInfo?name=${encodeURIComponent(query)}`;
        const { data: res } = await axios.get(apiUrl, { timeout: 20000 });

        if (!res || res.status !== true || !res.data) {
            throw new Error(res?.message || 'Country not found.');
        }

        const c = res.data;
        const name = c.name || query;
        const capital = c.capital || 'N/A';
        const continent = c.continent ? `${c.continent.emoji || ''} ${c.continent.name || 'N/A'}`.trim() : 'N/A';
        const area = c.area ? `${c.area.squareKilometers?.toLocaleString() || 'N/A'} km²` : 'N/A';
        const languages = c.languages?.native?.length ? c.languages.native.join(', ') : 'N/A';
        const currency = c.currency || 'N/A';
        const phoneCode = c.phoneCode || 'N/A';
        const tld = c.internetTLD || 'N/A';
        const drivingSide = c.drivingSide || 'N/A';
        const landlocked = c.landlocked === true ? 'ʏᴇs' : c.landlocked === false ? 'ɴᴏ' : 'N/A';
        const constitutionalForm = c.constitutionalForm || 'N/A';
        const famousFor = c.famousFor || 'N/A';
        const isoCode = c.isoCode ? `${(c.isoCode.alpha2 || '').toUpperCase()} / ${(c.isoCode.alpha3 || '').toUpperCase()}` : 'N/A';
        const neighbors = c.neighbors?.length ? c.neighbors.map(n => n.name).join(', ') : 'N/A';
        const mapsLink = c.googleMapsLink || null;
        const flag = c.flag || null;

        const caption =
            `‎*╭┉┉┉┉◉◉◉┉┉┉┉┉┉┉┉┉━┈⍟*\n` +
            `‎*┋*      *_ᴄᴏᴜɴᴛʀʏ ɪɴғᴏ_*\n` +
            `‎*┋┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━•⟢*\n` +
            `‎*┋➠ 🌍 ɴᴀᴍᴇ:* ${name}\n` +
            `‎*┋➠ 🏛️ ᴄᴀᴘɪᴛᴀʟ:* ${capital}\n` +
            `‎*┋➠ 🗺️ ᴄᴏɴᴛɪɴᴇɴᴛ:* ${continent}\n` +
            `‎*┋➠ 📐 ᴀʀᴇᴀ:* ${area}\n` +
            `‎*┋➠ 🗣️ ʟᴀɴɢᴜᴀɢᴇs:* ${languages}\n` +
            `‎*┋➠ 💰 ᴄᴜʀʀᴇɴᴄʏ:* ${currency}\n` +
            `‎*┋➠ ☎️ ᴘʜᴏɴᴇ ᴄᴏᴅᴇ:* ${phoneCode}\n` +
            `‎*┋➠ 🌐 ᴛʟᴅ:* ${tld}\n` +
            `‎*┋➠ 🚗 ᴅʀɪᴠɪɴɢ sɪᴅᴇ:* ${drivingSide}\n` +
            `‎*┋➠ 🏝️ ʟᴀɴᴅʟᴏᴄᴋᴇᴅ:* ${landlocked}\n` +
            `‎*┋➠ 🏛️ ɢᴏᴠᴇʀɴᴍᴇɴᴛ:* ${constitutionalForm}\n` +
            `‎*┋➠ 🆔 ɪsᴏ ᴄᴏᴅᴇ:* ${isoCode}\n` +
            `‎*┋➠ 🧭 ɴᴇɪɢʜʙᴏʀs:* ${neighbors}\n` +
            `‎*┋➠ ⭐ ғᴀᴍᴏᴜs ғᴏʀ:* ${famousFor}\n` +
            (mapsLink ? `‎*┋➠ 📍 ᴍᴀᴘs:* ${mapsLink}\n` : '') +
            `‎*╰┉┉┉┉◉◉◉┉┉┉┉┉┉┉┉┉━┈⍟*`;

        if (flag) {
            await sock.sendMessage(from, { image: { url: flag }, caption }, { quoted: msg }).catch(async () => {
                await sock.sendMessage(from, { text: caption }, { quoted: msg });
            });
        } else {
            await sock.sendMessage(from, { text: caption }, { quoted: msg });
        }

        await sock.sendMessage(from, { react: { text: '✅', key: msg.key } }).catch(() => {});

    } catch (err) {
        console.error('[countryinfo] Error:', err.message);
        await sock.sendMessage(from, {
            text: `‎*┇•* ❌ ᴄᴏᴜɴᴛʀʏ ɴᴏᴛ ғᴏᴜɴᴅ: ${query}`
        }, { quoted: msg }).catch(() => {});
        await sock.sendMessage(from, { react: { text: '❌', key: msg.key } }).catch(() => {});
    }
}


module.exports = require('../../utils/adapter').legacy(countryinfoCommand, {"name":"countryinfo","aliases":[],"category":"utility","access":"public","sig":"args"});
