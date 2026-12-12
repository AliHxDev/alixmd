import React, { useMemo, useState } from 'react';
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
  Server,
  AlertTriangle,
  CloudUpload,
  CheckCircle2,
  Loader2,
} from 'lucide-react';
import { apiFetch } from '../../config/backendUrl.ts';
import type { ConnectedSessionClusterSummary } from '../../types.ts';

export interface ConnectedSession {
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
  serverId?: string;
  serverName?: string;
  workerUrl?: string | null;
  isTenantSession?: boolean;
  tenantUserId?: string;
  tenantUsername?: string;
  tenantBotName?: string;
  tenantOwnerName?: string;
  tenantSlug?: string;
}

interface ConnectedSessionsProps {
  sessions: ConnectedSession[];
  clusterSummary?: ConnectedSessionClusterSummary | null;
  token?: string;
  onRefresh: () => void;
  onReconnect: (sessionId: string, phoneNumber?: string, workerUrl?: string | null) => Promise<void>;
  onRestartWorker: () => Promise<void>;
  onDisconnect: (sessionId: string, phoneNumber?: string, workerUrl?: string | null) => Promise<void>;
  isLoading: boolean;
}

export const ConnectedSessions: React.FC<ConnectedSessionsProps> = ({
  sessions,
  clusterSummary,
  token,
  onRefresh,
  onReconnect,
  onRestartWorker,
  onDisconnect,
  isLoading,
}) => {
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'connected' | 'disconnected'>('all');
  const [serverFilter, setServerFilter] = useState<string>('all');
  const [actionLoading, setActionLoading] = useState<string | null>(null);
  const [isBackingUp, setIsBackingUp] = useState(false);
  const [isMigratingGist, setIsMigratingGist] = useState(false);
  const [vaultFeedback, setVaultFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const handleBackupAllServers = async () => {
    if (!token) return;
    setIsBackingUp(true);
    setVaultFeedback(null);
    try {
      const res = await apiFetch('/api/admin/cluster/backup', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
        },
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        throw new Error(json.error || `Backup failed (HTTP ${res.status}).`);
      }
      setVaultFeedback({
        type: 'success',
        text: json.message || 'All server sessions backed up cleanly.',
      });
      onRefresh();
    } catch (err: any) {
      setVaultFeedback({
        type: 'error',
        text: err?.message || 'Failed to back up server sessions.',
      });
    } finally {
      setIsBackingUp(false);
    }
  };

  const handleMigrateFromGist = async () => {
    if (!token) return;
    setIsMigratingGist(true);
    setVaultFeedback(null);
    try {
      const res = await apiFetch('/api/admin/cluster/migrate-gist', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
        },
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        throw new Error(json.error || `Migration failed (HTTP ${res.status}).`);
      }
      setVaultFeedback({
        type: json.migrated ? 'success' : 'error',
        text: json.message || 'Migration check completed.',
      });
      onRefresh();
    } catch (err: any) {
      setVaultFeedback({
        type: 'error',
        text: err?.message || 'Failed to migrate from GitHub Gist.',
      });
    } finally {
      setIsMigratingGist(false);
    }
  };

  const serverTabs = useMemo(() => {
    const map = new Map<string, { id: string; label: string; count: number }>();
    for (const s of sessions) {
      const sid = s.serverId || '1';
      const label = sid === '1' ? 'Server 1' : `Server ${sid}`;
      const prev = map.get(sid);
      if (prev) {
        prev.count += 1;
      } else {
        map.set(sid, { id: sid, label, count: 1 });
      }
    }
    return Array.from(map.values()).sort((a, b) => Number(a.id) - Number(b.id));
  }, [sessions]);

  const filteredSessions = sessions.filter((s) => {
    const matchesSearch =
      s.phoneNumber.toLowerCase().includes(searchTerm.toLowerCase()) ||
      (s.displayName && s.displayName.toLowerCase().includes(searchTerm.toLowerCase())) ||
      (s.serverName && s.serverName.toLowerCase().includes(searchTerm.toLowerCase())) ||
      (s.tenantBotName && s.tenantBotName.toLowerCase().includes(searchTerm.toLowerCase())) ||
      (s.tenantUsername && s.tenantUsername.toLowerCase().includes(searchTerm.toLowerCase())) ||
      (s.tenantSlug && s.tenantSlug.toLowerCase().includes(searchTerm.toLowerCase()));

    const sid = s.serverId || '1';
    if (serverFilter !== 'all' && sid !== serverFilter) return false;

    const isConn = s.connectionStatus === 'open';
    if (statusFilter === 'connected') return matchesSearch && isConn;
    if (statusFilter === 'disconnected') return matchesSearch && !isConn;
    return matchesSearch;
  });

  const handleReconnectClick = async (s: ConnectedSession) => {
    setActionLoading(`reconnect-${s.id}`);
    try {
      await onReconnect(s.id, s.phoneNumber, s.workerUrl);
    } finally {
      setActionLoading(null);
    }
  };

  const handleRestartWorkerClick = async () => {
    if (confirm('Restart main bot worker now? The worker will quickly re-initialize connection.')) {
      setActionLoading('restart-worker');
      try {
        await onRestartWorker();
      } finally {
        setActionLoading(null);
      }
    }
  };

  const handleDisconnectClick = async (s: ConnectedSession) => {
    const nodeText = s.serverName ? ` on ${s.serverName}` : '';
    if (
      confirm(
        `Are you sure you want to disconnect +${s.phoneNumber}${nodeText}? This will unlink WhatsApp and remove credentials from that server.`
      )
    ) {
      setActionLoading(`disconnect-${s.id}`);
      try {
        await onDisconnect(s.id, s.phoneNumber, s.workerUrl);
      } finally {
        setActionLoading(null);
      }
    }
  };

  const hasMultiServer = (clusterSummary?.totalServers ?? 1) > 1 || serverTabs.length > 1;

  return (
    <div className="space-y-5">
      {/* Header & Controls */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-xl font-extrabold text-slate-950 tracking-tight">
              Linked WhatsApp Sessions
            </h2>
            {hasMultiServer && clusterSummary && (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-indigo-50 border border-indigo-200/80 text-indigo-700 text-[10px] font-bold">
                <Server className="w-3 h-3" />
                <span>
                  {clusterSummary.onlineServers}/{clusterSummary.totalServers} Servers Active
                </span>
              </span>
            )}
          </div>
          <p className="text-xs font-medium text-slate-600 mt-0.5">
            Real-time status of authenticated WhatsApp accounts across Server 1 and all connected worker servers.
          </p>
        </div>

        <button
          type="button"
          onClick={onRefresh}
          disabled={isLoading}
          className="exec-util-btn px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 text-blue-600 ${isLoading ? 'animate-spin' : ''}`} />
          <span>Refresh List</span>
        </button>
      </div>

      {/* Cloud Vault & Multi-Server Redeploy Persistence Banner */}
      {(() => {
        const cv = clusterSummary?.cloudVault;
        const isConfigured = cv?.configured === true;
        const providerLabel =
          cv?.provider === 'supabase'
            ? 'Supabase PostgreSQL'
            : cv?.provider === 'github-repo'
            ? 'GitHub Private Repo'
            : cv?.provider === 'github-gist'
            ? 'GitHub Encrypted Gist'
            : cv?.provider === 'upstash'
            ? 'Upstash Redis'
            : cv?.provider === 'custom-url'
            ? 'Custom Cloud Vault'
            : 'Not Configured';
        const hasDualMirror = Boolean(cv?.githubMirrorConfigured && cv?.provider !== 'github-repo');

        return (
          <div
            className={`rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3.5 text-xs border ${
              cv && !isConfigured
                ? 'bg-amber-50/90 border-amber-200/90'
                : 'exec-glass border-slate-200/80'
            }`}
          >
            <div className="flex items-start sm:items-center gap-3.5 min-w-0">
              <div
                className={`w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 ${
                  cv && !isConfigured
                    ? 'bg-amber-100/90 border-amber-300 text-amber-700'
                    : 'bg-emerald-50 border-emerald-200/80 text-emerald-600'
                }`}
              >
                {cv && !isConfigured ? (
                  <AlertTriangle className="w-5 h-5" />
                ) : (
                  <ShieldCheck className="w-5 h-5" />
                )}
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-extrabold text-slate-950">
                    {cv && !isConfigured
                      ? 'Local SQLite Only — Cloud Backup Not Set'
                      : `Cloud Session Vault Active (${providerLabel})`}
                  </span>
                  {hasDualMirror && (
                    <span className="text-[10px] font-extrabold text-emerald-900 bg-emerald-100 border border-emerald-300 px-2 py-0.5 rounded-full">
                      Dual-Mirror: {cv?.githubRepo || 'GitHub Repo'}
                    </span>
                  )}
                  {cv?.provider === 'github-repo' && cv?.githubRepo && (
                    <span className="text-[10px] font-mono font-bold text-emerald-800 bg-emerald-50 border border-emerald-200/80 px-2 py-0.5 rounded-full">
                      {cv.githubRepo}
                    </span>
                  )}
                  {cv?.lastPushAt && (
                    <span className="text-[10px] font-mono font-bold text-emerald-700 bg-emerald-50 border border-emerald-200/80 px-2 py-0.5 rounded-full">
                      Synced {new Date(cv.lastPushAt).toLocaleTimeString()}
                    </span>
                  )}
                  {(cv?.lastMigratedFrom === 'github-gist' ||
                    cv?.lastMigratedFrom === 'upstash' ||
                    cv?.migrationStatus === 'migrated') && (
                    <span className="text-[10px] font-extrabold text-emerald-800 bg-emerald-100 border border-emerald-300 px-2 py-0.5 rounded-full">
                      Migrated from {cv?.lastMigratedFrom === 'upstash' ? 'Upstash Redis' : 'GitHub Gist'}
                    </span>
                  )}
                  {cv?.provider === 'upstash' &&
                    cv?.lastMigratedFrom !== 'github-gist' &&
                    cv?.migrationStatus !== 'migrated' &&
                    cv?.hasLegacyGitHubToken && (
                      <span className="text-[10px] font-bold text-blue-700 bg-blue-50 border border-blue-200/80 px-2 py-0.5 rounded-full">
                        {cv.migrationStatus === 'failed'
                          ? 'Gist Migration Retry Needed'
                          : cv.migrationStatus === 'no_legacy_gist'
                          ? 'No Legacy Gist Found'
                          : 'Gist Ready to Migrate'}
                      </span>
                    )}
                  {cv?.provider === 'upstash' &&
                    cv?.lastMigratedFrom !== 'github-gist' &&
                    cv?.migrationStatus !== 'migrated' &&
                    !cv?.hasLegacyGitHubToken && (
                      <span className="text-[10px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200/80 px-2 py-0.5 rounded-full">
                        Pure Upstash Redis
                      </span>
                    )}
                </div>
                <span className="text-slate-600 font-medium text-[11px] leading-relaxed block mt-0.5">
                  {cv?.migrationMessage ? (
                    cv.migrationMessage
                  ) : cv && !isConfigured ? (
                    <>
                      Heroku wipes local disks on every redeploy. Add{' '}
                      <code className="font-mono font-bold text-slate-900">GITHUB_TOKEN</code> +{' '}
                      <code className="font-mono font-bold text-slate-900">GITHUB_BACKUP_REPO</code> (or{' '}
                      <code className="font-mono font-bold text-slate-900">SUPABASE_URL</code> +{' '}
                      <code className="font-mono font-bold text-slate-900">SUPABASE_SERVICE_ROLE_KEY</code>) in Server 1
                      Heroku Config Vars so all sessions, worker servers, settings &amp; Bot Creators survive every restart forever.
                    </>
                  ) : (
                    <>
                      All Baileys keypairs &amp; credentials across Server 1 and worker servers are backed up to{' '}
                      <span className="font-bold text-slate-800">
                        {providerLabel}
                        {hasDualMirror ? ' + GitHub Private Repo Mirror' : ''}
                      </span>{' '}
                      and auto-restored on every redeploy.
                    </>
                  )}
                </span>
              </div>
            </div>

            {token && (
              <div className="flex flex-wrap items-center gap-2 shrink-0 self-start sm:self-center">
                {cv?.provider === 'upstash' && cv?.hasLegacyGitHubToken && (
                  <button
                    type="button"
                    onClick={handleMigrateFromGist}
                    disabled={isMigratingGist || isBackingUp || isLoading}
                    className="exec-emerald-btn px-3.5 py-2 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    {isMigratingGist ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <CheckCircle2 className="w-3.5 h-3.5" />
                    )}
                    <span>
                      {isMigratingGist
                        ? 'Migrating...'
                        : cv.lastMigratedFrom === 'github-gist'
                        ? 'Re-Sync Gist'
                        : 'Migrate from Gist'}
                    </span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleBackupAllServers}
                  disabled={isBackingUp || isMigratingGist || isLoading}
                  className="exec-util-btn px-3.5 py-2 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  {isBackingUp ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-600" />
                  ) : (
                    <CloudUpload className="w-3.5 h-3.5 text-blue-600" />
                  )}
                  <span>{isBackingUp ? 'Backing Up...' : 'Backup All Servers'}</span>
                </button>
              </div>
            )}
          </div>
        );
      })()}

      {vaultFeedback && (
        <div
          className={`p-3 rounded-xl border text-xs font-semibold flex items-center gap-2 ${
            vaultFeedback.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}
        >
          {vaultFeedback.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
          ) : (
            <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
          )}
          <span className="break-words min-w-0">{vaultFeedback.text}</span>
        </div>
      )}

      {/* Worker Session Fetch Warnings (if any remote worker returned auth mismatch or was unreachable) */}
      {clusterSummary && clusterSummary.workerErrors && clusterSummary.workerErrors.length > 0 && (
        <div className="rounded-2xl p-4 bg-amber-50/90 border border-amber-200/90 flex items-start gap-3 text-xs">
          <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
          <div className="space-y-1 min-w-0">
            <span className="font-extrabold text-amber-900 block">
              Some worker servers could not report sessions ({clusterSummary.workerErrors.length})
            </span>
            <ul className="space-y-0.5 text-[11px] font-medium text-amber-800">
              {clusterSummary.workerErrors.map((we) => (
                <li key={we.workerUrl} className="break-words">
                  <span className="font-bold">{we.serverName}</span> (
                  <span className="font-mono">{we.workerUrl.replace(/^https?:\/\//i, '')}</span>):{' '}
                  {we.error}
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}

      {/* Search, Server Filter & Status Filters Bar */}
      <div className="exec-glass rounded-2xl p-4 space-y-3">
        <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between">
          <div className="relative flex-1">
            <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none z-10 text-slate-400">
              <Search className="w-4 h-4" />
            </div>
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Search by phone number, display name, or server..."
              className="exec-input w-full pl-10 pr-4 py-2.5 rounded-xl text-xs font-semibold"
            />
          </div>

          <div className="flex items-center gap-2 shrink-0 text-xs w-full sm:w-auto">
            <span className="text-[11px] font-semibold text-slate-500 tabular-nums hidden md:inline">
              Showing {filteredSessions.length} of {sessions.length}
            </span>
            <div className="grid grid-cols-3 sm:flex items-center gap-1 bg-slate-100/90 p-1 rounded-xl border border-slate-200/80 w-full sm:w-auto">
              {[
                { id: 'all', label: 'All' },
                { id: 'connected', label: 'Connected' },
                { id: 'disconnected', label: 'Standby' },
              ].map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setStatusFilter(item.id as any)}
                  className={`px-3 py-1.5 rounded-lg font-bold transition-colors cursor-pointer text-center ${
                    statusFilter === item.id
                      ? 'bg-slate-900 text-white shadow-xs'
                      : 'text-slate-600 hover:text-slate-950'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Multi-Server Filter Bar */}
        {serverTabs.length > 1 && (
          <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-slate-200/70 text-[11px]">
            <span className="font-bold text-slate-500 uppercase tracking-wider mr-1 text-[10px]">
              Server Node:
            </span>
            <button
              type="button"
              onClick={() => setServerFilter('all')}
              className={`px-2.5 py-1 rounded-lg font-bold transition-colors cursor-pointer ${
                serverFilter === 'all'
                  ? 'bg-blue-600 text-white shadow-xs'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200/70'
              }`}
            >
              All ({sessions.length})
            </button>
            {serverTabs.map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setServerFilter(tab.id)}
                className={`px-2.5 py-1 rounded-lg font-bold transition-colors cursor-pointer ${
                  serverFilter === tab.id
                    ? 'bg-blue-600 text-white shadow-xs'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200/70'
                }`}
              >
                {tab.label} ({tab.count})
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Sessions List */}
      {filteredSessions.length === 0 ? (
        <div className="exec-glass rounded-3xl p-12 text-center space-y-3">
          <div className="w-12 h-12 rounded-2xl bg-slate-100 border border-slate-200 flex items-center justify-center mx-auto text-slate-500">
            <WifiOff className="w-6 h-6" />
          </div>
          <h3 className="text-base font-extrabold text-slate-950">No Active Sessions Found</h3>
          <p className="text-xs font-medium text-slate-600 max-w-sm mx-auto">
            There are currently no authenticated WhatsApp sessions matching your filter. Link an
            account via the public pairing portal.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4">
          {filteredSessions.map((s) => {
            const isConn = s.connectionStatus === 'open';
            const isRemote = Boolean(s.workerUrl);

            return (
              <div
                key={s.id}
                className="exec-glass rounded-3xl p-5 sm:p-6 space-y-5"
              >
                {/* Top session info */}
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="flex items-center gap-3.5">
                    <div className="w-12 h-12 rounded-2xl exec-navy flex items-center justify-center text-blue-400 shrink-0 shadow-sm">
                      <Smartphone className="w-5 h-5" />
                    </div>
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-lg font-extrabold text-blue-700 font-mono tabular-nums">
                          +{s.phoneNumber}
                        </h3>
                        <span
                          className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-bold border ${
                            isConn
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200/80'
                              : 'bg-slate-100 text-slate-600 border-slate-200/80'
                          }`}
                        >
                          <span
                            className={`w-1.5 h-1.5 rounded-full ${
                              isConn ? 'bg-emerald-500 animate-pulse' : 'bg-slate-400'
                            }`}
                          />
                          <span>{isConn ? 'Active' : 'Standby / Offline'}</span>
                        </span>
                        <span
                          className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold border ${
                            isRemote
                              ? 'bg-indigo-50 text-indigo-700 border-indigo-200/80'
                              : 'bg-blue-50 text-blue-700 border-blue-200/80'
                          }`}
                        >
                          <Server className="w-3 h-3 shrink-0" />
                          <span>{s.serverName || 'Server 1 (Primary)'}</span>
                        </span>
                        {s.isTenantSession && s.tenantBotName && (
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold border bg-purple-50 text-purple-800 border-purple-200/80">
                            <span>
                              Created Bot: {s.tenantBotName}
                              {s.tenantSlug ? ` (/pair/${s.tenantSlug})` : ''}
                            </span>
                          </span>
                        )}
                      </div>
                      <p className="text-xs font-medium text-slate-600 mt-0.5">
                        {s.displayName ||
                          (s.isPrimary ? 'Primary Active Account' : 'WhatsApp Companion')}
                        {s.isTenantSession && s.tenantOwnerName ? ` • Owner: ${s.tenantOwnerName}` : ''}
                      </p>
                    </div>
                  </div>

                  {/* Actions */}
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleReconnectClick(s)}
                      disabled={actionLoading !== null}
                      className="exec-sapphire-btn px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                      title="Reconnect WhatsApp socket"
                    >
                      <RotateCcw
                        className={`w-3.5 h-3.5 ${
                          actionLoading === `reconnect-${s.id}` ? 'animate-spin' : ''
                        }`}
                      />
                      <span>Reconnect</span>
                    </button>

                    {!isRemote && (
                      <button
                        type="button"
                        onClick={handleRestartWorkerClick}
                        disabled={actionLoading !== null}
                        className="exec-util-btn px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                        title="Restart main bot worker"
                      >
                        <Zap
                          className={`w-3.5 h-3.5 text-amber-600 ${
                            actionLoading === 'restart-worker' ? 'animate-spin' : ''
                          }`}
                        />
                        <span>Restart Worker</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => handleDisconnectClick(s)}
                      disabled={actionLoading !== null}
                      className="px-3.5 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200/80 text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50 transition-colors"
                      title="Unlink credentials and reset session"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Unlink</span>
                    </button>
                  </div>
                </div>

                {/* Metrics Breakdown Grid */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                  <div className="p-3 rounded-2xl bg-slate-50/90 border border-slate-200/70">
                    <span className="text-slate-500 font-bold text-[10px] uppercase tracking-wider block">
                      Worker Status
                    </span>
                    <span className="font-bold text-slate-900 flex items-center gap-1.5 mt-1">
                      <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                      <span className="capitalize">{s.botWorkerStatus || 'Operational'}</span>
                    </span>
                  </div>

                  <div className="p-3 rounded-2xl bg-slate-50/90 border border-slate-200/70">
                    <span className="text-slate-500 font-bold text-[10px] uppercase tracking-wider block">
                      Session Health
                    </span>
                    <span className="font-bold text-emerald-700 font-mono mt-1 block">
                      {s.sessionHealth || '100% Optimal'}
                    </span>
                  </div>

                  <div className="p-3 rounded-2xl bg-slate-50/90 border border-slate-200/70">
                    <span className="text-slate-500 font-bold text-[10px] uppercase tracking-wider block">
                      Messages Processed
                    </span>
                    <span className="font-extrabold text-blue-700 font-mono tabular-nums mt-1 block">
                      {s.processedMessagesCount}
                    </span>
                  </div>

                  <div className="p-3 rounded-2xl bg-slate-50/90 border border-slate-200/70">
                    <span className="text-slate-500 font-bold text-[10px] uppercase tracking-wider block">
                      Commands Executed
                    </span>
                    <span className="font-extrabold text-indigo-700 font-mono tabular-nums mt-1 block">
                      {s.executedCommandsCount}
                    </span>
                  </div>
                </div>

                {/* Timestamps */}
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-medium text-slate-500 pt-1 border-t border-slate-200/60">
                  <div className="flex items-center gap-1.5 font-mono tabular-nums">
                    <Clock className="w-3.5 h-3.5 text-blue-600" />
                    <span>
                      Connected:{' '}
                      {s.connectedAt ? new Date(s.connectedAt).toLocaleString() : 'N/A'}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 font-mono tabular-nums">
                    <Activity className="w-3.5 h-3.5 text-emerald-600" />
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
