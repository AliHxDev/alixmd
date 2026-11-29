async function setgnameCommand(sock, from, msg, isSenderAdmin, isBotAdmin, botData, saveBotData, args) {
    if (!from.endsWith('@g.us')) return await sock.sendMessage(from, { text: "‎*┇•* ❌ ᴛʜɪs ᴄᴏᴍᴍᴀɴᴅ ᴏɴʟʏ ᴡᴏʀᴋs ɪɴ ɢʀᴏᴜᴘs." }, { quoted: msg });
    if (!isSenderAdmin) return await sock.sendMessage(from, { text: "‎*┇•* ❌ ᴏɴʟʏ ɢʀᴏᴜᴘ ᴀᴅᴍɪɴs ᴄᴀɴ ᴜsᴇ ᴛʜɪs ᴄᴏᴍᴍᴀɴᴅ." }, { quoted: msg });

    const newName = args.join(' ').trim();
    if (!newName) {
        return await sock.sendMessage(from, { text: "‎*┇•* ❌ ᴜsᴀɢᴇ: `.setgname <new group name>`" }, { quoted: msg });
    }

    try {
        await sock.groupUpdateSubject(from, newName);
        await sock.sendMessage(from, { text: `‎*┇•* ✅ ɢʀᴏᴜᴘ ɴᴀᴍᴇ ᴜᴘᴅᴀᴛᴇᴅ ᴛᴏ: ${newName}` }, { quoted: msg });
    } catch (e) {
        await sock.sendMessage(from, { text: `‎*┇•* ❌ ғᴀɪʟᴇᴅ ᴛᴏ ᴜᴘᴅᴀᴛᴇ ɴᴀᴍᴇ: ${e.message}` }, { quoted: msg });
    }
}


module.exports = require('../../utils/adapter').legacy(setgnameCommand, {"name":"setgname","aliases":[],"category":"group","access":"groupAdmin","sig":"adminBotData"});
