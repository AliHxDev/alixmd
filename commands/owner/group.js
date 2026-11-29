const { define } = require('../../utils/adapter');

const { sleep } = require('../../utils/adapterFunctions');

define({
    pattern: "leave",
    alias: ["left", "leftgc", "leavegc"],
    desc: "🌸 Leave the group",
    category: "owner",
    react: "🌸",
    filename: __filename
},
async (sock, mek, m, {
    from,
    isGroup,
    isOwner,
    isCreator,
    reply
}) => {
    try {
        if (!isGroup) {
            return reply("🌸 This command only works in groups! 💕");
        }

        if (!isOwner && !isCreator) {
            return reply(`🌸 Only my Queen can use this! 👸💖`);
        }

        await reply("👋 Leaving group...\n🌸 Goodbye everyone! 💖");
        await sleep(1500);
        await sock.groupLeave(from);
        
    } catch (e) {
        console.error("🌸 Leave Error:", e);
        reply(`🌸 Error: ${e.message} 💕`);
    }
});

module.exports = require('../../utils/adapter').flush();
