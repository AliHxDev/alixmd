const tracked = new Map();
const MAX_TRACKED_GROUP_JIDS = 120;

function isGroupStatusMessage(message) {
  return Boolean(
    message?.groupStatusMentionMessage ||
    message?.groupStatusMessage ||
    message?.protocolMessage?.type === 'GROUP_MENTION'
  );
}

function record({ remoteJid, id, fromMe }) {
  if (!remoteJid || !id) return;
  const listArr = tracked.get(remoteJid) || [];
  listArr.push({ key: { remoteJid, id, fromMe: Boolean(fromMe) }, at: Date.now() });
  if (listArr.length > 30) listArr.shift();
  tracked.delete(remoteJid);
  tracked.set(remoteJid, listArr);
  while (tracked.size > MAX_TRACKED_GROUP_JIDS) {
    const oldest = tracked.keys().next().value;
    if (!oldest) break;
    tracked.delete(oldest);
  }
}

function list(remoteJid) {
  return tracked.get(remoteJid) || [];
}

function remove(remoteJid, ids = []) {
  const set = new Set(Array.isArray(ids) ? ids : [ids]);
  const next = (tracked.get(remoteJid) || []).filter((e) => !set.has(e.key.id));
  if (next.length > 0) {
    tracked.set(remoteJid, next);
  } else {
    tracked.delete(remoteJid);
  }
}

module.exports = {
  isGroupStatusMessage,
  record,
  list,
  remove,
};
