import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const req = createRequire(import.meta.url);
const {
  cleanSongQuery,
  pickOptimalSaavnDownloadUrl,
  scoreSaavnMatch,
  selectBestSaavnSong,
  selectBestYouTubeVideo,
  selectBestAudiusTrack,
  convertJioSaavnAuthUrl,
  selectBestOfficialJioSaavnCandidate,
  detectNativeWhatsAppAudio,
} = req('../bot-runtime/utils/songFastUtils.cjs');

test('convertJioSaavnAuthUrl and selectBestOfficialJioSaavnCandidate rank official JioSaavn results and convert signed URLs to direct aac.saavncdn.com streams', () => {
  const signed =
    'https://web.saavncdn.com/663/8c3e1b7a98d4f01c8b3f20c1028c1491_96.mp4?Expires=1796580000&Signature=abc&Key-Pair-Id=APKA';
  assert.equal(
    convertJioSaavnAuthUrl(signed, '160'),
    'https://aac.saavncdn.com/663/8c3e1b7a98d4f01c8b3f20c1028c1491_160.mp4'
  );

  const rawOfficialResults = [
    {
      title: 'Kesariya (Lofi Flip)',
      play_count: '5000',
      image: 'https://c.saavncdn.com/111/lofi-150x150.jpg',
      more_info: {
        duration: '210',
        encrypted_media_url: 'ENC_LOFI',
        artistMap: { primary_artists: [{ name: 'VIBIE' }] },
      },
    },
    {
      title: 'Kesariya (From &quot;Brahmastra&quot;)',
      play_count: '85000000',
      image: 'https://c.saavncdn.com/222/orig-150x150.jpg',
      more_info: {
        duration: '268',
        encrypted_media_url: 'ENC_ORIG',
        artistMap: { primary_artists: [{ name: 'Pritam' }, { name: 'Arijit Singh' }] },
      },
    },
  ];

  const picked = selectBestOfficialJioSaavnCandidate('kesariya', rawOfficialResults, {
    requireStrongMatch: true,
  });
  assert.ok(picked);
  assert.equal(picked.encryptedMediaUrl, 'ENC_ORIG');
  assert.equal(picked.title, 'Kesariya (From "Brahmastra")');
  assert.equal(picked.artist, 'Pritam, Arijit Singh');
  assert.equal(picked.duration, '4:28');
  assert.equal(picked.thumbnail, 'https://c.saavncdn.com/222/orig-500x500.jpg');
});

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

test('detectNativeWhatsAppAudio skips FFmpeg only for genuine MP3 and OGG while flagging fragmented/progressive MP4, ADTS AAC, and WebM for MP3 transcoding', () => {
  const mp3Buf = Buffer.concat([Buffer.from('ID3'), Buffer.alloc(64)]);
  const mp3Res = detectNativeWhatsAppAudio(mp3Buf, 'audio/mpeg', 'https://cdn.example/a.mp3');
  assert.equal(mp3Res.valid, true);
  assert.equal(mp3Res.needsTranscode, false);
  assert.equal(mp3Res.mimetype, 'audio/mpeg');
  assert.equal(mp3Res.ext, 'mp3');

  // MPEG-1 Layer III frame sync (0xFF 0xFB) must pass natively
  const mpegSyncBuf = Buffer.alloc(64);
  mpegSyncBuf[0] = 0xff;
  mpegSyncBuf[1] = 0xfb;
  const mpegSyncRes = detectNativeWhatsAppAudio(mpegSyncBuf, '', '');
  assert.equal(mpegSyncRes.valid, true);
  assert.equal(mpegSyncRes.needsTranscode, false);
  assert.equal(mpegSyncRes.mimetype, 'audio/mpeg');

  // Raw ADTS AAC frame sync (0xFF 0xF1) must NOT be misclassified as MP3
  const adtsBuf = Buffer.alloc(64);
  adtsBuf[0] = 0xff;
  adtsBuf[1] = 0xf1;
  const adtsRes = detectNativeWhatsAppAudio(adtsBuf, '', '');
  assert.equal(adtsRes.valid, true);
  assert.equal(adtsRes.needsTranscode, true);
  assert.equal(adtsRes.inputExt, 'aac');
  assert.equal(adtsRes.mimetype, 'audio/mpeg');

  // Native OGG/Opus skips FFmpeg
  const oggBuf = Buffer.concat([Buffer.from('OggS'), Buffer.alloc(64)]);
  const oggRes = detectNativeWhatsAppAudio(oggBuf, 'audio/ogg; codecs=opus', '');
  assert.equal(oggRes.valid, true);
  assert.equal(oggRes.needsTranscode, false);
  assert.equal(oggRes.mimetype, 'audio/ogg; codecs=opus');

  // Fragmented YouTube DASH MP4 (ftypiso5 / ftypdash) & JioSaavn M4A (ftypisom) MUST transcode to universal MP3
  const iso5Buf = Buffer.alloc(64);
  iso5Buf.write('ftypiso5', 4, 'ascii');
  const iso5Res = detectNativeWhatsAppAudio(iso5Buf, 'audio/mp4', 'https://ytdownloader.tech/api/file?token=abc');
  assert.equal(iso5Res.valid, true);
  assert.equal(iso5Res.needsTranscode, true);
  assert.equal(iso5Res.mimetype, 'audio/mpeg');
  assert.equal(iso5Res.ext, 'mp3');

  const aacMp4Buf = Buffer.alloc(64);
  aacMp4Buf.write('ftypisom', 4, 'ascii');
  const aacRes = detectNativeWhatsAppAudio(aacMp4Buf, 'audio/mp4', 'https://aac.saavncdn.com/abc_160.mp4');
  assert.equal(aacRes.valid, true);
  assert.equal(aacRes.needsTranscode, true);
  assert.equal(aacRes.mimetype, 'audio/mpeg');
  assert.equal(aacRes.ext, 'mp3');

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

test('ytFallbackAxios routes tioo /YouTube as videoOnly and falls back to Aswin YTV & direct ytdownloader when tioo omits mp4', async () => {
  const ytProxy = req('../bot-runtime/utils/ytFallbackAxios.cjs');
  const axios = req('axios');
  const origGet = axios.get;
  const origPost = axios.post;

  let aswinCalled = false;
  let directResolveCalled = false;

  try {
    // 1. Even if tioo returns only mp3 (no mp4) and aswin fails, direct ytdownloader.tech resolve provides mp4
    axios.get = async (url: string) => {
      const u = String(url);
      if (u.startsWith(ytProxy.TIOO_YT_ENDPOINT)) {
        return { status: 200, data: { status: true, title: 'Cold Video', mp3: 'https://cdn.example/only-audio.mp3', mp4: null } };
      }
      if (u.startsWith(ytProxy.ASWIN_YTV_ENDPOINT)) {
        aswinCalled = true;
        return { status: 200, data: { status: true, data: { title: 'Cold Video (Aswin)', url: 'https://ytdownloader.tech/api/file?token=aswin_mp4_tok' } } };
      }
      throw new Error(`Unexpected GET URL: ${u}`);
    };

    const pluginAxios = ytProxy.createPluginAxios();
    const res1 = await pluginAxios.get('https://backend1.tioo.eu.org/YouTube?url=https://www.youtube.com/watch?v=JGwWNGJdvx8');
    assert.equal(aswinCalled, true);
    assert.equal(res1.data.status, true);
    assert.equal(res1.data.mp4, 'https://ytdownloader.tech/api/file?token=aswin_mp4_tok');
    assert.equal(res1.data.provider, 'aswin-ytv');

    // 2. When both tioo and aswin fail, direct POST https://ytdownloader.tech/api/resolve supplies the ready video:360 MP4 URL
    axios.get = async (url: string) => {
      const u = String(url);
      if (u.startsWith(ytProxy.TIOO_YT_ENDPOINT) || u.startsWith(ytProxy.ASWIN_YTV_ENDPOINT)) {
        throw new Error('Upstream timeout');
      }
      throw new Error(`Unexpected GET URL: ${u}`);
    };
    axios.post = async (url: string) => {
      if (String(url) === ytProxy.YTDOWNLOADER_RESOLVE_ENDPOINT) {
        directResolveCalled = true;
        return {
          status: 200,
          data: {
            videoId: 'JGwWNGJdvx8',
            title: 'Shape of You',
            channel: 'Ed Sheeran',
            prepared: {
              views: {
                'video:360': {
                  status: 'ready',
                  saveUrl: '/api/file?token=direct_360_mp4',
                },
              },
            },
          },
        };
      }
      throw new Error(`Unexpected POST URL: ${url}`);
    };

    const res2 = await pluginAxios.get('https://backend1.tioo.eu.org/YouTube?url=https://www.youtube.com/watch?v=JGwWNGJdvx8');
    assert.equal(directResolveCalled, true);
    assert.equal(res2.data.status, true);
    assert.equal(res2.data.mp4, 'https://ytdownloader.tech/api/file?token=direct_360_mp4');
    assert.equal(res2.data.provider, 'ytdownloader-direct');
  } finally {
    axios.get = origGet;
    axios.post = origPost;
    ytProxy.resetTiooCircuitBreaker();
  }
});

test('ytFallbackAxios races Arslan YTMP3 in parallel when ytdownloader.tech fails, and handles /yts fast interception', async () => {
  const ytProxy = req('../bot-runtime/utils/ytFallbackAxios.cjs');
  const axios = req('axios');
  const origGet = axios.get;
  const origPost = axios.post;

  let arslanCalls = 0;

  try {
    ytProxy.resetTiooCircuitBreaker();

    axios.post = async (url: string) => {
      if (String(url) === ytProxy.YTDOWNLOADER_RESOLVE_ENDPOINT) {
        throw new Error('ytdownloader timeout');
      }
      throw new Error(`Unexpected POST URL: ${url}`);
    };

    axios.get = async (url: string, cfg?: any) => {
      const u = String(url);
      if (u.startsWith('https://arslan-apis-v2.vercel.app/download/ytmp3')) {
        arslanCalls++;
        return {
          status: 200,
          data: {
            status: true,
            result: {
              status: true,
              metadata: { title: 'Faded', type: 'audio', format: 'mp3', quality: '128k' },
              download: { url: 'https://iota.123tokyo.xyz/get.php/faded.mp3' },
            },
          },
        };
      }
      if (u.startsWith(ytProxy.TIOO_YT_ENDPOINT)) {
        throw new Error('tioo timeout');
      }
      if (u.startsWith(ytProxy.TIOO_YTS_ENDPOINT)) {
        return {
          status: 200,
          data: {
            status: true,
            videos: [{ title: 'Pasoori', url: 'https://www.youtube.com/watch?v=5Eqb_-j3FDA', timestamp: '3:44' }],
          },
        };
      }
      throw new Error(`Unexpected GET URL: ${u} ${JSON.stringify(cfg?.params || {})}`);
    };

    const resolvedAudio = await ytProxy.resolveTiooYoutube('https://www.youtube.com/watch?v=60ItHLz5WEA', {
      videoOnly: false,
      queryHint: 'Alan Walker Faded',
    });
    assert.equal(arslanCalls, 1);
    assert.equal(resolvedAudio.provider, 'arslan-ytmp3');
    assert.equal(resolvedAudio.mp3, 'https://iota.123tokyo.xyz/get.php/faded.mp3');

    const pluginAxios = ytProxy.createPluginAxios();
    const searchRes = await pluginAxios.get('https://backend1.tioo.eu.org/yts?q=pasoori');
    assert.equal(searchRes.data.status, true);
    assert.ok(Array.isArray(searchRes.data.videos) && searchRes.data.videos.length > 0);
  } finally {
    axios.get = origGet;
    axios.post = origPost;
    ytProxy.resetTiooCircuitBreaker();
  }
});

test('selectBestYouTubeVideo and selectBestAudiusTrack avoid Shorts/reactions/wrong tracks', () => {
  const ytResults = [
    {
      title: 'Pasoori Reaction by Random Youtuber #shorts',
      url: 'https://www.youtube.com/shorts/short123',
      seconds: 42,
      author: { name: 'ReactGuy' },
    },
    {
      title: 'Pasoori (Slowed + Reverb Cover)',
      url: 'https://www.youtube.com/watch?v=slow456',
      seconds: 260,
      author: { name: 'SlowedEdits' },
    },
    {
      title: 'Coke Studio | Season 14 | Pasoori | Ali Sethi x Shae Gill',
      url: 'https://www.youtube.com/watch?v=5Eqb_-j3FDA',
      seconds: 224,
      author: { name: 'Coke Studio' },
    },
  ];
  const pickedYt = selectBestYouTubeVideo('Pasoori Ali Sethi', ytResults, { mode: 'song' });
  assert.ok(pickedYt);
  assert.equal(pickedYt.url, 'https://www.youtube.com/watch?v=5Eqb_-j3FDA');

  const audiusResults = [
    {
      id: 'trk_wrong',
      title: 'Unrelated Techno Beat 2025',
      duration: 185,
      play_count: 50000,
      user: { name: 'RandomDJ' },
    },
    {
      id: 'trk_match',
      title: 'Faded',
      duration: 212,
      play_count: 9000,
      user: { name: 'Alan Walker' },
    },
  ];
  const matchedAudius = selectBestAudiusTrack('Alan Walker Faded', audiusResults, { requireStrongMatch: true });
  assert.ok(matchedAudius);
  assert.equal(matchedAudius.track.id, 'trk_match');

  const noAudius = selectBestAudiusTrack('Completely Missing Song XYZ', audiusResults, { requireStrongMatch: true });
  assert.equal(noAudius, null);
});



