function pick(arr) {
  if (!Array.isArray(arr) || !arr.length) return '';
  return arr[Math.floor(Math.random() * arr.length)];
}

function nums(args) {
  if (!Array.isArray(args)) return [];
  const out = [];
  for (const token of args) {
    const cleaned = String(token).replace(/,/g, '');
    if (/^[+-]?\d+(\.\d+)?$/.test(cleaned)) {
      out.push(Number(cleaned));
    }
  }
  return out;
}

function fmtNum(n, decimals = 4) {
  const num = Number(n);
  if (!Number.isFinite(num)) return String(n);
  if (Number.isInteger(num)) return num.toLocaleString('en-US');
  return Number(num.toFixed(decimals)).toLocaleString('en-US', {
    maximumFractionDigits: decimals,
  });
}

function make(category, defs) {
  return (defs || []).map((def) => {
    const name = String(def.n || def.name || '').trim().toLowerCase();
    const aliases = Array.isArray(def.a) ? def.a : Array.isArray(def.aliases) ? def.aliases : [];
    const description = def.d || def.description || '';
    const usage = def.u || def.usage || `.${name}`;
    const ex = def.ex || '';
    return {
      name,
      aliases: aliases.map((x) => String(x).trim().toLowerCase()),
      category: String(category || 'general').toLowerCase(),
      description,
      usage,
      groupOnly: Boolean(def.groupOnly),
      adminOnly: Boolean(def.adminOnly),
      ownerOnly: Boolean(def.ownerOnly),
      async execute(sock, msg, args, extra) {
        const text = args.join(' ').trim();
        if (def.need && !text && !extra?.quoted) {
          const hint = ex ? `\nExample: ${ex}` : '';
          return extra.reply(`Usage: ${usage}${hint}`);
        }
        try {
          const out = await def.run({ args, text, extra, msg, sock });
          if (typeof out === 'string' && out.trim()) {
            return extra.reply(out);
          }
          if (out && typeof out.text === 'string') {
            return extra.reply(out.text);
          }
          return out;
        } catch (err) {
          return extra.reply(`❌ ${err?.message || 'Command error'}`);
        }
      },
    };
  });
}

module.exports = {
  make,
  pick,
  nums,
  fmtNum,
};
