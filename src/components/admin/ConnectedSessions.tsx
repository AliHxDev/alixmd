import React, { useState } from 'react';
import {
  Smartphone,
  Wifi,
  WifiOff,
  RotateCcw,
  Zap,
  Trash2,
  Search,
  RefreshCw,
  Clock,
  Activity,
  CheckCircle2,
  AlertCircle,
  HelpCircle,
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
          <h2 className="text-xl sm:text-2xl font-extrabold text-white">
            Connected WhatsApp Sessions
          </h2>
          <p className="text-xs text-slate-400">
            Real-time status of authenticated WhatsApp accounts and supervisor workers.
          </p>
        </div>

        <button
          onClick={onRefresh}
          disabled={isLoading}
          className="px-3.5 py-2 rounded-xl bg-slate-900 border border-slate-700 hover:border-cyan-500 text-slate-300 hover:text-cyan-400 text-xs font-semibold flex items-center space-x-1.5 transition-all cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
          <span>Refresh List</span>
        </button>
      </div>

      {/* Persistent Key & Session Protection Banner */}
      <div className="p-3.5 rounded-xl bg-emerald-950/40 border border-emerald-500/30 flex items-center space-x-3 text-xs text-emerald-300">
        <ShieldCheck className="w-5 h-5 text-emerald-400 shrink-0" />
        <div>
          <span className="font-bold text-white block">Persistent Session Vault Active</span>
          <span className="text-emerald-400/90 text-[11px]">
            All Baileys cryptographic keypairs, pre-keys, and credentials are automatically mirrored to SQLite and disk backups. Bot updates, restarts, and redeployments will never lose paired WhatsApp numbers.
          </span>
        </div>
      </div>

      {/* Search and Filters Bar */}
      <div className="glass-panel rounded-xl p-3.5 flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between border-slate-800">
        <div className="relative flex-1">
          <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-500">
            <Search className="w-4 h-4" />
          </div>
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Search by WhatsApp phone number..."
            className="w-full pl-9 pr-3 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-cyan-400"
          />
        </div>

        <div className="flex items-center space-x-1.5 shrink-0 text-xs">
          <span className="text-slate-400 text-[11px] mr-1">Status:</span>
          {[
            { id: 'all', label: 'All' },
            { id: 'connected', label: 'Connected' },
            { id: 'disconnected', label: 'Standby' },
          ].map((item) => (
            <button
              key={item.id}
              onClick={() => setStatusFilter(item.id as any)}
              className={`px-3 py-1.5 rounded-lg capitalize font-medium transition-colors cursor-pointer ${
                statusFilter === item.id
                  ? 'bg-cyan-500 text-slate-950 font-bold'
                  : 'bg-slate-900/80 text-slate-400 hover:text-slate-200'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      {/* Sessions List */}
      {filteredSessions.length === 0 ? (
        <div className="glass-panel rounded-2xl p-12 text-center border-slate-800 space-y-3">
          <div className="w-12 h-12 rounded-full bg-slate-900 border border-slate-800 text-slate-500 flex items-center justify-center mx-auto">
            <WifiOff className="w-6 h-6" />
          </div>
          <h3 className="text-base font-bold text-white">No Active Sessions Found</h3>
          <p className="text-xs text-slate-400 max-w-sm mx-auto">
            There are currently no authenticated WhatsApp sessions matching your filter. Link an account via your Vercel pairing portal.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4">
          {filteredSessions.map((s) => {
            const isConn = s.connectionStatus === 'open';

            return (
              <div
                key={s.id}
                className="glass-panel-glow rounded-2xl p-5 sm:p-6 border-slate-800 hover:border-cyan-500/40 transition-all space-y-5"
              >
                {/* Top session info */}
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-center space-x-3.5">
                    <div className="w-11 h-11 rounded-xl bg-gradient-to-tr from-cyan-600 to-blue-600 flex items-center justify-center text-white shadow-lg shadow-cyan-500/20 border border-cyan-400/40">
                      <Smartphone className="w-6 h-6" />
                    </div>
                    <div>
                      <div className="flex items-center space-x-2">
                        <h3 className="text-lg font-extrabold text-white font-mono">
                          +{s.phoneNumber}
                        </h3>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                            isConn
                              ? 'bg-emerald-950/80 border-emerald-500/50 text-emerald-400'
                              : 'bg-slate-900 border-slate-700 text-slate-400'
                          }`}
                        >
                          {isConn ? 'WhatsApp Connected' : 'Unlinked / Offline'}
                        </span>
                      </div>
                      <p className="text-xs text-slate-400">
                        {s.displayName || (s.isPrimary ? 'Primary Active Account' : 'WhatsApp Companion')}
                      </p>
                    </div>
                  </div>

                  {/* Actions */}
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => handleReconnectClick(s.id)}
                      disabled={actionLoading !== null}
                      className="px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 hover:border-cyan-500 text-slate-300 hover:text-cyan-400 text-xs font-semibold flex items-center space-x-1 transition-all cursor-pointer disabled:opacity-50"
                      title="Reconnect WhatsApp socket"
                    >
                      <RotateCcw className={`w-3.5 h-3.5 ${actionLoading === `reconnect-${s.id}` ? 'animate-spin' : ''}`} />
                      <span>Reconnect</span>
                    </button>

                    <button
                      onClick={handleRestartWorkerClick}
                      disabled={actionLoading !== null}
                      className="px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 hover:border-amber-500 text-slate-300 hover:text-amber-400 text-xs font-semibold flex items-center space-x-1 transition-all cursor-pointer disabled:opacity-50"
                      title="Restart background bot worker"
                    >
                      <Zap className={`w-3.5 h-3.5 ${actionLoading === 'restart-worker' ? 'animate-spin' : ''}`} />
                      <span>Restart Worker</span>
                    </button>

                    <button
                      onClick={() => handleDisconnectClick(s.id)}
                      disabled={actionLoading !== null}
                      className="px-3 py-1.5 rounded-xl bg-rose-950/40 hover:bg-rose-950 border border-rose-500/30 hover:border-rose-500 text-rose-300 text-xs font-semibold flex items-center space-x-1 transition-all cursor-pointer disabled:opacity-50"
                      title="Unlink credentials and reset session"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Unlink Session</span>
                    </button>
                  </div>
                </div>

                {/* Metrics Breakdown Grid */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-4 border-t border-slate-800/80 text-xs">
                  <div className="p-3 rounded-xl bg-slate-950/60 border border-slate-800/60">
                    <span className="text-slate-400 text-[11px] block">Worker Status</span>
                    <span className="font-bold text-white flex items-center space-x-1 mt-0.5">
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                      <span className="capitalize">{s.botWorkerStatus || 'Operational'}</span>
                    </span>
                  </div>

                  <div className="p-3 rounded-xl bg-slate-950/60 border border-slate-800/60">
                    <span className="text-slate-400 text-[11px] block">Session Health</span>
                    <span className="font-bold text-emerald-400 mt-0.5 block">
                      {s.sessionHealth || '100% (Optimal)'}
                    </span>
                  </div>

                  <div className="p-3 rounded-xl bg-slate-950/60 border border-slate-800/60">
                    <span className="text-slate-400 text-[11px] block">Messages Processed</span>
                    <span className="font-bold text-cyan-300 font-mono mt-0.5 block">
                      {s.processedMessagesCount}
                    </span>
                  </div>

                  <div className="p-3 rounded-xl bg-slate-950/60 border border-slate-800/60">
                    <span className="text-slate-400 text-[11px] block">Commands Executed</span>
                    <span className="font-bold text-indigo-300 font-mono mt-0.5 block">
                      {s.executedCommandsCount}
                    </span>
                  </div>
                </div>

                {/* Timestamps */}
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 pt-1">
                  <div className="flex items-center space-x-1">
                    <Clock className="w-3 h-3" />
                    <span>
                      Connected:{' '}
                      {s.connectedAt ? new Date(s.connectedAt).toLocaleString() : 'N/A'}
                    </span>
                  </div>
                  <div className="flex items-center space-x-1">
                    <Activity className="w-3 h-3" />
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
