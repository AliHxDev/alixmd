import React, { useState } from 'react';
import {
  Smartphone,
  WifiOff,
  RotateCcw,
  Zap,
  Trash2,
  Search,
  RefreshCw,
  Clock,
  Activity,
  ShieldCheck,
} from 'lucide-react';

interface ConnectedSession {
  id: string;
  phoneNumber: string;
  connectionStatus: string;
  botWorkerStatus: string;
  connectedAt: number | null;
  lastActivityAt: number | null;
  processedMessagesCount: number;
  executedCommandsCount: number;
  sessionHealth: string;
  userJid: string | null;
  displayName?: string | null;
  isPrimary?: boolean;
}

interface ConnectedSessionsProps {
  sessions: ConnectedSession[];
  onRefresh: () => void;
  onReconnect: (sessionId: string) => Promise<void>;
  onRestartWorker: () => Promise<void>;
  onDisconnect: (sessionId: string) => Promise<void>;
  isLoading: boolean;
}

export const ConnectedSessions: React.FC<ConnectedSessionsProps> = ({
  sessions,
  onRefresh,
  onReconnect,
  onRestartWorker,
  onDisconnect,
  isLoading,
}) => {
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'connected' | 'disconnected'>('all');
  const [actionLoading, setActionLoading] = useState<string | null>(null);

  const filteredSessions = sessions.filter((s) => {
    const matchesSearch =
      s.phoneNumber.toLowerCase().includes(searchTerm.toLowerCase()) ||
      (s.displayName && s.displayName.toLowerCase().includes(searchTerm.toLowerCase()));

    const isConn = s.connectionStatus === 'open';
    if (statusFilter === 'connected') return matchesSearch && isConn;
    if (statusFilter === 'disconnected') return matchesSearch && !isConn;
    return matchesSearch;
  });

  const handleReconnectClick = async (sessionId: string) => {
    setActionLoading(`reconnect-${sessionId}`);
    try {
      await onReconnect(sessionId);
    } finally {
      setActionLoading(null);
    }
  };

  const handleRestartWorkerClick = async () => {
    if (confirm('Restart bot worker now? The worker will quickly re-initialize connection.')) {
      setActionLoading('restart-worker');
      try {
        await onRestartWorker();
      } finally {
        setActionLoading(null);
      }
    }
  };

  const handleDisconnectClick = async (sessionId: string) => {
    if (
      confirm(
        'Are you sure you want to disconnect this session? This will unlink WhatsApp and remove local credentials.'
      )
    ) {
      setActionLoading(`disconnect-${sessionId}`);
      try {
        await onDisconnect(sessionId);
      } finally {
        setActionLoading(null);
      }
    }
  };

  return (
    <div className="space-y-6">
      {/* Header & Controls */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl sm:text-2xl font-black text-[#09090b]">
            Connected WhatsApp Sessions
          </h2>
          <p className="text-xs font-medium text-[#52525b]">
            Real-time status of authenticated WhatsApp accounts and supervisor workers.
          </p>
        </div>

        <button
          onClick={onRefresh}
          disabled={isLoading}
          className="px-4 py-2 rounded-2xl glass-orb text-[#18181b] text-xs font-extrabold flex items-center space-x-1.5 cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 text-[#2b44b8] ${isLoading ? 'animate-spin' : ''}`} />
          <span>Refresh List</span>
        </button>
      </div>

      {/* Persistent Key & Session Protection Banner */}
      <div className="liquid-glass-box rounded-2xl p-4 flex items-center space-x-3.5 text-xs">
        <div className="w-10 h-10 rounded-full glass-orb glass-orb-green flex items-center justify-center shrink-0">
          <ShieldCheck className="w-5 h-5 text-white" />
        </div>
        <div>
          <span className="font-black text-[#09090b] block">Persistent Session Vault Active</span>
          <span className="text-[#52525b] font-medium text-[11px] leading-relaxed">
            All Baileys cryptographic keypairs, pre-keys, and credentials are automatically mirrored
            to SQLite and disk backups. Bot updates, restarts, and redeployments will never lose
            paired WhatsApp numbers.
          </span>
        </div>
      </div>

      {/* Search and Filters Bar */}
      <div className="liquid-glass-box rounded-2xl p-4 flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between">
        <div className="relative flex-1">
          <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-[#71717a]">
            <Search className="w-4 h-4" />
          </div>
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Search by WhatsApp phone number..."
            className="w-full pl-10 pr-3.5 py-2 rounded-xl clay-well text-xs font-semibold text-[#09090b] placeholder-[#71717a]"
          />
        </div>

        <div className="flex items-center space-x-1.5 shrink-0 text-xs">
          <span className="text-[#52525b] font-bold text-[11px] mr-1">Status:</span>
          {[
            { id: 'all', label: 'All' },
            { id: 'connected', label: 'Connected' },
            { id: 'disconnected', label: 'Standby' },
          ].map((item) => (
            <button
              key={item.id}
              onClick={() => setStatusFilter(item.id as any)}
              className={`px-3.5 py-1.5 rounded-xl capitalize font-extrabold transition-all cursor-pointer ${
                statusFilter === item.id
                  ? 'glass-orb glass-orb-blue'
                  : 'clay-well text-[#52525b] hover:text-[#09090b]'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      {/* Sessions List */}
      {filteredSessions.length === 0 ? (
        <div className="liquid-glass-box rounded-3xl p-12 text-center space-y-3">
          <div className="w-12 h-12 rounded-full glass-orb flex items-center justify-center mx-auto text-[#52525b]">
            <WifiOff className="w-6 h-6" />
          </div>
          <h3 className="text-base font-black text-[#09090b]">No Active Sessions Found</h3>
          <p className="text-xs font-medium text-[#52525b] max-w-sm mx-auto">
            There are currently no authenticated WhatsApp sessions matching your filter. Link an
            account via your Vercel pairing portal.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4">
          {filteredSessions.map((s) => {
            const isConn = s.connectionStatus === 'open';

            return (
              <div
                key={s.id}
                className="liquid-glass-box clay-board rounded-3xl p-5 sm:p-6 space-y-5"
              >
                {/* Top session info */}
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-center space-x-3.5">
                    <div className="w-12 h-12 rounded-full glass-orb glass-orb-blue flex items-center justify-center text-white shrink-0">
                      <Smartphone className="w-6 h-6" />
                    </div>
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-lg font-black text-[#09090b] font-mono">
                          +{s.phoneNumber}
                        </h3>
                        <span
                          className={`px-2.5 py-0.5 rounded-full text-[10px] font-mono font-extrabold ${
                            isConn ? 'glass-orb glass-orb-green' : 'glass-orb'
                          }`}
                        >
                          {isConn ? 'WhatsApp Connected' : 'Unlinked / Offline'}
                        </span>
                      </div>
                      <p className="text-xs font-semibold text-[#52525b]">
                        {s.displayName ||
                          (s.isPrimary ? 'Primary Active Account' : 'WhatsApp Companion')}
                      </p>
                    </div>
                  </div>

                  {/* Actions */}
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      onClick={() => handleReconnectClick(s.id)}
                      disabled={actionLoading !== null}
                      className="px-3.5 py-2 rounded-xl glass-orb glass-orb-blue text-xs font-extrabold flex items-center space-x-1.5 cursor-pointer disabled:opacity-50"
                      title="Reconnect WhatsApp socket"
                    >
                      <RotateCcw
                        className={`w-3.5 h-3.5 ${
                          actionLoading === `reconnect-${s.id}` ? 'animate-spin' : ''
                        }`}
                      />
                      <span>Reconnect</span>
                    </button>

                    <button
                      onClick={handleRestartWorkerClick}
                      disabled={actionLoading !== null}
                      className="px-3.5 py-2 rounded-xl glass-orb glass-orb-amber text-xs font-extrabold flex items-center space-x-1.5 cursor-pointer disabled:opacity-50"
                      title="Restart background bot worker"
                    >
                      <Zap
                        className={`w-3.5 h-3.5 ${
                          actionLoading === 'restart-worker' ? 'animate-spin' : ''
                        }`}
                      />
                      <span>Restart Worker</span>
                    </button>

                    <button
                      onClick={() => handleDisconnectClick(s.id)}
                      disabled={actionLoading !== null}
                      className="px-3.5 py-2 rounded-xl glass-orb glass-orb-red text-xs font-extrabold flex items-center space-x-1.5 cursor-pointer disabled:opacity-50"
                      title="Unlink credentials and reset session"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Unlink Session</span>
                    </button>
                  </div>
                </div>

                {/* Metrics Breakdown Grid */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2 text-xs">
                  <div className="p-3 rounded-2xl clay-well">
                    <span className="text-[#52525b] font-semibold text-[11px] block">
                      Worker Status
                    </span>
                    <span className="font-extrabold text-[#09090b] flex items-center space-x-1.5 mt-0.5">
                      <span className="w-2 h-2 rounded-full bg-[#1d755d] animate-pulse" />
                      <span className="capitalize">{s.botWorkerStatus || 'Operational'}</span>
                    </span>
                  </div>

                  <div className="p-3 rounded-2xl clay-well">
                    <span className="text-[#52525b] font-semibold text-[11px] block">
                      Session Health
                    </span>
                    <span className="font-extrabold text-[#0f4737] font-mono mt-0.5 block">
                      {s.sessionHealth || '100% (Optimal)'}
                    </span>
                  </div>

                  <div className="p-3 rounded-2xl clay-well">
                    <span className="text-[#52525b] font-semibold text-[11px] block">
                      Messages Processed
                    </span>
                    <span className="font-extrabold text-[#2b44b8] font-mono mt-0.5 block">
                      {s.processedMessagesCount}
                    </span>
                  </div>

                  <div className="p-3 rounded-2xl clay-well">
                    <span className="text-[#52525b] font-semibold text-[11px] block">
                      Commands Executed
                    </span>
                    <span className="font-extrabold text-[#4c1d95] font-mono mt-0.5 block">
                      {s.executedCommandsCount}
                    </span>
                  </div>
                </div>

                {/* Timestamps */}
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-semibold text-[#71717a] pt-1">
                  <div className="flex items-center space-x-1.5 font-mono">
                    <Clock className="w-3.5 h-3.5 text-[#2b44b8]" />
                    <span>
                      Connected:{' '}
                      {s.connectedAt ? new Date(s.connectedAt).toLocaleString() : 'N/A'}
                    </span>
                  </div>
                  <div className="flex items-center space-x-1.5 font-mono">
                    <Activity className="w-3.5 h-3.5 text-[#1d755d]" />
                    <span>
                      Last Activity:{' '}
                      {s.lastActivityAt ? new Date(s.lastActivityAt).toLocaleTimeString() : 'N/A'}
                    </span>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
