import fs from 'fs';
import os from 'os';
import axios from 'axios';

export type RamDetectionSource =
  | 'override'
  | 'cgroup-v2'
  | 'cgroup-v1'
  | 'heroku-memory-available'
  | 'web-memory'
  | 'os-totalmem';

export interface ServerHardwareProfile {
  provider: 'Heroku' | 'High-RAM-VPS' | 'Cloud-VPS';
  detectedRamMb: number;
  hostTotalRamMb: number;
  dynoName: string;
  ramSource: RamDetectionSource;
  is16GbTier: boolean;
  isLowRam512MbTier: boolean;
  ramShieldTargetCeilingMb: number;
  elevatedRssMb: number;
  criticalRssMb: number;
  elevatedHeapMb: number;
  criticalHeapMb: number;
  recommendedMaxSessions: number;
  cpuCores: number;
}

export interface ClusterWorkerNodeStatus {
  id: string;
  name: string;
  url: string;
  isLocal: boolean;
  online: boolean;
  latencyMs: number | null;
  activeSessions: number;
  maxSessions: number;
  memoryUsageMb: number | null;
  detectedRamMb: number | null;
  provider: string;
  loadRatio: number;
  lastCheckedAt: number;
  error?: string;
}

export interface ClusterRoutingDecision {
  target: 'local' | 'remote';
  nodeId: string;
  nodeName: string;
  workerUrl?: string;
  reason: string;
}

/**
 * Formats RAM in MB into a clean human-readable label (e.g. "2.5 GB (2,560 MB)" or "512 MB").
 */
export function formatRamLabel(ramMb: number): string {
  const safeMb = Math.max(0, Math.round(ramMb));
  if (safeMb >= 1024) {
    const gb = safeMb / 1024;
    const gbText = Number.isInteger(gb) ? String(gb) : gb.toFixed(1);
    return `${gbText} GB (${safeMb.toLocaleString()} MB)`;
  }
  return `${safeMb} MB`;
}

/**
 * Reads the true container/dyno memory limit in bytes along with its source.
 * Priority order:
 *   1. Explicit user overrides (CONTAINER_RAM_MB / SERVER_RAM_MB / RAM_LIMIT_MB)
 *   2. Real container cgroup v2 (/sys/fs/cgroup/memory.max) or cgroup v1 (memory.limit_in_bytes)
 *      combined with Heroku's official MEMORY_AVAILABLE (actual dyno RAM in MB)
 *   3. WEB_MEMORY fallback ONLY when neither cgroup nor MEMORY_AVAILABLE is present
 *      (Heroku's Node buildpack defaults WEB_MEMORY=512 even on 1GB/2.5GB/14GB dynos!)
 *   4. os.totalmem()
 */
export function readContainerMemoryLimitDetails(options?: {
  cgroupV2Text?: string | null;
  cgroupV1Text?: string | null;
  osTotalMemBytes?: number;
  env?: NodeJS.ProcessEnv;
}): { bytes: number; source: RamDetectionSource } {
  const env = options?.env ?? process.env;
  const osTotal = options?.osTotalMemBytes ?? os.totalmem();

  // 1. Respect explicit user-configured overrides ONLY (never Heroku's default WEB_MEMORY=512)
  const explicitMb = Number(
    env.CONTAINER_RAM_MB || env.SERVER_RAM_MB || env.RAM_LIMIT_MB || 0
  );
  if (Number.isFinite(explicitMb) && explicitMb >= 256) {
    return { bytes: explicitMb * 1024 * 1024, source: 'override' };
  }

  const parseCgroupBytes = (raw?: string | null): number | null => {
    if (!raw) return null;
    const clean = raw.trim();
    if (!clean || clean === 'max') return null;
    const val = Number(clean);
    if (!Number.isFinite(val) || val < 128 * 1024 * 1024 || val > 512 * 1024 * 1024 * 1024) {
      return null;
    }
    return val;
  };

  let v2Raw = options?.cgroupV2Text;
  if (v2Raw === undefined) {
    try {
      if (fs.existsSync('/sys/fs/cgroup/memory.max')) {
        v2Raw = fs.readFileSync('/sys/fs/cgroup/memory.max', 'utf-8');
      }
    } catch {
      v2Raw = null;
    }
  }
  const v2Bytes = parseCgroupBytes(v2Raw);

  let v1Raw = options?.cgroupV1Text;
  if (v1Raw === undefined && !v2Bytes) {
    try {
      if (fs.existsSync('/sys/fs/cgroup/memory/memory.limit_in_bytes')) {
        v1Raw = fs.readFileSync('/sys/fs/cgroup/memory/memory.limit_in_bytes', 'utf-8');
      }
    } catch {
      v1Raw = null;
    }
  }
  const v1Bytes = !v2Bytes ? parseCgroupBytes(v1Raw) : null;

  // Heroku's official dyno RAM env var (actual dyno quota in MB: 512, 1024, 2560, 14336, etc.)
  const herokuAvailableMb = Number(env.MEMORY_AVAILABLE || 0);
  const herokuAvailableBytes =
    Number.isFinite(herokuAvailableMb) && herokuAvailableMb >= 256
      ? herokuAvailableMb * 1024 * 1024
      : null;

  // 2. Real cgroup v2/v1 limit (if MEMORY_AVAILABLE is also present and larger, trust the higher true dyno limit)
  if (v2Bytes) {
    const cappedV2 = Math.min(v2Bytes, osTotal);
    if (herokuAvailableBytes && herokuAvailableBytes > cappedV2) {
      return { bytes: Math.min(herokuAvailableBytes, osTotal), source: 'heroku-memory-available' };
    }
    return { bytes: cappedV2, source: 'cgroup-v2' };
  }

  if (v1Bytes) {
    const cappedV1 = Math.min(v1Bytes, osTotal);
    if (herokuAvailableBytes && herokuAvailableBytes > cappedV1) {
      return { bytes: Math.min(herokuAvailableBytes, osTotal), source: 'heroku-memory-available' };
    }
    return { bytes: cappedV1, source: 'cgroup-v1' };
  }

  // 3. Heroku MEMORY_AVAILABLE when cgroup is unbounded ('max') or unreadable
  if (herokuAvailableBytes) {
    return { bytes: Math.min(herokuAvailableBytes, osTotal), source: 'heroku-memory-available' };
  }

  // 4. WEB_MEMORY only if explicitly set above default or no host RAM info available
  const webMemoryMb = Number(env.WEB_MEMORY || 0);
  const isHerokuEnv = Boolean(env.DYNO || env.HEROKU_APP_NAME || env.HEROKU_SLUG_COMMIT);
  if (Number.isFinite(webMemoryMb) && webMemoryMb >= 256 && (!isHerokuEnv || webMemoryMb > 512)) {
    return { bytes: Math.min(webMemoryMb * 1024 * 1024, osTotal), source: 'web-memory' };
  }

  // 5. Fallback to full OS total RAM
  return { bytes: osTotal, source: 'os-totalmem' };
}

/**
 * Reads the container memory limit (cgroup v2/v1, Heroku MEMORY_AVAILABLE, or os.totalmem())
 * without being falsely clamped to Heroku buildpack's default WEB_MEMORY=512.
 */
export function readContainerMemoryLimitBytes(options?: {
  cgroupV2Text?: string | null;
  cgroupV1Text?: string | null;
  osTotalMemBytes?: number;
  env?: NodeJS.ProcessEnv;
}): number {
  return readContainerMemoryLimitDetails(options).bytes;
}

/**
 * Auto-detects the Heroku dyno or host hardware profile in Full-Speed Uncapped mode
 * (no artificial 350MB RAM shield or 20-session choke).
 */
export function detectServerHardwareProfile(options?: {
  cgroupV2Text?: string | null;
  cgroupV1Text?: string | null;
  osTotalMemBytes?: number;
  cpuCores?: number;
  env?: NodeJS.ProcessEnv;
}): ServerHardwareProfile {
  const env = options?.env ?? process.env;
  const osTotal = options?.osTotalMemBytes ?? os.totalmem();
  const { bytes: memBytes, source: ramSource } = readContainerMemoryLimitDetails(options);
  const detectedRamMb = Math.max(512, Math.round(memBytes / (1024 * 1024)));
  const hostTotalRamMb = Math.max(detectedRamMb, Math.round(osTotal / (1024 * 1024)));
  const cpuCores = options?.cpuCores ?? Math.max(1, os.cpus()?.length || 1);
  const dynoName = String(env.DYNO || '').trim();

  let provider: ServerHardwareProfile['provider'] = 'Cloud-VPS';
  if (env.DYNO || env.HEROKU_APP_NAME || env.HEROKU_SLUG_COMMIT) {
    provider = 'Heroku';
  } else if (detectedRamMb >= 12000) {
    provider = 'High-RAM-VPS';
  }

  const is16GbTier = detectedRamMb >= 12000;
  const isLowRam512MbTier = false; // Artificial low-RAM throttling disabled for full speed

  const recommendedMaxSessions =
    detectedRamMb >= 12000
      ? 1000
      : detectedRamMb >= 4096
      ? 500
      : detectedRamMb >= 2048
      ? 250
      : 100;

  return {
    provider,
    detectedRamMb,
    hostTotalRamMb,
    dynoName,
    ramSource,
    is16GbTier,
    isLowRam512MbTier,
    ramShieldTargetCeilingMb: Math.round(detectedRamMb * 0.92),
    elevatedRssMb: Math.round(detectedRamMb * 0.88),
    criticalRssMb: Math.round(detectedRamMb * 0.95),
    elevatedHeapMb: Math.round(detectedRamMb * 0.85),
    criticalHeapMb: Math.round(detectedRamMb * 0.92),
    recommendedMaxSessions,
    cpuCores,
  };
}

/**
 * Parses a raw newline/comma/semicolon-separated string of cluster worker URLs
 * into clean, deduplicated `https://...` base origins (excluding the local server's own origin).
 */
export function parseClusterWorkerUrls(rawInput?: string | null, selfOrigin?: string | null): string[] {
  if (!rawInput || typeof rawInput !== 'string') return [];
  const normalizedSelf = normalizeWorkerBaseUrl(selfOrigin || '');
  const parts = rawInput
    .split(/[\r\n,;]+/)
    .map((s) => normalizeWorkerBaseUrl(s))
    .filter((s): s is string => Boolean(s));

  const unique: string[] = [];
  const seen = new Set<string>();
  for (const url of parts) {
    if (normalizedSelf && url.toLowerCase() === normalizedSelf.toLowerCase()) continue;
    const key = url.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      unique.push(url);
    }
  }
  return unique;
}

/**
 * Resolves the active raw cluster worker URLs string:
 * - If the Admin Panel has explicitly saved `cluster_worker_urls` in DB (even as "" after deleting all workers),
 *   always honor the DB value so deleted workers are NEVER resurrected from env vars.
 * - Falls back to `process.env.CLUSTER_WORKER_URLS` only when the DB setting has never been saved yet (`undefined`/`null`).
 */
export function resolveEffectiveClusterWorkerUrls(
  dbValue?: string | null,
  envValue: string | undefined = process.env.CLUSTER_WORKER_URLS
): string {
  if (typeof dbValue === 'string') {
    return dbValue.trim();
  }
  return typeof envValue === 'string' ? envValue.trim() : '';
}

export function normalizeWorkerBaseUrl(rawUrl: string): string {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return '';
  const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const u = new URL(withProto);
    if (!u.hostname || u.hostname.includes(' ') || !u.hostname.includes('.')) return '';
    return `${u.protocol}//${u.host}`.replace(/\/+$/, '');
  } catch {
    return '';
  }
}

/**
 * Resolves the effective maximum sessions allowed on the local node,
 * respecting any explicit admin override (`max_local_sessions`) or falling back
 * to the auto-detected hardware profile capacity.
 */
export function resolveEffectiveLocalMaxSessions(
  maxLocalSessionsSetting?: string | null,
  profile: ServerHardwareProfile = detectServerHardwareProfile()
): number {
  const clean = String(maxLocalSessionsSetting || '').trim().toLowerCase();
  if (!clean || clean === 'auto' || clean === '0') {
    return profile.recommendedMaxSessions;
  }
  const parsed = parseInt(clean, 10);
  if (Number.isFinite(parsed) && parsed >= 2 && parsed <= 1000) {
    return parsed;
  }
  return profile.recommendedMaxSessions;
}

/**
 * Pure load-balancing router that decides whether a pairing request for `phone`
 * should be handled by the local server or forwarded to a remote worker node
 * in the Multi-Server Cluster Pool.
 */
export function selectClusterNodeForPairing(params: {
  phone: string;
  strategy: 'least_loaded' | 'fill_local_first';
  localNode: {
    activeSessions: number;
    maxSessions: number;
    memoryPressure: 'normal' | 'elevated' | 'critical';
    hasPhonePairedLocally: boolean;
  };
  remoteWorkers: ClusterWorkerNodeStatus[];
  stickyPhoneWorkerMap?: Map<string, string>;
}): ClusterRoutingDecision {
  const cleanPhone = String(params.phone || '').replace(/\D/g, '');

  // 1. Sticky affinity: if this phone is already active on the local node, keep it local
  if (params.localNode.hasPhonePairedLocally) {
    return {
      target: 'local',
      nodeId: 'local',
      nodeName: 'Node 1 (Primary Local)',
      reason: 'Sticky session: phone is already registered on local node',
    };
  }

  // 2. Sticky affinity: if this phone was recently routed to an online remote worker with capacity
  const stickyUrl = cleanPhone ? params.stickyPhoneWorkerMap?.get(cleanPhone) : undefined;
  if (stickyUrl) {
    const stickyWorker = params.remoteWorkers.find(
      (w) => w.url.toLowerCase() === stickyUrl.toLowerCase() && w.online && w.activeSessions < w.maxSessions
    );
    if (stickyWorker) {
      return {
        target: 'remote',
        nodeId: stickyWorker.id,
        nodeName: stickyWorker.name,
        workerUrl: stickyWorker.url,
        reason: `Sticky session: phone is assigned to ${stickyWorker.name}`,
      };
    }
  }

  const eligibleRemotes = params.remoteWorkers
    .filter((w) => w.online && w.activeSessions < w.maxSessions)
    .sort((a, b) => {
      if (Math.abs(a.loadRatio - b.loadRatio) > 0.05) {
        return a.loadRatio - b.loadRatio;
      }
      return (a.latencyMs ?? 999) - (b.latencyMs ?? 999);
    });

  const localHasCapacity =
    params.localNode.activeSessions < params.localNode.maxSessions &&
    params.localNode.memoryPressure !== 'critical';
  const localLoadRatio =
    params.localNode.maxSessions > 0
      ? params.localNode.activeSessions / params.localNode.maxSessions
      : 1;

  // 3. If local is under critical RAM pressure or full, immediately offload to best remote worker
  if (!localHasCapacity && eligibleRemotes.length > 0) {
    const best = eligibleRemotes[0];
    return {
      target: 'remote',
      nodeId: best.id,
      nodeName: best.name,
      workerUrl: best.url,
      reason: `Local node at capacity (${params.localNode.activeSessions}/${params.localNode.maxSessions}, RAM: ${params.localNode.memoryPressure}); auto-offloaded to ${best.name}`,
    };
  }

  // 4. If strategy is 'least_loaded' (or local RAM is 'elevated'), compare local load ratio with best remote worker
  if (
    eligibleRemotes.length > 0 &&
    (params.strategy === 'least_loaded' || params.localNode.memoryPressure === 'elevated')
  ) {
    const best = eligibleRemotes[0];
    const effectiveLocalRatio =
      params.localNode.memoryPressure === 'elevated' ? Math.max(localLoadRatio, 0.82) : localLoadRatio;

    if (best.loadRatio + 0.05 < effectiveLocalRatio) {
      return {
        target: 'remote',
        nodeId: best.id,
        nodeName: best.name,
        workerUrl: best.url,
        reason: `Smart Load-Balanced to ${best.name} (${best.activeSessions}/${best.maxSessions} sessions vs local ${params.localNode.activeSessions}/${params.localNode.maxSessions})`,
      };
    }
  }

  return {
    target: 'local',
    nodeId: 'local',
    nodeName: 'Node 1 (Primary Local)',
    reason: 'Local node has optimal capacity and lowest latency',
  };
}

class ClusterLoadBalancerService {
  private workerCache = new Map<string, ClusterWorkerNodeStatus>();
  private stickyPhoneToWorker = new Map<string, string>();
  private lastProbeAt = 0;
  private isProbing = false;
  private readonly hardwareProfile: ServerHardwareProfile;

  constructor() {
    this.hardwareProfile = detectServerHardwareProfile();
  }

  public getHardwareProfile(): ServerHardwareProfile {
    return this.hardwareProfile;
  }

  public recordStickyPhoneWorker(phone: string, workerUrl: string): void {
    const clean = String(phone || '').replace(/\D/g, '');
    const normUrl = normalizeWorkerBaseUrl(workerUrl);
    if (!clean || !normUrl) return;
    this.stickyPhoneToWorker.set(clean, normUrl);
    while (this.stickyPhoneToWorker.size > 2000) {
      const oldest = this.stickyPhoneToWorker.keys().next().value;
      if (!oldest) break;
      this.stickyPhoneToWorker.delete(oldest);
    }
  }

  /**
   * Probes a single remote worker URL's `/health` or `/api/health` endpoint to discover its
   * live session count, detected RAM, and capacity.
   */
  public async probeSingleWorker(url: string, index: number): Promise<ClusterWorkerNodeStatus> {
    const cleanUrl = normalizeWorkerBaseUrl(url);
    const id = `worker-${index + 2}`;
    const start = Date.now();
    try {
      const resp = await axios.get(`${cleanUrl}/api/health`, {
        timeout: 3500,
        headers: { Accept: 'application/json', 'User-Agent': 'ALI-MD-Cluster-Balancer/1.0' },
      });
      const latencyMs = Math.max(1, Date.now() - start);
      const data = resp.data;
      // Strictly verify the remote endpoint is a live running ALI-MD Bot JSON health response (never HTML or 404 page)
      if (
        !data ||
        typeof data !== 'object' ||
        data.status !== 'ok' ||
        (data.bot !== 'ALI-MD BOT' && typeof data.detectedRamMb !== 'number' && !data.hardware)
      ) {
        throw new Error('URL did not return a valid ALI-MD Bot health response');
      }
      const detectedRamMb = Number(data.detectedRamMb || data.hardware?.detectedRamMb || 512);
      const is16Gb = detectedRamMb >= 12000;
      const defaultMax = is16Gb ? 450 : detectedRamMb >= 1024 ? 80 : 20;
      const maxSessions = Number(data.maxSessions || data.hardware?.recommendedMaxSessions || defaultMax);
      const activeSessions = Number(
        data.activeSessions ?? data.totalPaired ?? (data.connected ? 1 : 0)
      );
      const memoryUsageMb = typeof data.memoryUsageMb === 'number' ? data.memoryUsageMb : null;
      const provider =
        data.provider ||
        data.hardware?.provider ||
        (is16Gb
          ? 'High-RAM-VPS'
          : cleanUrl.includes('.onrender.com')
          ? 'Render'
          : cleanUrl.includes('.herokuapp.com')
          ? 'Heroku'
          : 'Worker-Node');

      const status: ClusterWorkerNodeStatus = {
        id,
        name: `Node ${index + 2} (${provider})`,
        url: cleanUrl,
        isLocal: false,
        online: true,
        latencyMs,
        activeSessions,
        maxSessions: Math.max(1, maxSessions),
        memoryUsageMb,
        detectedRamMb,
        provider,
        loadRatio: Math.min(1, activeSessions / Math.max(1, maxSessions)),
        lastCheckedAt: Date.now(),
      };
      this.workerCache.set(cleanUrl.toLowerCase(), status);
      return status;
    } catch (err: any) {
      const offlineStatus: ClusterWorkerNodeStatus = {
        id,
        name: `Node ${index + 2} (Offline)`,
        url: cleanUrl,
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
        error: err?.response?.status
          ? `HTTP ${err.response.status} (App not running or URL invalid)`
          : err?.message || 'Unreachable',
      };
      this.workerCache.set(cleanUrl.toLowerCase(), offlineStatus);
      return offlineStatus;
    }
  }

  /**
   * Probes all configured worker URLs in parallel (or returns cached results if probed within `maxCacheAgeMs`).
   */
  public async getOrProbeWorkers(
    rawWorkerUrls: string,
    selfOrigin?: string | null,
    forceProbe = false,
    maxCacheAgeMs = 20_000
  ): Promise<ClusterWorkerNodeStatus[]> {
    const urls = parseClusterWorkerUrls(rawWorkerUrls, selfOrigin);
    if (urls.length === 0) return [];

    const now = Date.now();
    const needsProbe =
      forceProbe ||
      now - this.lastProbeAt > maxCacheAgeMs ||
      urls.some((u) => !this.workerCache.has(u.toLowerCase()));

    if (needsProbe && !this.isProbing) {
      this.isProbing = true;
      try {
        const results = await Promise.all(urls.map((u, idx) => this.probeSingleWorker(u, idx)));
        this.lastProbeAt = Date.now();
        return results;
      } finally {
        this.isProbing = false;
      }
    }

    return urls.map((u, idx) => {
      const cached = this.workerCache.get(u.toLowerCase());
      if (cached) return cached;
      return {
        id: `worker-${idx + 2}`,
        name: `Node ${idx + 2} (Unverified)`,
        url: u,
        isLocal: false,
        online: false,
        latencyMs: null,
        activeSessions: 0,
        maxSessions: 0,
        memoryUsageMb: null,
        detectedRamMb: null,
        provider: 'Offline',
        loadRatio: 1,
        lastCheckedAt: 0,
      };
    });
  }

  /**
   * Forwards a pairing code request (`phone`, `customCode`) to a selected remote worker node.
   */
  public async forwardPairingRequestToWorker(params: {
    workerUrl: string;
    nodeName: string;
    phone: string;
    customCode?: string;
  }): Promise<{
    code: string;
    formattedCode: string;
    expiresIn: number;
    nodeName: string;
    workerUrl: string;
  }> {
    const endpoint = `${normalizeWorkerBaseUrl(params.workerUrl)}/api/pair`;
    const resp = await axios.post(
      endpoint,
      {
        phone: params.phone,
        ...(params.customCode ? { customCode: params.customCode } : {}),
        forwardedByCluster: true,
      },
      {
        timeout: 30_000,
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'X-Cluster-Forwarded': '1',
        },
      }
    );

    const rawCode = String(resp.data?.code || resp.data?.data?.pairingCode || '')
      .replace(/[^a-zA-Z0-9]/g, '')
      .toUpperCase();

    if (rawCode.length < 6) {
      throw new Error(resp.data?.error || resp.data?.message || `Worker ${params.nodeName} did not return a valid pairing code`);
    }

    const formattedCode =
      rawCode.length === 8 ? `${rawCode.slice(0, 4)}-${rawCode.slice(4)}` : rawCode;

    this.recordStickyPhoneWorker(params.phone, params.workerUrl);

    // Increment cached active session count optimistically so burst pairings distribute evenly
    const cached = this.workerCache.get(normalizeWorkerBaseUrl(params.workerUrl).toLowerCase());
    if (cached) {
      cached.activeSessions += 1;
      cached.loadRatio = Math.min(1, cached.activeSessions / Math.max(1, cached.maxSessions));
    }

    return {
      code: rawCode,
      formattedCode,
      expiresIn: Number(resp.data?.expiresIn || 120),
      nodeName: params.nodeName,
      workerUrl: params.workerUrl,
    };
  }

  public getStickyPhoneMap(): Map<string, string> {
    return this.stickyPhoneToWorker;
  }
}

export const clusterBalancer = new ClusterLoadBalancerService();
