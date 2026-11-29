const axios = require('axios');

const MAX_BYTES = 45 * 1024 * 1024;

async function downloadVideo(url) {
  const res = await axios.get(url, {
    responseType: 'arraybuffer',
    timeout: 60000,
    maxContentLength: MAX_BYTES,
    headers: { 'User-Agent': 'Mozilla/5.0' },
  });
  return { buffer: Buffer.from(res.data) };
}

async function downloadFullVideoFile(url) {
  return downloadVideo(url);
}

module.exports = {
  MAX_BYTES,
  downloadVideo,
  downloadFullVideoFile,
};
