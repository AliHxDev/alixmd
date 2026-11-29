/**
 * Uniform 10-Card Swipe Menu Builder for MR ALI MD
 *
 * Packages 100% of all 14 catalog categories AND all catalog + custom commands
 * into a 10-card WhatsApp Carousel (WhatsApp's strict 10-card protocol limit)
 * where EVERY card renders with the exact same line count and uniform height.
 */

import {
  FEI_COMMANDS_CATALOG,
  FEI_MENU_SECTIONS,
  type FeiCommandSpec,
} from './commandCatalog.ts';

export interface SwipeMenuCustomCommand {
  name: string;
  description?: string;
  category?: string;
  enabled?: number;
}

export interface SwipeMenuCard {
  cardNumber: number;
  totalCards: number;
  primarySectionKey: string;
  menuNumber: number;
  icon: string;
  badge: string;
  title: string;
  subtitle: string;
  buttonLabel: string;
  buttonId: string;
  commands: FeiCommandSpec[];
  formattedLines: string[];
  bodyText: string;
  footerText: string;
}

interface CardGroupSpec {
  primarySectionKey: string;
  sectionKeys: string[];
  icon: string;
  title: string;
  badge: string;
  buttonLabel: string;
}

const TEN_CARD_GROUPS: CardGroupSpec[] = [
  {
    primarySectionKey: 'General',
    sectionKeys: ['General'],
    icon: '🏠',
    title: 'GENERAL & SYSTEM',
    badge: 'Core',
    buttonLabel: '⚡ Open General',
  },
  {
    primarySectionKey: 'AI & Media',
    sectionKeys: ['AI & Media', 'Text Effects'],
    icon: '⚡',
    title: 'AI & TEXT EFFECTS',
    badge: 'AI & 3D Text',
    buttonLabel: '⚡ Open AI & Media',
  },
  {
    primarySectionKey: 'Download',
    sectionKeys: ['Download'],
    icon: '📥',
    title: 'DOWNLOADER PRO',
    badge: 'All Downloads',
    buttonLabel: '⚡ Open Download',
  },
  {
    primarySectionKey: 'Search',
    sectionKeys: ['Search', 'Audio Edit', 'Channel'],
    icon: '🔍',
    title: 'SEARCH, TTS & CHANNEL',
    badge: 'Audio & Web',
    buttonLabel: '⚡ Open Search',
  },
  {
    primarySectionKey: 'Anime',
    sectionKeys: ['Anime'],
    icon: '🌸',
    title: 'ANIME & MANGA',
    badge: 'AniList & GIFs',
    buttonLabel: '⚡ Open Anime',
  },
  {
    primarySectionKey: 'Group',
    sectionKeys: ['Group'],
    icon: '👥',
    title: 'GROUP ADMIN',
    badge: 'Moderation',
    buttonLabel: '⚡ Open Group',
  },
  {
    primarySectionKey: 'Lookup & Tools',
    sectionKeys: ['Lookup & Tools'],
    icon: '🧰',
    title: 'TOOLS & NEWS',
    badge: 'Utilities',
    buttonLabel: '⚡ Open Tools',
  },
  {
    primarySectionKey: 'Fun',
    sectionKeys: ['Fun'],
    icon: '🎮',
    title: 'FUN & GAMES',
    badge: 'Entertainment',
    buttonLabel: '⚡ Open Fun',
  },
  {
    primarySectionKey: 'Islamic',
    sectionKeys: ['Islamic', 'Security'],
    icon: '🕌',
    title: 'ISLAMIC & SECURITY',
    badge: 'Deen & Guard',
    buttonLabel: '⚡ Open Islamic',
  },
  {
    primarySectionKey: 'Owner',
    sectionKeys: ['Owner'],
    icon: '👑',
    title: 'OWNER & PLUGINS',
    badge: 'Admin Control',
    buttonLabel: '⚡ Open Owner',
  },
];

/**
 * Packs command tokens into compact, non-wrapping lines (max ~29 visual chars per line)
 * so every command in a group fits cleanly without ugly mid-command wrapping on mobile.
 */
export function packCommandsIntoCompactLines(
  commandNames: string[],
  prefix: string,
  maxVisualLineChars = 29
): string[] {
  const lines: string[] = [];
  let i = 0;

  while (i < commandNames.length) {
    const first = `${prefix}${commandNames[i]}`;
    const nextName = commandNames[i + 1];

    if (nextName) {
      const second = `${prefix}${nextName}`;
      // Visual length of "┃ • .cmd1  • .cmd2" is 4 + first.length + 4 + second.length
      const combinedVisualLen = 4 + first.length + 4 + second.length;
      if (combinedVisualLen <= maxVisualLineChars) {
        lines.push(`┃ • *${first}*  • *${second}*`);
        i += 2;
        continue;
      }
    }

    lines.push(`┃ • *${first}*`);
    i += 1;
  }

  return lines;
}

/**
 * Builds the 10 uniform-height WhatsApp carousel cards containing EVERY command
 * across all 14 categories plus any active custom commands from SQLite.
 */
export function buildUniformSwipeMenuCards(options: {
  prefix?: string;
  ownerName?: string;
  customCommands?: SwipeMenuCustomCommand[];
}): SwipeMenuCard[] {
  const prefix = options.prefix || '.';
  const ownerName = options.ownerName || 'MR ALI MD';

  const catalogNames = new Set(FEI_COMMANDS_CATALOG.map((c) => c.name.toLowerCase()));
  const extraCustomSpecs: FeiCommandSpec[] = (options.customCommands || [])
    .filter((c) => c.enabled !== 0 && c.name && !catalogNames.has(c.name.toLowerCase()))
    .map((c) => ({
      name: c.name.toLowerCase().replace(/^\./, ''),
      aliases: [],
      sectionKey: 'Owner',
      usage: `${prefix}${c.name.toLowerCase().replace(/^\./, '')}`,
      description: c.description || 'Custom plugin command',
      badge: 'Custom',
    }));

  const rawGroups = TEN_CARD_GROUPS.map((group, idx) => {
    const cmds = [
      ...FEI_COMMANDS_CATALOG.filter((c) => group.sectionKeys.includes(c.sectionKey)),
      ...(group.primarySectionKey === 'Owner' ? extraCustomSpecs : []),
    ];
    const packed = packCommandsIntoCompactLines(
      cmds.map((c) => c.name),
      prefix
    );
    return {
      group,
      cardNumber: idx + 1,
      cmds,
      packed,
    };
  });

  // Compute unified fixed row count across all 10 cards so every card has identical height
  const maxLines = Math.max(12, ...rawGroups.map((g) => g.packed.length));

  return rawGroups.map(({ group, cardNumber, cmds, packed }) => {
    const sectionIdx = FEI_MENU_SECTIONS.findIndex((s) => s.key === group.primarySectionKey);
    const menuNumber = sectionIdx >= 0 ? sectionIdx + 1 : 1;

    const paddedLines = [...packed];
    while (paddedLines.length < maxLines) {
      if (paddedLines.length === packed.length && cmds.length < 15) {
        paddedLines.push(`┃ 💡 _Type ${prefix}<cmd> to run_`);
      } else {
        paddedLines.push('┃ \u200B');
      }
    }

    const title = `${group.icon} ${group.title} (${cardNumber}/${TEN_CARD_GROUPS.length})`;
    const subtitle = `⚡ ${cmds.length} Commands • ${group.badge}`;
    const bodyText =
      `╭━━〔 ${group.icon} *${group.title}* 〕━━┈⊷\n` +
      `${paddedLines.join('\n')}\n` +
      `╰━━━━━━━━━━━━━━━┈⊷\n` +
      `➤ All ${cmds.length} commands shown • Tap *Open* for details`;
    const footerText = `👑 ${ownerName} • Card ${cardNumber}/${TEN_CARD_GROUPS.length}`;

    return {
      cardNumber,
      totalCards: TEN_CARD_GROUPS.length,
      primarySectionKey: group.primarySectionKey,
      menuNumber,
      icon: group.icon,
      badge: group.badge,
      title,
      subtitle,
      buttonLabel: group.buttonLabel,
      buttonId: `${prefix}menu ${menuNumber}`,
      commands: cmds,
      formattedLines: paddedLines,
      bodyText,
      footerText,
    };
  });
}
