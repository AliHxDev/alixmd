import React, { useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Copy,
  ExternalLink,
  MessageSquare,
  ShieldCheck,
  Terminal,
  Sparkles,
  CheckCircle2,
} from 'lucide-react';
import { FEI_MENU_SECTIONS, FEI_COMMANDS_CATALOG } from '../bot/commandCatalog';
import { OWNER_PROFILE_IMAGE_URL } from '../utils/pairingPortal';

interface WhatsAppMenuCarouselProps {
  onCopyCommand: (usage: string) => void;
  onOpenCommandsPage: (sectionKey: string) => void;
}

export const WhatsAppMenuCarousel: React.FC<WhatsAppMenuCarouselProps> = ({
  onCopyCommand,
  onOpenCommandsPage,
}) => {
  const [activeCardIndex, setActiveCardIndex] = useState(0);
  const [openedSectionKey, setOpenedSectionKey] = useState<string | null>(null);

  // Group commands into 14 uniform WhatsApp bot menu cards (fixed 6 commands per card preview so card height never jumps!)
  const totalCards = FEI_MENU_SECTIONS.length;
  const menuCards = FEI_MENU_SECTIONS.map((sec, idx) => {
    const commandsInSec = FEI_COMMANDS_CATALOG.filter((c) => c.sectionKey === sec.key);
    return {
      index: idx + 1,
      total: totalCards,
      sectionKey: sec.key,
      icon: sec.icon,
      title: `${sec.icon} ${sec.key.toUpperCase()} (${idx + 1}/${totalCards})`,
      badge: sec.badge,
      description: sec.description,
      commands: commandsInSec.slice(0, 6), // uniform 6 commands (3 rows x 2 cols) per card preview
      allCommands: commandsInSec, // full section commands for expanded submenu
    };
  });

  const currentCard = menuCards[activeCardIndex] || menuCards[0];
  const openedSectionCard = openedSectionKey
    ? menuCards.find((c) => c.sectionKey === openedSectionKey) || null
    : null;

  const handlePrev = () => {
    setActiveCardIndex((prev) => (prev > 0 ? prev - 1 : menuCards.length - 1));
  };

  const handleNext = () => {
    setActiveCardIndex((prev) => (prev < menuCards.length - 1 ? prev + 1 : 0));
  };

  const handleOpenCardSection = (sectionKey: string) => {
    setOpenedSectionKey(sectionKey);
  };

  return (
    <div
      id="whatsapp-menu-carousel-widget"
      className="portal-surface-card anim-2d-enter scroll-mt-24 rounded-2xl sm:rounded-3xl p-4 sm:p-6 lg:p-7 text-slate-900 relative overflow-hidden"
    >
      {/* Subtle emerald corner tint for light surface */}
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
            Swipe left/right or click any card&apos;s Open button to view its full section menu below.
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

      {/* WhatsApp Message Bubble Container (Authentic dark WhatsApp chat preview) */}
      <div className="relative z-10 rounded-2xl border border-emerald-500/35 bg-[#0b141a] text-slate-100 p-3 sm:p-5 shadow-lg space-y-4">
        {/* Top Banner Image (Cyberpunk / Owner Suit Portrait matching video) */}
        <div className="relative rounded-xl overflow-hidden border border-emerald-500/40 bg-slate-900 aspect-[16/7] sm:aspect-[21/8]">
          <img
            src={OWNER_PROFILE_IMAGE_URL}
            alt="MR ALI MD Bot Banner"
            referrerPolicy="no-referrer"
            className="w-full h-full object-cover object-top filter brightness-95 contrast-105"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-[#0b141a] via-transparent to-transparent opacity-90" />
          <div className="absolute bottom-2.5 left-3 right-3 flex items-center justify-between text-xs font-bold text-white">
            <span className="bg-emerald-600/90 backdrop-blur-md px-2.5 py-1 rounded-md border border-emerald-400/40 shadow-md">
              {currentCard.title}
            </span>
            <span className="font-mono text-[11px] text-emerald-300 bg-slate-900/80 px-2 py-0.5 rounded border border-slate-700">
              {currentCard.badge}
            </span>
          </div>
        </div>

        {/* Command Bullet List (Uniform 6-item 3x2 grid — fixed height across all 14 cards) */}
        <div className="space-y-1.5 pt-1">
          <div className="flex items-center justify-between gap-2 mb-2">
            <p className="text-[11px] font-bold uppercase tracking-wider text-emerald-400">
              📋 Featured in {currentCard.sectionKey} ({currentCard.commands.length} of {currentCard.allCommands.length})
            </p>
            <span className="text-[10px] font-mono text-slate-400">
              Tap Open for all {currentCard.allCommands.length}
            </span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 min-h-[196px]">
            {currentCard.commands.map((cmd) => (
              <button
                key={cmd.name}
                type="button"
                onClick={() => onCopyCommand(cmd.usage)}
                className="group h-[58px] rounded-xl bg-[#111b21] hover:bg-emerald-950/40 border border-slate-800 hover:border-emerald-500/50 px-3 py-2 text-left transition-all cursor-pointer flex items-center justify-between gap-2"
              >
                <div className="min-w-0">
                  <code className="font-mono text-xs font-bold text-emerald-300 group-hover:text-emerald-200 block truncate">
                    ❖ {cmd.usage}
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
          <span className="text-emerald-400 font-bold">🔥 MR ALI MD | Card {currentCard.index}/{currentCard.total}</span>
          <span>WhatsApp Multi-Device</span>
        </div>

        {/* Interactive WhatsApp Action Buttons (Bottom of Card Bubble) */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
          <button
            type="button"
            onClick={() => handleOpenCardSection(currentCard.sectionKey)}
            className="rounded-xl bg-[#172630] hover:bg-emerald-600/20 border border-emerald-500/40 text-emerald-400 font-extrabold px-3.5 py-2.5 text-xs inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer shadow-md"
          >
            <span>↩️ ⚡ Open {currentCard.sectionKey.toUpperCase()}</span>
          </button>

          <a
            href="https://whatsapp.com"
            target="_blank"
            rel="noopener noreferrer"
            className="rounded-xl bg-[#172630] hover:bg-slate-800 border border-slate-700 text-emerald-400 font-bold px-3 py-2.5 text-xs inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
          >
            <ExternalLink className="w-3.5 h-3.5 shrink-0 text-emerald-400" />
            <span>🟢 WA Channel</span>
          </a>
        </div>
      </div>

      {/* Expanded Section Submenu Bubble (Shown directly below when a card button is clicked) */}
      {openedSectionCard && (
        <div
          id="expanded-section-menu-bubble"
          className="relative z-10 mt-4 rounded-2xl border border-emerald-500/45 bg-[#0e1b22] text-slate-100 p-4 sm:p-5 shadow-xl space-y-3.5 anim-2d-enter"
        >
          {/* Quoted reply header mimicking WhatsApp reply bubble */}
          <div className="rounded-xl bg-[#0b141a]/90 border-l-4 border-emerald-400 p-2.5 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-[11px] font-bold text-emerald-400 truncate">
                {openedSectionCard.title}
              </p>
              <p className="text-xs text-slate-300 font-semibold truncate">
                ⚡ Open {openedSectionCard.sectionKey.toUpperCase()}
              </p>
            </div>
            <span className="text-[10px] font-mono text-emerald-300 bg-emerald-950/80 px-2 py-0.5 rounded border border-emerald-500/30 shrink-0">
              {openedSectionCard.allCommands.length} Commands
            </span>
          </div>

          {/* Section Submenu Box Header */}
          <div className="rounded-xl bg-[#0b141a] border border-emerald-500/30 p-3.5 font-mono text-xs text-emerald-300 space-y-1">
            <p className="font-bold text-white">
              ╭━━━〔 {openedSectionCard.icon} {openedSectionCard.sectionKey.toUpperCase()} COMMANDS 〕━━━╮
            </p>
            <p className="text-slate-300">┃ 🤖 Bot: MR ALI MD</p>
            <p className="text-slate-300">┃ 🟢 Status: Connected (24/7 Active)</p>
            <p className="text-slate-300">┃ ⚡ Category: {openedSectionCard.sectionKey} ({openedSectionCard.allCommands.length} Cmds)</p>
            <p className="font-bold text-white">╰━━━━━━━━━━━━━━━━━━━━━━╯</p>
          </div>

          {/* Complete Commands List for this Opened Section */}
          <div className="rounded-xl bg-[#0b141a] border border-slate-800 p-3 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-extrabold text-emerald-400 uppercase tracking-wider truncate">
                {openedSectionCard.icon} {openedSectionCard.sectionKey.toUpperCase()}
              </span>
              <button
                type="button"
                onClick={() => onOpenCommandsPage(openedSectionCard.sectionKey)}
                className="text-[11px] font-bold text-emerald-300 hover:text-emerald-200 underline cursor-pointer whitespace-nowrap shrink-0"
              >
                Full Directory →
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-64 overflow-y-auto pr-1">
              {openedSectionCard.allCommands.map((cmd) => (
                <button
                  key={cmd.name}
                  type="button"
                  onClick={() => onCopyCommand(cmd.usage)}
                  className="group rounded-lg bg-[#111b21] hover:bg-emerald-950/50 border border-slate-800/90 hover:border-emerald-500/40 px-2.5 py-2 text-left transition-all cursor-pointer flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <code className="font-mono text-xs font-bold text-emerald-300 block truncate">
                      ┃ ∘ {cmd.usage}
                    </code>
                    <p className="text-[11px] text-slate-400 truncate">
                      {cmd.description}
                    </p>
                  </div>
                  <Copy className="w-3.5 h-3.5 text-slate-500 group-hover:text-emerald-400 shrink-0" />
                </button>
              ))}
            </div>
          </div>

          {/* Required Submenu Action Buttons: 📚 ALL MENU & 🟢 WA Channel */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
            <button
              type="button"
              onClick={() => {
                setOpenedSectionKey(null);
                onCopyCommand('.allmenu');
              }}
              className="rounded-xl bg-emerald-600 hover:bg-emerald-500 text-slate-950 font-extrabold px-3.5 py-2.5 text-xs inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer shadow-md"
            >
              <span>↩️ 📚 ALL MENU</span>
            </button>

            <a
              href="https://whatsapp.com"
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

      {/* Quick Category Jump Tabs */}
      <div className="relative z-10 mt-4 pt-4 border-t border-slate-200/80 flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1">
        {menuCards.map((card, idx) => (
          <button
            key={card.sectionKey}
            type="button"
            onClick={() => {
              setActiveCardIndex(idx);
              setOpenedSectionKey(card.sectionKey);
            }}
            className={`rounded-lg px-3 py-1.5 text-xs font-semibold whitespace-nowrap shrink-0 transition-all cursor-pointer ${
              activeCardIndex === idx
                ? 'bg-emerald-600 text-white font-bold shadow-sm border border-emerald-600'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200 hover:text-slate-900 border border-slate-200'
            }`}
          >
            {card.sectionKey} ({idx + 1})
          </button>
        ))}
      </div>
    </div>
  );
};
