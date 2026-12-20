import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import {
  CHANNEL_AUTO_REACT_SETTING_KEY,
  DEFAULT_BOOST_EMOJIS,
  parseEmojiList,
  normalizeNewsletterJidStrict,
  createDefaultChannelAutoReactConfig,
  normalizeChannelAutoReactConfig,
  upsertChannelAutoReactRule,
  removeChannelAutoReactRule,
  findMatchingAutoReactRule,
  extractNewsletterPostInfo,
  extractNewsletterServerIds,
  findNewChannelPostServerIds,
  pickDistributedEmoji,
  boostChannelPostAcrossSessions,
  formatAutoReactStatusCard,
} from './channelAutoReact';
import { handleCommand } from './commands';
import { botDb } from '../server/db';
import { shouldPreserveChannelData, shouldForwardCommandReply } from './brandingSanitizer';
import { setRuntimeSessionBridge } from './folderCommandExecutor';

const originalAutoReactSetting = botDb.getSettings()[CHANNEL_AUTO_REACT_SETTING_KEY];

after(() => {
  botDb.updateSetting(CHANNEL_AUTO_REACT_SETTING_KEY, originalAutoReactSetting || '');
  setRuntimeSessionBridge(null as any);
});

test('parseEmojiList splits packed, spaced, and compound emojis while filtering plain text', () => {
  assert.deepEqual(parseEmojiList('🔥❤️👑⚡'), ['🔥', '❤️', '👑', '⚡']);
  assert.deepEqual(parseEmojiList('🔥, ❤️ | 👑   ⚡ 🔥'), ['🔥', '❤️', '👑', '⚡']);
  assert.deepEqual(parseEmojiList('hello 123 🔥 world 💯!!'), ['🔥', '💯']);
  assert.deepEqual(parseEmojiList('no emojis here 123'), []);
});

test('normalizeNewsletterJidStrict validates and extracts clean @newsletter JIDs', () => {
  assert.equal(
    normalizeNewsletterJidStrict('120363409033956049@newsletter'),
    '120363409033956049@newsletter'
  );
  assert.equal(
    normalizeNewsletterJidStrict('Channel: 120363409033956049@NEWSLETTER'),
    '120363409033956049@newsletter'
  );
  assert.equal(normalizeNewsletterJidStrict('923001234567@s.whatsapp.net'), '');
  assert.equal(normalizeNewsletterJidStrict('invalid'), '');
});

test('config CRUD: upsert, match, update, and remove channel auto-react rules', () => {
  const base = createDefaultChannelAutoReactConfig();
  assert.equal(base.enabled, false);
  assert.equal(base.allSessions, true);
  assert.deepEqual(base.defaultEmojis, [...DEFAULT_BOOST_EMOJIS]);

  const added = upsertChannelAutoReactRule(base, {
    jid: '120363409033956049@newsletter',
    name: 'ALI-MD Official',
    inviteCode: '0029Vb78kB48kyyJDcRGII1m',
    emojis: ['🔥', '👑'],
  });
  assert.equal(added.isNew, true);
  assert.equal(added.config.enabled, true);
  assert.equal(added.config.channels.length, 1);
  assert.deepEqual(added.rule.emojis, ['🔥', '👑']);

  // Matching enabled rule
  const matched = findMatchingAutoReactRule(added.config, '120363409033956049@newsletter');
  assert.ok(matched);
  assert.equal(matched?.name, 'ALI-MD Official');

  // Disabled globally returns null
  assert.equal(
    findMatchingAutoReactRule({ ...added.config, enabled: false }, '120363409033956049@newsletter'),
    null
  );

  // JSON roundtrip normalization
  const roundtrip = normalizeChannelAutoReactConfig(JSON.stringify(added.config));
  assert.equal(roundtrip.channels.length, 1);
  assert.equal(roundtrip.channels[0].jid, '120363409033956049@newsletter');

  // Removal by 1-based index
  const removed = removeChannelAutoReactRule(roundtrip, 1);
  assert.ok(removed.removed);
  assert.equal(removed.config.channels.length, 0);
});

test('extractNewsletterPostInfo extracts valid channel posts and ignores reactions/protocols', () => {
  // Standard Baileys 7.x decoded newsletter message with server_id
  const validPost = extractNewsletterPostInfo({
    key: {
      remoteJid: '120363409033956049@newsletter',
      id: '3EB0ABCDEF',
      server_id: '245',
    },
    message: { conversation: 'New update live!' },
  });
  assert.deepEqual(validPost, { jid: '120363409033956049@newsletter', serverId: '245' });

  // Plaintext newsletter update where numeric server_id is in key.id
  const numericIdPost = extractNewsletterPostInfo({
    key: {
      remoteJid: '120363409033956049@newsletter',
      id: '310',
    },
    message: { imageMessage: { caption: 'Hello' } },
  });
  assert.deepEqual(numericIdPost, { jid: '120363409033956049@newsletter', serverId: '310' });

  // Must ignore incoming reactions so bot never reacts to reactions
  assert.equal(
    extractNewsletterPostInfo({
      key: { remoteJid: '120363409033956049@newsletter', server_id: '245' },
      message: { reactionMessage: { text: '🔥' } },
    }),
    null
  );

  // Must ignore protocol deletes
  assert.equal(
    extractNewsletterPostInfo({
      key: { remoteJid: '120363409033956049@newsletter', server_id: '245' },
      message: { protocolMessage: { type: 0 } },
    }),
    null
  );

  // Must ignore normal chats/groups
  assert.equal(
    extractNewsletterPostInfo({
      key: { remoteJid: '120363409033956049@g.us', server_id: '245' },
      message: { conversation: 'hi' },
    }),
    null
  );
});

test('pickDistributedEmoji distributes cleanly across sessions and rotates per post', () => {
  const pool = ['🔥', '❤️', '👑', '⚡'];
  const wave = [0, 1, 2, 3].map((idx) => pickDistributedEmoji(pool, idx, '101'));
  assert.equal(new Set(wave).size, 4, 'All 4 emojis should be used across 4 sessions');
});

test('boostChannelPostAcrossSessions boosts across all live sessions with auto-follow retry', async () => {
  const calls: Array<{ session: string; action: string; jid: string; serverId?: string; emoji?: string }> = [];

  const sock1 = {
    newsletterReactMessage: async (jid: string, serverId: string, emoji: string) => {
      calls.push({ session: 's1', action: 'react', jid, serverId, emoji });
    },
  };

  let s2FirstAttempt = true;
  const sock2 = {
    newsletterFollow: async (jid: string) => {
      calls.push({ session: 's2', action: 'follow', jid });
    },
    newsletterReactMessage: async (jid: string, serverId: string, emoji: string) => {
      if (s2FirstAttempt) {
        s2FirstAttempt = false;
        throw new Error('not following newsletter');
      }
      calls.push({ session: 's2', action: 'react', jid, serverId, emoji });
    },
  };

  const sock3 = {
    newsletterReactMessage: async () => {
      throw new Error('session disconnected');
    },
  };

  const result = await boostChannelPostAcrossSessions({
    jid: '120363409033956049@newsletter',
    serverId: '512',
    emojis: ['🔥', '👑'],
    sessions: [
      { number: '923001111111', sock: sock1 },
      { number: '923002222222', sock: sock2 },
      { number: '923003333333', sock: sock3 },
    ],
    minDelayMs: 0,
    maxDelayMs: 0,
    autoFollowOnRetry: true,
  });

  assert.equal(result.totalSessions, 3);
  assert.equal(result.reactedCount, 2);
  assert.equal(result.errors.length, 1);
  assert.equal(result.errors[0].session, '923003333333');
  assert.equal(calls.some((c) => c.session === 's2' && c.action === 'follow'), true);
  assert.equal(Object.values(result.emojiBreakdown).reduce((a, b) => a + b, 0), 2);
});

test('branding & DB protection: autochreact & chreactboost preserve channel data and are never deleted', () => {
  assert.equal(shouldPreserveChannelData('autochreact'), true);
  assert.equal(shouldPreserveChannelData('chreactboost'), true);
  assert.equal(shouldForwardCommandReply('autochreact'), false);
  assert.equal(shouldForwardCommandReply('chreactboost'), false);
  assert.equal(botDb.isCommandDeleted('autochreact'), false);
  assert.equal(botDb.isCommandDeleted('chreactboost'), false);
});

test('end-to-end handleCommand: .autochreact CRUD and .chreactboost instant multi-session boost', async () => {
  // Start with a clean auto-react config
  botDb.updateSetting(CHANNEL_AUTO_REACT_SETTING_KEY, '');

  const reactedCalls: Array<{ session: string; jid: string; serverId: string; emoji: string }> = [];
  const followedCalls: Array<{ session: string; jid: string }> = [];

  const mockPrimarySock: any = {
    user: { id: '923001111111:1@s.whatsapp.net' },
    newsletterMetadata: async (_type: string, key: string) => ({
      id: '120363409033956049@newsletter',
      name: 'ALI-MD Official',
      invite: key.includes('@') ? '0029Vb78kB48kyyJDcRGII1m' : key,
      subscribers: 1500,
    }),
    newsletterFollow: async (jid: string) => {
      followedCalls.push({ session: 'primary', jid });
    },
    newsletterReactMessage: async (jid: string, serverId: string, emoji: string) => {
      reactedCalls.push({ session: 'primary', jid, serverId, emoji });
    },
  };

  const mockSecondarySock: any = {
    user: { id: '923002222222:1@s.whatsapp.net' },
    newsletterFollow: async (jid: string) => {
      followedCalls.push({ session: 'secondary', jid });
    },
    newsletterReactMessage: async (jid: string, serverId: string, emoji: string) => {
      reactedCalls.push({ session: 'secondary', jid, serverId, emoji });
    },
  };

  setRuntimeSessionBridge({
    getLiveSessions: () => [
      { number: '923001111111', sock: mockPrimarySock, getSock: () => mockPrimarySock },
      { number: '923002222222', sock: mockSecondarySock, getSock: () => mockSecondarySock },
    ],
  } as any);

  // 1. .autochreact status card (empty)
  const statusOut = await handleCommand('.autochreact', {
    senderName: 'Ali',
    sock: mockPrimarySock,
    remoteJid: '923001111111@s.whatsapp.net',
  });
  assert.ok(typeof statusOut === 'string' && statusOut.includes('CHANNEL AUTO-REACT'));

  // 2. .autochreact add <@newsletter> 🔥❤️👑⚡
  const addOut = await handleCommand(
    '.autochreact add 120363409033956049@newsletter 🔥❤️👑⚡',
    {
      senderName: 'Ali',
      sock: mockPrimarySock,
      remoteJid: '923001111111@s.whatsapp.net',
    }
  );
  assert.ok(typeof addOut === 'string' && addOut.includes('CHANNEL AUTO-REACT ADDED'));
  assert.ok(addOut.includes('120363409033956049@newsletter'));
  assert.equal(followedCalls.length, 2, 'Both live sessions should auto-follow added channel');

  // Verify persisted config
  const savedAfterAdd = normalizeChannelAutoReactConfig(
    botDb.getSettings()[CHANNEL_AUTO_REACT_SETTING_KEY]
  );
  assert.equal(savedAfterAdd.enabled, true);
  assert.equal(savedAfterAdd.channels.length, 1);
  assert.deepEqual(savedAfterAdd.channels[0].emojis, ['🔥', '❤️', '👑', '⚡']);

  // 3. .autochreact emojis 1 💯🚀👑
  const emojisOut = await handleCommand('.autochreact emojis 1 💯🚀👑', {
    senderName: 'Ali',
    sock: mockPrimarySock,
    remoteJid: '923001111111@s.whatsapp.net',
  });
  assert.ok(typeof emojisOut === 'string' && emojisOut.includes('💯 🚀 👑'));

  // 4. .chreactboost with no args shows usage prompt
  const boostUsageOut = await handleCommand('.chreactboost', {
    senderName: 'Ali',
    sock: mockPrimarySock,
    remoteJid: '923001111111@s.whatsapp.net',
  });
  assert.ok(typeof boostUsageOut === 'string' && boostUsageOut.includes('CHANNEL MULTI-EMOJI BOOSTER'));

  // 5. .chreactboost replying to a forwarded channel post with custom emojis
  const boostOut = await handleCommand('.chreactboost 🔥👑', {
    senderName: 'Ali',
    sock: mockPrimarySock,
    remoteJid: '923001111111@s.whatsapp.net',
    rawMessage: {
      key: { remoteJid: '923001111111@s.whatsapp.net', id: 'cmd_1' },
      message: {
        extendedTextMessage: {
          text: '.chreactboost 🔥👑',
          contextInfo: {
            quotedMessage: {
              extendedTextMessage: {
                text: 'Forwarded post',
                contextInfo: {
                  forwardedNewsletterMessageInfo: {
                    newsletterJid: '120363409033956049@newsletter',
                    newsletterName: 'ALI-MD Official',
                    serverMessageId: 888,
                  },
                },
              },
            },
          },
        },
      },
    },
  });
  assert.ok(typeof boostOut === 'string' && boostOut.includes('CHANNEL POST BOOSTED'));
  assert.ok(boostOut.includes('2 / 2 live session(s)'));
  assert.equal(reactedCalls.length, 2);
  assert.equal(reactedCalls[0].serverId, '888');
  assert.equal(reactedCalls[1].serverId, '888');
  assert.notEqual(reactedCalls[0].emoji, reactedCalls[1].emoji, 'Two sessions should spread different emojis');

  // Verify status card shows updated boost count
  const updatedCfg = normalizeChannelAutoReactConfig(
    botDb.getSettings()[CHANNEL_AUTO_REACT_SETTING_KEY]
  );
  assert.equal(updatedCfg.channels[0].totalReactions, 2);
  const card = formatAutoReactStatusCard(updatedCfg, 2);
  assert.ok(card.includes('2 boosts'));

  // 6. .autochreact off & remove
  const offOut = await handleCommand('.autochreact off', {
    senderName: 'Ali',
    sock: mockPrimarySock,
    remoteJid: '923001111111@s.whatsapp.net',
  });
  assert.ok(typeof offOut === 'string' && offOut.includes('OFF'));

  const rmOut = await handleCommand('.autochreact remove 1', {
    senderName: 'Ali',
    sock: mockPrimarySock,
    remoteJid: '923001111111@s.whatsapp.net',
  });
  assert.ok(typeof rmOut === 'string' && rmOut.includes('Removed'));
});

test('cluster fan-out boosts all 15 sessions (4 local + 11 remote worker sessions) in one command', async () => {
  const { clusterBalancer } = await import('../server/clusterBalancer');
  const origFanOut = clusterBalancer.fanOutChannelBoostToCluster.bind(clusterBalancer);

  try {
    const localReactions: string[] = [];
    const makeLocalSock = (num: string): any => ({
      user: { id: `${num}:1@s.whatsapp.net` },
      newsletterMetadata: async () => ({
        id: '120363409033956049@newsletter',
        name: 'ALI-MD Official',
        invite: '0029Vb78kB48kyyJDcRGII1m',
      }),
      newsletterReactMessage: async (_jid: string, _sid: string, emoji: string) => {
        localReactions.push(`${num}:${emoji}`);
      },
    });

    const localSocks = [
      { number: '923000000001', sock: makeLocalSock('923000000001') },
      { number: '923000000002', sock: makeLocalSock('923000000002') },
      { number: '923000000003', sock: makeLocalSock('923000000003') },
      { number: '923000000004', sock: makeLocalSock('923000000004') },
    ];

    setRuntimeSessionBridge({
      getLiveSessions: () =>
        localSocks.map((s) => ({
          number: s.number,
          sock: s.sock,
          getSock: () => s.sock,
        })),
    } as any);

    // Mock 9 remote worker servers hosting the remaining 11 connected sessions
    (clusterBalancer as any).fanOutChannelBoostToCluster = async () => ({
      totalSessions: 11,
      reactedCount: 11,
      emojiBreakdown: { '🔥': 3, '❤️': 3, '👑': 3, '⚡': 2 },
      errors: [],
      serversAttempted: 9,
      serversReached: 9,
      outdatedWorkers: 0,
    });

    const out = await handleCommand('.chreactboost 🔥❤️👑⚡', {
      senderName: 'Ali',
      sock: localSocks[0].sock,
      remoteJid: '923000000001@s.whatsapp.net',
      rawMessage: {
        key: { remoteJid: '923000000001@s.whatsapp.net', id: 'cmd_cluster_15' },
        message: {
          extendedTextMessage: {
            text: '.chreactboost 🔥❤️👑⚡',
            contextInfo: {
              quotedMessage: {
                extendedTextMessage: {
                  text: 'Channel post',
                  contextInfo: {
                    forwardedNewsletterMessageInfo: {
                      newsletterJid: '120363409033956049@newsletter',
                      newsletterName: 'ALI-MD Official',
                      serverMessageId: 999,
                    },
                  },
                },
              },
            },
          },
        },
      },
    });

    assert.equal(localReactions.length, 4, 'All 4 local sessions must react');
    assert.ok(typeof out === 'string' && out.includes('15 / 15 live session(s) (10/10 servers)'));
  } finally {
    (clusterBalancer as any).fanOutChannelBoostToCluster = origFanOut;
  }
});

test('boostChannelPostAcrossSessions isolates hung sockets via opTimeoutMs, uses bounded concurrency, and passes inviteCode on auto-follow retry', async () => {
  const metadataCalls: Array<{ type: string; key: string }> = [];
  const followCalls: string[] = [];

  const fastSessions = Array.from({ length: 20 }, (_, i) => ({
    number: `923001000${String(i).padStart(3, '0')}`,
    sock: {
      newsletterReactMessage: async () => {
        await new Promise((r) => setTimeout(r, 15));
      },
    },
  }));

  const hungSock = {
    newsletterReactMessage: () => new Promise<void>(() => {
      // Simulate stuck Baileys websocket query that never resolves
    }),
  };

  let retryFirstTry = true;
  const unfollowedSock = {
    newsletterMetadata: async (type: string, key: string) => {
      metadataCalls.push({ type, key });
      return { id: '120363409033956049@newsletter', invite: key };
    },
    newsletterFollow: async (jid: string) => {
      followCalls.push(jid);
    },
    newsletterReactMessage: async () => {
      if (retryFirstTry) {
        retryFirstTry = false;
        throw new Error('not following channel');
      }
    },
  };

  const startedAt = Date.now();
  const res = await boostChannelPostAcrossSessions({
    jid: '120363409033956049@newsletter',
    serverId: '777',
    inviteCode: '0029Vb78kB48kyyJDcRGII1m',
    emojis: ['🔥', '❤️', '👑', '⚡'],
    sessions: [
      { number: '923009990000', sock: hungSock },
      { number: '923009990001', sock: unfollowedSock },
      ...fastSessions,
    ],
    minDelayMs: 0,
    maxDelayMs: 0,
    concurrency: 5,
    opTimeoutMs: 500,
    autoFollowOnRetry: true,
  });
  const elapsedMs = Date.now() - startedAt;

  assert.equal(res.totalSessions, 22);
  assert.equal(res.reactedCount, 21, 'All 20 fast sessions + 1 recovered session must react despite hung socket');
  assert.equal(res.errors.length, 1);
  assert.equal(res.errors[0].session, '923009990000');
  assert.match(res.errors[0].error, /timeout/i);
  assert.deepEqual(metadataCalls, [{ type: 'invite', key: '0029Vb78kB48kyyJDcRGII1m' }]);
  assert.deepEqual(followCalls, ['120363409033956049@newsletter']);
  assert.ok(elapsedMs < 1800, `Bounded concurrency + 500ms timeout should complete quickly (took ${elapsedMs}ms)`);
});

test('.chreactboost forwards inviteCode + selfAliases and warns when remote servers are unreachable', async () => {
  const { clusterBalancer } = await import('../server/clusterBalancer');
  const origFanOut = clusterBalancer.fanOutChannelBoostToCluster.bind(clusterBalancer);
  let capturedFanOutParams: any = null;

  try {
    const localSock: any = {
      user: { id: '923001234567:1@s.whatsapp.net' },
      newsletterMetadata: async (_type: string, key: string) => ({
        id: '120363409033956049@newsletter',
        name: 'ALI-MD Official',
        invite: key,
      }),
      newsletterReactMessage: async () => {},
    };

    setRuntimeSessionBridge({
      getLiveSessions: () => [{ number: '923001234567', sock: localSock, getSock: () => localSock }],
    } as any);

    (clusterBalancer as any).fanOutChannelBoostToCluster = async (params: any) => {
      capturedFanOutParams = params;
      return {
        totalSessions: 7,
        reactedCount: 7,
        emojiBreakdown: { '🔥': 4, '❤️': 3 },
        errors: [{ session: 'server_9', error: 'Auth mismatch (HTTP 401)' }],
        serversAttempted: 9,
        serversReached: 7,
        outdatedWorkers: 0,
      };
    };

    const out = await handleCommand(
      '.chreactboost https://whatsapp.com/channel/0029Vb78kB48kyyJDcRGII1m/456 🔥❤️',
      {
        senderName: 'Ali',
        sock: localSock,
        remoteJid: '923001234567@s.whatsapp.net',
      }
    );

    assert.equal(capturedFanOutParams?.inviteCode, '0029Vb78kB48kyyJDcRGII1m');
    assert.ok(Array.isArray(capturedFanOutParams?.selfAliases));
    assert.ok(typeof out === 'string' && out.includes('8 / 8 live session(s) (8/10 servers)'));
    assert.ok(out.includes('2 remote server(s) could not be reached'));
  } finally {
    (clusterBalancer as any).fanOutChannelBoostToCluster = origFanOut;
  }
});

test('.chreactboost sends ⏳ waiting emoji immediately and ✅ complete (or ❌ on failure) after boost', async () => {
  const { clusterBalancer } = await import('../server/clusterBalancer');
  const origFanOut = clusterBalancer.fanOutChannelBoostToCluster.bind(clusterBalancer);

  try {
    (clusterBalancer as any).fanOutChannelBoostToCluster = async () => ({
      totalSessions: 0,
      reactedCount: 0,
      emojiBreakdown: {},
      errors: [],
      serversAttempted: 0,
      serversReached: 0,
      outdatedWorkers: 0,
    });

    const sentCmdReacts: string[] = [];
    const okSock: any = {
      user: { id: '923001234567:1@s.whatsapp.net' },
      sendMessage: async (_jid: string, payload: any) => {
        if (payload?.react?.text) sentCmdReacts.push(payload.react.text);
      },
      newsletterMetadata: async () => ({
        id: '120363409033956049@newsletter',
        name: 'ALI-MD Official',
        invite: '0029Vb78kB48kyyJDcRGII1m',
      }),
      newsletterReactMessage: async () => {},
    };

    setRuntimeSessionBridge({
      getLiveSessions: () => [{ number: '923001234567', sock: okSock, getSock: () => okSock }],
    } as any);

    const okOut = await handleCommand(
      '.chreactboost https://whatsapp.com/channel/0029Vb78kB48kyyJDcRGII1m/555 🔥❤️',
      {
        senderName: 'Ali',
        sock: okSock,
        remoteJid: '923001234567@s.whatsapp.net',
        rawMessage: {
          key: { remoteJid: '923001234567@s.whatsapp.net', id: 'cmd_wait_ok' },
          message: { conversation: '.chreactboost https://whatsapp.com/channel/0029Vb78kB48kyyJDcRGII1m/555 🔥❤️' },
        },
      }
    );
    assert.ok(typeof okOut === 'string' && okOut.includes('CHANNEL POST BOOSTED'));
    assert.deepEqual(sentCmdReacts, ['⏳', '✅']);

    // Failure case: reaction rejected -> must react ⏳ then ❌
    const failReacts: string[] = [];
    const failSock: any = {
      user: { id: '923001234567:1@s.whatsapp.net' },
      sendMessage: async (_jid: string, payload: any) => {
        if (payload?.react?.text) failReacts.push(payload.react.text);
      },
      newsletterMetadata: async () => ({
        id: '120363409033956049@newsletter',
        name: 'ALI-MD Official',
      }),
      newsletterReactMessage: async () => {
        throw new Error('403 forbidden');
      },
    };
    setRuntimeSessionBridge({
      getLiveSessions: () => [{ number: '923001234567', sock: failSock, getSock: () => failSock }],
    } as any);

    const failOut = await handleCommand(
      '.chreactboost https://whatsapp.com/channel/0029Vb78kB48kyyJDcRGII1m/556 🔥',
      {
        senderName: 'Ali',
        sock: failSock,
        remoteJid: '923001234567@s.whatsapp.net',
        rawMessage: {
          key: { remoteJid: '923001234567@s.whatsapp.net', id: 'cmd_wait_fail' },
          message: { conversation: '.chreactboost https://whatsapp.com/channel/0029Vb78kB48kyyJDcRGII1m/556 🔥' },
        },
      }
    );
    assert.ok(typeof failOut === 'string' && failOut.includes('Boost Failed'));
    assert.deepEqual(failReacts, ['⏳', '❌']);
  } finally {
    (clusterBalancer as any).fanOutChannelBoostToCluster = origFanOut;
  }
});

test('boostChannelPostAcrossSessions enforces totalTimeoutMs and skips follow retry on timed-out sockets', async () => {
  let followCalledOnHung = false;
  const hungSessions = Array.from({ length: 12 }, (_, i) => ({
    number: `9230088800${String(i).padStart(2, '0')}`,
    sock: {
      newsletterFollow: async () => {
        followCalledOnHung = true;
      },
      newsletterReactMessage: () => new Promise<void>(() => {}),
    },
  }));

  const startedAt = Date.now();
  const res = await boostChannelPostAcrossSessions({
    jid: '120363409033956049@newsletter',
    serverId: '999',
    emojis: ['🔥', '👑'],
    sessions: hungSessions,
    minDelayMs: 0,
    maxDelayMs: 0,
    concurrency: 4,
    opTimeoutMs: 450,
    totalTimeoutMs: 700,
    autoFollowOnRetry: true,
  });
  const elapsedMs = Date.now() - startedAt;

  assert.equal(res.totalSessions, 12);
  assert.equal(res.reactedCount, 0);
  assert.equal(followCalledOnHung, false, 'Must not waste time retrying newsletterFollow after socket timeout');
  assert.ok(elapsedMs < 1300, `totalTimeoutMs must strictly cap runtime (took ${elapsedMs}ms)`);
});

test('extractNewsletterServerIds and findNewChannelPostServerIds seed baseline safely and detect only new posts', () => {
  const xmlPayload = {
    tag: 'iq',
    content: [
      {
        tag: 'message_updates',
        content: [
          { tag: 'message', attrs: { server_id: '245' } },
          { tag: 'message', attrs: { server_id: '248' } },
          { tag: 'message', attrs: { server_id: '246' } },
          { tag: 'message', attrs: { server_id: '248' } },
        ],
      },
    ],
  };

  assert.deepEqual(extractNewsletterServerIds(xmlPayload), [245, 246, 248]);
  assert.deepEqual(extractNewsletterServerIds({ messages: [{ serverMessageId: 12 }, { serverId: 15 }] }), [12, 15]);
  assert.deepEqual(extractNewsletterServerIds(null), []);

  // First cold poll with no baseline must NEVER spam historical posts
  const firstPoll = findNewChannelPostServerIds([245, 246, 248], undefined, 3);
  assert.deepEqual(firstPoll, { nextBaseline: 248, newServerIds: [] });

  // Empty channel first poll sets baseline to 0 so the very first post triggers
  const emptyChannelPoll = findNewChannelPostServerIds([], undefined, 3);
  assert.deepEqual(emptyChannelPoll, { nextBaseline: 0, newServerIds: [] });
  const veryFirstPost = findNewChannelPostServerIds([101], emptyChannelPoll.nextBaseline, 3);
  assert.deepEqual(veryFirstPost, { nextBaseline: 101, newServerIds: [101] });

  // Subsequent poll with no new posts
  const noChange = findNewChannelPostServerIds([245, 246, 248], 248, 3);
  assert.deepEqual(noChange, { nextBaseline: 248, newServerIds: [] });

  // Subsequent poll with 2 new posts returns both in ascending order
  const twoNew = findNewChannelPostServerIds([248, 249, 250], 248, 3);
  assert.deepEqual(twoNew, { nextBaseline: 250, newServerIds: [249, 250] });

  // Burst of 5 new posts is capped to 3 newest while advancing baseline to latest
  const burst = findNewChannelPostServerIds([251, 252, 253, 254, 255], 250, 3);
  assert.deepEqual(burst, { nextBaseline: 255, newServerIds: [253, 254, 255] });
});

test('.chreactboost set/list/emojis/on/off/mode/remove manages permanent 24/7 auto-react channels with ⏳ -> ✅', async () => {
  const { clusterBalancer } = await import('../server/clusterBalancer');
  const origFollowFanOut = clusterBalancer.fanOutChannelFollowToCluster.bind(clusterBalancer);

  try {
    botDb.updateSetting(CHANNEL_AUTO_REACT_SETTING_KEY, '');

    (clusterBalancer as any).fanOutChannelFollowToCluster = async () => ({
      totalSessions: 4,
      followedSessions: 4,
      serversReached: 2,
      serversAttempted: 2,
    });

    const cmdReacts: string[] = [];
    const followedJids: string[] = [];
    const subscribedJids: string[] = [];

    const mockSock1: any = {
      user: { id: '923001111111:1@s.whatsapp.net' },
      sendMessage: async (_jid: string, payload: any) => {
        if (payload?.react?.text) cmdReacts.push(payload.react.text);
      },
      newsletterMetadata: async (_type: string, key: string) => ({
        id: '120363409033956049@newsletter',
        name: 'ALI-MD Official',
        invite: key.includes('@') ? '0029Vb78kB48kyyJDcRGII1m' : key,
      }),
      newsletterFollow: async (jid: string) => {
        followedJids.push(`s1:${jid}`);
      },
      subscribeNewsletterUpdates: async (jid: string) => {
        subscribedJids.push(jid);
        return { duration: '3600' };
      },
      newsletterFetchMessages: async () => ({
        tag: 'iq',
        content: [{ tag: 'message_updates', content: [{ tag: 'message', attrs: { server_id: '320' } }] }],
      }),
    };

    const mockSock2: any = {
      user: { id: '923002222222:1@s.whatsapp.net' },
      newsletterFollow: async (jid: string) => {
        followedJids.push(`s2:${jid}`);
      },
    };

    setRuntimeSessionBridge({
      getLiveSessions: () => [
        { number: '923001111111', sock: mockSock1, getSock: () => mockSock1 },
        { number: '923002222222', sock: mockSock2, getSock: () => mockSock2 },
      ],
    } as any);

    // 1. Permanently set channel via .chreactboost set <link> 🔥❤️👑⚡
    const setOut = await handleCommand(
      '.chreactboost set https://whatsapp.com/channel/0029Vb78kB48kyyJDcRGII1m 🔥❤️👑⚡',
      {
        senderName: 'Ali',
        sock: mockSock1,
        remoteJid: '923001111111@s.whatsapp.net',
        rawMessage: {
          key: { remoteJid: '923001111111@s.whatsapp.net', id: 'cmd_set_perm' },
          message: { conversation: '.chreactboost set https://whatsapp.com/channel/0029Vb78kB48kyyJDcRGII1m 🔥❤️👑⚡' },
        },
      }
    );
    assert.ok(typeof setOut === 'string' && setOut.includes('CHANNEL AUTO-REACT ADDED'));
    assert.ok(setOut.includes('PERMANENT ACTIVE (24/7)'));
    assert.deepEqual(cmdReacts, ['⏳', '✅']);
    assert.deepEqual(followedJids, [
      's1:120363409033956049@newsletter',
      's2:120363409033956049@newsletter',
    ]);
    assert.deepEqual(subscribedJids, ['120363409033956049@newsletter']);

    const saved = normalizeChannelAutoReactConfig(botDb.getSettings()[CHANNEL_AUTO_REACT_SETTING_KEY]);
    assert.equal(saved.enabled, true);
    assert.equal(saved.channels.length, 1);
    assert.equal(saved.channels[0].jid, '120363409033956049@newsletter');
    assert.equal(saved.channels[0].baselineServerId, 320);
    assert.deepEqual(saved.channels[0].emojis, ['🔥', '❤️', '👑', '⚡']);

    // 2. .chreactboost list shows saved channel
    const listOut = await handleCommand('.chreactboost list', {
      senderName: 'Ali',
      sock: mockSock1,
      remoteJid: '923001111111@s.whatsapp.net',
    });
    assert.ok(typeof listOut === 'string' && listOut.includes('ALI-MD Official'));
    assert.ok(listOut.includes('120363409033956049@newsletter'));

    // 3. .chreactboost emojis 1 💯🚀
    const emojiOut = await handleCommand('.chreactboost emojis 1 💯🚀', {
      senderName: 'Ali',
      sock: mockSock1,
      remoteJid: '923001111111@s.whatsapp.net',
    });
    assert.ok(typeof emojiOut === 'string' && emojiOut.includes('💯 🚀'));

    // 4. .chreactboost set 🔥👑 replying to a forwarded channel post updates it seamlessly
    const replySetOut = await handleCommand('.chreactboost set 🔥👑', {
      senderName: 'Ali',
      sock: mockSock1,
      remoteJid: '923001111111@s.whatsapp.net',
      rawMessage: {
        key: { remoteJid: '923001111111@s.whatsapp.net', id: 'cmd_set_reply' },
        message: {
          extendedTextMessage: {
            text: '.chreactboost set 🔥👑',
            contextInfo: {
              quotedMessage: {
                extendedTextMessage: {
                  text: 'Channel broadcast',
                  contextInfo: {
                    forwardedNewsletterMessageInfo: {
                      newsletterJid: '120363409033956049@newsletter',
                      newsletterName: 'ALI-MD Official',
                      serverMessageId: 325,
                    },
                  },
                },
              },
            },
          },
        },
      },
    });
    assert.ok(typeof replySetOut === 'string' && replySetOut.includes('CHANNEL AUTO-REACT UPDATED'));
    const afterReply = normalizeChannelAutoReactConfig(botDb.getSettings()[CHANNEL_AUTO_REACT_SETTING_KEY]);
    assert.deepEqual(afterReply.channels[0].emojis, ['🔥', '👑']);

    // 5. .chreactboost off / on / remove 1
    const offOut = await handleCommand('.chreactboost off', {
      senderName: 'Ali',
      sock: mockSock1,
      remoteJid: '923001111111@s.whatsapp.net',
    });
    assert.ok(typeof offOut === 'string' && offOut.includes('OFF'));

    const onOut = await handleCommand('.chreactboost on', {
      senderName: 'Ali',
      sock: mockSock1,
      remoteJid: '923001111111@s.whatsapp.net',
    });
    assert.ok(typeof onOut === 'string' && onOut.includes('ACTIVE (24/7)'));

    const rmOut = await handleCommand('.chreactboost remove 1', {
      senderName: 'Ali',
      sock: mockSock1,
      remoteJid: '923001111111@s.whatsapp.net',
    });
    assert.ok(typeof rmOut === 'string' && rmOut.includes('Removed'));
    const finalCfg = normalizeChannelAutoReactConfig(botDb.getSettings()[CHANNEL_AUTO_REACT_SETTING_KEY]);
    assert.equal(finalCfg.channels.length, 0);
  } finally {
    (clusterBalancer as any).fanOutChannelFollowToCluster = origFollowFanOut;
  }
});

test('.chreactboost <link> uses 2-arg newsletterFetchMessages(jid, 5) with BinaryNode XML and .chreactboost on supports link & re-enabling paused channels', async () => {
  const { setRuntimeSessionBridge } = await import('./folderCommandExecutor');
  const { clusterBalancer } = await import('../server/clusterBalancer');
  const origFollowFanOut = clusterBalancer.fanOutChannelFollowToCluster;
  const origBoostFanOut = clusterBalancer.fanOutChannelBoostToCluster;
  (clusterBalancer as any).fanOutChannelFollowToCluster = async () => ({
    totalSessions: 0,
    followedSessions: 0,
    serversReached: 0,
    serversAttempted: 0,
  });
  (clusterBalancer as any).fanOutChannelBoostToCluster = async () => ({
    totalSessions: 0,
    reactedCount: 0,
    emojiBreakdown: {},
    errors: [],
    serversAttempted: 0,
    serversReached: 0,
    outdatedWorkers: 0,
  });

  const fetchCalls: any[][] = [];
  const followCalls: string[] = [];
  const subCalls: string[] = [];
  const reactCalls: Array<{ jid: string; serverId: string; emoji: string }> = [];

  const sock: any = {
    user: { id: '923009999999:1@s.whatsapp.net' },
    sendMessage: async () => ({ key: { id: 'ack' } }),
    newsletterMetadata: async () => ({
      id: '120363409033956055@newsletter',
      thread_metadata: {
        name: { text: 'Test Boost Channel' },
        invite: '0029VbTestBoost123456',
      },
    }),
    newsletterFollow: async (jid: string) => {
      followCalls.push(jid);
    },
    subscribeNewsletterUpdates: async (jid: string) => {
      subCalls.push(jid);
    },
    newsletterFetchMessages: async (...args: any[]) => {
      fetchCalls.push(args);
      // Baileys v7.2 returns BinaryNode XML (NOT an array)
      return {
        tag: 'iq',
        attrs: { type: 'result' },
        content: [
          {
            tag: 'message_updates',
            attrs: {},
            content: [
              { tag: 'message', attrs: { server_id: '701' } },
              { tag: 'message', attrs: { server_id: '705' } },
            ],
          },
        ],
      };
    },
    newsletterReactMessage: async (jid: string, serverId: string, emoji: string) => {
      reactCalls.push({ jid, serverId, emoji });
    },
  };

  setRuntimeSessionBridge({
    getLiveSessions: () => [{ number: '923009999999', sock, getSock: () => sock }],
  } as any);

  try {
    // 1. Instant boost from bare channel link (NO /postId) must call newsletterFetchMessages(jid, 5) and pick newest ID #705
    const boostOut = await handleCommand(
      '.chreactboost https://whatsapp.com/channel/0029VbTestBoost123456 🔥❤️',
      {
        senderName: 'Ali',
        sock,
        remoteJid: '923009999999@s.whatsapp.net',
      }
    );
    assert.ok(typeof boostOut === 'string' && boostOut.includes('#705'), `Expected newest post #705, got: ${boostOut}`);
    assert.deepEqual(fetchCalls[0], ['120363409033956055@newsletter', 5]);
    assert.equal(reactCalls.length, 1);
    assert.equal(reactCalls[0].serverId, '705');

    // 2. `.chreactboost on <link> 🔥👑` adds, enables, follows, subscribes & seeds baseline automatically
    followCalls.length = 0;
    subCalls.length = 0;
    const onLinkOut = await handleCommand(
      '.chreactboost on https://whatsapp.com/channel/0029VbTestBoost123456 🔥👑',
      {
        senderName: 'Ali',
        sock,
        remoteJid: '923009999999@s.whatsapp.net',
      }
    );
    assert.ok(typeof onLinkOut === 'string' && onLinkOut.includes('CHANNEL AUTO-REACT'), `Expected added/updated confirmation, got: ${onLinkOut}`);
    assert.ok(followCalls.includes('120363409033956055@newsletter'));
    assert.ok(subCalls.includes('120363409033956055@newsletter'));
    const cfgAfterOnLink = normalizeChannelAutoReactConfig(botDb.getSettings()[CHANNEL_AUTO_REACT_SETTING_KEY]);
    assert.equal(cfgAfterOnLink.enabled, true);
    assert.equal(cfgAfterOnLink.channels[0].baselineServerId, 705);

    // 3. When individual channel is paused and global is off, `.chreactboost on` re-enables it AND follows/subscribes
    await handleCommand('.chreactboost off 1', { senderName: 'Ali', sock, remoteJid: '923009999999@s.whatsapp.net' });
    await handleCommand('.chreactboost off', { senderName: 'Ali', sock, remoteJid: '923009999999@s.whatsapp.net' });
    followCalls.length = 0;
    subCalls.length = 0;
    const onAllOut = await handleCommand('.chreactboost on', {
      senderName: 'Ali',
      sock,
      remoteJid: '923009999999@s.whatsapp.net',
    });
    assert.ok(typeof onAllOut === 'string' && onAllOut.includes('Watching *1* channel(s)'), `Expected 1 active channel, got: ${onAllOut}`);
    const cfgAfterOnAll = normalizeChannelAutoReactConfig(botDb.getSettings()[CHANNEL_AUTO_REACT_SETTING_KEY]);
    assert.equal(cfgAfterOnAll.enabled, true);
    assert.equal(cfgAfterOnAll.channels[0].enabled, true);

    // Cleanup
    await handleCommand('.chreactboost remove 1', { senderName: 'Ali', sock, remoteJid: '923009999999@s.whatsapp.net' });
  } finally {
    (clusterBalancer as any).fanOutChannelFollowToCluster = origFollowFanOut;
    (clusterBalancer as any).fanOutChannelBoostToCluster = origBoostFanOut;
  }
});


