const cache = new Map();
const TTL_MS = 60000;
const MAX_CACHED_GROUPS = 80;

function evictStaleOrExcess(now = Date.now()) {
  for (const [k, v] of cache.entries()) {
    if (!v || now - v.at >= TTL_MS) {
      cache.delete(k);
    }
  }
  while (cache.size > MAX_CACHED_GROUPS) {
    const oldest = cache.keys().next().value;
    if (!oldest) break;
    cache.delete(oldest);
  }
}

async function getCachedGroupMetadata(sock, groupId, force = false) {
  if (!groupId || !sock?.groupMetadata) return null;
  const now = Date.now();
  const hit = cache.get(groupId);
  if (!force && hit && now - hit.at < TTL_MS) return hit.meta;
  const meta = await sock.groupMetadata(groupId);
  if (meta) {
    cache.delete(groupId);
    cache.set(groupId, { meta, at: now });
    if (cache.size > MAX_CACHED_GROUPS) {
      evictStaleOrExcess(now);
    }
  }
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
