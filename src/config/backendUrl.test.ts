import test from 'node:test';
import assert from 'node:assert/strict';
import {
  LIVE_RENDER_BACKEND_URL,
  buildMountedPath,
  getMountPrefixFromLocation,
  isInvalidOrPreviewBackendUrl,
  resolveEffectiveBackendBaseUrl,
  stripMountPrefix,
} from './backendUrl';

test('rejects ephemeral AI Studio preview URLs and legacy Render URLs on external domains', () => {
  assert.equal(
    isInvalidOrPreviewBackendUrl(
      'https://ais-dev-zv4mwbzltopzxjubqbmign-527408117252.asia-east1.run.app',
      false
    ),
    true
  );
  assert.equal(
    isInvalidOrPreviewBackendUrl(
      'https://ais-pre-zv4mwbzltopzxjubqbmign-527408117252.asia-east1.run.app',
      false
    ),
    true
  );
  assert.equal(
    isInvalidOrPreviewBackendUrl('https://alixmd-7de8.onrender.com', false),
    true
  );
  assert.equal(
    isInvalidOrPreviewBackendUrl('http://localhost:3000', false),
    true
  );
  assert.equal(
    isInvalidOrPreviewBackendUrl('https://aligillani-mdbot-50e58574e195.herokuapp.com', false),
    false
  );
});

test('aligillani.dev falls back to live Heroku backend even if runtime config or localStorage has ais-dev preview URL', () => {
  const resolved = resolveEffectiveBackendBaseUrl({
    hostname: 'aligillani.dev',
    savedUrl: 'https://ais-dev-zv4mwbzltopzxjubqbmign-527408117252.asia-east1.run.app',
    runtimeConfigUrl: 'https://ais-dev-zv4mwbzltopzxjubqbmign-527408117252.asia-east1.run.app',
    envBackendUrl: LIVE_RENDER_BACKEND_URL,
    fallbackUrl: LIVE_RENDER_BACKEND_URL,
  });
  assert.equal(resolved, LIVE_RENDER_BACKEND_URL);
});

test('aligillani.dev respects valid custom Heroku URL in runtime config', () => {
  const resolved = resolveEffectiveBackendBaseUrl({
    hostname: 'aligillani.dev',
    runtimeConfigUrl: 'https://custom-bot-prod.herokuapp.com/',
    fallbackUrl: LIVE_RENDER_BACKEND_URL,
  });
  assert.equal(resolved, 'https://custom-bot-prod.herokuapp.com');
});

test('direct Heroku, localhost, and Cloud Run preview hosts default to same-origin empty base', () => {
  assert.equal(
    resolveEffectiveBackendBaseUrl({
      hostname: 'aligillani-mdbot-50e58574e195.herokuapp.com',
      runtimeConfigUrl: LIVE_RENDER_BACKEND_URL,
    }),
    ''
  );
  assert.equal(
    resolveEffectiveBackendBaseUrl({
      hostname: 'localhost',
      runtimeConfigUrl: LIVE_RENDER_BACKEND_URL,
    }),
    ''
  );
});

test('mount prefix helpers strip /bot and keep aligillani.dev routes inside /bot/*', () => {
  assert.equal(getMountPrefixFromLocation('/bot/create', 'aligillani.dev'), '/bot');
  assert.equal(getMountPrefixFromLocation('/bot', 'localhost'), '/bot');
  assert.equal(getMountPrefixFromLocation('/bot-static/admin', 'localhost'), '/bot-static');
  assert.equal(getMountPrefixFromLocation('/create', 'aligillani.dev'), '/bot');
  assert.equal(getMountPrefixFromLocation('/create', 'aligillani-mdbot-50e58574e195.herokuapp.com'), '');

  assert.equal(stripMountPrefix('/bot'), '/');
  assert.equal(stripMountPrefix('/bot/'), '/');
  assert.equal(stripMountPrefix('/bot/create'), '/create');
  assert.equal(stripMountPrefix('/bot/admindemohx'), '/admindemohx');
  assert.equal(stripMountPrefix('/bot/pair/sigma-bot'), '/pair/sigma-bot');
  assert.equal(stripMountPrefix('/bot-static/admin'), '/admin');
  assert.equal(stripMountPrefix('/create'), '/create');

  assert.equal(buildMountedPath('/create', '/bot', 'aligillani.dev'), '/bot/create');
  assert.equal(buildMountedPath('/dashboard', '/bot', 'aligillani.dev'), '/bot/dashboard');
  assert.equal(buildMountedPath('/pair/mybot', '/bot', 'aligillani.dev'), '/bot/pair/mybot');
  assert.equal(buildMountedPath('/bot', '/bot/create', 'aligillani.dev'), '/bot');
  assert.equal(buildMountedPath('/create', '/create', 'localhost'), '/create');
  assert.equal(getMountPrefixFromLocation('/create', 'alixbot.site'), '');
  assert.equal(buildMountedPath('/create', '/', 'alixbot.site'), '/create');
  assert.equal(buildMountedPath('/studio', '/', 'alixbot.site'), '/studio');
  assert.equal(
    resolveEffectiveBackendBaseUrl({
      hostname: 'alixbot.site',
      savedUrl: 'https://ais-dev-preview.run.app',
      fallbackUrl: LIVE_RENDER_BACKEND_URL,
    }),
    LIVE_RENDER_BACKEND_URL
  );
});

