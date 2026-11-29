/**
 * Uniform Swipe Menu Builder for MR ALI MD
 *
 * Groups all 28 command categories (1,180+ commands) plus any custom Admin Panel
 * commands into 10 uniform-height WhatsApp Carousel cards (strictly <= 10 cards
 * per WhatsApp's CarouselMessage protocol limit) so cards look identical, never lag,
 * and let users open any section cleanly.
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
}

const CARD_GROUPS: CardGroupSpec[] = [
  { primarySectionKey: 'General', sectionKeys: ['General', 'Utility'], icon: '🧭', title: 'CORE & UTILITY', badge: 'Core' },
  { primarySectionKey: 'AI', sectionKeys: ['AI', 'Dev'], icon: '🤖', title: 'AI & DEVELOPER', badge: 'AI' },
  { primarySectionKey: 'Download', sectionKeys: ['Download', 'Media', 'Audio'], icon: '📥', title: 'DOWNLOAD & AUDIO', badge: 'Media' },
  { primarySectionKey: 'Group', sectionKeys: ['Group', 'Admin', 'Schedule'], icon: '🛡️', title: 'GROUP & ADMIN', badge: 'Group' },
  { primarySectionKey: 'Fun', sectionKeys: ['Fun', 'Games', 'Quotes'], icon: '🎭', title: 'FUN & GAMES', badge: 'Fun' },
  { primarySectionKey: 'Anime', sectionKeys: ['Anime', 'Islamic', 'Random'], icon: '👾', title: 'ANIME & ISLAMIC', badge: 'Explore' },
  { primarySectionKey: 'Textmaker', sectionKeys: ['Textmaker', 'Imagefx', 'Videofx'], icon: '🎨', title: 'LOGO & MEDIA FX', badge: 'GFX/FX' },
  { primarySectionKey: 'Convert', sectionKeys: ['Convert', 'Math', 'Timetools'], icon: '🔄', title: 'CONVERT & MATH', badge: 'Tools' },
  { primarySectionKey: 'Texttools', sectionKeys: ['Texttools', 'Encode', 'Health', 'Finance'], icon: '🔐', title: 'TEXT & FINANCE', badge: 'Smart' },
  { primarySectionKey: 'Channel', sectionKeys: ['Channel', 'Owner'], icon: '👑', title: 'CHANNEL & OWNER', badge: 'Admin' },
];

export function packCommandsIntoCompactLines(
  commandNames: string[],
  prefix: string,
  maxVisualLineChars = 29,
  maxRows = 10
): string[] {
  const lines: string[] = [];
  let i = 0;

  while (i < commandNames.length && lines.length < maxRows) {
    const first = `${prefix}${commandNames[i]}`;
    const nextName = commandNames[i + 1];

    if (nextName) {
      const second = `${prefix}${nextName}`;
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
 * Builds uniform-height WhatsApp carousel cards covering ALL categories & commands (<= 10 cards).
 */
export function buildUniformSwipeMenuCards(options: {
  prefix?: string;
  ownerName?: string;
  customCommands?: SwipeMenuCustomCommand[];
}): SwipeMenuCard[] {
  const prefix = options.prefix || '.';
  const ownerName = options.ownerName || 'MR ALI MD';

  const catalogBySection = new Map<string, FeiCommandSpec[]>();
  for (const cmd of FEI_COMMANDS_CATALOG) {
    const key = cmd.sectionKey.toLowerCase();
    const list = catalogBySection.get(key) || [];
    list.push(cmd);
    catalogBySection.set(key, list);
  }

  // Merge any enabled custom DB plugins into matching section or Custom
  const catalogNames = new Set(FEI_COMMANDS_CATALOG.map((c) => c.name.toLowerCase()));
  const customExtras: FeiCommandSpec[] = (options.customCommands || [])
    .filter((c) => c.enabled !== 0 && c.name && !catalogNames.has(c.name.toLowerCase()))
    .map((c) => ({
      name: c.name.toLowerCase().replace(/^[\.\u06d4]/, ''),
      aliases: [],
      sectionKey: c.category ? c.category.trim() : 'General',
      usage: `${prefix}${c.name.toLowerCase().replace(/^[\.\u06d4]/, '')}`,
      description: c.description || 'Custom plugin command',
      badge: 'Custom',
    }));

  const drafts = CARD_GROUPS.map((group) => {
    const cmds: FeiCommandSpec[] = [];
    for (const secKey of group.sectionKeys) {
      const secCmds = catalogBySection.get(secKey.toLowerCase()) || [];
      cmds.push(...secCmds);
    }
    for (const c of customExtras) {
      if (group.sectionKeys.some((k) => k.toLowerCase() === c.sectionKey.toLowerCase())) {
        cmds.push(c);
      }
    }
    if (group.primarySectionKey === 'General') {
      const unmappedCustom = customExtras.filter(
        (c) => !CARD_GROUPS.some((g) => g.sectionKeys.some((k) => k.toLowerCase() === c.sectionKey.toLowerCase()))
      );
      cmds.push(...unmappedCustom);
    }

    const secIndex = Math.max(
      1,
      FEI_MENU_SECTIONS.findIndex((s) => s.key.toLowerCase() === group.primarySectionKey.toLowerCase()) + 1
    );

    return {
      group,
      secIndex,
      commands: cmds,
    };
  }).filter((d) => d.commands.length > 0);

  const totalCards = drafts.length;
  const FIXED_PREVIEW_ROWS = 9;

  const rawGroups = drafts.map((draft, idx) => {
    const previewNames = draft.commands.map((c) => c.name);
    const packed = packCommandsIntoCompactLines(previewNames, prefix, 29, FIXED_PREVIEW_ROWS);
    return { ...draft, cardNumber: idx + 1, packed };
  });

  const maxLines = Math.max(FIXED_PREVIEW_ROWS + 1, ...rawGroups.map((g) => g.packed.length + 1));

  return rawGroups.map(({ group, secIndex, commands, cardNumber, packed }) => {
    const shownCount = packed.reduce((acc, line) => acc + (line.match(/•/g) || []).length, 0);
    const remaining = Math.max(0, commands.length - shownCount);

    const paddedLines = [...packed];
    paddedLines.push(
      remaining > 0
        ? `│ ➕ *+${remaining} more* — _${prefix}menu ${secIndex}_`
        : `│ 💡 _Tap button below to explore_`
    );
    while (paddedLines.length < maxLines) {
      paddedLines.push('│ \u200B');
    }

    const title = `${group.icon} ${group.title} (${cardNumber}/${totalCards})`;
    const subtitle = `✦ ${commands.length} Commands • ${group.sectionKeys.join(' / ')}`;
    const buttonLabel = `⚡ Open ${group.primarySectionKey}`;
    const bodyText =
      `╭───〔 ${group.icon} *${group.title}* 〕\n` +
      `${paddedLines.map((l) => l.replace(/^┃/, '│')).join('\n')}\n` +
      `╰─────────────────\n` +
      `📂 _${group.sectionKeys.join(' • ')}_`;
    const footerText = `✦ ${ownerName} • ${commands.length} Cmds • ${cardNumber}/${totalCards}`;

    return {
      cardNumber,
      totalCards,
      primarySectionKey: group.primarySectionKey,
      menuNumber: secIndex,
      icon: group.icon,
      badge: group.badge,
      title,
      subtitle,
      buttonLabel,
      buttonId: `${prefix}menu ${secIndex}`,
      commands,
      formattedLines: paddedLines,
      bodyText,
      footerText,
    };
  });
}
