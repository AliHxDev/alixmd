/**
 * Command templates, dynamic registry, and message parser for ALI-MD BOT
 * Supports .menu, .swipemenu, .pair, ALL 1,180+ folder commands in /commands/**,
 * plus any custom plugins uploaded via Admin Panel.
 */
import os from 'os';
import { botDb, type DynamicCommandRecord } from '../server/db.ts';
import { formatUptime } from '../utils/format.ts';
import {
  validatePhoneNumber,
  normalizePhoneNumber,
  stripInvisibleAndNormalizeDigits,
  sanitizePairingCode,
  formatPairingCode,
} from '../utils/phone.ts';
import { executeJsCommand } from '../server/commandRunner.ts';
import {
  clusterBalancer,
  normalizeWorkerBaseUrl,
  parseClusterWorkerUrls,
  resolveEffectiveClusterWorkerUrls,
  resolveEffectiveLocalMaxSessions,
} from '../server/clusterBalancer.ts';
import { sessionCloudSync } from '../server/sessionCloudSync.ts';
import { tenantPlatform } from '../server/tenantPlatform.ts';
import {
  buildTenantBrandConfig,
  sanitizeBrandText,
  shouldForwardCommandReply,
  shouldPreserveChannelData,
} from './brandingSanitizer.ts';
import { evaluateMemoryPressureLevel, isRateOverlimitError } from './runtimeResilience.ts';
import {
  FEI_COMMANDS_CATALOG,
  FEI_MENU_SECTIONS,
  LEGACY_SECTION_TO_UNIFIED,
  findFeiCommand,
  normalizeSectionKey,
} from './commandCatalog.ts';
import {
  CHANNEL_AUTO_REACT_SETTING_KEY,
  parseEmojiList,
  normalizeNewsletterJidStrict,
  normalizeChannelAutoReactConfig,
  upsertChannelAutoReactRule,
  removeChannelAutoReactRule,
  boostChannelPostAcrossSessions,
  mergeBoostResults,
  extractNewsletterServerIds,
  formatAutoReactStatusCard,
  type ChannelAutoReactConfig,
  type LiveBoostSession,
} from './channelAutoReact.ts';
import {
  buildClusterUsersReport,
  buildClusterUsersReportFromPrimaryStatus,
  formatClusterUsersMessage,
} from './clusterUsersSummary.ts';
import {
  buildUnifiedMainServerSessionsResult,
  createRemoteSessionSocketProxy,
  extractVaultBackedWorkerSessions,
  mergeLiveWithFallbackWorkerSessions,
  type UnifiedMainServerSessionsResult,
} from '../server/unifiedSessionFabric.ts';
import { getLocalRuntimeLiveSessions } from './folderCommandExecutor.ts';

export { formatUptime, FEI_COMMANDS_CATALOG, FEI_MENU_SECTIONS, normalizeSectionKey };

export const CONNECTION_WELCOME_IMAGE_URL =
  '/assets/aistudio/file_00000000de588208b20749b6aeb2ed64_7f8debe1.png';

export const DEFAULT_MENU_IMAGE_URL = CONNECTION_WELCOME_IMAGE_URL;

export const DEFAULT_RENDER_PAIRING_BASE_URL = 'https://aligillani-mdbot-50e58574e195.herokuapp.com';

export const OFFICIAL_WHATSAPP_CHANNEL_URL = 'https://whatsapp.com/channel/0029Vb78kB48kyyJDcRGII1m';
export const OFFICIAL_WHATSAPP_CHANNEL_INVITE_CODE = '0029Vb78kB48kyyJDcRGII1m';

export const CONNECTION_WELCOME_MESSAGE = `╭───〔 ✦ *MR ALI MD* ✦ 〕
│ 🟢 *Status:* Connected
│ 🌐 *Mode:* Public (change via *.private* / *.public*)
│ ⚙️ *System:* Active 24/7
│ 📦 *Commands:* ${FEI_COMMANDS_CATALOG.length} Ready
╰─────────────────

➤ Type *.menu* • *.swipemenu* • *.pair* • *.mode*
✦ _Powered by MR ALI MD_`;

export function formatConnectionWelcomeMessage(options: {
  botName?: string;
  ownerName?: string;
  prefix?: string;
  channelUrl?: string;
  isTenantBrand?: boolean;
  customConnectedMessage?: string;
  menuFooter?: string;
  menuBio?: string;
} = {}): string {
  const botName = (options.botName || 'MR ALI MD').trim() || 'MR ALI MD';
  const ownerName = (options.ownerName || botName).trim() || botName;
  const p = options.prefix || '.';
  const cleanChannelUrl = (options.channelUrl || '').trim();
  const isTenant = Boolean(options.isTenantBrand);
  const customMsg = (options.customConnectedMessage || '').trim();
  const customFooter = (options.menuFooter || '').trim();
  const customBio = (options.menuBio || '').trim();

  if (customMsg) {
    const rendered = customMsg
      .replace(/\{botName\}/gi, botName)
      .replace(/\{bot\}/gi, botName)
      .replace(/\{ownerName\}/gi, ownerName)
      .replace(/\{owner\}/gi, ownerName)
      .replace(/\{prefix\}/gi, p)
      .replace(/\{channelUrl\}/gi, cleanChannelUrl || 'Not configured');
    const footerLine = customFooter ? `✦ _${customFooter}_` : `✦ _Powered by ${botName}_`;
    return [
      `╭───〔 ✦ *${botName.toUpperCase()}* ✦ 〕`,
      `│ 🟢 *Status:* Connected`,
      `│ 👑 *Owner:* ${ownerName}`,
      `╰─────────────────`,
      ``,
      rendered,
      ``,
      `➤ Type *${p}menu* • *${p}swipemenu* • *${p}pair* • *${p}mode*`,
      footerLine,
    ].join('\n');
  }

  if (!isTenant && botName === 'MR ALI MD' && p === '.' && !cleanChannelUrl && !customFooter && !customBio) {
    return CONNECTION_WELCOME_MESSAGE;
  }

  const lines = [
    `╭───〔 ✦ *${botName.toUpperCase()}* ✦ 〕`,
    `│ 🟢 *Status:* Connected`,
    `│ 👑 *Owner:* ${ownerName}`,
  ];
  if (customBio) {
    lines.push(`│ ✨ *Bio:* ${customBio}`);
  }
  lines.push(
    `│ 🌐 *Mode:* Public (change via *${p}private* / *${p}public*)`,
    `│ ⚙️ *System:* Active 24/7`,
    `│ 📦 *Commands:* ${FEI_COMMANDS_CATALOG.length} Ready`
  );
  if (cleanChannelUrl) {
    lines.push(`│ 📢 *Channel:* ${cleanChannelUrl}`);
  }
  const footerLine = customFooter ? `✦ _${customFooter}_` : `✦ _Powered by ${botName}_`;
  lines.push(
    `╰─────────────────`,
    ``,
    `➤ Type *${p}menu* • *${p}swipemenu* • *${p}pair* • *${p}mode*`,
    footerLine
  );
  return lines.join('\n');
}

const CATEGORY_ICONS: Record<string, string> = (() => {
  const map: Record<string, string> = { custom: '📦' };
  for (const sec of FEI_MENU_SECTIONS) {
    map[sec.key.toLowerCase()] = sec.icon;
  }
  for (const [legacy, unified] of Object.entries(LEGACY_SECTION_TO_UNIFIED)) {
    if (!map[legacy] && map[unified.toLowerCase()]) {
      map[legacy] = map[unified.toLowerCase()];
    }
  }
  return map;
})();

export function getCategoryIcon(cat: string): string {
  const key = cat.trim().toLowerCase();
  return CATEGORY_ICONS[key] || '📂';
}

export const DEFAULT_BOT_TIMEZONE = 'Asia/Karachi';

function resolveBotTimeZone(customTimeZone?: string): string {
  const candidate = String(customTimeZone || process.env.BOT_TIMEZONE || DEFAULT_BOT_TIMEZONE).trim();
  if (!candidate) return DEFAULT_BOT_TIMEZONE;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: candidate }).format(new Date(0));
    return candidate;
  } catch {
    return DEFAULT_BOT_TIMEZONE;
  }
}

function normalizeDateInput(input?: Date | number | { low?: number; toNumber?: () => number } | null): Date {
  if (input instanceof Date) {
    return Number.isFinite(input.getTime()) ? input : new Date();
  }
  if (typeof input === 'number' && Number.isFinite(input) && input > 0) {
    // WhatsApp timestamps are often in Unix seconds (< 1e12); convert to milliseconds cleanly
    const ms = input < 1e12 ? input * 1000 : input;
    return new Date(ms);
  }
  if (input && typeof input === 'object') {
    const raw =
      typeof input.toNumber === 'function'
        ? input.toNumber()
        : typeof input.low === 'number'
          ? input.low
          : NaN;
    if (Number.isFinite(raw) && raw > 0) {
      const ms = raw < 1e12 ? raw * 1000 : raw;
      return new Date(ms);
    }
  }
  return new Date();
}

/**
 * Formats a timestamp in Pakistan Standard Time (Asia/Karachi, UTC+5) by default
 * using clean 12-hour AM/PM format so Render UTC servers never display shifted times.
 */
export function formatBotLocalTime(
  input?: Date | number | { low?: number; toNumber?: () => number } | null,
  options: {
    timeZone?: string;
    includeSeconds?: boolean;
    includeZoneLabel?: boolean;
  } = {}
): string {
  const date = normalizeDateInput(input);
  const timeZone = resolveBotTimeZone(options.timeZone);
  const includeSeconds = Boolean(options.includeSeconds);
  const includeZoneLabel = options.includeZoneLabel !== false;

  const formatted = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    ...(includeSeconds ? { second: '2-digit' } : {}),
    hour12: true,
  }).format(date);

  if (!includeZoneLabel) return formatted;
  if (timeZone === 'Asia/Karachi') {
    return `${formatted} PKT`;
  }
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone,
      timeZoneName: 'short',
    }).formatToParts(date);
    const tzPart = parts.find((p) => p.type === 'timeZoneName')?.value;
    return tzPart ? `${formatted} ${tzPart}` : formatted;
  } catch {
    return formatted;
  }
}

export function formatBotLocalDate(
  input?: Date | number | { low?: number; toNumber?: () => number } | null,
  options: { timeZone?: string } = {}
): string {
  const date = normalizeDateInput(input);
  const timeZone = resolveBotTimeZone(options.timeZone);
  return new Intl.DateTimeFormat('en-GB', {
    timeZone,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(date);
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
  const now = new Date();
  const time = formatBotLocalTime(now, { includeSeconds: true });
  const date = formatBotLocalDate(now);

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
 * Generates the WhatsApp Bot Menu overview showing all 10 unified VIP categories & 1,215+ commands.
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
    menuBio?: string;
    socialYoutube?: string;
    socialInstagram?: string;
    socialTiktok?: string;
    channelUrl?: string;
    isTenantBrand?: boolean;
  } = {}
): string {
  const settings = typeof botDb !== 'undefined' ? botDb.getSettings() : {};
  const prefix = options.prefix || settings.prefix || '.';
  const botName = options.botName || settings.bot_name || 'ALI-MD BOT';
  const ownerName = options.ownerName || settings.owner_name || 'ALI-MD Owner';
  const uptime = options.uptime || '0s';
  const customFooterText = (options.footer || '').trim();
  const footer =
    customFooterText ||
    (options.isTenantBrand ? `⚡ Powered by ${botName}` : settings.response_footer || '⚡ Powered by ALI-MD BOT');
  const now = new Date();
  const dateStr = formatBotLocalDate(now);
  const timeStr = formatBotLocalTime(now, { includeSeconds: true });

  const categoriesMap: Record<string, Array<{ name: string; desc: string }>> = {};

  const deletedSet =
    typeof botDb !== 'undefined' && typeof (botDb as any).getDeletedCommandNamesSet === 'function'
      ? (botDb as any).getDeletedCommandNamesSet()
      : new Set<string>();

  for (const core of FEI_COMMANDS_CATALOG) {
    if (deletedSet.has(core.name.toLowerCase())) continue;
    if (!categoriesMap[core.sectionKey]) {
      categoriesMap[core.sectionKey] = [];
    }
    categoriesMap[core.sectionKey].push({ name: core.name, desc: core.description });
  }

  const rawCustom = dynamicCommands ?? (typeof botDb !== 'undefined' ? botDb.getEnabledCommands() : []);
  const activeCustom = (rawCustom || []).filter(
    (c) => c.enabled !== 0 && !deletedSet.has(String(c.name || '').toLowerCase())
  );

  for (const cmd of activeCustom) {
    const rawCat = cmd.category ? cmd.category.trim() : 'Custom';
    const cat = LEGACY_SECTION_TO_UNIFIED[rawCat.toLowerCase()] || rawCat;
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

  const sectionEntries = FEI_MENU_SECTIONS.map((sec, idx) => ({
    num: String(idx + 1).padStart(2, '0'),
    icon: sec.icon,
    key: sec.key,
    title: sec.title,
    count: (categoriesMap[sec.key] || []).length,
  }));
  const knownSectionKeys = new Set(FEI_MENU_SECTIONS.map((s) => s.key.toLowerCase()));
  if (categoriesMap.Custom?.length) {
    sectionEntries.push({
      num: String(sectionEntries.length + 1).padStart(2, '0'),
      icon: '📦',
      key: 'Custom',
      title: 'Custom Plugins',
      count: categoriesMap.Custom.length,
    });
  }
  for (const [catKey, cmdsList] of Object.entries(categoriesMap)) {
    if (
      catKey.toLowerCase() === 'custom' ||
      knownSectionKeys.has(catKey.toLowerCase()) ||
      cmdsList.length === 0
    ) {
      continue;
    }
    sectionEntries.push({
      num: String(sectionEntries.length + 1).padStart(2, '0'),
      icon: getCategoryIcon(catKey),
      key: catKey,
      title: `${catKey} Plugins`,
      count: cmdsList.length,
    });
  }

  const totalCategories = sectionEntries.length;

  let menu = `╭───〔 ✦ *${botName.toUpperCase()}* ✦ 〕───⊷\n`;
  menu += `│ 👋 Hello, *${userName}*!\n`;
  menu += `│ 👑 *Owner:* ${ownerName}\n`;
  if (options.menuBio && options.menuBio.trim()) {
    menu += `│ ✨ *Bio:* ${options.menuBio.trim()}\n`;
  }
  menu += `│ ⚡ *Prefix:* [ ${prefix} ]  •  🟢 *Status:* Online\n`;
  menu += `│ ⏱️ *Uptime:* ${uptime}\n`;
  menu += `│ 📦 *Commands:* ${totalCommands} (${totalCategories} Categories)\n`;
  menu += `│ 📅 ${dateStr}  •  ⏰ ${timeStr}\n`;
  menu += `╰─────────────────────────⊷\n\n`;

  menu += `╭───〔 🔥 *FAST SHORTCUTS* 〕───⊷\n`;
  menu += `│ 🎵 *${prefix}song*   🎬 *${prefix}video*   ⚙️ *${prefix}mybot*\n`;
  menu += `│ 🤖 *${prefix}ai*     🖼️ *${prefix}img*     👁️ *${prefix}vv*\n`;
  menu += `│ 🎠 *${prefix}swipemenu*      🔗 *${prefix}pair*\n`;
  menu += `╰─────────────────────────⊷\n\n`;

  menu += `╭───〔 📚 *COMMAND CATEGORIES* 〕───⊷\n`;
  for (const entry of sectionEntries) {
    menu += `│ *${entry.num}.* ${entry.icon} *${entry.key}* — _${entry.title}_ (${entry.count})\n`;
  }
  menu += `╰─────────────────────────⊷\n\n`;

  menu += `╭───〔 💡 *QUICK GUIDE* 〕───⊷\n`;
  menu += `│ ▸ *${prefix}menu <no|name>* — Open category _(e.g. ${prefix}menu 1)_\n`;
  menu += `│ ▸ *${prefix}swipemenu* — 10-card swipe menu\n`;
  menu += `│ ▸ *${prefix}menu all* — View all ${totalCommands} commands\n`;
  menu += `│ ▸ *${prefix}mybot* — View active automation settings\n`;
  menu += `╰─────────────────────────⊷\n\n`;

  const cleanYt = (options.socialYoutube || '').trim();
  const cleanIg = (options.socialInstagram || '').trim();
  const cleanTt = (options.socialTiktok || '').trim();
  if (cleanYt || cleanIg || cleanTt) {
    menu += `╭───〔 🌐 *CREATOR SOCIALS* 〕───⊷\n`;
    if (cleanYt) menu += `│ ▶️ *YouTube:* ${cleanYt}\n`;
    if (cleanIg) menu += `│ 📸 *Instagram:* ${cleanIg}\n`;
    if (cleanTt) menu += `│ 🎵 *TikTok:* ${cleanTt}\n`;
    menu += `╰─────────────────────────⊷\n\n`;
  }

  const rawConfiguredChannelLink = (settings.menu_forward_channel_link || '').trim();
  const explicitChannelUrl = (options.channelUrl || '').trim();
  const activeChannelUrl = options.isTenantBrand
    ? explicitChannelUrl
    : explicitChannelUrl && explicitChannelUrl.startsWith('http')
    ? explicitChannelUrl
    : rawConfiguredChannelLink.startsWith('http') &&
      !rawConfiguredChannelLink.includes('@newsletter') &&
      !rawConfiguredChannelLink.includes('120363403978278535') &&
      !rawConfiguredChannelLink.includes('0029VaoRxGmJpe8lgCqT1T2h')
    ? rawConfiguredChannelLink
    : OFFICIAL_WHATSAPP_CHANNEL_URL;
  if (activeChannelUrl) {
    menu += `📢 *Official Channel:* ${activeChannelUrl}\n\n`;
  }
  if (customFooterText) {
    menu += `> ⚡ *${customFooterText.replace(/^⚡\s*/, '')}*`;
  } else {
    const cleanFooter = footer.replace(/^(?:⚡\s*)?(?:Powered\s+by\s+)?/i, '').trim() || botName;
    menu += `> ⚡ *Powered by ${cleanFooter}*`;
  }

  return menu.trim();
}

/**
 * Resolves whether a command text targets a specific category section submenu
 * (e.g. ".menu 1", ".menu ai", "mnu_ai", "⚡ Open General", ".menu custom").
 */
export function resolveSectionFromMenuQuery(
  rawText: string | null | undefined,
  customPrefix?: string
): string | null {
  if (!rawText || typeof rawText !== 'string') return null;
  const prefix = customPrefix || (typeof botDb !== 'undefined' ? botDb.getSettings().prefix : null) || '.';
  const resolved = resolveIncomingCommand(rawText.trim(), prefix);
  if (!resolved) return null;

  if (!resolved.toLowerCase().startsWith(prefix.toLowerCase())) return null;
  const activePrefix = prefix;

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
    const cleanArg = argString.toLowerCase().trim();
    if (cleanArg === 'all') return null;

    const num = parseInt(argString, 10);
    if (!isNaN(num) && num >= 1 && num <= FEI_MENU_SECTIONS.length) {
      return FEI_MENU_SECTIONS[num - 1].key;
    }
    if (cleanArg === 'custom' || cleanArg === 'custom commands') {
      return 'Custom';
    }
    if (LEGACY_SECTION_TO_UNIFIED[cleanArg]) {
      return LEGACY_SECTION_TO_UNIFIED[cleanArg];
    }
    const exactOrPartial =
      FEI_MENU_SECTIONS.find((s) => s.key.toLowerCase() === cleanArg || s.title.toLowerCase().includes(cleanArg)) ||
      FEI_MENU_SECTIONS.find((s) => s.key.toLowerCase().includes(cleanArg) || cleanArg.includes(s.key.toLowerCase()));
    if (exactOrPartial) {
      return exactOrPartial.key;
    }
    if (typeof botDb !== 'undefined') {
      const dbCategories = botDb.getCategories();
      const customCatMatch = dbCategories.find((c) => c.name.toLowerCase() === cleanArg);
      if (customCatMatch) {
        return customCatMatch.name;
      }
    }
  }

  return null;
}

/**
 * Generates a clean, readable, WhatsApp-mobile-safe Category Submenu showing:
 * 1) Compact narrow header (never wraps on mobile),
 * 2) ⭐ Key Commands with syntax & description so users understand how to use them,
 * 3) Clean thematic sub-groups containing 100% of commands in that category sorted A–Z.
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
  const resolvedCat =
    category.trim().toLowerCase() === 'custom' ? 'Custom' : normalizeSectionKey(category);
  const secMeta = FEI_MENU_SECTIONS.find((s) => s.key.toLowerCase() === resolvedCat.toLowerCase());
  const icon = secMeta?.icon || getCategoryIcon(resolvedCat);
  const catLower = resolvedCat.toLowerCase();
  const catUpper = resolvedCat.toUpperCase();

  const deletedSet =
    typeof botDb !== 'undefined' && typeof (botDb as any).getDeletedCommandNamesSet === 'function'
      ? (botDb as any).getDeletedCommandNamesSet()
      : new Set<string>();

  const catalogCommands = FEI_COMMANDS_CATALOG.filter(
    (c) => c.sectionKey.toLowerCase() === catLower && !deletedSet.has(c.name.toLowerCase())
  );

  const allCustom = dynamicCommands ?? (typeof botDb !== 'undefined' ? botDb.getEnabledCommands() : []);
  const customInCat = (allCustom || []).filter((c) => {
    if (c.enabled === 0) return false;
    if (deletedSet.has(String(c.name || '').toLowerCase())) return false;
    if (catLower === 'custom') return true;
    const rawCCat = (c.category || 'General').trim();
    const normCCat = LEGACY_SECTION_TO_UNIFIED[rawCCat.toLowerCase()] || rawCCat;
    return normCCat.toLowerCase() === catLower;
  });

  const ownerName = options.ownerName || 'MR ALI MD';
  const titleLabel = secMeta ? `${catUpper} — ${secMeta.title.toUpperCase()}` : `${catUpper} COMMANDS`;

  const catalogNames = new Set(catalogCommands.map((c) => c.name.toLowerCase()));
  const extraCustom = customInCat.filter((c) => !catalogNames.has(c.name.toLowerCase()));
  const totalCount = catalogCommands.length + extraCustom.length;

  let msg = `╭──〔 ${icon} *${titleLabel}* 〕\n`;
  msg += `│ 👋 Hello, *${userName}*!\n`;
  msg += `│ 🤖 *${botName}*  •  ⚡ Prefix: *[ ${prefix} ]*\n`;
  msg += `│ 📦 *${totalCount} Commands*  •  ⏱️ ${uptime}\n`;
  msg += `╰──────────────────\n\n`;

  if (catalogCommands.length > 0) {
    // 1. Highlight top featured / key commands with clear syntax & explanation
    const featured = catalogCommands.filter((c) => c.featured).slice(0, 6);
    const keyList = featured.length > 0 ? featured : catalogCommands.slice(0, 5);
    if (keyList.length > 0) {
      msg += `*⭐ KEY COMMANDS & USAGE*\n`;
      for (const c of keyList) {
        const cleanUsage = String(c.usage || `${prefix}${c.name}`)
          .replace(/^\.+/, prefix)
          .slice(0, 34);
        const shortDesc = String(c.description || '')
          .replace(/^[^\w\s]+\s*/, '')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 44);
        msg += shortDesc
          ? `▸ *${cleanUsage}*\n   _${shortDesc}_\n`
          : `▸ *${cleanUsage}*\n`;
      }
      msg += `\n`;
    }

    // 2. Group ALL commands by thematic sub-group and sort alphabetically inside each sub-group
    const subGroupsMap = new Map<string, { icon: string; names: string[] }>();
    for (const c of catalogCommands) {
      const label = c.subGroup || secMeta?.title || resolvedCat;
      const gIcon = c.subGroupIcon || icon;
      let bucket = subGroupsMap.get(label);
      if (!bucket) {
        bucket = { icon: gIcon, names: [] };
        subGroupsMap.set(label, bucket);
      }
      bucket.names.push(`${prefix}${c.name}`);
    }

    for (const [groupLabel, bucket] of subGroupsMap.entries()) {
      const sortedNames = [...bucket.names].sort((a, b) => a.localeCompare(b));
      msg += `*${bucket.icon} ${groupLabel.toUpperCase()} (${sortedNames.length})*\n`;
      msg += `${sortedNames.join('  •  ')}\n\n`;
    }
  }

  if (extraCustom.length > 0) {
    const customSorted = extraCustom
      .map((c) => `${prefix}${c.name}`)
      .sort((a, b) => a.localeCompare(b));
    msg += `*📦 CUSTOM PLUGINS (${customSorted.length})*\n`;
    msg += `${customSorted.join('  •  ')}\n\n`;
  }

  msg += `💡 _Type *${prefix}menu <command>* for exact syntax (e.g. *${prefix}menu ${catalogCommands[0]?.name || 'ping'}*)_\n`;
  msg += `> ⚡ *Powered by ${ownerName}*`;
  return msg.trim();
}

/**
 * Formats ALL 10 unified categories & all commands into WhatsApp-safe message chunks for `.menu all`.
 */
export function buildAllMenuChunks(
  userName: string = 'User',
  options: {
    prefix?: string;
    botName?: string;
    ownerName?: string;
    uptime?: string;
  } = {}
): string[] {
  const prefix = options.prefix || '.';
  const botName = options.botName || 'ALI-MD BOT';
  const ownerName = options.ownerName || 'MR ALI MD';
  const uptime = options.uptime || 'Active';

  const deletedSet =
    typeof botDb !== 'undefined' && typeof (botDb as any).getDeletedCommandNamesSet === 'function'
      ? (botDb as any).getDeletedCommandNamesSet()
      : new Set<string>();
  const activeCatalog = FEI_COMMANDS_CATALOG.filter((c) => !deletedSet.has(c.name.toLowerCase()));

  const header =
    `╭───〔 ✦ *${botName.toUpperCase()} — FULL MENU* ✦ 〕───⊷\n` +
    `│ 👋 Hello, *${userName}*!\n` +
    `│ 📦 *Total:* ${activeCatalog.length} Commands (${FEI_MENU_SECTIONS.length} Categories)\n` +
    `│ ⚡ *Prefix:* [ ${prefix} ]  •  ⏱️ *Uptime:* ${uptime}\n` +
    `╰─────────────────────────⊷\n\n`;

  const blocks = FEI_MENU_SECTIONS.map((sec, idx) => {
    const cmds = activeCatalog.filter((c) => c.sectionKey.toLowerCase() === sec.key.toLowerCase());
    const lines: string[] = [];
    const names = cmds.map((c) => `${prefix}${c.name}`);
    const perLine = names.length > 60 ? 4 : 3;
    for (let i = 0; i < names.length; i += perLine) {
      lines.push(`│ • ${names.slice(i, i + perLine).join('  ')}`);
    }
    return (
      `╭───〔 *${String(idx + 1).padStart(2, '0')}.* ${sec.icon} *${sec.key.toUpperCase()}* — ${sec.title} (${cmds.length}) 〕───⊷\n` +
      `${lines.join('\n')}\n` +
      `╰─────────────────────────⊷`
    );
  });

  const chunks: string[] = [];
  let current = header;
  for (const block of blocks) {
    if ((current + '\n\n' + block).length > 3500 && current.trim()) {
      chunks.push(current.trim());
      current = block;
    } else {
      current += (current.endsWith('\n\n') || !current ? '' : '\n\n') + block;
    }
  }
  if (current.trim()) {
    chunks.push(`${current.trim()}\n\n> ⚡ *Powered by ${ownerName}*`);
  }
  return chunks;
}

export const BUTTON_LABEL_ALIASES: Record<string, string> = {
  '📋 main menu': '.menu',
  'main menu': '.menu',
  'menu': '.menu',
  'allmenu': '.menu',
  'mnu_home': '.menu',
  '📂 open all menu': '.menu',
  '🔗 send .menu': '.menu',
  '📋 all menu (.menu)': '.menu',
  '📋 all menu': '.menu',
  '📚 all menu': '.menu',
  '🎠 swipe card menu': 'swipemenu',
  'swipe card menu': 'swipemenu',
  '🎠 swipe menu': 'swipemenu',
  'swipe menu': 'swipemenu',
  'cards menu': 'swipemenu',
  '✨ swipe cards menu': 'swipemenu',
  'swipemenu': 'swipemenu',
  '🔗 pair usage': 'pair',
  '🔗 pair new number': 'pair',
  'pair usage': 'pair',
  '📱 whatsapp (simple)': 'pair wa',
  '📱 whatsapp': 'pair wa',
  '💼 whatsapp business': 'pair business',
  '⚡ open general': 'menu 1',
  '⚡ open custom': 'menu custom',
};

function normalizeLeadingDotIfActive(text: string, prefix: string): string {
  const trimmed = text.trim();
  if (prefix === '.') {
    return trimmed.replace(/^[\u06d4\u3002\uff0e]/, '.');
  }
  return trimmed;
}

export function isButtonAlias(text: string | null | undefined): boolean {
  if (!text || typeof text !== 'string') return false;
  const clean = text.trim().toLowerCase();
  if (clean in BUTTON_LABEL_ALIASES) return true;
  if (/^mnu_[a-z0-9_-]+$/i.test(clean)) return true;
  if (/^(?:⚡\s*|📂\s*)?open\s+(.+)$/i.test(clean)) return true;
  return false;
}

/**
 * Resolves incoming command text strictly using the active configured prefix
 * (plus interactive WhatsApp button labels/IDs and prefixless menu triggers).
 * When the active prefix is changed (e.g. to ',' or '!'), '.' and any previous prefix are strictly ignored.
 */
export function resolveIncomingCommand(text: string | null | undefined, customPrefix?: string): string | null {
  if (!text || typeof text !== 'string') return null;
  const prefix = customPrefix || (typeof botDb !== 'undefined' ? botDb.getSettings().prefix : null) || '.';
  const trimmed = normalizeLeadingDotIfActive(text, prefix);
  if (!trimmed) return null;

  const lower = trimmed.toLowerCase();
  const prefixLower = prefix.toLowerCase();

  // 1. Direct match in button label aliases (mapped onto active prefix)
  if (BUTTON_LABEL_ALIASES[lower]) {
    const mapped = BUTTON_LABEL_ALIASES[lower].replace(/^\./, '');
    return `${prefix}${mapped}`;
  }

  // 1a. Category button clicks from commands/general/menu.js (`mnu_ai`, `mnu_general`, ...)
  if (lower.startsWith('mnu_')) {
    const key = lower.slice(4).trim();
    if (!key || key === 'home') return `${prefix}menu`;
    return `${prefix}menu ${key}`;
  }

  // 1b. Normalize spaced swipe menu variations (STRICTLY active prefix or prefixless button label)
  const hasActivePrefix = lower.startsWith(prefixLower);
  const swipeCandidate = hasActivePrefix ? lower.slice(prefix.length).trim() : lower;
  if (
    swipeCandidate === 'swipe menu' ||
    swipeCandidate === 'swipemenu' ||
    swipeCandidate === 'swipe card menu' ||
    swipeCandidate === 'swipe cards menu' ||
    swipeCandidate === 'cards menu' ||
    swipeCandidate === 'cardsmenu' ||
    swipeCandidate === 'carousel' ||
    swipeCandidate === 'carousel menu'
  ) {
    return `${prefix}swipemenu`;
  }

  // 1c. Carousel card button click: "⚡ Open <Category>" or "Open <Category> Commands"
  const openMatch = lower.match(/^(?:⚡\s*|📂\s*)?open\s+(.+?)(?:\s+commands)?$/i);
  if (openMatch && openMatch[1]) {
    const catTarget = openMatch[1].trim();
    if (catTarget === 'all menu' || catTarget === 'menu') {
      return `${prefix}menu`;
    }
    return `${prefix}menu ${catTarget}`;
  }

  // 2. STRICT active prefix match ONLY (no hardcoded '.' fallback when prefix !== '.')
  if (hasActivePrefix) {
    const body = trimmed.slice(prefix.length).trim();
    if (!body) return null;
    return `${prefix}${body}`;
  }

  // 3. Prefixless menu/swipemenu triggers ONLY (never trigger wrong-prefix commands like '.menu' when prefix is ',')
  const firstToken = lower.split(/\s+/)[0];
  const restOfText = trimmed.substring(firstToken.length).trim();
  const restArg = restOfText ? ` ${restArgText(restOfText)}` : '';

  if (firstToken === 'swipemenu' || firstToken === 'cardsmenu' || firstToken === 'carousel') {
    return `${prefix}swipemenu`;
  }
  if (firstToken === 'menu' || firstToken === 'allmenu' || /^menu\d+$/.test(firstToken) || /^allmenu\d+$/.test(firstToken)) {
    return `${prefix}${firstToken}${restArg}`;
  }

  return null;
}

function restArgText(s: string): string {
  return s;
}

export function isBotCommand(text: string | null | undefined, customPrefix?: string): boolean {
  if (!text || typeof text !== 'string') return false;
  return resolveIncomingCommand(text, customPrefix) !== null;
}

export function isPairCommand(text: string | null | undefined, customPrefix?: string): boolean {
  if (!text || typeof text !== 'string') return false;
  const prefix = customPrefix || (typeof botDb !== 'undefined' ? botDb.getSettings().prefix : null) || '.';
  const clean = normalizeLeadingDotIfActive(text, prefix).toLowerCase();
  if (
    clean === '🔗 pair usage' ||
    clean === '🔗 pair new number' ||
    clean === 'pair usage' ||
    clean === '📱 whatsapp (simple)' ||
    clean === '📱 whatsapp' ||
    clean === '💼 whatsapp business'
  ) {
    return true;
  }
  const p = prefix.toLowerCase();
  const keywords = ['pair', 'paircode', 'getcode', 'linkbot', 'linkdevice', 'getpair'];

  for (const kw of keywords) {
    if (clean === `${p}${kw}` || clean.startsWith(`${p}${kw} `)) {
      return true;
    }
  }
  return false;
}

export interface ParsedPairCommandArgs {
  valid: boolean;
  phone?: string;
  customCode?: string;
  rawCustomCode?: string;
  companionMode?: 'android' | 'smb_android';
  error?: string;
}

export function parsePairCompanionModeToken(token: string): 'android' | 'smb_android' | null {
  const cleaned = String(token || '')
    .trim()
    .toLowerCase()
    .replace(/^(app|mode|type|client)[:=]/, '')
    .replace(/^[-]+/, '');
  if (
    cleaned === 'wa' ||
    cleaned === 'whatsapp' ||
    cleaned === 'simple' ||
    cleaned === 'regular' ||
    cleaned === 'messenger' ||
    cleaned === 'normal' ||
    cleaned === 'android'
  ) {
    return 'android';
  }
  if (
    cleaned === 'business' ||
    cleaned === 'wabusiness' ||
    cleaned === 'wa_business' ||
    cleaned === 'wa-business' ||
    cleaned === 'whatsappbusiness' ||
    cleaned === 'whatsapp_business' ||
    cleaned === 'smb' ||
    cleaned === 'smb_android' ||
    cleaned === 'biz'
  ) {
    return 'smb_android';
  }
  return null;
}

export function extractSenderPhoneForPair(params: {
  fromMe?: boolean;
  remoteJid?: string | null;
  senderJid?: string | null;
  participant?: string | null;
  participantAlt?: string | null;
  remoteJidAlt?: string | null;
  sessionPhone?: string | null;
}): string | null {
  const tryExtractFromPnJid = (jid?: string | null): string | null => {
    const raw = String(jid || '').trim();
    if (!raw) return null;
    if (
      raw.endsWith('@g.us') ||
      raw.endsWith('@newsletter') ||
      raw.endsWith('@broadcast') ||
      raw.endsWith('@lid') ||
      raw === 'status@broadcast'
    ) {
      return null;
    }
    const base = raw.split('@')[0].split(':')[0].replace(/\D/g, '');
    if (!base) return null;
    const validation = validatePhoneNumber(base);
    return validation.valid && validation.normalized ? validation.normalized : null;
  };

  if (params.fromMe) {
    const ownPhone = tryExtractFromPnJid(params.sessionPhone);
    if (ownPhone) return ownPhone;
  }

  const isGroup = String(params.remoteJid || '').endsWith('@g.us');
  const candidates = isGroup
    ? [params.participantAlt, params.participant, params.senderJid]
    : [params.participantAlt, params.remoteJidAlt, params.senderJid, params.remoteJid];

  for (const candidate of candidates) {
    const phone = tryExtractFromPnJid(candidate);
    if (phone) return phone;
  }

  return null;
}

export function parsePairCommandArgs(argString: string): ParsedPairCommandArgs {
  const trimmed = stripInvisibleAndNormalizeDigits(String(argString || ''));
  if (!trimmed) {
    return { valid: false, error: 'Missing phone number with country code.' };
  }

  // Extract optional companion app mode token ('wa'/'simple'/'whatsapp' -> 'android', 'business'/'smb' -> 'smb_android')
  let companionMode: 'android' | 'smb_android' | undefined;
  const rawTokens = trimmed.split(/[\s,|/;]+/).filter(Boolean);
  const remainingTokens: string[] = [];
  for (const tok of rawTokens) {
    const detectedMode = parsePairCompanionModeToken(tok);
    if (detectedMode && !companionMode) {
      companionMode = detectedMode;
    } else {
      remainingTokens.push(tok);
    }
  }

  const normalizedRemaining = remainingTokens.join(' ').trim();
  if (!normalizedRemaining) {
    return {
      valid: false,
      companionMode,
      error: 'Missing phone number with country code.',
    };
  }

  let rawPhoneCandidate = '';
  let explicitCodeCandidate: string | null = null;

  // Support explicit delimiters like ".pair 923001234567, 12345678" or ".pair 923001234567|ALIX1234"
  const delimitedParts = trimmed
    .split(/[,|/;]+/)
    .map((p) =>
      p
        .split(/\s+/)
        .filter((tok) => !parsePairCompanionModeToken(tok))
        .join(' ')
        .trim()
    )
    .filter(Boolean);
  if (delimitedParts.length >= 2 && normalizePhoneNumber(delimitedParts[0]).length >= 7) {
    rawPhoneCandidate = delimitedParts[0];
    explicitCodeCandidate = delimitedParts.slice(1).join('');
  } else {
    const tokens = remainingTokens;
    let phoneTokens = [...tokens];

    // Check for space-split 4+4 custom code at the end (e.g. ".pair 923001234567 1234 5678" or "ALIX MD24")
    if (tokens.length >= 3) {
      const t1 = tokens[tokens.length - 2].replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
      const t2 = tokens[tokens.length - 1].replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
      const restNormalized = normalizePhoneNumber(tokens.slice(0, -2).join(' '));
      const hasLetter = /[A-Z]/.test(t1 + t2);

      if (t1.length === 4 && t2.length === 4 && (restNormalized.length >= 10 || (hasLetter && restNormalized.length >= 7))) {
        phoneTokens = tokens.slice(0, -2);
        explicitCodeCandidate = t1 + t2;
      }
    }

    // Check for single-token custom code at the end (e.g. ".pair 923001234567 12345678" or "1234-5678" or "MRAL1V1P")
    if (explicitCodeCandidate === null && tokens.length >= 2) {
      const lastToken = tokens[tokens.length - 1];
      const cleanLast = lastToken.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
      const restNormalized = normalizePhoneNumber(tokens.slice(0, -1).join(' '));
      const hasLetter = /[A-Z]/.test(cleanLast);

      const isLikelyPhoneTailGroup =
        !hasLetter &&
        cleanLast.length >= 1 &&
        (cleanLast.length <= 4 || (cleanLast.length <= 7 && restNormalized.length < 10)) &&
        restNormalized.length + cleanLast.length <= 15;

      if (
        cleanLast.length === 8 &&
        restNormalized.length >= 7 &&
        (hasLetter || restNormalized.length >= 10 || restNormalized.length + cleanLast.length > 15)
      ) {
        phoneTokens = tokens.slice(0, -1);
        explicitCodeCandidate = cleanLast;
      } else if (
        cleanLast.length > 0 &&
        !isLikelyPhoneTailGroup &&
        ((hasLetter && restNormalized.length >= 7) || restNormalized.length >= 10)
      ) {
        // User clearly appended a custom code token after a full phone number, but it's not 8 chars
        return {
          valid: false,
          companionMode,
          error: `Custom pairing code must be exactly 8 characters/digits (you entered ${cleanLast.length}). Example: .pair 923001234567 12345678`,
        };
      }
    }

    rawPhoneCandidate = phoneTokens.join(' ');
  }

  let customCode: string | undefined;
  let rawCustomCode: string | undefined;

  if (explicitCodeCandidate !== null) {
    const cleanCode = explicitCodeCandidate.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
    if (cleanCode.length !== 8) {
      return {
        valid: false,
        companionMode,
        error: `Custom pairing code must be exactly 8 characters/digits (you entered ${cleanCode.length}). Example: .pair 923001234567 12345678`,
      };
    }
    const sanitized = sanitizePairingCode(cleanCode);
    if (!/^[1-9A-HJ-NP-TV-Z]{8}$/.test(sanitized)) {
      return {
        valid: false,
        companionMode,
        error: 'Custom pairing code must contain 8 valid letters or numbers (e.g. 12345678 or MRAL1V1P).',
      };
    }
    rawCustomCode = cleanCode;
    customCode = sanitized;
  }

  const validation = validatePhoneNumber(rawPhoneCandidate);
  if (!validation.valid || !validation.normalized) {
    return {
      valid: false,
      companionMode,
      error: validation.error || 'Invalid phone number. Include country code (e.g. 923001234567).',
    };
  }

  return {
    valid: true,
    phone: validation.normalized,
    customCode,
    rawCustomCode,
    companionMode,
  };
}

export function resolveEffectivePairCustomCode(params: {
  explicitCode?: string | null;
  explicitRawCode?: string | null;
  sessionTenantBrand?: { userId?: string; customPairingCode?: string } | null;
  targetPhoneTenantBrand?: { userId?: string; customPairingCode?: string } | null;
  adminSettings?: Record<string, string> | null;
}): {
  customCode?: string;
  rawCustomCode?: string;
  isCustomCode: boolean;
} {
  const trySanitize = (val?: string | null): string | undefined => {
    const trimmed = typeof val === 'string' ? val.trim() : '';
    if (!trimmed) return undefined;
    const sanitized = sanitizePairingCode(trimmed);
    return /^[1-9A-HJ-NP-TV-Z]{8}$/.test(sanitized) ? sanitized : undefined;
  };

  const explicit = trySanitize(params.explicitCode);
  if (explicit) {
    return {
      customCode: explicit,
      rawCustomCode: params.explicitRawCode?.trim() || explicit,
      isCustomCode: true,
    };
  }

  // Only apply a creator's custom pairing code when pairing from INSIDE that creator's own bot session.
  // Never leak another creator's custom code when pairing from the main bot!
  const creatorCode = trySanitize(params.sessionTenantBrand?.customPairingCode);
  if (creatorCode) {
    return {
      customCode: creatorCode,
      isCustomCode: true,
    };
  }

  if (params.adminSettings?.custom_pairing_code_enabled === 'true') {
    const adminCode = trySanitize(params.adminSettings.custom_pairing_code);
    if (adminCode) {
      return {
        customCode: adminCode,
        isCustomCode: true,
      };
    }
  }

  return {
    customCode: undefined,
    isCustomCode: false,
  };
}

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
┃ ⚡ *Pair Your Number:* ${prefix}pair
┃ 📱 *Pair Any Number:* ${prefix}pair 923001234567
┃ 🟢 *Simple WhatsApp:* ${prefix}pair 923001234567 wa
┃ 💼 *WA Business:* ${prefix}pair 923001234567 business
┃ ✨ *Custom 8-Char:* ${prefix}pair 923001234567 MRAL1V1P
┃ 🌍 *Tip:* Enter number with country code (no + or 0)
╰━━━━━━━━━━━━━━━━━━┈⊷

➤ Send *${prefix}pair <number>* and select *WhatsApp* or *WhatsApp Business* from the buttons (or reply *1* / *2*)!`;
}

export function resolvePendingPairModeReply(rawText: string | null | undefined): 'wa' | 'business' | null {
  if (!rawText || typeof rawText !== 'string') return null;
  const normalized = rawText.trim().toLowerCase().replace(/\s+/g, ' ');
  if (
    normalized === '1' ||
    normalized === '1️⃣' ||
    normalized === 'wa' ||
    normalized === 'whatsapp' ||
    normalized === 'simple' ||
    normalized === 'whatsapp simple' ||
    normalized === 'messenger' ||
    normalized === '📱 whatsapp' ||
    normalized === '📱 whatsapp (simple)'
  ) {
    return 'wa';
  }
  if (
    normalized === '2' ||
    normalized === '2️⃣' ||
    normalized === 'business' ||
    normalized === 'wa business' ||
    normalized === 'whatsapp business' ||
    normalized === 'smb' ||
    normalized === 'biz' ||
    normalized === '💼 whatsapp business'
  ) {
    return 'business';
  }
  return null;
}

export function formatPairAppSelectionMessage(params: {
  phone: string;
  prefix?: string;
  botName?: string;
  ownerName?: string;
  customCode?: string;
  omitFooter?: boolean;
}): string {
  const prefix = params.prefix || '.';
  const botName = (params.botName || 'MR ALI MD').toUpperCase();
  const ownerName = params.ownerName || 'MR ALI MD';
  const customSuffix = params.customCode ? ` ${params.customCode}` : '';
  const customLine = params.customCode
    ? `\n┃ ✨ *Custom Code:* ${formatPairingCode(params.customCode)}`
    : '';
  const footerBlock = params.omitFooter
    ? `\n\n👇 *Tap a button below (or reply 1 / 2) to generate your pairing code:*`
    : `\n\n👇 *Reply with 1 or 2 (or tap a button below) to get your code:*\n👑 Powered by *${ownerName}*`;

  return `╭━━━〔 🔗 *${botName} PAIRING* 〕━━━┈⊷
┃ 📌 *Step 1 of 2:* Choose WhatsApp App
┃ 📱 *Number:* +${params.phone}${customLine}
╰━━━━━━━━━━━━━━━━━━┈⊷

Select which WhatsApp app is installed on *+${params.phone}* so your 8-Digit Pairing Code links as Android (Chrome) with full *.vv* support:

1️⃣ *WhatsApp (Simple / Messenger)*
   ➤ \`${prefix}pair ${params.phone} wa${customSuffix}\`

2️⃣ *WhatsApp Business*
   ➤ \`${prefix}pair ${params.phone} business${customSuffix}\`${footerBlock}`;
}

export function formatPairCodeMessage(params: {
  phone: string;
  rawCode: string;
  expiresIn?: number;
  botName?: string;
  ownerName?: string;
  isCustomCode?: boolean;
  adjustedFrom?: string;
  companionMode?: 'android' | 'smb_android';
  portalUrl?: string;
  omitFooter?: boolean;
}): string {
  const formatted = formatPairingCode(params.rawCode);
  const expires = params.expiresIn && params.expiresIn > 0 ? params.expiresIn : 120;
  const botName = (params.botName || 'MR ALI MD').toUpperCase();
  const ownerName = params.ownerName || 'MR ALI MD';
  const appLabel =
    params.companionMode === 'smb_android'
      ? 'WhatsApp Business'
      : 'WhatsApp (Simple)';
  const modeLine = params.isCustomCode
    ? `┃ ✨ *Mode:* Custom 8-Char Code`
    : `┃ 🟢 *Mode:* Auto Pairing Code`;
  const portalLine =
    !params.omitFooter && params.portalUrl ? `\n┃ 🌐 *Portal:* ${params.portalUrl}` : '';
  const adjustNote =
    params.adjustedFrom && params.adjustedFrom !== params.rawCode
      ? `\nℹ️ _Note: WhatsApp keypad does not support 0/I/O/U, so \`${params.adjustedFrom}\` was adjusted to *${formatted}*._\n`
      : '';
  const step1Instruction = params.omitFooter
    ? '1️⃣ Tap *Copy Code* button below (or copy the code below)'
    : '1️⃣ Copy the standalone code message sent right below';
  const footerLine = params.omitFooter ? '' : `\n\n👑 Powered by *${ownerName}*`;

  return `╭━━━〔 🔗 *${botName} PAIRING CODE* 〕━━━┈⊷
┃ 📱 *Number:* +${params.phone}
┃ 📲 *App:* ${appLabel}
┃ 🔑 *Code:* *${formatted}*
┃ ⏱️ *Expires In:* ${expires}s
${modeLine}${portalLine}
╰━━━━━━━━━━━━━━━━━━┈⊷
${adjustNote}
📌 *How to Connect:*
${step1Instruction}
2️⃣ Open *${params.companionMode === 'smb_android' ? 'WhatsApp Business' : 'WhatsApp'} → Linked Devices*
3️⃣ Tap *Link a Device → Link with phone number instead*
4️⃣ Enter *${formatted}* & wait 5 seconds ✅${footerLine}`;
}

export interface PairInteractiveButtonSpec {
  name: 'quick_reply' | 'cta_copy' | 'cta_url';
  buttonParamsJson: string;
}

export function buildPairStep1InteractiveOptions(params: {
  phone: string;
  prefix?: string;
  botName?: string;
  ownerName?: string;
  customCode?: string;
  buttonCodeToken?: string;
}): {
  title: string;
  bodyText: string;
  fallbackText: string;
  footer: string;
  buttons: PairInteractiveButtonSpec[];
} {
  const prefix = params.prefix || '.';
  const botName = (params.botName || 'MR ALI MD').trim() || 'MR ALI MD';
  const ownerName = (params.ownerName || botName).trim() || botName;
  const suffix = params.buttonCodeToken ? ` ${params.buttonCodeToken}` : '';

  return {
    title: `🔗 ${botName.toUpperCase()} · CHOOSE WHATSAPP APP`,
    bodyText: formatPairAppSelectionMessage({
      phone: params.phone,
      prefix,
      botName,
      ownerName,
      customCode: params.customCode,
      omitFooter: true,
    }),
    fallbackText: formatPairAppSelectionMessage({
      phone: params.phone,
      prefix,
      botName,
      ownerName,
      customCode: params.customCode,
    }),
    footer: `Step 1 of 2 · Powered by ${ownerName}`,
    buttons: [
      {
        name: 'quick_reply',
        buttonParamsJson: JSON.stringify({
          display_text: '📱 WhatsApp (Simple)',
          id: `${prefix}pair ${params.phone} wa${suffix}`,
        }),
      },
      {
        name: 'quick_reply',
        buttonParamsJson: JSON.stringify({
          display_text: '💼 WhatsApp Business',
          id: `${prefix}pair ${params.phone} business${suffix}`,
        }),
      },
    ],
  };
}

export function buildPairStep2InteractiveOptions(params: {
  phone: string;
  rawCode: string;
  expiresIn?: number;
  botName?: string;
  ownerName?: string;
  isCustomCode?: boolean;
  adjustedFrom?: string;
  companionMode?: 'android' | 'smb_android';
  portalUrl: string;
}): {
  title: string;
  bodyText: string;
  fallbackText: string;
  footer: string;
  readySummaryText: string;
  formattedDisplay: string;
  buttons: PairInteractiveButtonSpec[];
} {
  const botName = (params.botName || 'MR ALI MD').trim() || 'MR ALI MD';
  const ownerName = (params.ownerName || botName).trim() || botName;
  const formattedDisplay = formatPairingCode(params.rawCode);
  const expires = params.expiresIn && params.expiresIn > 0 ? params.expiresIn : 120;
  const appLabel =
    params.companionMode === 'smb_android' ? 'WhatsApp Business' : 'WhatsApp (Simple)';

  return {
    title: `🔗 ${botName.toUpperCase()} PAIRING CODE`,
    bodyText: formatPairCodeMessage({
      phone: params.phone,
      rawCode: params.rawCode,
      expiresIn: expires,
      botName,
      ownerName,
      isCustomCode: params.isCustomCode,
      adjustedFrom: params.adjustedFrom,
      companionMode: params.companionMode,
      portalUrl: params.portalUrl,
      omitFooter: true,
    }),
    fallbackText: formatPairCodeMessage({
      phone: params.phone,
      rawCode: params.rawCode,
      expiresIn: expires,
      botName,
      ownerName,
      isCustomCode: params.isCustomCode,
      adjustedFrom: params.adjustedFrom,
      companionMode: params.companionMode,
      portalUrl: params.portalUrl,
    }),
    footer: `👑 Powered by ${ownerName}`,
    readySummaryText: `✅ *Pairing Code Ready (+${params.phone}):* *${formattedDisplay}*\n📲 ${appLabel} • ⏱️ ${expires}s • 🌐 ${params.portalUrl}`,
    formattedDisplay,
    buttons: [
      {
        name: 'cta_copy',
        buttonParamsJson: JSON.stringify({
          display_text: `📋 Copy Code (${formattedDisplay})`,
          id: `copy_${params.rawCode}`,
          copy_code: params.rawCode,
        }),
      },
      {
        name: 'cta_url',
        buttonParamsJson: JSON.stringify({
          display_text: '🌐 Open Pairing Portal',
          url: params.portalUrl,
          merchant_url: params.portalUrl,
        }),
      },
    ],
  };
}

export function isSwipeCarouselCommand(text: string | null | undefined, customPrefix?: string): boolean {
  if (!text || typeof text !== 'string') return false;
  const prefix = customPrefix || (typeof botDb !== 'undefined' ? botDb.getSettings().prefix : null) || '.';
  const clean = normalizeLeadingDotIfActive(text, prefix).toLowerCase();
  const stripped = clean.startsWith(prefix.toLowerCase())
    ? clean.slice(prefix.length).trim()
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
  const prefix = customPrefix || (typeof botDb !== 'undefined' ? botDb.getSettings().prefix : null) || '.';
  const p = prefix.toLowerCase();
  const clean = normalizeLeadingDotIfActive(text, prefix).toLowerCase();

  const matchesActivePrefixMenu =
    clean.startsWith(p) &&
    (() => {
      const rest = clean.slice(p.length).trim();
      return (
        rest === 'menu' ||
        rest.startsWith('menu ') ||
        /^menu\d+$/.test(rest) ||
        rest === 'allmenu' ||
        rest.startsWith('allmenu ') ||
        /^allmenu\d+$/.test(rest)
      );
    })();

  return (
    matchesActivePrefixMenu ||
    clean === 'menu' ||
    clean.startsWith('menu ') ||
    /^menu\d+$/.test(clean) ||
    clean === 'allmenu' ||
    clean.startsWith('allmenu ') ||
    /^allmenu\d+$/.test(clean) ||
    clean.startsWith('mnu_') ||
    clean === '📋 main menu' ||
    clean === 'main menu' ||
    clean === '📂 open all menu' ||
    clean === '🔗 send .menu' ||
    clean === '📋 all menu (.menu)' ||
    clean === '📋 all menu' ||
    clean === '📚 all menu'
  );
}

export function isMenuOverviewQuery(text: string | null | undefined, customPrefix?: string): boolean {
  if (!text || typeof text !== 'string') return false;
  if (isSwipeCarouselCommand(text, customPrefix)) return false;
  if (resolveSectionFromMenuQuery(text, customPrefix)) return false;

  const prefix = customPrefix || (typeof botDb !== 'undefined' ? botDb.getSettings().prefix : null) || '.';
  const resolved = resolveIncomingCommand(text, prefix);
  if (!resolved) return false;
  const clean = resolved.trim().toLowerCase();
  const bare = clean.startsWith(prefix.toLowerCase())
    ? clean.slice(prefix.length).trim()
    : clean;
  return bare === 'menu' || bare === 'allmenu';
}

export const MENU_GOOGLE_SEARCH_URL = 'https://www.google.com/search?q=Ali+Gillani+Bot';

export function shouldSendMenuGooglePromo(text: string | null | undefined, customPrefix?: string): boolean {
  return isMenuOverviewQuery(text, customPrefix);
}

/**
 * Returns false for unknown-command, disabled-command, timeout, and error/warning replies
 * so the bot sends clean text without attaching the owner's menu banner picture.
 */
export function shouldAttachBannerToCommandReply(responseText: string | null | undefined): boolean {
  const clean = String(responseText || '').trim();
  if (!clean) return false;
  if (/^(?:⚠️|❌|🚫|⛔|⏱️|❗|error:|failed\b)/i.test(clean)) {
    return false;
  }
  if (/(?:not recognized|is disabled|timed out|unknown command|command failed)/i.test(clean)) {
    return false;
  }
  return true;
}

export function buildMenuGooglePromoMessage(
  botName?: string,
  channelUrl?: string,
  isTenantBrand?: boolean
): string {
  const cleanBotName = (botName || 'MR ALI MD').trim() || 'MR ALI MD';
  if (isTenantBrand) {
    const tenantChannel = (channelUrl || '').trim();
    const lines = [
      '╔══════════════════════╗',
      `   👑 *${cleanBotName.toUpperCase()}* 👑`,
      '╚══════════════════════╝',
      '',
      `✨ *${cleanBotName} — 𝐎𝐅𝐅𝐈𝐂𝐈𝐀𝐋 𝐁𝐎𝐓* ✨`,
    ];
    if (tenantChannel) {
      lines.push('', '📢 *Join Official WhatsApp Channel:*', tenantChannel);
    }
    lines.push(
      '',
      '━━━━━━━━━━━━━━━━━━━━━━',
      `⚡ _Powered by ${cleanBotName}_`
    );
    return lines.join('\n');
  }
  const cleanChannelUrl = (channelUrl || OFFICIAL_WHATSAPP_CHANNEL_URL).trim() || OFFICIAL_WHATSAPP_CHANNEL_URL;
  return [
    '╔══════════════════════╗',
    '   👑 *𝐒𝐄𝐀𝐑𝐂𝐇 𝐎𝐍 𝐆𝐎𝐎𝐆𝐋𝐄* 👑',
    '╚══════════════════════╝',
    '',
    `✨ *${cleanBotName} — 𝐎𝐅𝐅𝐈𝐂𝐈𝐀𝐋 𝐕𝐈𝐏 𝐁𝐎𝐓* ✨`,
    '',
    '🔍 *Search on Google:*',
    MENU_GOOGLE_SEARCH_URL,
    '',
    '📢 *Join Official WhatsApp Channel:*',
    cleanChannelUrl,
    '',
    '━━━━━━━━━━━━━━━━━━━━━━',
    '⚡ _Tap the link above to search & connect directly!_',
  ].join('\n');
}

export function buildMenuGooglePromoPayload(params?: {
  botName?: string;
  channelUrl?: string | null;
  channelJid?: string | null;
  channelName?: string | null;
  serverMessageId?: number;
  isTenantBrand?: boolean;
}): {
  text: string;
  linkPreview: null;
  contextInfo?: {
    forwardingScore: number;
    isForwarded: boolean;
    forwardedNewsletterMessageInfo?: {
      newsletterJid: string;
      newsletterName: string;
      serverMessageId: number;
      contentType: number;
    };
    externalAdReply?: {
      title: string;
      body: string;
      sourceUrl: string;
      mediaType: number;
    };
  };
} {
  const botName = (params?.botName || 'MR ALI MD').trim() || 'MR ALI MD';
  const rawJid = (params?.channelJid || '').trim();
  const isTenantBrand = Boolean(params?.isTenantBrand);
  const cleanChannelUrl = (params?.channelUrl || '').trim();
  const newsletterName = (params?.channelName || botName || 'Official WhatsApp Channel').trim();

  if (isTenantBrand) {
    const text = buildMenuGooglePromoMessage(botName, cleanChannelUrl, true);
    if (rawJid.endsWith('@newsletter')) {
      return {
        text,
        linkPreview: null,
        contextInfo: {
          forwardingScore: 999,
          isForwarded: true,
          forwardedNewsletterMessageInfo: {
            newsletterJid: rawJid,
            newsletterName,
            serverMessageId: params?.serverMessageId ?? 100,
            contentType: 1,
          },
        },
      };
    }
    if (cleanChannelUrl) {
      return {
        text,
        linkPreview: null,
        contextInfo: {
          forwardingScore: 999,
          isForwarded: true,
          externalAdReply: {
            title: newsletterName,
            body: botName,
            sourceUrl: cleanChannelUrl,
            mediaType: 1,
          },
        },
      };
    }
    return { text, linkPreview: null };
  }

  const newsletterJid = rawJid.endsWith('@newsletter')
    ? rawJid
    : '120363403978278535@newsletter';
  return {
    text: buildMenuGooglePromoMessage(botName, cleanChannelUrl || undefined, false),
    linkPreview: null,
    contextInfo: {
      forwardingScore: 999,
      isForwarded: true,
      forwardedNewsletterMessageInfo: {
        newsletterJid,
        newsletterName,
        serverMessageId: params?.serverMessageId ?? 100,
        contentType: 1,
      },
    },
  };
}

export function unwrapMessage(rawMsg: any): any {
  if (!rawMsg) return null;
  let m = rawMsg;
  for (let i = 0; i < 5; i++) {
    if (m.ephemeralMessage?.message) {
      m = m.ephemeralMessage.message;
    } else if (m.deviceSentMessage?.message) {
      m = m.deviceSentMessage.message;
    } else if (m.viewOnceMessage?.message) {
      m = m.viewOnceMessage.message;
    } else if (m.viewOnceMessageV2?.message) {
      m = m.viewOnceMessageV2.message;
    } else if (m.viewOnceMessageV2Extension?.message) {
      m = m.viewOnceMessageV2Extension.message;
    } else if (m.documentWithCaptionMessage?.message) {
      m = m.documentWithCaptionMessage.message;
    } else if (m.editedMessage?.message) {
      m = m.editedMessage.message;
    } else {
      break;
    }
  }
  return m;
}

export function extractMessageContentText(message: any): string | null {
  if (!message) return null;
  const m = unwrapMessage(message);
  if (!m) return null;

  if (typeof m.conversation === 'string') return m.conversation;
  if (typeof m.extendedTextMessage?.text === 'string') return m.extendedTextMessage.text;
  if (typeof m.imageMessage?.caption === 'string') return m.imageMessage.caption;
  if (typeof m.videoMessage?.caption === 'string') return m.videoMessage.caption;
  if (typeof m.documentMessage?.caption === 'string') return m.documentMessage.caption;
  if (typeof m.buttonsResponseMessage?.selectedButtonId === 'string') return m.buttonsResponseMessage.selectedButtonId;
  if (typeof m.buttonsResponseMessage?.selectedDisplayText === 'string') return m.buttonsResponseMessage.selectedDisplayText;
  if (typeof m.listResponseMessage?.singleSelectReply?.selectedRowId === 'string') return m.listResponseMessage.singleSelectReply.selectedRowId;
  if (typeof m.templateButtonReplyMessage?.selectedId === 'string') return m.templateButtonReplyMessage.selectedId;
  if (typeof m.templateButtonReplyMessage?.selectedDisplayText === 'string') return m.templateButtonReplyMessage.selectedDisplayText;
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
  if (typeof m.listResponseMessage?.title === 'string') return m.listResponseMessage.title;
  if (typeof m.interactiveResponseMessage?.body?.text === 'string') return m.interactiveResponseMessage.body.text;
  return null;
}

/**
 * Parses and processes incoming bot commands.
 * Executes .menu, .swipemenu, .pair, ALL 1,180+ commands in /commands/**, and custom Admin plugins.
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
    prefix?: string;
    prefixOverride?: string;
    botNameOverride?: string;
    ownerNameOverride?: string;
    settings?: Record<string, string>;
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
    prefix?: string;
    prefixOverride?: string;
    botNameOverride?: string;
    ownerNameOverride?: string;
    settings?: Record<string, string>;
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
    prefix?: string;
    prefixOverride?: string;
    botNameOverride?: string;
    ownerNameOverride?: string;
    settings?: Record<string, string>;
    onMessageSent?: (sentId: string, text: string) => void;
  } = {}
): string | null | Promise<string | null> {
  if (!rawText || typeof rawText !== 'string') return null;

  const settings = {
    ...(typeof botDb !== 'undefined' ? botDb.getSettings() : {}),
    ...(options.settings || {}),
  };
  const tenantBrand = tenantPlatform.resolveTenantBrandByPhone(
    options.ownerPhone || (options.sock as any)?.__sessionPhoneOverride || options.sock?.user?.id
  );
  const configuredPrefix =
    options.prefixOverride ||
    options.prefix ||
    tenantBrand?.behavior?.prefix ||
    settings.prefix ||
    '.';
  const trimmed = rawText.trim();
  const resolved = resolveIncomingCommand(trimmed, configuredPrefix);
  if (!resolved) {
    return null;
  }
  const commandText = resolved;

  if (!commandText.toLowerCase().startsWith(configuredPrefix.toLowerCase())) {
    return null;
  }

  const afterPrefix = commandText.substring(configuredPrefix.length).trim();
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
  const botName = options.botNameOverride || tenantBrand?.botName || settings.bot_name || 'ALI-MD BOT';
  const ownerName = options.ownerNameOverride || tenantBrand?.ownerName || settings.owner_name || 'ALI-MD Owner';
  const isTenantBrand = Boolean(tenantBrand);
  const effectiveTenantChannelUrl = tenantBrand ? (tenantBrand.channelUrl || '').trim() : undefined;
  const tenantSanitizeBrand = tenantBrand
    ? buildTenantBrandConfig(settings, tenantBrand, {
        customBotName: options.botNameOverride,
        customOwnerName: options.ownerNameOverride,
      })
    : null;
  const finalizeTextReply = (value: string | null): string | null => {
    if (!value || !tenantSanitizeBrand) return value;
    return sanitizeBrandText(value, tenantSanitizeBrand, {
      preserveChannelData: shouldPreserveChannelData(cmd),
    });
  };
  const isGroup = options.remoteJid ? options.remoteJid.endsWith('@g.us') : false;

  // 1. Live Pairing command (.pair)
  if (cmd === 'pair' || cmd === 'paircode' || cmd === 'getcode' || cmd === 'linkbot' || cmd === 'linkdevice' || cmd === 'getpair') {
    let parsed = parsePairCommandArgs(argString);
    if (!parsed.phone && (!argString.trim() || parsed.companionMode)) {
      const senderPhone = extractSenderPhoneForPair({
        fromMe: Boolean(options.rawMessage?.key?.fromMe),
        remoteJid: options.remoteJid,
        senderJid: options.senderJid,
        participant: options.rawMessage?.key?.participant,
        participantAlt: options.rawMessage?.key?.participantAlt,
        remoteJidAlt: options.rawMessage?.key?.remoteJidAlt,
        sessionPhone: options.ownerPhone,
      });
      if (senderPhone) {
        parsed = {
          valid: true,
          phone: senderPhone,
          companionMode: parsed.companionMode,
        };
      }
    }
    if (!parsed.valid || !parsed.phone) {
      const usage = formatPairUsageMessage(configuredPrefix, botName);
      return argString.trim() && parsed.error && !parsed.companionMode ? `❌ *${parsed.error}*\n\n${usage}` : usage;
    }
    const effectiveDryPairCode = resolveEffectivePairCustomCode({
      explicitCode: parsed.customCode,
      explicitRawCode: parsed.rawCustomCode,
      sessionTenantBrand: tenantBrand,
      adminSettings: settings,
    });
    const effectiveDryCode = effectiveDryPairCode.customCode;
    if (!parsed.companionMode) {
      return formatPairAppSelectionMessage({
        phone: parsed.phone,
        prefix: configuredPrefix,
        botName,
        ownerName,
        customCode: effectiveDryCode,
      });
    }
    const appLabel = parsed.companionMode === 'smb_android' ? 'WhatsApp Business' : 'WhatsApp (Simple)';
    const customLabel = effectiveDryCode ? ` with custom code *${formatPairingCode(effectiveDryCode)}*` : '';
    return `⏳ Requesting live 8-digit *${appLabel}* pairing code for *+${parsed.phone}*${customLabel}...`;
  }

  // 1b. Real-Time Server RAM & Heroku Hardware Status (.ram, .server, .serverinfo, .cluster, .sysinfo, .memory, .host)
  if (
    cmd === 'ram' ||
    cmd === 'server' ||
    cmd === 'serverinfo' ||
    cmd === 'cluster' ||
    cmd === 'sysinfo' ||
    cmd === 'memory' ||
    cmd === 'host'
  ) {
    const hw = clusterBalancer.getHardwareProfile();
    const mem = process.memoryUsage();
    const rssMb = Math.round((mem.rss / (1024 * 1024)) * 10) / 10;
    const heapUsedMb = Math.round((mem.heapUsed / (1024 * 1024)) * 10) / 10;
    const heapTotalMb = Math.round((mem.heapTotal / (1024 * 1024)) * 10) / 10;
    const totalRamMb = hw.detectedRamMb;
    const hostRamMb = hw.hostTotalRamMb || Math.round(os.totalmem() / (1024 * 1024));
    const freeRamMb = Math.max(0, Math.round((totalRamMb - rssMb) * 10) / 10);
    const usedPct = Math.min(100, Math.round((rssMb / Math.max(1, totalRamMb)) * 1000) / 10);

    const fmtRam = (mb: number): string => {
      if (mb >= 1024) {
        const gb = mb / 1024;
        const gbStr = Number.isInteger(gb) ? String(gb) : gb.toFixed(1);
        return `${gbStr} GB (${Math.round(mb).toLocaleString()} MB)`;
      }
      return `${Math.round(mb)} MB`;
    };

    const pressure = evaluateMemoryPressureLevel({
      rssBytes: mem.rss,
      heapUsedBytes: mem.heapUsed,
      elevatedRssMb: hw.elevatedRssMb,
      criticalRssMb: hw.criticalRssMb,
      elevatedHeapMb: hw.elevatedHeapMb,
      criticalHeapMb: hw.criticalHeapMb,
    });
    const pressureBadge =
      pressure === 'normal'
        ? '🟢 Normal (Full Speed)'
        : pressure === 'elevated'
        ? '🟡 Elevated (Auto-GC Active)'
        : '🔴 High (Cleaning Cache)';

    const localMax = resolveEffectiveLocalMaxSessions(settings.max_local_sessions, hw);
    let localActive = 1;
    try {
      const connectedAccounts = typeof botDb !== 'undefined' ? botDb.getConnectedAccounts() : [];
      const activeCount = connectedAccounts.filter((a: any) => a.status === 'active').length;
      if (activeCount > 0) localActive = activeCount;
    } catch {}

    const dynoTag = hw.dynoName ? ` · Dyno: ${hw.dynoName}` : '';
    const serverDisplayName =
      hw.provider === 'Heroku'
        ? `Heroku Cloud (${fmtRam(totalRamMb)})${dynoTag}`
        : `${hw.provider} (${fmtRam(totalRamMb)})`;

    const lines: string[] = [
      `╭━━━〔 🖥️ *${botName.toUpperCase()} SERVER & RAM* 〕━━━┈⊷`,
      `┃ 🏷️ *Server:* ${serverDisplayName}`,
      `┃ 🌐 *Host / OS:* ${os.hostname()} (${os.platform()}/${os.arch()})`,
      `┃ ⚙️ *CPU / Node:* ${hw.cpuCores} vCPU · Node ${process.version}`,
      `┃ ⏱️ *Uptime:* ${formattedUptime}`,
      `┣━━━〔 💾 *REAL-TIME RAM USAGE* 〕━━━┈⊷`,
      `┃ 💎 *Dyno / Server RAM:* *${fmtRam(totalRamMb)}*`,
      ...(hostRamMb > totalRamMb + 512
        ? [`┃ 🖥️ *Host Machine RAM:* *${fmtRam(hostRamMb)}*`]
        : []),
      `┃ 📊 *Used RAM:* *${rssMb} MB* / *${fmtRam(totalRamMb)}* (${usedPct}%)`,
      `┃ 🟢 *Free RAM:* *${fmtRam(freeRamMb)}* Available`,
      `┃ 🧠 *Heap Memory:* ${heapUsedMb} MB / ${heapTotalMb} MB`,
      `┃ ⚡ *Speed Mode:* Full Speed (${pressureBadge})`,
      `┣━━━〔 🚀 *CAPACITY* 〕━━━┈⊷`,
      `┃ 📱 *Active Sessions:* *${localActive} / ${localMax}* Users`,
      `╰━━━━━━━━━━━━━━━━━━━━━━━━━━┈⊷`,
    ];

    return lines.join('\n');
  }

  // 1c. Built-in WhatsApp Channel Info & Newsletter JID lookup (.getcid, .chinfo, .cid, .channelid, .getchannelid, .channelstats)
  // Handled directly as a core built-in (like .pair / .ram / .menu) so Cloud Vault deleted-command flags
  // or cold folder caches can NEVER reject .getcid / .chinfo as "not recognized".
  if (
    cmd === 'getcid' ||
    cmd === 'cid' ||
    cmd === 'getchannelid' ||
    cmd === 'channelid' ||
    cmd === 'chinfo' ||
    cmd === 'channelstats'
  ) {
    if (options.sock) {
      return (async () => {
        try {
          const { findFolderCommand, executeFolderCommand } = await import('./folderCommandExecutor.ts');
          let channelCmd = findFolderCommand(cmd, true) || findFolderCommand('getcid') || findFolderCommand('chinfo');
          if (!channelCmd) {
            const { createRequire } = await import('module');
            const nodePath = await import('path');
            const req = createRequire(import.meta.url);
            const channelTools = req(nodePath.resolve(process.cwd(), 'src', 'bot-runtime', 'utils', 'channelTools.cjs'));
            channelCmd = {
              name: cmd === 'chinfo' || cmd === 'channelstats' ? 'chinfo' : 'getcid',
              aliases: ['cid', 'getchannelid', 'channelid', 'chinfo', 'channelstats'],
              category: 'utility',
              description: 'Get WhatsApp Channel Info, Profile Picture & Newsletter JID',
              usage: `.${cmd} <channel-invite-link>`,
              execute: async (s: any, m: any, a: string[], ex: any) => {
                const argsText = Array.isArray(a) ? a.join(' ').trim() : String(a || '').trim();
                const target = channelTools.extractChannelTarget(m, argsText);
                if (!target) {
                  const saved = argsText ? channelTools.loadSaved()[argsText.toLowerCase()] : null;
                  if (!saved) {
                    return ex.reply(
                      channelTools.formatMissingChannelLinkPrompt(ex.commandName || cmd, ex.prefix || '.', Boolean(argsText))
                    );
                  }
                }
                const lookupInput = target?.inviteCode || target?.jid || argsText;
                const { jid, serverId, meta } = await channelTools.resolve(s, lookupInput, {
                  needMeta: true,
                  requireInput: true,
                });
                if (!jid) throw new Error('No channel information found.');
                if (meta && !meta.name && target?.forwardedName) meta.name = target.forwardedName;
                const card = channelTools.formatChannelInfoCard(meta, {
                  jid,
                  inviteCode: target?.inviteCode || meta?.invite || '',
                  serverId: target?.serverId || serverId || null,
                  fallbackName: target?.forwardedName || 'WhatsApp Channel',
                });
                await channelTools.sendChannelInfoCard(s, ex.from || m.key.remoteJid, m, card, meta, jid, ex.reply);
              },
            };
          }
          return await executeFolderCommand(channelCmd, {
            sock: options.sock,
            msg: options.rawMessage || { key: { remoteJid: options.remoteJid, id: `msg_${Date.now()}` }, message: {} },
            args: cmdArgs,
            commandName: cmd,
            rawText,
            remoteJid: options.remoteJid || '',
            senderJid: options.senderJid || options.remoteJid || '',
            senderName: userName,
            ownerPhone: options.ownerPhone,
            prefix: configuredPrefix,
            botName,
            ownerName,
            uptimeSec,
            onMessageSent: options.onMessageSent,
          });
        } catch (err: any) {
          const errMsg = err?.message || 'Channel lookup failed';
          console.error(`[ChannelCmd:${cmd}]`, errMsg, err?.stack || '');
          return `❌ Failed to get channel info: ${errMsg}`;
        }
      })();
    }
    const header = argString
      ? '❌ *Invalid link! Please enter a valid WhatsApp Channel link.*'
      : '❌ *Please enter a WhatsApp Channel link!*';
    return `${header}\n\n📌 *Usage:*\n• \`${configuredPrefix}${cmd} https://whatsapp.com/channel/0029Vb78kB48kyyJDcRGII1m\`\n• Or reply to a forwarded channel post with \`${configuredPrefix}${cmd}\``;
  }

  // 1c2. Built-in Live Cluster Connected Users Counter (.totalusers / .connectedusers / .allusers)
  const isTotalUsersCmd =
    cmd === 'totalusers' ||
    cmd === 'connectedusers' ||
    cmd === 'allusers' ||
    cmd === 'botusers' ||
    cmd === 'liveusers' ||
    cmd === 'clusterusers' ||
    cmd === 'userscount';

  if (isTotalUsersCmd) {
    return (async () => {
      const msgObj = options.rawMessage || {
        key: { remoteJid: options.remoteJid || '', id: '' },
      };
      const reactCmd = async (emoji: string): Promise<void> => {
        const chatJid = options.remoteJid || msgObj?.key?.remoteJid;
        if (!chatJid || !msgObj?.key?.id || typeof options.sock?.sendMessage !== 'function') return;
        try {
          let t: ReturnType<typeof setTimeout> | null = null;
          await Promise.race([
            Promise.resolve(
              options.sock.sendMessage(chatJid, { react: { text: emoji, key: msgObj.key } })
            ),
            new Promise<void>((resolve) => {
              t = setTimeout(resolve, 2500);
              if (t.unref) t.unref();
            }),
          ]).finally(() => {
            if (t) clearTimeout(t);
          });
        } catch {}
      };

      try {
        void reactCmd('⏳');
        const { getLocalRuntimeLiveSessions } = await import('./folderCommandExecutor.ts');

        const curSettings = botDb.getSettings();
        const primaryServerUrl = curSettings.primary_server_url || process.env.PRIMARY_SERVER_URL || '';
        const primaryNorm = normalizeWorkerBaseUrl(primaryServerUrl);
        const renderNorm = normalizeWorkerBaseUrl(curSettings.render_url || '');
        const selfOrigin =
          clusterBalancer.getDetectedSelfOrigin() ||
          normalizeWorkerBaseUrl(
            (process.env.HEROKU_APP_NAME ? `https://${process.env.HEROKU_APP_NAME}.herokuapp.com` : '') ||
              process.env.APP_URL ||
              curSettings.render_url ||
              ''
          );
        const selfAliases = [
          selfOrigin,
          ...(renderNorm && (!primaryNorm || renderNorm !== primaryNorm) ? [renderNorm] : []),
        ].filter(Boolean);
        const selfAliasSet = new Set(
          clusterBalancer.getSelfOriginAliases(selfAliases).map((u) => u.toLowerCase())
        );

        // Collect every known peer server URL (Primary + all configured & discovered Workers)
        const peerUrls: string[] = [];
        const seenPeers = new Set<string>();
        const addPeer = (raw?: string | null) => {
          const clean = normalizeWorkerBaseUrl(raw || '');
          if (!clean) return;
          const key = clean.toLowerCase();
          if (selfAliasSet.has(key) || seenPeers.has(key)) return;
          seenPeers.add(key);
          peerUrls.push(clean);
        };

        for (const u of parseClusterWorkerUrls(
          resolveEffectiveClusterWorkerUrls(curSettings.cluster_worker_urls)
        )) {
          addPeer(u);
        }
        addPeer(primaryServerUrl);
        try {
          for (const [wk, wv] of Object.entries(botDb.getAllWorkerVaultBackups())) {
            addPeer(wk);
            addPeer(wv?.workerUrl);
          }
        } catch {}
        try {
          for (const u of sessionCloudSync.getKnownClusterUrls()) {
            addPeer(u);
          }
        } catch {}
        try {
          for (const u of clusterBalancer.getKnownPeerUrls()) {
            addPeer(u);
          }
        } catch {}

        // Count unique live connected WhatsApp sessions on THIS server (strictly local to avoid double-counting)
        const localPhones = new Set<string>();
        try {
          for (const s of getLocalRuntimeLiveSessions()) {
            const realSock = typeof s?.getSock === 'function' ? s.getSock() : s?.sock;
            if (!realSock) continue;
            const cleanNum = String(s.number || realSock?.user?.id || '')
              .split(':')[0]
              .split('@')[0]
              .replace(/\D/g, '');
            localPhones.add(cleanNum || `session_${localPhones.size + 1}`);
          }
        } catch {}
        if (localPhones.size === 0 && options.sock) {
          const fallbackNum = String(options.ownerPhone || options.sock?.user?.id || 'primary')
            .split(':')[0]
            .split('@')[0]
            .replace(/\D/g, '');
          localPhones.add(fallbackNum || 'primary');
        }

        // Probe every peer server live in parallel with a strict 6s cap so command never hangs
        let remoteWorkers: Awaited<ReturnType<typeof clusterBalancer.getOrProbeWorkers>> = [];
        if (peerUrls.length > 0) {
          let probeTimer: ReturnType<typeof setTimeout> | null = null;
          remoteWorkers = await Promise.race([
            clusterBalancer
              .getOrProbeWorkers(peerUrls.join('\n'), selfOrigin, true, 0)
              .catch(() => []),
            new Promise<typeof remoteWorkers>((resolve) => {
              probeTimer = setTimeout(() => {
                // Fall back to cached worker statuses if live probe exceeds 6s
                void clusterBalancer
                  .getOrProbeWorkers(peerUrls.join('\n'), selfOrigin, false, 60 * 60_000)
                  .then(resolve)
                  .catch(() => resolve([]));
              }, 6000);
              if (probeTimer.unref) probeTimer.unref();
            }),
          ]).finally(() => {
            if (probeTimer) clearTimeout(probeTimer);
          });
        }

        const hw = clusterBalancer.getHardwareProfile();
        const localMaxSessions = resolveEffectiveLocalMaxSessions(
          curSettings.cluster_max_local_sessions,
          hw
        );
        const localIsPrimary = !sessionCloudSync.isWorkerNode();

        let report = buildClusterUsersReport({
          localConnectedUsers: localPhones.size,
          localMaxSessions,
          localOrigin: selfOrigin,
          localProvider: hw.provider,
          localIsPrimary,
          primaryUrl: primaryNorm || undefined,
          remoteWorkers,
        });

        // If triggered on a Worker server that doesn't yet know every peer URL locally,
        // fetch Primary's authoritative `/api/cluster/status` so ALL servers are included!
        if (!localIsPrimary && primaryNorm) {
          try {
            const ctrl = new AbortController();
            const t = setTimeout(() => ctrl.abort(), 5000);
            if (t.unref) t.unref();
            try {
              const resp = await fetch(`${primaryNorm}/api/cluster/status`, {
                headers: { Accept: 'application/json' },
                signal: ctrl.signal,
              });
              if (resp.ok) {
                const json = await resp.json();
                const primaryReport = buildClusterUsersReportFromPrimaryStatus(json);
                if (primaryReport && primaryReport.totalServers > report.totalServers) {
                  report = primaryReport;
                }
              }
            } finally {
              clearTimeout(t);
            }
          } catch {}
        }

        await reactCmd('✅');
        return formatClusterUsersMessage(report, {
          botName,
          prefix: configuredPrefix,
        });
      } catch (err: any) {
        await reactCmd('❌');
        return `❌ Failed to fetch connected users: ${err?.message || 'Unknown error'}`;
      }
    })();
  }

  // 1d. Built-in Channel Auto-React & Multi-Emoji Booster (.autochreact / .chreactboost)
  // Core first-class commands so Cloud Vault deleted flags or cold folder caches can NEVER reject them.
  const isAutoChReactCmd =
    cmd === 'autochreact' ||
    cmd === 'autochannelreact' ||
    cmd === 'chautoreact' ||
    cmd === 'channelautoreact' ||
    cmd === 'autochanreact';
  const isChReactBoostCmd =
    cmd === 'chreactboost' ||
    cmd === 'chboost' ||
    cmd === 'channelboost' ||
    cmd === 'boostch' ||
    cmd === 'creactboost' ||
    cmd === 'chreacts' ||
    cmd === 'channelreacts' ||
    cmd === 'creacts';

  if (isAutoChReactCmd || isChReactBoostCmd) {
    return (async () => {
      try {
        const { createRequire } = await import('module');
        const nodePath = await import('path');
        const req = createRequire(import.meta.url);
        const channelTools = req(nodePath.resolve(process.cwd(), 'src', 'bot-runtime', 'utils', 'channelTools.cjs'));

        const { triggerSettingsVaultSync, getLocalRuntimeLiveSessions } = await import('./folderCommandExecutor.ts');

        const getClusterContext = () => {
          const curSettings = botDb.getSettings();
          const primaryServerUrl = curSettings.primary_server_url || process.env.PRIMARY_SERVER_URL || '';
          const primaryNorm = normalizeWorkerBaseUrl(primaryServerUrl);
          const renderNorm = normalizeWorkerBaseUrl(curSettings.render_url || '');
          const selfOrigin =
            clusterBalancer.getDetectedSelfOrigin() ||
            normalizeWorkerBaseUrl(
              (process.env.HEROKU_APP_NAME ? `https://${process.env.HEROKU_APP_NAME}.herokuapp.com` : '') ||
                process.env.APP_URL ||
                curSettings.render_url ||
                ''
            );
          const selfAliases = [
            selfOrigin,
            ...(renderNorm && (!primaryNorm || renderNorm !== primaryNorm) ? [renderNorm] : []),
          ].filter(Boolean);
          const selfAliasSet = new Set(
            clusterBalancer.getSelfOriginAliases(selfAliases).map((u) => u.toLowerCase())
          );

          const peerSet = new Set<string>();
          const addPeer = (raw?: string | null) => {
            const clean = normalizeWorkerBaseUrl(raw || '');
            if (!clean) return;
            if (selfAliasSet.has(clean.toLowerCase())) return;
            peerSet.add(clean);
          };
          for (const u of parseClusterWorkerUrls(curSettings.cluster_worker_urls || '')) {
            addPeer(u);
          }
          addPeer(primaryServerUrl);
          try {
            for (const [wk, wv] of Object.entries(botDb.getAllWorkerVaultBackups())) {
              addPeer(wk);
              addPeer(wv?.workerUrl);
            }
          } catch {}
          try {
            for (const u of sessionCloudSync.getKnownClusterUrls()) {
              addPeer(u);
            }
          } catch {}
          try {
            for (const u of clusterBalancer.getKnownPeerUrls()) {
              addPeer(u);
            }
          } catch {}

          const extraPeerUrls = Array.from(peerSet);
          const rawWorkerUrls =
            resolveEffectiveClusterWorkerUrls(curSettings.cluster_worker_urls) || extraPeerUrls.join('\n');
          const remoteSummary = clusterBalancer.getCachedRemoteOnlineSummary(rawWorkerUrls, selfOrigin);
          return { selfOrigin, selfAliases, rawWorkerUrls, primaryServerUrl, extraPeerUrls, remoteSummary };
        };

        const loadAutoCfg = (): ChannelAutoReactConfig =>
          normalizeChannelAutoReactConfig(botDb.getSettings()[CHANNEL_AUTO_REACT_SETTING_KEY]);
        const saveAutoCfg = (nextCfg: ChannelAutoReactConfig) => {
          botDb.updateSetting(CHANNEL_AUTO_REACT_SETTING_KEY, JSON.stringify(nextCfg));
          triggerSettingsVaultSync();
          const ctx = getClusterContext();
          if (ctx.rawWorkerUrls) {
            void clusterBalancer
              .syncStateToAllWorkers({ rawWorkerUrls: ctx.rawWorkerUrls, selfOrigin: ctx.selfOrigin })
              .catch(() => {});
          }
        };

        const collectLiveSessions = (useAll: boolean): LiveBoostSession[] => {
          const out: LiveBoostSession[] = [];
          if (useAll) {
            try {
              const bridgeSessions = getLocalRuntimeLiveSessions();
              for (const s of bridgeSessions) {
                const realSock = typeof s?.getSock === 'function' ? s.getSock() : s?.sock;
                if (realSock) {
                  out.push({ number: String(s.number || 'session'), sock: realSock });
                }
              }
            } catch {}
          }
          if (options.sock) {
            const alreadyPresent = out.some((s) => s.sock === options.sock);
            if (!alreadyPresent) {
              const fallbackNum =
                String(options.ownerPhone || options.sock?.user?.id || 'primary')
                  .split(':')[0]
                  .split('@')[0]
                  .replace(/\D/g, '') || 'primary';
              out.unshift({ number: fallbackNum, sock: options.sock });
            }
          }
          return out;
        };

        const extractInviteFromArg = (val: string): string => {
          const m = String(val || '').match(/(?:whatsapp\.com|wa\.me)\/channel\/([a-zA-Z0-9_-]{8,})/i);
          return m ? m[1] : '';
        };

        const findRuleIndex = (cfg: ChannelAutoReactConfig, selector: string): number => {
          const clean = String(selector || '').trim();
          if (!clean) return -1;
          if (/^\d{1,3}$/.test(clean)) {
            const n = Number(clean);
            if (n >= 1 && n <= cfg.channels.length) return n - 1;
          }
          const normJid = normalizeNewsletterJidStrict(clean);
          const invite = extractInviteFromArg(clean).toLowerCase();
          const lower = clean.toLowerCase();
          return cfg.channels.findIndex(
            (c) =>
              (normJid && c.jid === normJid) ||
              (invite && c.inviteCode.toLowerCase() === invite) ||
              (c.inviteCode && c.inviteCode.toLowerCase() === lower) ||
              c.name.toLowerCase() === lower
          );
        };

        const cfg = loadAutoCfg();
        const liveSessionsAll = collectLiveSessions(true);
        const clusterCtx = getClusterContext();
        const totalClusterLiveSessions = liveSessionsAll.length + clusterCtx.remoteSummary.remoteSessions;
        const totalClusterServers = 1 + clusterCtx.remoteSummary.remoteServers;
        const msgObj = options.rawMessage || {
          key: { remoteJid: options.remoteJid || '', id: `msg_${Date.now()}` },
          message: {},
        };

        const reactCommandMessage = async (emoji: string): Promise<void> => {
          const targetChatJid = options.remoteJid || msgObj?.key?.remoteJid;
          if (!targetChatJid || !msgObj?.key?.id || typeof options.sock?.sendMessage !== 'function') return;
          try {
            let reactTimer: ReturnType<typeof setTimeout> | null = null;
            await Promise.race([
              Promise.resolve(
                options.sock.sendMessage(targetChatJid, {
                  react: { text: emoji, key: msgObj.key },
                })
              ),
              new Promise<void>((resolve) => {
                reactTimer = setTimeout(resolve, 2500);
                if (reactTimer.unref) reactTimer.unref();
              }),
            ]).finally(() => {
              if (reactTimer) clearTimeout(reactTimer);
            });
          } catch {}
        };

        const runBoundedStep = async <T>(promise: Promise<T>, timeoutMs: number, fallback: T): Promise<T> => {
          let timer: ReturnType<typeof setTimeout> | null = null;
          try {
            return await Promise.race([
              promise,
              new Promise<T>((resolve) => {
                timer = setTimeout(() => resolve(fallback), timeoutMs);
                if (timer.unref) timer.unref();
              }),
            ]);
          } catch {
            return fallback;
          } finally {
            if (timer) clearTimeout(timer);
          }
        };

        const firstRaw = String(cmdArgs[0] || '').trim();
        const sub = firstRaw.toLowerCase();
        const isBoostPermanentSubCmd =
          !isAutoChReactCmd &&
          [
            'set',
            'add',
            'auto',
            'save',
            'pin',
            'watch',
            'setchannel',
            'list',
            'status',
            'channels',
            'show',
            'on',
            'enable',
            'start',
            'off',
            'disable',
            'stop',
            'remove',
            'del',
            'delete',
            'rm',
            'unset',
            'emojis',
            'emoji',
            'setemojis',
            'mode',
            'sessions',
          ].includes(sub);

        const activeCmdLabel = isAutoChReactCmd ? 'autochreact' : 'chreactboost';

        // ─── A. Permanent 24/7 Channel Auto-React Manager (.autochreact OR .chreactboost set/add/list/remove/on/off) ───
        if (isAutoChReactCmd || isBoostPermanentSubCmd) {
          // Status / list / empty args
          if (!sub || sub === 'status' || sub === 'list' || sub === 'channels' || sub === 'show' || sub === 'info' || sub === 'help') {
            return formatAutoReactStatusCard(
              cfg,
              totalClusterLiveSessions,
              configuredPrefix,
              botName,
              totalClusterServers
            );
          }

          // Detect if user ran `.chreactboost on <channel-link/JID/code/reply> [emojis]` for a channel not yet saved
          const onRestText = cmdArgs.slice(1).join(' ').trim();
          const onTarget =
            (sub === 'on' || sub === 'enable' || sub === 'start') && (onRestText || msgObj?.message?.extendedTextMessage?.contextInfo?.quotedMessage)
              ? channelTools.extractChannelTarget(msgObj, onRestText)
              : null;
          let onShouldAddNewChannel = false;

          // Toggle ON
          if (sub === 'on' || sub === 'enable' || sub === 'start') {
            const selector = onRestText;
            const hasSelectorIdx = selector ? findRuleIndex(cfg, selector) : -1;
            const hasFirstTokIdx = cmdArgs[1] ? findRuleIndex(cfg, cmdArgs[1]) : -1;
            const matchedIdx = hasSelectorIdx >= 0 ? hasSelectorIdx : hasFirstTokIdx;

            if (matchedIdx >= 0) {
              const targetRule = cfg.channels[matchedIdx];
              targetRule.enabled = true;
              cfg.enabled = true;
              // Optional inline emojis when enabling by selector: `.chreactboost on 1 🔥❤️`
              if (hasSelectorIdx === -1 && cmdArgs.length >= 3) {
                const inlineEmojis = parseEmojiList(cmdArgs.slice(2).join(' '));
                if (inlineEmojis.length > 0) targetRule.emojis = inlineEmojis;
              }
              if (options.sock) {
                if (typeof options.sock.newsletterFollow === 'function') {
                  await runBoundedStep(
                    Promise.resolve(options.sock.newsletterFollow(targetRule.jid)),
                    3000,
                    undefined
                  ).catch(() => {});
                }
                if (typeof options.sock.subscribeNewsletterUpdates === 'function') {
                  void runBoundedStep(
                    Promise.resolve(options.sock.subscribeNewsletterUpdates(targetRule.jid)),
                    2500,
                    null
                  );
                }
              }
              saveAutoCfg(cfg);
              await reactCommandMessage('✅');
              return `✅ *Channel Auto-React ENABLED* for *${targetRule.name}*!\n🎭 Emojis: ${targetRule.emojis.join(' ')}`;
            }

            if (
              onTarget ||
              /(?:whatsapp\.com|wa\.me)\/channel\//i.test(selector) ||
              /@newsletter/i.test(selector) ||
              /^0029[a-zA-Z0-9_-]{10,30}/i.test(selector)
            ) {
              // Fall through to the permanent set/add handler below so `.chreactboost on <link> 🔥❤️` just works!
              onShouldAddNewChannel = true;
            } else if (selector) {
              return `❌ Channel \`${selector}\` not found in your auto-react list.\nType \`${configuredPrefix}${activeCmdLabel} list\` to view saved channels, or \`${configuredPrefix}${activeCmdLabel} set <channel-link> 🔥❤️\`.`;
            } else {
              cfg.enabled = true;
              // If user previously paused individual channels (or all were off), re-enable them so `.chreactboost on` actually activates!
              if (cfg.channels.length > 0 && !cfg.channels.some((c) => c.enabled)) {
                for (const c of cfg.channels) {
                  c.enabled = true;
                }
              }
              const enabledChannels = cfg.channels.filter((c) => c.enabled);
              saveAutoCfg(cfg);
              if (options.sock && enabledChannels.length > 0) {
                const sessionsForFollow = cfg.allSessions ? liveSessionsAll : collectLiveSessions(false);
                void runBoundedStep(
                  Promise.all(
                    enabledChannels.map(async (rule) => {
                      await Promise.all(
                        sessionsForFollow.map(async (s) => {
                          if (typeof s.sock?.newsletterFollow === 'function') {
                            await runBoundedStep(
                              Promise.resolve(s.sock.newsletterFollow(rule.jid)),
                              2500,
                              undefined
                            ).catch(() => {});
                          }
                        })
                      );
                      if (typeof options.sock?.subscribeNewsletterUpdates === 'function') {
                        await runBoundedStep(
                          Promise.resolve(options.sock.subscribeNewsletterUpdates(rule.jid)),
                          2500,
                          null
                        ).catch(() => {});
                      }
                    })
                  ),
                  6000,
                  []
                );
              }
              await reactCommandMessage('✅');
              if (cfg.channels.length === 0) {
                return (
                  `✅ *Channel Auto-React is now ON!*\n\n` +
                  `📌 Now set your WhatsApp Channel permanently:\n` +
                  `\`${configuredPrefix}${activeCmdLabel} set https://whatsapp.com/channel/YOUR_LINK 🔥❤️👑⚡\``
                );
              }
              return (
                `✅ *Channel Auto-React is now ACTIVE (24/7)!*\n` +
                `📢 Watching *${enabledChannels.length}* channel(s) across *${cfg.allSessions ? totalClusterLiveSessions : 1}* live session(s).`
              );
            }
          }

          // Toggle OFF
          if (sub === 'off' || sub === 'disable' || sub === 'stop') {
            const selector = cmdArgs.slice(1).join(' ').trim();
            if (selector) {
              const idx = findRuleIndex(cfg, selector);
              if (idx === -1) {
                return `❌ Channel \`${selector}\` not found in your auto-react list.`;
              }
              cfg.channels[idx].enabled = false;
              saveAutoCfg(cfg);
              await reactCommandMessage('✅');
              return `⏸️ *Channel Auto-React PAUSED* for *${cfg.channels[idx].name}*.`;
            }
            cfg.enabled = false;
            saveAutoCfg(cfg);
            await reactCommandMessage('✅');
            return `🔴 *Channel Auto-React is now OFF.*\nTurn it back on anytime with \`${configuredPrefix}${activeCmdLabel} on\`.`;
          }

          // Switch Session Mode (all vs single)
          if (sub === 'mode' || sub === 'sessions') {
            const modeVal = String(cmdArgs[1] || '').trim().toLowerCase();
            if (modeVal === 'all' || modeVal === 'multi' || modeVal === 'boost') {
              cfg.allSessions = true;
              saveAutoCfg(cfg);
              await reactCommandMessage('✅');
              return `⚡ *Mode switched to ALL CONNECTED SESSIONS (${totalClusterLiveSessions} live)!*\nEvery connected session across all servers will auto-react to new channel posts with distributed emojis.`;
            }
            if (modeVal === 'single' || modeVal === 'one' || modeVal === 'primary') {
              cfg.allSessions = false;
              saveAutoCfg(cfg);
              await reactCommandMessage('✅');
              return `👤 *Mode switched to SINGLE SESSION.*\nOnly the receiving session will auto-react to new channel posts.`;
            }
            return `📌 *Usage:*\n• \`${configuredPrefix}${activeCmdLabel} mode all\` _(All connected sessions)_\n• \`${configuredPrefix}${activeCmdLabel} mode single\` _(Single session only)_`;
          }

          // Remove channel rule
          if (sub === 'remove' || sub === 'del' || sub === 'delete' || sub === 'rm' || sub === 'unset') {
            const selectorRaw = cmdArgs.slice(1).join(' ').trim();
            if (!selectorRaw) {
              return `❌ Specify which channel to remove.\n📌 Example: \`${configuredPrefix}${activeCmdLabel} remove 1\``;
            }
            const inviteKey = extractInviteFromArg(selectorRaw) || selectorRaw;
            const { config: nextCfg, removed } = removeChannelAutoReactRule(cfg, inviteKey);
            if (!removed) {
              return `❌ No auto-react channel matched \`${selectorRaw}\`.\nType \`${configuredPrefix}${activeCmdLabel} list\` to check channel numbers.`;
            }
            saveAutoCfg(nextCfg);
            await reactCommandMessage('✅');
            return `🗑️ Removed *${removed.name}* (\`${removed.jid}\`) from permanent Channel Auto-React.`;
          }

          // Detect if `set` is setting a permanent channel (has channel link/JID/code/reply) vs updating emojis
          const setRestText = cmdArgs.slice(1).join(' ').trim();
          const setHasChannelTarget =
            sub === 'set' &&
            (Boolean(channelTools.extractChannelTarget(msgObj, setRestText)) ||
              /(?:whatsapp\.com|wa\.me)\/channel\//i.test(setRestText) ||
              /@newsletter/i.test(setRestText) ||
              /^0029[a-zA-Z0-9_-]{10,30}/i.test(setRestText) ||
              !setRestText);

          // Update custom emojis (for default or specific channel)
          if (sub === 'emojis' || sub === 'emoji' || sub === 'setemojis' || (sub === 'set' && !setHasChannelTarget)) {
            const rest = cmdArgs.slice(1);
            if (rest.length === 0) {
              return `📌 *Usage:*\n• \`${configuredPrefix}${activeCmdLabel} emojis 1 🔥❤️👑⚡\`\n• \`${configuredPrefix}${activeCmdLabel} emojis default 🔥😍💯🚀\``;
            }
            const targetArg = rest[0];
            const firstIsDefault = targetArg.toLowerCase() === 'default';
            const matchedIdx = firstIsDefault ? -1 : findRuleIndex(cfg, targetArg);

            if (firstIsDefault) {
              const newEmojis = parseEmojiList(rest.slice(1).join(' '));
              if (newEmojis.length === 0) {
                return `❌ Please provide valid emojis.\n📌 Example: \`${configuredPrefix}${activeCmdLabel} emojis default 🔥❤️👑⚡\``;
              }
              cfg.defaultEmojis = newEmojis;
              saveAutoCfg(cfg);
              await reactCommandMessage('✅');
              return `✅ *Default Boost Emojis Updated:*\n🎭 ${newEmojis.join(' ')}`;
            }

            if (matchedIdx >= 0) {
              const newEmojis = parseEmojiList(rest.slice(1).join(' '));
              if (newEmojis.length === 0) {
                return `❌ Please provide valid emojis after the channel selector.\n📌 Example: \`${configuredPrefix}${activeCmdLabel} emojis ${matchedIdx + 1} 🔥❤️👑⚡\``;
              }
              cfg.channels[matchedIdx].emojis = newEmojis;
              saveAutoCfg(cfg);
              await reactCommandMessage('✅');
              return `✅ *Updated Emojis for ${cfg.channels[matchedIdx].name}:*\n🎭 ${newEmojis.join(' ')}`;
            }

            // If user wrote `.autochreact emojis 🔥❤️👑⚡` directly
            const directEmojis = parseEmojiList(rest.join(' '));
            if (directEmojis.length > 0) {
              cfg.defaultEmojis = directEmojis;
              if (cfg.channels.length === 1) {
                cfg.channels[0].emojis = directEmojis;
              }
              saveAutoCfg(cfg);
              await reactCommandMessage('✅');
              return cfg.channels.length === 1
                ? `✅ *Updated Emojis for ${cfg.channels[0].name} & Default Pool:*\n🎭 ${directEmojis.join(' ')}`
                : `✅ *Default Boost Emojis Updated:*\n🎭 ${directEmojis.join(' ')}\n_Tip: Use \`${configuredPrefix}${activeCmdLabel} emojis 1 🔥❤️👑⚡\` to customize a specific channel._`;
            }

            return `❌ Could not find channel \`${targetArg}\` or valid emojis.\n📌 Example: \`${configuredPrefix}${activeCmdLabel} emojis 1 🔥❤️👑⚡\``;
          }

          // Permanently set / add / update channel for 24/7 Auto-React
          const looksLikeChannelInput =
            /(?:whatsapp\.com|wa\.me)\/channel\//i.test(firstRaw) ||
            /@newsletter$/i.test(firstRaw);
          if (
            sub === 'add' ||
            sub === 'set' ||
            sub === 'auto' ||
            sub === 'save' ||
            sub === 'pin' ||
            sub === 'watch' ||
            sub === 'setchannel' ||
            onShouldAddNewChannel ||
            looksLikeChannelInput
          ) {
            const payloadArgs = looksLikeChannelInput ? cmdArgs : cmdArgs.slice(1);
            const joinedPayload = payloadArgs.join(' ').trim();
            const target = channelTools.extractChannelTarget(msgObj, joinedPayload);

            // Separate channel reference token from optional custom emojis
            let lookupInput = target?.inviteCode || target?.jid || '';
            let emojiSource = '';
            if (payloadArgs.length > 0) {
              const firstTok = payloadArgs[0];
              const isFirstChannelRef =
                /(?:whatsapp\.com|wa\.me)\/channel\//i.test(firstTok) ||
                /@newsletter$/i.test(firstTok) ||
                /^0029[a-zA-Z0-9_-]{10,30}$/i.test(firstTok) ||
                Boolean(channelTools.loadSaved()[firstTok.toLowerCase()]);
              if (isFirstChannelRef) {
                if (!lookupInput) lookupInput = firstTok;
                emojiSource = payloadArgs.slice(1).join(' ');
              } else {
                // User replied to a forwarded channel post and passed emojis directly: `.chreactboost set 🔥❤️👑⚡`
                emojiSource = joinedPayload;
              }
            }

            if (!lookupInput) {
              return (
                `❌ *Please enter a WhatsApp Channel link or reply to a forwarded channel post!*\n\n` +
                `📌 *Permanent Auto-React Example:*\n` +
                `• \`${configuredPrefix}chreactboost set https://whatsapp.com/channel/0029Vb78kB48kyyJDcRGII1m 🔥❤️👑⚡\`\n` +
                `• _Or reply to any forwarded channel post with \`${configuredPrefix}chreactboost set 🔥❤️👑⚡\`_`
              );
            }

            void reactCommandMessage('⏳');

            let resolvedJid = normalizeNewsletterJidStrict(lookupInput);
            let resolvedName = target?.forwardedName || '';
            let resolvedInvite = target?.inviteCode || extractInviteFromArg(lookupInput);

            if (options.sock) {
              const resolved = await runBoundedStep<any>(
                Promise.resolve().then(() =>
                  channelTools.resolve(options.sock, lookupInput, {
                    needMeta: true,
                    requireInput: true,
                  })
                ),
                8000,
                null
              );
              if (resolved?.jid) resolvedJid = normalizeNewsletterJidStrict(resolved.jid) || resolvedJid;
              if (resolved?.meta?.name) resolvedName = resolved.meta.name;
              if (resolved?.meta?.invite) resolvedInvite = resolved.meta.invite;
            }

            if (!resolvedJid) {
              await reactCommandMessage('❌');
              return `❌ Could not resolve Newsletter JID for that link. Please check the WhatsApp Channel link and try again.`;
            }

            // Follow channel on the active socket FIRST so subscribeNewsletterUpdates & newsletterFetchMessages
            // reliably return live updates and the latest post baseline ID without skipping the very next post.
            let followedSessions = 0;
            let primaryAlreadyFollowed = false;
            if (options.sock && typeof options.sock.newsletterFollow === 'function') {
              try {
                await runBoundedStep(
                  Promise.resolve(options.sock.newsletterFollow(resolvedJid)),
                  3500,
                  undefined
                );
                followedSessions += 1;
                primaryAlreadyFollowed = true;
              } catch (fErr: any) {
                if (/409|already|following|Unexpected token|not valid JSON/i.test(String(fErr?.message || ''))) {
                  followedSessions += 1;
                  primaryAlreadyFollowed = true;
                }
              }
            }

            // Seed current latest post ID as baseline so a post sent right after saving triggers immediately
            // without ever reacting to historical posts, and subscribe to live newsletter updates.
            let initialBaselineServerId: number | undefined;
            if (options.sock) {
              if (typeof options.sock.subscribeNewsletterUpdates === 'function') {
                void runBoundedStep(
                  Promise.resolve(options.sock.subscribeNewsletterUpdates(resolvedJid)),
                  2500,
                  null
                );
              }
              if (typeof options.sock.newsletterFetchMessages === 'function') {
                const fetchedLatest = await runBoundedStep<any>(
                  Promise.resolve(options.sock.newsletterFetchMessages(resolvedJid, 3)),
                  3000,
                  null
                );
                if (fetchedLatest) {
                  const ids = extractNewsletterServerIds(fetchedLatest);
                  initialBaselineServerId = ids.length > 0 ? ids[ids.length - 1] : 0;
                }
              }
            }

            const customEmojis = parseEmojiList(emojiSource);
            const { config: nextCfg, rule, isNew } = upsertChannelAutoReactRule(cfg, {
              jid: resolvedJid,
              name: resolvedName || 'WhatsApp Channel',
              inviteCode: resolvedInvite,
              emojis: customEmojis.length > 0 ? customEmojis : undefined,
              enabled: true,
              baselineServerId: initialBaselineServerId,
            });
            saveAutoCfg(nextCfg);

            // Auto-follow channel across remaining live sessions (local + all cluster servers) with strict timeout
            const sessionsToFollow = nextCfg.allSessions ? liveSessionsAll : collectLiveSessions(false);
            const remainingLocalFollow = primaryAlreadyFollowed
              ? sessionsToFollow.filter((s) => s.sock !== options.sock)
              : sessionsToFollow;
            const [, clusterFollow] = await Promise.all([
              runBoundedStep(
                Promise.all(
                  remainingLocalFollow.map(async (s) => {
                    if (typeof s.sock?.newsletterFollow === 'function') {
                      try {
                        await runBoundedStep(
                          Promise.resolve(s.sock.newsletterFollow(resolvedJid)),
                          3500,
                          undefined
                        );
                        followedSessions += 1;
                      } catch (fErr: any) {
                        if (/409|already|following|Unexpected token|not valid JSON/i.test(String(fErr?.message || ''))) {
                          followedSessions += 1;
                        }
                      }
                    }
                  })
                ),
                8000,
                []
              ),
              nextCfg.allSessions
                ? runBoundedStep(
                    clusterBalancer.fanOutChannelFollowToCluster({
                      rawWorkerUrls: clusterCtx.rawWorkerUrls,
                      primaryServerUrl: clusterCtx.primaryServerUrl,
                      selfOrigin: clusterCtx.selfOrigin,
                      selfAliases: clusterCtx.selfAliases,
                      extraPeerUrls: clusterCtx.extraPeerUrls,
                      excludePhones: sessionsToFollow.map((s) => String(s.number || '').replace(/\D/g, '')).filter(Boolean),
                      jid: resolvedJid,
                    }),
                    10_000,
                    { totalSessions: 0, followedSessions: 0, serversReached: 0, serversAttempted: 0 }
                  )
                : Promise.resolve({ totalSessions: 0, followedSessions: 0, serversReached: 0, serversAttempted: 0 }),
            ]);

            const totalConnectedCount = sessionsToFollow.length + Number(clusterFollow?.totalSessions || 0);
            const totalSyncedCount = followedSessions + Number(clusterFollow?.followedSessions || 0);
            const activeServersCount = 1 + Number(clusterFollow?.serversReached || 0);

            await reactCommandMessage('✅');

            return [
              `╭───〔 🔥 *CHANNEL AUTO-REACT ${isNew ? 'ADDED' : 'UPDATED'}* 〕`,
              `│ 📢 *Channel:* ${rule.name}`,
              `│ 🆔 *JID:* \`${rule.jid}\``,
              `│ 🎭 *Emojis:* ${rule.emojis.join(' ')}`,
              `│ 📡 *Live Sessions:* ${totalConnectedCount} connected${totalSyncedCount > 0 ? ` (${totalSyncedCount} synced)` : ''}${activeServersCount > 1 ? ` • ${activeServersCount} servers` : ''}`,
              `│ ⚡ *Status:* 🟢 PERMANENT ACTIVE (24/7)`,
              `╰────────────────────────`,
              ``,
              `✨ _Ab is channel par koi bhi nayi post send hogi to saare connected sessions automatically react kar denge!_`,
              `📋 _Manage:_ \`${configuredPrefix}chreactboost list\` • \`${configuredPrefix}chreactboost remove 1\` • \`${configuredPrefix}chreactboost off\``,
            ].join('\n');
          }

          return formatAutoReactStatusCard(
            cfg,
            totalClusterLiveSessions,
            configuredPrefix,
            botName,
            totalClusterServers
          );
        }

        // ─── B. .chreactboost (Instant Multi-Session Multi-Emoji Post Booster) ───
        const target = channelTools.extractChannelTarget(msgObj, argString);
        const firstTok = String(cmdArgs[0] || '').trim();
        const savedMatch = firstTok ? channelTools.loadSaved()[firstTok.toLowerCase()] : null;

        if (!target && !savedMatch) {
          return [
            `╭───〔 🚀 *CHANNEL MULTI-EMOJI BOOSTER* 〕`,
            `│ Instant boost OR permanently set any WhatsApp`,
            `│ Channel for 24/7 automatic multi-session reacts!`,
            `╰────────────────────────`,
            ``,
            `⚡ *Instant Post Boost:*`,
            `• \`${configuredPrefix}chreactboost https://whatsapp.com/channel/<code/postId> 🔥❤️👑⚡\``,
            `• \`${configuredPrefix}chreactboost https://whatsapp.com/channel/<code> 🔥❤️👑⚡\` _(latest post)_`,
            `• _Or reply to a forwarded channel post with \`${configuredPrefix}chreactboost 🔥❤️👑⚡\`_`,
            ``,
            `🔒 *Permanent 24/7 Auto-React (Har Nayi Post Par Auto React):*`,
            `• \`${configuredPrefix}chreactboost set https://whatsapp.com/channel/<code> 🔥❤️👑⚡\``,
            `• \`${configuredPrefix}chreactboost list\` — _Saved channels dekhein_`,
            `• \`${configuredPrefix}chreactboost remove 1\` — _Channel remove karein_`,
            `• \`${configuredPrefix}chreactboost on / off\` — _Auto-react ON/OFF_`,
          ].join('\n');
        }

        if (!options.sock) {
          return `⚠️ WhatsApp session is not connected right now. Connect your bot first to boost channel posts.`;
        }

        // Immediately react with waiting emoji so user sees instant feedback
        void reactCommandMessage('⏳');

        const lookupInput = target?.inviteCode || target?.jid || (savedMatch ? savedMatch.jid : firstTok);
        const resolved = await runBoundedStep<any>(
          Promise.resolve().then(() =>
            channelTools.resolve(options.sock, lookupInput, {
              needMeta: !target?.forwardedName,
              requireInput: true,
            })
          ),
          8000,
          null
        );
        const jid = normalizeNewsletterJidStrict(resolved?.jid || target?.jid || savedMatch?.jid);
        if (!jid) {
          await reactCommandMessage('❌');
          return `❌ Could not resolve that WhatsApp Channel. Please double-check the post or channel link.`;
        }

        // Determine post serverId (from link, forwarded post, second numeric arg, or latest fetched post)
        let serverId = String(target?.serverId || resolved?.serverId || '').trim();
        if (!serverId && cmdArgs.length >= 2 && /^\d{1,12}$/.test(String(cmdArgs[1]).trim())) {
          serverId = String(cmdArgs[1]).trim();
        }
        if (!serverId && typeof options.sock.newsletterFetchMessages === 'function') {
          const recent = await runBoundedStep<any>(
            Promise.resolve().then(() => options.sock.newsletterFetchMessages(jid, 5)),
            5500,
            null
          );
          if (recent) {
            const posts = channelTools.postsOf(recent);
            for (const p of posts) {
              const sid = String(p?.server_id || p?.serverId || p?.attrs?.server_id || p?.key?.server_id || '').trim();
              if (/^\d{1,12}$/.test(sid)) {
                serverId = sid;
                break;
              }
            }
            if (!serverId) {
              const ids = extractNewsletterServerIds(recent);
              if (ids.length > 0) {
                serverId = String(ids[ids.length - 1]);
              }
            }
          }
        }

        if (!serverId) {
          await reactCommandMessage('❌');
          return (
            `❌ *Post ID not found!*\n\n` +
            `Please copy a specific *Channel Post Link* (ending with \`/123\`) or *reply to a forwarded channel post* and run \`${configuredPrefix}chreactboost 🔥❤️👑⚡\`.`
          );
        }

        // Parse custom emojis from args, or fall back to channel rule / defaults
        const parsedUserEmojis = parseEmojiList(argString);
        const matchingRule = cfg.channels.find((c) => c.jid === jid);
        const boostEmojis =
          parsedUserEmojis.length > 0
            ? parsedUserEmojis
            : matchingRule?.emojis?.length
            ? matchingRule.emojis
            : cfg.defaultEmojis;

        const useAll = cfg.allSessions !== false;
        const sessionsToUse = collectLiveSessions(useAll);
        const inviteCode = String(resolved?.meta?.invite || target?.inviteCode || matchingRule?.inviteCode || '').trim();

        const emptyClusterResult = {
          totalSessions: 0,
          reactedCount: 0,
          emojiBreakdown: {} as Record<string, number>,
          errors: [] as Array<{ session: string; error: string }>,
          serversAttempted: 0,
          serversReached: 0,
          outdatedWorkers: 0,
        };

        // Execute local boost AND fan out across all cluster worker/primary servers in parallel with strict budgets
        const [localBoostResult, clusterBoostResult] = await Promise.all([
          boostChannelPostAcrossSessions({
            jid,
            serverId,
            inviteCode,
            emojis: boostEmojis,
            sessions: sessionsToUse,
            sessionOffset: 0,
            minDelayMs: 40,
            maxDelayMs: 120,
            autoFollowOnRetry: true,
            concurrency: 10,
            opTimeoutMs: 4200,
            totalTimeoutMs: 14_000,
          }),
          useAll
            ? runBoundedStep(
                clusterBalancer.fanOutChannelBoostToCluster({
                  rawWorkerUrls: clusterCtx.rawWorkerUrls,
                  primaryServerUrl: clusterCtx.primaryServerUrl,
                  selfOrigin: clusterCtx.selfOrigin,
                  selfAliases: clusterCtx.selfAliases,
                  extraPeerUrls: clusterCtx.extraPeerUrls,
                  excludePhones: sessionsToUse.map((s) => String(s.number || '').replace(/\D/g, '')).filter(Boolean),
                  jid,
                  serverId,
                  inviteCode,
                  emojis: boostEmojis,
                  sessionOffsetBase: Math.max(1, sessionsToUse.length),
                  minDelayMs: 40,
                  maxDelayMs: 120,
                  skipDedup: true,
                  timeoutMs: 17_000,
                }),
                19_500,
                {
                  ...emptyClusterResult,
                  errors: [{ session: 'cluster', error: 'Remote cluster boost timed out' }],
                }
              )
            : Promise.resolve(emptyClusterResult),
        ]);

        const boostResult = mergeBoostResults(localBoostResult, [clusterBoostResult]);
        const activeServersCount = 1 + Number(clusterBoostResult?.serversReached || 0);
        const attemptedServersCount = 1 + Number(clusterBoostResult?.serversAttempted || 0);
        const unreachableServersCount = Math.max(0, attemptedServersCount - activeServersCount - Number(clusterBoostResult?.outdatedWorkers || 0));

        // Update stats if channel is registered in Auto-React config
        if (boostResult.reactedCount > 0 && matchingRule) {
          matchingRule.totalReactions += boostResult.reactedCount;
          matchingRule.lastBoostAt = Date.now();
          saveAutoCfg(cfg);
        }

        const channelDisplayName = resolved?.meta?.name || target?.forwardedName || matchingRule?.name || 'WhatsApp Channel';
        if (boostResult.reactedCount === 0) {
          await reactCommandMessage('❌');
          const errDetail = boostResult.errors[0]?.error || 'WhatsApp rejected the reaction';
          return (
            `❌ *Boost Failed* for *${channelDisplayName}* (Post #${serverId})\n` +
            `⚠️ Reason: ${errDetail}\n` +
            `💡 _Make sure the channel allows reactions and the post link is valid._`
          );
        }

        await reactCommandMessage('✅');

        const breakdownLine = Object.entries(boostResult.emojiBreakdown)
          .map(([em, count]) => `${em}×${count}`)
          .join('  ');

        const lines = [
          `╭───〔 🚀 *CHANNEL POST BOOSTED!* 〕`,
          `│ 📢 *Channel:* ${channelDisplayName}`,
          `│ 🆔 *Post ID:* #${serverId}`,
          `│ ⚡ *Boosted:* ${boostResult.reactedCount} / ${boostResult.totalSessions} live session(s)${activeServersCount > 1 ? ` (${activeServersCount}/${attemptedServersCount} servers)` : ''}`,
          `│ 🎭 *Reactions:* ${breakdownLine}`,
          `╰────────────────────────`,
        ];

        if (Number(clusterBoostResult?.outdatedWorkers || 0) > 0) {
          lines.push(
            `⚠️ _${clusterBoostResult.outdatedWorkers} worker server(s) need the latest code re-deployed to join cluster boosts._`
          );
        } else if (unreachableServersCount > 0) {
          lines.push(
            `⚠️ _${unreachableServersCount} remote server(s) could not be reached (offline or ADMIN_PASSWORD mismatch)._`
          );
        } else if (boostResult.totalSessions === 1) {
          lines.push(``, `💡 _Tip: Connect more sessions via \`${configuredPrefix}pair\` to boost every post with multiple accounts at once!_`);
        }
        if (boostResult.errors.length > 0 && Number(clusterBoostResult?.outdatedWorkers || 0) === 0 && unreachableServersCount === 0) {
          lines.push(`⚠️ _${boostResult.errors.length} session(s) could not react (e.g. session reconnecting)._`);
        }
        lines.push(``, `> ⚡ _Powered by ${botName}_`);
        return lines.join('\n');
      } catch (err: any) {
        const errMsg = err?.message || 'Channel booster failed';
        console.error(`[ChannelAutoReact:${cmd}]`, errMsg, err?.stack || '');
        return `❌ Channel Booster error: ${errMsg}`;
      }
    })();
  }

  // 2. Carousel Swipe Menu (.swipemenu) & Main Overview / Category Submenus (.menu, .menu <1..28|cat>)
  if (cmd === 'swipemenu' || cmd === 'cardsmenu') {
    return finalizeTextReply(
      getMenuMessage(userName, options.customCommands, {
        prefix: configuredPrefix,
        botName,
        ownerName,
        uptime: formattedUptime,
        footer: tenantBrand?.templates?.menuFooter,
        menuBio: tenantBrand?.templates?.menuBio,
        socialYoutube: tenantBrand?.templates?.socialYoutube,
        socialInstagram: tenantBrand?.templates?.socialInstagram,
        socialTiktok: tenantBrand?.templates?.socialTiktok,
        channelUrl: effectiveTenantChannelUrl,
        isTenantBrand,
      })
    );
  }

  if (cmd === 'menu') {
    const num = parseInt(argString, 10);
    if (!isNaN(num) && num >= 1 && num <= FEI_MENU_SECTIONS.length) {
      const sec = FEI_MENU_SECTIONS[num - 1];
      return finalizeTextReply(
        getCategorySubmenuMessage(sec.key, userName, options.customCommands, {
          prefix: configuredPrefix,
          botName,
          ownerName,
          uptime: formattedUptime,
        })
      );
    }
    if (argString && argString.toLowerCase() !== 'all') {
      const cleanMenuArg = argString.toLowerCase().trim();
      if (cleanMenuArg === 'custom') {
        return finalizeTextReply(
          getCategorySubmenuMessage('Custom', userName, options.customCommands, {
            prefix: configuredPrefix,
            botName,
            ownerName,
            uptime: formattedUptime,
          })
        );
      }
      if (LEGACY_SECTION_TO_UNIFIED[cleanMenuArg]) {
        return finalizeTextReply(
          getCategorySubmenuMessage(LEGACY_SECTION_TO_UNIFIED[cleanMenuArg], userName, options.customCommands, {
            prefix: configuredPrefix,
            botName,
            ownerName,
            uptime: formattedUptime,
          })
        );
      }
      const found = FEI_MENU_SECTIONS.find(
        (s) =>
          s.key.toLowerCase() === cleanMenuArg ||
          s.title.toLowerCase().includes(cleanMenuArg) ||
          s.key.toLowerCase().includes(cleanMenuArg)
      );
      if (found) {
        return finalizeTextReply(
          getCategorySubmenuMessage(found.key, userName, options.customCommands, {
            prefix: configuredPrefix,
            botName,
            ownerName,
            uptime: formattedUptime,
          })
        );
      }
      // Check if user passed a single command name (e.g. .menu kick)
      const spec = findFeiCommand(argString);
      if (spec) {
        return `╭━〔 ${configuredPrefix}${spec.name} 〕\n┃ 📝 ${spec.description}\n┃ 🧾 ${spec.usage}\n┃ 📂 ${spec.sectionKey}\n╰━━━━━━━━━━`;
      }
    }
    if (!argString) {
      return finalizeTextReply(
        getMenuMessage(userName, options.customCommands, {
          prefix: configuredPrefix,
          botName,
          ownerName,
          uptime: formattedUptime,
          footer: tenantBrand?.templates?.menuFooter,
          menuBio: tenantBrand?.templates?.menuBio,
          socialYoutube: tenantBrand?.templates?.socialYoutube,
          socialInstagram: tenantBrand?.templates?.socialInstagram,
          socialTiktok: tenantBrand?.templates?.socialTiktok,
          channelUrl: effectiveTenantChannelUrl,
          isTenantBrand,
        })
      );
    }
    // `.menu all` -> returns combined chunks string (and whatsapp.ts relays clean chunks so ALL 1,215+ commands show!)
    if (argString.toLowerCase() === 'all') {
      return finalizeTextReply(
        buildAllMenuChunks(userName, {
          prefix: configuredPrefix,
          botName,
          ownerName,
          uptime: formattedUptime,
        }).join('\n\n---\n\n')
      );
    }
  }

  // 3. Check Admin Panel disabled state & custom overrides
  const resolvedCustomCmd = options.customCommands
    ? options.customCommands.find(
        (c) =>
          String(c.name || '').toLowerCase() === cmd ||
          String(c.aliases || '').split(',').map((a) => a.trim().toLowerCase()).includes(cmd)
      )
    : undefined;
  const dbCmd = !options.customCommands && typeof botDb !== 'undefined' ? botDb.getCommandByName(cmd) : undefined;
  const dynamicCmd = resolvedCustomCmd || dbCmd;

  if (dynamicCmd && dynamicCmd.enabled === 0) {
    return `⚠️ Command *${configuredPrefix}${cmd}* is disabled.`;
  }

  // 3a. Block execution if this command was explicitly deleted from the Admin Panel
  const catalogMatch = findFeiCommand(cmd);
  const isDeletedBuiltIn =
    !dynamicCmd &&
    typeof botDb !== 'undefined' &&
    typeof (botDb as any).isCommandDeleted === 'function' &&
    ((botDb as any).isCommandDeleted(cmd) ||
      (catalogMatch ? (botDb as any).isCommandDeleted(catalogMatch.name) : false));

  if (isDeletedBuiltIn) {
    return `⚠️ Command *${configuredPrefix}${cmd}* not recognized.\nType *${configuredPrefix}menu* or *${configuredPrefix}swipemenu* to view available commands.`;
  }

  // Custom Admin JS plugin takes priority over built-in folder plugins
  if (dynamicCmd && dynamicCmd.is_js === 1 && dynamicCmd.source_code && options.sock) {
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
            brandConfig: tenantSanitizeBrand,
            allowChannelForward: shouldForwardCommandReply(
              cmd,
              dynamicCmd.category,
              Boolean(tenantBrand)
            ),
            preserveChannelData: shouldPreserveChannelData(cmd),
            onMessageSent: options.onMessageSent,
            getCachedUnifiedSessions: () =>
              buildCachedUnifiedMainServerSessions({
                sock: options.sock,
                ownerPhone: options.ownerPhone,
              }),
            fetchClusterConnectedNumbers: async () =>
              await collectUnifiedMainServerSessions({
                sock: options.sock,
                ownerPhone: options.ownerPhone,
                perWorkerTimeoutMs: 5000,
              }),
          }
        );
        if (dynamicCmd.last_error && typeof botDb !== 'undefined') {
          botDb.updateCommandError(dynamicCmd.id, null);
        }
        return finalizeTextReply(result);
      } catch (err: any) {
        const errMsg = err?.message || 'Unknown runtime error';
        if (typeof botDb !== 'undefined') {
          botDb.updateCommandError(dynamicCmd.id, errMsg);
        }
        if (isRateOverlimitError(err)) {
          return `⏳ WhatsApp temporarily rate-limited *${configuredPrefix}${dynamicCmd.name}*. Please wait 3–5 seconds and try again.`;
        }
        return `⚠️ Error executing command *${configuredPrefix}${dynamicCmd.name}*:\n_${errMsg}_`;
      }
    })();
  }

  // Only short-circuit to static text when the admin created/customized a non-stub text command.
  // Auto-seeded catalog placeholders (`╭━━〔 ... 〕━━┈⊷`) must NEVER block live /commands/** execution!
  const isAutoSeededCatalogStub = Boolean(
    dynamicCmd &&
      dynamicCmd.is_js !== 1 &&
      /^╭━━〔 .*? 〕━━┈⊷/.test(String(dynamicCmd.response || '').trim())
  );

  if (dynamicCmd && dynamicCmd.is_js !== 1 && !isAutoSeededCatalogStub) {
    return finalizeTextReply(
      renderTemplate(dynamicCmd.response, {
        sender: userName,
        uptime: formattedUptime,
        botName,
        prefix: configuredPrefix,
        ownerName,
      })
    );
  }

  // 4. ALL 1,180+ Folder Commands in /commands/**
  if (options.sock) {
    return (async () => {
      try {
        const { findFolderCommand, executeFolderCommand } = await import('./folderCommandExecutor.ts');
        const folderCmd = findFolderCommand(cmd, true);
        if (
          folderCmd &&
          !dynamicCmd &&
          typeof botDb !== 'undefined' &&
          typeof (botDb as any).isCommandDeleted === 'function' &&
          (botDb as any).isCommandDeleted(folderCmd.name)
        ) {
          return `⚠️ Command *${configuredPrefix}${cmd}* not recognized.\nType *${configuredPrefix}menu* or *${configuredPrefix}swipemenu* to view available commands.`;
        }
        if (folderCmd) {
          return finalizeTextReply(
            await executeFolderCommand(folderCmd, {
              sock: options.sock,
              msg: options.rawMessage || { key: { remoteJid: options.remoteJid, id: `msg_${Date.now()}` }, message: {} },
              args: cmdArgs,
              commandName: cmd || folderCmd.name,
              rawText,
              remoteJid: options.remoteJid || '',
              senderJid: options.senderJid || options.remoteJid || '',
              senderName: userName,
              ownerPhone: options.ownerPhone,
              prefix: configuredPrefix,
              botName,
              ownerName,
              uptimeSec,
              onMessageSent: options.onMessageSent,
            })
          );
        }
      } catch (err: any) {
        const errMsg = err?.message || 'Command execution failed';
        console.error(`[FolderCommand:${cmd}]`, errMsg, err?.stack || '');
        if (isRateOverlimitError(err)) {
          return `⏳ WhatsApp temporarily rate-limited *${configuredPrefix}${cmd}*. Please wait 3–5 seconds and try again.`;
        }
        return `⚠️ Error running *${configuredPrefix}${cmd}*:\n_${errMsg}_`;
      }
      if (dynamicCmd) {
        return finalizeTextReply(
          renderTemplate(dynamicCmd.response, {
            sender: userName,
            uptime: formattedUptime,
            botName,
            prefix: configuredPrefix,
            ownerName,
          })
        );
      }
      const tenantCustomCmdRule = tenantBrand?.autoReplyRules?.find(
        (r) =>
          r.enabled &&
          r.trigger
            .trim()
            .toLowerCase()
            .replace(/^[.!#/]+/, '') === cmd.toLowerCase()
      );
      if (tenantCustomCmdRule) {
        return finalizeTextReply(
          renderTemplate(tenantCustomCmdRule.response, {
            sender: userName,
            uptime: formattedUptime,
            botName,
            prefix: configuredPrefix,
            ownerName,
          })
        );
      }
      return `⚠️ Command *${configuredPrefix}${cmd}* not recognized.\nType *${configuredPrefix}menu* or *${configuredPrefix}swipemenu* to view available commands.`;
    })();
  }

  if (catalogMatch) {
    return `⚡ *${configuredPrefix}${catalogMatch.name}* (${catalogMatch.sectionKey}) — ${catalogMatch.description}\nUsage: ${catalogMatch.usage}`;
  }

  if (dynamicCmd) {
    return finalizeTextReply(
      renderTemplate(dynamicCmd.response, {
        sender: userName,
        uptime: formattedUptime,
        botName,
        prefix: configuredPrefix,
        ownerName,
      })
    );
  }

  const tenantCustomCmdRule = tenantBrand?.autoReplyRules?.find(
    (r) =>
      r.enabled &&
      r.trigger
        .trim()
        .toLowerCase()
        .replace(/^[.!#/]+/, '') === cmd.toLowerCase()
  );
  if (tenantCustomCmdRule) {
    return finalizeTextReply(
      renderTemplate(tenantCustomCmdRule.response, {
        sender: userName,
        uptime: formattedUptime,
        botName,
        prefix: configuredPrefix,
        ownerName,
      })
    );
  }

  return `⚠️ Command *${configuredPrefix}${cmd}* not recognized.\nType *${configuredPrefix}menu*, *${configuredPrefix}swipemenu*, or *${configuredPrefix}pair* to view available commands.`;
}

function resolveUnifiedClusterDiscoveryContext() {
  const curSettings = botDb.getSettings();
  const primaryServerUrl = curSettings.primary_server_url || process.env.PRIMARY_SERVER_URL || '';
  const primaryNorm = normalizeWorkerBaseUrl(primaryServerUrl);
  const renderNorm = normalizeWorkerBaseUrl(curSettings.render_url || '');
  const selfOrigin =
    clusterBalancer.getDetectedSelfOrigin() ||
    normalizeWorkerBaseUrl(
      (process.env.HEROKU_APP_NAME ? `https://${process.env.HEROKU_APP_NAME}.herokuapp.com` : '') ||
        process.env.APP_URL ||
        curSettings.render_url ||
        ''
    );
  const selfAliases = [
    selfOrigin,
    ...(renderNorm && (!primaryNorm || renderNorm !== primaryNorm) ? [renderNorm] : []),
  ].filter(Boolean);
  const selfAliasSet = new Set(
    clusterBalancer.getSelfOriginAliases(selfAliases).map((u) => u.toLowerCase())
  );

  const peerUrls: string[] = [];
  const seenPeers = new Set<string>();
  const addPeer = (raw?: string | null) => {
    const clean = normalizeWorkerBaseUrl(raw || '');
    if (!clean) return;
    const key = clean.toLowerCase();
    if (selfAliasSet.has(key) || seenPeers.has(key)) return;
    seenPeers.add(key);
    peerUrls.push(clean);
  };

  for (const u of parseClusterWorkerUrls(
    resolveEffectiveClusterWorkerUrls(curSettings.cluster_worker_urls)
  )) {
    addPeer(u);
  }
  addPeer(primaryServerUrl);
  try {
    for (const [wk, wv] of Object.entries(botDb.getAllWorkerVaultBackups())) {
      addPeer(wk);
      addPeer(wv?.workerUrl);
    }
  } catch {}
  try {
    for (const u of sessionCloudSync.getKnownClusterUrls()) addPeer(u);
  } catch {}
  try {
    for (const u of clusterBalancer.getKnownPeerUrls()) addPeer(u);
  } catch {}

  return {
    curSettings,
    primaryNorm,
    selfOrigin,
    selfAliasSet,
    peerUrls,
  };
}

function collectLocalMainSessionsForUnifiedView(options?: {
  sock?: any;
  ownerPhone?: string;
}): Array<{ number: string; sock: any; getSock: () => any }> {
  const localSessions: Array<{ number: string; sock: any; getSock: () => any }> = [];
  const seen = new Set<string>();
  try {
    for (const s of getLocalRuntimeLiveSessions()) {
      const realSock = typeof s?.getSock === 'function' ? s.getSock() : s?.sock;
      if (!realSock) continue;
      const cleanNum = String(s.number || realSock?.user?.id || '')
        .split(':')[0]
        .split('@')[0]
        .replace(/\D/g, '');
      if (cleanNum && !seen.has(cleanNum)) {
        seen.add(cleanNum);
        localSessions.push({
          number: cleanNum,
          sock: realSock,
          getSock: () => realSock,
        });
      }
    }
  } catch {}

  if (options?.sock) {
    const fallbackNum = String(options.ownerPhone || options.sock?.user?.id || '')
      .split(':')[0]
      .split('@')[0]
      .replace(/\D/g, '');
    if (fallbackNum && !seen.has(fallbackNum)) {
      seen.add(fallbackNum);
      localSessions.push({
        number: fallbackNum,
        sock: options.sock,
        getSock: () => options.sock,
      });
    }
  }

  return localSessions;
}

/**
 * Synchronously builds the unified Main Server sessions snapshot using ALL local
 * live sockets + cached remote worker sessions + durable worker vault backups.
 */
export function buildCachedUnifiedMainServerSessions(options?: {
  sock?: any;
  ownerPhone?: string;
}): UnifiedMainServerSessionsResult {
  const { curSettings, selfAliasSet, peerUrls } = resolveUnifiedClusterDiscoveryContext();
  const localSessions = collectLocalMainSessionsForUnifiedView(options);
  const vaultBackedSessions = extractVaultBackedWorkerSessions(
    (() => {
      try {
        return botDb.getAllWorkerVaultBackups();
      } catch {
        return {};
      }
    })(),
    selfAliasSet
  );
  const remoteSessionResults = mergeLiveWithFallbackWorkerSessions({
    peerUrls,
    liveResults: [],
    cachedRemoteSessions: clusterBalancer.getCachedRemoteSessions(15 * 60_000),
    vaultBackedSessions,
    selfAliasSet,
  });
  const hw = clusterBalancer.getHardwareProfile();

  return buildUnifiedMainServerSessionsResult({
    localSessions,
    localMaxSessions: resolveEffectiveLocalMaxSessions(curSettings.cluster_max_local_sessions, hw),
    remoteWorkers: [],
    remoteSessionResults,
    createRemoteSocket: ({ phoneNumber, displayName, workerUrl }) =>
      createRemoteSessionSocketProxy({
        phoneNumber,
        displayName,
        workerUrl,
        invokeRemoteMethod: (rpcParams) => clusterBalancer.invokeRemoteSocketMethod(rpcParams),
      }),
  });
}

/**
 * Collects live sessions across Main Server + EVERY added worker server using direct
 * 1-hop parallel `/api/cluster/sessions` calls (no sequential `/api/health` pre-probe
 * and no `isProbing` lock), automatically falling back per-worker to warm cache and
 * durable worker-vault backups whenever a worker is slow, sleeping, 401, or offline.
 */
export async function collectUnifiedMainServerSessions(options?: {
  sock?: any;
  ownerPhone?: string;
  perWorkerTimeoutMs?: number;
}): Promise<UnifiedMainServerSessionsResult> {
  const { curSettings, primaryNorm, selfAliasSet, peerUrls } = resolveUnifiedClusterDiscoveryContext();
  const localSessions = collectLocalMainSessionsForUnifiedView(options);

  let liveResults: Awaited<ReturnType<typeof clusterBalancer.fetchDirectClusterSessions>> = [];
  if (peerUrls.length > 0) {
    try {
      liveResults = await clusterBalancer.fetchDirectClusterSessions(peerUrls, {
        includeClusterOnPrimaryUrl: primaryNorm || undefined,
        perWorkerTimeoutMs: options?.perWorkerTimeoutMs ?? 5000,
      });
    } catch {
      liveResults = [];
    }
  }

  const vaultBackedSessions = extractVaultBackedWorkerSessions(
    (() => {
      try {
        return botDb.getAllWorkerVaultBackups();
      } catch {
        return {};
      }
    })(),
    selfAliasSet
  );

  const mergedRemoteResults = mergeLiveWithFallbackWorkerSessions({
    peerUrls,
    liveResults,
    cachedRemoteSessions: clusterBalancer.getCachedRemoteSessions(15 * 60_000),
    vaultBackedSessions,
    selfAliasSet,
  });

  const hw = clusterBalancer.getHardwareProfile();
  return buildUnifiedMainServerSessionsResult({
    localSessions,
    localMaxSessions: resolveEffectiveLocalMaxSessions(curSettings.cluster_max_local_sessions, hw),
    remoteWorkers: [],
    remoteSessionResults: mergedRemoteResults,
    createRemoteSocket: ({ phoneNumber, displayName, workerUrl }) =>
      createRemoteSessionSocketProxy({
        phoneNumber,
        displayName,
        workerUrl,
        invokeRemoteMethod: (rpcParams) => clusterBalancer.invokeRemoteSocketMethod(rpcParams),
      }),
  });
}
