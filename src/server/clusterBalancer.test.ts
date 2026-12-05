import test from 'node:test';
import assert from 'node:assert/strict';
import {
  detectServerHardwareProfile,
  parseClusterWorkerUrls,
  resolveEffectiveLocalMaxSessions,
  selectClusterNodeForPairing,
  type ClusterWorkerNodeStatus,
} from './clusterBalancer.ts';

test('detectServerHardwareProfile auto-detects 512MB Render Free tier vs High-RAM Cloud VPS accurately', () => {
  // 1. 512MB Render Free container
  const render512 = detectServerHardwareProfile({
    cgroupV2Text: String(512 * 1024 * 1024),
    osTotalMemBytes: 32 * 1024 * 1024 * 1024,
    env: { RENDER: 'true' },
  });
  assert.equal(render512.provider, 'Render');
  assert.equal(render512.detectedRamMb, 512);
  assert.equal(render512.isLowRam512MbTier, true);
  assert.equal(render512.is16GbTier, false);
  assert.equal(render512.ramShieldTargetCeilingMb, 350);
  assert.equal(render512.elevatedRssMb, 360);
  assert.equal(render512.criticalRssMb, 420);
  assert.equal(render512.recommendedMaxSessions, 20);

  // 2. High-RAM Cloud VPS (16GB - 24GB RAM)
  const vps16Gb = detectServerHardwareProfile({
    cgroupV2Text: String(16 * 1024 * 1024 * 1024),
    osTotalMemBytes: 16 * 1024 * 1024 * 1024,
    env: {},
  });
  assert.equal(vps16Gb.provider, 'High-RAM-VPS');
  assert.equal(vps16Gb.detectedRamMb, 16384);
  assert.equal(vps16Gb.is16GbTier, true);
  assert.equal(vps16Gb.isLowRam512MbTier, false);
  assert.equal(vps16Gb.recommendedMaxSessions, 450);

  // 3. resolveEffectiveLocalMaxSessions respects 'auto' or explicit override
  assert.equal(resolveEffectiveLocalMaxSessions('auto', render512), 20);
  assert.equal(resolveEffectiveLocalMaxSessions('auto', vps16Gb), 450);
  assert.equal(resolveEffectiveLocalMaxSessions('150', render512), 150);
});

test('parseClusterWorkerUrls normalizes multiline and comma-separated URLs and excludes selfOrigin', () => {
  const raw = `
    https://worker1.example.com/
    worker2.example.com, https://node2.onrender.com/api/health
    https://primary.onrender.com
    https://worker1.example.com
  `;
  const parsed = parseClusterWorkerUrls(raw, 'https://primary.onrender.com');
  assert.deepEqual(parsed, [
    'https://worker1.example.com',
    'https://worker2.example.com',
    'https://node2.onrender.com',
  ]);
});

test('selectClusterNodeForPairing load-balances across 1,000+ capacity worker pool, honors sticky affinity, and overflows on full/elevated local node', () => {
  const remoteWorkers: ClusterWorkerNodeStatus[] = [
    {
      id: 'worker-2',
      name: 'Node 2 (High-RAM-VPS)',
      url: 'https://worker1.example.com',
      isLocal: false,
      online: true,
      latencyMs: 42,
      activeSessions: 45,
      maxSessions: 450,
      memoryUsageMb: 620,
      detectedRamMb: 16384,
      provider: 'High-RAM-VPS',
      loadRatio: 45 / 450,
      lastCheckedAt: Date.now(),
    },
    {
      id: 'worker-3',
      name: 'Node 3 (High-RAM-VPS)',
      url: 'https://worker2.example.com',
      isLocal: false,
      online: true,
      latencyMs: 38,
      activeSessions: 10,
      maxSessions: 450,
      memoryUsageMb: 310,
      detectedRamMb: 16384,
      provider: 'High-RAM-VPS',
      loadRatio: 10 / 450,
      lastCheckedAt: Date.now(),
    },
  ];

  // 1. Sticky local affinity: phone already paired locally stays on local node
  const stickyLocal = selectClusterNodeForPairing({
    phone: '923001112233',
    strategy: 'least_loaded',
    localNode: {
      activeSessions: 15,
      maxSessions: 20,
      memoryPressure: 'normal',
      hasPhonePairedLocally: true,
    },
    remoteWorkers,
  });
  assert.equal(stickyLocal.target, 'local');

  // 2. Least-loaded routing: local node is at 50% load (10/20), Node 3 is at 2.2% load (10/450) -> routes to Node 3!
  const balanced = selectClusterNodeForPairing({
    phone: '923009998877',
    strategy: 'least_loaded',
    localNode: {
      activeSessions: 10,
      maxSessions: 20,
      memoryPressure: 'normal',
      hasPhonePairedLocally: false,
    },
    remoteWorkers,
  });
  assert.equal(balanced.target, 'remote');
  assert.equal(balanced.workerUrl, 'https://worker2.example.com');
  assert.equal(balanced.nodeName, 'Node 3 (High-RAM-VPS)');

  // 3. Fill-local-first strategy keeps pairing local when local has normal RAM and available slots
  const localFirst = selectClusterNodeForPairing({
    phone: '923004445566',
    strategy: 'fill_local_first',
    localNode: {
      activeSessions: 10,
      maxSessions: 20,
      memoryPressure: 'normal',
      hasPhonePairedLocally: false,
    },
    remoteWorkers,
  });
  assert.equal(localFirst.target, 'local');

  // 4. Fill-local-first automatically overflows to least-loaded High-RAM remote worker when local hits maxSessions or critical RAM
  const overflow = selectClusterNodeForPairing({
    phone: '923004445566',
    strategy: 'fill_local_first',
    localNode: {
      activeSessions: 20,
      maxSessions: 20,
      memoryPressure: 'normal',
      hasPhonePairedLocally: false,
    },
    remoteWorkers,
  });
  assert.equal(overflow.target, 'remote');
  assert.equal(overflow.workerUrl, 'https://worker2.example.com');
});
