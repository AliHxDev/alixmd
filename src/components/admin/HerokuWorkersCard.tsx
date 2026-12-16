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
  GitBranch,
  Database,
  Copy,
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
  const [supabaseSetupSql, setSupabaseSetupSql] = useState<string | null>(null);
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

  const handleVerifySupabase = async () => {
    setIsBusy(true);
    setFeedback(null);
    setSupabaseSetupSql(null);
    try {
      const res = await apiFetch('/api/admin/cluster/supabase-status', {
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
        },
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        throw new Error(json.error || `Supabase check failed (HTTP ${res.status}).`);
      }
      const health = json.data?.health;
      if (json.data?.cloudVault && cluster) {
        setCluster({ ...cluster, cloudVault: json.data.cloudVault });
      }
      if (health?.needsSqlSetup && health?.setupSql) {
        setSupabaseSetupSql(health.setupSql);
      }
      if (health?.connected && health?.tablesReady) {
        setFeedback({
          type: 'success',
          text: `Supabase connected (${health.mode}${health.hostLabel ? ` · ${health.hostLabel}` : ''}) · ${health.accountCount} Bot Creator account(s), ${health.serverCount} Heroku server(s)${health.latencyMs != null ? ` (${health.latencyMs}ms)` : ''}.`,
        });
      } else {
        setFeedback({
          type: 'error',
          text:
            health?.lastError ||
            (health?.needsSqlSetup
              ? 'Supabase REST reachable, but tables need one-time SQL setup below.'
              : 'Supabase is not configured or unreachable yet.'),
        });
      }
    } catch (err: any) {
      setFeedback({
        type: 'error',
        text: err?.message || 'Could not verify Supabase connection.',
      });
    } finally {
      setIsBusy(false);
    }
  };

  const handleSyncSupabase = async () => {
    setIsBusy(true);
    setFeedback(null);
    setSupabaseSetupSql(null);
    try {
      const res = await apiFetch('/api/admin/cluster/supabase-sync', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
        },
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        throw new Error(json.error || `Supabase sync failed (HTTP ${res.status}).`);
      }
      if (json.data?.cluster) {
        setCluster(json.data.cluster);
      }
      if (json.data?.health?.needsSqlSetup && json.data?.health?.setupSql) {
        setSupabaseSetupSql(json.data.health.setupSql);
      }
      setFeedback({
        type: json.data?.synced ? 'success' : 'error',
        text: json.message || 'Supabase sync completed.',
      });
    } catch (err: any) {
      setFeedback({
        type: 'error',
        text: err?.message || 'Could not sync Bot Creator accounts & servers to Supabase.',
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
      <div className="flex flex-col 2xl:flex-row 2xl:items-center justify-between gap-3 pb-3.5 border-b border-slate-200/80">
        <div className="flex items-start gap-3 min-w-0">
          <div className="w-10 h-10 rounded-xl exec-navy flex items-center justify-center shrink-0 shadow-xs">
            <Server className="w-5 h-5 text-blue-400" />
          </div>
          <div className="min-w-0 flex-1">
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

        <div className="flex flex-wrap items-center gap-2">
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
          {cluster?.cloudVault?.provider === 'github-repo' && (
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
            onClick={handleVerifySupabase}
            disabled={isBusy || isLoading}
            className="exec-util-btn px-3.5 py-2 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 shrink-0 min-h-[38px]"
            title="Verify live Supabase connection for Bot Creator accounts & worker servers"
          >
            <Database className="w-3.5 h-3.5 text-blue-600" />
            <span>Verify Supabase</span>
          </button>
          {cluster?.cloudVault?.supabase?.configured && (
            <button
              type="button"
              onClick={handleSyncSupabase}
              disabled={isBusy || isLoading}
              className="exec-util-btn px-3.5 py-2 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 shrink-0 min-h-[38px]"
              title="Push Bot Creator accounts & added Heroku servers to Supabase now"
            >
              <CloudUpload className="w-3.5 h-3.5 text-blue-600" />
              <span>Sync Supabase</span>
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
          {(cluster?.cloudVault?.configured || cluster?.cloudVault?.supabase?.configured) && (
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

      {/* Hybrid Redeploy Persistence Status Strip (Supabase + GitHub Private Repo) */}
      {cluster?.cloudVault && (() => {
        const cv = cluster.cloudVault;
        const sb = cv.supabase;
        const sbConfigured = Boolean(sb?.configured);
        const anyConfigured = cv.configured || sbConfigured;
        const providerLabel =
          cv.provider === 'github-repo'
            ? 'GitHub Private Repo'
            : cv.provider === 'custom-url'
            ? 'Custom Cloud Vault'
            : cv.provider;
        return (
          <div className="space-y-2.5">
            <div
              className={`p-3 rounded-xl border text-[11px] flex items-start sm:items-center gap-2.5 ${
                anyConfigured
                  ? 'bg-emerald-50/80 border-emerald-200/80 text-emerald-900'
                  : 'bg-amber-50/90 border-amber-200/90 text-amber-900'
              }`}
            >
              {anyConfigured ? (
                <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5 sm:mt-0" />
              ) : (
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5 sm:mt-0" />
              )}
              <div className="min-w-0 leading-relaxed space-y-1">
                {anyConfigured ? (
                  <>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-extrabold">
                        {sb?.incrementalStoreActive
                          ? cv.configured && !cv.githubQuotaExceeded
                            ? 'Hybrid Protection Active (Supabase + GitHub Repo):'
                            : 'Supabase Full Protection Active:'
                          : cv.configured && sbConfigured
                          ? 'Hybrid Protection Active (Supabase + GitHub Repo):'
                          : cv.configured
                          ? `Redeploy Protection Active (${providerLabel}):`
                          : 'Supabase Accounts & Servers Active:'}
                      </span>
                      <span>
                        {sb?.incrementalStoreActive
                          ? `Bot Creator accounts (${sb?.accountCount ?? 0}), Heroku servers (${sb?.serverCount ?? workers.length}), WhatsApp sessions (${Math.max(sb?.incrementalSessionCount ?? 0, cluster.backedUpWorkerSessions ?? 0)} synced), settings & custom commands persist directly in Supabase across restarts.`
                          : cv.configured && sbConfigured
                          ? `Bot Creator accounts (${sb?.accountCount ?? 0}) & added Heroku servers (${sb?.serverCount ?? workers.length}) sync to Supabase; WhatsApp sessions (${cluster.backedUpWorkerSessions ?? 0} worker session(s)), autovv/antilink/antisticker/autostatus settings & custom commands persist in ${providerLabel}.`
                          : cv.configured
                          ? `Server 1 + worker server sessions (${cluster.backedUpWorkerSessions ?? 0} worker session(s) backed up), settings & custom commands auto-restore cleanly. Add SUPABASE_DB_URL (or SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY) for dedicated Supabase storage of Bot Creator accounts & servers.`
                          : `Bot Creator accounts (${sb?.accountCount ?? 0}) & Heroku servers (${sb?.serverCount ?? workers.length}) sync to Supabase. Add GITHUB_TOKEN + GITHUB_BACKUP_REPO so WhatsApp sessions & settings also survive redeploys.`}
                      </span>
                      {sbConfigured && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-blue-100/80 border border-blue-300/80 text-blue-900 text-[10px] font-mono font-bold">
                          <Database className="w-3 h-3 shrink-0" />
                          <span>
                            Supabase ({sb?.mode})
                            {sb?.hostLabel ? ` · ${sb.hostLabel}` : ''}
                          </span>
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
                      {cv.lastGithubCommitSha && (
                        <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-white/80 border border-emerald-300/70 text-emerald-900 text-[10px] font-mono font-bold">
                          Commit {cv.lastGithubCommitSha.slice(0, 7)}
                        </span>
                      )}
                    </div>
                    {cv.lastError && !(sb?.incrementalStoreActive && cv.githubQuotaExceeded) && (
                      <p className="text-[11px] font-semibold text-amber-800">
                        GitHub Repo notice: {cv.lastError}
                      </p>
                    )}
                    {sb?.incrementalStoreActive && cv.githubQuotaExceeded && (
                      <p className="text-[11px] font-medium text-emerald-800/90">
                        GitHub mirror paused (repo size quota reached) — Supabase is automatically protecting all WhatsApp sessions, settings &amp; servers.
                      </p>
                    )}
                    {sb?.lastError && (
                      <p className="text-[11px] font-semibold text-amber-800">
                        Supabase notice: {sb.lastError}
                      </p>
                    )}
                  </>
                ) : (
                  <span>
                    <span className="font-extrabold">Hybrid Cloud Vault Not Configured on Server 1:</span>{' '}
                    Set <code className="font-mono font-bold">GITHUB_TOKEN</code> +{' '}
                    <code className="font-mono font-bold">GITHUB_BACKUP_REPO</code> for WhatsApp sessions/settings and{' '}
                    <code className="font-mono font-bold">SUPABASE_DB_URL</code> (or{' '}
                    <code className="font-mono font-bold">SUPABASE_URL</code> +{' '}
                    <code className="font-mono font-bold">SUPABASE_SERVICE_ROLE_KEY</code>) for Bot Creator accounts &amp; Heroku servers.
                  </span>
                )}
              </div>
            </div>

            {supabaseSetupSql && (
              <div className="p-3 rounded-xl bg-slate-900 text-slate-100 border border-slate-700 space-y-2 text-[11px]">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-amber-300">
                    Run once in Supabase SQL Editor (needed only when using REST keys without SUPABASE_DB_URL):
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard?.writeText(supabaseSetupSql);
                      setFeedback({ type: 'success', text: 'Supabase setup SQL copied to clipboard.' });
                    }}
                    className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-600 text-white font-bold inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Copy className="w-3 h-3" />
                    <span>Copy SQL</span>
                  </button>
                </div>
                <pre className="p-2.5 rounded-lg bg-slate-950/90 border border-slate-800 overflow-x-auto font-mono text-[10px] leading-relaxed text-emerald-300">
                  {supabaseSetupSql}
                </pre>
              </div>
            )}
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
          Tip: Deploy the same GitHub repo to extra Heroku worker apps, set the same <code className="font-mono text-slate-700 font-bold">ADMIN_PASSWORD</code> across all apps, and set <code className="font-mono text-slate-700 font-bold">GITHUB_TOKEN</code> + <code className="font-mono text-slate-700 font-bold">GITHUB_BACKUP_REPO</code> + <code className="font-mono text-slate-700 font-bold">SUPABASE_DB_URL</code> only on <span className="font-bold text-slate-700">Server 1</span> (keep vault vars unset on workers). Server 1 persists Bot Creator accounts &amp; worker servers in Supabase while backing up all WhatsApp sessions &amp; settings to GitHub!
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
