async function setgdescCommand(sock, from, msg, isSenderAdmin, isBotAdmin, botData, saveBotData, args) {
    if (!from.endsWith('@g.us')) return await sock.sendMessage(from, { text: "‎*┇•* ❌ ᴛʜɪs ᴄᴏᴍᴍᴀɴᴅ ᴏɴʟʏ ᴡᴏʀᴋs ɪɴ ɢʀᴏᴜᴘs." }, { quoted: msg });
    if (!isSenderAdmin) return await sock.sendMessage(from, { text: "‎*┇•* ❌ ᴏɴʟʏ ɢʀᴏᴜᴘ ᴀᴅᴍɪɴs ᴄᴀɴ ᴜsᴇ ᴛʜɪs ᴄᴏᴍᴍᴀɴᴅ." }, { quoted: msg });

    const newDesc = args.join(' ').trim();
    if (!newDesc) {
        return await sock.sendMessage(from, { text: "‎*┇•* ❌ ᴜsᴀɢᴇ: `.setgdesc <new group description>`" }, { quoted: msg });
    }

    try {
        await sock.groupUpdateDescription(from, newDesc);
        await sock.sendMessage(from, { text: `‎*┇•* ✅ ɢʀᴏᴜᴘ ᴅᴇsᴄʀɪᴘᴛɪᴏɴ ᴜᴘᴅᴀᴛᴇᴅ.` }, { quoted: msg });
    } catch (e) {
        await sock.sendMessage(from, { text: `‎*┇•* ❌ ғᴀɪʟᴇᴅ ᴛᴏ ᴜᴘᴅᴀᴛᴇ ᴅᴇsᴄʀɪᴘᴛɪᴏɴ: ${e.message}` }, { quoted: msg });
    }
}


module.exports = require('../../utils/adapter').legacy(setgdescCommand, {"name":"setgdesc","aliases":[],"category":"group","access":"groupAdmin","sig":"adminBotData"});
