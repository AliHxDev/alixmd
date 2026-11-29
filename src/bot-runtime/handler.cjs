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
    return (meta?.participants || []).some((p) => {
      const pNum = normalizeNum(p.id) || normalizeNum(p.phoneNumber);
      const isAdm = p.admin === 'admin' || p.admin === 'superadmin';
      return isAdm && (p.id === participantJid || (num && pNum === num));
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
