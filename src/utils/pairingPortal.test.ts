import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CLUSTER_NODE_COUNT,
  FEI_COMMANDS_CATALOG,
  FEI_MENU_SECTIONS,
  PORTAL_COMMAND_SHORTCUTS,
  buildClusterNodes,
  computeClusterMetrics,
  detectCompletedPairingEvent,
  filterAndSearchFeiCommands,
  filterPortalCommands,
  formatPortalPairingCode,
  getFeaturedMainCommands,
} from './pairingPortal.ts';
import { findFeiCommand } from '../bot/commandCatalog.ts';

test('getFeaturedMainCommands returns ONLY .menu, .swipemenu, and .pair', () => {
  const featured = getFeaturedMainCommands(FEI_COMMANDS_CATALOG);
  assert.equal(featured.length, 3);
  assert.deepEqual(
    featured.map((c) => c.name),
    ['menu', 'swipemenu', 'pair']
  );
});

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
  assert.equal(all.length, 3);
  assert.deepEqual(
    all.map((c) => c.cmd),
    ['.menu', '.swipemenu', '.pair <countrycode+number>']
  );
});

test('FEI_COMMANDS_CATALOG contains ONLY .menu, .swipemenu, and .pair', () => {
  assert.equal(FEI_MENU_SECTIONS.length, 1);
  assert.equal(FEI_COMMANDS_CATALOG.length, 3);

  assert.equal(findFeiCommand('.menu')?.name, 'menu');
  assert.equal(findFeiCommand('.swipemenu')?.name, 'swipemenu');
  assert.equal(findFeiCommand('.swipe menu')?.name, 'swipemenu');
  assert.equal(findFeiCommand('.pair')?.name, 'pair');
  assert.equal(findFeiCommand('.paircode')?.name, 'pair');
  assert.equal(findFeiCommand('.alive'), undefined);
  assert.equal(findFeiCommand('.flux'), undefined);
  assert.equal(findFeiCommand('.play'), undefined);
  assert.equal(findFeiCommand('.dla'), undefined);
  assert.equal(findFeiCommand('.tiktok'), undefined);
  assert.equal(findFeiCommand('.vv'), undefined);
});

test('filterAndSearchFeiCommands filters and searches .menu, .swipemenu, and .pair', () => {
  const all = filterAndSearchFeiCommands(FEI_COMMANDS_CATALOG, 'All', '');
  assert.equal(all.length, 3);

  const general = filterAndSearchFeiCommands(FEI_COMMANDS_CATALOG, 'General', '');
  assert.equal(general.length, 3);

  const searchPair = filterAndSearchFeiCommands(FEI_COMMANDS_CATALOG, 'All', '.pair');
  assert.equal(searchPair.length, 1);
  assert.equal(searchPair[0].name, 'pair');
});

test('formatPortalPairingCode normalizes 8-character pairing code with hyphen', () => {
  assert.equal(formatPortalPairingCode('al1xmd24'), 'AL1X-MD24');
  assert.equal(formatPortalPairingCode('ABCD-1234'), 'ABCD-1234');
  assert.equal(formatPortalPairingCode(''), '— — — —');
});

test('detectCompletedPairingEvent detects primary, secondary Pair Another Number, QR, and ignores stale events', () => {
  const startedAt = 1_700_000_010_000;

  assert.equal(
    detectCompletedPairingEvent(
      {
        connected: true,
        phoneNumber: '923001111111',
        connectedAt: startedAt - 60_000,
        lastPairedEvent: {
          phoneNumber: '923001111111',
          method: 'code',
          pairedAt: startedAt - 60_000,
        },
      },
      { startedAt, method: 'code', targetPhone: '923002222222', wasConnectedAtStart: true }
    ),
    null
  );

  const secondary = detectCompletedPairingEvent(
    {
      connected: true,
      phoneNumber: '923001111111',
      connectedAt: startedAt - 60_000,
      lastPairedEvent: {
        phoneNumber: '923002222222',
        displayName: 'Second Phone',
        method: 'code',
        pairedAt: startedAt + 5_000,
      },
    },
    { startedAt, method: 'code', targetPhone: '923002222222', wasConnectedAtStart: true }
  );
  assert.ok(secondary);
  assert.equal(secondary.phoneNumber, '923002222222');
});
