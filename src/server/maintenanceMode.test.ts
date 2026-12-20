import test from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluateMaintenanceBlock,
  isMaintenanceSettingKey,
  MAX_MAINTENANCE_ETA_LENGTH,
  MAX_MAINTENANCE_MESSAGE_LENGTH,
  mergeMaintenanceUpdate,
  parseMaintenanceStateFromSettings,
  serializeMaintenanceStateToSettings,
  type MaintenanceState,
} from './maintenanceMode.ts';

const baseState = (overrides: Partial<MaintenanceState> = {}): MaintenanceState => ({
  websiteEnabled: false,
  creatorEnabled: false,
  message: '',
  eta: '',
  updatedAt: 0,
  ...overrides,
});

test('parseMaintenanceStateFromSettings and serialize round-trip cleanly', () => {
  const initial = parseMaintenanceStateFromSettings({
    maintenance_website_enabled: 'true',
    maintenance_creator_enabled: 'false',
    maintenance_message: '  Upgrading database\u0007  ',
    maintenance_eta: '  30 minutes  ',
    maintenance_updated_at: '1700000000000',
  });
  assert.equal(initial.websiteEnabled, true);
  assert.equal(initial.creatorEnabled, false);
  assert.equal(initial.message, 'Upgrading database');
  assert.equal(initial.eta, '30 minutes');
  assert.equal(initial.updatedAt, 1700000000000);

  const serialized = serializeMaintenanceStateToSettings(initial);
  assert.equal(serialized.maintenance_website_enabled, 'true');
  assert.equal(serialized.maintenance_creator_enabled, 'false');
  assert.equal(isMaintenanceSettingKey('maintenance_website_enabled'), true);
  assert.equal(isMaintenanceSettingKey('prefix'), false);
});

test('mergeMaintenanceUpdate preserves independent toggles and truncates overly long text', () => {
  const s1 = mergeMaintenanceUpdate(
    baseState({ websiteEnabled: true, creatorEnabled: false, message: 'Old' }),
    { creatorEnabled: true, message: 'x'.repeat(MAX_MAINTENANCE_MESSAGE_LENGTH + 50), eta: 'e'.repeat(MAX_MAINTENANCE_ETA_LENGTH + 20) },
    12345
  );
  assert.equal(s1.websiteEnabled, true);
  assert.equal(s1.creatorEnabled, true);
  assert.equal(s1.message.length, MAX_MAINTENANCE_MESSAGE_LENGTH);
  assert.equal(s1.eta.length, MAX_MAINTENANCE_ETA_LENGTH);
  assert.equal(s1.updatedAt, 12345);

  const s2 = mergeMaintenanceUpdate(s1, { websiteEnabled: false }, 22345);
  assert.equal(s2.websiteEnabled, false);
  assert.equal(s2.creatorEnabled, true);
});

test('when both maintenance modes are OFF, no endpoints are blocked', () => {
  const state = baseState();
  for (const [method, path] of [
    ['POST', '/pair'],
    ['POST', '/tenants/auth/signup'],
    ['POST', '/bot/reset'],
  ] as const) {
    const decision = evaluateMaintenanceBlock({ method, path, hasValidAdminToken: false, state });
    assert.equal(decision.blocked, false);
    assert.equal(decision.statusCode, 200);
  }
});

test('Full Website Maintenance blocks public/creator APIs with 503 but exempts admin, health, cluster sync, logos, and admin tokens', () => {
  const state = baseState({ websiteEnabled: true, message: 'Scheduled upgrade' });

  for (const [method, path] of [
    ['POST', '/pair'],
    ['POST', '/pair/code'],
    ['POST', '/pair/qr'],
    ['GET', '/pairing/status'],
    ['POST', '/tenants/auth/signup'],
    ['POST', '/tenants/auth/login'],
    ['GET', '/tenants/public/mybot'],
    ['POST', '/bot/reset'],
  ] as const) {
    const res = evaluateMaintenanceBlock({ method, path, hasValidAdminToken: false, state });
    assert.equal(res.blocked, true, `Expected ${method} ${path} to be blocked`);
    assert.equal(res.statusCode, 503);
    assert.equal(res.code, 'MAINTENANCE_WEBSITE');
    assert.equal(res.reason, 'Scheduled upgrade');
  }

  for (const [method, path] of [
    ['GET', '/health'],
    ['GET', '/ping'],
    ['GET', '/status'],
    ['GET', '/maintenance/status'],
    ['GET', '/admin/auth-status'],
    ['POST', '/admin/login'],
    ['POST', '/admin/maintenance'],
    ['GET', '/admin/sessions'],
    ['GET', '/cluster/sessions'],
    ['POST', '/cluster/sync'],
    ['GET', '/cluster/status'],
    ['GET', '/tenants/logo/user123'],
    ['OPTIONS', '/pair'],
  ] as const) {
    const res = evaluateMaintenanceBlock({ method, path, hasValidAdminToken: false, state });
    assert.equal(res.blocked, false, `Expected ${method} ${path} to be exempt`);
  }

  const adminBypass = evaluateMaintenanceBlock({
    method: 'POST',
    path: '/pair',
    hasValidAdminToken: true,
    state,
  });
  assert.equal(adminBypass.blocked, false);
});

test('Bot Creator Only Maintenance blocks creator mutations/auth but keeps main website, existing /pair/:slug, logos, and auth/me working', () => {
  const state = baseState({ creatorEnabled: true, message: 'Studio upgrade' });

  for (const [method, path] of [
    ['POST', '/tenants/auth/signup'],
    ['POST', '/tenants/auth/login'],
    ['POST', '/tenants/auth/forgot-password'],
    ['POST', '/tenants/auth/reset-password'],
    ['POST', '/tenants/wizard/complete'],
    ['PUT', '/tenants/bot-config'],
    ['PUT', '/tenants/bot-settings'],
    ['PUT', '/tenants/page-customization'],
    ['POST', '/tenants/logo'],
    ['DELETE', '/tenants/logo'],
    ['PUT', '/tenants/bot-controls'],
    ['POST', '/tenants/auto-replies'],
    ['DELETE', '/tenants/devices/923001234567'],
    ['POST', '/tenants/connection/pair'],
    ['PUT', '/tenants/account/profile'],
    ['DELETE', '/tenants/account'],
  ] as const) {
    const res = evaluateMaintenanceBlock({ method, path, hasValidAdminToken: false, state });
    assert.equal(res.blocked, true, `Expected ${method} ${path} to be blocked`);
    assert.equal(res.statusCode, 503);
    assert.equal(res.code, 'MAINTENANCE_BOT_CREATOR');
  }

  for (const [method, path] of [
    ['POST', '/pair'],
    ['POST', '/pair/qr'],
    ['GET', '/pairing/status'],
    ['GET', '/tenants/logo/user123'],
    ['GET', '/tenants/public/mybot'],
    ['GET', '/tenants/public/mybot/status'],
    ['POST', '/tenants/public/mybot/pair'],
    ['POST', '/tenants/public/mybot/qr'],
    ['GET', '/tenants/auth/me'],
    ['POST', '/tenants/auth/logout'],
    ['GET', '/health'],
    ['GET', '/admin/maintenance'],
  ] as const) {
    const res = evaluateMaintenanceBlock({ method, path, hasValidAdminToken: false, state });
    assert.equal(res.blocked, false, `Expected ${method} ${path} to remain open`);
  }
});
