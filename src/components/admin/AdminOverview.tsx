import React from 'react';
import {
  Activity,
  Cpu,
  MessageSquare,
  Terminal,
  Clock,
  Shield,
  Wifi,
  WifiOff,
  Zap,
  Server,
  ArrowUpRight,
  Download,
  Loader2,
} from 'lucide-react';
import type { AdminOverviewData } from '../../types.ts';
import { formatUptime } from '../../utils/format.ts';

interface AdminOverviewProps {
  data: AdminOverviewData | null;
  onNavigateTab: (tab: string) => void;
  onQuickRestart: () => void;
  onDownloadAllCommandsZip?: () => void;
  isDownloadingCommandsZip?: boolean;
}

export const AdminOverview: React.FC<AdminOverviewProps> = ({
  data,
  onNavigateTab,
  onQuickRestart,
  onDownloadAllCommandsZip,
  isDownloadingCommandsZip = false,
}) => {
  const isConnected = data?.bot.connected ?? false;
  const connectionState = data?.bot.connectionState ?? 'idle';

  return (
    <div className="space-y-6">
      {/* Top Banner / Hero Card */}
      <div className="glass-panel-glow rounded-2xl p-6 sm:p-7 border-cyan-500/30 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div className="space-y-1.5">
          <div className="flex items-center space-x-2">
            <span className="text-xs font-bold uppercase tracking-wider text-cyan-400">
              Bot Engine Status
            </span>
            <span
              className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                isConnected
                  ? 'bg-emerald-950/70 border-emerald-500/40 text-emerald-400'
                  : connectionState === 'pairing' || connectionState === 'connecting'
                  ? 'bg-amber-950/70 border-amber-500/40 text-amber-300 animate-pulse'
                  : 'bg-slate-900 border-cyan-500/30 text-cyan-300'
              }`}
            >
              {isConnected
                ? 'ONLINE & ACTIVE'
                : connectionState === 'pairing'
                ? 'AWAITING PAIRING'
                : connectionState === 'connecting'
                ? 'CONNECTING'
                : 'STANDBY / READY'}
            </span>
          </div>

          <h2 className="text-xl sm:text-2xl font-extrabold text-white">
            ALI-MD Super Administrator Control
          </h2>
          <p className="text-xs text-slate-400 max-w-xl">
            Live real-time Baileys v7 instance linked to{' '}
            <strong className="text-cyan-300 font-mono">
              +923402748529
            </strong>
            .
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-stretch sm:self-auto">
          {onDownloadAllCommandsZip && (
            <button
              onClick={onDownloadAllCommandsZip}
              disabled={isDownloadingCommandsZip}
              className="flex-1 sm:flex-none px-3.5 py-2 rounded-xl text-xs font-bold bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 text-slate-950 transition-all flex items-center justify-center space-x-1.5 shadow-md shadow-emerald-500/20 cursor-pointer"
              title="Download all bot commands (A to Z) in one .ZIP file"
            >
              {isDownloadingCommandsZip ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Download className="w-3.5 h-3.5" />
              )}
              <span>{isDownloadingCommandsZip ? 'Preparing ZIP...' : 'Download All Commands (.ZIP)'}</span>
            </button>
          )}
          <button
            onClick={() => onNavigateTab('send')}
            className="flex-1 sm:flex-none px-3.5 py-2 rounded-xl text-xs font-bold bg-cyan-500 hover:bg-cyan-400 text-slate-950 transition-all flex items-center justify-center space-x-1.5 shadow-md shadow-cyan-500/20 cursor-pointer"
          >
            <MessageSquare className="w-3.5 h-3.5" />
            <span>Send Message</span>
          </button>
          <button
            onClick={onQuickRestart}
            className="flex-1 sm:flex-none px-3.5 py-2 rounded-xl text-xs font-bold bg-slate-900 hover:bg-slate-800 text-slate-300 border border-slate-700 hover:border-cyan-500 transition-all flex items-center justify-center space-x-1.5 cursor-pointer"
          >
            <Zap className="w-3.5 h-3.5 text-amber-400" />
            <span>Restart Worker</span>
          </button>
        </div>
      </div>

      {/* Metric Cards Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {/* Card 1: Connection */}
        <div className="glass-panel rounded-xl p-4 space-y-2 border-slate-800 hover:border-cyan-500/40 transition-colors">
          <div className="flex items-center justify-between text-slate-400 text-xs">
            <span>WhatsApp Connection</span>
            {isConnected ? (
              <Wifi className="w-4 h-4 text-emerald-400" />
            ) : (
              <span className="w-2.5 h-2.5 rounded-full bg-cyan-400 animate-pulse" />
            )}
          </div>
          <div className="text-xl font-extrabold text-white font-mono">
            {isConnected ? 'Connected' : 'Standby'}
          </div>
          <p className="text-[11px] text-slate-400 flex items-center justify-between">
            <span>Session Health:</span>
            <span className="text-emerald-400 font-bold">{data?.bot.sessionHealth || 'Ready'}</span>
          </p>
        </div>

        {/* Card 2: Processed Messages */}
        <div className="glass-panel rounded-xl p-4 space-y-2 border-slate-800 hover:border-cyan-500/40 transition-colors">
          <div className="flex items-center justify-between text-slate-400 text-xs">
            <span>Processed Messages</span>
            <MessageSquare className="w-4 h-4 text-cyan-400" />
          </div>
          <div className="text-xl font-extrabold text-white font-mono">
            {data?.bot.processedMessagesCount ?? 0}
          </div>
          <p className="text-[11px] text-slate-400 flex items-center justify-between">
            <span>Commands Executed:</span>
            <span className="text-cyan-400 font-bold">{data?.bot.executedCommandsCount ?? 0}</span>
          </p>
        </div>

        {/* Card 3: Custom Commands */}
        <div className="glass-panel rounded-xl p-4 space-y-2 border-slate-800 hover:border-cyan-500/40 transition-colors">
          <div className="flex items-center justify-between text-slate-400 text-xs">
            <span>Active Commands</span>
            <Terminal className="w-4 h-4 text-indigo-400" />
          </div>
          <div className="text-xl font-extrabold text-white font-mono">
            {data?.enabledCommands ?? 0}{' '}
            <span className="text-xs text-slate-500 font-normal">/ {data?.totalCommands ?? 0}</span>
          </div>
          <div className="flex items-center justify-between gap-2 pt-0.5">
            <button
              onClick={() => onNavigateTab('commands')}
              className="text-[11px] text-indigo-300 hover:text-indigo-200 flex items-center space-x-1 cursor-pointer font-medium"
            >
              <span>Manage registry</span>
              <ArrowUpRight className="w-3 h-3" />
            </button>
            {onDownloadAllCommandsZip && (
              <button
                onClick={onDownloadAllCommandsZip}
                disabled={isDownloadingCommandsZip}
                className="text-[11px] text-emerald-400 hover:text-emerald-300 flex items-center space-x-1 cursor-pointer font-bold"
                title="Download all commands A to Z as ZIP"
              >
                <Download className="w-3 h-3" />
                <span>A–Z .ZIP</span>
              </button>
            )}
          </div>
        </div>

        {/* Card 4: System Uptime */}
        <div className="glass-panel rounded-xl p-4 space-y-2 border-slate-800 hover:border-cyan-500/40 transition-colors">
          <div className="flex items-center justify-between text-slate-400 text-xs">
            <span>Process Uptime</span>
            <Clock className="w-4 h-4 text-emerald-400" />
          </div>
          <div className="text-xl font-extrabold text-white font-mono">
            {formatUptime(data?.systemUptime ?? 0)}
          </div>
          <p className="text-[11px] text-slate-400 flex items-center justify-between">
            <span>Heap Memory:</span>
            <span className="text-slate-300 font-mono">{data?.memory.heapUsedMb ?? 0} MB</span>
          </p>
        </div>
      </div>

      {/* Two Column Layout: Quick Actions & Recent Audit Activity */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Left 2 Cols: Recent Audit Activity */}
        <div className="lg:col-span-2 glass-panel rounded-2xl p-5 sm:p-6 border-slate-800 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center space-x-2">
              <Shield className="w-4 h-4 text-cyan-400" />
              <h3 className="text-sm font-bold text-white uppercase tracking-wider">
                Recent Owner Audit Trail
              </h3>
            </div>
            <button
              onClick={() => onNavigateTab('logs')}
              className="text-xs text-cyan-400 hover:text-cyan-300 flex items-center space-x-1 cursor-pointer"
            >
              <span>View All Logs</span>
              <ArrowUpRight className="w-3 h-3" />
            </button>
          </div>

          <div className="space-y-2">
            {!data?.recentAuditLogs || data.recentAuditLogs.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                No recent admin activity recorded yet.
              </div>
            ) : (
              data.recentAuditLogs.slice(0, 6).map((log) => (
                <div
                  key={log.id}
                  className="flex items-center justify-between p-2.5 rounded-xl bg-slate-950/60 border border-slate-800/80 text-xs"
                >
                  <div className="flex items-center space-x-2.5 min-w-0">
                    <span className="w-1.5 h-1.5 rounded-full bg-cyan-400 shrink-0" />
                    <span className="font-semibold text-slate-200 shrink-0 font-mono text-[11px]">
                      {log.action}
                    </span>
                    <span className="text-slate-400 truncate text-[11px]">
                      {log.details}
                    </span>
                  </div>
                  <span className="text-[10px] text-slate-500 shrink-0 ml-2 font-mono">
                    {new Date(log.timestamp).toLocaleTimeString()}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Right 1 Col: System Specifications */}
        <div className="glass-panel rounded-2xl p-5 sm:p-6 border-slate-800 space-y-4">
          <div className="flex items-center space-x-2">
            <Server className="w-4 h-4 text-indigo-400" />
            <h3 className="text-sm font-bold text-white uppercase tracking-wider">
              System Specs
            </h3>
          </div>

          <div className="space-y-3 text-xs">
            <div className="flex items-center justify-between py-1.5 border-b border-slate-800/80">
              <span className="text-slate-400">WhatsApp Engine</span>
              <span className="text-slate-200 font-mono">@whiskeysockets/baileys</span>
            </div>
            <div className="flex items-center justify-between py-1.5 border-b border-slate-800/80">
              <span className="text-slate-400">Database Engine</span>
              <span className="text-cyan-300 font-mono">SQLite (node:sqlite)</span>
            </div>
            <div className="flex items-center justify-between py-1.5 border-b border-slate-800/80">
              <span className="text-slate-400">Worker Supervisor</span>
              <span className="text-emerald-400 font-mono">Internal Supervisor</span>
            </div>
            <div className="flex items-center justify-between py-1.5 border-b border-slate-800/80">
              <span className="text-slate-400">Admin Authorization</span>
              <span className="text-emerald-400 font-mono">Bearer Session Token</span>
            </div>
            <div className="flex items-center justify-between py-1.5">
              <span className="text-slate-400">Rate Limiter</span>
              <span className="text-emerald-400 font-mono">Active (15m window)</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
