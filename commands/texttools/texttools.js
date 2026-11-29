/**
 * Text tools (offline). Give the text after the command, or reply to a message.
 */
const { make, pick } = require('../../utils/mini');

const words = (t) => t.trim().split(/\s+/).filter(Boolean);
const tokens = (t) => t.replace(/([a-z0-9])([A-Z])/g, '$1 $2').split(/[^A-Za-z0-9]+/).filter(Boolean).map((w) => w.toLowerCase());
const cap = (w) => w.charAt(0).toUpperCase() + w.slice(1);
const shuffle = (a) => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const map = (src, dst) => { const m = {}; [...src].forEach((c, i) => { m[c] = [...dst][i]; }); return (t) => [...t].map((c) => m[c] || c).join(''); };
const flipMap = map('abcdefghijklmnopqrstuvwxyz', 'ɐqɔpǝɟƃɥᴉɾʞlɯuodbɹsʇnʌʍxʎz');
const wideMap = (t) => [...t].map((c) => { const k = c.codePointAt(0); return k >= 33 && k <= 126 ? String.fromCodePoint(k + 0xFEE0) : c === ' ' ? '　' : c; }).join('');
const smallMap = map('abcdefghijklmnopqrstuvwxyz', 'ᴀʙᴄᴅᴇꜰɢʜɪᴊᴋʟᴍɴᴏᴘǫʀsᴛᴜᴠᴡxʏᴢ');
const bubbleMap = map('abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789', 'ⓐⓑⓒⓓⓔⓕⓖⓗⓘⓙⓚⓛⓜⓝⓞⓟⓠⓡⓢⓣⓤⓥⓦⓧⓨⓩⒶⒷⒸⒹⒺⒻⒼⒽⒾⒿⓀⓁⓂⓃⓄⓅⓆⓇⓈⓉⓊⓋⓌⓍⓎⓏ⓪①②③④⑤⑥⑦⑧⑨');
const squareMap = (t) => [...t.toUpperCase()].map((c) => (c >= 'A' && c <= 'Z' ? String.fromCodePoint(0x1F130 + c.charCodeAt(0) - 65) : c)).join('');
const bigMap = (t) => [...t.toLowerCase()].map((c) => (c >= 'a' && c <= 'z' ? String.fromCodePoint(0x1F1E6 + c.charCodeAt(0) - 97) + ' ' : c)).join('');
const LEET = { a: '4', e: '3', i: '1', o: '0', s: '5', t: '7', b: '8', g: '9' };
const ZALGO = ['̀', '́', '̂', '̃', '̈', '̊', '̖', '̗', '̣', '̤', '̩', '̭', '̶', '̸'];
const LOREM = 'lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod tempor incididunt ut labore et dolore magna aliqua enim ad minim veniam quis nostrud exercitation ullamco laboris nisi aliquip ex ea commodo consequat'.split(' ');
const each = (op) => ({ text }) => text.split('\n').map(op).join('\n');
const isPal = (t) => { const s = t.toLowerCase().replace(/[^a-z0-9؀-ۿ]/g, ''); return s.length > 0 && s === [...s].reverse().join(''); };
const sortKey = (a) => [...a].sort().join('');

module.exports = make('texttools', [
  { n: 'uppertext',  d: 'UPPERCASE', u: '<text>', need: true, ex: 'hello', run: ({ text }) => text.toUpperCase() },
  { n: 'lowertext',  d: 'lowercase', u: '<text>', need: true, ex: 'HELLO', run: ({ text }) => text.toLowerCase() },
  { n: 'titlecase', a: ['capitalizeall'], d: 'Title Case Every Word', u: '<text>', need: true, ex: 'hello big world', run: ({ text }) => words(text).map((w) => cap(w.toLowerCase())).join(' ') },
  { n: 'sentencecase', d: 'Sentence case', u: '<text>', need: true, ex: 'HELLO. HOW ARE YOU', run: ({ text }) => text.toLowerCase().replace(/(^\s*|[.!?]\s+)([a-z])/g, (m, a, b) => a + b.toUpperCase()) },
  { n: 'camelcase', d: 'camelCase', u: '<text>', need: true, ex: 'hello big world', run: ({ text }) => tokens(text).map((w, i) => (i ? cap(w) : w)).join('') },
  { n: 'pascalcase', d: 'PascalCase', u: '<text>', need: true, ex: 'hello big world', run: ({ text }) => tokens(text).map(cap).join('') },
  { n: 'snakecase', d: 'snake_case', u: '<text>', need: true, ex: 'Hello Big World', run: ({ text }) => tokens(text).join('_') },
  { n: 'kebabcase', d: 'kebab-case', u: '<text>', need: true, ex: 'Hello Big World', run: ({ text }) => tokens(text).join('-') },
  { n: 'constcase', d: 'CONSTANT_CASE', u: '<text>', need: true, ex: 'hello big world', run: ({ text }) => tokens(text).join('_').toUpperCase() },
  { n: 'slugify', a: ['slug'], d: 'Make a URL slug', u: '<text>', need: true, ex: 'Hello, Big World!', run: ({ text }) => text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') },
  { n: 'reversetext',  d: 'Reverse the text', u: '<text>', need: true, ex: 'hello', run: ({ text }) => [...text].reverse().join('') },
  { n: 'reversewords', d: 'Reverse the order of words', u: '<text>', need: true, ex: 'one two three', run: ({ text }) => words(text).reverse().join(' ') },
  { n: 'reverselines', d: 'Reverse the order of lines', u: '<lines>', need: true, ex: 'a', run: ({ text }) => text.split('\n').reverse().join('\n') },
  { n: 'countwords',  d: 'Count words, characters, lines', u: '<text>', need: true, ex: 'hello big world', run: ({ text }) => `📝 Words: ${words(text).length}\n🔤 Characters: ${[...text].length} (no spaces: ${text.replace(/\s/g, '').length})\n📄 Lines: ${text.split('\n').length}\n⏱️ Reading: ~${Math.max(1, Math.round(words(text).length / 200))} min` },
  { n: 'charfreq', d: 'How often each character appears', u: '<text>', need: true, ex: 'hello', run: ({ text }) => { const c = {}; for (const ch of text.replace(/\s/g, '')) c[ch] = (c[ch] || 0) + 1; return Object.entries(c).sort((a, b) => b[1] - a[1]).slice(0, 20).map(([k, v]) => `${k} → ${v}`).join('\n'); } },
  { n: 'wordfreq', d: 'Most used words', u: '<text>', need: true, ex: 'a b a c a b', run: ({ text }) => { const c = {}; words(text.toLowerCase().replace(/[^\p{L}\p{N}\s']/gu, '')).forEach((w) => { c[w] = (c[w] || 0) + 1; }); return Object.entries(c).sort((a, b) => b[1] - a[1]).slice(0, 15).map(([k, v]) => `${k} → ${v}`).join('\n'); } },
  { n: 'longestword', d: 'The longest word', u: '<text>', need: true, ex: 'a bbb cc', run: ({ text }) => { const w = words(text).sort((a, b) => b.length - a.length)[0]; return `${w} (${w.length})`; } },
  { n: 'shortestword', d: 'The shortest word', u: '<text>', need: true, ex: 'aa b cc', run: ({ text }) => { const w = words(text).sort((a, b) => a.length - b.length)[0]; return `${w} (${w.length})`; } },
  { n: 'sortwords', d: 'Sort words A-Z', u: '<text>', need: true, ex: 'pear apple fig', run: ({ text }) => words(text).sort((a, b) => a.localeCompare(b)).join(' ') },
  { n: 'sortlist', d: 'Sort lines A-Z', u: '<lines>', need: true, ex: 'b', run: ({ text }) => text.split('\n').sort((a, b) => a.localeCompare(b)).join('\n') },
  { n: 'uniqlines', a: ['dedupe'], d: 'Remove duplicate lines', u: '<lines>', need: true, ex: 'a', run: ({ text }) => [...new Set(text.split('\n'))].join('\n') },
  { n: 'shufflewords', d: 'Shuffle the words', u: '<text>', need: true, ex: 'one two three four', run: ({ text }) => shuffle(words(text)).join(' ') },
  { n: 'shuffletext', a: ['scramble'], d: 'Shuffle the letters of each word', u: '<text>', need: true, ex: 'hello world', run: ({ text }) => words(text).map((w) => shuffle([...w]).join('')).join(' ') },
  { n: 'repeattext', d: 'Repeat a text: times then text (max 50)', u: '<times> <text>', need: true, ex: '3 ha', run: ({ args }) => { const n = parseInt(args[0], 10); if (!(n >= 1 && n <= 50) || args.length < 2) throw new Error('Use: .repeat 3 text (1-50)'); return Array(n).fill(args.slice(1).join(' ')).join(' '); } },
  { n: 'trimtext', d: 'Trim extra spaces', u: '<text>', need: true, ex: '  a   b  ', run: ({ text }) => text.replace(/[ \t]+/g, ' ').trim() },
  { n: 'nospaces', d: 'Remove all spaces', u: '<text>', need: true, ex: 'a b c', run: ({ text }) => text.replace(/\s+/g, '') },
  { n: 'nodigits', d: 'Remove all digits', u: '<text>', need: true, ex: 'a1b2', run: ({ text }) => text.replace(/\d/g, '') },
  { n: 'onlydigits', d: 'Keep only digits', u: '<text>', need: true, ex: 'a1b2', run: ({ text }) => text.replace(/\D/g, '') },
  { n: 'onlyletters', d: 'Keep only letters', u: '<text>', need: true, ex: 'a1b2!', run: ({ text }) => text.replace(/[^\p{L}\s]/gu, '') },
  { n: 'extractnums', d: 'All numbers found in a text', u: '<text>', need: true, ex: 'a 12 b 3.5', run: ({ text }) => (text.match(/-?\d+(\.\d+)?/g) || ['None found']).join(', ') },
  { n: 'extractemails', d: 'All emails found in a text', u: '<text>', need: true, ex: 'x a@b.com y', run: ({ text }) => [...new Set(text.match(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g) || ['None found'])].join('\n') },
  { n: 'extracturls', d: 'All links found in a text', u: '<text>', need: true, ex: 'see https://a.com', run: ({ text }) => [...new Set(text.match(/https?:\/\/[^\s]+/g) || ['None found'])].join('\n') },
  { n: 'extracttags', d: 'All #hashtags found in a text', u: '<text>', need: true, ex: '#a #b', run: ({ text }) => (text.match(/#[\p{L}\p{N}_]+/gu) || ['None found']).join(' ') },
  { n: 'extractmentions', d: 'All @mentions found in a text', u: '<text>', need: true, ex: '@a @b', run: ({ text }) => (text.match(/@[\w.]+/g) || ['None found']).join(' ') },
  { n: 'ispalindrome', d: 'Is the text a palindrome?', u: '<text>', need: true, ex: 'Was it a car or a cat I saw', run: ({ text }) => (isPal(text) ? '✅ Yes, it is a palindrome' : '❌ No, it is not a palindrome') },
  { n: 'isanagram', d: 'Are two words anagrams? (use a comma)', u: '<word1>, <word2>', need: true, ex: 'listen, silent', run: ({ text }) => { const [a, b] = text.split(',').map((s) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')); if (!a || !b) throw new Error('Use: .anagram listen, silent'); return sortKey(a) === sortKey(b) ? '✅ Yes, anagrams' : '❌ Not anagrams'; } },
  { n: 'vowels', d: 'Count vowels and consonants', u: '<text>', need: true, ex: 'hello world', run: ({ text }) => { const v = (text.match(/[aeiou]/gi) || []).length; const c = (text.match(/[b-df-hj-np-tv-z]/gi) || []).length; return `🅰️ Vowels: ${v}\n🔡 Consonants: ${c}`; } },
  { n: 'mocktext', a: ['spongebob'], d: 'aLtErNaTiNg cAsE', u: '<text>', need: true, ex: 'hello world', run: ({ text }) => { let i = 0; return [...text].map((c) => (/\p{L}/u.test(c) ? (i++ % 2 ? c.toUpperCase() : c.toLowerCase()) : c)).join(''); } },
  { n: 'invertcase', d: 'Swap upper and lower case', u: '<text>', need: true, ex: 'Hello', run: ({ text }) => [...text].map((c) => (c === c.toUpperCase() ? c.toLowerCase() : c.toUpperCase())).join('') },
  { n: 'leet', a: ['leetspeak'], d: '1337 speak', u: '<text>', need: true, ex: 'elite hacker', run: ({ text }) => [...text.toLowerCase()].map((c) => LEET[c] || c).join('') },
  { n: 'zalgotext', d: 'Creepy glitch text', u: '<text>', need: true, ex: 'hello', run: ({ text }) => [...text].map((c) => c + Array.from({ length: 3 }, () => pick(ZALGO)).join('')).join('') },
  { n: 'fliptext', d: 'Upside-down text', u: '<text>', need: true, ex: 'hello', run: ({ text }) => [...flipMap(text.toLowerCase())].reverse().join('') },
  { n: 'widetext', a: ['vaporwave'], d: 'ＷＩＤＥ　ｔｅｘｔ', u: '<text>', need: true, ex: 'hello', run: ({ text }) => wideMap(text) },
  { n: 'smallcaps', d: 'ꜱᴍᴀʟʟ ᴄᴀᴘꜱ', u: '<text>', need: true, ex: 'hello', run: ({ text }) => smallMap(text.toLowerCase()) },
  { n: 'bubbletext', d: 'Ⓑⓤⓑⓑⓛⓔ text', u: '<text>', need: true, ex: 'hello', run: ({ text }) => bubbleMap(text) },
  { n: 'squaretext', d: '🅂🅀🅄🄰🅁🄴 text', u: '<text>', need: true, ex: 'hello', run: ({ text }) => squareMap(text) },
  { n: 'regionaltext', a: ['bigletters'], d: 'Regional indicator letters', u: '<text>', need: true, ex: 'hi', run: ({ text }) => bigMap(text) },
  { n: 'strike', d: 'S̶t̶r̶i̶k̶e̶t̶h̶r̶o̶u̶g̶h̶', u: '<text>', need: true, ex: 'hello', run: ({ text }) => [...text].map((c) => c + '̶').join('') },
  { n: 'underlinetext', d: 'U̲n̲d̲e̲r̲l̲i̲n̲e̲', u: '<text>', need: true, ex: 'hello', run: ({ text }) => [...text].map((c) => c + '̲').join('') },
  { n: 'monotext', d: 'Monospace text (WhatsApp style)', u: '<text>', need: true, ex: 'hello', run: ({ text }) => '```' + text + '```' },
  { n: 'boldtext', d: 'WhatsApp bold', u: '<text>', need: true, ex: 'hello', run: ({ text }) => `*${text}*` },
  { n: 'italictext', d: 'WhatsApp italic', u: '<text>', need: true, ex: 'hello', run: ({ text }) => `_${text}_` },
  { n: 'clap', d: 'Put 👏 between 👏 the 👏 words', u: '<text>', need: true, ex: 'good job team', run: ({ text }) => words(text).join(' 👏 ') + ' 👏' },
  { n: 'emojisep', d: 'Put an emoji between the words', u: '<emoji> <text>', need: true, ex: '🔥 so hot today', run: ({ args }) => { if (args.length < 2) throw new Error('Use: .emojify 🔥 your text'); return args.slice(1).join(` ${args[0]} `); } },
  { n: 'lorem', d: 'Lorem ipsum filler text: words (1-200)', u: '[words]', ex: '12', run: ({ args }) => { const n = Math.min(Math.max(parseInt(args[0], 10) || 30, 1), 200); const out = Array.from({ length: n }, () => pick(LOREM)); out[0] = cap(out[0]); return out.join(' ') + '.'; } },
  { n: 'acronym', d: 'Acronym from the first letters', u: '<text>', need: true, ex: 'as soon as possible', run: ({ text }) => words(text).map((w) => w[0].toUpperCase()).join('') },
  { n: 'initials', d: 'Initials of a name', u: '<name>', need: true, ex: 'John Ronald Tolkien', run: ({ text }) => words(text).map((w) => w[0].toUpperCase() + '.').join(' ') },
  { n: 'truncate', d: 'Shorten a text: length then text', u: '<length> <text>', need: true, ex: '10 this is a long text', run: ({ args }) => { const n = parseInt(args[0], 10); const t = args.slice(1).join(' '); if (!(n >= 1) || !t) throw new Error('Use: .truncate 10 text'); return t.length > n ? t.slice(0, Math.max(1, n - 1)) + '…' : t; } },
  { n: 'numberlines', d: 'Add line numbers', u: '<lines>', need: true, ex: 'a', run: ({ text }) => text.split('\n').map((l, i) => `${i + 1}. ${l}`).join('\n') },
  { n: 'bulletize', d: 'Turn lines into a • list', u: '<lines>', need: true, ex: 'a', run: ({ text }) => text.split('\n').filter(Boolean).map((l) => `• ${l}`).join('\n') },
  { n: 'joinlines', d: 'Join lines with a comma', u: '<lines>', need: true, ex: 'a', run: ({ text }) => text.split('\n').map((l) => l.trim()).filter(Boolean).join(', ') },
  { n: 'splitcomma', d: 'Split a comma list into lines', u: '<a, b, c>', need: true, ex: 'a, b, c', run: ({ text }) => text.split(',').map((l) => l.trim()).filter(Boolean).join('\n') },
  { n: 'pickone',  d: 'Pick one item from a list (comma or | separated)', u: '<a, b, c>', need: true, ex: 'tea, coffee, juice', run: ({ text }) => { const l = text.split(/[,|]/).map((s) => s.trim()).filter(Boolean); if (l.length < 2) throw new Error('Give at least two items separated by commas.'); return `🎯 ${pick(l)}`; } },
  { n: 'readtime', d: 'Reading time of a text', u: '<text>', need: true, ex: 'a b c', run: ({ text }) => { const w = words(text).length; return `⏱️ ${w} words ≈ ${Math.max(1, Math.round(w / 200))} min reading, ${Math.max(1, Math.round(w / 130))} min speaking`; } },
  { n: 'similar', d: 'How similar are two texts (use |)', u: '<text1> | <text2>', need: true, ex: 'kitten | sitting', run: ({ text }) => { const [a, b] = text.split('|').map((s) => s.trim()); if (!a || !b) throw new Error('Use: .similar kitten | sitting'); const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]); for (let j = 1; j <= b.length; j++) d[0][j] = j; for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); const dist = d[a.length][b.length]; return `🔍 Edit distance: ${dist}\nSimilarity: ${Math.round((1 - dist / Math.max(a.length, b.length)) * 100)}%`; } },
]);
