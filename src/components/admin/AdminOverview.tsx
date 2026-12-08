import React from 'react';
import {
  MessageSquare,
  Terminal,
  Shield,
  ShieldCheck,
  Zap,
  Server,
  ArrowUpRight,
  Radio,
  CheckCircle2,
  Cpu,
  AlertTriangle,
  Database,
  Loader2,
} from 'lucide-react';
import type { AdminOverviewData } from '../../types.ts';
import { formatUptime } from '../../utils/format.ts';

interface AdminOverviewProps {
  data: AdminOverviewData | null;
  onNavigateTab: (tab: string) => void;
  onQuickRestart: () => void;
  onMigrateFromGist?: () => void;
  isMigratingGist?: boolean;
}

export const AdminOverview: React.FC<AdminOverviewProps> = ({
  data,
  onNavigateTab,
  onQuickRestart,
  onMigrateFromGist,
  isMigratingGist = false,
}) => {
  const isConnected = data?.bot.connected ?? false;
  const connectionState = data?.bot.connectionState ?? 'idle';
  const cv = data?.cloudVault;

  return (
    <div className="space-y-4 sm:space-y-6">
      {/* Executive Control Banner */}
      <div className="exec-glass rounded-2xl sm:rounded-3xl p-4 sm:p-7 flex flex-col md:flex-row md:items-center justify-between gap-4 sm:gap-5">
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-slate-900 text-white text-[10px] font-bold uppercase tracking-wider">
              <Cpu className="w-3 h-3 text-blue-400" />
              <span>Supervisor Engine</span>
            </span>

            <span
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-mono font-bold border ${
                isConnected
                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200/90'
                  : connectionState === 'pairing' || connectionState === 'connecting'
                  ? 'bg-amber-50 text-amber-800 border-amber-200/90'
                  : 'bg-blue-50 text-blue-700 border-blue-200/90'
              }`}
            >
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  isConnected
                    ? 'bg-emerald-500 animate-pulse'
                    : connectionState === 'pairing' || connectionState === 'connecting'
                    ? 'bg-amber-500 animate-pulse'
                    : 'bg-blue-500'
                }`}
              />
              <span>
                {isConnected
                  ? 'ONLINE & ACTIVE'
                  : connectionState === 'pairing'
                  ? 'AWAITING PAIRING'
                  : connectionState === 'connecting'
                  ? 'CONNECTING'
                  : 'STANDBY / READY'}
              </span>
            </span>
          </div>

          <h2 className="text-xl sm:text-2xl font-extrabold text-slate-950 tracking-tight">
            Operations &amp; Telemetry Overview
          </h2>
          <p className="text-xs sm:text-sm text-slate-600 font-medium max-w-xl leading-relaxed">
            Real-time Baileys v7 multi-device supervisor linked to{' '}
            <code className="px-2 py-0.5 rounded-lg bg-slate-100 border border-slate-200/80 text-blue-700 font-mono font-bold text-xs">
              +923402748529
            </code>
            . Commands executed:{' '}
            <span className="font-mono font-bold text-slate-900 tabular-nums">
              {data?.bot.executedCommandsCount ?? 0}
            </span>
            .
          </p>
        </div>

        <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2 sm:gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => onNavigateTab('send')}
            className="exec-sapphire-btn px-3 sm:px-4 py-2.5 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 sm:gap-2 cursor-pointer min-h-[40px]"
          >
            <MessageSquare className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">Dispatch</span>
          </button>
          <button
            type="button"
            onClick={onQuickRestart}
            className="exec-util-btn px-3 sm:px-4 py-2.5 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 sm:gap-2 cursor-pointer min-h-[40px]"
          >
            <Zap className="w-3.5 h-3.5 text-amber-600 shrink-0" />
            <span className="truncate">Restart Bot</span>
          </button>
        </div>
      </div>

      {/* Cloud Vault & Upstash Redis Migration Status Card */}
      {cv && (() => {
        const isUpstash = cv.provider === 'upstash';
        const isMigrated =
          cv.lastMigratedFrom === 'github-gist' || cv.migrationStatus === 'migrated';
        const canTriggerMigration = isUpstash && Boolean(cv.hasLegacyGitHubToken);
        const providerLabel =
          cv.provider === 'upstash'
            ? 'Upstash Redis'
            : cv.provider === 'github-gist'
            ? 'GitHub Encrypted Gist'
            : cv.provider === 'custom-url'
            ? 'Custom Cloud Vault'
            : 'Local SQLite Only';

        return (
          <div
            className={`rounded-2xl p-4 border flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs ${
              !cv.configured
                ? 'bg-amber-50/90 border-amber-200/90 text-amber-950'
                : 'exec-glass border-emerald-200/80'
            }`}
          >
            <div className="flex items-start sm:items-center gap-3 min-w-0">
              <div
                className={`w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 ${
                  !cv.configured
                    ? 'bg-amber-100 border-amber-300 text-amber-700'
                    : 'bg-emerald-50 border-emerald-200 text-emerald-600'
                }`}
              >
                {cv.configured ? (
                  <ShieldCheck className="w-5 h-5" />
                ) : (
                  <AlertTriangle className="w-5 h-5" />
                )}
              </div>

              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-extrabold text-slate-950 text-xs sm:text-sm">
                    {cv.configured
                      ? `Cloud Vault Active (${providerLabel})`
                      : 'Cloud Vault Not Configured'}
                  </span>

                  {isMigrated && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-100 border border-emerald-300 text-emerald-800 text-[10px] font-extrabold">
                      <CheckCircle2 className="w-3 h-3 shrink-0" />
                      <span>Migrated from GitHub Gist</span>
                    </span>
                  )}

                  {isUpstash && !isMigrated && cv.hasLegacyGitHubToken && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-blue-50 border border-blue-200 text-blue-800 text-[10px] font-bold">
                      <Database className="w-3 h-3 shrink-0" />
                      <span>
                        {cv.migrationStatus === 'failed'
                          ? 'Gist Migration Retry Needed'
                          : cv.migrationStatus === 'no_legacy_gist'
                          ? 'No Legacy Gist Found'
                          : 'GitHub Gist Ready to Migrate'}
                      </span>
                    </span>
                  )}

                  {isUpstash && !isMigrated && !cv.hasLegacyGitHubToken && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-50 border border-emerald-200 text-emerald-700 text-[10px] font-bold">
                      <CheckCircle2 className="w-3 h-3 shrink-0" />
                      <span>Pure Upstash Redis</span>
                    </span>
                  )}
                </div>

                <p className="text-[11px] text-slate-600 font-medium leading-relaxed">
                  {cv.migrationMessage
                    ? cv.migrationMessage
                    : cv.configured
                    ? `Server 1 & all connected worker servers automatically sync paired sessions and commands to ${providerLabel}.`
                    : 'Add UPSTASH_REDIS_REST_URL + UPSTASH_REDIS_REST_TOKEN on Server 1 so all sessions and custom commands survive Heroku redeploys.'}
                </p>
              </div>
            </div>

            {canTriggerMigration && onMigrateFromGist && (
              <button
                type="button"
                onClick={onMigrateFromGist}
                disabled={isMigratingGist}
                className="exec-emerald-btn px-3.5 py-2 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 shrink-0 min-h-[38px]"
              >
                {isMigratingGist ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Database className="w-3.5 h-3.5" />
                )}
                <span>
                  {isMigratingGist
                    ? 'Migrating...'
                    : isMigrated
                    ? 'Re-Sync from Gist'
                    : 'Migrate from Gist Now'}
                </span>
              </button>
            )}
          </div>
        );
      })()}

      {/* Cloud Vault & Upstash Redis Migration Status Card */}
      {cv && (() => {
        const isUpstash = cv.provider === 'upstash';
        const isMigrated =
          cv.lastMigratedFrom === 'github-gist' || cv.migrationStatus === 'migrated';
        const canTriggerMigration = isUpstash && Boolean(cv.hasLegacyGitHubToken);
        const providerLabel =
          cv.provider === 'upstash'
            ? 'Upstash Redis'
            : cv.provider === 'github-gist'
            ? 'GitHub Encrypted Gist'
            : cv.provider === 'custom-url'
            ? 'Custom Cloud Vault'
            : 'Local SQLite Only';

        return (
          <div
            className={`rounded-2xl p-4 border flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs ${
              !cv.configured
                ? 'bg-amber-50/90 border-amber-200/90 text-amber-950'
                : 'exec-glass border-emerald-200/80'
            }`}
          >
            <div className="flex items-start sm:items-center gap-3 min-w-0">
              <div
                className={`w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 ${
                  !cv.configured
                    ? 'bg-amber-100 border-amber-300 text-amber-700'
                    : 'bg-emerald-50 border-emerald-200 text-emerald-600'
                }`}
              >
                {cv.configured ? (
                  <ShieldCheck className="w-5 h-5" />
                ) : (
                  <AlertTriangle className="w-5 h-5" />
                )}
              </div>

              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-extrabold text-slate-950 text-xs sm:text-sm">
                    {cv.configured
                      ? `Cloud Vault Active (${providerLabel})`
                      : 'Cloud Vault Not Configured'}
                  </span>

                  {isMigrated && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-100 border border-emerald-300 text-emerald-800 text-[10px] font-extrabold">
                      <CheckCircle2 className="w-3 h-3 shrink-0" />
                      <span>Migrated from GitHub Gist</span>
                    </span>
                  )}

                  {isUpstash && !isMigrated && cv.hasLegacyGitHubToken && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-blue-50 border border-blue-200 text-blue-800 text-[10px] font-bold">
                      <Database className="w-3 h-3 shrink-0" />
                      <span>
                        {cv.migrationStatus === 'failed'
                          ? 'Gist Migration Retry Needed'
                          : cv.migrationStatus === 'no_legacy_gist'
                          ? 'No Legacy Gist Found'
                          : 'GitHub Gist Ready to Migrate'}
                      </span>
                    </span>
                  )}

                  {isUpstash && !isMigrated && !cv.hasLegacyGitHubToken && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-50 border border-emerald-200 text-emerald-700 text-[10px] font-bold">
                      <CheckCircle2 className="w-3 h-3 shrink-0" />
                      <span>Pure Upstash Redis</span>
                    </span>
                  )}
                </div>

                <p className="text-[11px] text-slate-600 font-medium leading-relaxed">
                  {cv.migrationMessage
                    ? cv.migrationMessage
                    : cv.configured
                    ? `Server 1 & all connected worker servers automatically sync paired sessions and commands to ${providerLabel}.`
                    : 'Add UPSTASH_REDIS_REST_URL + UPSTASH_REDIS_REST_TOKEN on Server 1 so all sessions and custom commands survive Heroku redeploys.'}
                </p>
              </div>
            </div>

            {canTriggerMigration && onMigrateFromGist && (
              <button
                type="button"
                onClick={onMigrateFromGist}
                disabled={isMigratingGist}
                className="exec-emerald-btn px-3.5 py-2 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 shrink-0 min-h-[38px]"
              >
                {isMigratingGist ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Database className="w-3.5 h-3.5" />
                )}
                <span>
                  {isMigratingGist
                    ? 'Migrating...'
                    : isMigrated
                    ? 'Re-Sync from Gist'
                    : 'Migrate from Gist Now'}
                </span>
              </button>
            )}
          </div>
        );
      })()}

      {/* Two Column Layout: Recent Owner Audit Trail & System Specifications */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 sm:gap-6">
        {/* Left 2 Cols: Recent Audit Activity */}
        <div className="lg:col-span-2 exec-glass rounded-2xl sm:rounded-3xl p-4 sm:p-6 space-y-4 min-w-0">
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-200/70">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-xl bg-blue-50 border border-blue-200/70 text-blue-600 flex items-center justify-center shrink-0">
                <Shield className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <h3 className="text-sm font-extrabold text-slate-950 tracking-tight truncate">
                  Recent Audit Trail
                </h3>
                <p className="text-[11px] text-slate-500 font-medium truncate">
                  Latest administrative actions and supervisor events
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => onNavigateTab('controls')}
              className="exec-util-btn px-3 py-1.5 rounded-xl text-xs font-bold text-blue-700 inline-flex items-center gap-1 cursor-pointer shrink-0"
            >
              <span>All Logs</span>
              <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="divide-y divide-slate-200/60">
            {!data?.recentAuditLogs || data.recentAuditLogs.length === 0 ? (
              <div className="py-10 text-center text-xs font-medium text-slate-500">
                No recent admin activity recorded yet.
              </div>
            ) : (
              data.recentAuditLogs.slice(0, 7).map((log) => (
                <div
                  key={log.id}
                  className="flex flex-col sm:flex-row sm:items-center justify-between py-3 px-2 -mx-2 rounded-xl hover:bg-blue-50/40 transition-colors text-xs gap-1.5 sm:gap-3"
                >
                  <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 min-w-0">
                    <span className="w-2 h-2 rounded-full bg-blue-600 shrink-0 hidden sm:inline-block" />
                    <span className="font-bold text-blue-700 shrink-0 font-mono text-[10px] sm:text-[11px] bg-blue-50 border border-blue-200/70 px-2 py-0.5 rounded-md">
                      {log.action}
                    </span>
                    <span className="text-slate-600 font-medium break-words sm:truncate text-xs min-w-0">
                      {log.details}
                    </span>
                  </div>
                  <span className="text-[10px] sm:text-[11px] text-slate-500 font-mono font-semibold shrink-0 tabular-nums">
                    {new Date(log.timestamp).toLocaleTimeString()}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Right 1 Col: System Specifications & Quick Shortcuts */}
        <div className="exec-glass rounded-2xl sm:rounded-3xl p-4 sm:p-6 space-y-4 min-w-0">
          <div className="flex items-center gap-2.5 pb-3 border-b border-slate-200/70">
            <div className="w-8 h-8 rounded-xl bg-indigo-50 border border-indigo-200/70 text-indigo-600 flex items-center justify-center">
              <Server className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-extrabold text-slate-950 tracking-tight">
                Runtime Specs
              </h3>
              <p className="text-[11px] text-slate-500 font-medium">
                Active server environment
              </p>
            </div>
          </div>

          <div className="space-y-2 text-xs">
            <div className="flex items-center justify-between p-2.5 rounded-xl bg-slate-50/90 border border-slate-200/70">
              <span className="text-slate-500 font-semibold">WhatsApp Engine</span>
              <span className="text-slate-900 font-mono font-bold text-[11px]">Baileys v7 MD</span>
            </div>
            <div className="flex items-center justify-between p-2.5 rounded-xl bg-slate-50/90 border border-slate-200/70">
              <span className="text-slate-500 font-semibold">Storage Engine</span>
              <span className="text-blue-700 font-mono font-bold text-[11px]">SQLite + Vault</span>
            </div>
            <div className="flex items-center justify-between p-2.5 rounded-xl bg-slate-50/90 border border-slate-200/70">
              <span className="text-slate-500 font-semibold">Session Health</span>
              <span
                className={`font-mono font-bold text-[11px] inline-flex items-center gap-1 ${
                  isConnected ? 'text-emerald-700' : 'text-slate-600'
                }`}
              >
                <CheckCircle2 className={`w-3 h-3 ${isConnected ? 'text-emerald-600' : 'text-slate-400'}`} />
                {isConnected ? data?.bot.sessionHealth || 'Optimal' : 'Standby'}
              </span>
            </div>
            <div className="flex items-center justify-between p-2.5 rounded-xl bg-slate-50/90 border border-slate-200/70">
              <span className="text-slate-500 font-semibold">Process Uptime</span>
              <span className="text-slate-900 font-mono font-bold text-[11px] tabular-nums">
                {formatUptime(data?.systemUptime ?? 0)}
              </span>
            </div>
            <div className="flex items-center justify-between p-2.5 rounded-xl bg-slate-50/90 border border-slate-200/70">
              <span className="text-slate-500 font-semibold">Heap Memory</span>
              <span className="text-slate-900 font-mono font-bold text-[11px] tabular-nums">
                {data?.memory.heapUsedMb ?? 0} MB
              </span>
            </div>
            {(data?.clusterTotalServers ?? 1) > 1 && (
              <div className="flex items-center justify-between p-2.5 rounded-xl bg-indigo-50/80 border border-indigo-200/70">
                <span className="text-indigo-700 font-semibold">Cluster Servers</span>
                <span className="text-indigo-800 font-mono font-bold text-[11px] tabular-nums">
                  {data?.clusterOnlineServers ?? 1} / {data?.clusterTotalServers} Online
                </span>
              </div>
            )}
          </div>

          <div className="pt-2 grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => onNavigateTab('commands')}
              className="exec-util-btn px-3 py-2 rounded-xl text-[11px] font-bold flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Terminal className="w-3.5 h-3.5 text-blue-600" />
              <span>Commands</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigateTab('autojoin')}
              className="exec-util-btn px-3 py-2 rounded-xl text-[11px] font-bold flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Radio className="w-3.5 h-3.5 text-emerald-600" />
              <span>Channels</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
