import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  AbsentRecoveryLimiter,
  withTimeout,
  buildCachedImageProtoPayload,
  evaluatePrimaryWatchdogAction,
  evaluateSecondaryStuckConnecting,
  computeReconnectDelayMs,
  evaluateDisconnectAutoClear,
  DEFAULT_FALLBACK_WA_VERSION,
  pickHighestWaVersion,
  parseWaClientRevisionFromText,
  SessionSyncThrottle,
  AsyncConcurrencyLimiter,
  evaluateMemoryPressureLevel,
  BoundedTtlCache,
  selectEssentialAuthFileNames,
  extractCredsOwnerTokens,
  createMonitoredSignalKeyStore,
  shouldAllowFreshAppendCommand,
  isRateOverlimitError,
  isProfilePicUnavailableError,
  retryOnRateOverlimit,
  patchCachedGroupMetadataFields,
  patchCachedGroupMetadataParticipants,
  ProfilePictureCache,
  SocketRateLimitGate,
  getOrCreateSocketRateLimitGate,
  isSocketInRateLimitCooldown,
  shouldPullGitHubVaultOnBoot,
  resolveNodeScopeAfterDiscovery,
  selectPrimaryRestoreBackup,
  evaluateRestartExecutionPlan,
  evaluateLocalSessionConnectionStatus,
  evaluateMissingDiskSecondaryRecovery,
  shouldAcceptAutoDetectedUrl,
  evaluateClusterRoleFromDiscovery,
  collectGroupParticipantLidPnPairs,
  planVaultSessionFileWrites,
  evaluateBootRestore401Recovery,
  evaluateClusterIdentityHintSafety,
  evaluatePreOpenLoginRecovery,
  shouldRetryPairingAsFreshLogin,
  shouldRecoverPostPair401OnTempSocket,
  shouldBypassAndroidOnPairingRetry,
  PAIR_RETRY_FALLBACK_TTL_MS,
  shouldFallbackToChromeOnPairingIqError,
  shouldRecordPairingFailureOnClose,
  evaluateInitialAppStateSyncAction,
  resolveInitialAppStateSyncCollections,
  shouldReuseActivePairingSession,
  classifySignalDecryptionError,
  jidToCandidateSignalAddressKeys,
  extractDecryptionFailurePeerJids,
  SignalDecryptionRecovery,
} from './runtimeResilience.ts';
import {
  getCachedGroupMetadata,
  primeGroupMetadataCache,
  patchGroupMetadataCache,
  patchGroupMetadataParticipantsCache,
  invalidateGroupMetadataCache,
  trimGroupMetadataCache,
  clearProfilePictureCache,
  getCachedProfilePictureUrl,
} from './folderCommandExecutor.ts';

test('withTimeout resolves fast promises and rejects stalled promises cleanly', async () => {
  const fastResult = await withTimeout(Promise.resolve('ok'), 250, 'should not timeout');
  assert.equal(fastResult, 'ok');

  let slowTimer: ReturnType<typeof setTimeout> | null = null;
  try {
    const slowPromise = new Promise<string>((resolve) => {
      slowTimer = setTimeout(() => resolve('late'), 300);
    });
    await assert.rejects(
      () => withTimeout(slowPromise, 40, 'Command timed out'),
      /Command timed out/
    );
  } finally {
    if (slowTimer) clearTimeout(slowTimer);
  }
});

test('AbsentRecoveryLimiter deduplicates repeat IDs and suppresses offline non-VO storms', () => {
  const limiter = new AbsentRecoveryLimiter({
    cooldownMs: 60_000,
    burstWindowMs: 10_000,
    maxBurstPerWindow: 2,
  });

  // Historical / offline 'append' non-VO stubs must be skipped so reconnects do not stall the socket
  const offlineNonVo = limiter.evaluate({
    msgId: 'MSG_APPEND_1',
    isConfirmedViewOnce: false,
    upsertType: 'append',
    batchSize: 1,
    now: 1000,
  });
  assert.equal(offlineNonVo.allowed, false);
  assert.equal(offlineNonVo.reason, 'offline_non_vo_skipped');

  // Large batch (> 4 messages) non-VO stubs are skipped as well
  const bulkNonVo = limiter.evaluate({
    msgId: 'MSG_BULK_1',
    isConfirmedViewOnce: false,
    upsertType: 'notify',
    batchSize: 12,
    now: 1000,
  });
  assert.equal(bulkNonVo.allowed, false);
  assert.equal(bulkNonVo.reason, 'offline_non_vo_skipped');

  // Single live non-VO stub is allowed once, then deduplicated within cooldown
  const live1 = limiter.evaluate({
    msgId: 'MSG_LIVE_1',
    isConfirmedViewOnce: false,
    upsertType: 'notify',
    batchSize: 1,
    now: 2000,
  });
  assert.equal(live1.allowed, true);

  const dup = limiter.evaluate({
    msgId: 'MSG_LIVE_1',
    isConfirmedViewOnce: false,
    upsertType: 'notify',
    batchSize: 1,
    now: 5000,
  });
  assert.equal(dup.allowed, false);
  assert.equal(dup.reason, 'duplicate_recent');

  // Confirmed View-Once messages can still recover up to higher burst cap
  for (let i = 0; i < 5; i++) {
    const res = limiter.evaluate({
      msgId: `VO_${i}`,
      isConfirmedViewOnce: true,
      upsertType: 'append',
      batchSize: 20,
      now: 6000 + i,
    });
    assert.equal(res.allowed, true);
  }

  // After burst window expires, rate-limiter permits again cleanly
  const afterWindow = limiter.evaluate({
    msgId: 'MSG_LIVE_LATER',
    isConfirmedViewOnce: false,
    upsertType: 'notify',
    batchSize: 1,
    now: 20_000,
  });
  assert.equal(afterWindow.allowed, true);
});

test('buildCachedImageProtoPayload attaches caption, contextInfo, and mentions cleanly', () => {
  const prepared = {
    url: 'https://mmg.whatsapp.net/o1/v/t62/cached-banner',
    directPath: '/o1/v/t62/cached-banner',
    mimetype: 'image/jpeg',
    mediaKey: Buffer.from('123456'),
  };

  const payload = buildCachedImageProtoPayload({
    preparedImageMessage: prepared,
    caption: 'Pong 42ms',
    contextInfo: { forwardingScore: 999, isForwarded: true },
    mentions: ['923001112233@s.whatsapp.net'],
  });

  assert.ok(payload);
  assert.equal(payload.imageMessage.url, prepared.url);
  assert.equal(payload.imageMessage.caption, 'Pong 42ms');
  assert.equal(payload.imageMessage.contextInfo.isForwarded, true);
  assert.deepEqual(payload.imageMessage.contextInfo.mentionedJid, ['923001112233@s.whatsapp.net']);
});

test('evaluatePrimaryWatchdogAction recovers sockets stuck indefinitely in connecting or hung init', () => {
  const now = 1_000_000;

  // Stuck in connecting for 70s -> MUST trigger recover_stuck_connecting (previously skipped forever!)
  assert.equal(
    evaluatePrimaryWatchdogAction({
      isShuttingDown: false,
      isPairingInProgress: false,
      isResetting: false,
      hasRegisteredSession: true,
      connectionState: 'connecting',
      isInitializing: false,
      initStartedAt: null,
      connectingStartedAt: now - 70_000,
      hasPendingReconnectTimer: false,
      hasSocket: true,
      wsClosed: false,
      now,
    }),
    'recover_stuck_connecting'
  );

  // Connecting for only 20s -> allow handshake to finish
  assert.equal(
    evaluatePrimaryWatchdogAction({
      isShuttingDown: false,
      isPairingInProgress: false,
      isResetting: false,
      hasRegisteredSession: true,
      connectionState: 'connecting',
      isInitializing: false,
      initStartedAt: null,
      connectingStartedAt: now - 20_000,
      hasPendingReconnectTimer: false,
      hasSocket: true,
      wsClosed: false,
      now,
    }),
    'noop'
  );

  // Hung inside initWhatsApp for 85s -> force recover_stuck_connecting
  assert.equal(
    evaluatePrimaryWatchdogAction({
      isShuttingDown: false,
      isPairingInProgress: false,
      isResetting: false,
      hasRegisteredSession: true,
      connectionState: 'connecting',
      isInitializing: true,
      initStartedAt: now - 85_000,
      connectingStartedAt: now - 85_000,
      hasPendingReconnectTimer: false,
      hasSocket: false,
      wsClosed: true,
      now,
    }),
    'recover_stuck_connecting'
  );

  // Open socket with closed underlying WebSocket -> revive_dead_ws
  assert.equal(
    evaluatePrimaryWatchdogAction({
      isShuttingDown: false,
      isPairingInProgress: false,
      isResetting: false,
      hasRegisteredSession: true,
      connectionState: 'open',
      isInitializing: false,
      initStartedAt: null,
      connectingStartedAt: null,
      hasPendingReconnectTimer: false,
      hasSocket: true,
      wsClosed: true,
      now,
    }),
    'revive_dead_ws'
  );

  // Healthy open socket -> probe_open_socket
  assert.equal(
    evaluatePrimaryWatchdogAction({
      isShuttingDown: false,
      isPairingInProgress: false,
      isResetting: false,
      hasRegisteredSession: true,
      connectionState: 'open',
      isInitializing: false,
      initStartedAt: null,
      connectingStartedAt: null,
      hasPendingReconnectTimer: false,
      hasSocket: true,
      wsClosed: false,
      now,
    }),
    'probe_open_socket'
  );

  // Actively pairing -> never interrupt
  assert.equal(
    evaluatePrimaryWatchdogAction({
      isShuttingDown: false,
      isPairingInProgress: true,
      isResetting: false,
      hasRegisteredSession: true,
      connectionState: 'connecting',
      isInitializing: false,
      initStartedAt: null,
      connectingStartedAt: now - 120_000,
      hasPendingReconnectTimer: false,
      hasSocket: true,
      wsClosed: false,
      now,
    }),
    'noop'
  );
});

test('evaluateSecondaryStuckConnecting & computeReconnectDelayMs handle stale secondary sockets and backoff', () => {
  const now = 500_000;
  const stuck = evaluateSecondaryStuckConnecting(
    [
      { phone: '923001111111', startedAt: now - 90_000, dir: '/tmp/a', sourceLabel: 'QR' },
      { phone: '923002222222', startedAt: now - 90_000, dir: '/tmp/b', sourceLabel: 'Pairing Code' },
      { phone: '923003333333', startedAt: now - 20_000, dir: '/tmp/c', sourceLabel: 'Pairing Code' },
      { phone: '923004444444', startedAt: now - 90_000, dir: '/tmp/d', sourceLabel: 'QR' },
    ],
    new Set(['923002222222']),
    new Set(['923004444444']),
    now,
    75_000
  );
  assert.equal(stuck.length, 1);
  assert.equal(stuck[0].phone, '923001111111');

  assert.equal(computeReconnectDelayMs({ statusCode: 515, attempts: 1 }), 350);
  assert.ok(computeReconnectDelayMs({ statusCode: 440, attempts: 1 }) >= 10_000);
  assert.ok(computeReconnectDelayMs({ statusCode: 428, attempts: 10 }) <= 45_000);
});

test('pickHighestWaVersion never regresses to stale 405 versions and parses sw.js revisions', () => {
  // Stale GitHub Baileys version (1043857760) must lose to live WA Web version (1058888057)
  assert.deepEqual(
    pickHighestWaVersion([[2, 3000, 1043857760], [2, 3000, 1058888057]]),
    [2, 3000, 1058888057]
  );

  // Newer future live revision beats built-in fallback
  assert.deepEqual(
    pickHighestWaVersion([[2, 3000, 1043857760], [2, 3000, 1099999999]]),
    [2, 3000, 1099999999]
  );

  // Only stale or invalid candidates -> stays on modern floor fallback
  assert.deepEqual(
    pickHighestWaVersion([null, undefined, [1, 0, 0], [2, 3000, 1027934701]]),
    DEFAULT_FALLBACK_WA_VERSION
  );

  // Extracts revision from web.whatsapp.com/sw.js payload
  assert.deepEqual(
    parseWaClientRevisionFromText('self.__sw={"client_revision":1056616254,"foo":"bar"}'),
    [2, 3000, 1056616254]
  );
  assert.equal(parseWaClientRevisionFromText('<html>no revision here</html>'), null);
});

test('SessionSyncThrottle prevents multi-session backup storms while allowing forced syncs', () => {
  const throttle = new SessionSyncThrottle(45_000);
  assert.equal(throttle.shouldSync('923001111111', 10_000), true);
  throttle.markSynced('923001111111', 10_000);

  // Within 45s cooldown -> blocked for routine sync, allowed for force sync
  assert.equal(throttle.shouldSync('923001111111', 25_000, false), false);
  assert.equal(throttle.shouldSync('923001111111', 25_000, true), true);

  // Separate session phone is independent
  assert.equal(throttle.shouldSync('923002222222', 25_000, false), true);

  // After 45s cooldown -> allowed again
  assert.equal(throttle.shouldSync('923001111111', 56_000, false), true);
});

test('AsyncConcurrencyLimiter enforces maxConcurrency and drains queued tasks in FIFO order', async () => {
  const limiter = new AsyncConcurrencyLimiter(2);
  let active = 0;
  let maxObservedActive = 0;
  const finishOrder: number[] = [];

  const createTask = (id: number, delayMs: number) =>
    limiter.run(async () => {
      active++;
      if (active > maxObservedActive) maxObservedActive = active;
      await new Promise((r) => setTimeout(r, delayMs));
      active--;
      finishOrder.push(id);
      return id;
    });

  const results = await Promise.all([
    createTask(1, 25),
    createTask(2, 25),
    createTask(3, 10),
    createTask(4, 10),
  ]);

  assert.deepEqual(results, [1, 2, 3, 4]);
  assert.equal(maxObservedActive, 2);
  assert.equal(limiter.getActiveCount(), 0);
  assert.equal(limiter.getQueuedCount(), 0);
});

test('evaluateMemoryPressureLevel detects normal, elevated, and critical RAM thresholds under Render 350MB Ultra-Low RAM Shield', () => {
  const mb = (n: number) => n * 1024 * 1024;
  assert.equal(evaluateMemoryPressureLevel({ rssBytes: mb(210), heapUsedBytes: mb(130) }), 'normal');
  assert.equal(evaluateMemoryPressureLevel({ rssBytes: mb(265), heapUsedBytes: mb(150) }), 'elevated');
  assert.equal(evaluateMemoryPressureLevel({ rssBytes: mb(240), heapUsedBytes: mb(175) }), 'elevated');
  assert.equal(evaluateMemoryPressureLevel({ rssBytes: mb(335), heapUsedBytes: mb(190) }), 'critical');
  assert.equal(evaluateMemoryPressureLevel({ rssBytes: mb(300), heapUsedBytes: mb(225) }), 'critical');
});

test('evaluateDisconnectAutoClear only purges on explicit 401 logout and preserves sessions across 403/411/500/440/transient drops', () => {
  // Explicit phone-side device unlink (401 loggedOut)
  assert.deepEqual(evaluateDisconnectAutoClear({ statusCode: 401 }), {
    shouldAutoClear: true,
    reason: 'logged_out',
  });

  // 403, 411, 500, 440, 428 must keep reconnecting by default so transient WA errors never wipe saved sessions
  assert.deepEqual(evaluateDisconnectAutoClear({ statusCode: 403, consecutiveFailures: 10 }), {
    shouldAutoClear: false,
    reason: 'keep_reconnecting',
  });
  assert.deepEqual(evaluateDisconnectAutoClear({ statusCode: 411, consecutiveFailures: 10 }), {
    shouldAutoClear: false,
    reason: 'keep_reconnecting',
  });
  assert.deepEqual(evaluateDisconnectAutoClear({ statusCode: 500, consecutiveFailures: 12 }), {
    shouldAutoClear: false,
    reason: 'keep_reconnecting',
  });

  // Explicit caller bound still works when provided
  assert.deepEqual(
    evaluateDisconnectAutoClear({ statusCode: 500, consecutiveFailures: 6, maxBadSessionFailures: 6 }),
    { shouldAutoClear: true, reason: 'bad_session' }
  );

  // Never auto-clear during 515 post-pair restart or server shutdown
  assert.deepEqual(evaluateDisconnectAutoClear({ statusCode: 515, consecutiveFailures: 10 }), {
    shouldAutoClear: false,
    reason: 'restart_required',
  });
  assert.deepEqual(evaluateDisconnectAutoClear({ statusCode: 401, isShuttingDown: true }), {
    shouldAutoClear: false,
    reason: 'shutting_down',
  });

  // 440 connectionReplaced (deploy overlap) and transient network drops NEVER auto-purge sessions by default
  assert.deepEqual(evaluateDisconnectAutoClear({ statusCode: 440, consecutiveFailures: 12 }), {
    shouldAutoClear: false,
    reason: 'keep_reconnecting',
  });
  assert.deepEqual(evaluateDisconnectAutoClear({ statusCode: 428, consecutiveFailures: 20 }), {
    shouldAutoClear: false,
    reason: 'keep_reconnecting',
  });
});

test('BoundedTtlCache enforces maxEntries eviction, del, flushAll, and TTL expiration without timers', () => {
  const cache = new BoundedTtlCache<number>({ maxEntries: 16, ttlMs: 60_000 });
  for (let i = 1; i <= 25; i++) {
    cache.set(`k${i}`, i);
  }
  assert.equal(cache.size(), 16);
  assert.equal(cache.get('k1'), undefined);
  assert.equal(cache.get('k25'), 25);

  cache.del('k25');
  assert.equal(cache.get('k25'), undefined);

  cache.set('short', 99, 0.001);
  cache.prune(Date.now() + 5000);
  assert.equal(cache.get('short'), undefined);

  cache.flushAll();
  assert.equal(cache.size(), 0);

  cache.mset([
    { key: 'u1', value: 10 },
    { key: 'u2', value: 20 },
    { key: 'u3', value: 30 },
  ]);
  assert.deepEqual(cache.mget(['u1', 'u3', 'missing']), { u1: 10, u3: 30 });
  cache.mdel(['u1', 'u2']);
  assert.deepEqual(cache.mget(['u1', 'u2', 'u3']), { u3: 30 });
  cache.close();
  assert.equal(cache.size(), 0);
});

test('selectEssentialAuthFileNames filters non-essential files and caps pre-keys before reading disk', () => {
  const names = [
    'creds.json',
    'companion_mode.json',
    'tenant_binding.json',
    'session-123.json',
    'sender-key-abc.json',
    'lid-mapping-1.json',
    'random-temp.txt',
    'junk.json',
    'pre-key-1.json',
    'pre-key-2.json',
    'pre-key-10.json',
    'pre-key-99.json',
    'pre-key-50.json',
  ];
  const selected = selectEssentialAuthFileNames(names, 2);
  assert.ok(selected.includes('creds.json'));
  assert.ok(selected.includes('companion_mode.json'));
  assert.ok(selected.includes('tenant_binding.json'));
  assert.ok(selected.includes('session-123.json'));
  assert.ok(selected.includes('sender-key-abc.json'));
  assert.ok(selected.includes('lid-mapping-1.json'));
  assert.ok(selected.includes('pre-key-99.json'));
  assert.ok(selected.includes('pre-key-50.json'));
  assert.ok(!selected.includes('pre-key-1.json'));
  assert.ok(!selected.includes('pre-key-2.json'));
  assert.ok(!selected.includes('junk.json'));
  assert.ok(!selected.includes('random-temp.txt'));
});

test('isRateOverlimitError and isProfilePicUnavailableError distinguish 429 from 404/401 across Baileys shapes', () => {
  assert.equal(isRateOverlimitError(new Error('rate-overlimit')), true);
  assert.equal(isRateOverlimitError({ output: { statusCode: 429 }, message: 'Too Many Requests' }), true);
  assert.equal(isRateOverlimitError({ data: 429 }), true);
  assert.equal(isRateOverlimitError({ response: { status: 429 } }), true);
  assert.equal(isRateOverlimitError(new Error('item-not-found')), false);
  assert.equal(isRateOverlimitError({ output: { statusCode: 404 } }), false);

  assert.equal(isProfilePicUnavailableError(new Error('item-not-found')), true);
  assert.equal(isProfilePicUnavailableError({ output: { statusCode: 404 } }), true);
  assert.equal(isProfilePicUnavailableError({ output: { statusCode: 401 }, message: 'not-authorized' }), true);
  assert.equal(isProfilePicUnavailableError(new Error('rate-overlimit')), false);
  assert.equal(isProfilePicUnavailableError({ output: { statusCode: 429 } }), false);
});

test('retryOnRateOverlimit retries transient 429 errors with backoff and never retries non-429 errors', async () => {
  const delays: number[] = [];
  let attempts = 0;
  const result = await retryOnRateOverlimit(
    async () => {
      attempts++;
      if (attempts < 3) {
        const err: any = new Error('rate-overlimit');
        err.data = 429;
        throw err;
      }
      return 'delivered';
    },
    {
      maxRetries: 2,
      baseDelayMs: 500,
      maxDelayMs: 3000,
      jitterFn: () => 0.5,
      sleep: async (ms) => {
        delays.push(ms);
      },
    }
  );
  assert.equal(result, 'delivered');
  assert.equal(attempts, 3);
  assert.deepEqual(delays, [700, 1200]);

  // Non-429 error must throw immediately with 0 retries and 0 sleeps
  let non429Attempts = 0;
  const non429Delays: number[] = [];
  await assert.rejects(
    retryOnRateOverlimit(
      async () => {
        non429Attempts++;
        throw new Error('item-not-found');
      },
      {
        maxRetries: 2,
        sleep: async (ms) => {
          non429Delays.push(ms);
        },
      }
    ),
    /item-not-found/
  );
  assert.equal(non429Attempts, 1);
  assert.equal(non429Delays.length, 0);
});

test('patchCachedGroupMetadataFields and patchCachedGroupMetadataParticipants keep group cache fresh without extra IQs', () => {
  const base: Record<string, any> = {
    id: '120363000001@g.us',
    subject: 'Old Title',
    participants: [
      { id: '923001111111@s.whatsapp.net', admin: 'superadmin' },
      { id: '222222222@lid', phoneNumber: '923002222222@s.whatsapp.net', admin: null },
    ],
    size: 2,
  };

  const renamed = patchCachedGroupMetadataFields(base, { subject: 'New Title', announce: true });
  assert.equal(renamed?.subject, 'New Title');
  assert.equal(renamed?.announce, true);

  const afterAdd = patchCachedGroupMetadataParticipants(renamed, 'add', ['923003333333@s.whatsapp.net']);
  assert.equal(afterAdd?.participants.length, 3);
  assert.equal(afterAdd?.size, 3);

  const afterPromote = patchCachedGroupMetadataParticipants(afterAdd, 'promote', ['222222222@lid']);
  assert.equal(afterPromote?.participants.find((p: any) => p.id === '222222222@lid')?.admin, 'admin');

  const afterDemote = patchCachedGroupMetadataParticipants(afterPromote, 'demote', ['923002222222@s.whatsapp.net']);
  assert.equal(afterDemote?.participants.find((p: any) => p.id === '222222222@lid')?.admin, null);

  const afterRemove = patchCachedGroupMetadataParticipants(afterDemote, 'remove', ['923003333333@s.whatsapp.net']);
  assert.equal(afterRemove?.participants.length, 2);
});

test('ProfilePictureCache caches hits, deduplicates concurrent fetches, caches 404 negatives, and recovers from transient 429', async () => {
  let now = 1_000_000;
  const cache = new ProfilePictureCache({
    positiveTtlMs: 60_000,
    negativeTtlMs: 30_000,
    rateLimitCooldownMs: 15_000,
  });

  // 1) Transient 429 succeeds on retry and caches positive URL for subsequent calls
  let picFetches = 0;
  const fetchFn = async () => {
    picFetches++;
    if (picFetches === 1) throw new Error('rate-overlimit');
    return 'https://pps.whatsapp.net/dp1.jpg';
  };
  const [u1, u2] = await Promise.all([
    cache.getOrFetch('v1|923001@s.whatsapp.net|image', fetchFn, {
      now: () => now,
      retryOptions: { sleep: async () => {}, jitterFn: () => 0 },
    }),
    cache.getOrFetch('v1|923001@s.whatsapp.net|image', fetchFn, {
      now: () => now,
      retryOptions: { sleep: async () => {}, jitterFn: () => 0 },
    }),
  ]);
  assert.equal(u1, 'https://pps.whatsapp.net/dp1.jpg');
  assert.equal(u2, 'https://pps.whatsapp.net/dp1.jpg');
  assert.equal(picFetches, 2); // 1 fail + 1 retry, deduplicated across concurrent callers

  // Next call within TTL hits cache with 0 network fetches
  const u3 = await cache.getOrFetch('v1|923001@s.whatsapp.net|image', fetchFn, { now: () => now + 5_000 });
  assert.equal(u3, 'https://pps.whatsapp.net/dp1.jpg');
  assert.equal(picFetches, 2);

  // 2) Negative 404 is cached so repeated lookups don't hammer WhatsApp
  let missingFetches = 0;
  const missingFn = async () => {
    missingFetches++;
    throw new Error('item-not-found');
  };
  await assert.rejects(
    cache.getOrFetch('v1|923002@s.whatsapp.net|image', missingFn, { now: () => now }),
    /item-not-found/
  );
  await assert.rejects(
    cache.getOrFetch('v1|923002@s.whatsapp.net|image', missingFn, { now: () => now + 5_000 }),
    /item-not-found/
  );
  assert.equal(missingFetches, 1);

  // 3) Stale URL is served during 429 cooldown instead of failing
  now += 70_000; // expire positive TTL
  const staleRes = await cache.getOrFetch(
    'v1|923001@s.whatsapp.net|image',
    async () => {
      throw new Error('rate-overlimit');
    },
    { now: () => now, retryOptions: { maxRetries: 0 } }
  );
  assert.equal(staleRes, 'https://pps.whatsapp.net/dp1.jpg');
});

test('Shared groupMetadata & profilePictureUrl helpers serve Baileys cache without recursion or redundant IQs', async () => {
  const gid = '120363999888777@g.us';
  invalidateGroupMetadataCache(gid);
  clearProfilePictureCache();

  let rawGroupCalls = 0;
  const mockSock: any = {
    user: { id: '923009999999:1@s.whatsapp.net' },
    __rawGroupMetadata: async (id: string) => {
      rawGroupCalls++;
      return {
        id,
        subject: 'VIP Test Group',
        participants: [{ id: '923009999999@s.whatsapp.net', admin: 'admin' }],
      };
    },
    groupMetadata: async () => {
      throw new Error('Should call __rawGroupMetadata to avoid wrapper recursion');
    },
    __rawProfilePictureUrl: async (jid: string) => `https://pps.whatsapp.net/${jid}.jpg`,
  };

  // First call fetches once via __rawGroupMetadata
  const m1 = await getCachedGroupMetadata(mockSock, gid);
  assert.equal(m1?.subject, 'VIP Test Group');
  assert.equal(rawGroupCalls, 1);

  // Subsequent calls (simulating Baileys cachedGroupMetadata on sendMessage + react) hit cache with 0 extra IQs
  const m2 = await getCachedGroupMetadata(mockSock, gid);
  assert.equal(m2?.subject, 'VIP Test Group');
  assert.equal(rawGroupCalls, 1);

  // Event updates mutate cache in-place without triggering a new IQ
  patchGroupMetadataCache({ id: gid, subject: 'Updated VIP Group' });
  patchGroupMetadataParticipantsCache(gid, 'add', ['923001234567@s.whatsapp.net']);
  const m3 = await getCachedGroupMetadata(mockSock, gid);
  assert.equal(m3?.subject, 'Updated VIP Group');
  assert.equal(m3?.participants.length, 2);
  assert.equal(rawGroupCalls, 1);

  // primeGroupMetadataCache preloads a brand-new group with 0 IQs
  const gid2 = '120363999888778@g.us';
  invalidateGroupMetadataCache(gid2);
  primeGroupMetadataCache({
    id: gid2,
    subject: 'Primed Group',
    participants: [{ id: '923001111111@s.whatsapp.net', admin: null }],
  });
  const mPrimed = await getCachedGroupMetadata(mockSock, gid2);
  assert.equal(mPrimed?.subject, 'Primed Group');
  assert.equal(rawGroupCalls, 1);

  // getCachedProfilePictureUrl uses __rawProfilePictureUrl and caches result
  const p1 = await getCachedProfilePictureUrl(mockSock, '923001234567@s.whatsapp.net', 'image');
  assert.equal(p1, 'https://pps.whatsapp.net/923001234567@s.whatsapp.net.jpg');

  invalidateGroupMetadataCache(gid);
  invalidateGroupMetadataCache(gid2);
  clearProfilePictureCache();
});

test('SocketRateLimitGate coordinates shared cooldowns, recovers across transient 429s, and syncs with Baileys socket flags', async () => {
  let fakeNow = 1_000_000;
  const slept: number[] = [];
  const gate = new SocketRateLimitGate({
    baseDelayMs: 1000,
    maxDelayMs: 5000,
    maxWaitMs: 6000,
    now: () => fakeNow,
    sleep: async (ms) => {
      slept.push(ms);
      fakeNow += ms;
    },
    jitterFn: () => 0,
  });

  let externalNotified = 0;
  const fakeSock: any = {
    ws: { isOpen: true },
    __alixGetRateLimitUntil: () => 0,
    __alixNoteExternalRateLimit: () => {
      externalNotified++;
    },
  };

  let attempts = 0;
  const result = await gate.runWithRetry(
    async () => {
      attempts++;
      if (attempts <= 2) {
        const err: any = new Error('rate-overlimit');
        err.output = { statusCode: 429 };
        throw err;
      }
      return 'audio-delivered';
    },
    { maxRetries: 3, sock: fakeSock }
  );

  assert.equal(result, 'audio-delivered');
  assert.equal(attempts, 3);
  assert.equal(externalNotified, 2);
  assert.equal(gate.getStreak(), 0); // reset on success
  assert.equal(slept.length, 2);
  assert.ok(slept[1] > slept[0], 'backoff must escalate across consecutive 429s');

  // External Baileys rate-limit clock is respected by isSocketInRateLimitCooldown
  const sockWithExternalGate: any = {
    __alixIsRateLimited: () => true,
    __alixGetRateLimitUntil: () => Date.now() + 5000,
  };
  assert.equal(isSocketInRateLimitCooldown(sockWithExternalGate), true);

  const attachedGate = getOrCreateSocketRateLimitGate(sockWithExternalGate);
  assert.equal(attachedGate.isCoolingDown(sockWithExternalGate), true);
  assert.equal(getOrCreateSocketRateLimitGate(sockWithExternalGate), attachedGate);
});

test('BoundedTtlCache.trimToMax and trimGroupMetadataCache preserve hottest entries instead of wiping all warm state', async () => {
  const cache = new BoundedTtlCache<string>({ maxEntries: 50, ttlMs: 60_000 });
  cache.set('k1', 'v1');
  cache.set('k2', 'v2');
  cache.set('k3', 'v3');
  cache.set('k4', 'v4');
  cache.trimToMax(2);
  assert.equal(cache.get('k1'), undefined);
  assert.equal(cache.get('k2'), undefined);
  assert.equal(cache.get('k3'), 'v3');
  assert.equal(cache.get('k4'), 'v4');

  invalidateGroupMetadataCache();
  for (let i = 1; i <= 5; i++) {
    primeGroupMetadataCache({
      id: `12036300000000${i}@g.us`,
      subject: `Group ${i}`,
      participants: [{ id: `92300000000${i}@s.whatsapp.net`, admin: null }],
    });
  }
  trimGroupMetadataCache(2);
  let rawCalls = 0;
  const mockSock: any = {
    __rawGroupMetadata: async (gid: string) => {
      rawCalls++;
      return { id: gid, subject: 'Refetched', participants: [] };
    },
  };
  // Most recent 2 groups stay hot (0 IQs), oldest was evicted
  const hot = await getCachedGroupMetadata(mockSock, '120363000000005@g.us');
  assert.equal(hot?.subject, 'Group 5');
  assert.equal(rawCalls, 0);
  const cold = await getCachedGroupMetadata(mockSock, '120363000000001@g.us');
  assert.equal(cold?.subject, 'Refetched');
  assert.equal(rawCalls, 1);
  invalidateGroupMetadataCache();
});

test('Baileys anti-poison refreshMediaConn and per-socket IQ 429 gate patches are applied cleanly', () => {
  const msgSendPath = path.resolve(
    process.cwd(),
    'node_modules',
    '@whiskeysockets',
    'baileys',
    'lib',
    'Socket',
    'messages-send.js'
  );
  const socketPath = path.resolve(
    process.cwd(),
    'node_modules',
    '@whiskeysockets',
    'baileys',
    'lib',
    'Socket',
    'socket.js'
  );
  const msgSendSrc = fs.readFileSync(msgSendPath, 'utf-8');
  const socketSrc = fs.readFileSync(socketPath, 'utf-8');
  assert.ok(
    msgSendSrc.includes('__ALIX_SAFE_MEDIA_CONN__') || socketSrc.includes('safeAwaitMediaConn'),
    'Baileys must guard mediaConn against permanently rejected promises'
  );
  assert.ok(
    msgSendSrc.includes('mediaConn = undefined;') || socketSrc.includes('mediaConnMutex'),
    'Baileys must safely reset or serialize mediaConn refreshes'
  );
  assert.ok(socketSrc.includes('__ALIX_SAFE_QUERY_429__'), 'socket.js must include per-socket IQ 429 gate patch');
  assert.ok(socketSrc.includes('__alixIsRateLimited'), 'socket.js must expose rate-limit status helper');
});

test('extractCredsOwnerTokens and selectEssentialAuthFileNames always prioritize owner phone/LID & newest Signal ratchets', () => {
  const credsJson = JSON.stringify({
    registered: true,
    me: {
      id: '923136648529:14@s.whatsapp.net',
      lid: '218345678901234:14@lid',
    },
  });
  const tokens = extractCredsOwnerTokens(credsJson);
  assert.ok(tokens.includes('923136648529'));
  assert.ok(tokens.includes('218345678901234'));

  const names: string[] = ['creds.json'];
  const fileMtimes: Record<string, number> = {};
  for (let i = 0; i < 100; i++) {
    const num = String(100000000000 + i);
    const sName = `session-${num}.0.json`;
    const lName = `lid-mapping-${num}.json`;
    names.push(sName, lName);
    fileMtimes[sName] = 1000 + i;
    fileMtimes[lName] = 1000 + i;
  }
  const ownerSession = 'session-923136648529.0.json';
  const ownerLidSession = 'session-218345678901234_0.json';
  const ownerLidMap = 'lid-mapping-218345678901234_reverse.json';
  const freshestChat = 'session-999888777666.0.json';
  names.push(ownerSession, ownerLidSession, ownerLidMap, freshestChat);
  fileMtimes[ownerSession] = 500;
  fileMtimes[ownerLidSession] = 500;
  fileMtimes[ownerLidMap] = 500;
  fileMtimes[freshestChat] = 9_999_999;

  const selected = selectEssentialAuthFileNames(
    names,
    10,
    { maxSessions: 5, maxLidMappings: 3 },
    { priorityTokens: tokens, fileMtimes }
  );

  assert.ok(selected.includes(ownerSession), 'owner phone Signal session must never be evicted');
  assert.ok(selected.includes(ownerLidSession), 'owner LID Signal session must never be evicted');
  assert.ok(selected.includes(ownerLidMap), 'owner LID mapping must never be evicted');
  assert.ok(selected.includes(freshestChat), 'most recently modified chat session must be prioritized');
  assert.ok(!selected.includes('session-100000000000.0.json'), 'oldest alphabetical session should be trimmed first');
});

test('createMonitoredSignalKeyStore mirrors files and triggers persistence on Signal ratchet mutations', async () => {
  const backing = new Map<string, any>();
  const mirrorCalls: string[][] = [];
  const mutatedCalls: string[][] = [];

  const baseStore = {
    async get(type: string, ids: string[]) {
      const out: Record<string, any> = {};
      for (const id of ids) {
        if (backing.has(`${type}:${id}`)) out[id] = backing.get(`${type}:${id}`);
      }
      return out;
    },
    async set(data: Record<string, Record<string, any>>) {
      for (const [type, map] of Object.entries(data)) {
        for (const [id, val] of Object.entries(map)) {
          backing.set(`${type}:${id}`, val);
        }
      }
    },
    async clear() {
      backing.clear();
    },
  };

  const monitored = createMonitoredSignalKeyStore(baseStore, {
    mirrorFiles: (types) => mirrorCalls.push(types),
    onKeysMutated: (types) => mutatedCalls.push(types),
  });

  await monitored.set({ session: { '923136648529.0': { ratchet: 2 } } });
  assert.equal(mirrorCalls.length, 1);
  assert.equal(mutatedCalls.length, 1);
  assert.deepEqual(mutatedCalls[0], ['session']);

  await monitored.set({ session: {} });
  assert.equal(mirrorCalls.length, 1);
  assert.equal(mutatedCalls.length, 1);

  await monitored.set({ tctoken: { '923001': { tok: 'abc' } } });
  assert.equal(mirrorCalls.length, 2);
  assert.equal(mutatedCalls.length, 1);

  const fetched = await monitored.get('session', ['923136648529.0']);
  assert.deepEqual(fetched['923136648529.0'], { ratchet: 2 });
  await monitored.clear?.();
  assert.equal(backing.size, 0);
});

test('shouldAllowFreshAppendCommand allows fresh reconnect/retry commands and rejects old history messages', () => {
  const nowSec = 1_750_000_000;

  assert.equal(
    shouldAllowFreshAppendCommand({
      rawText: '.menu',
      messageTimestamp: nowSec - 15,
      nowSec,
    }),
    true
  );

  assert.equal(
    shouldAllowFreshAppendCommand({
      rawText: '!ping',
      messageTimestamp: { toNumber: () => nowSec - 45 },
      nowSec,
    }),
    true
  );

  assert.equal(
    shouldAllowFreshAppendCommand({
      rawText: '.menu',
      messageTimestamp: nowSec - 300,
      nowSec,
    }),
    false
  );

  assert.equal(
    shouldAllowFreshAppendCommand({
      rawText: 'hello salam',
      messageTimestamp: nowSec - 5,
      nowSec,
    }),
    false
  );

  assert.equal(
    shouldAllowFreshAppendCommand({
      rawText: '.menu',
      messageTimestamp: 0,
      nowSec,
    }),
    false
  );
});

test('shouldPullGitHubVaultOnBoot never skips GitHub vault when 0 sessions exist locally or in Supabase', () => {
  // Even if migrationDone & hasState are true, empty sessions for this node MUST still pull GitHub Vault
  const emptySessionsRes = shouldPullGitHubVaultOnBoot({
    githubConfigured: true,
    supabaseConfigured: true,
    supabaseIncrementalActive: true,
    supabaseMigrationDone: true,
    supabaseSessionPullOk: true,
    supabaseSessionCount: 0,
    supabaseHasState: true,
    hasLocalPrimary: false,
    hasLocalSecondary: false,
  });
  assert.equal(emptySessionsRes.pullMainVault, true);
  assert.equal(emptySessionsRes.pullSettingsVault, false);
  assert.equal(emptySessionsRes.reason, 'no_sessions_restored_yet');

  // Populated Supabase skips GitHub vault cleanly
  const populatedRes = shouldPullGitHubVaultOnBoot({
    githubConfigured: true,
    supabaseConfigured: true,
    supabaseIncrementalActive: true,
    supabaseMigrationDone: true,
    supabaseSessionPullOk: true,
    supabaseSessionCount: 2,
    supabaseHasState: true,
    hasLocalPrimary: false,
  });
  assert.equal(populatedRes.pullMainVault, false);
  assert.equal(populatedRes.pullSettingsVault, false);

  // Pull failure always triggers fallback
  const pullFailedRes = shouldPullGitHubVaultOnBoot({
    githubConfigured: true,
    supabaseConfigured: true,
    supabaseIncrementalActive: true,
    supabaseMigrationDone: true,
    supabaseSessionPullOk: false,
    supabaseSessionCount: 1,
    supabaseHasState: true,
    hasLocalPrimary: true,
  });
  assert.equal(pullFailedRes.pullMainVault, true);
  assert.equal(pullFailedRes.pullSettingsVault, true);
});

test('resolveNodeScopeAfterDiscovery detects split-brain worker boot and matches knownWorkerUrls by app name', () => {
  const buildWorkerScope = (raw: string) =>
    `worker-${raw.replace(/^https?:\/\//, '').replace(/[^a-z0-9]+/gi, '-').toLowerCase()}`;

  // Worker booted without env vars -> earlyNodeScope was 'primary' -> foreignVault discovers it's node8
  const plan = resolveNodeScopeAfterDiscovery({
    earlyNodeScope: 'primary',
    isWorkerNode: false,
    foreignVault: true,
    selfUrl: 'https://aligillani-mdbot-50e58574e195.herokuapp.com',
    selfAppName: 'aligillani-node8',
    sessionCloudNamespace: null,
    isSelfUrlPlaceholder: true,
    knownWorkerUrls: [
      'https://aligillani-node2-111111.herokuapp.com',
      'https://aligillani-node8-7a6e458be34c.herokuapp.com',
    ],
    earlyPulledSessionCount: 3,
    buildWorkerScope,
  });

  assert.equal(plan.isWorker, true);
  assert.equal(plan.discardEarlyPrimaryRows, true);
  assert.equal(plan.shouldPullResolvedScope, true);
  assert.equal(plan.matchedKnownWorkerUrl, 'https://aligillani-node8-7a6e458be34c.herokuapp.com');
  assert.ok(plan.candidateScopes[0].includes('aligillani-node8-7a6e458be34c-herokuapp-com'));

  // True primary node keeps primary scope without discarding rows
  const primaryPlan = resolveNodeScopeAfterDiscovery({
    earlyNodeScope: 'primary',
    isWorkerNode: false,
    foreignVault: false,
    selfUrl: 'https://aligillani-mdbot-50e58574e195.herokuapp.com',
    selfAppName: 'aligillani-mdbot',
    isSelfUrlPlaceholder: false,
    knownWorkerUrls: [],
    earlyPulledSessionCount: 1,
    buildWorkerScope,
  });
  assert.equal(primaryPlan.isWorker, false);
  assert.equal(primaryPlan.discardEarlyPrimaryRows, false);
  assert.equal(primaryPlan.primaryScope, 'primary');
});

test('selectPrimaryRestoreBackup never promotes secondary numbers into Primary session_dir', () => {
  const isCredsValid = (json: string) => json.includes('registered');
  const backups = [
    {
      session_id: '923136648529',
      phone_number: '923136648529',
      creds_json: '{"registered":true}',
      is_active: 1,
      updated_at: 2000,
    },
    {
      session_id: '923474354673',
      phone_number: '923474354673',
      creds_json: '{"registered":true}',
      is_active: 1,
      updated_at: 1000,
    },
  ];

  // If 923136648529 exists in data/sessions/ and no explicit primary was set, do NOT steal 923136648529
  const chosenWhenSecondaryPresent = selectPrimaryRestoreBackup(backups, {
    existingSecondaryPhones: ['923136648529', '923474354673'],
    explicitPrimaryPhone: null,
    isCredsValid,
  });
  assert.equal(chosenWhenSecondaryPresent, null);

  // If explicitPrimaryPhone matches 923474354673, allow restoring it cleanly
  const chosenExplicit = selectPrimaryRestoreBackup(backups, {
    existingSecondaryPhones: ['923136648529'],
    explicitPrimaryPhone: '923474354673',
    isCredsValid,
  });
  assert.equal(chosenExplicit?.phone_number, '923474354673');
});

test('evaluateRestartExecutionPlan, status reporting, and missing secondary recovery behave deterministically', () => {
  const plan = evaluateRestartExecutionPlan({
    hasRegisteredPrimary: false,
    secondaryPhonesOnDisk: ['923136648529', '923402748529', '923136648529'],
    openSecondaryPhones: ['923402748529'],
  });
  assert.equal(plan.shouldInitPrimary, false);
  assert.deepEqual(plan.secondaryPhonesToReconnect, ['923136648529']);

  assert.equal(
    evaluateLocalSessionConnectionStatus({ isOpenSocket: false, isConnectingOrReconnecting: false }).connectionStatus,
    'close'
  );
  assert.equal(
    evaluateLocalSessionConnectionStatus({ isOpenSocket: false, isConnectingOrReconnecting: true }).connectionStatus,
    'connecting'
  );
  assert.equal(
    evaluateLocalSessionConnectionStatus({ isOpenSocket: true, isConnectingOrReconnecting: false }).connectionStatus,
    'open'
  );

  const toRecover = evaluateMissingDiskSecondaryRecovery({
    diskSecondaryPhones: ['923001111111', '923136648529', '923402748529', '923333333333'],
    liveSecondaryPhones: ['923402748529'],
    connectingSecondaryPhones: [],
    reconnectTimerPhones: [],
    primaryPhone: '923001111111',
    maxToRecover: 2,
  });
  assert.deepEqual(toRecover, ['923136648529', '923333333333']);
});

test('shouldAcceptAutoDetectedUrl allows real worker Heroku/peer URLs to override unconfirmed fallback default', () => {
  const defaultPrimary = 'https://aligillani-mdbot-50e58574e195.herokuapp.com';
  const worker8 = 'https://aligillani-node8-7a6e458be34c.herokuapp.com';

  // Unconfirmed fallback default on a fresh worker dyno MUST be replaced by incoming *.herokuapp.com traffic
  assert.equal(
    shouldAcceptAutoDetectedUrl({
      currentUrl: defaultPrimary,
      incomingUrl: worker8,
      isFallbackDefaultUrl: true,
      isCurrentPlaceholder: false,
      isIncomingPlaceholder: false,
    }),
    true
  );

  // Also accepts known custom peer domain when current is unconfirmed fallback default
  assert.equal(
    shouldAcceptAutoDetectedUrl({
      currentUrl: defaultPrimary,
      incomingUrl: 'https://worker8.customdomain.example',
      isFallbackDefaultUrl: true,
      isCurrentPlaceholder: false,
      isIncomingPlaceholder: false,
      isIncomingKnownPeer: true,
    }),
    true
  );

  // Never replaces confirmed Primary URL with random non-peer domain or placeholder traffic
  assert.equal(
    shouldAcceptAutoDetectedUrl({
      currentUrl: defaultPrimary,
      incomingUrl: worker8,
      isFallbackDefaultUrl: false,
      isCurrentPlaceholder: false,
      isIncomingPlaceholder: false,
    }),
    false
  );
  assert.equal(
    shouldAcceptAutoDetectedUrl({
      currentUrl: defaultPrimary,
      incomingUrl: 'https://ais-dev-abc.run.app',
      isFallbackDefaultUrl: true,
      isCurrentPlaceholder: false,
      isIncomingPlaceholder: true,
    }),
    false
  );
  assert.equal(
    shouldAcceptAutoDetectedUrl({
      currentUrl: defaultPrimary,
      incomingUrl: 'https://alixbot.site',
      isFallbackDefaultUrl: true,
      isCurrentPlaceholder: false,
      isIncomingPlaceholder: false,
      isIncomingKnownPeer: false,
    }),
    false
  );
});

test('evaluateClusterRoleFromDiscovery detects worker dynos even when cluster_worker_urls was cloned', () => {
  const primary = 'https://aligillani-mdbot-50e58574e195.herokuapp.com';
  const worker8 = 'https://aligillani-node8-7a6e458be34c.herokuapp.com';
  const worker2 = 'https://aligillani-node2-111111111111.herokuapp.com';

  // Worker 8 with cloned knownWorkerUrls is still detected as a worker
  const workerDecision = evaluateClusterRoleFromDiscovery({
    selfUrl: worker8,
    primaryCandidateUrl: primary,
    knownWorkerUrls: [worker2, worker8],
    ownerUrl: primary,
    isSelfFallbackDefault: false,
  });
  assert.equal(workerDecision.isWorker, true);
  assert.equal(workerDecision.selfUrl, worker8);
  assert.equal(workerDecision.primaryUrl, primary);
  assert.equal(workerDecision.matchedWorkerUrl, worker8);

  // Distinct herokuapp worker host even before knownWorkerUrls finishes syncing
  const unmappedWorkerDecision = evaluateClusterRoleFromDiscovery({
    selfUrl: worker8,
    primaryCandidateUrl: primary,
    knownWorkerUrls: [],
    isSelfFallbackDefault: false,
  });
  assert.equal(unmappedWorkerDecision.isWorker, true);

  // True Primary node stays primary (isWorker = false)
  const primaryDecision = evaluateClusterRoleFromDiscovery({
    selfUrl: primary,
    primaryCandidateUrl: primary,
    knownWorkerUrls: [worker2, worker8],
    ownerUrl: primary,
    isSelfFallbackDefault: false,
  });
  assert.equal(primaryDecision.isWorker, false);

  // Unconfirmed fallback default on cold boot never falsely classifies itself as distinct host
  const fallbackDecision = evaluateClusterRoleFromDiscovery({
    selfUrl: primary,
    primaryCandidateUrl: primary,
    knownWorkerUrls: [worker2, worker8],
    isSelfFallbackDefault: true,
  });
  assert.equal(fallbackDecision.isWorker, false);
});

test('buildCachedImageProtoPayload attaches 32-byte messageSecret without mutating inputs', () => {
  const preparedImageMessage = { url: 'https://mmg.whatsapp.net/v/test.enc', mediaKey: 'abc' };
  const mentions = ['923001112233@s.whatsapp.net'];
  const payload = buildCachedImageProtoPayload({
    preparedImageMessage,
    caption: 'Test Caption',
    mentions,
  });
  assert.ok(payload);
  assert.ok(Buffer.isBuffer(payload?.messageContextInfo?.messageSecret));
  assert.equal(payload?.messageContextInfo?.messageSecret?.length, 32);
  assert.equal(payload?.imageMessage?.caption, 'Test Caption');
  assert.deepEqual(payload?.imageMessage?.contextInfo?.mentionedJid, mentions);
  assert.notEqual(payload?.imageMessage?.contextInfo?.mentionedJid, mentions);
});

test('collectGroupParticipantLidPnPairs extracts deduplicated LID<->PN pairs cleanly', () => {
  const pairs = collectGroupParticipantLidPnPairs([
    { id: '111222333444@lid', phoneNumber: '923001112233@s.whatsapp.net' },
    { id: '111222333444:2@lid', phoneNumber: '923001112233:1@s.whatsapp.net' },
    { id: '923402748529@s.whatsapp.net', lid: '555666777888@lid' },
    { id: '923451234567@s.whatsapp.net' },
    null,
  ]);
  assert.deepEqual(pairs, [
    { lid: '111222333444@lid', pn: '923001112233@s.whatsapp.net' },
    { lid: '555666777888@lid', pn: '923402748529@s.whatsapp.net' },
  ]);
});

test('primeGroupMetadataCache supports shortTtlMs to quickly refresh partial groups.upsert metadata', async () => {
  const gid = '120363999888777666@g.us';
  invalidateGroupMetadataCache(gid);
  try {
    primeGroupMetadataCache(
      { id: gid, subject: 'Partial Create', participants: [{ id: '923001112233@s.whatsapp.net' }] },
      { shortTtlMs: 25 }
    );
    let fetchCount = 0;
    const fakeSock = {
      groupMetadata: async () => {
        fetchCount++;
        return {
          id: gid,
          subject: 'Authoritative Group',
          participants: [
            { id: '111222333444@lid', phoneNumber: '923001112233@s.whatsapp.net' },
          ],
        };
      },
    };
    const initial = await getCachedGroupMetadata(fakeSock, gid);
    assert.equal(initial.subject, 'Partial Create');
    assert.equal(fetchCount, 0);

    await new Promise((r) => setTimeout(r, 40));
    const staleWhileRevalidating = await getCachedGroupMetadata(fakeSock, gid);
    assert.equal(staleWhileRevalidating.subject, 'Partial Create');
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(fetchCount, 1);
    const refreshed = await getCachedGroupMetadata(fakeSock, gid);
    assert.equal(refreshed.subject, 'Authoritative Group');
  } finally {
    invalidateGroupMetadataCache(gid);
  }
});

test('planVaultSessionFileWrites updates stale local creds/signal keys while blocking older snapshot downgrades', () => {
  const oldCreds = JSON.stringify({
    registered: true,
    accountSyncCounter: 4,
    nextPreKeyId: 35,
    me: { id: '923001112233@s.whatsapp.net' },
  });
  const freshCreds = JSON.stringify({
    registered: true,
    accountSyncCounter: 7,
    nextPreKeyId: 65,
    me: { id: '923001112233@s.whatsapp.net', lid: '9988776655@lid' },
  });
  const localSignalOld = JSON.stringify({ _old: true });
  const vaultSignalNew = JSON.stringify({ _new: true });

  // 1. Vault has newer accountSyncCounter + nextPreKeyId + signal session than disk image
  const upgradePlan = planVaultSessionFileWrites({
    isLocalCredsValid: true,
    localCredsMtimeMs: 1_000_000,
    localFiles: {
      'creds.json': oldCreds,
      'session-923001112233_0.json': localSignalOld,
    },
    vaultUpdatedAt: 2_000_000,
    vaultFiles: {
      'creds.json': freshCreds,
      'session-923001112233_0.json': vaultSignalNew,
      'lid-mapping-9988776655.json': '"923001112233"',
    },
  });
  assert.equal(upgradePlan.vaultIsFresher, true);
  assert.equal(upgradePlan.reason, 'vault_fresher_sync');
  assert.deepEqual(
    upgradePlan.filesToWrite.map((f) => f.fileName).sort(),
    ['creds.json', 'lid-mapping-9988776655.json', 'session-923001112233_0.json']
  );

  // 2. Local disk is already newer than vault: never overwrite creds.json, only fill missing files
  const antiDowngradePlan = planVaultSessionFileWrites({
    isLocalCredsValid: true,
    localCredsMtimeMs: 3_000_000,
    localFiles: {
      'creds.json': freshCreds,
      'session-923001112233_0.json': vaultSignalNew,
    },
    vaultUpdatedAt: 1_500_000,
    vaultFiles: {
      'creds.json': oldCreds,
      'session-923001112233_0.json': localSignalOld,
      'lid-mapping-9988776655.json': '"923001112233"',
    },
  });
  assert.equal(antiDowngradePlan.vaultIsFresher, false);
  assert.equal(antiDowngradePlan.reason, 'missing_files_only');
  assert.deepEqual(
    antiDowngradePlan.filesToWrite.map((f) => f.fileName),
    ['lid-mapping-9988776655.json']
  );
});

test('evaluateBootRestore401Recovery defers purge & pulls Cloud Vault on boot/deploy 401 while honoring real post-connect logouts', () => {
  // 1. Transient 401 before first open on boot-restored session -> defer purge, pull Cloud Vault, retry after 4.5s
  const firstBoot401 = evaluateBootRestore401Recovery({
    statusCode: 401,
    isRestoredSession: true,
    hasReachedOpenSinceBoot: false,
    msSinceBootOrRestore: 3_000,
    consecutiveBoot401Attempts: 0,
  });
  assert.equal(firstBoot401.shouldDeferPurge, true);
  assert.equal(firstBoot401.shouldPullVaultBeforeRetry, true);
  assert.equal(firstBoot401.retryDelayMs, 4500);
  assert.equal(firstBoot401.reason, 'boot_grace_retry');

  // 2. Brief deploy-overlap 401 right after socket flashed open (<25s since boot) -> still defer & retry once more
  const overlapBoot401 = evaluateBootRestore401Recovery({
    statusCode: 401,
    isRestoredSession: true,
    hasReachedOpenSinceBoot: true,
    msSinceBootOrRestore: 12_000,
    consecutiveBoot401Attempts: 1,
  });
  assert.equal(overlapBoot401.shouldDeferPurge, true);
  assert.equal(overlapBoot401.retryDelayMs, 7500);

  // 3. Exhausted retries -> confirmed persistent 401 so genuinely unlinked sessions clean up
  const confirmed401 = evaluateBootRestore401Recovery({
    statusCode: 401,
    isRestoredSession: true,
    hasReachedOpenSinceBoot: false,
    msSinceBootOrRestore: 18_000,
    consecutiveBoot401Attempts: 2,
  });
  assert.equal(confirmed401.shouldDeferPurge, false);
  assert.equal(confirmed401.reason, 'confirmed_persistent_401');

  // 4. Already-established live session (>25s after open) logged out from user's phone -> purge immediately
  const liveLogout = evaluateBootRestore401Recovery({
    statusCode: 401,
    isRestoredSession: true,
    hasReachedOpenSinceBoot: true,
    msSinceBootOrRestore: 120_000,
    consecutiveBoot401Attempts: 0,
  });
  assert.equal(liveLogout.shouldDeferPurge, false);
  assert.equal(liveLogout.reason, 'confirmed_persistent_401');

  const freshPairLogout = evaluateBootRestore401Recovery({
    statusCode: 401,
    isRestoredSession: false,
    hasReachedOpenSinceBoot: true,
    msSinceBootOrRestore: 45_000,
    consecutiveBoot401Attempts: 0,
  });
  assert.equal(freshPairLogout.shouldDeferPurge, false);
  assert.equal(freshPairLogout.reason, 'already_established_session');
});

test('evaluateClusterIdentityHintSafety blocks false worker flips and session wipes on Heroku traffic/domain changes', () => {
  const fallbackPrimary = 'https://aligillani-mdbot-50e58574e195.herokuapp.com';
  const customUserApp = 'https://my-deployed-bot-9911.herokuapp.com';

  // 1. User opens their own Heroku app URL while stored ownerUrl still held fallback default -> MUST NOT flip to worker!
  const fallbackOwnerRes = evaluateClusterIdentityHintSafety({
    envExplicitWorker: false,
    roleIsWorker: true,
    selfUrl: customUserApp,
    primaryUrl: fallbackPrimary,
    matchedWorkerUrl: null,
    defaultFallbackUrl: fallbackPrimary,
    hasLocalClusterWorkersConfigured: false,
    explicitIncomingPrimaryFromClusterPeer: false,
    ownerProbeReachable: null,
  });
  assert.equal(fallbackOwnerRes.allowWorkerTransition, false);
  assert.equal(fallbackOwnerRes.shouldProbeOwnerHealth, false);
  assert.equal(fallbackOwnerRes.shouldAdoptSelfAsPrimaryUrl, true);
  assert.equal(fallbackOwnerRes.reason, 'primary_was_fallback_default');

  // 2. Primary node with cluster_worker_urls configured receiving normal HTTP traffic -> MUST NOT flip to worker!
  const primaryWithWorkersRes = evaluateClusterIdentityHintSafety({
    envExplicitWorker: false,
    roleIsWorker: true,
    selfUrl: customUserApp,
    primaryUrl: 'https://old-primary-domain.herokuapp.com',
    matchedWorkerUrl: null,
    defaultFallbackUrl: fallbackPrimary,
    hasLocalClusterWorkersConfigured: true,
    explicitIncomingPrimaryFromClusterPeer: false,
    ownerProbeReachable: null,
  });
  assert.equal(primaryWithWorkersRes.allowWorkerTransition, false);
  assert.equal(primaryWithWorkersRes.shouldAdoptSelfAsPrimaryUrl, true);
  assert.equal(primaryWithWorkersRes.reason, 'local_cluster_workers_configured');

  // 3. Unlisted dyno with previous non-fallback primaryUrl -> must probe first, and adopt self if old primary is offline
  const mustProbeRes = evaluateClusterIdentityHintSafety({
    envExplicitWorker: false,
    roleIsWorker: true,
    selfUrl: customUserApp,
    primaryUrl: 'https://replaced-primary.herokuapp.com',
    matchedWorkerUrl: null,
    defaultFallbackUrl: fallbackPrimary,
    hasLocalClusterWorkersConfigured: false,
    explicitIncomingPrimaryFromClusterPeer: false,
    ownerProbeReachable: null,
  });
  assert.equal(mustProbeRes.allowWorkerTransition, false);
  assert.equal(mustProbeRes.shouldProbeOwnerHealth, true);

  const offlineOwnerRes = evaluateClusterIdentityHintSafety({
    envExplicitWorker: false,
    roleIsWorker: true,
    selfUrl: customUserApp,
    primaryUrl: 'https://replaced-primary.herokuapp.com',
    matchedWorkerUrl: null,
    defaultFallbackUrl: fallbackPrimary,
    hasLocalClusterWorkersConfigured: false,
    explicitIncomingPrimaryFromClusterPeer: false,
    ownerProbeReachable: false,
  });
  assert.equal(offlineOwnerRes.allowWorkerTransition, false);
  assert.equal(offlineOwnerRes.shouldAdoptSelfAsPrimaryUrl, true);

  // 4. Genuine worker listed in knownWorkerUrls or with live remote primary verified -> allowed
  const listedWorkerRes = evaluateClusterIdentityHintSafety({
    envExplicitWorker: false,
    roleIsWorker: true,
    selfUrl: 'https://aligillani-node8.herokuapp.com',
    primaryUrl: 'https://real-primary.herokuapp.com',
    matchedWorkerUrl: 'https://aligillani-node8.herokuapp.com',
    defaultFallbackUrl: fallbackPrimary,
    hasLocalClusterWorkersConfigured: false,
    explicitIncomingPrimaryFromClusterPeer: true,
    ownerProbeReachable: null,
  });
  assert.equal(listedWorkerRes.allowWorkerTransition, true);
  assert.equal(listedWorkerRes.reason, 'listed_in_known_workers');
});

test('evaluatePreOpenLoginRecovery preserves Android/SMB across 515/516 and first retry, aligns platform, and only falls back to Chrome after repeated failures', () => {
  // 1. Standard 515 restart immediately after pairing keeps current companion mode and retries quickly
  const on515 = evaluatePreOpenLoginRecovery({
    companionMode: 'android',
    statusCode: 515,
    preOpenAttempts: 0,
    hasEverOpened: false,
    accountSyncCounter: 0,
  });
  assert.equal(on515.action, 'retry');
  assert.equal(on515.nextCompanionMode, 'android');
  assert.equal(on515.switchedToChrome, false);
  assert.equal(on515.preserveFreshLoginSync, true);
  assert.equal(on515.reason, 'restart_required_515');

  // 2. Initial post-pair 516 handoff (especially WhatsApp Business smba/smbi) preserves Android/SMB companion
  const business516 = evaluatePreOpenLoginRecovery({
    companionMode: 'android',
    statusCode: 516,
    preOpenAttempts: 0,
    hasEverOpened: false,
    accountSyncCounter: 0,
    credsPlatform: 'smba',
  });
  assert.equal(business516.action, 'retry');
  assert.equal(business516.nextCompanionMode, 'smb_android');
  assert.equal(business516.switchedToChrome, false);
  assert.equal(business516.preserveFreshLoginSync, true);
  assert.equal(business516.reason, 'restart_required_516_handoff');

  // 3. Mismatched credsPlatform aligns Personal <-> Business cleanly without downgrading to Chrome
  const alignedPersonal = evaluatePreOpenLoginRecovery({
    companionMode: 'smb_android',
    statusCode: 401,
    preOpenAttempts: 0,
    hasEverOpened: false,
    accountSyncCounter: 0,
    credsPlatform: 'android',
  });
  assert.equal(alignedPersonal.action, 'retry');
  assert.equal(alignedPersonal.nextCompanionMode, 'android');
  assert.equal(alignedPersonal.switchedToChrome, false);
  assert.equal(alignedPersonal.reason, 'aligned_android_smb_retry');

  // 4. First stall or transient error (attempt 0) keeps Android/SMB Companion intact for one clean retry
  for (const params of [
    { companionMode: 'android' as const, stalledConnecting: true },
    { companionMode: 'android' as const, statusCode: 401 },
    { companionMode: 'smb_android' as const, statusCode: 408 },
    { companionMode: 'android' as const, statusCode: 428 },
    { companionMode: 'android' as const, statusCode: 500 },
  ]) {
    const firstRetry = evaluatePreOpenLoginRecovery({
      ...params,
      preOpenAttempts: 0,
      hasEverOpened: false,
      accountSyncCounter: 0,
    });
    assert.equal(firstRetry.action, 'retry');
    assert.equal(firstRetry.nextCompanionMode, params.companionMode);
    assert.equal(firstRetry.switchedToChrome, false);
    assert.equal(firstRetry.preserveFreshLoginSync, true);
    assert.equal(firstRetry.reason, 'preopen_retry_preserve_android');
  }

  // 5. Repeated stall / 516 / 401 (attempt >= 1) falls back cleanly to Chrome Web so linking never freezes
  for (const params of [
    { companionMode: 'android' as const, stalledConnecting: true },
    { companionMode: 'smb_android' as const, statusCode: 516 },
    { companionMode: 'android' as const, statusCode: 401 },
  ]) {
    const fallback = evaluatePreOpenLoginRecovery({
      ...params,
      preOpenAttempts: 1,
      hasEverOpened: false,
      accountSyncCounter: 0,
    });
    assert.equal(fallback.action, 'retry');
    assert.equal(fallback.nextCompanionMode, 'chrome');
    assert.equal(fallback.switchedToChrome, true);
    assert.equal(fallback.preserveFreshLoginSync, true);
    assert.equal(fallback.reason, 'fallback_chrome_on_stall_or_error');
  }

  // 6. Confirmed pre-open 401 after already switching to Chrome purges cleanly
  const chrome401 = evaluatePreOpenLoginRecovery({
    companionMode: 'chrome',
    statusCode: 401,
    preOpenAttempts: 1,
    hasEverOpened: false,
    accountSyncCounter: 0,
  });
  assert.equal(chrome401.action, 'purge');
  assert.equal(chrome401.reason, 'confirmed_preopen_401_purge');

  // 7. Chrome transient pre-open errors retry within budget, then delegate once exhausted
  const chromeRetry = evaluatePreOpenLoginRecovery({
    companionMode: 'chrome',
    statusCode: 428,
    preOpenAttempts: 1,
    hasEverOpened: false,
    accountSyncCounter: 0,
  });
  assert.equal(chromeRetry.action, 'retry');
  assert.equal(chromeRetry.nextCompanionMode, 'chrome');
  assert.equal(chromeRetry.preserveFreshLoginSync, true);

  const budgetExhausted = evaluatePreOpenLoginRecovery({
    companionMode: 'chrome',
    statusCode: 428,
    preOpenAttempts: 4,
    hasEverOpened: false,
    accountSyncCounter: 0,
  });
  assert.equal(budgetExhausted.action, 'delegate_normal');
  assert.equal(budgetExhausted.reason, 'preopen_budget_exhausted_delegate');

  // 8. Already opened sessions delegate immediately to normal disconnect logic
  const postOpen = evaluatePreOpenLoginRecovery({
    companionMode: 'android',
    statusCode: 401,
    preOpenAttempts: 0,
    hasEverOpened: true,
    accountSyncCounter: 1,
  });
  assert.equal(postOpen.action, 'delegate_normal');
  assert.equal(postOpen.preserveFreshLoginSync, false);
});

test('shouldRetryPairingAsFreshLogin & evaluateInitialAppStateSyncAction keep init queries & app-state retries active until open + synced', () => {
  assert.equal(
    shouldRetryPairingAsFreshLogin({ hasReachedOpenSinceBoot: false, postConnectDone: false, creds: { accountSyncCounter: 0 } }),
    true
  );
  assert.equal(
    shouldRetryPairingAsFreshLogin({ hasReachedOpenSinceBoot: true, postConnectDone: false, creds: { accountSyncCounter: 0 } }),
    false
  );
  assert.equal(
    shouldRetryPairingAsFreshLogin({ hasReachedOpenSinceBoot: false, postConnectDone: true, creds: { accountSyncCounter: 0 } }),
    false
  );
  assert.equal(
    shouldRetryPairingAsFreshLogin({ hasReachedOpenSinceBoot: false, postConnectDone: false, creds: { accountSyncCounter: 2 } }),
    false
  );

  assert.equal(
    evaluateInitialAppStateSyncAction({ isOpen: false, hasMyAppStateKeyId: true, alreadySucceeded: false, attemptsUsed: 0 }),
    'wait'
  );
  assert.equal(
    evaluateInitialAppStateSyncAction({ isOpen: true, hasMyAppStateKeyId: false, alreadySucceeded: false, attemptsUsed: 0 }),
    'wait'
  );
  assert.equal(
    evaluateInitialAppStateSyncAction({ isOpen: true, hasMyAppStateKeyId: true, alreadySucceeded: false, attemptsUsed: 0 }),
    'run_sync'
  );
  assert.equal(
    evaluateInitialAppStateSyncAction({ isOpen: true, hasMyAppStateKeyId: true, alreadySucceeded: false, attemptsUsed: 1 }),
    'retry_sync'
  );
  assert.equal(
    evaluateInitialAppStateSyncAction({ isOpen: true, hasMyAppStateKeyId: true, alreadySucceeded: false, attemptsUsed: 2 }),
    'done'
  );
  assert.equal(
    evaluateInitialAppStateSyncAction({ isOpen: true, hasMyAppStateKeyId: true, alreadySucceeded: true, attemptsUsed: 0 }),
    'done'
  );
});

test('resolveInitialAppStateSyncCollections orders critical collections first and provides secondaryRegular for fast login dismissal', () => {
  const { primary, fallback, criticalFirst, secondaryRegular } = resolveInitialAppStateSyncCollections();
  assert.deepEqual(primary, [
    'critical_block',
    'critical_unblock_low',
    'regular_high',
    'regular_low',
    'regular',
  ]);
  assert.deepEqual(fallback, ['critical_block', 'critical_unblock_low']);
  assert.deepEqual(criticalFirst, ['critical_block', 'critical_unblock_low']);
  assert.deepEqual(secondaryRegular, ['regular_high', 'regular_low', 'regular']);
});

test('shouldReuseActivePairingSession prevents reuse after primary_hello, failure/acceptance, or 2.5s debounce', () => {
  const baseNow = 1_750_000_000_000;
  // Fresh double-click within 2.5s before phone touched handshake -> coalesce cleanly
  assert.equal(
    shouldReuseActivePairingSession({
      createdAt: baseNow - 800,
      now: baseNow,
      wsOpen: true,
      existingCustomCode: 'AL1XMD24',
      requestedCustomCode: 'AL1XMD24',
      existingHandshakeMode: 'chrome',
      requestedHandshakeMode: 'chrome',
      primaryHelloSeen: false,
      pairAccepted: false,
    }),
    true
  );

  // Once phone sent primary_hello (even 500ms after code generated!) -> NEVER reuse old keypair
  assert.equal(
    shouldReuseActivePairingSession({
      createdAt: baseNow - 500,
      now: baseNow,
      wsOpen: true,
      existingCustomCode: 'AL1XMD24',
      requestedCustomCode: 'AL1XMD24',
      existingHandshakeMode: 'chrome',
      requestedHandshakeMode: 'chrome',
      primaryHelloSeen: true,
      pairAccepted: false,
    }),
    false
  );

  // Once >2.5s elapsed (e.g. user retrying after "Couldn't link device") -> allocate fresh socket/keypair
  assert.equal(
    shouldReuseActivePairingSession({
      createdAt: baseNow - 3000,
      now: baseNow,
      wsOpen: true,
      existingCustomCode: 'AL1XMD24',
      requestedCustomCode: 'AL1XMD24',
      existingHandshakeMode: 'chrome',
      requestedHandshakeMode: 'chrome',
      primaryHelloSeen: false,
      pairAccepted: false,
    }),
    false
  );

  // Closed websocket / changed custom code / changed handshake mode -> allocate fresh
  assert.equal(
    shouldReuseActivePairingSession({
      createdAt: baseNow - 500,
      now: baseNow,
      wsOpen: false,
      existingCustomCode: 'AL1XMD24',
      requestedCustomCode: 'AL1XMD24',
      existingHandshakeMode: 'chrome',
      requestedHandshakeMode: 'chrome',
    }),
    false
  );
  assert.equal(
    shouldReuseActivePairingSession({
      createdAt: baseNow - 500,
      now: baseNow,
      wsOpen: true,
      existingCustomCode: 'AL1XMD24',
      requestedCustomCode: 'MRALIVIP',
      existingHandshakeMode: 'chrome',
      requestedHandshakeMode: 'chrome',
    }),
    false
  );
});

test('classifySignalDecryptionError distinguishes Bad MAC/session failures from duplicate key deliveries', () => {
  assert.equal(classifySignalDecryptionError(['No matching sessions found for message']), 'no_session');
  assert.equal(classifySignalDecryptionError('Session error:Error: Bad MAC'), 'bad_mac');
  assert.equal(classifySignalDecryptionError(new Error('Bad MAC length')), 'bad_mac');
  assert.equal(classifySignalDecryptionError('InvalidMessageException'), 'bad_mac');
  assert.equal(classifySignalDecryptionError(['No session record']), 'no_session');
  assert.equal(classifySignalDecryptionError('Invalid PreKey ID'), 'invalid_prekey');
  assert.equal(classifySignalDecryptionError('Over 2000 messages into the future!'), 'future_counter');
  assert.equal(classifySignalDecryptionError(['Key used already or never filled']), 'missing_key');
  assert.equal(classifySignalDecryptionError(['Message absent from node']), null);
});

test('jidToCandidateSignalAddressKeys and extractDecryptionFailurePeerJids target sender PN/LID ratchets, never groups', () => {
  assert.deepEqual(jidToCandidateSignalAddressKeys('923001234567@s.whatsapp.net'), ['923001234567.0']);
  assert.deepEqual(jidToCandidateSignalAddressKeys('923001234567:14@s.whatsapp.net'), ['923001234567.14']);
  assert.deepEqual(jidToCandidateSignalAddressKeys('218345678901234:2@lid'), ['218345678901234_1.2']);
  assert.deepEqual(jidToCandidateSignalAddressKeys('998877:99@hosted.lid'), ['998877_129.99']);
  assert.deepEqual(jidToCandidateSignalAddressKeys('120363000000001@g.us'), []);

  const groupFailure = extractDecryptionFailurePeerJids({
    key: {
      remoteJid: '120363000000001@g.us',
      participant: '218345678901234@lid',
      participantAlt: '923001234567@s.whatsapp.net',
    },
  });
  assert.equal(groupFailure.groupJid, '120363000000001@g.us');
  assert.deepEqual(groupFailure.peerJids, ['218345678901234@lid', '923001234567@s.whatsapp.net']);

  const dmFailure = extractDecryptionFailurePeerJids({
    key: {
      remoteJid: '923001234567@s.whatsapp.net',
      remoteJidAlt: '218345678901234@lid',
    },
  });
  assert.equal(dmFailure.groupJid, null);
  assert.deepEqual(dmFailure.peerJids, ['923001234567@s.whatsapp.net', '218345678901234@lid']);
});

test('SignalDecryptionRecovery enforces per-peer cooldowns, prekey replenishment throttling, and session isolation', () => {
  const recovery = new SignalDecryptionRecovery({ peerCooldownMs: 45_000, preKeyCooldownMs: 60_000 });
  const t0 = 1_750_000_000_000;

  // Duplicate delivery stub must be ignored
  const dup = recovery.evaluateFailure({
    sessionKey: '923001112222',
    peerKey: '923009998888@s.whatsapp.net',
    errorKind: 'missing_key',
    now: t0,
  });
  assert.equal(dup.shouldPurgePeerSession, false);
  assert.equal(dup.shouldReplenishPreKeys, false);

  // First Bad MAC in a group triggers purge + sender-key reset, then cools down
  const first = recovery.evaluateFailure({
    sessionKey: '923001112222',
    peerKey: '923009998888@s.whatsapp.net',
    errorKind: 'bad_mac',
    isGroup: true,
    now: t0,
  });
  assert.equal(first.shouldPurgePeerSession, true);
  assert.equal(first.shouldResetSenderKey, true);
  assert.equal(first.shouldReplenishPreKeys, false);

  const burst = recovery.evaluateFailure({
    sessionKey: '923001112222',
    peerKey: '923009998888@s.whatsapp.net',
    errorKind: 'bad_mac',
    isGroup: true,
    now: t0 + 10_000,
  });
  assert.equal(burst.shouldPurgePeerSession, false);

  // Different peer on same session is independent
  const otherPeer = recovery.evaluateFailure({
    sessionKey: '923001112222',
    peerKey: '923112223333@s.whatsapp.net',
    errorKind: 'invalid_prekey',
    isGroup: false,
    now: t0 + 10_000,
  });
  assert.equal(otherPeer.shouldPurgePeerSession, true);
  assert.equal(otherPeer.shouldReplenishPreKeys, true);
  assert.equal(otherPeer.shouldResetSenderKey, false);

  // After cooldown expires, peer can heal again
  const afterCooldown = recovery.evaluateFailure({
    sessionKey: '923001112222',
    peerKey: '923009998888@s.whatsapp.net',
    errorKind: 'no_session',
    now: t0 + 50_000,
  });
  assert.equal(afterCooldown.shouldPurgePeerSession, true);
});

test('Baileys Bad MAC session recreation, live notify unbuffer & libsignal throttled warning patches are applied', () => {
  const decodePath = path.resolve(process.cwd(), 'node_modules', '@whiskeysockets', 'baileys', 'lib', 'Utils', 'decode-wa-message.js');
  const recvPath = path.resolve(process.cwd(), 'node_modules', '@whiskeysockets', 'baileys', 'lib', 'Socket', 'messages-recv.js');
  const eventBufPath = path.resolve(process.cwd(), 'node_modules', '@whiskeysockets', 'baileys', 'lib', 'Utils', 'event-buffer.js');
  const cipherPath = path.resolve(process.cwd(), 'node_modules', 'libsignal', 'src', 'session_cipher.js');

  const recvSrc = fs.readFileSync(recvPath, 'utf-8');
  const cipherExists = fs.existsSync(cipherPath);
  assert.ok(fs.readFileSync(decodePath, 'utf-8').includes('__ALIX_SESSION_RETRY_ERRORS__'));
  assert.ok(
    recvSrc.includes('__ALIX_BAD_MAC_SESSION_RECREATION__') ||
      (recvSrc.includes('const sendRetryReceipt = async') && recvSrc.includes('retryLocks.withLock'))
  );
  assert.ok(fs.readFileSync(eventBufPath, 'utf-8').includes('__ALIX_LIVE_NOTIFY_UNBUFFER__'));
  assert.ok(!cipherExists || fs.readFileSync(cipherPath, 'utf-8').includes('__ALIX_SAFE_LIBSIGNAL_LOG__'));
});

test('shouldRecoverPostPair401OnTempSocket aligns platform or falls back to chrome without purging freshly paired sockets', () => {
  // Mismatched Personal -> Business platform aligns first
  assert.deepEqual(
    shouldRecoverPostPair401OnTempSocket({
      statusCode: 401,
      companionMode: 'android',
      isNewLoginReceived: true,
      creds: { platform: 'smba', account: { details: 'ok' }, me: { id: '923001234567:1@s.whatsapp.net' } },
    }),
    {
      shouldRecover: true,
      nextCompanionMode: 'smb_android',
      reason: 'aligned_platform_retry',
    }
  );

  // Mismatched Business -> Personal platform aligns first
  assert.deepEqual(
    shouldRecoverPostPair401OnTempSocket({
      statusCode: 401,
      companionMode: 'smb_android',
      pairAccepted: true,
      creds: { platform: 'android' },
    }),
    {
      shouldRecover: true,
      nextCompanionMode: 'android',
      reason: 'aligned_platform_retry',
    }
  );

  // Already-aligned Android mode falls back cleanly to Chrome Web once on post-pair 401
  assert.deepEqual(
    shouldRecoverPostPair401OnTempSocket({
      statusCode: 401,
      companionMode: 'android',
      isNewLoginReceived: true,
      creds: { platform: 'android' },
    }),
    {
      shouldRecover: true,
      nextCompanionMode: 'chrome',
      reason: 'fallback_chrome_401',
    }
  );

  // Chrome mode already failed with 401 -> do not loop
  assert.deepEqual(
    shouldRecoverPostPair401OnTempSocket({
      statusCode: 401,
      companionMode: 'chrome',
      isNewLoginReceived: true,
    }),
    {
      shouldRecover: false,
      nextCompanionMode: 'chrome',
      reason: 'already_chrome_401',
    }
  );

  // Non-401 or unpaired 401 -> do not recover
  assert.equal(
    shouldRecoverPostPair401OnTempSocket({
      statusCode: 515,
      companionMode: 'android',
      isNewLoginReceived: true,
    }).shouldRecover,
    false
  );
  assert.equal(
    shouldRecoverPostPair401OnTempSocket({
      statusCode: 401,
      companionMode: 'android',
      isNewLoginReceived: false,
      pairAccepted: false,
      creds: null,
    }).shouldRecover,
    false
  );
});

test('Baileys fast initial pre-key upload, non-blocking CB:success, bounded resyncAppState, safe history sync, and companion_finish telemetry patches are applied', () => {
  const socketPath = path.resolve(process.cwd(), 'node_modules', '@whiskeysockets', 'baileys', 'lib', 'Socket', 'socket.js');
  const recvPath = path.resolve(process.cwd(), 'node_modules', '@whiskeysockets', 'baileys', 'lib', 'Socket', 'messages-recv.js');
  const chatsPath = path.resolve(process.cwd(), 'node_modules', '@whiskeysockets', 'baileys', 'lib', 'Socket', 'chats.js');
  const historyPath = path.resolve(process.cwd(), 'node_modules', '@whiskeysockets', 'baileys', 'lib', 'Utils', 'history.js');

  const socketSrc = fs.readFileSync(socketPath, 'utf-8');
  const chatsSrc = fs.readFileSync(chatsPath, 'utf-8');
  assert.ok(socketSrc.includes('__ALIX_FAST_INITIAL_PREKEYS__'));
  assert.ok(socketSrc.includes('__ALIX_NONBLOCKING_CB_SUCCESS__'));
  assert.ok(socketSrc.includes('CB:notification,type:companion_reg_refresh'));
  assert.ok(fs.readFileSync(recvPath, 'utf-8').includes('__ALIX_LOG_LINK_CODE_ERROR__'));
  assert.ok(chatsSrc.includes('__ALIX_BOUNDED_RESYNC_APP_STATE__'));
  assert.ok(
    chatsSrc.includes("}, 'resync-app-state');") || chatsSrc.includes('appStatePatchMutex.mutex(name,')
  );
  assert.ok(fs.readFileSync(historyPath, 'utf-8').includes('__ALIX_SAFE_HISTORY_SYNC__'));
  assert.ok(fs.readFileSync(recvPath, 'utf-8').includes('authState.creds.me?.id'));
});

test('shouldBypassAndroidOnPairingRetry switches retrying Simple WhatsApp phones to Chrome Web while leaving Business and fresh attempts untouched', () => {
  const now = 1_700_000_000_000;
  // Fresh failure within 5 minutes -> switch Simple WhatsApp retry to Chrome Web
  assert.equal(
    shouldBypassAndroidOnPairingRetry({
      requestedMode: 'android',
      lastAndroidPairFailureAt: now - 30_000,
      now,
    }),
    'chrome'
  );
  // Expired failure (> 5 minutes) -> try native Android again for .vv
  assert.equal(
    shouldBypassAndroidOnPairingRetry({
      requestedMode: 'android',
      lastAndroidPairFailureAt: now - 6 * 60 * 1000,
      now,
    }),
    'android'
  );
  // No prior failure -> keep Android
  assert.equal(
    shouldBypassAndroidOnPairingRetry({
      requestedMode: 'android',
      lastAndroidPairFailureAt: null,
      now,
    }),
    'android'
  );
  // WhatsApp Business (smb_android) is NEVER downgraded by Simple WhatsApp failure cache
  assert.equal(
    shouldBypassAndroidOnPairingRetry({
      requestedMode: 'smb_android',
      lastAndroidPairFailureAt: now - 5_000,
      now,
    }),
    'smb_android'
  );
  // WhatsApp Business (smb_android) DOES switch to Chrome Web after its own recent failure
  assert.equal(
    shouldBypassAndroidOnPairingRetry({
      requestedMode: 'smb_android',
      lastSmbPairFailureAt: now - 20_000,
      now,
    }),
    'chrome'
  );
  // Expired Business failure restores SMB_ANDROID on a fresh attempt
  assert.equal(
    shouldBypassAndroidOnPairingRetry({
      requestedMode: 'smb_android',
      lastSmbPairFailureAt: now - 6 * 60 * 1000,
      now,
    }),
    'smb_android'
  );
  // Chrome stays Chrome
  assert.equal(
    shouldBypassAndroidOnPairingRetry({
      requestedMode: 'chrome',
      lastAndroidPairFailureAt: now - 5_000,
      lastSmbPairFailureAt: now - 5_000,
      now,
    }),
    'chrome'
  );
});

test('shouldFallbackToChromeOnPairingIqError, shouldRecordPairingFailureOnClose, and Baileys primary_hello crypto telemetry patch prevent stuck linking loops', () => {
  assert.equal(PAIR_RETRY_FALLBACK_TTL_MS, 30 * 60 * 1000);

  // 406 on android / smb_android retries once with chrome
  assert.equal(
    shouldFallbackToChromeOnPairingIqError({ iqCode: 406, companionMode: 'android', allowChromeFallback: true }),
    true
  );
  assert.equal(
    shouldFallbackToChromeOnPairingIqError({ iqCode: 406, companionMode: 'smb_android', allowChromeFallback: true }),
    true
  );
  assert.equal(
    shouldFallbackToChromeOnPairingIqError({ iqCode: 406, companionMode: 'chrome', allowChromeFallback: true }),
    false
  );
  assert.equal(
    shouldFallbackToChromeOnPairingIqError({ iqCode: 406, companionMode: 'android', allowChromeFallback: false }),
    false
  );
  assert.equal(
    shouldFallbackToChromeOnPairingIqError({ iqCode: 429, companionMode: 'android', allowChromeFallback: true }),
    false
  );

  // Post-hello silent socket close records failure + diagnostic so next retry switches to chrome
  assert.deepEqual(
    shouldRecordPairingFailureOnClose({
      statusCode: 428,
      primaryHelloSeen: true,
      pairAccepted: false,
      hasEarlyError: false,
    }),
    { recordFailure: true, recordDiagnostic: true, reason: 'post_hello_close' }
  );
  // Early rejection close (401/403/406/516) records failure + diagnostic
  assert.deepEqual(
    shouldRecordPairingFailureOnClose({
      statusCode: 406,
      primaryHelloSeen: false,
      pairAccepted: false,
      hasEarlyError: false,
    }),
    { recordFailure: true, recordDiagnostic: true, reason: 'early_rejection_close' }
  );
  // If early error was already emitted, still records failure without clobbering diagnostic
  assert.deepEqual(
    shouldRecordPairingFailureOnClose({
      statusCode: 401,
      primaryHelloSeen: true,
      pairAccepted: false,
      hasEarlyError: true,
    }),
    { recordFailure: true, recordDiagnostic: false, reason: 'post_hello_close' }
  );
  // 515 restartRequired or accepted pairing is never treated as failure
  assert.deepEqual(
    shouldRecordPairingFailureOnClose({
      statusCode: 515,
      primaryHelloSeen: true,
      pairAccepted: false,
      hasEarlyError: false,
    }),
    { recordFailure: false, recordDiagnostic: false, reason: 'ignore' }
  );
  assert.deepEqual(
    shouldRecordPairingFailureOnClose({
      statusCode: 428,
      primaryHelloSeen: true,
      pairAccepted: true,
      hasEarlyError: false,
    }),
    { recordFailure: false, recordDiagnostic: false, reason: 'ignore' }
  );
  // Routine pre-hello close (e.g. idle timeout 408) is ignored
  assert.deepEqual(
    shouldRecordPairingFailureOnClose({
      statusCode: 408,
      primaryHelloSeen: false,
      pairAccepted: false,
      hasEarlyError: false,
    }),
    { recordFailure: false, recordDiagnostic: false, reason: 'ignore' }
  );

  // Patch 18 guard present in Baileys messages-recv.js
  const recvPath = path.resolve(process.cwd(), 'node_modules', '@whiskeysockets', 'baileys', 'lib', 'Socket', 'messages-recv.js');
  const recvSrc = fs.readFileSync(recvPath, 'utf-8');
  assert.ok(recvSrc.includes('__ALIX_PRIMARY_HELLO_TRY__'));
  assert.ok(recvSrc.includes('!authState?.creds?.me?.id'));
});
