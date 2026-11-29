// commands/dance.js
const createReactionCommand = require('../../utils/reactionFactory');

const plugin = createReactionCommand({
    pattern: "dance",
    gif: "dance",
    emoji: "💃",
    desc: "Bust a dance move",
    caption: (self) => `💃 ${self} is dancing!`
});


module.exports = require('../../utils/adapter').fromObject(plugin);
