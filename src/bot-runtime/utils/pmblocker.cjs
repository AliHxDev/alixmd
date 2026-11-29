const database = require('../database.cjs');

module.exports = {
  readState: () => database.getGlobalSetting('pmblocker_state', { enabled: false, message: 'PM is blocked. Do not spam.' }),
  writeState: (state) => database.setGlobalSetting('pmblocker_state', state),
};
