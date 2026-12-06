import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { computeFrontendSourceHash, isBotBundleStale } from './bot-bundle-hash.mjs';

const rootDir = process.cwd();
const forceRebuild = process.argv.includes('--force');

if (
  !forceRebuild &&
  (process.env.SKIP_POSTINSTALL_BUILD === 'true' ||
    Boolean(process.env.HEROKU_APP_NAME) ||
    Boolean(process.env.DYNO) ||
    Boolean(process.env.BUILD_DIR) ||
    Boolean(process.env.SOURCE_VERSION))
) {
  console.log('[ensure-bot-bundle] Skipped during Heroku postinstall (Heroku runs npm run build next).');
  process.exit(0);
}

const viteBin = path.resolve(rootDir, 'node_modules', 'vite', 'bin', 'vite.js');
const syncScript = path.resolve(rootDir, 'scripts', 'sync-bot-bundle.mjs');

if (!fs.existsSync(viteBin) || !fs.existsSync(syncScript)) {
  console.log('[ensure-bot-bundle] Vite or sync script not installed yet; skipping.');
  process.exit(0);
}

const currentHash = computeFrontendSourceHash(rootDir);
const stale = forceRebuild || isBotBundleStale(rootDir, currentHash);

if (!stale) {
  console.log(`[ensure-bot-bundle] Bot & Admin UI bundle is already up-to-date (${currentHash}).`);
  process.exit(0);
}

console.log(
  `[ensure-bot-bundle] Frontend source changed (${currentHash}). Rebuilding /bot and /bot/admin UI bundle...`
);

try {
  execFileSync(process.execPath, [viteBin, 'build'], {
    cwd: rootDir,
    stdio: 'inherit',
    env: {
      ...process.env,
    },
  });
  execFileSync(process.execPath, [syncScript], {
    cwd: rootDir,
    stdio: 'inherit',
  });
} catch (err) {
  console.error('[ensure-bot-bundle] Failed to rebuild /bot UI bundle:', err?.message || err);
  if (process.env.CI === 'true') {
    process.exit(1);
  }
}
