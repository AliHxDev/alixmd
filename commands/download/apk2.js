const axios = require('axios');

const API_URL = 'https://eliteprotech-apis.zone.id/fdriod';

async function apk2Command(sock, from, msg, args) {
    const query = args.join(' ').trim();

    if (!query) {
        return await sock.sendMessage(from, {
            text:
                `‎*╭┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*\n` +
                `‎*┇•* ❌ ᴜsᴀɢᴇ: \`.apk2 <app name>\`\n` +
                `‎*┇•* (ғ-ᴅʀᴏɪᴅ sᴏᴜʀᴄᴇ)\n` +
                `‎*╰┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*`
        }, { quoted: msg });
    }

    await sock.sendMessage(from, {
        text:
            `‎⏳ sᴇᴀʀᴄʜɪɴɢ ᴀᴘᴋ...`
    }, { quoted: msg });

    try {
        const { data: res } = await axios.get(API_URL, {
            params: { q: query },
            timeout: 30000
        });

        const info = res?.result;
        if (!res?.success || !info || !info.apkUrl) {
            throw new Error('Could not find this app.');
        }

        const name = info.name || query;
        const summary = info.summary || 'N/A';
        const version = info.version || 'Unknown';
        const source = info.source || 'N/A';

        const caption =
            `‎*╭┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*\n` +
            `‎*┇•* 📦 ɴᴀᴍᴇ: ${name}\n` +
            `‎*┇•* 📝 sᴜᴍᴍᴀʀʏ: ${summary}\n` +
            `‎*┇•* 🔢 ᴠᴇʀsɪᴏɴ: ${version}\n` +
            `‎*┇•* 🔗 sᴏᴜʀᴄᴇ: ${source}\n` +
            `‎*╰┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*`;

        if (info.icon) {
            await sock.sendMessage(from, { image: { url: info.icon }, caption }, { quoted: msg }).catch(async () => {
                // Icon failed - still make sure the caption info reaches the user
                await sock.sendMessage(from, { text: caption }, { quoted: msg }).catch(() => {});
            });
        } else {
            await sock.sendMessage(from, { text: caption }, { quoted: msg });
        }

        await sock.sendMessage(from, {
            document: { url: info.apkUrl },
            fileName: `${name}.apk`,
            mimetype: 'application/vnd.android.package-archive'
        }, { quoted: msg });

    } catch (e) {
        await sock.sendMessage(from, {
            text:
                `‎*╭┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*\n` +
                `‎*┇•* ❌ ᴀᴘᴋ sᴇᴀʀᴄʜ ғᴀɪʟᴇᴅ: ${e.message}\n` +
                `‎*╰┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*`
        }, { quoted: msg }).catch(() => {});
    }
}


module.exports = require('../../utils/adapter').legacy(apk2Command, {"name":"apk2","aliases":[],"category":"download","access":"public","sig":"auto"});
