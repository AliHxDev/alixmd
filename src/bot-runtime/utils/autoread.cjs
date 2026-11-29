const database = require('../database.cjs');

module.exports = {
  load: () => database.getGlobalSetting('autoread_state', { enabled: false }),
  save: (state) => database.setGlobalSetting('autoread_state', state),
  isEnabled: () => Boolean((database.getGlobalSetting('autoread_state', {}) || {}).enabled),
};
