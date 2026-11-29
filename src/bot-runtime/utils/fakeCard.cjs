const config = require('../config.cjs');

function buildFakevCard() {
  const name = config.botName || 'MR ALI MD';
  return {
    key: {
      fromMe: false,
      participant: '0@s.whatsapp.net',
      remoteJid: 'status@broadcast',
    },
    message: {
      contactMessage: {
        displayName: name,
        vcard: `BEGIN:VCARD\nVERSION:3.0\nN:;${name};;;\nFN:${name}\nTEL;type=CELL;type=VOICE;waid=0:0\nEND:VCARD`,
      },
    },
  };
}

module.exports = {
  get fakevCard() {
    return buildFakevCard();
  },
  buildFakevCard,
};
