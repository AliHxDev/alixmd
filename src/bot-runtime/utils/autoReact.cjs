const database = require('../database.cjs');

module.exports = {
  load: () => database.getGlobalSetting('autoreact_state', { enabled: false }),
  save: (state) => database.setGlobalSetting('autoreact_state', state),
};
