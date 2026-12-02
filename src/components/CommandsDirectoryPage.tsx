import React, { useState } from 'react';
import { ArrowLeft, Copy, Search, ShieldCheck, Terminal, X, Crown, Download, Loader2 } from 'lucide-react';
import {
  FEI_COMMANDS_CATALOG,
  FEI_MENU_SECTIONS,
  OWNER_PROFILE_IMAGE_URL,
  filterAndSearchFeiCommands,
} from '../utils/pairingPortal';
import { triggerDownloadAllCommandsZip } from '../utils/downloadCommandsZip';

interface CommandsDirectoryPageProps {
  selectedCategory: string;
  onSelectCategory: (category: string) => void;
  searchQuery: string;
  onSearchChange: (value: string) => void;
  onCopyCommand: (usage: string) => void;
  onBackToDashboard: () => void;
  onOpenAdmin: () => void;
  isAdminAuthenticated: boolean;
}

export const CommandsDirectoryPage: React.FC<CommandsDirectoryPageProps> = ({
  selectedCategory,
  onSelectCategory,
  searchQuery,
  onSearchChange,
  onCopyCommand,
  onBackToDashboard,
  onOpenAdmin,
  isAdminAuthenticated,
}) => {
  const [isDownloadingZip, setIsDownloadingZip] = useState(false);

  const handleDownloadZip = async () => {
    if (isDownloadingZip) return;
    setIsDownloadingZip(true);
    try {
      await triggerDownloadAllCommandsZip({ prefix: '.' });
    } finally {
      setIsDownloadingZip(false);
    }
  };

  const matchingCommands = filterAndSearchFeiCommands(
    FEI_COMMANDS_CATALOG,
    selectedCategory,
    searchQuery
  );

  return (
    <div id="all-commands-page" className="min-h-[100dvh] flex flex-col">
      {/* Sticky Full-Width Top Navigation Bar */}
      <header className="sticky top-0 z-30 border-b border-slate-200/80 bg-white/95 backdrop-blur-md">
        <div className="portal-container px-3 sm:px-6 h-14 sm:h-16 flex items-center justify-between gap-2 sm:gap-4">
          <button
            type="button"
            onClick={onBackToDashboard}
            className="flex items-center gap-2.5 sm:gap-3 text-left cursor-pointer group min-w-0 shrink"
          >
            <div className="vip-portrait-frame shrink-0 !rounded-xl !p-[2px]">
              <img
                id="header-owner-avatar"
                src={OWNER_PROFILE_IMAGE_URL}
                alt="MR ALI MD"
                referrerPolicy="no-referrer"
                className="h-8 w-8 sm:h-9 sm:w-9 rounded-[9px] sm:rounded-[10px] object-cover object-top block bg-slate-100"
              />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 sm:gap-2">
                <span className="text-sm sm:text-base font-extrabold tracking-tight text-slate-900 whitespace-nowrap">
                  MR ALI <span className="text-blue-700">MD</span>
                </span>
                <span className="hidden sm:inline-flex items-center gap-1 rounded-md bg-amber-50 border border-amber-200 px-1.5 py-0.5 text-[10px] font-bold text-amber-700">
                  <Crown className="w-3 h-3" />
                  VIP
                </span>
              </div>
              <p className="hidden sm:block text-[11px] text-slate-500 truncate">
                Full Command Library · {FEI_COMMANDS_CATALOG.length} Commands
              </p>
            </div>
          </button>

          <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
            <button
              type="button"
              onClick={handleDownloadZip}
              disabled={isDownloadingZip}
              className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-300 bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 px-2.5 sm:px-3.5 py-1.5 sm:py-2 text-xs font-extrabold text-slate-950 transition-colors cursor-pointer whitespace-nowrap shadow-sm"
              title="Download all bot commands from A to Z in one .ZIP file"
            >
              {isDownloadingZip ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
              ) : (
                <Download className="w-3.5 h-3.5 shrink-0" />
              )}
              <span>{isDownloadingZip ? 'Packing ZIP...' : 'Download All A–Z (.ZIP)'}</span>
            </button>

            <button
              id="back-to-pairing-btn"
              type="button"
              onClick={onBackToDashboard}
              className="inline-flex items-center gap-1.5 rounded-xl border border-blue-200 bg-blue-50/80 px-2.5 sm:px-3.5 py-1.5 sm:py-2 text-xs font-bold text-blue-800 hover:bg-blue-100/80 transition-colors cursor-pointer whitespace-nowrap"
            >
              <ArrowLeft className="w-3.5 h-3.5 shrink-0" />
              <span className="sm:hidden">Back</span>
              <span className="hidden sm:inline">Back to Pairing Portal</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Directory Container */}
      <main className="portal-container px-3 sm:px-6 py-4 sm:py-7 space-y-5 sm:space-y-6 flex-1">
        <section className="portal-surface-card anim-2d-enter rounded-2xl p-4 sm:p-7 space-y-4 sm:space-y-6">
          {/* Header & Search */}
          <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3.5 sm:gap-4 border-b border-slate-100 pb-4 sm:pb-5">
            <div className="space-y-1 min-w-0">
              <div className="flex items-start sm:items-center gap-2.5">
                <span className="h-9 w-9 rounded-xl bg-blue-50 text-blue-700 grid place-items-center shrink-0 mt-0.5 sm:mt-0">
                  <Terminal className="w-4 h-4" />
                </span>
                <div className="min-w-0">
                  <h1 className="text-lg sm:text-2xl font-extrabold tracking-tight text-slate-900 leading-snug">
                    All Bot Commands ({FEI_COMMANDS_CATALOG.length})
                  </h1>
                  <p className="text-xs text-slate-500 leading-relaxed">
                    Filter across {FEI_MENU_SECTIONS.length} modules or search by name. Tap any card to copy syntax.
                  </p>
                </div>
              </div>
            </div>

            <div className="relative w-full md:w-80 shrink-0">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="command-search-input"
                type="search"
                value={searchQuery}
                onChange={(e) => onSearchChange(e.target.value)}
                placeholder={`Search ${FEI_COMMANDS_CATALOG.length} commands...`}
                className="portal-input-clean py-2.5 pl-10 pr-9 text-base sm:text-xs font-mono"
                aria-label="Search bot commands"
              />
              {searchQuery && (
                <button
                  id="clear-command-search-btn"
                  type="button"
                  onClick={() => onSearchChange('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                  aria-label="Clear command search"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          {/* Category Section Filter Buttons (Horizontally scrollable rail on mobile, clean wrap on desktop) */}
          <div
            id="cmd-filters"
            className="flex sm:flex-wrap gap-1.5 overflow-x-auto sm:overflow-visible pb-1 sm:pb-0 no-scrollbar"
            role="group"
            aria-label="Filter commands by section"
          >
            <button
              type="button"
              data-section="All"
              onClick={() => onSelectCategory('All')}
              className={`rounded-lg px-3 py-1.5 text-xs font-bold cursor-pointer transition-all whitespace-nowrap shrink-0 tabular-nums ${
                selectedCategory === 'All'
                  ? 'bg-blue-700 text-white shadow-xs'
                  : 'bg-slate-50 text-slate-600 border border-slate-200 hover:border-blue-300 hover:text-blue-700'
              }`}
            >
              All ({FEI_COMMANDS_CATALOG.length})
            </button>
            {FEI_MENU_SECTIONS.map((sec) => {
              const active = selectedCategory === sec.key;
              const count = FEI_COMMANDS_CATALOG.filter((c) => c.sectionKey === sec.key).length;
              return (
                <button
                  key={sec.key}
                  type="button"
                  data-section={sec.key}
                  onClick={() => onSelectCategory(sec.key)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-semibold cursor-pointer transition-all whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 tabular-nums ${
                    active
                      ? 'bg-blue-700 text-white shadow-xs'
                      : 'bg-slate-50 text-slate-600 border border-slate-200 hover:border-blue-300 hover:text-blue-700'
                  }`}
                >
                  <span>{sec.icon}</span>
                  <span>{sec.key}</span>
                  <span className={`font-mono text-[11px] ${active ? 'text-blue-100' : 'text-slate-400'}`}>
                    {count}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Active Module Summary */}
          {selectedCategory !== 'All' && (
            <div className="rounded-xl bg-blue-50/70 border border-blue-200/70 px-4 py-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-xs font-bold text-slate-900">{selectedCategory} Module</p>
                <p className="text-xs text-slate-600">
                  {FEI_MENU_SECTIONS.find((s) => s.key === selectedCategory)?.description}
                </p>
              </div>
              <span className="font-mono text-xs font-bold text-blue-700 tabular-nums">
                {matchingCommands.length} command{matchingCommands.length === 1 ? '' : 's'}
              </span>
            </div>
          )}

          {/* Commands Grid (3 Columns for spacious legibility) */}
          {matchingCommands.length === 0 ? (
            <div className="rounded-2xl bg-slate-50 border border-slate-200 p-10 text-center space-y-2">
              <p className="text-sm font-bold text-slate-900">No matching commands found</p>
              <p className="text-xs text-slate-500">
                No command matched &ldquo;{searchQuery}&rdquo; in {selectedCategory}.
              </p>
              <button
                type="button"
                onClick={() => {
                  onSelectCategory('All');
                  onSearchChange('');
                }}
                className="mt-2 rounded-xl bg-blue-700 px-4 py-2 text-xs font-bold text-white hover:bg-blue-800 transition-colors cursor-pointer"
              >
                Reset filters
              </button>
            </div>
          ) : (
            <div
              id="commands-grid"
              className="portal-commands-grid"
            >
              {matchingCommands.map((item) => (
                <button
                  key={`${item.sectionKey}-${item.name}`}
                  type="button"
                  data-command={item.name}
                  onClick={() => onCopyCommand(item.usage)}
                  className="portal-cmd-card rounded-xl p-4 text-left cursor-pointer flex flex-col justify-between gap-2.5"
                >
                  <div className="space-y-1.5 w-full min-w-0">
                    <div className="flex items-start justify-between gap-2 min-w-0">
                      <code className="font-mono text-xs font-bold text-blue-700 break-words min-w-0">
                        {item.usage}
                      </code>
                      <Copy className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
                    </div>
                    <p className="text-xs text-slate-500 leading-relaxed line-clamp-2">
                      {item.description}
                    </p>
                  </div>
                  <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-[11px] text-slate-400">
                    <span>{item.sectionKey}</span>
                    <span className="font-semibold text-indigo-600">{item.badge}</span>
                  </div>
                </button>
              ))}
            </div>
          )}
        </section>
      </main>
    </div>
  );
};
