import {
  FEI_COMMANDS_CATALOG,
  FEI_MENU_SECTIONS,
  type FeiCommandSpec,
  type FeiMenuSection,
} from '../bot/commandCatalog.ts';

export {
  FEI_COMMANDS_CATALOG,
  FEI_MENU_SECTIONS,
  type FeiCommandSpec,
  type FeiMenuSection,
};

const DEFAULT_OWNER_PROFILE_IMAGE_URL =
  '/assets/aistudio/media-generation-i-have-provided-you-with-two-p-0-5019ea9d-5025-4684-9024-5178e6421f3a_57c743b8.webp';

export function getOwnerProfileImageUrl(): string {
  if (typeof window !== 'undefined' && window.location && window.location.pathname) {
    if (window.location.pathname.startsWith('/bot-static')) {
      return '/bot-static/assets/owner-avatar.webp';
    }
    if (window.location.pathname.startsWith('/bot')) {
      return '/bot/assets/owner-avatar.webp';
    }
  }
  return DEFAULT_OWNER_PROFILE_IMAGE_URL;
}

export const OWNER_PROFILE_IMAGE_URL = getOwnerProfileImageUrl();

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
 * Filters legacy command shortcuts by category ('All' or specific category).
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
 * Filters and searches the full 202-command catalog across the 18 menu sections.
 */
export function filterAndSearchFeiCommands(
  commands: FeiCommandSpec[],
  sectionKey: string = 'All',
  searchQuery: string = ''
): FeiCommandSpec[] {
  const cleanSection = String(sectionKey || 'All').trim().toLowerCase();
  const cleanSearch = String(searchQuery || '')
    .trim()
    .toLowerCase()
    .replace(/^[\.\!\#\/]+/, '');

  return commands.filter((cmd) => {
    if (cleanSection && cleanSection !== 'all') {
      if (cmd.sectionKey.toLowerCase() !== cleanSection) {
        return false;
      }
    }
    if (!cleanSearch) {
      return true;
    }
    const nameMatch = cmd.name.toLowerCase().includes(cleanSearch);
    const aliasMatch = cmd.aliases.some((a) => a.toLowerCase().includes(cleanSearch));
    const descMatch = cmd.description.toLowerCase().includes(cleanSearch);
    const usageMatch = cmd.usage.toLowerCase().includes(cleanSearch);
    const sectionMatch = cmd.sectionKey.toLowerCase().includes(cleanSearch);
    return nameMatch || aliasMatch || descMatch || usageMatch || sectionMatch;
  });
}

export const FEATURED_MAIN_COMMAND_NAMES: readonly string[] = [
  'menu',
  'alive',
  'ping',
  'pair',
  'ai',
  'flux',
  'play',
  'tiktok',
  'antidelete',
  'tagall',
  'weather',
  'autostatus',
];

/**
 * Returns the 12 core main commands shown on the Pairing Portal home view
 * before the user opens the dedicated All Commands Explorer page.
 */
export function getFeaturedMainCommands(
  commands: FeiCommandSpec[] = FEI_COMMANDS_CATALOG
): FeiCommandSpec[] {
  const byName = new Map(commands.map((c) => [c.name.toLowerCase(), c]));
  const featured: FeiCommandSpec[] = [];
  for (const name of FEATURED_MAIN_COMMAND_NAMES) {
    const found = byName.get(name.toLowerCase());
    if (found) featured.push(found);
  }
  return featured.length > 0 ? featured : commands.slice(0, 12);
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

export interface PairedEventSnapshot {
  phoneNumber: string;
  displayName?: string | null;
  method: 'code' | 'qr';
  pairedAt: number;
}

export interface ActivePairAttempt {
  startedAt: number;
  method: 'code' | 'qr';
  targetPhone: string | null;
  wasConnectedAtStart: boolean;
}

export interface PairingStatusCheckInput {
  connected?: boolean;
  phoneNumber?: string | null;
  userJid?: string | null;
  connectedAt?: number | null;
  lastPairedEvent?: PairedEventSnapshot | null;
}

/**
 * Pure helper to determine whether an active pairing attempt (primary or secondary
 * "Pair Another Number") has completed based on backend status snapshots.
 */
export function detectCompletedPairingEvent(
  status: PairingStatusCheckInput | null | undefined,
  attempt: ActivePairAttempt | null
): PairedEventSnapshot | null {
  if (!status || !attempt) return null;

  // Allow small clock skew between browser and backend server (up to 3s)
  const threshold = attempt.startedAt - 3000;

  // 1. Explicit lastPairedEvent recorded by backend (supports both primary & secondary/multi-device pairing)
  const evt = status.lastPairedEvent;
  if (evt && evt.phoneNumber && typeof evt.pairedAt === 'number' && evt.pairedAt >= threshold) {
    return {
      phoneNumber: String(evt.phoneNumber).replace(/\D/g, '') || evt.phoneNumber,
      displayName: evt.displayName || null,
      method: evt.method === 'qr' ? 'qr' : 'code',
      pairedAt: evt.pairedAt,
    };
  }

  // 2. Fallback: primary bot transitioned from disconnected -> connected during this pairing attempt
  if (status.connected && !attempt.wasConnectedAtStart) {
    const connectedAt = typeof status.connectedAt === 'number' ? status.connectedAt : Date.now();
    if (connectedAt >= threshold) {
      const phone =
        (status.phoneNumber || (status.userJid ? status.userJid.split('@')[0] : '') || attempt.targetPhone || '')
          .replace(/\D/g, '');
      if (phone) {
        return {
          phoneNumber: phone,
          displayName: null,
          method: attempt.method,
          pairedAt: connectedAt,
        };
      }
    }
  }

  return null;
}

