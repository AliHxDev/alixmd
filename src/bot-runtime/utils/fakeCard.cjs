const config = require('../config.cjs');

const fakevCard = {
  key: {
    fromMe: false,
    participant: '0@s.whatsapp.net',
    remoteJid: 'status@broadcast',
  },
  message: {
    contactMessage: {
      displayName: config.botName || 'MR ALI MD',
      vcard: `BEGIN:VCARD\nVERSION:3.0\nN:;${config.botName || 'MR ALI MD'};;;\nFN:${config.botName || 'MR ALI MD'}\nTEL;type=CELL;type=VOICE;waid=0:0\nEND:VCARD`,
    },
  },
};

module.exports = { fakevCard };
