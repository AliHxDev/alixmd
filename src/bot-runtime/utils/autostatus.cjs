const database = require('../database.cjs');

module.exports = {
  load: () => database.getGlobalSetting('autostatus_state', { view: false, react: false, reaction: '❤️' }),
  save: (state) => database.setGlobalSetting('autostatus_state', state),
};
