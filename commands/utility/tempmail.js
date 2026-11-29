const axios = require('axios');

const plugin = {
    pattern: "tempmail",
    desc: "Generate a new temporary email address",
    category: "utility",
    react: "📧",
    filename: __filename,
    use: ".tempmail",

    execute: async (conn, message, m, { from, reply }) => {
        // Helper function to send messages with contextInfo
        const sendMessageWithContext = async (text, quoted = message) => {
            return await conn.sendMessage(from, {
                text: text,
                contextInfo: {
                    forwardingScore: 999,
                    isForwarded: true,
                    forwardedNewsletterMessageInfo: {
                        newsletterJid: require('../../config').newsletterJid,
                        newsletterName: require('../../config').newsletterName,
                        serverMessageId: 200
                    }
                }
            }, { quoted: quoted });
        };

        try {
            // React 📧
            if (plugin.react) {
                await conn.sendMessage(from, { react: { text: plugin.react, key: message.key } });
            }

            const response = await axios.get('https://apis.davidcyriltech.my.id/temp-mail', {
                timeout: 15000,
                headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36" }
            }).catch(async () => {
                // Fallback provider if the primary one is down (500)
                return axios.get('https://api.princetechn.com/api/tools/tempmail?apikey=prince', { timeout: 15000 });
            });
            const { email, session_id, expires_at } = response.data;

            if (!email) {
                return sendMessageWithContext("❌ Temp-mail service is down right now, try again in a bit.");
            }

            // Format the expiration time and date
            const expiresDate = new Date(expires_at);
            const timeString = expiresDate.toLocaleTimeString('en-US', {
                hour: '2-digit',
                minute: '2-digit',
                hour12: true
            });
            const dateString = expiresDate.toLocaleDateString('en-US', {
                weekday: 'short',
                month: 'short',
                day: 'numeric',
                year: 'numeric'
            });

            // Create the complete message
            const messageText = `
📧 *TEMPORARY EMAIL GENERATED*

✉️ *Email Address:*
${email}

⏳ *Expires:*
${timeString} • ${dateString}

🔑 *Session ID:*
\`\`\`${session_id}\`\`\`

📥 *Check Inbox:*
.inbox ${session_id}

_Email will expire after 24 hours_
`;

            await sendMessageWithContext(messageText);

        } catch (e) {
            console.error('TempMail error:', e);
            await sendMessageWithContext(`❌ Error: ${e.message}`);
        }
    }
};

module.exports = require('../../utils/adapter').fromObject(plugin);
