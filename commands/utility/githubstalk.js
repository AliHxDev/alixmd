// commands/githubstalk.js
const axios = require('axios');

async function githubstalkCommand(sock, from, msg, args) {
    try {
        if (!args || args.length === 0) {
            return await sock.sendMessage(from, {
                text:
`‎*╭┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*
‎*┇•* ❌ ᴜsᴀɢᴇ: .ɢɪᴛʜᴜʙsᴛᴀʟᴋ <ᴜsᴇʀɴᴀᴍᴇ>
‎*┇•* ᴇxᴀᴍᴘʟᴇ: .ɢɪᴛʜᴜʙsᴛᴀʟᴋ ${require('../../config').botName}TECH19
‎*╰┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*`
            }, { quoted: msg });
        }

        const username = args[0].trim();
        if (!username) {
            return await sock.sendMessage(from, {
                text:
`‎*╭┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*
‎*┇•* ❌ ᴘʟᴇᴀsᴇ ᴘʀᴏᴠɪᴅᴇ ᴀ ᴜsᴇʀɴᴀᴍᴇ.
‎*╰┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*`
            }, { quoted: msg });
        }

        const loadEmojis = ['🔍', '⏳', '👤'];
        for (const emoji of loadEmojis) {
            await sock.sendMessage(from, { react: { text: emoji, key: msg.key } }).catch(() => {});
        }

        await sock.sendMessage(from, {
            text:
`‎*╭┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*
‎*┇•* 🔍 ғᴇᴛᴄʜɪɴɢ ᴘʀᴏғɪʟᴇ...
‎*┇•* 👤 ᴜsᴇʀɴᴀᴍᴇ: ${username}
‎*╰┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*`
        }, { quoted: msg }).catch(() => {});

        const apiUrl = `https://jerrycoder.oggyapi.workers.dev/stalk/github?user=${encodeURIComponent(username)}`;
        const response = await axios.get(apiUrl, { timeout: 30000 });

        if (!response.data || response.data.status !== 'success') {
            throw new Error(response.data?.message || 'API request failed');
        }

        const result = response.data.result;
        if (!result) throw new Error('No data found');

        const profileUrl = result.profile_url || `https://github.com/${result.username}`;
        const profilePic = result.profile || '';
        const name = result.name || 'N/A';
        const bio = result.bio || 'No bio';
        const followers = result.followers ? result.followers.toLocaleString() : '0';
        const following = result.following ? result.following.toLocaleString() : '0';
        const repos = result.public_repo || 0;
        const location = result.location || 'N/A';
        const blog = result.blog || 'N/A';
        const created = result.created_at ? new Date(result.created_at).toLocaleDateString('en-US', {
            year: 'numeric',
            month: 'short',
            day: 'numeric'
        }) : 'N/A';

        const caption =
`‎*╭┉┉┉┉◉◉◉┉┉┉┉┉┉┉┉┉━┈⍟*
‎*┋* *_ɢɪᴛʜᴜʙ ᴘʀᴏғɪʟᴇ sᴛᴀʟᴋᴇʀ_*
‎*┋┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━•⟢*
‎*┇•* 👤 *ɴᴀᴍᴇ:* ${name}
‎*┇•* 🆔 *ᴜsᴇʀɴᴀᴍᴇ:* ${result.username || username}
‎*┇•* 📝 *ʙɪᴏ:* ${bio}
‎*┇•* 📍 *ʟᴏᴄᴀᴛɪᴏɴ:* ${location}
‎*┇•* 👥 *ғᴏʟʟᴏᴡᴇʀs:* ${followers}
‎*┇•* 👤 *ғᴏʟʟᴏᴡɪɴɢ:* ${following}
‎*┇•* 📦 *ᴘᴜʙʟɪᴄ ʀᴇᴘᴏs:* ${repos}
‎*┇•* 🌐 *ʙʟᴏɢ:* ${blog}
‎*┇•* 📅 *ᴊᴏɪɴᴇᴅ:* ${created}
‎*┇•* 🔗 *ᴘʀᴏғɪʟᴇ:* ${profileUrl}
‎*╰┉┉┉┉◉◉◉┉┉┉┉┉┉┉┉━┈┈⍟*`;

        if (profilePic) {
            try {
                const thumbRes = await axios.get(profilePic, { responseType: 'arraybuffer', timeout: 10000 });
                await sock.sendMessage(from, { image: Buffer.from(thumbRes.data), caption }, { quoted: msg });
            } catch (e) {
                await sock.sendMessage(from, { text: caption }, { quoted: msg });
            }
        } else {
            await sock.sendMessage(from, { text: caption }, { quoted: msg });
        }

        await sock.sendMessage(from, { react: { text: '✅', key: msg.key } }).catch(() => {});

    } catch (err) {
        console.error('[githubstalk] Error:', err);
        let errorMsg = err.message;
        if (err.code === 'ECONNABORTED') errorMsg = 'Request timed out.';
        else if (err.response?.status === 404) errorMsg = 'User not found.';

        await sock.sendMessage(from, {
            text:
`‎*╭┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*
‎*┇•* ❌ ᴇʀʀᴏʀ: ${errorMsg}
‎*┇•* 💡 ᴄʜᴇᴄᴋ ᴜsᴇʀɴᴀᴍᴇ.
‎*╰┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*`
        }, { quoted: msg }).catch(() => {});
        await sock.sendMessage(from, { react: { text: '❌', key: msg.key } }).catch(() => {});
    }
}

module.exports = require('../../utils/adapter').legacy(githubstalkCommand, {"name":"githubstalk","aliases":[],"category":"utility","access":"public","sig":"args"});
