// commands/claude.js
const axios = require("axios");
const createAiCommand = require('../../utils/aiChat');

const plugin = createAiCommand({
    pattern: "claude",
    label: "Claude",
    emoji: "🎭",
    providers: [
        async (q) => {
            const { data } = await axios.get("https://api.princetechn.com/api/ai/claude", {
                params: { apikey: "prince", q },
                timeout: 25000
            });
            return data?.result || data?.message || null;
        },
        // Fallback: no dedicated free Claude API is reliably available,
        // so this reuses the GPT provider as a last resort so the command
        // still replies instead of failing outright.
        async (q) => {
            const { data } = await axios.get("https://apis.davidcyriltech.my.id/ai/chatbot", {
                params: { text: q },
                timeout: 25000
            });
            return data?.result || data?.response || data?.message || null;
        }
    ]
});


module.exports = require('../../utils/adapter').fromObject(plugin);
