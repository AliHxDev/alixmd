const fs = require('fs');
const path = require('path');
const sessionContext = require('./lib/sessionContext.cjs');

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
let externalBridge = null;

function normalizeSessionScopeId(sessionOverride) {
  try {
    const raw = String(sessionOverride || sessionContext.sessionId() || 'primary').trim();
    const digits = raw.split('@')[0].split(':')[0].replace(/\D/g, '');
    return digits || raw || 'primary';
  } catch {
    return 'primary';
  }
}

function scopedGroupKey(groupId, sessionOverride) {
  const g = String(groupId || '').trim();
  if (!g) return '';
  if (g.includes('::')) return g;
  return `${normalizeSessionScopeId(sessionOverride)}::${g}`;
}

function setExternalBridge(bridge) {
  externalBridge = bridge;
  if (externalBridge && typeof externalBridge.load === 'function') {
    try {
      const raw = externalBridge.load();
      if (raw && typeof raw === 'string') {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          const db = ensureStore();
          db.groups = { ...(parsed.groups || {}), ...(db.groups || {}) };
          db.chats = { ...(parsed.chats || {}), ...(db.chats || {}) };
          db.warnings = { ...(parsed.warnings || {}), ...(db.warnings || {}) };
          db.global = { ...(parsed.global || {}), ...(db.global || {}) };
          db.sudo = Array.from(new Set([...(Array.isArray(parsed.sudo) ? parsed.sudo : []), ...(db.sudo || [])]));
          persist();
        }
      }
    } catch {}
  }
}

function ensureStore() {
  if (cache) return cache;
  try {
    if (fs.existsSync(DB_FILE)) {
      cache = JSON.parse(fs.readFileSync(DB_FILE, 'utf8') || '{}');
    }
  } catch {
    cache = null;
  }
  if ((!cache || typeof cache !== 'object' || Object.keys(cache.groups || {}).length === 0) && externalBridge && typeof externalBridge.load === 'function') {
    try {
      const raw = externalBridge.load();
      if (raw && typeof raw === 'string') {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          cache = parsed;
        }
      }
    } catch {}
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
    const serialized = JSON.stringify(cache, null, 2);
    fs.writeFileSync(DB_FILE, serialized);
    if (externalBridge && typeof externalBridge.save === 'function') {
      externalBridge.save(JSON.stringify(cache));
    }
  } catch {}
}

function getGroupSettings(groupId, sessionOverride) {
  const db = ensureStore();
  const key = scopedGroupKey(groupId, sessionOverride);
  if (!key) return { ...DEFAULT_GROUP };
  if (!db.groups[key]) return { ...DEFAULT_GROUP };
  return { ...DEFAULT_GROUP, ...db.groups[key] };
}

function updateGroupSettings(groupId, patch, sessionOverride) {
  const db = ensureStore();
  const key = scopedGroupKey(groupId, sessionOverride);
  if (!key) return { ...DEFAULT_GROUP };
  db.groups[key] = { ...DEFAULT_GROUP, ...(db.groups[key] || {}), ...(patch || {}) };
  persist();
  return db.groups[key];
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

function warnKey(groupId, userId, sessionOverride) {
  const cleanUser = String(userId || '').split('@')[0].split(':')[0];
  const gKey = scopedGroupKey(groupId, sessionOverride) || String(groupId || '');
  return `${gKey}::${cleanUser}`;
}

function getWarnings(groupId, userId, sessionOverride) {
  const db = ensureStore();
  const k = warnKey(groupId, userId, sessionOverride);
  return db.warnings[k] || { count: 0, reasons: [] };
}

function addWarning(groupId, userId, reason = '', sessionOverride) {
  const db = ensureStore();
  const k = warnKey(groupId, userId, sessionOverride);
  const current = db.warnings[k] || { count: 0, reasons: [] };
  current.count += 1;
  if (reason) current.reasons.push({ reason, at: Date.now() });
  db.warnings[k] = current;
  persist();
  return current;
}

function clearWarnings(groupId, userId, sessionOverride) {
  const db = ensureStore();
  const k = warnKey(groupId, userId, sessionOverride);
  delete db.warnings[k];
  persist();
  return true;
}

module.exports = {
  setExternalBridge,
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
