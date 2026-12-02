/**
 * Menu Command
 *   .menu              -> overview with every category (numbered)
 *   .menu <name|no.>   -> all commands of one category
 *   .menu all          -> every command, grouped by category
 * Categories come from the category each command declares in its own code; unknown categories are
 * listed automatically.
 */
const fs = require('fs');
const path = require('path');
const { sendInteractiveMessage, buttons: B } = require('../../utils/gifted-btns');
const config = require('../../config');
const features = require('../../lib/features');
const adminSettings = require('../../lib/adminSettings');
const sessionContext = require('../../lib/sessionContext');
const sc = sessionContext;
const channelCtx = require('../../utils/channelCtx');
const { loadCommands } = require('../../utils/commandLoader');

// key, icon, title (order of the menu)
const SECTIONS = [
  ['general', '🧭', 'General'], ['ai', '🤖', 'AI'], ['download', '📥', 'Downloader'], ['media', '🎞️', 'Media'],
  ['audio', '🎧', 'Audio Effects'], ['group', '👥', 'Group'], ['admin', '🛡️', 'Admin & Protection'],
  ['fun', '🎭', 'Fun'], ['games', '🎮', 'Games'], ['economy', '💰', 'Economy'], ['anime', '👾', 'Anime'],
  ['textmaker', '🖋️', 'Text Maker'], ['utility', '🔧', 'Utility'], ['islamic', '☪️', 'Islamic'],
  ['schedule', '⏰', 'Schedule'], ['channel', '📢', 'Channels'],
  ['convert', '🔄', 'Converters'], ['math', '➗', 'Math'], ['texttools', '🔤', 'Text Tools'], ['encode', '🔐', 'Encode & Hash'],
  ['random', '🎲', 'Random'], ['timetools', '🕒', 'Date & Time'], ['health', '❤️', 'Health'], ['finance', '💵', 'Finance'],
  ['quotes', '💬', 'Quotes & Wishes'], ['imagefx', '🖼️', 'Image FX'], ['videofx', '🎬', 'Video FX'],
  ['owner', '👑', 'Owner'], ['dev', '🧑‍💻', 'Developer'],
];
const FUN_HIDE = new Set(['bomb', 'horse', 'slots', 'coinflip', 'rps', 'tictactoe']);
const GAME_FIRST = ['bomb', 'bet', 'horse', 'slots', 'coinflip', 'rps', 'tictactoe', 'fish', 'hunt', 'chop', 'forage', 'rpg'];

const fmtUptime = (s) => {
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
  return `${d ? d + 'd ' : ''}${h ? h + 'h ' : ''}${m}m`;
};

/** { key: [commandNames…] } for what this user may see, in menu order */
function collect(extra) {
  const commands = loadCommands();
  const by = {};
  commands.forEach((cmd, name) => {
    if (cmd.name !== name) return; // main names only (not aliases)
    const cat = String(cmd.category || 'other').toLowerCase();
    if (cmd.hidden) return; // hidden commands (.admin) are never listed
    if (cmd.feature === 'customize' && !features.customize()) return; // shown only while the main owner has Customize ON
    if ((cat === 'dev' || cat === 'owner') && !(extra.isOwner || extra.isSudo)) return;
    if (cat === 'economy' && cmd.ownerOnly && !extra.isOwner) return;
    if (cat === 'fun' && FUN_HIDE.has(cmd.name)) return;
    (by[cat] = by[cat] || []).push(cmd.name);
  });
  // economy/betting games are listed under GAMES
  const games = [];
  for (const n of GAME_FIRST) if (commands.has(n) && !games.includes(commands.get(n).name)) games.push(commands.get(n).name);
  for (const n of by.games || []) if (!games.includes(n)) games.push(n);
  if (games.length) by.games = games;
  const known = new Set(SECTIONS.map((s) => s[0]));
  const order = [
    ...SECTIONS.filter(([k]) => by[k]?.length),
    ...Object.keys(by).filter((k) => !known.has(k) && by[k].length).sort().map((k) => [k, '✨', k[0].toUpperCase() + k.slice(1)]),
  ];
  order.forEach(([k]) => by[k].sort());
  const total = Object.values(by).reduce((n, l) => n + l.length, 0); // counted from what is really listed (no aliases, no duplicates)
  return { by, order, total };
}

const header = (extra, cats, total) => {
  const owners = Array.isArray(config.ownerName) ? config.ownerName : [config.ownerName];
  return (
`╭───〔 ✦ *${String(config.botName || 'BOT').toUpperCase()}* ✦ 〕───⊷
│ 👋 @${String(extra.sender).split('@')[0]}
│ ⚡ *Prefix:* [ ${config.prefix} ]  •  🟢 *Online*
│ 🧩 *Commands:* ${total} (${cats} Categories)
│ ⏱️ *Uptime:* ${fmtUptime(process.uptime())}
│ 👑 *Owner:* ${owners[0] || 'Owner'}
╰─────────────────────────⊷
`);
};

const overview = (extra, data) => {
  let t = header(extra, data.order.length, data.total) + '\n';
  t += `╭───〔 📚 *COMMAND CATEGORIES* 〕───⊷\n`;
  data.order.forEach(([key, icon, title], i) => {
    t += `│ *${String(i + 1).padStart(2, '0')}.* ${icon} *${title}*  _(${data.by[key].length})_\n`;
  });
  t += `╰─────────────────────────⊷\n\n`;
  t += `💡 *${config.prefix}menu <number|name>*  → e.g. ${config.prefix}menu 3 / ${config.prefix}menu ${data.order[1]?.[0] || 'ai'}\n`;
  t += `💡 *${config.prefix}swipemenu*  → interactive swipe cards\n`;
  t += `💡 *${config.prefix}menu all*  → every command`;
  if (config.channelLink) t += `\n\n📢 ${config.channelLink}`;
  return t;
};

const LIMIT = 3000;      // preferred size of one message (image caption / interactive body)
const HARD_LIMIT = 4000; // only used by very large categories in compact form (see section())
/**
 * Commands of one category in ONE block. Preferred: one per line; when that is too long 2..10 per line;
 * when even that is too long (huge categories) a compact list without bullets up to HARD_LIMIT;
 * if it still does not fit, the last names are replaced by "+N more" (use `.menu all`).
 */
const section = (extra, data, key, room = LIMIT, hard = HARD_LIMIT) => {
  const [, icon, title] = data.order.find(([k]) => k === key);
  const list = data.by[key];
  const head = `╭───〔 ${icon} *${title.toUpperCase()}* (${list.length}) 〕───⊷\n`;
  const tail = `╰─────────────────────────⊷\n`;
  const names = list.map((n) => `${config.prefix}${n}`);
  const build = (items, per, bullet) => {
    let body = '';
    for (let i = 0; i < items.length; i += per) body += (bullet ? '│ • ' : '│ ') + items.slice(i, i + per).join(bullet ? '  • ' : '  ') + '\n';
    return body;
  };
  for (const per of [1, 2, 3, 4, 5, 6, 8, 10]) {
    const body = build(names, per, true);
    if ((head + body + tail).length <= room) return head + body + tail;
  }
  const compact = build(names, 10, false);
  if ((head + compact + tail).length <= Math.max(room, hard)) return head + compact + tail;
  const cap = Math.max(room, hard) - head.length - tail.length - 60;
  let kept = names.length;
  while (kept > 0 && build(names.slice(0, kept), 10, false).length > cap) kept -= 5;
  return head + build(names.slice(0, Math.max(kept, 0)), 10, false) + `│ … +${names.length - Math.max(kept, 0)} more → ${config.prefix}menu all\n` + tail;
};

const footer = () => `\n> ⚡ *Powered by ${config.botName}*`;
const channelButton = () => [B.ctaUrl('🟢 WA Channel', config.channelLink || 'https://whatsapp.com/channel/0029Vb78kB48kyyJDcRGII1m')];

let cachedDefaultImg = { buf: null, expiresAt: 0 };
let cachedDefaultGif = { buf: null, expiresAt: 0 };

const menuImage = () => {
  const dir = sessionContext.sessionDir();
  const own = dir ? path.join(dir, 'menu_image.jpg') : null;
  const brandImg = adminSettings.imagePath();
  const parentDir = sessionContext.current()?.parentDir;
  const par = parentDir ? path.join(parentDir, 'menu_image.jpg') : null;
  const customCandidates = [par || own, par ? own : null, brandImg].filter(Boolean);
  for (const f of customCandidates) {
    try { if (f && fs.existsSync(f)) return fs.readFileSync(f); } catch {}
  }
  const now = Date.now();
  if (cachedDefaultImg.buf && cachedDefaultImg.expiresAt > now) return cachedDefaultImg.buf;
  const fallbackPath = path.join(__dirname, '../../utils/bot_image.jpg');
  try {
    if (fs.existsSync(fallbackPath)) {
      cachedDefaultImg = { buf: fs.readFileSync(fallbackPath), expiresAt: now + 60000 };
      return cachedDefaultImg.buf;
    }
  } catch {}
  return null;
};

/** menu animation: this session's own (database/menu_gif.mp4) or the bundled default */
const menuGif = () => {
  const own = (() => { try { return sc.dbFile('menu_gif.mp4'); } catch { return null; } })();
  if (own) {
    try { if (fs.existsSync(own)) return fs.readFileSync(own); } catch {}
  }
  const now = Date.now();
  if (cachedDefaultGif.buf && cachedDefaultGif.expiresAt > now) return cachedDefaultGif.buf;
  const defaultGifPath = path.join(__dirname, '../../utils/menu_default.mp4');
  try {
    if (fs.existsSync(defaultGifPath)) {
      cachedDefaultGif = { buf: fs.readFileSync(defaultGifPath), expiresAt: now + 60000 };
      return cachedDefaultGif.buf;
    }
  } catch {}
  return null;
};
const style = () => {
  if (config.menuButtons === false) return 'text';
  const v = String(config.menuStyle || 'gif').toLowerCase();
  return ['gif', 'image', 'text'].includes(v) ? v : 'gif';
};

const splitText = (text, max = 3500) => {
  const parts = [];
  let buf = '';
  for (const block of text.split('\n\n')) {
    if ((buf + block).length > max && buf) { parts.push(buf); buf = ''; }
    buf += (buf ? '\n\n' : '') + block;
  }
  if (buf) parts.push(buf);
  return parts;
};

/** text-only/plain mode and fallback */
async function sendPlain(sock, msg, extra, text, image) {
  const contextInfo = channelCtx();
  if (image && text.length <= HARD_LIMIT) {
    return sock.sendMessage(extra.from, { image, caption: text, mentions: [extra.sender], contextInfo }, { quoted: msg });
  }
  if (image) await sock.sendMessage(extra.from, { image, caption: text.slice(0, 1000), mentions: [extra.sender], contextInfo }, { quoted: msg });
  for (const [i, p] of splitText(text).entries()) {
    await sock.sendMessage(extra.from, { text: p, mentions: [extra.sender], contextInfo: !image && i === 0 ? contextInfo : undefined }, { quoted: msg });
  }
}

/** buttons mode: ONE message = image + text + buttons */
async function sendWithButtons(sock, msg, extra, { body, image, buttons }) {
  const content = { text: body, footer: config.botName || 'Bot', interactiveButtons: buttons };
  if (image) content.image = { buffer: image };
  await sendInteractiveMessage(sock, extra.from, content, { quoted: msg });
}

module.exports = {
  name: 'menu',
  aliases: ['help', 'commands'],
  category: 'general',
  description: 'Show all available commands',
  usage: '.menu [category|number|all]',

  async execute(sock, msg, args, extra) {
    try {
      const data = collect(extra);
      const arg = String(args[0] || '').toLowerCase().trim();
      const useButtons = config.menuButtons !== false;
      const image = menuImage();
      const hdr = header(extra, data.order.length, data.total);

      // ── single command help ──
      const resolve = () => {
        const idx = /^\d+$/.test(arg) ? Number(arg) - 1 : data.order.findIndex(([k, , title]) => k === arg || title.toLowerCase() === arg);
        return data.order[idx];
      };

      if (arg === 'all') return sendPlain(sock, msg, extra, data.order.map(([key]) => section(extra, data, key)).reduce((a, b) => a + '\n' + b, hdr), image);

      if (arg && !resolve()) {
        const cmd = loadCommands().get(arg.replace(/^\W+/, ''));
        const text = cmd
          ? `╭━〔 ${config.prefix}${cmd.name} 〕\n┃ 📝 ${cmd.description || '-'}\n┃ 🧾 ${cmd.usage || config.prefix + cmd.name}\n┃ 📂 ${cmd.category || '-'}` +
            (cmd.aliases?.length ? `\n┃ 🔁 ${cmd.aliases.map((a) => config.prefix + a).join('  ')}` : '') + `\n╰━━━━━━━━━━`
          : `❌ Category not found.\n\nUse ${config.prefix}menu to see the list.`;
        return sock.sendMessage(extra.from, { text }, { quoted: msg });
      }

      // ── overview ──
      if (!arg) {
        const st = style();
        if (st === 'text') return sendPlain(sock, msg, extra, overview(extra, data), image);
        const rows = data.order.map(([key, icon, title]) => ({ id: `mnu_${key}`, title: `${icon} ${title}`.slice(0, 24), description: `${data.by[key].length} commands` }));
        const sections = [];
        for (let i = 0; i < rows.length; i += 8) sections.push({ title: rows.length > 8 ? `Categories ${i / 8 + 1}` : 'Categories', rows: rows.slice(i, i + 8) });
        const listButtons = [B.singleSelect('📚 Categories', sections), ...channelButton()];
        // GIF theme: the animation carries the whole overview, the list below opens a category
        if (st === 'gif') {
          const gif = menuGif();
          if (gif) {
            try {
              await sock.sendMessage(extra.from, { video: gif, gifPlayback: true, mimetype: 'video/mp4', caption: overview(extra, data), mentions: [extra.sender], contextInfo: channelCtx() }, { quoted: msg });
              try {
                return await sendWithButtons(sock, msg, extra, { body: '👇 *Choose a category*', image: null, buttons: listButtons });
              } catch (e) { return; } // the GIF already shows the full menu as text
            } catch (e) { console.error('[menu] gif failed, image menu used:', e.message); }
          }
        }
        const body = hdr + `\n👇 Choose a category from the list below.`;
        try {
          return await sendWithButtons(sock, msg, extra, { body, image, buttons: listButtons });
        } catch (e) {
          console.error('[menu] buttons failed, text menu used:', e.message);
          return sendPlain(sock, msg, extra, overview(extra, data), image);
        }
      }

      // ── one category: ONE message = image + bot info + category + commands + buttons ──
      const entry = resolve();
      const room = LIMIT - hdr.length - footer().length - 20;
      const hard = HARD_LIMIT - hdr.length - footer().length - 20;
      const text = hdr + '\n' + section(extra, data, entry[0], room, hard) + footer();
      if (style() === 'text') return sendPlain(sock, msg, extra, text + `\n↩️ ${config.prefix}menu  → all categories`, image);
      try {
        return await sendWithButtons(sock, msg, extra, {
          body: text, image,
          buttons: [B.quickReply('⬅️ Back to menu', 'mnu_home'), ...channelButton()],
        });
      } catch (e) {
        console.error('[menu] category buttons failed:', e.message);
        return sendPlain(sock, msg, extra, text + `\n↩️ ${config.prefix}menu  → all categories`, image);
      }
    } catch (error) {
      await extra.reply(`❌ Error: ${error.message}`);
    }
  },
};
