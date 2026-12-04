/**
 * Uniform Swipe Menu Builder for MR ALI MD
 *
 * Maps 1-to-1 onto all 10 unified VIP categories (1,215+ commands) plus any custom
 * Admin Panel commands as 10 uniform-height WhatsApp Carousel cards (within WhatsApp's
 * 10-card CarouselMessage limit) so .menu and .swipemenu stay 100% synchronized.
 */

import {
  FEI_COMMANDS_CATALOG,
  FEI_MENU_SECTIONS,
  normalizeSectionKey,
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

export function packCommandsIntoCompactLines(
  commandNames: string[],
  prefix: string,
  maxVisualLineChars = 28,
  maxRows = 9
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
        lines.push(`│ • *${first}*  • *${second}*`);
        i += 2;
        continue;
      }
    }

    lines.push(`│ • *${first}*`);
    i += 1;
  }

  return lines;
}

function sortCategoryCommandsForMenu(list: FeiCommandSpec[]): FeiCommandSpec[] {
  return [...list].sort((a, b) => {
    const featDiff = (b.featured ? 1 : 0) - (a.featured ? 1 : 0);
    if (featDiff !== 0) return featDiff;
    const subA = String(a.subGroup || '');
    const subB = String(b.subGroup || '');
    if (subA !== subB) return subA.localeCompare(subB);
    return a.name.localeCompare(b.name);
  });
}

/**
 * Builds 10 uniform-height WhatsApp carousel cards matching FEI_MENU_SECTIONS 1-to-1.
 */
export function buildUniformSwipeMenuCards(options: {
  prefix?: string;
  ownerName?: string;
  customCommands?: SwipeMenuCustomCommand[];
  deletedCommands?: Set<string> | string[];
}): SwipeMenuCard[] {
  const prefix = options.prefix || '.';
  const ownerName = options.ownerName || 'MR ALI MD';
  const deletedSet =
    options.deletedCommands instanceof Set
      ? options.deletedCommands
      : new Set((options.deletedCommands || []).map((n) => String(n || '').toLowerCase()));

  const catalogBySection = new Map<string, FeiCommandSpec[]>();
  for (const cmd of FEI_COMMANDS_CATALOG) {
    if (deletedSet.has(cmd.name.toLowerCase())) continue;
    const key = cmd.sectionKey.toLowerCase();
    const list = catalogBySection.get(key) || [];
    list.push(cmd);
    catalogBySection.set(key, list);
  }

  const catalogNames = new Set(FEI_COMMANDS_CATALOG.map((c) => c.name.toLowerCase()));
  const customExtras: FeiCommandSpec[] = (options.customCommands || [])
    .filter(
      (c) =>
        c.enabled !== 0 &&
        c.name &&
        !deletedSet.has(c.name.toLowerCase()) &&
        !catalogNames.has(c.name.toLowerCase())
    )
    .map((c) => {
      const cleanName = c.name.toLowerCase().replace(/^[\.\u06d4]/, '');
      const secKey = c.category ? normalizeSectionKey(c.category.trim()) : 'General';
      return {
        name: cleanName,
        aliases: [],
        sectionKey: secKey === 'Custom' || secKey === 'All' ? 'General' : secKey,
        subGroup: 'Custom Plugins',
        subGroupIcon: '📦',
        usage: `${prefix}${cleanName}`,
        description: c.description || 'Custom plugin command',
        badge: 'Custom',
        featured: true,
      };
    });

  const knownKeys = new Set(FEI_MENU_SECTIONS.map((s) => s.key.toLowerCase()));

  const drafts = FEI_MENU_SECTIONS.map((sec, idx) => {
    const cmds: FeiCommandSpec[] = [...(catalogBySection.get(sec.key.toLowerCase()) || [])];
    for (const c of customExtras) {
      if (c.sectionKey.toLowerCase() === sec.key.toLowerCase()) {
        cmds.push(c);
      } else if (sec.key === 'General' && !knownKeys.has(c.sectionKey.toLowerCase())) {
        cmds.push(c);
      }
    }

    return {
      section: sec,
      secIndex: idx + 1,
      commands: sortCategoryCommandsForMenu(cmds),
    };
  }).filter((d) => d.commands.length > 0);

  const totalCards = drafts.length;
  const FIXED_PREVIEW_ROWS = 9;

  const rawGroups = drafts.map((draft, idx) => {
    const previewNames = draft.commands.map((c) => c.name);
    const packed = packCommandsIntoCompactLines(previewNames, prefix, 28, FIXED_PREVIEW_ROWS);
    return { ...draft, cardNumber: idx + 1, packed };
  });

  const maxLines = Math.max(FIXED_PREVIEW_ROWS + 1, ...rawGroups.map((g) => g.packed.length + 1));

  return rawGroups.map(({ section, secIndex, commands, cardNumber, packed }) => {
    const shownCount = packed.reduce((acc, line) => acc + (line.match(/•/g) || []).length, 0);
    const remaining = Math.max(0, commands.length - shownCount);

    const paddedLines = [...packed];
    paddedLines.push(
      remaining > 0
        ? `│ ➕ *+${remaining} more* — _Tap button below_`
        : `│ 💡 _Tap button below to explore_`
    );
    while (paddedLines.length < maxLines) {
      paddedLines.push('│ \u200B');
    }

    const title = `${section.icon} ${section.title.toUpperCase()} (${cardNumber}/${totalCards})`;
    const subtitle = `✦ ${commands.length} Commands • ${section.key}`;
    const buttonLabel = `⚡ Open ${section.key}`;
    const bodyText =
      `╭──〔 ${section.icon} *${section.title.toUpperCase()}* 〕\n` +
      `│ _${section.description.slice(0, 44)}_\n` +
      `│\n` +
      `${paddedLines.join('\n')}\n` +
      `╰──────────────────\n` +
      `📂 *${section.key}* • Type *${prefix}menu ${secIndex}*`;
    const footerText = `✦ ${ownerName} • ${commands.length} Cmds • ${cardNumber}/${totalCards}`;

    return {
      cardNumber,
      totalCards,
      primarySectionKey: section.key,
      menuNumber: secIndex,
      icon: section.icon,
      badge: section.badge,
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
