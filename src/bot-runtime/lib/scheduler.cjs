const fs = require('fs');
const path = require('path');
const moment = require('moment-timezone');
const sessionContext = require('./sessionContext.cjs');

const DEFAULT_TZ = process.env.TZ || 'Asia/Karachi';
const MAX_JOBS = 25;

function fileFor(number) {
  return path.join(sessionContext.dbDir(), `schedule_${String(number || sessionContext.sessionId()).replace(/\W/g, '')}.json`);
}

function readStore(number) {
  try {
    const f = fileFor(number);
    if (fs.existsSync(f)) return JSON.parse(fs.readFileSync(f, 'utf8') || '{}');
  } catch {}
  return { tz: DEFAULT_TZ, jobs: [], history: [] };
}

function writeStore(number, store) {
  try {
    const f = fileFor(number);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, JSON.stringify(store, null, 2));
  } catch {}
}

function getTz(number) {
  return readStore(number).tz || DEFAULT_TZ;
}

function validTz(tz) {
  try {
    return Boolean(tz && moment.tz.zone(String(tz)));
  } catch {
    return false;
  }
}

function setTz(number, tz) {
  if (!validTz(tz)) throw new Error(`Invalid timezone: ${tz}`);
  const store = readStore(number);
  store.tz = String(tz);
  writeStore(number, store);
  return store.tz;
}

function fmt(ts, tz = DEFAULT_TZ) {
  try {
    return moment(ts).tz(tz || DEFAULT_TZ).format('YYYY-MM-DD HH:mm');
  } catch {
    return new Date(ts).toISOString().slice(0, 16).replace('T', ' ');
  }
}

function parts(ts, tz = DEFAULT_TZ) {
  const m = moment(ts).tz(tz || DEFAULT_TZ);
  return {
    year: m.year(),
    month: m.month() + 1,
    day: m.date(),
    hour: m.hour(),
    minute: m.minute(),
  };
}

function parseWhen(tokens, tz = DEFAULT_TZ) {
  if (!Array.isArray(tokens) || !tokens.length) return { error: 'Specify time (e.g. 10m, 2h, 20:00).' };
  const first = String(tokens[0] || '').trim().toLowerCase();
  let repeat = null;
  let rep = 0;
  let used = 1;

  if (first === 'daily' || first === 'every') {
    repeat = first === 'daily' ? 'daily' : String(tokens[1] || 'daily');
    rep = 86400000;
    used = first === 'daily' ? 1 : 2;
  }

  const timeTok = String(tokens[used - 1] === 'daily' || first === 'every' ? tokens[used] || '09:00' : first).toLowerCase();
  const relMatch = timeTok.match(/^(\d+)(s|m|h|d)$/);
  if (relMatch) {
    const val = Number(relMatch[1]);
    const mult = relMatch[2] === 's' ? 1000 : relMatch[2] === 'm' ? 60000 : relMatch[2] === 'h' ? 3600000 : 86400000;
    return { at: Date.now() + val * mult, repeat, rep, used };
  }

  const hm = timeTok.match(/^(\d{1,2}):(\d{2})$/);
  if (hm) {
    const m = moment.tz(tz || DEFAULT_TZ).hour(Number(hm[1])).minute(Number(hm[2])).second(0);
    if (m.valueOf() <= Date.now()) m.add(1, 'day');
    return { at: m.valueOf(), repeat, rep, used };
  }

  const dt = moment.tz(timeTok, tz || DEFAULT_TZ);
  if (dt.isValid()) {
    return { at: dt.valueOf(), repeat, rep, used };
  }

  return { error: 'Invalid time format. Examples: 10m, 2h, 20:00, daily 09:00' };
}

function list(number) {
  return readStore(number).jobs || [];
}

function history(number) {
  return readStore(number).history || [];
}

function add(number, jobData) {
  const store = readStore(number);
  if (store.jobs.length >= MAX_JOBS) {
    throw new Error(`Maximum ${MAX_JOBS} scheduled jobs reached.`);
  }
  const id = Math.random().toString(36).slice(2, 7);
  const job = {
    id,
    createdAt: Date.now(),
    ...jobData,
  };
  store.jobs.push(job);
  writeStore(number, store);
  return job;
}

function remove(number, id) {
  const store = readStore(number);
  const before = store.jobs.length;
  store.jobs = store.jobs.filter((j) => j.id !== id);
  writeStore(number, store);
  return store.jobs.length < before;
}

module.exports = {
  DEFAULT_TZ,
  MAX_JOBS,
  getTz,
  setTz,
  validTz,
  fmt,
  parts,
  parseWhen,
  list,
  history,
  add,
  remove,
};
