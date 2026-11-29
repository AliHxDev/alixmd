const database = require('../database.cjs');
const config = require('../config.cjs');

const recentStatuses = [];

function unwrap(raw) {
  let m = raw;
  for (let i = 0; i < 5 && m; i++) {
    if (m.ephemeralMessage?.message) m = m.ephemeralMessage.message;
    else if (m.viewOnceMessage?.message) m = m.viewOnceMessage.message;
    else if (m.viewOnceMessageV2?.message) m = m.viewOnceMessageV2.message;
    else break;
  }
  return m;
}

module.exports = {
  isEnabled: () => Boolean(database.getGlobalSetting('savestatus_enabled', false)),
  setEnabled: (v) => database.setGlobalSetting('savestatus_enabled', Boolean(v)),
  contextOf: (msg) => msg?.message?.extendedTextMessage?.contextInfo || null,
  unwrap,
  findRecent: (id) => recentStatuses.find((s) => s.id === id) || null,
  authorJids: () => [],
  ownerJids: () => (config.ownerNumber || []).map((n) => `${n}@s.whatsapp.net`),
  statusHeaders: () => ({}),
  saveStatusContent: async () => false,
};
