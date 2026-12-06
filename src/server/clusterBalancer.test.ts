import test from 'node:test';
import assert from 'node:assert/strict';
import {
  detectServerHardwareProfile,
  formatRamLabel,
  parseClusterWorkerUrls,
  resolveEffectiveClusterWorkerUrls,
  resolveEffectiveLocalMaxSessions,
  selectClusterNodeForPairing,
  type ClusterWorkerNodeStatus,
} from './clusterBalancer.ts';

test('detectServerHardwareProfile auto-detects real Heroku dyno RAM even when buildpack sets WEB_MEMORY=512', () => {
  // 1. Heroku Standard-2X dyno (1GB cgroup) while buildpack defaults WEB_MEMORY=512
  const heroku1Gb = detectServerHardwareProfile({
    cgroupV2Text: String(1024 * 1024 * 1024),
    osTotalMemBytes: 32 * 1024 * 1024 * 1024,
    env: { DYNO: 'web.1', HEROKU_APP_NAME: 'alimd-bot', WEB_MEMORY: '512' },
  });
  assert.equal(heroku1Gb.provider, 'Heroku');
  assert.equal(heroku1Gb.detectedRamMb, 1024);
  assert.equal(heroku1Gb.hostTotalRamMb, 32768);
  assert.equal(heroku1Gb.dynoName, 'web.1');
  assert.equal(heroku1Gb.ramSource, 'cgroup-v2');
  assert.equal(heroku1Gb.isLowRam512MbTier, false);
  assert.equal(heroku1Gb.is16GbTier, false);
  assert.equal(heroku1Gb.recommendedMaxSessions, 100);

  // 2. Heroku Performance-M dyno (2.5GB via MEMORY_AVAILABLE when cgroup is 'max') with WEB_MEMORY=512
  const herokuPerfM = detectServerHardwareProfile({
    cgroupV2Text: 'max',
    cgroupV1Text: null,
    osTotalMemBytes: 64 * 1024 * 1024 * 1024,
    env: { DYNO: 'web.1', MEMORY_AVAILABLE: '2560', WEB_MEMORY: '512' },
  });
  assert.equal(herokuPerfM.provider, 'Heroku');
  assert.equal(herokuPerfM.detectedRamMb, 2560);
  assert.equal(herokuPerfM.ramSource, 'heroku-memory-available');
  assert.equal(herokuPerfM.recommendedMaxSessions, 250);
  assert.equal(formatRamLabel(herokuPerfM.detectedRamMb), '2.5 GB (2,560 MB)');

  // 3. Heroku Performance-L dyno (14GB cgroup) with WEB_MEMORY=512
  const herokuPerfL = detectServerHardwareProfile({
    cgroupV2Text: String(14336 * 1024 * 1024),
    osTotalMemBytes: 64 * 1024 * 1024 * 1024,
    env: { DYNO: 'web.1', MEMORY_AVAILABLE: '14336', WEB_MEMORY: '512' },
  });
  assert.equal(herokuPerfL.provider, 'Heroku');
  assert.equal(herokuPerfL.detectedRamMb, 14336);
  assert.equal(herokuPerfL.is16GbTier, true);
  assert.equal(herokuPerfL.recommendedMaxSessions, 1000);

  // 4. High-RAM Server (16GB RAM)
  const vps16Gb = detectServerHardwareProfile({
    cgroupV2Text: String(16 * 1024 * 1024 * 1024),
    osTotalMemBytes: 16 * 1024 * 1024 * 1024,
    env: {},
  });
  assert.equal(vps16Gb.provider, 'High-RAM-VPS');
  assert.equal(vps16Gb.detectedRamMb, 16384);
  assert.equal(vps16Gb.is16GbTier, true);
  assert.equal(vps16Gb.isLowRam512MbTier, false);
  assert.equal(vps16Gb.recommendedMaxSessions, 1000);

  // 5. Explicit CONTAINER_RAM_MB override works
  const explicitOverride = detectServerHardwareProfile({
    cgroupV2Text: String(512 * 1024 * 1024),
    osTotalMemBytes: 32 * 1024 * 1024 * 1024,
    env: { DYNO: 'web.1', CONTAINER_RAM_MB: '4096', WEB_MEMORY: '512' },
  });
  assert.equal(explicitOverride.detectedRamMb, 4096);
  assert.equal(explicitOverride.ramSource, 'override');

  // 6. resolveEffectiveLocalMaxSessions respects 'auto' or explicit override
  assert.equal(resolveEffectiveLocalMaxSessions('auto', heroku1Gb), 100);
  assert.equal(resolveEffectiveLocalMaxSessions('auto', vps16Gb), 1000);
  assert.equal(resolveEffectiveLocalMaxSessions('250', heroku1Gb), 250);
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

test('resolveEffectiveClusterWorkerUrls respects explicit empty clear in DB without resurrecting old env var URLs', () => {
  // Never configured in DB yet -> falls back to env var
  assert.equal(
    resolveEffectiveClusterWorkerUrls(undefined, 'https://node2.herokuapp.com'),
    'https://node2.herokuapp.com'
  );
  // Explicitly cleared in Admin Panel ("") -> stays empty, never resurrects old Hugging Face URL from env
  assert.equal(
    resolveEffectiveClusterWorkerUrls('', 'https://old-node.hf.space'),
    ''
  );
  // Explicitly replaced in Admin Panel -> returns new Heroku URL
  assert.equal(
    resolveEffectiveClusterWorkerUrls('https://new-heroku-worker.herokuapp.com', 'https://old-node.hf.space'),
    'https://new-heroku-worker.herokuapp.com'
  );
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
