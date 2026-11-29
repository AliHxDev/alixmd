const axios = require('axios');
const path = require('path');

async function fetchCode(url) {
  const res = await axios.get(url, { timeout: 15000, responseType: 'text' });
  const fileName = path.basename(String(url).split('?')[0]) || 'plugin.js';
  return { code: String(res.data || ''), fileName };
}

module.exports = { fetchCode };
