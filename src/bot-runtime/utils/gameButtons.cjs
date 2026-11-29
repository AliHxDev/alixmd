function cleanNum(jid) {
  return String(jid || '').split('@')[0].split(':')[0].replace(/\D/g, '');
}

function withOwner(id, ownerJid) {
  const num = cleanNum(ownerJid);
  return num ? `${id}__u${num}` : id;
}

function isGameButtonId(id) {
  return typeof id === 'string' && id.includes('__u');
}

function isButtonOwner(id, senderJid) {
  const m = String(id || '').match(/__u(\d+)$/);
  if (!m) return true;
  return m[1] === cleanNum(senderJid);
}

module.exports = {
  withOwner,
  isGameButtonId,
  isButtonOwner,
};
