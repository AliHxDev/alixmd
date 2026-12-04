import React from 'react';
import {
  Cpu,
  MessageSquare,
  Terminal,
  Clock,
  Shield,
  Wifi,
  Zap,
  Server,
  ArrowUpRight,
  Sparkles,
} from 'lucide-react';
import type { AdminOverviewData } from '../../types.ts';
import { formatUptime } from '../../utils/format.ts';

interface AdminOverviewProps {
  data: AdminOverviewData | null;
  onNavigateTab: (tab: string) => void;
  onQuickRestart: () => void;
}

export const AdminOverview: React.FC<AdminOverviewProps> = ({
  data,
  onNavigateTab,
  onQuickRestart,
}) => {
  const isConnected = data?.bot.connected ?? false;
  const connectionState = data?.bot.connectionState ?? 'idle';

  return (
    <div className="space-y-6">
      {/* Top Banner / Hero Card */}
      <div className="liquid-glass-box clay-board rounded-3xl p-6 sm:p-7 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-5">
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full glass-orb glass-orb-amber text-[10px] font-extrabold uppercase tracking-wider">
              <Sparkles className="w-3 h-3" />
              <span>Bot Engine Status</span>
            </span>
            <span
              className={`px-3 py-1 rounded-full text-[10px] font-mono font-extrabold ${
                isConnected
                  ? 'glass-orb glass-orb-green'
                  : connectionState === 'pairing' || connectionState === 'connecting'
                  ? 'glass-orb glass-orb-amber animate-pulse'
                  : 'glass-orb glass-orb-blue'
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

          <h2 className="text-xl sm:text-2xl font-black text-[#09090b] tracking-tight">
            ALI-MD Super Administrator Control
          </h2>
          <p className="text-xs font-medium text-[#52525b] max-w-xl">
            Live real-time Baileys v7 multi-device supervisor linked to{' '}
            <strong className="px-2 py-0.5 rounded-lg clay-well text-[#1a297a] font-mono font-extrabold">
              +923402748529
            </strong>
            .
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 self-stretch sm:self-auto">
          <button
            onClick={() => onNavigateTab('send')}
            className="flex-1 sm:flex-none px-4 py-2.5 rounded-2xl text-xs font-extrabold glass-orb glass-orb-blue flex items-center justify-center space-x-2 cursor-pointer"
          >
            <MessageSquare className="w-3.5 h-3.5" />
            <span>Send Message</span>
          </button>
          <button
            onClick={onQuickRestart}
            className="flex-1 sm:flex-none px-4 py-2.5 rounded-2xl text-xs font-extrabold glass-orb glass-orb-amber flex items-center justify-center space-x-2 cursor-pointer"
          >
            <Zap className="w-3.5 h-3.5" />
            <span>Restart Worker</span>
          </button>
        </div>
      </div>

      {/* Metric Cards Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {/* Card 1: Connection */}
        <div className="liquid-glass-box liquid-glass-box-interactive rounded-2xl p-5 space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-[#52525b]">WhatsApp Connection</span>
            <div
              className={`w-9 h-9 rounded-full glass-orb ${
                isConnected ? 'glass-orb-green' : 'glass-orb-blue'
              } flex items-center justify-center`}
            >
              <Wifi className="w-4 h-4 text-white" />
            </div>
          </div>
          <div className="text-2xl font-black text-[#09090b] font-mono tracking-tight">
            {isConnected ? 'Connected' : 'Standby'}
          </div>
          <div className="px-3 py-1.5 rounded-xl clay-well text-[11px] flex items-center justify-between">
            <span className="text-[#52525b] font-semibold">Session Health:</span>
            <span className="text-[#0f4737] font-mono font-extrabold">
              {data?.bot.sessionHealth || 'Ready'}
            </span>
          </div>
        </div>

        {/* Card 2: Processed Messages */}
        <div className="liquid-glass-box liquid-glass-box-interactive rounded-2xl p-5 space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-[#52525b]">Processed Messages</span>
            <div className="w-9 h-9 rounded-full glass-orb glass-orb-blue flex items-center justify-center">
              <MessageSquare className="w-4 h-4 text-white" />
            </div>
          </div>
          <div className="text-2xl font-black text-[#09090b] font-mono tracking-tight">
            {data?.bot.processedMessagesCount ?? 0}
          </div>
          <div className="px-3 py-1.5 rounded-xl clay-well text-[11px] flex items-center justify-between">
            <span className="text-[#52525b] font-semibold">Commands Executed:</span>
            <span className="text-[#2b44b8] font-mono font-extrabold">
              {data?.bot.executedCommandsCount ?? 0}
            </span>
          </div>
        </div>

        {/* Card 3: Custom Commands */}
        <div className="liquid-glass-box liquid-glass-box-interactive rounded-2xl p-5 space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-[#52525b]">Active Commands</span>
            <div className="w-9 h-9 rounded-full glass-orb glass-orb-purple flex items-center justify-center">
              <Terminal className="w-4 h-4 text-white" />
            </div>
          </div>
          <div className="text-2xl font-black text-[#09090b] font-mono tracking-tight">
            {data?.enabledCommands ?? 0}{' '}
            <span className="text-xs text-[#71717a] font-bold">/ {data?.totalCommands ?? 0}</span>
          </div>
          <button
            onClick={() => onNavigateTab('commands')}
            className="w-full px-3 py-1.5 rounded-xl clay-well text-[11px] text-[#4c1d95] hover:text-[#2b44b8] flex items-center justify-between cursor-pointer font-extrabold"
          >
            <span>Manage registry</span>
            <ArrowUpRight className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Card 4: System Uptime */}
        <div className="liquid-glass-box liquid-glass-box-interactive rounded-2xl p-5 space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-[#52525b]">Process Uptime</span>
            <div className="w-9 h-9 rounded-full glass-orb glass-orb-green flex items-center justify-center">
              <Clock className="w-4 h-4 text-white" />
            </div>
          </div>
          <div className="text-2xl font-black text-[#09090b] font-mono tracking-tight">
            {formatUptime(data?.systemUptime ?? 0)}
          </div>
          <div className="px-3 py-1.5 rounded-xl clay-well text-[11px] flex items-center justify-between">
            <span className="text-[#52525b] font-semibold">Heap Memory:</span>
            <span className="text-[#09090b] font-mono font-extrabold">
              {data?.memory.heapUsedMb ?? 0} MB
            </span>
          </div>
        </div>
      </div>

      {/* Two Column Layout: Recent Audit Activity & System Specifications */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Left 2 Cols: Recent Audit Activity */}
        <div className="lg:col-span-2 liquid-glass-box rounded-3xl p-5 sm:p-6 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center space-x-2.5">
              <div className="w-8 h-8 rounded-full glass-orb glass-orb-blue flex items-center justify-center">
                <Shield className="w-4 h-4 text-white" />
              </div>
              <h3 className="text-sm font-black text-[#09090b] uppercase tracking-wider">
                Recent Owner Audit Trail
              </h3>
            </div>
            <button
              onClick={() => onNavigateTab('controls')}
              className="px-3 py-1.5 rounded-full glass-orb text-xs font-extrabold text-[#2b44b8] flex items-center space-x-1 cursor-pointer"
            >
              <span>View All Logs</span>
              <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="space-y-2.5">
            {!data?.recentAuditLogs || data.recentAuditLogs.length === 0 ? (
              <div className="p-8 rounded-2xl clay-well text-center text-xs font-semibold text-[#52525b]">
                No recent admin activity recorded yet.
              </div>
            ) : (
              data.recentAuditLogs.slice(0, 6).map((log) => (
                <div
                  key={log.id}
                  className="flex items-center justify-between p-3 rounded-2xl clay-well text-xs"
                >
                  <div className="flex items-center space-x-2.5 min-w-0">
                    <span className="w-2 h-2 rounded-full bg-[#2b44b8] shrink-0" />
                    <span className="font-extrabold text-[#09090b] shrink-0 font-mono text-[11px]">
                      {log.action}
                    </span>
                    <span className="text-[#52525b] font-medium truncate text-[11px]">
                      {log.details}
                    </span>
                  </div>
                  <span className="text-[10px] text-[#71717a] font-bold shrink-0 ml-2 font-mono">
                    {new Date(log.timestamp).toLocaleTimeString()}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Right 1 Col: System Specifications */}
        <div className="liquid-glass-box rounded-3xl p-5 sm:p-6 space-y-4">
          <div className="flex items-center space-x-2.5">
            <div className="w-8 h-8 rounded-full glass-orb glass-orb-purple flex items-center justify-center">
              <Server className="w-4 h-4 text-white" />
            </div>
            <h3 className="text-sm font-black text-[#09090b] uppercase tracking-wider">
              System Specs
            </h3>
          </div>

          <div className="space-y-2.5 text-xs">
            <div className="flex items-center justify-between p-2.5 rounded-xl clay-well">
              <span className="text-[#52525b] font-semibold">WhatsApp Engine</span>
              <span className="text-[#09090b] font-mono font-bold">@whiskeysockets/baileys</span>
            </div>
            <div className="flex items-center justify-between p-2.5 rounded-xl clay-well">
              <span className="text-[#52525b] font-semibold">Database Engine</span>
              <span className="text-[#2b44b8] font-mono font-bold">SQLite (node:sqlite)</span>
            </div>
            <div className="flex items-center justify-between p-2.5 rounded-xl clay-well">
              <span className="text-[#52525b] font-semibold">Worker Supervisor</span>
              <span className="text-[#0f4737] font-mono font-bold">Internal Supervisor</span>
            </div>
            <div className="flex items-center justify-between p-2.5 rounded-xl clay-well">
              <span className="text-[#52525b] font-semibold">Admin Authorization</span>
              <span className="text-[#0f4737] font-mono font-bold">Bearer Session Token</span>
            </div>
            <div className="flex items-center justify-between p-2.5 rounded-xl clay-well">
              <span className="text-[#52525b] font-semibold">Rate Limiter</span>
              <span className="text-[#4c1d95] font-mono font-bold">Active (15m window)</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
