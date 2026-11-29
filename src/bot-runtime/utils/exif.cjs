const webpmux = require('node-webpmux');
const sharp = require('sharp');
const ffx = require('./ffx.cjs');

async function attachExif(webpBuffer, metadata = {}) {
  const img = new webpmux.Image();
  await img.load(webpBuffer);
  const json = {
    'sticker-pack-id': 'com.mralimd.bot',
    'sticker-pack-name': metadata.packname || 'MR ALI MD',
    'sticker-pack-publisher': metadata.author || 'MR ALI MD',
    emojis: metadata.categories || ['✨'],
  };
  const jsonBuffer = Buffer.from(JSON.stringify(json), 'utf8');
  const exifAttr = Buffer.from([
    0x49, 0x49, 0x2a, 0x00, 0x08, 0x00, 0x00, 0x00,
    0x01, 0x00, 0x41, 0x57, 0x07, 0x00, 0x00, 0x00,
    0x00, 0x00, 0x16, 0x00, 0x00, 0x00,
  ]);
  const exif = Buffer.concat([exifAttr, jsonBuffer]);
  exif.writeUIntLE(jsonBuffer.length, 14, 4);
  img.exif = exif;
  return img.save(null);
}

async function writeExifImg(buffer, metadata = {}) {
  const webp = await sharp(buffer)
    .resize(512, 512, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .webp({ quality: 80 })
    .toBuffer();
  return attachExif(webp, metadata);
}

async function writeExifVid(buffer, metadata = {}) {
  const webp = await ffx.run(
    buffer,
    'mp4',
    [
      '-vcodec', 'libwebp',
      '-vf', 'scale=512:512:force_original_aspect_ratio=decrease,fps=15,pad=512:512:-1:-1:color=white@0.0',
      '-loop', '0', '-ss', '00:00:00', '-t', '00:00:08', '-preset', 'default', '-an', '-vsync', '0',
    ],
    'webp'
  );
  return attachExif(webp, metadata);
}

module.exports = {
  writeExifImg,
  writeExifVid,
  attachExif,
};
