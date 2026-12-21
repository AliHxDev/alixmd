import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ffx = require('./ffx.cjs');

test('ffx normalizeFfmpegArgs injects -threads 1 unless already specified', () => {
  assert.deepEqual(ffx.normalizeFfmpegArgs(['-vf', 'scale=320:-1']), ['-threads', '1', '-vf', 'scale=320:-1']);
  assert.deepEqual(ffx.normalizeFfmpegArgs(['-threads', '2', '-c:v', 'libx264']), ['-threads', '2', '-c:v', 'libx264']);
});

test('ffx readStreamWithLimit buffers within limit and aborts immediately when exceeding maxBytes', async () => {
  async function* smallStream() {
    yield Buffer.from('hello ');
    yield Buffer.from('world');
  }
  const ok = await ffx.readStreamWithLimit(smallStream(), 32, 'image');
  assert.equal(ok.toString('utf8'), 'hello world');

  let destroyed = false;
  const bigStream: any = {
    destroy() {
      destroyed = true;
    },
    async *[Symbol.asyncIterator]() {
      yield Buffer.alloc(10);
      yield Buffer.alloc(10);
      yield Buffer.alloc(10);
    },
  };
  await assert.rejects(
    () => ffx.readStreamWithLimit(bigStream, 15, 'video'),
    /too large/i
  );
  assert.equal(destroyed, true);
  assert.ok(ffx.MAX_MEDIA_INPUT_BYTES > 0 && ffx.MAX_MEDIA_INPUT_BYTES <= 30 * 1024 * 1024);
});
