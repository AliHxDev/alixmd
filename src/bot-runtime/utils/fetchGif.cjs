const axios = require('axios');
const ffx = require('./ffx.cjs');

async function fetchGif(urlOrCategory) {
  const str = String(urlOrCategory || '').trim();
  if (/^https?:\/\//i.test(str)) {
    const res = await axios.get(str, {
      responseType: 'arraybuffer',
      timeout: 20000,
      maxContentLength: 15 * 1024 * 1024,
      maxBodyLength: 15 * 1024 * 1024,
    });
    return Buffer.from(res.data);
  }
  const r = await axios.get(`https://api.waifu.pics/sfw/${encodeURIComponent(str || 'hug')}`, { timeout: 10000 });
  if (!r.data?.url) throw new Error('No GIF found');
  const bufRes = await axios.get(r.data.url, {
    responseType: 'arraybuffer',
    timeout: 20000,
    maxContentLength: 15 * 1024 * 1024,
    maxBodyLength: 15 * 1024 * 1024,
  });
  return Buffer.from(bufRes.data);
}

async function gifToVideo(gifBuffer) {
  return ffx.run(
    gifBuffer,
    'gif',
    ['-movflags', 'faststart', '-pix_fmt', 'yuv420p', '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2'],
    'mp4'
  );
}

module.exports = { fetchGif, gifToVideo };
