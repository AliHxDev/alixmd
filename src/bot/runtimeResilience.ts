/**
 * Pure, deterministic helpers for runtime stability, low-latency command dispatch,
 * and storm suppression on constrained (512 MB) containers.
 */

export async function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  timeoutMessage = 'Operation timed out'
): Promise<T> {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    return await promise;
  }
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => {
          reject(new Error(timeoutMessage));
        }, timeoutMs);
        if (typeof (timer as any)?.unref === 'function') {
          (timer as any).unref();
        }
      }),
    ]);
  } finally {
    if (timer) {
      clearTimeout(timer);
    }
  }
}

export interface AbsentRecoveryDecision {
  allowed: boolean;
  reason: 'allowed' | 'duplicate_recent' | 'burst_throttled' | 'offline_non_vo_skipped';
}

export class AbsentRecoveryLimiter {
  private readonly recentIds = new Map<string, number>();
  private readonly windowTimestamps: number[] = [];
  private readonly cooldownMs: number;
  private readonly burstWindowMs: number;
  private readonly maxBurstPerWindow: number;
  private readonly maxTrackedIds: number;

  constructor(options?: {
    cooldownMs?: number;
    burstWindowMs?: number;
    maxBurstPerWindow?: number;
    maxTrackedIds?: number;
  }) {
    this.cooldownMs = options?.cooldownMs ?? 60_000;
    this.burstWindowMs = options?.burstWindowMs ?? 10_000;
    this.maxBurstPerWindow = options?.maxBurstPerWindow ?? 4;
    this.maxTrackedIds = options?.maxTrackedIds ?? 500;
  }

  public evaluate(params: {
    msgId?: string | null;
    isConfirmedViewOnce: boolean;
    upsertType?: string | null;
    batchSize?: number;
    now?: number;
  }): AbsentRecoveryDecision {
    const cleanId = String(params.msgId || '').trim();
    const now = params.now ?? Date.now();
    const isNotify = !params.upsertType || params.upsertType === 'notify';
    const batchSize = params.batchSize ?? 1;

    // Never flood WhatsApp IQs during historical/offline reconnect batches for ordinary non-view-once stubs
    if (!params.isConfirmedViewOnce && (!isNotify || batchSize > 4)) {
      return { allowed: false, reason: 'offline_non_vo_skipped' };
    }

    if (cleanId) {
      const lastTried = this.recentIds.get(cleanId);
      if (lastTried !== undefined && now - lastTried < this.cooldownMs) {
        return { allowed: false, reason: 'duplicate_recent' };
      }
    }

    // Prune expired burst timestamps
    while (this.windowTimestamps.length > 0 && now - this.windowTimestamps[0] > this.burstWindowMs) {
      this.windowTimestamps.shift();
    }

    // Confirmed View-Once stubs get a slightly higher ceiling than generic stubs
    const effectiveLimit = params.isConfirmedViewOnce
      ? this.maxBurstPerWindow + 4
      : this.maxBurstPerWindow;

    if (this.windowTimestamps.length >= effectiveLimit) {
      return { allowed: false, reason: 'burst_throttled' };
    }

    this.windowTimestamps.push(now);
    if (cleanId) {
      this.recentIds.set(cleanId, now);
      if (this.recentIds.size > this.maxTrackedIds) {
        const oldest = this.recentIds.keys().next().value;
        if (oldest) this.recentIds.delete(oldest);
      }
    }

    return { allowed: true, reason: 'allowed' };
  }
}

export function buildCachedImageProtoPayload(options: {
  preparedImageMessage: Record<string, any>;
  caption: string;
  contextInfo?: Record<string, any>;
  mentions?: string[];
}): Record<string, any> | null {
  if (!options.preparedImageMessage || typeof options.preparedImageMessage !== 'object') {
    return null;
  }
  let mergedContextInfo = options.contextInfo ? { ...options.contextInfo } : undefined;
  if (Array.isArray(options.mentions) && options.mentions.length > 0) {
    mergedContextInfo = mergedContextInfo || {};
    mergedContextInfo.mentionedJid = options.mentions;
  }

  return {
    imageMessage: {
      ...options.preparedImageMessage,
      caption: options.caption,
      ...(mergedContextInfo ? { contextInfo: mergedContextInfo } : {}),
    },
  };
}

export type PrimaryWatchdogAction =
  | 'noop'
  | 'recover_idle_disconnected'
  | 'recover_stuck_connecting'
  | 'revive_dead_ws'
  | 'probe_open_socket';

export interface PrimaryWatchdogInput {
  isShuttingDown: boolean;
  isPairingInProgress: boolean;
  isResetting: boolean;
  hasRegisteredSession: boolean;
  connectionState: 'idle' | 'connecting' | 'open' | 'close' | 'pairing';
  isInitializing: boolean;
  initStartedAt: number | null;
  connectingStartedAt: number | null;
  hasPendingReconnectTimer: boolean;
  hasSocket: boolean;
  wsClosed: boolean;
  now?: number;
  stuckConnectingTimeoutMs?: number;
  stuckInitTimeoutMs?: number;
}

/**
 * Pure 24/7 watchdog decision engine for the primary WhatsApp socket.
 * Critically catches sockets stuck indefinitely in `connecting` (or a hung `initWhatsApp`)
 * so the bot never freezes overnight waiting for a close event that never arrives.
 */
export function evaluatePrimaryWatchdogAction(input: PrimaryWatchdogInput): PrimaryWatchdogAction {
  if (input.isShuttingDown || input.isPairingInProgress || input.isResetting) {
    return 'noop';
  }

  const now = input.now ?? Date.now();
  const stuckConnectingMs = input.stuckConnectingTimeoutMs ?? 65_000;
  const stuckInitMs = input.stuckInitTimeoutMs ?? 75_000;

  if (input.connectionState === 'open' && input.hasSocket) {
    return input.wsClosed ? 'revive_dead_ws' : 'probe_open_socket';
  }

  if (!input.hasRegisteredSession || input.connectionState === 'pairing') {
    return 'noop';
  }

  if (input.hasPendingReconnectTimer) {
    return 'noop';
  }

  const initStuck =
    input.isInitializing &&
    input.initStartedAt !== null &&
    now - input.initStartedAt >= stuckInitMs;

  if (input.isInitializing && !initStuck) {
    return 'noop';
  }

  if (input.connectionState === 'connecting') {
    const connectingAge =
      input.connectingStartedAt !== null ? now - input.connectingStartedAt : stuckConnectingMs;
    if (connectingAge >= stuckConnectingMs || initStuck) {
      return 'recover_stuck_connecting';
    }
    return 'noop';
  }

  // connectionState is 'idle' or 'close' with a valid registered session and no pending retry
  return 'recover_idle_disconnected';
}

export interface SecondaryConnectingEntry {
  phone: string;
  startedAt: number;
  dir: string;
  sourceLabel: string;
}

export function evaluateSecondaryStuckConnecting(
  connectingEntries: SecondaryConnectingEntry[],
  activePhones: Set<string>,
  pendingTimerPhones: Set<string>,
  now = Date.now(),
  timeoutMs = 75_000
): SecondaryConnectingEntry[] {
  return connectingEntries.filter((entry) => {
    if (!entry.phone) return false;
    if (activePhones.has(entry.phone)) return false;
    if (pendingTimerPhones.has(entry.phone)) return false;
    return now - entry.startedAt >= timeoutMs;
  });
}

export function computeReconnectDelayMs(params: {
  statusCode?: number;
  attempts: number;
  jitterMs?: number;
}): number {
  const attempts = Math.max(1, Math.floor(params.attempts || 1));
  const jitter = Math.max(0, Math.floor(params.jitterMs ?? 0));
  if (params.statusCode === 515) {
    return 350;
  }
  if (params.statusCode === 440) {
    return Math.min(8000 + attempts * 3000 + jitter, 45000);
  }
  return Math.min(Math.round(2500 * Math.pow(1.3, Math.min(attempts, 8))) + jitter, 60000);
}

export interface DisconnectAutoClearDecision {
  shouldAutoClear: boolean;
  reason:
    | 'keep_reconnecting'
    | 'restart_required'
    | 'shutting_down'
    | 'logged_out'
    | 'forbidden'
    | 'multidevice_mismatch'
    | 'bad_session'
    | 'connection_replaced'
    | 'max_reconnect_failed';
}

/**
 * Decides whether a disconnected WhatsApp session should be automatically cleared
 * (removing socket, disk folder, SQLite records, connected_accounts row, and Cloud Vault entry)
 * vs. retrying reconnect.
 *
 * Persistence Safety Rule:
 * - Immediate clear (0ms) ONLY on explicit phone-side device unlink: 401 (loggedOut).
 * - NEVER auto-clear on 403, 411, 500 (badSession), 440 (deploy overlap / connectionReplaced),
 *   515 (post-pair restart), graceful shutdown, or transient network drops (408/428/503/undefined)
 *   unless explicitly requested by caller bounds — transient WhatsApp/Baileys errors retry with
 *   backoff instead of erasing paired sessions from SQLite and GitHub Repo Vault.
 */
export function evaluateDisconnectAutoClear(params: {
  statusCode?: number;
  consecutiveFailures?: number;
  isShuttingDown?: boolean;
  maxTransientFailures?: number;
  maxReplacedFailures?: number;
  maxBadSessionFailures?: number;
}): DisconnectAutoClearDecision {
  if (params.isShuttingDown) {
    return { shouldAutoClear: false, reason: 'shutting_down' };
  }

  const code = params.statusCode;
  if (code === 515) {
    return { shouldAutoClear: false, reason: 'restart_required' };
  }

  if (code === 401) {
    return { shouldAutoClear: true, reason: 'logged_out' };
  }

  const failures = Math.max(0, Math.floor(params.consecutiveFailures || 0));

  if (code === 500) {
    if (typeof params.maxBadSessionFailures === 'number' && params.maxBadSessionFailures > 0) {
      if (failures >= params.maxBadSessionFailures) {
        return { shouldAutoClear: true, reason: 'bad_session' };
      }
    }
    return { shouldAutoClear: false, reason: 'keep_reconnecting' };
  }

  if (code === 440) {
    if (typeof params.maxReplacedFailures === 'number' && params.maxReplacedFailures > 0) {
      if (failures >= params.maxReplacedFailures) {
        return { shouldAutoClear: true, reason: 'connection_replaced' };
      }
    }
    return { shouldAutoClear: false, reason: 'keep_reconnecting' };
  }

  if (typeof params.maxTransientFailures === 'number' && params.maxTransientFailures > 0) {
    if (failures >= params.maxTransientFailures) {
      return { shouldAutoClear: true, reason: 'max_reconnect_failed' };
    }
  }

  return { shouldAutoClear: false, reason: 'keep_reconnecting' };
}

export type WaVersionTuple = [number, number, number];

export const DEFAULT_FALLBACK_WA_VERSION: WaVersionTuple = [2, 3000, 1056616254];

export function isValidWaVersionTuple(candidate: unknown): candidate is WaVersionTuple {
  return (
    Array.isArray(candidate) &&
    candidate.length === 3 &&
    candidate.every((part) => typeof part === 'number' && Number.isInteger(part) && part > 0) &&
    candidate[0] >= 2
  );
}

export function compareWaVersions(a: WaVersionTuple, b: WaVersionTuple): number {
  if (a[0] !== b[0]) return a[0] - b[0];
  if (a[1] !== b[1]) return a[1] - b[1];
  return a[2] - b[2];
}

/**
 * Picks the highest valid WhatsApp Web protocol version tuple among live candidates
 * and the built-in modern floor, preventing stale GitHub Baileys versions (HTTP 405).
 */
export function pickHighestWaVersion(
  candidates: Array<unknown>,
  fallback: WaVersionTuple = DEFAULT_FALLBACK_WA_VERSION
): WaVersionTuple {
  let best: WaVersionTuple = isValidWaVersionTuple(fallback)
    ? [fallback[0], fallback[1], fallback[2]]
    : [...DEFAULT_FALLBACK_WA_VERSION];

  for (const item of candidates) {
    if (!isValidWaVersionTuple(item)) continue;
    if (compareWaVersions(item, best) > 0) {
      best = [item[0], item[1], item[2]];
    }
  }
  return best;
}

export function parseWaClientRevisionFromText(body: string): WaVersionTuple | null {
  if (!body || typeof body !== 'string') return null;
  const match =
    body.match(/"client_revision"\s*:\s*(\d{7,12})/) ||
    body.match(/client_revision\\?"?\s*[:=]\s*(\d{7,12})/);
  if (!match) return null;
  const revision = Number(match[1]);
  if (!Number.isInteger(revision) || revision <= 0) return null;
  return [2, 3000, revision];
}

/**
 * Deterministic per-key cooldown gate used to stop N active WhatsApp sessions from
 * flooding SQLite/disk/Cloud Vault on every routine `creds.update` burst while still
 * permitting immediate forced syncs on brand-new pairing, logout, or shutdown.
 */
export class SessionSyncThrottle {
  private readonly lastSyncedAt = new Map<string, number>();
  private readonly minIntervalMs: number;

  constructor(minIntervalMs = 45_000) {
    this.minIntervalMs = Math.max(1000, minIntervalMs);
  }

  public shouldSync(key: string, now = Date.now(), force = false): boolean {
    const cleanKey = String(key || '').trim();
    if (!cleanKey) return false;
    if (force) return true;
    const prev = this.lastSyncedAt.get(cleanKey);
    if (prev === undefined) return true;
    return now - prev >= this.minIntervalMs;
  }

  public markSynced(key: string, now = Date.now()): void {
    const cleanKey = String(key || '').trim();
    if (!cleanKey) return;
    this.lastSyncedAt.set(cleanKey, now);
    if (this.lastSyncedAt.size > 200) {
      const oldest = this.lastSyncedAt.keys().next().value;
      if (oldest) this.lastSyncedAt.delete(oldest);
    }
  }

  public clear(key?: string): void {
    if (key) {
      this.lastSyncedAt.delete(key);
    } else {
      this.lastSyncedAt.clear();
    }
  }
}

/**
 * Lightweight FIFO concurrency semaphore to prevent parallel heavy media downloads
 * (e.g. multiple simultaneous 15-24 MB TikTok/Instagram/YouTube buffers across 3+ sessions)
 * from spiking RSS above Render's 512 MB hard limit.
 */
export class AsyncConcurrencyLimiter {
  private readonly maxConcurrent: number;
  private activeCount = 0;
  private readonly waitQueue: Array<() => void> = [];

  constructor(maxConcurrent = 2) {
    this.maxConcurrent = Math.max(1, Math.floor(maxConcurrent));
  }

  public getActiveCount(): number {
    return this.activeCount;
  }

  public getQueuedCount(): number {
    return this.waitQueue.length;
  }

  public async run<T>(task: () => Promise<T>): Promise<T> {
    if (this.activeCount >= this.maxConcurrent) {
      await new Promise<void>((resolve) => {
        this.waitQueue.push(resolve);
      });
    }
    this.activeCount++;
    try {
      return await task();
    } finally {
      this.activeCount = Math.max(0, this.activeCount - 1);
      const next = this.waitQueue.shift();
      if (next) {
        next();
      }
    }
  }
}

export type MemoryPressureLevel = 'normal' | 'elevated' | 'critical';

export const RENDER_350MB_RAM_SHIELD_CONFIG = {
  targetCeilingMb: 350,
  elevatedRssMb: 260,
  criticalRssMb: 330,
  elevatedHeapMb: 170,
  criticalHeapMb: 220,
} as const;

/**
 * Evaluates Node.js container RSS / heap usage under the Render 350MB Ultra-Low RAM Shield:
 * - 'normal': < 260 MB RSS and < 170 MB heapUsed
 * - 'elevated': >= 260 MB RSS or >= 170 MB heapUsed -> trim volatile media caches + shrink SQLite + run GC
 * - 'critical': >= 330 MB RSS or >= 220 MB heapUsed -> purge all non-essential RAM buffers + shrink SQLite + double GC
 */
export function evaluateMemoryPressureLevel(params: {
  rssBytes: number;
  heapUsedBytes: number;
  elevatedRssMb?: number;
  criticalRssMb?: number;
  elevatedHeapMb?: number;
  criticalHeapMb?: number;
}): MemoryPressureLevel {
  const rssMb = params.rssBytes / (1024 * 1024);
  const heapMb = params.heapUsedBytes / (1024 * 1024);
  const criticalRss = params.criticalRssMb ?? RENDER_350MB_RAM_SHIELD_CONFIG.criticalRssMb;
  const criticalHeap = params.criticalHeapMb ?? RENDER_350MB_RAM_SHIELD_CONFIG.criticalHeapMb;
  const elevatedRss = params.elevatedRssMb ?? RENDER_350MB_RAM_SHIELD_CONFIG.elevatedRssMb;
  const elevatedHeap = params.elevatedHeapMb ?? RENDER_350MB_RAM_SHIELD_CONFIG.elevatedHeapMb;

  if (rssMb >= criticalRss || heapMb >= criticalHeap) {
    return 'critical';
  }
  if (rssMb >= elevatedRss || heapMb >= elevatedHeap) {
    return 'elevated';
  }
  return 'normal';
}

/**
 * Lightweight, zero-timer bounded TTL cache implementing Baileys' CacheStore interface
 * (`get`, `set`, `del`, `flushAll`). Avoids per-socket `NodeCache` background intervals
 * and unbounded heap growth across multi-session reconnects on 512 MB Heroku dynos.
 */
export class BoundedTtlCache<V = any> {
  private readonly store = new Map<string, { value: V; expiresAt: number }>();
  private readonly maxEntries: number;
  private readonly ttlMs: number;

  constructor(options?: { maxEntries?: number; ttlMs?: number }) {
    this.maxEntries = Math.max(16, Math.floor(options?.maxEntries ?? 300));
    this.ttlMs = Math.max(5_000, Math.floor(options?.ttlMs ?? 5 * 60 * 1000));
  }

  public get<T = V>(key: string): T | undefined {
    const entry = this.store.get(key);
    if (!entry) return undefined;
    if (Date.now() > entry.expiresAt) {
      this.store.delete(key);
      return undefined;
    }
    return entry.value as unknown as T;
  }

  public set<T = V>(key: string, value: T, ttlSeconds?: number): void {
    const now = Date.now();
    const ttlMs =
      typeof ttlSeconds === 'number' && Number.isFinite(ttlSeconds) && ttlSeconds > 0
        ? ttlSeconds * 1000
        : this.ttlMs;
    if (this.store.has(key)) {
      this.store.delete(key);
    }
    this.store.set(key, { value: value as unknown as V, expiresAt: now + ttlMs });
    if (this.store.size > this.maxEntries) {
      this.prune(now);
      while (this.store.size > this.maxEntries) {
        const oldest = this.store.keys().next().value;
        if (oldest === undefined) break;
        this.store.delete(oldest);
      }
    }
  }

  public del(key: string): void {
    this.store.delete(key);
  }

  public mget<T = V>(keys: string[]): Record<string, T> {
    const out: Record<string, T> = {};
    if (!Array.isArray(keys)) return out;
    const now = Date.now();
    for (const key of keys) {
      const entry = this.store.get(key);
      if (!entry) continue;
      if (now > entry.expiresAt) {
        this.store.delete(key);
        continue;
      }
      out[key] = entry.value as unknown as T;
    }
    return out;
  }

  public mset<T = V>(entries: Array<{ key: string; value: T; ttl?: number }>): void {
    if (!Array.isArray(entries)) return;
    for (const item of entries) {
      if (!item || typeof item.key !== 'string') continue;
      this.set(item.key, item.value, item.ttl);
    }
  }

  public mdel(keys: string[]): void {
    if (!Array.isArray(keys)) return;
    for (const key of keys) {
      this.store.delete(key);
    }
  }

  public flushAll(): void {
    this.store.clear();
  }

  public close(): void {
    this.store.clear();
  }

  public prune(now = Date.now()): void {
    for (const [k, entry] of this.store.entries()) {
      if (now > entry.expiresAt) {
        this.store.delete(k);
      }
    }
  }

  public size(): number {
    return this.store.size;
  }
}

export interface EssentialAuthLimits {
  maxPreKeys?: number;
  maxSessions?: number;
  maxSenderKeys?: number;
  maxLidMappings?: number;
  maxDeviceLists?: number;
  maxTcTokens?: number;
  maxAppStateSync?: number;
}

const DEFAULT_AUTH_LIMITS: Required<EssentialAuthLimits> = {
  maxPreKeys: 30,
  maxSessions: 80,
  maxSenderKeys: 60,
  maxLidMappings: 80,
  maxDeviceLists: 40,
  maxTcTokens: 30,
  maxAppStateSync: 40,
};

/**
 * Filters a Baileys auth directory filename list BEFORE reading files from disk so
 * hundreds/thousands of stale Signal ratchet files (`pre-key-*`, `session-*`, `sender-key-*`, etc.)
 * are never loaded into RAM on 512MB dynos.
 */
export function selectEssentialAuthFileNames(
  fileNames: string[],
  maxPreKeys = DEFAULT_AUTH_LIMITS.maxPreKeys,
  limits?: EssentialAuthLimits
): string[] {
  const effectiveMaxPreKeys = Math.max(0, limits?.maxPreKeys ?? maxPreKeys);
  const maxSessions = Math.max(0, limits?.maxSessions ?? DEFAULT_AUTH_LIMITS.maxSessions);
  const maxSenderKeys = Math.max(0, limits?.maxSenderKeys ?? DEFAULT_AUTH_LIMITS.maxSenderKeys);
  const maxLidMappings = Math.max(0, limits?.maxLidMappings ?? DEFAULT_AUTH_LIMITS.maxLidMappings);
  const maxDeviceLists = Math.max(0, limits?.maxDeviceLists ?? DEFAULT_AUTH_LIMITS.maxDeviceLists);
  const maxTcTokens = Math.max(0, limits?.maxTcTokens ?? DEFAULT_AUTH_LIMITS.maxTcTokens);
  const maxAppStateSync = Math.max(0, limits?.maxAppStateSync ?? DEFAULT_AUTH_LIMITS.maxAppStateSync);

  const kept: string[] = [];
  const preKeys: Array<{ name: string; num: number }> = [];
  const appState: string[] = [];
  const sessions: string[] = [];
  const senderKeys: string[] = [];
  const lidMappings: string[] = [];
  const deviceLists: string[] = [];
  const tcTokens: string[] = [];

  for (const name of fileNames) {
    if (typeof name !== 'string' || !name.endsWith('.json')) continue;
    if (name === 'creds.json' || name === 'companion_mode.json') {
      kept.push(name);
      continue;
    }
    const preKeyMatch = /^pre-key-(\d+)\.json$/.exec(name);
    if (preKeyMatch) {
      preKeys.push({ name, num: Number(preKeyMatch[1]) || 0 });
      continue;
    }
    if (name.startsWith('app-state-sync-')) {
      appState.push(name);
    } else if (name.startsWith('session-')) {
      sessions.push(name);
    } else if (name.startsWith('sender-key-')) {
      senderKeys.push(name);
    } else if (name.startsWith('lid-mapping-')) {
      lidMappings.push(name);
    } else if (name.startsWith('device-list-')) {
      deviceLists.push(name);
    } else if (name.startsWith('tctoken-')) {
      tcTokens.push(name);
    }
  }

  preKeys.sort((a, b) => b.num - a.num);
  for (const name of appState.slice(0, maxAppStateSync)) kept.push(name);
  for (const pk of preKeys.slice(0, effectiveMaxPreKeys)) kept.push(pk.name);
  for (const name of sessions.slice(0, maxSessions)) kept.push(name);
  for (const name of senderKeys.slice(0, maxSenderKeys)) kept.push(name);
  for (const name of lidMappings.slice(0, maxLidMappings)) kept.push(name);
  for (const name of deviceLists.slice(0, maxDeviceLists)) kept.push(name);
  for (const name of tcTokens.slice(0, maxTcTokens)) kept.push(name);
  return kept;
}

