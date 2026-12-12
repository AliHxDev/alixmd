import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_OWNER_CONTACT,
  formatDisplayPhone,
  buildWhatsAppChatUrl,
  mergeOwnerContactProfile,
  clampFloatingBallPosition,
  snapFloatingBallToEdge,
  resolveContactPanelPlacement,
} from './floatingContact.ts';

test('formatDisplayPhone formats Pakistani numbers and international numbers cleanly', () => {
  assert.equal(formatDisplayPhone('923402748529'), '+92 340 2748529');
  assert.equal(formatDisplayPhone('+92-340-2748529'), '+92 340 2748529');
  assert.equal(formatDisplayPhone('447911123456'), '+447911123456');
  assert.equal(formatDisplayPhone(''), '+92 340 2748529');
});

test('buildWhatsAppChatUrl builds encoded wa.me links with sanitized digits', () => {
  const url = buildWhatsAppChatUrl('+92 340 2748529', 'Hello Ali!');
  assert.equal(url, 'https://wa.me/923402748529?text=Hello%20Ali!');

  const plainUrl = buildWhatsAppChatUrl('923402748529', '');
  assert.equal(plainUrl, 'https://wa.me/923402748529');
});

test('mergeOwnerContactProfile keeps verified Ali Gillani defaults over generic factory placeholders', () => {
  const merged = mergeOwnerContactProfile({
    name: 'ALI-MD Owner',
    phone: '',
    channelUrl: 'invalid-url',
  });
  assert.equal(merged.name, DEFAULT_OWNER_CONTACT.name);
  assert.equal(merged.phone, '923402748529');
  assert.equal(merged.channelUrl, DEFAULT_OWNER_CONTACT.channelUrl);

  const custom = mergeOwnerContactProfile({
    name: 'Ali Gillani Official',
    phone: '+923001112233',
    channelUrl: 'https://whatsapp.com/channel/0029VbCustom123',
    websiteUrl: 'https://aligillani.dev',
  });
  assert.equal(custom.name, 'Ali Gillani Official');
  assert.equal(custom.phone, '923001112233');
  assert.equal(custom.channelUrl, 'https://whatsapp.com/channel/0029VbCustom123');
});

test('clampFloatingBallPosition and snapFloatingBallToEdge keep the ball within viewport bounds', () => {
  const viewport = { width: 390, height: 844 };
  const clamped = clampFloatingBallPosition({ x: -50, y: 1200 }, viewport, 56, 16);
  assert.deepEqual(clamped, { x: 16, y: 772 });

  const snappedLeft = snapFloatingBallToEdge({ x: 120, y: 400 }, viewport, 56, 16);
  assert.deepEqual(snappedLeft, { x: 16, y: 400 });

  const snappedRight = snapFloatingBallToEdge({ x: 260, y: 400 }, viewport, 56, 16);
  assert.deepEqual(snappedRight, { x: 318, y: 400 });
});

test('resolveContactPanelPlacement stays completely inside desktop and mobile viewports', () => {
  const mobile = { width: 390, height: 844 };
  const bottomRight = resolveContactPanelPlacement({ x: 318, y: 768 }, mobile, {
    ballSize: 56,
    panelWidth: 312,
    panelHeight: 356,
  });
  assert.ok(bottomRight.left >= 12);
  assert.ok(bottomRight.left + 312 <= mobile.width - 12);
  assert.ok(bottomRight.top >= 12);
  assert.ok(bottomRight.top + 356 <= mobile.height - 12);
  assert.equal(bottomRight.originClass, 'origin-bottom-right');

  const topLeft = resolveContactPanelPlacement({ x: 16, y: 24 }, mobile, {
    ballSize: 56,
    panelWidth: 312,
    panelHeight: 356,
  });
  assert.ok(topLeft.left >= 12);
  assert.ok(topLeft.top >= 24 + 56);
  assert.equal(topLeft.originClass, 'origin-top-left');
});
