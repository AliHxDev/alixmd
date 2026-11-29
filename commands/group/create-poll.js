const { define } = require('../../utils/adapter');

define({
    pattern: "poll",
    alias: ["createpoll", "vote"],
    desc: "🌸 Create a poll in the group",
    category: "group",
    react: "🌸",
    filename: __filename
}, async (sock, mek, m, {
    from,
    isGroup,
    isAdmins,
    isOwner,
    isCreator,
    text,
    reply
}) => {
    try {
        if (!isGroup) return reply("🌸 This command only works in groups! 💕");
        if (!isAdmins && !isOwner && !isCreator) return reply("🌸 Only admins and Queen can create polls! 👸💖");

        if (!text) {
            return reply(`🌸 Usage: .poll question;option1,option2,option3...\n\nExample: .poll Best Color?;Red,Blue,Green 💕`);
        }

        const [question, optionsString] = text.split(";");
        
        if (!question || !optionsString) {
            return reply(`🌸 Please provide question and options!\n\nExample: .poll Best Color?;Red,Blue,Green 💕`);
        }

        const options = optionsString.split(",").map(o => o.trim()).filter(o => o);

        if (options.length < 2) {
            return reply("🌸 Please provide at least two options! 💕");
        }

        await sock.sendMessage(from, {
            poll: {
                name: question,
                values: options,
                selectableCount: 1,
                toAnnouncementGroup: true,
            }
        }, { quoted: mek });

    } catch (e) {
        console.error("🌸 Poll Error:", e);
        reply(`🌸 Error: ${e.message} 💕`);
    }
});

module.exports = require('../../utils/adapter').flush();
