const sharp = require('sharp');
const ffx = require('./ffx.cjs');

async function webp2png(buffer) {
  try {
    return await sharp(buffer).png().toBuffer();
  } catch {
    return ffx.run(buffer, 'webp', ['-frames:v', '1'], 'png');
  }
}

async function webp2mp4(buffer) {
  return ffx.run(
    buffer,
    'webp',
    ['-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart'],
    'mp4'
  );
}

module.exports = {
  webp2png,
  webp2mp4,
  webp2img: webp2png,
};
