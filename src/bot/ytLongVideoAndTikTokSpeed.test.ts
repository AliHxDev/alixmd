import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import { Readable } from 'stream';
import { createRequire } from 'module';
import { raceTikTokProvidersAndDownload, type TikTokResolvedMedia } from './autoTiktok.ts';

const req = createRequire(import.meta.url);
const ytVideoUtils = req('../bot-runtime/utils/ytVideoUtils.cjs');
const ytProxy = req('../bot-runtime/utils/ytFallbackAxios.cjs');

test('ytVideoUtils parses 1-hour durations, selects compact 360p quality, and scales resolve timeouts', () => {
  assert.equal(ytVideoUtils.parseDurationToSeconds('1:05:30'), 3930);
  assert.equal(ytVideoUtils.parseDurationToSeconds('59:59'), 3599);
  assert.equal(ytVideoUtils.parseDurationToSeconds('3600'), 3600);
  assert.equal(ytVideoUtils.parseDurationToSeconds(4200), 4200);
  assert.equal(ytVideoUtils.parseDurationToSeconds('04:12'), 252);

  assert.equal(ytVideoUtils.isLongYouTubeVideo('1:02:15'), true);
  assert.equal(ytVideoUtils.isLongYouTubeVideo('25:00'), true);
  assert.equal(ytVideoUtils.isLongYouTubeVideo('03:45'), false);

  const longQuals = ytVideoUtils.selectPreferredVideoQualities('1:10:00');
  assert.equal(longQuals[0], '360');
  assert.equal(longQuals[1], '240');

  assert.ok(ytVideoUtils.getVideoResolveTimeoutMs('1:00:00', 9000) >= 24000);
  assert.ok(ytVideoUtils.getVideoResolveTimeoutMs('25:00', 9000) >= 18000);
  assert.equal(ytVideoUtils.getVideoResolveTimeoutMs('03:30', 9000), 9000);
});

test('ytVideoUtils.streamVideoToTempFile streams valid MP4 to disk, rejects HTML on first chunk, enforces maxBytes & stall timeout, and cleans up', async () => {
  const mp4Header = Buffer.alloc(128, 0x22);
  mp4Header.write('ftypisom', 4, 'ascii');
  const mp4Body = Buffer.alloc(10 * 1024, 0x33);

  // 1) Valid multi-chunk MP4 stream -> writes to disk and cleanup() removes file
  const validStream = Readable.from([mp4Header, mp4Body]);
  const res = await ytVideoUtils.streamVideoToTempFile(validStream, 'video/mp4');
  assert.ok(fs.existsSync(res.filePath), 'Expected temp MP4 file to exist on disk');
  assert.equal(res.sizeBytes, mp4Header.length + mp4Body.length);
  res.cleanup();
  assert.equal(fs.existsSync(res.filePath), false, 'Expected cleanup() to delete temp MP4 file');

  // 2) HTML error response -> rejected immediately on first chunk
  const htmlStream = Readable.from([
    Buffer.from('<!DOCTYPE html><html><body>502 Bad Gateway</body></html>'.repeat(20)),
  ]);
  await assert.rejects(
    () => ytVideoUtils.streamVideoToTempFile(htmlStream, 'text/html'),
    /invalid or empty video stream/i
  );

  // 3) Oversized stream -> aborted live when exceeding maxBytes
  const bigStream = Readable.from([mp4Header, Buffer.alloc(20 * 1024, 0x44)]);
  await assert.rejects(
    () => ytVideoUtils.streamVideoToTempFile(bigStream, 'video/mp4', { maxBytes: 8 * 1024 }),
    /1\.9 GB/i
  );

  // 4) Stalled stream (zero bytes arriving) -> aborts on stallTimeoutMs instead of hanging forever
  const stalledStream = new Readable({ read() {} });
  await assert.rejects(
    () => ytVideoUtils.streamVideoToTempFile(stalledStream, 'video/mp4', { stallTimeoutMs: 60 }),
    /stalled/i
  );
});

test('ytFallbackAxios races multiple YouTube video providers in parallel for 1-hour videos and fails over via excludeProviders', async () => {
  const axios = req('axios');
  const origGet = axios.get;
  const origPost = axios.post;

  try {
    ytProxy.resetTiooCircuitBreaker();

    // Simulate ytdownloader.tech hanging/failing on a 1-hour video while DavidCyril responds fast
    axios.post = async () => {
      await new Promise((r) => setTimeout(r, 350));
      throw new Error('ytdownloader timeout on 1h video');
    };

    axios.get = async (url: string, cfg?: any) => {
      const u = String(url);
      if (u.startsWith('https://apis.davidcyriltech.my.id/download/ytmp4')) {
        assert.ok(cfg?.timeout >= 20000, 'Expected long 1-hour video timeout >= 20s');
        return {
          status: 200,
          data: {
            result: {
              title: '1 Hour Podcast',
              quality: '360p',
              download_url: 'https://cdn.example/1hour_david_360p.mp4',
            },
          },
        };
      }
      if (u.startsWith('https://arslan-apis-v2.vercel.app/download/ytmp4')) {
        await new Promise((r) => setTimeout(r, 40));
        return {
          status: 200,
          data: {
            status: true,
            result: {
              metadata: { title: '1 Hour Podcast', quality: '360p' },
              download: { url: 'https://cdn.example/1hour_arslan_360p.mp4' },
            },
          },
        };
      }
      throw new Error('other provider unavailable');
    };

    const started = Date.now();
    const first = await ytProxy.resolveTiooYoutube('https://www.youtube.com/watch?v=LongHour123', {
      videoOnly: true,
      durationSeconds: 3720,
      allowWhenMocked: true,
    });
    const elapsed = Date.now() - started;

    assert.equal(first.provider, 'david-ytmp4');
    assert.equal(first.mp4, 'https://cdn.example/1hour_david_360p.mp4');
    assert.ok(elapsed < 280, `Expected parallel race to finish immediately without waiting on 350ms slow provider (took ${elapsed}ms)`);

    // If first provider's CDN fails, excluding it fails over directly to arslan-ytmp4!
    const second = await ytProxy.resolveTiooYoutube('https://www.youtube.com/watch?v=LongHour123', {
      videoOnly: true,
      durationSeconds: 3720,
      allowWhenMocked: true,
      bypassCache: true,
      excludeUrls: new Set([first.mp4]),
      excludeProviders: new Set([first.provider]),
    });
    assert.equal(second.provider, 'arslan-ytmp4');
    assert.equal(second.mp4, 'https://cdn.example/1hour_arslan_360p.mp4');
  } finally {
    axios.get = origGet;
    axios.post = origPost;
    ytProxy.resetTiooCircuitBreaker();
  }
});

test('raceTikTokProvidersAndDownload races providers in parallel (never stalled by slow/dead provider) and parallelizes slideshows', async () => {
  const validBuf = Buffer.alloc(16 * 1024, 0x55);
  validBuf.write('ftypisom', 4, 'ascii');

  // 1) Slow/dead Provider 1 (600ms) + fast Provider 2 (10ms, dead CDN) + fast Provider 3 (25ms, healthy CDN)
  const started = Date.now();
  const result = await raceTikTokProvidersAndDownload(
    [
      {
        name: 'slow-broken',
        fn: async () => {
          await new Promise((r) => setTimeout(r, 600));
          return null;
        },
      },
      {
        name: 'fast-dead-cdn',
        fn: async (): Promise<TikTokResolvedMedia> => ({
          url: 'https://vt.tiktok.com/fast1/',
          hdUrl: 'https://dead.cdn/fail.mp4',
          provider: 'fast-dead-cdn',
        }),
      },
      {
        name: 'fast-healthy',
        fn: async (): Promise<TikTokResolvedMedia> => {
          await new Promise((r) => setTimeout(r, 20));
          return {
            url: 'https://vt.tiktok.com/fast1/',
            hdUrl: 'https://ok.cdn/video.mp4',
            provider: 'fast-healthy',
          };
        },
      },
    ],
    'https://vt.tiktok.com/fast1/',
    {
      downloadVideo: async (media) => {
        if (media.hdUrl?.includes('dead.cdn')) {
          throw new Error('403 Forbidden');
        }
        return {
          buffer: validBuf,
          isHd: true,
          sourceUrl: media.hdUrl!,
          sizeBytes: validBuf.length,
        };
      },
    }
  );
  const elapsed = Date.now() - started;

  assert.equal(result.kind, 'video');
  assert.equal(result.media.provider, 'fast-healthy');
  assert.equal(result.video?.sizeBytes, validBuf.length);
  assert.ok(elapsed < 300, `Expected parallel TikTok race to finish fast without waiting 600ms on slow provider (took ${elapsed}ms)`);

  // 2) Photo slideshow downloads run in parallel (4 images * 50ms each should finish well under 150ms!)
  const slideStart = Date.now();
  const slideResult = await raceTikTokProvidersAndDownload(
    [
      {
        name: 'slideshow-provider',
        fn: async (): Promise<TikTokResolvedMedia> => ({
          url: 'https://vt.tiktok.com/slide1/',
          images: ['https://img/1.jpg', 'https://img/2.jpg', 'https://img/3.jpg', 'https://img/4.jpg'],
          provider: 'slideshow-provider',
        }),
      },
    ],
    'https://vt.tiktok.com/slide1/',
    {
      downloadImage: async () => {
        await new Promise((r) => setTimeout(r, 50));
        return Buffer.alloc(2048, 0xaa);
      },
    }
  );
  const slideElapsed = Date.now() - slideStart;

  assert.equal(slideResult.kind, 'slideshow');
  assert.equal(slideResult.images?.length, 4);
  assert.ok(slideElapsed < 170, `Expected 4 slideshow images to download in parallel (took ${slideElapsed}ms)`);
});
