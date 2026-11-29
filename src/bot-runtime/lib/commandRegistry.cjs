const database = require('../database.cjs');
const { loadCommands } = require('../utils/commandLoader.cjs');

const DISABLED_KEY = 'command_registry_disabled';

function getDisabledMap() {
  return database.getGlobalSetting(DISABLED_KEY, {}) || {};
}

function list() {
  const cmds = loadCommands();
  const disabled = getDisabledMap();
  const out = [];
  const seen = new Set();
  cmds.forEach((cmd, key) => {
    if (cmd.name !== key || seen.has(cmd.name)) return;
    seen.add(cmd.name);
    const d = disabled[cmd.name] || {};
    out.push({
      name: cmd.name,
      category: String(cmd.category || 'general').toLowerCase(),
      custom: Boolean(cmd.custom),
      disabledAll: Boolean(d.all),
      disabledSessions: Array.isArray(d.sessions) ? d.sessions : [],
    });
  });
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

function setDisabled(name, scope = 'all', disable = true) {
  const clean = String(name || '').toLowerCase().trim();
  const cmds = loadCommands();
  const target = cmds.get(clean);
  if (!target) return { ok: false, error: `Command "${clean}" not found.` };
  const map = getDisabledMap();
  const entry = map[target.name] || { all: false, sessions: [] };
  if (scope === 'all') {
    entry.all = Boolean(disable);
  } else {
    const listS = new Set(entry.sessions || []);
    if (disable) listS.add(String(scope));
    else listS.delete(String(scope));
    entry.sessions = [...listS];
  }
  map[target.name] = entry;
  database.setGlobalSetting(DISABLED_KEY, map);
  return { ok: true, name: target.name };
}

function installCustom() {
  return { ok: false, error: 'Use the Web Admin Panel to install custom JS plugins safely.' };
}

function removeCustom() {
  return { ok: false, error: 'Use the Web Admin Panel to remove custom JS plugins.' };
}

module.exports = {
  list,
  setDisabled,
  installCustom,
  removeCustom,
  commands: loadCommands,
  npmjs: null,
};
