function tag(jid) {
  const num = String(jid || '').split('@')[0].split(':')[0];
  return `@${num}`;
}

async function getCardTarget(sock, msg, args, extra) {
  const ctx = msg?.message?.extendedTextMessage?.contextInfo;
  const mentioned = ctx?.mentionedJid || [];
  const targetJid = mentioned[0] || (ctx?.stanzaId ? ctx?.participant : null) || extra?.sender || msg?.key?.participant || msg?.key?.remoteJid;
  let avatarUrl = 'https://telegra.ph/file/24fa902ead26340f3df2c.png';
  try {
    const pp = await sock.profilePictureUrl(targetJid, 'image');
    if (pp) avatarUrl = pp;
  } catch {}
  return {
    jid: targetJid,
    targetJid,
    name: tag(targetJid),
    avatar: avatarUrl,
    avatarUrl,
  };
}

module.exports = {
  tag,
  getCardTarget,
};
