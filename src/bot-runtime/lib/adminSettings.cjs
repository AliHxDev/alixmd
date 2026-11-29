const fs = require('fs');
const path = require('path');
const database = require('../database.cjs');

const DATA_ROOT = process.env.DATA_DIR
  ? path.resolve(process.env.DATA_DIR)
  : path.resolve(process.cwd(), 'data');
const OVERRIDES_KEY = 'admin_settings_overrides';
const MENU_IMG_PATH = path.join(DATA_ROOT, 'assets', 'admin_menu_image.jpg');

function getOverrides() {
  return database.getGlobalSetting(OVERRIDES_KEY, {}) || {};
}

function isOverridden(key) {
  const ov = getOverrides();
  return key in ov;
}

function set(base, key, value) {
  const ov = getOverrides();
  const normalized = key === 'ownerName' && !Array.isArray(value) ? [String(value)] : value;
  ov[key] = normalized;
  database.setGlobalSetting(OVERRIDES_KEY, ov);
  if (base && typeof base === 'object') {
    base[key] = normalized;
  }
  return normalized;
}

function reset(base, key) {
  const ov = getOverrides();
  delete ov[key];
  database.setGlobalSetting(OVERRIDES_KEY, ov);
  return base?.[key];
}

function setImage(buf) {
  try {
    if (!buf) {
      if (fs.existsSync(MENU_IMG_PATH)) fs.unlinkSync(MENU_IMG_PATH);
      return null;
    }
    fs.mkdirSync(path.dirname(MENU_IMG_PATH), { recursive: true });
    fs.writeFileSync(MENU_IMG_PATH, buf);
    return MENU_IMG_PATH;
  } catch {
    return null;
  }
}

function imagePath() {
  if (fs.existsSync(MENU_IMG_PATH)) return MENU_IMG_PATH;
  const fallback = path.resolve(
    process.cwd(),
    'public',
    'assets',
    'aistudio',
    'media-generation-i-have-provided-you-with-two-p-0-5019ea9d-5025-4684-9024-5178e6421f3a_57c743b8.webp'
  );
  return fs.existsSync(fallback) ? fallback : null;
}

function setFlag(key, val) {
  return database.setGlobalSetting(`admin_flag_${key}`, val);
}

module.exports = {
  isOverridden,
  set,
  reset,
  setImage,
  imagePath,
  setFlag,
};
