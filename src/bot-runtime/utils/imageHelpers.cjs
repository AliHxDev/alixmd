const { uploadToCatbox } = require('./catbox.cjs');

async function uploadImageBuffer(buffer, filename = 'image.jpg') {
  return uploadToCatbox(buffer, filename);
}

module.exports = { uploadImageBuffer };
