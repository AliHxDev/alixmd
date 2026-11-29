const axios = require('axios');

async function webcopyCommand(sock, from, msg, args) {
    const url = args[0];

    if (!url || !/^https?:\/\//.test(url)) {
        return await sock.sendMessage(from, {
            text: "‎*┇•* ❌ ᴘʟᴇᴀsᴇ ᴘʀᴏᴠɪᴅᴇ ᴀ ᴠᴀʟɪᴅ ᴜʀʟ.\nᴜsᴀɢᴇ: `.webcopy <website url>`"
        }, { quoted: msg });
    }

    await sock.sendMessage(from, {
        text:
            `‎🌐 *_ᴄᴏᴘʏɪɴɢ ᴡᴇʙsɪᴛᴇ, ᴘʟᴇᴀsᴇ ᴡᴀɪᴛ..._*`
    }, { quoted: msg }).catch((e) => console.error('[webcopy] Loading message failed (continuing anyway):', e.message));

    try {
        const apiUrl = `https://eliteprotech-apis.zone.id/webcopier?url=${encodeURIComponent(url)}`;
        const { data } = await axios.get(apiUrl, { timeout: 60000 });

        if (!data || !data.success || !data.download) {
            throw new Error('Failed to copy website, API returned no download link.');
        }

        let hostname = 'website';
        try { hostname = new URL(data.original_url || url).hostname.replace(/\./g, '_'); } catch (e) {}

        // Stream via URL instead of buffering the whole archive in memory
        await sock.sendMessage(from, {
            document: { url: data.download },
            mimetype: data.mime || 'application/zip',
            fileName: `${hostname}.zip`,
            caption:
                `‎*╭┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*\n` +
                `‎*┇•* ✅ ᴡᴇʙsɪᴛᴇ ᴄᴏᴘɪᴇᴅ sᴜᴄᴄᴇssғᴜʟʟʏ\n` +
                `‎*┇•* 🔗 ${data.original_url || url}\n` +
                `‎*╰┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*`
        }, { quoted: msg });

    } catch (e) {
        await sock.sendMessage(from, {
            text: `‎*┇•* ❌ ᴡᴇʙᴄᴏᴘʏ ғᴀɪʟᴇᴅ: ${e.message}`
        }, { quoted: msg }).catch(() => {});
    }
}


module.exports = require('../../utils/adapter').legacy(webcopyCommand, {"name":"webcopy","aliases":[],"category":"utility","access":"public","sig":"auto"});
