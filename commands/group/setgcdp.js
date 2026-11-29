// commands/setgcdp.js
const { downloadContentFromMessage } = require('@whiskeysockets/baileys');

function toSmallCaps(text) {
    const map = {
        'a':'ᴀ','b':'ʙ','c':'ᴄ','d':'ᴅ','e':'ᴇ','f':'ғ','g':'ɢ','h':'ʜ','i':'ɪ',
        'j':'ᴊ','k':'ᴋ','l':'ʟ','m':'ᴍ','n':'ɴ','o':'ᴏ','p':'ᴘ','q':'ǫ','r':'ʀ',
        's':'s','t':'ᴛ','u':'ᴜ','v':'ᴠ','w':'ᴡ','x':'x','y':'ʏ','z':'ᴢ',
        'A':'ᴀ','B':'ʙ','C':'ᴄ','D':'ᴅ','E':'ᴇ','F':'ғ','G':'ɢ','H':'ʜ','I':'ɪ',
        'J':'ᴊ','K':'ᴋ','L':'ʟ','M':'ᴍ','N':'ɴ','O':'ᴏ','P':'ᴘ','Q':'ǫ','R':'ʀ',
        'S':'s','T':'ᴛ','U':'ᴜ','V':'ᴠ','W':'ᴡ','X':'x','Y':'ʏ','Z':'ᴢ',
        '0':'𝟬','1':'𝟭','2':'𝟮','3':'𝟯','4':'𝟰','5':'𝟱','6':'𝟲','7':'𝟳','8':'𝟴','9':'𝟵'
    };
    return String(text).split('').map(ch => map[ch] || ch).join('');
}

function box(title, lines) {
    const top = `╭ׂ┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̇─̣─̇─̣┈᛭`;
    const header = `┊   ─̇─̣⚞𝐑𝐀𝐇𝐌𝐀𝐍-𝐌𝐃⚟─̇─̣`;
    const divider = `┊┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̇─̣─̇─̣┈᛭`;
    const body = lines.map(l => `┊• ${l}`).join('\n');
    const bottom = `╰┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̇─̣─̇─̣┈᛭`;
    return [top, header, divider, body, bottom].join('\n');
}

async function setgcdpCommand(sock, from, msg, args, isBotOwner) {
    try {
        // ── Owner check ──
        if (!isBotOwner) {
            return await sock.sendMessage(from, {
                text: box('', [`❌ ${toSmallCaps('Only bot owner can use this command.')}`])
            }, { quoted: msg });
        }

        // ── Group check ──
        if (!from.endsWith('@g.us')) {
            return await sock.sendMessage(from, {
                text: box('', [`❌ ${toSmallCaps('This command can only be used in groups.')}`])
            }, { quoted: msg });
        }

        // ── Check if replying to an image ──
        const contextInfo = msg.message?.extendedTextMessage?.contextInfo ||
                           msg.message?.imageMessage?.contextInfo;

        if (!contextInfo || !contextInfo.quotedMessage) {
            return await sock.sendMessage(from, {
                text: box('', [
                    `❌ ${toSmallCaps('Please reply to an image.')}`,
                    `💡 ${toSmallCaps('Usage')}: .setgcdp (reply to an image)`
                ])
            }, { quoted: msg });
        }

        const quotedMsg = contextInfo.quotedMessage;
        const imageMsg = quotedMsg.imageMessage;

        if (!imageMsg) {
            return await sock.sendMessage(from, {
                text: box('', [`❌ ${toSmallCaps('Quoted message is not an image.')}`])
            }, { quoted: msg });
        }

        // ── Bot admin check ──
        const isBotAdmin = await require('../../utils/groupCache').isAdmin(sock, from, sock.user.id).catch(() => false);
        if (!isBotAdmin) {
            return await sock.sendMessage(from, {
                text: box('', [`❌ ${toSmallCaps('I need to be an admin to change group DP.')}`])
            }, { quoted: msg });
        }

        await sock.sendMessage(from, { react: { text: '⏳', key: msg.key } }).catch(() => {});

        // ── Download image ──
        const stream = await downloadContentFromMessage(imageMsg, 'image');
        const chunks = [];
        for await (const chunk of stream) {
            chunks.push(chunk);
        }
        const buffer = Buffer.concat(chunks);

        if (!buffer || buffer.length === 0) {
            throw new Error('Downloaded image is empty.');
        }

        // ── Set group DP ──
        await sock.updateProfilePicture(from, buffer);

        await sock.sendMessage(from, {
            text: box('', [`✅ ${toSmallCaps('Group DP updated successfully!')}`])
        }, { quoted: msg });

        await sock.sendMessage(from, { react: { text: '✅', key: msg.key } }).catch(() => {});

    } catch (err) {
        console.error('[setgcdp] Error:', err.message);
        let errorMsg = err.message;
        if (errorMsg.includes('401')) errorMsg = 'Unauthorized. Bot might not have admin permissions.';
        else if (errorMsg.includes('403')) errorMsg = 'Forbidden. Bot needs admin permissions to change group DP.';

        await sock.sendMessage(from, {
            text: box('', [
                `❌ ${toSmallCaps('Error')}: ${errorMsg}`,
                `💡 ${toSmallCaps('Make sure the bot is admin and the image is valid.')}`
            ])
        }, { quoted: msg }).catch(() => {});
        await sock.sendMessage(from, { react: { text: '❌', key: msg.key } }).catch(() => {});
    }
}


module.exports = require('../../utils/adapter').legacy(setgcdpCommand, {"name":"setgcdp","aliases":[],"category":"group","access":"owner","sig":"argsOwner"});
