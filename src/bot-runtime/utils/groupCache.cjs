const cache = new Map();
const TTL_MS = 60000;

async function getCachedGroupMetadata(sock, groupId, force = false) {
  if (!groupId || !sock?.groupMetadata) return null;
  const now = Date.now();
  const hit = cache.get(groupId);
  if (!force && hit && now - hit.at < TTL_MS) return hit.meta;
  const meta = await sock.groupMetadata(groupId);
  cache.set(groupId, { meta, at: now });
  return meta;
}

function invalidateGroupCache(groupId) {
  if (groupId) cache.delete(groupId);
  else cache.clear();
}

async function isAdmin(sock, groupId, userJid) {
  try {
    const meta = await getCachedGroupMetadata(sock, groupId);
    const num = String(userJid || '').split('@')[0].split(':')[0].replace(/\D/g, '');
    return (meta?.participants || []).some((p) => {
      const pNum = String(p.id || '').split('@')[0].split(':')[0].replace(/\D/g, '');
      const adm = p.admin === 'admin' || p.admin === 'superadmin';
      return adm && (p.id === userJid || (num && pNum === num));
    });
  } catch {
    return false;
  }
}

module.exports = {
  getCachedGroupMetadata,
  invalidateGroupCache,
  isAdmin,
};
