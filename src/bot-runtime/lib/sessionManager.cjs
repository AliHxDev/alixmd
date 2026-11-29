const path = require('path');
const fs = require('fs');
const sessionContext = require('./sessionContext.cjs');

let liveBridge = null;

function setLiveBridge(bridge) {
  liveBridge = bridge || null;
}

function normalizeNumber(raw) {
  return String(raw || '').replace(/\D/g, '');
}

function isValidNumber(num) {
  const clean = normalizeNumber(num);
  return clean.length >= 7 && clean.length <= 15;
}

function liveSessions() {
  if (liveBridge && typeof liveBridge.getLiveSessions === 'function') {
    return liveBridge.getLiveSessions();
  }
  const cur = sessionContext.current();
  return cur?.sock
    ? [{ number: cur.number, dbDir: sessionContext.dbDir(), sock: cur.sock, getSock: () => cur.sock }]
    : [];
}

function list() {
  if (liveBridge && typeof liveBridge.listSessions === 'function') {
    return liveBridge.listSessions();
  }
  return liveSessions().map((s) => ({ number: s.number, status: 'open', parent: s.parent || null }));
}

function localCount() {
  const listRows = list();
  return Math.max(listRows.length, liveSessions().length, 1);
}

function count() {
  return localCount();
}

async function createSession(number, opts = {}) {
  const clean = normalizeNumber(number);
  if (!isValidNumber(clean)) {
    throw new Error('Invalid phone number.');
  }
  if (liveBridge && typeof liveBridge.createSession === 'function') {
    return liveBridge.createSession(clean, opts);
  }
  throw new Error('Pairing service not ready.');
}

async function removeSession(number) {
  const clean = normalizeNumber(number);
  if (liveBridge && typeof liveBridge.removeSession === 'function') {
    return liveBridge.removeSession(clean);
  }
  return false;
}

module.exports = {
  setLiveBridge,
  normalizeNumber,
  isValidNumber,
  liveSessions,
  list,
  localCount,
  count,
  createSession,
  removeSession,
};
