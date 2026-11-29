const statsByChat = new Map();

function dayKey() {
  return new Date().toISOString().slice(0, 10);
}

function recordMessage(chatId, senderJid) {
  if (!chatId || !senderJid) return;
  const today = dayKey();
  let cur = statsByChat.get(chatId);
  if (!cur || cur.day !== today) {
    cur = { day: today, total: 0, users: {} };
    statsByChat.set(chatId, cur);
  }
  cur.total += 1;
  cur.users[senderJid] = (cur.users[senderJid] || 0) + 1;
}

function getStats(chatId) {
  const cur = statsByChat.get(chatId);
  if (!cur || cur.day !== dayKey()) return null;
  return { total: cur.total, users: { ...cur.users } };
}

module.exports = {
  recordMessage,
  getStats,
};
