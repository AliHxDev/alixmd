const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const BASE_DATA_DIR = process.env.DATA_DIR
  ? path.resolve(process.env.DATA_DIR)
  : path.resolve(process.cwd(), 'data');
const TEMP_DIR = path.join(BASE_DATA_DIR, '.tmp_bot_runtime');

function getTempDir() {
  try {
    fs.mkdirSync(TEMP_DIR, { recursive: true });
  } catch {}
  return TEMP_DIR;
}

function pruneStaleRuntimeTempFiles(maxAgeMs = 3 * 60 * 1000) {
  try {
    if (!fs.existsSync(TEMP_DIR)) return;
    const now = Date.now();
    for (const name of fs.readdirSync(TEMP_DIR)) {
      const fpath = path.join(TEMP_DIR, name);
      try {
        const st = fs.statSync(fpath);
        if (st.isFile() && now - st.mtimeMs > maxAgeMs) {
          fs.unlinkSync(fpath);
        }
      } catch {}
    }
  } catch {}
}

function createTempFile(ext = 'tmp') {
  const dir = getTempDir();
  pruneStaleRuntimeTempFiles();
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
  pruneStaleRuntimeTempFiles,
};
