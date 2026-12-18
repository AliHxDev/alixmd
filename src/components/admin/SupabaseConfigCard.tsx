import React, { useCallback, useEffect, useState } from 'react';
import {
  Database,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Copy,
  Download,
  RefreshCw,
  CloudUpload,
  Eye,
  EyeOff,
  Trash2,
  ChevronDown,
  ChevronUp,
  ShieldCheck,
  KeyRound,
} from 'lucide-react';
import { apiFetch } from '../../config/backendUrl.ts';
import type { RuntimeSupabaseConfigInfo, SupabaseHealthProbeResult } from '../../types.ts';

interface SupabaseConfigCardProps {
  token: string;
  onConfigured?: () => void;
}

export const SupabaseConfigCard: React.FC<SupabaseConfigCardProps> = ({
  token,
  onConfigured,
}) => {
  const [config, setConfig] = useState<RuntimeSupabaseConfigInfo | null>(null);
  const [health, setHealth] = useState<SupabaseHealthProbeResult | null>(null);
  const [setupSql, setSetupSql] = useState<string>('');
  const [activeSessions, setActiveSessions] = useState<number>(0);

  const [supabaseUrl, setSupabaseUrl] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [dbUrl, setDbUrl] = useState('');
  const [scope, setScope] = useState('primary');

  const [showApiKey, setShowApiKey] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [showSql, setShowSql] = useState(false);

  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const [isTesting, setIsTesting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const loadConfig = useCallback(async (showSpinner = false, retryCount = 0) => {
    if (showSpinner) setIsLoading(true);
    try {
      const res = await apiFetch('/api/admin/supabase/config', {
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
        },
        signal: typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
          ? AbortSignal.timeout(16_000)
          : undefined,
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success || !json.data) {
        if ((res.status >= 500 || res.status === 0) && retryCount < 1) {
          setTimeout(() => {
            void loadConfig(false, retryCount + 1);
          }, 800);
          return;
        }
        throw new Error(json?.error || `Failed to load Supabase status (HTTP ${res.status})`);
      }
      const cfg: RuntimeSupabaseConfigInfo = json.data.config;
      const h: SupabaseHealthProbeResult = json.data.health;
      setLoadError(null);
      setConfig(cfg);
      setHealth(h);
      setSetupSql(json.data.setupSql || h?.setupSql || '');
      setActiveSessions(Number(json.data.totalActiveSessions || 0));
      setSupabaseUrl(cfg.supabaseUrl || '');
      setScope(cfg.scope || 'primary');
      if (h?.needsSqlSetup) {
        setShowSql(true);
      }
      setIsLoading(false);
    } catch (err: any) {
      if (retryCount < 1) {
        setTimeout(() => {
          void loadConfig(false, retryCount + 1);
        }, 800);
        return;
      }
      setLoadError(err?.message || 'Could not reach server to check Supabase status.');
      setIsLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void loadConfig(true);
  }, [loadConfig]);

  const handleSaveAndConnect = async () => {
    setFeedback(null);
    const trimmedUrl = supabaseUrl.trim();
    const trimmedKey = apiKey.trim();
    const trimmedDb = dbUrl.trim();

    if (!trimmedUrl && !trimmedDb) {
      setFeedback({ type: 'error', text: 'Please enter your Supabase Project URL (https://xxxx.supabase.co or project ref).' });
      return;
    }
    if (trimmedUrl && !trimmedKey && !config?.hasApiKey) {
      setFeedback({ type: 'error', text: 'Please enter your Supabase Service Role API Key.' });
      return;
    }

    setIsSaving(true);
    try {
      const res = await apiFetch('/api/admin/supabase/config', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
        },
        body: JSON.stringify({
          supabaseUrl: trimmedUrl,
          apiKey: trimmedKey || undefined,
          dbUrl: trimmedDb || undefined,
          scope: scope.trim() || 'primary',
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        throw new Error(json.error || `Failed to save Supabase config (HTTP ${res.status}).`);
      }

      if (json.data?.config) setConfig(json.data.config);
      if (json.data?.health) {
        setHealth(json.data.health);
        if (json.data.health.needsSqlSetup) setShowSql(true);
      }
      setApiKey('');
      setDbUrl('');
      setFeedback({
        type: json.data?.health?.connected || json.data?.health?.needsSqlSetup ? 'success' : 'error',
        text: json.message || 'Supabase configuration saved.',
      });
      onConfigured?.();
    } catch (err: any) {
      setFeedback({
        type: 'error',
        text: err?.message || 'Could not save Supabase configuration.',
      });
    } finally {
      setIsSaving(false);
    }
  };

  const handleTestConnection = async () => {
    setIsTesting(true);
    setFeedback(null);
    try {
      const res = await apiFetch('/api/admin/supabase/config', {
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
        },
        signal: typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
          ? AbortSignal.timeout(16_000)
          : undefined,
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        throw new Error(json.error || `Connection check failed (HTTP ${res.status}).`);
      }
      const h: SupabaseHealthProbeResult = json.data.health;
      setLoadError(null);
      setConfig(json.data.config);
      setHealth(h);
      if (json.data.config?.supabaseUrl) {
        setSupabaseUrl(json.data.config.supabaseUrl);
      }
      setSetupSql(json.data.setupSql || h?.setupSql || '');
      if (h?.needsSqlSetup) setShowSql(true);
      setFeedback({
        type: h?.connected && h?.tablesReady ? 'success' : 'error',
        text:
          h?.connected && h?.tablesReady
            ? `Supabase connected (${h.mode}, ${h.latencyMs ?? 0}ms) · ${h.incrementalSessionCount ?? 0} session(s) & ${h.accountCount ?? 0} Bot Creator(s) stored permanently.`
            : h?.needsSqlSetup
            ? 'Supabase API reached! Run the SQL schema below once in Supabase SQL Editor.'
            : h?.lastError || 'Supabase is not connected yet.',
      });
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Connection test failed.' });
    } finally {
      setIsTesting(false);
    }
  };

  const handleSyncAllNow = async () => {
    setIsSyncing(true);
    setFeedback(null);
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
        throw new Error(json.error || `Sync failed (HTTP ${res.status}).`);
      }
      if (json.data?.health) {
        setHealth(json.data.health);
        if (json.data.health.needsSqlSetup) setShowSql(true);
      }
      setFeedback({
        type: json.data?.synced ? 'success' : 'error',
        text: json.message || 'Sessions & Bot Creators synced to Supabase.',
      });
      onConfigured?.();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Sync to Supabase failed.' });
    } finally {
      setIsSyncing(false);
    }
  };

  const handleClearCustomConfig = async () => {
    setIsSaving(true);
    setFeedback(null);
    try {
      const res = await apiFetch('/api/admin/supabase/config', {
        method: 'DELETE',
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
        },
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Could not disconnect custom config.');
      }
      setConfig(json.data?.config || null);
      setHealth(json.data?.health || null);
      setSupabaseUrl(json.data?.config?.supabaseUrl || '');
      setApiKey('');
      setDbUrl('');
      setFeedback({ type: 'success', text: json.message || 'Custom Supabase configuration cleared.' });
      onConfigured?.();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Failed to clear Supabase configuration.' });
    } finally {
      setIsSaving(false);
    }
  };

  const handleCopySql = async () => {
    if (!setupSql) return;
    try {
      await navigator.clipboard?.writeText(setupSql);
      setFeedback({ type: 'success', text: 'Complete SQL schema copied to clipboard! Paste & Run in Supabase SQL Editor.' });
    } catch {
      setFeedback({ type: 'error', text: 'Clipboard copy failed — use Download SQL instead.' });
    }
  };

  const handleDownloadSql = () => {
    if (!setupSql) return;
    const blob = new Blob([setupSql], { type: 'text/sql;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'supabase_schema.sql';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    setFeedback({ type: 'success', text: 'Downloaded supabase_schema.sql.' });
  };

  const isReady = Boolean(health?.connected && health?.tablesReady);
  const needsSql = Boolean(health?.needsSqlSetup);
  const isConfiguredWithError = Boolean(config?.configured && !isReady && !needsSql && !loadError);

  return (
    <section
      aria-label="Supabase Permanent Session Storage"
      className="exec-glass rounded-2xl sm:rounded-3xl p-4 sm:p-6 space-y-4 border border-blue-200/80"
    >
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-200/80">
        <div className="flex items-start gap-3 min-w-0">
          <div className="w-10 h-10 rounded-xl exec-navy flex items-center justify-center shrink-0 shadow-xs">
            <Database className="w-5 h-5 text-emerald-400" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm sm:text-base font-extrabold text-slate-950 tracking-tight">
                Supabase Permanent Session Storage
              </h3>
              {isLoading ? (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 text-[10px] font-bold">
                  <Loader2 className="w-3 h-3 animate-spin" />
                  <span>Checking...</span>
                </span>
              ) : loadError ? (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-amber-50 border border-amber-200 text-amber-800 text-[10px] font-bold">
                  <span>Status Check Failed</span>
                </span>
              ) : isReady ? (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 text-[10px] font-bold">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                  <span>Connected &amp; Active{health?.latencyMs != null ? ` (${health.latencyMs}ms)` : ''}</span>
                </span>
              ) : needsSql ? (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-amber-50 border border-amber-200 text-amber-800 text-[10px] font-bold">
                  <span>SQL Setup Needed</span>
                </span>
              ) : isConfiguredWithError ? (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-amber-50 border border-amber-200 text-amber-800 text-[10px] font-bold">
                  <span>Env Configured — Connection Error</span>
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-rose-50 border border-rose-200 text-rose-700 text-[10px] font-bold">
                  <span>Not Connected</span>
                </span>
              )}
            </div>
            <p className="text-xs text-slate-600 font-medium mt-0.5 leading-relaxed">
              Stores all WhatsApp sessions, Bot Creator bots, settings, and cluster servers permanently across restarts &amp; redeploys. GitHub is used only for custom commands.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={loadError ? () => void loadConfig(true) : handleTestConnection}
            disabled={isTesting || isSaving || isSyncing}
            className="exec-util-btn px-3 py-2 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-blue-600 ${isTesting || isLoading ? 'animate-spin' : ''}`} />
            <span>{loadError ? 'Retry' : 'Test'}</span>
          </button>
          {config?.configured && (
            <button
              type="button"
              onClick={handleSyncAllNow}
              disabled={isSyncing || isSaving || isTesting}
              className="exec-emerald-btn px-3 py-2 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              {isSyncing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CloudUpload className="w-3.5 h-3.5" />}
              <span>Sync All Now</span>
            </button>
          )}
        </div>
      </div>

      {loadError && !feedback && (
        <div className="p-3 rounded-xl border bg-amber-50 border-amber-200 text-amber-900 text-xs font-semibold flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <AlertCircle className="w-4 h-4 text-amber-600 shrink-0" />
            <span className="break-words">{loadError}</span>
          </div>
        </div>
      )}

      {!loadError && isConfiguredWithError && health?.lastError && !feedback && (
        <div className="p-3 rounded-xl border bg-amber-50 border-amber-200 text-amber-900 text-xs font-semibold flex items-center gap-2">
          <AlertCircle className="w-4 h-4 text-amber-600 shrink-0" />
          <span className="break-words">
            Detected {config?.source === 'env' ? 'Heroku Config Vars' : 'saved config'} ({config?.hostLabel || 'Supabase'}), but connection reported: {health.lastError}
          </span>
        </div>
      )}

      {/* Live Metrics Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
        <div className="p-2.5 rounded-xl bg-slate-50/90 border border-slate-200/80">
          <span className="block text-[10px] font-bold uppercase tracking-wider text-slate-500">
            Stored Sessions
          </span>
          <span className="text-base font-extrabold text-slate-950 font-mono tabular-nums">
            {health?.incrementalSessionCount ?? 0}
          </span>
          <span className="block text-[10px] text-slate-500 font-medium">
            {activeSessions} live locally
          </span>
        </div>
        <div className="p-2.5 rounded-xl bg-slate-50/90 border border-slate-200/80">
          <span className="block text-[10px] font-bold uppercase tracking-wider text-slate-500">
            Bot Creators
          </span>
          <span className="text-base font-extrabold text-slate-950 font-mono tabular-nums">
            {health?.accountCount ?? 0}
          </span>
          <span className="block text-[10px] text-slate-500 font-medium">Auto-synced</span>
        </div>
        <div className="p-2.5 rounded-xl bg-slate-50/90 border border-slate-200/80">
          <span className="block text-[10px] font-bold uppercase tracking-wider text-slate-500">
            Cluster Servers
          </span>
          <span className="text-base font-extrabold text-slate-950 font-mono tabular-nums">
            {health?.serverCount ?? 0}
          </span>
          <span className="block text-[10px] text-slate-500 font-medium">Worker pool</span>
        </div>
        <div className="p-2.5 rounded-xl bg-slate-50/90 border border-slate-200/80">
          <span className="block text-[10px] font-bold uppercase tracking-wider text-slate-500">
            Config Source
          </span>
          <span className="text-xs font-extrabold text-blue-700 font-mono block mt-1 truncate">
            {config?.source === 'admin'
              ? 'Admin Panel'
              : config?.source === 'env'
              ? 'Server Env'
              : 'Not Set'}
          </span>
          <span className="block text-[10px] text-slate-500 font-medium truncate">
            {config?.hostLabel || '—'}
          </span>
        </div>
      </div>

      {/* Credentials Form */}
      <div className="p-3.5 sm:p-4 rounded-2xl bg-slate-50/90 border border-slate-200/80 space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label
              htmlFor="supabase-url-input"
              className="block text-[11px] font-extrabold text-slate-700 uppercase tracking-wider mb-1"
            >
              Supabase Project URL
            </label>
            <input
              id="supabase-url-input"
              type="text"
              inputMode="url"
              autoCapitalize="none"
              spellCheck={false}
              value={supabaseUrl}
              onChange={(e) => setSupabaseUrl(e.target.value)}
              placeholder="https://your-project-ref.supabase.co"
              className="exec-input w-full px-3 py-2 rounded-xl text-xs font-mono font-semibold"
            />
          </div>

          <div>
            <label
              htmlFor="supabase-key-input"
              className="block text-[11px] font-extrabold text-slate-700 uppercase tracking-wider mb-1"
            >
              Supabase Service Role API Key
            </label>
            <div className="relative">
              <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-400">
                <KeyRound className="w-3.5 h-3.5" />
              </div>
              <input
                id="supabase-key-input"
                type={showApiKey ? 'text' : 'password'}
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                placeholder={
                  config?.hasApiKey
                    ? `Saved (${config.apiKeyMasked}) — leave blank to keep`
                    : 'eyJhbGciOi... or sb_secret_...'
                }
                className="exec-input w-full pl-9 pr-9 py-2 rounded-xl text-xs font-mono font-semibold"
              />
              <button
                type="button"
                onClick={() => setShowApiKey((v) => !v)}
                className="absolute inset-y-0 right-0 pr-2.5 flex items-center text-slate-400 hover:text-slate-700 cursor-pointer"
                aria-label={showApiKey ? 'Hide API key' : 'Show API key'}
              >
                {showApiKey ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              </button>
            </div>
          </div>
        </div>

        {/* Optional Advanced Postgres URL & Scope */}
        <div>
          <button
            type="button"
            onClick={() => setShowAdvanced((v) => !v)}
            className="text-[11px] font-bold text-blue-700 hover:text-blue-900 inline-flex items-center gap-1 cursor-pointer"
          >
            {showAdvanced ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            <span>Advanced Options (Optional Postgres DB URL &amp; Namespace)</span>
          </button>

          {showAdvanced && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mt-2.5 pt-2.5 border-t border-slate-200/70">
              <div className="sm:col-span-2">
                <label
                  htmlFor="supabase-db-url-input"
                  className="block text-[11px] font-bold text-slate-600 uppercase tracking-wider mb-1"
                >
                  Postgres Connection URL (Optional — Auto-Creates Tables)
                </label>
                <input
                  id="supabase-db-url-input"
                  type="password"
                  value={dbUrl}
                  onChange={(e) => setDbUrl(e.target.value)}
                  placeholder={
                    config?.hasDbUrl
                      ? `Saved (${config.dbUrlMasked}) — leave blank to keep`
                      : 'postgresql://postgres:password@db.xxxx.supabase.co:5432/postgres'
                  }
                  className="exec-input w-full px-3 py-2 rounded-xl text-xs font-mono"
                />
              </div>
              <div>
                <label
                  htmlFor="supabase-scope-input"
                  className="block text-[11px] font-bold text-slate-600 uppercase tracking-wider mb-1"
                >
                  Scope Namespace
                </label>
                <input
                  id="supabase-scope-input"
                  type="text"
                  value={scope}
                  onChange={(e) => setScope(e.target.value)}
                  placeholder="primary"
                  className="exec-input w-full px-3 py-2 rounded-xl text-xs font-mono"
                />
              </div>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleSaveAndConnect}
              disabled={isSaving || isSyncing}
              className="exec-sapphire-btn px-4 py-2 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              {isSaving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ShieldCheck className="w-3.5 h-3.5" />}
              <span>{isSaving ? 'Connecting...' : 'Save & Connect Supabase'}</span>
            </button>

            {config?.source === 'admin' && (
              <button
                type="button"
                onClick={handleClearCustomConfig}
                disabled={isSaving || isSyncing}
                className="px-3 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Disconnect Custom Config</span>
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={() => setShowSql((v) => !v)}
            className="text-[11px] font-bold text-slate-600 hover:text-slate-950 inline-flex items-center gap-1 cursor-pointer"
          >
            {showSql ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            <span>{showSql ? 'Hide SQL Database File' : 'View / Copy SQL Schema'}</span>
          </button>
        </div>
      </div>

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

      {/* SQL Database Schema Panel */}
      {showSql && setupSql && (
        <div className="p-3.5 rounded-2xl bg-slate-950 text-slate-100 border border-slate-800 space-y-2.5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <span className="font-bold text-emerald-300 block">
                Complete Supabase SQL Database Schema (`supabase_schema.sql`)
              </span>
              <span className="text-[11px] text-slate-400">
                Paste &amp; Run once in Supabase Dashboard -&gt; SQL Editor -&gt; New Query.
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleCopySql}
                className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-white text-[11px] font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5 text-cyan-400" />
                <span>Copy SQL</span>
              </button>
              <button
                type="button"
                onClick={handleDownloadSql}
                className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Download .sql</span>
              </button>
            </div>
          </div>
          <pre className="p-3 rounded-xl bg-slate-900/90 border border-slate-800 overflow-x-auto max-h-64 font-mono text-[10px] leading-relaxed text-emerald-300">
            {setupSql}
          </pre>
        </div>
      )}
    </section>
  );
};
