// commands/cry.js
const createReactionCommand = require('../../utils/reactionFactory');

const plugin = createReactionCommand({
    pattern: "cry",
    gif: "cry",
    emoji: "😢",
    desc: "Cry it out",
    caption: (self, target) => target
        ? `😢 ${self} cries on ${target}'s shoulder...`
        : `😢 ${self} is crying...`
});


module.exports = require('../../utils/adapter').fromObject(plugin);
