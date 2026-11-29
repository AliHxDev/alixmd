/**
 * Math helpers (no eval, offline)
 */
const { make, nums, fmtNum } = require('../../utils/mini');

const N = (t) => nums(t)[0];
const gcd = (a, b) => { a = Math.abs(a); b = Math.abs(b); while (b) [a, b] = [b, a % b]; return a; };
const isPrime = (n) => { if (n < 2 || !Number.isInteger(n)) return false; if (n < 4) return true; if (n % 2 === 0 || n % 3 === 0) return false; for (let i = 5; i * i <= n; i += 6) if (n % i === 0 || n % (i + 2) === 0) return false; return true; };
const factorial = (n) => { if (!Number.isInteger(n) || n < 0 || n > 170) throw new Error('Use a whole number from 0 to 170.'); let r = 1n; for (let i = 2n; i <= BigInt(n); i++) r *= i; return r; };
const ROMAN = [[1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'], [100, 'C'], [90, 'XC'], [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']];
const toRoman = (n) => { if (!Number.isInteger(n) || n < 1 || n > 3999) throw new Error('Use a whole number from 1 to 3999.'); let r = ''; for (const [v, s] of ROMAN) while (n >= v) { r += s; n -= v; } return r; };
const fromRoman = (s) => { const m = { I: 1, V: 5, X: 10, L: 50, C: 100, D: 500, M: 1000 }; s = s.toUpperCase(); if (!/^[IVXLCDM]+$/.test(s)) throw new Error('That is not a roman numeral.'); let t = 0; for (let i = 0; i < s.length; i++) { const a = m[s[i]], b = m[s[i + 1]] || 0; t += a < b ? -a : a; } return t; };
const ONES = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
const SCALE = ['', ' thousand', ' million', ' billion', ' trillion', ' quadrillion'];
const below1000 = (n) => { let s = ''; if (n >= 100) { s += ONES[Math.floor(n / 100)] + ' hundred'; n %= 100; if (n) s += ' '; } if (n >= 20) { s += TENS[Math.floor(n / 10)]; if (n % 10) s += '-' + ONES[n % 10]; } else if (n > 0 || !s) s += ONES[n]; return s; };
const words = (n) => { if (!Number.isInteger(n)) throw new Error('Use a whole number.'); if (n === 0) return 'zero'; const neg = n < 0; n = Math.abs(n); if (n > 999999999999999) throw new Error('Too big.'); const out = []; for (let i = 0; n > 0; i++, n = Math.floor(n / 1000)) if (n % 1000) out.unshift(below1000(n % 1000) + SCALE[i]); return (neg ? 'minus ' : '') + out.join(' '); };
const sorted = (a) => a.slice().sort((x, y) => x - y);
const mean = (a) => a.reduce((s, x) => s + x, 0) / a.length;
const variance = (a) => mean(a.map((x) => (x - mean(a)) ** 2));
const fmt = (n) => fmtNum(n, 8);

const bin = (op) => ({ text }) => { const [a, b] = nums(text, 2); return fmt(op(a, b)); };
const one = (op, ok) => ({ text }) => { const x = N(text); if (ok && !ok(x)) throw new Error('That number is not allowed here.'); return fmt(op(x)); };

module.exports = make('math', [
  { n: 'addnums', a: ['sum2'], d: 'Add numbers', u: '<n1> <n2> …', need: true, ex: '1 2 3', run: ({ text }) => fmt(nums(text, 2).reduce((a, b) => a + b, 0)) },
  { n: 'sub', d: 'Subtract: a - b', u: '<a> <b>', need: true, ex: '10 3', run: bin((a, b) => a - b) },
  { n: 'mul', a: ['times'], d: 'Multiply numbers', u: '<n1> <n2> …', need: true, ex: '4 5', run: ({ text }) => fmt(nums(text, 2).reduce((a, b) => a * b, 1)) },
  { n: 'div', d: 'Divide: a / b', u: '<a> <b>', need: true, ex: '10 4', run: bin((a, b) => { if (b === 0) throw new Error('Cannot divide by zero.'); return a / b; }) },
  { n: 'mod', d: 'Remainder: a % b', u: '<a> <b>', need: true, ex: '10 3', run: bin((a, b) => { if (b === 0) throw new Error('Cannot divide by zero.'); return a % b; }) },
  { n: 'pow', d: 'Power: a ^ b', u: '<a> <b>', need: true, ex: '2 10', run: bin((a, b) => a ** b) },
  { n: 'sqrt', d: 'Square root', u: '<n>', need: true, ex: '144', run: one(Math.sqrt, (x) => x >= 0) },
  { n: 'cbrt', d: 'Cube root', u: '<n>', need: true, ex: '27', run: one(Math.cbrt) },
  { n: 'squareof', d: 'Square of a number', u: '<n>', need: true, ex: '12', run: one((x) => x * x) },
  { n: 'cube', d: 'Cube of a number', u: '<n>', need: true, ex: '3', run: one((x) => x ** 3) },
  { n: 'abs', d: 'Absolute value', u: '<n>', need: true, ex: '-5', run: one(Math.abs) },
  { n: 'round', d: 'Round to the nearest whole number', u: '<n>', need: true, ex: '2.6', run: one(Math.round) },
  { n: 'ceil', d: 'Round up', u: '<n>', need: true, ex: '2.1', run: one(Math.ceil) },
  { n: 'floor', d: 'Round down', u: '<n>', need: true, ex: '2.9', run: one(Math.floor) },
  { n: 'roundto', d: 'Round to some decimals: number then decimals', u: '<n> <decimals>', need: true, ex: '3.14159 2', run: ({ text }) => { const [x, d] = nums(text, 2); return (Math.round(x * 10 ** d) / 10 ** d).toFixed(Math.max(0, d)); } },
  { n: 'factorial',  d: 'Factorial (n!)', u: '<n>', need: true, ex: '10', run: ({ text }) => factorial(N(text)).toString() },
  { n: 'fib', a: ['fibonacci'], d: 'Fibonacci numbers: first n (max 60)', u: '<n>', need: true, ex: '10', run: ({ text }) => { const n = N(text); if (!(n >= 1 && n <= 60)) throw new Error('Use 1 to 60.'); const a = [0, 1]; while (a.length < n) a.push(a[a.length - 1] + a[a.length - 2]); return a.slice(0, n).join(', '); } },
  { n: 'gcd', a: ['hcf'], d: 'Greatest common divisor', u: '<a> <b> …', need: true, ex: '12 18', run: ({ text }) => String(nums(text, 2).reduce(gcd)) },
  { n: 'lcm', d: 'Least common multiple', u: '<a> <b> …', need: true, ex: '4 6', run: ({ text }) => String(nums(text, 2).reduce((a, b) => Math.abs(a * b) / gcd(a, b))) },
  { n: 'isprime', d: 'Is it a prime number?', u: '<n>', need: true, ex: '97', run: ({ text }) => { const n = N(text); return isPrime(n) ? `✅ ${n} is prime` : `❌ ${n} is not prime`; } },
  { n: 'primes', d: 'Prime numbers up to n (max 1000)', u: '<n>', need: true, ex: '30', run: ({ text }) => { const n = N(text); if (!(n >= 2 && n <= 1000)) throw new Error('Use 2 to 1000.'); const r = []; for (let i = 2; i <= n; i++) if (isPrime(i)) r.push(i); return `${r.length} primes: ${r.join(', ')}`; } },
  { n: 'factors', d: 'All factors of a number', u: '<n>', need: true, ex: '36', run: ({ text }) => { const n = N(text); if (!Number.isInteger(n) || n < 1 || n > 1e9) throw new Error('Use a whole number up to 1,000,000,000.'); const r = []; for (let i = 1; i * i <= n; i++) if (n % i === 0) { r.push(i); if (i * i !== n) r.push(n / i); } return sorted(r).join(', '); } },
  { n: 'primefactors', d: 'Prime factorisation', u: '<n>', need: true, ex: '360', run: ({ text }) => { let n = N(text); if (!Number.isInteger(n) || n < 2 || n > 1e12) throw new Error('Use a whole number from 2 to 1e12.'); const o = {}; for (let p = 2; p * p <= n; p++) while (n % p === 0) { o[p] = (o[p] || 0) + 1; n /= p; } if (n > 1) o[n] = (o[n] || 0) + 1; return Object.entries(o).map(([p, e]) => (e > 1 ? `${p}^${e}` : p)).join(' × '); } },
  { n: 'percent', d: 'X% of Y', u: '<x> <y>', need: true, ex: '15 200', run: bin((x, y) => (x / 100) * y) },
  { n: 'percentof', d: 'A is what percent of B', u: '<a> <b>', need: true, ex: '30 120', run: ({ text }) => { const [a, b] = nums(text, 2); if (b === 0) throw new Error('B cannot be 0.'); return `${fmt(a / b * 100)}%`; } },
  { n: 'percentchange', a: ['pchange'], d: 'Percent change from a to b', u: '<from> <to>', need: true, ex: '50 75', run: ({ text }) => { const [a, b] = nums(text, 2); if (a === 0) throw new Error('"from" cannot be 0.'); return `${fmt((b - a) / Math.abs(a) * 100)}%`; } },
  { n: 'avg', a: ['mean', 'average'], d: 'Average of numbers', u: '<n1> <n2> …', need: true, ex: '4 8 15', run: ({ text }) => fmt(mean(nums(text))) },
  { n: 'median', d: 'Median of numbers', u: '<n1> <n2> …', need: true, ex: '1 9 3 7', run: ({ text }) => { const a = sorted(nums(text)); const m = a.length >> 1; return fmt(a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2); } },
  { n: 'modeof', d: 'Most frequent number(s)', u: '<n1> <n2> …', need: true, ex: '1 2 2 3 3', run: ({ text }) => { const c = {}; nums(text).forEach((x) => { c[x] = (c[x] || 0) + 1; }); const mx = Math.max(...Object.values(c)); return Object.keys(c).filter((k) => c[k] === mx).join(', ') + ` (×${mx})`; } },
  { n: 'minmax', a: ['maxmin'], d: 'Smallest and biggest number', u: '<n1> <n2> …', need: true, ex: '4 9 2', run: ({ text }) => { const a = nums(text); return `⬇️ min ${fmt(Math.min(...a))}\n⬆️ max ${fmt(Math.max(...a))}`; } },
  { n: 'range', d: 'Range (max - min)', u: '<n1> <n2> …', need: true, ex: '4 9 2', run: ({ text }) => { const a = nums(text); return fmt(Math.max(...a) - Math.min(...a)); } },
  { n: 'variance', d: 'Variance (population)', u: '<n1> <n2> …', need: true, ex: '2 4 4 4 5 5 7 9', run: ({ text }) => fmt(variance(nums(text))) },
  { n: 'stddev', a: ['std'], d: 'Standard deviation (population)', u: '<n1> <n2> …', need: true, ex: '2 4 4 4 5 5 7 9', run: ({ text }) => fmt(Math.sqrt(variance(nums(text)))) },
  { n: 'sin', d: 'Sine (degrees)', u: '<degrees>', need: true, ex: '30', run: one((x) => Math.sin(x * Math.PI / 180)) },
  { n: 'cos', d: 'Cosine (degrees)', u: '<degrees>', need: true, ex: '60', run: one((x) => Math.cos(x * Math.PI / 180)) },
  { n: 'tan', d: 'Tangent (degrees)', u: '<degrees>', need: true, ex: '45', run: one((x) => Math.tan(x * Math.PI / 180)) },
  { n: 'log10', d: 'Logarithm base 10', u: '<n>', need: true, ex: '1000', run: one(Math.log10, (x) => x > 0) },
  { n: 'ln', d: 'Natural logarithm', u: '<n>', need: true, ex: '2.718281828', run: one(Math.log, (x) => x > 0) },
  { n: 'logb', d: 'Logarithm: base then number', u: '<base> <n>', need: true, ex: '2 1024', run: bin((b, x) => { if (b <= 0 || b === 1 || x <= 0) throw new Error('Invalid base or number.'); return Math.log(x) / Math.log(b); }) },
  { n: 'exp', d: 'e to the power n', u: '<n>', need: true, ex: '1', run: one(Math.exp) },
  { n: 'hypot', d: 'Hypotenuse of a right triangle', u: '<a> <b>', need: true, ex: '3 4', run: bin(Math.hypot) },
  { n: 'quadratic', a: ['quad'], d: 'Solve ax² + bx + c = 0', u: '<a> <b> <c>', need: true, ex: '1 -3 2', run: ({ text }) => { const [a, b, c] = nums(text, 3); if (a === 0) throw new Error('"a" cannot be 0.'); const d = b * b - 4 * a * c; if (d < 0) return `No real roots (discriminant ${fmt(d)}).\nComplex: ${fmt(-b / (2 * a))} ± ${fmt(Math.sqrt(-d) / (2 * a))}i`; return `x₁ = ${fmt((-b + Math.sqrt(d)) / (2 * a))}\nx₂ = ${fmt((-b - Math.sqrt(d)) / (2 * a))}`; } },
  { n: 'perm', d: 'Permutations nPr', u: '<n> <r>', need: true, ex: '5 2', run: ({ text }) => { const [n, r] = nums(text, 2); if (r > n || r < 0) throw new Error('r must be between 0 and n.'); return (factorial(n) / factorial(n - r)).toString(); } },
  { n: 'comb', a: ['ncr'], d: 'Combinations nCr', u: '<n> <r>', need: true, ex: '5 2', run: ({ text }) => { const [n, r] = nums(text, 2); if (r > n || r < 0) throw new Error('r must be between 0 and n.'); return (factorial(n) / (factorial(r) * factorial(n - r))).toString(); } },
  { n: 'dec2bin', d: 'Decimal → binary', u: '<n>', need: true, ex: '10', run: ({ text }) => N(text).toString(2) },
  { n: 'tohex', d: 'Decimal → hexadecimal', u: '<n>', need: true, ex: '255', run: ({ text }) => N(text).toString(16).toUpperCase() },
  { n: 'tooct', d: 'Decimal → octal', u: '<n>', need: true, ex: '8', run: ({ text }) => N(text).toString(8) },
  { n: 'bin2dec', d: 'Binary → decimal', u: '<binary>', need: true, ex: '1010', run: ({ text }) => { if (!/^[01]+$/.test(text.trim())) throw new Error('Only 0 and 1.'); return String(parseInt(text.trim(), 2)); } },
  { n: 'fromhex', d: 'Hexadecimal → decimal', u: '<hex>', need: true, ex: 'ff', run: ({ text }) => { if (!/^(0x)?[0-9a-f]+$/i.test(text.trim())) throw new Error('Not a hex number.'); return String(parseInt(text.trim(), 16)); } },
  { n: 'fromoct', d: 'Octal → decimal', u: '<octal>', need: true, ex: '17', run: ({ text }) => { if (!/^[0-7]+$/.test(text.trim())) throw new Error('Only 0-7.'); return String(parseInt(text.trim(), 8)); } },
  { n: 'tobase', d: 'Change number base: number from to', u: '<number> <from> <to>', need: true, ex: 'ff 16 2', run: ({ args }) => { const [v, f, t] = [args[0], +args[1], +args[2]]; if (!v || !(f >= 2 && f <= 36 && t >= 2 && t <= 36)) throw new Error('Use: .tobase ff 16 2 (bases 2-36)'); const n = parseInt(v, f); if (Number.isNaN(n)) throw new Error('Number does not fit that base.'); return n.toString(t).toUpperCase(); } },
  { n: 'roman', d: 'Number → Roman numeral', u: '<1-3999>', need: true, ex: '2024', run: ({ text }) => toRoman(N(text)) },
  { n: 'unroman', d: 'Roman numeral → number', u: '<MMXXIV>', need: true, ex: 'MMXXIV', run: ({ text }) => String(fromRoman(text.trim())) },
  { n: 'numwords', a: ['num2words'], d: 'Number in English words', u: '<n>', need: true, ex: '1234567', run: ({ text }) => words(N(text)) },
  { n: 'ordinal', d: 'Add st/nd/rd/th to a number', u: '<n>', need: true, ex: '22', run: ({ text }) => { const n = N(text); const v = Math.abs(n) % 100; const s = ['th', 'st', 'nd', 'rd']; return `${n}${s[(v - 20) % 10] || s[v] || s[0]}`; } },
  { n: 'sci', a: ['scientific'], d: 'Scientific notation', u: '<n>', need: true, ex: '123456', run: ({ text }) => N(text).toExponential() },
  { n: 'commas', a: ['thousands'], d: 'Number with thousands separators', u: '<n>', need: true, ex: '1234567.89', run: ({ text }) => N(text).toLocaleString('en-US', { maximumFractionDigits: 6 }) },
  { n: 'circle', d: 'Circle: radius → area, circumference, diameter', u: '<radius>', need: true, ex: '5', run: ({ text }) => { const r = N(text); return `⭕ r = ${fmt(r)}\nArea: ${fmt(Math.PI * r * r)}\nCircumference: ${fmt(2 * Math.PI * r)}\nDiameter: ${fmt(2 * r)}`; } },
  { n: 'triangle', d: 'Triangle area from base and height (or 3 sides)', u: '<base> <height>  |  <a> <b> <c>', need: true, ex: '3 4 5', run: ({ text }) => { const a = nums(text, 2); if (a.length >= 3) { const [x, y, z] = a; if (x + y <= z || x + z <= y || y + z <= x) throw new Error('These sides do not make a triangle.'); const s = (x + y + z) / 2; return `🔺 Area: ${fmt(Math.sqrt(s * (s - x) * (s - y) * (s - z)))}\nPerimeter: ${fmt(x + y + z)}`; } return `🔺 Area: ${fmt(a[0] * a[1] / 2)}`; } },
  { n: 'rectangle', a: ['rect'], d: 'Rectangle: width, height → area, perimeter', u: '<w> <h>', need: true, ex: '4 6', run: ({ text }) => { const [w, h2] = nums(text, 2); return `▭ Area: ${fmt(w * h2)}\nPerimeter: ${fmt(2 * (w + h2))}\nDiagonal: ${fmt(Math.hypot(w, h2))}`; } },
  { n: 'sphere', d: 'Sphere: radius → volume, surface', u: '<radius>', need: true, ex: '3', run: ({ text }) => { const r = N(text); return `🔵 Volume: ${fmt(4 / 3 * Math.PI * r ** 3)}\nSurface: ${fmt(4 * Math.PI * r * r)}`; } },
  { n: 'cylinder', d: 'Cylinder: radius, height → volume, surface', u: '<radius> <height>', need: true, ex: '3 5', run: ({ text }) => { const [r, h2] = nums(text, 2); return `🥫 Volume: ${fmt(Math.PI * r * r * h2)}\nSurface: ${fmt(2 * Math.PI * r * (r + h2))}`; } },
].filter((d) => d.run));
