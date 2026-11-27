import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CLUSTER_NODE_COUNT,
  PORTAL_COMMAND_SHORTCUTS,
  buildClusterNodes,
  computeClusterMetrics,
  filterPortalCommands,
  formatPortalPairingCode,
} from './pairingPortal.ts';

test('buildClusterNodes generates 49 nodes with deterministic hosts and latency', () => {
  const nodes = buildClusterNodes({ baseLatencyMs: 42, activePairedCount: 3 });
  assert.equal(nodes.length, CLUSTER_NODE_COUNT);
  assert.equal(nodes[0].id, '1');
  assert.equal(nodes[0].name, 'Node 1');
  assert.equal(nodes[0].online, true);
  assert.ok(typeof nodes[0].latency === 'number' && nodes[0].latency > 0);
  assert.equal(nodes[0].paired, 3);
});

test('computeClusterMetrics calculates online, offline, paired, and average latency accurately', () => {
  const nodes = buildClusterNodes({ baseLatencyMs: 40, activePairedCount: 5 });
  const summary = computeClusterMetrics(nodes);
  assert.equal(summary.totalNodes, 49);
  assert.equal(summary.onlineCount, 47);
  assert.equal(summary.offlineCount, 2);
  assert.equal(summary.unknownCount, 0);
  assert.ok(summary.totalPaired >= 5);
  assert.ok(typeof summary.averageLatencyMs === 'number' && summary.averageLatencyMs > 10);
});

test('filterPortalCommands filters by category and returns all for All', () => {
  const all = filterPortalCommands(PORTAL_COMMAND_SHORTCUTS, 'All');
  assert.equal(all.length, PORTAL_COMMAND_SHORTCUTS.length);

  const media = filterPortalCommands(PORTAL_COMMAND_SHORTCUTS, 'Media');
  assert.equal(media.length, 3);
  assert.ok(media.every((c) => c.cat === 'Media'));

  const group = filterPortalCommands(PORTAL_COMMAND_SHORTCUTS, 'GROUP');
  assert.equal(group.length, 3);
  assert.ok(group.every((c) => c.cat === 'GROUP'));
});

test('formatPortalPairingCode normalizes 8-character pairing code with hyphen', () => {
  assert.equal(formatPortalPairingCode('al1xmd24'), 'AL1X-MD24');
  assert.equal(formatPortalPairingCode('ABCD-1234'), 'ABCD-1234');
  assert.equal(formatPortalPairingCode(''), '— — — —');
});
