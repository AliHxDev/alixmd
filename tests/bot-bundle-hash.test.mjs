import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { computeFrontendSourceHash, isBotBundleStale } from '../scripts/bot-bundle-hash.mjs';

test('computeFrontendSourceHash changes when frontend src changes and ignores server/bot dirs', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bot-bundle-hash-'));
  try {
    fs.mkdirSync(path.join(tmpDir, 'src', 'components'), { recursive: true });
    fs.mkdirSync(path.join(tmpDir, 'src', 'server'), { recursive: true });
    fs.writeFileSync(path.join(tmpDir, 'index.html'), '<title>v1</title>');
    fs.writeFileSync(path.join(tmpDir, 'src', 'components', 'Admin.tsx'), 'export const A = 1;');
    fs.writeFileSync(path.join(tmpDir, 'src', 'server', 'routes.ts'), 'export const R = 1;');

    const hash1 = computeFrontendSourceHash(tmpDir);
    assert.equal(hash1.length, 16);

    // Server-only changes should not invalidate frontend bundle hash
    fs.writeFileSync(path.join(tmpDir, 'src', 'server', 'routes.ts'), 'export const R = 2;');
    assert.equal(computeFrontendSourceHash(tmpDir), hash1);

    // Frontend component edit MUST change the hash
    fs.writeFileSync(path.join(tmpDir, 'src', 'components', 'Admin.tsx'), 'export const A = 2;');
    const hash2 = computeFrontendSourceHash(tmpDir);
    assert.notEqual(hash2, hash1);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('isBotBundleStale detects missing or outdated .source-hash and passes when up-to-date', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bot-bundle-stale-'));
  try {
    fs.mkdirSync(path.join(tmpDir, 'src'), { recursive: true });
    fs.writeFileSync(path.join(tmpDir, 'src', 'App.tsx'), 'export default function App() {}');
    const hash = computeFrontendSourceHash(tmpDir);

    // Missing bot/ files -> stale
    assert.equal(isBotBundleStale(tmpDir, hash), true);

    // Create full bot/ bundle with matching hash -> fresh
    fs.mkdirSync(path.join(tmpDir, 'bot', 'admin'), { recursive: true });
    fs.mkdirSync(path.join(tmpDir, 'bot', 'assets'), { recursive: true });
    fs.writeFileSync(path.join(tmpDir, 'bot', 'index.html'), '<html></html>');
    fs.writeFileSync(path.join(tmpDir, 'bot', 'admin', 'index.html'), '<html></html>');
    fs.writeFileSync(path.join(tmpDir, 'bot', 'assets', 'app.js'), 'console.log(1);');
    fs.writeFileSync(path.join(tmpDir, 'bot', 'assets', 'app.css'), 'body{}');
    fs.writeFileSync(path.join(tmpDir, 'bot', '.source-hash'), `${hash}\n`);

    assert.equal(isBotBundleStale(tmpDir, hash), false);

    // Outdated hash -> stale
    fs.writeFileSync(path.join(tmpDir, 'bot', '.source-hash'), '0000000000000000\n');
    assert.equal(isBotBundleStale(tmpDir, hash), true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
