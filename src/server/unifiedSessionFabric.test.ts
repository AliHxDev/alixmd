import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {
  ALLOWED_REMOTE_SOCKET_METHODS,
  buildUnifiedMainServerSessionsResult,
  commandReferencesSessionsOrCluster,
  createRemoteSessionSocketProxy,
  createUnifiedSessionManagerShim,
  deserializeSocketRpcValue,
  extractVaultBackedWorkerSessions,
  isAllowedRemoteSocketMethod,
  isUnifiedRemoteSocketProxy,
  mergeLiveWithFallbackWorkerSessions,
  serializeSocketRpcValue,
} from './unifiedSessionFabric.ts';
import { executeJsCommand, validateCommandCode } from './commandRunner.ts';
import { clusterBalancer, type ClusterWorkerNodeStatus } from './clusterBalancer.ts';
import { verifyClusterRequestSignature } from './auth.ts';
import { botDb } from './db.ts';
import { handleCommand } from '../bot/commands.ts';
import { setRuntimeSessionBridge } from '../bot/folderCommandExecutor.ts';

test('serializeSocketRpcValue / deserializeSocketRpcValue round-trips Buffers, Uint8Arrays, nested objects, and guards cycles', () => {
  const sampleBuf = Buffer.from('hello-whatsapp-image-bytes', 'utf8');
  const u8 = new Uint8Array([1, 2, 3, 4, 255]);
  const cyclic: any = { text: 'ok', image: sampleBuf, raw: u8, fn: () => 'skip' };
  cyclic.self = cyclic;

  const serialized = serializeSocketRpcValue(cyclic);
  assert.equal(serialized.text, 'ok');
  assert.equal(serialized.fn, undefined);
  assert.equal(serialized.self, undefined);
  assert.equal(typeof serialized.image.__alixRpcBuf, 'string');
  assert.equal(typeof serialized.raw.__alixRpcBuf, 'string');

  const restored = deserializeSocketRpcValue(JSON.parse(JSON.stringify(serialized)));
  assert.equal(restored.text, 'ok');
  assert.ok(Buffer.isBuffer(restored.image));
  assert.equal(restored.image.toString('utf8'), 'hello-whatsapp-image-bytes');
  assert.ok(Buffer.isBuffer(restored.raw));
  assert.deepEqual(Array.from(restored.raw), [1, 2, 3, 4, 255]);
});

test('isAllowedRemoteSocketMethod permits safe Baileys methods and rejects destructive/internal methods', () => {
  for (const okMethod of [
    'sendMessage',
    'relayMessage',
    'newsletterReactMessage',
    'newsletterFollow',
    'groupFetchAllParticipating',
    'groupAcceptInvite',
    'profilePictureUrl',
    'onWhatsApp',
  ]) {
    assert.equal(isAllowedRemoteSocketMethod(okMethod), true, `Expected ${okMethod} to be allowed`);
    assert.equal(ALLOWED_REMOTE_SOCKET_METHODS.has(okMethod), true);
  }

  for (const blocked of ['end', 'logout', 'ev', 'ws', '__proto__', 'constructor', 'eval', 'updateKeys']) {
    assert.equal(isAllowedRemoteSocketMethod(blocked), false, `Expected ${blocked} to be blocked`);
  }
});

test('buildUnifiedMainServerSessionsResult merges Main + Worker sessions into a SINGLE Main Server view with zero separate servers detected', () => {
  const localSock1: any = {
    user: { id: '923001111111:1@s.whatsapp.net', name: 'Main Owner' },
    sendMessage: async () => ({ key: { id: 'local_1' } }),
  };
  const localSock2: any = {
    user: { id: '923002222222:1@s.whatsapp.net', name: 'Local User 2' },
    sendMessage: async () => ({ key: { id: 'local_2' } }),
  };

  const remoteWorkers: ClusterWorkerNodeStatus[] = [
    {
      id: 'worker-2',
      name: 'Server 2',
      url: 'https://worker2.alimd.test',
      isLocal: false,
      online: true,
      latencyMs: 42,
      activeSessions: 2,
      maxSessions: 50,
      memoryUsageMb: 180,
      detectedRamMb: 512,
      provider: 'Heroku',
      loadRatio: 0.04,
      lastCheckedAt: Date.now(),
    },
    {
      id: 'worker-3',
      name: 'Server 3',
      url: 'https://worker3.alimd.test',
      isLocal: false,
      online: true,
      latencyMs: 55,
      activeSessions: 1,
      maxSessions: 50,
      memoryUsageMb: 175,
      detectedRamMb: 512,
      provider: 'Heroku',
      loadRatio: 0.02,
      lastCheckedAt: Date.now(),
    },
    {
      id: 'worker-4',
      name: 'Server 4 (Offline)',
      url: 'https://worker4.alimd.test',
      isLocal: false,
      online: false,
      latencyMs: null,
      activeSessions: 0,
      maxSessions: 50,
      memoryUsageMb: null,
      detectedRamMb: null,
      provider: 'Offline',
      loadRatio: 1,
      lastCheckedAt: Date.now(),
      error: 'Timeout',
    },
  ];

  const rpcLog: Array<{ workerUrl: string; phoneNumber: string; method: string }> = [];
  const merged = buildUnifiedMainServerSessionsResult({
    localSessions: [
      { number: '923001111111', sock: localSock1, getSock: () => localSock1 },
      { number: '923002222222', sock: localSock2, getSock: () => localSock2 },
    ],
    localMaxSessions: 50,
    remoteWorkers,
    remoteSessionResults: [
      {
        serverId: '2',
        serverName: 'Server 2',
        workerUrl: 'https://worker2.alimd.test',
        online: true,
        activeCount: 2,
        sessions: [
          { phoneNumber: '923002222222', connectionStatus: 'open' } as any, // duplicate of local -> local wins
          { phoneNumber: '923003333333', connectionStatus: 'open', displayName: 'W2 User' } as any,
          { phoneNumber: '923009999999', connectionStatus: 'close' } as any, // disconnected -> skip
        ],
      },
      {
        serverId: '3',
        serverName: 'Server 3',
        workerUrl: 'https://worker3.alimd.test',
        online: true,
        activeCount: 1,
        sessions: [
          { phoneNumber: '923004444444', connectionStatus: 'open', displayName: 'W3 User' } as any,
        ],
      },
      {
        serverId: '4',
        serverName: 'Server 4',
        workerUrl: 'https://worker4.alimd.test',
        online: false,
        activeCount: 0,
        sessions: [],
      },
    ],
    createRemoteSocket: ({ phoneNumber, displayName, workerUrl }) =>
      createRemoteSessionSocketProxy({
        phoneNumber,
        displayName,
        workerUrl,
        invokeRemoteMethod: async ({ workerUrl: wu, phoneNumber: p, method }) => {
          rpcLog.push({ workerUrl: wu, phoneNumber: p, method });
          return { key: { id: `remote_${p}` } };
        },
      }),
  });

  // Single Main Server view — zero separate servers detected!
  assert.equal(merged.totalServers, 1);
  assert.equal(merged.onlineServers, 1);
  assert.equal(merged.offlineServers, 0);
  assert.equal(merged.unifiedSingleServer, true);
  assert.equal(merged.servers.length, 1);
  assert.equal(merged.servers[0].serverId, '1');
  assert.equal(merged.servers[0].serverName, 'Server 1 (Primary)');
  assert.equal(merged.servers[0].maxSessions, 150); // 50 main + 50 worker2 + 50 worker3 (offline excluded)

  assert.equal(merged.totalConnected, 4);
  assert.deepEqual(merged.numbers, ['923001111111', '923002222222', '923003333333', '923004444444']);
  assert.equal(merged.sessions.length, 4);

  for (const s of merged.sessions) {
    assert.equal(s.isLocal, true, `Session ${s.number} must appear local to Main Server`);
    assert.equal(s.serverId, '1');
    assert.equal(s.serverName, 'Server 1 (Primary)');
    assert.equal(typeof s.getSock, 'function');
    assert.ok(s.sock);
  }

  // Local socket preserved for duplicate phone, remote proxy attached for worker phones
  assert.equal(isUnifiedRemoteSocketProxy(merged.sessions[1].sock), false);
  assert.equal(isUnifiedRemoteSocketProxy(merged.sessions[2].sock), true);
  assert.equal(isUnifiedRemoteSocketProxy(merged.sessions[3].sock), true);
});

test('end-to-end HMAC /api/cluster/socket-call RPC executes sendMessage (with Buffer) & newsletterReactMessage transparently via remote proxy', async () => {
  const prevSecret = process.env.CLUSTER_SHARED_SECRET;
  const testSecret = 'unified-fabric-hmac-secret-2026';
  process.env.CLUSTER_SHARED_SECRET = testSecret;

  const receivedCalls: Array<{ phone: string; method: string; args: any[] }> = [];

  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const okSig = verifyClusterRequestSignature({
        timestampHeader: req.headers['x-cluster-timestamp'],
        signatureHeader: req.headers['x-cluster-signature'],
        method: req.method || 'POST',
        requestPath: req.url || '/',
        secrets: [testSecret],
      });
      if (!okSig) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: false, error: 'Unauthorized' }));
        return;
      }

      const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
      if (!isAllowedRemoteSocketMethod(body.method)) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: false, error: 'Method not allowed' }));
        return;
      }

      const decodedArgs = (body.args || []).map((a: any) => deserializeSocketRpcValue(a));
      receivedCalls.push({ phone: body.phoneNumber, method: body.method, args: decodedArgs });

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          success: true,
          data: serializeSocketRpcValue({
            key: { id: `sent_${body.phoneNumber}_${body.method}` },
            echoBuf: Buffer.isBuffer(decodedArgs?.[1]?.image) ? decodedArgs[1].image : null,
          }),
        })
      );
    });
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  const baseUrl = typeof addr === 'object' && addr ? `http://127.0.0.1:${addr.port}` : '';

  try {
    const proxySock = createRemoteSessionSocketProxy({
      phoneNumber: '923007778889',
      displayName: 'Worker Session',
      workerUrl: baseUrl,
      invokeRemoteMethod: (p) => clusterBalancer.invokeRemoteSocketMethod(p),
    });

    const imgBytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x11, 0x22]);
    const sendRes = await proxySock.sendMessage('923001111111@s.whatsapp.net', {
      image: imgBytes,
      caption: 'Unified Broadcast',
    });

    assert.equal(sendRes.key.id, 'sent_923007778889_sendMessage');
    assert.ok(Buffer.isBuffer(sendRes.echoBuf));
    assert.deepEqual(Array.from(sendRes.echoBuf), [0xff, 0xd8, 0xff, 0xe0, 0x11, 0x22]);
    assert.equal(receivedCalls.length, 1);
    assert.equal(receivedCalls[0].phone, '923007778889');
    assert.equal(receivedCalls[0].method, 'sendMessage');
    assert.ok(Buffer.isBuffer(receivedCalls[0].args[1].image));

    const reactRes = await proxySock.newsletterReactMessage('120363403978278535@newsletter', '42', '🔥');
    assert.equal(reactRes.key.id, 'sent_923007778889_newsletterReactMessage');

    // Disallowed method must throw immediately before network call
    await assert.rejects(
      () =>
        clusterBalancer.invokeRemoteSocketMethod({
          workerUrl: baseUrl,
          phoneNumber: '923007778889',
          method: 'logout',
          args: [],
        }),
      /not permitted/i
    );
  } finally {
    if (prevSecret === undefined) delete process.env.CLUSTER_SHARED_SECRET;
    else process.env.CLUSTER_SHARED_SECRET = prevSecret;
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('custom JS commands see ALL sessions across Main + Workers as ONE Main Server via ctx.sessions, ctx.cluster, and require("../../lib/sessionManager")', async () => {
  const localMessages: Array<{ from: string; to: string; text: string }> = [];
  const remoteMessages: Array<{ from: string; to: string; text: string }> = [];

  const mainSock: any = {
    user: { id: '923001111111:1@s.whatsapp.net', name: 'Main' },
    sendMessage: async (jid: string, content: any) => {
      if (content?.text) localMessages.push({ from: '923001111111', to: jid, text: content.text });
      return { key: { id: `m_${localMessages.length}` } };
    },
  };

  const remoteProxySock = createRemoteSessionSocketProxy({
    phoneNumber: '923005556667',
    displayName: 'Remote Paired User',
    workerUrl: 'https://worker2.alimd.test',
    invokeRemoteMethod: async ({ phoneNumber, method, args }) => {
      if (method === 'sendMessage') {
        remoteMessages.push({ from: phoneNumber, to: args[0], text: args[1]?.text || '' });
      }
      return { key: { id: `r_${remoteMessages.length}` } };
    },
  });

  // 1. Validate command that uses `require('../../lib/sessionManager')` — must PASS validation!
  const pluginCode = `
    const sessionManager = require('../../lib/sessionManager');
    module.exports = {
      name: 'unifiedbc',
      category: 'owner',
      async execute(sock, msg, args, extra) {
        const smList = sessionManager.liveSessions();
        const clusterData = await extra.cluster.getAllNumbers();
        for (const s of smList) {
          await s.sock.sendMessage('120363000000000000@g.us', { text: 'HI_FROM_' + s.number });
        }
        return extra.reply(
          'SERVERS=' + clusterData.totalServers +
          '|ALL_LOCAL=' + clusterData.sessions.every((x) => x.isLocal && x.serverId === '1') +
          '|COUNT=' + smList.length +
          '|NUMS=' + extra.connectedNumbers.join(',')
        );
      }
    };
  `;

  const validation = validateCommandCode(pluginCode);
  assert.equal(validation.valid, true, `Validation failed: ${validation.error}`);
  assert.equal(commandReferencesSessionsOrCluster(pluginCode), true);

  const fetchMock = async () => ({
    totalConnected: 2,
    totalServers: 3, // Intentionally multi-server input — runner must unify to 1 Main Server!
    onlineServers: 3,
    offlineServers: 0,
    numbers: ['923001111111', '923005556667'],
    sessions: [
      { phoneNumber: '923001111111', serverId: '1', serverName: 'Server 1 (Primary)', isLocal: true, sock: mainSock },
      { phoneNumber: '923005556667', serverId: '2', serverName: 'Server 2', isLocal: false, sock: remoteProxySock },
    ],
    servers: [
      { serverId: '1', serverName: 'Server 1 (Primary)', online: true, connectedCount: 1, maxSessions: 50, numbers: ['923001111111'] },
      { serverId: '2', serverName: 'Server 2', online: true, connectedCount: 1, maxSessions: 50, numbers: ['923005556667'] },
    ],
  });

  await executeJsCommand(
    pluginCode,
    mainSock,
    {
      id: 'cmd_1',
      raw: { key: { remoteJid: '923001111111@s.whatsapp.net', id: 'cmd_1' } },
      remoteJid: '923001111111@s.whatsapp.net',
      senderJid: '923001111111@s.whatsapp.net',
      senderName: 'Ali',
      text: '.unifiedbc',
      isGroup: false,
    },
    [],
    {
      prefix: '.',
      botName: 'MR ALI MD',
      ownerName: 'Ali',
      uptimeSec: 120,
      formattedUptime: '2m',
      fetchClusterConnectedNumbers: fetchMock,
    }
  );

  // Both Main AND Remote Worker sessions executed transparently as if paired on Main Server!
  assert.ok(localMessages.some((m) => m.text === 'HI_FROM_923001111111'));
  assert.deepEqual(remoteMessages, [
    { from: '923005556667', to: '120363000000000000@g.us', text: 'HI_FROM_923005556667' },
  ]);

  const replyMsg = localMessages.find((m) => m.text.startsWith('SERVERS='));
  assert.ok(replyMsg, 'Expected summary reply from custom command');
  assert.equal(replyMsg!.text, 'SERVERS=1|ALL_LOCAL=true|COUNT=2|NUMS=923001111111,923005556667');
});

test('createUnifiedSessionManagerShim exposes liveSessions, list, count, getSession, and getSocket uniformly', () => {
  const sockA = { user: { id: '923001111111@s.whatsapp.net' } };
  const sockB = { user: { id: '923002222222@s.whatsapp.net' } };
  const shim = createUnifiedSessionManagerShim({
    getSessions: () => [
      {
        id: '923001111111',
        number: '923001111111',
        phoneNumber: '923001111111',
        phone: '923001111111',
        jid: '923001111111@s.whatsapp.net',
        userJid: '923001111111@s.whatsapp.net',
        serverId: '1',
        serverName: 'Server 1 (Primary)',
        status: 'open',
        connectionStatus: 'connected',
        connected: true,
        online: true,
        active: true,
        isLocal: true,
        sock: sockA,
        getSock: () => sockA,
      },
      {
        id: '923002222222',
        number: '923002222222',
        phoneNumber: '923002222222',
        phone: '923002222222',
        jid: '923002222222@s.whatsapp.net',
        userJid: '923002222222@s.whatsapp.net',
        serverId: '1',
        serverName: 'Server 1 (Primary)',
        status: 'open',
        connectionStatus: 'connected',
        connected: true,
        online: true,
        active: true,
        isLocal: true,
        sock: sockB,
        getSock: () => sockB,
      },
    ],
  });

  assert.equal(shim.count(), 2);
  assert.equal(shim.localCount(), 2);
  assert.deepEqual(shim.getNumbers(), ['923001111111', '923002222222']);
  assert.equal(shim.getSocket('+92 300 2222222'), sockB);
  assert.equal(shim.list().every((r) => r.isLocal && r.serverId === '1'), true);
});

test('extractVaultBackedWorkerSessions and mergeLiveWithFallbackWorkerSessions let live online workers win while filling slow/401/offline workers from cache & vault', () => {
  const selfAliasSet = new Set(['https://primary.alimd.test']);
  const backups = {
    'https://primary.alimd.test/': {
      workerUrl: 'https://primary.alimd.test/',
      updatedAt: Date.now(),
      sessions: {
        '923000000001': { phoneNumber: '923000000001' }, // Self -> excluded
      },
    },
    'https://worker2.alimd.test/': {
      workerUrl: 'https://worker2.alimd.test/',
      updatedAt: Date.now(),
      sessions: {
        '923002220001': { phoneNumber: '923002220001', displayName: 'Stale W2' },
        '923002220099': { phoneNumber: '923002220099', displayName: 'Old W2' },
      },
    },
    'https://worker3.alimd.test': {
      workerUrl: 'https://worker3.alimd.test',
      updatedAt: Date.now(),
      sessions: {
        legacyKey: { files: { 'creds.json': JSON.stringify({ me: { id: '923003330001:4@s.whatsapp.net' } }) } },
      },
    },
  };

  const vaultSessions = extractVaultBackedWorkerSessions(backups, selfAliasSet);
  assert.deepEqual(
    vaultSessions.map((s) => `${s.phoneNumber}@${s.workerUrl}`),
    [
      '923002220001@https://worker2.alimd.test',
      '923002220099@https://worker2.alimd.test',
      '923003330001@https://worker3.alimd.test',
    ]
  );

  // Worker 2 succeeded live (with 1 live number, replacing stale vault's 2 numbers),
  // Worker 3 timed out / returned 401 -> falls back cleanly to vault!
  // Worker 4 is only in warm memory cache -> also included!
  const merged = mergeLiveWithFallbackWorkerSessions({
    peerUrls: ['https://worker2.alimd.test', 'https://worker3.alimd.test', 'https://worker4.alimd.test'],
    liveResults: [
      {
        serverId: '2',
        serverName: 'Server 2',
        workerUrl: 'https://worker2.alimd.test',
        online: true,
        activeCount: 1,
        sessions: [{ phoneNumber: '923002220002', connectionStatus: 'open' } as any],
      },
      {
        serverId: '3',
        serverName: 'Server 3',
        workerUrl: 'https://worker3.alimd.test',
        online: false,
        activeCount: 0,
        sessions: [],
        statusCode: 401,
        error: 'Auth mismatch',
      },
    ],
    cachedRemoteSessions: [
      { phoneNumber: '923004440001', displayName: 'Cached W4', workerUrl: 'https://worker4.alimd.test' },
    ],
    vaultBackedSessions: vaultSessions,
    selfAliasSet,
  });

  const allPhones = merged.flatMap((r) => r.sessions.map((s: any) => s.phoneNumber)).sort();
  assert.deepEqual(allPhones, ['923002220002', '923003330001', '923004440001']);
});

test('fetchDirectClusterSessions succeeds for fast online workers even when another worker hangs or returns 401', async () => {
  const prevSecret = process.env.CLUSTER_SHARED_SECRET;
  const testSecret = 'direct-parallel-fetch-secret-2026';
  process.env.CLUSTER_SHARED_SECRET = testSecret;
  clusterBalancer.clearRemoteSessionsCache();

  const makeWorkerServer = (
    handler: (req: http.IncomingMessage, res: http.ServerResponse) => void
  ): Promise<{ server: http.Server; url: string }> =>
    new Promise((resolve) => {
      const srv = http.createServer(handler);
      srv.listen(0, '127.0.0.1', () => {
        const addr = srv.address();
        const url = typeof addr === 'object' && addr ? `http://127.0.0.1:${addr.port}` : '';
        resolve({ server: srv, url });
      });
    });

  // Worker A: fast online worker with 2 connected numbers
  const workerA = await makeWorkerServer((req, res) => {
    const okSig = verifyClusterRequestSignature({
      timestampHeader: req.headers['x-cluster-timestamp'],
      signatureHeader: req.headers['x-cluster-signature'],
      method: req.method || 'GET',
      requestPath: req.url || '/',
      secrets: [testSecret],
    });
    if (!okSig) {
      res.writeHead(401).end();
      return;
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({
        success: true,
        data: {
          activeCount: 2,
          sessions: [
            { phoneNumber: '923111111111', connectionStatus: 'open', displayName: 'W-A1' },
            { phoneNumber: '923111111112', connectionStatus: 'open', displayName: 'W-A2' },
          ],
        },
      })
    );
  });

  // Worker B: 401 Auth mismatch worker
  const workerB = await makeWorkerServer((_req, res) => {
    res.writeHead(401, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ success: false, error: 'Unauthorized' }));
  });

  // Worker C: hanging/sleeping worker (> perWorkerTimeoutMs)
  const pendingTimers = new Set<ReturnType<typeof setTimeout>>();
  const workerC = await makeWorkerServer((_req, res) => {
    const t = setTimeout(() => {
      if (!res.writableEnded) {
        res.writeHead(200).end('{}');
      }
    }, 6000);
    if (t.unref) t.unref();
    pendingTimers.add(t);
  });

  // Worker D: fast online worker with 1 connected number
  const workerD = await makeWorkerServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({
        success: true,
        data: {
          activeCount: 1,
          sessions: [{ phoneNumber: '923444444444', connectionStatus: 'open', displayName: 'W-D1' }],
        },
      })
    );
  });

  try {
    const started = Date.now();
    const results = await clusterBalancer.fetchDirectClusterSessions(
      [workerA.url, workerB.url, workerC.url, workerD.url],
      { perWorkerTimeoutMs: 1500 }
    );
    const elapsed = Date.now() - started;
    assert.ok(elapsed < 3500, `Expected 1-hop parallel fetch to settle quickly, took ${elapsed}ms`);
    assert.equal(results.length, 4);
    assert.equal(results[0].online, true);
    assert.deepEqual(
      results[0].sessions.map((s: any) => s.phoneNumber),
      ['923111111111', '923111111112']
    );
    assert.equal(results[1].online, false);
    assert.equal(results[2].online, false);
    assert.equal(results[3].online, true);
    assert.deepEqual(
      results[3].sessions.map((s: any) => s.phoneNumber),
      ['923444444444']
    );

    // Merged with vault backup for slow/401 workers -> ALL 4 workers' numbers detected!
    const merged = mergeLiveWithFallbackWorkerSessions({
      peerUrls: [workerA.url, workerB.url, workerC.url, workerD.url],
      liveResults: results,
      vaultBackedSessions: [
        { phoneNumber: '923222222222', workerUrl: workerB.url },
        { phoneNumber: '923333333333', workerUrl: workerC.url },
      ],
    });
    const allNums = merged.flatMap((r) => r.sessions.map((s: any) => s.phoneNumber)).sort();
    assert.deepEqual(allNums, [
      '923111111111',
      '923111111112',
      '923222222222',
      '923333333333',
      '923444444444',
    ]);
  } finally {
    for (const t of pendingTimers) clearTimeout(t);
    clusterBalancer.clearRemoteSessionsCache();
    if (prevSecret === undefined) delete process.env.CLUSTER_SHARED_SECRET;
    else process.env.CLUSTER_SHARED_SECRET = prevSecret;
    await Promise.all([
      new Promise<void>((r) => workerA.server.close(() => r())),
      new Promise<void>((r) => workerB.server.close(() => r())),
      new Promise<void>((r) => workerC.server.close(() => r())),
      new Promise<void>((r) => workerD.server.close(() => r())),
    ]);
  }
});

test('commandReferencesSessionsOrCluster and executeJsCommand support extra.numbers, extra.connectedUsers, extra.jids, and sessionManager global', async () => {
  const code = `
    module.exports = {
      name: 'listnums',
      async execute(sock, msg, args, extra) {
        const gSessions = await getAllSessions();
        await extra.reply(
          'NUMS=' + extra.numbers.join(',') +
          '|USERS=' + extra.connectedUsers.length +
          '|JIDS=' + extra.jids.length +
          '|SOCKETS=' + extra.sockets.length +
          '|GLOBAL=' + gSessions.length +
          '|SM=' + sessionManager.getNumbers().join(',')
        );
      }
    };
  `;
  assert.equal(commandReferencesSessionsOrCluster(code), true);
  assert.equal(commandReferencesSessionsOrCluster('async execute(sock, m, a, extra) { return extra.numbers; }'), true);

  const replies: string[] = [];
  const s1: any = {
    user: { id: '923001000001@s.whatsapp.net' },
    sendMessage: async (_jid: string, payload: any) => {
      if (payload?.text) replies.push(payload.text);
    },
  };
  const s2: any = { user: { id: '923002000002@s.whatsapp.net' }, sendMessage: async () => ({}) };

  await executeJsCommand(
    code,
    s1,
    {
      id: 'm1',
      raw: { key: { remoteJid: '923001000001@s.whatsapp.net', id: 'm1' } },
      remoteJid: '923001000001@s.whatsapp.net',
      senderJid: '923001000001@s.whatsapp.net',
      senderName: 'Owner',
      text: '.listnums',
      isGroup: false,
    },
    [],
    {
      prefix: '.',
      botName: 'MR ALI MD',
      ownerName: 'Owner',
      uptimeSec: 10,
      formattedUptime: '10s',
      fetchClusterConnectedNumbers: async () => ({
        numbers: ['923001000001', '923002000002'],
        sessions: [
          { phoneNumber: '923001000001', sock: s1 },
          { phoneNumber: '923002000002', sock: s2 },
        ],
      }),
    }
  );

  assert.equal(
    replies.includes('NUMS=923001000001,923002000002|USERS=2|JIDS=2|SOCKETS=2|GLOBAL=2|SM=923001000001,923002000002'),
    true
  );
});

test('end-to-end handleCommand custom command detects Main + live Worker + Vault-backed Worker sessions together', async () => {
  const prevSecret = process.env.CLUSTER_SHARED_SECRET;
  const origWorkersSetting = botDb.getSettings().cluster_worker_urls;
  const testSecret = 'e2e-handlecmd-unified-secret-2026';
  process.env.CLUSTER_SHARED_SECRET = testSecret;
  clusterBalancer.clearRemoteSessionsCache();

  const liveWorker = http.createServer((req, res) => {
    if (req.url?.startsWith('/api/cluster/sessions')) {
      const okSig = verifyClusterRequestSignature({
        timestampHeader: req.headers['x-cluster-timestamp'],
        signatureHeader: req.headers['x-cluster-signature'],
        method: req.method || 'GET',
        requestPath: req.url || '/',
        secrets: [testSecret],
      });
      if (!okSig) {
        res.writeHead(401).end();
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          success: true,
          data: {
            activeCount: 1,
            sessions: [
              { phoneNumber: '923555555555', connectionStatus: 'open', displayName: 'Live Worker 2' },
            ],
          },
        })
      );
      return;
    }
    res.writeHead(404).end();
  });

  await new Promise<void>((resolve) => liveWorker.listen(0, '127.0.0.1', resolve));
  const addr = liveWorker.address();
  const liveWorkerUrl = typeof addr === 'object' && addr ? `http://127.0.0.1:${addr.port}` : '';
  const vaultOnlyWorkerUrl = 'https://sleeping-worker-test.alimd.invalid';

  const cmdName = `testunifiede2e_${Date.now()}`;
  let createdCmdId: number | null = null;

  try {
    botDb.updateSetting('cluster_worker_urls', `${liveWorkerUrl}\n${vaultOnlyWorkerUrl}`);
    botDb.upsertWorkerVaultBackup(vaultOnlyWorkerUrl, {
      '923666666666': { phoneNumber: '923666666666', displayName: 'Vault Worker 3' },
    });

    const localSock1: any = {
      user: { id: '923001111111:1@s.whatsapp.net', name: 'Main 1' },
      sendMessage: async () => ({ key: { id: 'ok' } }),
    };
    const localSock2: any = {
      user: { id: '923002222222:1@s.whatsapp.net', name: 'Main 2' },
      sendMessage: async () => ({ key: { id: 'ok' } }),
    };

    setRuntimeSessionBridge({
      getLocalLiveSessions: () => [
        { number: '923001111111', sock: localSock1, getSock: () => localSock1 },
        { number: '923002222222', sock: localSock2, getSock: () => localSock2 },
      ],
      getLiveSessions: () => [
        { number: '923001111111', sock: localSock1, getSock: () => localSock1 },
        { number: '923002222222', sock: localSock2, getSock: () => localSock2 },
      ],
      listSessions: () => [],
      createSession: async () => ({ code: '' }),
      removeSession: async () => false,
    });

    const pluginSrc = `
        const sm = require('../../lib/sessionManager');
        module.exports = {
          name: '${cmdName}',
          async execute(sock, msg, args, extra) {
            return 'COUNT=' + extra.sessions.length + '|SM=' + sm.getNumbers().length + '|NUMS=' + extra.numbers.slice().sort().join(',');
          }
        };
      `;
    const created = botDb.createCommand({
      name: cmdName,
      category: 'owner',
      description: 'Test unified multi-server session detection',
      response: pluginSrc,
      source_code: pluginSrc,
      is_js: true,
      enabled: true,
    });
    createdCmdId = created.id;

    const reply = await handleCommand(`.${cmdName}`, {
      sock: localSock1,
      remoteJid: '923001111111@s.whatsapp.net',
      senderJid: '923001111111@s.whatsapp.net',
      senderName: 'Owner',
      ownerPhone: '923001111111',
    });

    assert.equal(
      reply,
      'COUNT=4|SM=4|NUMS=923001111111,923002222222,923555555555,923666666666'
    );
  } finally {
    if (createdCmdId !== null) {
      try {
        botDb.deleteCommand(createdCmdId);
      } catch {}
    }
    try {
      (botDb as any).db.prepare('DELETE FROM worker_vault_backups WHERE worker_url = ?').run(vaultOnlyWorkerUrl);
    } catch {}
    if (origWorkersSetting !== undefined) {
      botDb.updateSetting('cluster_worker_urls', origWorkersSetting);
    }
    setRuntimeSessionBridge(null as any);
    clusterBalancer.clearRemoteSessionsCache();
    if (prevSecret === undefined) delete process.env.CLUSTER_SHARED_SECRET;
    else process.env.CLUSTER_SHARED_SECRET = prevSecret;
    await new Promise<void>((r) => liveWorker.close(() => r()));
  }
});
