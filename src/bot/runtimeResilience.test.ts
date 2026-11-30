import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AbsentRecoveryLimiter,
  withTimeout,
  buildCachedImageProtoPayload,
} from './runtimeResilience.ts';

test('withTimeout resolves fast promises and rejects stalled promises cleanly', async () => {
  const fastResult = await withTimeout(Promise.resolve('ok'), 250, 'should not timeout');
  assert.equal(fastResult, 'ok');

  await assert.rejects(
    () => withTimeout(new Promise(() => {}), 40, 'Command timed out'),
    /Command timed out/
  );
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
