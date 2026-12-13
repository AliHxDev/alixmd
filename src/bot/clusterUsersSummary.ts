/**
 * Cluster Connected Users Aggregator & Formatter
 * ===============================================
 * Powers `.totalusers` (aliases: `.connectedusers`, `.allusers`, `.botusers`,
 * `.liveusers`, `.clusterusers`, `.userscount`) so users/owners can see the live
 * total connected WhatsApp users across Primary + ALL Worker servers in one command.
 */

import type { ClusterWorkerNodeStatus } from '../server/clusterBalancer.ts';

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
