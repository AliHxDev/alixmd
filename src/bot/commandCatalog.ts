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

export const FEI_MENU_SECTIONS: FeiMenuSection[] = catalogData.sections as FeiMenuSection[];

export const FEI_COMMANDS_CATALOG: FeiCommandSpec[] = (catalogData.commands as FeiCommandSpec[]).map((cmd) => ({
  ...cmd,
  usage: normalizeCommandUsage(cmd.name, cmd.aliases, cmd.usage),
}));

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
