const axios = require('axios');
const config = require('../config.cjs');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0.0.0 Safari/537.36';

function getMediaApiConfig() {
  return {
    baseUrl: config.knightApiUrl || 'https://api.giftedtech.co.ke',
    apiKey: config.knightApiKey || 'gifted',
  };
}

function maskKey(k) {
  const s = String(k || '');
  if (s.length <= 4) return '****';
  return s.slice(0, 2) + '***' + s.slice(-2);
}

async function knightDownload(endpoint, params = {}, opts = {}) {
  const { baseUrl, apiKey } = getMediaApiConfig();
  const cleanEp = String(endpoint || '').startsWith('/') ? endpoint : `/${endpoint}`;
  const fullUrl = `${baseUrl.replace(/\/+$/, '')}${cleanEp}`;
  const res = await axios.get(fullUrl, {
    params: { apikey: apiKey, ...params },
    timeout: opts.timeout || 45000,
    headers: { 'User-Agent': UA },
  });
  const data = res.data;
  const result = data?.result || data?.data || data;
  return {
    download: result?.download_url || result?.download || result?.url || result?.video || result?.audio || null,
    title: result?.title || '',
    raw: result,
  };
}

module.exports = {
  knightDownload,
  getMediaApiConfig,
  maskKey,
  UA,
};
