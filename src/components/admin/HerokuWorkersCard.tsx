import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  Server,
  Plus,
  RefreshCw,
  Trash2,
  CheckCircle2,
  AlertCircle,
  Loader2,
  ExternalLink,
  Layers,
  Zap,
  Cpu,
  Gauge,
  CloudUpload,
  CloudDownload,
  Download,
  Upload,
  ShieldCheck,
  AlertTriangle,
  Database,
  Copy,
  GitBranch,
} from 'lucide-react';
import { apiFetch } from '../../config/backendUrl';
import type { CloudVaultStatusInfo } from '../../types.ts';

interface ClusterWorkerNode {
  id: string;
  name: string;
  url: string;
  isLocal: boolean;
  online: boolean;
  latencyMs: number | null;
  activeSessions: number;
  maxSessions: number;
  memoryUsageMb: number | null;
  detectedRamMb: number | null;
  provider: string;
  loadRatio: number;
  lastCheckedAt: number;
  error?: string;
  registeredSessions?: number | null;
  syncHash?: string | null;
  customCommandsCount?: number | null;
  totalCommandsCount?: number | null;
  inSync?: boolean | null;
  syncError?: string | null;
  lastSyncedAt?: number | null;
}

interface AdminClusterSnapshot {
  primarySyncHash?: string | null;
  outOfSyncCount?: number;
  cloudVault?: CloudVaultStatusInfo;
  backedUpWorkerCount?: number;
  backedUpWorkerSessions?: number;
  localNode: {
    id: string;
    name: string;
    provider: string;
    detectedRamMb: number;
    detectedRamLabel?: string;
    dynoName?: string;
    memoryUsageMb: number;
    heapUsedMb: number;
    memoryPressure: string;
    activeSessions: number;
    maxSessions: number;
    registeredSessions?: number;
    syncHash?: string | null;
  };
  workers: ClusterWorkerNode[];
  onlineWorkerCount?: number;
  totalNodesOnline?: number;
  totalClusterCapacity: number;
  totalClusterActiveSessions: number;
  strategy: 'least_loaded' | 'fill_local_first' | string;
  workerUrlsRaw: string;
}

interface HerokuWorkersCardProps {
  token: string;
  primaryAppUrl?: string;
}

function formatCompactRam(ramMb: number | null | undefined): string {
  if (!ramMb || ramMb <= 0) return '—';
  if (ramMb >= 1024) {
    const gb = ramMb / 1024;
    return `${Number.isInteger(gb) ? gb : gb.toFixed(1)} GB`;
  }
  return `${Math.round(ramMb)} MB`;
}

function normalizeUrlClient(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const u = new URL(withProto);
    if (!u.hostname || !u.hostname.includes('.') || u.hostname.includes(' ')) return '';
    return `${u.protocol}//${u.host}`.replace(/\/+$/, '');
  } catch {
    return '';
  }
}

export const HerokuWorkersCard: React.FC<HerokuWorkersCardProps> = ({
  token,
  primaryAppUrl,
}) => {
  const [cluster, setCluster] = useState<AdminClusterSnapshot | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isBusy, setIsBusy] = useState(false);
  const [newWorkerUrl, setNewWorkerUrl] = useState('');
  const [bulkMode, setBulkMode] = useState(false);
  const [bulkText, setBulkText] = useState('');
  const backupFileInputRef = useRef<HTMLInputElement | null>(null);
  const [feedback, setFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  const fetchCluster = useCallback(async () => {
    try {
      const res = await apiFetch('/api/admin/cluster', {
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
        },
      });
      if (res.ok) {
        const json = await res.json();
        if (json.success && json.data) {
          setCluster(json.data);
          setBulkText(json.data.workerUrlsRaw || '');
        }
      }
    } catch {
      // handled gracefully
    } finally {
      setIsLoading(false);
    }
  }, [token]);

  useEffect(() => {
    fetchCluster();
  }, [fetchCluster]);

  const syncWorkers = async (
    payload: { workerUrls?: string; strategy?: string },
    successMsg: string
  ): Promise<boolean> => {
    setIsBusy(true);
    setFeedback(null);
    try {
      const res = await apiFetch('/api/admin/cluster/probe', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
        },
        body: JSON.stringify(payload),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success || !json.data) {
        throw new Error(json.error || `Failed to save worker servers (HTTP ${res.status}).`);
      }
      setCluster(json.data);
      setBulkText(json.data.workerUrlsRaw || '');
      setFeedback({ type: 'success', text: successMsg });
      return true;
    } catch (err: any) {
      setFeedback({
        type: 'error',
        text: err?.message || 'Could not save worker server.',
      });
      return false;
    } finally {
      setIsBusy(false);
    }
  };

  const handleMigrateFromGist = async () => {
    setIsBusy(true);
    setFeedback(null);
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
        throw new Error(json.error || `Failed to migrate from GitHub Gist (HTTP ${res.status}).`);
      }
      if (json.data?.cluster) {
        setCluster(json.data.cluster);
      }
      setFeedback({
        type: json.migrated ? 'success' : 'error',
        text: json.message || 'GitHub Gist migration completed.',
      });
    } catch (err: any) {
      setFeedback({
        type: 'error',
        text: err?.message || 'Could not migrate from GitHub Gist.',
      });
    } finally {
      setIsBusy(false);
    }
  };

  const handleMigrateToSupabase = async () => {
    setIsBusy(true);
    setFeedback(null);
    try {
      const res = await apiFetch('/api/admin/cluster/migrate-supabase', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
        },
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        throw new Error(json.error || `Failed to migrate data to Supabase (HTTP ${res.status}).`);
      }
      if (json.data?.cluster) {
        setCluster(json.data.cluster);
      }
      setFeedback({
        type: json.migrated ? 'success' : 'error',
        text: json.message || 'Supabase migration completed.',
      });
    } catch (err: any) {
      setFeedback({
        type: 'error',
        text: err?.message || 'Could not migrate data to Supabase.',
      });
    } finally {
      setIsBusy(false);
    }
  };

  const handleCopySupabaseSql = async () => {
    setIsBusy(true);
    setFeedback(null);
    try {
      const res = await apiFetch('/api/admin/cluster/supabase-setup', {
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
        },
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success || !json.data?.sql) {
        throw new Error(json.error || 'Could not load Supabase Setup SQL.');
      }
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(json.data.sql);
      }
      const health = json.data.health;
      setFeedback({
        type: 'success',
        text: health?.connected && !health?.needsTableSetup
          ? `Supabase connected (${health.latencyMs}ms) & Setup SQL copied!`
          : 'Supabase Setup SQL copied! Paste & Run once in Supabase -> SQL Editor, then click Migrate / Backup.',
      });
    } catch (err: any) {
      setFeedback({
        type: 'error',
        text: err?.message || 'Could not copy Supabase Setup SQL.',
      });
    } finally {
      setIsBusy(false);
    }
  };

  const handleAddWorker = async () => {
    const clean = normalizeUrlClient(newWorkerUrl);
    if (!clean) {
      setFeedback({
        type: 'error',
        text: 'Please enter a valid Heroku App URL (e.g. https://aligillani-node2.herokuapp.com).',
      });
      return;
    }

    const normalizedPrimary = normalizeUrlClient(primaryAppUrl || '');
    if (normalizedPrimary && clean.toLowerCase() === normalizedPrimary.toLowerCase()) {
      setFeedback({
        type: 'error',
        text: 'This is already your Primary Server (Server 1). Enter a separate Heroku worker app URL.',
      });
      return;
    }

    const existing = (cluster?.workers || []).map((w) => w.url);
    if (existing.some((u) => u.toLowerCase() === clean.toLowerCase())) {
      setFeedback({
        type: 'error',
        text: 'This Heroku worker URL is already in your server pool.',
      });
      return;
    }

    const updatedRaw = [...existing, clean].join('\n');
    const ok = await syncWorkers(
      { workerUrls: updatedRaw },
      `Saved & connected (${clean.replace(/^https?:\/\//, '')}).`
    );
    if (ok) {
      setNewWorkerUrl('');
    }
  };

  const handleRemoveWorker = async (urlToRemove: string) => {
    const remaining = (cluster?.workers || [])
      .map((w) => w.url)
      .filter((u) => u.toLowerCase() !== urlToRemove.toLowerCase());
    await syncWorkers(
      { workerUrls: remaining.join('\n') },
      'Worker server permanently removed & synced.'
    );
  };

  const handleSaveBulk = async () => {
    await syncWorkers(
      { workerUrls: bulkText },
      'Heroku worker list saved & probed live!'
    );
    setBulkMode(false);
  };

  const handleStrategyChange = async (strategy: 'least_loaded' | 'fill_local_first') => {
    await syncWorkers(
      { strategy },
      strategy === 'least_loaded'
        ? 'Routing set to Smart Least-Loaded (fastest balance).'
        : 'Routing set to Fill Primary Server First.'
    );
  };

  const handleRefreshAll = async () => {
    await syncWorkers({}, 'All Heroku servers re-checked live.');
  };

  const handleSyncCommandsAll = async () => {
    setIsBusy(true);
    setFeedback(null);
    try {
      const res = await apiFetch('/api/admin/cluster/sync', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
        },
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        throw new Error(json.error || `Failed to sync commands (HTTP ${res.status}).`);
      }
      if (json.data?.cluster) {
        setCluster(json.data.cluster);
      }
      setFeedback({
        type: (json.data?.failedCount ?? 0) > 0 ? 'error' : 'success',
        text: json.message || 'Commands & settings synced to worker servers.',
      });
    } catch (err: any) {
      setFeedback({
        type: 'error',
        text: err?.message || 'Could not sync commands & settings to workers.',
      });
    } finally {
      setIsBusy(false);
    }
  };

  const handleBackupAllServers = async () => {
    setIsBusy(true);
    setFeedback(null);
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
        throw new Error(json.error || `Failed to back up sessions (HTTP ${res.status}).`);
      }
      if (json.data?.cluster) {
        setCluster(json.data.cluster);
      }
      setFeedback({
        type: 'success',
        text: json.message || 'Backed up all server sessions cleanly.',
      });
    } catch (err: any) {
      setFeedback({
        type: 'error',
        text: err?.message || 'Could not back up server sessions.',
      });
    } finally {
      setIsBusy(false);
    }
  };

  const handleRestoreFromVault = async () => {
    setIsBusy(true);
    setFeedback(null);
    try {
      const res = await apiFetch('/api/admin/cluster/restore-vault', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
        },
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        throw new Error(json.error || `Failed to restore from Cloud Vault (HTTP ${res.status}).`);
      }
      if (json.data?.cluster) {
        setCluster(json.data.cluster);
        setBulkText(json.data.cluster.workerUrlsRaw || '');
      }
      setFeedback({
        type: json.restored ? 'success' : 'error',
        text: json.message || 'Cloud Vault restore completed.',
      });
    } catch (err: any) {
      setFeedback({
        type: 'error',
        text: err?.message || 'Could not restore from Cloud Vault.',
      });
    } finally {
      setIsBusy(false);
    }
  };

  const handleVerifyGitHubRepo = async () => {
    setIsBusy(true);
    setFeedback(null);
    try {
      const res = await apiFetch('/api/admin/cluster/github-repo-status', {
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
        },
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        throw new Error(json.error || `GitHub Repo check failed (HTTP ${res.status}).`);
      }
      const health = json.data?.health;
      if (health?.connected && health?.repoExists) {
        const m = health.manifest;
        const summary = m
          ? ` · ${m.sessionCount} session(s), ${m.workerServerCount} worker(s), ${m.tenantCount} creator(s)`
          : health.hasVaultFile
          ? ' · Encrypted vault verified'
          : ' · Ready for first backup';
        setFeedback({
          type: 'success',
          text: `GitHub Repo Vault connected (${health.repo} · ${health.isPrivate ? 'Private' : 'Public'}${summary}).`,
        });
      } else {
        setFeedback({
          type: health?.connected ? 'success' : 'error',
          text: health?.error || 'GitHub Repo Vault check completed.',
        });
      }
    } catch (err: any) {
      setFeedback({
        type: 'error',
        text: err?.message || 'Could not verify GitHub Repo Vault connection.',
      });
    } finally {
      setIsBusy(false);
    }
  };

  const handleExportBackup = async () => {
    setIsBusy(true);
    setFeedback(null);
    try {
      const res = await apiFetch('/api/admin/backup/export', {
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
        },
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success || !json.data) {
        throw new Error(json.error || `Failed to export backup (HTTP ${res.status}).`);
      }
      const blob = new Blob([JSON.stringify(json.data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `alixbot-full-backup-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setFeedback({
        type: 'success',
        text: 'Full backup downloaded (settings, added servers, commands, tenants & sessions).',
      });
    } catch (err: any) {
      setFeedback({
        type: 'error',
        text: err?.message || 'Could not export backup.',
      });
    } finally {
      setIsBusy(false);
    }
  };

  const handleImportBackupFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setIsBusy(true);
    setFeedback(null);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const res = await apiFetch('/api/admin/backup/import', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
        },
        body: JSON.stringify({ backup: parsed }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        throw new Error(json.error || `Failed to import backup (HTTP ${res.status}).`);
      }
      if (json.data?.cluster) {
        setCluster(json.data.cluster);
        setBulkText(json.data.cluster.workerUrlsRaw || '');
      }
      setFeedback({
        type: 'success',
        text: json.message || 'Full backup imported & restored successfully.',
      });
    } catch (err: any) {
      setFeedback({
        type: 'error',
        text: err?.message || 'Invalid backup JSON file or import failed.',
      });
    } finally {
      setIsBusy(false);
    }
  };

  const localNode = cluster?.localNode;
  const workers = cluster?.workers || [];
  const onlineWorkersCount = workers.filter((w) => w.online).length;
  const totalOnlineNodes = 1 + onlineWorkersCount;
  const currentStrategy =
    cluster?.strategy === 'fill_local_first' ? 'fill_local_first' : 'least_loaded';

  const localRatio = localNode
    ? Math.min(100, Math.round((localNode.activeSessions / Math.max(1, localNode.maxSessions)) * 100))
    : 0;

  return (
    <section
      aria-label="Heroku Worker Servers"
      className="exec-glass rounded-2xl sm:rounded-3xl p-4 sm:p-6 space-y-4 sm:space-y-5"
    >
      {/* Top Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3.5 border-b border-slate-200/80">
        <div className="flex items-start sm:items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-xl exec-navy flex items-center justify-center shrink-0 shadow-xs">
            <Server className="w-5 h-5 text-blue-400" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm sm:text-base font-extrabold text-slate-950 tracking-tight">
                Heroku Worker Servers
              </h3>
              <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200/90 text-emerald-700 text-[10px] font-bold">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                <span>Auto Load Balancer &amp; Sync</span>
              </span>
            </div>
            <p className="text-xs text-slate-600 font-medium mt-0.5 leading-relaxed">
              Add extra Heroku apps to automatically split WhatsApp pairings and sync commands &amp; settings live across all servers.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {workers.length > 0 && (
            <button
              type="button"
              onClick={handleSyncCommandsAll}
              disabled={isBusy || isLoading}
              className="exec-emerald-btn px-3.5 py-2 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 shrink-0 min-h-[38px]"
            >
              {isBusy ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Zap className="w-3.5 h-3.5" />
              )}
              <span>Sync Commands</span>
            </button>
          )}
          {cluster?.cloudVault?.provider === 'supabase' &&
            (cluster.cloudVault.hasLegacyUpstashRedis || cluster.cloudVault.hasLegacyGitHubToken) && (
              <button
                type="button"
                onClick={handleMigrateToSupabase}
                disabled={isBusy || isLoading}
                className="exec-emerald-btn px-3.5 py-2 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 shrink-0 min-h-[38px]"
              >
                <Database className="w-3.5 h-3.5" />
                <span>
                  {cluster.cloudVault.lastMigratedFrom === 'upstash'
                    ? 'Re-Sync Redis → Supabase'
                    : 'Migrate Redis → Supabase'}
                </span>
              </button>
            )}
          {cluster?.cloudVault?.provider === 'supabase' && (
            <button
              type="button"
              onClick={handleCopySupabaseSql}
              disabled={isBusy || isLoading}
              className="exec-util-btn px-3.5 py-2 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 shrink-0 min-h-[38px]"
              title="Copy 1-click Supabase table SQL & test live Supabase connection"
            >
              <Copy className="w-3.5 h-3.5 text-emerald-600" />
              <span>Supabase SQL</span>
            </button>
          )}
          {cluster?.cloudVault?.provider === 'upstash' &&
            cluster.cloudVault.hasLegacyGitHubToken && (
              <button
                type="button"
                onClick={handleMigrateFromGist}
                disabled={isBusy || isLoading}
                className="exec-emerald-btn px-3.5 py-2 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 shrink-0 min-h-[38px]"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>
                  {cluster.cloudVault.lastMigratedFrom === 'github-gist'
                    ? 'Re-Sync Gist'
                    : 'Migrate from Gist'}
                </span>
              </button>
            )}
          {(cluster?.cloudVault?.provider === 'github-repo' ||
            cluster?.cloudVault?.githubMirrorConfigured) && (
            <button
              type="button"
              onClick={handleVerifyGitHubRepo}
              disabled={isBusy || isLoading}
              className="exec-util-btn px-3.5 py-2 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 shrink-0 min-h-[38px]"
              title="Verify live GitHub Private Repo Vault access & permissions"
            >
              <GitBranch className="w-3.5 h-3.5 text-emerald-600" />
              <span>Verify GitHub Repo</span>
            </button>
          )}
          <button
            type="button"
            onClick={handleBackupAllServers}
            disabled={isBusy || isLoading}
            className="exec-util-btn px-3.5 py-2 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 shrink-0 min-h-[38px]"
          >
            <CloudUpload className="w-3.5 h-3.5 text-emerald-600" />
            <span>Backup All Servers</span>
          </button>
          {cluster?.cloudVault?.configured && (
            <button
              type="button"
              onClick={handleRestoreFromVault}
              disabled={isBusy || isLoading}
              className="exec-util-btn px-3.5 py-2 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 shrink-0 min-h-[38px]"
            >
              <CloudDownload className="w-3.5 h-3.5 text-indigo-600" />
              <span>Restore Vault</span>
            </button>
          )}
          <button
            type="button"
            onClick={handleExportBackup}
            disabled={isBusy || isLoading}
            className="exec-util-btn px-3.5 py-2 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 shrink-0 min-h-[38px]"
            title="Download full JSON backup of settings, servers, commands, tenants & sessions"
          >
            <Download className="w-3.5 h-3.5 text-slate-700" />
            <span>Export JSON</span>
          </button>
          <button
            type="button"
            onClick={() => backupFileInputRef.current?.click()}
            disabled={isBusy || isLoading}
            className="exec-util-btn px-3.5 py-2 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 shrink-0 min-h-[38px]"
            title="Restore settings, servers, commands, tenants & sessions from a backup JSON file"
          >
            <Upload className="w-3.5 h-3.5 text-slate-700" />
            <span>Import JSON</span>
          </button>
          <input
            ref={backupFileInputRef}
            type="file"
            accept="application/json,.json"
            onChange={handleImportBackupFile}
            className="hidden"
            aria-label="Import backup JSON file"
          />
          <button
            type="button"
            onClick={handleRefreshAll}
            disabled={isBusy || isLoading}
            className="exec-util-btn px-3.5 py-2 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 shrink-0 min-h-[38px]"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-blue-600 ${isBusy ? 'animate-spin' : ''}`} />
            <span>{isBusy ? 'Checking...' : 'Check All'}</span>
          </button>
        </div>
      </div>

      {/* Redeploy Persistence Status Strip */}
      {cluster?.cloudVault && (() => {
        const cv = cluster.cloudVault;
        const isMigrated =
          cv.lastMigratedFrom === 'upstash' ||
          cv.lastMigratedFrom === 'github-gist' ||
          cv.migrationStatus === 'migrated';
        const migratedFromLabel =
          cv.lastMigratedFrom === 'upstash' ? 'Upstash Redis' : 'GitHub Gist';
        const providerLabel =
          cv.provider === 'supabase'
            ? 'Supabase PostgreSQL'
            : cv.provider === 'github-repo'
            ? 'GitHub Private Repo'
            : cv.provider === 'upstash'
            ? 'Upstash Redis'
            : cv.provider === 'github-gist'
            ? 'GitHub Gist'
            : cv.provider === 'custom-url'
            ? 'Custom Cloud Vault'
            : cv.provider;
        const needsSetupWarning = cv.provider === 'supabase' && cv.supabaseNeedsTable;
        const hasDualMirror = Boolean(cv.githubMirrorConfigured && cv.provider !== 'github-repo');
        return (
          <div
            className={`p-3 rounded-xl border text-[11px] flex items-start sm:items-center gap-2.5 ${
              cv.configured && !needsSetupWarning
                ? 'bg-emerald-50/80 border-emerald-200/80 text-emerald-900'
                : 'bg-amber-50/90 border-amber-200/90 text-amber-900'
            }`}
          >
            {cv.configured && !needsSetupWarning ? (
              <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5 sm:mt-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5 sm:mt-0" />
            )}
            <div className="min-w-0 leading-relaxed space-y-0.5">
              {cv.configured ? (
                <>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-extrabold">
                      {needsSetupWarning
                        ? 'Supabase Table Setup Needed:'
                        : `Redeploy Protection Active (${providerLabel}):`}
                    </span>
                    <span>
                      {needsSetupWarning
                        ? 'Click "Supabase SQL" above, paste & run it once in Supabase -> SQL Editor, then click Backup All Servers.'
                        : `Server 1 + all worker server sessions (${cluster.backedUpWorkerSessions ?? 0} worker session(s) backed up), custom commands & user accounts auto-restore cleanly on every code deploy.`}
                    </span>
                    {hasDualMirror && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-100 border border-emerald-300 text-emerald-900 text-[10px] font-extrabold">
                        <GitBranch className="w-3 h-3 shrink-0" />
                        <span>Dual-Mirror: {cv.githubRepo || 'GitHub Repo'}</span>
                      </span>
                    )}
                    {cv.provider === 'github-repo' && cv.githubRepo && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-100/80 border border-emerald-300/80 text-emerald-900 text-[10px] font-mono font-bold">
                        <GitBranch className="w-3 h-3 shrink-0" />
                        <span>
                          {cv.githubRepo}
                          {cv.githubBranch ? ` · ${cv.githubBranch}` : ''}
                        </span>
                      </span>
                    )}
                    {isMigrated && (
                      <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-emerald-100 border border-emerald-300/80 text-emerald-800 text-[10px] font-extrabold">
                        Migrated from {migratedFromLabel}
                      </span>
                    )}
                    {cv.provider === 'supabase' && !isMigrated && cv.hasLegacyUpstashRedis && !needsSetupWarning && (
                      <span
                        className={`inline-flex items-center px-2 py-0.5 rounded-md border text-[10px] font-bold ${
                          cv.migrationStatus === 'legacy_redis_unreachable' || cv.migrationStatus === 'failed'
                            ? 'bg-amber-50 border-amber-200 text-amber-800'
                            : cv.migrationStatus === 'no_legacy_redis'
                            ? 'bg-emerald-100/70 border-emerald-200 text-emerald-800'
                            : 'bg-blue-50 border-blue-200 text-blue-800'
                        }`}
                      >
                        {cv.migrationStatus === 'legacy_redis_unreachable'
                          ? 'Old Redis Inactive · Remove Old Vars'
                          : cv.migrationStatus === 'no_legacy_redis'
                          ? 'No Old Redis Data · Safe to Remove'
                          : cv.migrationStatus === 'failed'
                          ? 'Redis Check Needs Attention'
                          : 'Redis Ready to Migrate'}
                      </span>
                    )}
                    {cv.provider === 'supabase' && !isMigrated && !cv.hasLegacyUpstashRedis && !needsSetupWarning && (
                      <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-emerald-100/70 border border-emerald-200 text-emerald-800 text-[10px] font-bold">
                        Pure Supabase (500MB)
                      </span>
                    )}
                    {cv.provider === 'upstash' && !isMigrated && cv.hasLegacyGitHubToken && (
                      <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-blue-50 border border-blue-200 text-blue-800 text-[10px] font-bold">
                        {cv.migrationStatus === 'failed'
                          ? 'Gist Migration Retry Needed'
                          : cv.migrationStatus === 'no_legacy_gist'
                          ? 'No Legacy Gist Found'
                          : 'Gist Ready to Migrate'}
                      </span>
                    )}
                    {cv.provider === 'upstash' && !isMigrated && !cv.hasLegacyGitHubToken && (
                      <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-emerald-100/70 border border-emerald-200 text-emerald-800 text-[10px] font-bold">
                        Pure Upstash Redis
                      </span>
                    )}
                  </div>
                  {cv.migrationMessage && (
                    <p
                      className={`text-[11px] font-semibold ${
                        cv.migrationStatus === 'legacy_redis_unreachable' || cv.migrationStatus === 'failed'
                          ? 'text-amber-800'
                          : 'text-emerald-900/90'
                      }`}
                    >
                      {cv.migrationMessage}
                    </p>
                  )}
                </>
              ) : (
                <span>
                  <span className="font-extrabold">Cloud Vault Not Configured on Server 1:</span>{' '}
                  Set <code className="font-mono font-bold">GITHUB_TOKEN</code> +{' '}
                  <code className="font-mono font-bold">GITHUB_BACKUP_REPO</code> (e.g.{' '}
                  <code className="font-mono">username/alixbot-vault-backup</code> — auto-created private, free forever) or{' '}
                  <code className="font-mono font-bold">SUPABASE_URL</code> +{' '}
                  <code className="font-mono font-bold">SUPABASE_SERVICE_ROLE_KEY</code> in Server 1 Heroku Config Vars so all sessions, worker servers, settings &amp; created bots stay permanently safe.
                </span>
              )}
            </div>
          </div>
        );
      })()}

      {/* 4 Live Capacity KPI Pills (2x2 mobile, 4-col desktop) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3">
        <div className="p-3 rounded-xl bg-slate-50/90 border border-slate-200/80 space-y-1 min-w-0">
          <div className="flex items-center justify-between gap-1 text-[10px] font-bold uppercase tracking-wider text-slate-500">
            <span className="truncate">Online Servers</span>
            <Layers className="w-3.5 h-3.5 text-blue-600 shrink-0" />
          </div>
          <div className="text-lg sm:text-xl font-extrabold text-slate-950 font-mono tabular-nums leading-tight">
            {isLoading ? '—' : totalOnlineNodes}
            <span className="text-xs font-semibold text-slate-500 ml-1">
              / {1 + workers.length}
            </span>
          </div>
        </div>

        <div className="p-3 rounded-xl bg-slate-50/90 border border-slate-200/80 space-y-1 min-w-0">
          <div className="flex items-center justify-between gap-1 text-[10px] font-bold uppercase tracking-wider text-slate-500">
            <span className="truncate">Total Capacity</span>
            <Gauge className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
          </div>
          <div className="text-lg sm:text-xl font-extrabold text-slate-950 font-mono tabular-nums leading-tight">
            {isLoading ? '—' : cluster?.totalClusterActiveSessions ?? 0}
            <span className="text-xs font-semibold text-emerald-700 ml-1">
              / {cluster?.totalClusterCapacity ?? 0}
            </span>
          </div>
        </div>

        <div className="p-3 rounded-xl bg-slate-50/90 border border-slate-200/80 space-y-1 min-w-0">
          <div className="flex items-center justify-between gap-1 text-[10px] font-bold uppercase tracking-wider text-slate-500">
            <span className="truncate">Primary RAM</span>
            <Cpu className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
          </div>
          <div className="text-sm sm:text-base font-extrabold text-slate-950 font-mono tabular-nums leading-tight truncate">
            {isLoading
              ? '—'
              : formatCompactRam(localNode?.detectedRamMb)}
            {localNode && (
              <span className="block text-[10px] font-semibold text-slate-500">
                {localNode.memoryUsageMb} MB used
              </span>
            )}
          </div>
        </div>

        <div className="p-3 rounded-xl bg-slate-50/90 border border-slate-200/80 space-y-1 min-w-0">
          <div className="flex items-center justify-between gap-1 text-[10px] font-bold uppercase tracking-wider text-slate-500">
            <span className="truncate">Routing Mode</span>
            <Zap className="w-3.5 h-3.5 text-amber-600 shrink-0" />
          </div>
          <div className="text-xs sm:text-sm font-extrabold text-blue-700 leading-tight truncate pt-0.5">
            {currentStrategy === 'least_loaded' ? 'Least Loaded' : 'Fill Main First'}
          </div>
        </div>
      </div>

      {/* Add New Worker Input (Quick Single Add + Optional Bulk Paste) */}
      <div className="p-3.5 sm:p-4 rounded-2xl bg-slate-50/90 border border-slate-200/80 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label
            htmlFor="new-heroku-worker-input"
            className="text-[11px] font-extrabold text-slate-700 uppercase tracking-wider"
          >
            {bulkMode ? 'Bulk Add Heroku Worker URLs (One Per Line)' : 'Add New Heroku Worker Server'}
          </label>
          <button
            type="button"
            onClick={() => setBulkMode((v) => !v)}
            className="text-[11px] font-bold text-blue-700 hover:text-blue-900 underline underline-offset-2 cursor-pointer"
          >
            {bulkMode ? 'Single URL Input' : 'Bulk Paste Multiple URLs'}
          </button>
        </div>

        {bulkMode ? (
          <div className="space-y-2.5">
            <textarea
              id="new-heroku-worker-input"
              rows={4}
              value={bulkText}
              onChange={(e) => setBulkText(e.target.value)}
              placeholder={'https://aligillani-node2.herokuapp.com\nhttps://aligillani-node3.herokuapp.com'}
              className="exec-input w-full px-3.5 py-2.5 rounded-xl text-xs font-mono font-semibold resize-y"
            />
            <div className="flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setBulkMode(false)}
                className="exec-util-btn px-3.5 py-2 rounded-xl text-xs font-bold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isBusy}
                onClick={handleSaveBulk}
                className="exec-emerald-btn px-4 py-2 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {isBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
                <span>Save &amp; Connect All</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              id="new-heroku-worker-input"
              type="text"
              inputMode="url"
              value={newWorkerUrl}
              onChange={(e) => {
                setNewWorkerUrl(e.target.value);
                if (feedback) setFeedback(null);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  handleAddWorker();
                }
              }}
              placeholder="https://aligillani-node2-xxxx.herokuapp.com"
              className="exec-input flex-1 px-3.5 py-2.5 rounded-xl text-xs font-mono font-semibold min-w-0"
            />
            <button
              type="button"
              disabled={isBusy || !newWorkerUrl.trim()}
              onClick={handleAddWorker}
              className="exec-emerald-btn px-4 py-2.5 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 shrink-0 min-h-[40px]"
            >
              {isBusy ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Plus className="w-4 h-4" />
              )}
              <span>Add &amp; Connect</span>
            </button>
          </div>
        )}

        <p className="text-[11px] text-slate-500 font-medium leading-relaxed">
          Tip: Deploy the same GitHub repo to extra Heroku worker apps, set the same <code className="font-mono text-slate-700 font-bold">ADMIN_PASSWORD</code> across all apps, and set <code className="font-mono text-slate-700 font-bold">GITHUB_TOKEN</code> + <code className="font-mono text-slate-700 font-bold">GITHUB_BACKUP_REPO</code> (or Supabase/Upstash) only on <span className="font-bold text-slate-700">Server 1</span> (keep GitHub/Redis/DB vault vars unset on workers). Server 1 automatically backs up and restores every worker server&apos;s paired sessions after redeploys!
        </p>
      </div>

      {/* Feedback Banner */}
      {feedback && (
        <div
          className={`p-3 rounded-xl border text-xs font-semibold flex items-center gap-2 ${
            feedback.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}
        >
          {feedback.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
          ) : (
            <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
          )}
          <span className="break-words min-w-0">{feedback.text}</span>
        </div>
      )}

      {/* Server Pool List: Node 1 (Primary) + All Remote Workers */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between text-[11px] font-extrabold uppercase tracking-wider text-slate-500 px-0.5">
          <span>Active Server Pool ({1 + workers.length})</span>
          <span className="font-mono">24/7 Keep-Alive Active</span>
        </div>

        {/* Node 1: Primary Server */}
        {localNode && (
          <div className="p-3.5 rounded-2xl bg-white border border-blue-200/80 shadow-2xs space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" />
                <span className="text-xs font-extrabold text-slate-950 truncate">
                  Node 1 · Primary ({localNode.provider})
                </span>
                <span className="px-2 py-0.5 rounded-md bg-blue-50 border border-blue-200/70 text-blue-700 text-[10px] font-bold shrink-0">
                  MAIN
                </span>
              </div>
              <div className="flex items-center gap-1.5 text-[11px] font-mono font-bold tabular-nums shrink-0">
                <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700">
                  {formatCompactRam(localNode.detectedRamMb)}
                </span>
                <span className="px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 border border-emerald-200/70">
                  {localNode.activeSessions} / {localNode.maxSessions}
                </span>
              </div>
            </div>
            <div className="w-full h-1.5 rounded-full bg-slate-100 overflow-hidden">
              <div
                className="h-full rounded-full bg-blue-600 transition-all"
                style={{ width: `${Math.max(4, localRatio)}%` }}
              />
            </div>
          </div>
        )}

        {/* Remote Heroku Worker Nodes */}
        {workers.length === 0 ? (
          <div className="p-4 rounded-2xl bg-slate-50/80 border border-dashed border-slate-300 text-center text-xs text-slate-500 font-medium">
            No extra worker servers added yet. Paste a Heroku app URL above to scale capacity immediately.
          </div>
        ) : (
          workers.map((w, idx) => {
            const pct = Math.min(
              100,
              Math.round((w.activeSessions / Math.max(1, w.maxSessions)) * 100)
            );
            const cleanHost = w.url.replace(/^https?:\/\//i, '');
            return (
              <div
                key={w.url}
                className={`p-3.5 rounded-2xl bg-white border shadow-2xs space-y-2 ${
                  w.online ? 'border-slate-200/90' : 'border-rose-200/90 bg-rose-50/30'
                }`}
              >
                <div className="flex items-start sm:items-center justify-between gap-2">
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`w-2 h-2 rounded-full shrink-0 ${
                          w.online ? 'bg-emerald-500' : 'bg-rose-500'
                        }`}
                      />
                      <span className="text-xs font-extrabold text-slate-950">
                        Worker #{idx + 2}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-md text-[10px] font-bold border ${
                          w.online
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200/80'
                            : 'bg-rose-50 text-rose-700 border-rose-200/80'
                        }`}
                      >
                        {w.online ? 'ONLINE' : 'OFFLINE'}
                      </span>
                      {w.online && w.latencyMs !== null && (
                        <span className="px-1.5 py-0.5 rounded-md bg-slate-100 text-slate-700 text-[10px] font-mono font-bold tabular-nums">
                          {w.latencyMs}ms
                        </span>
                      )}
                      {w.online && w.inSync === true && (
                        <span className="px-2 py-0.5 rounded-md bg-blue-50 text-blue-700 border border-blue-200/80 text-[10px] font-bold">
                          Commands Synced
                        </span>
                      )}
                      {w.online && w.inSync === false && (
                        <span className="px-2 py-0.5 rounded-md bg-amber-50 text-amber-800 border border-amber-200/80 text-[10px] font-bold">
                          Sync Needed
                        </span>
                      )}
                    </div>
                    <a
                      href={w.url}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-[11px] font-mono font-semibold text-blue-700 hover:underline break-all"
                    >
                      <span>{cleanHost}</span>
                      <ExternalLink className="w-3 h-3 shrink-0" />
                    </a>
                    {!w.online && w.error && (
                      <p className="text-[11px] text-rose-700 font-medium break-words">
                        {w.error}
                      </p>
                    )}
                    {w.online && w.syncError && (
                      <p className="text-[11px] text-amber-800 font-medium break-words">
                        Sync warning: {w.syncError}
                      </p>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {w.online && (
                      <div className="hidden sm:flex items-center gap-1.5 text-[11px] font-mono font-bold tabular-nums">
                        <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700">
                          {formatCompactRam(w.detectedRamMb)}
                        </span>
                        <span className="px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 border border-emerald-200/70">
                          {w.activeSessions} / {w.maxSessions}
                        </span>
                      </div>
                    )}
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => handleRemoveWorker(w.url)}
                      className="w-9 h-9 rounded-xl bg-rose-50 hover:bg-rose-100 border border-rose-200/80 text-rose-600 inline-flex items-center justify-center cursor-pointer disabled:opacity-50 transition-colors"
                      title="Remove worker server"
                      aria-label={`Remove ${cleanHost}`}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {w.online && (
                  <>
                    <div className="flex sm:hidden items-center justify-between text-[11px] font-mono font-bold tabular-nums text-slate-600">
                      <span>RAM: {formatCompactRam(w.detectedRamMb)}</span>
                      <span className="text-emerald-700">
                        {w.activeSessions} / {w.maxSessions} sessions
                      </span>
                    </div>
                    <div className="w-full h-1.5 rounded-full bg-slate-100 overflow-hidden">
                      <div
                        className="h-full rounded-full bg-emerald-500 transition-all"
                        style={{ width: `${Math.max(4, pct)}%` }}
                      />
                    </div>
                  </>
                )}
              </div>
            );
          })
        )}
      </div>

      {/* Load Balancing Strategy Switcher */}
      <div className="pt-2 border-t border-slate-200/80 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div>
          <span className="text-xs font-extrabold text-slate-900 block">
            Pairing Routing Strategy
          </span>
          <span className="text-[11px] text-slate-500 font-medium">
            Decides which Heroku server handles each new user pairing request.
          </span>
        </div>

        <div className="grid grid-cols-2 sm:flex items-center gap-1 p-1 rounded-xl bg-slate-100 border border-slate-200/80 shrink-0 text-xs">
          <button
            type="button"
            disabled={isBusy}
            onClick={() => handleStrategyChange('least_loaded')}
            className={`px-3 py-1.5 rounded-lg font-bold transition-colors cursor-pointer disabled:opacity-50 text-center ${
              currentStrategy === 'least_loaded'
                ? 'bg-slate-900 text-white shadow-xs'
                : 'text-slate-600 hover:text-slate-950'
            }`}
          >
            Least Loaded
          </button>
          <button
            type="button"
            disabled={isBusy}
            onClick={() => handleStrategyChange('fill_local_first')}
            className={`px-3 py-1.5 rounded-lg font-bold transition-colors cursor-pointer disabled:opacity-50 text-center ${
              currentStrategy === 'fill_local_first'
                ? 'bg-slate-900 text-white shadow-xs'
                : 'text-slate-600 hover:text-slate-950'
            }`}
          >
            Fill Main First
          </button>
        </div>
      </div>
    </section>
  );
};
