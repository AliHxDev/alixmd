const { define: cmd } = require('../../utils/adapter');

const { sleep } = require('../../utils/adapterFunctions');

cmd({
    pattern: "chai",
    alias: ["tea", "chay", "cha", "chah"],
    desc: "Brews you a fantastic cup of chai with the famous meme!",
    category: "utility",
    react: "☕",
    filename: __filename
},
async (conn, mek, m, { from, reply, isCreator }) => {
    try {
        // Owner restriction check
        if (!isCreator) {
            return await conn.sendMessage(from, {
                text: "*📛 This is an owner command.*"
            }, { quoted: mek });
        }

        // Chai brewing animation with fun steps
        const chaiSteps = [
            "Brewing your chai... ☕",
            "Boiling water... 💦",
            "Adding Assam tea leaves... 🍃",
            "Pouring fresh milk... 🥛",
            "Crushing ginger & cardamom... 🧄🌿",
            "Adding just the right sugar... ⚖️",
            "Letting it boil to perfection... ♨️",
            "*Aroma intensifies* 👃🤤",
            "Straining the tea... 🕳️",
            "Pouring into cup... 🫖",
            "Almost ready... ⏳",
            "Your masala chai is ready! ☕✨\nSending meme..."
        ];

        // Send initial message
        const brewingMsg = await conn.sendMessage(from, { 
            text: chaiSteps[0] 
        }, { quoted: mek });

        // Edit the same message for each step
        for (let i = 1; i < chaiSteps.length; i++) {
            await sleep(1000);
            const protocolMsg = {
                key: brewingMsg.key,
                type: 0xe,
                editedMessage: { conversation: chaiSteps[i] }
            };
            await conn.relayMessage(from, { protocolMessage: protocolMsg }, {});
        }

        // Send the famous meme image
        await sleep(1000);
        await conn.sendMessage(from, {
            image: { url: "https://files.catbox.moe/dyzdgl.jpg" },
            caption: "- *The Tea Was Fantastic* ☕\n> _(Remember 2019 😂💀🗿)_ \n - *2019 X 2025 🗿😎*",
            mimetype: "image/jpeg"
        }, { quoted: mek });

    } catch (e) {
        console.log(e);
        reply(`❌ *Chai spilled!* ${e.message}\n_Better luck next time!_`);
    }
});
module.exports = require('../../utils/adapter').flush();
