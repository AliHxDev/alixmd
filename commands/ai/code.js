// commands/code.js
const axios = require("axios");
const createAiCommand = require('../../utils/aiChat');

const CODE_PREFIX = "You are a coding assistant. Answer with clean, working code and a brief explanation. Request: ";

const plugin = createAiCommand({
    pattern: "code",
    label: "Code Assistant",
    emoji: "💻",
    providers: [
        async (q) => {
            const { data } = await axios.get("https://api.princetechn.com/api/ai/gpt", {
                params: { apikey: "prince", q: CODE_PREFIX + q },
                timeout: 30000
            });
            return data?.result || data?.message || null;
        },
        async (q) => {
            const { data } = await axios.get("https://apis.davidcyriltech.my.id/ai/chatbot", {
                params: { text: CODE_PREFIX + q },
                timeout: 30000
            });
            return data?.result || data?.response || data?.message || null;
        }
    ]
});


module.exports = require('../../utils/adapter').fromObject(plugin);
