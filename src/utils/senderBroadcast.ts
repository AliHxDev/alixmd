import { normalizePhoneNumber, validatePhoneNumber } from './phone.ts';

export interface ValidatedSenderBroadcast {
  valid: true;
  senderPhones: string[];
  targetPhones: string[];
  message: string;
}

export interface InvalidSenderBroadcast {
  valid: false;
  error: string;
}

export type SenderBroadcastValidationResult =
  | ValidatedSenderBroadcast
  | InvalidSenderBroadcast;

export interface BroadcastDeliveryItem {
  senderPhone: string;
  targetPhone: string;
  targetJid: string;
  ok: boolean;
  unblocked?: boolean;
  blockedAfterSend?: boolean;
  chatDeletedAfterSend?: boolean;
  messageId?: string;
  serverName?: string;
  error?: string;
}

export interface SenderBroadcastSummary {
  totalSenders: number;
  totalTargets: number;
  totalAttempted: number;
  sent: number;
  failed: number;
  unblockedCount: number;
  blockedCount: number;
  chatDeletedCount: number;
  results: BroadcastDeliveryItem[];
  errors: string[];
}

export const MAX_SENDER_BROADCAST_MESSAGE_LENGTH = 4096;
export const MAX_SENDER_BROADCAST_SENDERS = 500;
export const MAX_SENDER_BROADCAST_TARGETS = 100;

export function normalizeBroadcastPhone(raw: unknown): string {
  if (typeof raw !== 'string' && typeof raw !== 'number') return '';
  return normalizePhoneNumber(String(raw)).replace(/\D/g, '');
}

export function parseTargetPhoneInput(input: unknown): {
  validTargets: string[];
  invalidTargets: string[];
} {
  const rawTokens: string[] = Array.isArray(input)
    ? input.map((v) => (typeof v === 'string' || typeof v === 'number' ? String(v).trim() : ''))
    : typeof input === 'string' || typeof input === 'number'
    ? String(input)
        .split(/[\n,;]+/)
        .map((s) => s.trim())
    : [];

  const validTargets: string[] = [];
  const invalidTargets: string[] = [];
  const seen = new Set<string>();

  for (const token of rawTokens) {
    if (!token) continue;
    const check = validatePhoneNumber(token);
    if (!check.valid || !check.normalized) {
      invalidTargets.push(token);
      continue;
    }
    if (!seen.has(check.normalized)) {
      seen.add(check.normalized);
      validTargets.push(check.normalized);
    }
  }

  return { validTargets, invalidTargets };
}

export function validateSenderBroadcastRequest(input: {
  senderPhones: unknown;
  targetPhones: unknown;
  message: unknown;
}): SenderBroadcastValidationResult {
  const rawSenders = Array.isArray(input.senderPhones) ? input.senderPhones : [];
  if (rawSenders.length === 0) {
    return {
      valid: false,
      error: 'Select at least one connected user above to send the message from.',
    };
  }

  const senderPhones: string[] = [];
  const seenSenders = new Set<string>();
  for (const raw of rawSenders) {
    const token = typeof raw === 'string' || typeof raw === 'number' ? String(raw).trim() : '';
    if (!token) continue;
    const check = validatePhoneNumber(token);
    let clean = check.valid && check.normalized ? check.normalized : '';
    if (!clean) {
      const fallback = normalizeBroadcastPhone(token);
      if (/^[1-9]\d{6,15}$/.test(fallback)) {
        clean = fallback;
      }
    }
    if (!clean) continue;
    if (!seenSenders.has(clean)) {
      seenSenders.add(clean);
      senderPhones.push(clean);
    }
  }

  if (senderPhones.length === 0) {
    return {
      valid: false,
      error: 'No valid connected sender number was selected.',
    };
  }

  if (senderPhones.length > MAX_SENDER_BROADCAST_SENDERS) {
    return {
      valid: false,
      error: `Too many sender sessions selected (${senderPhones.length}). Maximum allowed is ${MAX_SENDER_BROADCAST_SENDERS}.`,
    };
  }

  const parsedTargets = parseTargetPhoneInput(input.targetPhones);
  if (parsedTargets.invalidTargets.length > 0 && parsedTargets.validTargets.length === 0) {
    const firstBad = parsedTargets.invalidTargets[0];
    const detail = validatePhoneNumber(firstBad).error || 'Invalid target phone number.';
    return {
      valid: false,
      error: detail,
    };
  }
  if (parsedTargets.invalidTargets.length > 0) {
    return {
      valid: false,
      error: `Invalid target number: ${parsedTargets.invalidTargets[0]}. Include full country code without leading 0.`,
    };
  }
  if (parsedTargets.validTargets.length === 0) {
    return {
      valid: false,
      error: 'Enter a target WhatsApp phone number to send the message to.',
    };
  }
  if (parsedTargets.validTargets.length > MAX_SENDER_BROADCAST_TARGETS) {
    return {
      valid: false,
      error: `Too many target numbers entered (${parsedTargets.validTargets.length}). Maximum allowed per send is ${MAX_SENDER_BROADCAST_TARGETS}.`,
    };
  }

  const rawMessage = typeof input.message === 'string' ? input.message : '';
  const trimmedMessage = rawMessage.trim();
  if (!trimmedMessage) {
    return {
      valid: false,
      error: 'Message text cannot be empty.',
    };
  }
  if (trimmedMessage.length > MAX_SENDER_BROADCAST_MESSAGE_LENGTH) {
    return {
      valid: false,
      error: `Message exceeds the ${MAX_SENDER_BROADCAST_MESSAGE_LENGTH} character limit.`,
    };
  }

  return {
    valid: true,
    senderPhones,
    targetPhones: parsedTargets.validTargets,
    message: trimmedMessage,
  };
}

export function buildSenderBroadcastSummary(params: {
  senderPhones: string[];
  targetPhones: string[];
  deliveries: BroadcastDeliveryItem[];
}): SenderBroadcastSummary {
  let sent = 0;
  let failed = 0;
  let unblockedCount = 0;
  let blockedCount = 0;
  let chatDeletedCount = 0;
  const errors: string[] = [];

  for (const item of params.deliveries) {
    if (item.unblocked) {
      unblockedCount += 1;
    }
    if (item.blockedAfterSend) {
      blockedCount += 1;
    }
    if (item.chatDeletedAfterSend) {
      chatDeletedCount += 1;
    }
    if (item.ok) {
      sent += 1;
    } else {
      failed += 1;
      if (errors.length < 15) {
        errors.push(`+${item.senderPhone} → +${item.targetPhone}: ${item.error || 'Send failed'}`);
      }
    }
  }

  return {
    totalSenders: params.senderPhones.length,
    totalTargets: params.targetPhones.length,
    totalAttempted: params.deliveries.length,
    sent,
    failed,
    unblockedCount,
    blockedCount,
    chatDeletedCount,
    results: params.deliveries,
    errors,
  };
}

export function normalizeBaileysTimestampSec(rawTimestamp: unknown, fallbackNowMs = Date.now()): number {
  let val = 0;
  if (typeof rawTimestamp === 'number') {
    val = rawTimestamp;
  } else if (typeof rawTimestamp === 'string') {
    val = Number(rawTimestamp);
  } else if (rawTimestamp && typeof rawTimestamp === 'object') {
    const obj = rawTimestamp as { toNumber?: () => number; low?: unknown };
    if (typeof obj.toNumber === 'function') {
      val = Number(obj.toNumber());
    } else if (typeof obj.low === 'number') {
      val = obj.low;
    }
  }
  if (!Number.isFinite(val) || val <= 0) {
    return Math.max(1, Math.floor(fallbackNowMs / 1000));
  }
  return val > 1e12 ? Math.floor(val / 1000) : Math.floor(val);
}

export function buildDeleteChatPayloads(params: {
  sentKeyRemoteJid?: string | null;
  targetJid: string;
  candidateLids?: Array<string | null | undefined>;
  messageId: string;
  fromMe?: boolean;
  messageTimestamp?: unknown;
  fallbackNowMs?: number;
}): Array<{
  chatJid: string;
  mod: {
    delete: true;
    lastMessages: Array<{
      key: { remoteJid: string; fromMe: boolean; id: string };
      messageTimestamp: number;
    }>;
  };
}> {
  const timestampSec = normalizeBaileysTimestampSec(params.messageTimestamp, params.fallbackNowMs);
  const msgId = String(params.messageId || '').trim() || `del_${timestampSec}`;
  const fromMe = typeof params.fromMe === 'boolean' ? params.fromMe : true;

  const stripDevice = (rawJid: string): string => {
    const trimmed = rawJid.trim();
    const atIdx = trimmed.indexOf('@');
    if (atIdx === -1) return trimmed;
    const user = trimmed.slice(0, atIdx).split(':')[0];
    const domain = trimmed.slice(atIdx + 1);
    return user && domain ? `${user}@${domain}` : trimmed;
  };

  const orderedJids: string[] = [];
  const seen = new Set<string>();
  const pushJid = (raw?: string | null) => {
    const clean = stripDevice(String(raw || ''));
    if (!clean || !clean.includes('@')) return;
    const lower = clean.toLowerCase();
    if (!seen.has(lower)) {
      seen.add(lower);
      orderedJids.push(clean);
    }
  };

  pushJid(params.sentKeyRemoteJid);
  pushJid(params.targetJid);
  for (const lid of params.candidateLids || []) {
    pushJid(lid);
  }

  return orderedJids.map((chatJid) => ({
    chatJid,
    mod: {
      delete: true,
      lastMessages: [
        {
          key: {
            remoteJid: chatJid,
            fromMe,
            id: msgId,
          },
          messageTimestamp: timestampSec,
        },
      ],
    },
  }));
}

function parseJidIdentity(raw: string): {
  bareJid: string;
  user: string;
  domain: string;
  isLid: boolean;
  isPn: boolean;
} {
  const lower = String(raw || '').trim().toLowerCase();
  const atIdx = lower.indexOf('@');
  if (atIdx === -1) {
    const user = lower.split(':')[0];
    return { bareJid: user, user, domain: '', isLid: false, isPn: true };
  }
  const userWithDevice = lower.slice(0, atIdx);
  const domain = lower.slice(atIdx + 1);
  const user = userWithDevice.split(':')[0];
  const bareJid = `${user}@${domain}`;
  const isLid = domain === 'lid' || domain === 'hosted.lid';
  const isPn = domain === 's.whatsapp.net' || domain === 'c.us' || domain === 'hosted';
  return { bareJid, user, domain, isLid, isPn };
}

/**
 * Checks whether a target phone number or candidate JID/LID exists in a sender's
 * WhatsApp blocklist, returning the exact blocked JID string so it can be unblocked first.
 */
export function findBlockedTargetJid(
  blocklist: unknown,
  targetPhone: string,
  candidateJids: Array<string | null | undefined> = [],
  blocklistAliases?: Record<string, Array<string | null | undefined>>
): string | null {
  if (!Array.isArray(blocklist) || blocklist.length === 0) return null;

  const candidateBareJids = new Set<string>();
  const candidateLidUsers = new Set<string>();
  const candidatePhoneDigits = new Set<string>();

  const cleanTargetDigits = normalizeBroadcastPhone(targetPhone);
  const rawTargetDigits = String(targetPhone || '').replace(/\D/g, '');
  if (cleanTargetDigits) candidatePhoneDigits.add(cleanTargetDigits);
  if (rawTargetDigits) candidatePhoneDigits.add(rawTargetDigits);

  for (const c of candidateJids) {
    const str = String(c || '').trim();
    if (!str) continue;
    const id = parseJidIdentity(str);
    if (id.bareJid) candidateBareJids.add(id.bareJid);
    if (id.isLid && id.user) {
      candidateLidUsers.add(id.user);
    } else if (id.isPn && id.user) {
      const userDigits = id.user.replace(/\D/g, '');
      if (userDigits) {
        candidatePhoneDigits.add(userDigits);
        const norm = normalizeBroadcastPhone(userDigits);
        if (norm) candidatePhoneDigits.add(norm);
      }
    }
  }

  const matchesCandidate = (rawStr: string): boolean => {
    const id = parseJidIdentity(rawStr);
    if (!id.user) return false;
    if (id.bareJid && candidateBareJids.has(id.bareJid)) {
      return true;
    }
    if (id.isLid) {
      return candidateLidUsers.has(id.user);
    }
    if (id.isPn) {
      const userDigits = id.user.replace(/\D/g, '');
      if (!userDigits) return false;
      if (candidatePhoneDigits.has(userDigits)) return true;
      const norm = normalizeBroadcastPhone(userDigits);
      if (norm && candidatePhoneDigits.has(norm)) return true;
    }
    return false;
  };

  for (const entry of blocklist) {
    const raw = String(entry || '').trim();
    if (!raw) continue;
    if (matchesCandidate(raw)) {
      return raw;
    }
    const aliases = blocklistAliases?.[raw];
    if (Array.isArray(aliases)) {
      for (const alias of aliases) {
        const aliasStr = String(alias || '').trim();
        if (aliasStr && matchesCandidate(aliasStr)) {
          return raw;
        }
      }
    }
  }

  return null;
}

/**
 * Collects unique, authorized worker URLs excluding self-origin aliases,
 * prioritizing workers that are known/hinted to host the requested senders.
 * Prevents SSRF by only allowing preferred URLs that exist in `authorizedWorkerUrls`.
 */
export function collectAuthorizedCandidateWorkerUrls(params: {
  authorizedWorkerUrls: string[];
  preferredUrls?: Array<string | null | undefined>;
  selfAliases?: Array<string | null | undefined>;
}): string[] {
  const norm = (raw?: string | null): string => {
    const trimmed = String(raw || '').trim().replace(/\/+$/, '');
    if (!trimmed || !/^https?:\/\//i.test(trimmed)) return '';
    return trimmed;
  };

  const selfSet = new Set<string>();
  for (const s of params.selfAliases || []) {
    const clean = norm(s).toLowerCase();
    if (clean) selfSet.add(clean);
  }

  const authorizedByKey = new Map<string, string>();
  for (const raw of params.authorizedWorkerUrls || []) {
    const clean = norm(raw);
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (selfSet.has(key)) continue;
    if (!authorizedByKey.has(key)) {
      authorizedByKey.set(key, clean);
    }
  }

  const ordered: string[] = [];
  const addedKeys = new Set<string>();

  for (const pref of params.preferredUrls || []) {
    const clean = norm(pref);
    if (!clean) continue;
    const key = clean.toLowerCase();
    const matched = authorizedByKey.get(key);
    if (matched && !addedKeys.has(key)) {
      addedKeys.add(key);
      ordered.push(matched);
    }
  }

  for (const [key, clean] of authorizedByKey.entries()) {
    if (!addedKeys.has(key)) {
      addedKeys.add(key);
      ordered.push(clean);
    }
  }

  return ordered;
}
