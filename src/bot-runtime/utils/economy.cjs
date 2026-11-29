const fs = require('fs');
const path = require('path');
const sessionContext = require('../lib/sessionContext.cjs');

const MAX_BOMB_BET_TURNS = 15;

function dbPath() {
  return sessionContext.dbFile('economy.json');
}

function readDb() {
  try {
    const f = dbPath();
    if (fs.existsSync(f)) return JSON.parse(fs.readFileSync(f, 'utf8') || '{}');
  } catch {}
  return {};
}

function writeDb(db) {
  try {
    const f = dbPath();
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, JSON.stringify(db, null, 2));
  } catch {}
}

function normalizeUser(userId) {
  return String(userId || '').split('@')[0].split(':')[0];
}

function getUserData(groupId, userId) {
  const db = readDb();
  const gid = String(groupId || 'global');
  const uid = normalizeUser(userId);
  if (!db[gid]) db[gid] = {};
  if (!db[gid][uid]) {
    db[gid][uid] = { wallet: 1000, bank: 0, lastDaily: 0, lastWork: 0, bombBetDay: '', bombBetTurns: 0 };
    writeDb(db);
  }
  return db[gid][uid];
}

function getBalance(groupId, userId) {
  const u = getUserData(groupId, userId);
  return { wallet: u.wallet || 0, bank: u.bank || 0 };
}

function adjustWallet(groupId, userId, delta) {
  const db = readDb();
  const gid = String(groupId || 'global');
  const uid = normalizeUser(userId);
  if (!db[gid]) db[gid] = {};
  if (!db[gid][uid]) db[gid][uid] = { wallet: 1000, bank: 0 };
  db[gid][uid].wallet = Math.max(0, Number(db[gid][uid].wallet || 0) + Number(delta || 0));
  writeDb(db);
  return { ok: true, user: db[gid][uid] };
}

function deductWallet(groupId, userId, amount) {
  const db = readDb();
  const gid = String(groupId || 'global');
  const uid = normalizeUser(userId);
  if (!db[gid]) db[gid] = {};
  if (!db[gid][uid]) db[gid][uid] = { wallet: 1000, bank: 0 };
  const amt = Number(amount || 0);
  if ((db[gid][uid].wallet || 0) < amt) {
    return { ok: false, user: db[gid][uid] };
  }
  db[gid][uid].wallet -= amt;
  writeDb(db);
  return { ok: true, user: db[gid][uid] };
}

function fmtCoins(n) {
  return Number(n || 0).toLocaleString('en-US');
}

function getBombBetTurns(groupId, userId) {
  const db = readDb();
  const gid = String(groupId || 'global');
  const uid = normalizeUser(userId);
  if (!db[gid]) db[gid] = {};
  if (!db[gid][uid]) db[gid][uid] = { wallet: 1000, bank: 0 };
  const today = new Date().toISOString().slice(0, 10);
  if (db[gid][uid].bombBetDay !== today) {
    db[gid][uid].bombBetDay = today;
    db[gid][uid].bombBetTurns = 0;
    writeDb(db);
  }
  const turns = Number(db[gid][uid].bombBetTurns || 0);
  return { turns, remaining: Math.max(0, MAX_BOMB_BET_TURNS - turns), max: MAX_BOMB_BET_TURNS };
}

function consumeBombBetTurn(groupId, userId) {
  const db = readDb();
  const gid = String(groupId || 'global');
  const uid = normalizeUser(userId);
  if (!db[gid]) db[gid] = {};
  if (!db[gid][uid]) db[gid][uid] = { wallet: 1000, bank: 0 };
  const today = new Date().toISOString().slice(0, 10);
  if (db[gid][uid].bombBetDay !== today) {
    db[gid][uid].bombBetDay = today;
    db[gid][uid].bombBetTurns = 0;
  }
  db[gid][uid].bombBetTurns = (Number(db[gid][uid].bombBetTurns) || 0) + 1;
  writeDb(db);
  return db[gid][uid].bombBetTurns;
}

module.exports = {
  MAX_BOMB_BET_TURNS,
  getUserData,
  getBalance,
  adjustWallet,
  deductWallet,
  fmtCoins,
  getBombBetTurns,
  consumeBombBetTurn,
};
