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

test('getFeaturedMainCommands returns the 12 core main commands for the home portal view', () => {
  const featured = getFeaturedMainCommands(FEI_COMMANDS_CATALOG);
  assert.equal(featured.length, 12);
  assert.equal(featured[0].name, 'menu');
  assert.ok(featured.some((c) => c.name === 'alive'));
  assert.ok(featured.some((c) => c.name === 'flux'));
  assert.ok(featured.some((c) => c.name === 'pair'));
  assert.ok(!featured.some((c) => c.name === 'vv'));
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
  assert.equal(all.length, PORTAL_COMMAND_SHORTCUTS.length);

  const media = filterPortalCommands(PORTAL_COMMAND_SHORTCUTS, 'Media');
  assert.equal(media.length, 3);
  assert.ok(media.every((c) => c.cat === 'Media'));

  const group = filterPortalCommands(PORTAL_COMMAND_SHORTCUTS, 'GROUP');
  assert.equal(group.length, 3);
  assert.ok(group.every((c) => c.cat === 'GROUP'));
});

test('FEI_COMMANDS_CATALOG contains only verified working commands across 14 menu sections with no duplicate names', () => {
  assert.equal(FEI_MENU_SECTIONS.length, 14);
  assert.ok(FEI_COMMANDS_CATALOG.length >= 150 && FEI_COMMANDS_CATALOG.length <= 250);

  const names = new Set<string>();
  for (const cmd of FEI_COMMANDS_CATALOG) {
    assert.ok(!names.has(cmd.name), `Duplicate command name: ${cmd.name}`);
    names.add(cmd.name);
  }
  assert.equal(names.size, FEI_COMMANDS_CATALOG.length);

  // Verify every one of the 14 menu sections has at least 6 commands so .swipemenu cards have uniform 6-item heights
  for (const sec of FEI_MENU_SECTIONS) {
    const inSec = FEI_COMMANDS_CATALOG.filter((c) => c.sectionKey === sec.key);
    assert.ok(
      inSec.length >= 6,
      `Section "${sec.key}" has only ${inSec.length} commands; requires at least 6 for uniform .swipemenu cards`
    );
  }

  // Verify lookups work for representative working commands across sections and view-once commands are removed
  assert.equal(findFeiCommand('.flux')?.name, 'flux');
  assert.equal(findFeiCommand('.tagall')?.name, 'tagall');
  assert.equal(findFeiCommand('.pair')?.name, 'pair');
  assert.equal(findFeiCommand('.vv'), undefined);
  assert.equal(findFeiCommand('.vv2'), undefined);
  assert.equal(findFeiCommand('.viewonce'), undefined);
  assert.equal(findFeiCommand('.autovv'), undefined);
  assert.equal(findFeiCommand('.tiktok')?.name, 'tiktok');
  assert.equal(findFeiCommand('.waifu')?.name, 'waifu');
});

test('filterAndSearchFeiCommands filters by section and searches by name, alias, or description', () => {
  const all = filterAndSearchFeiCommands(FEI_COMMANDS_CATALOG, 'All', '');
  assert.equal(all.length, FEI_COMMANDS_CATALOG.length);

  const aiMedia = filterAndSearchFeiCommands(FEI_COMMANDS_CATALOG, 'AI & Media', '');
  assert.ok(aiMedia.length >= 10);

  const groupTools = filterAndSearchFeiCommands(FEI_COMMANDS_CATALOG, 'Group', '');
  assert.ok(groupTools.length >= 15);

  const animeInfo = filterAndSearchFeiCommands(FEI_COMMANDS_CATALOG, 'Anime', '');
  assert.ok(animeInfo.length >= 15);

  const searchFlux = filterAndSearchFeiCommands(FEI_COMMANDS_CATALOG, 'All', '.flux');
  assert.ok(searchFlux.some((c) => c.name === 'flux'));

  const searchPair = filterAndSearchFeiCommands(FEI_COMMANDS_CATALOG, 'All', 'pair');
  assert.ok(searchPair.some((c) => c.name === 'pair'));
});

test('formatPortalPairingCode normalizes 8-character pairing code with hyphen', () => {
  assert.equal(formatPortalPairingCode('al1xmd24'), 'AL1X-MD24');
  assert.equal(formatPortalPairingCode('ABCD-1234'), 'ABCD-1234');
  assert.equal(formatPortalPairingCode(''), '— — — —');
});

test('detectCompletedPairingEvent detects primary, secondary Pair Another Number, QR, and ignores stale events', () => {
  const startedAt = 1_700_000_010_000;

  // Stale event from before attempt started -> ignored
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

  // Secondary number paired while primary was already connected ("Pair Another Number") -> detected!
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
  assert.equal(secondary.displayName, 'Second Phone');
  assert.equal(secondary.method, 'code');

  // QR pairing completed -> detected!
  const qrMatch = detectCompletedPairingEvent(
    {
      connected: true,
      lastPairedEvent: {
        phoneNumber: '923451234567',
        method: 'qr',
        pairedAt: startedAt + 4_000,
      },
    },
    { startedAt, method: 'qr', targetPhone: null, wasConnectedAtStart: false }
  );
  assert.ok(qrMatch);
  assert.equal(qrMatch.phoneNumber, '923451234567');
  assert.equal(qrMatch.method, 'qr');

  // Fallback when primary flips disconnected -> connected without lastPairedEvent
  const primaryFallback = detectCompletedPairingEvent(
    {
      connected: true,
      phoneNumber: '923009998888',
      connectedAt: startedAt + 2_000,
      lastPairedEvent: null,
    },
    { startedAt, method: 'code', targetPhone: '923009998888', wasConnectedAtStart: false }
  );
  assert.ok(primaryFallback);
  assert.equal(primaryFallback.phoneNumber, '923009998888');
});


