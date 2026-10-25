import React, { useState } from 'react';
import {
  Inbox,
  Search,
  ArrowDownLeft,
  ArrowUpRight,
  Terminal,
  Trash2,
  Clock,
  User,
  RefreshCw,
  ChevronLeft,
  ChevronRight,
  Filter,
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
    if (confirm('Are you sure you want to clear stored messages from the inbox? This action cannot be undone.')) {
      await onClearInbox();
    }
  };

  return (
    <div className="space-y-6">
      {/* Top Header */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl sm:text-2xl font-extrabold text-white">
            Messages Inbox ({total})
          </h2>
          <p className="text-xs text-slate-400">
            Real incoming chats and outgoing bot messages logged from connected sessions.
          </p>
        </div>

        <div className="flex items-center space-x-2">
          <button
            onClick={onRefresh}
            disabled={isLoading}
            className="px-3 py-1.5 rounded-xl bg-slate-900 border border-slate-700 hover:border-cyan-500 text-slate-300 hover:text-cyan-400 text-xs font-semibold flex items-center space-x-1.5 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
          <button
            onClick={handleClearClick}
            disabled={messages.length === 0}
            className="px-3 py-1.5 rounded-xl bg-rose-950/40 hover:bg-rose-950 border border-rose-500/30 text-rose-300 text-xs font-semibold flex items-center space-x-1.5 cursor-pointer disabled:opacity-50"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Clear Inbox</span>
          </button>
        </div>
      </div>

      {/* Filter and Search Bar */}
      <div className="glass-panel rounded-xl p-3.5 flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between border-slate-800">
        <form onSubmit={handleSearchSubmit} className="relative flex-1">
          <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-500">
            <Search className="w-4 h-4" />
          </div>
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Search text, sender, or recipient number..."
            className="w-full pl-9 pr-14 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-cyan-400"
          />
          <button
            type="submit"
            className="absolute inset-y-1 right-1 px-2.5 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded text-[11px] font-semibold cursor-pointer"
          >
            Find
          </button>
        </form>

        <div className="flex items-center space-x-1.5 shrink-0 text-xs">
          <span className="text-slate-400 text-[11px] mr-1">Direction:</span>
          {(['all', 'in', 'out'] as const).map((dir) => (
            <button
              key={dir}
              onClick={() => handleDirectionChange(dir)}
              className={`px-3 py-1.5 rounded-lg capitalize font-medium transition-colors cursor-pointer ${
                selectedDirection === dir
                  ? 'bg-cyan-500 text-slate-950 font-bold'
                  : 'bg-slate-900/80 text-slate-400 hover:text-slate-200'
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
          <div className="glass-panel rounded-2xl p-12 text-center border-slate-800 space-y-3">
            <div className="w-12 h-12 rounded-full bg-slate-900 border border-slate-800 text-slate-500 flex items-center justify-center mx-auto">
              <Inbox className="w-6 h-6" />
            </div>
            <h3 className="text-base font-bold text-white">Inbox is Empty</h3>
            <p className="text-xs text-slate-400 max-w-sm mx-auto">
              Messages received or sent by the bot will be automatically cataloged here.
            </p>
          </div>
        ) : (
          messages.map((m) => {
            const isIncoming = m.direction === 'in';

            return (
              <div
                key={m.id}
                className="glass-panel rounded-xl p-4 border-slate-800/80 hover:border-slate-700 transition-colors space-y-2.5"
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center space-x-2">
                    <span
                      className={`inline-flex items-center space-x-1 px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                        isIncoming
                          ? 'bg-emerald-950/70 border-emerald-500/40 text-emerald-400'
                          : 'bg-blue-950/70 border-blue-500/40 text-blue-300'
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
                      <span className="inline-flex items-center space-x-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-cyan-950/70 border border-cyan-500/40 text-cyan-300">
                        <Terminal className="w-2.5 h-2.5" />
                        <span>Bot Command</span>
                      </span>
                    )}

                    <span className="text-xs font-bold text-white">
                      {m.sender_name || 'Unknown'}
                    </span>
                    <span className="text-[11px] text-slate-500 font-mono">
                      ({m.chat_name || m.remote_jid.replace('@s.whatsapp.net', '')})
                    </span>
                  </div>

                  <span className="text-[10px] text-slate-500 font-mono flex items-center space-x-1">
                    <Clock className="w-3 h-3" />
                    <span>{new Date(m.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                  </span>
                </div>

                <div className="p-3 rounded-lg bg-slate-950/70 border border-slate-800/60 text-xs text-slate-200 whitespace-pre-wrap font-mono leading-relaxed">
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
          <span className="text-xs text-slate-400">
            Page <strong className="text-white">{currentPage}</strong> of{' '}
            <strong className="text-white">{totalPages}</strong>
          </span>

          <div className="flex items-center space-x-1.5">
            <button
              onClick={() => onPageChange(currentPage - 1)}
              disabled={currentPage <= 1}
              className="p-1.5 rounded-lg bg-slate-900 border border-slate-800 text-slate-300 hover:text-white disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              onClick={() => onPageChange(currentPage + 1)}
              disabled={currentPage >= totalPages}
              className="p-1.5 rounded-lg bg-slate-900 border border-slate-800 text-slate-300 hover:text-white disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
