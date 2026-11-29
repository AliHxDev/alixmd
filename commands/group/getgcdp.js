// commands/getgcdp.js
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

function extractInviteCode(input) {
    if (!input) return null;
    const trimmed = input.trim();
    const linkMatch = trimmed.match(/chat\.whatsapp\.com\/([A-Za-z0-9]+)/i);
    if (linkMatch) return linkMatch[1];
    if (/^[A-Za-z0-9]{15,30}$/.test(trimmed)) return trimmed;
    return null;
}

async function getgcdpCommand(sock, from, msg, args) {
    try {
        const inviteInput = args && args[0];
        const inviteCode = inviteInput ? extractInviteCode(inviteInput) : null;

        if (inviteInput && !inviteCode) {
            return await sock.sendMessage(from, {
                text: box('', [
                    `❌ ${toSmallCaps('Invalid invite link/code.')}`,
                    `💡 ${toSmallCaps('Usage')}: .getgcdp <invite link ᴏʀ ᴄᴏᴅᴇ>`,
                    `💡 ${toSmallCaps('Or use with no argument inside a group to fetch that group\'s dp.')}`
                ])
            }, { quoted: msg });
        }

        await sock.sendMessage(from, { react: { text: '⏳', key: msg.key } }).catch(() => {});

        let targetJid, groupName = 'Group';

        if (inviteCode) {
            let info;
            try {
                info = await sock.groupGetInviteInfo(inviteCode);
            } catch (e) {
                await sock.sendMessage(from, { react: { text: '❌', key: msg.key } }).catch(() => {});
                return await sock.sendMessage(from, {
                    text: box('', [`❌ ${toSmallCaps('Invalid or expired invite link.')}`])
                }, { quoted: msg });
            }
            targetJid = info.id;
            groupName = info.subject || groupName;
        } else {
            if (!from.endsWith('@g.us')) {
                await sock.sendMessage(from, { react: { text: '❌', key: msg.key } }).catch(() => {});
                return await sock.sendMessage(from, {
                    text: box('', [
                        `❌ ${toSmallCaps('Use this in a group, or give a group invite link.')}`,
                        `💡 ${toSmallCaps('Usage')}: .getgcdp <invite link>`
                    ])
                }, { quoted: msg });
            }
            targetJid = from;
        }

        let groupPicUrl;
        try {
            groupPicUrl = await sock.profilePictureUrl(targetJid, 'image');
        } catch (e) {
            await sock.sendMessage(from, { react: { text: '❌', key: msg.key } }).catch(() => {});
            return await sock.sendMessage(from, {
                text: box('', [`❌ ${toSmallCaps('This group has no display picture set.')}`])
            }, { quoted: msg });
        }

        if (groupName === 'Group' && targetJid === from) {
            try {
                const metadata = await sock.groupMetadata(from);
                groupName = metadata.subject || groupName;
            } catch (e) {}
        }

        await sock.sendMessage(from, {
            image: { url: groupPicUrl },
            caption: box('', [
                `✅ ${toSmallCaps('Group display picture')}`,
                `👥 ${toSmallCaps(groupName)}`
            ])
        }, { quoted: msg });

        await sock.sendMessage(from, { react: { text: '✅', key: msg.key } }).catch(() => {});

    } catch (err) {
        console.error('[getgcdp] Error:', err.message);
        await sock.sendMessage(from, {
            text: box('', [`❌ ${toSmallCaps('Error')}: ${err.message}`])
        }, { quoted: msg }).catch(() => {});
        await sock.sendMessage(from, { react: { text: '❌', key: msg.key } }).catch(() => {});
    }
}


module.exports = require('../../utils/adapter').legacy(getgcdpCommand, {"name":"getgcdp","aliases":[],"category":"group","access":"public","sig":"args"});
