import {
  FEI_COMMANDS_CATALOG,
  FEI_MENU_SECTIONS,
  normalizeSectionKey,
  type FeiCommandSpec,
  type FeiMenuSection,
} from '../bot/commandCatalog.ts';

export {
  FEI_COMMANDS_CATALOG,
  FEI_MENU_SECTIONS,
  normalizeSectionKey,
  type FeiCommandSpec,
  type FeiMenuSection,
};

const DEFAULT_OWNER_PROFILE_IMAGE_URL =
  '/assets/aistudio/file_00000000de588208b20749b6aeb2ed64_7f8debe1.png';

export function getOwnerProfileImageUrl(): string {
  if (typeof window !== 'undefined' && window.location) {
    const pathname = window.location.pathname || '';
    const hostname = (window.location.hostname || '').toLowerCase();
    if (pathname.startsWith('/bot-static')) {
      return '/bot-static/assets/alixbot-logo.png';
    }
    if (
      pathname.startsWith('/bot') ||
      Boolean((window as any).__HIDE_DEPLOY_BAR__) ||
      hostname.includes('alixbot.site') ||
      hostname.includes('aligillani.dev')
    ) {
      return '/bot/assets/alixbot-logo.png';
    }
  }
  return DEFAULT_OWNER_PROFILE_IMAGE_URL;
}

export const OWNER_PROFILE_IMAGE_URL = getOwnerProfileImageUrl();
export const ALIXBOT_BRAND_LOGO_URL = OWNER_PROFILE_IMAGE_URL;

export interface ClusterNodeInfo {
  id: string;
  name: string;
  host: string;
  online: boolean | null;
  latency: number | null;
  paired: number | null;
  maxCapacity: number;
  availableSlots: number;
  ramLabel?: string | null;
  isPrimary?: boolean;
}

export interface ClusterMetricsSummary {
  totalNodes: number;
  onlineCount: number;
  offlineCount: number;
  unknownCount: number;
  totalPaired: number;
  totalCapacity: number;
  availableSlots: number;
  averageLatencyMs: number | null;
}

export interface PortalCommandShortcut {
  cmd: string;
  desc: string;
  cat: 'Media' | 'AI' | 'GROUP' | 'Greetings';
  icon: string;
}

export const PORTAL_COMMAND_SHORTCUTS: PortalCommandShortcut[] = [
  { cmd: '.menu', desc: 'Open interactive menu across all 10 VIP categories', cat: 'Greetings', icon: '📋' },
  { cmd: '.swipemenu', desc: 'Open the 10-card uniform swipe carousel menu', cat: 'Greetings', icon: '🎠' },
  { cmd: '.pair <countrycode+number>', desc: 'Get an 8-digit WhatsApp pairing code in chat', cat: 'Greetings', icon: '🔗' },
  { cmd: '.ai <prompt>', desc: 'Ask AI assistants, GPT, Claude, or Gemini', cat: 'AI', icon: '🤖' },
  { cmd: '.play <song>', desc: 'Download music, videos, and social reels', cat: 'Media', icon: '📥' },
  { cmd: '.tagall', desc: 'Tag members and manage group protections', cat: 'GROUP', icon: '🛡️' },
];

export interface RealWorkerInput {
  online: boolean;
  latencyMs: number | null;
  activeSessions: number;
  maxSessions: number;
  provider?: string | null;
  ramLabel?: string | null;
}

/**
 * Builds real live server cluster records from the actual Primary server + configured Heroku workers.
 * Never fabricates demo/fake nodes.
 */
export function buildClusterNodes(options: {
  baseLatencyMs?: number;
  activePairedCount?: number;
  maxLocalCapacity?: number;
  primaryProvider?: string;
  primaryRamLabel?: string | null;
  botConnected?: boolean;
  workers?: RealWorkerInput[];
} = {}): ClusterNodeInfo[] {
  const primaryLatency =
    typeof options.baseLatencyMs === 'number' && options.baseLatencyMs > 0
      ? Math.round(options.baseLatencyMs)
      : 24;
  const primaryPaired = Math.max(0, Math.round(options.activePairedCount ?? 0));
  const primaryMax = Math.max(1, Math.round(options.maxLocalCapacity ?? 50));
  const primaryProvider = options.primaryProvider || 'Heroku';

  const primaryNode: ClusterNodeInfo = {
    id: '1',
    name: 'Server 1 (Primary)',
    host: `${primaryProvider} · Primary`,
    online: true,
    latency: primaryLatency,
    paired: primaryPaired,
    maxCapacity: primaryMax,
    availableSlots: Math.max(0, primaryMax - primaryPaired),
    ramLabel: options.primaryRamLabel ?? null,
    isPrimary: true,
  };

  const remoteNodes: ClusterNodeInfo[] = (options.workers || []).map((w, idx) => {
    const id = String(idx + 2);
    const isOnline = w.online === true;
    const paired = isOnline ? Math.max(0, Math.round(w.activeSessions || 0)) : 0;
    const maxCap = isOnline ? Math.max(1, Math.round(w.maxSessions || 0)) : 0;
    const providerLabel = w.provider && w.provider !== 'Offline' ? w.provider : 'Heroku';

    return {
      id,
      name: `Server ${id}`,
      host: isOnline ? `${providerLabel} · Worker` : 'Offline',
      online: isOnline,
      latency: isOnline && typeof w.latencyMs === 'number' ? Math.round(w.latencyMs) : null,
      paired,
      maxCapacity: maxCap,
      availableSlots: isOnline ? Math.max(0, maxCap - paired) : 0,
      ramLabel: isOnline ? (w.ramLabel ?? null) : null,
      isPrimary: false,
    };
  });

  return [primaryNode, ...remoteNodes];
}

/**
 * Computes aggregate live metrics (online count, offline count, total paired, total capacity,
 * available slots, and average latency) across real configured servers.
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

  const summedPaired = onlineNodes.reduce(
    (acc, n) => acc + (typeof n.paired === 'number' && Number.isFinite(n.paired) ? n.paired : 0),
    0
  );
  const totalPaired =
    typeof overrideTotalPaired === 'number' && Number.isFinite(overrideTotalPaired)
      ? overrideTotalPaired
      : summedPaired;

  const totalCapacity = onlineNodes.reduce(
    (acc, n) => acc + (typeof n.maxCapacity === 'number' && Number.isFinite(n.maxCapacity) ? n.maxCapacity : 0),
    0
  );

  const availableSlots = Math.max(0, totalCapacity - totalPaired);

  return {
    totalNodes: nodes.length,
    onlineCount: onlineNodes.length,
    offlineCount: offlineNodes.length,
    unknownCount: unknownNodes.length,
    totalPaired,
    totalCapacity,
    availableSlots,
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
  const cleanSection = normalizeSectionKey(sectionKey).toLowerCase();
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
  'swipemenu',
  'pair',
  'ping',
  'ai',
  'audio',
  'tiktok',
  'sticker',
  'tagall',
  'calc',
  'weather',
  'owner',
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
  matched?: boolean;
  matchedMethod?: 'code' | 'qr' | null;
  matchedAt?: number | null;
}

/**
 * Pure helper to determine whether an active pairing attempt (primary or secondary
 * "Pair Another Number") has completed based on privacy-safe backend status snapshots.
 * Never returns another user's phone number when targetPhone is specified.
 */
export function detectCompletedPairingEvent(
  status: PairingStatusCheckInput | null | undefined,
  attempt: ActivePairAttempt | null
): PairedEventSnapshot | null {
  if (!status || !attempt) return null;

  const targetDigits = String(attempt.targetPhone || '').replace(/\D/g, '');
  // Allow small clock skew between browser and backend server (up to 3s)
  const threshold = attempt.startedAt - 3000;

  // 0. Privacy-safe scoped confirmation returned by /api/pairing/status?phone=...&since=...
  if (status.matched === true) {
    const matchedAt = typeof status.matchedAt === 'number' && status.matchedAt > 0 ? status.matchedAt : Date.now();
    if (matchedAt >= threshold) {
      return {
        phoneNumber: targetDigits || 'WhatsApp Device',
        displayName: null,
        method: status.matchedMethod === 'qr' || attempt.method === 'qr' ? 'qr' : 'code',
        pairedAt: matchedAt,
      };
    }
  }

  // 1. Explicit lastPairedEvent recorded by backend (strictly matched to targetPhone when present)
  const evt = status.lastPairedEvent;
  if (evt && evt.phoneNumber && typeof evt.pairedAt === 'number' && evt.pairedAt >= threshold) {
    const evtDigits = String(evt.phoneNumber).replace(/\D/g, '');
    if (!targetDigits || evtDigits === targetDigits) {
      return {
        phoneNumber: evtDigits || evt.phoneNumber,
        displayName: evt.displayName || null,
        method: evt.method === 'qr' ? 'qr' : 'code',
        pairedAt: evt.pairedAt,
      };
    }
  }

  // 2. Fallback: primary bot transitioned from disconnected -> connected during this pairing attempt
  if (status.connected && !attempt.wasConnectedAtStart) {
    const connectedAt = typeof status.connectedAt === 'number' ? status.connectedAt : Date.now();
    if (connectedAt >= threshold) {
      const serverPhone = (status.phoneNumber || (status.userJid ? status.userJid.split('@')[0] : '')).replace(/\D/g, '');
      if (targetDigits && serverPhone && serverPhone !== targetDigits) {
        return null;
      }
      const phone = targetDigits || serverPhone;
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

