const axios = require('axios');

const BASE = 'https://api.snowping.cfd/api/aigenerate/text2video';

async function aivideoCommand(sock, from, msg, args) {
    let rawArgs = [...args];
    let ratio = '16:9';
    let sound = true;

    // Optional ratio token anywhere in args, e.g. "9:16" or "1:1"
    const ratioIndex = rawArgs.findIndex(a => /^\d{1,2}:\d{1,2}$/.test(a));
    if (ratioIndex !== -1) {
        ratio = rawArgs[ratioIndex];
        rawArgs.splice(ratioIndex, 1);
    }

    // Optional "nosound" flag anywhere in args
    const noSoundIndex = rawArgs.findIndex(a => a.toLowerCase() === 'nosound');
    if (noSoundIndex !== -1) {
        sound = false;
        rawArgs.splice(noSoundIndex, 1);
    }

    const prompt = rawArgs.join(' ').trim();

    if (!prompt) {
        return await sock.sendMessage(from, {
            text:
                `‎*╭┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*\n` +
                `‎*┇•* ❌ ᴜsᴀɢᴇ: \`.aivideo <prompt> [ratio] [nosound]\`\n` +
                `‎*┇•* ᴇxᴀᴍᴘʟᴇ: \`.aivideo Cat playing with ball 16:9\`\n` +
                `‎*┇•* ʀᴀᴛɪᴏ ᴅᴇғᴀᴜʟᴛ: 16:9 | sᴏᴜɴᴅ ᴅᴇғᴀᴜʟᴛ: ᴏɴ\n` +
                `‎*╰┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*`
        }, { quoted: msg });
    }

    await sock.sendMessage(from, {
        react: { text: '🎬', key: msg.key }
    }).catch(() => {});

    await sock.sendMessage(from, {
        text:
            `‎*╭┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*\n` +
            `‎*┇•* ⏳ ɢᴇɴᴇʀᴀᴛɪɴɢ ᴀɪ ᴠɪᴅᴇᴏ, ᴘʟᴇᴀsᴇ ᴡᴀɪᴛ...\n` +
            `‎*┇•* ᴛʜɪs ᴄᴀɴ ᴛᴀᴋᴇ ᴀ ᴡʜɪʟᴇ.\n` +
            `‎*╰┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*`
    }, { quoted: msg }).catch((e) => console.error('[aivideo] Loading message failed (continuing anyway):', e.message));

    try {
        const { data } = await axios.get(BASE, {
            params: { prompt, ratio, sound },
            timeout: 120000
        });

        const videoUrl = data?.result?.url;

        if (!data || data.status !== 200 || !videoUrl) {
            throw new Error(data?.message || 'Could not generate video.');
        }

        await sock.sendMessage(from, {
            video: { url: videoUrl },
            mimetype: 'video/mp4',
            caption:
                `‎*╭┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*\n` +
                `‎*┇•* 🎬 ᴀɪ ɢᴇɴᴇʀᴀᴛᴇᴅ ᴠɪᴅᴇᴏ\n` +
                `‎*┇•* 📝 ${data.result.prompt || prompt}\n` +
                `‎*┇•* 📐 ʀᴀᴛɪᴏ: ${data.result.ratio || ratio}\n` +
                `‎*┇•* 🔊 sᴏᴜɴᴅ: ${data.result.sound ? 'ᴏɴ' : 'ᴏғғ'}\n` +
                `‎*╰┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*`
        }, { quoted: msg });

    } catch (e) {
        await sock.sendMessage(from, {
            text:
                `‎*╭┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*\n` +
                `‎*┇•* ❌ ᴠɪᴅᴇᴏ ɢᴇɴᴇʀᴀᴛɪᴏɴ ғᴀɪʟᴇᴅ: ${e.message}\n` +
                `‎*╰┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*`
        }, { quoted: msg }).catch(() => {});
    }
}


module.exports = require('../../utils/adapter').legacy(aivideoCommand, {"name":"aivideo","aliases":[],"category":"ai","access":"public","sig":"args"});
