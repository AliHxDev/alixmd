/**
 * Full Dynamic Command Catalog for MR ALI MD
 * Loaded directly from /commands/** (all 28 sections & 1,180+ commands) plus .swipemenu & .pair.
 */
import catalogData from './folderCatalogData.json';

export interface FeiMenuSection {
  key: string;
  title: string;
  icon: string;
  badge: string;
  description: string;
}

export interface FeiCommandSpec {
  name: string;
  aliases: string[];
  sectionKey: string;
  usage: string;
  description: string;
  badge: string;
  featured?: boolean;
}

function normalizeCommandUsage(name: string, aliases: string[] = [], rawUsage?: string): string {
  const cleanName = String(name || '').trim();
  const raw = String(rawUsage || '').trim();
  if (!raw) return `.${cleanName}`;
  const lowerRaw = raw.toLowerCase();
  const tokens = [cleanName, ...aliases].filter(Boolean).map((t) => t.toLowerCase());
  const hasPrefixChar = /^[\.\!\#\/\,]/.test(raw) || /\s[\.\!\#\/\,][a-z0-9]/i.test(raw);
  const containsToken = tokens.some((tok) => lowerRaw.includes(tok));

  if (hasPrefixChar || containsToken) {
    if (!/^[\.\!\#\/\,]/.test(raw) && tokens.some((tok) => lowerRaw === tok || lowerRaw.startsWith(`${tok} `))) {
      return `.${raw}`;
    }
    return raw;
  }

  return `.${cleanName} ${raw}`;
}

const ADDED_PRO_COMMANDS: FeiCommandSpec[] = [
  { name: 'hadith', aliases: ['bukhari', 'hadees'], sectionKey: 'Islamic', usage: '.hadith [number]', description: 'Read authentic Sahih al-Bukhari Hadith', badge: 'Islamic', featured: true },
  { name: 'ayah', aliases: ['ayat', 'verse'], sectionKey: 'Islamic', usage: '.ayah [surah:ayah]', description: 'Quran Ayah with Arabic, Urdu & English translation', badge: 'Islamic', featured: true },
  { name: 'namaz', aliases: ['salat', 'prayertimes', 'azan'], sectionKey: 'Islamic', usage: '.namaz <city> [country]', description: 'Accurate daily Prayer / Namaz times for any city', badge: 'Islamic', featured: true },
  { name: 'crypto', aliases: ['coin', 'btcprice'], sectionKey: 'Finance', usage: '.crypto <coin>', description: 'Live cryptocurrency prices in USD & PKR', badge: 'Finance', featured: true },
  { name: 'fx', aliases: ['rate', 'exchange'], sectionKey: 'Finance', usage: '.fx <amount> <FROM> <TO>', description: 'Live foreign exchange currency converter', badge: 'Finance', featured: true },
  { name: 'imdb', aliases: ['film', 'movieinfo'], sectionKey: 'Media', usage: '.imdb <movie name>', description: 'Search IMDB movie ratings, cast & poster', badge: 'Media', featured: true },
  { name: 'tvshow', aliases: ['series', 'drama'], sectionKey: 'Media', usage: '.tvshow <series name>', description: 'Search TV shows & web series info', badge: 'Media' },
  { name: 'recipe', aliases: ['cook', 'meal'], sectionKey: 'Utility', usage: '.recipe <dish name>', description: 'Find dish recipes with ingredients & steps', badge: 'Utility' },
  { name: 'gnews', aliases: ['headlines', 'breaking'], sectionKey: 'Utility', usage: '.gnews [topic]', description: 'Live breaking news headlines (Pakistan & World)', badge: 'Utility', featured: true },
  { name: 'wordinfo', aliases: ['dict', 'meaning'], sectionKey: 'Utility', usage: '.wordinfo <word>', description: 'English dictionary definitions & phonetics', badge: 'Utility' },
  { name: 'askai', aliases: ['smartai', 'askgpt'], sectionKey: 'AI', usage: '.askai <question>', description: 'Fast live AI assistant (supports reply context)', badge: 'AI', featured: true },
  { name: 'flux', aliases: ['artai', 'drawai', 'genimg'], sectionKey: 'AI', usage: '.flux <prompt>', description: 'Generate HD AI artwork from text prompts', badge: 'AI', featured: true },
  { name: 'mindfact', aliases: ['fact2', 'trivia2'], sectionKey: 'Random', usage: '.mindfact', description: 'Get an interesting verified random fact', badge: 'Random', featured: true },
  { name: 'nasa', aliases: ['apod', 'space'], sectionKey: 'Utility', usage: '.nasa', description: 'NASA Astronomy Picture of the Day with HD photo', badge: 'Utility', featured: true },
  { name: 'country', aliases: ['countryinfo', 'nation'], sectionKey: 'Utility', usage: '.country <name>', description: 'Lookup country details, population, capital & flag', badge: 'Utility', featured: true },
  { name: 'wisdom', aliases: ['lifeadvice', 'lifetip'], sectionKey: 'Quotes', usage: '.wisdom', description: 'Get meaningful wisdom & life advice', badge: 'Quotes', featured: true },
  { name: 'tinylink', aliases: ['shorturl2', 'makelink'], sectionKey: 'Utility', usage: '.tinylink <link>', description: 'Shorten long URLs using TinyURL', badge: 'Utility', featured: true },
  { name: 'pun', aliases: ['jokes2', 'laugh'], sectionKey: 'Fun', usage: '.pun', description: 'Get a hilarious clean joke or pun', badge: 'Fun', featured: true },
  { name: 'dns', aliases: ['whois', 'lookup'], sectionKey: 'Dev', usage: '.dns <domain>', description: 'Cloudflare DNS lookup for any domain', badge: 'Dev', featured: true },
  { name: 'createqr', aliases: ['qr2', 'makeqr'], sectionKey: 'Utility', usage: '.createqr <text|link>', description: 'Generate a clean QR Code image', badge: 'Utility', featured: true },
];

export const FEI_MENU_SECTIONS: FeiMenuSection[] = catalogData.sections as FeiMenuSection[];

export const FEI_COMMANDS_CATALOG: FeiCommandSpec[] = (() => {
  const base = (catalogData.commands as FeiCommandSpec[]).map((cmd) => ({
    ...cmd,
    usage: normalizeCommandUsage(cmd.name, cmd.aliases, cmd.usage),
  }));
  const seen = new Set(base.map((c) => c.name.toLowerCase()));
  for (const extra of ADDED_PRO_COMMANDS) {
    if (!seen.has(extra.name.toLowerCase())) {
      seen.add(extra.name.toLowerCase());
      base.push(extra);
    }
  }
  return base;
})();

export const FEI_COMMAND_LOOKUP: Map<string, FeiCommandSpec> = (() => {
  const map = new Map<string, FeiCommandSpec>();
  for (const cmd of FEI_COMMANDS_CATALOG) {
    if (!map.has(cmd.name.toLowerCase())) {
      map.set(cmd.name.toLowerCase(), cmd);
    }
    for (const alias of cmd.aliases) {
      if (!map.has(alias.toLowerCase())) {
        map.set(alias.toLowerCase(), cmd);
      }
    }
  }
  for (const [alias, target] of Object.entries({ gettpp: 'getpp', getdp: 'getpp', dp: 'getpp' })) {
    if (!map.has(alias) && map.has(target)) {
      map.set(alias, map.get(target)!);
    }
  }
  return map;
})();

export function findFeiCommand(nameOrAlias: string): FeiCommandSpec | undefined {
  const clean = String(nameOrAlias || '').trim().toLowerCase().replace(/^[\.\!\#\/\u06d4]+/, '');
  return FEI_COMMAND_LOOKUP.get(clean);
}

export function getFeiCommandsBySection(sectionKey: string): FeiCommandSpec[] {
  if (!sectionKey || sectionKey === 'All') {
    return FEI_COMMANDS_CATALOG;
  }
  const lower = sectionKey.toLowerCase().trim();
  return FEI_COMMANDS_CATALOG.filter((c) => c.sectionKey.toLowerCase() === lower);
}
