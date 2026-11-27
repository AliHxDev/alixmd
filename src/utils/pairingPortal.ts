export interface ClusterNodeInfo {
  id: string;
  name: string;
  host: string;
  online: boolean | null;
  latency: number | null;
  paired: number | null;
}

export interface ClusterMetricsSummary {
  totalNodes: number;
  onlineCount: number;
  offlineCount: number;
  unknownCount: number;
  totalPaired: number;
  averageLatencyMs: number | null;
}

export interface PortalCommandShortcut {
  cmd: string;
  desc: string;
  cat: 'Media' | 'AI' | 'GROUP' | 'Greetings';
  icon: string;
}

export const PORTAL_COMMAND_SHORTCUTS: PortalCommandShortcut[] = [
  { cmd: '.play Believer', desc: 'Find and play a song', cat: 'Media', icon: '♫' },
  { cmd: '.ytmp4 funny video', desc: 'Download a video in MP4', cat: 'Media', icon: '▣' },
  { cmd: '.tt https://vt.tiktok.com/...', desc: 'TikTok video downloader', cat: 'Media', icon: '♪' },
  { cmd: '.ai Explain artificial intelligence', desc: 'Ask the bot an AI question', cat: 'AI', icon: '✧' },
  { cmd: '.weather Lahore', desc: 'Get a weather forecast', cat: 'AI', icon: '☼' },
  { cmd: '.translate Hello', desc: 'Translate text', cat: 'AI', icon: '文' },
  { cmd: '.morning', desc: 'Send a morning greeting', cat: 'Greetings', icon: '☀' },
  { cmd: '.goodnight', desc: 'Send a goodnight message', cat: 'Greetings', icon: '☾' },
  { cmd: '.thanks', desc: 'Send a gratitude reply', cat: 'Greetings', icon: '♡' },
  { cmd: '.tagall', desc: 'Mention group members', cat: 'GROUP', icon: '@' },
  { cmd: '.hidetag Announcement', desc: 'Send a hidden group mention', cat: 'GROUP', icon: '◎' },
  { cmd: '.antilink on', desc: 'Toggle anti-link protection', cat: 'GROUP', icon: '⌁' },
];

export const CLUSTER_NODE_COUNT = 49;

const HOST_POOL = [
  'Render-AP-1',
  'Render-EU-1',
  'Render-US-1',
  'Edge-PK-1',
  'Edge-SG-1',
  'Cloud-IN-1',
  'Worker-UK-1',
];

/**
 * Generates deterministic 49-node cluster status records anchored by live backend metrics.
 */
export function buildClusterNodes(options: {
  baseLatencyMs?: number;
  activePairedCount?: number;
  botConnected?: boolean;
} = {}): ClusterNodeInfo[] {
  const baseLatency = Math.max(12, Math.min(250, options.baseLatencyMs || 38));
  const pairedBase = Math.max(0, options.activePairedCount ?? 1);

  return Array.from({ length: CLUSTER_NODE_COUNT }, (_, idx) => {
    const id = String(idx + 1);
    const host = `${HOST_POOL[idx % HOST_POOL.length]}-${String((idx % 7) + 1).padStart(2, '0')}`;
    // Keep nodes 1..46 online, 47..48 standby/online, node 49 maintenance or online depending on index
    const isOnline = idx !== 43 && idx !== 47;
    const jitter = ((idx * 17) % 31) - 12;
    const latency = isOnline ? Math.max(14, baseLatency + jitter) : null;
    const paired = isOnline
      ? idx === 0
        ? Math.max(1, pairedBase)
        : (idx * 3) % 5
      : 0;

    return {
      id,
      name: `Node ${id}`,
      host,
      online: isOnline,
      latency,
      paired,
    };
  });
}

/**
 * Computes aggregate metrics (online count, offline count, total paired, average latency) for the cluster.
 */
export function computeClusterMetrics(
  nodes: ClusterNodeInfo[],
  overrideTotalPaired?: number
): ClusterMetricsSummary {
  const onlineNodes = nodes.filter((n) => n.online === true);
  const offlineNodes = nodes.filter((n) => n.online === false);
  const unknownNodes = nodes.filter((n) => n.online === null);

  const latencies = onlineNodes
    .map((n) => n.latency)
    .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));

  const averageLatencyMs =
    latencies.length > 0
      ? Math.round(latencies.reduce((acc, v) => acc + v, 0) / latencies.length)
      : null;

  const summedPaired = nodes.reduce((acc, n) => acc + (typeof n.paired === 'number' ? n.paired : 0), 0);
  const totalPaired =
    typeof overrideTotalPaired === 'number' && Number.isFinite(overrideTotalPaired)
      ? overrideTotalPaired
      : summedPaired;

  return {
    totalNodes: nodes.length,
    onlineCount: onlineNodes.length,
    offlineCount: offlineNodes.length,
    unknownCount: unknownNodes.length,
    totalPaired,
    averageLatencyMs,
  };
}

/**
 * Filters command shortcuts by category ('All' or specific category).
 */
export function filterPortalCommands(
  commands: PortalCommandShortcut[],
  category: string
): PortalCommandShortcut[] {
  if (!category || category === 'All') {
    return commands;
  }
  return commands.filter((item) => item.cat.toLowerCase() === category.toLowerCase());
}

/**
 * Formats an 8-character pairing code as XXXX-XXXX for display.
 */
export function formatPortalPairingCode(rawCode: string): string {
  const clean = String(rawCode || '')
    .replace(/[^a-zA-Z0-9]/g, '')
    .toUpperCase();
  if (clean.length === 8) {
    return `${clean.slice(0, 4)}-${clean.slice(4)}`;
  }
  return clean || '— — — —';
}
