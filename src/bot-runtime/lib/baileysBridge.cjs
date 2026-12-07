let cachedBaileys = null;

function setBaileys(mod) {
  if (mod) {
    cachedBaileys = mod.default && typeof mod.default === 'object' ? { ...mod.default, ...mod } : mod;
  }
}

function getBaileys() {
  if (cachedBaileys) return cachedBaileys;
  try {
    const loaded = require('@whiskeysockets/baileys');
    cachedBaileys = loaded;
    return loaded;
  } catch {
    return {};
  }
}

async function downloadContentFromMessage(...args) {
  const b = getBaileys();
  if (typeof b.downloadContentFromMessage !== 'function') {
    throw new Error('Baileys downloadContentFromMessage is not available yet');
  }
  return b.downloadContentFromMessage(...args);
}

async function downloadMediaMessage(...args) {
  const b = getBaileys();
  if (typeof b.downloadMediaMessage !== 'function') {
    throw new Error('Baileys downloadMediaMessage is not available yet');
  }
  return b.downloadMediaMessage(...args);
}

module.exports = {
  setBaileys,
  getBaileys,
  downloadContentFromMessage,
  downloadMediaMessage,
};
