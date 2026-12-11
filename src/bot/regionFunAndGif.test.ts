import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const req = createRequire(import.meta.url);
const gifToMp4 = req('../bot-runtime/utils/gifToMp4.cjs');
const regionLang = req('../bot-runtime/utils/regionLanguage.cjs');
const jokesEngine = req('../bot-runtime/utils/jokesEngine.cjs');
const tod = req('../bot-runtime/utils/truthOrDareEngine.cjs');
const songFast = req('../bot-runtime/utils/songFastUtils.cjs');
const ytProxy = req('../bot-runtime/utils/ytFallbackAxios.cjs');
const { loadAllFolderCommands } = req('../bot-runtime/loadFolderCommands.cjs');
const axios = req('axios');

// Minimal valid 2x2 animated GIF89a (2 frames) for real FFmpeg transcode verification
const SAMPLE_GIF_BASE64 =
  'R0lGODlhAgACAIAAAP///wAAACH5BAAAAAAALAAAAAACAAIAAAIChFEAOw==';

test('gifToMp4 converts a real GIF buffer into a WhatsApp-playable H.264 MP4 with ftyp header and gifPlayback payload', async () => {
  const gifBuf = Buffer.from(SAMPLE_GIF_BASE64, 'base64');
  assert.equal(gifToMp4.isGifBuffer(gifBuf), true);
  assert.equal(gifToMp4.isMp4Buffer(gifBuf), false);

  const mp4Buf = await gifToMp4.convertGifBufferToMp4(gifBuf, 'gif');
  assert.equal(gifToMp4.isMp4Buffer(mp4Buf), true, 'Expected converted buffer to have MP4 ftyp header');
  assert.ok(mp4Buf.length > 400, `Expected non-trivial MP4 output, got ${mp4Buf.length} bytes`);

  const payload = gifToMp4.buildBaileysGifMessage(
    { kind: 'video', buffer: mp4Buf, mimetype: 'video/mp4', gifPlayback: true },
    '💋 *KISS*',
    ['923001112222@s.whatsapp.net']
  );
  assert.equal(Buffer.isBuffer(payload.video), true);
  assert.equal(payload.mimetype, 'video/mp4');
  assert.equal(payload.gifPlayback, true);
  assert.equal(payload.caption, '💋 *KISS*');
  assert.deepEqual(payload.mentions, ['923001112222@s.whatsapp.net']);
});

test('fetchPlayableGifMedia skips broken 404 GIF provider and converts fallback GIF to MP4', async () => {
  gifToMp4.clearGifMp4Cache();
  const gifBuf = Buffer.from(SAMPLE_GIF_BASE64, 'base64');
  const seenUrls: string[] = [];

  const media = await gifToMp4.fetchPlayableGifMedia(
    [
      async () => 'https://broken.example/404.gif',
      async () => 'https://good.example/kiss.gif',
    ],
    {
      fetchBuffer: async (url: string) => {
        seenUrls.push(url);
        if (url.includes('broken.example')) {
          throw new Error('404 Not Found');
        }
        return { data: gifBuf, contentType: 'image/gif' };
      },
    }
  );

  assert.deepEqual(seenUrls, ['https://broken.example/404.gif', 'https://good.example/kiss.gif']);
  assert.equal(media.kind, 'video');
  assert.equal(media.mimetype, 'video/mp4');
  assert.equal(media.gifPlayback, true);
  assert.equal(gifToMp4.isMp4Buffer(media.buffer), true);
});

test('songFastUtils rejects karaoke covers and sequel knockoffs so wrong songs never win', () => {
  // 1. Karaoke version of Believer must NEVER be a strong match for "believer imagine dragons"
  const karaokeCandidate = {
    name: 'Believer (Originally Perfomed By Imagine Dragons) (Instrumental Karaoke Version)',
    playCount: 500000,
    duration: 204,
    artists: { primary: [{ name: 'ZZang KARAOKE' }] },
    downloadUrl: [{ quality: '160kbps', url: 'https://aac.saavncdn.com/karaoke_160.mp4' }],
  };
  const karaokeScore = songFast.scoreSaavnMatch('believer imagine dragons', karaokeCandidate);
  assert.equal(karaokeScore.isStrongMatch, false);
  assert.equal(
    songFast.selectBestSaavnSong('believer imagine dragons', [karaokeCandidate], { requireStrongMatch: true }),
    null
  );

  // 2. Sequel knockoff "Tu Hai Kahan 2" must NEVER be a strong match for "tu hai kahan"
  const sequelCandidate = {
    name: 'Tu Hai Kahan 2',
    playCount: 90000,
    duration: 215,
    artists: { primary: [{ name: 'Talha Royal Pathan' }] },
    downloadUrl: [{ quality: '160kbps', url: 'https://aac.saavncdn.com/thk2_160.mp4' }],
  };
  const sequelScore = songFast.scoreSaavnMatch('tu hai kahan', sequelCandidate);
  assert.equal(sequelScore.isStrongMatch, false);
  assert.equal(
    songFast.selectBestSaavnSong('tu hai kahan', [sequelCandidate], { requireStrongMatch: true }),
    null
  );

  // 3. YouTube ranking selects official original song over sequel/karaoke
  const ytPicked = songFast.selectBestYouTubeVideo(
    'tu hai kahan',
    [
      {
        title: 'Tu Hai Kahan 2 (Karaoke Instrumental)',
        url: 'https://www.youtube.com/watch?v=wrong111111',
        seconds: 210,
        views: 20000,
        author: { name: 'Karaoke World' },
      },
      {
        title: 'Tu Hai Kahan by AUR | Official Music Video',
        url: 'https://www.youtube.com/watch?v=AX6OrbgS8lI',
        seconds: 263,
        views: 250000000,
        author: { name: 'AUR' },
      },
    ],
    { mode: 'song' }
  );
  assert.equal(ytPicked?.url, 'https://www.youtube.com/watch?v=AX6OrbgS8lI');
});

test('ytFallbackAxios resolveDavidYoutubeAudio parses savetube MP3 and excludeProviders skips 404 providers cleanly', async () => {
  const origGet = axios.get;
  const origPost = axios.post;
  try {
    ytProxy.resetTiooCircuitBreaker();

    axios.get = async (url: string) => {
      const u = String(url);
      if (u.startsWith(ytProxy.DAVID_YTMP3_ENDPOINT)) {
        return {
          status: 200,
          data: {
            success: true,
            result: {
              title: 'Jhol',
              download_url: 'https://cdn406.savetube.vip/media/-2RAq5o5pwc/jhol.mp3',
            },
          },
        };
      }
      if (u.startsWith('https://arslan-apis-v2.vercel.app/download/ytmp3')) {
        return {
          status: 200,
          data: {
            status: true,
            result: {
              metadata: { title: 'Jhol' },
              download: { url: 'https://pi.123tokyo.xyz/get.php/jhol.mp3' },
            },
          },
        };
      }
      if (u.startsWith(ytProxy.TIOO_YT_ENDPOINT)) {
        return {
          status: 200,
          data: {
            status: true,
            title: 'Jhol',
            mp3: 'https://ytsdownloader.com/api/mp3?token=fresh_tioo_tok',
          },
        };
      }
      throw new Error(`Unexpected GET ${u}`);
    };
    axios.post = async () => {
      throw new Error('ytdownloader timeout');
    };

    const davidRes = await ytProxy.resolveDavidYoutubeAudio('https://www.youtube.com/watch?v=-2RAq5o5pwc');
    assert.equal(davidRes?.provider, 'david-ytmp3');
    assert.equal(davidRes?.mp3, 'https://cdn406.savetube.vip/media/-2RAq5o5pwc/jhol.mp3');

    // Excluding arslan-ytmp3 forces resolveTiooYoutube onto the next working provider (tioo) instead of repeating arslan
    const failoverRes = await ytProxy.resolveTiooYoutube('https://www.youtube.com/watch?v=-2RAq5o5pwc', {
      videoOnly: false,
      bypassCache: true,
      excludeProviders: new Set(['arslan-ytmp3']),
    });
    assert.equal(failoverRes.provider, 'tioo');
    assert.equal(failoverRes.mp3, 'https://ytsdownloader.com/api/mp3?token=fresh_tioo_tok');
  } finally {
    axios.get = origGet;
    axios.post = origPost;
    ytProxy.resetTiooCircuitBreaker();
  }
});

test('regionLanguage routes Pakistan (+92) and India (+91) bots to Urglish and all other countries to English', () => {
  assert.equal(regionLang.isUrglishCountryPhone('923001234567'), true);
  assert.equal(regionLang.isUrglishCountryPhone('+92 312 1234567'), true);
  assert.equal(regionLang.isUrglishCountryPhone('919876543210:12@s.whatsapp.net'), true);
  assert.equal(regionLang.isUrglishCountryPhone('+91 98765 43210'), true);

  assert.equal(regionLang.isUrglishCountryPhone('263789016433'), false); // Zimbabwe
  assert.equal(regionLang.isUrglishCountryPhone('14155551234'), false); // USA
  assert.equal(regionLang.isUrglishCountryPhone('447911123456'), false); // UK
  assert.equal(regionLang.isUrglishCountryPhone('971501234567'), false); // UAE
  assert.equal(regionLang.isUrglishCountryPhone(''), false);

  assert.equal(regionLang.resolveBotFunLanguage({ user: { id: '923001234567:2@s.whatsapp.net' } }, {}), 'urglish');
  assert.equal(regionLang.resolveBotFunLanguage({ user: { id: '919876543210:5@s.whatsapp.net' } }, {}), 'urglish');
  assert.equal(regionLang.resolveBotFunLanguage({ user: { id: '263789016433:1@s.whatsapp.net' } }, {}), 'english');
  assert.equal(regionLang.resolveBotFunLanguage({}, { sessionPhone: '923451234567' }), 'urglish');
  assert.equal(regionLang.resolveBotFunLanguage({}, { sessionPhone: '14155551234' }), 'english');
});

test('Jokes, Truth, and Dare commands output Urglish for PK/IN bots and English for other countries', async () => {
  jokesEngine.clearJokesState();
  tod.clearTruthOrDareState();
  const origPost = axios.post;
  const origGet = axios.get;

  let truthApiCalled = 0;
  axios.post = async () => {
    throw new Error('Offline AI for deterministic bank test');
  };
  axios.get = async (url: string) => {
    if (String(url).startsWith(tod.TRUTH_OR_DARE_API_BASE)) {
      truthApiCalled++;
      return {
        status: 200,
        data: { question: 'What is the funniest thing you ever bought online?' },
      };
    }
    throw new Error('Offline Joke API for deterministic bank test');
  };

  try {
    const { commandsMap } = loadAllFolderCommands(true);
    const jokeCmd = commandsMap.get('joke');
    const truthCmd = commandsMap.get('truth');
    const dareCmd = commandsMap.get('dare');
    assert.ok(jokeCmd && truthCmd && dareCmd);

    // 1. Pakistan (+92) bot -> Urglish jokes, truth, dare (and NEVER hits English truthordarebot API)
    const pkReplies: string[] = [];
    const pkSock = {
      user: { id: '923001234567:8@s.whatsapp.net' },
      sendMessage: async (_jid: string, payload: any) => {
        if (payload?.text) pkReplies.push(payload.text);
      },
    };
    const pkExtra = {
      from: 'pk-group@g.us',
      prefix: '.',
      sessionPhone: '923001234567',
      reply: async (t: string) => pkReplies.push(t),
    };

    await jokeCmd.execute(pkSock, { key: { id: 'j1', remoteJid: 'pk-group@g.us' } }, [], pkExtra);
    await truthCmd.execute(pkSock, { key: { id: 't1', remoteJid: 'pk-group@g.us' } }, [], pkExtra);
    await dareCmd.execute(pkSock, { key: { id: 'd1', remoteJid: 'pk-group@g.us' } }, [], pkExtra);

    assert.equal(truthApiCalled, 0, 'PK/IN Urglish mode must NEVER call English-only TruthOrDareBot API');
    assert.ok(
      jokesEngine.URGLISH_JOKES.some((j: string) => pkReplies[0].includes(j)),
      `Expected Urglish joke for +92 bot, got: ${pkReplies[0]}`
    );
    assert.ok(
      tod.FALLBACK_BANK.truth.urdu.some((q: string) => pkReplies[1].includes(q)),
      `Expected Urglish truth for +92 bot, got: ${pkReplies[1]}`
    );
    assert.ok(
      tod.FALLBACK_BANK.dare.urdu.some((q: string) => pkReplies[2].includes(q)),
      `Expected Urglish dare for +92 bot, got: ${pkReplies[2]}`
    );

    // 2. India (+91) bot -> Urglish jokes, truth, dare
    const inRes = await jokesEngine.getLocalizedJoke({
      sock: { user: { id: '919876543210:1@s.whatsapp.net' } },
      extra: { sessionPhone: '919876543210' },
      chatId: 'in-group@g.us',
    });
    assert.equal(inRes.language, 'urglish');
    assert.ok(jokesEngine.URGLISH_JOKES.includes(inRes.joke));

    // 3. Other country (+263 Zimbabwe / +1 US) bot -> English jokes, truth, dare
    const intlReplies: string[] = [];
    const intlSock = {
      user: { id: '263789016433:3@s.whatsapp.net' },
      sendMessage: async (_jid: string, payload: any) => {
        if (payload?.text) intlReplies.push(payload.text);
      },
    };
    const intlExtra = {
      from: 'intl-group@g.us',
      prefix: '.',
      sessionPhone: '263789016433',
      reply: async (t: string) => intlReplies.push(t),
    };

    await jokeCmd.execute(intlSock, { key: { id: 'j2', remoteJid: 'intl-group@g.us' } }, [], intlExtra);
    await truthCmd.execute(intlSock, { key: { id: 't2', remoteJid: 'intl-group@g.us' } }, [], intlExtra);
    await dareCmd.execute(intlSock, { key: { id: 'd2', remoteJid: 'intl-group@g.us' } }, [], intlExtra);

    assert.ok(
      jokesEngine.ENGLISH_JOKES.some((j: string) => intlReplies[0].includes(j)),
      `Expected English joke for +263 bot, got: ${intlReplies[0]}`
    );
    assert.ok(
      intlReplies[1].includes('What is the funniest thing you ever bought online?'),
      `Expected English truth for +263 bot, got: ${intlReplies[1]}`
    );
    assert.ok(
      intlReplies[2].includes('What is the funniest thing you ever bought online?'),
      `Expected English dare for +263 bot, got: ${intlReplies[2]}`
    );
    assert.ok(truthApiCalled >= 2, 'Non-PK/IN English bots should use live English TruthOrDare API cleanly');

    // 4. Explicit override works both ways (.joke en on +92, .joke urdu on +1)
    const pkEnglishOverride = await jokesEngine.getLocalizedJoke({
      sock: pkSock,
      extra: pkExtra,
      args: ['english'],
      chatId: 'override-chat',
    });
    assert.equal(pkEnglishOverride.language, 'english');

    const usUrglishOverride = await jokesEngine.getLocalizedJoke({
      sock: intlSock,
      extra: intlExtra,
      args: ['urglish'],
      chatId: 'override-chat',
    });
    assert.equal(usUrglishOverride.language, 'urglish');
  } finally {
    axios.post = origPost;
    axios.get = origGet;
    jokesEngine.clearJokesState();
    tod.clearTruthOrDareState();
  }
});
