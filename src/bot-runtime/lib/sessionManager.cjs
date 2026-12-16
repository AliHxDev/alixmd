const path = require('path');
const fs = require('fs');
const sessionContext = require('./sessionContext.cjs');

let liveBridge = null;

function setLiveBridge(bridge) {
  liveBridge = bridge || null;
}

function normalizeNumber(raw) {
  return String(raw || '').split(':')[0].split('@')[0].replace(/\D/g, '');
}

function numbersMatch(a, b) {
  const ca = normalizeNumber(a);
  const cb = normalizeNumber(b);
  if (!ca || !cb) return false;
  if (ca === cb) return true;
  const az = ca.replace(/^0+/, '');
  const bz = cb.replace(/^0+/, '');
  if (az && az === bz) return true;
  if (az.length >= 10 && bz.length >= 10) {
    return az.slice(-10) === bz.slice(-10);
  }
  return false;
}

function isValidNumber(num) {
  const clean = normalizeNumber(num);
  return clean.length >= 7 && clean.length <= 15;
}

const REMOTE_PROXY_SYM = Symbol.for('alix.unifiedRemoteSocketProxy');

function liveSessions() {
  if (liveBridge && typeof liveBridge.getLiveSessions === 'function') {
    return liveBridge.getLiveSessions();
  }
  const cur = sessionContext.current();
  return cur?.sock
    ? [{ number: cur.number, dbDir: sessionContext.dbDir(), sock: cur.sock, getSock: () => cur.sock }]
    : [];
}

function localLiveSessions() {
  if (liveBridge && typeof liveBridge.getLocalLiveSessions === 'function') {
    return liveBridge.getLocalLiveSessions();
  }
  return liveSessions().filter((s) => {
    const sk = typeof s?.getSock === 'function' ? s.getSock() : s?.sock;
    return !(sk && sk[REMOTE_PROXY_SYM] === true);
  });
}

function list() {
  const live = liveSessions();
  const findSockFor = (num) => {
    const clean = normalizeNumber(num);
    const match =
      live.find((s) => normalizeNumber(s?.number || s?.phoneNumber || s?.jid) === clean) ||
      live.find((s) => numbersMatch(s?.number || s?.phoneNumber || s?.jid || s?.sock?.user?.id, clean));
    return match ? (typeof match.getSock === 'function' ? match.getSock() : match.sock) : null;
  };
  const rows =
    liveBridge && typeof liveBridge.listSessions === 'function'
      ? liveBridge.listSessions()
      : live.map((s) => ({ number: s.number, status: 'open', parent: s.parent || null }));
  return (Array.isArray(rows) ? rows : []).map((row) => {
    const existingSock = typeof row?.getSock === 'function' ? row.getSock() : row?.sock;
    const resolvedSock = existingSock || findSockFor(row?.number || row?.phoneNumber || row?.phone);
    if (!resolvedSock) return row;
    return {
      ...row,
      sock: resolvedSock,
      conn: resolvedSock,
      client: resolvedSock,
      getSock: typeof row?.getSock === 'function' ? row.getSock : () => resolvedSock,
    };
  });
}

function localCount() {
  const listRows = list();
  return Math.max(listRows.length, liveSessions().length, 1);
}

function count() {
  return localCount();
}

function getNumbers() {
  return liveSessions()
    .map((s) => normalizeNumber(s?.number || s?.phoneNumber))
    .filter(Boolean);
}

function getSession(number) {
  const clean = normalizeNumber(number);
  if (!clean) return null;
  const all = liveSessions();
  return (
    all.find((s) => normalizeNumber(s?.number || s?.phoneNumber || s?.jid) === clean) ||
    all.find((s) => numbersMatch(s?.number || s?.phoneNumber || s?.jid || s?.sock?.user?.id, clean)) ||
    null
  );
}

function getSocket(number) {
  const found = getSession(number);
  return found ? (typeof found.getSock === 'function' ? found.getSock() : found.sock) : null;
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
  localLiveSessions,
  list,
  localCount,
  count,
  getNumbers,
  getSession,
  getSocket,
  createSession,
  removeSession,
};
