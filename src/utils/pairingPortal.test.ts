import test from 'node:test';
import assert from 'node:assert/strict';
import {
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

test('getFeaturedMainCommands returns the 12 core highlighted commands including menu, swipemenu, and pair', () => {
  const featured = getFeaturedMainCommands(FEI_COMMANDS_CATALOG);
  assert.equal(featured.length, 12);
  assert.deepEqual(featured.slice(0, 3).map((c) => c.name), ['menu', 'swipemenu', 'pair']);
});

test('buildClusterNodes builds ONLY real Primary + configured Heroku worker servers with exact capacity & free slots', () => {
  const nodes = buildClusterNodes({
    baseLatencyMs: 28,
    activePairedCount: 12,
    maxLocalCapacity: 50,
    primaryProvider: 'Heroku',
    primaryRamLabel: '1 GB (1,024 MB)',
    workers: [
      { online: true, latencyMs: 44, activeSessions: 8, maxSessions: 50, provider: 'Heroku', ramLabel: '1 GB (1,024 MB)' },
      { online: false, latencyMs: null, activeSessions: 0, maxSessions: 0, provider: 'Offline' },
    ],
  });
  assert.equal(nodes.length, 3);
  assert.equal(nodes[0].id, '1');
  assert.equal(nodes[0].name, 'Server 1 (Primary)');
  assert.equal(nodes[0].online, true);
  assert.equal(nodes[0].paired, 12);
  assert.equal(nodes[0].maxCapacity, 50);
  assert.equal(nodes[0].availableSlots, 38);

  assert.equal(nodes[1].id, '2');
  assert.equal(nodes[1].name, 'Server 2');
  assert.equal(nodes[1].paired, 8);
  assert.equal(nodes[1].maxCapacity, 50);
  assert.equal(nodes[1].availableSlots, 42);

  assert.equal(nodes[2].id, '3');
  assert.equal(nodes[2].online, false);
  assert.equal(nodes[2].maxCapacity, 0);
  assert.equal(nodes[2].availableSlots, 0);
});

test('computeClusterMetrics calculates online, offline, paired, totalCapacity, availableSlots, and average latency accurately', () => {
  const nodes = buildClusterNodes({
    baseLatencyMs: 30,
    activePairedCount: 15,
    maxLocalCapacity: 50,
    workers: [
      { online: true, latencyMs: 50, activeSessions: 10, maxSessions: 50, provider: 'Heroku' },
      { online: false, latencyMs: null, activeSessions: 0, maxSessions: 0, provider: 'Offline' },
    ],
  });
  const summary = computeClusterMetrics(nodes);
  assert.equal(summary.totalNodes, 3);
  assert.equal(summary.onlineCount, 2);
  assert.equal(summary.offlineCount, 1);
  assert.equal(summary.unknownCount, 0);
  assert.equal(summary.totalPaired, 25);
  assert.equal(summary.totalCapacity, 100);
  assert.equal(summary.availableSlots, 75);
  assert.equal(summary.averageLatencyMs, 40);
});

test('filterPortalCommands filters by category and returns all for All', () => {
  const all = filterPortalCommands(PORTAL_COMMAND_SHORTCUTS, 'All');
  assert.equal(all.length, 6);
  const aiOnly = filterPortalCommands(PORTAL_COMMAND_SHORTCUTS, 'AI');
  assert.equal(aiOnly.length, 1);
  assert.equal(aiOnly[0].cmd, '.ai <prompt>');
});

test('FEI_COMMANDS_CATALOG contains all 10 unified categories and 1,231 commands including VIP automation & aliases', () => {
  assert.equal(FEI_MENU_SECTIONS.length, 10);
  assert.equal(FEI_COMMANDS_CATALOG.length, 1231);

  assert.equal(findFeiCommand('.menu')?.name, 'menu');
  assert.equal(findFeiCommand('.swipemenu')?.name, 'swipemenu');
  assert.equal(findFeiCommand('.swipe menu')?.name, 'swipemenu');
  assert.equal(findFeiCommand('.pair')?.name, 'pair');
  assert.equal(findFeiCommand('.linkdevice')?.name, 'pair');
  assert.equal(findFeiCommand('.calc')?.name, 'calc');
  assert.equal(findFeiCommand('.ai')?.name, 'ai');
  assert.equal(findFeiCommand('.play')?.name, 'audio');
  assert.equal(findFeiCommand('.tiktok')?.name, 'tiktok');
  assert.equal(findFeiCommand('.vv')?.name, 'viewonce');
  assert.equal(findFeiCommand('.ttt')?.name, 'tictactoe');
  assert.equal(findFeiCommand('.groupstats')?.name, 'groupstats');
  assert.equal(findFeiCommand('.hadith')?.name, 'hadith');
  assert.equal(findFeiCommand('.ayah')?.name, 'ayah');
  assert.equal(findFeiCommand('.namaz')?.name, 'namaz');
  assert.equal(findFeiCommand('.crypto')?.name, 'crypto');
  assert.equal(findFeiCommand('.fx')?.name, 'fx');
  assert.equal(findFeiCommand('.imdb')?.name, 'imdb');
  assert.equal(findFeiCommand('.askai')?.name, 'askai');
  assert.equal(findFeiCommand('.flux')?.name, 'flux');
  assert.equal(findFeiCommand('.mindfact')?.name, 'mindfact');
  assert.equal(findFeiCommand('.nasa')?.name, 'nasa');
  assert.equal(findFeiCommand('.country')?.name, 'country');
  assert.equal(findFeiCommand('.wisdom')?.name, 'wisdom');
  assert.equal(findFeiCommand('.tinylink')?.name, 'tinylink');
  assert.equal(findFeiCommand('.pun')?.name, 'pun');
  assert.equal(findFeiCommand('.dns')?.name, 'dns');
  assert.equal(findFeiCommand('.createqr')?.name, 'createqr');
  assert.equal(findFeiCommand('.ssound')?.name, 'ssound');
  assert.equal(findFeiCommand('.audiosticker')?.name, 'ssound');
  assert.equal(findFeiCommand('.soundsticker')?.name, 'ssound');
  assert.equal(findFeiCommand('.ali')?.name, 'ali');
  assert.equal(findFeiCommand('.alisend')?.name, 'ali');
  assert.equal(findFeiCommand('.alireact')?.name, 'ali');
  assert.equal(findFeiCommand('.premiumsticker')?.name, 'ali');
  assert.equal(findFeiCommand('.saveprem')?.name, 'saveprem');
  assert.equal(findFeiCommand('.sprem')?.name, 'saveprem');
  assert.equal(findFeiCommand('.prs')?.name, 'prs');
  assert.equal(findFeiCommand('.prs1')?.name, 'prs');
  assert.equal(findFeiCommand('.prem10')?.name, 'prs');
  assert.equal(findFeiCommand('.sts')?.name, 'sts');
  assert.equal(findFeiCommand('.rs')?.name, 'rs');
  assert.equal(findFeiCommand('.rs20')?.name, 'rs');
  assert.equal(findFeiCommand('.was')?.name, 'rs');
  assert.equal(findFeiCommand('.stssend')?.name, 'stssend');
  assert.equal(findFeiCommand('.qibla')?.name, 'qibla');
  assert.equal(findFeiCommand('.netspeed')?.name, 'netspeed');
  assert.equal(findFeiCommand('.vipbio')?.name, 'vipbio');
  assert.equal(findFeiCommand('.rizzline')?.name, 'rizzline');
  assert.equal(findFeiCommand('.colorinfo')?.name, 'colorinfo');
  assert.equal(findFeiCommand('.textstats')?.name, 'textstats');
  assert.equal(findFeiCommand('.pomodoro')?.name, 'pomodoro');
  assert.equal(findFeiCommand('.ghprofile')?.name, 'ghprofile');
  assert.equal(findFeiCommand('.autoreact')?.sectionKey, 'Owner');
  assert.equal(findFeiCommand('.antiedit')?.sectionKey, 'Owner');
  assert.equal(findFeiCommand('.afk')?.sectionKey, 'Owner');
  assert.equal(findFeiCommand('.autodl')?.sectionKey, 'Download');
  assert.equal(findFeiCommand('.autotiktok')?.sectionKey, 'Download');
  assert.equal(findFeiCommand('.gctime')?.sectionKey, 'Group');
});

test('filterAndSearchFeiCommands filters by unified or legacy section and searches across 1,231 commands', () => {
  const all = filterAndSearchFeiCommands(FEI_COMMANDS_CATALOG, 'All', '');
  assert.equal(all.length, 1231);

  const ai = filterAndSearchFeiCommands(FEI_COMMANDS_CATALOG, 'AI', '');
  assert.ok(ai.length >= 70);

  const searchPair = filterAndSearchFeiCommands(FEI_COMMANDS_CATALOG, 'All', '.pair');
  assert.ok(searchPair.some((c) => c.name === 'pair'));

  const searchBase64 = filterAndSearchFeiCommands(FEI_COMMANDS_CATALOG, 'Encode', 'base64');
  assert.ok(searchBase64.some((c) => c.name === 'b64enc'));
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

  // Privacy: another user's pairing event MUST NOT match when targetPhone is different
  assert.equal(
    detectCompletedPairingEvent(
      {
        connected: true,
        lastPairedEvent: {
          phoneNumber: '923009999999',
          method: 'code',
          pairedAt: startedAt + 6_000,
        },
      },
      { startedAt, method: 'code', targetPhone: '923002222222', wasConnectedAtStart: true }
    ),
    null
  );

  // Privacy-safe scoped confirmation ({ matched: true }) works without backend leaking phoneNumber
  const scopedCode = detectCompletedPairingEvent(
    {
      connected: true,
      matched: true,
      matchedMethod: 'code',
      matchedAt: startedAt + 4_000,
    },
    { startedAt, method: 'code', targetPhone: '923002222222', wasConnectedAtStart: true }
  );
  assert.ok(scopedCode);
  assert.equal(scopedCode.phoneNumber, '923002222222');
  assert.equal(scopedCode.method, 'code');

  const scopedQr = detectCompletedPairingEvent(
    {
      connected: true,
      matched: true,
      matchedMethod: 'qr',
      matchedAt: startedAt + 4_000,
    },
    { startedAt, method: 'qr', targetPhone: null, wasConnectedAtStart: true }
  );
  assert.ok(scopedQr);
  assert.equal(scopedQr.phoneNumber, 'WhatsApp Device');
  assert.equal(scopedQr.method, 'qr');
});
