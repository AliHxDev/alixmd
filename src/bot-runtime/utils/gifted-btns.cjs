let gifted = null;
try {
  gifted = require('gifted-btns');
} catch {
  gifted = null;
}

const buttons = {
  ctaUrl: (displayText, url) => ({
    name: 'cta_url',
    buttonParamsJson: JSON.stringify({
      display_text: String(displayText || 'Open'),
      url: String(url || 'https://whatsapp.com'),
      merchant_url: String(url || 'https://whatsapp.com'),
    }),
  }),
  quickReply: (displayText, id) => ({
    name: 'quick_reply',
    buttonParamsJson: JSON.stringify({
      display_text: String(displayText || 'Select'),
      id: String(id || displayText || ''),
    }),
  }),
  copy: (displayText, copyCode) => ({
    name: 'cta_copy',
    buttonParamsJson: JSON.stringify({
      display_text: String(displayText || 'Copy'),
      copy_code: String(copyCode || ''),
    }),
  }),
  singleSelect: (title, sections) => ({
    name: 'single_select',
    buttonParamsJson: JSON.stringify({
      title: String(title || 'Select'),
      sections: Array.isArray(sections) ? sections : [],
    }),
  }),
};

function isPrivateChatJid(jid) {
  const clean = String(jid || '').trim().toLowerCase();
  if (!clean) return false;
  return (
    !clean.endsWith('@g.us') &&
    !clean.endsWith('@broadcast') &&
    !clean.endsWith('@newsletter') &&
    clean !== 'status@broadcast'
  );
}

async function sendInteractiveMessage(sock, jid, content, opts = {}) {
  try {
    if (gifted && typeof gifted.sendInteractiveMessage === 'function') {
      const payload =
        content && typeof content === 'object' && content.aimode === undefined && isPrivateChatJid(jid)
          ? { ...content, aimode: true }
          : content;
      return await gifted.sendInteractiveMessage(sock, jid, payload, opts);
    }
  } catch {}
  const text = content?.text || content?.caption || '';
  if (content?.image) {
    const img = content.image?.buffer || content.image;
    return sock.sendMessage(jid, { image: img, caption: text }, opts);
  }
  return sock.sendMessage(jid, { text }, opts);
}

async function sendButtons(sock, jid, content, opts = {}) {
  try {
    if (gifted && typeof gifted.sendButtons === 'function') {
      const payload =
        content && typeof content === 'object' && content.aimode === undefined && isPrivateChatJid(jid)
          ? { ...content, aimode: true }
          : content;
      return await gifted.sendButtons(sock, jid, payload, opts);
    }
  } catch {}
  return sock.sendMessage(jid, { text: content?.text || '' }, opts);
}

module.exports = {
  sendInteractiveMessage,
  sendButtons,
  buttons,
};
