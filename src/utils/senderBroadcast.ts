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
  const errors: string[] = [];

  for (const item of params.deliveries) {
    if (item.unblocked) {
      unblockedCount += 1;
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
    results: params.deliveries,
    errors,
  };
}

/**
 * Checks whether a target phone number or candidate JID/LID exists in a sender's
 * WhatsApp blocklist, returning the exact blocked JID string so it can be unblocked first.
 */
export function findBlockedTargetJid(
  blocklist: unknown,
  targetPhone: string,
  candidateJids: Array<string | null | undefined> = []
): string | null {
  if (!Array.isArray(blocklist) || blocklist.length === 0) return null;

  const cleanTargetDigits = normalizeBroadcastPhone(targetPhone);
  const rawTargetDigits = String(targetPhone || '').replace(/\D/g, '');
  const candidateLowerSet = new Set<string>();
  const candidateDigitSet = new Set<string>();

  if (cleanTargetDigits) candidateDigitSet.add(cleanTargetDigits);
  if (rawTargetDigits) candidateDigitSet.add(rawTargetDigits);

  for (const c of candidateJids) {
    const str = String(c || '').trim();
    if (!str) continue;
    candidateLowerSet.add(str.toLowerCase());
    const userPart = str.split(':')[0].split('@')[0].replace(/\D/g, '');
    if (userPart) {
      candidateDigitSet.add(userPart);
      const norm = normalizeBroadcastPhone(userPart);
      if (norm) candidateDigitSet.add(norm);
    }
  }

  for (const entry of blocklist) {
    const raw = String(entry || '').trim();
    if (!raw) continue;
    if (candidateLowerSet.has(raw.toLowerCase())) {
      return raw;
    }
    const entryDigits = raw.split(':')[0].split('@')[0].replace(/\D/g, '');
    if (!entryDigits) continue;
    const entryNorm = normalizeBroadcastPhone(entryDigits);
    if (candidateDigitSet.has(entryDigits) || (entryNorm && candidateDigitSet.has(entryNorm))) {
      return raw;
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
