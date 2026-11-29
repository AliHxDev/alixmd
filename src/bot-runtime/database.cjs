const fs = require('fs');
const path = require('path');

const DATA_ROOT = process.env.DATA_DIR
  ? path.resolve(process.env.DATA_DIR)
  : path.resolve(process.cwd(), 'data');
const DB_FILE = path.join(DATA_ROOT, 'bot_runtime_db.json');

const DEFAULT_GROUP = {
  antilink: false,
  antilinkAction: 'delete',
  antibadword: false,
  antibadwordAction: 'delete',
  antisticker: false,
  antistickerAction: 'delete',
  antitoxic: false,
  antimention: false,
  antigroupstatus: false,
  antidemote: false,
  antipromote: false,
  welcome: false,
  welcomeMessage: '',
  goodbye: false,
  goodbyeMessage: '',
  chatbot: false,
  mute: false,
  nsfw: false,
  autosticker: false,
};

const DEFAULT_CHAT = {
  chatbot: false,
  afk: false,
  afkReason: '',
};

let cache = null;

function ensureStore() {
  if (cache) return cache;
  try {
    if (fs.existsSync(DB_FILE)) {
      cache = JSON.parse(fs.readFileSync(DB_FILE, 'utf8') || '{}');
    }
  } catch {
    cache = null;
  }
  if (!cache || typeof cache !== 'object') {
    cache = { groups: {}, chats: {}, warnings: {}, global: {}, sudo: [] };
  }
  cache.groups = cache.groups || {};
  cache.chats = cache.chats || {};
  cache.warnings = cache.warnings || {};
  cache.global = cache.global || {};
  cache.sudo = Array.isArray(cache.sudo) ? cache.sudo : [];
  return cache;
}

function persist() {
  try {
    fs.mkdirSync(path.dirname(DB_FILE), { recursive: true });
    fs.writeFileSync(DB_FILE, JSON.stringify(cache, null, 2));
  } catch {}
}

function getGroupSettings(groupId) {
  const db = ensureStore();
  if (!db.groups[groupId]) db.groups[groupId] = { ...DEFAULT_GROUP };
  return { ...DEFAULT_GROUP, ...db.groups[groupId] };
}

function updateGroupSettings(groupId, patch) {
  const db = ensureStore();
  db.groups[groupId] = { ...DEFAULT_GROUP, ...(db.groups[groupId] || {}), ...(patch || {}) };
  persist();
  return db.groups[groupId];
}

function getChatSettings(chatId) {
  const db = ensureStore();
  if (!db.chats[chatId]) db.chats[chatId] = { ...DEFAULT_CHAT };
  return { ...DEFAULT_CHAT, ...db.chats[chatId] };
}

function updateChatSettings(chatId, patch) {
  const db = ensureStore();
  db.chats[chatId] = { ...DEFAULT_CHAT, ...(db.chats[chatId] || {}), ...(patch || {}) };
  persist();
  return db.chats[chatId];
}

function getGlobalSetting(key, defaultValue = null) {
  const db = ensureStore();
  return key in db.global ? db.global[key] : defaultValue;
}

function setGlobalSetting(key, value) {
  const db = ensureStore();
  db.global[key] = value;
  persist();
  return value;
}

function getSudoUsers() {
  const db = ensureStore();
  return [...db.sudo];
}

function addSudoUser(jid) {
  const db = ensureStore();
  const clean = String(jid || '').split('@')[0].split(':')[0].replace(/\D/g, '');
  if (clean && !db.sudo.includes(clean)) {
    db.sudo.push(clean);
    persist();
    return true;
  }
  return false;
}

function removeSudoUser(jid) {
  const db = ensureStore();
  const clean = String(jid || '').split('@')[0].split(':')[0].replace(/\D/g, '');
  const before = db.sudo.length;
  db.sudo = db.sudo.filter((n) => n !== clean);
  if (db.sudo.length !== before) {
    persist();
    return true;
  }
  return false;
}

function warnKey(groupId, userId) {
  const cleanUser = String(userId || '').split('@')[0].split(':')[0];
  return `${groupId}::${cleanUser}`;
}

function getWarnings(groupId, userId) {
  const db = ensureStore();
  const k = warnKey(groupId, userId);
  return db.warnings[k] || { count: 0, reasons: [] };
}

function addWarning(groupId, userId, reason = '') {
  const db = ensureStore();
  const k = warnKey(groupId, userId);
  const current = db.warnings[k] || { count: 0, reasons: [] };
  current.count += 1;
  if (reason) current.reasons.push({ reason, at: Date.now() });
  db.warnings[k] = current;
  persist();
  return current;
}

function clearWarnings(groupId, userId) {
  const db = ensureStore();
  const k = warnKey(groupId, userId);
  delete db.warnings[k];
  persist();
  return true;
}

module.exports = {
  getGroupSettings,
  updateGroupSettings,
  getChatSettings,
  updateChatSettings,
  getGlobalSetting,
  setGlobalSetting,
  getSudoUsers,
  addSudoUser,
  removeSudoUser,
  getWarnings,
  addWarning,
  clearWarnings,
};
