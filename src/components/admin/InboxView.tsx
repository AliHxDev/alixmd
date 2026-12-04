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
    <div className="space-y-6">
      {/* Top Header */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl sm:text-2xl font-black text-[#09090b]">
            Messages Inbox ({total})
          </h2>
          <p className="text-xs font-medium text-[#52525b]">
            Real incoming chats and outgoing bot messages logged from connected sessions.
          </p>
        </div>

        <div className="flex items-center space-x-2">
          <button
            onClick={onRefresh}
            disabled={isLoading}
            className="px-3.5 py-2 rounded-2xl glass-orb text-[#18181b] text-xs font-extrabold flex items-center space-x-1.5 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-[#2b44b8] ${isLoading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
          <button
            onClick={handleClearClick}
            disabled={messages.length === 0}
            className="px-3.5 py-2 rounded-2xl glass-orb glass-orb-red text-xs font-extrabold flex items-center space-x-1.5 cursor-pointer disabled:opacity-50"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Clear Inbox</span>
          </button>
        </div>
      </div>

      {/* Filter and Search Bar */}
      <div className="liquid-glass-box rounded-2xl p-4 flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between">
        <form onSubmit={handleSearchSubmit} className="relative flex-1">
          <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-[#71717a]">
            <Search className="w-4 h-4" />
          </div>
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Search text, sender, or recipient number..."
            className="w-full pl-10 pr-16 py-2 rounded-xl clay-well text-xs font-semibold text-[#09090b] placeholder-[#71717a]"
          />
          <button
            type="submit"
            className="absolute inset-y-1 right-1.5 px-3 glass-orb glass-orb-blue rounded-lg text-[11px] font-extrabold cursor-pointer"
          >
            Find
          </button>
        </form>

        <div className="flex items-center space-x-1.5 shrink-0 text-xs">
          <span className="text-[#52525b] font-bold text-[11px] mr-1">Direction:</span>
          {(['all', 'in', 'out'] as const).map((dir) => (
            <button
              key={dir}
              onClick={() => handleDirectionChange(dir)}
              className={`px-3.5 py-1.5 rounded-xl capitalize font-extrabold transition-all cursor-pointer ${
                selectedDirection === dir
                  ? 'glass-orb glass-orb-blue'
                  : 'clay-well text-[#52525b] hover:text-[#09090b]'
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
          <div className="liquid-glass-box rounded-3xl p-12 text-center space-y-3">
            <div className="w-12 h-12 rounded-full glass-orb flex items-center justify-center mx-auto text-[#52525b]">
              <Inbox className="w-6 h-6" />
            </div>
            <h3 className="text-base font-black text-[#09090b]">Inbox is Empty</h3>
            <p className="text-xs font-medium text-[#52525b] max-w-sm mx-auto">
              Messages received or sent by the bot will be automatically cataloged here.
            </p>
          </div>
        ) : (
          messages.map((m) => {
            const isIncoming = m.direction === 'in';

            return (
              <div
                key={m.id}
                className="liquid-glass-box rounded-2xl p-4 space-y-2.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`inline-flex items-center space-x-1 px-2.5 py-0.5 rounded-full text-[10px] font-extrabold ${
                        isIncoming ? 'glass-orb glass-orb-green' : 'glass-orb glass-orb-blue'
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
                      <span className="inline-flex items-center space-x-1 px-2.5 py-0.5 rounded-full text-[10px] font-extrabold glass-orb glass-orb-purple">
                        <Terminal className="w-2.5 h-2.5" />
                        <span>Bot Command</span>
                      </span>
                    )}

                    <span className="text-xs font-black text-[#09090b]">
                      {m.sender_name || 'Unknown'}
                    </span>
                    <span className="text-[11px] text-[#71717a] font-mono font-bold">
                      ({m.chat_name || m.remote_jid.replace('@s.whatsapp.net', '')})
                    </span>
                  </div>

                  <span className="text-[10px] text-[#71717a] font-mono font-bold flex items-center space-x-1">
                    <Clock className="w-3 h-3 text-[#2b44b8]" />
                    <span>
                      {new Date(m.timestamp).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                  </span>
                </div>

                <div className="p-3.5 rounded-xl clay-well text-xs text-[#09090b] whitespace-pre-wrap font-mono leading-relaxed">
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
          <span className="text-xs font-semibold text-[#52525b]">
            Page <strong className="text-[#09090b] font-mono">{currentPage}</strong> of{' '}
            <strong className="text-[#09090b] font-mono">{totalPages}</strong>
          </span>

          <div className="flex items-center space-x-1.5">
            <button
              onClick={() => onPageChange(currentPage - 1)}
              disabled={currentPage <= 1}
              className="w-9 h-9 rounded-full glass-orb text-[#18181b] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              onClick={() => onPageChange(currentPage + 1)}
              disabled={currentPage >= totalPages}
              className="w-9 h-9 rounded-full glass-orb text-[#18181b] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
