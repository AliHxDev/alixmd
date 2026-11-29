const fs = require('fs');
const path = require('path');
const { AsyncLocalStorage } = require('async_hooks');

const storage = new AsyncLocalStorage();

const DATA_ROOT = process.env.DATA_DIR
  ? path.resolve(process.env.DATA_DIR)
  : path.resolve(process.cwd(), 'data');

let fallbackSession = {
  number: (process.env.OWNER_NUMBER || 'primary').replace(/\D/g, '') || 'primary',
  sessionDir: process.env.SESSION_DIR || path.join(DATA_ROOT, 'session'),
  dbDir: path.join(DATA_ROOT, 'runtime_db'),
  parentNumber: null,
  parentDir: null,
};

function setDefaultSession(ctx) {
  fallbackSession = { ...fallbackSession, ...(ctx || {}) };
}

function current() {
  const store = storage.getStore();
  if (store) return store;
  return {
    ...fallbackSession,
    getSock: store?.getSock,
  };
}

function runWithSession(ctx, fn) {
  const merged = { ...fallbackSession, ...(ctx || {}) };
  if (!merged.dbDir) {
    merged.dbDir = path.join(DATA_ROOT, 'sessions_db', String(merged.number || 'primary'));
  }
  try {
    fs.mkdirSync(merged.dbDir, { recursive: true });
  } catch {}
  return storage.run(merged, fn);
}

function sessionId() {
  return String(current()?.number || 'primary');
}

function sessionDir() {
  return current()?.sessionDir || path.join(DATA_ROOT, 'session');
}

function dbDir() {
  const dir = current()?.dbDir || path.join(DATA_ROOT, 'runtime_db');
  try {
    fs.mkdirSync(dir, { recursive: true });
  } catch {}
  return dir;
}

function dbFile(name) {
  return path.join(dbDir(), String(name || 'data.json'));
}

module.exports = {
  current,
  runWithSession,
  setDefaultSession,
  sessionId,
  sessionDir,
  dbDir,
  dbFile,
};
