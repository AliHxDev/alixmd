import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const rootDir = process.cwd();
const outFile = path.resolve(rootDir, 'dist', 'server.mjs');

async function buildServerBundle() {
  let esbuild;
  try {
    esbuild = require('esbuild');
  } catch {
    try {
      const vitePkgPath = require.resolve('vite/package.json');
      const viteRequire = createRequire(vitePkgPath);
      esbuild = viteRequire('esbuild');
    } catch (err) {
      console.warn('[build-server] esbuild not available, skipping server pre-bundle:', err?.message || err);
      process.exit(0);
    }
  }

  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  const startedAt = Date.now();

  await esbuild.build({
    entryPoints: [path.resolve(rootDir, 'server.ts')],
    outfile: outFile,
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node22',
    packages: 'external',
    sourcemap: false,
    logLevel: 'warning',
    // Keep vite external so dev-only import('vite') is never pulled into production bundle
    external: ['vite'],
  });

  const stat = fs.statSync(outFile);
  const sizeMb = (stat.size / (1024 * 1024)).toFixed(2);
  console.log(
    `[build-server] Pre-bundled production server -> dist/server.mjs (${sizeMb} MB) in ${Date.now() - startedAt}ms`
  );
}

buildServerBundle().catch((err) => {
  console.error('[build-server] Failed to bundle server.ts:', err?.message || err);
  process.exit(1);
});
