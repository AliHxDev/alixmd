/**
 * Pure, deterministic helpers for runtime stability, low-latency command dispatch,
 * and storm suppression on constrained (512 MB) containers.
 */
import { randomBytes } from 'node:crypto';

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
  messageSecret?: Buffer;
}): Record<string, any> | null {
  if (!options.preparedImageMessage || typeof options.preparedImageMessage !== 'object') {
    return null;
  }
  const baseImage = { ...options.preparedImageMessage };
  let mergedContextInfo = options.contextInfo ? { ...options.contextInfo } : undefined;
  if (Array.isArray(options.mentions) && options.mentions.length > 0) {
    mergedContextInfo = mergedContextInfo || {};
    mergedContextInfo.mentionedJid = [...options.mentions];
  }

  return {
    messageContextInfo: {
      messageSecret:
        options.messageSecret && Buffer.isBuffer(options.messageSecret) && options.messageSecret.length === 32
          ? options.messageSecret
          : randomBytes(32),
    },
    imageMessage: {
      ...baseImage,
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

export interface BootRestore401Input {
  statusCode?: number;
  isRestoredSession: boolean;
  hasReachedOpenSinceBoot: boolean;
  msSinceBootOrRestore: number;
  consecutiveBoot401Attempts: number;
  maxBoot401Retries?: number;
  graceWindowMs?: number;
  deployOverlapGraceMs?: number;
}

export interface BootRestore401Decision {
  shouldDeferPurge: boolean;
  shouldPullVaultBeforeRetry: boolean;
  retryDelayMs: number;
  reason: 'not_401' | 'already_established_session' | 'boot_grace_retry' | 'confirmed_persistent_401';
}

/**
 * Prevents restored WhatsApp sessions from being permanently wiped on a single transient
 * HTTP 401 during Heroku rolling redeploys / Preboot dyno overlap or lagged Cloud Vault syncs.
 * Allows a bounded Cloud Vault re-pull + delayed retry before confirming 401 logout, while still
 * purging genuine live phone-side logouts immediately.
 */
export function evaluateBootRestore401Recovery(
  input: BootRestore401Input
): BootRestore401Decision {
  if (input.statusCode !== 401) {
    return {
      shouldDeferPurge: false,
      shouldPullVaultBeforeRetry: false,
      retryDelayMs: 0,
      reason: 'not_401',
    };
  }

  const maxRetries = Math.max(1, Math.min(5, Math.floor(input.maxBoot401Retries ?? 2)));
  const graceWindowMs = Math.max(10_000, Math.floor(input.graceWindowMs ?? 120_000));
  const deployOverlapGraceMs = Math.max(5_000, Math.floor(input.deployOverlapGraceMs ?? 25_000));
  const elapsedMs = Math.max(0, Number(input.msSinceBootOrRestore || 0));
  const attempts = Math.max(0, Math.floor(input.consecutiveBoot401Attempts || 0));

  const withinInitialHandshakeGrace =
    input.isRestoredSession && !input.hasReachedOpenSinceBoot && elapsedMs <= graceWindowMs;
  const withinDeployOverlapWindow =
    input.isRestoredSession && elapsedMs <= deployOverlapGraceMs;

  if (!withinInitialHandshakeGrace && !withinDeployOverlapWindow) {
    return {
      shouldDeferPurge: false,
      shouldPullVaultBeforeRetry: false,
      retryDelayMs: 0,
      reason: input.isRestoredSession ? 'confirmed_persistent_401' : 'already_established_session',
    };
  }

  if (attempts < maxRetries) {
    return {
      shouldDeferPurge: true,
      shouldPullVaultBeforeRetry: true,
      retryDelayMs: attempts === 0 ? 4500 : 7500,
      reason: 'boot_grace_retry',
    };
  }

  return {
    shouldDeferPurge: false,
    shouldPullVaultBeforeRetry: false,
    retryDelayMs: 0,
    reason: 'confirmed_persistent_401',
  };
}

export type WaVersionTuple = [number, number, number];

export const DEFAULT_FALLBACK_WA_VERSION: WaVersionTuple = [2, 3000, 1058888057];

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
 * Pure, timer-free exponential backoff tracker with a max-attempt cap.
 * Prevents aggressive retry loops when Supabase/network writes fail transiently.
 */
export class RetryBackoff {
  private readonly states = new Map<string, { attempts: number; nextAllowedAt: number }>();
  private readonly delaysMs: number[];
  private readonly maxAttempts: number;

  constructor(
    delaysMs: number[] = [5_000, 15_000, 45_000, 120_000, 300_000],
    maxAttempts = 5
  ) {
    this.delaysMs = delaysMs.length > 0 ? delaysMs.map((d) => Math.max(500, d)) : [5_000];
    this.maxAttempts = Math.max(1, maxAttempts);
  }

  public canAttempt(key: string, now = Date.now(), force = false): boolean {
    const cleanKey = String(key || '').trim();
    if (!cleanKey) return false;
    if (force) return true;
    const st = this.states.get(cleanKey);
    if (!st) return true;
    if (st.attempts >= this.maxAttempts) return false;
    return now >= st.nextAllowedAt;
  }

  public recordFailure(key: string, now = Date.now()): { attempts: number; delayMs: number; exhausted: boolean } {
    const cleanKey = String(key || '').trim();
    const prev = this.states.get(cleanKey);
    const attempts = (prev?.attempts || 0) + 1;
    const delayMs = this.delaysMs[Math.min(attempts - 1, this.delaysMs.length - 1)];
    const exhausted = attempts >= this.maxAttempts;
    this.states.set(cleanKey, { attempts, nextAllowedAt: now + delayMs });
    if (this.states.size > 500) {
      const oldest = this.states.keys().next().value;
      if (oldest) this.states.delete(oldest);
    }
    return { attempts, delayMs, exhausted };
  }

  public recordSuccess(key: string): void {
    const cleanKey = String(key || '').trim();
    if (cleanKey) this.states.delete(cleanKey);
  }

  public getDelayMs(key: string): number {
    const st = this.states.get(String(key || '').trim());
    if (!st || st.attempts === 0) return 0;
    return this.delaysMs[Math.min(st.attempts - 1, this.delaysMs.length - 1)];
  }

  public getAttempts(key: string): number {
    return this.states.get(String(key || '').trim())?.attempts || 0;
  }

  public isExhausted(key: string): boolean {
    return this.getAttempts(key) >= this.maxAttempts;
  }

  public clear(key?: string): void {
    if (key) {
      this.states.delete(key);
    } else {
      this.states.clear();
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

  /**
   * Trims oldest entries down to `maxKeep` while preserving the most recently used entries.
   * Prevents critical RAM relief from wiping warm device/group caches and triggering USync 429 storms.
   */
  public trimToMax(maxKeep: number): void {
    const keep = Math.max(0, Math.floor(maxKeep));
    const now = Date.now();
    for (const [k, entry] of this.store.entries()) {
      if (now > entry.expiresAt) {
        this.store.delete(k);
      }
    }
    while (this.store.size > keep) {
      const oldest = this.store.keys().next().value;
      if (oldest === undefined) break;
      this.store.delete(oldest);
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

export interface AuthFilePriorityOptions {
  /** Owner phone / LID digit tokens whose Signal session & LID-mapping files must NEVER be dropped */
  priorityTokens?: string[];
  /** Optional map of filename -> mtimeMs so the most recently active Signal ratchets are always kept first */
  fileMtimes?: Record<string, number>;
}

/**
 * Extracts normalized owner digit tokens (phone & LID) from a Baileys `creds.json` payload or object
 * so backup/vault filters always prioritize the session owner's own Signal ratchets & LID mappings.
 */
export function extractCredsOwnerTokens(
  credsJsonOrObj: unknown,
  extraPhones?: Array<string | null | undefined>
): string[] {
  const tokens = new Set<string>();
  const addRaw = (raw: unknown) => {
    if (typeof raw !== 'string' || !raw.trim()) return;
    const base = raw.split('@')[0].split(':')[0].replace(/\D/g, '');
    if (base.length >= 6) {
      tokens.add(base);
    }
  };

  if (Array.isArray(extraPhones)) {
    for (const p of extraPhones) addRaw(p);
  }

  let parsed: any = credsJsonOrObj;
  if (typeof credsJsonOrObj === 'string') {
    try {
      parsed = JSON.parse(credsJsonOrObj);
    } catch {
      parsed = null;
    }
  }
  if (parsed && typeof parsed === 'object') {
    addRaw(parsed.me?.id);
    addRaw(parsed.me?.lid);
    addRaw(parsed.me?.phoneNumber);
  }
  return Array.from(tokens);
}

function matchesPriorityToken(fileName: string, tokens: string[]): boolean {
  if (tokens.length === 0) return false;
  for (const token of tokens) {
    if (token && fileName.includes(token)) return true;
  }
  return false;
}

function sortAuthBucketByPriorityAndRecency(
  names: string[],
  tokens: string[],
  fileMtimes?: Record<string, number>
): string[] {
  if (names.length <= 1 || (tokens.length === 0 && !fileMtimes)) {
    return names;
  }
  return [...names].sort((a, b) => {
    const aPri = matchesPriorityToken(a, tokens) ? 1 : 0;
    const bPri = matchesPriorityToken(b, tokens) ? 1 : 0;
    if (aPri !== bPri) return bPri - aPri;
    const aMtime = fileMtimes?.[a] ?? 0;
    const bMtime = fileMtimes?.[b] ?? 0;
    if (aMtime !== bMtime) return bMtime - aMtime;
    return 0;
  });
}

/**
 * Filters a Baileys auth directory filename list BEFORE reading files from disk so
 * hundreds/thousands of stale Signal ratchet files (`pre-key-*`, `session-*`, `sender-key-*`, etc.)
 * are never loaded into RAM on 512MB dynos — while ALWAYS keeping the session owner's own
 * Signal session / LID mappings and the most recently active chat ratchets first!
 */
export function selectEssentialAuthFileNames(
  fileNames: string[],
  maxPreKeys = DEFAULT_AUTH_LIMITS.maxPreKeys,
  limits?: EssentialAuthLimits,
  priorityOptions?: AuthFilePriorityOptions
): string[] {
  const effectiveMaxPreKeys = Math.max(0, limits?.maxPreKeys ?? maxPreKeys);
  const maxSessions = Math.max(0, limits?.maxSessions ?? DEFAULT_AUTH_LIMITS.maxSessions);
  const maxSenderKeys = Math.max(0, limits?.maxSenderKeys ?? DEFAULT_AUTH_LIMITS.maxSenderKeys);
  const maxLidMappings = Math.max(0, limits?.maxLidMappings ?? DEFAULT_AUTH_LIMITS.maxLidMappings);
  const maxDeviceLists = Math.max(0, limits?.maxDeviceLists ?? DEFAULT_AUTH_LIMITS.maxDeviceLists);
  const maxTcTokens = Math.max(0, limits?.maxTcTokens ?? DEFAULT_AUTH_LIMITS.maxTcTokens);
  const maxAppStateSync = Math.max(0, limits?.maxAppStateSync ?? DEFAULT_AUTH_LIMITS.maxAppStateSync);

  const tokens = (priorityOptions?.priorityTokens || []).filter((t) => typeof t === 'string' && t.length >= 6);
  const fileMtimes = priorityOptions?.fileMtimes;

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
    if (name === 'creds.json' || name === 'companion_mode.json' || name === 'tenant_binding.json') {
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
  for (const name of sortAuthBucketByPriorityAndRecency(appState, tokens, fileMtimes).slice(0, maxAppStateSync)) {
    kept.push(name);
  }
  for (const pk of preKeys.slice(0, effectiveMaxPreKeys)) kept.push(pk.name);
  for (const name of sortAuthBucketByPriorityAndRecency(sessions, tokens, fileMtimes).slice(0, maxSessions)) {
    kept.push(name);
  }
  for (const name of sortAuthBucketByPriorityAndRecency(senderKeys, tokens, fileMtimes).slice(0, maxSenderKeys)) {
    kept.push(name);
  }
  for (const name of sortAuthBucketByPriorityAndRecency(lidMappings, tokens, fileMtimes).slice(0, maxLidMappings)) {
    kept.push(name);
  }
  for (const name of sortAuthBucketByPriorityAndRecency(deviceLists, tokens, fileMtimes).slice(0, maxDeviceLists)) {
    kept.push(name);
  }
  for (const name of sortAuthBucketByPriorityAndRecency(tcTokens, tokens, fileMtimes).slice(0, maxTcTokens)) {
    kept.push(name);
  }
  return kept;
}

const CRITICAL_SIGNAL_KEY_TYPES = new Set([
  'session',
  'pre-key',
  'lid-mapping',
  'sender-key',
  'app-state-sync-key',
  'app-state-sync-version',
  'device-list',
]);

export interface MinimalSignalKeyStore {
  get: (type: any, ids: string[]) => Promise<Record<string, any>> | Record<string, any>;
  set: (data: Record<string, Record<string, any>>) => Promise<void> | void;
  clear?: () => Promise<void> | void;
}

/**
 * Wraps Baileys' underlying `state.keys` store so every `keys.set(...)` write (Signal session
 * ratchet rotation, PreKey generation, LID<->PN mapping, SenderKey, or AppState key):
 *  1) Mirrors newly written files whenever `authStateDir !== durableDir` (eliminating the
 *     post-pairing tempDir vs durableDir split-brain that caused dead commands after deploy!), and
 *  2) Notifies the persistence scheduler so rotated Signal ratchets reach SQLite + Supabase/Cloud
 *     Vault even when `creds.update` does NOT fire!
 */
export function createMonitoredSignalKeyStore<T extends MinimalSignalKeyStore>(
  baseStore: T,
  hooks: {
    mirrorFiles?: (mutatedTypes: string[]) => void;
    onKeysMutated?: (mutatedTypes: string[]) => void;
  }
): T {
  const wrapped: MinimalSignalKeyStore = {
    get(type, ids) {
      return baseStore.get(type, ids);
    },
    async set(data) {
      await baseStore.set(data);
      if (!data || typeof data !== 'object') return;
      const mutatedTypes: string[] = [];
      for (const [keyType, entries] of Object.entries(data)) {
        if (entries && typeof entries === 'object' && Object.keys(entries).length > 0) {
          mutatedTypes.push(keyType);
        }
      }
      if (mutatedTypes.length === 0) return;
      try {
        hooks.mirrorFiles?.(mutatedTypes);
      } catch {}
      if (mutatedTypes.some((t) => CRITICAL_SIGNAL_KEY_TYPES.has(t))) {
        try {
          hooks.onKeysMutated?.(mutatedTypes);
        } catch {}
      }
    },
  };
  if (typeof baseStore.clear === 'function') {
    wrapped.clear = () => baseStore.clear!();
  }
  return wrapped as T;
}

/**
 * Determines whether a fresh `messages.upsert` item emitted with `type !== 'notify'` (for example
 * `type === 'append'` after a dyno restart offline-drain or Signal retry/PDO decryption recovery)
 * should still be routed through command execution instead of being silently dropped.
 * Historical messages older than `maxAgeSec` (default 120s) are strictly rejected so boot sync
 * never replays old commands.
 */
export function shouldAllowFreshAppendCommand(params: {
  rawText: string;
  messageTimestamp?: unknown;
  nowSec: number;
  maxAgeSec?: number;
  configuredPrefix?: string;
}): boolean {
  const trimmed = String(params.rawText || '').trim();
  if (!trimmed || trimmed.length > 1000) return false;

  const maxAge = Math.max(15, params.maxAgeSec ?? 120);
  const rawTs = params.messageTimestamp;
  let tsNum = 0;
  if (typeof rawTs === 'number') {
    tsNum = rawTs;
  } else if (rawTs && typeof (rawTs as any).toNumber === 'function') {
    tsNum = Number((rawTs as any).toNumber()) || 0;
  } else if (typeof rawTs === 'string' && rawTs.trim()) {
    tsNum = Number(rawTs) || 0;
  }
  if (tsNum > 1_000_000_000_000) {
    tsNum = Math.floor(tsNum / 1000);
  }
  // Require a valid fresh timestamp (or missing timestamp treated as fresh only if live, not historical 0)
  if (tsNum > 0) {
    const age = params.nowSec - tsNum;
    if (age > maxAge || age < -300) {
      return false;
    }
  } else {
    return false;
  }

  const prefix = String(params.configuredPrefix || '').trim();
  if (prefix && trimmed.toLowerCase().startsWith(prefix.toLowerCase()) && trimmed.length > prefix.length) {
    return true;
  }
  return /^[.!#/$?~*+\-,;][a-zA-Z0-9]/.test(trimmed);
}

/**
 * Detects WhatsApp / Baileys / Boom / HTTP 429 `rate-overlimit` errors across all common
 * error object shapes (Boom output.statusCode, stanza data=429, axios response.status, message text).
 */
export function isRateOverlimitError(err: unknown): boolean {
  if (!err) return false;
  if (typeof err === 'string') {
    return /rate[-_\s]?overlimit|rate[-_\s]?limit|too many requests|\b429\b/i.test(err);
  }
  if (typeof err !== 'object') return false;
  const e = err as Record<string, any>;
  if (
    e.output?.statusCode === 429 ||
    e.statusCode === 429 ||
    e.status === 429 ||
    e.data === 429 ||
    e.data?.statusCode === 429 ||
    e.data?.code === 429 ||
    String(e.data?.attrs?.code || '') === '429' ||
    e.response?.status === 429
  ) {
    return true;
  }
  const combined = `${e.message || ''} ${e.output?.payload?.message || ''} ${e.output?.payload?.error || ''} ${typeof e.data === 'string' ? e.data : ''}`;
  return /rate[-_\s]?overlimit|rate[-_\s]?limit|too many requests|\b429\b/i.test(combined);
}

/**
 * Distinguishes genuine "user has no public profile picture" errors (401/404/item-not-found/not-authorized)
 * from transient network or rate-overlimit errors so callers never retry 404s or misreport 429s as "no DP".
 */
export function isProfilePicUnavailableError(err: unknown): boolean {
  if (!err || isRateOverlimitError(err)) return false;
  const e = typeof err === 'object' ? (err as Record<string, any>) : null;
  const code = e?.output?.statusCode ?? e?.statusCode ?? e?.data ?? e?.status;
  if (code === 401 || code === 404 || code === 403) {
    return true;
  }
  const msg = typeof err === 'string' ? err : `${e?.message || ''} ${e?.output?.payload?.message || ''}`;
  return /item-not-found|not-authorized|picture-not-found|no profile picture|privacy/i.test(msg);
}

export interface RetryRateOverlimitOptions {
  maxRetries?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  sleep?: (ms: number) => Promise<void>;
  jitterFn?: () => number;
  onRetry?: (attempt: number, delayMs: number, err: unknown) => void;
}

const defaultSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    const t = setTimeout(resolve, ms);
    if (typeof (t as any)?.unref === 'function') (t as any).unref();
  });

/**
 * Retries an async WhatsApp IQ / send operation ONLY when it fails with `429 rate-overlimit`,
 * using bounded exponential backoff + jitter. Non-429 errors propagate immediately with 0ms delay.
 */
export async function retryOnRateOverlimit<T>(
  task: () => Promise<T>,
  options?: RetryRateOverlimitOptions
): Promise<T> {
  const maxRetries = Math.max(0, Math.floor(options?.maxRetries ?? 2));
  const baseDelayMs = Math.max(50, Math.floor(options?.baseDelayMs ?? 1100));
  const maxDelayMs = Math.max(baseDelayMs, Math.floor(options?.maxDelayMs ?? 4800));
  const sleepFn = options?.sleep ?? defaultSleep;
  const jitterFn = options?.jitterFn ?? (() => Math.random());

  let attempt = 0;
  while (true) {
    try {
      return await task();
    } catch (err) {
      if (attempt >= maxRetries || !isRateOverlimitError(err)) {
        throw err;
      }
      const expDelay = baseDelayMs * Math.pow(2, attempt);
      const jitter = Math.floor(Math.max(0, Math.min(1, jitterFn())) * 400);
      const delayMs = Math.min(maxDelayMs, expDelay + jitter);
      attempt++;
      try {
        options?.onRetry?.(attempt, delayMs, err);
      } catch {}
      await sleepFn(delayMs);
    }
  }
}

/**
 * Applies partial `groups.update` fields onto a cached GroupMetadata object without invalidating
 * the cache and forcing an immediate `groupMetadata` IQ on the next message.
 */
export function patchCachedGroupMetadataFields<T extends Record<string, any>>(
  existing: T | null | undefined,
  update: Record<string, any> | null | undefined
): T | null {
  if (!existing || typeof existing !== 'object') return null;
  if (!update || typeof update !== 'object') return existing;
  const next: Record<string, any> = { ...existing };
  const copyKeys = [
    'subject',
    'subjectOwner',
    'subjectTime',
    'desc',
    'descId',
    'restrict',
    'announce',
    'ephemeralDuration',
    'addressingMode',
    'joinApprovalMode',
    'memberAddMode',
    'size',
  ];
  for (const key of copyKeys) {
    if (update[key] !== undefined) {
      next[key] = update[key];
    }
  }
  return next as T;
}

function normalizeParticipantId(raw: any): { id: string; num: string } {
  const id = typeof raw === 'string' ? raw : String(raw?.id || raw?.jid || raw?.participant || '');
  const num = id.split('@')[0].split(':')[0].replace(/\D/g, '');
  return { id, num };
}

/**
 * Updates cached group participants in-place on `group-participants.update` events (add/remove/promote/demote)
 * so Baileys `cachedGroupMetadata` stays accurate without triggering a fresh network IQ burst.
 */
export function patchCachedGroupMetadataParticipants<T extends Record<string, any>>(
  existing: T | null | undefined,
  action: string | undefined,
  rawParticipants: any[] | undefined
): T | null {
  if (!existing || typeof existing !== 'object' || !Array.isArray(existing.participants)) {
    return null;
  }
  if (!action || !Array.isArray(rawParticipants) || rawParticipants.length === 0) {
    return existing;
  }

  const normalizedAction = String(action).toLowerCase();
  const targets = rawParticipants
    .map((p) => {
      const base = normalizeParticipantId(p);
      const phoneNum = typeof p === 'object' && p?.phoneNumber
        ? String(p.phoneNumber).split('@')[0].split(':')[0].replace(/\D/g, '')
        : '';
      return { ...base, phoneNum, raw: p };
    })
    .filter((t) => Boolean(t.id));

  if (targets.length === 0) return existing;

  const matchesTarget = (p: any, t: { id: string; num: string; phoneNum: string }): boolean => {
    const pId = String(p?.id || '');
    const pLid = String(p?.lid || '');
    const pNum = pId.split('@')[0].split(':')[0].replace(/\D/g, '');
    const pPhone = String(p?.phoneNumber || '').split('@')[0].split(':')[0].replace(/\D/g, '');
    return (
      pId === t.id ||
      (pLid && pLid === t.id) ||
      Boolean(t.num && (pNum === t.num || pPhone === t.num)) ||
      Boolean(t.phoneNum && (pNum === t.phoneNum || pPhone === t.phoneNum))
    );
  };

  let nextParticipants = existing.participants.map((p: any) => ({ ...p }));

  if (normalizedAction === 'add') {
    for (const t of targets) {
      if (!nextParticipants.some((p: any) => matchesTarget(p, t))) {
        const entry: Record<string, any> =
          typeof t.raw === 'object' && t.raw
            ? { admin: null, ...t.raw, id: t.id }
            : { id: t.id, admin: null };
        nextParticipants.push(entry);
      }
    }
  } else if (normalizedAction === 'remove' || normalizedAction === 'leave') {
    nextParticipants = nextParticipants.filter((p: any) => !targets.some((t) => matchesTarget(p, t)));
  } else if (normalizedAction === 'promote') {
    for (const p of nextParticipants) {
      if (targets.some((t) => matchesTarget(p, t))) {
        p.admin = 'admin';
      }
    }
  } else if (normalizedAction === 'demote') {
    for (const p of nextParticipants) {
      if (targets.some((t) => matchesTarget(p, t))) {
        p.admin = null;
      }
    }
  } else {
    return existing;
  }

  return {
    ...existing,
    participants: nextParticipants,
    size: nextParticipants.length,
  } as T;
}

interface ProfilePicEntry {
  url: string | null;
  expiresAt: number;
}

/**
 * Bounded TTL cache + in-flight deduplicator + 429 cooldown for `sock.profilePictureUrl`.
 * Prevents `.getpp`, welcome cards, and repeated profile checks from hammering WhatsApp's `picture` IQ.
 */
export class ProfilePictureCache {
  private readonly entries = new Map<string, ProfilePicEntry>();
  private readonly inFlight = new Map<string, Promise<string | undefined>>();
  private readonly rateLimitUntil = new Map<string, number>();
  private readonly maxEntries: number;
  private readonly positiveTtlMs: number;
  private readonly negativeTtlMs: number;
  private readonly rateLimitCooldownMs: number;

  constructor(options?: {
    maxEntries?: number;
    positiveTtlMs?: number;
    negativeTtlMs?: number;
    rateLimitCooldownMs?: number;
  }) {
    this.maxEntries = Math.max(32, Math.floor(options?.maxEntries ?? 300));
    this.positiveTtlMs = Math.max(5_000, Math.floor(options?.positiveTtlMs ?? 5 * 60 * 1000));
    this.negativeTtlMs = Math.max(5_000, Math.floor(options?.negativeTtlMs ?? 60 * 1000));
    this.rateLimitCooldownMs = Math.max(1_000, Math.floor(options?.rateLimitCooldownMs ?? 15 * 1000));
  }

  public clear(): void {
    this.entries.clear();
    this.inFlight.clear();
    this.rateLimitUntil.clear();
  }

  private setEntry(key: string, url: string | null, ttlMs: number, now: number): void {
    if (this.entries.has(key)) this.entries.delete(key);
    this.entries.set(key, { url, expiresAt: now + ttlMs });
    while (this.entries.size > this.maxEntries) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
  }

  public async getOrFetch(
    key: string,
    fetcher: () => Promise<string | undefined>,
    options?: { now?: () => number; retryOptions?: RetryRateOverlimitOptions }
  ): Promise<string | undefined> {
    const nowFn = options?.now ?? Date.now;
    const now = nowFn();

    const cached = this.entries.get(key);
    if (cached && cached.expiresAt > now) {
      if (cached.url === null) {
        throw new Error('item-not-found');
      }
      return cached.url;
    }

    const cooldownUntil = this.rateLimitUntil.get(key);
    if (cooldownUntil && cooldownUntil > now) {
      // Serve slightly stale cached URL during 429 cooldown if available
      if (cached?.url) return cached.url;
      throw new Error('rate-overlimit');
    }

    const existingFlight = this.inFlight.get(key);
    if (existingFlight) return existingFlight;

    const task = (async () => {
      try {
        const url = await retryOnRateOverlimit(fetcher, {
          maxRetries: 2,
          baseDelayMs: 900,
          maxDelayMs: 3200,
          ...(options?.retryOptions || {}),
        });
        const doneAt = nowFn();
        this.rateLimitUntil.delete(key);
        if (url && typeof url === 'string') {
          this.setEntry(key, url, this.positiveTtlMs, doneAt);
          return url;
        }
        this.setEntry(key, null, this.negativeTtlMs, doneAt);
        return undefined;
      } catch (err) {
        const errAt = nowFn();
        if (isProfilePicUnavailableError(err)) {
          this.setEntry(key, null, this.negativeTtlMs, errAt);
        } else if (isRateOverlimitError(err)) {
          this.rateLimitUntil.set(key, errAt + this.rateLimitCooldownMs);
          if (this.rateLimitUntil.size > this.maxEntries) {
            const oldest = this.rateLimitUntil.keys().next().value;
            if (oldest) this.rateLimitUntil.delete(oldest);
          }
          if (cached?.url) {
            return cached.url;
          }
        }
        throw err;
      }
    })().finally(() => {
      if (this.inFlight.get(key) === task) {
        this.inFlight.delete(key);
      }
    });

    this.inFlight.set(key, task);
    return task;
  }
}

export interface SocketRateLimitGateOptions {
  baseDelayMs?: number;
  maxDelayMs?: number;
  maxWaitMs?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  jitterFn?: () => number;
}

export interface SocketRateLimitRunOptions {
  maxRetries?: number;
  sock?: any;
  onRetry?: (attempt: number, delayMs: number, err: unknown) => void;
}

/**
 * Per-socket shared 429 `rate-overlimit` backoff coordinator.
 * Ensures concurrent sends/IQs on the same WhatsApp socket pause together during a 429
 * instead of piling on and extending WhatsApp's rate-limit window, while decorative calls
 * (presence, typing, auto-react) automatically yield until the window clears.
 */
export class SocketRateLimitGate {
  private cooldownUntil = 0;
  private consecutive429s = 0;
  private readonly baseDelayMs: number;
  private readonly maxDelayMs: number;
  private readonly maxWaitMs: number;
  private readonly nowFn: () => number;
  private readonly sleepFn: (ms: number) => Promise<void>;
  private readonly jitterFn: () => number;

  constructor(options?: SocketRateLimitGateOptions) {
    this.baseDelayMs = Math.max(50, Math.floor(options?.baseDelayMs ?? 1500));
    this.maxDelayMs = Math.max(this.baseDelayMs, Math.floor(options?.maxDelayMs ?? 7500));
    this.maxWaitMs = Math.max(this.maxDelayMs, Math.floor(options?.maxWaitMs ?? 8500));
    this.nowFn = options?.now ?? Date.now;
    this.sleepFn = options?.sleep ?? defaultSleep;
    this.jitterFn = options?.jitterFn ?? (() => Math.random());
  }

  public getCooldownUntil(sock?: any): number {
    let externalUntil = 0;
    try {
      if (sock && typeof sock.__alixGetRateLimitUntil === 'function') {
        const val = Number(sock.__alixGetRateLimitUntil());
        if (Number.isFinite(val)) externalUntil = val;
      }
    } catch {}
    return Math.max(this.cooldownUntil, externalUntil);
  }

  public isCoolingDown(sock?: any): boolean {
    return this.nowFn() < this.getCooldownUntil(sock);
  }

  public getStreak(): number {
    return this.consecutive429s;
  }

  public noteSuccess(): void {
    this.consecutive429s = 0;
  }

  public noteRateOverlimit(sock?: any): number {
    this.consecutive429s = Math.min(4, this.consecutive429s + 1);
    const expDelay = Math.min(
      this.maxDelayMs,
      Math.round(this.baseDelayMs * Math.pow(1.8, this.consecutive429s - 1))
    );
    const jitter = Math.floor(Math.max(0, Math.min(1, this.jitterFn())) * 450) + 120;
    const delayMs = Math.min(this.maxWaitMs, expDelay + jitter);
    const until = this.nowFn() + delayMs;
    if (until > this.cooldownUntil) {
      this.cooldownUntil = until;
    }
    try {
      if (sock && typeof sock.__alixNoteExternalRateLimit === 'function') {
        const rawExternalUntil =
          typeof sock.__alixGetRateLimitUntil === 'function'
            ? Number(sock.__alixGetRateLimitUntil())
            : 0;
        if (!Number.isFinite(rawExternalUntil) || rawExternalUntil < until) {
          sock.__alixNoteExternalRateLimit();
        }
      }
    } catch {}
    return delayMs;
  }

  public async waitIfCoolingDown(sock?: any): Promise<number> {
    if (sock?.ws && sock.ws.isOpen === false) return 0;
    const remaining = this.getCooldownUntil(sock) - this.nowFn();
    if (remaining <= 0) return 0;
    const waitMs = Math.min(this.maxWaitMs, remaining);
    await this.sleepFn(waitMs);
    return waitMs;
  }

  public async runWithRetry<T>(
    task: () => Promise<T>,
    options?: SocketRateLimitRunOptions
  ): Promise<T> {
    const maxRetries = Math.max(0, Math.floor(options?.maxRetries ?? 3));
    const sock = options?.sock;
    let attempt = 0;
    while (true) {
      await this.waitIfCoolingDown(sock);
      try {
        const result = await task();
        this.noteSuccess();
        return result;
      } catch (err) {
        if (!isRateOverlimitError(err)) {
          throw err;
        }
        const delayMs = this.noteRateOverlimit(sock);
        if (attempt >= maxRetries || (sock?.ws && sock.ws.isOpen === false)) {
          throw err;
        }
        attempt++;
        try {
          options?.onRetry?.(attempt, delayMs, err);
        } catch {}
        await this.sleepFn(delayMs);
      }
    }
  }
}

const socketRateLimitGates = new WeakMap<object, SocketRateLimitGate>();

export function getOrCreateSocketRateLimitGate(sock: any): SocketRateLimitGate {
  if (!sock || typeof sock !== 'object') {
    return new SocketRateLimitGate();
  }
  let gate = socketRateLimitGates.get(sock);
  if (!gate) {
    gate = new SocketRateLimitGate();
    socketRateLimitGates.set(sock, gate);
  }
  return gate;
}

export function isSocketInRateLimitCooldown(sock: any): boolean {
  if (!sock || typeof sock !== 'object') return false;
  const gate = socketRateLimitGates.get(sock);
  if (gate?.isCoolingDown(sock)) return true;
  try {
    if (typeof sock.__alixIsRateLimited === 'function' && sock.__alixIsRateLimited()) {
      return true;
    }
  } catch {}
  return false;
}

export interface GitHubBootPullDecisionInput {
  githubConfigured: boolean;
  supabaseConfigured: boolean;
  supabaseIncrementalActive: boolean;
  supabaseMigrationDone: boolean;
  supabaseSessionPullOk: boolean;
  supabaseSessionCount: number;
  supabaseHasState: boolean;
  hasLocalPrimary: boolean;
  hasLocalSecondary?: boolean;
  forcePull?: boolean;
}

export interface GitHubBootPullDecision {
  pullSettingsVault: boolean;
  pullMainVault: boolean;
  reason: string;
}

/**
 * Decides whether startup bootstrap may safely skip pulling the GitHub Vault.
 * Crucial invariant: even after Supabase migration is marked complete, if a node
 * restored 0 sessions from Supabase AND has no local primary/secondary sessions,
 * GitHub Vault fallback MUST remain active so no paired session is left behind.
 */
export function shouldPullGitHubVaultOnBoot(
  input: GitHubBootPullDecisionInput
): GitHubBootPullDecision {
  if (!input.githubConfigured) {
    return {
      pullSettingsVault: false,
      pullMainVault: false,
      reason: 'github_not_configured',
    };
  }
  if (input.forcePull) {
    return {
      pullSettingsVault: true,
      pullMainVault: true,
      reason: 'forced',
    };
  }
  if (
    !input.supabaseConfigured ||
    !input.supabaseIncrementalActive ||
    !input.supabaseMigrationDone
  ) {
    return {
      pullSettingsVault: true,
      pullMainVault: true,
      reason: 'supabase_not_ready',
    };
  }
  if (!input.supabaseSessionPullOk) {
    return {
      pullSettingsVault: true,
      pullMainVault: true,
      reason: 'supabase_session_pull_failed',
    };
  }
  if (
    input.supabaseSessionCount <= 0 &&
    !input.hasLocalPrimary &&
    !input.hasLocalSecondary
  ) {
    return {
      pullSettingsVault: !input.supabaseHasState,
      pullMainVault: true,
      reason: 'no_sessions_restored_yet',
    };
  }
  return {
    pullSettingsVault: false,
    pullMainVault: false,
    reason: 'supabase_populated',
  };
}

export interface NodeScopeDiscoveryInput {
  earlyNodeScope: string;
  isWorkerNode: boolean;
  foreignVault: boolean;
  selfUrl?: string | null;
  selfAppName?: string | null;
  sessionCloudNamespace?: string | null;
  isSelfUrlPlaceholder: boolean;
  knownWorkerUrls?: string[] | null;
  earlyPulledSessionCount: number;
  buildWorkerScope: (workerUrlOrName: string) => string;
}

export interface NodeScopeDiscoveryPlan {
  isWorker: boolean;
  primaryScope: string;
  candidateScopes: string[];
  discardEarlyPrimaryRows: boolean;
  shouldPullResolvedScope: boolean;
  matchedKnownWorkerUrl: string | null;
}

function normalizeHttpKey(rawUrl: string | null | undefined): string {
  const s = String(rawUrl || '').trim().replace(/\/+$/, '');
  if (!s) return '';
  try {
    const parsed = new URL(s.startsWith('http') ? s : `https://${s}`);
    return `${parsed.protocol}//${parsed.hostname.toLowerCase()}`;
  } catch {
    return s.toLowerCase();
  }
}

/**
 * Recomputes a node's Supabase `node_scope` AFTER foreignVault, ownerUrl, and
 * cluster worker lists are resolved on cold boot. Prevents workers without env
 * vars from mistakenly importing Primary's `'primary'` rows or missing their own
 * saved worker rows due to placeholder/fallback initial URLs.
 */
export function resolveNodeScopeAfterDiscovery(
  input: NodeScopeDiscoveryInput
): NodeScopeDiscoveryPlan {
  const isWorker = Boolean(input.isWorkerNode || input.foreignVault);
  if (!isWorker) {
    return {
      isWorker: false,
      primaryScope: 'primary',
      candidateScopes: ['primary'],
      discardEarlyPrimaryRows: false,
      shouldPullResolvedScope: input.earlyNodeScope !== 'primary',
      matchedKnownWorkerUrl: null,
    };
  }

  const selfKey = !input.isSelfUrlPlaceholder ? normalizeHttpKey(input.selfUrl) : '';
  const appNameLower = String(input.selfAppName || '')
    .trim()
    .toLowerCase();
  const knownList = Array.isArray(input.knownWorkerUrls) ? input.knownWorkerUrls : [];

  let matchedKnownWorkerUrl: string | null = null;
  for (const rawWorkerUrl of knownList) {
    const cleanWorker = String(rawWorkerUrl || '').trim().replace(/\/+$/, '');
    if (!cleanWorker) continue;
    const workerKey = normalizeHttpKey(cleanWorker);
    if (selfKey && workerKey === selfKey) {
      matchedKnownWorkerUrl = cleanWorker;
      break;
    }
    if (appNameLower && appNameLower.length >= 3) {
      try {
        const host = new URL(
          cleanWorker.startsWith('http') ? cleanWorker : `https://${cleanWorker}`
        ).hostname.toLowerCase();
        if (
          host === appNameLower ||
          host.startsWith(`${appNameLower}.`) ||
          host.startsWith(`${appNameLower}-`)
        ) {
          matchedKnownWorkerUrl = cleanWorker;
        }
      } catch {}
    }
  }

  const rawCandidates: string[] = [];
  const pushRaw = (val: string | null | undefined) => {
    const trimmed = String(val || '').trim().replace(/\/+$/, '');
    if (trimmed) rawCandidates.push(trimmed);
  };

  if (!input.isSelfUrlPlaceholder) {
    pushRaw(input.selfUrl);
  }
  if (matchedKnownWorkerUrl) {
    pushRaw(matchedKnownWorkerUrl);
  }
  pushRaw(input.sessionCloudNamespace);
  pushRaw(input.selfAppName);
  pushRaw(input.selfUrl);

  const candidateScopes: string[] = [];
  for (const raw of rawCandidates) {
    const scope = input.buildWorkerScope(raw);
    if (scope && !candidateScopes.includes(scope)) {
      candidateScopes.push(scope);
    }
  }
  if (candidateScopes.length === 0) {
    candidateScopes.push('worker-default');
  }

  const primaryScope = candidateScopes[0];
  const discardEarlyPrimaryRows =
    input.earlyNodeScope === 'primary' && input.earlyPulledSessionCount > 0;
  const shouldPullResolvedScope =
    discardEarlyPrimaryRows ||
    primaryScope !== input.earlyNodeScope ||
    input.earlyPulledSessionCount === 0;

  return {
    isWorker: true,
    primaryScope,
    candidateScopes,
    discardEarlyPrimaryRows,
    shouldPullResolvedScope,
    matchedKnownWorkerUrl,
  };
}

export interface PrimaryRestoreCandidate {
  session_id: string;
  phone_number?: string | null;
  user_jid?: string | null;
  creds_json?: string | null;
  is_active?: number;
  updated_at?: number;
}

export interface SelectPrimaryBackupOptions {
  existingSecondaryPhones?: Iterable<string>;
  explicitPrimaryPhone?: string | null;
  isCredsValid: (credsJson: string) => boolean;
}

/**
 * Selects the backup entry eligible to populate `data/session/` (Primary).
 * Prevents secondary paired numbers in `data/sessions/<phone>` from being
 * accidentally promoted or mixed into Primary during SQLite recovery.
 */
export function selectPrimaryRestoreBackup<T extends PrimaryRestoreCandidate>(
  backups: T[],
  options: SelectPrimaryBackupOptions
): T | null {
  const cleanDigits = (v: string | null | undefined) =>
    String(v || '').split(':')[0].split('@')[0].replace(/\D/g, '');

  const explicitPhone = cleanDigits(options.explicitPrimaryPhone);
  const secondarySet = new Set<string>();
  if (options.existingSecondaryPhones) {
    for (const p of options.existingSecondaryPhones) {
      const clean = cleanDigits(p);
      if (clean && clean !== explicitPhone) {
        secondarySet.add(clean);
      }
    }
  }

  const valid = (Array.isArray(backups) ? backups : [])
    .filter((b) => {
      if (!b || b.is_active === 0 || !b.creds_json) return false;
      try {
        return options.isCredsValid(b.creds_json);
      } catch {
        return false;
      }
    })
    .filter((b) => {
      const phone = cleanDigits(b.phone_number || b.session_id);
      return !phone || !secondarySet.has(phone);
    })
    .sort((a, b) => Number(b.updated_at || 0) - Number(a.updated_at || 0));

  if (valid.length === 0) return null;

  if (explicitPhone) {
    const byExplicitPhone = valid.find(
      (b) => cleanDigits(b.phone_number || b.session_id) === explicitPhone
    );
    if (byExplicitPhone) return byExplicitPhone;
  }

  const byPrimaryId = valid.find((b) => String(b.session_id || '').toLowerCase() === 'primary');
  if (byPrimaryId) return byPrimaryId;

  if (secondarySet.size > 0) {
    return null;
  }

  return valid[0];
}

export interface RestartExecutionPlanInput {
  hasRegisteredPrimary: boolean;
  secondaryPhonesOnDisk: string[];
  openSecondaryPhones: Iterable<string>;
}

export interface RestartExecutionPlan {
  shouldInitPrimary: boolean;
  secondaryPhonesToReconnect: string[];
}

export function evaluateRestartExecutionPlan(
  input: RestartExecutionPlanInput
): RestartExecutionPlan {
  const cleanDigits = (v: string) => String(v || '').replace(/\D/g, '');
  const openSet = new Set<string>();
  for (const p of input.openSecondaryPhones) {
    const clean = cleanDigits(p);
    if (clean) openSet.add(clean);
  }
  const seen = new Set<string>();
  const secondaryPhonesToReconnect: string[] = [];
  for (const raw of input.secondaryPhonesOnDisk) {
    const clean = cleanDigits(raw);
    if (!clean || seen.has(clean) || openSet.has(clean)) continue;
    seen.add(clean);
    secondaryPhonesToReconnect.push(clean);
  }
  return {
    shouldInitPrimary: Boolean(input.hasRegisteredPrimary),
    secondaryPhonesToReconnect,
  };
}

export interface LocalSessionStatusInput {
  isOpenSocket: boolean;
  isConnectingOrReconnecting: boolean;
}

export interface LocalSessionConnectionStatus {
  connectionStatus: 'open' | 'connecting' | 'close';
  botWorkerStatus: 'operational' | 'standby';
  sessionHealth: 'Optimal' | 'Reconnecting' | 'Offline';
}

export function evaluateLocalSessionConnectionStatus(
  input: LocalSessionStatusInput
): LocalSessionConnectionStatus {
  if (input.isOpenSocket) {
    return {
      connectionStatus: 'open',
      botWorkerStatus: 'operational',
      sessionHealth: 'Optimal',
    };
  }
  if (input.isConnectingOrReconnecting) {
    return {
      connectionStatus: 'connecting',
      botWorkerStatus: 'standby',
      sessionHealth: 'Reconnecting',
    };
  }
  return {
    connectionStatus: 'close',
    botWorkerStatus: 'standby',
    sessionHealth: 'Offline',
  };
}

export interface MissingDiskSecondaryInput {
  diskSecondaryPhones: string[];
  liveSecondaryPhones: Iterable<string>;
  connectingSecondaryPhones: Iterable<string>;
  reconnectTimerPhones: Iterable<string>;
  primaryPhone?: string | null;
  maxToRecover?: number;
}

export function evaluateMissingDiskSecondaryRecovery(
  input: MissingDiskSecondaryInput
): string[] {
  const cleanDigits = (v: string | null | undefined) => String(v || '').replace(/\D/g, '');
  const primary = cleanDigits(input.primaryPhone);
  const busy = new Set<string>();
  for (const list of [
    input.liveSecondaryPhones,
    input.connectingSecondaryPhones,
    input.reconnectTimerPhones,
  ]) {
    for (const p of list) {
      const clean = cleanDigits(p);
      if (clean) busy.add(clean);
    }
  }
  const max = Math.max(1, Math.floor(input.maxToRecover ?? 3));
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of input.diskSecondaryPhones) {
    const clean = cleanDigits(raw);
    if (!clean || clean === primary || seen.has(clean) || busy.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
    if (out.length >= max) break;
  }
  return out;
}

export interface AutoDetectUrlDecisionInput {
  currentUrl?: string | null;
  incomingUrl?: string | null;
  isFallbackDefaultUrl: boolean;
  isCurrentPlaceholder: boolean;
  isIncomingPlaceholder: boolean;
  isIncomingKnownPeer?: boolean;
  force?: boolean;
}

function normalizeHttpUrlForCompare(raw: string | null | undefined): string {
  const s = String(raw || '').trim().replace(/\/+$/, '');
  if (!s) return '';
  try {
    const u = new URL(s.startsWith('http') ? s : `https://${s}`);
    return `${u.protocol.toLowerCase()}//${u.host.toLowerCase()}`;
  } catch {
    return s.toLowerCase();
  }
}

/**
 * Determines whether KeepAliveService should adopt an incoming request host/URL.
 * Ensures unconfirmed DEFAULT_FALLBACK_RENDER_URL NEVER locks a Worker dyno into
 * Primary's hostname when real `.herokuapp.com` or known worker peer traffic arrives.
 */
export function shouldAcceptAutoDetectedUrl(input: AutoDetectUrlDecisionInput): boolean {
  if (!input.force && input.isIncomingPlaceholder) {
    return false;
  }
  const incomingKey = normalizeHttpUrlForCompare(input.incomingUrl);
  if (!incomingKey) return false;

  const currentKey = normalizeHttpUrlForCompare(input.currentUrl);
  if (incomingKey === currentKey) {
    return false;
  }

  if (input.force || input.isCurrentPlaceholder) {
    return true;
  }

  const incomingIsHeroku = incomingKey.includes('.herokuapp.com');
  const currentIsHeroku = currentKey.includes('.herokuapp.com');

  if (!currentIsHeroku && incomingIsHeroku) {
    return true;
  }

  if (input.isFallbackDefaultUrl && (incomingIsHeroku || Boolean(input.isIncomingKnownPeer))) {
    return true;
  }

  return false;
}

export interface ClusterRoleDiscoveryInput {
  selfUrl?: string | null;
  primaryCandidateUrl?: string | null;
  knownWorkerUrls?: Array<string | null | undefined> | null;
  ownerUrl?: string | null;
  isSelfFallbackDefault?: boolean;
}

export interface ClusterRoleDiscoveryDecision {
  isWorker: boolean;
  selfUrl: string;
  primaryUrl: string;
  matchedWorkerUrl: string | null;
}

/**
 * Authoritatively resolves whether the current server is a Cluster Worker based on its
 * true HTTP/env host vs Primary/owner URL and configured worker list—immune to cloned
 * `cluster_worker_urls` settings that previously trapped cold-booted workers as Primaries.
 */
export function evaluateClusterRoleFromDiscovery(
  input: ClusterRoleDiscoveryInput
): ClusterRoleDiscoveryDecision {
  const selfKey = normalizeHttpUrlForCompare(input.selfUrl);
  const primaryKey = normalizeHttpUrlForCompare(input.primaryCandidateUrl);
  const ownerKey = normalizeHttpUrlForCompare(input.ownerUrl);
  const resolvedPrimary = primaryKey || ownerKey || '';

  let matchedWorkerUrl: string | null = null;
  if (selfKey && Array.isArray(input.knownWorkerUrls)) {
    for (const raw of input.knownWorkerUrls) {
      const candidateKey = normalizeHttpUrlForCompare(raw);
      if (candidateKey && candidateKey === selfKey) {
        matchedWorkerUrl = String(raw || '').trim().replace(/\/+$/, '');
        break;
      }
    }
  }

  const explicitlyListedWorker = Boolean(
    matchedWorkerUrl && (!resolvedPrimary || selfKey !== resolvedPrimary)
  );
  const distinctPrimaryHost = Boolean(
    !input.isSelfFallbackDefault &&
      selfKey &&
      resolvedPrimary &&
      selfKey !== resolvedPrimary &&
      (selfKey.includes('.herokuapp.com') ||
        selfKey.includes('.onrender.com') ||
        Boolean(matchedWorkerUrl))
  );

  return {
    isWorker: explicitlyListedWorker || distinctPrimaryHost,
    selfUrl: selfKey ? String(input.selfUrl || '').trim().replace(/\/+$/, '') : '',
    primaryUrl: resolvedPrimary
      ? String(input.primaryCandidateUrl || input.ownerUrl || '').trim().replace(/\/+$/, '')
      : '',
    matchedWorkerUrl,
  };
}

export interface ClusterIdentityHintSafetyInput {
  envExplicitWorker: boolean;
  roleIsWorker: boolean;
  selfUrl?: string | null;
  primaryUrl?: string | null;
  matchedWorkerUrl?: string | null;
  defaultFallbackUrl: string;
  hasLocalClusterWorkersConfigured: boolean;
  explicitIncomingPrimaryFromClusterPeer: boolean;
  ownerProbeReachable?: boolean | null;
}

export interface ClusterIdentityHintSafetyDecision {
  allowWorkerTransition: boolean;
  shouldProbeOwnerHealth: boolean;
  shouldAdoptSelfAsPrimaryUrl: boolean;
  reason:
    | 'not_worker'
    | 'explicit_worker_env'
    | 'listed_in_known_workers'
    | 'primary_was_fallback_default'
    | 'local_cluster_workers_configured'
    | 'owner_unreachable_adopt_self'
    | 'live_remote_primary_verified'
    | 'probe_required_before_transition';
}

/**
 * Guards `onClusterIdentityHint` against falsely flipping a standalone or Primary Heroku app
 * into Cluster Worker mode (and deleting boot-restored Primary-scope sessions) when HTTP traffic
 * reveals a new Heroku/custom domain or when stored `ownerUrl` held the default fallback URL.
 */
export function evaluateClusterIdentityHintSafety(
  input: ClusterIdentityHintSafetyInput
): ClusterIdentityHintSafetyDecision {
  if (!input.roleIsWorker) {
    return {
      allowWorkerTransition: false,
      shouldProbeOwnerHealth: false,
      shouldAdoptSelfAsPrimaryUrl: false,
      reason: 'not_worker',
    };
  }

  if (input.envExplicitWorker) {
    return {
      allowWorkerTransition: true,
      shouldProbeOwnerHealth: false,
      shouldAdoptSelfAsPrimaryUrl: false,
      reason: 'explicit_worker_env',
    };
  }

  if (input.matchedWorkerUrl) {
    return {
      allowWorkerTransition: true,
      shouldProbeOwnerHealth: false,
      shouldAdoptSelfAsPrimaryUrl: false,
      reason: 'listed_in_known_workers',
    };
  }

  const primaryKey = normalizeHttpUrlForCompare(input.primaryUrl);
  const fallbackKey = normalizeHttpUrlForCompare(input.defaultFallbackUrl);

  if (
    (!primaryKey || (fallbackKey && primaryKey === fallbackKey)) &&
    !input.explicitIncomingPrimaryFromClusterPeer
  ) {
    return {
      allowWorkerTransition: false,
      shouldProbeOwnerHealth: false,
      shouldAdoptSelfAsPrimaryUrl: true,
      reason: 'primary_was_fallback_default',
    };
  }

  if (input.hasLocalClusterWorkersConfigured && !input.explicitIncomingPrimaryFromClusterPeer) {
    return {
      allowWorkerTransition: false,
      shouldProbeOwnerHealth: false,
      shouldAdoptSelfAsPrimaryUrl: true,
      reason: 'local_cluster_workers_configured',
    };
  }

  if (input.ownerProbeReachable === false) {
    return {
      allowWorkerTransition: false,
      shouldProbeOwnerHealth: true,
      shouldAdoptSelfAsPrimaryUrl: true,
      reason: 'owner_unreachable_adopt_self',
    };
  }

  if (input.ownerProbeReachable === true) {
    return {
      allowWorkerTransition: true,
      shouldProbeOwnerHealth: true,
      shouldAdoptSelfAsPrimaryUrl: false,
      reason: 'live_remote_primary_verified',
    };
  }

  return {
    allowWorkerTransition: false,
    shouldProbeOwnerHealth: true,
    shouldAdoptSelfAsPrimaryUrl: false,
    reason: 'probe_required_before_transition',
  };
}

/**
 * Extracts validated `{ lid, pn }` pairs from WhatsApp group participants
 * so Baileys `signalRepository.lidMapping` can map LID <-> PN cleanly on new groups.
 */
export function collectGroupParticipantLidPnPairs(
  participants: any[] | null | undefined
): Array<{ lid: string; pn: string }> {
  if (!Array.isArray(participants) || participants.length === 0) {
    return [];
  }
  const deduped = new Map<string, { lid: string; pn: string }>();

  const toDigits = (val: unknown): string =>
    String(val || '')
      .split(':')[0]
      .split('@')[0]
      .replace(/\D/g, '');

  for (const p of participants) {
    if (!p || typeof p !== 'object') continue;
    const candidates = [p.id, p.jid, p.participant, p.lid, p.phoneNumber].filter(
      (v): v is string => typeof v === 'string' && v.trim().length > 0
    );

    let lidJid = '';
    let pnJid = '';

    for (const raw of candidates) {
      const trimmed = raw.trim();
      const digits = toDigits(trimmed);
      if (!digits) continue;
      if (trimmed.endsWith('@lid')) {
        lidJid = `${digits}@lid`;
      } else if (trimmed.endsWith('@s.whatsapp.net') || trimmed.endsWith('@c.us')) {
        pnJid = `${digits}@s.whatsapp.net`;
      }
    }

    if (typeof p.lid === 'string' && p.lid.trim() && !lidJid) {
      const d = toDigits(p.lid);
      if (d) lidJid = `${d}@lid`;
    }
    if (typeof p.phoneNumber === 'string' && p.phoneNumber.trim() && !pnJid) {
      const d = toDigits(p.phoneNumber);
      if (d) pnJid = `${d}@s.whatsapp.net`;
    }

    if (lidJid && pnJid) {
      deduped.set(lidJid, { lid: lidJid, pn: pnJid });
    }
  }

  return Array.from(deduped.values());
}

export interface VaultFileWritePlanInput {
  localFiles: Record<string, string | null | undefined>;
  localCredsMtimeMs?: number | null;
  vaultFiles: Record<string, string | null | undefined>;
  vaultUpdatedAt?: number | null;
  isLocalCredsValid: boolean;
}

export interface VaultFileWritePlanDecision {
  filesToWrite: Array<{ fileName: string; content: string }>;
  vaultIsFresher: boolean;
  reason: 'local_invalid_full_restore' | 'vault_fresher_sync' | 'missing_files_only';
}

function parseCredsMetricsSafely(rawJson: string | null | undefined): {
  valid: boolean;
  registered: boolean;
  accountSyncCounter: number;
  nextPreKeyId: number;
  hasLid: boolean;
} {
  if (!rawJson || typeof rawJson !== 'string') {
    return { valid: false, registered: false, accountSyncCounter: 0, nextPreKeyId: 0, hasLid: false };
  }
  try {
    const parsed = JSON.parse(rawJson);
    if (!parsed || typeof parsed !== 'object') {
      return { valid: false, registered: false, accountSyncCounter: 0, nextPreKeyId: 0, hasLid: false };
    }
    const syncCounter = Number(parsed.accountSyncCounter || 0);
    const nextPreKey = Number(parsed.nextPreKeyId || 0);
    const hasLid = Boolean(parsed?.me?.lid && String(parsed.me.lid).trim());
    return {
      valid: true,
      registered: Boolean(parsed.registered),
      accountSyncCounter: Number.isFinite(syncCounter) ? syncCounter : 0,
      nextPreKeyId: Number.isFinite(nextPreKey) ? nextPreKey : 0,
      hasLid,
    };
  } catch {
    return { valid: false, registered: false, accountSyncCounter: 0, nextPreKeyId: 0, hasLid: false };
  }
}

/**
 * Computes which `.json` auth/Signal files from a Cloud Vault / Supabase restore
 * should be written to disk without regressing newer local `creds.json` or Signal keys,
 * while guaranteeing fresh prekeys, LIDs, and updated Signal sessions replace stale disk state after redeploy.
 */
export function planVaultSessionFileWrites(
  input: VaultFileWritePlanInput
): VaultFileWritePlanDecision {
  const vaultEntries = Object.entries(input.vaultFiles || {}).filter(
    ([fname, content]) => fname.endsWith('.json') && typeof content === 'string' && content.length > 0
  ) as Array<[string, string]>;

  if (!input.isLocalCredsValid) {
    return {
      filesToWrite: vaultEntries.map(([fileName, content]) => ({ fileName, content })),
      vaultIsFresher: true,
      reason: 'local_invalid_full_restore',
    };
  }

  const localMetrics = parseCredsMetricsSafely(input.localFiles?.['creds.json']);
  const vaultMetrics = parseCredsMetricsSafely(input.vaultFiles?.['creds.json']);
  const localMtime = Number(input.localCredsMtimeMs || 0);
  const vaultUpdatedAt = Number(input.vaultUpdatedAt || 0);

  let vaultIsFresher = false;
  if (vaultMetrics.valid) {
    const counterStrictlyBehind =
      vaultMetrics.accountSyncCounter < localMetrics.accountSyncCounter ||
      vaultMetrics.nextPreKeyId < localMetrics.nextPreKeyId;

    if (vaultMetrics.accountSyncCounter > localMetrics.accountSyncCounter) {
      vaultIsFresher = true;
    } else if (
      vaultMetrics.accountSyncCounter === localMetrics.accountSyncCounter &&
      vaultMetrics.nextPreKeyId > localMetrics.nextPreKeyId
    ) {
      vaultIsFresher = true;
    } else if (vaultMetrics.hasLid && !localMetrics.hasLid && !counterStrictlyBehind) {
      vaultIsFresher = true;
    } else if (!counterStrictlyBehind && vaultUpdatedAt > 0 && localMtime > 0 && vaultUpdatedAt > localMtime + 2000) {
      vaultIsFresher = true;
    }
  }

  const filesToWrite: Array<{ fileName: string; content: string }> = [];
  for (const [fileName, content] of vaultEntries) {
    const localContent = input.localFiles?.[fileName];
    const missingLocally = typeof localContent !== 'string' || localContent.length === 0;
    if (missingLocally) {
      filesToWrite.push({ fileName, content });
      continue;
    }
    if (vaultIsFresher && localContent !== content) {
      filesToWrite.push({ fileName, content });
    }
  }

  return {
    filesToWrite,
    vaultIsFresher,
    reason: vaultIsFresher ? 'vault_fresher_sync' : 'missing_files_only',
  };
}

export type PairingCompanionIdentity = 'android' | 'smb_android' | 'chrome';

export interface PreOpenLoginRecoveryInput {
  companionMode: PairingCompanionIdentity;
  statusCode?: number;
  preOpenAttempts: number;
  hasEverOpened: boolean;
  stalledConnecting?: boolean;
  accountSyncCounter?: number;
  maxPreOpenAttempts?: number;
  credsPlatform?: string;
}

export interface PreOpenLoginRecoveryDecision {
  action: 'retry' | 'purge' | 'delegate_normal';
  nextCompanionMode: PairingCompanionIdentity;
  switchedToChrome: boolean;
  retryDelayMs: number;
  preserveFreshLoginSync: boolean;
  reason:
    | 'already_opened_delegate'
    | 'restart_required_515'
    | 'restart_required_516_handoff'
    | 'aligned_android_smb_retry'
    | 'preopen_retry_preserve_android'
    | 'fallback_chrome_on_stall_or_error'
    | 'confirmed_preopen_401_purge'
    | 'chrome_preopen_retry'
    | 'preopen_budget_exhausted_delegate';
}

function alignAndroidModeForPlatform(
  mode: PairingCompanionIdentity,
  credsPlatform?: string
): PairingCompanionIdentity {
  const p = String(credsPlatform || '').trim().toLowerCase();
  if (!p) return mode;
  if ((p === 'smba' || p === 'smbi') && mode === 'android') {
    return 'smb_android';
  }
  if ((p === 'android' || p === 'iphone') && mode === 'smb_android') {
    return 'android';
  }
  return mode;
}

/**
 * Decides how to recover when a freshly paired WhatsApp session encounters a
 * stream close (515/516/401/408/428/440/500) or handshake stall before reaching `open`.
 * Preserves Android / SMBAndroid companion identity across normal 515/516 handoffs,
 * aligns Personal vs Business platform mismatches first, allows one clean Android/SMB retry,
 * and only falls back to Chrome Web after repeated pre-open failures so `.vv` works natively
 * without ever leaving phones stuck on "Logging in...".
 */
export function evaluatePreOpenLoginRecovery(
  input: PreOpenLoginRecoveryInput
): PreOpenLoginRecoveryDecision {
  const syncCounter = Number(input.accountSyncCounter || 0);
  const preserveFreshLoginSync =
    !input.hasEverOpened && (!Number.isFinite(syncCounter) || syncCounter <= 0);

  if (input.hasEverOpened) {
    return {
      action: 'delegate_normal',
      nextCompanionMode: input.companionMode,
      switchedToChrome: false,
      retryDelayMs: 0,
      preserveFreshLoginSync: false,
      reason: 'already_opened_delegate',
    };
  }

  const attempts = Math.max(0, Math.floor(input.preOpenAttempts || 0));
  const maxAttempts = Math.max(2, Math.floor(input.maxPreOpenAttempts ?? 4));
  const alignedAndroidMode = alignAndroidModeForPlatform(input.companionMode, input.credsPlatform);

  if (input.statusCode === 515 && !input.stalledConnecting) {
    return {
      action: 'retry',
      nextCompanionMode: alignedAndroidMode,
      switchedToChrome: false,
      retryDelayMs: 250,
      preserveFreshLoginSync,
      reason: 'restart_required_515',
    };
  }

  if (input.companionMode !== 'chrome') {
    // WhatsApp Business (`smba`/`smbi`) and many Android builds normally emit 516 right after
    // pair-success as their stream-handoff signal: reconnect once keeping Android/SMBAndroid!
    if (input.statusCode === 516 && !input.stalledConnecting && attempts === 0) {
      return {
        action: 'retry',
        nextCompanionMode: alignedAndroidMode,
        switchedToChrome: false,
        retryDelayMs: 250,
        preserveFreshLoginSync,
        reason: 'restart_required_516_handoff',
      };
    }

    // If creds.platform revealed Personal vs Business mismatch, align Android <-> SMBAndroid first
    if (alignedAndroidMode !== input.companionMode) {
      return {
        action: 'retry',
        nextCompanionMode: alignedAndroidMode,
        switchedToChrome: false,
        retryDelayMs: 300,
        preserveFreshLoginSync,
        reason: 'aligned_android_smb_retry',
      };
    }

    // Give Android/SMB Companion one clean retry on attempt 0 before falling back to Chrome Web
    if (attempts === 0) {
      return {
        action: 'retry',
        nextCompanionMode: alignedAndroidMode,
        switchedToChrome: false,
        retryDelayMs: input.stalledConnecting || input.statusCode === 401 ? 150 : 750,
        preserveFreshLoginSync,
        reason: 'preopen_retry_preserve_android',
      };
    }

    // Repeated pre-open stall / 516 / 401 after retrying Android/SMB -> fall back to Chrome Web
    // so edge-case incompatible phones still complete login cleanly without sticking.
    const fastFallback =
      Boolean(input.stalledConnecting) ||
      input.statusCode === 516 ||
      input.statusCode === 401;
    return {
      action: 'retry',
      nextCompanionMode: 'chrome',
      switchedToChrome: true,
      retryDelayMs: fastFallback ? 150 : 800,
      preserveFreshLoginSync,
      reason: 'fallback_chrome_on_stall_or_error',
    };
  }

  if (input.statusCode === 401) {
    return {
      action: 'purge',
      nextCompanionMode: 'chrome',
      switchedToChrome: false,
      retryDelayMs: 0,
      preserveFreshLoginSync: false,
      reason: 'confirmed_preopen_401_purge',
    };
  }

  if (attempts < maxAttempts) {
    return {
      action: 'retry',
      nextCompanionMode: 'chrome',
      switchedToChrome: false,
      retryDelayMs:
        input.stalledConnecting || input.statusCode === 516
          ? 500
          : Math.min(4500, 1400 * (attempts + 1)),
      preserveFreshLoginSync,
      reason: 'chrome_preopen_retry',
    };
  }

  return {
    action: 'delegate_normal',
    nextCompanionMode: 'chrome',
    switchedToChrome: false,
    retryDelayMs: 0,
    preserveFreshLoginSync,
    reason: 'preopen_budget_exhausted_delegate',
  };
}

/**
 * Ensures pre-open reconnects or watchdog revives of a freshly paired session continue
 * running `fireInitQueries` and critical app-state sync until the session opens cleanly
 * and increments `accountSyncCounter`.
 */
export function shouldRetryPairingAsFreshLogin(params: {
  hasReachedOpenSinceBoot: boolean;
  postConnectDone?: boolean;
  creds?: { accountSyncCounter?: unknown } | null;
}): boolean {
  if (params.hasReachedOpenSinceBoot || params.postConnectDone) {
    return false;
  }
  const counter = Number(params.creds?.accountSyncCounter || 0);
  return !Number.isFinite(counter) || counter <= 0;
}

export interface PostPair401RecoveryDecision {
  shouldRecover: boolean;
  nextCompanionMode: PairingCompanionIdentity;
  reason: 'not_401' | 'not_paired' | 'aligned_platform_retry' | 'fallback_chrome_401' | 'already_chrome_401';
}

/**
 * Decides whether a temporary pairing-code or QR socket that already received
 * `isNewLogin` / `pair-success` and then immediately closes with HTTP 401 should
 * be recovered via `finalizeSecondarySessionAfterPairing` instead of purged.
 */
export function shouldRecoverPostPair401OnTempSocket(params: {
  statusCode?: number;
  companionMode: PairingCompanionIdentity;
  isNewLoginReceived?: boolean;
  pairAccepted?: boolean;
  creds?: { account?: unknown; me?: { id?: string }; platform?: unknown } | null;
}): PostPair401RecoveryDecision {
  if (params.statusCode !== 401) {
    return {
      shouldRecover: false,
      nextCompanionMode: params.companionMode,
      reason: 'not_401',
    };
  }
  const hasPairedCreds = Boolean(
    params.isNewLoginReceived || params.pairAccepted || (params.creds?.account && params.creds?.me?.id)
  );
  if (!hasPairedCreds) {
    return {
      shouldRecover: false,
      nextCompanionMode: params.companionMode,
      reason: 'not_paired',
    };
  }
  if (params.companionMode === 'chrome') {
    return {
      shouldRecover: false,
      nextCompanionMode: 'chrome',
      reason: 'already_chrome_401',
    };
  }
  const aligned = alignAndroidModeForPlatform(
    params.companionMode,
    typeof params.creds?.platform === 'string' ? params.creds.platform : undefined
  );
  if (aligned !== params.companionMode) {
    return {
      shouldRecover: true,
      nextCompanionMode: aligned,
      reason: 'aligned_platform_retry',
    };
  }
  return {
    shouldRecover: true,
    nextCompanionMode: 'chrome',
    reason: 'fallback_chrome_401',
  };
}

/**
 * Automatically switches a retrying Personal/Simple WhatsApp (`android`) or Business
 * (`smb_android`) pairing code attempt to canonical Chrome Web (`chrome`) when the same
 * phone number recently hit a stall or rejection on that exact identity. Keeps Personal
 * and Business failure caches isolated so a Simple failure never downgrades an untested
 * Business attempt.
 */
export function shouldBypassAndroidOnPairingRetry(params: {
  requestedMode: PairingCompanionIdentity;
  lastAndroidPairFailureAt?: number | null;
  lastSmbPairFailureAt?: number | null;
  now?: number;
  ttlMs?: number;
}): PairingCompanionIdentity {
  if (params.requestedMode !== 'android' && params.requestedMode !== 'smb_android') {
    return params.requestedMode;
  }
  const failedAt = Number(
    params.requestedMode === 'smb_android'
      ? params.lastSmbPairFailureAt || 0
      : params.lastAndroidPairFailureAt || 0
  );
  if (!Number.isFinite(failedAt) || failedAt <= 0) {
    return params.requestedMode;
  }
  const now = Number(params.now ?? Date.now());
  const ttlMs = Number(params.ttlMs ?? 5 * 60 * 1000);
  if (now - failedAt >= 0 && now - failedAt < ttlMs) {
    return 'chrome';
  }
  return params.requestedMode;
}

export const PAIR_RETRY_FALLBACK_TTL_MS = 30 * 60 * 1000;

/**
 * Determines whether a pairing-code IQ rejection (e.g. HTTP 406 not-acceptable) on
 * Android or SMBAndroid identity should immediately retry once with canonical Chrome Web
 * (`'chrome'`) on a fresh socket instead of failing the user's request outright.
 */
export function shouldFallbackToChromeOnPairingIqError(params: {
  iqCode?: number;
  companionMode: PairingCompanionIdentity;
  allowChromeFallback: boolean;
}): boolean {
  if (!params.allowChromeFallback) return false;
  if (params.companionMode === 'chrome') return false;
  return params.iqCode === 406;
}

/**
 * Classifies an unexpected WebSocket close on a temporary/primary pairing socket so
 * phones that hit "Couldn't link device" without emitting a `companion_finish` error
 * still record the Android/SMB failure (auto-switching the next retry to Chrome Web)
 * and surface an immediate diagnostic error instead of hanging on "Loading...".
 */
export function shouldRecordPairingFailureOnClose(params: {
  statusCode?: number;
  primaryHelloSeen: boolean;
  pairAccepted: boolean;
  hasEarlyError: boolean;
}): {
  recordFailure: boolean;
  recordDiagnostic: boolean;
  reason: 'post_hello_close' | 'early_rejection_close' | 'ignore';
} {
  if (params.pairAccepted) {
    return { recordFailure: false, recordDiagnostic: false, reason: 'ignore' };
  }
  const code = Number(params.statusCode || 0);
  if (code === 515) {
    return { recordFailure: false, recordDiagnostic: false, reason: 'ignore' };
  }
  if (params.primaryHelloSeen) {
    return {
      recordFailure: true,
      recordDiagnostic: !params.hasEarlyError,
      reason: 'post_hello_close',
    };
  }
  if (code === 401 || code === 403 || code === 406 || code === 516) {
    return {
      recordFailure: true,
      recordDiagnostic: !params.hasEarlyError,
      reason: 'early_rejection_close',
    };
  }
  return { recordFailure: false, recordDiagnostic: false, reason: 'ignore' };
}

export function evaluateInitialAppStateSyncAction(params: {
  isOpen: boolean;
  hasMyAppStateKeyId: boolean;
  alreadySucceeded: boolean;
  attemptsUsed: number;
  maxAttempts?: number;
}): 'wait' | 'run_sync' | 'retry_sync' | 'done' {
  if (params.alreadySucceeded) return 'done';
  if (!params.isOpen || !params.hasMyAppStateKeyId) return 'wait';
  const maxAttempts = Math.max(1, Math.floor(params.maxAttempts ?? 2));
  if (params.attemptsUsed >= maxAttempts) return 'done';
  return params.attemptsUsed === 0 ? 'run_sync' : 'retry_sync';
}

export const INITIAL_APP_STATE_ALL_COLLECTIONS = [
  'critical_block',
  'critical_unblock_low',
  'regular_high',
  'regular_low',
  'regular',
] as const;

export const INITIAL_APP_STATE_CRITICAL_COLLECTIONS = [
  'critical_block',
  'critical_unblock_low',
] as const;

export const INITIAL_APP_STATE_REGULAR_COLLECTIONS = [
  'regular_high',
  'regular_low',
  'regular',
] as const;

/**
 * Returns the full collection list matching Baileys' `ALL_WA_PATCH_NAMES` plus critical-first
 * ordering (`criticalFirst` then `secondaryRegular`) so WhatsApp mobile dismisses
 * "Logging in..." within ~1s instead of waiting behind slow regular_* snapshots.
 */
export function resolveInitialAppStateSyncCollections(): {
  primary: string[];
  fallback: string[];
  criticalFirst: string[];
  secondaryRegular: string[];
} {
  return {
    primary: [...INITIAL_APP_STATE_ALL_COLLECTIONS],
    fallback: [...INITIAL_APP_STATE_CRITICAL_COLLECTIONS],
    criticalFirst: [...INITIAL_APP_STATE_CRITICAL_COLLECTIONS],
    secondaryRegular: [...INITIAL_APP_STATE_REGULAR_COLLECTIONS],
  };
}

export interface ActivePairingReuseInput {
  createdAt: number;
  now?: number;
  wsOpen: boolean;
  existingCustomCode?: string | null;
  requestedCustomCode?: string | null;
  existingHandshakeMode: PairingCompanionIdentity;
  requestedHandshakeMode: PairingCompanionIdentity;
  primaryHelloSeen?: boolean;
  pairAccepted?: boolean;
  debounceWindowMs?: number;
}

/**
 * Ensures an active pairing socket/code is ONLY reused for accidental double-clicks within
 * a short debounce window (default 2.5s) AND never reused once the phone has attempted or
 * accepted a `primary_hello` handshake (where retrying must allocate a fresh ephemeral keypair).
 */
export function shouldReuseActivePairingSession(input: ActivePairingReuseInput): boolean {
  if (input.primaryHelloSeen || input.pairAccepted) return false;
  if (!input.wsOpen) return false;
  const now = typeof input.now === 'number' && Number.isFinite(input.now) ? input.now : Date.now();
  const debounceMs = Math.max(0, Math.floor(input.debounceWindowMs ?? 2_500));
  if (now - input.createdAt >= debounceMs) return false;
  if ((input.existingCustomCode || '') !== (input.requestedCustomCode || '')) return false;
  if (input.existingHandshakeMode !== input.requestedHandshakeMode) return false;
  return true;
}

export type SignalDecryptionErrorKind =
  | 'bad_mac'
  | 'no_session'
  | 'invalid_prekey'
  | 'future_counter'
  | 'missing_key';

/**
 * Classifies Baileys / libsignal decryption errors (or CIPHERTEXT messageStubParameters)
 * so corrupted Signal ratchets & missing prekeys can self-heal while normal duplicate-delivery
 * `Key used already or never filled` stubs are ignored safely.
 */
export function classifySignalDecryptionError(errorOrParams: unknown): SignalDecryptionErrorKind | null {
  if (!errorOrParams) return null;
  const text = Array.isArray(errorOrParams)
    ? errorOrParams.map((item) => String(item ?? '')).join(' ')
    : typeof errorOrParams === 'string'
      ? errorOrParams
      : `${(errorOrParams as any)?.message || ''} ${(errorOrParams as any)?.name || ''} ${String(errorOrParams)}`;
  const normalized = text.toLowerCase();
  if (!normalized.trim()) return null;

  // Duplicate delivery / already-decrypted message key — never treat as ratchet corruption
  if (normalized.includes('key used already or never filled')) {
    return 'missing_key';
  }
  if (
    normalized.includes('bad mac') ||
    normalized.includes('invalidmessageexception')
  ) {
    return 'bad_mac';
  }
  if (
    normalized.includes('invalid prekey id') ||
    normalized.includes('missing signedprekey')
  ) {
    return 'invalid_prekey';
  }
  if (normalized.includes('over 2000 messages into the future')) {
    return 'future_counter';
  }
  if (
    normalized.includes('no matching sessions') ||
    normalized.includes('no session record') ||
    normalized.includes('no sessions available') ||
    normalized.includes('no session found to decrypt')
  ) {
    return 'no_session';
  }
  return null;
}

/**
 * Converts a WhatsApp JID (`@s.whatsapp.net`, `@lid`, `@hosted`, `@hosted.lid`) into the exact
 * libsignal session store key(s) used by Baileys v7 (`user.device` / `user_1.device` / etc.).
 */
export function jidToCandidateSignalAddressKeys(jid: string | null | undefined): string[] {
  const clean = String(jid || '').trim();
  if (!clean || !clean.includes('@')) return [];
  const [leftPart, serverRaw] = clean.split('@');
  const server = (serverRaw || '').toLowerCase();
  if (
    server !== 's.whatsapp.net' &&
    server !== 'c.us' &&
    server !== 'lid' &&
    server !== 'hosted' &&
    server !== 'hosted.lid'
  ) {
    return [];
  }
  const [userRaw, devRaw] = (leftPart || '').split(':');
  const user = (userRaw || '').trim();
  if (!user) return [];
  const device = devRaw !== undefined && devRaw !== '' && /^\d+$/.test(devRaw) ? Number(devRaw) : 0;

  let signalUser = user;
  if (server === 'lid') {
    signalUser = `${user}_1`;
  } else if (server === 'hosted') {
    signalUser = `${user}_128`;
  } else if (server === 'hosted.lid') {
    signalUser = `${user}_129`;
  }

  const keys = new Set<string>();
  keys.add(`${signalUser}.${device}`);
  return Array.from(keys);
}

/**
 * Extracts all unique peer JIDs (sender PN, sender LID, alt JIDs) from a failed `CIPHERTEXT`
 * message stub while excluding group/newsletter/broadcast container JIDs so only the broken
 * peer Signal ratchet is cleared.
 */
export function extractDecryptionFailurePeerJids(msg: any): {
  peerJids: string[];
  groupJid: string | null;
} {
  const remoteJid = String(msg?.key?.remoteJid || '').trim();
  const isGroup = remoteJid.endsWith('@g.us');
  const candidates = [
    msg?.key?.participant,
    msg?.participant,
    msg?.key?.participantAlt,
    !isGroup ? remoteJid : '',
    !isGroup ? msg?.key?.remoteJidAlt : '',
  ];

  const peerJids = new Set<string>();
  for (const raw of candidates) {
    const jid = String(raw || '').trim();
    if (!jid || !jid.includes('@')) continue;
    const lower = jid.toLowerCase();
    if (
      lower.endsWith('@g.us') ||
      lower.endsWith('@newsletter') ||
      lower.endsWith('@broadcast') ||
      lower === 'status@broadcast'
    ) {
      continue;
    }
    peerJids.add(jid);
  }

  return {
    peerJids: Array.from(peerJids),
    groupJid: isGroup ? remoteJid : null,
  };
}

export interface SignalRecoveryDecision {
  shouldPurgePeerSession: boolean;
  shouldReplenishPreKeys: boolean;
  shouldResetSenderKey: boolean;
  reason: string;
}

/**
 * Bounded per-session + per-peer coordinator that triggers clean Signal ratchet purging
 * and PreKey replenishment with strict cooldowns so Bad MAC / missing-session loops recover
 * in one retry without disk thrashing or infinite retry storms.
 */
export class SignalDecryptionRecovery {
  private readonly peerCooldownUntil = new Map<string, number>();
  private readonly preKeyCooldownUntil = new Map<string, number>();
  private readonly failureHistory = new Map<string, { count: number; firstAt: number }>();
  private readonly maxEntries: number;
  private readonly peerCooldownMs: number;
  private readonly preKeyCooldownMs: number;

  constructor(options?: {
    maxEntries?: number;
    peerCooldownMs?: number;
    preKeyCooldownMs?: number;
  }) {
    this.maxEntries = Math.max(32, Math.floor(options?.maxEntries ?? 400));
    this.peerCooldownMs = Math.max(5_000, Math.floor(options?.peerCooldownMs ?? 45_000));
    this.preKeyCooldownMs = Math.max(10_000, Math.floor(options?.preKeyCooldownMs ?? 60_000));
  }

  public evaluateFailure(params: {
    sessionKey: string;
    peerKey: string;
    errorKind: SignalDecryptionErrorKind | null;
    isGroup?: boolean;
    now?: number;
  }): SignalRecoveryDecision {
    const now = typeof params.now === 'number' && Number.isFinite(params.now) ? params.now : Date.now();
    const kind = params.errorKind;
    if (!kind || kind === 'missing_key' || !params.peerKey) {
      return {
        shouldPurgePeerSession: false,
        shouldReplenishPreKeys: false,
        shouldResetSenderKey: false,
        reason: 'ignored',
      };
    }

    const sessionKey = String(params.sessionKey || 'primary').trim() || 'primary';
    const compositeKey = `${sessionKey}:${params.peerKey}`;

    const prevHist = this.failureHistory.get(compositeKey);
    const nextHist =
      prevHist && now - prevHist.firstAt <= 180_000
        ? { count: prevHist.count + 1, firstAt: prevHist.firstAt }
        : { count: 1, firstAt: now };
    this.failureHistory.set(compositeKey, nextHist);

    let shouldReplenishPreKeys = false;
    if (kind === 'invalid_prekey') {
      const preKeyUntil = this.preKeyCooldownUntil.get(sessionKey) ?? 0;
      if (now >= preKeyUntil) {
        shouldReplenishPreKeys = true;
        this.preKeyCooldownUntil.set(sessionKey, now + this.preKeyCooldownMs);
      }
    }

    const cooldownUntil = this.peerCooldownUntil.get(compositeKey) ?? 0;
    const inCooldown = now < cooldownUntil;
    let shouldPurgePeerSession = false;
    if (!inCooldown) {
      // Purge broken Signal ratchet on explicit MAC mismatch, future counter desync, missing prekey,
      // or no-session errors so the very next retry receipt cleanly re-establishes a fresh pkmsg session.
      shouldPurgePeerSession = true;
      this.peerCooldownUntil.set(compositeKey, now + this.peerCooldownMs);
    }

    const shouldResetSenderKey = Boolean(params.isGroup && shouldPurgePeerSession && (kind === 'bad_mac' || kind === 'no_session' || kind === 'future_counter'));

    if (this.peerCooldownUntil.size > this.maxEntries || this.failureHistory.size > this.maxEntries) {
      this.prune(now);
    }

    return {
      shouldPurgePeerSession,
      shouldReplenishPreKeys,
      shouldResetSenderKey,
      reason: shouldPurgePeerSession
        ? `purge_${kind}_attempt_${nextHist.count}`
        : `cooldown_${kind}_attempt_${nextHist.count}`,
    };
  }

  public prune(now = Date.now()): void {
    for (const [k, until] of this.peerCooldownUntil.entries()) {
      if (now >= until) this.peerCooldownUntil.delete(k);
    }
    for (const [k, until] of this.preKeyCooldownUntil.entries()) {
      if (now >= until) this.preKeyCooldownUntil.delete(k);
    }
    for (const [k, hist] of this.failureHistory.entries()) {
      if (now - hist.firstAt > 180_000) this.failureHistory.delete(k);
    }
    while (this.peerCooldownUntil.size > this.maxEntries) {
      const first = this.peerCooldownUntil.keys().next().value;
      if (first === undefined) break;
      this.peerCooldownUntil.delete(first);
    }
    while (this.failureHistory.size > this.maxEntries) {
      const first = this.failureHistory.keys().next().value;
      if (first === undefined) break;
      this.failureHistory.delete(first);
    }
  }

  public clearSession(sessionKey: string): void {
    const prefix = `${String(sessionKey || 'primary').trim() || 'primary'}:`;
    for (const k of this.peerCooldownUntil.keys()) {
      if (k.startsWith(prefix)) this.peerCooldownUntil.delete(k);
    }
    for (const k of this.failureHistory.keys()) {
      if (k.startsWith(prefix)) this.failureHistory.delete(k);
    }
    this.preKeyCooldownUntil.delete(sessionKey);
  }
}








