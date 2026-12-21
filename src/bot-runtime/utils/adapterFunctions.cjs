const axios = require('axios');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function isUrl(val) {
  return /^https?:\/\/[^\s]+/i.test(String(val || '').trim());
}

async function getBuffer(url, options = {}) {
  const maxBytes = Number(options.maxBytes) > 0 ? Number(options.maxBytes) : 20 * 1024 * 1024;
  const res = await axios.get(url, {
    responseType: 'arraybuffer',
    timeout: options.timeout || 25000,
    maxContentLength: maxBytes,
    maxBodyLength: maxBytes,
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
      ...(options.headers || {}),
    },
  });
  return Buffer.from(res.data);
}

async function fetchJson(url, options = {}) {
  const res = await axios.get(url, {
    timeout: options.timeout || 25000,
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
      ...(options.headers || {}),
    },
  });
  return res.data;
}

function runtime(seconds = process.uptime()) {
  const s = Math.floor(Number(seconds) || 0);
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return `${d ? `${d}d ` : ''}${h ? `${h}h ` : ''}${m ? `${m}m ` : ''}${sec}s`.trim();
}

module.exports = {
  getBuffer,
  sleep,
  isUrl,
  fetchJson,
  runtime,
};
