// Jawad Tech

const { define: cmd } = require('../../utils/adapter');
const axios = require("axios");
const config = require('../../config');

cmd({
    pattern: "tiktoksearch",
    alias: ["tiks"],
    desc: "Search for TikTok videos using a query",
    react: '🚀',
    category: 'download',
    use: ".tiktoksearch <query>",
    filename: __filename
}, async (conn, mek, m, { reply, args, from }) => {
    try {
        const query = args.join(" ");
        if (!query) {
            return reply("🔍 Please provide a search query\nExample: .tiktoksearch Moye Moye");
        }

        await reply(`🔎 Searching TikTok for: "${query}"...`);

        const url = `https://delirius-apiofc.vercel.app/search/tiktoksearch?query=${encodeURIComponent(query)}`;
        const response = await axios.get(url, { timeout: 30000 });
        const data = response.data;

        if (!data?.meta || !data.meta.length) {
            return reply("❌ No TikTok videos found. Try different keywords");
        }

        const selectedVideos = data.meta.slice(0, 2);

        for (const video of selectedVideos) {
            const authorName = typeof video.author === 'object' ? (video.author?.nickname || 'Creator') : (video.author || 'Creator');
            const caption = `📱 *TikTok Video*\n\n` +
                          `*🎵 Title*: ${video.title || 'No Title'}\n` +
                          `*👤 Author*: ${authorName}\n` +
                          `*⏱️ Duration*: ${video.duration || 0}s\n\n` +
                          `> *⚡ Powered by ${config.botName || 'MR ALI MD'}*`;

            const vidUrl = video.hd || video.nowm;
            if (vidUrl) {
                const vidResp = await axios.get(vidUrl, { responseType: 'arraybuffer', timeout: 35000 });
                await conn.sendMessage(
                    from,
                    {
                        video: Buffer.from(vidResp.data),
                        mimetype: 'video/mp4',
                        caption: caption
                    },
                    { quoted: mek }
                );
            }
        }
    } catch (error) {
        console.error('TikTok Search Error:', error);
        reply(`❌ Error: ${error.message || "Failed to fetch TikTok videos"}`);
    }
});

cmd({
    pattern: "tiktoksearch2",
    alias: ["tiktoks2", "tiks2"],
    react: "🔍",
    desc: "🔎 Search for TikTok videos",
    category: "download",
    filename: __filename
},
async (conn, mek, m, { from, q, reply }) => {
    try {
        if (!q) return await reply("❌ *Please provide a search query!*\n\nExample: `.tiktoksearch trending songs`");

        await conn.sendMessage(from, { react: { text: '⏳', key: m.key } });
        await reply(`🔍 *Searching TikTok for:* ${q}`);

        const response = await axios.get(`https://apis-starlights-team.koyeb.app/starlight/tiktoksearch?text=${encodeURIComponent(q)}`, { timeout: 30000 });
        const data = response.data;

        if (!data || !data.data || data.data.length === 0) {
            await conn.sendMessage(from, { react: { text: '❌', key: m.key } });
            return await reply("❌ *No TikTok videos found for your query.*\nTry a different keyword.");
        }

        const results = data.data.slice(0, 2);
        let successCount = 0;

        for (const video of results) {
            try {
                const caption = `🎵 *${video.title || 'TikTok Video'}*\n\n👤 Author: ${video.author || 'Unknown'}\n⏱️ Duration: ${video.duration || "Unknown"}\n\n_⚡ Powered by ${config.botName || 'MR ALI MD'}_`;
                const vidUrl = video.nowm || video.hd;
                if (vidUrl) {
                    const vidResp = await axios.get(vidUrl, { responseType: 'arraybuffer', timeout: 35000 });
                    await conn.sendMessage(from, {
                        video: Buffer.from(vidResp.data),
                        mimetype: 'video/mp4',
                        caption: caption
                    }, { quoted: mek });
                    successCount++;
                }
            } catch (videoError) {
                console.error(`Error sending video ${video.title}:`, videoError);
            }
        }

        if (successCount > 0) {
            await conn.sendMessage(from, { react: { text: '✅', key: m.key } });
        } else {
            await conn.sendMessage(from, { react: { text: '❌', key: m.key } });
            await reply("❌ *Failed to download any videos.*\nThe API might be temporarily unavailable.");
        }
    } catch (error) {
        console.error("Error in TikTokSearch command:", error);
        await conn.sendMessage(from, { react: { text: '❌', key: m.key } });
        await reply("❌ *An error occurred while searching TikTok.*\nPlease try again later.");
    }
});

module.exports = require('../../utils/adapter').flush();
