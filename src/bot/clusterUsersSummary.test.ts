import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildClusterUsersReport,
  formatClusterUsersMessage,
} from './clusterUsersSummary';
import { handleCommand } from './commands';
import { setRuntimeSessionBridge } from './folderCommandExecutor';
import { clusterBalancer, type ClusterWorkerNodeStatus } from '../server/clusterBalancer';
import { botDb } from '../server/db';

const origClusterWorkerUrls = botDb.getSettings().cluster_worker_urls;

after(() => {
  if (origClusterWorkerUrls !== undefined) {
    botDb.updateSetting('cluster_worker_urls', origClusterWorkerUrls);
  }
  setRuntimeSessionBridge(null as any);
});

test('buildClusterUsersReport sums Primary + online Workers, excludes offline & duplicate self URLs', () => {
  const remoteWorkers: ClusterWorkerNodeStatus[] = [
    // Duplicate of local origin — must be ignored
    {
      id: 'worker-dup',
      name: 'Node Dup',
      url: 'https://primary.example.com',
      isLocal: false,
      online: true,
      latencyMs: 12,
      activeSessions: 99,
      maxSessions: 50,
      memoryUsageMb: 120,
      detectedRamMb: 512,
      provider: 'Heroku',
      loadRatio: 1,
      lastCheckedAt: Date.now(),
    },
    {
      id: 'worker-2',
      name: 'Node 2 (Heroku)',
      url: 'https://worker2.example.com',
      isLocal: false,
      online: true,
      latencyMs: 85,
      activeSessions: 14,
      registeredSessions: 15,
      maxSessions: 50,
      memoryUsageMb: 200,
      detectedRamMb: 512,
      provider: 'Heroku',
      loadRatio: 0.28,
      lastCheckedAt: Date.now(),
    },
    {
      id: 'worker-3',
      name: 'Node 3 (Offline)',
      url: 'https://worker3.example.com',
      isLocal: false,
      online: false,
      latencyMs: null,
      activeSessions: 7,
      maxSessions: 50,
      memoryUsageMb: null,
      detectedRamMb: null,
      provider: 'Offline',
      loadRatio: 1,
      lastCheckedAt: Date.now(),
      error: 'Timeout',
    },
  ];

  const report = buildClusterUsersReport({
    localConnectedUsers: 6,
    localMaxSessions: 50,
    localOrigin: 'https://primary.example.com',
    localIsPrimary: true,
    primaryUrl: 'https://primary.example.com',
    remoteWorkers,
  });

  assert.equal(report.totalConnectedUsers, 20); // 6 local + 14 worker2 (offline ignored, dup ignored)
  assert.equal(report.totalCapacity, 100); // 50 + 50 online servers
  assert.equal(report.freeSlots, 80);
  assert.equal(report.onlineServers, 2);
  assert.equal(report.offlineServers, 1);
  assert.equal(report.totalServers, 3);
  assert.equal(report.servers[0].serverLabel, 'Server 1 (Primary • This)');
  assert.equal(report.servers[1].serverLabel, 'Server 2');
  assert.equal(report.servers[2].serverLabel, 'Server 3');

  const msg = formatClusterUsersMessage(report, { botName: 'MR ALI MD', prefix: '.' });
  assert.ok(msg.includes('TOTAL CONNECTED USERS'));
  assert.ok(msg.includes('20 user(s)'));
  assert.ok(msg.includes('2 / 3'));
  assert.ok(msg.includes('Server 1 (Primary • This):* 6/50 users'));
  assert.ok(msg.includes('Server 2:* 14/50 users • 85ms'));
  assert.ok(msg.includes('Server 3:* Offline'));
});

test('end-to-end handleCommand: .totalusers and .connectedusers aggregate live local + remote servers with ⏳ -> ✅', async () => {
  const origProbe = clusterBalancer.getOrProbeWorkers.bind(clusterBalancer);

  try {
    botDb.updateSetting(
      'cluster_worker_urls',
      'https://w2.alimd.test\nhttps://w3.alimd.test'
    );

    const reacts: string[] = [];
    const sock1: any = {
      user: { id: '923001111111:1@s.whatsapp.net' },
      sendMessage: async (_jid: string, payload: any) => {
        if (payload?.react?.text) reacts.push(payload.react.text);
      },
    };
    const sock2: any = {
      user: { id: '923002222222:1@s.whatsapp.net' },
    };

    setRuntimeSessionBridge({
      getLiveSessions: () => [
        { number: '923001111111', sock: sock1, getSock: () => sock1 },
        { number: '923002222222', sock: sock2, getSock: () => sock2 },
      ],
    } as any);

    (clusterBalancer as any).getOrProbeWorkers = async () => [
      {
        id: 'worker-2',
        name: 'Node 2',
        url: 'https://w2.alimd.test',
        isLocal: false,
        online: true,
        latencyMs: 64,
        activeSessions: 11,
        maxSessions: 50,
        memoryUsageMb: 180,
        detectedRamMb: 512,
        provider: 'Heroku',
        loadRatio: 0.22,
        lastCheckedAt: Date.now(),
      },
      {
        id: 'worker-3',
        name: 'Node 3',
        url: 'https://w3.alimd.test',
        isLocal: false,
        online: true,
        latencyMs: 92,
        activeSessions: 9,
        maxSessions: 50,
        memoryUsageMb: 170,
        detectedRamMb: 512,
        provider: 'Heroku',
        loadRatio: 0.18,
        lastCheckedAt: Date.now(),
      },
    ];

    const out = await handleCommand('.totalusers', {
      senderName: 'Ali',
      sock: sock1,
      remoteJid: '923001111111@s.whatsapp.net',
      rawMessage: {
        key: { remoteJid: '923001111111@s.whatsapp.net', id: 'cmd_totalusers_1' },
        message: { conversation: '.totalusers' },
      },
    });

    assert.ok(typeof out === 'string');
    assert.ok(out.includes('22 user(s)'), `Expected 2 local + 11 + 9 = 22 users, got:\n${out}`);
    assert.ok(out.includes('3 / 3'));
    assert.deepEqual(reacts, ['⏳', '✅']);

    // Verify alias `.connectedusers` works identically
    const aliasOut = await handleCommand('.connectedusers', {
      senderName: 'Ali',
      sock: sock1,
      remoteJid: '923001111111@s.whatsapp.net',
    });
    assert.ok(typeof aliasOut === 'string' && aliasOut.includes('22 user(s)'));
  } finally {
    (clusterBalancer as any).getOrProbeWorkers = origProbe;
  }
});

test('buildClusterUsersReportFromPrimaryStatus parses Primary /api/cluster/status payload cleanly', async () => {
  const { buildClusterUsersReportFromPrimaryStatus } = await import('./clusterUsersSummary');
  const parsed = buildClusterUsersReportFromPrimaryStatus({
    success: true,
    nodes: [
      { id: '1', name: 'Server 1 (Primary)', online: true, paired: 8, maxCapacity: 50, latency: 20, isPrimary: true },
      { id: '2', name: 'Server 2', online: true, paired: 15, maxCapacity: 50, latency: 75 },
      { id: '3', name: 'Server 3', online: false, paired: 0, maxCapacity: 50, latency: null },
    ],
  });
  assert.ok(parsed);
  assert.equal(parsed?.totalConnectedUsers, 23);
  assert.equal(parsed?.onlineServers, 2);
  assert.equal(parsed?.offlineServers, 1);
  assert.equal(parsed?.totalServers, 3);
  assert.equal(parsed?.freeSlots, 77);
});

test('buildClusterConnectedNumbersResult merges and deduplicates connected numbers across all servers', async () => {
  const { buildClusterConnectedNumbersResult } = await import('./clusterUsersSummary');
  const merged = buildClusterConnectedNumbersResult({
    localNumbers: ['923001111111', '923002222222'],
    localMaxSessions: 50,
    localIsPrimary: true,
    remoteWorkers: [
      {
        id: 'worker-2',
        name: 'Node 2',
        url: 'https://w2.alimd.test',
        isLocal: false,
        online: true,
        latencyMs: 50,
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
        name: 'Node 3',
        url: 'https://w3.alimd.test',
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
        error: 'Timeout',
      },
    ],
    remoteSessionResults: [
      {
        serverId: '2',
        serverName: 'Server 2',
        workerUrl: 'https://w2.alimd.test',
        online: true,
        activeCount: 2,
        sessions: [
          { phoneNumber: '923002222222', connectionStatus: 'open' } as any, // duplicate of local
          { phoneNumber: '923003333333', connectionStatus: 'open' } as any,
          { phoneNumber: '923004444444', connectionStatus: 'close' } as any, // disconnected -> skip
          { phoneNumber: '923005555555', connectionStatus: 'open' } as any,
        ],
      },
      {
        serverId: '3',
        serverName: 'Server 3',
        workerUrl: 'https://w3.alimd.test',
        online: false,
        activeCount: 0,
        sessions: [],
        error: 'Timeout',
      },
    ],
  });

  assert.equal(merged.totalConnected, 4);
  assert.deepEqual(merged.numbers, ['923001111111', '923002222222', '923003333333', '923005555555']);
  assert.equal(merged.onlineServers, 2);
  assert.equal(merged.offlineServers, 1);
  assert.equal(merged.servers[1].numbers.length, 2);
});

test('Admin Panel custom JS command can fetch all servers connected numbers via ctx.cluster.getAllNumbers()', async () => {
  const { executeJsCommand } = await import('../server/commandRunner');
  const sent: string[] = [];
  const mockSock: any = {
    user: { id: '923001111111:1@s.whatsapp.net' },
    sendMessage: async (_jid: string, content: any) => {
      if (content?.text) sent.push(content.text);
      return { key: { id: 'sent_1' } };
    },
  };

  const pluginCode = `
    module.exports = {
      name: 'allnums',
      async execute(sock, msg, args, ctx) {
        const data = await ctx.cluster.getAllNumbers();
        return ctx.reply('TOTAL=' + data.totalConnected + ' NUMS=' + data.numbers.join(','));
      }
    };
  `;

  const out = await executeJsCommand(
    pluginCode,
    mockSock,
    {
      id: 'm1',
      raw: { key: { remoteJid: '923001111111@s.whatsapp.net', id: 'm1' } },
      remoteJid: '923001111111@s.whatsapp.net',
      senderJid: '923001111111@s.whatsapp.net',
      senderName: 'Ali',
      text: '.allnums',
      isGroup: false,
    },
    [],
    {
      prefix: '.',
      botName: 'MR ALI MD',
      ownerName: 'Ali',
      uptimeSec: 100,
      formattedUptime: '1m',
      fetchClusterConnectedNumbers: async () => ({
        totalConnected: 3,
        totalServers: 2,
        onlineServers: 2,
        offlineServers: 0,
        numbers: ['923001111111', '923002222222', '923003333333'],
        sessions: [],
        servers: [],
      }),
    }
  );

  assert.equal(out, null);
  assert.equal(sent[0], 'TOTAL=3 NUMS=923001111111,923002222222,923003333333');
});
