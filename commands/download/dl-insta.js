const axios = require("axios");
const { define: cmd } = require('../../utils/adapter');





cmd({
    pattern: "igdl3",
    alias: [],
    react: "⬇️",
    desc: "Download Instagram posts, reels, and stories",
    category: "download",
    use: ".igdl <Instagram URL>",
    filename: __filename
}, async (conn, mek, m, { from, reply, args, q }) => {
    try {
        const url = q || m.quoted?.text;
        if (!url || !url.includes("instagram.com")) {
            return reply("❌ Please provide/reply to a valid Instagram link");
        }

        // Show processing reaction  
        await conn.sendMessage(from, { react: { text: '⏳', key: m.key } });  

        // Fetch from your API  
        const apiUrl = `https://jawad-tech.vercel.app/igdl?url=${encodeURIComponent(url)}`;
        const response = await axios.get(apiUrl);

        if (!response.data?.status || !response.data.result?.length) {
            await conn.sendMessage(from, { react: { text: '❌', key: m.key } });
            return reply("❌ Failed to fetch media. Invalid link or private content.");
        }

        const mediaData = response.data.result;

        // Send all media items
        for (const item of mediaData) {
            const isVideo = item.contentType?.includes('video') || item.format === 'mp4';
            
            if (isVideo) {
                await conn.sendMessage(from, {
                    video: { url: item.url },
                    caption: `📱 *Instagram Downloader*\n\n` +
                        `📹 *Type*: Video\n` +
                        `💾 *Size*: ${(item.size / 1024 / 1024).toFixed(2)} MB\n` +
                        `🎞️ *Format*: ${item.format}\n\n` +
                        `> *© Powered by 𝙏𝙚𝙘𝙝𝙓 𝙈𝘿*`
                }, { quoted: mek });
            } else {
                await conn.sendMessage(from, {
                    image: { url: item.url },
                    caption: `📱 *Instagram Downloader*\n\n` +
                        `🖼️ *Type*: Image\n` +
                        `💾 *Size*: ${(item.size / 1024).toFixed(2)} KB\n` +
                        `🎨 *Format*: ${item.format}\n\n` +
                        `> *© Powered by 𝙏𝙚𝙘𝙝𝙓 𝙈𝘿*`
                }, { quoted: mek });
            }
            
            // Small delay between sends to avoid rate limiting
            await new Promise(resolve => setTimeout(resolve, 1000));
        }

        // Success reaction
        await conn.sendMessage(from, { react: { text: '✅', key: m.key } });

    } catch (error) {
        console.error('IGDL Error:', error);
        await conn.sendMessage(from, { react: { text: '❌', key: m.key } });
        reply("❌ Download failed. Please check the link and try again.");
    }
});

module.exports = require('../../utils/adapter').flush();
