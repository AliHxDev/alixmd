const config = require('./config.cjs');
const database = require('./database.cjs');

function normalizeNum(jidOrNum) {
  return String(jidOrNum || '')
    .split('@')[0]
    .split(':')[0]
    .replace(/\D/g, '');
}

function isOwner(sender, sock) {
  const num = normalizeNum(sender);
  if (!num) return false;
  if (sock?.user?.id && normalizeNum(sock.user.id) === num) return true;
  const owners = Array.isArray(config.ownerNumber) ? config.ownerNumber : [config.ownerNumber];
  return owners.map(normalizeNum).includes(num);
}

function isSudo(sender) {
  const num = normalizeNum(sender);
  if (!num) return false;
  const sudos = [...(config.sudoNumbers || []), ...database.getSudoUsers()];
  return sudos.map(normalizeNum).includes(num);
}

async function isAdmin(sock, groupId, participantJid) {
  try {
    const meta = await sock.groupMetadata(groupId);
    const num = normalizeNum(participantJid);
    let altNum = '';
    try {
      if (String(participantJid).endsWith('@lid')) {
        const pn = await sock?.signalRepository?.lidMapping?.getPNForLID?.(participantJid);
        altNum = normalizeNum(pn);
      } else if (String(participantJid).endsWith('@s.whatsapp.net')) {
        const lid = await sock?.signalRepository?.lidMapping?.getLIDForPN?.(participantJid);
        altNum = normalizeNum(lid);
      }
    } catch {}
    return (meta?.participants || []).some((p) => {
      const pIdNum = normalizeNum(p.id);
      const pPhoneNum = normalizeNum(p.phoneNumber);
      const pLidNum = normalizeNum(p.lid);
      const isAdm = p.admin === 'admin' || p.admin === 'superadmin';
      if (!isAdm) return false;
      return (
        p.id === participantJid ||
        p.lid === participantJid ||
        (num && (pIdNum === num || pPhoneNum === num || pLidNum === num)) ||
        (altNum && (pIdNum === altNum || pPhoneNum === altNum || pLidNum === altNum))
      );
    });
  } catch {
    return false;
  }
}

module.exports = {
  normalizeNum,
  isOwner,
  isSudo,
  isAdmin,
};
