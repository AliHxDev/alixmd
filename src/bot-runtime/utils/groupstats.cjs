const statsByChat = new Map();
const MAX_TRACKED_CHATS = 150;
const MAX_USERS_PER_CHAT = 400;

function dayKey() {
  return new Date().toISOString().slice(0, 10);
}

function pruneStaleChats(today) {
  for (const [k, v] of statsByChat.entries()) {
    if (!v || v.day !== today) {
      statsByChat.delete(k);
    }
  }
  while (statsByChat.size > MAX_TRACKED_CHATS) {
    const oldest = statsByChat.keys().next().value;
    if (!oldest) break;
    statsByChat.delete(oldest);
  }
}

function recordMessage(chatId, senderJid) {
  if (!chatId || !senderJid) return;
  const today = dayKey();
  let cur = statsByChat.get(chatId);
  if (!cur || cur.day !== today) {
    cur = { day: today, total: 0, users: {}, userCount: 0 };
    statsByChat.set(chatId, cur);
    if (statsByChat.size > MAX_TRACKED_CHATS) {
      pruneStaleChats(today);
    }
  }
  cur.total += 1;
  if (cur.users[senderJid] !== undefined) {
    cur.users[senderJid] += 1;
  } else if ((cur.userCount || 0) < MAX_USERS_PER_CHAT) {
    cur.users[senderJid] = 1;
    cur.userCount = (cur.userCount || 0) + 1;
  }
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
