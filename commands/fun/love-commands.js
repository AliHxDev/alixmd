// 💞 the bot — Cute Love & Friendship Commands
// Fun-only messages; no real compatibility is claimed.
const { define: cmd } = require('../../utils/adapter');
const config = require('../../utils/adapterSettings');

const heartLine = '♡ ─────── 💗 ─────── ♡';
function getMentioned(mek) {
  return mek?.message?.extendedTextMessage?.contextInfo?.mentionedJid || [];
}
function tag(jid) { return `@${String(jid || '').split('@')[0]}`; }
function pick(arr) { return arr[Math.floor(Math.random() * arr.length)]; }

cmd({ pattern: 'lovemeter', alias: ['lovepercent'], desc: 'Fun random love/friendship meter', category: 'fun', react: '💘', use: '.lovemeter @user' }, async (conn, mek, m, ctx) => {
  const target = getMentioned(mek)[0] || ctx.sender;
  const score = Math.floor(Math.random() * 101);
  const bar = '💗'.repeat(Math.round(score / 10)) + '🤍'.repeat(10 - Math.round(score / 10));
  const caption = score >= 80 ? 'A beautiful vibe! 🌹✨' : score >= 55 ? 'Sweet friendship energy! 🥰' : score >= 30 ? 'Cute vibes are loading… 🌸' : 'A little kindness can grow any bond! 🌱';
  const msg = `╭━━━〔 💘 𝐋𝐎𝐕𝐄 𝐌𝐄𝐓𝐄𝐑 💘 〕━━━╮\n\n  👤 Person: ${tag(target)}\n  📊 Fun score: *${score}%*\n  ${bar}\n\n  🌷 ${caption}\n  _Just for fun — not a real compatibility test._\n\n╰━━━〔 💞 𝐊𝐄𝐄𝐏 𝐈𝐓 𝐊𝐈𝐍𝐃 〕━━━╯\n\n      💗 *${config.OWNER_NAME || '' + require('../../config').botName + ''} ki taraf se* 🥲`;
  return conn.sendMessage(ctx.from, { text: msg, mentions: [target] }, { quoted: mek });
});





module.exports = require('../../utils/adapter').flush();
