/**
 * Date & time tools (offline, Intl based). Dates: 2026-12-25 or 25-12-2026
 */
const { make, nums } = require('../../utils/mini');
const sched = require('../../lib/scheduler');
const sc = require('../../lib/sessionContext');

const DAY = 86400000;
const CITIES = { karachi: 'Asia/Karachi', lahore: 'Asia/Karachi', islamabad: 'Asia/Karachi', pakistan: 'Asia/Karachi', delhi: 'Asia/Kolkata', mumbai: 'Asia/Kolkata', india: 'Asia/Kolkata', dhaka: 'Asia/Dhaka', dubai: 'Asia/Dubai', riyadh: 'Asia/Riyadh', makkah: 'Asia/Riyadh', mecca: 'Asia/Riyadh', madinah: 'Asia/Riyadh', doha: 'Asia/Qatar', istanbul: 'Europe/Istanbul', cairo: 'Africa/Cairo', london: 'Europe/London', paris: 'Europe/Paris', berlin: 'Europe/Berlin', moscow: 'Europe/Moscow', tokyo: 'Asia/Tokyo', beijing: 'Asia/Shanghai', singapore: 'Asia/Singapore', sydney: 'Australia/Sydney', newyork: 'America/New_York', chicago: 'America/Chicago', losangeles: 'America/Los_Angeles', toronto: 'America/Toronto', utc: 'UTC' };
const WORLD = ['karachi', 'dubai', 'riyadh', 'istanbul', 'london', 'newyork', 'losangeles', 'tokyo', 'sydney'];
const WD = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MN = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

const tzOf = (s) => { const k = String(s || '').toLowerCase().replace(/[\s_-]/g, ''); const z = CITIES[k] || s; if (!sched.validTz(z)) throw new Error('Unknown city/zone. Try karachi, dubai, london, newyork or a name like Asia/Tokyo.'); return z; };
const myTz = () => { try { return sched.getTz(sc.current()?.number); } catch { return sched.DEFAULT_TZ; } };
const z2 = (n) => String(n).padStart(2, '0');
const stamp = (ms, tz) => { const p = sched.parts(ms, tz); return `${WD[p.dow].slice(0, 3)} ${z2(p.d)}-${z2(p.mo)}-${p.y} ${z2(p.h)}:${z2(p.mi)}`; };
const parseDate = (s) => {
  const t = String(s || '').trim();
  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(t); let y, mo, d;
  if (m) [y, mo, d] = [+m[1], +m[2], +m[3]];
  else if ((m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(t))) [d, mo, y] = [+m[1], +m[2], +m[3]];
  else throw new Error('Date like 2026-12-25 or 25-12-2026');
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) throw new Error('That date does not exist.');
  return dt;
};
const todayUtcDate = () => { const p = sched.parts(Date.now(), myTz()); return new Date(Date.UTC(p.y, p.mo - 1, p.d)); };
const ymd = (dt) => `${dt.getUTCFullYear()}-${z2(dt.getUTCMonth() + 1)}-${z2(dt.getUTCDate())}`;
const isLeap = (y) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
const doy = (dt) => Math.round((dt - Date.UTC(dt.getUTCFullYear(), 0, 0)) / DAY);
const isoWeek = (dt) => { const d = new Date(dt); d.setUTCDate(d.getUTCDate() + 4 - (d.getUTCDay() || 7)); return Math.ceil(((d - Date.UTC(d.getUTCFullYear(), 0, 1)) / DAY + 1) / 7); };
const ZOD = [['Capricorn ♑', 12, 22], ['Aquarius ♒', 1, 20], ['Pisces ♓', 2, 19], ['Aries ♈', 3, 21], ['Taurus ♉', 4, 20], ['Gemini ♊', 5, 21], ['Cancer ♋', 6, 21], ['Leo ♌', 7, 23], ['Virgo ♍', 8, 23], ['Libra ♎', 9, 23], ['Scorpio ♏', 10, 23], ['Sagittarius ♐', 11, 22]];
const zodiac = (mo, d) => { let r = ZOD[0][0]; for (const [n, m, dd] of ZOD) if (mo > m || (mo === m && d >= dd)) r = n; return r; };
const CHINESE = ['Monkey 🐒', 'Rooster 🐓', 'Dog 🐕', 'Pig 🐖', 'Rat 🐀', 'Ox 🐂', 'Tiger 🐅', 'Rabbit 🐇', 'Dragon 🐉', 'Snake 🐍', 'Horse 🐎', 'Goat 🐐'];
const STONES = ['Garnet', 'Amethyst', 'Aquamarine', 'Diamond', 'Emerald', 'Pearl', 'Ruby', 'Peridot', 'Sapphire', 'Opal', 'Topaz', 'Turquoise'];
const addDays = (dt, n) => new Date(dt.getTime() + n * DAY);
const fmtD = (dt) => `${WD[dt.getUTCDay()]}, ${dt.getUTCDate()} ${MN[dt.getUTCMonth()]} ${dt.getUTCFullYear()}`;

module.exports = make('timetools', [
  { n: 'timein', a: ['citytime'], d: 'Current time in a city or zone', u: '<city>', need: true, ex: 'dubai', run: ({ text }) => { const z = tzOf(text); return `🕒 *${z}*\n${stamp(Date.now(), z)}`; } },
  { n: 'citiesclock', a: ['worldclock'], d: 'Time in big cities', ex: '', run: () => '🌍 *World clock*\n\n' + WORLD.map((c) => `${c.padEnd(12)} ${stamp(Date.now(), CITIES[c]).slice(4)}`).join('\n') },
  { n: 'todayinfo', d: 'Today: date, week, day of year', ex: '', run: () => { const t = todayUtcDate(); return `📅 ${fmtD(t)}\nWeek ${isoWeek(t)} · Day ${doy(t)} of ${isLeap(t.getUTCFullYear()) ? 366 : 365}\n🕒 ${stamp(Date.now(), myTz())} (${myTz()})`; } },
  { n: 'daysto', a: ['daysuntil'], d: 'Days until a date', u: '<date>', need: true, ex: '2099-01-01', run: ({ text }) => { const t = parseDate(text.split(' ')[0]); const n = Math.round((t - todayUtcDate()) / DAY); return n === 0 ? '🎉 That is today!' : n > 0 ? `⏳ ${n} day${n === 1 ? '' : 's'} until ${fmtD(t)} (${Math.floor(n / 7)} weeks ${n % 7} days)` : `⌛ ${-n} day${n === -1 ? '' : 's'} since ${fmtD(t)}`; } },
  { n: 'daysbetween', d: 'Days between two dates', u: '<date1> <date2>', need: true, ex: '2026-01-01 2026-12-31', run: ({ args }) => { if (args.length < 2) throw new Error('Use: .daysbetween 2026-01-01 2026-12-31'); const n = Math.round(Math.abs(parseDate(args[1]) - parseDate(args[0])) / DAY); return `📆 ${n} days (${Math.floor(n / 7)} weeks ${n % 7} days)`; } },
  { n: 'weekdayof', a: ['dayof'], d: 'Which weekday is a date?', u: '<date>', need: true, ex: '2026-12-25', run: ({ text }) => `📅 ${fmtD(parseDate(text.split(' ')[0]))}` },
  { n: 'dayofyear', d: 'Day number of the year', u: '[date]', ex: '2026-12-31', run: ({ args }) => { const t = args[0] ? parseDate(args[0]) : todayUtcDate(); return `📅 Day ${doy(t)} of ${isLeap(t.getUTCFullYear()) ? 366 : 365}`; } },
  { n: 'weeknumber', d: 'ISO week number', u: '[date]', ex: '2026-12-31', run: ({ args }) => `🗓️ Week ${isoWeek(args[0] ? parseDate(args[0]) : todayUtcDate())}` },
  { n: 'isleap', a: ['leapyear'], d: 'Is it a leap year?', u: '<year>', need: true, ex: '2028', run: ({ text }) => { const y = nums(text)[0]; return isLeap(y) ? `✅ ${y} is a leap year` : `❌ ${y} is not a leap year`; } },
  { n: 'adddays', d: 'Date after N days: days then optional date', u: '<days> [date]', need: true, ex: '30 2026-01-01', run: ({ args }) => { const n = parseInt(args[0], 10); if (!Number.isInteger(n) || Math.abs(n) > 100000) throw new Error('Use: .adddays 30 [date]'); const t = addDays(args[1] ? parseDate(args[1]) : todayUtcDate(), n); return `📅 ${fmtD(t)} (${ymd(t)})`; } },
  { n: 'addweeks', d: 'Date after N weeks', u: '<weeks> [date]', need: true, ex: '2 2026-01-01', run: ({ args }) => { const n = parseInt(args[0], 10); if (!Number.isInteger(n) || Math.abs(n) > 10000) throw new Error('Use: .addweeks 2 [date]'); const t = addDays(args[1] ? parseDate(args[1]) : todayUtcDate(), n * 7); return `📅 ${fmtD(t)} (${ymd(t)})`; } },
  { n: 'unixnow', a: ['timestamp'], d: 'Current Unix timestamp', ex: '', run: () => `⏱️ ${Math.floor(Date.now() / 1000)}\n(${Date.now()} ms)` },
  { n: 'fromunix', d: 'Unix timestamp → date', u: '<seconds>', need: true, ex: '1700000000', run: ({ text }) => { let n = nums(text)[0]; if (n > 1e11) n /= 1000; return `📅 ${stamp(n * 1000, myTz())} (${myTz()})\nUTC: ${new Date(n * 1000).toISOString()}`; } },
  { n: 'tounix', d: 'Date and time → Unix timestamp (UTC): date [HH:MM]', u: '<date> [HH:MM]', need: true, ex: '2026-12-25 10:00', run: ({ args }) => { const d = parseDate(args[0]); const [h, m] = (args[1] || '00:00').split(':').map(Number); return String(Math.floor((d.getTime() + (h || 0) * 3600000 + (m || 0) * 60000) / 1000)); } },
  { n: 'hijritoday',  d: 'Today in the Hijri calendar', ex: '', run: () => `🌙 ${new Intl.DateTimeFormat('en-u-ca-islamic-umalqura', { dateStyle: 'full', timeZone: myTz() }).format(new Date())}\n(may differ by a day from moon sighting)` },
  { n: 'tohijri', d: 'Gregorian date → Hijri', u: '<date>', need: true, ex: '2026-12-25', run: ({ text }) => `🌙 ${new Intl.DateTimeFormat('en-u-ca-islamic-umalqura', { dateStyle: 'full', timeZone: 'UTC' }).format(parseDate(text.split(' ')[0]))}` },
  { n: 'calendar', a: ['cal'], d: 'Month calendar: [month] [year]', u: '[month] [year]', ex: '12 2026', run: ({ args }) => { const t = todayUtcDate(); const mo = Math.min(Math.max(parseInt(args[0], 10) || t.getUTCMonth() + 1, 1), 12); const y = parseInt(args[1], 10) || t.getUTCFullYear(); const first = new Date(Date.UTC(y, mo - 1, 1)).getUTCDay(); const len = new Date(Date.UTC(y, mo, 0)).getUTCDate(); let s = `📅 *${MN[mo - 1]} ${y}*\n\`\`\`\nSu Mo Tu We Th Fr Sa\n` + '   '.repeat(first); for (let d = 1; d <= len; d++) { s += String(d).padStart(2) + ((first + d) % 7 === 0 ? '\n' : ' '); } return s.trimEnd() + '\n```'; } },
  { n: 'birthzodiac', a: ['starsign'], d: 'Zodiac sign of a birth date', u: '<date>', need: true, ex: '2000-08-15', run: ({ text }) => { const t = parseDate(text.split(' ')[0]); return `✨ ${zodiac(t.getUTCMonth() + 1, t.getUTCDate())}`; } },
  { n: 'chineseyear', d: 'Chinese zodiac animal of a year', u: '<year>', need: true, ex: '2000', run: ({ text }) => { const y = nums(text)[0]; return `🐉 ${y}: ${CHINESE[((y % 12) + 12) % 12]}`; } },
  { n: 'birthstone', d: 'Birthstone of a month (1-12)', u: '<month>', need: true, ex: '8', run: ({ text }) => { const m = nums(text)[0]; if (!(m >= 1 && m <= 12)) throw new Error('Month 1-12.'); return `💎 ${MN[m - 1]}: ${STONES[m - 1]}`; } },
  { n: 'season', d: 'Season of a month in the northern hemisphere (1-12)', u: '<month>', need: true, ex: '7', run: ({ text }) => { const m = nums(text)[0]; if (!(m >= 1 && m <= 12)) throw new Error('Month 1-12.'); return ['❄️ Winter', '❄️ Winter', '🌸 Spring', '🌸 Spring', '🌸 Spring', '☀️ Summer', '☀️ Summer', '☀️ Summer', '🍂 Autumn', '🍂 Autumn', '🍂 Autumn', '❄️ Winter'][m - 1]; } },
  { n: 'nextbirthday', d: 'Days until your next birthday', u: '<birth date>', need: true, ex: '2000-08-15', run: ({ text }) => { const b = parseDate(text.split(' ')[0]); const t = todayUtcDate(); let n = new Date(Date.UTC(t.getUTCFullYear(), b.getUTCMonth(), b.getUTCDate())); if (n < t) n = new Date(Date.UTC(t.getUTCFullYear() + 1, b.getUTCMonth(), b.getUTCDate())); const left = Math.round((n - t) / DAY); return left === 0 ? '🎂 Happy birthday! It is today!' : `🎂 ${left} day${left === 1 ? '' : 's'} to go (${fmtD(n)}) — turning ${n.getUTCFullYear() - b.getUTCFullYear()}`; } },
  { n: 'lifedays', d: 'How many days you have lived', u: '<birth date>', need: true, ex: '2000-08-15', run: ({ text }) => { const b = parseDate(text.split(' ')[0]); const n = Math.round((todayUtcDate() - b) / DAY); if (n < 0) throw new Error('That date is in the future.'); return `🌱 ${n.toLocaleString('en-US')} days ≈ ${Math.floor(n / 365.25)} years, ${(n * 24).toLocaleString('en-US')} hours`; } },
  { n: 'timediff', d: 'Time difference between two cities', u: '<city1> <city2>', need: true, ex: 'karachi london', run: ({ args }) => { if (args.length < 2) throw new Error('Use: .timediff karachi london'); const [a, b] = [tzOf(args[0]), tzOf(args[1])]; const now = Date.now(); const off = (z) => { const p = sched.parts(now, z); return (Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi) - Math.floor(now / 60000) * 60000) / 3600000; }; const d = off(b) - off(a); return `🕒 ${args[1]} is ${Math.abs(d)} h ${d >= 0 ? 'ahead of' : 'behind'} ${args[0]}\n${args[0]}: ${stamp(now, a).slice(4)}\n${args[1]}: ${stamp(now, b).slice(4)}`; } },
]);
