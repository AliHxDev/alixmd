const sharp = require('sharp');
const { webp2mp4, webp2png } = require('./webp2mp4.cjs');

async function convertStickerToImage(stickerBuffer) {
  try {
    return await webp2png(stickerBuffer);
  } catch {
    return sharp(stickerBuffer).png().toBuffer();
  }
}

async function createSticker(imageBuffer, opts = {}) {
  return sharp(imageBuffer)
    .resize(512, 512, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .webp({ quality: opts.quality || 80 })
    .toBuffer();
}

module.exports = {
  convertStickerToImage,
  createSticker,
  webp2mp4,
};
