const { uploadToCatbox } = require('./catbox.cjs');

async function uploadImageBuffer(buffer, filename = 'image.jpg') {
  try {
    return await uploadToCatbox(buffer, filename);
  } catch {
    return null;
  }
}

module.exports = { uploadImageBuffer };

