import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {
  MAX_SESSIONS_PER_SERVER,
  clusterBalancer,
  computeSafeV8OldSpaceMb,
  detectServerHardwareProfile,
  formatRamLabel,
  mergeClusterSessions,
  partitionMainOwnerClusterSessions,
  parseClusterWorkerUrls,
  resolveEffectiveClusterWorkerUrls,
  resolveEffectiveLocalMaxSessions,
  resolveManualServerSelection,
  selectClusterNodeForPairing,
  type ClusterWorkerNodeStatus,
} from './clusterBalancer.ts';
import {
  createClusterAuthHeaders,
  verifyClusterRequestSignature,
} from './auth.ts';

test('detectServerHardwareProfile auto-detects real Heroku dyno RAM and enforces 50-slot cap per server', () => {
  assert.equal(MAX_SESSIONS_PER_SERVER, 50);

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
  assert.equal(heroku1Gb.recommendedMaxSessions, 50);

  // 2. Heroku Performance-M dyno (2.5GB via MEMORY_AVAILABLE)
  const herokuPerfM = detectServerHardwareProfile({
    cgroupV2Text: 'max',
    cgroupV1Text: null,
    osTotalMemBytes: 64 * 1024 * 1024 * 1024,
    env: { DYNO: 'web.1', MEMORY_AVAILABLE: '2560', WEB_MEMORY: '512' },
  });
  assert.equal(herokuPerfM.provider, 'Heroku');
  assert.equal(herokuPerfM.detectedRamMb, 2560);
  assert.equal(herokuPerfM.ramSource, 'heroku-memory-available');
  assert.equal(herokuPerfM.recommendedMaxSessions, 50);
  assert.equal(formatRamLabel(herokuPerfM.detectedRamMb), '2.5 GB (2,560 MB)');

  // 3. High-RAM Server (16GB RAM) still caps cleanly at 50 sessions per server
  const vps16Gb = detectServerHardwareProfile({
    cgroupV2Text: String(16 * 1024 * 1024 * 1024),
    osTotalMemBytes: 16 * 1024 * 1024 * 1024,
    env: {},
  });
  assert.equal(vps16Gb.provider, 'High-RAM-VPS');
  assert.equal(vps16Gb.detectedRamMb, 16384);
  assert.equal(vps16Gb.is16GbTier, true);
  assert.equal(vps16Gb.recommendedMaxSessions, 50);

  // 4. Heroku Eco/Basic 512MB dyno (cgroup max & no MEMORY_AVAILABLE, WEB_MEMORY=512)
  const heroku512Mb = detectServerHardwareProfile({
    cgroupV2Text: 'max',
    cgroupV1Text: null,
    osTotalMemBytes: 32 * 1024 * 1024 * 1024,
    env: { DYNO: 'web.1', WEB_MEMORY: '512' },
  });
  assert.equal(heroku512Mb.provider, 'Heroku');
  assert.equal(heroku512Mb.detectedRamMb, 512);
  assert.equal(heroku512Mb.ramSource, 'web-memory');
  assert.equal(heroku512Mb.isLowRam512MbTier, true);
  assert.ok(heroku512Mb.criticalRssMb <= 460);

  // 4b. Heroku Eco/Basic 512MB dyno where cgroup reports host/R15 ceiling (12GB) while MEMORY_AVAILABLE=512
  const heroku512WithLargeCgroup = detectServerHardwareProfile({
    cgroupV2Text: null,
    cgroupV1Text: String(12 * 1024 * 1024 * 1024),
    osTotalMemBytes: 32 * 1024 * 1024 * 1024,
    env: { DYNO: 'web.1', MEMORY_AVAILABLE: '512', WEB_MEMORY: '512' },
  });
  assert.equal(heroku512WithLargeCgroup.provider, 'Heroku');
  assert.equal(heroku512WithLargeCgroup.detectedRamMb, 512);
  assert.equal(heroku512WithLargeCgroup.ramSource, 'heroku-memory-available');
  assert.equal(heroku512WithLargeCgroup.isLowRam512MbTier, true);
  assert.ok(heroku512WithLargeCgroup.elevatedRssMb <= 330);
  assert.ok(heroku512WithLargeCgroup.criticalRssMb <= 390);
  assert.ok(heroku512WithLargeCgroup.criticalHeapMb <= 200);

  // 4c. computeSafeV8OldSpaceMb picks safe heap ceilings per dyno RAM tier
  assert.equal(computeSafeV8OldSpaceMb(512), 272);
  assert.equal(computeSafeV8OldSpaceMb(1024), 560);
  assert.equal(computeSafeV8OldSpaceMb(2560), 1536);

  // 5. resolveEffectiveLocalMaxSessions defaults to 50 and clamps overrides to 1..50
  assert.equal(resolveEffectiveLocalMaxSessions('auto', heroku1Gb), 50);
  assert.equal(resolveEffectiveLocalMaxSessions('auto', vps16Gb), 50);
  assert.equal(resolveEffectiveLocalMaxSessions('250', heroku1Gb), 50);
  assert.equal(resolveEffectiveLocalMaxSessions('30', heroku1Gb), 30);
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
  assert.equal(
    resolveEffectiveClusterWorkerUrls(undefined, 'https://node2.herokuapp.com'),
    'https://node2.herokuapp.com'
  );
  assert.equal(
    resolveEffectiveClusterWorkerUrls('', 'https://old-node.hf.space'),
    ''
  );
  assert.equal(
    resolveEffectiveClusterWorkerUrls('https://new-heroku-worker.herokuapp.com', 'https://old-node.hf.space'),
    'https://new-heroku-worker.herokuapp.com'
  );
});

test('selectClusterNodeForPairing strictly picks server with FEWEST paired numbers in Auto mode and returns full when all 50/50', () => {
  const remoteWorkers: ClusterWorkerNodeStatus[] = [
    {
      id: 'worker-2',
      name: 'Node 2 (Heroku)',
      url: 'https://worker2.herokuapp.com',
      isLocal: false,
      online: true,
      latencyMs: 42,
      activeSessions: 14,
      maxSessions: 50,
      memoryUsageMb: 280,
      detectedRamMb: 1024,
      provider: 'Heroku',
      loadRatio: 14 / 50,
      lastCheckedAt: Date.now(),
    },
    {
      id: 'worker-3',
      name: 'Node 3 (Heroku)',
      url: 'https://worker3.herokuapp.com',
      isLocal: false,
      online: true,
      latencyMs: 38,
      activeSessions: 3,
      maxSessions: 50,
      memoryUsageMb: 180,
      detectedRamMb: 1024,
      provider: 'Heroku',
      loadRatio: 3 / 50,
      lastCheckedAt: Date.now(),
    },
  ];

  // 1. Auto picks Server 3 (3/50) over Server 1 (10/50) and Server 2 (14/50)
  const leastPaired = selectClusterNodeForPairing({
    phone: '923009998877',
    strategy: 'least_loaded',
    localNode: {
      activeSessions: 10,
      maxSessions: 50,
      memoryPressure: 'normal',
      hasPhonePairedLocally: false,
    },
    remoteWorkers,
  });
  assert.equal(leastPaired.target, 'remote');
  assert.equal(leastPaired.nodeId, '3');
  assert.equal(leastPaired.nodeName, 'Server 3');
  assert.equal(leastPaired.workerUrl, 'https://worker3.herokuapp.com');

  // 2. When Server 1 has fewest paired (2/50 vs 14/50 and 3/50), Auto picks Server 1
  const localFewest = selectClusterNodeForPairing({
    phone: '923009998877',
    strategy: 'least_loaded',
    localNode: {
      activeSessions: 2,
      maxSessions: 50,
      memoryPressure: 'normal',
      hasPhonePairedLocally: false,
    },
    remoteWorkers,
  });
  assert.equal(localFewest.target, 'local');
  assert.equal(localFewest.nodeId, '1');

  // 3. When Server 1 is FULL (50/50), Auto automatically routes to Server 3 (3/50)
  const localFullOverflow = selectClusterNodeForPairing({
    phone: '923004445566',
    strategy: 'fill_local_first',
    localNode: {
      activeSessions: 50,
      maxSessions: 50,
      memoryPressure: 'normal',
      hasPhonePairedLocally: false,
    },
    remoteWorkers,
  });
  assert.equal(localFullOverflow.target, 'remote');
  assert.equal(localFullOverflow.nodeId, '3');

  // 4. When ALL servers are FULL (50/50), Auto returns target === 'full'
  const allFull = selectClusterNodeForPairing({
    phone: '923004445566',
    strategy: 'least_loaded',
    localNode: {
      activeSessions: 50,
      maxSessions: 50,
      memoryPressure: 'normal',
      hasPhonePairedLocally: false,
    },
    remoteWorkers: remoteWorkers.map((w) => ({ ...w, activeSessions: 50, loadRatio: 1 })),
  });
  assert.equal(allFull.target, 'full');
});

test('resolveManualServerSelection routes directly to chosen free server and returns SERVER_FULL error if chosen server is 50/50', () => {
  const remoteWorkers: ClusterWorkerNodeStatus[] = [
    {
      id: 'worker-2',
      name: 'Node 2 (Heroku)',
      url: 'https://worker2.herokuapp.com',
      isLocal: false,
      online: true,
      latencyMs: 40,
      activeSessions: 50,
      maxSessions: 50,
      memoryUsageMb: 350,
      detectedRamMb: 1024,
      provider: 'Heroku',
      loadRatio: 1,
      lastCheckedAt: Date.now(),
    },
    {
      id: 'worker-3',
      name: 'Node 3 (Heroku)',
      url: 'https://worker3.herokuapp.com',
      isLocal: false,
      online: true,
      latencyMs: 35,
      activeSessions: 7,
      maxSessions: 50,
      memoryUsageMb: 200,
      detectedRamMb: 1024,
      provider: 'Heroku',
      loadRatio: 7 / 50,
      lastCheckedAt: Date.now(),
    },
    {
      id: 'worker-4',
      name: 'Node 4 (Offline)',
      url: 'https://worker4.herokuapp.com',
      isLocal: false,
      online: false,
      latencyMs: null,
      activeSessions: 0,
      maxSessions: 0,
      memoryUsageMb: null,
      detectedRamMb: null,
      provider: 'Offline',
      loadRatio: 1,
      lastCheckedAt: Date.now(),
    },
  ];

  // Selecting FULL Server 2 (50/50) -> explicit SERVER_FULL error
  const fullWorker = resolveManualServerSelection({
    requestedNodeId: '2',
    localNode: { activeSessions: 10, maxSessions: 50, hasPhonePairedLocally: false },
    remoteWorkers,
  });
  assert.equal(fullWorker.ok, false);
  if (!fullWorker.ok) assert.equal(fullWorker.code, 'SERVER_FULL');

  // Selecting FREE Server 3 (7/50) -> routes directly to Server 3
  const freeWorker = resolveManualServerSelection({
    requestedNodeId: '3',
    localNode: { activeSessions: 2, maxSessions: 50, hasPhonePairedLocally: false },
    remoteWorkers,
  });
  assert.equal(freeWorker.ok, true);
  if (freeWorker.ok) {
    assert.equal(freeWorker.target, 'remote');
    assert.equal(freeWorker.nodeId, '3');
    assert.equal(freeWorker.workerUrl, 'https://worker3.herokuapp.com');
  }

  // Selecting OFFLINE Server 4 -> explicit SERVER_OFFLINE error
  const offlineWorker = resolveManualServerSelection({
    requestedNodeId: '4',
    localNode: { activeSessions: 2, maxSessions: 50, hasPhonePairedLocally: false },
    remoteWorkers,
  });
  assert.equal(offlineWorker.ok, false);
  if (!offlineWorker.ok) assert.equal(offlineWorker.code, 'SERVER_OFFLINE');

  // Selecting FULL Primary Server 1 (50/50) for a NEW number -> SERVER_FULL error
  const fullPrimary = resolveManualServerSelection({
    requestedNodeId: '1',
    localNode: { activeSessions: 50, maxSessions: 50, hasPhonePairedLocally: false },
    remoteWorkers,
  });
  assert.equal(fullPrimary.ok, false);
  if (!fullPrimary.ok) assert.equal(fullPrimary.code, 'SERVER_FULL');

  // Selecting FULL Primary Server 1 for an ALREADY PAIRED phone -> allowed (re-uses own slot)
  const repairPrimary = resolveManualServerSelection({
    requestedNodeId: '1',
    localNode: { activeSessions: 50, maxSessions: 50, hasPhonePairedLocally: true },
    remoteWorkers,
  });
  assert.equal(repairPrimary.ok, true);
});

test('mergeClusterSessions combines Server 1 and remote workers cleanly without dropping paired numbers or errors', () => {
  const merged = mergeClusterSessions({
    localSessions: [
      {
        id: 'session-primary',
        phoneNumber: '923402748529',
        connectionStatus: 'open',
        botWorkerStatus: 'operational',
        connectedAt: 1000,
        lastActivityAt: 2000,
        processedMessagesCount: 15,
        executedCommandsCount: 4,
        sessionHealth: 'Optimal',
        userJid: '923402748529@s.whatsapp.net',
        isPrimary: true,
      },
    ],
    remoteResults: [
      {
        serverId: '2',
        serverName: 'Server 2',
        workerUrl: 'https://alimd-node2.herokuapp.com',
        online: true,
        activeCount: 1,
        sessions: [
          {
            id: 'account-923001112233',
            phoneNumber: '923001112233',
            connectionStatus: 'open',
            botWorkerStatus: 'operational',
            connectedAt: 3000,
            lastActivityAt: 4000,
            processedMessagesCount: 2,
            executedCommandsCount: 1,
            sessionHealth: 'Optimal',
            userJid: '923001112233@s.whatsapp.net',
            isPrimary: false,
          },
        ],
      },
      {
        serverId: '3',
        serverName: 'Server 3',
        workerUrl: 'https://alimd-node3.herokuapp.com',
        online: false,
        activeCount: 0,
        sessions: [],
        error: 'Auth mismatch (HTTP 401)',
      },
    ],
  });

  assert.equal(merged.sessions.length, 2);
  assert.equal(merged.activeCount, 2);
  assert.equal(merged.sessions[0].serverId, '1');
  assert.equal(merged.sessions[0].serverName, 'Server 1 (Primary)');
  assert.equal(merged.sessions[0].workerUrl, null);

  assert.equal(merged.sessions[1].id, 'worker-2-account-923001112233');
  assert.equal(merged.sessions[1].phoneNumber, '923001112233');
  assert.equal(merged.sessions[1].serverId, '2');
  assert.equal(merged.sessions[1].serverName, 'Server 2 (alimd-node2.herokuapp.com)');
  assert.equal(merged.sessions[1].workerUrl, 'https://alimd-node2.herokuapp.com');

  assert.equal(merged.workerErrors.length, 1);
  assert.equal(merged.workerErrors[0].serverId, '3');
  assert.match(merged.workerErrors[0].error, /Auth mismatch/);
});

test('partitionMainOwnerClusterSessions excludes Bot Creator tenant sessions from main-owner views and counts', () => {
  const merged = mergeClusterSessions({
    localSessions: [
      {
        id: 'session-primary',
        phoneNumber: '923402748529',
        connectionStatus: 'open',
        botWorkerStatus: 'operational',
        connectedAt: 1000,
        lastActivityAt: 2000,
        processedMessagesCount: 10,
        executedCommandsCount: 2,
        sessionHealth: 'Optimal',
        userJid: '923402748529@s.whatsapp.net',
        isPrimary: true,
      },
      {
        id: 'account-923007778899',
        phoneNumber: '923007778899',
        connectionStatus: 'open',
        botWorkerStatus: 'operational',
        connectedAt: 1500,
        lastActivityAt: 2500,
        processedMessagesCount: 4,
        executedCommandsCount: 1,
        sessionHealth: 'Optimal',
        userJid: '923007778899@s.whatsapp.net',
        isPrimary: false,
      },
    ],
    remoteResults: [
      {
        serverId: '2',
        serverName: 'Server 2',
        workerUrl: 'https://alimd-node2.herokuapp.com',
        online: true,
        activeCount: 2,
        sessions: [
          {
            id: 'account-923001112233',
            phoneNumber: '923001112233',
            connectionStatus: 'open',
            botWorkerStatus: 'operational',
            connectedAt: 3000,
            lastActivityAt: 4000,
            processedMessagesCount: 2,
            executedCommandsCount: 1,
            sessionHealth: 'Optimal',
            userJid: '923001112233@s.whatsapp.net',
            isPrimary: false,
          },
          {
            id: 'account-923009998877',
            phoneNumber: '923009998877',
            connectionStatus: 'connecting',
            botWorkerStatus: 'initializing',
            connectedAt: 3500,
            lastActivityAt: 4500,
            processedMessagesCount: 0,
            executedCommandsCount: 0,
            sessionHealth: 'Degraded',
            userJid: '923009998877@s.whatsapp.net',
            isPrimary: false,
          },
        ],
      },
    ],
  });

  const tenantSet = new Set(['923007778899', '923009998877']);
  const partitioned = partitionMainOwnerClusterSessions(merged.sessions, (p) => tenantSet.has(p));

  assert.equal(partitioned.tenantSessionsExcluded, 2);
  assert.equal(partitioned.mainSessions.length, 2);
  assert.equal(partitioned.mainActiveCount, 2);
  assert.deepEqual(
    partitioned.mainSessions.map((s) => s.phoneNumber),
    ['923402748529', '923001112233']
  );
});

test('createClusterAuthHeaders and verifyClusterRequestSignature enforce HMAC-SHA256, path/method binding, and replay window', () => {
  const secret = 'super-cluster-test-secret-2026';
  const headers = createClusterAuthHeaders('POST', '/api/cluster/sync', secret);
  assert.ok(headers['X-Cluster-Timestamp']);
  assert.ok(headers['X-Cluster-Signature']);

  // Valid check
  const valid = verifyClusterRequestSignature({
    timestampHeader: headers['X-Cluster-Timestamp'],
    signatureHeader: headers['X-Cluster-Signature'],
    method: 'POST',
    requestPath: '/api/cluster/sync?ignored=1',
    secrets: [secret],
  });
  assert.equal(valid, true);

  // Wrong method fails
  const wrongMethod = verifyClusterRequestSignature({
    timestampHeader: headers['X-Cluster-Timestamp'],
    signatureHeader: headers['X-Cluster-Signature'],
    method: 'GET',
    requestPath: '/api/cluster/sync',
    secrets: [secret],
  });
  assert.equal(wrongMethod, false);

  // Wrong secret fails
  const wrongSecret = verifyClusterRequestSignature({
    timestampHeader: headers['X-Cluster-Timestamp'],
    signatureHeader: headers['X-Cluster-Signature'],
    method: 'POST',
    requestPath: '/api/cluster/sync',
    secrets: ['different-secret'],
  });
  assert.equal(wrongSecret, false);

  // Expired timestamp fails
  const expired = verifyClusterRequestSignature({
    timestampHeader: headers['X-Cluster-Timestamp'],
    signatureHeader: headers['X-Cluster-Signature'],
    method: 'POST',
    requestPath: '/api/cluster/sync',
    secrets: [secret],
    nowMs: Number(headers['X-Cluster-Timestamp']) + 10 * 60 * 1000,
  });
  assert.equal(expired, false);
});

test('Worker pull sync fetches Primary commands via HMAC GET /api/cluster/sync, coalesces concurrent pulls, and skips unchanged hashes', async () => {
  let getSyncHits = 0;
  let forwardedPairBody: any = null;
  let currentHash = 'hash-v1';

  const server = http.createServer((req, res) => {
    const urlObj = new URL(req.url || '/', 'http://127.0.0.1');
    if (req.method === 'GET' && urlObj.pathname === '/api/cluster/sync') {
      getSyncHits++;
      const knownHash = urlObj.searchParams.get('knownHash');
      res.writeHead(200, { 'Content-Type': 'application/json' });
      if (knownHash && knownHash === currentHash) {
        res.end(
          JSON.stringify({
            success: true,
            upToDate: true,
            data: { version: 1, syncHash: currentHash },
          })
        );
        return;
      }
      res.end(
        JSON.stringify({
          success: true,
          upToDate: false,
          data: {
            version: 1,
            syncHash: currentHash,
            botSettings: { bot_name: 'PRIMARYSyncedBot', prefix: '!' },
            commandSnapshot: {
              customCommands: [{ name: 'myremotecmd', response: 'hello from primary' }],
              deletedBuiltInCommands: [],
              customCategories: [],
            },
            autoJoins: [],
          },
        })
      );
      return;
    }

    if (req.method === 'POST' && urlObj.pathname === '/api/pair') {
      let body = '';
      req.on('data', (chunk) => {
        body += chunk;
      });
      req.on('end', () => {
        forwardedPairBody = JSON.parse(body || '{}');
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: true, code: 'MRAL1V1P', expiresIn: 120 }));
      });
      return;
    }

    res.writeHead(404);
    res.end();
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${address.port}`;

  const appliedPayloads: any[] = [];
  clusterBalancer.setClusterSyncApplier((payload) => {
    appliedPayloads.push(payload);
    return { restoredCommands: payload?.commandSnapshot?.customCommands?.length || 0, syncHash: payload.syncHash };
  });

  try {
    // 1. Direct upToDate check when hash already matches
    const upToDateRes = await clusterBalancer.pullClusterSyncFromPrimary({
      primaryUrl: baseUrl,
      knownHash: 'hash-v1',
    });
    assert.equal(upToDateRes.ok, true);
    assert.equal(upToDateRes.upToDate, true);
    assert.equal(upToDateRes.syncHash, 'hash-v1');

    // 2. Concurrent ensureSyncedFromPrimary calls coalesce into a single HTTP pull & invoke applier once
    const hitsBeforeBurst = getSyncHits;
    const [r1, r2, r3] = await Promise.all([
      clusterBalancer.ensureSyncedFromPrimary({
        primaryUrl: baseUrl,
        knownHash: 'stale-hash',
        force: true,
        minIntervalMs: 0,
      }),
      clusterBalancer.ensureSyncedFromPrimary({
        primaryUrl: baseUrl,
        knownHash: 'stale-hash',
        force: true,
        minIntervalMs: 0,
      }),
      clusterBalancer.ensureSyncedFromPrimary({
        primaryUrl: baseUrl,
        knownHash: 'stale-hash',
        force: true,
        minIntervalMs: 0,
      }),
    ]);

    assert.equal(getSyncHits - hitsBeforeBurst, 1, 'Concurrent pulls should coalesce into 1 HTTP request');
    assert.equal(r1.applied, true);
    assert.equal(r2.applied, true);
    assert.equal(r3.applied, true);
    assert.equal(appliedPayloads.length, 1);
    assert.equal(appliedPayloads[0].primaryUrl, baseUrl);
    assert.equal(appliedPayloads[0].commandSnapshot.customCommands[0].name, 'myremotecmd');

    // 3. Forwarded pairing request passes primaryOrigin so worker learns Primary server URL
    const pairResult = await clusterBalancer.forwardPairingRequestToWorker({
      workerUrl: baseUrl,
      nodeName: 'Server 2',
      phone: '923001234567',
      customCode: 'MRAL1V1P',
      primaryOrigin: 'https://primary-hub.herokuapp.com/',
    });
    assert.equal(pairResult.code, 'MRAL1V1P');
    assert.equal(forwardedPairBody?.primaryOrigin, 'https://primary-hub.herokuapp.com');
    assert.equal(forwardedPairBody?.forwardedByCluster, true);
  } finally {
    clusterBalancer.setClusterSyncApplier(null);
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('Worker pull sync fetches Primary commands via HMAC GET /api/cluster/sync, coalesces concurrent pulls, and skips unchanged hashes', async () => {
  let getSyncHits = 0;
  let forwardedPairBody: any = null;
  let currentHash = 'hash-v1';

  const server = http.createServer((req, res) => {
    const urlObj = new URL(req.url || '/', 'http://127.0.0.1');
    if (req.method === 'GET' && urlObj.pathname === '/api/cluster/sync') {
      getSyncHits++;
      const knownHash = urlObj.searchParams.get('knownHash');
      res.writeHead(200, { 'Content-Type': 'application/json' });
      if (knownHash && knownHash === currentHash) {
        res.end(
          JSON.stringify({
            success: true,
            upToDate: true,
            data: { version: 1, syncHash: currentHash },
          })
        );
        return;
      }
      res.end(
        JSON.stringify({
          success: true,
          upToDate: false,
          data: {
            version: 1,
            syncHash: currentHash,
            botSettings: { bot_name: 'PRIMARYSyncedBot', prefix: '!' },
            commandSnapshot: {
              customCommands: [{ name: 'myremotecmd', response: 'hello from primary' }],
              deletedBuiltInCommands: [],
              customCategories: [],
            },
            autoJoins: [],
          },
        })
      );
      return;
    }

    if (req.method === 'POST' && urlObj.pathname === '/api/pair') {
      let body = '';
      req.on('data', (chunk) => {
        body += chunk;
      });
      req.on('end', () => {
        forwardedPairBody = JSON.parse(body || '{}');
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: true, code: 'MRAL1V1P', expiresIn: 120 }));
      });
      return;
    }

    res.writeHead(404);
    res.end();
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${address.port}`;

  const appliedPayloads: any[] = [];
  clusterBalancer.setClusterSyncApplier((payload) => {
    appliedPayloads.push(payload);
    return { restoredCommands: payload?.commandSnapshot?.customCommands?.length || 0, syncHash: payload.syncHash };
  });

  try {
    // 1. Direct upToDate check when hash already matches
    const upToDateRes = await clusterBalancer.pullClusterSyncFromPrimary({
      primaryUrl: baseUrl,
      knownHash: 'hash-v1',
    });
    assert.equal(upToDateRes.ok, true);
    assert.equal(upToDateRes.upToDate, true);
    assert.equal(upToDateRes.syncHash, 'hash-v1');

    // 2. Concurrent ensureSyncedFromPrimary calls coalesce into a single HTTP pull & invoke applier once
    const hitsBeforeBurst = getSyncHits;
    const [r1, r2, r3] = await Promise.all([
      clusterBalancer.ensureSyncedFromPrimary({
        primaryUrl: baseUrl,
        knownHash: 'stale-hash',
        force: true,
        minIntervalMs: 0,
      }),
      clusterBalancer.ensureSyncedFromPrimary({
        primaryUrl: baseUrl,
        knownHash: 'stale-hash',
        force: true,
        minIntervalMs: 0,
      }),
      clusterBalancer.ensureSyncedFromPrimary({
        primaryUrl: baseUrl,
        knownHash: 'stale-hash',
        force: true,
        minIntervalMs: 0,
      }),
    ]);

    assert.equal(getSyncHits - hitsBeforeBurst, 1, 'Concurrent pulls should coalesce into 1 HTTP request');
    assert.equal(r1.applied, true);
    assert.equal(r2.applied, true);
    assert.equal(r3.applied, true);
    assert.equal(appliedPayloads.length, 1);
    assert.equal(appliedPayloads[0].primaryUrl, baseUrl);
    assert.equal(appliedPayloads[0].commandSnapshot.customCommands[0].name, 'myremotecmd');

    // 3. Forwarded pairing request passes primaryOrigin so worker learns Primary server URL
    const pairResult = await clusterBalancer.forwardPairingRequestToWorker({
      workerUrl: baseUrl,
      nodeName: 'Server 2',
      phone: '923001234567',
      customCode: 'MRAL1V1P',
      primaryOrigin: 'https://primary-hub.herokuapp.com/',
    });
    assert.equal(pairResult.code, 'MRAL1V1P');
    assert.equal(forwardedPairBody?.primaryOrigin, 'https://primary-hub.herokuapp.com');
    assert.equal(forwardedPairBody?.forwardedByCluster, true);
  } finally {
    clusterBalancer.setClusterSyncApplier(null);
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('pullClusterSyncFromPrimary records clusterPeers & primaryUrl into knownPeerUrls', async () => {
  const server = http.createServer((req, res) => {
    const urlObj = new URL(req.url || '/', 'http://127.0.0.1');
    if (req.method === 'GET' && urlObj.pathname === '/api/cluster/sync') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          success: true,
          upToDate: false,
          data: {
            version: 1,
            syncHash: 'hash-peers-1',
            primaryUrl: 'https://primary-hub-test.herokuapp.com',
            clusterPeers: [
              'https://worker-a-test.herokuapp.com',
              'https://worker-b-test.herokuapp.com',
            ],
            botSettings: {},
            commandSnapshot: { customCommands: [], deletedBuiltInCommands: [], customCategories: [] },
            autoJoins: [],
          },
        })
      );
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    const pulled = await clusterBalancer.pullClusterSyncFromPrimary({
      primaryUrl: baseUrl,
    });
    assert.equal(pulled.ok, true);
    const known = clusterBalancer.getKnownPeerUrls();
    assert.ok(known.includes('https://primary-hub-test.herokuapp.com'));
    assert.ok(known.includes('https://worker-a-test.herokuapp.com'));
    assert.ok(known.includes('https://worker-b-test.herokuapp.com'));
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('fanOutChannelBoostToCluster relays through Primary using visitedOrigins without duplicate hits even when Worker knows multiple URLs', async () => {
  const primaryHits: any[] = [];
  const worker2Hits: any[] = [];
  const worker3Hits: any[] = [];

  const readJsonBody = (req: http.IncomingMessage): Promise<any> =>
    new Promise((resolve) => {
      let body = '';
      req.on('data', (c) => {
        body += c;
      });
      req.on('end', () => {
        try {
          resolve(JSON.parse(body || '{}'));
        } catch {
          resolve({});
        }
      });
    });

  let primaryUrl = '';
  let worker2Url = '';
  let worker3Url = '';

  const worker2Server = http.createServer(async (req, res) => {
    if (req.method === 'POST' && req.url === '/api/cluster/channel/boost') {
      const payload = await readJsonBody(req);
      worker2Hits.push(payload);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          success: true,
          data: {
            totalSessions: 4,
            reactedCount: 4,
            emojiBreakdown: { '🔥': 2, '❤️': 2 },
            errors: [],
            serversAttempted: 1,
            serversReached: 1,
            outdatedWorkers: 0,
          },
        })
      );
      return;
    }
    res.writeHead(404);
    res.end();
  });

  const worker3Server = http.createServer(async (req, res) => {
    if (req.method === 'POST' && req.url === '/api/cluster/channel/boost') {
      const payload = await readJsonBody(req);
      worker3Hits.push(payload);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          success: true,
          data: {
            totalSessions: 6,
            reactedCount: 6,
            emojiBreakdown: { '👑': 3, '⚡': 3 },
            errors: [],
            serversAttempted: 1,
            serversReached: 1,
            outdatedWorkers: 0,
          },
        })
      );
      return;
    }
    res.writeHead(404);
    res.end();
  });

  const primaryServer = http.createServer(async (req, res) => {
    if (req.method === 'POST' && req.url === '/api/cluster/channel/boost') {
      const payload = await readJsonBody(req);
      primaryHits.push(payload);

      // Simulate Primary /api/cluster/channel/boost relaying only to unvisited workers
      const relayed = payload.relayToCluster
        ? await clusterBalancer.fanOutChannelBoostToCluster({
            rawWorkerUrls: `${worker2Url}\n${worker3Url}`,
            primaryServerUrl: primaryUrl,
            selfOrigin: primaryUrl,
            excludeOrigin: payload.originUrl,
            visitedOrigins: payload.visitedOrigins,
            jid: payload.jid,
            serverId: payload.serverId,
            inviteCode: payload.inviteCode,
            emojis: payload.emojis,
            isRelayHop: true,
            timeoutMs: 8000,
          })
        : null;

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          success: true,
          data: {
            totalSessions: 5 + Number(relayed?.totalSessions || 0),
            reactedCount: 5 + Number(relayed?.reactedCount || 0),
            emojiBreakdown: {
              '🔥': 5,
              ...(relayed?.emojiBreakdown || {}),
            },
            errors: relayed?.errors || [],
            serversAttempted: 1 + Number(relayed?.serversAttempted || 0),
            serversReached: 1 + Number(relayed?.serversReached || 0),
            outdatedWorkers: Number(relayed?.outdatedWorkers || 0),
          },
        })
      );
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await Promise.all([
    new Promise<void>((r) => worker2Server.listen(0, '127.0.0.1', r)),
    new Promise<void>((r) => worker3Server.listen(0, '127.0.0.1', r)),
    new Promise<void>((r) => primaryServer.listen(0, '127.0.0.1', r)),
  ]);

  primaryUrl = `http://127.0.0.1:${(primaryServer.address() as any).port}`;
  worker2Url = `http://127.0.0.1:${(worker2Server.address() as any).port}`;
  worker3Url = `http://127.0.0.1:${(worker3Server.address() as any).port}`;

  // Clear knownPeerUrls side effects from previous test temporarily by ensuring self/visited skips them,
  // or clear via private field check? Wait: knownPeerUrls might have https://worker-a-test.herokuapp.com!
  // Let's make sure we snapshot & restore knownPeerUrls so test doesn't hit non-existent test URLs.
  const knownSet: Set<string> = (clusterBalancer as any).knownPeerUrls;
  const savedKnown = Array.from(knownSet);
  knownSet.clear();

  try {
    // Worker 1 knows BOTH primaryUrl and worker2Url (2 targets — previously broke peerUrls.length === 1!),
    // while worker3Url is only known to Primary.
    const boostRes = await clusterBalancer.fanOutChannelBoostToCluster({
      rawWorkerUrls: worker2Url,
      primaryServerUrl: primaryUrl,
      selfOrigin: 'http://127.0.0.1:59999',
      excludeOrigin: 'http://127.0.0.1:59999',
      jid: '120363409033956049@newsletter',
      serverId: '999',
      inviteCode: '0029Vb78kB48kyyJDcRGII1m',
      emojis: ['🔥', '❤️', '👑', '⚡'],
      minDelayMs: 0,
      maxDelayMs: 0,
    });

    assert.equal(primaryHits.length, 1, 'Primary must be called once');
    assert.equal(primaryHits[0].relayToCluster, true, 'Primary target must relay to remaining workers');
    assert.equal(worker2Hits.length, 1, 'Worker 2 must be called once (not duplicated by Primary relay)');
    assert.equal(worker3Hits.length, 1, 'Worker 3 must be reached via Primary relay');
    assert.equal(worker3Hits[0].inviteCode, '0029Vb78kB48kyyJDcRGII1m');
    assert.equal(worker3Hits[0].relayToCluster, false, 'Relay hop must not cause recursive fan-out');

    assert.equal(boostRes.totalSessions, 15);
    assert.equal(boostRes.reactedCount, 15);
    assert.equal(boostRes.serversAttempted, 3);
    assert.equal(boostRes.serversReached, 3);
    assert.equal(boostRes.outdatedWorkers, 0);
  } finally {
    knownSet.clear();
    for (const u of savedKnown) knownSet.add(u);
    await Promise.all([
      new Promise<void>((r) => primaryServer.close(() => r())),
      new Promise<void>((r) => worker2Server.close(() => r())),
      new Promise<void>((r) => worker3Server.close(() => r())),
    ]);
  }
});

test('fanOutChannelBoostToCluster excludes selfAliases and categorizes HTTP 401 auth mismatch vs HTTP 404 outdated worker', async () => {
  const err401Server = http.createServer((_req, res) => {
    res.writeHead(401, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Invalid cluster signature' }));
  });
  const err404Server = http.createServer((_req, res) => {
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Not found' }));
  });

  await Promise.all([
    new Promise<void>((r) => err401Server.listen(0, '127.0.0.1', r)),
    new Promise<void>((r) => err404Server.listen(0, '127.0.0.1', r)),
  ]);

  const url401 = `http://127.0.0.1:${(err401Server.address() as any).port}`;
  const url404 = `http://127.0.0.1:${(err404Server.address() as any).port}`;

  const knownSet: Set<string> = (clusterBalancer as any).knownPeerUrls;
  const savedKnown = Array.from(knownSet);
  knownSet.clear();

  try {
    // Also include selfAliases custom domain + heroku domain to verify they are excluded and never attempted
    const res = await clusterBalancer.fanOutChannelBoostToCluster({
      rawWorkerUrls: `${url401}\n${url404}\nhttps://alixbot.site\nhttps://aligillani-mdbot.herokuapp.com`,
      primaryServerUrl: 'https://alixbot.site',
      selfAliases: ['https://alixbot.site', 'https://aligillani-mdbot.herokuapp.com'],
      jid: '120363409033956049@newsletter',
      serverId: '101',
      emojis: ['🔥'],
      minDelayMs: 0,
      maxDelayMs: 0,
    });

    assert.equal(res.serversAttempted, 2, 'Self aliases must be skipped, leaving only the 2 peer servers');
    assert.equal(res.serversReached, 0);
    assert.equal(res.outdatedWorkers, 1);
    assert.equal(res.errors.length, 2);
    assert.ok(res.errors.some((e) => /Auth mismatch/i.test(e.error)));
    assert.ok(res.errors.some((e) => /latest code deploy/i.test(e.error)));
  } finally {
    knownSet.clear();
    for (const u of savedKnown) knownSet.add(u);
    await Promise.all([
      new Promise<void>((r) => err401Server.close(() => r())),
      new Promise<void>((r) => err404Server.close(() => r())),
    ]);
  }
});

test('fanOutAutoJoinRunToCluster replicates snapshot and executes auto-join across all cluster workers without duplicate relay hits', async () => {
  const worker2Hits: any[] = [];
  const worker3Hits: any[] = [];
  const err404Hits: number[] = [];

  const readJsonBody = (req: http.IncomingMessage): Promise<any> =>
    new Promise((resolve) => {
      let body = '';
      req.on('data', (c) => {
        body += c;
      });
      req.on('end', () => {
        try {
          resolve(JSON.parse(body || '{}'));
        } catch {
          resolve({});
        }
      });
    });

  const worker2Server = http.createServer(async (req, res) => {
    if (req.method === 'POST' && req.url === '/api/cluster/auto-joins/run') {
      const payload = await readJsonBody(req);
      worker2Hits.push(payload);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          success: true,
          data: {
            followedChannels: 3,
            joinedGroups: 2,
            failed: 0,
            serversAttempted: 1,
            serversReached: 1,
            outdatedWorkers: 0,
            errors: [],
          },
        })
      );
      return;
    }
    res.writeHead(404);
    res.end();
  });

  const worker3Server = http.createServer(async (req, res) => {
    if (req.method === 'POST' && req.url === '/api/cluster/auto-joins/run') {
      const payload = await readJsonBody(req);
      worker3Hits.push(payload);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          success: true,
          data: {
            followedChannels: 4,
            joinedGroups: 1,
            failed: 0,
            serversAttempted: 1,
            serversReached: 1,
            outdatedWorkers: 0,
            errors: [],
          },
        })
      );
      return;
    }
    res.writeHead(404);
    res.end();
  });

  const outdatedServer = http.createServer((_req, res) => {
    err404Hits.push(1);
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Not found' }));
  });

  await Promise.all([
    new Promise<void>((r) => worker2Server.listen(0, '127.0.0.1', r)),
    new Promise<void>((r) => worker3Server.listen(0, '127.0.0.1', r)),
    new Promise<void>((r) => outdatedServer.listen(0, '127.0.0.1', r)),
  ]);

  const worker2Url = `http://127.0.0.1:${(worker2Server.address() as any).port}`;
  const worker3Url = `http://127.0.0.1:${(worker3Server.address() as any).port}`;
  const outdatedUrl = `http://127.0.0.1:${(outdatedServer.address() as any).port}`;

  const knownSet: Set<string> = (clusterBalancer as any).knownPeerUrls;
  const savedKnown = Array.from(knownSet);
  knownSet.clear();

  try {
    const syncSnap = {
      version: 1,
      syncHash: 'aj-fanout-v1',
      primaryUrl: 'https://primary-main.herokuapp.com',
      autoJoins: [
        {
          type: 'channel',
          original_link: 'https://whatsapp.com/channel/0029Vb78kB48kyyJDcRGII1m',
          enabled: 1,
        },
      ],
    };

    const res = await clusterBalancer.fanOutAutoJoinRunToCluster({
      rawWorkerUrls: `${worker2Url}\n${worker3Url}\n${outdatedUrl}`,
      primaryServerUrl: 'https://primary-main.herokuapp.com',
      selfOrigin: 'https://primary-main.herokuapp.com',
      selfAliases: ['https://primary-main.herokuapp.com'],
      visitedOrigins: [worker2Url],
      item: {
        type: 'channel',
        original_link: 'https://whatsapp.com/channel/0029Vb78kB48kyyJDcRGII1m',
        invite_code: '0029Vb78kB48kyyJDcRGII1m',
        title: 'Official Channel',
        enabled: 1,
      },
      syncSnapshot: syncSnap,
    });

    assert.equal(worker2Hits.length, 0, 'Already-visited origin must be skipped');
    assert.equal(worker3Hits.length, 1, 'Worker 3 must receive auto-join execution');
    assert.equal(worker3Hits[0].item?.invite_code, '0029Vb78kB48kyyJDcRGII1m');
    assert.equal(worker3Hits[0].syncSnapshot?.syncHash, 'aj-fanout-v1');
    assert.equal(err404Hits.length, 1);

    assert.equal(res.followedChannels, 4);
    assert.equal(res.joinedGroups, 1);
    assert.equal(res.serversAttempted, 2);
    assert.equal(res.serversReached, 1);
    assert.equal(res.outdatedWorkers, 1);
    assert.equal(res.errors.length, 1);
    assert.ok(/latest code deploy/i.test(res.errors[0].error));
  } finally {
    knownSet.clear();
    for (const u of savedKnown) knownSet.add(u);
    await Promise.all([
      new Promise<void>((r) => worker2Server.close(() => r())),
      new Promise<void>((r) => worker3Server.close(() => r())),
      new Promise<void>((r) => outdatedServer.close(() => r())),
    ]);
  }
});

test('ensureWorkerSyncedBestEffort ignores stale workerCache inSync flags older than 15s and pushes fresh sync', async () => {
  let syncPosts = 0;
  const workerServer = http.createServer((req, res) => {
    if (req.method === 'POST' && req.url === '/api/cluster/sync') {
      syncPosts++;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: true, data: { syncHash: 'local-hash-1' } }));
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise<void>((r) => workerServer.listen(0, '127.0.0.1', r));
  const workerUrl = `http://127.0.0.1:${(workerServer.address() as any).port}`;

  const cacheMap: Map<string, any> = (clusterBalancer as any).workerCache;
  const cacheKey = workerUrl.toLowerCase();
  const prevCache = cacheMap.get(cacheKey);
  const prevProvider = (clusterBalancer as any).syncSnapshotProvider;

  try {
    clusterBalancer.setSyncSnapshotProvider(() => ({
      version: 1,
      updatedAt: Date.now(),
      syncHash: 'local-hash-1',
      botSettings: {},
      commandSnapshot: { customCommands: [], deletedBuiltInCommands: [], customCategories: [] },
      autoJoins: [],
    }));

    // Seed stale cached entry (20 seconds old, inSync=true)
    cacheMap.set(cacheKey, {
      nodeId: '2',
      name: 'Server 2',
      url: workerUrl,
      online: true,
      activeSessions: 0,
      maxSessions: 50,
      registeredSessions: 0,
      inSync: true,
      syncHash: 'local-hash-1',
      lastCheckedAt: Date.now() - 20_000,
    });

    await clusterBalancer.ensureWorkerSyncedBestEffort(workerUrl, 0);
    assert.equal(syncPosts, 1, 'Stale cached inSync entry (>15s) must trigger a fresh POST /api/cluster/sync');

    // Immediately calling again within 15s should use fresh cache without extra POST
    await clusterBalancer.ensureWorkerSyncedBestEffort(workerUrl, 0);
    assert.equal(syncPosts, 1, 'Freshly synced entry (<15s) should avoid redundant POST');
  } finally {
    (clusterBalancer as any).syncSnapshotProvider = prevProvider;
    if (prevCache !== undefined) cacheMap.set(cacheKey, prevCache);
    else cacheMap.delete(cacheKey);
    await new Promise<void>((r) => workerServer.close(() => r()));
  }
});

test('forwardSenderBroadcastToWorker falls back to /api/cluster/socket-call when worker returns 404 for /api/cluster/sender-broadcast', async () => {
  const socketCalls: any[] = [];
  const workerServer = http.createServer((req, res) => {
    const urlObj = new URL(req.url || '/', 'http://127.0.0.1');
    let body = '';
    req.on('data', (c) => {
      body += c;
    });
    req.on('end', () => {
      const parsed = body ? JSON.parse(body) : {};
      if (req.method === 'POST' && urlObj.pathname === '/api/cluster/sender-broadcast') {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: false, error: 'Not found' }));
        return;
      }
      if (req.method === 'POST' && urlObj.pathname === '/api/cluster/socket-call') {
        socketCalls.push(parsed);
        if (parsed.phoneNumber !== '923001112233') {
          res.writeHead(404, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ success: false, code: 'SESSION_NOT_LOCAL', error: 'Not local' }));
          return;
        }
        if (parsed.method === 'onWhatsApp') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              success: true,
              data: [{ exists: true, jid: '923402748529@s.whatsapp.net' }],
            })
          );
          return;
        }
        if (parsed.method === 'sendMessage') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              success: true,
              data: { key: { id: 'msg-rpc-123' } },
            })
          );
          return;
        }
      }
      res.writeHead(404);
      res.end();
    });
  });

  await new Promise<void>((resolve) => workerServer.listen(0, '127.0.0.1', () => resolve()));
  const addr = workerServer.address() as { port: number };
  const workerUrl = `http://127.0.0.1:${addr.port}`;

  try {
    const out = await clusterBalancer.forwardSenderBroadcastToWorker({
      workerUrl,
      workerName: 'Server 2',
      senderPhones: ['923001112233', '923114445566'],
      targetPhones: ['923402748529'],
      message: 'Hello via RPC fallback!',
    });

    assert.equal(out.ok, true);
    assert.deepEqual(out.handledSenders, ['923001112233']);
    assert.equal(out.deliveries.length, 1);
    assert.equal(out.deliveries[0].ok, true);
    assert.equal(out.deliveries[0].targetJid, '923402748529@s.whatsapp.net');
    assert.equal(out.deliveries[0].messageId, 'msg-rpc-123');
    assert.ok(socketCalls.some((c) => c.method === 'sendMessage' && c.args[0] === '923402748529@s.whatsapp.net'));
  } finally {
    await new Promise<void>((r) => workerServer.close(() => r()));
  }
});

test('sendBroadcastFromSelectedSessions dispatches from @lid secondary session to external non-connected target', async () => {
  const { whatsappService } = await import('./whatsapp.ts');
  const secMap: Map<string, any> = (whatsappService as any).secondarySessions;
  const sentCalls: Array<{ jid: string; payload: any }> = [];
  const fakePhone = '923007778899';

  secMap.set(fakePhone, {
    dir: '/tmp/fake-sec',
    sock: {
      ws: { readyState: 1, isOpen: true },
      user: { id: '123456789012345@lid', name: 'Test LID User' },
      authState: {
        creds: {
          me: { id: '123456789012345@lid', name: 'Test LID User' },
          registered: true,
        },
      },
      onWhatsApp: async () => [],
      sendMessage: async (jid: string, payload: any) => {
        sentCalls.push({ jid, payload });
        return { key: { id: 'sent-lid-001' } };
      },
    },
  });

  try {
    const res = await whatsappService.sendBroadcastFromSelectedSessions(
      [fakePhone],
      ['923402748529'],
      'Direct message to unconnected target'
    );
    assert.deepEqual(res.handledSenders, [fakePhone]);
    assert.deepEqual(res.missingSenders, []);
    assert.equal(res.deliveries.length, 1);
    assert.equal(res.deliveries[0].ok, true);
    assert.equal(sentCalls.length, 1);
    assert.equal(sentCalls[0].jid, '923402748529@s.whatsapp.net');
    assert.equal(sentCalls[0].payload.text, 'Direct message to unconnected target');
  } finally {
    secMap.delete(fakePhone);
  }
});

test('sendBroadcastFromSelectedSessions unblocks, sends, blocks target, then deletes chat by default', async () => {
  const { whatsappService } = await import('./whatsapp.ts');
  const secMap: Map<string, any> = (whatsappService as any).secondarySessions;
  const events: string[] = [];
  const chatMods: any[] = [];
  const fakePhone = '923005556677';

  secMap.set(fakePhone, {
    dir: '/tmp/fake-sec-unblock',
    sock: {
      ws: { readyState: 1, isOpen: true },
      user: { id: `${fakePhone}@s.whatsapp.net`, name: 'Sender With Block' },
      authState: {
        creds: {
          me: { id: `${fakePhone}@s.whatsapp.net`, name: 'Sender With Block' },
          registered: true,
        },
      },
      fetchBlocklist: async () => {
        events.push('fetchBlocklist');
        return ['923402748529@s.whatsapp.net'];
      },
      onWhatsApp: async () => [{ exists: true, jid: '923402748529@s.whatsapp.net' }],
      updateBlockStatus: async (jid: string, action: string) => {
        events.push(`updateBlockStatus:${jid}:${action}`);
      },
      chatModify: async (mod: any, jid: string) => {
        events.push(`chatModify:${jid}:delete=${Boolean(mod?.delete)}`);
        chatMods.push({ mod, jid });
      },
      sendMessage: async (jid: string, payload: any) => {
        events.push(`sendMessage:${jid}:${payload.text}`);
        return { key: { id: 'sent-after-unblock-1', remoteJid: jid, fromMe: true }, messageTimestamp: 1765810000 };
      },
    },
  });

  try {
    const res = await whatsappService.sendBroadcastFromSelectedSessions(
      [fakePhone],
      ['923402748529'],
      'Unblocked first!'
    );
    assert.equal(res.deliveries.length, 1);
    assert.equal(res.deliveries[0].ok, true);
    assert.equal(res.deliveries[0].unblocked, true);
    assert.equal(res.deliveries[0].blockedAfterSend, true);
    assert.equal(res.deliveries[0].chatDeletedAfterSend, true);
    assert.deepEqual(events, [
      'fetchBlocklist',
      'updateBlockStatus:923402748529@s.whatsapp.net:unblock',
      'sendMessage:923402748529@s.whatsapp.net:Unblocked first!',
      'updateBlockStatus:923402748529@s.whatsapp.net:block',
      'chatModify:923402748529@s.whatsapp.net:delete=true',
    ]);
    assert.equal(chatMods.length, 1);
    assert.equal(chatMods[0].mod.lastMessages[0].key.id, 'sent-after-unblock-1');
    assert.equal(chatMods[0].mod.lastMessages[0].messageTimestamp, 1765810000);
  } finally {
    secMap.delete(fakePhone);
  }
});

test('forwardSenderBroadcastToWorker RPC fallback unblocks, sends, blocks target, then deletes chat', async () => {
  const events: string[] = [];
  const workerServer = http.createServer((req, res) => {
    const urlObj = new URL(req.url || '/', 'http://127.0.0.1');
    let body = '';
    req.on('data', (c) => {
      body += c;
    });
    req.on('end', () => {
      const parsed = body ? JSON.parse(body) : {};
      if (req.method === 'POST' && urlObj.pathname === '/api/cluster/sender-broadcast') {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: false }));
        return;
      }
      if (req.method === 'POST' && urlObj.pathname === '/api/cluster/socket-call') {
        events.push(parsed.method);
        if (parsed.method === 'fetchBlocklist') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ success: true, data: ['923402748529@s.whatsapp.net'] }));
          return;
        }
        if (parsed.method === 'onWhatsApp') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              success: true,
              data: [{ exists: true, jid: '923402748529@s.whatsapp.net' }],
            })
          );
          return;
        }
        if (parsed.method === 'updateBlockStatus') {
          events.push(`blockStatus:${parsed.args[0]}:${parsed.args[1]}`);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ success: true, data: null }));
          return;
        }
        if (parsed.method === 'chatModify') {
          events.push(`chatDelete:${parsed.args[1]}:${Boolean(parsed.args[0]?.delete)}`);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ success: true, data: null }));
          return;
        }
        if (parsed.method === 'sendMessage') {
          events.push(`send:${parsed.args[0]}`);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              success: true,
              data: {
                key: { id: 'rpc-unblock-msg', remoteJid: '923402748529@s.whatsapp.net', fromMe: true },
                messageTimestamp: 1765810123,
              },
            })
          );
          return;
        }
      }
      res.writeHead(404);
      res.end();
    });
  });

  await new Promise<void>((resolve) => workerServer.listen(0, '127.0.0.1', () => resolve()));
  const addr = workerServer.address() as { port: number };
  const workerUrl = `http://127.0.0.1:${addr.port}`;

  try {
    const out = await clusterBalancer.forwardSenderBroadcastToWorker({
      workerUrl,
      workerName: 'Server 2',
      senderPhones: ['923001112233'],
      targetPhones: ['923402748529'],
      message: 'Hello after RPC unblock',
    });

    assert.equal(out.ok, true);
    assert.equal(out.deliveries.length, 1);
    assert.equal(out.deliveries[0].ok, true);
    assert.equal(out.deliveries[0].unblocked, true);
    assert.equal(out.deliveries[0].blockedAfterSend, true);
    assert.equal(out.deliveries[0].chatDeletedAfterSend, true);
    const unblockIdx = events.indexOf('blockStatus:923402748529@s.whatsapp.net:unblock');
    const sendIdx = events.indexOf('send:923402748529@s.whatsapp.net');
    const blockIdx = events.indexOf('blockStatus:923402748529@s.whatsapp.net:block');
    const delIdx = events.indexOf('chatDelete:923402748529@s.whatsapp.net:true');
    assert.ok(unblockIdx >= 0 && sendIdx > unblockIdx && blockIdx > sendIdx && delIdx > blockIdx);
  } finally {
    await new Promise<void>((r) => workerServer.close(() => r()));
  }
});

test('sendBroadcastFromSelectedSessions resolves @lid in Baileys v7 blocklist via lidMapping.getLIDForPN, unblocks, sends, blocks, then deletes PN & LID chats', async () => {
  const { whatsappService } = await import('./whatsapp.ts');
  const secMap = (whatsappService as any).secondarySessions as Map<string, any>;
  const fakePhone = '923008881122';
  const events: string[] = [];

  const mockSock: any = {
    user: { id: `${fakePhone}:1@s.whatsapp.net` },
    authState: { creds: { me: { id: `${fakePhone}:1@s.whatsapp.net` } } },
    ws: { readyState: 1, isOpen: true },
    fetchBlocklist: async () => {
      events.push('fetchBlocklist');
      return ['18492837192837@lid'];
    },
    // Real Baileys v7 onWhatsApp omits .lid
    onWhatsApp: async (num: string) => [{ exists: true, jid: `${num}@s.whatsapp.net` }],
    signalRepository: {
      lidMapping: {
        getLIDForPN: async (pn: string) => {
          events.push(`getLIDForPN:${pn}`);
          return pn.startsWith('923402748529@') ? '18492837192837:0@lid' : null;
        },
        getPNsForLIDs: async () => null,
        storeLIDPNMappings: async (pairs: any[]) => {
          events.push(`storeLIDPNMappings:${pairs.map((p) => `${p.pn}->${p.lid}`).join(',')}`);
        },
      },
    },
    updateBlockStatus: async (jid: string, action: string) => {
      events.push(`updateBlockStatus:${jid}:${action}`);
    },
    chatModify: async (mod: any, jid: string) => {
      events.push(`chatModify:${jid}:delete=${Boolean(mod?.delete)}`);
    },
    sendMessage: async (jid: string, payload: any) => {
      events.push(`sendMessage:${jid}:${payload.text}`);
      return { key: { id: 'msg-lid-unblock-1', remoteJid: jid, fromMe: true }, messageTimestamp: 1765810200 };
    },
  };

  secMap.set(fakePhone, { sock: mockSock, connected: true });
  try {
    const out = await whatsappService.sendBroadcastFromSelectedSessions(
      [fakePhone],
      ['+923402748529'],
      'Unblocked via LID lookup!'
    );

    assert.deepEqual(out.handledSenders, [fakePhone]);
    assert.equal(out.deliveries.length, 1);
    assert.equal(out.deliveries[0].ok, true);
    assert.equal(out.deliveries[0].unblocked, true);
    assert.equal(out.deliveries[0].blockedAfterSend, true);
    assert.equal(out.deliveries[0].chatDeletedAfterSend, true);
    const unblockIdx = events.indexOf('updateBlockStatus:18492837192837@lid:unblock');
    const sendIdx = events.indexOf('sendMessage:923402748529@s.whatsapp.net:Unblocked via LID lookup!');
    const blockIdx = events.indexOf('updateBlockStatus:923402748529@s.whatsapp.net:block');
    const delPnIdx = events.indexOf('chatModify:923402748529@s.whatsapp.net:delete=true');
    const delLidIdx = events.indexOf('chatModify:18492837192837@lid:delete=true');
    assert.ok(unblockIdx >= 0 && sendIdx > unblockIdx && blockIdx > sendIdx);
    assert.ok(delPnIdx > blockIdx && delLidIdx > blockIdx);
    assert.ok(events.includes('storeLIDPNMappings:923402748529@s.whatsapp.net->18492837192837:0@lid'));
  } finally {
    secMap.delete(fakePhone);
  }
});

test('sendBroadcastFromSelectedSessions falls back to reverse getPNsForLIDs and raw USync <lid> when getLIDForPN returns null', async () => {
  const { whatsappService } = await import('./whatsapp.ts');
  const secMap = (whatsappService as any).secondarySessions as Map<string, any>;
  const fakePhone = '923008883344';
  const events: string[] = [];

  // Case A: getPNsForLIDs resolves reverse mapping
  const sockReverse: any = {
    user: { id: `${fakePhone}:1@s.whatsapp.net` },
    authState: { creds: { me: { id: `${fakePhone}:1@s.whatsapp.net` } } },
    ws: { readyState: 1, isOpen: true },
    fetchBlocklist: async () => ['998877665544@lid'],
    onWhatsApp: async (num: string) => [{ exists: true, jid: `${num}@s.whatsapp.net` }],
    signalRepository: {
      lidMapping: {
        getLIDForPN: async () => null,
        getPNsForLIDs: async () => [{ lid: '998877665544@lid', pn: '923402748529:0@s.whatsapp.net' }],
      },
    },
    updateBlockStatus: async (jid: string, action: string) => {
      events.push(`rev:${jid}:${action}`);
    },
    chatModify: async (mod: any, jid: string) => {
      events.push(`rev-del:${jid}:${Boolean(mod?.delete)}`);
    },
    sendMessage: async (jid: string) => {
      events.push(`rev-send:${jid}`);
      return { key: { id: 'msg-rev-1', remoteJid: jid, fromMe: true } };
    },
  };

  secMap.set(fakePhone, { sock: sockReverse, connected: true });
  try {
    const out = await whatsappService.sendBroadcastFromSelectedSessions([fakePhone], ['+923402748529'], 'Hi A');
    assert.equal(out.deliveries[0].unblocked, true);
    assert.equal(out.deliveries[0].blockedAfterSend, true);
    assert.equal(out.deliveries[0].chatDeletedAfterSend, true);
    assert.deepEqual(events, [
      'rev:998877665544@lid:unblock',
      'rev-send:923402748529@s.whatsapp.net',
      'rev:923402748529@s.whatsapp.net:block',
      'rev-del:923402748529@s.whatsapp.net:true',
      'rev-del:998877665544@lid:true',
    ]);
  } finally {
    secMap.delete(fakePhone);
  }

  // Case B: getLIDForPN & getPNsForLIDs return null, raw USync <contact>+<lid> resolves LID
  const fakePhone2 = '923008885566';
  const eventsB: string[] = [];
  const sockUsync: any = {
    user: { id: `${fakePhone2}:1@s.whatsapp.net` },
    authState: { creds: { me: { id: `${fakePhone2}:1@s.whatsapp.net` } } },
    ws: { readyState: 1, isOpen: true },
    fetchBlocklist: async () => ['554433221100@lid'],
    onWhatsApp: async (num: string) => [{ exists: true, jid: `${num}@s.whatsapp.net` }],
    signalRepository: {
      lidMapping: {
        getLIDForPN: async () => null,
        getPNsForLIDs: async () => null,
      },
    },
    query: async (stanza: any) => {
      eventsB.push(`query:${stanza?.attrs?.xmlns}`);
      return {
        tag: 'iq',
        attrs: { type: 'result' },
        content: [
          {
            tag: 'usync',
            attrs: {},
            content: [
              {
                tag: 'list',
                attrs: {},
                content: [
                  {
                    tag: 'user',
                    attrs: { jid: '923402748529@s.whatsapp.net' },
                    content: [{ tag: 'lid', attrs: { val: '554433221100@lid' } }],
                  },
                ],
              },
            ],
          },
        ],
      };
    },
    updateBlockStatus: async (jid: string, action: string) => {
      eventsB.push(`usync-block:${jid}:${action}`);
    },
    chatModify: async (mod: any, jid: string) => {
      eventsB.push(`usync-del:${jid}:${Boolean(mod?.delete)}`);
    },
    sendMessage: async (jid: string) => {
      eventsB.push(`usync-send:${jid}`);
      return { key: { id: 'msg-usync-1', remoteJid: jid, fromMe: true } };
    },
  };

  secMap.set(fakePhone2, { sock: sockUsync, connected: true });
  try {
    const outB = await whatsappService.sendBroadcastFromSelectedSessions([fakePhone2], ['+923402748529'], 'Hi B');
    assert.equal(outB.deliveries[0].unblocked, true);
    assert.equal(outB.deliveries[0].reportedBeforeBlock, true);
    assert.equal(outB.deliveries[0].blockedAfterSend, true);
    assert.equal(outB.deliveries[0].chatDeletedAfterSend, true);
    assert.deepEqual(eventsB, [
      'query:usync',
      'usync-block:554433221100@lid:unblock',
      'usync-send:923402748529@s.whatsapp.net',
      'query:w:spam',
      'usync-block:923402748529@s.whatsapp.net:block',
      'usync-del:923402748529@s.whatsapp.net:true',
      'usync-del:554433221100@lid:true',
    ]);
  } finally {
    secMap.delete(fakePhone2);
  }
});

test('forwardSenderBroadcastToWorker RPC fallback unblocks when worker blocklist only contains @lid entries then blocks and deletes chat', async () => {
  let blocklist = ['18492837192837@lid'];
  const events: string[] = [];
  const workerServer = http.createServer((req, res) => {
    const urlObj = new URL(req.url || '/', 'http://127.0.0.1');
    let body = '';
    req.on('data', (c) => {
      body += c;
    });
    req.on('end', () => {
      const parsed = body ? JSON.parse(body) : {};
      if (req.method === 'POST' && urlObj.pathname === '/api/cluster/sender-broadcast') {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: false }));
        return;
      }
      if (req.method === 'POST' && urlObj.pathname === '/api/cluster/socket-call') {
        events.push(parsed.method);
        if (parsed.method === 'fetchBlocklist') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ success: true, data: blocklist }));
          return;
        }
        if (parsed.method === 'onWhatsApp') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              success: true,
              data: [{ exists: true, jid: '923402748529@s.whatsapp.net' }],
            })
          );
          return;
        }
        if (parsed.method === 'updateBlockStatus') {
          events.push(`blockStatus:${parsed.args[0]}:${parsed.args[1]}`);
          if (parsed.args[1] === 'unblock') {
            blocklist = [];
          } else if (parsed.args[1] === 'block') {
            blocklist = ['18492837192837@lid'];
          }
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ success: true, data: null }));
          return;
        }
        if (parsed.method === 'chatModify') {
          events.push(`chatDelete:${parsed.args[1]}:${Boolean(parsed.args[0]?.delete)}`);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ success: true, data: null }));
          return;
        }
        if (parsed.method === 'sendMessage') {
          events.push(`send:${parsed.args[0]}`);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              success: true,
              data: { key: { id: 'rpc-lid-unblock-msg', remoteJid: '923402748529@s.whatsapp.net', fromMe: true } },
            })
          );
          return;
        }
      }
      res.writeHead(404);
      res.end();
    });
  });

  await new Promise<void>((resolve) => workerServer.listen(0, '127.0.0.1', () => resolve()));
  const addr = workerServer.address() as { port: number };
  const workerUrl = `http://127.0.0.1:${addr.port}`;

  try {
    const out = await clusterBalancer.forwardSenderBroadcastToWorker({
      workerUrl,
      workerName: 'Server 2',
      senderPhones: ['923001112233'],
      targetPhones: ['923402748529'],
      message: 'Hello after RPC LID unblock',
    });

    assert.equal(out.ok, true);
    assert.equal(out.deliveries.length, 1);
    assert.equal(out.deliveries[0].ok, true);
    assert.equal(out.deliveries[0].unblocked, true);
    assert.equal(out.deliveries[0].blockedAfterSend, true);
    assert.equal(out.deliveries[0].chatDeletedAfterSend, true);
    const unblockIdx = events.indexOf('blockStatus:923402748529@s.whatsapp.net:unblock');
    const sendIdx = events.indexOf('send:923402748529@s.whatsapp.net');
    const blockIdx = events.indexOf('blockStatus:923402748529@s.whatsapp.net:block');
    const delIdx = events.indexOf('chatDelete:923402748529@s.whatsapp.net:true');
    assert.ok(unblockIdx >= 0 && sendIdx > unblockIdx && blockIdx > sendIdx && delIdx > blockIdx);
  } finally {
    await new Promise<void>((r) => workerServer.close(() => r()));
  }
});

test('sendBroadcastFromSelectedSessions respects blockAfterSend/deleteChatAfterSend false options and skips both on send failure', async () => {
  const { whatsappService } = await import('./whatsapp.ts');
  const secMap: Map<string, any> = (whatsappService as any).secondarySessions;
  const fakePhone = '923009990011';
  const events: string[] = [];
  let failSend = false;

  secMap.set(fakePhone, {
    dir: '/tmp/fake-sec-no-block',
    sock: {
      ws: { readyState: 1, isOpen: true },
      user: { id: `${fakePhone}@s.whatsapp.net`, name: 'Sender Skip Block' },
      authState: {
        creds: {
          me: { id: `${fakePhone}@s.whatsapp.net`, name: 'Sender Skip Block' },
          registered: true,
        },
      },
      fetchBlocklist: async () => ['923402748529@s.whatsapp.net'],
      onWhatsApp: async () => [{ exists: true, jid: '923402748529@s.whatsapp.net' }],
      updateBlockStatus: async (jid: string, action: string) => {
        events.push(`updateBlockStatus:${jid}:${action}`);
      },
      chatModify: async (mod: any, jid: string) => {
        events.push(`chatModify:${jid}:delete=${Boolean(mod?.delete)}`);
      },
      sendMessage: async (jid: string) => {
        events.push(`sendMessage:${jid}`);
        if (failSend) {
          throw new Error('Recipient unreachable');
        }
        return { key: { id: 'sent-skip-block', remoteJid: jid, fromMe: true } };
      },
    },
  });

  try {
    // 1) blockAfterSend: true (default), deleteChatAfterSend: false -> blocks target, does NOT delete chat
    const resNoDelete = await whatsappService.sendBroadcastFromSelectedSessions(
      [fakePhone],
      ['923402748529'],
      'Block only no delete',
      { deleteChatAfterSend: false }
    );
    assert.equal(resNoDelete.deliveries[0].ok, true);
    assert.equal(resNoDelete.deliveries[0].unblocked, true);
    assert.equal(resNoDelete.deliveries[0].blockedAfterSend, true);
    assert.equal(Boolean(resNoDelete.deliveries[0].chatDeletedAfterSend), false);
    assert.deepEqual(events, [
      'updateBlockStatus:923402748529@s.whatsapp.net:unblock',
      'sendMessage:923402748529@s.whatsapp.net',
      'updateBlockStatus:923402748529@s.whatsapp.net:block',
    ]);

    // 2) blockAfterSend: false, deleteChatAfterSend: false -> skips both post-send block and delete
    events.length = 0;
    const resNoBlockOrDelete = await whatsappService.sendBroadcastFromSelectedSessions(
      [fakePhone],
      ['923402748529'],
      'Stay unblocked',
      { blockAfterSend: false, deleteChatAfterSend: false }
    );
    assert.equal(resNoBlockOrDelete.deliveries[0].ok, true);
    assert.equal(resNoBlockOrDelete.deliveries[0].unblocked, true);
    assert.equal(Boolean(resNoBlockOrDelete.deliveries[0].blockedAfterSend), false);
    assert.equal(Boolean(resNoBlockOrDelete.deliveries[0].chatDeletedAfterSend), false);
    assert.deepEqual(events, [
      'updateBlockStatus:923402748529@s.whatsapp.net:unblock',
      'sendMessage:923402748529@s.whatsapp.net',
    ]);

    // 3) Both enabled by default, but sendMessage fails -> must NOT block target or delete chat
    events.length = 0;
    failSend = true;
    const resFailSend = await whatsappService.sendBroadcastFromSelectedSessions(
      [fakePhone],
      ['923402748529'],
      'Fail send'
    );
    assert.equal(resFailSend.deliveries[0].ok, false);
    assert.equal(resFailSend.deliveries[0].unblocked, true);
    assert.equal(Boolean(resFailSend.deliveries[0].blockedAfterSend), false);
    assert.equal(Boolean(resFailSend.deliveries[0].chatDeletedAfterSend), false);
    assert.deepEqual(events, [
      'updateBlockStatus:923402748529@s.whatsapp.net:unblock',
      'sendMessage:923402748529@s.whatsapp.net',
    ]);
  } finally {
    secMap.delete(fakePhone);
  }
});

test('forwardSenderBroadcastToWorker forwards blockAfterSend and deleteChatAfterSend flags to worker /api/cluster/sender-broadcast endpoint', async () => {
  const receivedPayloads: any[] = [];
  const workerServer = http.createServer((req, res) => {
    const urlObj = new URL(req.url || '/', 'http://127.0.0.1');
    let body = '';
    req.on('data', (c) => {
      body += c;
    });
    req.on('end', () => {
      if (req.method === 'POST' && urlObj.pathname === '/api/cluster/sender-broadcast') {
        const parsed = body ? JSON.parse(body) : {};
        receivedPayloads.push(parsed);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            success: true,
            data: {
              handledSenders: parsed.senderPhones,
              deliveries: [
                {
                  senderPhone: parsed.senderPhones[0],
                  targetPhone: parsed.targetPhones[0],
                  targetJid: `${parsed.targetPhones[0]}@s.whatsapp.net`,
                  ok: true,
                  blockedAfterSend: parsed.blockAfterSend !== false,
                  chatDeletedAfterSend: parsed.deleteChatAfterSend !== false,
                  serverName: 'Server 2',
                },
              ],
            },
          })
        );
        return;
      }
      res.writeHead(404);
      res.end();
    });
  });

  await new Promise<void>((resolve) => workerServer.listen(0, '127.0.0.1', () => resolve()));
  const addr = workerServer.address() as { port: number };
  const workerUrl = `http://127.0.0.1:${addr.port}`;

  try {
    const out = await clusterBalancer.forwardSenderBroadcastToWorker({
      workerUrl,
      workerName: 'Server 2',
      senderPhones: ['923001112233'],
      targetPhones: ['923402748529'],
      message: 'Forward block & delete flags',
      repeatCount: 3,
      reportAfterSend: true,
      blockAfterSend: true,
      deleteChatAfterSend: true,
    });
    assert.equal(out.ok, true);
    assert.equal(receivedPayloads.length, 1);
    assert.equal(receivedPayloads[0].repeatCount, 3);
    assert.equal(receivedPayloads[0].reportAfterSend, true);
    assert.equal(receivedPayloads[0].blockAfterSend, true);
    assert.equal(receivedPayloads[0].deleteChatAfterSend, true);
    assert.equal(out.deliveries[0].blockedAfterSend, true);
    assert.equal(out.deliveries[0].chatDeletedAfterSend, true);
  } finally {
    await new Promise<void>((r) => workerServer.close(() => r()));
  }
});

test('forwardSenderBroadcastToWorker RPC fallback sends message repeatCount times before blocking and deleting chat with last message id', async () => {
  const callLog: Array<{ method: string; args: any[] }> = [];
  let sendSeq = 0;

  const workerServer = http.createServer((req, res) => {
    const urlObj = new URL(req.url || '/', 'http://127.0.0.1');
    let body = '';
    req.on('data', (c) => {
      body += c;
    });
    req.on('end', () => {
      if (req.method === 'POST' && urlObj.pathname === '/api/cluster/sender-broadcast') {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: false, error: 'Not found' }));
        return;
      }
      if (req.method === 'POST' && urlObj.pathname === '/api/cluster/socket-call') {
        const parsed = body ? JSON.parse(body) : {};
        callLog.push({ method: parsed.method, args: parsed.args });

        if (parsed.method === 'fetchBlocklist') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ success: true, data: [] }));
          return;
        }
        if (parsed.method === 'onWhatsApp') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              success: true,
              data: [{ exists: true, jid: '923402748529@s.whatsapp.net' }],
            })
          );
          return;
        }
        if (parsed.method === 'sendMessage') {
          sendSeq += 1;
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              success: true,
              data: {
                key: {
                  remoteJid: '923402748529@s.whatsapp.net',
                  fromMe: true,
                  id: `REPEAT_MSG_${sendSeq}`,
                },
                messageTimestamp: 1765810000 + sendSeq,
              },
            })
          );
          return;
        }
        if (parsed.method === 'updateBlockStatus' || parsed.method === 'chatModify') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ success: true, data: true }));
          return;
        }
      }
      res.writeHead(404);
      res.end();
    });
  });

  await new Promise<void>((resolve) => workerServer.listen(0, '127.0.0.1', () => resolve()));
  const addr = workerServer.address() as { port: number };
  const workerUrl = `http://127.0.0.1:${addr.port}`;

  try {
    const out = await clusterBalancer.forwardSenderBroadcastToWorker({
      workerUrl,
      workerName: 'Server 3 (Old)',
      senderPhones: ['923001112233'],
      targetPhones: ['923402748529'],
      message: 'Repeat 3 times',
      repeatCount: 3,
      blockAfterSend: true,
      deleteChatAfterSend: true,
    });

    assert.equal(out.ok, true);
    assert.equal(out.deliveries.length, 1);
    assert.equal(out.deliveries[0].ok, true);
    assert.equal(out.deliveries[0].repeatCount, 3);
    assert.equal(out.deliveries[0].sentCount, 3);
    assert.equal(out.deliveries[0].messageId, 'REPEAT_MSG_3');
    assert.equal(out.deliveries[0].blockedAfterSend, true);
    assert.equal(out.deliveries[0].chatDeletedAfterSend, true);

    const methods = callLog.map((c) => c.method);
    const sendIndices = methods
      .map((m, idx) => (m === 'sendMessage' ? idx : -1))
      .filter((idx) => idx >= 0);
    const blockIdx = methods.indexOf('updateBlockStatus');
    const deleteIdx = methods.indexOf('chatModify');

    assert.equal(sendIndices.length, 3);
    assert.ok(blockIdx > sendIndices[2], 'block must run after all 3 repeated sends');
    assert.ok(deleteIdx > blockIdx, 'chat delete must run after block');

    const deleteCall = callLog[deleteIdx];
    assert.equal(deleteCall.args[0]?.lastMessages?.[0]?.key?.id, 'REPEAT_MSG_3');
  } finally {
    await new Promise<void>((r) => workerServer.close(() => r()));
  }
});

test('sendBroadcastFromSelectedSessions sends message repeatCount times locally before blocking and deleting chat with last message id', async () => {
  const { whatsappService } = await import('./whatsapp.ts');
  const fakePhone = '923009994455';
  const secMap = (whatsappService as any).secondarySessions as Map<string, any>;
  const events: string[] = [];
  let deletedMsgId = '';
  let sendSeq = 0;

  const mockSock: any = {
    ws: { readyState: 1, isOpen: true },
    user: { id: `${fakePhone}:1@s.whatsapp.net` },
    fetchBlocklist: async () => ['923402748529@s.whatsapp.net'],
    onWhatsApp: async () => [{ exists: true, jid: '923402748529@s.whatsapp.net' }],
    updateBlockStatus: async (_jid: string, action: string) => {
      events.push(`blockStatus:${action}`);
    },
    sendMessage: async (_jid: string, content: any) => {
      sendSeq += 1;
      events.push(`send:${sendSeq}:${content.text}`);
      return {
        key: {
          remoteJid: '923402748529@s.whatsapp.net',
          fromMe: true,
          id: `LOCAL_REPEAT_${sendSeq}`,
        },
        messageTimestamp: 1765820000 + sendSeq,
      };
    },
    chatModify: async (mod: any) => {
      deletedMsgId = mod?.lastMessages?.[0]?.key?.id || '';
      events.push(`chatDelete:${deletedMsgId}`);
    },
  };

  secMap.set(fakePhone, { sock: mockSock, connectionState: 'open' });
  try {
    const out = await whatsappService.sendBroadcastFromSelectedSessions(
      [fakePhone],
      ['923402748529'],
      'Hello repeated',
      {
        repeatCount: 3,
        blockAfterSend: true,
        deleteChatAfterSend: true,
      }
    );

    assert.equal(out.deliveries.length, 1);
    assert.equal(out.deliveries[0].ok, true);
    assert.equal(out.deliveries[0].repeatCount, 3);
    assert.equal(out.deliveries[0].sentCount, 3);
    assert.equal(out.deliveries[0].messageId, 'LOCAL_REPEAT_3');
    assert.equal(out.deliveries[0].unblocked, true);
    assert.equal(out.deliveries[0].blockedAfterSend, true);
    assert.equal(out.deliveries[0].chatDeletedAfterSend, true);
    assert.equal(deletedMsgId, 'LOCAL_REPEAT_3');
    assert.deepEqual(events, [
      'blockStatus:unblock',
      'send:1:Hello repeated',
      'send:2:Hello repeated',
      'send:3:Hello repeated',
      'blockStatus:block',
      'chatDelete:LOCAL_REPEAT_3',
    ]);
  } finally {
    secMap.delete(fakePhone);
  }
});

test('sendBroadcastFromSelectedSessions reports target 1x before blocking and deleting chat (with w:spam format fallback)', async () => {
  const { whatsappService } = await import('./whatsapp.ts');
  const fakePhone = '923009996677';
  const secMap = (whatsappService as any).secondarySessions as Map<string, any>;
  const events: string[] = [];
  let spamCalls = 0;

  const mockSock: any = {
    ws: { readyState: 1, isOpen: true },
    user: { id: `${fakePhone}:1@s.whatsapp.net` },
    generateMessageTag: () => `TAG_${spamCalls + 1}`,
    fetchBlocklist: async () => [],
    onWhatsApp: async () => [{ exists: true, jid: '923402748529@s.whatsapp.net' }],
    sendMessage: async (_jid: string, content: any) => {
      events.push(`send:${content.text}`);
      return {
        key: {
          remoteJid: '923402748529@s.whatsapp.net',
          fromMe: true,
          id: 'REPORT_MSG_1',
        },
        messageTimestamp: 1765830001,
      };
    },
    query: async (iq: any) => {
      if (iq?.attrs?.xmlns === 'w:spam') {
        spamCalls += 1;
        events.push(`spam:${spamCalls}`);
        // Format 0 returns error -> should fall back to Format 1 and stop after 1 successful report
        if (spamCalls === 1) {
          return { tag: 'iq', attrs: { type: 'error' } };
        }
        return { tag: 'iq', attrs: { type: 'result' } };
      }
      return { tag: 'iq', attrs: { type: 'result' } };
    },
    updateBlockStatus: async (_jid: string, action: string) => {
      events.push(`blockStatus:${action}`);
    },
    chatModify: async (mod: any) => {
      events.push(`chatDelete:${mod?.lastMessages?.[0]?.key?.id}`);
    },
  };

  secMap.set(fakePhone, { sock: mockSock, connectionState: 'open' });
  try {
    const out = await whatsappService.sendBroadcastFromSelectedSessions(
      [fakePhone],
      ['923402748529'],
      'Report then block & delete',
      {
        repeatCount: 2,
        reportAfterSend: true,
        blockAfterSend: true,
        deleteChatAfterSend: true,
      }
    );

    assert.equal(out.deliveries.length, 1);
    assert.equal(out.deliveries[0].ok, true);
    assert.equal(out.deliveries[0].sentCount, 2);
    assert.equal(out.deliveries[0].reportedBeforeBlock, true);
    assert.equal(out.deliveries[0].blockedAfterSend, true);
    assert.equal(out.deliveries[0].chatDeletedAfterSend, true);
    assert.equal(spamCalls, 2);
    assert.deepEqual(events, [
      'send:Report then block & delete',
      'send:Report then block & delete',
      'spam:1',
      'spam:2',
      'blockStatus:block',
      'chatDelete:REPORT_MSG_1',
    ]);

    // Verify reportAfterSend: false skips w:spam query completely
    events.length = 0;
    spamCalls = 0;
    const outNoReport = await whatsappService.sendBroadcastFromSelectedSessions(
      [fakePhone],
      ['923402748529'],
      'Skip report',
      {
        repeatCount: 1,
        reportAfterSend: false,
        blockAfterSend: true,
        deleteChatAfterSend: true,
      }
    );
    assert.equal(outNoReport.deliveries[0].reportedBeforeBlock, undefined);
    assert.equal(spamCalls, 0);
    assert.deepEqual(events, ['send:Skip report', 'blockStatus:block', 'chatDelete:REPORT_MSG_1']);
  } finally {
    secMap.delete(fakePhone);
  }
});

test('forwardSenderBroadcastToWorker skips redundant RPC fallback when modern worker returns missingSenders on HTTP 200', async () => {
  let socketCallHits = 0;
  const workerServer = http.createServer((req, res) => {
    const urlObj = new URL(req.url || '/', 'http://127.0.0.1');
    let body = '';
    req.on('data', (c) => {
      body += c;
    });
    req.on('end', () => {
      if (req.method === 'POST' && urlObj.pathname === '/api/cluster/sender-broadcast') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            success: true,
            data: {
              handledSenders: ['923001112233'],
              missingSenders: ['923999999999'],
              deliveries: [
                {
                  senderPhone: '923001112233',
                  targetPhone: '923402748529',
                  targetJid: '923402748529@s.whatsapp.net',
                  ok: true,
                  reportedBeforeBlock: true,
                  blockedAfterSend: true,
                  chatDeletedAfterSend: true,
                },
              ],
            },
          })
        );
        return;
      }
      if (req.method === 'POST' && urlObj.pathname === '/api/cluster/socket-call') {
        socketCallHits += 1;
        res.writeHead(404);
        res.end();
        return;
      }
      res.writeHead(404);
      res.end();
    });
  });

  await new Promise<void>((resolve) => workerServer.listen(0, '127.0.0.1', () => resolve()));
  const addr = workerServer.address() as { port: number };
  const workerUrl = `http://127.0.0.1:${addr.port}`;

  try {
    const out = await clusterBalancer.forwardSenderBroadcastToWorker({
      workerUrl,
      workerName: 'Server 2',
      senderPhones: ['923001112233', '923999999999'],
      targetPhones: ['923402748529'],
      message: 'Modern worker test',
    });
    assert.equal(out.ok, true);
    assert.deepEqual(out.handledSenders, ['923001112233']);
    assert.equal(out.deliveries[0].reportedBeforeBlock, true);
    assert.equal(socketCallHits, 0);
  } finally {
    await new Promise<void>((r) => workerServer.close(() => r()));
  }
});

test('getOrProbeWorkers coalesces concurrent probes instead of returning Unverified stubs and fast-reprobes recovering offline workers', async () => {
  let healthHits = 0;
  let serverReady = true;

  const workerServer = http.createServer((req, res) => {
    const urlObj = new URL(req.url || '/', 'http://127.0.0.1');
    if (urlObj.pathname === '/api/health') {
      healthHits += 1;
      if (!serverReady) {
        res.writeHead(503, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ status: 'booting' }));
        return;
      }
      setTimeout(() => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            status: 'ok',
            bot: 'ALI-MD BOT',
            detectedRamMb: 512,
            activeSessions: 2,
            registeredSessions: 2,
            maxSessions: 20,
            memory: { rssMb: 120 },
          })
        );
      }, 60);
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise<void>((resolve) => workerServer.listen(0, '127.0.0.1', () => resolve()));
  const addr = workerServer.address() as { port: number };
  const workerUrl = `http://127.0.0.1:${addr.port}`;

  try {
    const [r1, r2] = await Promise.all([
      clusterBalancer.getOrProbeWorkers(workerUrl, null, true, 15_000),
      clusterBalancer.getOrProbeWorkers(workerUrl, null, true, 15_000),
    ]);
    assert.equal(r1[0].online, true);
    assert.equal(r2[0].online, true);
    assert.equal(r2[0].activeSessions, 2);
    assert.equal(healthHits, 1, 'concurrent callers must coalesce onto a single in-flight probe');

    serverReady = false;
    const offlineRes = await clusterBalancer.getOrProbeWorkers(workerUrl, null, true, 20_000);
    assert.equal(offlineRes[0].online, false);

    offlineRes[0].lastCheckedAt = Date.now() - 4_000;
    serverReady = true;

    const recoveredRes = await clusterBalancer.getOrProbeWorkers(workerUrl, null, false, 20_000);
    assert.equal(recoveredRes[0].online, true);
    assert.equal(recoveredRes[0].activeSessions, 2);
  } finally {
    await new Promise<void>((r) => workerServer.close(() => r()));
  }
});

test('sendBroadcastFromSelectedSessions dispatches multiple senders in parallel and caps hanging w:spam reports', async () => {
  const { whatsappService } = await import('./whatsapp.ts');
  const secMap = (whatsappService as any).secondarySessions as Map<string, any>;
  const senderPhones = ['923007770001', '923007770002', '923007770003', '923007770004'];
  const eventsBySender = new Map<string, string[]>();

  for (const phone of senderPhones) {
    const events: string[] = [];
    eventsBySender.set(phone, events);
    const mockSock: any = {
      ws: { readyState: 1, isOpen: true },
      user: { id: `${phone}:1@s.whatsapp.net` },
      generateMessageTag: () => `FAST_${phone}`,
      fetchBlocklist: async () => [],
      onWhatsApp: async () => [{ exists: true, jid: '923402748529@s.whatsapp.net' }],
      sendMessage: async (_jid: string) => {
        await new Promise((r) => setTimeout(r, 90));
        events.push('send');
        return {
          key: { remoteJid: '923402748529@s.whatsapp.net', fromMe: true, id: `MSG_${phone}` },
          messageTimestamp: 1765830001,
        };
      },
      query: async (iq: any) => {
        if (iq?.attrs?.xmlns === 'w:spam') {
          events.push('spam');
          return { tag: 'iq', attrs: { type: 'result' } };
        }
        return { tag: 'iq', attrs: { type: 'result' } };
      },
      updateBlockStatus: async (_jid: string, action: string) => {
        events.push(`block:${action}`);
      },
      chatModify: async () => {
        events.push('delete');
      },
    };
    secMap.set(phone, { sock: mockSock, connectionState: 'open' });
  }

  try {
    const startMs = Date.now();
    const out = await whatsappService.sendBroadcastFromSelectedSessions(
      senderPhones,
      ['923402748529'],
      'Fast parallel check',
      {
        repeatCount: 2,
        reportAfterSend: true,
        blockAfterSend: true,
        deleteChatAfterSend: true,
      }
    );
    const elapsedMs = Date.now() - startMs;
    assert.equal(out.handledSenders.length, 4);
    assert.equal(out.deliveries.length, 4);
    assert.ok(out.deliveries.every((d) => d.ok && d.sentCount === 2 && d.reportedBeforeBlock && d.blockedAfterSend && d.chatDeletedAfterSend));
    // 4 senders x 2 repeats x 90ms would be >720ms serially; concurrent execution must finish well under 550ms
    assert.ok(elapsedMs < 550, `Expected parallel broadcast < 550ms, took ${elapsedMs}ms`);
    for (const phone of senderPhones) {
      assert.deepEqual(eventsBySender.get(phone), ['send', 'send', 'spam', 'block:block', 'delete']);
    }

    // Also ensure hanging w:spam queries do not stall block + delete
    const slowPhone = senderPhones[0];
    const slowSock = secMap.get(slowPhone)!.sock;
    const pendingMockTimers: ReturnType<typeof setTimeout>[] = [];
    slowSock.query = () =>
      new Promise((resolve) => {
        pendingMockTimers.push(
          setTimeout(() => resolve({ tag: 'iq', attrs: { type: 'result' } }), 10_000)
        );
      });
    try {
      const slowStartMs = Date.now();
      const slowOut = await whatsappService.sendBroadcastFromSelectedSessions(
        [slowPhone],
        ['923402748529'],
        'Hang guard test',
        {
          repeatCount: 1,
          reportAfterSend: true,
          blockAfterSend: true,
          deleteChatAfterSend: true,
        }
      );
      const slowElapsedMs = Date.now() - slowStartMs;
      assert.equal(slowOut.deliveries[0].ok, true);
      assert.equal(slowOut.deliveries[0].blockedAfterSend, true);
      assert.equal(slowOut.deliveries[0].chatDeletedAfterSend, true);
      assert.ok(slowElapsedMs < 3500, `Expected bounded report timeout < 3500ms, took ${slowElapsedMs}ms`);
    } finally {
      for (const timer of pendingMockTimers) {
        clearTimeout(timer);
      }
    }
  } finally {
    for (const phone of senderPhones) {
      secMap.delete(phone);
    }
  }
});



