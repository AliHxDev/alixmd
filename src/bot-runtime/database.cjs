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

function countNonDefaultKeys(entry, defaults) {
  if (!entry || typeof entry !== 'object') return 0;
  let count = 0;
  for (const [k, v] of Object.entries(entry)) {
    if (k === '_updatedAt') continue;
    if (k in defaults) {
      if (v !== defaults[k]) count++;
    } else if (v !== undefined && v !== null && v !== '' && v !== false) {
      count++;
    }
  }
  return count;
}

function mergeScopedEntry(current, incoming, defaults) {
  if (!current || typeof current !== 'object') return incoming ? { ...incoming } : undefined;
  if (!incoming || typeof incoming !== 'object') return { ...current };
  const curTs = Number(current._updatedAt || 0);
  const incTs = Number(incoming._updatedAt || 0);
  if (incTs > curTs) {
    return { ...current, ...incoming };
  }
  if (curTs > incTs) {
    return { ...incoming, ...current };
  }
  const incScore = countNonDefaultKeys(incoming, defaults);
  const curScore = countNonDefaultKeys(current, defaults);
  if (incScore > curScore) {
    return { ...current, ...incoming };
  }
  return { ...incoming, ...current };
}

function mergeStoreWithIncoming(target, incoming) {
  if (!incoming || typeof incoming !== 'object') return target;
  target.groups = target.groups && typeof target.groups === 'object' ? target.groups : {};
  target.chats = target.chats && typeof target.chats === 'object' ? target.chats : {};
  target.warnings = target.warnings && typeof target.warnings === 'object' ? target.warnings : {};
  target.global = target.global && typeof target.global === 'object' ? target.global : {};
  target.sudo = Array.isArray(target.sudo) ? target.sudo : [];

  if (incoming.groups && typeof incoming.groups === 'object') {
    for (const [k, v] of Object.entries(incoming.groups)) {
      if (!v || typeof v !== 'object') continue;
      target.groups[k] = mergeScopedEntry(target.groups[k], v, DEFAULT_GROUP);
    }
  }
  if (incoming.chats && typeof incoming.chats === 'object') {
    for (const [k, v] of Object.entries(incoming.chats)) {
      if (!v || typeof v !== 'object') continue;
      target.chats[k] = mergeScopedEntry(target.chats[k], v, DEFAULT_CHAT);
    }
  }
  if (incoming.warnings && typeof incoming.warnings === 'object') {
    for (const [k, v] of Object.entries(incoming.warnings)) {
      if (!v || typeof v !== 'object') continue;
      const cur = target.warnings[k];
      if (!cur || Number(v.count || 0) > Number(cur.count || 0)) {
        target.warnings[k] = v;
      }
    }
  }
  if (incoming.global && typeof incoming.global === 'object') {
    const incTs = Number(incoming.updatedAt || 0);
    const curTs = Number(target.updatedAt || 0);
    target.global =
      incTs > curTs
        ? { ...target.global, ...incoming.global }
        : { ...incoming.global, ...target.global };
  }
  if (Array.isArray(incoming.sudo)) {
    target.sudo = Array.from(new Set([...incoming.sudo, ...target.sudo]));
  }
  if (typeof incoming.updatedAt === 'number') {
    target.updatedAt = Math.max(Number(target.updatedAt || 0), incoming.updatedAt);
  }
  return target;
}

function readBridgePayload() {
  if (!externalBridge || typeof externalBridge.load !== 'function') return null;
  try {
    const raw = externalBridge.load();
    if (raw && typeof raw === 'string') {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') return parsed;
    }
  } catch {}
  return null;
}

function setExternalBridge(bridge) {
  externalBridge = bridge;
  const parsed = readBridgePayload();
  if (parsed) {
    const db = ensureStore();
    mergeStoreWithIncoming(db, parsed);
    persist(false);
  }
}

function reloadFromExternalBridge() {
  const parsed = readBridgePayload();
  if (!parsed) return false;
  const db = ensureStore();
  mergeStoreWithIncoming(db, parsed);
  persist(false);
  return true;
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
  if (!cache || typeof cache !== 'object') {
    cache = { groups: {}, chats: {}, warnings: {}, global: {}, sudo: [] };
  }
  cache.groups = cache.groups || {};
  cache.chats = cache.chats || {};
  cache.warnings = cache.warnings || {};
  cache.global = cache.global || {};
  cache.sudo = Array.isArray(cache.sudo) ? cache.sudo : [];

  const bridgeData = readBridgePayload();
  if (bridgeData) {
    mergeStoreWithIncoming(cache, bridgeData);
  }
  return cache;
}

function persist(fromMutation = false) {
  try {
    if (cache && typeof cache === 'object' && fromMutation) {
      cache.updatedAt = Date.now();
    }
    fs.mkdirSync(path.dirname(DB_FILE), { recursive: true });
    const serialized = JSON.stringify(cache, null, 2);
    fs.writeFileSync(DB_FILE, serialized);
    if (externalBridge && typeof externalBridge.save === 'function') {
      externalBridge.save(JSON.stringify(cache), { fromMutation });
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
  db.groups[key] = {
    ...DEFAULT_GROUP,
    ...(db.groups[key] || {}),
    ...(patch || {}),
    _updatedAt: Date.now(),
  };
  persist(true);
  return db.groups[key];
}

function getChatSettings(chatId) {
  const db = ensureStore();
  if (!db.chats[chatId]) db.chats[chatId] = { ...DEFAULT_CHAT };
  return { ...DEFAULT_CHAT, ...db.chats[chatId] };
}

function updateChatSettings(chatId, patch) {
  const db = ensureStore();
  db.chats[chatId] = {
    ...DEFAULT_CHAT,
    ...(db.chats[chatId] || {}),
    ...(patch || {}),
    _updatedAt: Date.now(),
  };
  persist(true);
  return db.chats[chatId];
}

function getGlobalSetting(key, defaultValue = null) {
  const db = ensureStore();
  return key in db.global ? db.global[key] : defaultValue;
}

function setGlobalSetting(key, value) {
  const db = ensureStore();
  db.global[key] = value;
  persist(true);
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
    persist(true);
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
    persist(true);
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
  persist(true);
  return current;
}

function clearWarnings(groupId, userId, sessionOverride) {
  const db = ensureStore();
  const k = warnKey(groupId, userId, sessionOverride);
  delete db.warnings[k];
  persist(true);
  return true;
}

module.exports = {
  setExternalBridge,
  reloadFromExternalBridge,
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
