function normalizeJidWithLid(jid) {
  if (!jid) return '';
  const s = String(jid).trim();
  if (s.includes('@')) return s;
  return `${s.replace(/\D/g, '')}@s.whatsapp.net`;
}

function findParticipant(participants = [], targetJid = '') {
  const num = String(targetJid || '').split('@')[0].split(':')[0].replace(/\D/g, '');
  return (participants || []).find((p) => {
    const pId = String(p.id || '').split('@')[0].split(':')[0].replace(/\D/g, '');
    const pPhone = String(p.phoneNumber || '').split('@')[0].split(':')[0].replace(/\D/g, '');
    const pLid = String(p.lid || '').split('@')[0].split(':')[0].replace(/\D/g, '');
    return (
      p.id === targetJid ||
      p.lid === targetJid ||
      (num && (pId === num || pPhone === num || pLid === num))
    );
  }) || null;
}

module.exports = {
  normalizeJidWithLid,
  findParticipant,
};
