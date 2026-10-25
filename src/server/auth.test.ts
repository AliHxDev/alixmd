import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isPasswordConfigured,
  verifyPassword,
  checkRateLimit,
  recordFailedAttempt,
  clearRateLimit,
  createAdminSession,
} from './auth.ts';
import { botDb } from './db.ts';

test('Auth functions: password configuration & timing-safe verification', () => {
  const original = process.env.ADMIN_PASSWORD;

  delete process.env.ADMIN_PASSWORD;
  assert.equal(isPasswordConfigured(), false);
  assert.equal(verifyPassword('anyPassword'), false);

  process.env.ADMIN_PASSWORD = 'superSecretAdminKey123';
  assert.equal(isPasswordConfigured(), true);
  assert.equal(verifyPassword('wrongPassword'), false);
  assert.equal(verifyPassword('superSecretAdminKey123'), true);

  // Restore
  if (original) {
    process.env.ADMIN_PASSWORD = original;
  } else {
    delete process.env.ADMIN_PASSWORD;
  }
});

test('Auth rate limiter tracks failed attempts and enforces block', () => {
  const ip = '192.168.1.100';
  clearRateLimit(ip);

  assert.equal(checkRateLimit(ip).allowed, true);

  for (let i = 1; i <= 4; i++) {
    const res = recordFailedAttempt(ip);
    assert.equal(res.remainingAttempts, 5 - i);
    assert.equal(checkRateLimit(ip).allowed, true);
  }

  // 5th attempt blocks
  const blockedRes = recordFailedAttempt(ip);
  assert.equal(blockedRes.remainingAttempts, 0);
  assert.ok((blockedRes.retryAfterSeconds ?? 0) > 0);

  const limitCheck = checkRateLimit(ip);
  assert.equal(limitCheck.allowed, false);

  clearRateLimit(ip);
  assert.equal(checkRateLimit(ip).allowed, true);
});

test('createAdminSession creates a valid verifiable session in database', () => {
  const token = createAdminSession('127.0.0.1');
  assert.ok(token.startsWith('adm_'));

  const session = botDb.getSession(token);
  assert.ok(session);
  assert.equal(session?.token, token);

  botDb.deleteSession(token);
  assert.equal(botDb.getSession(token), null);
});
