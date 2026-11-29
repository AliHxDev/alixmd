/**
 * Minimal Command Catalog for MR ALI MD
 * Active built-in commands: .menu, .swipemenu, and .pair.
 */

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

export const FEI_MENU_SECTIONS: FeiMenuSection[] = [
  {
    key: 'General',
    title: '⚡ 𝗚𝗘𝗡𝗘𝗥𝗔𝗟',
    icon: '🏠',
    badge: 'Core',
    description: 'Interactive main menu, swipeable card menu carousel, and live in-chat WhatsApp pairing.',
  },
];

export const FEI_COMMANDS_CATALOG: FeiCommandSpec[] = [
  {
    name: 'menu',
    aliases: ['allmenu', 'menu1'],
    sectionKey: 'General',
    usage: '.menu',
    description: 'Open the interactive bot greeting card and menu.',
    badge: 'Core',
    featured: true,
  },
  {
    name: 'swipemenu',
    aliases: ['swipe menu', 'cardsmenu', 'carousel'],
    sectionKey: 'General',
    usage: '.swipemenu',
    description: 'Open the interactive swipeable card menu carousel.',
    badge: 'Carousel',
    featured: true,
  },
  {
    name: 'pair',
    aliases: ['paircode', 'getcode', 'linkbot'],
    sectionKey: 'General',
    usage: '.pair <countrycode+number> [customCode]',
    description: 'Generate a live 8-digit WhatsApp pairing code via Render API right inside chat.',
    badge: 'Pairing',
    featured: true,
  },
];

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
