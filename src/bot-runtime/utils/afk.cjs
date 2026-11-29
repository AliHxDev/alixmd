const database = require('../database.cjs');

const DEFAULT_MESSAGE = 'I am currently AFK. I will reply when I am back.';

function isEnabled() {
  return Boolean(database.getGlobalSetting('afk_enabled', false));
}

function setEnabled(flag, message) {
  database.setGlobalSetting('afk_enabled', Boolean(flag));
  if (message !== undefined) {
    database.setGlobalSetting('afk_message', String(message || DEFAULT_MESSAGE));
  }
}

function getMessage() {
  return String(database.getGlobalSetting('afk_message', DEFAULT_MESSAGE) || DEFAULT_MESSAGE);
}

module.exports = {
  DEFAULT_MESSAGE,
  isEnabled,
  setEnabled,
  getMessage,
};
