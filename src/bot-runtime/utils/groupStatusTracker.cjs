const tracked = new Map();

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
  if (listArr.length > 50) listArr.shift();
  tracked.set(remoteJid, listArr);
}

function list(remoteJid) {
  return tracked.get(remoteJid) || [];
}

function remove(remoteJid, ids = []) {
  const set = new Set(Array.isArray(ids) ? ids : [ids]);
  const next = (tracked.get(remoteJid) || []).filter((e) => !set.has(e.key.id));
  tracked.set(remoteJid, next);
}

module.exports = {
  isGroupStatusMessage,
  record,
  list,
  remove,
};
