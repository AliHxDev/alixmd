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
