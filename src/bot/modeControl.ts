/**
 * Pure Public / Private bot access-control logic and .mode / .private / .public parser.
 *
 * Rules:
 * - Public Mode (default on every new connection):
 *   Any user messaging the connected user in DM or in any group can run bot commands.
 * - Private Mode:
 *   Commands from other users (in DM or groups) are completely ignored, while the
 *   connected user (session owner) can still run commands in ANY chat or group.
 */

export type BotAccessMode = 'public' | 'private';

export interface CommandAccessInput {
  mode: BotAccessMode;
  fromMe: boolean;
  remoteJid: string;
  senderJid?: string | null;
  participant?: string | null;
  participantAlt?: string | null;
  remoteJidAlt?: string | null;
  sessionPhone?: string | null;
  sessionLid?: string | null;
}

export interface ParsedModeCommand {
  matched: boolean;
  action: 'none' | 'status' | 'set' | 'invalid';
  targetMode?: BotAccessMode;
  invalidArg?: string;
}

function extractNumericId(jidOrPhone: string | null | undefined): string {
  if (!jidOrPhone) return '';
  return String(jidOrPhone)
    .trim()
    .split('@')[0]
    .split(':')[0]
    .replace(/\D/g, '');
}

export function normalizeBotMode(raw: string | boolean | null | undefined): BotAccessMode {
  if (typeof raw === 'boolean') {
    return raw ? 'private' : 'public';
  }
  const clean = String(raw || '').trim().toLowerCase();
  if (clean === 'private' || clean === 'priv' || clean === 'self' || clean === 'true' || clean === '1') {
    return 'private';
  }
  return 'public';
}

/**
 * Determines whether the incoming WhatsApp message was sent by the connected user
 * (the owner of this specific WhatsApp session).
 */
export function isConnectedSessionOwner(input: Omit<CommandAccessInput, 'mode'>): boolean {
  if (input.fromMe) {
    return true;
  }

  const sessionPhone = extractNumericId(input.sessionPhone);
  const sessionLid = extractNumericId(input.sessionLid);
  if (!sessionPhone && !sessionLid) {
    return false;
  }

  const matchesSession = (jid: string | null | undefined): boolean => {
    if (!jid) return false;
    const num = extractNumericId(jid);
    if (!num) return false;
    const isLid = String(jid).toLowerCase().includes('@lid');
    if (isLid) {
      return Boolean(sessionLid && num === sessionLid);
    }
    return Boolean(sessionPhone && num === sessionPhone);
  };

  const isGroup = Boolean(input.remoteJid && input.remoteJid.endsWith('@g.us'));
  if (isGroup) {
    return (
      matchesSession(input.participantAlt) ||
      matchesSession(input.participant) ||
      matchesSession(input.senderJid)
    );
  }

  // In a direct chat (DM), only match if the chat itself is the connected user's own self-chat.
  // Never rely solely on senderJid when it could differ from remoteJid, though remoteJid is the peer.
  return matchesSession(input.remoteJidAlt) || matchesSession(input.remoteJid);
}

export interface LiveSessionIdentity {
  sessionKey: string;
  phone?: string | null;
  lid?: string | null;
}

export interface MultiSessionRoutingInput extends CommandAccessInput {
  currentSessionKey?: string | null;
  liveSessions?: LiveSessionIdentity[];
}

export type MultiSessionRoutingReason =
  | 'owner_self_session'
  | 'yield_to_sender_live_session'
  | 'blocked_by_private_mode'
  | 'public_third_party_allowed';

export interface MultiSessionRoutingDecision {
  shouldHandle: boolean;
  isOwner: boolean;
  reason: MultiSessionRoutingReason;
  matchedOtherSessionKey?: string;
}

/**
 * Returns true if the bot should execute commands for this message under the active mode.
 */
export function shouldExecuteIncomingCommand(input: CommandAccessInput): boolean {
  if (input.mode === 'public') {
    return true;
  }
  return isConnectedSessionOwner(input);
}

/**
 * Builds a per-session claim key for Public-mode command deduplication so a single
 * connected socket never executes the same msgId twice while two distinct connected
 * Public sessions each run the command independently.
 */
export function buildPublicCommandClaimKey(
  sessionKey: string | null | undefined,
  msgId: string | null | undefined
): string {
  const cleanId = String(msgId || '').trim();
  if (!cleanId) return '';
  const cleanSession = String(sessionKey || 'primary').trim() || 'primary';
  return `${cleanSession}:${cleanId}`;
}

/**
 * Deterministic multi-session routing when multiple WhatsApp accounts are connected
 * to the same bot server and chat with each other (in DM or shared groups).
 *
 * Rules:
 * 1. If the message was sent by THIS session's own connected user (owner), THIS session
 *    ALWAYS handles it (in both Public and Private mode) using this user's own prefix & settings.
 * 2. If the message was sent by ANOTHER user who ALSO has a live connected session on this
 *    server, THIS session MUST YIELD (ignore) so the sender's own session handles it cleanly
 *    without confusion, double replies, or Private-mode interference.
 * 3. If the sender is a third-party user (not connected to this server):
 *    - Private mode -> ignore.
 *    - Public mode -> allowed (caller deduplicates shared-group public replies after this check).
 */
export function resolveMultiSessionCommandOwnership(
  input: MultiSessionRoutingInput
): MultiSessionRoutingDecision {
  if (isConnectedSessionOwner(input)) {
    return {
      shouldHandle: true,
      isOwner: true,
      reason: 'owner_self_session',
    };
  }

  const liveSessions = Array.isArray(input.liveSessions) ? input.liveSessions : [];
  if (liveSessions.length > 0) {
    const currentKey = String(input.currentSessionKey || '').trim();
    const currentPhone = extractNumericId(input.sessionPhone);
    const currentLid = extractNumericId(input.sessionLid);

    const isGroup = Boolean(input.remoteJid && input.remoteJid.endsWith('@g.us'));
    const senderCandidates = isGroup
      ? [input.participantAlt, input.participant, input.senderJid]
      : [input.remoteJidAlt, input.remoteJid, input.senderJid];

    for (const candidate of senderCandidates) {
      if (!candidate) continue;
      const candNum = extractNumericId(candidate);
      if (!candNum) continue;
      const isLid = String(candidate).toLowerCase().includes('@lid');

      for (const other of liveSessions) {
        if (!other) continue;
        const otherKey = String(other.sessionKey || '').trim();
        const otherPhone = extractNumericId(other.phone);
        const otherLid = extractNumericId(other.lid);

        // Never yield to our own session
        if (
          (currentKey && otherKey && currentKey === otherKey) ||
          (currentPhone && otherPhone && currentPhone === otherPhone) ||
          (currentLid && otherLid && currentLid === otherLid)
        ) {
          continue;
        }

        const matched = isLid
          ? Boolean(otherLid && candNum === otherLid)
          : Boolean(otherPhone && candNum === otherPhone);

        if (matched) {
          return {
            shouldHandle: false,
            isOwner: false,
            reason: 'yield_to_sender_live_session',
            matchedOtherSessionKey: otherKey || otherPhone || otherLid,
          };
        }
      }
    }
  }

  if (input.mode === 'private') {
    return {
      shouldHandle: false,
      isOwner: false,
      reason: 'blocked_by_private_mode',
    };
  }

  return {
    shouldHandle: true,
    isOwner: false,
    reason: 'public_third_party_allowed',
  };
}

/**
 * Parses `.mode`, `.mode private`, `.mode public`, `.private`, `.public`, `.self`, etc.
 */
export function parseModeCommand(
  rawText: string | null | undefined,
  configuredPrefix: string = '.'
): ParsedModeCommand {
  if (!rawText || typeof rawText !== 'string') {
    return { matched: false, action: 'none' };
  }

  const prefix = (configuredPrefix || '.').toLowerCase();
  const normalized =
    prefix === '.'
      ? rawText.trim().replace(/^[\u06d4\u3002\uff0e]/, '.')
      : rawText.trim();
  const lower = normalized.toLowerCase();

  if (!lower.startsWith(prefix)) {
    return { matched: false, action: 'none' };
  }
  const body = normalized.slice(prefix.length).trim();

  if (!body) {
    return { matched: false, action: 'none' };
  }

  const parts = body.split(/\s+/).filter(Boolean);
  const cmd = parts[0].toLowerCase();
  const arg = (parts[1] || '').toLowerCase();

  if (cmd === 'private' || cmd === 'privatemode' || cmd === 'self' || cmd === 'selfmode') {
    return { matched: true, action: 'set', targetMode: 'private' };
  }

  if (cmd === 'public' || cmd === 'publicmode') {
    return { matched: true, action: 'set', targetMode: 'public' };
  }

  if (cmd === 'mode' || cmd === 'botmode') {
    if (!arg) {
      return { matched: true, action: 'status' };
    }
    if (arg === 'private' || arg === 'priv' || arg === 'self' || arg === 'off') {
      return { matched: true, action: 'set', targetMode: 'private' };
    }
    if (arg === 'public' || arg === 'pub' || arg === 'all' || arg === 'on') {
      return { matched: true, action: 'set', targetMode: 'public' };
    }
    return { matched: true, action: 'invalid', invalidArg: parts[1] };
  }

  return { matched: false, action: 'none' };
}

export function formatModeStatusMessage(
  currentMode: BotAccessMode,
  prefix: string = '.',
  botName: string = 'MR ALI MD'
): string {
  const isPrivate = currentMode === 'private';
  const badge = isPrivate ? '🔒 *PRIVATE*' : '🌐 *PUBLIC*';
  const desc = isPrivate
    ? 'Only the connected user can run commands (in any DM or group). Other users are ignored.'
    : 'Everyone can run commands in your DM and groups.';

  return `╭━━━〔 ⚙️ *${botName.toUpperCase()} MODE* 〕━━━┈⊷
┃ 📡 *Current Mode:* ${badge}
┃ 📝 *Access:* ${desc}
╰━━━━━━━━━━━━━━━━━━┈⊷

📌 *Switch Mode:*
• *${prefix}private* or *${prefix}mode private* — Private mode (only you)
• *${prefix}public* or *${prefix}mode public* — Public mode (everyone)`;
}

export function formatModeChangedMessage(
  newMode: BotAccessMode,
  alreadyActive: boolean,
  prefix: string = '.',
  botName: string = 'MR ALI MD'
): string {
  if (newMode === 'private') {
    const headline = alreadyActive
      ? '🔒 Bot is already in *PRIVATE* mode.'
      : '🔒 Bot switched to *PRIVATE* mode!';
    return `╭━━━〔 🔒 *${botName.toUpperCase()} — PRIVATE* 〕━━━┈⊷
┃ ${headline}
┃ ✅ *You (Connected User):* Commands work in every DM & group
┃ 🚫 *Other Users:* All commands are ignored
╰━━━━━━━━━━━━━━━━━━┈⊷

💡 Switch back anytime with *${prefix}public*`;
  }

  const headline = alreadyActive
    ? '🌐 Bot is already in *PUBLIC* mode.'
    : '🌐 Bot switched to *PUBLIC* mode!';
  return `╭━━━〔 🌐 *${botName.toUpperCase()} — PUBLIC* 〕━━━┈⊷
┃ ${headline}
┃ ✅ *Everyone:* Can run bot commands in your DM & groups
┃ 🛡️ *Mode Control:* Only you can switch Private/Public
╰━━━━━━━━━━━━━━━━━━┈⊷

💡 Switch to private anytime with *${prefix}private*`;
}
