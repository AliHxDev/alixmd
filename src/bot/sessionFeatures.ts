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
 */

export interface SessionFeaturePrefs {
  autoStatusView: boolean;
  autoStatusReact: boolean;
  autoStatusEmoji: string;
  antiDelete: boolean;
  antiDeleteTarget: 'dm' | 'chat';
  antiCall: boolean;
  antiCallAction: 'reject' | 'block';
  alwaysOnline: boolean;
  autoTyping: boolean;
  autoRecord: boolean;
  autoTiktok: boolean;
  autoTiktokScope: 'all' | 'dm' | 'group';
  customPrefix: string;
  customBotName: string;
  customOwnerName: string;
}

export const DEFAULT_SESSION_FEATURE_PREFS: SessionFeaturePrefs = {
  autoStatusView: false,
  autoStatusReact: false,
  autoStatusEmoji: '💚',
  antiDelete: false,
  antiDeleteTarget: 'dm',
  antiCall: false,
  antiCallAction: 'reject',
  alwaysOnline: false,
  autoTyping: false,
  autoRecord: false,
  autoTiktok: true,
  autoTiktokScope: 'all',
  customPrefix: '',
  customBotName: '',
  customOwnerName: '',
};

export function normalizeSessionFeaturePrefs(
  raw?: Partial<SessionFeaturePrefs> | Record<string, any> | null
): SessionFeaturePrefs {
  const src = raw && typeof raw === 'object' ? raw : {};
  const emoji = typeof src.autoStatusEmoji === 'string' && src.autoStatusEmoji.trim()
    ? Array.from(src.autoStatusEmoji.trim()).slice(0, 4).join('')
    : DEFAULT_SESSION_FEATURE_PREFS.autoStatusEmoji;

  const scope =
    src.autoTiktokScope === 'dm' || src.autoTiktokScope === 'group'
      ? src.autoTiktokScope
      : 'all';

  return {
    autoStatusView: Boolean(src.autoStatusView),
    autoStatusReact: Boolean(src.autoStatusReact),
    autoStatusEmoji: emoji,
    antiDelete: Boolean(src.antiDelete),
    antiDeleteTarget: src.antiDeleteTarget === 'chat' ? 'chat' : 'dm',
    antiCall: Boolean(src.antiCall),
    antiCallAction: src.antiCallAction === 'block' ? 'block' : 'reject',
    alwaysOnline: Boolean(src.alwaysOnline),
    autoTyping: Boolean(src.autoTyping),
    autoRecord: Boolean(src.autoRecord),
    autoTiktok: src.autoTiktok === undefined ? DEFAULT_SESSION_FEATURE_PREFS.autoTiktok : Boolean(src.autoTiktok),
    autoTiktokScope: scope,
    customPrefix: typeof src.customPrefix === 'string' ? src.customPrefix.trim().slice(0, 3) : '',
    customBotName: typeof src.customBotName === 'string' ? src.customBotName.trim().slice(0, 36) : '',
    customOwnerName: typeof src.customOwnerName === 'string' ? src.customOwnerName.trim().slice(0, 36) : '',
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
  | 'alwaysonline'
  | 'autotyping'
  | 'autorecord'
  | 'autotiktok'
  | 'setprefix'
  | 'setbotname'
  | 'setownername'
  | 'mybot';

export interface ParsedSessionFeatureCommand {
  matched: boolean;
  type?: SessionFeatureCommandType;
  subCommand?: string;
  rawArgs?: string;
  args?: string[];
  ownerOnly?: boolean;
}

/**
 * Matches all 6 pro-feature commands using the user's effective prefix (plus '.' fallback for setprefix/mybot).
 */
export function parseSessionFeatureCommand(
  rawText: string | null | undefined,
  configuredPrefix: string = '.'
): ParsedSessionFeatureCommand {
  if (!rawText || typeof rawText !== 'string') {
    return { matched: false };
  }

  const normalized = rawText.trim().replace(/^[\u06d4\u3002\uff0e]/, '.');
  const lower = normalized.toLowerCase();
  const prefix = (configuredPrefix || '.').toLowerCase();

  let body = '';
  let usedFallbackDot = false;
  if (lower.startsWith(prefix)) {
    body = normalized.slice(prefix.length).trim();
  } else if (prefix !== '.' && lower.startsWith('.')) {
    body = normalized.slice(1).trim();
    usedFallbackDot = true;
  } else {
    return { matched: false };
  }

  if (!body) return { matched: false };

  const firstSpace = body.search(/\s+/);
  const cmd = (firstSpace >= 0 ? body.slice(0, firstSpace) : body).toLowerCase();
  const rawArgs = firstSpace >= 0 ? body.slice(firstSpace).trim() : '';
  const args = rawArgs ? rawArgs.split(/\s+/).filter(Boolean) : [];

  // When a user has a custom prefix (e.g. '!'), still allow '.setprefix' and '.mybot' as an anti-lockout hatch
  if (usedFallbackDot && !['setprefix', 'mybot', 'botsettings'].includes(cmd)) {
    return { matched: false };
  }

  if (cmd === 'autostatus' || cmd === 'astatus') {
    return { matched: true, type: 'autostatus', subCommand: (args[0] || '').toLowerCase(), rawArgs, args, ownerOnly: true };
  }
  if (cmd === 'autoview' || cmd === 'autoviewstatus' || cmd === 'autostatusview') {
    return { matched: true, type: 'autostatus', subCommand: 'view', rawArgs, args: ['view', ...args], ownerOnly: true };
  }
  if (cmd === 'autolike' || cmd === 'autostatusreact' || cmd === 'autolikestatus' || cmd === 'autostatuslike') {
    return { matched: true, type: 'autostatus', subCommand: 'react', rawArgs, args: ['react', ...args], ownerOnly: true };
  }

  if (cmd === 'ss' || cmd === 'save' || cmd === 'savestatus' || cmd === 'getstatus' || cmd === 'statussave') {
    return { matched: true, type: 'savestatus', subCommand: '', rawArgs, args, ownerOnly: false };
  }

  if (cmd === 'antidelete' || cmd === 'antidel') {
    return { matched: true, type: 'antidelete', subCommand: (args[0] || '').toLowerCase(), rawArgs, args, ownerOnly: true };
  }

  if (cmd === 'anticall' || cmd === 'nocall') {
    return { matched: true, type: 'anticall', subCommand: (args[0] || '').toLowerCase(), rawArgs, args, ownerOnly: true };
  }

  if (cmd === 'alwaysonline' || cmd === 'autoonline') {
    return { matched: true, type: 'alwaysonline', subCommand: (args[0] || '').toLowerCase(), rawArgs, args, ownerOnly: true };
  }

  if (cmd === 'autotyping' || cmd === 'atyping') {
    return { matched: true, type: 'autotyping', subCommand: (args[0] || '').toLowerCase(), rawArgs, args, ownerOnly: true };
  }

  if (cmd === 'autorecord' || cmd === 'autorecording' || cmd === 'arecording' || cmd === 'arecord') {
    return { matched: true, type: 'autorecord', subCommand: (args[0] || '').toLowerCase(), rawArgs, args, ownerOnly: true };
  }

  if (cmd === 'autotiktok' || cmd === 'att' || cmd === 'autott' || cmd === 'tiktokauto' || cmd === 'ttauto') {
    return { matched: true, type: 'autotiktok', subCommand: (args[0] || '').toLowerCase(), rawArgs, args, ownerOnly: true };
  }

  if (cmd === 'setprefix' || cmd === 'myprefix') {
    return { matched: true, type: 'setprefix', subCommand: (args[0] || '').toLowerCase(), rawArgs, args, ownerOnly: true };
  }

  if (cmd === 'setbotname' || cmd === 'mybotname') {
    return { matched: true, type: 'setbotname', subCommand: (args[0] || '').toLowerCase(), rawArgs, args, ownerOnly: true };
  }

  if (cmd === 'setownername' || cmd === 'myownername') {
    return { matched: true, type: 'setownername', subCommand: (args[0] || '').toLowerCase(), rawArgs, args, ownerOnly: true };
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

  const ttScopeLabel =
    prefs.autoTiktokScope === 'dm'
      ? 'DM Only'
      : prefs.autoTiktokScope === 'group'
      ? 'Groups Only'
      : 'DM + Groups';

  return `╭━━━〔 ⚙️ *${effectiveBotName.toUpperCase()} SETTINGS* 〕━━━┈⊷
┃ 📡 *Mode:* ${mode === 'private' ? '🔒 PRIVATE' : '🌐 PUBLIC'}
┃ ⌨️ *Prefix:* \`${p}\` ${prefs.customPrefix ? '(Custom)' : '(Default)'}
┃ 🤖 *Bot Name:* ${effectiveBotName}
┃ 👑 *Owner Name:* ${effectiveOwnerName}
┣━━━〔 ⚡ *AUTOMATION & PROTECTION* 〕━━━┈⊷
┃ 🎵 *Auto TikTok HD:* ${onOff(prefs.autoTiktok)} (${ttScopeLabel})
┃ 👁️ *Auto Status View:* ${onOff(prefs.autoStatusView)}
┃ 💖 *Auto Status Like:* ${onOff(prefs.autoStatusReact)} (${prefs.autoStatusEmoji})
┃ 🗑️ *Anti-Delete:* ${onOff(prefs.antiDelete)} (${prefs.antiDeleteTarget === 'dm' ? 'Your DM' : 'Same Chat'})
┃ 📵 *Anti-Call:* ${onOff(prefs.antiCall)} (${prefs.antiCallAction === 'block' ? 'Reject + Block' : 'Reject + Warn'})
┃ 🟢 *Always Online:* ${onOff(prefs.alwaysOnline)}
┃ ✍️ *Auto Typing:* ${onOff(prefs.autoTyping)}
┃ 🎙️ *Auto Recording:* ${onOff(prefs.autoRecord)}
╰━━━━━━━━━━━━━━━━━━┈⊷

📌 *Quick Commands:*
• *${p}autotiktok on/off/dm/group* (or *${p}att on/off*)
• *${p}autostatus on/off* | *${p}autostatus emoji ❤️* | *${p}ss*
• *${p}antidelete on/off/dm/chat*
• *${p}anticall on/off/warn/block*
• *${p}alwaysonline on/off* | *${p}autotyping on/off* | *${p}autorecord on/off*
• *${p}setprefix !* | *${p}setbotname MyBot*
• *${p}private* | *${p}public*`;
}
