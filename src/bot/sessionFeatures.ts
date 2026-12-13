/**
 * Pure per-session feature configuration, command parser, and group link detector.
 *
 * Covers:
 * 1. Auto Status Viewer + Auto Status Like + Status Saver (.autostatus, .autoview, .autolike, .ss, .save)
 * 2. Anti-Delete Messages (.antidelete on/off/dm/chat)
 * 3. Anti-Call Protection (.anticall on/off/warn/block)
 * 4. Always Online / Auto Typing / Auto Recording (.alwaysonline, .autotyping, .autorecord)
 * 5. Enhanced Anti-Link URL detection for groups
 * 6. Per-User Custom Prefix & Bot Branding (.setprefix, .setbotname, .setownername, .mybot)
 * 7. Auto TikTok HD No-Watermark (.autotiktok on/off/dm/group/all)
 * 8. Auto Instagram / Facebook / YouTube Reels & Shorts Downloader (.autodl on/off/dm/group/all)
 * 9. Anti-ViewOnce Auto-Saver (.autovv on/off/dm/chat)
 * 10. Auto-Read Blue Tick & Auto-React Emoji (.autoread on/off, .autoreact on/off/random/<emoji>)
 * 11. Anti-Edit Message Logger (.antiedit on/off/dm/chat)
 * 12. AFK / Auto-Busy Mode (.afk <reason> / .afk off)
 * 13. VIP Group Mute/Schedule (.gctime close 23:00 open 07:00 / .gctime close 30m / .gctime off)
 */

export interface AutoReplyRule {
  trigger: string;
  response: string;
  matchMode?: 'contains' | 'exact';
}

export interface SessionFeaturePrefs {
  autoStatusView: boolean;
  autoStatusReact: boolean;
  autoStatusEmoji: string;
  autoStatusReply: boolean;
  autoStatusReplyText: string;
  autoStatusSave: boolean;
  autoReply: boolean;
  autoReplyScope: 'all' | 'dm' | 'group';
  autoReplyMatchMode: 'contains' | 'exact';
  autoReplyRules: AutoReplyRule[];
  antiDelete: boolean;
  antiDeleteTarget: 'dm' | 'chat';
  antiCall: boolean;
  antiCallAction: 'reject' | 'block';
  antiBug: boolean;
  antiBugAction: 'delete' | 'warn' | 'kick' | 'block';
  antiBugScope: 'all' | 'dm' | 'group';
  alwaysOnline: boolean;
  autoTyping: boolean;
  autoRecord: boolean;
  autoTiktok: boolean;
  autoTiktokScope: 'all' | 'dm' | 'group';
  autoDl: boolean;
  autoDlScope: 'all' | 'dm' | 'group';
  autoVv: boolean;
  autoVvTarget: 'dm' | 'chat';
  vvReactEnabled: boolean;
  vvReactEmojis: string[];
  autoRead: boolean;
  autoReact: boolean;
  autoReactMode: 'random' | 'fixed';
  autoReactEmoji: string;
  autoReactScope: 'all' | 'dm' | 'group';
  autoReactTarget: 'all' | 'bot';
  antiEdit: boolean;
  antiEditTarget: 'dm' | 'chat' | 'both';
  afkEnabled: boolean;
  afkReason: string;
  afkSince: number;
  customPrefix: string;
  customBotName: string;
  customOwnerName: string;
}

export const DEFAULT_AFK_REASON =
  'I am currently busy / away from WhatsApp. I will reply as soon as I am back!';

export const AUTO_REACT_RANDOM_EMOJIS = [
  // Hearts & Love
  '❤️', '🧡', '💛', '💚', '💙', '💜', '🖤', '🤍', '🤎', '💖', '💗', '💓', '💞', '💕', '💘', '💝', '❤️‍🔥',
  // Cool, VIP & Vibes
  '🔥', '⚡', '✨', '👑', '💎', '🚀', '💯', '🌟', '⭐', '💫', '🎯', '🏆', '🥇', '🎖️', '🎉', '🎊', '🎈', '🪩',
  // Expressions & Faces
  '😍', '🥰', '🤩', '😎', '🥳', '😂', '🤣', '😊', '😁', '😉', '😇', '🤗', '🫶', '🥹', '😜', '🤪', '🤫', '🫡', '🤯', '😱',
  // Gestures & Support
  '👍', '👌', '✌️', '🤞', '🤟', '🤘', '🤙', '👏', '🙌', '🙏', '💪', '🤝',
  // Nature, Sparkle & Energy
  '🌹', '🌸', '🌺', '🌻', '🦋', '🍀', '🌙', '🌈', '🌊', '💥', '🎵', '🎶', '✅',
];

export const DEFAULT_STATUS_REPLY_TEXT = 'Nice status! 🔥';

export const DEFAULT_VV_REACT_EMOJIS = [
  '👀',
  '🔥',
  '❤️',
  '😍',
  '😈',
  '🔓',
  '📥',
  '⚡',
  '🤫',
  '💯',
];

export const DEFAULT_SESSION_FEATURE_PREFS: SessionFeaturePrefs = {
  autoStatusView: false,
  autoStatusReact: false,
  autoStatusEmoji: '💚',
  autoStatusReply: false,
  autoStatusReplyText: DEFAULT_STATUS_REPLY_TEXT,
  autoStatusSave: false,
  autoReply: false,
  autoReplyScope: 'all',
  autoReplyMatchMode: 'contains',
  autoReplyRules: [],
  antiDelete: true,
  antiDeleteTarget: 'dm',
  antiCall: false,
  antiCallAction: 'reject',
  antiBug: false,
  antiBugAction: 'warn',
  antiBugScope: 'all',
  alwaysOnline: false,
  autoTyping: false,
  autoRecord: false,
  autoTiktok: true,
  autoTiktokScope: 'all',
  autoDl: true,
  autoDlScope: 'all',
  autoVv: false,
  autoVvTarget: 'dm',
  vvReactEnabled: true,
  vvReactEmojis: [...DEFAULT_VV_REACT_EMOJIS],
  autoRead: false,
  autoReact: false,
  autoReactMode: 'random',
  autoReactEmoji: '❤️',
  autoReactScope: 'all',
  autoReactTarget: 'all',
  antiEdit: true,
  antiEditTarget: 'dm',
  afkEnabled: false,
  afkReason: DEFAULT_AFK_REASON,
  afkSince: 0,
  customPrefix: '',
  customBotName: '',
  customOwnerName: '',
};

export function normalizeSessionFeaturePrefs(
  raw?: Partial<SessionFeaturePrefs> | Record<string, any> | null
): SessionFeaturePrefs {
  const src = raw && typeof raw === 'object' ? raw : {};
  const emoji =
    typeof src.autoStatusEmoji === 'string' && src.autoStatusEmoji.trim()
      ? Array.from(src.autoStatusEmoji.trim()).slice(0, 4).join('')
      : DEFAULT_SESSION_FEATURE_PREFS.autoStatusEmoji;

  const reactEmoji =
    typeof src.autoReactEmoji === 'string' && src.autoReactEmoji.trim()
      ? Array.from(src.autoReactEmoji.trim()).slice(0, 4).join('')
      : DEFAULT_SESSION_FEATURE_PREFS.autoReactEmoji;

  const ttScope =
    src.autoTiktokScope === 'dm' || src.autoTiktokScope === 'group'
      ? src.autoTiktokScope
      : 'all';

  const dlScope =
    src.autoDlScope === 'dm' || src.autoDlScope === 'group'
      ? src.autoDlScope
      : 'all';

  const afkReasonClean =
    typeof src.afkReason === 'string' && src.afkReason.trim()
      ? src.afkReason.trim().slice(0, 220)
      : DEFAULT_AFK_REASON;

  const reactScope =
    src.autoReactScope === 'dm' || src.autoReactScope === 'group'
      ? src.autoReactScope
      : 'all';

  const reactTarget = src.autoReactTarget === 'bot' ? 'bot' : 'all';

  const statusReplyTextClean =
    typeof src.autoStatusReplyText === 'string' && src.autoStatusReplyText.trim()
      ? src.autoStatusReplyText.trim().slice(0, 280)
      : DEFAULT_STATUS_REPLY_TEXT;

  const autoReplyScope =
    src.autoReplyScope === 'dm' || src.autoReplyScope === 'group'
      ? src.autoReplyScope
      : 'all';

  const autoReplyMatchMode = src.autoReplyMatchMode === 'exact' ? 'exact' : 'contains';

  const autoReplyRules: AutoReplyRule[] = [];
  if (Array.isArray(src.autoReplyRules)) {
    const seenTriggers = new Set<string>();
    // Iterate in reverse so duplicate triggers keep the newest definition, then restore order
    for (let i = src.autoReplyRules.length - 1; i >= 0; i--) {
      const item = src.autoReplyRules[i];
      if (!item || typeof item !== 'object') continue;
      const trigger = typeof item.trigger === 'string' ? item.trigger.trim().slice(0, 80) : '';
      const response = typeof item.response === 'string' ? item.response.trim().slice(0, 1000) : '';
      if (!trigger || !response) continue;
      const keyLower = trigger.toLowerCase();
      if (seenTriggers.has(keyLower)) continue;
      seenTriggers.add(keyLower);
      const rule: AutoReplyRule = {
        trigger,
        response,
        ...(item.matchMode === 'exact' || item.matchMode === 'contains'
          ? { matchMode: item.matchMode }
          : {}),
      };
      autoReplyRules.unshift(rule);
      if (autoReplyRules.length >= 150) break;
    }
  }

  const antiBugAction =
    src.antiBugAction === 'delete' ||
    src.antiBugAction === 'kick' ||
    src.antiBugAction === 'block'
      ? src.antiBugAction
      : 'warn';

  const antiBugScope =
    src.antiBugScope === 'dm' || src.antiBugScope === 'group'
      ? src.antiBugScope
      : 'all';

  return {
    autoStatusView: Boolean(src.autoStatusView),
    autoStatusReact: Boolean(src.autoStatusReact),
    autoStatusEmoji: emoji,
    autoStatusReply: Boolean(src.autoStatusReply),
    autoStatusReplyText: statusReplyTextClean,
    autoStatusSave: Boolean(src.autoStatusSave),
    autoReply: Boolean(src.autoReply),
    autoReplyScope,
    autoReplyMatchMode,
    autoReplyRules,
    antiDelete: src.antiDelete === undefined ? DEFAULT_SESSION_FEATURE_PREFS.antiDelete : Boolean(src.antiDelete),
    antiDeleteTarget: src.antiDeleteTarget === 'chat' ? 'chat' : 'dm',
    antiCall: Boolean(src.antiCall),
    antiCallAction: src.antiCallAction === 'block' ? 'block' : 'reject',
    antiBug: Boolean(src.antiBug),
    antiBugAction,
    antiBugScope,
    alwaysOnline: Boolean(src.alwaysOnline),
    autoTyping: Boolean(src.autoTyping),
    autoRecord: Boolean(src.autoRecord),
    autoTiktok: src.autoTiktok === undefined ? DEFAULT_SESSION_FEATURE_PREFS.autoTiktok : Boolean(src.autoTiktok),
    autoTiktokScope: ttScope,
    autoDl: src.autoDl === undefined ? DEFAULT_SESSION_FEATURE_PREFS.autoDl : Boolean(src.autoDl),
    autoDlScope: dlScope,
    autoVv: Boolean(src.autoVv),
    autoVvTarget: src.autoVvTarget === 'chat' ? 'chat' : 'dm',
    vvReactEnabled:
      src.vvReactEnabled === undefined
        ? DEFAULT_SESSION_FEATURE_PREFS.vvReactEnabled
        : Boolean(src.vvReactEnabled),
    vvReactEmojis:
      Array.isArray(src.vvReactEmojis) && src.vvReactEmojis.length > 0
        ? parseEmojiListInput(src.vvReactEmojis.map((e: any) => String(e || '')).join(' '))
        : [...DEFAULT_VV_REACT_EMOJIS],
    autoRead: Boolean(src.autoRead),
    autoReact: Boolean(src.autoReact),
    autoReactMode: src.autoReactMode === 'fixed' ? 'fixed' : 'random',
    autoReactEmoji: reactEmoji,
    autoReactScope: reactScope,
    autoReactTarget: reactTarget,
    antiEdit: src.antiEdit === undefined ? DEFAULT_SESSION_FEATURE_PREFS.antiEdit : Boolean(src.antiEdit),
    antiEditTarget:
      src.antiEditTarget === 'chat'
        ? 'chat'
        : src.antiEditTarget === 'both'
          ? 'both'
          : DEFAULT_SESSION_FEATURE_PREFS.antiEditTarget,
    afkEnabled: Boolean(src.afkEnabled),
    afkReason: afkReasonClean,
    afkSince: Number.isFinite(Number(src.afkSince)) && Number(src.afkSince) > 0 ? Number(src.afkSince) : 0,
    customPrefix: typeof src.customPrefix === 'string' ? src.customPrefix.trim().slice(0, 3) : '',
    customBotName: typeof src.customBotName === 'string' ? src.customBotName.trim().slice(0, 36) : '',
    customOwnerName: typeof src.customOwnerName === 'string' ? src.customOwnerName.trim().slice(0, 36) : '',
  };
}

export function pickAutoReactEmoji(prefs: Pick<SessionFeaturePrefs, 'autoReactMode' | 'autoReactEmoji'>): string {
  if (prefs.autoReactMode === 'fixed' && prefs.autoReactEmoji && prefs.autoReactEmoji.trim()) {
    return prefs.autoReactEmoji.trim();
  }
  const idx = Math.floor(Math.random() * AUTO_REACT_RANDOM_EMOJIS.length);
  return AUTO_REACT_RANDOM_EMOJIS[idx] || '❤️';
}

export function shouldAutoReactToMessage(
  prefs: Pick<SessionFeaturePrefs, 'autoReact' | 'autoReactScope' | 'autoReactTarget'>,
  remoteJid: string,
  isCommand: boolean = false
): boolean {
  if (!prefs.autoReact || !remoteJid) return false;
  if (
    remoteJid === 'status@broadcast' ||
    remoteJid.endsWith('@broadcast') ||
    remoteJid.endsWith('@newsletter')
  ) {
    return false;
  }
  const isGroup = Boolean(remoteJid && remoteJid.endsWith('@g.us'));
  if (prefs.autoReactScope === 'dm' && isGroup) return false;
  if (prefs.autoReactScope === 'group' && !isGroup) return false;
  if (prefs.autoReactTarget === 'bot' && !isCommand) return false;
  return true;
}

export function applyAutoReactCommandAction(
  current: Pick<SessionFeaturePrefs, 'autoReact' | 'autoReactMode' | 'autoReactEmoji' | 'autoReactScope' | 'autoReactTarget'>,
  rawArgs: string
): {
  action: 'status' | 'update' | 'invalid';
  patch?: Partial<Pick<SessionFeaturePrefs, 'autoReact' | 'autoReactMode' | 'autoReactEmoji' | 'autoReactScope' | 'autoReactTarget'>>;
} {
  const clean = String(rawArgs || '').trim();
  if (!clean) {
    return { action: 'status' };
  }

  const tokens = clean.split(/\s+/).filter(Boolean);
  const sub = (tokens[0] || '').toLowerCase();
  const arg2 = (tokens[1] || '').trim();
  const arg2Lower = arg2.toLowerCase();

  if (['status', 'info', 'check', 'get'].includes(sub)) {
    return { action: 'status' };
  }

  if (['off', 'disable', '0', 'false', 'stop'].includes(sub)) {
    return { action: 'update', patch: { autoReact: false } };
  }

  if (['on', 'enable', '1', 'true', 'start'].includes(sub)) {
    const patch: Partial<SessionFeaturePrefs> = { autoReact: true };
    if (['dm', 'dms', 'private', 'inbox', 'pm'].includes(arg2Lower)) {
      patch.autoReactScope = 'dm';
    } else if (['group', 'groups', 'gc'].includes(arg2Lower)) {
      patch.autoReactScope = 'group';
    } else if (['all', 'both', 'everywhere'].includes(arg2Lower)) {
      patch.autoReactScope = 'all';
      patch.autoReactTarget = 'all';
    } else if (['bot', 'cmd', 'commands'].includes(arg2Lower)) {
      patch.autoReactTarget = 'bot';
    } else if (arg2Lower === 'random') {
      patch.autoReactMode = 'random';
    } else if (arg2 && !/^[a-z0-9]+$/i.test(arg2)) {
      patch.autoReactMode = 'fixed';
      patch.autoReactEmoji = Array.from(arg2).slice(0, 4).join('');
    }
    return { action: 'update', patch };
  }

  if (sub === 'random') {
    return { action: 'update', patch: { autoReact: true, autoReactMode: 'random' } };
  }

  if (['dm', 'dms', 'private', 'inbox', 'pm'].includes(sub)) {
    return { action: 'update', patch: { autoReact: true, autoReactScope: 'dm' } };
  }

  if (['group', 'groups', 'gc'].includes(sub)) {
    return { action: 'update', patch: { autoReact: true, autoReactScope: 'group' } };
  }

  if (['all', 'both', 'everywhere'].includes(sub)) {
    return {
      action: 'update',
      patch: { autoReact: true, autoReactScope: 'all', autoReactTarget: 'all' },
    };
  }

  if (['bot', 'cmd', 'commands'].includes(sub)) {
    return { action: 'update', patch: { autoReact: true, autoReactTarget: 'bot' } };
  }

  if (sub === 'emoji' || sub === 'set') {
    if (!arg2) {
      return { action: 'invalid' };
    }
    if (arg2Lower === 'random') {
      return { action: 'update', patch: { autoReact: true, autoReactMode: 'random' } };
    }
    if (['all', 'everywhere', 'both'].includes(arg2Lower)) {
      return {
        action: 'update',
        patch: { autoReact: true, autoReactScope: 'all', autoReactTarget: 'all' },
      };
    }
    if (['bot', 'cmd', 'commands'].includes(arg2Lower)) {
      return { action: 'update', patch: { autoReact: true, autoReactTarget: 'bot' } };
    }
    if (['dm', 'dms', 'private', 'inbox', 'pm'].includes(arg2Lower)) {
      return { action: 'update', patch: { autoReact: true, autoReactScope: 'dm' } };
    }
    if (['group', 'groups', 'gc'].includes(arg2Lower)) {
      return { action: 'update', patch: { autoReact: true, autoReactScope: 'group' } };
    }
    if (!/^[a-z0-9]+$/i.test(arg2)) {
      return {
        action: 'update',
        patch: {
          autoReact: true,
          autoReactMode: 'fixed',
          autoReactEmoji: Array.from(arg2).slice(0, 4).join(''),
        },
      };
    }
    return { action: 'invalid' };
  }

  // Direct emoji argument: e.g. `.autoreact ❤️` or `.autoreact 🔥`
  if (!/^[a-z0-9]+$/i.test(tokens[0])) {
    return {
      action: 'update',
      patch: {
        autoReact: true,
        autoReactMode: 'fixed',
        autoReactEmoji: Array.from(tokens[0]).slice(0, 4).join(''),
      },
    };
  }

  return { action: 'invalid' };
}

export function formatAfkDuration(sinceMs: number, nowMs: number = Date.now()): string {
  if (!sinceMs || sinceMs <= 0 || nowMs <= sinceMs) return 'just now';
  const totalSec = Math.max(1, Math.floor((nowMs - sinceMs) / 1000));
  const days = Math.floor(totalSec / 86400);
  const hours = Math.floor((totalSec % 86400) / 3600);
  const minutes = Math.floor((totalSec % 3600) / 60);
  const seconds = totalSec % 60;

  const parts: string[] = [];
  if (days > 0) parts.push(`${days}d`);
  if (hours > 0) parts.push(`${hours}h`);
  if (minutes > 0) parts.push(`${minutes}m`);
  if (parts.length === 0 || (days === 0 && hours === 0 && minutes < 5 && seconds > 0)) {
    parts.push(`${seconds}s`);
  }
  return parts.join(' ');
}

export function applyAutoSocialDlCommandAction(
  current: Pick<SessionFeaturePrefs, 'autoDl' | 'autoDlScope'>,
  subCommand: string,
  secondArg?: string
): {
  handled: boolean;
  patch?: Partial<Pick<SessionFeaturePrefs, 'autoDl' | 'autoDlScope'>>;
} {
  const sub = String(subCommand || '').trim().toLowerCase();
  const arg2 = String(secondArg || '').trim().toLowerCase();

  if (sub === 'off' || sub === 'disable' || sub === '0' || sub === 'false') {
    return { handled: true, patch: { autoDl: false } };
  }

  if (sub === 'on' || sub === 'enable' || sub === '1' || sub === 'true') {
    if (['dm', 'dms', 'private', 'inbox', 'pm'].includes(arg2)) {
      return { handled: true, patch: { autoDl: true, autoDlScope: 'dm' } };
    }
    if (['group', 'groups', 'gc'].includes(arg2)) {
      return { handled: true, patch: { autoDl: true, autoDlScope: 'group' } };
    }
    if (['all', 'both', 'everywhere'].includes(arg2)) {
      return { handled: true, patch: { autoDl: true, autoDlScope: 'all' } };
    }
    return {
      handled: true,
      patch: { autoDl: true, autoDlScope: current.autoDlScope || 'all' },
    };
  }

  if (['all', 'both', 'everywhere'].includes(sub)) {
    return { handled: true, patch: { autoDl: true, autoDlScope: 'all' } };
  }
  if (['dm', 'dms', 'private', 'inbox', 'pm'].includes(sub)) {
    return { handled: true, patch: { autoDl: true, autoDlScope: 'dm' } };
  }
  if (['group', 'groups', 'gc'].includes(sub)) {
    return { handled: true, patch: { autoDl: true, autoDlScope: 'group' } };
  }

  return { handled: false };
}

export interface ParsedGcTimeCommand {
  action: 'status' | 'off' | 'close_now' | 'open_now' | 'timer_close' | 'timer_open' | 'daily_schedule' | 'invalid';
  durationMs?: number;
  durationLabel?: string;
  closeTime?: string; // HH:MM (24h)
  openTime?: string;  // HH:MM (24h)
  error?: string;
}

function normalizeTime24h(raw: string): string | null {
  const m = String(raw || '').trim().match(/^(\d{1,2}):(\d{2})(?:\s*(am|pm))?$/i);
  if (!m) return null;
  let hh = parseInt(m[1], 10);
  const mm = parseInt(m[2], 10);
  const mer = (m[3] || '').toLowerCase();
  if (mm < 0 || mm > 59) return null;
  if (mer) {
    if (hh < 1 || hh > 12) return null;
    if (mer === 'pm' && hh < 12) hh += 12;
    if (mer === 'am' && hh === 12) hh = 0;
  } else if (hh < 0 || hh > 23) {
    return null;
  }
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

function parseDurationToken(raw: string): { ms: number; label: string } | null {
  const m = String(raw || '').trim().match(/^(\d+)\s*(s|sec|secs|m|min|mins|h|hr|hrs|d|day|days)$/i);
  if (!m) return null;
  const val = parseInt(m[1], 10);
  if (!val || val <= 0) return null;
  const unit = m[2].toLowerCase();
  if (unit.startsWith('s')) return { ms: val * 1000, label: `${val}s` };
  if (unit.startsWith('m')) return { ms: val * 60 * 1000, label: `${val}m` };
  if (unit.startsWith('h')) return { ms: val * 3600 * 1000, label: `${val}h` };
  if (unit.startsWith('d')) return { ms: val * 86400 * 1000, label: `${val}d` };
  return null;
}

/**
 * Parses .gctime command arguments:
 * - `.gctime` or `.gctime status` -> status
 * - `.gctime off` / `.gctime clear` / `.gctime stop` -> off
 * - `.gctime close now` / `.gctime mute now` -> close_now
 * - `.gctime open now` / `.gctime unmute now` -> open_now
 * - `.gctime close 30m` / `.gctime mute 1h` -> timer_close (closes group after duration, or closes now and re-opens? Wait: `.gctime close 30m` closes in 30m OR closes for 30m, and `.gctime open 30m` opens in 30m)
 * - `.gctime close 23:00 open 07:00` or `.gctime 23:00 07:00` -> daily_schedule
 */
export function parseGcTimeCommandArgs(rawArgs: string): ParsedGcTimeCommand {
  const clean = String(rawArgs || '').trim();
  if (!clean) return { action: 'status' };

  const tokens = clean.split(/\s+/).filter(Boolean);
  const first = (tokens[0] || '').toLowerCase();
  const second = (tokens[1] || '').toLowerCase();

  if (['status', 'info', 'get', 'check'].includes(first)) {
    return { action: 'status' };
  }

  if (['off', 'clear', 'disable', 'stop', 'reset'].includes(first)) {
    return { action: 'off' };
  }

  // Check `.gctime close 23:00 open 07:00` or `.gctime open 07:00 close 23:00`
  if (tokens.length >= 4) {
    let closeT: string | null = null;
    let openT: string | null = null;
    for (let i = 0; i < tokens.length - 1; i++) {
      const k = tokens[i].toLowerCase();
      if (k === 'close' || k === 'mute' || k === 'lock') {
        const t = normalizeTime24h(tokens[i + 1]);
        if (t) closeT = t;
      } else if (k === 'open' || k === 'unmute' || k === 'unlock') {
        const t = normalizeTime24h(tokens[i + 1]);
        if (t) openT = t;
      }
    }
    if (closeT || openT) {
      return {
        action: 'daily_schedule',
        closeTime: closeT || undefined,
        openTime: openT || undefined,
      };
    }
  }

  // Check `.gctime 23:00 07:00` (shorthand: closeTime openTime)
  if (tokens.length === 2) {
    const t1 = normalizeTime24h(tokens[0]);
    const t2 = normalizeTime24h(tokens[1]);
    if (t1 && t2) {
      return {
        action: 'daily_schedule',
        closeTime: t1,
        openTime: t2,
      };
    }
  }

  if (['close', 'mute', 'lock'].includes(first)) {
    if (!second || second === 'now') {
      return { action: 'close_now' };
    }
    const dur = parseDurationToken(second);
    if (dur) {
      return { action: 'timer_close', durationMs: dur.ms, durationLabel: dur.label };
    }
    const time24 = normalizeTime24h(tokens.slice(1).join(' '));
    if (time24) {
      return { action: 'daily_schedule', closeTime: time24 };
    }
    return {
      action: 'invalid',
      error: 'Invalid close time/duration. Examples: .gctime close 30m | .gctime close 23:00 open 07:00',
    };
  }

  if (['open', 'unmute', 'unlock'].includes(first)) {
    if (!second || second === 'now') {
      return { action: 'open_now' };
    }
    const dur = parseDurationToken(second);
    if (dur) {
      return { action: 'timer_open', durationMs: dur.ms, durationLabel: dur.label };
    }
    const time24 = normalizeTime24h(tokens.slice(1).join(' '));
    if (time24) {
      return { action: 'daily_schedule', openTime: time24 };
    }
    return {
      action: 'invalid',
      error: 'Invalid open time/duration. Examples: .gctime open 1h | .gctime close 23:00 open 07:00',
    };
  }

  return {
    action: 'invalid',
    error: 'Invalid syntax. Use: .gctime close 23:00 open 07:00 | .gctime close 30m | .gctime open 1h | .gctime off',
  };
}

export function validateCustomPrefix(raw: string): {
  valid: boolean;
  value?: string;
  error?: string;
} {
  const clean = String(raw || '').trim();
  if (!clean) {
    return { valid: false, error: 'Prefix cannot be empty. Example: .setprefix !' };
  }
  if (/\s/.test(clean)) {
    return { valid: false, error: 'Prefix cannot contain spaces. Example: .setprefix ! or .setprefix #' };
  }
  if (clean.length > 3) {
    return { valid: false, error: 'Prefix must be 1 to 3 characters max (e.g. . ! # / $).' };
  }
  if (/^[a-zA-Z0-9]+$/.test(clean)) {
    return {
      valid: false,
      error: 'Prefix should be a symbol (like . ! # / $ * ?) so normal chat words do not trigger commands.',
    };
  }
  return { valid: true, value: clean };
}

export function validateCustomBotName(raw: string): {
  valid: boolean;
  value?: string;
  error?: string;
} {
  const clean = String(raw || '').replace(/\s+/g, ' ').trim();
  if (clean.length < 2) {
    return { valid: false, error: 'Bot name must be at least 2 characters long.' };
  }
  if (clean.length > 36) {
    return { valid: false, error: 'Bot name must be 36 characters or fewer.' };
  }
  return { valid: true, value: clean };
}

export type SessionFeatureCommandType =
  | 'autostatus'
  | 'savestatus'
  | 'antidelete'
  | 'anticall'
  | 'antibug'
  | 'testbug'
  | 'alwaysonline'
  | 'autotyping'
  | 'autorecord'
  | 'autotiktok'
  | 'autodl'
  | 'autovv'
  | 'autoread'
  | 'autoreact'
  | 'autoreply'
  | 'antiedit'
  | 'afk'
  | 'gctime'
  | 'setprefix'
  | 'setbotname'
  | 'setownername'
  | 'mybot';

export interface ParsedSessionFeatureCommand {
  matched: boolean;
  type?: SessionFeatureCommandType;
  subCommand?: string;
  commandName?: string;
  rawArgs?: string;
  args?: string[];
  ownerOnly?: boolean;
}

/**
 * Matches all pro-feature commands strictly using the user's active prefix.
 */
export function parseSessionFeatureCommand(
  rawText: string | null | undefined,
  configuredPrefix: string = '.'
): ParsedSessionFeatureCommand {
  if (!rawText || typeof rawText !== 'string') {
    return { matched: false };
  }

  const prefix = (configuredPrefix || '.').toLowerCase();
  const normalized =
    prefix === '.'
      ? rawText.trim().replace(/^[\u06d4\u3002\uff0e]/, '.')
      : rawText.trim();
  const lower = normalized.toLowerCase();

  if (!lower.startsWith(prefix)) {
    return { matched: false };
  }

  const body = normalized.slice(prefix.length).trim();
  if (!body) return { matched: false };

  const firstSpace = body.search(/\s+/);
  const cmd = (firstSpace >= 0 ? body.slice(0, firstSpace) : body).toLowerCase();
  const rawArgs = firstSpace >= 0 ? body.slice(firstSpace).trim() : '';
  const args = rawArgs ? rawArgs.split(/\s+/).filter(Boolean) : [];

  if (cmd === 'autostatus' || cmd === 'astatus' || cmd === 'asv' || cmd === 'status') {
    const firstArgLower = (args[0] || '').toLowerCase();
    const normalizedSub =
      firstArgLower === 'seen' || firstArgLower === 'view'
        ? 'view'
        : firstArgLower === 'like' || firstArgLower === 'react'
          ? 'react'
          : firstArgLower === 'receipts' || firstArgLower === 'readreceipts'
            ? 'readreceipts'
            : firstArgLower === 'replytext' || firstArgLower === 'msg' || firstArgLower === 'text'
              ? 'replymsg'
              : firstArgLower === 'save' || firstArgLower === 'autosave' || firstArgLower === 'savestatus'
                ? 'save'
                : firstArgLower;
    const normalizedArgs =
      normalizedSub === 'view' && firstArgLower === 'seen'
        ? ['view', ...args.slice(1)]
        : normalizedSub === 'save'
          ? ['save', ...args.slice(1)]
          : args;
    return {
      matched: true,
      type: 'autostatus',
      subCommand: normalizedSub,
      commandName: cmd,
      rawArgs,
      args: normalizedArgs,
      ownerOnly: true,
    };
  }
  if (
    cmd === 'autoview' ||
    cmd === 'autoviewstatus' ||
    cmd === 'autostatusview' ||
    cmd === 'autoseen' ||
    cmd === 'autoseenstatus' ||
    cmd === 'autostatusseen' ||
    cmd === 'autostatus_seen' ||
    cmd === 'seenstatus' ||
    cmd === 'statusseen'
  ) {
    const firstArgLower = (args[0] || '').toLowerCase();
    // Handle `.autostatusseen view on` / `.autoseen seen on` cleanly without duplicating subcommand
    const normalizedArgs =
      firstArgLower === 'view' || firstArgLower === 'seen' ? args.slice(1) : args;
    if (
      firstArgLower === 'react' ||
      firstArgLower === 'like' ||
      firstArgLower === 'emoji' ||
      firstArgLower === 'reaction' ||
      firstArgLower === 'reply' ||
      firstArgLower === 'replymsg' ||
      firstArgLower === 'replytext' ||
      firstArgLower === 'msg' ||
      firstArgLower === 'text' ||
      firstArgLower === 'save' ||
      firstArgLower === 'autosave' ||
      firstArgLower === 'savestatus' ||
      firstArgLower === 'readreceipts' ||
      firstArgLower === 'receipts'
    ) {
      return {
        matched: true,
        type: 'autostatus',
        subCommand:
          firstArgLower === 'receipts' || firstArgLower === 'readreceipts'
            ? 'readreceipts'
            : firstArgLower === 'replytext' || firstArgLower === 'msg' || firstArgLower === 'text'
              ? 'replymsg'
              : firstArgLower === 'autosave' || firstArgLower === 'savestatus' || firstArgLower === 'save'
                ? 'save'
                : firstArgLower,
        commandName: cmd,
        rawArgs,
        args: normalizedArgs,
        ownerOnly: true,
      };
    }
    return {
      matched: true,
      type: 'autostatus',
      subCommand: 'view',
      commandName: cmd,
      rawArgs,
      args: ['view', ...normalizedArgs],
      ownerOnly: true,
    };
  }
  if (cmd === 'autolike' || cmd === 'autostatusreact' || cmd === 'autolikestatus' || cmd === 'autostatuslike') {
    return {
      matched: true,
      type: 'autostatus',
      subCommand: 'react',
      commandName: cmd,
      rawArgs,
      args: ['react', ...args],
      ownerOnly: true,
    };
  }
  if (cmd === 'autostatusreply' || cmd === 'autoreplystatus' || cmd === 'statusreply') {
    return {
      matched: true,
      type: 'autostatus',
      subCommand: 'reply',
      commandName: cmd,
      rawArgs: rawArgs ? `reply ${rawArgs}` : 'reply',
      args: ['reply', ...args],
      ownerOnly: true,
    };
  }
  if (
    cmd === 'autosave' ||
    cmd === 'autosavestatus' ||
    cmd === 'autostatussave' ||
    cmd === 'savestatusauto'
  ) {
    return {
      matched: true,
      type: 'autostatus',
      subCommand: 'save',
      commandName: cmd,
      rawArgs: rawArgs ? `save ${rawArgs}` : 'save',
      args: ['save', ...args],
      ownerOnly: true,
    };
  }

  if (cmd === 'ss' || cmd === 'save' || cmd === 'savestatus' || cmd === 'getstatus' || cmd === 'statussave') {
    const firstArgLower = (args[0] || '').toLowerCase();
    if (
      (cmd === 'savestatus' || cmd === 'statussave') &&
      (firstArgLower === 'on' ||
        firstArgLower === 'off' ||
        firstArgLower === 'enable' ||
        firstArgLower === 'disable' ||
        firstArgLower === 'toggle')
    ) {
      return {
        matched: true,
        type: 'autostatus',
        subCommand: 'save',
        commandName: cmd,
        rawArgs: `save ${args.join(' ')}`,
        args: ['save', ...args],
        ownerOnly: true,
      };
    }
    return { matched: true, type: 'savestatus', subCommand: '', rawArgs, args, ownerOnly: false };
  }

  if (cmd === 'antidelete' || cmd === 'antidel') {
    return { matched: true, type: 'antidelete', subCommand: (args[0] || '').toLowerCase(), rawArgs, args, ownerOnly: true };
  }

  if (cmd === 'anticall' || cmd === 'nocall') {
    return { matched: true, type: 'anticall', subCommand: (args[0] || '').toLowerCase(), rawArgs, args, ownerOnly: true };
  }

  if (
    cmd === 'antibug' ||
    cmd === 'anticrash' ||
    cmd === 'antilag' ||
    cmd === 'antivirtex' ||
    cmd === 'antivirus'
  ) {
    return {
      matched: true,
      type: 'antibug',
      subCommand: (args[0] || '').toLowerCase(),
      commandName: cmd,
      rawArgs,
      args,
      ownerOnly: true,
    };
  }

  if (
    cmd === 'bug' ||
    cmd === 'testbug' ||
    cmd === 'bugtest' ||
    cmd === 'virtex' ||
    cmd === 'lagtest' ||
    cmd === 'crash' ||
    cmd === 'crashtest'
  ) {
    return {
      matched: true,
      type: 'testbug',
      subCommand: (args[0] || '').toLowerCase(),
      commandName: cmd,
      rawArgs,
      args,
      ownerOnly: true,
    };
  }

  if (cmd === 'alwaysonline' || cmd === 'autoonline') {
    return { matched: true, type: 'alwaysonline', subCommand: (args[0] || '').toLowerCase(), rawArgs, args, ownerOnly: true };
  }

  if (cmd === 'autotyping' || cmd === 'atyping' || cmd === 'autotype') {
    return { matched: true, type: 'autotyping', subCommand: (args[0] || '').toLowerCase(), rawArgs, args, ownerOnly: true };
  }

  if (cmd === 'autorecord' || cmd === 'autorecording' || cmd === 'arecording' || cmd === 'arecord') {
    return { matched: true, type: 'autorecord', subCommand: (args[0] || '').toLowerCase(), rawArgs, args, ownerOnly: true };
  }

  if (cmd === 'autotiktok' || cmd === 'att' || cmd === 'autott' || cmd === 'tiktokauto' || cmd === 'ttauto') {
    return { matched: true, type: 'autotiktok', subCommand: (args[0] || '').toLowerCase(), rawArgs, args, ownerOnly: true };
  }

  if (
    cmd === 'autodl' ||
    cmd === 'adl' ||
    cmd === 'autoreels' ||
    cmd === 'autoig' ||
    cmd === 'autofb' ||
    cmd === 'autoyt' ||
    cmd === 'autosocial'
  ) {
    return { matched: true, type: 'autodl', subCommand: (args[0] || '').toLowerCase(), rawArgs, args, ownerOnly: true };
  }

  if (cmd === 'autovv' || cmd === 'autoviewonce' || cmd === 'antiviewonce' || cmd === 'avo') {
    return { matched: true, type: 'autovv', subCommand: (args[0] || '').toLowerCase(), rawArgs, args, ownerOnly: true };
  }

  if (
    cmd === 'autoread' ||
    cmd === 'aread' ||
    cmd === 'autoblue' ||
    cmd === 'bluetick' ||
    cmd === 'msgseen' ||
    cmd === 'autoseenmsg' ||
    cmd === 'automsgseen' ||
    cmd === 'seenmsg' ||
    cmd === 'readall'
  ) {
    return { matched: true, type: 'autoread', subCommand: (args[0] || '').toLowerCase(), rawArgs, args, ownerOnly: true };
  }

  if (cmd === 'autoreact' || cmd === 'areact' || cmd === 'ar') {
    return { matched: true, type: 'autoreact', subCommand: (args[0] || '').toLowerCase(), rawArgs, args, ownerOnly: true };
  }

  if (cmd === 'autoreply' || cmd === 'areply' || cmd === 'replybot') {
    return { matched: true, type: 'autoreply', subCommand: (args[0] || '').toLowerCase(), commandName: cmd, rawArgs, args, ownerOnly: true };
  }

  if (
    cmd === 'antiedit' ||
    cmd === 'aedit' ||
    cmd === 'antiedir' ||
    cmd === 'antiedits' ||
    cmd === 'anti-edit' ||
    cmd === 'editlog'
  ) {
    return { matched: true, type: 'antiedit', subCommand: (args[0] || '').toLowerCase(), rawArgs, args, ownerOnly: true };
  }

  if (cmd === 'afk' || cmd === 'away' || cmd === 'busy') {
    return { matched: true, type: 'afk', subCommand: (args[0] || '').toLowerCase(), rawArgs, args, ownerOnly: true };
  }

  if (cmd === 'gctime' || cmd === 'gcmute' || cmd === 'gcschedule' || cmd === 'autotime') {
    return { matched: true, type: 'gctime', subCommand: (args[0] || '').toLowerCase(), rawArgs, args, ownerOnly: false };
  }

  if (cmd === 'setprefix' || cmd === 'prefix' || cmd === 'myprefix' || cmd === 'changeprefix') {
    return { matched: true, type: 'setprefix', subCommand: (args[0] || '').toLowerCase(), rawArgs, args, ownerOnly: true };
  }

  if (cmd === 'resetprefix') {
    return { matched: true, type: 'setprefix', subCommand: 'reset', rawArgs: 'reset', args: ['reset'], ownerOnly: true };
  }

  if (cmd === 'setbotname' || cmd === 'mybotname') {
    return { matched: true, type: 'setbotname', subCommand: (args[0] || '').toLowerCase(), rawArgs, args, ownerOnly: true };
  }

  if (cmd === 'setownername' || cmd === 'myownername') {
    return { matched: true, type: 'setownername', subCommand: (args[0] || '').toLowerCase(), rawArgs, args, ownerOnly: true };
  }

  if ((cmd === 'customize' || cmd === 'custom') && args.length >= 2) {
    const subOpt = (args[0] || '').toLowerCase();
    const restVal = rawArgs.slice(args[0].length).trim();
    if (subOpt === 'prefix' && restVal) {
      return { matched: true, type: 'setprefix', subCommand: restVal.toLowerCase(), rawArgs: restVal, args: [restVal], ownerOnly: true };
    }
    if (subOpt === 'name' && restVal) {
      return { matched: true, type: 'setbotname', subCommand: restVal.toLowerCase(), rawArgs: restVal, args: [restVal], ownerOnly: true };
    }
    if (subOpt === 'owner' && restVal) {
      return { matched: true, type: 'setownername', subCommand: restVal.toLowerCase(), rawArgs: restVal, args: [restVal], ownerOnly: true };
    }
  }

  if (cmd === 'mybot' || cmd === 'botsettings' || cmd === 'myconfig') {
    return { matched: true, type: 'mybot', subCommand: '', rawArgs, args, ownerOnly: true };
  }

  return { matched: false };
}

/**
 * Broad, zero-false-positive link detector for group Anti-Link protection.
 */
export function containsProhibitedGroupLink(text: string | null | undefined): boolean {
  if (!text || typeof text !== 'string') return false;
  return /(?:https?:\/\/\S+|www\.[a-z0-9-]+\.[a-z]{2,}|chat\.whatsapp\.com\/[a-z0-9]+|whatsapp\.com\/channel\/[a-z0-9]+|wa\.me\/[0-9+]+|t\.me\/[a-z0-9_]+|telegram\.me\/[a-z0-9_]+|discord\.gg\/[a-z0-9]+|bit\.ly\/[a-z0-9_-]+|tinyurl\.com\/[a-z0-9_-]+|youtu\.be\/[a-z0-9_-]+|instagram\.com\/\S+|tiktok\.com\/\S+)/i.test(
    text
  );
}

export function formatMyBotDashboard(params: {
  prefs: SessionFeaturePrefs;
  mode: 'public' | 'private';
  effectivePrefix: string;
  effectiveBotName: string;
  effectiveOwnerName: string;
}): string {
  const { prefs, mode, effectivePrefix: p, effectiveBotName, effectiveOwnerName } = params;
  const onOff = (b: boolean) => (b ? '✅ ON' : '❌ OFF');

  const scopeLabel = (s: 'all' | 'dm' | 'group') =>
    s === 'dm' ? 'DM Only' : s === 'group' ? 'Groups Only' : 'DM + Groups';

  const reactDesc =
    prefs.autoReactMode === 'fixed' ? `Fixed ${prefs.autoReactEmoji}` : 'Random Emojis';

  return `╭━━━〔 ⚙️ *${effectiveBotName.toUpperCase()} SETTINGS* 〕━━━┈⊷
┃ 📡 *Mode:* ${mode === 'private' ? '🔒 PRIVATE' : '🌐 PUBLIC'}
┃ ⌨️ *Prefix:* \`${p}\` ${prefs.customPrefix ? '(Custom)' : '(Default)'}
┃ 🤖 *Bot Name:* ${effectiveBotName}
┃ 👑 *Owner Name:* ${effectiveOwnerName}
┃ 💤 *AFK Mode:* ${prefs.afkEnabled ? `✅ ON (${formatAfkDuration(prefs.afkSince)})` : '❌ OFF'}
┣━━━〔 ⚡ *AUTOMATION & PROTECTION* 〕━━━┈⊷
┃ 🎵 *Auto TikTok HD:* ${onOff(prefs.autoTiktok)} (${scopeLabel(prefs.autoTiktokScope)})
┃ 🎬 *Auto IG/FB/YT (.autodl):* ${onOff(prefs.autoDl)} (${scopeLabel(prefs.autoDlScope)})
┃ 🔓 *Auto View-Once (.autovv):* ${onOff(prefs.autoVv)} (${prefs.autoVvTarget === 'dm' ? 'Private DM' : 'Same Chat'})
┃ 👀 *VV Emoji Saver:* ${onOff(prefs.vvReactEnabled)} (${(prefs.vvReactEmojis || DEFAULT_VV_REACT_EMOJIS).slice(0, 5).join(' ')})
┃ 👁️ *Auto Status View:* ${onOff(prefs.autoStatusView)}
┃ 💖 *Auto Status Like:* ${onOff(prefs.autoStatusReact)} (${prefs.autoStatusEmoji})
┃ 💬 *Auto Status Reply:* ${onOff(prefs.autoStatusReply)}
┃ 💾 *Auto Status Save:* ${onOff(prefs.autoStatusSave)}
┃ ☑️ *Auto-Read (.autoread):* ${onOff(prefs.autoRead)}
┃ 😍 *Auto-React (.autoreact):* ${onOff(prefs.autoReact)} (${reactDesc})
┃ 🤖 *Auto-Reply (.autoreply):* ${onOff(prefs.autoReply)} (${prefs.autoReplyRules.length} rules • ${scopeLabel(prefs.autoReplyScope)})
┃ 🗑️ *Anti-Delete:* ${onOff(prefs.antiDelete)} (${prefs.antiDeleteTarget === 'dm' ? 'Your DM' : 'Same Chat'})
┃ ✏️ *Anti-Edit (.antiedit):* ${onOff(prefs.antiEdit)} (${prefs.antiEditTarget === 'dm' ? 'Your DM' : prefs.antiEditTarget === 'both' ? 'Chat + DM' : 'Same Chat'})
┃ 🛡️ *Anti-Bug (.antibug):* ${onOff(prefs.antiBug)} (${prefs.antiBugAction.toUpperCase()} • ${scopeLabel(prefs.antiBugScope)})
┃ 📵 *Anti-Call:* ${onOff(prefs.antiCall)} (${prefs.antiCallAction === 'block' ? 'Reject + Block' : 'Reject + Warn'})
┃ 🟢 *Always Online:* ${onOff(prefs.alwaysOnline)}
┃ ✍️ *Auto Typing:* ${onOff(prefs.autoTyping)}
┃ 🎙️ *Auto Recording:* ${onOff(prefs.autoRecord)}
╰━━━━━━━━━━━━━━━━━━┈⊷

📌 *Quick Commands:*
• *${p}autodl on/off/dm/group* | *${p}autotiktok on/off/dm/group*
• *${p}autovv on/off/dm/chat* | *${p}antiedit on/off/dm/chat*
• *${p}autoread on/off* | *${p}autoreact on/off/random/❤️* | *${p}autoreply add hi | Salam!*
• *${p}antibug on/off/warn/kick/block* | *${p}bug* (Test Anti-Bug)
• *${p}afk <reason>* | *${p}afk off* | *${p}gctime close 23:00 open 07:00*
• *${p}antibadword on/warn/kick* | *${p}antisticker on/warn/kick*
• *${p}autostatus seen on/off* | *${p}autostatus save on/off* | *${p}autostatus reply on/off*
• *${p}antidelete on/off/dm/chat* | *${p}anticall on/off/warn/block* | *${p}setprefix !*`;
}

/**
 * Single unified menu for all status automation aliases:
 * `.autostatus`, `.status`, `.autostatus seen`, `.autoseen`, `.autostatusseen`, `.autoview`.
 */
export function formatAutoStatusMenuMessage(params: {
  prefs: SessionFeaturePrefs;
  prefix: string;
  botName: string;
  readReceiptsPrivacy?: string | null;
}): string {
  const { prefs, prefix: p, botName, readReceiptsPrivacy } = params;
  const rrLine = readReceiptsPrivacy
    ? readReceiptsPrivacy === 'all'
      ? `\n┃ 📩 *Read Receipts:* ✅ ALL`
      : `\n┃ 📩 *Read Receipts:* ⚠️ ${readReceiptsPrivacy.toUpperCase()} (Seen hidden!)`
    : '';
  const rrTip =
    readReceiptsPrivacy && readReceiptsPrivacy !== 'all'
      ? `\n\n⚠️ *Note:* Contacts ko seen show karne ke liye *${p}autoseen receipts on* run karein.`
      : '';

  return (
    `╭━━━〔 👁️ *AUTO STATUS (${botName})* 〕━━━┈⊷\n` +
    `┃ 👁️ *Auto Seen:* ${prefs.autoStatusView ? '✅ ON' : '❌ OFF'}\n` +
    `┃ 💖 *Auto Like:* ${prefs.autoStatusReact ? '✅ ON' : '❌ OFF'} (${prefs.autoStatusEmoji})\n` +
    `┃ 💬 *Auto Reply:* ${prefs.autoStatusReply ? '✅ ON' : '❌ OFF'} ("${prefs.autoStatusReplyText}")\n` +
    `┃ 💾 *Auto Save:* ${prefs.autoStatusSave ? '✅ ON' : '❌ OFF'} (DM Vault)` +
    `${rrLine}\n` +
    `╰━━━━━━━━━━━━━━━━━━┈⊷` +
    `${rrTip}\n\n` +
    `📌 *Commands:*\n` +
    `• *${p}autoseen on* / *off* — Auto Status Seen ON/OFF\n` +
    `• *${p}autostatus seen on* / *off* — Same (Auto Seen ON/OFF)\n` +
    `• *${p}autolike on* / *off* — Auto Status Like ON/OFF\n` +
    `• *${p}status save on* / *off* — Auto Save all new statuses to DM\n` +
    `• *${p}autostatus save on* / *off* — Same (Auto Save ON/OFF)\n` +
    `• *${p}autostatus reply on* / *off* — Auto Status Reply ON/OFF\n` +
    `• *${p}autostatus reply <text>* — Set reply & turn ON\n` +
    `• *${p}autostatus on* / *off* — Seen + Like ON/OFF\n` +
    `• *${p}autostatus emoji ❤️* — Change Like emoji\n` +
    `• *${p}autoseen receipts on* — Fix WhatsApp Read Receipts\n` +
    `• *${p}ss* or *${p}save* — Save replied status manually`
  );
}

export function parseToggleBooleanArg(value: string | null | undefined): boolean | null {
  const clean = String(value || '').trim().toLowerCase();
  if (clean === 'on' || clean === 'enable' || clean === 'enabled' || clean === 'true' || clean === '1' || clean === 'yes') {
    return true;
  }
  if (clean === 'off' || clean === 'disable' || clean === 'disabled' || clean === 'false' || clean === '0' || clean === 'no') {
    return false;
  }
  return null;
}

export function extractAutoStatusReplyArg(rawArgs: string | null | undefined): string {
  return String(rawArgs || '')
    .trim()
    .replace(/^(?:replymsg|replytext|reply|msg|text)(?:\s+|$)/i, '')
    .trim();
}

/**
 * Unwraps ephemeral/viewOnce wrappers to inspect the real inner WhatsApp message object.
 */
function unwrapInnerMessage(message: any): any {
  let cur = message;
  for (let i = 0; i < 6 && cur && typeof cur === 'object'; i++) {
    if (cur.ephemeralMessage?.message) {
      cur = cur.ephemeralMessage.message;
      continue;
    }
    if (cur.viewOnceMessage?.message) {
      cur = cur.viewOnceMessage.message;
      continue;
    }
    if (cur.viewOnceMessageV2?.message) {
      cur = cur.viewOnceMessageV2.message;
      continue;
    }
    if (cur.viewOnceMessageV2Extension?.message) {
      cur = cur.viewOnceMessageV2Extension.message;
      continue;
    }
    if (cur.documentWithCaptionMessage?.message) {
      cur = cur.documentWithCaptionMessage.message;
      continue;
    }
    if (cur.associatedChildMessage?.message) {
      cur = cur.associatedChildMessage.message;
      continue;
    }
    if (cur.groupStatusMessage?.message) {
      cur = cur.groupStatusMessage.message;
      continue;
    }
    if (cur.groupStatusMessageV2?.message) {
      cur = cur.groupStatusMessageV2.message;
      continue;
    }
    if (cur.botInvokeMessage?.message) {
      cur = cur.botInvokeMessage.message;
      continue;
    }
    break;
  }
  return cur;
}

/**
 * Returns true if a `status@broadcast` message is a genuine viewable status update
 * (photo, video, text, audio, etc.) rather than a delete/revoke, reaction, or key-distribution stub.
 */
export function isViewableStatusMessage(msg: any): boolean {
  if (!msg || !msg.message || msg.key?.remoteJid !== 'status@broadcast') {
    return false;
  }
  const inner = unwrapInnerMessage(msg.message);
  if (!inner || typeof inner !== 'object') return false;

  const hasVisibleContent = Boolean(
    inner.imageMessage ||
      inner.videoMessage ||
      inner.audioMessage ||
      inner.extendedTextMessage ||
      inner.conversation ||
      inner.ptvMessage ||
      inner.stickerMessage ||
      inner.lottieStickerMessage ||
      inner.documentMessage ||
      inner.albumMessage ||
      inner.locationMessage ||
      inner.liveLocationMessage ||
      inner.contactMessage ||
      inner.pollCreationMessage ||
      inner.pollCreationMessageV3 ||
      inner.eventMessage ||
      inner.buttonsMessage ||
      inner.templateMessage ||
      inner.interactiveMessage
  );
  if (hasVisibleContent) return true;

  if (
    inner.protocolMessage ||
    inner.reactionMessage ||
    inner.encReactionMessage ||
    inner.senderKeyDistributionMessage
  ) {
    return false;
  }
  return false;
}

function stripDeviceSuffix(jid: string): string {
  const clean = String(jid || '').trim();
  if (!clean) return '';
  const atIdx = clean.indexOf('@');
  if (atIdx <= 0) return clean;
  const userPart = clean.slice(0, atIdx).split(':')[0];
  const domainPart = clean.slice(atIdx);
  return userPart ? `${userPart}${domainPart}` : clean;
}

/**
 * Returns true if a `status@broadcast` message belongs to the connected bot session itself
 * (covers both PN `@s.whatsapp.net` and `@lid` statuses where Baileys `fromMe` can be false).
 */
export function isOwnStatusBroadcast(
  key: any,
  sessionPhone?: string | null,
  sessionLid?: string | null
): boolean {
  if (!key) return false;
  if (key.fromMe) return true;
  const ownPhone = String(sessionPhone || '')
    .split('@')[0]
    .split(':')[0]
    .replace(/\D/g, '');
  const ownLid = String(sessionLid || '')
    .split('@')[0]
    .split(':')[0]
    .trim();

  const candidates = [key.participant, key.participantAlt, key.remoteJidAlt]
    .map((x) => String(x || '').trim())
    .filter(Boolean);

  for (const cand of candidates) {
    const bare = cand.split('@')[0].split(':')[0].trim();
    const digits = bare.replace(/\D/g, '');
    if (ownPhone && cand.includes('@s.whatsapp.net') && digits === ownPhone) {
      return true;
    }
    if (ownLid && cand.includes('@lid') && bare === ownLid) {
      return true;
    }
  }
  return false;
}

/**
 * Builds deduplicated read receipt keys for `status@broadcast`.
 * Covers Baileys v7 `remoteJidAlt` (where `decodeMessageNode` stores `participant_pn` / `participant_lid`
 * for broadcast JIDs), legacy `participantAlt`, original `participant`, and optional `extraParticipants`
 * resolved via `lidMapping`.
 */
export function buildStatusReadKeys(key: any, extraParticipants: string[] = []): any[] {
  if (!key || !key.id || key.remoteJid !== 'status@broadcast') {
    return [];
  }
  const out: any[] = [];
  const seenParticipants = new Set<string>();

  const pushKey = (participant: string | undefined) => {
    const raw = typeof participant === 'string' ? participant.trim() : '';
    if (raw === 'status@broadcast' || raw.endsWith('@broadcast') || raw.endsWith('@newsletter') || raw.endsWith('@g.us')) {
      return;
    }
    const p = raw ? stripDeviceSuffix(raw) : '';
    const dedup = p || '__none__';
    if (seenParticipants.has(dedup)) return;
    seenParticipants.add(dedup);
    out.push({
      remoteJid: 'status@broadcast',
      id: key.id,
      fromMe: false,
      ...(p ? { participant: p } : {}),
    });
  };

  const allCandidates = [
    key.participantAlt,
    key.remoteJidAlt,
    key.participant,
    ...(Array.isArray(extraParticipants) ? extraParticipants : []),
  ]
    .map((x) => (typeof x === 'string' ? x.trim() : ''))
    .filter(Boolean);

  // Prefer canonical phone JIDs (`@s.whatsapp.net`) first, then `@lid`, then original order
  for (const cand of allCandidates) {
    if (cand.includes('@s.whatsapp.net')) {
      pushKey(cand);
    }
  }
  for (const cand of allCandidates) {
    if (cand.includes('@lid')) {
      pushKey(cand);
    }
  }
  for (const cand of allCandidates) {
    pushKey(cand);
  }
  if (out.length === 0) {
    pushKey(undefined);
  }
  return out;
}

/**
 * Dispatches explicit `'read'` receipts for `status@broadcast` using `sock.sendReceipts` (or `sendReceipt`)
 * first so Baileys' `readMessages()` never downgrades views to `'read-self'` when Read Receipts privacy
 * isn't `'all'` or stalls on an uncached `fetchPrivacySettings()` IQ query.
 */
export async function dispatchStatusViewReceipt(
  sock: any,
  readKeys: any[],
  options?: {
    waitForReceiptAck?: (
      id: string,
      timeoutMs?: number
    ) => Promise<{ ok: boolean; error?: string; timedOut?: boolean } | null>;
  }
): Promise<{ sent: number; ackConfirmed?: boolean; error?: string }> {
  if (!sock || !Array.isArray(readKeys) || readKeys.length === 0) {
    return { sent: 0 };
  }
  let sent = 0;
  let lastError: string | undefined;
  let ackConfirmed = false;
  const waitForAck = options?.waitForReceiptAck;

  for (const rk of readKeys) {
    if (!rk?.id || rk.remoteJid !== 'status@broadcast') continue;
    try {
      const ackPromise = waitForAck ? waitForAck(String(rk.id), 1200) : null;
      if (typeof sock.sendReceipts === 'function') {
        await sock.sendReceipts([rk], 'read');
      } else if (typeof sock.sendReceipt === 'function') {
        await sock.sendReceipt(rk.remoteJid, rk.participant, [rk.id], 'read');
      } else if (typeof sock.readMessages === 'function') {
        await sock.readMessages([rk]);
      } else {
        continue;
      }

      if (ackPromise) {
        const ack = await ackPromise;
        if (ack && !ack.ok) {
          lastError = ack.error ? `ack_error_${ack.error}` : 'ack_rejected';
          continue;
        }
        sent++;
        if (ack?.ok && !ack.timedOut) {
          ackConfirmed = true;
          break;
        }
        // If ack timed out without an explicit rejection, stop after first send if no alt key is strictly needed
        if (ack?.timedOut && sent >= 1) {
          break;
        }
      } else {
        sent++;
      }
    } catch (err: any) {
      lastError = err?.message || String(err || 'receipt_failed');
    }
  }

  return {
    sent,
    ...(ackConfirmed ? { ackConfirmed: true } : {}),
    ...(sent === 0 && lastError ? { error: lastError } : {}),
  };
}

export interface StatusReactCandidate {
  mode: 'lid' | 'pn' | 'pn-poster-only' | 'other';
  statusJidList: string[];
  reactKey: {
    remoteJid: 'status@broadcast';
    id: string;
    fromMe: false;
    participant?: string;
  };
}

/**
 * Builds homogeneous, device-stripped `statusJidList` + `reactKey` candidates for reacting to a
 * `status@broadcast` update in Baileys v7:
 * - Never mixes `@s.whatsapp.net` and `@lid` JIDs in the same `statusJidList` (prevents `479 smax-invalid`).
 * - Always strips `:device` suffixes (so Baileys `getUSyncDevices` excludes the sending device and targets `:0`).
 * - Avoids passing own `@lid` into `statusJidList` (prevents Baileys `extractDeviceJids` `myLid !== user` self-send bug).
 */
export function buildStatusReactCandidates(params: {
  key: any;
  extraParticipants?: string[];
  selfId?: string | null;
  selfLid?: string | null;
}): StatusReactCandidate[] {
  const { key, extraParticipants = [], selfId, selfLid } = params || ({} as any);
  if (!key || !key.id || key.remoteJid !== 'status@broadcast') {
    return [];
  }

  const normalizeUserJid = (raw: unknown): string => {
    const clean = typeof raw === 'string' ? raw.trim() : '';
    if (!clean) return '';
    if (
      clean === 'status@broadcast' ||
      clean.endsWith('@broadcast') ||
      clean.endsWith('@newsletter') ||
      clean.endsWith('@g.us')
    ) {
      return '';
    }
    return stripDeviceSuffix(clean);
  };

  const selfPn = normalizeUserJid(selfId);
  const selfPnUser = selfPn.endsWith('@s.whatsapp.net') ? selfPn.split('@')[0] : '';
  const selfLidNorm = normalizeUserJid(selfLid);
  const selfLidUser = selfLidNorm.endsWith('@lid') ? selfLidNorm.split('@')[0] : '';

  const isOwnJid = (jid: string): boolean => {
    const user = jid.split('@')[0];
    if (selfPnUser && jid.endsWith('@s.whatsapp.net') && user === selfPnUser) return true;
    if (selfLidUser && jid.endsWith('@lid') && user === selfLidUser) return true;
    return false;
  };

  const pnPosters: string[] = [];
  const lidPosters: string[] = [];
  const otherPosters: string[] = [];
  const seen = new Set<string>();

  const rawList = [
    key.participantAlt,
    key.remoteJidAlt,
    key.participant,
    ...(Array.isArray(extraParticipants) ? extraParticipants : []),
  ];

  for (const raw of rawList) {
    const jid = normalizeUserJid(raw);
    if (!jid || isOwnJid(jid) || seen.has(jid)) continue;
    seen.add(jid);
    if (jid.endsWith('@s.whatsapp.net')) {
      pnPosters.push(jid);
    } else if (jid.endsWith('@lid') || jid.endsWith('@hosted.lid')) {
      lidPosters.push(jid);
    } else {
      otherPosters.push(jid);
    }
  }

  const pnPoster = pnPosters[0];
  const lidPoster = lidPosters[0];
  const originalParticipant = normalizeUserJid(key.participant);
  const isIncomingLid =
    key.addressingMode === 'lid' ||
    originalParticipant.endsWith('@lid') ||
    originalParticipant.endsWith('@hosted.lid');

  const candidates: StatusReactCandidate[] = [];
  const addedSig = new Set<string>();
  const pushCandidate = (cand: StatusReactCandidate) => {
    if (cand.statusJidList.length === 0) return;
    const sig = `${cand.mode}|${cand.statusJidList.join(',')}|${cand.reactKey.participant || ''}`;
    if (addedSig.has(sig)) return;
    addedSig.add(sig);
    candidates.push(cand);
  };

  const addLidCandidate = () => {
    if (!lidPoster) return;
    pushCandidate({
      mode: 'lid',
      statusJidList: [lidPoster],
      reactKey: {
        remoteJid: 'status@broadcast',
        id: String(key.id),
        fromMe: false,
        participant: lidPoster,
      },
    });
  };

  const addPnWithSelf = () => {
    if (!pnPoster) return;
    const withSelf = selfPn && selfPn.endsWith('@s.whatsapp.net') ? [pnPoster, selfPn] : [pnPoster];
    pushCandidate({
      mode: 'pn',
      statusJidList: withSelf,
      reactKey: {
        remoteJid: 'status@broadcast',
        id: String(key.id),
        fromMe: false,
        participant: pnPoster,
      },
    });
  };

  const addPnPosterOnly = () => {
    if (!pnPoster || !(selfPn && selfPn.endsWith('@s.whatsapp.net'))) return;
    pushCandidate({
      mode: 'pn-poster-only',
      statusJidList: [pnPoster],
      reactKey: {
        remoteJid: 'status@broadcast',
        id: String(key.id),
        fromMe: false,
        participant: pnPoster,
      },
    });
  };

  if (isIncomingLid) {
    addLidCandidate();
    addPnWithSelf();
  } else {
    addPnWithSelf();
    addLidCandidate();
  }
  addPnPosterOnly();

  if (candidates.length === 0 && otherPosters[0]) {
    pushCandidate({
      mode: 'other',
      statusJidList: [otherPosters[0]],
      reactKey: {
        remoteJid: 'status@broadcast',
        id: String(key.id),
        fromMe: false,
        participant: otherPosters[0],
      },
    });
  }

  return candidates;
}

/**
 * Dispatches a `status@broadcast` reaction across clean homogeneous `StatusReactCandidate`s,
 * tracking server `CB:ack,class:message` responses so silent `479` (`smax-invalid`) rejections
 * automatically fall back to the alternate addressing domain.
 */
export async function dispatchStatusReaction(
  sock: any,
  candidates: StatusReactCandidate[],
  emoji: string,
  options?: {
    waitForMessageAck?: (
      id: string,
      timeoutMs?: number
    ) => Promise<{ ok: boolean; error?: string; timedOut?: boolean } | null>;
    onSentMessageId?: (id: string) => void;
  }
): Promise<{
  sent: number;
  ackConfirmed?: boolean;
  mode?: StatusReactCandidate['mode'];
  messageId?: string;
  error?: string;
}> {
  if (!sock || typeof sock.sendMessage !== 'function' || !Array.isArray(candidates) || candidates.length === 0) {
    return { sent: 0 };
  }

  const cleanEmoji = String(emoji || '').trim() || '💚';
  const waitForAck = options?.waitForMessageAck;
  let lastError: string | undefined;

  for (const cand of candidates) {
    if (!cand?.reactKey?.id || !Array.isArray(cand.statusJidList) || cand.statusJidList.length === 0) {
      continue;
    }
    try {
      const sentMsg = await sock.sendMessage(
        'status@broadcast',
        { react: { key: cand.reactKey, text: cleanEmoji } },
        { statusJidList: cand.statusJidList } as any
      );
      const sentId = String(sentMsg?.key?.id || '').trim();
      if (sentId) {
        options?.onSentMessageId?.(sentId);
      }

      if (waitForAck && sentId) {
        const ack = await waitForAck(sentId, 1500);
        if (ack && !ack.ok) {
          lastError = ack.error ? `ack_error_${ack.error}` : 'ack_rejected';
          continue;
        }
        return {
          sent: 1,
          mode: cand.mode,
          messageId: sentId,
          ...(ack?.ok && !ack.timedOut ? { ackConfirmed: true } : {}),
        };
      }

      return {
        sent: 1,
        mode: cand.mode,
        ...(sentId ? { messageId: sentId } : {}),
      };
    } catch (err: any) {
      lastError = err?.message || String(err || 'react_failed');
    }
  }

  return {
    sent: 0,
    ...(lastError ? { error: lastError } : {}),
  };
}

export interface StatusReplyTargetCandidate {
  targetJid: string;
  quotedStatus: {
    key: {
      remoteJid: 'status@broadcast';
      id: string;
      fromMe: false;
      participant?: string;
    };
    participant?: string;
    message: any;
  };
}

/**
 * Builds deduplicated 1:1 DM reply candidates quoting the original `status@broadcast` update.
 * Prefers canonical `@s.whatsapp.net` PN JIDs first, falling back to `@lid` on `479` or delivery error.
 */
export function buildStatusReplyTargets(params: {
  msg: any;
  extraParticipants?: string[];
  selfId?: string | null;
  selfLid?: string | null;
}): StatusReplyTargetCandidate[] {
  const { msg, extraParticipants = [], selfId, selfLid } = params || ({} as any);
  const key = msg?.key;
  if (!key || !key.id || key.remoteJid !== 'status@broadcast' || !msg?.message) {
    return [];
  }

  const normalizeUserJid = (raw: unknown): string => {
    const clean = typeof raw === 'string' ? raw.trim() : '';
    if (!clean) return '';
    if (
      clean === 'status@broadcast' ||
      clean.endsWith('@broadcast') ||
      clean.endsWith('@newsletter') ||
      clean.endsWith('@g.us')
    ) {
      return '';
    }
    return stripDeviceSuffix(clean);
  };

  const selfPn = normalizeUserJid(selfId);
  const selfPnUser = selfPn.endsWith('@s.whatsapp.net') ? selfPn.split('@')[0] : '';
  const selfLidNorm = normalizeUserJid(selfLid);
  const selfLidUser = selfLidNorm.endsWith('@lid') ? selfLidNorm.split('@')[0] : '';

  const isOwnJid = (jid: string): boolean => {
    const user = jid.split('@')[0];
    if (selfPnUser && jid.endsWith('@s.whatsapp.net') && user === selfPnUser) return true;
    if (selfLidUser && jid.endsWith('@lid') && user === selfLidUser) return true;
    return false;
  };

  const pnList: string[] = [];
  const lidList: string[] = [];
  const otherList: string[] = [];
  const seen = new Set<string>();

  for (const raw of [
    key.participantAlt,
    key.remoteJidAlt,
    key.participant,
    ...(Array.isArray(extraParticipants) ? extraParticipants : []),
  ]) {
    const jid = normalizeUserJid(raw);
    if (!jid || isOwnJid(jid) || seen.has(jid)) continue;
    seen.add(jid);
    if (jid.endsWith('@s.whatsapp.net')) pnList.push(jid);
    else if (jid.endsWith('@lid') || jid.endsWith('@hosted.lid')) lidList.push(jid);
    else otherList.push(jid);
  }

  const orderedTargets = [...pnList, ...lidList, ...otherList];
  const originalParticipant = normalizeUserJid(key.participant);

  return orderedTargets.map((targetJid) => {
    const quoteParticipant = originalParticipant || targetJid;
    return {
      targetJid,
      quotedStatus: {
        key: {
          remoteJid: 'status@broadcast',
          id: String(key.id),
          fromMe: false,
          ...(quoteParticipant ? { participant: quoteParticipant } : {}),
        },
        ...(quoteParticipant ? { participant: quoteParticipant } : {}),
        message: msg.message,
      },
    };
  });
}

/**
 * Dispatches an automated DM reply quoting a contact's WhatsApp status, with ack tracking
 * and automatic fallback across PN/LID addressing candidates.
 */
export async function dispatchStatusReply(
  sock: any,
  candidates: StatusReplyTargetCandidate[],
  replyText: string,
  options?: {
    waitForMessageAck?: (
      id: string,
      timeoutMs?: number
    ) => Promise<{ ok: boolean; error?: string; timedOut?: boolean } | null>;
    onSentMessageId?: (id: string) => void;
  }
): Promise<{
  sent: number;
  ackConfirmed?: boolean;
  targetJid?: string;
  messageId?: string;
  error?: string;
}> {
  const cleanText = String(replyText || '').trim() || DEFAULT_STATUS_REPLY_TEXT;
  if (!sock || typeof sock.sendMessage !== 'function' || !Array.isArray(candidates) || candidates.length === 0) {
    return { sent: 0 };
  }

  const waitForAck = options?.waitForMessageAck;
  let lastError: string | undefined;

  for (const cand of candidates) {
    if (!cand?.targetJid || !cand?.quotedStatus?.key?.id) continue;
    try {
      const sentMsg = await sock.sendMessage(
        cand.targetJid,
        { text: cleanText },
        { quoted: cand.quotedStatus } as any
      );
      const sentId = String(sentMsg?.key?.id || '').trim();
      if (sentId) {
        options?.onSentMessageId?.(sentId);
      }

      if (waitForAck && sentId) {
        const ack = await waitForAck(sentId, 1500);
        if (ack && !ack.ok) {
          lastError = ack.error ? `ack_error_${ack.error}` : 'ack_rejected';
          continue;
        }
        return {
          sent: 1,
          targetJid: cand.targetJid,
          messageId: sentId,
          ...(ack?.ok && !ack.timedOut ? { ackConfirmed: true } : {}),
        };
      }

      return {
        sent: 1,
        targetJid: cand.targetJid,
        ...(sentId ? { messageId: sentId } : {}),
      };
    } catch (err: any) {
      lastError = err?.message || String(err || 'status_reply_failed');
    }
  }

  return {
    sent: 0,
    ...(lastError ? { error: lastError } : {}),
  };
}

/**
 * Resolves the best WhatsApp JID(s) to receive `composing`/`recording`/`paused` presence updates.
 * For modern `@lid` DMs, prefers `@s.whatsapp.net` (`remoteJidAlt`) while preserving the primary JID.
 */
export function resolvePresenceTargetJids(key: any): string[] {
  const remoteJid = typeof key?.remoteJid === 'string' ? key.remoteJid.trim() : '';
  if (
    !remoteJid ||
    remoteJid === 'status@broadcast' ||
    remoteJid.endsWith('@broadcast') ||
    remoteJid.endsWith('@newsletter')
  ) {
    return [];
  }
  if (remoteJid.endsWith('@g.us')) {
    return [remoteJid];
  }

  const alt = typeof key?.remoteJidAlt === 'string' ? key.remoteJidAlt.trim() : '';
  const targets: string[] = [];
  if (alt && alt.endsWith('@s.whatsapp.net') && alt !== remoteJid) {
    targets.push(alt);
  }
  targets.push(remoteJid);
  return Array.from(new Set(targets));
}

/**
 * Returns true only for real incoming human chat messages (text/media/etc.), excluding
 * protocol/reaction/secretEncrypted stubs and channels/broadcasts so Auto Typing / Auto Recording
 * never misfires or triggers colliding `paused` timers.
 */
export function shouldTriggerPresenceForMessage(msg: any): boolean {
  if (!msg || !msg.message || !msg.key || msg.key.fromMe) {
    return false;
  }
  const targets = resolvePresenceTargetJids(msg.key);
  if (targets.length === 0) {
    return false;
  }
  const inner = unwrapInnerMessage(msg.message);
  if (!inner || typeof inner !== 'object') {
    return false;
  }
  if (
    inner.protocolMessage ||
    inner.reactionMessage ||
    inner.encReactionMessage ||
    inner.secretEncryptedMessage ||
    inner.pollUpdateMessage
  ) {
    return false;
  }
  return Boolean(
    inner.conversation ||
      inner.extendedTextMessage ||
      inner.imageMessage ||
      inner.videoMessage ||
      inner.audioMessage ||
      inner.documentMessage ||
      inner.stickerMessage ||
      inner.contactMessage ||
      inner.contactsArrayMessage ||
      inner.locationMessage ||
      inner.liveLocationMessage ||
      inner.buttonsResponseMessage ||
      inner.listResponseMessage ||
      inner.templateButtonReplyMessage ||
      inner.interactiveResponseMessage ||
      inner.pollCreationMessage ||
      inner.pollCreationMessageV3 ||
      inner.ptvMessage
  );
}

export interface PresencePulseStep {
  delayMs: number;
  state: 'composing' | 'recording' | 'paused';
}

/**
 * Builds the deterministic WhatsApp presence timeline for an incoming message:
 * - Both Auto Typing & Auto Recording ON: typing first (~3.2s), then switches smoothly to recording (~3.6s), then paused.
 * - Auto Typing only: typing (~6s), then paused.
 * - Auto Recording only: recording (~6s), then paused.
 */
export function buildPresencePulseSequence(
  autoTyping: boolean,
  autoRecord: boolean
): PresencePulseStep[] {
  if (autoTyping && autoRecord) {
    return [
      { delayMs: 0, state: 'composing' },
      { delayMs: 1800, state: 'composing' },
      { delayMs: 3200, state: 'recording' },
      { delayMs: 5200, state: 'recording' },
      { delayMs: 6800, state: 'paused' },
    ];
  }
  if (autoTyping) {
    return [
      { delayMs: 0, state: 'composing' },
      { delayMs: 2400, state: 'composing' },
      { delayMs: 6000, state: 'paused' },
    ];
  }
  if (autoRecord) {
    return [
      { delayMs: 0, state: 'recording' },
      { delayMs: 2400, state: 'recording' },
      { delayMs: 6000, state: 'paused' },
    ];
  }
  return [];
}

/**
 * Builds deduplicated read-receipt keys for incoming chat messages (DMs & Groups),
 * handling modern WhatsApp `@lid` + `remoteJidAlt` / `participantAlt` pairs so blue ticks
 * ("seen") register reliably across mobile & linked devices.
 */
export function buildMessageReadKeys(key: any): any[] {
  if (!key || !key.id || key.fromMe) {
    return [];
  }
  const remoteJid = typeof key.remoteJid === 'string' ? key.remoteJid.trim() : '';
  if (
    !remoteJid ||
    remoteJid === 'status@broadcast' ||
    remoteJid.endsWith('@broadcast') ||
    remoteJid.endsWith('@newsletter')
  ) {
    return [];
  }

  const out: any[] = [];
  const seen = new Set<string>();
  const pushKey = (rj: string, participant?: string) => {
    const cleanRj = String(rj || '').trim();
    if (!cleanRj) return;
    const cleanP = typeof participant === 'string' ? participant.trim() : '';
    const sig = `${cleanRj}|${cleanP}`;
    if (seen.has(sig)) return;
    seen.add(sig);
    out.push({
      remoteJid: cleanRj,
      id: key.id,
      fromMe: false,
      ...(cleanP ? { participant: cleanP } : {}),
    });
  };

  if (remoteJid.endsWith('@g.us')) {
    const p = typeof key.participant === 'string' ? key.participant.trim() : '';
    const pAlt = typeof key.participantAlt === 'string' ? key.participantAlt.trim() : '';
    if (p) pushKey(remoteJid, p);
    if (pAlt && pAlt !== p) pushKey(remoteJid, pAlt);
    if (!p && !pAlt) pushKey(remoteJid);
    return out;
  }

  // DM chat: include primary JID and canonical `@s.whatsapp.net` alt if different
  pushKey(remoteJid);
  const rAlt = typeof key.remoteJidAlt === 'string' ? key.remoteJidAlt.trim() : '';
  if (rAlt && rAlt.endsWith('@s.whatsapp.net') && rAlt !== remoteJid) {
    pushKey(rAlt);
  }
  return out;
}

export const MAX_AUTO_REPLY_RULES = 150;

export interface AutoReplyCommandActionResult {
  action: 'status' | 'list' | 'update' | 'invalid';
  patch?: Partial<Pick<SessionFeaturePrefs, 'autoReply' | 'autoReplyScope' | 'autoReplyMatchMode' | 'autoReplyRules'>>;
  addedRule?: AutoReplyRule;
  addedRules?: AutoReplyRule[];
  addedCount?: number;
  updatedCount?: number;
  skippedLimitCount?: number;
  updatedExisting?: boolean;
  removedTrigger?: string;
  removedTriggers?: string[];
  cleared?: boolean;
  message?: string;
}

function escapeRegExpForAutoReply(input: string): string {
  return input.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function splitAutoReplyRuleLine(
  line: string,
  allowPlus: boolean = true
): { triggerPart: string; response: string } | null {
  let sepIdx = line.indexOf('|');
  let sepLen = 1;
  if (sepIdx === -1) {
    sepIdx = line.indexOf('=>');
    sepLen = 2;
  }
  if (sepIdx === -1 && allowPlus) {
    const plusIdx = line.indexOf('+');
    if (plusIdx > 0 && !(/\s\+\d{6,}/.test(line.slice(plusIdx - 1)))) {
      sepIdx = plusIdx;
      sepLen = 1;
    }
  }
  if (sepIdx <= 0) return null;
  const triggerPart = line.slice(0, sepIdx).trim();
  const response = line.slice(sepIdx + sepLen).trim();
  if (!triggerPart || !response) return null;
  return { triggerPart, response };
}

export function applyAutoReplyCommandAction(
  current: Pick<SessionFeaturePrefs, 'autoReply' | 'autoReplyScope' | 'autoReplyMatchMode' | 'autoReplyRules'>,
  rawArgs: string
): AutoReplyCommandActionResult {
  const clean = String(rawArgs || '').trim();
  if (!clean) {
    return { action: 'status' };
  }

  const tokens = clean.split(/\s+/).filter(Boolean);
  const sub = (tokens[0] || '').toLowerCase();
  const arg2Lower = (tokens[1] || '').toLowerCase();

  if (tokens.length === 1 && ['status', 'info', 'help', 'check', 'get'].includes(sub)) {
    return { action: 'status' };
  }

  if (tokens.length === 1 && ['list', 'rules', 'show', 'allrules'].includes(sub)) {
    return { action: 'list' };
  }

  if (tokens.length === 1 && ['clear', 'reset', 'wipe'].includes(sub)) {
    return {
      action: 'update',
      patch: { autoReplyRules: [] },
      cleared: true,
    };
  }

  if (['off', 'disable', '0', 'false', 'stop'].includes(sub) && tokens.length === 1) {
    return { action: 'update', patch: { autoReply: false } };
  }

  if (['on', 'enable', '1', 'true', 'start'].includes(sub) && tokens.length <= 2) {
    const patch: Partial<Pick<SessionFeaturePrefs, 'autoReply' | 'autoReplyScope' | 'autoReplyMatchMode'>> = {
      autoReply: true,
    };
    if (['dm', 'dms', 'private', 'inbox', 'pm'].includes(arg2Lower)) {
      patch.autoReplyScope = 'dm';
    } else if (['group', 'groups', 'gc'].includes(arg2Lower)) {
      patch.autoReplyScope = 'group';
    } else if (['all', 'both', 'everywhere'].includes(arg2Lower)) {
      patch.autoReplyScope = 'all';
    } else if (arg2Lower === 'exact') {
      patch.autoReplyMatchMode = 'exact';
    } else if (arg2Lower === 'contains' || arg2Lower === 'partial') {
      patch.autoReplyMatchMode = 'contains';
    }
    return { action: 'update', patch };
  }

  if (tokens.length === 1 && ['dm', 'dms', 'private', 'inbox', 'pm'].includes(sub)) {
    return { action: 'update', patch: { autoReply: true, autoReplyScope: 'dm' } };
  }

  if (tokens.length === 1 && ['group', 'groups', 'gc'].includes(sub)) {
    return { action: 'update', patch: { autoReply: true, autoReplyScope: 'group' } };
  }

  if (tokens.length === 1 && ['all', 'both', 'everywhere'].includes(sub)) {
    return { action: 'update', patch: { autoReply: true, autoReplyScope: 'all' } };
  }

  if (tokens.length === 1 && sub === 'exact') {
    return { action: 'update', patch: { autoReply: true, autoReplyMatchMode: 'exact' } };
  }

  if (tokens.length === 1 && (sub === 'contains' || sub === 'partial')) {
    return { action: 'update', patch: { autoReply: true, autoReplyMatchMode: 'contains' } };
  }

  if (['del', 'delete', 'remove', 'rem', 'rm'].includes(sub)) {
    const target = clean.slice(tokens[0].length).trim();
    if (!target) {
      return { action: 'invalid', message: 'Trigger keyword ya rule number likhein (e.g. .autoreply del hi ya .autoreply del hi, hello).' };
    }
    const rules = Array.isArray(current.autoReplyRules) ? [...current.autoReplyRules] : [];
    const targetLower = target.toLowerCase();
    const directIdx = rules.findIndex((r) => r.trigger.toLowerCase() === targetLower);
    if (directIdx >= 0) {
      const [removed] = rules.splice(directIdx, 1);
      return {
        action: 'update',
        patch: { autoReplyRules: rules },
        removedTrigger: removed.trigger,
        removedTriggers: [removed.trigger],
      };
    }

    const parts = target.split(/[\r\n,]+/).map((s) => s.trim()).filter(Boolean);
    const indicesToRemove = new Set<number>();
    for (const part of parts) {
      const partLower = part.toLowerCase();
      const idxByName = rules.findIndex((r) => r.trigger.toLowerCase() === partLower);
      if (idxByName >= 0) {
        indicesToRemove.add(idxByName);
      } else if (/^\d+$/.test(part)) {
        const oneBased = parseInt(part, 10);
        if (oneBased >= 1 && oneBased <= rules.length) {
          indicesToRemove.add(oneBased - 1);
        }
      }
    }

    if (indicesToRemove.size === 0) {
      return { action: 'invalid', message: `No auto-reply rule found for "${target}".` };
    }

    const removedTriggers: string[] = [];
    const nextRules = rules.filter((r, idx) => {
      if (indicesToRemove.has(idx)) {
        removedTriggers.push(r.trigger);
        return false;
      }
      return true;
    });

    return {
      action: 'update',
      patch: { autoReplyRules: nextRules },
      removedTrigger: removedTriggers[0],
      removedTriggers,
    };
  }

  // Add / Bulk add rules:
  // Supports:
  // - Single: `.autoreply add hi | Salam!` or `.autoreply hi+Salam!`
  // - Multi-keyword same reply: `.autoreply add hi, hello, salam | Wa Alaikum Salam!`
  // - Multi-line / semicolon bulk:
  //   `.autoreply bulk` + newline-separated `trigger | reply` lines or `a | 1 ;; b | 2`
  const ruleInput = /^(?:bulkadd|addbulk|bulk|multi|add|set|new)\b/i.test(clean)
    ? clean.replace(/^(?:bulkadd|addbulk|bulk|multi|add|set|new)(?:\s+|$)/i, '').trim()
    : clean;

  if (!ruleInput) {
    return {
      action: 'invalid',
      message:
        'Bulk format use karein:\n.autoreply add hi, hello, salam | Wa Alaikum Salam!\nya multiple lines mein:\n.autoreply bulk\nhi | Salam!\nprice | Rs. 500',
    };
  }

  const parsedEntries: Array<{ triggerPart: string; response: string }> = [];
  const rawSegments = ruleInput.split(';;');
  for (const seg of rawSegments) {
    const hasPrimarySep = seg.includes('|') || seg.includes('=>');
    const lines = seg.split(/\r?\n/);
    const segmentStartIdx = parsedEntries.length;
    for (const rawLine of lines) {
      const trimmedLine = rawLine.trim();
      if (!trimmedLine) continue;
      const splitRes = splitAutoReplyRuleLine(trimmedLine, !hasPrimarySep);
      if (splitRes) {
        parsedEntries.push(splitRes);
      } else if (parsedEntries.length > segmentStartIdx) {
        // Continuation line of a multi-line reply
        const prev = parsedEntries[parsedEntries.length - 1];
        prev.response = `${prev.response}\n${trimmedLine}`;
      } else {
        return {
          action: 'invalid',
          message:
            'Format use karein: .autoreply add hi | Salam! (ya bulk: .autoreply add hi, hello | Salam!)',
        };
      }
    }
  }

  if (parsedEntries.length === 0) {
    return {
      action: 'invalid',
      message: 'Trigger aur reply dono likhna zaroori hai. Example: .autoreply add hi, hello | Assalam o Alaikum!',
    };
  }

  const rules = Array.isArray(current.autoReplyRules) ? [...current.autoReplyRules] : [];
  const addedRules: AutoReplyRule[] = [];
  let addedCount = 0;
  let updatedCount = 0;
  let skippedLimitCount = 0;

  for (const entry of parsedEntries) {
    const response = entry.response.trim().slice(0, 1000);
    if (!response) continue;
    const triggerList = entry.triggerPart.includes(',')
      ? entry.triggerPart
          .split(',')
          .map((t) => t.trim().slice(0, 80))
          .filter(Boolean)
      : [entry.triggerPart.trim().slice(0, 80)].filter(Boolean);

    for (const trigger of triggerList) {
      const existingIdx = rules.findIndex((r) => r.trigger.toLowerCase() === trigger.toLowerCase());
      const newRule: AutoReplyRule = { trigger, response };
      if (existingIdx >= 0) {
        rules[existingIdx] = newRule;
        updatedCount++;
        addedRules.push(newRule);
      } else if (rules.length < MAX_AUTO_REPLY_RULES) {
        rules.push(newRule);
        addedCount++;
        addedRules.push(newRule);
      } else {
        skippedLimitCount++;
      }
    }
  }

  if (addedRules.length === 0) {
    if (skippedLimitCount > 0) {
      return {
        action: 'invalid',
        message: `Maximum ${MAX_AUTO_REPLY_RULES} auto-reply rules allowed. Pehle kuch rules delete karein.`,
      };
    }
    return {
      action: 'invalid',
      message: 'Trigger aur reply dono likhna zaroori hai. Example: .autoreply add hi, hello | Assalam o Alaikum!',
    };
  }

  return {
    action: 'update',
    patch: {
      autoReply: true,
      autoReplyRules: rules,
    },
    addedRule: addedRules[0],
    addedRules,
    addedCount,
    updatedCount,
    skippedLimitCount,
    updatedExisting: addedRules.length === 1 && updatedCount === 1,
  };
}

export function findMatchingAutoReplyRule(
  prefs: Pick<SessionFeaturePrefs, 'autoReply' | 'autoReplyScope' | 'autoReplyMatchMode' | 'autoReplyRules'>,
  rawText: string | null | undefined,
  remoteJid: string | null | undefined,
  isCommand: boolean = false
): AutoReplyRule | null {
  if (!prefs.autoReply || isCommand) return null;
  const text = typeof rawText === 'string' ? rawText.trim() : '';
  if (!text) return null;

  const jid = typeof remoteJid === 'string' ? remoteJid.trim() : '';
  if (!jid || jid === 'status@broadcast' || jid.endsWith('@broadcast') || jid.endsWith('@newsletter')) {
    return null;
  }

  const isGroup = jid.endsWith('@g.us');
  if (prefs.autoReplyScope === 'dm' && isGroup) return null;
  if (prefs.autoReplyScope === 'group' && !isGroup) return null;

  const rules = Array.isArray(prefs.autoReplyRules) ? prefs.autoReplyRules : [];
  if (rules.length === 0) return null;

  const lowerText = text.toLowerCase();

  // Check exact matches first (longest trigger wins if multiple), then contains matches (longest trigger wins)
  const sorted = [...rules].sort((a, b) => b.trigger.length - a.trigger.length);

  for (const rule of sorted) {
    const trigLower = String(rule.trigger || '').trim().toLowerCase();
    if (!trigLower || !rule.response) continue;
    if (lowerText === trigLower) {
      return rule;
    }
  }

  for (const rule of sorted) {
    const trigLower = String(rule.trigger || '').trim().toLowerCase();
    if (!trigLower || !rule.response) continue;
    const mode = rule.matchMode || prefs.autoReplyMatchMode || 'contains';
    if (mode === 'exact') continue;

    const startsWord = /^[a-z0-9_]/.test(trigLower);
    const endsWord = /[a-z0-9_]$/.test(trigLower);
    const pattern =
      (startsWord ? '(?:^|[^a-z0-9_])' : '') +
      escapeRegExpForAutoReply(trigLower) +
      (endsWord ? '(?:$|[^a-z0-9_])' : '');
    if (new RegExp(pattern, 'i').test(lowerText)) {
      return rule;
    }
  }

  return null;
}

export function formatAutoReplyMenuMessage(params: {
  prefs: SessionFeaturePrefs;
  prefix: string;
  botName: string;
}): string {
  const { prefs, prefix: p, botName } = params;
  const scopeLabel =
    prefs.autoReplyScope === 'dm'
      ? 'DM Only'
      : prefs.autoReplyScope === 'group'
        ? 'Groups Only'
        : 'DM + Groups';
  const matchLabel = prefs.autoReplyMatchMode === 'exact' ? 'Exact Word/Phrase' : 'Contains Keyword';
  const rules = Array.isArray(prefs.autoReplyRules) ? prefs.autoReplyRules : [];
  const preview =
    rules.length > 0
      ? `\n\n📋 *Active Rules (${rules.length}):*\n` +
        rules
          .slice(0, 8)
          .map((r, i) => `${i + 1}. *${r.trigger}* → ${r.response.slice(0, 45)}${r.response.length > 45 ? '…' : ''}`)
          .join('\n') +
        (rules.length > 8 ? `\n_...and ${rules.length - 8} more (*${p}autoreply list*)_` : '')
      : '\n\n📭 *Abhi koi auto-reply rule add nahi hai.*';

  return (
    `╭━━━〔 🤖 *AUTO REPLY (${botName.toUpperCase()})* 〕━━━┈⊷\n` +
    `┃ 📡 *Status:* ${prefs.autoReply ? '✅ ON' : '❌ OFF'}\n` +
    `┃ 🎯 *Chats:* ${scopeLabel}\n` +
    `┃ 🔎 *Match:* ${matchLabel}\n` +
    `┃ 📚 *Rules:* ${rules.length}/${MAX_AUTO_REPLY_RULES}\n` +
    `╰━━━━━━━━━━━━━━━━━━┈⊷` +
    `${preview}\n\n` +
    `📌 *Commands:*\n` +
    `• *${p}autoreply add hi | Assalam o Alaikum!* — Add keyword reply\n` +
    `• *${p}autoreply add hi, hello, salam | Wa Alaikum Salam!* — Multiple keywords, 1 reply\n` +
    `• *${p}autoreply bulk* + lines (\`hi | Salam!\` / \`price | 500\`) — Bulk add\n` +
    `• *${p}autoreply on* / *off* — Auto-Reply ON/OFF\n` +
    `• *${p}autoreply dm* / *group* / *all* — Chat scope\n` +
    `• *${p}autoreply contains* / *exact* — Match style\n` +
    `• *${p}autoreply list* — View all saved rules\n` +
    `• *${p}autoreply del <keyword|num>* — Remove one or comma-list\n` +
    `• *${p}autoreply clear* — Delete all rules`
  );
}

export const ANTI_BUG_TEST_MARKER = '⟦ANTIBUG_VIRTEX_TEST_PAYLOAD⟧';

export interface BugPayloadInspection {
  isBug: boolean;
  reason?: string;
  category?:
    | 'test_probe'
    | 'interactive_crash'
    | 'mention_bomb'
    | 'location_bomb'
    | 'media_alloc_bomb'
    | 'system_call_order_bomb'
    | 'vcard_bomb'
    | 'unicode_flood'
    | 'nested_proto_bomb'
    | 'rapid_bug_bot_burst';
  score: number;
  charLength: number;
  zeroWidthCount: number;
  combiningCount: number;
  payloadBytes?: number;
  isTestPayload?: boolean;
}

export interface BugBurstState {
  count: number;
  heavyCount: number;
  totalBytes: number;
  firstAt: number;
}

/**
 * Generates a realistic Virtex / Zero-Width / Combining-Diacritic / Targeted-Bug-Bot simulation probe
 * that triggers Anti-Bug immediately while staying 100% safe for the user's own WhatsApp phone.
 */
export function buildAntiBugTestPayload(customLabel?: string, targetNumber?: string): string {
  const invisibleFlood = '\u200B\u200C\u200D\u200E\u200F\u2060'.repeat(16); // 96 zero-width/bidi chars
  const zalgoSample =
    'V\u0300\u0301\u0302\u0303\u0304\u0305\u0306\u0307I\u0300\u0301\u0302\u0303\u0304\u0305\u0306\u0307R\u0300\u0301\u0302\u0303\u0304\u0305\u0306\u0307T\u0300\u0301\u0302\u0303\u0304\u0305\u0306\u0307E\u0300\u0301\u0302\u0303\u0304\u0305\u0306\u0307X\u0300\u0301\u0302\u0303\u0304\u0305\u0306\u0307';
  const cleanTarget = String(targetNumber || '').replace(/\D/g, '');
  const targetLine = cleanTarget ? `🎯 *Simulated Target:* +${cleanTarget}\n` : '';
  const tag = customLabel ? ` (${customLabel.trim().slice(0, 40)})` : '';
  return (
    `☣️ *CRASH-BUG / VIRTEX SHIELD PROBE*${tag}\n` +
    targetLine +
    `🧬 *Vectors:* NativeFlow JSON • Mention-Bomb • vCard • Zero-Width Bidi\n` +
    `${ANTI_BUG_TEST_MARKER}\n` +
    `${zalgoSample}${invisibleFlood}\n` +
    `_Safe Anti-Bug Probe: If Anti-Bug is ON, the bot will intercept, purge from phone & block this payload immediately!_`
  );
}

/**
 * Parses `.bug` or `.bug 923001234567` / `.bug @923001234567` arguments.
 */
export function parseBugTestCommandArgs(rawArgs: string | null | undefined): {
  targetNumber: string;
  label: string;
} {
  const clean = String(rawArgs || '').trim();
  if (!clean) {
    return { targetNumber: '', label: 'Live Crash-Shield Probe' };
  }
  const tokens = clean.split(/\s+/).filter(Boolean);
  const firstTokenDigits = (tokens[0] || '').replace(/[^\d]/g, '');
  if (firstTokenDigits.length >= 7 && firstTokenDigits.length <= 15) {
    const restLabel = tokens.slice(1).join(' ').trim();
    return {
      targetNumber: firstTokenDigits,
      label: restLabel || `Target +${firstTokenDigits} Probe`,
    };
  }
  return {
    targetNumber: '',
    label: clean.slice(0, 40),
  };
}

function measureBinaryOrBase64Size(val: any): number {
  if (!val) return 0;
  if (typeof val === 'string') return val.length;
  if (val instanceof Uint8Array || Buffer.isBuffer(val)) return val.byteLength;
  if (typeof val === 'object' && typeof val.length === 'number') return val.length;
  return 0;
}

function parseNumericField(val: any): number {
  if (typeof val === 'number') return val;
  if (typeof val === 'bigint') return Number(val);
  if (typeof val === 'string') {
    const n = Number(val);
    return Number.isFinite(n) ? n : 0;
  }
  if (val && typeof val === 'object') {
    if (typeof val.toNumber === 'function') {
      try {
        return Number(val.toNumber());
      } catch {}
    }
    if (typeof val.low === 'number') {
      const high = typeof val.high === 'number' ? val.high : 0;
      return high * 4294967296 + (val.low >>> 0);
    }
  }
  return 0;
}

function countWrapperDepth(rawMsgObj: any): number {
  let cur = rawMsgObj;
  let depth = 0;
  while (cur && typeof cur === 'object' && depth < 15) {
    const next =
      cur.ephemeralMessage?.message ||
      cur.viewOnceMessage?.message ||
      cur.viewOnceMessageV2?.message ||
      cur.viewOnceMessageV2Extension?.message ||
      cur.documentWithCaptionMessage?.message ||
      cur.editedMessage?.message ||
      cur.associatedChildMessage?.message ||
      cur.groupStatusMessage?.message ||
      cur.groupStatusMessageV2?.message ||
      cur.botInvokeMessage?.message;
    if (!next) break;
    cur = next;
    depth++;
  }
  return depth;
}

function extractAllContextInfos(inner: any): any[] {
  if (!inner || typeof inner !== 'object') return [];
  const out: any[] = [];
  for (const key of Object.keys(inner)) {
    const val = inner[key];
    if (val && typeof val === 'object') {
      if (val.contextInfo && typeof val.contextInfo === 'object') {
        out.push(val.contextInfo);
      }
      if (val.message && typeof val.message === 'object') {
        out.push(...extractAllContextInfos(val.message));
      }
    }
  }
  return out;
}

const COMBINING_MARKS_SRC =
  '[\\u0300-\\u036F\\u0483-\\u0489\\u0610-\\u061A\\u064B-\\u065F\\u0670\\u06D6-\\u06ED\\u0711\\u0730-\\u074A\\u0E31\\u0E34-\\u0E3A\\u0E47-\\u0E4E\\u1AB0-\\u1AFF\\u1DC0-\\u1DFF\\u20D0-\\u20FF\\uFE20-\\uFE2F]';
const STACKED_COMBINING_RE = new RegExp(`${COMBINING_MARKS_SRC}{3,}`, 'g');
const NON_ARABIC_COMBINING_RE = /[\u0300-\u036F\u0483-\u0489\u1AB0-\u1AFF\u1DC0-\u1DFF\u20D0-\u20FF\uFE20-\uFE2F]/g;

/**
 * Counts truly suspicious zero-width / bidi crash characters while ignoring legitimate
 * single Urdu/Persian ZWNJ (`\u200C`) and emoji-joining ZWJ (`\u200D`).
 */
function countMaliciousZeroWidthChars(text: string): number {
  if (!text) return 0;
  let count = 0;
  const directMatches = text.match(/[\u200B\u200E\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g);
  if (directMatches) count += directMatches.length;

  // Clustered ZWNJ (`\u200C\u200C...`) is not valid Urdu/Persian typography — it's an invisible flood
  const zwnjClusters = text.match(/\u200C{2,}/g);
  if (zwnjClusters) {
    for (const c of zwnjClusters) count += c.length;
  }

  // Only count ZWJ (`\u200D`) when NOT joining emojis / variation selectors
  if (text.includes('\u200D')) {
    const chars = Array.from(text);
    const emojiPartRe = /[\p{Extended_Pictographic}\uFE0E\uFE0F\u{1F3FB}-\u{1F3FF}\u{E0020}-\u{E007F}]/u;
    for (let i = 0; i < chars.length; i++) {
      if (chars[i] !== '\u200D') continue;
      const prev = chars[i - 1] || '';
      const next = chars[i + 1] || '';
      if (!emojiPartRe.test(prev) && !emojiPartRe.test(next)) {
        count += 1;
      }
    }
  }
  return count;
}

/**
 * Counts stacked Zalgo diacritic clusters (3+ marks stacked on the same character)
 * so normal Quranic/Arabic/Urdu harakaat (1-2 marks per letter) NEVER false-positive!
 */
function countStackedZalgoMarks(text: string): { stackedCount: number; nonArabicCombiningCount: number } {
  if (!text) return { stackedCount: 0, nonArabicCombiningCount: 0 };
  let stackedCount = 0;
  const stackedRuns = text.match(STACKED_COMBINING_RE);
  if (stackedRuns) {
    for (const run of stackedRuns) stackedCount += run.length;
  }
  const nonArabicMatches = text.match(NON_ARABIC_COMBINING_RE);
  const nonArabicCombiningCount = nonArabicMatches ? nonArabicMatches.length : 0;
  return { stackedCount, nonArabicCombiningCount };
}

/**
 * Distinguishes a genuine oversized virtex/lag crash text flood from a normal long
 * human-readable Urdu/Arabic/English message (articles, notes, poetry, Quranic surahs).
 */
function isOversizedVirtexTextFlood(text: string): boolean {
  const len = text.length;
  if (len >= 50000) return true;
  if (len < 10000) return false;

  // Sample up to first 12,000 chars for fast O(1) entropy / repetition analysis
  const sample = text.slice(0, 12000);
  const sampleLen = sample.length;

  // 1. Check unique character diversity (virtex floods repeat a tiny set of glyphs/symbols)
  const uniqueChars = new Set(Array.from(sample.slice(0, 4000))).size;
  if (uniqueChars <= 12) return true;

  // 2. Check chunk repetition ratio (virtex copies the same 12-char block hundreds of times)
  const chunkSize = 12;
  const totalChunks = Math.floor(sampleLen / chunkSize);
  if (totalChunks >= 100) {
    const uniqueChunks = new Set<string>();
    for (let i = 0; i + chunkSize <= sampleLen; i += chunkSize) {
      uniqueChunks.add(sample.slice(i, i + chunkSize));
    }
    const uniquenessRatio = uniqueChunks.size / totalChunks;
    if (uniquenessRatio < 0.15) return true;
  }

  // 3. Check if a giant 10K+ block has virtually no spaces/line-breaks (unbroken crash wall)
  const whitespaceMatches = sample.match(/[\s]/g);
  const wsRatio = (whitespaceMatches ? whitespaceMatches.length : 0) / sampleLen;
  if (wsRatio < 0.015) return true;

  return false;
}

const IGNORED_BINARY_PROTO_KEYS = new Set([
  'jpegThumbnail',
  'thumbnail',
  'scansSidecar',
  'streamingSidecar',
  'firstFrameSidecar',
  'waveform',
  'mediaKey',
  'fileSha256',
  'fileEncSha256',
  'midQualityFileSha256',
  'historySyncNotification',
  'deviceListMetadata',
  'senderKeyDistributionMessage',
  'messageSecret',
]);

/**
 * Measures the structural (non-binary) size of a WhatsApp protobuf message object.
 * Unlike raw `JSON.stringify(rawMsgObj).length`, this NEVER inflates `Buffer`/`Uint8Array`
 * media thumbnails (e.g. a normal 12KB video thumbnail turning into 42KB of `[255,216,...]` JSON)
 * and does not double-penalize normal human-readable text/captions already inspected for bugs.
 */
export function measureNonBinaryProtobufSize(rawMsgObj: any, maxCap = 60000): number {
  if (!rawMsgObj || typeof rawMsgObj !== 'object') return 0;
  let total = 0;
  const seen = new WeakSet<object>();

  const walk = (node: any, depth: number, keyName?: string) => {
    if (total >= maxCap || node === null || node === undefined || depth > 14) return;
    if (keyName && IGNORED_BINARY_PROTO_KEYS.has(keyName)) return;

    const t = typeof node;
    if (t === 'string') {
      // Normal plain text / caption strings up to 45KB are inspected by text-specific bug rules
      if (
        (keyName === 'conversation' || keyName === 'text' || keyName === 'caption') &&
        node.length < 45000
      ) {
        total += Math.min(node.length, 256);
        return;
      }
      total += node.length;
      return;
    }
    if (t === 'number' || t === 'boolean') {
      total += 8;
      return;
    }
    if (t !== 'object') return;

    // Never inflate binary Buffer / Uint8Array bytes into 3.5x JSON integer arrays
    if (
      Buffer.isBuffer(node) ||
      node instanceof Uint8Array ||
      ArrayBuffer.isView(node) ||
      (node.type === 'Buffer' && Array.isArray(node.data))
    ) {
      total += 32;
      return;
    }

    if (seen.has(node)) return;
    seen.add(node);

    if (Array.isArray(node)) {
      total += 4;
      const limit = Math.min(node.length, 400);
      for (let i = 0; i < limit && total < maxCap; i++) {
        walk(node[i], depth + 1);
      }
      if (node.length > limit) {
        total += (node.length - limit) * 16;
      }
      return;
    }

    const keys = Object.keys(node);
    for (const k of keys) {
      if (total >= maxCap) break;
      if (IGNORED_BINARY_PROTO_KEYS.has(k)) continue;
      total += k.length + 4;
      walk(node[k], depth + 1, k);
    }
  };

  walk(rawMsgObj, 0);
  return total;
}

/**
 * Determines whether an incoming message (that already passed `inspectBugMessagePayload` as non-bug)
 * should be counted toward the rapid bug-bot burst detector.
 *
 * Normal media batches (multiple videos, photos, stickers, audio notes, documents, albums) and
 * normal human text messages MUST return `false` so sending 5-20 videos/photos or chatting quickly
 * NEVER triggers a false-positive block/delete!
 */
export function isEligibleForBugBurstTracking(
  rawText: string | null | undefined,
  rawMsgObj?: any
): boolean {
  const text = typeof rawText === 'string' ? rawText : '';
  const maliciousZw = countMaliciousZeroWidthChars(text);
  const rtlMatches = text.match(/[\u202A-\u202E\u2066-\u2069]/g);
  const rtlCount = rtlMatches ? rtlMatches.length : 0;
  const { stackedCount } = countStackedZalgoMarks(text);

  // Any message carrying suspicious invisible/bidi/stacked-zalgo characters IS eligible for burst tracking
  if (maliciousZw >= 10 || rtlCount >= 5 || stackedCount >= 12) {
    return true;
  }

  if (!rawMsgObj || typeof rawMsgObj !== 'object') {
    return false;
  }

  const inner = unwrapInnerMessage(rawMsgObj);
  if (!inner || typeof inner !== 'object') {
    return false;
  }

  // Normal gallery/media messages (videos, photos, voice notes, stickers, docs, albums) that ALREADY
  // passed `inspectBugMessagePayload` (no fake 1.5GB fileLength, no 50K pages, no giant thumbnail)
  // are completely normal WhatsApp multi-media sends — NEVER count them as a bug-bot burst!
  const isNormalMediaPacket = Boolean(
    inner.videoMessage ||
      inner.imageMessage ||
      inner.audioMessage ||
      inner.stickerMessage ||
      inner.documentMessage ||
      inner.ptvMessage ||
      inner.albumMessage
  );
  if (isNormalMediaPacket) {
    return false;
  }

  // Suspicious complex/interactive/system protobuf payloads ARE eligible for burst tracking
  const isComplexCrashProneType = Boolean(
    inner.interactiveMessage ||
      inner.listMessage ||
      inner.buttonsMessage ||
      inner.templateMessage ||
      inner.contactMessage ||
      inner.contactsArrayMessage ||
      inner.locationMessage ||
      inner.liveLocationMessage ||
      inner.orderMessage ||
      inner.productMessage ||
      inner.invoiceMessage ||
      inner.paymentInviteMessage ||
      inner.scheduledCallCreationMessage ||
      inner.callLogMesssage ||
      inner.eventMessage ||
      inner.pollCreationMessage ||
      inner.pollCreationMessageV2 ||
      inner.pollCreationMessageV3
  );
  if (isComplexCrashProneType) {
    return true;
  }

  // Plain conversation / extendedTextMessage: only track if non-binary structural payload is abnormally heavy
  const structuralBytes = measureNonBinaryProtobufSize(rawMsgObj);
  return structuralBytes >= 2500;
}

/**
 * Inspects an incoming WhatsApp text or raw message object for targeted `.bug <number>` crash payloads:
 * - Virtex / Zero-Width / RTL Bidi Directional Override floods
 * - Zalgo / stacked combining mark crash bombs (while allowing normal Arabic/Urdu harakaat!)
 * - Interactive / NativeFlow / Carousel / List / Button JSON parameter crash bombs
 * - Mention Bombs (`contextInfo.mentionedJid` >= 80 JIDs freezing WhatsApp UI layout)
 * - Location / LiveLocation metadata & oversized thumbnail crash bombs
 * - Media / Document / Audio fake 1.5GB+ `fileLength`, 50K+ `pageCount`, or oversized `fileName`
 * - Poll / Order / Product / Payment / ScheduledCall / Event crash payloads
 * - vCard & Contact Array crash payloads
 * - Deeply nested message wrappers & quoted-message crash bombs
 */
export function inspectBugMessagePayload(
  rawText: string | null | undefined,
  rawMsgObj?: any,
  depth = 0
): BugPayloadInspection {
  const text = typeof rawText === 'string' ? rawText : '';
  const charLength = text.length;

  const zeroWidthCount = countMaliciousZeroWidthChars(text);

  const rtlOverrideMatches = text.match(/[\u202A-\u202E\u2066-\u2069]/g);
  const rtlOverrideCount = rtlOverrideMatches ? rtlOverrideMatches.length : 0;

  const { stackedCount, nonArabicCombiningCount } = countStackedZalgoMarks(text);
  const combiningCount = Math.max(stackedCount, nonArabicCombiningCount);

  if (text.includes(ANTI_BUG_TEST_MARKER)) {
    return {
      isBug: true,
      reason: 'Targeted Crash-Bug / Virtex Payload (Safe Shield Probe)',
      category: 'test_probe',
      score: 100,
      charLength,
      zeroWidthCount,
      combiningCount,
      isTestPayload: true,
    };
  }

  if (zeroWidthCount >= 45 || rtlOverrideCount >= 18) {
    return {
      isBug: true,
      reason: `Zero-Width / Bidi RTL Crash Flood (${zeroWidthCount} hidden / ${rtlOverrideCount} RTL overrides)`,
      category: 'unicode_flood',
      score: 96,
      charLength,
      zeroWidthCount,
      combiningCount,
    };
  }

  // Flag genuine Zalgo bombs (stacked >= 3 marks per base char OR heavy non-Arabic combining spam),
  // while NEVER false-positiving on normal Quranic/Arabic/Urdu diacritics (Zabar, Zer, Pesh, Tashdeed).
  if (stackedCount >= 40 || nonArabicCombiningCount >= 60) {
    return {
      isBug: true,
      reason: `Zalgo / Combining Diacritic Crash Bomb (${combiningCount} stacked marks)`,
      category: 'unicode_flood',
      score: 94,
      charLength,
      zeroWidthCount,
      combiningCount,
    };
  }

  if (isOversizedVirtexTextFlood(text)) {
    return {
      isBug: true,
      reason: `Oversized Text Crash Flood (${charLength.toLocaleString()} characters)`,
      category: 'unicode_flood',
      score: 90,
      charLength,
      zeroWidthCount,
      combiningCount,
    };
  }

  // Repeated symbol run (>= 500 identical non-whitespace chars) or extreme blank-line virtex (>= 450 blank lines)
  if (/(\S)\1{499,}/u.test(text) || /(?:\r?\n){450,}/.test(text)) {
    return {
      isBug: true,
      reason: 'Repeated Character / Blank-Line Virtex Flood',
      category: 'unicode_flood',
      score: 88,
      charLength,
      zeroWidthCount,
      combiningCount,
    };
  }

  if (!rawMsgObj || typeof rawMsgObj !== 'object') {
    return {
      isBug: false,
      score: 0,
      charLength,
      zeroWidthCount,
      combiningCount,
    };
  }

  // Check wrapper nesting depth bomb
  const wrapperDepth = countWrapperDepth(rawMsgObj);
  if (wrapperDepth >= 6) {
    return {
      isBug: true,
      reason: `Deeply Nested Protobuf Wrapper Crash Bomb (depth ${wrapperDepth})`,
      category: 'nested_proto_bomb',
      score: 97,
      charLength,
      zeroWidthCount,
      combiningCount,
    };
  }

  const inner = unwrapInnerMessage(rawMsgObj);
  if (inner && typeof inner === 'object') {
    // 1. Check Mention Bombs & Quoted-Message Crash Bombs across all contextInfo blocks
    const ctxInfos = extractAllContextInfos(inner);
    for (const ctx of ctxInfos) {
      const mentioned = Array.isArray(ctx.mentionedJid) ? ctx.mentionedJid : [];
      const groupMentions = Array.isArray(ctx.groupMentions) ? ctx.groupMentions : [];
      if (mentioned.length >= 80 || groupMentions.length >= 40) {
        return {
          isBug: true,
          reason: `Targeted Mention-Bomb UI Freeze Exploit (${mentioned.length} JID mentions)`,
          category: 'mention_bomb',
          score: 98,
          charLength: mentioned.length,
          zeroWidthCount,
          combiningCount,
        };
      }
      if (depth < 2 && ctx.quotedMessage && typeof ctx.quotedMessage === 'object') {
        const quotedInspection = inspectBugMessagePayload('', ctx.quotedMessage, depth + 1);
        if (quotedInspection.isBug) {
          return {
            ...quotedInspection,
            reason: `Quoted-Message Crash Exploit (${quotedInspection.reason})`,
            score: Math.max(95, quotedInspection.score),
          };
        }
      }
    }

    // 2. Contact / vCard Array Bombs
    const vcard = String(inner.contactMessage?.vcard || '');
    const contactDisplayName = String(inner.contactMessage?.displayName || '');
    const contactsArr = Array.isArray(inner.contactsArrayMessage?.contacts)
      ? inner.contactsArrayMessage.contacts
      : [];
    let totalContactsVcardLen = vcard.length;
    for (const c of contactsArr.slice(0, 120)) {
      totalContactsVcardLen += String(c?.vcard || '').length;
    }
    if (
      vcard.length >= 18000 ||
      contactDisplayName.length >= 1500 ||
      contactsArr.length >= 60 ||
      totalContactsVcardLen >= 25000
    ) {
      return {
        isBug: true,
        reason: `Oversized vCard / Contacts Crash Bomb (${contactsArr.length || 1} contacts • ${totalContactsVcardLen.toLocaleString()} bytes)`,
        category: 'vcard_bomb',
        score: 96,
        charLength: Math.max(charLength, totalContactsVcardLen),
        zeroWidthCount,
        combiningCount,
      };
    }

    // 3. Interactive / NativeFlow / Carousel / List / Buttons / Template Crash Bombs
    const interactive =
      inner.interactiveMessage ||
      inner.viewOnceMessage?.message?.interactiveMessage ||
      inner.viewOnceMessageV2?.message?.interactiveMessage;
    if (interactive && typeof interactive === 'object') {
      const nf = interactive.nativeFlowMessage;
      const carousel = interactive.carouselMessage;
      const bodyText = String(interactive.body?.text || '');
      const headerTitle = String(interactive.header?.title || '') + String(interactive.header?.subtitle || '');
      const footerText = String(interactive.footer?.text || '');
      if (bodyText.length >= 4000 || headerTitle.length >= 2500 || footerText.length >= 2500) {
        return {
          isBug: true,
          reason: 'Interactive Message Header/Body Overflow Crash Exploit',
          category: 'interactive_crash',
          score: 97,
          charLength: bodyText.length + headerTitle.length,
          zeroWidthCount,
          combiningCount,
        };
      }
      if (nf && typeof nf === 'object') {
        const nfButtons = Array.isArray(nf.buttons) ? nf.buttons : [];
        const msgParamsJson = String(nf.messageParamsJson || '');
        let totalParamsLen = msgParamsJson.length;
        let maxSingleBtnLen = 0;
        for (const btn of nfButtons.slice(0, 50)) {
          const pLen = String(btn?.buttonParamsJson || '').length + String(btn?.name || '').length;
          totalParamsLen += pLen;
          if (pLen > maxSingleBtnLen) maxSingleBtnLen = pLen;
        }
        if (nfButtons.length > 15 || maxSingleBtnLen >= 3000 || totalParamsLen >= 6000) {
          return {
            isBug: true,
            reason: `NativeFlow JSON Parameter Crash Exploit (${nfButtons.length} buttons • ${totalParamsLen.toLocaleString()} JSON bytes)`,
            category: 'interactive_crash',
            score: 99,
            charLength: totalParamsLen,
            zeroWidthCount,
            combiningCount,
          };
        }
      }
      if (carousel && typeof carousel === 'object') {
        const cards = Array.isArray(carousel.cards) ? carousel.cards : [];
        if (cards.length > 12) {
          return {
            isBug: true,
            reason: `Interactive Carousel Card Flood Exploit (${cards.length} cards)`,
            category: 'interactive_crash',
            score: 97,
            charLength: cards.length,
            zeroWidthCount,
            combiningCount,
          };
        }
      }
    }

    const listMsg = inner.listMessage;
    if (listMsg && typeof listMsg === 'object') {
      const sections = Array.isArray(listMsg.sections) ? listMsg.sections : [];
      let totalRows = 0;
      let maxRowTextLen = 0;
      for (const sec of sections.slice(0, 50)) {
        const rows = Array.isArray(sec?.rows) ? sec.rows : [];
        totalRows += rows.length;
        for (const r of rows.slice(0, 100)) {
          const rLen =
            String(r?.title || '').length +
            String(r?.description || '').length +
            String(r?.rowId || '').length;
          if (rLen > maxRowTextLen) maxRowTextLen = rLen;
        }
      }
      const listTitleLen =
        String(listMsg.title || '').length +
        String(listMsg.description || '').length +
        String(listMsg.footerText || '').length;
      if (sections.length > 20 || totalRows > 60 || maxRowTextLen >= 2000 || listTitleLen >= 4000) {
        return {
          isBug: true,
          reason: `ListMessage UI Overflow Crash Exploit (${sections.length} sections • ${totalRows} rows)`,
          category: 'interactive_crash',
          score: 97,
          charLength: Math.max(charLength, listTitleLen, maxRowTextLen),
          zeroWidthCount,
          combiningCount,
        };
      }
    }

    const btnMsg = inner.buttonsMessage || inner.templateMessage?.hydratedTemplate || inner.templateMessage?.hydratedFourRowTemplate;
    if (btnMsg && typeof btnMsg === 'object') {
      const btns = Array.isArray(btnMsg.buttons)
        ? btnMsg.buttons
        : Array.isArray(btnMsg.hydratedButtons)
          ? btnMsg.hydratedButtons
          : [];
      const btnTextLen =
        String(btnMsg.contentText || btnMsg.hydratedContentText || '').length +
        String(btnMsg.footerText || btnMsg.hydratedFooterText || '').length +
        String(btnMsg.hydratedTitleText || '').length;
      if (btns.length > 15 || btnTextLen >= 4500) {
        return {
          isBug: true,
          reason: `Buttons/Template UI Crash Exploit (${btns.length} buttons • ${btnTextLen} chars)`,
          category: 'interactive_crash',
          score: 96,
          charLength: btnTextLen,
          zeroWidthCount,
          combiningCount,
        };
      }
    }

    // 4. Location / LiveLocation Crash Bombs
    const locMsg = inner.locationMessage || inner.liveLocationMessage;
    if (locMsg && typeof locMsg === 'object') {
      const locMetaLen =
        String(locMsg.name || '').length +
        String(locMsg.address || '').length +
        String(locMsg.comment || '').length +
        String(locMsg.caption || '').length;
      const thumbBytes = measureBinaryOrBase64Size(locMsg.jpegThumbnail);
      if (locMetaLen >= 2000 || thumbBytes >= 250000) {
        return {
          isBug: true,
          reason: `Location / Map Thumbnail Crash Bomb (${locMetaLen} meta chars • ${thumbBytes.toLocaleString()} thumb bytes)`,
          category: 'location_bomb',
          score: 96,
          charLength: Math.max(locMetaLen, thumbBytes),
          zeroWidthCount,
          combiningCount,
        };
      }
    }

    // 5. Media / Document / Audio / Video Metadata & Memory Allocation Crash Bombs
    const mediaMsg =
      inner.documentMessage ||
      inner.imageMessage ||
      inner.videoMessage ||
      inner.audioMessage ||
      inner.stickerMessage ||
      inner.ptvMessage;
    if (mediaMsg && typeof mediaMsg === 'object') {
      const fileNameLen = String(mediaMsg.fileName || '').length;
      const titleLen = String(mediaMsg.title || '').length;
      const captionStr = String(mediaMsg.caption || '');
      const captionLen = captionStr.length;
      const pageCount = parseNumericField(mediaMsg.pageCount);
      const fileLength = parseNumericField(mediaMsg.fileLength);
      const durationSec = parseNumericField(mediaMsg.seconds);
      const thumbBytes = measureBinaryOrBase64Size(mediaMsg.jpegThumbnail);
      const captionIsCrashFlood = captionLen >= 10000 && isOversizedVirtexTextFlood(captionStr);

      if (
        fileNameLen >= 1200 ||
        titleLen >= 1200 ||
        captionIsCrashFlood ||
        pageCount >= 50000 ||
        fileLength >= 1_500_000_000 ||
        durationSec >= 86400 * 7 ||
        thumbBytes >= 350000
      ) {
        return {
          isBug: true,
          reason: `Media/Document Allocation Crash Exploit (fileLen=${fileLength.toLocaleString()} • pages=${pageCount} • name=${fileNameLen} chars)`,
          category: 'media_alloc_bomb',
          score: 97,
          charLength: Math.max(fileNameLen, titleLen, captionLen),
          zeroWidthCount,
          combiningCount,
        };
      }
    }

    // 6. Poll / Order / Product / Payment / Call / Event Crash Bombs
    const pollMsg =
      inner.pollCreationMessage ||
      inner.pollCreationMessageV2 ||
      inner.pollCreationMessageV3;
    if (pollMsg && typeof pollMsg === 'object') {
      const opts = Array.isArray(pollMsg.options) ? pollMsg.options : [];
      let totalOptChars = String(pollMsg.name || '').length;
      let maxOptLen = 0;
      for (const o of opts.slice(0, 60)) {
        const len = String(o?.optionName || '').length;
        totalOptChars += len;
        if (len > maxOptLen) maxOptLen = len;
      }
      if (opts.length > 25 || maxOptLen >= 1200 || totalOptChars >= 5000) {
        return {
          isBug: true,
          reason: `Poll Creation Overflow Crash Exploit (${opts.length} options • ${totalOptChars} chars)`,
          category: 'system_call_order_bomb',
          score: 95,
          charLength: totalOptChars,
          zeroWidthCount,
          combiningCount,
        };
      }
    }

    const sysObj =
      inner.orderMessage ||
      inner.productMessage?.product ||
      inner.invoiceMessage ||
      inner.paymentInviteMessage ||
      inner.scheduledCallCreationMessage ||
      inner.callLogMesssage ||
      inner.eventMessage ||
      inner.newsletterAdminInviteMessage;
    if (sysObj && typeof sysObj === 'object') {
      const combinedSysText =
        String(sysObj.orderTitle || '') +
        String(sysObj.message || '') +
        String(sysObj.token || '') +
        String(sysObj.title || '') +
        String(sysObj.description || '') +
        String(sysObj.name || '');
      const sysThumbBytes = measureBinaryOrBase64Size(sysObj.thumbnail);
      if (combinedSysText.length >= 2000 || sysThumbBytes >= 250000) {
        return {
          isBug: true,
          reason: `Order / Call / System UI Crash Exploit (${combinedSysText.length} chars)`,
          category: 'system_call_order_bomb',
          score: 96,
          charLength: combinedSysText.length,
          zeroWidthCount,
          combiningCount,
        };
      }
    }
  }

  // 7. Total non-binary structural protobuf size bomb check (catches unknown/custom crash nodes
  //    without falsely penalizing normal video/photo jpegThumbnail Buffers or normal long text!)
  try {
    const structuralLen = measureNonBinaryProtobufSize(rawMsgObj);
    if (structuralLen >= 35000) {
      return {
        isBug: true,
        reason: `Oversized Protobuf Crash Payload (${structuralLen.toLocaleString()} bytes)`,
        category: 'nested_proto_bomb',
        score: 95,
        charLength: Math.max(charLength, structuralLen),
        zeroWidthCount,
        combiningCount,
        payloadBytes: structuralLen,
      };
    }
  } catch {}

  return {
    isBug: false,
    score: 0,
    charLength,
    zeroWidthCount,
    combiningCount,
  };
}

/**
 * Detects targeted `.bug <number>` rapid multi-message flood bursts from an external sender.
 * Bug bots typically blast 5–30 heavy packets within a few seconds to freeze the victim's phone.
 */
export function evaluateBugBotBurst(
  tracker: Map<string, BugBurstState>,
  senderKey: string,
  payloadBytes: number,
  nowMs = Date.now()
): { isBurstBug: boolean; count: number; totalBytes: number; reason?: string } {
  const key = String(senderKey || '').trim();
  if (!key) {
    return { isBurstBug: false, count: 0, totalBytes: 0 };
  }

  const WINDOW_MS = 6000;
  const prev = tracker.get(key);
  const isExpired = !prev || nowMs - prev.firstAt > WINDOW_MS;

  const isHeavyPacket = payloadBytes >= 1800;
  const nextState: BugBurstState = isExpired
    ? {
        count: 1,
        heavyCount: isHeavyPacket ? 1 : 0,
        totalBytes: Math.max(0, payloadBytes),
        firstAt: nowMs,
      }
    : {
        count: prev.count + 1,
        heavyCount: prev.heavyCount + (isHeavyPacket ? 1 : 0),
        totalBytes: prev.totalBytes + Math.max(0, payloadBytes),
        firstAt: prev.firstAt,
      };

  tracker.set(key, nextState);
  if (tracker.size > 1000) {
    const oldestKey = tracker.keys().next().value;
    if (oldestKey) tracker.delete(oldestKey);
  }

  // Trigger ONLY on heavy suspicious bug-bot flood bursts (never on normal rapid chat or normal media albums):
  // >= 4 heavy suspicious packets (>= 1.8KB each) totaling >= 9KB within 6s, OR >= 6 packets totaling >= 16KB within 6s
  if (
    (nextState.heavyCount >= 4 && nextState.totalBytes >= 9000) ||
    (nextState.count >= 6 && nextState.totalBytes >= 16000)
  ) {
    return {
      isBurstBug: true,
      count: nextState.count,
      totalBytes: nextState.totalBytes,
      reason: `Targeted Bug-Bot Rapid Flood Attack (${nextState.count} packets • ${nextState.totalBytes.toLocaleString()} bytes in ${Math.max(1, Math.round((nowMs - nextState.firstAt) / 1000))}s)`,
    };
  }

  return {
    isBurstBug: false,
    count: nextState.count,
    totalBytes: nextState.totalBytes,
  };
}

export function shouldInspectForAntiBug(
  prefs: Pick<SessionFeaturePrefs, 'antiBug' | 'antiBugScope'>,
  remoteJid: string | null | undefined
): boolean {
  if (!prefs.antiBug) return false;
  const jid = String(remoteJid || '').trim();
  if (!jid || jid === 'status@broadcast' || jid.endsWith('@broadcast') || jid.endsWith('@newsletter')) {
    return false;
  }
  const isGroup = jid.endsWith('@g.us');
  if (prefs.antiBugScope === 'dm' && isGroup) return false;
  if (prefs.antiBugScope === 'group' && !isGroup) return false;
  return true;
}

export function applyAntiBugCommandAction(
  current: Pick<SessionFeaturePrefs, 'antiBug' | 'antiBugAction' | 'antiBugScope'>,
  rawArgs: string
): {
  action: 'status' | 'update' | 'test' | 'invalid';
  patch?: Partial<Pick<SessionFeaturePrefs, 'antiBug' | 'antiBugAction' | 'antiBugScope'>>;
} {
  const clean = String(rawArgs || '').trim();
  if (!clean) {
    return { action: 'status' };
  }

  const tokens = clean.split(/\s+/).filter(Boolean).map((t) => t.toLowerCase());
  const sub = tokens[0] || '';
  const arg2 = tokens[1] || '';

  if (['status', 'info', 'check', 'get', 'help'].includes(sub)) {
    return { action: 'status' };
  }

  if (['test', 'probe', 'demo', 'try'].includes(sub)) {
    return { action: 'test' };
  }

  if (['off', 'disable', '0', 'false', 'stop'].includes(sub)) {
    return { action: 'update', patch: { antiBug: false } };
  }

  const parseActionWord = (w: string): 'delete' | 'warn' | 'kick' | 'block' | null => {
    if (w === 'delete' || w === 'del') return 'delete';
    if (w === 'warn' || w === 'warning') return 'warn';
    if (w === 'kick' || w === 'remove') return 'kick';
    if (w === 'block' || w === 'ban') return 'block';
    return null;
  };

  const parseScopeWord = (w: string): 'all' | 'dm' | 'group' | null => {
    if (['dm', 'dms', 'private', 'inbox', 'pm'].includes(w)) return 'dm';
    if (['group', 'groups', 'gc'].includes(w)) return 'group';
    if (['all', 'both', 'everywhere'].includes(w)) return 'all';
    return null;
  };

  if (['on', 'enable', '1', 'true', 'start'].includes(sub)) {
    const patch: Partial<Pick<SessionFeaturePrefs, 'antiBug' | 'antiBugAction' | 'antiBugScope'>> = {
      antiBug: true,
    };
    const act = parseActionWord(arg2);
    const scp = parseScopeWord(arg2);
    if (act) patch.antiBugAction = act;
    if (scp) patch.antiBugScope = scp;
    return { action: 'update', patch };
  }

  const directAct = parseActionWord(sub);
  if (directAct) {
    const patch: Partial<Pick<SessionFeaturePrefs, 'antiBug' | 'antiBugAction' | 'antiBugScope'>> = {
      antiBug: true,
      antiBugAction: directAct,
    };
    const scp = parseScopeWord(arg2);
    if (scp) patch.antiBugScope = scp;
    return { action: 'update', patch };
  }

  const directScp = parseScopeWord(sub);
  if (directScp) {
    const patch: Partial<Pick<SessionFeaturePrefs, 'antiBug' | 'antiBugAction' | 'antiBugScope'>> = {
      antiBug: true,
      antiBugScope: directScp,
    };
    const act = parseActionWord(arg2);
    if (act) patch.antiBugAction = act;
    return { action: 'update', patch };
  }

  return { action: 'invalid' };
}

export function formatAntiBugMenuMessage(params: {
  prefs: SessionFeaturePrefs;
  prefix: string;
  botName: string;
}): string {
  const { prefs, prefix: p, botName } = params;
  const scopeLabel =
    prefs.antiBugScope === 'dm'
      ? 'DM Only'
      : prefs.antiBugScope === 'group'
        ? 'Groups Only'
        : 'DM + Groups';
  const actionLabel =
    prefs.antiBugAction === 'kick'
      ? '🚫 Purge Phone + Kick (Group) / Auto-Block (DM)'
      : prefs.antiBugAction === 'block'
        ? '🔒 Purge Phone + Warn + Auto-Block Attacker'
        : prefs.antiBugAction === 'delete'
          ? '🗑️ Purge & Delete Bug Message Silently'
          : '⚠️ Purge Phone + Auto-Block High-Severity DM Crash + Alert';

  return (
    `╭━━━〔 🛡️ *ANTI-CRASH & ANTI-BUG SHIELD (${botName.toUpperCase()})* 〕━━━┈⊷\n` +
    `┃ 📡 *Status:* ${prefs.antiBug ? '✅ ON' : '❌ OFF'}\n` +
    `┃ ⚡ *Action:* ${actionLabel}\n` +
    `┃ 🎯 *Chats:* ${scopeLabel}\n` +
    `┃ 🧬 *Blocks:* Targeted .bug <num> Bots • NativeFlow/Button Crash\n` +
    `┃ 🛡️ *Blocks:* Mention Bombs • vCard/Location/2GB Media • Virtex/Zalgo\n` +
    `┃ 📲 *Phone Sync:* Purges crash node via App-State & Auto-Blocks DM Attacker\n` +
    `╰━━━━━━━━━━━━━━━━━━┈⊷\n\n` +
    `📌 *Commands:*\n` +
    `• *${p}antibug on* / *off* — Turn Anti-Crash Shield ON/OFF\n` +
    `• *${p}antibug block* — Purge bug from phone + auto-block attacker\n` +
    `• *${p}antibug warn* — Purge bug + send shield alert card\n` +
    `• *${p}antibug kick* — Purge bug + kick attacker from group\n` +
    `• *${p}antibug delete* — Silently purge & delete bug message\n` +
    `• *${p}antibug dm* / *group* / *all* — Choose chat scope\n` +
    `• *${p}bug* or *${p}bug <number>* — Test Anti-Bug live with a safe crash-probe!`
  );
}

/**
 * Strips Unicode variation selectors (FE0F / FE0E) so equivalent emojis across Android,
 * iOS, and WhatsApp Web (e.g. `❤` vs `❤️`, `⚡` vs `⚡️`) always match reliably.
 */
export function normalizeEmojiForMatch(raw: string | null | undefined): string {
  if (!raw || typeof raw !== 'string') return '';
  return raw.replace(/[\uFE0E\uFE0F]/g, '').trim();
}

/**
 * Parses space/comma-separated or adjacent emoji clusters (e.g. `👀 🔥 ❤️` or `👀🔥🔓`)
 * into a clean deduplicated list of emoji strings (capped at 20).
 */
export function parseEmojiListInput(raw: string | null | undefined): string[] {
  if (!raw || typeof raw !== 'string') return [];
  const trimmed = raw.trim();
  if (!trimmed) return [];

  const tokens: string[] = [];
  const SegmenterCtor = (Intl as any)?.Segmenter;
  if (typeof SegmenterCtor === 'function') {
    const seg = new SegmenterCtor('en', { granularity: 'grapheme' });
    for (const part of seg.segment(trimmed)) {
      const g = String(part?.segment || '').trim();
      if (!g || /^[\s,|/;]+$/.test(g)) continue;
      // Ignore plain ASCII letters/digits so words like "emoji" aren't treated as trigger emojis
      if (/^[a-zA-Z0-9._-]+$/.test(g)) continue;
      tokens.push(g);
    }
  } else {
    for (const piece of trimmed.split(/[\s,|/;]+/)) {
      const g = piece.trim();
      if (!g || /^[a-zA-Z0-9._-]+$/.test(g)) continue;
      tokens.push(g);
    }
  }

  const seen = new Set<string>();
  const unique: string[] = [];
  for (const t of tokens) {
    const norm = normalizeEmojiForMatch(t);
    if (!norm || seen.has(norm)) continue;
    seen.add(norm);
    unique.push(t);
    if (unique.length >= 20) break;
  }
  return unique;
}

/**
 * Returns true if the given reaction emoji should trigger secret View-Once recovery to private DM.
 */
export function matchesViewOnceReactEmoji(
  emoji: string | null | undefined,
  prefs: Pick<SessionFeaturePrefs, 'vvReactEnabled' | 'vvReactEmojis'>
): boolean {
  if (!prefs?.vvReactEnabled) return false;
  const incomingNorm = normalizeEmojiForMatch(emoji);
  if (!incomingNorm) return false;
  const list =
    Array.isArray(prefs.vvReactEmojis) && prefs.vvReactEmojis.length > 0
      ? prefs.vvReactEmojis
      : DEFAULT_VV_REACT_EMOJIS;
  return list.some((e) => normalizeEmojiForMatch(e) === incomingNorm);
}

export interface AutoVvCommandResult {
  action: 'status' | 'update' | 'invalid';
  patch?: Partial<Pick<SessionFeaturePrefs, 'autoVv' | 'autoVvTarget' | 'vvReactEnabled' | 'vvReactEmojis'>>;
  summary?: string;
}

export function applyAutoVvCommandAction(
  prefs: SessionFeaturePrefs,
  rawArgs: string
): AutoVvCommandResult {
  const trimmed = String(rawArgs || '').trim();
  if (!trimmed || trimmed.toLowerCase() === 'status') {
    return { action: 'status' };
  }

  const parts = trimmed.split(/\s+/).filter(Boolean);
  const sub = (parts[0] || '').toLowerCase();
  const arg2 = (parts[1] || '').toLowerCase();
  const restAfterFirst = trimmed.slice(parts[0].length).trim();

  const parseDest = (word: string): 'dm' | 'chat' | null => {
    if (['dm', 'pm', 'self', 'inbox', 'private', 'personal'].includes(word)) return 'dm';
    if (['chat', 'here', 'same', 'group', 'gc'].includes(word)) return 'chat';
    return null;
  };

  if (sub === 'on' || sub === 'enable' || sub === '1' || sub === 'true') {
    const dest = parseDest(arg2);
    const finalTarget = dest || prefs.autoVvTarget || 'dm';
    const patch: Partial<Pick<SessionFeaturePrefs, 'autoVv' | 'autoVvTarget'>> = dest
      ? { autoVv: true, autoVvTarget: dest }
      : { autoVv: true };
    return {
      action: 'update',
      patch,
      summary:
        finalTarget === 'dm'
          ? '✅ *Auto View-Once Saver ON (Private DM / Inbox)*\nAb har aane wali view-once photo, video aur voice note khud-ba-khud *aapki private DM* mein save ho jayegi!'
          : '✅ *Auto View-Once Saver ON (Same Chat)*\nAb har aane wali view-once photo, video aur voice note khud-ba-khud *usi chat mein* reveal ho jayegi!',
    };
  }

  if (sub === 'off' || sub === 'disable' || sub === '0' || sub === 'false') {
    return {
      action: 'update',
      patch: { autoVv: false },
      summary:
        '❌ *Auto View-Once Saver Disabled.*\n_(Note: Secret Emoji Reaction recovery still works if enabled — check *.autovv*.)_',
    };
  }

  const directDest = parseDest(sub);
  if (directDest) {
    return {
      action: 'update',
      patch: { autoVv: true, autoVvTarget: directDest },
      summary:
        directDest === 'dm'
          ? '✅ *Auto View-Once ON (Private DM / Inbox)* — Har incoming view-once media secretly *aapke private DM* mein aa jayega!'
          : '✅ *Auto View-Once ON (Same Chat)* — Har incoming view-once media *usi chat mein* reveal ho jayega!',
    };
  }

  if (['react', 'emoji', 'emojis', 'reaction'].includes(sub)) {
    if (!restAfterFirst) {
      return { action: 'status' };
    }
    if (['on', 'enable', '1', 'true'].includes(arg2)) {
      return {
        action: 'update',
        patch: { vvReactEnabled: true },
        summary: `✅ *Secret View-Once Emoji Saver ON!*\nAb kisi bhi view-once par in emojis (${(prefs.vvReactEmojis || DEFAULT_VV_REACT_EMOJIS).join(' ')}) se react karein to media *aapki private DM* mein aa jayega.`,
      };
    }
    if (['off', 'disable', '0', 'false'].includes(arg2)) {
      return {
        action: 'update',
        patch: { vvReactEnabled: false },
        summary: '❌ *Secret View-Once Emoji Saver Disabled.*',
      };
    }
    if (['reset', 'default'].includes(arg2)) {
      return {
        action: 'update',
        patch: { vvReactEnabled: true, vvReactEmojis: [...DEFAULT_VV_REACT_EMOJIS] },
        summary: `✅ *View-Once Trigger Emojis Reset to Default!*\n${DEFAULT_VV_REACT_EMOJIS.join(' ')}`,
      };
    }
    const parsedEmojis = parseEmojiListInput(restAfterFirst);
    if (parsedEmojis.length > 0) {
      return {
        action: 'update',
        patch: { vvReactEnabled: true, vvReactEmojis: parsedEmojis },
        summary: `✅ *Secret View-Once Trigger Emojis Updated!*\n${parsedEmojis.join(' ')}\n\nAb kisi bhi view-once par in mein se koi emoji react karein to wo media *aapki private DM* mein aa jayega!`,
      };
    }
    return { action: 'invalid' };
  }

  return { action: 'invalid' };
}

export function formatAutoVvMenuMessage(params: {
  prefs: SessionFeaturePrefs;
  prefix: string;
  botName: string;
}): string {
  const { prefs, prefix: p, botName } = params;
  const emojis =
    Array.isArray(prefs.vvReactEmojis) && prefs.vvReactEmojis.length > 0
      ? prefs.vvReactEmojis
      : DEFAULT_VV_REACT_EMOJIS;
  return (
    `╭━━━〔 🔓 *VIEW-ONCE SUITE (${botName.toUpperCase()})* 〕━━━┈⊷\n` +
    `┃ 📡 *Auto-VV Status:* ${prefs.autoVv ? '✅ ON' : '❌ OFF'}\n` +
    `┃ 🎯 *Auto-VV Target:* ${prefs.autoVvTarget === 'dm' ? '📩 Private DM / Inbox' : '💬 Same Chat / Group'}\n` +
    `┃ 👀 *Emoji React Saver:* ${prefs.vvReactEnabled ? '✅ ON (Private DM)' : '❌ OFF'}\n` +
    `┃ ✨ *Trigger Emojis:* ${emojis.join(' ')}\n` +
    `┃ 🖼️ *Media:* Photos • Videos • Voice Notes • Stickers\n` +
    `╰━━━━━━━━━━━━━━━━━━┈⊷\n\n` +
    `📌 *How to Use View-Once Commands:*\n` +
    `• *${p}vv* (reply) — Same chat mein view-once reveal karein\n` +
    `• *${p}vv2* (reply) — Private Inbox / DM mein view-once save karein\n` +
    `• *React with ${emojis.slice(0, 5).join(' ')}* on any View-Once — Silently aapke Private DM mein aa jayega!\n\n` +
    `⚙️ *Auto-VV Controls:*\n` +
    `• *${p}autovv on dm* / *${p}autovv private* — Auto save to Private DM\n` +
    `• *${p}autovv on chat* / *${p}autovv chat* — Auto reveal in Same Chat\n` +
    `• *${p}autovv off* — Auto-VV band karein\n` +
    `• *${p}autovv emoji 👀 🔥 ❤️* — Custom trigger emojis set karein\n` +
    `• *${p}autovv react on* / *off* — Emoji react saver ON/OFF karein`
  );
}
