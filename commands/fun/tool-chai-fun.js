const { define: cmd } = require('../../utils/adapter');

const { sleep } = require('../../utils/adapterFunctions');

cmd({
    pattern: "cgrt",
    alias: ["cigrate", "smoke", "🚬"],
    desc: "Sends a fun cigarette meme with smoking animation",
    category: "fun",
    react: "🚬",
    filename: __filename
},
async (conn, mek, m, { from, reply, isCreator }) => {
    try {
        // Owner restriction check - only creator can use
        if (!isCreator) {
            return await conn.sendMessage(from, {
                text: "*📛 This is an owner-only command.*\n_Only the bot owner can use this._"
            }, { quoted: mek });
        }

        // Smoking animation steps
        const smokeSteps = [
            "Preparing your cigarette break... 🚬",
            "Rolling your cigarette... 🚬",
            "Lighting it up... 🔥",
            "*Puff*... 💨",
            "*Puff puff*... 💨💨",
            "Ahhh... that sweet nicotine rush... 😌",
            "*Cough cough* (just kidding) 😂",
            "Enjoying the moment... 🚬😎",
            "Blowing smoke rings... ⭕💨",
            "Almost finished... 🚬",
            "Final puff... 💨",
            "Your smoking session is complete! 🚬✨\nSending meme..."
        ];

        // Send initial message
        const smokingMsg = await conn.sendMessage(from, { 
            text: smokeSteps[0] 
        }, { quoted: mek });

        // Edit the same message for each step
        for (let i = 1; i < smokeSteps.length; i++) {
            await sleep(800);
            const protocolMsg = {
                key: smokingMsg.key,
                type: 0xe,
                editedMessage: { conversation: smokeSteps[i] }
            };
            await conn.relayMessage(from, { protocolMessage: protocolMsg }, {});
        }

        // Send meme after animation
        await sleep(1000);
        await conn.sendMessage(from, {
            image: { url: "https://files.catbox.moe/bd95gw.jpg" },
            caption: "- *Smoking kills... but looks cool* 🚬😎\n> _Smoking is injurious to health_\n> _This is just for fun_ 😂",
            mimetype: "image/jpeg"
        }, { quoted: mek });

    } catch (e) {
        console.log(e);
        reply(`❌ *Cigarette dropped!* ${e.message}\n_Maybe try vaping instead?_ 😜`);
    }
});
module.exports = require('../../utils/adapter').flush();
