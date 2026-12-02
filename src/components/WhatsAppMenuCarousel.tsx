import React, { useMemo, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Copy,
  ExternalLink,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import { buildUniformSwipeMenuCards } from '../bot/swipeMenuBuilder';
import { FEI_COMMANDS_CATALOG, FEI_MENU_SECTIONS, OWNER_PROFILE_IMAGE_URL } from '../utils/pairingPortal';

interface WhatsAppMenuCarouselProps {
  onCopyCommand: (usage: string) => void;
  onOpenCommandsPage: (sectionKey: string) => void;
}

export const WhatsAppMenuCarousel: React.FC<WhatsAppMenuCarouselProps> = ({
  onCopyCommand,
  onOpenCommandsPage,
}) => {
  const [activeCardIndex, setActiveCardIndex] = useState(0);
  const [openedCardNumber, setOpenedCardNumber] = useState<number | null>(null);
  const [selectedSubGroup, setSelectedSubGroup] = useState<string>('All');
  const [sectionSearch, setSectionSearch] = useState<string>('');

  const swipeCards = useMemo(
    () =>
      buildUniformSwipeMenuCards({
        prefix: '.',
        ownerName: 'MR ALI MD',
      }),
    []
  );

  const menuCards = useMemo(
    () =>
      swipeCards.map((c) => ({
        index: c.cardNumber,
        total: c.totalCards,
        sectionKey: c.primarySectionKey,
        menuNumber: c.menuNumber,
        icon: c.icon,
        title: c.title,
        subtitle: c.subtitle,
        badge: c.badge,
        buttonLabel: c.buttonLabel,
        previewCommands: c.commands.slice(0, 6),
        allCommands: c.commands,
      })),
    [swipeCards]
  );

  const currentCard = menuCards[activeCardIndex] || menuCards[0];
  const openedSectionCard =
    openedCardNumber !== null
      ? menuCards.find((c) => c.index === openedCardNumber) || null
      : null;

  const subGroupEntries = useMemo(() => {
    if (!openedSectionCard) return [];
    const counts = new Map<string, { icon: string; count: number }>();
    for (const cmd of openedSectionCard.allCommands) {
      const label = cmd.subGroup || openedSectionCard.sectionKey;
      const existing = counts.get(label);
      if (existing) {
        existing.count += 1;
      } else {
        counts.set(label, { icon: cmd.subGroupIcon || openedSectionCard.icon, count: 1 });
      }
    }
    return Array.from(counts.entries()).map(([label, meta]) => ({
      label,
      icon: meta.icon,
      count: meta.count,
    }));
  }, [openedSectionCard]);

  const filteredOpenedCommands = useMemo(() => {
    if (!openedSectionCard) return [];
    const q = sectionSearch.trim().toLowerCase().replace(/^\.+/, '');
    return openedSectionCard.allCommands.filter((cmd) => {
      if (selectedSubGroup !== 'All' && (cmd.subGroup || openedSectionCard.sectionKey) !== selectedSubGroup) {
        return false;
      }
      if (!q) return true;
      return (
        cmd.name.toLowerCase().includes(q) ||
        cmd.description.toLowerCase().includes(q) ||
        cmd.usage.toLowerCase().includes(q) ||
        cmd.aliases.some((a) => a.toLowerCase().includes(q))
      );
    });
  }, [openedSectionCard, selectedSubGroup, sectionSearch]);

  const handlePrev = () => {
    setActiveCardIndex((prev) => (prev > 0 ? prev - 1 : menuCards.length - 1));
  };

  const handleNext = () => {
    setActiveCardIndex((prev) => (prev < menuCards.length - 1 ? prev + 1 : 0));
  };

  const handleOpenCardSection = (cardNum: number) => {
    setOpenedCardNumber(cardNum);
    setSelectedSubGroup('All');
    setSectionSearch('');
  };

  return (
    <div
      id="whatsapp-menu-carousel-widget"
      className="portal-surface-card anim-2d-enter scroll-mt-24 rounded-2xl sm:rounded-3xl p-4 sm:p-6 lg:p-7 text-slate-900 relative overflow-hidden"
    >
      <div
        className="absolute inset-0 opacity-60 pointer-events-none"
        style={{
          backgroundImage: 'radial-gradient(circle at 92% 8%, rgba(16, 185, 129, 0.09) 0%, transparent 48%)',
        }}
        aria-hidden="true"
      />

      {/* Header Info & Swipe Instruction */}
      <div className="relative z-10 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-5 border-b border-slate-200/80 pb-4">
        <div className="space-y-1.5 min-w-0">
          <div className="flex items-center gap-2 min-w-0">
            <span className="h-2.5 w-2.5 rounded-full bg-emerald-500 animate-pulse shrink-0" />
            <h3 className="text-sm sm:text-base font-extrabold tracking-tight text-slate-900 uppercase flex flex-wrap items-center gap-2">
              <span>🔥 Powered by MR ALI MD</span>
              <span className="rounded-md bg-emerald-50 text-emerald-800 font-mono text-[10px] font-bold px-2 py-0.5 border border-emerald-200">
                Interactive Bot Menu
              </span>
            </h3>
          </div>
          <p className="text-xs sm:text-[13px] text-slate-600 leading-relaxed">
            Swipe left/right across all {menuCards.length} uniform cards — covering {FEI_MENU_SECTIONS.length} categories &amp; {FEI_COMMANDS_CATALOG.length} active commands.
          </p>
        </div>

        {/* Carousel Pagination & Arrow Controls */}
        <div className="flex items-center gap-2 self-end sm:self-center shrink-0">
          <span className="font-mono text-xs font-bold text-emerald-800 tabular-nums px-2.5 py-1 rounded-lg bg-emerald-50 border border-emerald-200">
            Card {activeCardIndex + 1} / {menuCards.length}
          </span>
          <button
            type="button"
            onClick={handlePrev}
            className="p-2 rounded-xl bg-slate-100 hover:bg-emerald-600 hover:text-white hover:border-emerald-600 border border-slate-200 text-slate-800 transition-colors cursor-pointer shadow-xs"
            aria-label="Previous menu card"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={handleNext}
            className="p-2 rounded-xl bg-slate-100 hover:bg-emerald-600 hover:text-white hover:border-emerald-600 border border-slate-200 text-slate-800 transition-colors cursor-pointer shadow-xs"
            aria-label="Next menu card"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* WhatsApp Message Bubble Container */}
      <div className="relative z-10 rounded-2xl border border-emerald-500/35 bg-[#0b141a] text-slate-100 p-3 sm:p-5 shadow-lg space-y-4">
        <div className="relative rounded-xl overflow-hidden border border-emerald-500/40 bg-slate-900 aspect-[16/7] sm:aspect-[21/8]">
          <img
            src={OWNER_PROFILE_IMAGE_URL}
            alt="MR ALI MD Bot Banner"
            referrerPolicy="no-referrer"
            className="w-full h-full object-cover object-top filter brightness-95 contrast-105"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-[#0b141a] via-transparent to-transparent opacity-90" />
          <div className="absolute bottom-2.5 left-3 right-3 flex items-center justify-between text-xs font-bold text-white gap-2">
            <span className="bg-emerald-600/90 backdrop-blur-md px-2.5 py-1 rounded-md border border-emerald-400/40 shadow-md truncate">
              {currentCard.title}
            </span>
            <span className="font-mono text-[11px] text-emerald-300 bg-slate-900/80 px-2 py-0.5 rounded border border-slate-700 shrink-0">
              {currentCard.allCommands.length} Cmds
            </span>
          </div>
        </div>

        {/* Clean 2-Column Featured Preview Grid */}
        <div className="space-y-2 pt-1">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[11px] font-bold uppercase tracking-wider text-emerald-400 flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5" />
              <span>Key Commands in {currentCard.sectionKey}</span>
            </p>
            <span className="text-[10px] font-mono text-slate-400">
              +{Math.max(0, currentCard.allCommands.length - currentCard.previewCommands.length)} more inside
            </span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {currentCard.previewCommands.map((cmd) => (
              <button
                key={cmd.name}
                type="button"
                onClick={() => onCopyCommand(cmd.usage)}
                className="group rounded-xl bg-[#111b21] hover:bg-emerald-950/40 border border-slate-800 hover:border-emerald-500/50 px-3 py-2.5 text-left transition-all cursor-pointer flex items-center justify-between gap-2 min-w-0"
              >
                <div className="min-w-0">
                  <code className="font-mono text-xs font-bold text-emerald-300 group-hover:text-emerald-200 block truncate">
                    ▸ {cmd.usage}
                  </code>
                  <p className="text-[11px] text-slate-400 truncate mt-0.5">
                    {cmd.description}
                  </p>
                </div>
                <Copy className="w-3.5 h-3.5 text-slate-500 group-hover:text-emerald-400 shrink-0 transition-colors" />
              </button>
            ))}
          </div>
        </div>

        {/* Card Footer Brand / Watermark */}
        <div className="pt-2 border-t border-slate-800 flex items-center justify-between text-[11px] text-slate-400 font-mono">
          <span className="text-emerald-400 font-bold">
            🔥 MR ALI MD | Card {currentCard.index}/{currentCard.total}
          </span>
          <span>.menu {currentCard.menuNumber}</span>
        </div>

        {/* Interactive WhatsApp Action Buttons */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
          <button
            type="button"
            onClick={() => handleOpenCardSection(currentCard.index)}
            className="rounded-xl bg-[#172630] hover:bg-emerald-600/25 border border-emerald-500/45 text-emerald-300 font-extrabold px-3.5 py-2.5 text-xs inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer shadow-md"
          >
            <span>{currentCard.buttonLabel} ({currentCard.allCommands.length} Cmds)</span>
          </button>

          <a
            href="https://whatsapp.com/channel/0029Vb78kB48kyyJDcRGII1m"
            target="_blank"
            rel="noopener noreferrer"
            className="rounded-xl bg-[#172630] hover:bg-slate-800 border border-slate-700 text-emerald-400 font-bold px-3 py-2.5 text-xs inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
          >
            <ExternalLink className="w-3.5 h-3.5 shrink-0 text-emerald-400" />
            <span>🟢 WA Channel</span>
          </a>
        </div>
      </div>

      {/* Expanded Organized Full-Category Explorer */}
      {openedSectionCard && (
        <div
          id="expanded-section-menu-bubble"
          className="relative z-10 mt-4 rounded-2xl border border-emerald-500/45 bg-[#0e1b22] text-slate-100 p-4 sm:p-5 shadow-xl space-y-3.5 anim-2d-enter"
        >
          <div className="rounded-xl bg-[#0b141a]/90 border-l-4 border-emerald-400 p-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
            <div className="min-w-0">
              <p className="text-xs font-extrabold text-emerald-400 uppercase tracking-wide truncate">
                {openedSectionCard.icon} {openedSectionCard.sectionKey.toUpperCase()} — FULL CATEGORY
              </p>
              <p className="text-[11px] text-slate-300 truncate mt-0.5">
                {openedSectionCard.subtitle} • Tap any command to copy syntax
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => onOpenCommandsPage(openedSectionCard.sectionKey)}
                className="text-[11px] font-bold text-emerald-300 hover:text-emerald-200 underline cursor-pointer whitespace-nowrap"
              >
                Full Directory →
              </button>
              <button
                type="button"
                onClick={() => setOpenedCardNumber(null)}
                aria-label="Close expanded category"
                className="p-1 rounded-lg bg-slate-800/90 hover:bg-slate-700 text-slate-300 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Search & Sub-Group Filter Controls */}
          <div className="space-y-2.5">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={sectionSearch}
                onChange={(e) => setSectionSearch(e.target.value)}
                placeholder={`Search inside ${openedSectionCard.sectionKey} (${openedSectionCard.allCommands.length} commands)...`}
                aria-label={`Search ${openedSectionCard.sectionKey} commands`}
                className="w-full rounded-xl bg-[#0b141a] border border-slate-700/90 focus:border-emerald-500/70 outline-none py-2 pl-9 pr-8 text-xs font-mono text-slate-100 placeholder:text-slate-500"
              />
              {sectionSearch && (
                <button
                  type="button"
                  onClick={() => setSectionSearch('')}
                  aria-label="Clear section search"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {subGroupEntries.length > 1 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setSelectedSubGroup('All')}
                  className={`rounded-lg px-2.5 py-1 text-[11px] font-bold cursor-pointer transition-colors ${
                    selectedSubGroup === 'All'
                      ? 'bg-emerald-600 text-slate-950'
                      : 'bg-[#0b141a] text-slate-300 border border-slate-700 hover:border-emerald-500/50'
                  }`}
                >
                  All ({openedSectionCard.allCommands.length})
                </button>
                {subGroupEntries.map((sg) => (
                  <button
                    key={sg.label}
                    type="button"
                    onClick={() => setSelectedSubGroup(sg.label)}
                    className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold cursor-pointer transition-colors inline-flex items-center gap-1 ${
                      selectedSubGroup === sg.label
                        ? 'bg-emerald-600 text-slate-950 font-bold'
                        : 'bg-[#0b141a] text-slate-300 border border-slate-700 hover:border-emerald-500/50'
                    }`}
                  >
                    <span>{sg.icon}</span>
                    <span>{sg.label}</span>
                    <span className="opacity-75 tabular-nums">({sg.count})</span>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Structured Responsive Grid inside Bounded Scroll Box */}
          <div className="rounded-xl bg-[#0b141a] border border-slate-800 p-3 space-y-2.5">
            <div className="flex items-center justify-between text-[11px] text-slate-400 font-mono">
              <span>
                Showing {filteredOpenedCommands.length} of {openedSectionCard.allCommands.length} commands
              </span>
              <span>Click card to copy</span>
            </div>

            {filteredOpenedCommands.length === 0 ? (
              <div className="py-6 text-center text-xs text-slate-400">
                No command matched &ldquo;{sectionSearch}&rdquo;.
              </div>
            ) : (
              <div className="max-h-[400px] overflow-y-auto pr-1 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                {filteredOpenedCommands.map((cmd) => (
                  <button
                    key={cmd.name}
                    type="button"
                    onClick={() => onCopyCommand(cmd.usage)}
                    className="group rounded-xl bg-[#111b21] hover:bg-emerald-950/50 border border-slate-800/90 hover:border-emerald-500/45 p-2.5 text-left transition-all cursor-pointer flex flex-col justify-between gap-1.5 min-w-0"
                  >
                    <div className="flex items-start justify-between gap-1.5 min-w-0">
                      <code className="font-mono text-[11px] font-bold text-emerald-300 break-words min-w-0">
                        {cmd.usage}
                      </code>
                      <Copy className="w-3 h-3 text-slate-500 group-hover:text-emerald-400 shrink-0 mt-0.5" />
                    </div>
                    <p className="text-[11px] text-slate-400 line-clamp-2 leading-snug">
                      {cmd.description}
                    </p>
                    <div className="flex items-center justify-between text-[10px] pt-1 border-t border-slate-800/70 text-slate-500">
                      <span className="truncate">{cmd.subGroup || openedSectionCard.sectionKey}</span>
                      {cmd.featured && (
                        <span className="text-amber-400 font-bold shrink-0">⭐ Key</span>
                      )}
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
            <button
              type="button"
              onClick={() => {
                setOpenedCardNumber(null);
                onCopyCommand('.menu');
              }}
              className="rounded-xl bg-emerald-600 hover:bg-emerald-500 text-slate-950 font-extrabold px-3.5 py-2.5 text-xs inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer shadow-md"
            >
              <span>↩️ 📚 ALL MENU</span>
            </button>

            <a
              href="https://whatsapp.com/channel/0029Vb78kB48kyyJDcRGII1m"
              target="_blank"
              rel="noopener noreferrer"
              className="rounded-xl bg-[#111b21] hover:bg-slate-800 border border-emerald-500/40 text-emerald-400 font-bold px-3.5 py-2.5 text-xs inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
            >
              <ExternalLink className="w-3.5 h-3.5 shrink-0 text-emerald-400" />
              <span>🟢 WA Channel</span>
            </a>
          </div>
        </div>
      )}

      {/* Quick Card Jump Tabs */}
      <div className="relative z-10 mt-4 pt-4 border-t border-slate-200/80 flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1">
        {menuCards.map((card, idx) => (
          <button
            key={`${card.sectionKey}-${card.index}`}
            type="button"
            onClick={() => {
              setActiveCardIndex(idx);
              handleOpenCardSection(card.index);
            }}
            className={`rounded-lg px-3 py-1.5 text-xs font-semibold whitespace-nowrap shrink-0 transition-all cursor-pointer ${
              activeCardIndex === idx
                ? 'bg-emerald-600 text-white font-bold shadow-sm border border-emerald-600'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200 hover:text-slate-900 border border-slate-200'
            }`}
          >
            {card.title}
          </button>
        ))}
      </div>
    </div>
  );
};
