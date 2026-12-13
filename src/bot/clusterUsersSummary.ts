/**
 * Cluster Connected Users Aggregator & Formatter
 * ===============================================
 * Powers `.totalusers` (aliases: `.connectedusers`, `.allusers`, `.botusers`,
 * `.liveusers`, `.clusterusers`, `.userscount`) so users/owners can see the live
 * total connected WhatsApp users across Primary + ALL Worker servers in one command.
 */

import type {
  ClusterWorkerNodeStatus,
  WorkerSessionsFetchResult,
} from '../server/clusterBalancer.ts';

export interface ClusterConnectedNumberEntry {
  phoneNumber: string;
  serverName: string;
  serverId: string;
  status: string;
  isLocal: boolean;
}

export interface ClusterConnectedServerNumbers {
  serverId: string;
  serverName: string;
  online: boolean;
  connectedCount: number;
  maxSessions: number;
  numbers: string[];
  error?: string;
}

export interface ClusterConnectedNumbersResult {
  totalConnected: number;
  totalServers: number;
  onlineServers: number;
  offlineServers: number;
  numbers: string[];
  sessions: ClusterConnectedNumberEntry[];
  servers: ClusterConnectedServerNumbers[];
}

export interface ClusterServerUsersRow {
  serverLabel: string;
  url: string;
  isLocal: boolean;
  isPrimary: boolean;
  online: boolean;
  connectedUsers: number;
  registeredUsers: number;
  maxSessions: number;
  latencyMs: number | null;
  provider: string;
  error?: string;
}

export interface ClusterUsersReport {
  totalConnectedUsers: number;
  totalRegisteredUsers: number;
  totalCapacity: number;
  freeSlots: number;
  onlineServers: number;
  offlineServers: number;
  totalServers: number;
  servers: ClusterServerUsersRow[];
}

export function buildClusterUsersReport(params: {
  localConnectedUsers: number;
  localRegisteredUsers?: number;
  localMaxSessions: number;
  localOrigin?: string;
  localProvider?: string;
  localIsPrimary?: boolean;
  primaryUrl?: string;
  remoteWorkers: ClusterWorkerNodeStatus[];
}): ClusterUsersReport {
  const localConnected = Math.max(0, Math.floor(Number(params.localConnectedUsers || 0)));
  const localRegistered = Math.max(
    localConnected,
    Math.floor(Number(params.localRegisteredUsers ?? localConnected))
  );
  const localMax = Math.max(1, Math.floor(Number(params.localMaxSessions || 50)));
  const normPrimary = String(params.primaryUrl || '').trim().replace(/\/+$/, '').toLowerCase();
  const normLocal = String(params.localOrigin || '').trim().replace(/\/+$/, '').toLowerCase();

  const localIsPrimary =
    typeof params.localIsPrimary === 'boolean'
      ? params.localIsPrimary
      : !normPrimary || !normLocal || normLocal === normPrimary;

  const localRow: ClusterServerUsersRow = {
    serverLabel: localIsPrimary ? 'Server 1 (Primary)' : 'This Server (Local)',
    url: String(params.localOrigin || '').trim(),
    isLocal: true,
    isPrimary: localIsPrimary,
    online: true,
    connectedUsers: localConnected,
    registeredUsers: localRegistered,
    maxSessions: localMax,
    latencyMs: 0,
    provider: String(params.localProvider || 'Primary').trim() || 'Primary',
  };

  const remoteRows: ClusterServerUsersRow[] = [];
  const seenUrls = new Set<string>();
  if (normLocal) seenUrls.add(normLocal);

  let workerNumber = localIsPrimary ? 2 : 2;
  for (const w of params.remoteWorkers || []) {
    if (!w) continue;
    const cleanUrl = String(w.url || '').trim().replace(/\/+$/, '');
    const key = cleanUrl.toLowerCase();
    if (key && seenUrls.has(key)) continue;
    if (key) seenUrls.add(key);

    const isRemotePrimary = Boolean(normPrimary && key && key === normPrimary && !localIsPrimary);
    const connected = w.online ? Math.max(0, Math.floor(Number(w.activeSessions || 0))) : 0;
    const registered = w.online
      ? Math.max(connected, Math.floor(Number(w.registeredSessions ?? connected)))
      : 0;
    const maxCap = w.online ? Math.max(1, Math.floor(Number(w.maxSessions || 50))) : 0;

    remoteRows.push({
      serverLabel: isRemotePrimary ? 'Server 1 (Primary)' : `Server ${workerNumber++}`,
      url: cleanUrl,
      isLocal: false,
      isPrimary: isRemotePrimary,
      online: Boolean(w.online),
      connectedUsers: connected,
      registeredUsers: registered,
      maxSessions: maxCap,
      latencyMs: typeof w.latencyMs === 'number' && Number.isFinite(w.latencyMs) ? Math.round(w.latencyMs) : null,
      provider: String(w.provider || (w.online ? 'Worker' : 'Offline')).trim(),
      error: w.error,
    });
  }

  // Keep Primary at the top, then remaining servers in order
  const servers = [localRow, ...remoteRows].sort((a, b) => {
    if (a.isPrimary !== b.isPrimary) return a.isPrimary ? -1 : 1;
    if (a.isLocal !== b.isLocal) return a.isLocal ? -1 : 1;
    return 0;
  });

  // Re-number cleanly so Server 1 (Primary), Server 2, Server 3... always read nicely
  let nextIdx = 2;
  for (const row of servers) {
    if (row.isPrimary) {
      row.serverLabel = row.isLocal ? 'Server 1 (Primary • This)' : 'Server 1 (Primary)';
    } else {
      const tag = row.isLocal ? ' • This' : '';
      row.serverLabel = `Server ${nextIdx++}${tag}`;
    }
  }

  let totalConnectedUsers = 0;
  let totalRegisteredUsers = 0;
  let totalCapacity = 0;
  let onlineServers = 0;
  let offlineServers = 0;

  for (const row of servers) {
    if (row.online) {
      onlineServers += 1;
      totalConnectedUsers += row.connectedUsers;
      totalRegisteredUsers += row.registeredUsers;
      totalCapacity += row.maxSessions;
    } else {
      offlineServers += 1;
    }
  }

  const freeSlots = Math.max(0, totalCapacity - totalConnectedUsers);

  return {
    totalConnectedUsers,
    totalRegisteredUsers,
    totalCapacity,
    freeSlots,
    onlineServers,
    offlineServers,
    totalServers: servers.length,
    servers,
  };
}

/**
 * Converts a Primary server's `/api/cluster/status` or `/api/cluster/ping` JSON response
 * into a unified `ClusterUsersReport` so Worker nodes always see every server in the cluster.
 */
export function buildClusterUsersReportFromPrimaryStatus(payload: any): ClusterUsersReport | null {
  if (!payload || typeof payload !== 'object' || !Array.isArray(payload.nodes) || payload.nodes.length === 0) {
    return null;
  }

  const servers: ClusterServerUsersRow[] = payload.nodes.map((n: any, idx: number) => {
    const online = n?.online === true;
    const connected = online ? Math.max(0, Math.floor(Number(n?.paired || 0))) : 0;
    const maxCap = online ? Math.max(1, Math.floor(Number(n?.maxCapacity || 50))) : 0;
    const isPrimary = Boolean(n?.isPrimary || idx === 0);
    const label =
      String(n?.name || '').trim() ||
      (isPrimary ? 'Server 1 (Primary)' : `Server ${idx + 1}`);
    return {
      serverLabel: label,
      url: '',
      isLocal: false,
      isPrimary,
      online,
      connectedUsers: connected,
      registeredUsers: connected,
      maxSessions: maxCap,
      latencyMs: typeof n?.latency === 'number' && Number.isFinite(n.latency) ? Math.round(n.latency) : null,
      provider: String(n?.host || (online ? 'Cluster' : 'Offline')).trim(),
    };
  });

  let totalConnectedUsers = 0;
  let totalCapacity = 0;
  let onlineServers = 0;
  let offlineServers = 0;
  for (const s of servers) {
    if (s.online) {
      onlineServers += 1;
      totalConnectedUsers += s.connectedUsers;
      totalCapacity += s.maxSessions;
    } else {
      offlineServers += 1;
    }
  }

  return {
    totalConnectedUsers,
    totalRegisteredUsers: totalConnectedUsers,
    totalCapacity,
    freeSlots: Math.max(0, totalCapacity - totalConnectedUsers),
    onlineServers,
    offlineServers,
    totalServers: servers.length,
    servers,
  };
}

export function formatClusterUsersMessage(
  report: ClusterUsersReport,
  options: { botName?: string; prefix?: string } = {}
): string {
  const botName = String(options.botName || 'MR ALI MD').trim() || 'MR ALI MD';
  const prefix = String(options.prefix || '.').trim() || '.';

  const lines: string[] = [
    `╭───〔 👥 *TOTAL CONNECTED USERS* 〕`,
    `│ 🟢 *Live Connected:* ${report.totalConnectedUsers} user(s)`,
    `│ 🌐 *Servers Online:* ${report.onlineServers} / ${report.totalServers}`,
    `│ 📦 *Total Slots:* ${report.totalConnectedUsers} / ${report.totalCapacity} (${report.freeSlots} free)`,
    `├────────────────────────`,
  ];

  for (const srv of report.servers) {
    if (srv.online) {
      const ping = srv.latencyMs && srv.latencyMs > 0 ? ` • ${srv.latencyMs}ms` : '';
      lines.push(
        `│ 🟢 *${srv.serverLabel}:* ${srv.connectedUsers}/${srv.maxSessions} users${ping}`
      );
    } else {
      lines.push(`│ 🔴 *${srv.serverLabel}:* Offline`);
    }
  }

  lines.push(`╰────────────────────────`);

  if (report.offlineServers > 0) {
    lines.push(
      ``,
      `⚠️ _${report.offlineServers} server(s) currently offline/unreachable._`
    );
  }

  lines.push(
    ``,
    `🔄 _Refresh anytime with_ \`${prefix}totalusers\``,
    `> ⚡ _Powered by ${botName}_`
  );

  return lines.join('\n');
}

/**
 * Pure aggregator for Admin Panel custom commands (`ctx.cluster.getAllNumbers()`):
 * merges live connected WhatsApp numbers from THIS server + all online Worker servers,
 * deduplicating phone numbers while preserving per-server grouping.
 */
export function buildClusterConnectedNumbersResult(params: {
  localNumbers: string[];
  localMaxSessions: number;
  localIsPrimary?: boolean;
  remoteWorkers: ClusterWorkerNodeStatus[];
  remoteSessionResults: WorkerSessionsFetchResult[];
}): ClusterConnectedNumbersResult {
  const cleanPhone = (raw?: string | null): string =>
    String(raw || '')
      .split(':')[0]
      .split('@')[0]
      .replace(/\D/g, '');

  const seenGlobal = new Set<string>();
  const allNumbers: string[] = [];
  const allSessions: ClusterConnectedNumberEntry[] = [];
  const servers: ClusterConnectedServerNumbers[] = [];

  const localServerName = params.localIsPrimary !== false ? 'Server 1 (Primary)' : 'This Server (Local)';
  const localUnique: string[] = [];
  for (const raw of params.localNumbers || []) {
    const num = cleanPhone(raw);
    if (!num || seenGlobal.has(num)) continue;
    seenGlobal.add(num);
    localUnique.push(num);
    allNumbers.push(num);
    allSessions.push({
      phoneNumber: num,
      serverName: localServerName,
      serverId: '1',
      status: 'open',
      isLocal: true,
    });
  }

  servers.push({
    serverId: '1',
    serverName: localServerName,
    online: true,
    connectedCount: localUnique.length,
    maxSessions: Math.max(1, Math.floor(Number(params.localMaxSessions || 50))),
    numbers: localUnique,
  });

  const workerStatusByUrl = new Map<string, ClusterWorkerNodeStatus>();
  for (const w of params.remoteWorkers || []) {
    if (w?.url) {
      workerStatusByUrl.set(w.url.trim().replace(/\/+$/, '').toLowerCase(), w);
    }
  }

  let onlineServers = 1;
  let offlineServers = 0;

  (params.remoteSessionResults || []).forEach((res, idx) => {
    const serverId = String(res?.serverId || idx + 2);
    const serverName = String(res?.serverName || `Server ${serverId}`);
    const urlKey = String(res?.workerUrl || '').trim().replace(/\/+$/, '').toLowerCase();
    const health = urlKey ? workerStatusByUrl.get(urlKey) : undefined;
    const isOnline = Boolean(res?.online || health?.online);
    const maxCap = Math.max(1, Math.floor(Number(health?.maxSessions || 50)));

    if (!isOnline) {
      offlineServers += 1;
      servers.push({
        serverId,
        serverName,
        online: false,
        connectedCount: 0,
        maxSessions: 0,
        numbers: [],
        error: res?.error || health?.error || 'Offline',
      });
      return;
    }

    onlineServers += 1;
    const srvNums: string[] = [];
    for (const s of Array.isArray(res?.sessions) ? res.sessions : []) {
      const status = String((s as any)?.connectionStatus || (s as any)?.status || '').toLowerCase();
      if (status && status !== 'open' && status !== 'connected') continue;
      const num = cleanPhone((s as any)?.phoneNumber || (s as any)?.phone || (s as any)?.number);
      if (!num || seenGlobal.has(num)) continue;
      seenGlobal.add(num);
      srvNums.push(num);
      allNumbers.push(num);
      allSessions.push({
        phoneNumber: num,
        serverName,
        serverId,
        status: 'open',
        isLocal: false,
      });
    }

    servers.push({
      serverId,
      serverName,
      online: true,
      connectedCount: Math.max(srvNums.length, Number(res?.activeCount || health?.activeSessions || 0)),
      maxSessions: maxCap,
      numbers: srvNums,
      ...(res?.error ? { error: res.error } : {}),
    });
  });

  return {
    totalConnected: allNumbers.length,
    totalServers: servers.length,
    onlineServers,
    offlineServers,
    numbers: allNumbers,
    sessions: allSessions,
    servers,
  };
}

