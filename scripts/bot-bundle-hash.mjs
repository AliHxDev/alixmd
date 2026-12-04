import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

const IGNORED_DIRS = new Set(['node_modules', 'dist', '.git', 'server', 'bot']);

function collectFiles(dirPath, rootDir, out) {
  if (!fs.existsSync(dirPath)) return;
  const entries = fs.readdirSync(dirPath, { withFileTypes: true }).sort((a, b) =>
    a.name.localeCompare(b.name)
  );
  for (const entry of entries) {
    const fullPath = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      if (IGNORED_DIRS.has(entry.name)) continue;
      collectFiles(fullPath, rootDir, out);
    } else if (entry.isFile()) {
      out.push(path.relative(rootDir, fullPath));
    }
  }
}

/**
 * Computes a deterministic SHA-256 fingerprint of all frontend UI source files
 * that feed into the Vite bundle for /bot and /bot/admin.
 */
export function computeFrontendSourceHash(rootDir = process.cwd()) {
  const hash = crypto.createHash('sha256');
  const files = [];

  for (const topFile of ['index.html', 'vite.config.ts', 'scripts/sync-bot-bundle.mjs']) {
    if (fs.existsSync(path.join(rootDir, topFile))) {
      files.push(topFile);
    }
  }

  collectFiles(path.join(rootDir, 'src'), rootDir, files);
  files.sort();

  for (const relPath of files) {
    const fullPath = path.join(rootDir, relPath);
    hash.update(relPath.replace(/\\/g, '/'));
    hash.update('\0');
    hash.update(fs.readFileSync(fullPath));
    hash.update('\0');
  }

  return hash.digest('hex').slice(0, 16);
}

/**
 * Returns true if the prebuilt bot/ bundle is missing required files
 * or was built from an older frontend source hash.
 */
export function isBotBundleStale(rootDir = process.cwd(), currentHash = computeFrontendSourceHash(rootDir)) {
  const botDir = path.join(rootDir, 'bot');
  const requiredFiles = [
    path.join(botDir, 'index.html'),
    path.join(botDir, 'admin', 'index.html'),
    path.join(botDir, 'assets', 'app.js'),
    path.join(botDir, 'assets', 'app.css'),
    path.join(botDir, '.source-hash'),
  ];

  for (const f of requiredFiles) {
    if (!fs.existsSync(f)) return true;
  }

  const savedHash = fs.readFileSync(path.join(botDir, '.source-hash'), 'utf8').trim();
  return savedHash !== currentHash;
}
