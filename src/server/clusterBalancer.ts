import fs from 'fs';
import os from 'os';
import axios from 'axios';
import { createClusterAuthHeaders } from './auth.ts';
import {
  cleanSessionPhone,
  deserializeSocketRpcValue,
  isAllowedRemoteSocketMethod,
  serializeSocketRpcValue,
} from './unifiedSessionFabric.ts';
import {
  buildDeleteChatPayloads,
  findBlockedTargetJid,
  MAX_SENDER_BROADCAST_REPEAT_COUNT,
  runWithConcurrency,
  SENDER_BROADCAST_FAST_TIMINGS,
} from '../utils/senderBroadcast.ts';
import herokuServersJson from '../config/herokuServers.json' with { type: 'json' };

export const DEFAULT_HEROKU_WORKER_URLS: string[] = Array.isArray(herokuServersJson?.workers)
  ? herokuServersJson.workers
      .map((u) => String(u || '').trim().replace(/\/+$/, ''))
      .filter(Boolean)
  : [];

export function getDefaultHerokuWorkerUrls(selfOrigin?: string | null): string[] {
  return parseClusterWorkerUrls(DEFAULT_HEROKU_WORKER_URLS.join('\n'), selfOrigin);
}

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
  registeredSessions?: number | null;
  syncHash?: string | null;
  customCommandsCount?: number | null;
  totalCommandsCount?: number | null;
  inSync?: boolean | null;
  syncError?: string | null;
  lastSyncedAt?: number | null;
}

export interface ClusterSessionItem {
  id: string;
  phoneNumber: string;
  connectionStatus: string;
  botWorkerStatus: string;
  connectedAt: number | null;
  lastActivityAt: number | null;
  processedMessagesCount: number;
  executedCommandsCount: number;
  sessionHealth: string;
  userJid: string | null;
  displayName?: string | null;
  isPrimary?: boolean;
  serverId?: string;
  serverName?: string;
  workerUrl?: string | null;
}

export interface WorkerSessionsFetchResult {
  serverId: string;
  serverName: string;
  workerUrl: string;
  online: boolean;
  sessions: ClusterSessionItem[];
  activeCount: number;
  error?: string;
  statusCode?: number;
}

export interface ClusterSyncWorkerResult {
  serverId: string;
  serverName: string;
  workerUrl: string;
  ok: boolean;
  statusCode?: number;
  syncHash?: string | null;
  syncedAt: number;
  error?: string;
}

/**
 * Hard per-server WhatsApp session cap for fast, stable, zero-lag operation.
 * Each Heroku server handles up to 50 paired numbers cleanly; scale capacity by adding worker servers.
 */
export const MAX_SESSIONS_PER_SERVER = 50;

export interface ClusterRoutingDecision {
  target: 'local' | 'remote' | 'full';
  nodeId: string;
  nodeName: string;
  workerUrl?: string;
  reason: string;
}

export type ManualServerSelectionResult =
  | {
      ok: true;
      target: 'local' | 'remote';
      nodeId: string;
      nodeName: string;
      workerUrl?: string;
      reason: string;
    }
  | {
      ok: false;
      code: 'SERVER_FULL' | 'SERVER_OFFLINE' | 'INVALID_SERVER';
      error: string;
    };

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
  // CRITICAL: On Heroku Eco/Basic/Standard-1X (512MB) dynos, Linux cgroup limits often reflect
  // the host EC2 machine or the R15 hard-kill ceiling (1024MB-14GB), NOT the 512MB R14 quota!
  // Always trust Heroku's official MEMORY_AVAILABLE when present so the 512MB RAM Shield stays active.
  const herokuAvailableMb = Number(env.MEMORY_AVAILABLE || 0);
  const herokuAvailableBytes =
    Number.isFinite(herokuAvailableMb) && herokuAvailableMb >= 256
      ? herokuAvailableMb * 1024 * 1024
      : null;

  if (herokuAvailableBytes) {
    return { bytes: Math.min(herokuAvailableBytes, osTotal), source: 'heroku-memory-available' };
  }

  // 2. Real cgroup v2/v1 limit
  if (v2Bytes) {
    const cappedV2 = Math.min(v2Bytes, osTotal);
    return { bytes: cappedV2, source: 'cgroup-v2' };
  }

  if (v1Bytes) {
    const cappedV1 = Math.min(v1Bytes, osTotal);
    return { bytes: cappedV1, source: 'cgroup-v1' };
  }

  // 3. WEB_MEMORY fallback when neither cgroup nor MEMORY_AVAILABLE specifies a container limit
  const webMemoryMb = Number(env.WEB_MEMORY || 0);
  if (Number.isFinite(webMemoryMb) && webMemoryMb >= 256) {
    return { bytes: Math.min(webMemoryMb * 1024 * 1024, osTotal), source: 'web-memory' };
  }

  // 4. Fallback to full OS total RAM
  return { bytes: osTotal, source: 'os-totalmem' };
}

/**
 * Computes a safe Node.js V8 `--max-old-space-size` (MB) for the container's true RAM limit
 * so V8 triggers Mark-Sweep GC well before total RSS (V8 heap + native Baileys/Sharp/SQLite)
 * crosses Heroku's R14 memory quota.
 */
export function computeSafeV8OldSpaceMb(detectedRamMb: number): number {
  const ram = Math.max(512, Math.round(Number(detectedRamMb) || 512));
  if (ram <= 640) return 272;
  if (ram <= 1280) return 560;
  if (ram <= 3072) return 1536;
  return Math.min(4096, Math.round(ram * 0.6));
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
 * Auto-detects the Heroku dyno or host hardware profile with proactive R14/R15 OOM protection
 * for 512MB dynos and full-speed headroom on 1GB+ dynos.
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
  const isLowRam512MbTier = detectedRamMb <= 640;

  // Cap each server at MAX_SESSIONS_PER_SERVER (50) for consistently fast, bug-free multi-device performance
  const recommendedMaxSessions = MAX_SESSIONS_PER_SERVER;

  // On 512MB Heroku dynos, activate RAM Shield well before the 512MB R14 cliff so
  // caches shrink and GC reclaims heap before swap thrashing, V8 SIGABRT, or R15 SIGKILL occurs.
  const ramShieldTargetCeilingMb = isLowRam512MbTier
    ? Math.min(390, Math.round(detectedRamMb * 0.76))
    : Math.round(detectedRamMb * 0.88);
  const elevatedRssMb = isLowRam512MbTier
    ? Math.min(320, Math.round(detectedRamMb * 0.63))
    : Math.round(detectedRamMb * 0.82);
  const criticalRssMb = isLowRam512MbTier
    ? Math.min(380, Math.round(detectedRamMb * 0.74))
    : Math.round(detectedRamMb * 0.9);
  const elevatedHeapMb = isLowRam512MbTier
    ? Math.min(145, Math.round(detectedRamMb * 0.29))
    : Math.round(detectedRamMb * 0.68);
  const criticalHeapMb = isLowRam512MbTier
    ? Math.min(195, Math.round(detectedRamMb * 0.38))
    : Math.round(detectedRamMb * 0.78);

  return {
    provider,
    detectedRamMb,
    hostTotalRamMb,
    dynoName,
    ramSource,
    is16GbTier,
    isLowRam512MbTier,
    ramShieldTargetCeilingMb,
    elevatedRssMb,
    criticalRssMb,
    elevatedHeapMb,
    criticalHeapMb,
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
  // Auto-split concatenated URLs pasted back-to-back like "https://a.herokuapp.com/https://b.herokuapp.com/"
  const separated = rawInput.replace(/(?<!^)(?<!\/)(?<!\s)(https?:\/\/)/gi, '\n$1').replace(/\/(https?:\/\/)/gi, '/\n$1');
  const parts = separated
    .split(/[\r\n,;\s]+/)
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
 * - Falls back to `process.env.CLUSTER_WORKER_URLS` when the DB setting has never been saved yet (`undefined`/`null`).
 * - Falls back to built-in `src/config/herokuServers.json` defaults when neither DB nor env is set.
 */
export function resolveEffectiveClusterWorkerUrls(
  dbValue?: string | null,
  envValue: string | undefined = process.env.CLUSTER_WORKER_URLS,
  fallbackRaw: string = ''
): string {
  if (typeof dbValue === 'string') {
    return dbValue.trim();
  }
  if (typeof envValue === 'string' && envValue.trim()) {
    return envValue.trim();
  }
  return String(fallbackRaw || '').trim();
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
 * Resolves the effective maximum sessions allowed on the local node (hard-capped at 50 per server
 * so every server stays ultra-fast and stable).
 */
export function resolveEffectiveLocalMaxSessions(
  maxLocalSessionsSetting?: string | null,
  profile: ServerHardwareProfile = detectServerHardwareProfile()
): number {
  const defaultCap = Math.min(MAX_SESSIONS_PER_SERVER, Math.max(1, profile.recommendedMaxSessions));
  const clean = String(maxLocalSessionsSetting || '').trim().toLowerCase();
  if (!clean || clean === 'auto' || clean === '0') {
    return defaultCap;
  }
  const parsed = parseInt(clean, 10);
  if (Number.isFinite(parsed) && parsed >= 1) {
    return Math.min(MAX_SESSIONS_PER_SERVER, parsed);
  }
  return defaultCap;
}

/**
 * Validates and resolves an explicit manual server choice (`"1"`, `"2"`, `"3"`, ...).
 * Never silently falls back when the user's chosen server is FULL (50/50) or OFFLINE —
 * returns an explicit error so the pairing website alerts the user immediately.
 */
export function resolveManualServerSelection(params: {
  requestedNodeId: string;
  localNode: {
    activeSessions: number;
    maxSessions: number;
    hasPhonePairedLocally: boolean;
  };
  remoteWorkers: ClusterWorkerNodeStatus[];
}): ManualServerSelectionResult {
  const cleanId = String(params.requestedNodeId || '').replace(/[^0-9]/g, '');
  const idxNum = parseInt(cleanId, 10);
  const maxServerId = 1 + params.remoteWorkers.length;

  if (!Number.isFinite(idxNum) || idxNum < 1 || idxNum > maxServerId) {
    return {
      ok: false,
      code: 'INVALID_SERVER',
      error: `Invalid server selected. Choose Smart Auto or a server between 1 and ${maxServerId}.`,
    };
  }

  if (idxNum === 1) {
    const cap = Math.max(1, params.localNode.maxSessions);
    if (
      !params.localNode.hasPhonePairedLocally &&
      params.localNode.activeSessions >= cap
    ) {
      return {
        ok: false,
        code: 'SERVER_FULL',
        error: `Server 1 (Primary) is FULL (${params.localNode.activeSessions}/${cap} slots used). Please choose another server with free slots or switch to Smart Auto.`,
      };
    }
    return {
      ok: true,
      target: 'local',
      nodeId: '1',
      nodeName: 'Server 1 (Primary)',
      reason: `Manual routing selected Server 1 (Primary) (${params.localNode.activeSessions}/${cap} paired)`,
    };
  }

  const chosenWorker = params.remoteWorkers[idxNum - 2];
  if (!chosenWorker || !chosenWorker.online) {
    return {
      ok: false,
      code: 'SERVER_OFFLINE',
      error: `Server ${idxNum} is currently offline. Please select an online server or switch to Smart Auto.`,
    };
  }

  const workerCap = Math.max(1, chosenWorker.maxSessions || MAX_SESSIONS_PER_SERVER);
  if (chosenWorker.activeSessions >= workerCap) {
    return {
      ok: false,
      code: 'SERVER_FULL',
      error: `Server ${idxNum} is FULL (${chosenWorker.activeSessions}/${workerCap} slots used). Please choose another server with free slots or switch to Smart Auto.`,
    };
  }

  return {
    ok: true,
    target: 'remote',
    nodeId: String(idxNum),
    nodeName: `Server ${idxNum}`,
    workerUrl: chosenWorker.url,
    reason: `Manual routing selected Server ${idxNum} (${chosenWorker.activeSessions}/${workerCap} paired)`,
  };
}

/**
 * Pure load-balancing router for Smart Auto mode:
 * Picks the online server with the FEWEST paired numbers (strictly respecting the 50-slot cap per server).
 * If every connected server is at full capacity, returns `target: 'full'`.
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
  const localCap = Math.max(1, params.localNode.maxSessions || MAX_SESSIONS_PER_SERVER);

  // 1. Sticky affinity: if this phone is already active on the local node, re-use its existing slot
  if (params.localNode.hasPhonePairedLocally) {
    return {
      target: 'local',
      nodeId: '1',
      nodeName: 'Server 1 (Primary)',
      reason: 'Sticky session: phone is already registered on Server 1 (Primary)',
    };
  }

  // 2. Sticky affinity: if this phone was recently routed to an online remote worker with free slots
  const stickyUrl = cleanPhone ? params.stickyPhoneWorkerMap?.get(cleanPhone) : undefined;
  if (stickyUrl) {
    const stickyIdx = params.remoteWorkers.findIndex(
      (w) =>
        w.url.toLowerCase() === stickyUrl.toLowerCase() &&
        w.online &&
        w.activeSessions < Math.max(1, w.maxSessions || MAX_SESSIONS_PER_SERVER)
    );
    if (stickyIdx !== -1) {
      const stickyWorker = params.remoteWorkers[stickyIdx];
      return {
        target: 'remote',
        nodeId: String(stickyIdx + 2),
        nodeName: `Server ${stickyIdx + 2}`,
        workerUrl: stickyWorker.url,
        reason: `Sticky session: phone is assigned to Server ${stickyIdx + 2}`,
      };
    }
  }

  // Build list of online remote workers that still have free pairing slots (< maxSessions)
  const eligibleRemotes = params.remoteWorkers
    .map((worker, idx) => ({
      worker,
      serverNumber: idx + 2,
      cap: Math.max(1, worker.maxSessions || MAX_SESSIONS_PER_SERVER),
    }))
    .filter(({ worker, cap }) => worker.online && worker.activeSessions < cap)
    .sort((a, b) => {
      // Strictly fewest paired numbers first; break ties by lowest latency
      if (a.worker.activeSessions !== b.worker.activeSessions) {
        return a.worker.activeSessions - b.worker.activeSessions;
      }
      return (a.worker.latencyMs ?? 999) - (b.worker.latencyMs ?? 999);
    });

  const localHasCapacity =
    params.localNode.activeSessions < localCap &&
    params.localNode.memoryPressure !== 'critical';

  // 3. If ALL servers (Primary + all online workers) are full -> return explicit full error
  if (!localHasCapacity && eligibleRemotes.length === 0) {
    return {
      target: 'full',
      nodeId: 'full',
      nodeName: 'All Servers Full',
      reason: `All connected servers are full (${params.localNode.activeSessions}/${localCap} on Server 1). Please try again later or add another Heroku server.`,
    };
  }

  // 4. If local is full or under critical RAM pressure -> immediately offload to least-paired remote worker
  if (!localHasCapacity && eligibleRemotes.length > 0) {
    const best = eligibleRemotes[0];
    return {
      target: 'remote',
      nodeId: String(best.serverNumber),
      nodeName: `Server ${best.serverNumber}`,
      workerUrl: best.worker.url,
      reason: `Server 1 is full (${params.localNode.activeSessions}/${localCap}); auto-routed to Server ${best.serverNumber} (${best.worker.activeSessions}/${best.cap} paired)`,
    };
  }

  // 5. Smart Auto (least_loaded): strictly pick the server with FEWEST paired numbers!
  if (
    eligibleRemotes.length > 0 &&
    (params.strategy === 'least_loaded' || params.localNode.memoryPressure === 'elevated')
  ) {
    const best = eligibleRemotes[0];
    const shouldPreferRemote =
      params.localNode.memoryPressure === 'elevated'
        ? best.worker.activeSessions <= params.localNode.activeSessions
        : best.worker.activeSessions < params.localNode.activeSessions;

    if (shouldPreferRemote) {
      return {
        target: 'remote',
        nodeId: String(best.serverNumber),
        nodeName: `Server ${best.serverNumber}`,
        workerUrl: best.worker.url,
        reason: `Smart Auto selected least-paired Server ${best.serverNumber} (${best.worker.activeSessions}/${best.cap} vs Server 1 ${params.localNode.activeSessions}/${localCap})`,
      };
    }
  }

  return {
    target: 'local',
    nodeId: '1',
    nodeName: 'Server 1 (Primary)',
    reason: `Smart Auto selected Server 1 (Primary) (${params.localNode.activeSessions}/${localCap} paired)`,
  };
}

export function mergeClusterSessions(params: {
  localSessions: ClusterSessionItem[];
  remoteResults: WorkerSessionsFetchResult[];
}): {
  sessions: ClusterSessionItem[];
  activeCount: number;
  workerErrors: Array<{ serverId: string; serverName: string; workerUrl: string; error: string }>;
} {
  const dedupedByPhone = new Map<string, ClusterSessionItem>();
  const workerErrors: Array<{ serverId: string; serverName: string; workerUrl: string; error: string }> = [];

  const getScore = (item: ClusterSessionItem): number => {
    let score = 0;
    if (item.connectionStatus === 'open') score += 1000;
    if (item.isPrimary) score += 200;
    if (!item.workerUrl) score += 50;
    return score;
  };

  const upsertSession = (candidate: ClusterSessionItem) => {
    const cleanPhone = String(candidate.phoneNumber || '').replace(/\D/g, '');
    const key = cleanPhone || String(candidate.id || '');
    if (!key) return;
    const normalizedItem: ClusterSessionItem = cleanPhone
      ? { ...candidate, phoneNumber: cleanPhone }
      : candidate;
    const existing = dedupedByPhone.get(key);
    if (!existing) {
      dedupedByPhone.set(key, normalizedItem);
      return;
    }
    const existingScore = getScore(existing);
    const candidateScore = getScore(normalizedItem);
    if (
      candidateScore > existingScore ||
      (candidateScore === existingScore &&
        Number(normalizedItem.lastActivityAt || 0) > Number(existing.lastActivityAt || 0))
    ) {
      dedupedByPhone.set(key, normalizedItem);
    }
  };

  for (const s of params.localSessions) {
    upsertSession({
      ...s,
      serverId: '1',
      serverName: 'Server 1 (Primary)',
      workerUrl: null,
    });
  }

  for (const res of params.remoteResults) {
    if (res.error) {
      workerErrors.push({
        serverId: res.serverId,
        serverName: res.serverName,
        workerUrl: res.workerUrl,
        error: res.error,
      });
    }
    const cleanHost = res.workerUrl.replace(/^https?:\/\//i, '');
    for (const s of res.sessions || []) {
      upsertSession({
        ...s,
        id: `worker-${res.serverId}-${s.id || s.phoneNumber}`,
        serverId: res.serverId,
        serverName: `${res.serverName} (${cleanHost})`,
        workerUrl: res.workerUrl,
      });
    }
  }

  const merged = Array.from(dedupedByPhone.values());
  const activeCount = merged.filter((s) => s.connectionStatus === 'open').length;
  return { sessions: merged, activeCount, workerErrors };
}

export function partitionMainOwnerClusterSessions<T extends ClusterSessionItem>(
  sessions: T[],
  isTenantPhone: (phone: string) => boolean
): {
  mainSessions: T[];
  mainActiveCount: number;
  tenantSessionsExcluded: number;
} {
  const mainSessions: T[] = [];
  let mainActiveCount = 0;
  let tenantSessionsExcluded = 0;

  for (const session of sessions) {
    const cleanPhone = String(session.phoneNumber || '').replace(/\D/g, '');
    if (cleanPhone && isTenantPhone(cleanPhone)) {
      tenantSessionsExcluded++;
      continue;
    }
    mainSessions.push(session);
    if (session.connectionStatus === 'open') {
      mainActiveCount++;
    }
  }

  return { mainSessions, mainActiveCount, tenantSessionsExcluded };
}

class ClusterLoadBalancerService {
  private workerCache = new Map<string, ClusterWorkerNodeStatus>();
  private workerSyncStatus = new Map<
    string,
    { syncedHash: string | null; lastSyncedAt: number | null; error?: string | null }
  >();
  private stickyPhoneToWorker = new Map<string, string>();
  private remoteSessionsByWorker = new Map<
    string,
    {
      updatedAt: number;
      sessions: Array<{ phoneNumber: string; displayName?: string | null; workerUrl: string }>;
    }
  >();
  private lastRemoteSessionsFetchAt = 0;
  private lastProbeAt = 0;
  private inFlightProbePromise: Promise<ClusterWorkerNodeStatus[]> | null = null;
  private inFlightProbeKey = '';
  private detectedSelfOrigin = '';
  private knownPeerUrls = new Set<string>();
  private syncSnapshotProvider: (() => any) | null = null;
  private clusterSyncApplier:
    | ((payload: any) => { restoredCommands?: number; syncHash?: string })
    | null = null;
  private onWorkersProbedCallback: ((workers: ClusterWorkerNodeStatus[]) => void | Promise<void>) | null = null;

  public recordRemoteWorkerSessions(
    workerUrl: string,
    sessions: Array<{ phoneNumber?: string; phone?: string; number?: string; connectionStatus?: string; status?: string; displayName?: string | null; workerUrl?: string }>
  ): void {
    const cleanUrl = normalizeWorkerBaseUrl(workerUrl);
    if (!cleanUrl) return;
    const now = Date.now();
    const openRows: Array<{ phoneNumber: string; displayName?: string | null; workerUrl: string }> = [];
    const seen = new Set<string>();
    for (const s of Array.isArray(sessions) ? sessions : []) {
      const st = String(s?.connectionStatus || s?.status || '').toLowerCase();
      if (st && st !== 'open' && st !== 'connected') continue;
      const phone = cleanSessionPhone(s?.phoneNumber || s?.phone || s?.number);
      if (!phone || seen.has(phone)) continue;
      seen.add(phone);
      const ownerUrl = normalizeWorkerBaseUrl(s?.workerUrl || '') || cleanUrl;
      openRows.push({
        phoneNumber: phone,
        displayName: s?.displayName || null,
        workerUrl: ownerUrl,
      });
      this.stickyPhoneToWorker.set(phone, ownerUrl);
    }
    this.remoteSessionsByWorker.set(cleanUrl.toLowerCase(), {
      updatedAt: now,
      sessions: openRows,
    });
    this.lastRemoteSessionsFetchAt = now;
  }

  public getCachedRemoteSessions(
    maxAgeMs = 5 * 60_000
  ): Array<{ phoneNumber: string; displayName?: string | null; workerUrl: string }> {
    const now = Date.now();
    const out: Array<{ phoneNumber: string; displayName?: string | null; workerUrl: string }> = [];
    const seen = new Set<string>();
    for (const [key, entry] of this.remoteSessionsByWorker.entries()) {
      if (now - entry.updatedAt > maxAgeMs) {
        this.remoteSessionsByWorker.delete(key);
        continue;
      }
      for (const s of entry.sessions) {
        if (!s.phoneNumber || seen.has(s.phoneNumber)) continue;
        seen.add(s.phoneNumber);
        out.push(s);
      }
    }
    return out;
  }

  public getCachedRemoteSessionsForWorker(
    workerUrl: string,
    maxAgeMs = 15 * 60_000
  ): Array<{ phoneNumber: string; displayName?: string | null; workerUrl: string }> {
    const clean = normalizeWorkerBaseUrl(workerUrl);
    if (!clean) return [];
    const entry = this.remoteSessionsByWorker.get(clean.toLowerCase());
    if (!entry) return [];
    if (Date.now() - entry.updatedAt > maxAgeMs) return [];
    return entry.sessions.slice();
  }

  public getRemoteSessionsCacheAgeMs(): number {
    if (!this.lastRemoteSessionsFetchAt) return Number.POSITIVE_INFINITY;
    return Math.max(0, Date.now() - this.lastRemoteSessionsFetchAt);
  }

  public findCachedWorkerUrlForPhone(phoneNumber: string): string | null {
    const clean = cleanSessionPhone(phoneNumber);
    if (!clean) return null;
    for (const s of this.getCachedRemoteSessions()) {
      if (s.phoneNumber === clean && s.workerUrl) {
        return s.workerUrl;
      }
    }
    if (this.stickyPhoneToWorker.has(clean)) {
      return this.stickyPhoneToWorker.get(clean) || null;
    }
    const cleanNoZero = clean.replace(/^0+/, '');
    if (cleanNoZero.length >= 10) {
      const tail10 = cleanNoZero.slice(-10);
      for (const s of this.getCachedRemoteSessions()) {
        if (s.phoneNumber && s.phoneNumber.slice(-10) === tail10 && s.workerUrl) {
          return s.workerUrl;
        }
      }
    }
    return null;
  }

  public clearRemoteSessionsCache(): void {
    this.remoteSessionsByWorker.clear();
    this.lastRemoteSessionsFetchAt = 0;
  }

  public recordKnownPeerUrls(urls: Array<string | null | undefined>): void {
    if (!Array.isArray(urls)) return;
    for (const raw of urls) {
      const clean = normalizeWorkerBaseUrl(raw || '');
      if (clean) {
        this.knownPeerUrls.add(clean);
      }
    }
    while (this.knownPeerUrls.size > 200) {
      const oldest = this.knownPeerUrls.values().next().value;
      if (!oldest) break;
      this.knownPeerUrls.delete(oldest);
    }
  }

  public getKnownPeerUrls(): string[] {
    return Array.from(this.knownPeerUrls);
  }

  public recordDetectedSelfOrigin(rawOrigin?: string | null): void {
    const clean = normalizeWorkerBaseUrl(rawOrigin || '');
    if (!clean) return;
    const lower = clean.toLowerCase();
    if (
      lower.includes('localhost') ||
      lower.includes('127.0.0.1') ||
      lower.includes('0.0.0.0') ||
      lower.includes('.run.app')
    ) {
      return;
    }
    this.detectedSelfOrigin = clean;
  }

  public getDetectedSelfOrigin(): string {
    if (this.detectedSelfOrigin) return this.detectedSelfOrigin;
    if (process.env.HEROKU_APP_NAME?.trim()) {
      return normalizeWorkerBaseUrl(`https://${process.env.HEROKU_APP_NAME.trim()}.herokuapp.com`);
    }
    if (process.env.APP_URL?.trim()) {
      return normalizeWorkerBaseUrl(process.env.APP_URL.trim());
    }
    return '';
  }

  public getSelfOriginAliases(extraAliases?: Array<string | null | undefined>): string[] {
    const aliases = new Set<string>();
    const add = (raw?: string | null) => {
      const clean = normalizeWorkerBaseUrl(raw || '');
      if (!clean) return;
      const lower = clean.toLowerCase();
      if (
        lower.includes('localhost') ||
        lower.includes('127.0.0.1') ||
        lower.includes('0.0.0.0') ||
        lower.includes('.run.app')
      ) {
        return;
      }
      aliases.add(lower);
    };
    add(this.detectedSelfOrigin);
    if (process.env.HEROKU_APP_NAME?.trim()) {
      add(`https://${process.env.HEROKU_APP_NAME.trim()}.herokuapp.com`);
    }
    if (process.env.APP_URL?.trim()) {
      add(process.env.APP_URL.trim());
    }
    if (Array.isArray(extraAliases)) {
      for (const a of extraAliases) add(a);
    }
    return Array.from(aliases);
  }
  private lastPullAttemptAt = 0;
  private inFlightPullPromise: Promise<{
    synced: boolean;
    upToDate: boolean;
    applied: boolean;
    syncHash?: string | null;
    error?: string;
  }> | null = null;
  private readonly hardwareProfile: ServerHardwareProfile;

  constructor() {
    this.hardwareProfile = detectServerHardwareProfile();
  }

  public setSyncSnapshotProvider(provider: () => any): void {
    this.syncSnapshotProvider = provider;
  }

  public setClusterSyncApplier(
    applier: ((payload: any) => { restoredCommands?: number; syncHash?: string }) | null
  ): void {
    this.clusterSyncApplier = applier;
  }

  public setOnWorkersProbed(cb: (workers: ClusterWorkerNodeStatus[]) => void | Promise<void>): void {
    this.onWorkersProbedCallback = cb;
  }

  public getExpectedSyncHash(): string | null {
    try {
      const snap = this.syncSnapshotProvider?.();
      return typeof snap?.syncHash === 'string' && snap.syncHash ? snap.syncHash : null;
    } catch {
      return null;
    }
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
  public async probeSingleWorker(
    url: string,
    index: number,
    primaryOrigin?: string | null
  ): Promise<ClusterWorkerNodeStatus> {
    const cleanUrl = normalizeWorkerBaseUrl(url);
    const cleanPrimary = primaryOrigin ? normalizeWorkerBaseUrl(primaryOrigin) : '';
    const id = `worker-${index + 2}`;
    const start = Date.now();
    try {
      const resp = await axios.get(`${cleanUrl}/api/health`, {
        timeout: 3500,
        headers: {
          Accept: 'application/json',
          'User-Agent': 'ALI-MD-Cluster-Balancer/1.0',
          'X-Cluster-Target-Url': cleanUrl,
          ...(cleanPrimary ? { 'X-Cluster-Primary-Url': cleanPrimary } : {}),
        },
      });
      const latencyMs = Math.max(1, Date.now() - start);
      const data = resp.data;
      // Strictly verify the remote endpoint is a live running MR ALI MD / ALI-MD Bot JSON health response
      if (
        !data ||
        typeof data !== 'object' ||
        data.status !== 'ok' ||
        (data.bot !== 'ALI-MD BOT' &&
          data.bot !== 'MR ALI MD' &&
          typeof data.detectedRamMb !== 'number' &&
          !data.hardware)
      ) {
        throw new Error('URL did not return a valid ALI-MD Bot health response');
      }
      const detectedRamMb = Number(data.detectedRamMb || data.hardware?.detectedRamMb || 512);
      const is16Gb = detectedRamMb >= 12000;
      const reportedMax = Number(data.maxSessions || data.hardware?.recommendedMaxSessions || MAX_SESSIONS_PER_SERVER);
      const maxSessions = Math.min(MAX_SESSIONS_PER_SERVER, Math.max(1, reportedMax));
      const activeSessions = Math.max(
        0,
        Number(data.activeSessions ?? data.totalPaired ?? (data.connected ? 1 : 0))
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

      const registeredSessions =
        typeof data.registeredSessions === 'number'
          ? Math.max(activeSessions, data.registeredSessions)
          : activeSessions;
      const syncHash = typeof data.syncHash === 'string' ? data.syncHash : null;
      const expectedHash = this.getExpectedSyncHash();
      const prevSync = this.workerSyncStatus.get(cleanUrl.toLowerCase());
      const inSync =
        expectedHash && syncHash
          ? expectedHash === syncHash
          : prevSync?.error
          ? false
          : null;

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
        registeredSessions,
        syncHash,
        customCommandsCount:
          typeof data.customCommandsCount === 'number' ? data.customCommandsCount : null,
        totalCommandsCount:
          typeof data.totalCommandsCount === 'number' ? data.totalCommandsCount : null,
        inSync,
        syncError: prevSync?.error || null,
        lastSyncedAt: prevSync?.lastSyncedAt || null,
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
   * Coalesces concurrent callers onto the same in-flight probe promise (never returning stale "Unverified" stubs)
   * and fast-reprobes workers currently marked `online: false` after 3.5s so restarting dynos appear immediately.
   */
  public async getOrProbeWorkers(
    rawWorkerUrls: string,
    selfOrigin?: string | null,
    forceProbe = false,
    maxCacheAgeMs = 20_000
  ): Promise<ClusterWorkerNodeStatus[]> {
    const urls = parseClusterWorkerUrls(rawWorkerUrls, selfOrigin);
    if (urls.length === 0) return [];

    const probeKey = urls.map((u) => u.toLowerCase()).join('|');
    const now = Date.now();
    const OFFLINE_REPROBE_TTL_MS = 3_500;

    const offlineStaleUrls: Array<{ url: string; idx: number }> = [];
    let hasMissingUrl = false;
    for (let idx = 0; idx < urls.length; idx++) {
      const cached = this.workerCache.get(urls[idx].toLowerCase());
      if (!cached) {
        hasMissingUrl = true;
      } else if (!cached.online && now - (cached.lastCheckedAt || 0) >= OFFLINE_REPROBE_TTL_MS) {
        offlineStaleUrls.push({ url: urls[idx], idx });
      }
    }

    const needsFullProbe =
      forceProbe ||
      now - this.lastProbeAt > maxCacheAgeMs ||
      hasMissingUrl;
    const needsPartialOfflineProbe = !needsFullProbe && offlineStaleUrls.length > 0;

    if (needsFullProbe || needsPartialOfflineProbe) {
      if (this.inFlightProbePromise && this.inFlightProbeKey === probeKey) {
        return await this.inFlightProbePromise;
      }
      const runProbe = (async (): Promise<ClusterWorkerNodeStatus[]> => {
        if (needsFullProbe) {
          const results = await Promise.all(urls.map((u, idx) => this.probeSingleWorker(u, idx, selfOrigin)));
          this.lastProbeAt = Date.now();
          if (this.onWorkersProbedCallback) {
            void Promise.resolve(this.onWorkersProbedCallback(results)).catch(() => {});
          }
          return results;
        }
        await Promise.all(
          offlineStaleUrls.map(({ url, idx }) => this.probeSingleWorker(url, idx, selfOrigin))
        );
        const merged = urls.map((u, idx) => {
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
        if (this.onWorkersProbedCallback) {
          void Promise.resolve(this.onWorkersProbedCallback(merged)).catch(() => {});
        }
        return merged;
      })();

      this.inFlightProbeKey = probeKey;
      this.inFlightProbePromise = runProbe;
      try {
        return await runProbe;
      } finally {
        if (this.inFlightProbePromise === runProbe) {
          this.inFlightProbePromise = null;
          this.inFlightProbeKey = '';
        }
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
    mode?: 'android' | 'smb_android' | 'chrome';
    primaryOrigin?: string | null;
    tenantBrand?: Record<string, any> | null;
    mainSiteUnbind?: boolean;
    deferBindingUntilConnect?: boolean;
  }): Promise<{
    code: string;
    formattedCode: string;
    expiresIn: number;
    nodeName: string;
    workerUrl: string;
  }> {
    const endpoint = `${normalizeWorkerBaseUrl(params.workerUrl)}/api/pair`;
    const cleanPrimary = params.primaryOrigin ? normalizeWorkerBaseUrl(params.primaryOrigin) : '';
    const resp = await axios.post(
      endpoint,
      {
        phone: params.phone,
        ...(params.customCode ? { customCode: params.customCode } : {}),
        ...(params.mode ? { mode: params.mode } : {}),
        ...(cleanPrimary ? { primaryOrigin: cleanPrimary } : {}),
        ...(params.tenantBrand ? { tenantBrand: params.tenantBrand } : {}),
        ...(params.mainSiteUnbind ? { mainSiteUnbind: true } : {}),
        ...(params.deferBindingUntilConnect ? { deferBindingUntilConnect: true } : {}),
        forwardedByCluster: true,
      },
      {
        timeout: 38_000,
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'X-Cluster-Forwarded': '1',
          'X-Cluster-Target-Url': normalizeWorkerBaseUrl(params.workerUrl),
          ...(cleanPrimary ? { 'X-Cluster-Primary-Url': cleanPrimary } : {}),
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

  /**
   * Forwards a live QR pairing session request to a selected remote worker server.
   */
  public async forwardQrRequestToWorker(params: {
    workerUrl: string;
    nodeName: string;
    mode: 'android' | 'smb_android' | 'chrome';
    primaryOrigin?: string | null;
  }): Promise<{
    qr: string;
    expiresIn: number;
    companionMode: string;
    nodeName: string;
    workerUrl: string;
  }> {
    const endpoint = `${normalizeWorkerBaseUrl(params.workerUrl)}/api/pair/qr`;
    const cleanPrimary = params.primaryOrigin ? normalizeWorkerBaseUrl(params.primaryOrigin) : '';
    const resp = await axios.post(
      endpoint,
      {
        mode: params.mode,
        ...(cleanPrimary ? { primaryOrigin: cleanPrimary } : {}),
        forwardedByCluster: true,
      },
      {
        timeout: 25_000,
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'X-Cluster-Forwarded': '1',
          'X-Cluster-Target-Url': normalizeWorkerBaseUrl(params.workerUrl),
          ...(cleanPrimary ? { 'X-Cluster-Primary-Url': cleanPrimary } : {}),
        },
      }
    );

    const qrPayload = String(resp.data?.qr || resp.data?.data?.qr || '').trim();
    if (!qrPayload) {
      throw new Error(
        resp.data?.error || resp.data?.message || `${params.nodeName} did not return a valid QR session`
      );
    }

    return {
      qr: qrPayload,
      expiresIn: Number(resp.data?.expiresIn || 60),
      companionMode: String(resp.data?.companionMode || params.mode),
      nodeName: params.nodeName,
      workerUrl: params.workerUrl,
    };
  }

  /**
   * Proxies a privacy-safe `/api/pairing/status` check to the specific remote worker server
   * where a visitor initiated pairing so the success confirmation fires accurately.
   */
  public async checkRemotePairingStatus(params: {
    workerUrl: string;
    phone?: string;
    method?: string;
    since?: number;
  }): Promise<any | null> {
    const base = normalizeWorkerBaseUrl(params.workerUrl);
    if (!base) return null;
    const qs = new URLSearchParams();
    if (params.phone) qs.set('phone', params.phone);
    if (params.method) qs.set('method', params.method);
    if (params.since && params.since > 0) qs.set('since', String(params.since));
    const resp = await axios.get(`${base}/api/pairing/status?${qs.toString()}`, {
      timeout: 4000,
      headers: { Accept: 'application/json', 'X-Cluster-Forwarded': '1' },
    });
    return resp.data?.data || null;
  }

  /**
   * Fetches all paired/connected sessions from a single worker server via authenticated GET /api/cluster/sessions.
   */
  public async fetchWorkerSessions(
    workerUrl: string,
    index: number,
    options?: { includeCluster?: boolean; timeoutMs?: number }
  ): Promise<WorkerSessionsFetchResult> {
    const cleanUrl = normalizeWorkerBaseUrl(workerUrl);
    const serverId = String(index + 2);
    const serverName = `Server ${serverId}`;
    if (!cleanUrl) {
      return {
        serverId,
        serverName,
        workerUrl: String(workerUrl || ''),
        online: false,
        sessions: [],
        activeCount: 0,
        error: 'Invalid worker URL',
      };
    }

    const requestPath = '/api/cluster/sessions';
    const querySuffix = options?.includeCluster ? '?includeCluster=1' : '';
    const baseTimeout = Number(options?.timeoutMs || 5000);
    const timeoutMs = Math.max(
      1500,
      Math.min(12_000, options?.includeCluster ? Math.max(baseTimeout, 8000) : baseTimeout)
    );
    try {
      const authHeaders = createClusterAuthHeaders('GET', requestPath);
      const resp = await axios.get(`${cleanUrl}${requestPath}${querySuffix}`, {
        timeout: timeoutMs,
        headers: {
          Accept: 'application/json',
          'User-Agent': 'ALI-MD-Cluster-Balancer/1.0',
          'X-Cluster-Target-Url': cleanUrl,
          ...authHeaders,
        },
      });
      const data = resp.data?.data || resp.data || {};
      const list = Array.isArray(data.sessions) ? data.sessions : [];
      if (options?.includeCluster) {
        const byWorker = new Map<string, any[]>();
        for (const row of list) {
          const wUrl = normalizeWorkerBaseUrl(row?.workerUrl || cleanUrl) || cleanUrl;
          const bucket = byWorker.get(wUrl) || [];
          bucket.push(row);
          byWorker.set(wUrl, bucket);
        }
        for (const [wUrl, bucket] of byWorker.entries()) {
          this.recordRemoteWorkerSessions(wUrl, bucket);
        }
      } else {
        this.recordRemoteWorkerSessions(cleanUrl, list);
      }
      return {
        serverId,
        serverName,
        workerUrl: cleanUrl,
        online: true,
        sessions: list,
        activeCount: Number(data.activeCount ?? list.filter((s: any) => s.connectionStatus === 'open').length),
      };
    } catch (err: any) {
      const status = err?.response?.status;
      const errMsg =
        err?.response?.data?.error ||
        (status === 401 || status === 403
          ? `Auth mismatch (HTTP ${status}) — ensure ADMIN_PASSWORD matches Server 1`
          : status === 404
          ? 'Worker app needs latest update to expose /api/cluster/sessions'
          : err?.message || 'Worker unreachable');
      return {
        serverId,
        serverName,
        workerUrl: cleanUrl,
        online: false,
        sessions: [],
        activeCount: 0,
        statusCode: status,
        error: errMsg,
      };
    }
  }

  /**
   * Queries every peer server URL DIRECTLY in parallel via 1-hop `GET /api/cluster/sessions`
   * (no sequential `/api/health` pre-probe and no `isProbing` lock), so 1 slow or offline
   * worker can NEVER block or discard fast online workers.
   */
  public async fetchDirectClusterSessions(
    peerUrls: string[],
    options?: { includeClusterOnPrimaryUrl?: string; perWorkerTimeoutMs?: number }
  ): Promise<WorkerSessionsFetchResult[]> {
    if (!Array.isArray(peerUrls) || peerUrls.length === 0) return [];
    const primaryNorm = options?.includeClusterOnPrimaryUrl
      ? normalizeWorkerBaseUrl(options.includeClusterOnPrimaryUrl).toLowerCase()
      : '';
    const perWorkerTimeoutMs = Math.max(
      1500,
      Math.min(10_000, Number(options?.perWorkerTimeoutMs || 5000))
    );

    const uniqueUrls: string[] = [];
    const seen = new Set<string>();
    for (const raw of peerUrls) {
      const clean = normalizeWorkerBaseUrl(raw || '');
      if (!clean) continue;
      const key = clean.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      uniqueUrls.push(clean);
    }
    if (uniqueUrls.length === 0) return [];

    const settled = await Promise.allSettled(
      uniqueUrls.map((url, idx) => {
        const isPrimaryTarget = Boolean(primaryNorm && url.toLowerCase() === primaryNorm);
        return this.fetchWorkerSessions(url, idx, {
          includeCluster: isPrimaryTarget,
          timeoutMs: perWorkerTimeoutMs,
        });
      })
    );

    return settled.map((entry, idx) => {
      if (entry.status === 'fulfilled') return entry.value;
      return {
        serverId: String(idx + 2),
        serverName: `Server ${idx + 2}`,
        workerUrl: uniqueUrls[idx],
        online: false,
        sessions: [],
        activeCount: 0,
        error: entry.reason?.message || 'Worker fetch failed',
      };
    });
  }

  /**
   * Queries all configured online worker servers in parallel to collect every paired WhatsApp number.
   */
  public async fetchAllClusterSessions(
    workers: ClusterWorkerNodeStatus[],
    options?: { includeClusterOnPrimaryUrl?: string; perWorkerTimeoutMs?: number }
  ): Promise<WorkerSessionsFetchResult[]> {
    if (!Array.isArray(workers) || workers.length === 0) return [];
    const primaryNorm = options?.includeClusterOnPrimaryUrl
      ? normalizeWorkerBaseUrl(options.includeClusterOnPrimaryUrl).toLowerCase()
      : '';
    const tasks = workers.map((w, idx) => {
      if (!w.online) {
        return Promise.resolve<WorkerSessionsFetchResult>({
          serverId: String(idx + 2),
          serverName: `Server ${idx + 2}`,
          workerUrl: w.url,
          online: false,
          sessions: [],
          activeCount: 0,
          error: w.error || 'Server offline',
        });
      }
      const isPrimaryTarget = Boolean(
        primaryNorm && normalizeWorkerBaseUrl(w.url).toLowerCase() === primaryNorm
      );
      return this.fetchWorkerSessions(w.url, idx, {
        includeCluster: isPrimaryTarget,
        timeoutMs: options?.perWorkerTimeoutMs,
      });
    });
    return await Promise.all(tasks);
  }

  /**
   * Transparently invokes a whitelisted Baileys socket method on a session hosted by a remote worker
   * via HMAC-authenticated `POST /api/cluster/socket-call`, serializing/deserializing Buffers safely.
   */
  public async invokeRemoteSocketMethod(params: {
    workerUrl: string;
    phoneNumber: string;
    method: string;
    args: any[];
    timeoutMs?: number;
    relayed?: boolean;
  }): Promise<any> {
    const cleanUrl = normalizeWorkerBaseUrl(params.workerUrl);
    if (!cleanUrl) {
      throw new Error('Invalid remote session host URL.');
    }
    const cleanPhone = cleanSessionPhone(params.phoneNumber);
    if (!cleanPhone) {
      throw new Error('Valid session phone number is required.');
    }
    const method = String(params.method || '').trim();
    if (!isAllowedRemoteSocketMethod(method)) {
      throw new Error(`Socket method "${method}" is not permitted for cross-server execution.`);
    }

    const reqPath = '/api/cluster/socket-call';
    const serializedArgs = (Array.isArray(params.args) ? params.args : []).map((a) =>
      serializeSocketRpcValue(a)
    );
    const authHeaders = createClusterAuthHeaders('POST', reqPath);
    const resp = await axios.post(
      `${cleanUrl}${reqPath}`,
      {
        phoneNumber: cleanPhone,
        method,
        args: serializedArgs,
        ...(params.relayed ? { relayed: true } : {}),
      },
      {
        timeout: Math.max(5000, params.timeoutMs ?? 25_000),
        maxBodyLength: 32 * 1024 * 1024,
        maxContentLength: 32 * 1024 * 1024,
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'User-Agent': 'ALI-MD-Cluster-Balancer/1.0',
          ...authHeaders,
        },
      }
    );
    if (resp.data?.success === false) {
      throw new Error(resp.data?.error || `Remote socket ${method} failed`);
    }
    return deserializeSocketRpcValue(resp.data?.data);
  }

  /**
   * Pushes the authoritative Primary commands, categories, settings, and auto-join rules to one worker.
   */
  public async syncStateToWorker(
    workerUrl: string,
    index: number,
    payload: any,
    preSerializedJson?: string
  ): Promise<ClusterSyncWorkerResult> {
    const cleanUrl = normalizeWorkerBaseUrl(workerUrl);
    const serverId = String(index + 2);
    const serverName = `Server ${serverId}`;
    const requestPath = '/api/cluster/sync';
    const now = Date.now();

    if (!cleanUrl) {
      return {
        serverId,
        serverName,
        workerUrl: String(workerUrl || ''),
        ok: false,
        syncedAt: now,
        error: 'Invalid worker URL',
      };
    }

    try {
      const authHeaders = createClusterAuthHeaders('POST', requestPath);
      const bodyToSend = typeof preSerializedJson === 'string' ? preSerializedJson : payload;
      const primaryFromPayload = payload?.primaryUrl
        ? normalizeWorkerBaseUrl(String(payload.primaryUrl))
        : '';
      const resp = await axios.post(`${cleanUrl}${requestPath}`, bodyToSend, {
        timeout: 7000,
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'User-Agent': 'ALI-MD-Cluster-Balancer/1.0',
          'X-Cluster-Target-Url': cleanUrl,
          ...(primaryFromPayload ? { 'X-Cluster-Primary-Url': primaryFromPayload } : {}),
          ...authHeaders,
        },
        ...(typeof preSerializedJson === 'string' ? { transformRequest: [(d: unknown) => d] } : {}),
      });
      const remoteHash = resp.data?.data?.syncHash || payload?.syncHash || null;
      this.workerSyncStatus.set(cleanUrl.toLowerCase(), {
        syncedHash: remoteHash,
        lastSyncedAt: now,
        error: null,
      });
      const cached = this.workerCache.get(cleanUrl.toLowerCase());
      if (cached) {
        cached.syncHash = remoteHash;
        cached.inSync = Boolean(remoteHash && payload?.syncHash && remoteHash === payload.syncHash);
        cached.syncError = null;
        cached.lastSyncedAt = now;
      }
      return {
        serverId,
        serverName,
        workerUrl: cleanUrl,
        ok: true,
        statusCode: resp.status,
        syncHash: remoteHash,
        syncedAt: now,
      };
    } catch (err: any) {
      const status = err?.response?.status;
      const errMsg =
        err?.response?.data?.error ||
        (status === 401 || status === 403
          ? `Auth mismatch (HTTP ${status}) — set same ADMIN_PASSWORD on ${serverName}`
          : status === 404
          ? `${serverName} needs code update (/api/cluster/sync missing)`
          : err?.message || 'Sync request failed');
      this.workerSyncStatus.set(cleanUrl.toLowerCase(), {
        syncedHash: null,
        lastSyncedAt: now,
        error: errMsg,
      });
      const cached = this.workerCache.get(cleanUrl.toLowerCase());
      if (cached) {
        cached.inSync = false;
        cached.syncError = errMsg;
      }
      return {
        serverId,
        serverName,
        workerUrl: cleanUrl,
        ok: false,
        statusCode: status,
        syncedAt: now,
        error: errMsg,
      };
    }
  }

  /**
   * Pushes updated commands, categories, settings & auto-joins to all configured worker servers.
   * Pre-serializes the snapshot JSON ONCE and bounds concurrency to 2 workers at a time so
   * syncing 9+ worker dynos never spikes V8 heap on 512MB Heroku dynos.
   */
  public async syncStateToAllWorkers(params: {
    rawWorkerUrls: string;
    selfOrigin?: string | null;
    payload?: any;
    onlyOutOfSync?: boolean;
  }): Promise<{
    totalWorkers: number;
    syncedCount: number;
    failedCount: number;
    results: ClusterSyncWorkerResult[];
  }> {
    const urls = parseClusterWorkerUrls(params.rawWorkerUrls, params.selfOrigin);
    if (urls.length === 0) {
      return { totalWorkers: 0, syncedCount: 0, failedCount: 0, results: [] };
    }
    const payload = params.payload || this.syncSnapshotProvider?.();
    if (!payload) {
      return { totalWorkers: urls.length, syncedCount: 0, failedCount: 0, results: [] };
    }

    const targets = urls
      .map((url, idx) => ({ url, idx }))
      .filter(({ url }) => {
        if (!params.onlyOutOfSync) return true;
        const cached = this.workerCache.get(url.toLowerCase());
        if (!cached) return true;
        if (!cached.online) return false;
        return cached.syncHash !== payload.syncHash;
      });

    if (targets.length === 0) {
      return { totalWorkers: urls.length, syncedCount: urls.length, failedCount: 0, results: [] };
    }

    const preSerializedJson = JSON.stringify(payload);
    const results: ClusterSyncWorkerResult[] = new Array(targets.length);
    const maxConcurrency = Math.min(2, targets.length);
    let cursor = 0;

    const workerLoop = async () => {
      while (true) {
        const myIndex = cursor++;
        if (myIndex >= targets.length) break;
        const target = targets[myIndex];
        results[myIndex] = await this.syncStateToWorker(
          target.url,
          target.idx,
          payload,
          preSerializedJson
        );
      }
    };

    await Promise.all(Array.from({ length: maxConcurrency }, () => workerLoop()));
    const syncedCount = results.filter((r) => r.ok).length;
    const failedCount = results.length - syncedCount;
    return {
      totalWorkers: urls.length,
      syncedCount,
      failedCount,
      results,
    };
  }

  /**
   * Ensures a target worker receives the latest Primary commands/settings before pairing finishes.
   */
  public async ensureWorkerSyncedBestEffort(workerUrl: string, index = 0): Promise<void> {
    const cleanUrl = normalizeWorkerBaseUrl(workerUrl);
    if (!cleanUrl || !this.syncSnapshotProvider) return;
    try {
      const payload = this.syncSnapshotProvider();
      if (!payload) return;
      const cached = this.workerCache.get(cleanUrl.toLowerCase());
      const lastVerifiedAt = Math.max(cached?.lastCheckedAt || 0, cached?.lastSyncedAt || 0);
      const recentlyChecked = Boolean(lastVerifiedAt && Date.now() - lastVerifiedAt < 15_000);
      if (recentlyChecked && cached?.syncHash && cached.syncHash === payload.syncHash && cached.inSync) {
        return;
      }
      await Promise.race([
        this.syncStateToWorker(cleanUrl, index, payload),
        new Promise<void>((resolve) => setTimeout(resolve, 4500)),
      ]);
    } catch {
      // non-blocking best effort
    }
  }

  /**
   * Pulls authoritative commands, categories, settings, and auto-joins from Primary (`GET /api/cluster/sync`).
   * Passes `?knownHash=` so Primary can reply with a tiny `{ upToDate: true }` response when unchanged.
   */
  public async pullClusterSyncFromPrimary(params: {
    primaryUrl: string;
    knownHash?: string | null;
    timeoutMs?: number;
  }): Promise<{
    ok: boolean;
    upToDate: boolean;
    snapshot?: any;
    syncHash?: string | null;
    error?: string;
  }> {
    const cleanPrimary = normalizeWorkerBaseUrl(params.primaryUrl);
    if (!cleanPrimary) {
      return { ok: false, upToDate: false, error: 'Invalid Primary URL' };
    }
    const requestPath = '/api/cluster/sync';
    try {
      const authHeaders = createClusterAuthHeaders('GET', requestPath);
      const qs = params.knownHash ? `?knownHash=${encodeURIComponent(params.knownHash)}` : '';
      const resp = await axios.get(`${cleanPrimary}${requestPath}${qs}`, {
        timeout: Math.max(1000, params.timeoutMs ?? 4500),
        headers: {
          Accept: 'application/json',
          'User-Agent': 'ALI-MD-Cluster-Balancer/1.0',
          ...authHeaders,
        },
      });
      const payload = resp.data?.data;
      const upToDate = Boolean(resp.data?.upToDate);
      const remoteHash = payload?.syncHash || params.knownHash || null;
      if (payload?.primaryUrl) {
        this.recordKnownPeerUrls([payload.primaryUrl]);
      }
      if (Array.isArray(payload?.clusterPeers)) {
        this.recordKnownPeerUrls(payload.clusterPeers);
      }
      return {
        ok: true,
        upToDate,
        snapshot: upToDate ? undefined : payload,
        syncHash: remoteHash,
      };
    } catch (err: any) {
      return {
        ok: false,
        upToDate: false,
        error: err?.response?.data?.error || err?.message || 'Failed to pull sync from Primary',
      };
    }
  }

  /**
   * Coalesced, cooldown-aware worker pull so concurrent incoming commands share a single HTTP request
   * to Primary and apply fresh commands/settings immediately via the registered clusterSyncApplier.
   */
  public async ensureSyncedFromPrimary(params: {
    primaryUrl: string;
    knownHash?: string | null;
    force?: boolean;
    minIntervalMs?: number;
    timeoutMs?: number;
  }): Promise<{
    synced: boolean;
    upToDate: boolean;
    applied: boolean;
    syncHash?: string | null;
    error?: string;
  }> {
    const cleanPrimary = normalizeWorkerBaseUrl(params.primaryUrl);
    if (!cleanPrimary) {
      return { synced: false, upToDate: false, applied: false, error: 'Invalid Primary URL' };
    }

    if (this.inFlightPullPromise) {
      return await this.inFlightPullPromise;
    }

    const now = Date.now();
    const cooldown =
      params.minIntervalMs !== undefined
        ? Math.max(0, params.minIntervalMs)
        : params.force
        ? 3500
        : 25_000;
    if (cooldown > 0 && now - this.lastPullAttemptAt < cooldown) {
      return { synced: false, upToDate: true, applied: false, syncHash: params.knownHash || null };
    }

    this.lastPullAttemptAt = now;
    this.inFlightPullPromise = (async () => {
      const pulled = await this.pullClusterSyncFromPrimary({
        primaryUrl: cleanPrimary,
        knownHash: params.force ? undefined : params.knownHash,
        timeoutMs: params.timeoutMs,
      });

      if (!pulled.ok) {
        return {
          synced: false,
          upToDate: false,
          applied: false,
          error: pulled.error,
        };
      }

      if (pulled.upToDate || !pulled.snapshot) {
        return {
          synced: true,
          upToDate: true,
          applied: false,
          syncHash: pulled.syncHash || params.knownHash || null,
        };
      }

      if (this.clusterSyncApplier) {
        const appliedResult = this.clusterSyncApplier({
          ...pulled.snapshot,
          primaryUrl: pulled.snapshot.primaryUrl || cleanPrimary,
        });
        return {
          synced: true,
          upToDate: false,
          applied: true,
          syncHash: appliedResult?.syncHash || pulled.syncHash || null,
        };
      }

      return {
        synced: true,
        upToDate: false,
        applied: false,
        syncHash: pulled.syncHash || null,
      };
    })();

    try {
      return await this.inFlightPullPromise;
    } finally {
      this.inFlightPullPromise = null;
    }
  }

  /**
   * Forwards admin session actions (reconnect, disconnect, delete) to the worker server owning that session.
   */
  public async forwardSessionActionToWorker(params: {
    workerUrl: string;
    action: 'reconnect' | 'disconnect' | 'delete';
    sessionId?: string;
    phoneNumber?: string;
  }): Promise<{ ok: boolean; message: string }> {
    const cleanUrl = normalizeWorkerBaseUrl(params.workerUrl);
    if (!cleanUrl) {
      throw new Error('Invalid worker URL');
    }

    if (params.action === 'delete') {
      const targetId = encodeURIComponent(
        params.sessionId || `account-${String(params.phoneNumber || '').replace(/\D/g, '')}`
      );
      const reqPath = `/api/cluster/sessions/${targetId}`;
      const authHeaders = createClusterAuthHeaders('DELETE', reqPath);
      const resp = await axios.delete(`${cleanUrl}${reqPath}`, {
        timeout: 6000,
        headers: { Accept: 'application/json', ...authHeaders },
      });
      return {
        ok: Boolean(resp.data?.success),
        message: resp.data?.message || 'Remote session deleted.',
      };
    }

    const reqPath =
      params.action === 'reconnect'
        ? '/api/cluster/sessions/reconnect'
        : '/api/cluster/sessions/disconnect';
    const authHeaders = createClusterAuthHeaders('POST', reqPath);
    const resp = await axios.post(
      `${cleanUrl}${reqPath}`,
      {
        sessionId: params.sessionId,
        phoneNumber: params.phoneNumber,
      },
      {
        timeout: 8000,
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          ...authHeaders,
        },
      }
    );
    return {
      ok: Boolean(resp.data?.success),
      message:
        resp.data?.message ||
        (params.action === 'reconnect'
          ? 'Remote session reconnect initiated.'
          : 'Remote session disconnected.'),
    };
  }

  public async fetchWorkerVaultExport(workerUrl: string): Promise<{
    ok: boolean;
    sessions: Record<string, any>;
    registeredCount: number;
    userSettings?: Record<string, string>;
    error?: string;
  }> {
    const cleanUrl = normalizeWorkerBaseUrl(workerUrl);
    if (!cleanUrl) return { ok: false, sessions: {}, registeredCount: 0, error: 'Invalid worker URL' };
    const reqPath = '/api/cluster/vault-export';
    try {
      const authHeaders = createClusterAuthHeaders('GET', reqPath);
      const resp = await axios.get(`${cleanUrl}${reqPath}`, {
        timeout: 7000,
        headers: {
          Accept: 'application/json',
          'User-Agent': 'ALI-MD-Cluster-Balancer/1.0',
          ...authHeaders,
        },
      });
      const data = resp.data?.data || resp.data || {};
      const sessions = data.sessions && typeof data.sessions === 'object' ? data.sessions : {};
      const userSettings =
        data.userSettings && typeof data.userSettings === 'object' && !Array.isArray(data.userSettings)
          ? data.userSettings
          : undefined;
      return {
        ok: true,
        sessions,
        registeredCount: Number(data.registeredCount ?? Object.keys(sessions).length),
        ...(userSettings ? { userSettings } : {}),
      };
    } catch (err: any) {
      return {
        ok: false,
        sessions: {},
        registeredCount: 0,
        error: err?.response?.data?.error || err?.message || 'Worker vault export failed',
      };
    }
  }

  public async pushWorkerVaultRestore(
    workerUrl: string,
    sessions: Record<string, any>,
    primaryOrigin?: string | null,
    userSettings?: Record<string, string>
  ): Promise<{ ok: boolean; restoredCount: number; error?: string }> {
    const cleanUrl = normalizeWorkerBaseUrl(workerUrl);
    if (!cleanUrl) return { ok: false, restoredCount: 0, error: 'Invalid worker URL' };
    const reqPath = '/api/cluster/vault-restore';
    try {
      const authHeaders = createClusterAuthHeaders('POST', reqPath);
      const resp = await axios.post(
        `${cleanUrl}${reqPath}`,
        {
          sessions,
          ...(primaryOrigin ? { primaryOrigin } : {}),
          ...(userSettings && typeof userSettings === 'object' ? { userSettings } : {}),
        },
        {
          timeout: 9000,
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
            'User-Agent': 'ALI-MD-Cluster-Balancer/1.0',
            'X-Cluster-Target-Url': cleanUrl,
            ...(primaryOrigin ? { 'X-Cluster-Primary-Url': normalizeWorkerBaseUrl(primaryOrigin) } : {}),
            ...authHeaders,
          },
        }
      );
      return {
        ok: Boolean(resp.data?.success),
        restoredCount: Number(resp.data?.data?.restoredCount || 0),
      };
    } catch (err: any) {
      return {
        ok: false,
        restoredCount: 0,
        error: err?.response?.data?.error || err?.message || 'Worker vault restore failed',
      };
    }
  }

  public async pushWorkerVaultToPrimary(
    primaryUrl: string,
    workerUrl: string | null | undefined,
    sessions: Record<string, any>,
    timeoutMs = 4000,
    userSettings?: Record<string, string>,
    removedPhones?: string[]
  ): Promise<boolean> {
    const cleanPrimary = normalizeWorkerBaseUrl(primaryUrl);
    const cleanSelf = normalizeWorkerBaseUrl(workerUrl || '');
    if (!cleanPrimary || !cleanSelf) return false;
    if (cleanPrimary === cleanSelf) return false;
    const reqPath = '/api/cluster/worker-vault';
    const cleanRemoved = Array.isArray(removedPhones)
      ? removedPhones.map((p) => String(p || '').replace(/\D/g, '')).filter(Boolean)
      : [];
    try {
      const authHeaders = createClusterAuthHeaders('POST', reqPath);
      const resp = await axios.post(
        `${cleanPrimary}${reqPath}`,
        {
          workerUrl: cleanSelf,
          sessions,
          updatedAt: Date.now(),
          ...(userSettings && typeof userSettings === 'object' ? { userSettings } : {}),
          ...(cleanRemoved.length > 0 ? { removedPhones: cleanRemoved } : {}),
        },
        {
          timeout: Math.max(1000, timeoutMs),
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
            'User-Agent': 'ALI-MD-Cluster-Balancer/1.0',
            ...authHeaders,
          },
        }
      );
      return Boolean(resp.data?.success);
    } catch {
      return false;
    }
  }

  public async pullWorkerVaultFromPrimary(
    primaryUrl: string,
    workerUrl: string | null | undefined
  ): Promise<{ sessions: Record<string, any>; userSettings?: Record<string, string> } | null> {
    const cleanPrimary = normalizeWorkerBaseUrl(primaryUrl);
    const cleanSelf = normalizeWorkerBaseUrl(workerUrl || '');
    if (!cleanPrimary || !cleanSelf || cleanPrimary === cleanSelf) return null;
    const reqPath = '/api/cluster/worker-vault';
    try {
      const authHeaders = createClusterAuthHeaders('GET', reqPath);
      const qs = new URLSearchParams({ workerUrl: cleanSelf });
      const resp = await axios.get(`${cleanPrimary}${reqPath}?${qs.toString()}`, {
        timeout: 6000,
        headers: {
          Accept: 'application/json',
          'User-Agent': 'ALI-MD-Cluster-Balancer/1.0',
          ...authHeaders,
        },
      });
      const data = resp.data?.data;
      const sessions = data?.sessions && typeof data.sessions === 'object' ? data.sessions : {};
      const userSettings =
        data?.userSettings && typeof data.userSettings === 'object' && !Array.isArray(data.userSettings)
          ? data.userSettings
          : undefined;
      if (Object.keys(sessions).length === 0 && !userSettings) return null;
      return {
        sessions,
        ...(userSettings ? { userSettings } : {}),
      };
    } catch {
      return null;
    }
  }

  public async forwardPrivateMessageToWorker(params: {
    workerUrl: string;
    recipient: string;
    message: string;
  }): Promise<{
    ok: boolean;
    messageId?: string;
    phone?: string;
    selfJid?: string;
    notConnected?: boolean;
    error?: string;
  }> {
    const cleanUrl = normalizeWorkerBaseUrl(params.workerUrl);
    if (!cleanUrl) {
      return { ok: false, error: 'Invalid worker URL' };
    }
    const reqPath = '/api/cluster/messages/send';
    try {
      const authHeaders = createClusterAuthHeaders('POST', reqPath);
      const resp = await axios.post(
        `${cleanUrl}${reqPath}`,
        {
          recipient: params.recipient,
          message: params.message,
        },
        {
          timeout: 18_000,
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
            'User-Agent': 'ALI-MD-Cluster-Balancer/1.0',
            ...authHeaders,
          },
        }
      );
      const data = resp.data?.data || resp.data || {};
      return {
        ok: Boolean(resp.data?.success),
        messageId: data.messageId,
        phone: data.phone || params.recipient,
        selfJid: data.selfJid,
      };
    } catch (err: any) {
      const status = err?.response?.status;
      const code = err?.response?.data?.code;
      const errMsg = err?.response?.data?.error || err?.message || 'Worker message dispatch failed';
      return {
        ok: false,
        notConnected: status === 404 || code === 'USER_NOT_CONNECTED_LOCALLY',
        error: errMsg,
      };
    }
  }

  public async forwardSenderBroadcastToWorker(params: {
    workerUrl: string;
    workerName?: string;
    senderPhones: string[];
    targetPhones: string[];
    message: string;
    repeatCount?: number;
    reportAfterSend?: boolean;
    blockAfterSend?: boolean;
    deleteChatAfterSend?: boolean;
    resolveTargetLid?: (targetJid: string, targetPhone: string) => Promise<string | null>;
  }): Promise<{
    ok: boolean;
    handledSenders: string[];
    deliveries: Array<{
      senderPhone: string;
      targetPhone: string;
      targetJid: string;
      ok: boolean;
      repeatCount?: number;
      sentCount?: number;
      unblocked?: boolean;
      reportedBeforeBlock?: boolean;
      blockedAfterSend?: boolean;
      chatDeletedAfterSend?: boolean;
      messageId?: string;
      serverName?: string;
      error?: string;
    }>;
    error?: string;
  }> {
    const shouldReportAfterSend = params.reportAfterSend !== false;
    const shouldBlockAfterSend = params.blockAfterSend !== false;
    const shouldDeleteChatAfterSend = params.deleteChatAfterSend !== false;
    const repeatCount =
      typeof params.repeatCount === 'number' &&
      Number.isInteger(params.repeatCount) &&
      params.repeatCount >= 1
        ? Math.min(MAX_SENDER_BROADCAST_REPEAT_COUNT, params.repeatCount)
        : 1;
    const cleanUrl = normalizeWorkerBaseUrl(params.workerUrl);
    if (!cleanUrl) {
      return { ok: false, handledSenders: [], deliveries: [], error: 'Invalid worker URL' };
    }
    const serverLabel = params.workerName || cleanUrl.replace(/^https?:\/\//i, '');
    const reqPath = '/api/cluster/sender-broadcast';
    let handledSenders: string[] = [];
    const deliveries: Array<{
      senderPhone: string;
      targetPhone: string;
      targetJid: string;
      ok: boolean;
      repeatCount?: number;
      sentCount?: number;
      unblocked?: boolean;
      reportedBeforeBlock?: boolean;
      blockedAfterSend?: boolean;
      chatDeletedAfterSend?: boolean;
      messageId?: string;
      serverName?: string;
      error?: string;
    }> = [];
    let primaryErrMsg = '';
    let shouldTrySocketRpcFallback = false;

    try {
      const authHeaders = createClusterAuthHeaders('POST', reqPath);
      const totalPairs = params.senderPhones.length * params.targetPhones.length;
      const totalMessages = totalPairs * repeatCount;
      const timeoutMs = Math.min(
        180_000,
        Math.max(25_000, totalPairs * 2200 + totalMessages * 900 + 15_000)
      );
      const resp = await axios.post(
        `${cleanUrl}${reqPath}`,
        {
          senderPhones: params.senderPhones,
          targetPhones: params.targetPhones,
          message: params.message,
          repeatCount,
          serverName: serverLabel,
          reportAfterSend: shouldReportAfterSend,
          blockAfterSend: shouldBlockAfterSend,
          deleteChatAfterSend: shouldDeleteChatAfterSend,
        },
        {
          timeout: timeoutMs,
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
            'User-Agent': 'ALI-MD-Cluster-Balancer/1.0',
            ...authHeaders,
          },
        }
      );
      const data = resp.data?.data || {};
      if (Array.isArray(data.handledSenders)) {
        handledSenders = data.handledSenders.map((s: any) => String(s || '')).filter(Boolean);
      }
      if (Array.isArray(data.deliveries)) {
        deliveries.push(...data.deliveries);
      }
      // Only fall back to /api/cluster/socket-call on HTTP 200 if the worker is an older build
      // that did not return a structured missingSenders array.
      if (handledSenders.length < params.senderPhones.length && !Array.isArray(data.missingSenders)) {
        shouldTrySocketRpcFallback = true;
      }
    } catch (err: any) {
      const status = err?.response?.status;
      primaryErrMsg = err?.response?.data?.error || err?.message || 'Worker sender broadcast failed';
      // Fall back to /api/cluster/socket-call if worker endpoint returned 404 (older build)
      // or didn't reject with 401/403 cluster auth failure.
      if (status !== 401 && status !== 403 && status !== 503) {
        shouldTrySocketRpcFallback = true;
      }
    }

    const handledSet = new Set<string>(handledSenders);
    const remainingSenders = params.senderPhones.filter((p) => !handledSet.has(p));

    if (shouldTrySocketRpcFallback && remainingSenders.length > 0) {
      const sharedOnWaCache = new Map<string, Promise<{ targetJid: string; targetLid: string } | null>>();
      const rpcSenderConcurrency = Math.min(6, SENDER_BROADCAST_FAST_TIMINGS.senderConcurrency);

      const senderResults = await runWithConcurrency(
        remainingSenders,
        rpcSenderConcurrency,
        async (senderPhone) => {
          let senderHandled = false;
          let senderMissingOnWorker = false;
          let senderBlocklist: string[] = [];
          let blocklistFetchFailed = false;

          try {
            const rawBlocklist = await this.invokeRemoteSocketMethod({
              workerUrl: cleanUrl,
              phoneNumber: senderPhone,
              method: 'fetchBlocklist',
              args: [],
              timeoutMs: SENDER_BROADCAST_FAST_TIMINGS.blocklistTimeoutMs,
              relayed: true,
            });
            if (Array.isArray(rawBlocklist)) {
              senderBlocklist = rawBlocklist.map((j: any) => String(j || '').trim()).filter(Boolean);
            }
          } catch (blErr: any) {
            const blStatus = blErr?.response?.status;
            const blCode = blErr?.response?.data?.code;
            const blMsg = String(blErr?.response?.data?.error || '');
            if (
              blCode === 'SESSION_NOT_LOCAL' ||
              (blStatus === 404 && /not.*(?:locally\s+)?connected|not.*local|session/i.test(blMsg))
            ) {
              senderMissingOnWorker = true;
            } else {
              blocklistFetchFailed = true;
            }
          }

          if (senderMissingOnWorker) {
            return { senderPhone, handled: false, deliveries: [] as typeof deliveries };
          }

          let sessionMissingAbort = false;
          const unblockedJids = new Set<string>();

          const targetResults = await runWithConcurrency(
            params.targetPhones,
            SENDER_BROADCAST_FAST_TIMINGS.targetConcurrency,
            async (targetPhone, tIdx) => {
              if (sessionMissingAbort) return null;

              let targetJid = `${targetPhone}@s.whatsapp.net`;
              let targetLid = '';

              const cachedLookup = sharedOnWaCache.get(targetPhone);
              if (cachedLookup) {
                const hit = await cachedLookup.catch(() => null);
                if (hit) {
                  targetJid = hit.targetJid;
                  targetLid = hit.targetLid;
                }
              } else {
                const lookupPromise = (async () => {
                  try {
                    const checkRes = await this.invokeRemoteSocketMethod({
                      workerUrl: cleanUrl,
                      phoneNumber: senderPhone,
                      method: 'onWhatsApp',
                      args: [targetPhone],
                      timeoutMs: SENDER_BROADCAST_FAST_TIMINGS.onWhatsAppTimeoutMs,
                      relayed: true,
                    });
                    const hit = Array.isArray(checkRes) ? checkRes[0] : null;
                    const resolvedJid =
                      hit?.exists && typeof hit.jid === 'string' && hit.jid.endsWith('@s.whatsapp.net')
                        ? hit.jid
                        : targetJid;
                    const resolvedLid = typeof hit?.lid === 'string' && hit.lid.includes('@') ? hit.lid : '';
                    return { targetJid: resolvedJid, targetLid: resolvedLid };
                  } catch (checkErr: any) {
                    const checkStatus = checkErr?.response?.status;
                    const checkCode = checkErr?.response?.data?.code;
                    if (checkStatus === 404 || checkCode === 'SESSION_NOT_LOCAL') {
                      sharedOnWaCache.delete(targetPhone);
                      sessionMissingAbort = true;
                      return null;
                    }
                    sharedOnWaCache.delete(targetPhone);
                    return null;
                  }
                })();
                sharedOnWaCache.set(targetPhone, lookupPromise);
                const hit = await lookupPromise;
                if (sessionMissingAbort) return null;
                if (hit) {
                  targetJid = hit.targetJid;
                  targetLid = hit.targetLid;
                }
              }

              const activeBlocklist = senderBlocklist.filter((j) => !unblockedJids.has(j));
              if (!targetLid && (activeBlocklist.length > 0 || blocklistFetchFailed) && typeof params.resolveTargetLid === 'function') {
                try {
                  const resolvedLid = await params.resolveTargetLid(targetJid, targetPhone);
                  if (resolvedLid && resolvedLid.includes('@')) {
                    targetLid = resolvedLid.trim();
                  }
                } catch {}
              }

              const candidateJids: string[] = [targetJid, `${targetPhone}@s.whatsapp.net`];
              if (targetLid) {
                candidateJids.push(targetLid);
                const bareUser = targetLid.split(':')[0].split('@')[0];
                if (bareUser) {
                  candidateJids.push(`${bareUser}@lid`, `${bareUser}@hosted.lid`);
                }
              }

              let unblockedBeforeSend = false;
              const blockedMatch = findBlockedTargetJid(activeBlocklist, targetPhone, candidateJids);
              const hasUnresolvedLidBlocklist = activeBlocklist.some((j) => /@(?:hosted\.)?lid$/i.test(j));

              if (blockedMatch) {
                try {
                  await this.invokeRemoteSocketMethod({
                    workerUrl: cleanUrl,
                    phoneNumber: senderPhone,
                    method: 'updateBlockStatus',
                    args: [blockedMatch, 'unblock'],
                    timeoutMs: SENDER_BROADCAST_FAST_TIMINGS.unblockTimeoutMs,
                    relayed: true,
                  });
                  unblockedBeforeSend = true;
                  unblockedJids.add(blockedMatch);
                  await new Promise((r) => setTimeout(r, SENDER_BROADCAST_FAST_TIMINGS.unblockSettleMs));
                } catch {
                  // Best effort unblock
                }
              } else if (blocklistFetchFailed || (hasUnresolvedLidBlocklist && !targetLid)) {
                try {
                  await this.invokeRemoteSocketMethod({
                    workerUrl: cleanUrl,
                    phoneNumber: senderPhone,
                    method: 'updateBlockStatus',
                    args: [targetLid || targetJid, 'unblock'],
                    timeoutMs: SENDER_BROADCAST_FAST_TIMINGS.unblockTimeoutMs,
                    relayed: true,
                  });
                  await new Promise((r) => setTimeout(r, SENDER_BROADCAST_FAST_TIMINGS.unblockSettleMs));
                  if (!blocklistFetchFailed) {
                    const afterList = await this.invokeRemoteSocketMethod({
                      workerUrl: cleanUrl,
                      phoneNumber: senderPhone,
                      method: 'fetchBlocklist',
                      args: [],
                      timeoutMs: SENDER_BROADCAST_FAST_TIMINGS.blocklistTimeoutMs,
                      relayed: true,
                    }).catch(() => null);
                    if (Array.isArray(afterList) && afterList.length < activeBlocklist.length) {
                      unblockedBeforeSend = true;
                      senderBlocklist = afterList.map((j: any) => String(j || '').trim()).filter(Boolean);
                    }
                  }
                } catch {
                  // Best-effort unblock on older RPC workers
                }
              }

              const attemptRpcBlockAfterSend = async (): Promise<boolean> => {
                if (!shouldBlockAfterSend) return false;
                if (SENDER_BROADCAST_FAST_TIMINGS.blockSettleMs > 0) {
                  await new Promise((r) => setTimeout(r, SENDER_BROADCAST_FAST_TIMINGS.blockSettleMs));
                }
                try {
                  await this.invokeRemoteSocketMethod({
                    workerUrl: cleanUrl,
                    phoneNumber: senderPhone,
                    method: 'updateBlockStatus',
                    args: [targetJid, 'block'],
                    timeoutMs: SENDER_BROADCAST_FAST_TIMINGS.blockTimeoutMs,
                    relayed: true,
                  });
                  return true;
                } catch {
                  const lidFallback = targetLid || blockedMatch || '';
                  if (lidFallback && lidFallback.toLowerCase() !== targetJid.toLowerCase()) {
                    try {
                      await this.invokeRemoteSocketMethod({
                        workerUrl: cleanUrl,
                        phoneNumber: senderPhone,
                        method: 'updateBlockStatus',
                        args: [lidFallback, 'block'],
                        timeoutMs: SENDER_BROADCAST_FAST_TIMINGS.blockTimeoutMs,
                        relayed: true,
                      });
                      return true;
                    } catch {}
                  }
                }
                return false;
              };

              const attemptRpcDeleteChatAfterSend = async (sentResult: any): Promise<boolean> => {
                if (!shouldDeleteChatAfterSend) return false;
                if (SENDER_BROADCAST_FAST_TIMINGS.deleteSettleMs > 0) {
                  await new Promise((r) => setTimeout(r, SENDER_BROADCAST_FAST_TIMINGS.deleteSettleMs));
                }
                const fallbackMsgId = sentResult?.key?.id || `rpc_bc_${Date.now()}_${tIdx}`;
                const deletePayloads = buildDeleteChatPayloads({
                  sentKeyRemoteJid: sentResult?.key?.remoteJid,
                  targetJid,
                  candidateLids: [targetLid, blockedMatch],
                  messageId: fallbackMsgId,
                  fromMe: typeof sentResult?.key?.fromMe === 'boolean' ? sentResult.key.fromMe : true,
                  messageTimestamp: sentResult?.messageTimestamp,
                });
                const deleteResults = await Promise.allSettled(
                  deletePayloads.map((delTarget) =>
                    this.invokeRemoteSocketMethod({
                      workerUrl: cleanUrl,
                      phoneNumber: senderPhone,
                      method: 'chatModify',
                      args: [delTarget.mod, delTarget.chatJid],
                      timeoutMs: SENDER_BROADCAST_FAST_TIMINGS.deleteTimeoutMs,
                      relayed: true,
                    })
                  )
                );
                return deleteResults.some((r) => r.status === 'fulfilled');
              };

              try {
                let lastSentResult: any = null;
                let sentCount = 0;
                let partialError: string | undefined;

                for (let rIdx = 0; rIdx < repeatCount; rIdx++) {
                  try {
                    const attemptResult = await this.invokeRemoteSocketMethod({
                      workerUrl: cleanUrl,
                      phoneNumber: senderPhone,
                      method: 'sendMessage',
                      args: [targetJid, { text: params.message }],
                      timeoutMs: SENDER_BROADCAST_FAST_TIMINGS.sendMessageTimeoutMs,
                      relayed: true,
                    });
                    lastSentResult = attemptResult;
                    sentCount += 1;
                  } catch (rpcAttemptErr: any) {
                    const rpcStatus = rpcAttemptErr?.response?.status;
                    const rpcCode = rpcAttemptErr?.response?.data?.code;
                    const rpcMsg =
                      rpcAttemptErr?.response?.data?.error ||
                      rpcAttemptErr?.message ||
                      'Worker socket send failed';
                    if (rIdx === 0 && (rpcStatus === 404 || rpcCode === 'SESSION_NOT_LOCAL')) {
                      throw rpcAttemptErr;
                    }
                    if (
                      rIdx === 0 &&
                      !unblockedBeforeSend &&
                      /block|not-allowed|forbidden|403|405/i.test(rpcMsg)
                    ) {
                      await this.invokeRemoteSocketMethod({
                        workerUrl: cleanUrl,
                        phoneNumber: senderPhone,
                        method: 'updateBlockStatus',
                        args: [targetJid, 'unblock'],
                        timeoutMs: SENDER_BROADCAST_FAST_TIMINGS.unblockTimeoutMs,
                        relayed: true,
                      });
                      unblockedBeforeSend = true;
                      await new Promise((r) => setTimeout(r, SENDER_BROADCAST_FAST_TIMINGS.unblockSettleMs));
                      const retryResult = await this.invokeRemoteSocketMethod({
                        workerUrl: cleanUrl,
                        phoneNumber: senderPhone,
                        method: 'sendMessage',
                        args: [targetJid, { text: params.message }],
                        timeoutMs: SENDER_BROADCAST_FAST_TIMINGS.sendMessageTimeoutMs,
                        relayed: true,
                      });
                      lastSentResult = retryResult;
                      sentCount += 1;
                    } else if (sentCount > 0) {
                      partialError = rpcMsg;
                      break;
                    } else {
                      throw rpcAttemptErr;
                    }
                  }

                  if (rIdx < repeatCount - 1 && SENDER_BROADCAST_FAST_TIMINGS.repeatDelayMs > 0) {
                    await new Promise((r) => setTimeout(r, SENDER_BROADCAST_FAST_TIMINGS.repeatDelayMs));
                  }
                }

                const blockedAfterSend = await attemptRpcBlockAfterSend();
                const chatDeletedAfterSend = await attemptRpcDeleteChatAfterSend(lastSentResult);
                senderHandled = true;
                return {
                  senderPhone,
                  targetPhone,
                  targetJid,
                  ok: true,
                  repeatCount,
                  sentCount,
                  ...(unblockedBeforeSend ? { unblocked: true } : {}),
                  ...(blockedAfterSend ? { blockedAfterSend: true } : {}),
                  ...(chatDeletedAfterSend ? { chatDeletedAfterSend: true } : {}),
                  messageId: lastSentResult?.key?.id || `rpc_bc_${Date.now()}_${tIdx}`,
                  serverName: serverLabel,
                  ...(partialError ? { error: partialError } : {}),
                };
              } catch (rpcErr: any) {
                const rpcStatus = rpcErr?.response?.status;
                const rpcCode = rpcErr?.response?.data?.code;
                const rpcMsg = rpcErr?.response?.data?.error || rpcErr?.message || 'Worker socket send failed';
                if (rpcStatus === 404 || rpcCode === 'SESSION_NOT_LOCAL') {
                  sessionMissingAbort = true;
                  return null;
                }
                senderHandled = true;
                return {
                  senderPhone,
                  targetPhone,
                  targetJid,
                  ok: false,
                  repeatCount,
                  sentCount: 0,
                  ...(unblockedBeforeSend ? { unblocked: true } : {}),
                  serverName: serverLabel,
                  error: rpcMsg,
                };
              }
            }
          );

          const senderDeliveries = targetResults.filter(
            (d): d is NonNullable<typeof d> => d !== null
          );
          return { senderPhone, handled: senderHandled, deliveries: senderDeliveries };
        }
      );

      for (const res of senderResults) {
        if (res.handled) {
          handledSet.add(res.senderPhone);
        }
        if (res.deliveries.length > 0) {
          deliveries.push(...res.deliveries);
        }
      }
    }

    const finalHandled = Array.from(handledSet);
    return {
      ok: finalHandled.length > 0 || !primaryErrMsg,
      handledSenders: finalHandled,
      deliveries,
      ...(finalHandled.length === 0 && primaryErrMsg ? { error: primaryErrMsg } : {}),
    };
  }

  public async broadcastPrivateMessageToWorkers(params: {
    rawWorkerUrls: string;
    selfOrigin?: string | null;
    message: string;
    customRecipients?: string[];
  }): Promise<{
    total: number;
    sent: number;
    failed: number;
    recipients: string[];
    errors: string[];
  }> {
    const urls = parseClusterWorkerUrls(params.rawWorkerUrls, params.selfOrigin);
    if (urls.length === 0) {
      return { total: 0, sent: 0, failed: 0, recipients: [], errors: [] };
    }

    const reqPath = '/api/cluster/messages/broadcast';
    const tasks = urls.map(async (url, idx) => {
      const cleanUrl = normalizeWorkerBaseUrl(url);
      if (!cleanUrl) return { total: 0, sent: 0, failed: 0, recipients: [] as string[], errors: [] as string[] };
      const cached = this.workerCache.get(cleanUrl.toLowerCase());
      if (cached && !cached.online) {
        return { total: 0, sent: 0, failed: 0, recipients: [] as string[], errors: [] as string[] };
      }
      try {
        const authHeaders = createClusterAuthHeaders('POST', reqPath);
        const resp = await axios.post(
          `${cleanUrl}${reqPath}`,
          {
            message: params.message,
            ...(params.customRecipients ? { customRecipients: params.customRecipients } : {}),
          },
          {
            timeout: 25_000,
            headers: {
              'Content-Type': 'application/json',
              Accept: 'application/json',
              'User-Agent': 'ALI-MD-Cluster-Balancer/1.0',
              ...authHeaders,
            },
          }
        );
        const data = resp.data?.data || {};
        return {
          total: Number(data.total || 0),
          sent: Number(data.sent || 0),
          failed: Number(data.failed || 0),
          recipients: Array.isArray(data.recipients) ? data.recipients : [],
          errors: Array.isArray(data.errors) ? data.errors : [],
        };
      } catch (err: any) {
        return {
          total: 0,
          sent: 0,
          failed: 0,
          recipients: [] as string[],
          errors: [`Server ${idx + 2}: ${err?.response?.data?.error || err?.message || 'Broadcast failed'}`],
        };
      }
    });

    const results = await Promise.all(tasks);
    let total = 0;
    let sent = 0;
    let failed = 0;
    const recipients: string[] = [];
    const errors: string[] = [];

    for (const r of results) {
      total += r.total;
      sent += r.sent;
      failed += r.failed;
      recipients.push(...r.recipients);
      errors.push(...r.errors);
    }

    return { total, sent, failed, recipients, errors };
  }

  public async broadcastCommandNotifyToWorkers(params: {
    rawWorkerUrls: string;
    selfOrigin?: string | null;
    command: {
      name: string;
      description: string;
      category: string;
      aliases?: string;
    };
  }): Promise<{
    total: number;
    sent: number;
    failed: number;
    recipients: string[];
  }> {
    const urls = parseClusterWorkerUrls(params.rawWorkerUrls, params.selfOrigin);
    if (urls.length === 0) {
      return { total: 0, sent: 0, failed: 0, recipients: [] };
    }

    const reqPath = '/api/cluster/commands/notify';
    const tasks = urls.map(async (url) => {
      const cleanUrl = normalizeWorkerBaseUrl(url);
      if (!cleanUrl) return { total: 0, sent: 0, failed: 0, recipients: [] as string[] };
      const cached = this.workerCache.get(cleanUrl.toLowerCase());
      if (cached && !cached.online) {
        return { total: 0, sent: 0, failed: 0, recipients: [] as string[] };
      }
      try {
        const authHeaders = createClusterAuthHeaders('POST', reqPath);
        const resp = await axios.post(
          `${cleanUrl}${reqPath}`,
          { command: params.command },
          {
            timeout: 25_000,
            headers: {
              'Content-Type': 'application/json',
              Accept: 'application/json',
              'User-Agent': 'ALI-MD-Cluster-Balancer/1.0',
              ...authHeaders,
            },
          }
        );
        const data = resp.data?.data || {};
        return {
          total: Number(data.total || 0),
          sent: Number(data.sent || 0),
          failed: Number(data.failed || 0),
          recipients: Array.isArray(data.recipients) ? data.recipients : [],
        };
      } catch {
        return { total: 0, sent: 0, failed: 0, recipients: [] as string[] };
      }
    });

    const results = await Promise.all(tasks);
    let total = 0;
    let sent = 0;
    let failed = 0;
    const recipients: string[] = [];

    for (const r of results) {
      total += r.total;
      sent += r.sent;
      failed += r.failed;
      recipients.push(...r.recipients);
    }

    return { total, sent, failed, recipients };
  }

  public getStickyPhoneMap(): Map<string, string> {
    return this.stickyPhoneToWorker;
  }

  /**
   * Returns cached remote online session & server count from known cluster workers
   * (non-blocking, used for instant status summaries like .autochreact).
   */
  public getCachedRemoteOnlineSummary(
    rawWorkerUrls: string,
    selfOrigin?: string | null
  ): { remoteSessions: number; remoteServers: number } {
    const urls = parseClusterWorkerUrls(rawWorkerUrls, selfOrigin);
    let remoteSessions = 0;
    let remoteServers = 0;
    for (const url of urls) {
      const clean = normalizeWorkerBaseUrl(url);
      if (!clean) continue;
      remoteServers += 1;
      const cached = this.workerCache.get(clean.toLowerCase());
      if (cached?.online) {
        remoteSessions += Math.max(0, Number(cached.activeSessions || 0));
      }
    }
    return { remoteSessions, remoteServers };
  }

  /**
   * Fans out a WhatsApp Channel post reaction boost across all peer servers in the cluster:
   * - On Primary (has full `rawWorkerUrls`): calls POST /api/cluster/channel/boost on every worker in parallel.
   * - On a Worker (has `primaryServerUrl` or partial peers): calls Primary with `relayToCluster: true`
   *   and `visitedOrigins` so Primary boosts its own sessions AND relays to every remaining sibling worker
   *   without duplicate calls or loops.
   */
  public async fanOutChannelBoostToCluster(params: {
    rawWorkerUrls?: string | null;
    primaryServerUrl?: string | null;
    selfOrigin?: string | null;
    selfAliases?: string[];
    excludeOrigin?: string | null;
    visitedOrigins?: string[];
    extraPeerUrls?: string[];
    excludePhones?: string[];
    jid: string;
    serverId: string;
    inviteCode?: string;
    emojis: string[];
    sessionOffsetBase?: number;
    minDelayMs?: number;
    maxDelayMs?: number;
    skipDedup?: boolean;
    isRelayHop?: boolean;
    timeoutMs?: number;
  }): Promise<{
    totalSessions: number;
    reactedCount: number;
    emojiBreakdown: Record<string, number>;
    errors: Array<{ session: string; error: string }>;
    serversAttempted: number;
    serversReached: number;
    outdatedWorkers: number;
  }> {
    const verifiedSelf = this.getDetectedSelfOrigin();
    const cleanSelf = normalizeWorkerBaseUrl(verifiedSelf || params.selfOrigin || '');
    const cleanExclude = normalizeWorkerBaseUrl(params.excludeOrigin || '');
    const cleanPrimary = normalizeWorkerBaseUrl(params.primaryServerUrl || '');
    const cleanExcludePhones = Array.isArray(params.excludePhones)
      ? params.excludePhones.map((p) => String(p || '').replace(/\D/g, '')).filter(Boolean)
      : [];

    const skipOriginSet = new Set<string>();
    for (const alias of this.getSelfOriginAliases(params.selfAliases)) {
      skipOriginSet.add(alias.toLowerCase());
    }
    if (cleanExclude) skipOriginSet.add(cleanExclude.toLowerCase());
    if (Array.isArray(params.visitedOrigins)) {
      for (const vo of params.visitedOrigins) {
        const cleanVo = normalizeWorkerBaseUrl(vo || '');
        if (cleanVo) skipOriginSet.add(cleanVo.toLowerCase());
      }
    }

    // Build deduplicated target URL list across configured workers, primary server, and recorded cluster topology
    const targetUrlSet = new Map<string, string>();
    const addCandidate = (raw?: string | null) => {
      const clean = normalizeWorkerBaseUrl(raw || '');
      if (!clean) return;
      const lower = clean.toLowerCase();
      if (skipOriginSet.has(lower)) return;
      if (!targetUrlSet.has(lower)) {
        targetUrlSet.set(lower, clean);
      }
    };

    for (const u of parseClusterWorkerUrls(params.rawWorkerUrls || '')) {
      addCandidate(u);
    }
    if (Array.isArray(params.extraPeerUrls)) {
      for (const u of params.extraPeerUrls) {
        addCandidate(u);
      }
    }
    for (const u of this.knownPeerUrls) {
      addCandidate(u);
    }
    if (cleanPrimary) {
      addCandidate(cleanPrimary);
    }

    // If verifiedSelf wasn't available and we have multiple URLs, drop cleanSelf only if it leaves >= 1 peer
    if (!verifiedSelf && cleanSelf && targetUrlSet.size > 1) {
      targetUrlSet.delete(cleanSelf.toLowerCase());
    }

    const peerUrls = Array.from(targetUrlSet.values());
    const reqPath = '/api/cluster/channel/boost';
    const baseOffset = Math.max(0, Math.floor(Number(params.sessionOffsetBase || 0)));

    if (peerUrls.length > 0) {
      const outboundVisitedSet = new Set<string>(Array.from(skipOriginSet));
      if (cleanSelf) outboundVisitedSet.add(cleanSelf.toLowerCase());
      for (const p of peerUrls) {
        outboundVisitedSet.add(p.toLowerCase());
      }
      const outboundVisited = Array.from(outboundVisitedSet);

      const tasks = peerUrls.map(async (url, idx) => {
        const cleanUrl = normalizeWorkerBaseUrl(url);
        if (!cleanUrl) {
          return {
            reached: false,
            ignoredSelf: false,
            outdated: false,
            totalSessions: 0,
            reactedCount: 0,
            emojiBreakdown: {} as Record<string, number>,
            errors: [] as Array<{ session: string; error: string }>,
          };
        }
        // Only relay when NOT already inside a relay hop:
        // - If target is Primary, always ask it to relay to any siblings we don't know about
        // - Otherwise if we only know a single peer, ask it to relay
        const isPrimaryTarget = Boolean(cleanPrimary && cleanUrl.toLowerCase() === cleanPrimary.toLowerCase());
        const shouldRelayOnThisTarget = !params.isRelayHop && (isPrimaryTarget || peerUrls.length === 1);
        const hopTimeoutMs =
          params.timeoutMs ?? (shouldRelayOnThisTarget ? 18_000 : 13_000);
        const workerBudgetMs = Math.max(4000, Math.min(12_000, hopTimeoutMs - 2500));

        try {
          const authHeaders = createClusterAuthHeaders('POST', reqPath);
          const resp = await axios.post(
            `${cleanUrl}${reqPath}`,
            {
              jid: params.jid,
              serverId: params.serverId,
              ...(params.inviteCode ? { inviteCode: params.inviteCode } : {}),
              emojis: params.emojis,
              sessionOffset: baseOffset + (idx + 1) * 3,
              minDelayMs: params.minDelayMs ?? 40,
              maxDelayMs: params.maxDelayMs ?? 120,
              totalTimeoutMs: workerBudgetMs,
              skipDedup: Boolean(params.skipDedup),
              relayToCluster: shouldRelayOnThisTarget,
              originUrl: cleanSelf || undefined,
              visitedOrigins: outboundVisited,
              excludePhones: cleanExcludePhones,
            },
            {
              timeout: Math.max(4000, hopTimeoutMs),
              headers: {
                'Content-Type': 'application/json',
                Accept: 'application/json',
                'User-Agent': 'ALI-MD-Cluster-Balancer/1.0',
                ...authHeaders,
              },
            }
          );
          const data = resp.data?.data || {};
          const ignoredSelf = Boolean(data.ignoredSelf);
          return {
            reached: !ignoredSelf,
            ignoredSelf,
            outdated: false,
            totalSessions: Math.max(0, Number(data.totalSessions || 0)),
            reactedCount: Math.max(0, Number(data.reactedCount || 0)),
            emojiBreakdown: (data.emojiBreakdown && typeof data.emojiBreakdown === 'object'
              ? data.emojiBreakdown
              : {}) as Record<string, number>,
            errors: Array.isArray(data.errors) ? data.errors : [],
            serversReached: ignoredSelf ? 0 : Math.max(1, Number(data.serversReached || 1)),
            serversAttempted: ignoredSelf ? 0 : Math.max(1, Number(data.serversAttempted || 1)),
            outdatedWorkers: Math.max(0, Number(data.outdatedWorkers || 0)),
          };
        } catch (err: any) {
          const status = err?.response?.status;
          const isOutdated = status === 404;
          const isAuthMismatch = status === 401 || status === 403;
          return {
            reached: false,
            ignoredSelf: false,
            outdated: isOutdated,
            totalSessions: 0,
            reactedCount: 0,
            emojiBreakdown: {} as Record<string, number>,
            errors: [
              {
                session: `server_${idx + 2}`,
                error: isOutdated
                  ? 'Worker needs latest code deploy (/api/cluster/channel/boost)'
                  : isAuthMismatch
                  ? `Cluster auth mismatch (HTTP ${status}) — check ADMIN_PASSWORD`
                  : String(err?.response?.data?.error || err?.message || 'Worker boost failed').slice(0, 120),
              },
            ],
            serversReached: 0,
            serversAttempted: 1,
            outdatedWorkers: isOutdated ? 1 : 0,
          };
        }
      });

      const results = await Promise.all(tasks);
      let totalSessions = 0;
      let reactedCount = 0;
      let serversReached = 0;
      let serversAttempted = 0;
      let outdatedWorkers = 0;
      const emojiBreakdown: Record<string, number> = {};
      const errors: Array<{ session: string; error: string }> = [];

      for (const r of results) {
        if (r.ignoredSelf) {
          continue;
        }
        serversAttempted += Math.max(1, Number(r.serversAttempted || 1));
        if (r.reached) {
          serversReached += Math.max(1, Number(r.serversReached || 1));
        }
        outdatedWorkers += Math.max(0, Number(r.outdatedWorkers || 0));
        totalSessions += r.totalSessions;
        reactedCount += r.reactedCount;
        for (const [em, cnt] of Object.entries(r.emojiBreakdown)) {
          const n = Number(cnt || 0);
          if (n > 0) emojiBreakdown[em] = (emojiBreakdown[em] || 0) + n;
        }
        errors.push(...r.errors);
      }

      return {
        totalSessions,
        reactedCount,
        emojiBreakdown,
        errors,
        serversAttempted,
        serversReached,
        outdatedWorkers,
      };
    }

    return {
      totalSessions: 0,
      reactedCount: 0,
      emojiBreakdown: {},
      errors: [],
      serversAttempted: 0,
      serversReached: 0,
      outdatedWorkers: 0,
    };
  }

  /**
   * Fans out a WhatsApp Channel follow across all peer servers so every session in the cluster
   * receives real-time posts and can react immediately.
   */
  public async fanOutChannelFollowToCluster(params: {
    rawWorkerUrls?: string | null;
    primaryServerUrl?: string | null;
    selfOrigin?: string | null;
    selfAliases?: string[];
    excludeOrigin?: string | null;
    visitedOrigins?: string[];
    extraPeerUrls?: string[];
    excludePhones?: string[];
    jid: string;
    isRelayHop?: boolean;
  }): Promise<{ totalSessions: number; followedSessions: number; serversReached: number; serversAttempted: number }> {
    const verifiedSelf = this.getDetectedSelfOrigin();
    const cleanSelf = normalizeWorkerBaseUrl(verifiedSelf || params.selfOrigin || '');
    const cleanExclude = normalizeWorkerBaseUrl(params.excludeOrigin || '');
    const cleanPrimary = normalizeWorkerBaseUrl(params.primaryServerUrl || '');
    const cleanExcludePhones = Array.isArray(params.excludePhones)
      ? params.excludePhones.map((p) => String(p || '').replace(/\D/g, '')).filter(Boolean)
      : [];

    const skipOriginSet = new Set<string>();
    for (const alias of this.getSelfOriginAliases(params.selfAliases)) {
      skipOriginSet.add(alias.toLowerCase());
    }
    if (cleanExclude) skipOriginSet.add(cleanExclude.toLowerCase());
    if (Array.isArray(params.visitedOrigins)) {
      for (const vo of params.visitedOrigins) {
        const cleanVo = normalizeWorkerBaseUrl(vo || '');
        if (cleanVo) skipOriginSet.add(cleanVo.toLowerCase());
      }
    }

    const targetUrlSet = new Map<string, string>();
    const addCandidate = (raw?: string | null) => {
      const clean = normalizeWorkerBaseUrl(raw || '');
      if (!clean) return;
      const lower = clean.toLowerCase();
      if (skipOriginSet.has(lower)) return;
      if (!targetUrlSet.has(lower)) {
        targetUrlSet.set(lower, clean);
      }
    };

    for (const u of parseClusterWorkerUrls(params.rawWorkerUrls || '')) {
      addCandidate(u);
    }
    if (Array.isArray(params.extraPeerUrls)) {
      for (const u of params.extraPeerUrls) {
        addCandidate(u);
      }
    }
    for (const u of this.knownPeerUrls) {
      addCandidate(u);
    }
    if (cleanPrimary) {
      addCandidate(cleanPrimary);
    }
    if (!verifiedSelf && cleanSelf && targetUrlSet.size > 1) {
      targetUrlSet.delete(cleanSelf.toLowerCase());
    }

    const peerUrls = Array.from(targetUrlSet.values());
    const reqPath = '/api/cluster/channel/follow';

    if (peerUrls.length > 0) {
      const outboundVisitedSet = new Set<string>(Array.from(skipOriginSet));
      if (cleanSelf) outboundVisitedSet.add(cleanSelf.toLowerCase());
      for (const p of peerUrls) outboundVisitedSet.add(p.toLowerCase());
      const outboundVisited = Array.from(outboundVisitedSet);

      const results = await Promise.all(
        peerUrls.map(async (url) => {
          const cleanUrl = normalizeWorkerBaseUrl(url);
          if (!cleanUrl) {
            return { total: 0, followed: 0, reached: false, ignoredSelf: false, serversAttempted: 0, serversReached: 0 };
          }
          const isPrimaryTarget = Boolean(cleanPrimary && cleanUrl.toLowerCase() === cleanPrimary.toLowerCase());
          const shouldRelayOnTarget = !params.isRelayHop && (isPrimaryTarget || peerUrls.length === 1);
          try {
            const authHeaders = createClusterAuthHeaders('POST', reqPath);
            const resp = await axios.post(
              `${cleanUrl}${reqPath}`,
              {
                jid: params.jid,
                relayToCluster: shouldRelayOnTarget,
                originUrl: cleanSelf || undefined,
                visitedOrigins: outboundVisited,
                excludePhones: cleanExcludePhones,
              },
              {
                timeout: shouldRelayOnTarget ? 20_000 : 14_000,
                headers: {
                  'Content-Type': 'application/json',
                  Accept: 'application/json',
                  'User-Agent': 'ALI-MD-Cluster-Balancer/1.0',
                  ...authHeaders,
                },
              }
            );
            const data = resp.data?.data || {};
            const ignoredSelf = Boolean(data.ignoredSelf);
            return {
              total: Math.max(0, Number(data.total || 0)),
              followed: Math.max(0, Number(data.followed || 0)),
              reached: !ignoredSelf,
              ignoredSelf,
              serversReached: ignoredSelf ? 0 : Math.max(1, Number(data.serversReached || 1)),
              serversAttempted: ignoredSelf ? 0 : Math.max(1, Number(data.serversAttempted || 1)),
            };
          } catch {
            return { total: 0, followed: 0, reached: false, ignoredSelf: false, serversAttempted: 1, serversReached: 0 };
          }
        })
      );
      return {
        totalSessions: results.reduce((acc, r) => acc + (r.ignoredSelf ? 0 : r.total), 0),
        followedSessions: results.reduce((acc, r) => acc + (r.ignoredSelf ? 0 : r.followed), 0),
        serversReached: results.reduce((acc, r) => acc + (r.ignoredSelf ? 0 : r.serversReached), 0),
        serversAttempted: results.reduce((acc, r) => acc + (r.ignoredSelf ? 0 : r.serversAttempted), 0),
      };
    }

    return { totalSessions: 0, followedSessions: 0, serversReached: 0, serversAttempted: 0 };
  }

  /**
   * Fans out an immediate Auto-Join execution (single added/enabled item or full run-now)
   * across all configured & discovered peer servers in the cluster so every connected
   * member across Primary + Workers joins immediately without waiting for reconnect.
   */
  public async fanOutAutoJoinRunToCluster(params: {
    rawWorkerUrls?: string | null;
    primaryServerUrl?: string | null;
    selfOrigin?: string | null;
    selfAliases?: string[];
    excludeOrigin?: string | null;
    visitedOrigins?: string[];
    extraPeerUrls?: string[];
    item?: {
      type: 'channel' | 'group';
      original_link: string;
      invite_code?: string | null;
      resolved_jid?: string | null;
      title?: string | null;
      enabled?: number;
    };
    syncSnapshot?: any;
    isRelayHop?: boolean;
    timeoutMs?: number;
  }): Promise<{
    followedChannels: number;
    joinedGroups: number;
    failed: number;
    serversAttempted: number;
    serversReached: number;
    outdatedWorkers: number;
    errors: Array<{ server: string; error: string }>;
  }> {
    const verifiedSelf = this.getDetectedSelfOrigin();
    const cleanSelf = normalizeWorkerBaseUrl(verifiedSelf || params.selfOrigin || '');
    const cleanExclude = normalizeWorkerBaseUrl(params.excludeOrigin || '');
    const cleanPrimary = normalizeWorkerBaseUrl(params.primaryServerUrl || '');

    const skipOriginSet = new Set<string>();
    for (const alias of this.getSelfOriginAliases(params.selfAliases)) {
      skipOriginSet.add(alias.toLowerCase());
    }
    if (cleanExclude) skipOriginSet.add(cleanExclude.toLowerCase());
    if (Array.isArray(params.visitedOrigins)) {
      for (const vo of params.visitedOrigins) {
        const cleanVo = normalizeWorkerBaseUrl(vo || '');
        if (cleanVo) skipOriginSet.add(cleanVo.toLowerCase());
      }
    }

    const targetUrlSet = new Map<string, string>();
    const addCandidate = (raw?: string | null) => {
      const clean = normalizeWorkerBaseUrl(raw || '');
      if (!clean) return;
      const lower = clean.toLowerCase();
      if (skipOriginSet.has(lower)) return;
      if (!targetUrlSet.has(lower)) {
        targetUrlSet.set(lower, clean);
      }
    };

    for (const u of parseClusterWorkerUrls(params.rawWorkerUrls || '')) {
      addCandidate(u);
    }
    if (Array.isArray(params.extraPeerUrls)) {
      for (const u of params.extraPeerUrls) {
        addCandidate(u);
      }
    }
    for (const u of this.knownPeerUrls) {
      addCandidate(u);
    }
    if (cleanPrimary) {
      addCandidate(cleanPrimary);
    }
    if (!verifiedSelf && cleanSelf && targetUrlSet.size > 1) {
      targetUrlSet.delete(cleanSelf.toLowerCase());
    }

    const peerUrls = Array.from(targetUrlSet.values());
    if (peerUrls.length === 0) {
      return {
        followedChannels: 0,
        joinedGroups: 0,
        failed: 0,
        serversAttempted: 0,
        serversReached: 0,
        outdatedWorkers: 0,
        errors: [],
      };
    }

    const reqPath = '/api/cluster/auto-joins/run';
    const syncPayload = params.syncSnapshot ?? this.syncSnapshotProvider?.() ?? undefined;
    const outboundVisitedSet = new Set<string>(Array.from(skipOriginSet));
    if (cleanSelf) outboundVisitedSet.add(cleanSelf.toLowerCase());
    for (const p of peerUrls) outboundVisitedSet.add(p.toLowerCase());
    const outboundVisited = Array.from(outboundVisitedSet);

    const results = await Promise.all(
      peerUrls.map(async (url, idx) => {
        const cleanUrl = normalizeWorkerBaseUrl(url);
        if (!cleanUrl) {
          return {
            reached: false,
            ignoredSelf: false,
            outdated: false,
            followedChannels: 0,
            joinedGroups: 0,
            failed: 0,
            serversAttempted: 0,
            serversReached: 0,
            outdatedWorkers: 0,
            errors: [] as Array<{ server: string; error: string }>,
          };
        }
        const isPrimaryTarget = Boolean(cleanPrimary && cleanUrl.toLowerCase() === cleanPrimary.toLowerCase());
        const shouldRelayOnTarget = !params.isRelayHop && (isPrimaryTarget || peerUrls.length === 1);
        const hopTimeout = params.timeoutMs ?? (shouldRelayOnTarget ? 24_000 : 18_000);
        try {
          const authHeaders = createClusterAuthHeaders('POST', reqPath);
          const resp = await axios.post(
            `${cleanUrl}${reqPath}`,
            {
              ...(params.item ? { item: params.item } : { runAll: true }),
              ...(syncPayload ? { syncSnapshot: syncPayload } : {}),
              relayToCluster: shouldRelayOnTarget,
              originUrl: cleanSelf || undefined,
              visitedOrigins: outboundVisited,
            },
            {
              timeout: Math.max(4000, hopTimeout),
              headers: {
                'Content-Type': 'application/json',
                Accept: 'application/json',
                'User-Agent': 'ALI-MD-Cluster-Balancer/1.0',
                ...authHeaders,
              },
            }
          );
          const data = resp.data?.data || {};
          const ignoredSelf = Boolean(data.ignoredSelf);
          return {
            reached: !ignoredSelf,
            ignoredSelf,
            outdated: false,
            followedChannels: Math.max(0, Number(data.followedChannels || 0)),
            joinedGroups: Math.max(0, Number(data.joinedGroups || 0)),
            failed: Math.max(0, Number(data.failed || 0)),
            serversAttempted: ignoredSelf ? 0 : Math.max(1, Number(data.serversAttempted || 1)),
            serversReached: ignoredSelf ? 0 : Math.max(1, Number(data.serversReached || 1)),
            outdatedWorkers: Math.max(0, Number(data.outdatedWorkers || 0)),
            errors: Array.isArray(data.errors) ? data.errors : [],
          };
        } catch (err: any) {
          const status = err?.response?.status;
          const isOutdated = status === 404;
          const isAuthMismatch = status === 401 || status === 403;
          return {
            reached: false,
            ignoredSelf: false,
            outdated: isOutdated,
            followedChannels: 0,
            joinedGroups: 0,
            failed: 1,
            serversAttempted: 1,
            serversReached: 0,
            outdatedWorkers: isOutdated ? 1 : 0,
            errors: [
              {
                server: cleanUrl,
                error: isOutdated
                  ? 'Worker needs latest code deploy (/api/cluster/auto-joins/run)'
                  : isAuthMismatch
                  ? `Cluster auth mismatch (HTTP ${status})`
                  : String(err?.response?.data?.error || err?.message || 'Worker auto-join failed').slice(0, 120),
              },
            ],
          };
        }
      })
    );

    let followedChannels = 0;
    let joinedGroups = 0;
    let failed = 0;
    let serversAttempted = 0;
    let serversReached = 0;
    let outdatedWorkers = 0;
    const errors: Array<{ server: string; error: string }> = [];

    for (const r of results) {
      if (r.ignoredSelf) continue;
      serversAttempted += Math.max(1, r.serversAttempted);
      if (r.reached) serversReached += Math.max(1, r.serversReached);
      outdatedWorkers += r.outdatedWorkers;
      followedChannels += r.followedChannels;
      joinedGroups += r.joinedGroups;
      failed += r.failed;
      errors.push(...r.errors);
    }

    return {
      followedChannels,
      joinedGroups,
      failed,
      serversAttempted,
      serversReached,
      outdatedWorkers,
      errors,
    };
  }
}

export const clusterBalancer = new ClusterLoadBalancerService();
