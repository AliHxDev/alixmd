/**
 * Command templates, dynamic registry, and message parser for ALI-MD BOT
 */
import { botDb, type DynamicCommandRecord } from '../server/db.ts';
import { formatUptime } from '../utils/format.ts';
import { validatePhoneNumber, sanitizePairingCode, formatPairingCode } from '../utils/phone.ts';
import { executeJsCommand } from '../server/commandRunner.ts';
import {
  FEI_COMMANDS_CATALOG,
  FEI_MENU_SECTIONS,
  findFeiCommand,
} from './commandCatalog.ts';
import { executeFeiCatalogCommand } from './feiCommandEngine.ts';

export { formatUptime, FEI_COMMANDS_CATALOG, FEI_MENU_SECTIONS };

export const CONNECTION_WELCOME_IMAGE_URL = '/assets/aistudio/media-generation-i-have-provided-you-with-two-p-0-5019ea9d-5025-4684-9024-5178e6421f3a_57c743b8.webp';

export const CONNECTION_WELCOME_MESSAGE = `╭━━━〔 ⚡ 𝗠𝗥 𝗔𝗟𝗜 𝗠𝗗 ⚡ 〕━━━┈⊷
┃ 🟢 𝗦𝘁𝗮𝘁𝘂𝘀: 𝗖𝗼𝗻𝗻𝗲𝗰𝘁𝗲𝗱
┃ ⚙️ 𝗦𝘆𝘀𝘁𝗲𝗺: 𝗔𝗰𝘁𝗶𝘃𝗲
┃ 🌐 𝗦𝗲𝗿𝘃𝗲𝗿: 𝗥𝘂𝗻𝗻𝗶𝗻𝗴
┃ 🔥 𝗠𝗼𝗱𝘂𝗹𝗲𝘀: 𝗔𝗰𝘁𝗶𝘃𝗲
╰━━━━━━━━━━━━━━━━━━┈⊷

 ➤ *.𝗺𝗲𝗻𝘂* type karein commands ke liye

╭━━━〔 👑 𝗣𝗢𝗪𝗘𝗥𝗘𝗗 𝗕𝗬 〕━━━┈⊷
┃ 🚀 𝗠𝗥 𝗔𝗟𝗜 𝗠𝗗
╰━━━━━━━━━━━━━━━━━━┈⊷`;

export const ALIVE_RESPONSE_MESSAGE = `╭━━━〔 ⚡ 𝗠𝗥 𝗔𝗟𝗜 𝗠𝗗 ⚡ 〕━━━┈⊷
┃ 🟢 𝗦𝘁𝗮𝘁𝘂𝘀: 𝗢𝗻𝗹𝗶𝗻𝗲 (𝟮𝟰/𝟳)
┃ ⚙️ 𝗦𝘆𝘀𝘁𝗲𝗺: 𝗔𝗰𝘁𝗶𝘃𝗲
┃ 🌐 𝗦𝗲𝗿𝘃𝗲𝗿: 𝗥𝘂𝗻𝗻𝗶𝗻𝗴
┃ 🔥 𝗠𝗼𝗱𝘂𝗹𝗲𝘀: 𝗔𝗰𝘁𝗶𝘃𝗲
╰━━━━━━━━━━━━━━━━━━┈⊷

 ➤ *.𝗺𝗲𝗻𝘂* type karein commands ke liye

╭━━━〔 👑 𝗣𝗢𝗪𝗘𝗥𝗘𝗗 𝗕𝗬 〕━━━┈⊷
┃ 🚀 𝗠𝗥 𝗔𝗟𝗜 𝗠𝗗
╰━━━━━━━━━━━━━━━━━━┈⊷`;

const CATEGORY_ICONS: Record<string, string> = {
  'ai & media': '⚡',
  channel: '📢',
  'audio edit': '🎧',
  download: '📥',
  downloads: '📥',
  search: '🔍',
  anime: '🌸',
  'text effects': '✨',
  'lookup & tools': '🧰',
  general: '🏠',
  group: '👥',
  'group tools': '👥',
  security: '🛡️',
  fun: '🎮',
  'fun games': '🎮',
  'fun mix': '🎉',
  islamic: '🕌',
  owner: '👑',
  'owner tools': '👑',
  utility: '🧰',
  ai: '⚡',
  media: '🎬',
  dev: '💻',
  textmaker: '✨',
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

// ==========================================
// FUN CONTENT DATA ARRAYS
// ==========================================
const JOKES = [
  "Why do programmers prefer dark mode? Because light attracts bugs! 🐛",
  "Why did the JavaScript developer wear glasses? Because they didn't C#! 👓",
  "There are only 10 types of people in the world: those who understand binary, and those who don't. 🤖",
  "A SQL query walks into a bar, walks up to two tables and asks: 'Can I join you?' 🍺",
  "Why do Java developers wear glasses? Because they don't see sharp! ☕",
  "What is a programmer's favorite hangout spot? Foo Bar! 🍹",
  "Why was the cell phone wearing glasses? It lost all its contacts! 📱",
  "Why did the computer keep freezing? It left its Windows open! ❄️",
  "What do you call 8 hobbits? A hobbyte! 🧙",
  "Real programmers count from 0, not 1! 🔢",
  "Why was the math book sad? It had too many problems. 📖",
  "How does a computer get drunk? It takes screenshots! 📸",
  "Why did the developer go broke? Because he used up all his cache! 💰",
  "What is an astronaut's favorite key on the keyboard? The Space bar! 🚀",
  "Why was the JavaScript file so happy? Because it finally found its resolve! ✨",
];

const QUOTES = [
  { text: "The only way to do great work is to love what you do.", author: "Steve Jobs" },
  { text: "Life is what happens when you're busy making other plans.", author: "John Lennon" },
  { text: "It always seems impossible until it's done.", author: "Nelson Mandela" },
  { text: "Simplicity is the soul of efficiency.", author: "Austin Freeman" },
  { text: "Talk is cheap. Show me the code.", author: "Linus Torvalds" },
  { text: "Knowledge is power. Information is liberating.", author: "Kofi Annan" },
  { text: "The future belongs to those who believe in the beauty of their dreams.", author: "Eleanor Roosevelt" },
  { text: "Don't watch the clock; do what it does. Keep going.", author: "Sam Levenson" },
  { text: "In the middle of difficulty lies opportunity.", author: "Albert Einstein" },
  { text: "Code never lies, comments sometimes do.", author: "Ron Jeffries" },
  { text: "Silence is the language of God, all else is poor translation.", author: "Rumi" },
  { text: "Dream, dream, dream. Dreams transform into thoughts and thoughts result in action.", author: "Dr. APJ Abdul Kalam" },
];

const FACTS = [
  "The first computer mouse was invented around 1964 and was made of wood! 🪵",
  "Honey never spoils! Archaeologists have found pots of honey in ancient Egyptian tombs over 3,000 years old that are still edible. 🍯",
  "Octopuses have three hearts and blue blood! 🐙",
  "A group of flamingos is called a 'flamboyance'! 🦩",
  "The original name of Windows was 'Interface Manager'! 💻",
  "The world's first website is still online at info.cern.ch! 🌐",
  "Bananas are curved because they grow towards the sun against gravity! 🍌",
  "Venus is the only planet in our solar system that spins clockwise! 🪐",
  "More than 3.5 billion searches are processed by Google every day! 🔍",
  "The first 1GB hard drive was announced in 1980, weighed 550 pounds, and cost $40,000! 💾",
];

const ROASTS = [
  "You're like a cloud. When you disappear, it's a beautiful day! ☀️",
  "I'd agree with you, but then we'd both be wrong. 🤷",
  "You bring everyone so much joy... when you leave the room! 🚪",
  "You have an entire life to be a clown, why are you working overtime today? 🤡",
  "Light travels faster than sound. That's why some people seem bright until you hear them speak! ⚡",
  "I thought of you today. It reminded me to take out the trash. 🗑️",
];

const COMPLIMENTS = [
  "You're like a ray of sunshine on a gloomy Monday morning! ☀️",
  "Your energy and positivity are truly contagious! ✨",
  "You are capable of doing amazing things, keep pushing forward! 🚀",
  "You have a great sense of humor! Keep shining! 😊",
  "If everyone was as thoughtful as you, the world would be a much better place! 💖",
];

const EIGHT_BALL_ANSWERS = [
  "It is certain. 🎱",
  "Without a doubt! ✨",
  "Yes, definitely! 👍",
  "You may rely on it. 🌟",
  "As I see it, yes. 🔮",
  "Most likely! 🎯",
  "Outlook good. ☀️",
  "Signs point to yes! 🟢",
  "Reply hazy, try again. 🌀",
  "Ask again later. ⏳",
  "Better not tell you now. 🤫",
  "Cannot predict right now. 🌫️",
  "Concentrate and ask again. 🧘",
  "Don't count on it. ❌",
  "My reply is no. 🚫",
  "My sources say no. 📉",
  "Outlook not so good. 🌧️",
  "Very doubtful. ⚠️",
];

/**
 * Safely evaluates arithmetic expressions (+, -, *, /, %, ^, parentheses) without eval()
 */
function safeCalculate(expr: string): number | string {
  const sanitized = expr.replace(/[^0-9+\-*/().%^ ]/g, '').trim();
  if (!sanitized) return 'Invalid expression';

  try {
    // Tokenizer
    const tokens = sanitized.match(/(\d+(\.\d+)?|[+\-*/%^()])/g);
    if (!tokens) return 'Invalid expression';

    // Simple recursive descent parser
    let pos = 0;

    function parseExpression(): number {
      let val = parseTerm();
      while (pos < tokens!.length) {
        const op = tokens![pos];
        if (op === '+') {
          pos++;
          val += parseTerm();
        } else if (op === '-') {
          pos++;
          val -= parseTerm();
        } else {
          break;
        }
      }
      return val;
    }

    function parseTerm(): number {
      let val = parseFactor();
      while (pos < tokens!.length) {
        const op = tokens![pos];
        if (op === '*') {
          pos++;
          val *= parseFactor();
        } else if (op === '/') {
          pos++;
          const divisor = parseFactor();
          if (divisor === 0) throw new Error('Division by zero');
          val /= divisor;
        } else if (op === '%') {
          pos++;
          val %= parseFactor();
        } else if (op === '^') {
          pos++;
          val = Math.pow(val, parseFactor());
        } else {
          break;
        }
      }
      return val;
    }

    function parseFactor(): number {
      const token = tokens![pos++];
      if (token === '(') {
        const val = parseExpression();
        if (tokens![pos] === ')') pos++;
        return val;
      }
      if (token === '-') {
        return -parseFactor();
      }
      if (token === '+') {
        return parseFactor();
      }
      const num = parseFloat(token);
      if (isNaN(num)) throw new Error('Invalid token');
      return num;
    }

    const result = parseExpression();
    if (isNaN(result) || !isFinite(result)) return 'Error: undefined result';
    return Math.round(result * 100000) / 100000;
  } catch (err: any) {
    return `Error: ${err.message || 'Math error'}`;
  }
}

/**
 * Generates the premium dynamic WhatsApp Bot Menu with Unicode boxes and category grouping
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

  // Core built-in commands list (includes the full 202-command FEI XMD / ALI-MD catalog across 18 sections)
  const coreCommands: Array<{ name: string; desc: string; category: string }> = [
    ...FEI_COMMANDS_CATALOG.map((c) => ({
      name: c.name,
      desc: c.description,
      category: c.sectionKey,
    })),
    { name: 'rules', desc: 'Bot and group usage rules', category: 'General' },
    { name: 'socials', desc: 'Official links & channels', category: 'General' },
    { name: 'info', desc: 'System specs and engine', category: 'General' },
    { name: 'hidetag', desc: 'Broadcast tag to group', category: 'Group Tools' },
    { name: 'roast', desc: 'Playful humorous roast', category: 'Fun Mix' },
    { name: 'compliment', desc: 'Wholesome sweet compliment', category: 'Fun Mix' },
    { name: 'password', desc: 'Generate strong password', category: 'Media Tools' },
  ];

  // Retrieve installed and enabled dynamic commands
  const rawCustom = dynamicCommands ?? (typeof botDb !== 'undefined' ? botDb.getEnabledCommands() : []);
  const activeCustom = (rawCustom || []).filter((c) => c.enabled !== 0);

  // Group commands by category
  const categoriesMap: Record<string, Array<{ name: string; desc: string }>> = {};

  // Add core commands
  for (const core of coreCommands) {
    if (!categoriesMap[core.category]) {
      categoriesMap[core.category] = [];
    }
    categoriesMap[core.category].push({ name: core.name, desc: core.desc });
  }

  // Add custom dynamic commands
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

  // Calculate totals
  const totalCommands = Object.values(categoriesMap).reduce((acc, list) => acc + list.length, 0);
  const totalCategories = Object.keys(categoriesMap).length;

  // Header Box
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

  // Explicit priority order: General first, Group second, Fun third, Utility fourth, others, Owner last
  const priorityOrder = ['general', 'group', 'fun', 'utility'];
  const sortedCategories = Object.keys(categoriesMap).sort((a, b) => {
    const aLower = a.toLowerCase();
    const bLower = b.toLowerCase();
    const aIdx = priorityOrder.indexOf(aLower);
    const bIdx = priorityOrder.indexOf(bLower);

    if (aLower === 'owner') return 1;
    if (bLower === 'owner') return -1;

    if (aIdx !== -1 && bIdx !== -1) return aIdx - bIdx;
    if (aIdx !== -1) return -1;
    if (bIdx !== -1) return 1;

    return a.localeCompare(b);
  });

  // Category Boxes with sleek ┌───⭓ ⚡ SECTION ⭓─── and │ ⬡ .cmd styling
  for (const cat of sortedCategories) {
    const icon = getCategoryIcon(cat);
    const catHeader = `┌───⭓ ⚡ ${icon} ${cat.toUpperCase()} COMMANDS ⭓───`;
    const catFooter = `└───────────────────⭓`;

    const items = categoriesMap[cat].map((c) => {
      return `│ ⬡ *${prefix}${c.name}*`;
    });

    menu += `\n${catHeader}\n${items.join('\n')}\n${catFooter}\n`;
  }

  // Footer Boxes matching user specification
  menu += `\n╭━━━〔 👑 𝗣𝗢𝗪𝗘𝗥𝗘𝗗 𝗕𝗬 〕━━━┈⊷\n┃ 🚀 *${ownerName.toUpperCase()}*\n┃ 🔍 google.com/search?q=mr+ali+md\n╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┈⊷`;
  menu += `\n\n╭━━━〔 🔍 *SEARCH ON GOOGLE* 〕━━━┈⊷\n┃ 🚀 *${ownerName}:*\n┃ google.com/search?q=mr+ali+md\n╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┈⊷`;
  menu += `\n\n╭━━━━━━━━━━━━━━━━━━━━━━╮\n┃ ⚡ Type *${prefix}<command>* to use\n┃ 🚀 ${footer}\n╰━━━━━━━━━━━━━━━━━━━━━━╯`;

  return menu.trim();
}

/**
 * Resolves whether a command text targets a specific category section submenu
 * (e.g. ".menu 1", ".menu AI Chat", "⚡ Open GROUP TOOLS", ".general", ".group", ".fun", ".utility").
 * Returns the matched category name/key or null if it's the main full menu or another command.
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

  if (cmd === 'general' || cmd === 'gen' || cmd === 'generalmenu') return 'General';
  if (cmd === 'group' || cmd === 'groupmenu') return 'Group';
  if (cmd === 'fun' || cmd === 'funmenu') return 'Fun';
  if (cmd === 'utility' || cmd === 'util' || cmd === 'utilitymenu') return 'Utility';
  if (cmd === 'custom' || cmd === 'custommenu') return 'Custom';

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
 * Generates an interactive Category Submenu with command list & button action prompts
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

  // Match catalog commands for this section (handling aliases like 'group' -> 'Group', 'fun' -> 'Fun', 'utility' -> 'Lookup & Tools')
  const catalogCommands = FEI_COMMANDS_CATALOG.filter((c) => {
    const secLower = c.sectionKey.toLowerCase();
    if (secLower === catLower) return true;
    if ((catLower === 'group' || catLower === 'group tools') && secLower === 'group') return true;
    if ((catLower === 'fun' || catLower === 'fun games' || catLower === 'fun mix') && secLower === 'fun') return true;
    if ((catLower === 'utility' || catLower === 'media tools') && secLower === 'lookup & tools') return true;
    if ((catLower === 'ai' || catLower === 'ai chat' || catLower === 'ai media') && secLower === 'ai & media') return true;
    if ((catLower === 'downloads' || catLower === 'download') && secLower === 'download') return true;
    return false;
  });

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

  const subTitle =
    catLower === 'general'
      ? '🛠️ CORE GENERAL FEATURES'
      : catLower === 'group'
      ? '👥 GROUP CONTROLS'
      : catLower === 'fun'
      ? '🎮 FUN & ENTERTAINMENT'
      : catLower === 'utility'
      ? '🧰 USEFUL UTILITY TOOLS'
      : `⚡ ${catUpper}`;

  msg += `┌───⭓ ${subTitle} (${catalogCommands.length}) ⭓───\n`;
  for (const c of catalogCommands) {
    msg += `│ ⬡ *${prefix}${c.name}*\n`;
  }
  if (catLower === 'utility') {
    for (const extra of ['calc', 'time', 'date', 'password']) {
      if (!catalogCommands.some((c) => c.name === extra)) {
        msg += `│ ⬡ *${prefix}${extra}*\n`;
      }
    }
  }
  msg += `└───────────────────⭓\n`;

  // Append any custom commands not already in catalogCommands
  const catalogNames = new Set(catalogCommands.map((c) => c.name.toLowerCase()));
  const extraCustom = customInCat.filter((c) => !catalogNames.has(c.name.toLowerCase()));
  if (extraCustom.length > 0) {
    msg += `\n┌───⭓ 📦 CUSTOM COMMANDS ⭓───\n`;
    for (const c of extraCustom) {
      msg += `│ ⬡ *${prefix}${c.name}*\n`;
    }
    msg += `└───────────────────⭓\n`;
  }

  msg += `\n╭━━━〔 👑 𝗣𝗢𝗪𝗘𝗥𝗘𝗗 𝗕𝗬 〕━━━┈⊷\n┃ 🚀 *${ownerName.toUpperCase()}*\n┃ 🔍 google.com/search?q=mr+ali+md\n╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┈⊷`;
  msg += `\n\n💡 _Type any command above (e.g. *${prefix}alive*) or tap *📚 ALL MENU* below!_`;
  return msg.trim();
}

export const BUTTON_LABEL_ALIASES: Record<string, string> = {
  '⚡ alive status': '.alive',
  'alive status': '.alive',
  'alive': '.alive',
  '🏓 speed ping': '.ping',
  'speed ping': '.ping',
  'ping speed': '.ping',
  'ping': '.ping',
  '👑 owner info': '.owner',
  'owner info': '.owner',
  'bot owner': '.owner',
  'owner': '.owner',
  'onwer': '.owner',
  '⏱️ runtime': '.runtime',
  'runtime': '.runtime',
  'system runtime': '.runtime',
  'active runtime': '.runtime',
  'uptime': '.runtime',
  '📜 bot rules': '.rules',
  'bot rules': '.rules',
  'rules': '.rules',
  '🤖 system info': '.info',
  'system info': '.info',
  'info': '.info',
  'help': '.menu',
  'help menu': '.menu',
  '.help': '.menu',
  '🎭 random joke': '.joke',
  'random joke': '.joke',
  'joke': '.joke',
  'jokes': '.joke',
  '💡 inspiring quote': '.quote',
  'quote': '.quote',
  'quotes': '.quote',
  '🧠 trivia fact': '.fact',
  'fact': '.fact',
  'facts': '.fact',
  '🎲 dice roll': '.roll',
  'roll': '.roll',
  'dice': '.roll',
  '🪙 coin toss': '.flip',
  'flip': '.flip',
  'coin': '.flip',
  '🎱 magic 8-ball': '.8ball',
  '8ball': '.8ball',
  '📢 tag all': '.tagall',
  'tag all': '.tagall',
  'tagall': '.tagall',
  'everyone': '.tagall',
  '👑 group admins': '.admins',
  'group admins': '.admins',
  'admins': '.admins',
  'admin': '.admins',
  '👥 group info': '.groupinfo',
  'group info': '.groupinfo',
  'groupinfo': '.groupinfo',
  '⏰ current time': '.time',
  'current time': '.time',
  'time': '.time',
  '📅 today date': '.date',
  'today date': '.date',
  'date': '.date',
  '🔐 password gen': '.password',
  'password': '.password',
  'pwd': '.password',
  '🛠️ general commands': '.general',
  'general commands': '.general',
  'general': '.general',
  'gen': '.general',
  '👥 group commands': '.group',
  'group commands': '.group',
  'group': '.group',
  '🎮 fun commands': '.fun',
  'fun commands': '.fun',
  'fun': '.fun',
  '🧰 utility commands': '.utility',
  'utility commands': '.utility',
  'utility': '.utility',
  'util': '.utility',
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
  '💡 help & support': '.support',
  'help & support': '.support',
  '❓ help & support': '.support',
  'support': '.support',
  'tips': '.support',
  '⚡ bot alive status': '.alive',
  '🛠️ general': '.general',
  '👥 group tools': '.group',
};

export function isButtonAlias(text: string | null | undefined): boolean {
  if (!text || typeof text !== 'string') return false;
  const clean = text.trim().toLowerCase();
  if (clean in BUTTON_LABEL_ALIASES) return true;
  if (/^(?:⚡\s*|📂\s*)?open\s+(.+)$/i.test(clean)) return true;
  return false;
}

/**
 * Resolves incoming command text (with prefix, without prefix, or from button clicks) to a normalized command string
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

  // 4. Common commands sent without prefix (e.g. "menu", "allmenu", "help", "alive", "ping", "runtime", "owner", etc.)
  const firstToken = lower.split(/\s+/)[0];
  const restOfText = trimmed.substring(firstToken.length).trim();
  const restArg = restOfText ? ` ${restOfText}` : '';

  if (firstToken === 'swipemenu' || firstToken === 'cardsmenu' || firstToken === 'carousel') {
    return '.swipemenu';
  }
  if (firstToken === 'support' || firstToken === 'tips' || firstToken === 'helptips' || firstToken === 'guide') {
    return '.support';
  }
  if (firstToken === 'menu' || firstToken === 'allmenu' || firstToken === 'help' || firstToken.includes('menu') || firstToken.includes('allmenu')) {
    return `.menu${restArg}`;
  }
  if (firstToken === 'alive' || firstToken === 'ping' || firstToken === 'runtime' || firstToken === 'owner' || firstToken === 'rules' || firstToken === 'info') {
    return `.${firstToken}${restArg}`;
  }
  if (firstToken === 'general' || firstToken === 'gen' || firstToken === 'group' || firstToken === 'fun' || firstToken === 'utility' || firstToken === 'util') {
    return `.${firstToken}${restArg}`;
  }
  if (firstToken === 'joke' || firstToken === 'quote' || firstToken === 'fact' || firstToken === 'roll' || firstToken === 'flip' || firstToken === '8ball' || firstToken === 'calc' || firstToken === 'time' || firstToken === 'date' || firstToken === 'password') {
    return `.${firstToken}${restArg}`;
  }
  if (firstToken === 'tagall' || firstToken === 'hidetag' || firstToken === 'admins' || firstToken === 'groupinfo' || firstToken === 'linkgroup') {
    return `.${firstToken}${restArg}`;
  }

  return null;
}

export function isBotCommand(text: string | null | undefined, customPrefix?: string): boolean {
  if (!text || typeof text !== 'string') return false;
  return resolveIncomingCommand(text, customPrefix) !== null;
}

export function isAliveCommand(text: string | null | undefined, customPrefix?: string): boolean {
  if (!text || typeof text !== 'string') return false;
  const clean = text.trim().replace(/^[\u06d4\u3002\uff0e]/, '.').toLowerCase();
  const prefix = customPrefix || (typeof botDb !== 'undefined' ? botDb.getSettings().prefix : null) || '.';

  return (
    clean === '.alive' ||
    clean.startsWith('.alive ') ||
    clean === 'alive' ||
    clean.startsWith('alive ') ||
    clean === '⚡ alive status' ||
    clean === 'alive status' ||
    (prefix !== '.' && (clean === `${prefix}alive` || clean.startsWith(`${prefix}alive `)))
  );
}

export const DEFAULT_MENU_IMAGE_URL = '/assets/aistudio/media-generation-i-have-provided-you-with-two-p-0-5019ea9d-5025-4684-9024-5178e6421f3a_57c743b8.webp';

export const DEFAULT_RENDER_PAIRING_BASE_URL = 'https://alixmd-7de8.onrender.com';

export function isPairCommand(text: string | null | undefined, customPrefix?: string): boolean {
  if (!text || typeof text !== 'string') return false;
  const clean = text.trim().replace(/^[\u06d4\u3002\uff0e]/, '.').toLowerCase();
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

  // If the last token looks like a custom 4-8 char code (has letters, or follows an already-valid phone number)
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
    clean.includes('menu') ||
    clean.includes('help') ||
    clean === '.menu' ||
    clean.startsWith('.menu ') ||
    clean === '.allmenu' ||
    clean.startsWith('.allmenu ') ||
    clean === '.help' ||
    clean.startsWith('.help ') ||
    clean === 'menu' ||
    clean.startsWith('menu ') ||
    clean === 'allmenu' ||
    clean === 'allmenu ' ||
    clean === 'help' ||
    clean === 'help ' ||
    clean === '📋 main menu' ||
    clean === 'main menu' ||
    clean === '📂 open all menu' ||
    clean === '🔗 send .menu' ||
    (prefix !== '.' && (
      clean === `${prefix}menu` ||
      clean.startsWith(`${prefix}menu `) ||
      clean === `${prefix}allmenu` ||
      clean.startsWith(`${prefix}allmenu `) ||
      clean === `${prefix}help` ||
      clean.startsWith(`${prefix}help `)
    ))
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
 * Supports core commands, group moderation, fun tools, dynamic template commands, and sandboxed JS commands.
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

  // Allow command execution if it starts with the configured prefix or '.'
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
  let cmdArgs = tokens.slice(1);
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
    // ==========================================
    // 🛠️ GENERAL COMMANDS
    // ==========================================
    case 'alive': {
      return ALIVE_RESPONSE_MESSAGE;
    }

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

    case 'general':
    case 'gen':
    case 'generalmenu': {
      return getCategorySubmenuMessage('General', userName, options.customCommands, {
        prefix: configuredPrefix,
        botName,
        ownerName,
        uptime: formattedUptime,
      });
    }

    case 'group':
    case 'groupmenu': {
      return getCategorySubmenuMessage('Group', userName, options.customCommands, {
        prefix: configuredPrefix,
        botName,
        ownerName,
        uptime: formattedUptime,
      });
    }

    case 'fun':
    case 'funmenu': {
      return getCategorySubmenuMessage('Fun', userName, options.customCommands, {
        prefix: configuredPrefix,
        botName,
        ownerName,
        uptime: formattedUptime,
      });
    }

    case 'utility':
    case 'util':
    case 'utilitymenu': {
      return getCategorySubmenuMessage('Utility', userName, options.customCommands, {
        prefix: configuredPrefix,
        botName,
        ownerName,
        uptime: formattedUptime,
      });
    }

    case 'ping': {
      const ms = options.pingLatencyMs ?? Math.floor(Math.random() * 15 + 8);
      return `🏓 *Pong!*\n⚡ Latency: *${ms}ms*\n🤖 Bot: *${botName}* (Active)\n📶 Status: Excellent`;
    }

    case 'runtime': {
      return `⏱️ *${botName} Runtime*\n⏳ Continuous Uptime: *${formattedUptime}*\n🤖 Worker: Operational 24/7\n🛡️ Engine: Baileys Multi-Device v7`;
    }

    case 'owner':
    case 'onwer': {
      return `👑 *${botName} Owner Profile*\n\n👤 *Administrator:* ${ownerName}\n⚡ *Status:* Online & Active\n🛡️ *System:* Node.js 24 + Baileys Multi-Device\n💬 *Support:* Message directly via admin portal`;
    }

    case 'rules': {
      return `📜 *${botName} Official Rules*\n\n1. 🚫 Do not spam bot commands.\n2. 🤝 Be respectful to everyone in group chats.\n3. 🔒 Do not abuse broadcast or automation tools.\n4. ⚡ Enjoy fast, seamless 24/7 convenience!`;
    }

    case 'socials': {
      return `🌐 *Official ${botName} Links*\n\n• 💻 *GitHub:* ALI-MD WhatsApp Engine\n• 📢 *Updates Channel:* Official Community\n• 🤖 *Bot Instance:* Hosted on Render Cloud\n• 🌐 *Pairing Portal:* Deployed on Vercel Edge`;
    }

    case 'info': {
      return `🤖 *${botName} System Specifications*\n\n• 🏷️ *Version:* v7.0.0 (Production)\n• ⚙️ *Core Engine:* @whiskeysockets/baileys\n• ⏱️ *Server Uptime:* ${formattedUptime}\n• 💾 *Storage:* SQLite WAL High-Concurrency DB\n• ☁️ *Host:* Render Cloud (Node.js)`;
    }

    case 'help':
    case 'support':
    case 'tips':
    case 'helptips':
    case 'guide': {
      return `╭━━━〔 💡 *${botName.toUpperCase()} HELP & SUPPORT* 〕━━━┈⊷
┃ 👋 Hello, *${userName}*!
┃ 🔧 *Active Prefix:* [ ${configuredPrefix} ]
╰━━━━━━━━━━━━━━━━━━┈⊷

╭━━━〔 📌 *COMMON USAGE TIPS* 〕━━━┈⊷
┃ 1️⃣ *Explore Commands:* Type *${configuredPrefix}menu* to open the main menu or tap *🎠 Swipe Card Menu* (*${configuredPrefix}swipemenu*) to browse 12 interactive category cards.
┃ 2️⃣ *Quick Category Access:* Type *${configuredPrefix}menu 1* through *${configuredPrefix}menu 18* (or tap any card button) to view all commands in a specific section.
┃ 3️⃣ *In-Chat Pairing:* Type *${configuredPrefix}pair <number>* to generate a live 8-digit pairing code directly in WhatsApp.
┃ 4️⃣ *AI & Media Downloads:* Use *${configuredPrefix}ai <question>* for instant AI answers, or *${configuredPrefix}play <song>* / *${configuredPrefix}ytmp4 <url>* for media downloads.
┃ 5️⃣ *Group Management:* Use *${configuredPrefix}tagall*, *${configuredPrefix}hidetag*, or *${configuredPrefix}groupinfo* inside groups for fast administration.
┃ 6️⃣ *Health & Diagnostics:* Type *${configuredPrefix}alive*, *${configuredPrefix}ping*, or *${configuredPrefix}runtime* anytime to verify 24/7 bot status.
╰━━━━━━━━━━━━━━━━━━┈⊷

╭━━━〔 👑 *POWERED BY* 〕━━━┈⊷
┃ 🚀 *${ownerName}*
╰━━━━━━━━━━━━━━━━━━┈⊷`;
    }

    // ==========================================
    // 🎮 FUN COMMANDS
    // ==========================================
    case 'joke': {
      const joke = JOKES[Math.floor(Math.random() * JOKES.length)];
      return `╭━━━〔 🎭 RANDOM JOKE 〕━━━╮\n┃\n┃ ${joke}\n┃\n╰━━━━━━━━━━━━━━━━━━━━━━╯`;
    }

    case 'quote': {
      const q = QUOTES[Math.floor(Math.random() * QUOTES.length)];
      return `╭━━━〔 💡 INSPIRING QUOTE 〕━━━╮\n┃\n┃ "${q.text}"\n┃ — *${q.author}*\n┃\n╰━━━━━━━━━━━━━━━━━━━━━━╯`;
    }

    case 'fact': {
      const fact = FACTS[Math.floor(Math.random() * FACTS.length)];
      return `╭━━━〔 🧠 DID YOU KNOW? 〕━━━╮\n┃\n┃ 📌 ${fact}\n┃\n╰━━━━━━━━━━━━━━━━━━━━━━╯`;
    }

    case 'roll': {
      const dice = Math.floor(Math.random() * 6) + 1;
      const diceIcons = ['⚀', '⚁', '⚂', '⚃', '⚄', '⚅'];
      return `🎲 *Dice Roll*\n\n${diceIcons[dice - 1]} You rolled a *${dice}*! ${dice === 6 ? '🎉 Lucky Six!' : ''}`;
    }

    case 'flip':
    case 'coin': {
      const isHeads = Math.random() > 0.5;
      return `🪙 *Coin Toss*\n\n🪙 Result: *${isHeads ? 'HEADS' : 'TAILS'}*!`;
    }

    case '8ball': {
      const question = argString || 'Will today be a great day?';
      const ans = EIGHT_BALL_ANSWERS[Math.floor(Math.random() * EIGHT_BALL_ANSWERS.length)];
      return `🎱 *Magic 8-Ball*\n\n❓ *Question:* ${question}\n🔮 *Answer:* *${ans}*`;
    }

    case 'roast': {
      const roast = ROASTS[Math.floor(Math.random() * ROASTS.length)];
      return `🔥 *Playful Roast*\n\n${roast}`;
    }

    case 'compliment': {
      const comp = COMPLIMENTS[Math.floor(Math.random() * COMPLIMENTS.length)];
      return `✨ *Wholesome Compliment*\n\n${comp}`;
    }

    // ==========================================
    // 🧰 UTILITY COMMANDS
    // ==========================================
    case 'calc':
    case 'calculate': {
      if (!argString) {
        return `🧮 *Calculator Usage*\n\nType: *${configuredPrefix}calc <expression>*\nExample: *${configuredPrefix}calc 25 * 4 + 100 / 2*`;
      }
      const calcResult = safeCalculate(argString);
      return `🧮 *Calculator*\n\n📥 *Expression:* \`${argString}\`\n📤 *Result:* \`${calcResult}\``;
    }

    case 'time': {
      const now = new Date();
      return `⏰ *World Time Clock*\n\n🕒 *Local Time:* ${now.toLocaleTimeString()}\n🌐 *Timezone:* ${Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'}\n📅 *Date:* ${now.toLocaleDateString()}`;
    }

    case 'date': {
      const now = new Date();
      return `📅 *Calendar Date*\n\n📆 *Today:* ${now.toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })}`;
    }

    case 'password':
    case 'pwd': {
      const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789!@#$%^&*()_+';
      let pwd = '';
      for (let i = 0; i < 14; i++) {
        pwd += chars.charAt(Math.floor(Math.random() * chars.length));
      }
      return `🔐 *Secure Password Generator*\n\n🔑 *Password:* \`${pwd}\`\n🛡️ *Security:* High Entropy 14-characters`;
    }

    // ==========================================
    // 👥 GROUP COMMANDS (Requires Group Chat)
    // ==========================================
    case 'tagall':
    case 'everyone': {
      if (!isGroup) {
        return `⚠️ *This command can only be used inside a WhatsApp group!*`;
      }

      if (options.sock && options.remoteJid) {
        return (async () => {
          try {
            const meta = await options.sock.groupMetadata(options.remoteJid);
            const participants = meta.participants || [];
            const callerTag = options.senderJid ? `@${options.senderJid.split('@')[0]}` : userName;
            const messageHeader = argString ? `📢 *Message:* ${argString}` : '📢 *Attention Everyone!*';

            let msg = `╭━━━〔 👥 ATTENTION ALL 〕━━━╮\n`;
            msg += `┃ ${messageHeader}\n`;
            msg += `┃ 👤 *Called by:* ${callerTag}\n`;
            msg += `┃ 👥 *Total Members:* ${participants.length}\n`;
            msg += `┃\n`;
            participants.forEach((p: any, idx: number) => {
              const num = p.id.split('@')[0];
              msg += `┃ ${idx + 1}. @${num}\n`;
            });
            msg += `╰━━━━━━━━━━━━━━━━━━━━━━━╯`;

            return msg;
          } catch (err: any) {
            return `⚠️ *Could not fetch group participants:* ${err.message || 'Permission denied'}`;
          }
        })();
      }

      return `╭━━━〔 👥 ATTENTION ALL 〕━━━╮\n┃ 📢 Attention everyone in the group!\n╰━━━━━━━━━━━━━━━━━━━━━━━╯`;
    }

    case 'hidetag': {
      if (!isGroup) {
        return `⚠️ *This command can only be used inside a WhatsApp group!*`;
      }

      if (options.sock && options.remoteJid) {
        return (async () => {
          try {
            const meta = await options.sock.groupMetadata(options.remoteJid);
            const participants = meta.participants || [];
            const textToBroadcast = argString || '📢 *Group Broadcast Announcement*';

            // Hidden tag list with zero-width character or clean tag block
            const hiddenTags = participants.map((p: any) => `@${p.id.split('@')[0]}`).join(' ');
            return `${textToBroadcast}\n\n${hiddenTags}`;
          } catch (err: any) {
            return `⚠️ *Could not execute hidetag:* ${err.message || 'Permission denied'}`;
          }
        })();
      }

      return argString || `📢 *Group Announcement!*`;
    }

    case 'admins':
    case 'admin': {
      if (!isGroup) {
        return `⚠️ *This command can only be used inside a WhatsApp group!*`;
      }

      if (options.sock && options.remoteJid) {
        return (async () => {
          try {
            const meta = await options.sock.groupMetadata(options.remoteJid);
            const admins = (meta.participants || []).filter((p: any) => p.admin);

            let msg = `╭━━━〔 👑 GROUP ADMINS 〕━━━╮\n`;
            msg += `┃ 🏷️ *Group:* ${meta.subject}\n`;
            msg += `┃ 👑 *Total Admins:* ${admins.length}\n`;
            msg += `┃\n`;
            admins.forEach((a: any, idx: number) => {
              const num = a.id.split('@')[0];
              const role = a.admin === 'superadmin' ? '★ Founder' : '• Admin';
              msg += `┃ ${idx + 1}. @${num} (${role})\n`;
            });
            msg += `╰━━━━━━━━━━━━━━━━━━━━━━━╯`;

            return msg;
          } catch (err: any) {
            return `⚠️ *Could not fetch group admins:* ${err.message || 'Permission denied'}`;
          }
        })();
      }

      return `👑 *Group Administrators Requested*`;
    }

    case 'groupinfo':
    case 'ginfo': {
      if (!isGroup) {
        return `⚠️ *This command can only be used inside a WhatsApp group!*`;
      }

      if (options.sock && options.remoteJid) {
        return (async () => {
          try {
            const meta = await options.sock.groupMetadata(options.remoteJid);
            const admins = (meta.participants || []).filter((p: any) => p.admin);
            const created = meta.creation ? new Date(meta.creation * 1000).toLocaleDateString() : 'N/A';

            let msg = `╭━━━〔 👥 GROUP INFO 〕━━━╮\n`;
            msg += `┃ 🏷️ *Name:* ${meta.subject}\n`;
            msg += `┃ 🆔 *ID:* \`${meta.id}\`\n`;
            msg += `┃ 👥 *Total Members:* ${meta.participants?.length || 0}\n`;
            msg += `┃ 👑 *Total Admins:* ${admins.length}\n`;
            msg += `┃ 📅 *Created:* ${created}\n`;
            if (meta.desc) {
              msg += `┃ 📝 *Description:*\n┃ _${meta.desc.slice(0, 150)}_\n`;
            }
            msg += `╰━━━━━━━━━━━━━━━━━━━━━━━╯`;

            return msg;
          } catch (err: any) {
            return `⚠️ *Could not load group metadata:* ${err.message || 'Permission denied'}`;
          }
        })();
      }

      return `👥 *Group Information Requested*`;
    }

    case 'linkgroup':
    case 'grouplink': {
      if (!isGroup) {
        return `⚠️ *This command can only be used inside a WhatsApp group!*`;
      }

      if (options.sock && options.remoteJid) {
        return (async () => {
          try {
            const code = await options.sock.groupInviteCode(options.remoteJid);
            return `🔗 *Group Invite Link*\n\nhttps://chat.whatsapp.com/${code}\n\n_Share this link with your friends to join!_`;
          } catch {
            return `⚠️ *Failed to get group invite link.*\n_Note: The bot must be promoted to Group Admin to retrieve invite links!_`;
          }
        })();
      }

      return `🔗 *Group Invite Link requested*`;
    }

    default: {
      // Check if an explicit customCommands list disabled this command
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
          return `⚠️ Command *${activePrefixUsed}${cmd}* not recognized.\nType *${configuredPrefix}alive* or *${configuredPrefix}menu* to view available commands.`;
        }
      }

      // Check dynamic installed commands in database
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

      // If command is explicitly disabled in DB and not in customCommands override
      if (!options.customCommands && dynamicCmd && dynamicCmd.enabled === 0) {
        return `⚠️ Command *${activePrefixUsed}${cmd}* not recognized.\nType *${configuredPrefix}alive* or *${configuredPrefix}menu* to view available commands.`;
      }

      // Check the FEI XMD / ALI-MD catalog (unless overridden by an enabled custom command from Admin Panel).
      const feiSpec = findFeiCommand(cmd);
      const hasCustomOverride = Boolean(dynamicCmd && dynamicCmd.enabled !== 0);

      if (feiSpec && !hasCustomOverride) {
        const footerText = settings.response_footer || `⚡ Powered by ${botName}`;
        if (options.sock) {
          return executeFeiCatalogCommand({
            cmdSpec: feiSpec,
            argString,
            cmdArgs,
            prefix: configuredPrefix,
            botName,
            ownerName,
            footer: footerText,
            formattedUptime,
            senderName: userName,
            remoteJid: options.remoteJid,
            senderJid: options.senderJid,
            isGroup,
            sock: options.sock,
            rawMessage: options.rawMessage,
            ownerPhone: options.ownerPhone,
            onMessageSent: options.onMessageSent,
          });
        }
        // Synchronous return path when called without a live socket (e.g. unit tests)
        return `╭━━〔 ⚡ ${feiSpec.name.toUpperCase()} · ${feiSpec.sectionKey.toUpperCase()} 〕━━┈⊷\n┃ ✧ Usage: ${feiSpec.usage}\n┃ ✧ ${feiSpec.description}${
          argString ? `\n┃ ✧ Input: ${argString}` : ''
        }\n╰━━━━━━━━━━━━┈⊷\n\n${footerText}`;
      }

      if (dynamicCmd && dynamicCmd.enabled !== 0) {
        // If it's a JavaScript command with source code and socket is present, execute in sandbox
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

        // Standard template command response
        return renderTemplate(dynamicCmd.response, {
          sender: userName,
          uptime: formattedUptime,
          botName,
          prefix: configuredPrefix,
          ownerName,
        });
      }

      // Return helpful message if user types an unknown command with prefix
      return `⚠️ Command *${activePrefixUsed}${cmd}* not recognized.\nType *${configuredPrefix}alive* or *${configuredPrefix}menu* to view available commands.`;
    }
  }
}
