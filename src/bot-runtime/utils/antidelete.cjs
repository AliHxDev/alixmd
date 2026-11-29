const database = require('../database.cjs');

module.exports = {
  isEnabled: () => Boolean(database.getGlobalSetting('antidelete_enabled', false)),
  setEnabled: (flag) => database.setGlobalSetting('antidelete_enabled', Boolean(flag)),
};
