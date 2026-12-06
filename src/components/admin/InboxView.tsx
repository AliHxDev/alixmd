import React, { useState } from 'react';
import {
  Inbox,
  Search,
  ArrowDownLeft,
  ArrowUpRight,
  Terminal,
  Trash2,
  Clock,
  RefreshCw,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react';
import type { InboxMessage } from '../../types.ts';

interface InboxViewProps {
  messages: InboxMessage[];
  total: number;
  currentPage: number;
  pageSize: number;
  onPageChange: (page: number) => void;
  onSearchChange: (search: string) => void;
  onDirectionFilter: (direction?: string) => void;
  onClearInbox: () => Promise<void>;
  onRefresh: () => void;
  isLoading: boolean;
}

export const InboxView: React.FC<InboxViewProps> = ({
  messages,
  total,
  currentPage,
  pageSize,
  onPageChange,
  onSearchChange,
  onDirectionFilter,
  onClearInbox,
  onRefresh,
  isLoading,
}) => {
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedDirection, setSelectedDirection] = useState<'all' | 'in' | 'out'>('all');

  const totalPages = Math.ceil(total / pageSize) || 1;

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSearchChange(searchTerm);
  };

  const handleDirectionChange = (dir: 'all' | 'in' | 'out') => {
    setSelectedDirection(dir);
    onDirectionFilter(dir === 'all' ? undefined : dir);
  };

  const handleClearClick = async () => {
    if (
      confirm(
        'Are you sure you want to clear stored messages from the inbox? This action cannot be undone.'
      )
    ) {
      await onClearInbox();
    }
  };

  return (
    <div className="space-y-5">
      {/* Top Header */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-extrabold text-slate-950 tracking-tight">
            Messages Inbox{' '}
            <span className="font-mono text-blue-700 tabular-nums">({total})</span>
          </h2>
          <p className="text-xs font-medium text-slate-600 mt-0.5">
            Real incoming chats and outgoing bot messages logged from connected sessions.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onRefresh}
            disabled={isLoading}
            className="exec-util-btn px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-blue-600 ${isLoading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
          <button
            type="button"
            onClick={handleClearClick}
            disabled={messages.length === 0}
            className="px-3.5 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200/80 text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50 transition-colors"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Clear Inbox</span>
          </button>
        </div>
      </div>

      {/* Filter and Search Bar */}
      <div className="exec-glass rounded-2xl p-4 flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between">
        <form onSubmit={handleSearchSubmit} className="relative flex-1">
          <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none z-10 text-slate-400">
            <Search className="w-4 h-4" />
          </div>
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Search text, sender, or recipient number..."
            className="exec-input w-full pl-10 pr-20 py-2.5 rounded-xl text-xs font-semibold"
          />
          <button
            type="submit"
            className="exec-sapphire-btn absolute inset-y-1.5 right-1.5 px-3.5 rounded-lg text-[11px] font-bold cursor-pointer"
          >
            Find
          </button>
        </form>

        <div className="grid grid-cols-3 sm:flex items-center gap-1 bg-slate-100/90 p-1 rounded-xl border border-slate-200/80 shrink-0 text-xs">
          {(['all', 'in', 'out'] as const).map((dir) => (
            <button
              key={dir}
              type="button"
              onClick={() => handleDirectionChange(dir)}
              className={`px-3 py-1.5 rounded-lg font-bold transition-colors cursor-pointer text-center ${
                selectedDirection === dir
                  ? 'bg-slate-900 text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-950'
              }`}
            >
              {dir === 'all' ? 'All' : dir === 'in' ? 'Incoming' : 'Outgoing'}
            </button>
          ))}
        </div>
      </div>

      {/* Messages List */}
      <div className="space-y-3">
        {messages.length === 0 ? (
          <div className="exec-glass rounded-3xl p-12 text-center space-y-3">
            <div className="w-12 h-12 rounded-2xl bg-slate-100 border border-slate-200 flex items-center justify-center mx-auto text-slate-500">
              <Inbox className="w-6 h-6" />
            </div>
            <h3 className="text-base font-extrabold text-slate-950">Inbox is Empty</h3>
            <p className="text-xs font-medium text-slate-600 max-w-sm mx-auto">
              Messages received or sent by the bot will be automatically cataloged here.
            </p>
          </div>
        ) : (
          messages.map((m) => {
            const isIncoming = m.direction === 'in';

            return (
              <div
                key={m.id}
                className="exec-glass rounded-2xl p-4 space-y-2.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold border ${
                        isIncoming
                          ? 'bg-emerald-50 text-emerald-700 border-emerald-200/80'
                          : 'bg-blue-50 text-blue-700 border-blue-200/80'
                      }`}
                    >
                      {isIncoming ? (
                        <>
                          <ArrowDownLeft className="w-3 h-3" />
                          <span>Incoming</span>
                        </>
                      ) : (
                        <>
                          <ArrowUpRight className="w-3 h-3" />
                          <span>Outgoing</span>
                        </>
                      )}
                    </span>

                    {m.is_command === 1 && (
                      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-indigo-50 text-indigo-700 border border-indigo-200/80">
                        <Terminal className="w-2.5 h-2.5" />
                        <span>Bot Command</span>
                      </span>
                    )}

                    <span className="text-xs font-extrabold text-slate-950">
                      {m.sender_name || 'Unknown'}
                    </span>
                    <span className="text-[11px] text-slate-500 font-mono font-semibold">
                      ({m.chat_name || m.remote_jid.replace('@s.whatsapp.net', '')})
                    </span>
                  </div>

                  <span className="text-[11px] text-slate-500 font-mono font-semibold flex items-center gap-1 tabular-nums">
                    <Clock className="w-3 h-3 text-blue-600" />
                    <span>
                      {new Date(m.timestamp).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                  </span>
                </div>

                <div className="p-3 sm:p-3.5 rounded-xl bg-slate-50/90 border border-slate-200/75 text-xs text-slate-800 whitespace-pre-wrap break-words font-mono leading-relaxed overflow-hidden">
                  {m.text}
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Pagination Controls */}
      {totalPages > 1 && (
        <div className="flex items-center justify-between pt-2">
          <span className="text-xs font-semibold text-slate-600 tabular-nums">
            Page <strong className="text-slate-950 font-mono">{currentPage}</strong> of{' '}
            <strong className="text-slate-950 font-mono">{totalPages}</strong>
          </span>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => onPageChange(currentPage - 1)}
              disabled={currentPage <= 1}
              className="exec-util-btn w-9 h-9 rounded-xl flex items-center justify-center disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => onPageChange(currentPage + 1)}
              disabled={currentPage >= totalPages}
              className="exec-util-btn w-9 h-9 rounded-xl flex items-center justify-center disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
