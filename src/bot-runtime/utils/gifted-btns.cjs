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

async function sendInteractiveMessage(sock, jid, content, opts = {}) {
  try {
    if (gifted && typeof gifted.sendInteractiveMessage === 'function') {
      return await gifted.sendInteractiveMessage(sock, jid, content, opts);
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
      return await gifted.sendButtons(sock, jid, content, opts);
    }
  } catch {}
  return sock.sendMessage(jid, { text: content?.text || '' }, opts);
}

module.exports = {
  sendInteractiveMessage,
  sendButtons,
  buttons,
};
