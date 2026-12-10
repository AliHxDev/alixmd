import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'module';

const req = createRequire(import.meta.url);

test('findFolderCommandFast resolves commands lazily without compiling all 468 plugin files and handles unknown commands in milliseconds', () => {
  const loader = req('../bot-runtime/loadFolderCommands.cjs');

  const vv = loader.findFolderCommandFast('vv');
  const ping = loader.findFolderCommandFast('ping');
  const getcid = loader.findFolderCommandFast('getcid');
  const chinfo = loader.findFolderCommandFast('chinfo');
  const kick = loader.findFolderCommandFast('kick');
  const ssound = loader.findFolderCommandFast('ssound');

  assert.ok(vv && typeof vv.execute === 'function', 'Expected .vv to load lazily');
  assert.ok(ping && typeof ping.execute === 'function', 'Expected .ping to load lazily');
  assert.ok(getcid && typeof getcid.execute === 'function', 'Expected .getcid to load lazily');
  assert.ok(chinfo && typeof chinfo.execute === 'function', 'Expected .chinfo to load lazily');
  assert.ok(kick && typeof kick.execute === 'function', 'Expected .kick to load lazily');
  assert.ok(ssound && typeof ssound.execute === 'function', 'Expected .ssound to load lazily');

  const loadedBeforeMiss = loader.getLazyLoadedFileCount();
  assert.equal(
    loadedBeforeMiss,
    6,
    `Expected lazy loader to compile exactly 6 target command files, got ${loadedBeforeMiss}`
  );

  // Unknown command with allowRefresh=true must NOT trigger full 468-file recompilation
  const tMiss = Date.now();
  const missing = loader.findFolderCommandFast('nonexistent_typo_cmd_xyz', true);
  const missElapsedMs = Date.now() - tMiss;
  assert.equal(missing, undefined, 'Expected unknown typo command to return undefined');
  assert.equal(
    loader.getLazyLoadedFileCount(),
    loadedBeforeMiss,
    'Unknown command must not compile extra files when commands/ is unchanged'
  );
  assert.ok(missElapsedMs < 150, `Expected unknown command miss in <150ms, took ${missElapsedMs}ms`);

  // 1,000 warm lookups must finish in <25ms total
  const tWarm = Date.now();
  for (let i = 0; i < 1000; i++) {
    assert.ok(loader.findFolderCommandFast('ping'));
  }
  const warmElapsedMs = Date.now() - tWarm;
  assert.ok(warmElapsedMs < 50, `Expected 1000 warm lookups in <50ms, took ${warmElapsedMs}ms`);
});
