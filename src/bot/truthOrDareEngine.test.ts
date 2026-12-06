import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'module';

const req = createRequire(import.meta.url);
const tod = req('../bot-runtime/utils/truthOrDareEngine.cjs');
const axios = req('axios');
const { loadAllFolderCommands } = req('../bot-runtime/loadFolderCommands.cjs');

test('parseTruthOrDareArgs detects modes, aliases, ignores @mentions, and extracts custom topics', () => {
  assert.deepEqual(tod.parseTruthOrDareArgs([]), { mode: 'classic', customTopic: '' });
  assert.deepEqual(tod.parseTruthOrDareArgs(['funny']), { mode: 'funny', customTopic: '' });
  assert.deepEqual(tod.parseTruthOrDareArgs(['@923001234567', 'savage']), { mode: 'hard', customTopic: '' });
  assert.deepEqual(tod.parseTruthOrDareArgs(['desi', '@923001234567']), { mode: 'urdu', customTopic: '' });
  assert.deepEqual(tod.parseTruthOrDareArgs(['crush']), { mode: 'couple', customTopic: '' });
  assert.deepEqual(tod.parseTruthOrDareArgs(['hard', 'college', 'life']), { mode: 'hard', customTopic: 'college life' });
  assert.deepEqual(tod.parseTruthOrDareArgs(['cricket']), { mode: 'classic', customTopic: 'cricket' });
  assert.deepEqual(tod.parseTruthOrDareArgs([], 'hard'), { mode: 'hard', customTopic: '' });
});

test('parseAiBatchResponse parses raw JSON, markdown-fenced JSON, and numbered lists while deduplicating', () => {
  const fromFenced = tod.parseAiBatchResponse(
    '```json\n["What is the funniest text you accidentally sent?", "What is the funniest text you accidentally sent?", "Who was your very first celebrity crush?"]\n```'
  );
  assert.equal(fromFenced.length, 2);
  assert.equal(fromFenced[0], 'What is the funniest text you accidentally sent?');

  const fromNumbered = tod.parseAiBatchResponse(
    '1. Send a 10-second voice note singing any movie dialogue.\n2. Truth: Share the last photo you saved from Instagram.\n3. Short'
  );
  assert.equal(fromNumbered.length, 2);
  assert.equal(fromNumbered[0], 'Send a 10-second voice note singing any movie dialogue.');
  assert.equal(fromNumbered[1], 'Share the last photo you saved from Instagram.');
});

test('getTruthOrDare serves unique AI prompts from batch queue with zero repeats per chat', async () => {
  tod.clearTruthOrDareState();
  const origPost = axios.post;
  let aiCalls = 0;

  axios.post = async (url: string) => {
    if (url === tod.POLLINATIONS_OPENAI_ENDPOINT) {
      aiCalls++;
      return {
        status: 200,
        data: {
          choices: [
            {
              message: {
                content: JSON.stringify([
                  `AI Unique Truth #1 (${aiCalls}) — What secret snack do you hide at midnight?`,
                  `AI Unique Truth #2 (${aiCalls}) — Which contact makes your heart skip when they text?`,
                  `AI Unique Truth #3 (${aiCalls}) — What is the funniest excuse you used to skip work?`,
                  `AI Unique Truth #4 (${aiCalls}) — Who in this chat gives the best life advice?`,
                  `AI Unique Truth #5 (${aiCalls}) — What song do you sing loudly when nobody is around?`,
                ]),
              },
            },
          ],
        },
      };
    }
    throw new Error(`Unexpected POST: ${url}`);
  };

  try {
    const seen = new Set<string>();
    for (let i = 0; i < 5; i++) {
      const res = await tod.getTruthOrDare({
        type: 'truth',
        mode: 'classic',
        chatId: 'group-1@g.us',
        disablePrefetch: true,
      });
      assert.equal(res.source, 'ai');
      assert.equal(res.type, 'truth');
      assert.ok(!seen.has(res.question), `Duplicate question served: ${res.question}`);
      seen.add(res.question);
    }
    // Single AI batch served all 5 consecutive calls!
    assert.equal(aiCalls, 1);
  } finally {
    axios.post = origPost;
    tod.clearTruthOrDareState();
  }
});

test('getTruthOrDare falls back cleanly to TruthOrDareBot live API and then curated non-repeating bank', async () => {
  tod.clearTruthOrDareState();
  const origPost = axios.post;
  const origGet = axios.get;

  try {
    // 1. AI fails -> live TruthOrDareBot API succeeds
    axios.post = async () => {
      throw new Error('AI temporarily busy');
    };
    axios.get = async (url: string) => {
      if (url.startsWith(tod.TRUTH_OR_DARE_API_BASE)) {
        return {
          status: 200,
          data: {
            question: 'Send a voice note pretending you just won an Oscar award.',
          },
        };
      }
      throw new Error(`Unexpected GET: ${url}`);
    };

    const apiRes = await tod.getTruthOrDare({ type: 'dare', mode: 'funny', chatId: 'chat-fallback-1' });
    assert.equal(apiRes.source, 'api');
    assert.equal(apiRes.question, 'Send a voice note pretending you just won an Oscar award.');

    // 2. Both AI & Live API fail -> Roman Urdu curated bank serves unique prompts without throwing
    axios.get = async () => {
      throw new Error('Network offline');
    };
    const fb1 = await tod.getTruthOrDare({ type: 'truth', mode: 'urdu', chatId: 'chat-fallback-2' });
    const fb2 = await tod.getTruthOrDare({ type: 'truth', mode: 'urdu', chatId: 'chat-fallback-2' });
    assert.equal(fb1.source, 'fallback');
    assert.equal(fb2.source, 'fallback');
    assert.notEqual(fb1.question, fb2.question);
  } finally {
    axios.post = origPost;
    axios.get = origGet;
    tod.clearTruthOrDareState();
  }
});

test('extractTargetPlayer, formatTruthOrDareMessage, and folder commands (.truth, .dare, .truth2, .dare2) work end-to-end', async () => {
  tod.clearTruthOrDareState();
  const origPost = axios.post;

  axios.post = async () => ({
    status: 200,
    data: {
      choices: [
        {
          message: {
            content: JSON.stringify([
              'Confess the funniest rumour you ever heard about yourself in school.',
              'Send a 5-second voice note speaking like a cricket commentator describing your room.',
            ]),
          },
        },
      ],
    },
  });

  try {
    const mockMsg = {
      key: { id: 'msg1', remoteJid: '12345@g.us' },
      message: {
        extendedTextMessage: {
          text: '.truth hard @923001112222',
          contextInfo: {
            mentionedJid: ['923001112222@s.whatsapp.net'],
          },
        },
      },
    };
    const player = tod.extractTargetPlayer(mockMsg, {});
    assert.equal(player.mentionTag, '@923001112222');
    assert.deepEqual(player.mentions, ['923001112222@s.whatsapp.net']);

    const { commandsMap } = loadAllFolderCommands(true);
    const sent: any[] = [];
    const sock = {
      sendMessage: async (jid: string, payload: any) => {
        sent.push({ jid, payload });
      },
    };

    const truthCmd = commandsMap.get('truth');
    const dareCmd = commandsMap.get('dare');
    assert.ok(truthCmd && dareCmd);

    await truthCmd.execute(sock, mockMsg, ['hard', '@923001112222'], {
      from: '12345@g.us',
      prefix: '.',
      reply: async (text: string) => sent.push({ jid: '12345@g.us', payload: { text } }),
    });

    const truthOut = sent.find((m) => typeof m.payload?.text === 'string' && m.payload.text.includes('HARD TRUTH'));
    assert.ok(truthOut, 'Expected clean HARD TRUTH message');
    assert.ok(truthOut.payload.text.includes('@923001112222'));
    assert.ok(!truthOut.payload.text.includes('Modes:'), 'Should not include bottom suggestion clutter');
    assert.ok(!truthOut.payload.text.includes('.truth funny'), 'Should not suggest modes below Truth');
    assert.ok(!truthOut.payload.text.includes('AI Fresh'), 'Should not show internal source telemetry');
    assert.deepEqual(truthOut.payload.mentions, ['923001112222@s.whatsapp.net']);

    sent.length = 0;
    await dareCmd.execute(sock, { key: { id: 'msg2', remoteJid: '12345@g.us' } }, ['urdu'], {
      from: '12345@g.us',
      prefix: '.',
      reply: async (text: string) => sent.push({ jid: '12345@g.us', payload: { text } }),
    });
    const dareOut = sent.find((m) => typeof m.payload?.text === 'string' && m.payload.text.includes('*DARE*'));
    assert.ok(dareOut, 'Expected clean DARE message');
    assert.ok(!dareOut.payload.text.includes('Modes:'), 'Should not include bottom suggestion clutter');
  } finally {
    axios.post = origPost;
    tod.clearTruthOrDareState();
  }
});

test('getTruthOrDare stays fast (<400ms) when AI is slow and stocks AI batch in background for instant next call', async () => {
  tod.clearTruthOrDareState();
  const origPost = axios.post;
  const origGet = axios.get;

  axios.post = async () => {
    await new Promise((r) => setTimeout(r, 350));
    return {
      status: 200,
      data: {
        choices: [
          {
            message: {
              content: JSON.stringify([
                'Background AI Question #1 — What is the funniest thing you ever bought online at 2 AM?',
                'Background AI Question #2 — Which friend in this chat would survive a zombie apocalypse?',
              ]),
            },
          },
        ],
      },
    };
  };
  axios.get = async () => ({
    status: 200,
    data: { question: 'Fast Live API Question — What is your weirdest midnight snack?' },
  });

  try {
    const start1 = Date.now();
    const r1 = await tod.getTruthOrDare({ type: 'truth', mode: 'classic', chatId: 'speed-chat' });
    const elapsed1 = Date.now() - start1;
    assert.equal(r1.source, 'api');
    assert.ok(elapsed1 < 320, `Expected hedged fast live reply <320ms, took ${elapsed1}ms`);

    // Wait briefly for background AI batch to land in queue
    await new Promise((r) => setTimeout(r, 300));

    const start2 = Date.now();
    const r2 = await tod.getTruthOrDare({ type: 'truth', mode: 'classic', chatId: 'speed-chat', disablePrefetch: true });
    const elapsed2 = Date.now() - start2;
    assert.equal(r2.source, 'ai');
    assert.ok(elapsed2 < 25, `Expected instant queued AI reply <25ms, took ${elapsed2}ms`);
  } finally {
    axios.post = origPost;
    axios.get = origGet;
    tod.clearTruthOrDareState();
  }
});
