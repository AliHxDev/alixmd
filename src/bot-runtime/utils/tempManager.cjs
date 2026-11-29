const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const TEMP_DIR = path.join(os.tmpdir(), 'alixmd-bot-tmp');

function getTempDir() {
  try {
    fs.mkdirSync(TEMP_DIR, { recursive: true });
  } catch {}
  return TEMP_DIR;
}

function createTempFile(ext = 'tmp') {
  const dir = getTempDir();
  const cleanExt = String(ext || 'tmp').replace(/^\./, '');
  return path.join(dir, `${Date.now()}_${crypto.randomBytes(4).toString('hex')}.${cleanExt}`);
}

function deleteTempFile(filePath) {
  if (!filePath) return;
  try {
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
  } catch {}
}

module.exports = {
  getTempDir,
  createTempFile,
  deleteTempFile,
};
