const sharp = require('sharp');
const axios = require('axios');

async function fitWhatsAppImage(input, maxSize = 1280) {
  let buf = input;
  if (typeof input === 'string' && /^https?:\/\//i.test(input)) {
    const r = await axios.get(input, {
      responseType: 'arraybuffer',
      timeout: 20000,
      maxContentLength: 15 * 1024 * 1024,
      maxBodyLength: 15 * 1024 * 1024,
    });
    buf = Buffer.from(r.data);
  }
  return sharp(buf)
    .resize({ width: maxSize, height: maxSize, fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 86 })
    .toBuffer();
}

module.exports = { fitWhatsAppImage };
