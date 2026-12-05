import fs from 'fs';
import os from 'os';
import axios from 'axios';

export interface ServerHardwareProfile {
  provider: 'HuggingFace-16GB' | 'Render' | 'Heroku' | 'Koyeb' | 'Railway' | 'Cloud-VPS';
  detectedRamMb: number;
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
 * Reads the Linux cgroup v2 or cgroup v1 container memory limit in bytes,
 * falling back to `os.totalmem()` when no container cgroup ceiling is enforced.
 */
export function readContainerMemoryLimitBytes(options?: {
  cgroupV2Text?: string | null;
  cgroupV1Text?: string | null;
  osTotalMemBytes?: number;
  env?: NodeJS.ProcessEnv;
}): number {
  const env = options?.env ?? process.env;
  const osTotal = options?.osTotalMemBytes ?? os.totalmem();

  // Allow explicit override via CONTAINER_RAM_MB if user specifies it
  const explicitMb = Number(env.CONTAINER_RAM_MB || env.SERVER_RAM_MB || 0);
  if (Number.isFinite(explicitMb) && explicitMb >= 256) {
    return explicitMb * 1024 * 1024;
  }

  const parseCgroupBytes = (raw?: string | null): number | null => {
    if (!raw) return null;
    const clean = raw.trim();
    if (!clean || clean === 'max') return null;
    const val = Number(clean);
    // Ignore uncapped 64-bit kernel sentinel values (> 128 GB)
    if (!Number.isFinite(val) || val <= 0 || val > 128 * 1024 * 1024 * 1024) {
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
  if (v2Bytes) {
    return Math.min(v2Bytes, osTotal);
  }

  let v1Raw = options?.cgroupV1Text;
  if (v1Raw === undefined) {
    try {
      if (fs.existsSync('/sys/fs/cgroup/memory/memory.limit_in_bytes')) {
        v1Raw = fs.readFileSync('/sys/fs/cgroup/memory/memory.limit_in_bytes', 'utf-8');
      }
    } catch {
      v1Raw = null;
    }
  }
  const v1Bytes = parseCgroupBytes(v1Raw);
  if (v1Bytes) {
    return Math.min(v1Bytes, osTotal);
  }

  // Render Free containers sometimes expose 32GB host os.totalmem() when cgroup file isn't readable;
  // if RENDER=true and no paid plan is indicated, default safely to 512MB unless cgroup says otherwise.
  if (
    (env.RENDER === 'true' || Boolean(env.RENDER_EXTERNAL_URL)) &&
    !env.SPACE_ID &&
    (!env.RENDER_INSTANCE_TYPE || env.RENDER_INSTANCE_TYPE.toLowerCase() === 'free')
  ) {
    return 512 * 1024 * 1024;
  }

  // HuggingFace Spaces Free tier provides 16 GB RAM
  if (env.SPACE_ID || env.SPACE_AUTHOR_NAME || env.HF_SPACE === 'true') {
    return Math.max(16 * 1024 * 1024 * 1024, Math.min(osTotal, 16 * 1024 * 1024 * 1024));
  }

  return osTotal;
}

/**
 * Auto-detects the hosting provider, container RAM ceiling (512MB Render vs 16GB HuggingFace Space),
 * adaptive memory pressure thresholds, and safe concurrent WhatsApp session capacity.
 */
export function detectServerHardwareProfile(options?: {
  cgroupV2Text?: string | null;
  cgroupV1Text?: string | null;
  osTotalMemBytes?: number;
  cpuCores?: number;
  env?: NodeJS.ProcessEnv;
}): ServerHardwareProfile {
  const env = options?.env ?? process.env;
  const memBytes = readContainerMemoryLimitBytes(options);
  const detectedRamMb = Math.max(256, Math.round(memBytes / (1024 * 1024)));
  const cpuCores = options?.cpuCores ?? Math.max(1, os.cpus()?.length || 1);

  let provider: ServerHardwareProfile['provider'] = 'Cloud-VPS';
  if (env.SPACE_ID || env.SPACE_AUTHOR_NAME || env.HF_SPACE === 'true' || detectedRamMb >= 14000) {
    provider = 'HuggingFace-16GB';
  } else if (env.RENDER === 'true' || Boolean(env.RENDER_EXTERNAL_URL)) {
    provider = 'Render';
  } else if (env.DYNO || env.HEROKU_APP_NAME) {
    provider = 'Heroku';
  } else if (env.KOYEB_SERVICE_NAME) {
    provider = 'Koyeb';
  } else if (env.RAILWAY_ENVIRONMENT || env.RAILWAY_PROJECT_ID) {
    provider = 'Railway';
  }

  const isLowRam512MbTier = detectedRamMb <= 640;
  const is16GbTier = detectedRamMb >= 12000;

  if (isLowRam512MbTier) {
    // Render Free 512MB -> Strict 350MB Ultra-Low RAM Shield
    return {
      provider,
      detectedRamMb,
      is16GbTier: false,
      isLowRam512MbTier: true,
      ramShieldTargetCeilingMb: 350,
      elevatedRssMb: 260,
      criticalRssMb: 330,
      elevatedHeapMb: 170,
      criticalHeapMb: 220,
      recommendedMaxSessions: 20, // 1 primary + 19 secondary sessions safely within 350MB shield
      cpuCores,
    };
  }

  if (is16GbTier) {
    // 16GB Free Server (HuggingFace Spaces Docker / High-RAM Node) -> 450+ concurrent sessions per node
    const shieldCeiling = Math.round(detectedRamMb * 0.82);
    return {
      provider,
      detectedRamMb,
      is16GbTier: true,
      isLowRam512MbTier: false,
      ramShieldTargetCeilingMb: shieldCeiling,
      elevatedRssMb: Math.round(detectedRamMb * 0.65),
      criticalRssMb: Math.round(detectedRamMb * 0.8),
      elevatedHeapMb: 1400,
      criticalHeapMb: 1850,
      recommendedMaxSessions: 450,
      cpuCores,
    };
  }

  // Mid-tier server (1 GB - 8 GB RAM)
  const shieldCeiling = Math.round(detectedRamMb * 0.78);
  const usableForSessionsMb = Math.max(200, shieldCeiling - 180);
  const recommendedMaxSessions = Math.max(25, Math.min(350, Math.floor(usableForSessionsMb / 12)));

  return {
    provider,
    detectedRamMb,
    is16GbTier: false,
    isLowRam512MbTier: false,
    ramShieldTargetCeilingMb: shieldCeiling,
    elevatedRssMb: Math.round(detectedRamMb * 0.62),
    criticalRssMb: Math.round(detectedRamMb * 0.76),
    elevatedHeapMb: Math.min(1200, Math.round(detectedRamMb * 0.5)),
    criticalHeapMb: Math.min(1650, Math.round(detectedRamMb * 0.65)),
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

export function normalizeWorkerBaseUrl(rawUrl: string): string {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return '';

  // Convert Hugging Face browser URLs: https://huggingface.co/spaces/USER/SPACE -> https://user-space.hf.space
  const hfUrlMatch = trimmed.match(/^(?:https?:\/\/)?(?:www\.)?huggingface\.co\/spaces\/([^/\s]+)\/([^/\s?#]+)/i);
  if (hfUrlMatch) {
    const sub = `${hfUrlMatch[1]}-${hfUrlMatch[2]}`.toLowerCase().replace(/[^a-z0-9-]/g, '-');
    return `https://${sub}.hf.space`;
  }

  // Convert shorthand Hugging Face repo ID: USER/SPACE (no dots in first segment) -> https://user-space.hf.space
  const hfRepoMatch = trimmed.match(/^([a-zA-Z0-9_-]+)\/([a-zA-Z0-9_.-]+)$/);
  if (hfRepoMatch && !hfRepoMatch[1].includes('.')) {
    const sub = `${hfRepoMatch[1]}-${hfRepoMatch[2]}`.toLowerCase().replace(/[^a-z0-9-]/g, '-');
    return `https://${sub}.hf.space`;
  }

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
        timeout: 6500,
        headers: { Accept: 'application/json', 'User-Agent': 'ALI-MD-Cluster-Balancer/1.0' },
      });
      const latencyMs = Math.max(1, Date.now() - start);
      const data = resp.data || {};
      const detectedRamMb = Number(data.detectedRamMb || data.hardware?.detectedRamMb || 512);
      const is16Gb = detectedRamMb >= 12000 || cleanUrl.includes('.hf.space');
      const defaultMax = is16Gb ? 450 : detectedRamMb >= 1024 ? 80 : 20;
      const maxSessions = Number(data.maxSessions || data.hardware?.recommendedMaxSessions || defaultMax);
      const activeSessions = Number(
        data.activeSessions ?? data.totalPaired ?? (data.connected ? 1 : 0)
      );
      const memoryUsageMb = typeof data.memoryUsageMb === 'number' ? data.memoryUsageMb : null;
      const provider =
        data.provider ||
        data.hardware?.provider ||
        (cleanUrl.includes('.hf.space')
          ? 'HuggingFace-16GB'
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
        name: `Node ${index + 2}`,
        url: cleanUrl,
        isLocal: false,
        online: false,
        latencyMs: null,
        activeSessions: 0,
        maxSessions: cleanUrl.includes('.hf.space') ? 450 : 20,
        memoryUsageMb: null,
        detectedRamMb: cleanUrl.includes('.hf.space') ? 16384 : null,
        provider: cleanUrl.includes('.hf.space')
          ? 'HuggingFace-16GB'
          : cleanUrl.includes('.onrender.com')
          ? 'Render'
          : 'Worker-Node',
        loadRatio: 1,
        lastCheckedAt: Date.now(),
        error: err?.message || 'Unreachable',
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
        name: `Node ${idx + 2}`,
        url: u,
        isLocal: false,
        online: false,
        latencyMs: null,
        activeSessions: 0,
        maxSessions: u.includes('.hf.space') ? 450 : 20,
        memoryUsageMb: null,
        detectedRamMb: null,
        provider: u.includes('.hf.space') ? 'HuggingFace-16GB' : 'Worker-Node',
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
