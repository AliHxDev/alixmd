import { normalizePhoneNumber, validatePhoneNumber } from './phone.ts';

export interface SenderSessionCandidate {
  id?: string;
  phoneNumber: string;
  connectionStatus?: string;
  displayName?: string | null;
  serverId?: string;
  serverName?: string;
  workerUrl?: string | null;
  isPrimary?: boolean;
}

export interface ValidatedSenderBroadcast {
  valid: true;
  senderPhone: string;
  recipients: string[];
  invalidRecipients: string[];
  message: string;
}

export interface InvalidSenderBroadcast {
  valid: false;
  error: string;
}

export type SenderBroadcastValidationResult =
  | ValidatedSenderBroadcast
  | InvalidSenderBroadcast;

export interface SenderMatchResult {
  normalizedSender: string;
  isValidFormat: boolean;
  matchStatus: 'empty' | 'invalid' | 'online' | 'standby' | 'not_found';
  session: SenderSessionCandidate | null;
}

export interface BroadcastRecipientDelivery {
  phone: string;
  jid: string;
  ok: boolean;
  messageId?: string;
  error?: string;
}

export interface SenderBroadcastSummary {
  senderPhone: string;
  total: number;
  sent: number;
  failed: number;
  results: BroadcastRecipientDelivery[];
  errors: string[];
}

export const MAX_SENDER_BROADCAST_MESSAGE_LENGTH = 4096;
export const MAX_SENDER_BROADCAST_RECIPIENTS = 500;

export function normalizeBroadcastPhone(raw: unknown): string {
  if (typeof raw !== 'string' && typeof raw !== 'number') return '';
  return normalizePhoneNumber(String(raw)).replace(/\D/g, '');
}

export function validateSenderBroadcastRequest(input: {
  senderPhone: unknown;
  recipients: unknown;
  message: unknown;
}): SenderBroadcastValidationResult {
  const rawSender = typeof input.senderPhone === 'string' || typeof input.senderPhone === 'number'
    ? String(input.senderPhone)
    : '';
  const senderCheck = validatePhoneNumber(rawSender);
  if (!senderCheck.valid || !senderCheck.normalized) {
    return {
      valid: false,
      error: senderCheck.error || 'Please enter a valid sender WhatsApp number with country code.',
    };
  }

  const rawList = Array.isArray(input.recipients) ? input.recipients : [];
  if (rawList.length === 0) {
    return {
      valid: false,
      error: 'Select at least one connected user number to receive the broadcast.',
    };
  }

  const uniqueValid: string[] = [];
  const seen = new Set<string>();
  const invalidRecipients: string[] = [];

  for (const item of rawList) {
    const rawItem = typeof item === 'string' || typeof item === 'number' ? String(item).trim() : '';
    if (!rawItem) continue;
    const check = validatePhoneNumber(rawItem);
    if (!check.valid || !check.normalized) {
      invalidRecipients.push(rawItem);
      continue;
    }
    if (!seen.has(check.normalized)) {
      seen.add(check.normalized);
      uniqueValid.push(check.normalized);
    }
  }

  if (uniqueValid.length === 0) {
    return {
      valid: false,
      error: 'No valid recipient phone numbers were selected.',
    };
  }

  if (uniqueValid.length > MAX_SENDER_BROADCAST_RECIPIENTS) {
    return {
      valid: false,
      error: `Too many recipients selected (${uniqueValid.length}). Maximum allowed per broadcast is ${MAX_SENDER_BROADCAST_RECIPIENTS}.`,
    };
  }

  const rawMessage = typeof input.message === 'string' ? input.message : '';
  const trimmedMessage = rawMessage.trim();
  if (!trimmedMessage) {
    return {
      valid: false,
      error: 'Broadcast message text cannot be empty.',
    };
  }

  if (trimmedMessage.length > MAX_SENDER_BROADCAST_MESSAGE_LENGTH) {
    return {
      valid: false,
      error: `Broadcast message exceeds the ${MAX_SENDER_BROADCAST_MESSAGE_LENGTH} character limit.`,
    };
  }

  return {
    valid: true,
    senderPhone: senderCheck.normalized,
    recipients: uniqueValid,
    invalidRecipients,
    message: trimmedMessage,
  };
}

export function findSenderSessionMatch(
  rawSenderPhone: string,
  sessions: SenderSessionCandidate[]
): SenderMatchResult {
  const trimmed = String(rawSenderPhone || '').trim();
  if (!trimmed) {
    return {
      normalizedSender: '',
      isValidFormat: false,
      matchStatus: 'empty',
      session: null,
    };
  }

  const check = validatePhoneNumber(trimmed);
  const normalizedSender = check.normalized || normalizeBroadcastPhone(trimmed);
  if (!check.valid || !normalizedSender) {
    return {
      normalizedSender,
      isValidFormat: false,
      matchStatus: 'invalid',
      session: null,
    };
  }

  const matching = sessions.filter(
    (s) => normalizeBroadcastPhone(s.phoneNumber) === normalizedSender
  );

  if (matching.length === 0) {
    return {
      normalizedSender,
      isValidFormat: true,
      matchStatus: 'not_found',
      session: null,
    };
  }

  const onlineMatch = matching.find((s) => s.connectionStatus === 'open');
  if (onlineMatch) {
    return {
      normalizedSender,
      isValidFormat: true,
      matchStatus: 'online',
      session: onlineMatch,
    };
  }

  return {
    normalizedSender,
    isValidFormat: true,
    matchStatus: 'standby',
    session: matching[0],
  };
}

export function buildSenderBroadcastSummary(params: {
  senderPhone: string;
  results: BroadcastRecipientDelivery[];
}): SenderBroadcastSummary {
  let sent = 0;
  let failed = 0;
  const errors: string[] = [];

  for (const r of params.results) {
    if (r.ok) {
      sent += 1;
    } else {
      failed += 1;
      if (errors.length < 10) {
        errors.push(`+${r.phone}: ${r.error || 'Delivery failed'}`);
      }
    }
  }

  return {
    senderPhone: params.senderPhone,
    total: params.results.length,
    sent,
    failed,
    results: params.results,
    errors,
  };
}
