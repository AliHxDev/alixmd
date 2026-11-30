import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractTikTokUrl,
  shouldAutoDownloadTikTok,
  formatCompactCount,
  formatDurationSeconds,
  formatAutoTikTokCaption,
  isValidVideoBuffer,
  MIN_TIKTOK_VIDEO_BYTES,
} from './autoTiktok.ts';

test('extractTikTokUrl detects all TikTok video, photo, and short link formats cleanly', () => {
  assert.equal(
    extractTikTokUrl('Check this out https://www.tiktok.com/@mr.ali/video/7345678901234567890?is_from_webapp=1!'),
    'https://www.tiktok.com/@mr.ali/video/7345678901234567890?is_from_webapp=1'
  );
  assert.equal(
    extractTikTokUrl('https://vt.tiktok.com/ZSY9xAbCd/'),
    'https://vt.tiktok.com/ZSY9xAbCd/'
  );
  assert.equal(
    extractTikTokUrl('Bhai ye dekh vm.tiktok.com/ZM6abc123/ mast video ha'),
    'https://vm.tiktok.com/ZM6abc123/'
  );
  assert.equal(
    extractTikTokUrl('https://www.tiktok.com/t/ZTR9xyz12/'),
    'https://www.tiktok.com/t/ZTR9xyz12/'
  );
  assert.equal(
    extractTikTokUrl('https://m.tiktok.com/v/7345678901234567890.html'),
    'https://m.tiktok.com/v/7345678901234567890.html'
  );
  assert.equal(
    extractTikTokUrl('https://www.tiktok.com/@creator/photo/7345678901234567890'),
    'https://www.tiktok.com/@creator/photo/7345678901234567890'
  );

  // Bare homepage / generic routes / non-TikTok links must NOT trigger downloads
  assert.equal(extractTikTokUrl('https://www.tiktok.com/'), null);
  assert.equal(extractTikTokUrl('https://www.tiktok.com/foryou'), null);
  assert.equal(extractTikTokUrl('https://www.tiktok.com/explore'), null);
  assert.equal(extractTikTokUrl('https://youtu.be/dQw4w9WgXcQ'), null);
  assert.equal(extractTikTokUrl('Hello everyone, how are you?'), null);
});

test('shouldAutoDownloadTikTok respects toggle and chat scope (DM / Group / All)', () => {
  const dmJid = '923001234567@s.whatsapp.net';
  const groupJid = '120363012345678901@g.us';

  assert.equal(shouldAutoDownloadTikTok({ autoTiktok: true, autoTiktokScope: 'all' }, dmJid), true);
  assert.equal(shouldAutoDownloadTikTok({ autoTiktok: true, autoTiktokScope: 'all' }, groupJid), true);

  assert.equal(shouldAutoDownloadTikTok({ autoTiktok: true, autoTiktokScope: 'dm' }, dmJid), true);
  assert.equal(shouldAutoDownloadTikTok({ autoTiktok: true, autoTiktokScope: 'dm' }, groupJid), false);

  assert.equal(shouldAutoDownloadTikTok({ autoTiktok: true, autoTiktokScope: 'group' }, dmJid), false);
  assert.equal(shouldAutoDownloadTikTok({ autoTiktok: true, autoTiktokScope: 'group' }, groupJid), true);

  assert.equal(shouldAutoDownloadTikTok({ autoTiktok: false, autoTiktokScope: 'all' }, dmJid), false);
  assert.equal(shouldAutoDownloadTikTok({ autoTiktok: false, autoTiktokScope: 'all' }, groupJid), false);
  assert.equal(shouldAutoDownloadTikTok({ autoTiktok: true, autoTiktokScope: 'all' }, 'status@broadcast'), false);
});

test('isValidVideoBuffer accepts valid binary video payloads and rejects HTML/JSON/corrupt buffers', () => {
  const validMp4 = Buffer.alloc(MIN_TIKTOK_VIDEO_BYTES + 1024, 0x11);
  // Write MP4 ftyp header
  validMp4.write('ftypisom', 4, 'ascii');
  assert.equal(isValidVideoBuffer(validMp4, 'video/mp4'), true);

  // HTML error page disguised as response -> REJECTED
  const htmlErr = Buffer.from('<!DOCTYPE html><html><body>403 Forbidden</body></html>'.repeat(300));
  assert.equal(isValidVideoBuffer(htmlErr, 'text/html'), false);
  assert.equal(isValidVideoBuffer(htmlErr, 'application/octet-stream'), false);

  // JSON error payload -> REJECTED
  const jsonErr = Buffer.from('{"error":"rate_limited","msg":"try later"}'.repeat(300));
  assert.equal(isValidVideoBuffer(jsonErr, 'application/json'), false);
  assert.equal(isValidVideoBuffer(jsonErr, ''), false);

  // Tiny buffer -> REJECTED
  assert.equal(isValidVideoBuffer(Buffer.alloc(100), 'video/mp4'), false);
});

test('formatAutoTikTokCaption, formatCompactCount, and formatDurationSeconds render VIP metadata', () => {
  assert.equal(formatCompactCount(1_520_000), '1.5M');
  assert.equal(formatCompactCount(25_000), '25K');
  assert.equal(formatCompactCount(842), '842');
  assert.equal(formatDurationSeconds(75), '1:15');
  assert.equal(formatDurationSeconds(9), '0:09');

  const caption = formatAutoTikTokCaption(
    {
      url: 'https://vt.tiktok.com/ZSY9xAbCd/',
      hdUrl: 'https://cdn.example.com/hd.mp4',
      title: 'Amazing mountain sunset view #viral',
      authorHandle: 'hamza_official',
      durationSec: 28,
      views: 1_250_000,
      likes: 94_500,
      provider: 'tikwm',
    },
    { botName: 'HAMZA MD', prefix: '!', isHd: true }
  );

  assert.ok(caption.includes('HAMZA MD • TIKTOK VIP'));
  assert.ok(caption.includes('HD 1080p • No Watermark'));
  assert.ok(caption.includes('@hamza_official'));
  assert.ok(caption.includes('1.3M'));
  assert.ok(caption.includes('!autotiktok off'));
});

test('parseSiputzxResponse and parseRuhendResponse extract real HD and SD no-watermark URLs accurately', async () => {
  const { parseSiputzxResponse, parseRuhendResponse } = await import('./autoTiktok.ts');

  const sipParsed = parseSiputzxResponse(
    {
      status: true,
      data: {
        type: 'video',
        username: 'creator1',
        author: 'Creator One',
        description: 'Cool clip',
        video: {
          hd: { url: 'https://fastdl.muscdn.app/hd.mp4', source: 'https://v16.tokcdn.com/hd.mp4' },
          sd: { url: 'https://fastdl.muscdn.app/sd.mp4', source: 'https://v16m.tiktokcdn-us.com/sd.mp4' },
        },
        images: [],
      },
    },
    'https://vt.tiktok.com/ZSY9xAbCd/'
  );
  assert.ok(sipParsed);
  assert.equal(sipParsed?.hdUrl, 'https://fastdl.muscdn.app/hd.mp4');
  assert.equal(sipParsed?.sdUrl, 'https://fastdl.muscdn.app/sd.mp4');
  assert.equal(sipParsed?.authorHandle, 'creator1');
  assert.equal(sipParsed?.provider, 'siputzx');

  const ruhendParsed = parseRuhendResponse(
    {
      title: 'Test TikTok',
      author: 'TikTok',
      username: 'tiktok',
      views: '598.732',
      like: '98.923',
      video: 'https://www.tikwm.com/video/media/play/123.mp4',
      video_hd: 'https://www.tikwm.com/video/media/hdplay/123.mp4',
    },
    'https://www.tiktok.com/@tiktok/video/123'
  );
  assert.ok(ruhendParsed);
  assert.equal(ruhendParsed?.hdUrl, 'https://www.tikwm.com/video/media/hdplay/123.mp4');
  assert.equal(ruhendParsed?.sdUrl, 'https://www.tikwm.com/video/media/play/123.mp4');
  assert.equal(ruhendParsed?.views, 598732);
  assert.equal(ruhendParsed?.likes, 98923);
});
