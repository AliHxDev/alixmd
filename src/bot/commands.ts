/**
 * Command templates, dynamic registry, and message parser for ALI-MD BOT
 * Active built-in commands: .menu, .swipemenu, and .pair (plus any custom plugins uploaded via Admin Panel).
 */
import { botDb, type DynamicCommandRecord } from '../server/db.ts';
import { formatUptime } from '../utils/format.ts';
import { validatePhoneNumber, sanitizePairingCode, formatPairingCode } from '../utils/phone.ts';
import { executeJsCommand } from '../server/commandRunner.ts';
import {
  FEI_COMMANDS_CATALOG,
  FEI_MENU_SECTIONS,
} from './commandCatalog.ts';

export { formatUptime, FEI_COMMANDS_CATALOG, FEI_MENU_SECTIONS };

export const CONNECTION_WELCOME_IMAGE_URL =
  '/assets/aistudio/media-generation-i-have-provided-you-with-two-p-0-5019ea9d-5025-4684-9024-5178e6421f3a_57c743b8.webp';

export const DEFAULT_MENU_IMAGE_URL = CONNECTION_WELCOME_IMAGE_URL;

export const DEFAULT_RENDER_PAIRING_BASE_URL = 'https://alixmd-7de8.onrender.com';

export const CONNECTION_WELCOME_MESSAGE = `╭━━━〔 ⚡ 𝗠𝗥 𝗔𝗟𝗜 𝗠𝗗 ⚡ 〕━━━┈⊷
┃ 🟢 𝗦𝘁𝗮𝘁𝘂𝘀: 𝗖𝗼𝗻𝗻𝗲𝗰𝘁𝗲𝗱
┃ ⚙️ 𝗦𝘆𝘀𝘁𝗲𝗺: 𝗔𝗰𝘁𝗶𝘃𝗲
┃ 🌐 𝗦𝗲𝗿𝘃𝗲𝗿: 𝗥𝘂𝗻𝗻𝗶𝗻𝗴
┃ 🔥 𝗠𝗼𝗱𝘂𝗹𝗲𝘀: 𝗔𝗰𝘁𝗶𝘃𝗲
╰━━━━━━━━━━━━━━━━━━┈⊷

 ➤ *.𝗺𝗲𝗻𝘂* • *.𝘀𝘄𝗶𝗽𝗲𝗺𝗲𝗻𝘂* • *.𝗽𝗮𝗶𝗿* type karein

╭━━━〔 👑 𝗣𝗢𝗪𝗘𝗥𝗘𝗗 𝗕𝗬 〕━━━┈⊷
┃ 🚀 𝗠𝗥 𝗔𝗟𝗜 𝗠𝗗
╰━━━━━━━━━━━━━━━━━━┈⊷`;

const CATEGORY_ICONS: Record<string, string> = {
  general: '🏠',
  custom: '📦',
};

export function getCategoryIcon(cat: string): string {
  const key = cat.trim().toLowerCase();
  return CATEGORY_ICONS[key] || '📂';
}

export function renderTemplate(
  template: string,
  variables: {
    sender?: string;
    uptime?: string;
    botName?: string;
    prefix?: string;
    ownerName?: string;
  } = {}
): string {
  const sender = variables.sender || 'User';
  const uptime = variables.uptime || '0s';
  const botName = variables.botName || 'ALI-MD BOT';
  const prefix = variables.prefix || '.';
  const ownerName = variables.ownerName || 'ALI-MD Owner';
  const time = new Date().toLocaleTimeString();
  const date = new Date().toLocaleDateString();

  return template
    .replace(/{sender}/gi, sender)
    .replace(/{user}/gi, sender)
    .replace(/{uptime}/gi, uptime)
    .replace(/{botName}/gi, botName)
    .replace(/{bot}/gi, botName)
    .replace(/{prefix}/gi, prefix)
    .replace(/{owner}/gi, ownerName)
    .replace(/{ownerName}/gi, ownerName)
    .replace(/{time}/gi, time)
    .replace(/{date}/gi, date);
}

/**
 * Generates the dynamic WhatsApp Bot Menu showing .menu, .swipemenu, .pair,
 * and any enabled custom commands added in Admin Panel.
 */
export function getMenuMessage(
  userName: string = 'User',
  dynamicCommands?: DynamicCommandRecord[],
  options: {
    prefix?: string;
    botName?: string;
    ownerName?: string;
    uptime?: string;
    status?: string;
    footer?: string;
  } = {}
): string {
  const settings = typeof botDb !== 'undefined' ? botDb.getSettings() : {};
  const prefix = options.prefix || settings.prefix || '.';
  const botName = options.botName || settings.bot_name || 'ALI-MD BOT';
  const ownerName = options.ownerName || settings.owner_name || 'ALI-MD Owner';
  const uptime = options.uptime || '0s';
  const footer = options.footer || settings.response_footer || '⚡ Powered by ALI-MD BOT';
  const now = new Date();
  const dateStr = now.toLocaleDateString('en-GB');
  const timeStr = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });

  const categoriesMap: Record<string, Array<{ name: string; desc: string }>> = {};

  for (const core of FEI_COMMANDS_CATALOG) {
    if (!categoriesMap[core.sectionKey]) {
      categoriesMap[core.sectionKey] = [];
    }
    categoriesMap[core.sectionKey].push({ name: core.name, desc: core.description });
  }

  const rawCustom = dynamicCommands ?? (typeof botDb !== 'undefined' ? botDb.getEnabledCommands() : []);
  const activeCustom = (rawCustom || []).filter((c) => c.enabled !== 0);

  for (const cmd of activeCustom) {
    const cat = cmd.category ? cmd.category.trim() : 'Custom';
    if (!categoriesMap[cat]) {
      categoriesMap[cat] = [];
    }
    const existingIndex = categoriesMap[cat].findIndex((x) => x.name.toLowerCase() === cmd.name.toLowerCase());
    if (existingIndex >= 0) {
      categoriesMap[cat][existingIndex] = {
        name: cmd.name,
        desc: cmd.description || 'Custom command',
      };
    } else {
      categoriesMap[cat].push({
        name: cmd.name,
        desc: cmd.description || 'Custom command',
      });
    }
  }

  const totalCommands = Object.values(categoriesMap).reduce((acc, list) => acc + list.length, 0);
  const totalCategories = Object.keys(categoriesMap).length;

  let menu = `╭━━━〔 ✦ ${botName} ✦ 〕━━━╮
┃
┃ 👋 Hello, ${userName}!
┃ ⚡ Status: Online
┃ ⏱️ Uptime: ${uptime}
┃ 🔧 Prefix: [ ${prefix} ]
┃ 📦 Commands: ${totalCommands}
┃ 📂 Categories: ${totalCategories}
┃ 📅 Date: ${dateStr} | ⏰ ${timeStr}
┃ 👑 Owner: ${ownerName}
┃ 🌐 Mode: Public
┃
╰━━━━━━━━━━━━━━━━━━━━━━╯\n`;

  const sortedCategories = Object.keys(categoriesMap).sort((a, b) => {
    if (a.toLowerCase() === 'general') return -1;
    if (b.toLowerCase() === 'general') return 1;
    return a.localeCompare(b);
  });

  for (const cat of sortedCategories) {
    const icon = getCategoryIcon(cat);
    const catHeader = `┌───⭓ ⚡ ${icon} ${cat.toUpperCase()} COMMANDS ⭓───`;
    const catFooter = `└───────────────────⭓`;

    const items = categoriesMap[cat].map((c) => `│ ⬡ *${prefix}${c.name}*`);
    menu += `\n${catHeader}\n${items.join('\n')}\n${catFooter}\n`;
  }

  menu += `\n╭━━━〔 👑 𝗣𝗢𝗪𝗘𝗥𝗘𝗗 𝗕𝗬 〕━━━┈⊷\n┃ 🚀 *${ownerName.toUpperCase()}*\n┃ 🔍 google.com/search?q=mr+ali+md\n╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┈⊷`;
  menu += `\n\n╭━━━━━━━━━━━━━━━━━━━━━━╮\n┃ ⚡ Type *${prefix}menu*, *${prefix}swipemenu*, or *${prefix}pair*\n┃ 🚀 ${footer}\n╰━━━━━━━━━━━━━━━━━━━━━━╯`;

  return menu.trim();
}

/**
 * Resolves whether a command text targets a specific category section submenu
 * (e.g. ".menu 1", ".menu General", "⚡ Open General", ".menu custom").
 */
export function resolveSectionFromMenuQuery(
  rawText: string | null | undefined,
  customPrefix?: string
): string | null {
  if (!rawText || typeof rawText !== 'string') return null;
  const prefix = customPrefix || (typeof botDb !== 'undefined' ? botDb.getSettings().prefix : null) || '.';
  const resolved = resolveIncomingCommand(rawText.trim(), prefix);
  if (!resolved) return null;

  let activePrefix = '';
  if (resolved.startsWith(prefix)) activePrefix = prefix;
  else if (resolved.startsWith('.')) activePrefix = '.';
  else return null;

  const afterPrefix = resolved.substring(activePrefix.length).trim();
  if (!afterPrefix) return null;

  const tokens = afterPrefix.split(/\s+/);
  let cmd = tokens[0].toLowerCase();
  let argString = tokens.slice(1).join(' ').trim();

  if (/^menu\d+$/.test(cmd)) {
    argString = cmd.replace('menu', '');
    cmd = 'menu';
  } else if (/^allmenu\d+$/.test(cmd)) {
    argString = cmd.replace('allmenu', '');
    cmd = 'menu';
  }

  if ((cmd === 'menu' || cmd === 'allmenu') && argString) {
    const num = parseInt(argString, 10);
    if (!isNaN(num) && num >= 1 && num <= FEI_MENU_SECTIONS.length) {
      return FEI_MENU_SECTIONS[num - 1].key;
    }
    const cleanArg = argString.toLowerCase().trim();
    if (cleanArg === 'custom' || cleanArg === 'custom commands') {
      return 'Custom';
    }
    const exactOrPartial =
      FEI_MENU_SECTIONS.find((s) => s.key.toLowerCase() === cleanArg) ||
      FEI_MENU_SECTIONS.find((s) => s.key.toLowerCase().includes(cleanArg) || cleanArg.includes(s.key.toLowerCase()));
    if (exactOrPartial) {
      return exactOrPartial.key;
    }
  }

  return null;
}

/**
 * Generates an interactive Category Submenu message showing commands in that section
 */
export function getCategorySubmenuMessage(
  category: string,
  userName: string = 'User',
  dynamicCommands?: DynamicCommandRecord[],
  options: {
    prefix?: string;
    botName?: string;
    ownerName?: string;
    uptime?: string;
  } = {}
): string {
  const prefix = options.prefix || '.';
  const botName = options.botName || 'ALI-MD BOT';
  const uptime = options.uptime || 'Active';
  const icon = getCategoryIcon(category);
  const catLower = category.toLowerCase();
  const catUpper = category.toUpperCase();

  const catalogCommands = FEI_COMMANDS_CATALOG.filter((c) => c.sectionKey.toLowerCase() === catLower);

  const allCustom = dynamicCommands ?? (typeof botDb !== 'undefined' ? botDb.getEnabledCommands() : []);
  const customInCat = (allCustom || []).filter((c) => {
    if (c.enabled === 0) return false;
    if (catLower === 'custom') return true;
    const cCat = (c.category || 'General').toLowerCase();
    return cCat === catLower;
  });

  const ownerName = options.ownerName || 'MR ALI MD';

  let msg = `╭━━━〔 ${icon} ${catUpper} COMMANDS 〕━━━╮\n`;
  msg += `┃ 👋 Hello, ${userName}!\n`;
  msg += `┃ 🤖 Bot: ${botName}\n`;
  msg += `┃ ⏱️ Uptime: ${uptime}\n`;
  msg += `┃ 🔧 Prefix: [ ${prefix} ]\n`;
  msg += `╰━━━━━━━━━━━━━━━━━━━━━━╯\n\n`;

  if (catalogCommands.length > 0) {
    msg += `┌───⭓ 🛠️ CORE COMMANDS (${catalogCommands.length}) ⭓───\n`;
    for (const c of catalogCommands) {
      msg += `│ ⬡ *${prefix}${c.name}*\n`;
    }
    msg += `└───────────────────⭓\n`;
  }

  const catalogNames = new Set(catalogCommands.map((c) => c.name.toLowerCase()));
  const extraCustom = customInCat.filter((c) => !catalogNames.has(c.name.toLowerCase()));
  if (extraCustom.length > 0) {
    msg += `\n┌───⭓ 📦 CUSTOM COMMANDS (${extraCustom.length}) ⭓───\n`;
    for (const c of extraCustom) {
      msg += `│ ⬡ *${prefix}${c.name}*\n`;
    }
    msg += `└───────────────────⭓\n`;
  }

  msg += `\n╭━━━〔 👑 𝗣𝗢𝗪𝗘𝗥𝗘𝗗 𝗕𝗬 〕━━━┈⊷\n┃ 🚀 *${ownerName.toUpperCase()}*\n┃ 🔍 google.com/search?q=mr+ali+md\n╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┈⊷`;
  msg += `\n\n💡 _Type *${prefix}menu*, *${prefix}swipemenu*, or *${prefix}pair* anytime!_`;
  return msg.trim();
}

export const BUTTON_LABEL_ALIASES: Record<string, string> = {
  '📋 main menu': '.menu',
  'main menu': '.menu',
  'menu': '.menu',
  'allmenu': '.menu',
  '📂 open all menu': '.menu',
  '🔗 send .menu': '.menu',
  '📋 all menu (.menu)': '.menu',
  '📋 all menu': '.menu',
  '📚 all menu': '.menu',
  '🎠 swipe card menu': '.swipemenu',
  'swipe card menu': '.swipemenu',
  '🎠 swipe menu': '.swipemenu',
  'swipe menu': '.swipemenu',
  '.swipe menu': '.swipemenu',
  '.cards menu': '.swipemenu',
  'cards menu': '.swipemenu',
  '✨ swipe cards menu': '.swipemenu',
  'swipemenu': '.swipemenu',
  '🔗 pair usage': '.pair',
  '🔗 pair new number': '.pair',
  'pair usage': '.pair',
  '⚡ open general': '.menu 1',
  '⚡ open custom': '.menu custom',
};

export function isButtonAlias(text: string | null | undefined): boolean {
  if (!text || typeof text !== 'string') return false;
  const clean = text.trim().toLowerCase();
  if (clean in BUTTON_LABEL_ALIASES) return true;
  if (/^(?:⚡\s*|📂\s*)?open\s+(.+)$/i.test(clean)) return true;
  return false;
}

/**
 * Resolves incoming command text (with prefix, menu/swipemenu/pair keywords, or button clicks)
 */
export function resolveIncomingCommand(text: string | null | undefined, customPrefix?: string): string | null {
  if (!text || typeof text !== 'string') return null;
  const trimmed = text.trim().replace(/^[\u06d4\u3002\uff0e]/, '.');
  if (!trimmed) return null;

  const prefix = customPrefix || (typeof botDb !== 'undefined' ? botDb.getSettings().prefix : null) || '.';
  const lower = trimmed.toLowerCase();

  // 1. Direct match in button label aliases
  if (BUTTON_LABEL_ALIASES[lower]) {
    return BUTTON_LABEL_ALIASES[lower];
  }

  // 1a. Normalize spaced swipe menu variations: ".swipe menu", "!swipe menu", "swipe menu", ".cards menu"
  const withoutPrefix = lower.startsWith(prefix.toLowerCase())
    ? lower.slice(prefix.length).trim()
    : lower.startsWith('.')
    ? lower.slice(1).trim()
    : lower;
  if (
    withoutPrefix === 'swipe menu' ||
    withoutPrefix === 'swipemenu' ||
    withoutPrefix === 'swipe card menu' ||
    withoutPrefix === 'swipe cards menu' ||
    withoutPrefix === 'cards menu' ||
    withoutPrefix === 'cardsmenu' ||
    withoutPrefix === 'carousel' ||
    withoutPrefix === 'carousel menu'
  ) {
    return '.swipemenu';
  }

  // 1b. Carousel card button click: "⚡ Open <Category>" or "Open <Category> Commands"
  const openMatch = lower.match(/^(?:⚡\s*|📂\s*)?open\s+(.+?)(?:\s+commands)?$/i);
  if (openMatch && openMatch[1]) {
    const catTarget = openMatch[1].trim();
    if (catTarget === 'all menu' || catTarget === 'menu') {
      return '.menu';
    }
    return `.menu ${catTarget}`;
  }

  // 2. Starts with configured prefix
  if (trimmed.startsWith(prefix)) {
    return trimmed;
  }

  // 3. Starts with dot prefix '.'
  if (trimmed.startsWith('.')) {
    return trimmed;
  }

  // 4. Prefixless menu/swipemenu triggers ONLY
  const firstToken = lower.split(/\s+/)[0];
  const restOfText = trimmed.substring(firstToken.length).trim();
  const restArg = restOfText ? ` ${restOfText}` : '';

  if (firstToken === 'swipemenu' || firstToken === 'cardsmenu' || firstToken === 'carousel') {
    return '.swipemenu';
  }
  if (firstToken === 'menu' || firstToken === 'allmenu' || /^menu\d+$/.test(firstToken) || /^allmenu\d+$/.test(firstToken)) {
    return `.${firstToken}${restArg}`;
  }

  return null;
}

export function isBotCommand(text: string | null | undefined, customPrefix?: string): boolean {
  if (!text || typeof text !== 'string') return false;
  return resolveIncomingCommand(text, customPrefix) !== null;
}

export function isPairCommand(text: string | null | undefined, customPrefix?: string): boolean {
  if (!text || typeof text !== 'string') return false;
  const clean = text.trim().replace(/^[\u06d4\u3002\uff0e]/, '.').toLowerCase();
  if (clean === '🔗 pair usage' || clean === '🔗 pair new number' || clean === 'pair usage') {
    return true;
  }
  const prefix = customPrefix || (typeof botDb !== 'undefined' ? botDb.getSettings().prefix : null) || '.';
  const prefixes = prefix !== '.' ? [prefix, '.'] : ['.'];
  const keywords = ['pair', 'paircode', 'getcode', 'linkbot'];

  for (const p of prefixes) {
    for (const kw of keywords) {
      if (clean === `${p}${kw}` || clean.startsWith(`${p}${kw} `)) {
        return true;
      }
    }
  }
  return false;
}

export interface ParsedPairCommandArgs {
  valid: boolean;
  phone?: string;
  customCode?: string;
  error?: string;
}

/**
 * Parses `.pair <countrycode+number> [optionalCustomCode]`.
 * Supports spaced or punctuated numbers like `+92 300 1234567` and optional
 * trailing 4-8 character custom pairing codes like `MRALIVIP`.
 */
export function parsePairCommandArgs(argString: string): ParsedPairCommandArgs {
  const trimmed = String(argString || '').trim();
  if (!trimmed) {
    return { valid: false, error: 'Missing phone number with country code.' };
  }

  const tokens = trimmed.split(/\s+/).filter(Boolean);
  let customCode: string | undefined;
  let phoneTokens = [...tokens];

  if (tokens.length >= 2) {
    const lastToken = tokens[tokens.length - 1];
    const cleanLast = lastToken.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
    const restPhoneCandidate = tokens.slice(0, -1).join('');
    const restDigits = restPhoneCandidate.replace(/\D/g, '');
    const hasLetter = /[A-Z]/.test(cleanLast);

    if (cleanLast.length >= 4 && cleanLast.length <= 8 && (hasLetter || restDigits.length >= 8)) {
      if (restDigits.length >= 7) {
        phoneTokens = tokens.slice(0, -1);
        const sanitized = sanitizePairingCode(cleanLast);
        if (/^[1-9A-HJ-NP-TV-Z]{8}$/.test(sanitized)) {
          customCode = sanitized;
        }
      }
    }
  }

  const rawPhone = phoneTokens.join('');
  const validation = validatePhoneNumber(rawPhone);
  if (!validation.valid || !validation.normalized) {
    return {
      valid: false,
      error: validation.error || 'Invalid phone number. Include country code (e.g. 923001234567).',
    };
  }

  return {
    valid: true,
    phone: validation.normalized,
    customCode,
  };
}

/**
 * Resolves the live Render API `/api/pair/code` endpoint URL.
 */
export function resolveRenderPairingApiUrl(
  settings?: Record<string, string>,
  envUrl?: string
): string {
  const candidates = [
    (envUrl ?? process.env.RENDER_EXTERNAL_URL ?? '').trim(),
    (settings?.keep_alive_url ?? '').trim(),
    DEFAULT_RENDER_PAIRING_BASE_URL,
  ];

  for (const candidate of candidates) {
    if (!candidate) continue;
    try {
      const parsed = new URL(candidate.startsWith('http') ? candidate : `https://${candidate}`);
      const host = parsed.hostname.toLowerCase();
      if (
        !host ||
        host === 'localhost' ||
        host === '127.0.0.1' ||
        host.includes('example.com') ||
        host.includes('test-bot-deploy') ||
        host.includes('placeholder')
      ) {
        continue;
      }
      const cleanOrigin = `${parsed.protocol}//${parsed.host}`.replace(/\/+$/, '');
      return `${cleanOrigin}/api/pair/code`;
    } catch {
      continue;
    }
  }

  return `${DEFAULT_RENDER_PAIRING_BASE_URL}/api/pair/code`;
}

export function formatPairUsageMessage(prefix: string = '.', botName: string = 'MR ALI MD'): string {
  return `╭━━━〔 🔗 *${botName.toUpperCase()} PAIRING* 〕━━━┈⊷
┃ 📱 *Usage:* ${prefix}pair 923001234567
┃ ✨ *Custom Code:* ${prefix}pair 923001234567 MRALIVIP
┃ 🌍 *Tip:* Enter number with country code (no + or 0)
╰━━━━━━━━━━━━━━━━━━┈⊷

➤ Send *${prefix}pair <countrycode+number>* to get your live 8-digit WhatsApp pairing code instantly!`;
}

export function formatPairCodeMessage(params: {
  phone: string;
  rawCode: string;
  expiresIn?: number;
  botName?: string;
  ownerName?: string;
}): string {
  const formatted = formatPairingCode(params.rawCode);
  const expires = params.expiresIn && params.expiresIn > 0 ? params.expiresIn : 120;
  const botName = (params.botName || 'MR ALI MD').toUpperCase();
  const ownerName = params.ownerName || 'MR ALI MD';

  return `╭━━━〔 🔗 *${botName} PAIRING CODE* 〕━━━┈⊷
┃ 📱 *Number:* +${params.phone}
┃ 🔑 *Code:* *${formatted}*
┃ ⏱️ *Expires In:* ${expires}s
┃ 🟢 *Server:* Render Cloud API
╰━━━━━━━━━━━━━━━━━━┈⊷

📌 *How to Connect:*
1️⃣ Tap *Copy Code* button (or copy the code message below)
2️⃣ Open *WhatsApp → Linked Devices*
3️⃣ Tap *Link a Device → Link with phone number instead*
4️⃣ Paste *${formatted}* & wait 5 seconds ✅

👑 Powered by *${ownerName}*`;
}

export function isSwipeCarouselCommand(text: string | null | undefined, customPrefix?: string): boolean {
  if (!text || typeof text !== 'string') return false;
  const clean = text.trim().replace(/^[\u06d4\u3002\uff0e]/, '.').toLowerCase();
  const prefix = customPrefix || (typeof botDb !== 'undefined' ? botDb.getSettings().prefix : null) || '.';
  const stripped = clean.startsWith(prefix.toLowerCase())
    ? clean.slice(prefix.length).trim()
    : clean.startsWith('.')
    ? clean.slice(1).trim()
    : clean;

  return (
    stripped === 'swipemenu' ||
    stripped === 'swipe menu' ||
    stripped === 'swipe card menu' ||
    stripped === 'swipe cards menu' ||
    stripped === 'cardsmenu' ||
    stripped === 'cards menu' ||
    stripped === 'carousel' ||
    stripped === 'carousel menu' ||
    clean === '🎠 swipe card menu' ||
    clean === '🎠 swipe menu' ||
    clean === '✨ swipe cards menu'
  );
}

export function isMenuCommand(text: string | null | undefined, customPrefix?: string): boolean {
  if (!text || typeof text !== 'string') return false;
  if (isSwipeCarouselCommand(text, customPrefix)) return false;
  const clean = text.trim().replace(/^[\u06d4\u3002\uff0e]/, '.').toLowerCase();
  const prefix = customPrefix || (typeof botDb !== 'undefined' ? botDb.getSettings().prefix : null) || '.';

  return (
    clean === '.menu' ||
    clean.startsWith('.menu ') ||
    /^[\.\u06d4]?menu\d*$/.test(clean) ||
    clean === '.allmenu' ||
    clean.startsWith('.allmenu ') ||
    clean === 'menu' ||
    clean.startsWith('menu ') ||
    clean === 'allmenu' ||
    clean.startsWith('allmenu ') ||
    clean === '📋 main menu' ||
    clean === 'main menu' ||
    clean === '📂 open all menu' ||
    clean === '🔗 send .menu' ||
    clean === '📋 all menu (.menu)' ||
    clean === '📋 all menu' ||
    clean === '📚 all menu' ||
    (prefix !== '.' &&
      (clean === `${prefix}menu` ||
        clean.startsWith(`${prefix}menu `) ||
        clean === `${prefix}allmenu` ||
        clean.startsWith(`${prefix}allmenu `)))
  );
}

/**
 * Unwraps nested message containers (ephemeral, viewOnce, documentWithCaption, etc.)
 */
export function unwrapMessage(rawMsg: any): any {
  if (!rawMsg) return null;
  let m = rawMsg;
  for (let i = 0; i < 5; i++) {
    if (m.ephemeralMessage?.message) {
      m = m.ephemeralMessage.message;
    } else if (m.viewOnceMessage?.message) {
      m = m.viewOnceMessage.message;
    } else if (m.viewOnceMessageV2?.message) {
      m = m.viewOnceMessageV2.message;
    } else if (m.documentWithCaptionMessage?.message) {
      m = m.documentWithCaptionMessage.message;
    } else {
      break;
    }
  }
  return m;
}

/**
 * Safely extracts text from any Baileys message structure
 */
export function extractMessageContentText(message: any): string | null {
  if (!message) return null;
  const m = unwrapMessage(message);
  if (!m) return null;

  if (typeof m.conversation === 'string') {
    return m.conversation;
  }
  if (typeof m.extendedTextMessage?.text === 'string') {
    return m.extendedTextMessage.text;
  }
  if (typeof m.imageMessage?.caption === 'string') {
    return m.imageMessage.caption;
  }
  if (typeof m.videoMessage?.caption === 'string') {
    return m.videoMessage.caption;
  }
  if (typeof m.documentMessage?.caption === 'string') {
    return m.documentMessage.caption;
  }
  if (typeof m.buttonsResponseMessage?.selectedButtonId === 'string') {
    return m.buttonsResponseMessage.selectedButtonId;
  }
  if (typeof m.buttonsResponseMessage?.selectedDisplayText === 'string') {
    return m.buttonsResponseMessage.selectedDisplayText;
  }
  if (typeof m.listResponseMessage?.singleSelectReply?.selectedRowId === 'string') {
    return m.listResponseMessage.singleSelectReply.selectedRowId;
  }
  if (typeof m.templateButtonReplyMessage?.selectedId === 'string') {
    return m.templateButtonReplyMessage.selectedId;
  }
  if (typeof m.templateButtonReplyMessage?.selectedDisplayText === 'string') {
    return m.templateButtonReplyMessage.selectedDisplayText;
  }
  if (typeof m.interactiveResponseMessage?.nativeFlowResponseMessage?.paramsJson === 'string') {
    try {
      const parsed = JSON.parse(m.interactiveResponseMessage.nativeFlowResponseMessage.paramsJson);
      if (parsed?.id) return parsed.id;
      if (parsed?.row_id) return parsed.row_id;
      if (parsed?.selected_row_id) return parsed.selected_row_id;
      if (parsed?.command) return parsed.command;
      if (parsed?.value) return parsed.value;
      if (parsed?.display_text) return parsed.display_text;
      if (parsed?.title) return parsed.title;
    } catch {}
  }
  if (typeof m.listResponseMessage?.title === 'string') {
    return m.listResponseMessage.title;
  }
  if (typeof m.interactiveResponseMessage?.body?.text === 'string') {
    return m.interactiveResponseMessage.body.text;
  }
  return null;
}

/**
 * Parses and processes incoming bot commands.
 * Active built-in commands: .menu, .swipemenu, and .pair (plus any custom plugins uploaded via Admin Panel).
 */
export function handleCommand(
  rawText: string | null | undefined,
  options?: {
    senderName?: string;
    isWhatsappConnected?: boolean;
    pingLatencyMs?: number;
    startTime?: number;
    customCommands?: DynamicCommandRecord[];
    sock?: undefined;
    rawMessage?: any;
    remoteJid?: string;
    senderJid?: string;
    ownerPhone?: string;
    onMessageSent?: (sentId: string, text: string) => void;
  }
): string | null;
export function handleCommand(
  rawText: string | null | undefined,
  options: {
    senderName?: string;
    isWhatsappConnected?: boolean;
    pingLatencyMs?: number;
    startTime?: number;
    customCommands?: DynamicCommandRecord[];
    sock: any;
    rawMessage?: any;
    remoteJid?: string;
    senderJid?: string;
    ownerPhone?: string;
    onMessageSent?: (sentId: string, text: string) => void;
  }
): Promise<string | null>;
export function handleCommand(
  rawText: string | null | undefined,
  options: {
    senderName?: string;
    isWhatsappConnected?: boolean;
    pingLatencyMs?: number;
    startTime?: number;
    customCommands?: DynamicCommandRecord[];
    sock?: any;
    rawMessage?: any;
    remoteJid?: string;
    senderJid?: string;
    ownerPhone?: string;
    onMessageSent?: (sentId: string, text: string) => void;
  } = {}
): string | null | Promise<string | null> {
  if (!rawText || typeof rawText !== 'string') return null;

  const settings = typeof botDb !== 'undefined' ? botDb.getSettings() : {};
  const configuredPrefix = settings.prefix || '.';
  const trimmed = rawText.trim();
  const resolved = resolveIncomingCommand(trimmed, configuredPrefix);
  if (!resolved) {
    return null;
  }
  const commandText = resolved;

  let activePrefixUsed = '';
  if (commandText.startsWith(configuredPrefix)) {
    activePrefixUsed = configuredPrefix;
  } else if (commandText.startsWith('.')) {
    activePrefixUsed = '.';
  } else {
    return null;
  }

  const afterPrefix = commandText.substring(activePrefixUsed.length).trim();
  if (!afterPrefix) return null;

  const tokens = afterPrefix.split(/\s+/);
  let cmd = tokens[0].toLowerCase();
  const cmdArgs = tokens.slice(1);
  let argString = cmdArgs.join(' ').trim();

  if (/^menu\d+$/.test(cmd)) {
    const num = cmd.replace('menu', '');
    cmd = 'menu';
    if (!argString) argString = num;
  } else if (/^allmenu\d+$/.test(cmd)) {
    const num = cmd.replace('allmenu', '');
    cmd = 'menu';
    if (!argString) argString = num;
  } else if (cmd === 'allmenu') {
    cmd = 'menu';
  }

  const userName = options.senderName || 'User';
  const uptimeSec = options.startTime
    ? (Date.now() - options.startTime) / 1000
    : process.uptime();
  const formattedUptime = formatUptime(uptimeSec);
  const botName = settings.bot_name || 'ALI-MD BOT';
  const ownerName = settings.owner_name || 'ALI-MD Owner';
  const isGroup = options.remoteJid ? options.remoteJid.endsWith('@g.us') : false;

  switch (cmd) {
    case 'pair':
    case 'paircode':
    case 'getcode':
    case 'linkbot': {
      const parsed = parsePairCommandArgs(argString);
      if (!parsed.valid || !parsed.phone) {
        return formatPairUsageMessage(configuredPrefix, botName);
      }
      return `⏳ Requesting live 8-digit WhatsApp pairing code for *+${parsed.phone}* via Render API (${resolveRenderPairingApiUrl(settings)})...`;
    }

    case 'swipemenu':
    case 'cardsmenu':
    case 'allmenu':
    case 'menu': {
      const num = parseInt(argString, 10);
      if (!isNaN(num) && num >= 1 && num <= FEI_MENU_SECTIONS.length) {
        const sec = FEI_MENU_SECTIONS[num - 1];
        return getCategorySubmenuMessage(sec.key, userName, options.customCommands, {
          prefix: configuredPrefix,
          botName,
          ownerName,
          uptime: formattedUptime,
        });
      }
      if (argString) {
        if (argString.toLowerCase().trim() === 'custom') {
          return getCategorySubmenuMessage('Custom', userName, options.customCommands, {
            prefix: configuredPrefix,
            botName,
            ownerName,
            uptime: formattedUptime,
          });
        }
        const found = FEI_MENU_SECTIONS.find((s) => s.key.toLowerCase().includes(argString.toLowerCase()));
        if (found) {
          return getCategorySubmenuMessage(found.key, userName, options.customCommands, {
            prefix: configuredPrefix,
            botName,
            ownerName,
            uptime: formattedUptime,
          });
        }
      }
      return getMenuMessage(userName, options.customCommands, {
        prefix: configuredPrefix,
        botName,
        ownerName,
        uptime: formattedUptime,
      });
    }

    default: {
      if (options.customCommands) {
        const explicitlyDisabled = options.customCommands.find(
          (c) =>
            c.enabled === 0 &&
            (c.name.toLowerCase() === cmd ||
              c.aliases
                .split(',')
                .map((a) => a.trim().toLowerCase())
                .includes(cmd))
        );
        if (explicitlyDisabled) {
          return `⚠️ Command *${activePrefixUsed}${cmd}* not recognized.\nType *${configuredPrefix}menu*, *${configuredPrefix}swipemenu*, or *${configuredPrefix}pair* to view available commands.`;
        }
      }

      const dynamicCmd = options.customCommands
        ? options.customCommands.find(
            (c) =>
              c.enabled !== 0 &&
              (c.name.toLowerCase() === cmd ||
                c.aliases
                  .split(',')
                  .map((a) => a.trim().toLowerCase())
                  .includes(cmd))
          )
        : botDb.getCommandByName(cmd);

      if (!options.customCommands && dynamicCmd && dynamicCmd.enabled === 0) {
        return `⚠️ Command *${activePrefixUsed}${cmd}* not recognized.\nType *${configuredPrefix}menu*, *${configuredPrefix}swipemenu*, or *${configuredPrefix}pair* to view available commands.`;
      }

      if (dynamicCmd && dynamicCmd.enabled !== 0) {
        if (dynamicCmd.is_js === 1 && dynamicCmd.source_code && options.sock) {
          return (async () => {
            try {
              const result = await executeJsCommand(
                dynamicCmd.source_code!,
                options.sock,
                {
                  id: options.rawMessage?.key?.id || `msg_${Date.now()}`,
                  raw: options.rawMessage,
                  remoteJid: options.remoteJid || '',
                  senderJid: options.senderJid || options.remoteJid || '',
                  senderName: userName,
                  pushName: options.senderName,
                  text: rawText,
                  isGroup,
                },
                cmdArgs,
                {
                  prefix: configuredPrefix,
                  botName,
                  ownerName,
                  uptimeSec,
                  formattedUptime,
                  onMessageSent: options.onMessageSent,
                }
              );

              if (dynamicCmd.last_error && typeof botDb !== 'undefined') {
                botDb.updateCommandError(dynamicCmd.id, null);
              }
              return result;
            } catch (err: any) {
              const errMsg = err?.message || 'Unknown runtime error';
              console.error(`[CommandRunner] Error executing .${dynamicCmd.name}:`, errMsg);
              if (typeof botDb !== 'undefined') {
                botDb.updateCommandError(dynamicCmd.id, errMsg);
              }
              return `⚠️ Error executing command *${activePrefixUsed}${dynamicCmd.name}*:\n_${errMsg}_`;
            }
          })();
        }

        return renderTemplate(dynamicCmd.response, {
          sender: userName,
          uptime: formattedUptime,
          botName,
          prefix: configuredPrefix,
          ownerName,
        });
      }

      return `⚠️ Command *${activePrefixUsed}${cmd}* not recognized.\nType *${configuredPrefix}menu*, *${configuredPrefix}swipemenu*, or *${configuredPrefix}pair* to view available commands.`;
    }
  }
}
