import test from 'node:test';
import assert from 'node:assert/strict';
import { KeepAliveService, isPlaceholderUrl } from './keepAlive.ts';
import { botDb } from './db.ts';

test('KeepAliveService.cleanUrl validates and formats URLs correctly', () => {
  // Empty or invalid types
  assert.equal(KeepAliveService.cleanUrl('').valid, false);
  assert.equal(KeepAliveService.cleanUrl('   ').valid, false);

  // Auto prepends https:// if missing
  const res1 = KeepAliveService.cleanUrl('alixmd-mo4x.onrender.com');
  assert.equal(res1.valid, true);
  assert.equal(res1.url, 'https://alixmd-mo4x.onrender.com');

  // Trims trailing slashes
  const res2 = KeepAliveService.cleanUrl('https://my-bot.onrender.com///');
  assert.equal(res2.valid, true);
  assert.equal(res2.url, 'https://my-bot.onrender.com');

  // Validates hostname
  const res3 = KeepAliveService.cleanUrl('not-a-domain');
  assert.equal(res3.valid, false);
  assert.ok(res3.error);
});

test('isPlaceholderUrl identifies placeholder, mock and dummy domains', () => {
  assert.equal(isPlaceholderUrl('https://my-live-instance.onrender.com'), true);
  assert.equal(isPlaceholderUrl('https://ali-md-bot.onrender.com'), true);
  assert.equal(isPlaceholderUrl('https://alixmd-mo4x.onrender.com'), true);
  assert.equal(isPlaceholderUrl('https://example.com'), true);
  assert.equal(isPlaceholderUrl(''), true);
  assert.equal(isPlaceholderUrl(null), true);
  assert.equal(isPlaceholderUrl('https://real-production-instance.onrender.com'), false);
});

test('KeepAliveService initializes with valid defaults and manages status', () => {
  const service = new KeepAliveService();
  const status = service.getStatus();

  assert.equal(typeof status.renderUrl, 'string');
  assert.equal(typeof status.enabled, 'boolean');
  assert.ok(status.intervalMinutes >= 2 && status.intervalMinutes <= 14);
  assert.equal(typeof status.isRenderEnvironment, 'boolean');
  assert.ok(Array.isArray(status.recentPings));
});

test('KeepAliveService handles config update with validation', () => {
  const service = new KeepAliveService();

  // Throws on completely invalid url
  assert.throws(() => {
    service.updateConfig({ renderUrl: 'invalid_url_without_dot' });
  });

  // Accepts valid url
  const res = service.updateConfig({
    renderUrl: 'https://test-bot-deploy.onrender.com',
    enabled: true,
    intervalMinutes: 10,
  });

  assert.equal(res.success, true);
  assert.equal(service.getStatus().renderUrl, 'https://test-bot-deploy.onrender.com');
  assert.equal(service.getStatus().enabled, true);
  assert.equal(service.getStatus().intervalMinutes, 10);

  service.stop();
  botDb.updateSetting('render_url', '');
});

test('KeepAliveService updates auto-detected Render URL correctly', () => {
  const service = new KeepAliveService();
  service.updateAutoDetectedUrl('https://my-live-instance.onrender.com', true);
  const status = service.getStatus();
  assert.equal(status.renderUrl, 'https://my-live-instance.onrender.com');
  service.stop();
  botDb.updateSetting('render_url', '');
});

test('KeepAliveService pingNow falls back gracefully to local heartbeat for placeholder URLs', async () => {
  const service = new KeepAliveService();
  const result = await service.pingNow();
  assert.equal(result.success, true);
  assert.equal(result.statusCode, 200);
  assert.ok(result.message.length > 0);
  service.stop();
});
