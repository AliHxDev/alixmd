/**
 * Converters: .convert 10 km mi | .kmtomi 10 | .ctof 30 | .units
 */
const { make, fmtNum } = require('../../utils/mini');

const U = {
  length: { m: 1, km: 1000, cm: 0.01, mm: 0.001, mi: 1609.344, yd: 0.9144, ft: 0.3048, in: 0.0254, nmi: 1852, um: 1e-6 },
  mass: { kg: 1, g: 0.001, mg: 1e-6, lb: 0.45359237, oz: 0.028349523125, ton: 1000, st: 6.35029318, tola: 0.01166 },
  volume: { l: 1, ml: 0.001, gal: 3.785411784, qt: 0.946352946, pt: 0.473176473, cup: 0.2365882365, floz: 0.0295735295625, tbsp: 0.01478676478, tsp: 0.00492892159, m3: 1000 },
  area: { m2: 1, km2: 1e6, cm2: 1e-4, ha: 1e4, acre: 4046.8564224, ft2: 0.09290304, in2: 6.4516e-4, mi2: 2589988.110336, marla: 25.2929538, kanal: 505.857 },
  speed: { ms: 1, kmh: 1 / 3.6, mph: 0.44704, kn: 0.514444, fts: 0.3048 },
  data: { bit: 0.125, b: 1, kb: 1024, mb: 1048576, gb: 1073741824, tb: 1099511627776, pb: 1125899906842624 },
  time: { ms: 0.001, s: 1, min: 60, h: 3600, d: 86400, wk: 604800, mo: 2629800, yr: 31557600 },
  pressure: { pa: 1, kpa: 1000, bar: 1e5, psi: 6894.757, atm: 101325, mmhg: 133.322 },
  energy: { j: 1, kj: 1000, cal: 4.184, kcal: 4184, wh: 3600, kwh: 3.6e6, btu: 1055.056 },
  power: { w: 1, kw: 1000, hp: 745.7 },
  angle: { deg: 1, rad: 180 / Math.PI, grad: 0.9 },
};
const TEMP = ['c', 'f', 'k'];

const find = (u) => { for (const [k, t] of Object.entries(U)) if (u in t) return k; return null; };

function convertTemp(v, a, b) {
  const c = a === 'c' ? v : a === 'f' ? (v - 32) * 5 / 9 : v - 273.15;
  return b === 'c' ? c : b === 'f' ? c * 9 / 5 + 32 : c + 273.15;
}

function convert(v, from, to) {
  from = from.toLowerCase(); to = to.toLowerCase();
  if (TEMP.includes(from) && TEMP.includes(to)) return convertTemp(v, from, to);
  const ka = find(from), kb = find(to);
  if (!ka || !kb) throw new Error(`Unknown unit (${!ka ? from : to}). See .units`);
  if (ka !== kb) throw new Error(`Cannot convert ${from} (${ka}) to ${to} (${kb}).`);
  return v * U[ka][from] / U[ka][to];
}

const PAIRS = [
  ['km', 'mi'], ['m', 'ft'], ['cm', 'in'], ['yd', 'm'], ['kg', 'lb'], ['g', 'oz'], ['ton', 'kg'], ['l', 'gal'], ['ml', 'floz'], ['cup', 'ml'],
  ['kmh', 'mph'], ['ms', 'kmh'], ['c', 'f'], ['c', 'k'], ['f', 'k'], ['kb', 'mb'], ['mb', 'gb'], ['gb', 'tb'], ['deg', 'rad'], ['min', 's'],
  ['h', 'min'], ['d', 'h'], ['wk', 'd'], ['kw', 'hp'], ['kcal', 'kj'], ['bar', 'psi'], ['acre', 'ha'], ['m2', 'ft2'], ['marla', 'm2'], ['kanal', 'marla'],
];

const defs = [
  { n: 'unitconvert', a: ['conv'], d: 'Convert a value between units', u: '<number> <from> <to>', need: true, ex: '10 km mi',
    run: ({ args }) => {
      const v = Number(args[0]);
      if (!Number.isFinite(v) || args.length < 3) throw new Error('Use: .convert 10 km mi   (see .units)');
      return `🔄 ${fmtNum(v)} ${args[1]} = *${fmtNum(convert(v, args[1], args[2]))} ${args[2]}*`;
    } },
  { n: 'unitlist', d: 'List of units .convert understands', ex: '',
    run: () => '📐 *Units*\n\n' + Object.entries(U).map(([k, t]) => `*${k}*: ${Object.keys(t).join(', ')}`).join('\n') + '\n*temperature*: c, f, k' },
];
for (const [a, b] of PAIRS) {
  for (const [x, y] of [[a, b], [b, a]]) {
    defs.push({ n: `${x}to${y}`, d: `${x} → ${y}`, u: '<number>', need: true, ex: '10',
      run: ({ args }) => { const v = Number(args[0]); if (!Number.isFinite(v)) throw new Error('Give a number.'); return `🔄 ${fmtNum(v)} ${x} = *${fmtNum(convert(v, x, y))} ${y}*`; } });
  }
}

module.exports = make('convert', defs);
