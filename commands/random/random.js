/**
 * Random generators (offline)
 */
const crypto = require('crypto');
const { make, pick, nums } = require('../../utils/mini');

const int = (a, b) => a + crypto.randomInt(0, b - a + 1);
const COLORS = ['Red', 'Orange', 'Yellow', 'Green', 'Blue', 'Indigo', 'Violet', 'Pink', 'Teal', 'Maroon', 'Navy', 'Gold', 'Silver', 'Brown', 'Black', 'White', 'Turquoise', 'Lavender', 'Crimson', 'Olive'];
const ANIMALS = ['Lion', 'Tiger', 'Elephant', 'Giraffe', 'Zebra', 'Panda', 'Koala', 'Kangaroo', 'Dolphin', 'Penguin', 'Eagle', 'Owl', 'Fox', 'Wolf', 'Bear', 'Rabbit', 'Camel', 'Horse', 'Leopard', 'Cheetah', 'Monkey', 'Turtle', 'Peacock', 'Parrot'];
const FRUITS = ['Mango', 'Apple', 'Banana', 'Orange', 'Grapes', 'Pomegranate', 'Guava', 'Papaya', 'Watermelon', 'Melon', 'Peach', 'Pear', 'Plum', 'Lychee', 'Cherry', 'Kiwi', 'Pineapple', 'Strawberry', 'Dates', 'Figs'];
const COUNTRIES = ['Pakistan', 'India', 'Turkey', 'Egypt', 'Japan', 'Brazil', 'Canada', 'Germany', 'France', 'Italy', 'Spain', 'Morocco', 'Kenya', 'Malaysia', 'Indonesia', 'Saudi Arabia', 'Australia', 'Argentina', 'Norway', 'Mexico', 'Nigeria', 'Thailand'];
const FOODS = ['Biryani', 'Pizza', 'Burger', 'Karahi', 'Pasta', 'Sushi', 'Shawarma', 'Nihari', 'Haleem', 'Tacos', 'Pulao', 'Samosa', 'Paratha', 'Noodles', 'Kebab', 'Fries', 'Daal Chawal', 'Sandwich', 'Soup', 'Salad'];
const FIRST = ['Ali', 'Ahmed', 'Hassan', 'Usman', 'Bilal', 'Hamza', 'Zain', 'Omar', 'Ayesha', 'Fatima', 'Sana', 'Hira', 'Maryam', 'Zara', 'Noor', 'Iqra', 'Sara', 'Amna', 'Khadija', 'Laiba'];
const LAST = ['Khan', 'Malik', 'Sheikh', 'Butt', 'Chaudhry', 'Qureshi', 'Siddiqui', 'Raza', 'Abbasi', 'Mirza', 'Ansari', 'Baig', 'Shah', 'Rana', 'Iqbal'];
const EMOJI = ['😀', '😂', '😍', '😎', '🥳', '🤔', '😴', '🤩', '😇', '🤯', '🥶', '🔥', '🌟', '🍕', '🚀', '🎉', '💎', '🌈', '🦄', '🐱', '🐶', '🌸', '⚡', '🎯'];
const ADJ = ['Brave', 'Clever', 'Swift', 'Silent', 'Golden', 'Mighty', 'Lucky', 'Wild', 'Bright', 'Shadow', 'Royal', 'Frozen', 'Fiery', 'Cosmic', 'Crazy'];
const NOUN = ['Falcon', 'Dragon', 'Wizard', 'Ninja', 'Hunter', 'Knight', 'Phoenix', 'Raven', 'Tiger', 'Storm', 'Comet', 'Rider', 'Legend', 'Pilot', 'Samurai'];
const LET = 'abcdefghijklmnopqrstuvwxyz';

const dice = (sides) => ({ run: ({ args }) => { const n = Math.min(Math.max(parseInt(args[0], 10) || 1, 1), 20); const r = Array.from({ length: n }, () => int(1, sides)); return `🎲 d${sides} × ${n}: ${r.join(', ')}${n > 1 ? `\nTotal: ${r.reduce((a, b) => a + b, 0)}` : ''}`; } });

module.exports = make('random', [
  { n: 'randomint', a: ['rnd', 'randomnumber'], d: 'Random number between min and max', u: '[min] [max]', ex: '1 100', run: ({ args }) => { let [a, b] = [parseInt(args[0], 10), parseInt(args[1], 10)]; if (Number.isNaN(a)) { a = 1; b = 100; } else if (Number.isNaN(b)) { b = a; a = 1; } if (a > b) [a, b] = [b, a]; return `🎲 ${int(a, b)}`; } },
  { n: 'd4', d: 'Roll d4 dice', u: '[count]', ex: '2', ...dice(4) },
  { n: 'd6', a: ['dice6'], d: 'Roll d6 dice', u: '[count]', ex: '2', ...dice(6) },
  { n: 'd8', d: 'Roll d8 dice', u: '[count]', ex: '2', ...dice(8) },
  { n: 'd10', d: 'Roll d10 dice', u: '[count]', ex: '2', ...dice(10) },
  { n: 'd12', d: 'Roll d12 dice', u: '[count]', ex: '2', ...dice(12) },
  { n: 'd20', d: 'Roll d20 dice', u: '[count]', ex: '2', ...dice(20) },
  { n: 'd100', d: 'Roll a d100', u: '[count]', ex: '1', ...dice(100) },
  { n: 'rolldice', a: ['rolldie'], d: 'Roll dice like 2d6', u: '<NdM>', ex: '3d8', run: ({ args }) => { const m = /^(\d{1,2})d(\d{1,3})$/i.exec(args[0] || ''); if (!m || +m[1] < 1 || +m[2] < 2) throw new Error('Use: .rolldice 2d6'); const r = Array.from({ length: +m[1] }, () => int(1, +m[2])); return `🎲 ${args[0]}: ${r.join(' + ')} = *${r.reduce((a, b) => a + b, 0)}*`; } },
  { n: 'flipcoins', d: 'Flip several coins (max 20)', u: '[count]', ex: '5', run: ({ args }) => { const n = Math.min(Math.max(parseInt(args[0], 10) || 1, 1), 20); const r = Array.from({ length: n }, () => (int(0, 1) ? 'H' : 'T')); return `🪙 ${r.join(' ')}\nHeads: ${r.filter((x) => x === 'H').length}  Tails: ${r.filter((x) => x === 'T').length}`; } },
  { n: 'lottery', d: 'Lottery numbers: how many, max number', u: '[count] [max]', ex: '6 49', run: ({ args }) => { const c = Math.min(Math.max(parseInt(args[0], 10) || 6, 1), 20); const m = Math.min(Math.max(parseInt(args[1], 10) || 49, c), 1000); const s = new Set(); while (s.size < c) s.add(int(1, m)); return `🎰 ${[...s].sort((a, b) => a - b).join(' - ')}`; } },
  { n: 'randcolor', a: ['randomcolor'], d: 'Random colour with hex code', ex: '', run: () => { const h = crypto.randomBytes(3).toString('hex').toUpperCase(); const [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)); return `🎨 #${h}\nrgb(${r}, ${g}, ${b})`; } },
  { n: 'colorname', d: 'A random colour name', ex: '', run: () => `🎨 ${pick(COLORS)}` },
  { n: 'randanimal',  d: 'A random animal', ex: '', run: () => `🐾 ${pick(ANIMALS)}` },
  { n: 'randfruit', a: ['fruit'], d: 'A random fruit', ex: '', run: () => `🍎 ${pick(FRUITS)}` },
  { n: 'randcountry', a: ['country2'], d: 'A random country', ex: '', run: () => `🌍 ${pick(COUNTRIES)}` },
  { n: 'randfood', a: ['whattoeat'], d: 'What should I eat?', ex: '', run: () => `🍽️ ${pick(FOODS)}` },
  { n: 'randname', a: ['randomname'], d: 'A random full name', ex: '', run: () => `👤 ${pick(FIRST)} ${pick(LAST)}` },
  { n: 'randnick', a: ['nickgen'], d: 'A cool nickname', ex: '', run: () => `✨ ${pick(ADJ)}${pick(NOUN)}${int(1, 99)}` },
  { n: 'randemoji',  d: 'Random emojis', u: '[count]', ex: '5', run: ({ args }) => Array.from({ length: Math.min(Math.max(parseInt(args[0], 10) || 1, 1), 30) }, () => pick(EMOJI)).join(' ') },
  { n: 'randletter', d: 'Random letters', u: '[count]', ex: '5', run: ({ args }) => Array.from({ length: Math.min(Math.max(parseInt(args[0], 10) || 1, 1), 40) }, () => pick([...LET.toUpperCase()])).join(' ') },
  { n: 'randpin', d: 'Random numeric PIN (4-12 digits)', u: '[digits]', ex: '6', run: ({ args }) => Array.from({ length: Math.min(Math.max(parseInt(args[0], 10) || 4, 4), 12) }, () => int(0, 9)).join('') },
  { n: 'randpass',  d: 'Strong random password (8-64 characters)', u: '[length]', ex: '16', run: ({ args }) => { const n = Math.min(Math.max(parseInt(args[0], 10) || 16, 8), 64); const set = 'abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789!@#$%&*?'; return `🔐 ${Array.from({ length: n }, () => set[crypto.randomInt(0, set.length)]).join('')}`; } },
  { n: 'randphone', d: 'A fake test phone number (not real)', ex: '', run: () => `📞 +92 3${int(0, 4)}${int(0, 9)} ${int(1000000, 9999999)}\n(for tests only)` },
  { n: 'randdate', d: 'A random date in the last 10 years', ex: '', run: () => { const d = new Date(Date.now() - int(0, 3650) * 86400000); return `📅 ${d.toISOString().slice(0, 10)}`; } },
  { n: 'shufflelist', d: 'Shuffle a list (comma separated)', u: '<a, b, c>', need: true, ex: 'a, b, c, d', run: ({ text }) => { const l = text.split(',').map((s) => s.trim()).filter(Boolean); if (l.length < 2) throw new Error('Give at least two items.'); for (let i = l.length - 1; i > 0; i--) { const j = int(0, i); [l[i], l[j]] = [l[j], l[i]]; } return l.map((x, i) => `${i + 1}. ${x}`).join('\n'); } },
  { n: 'teams', a: ['maketeams'], d: 'Split names into teams: number of teams then names', u: '<teams> <name1, name2, …>', need: true, ex: '2 ali, sara, hamza, noor', run: ({ text }) => { const m = /^(\d+)\s+(.+)$/s.exec(text); if (!m) throw new Error('Use: .teams 2 ali, sara, hamza, noor'); const k = Math.min(+m[1], 10); const l = m[2].split(',').map((s) => s.trim()).filter(Boolean); if (k < 2 || l.length < k) throw new Error('Need at least 2 teams and enough names.'); for (let i = l.length - 1; i > 0; i--) { const j = int(0, i); [l[i], l[j]] = [l[j], l[i]]; } const t = Array.from({ length: k }, () => []); l.forEach((x, i) => t[i % k].push(x)); return t.map((x, i) => `*Team ${i + 1}*: ${x.join(', ')}`).join('\n'); } },
  { n: 'yesorno', a: ['yn'], d: 'A random yes or no', ex: '', run: () => (int(0, 1) ? '✅ Yes' : '❌ No') },
  { n: 'ratethis', a: ['rateit'], d: 'Rate anything from 0 to 10', u: '<thing>', need: true, ex: 'my idea', run: ({ text }) => { const r = int(0, 10); return `⭐ ${text}: *${r}/10* ${'★'.repeat(r)}${'☆'.repeat(10 - r)}`; } },
  { n: 'percentluck', a: ['luck'], d: 'Your luck today', ex: '', run: () => { const p = int(0, 100); return `🍀 Luck today: *${p}%*`; } },
  { n: 'magicnumber', d: 'Pick a number between 1 and N: tells a random one', u: '[N]', ex: '10', run: ({ args }) => `🔮 ${int(1, Math.max(2, parseInt(args[0], 10) || 10))}` },
  { n: 'oddeven', d: 'Is a number odd or even?', u: '<n>', need: true, ex: '7', run: ({ text }) => { const n = nums(text)[0]; return Number.isInteger(n) ? `${n} is *${n % 2 === 0 ? 'even' : 'odd'}*` : 'Give a whole number.'; } },
]);
