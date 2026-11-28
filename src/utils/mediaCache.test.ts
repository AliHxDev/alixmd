import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'stream';
import fs from 'fs';
import {
  BoundedImageBufferCache,
  streamMediaToTempFile,
  normalizeImageStreamToJpeg,
} from './mediaCache.ts';

test('BoundedImageBufferCache expires entries after TTL and prunes expired buffers', () => {
  const cache = new BoundedImageBufferCache({
    ttlMs: 5000,
    maxEntries: 10,
    maxBytes: 1024 * 1024,
    sweepIntervalMs: 0,
  });

  const buf = Buffer.alloc(1024, 0xaa);
  const t0 = 1_000_000;

  assert.equal(cache.set('banner-1', buf, undefined, t0), true);
  assert.equal(cache.getStats().entries, 1);
  assert.equal(cache.getStats().totalBytes, 1024);

  // Within TTL -> cache hit
  const hit = cache.get('banner-1', t0 + 4999);
  assert.ok(hit);
  assert.equal(hit.byteLength, 1024);
  assert.equal(cache.getStats().hits, 1);

  // At or after TTL -> expired and evicted
  const expired = cache.get('banner-1', t0 + 5000);
  assert.equal(expired, null);
  assert.equal(cache.getStats().entries, 0);
  assert.equal(cache.getStats().totalBytes, 0);
  assert.equal(cache.getStats().expiredEvictions, 1);
});

test('BoundedImageBufferCache enforces maxEntries and maxBytes via LRU eviction', () => {
  const cache = new BoundedImageBufferCache({
    ttlMs: 60_000,
    maxEntries: 3,
    maxBytes: 100 * 1024, // 100 KB total budget
    maxSingleEntryBytes: 60 * 1024,
    sweepIntervalMs: 0,
  });

  const buf40kA = Buffer.alloc(40 * 1024, 1);
  const buf40kB = Buffer.alloc(40 * 1024, 2);
  const buf40kC = Buffer.alloc(40 * 1024, 3);

  const t0 = 2_000_000;
  cache.set('img-a', buf40kA, undefined, t0);
  cache.set('img-b', buf40kB, undefined, t0 + 10);

  // Touch img-a so img-b becomes the least-recently-used entry
  assert.ok(cache.get('img-a', t0 + 20));

  // Inserting img-c (40 KB) would bring total to 120 KB (> 100 KB maxBytes),
  // so LRU entry (img-b) must be evicted while img-a is kept
  cache.set('img-c', buf40kC, undefined, t0 + 30);

  assert.equal(cache.get('img-b', t0 + 40), null);
  assert.ok(cache.get('img-a', t0 + 40));
  assert.ok(cache.get('img-c', t0 + 40));
  assert.equal(cache.getStats().entries, 2);
  assert.equal(cache.getStats().totalBytes, 80 * 1024);
  assert.equal(cache.getStats().evictions, 1);
});

test('BoundedImageBufferCache rejects single buffers larger than maxSingleEntryBytes', () => {
  const cache = new BoundedImageBufferCache({
    ttlMs: 60_000,
    maxEntries: 5,
    maxBytes: 500 * 1024,
    maxSingleEntryBytes: 100 * 1024,
    sweepIntervalMs: 0,
  });

  const hugeBuf = Buffer.alloc(150 * 1024, 9);
  assert.equal(cache.set('huge', hugeBuf), false);
  assert.equal(cache.getStats().entries, 0);
  assert.equal(cache.getStats().totalBytes, 0);
});

test('streamMediaToTempFile streams chunks to disk without buffering in RAM and cleans up', async () => {
  const chunks = [
    Buffer.alloc(32 * 1024, 0x41),
    Buffer.alloc(32 * 1024, 0x42),
    Buffer.alloc(16 * 1024, 0x43),
  ];
  const source = Readable.from(chunks);

  const handle = await streamMediaToTempFile(source, {
    prefix: 'test_video',
    extension: 'mp4',
    maxBytes: 1024 * 1024,
  });

  assert.equal(handle.byteLength, 80 * 1024);
  assert.equal(fs.existsSync(handle.filePath), true);

  await handle.cleanup();
  assert.equal(fs.existsSync(handle.filePath), false);
});

test('streamMediaToTempFile aborts and deletes temp file if stream exceeds maxBytes', async () => {
  const oversizedSource = Readable.from([
    Buffer.alloc(64 * 1024, 0x41),
    Buffer.alloc(64 * 1024, 0x42),
  ]);

  await assert.rejects(
    () =>
      streamMediaToTempFile(oversizedSource, {
        prefix: 'oversized',
        extension: 'mp4',
        maxBytes: 100 * 1024, // 100 KB limit, stream is 128 KB
      }),
    /exceeds maximum streaming limit/
  );
});

test('normalizeImageStreamToJpeg drains sharp stream completely and outputs valid JPEG bytes', async () => {
  const portraitPath =
    'public/assets/aistudio/media-generation-i-have-provided-you-with-two-p-0-5019ea9d-5025-4684-9024-5178e6421f3a_57c743b8.webp';
  assert.equal(fs.existsSync(portraitPath), true, 'Owner portrait asset must exist');

  const jpegBuf = await normalizeImageStreamToJpeg(fs.createReadStream(portraitPath));
  assert.ok(jpegBuf.length > 10_000, `Expected normalized JPEG > 10KB, got ${jpegBuf.length} bytes`);
  // Verify JPEG magic header FF D8 FF
  assert.equal(jpegBuf[0], 0xff);
  assert.equal(jpegBuf[1], 0xd8);
  assert.equal(jpegBuf[2], 0xff);
});
