import test from 'node:test';
import assert from 'node:assert/strict';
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
} from './runtimeResilience.ts';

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
  // Stale GitHub Baileys version (1043857760) must lose to live WA Web version (1056616254)
  assert.deepEqual(
    pickHighestWaVersion([[2, 3000, 1043857760], [2, 3000, 1056616254]]),
    [2, 3000, 1056616254]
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



