import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const req = createRequire(import.meta.url);
const {
  cleanSongQuery,
  pickOptimalSaavnDownloadUrl,
  scoreSaavnMatch,
  selectBestSaavnSong,
  detectNativeWhatsAppAudio,
} = req('../bot-runtime/utils/songFastUtils.cjs');

test('pickOptimalSaavnDownloadUrl prefers 160kbps over 320kbps and gracefully falls back', () => {
  const mixed = [
    { quality: '48kbps', url: 'https://aac.saavncdn.com/x_48.mp4' },
    { quality: '96kbps', url: 'https://aac.saavncdn.com/x_96.mp4' },
    { quality: '160kbps', url: 'https://aac.saavncdn.com/x_160.mp4' },
    { quality: '320kbps', url: 'https://aac.saavncdn.com/x_320.mp4' },
  ];
  assert.equal(pickOptimalSaavnDownloadUrl(mixed), 'https://aac.saavncdn.com/x_160.mp4');

  const only320 = [{ quality: '320kbps', url: 'https://cdn.example/jhol_320.mp3' }];
  assert.equal(pickOptimalSaavnDownloadUrl(only320), 'https://cdn.example/jhol_320.mp3');
  assert.equal(pickOptimalSaavnDownloadUrl([]), '');
});

test('selectBestSaavnSong ranks high-play originals above covers and rejects unrelated matches when strict', () => {
  const results = [
    {
      name: 'Kesariya (Lofi Flip)',
      playCount: 5000,
      duration: 210,
      artists: { primary: [{ name: 'VIBIE' }] },
      image: [{ url: 'https://cdn.example/lofi.jpg' }],
      downloadUrl: [{ quality: '160kbps', url: 'https://aac.saavncdn.com/lofi_160.mp4' }],
    },
    {
      name: 'Kesariya',
      playCount: 85000000,
      duration: 268,
      artists: { primary: [{ name: 'Arijit Singh' }, { name: 'Pritam' }] },
      image: [{ url: 'https://cdn.example/orig.jpg' }],
      downloadUrl: [
        { quality: '160kbps', url: 'https://aac.saavncdn.com/orig_160.mp4' },
        { quality: '320kbps', url: 'https://aac.saavncdn.com/orig_320.mp4' },
      ],
    },
  ];

  const picked = selectBestSaavnSong('kesariya', results, { requireStrongMatch: true });
  assert.ok(picked);
  assert.equal(picked.title, 'Kesariya');
  assert.equal(picked.downloadUrl, 'https://aac.saavncdn.com/orig_160.mp4');
  assert.equal(picked.isStrongMatch, true);

  // Unrelated garbage query must NOT pass requireStrongMatch
  const unrelated = selectBestSaavnSong('xyzabc12345 nonexistent song', results, { requireStrongMatch: true });
  assert.equal(unrelated, null);

  // Exact title "Pasoori" must beat partial prefix match "Pasoorian" even with higher playCount
  const pasooriResults = [
    {
      name: 'Pasoorian',
      playCount: 78604,
      duration: 200,
      artists: { primary: [{ name: 'Diljit Dosanjh' }] },
      downloadUrl: [{ quality: '160kbps', url: 'https://aac.saavncdn.com/pasoorian_160.mp4' }],
    },
    {
      name: 'Pasoori',
      playCount: 13953,
      duration: 224,
      artists: { primary: [{ name: 'Ali Sethi' }] },
      downloadUrl: [{ quality: '160kbps', url: 'https://aac.saavncdn.com/pasoori_160.mp4' }],
    },
  ];
  const pasooriPicked = selectBestSaavnSong('pasoori', pasooriResults, { requireStrongMatch: true });
  assert.ok(pasooriPicked);
  assert.equal(pasooriPicked.title, 'Pasoori');

  assert.equal(cleanSongQuery('Pasoori (Official Video) | Coke Studio'), 'Pasoori');
  assert.equal(scoreSaavnMatch('kesariya arijit', results[1]).isStrongMatch, true);
});

test('detectNativeWhatsAppAudio skips FFmpeg for native MP3, AAC MP4/M4A, and OGG while flagging WebM/video', () => {
  const mp3Buf = Buffer.concat([Buffer.from('ID3'), Buffer.alloc(64)]);
  const mp3Res = detectNativeWhatsAppAudio(mp3Buf, 'audio/mpeg', 'https://cdn.example/a.mp3');
  assert.equal(mp3Res.valid, true);
  assert.equal(mp3Res.needsTranscode, false);
  assert.equal(mp3Res.mimetype, 'audio/mpeg');
  assert.equal(mp3Res.ext, 'mp3');

  // JioSaavn AAC-LC in MP4 container (ftyp)
  const aacMp4Buf = Buffer.alloc(64);
  aacMp4Buf.write('ftypisom', 4, 'ascii');
  const aacRes = detectNativeWhatsAppAudio(aacMp4Buf, 'audio/mp4', 'https://aac.saavncdn.com/abc_160.mp4');
  assert.equal(aacRes.valid, true);
  assert.equal(aacRes.needsTranscode, false);
  assert.equal(aacRes.mimetype, 'audio/mp4');
  assert.equal(aacRes.ext, 'm4a');

  // Explicit video/mp4 must still transcode
  const vidRes = detectNativeWhatsAppAudio(aacMp4Buf, 'video/mp4', 'https://cdn.example/clip.mp4');
  assert.equal(vidRes.valid, true);
  assert.equal(vidRes.needsTranscode, true);

  // WebM must still transcode
  const webmBuf = Buffer.alloc(64);
  webmBuf.writeUInt32BE(0x1a45dfa3, 0);
  const webmRes = detectNativeWhatsAppAudio(webmBuf, 'audio/webm', 'https://cdn.example/track.webm');
  assert.equal(webmRes.valid, true);
  assert.equal(webmRes.needsTranscode, true);
  assert.equal(webmRes.inputExt, 'webm');
});
