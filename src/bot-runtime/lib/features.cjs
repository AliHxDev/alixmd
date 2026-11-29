const database = require('../database.cjs');
const config = require('../config.cjs');

function customize() {
  const val = database.getGlobalSetting('feature_customize', true);
  return val !== false;
}

function setCustomize(flag) {
  database.setGlobalSetting('feature_customize', Boolean(flag));
  return customize();
}

function updateUrl() {
  return String(database.getGlobalSetting('feature_update_url', config.updateZipUrl || '') || '');
}

function setUpdateUrl(url) {
  database.setGlobalSetting('feature_update_url', String(url || '').trim());
  return updateUrl();
}

function publicView() {
  return {
    customize: customize(),
    updateUrl: updateUrl(),
  };
}

module.exports = {
  customize,
  setCustomize,
  updateUrl,
  setUpdateUrl,
  publicView,
};
