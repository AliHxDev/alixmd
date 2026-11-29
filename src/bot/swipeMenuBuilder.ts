/**
 * Uniform Swipe Menu Builder for MR ALI MD
 *
 * Packages active built-in commands (.menu, .swipemenu, .pair) plus any custom
 * plugins uploaded via Admin Panel into uniform-height WhatsApp Carousel cards
 * (strictly capped at 10 cards per WhatsApp's CarouselMessage protocol limit).
 */

import {
  FEI_COMMANDS_CATALOG,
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

interface CardDraft {
  primarySectionKey: string;
  icon: string;
  title: string;
  badge: string;
  buttonLabel: string;
  buttonIdSuffix: string;
  commands: FeiCommandSpec[];
}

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
 * Builds uniform-height WhatsApp carousel cards for .menu, .swipemenu, .pair,
 * and any enabled custom Admin Panel commands (strictly <= 10 cards).
 */
export function buildUniformSwipeMenuCards(options: {
  prefix?: string;
  ownerName?: string;
  customCommands?: SwipeMenuCustomCommand[];
}): SwipeMenuCard[] {
  const prefix = options.prefix || '.';
  const ownerName = options.ownerName || 'MR ALI MD';

  const catalogNames = new Set(FEI_COMMANDS_CATALOG.map((c) => c.name.toLowerCase()));
  const menuSpec = FEI_COMMANDS_CATALOG.find((c) => c.name === 'menu')!;
  const swipeSpec = FEI_COMMANDS_CATALOG.find((c) => c.name === 'swipemenu')!;
  const pairSpec = FEI_COMMANDS_CATALOG.find((c) => c.name === 'pair')!;

  const extraCustomSpecs: FeiCommandSpec[] = (options.customCommands || [])
    .filter((c) => c.enabled !== 0 && c.name && !catalogNames.has(c.name.toLowerCase()))
    .map((c) => ({
      name: c.name.toLowerCase().replace(/^[\.\u06d4]/, ''),
      aliases: [],
      sectionKey: 'Custom',
      usage: `${prefix}${c.name.toLowerCase().replace(/^[\.\u06d4]/, '')}`,
      description: c.description || 'Custom plugin command',
      badge: 'Custom',
    }));

  const drafts: CardDraft[] = [
    {
      primarySectionKey: 'General',
      icon: '🏠',
      title: 'MAIN MENU',
      badge: 'Core',
      buttonLabel: '⚡ Open General',
      buttonIdSuffix: 'menu 1',
      commands: [menuSpec],
    },
    {
      primarySectionKey: 'General',
      icon: '🎠',
      title: 'SWIPE MENU',
      badge: 'Carousel',
      buttonLabel: '📚 All Menu',
      buttonIdSuffix: 'menu',
      commands: [swipeSpec],
    },
    {
      primarySectionKey: 'General',
      icon: '🔗',
      title: 'WHATSAPP PAIRING',
      badge: 'Pair Code',
      buttonLabel: '🔗 Pair Usage',
      buttonIdSuffix: 'pair',
      commands: [pairSpec],
    },
  ];

  // If custom Admin Panel commands exist later, group them into up to 7 additional cards (max 10 cards total)
  if (extraCustomSpecs.length > 0) {
    const chunkSize = Math.max(8, Math.ceil(extraCustomSpecs.length / 7));
    for (let i = 0; i < extraCustomSpecs.length && drafts.length < 10; i += chunkSize) {
      const slice = extraCustomSpecs.slice(i, i + chunkSize);
      drafts.push({
        primarySectionKey: 'Custom',
        icon: '📦',
        title: drafts.length === 3 ? 'CUSTOM PLUGINS' : `CUSTOM PLUGINS #${drafts.length - 2}`,
        badge: 'Custom',
        buttonLabel: '⚡ Open Custom',
        buttonIdSuffix: 'menu custom',
        commands: slice,
      });
    }
  }

  const totalCards = drafts.length;
  const rawGroups = drafts.map((draft, idx) => {
    const packed = packCommandsIntoCompactLines(
      draft.commands.map((c) => c.name),
      prefix
    );
    return { draft, cardNumber: idx + 1, packed };
  });

  // Compute uniform fixed row count across all cards so every card has identical height
  const maxLines = Math.max(4, ...rawGroups.map((g) => g.packed.length));

  return rawGroups.map(({ draft, cardNumber, packed }) => {
    const paddedLines = [...packed];
    while (paddedLines.length < maxLines) {
      if (paddedLines.length === packed.length) {
        const hintCmd = draft.commands[0]?.name || 'menu';
        paddedLines.push(
          hintCmd === 'pair'
            ? `┃ 💡 _Ex: ${prefix}pair 923001234567_`
            : `┃ 💡 _Type ${prefix}${hintCmd} to run_`
        );
      } else {
        paddedLines.push('┃ \u200B');
      }
    }

    const title = `${draft.icon} ${draft.title} (${cardNumber}/${totalCards})`;
    const subtitle = `⚡ ${draft.commands.length} Command${draft.commands.length === 1 ? '' : 's'} • ${draft.badge}`;
    const bodyText =
      `╭━━〔 ${draft.icon} *${draft.title}* 〕━━┈⊷\n` +
      `${paddedLines.join('\n')}\n` +
      `╰━━━━━━━━━━━━━━━┈⊷\n` +
      `➤ Commands: *${prefix}menu* • *${prefix}swipemenu* • *${prefix}pair*`;
    const footerText = `👑 ${ownerName} • Card ${cardNumber}/${totalCards}`;

    return {
      cardNumber,
      totalCards,
      primarySectionKey: draft.primarySectionKey,
      menuNumber: 1,
      icon: draft.icon,
      badge: draft.badge,
      title,
      subtitle,
      buttonLabel: draft.buttonLabel,
      buttonId: `${prefix}${draft.buttonIdSuffix}`,
      commands: draft.commands,
      formattedLines: paddedLines,
      bodyText,
      footerText,
    };
  });
}
