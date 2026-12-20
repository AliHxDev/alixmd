import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowRightLeft,
  CheckCircle2,
  ClipboardCopy,
  Database,
  Loader2,
  Play,
  RefreshCw,
  Search,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { apiFetch } from '../../config/backendUrl';

interface MigrationEnvStatus {
  configured: boolean;
  missingVars: string[];
  sameProjectError: boolean;
  oldHost: string | null;
  newHost: string | null;
  oldScope: string;
  newScope: string;
  hasSharedEncryptionSecret: boolean;
  encryptionKeySourceNames: string[];
  note: string;
}

interface MigrationReport {
  startedAt: string;
  mode: 'inspect' | 'initial' | 'sync' | 'verify';
  dryRun: boolean;
  oldHost: string;
  newHost: string;
  scope: string;
  sourceTable: string;
  fallbackSessionRowsFound: number;
  sourceCount: number;
  destCountBefore: number;
  destCountAfter: number;
  pendingUpsertCount?: number;
  uploaded: number;
  batchesSent?: number;
  skippedCount: number;
  failedCount: number;
  failedRowsTruncated?: boolean;
  reEncryptedCount: number;
  keyWarnings: string[];
  failedRows: Array<{ key: string; reason: string }>;
  skippedSummary: Record<string, number>;
  uploadErrors: Array<{ batch?: number; error?: string }>;
  verification: Record<string, any> | null;
  durationMs: number;
  ok: boolean;
}

interface SessionMigrationCardProps {
  token: string;
  onNotify?: (type: 'success' | 'error' | 'info' | 'warn', message: string) => void;
}

const REQUIRED_ENV_NAMES = [
  'OLD_SUPABASE_URL',
  'OLD_SUPABASE_SERVICE_ROLE_KEY',
  'NEW_SUPABASE_URL',
  'NEW_SUPABASE_SERVICE_ROLE_KEY',
];

export const SessionMigrationCard: React.FC<SessionMigrationCardProps> = ({ token, onNotify }) => {
  const [envStatus, setEnvStatus] = useState<MigrationEnvStatus | null>(null);
  const [report, setReport] = useState<MigrationReport | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [activeAction, setActiveAction] = useState<string | null>(null);
  const [reEncryptForNew, setReEncryptForNew] = useState(false);
  const [confirmingMigrate, setConfirmingMigrate] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copiedNames, setCopiedNames] = useState(false);

  const loadStatus = useCallback(async () => {
    setIsLoading(true);
    setErrorMsg(null);
    try {
      const res = await apiFetch('/api/admin/supabase/migration/status', {
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
        },
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success || !json.data) {
        setErrorMsg(json.error || 'Could not load session migration status.');
        return;
      }
      setEnvStatus(json.data.env || null);
      if (json.data.lastReport) {
        setReport(json.data.lastReport);
      }
      if (json.data.running) {
        setActiveAction('running');
      } else {
        setActiveAction(null);
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Network error checking migration status.');
    } finally {
      setIsLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  const runAction = async (
    label: string,
    mode: 'inspect' | 'initial' | 'sync' | 'verify',
    dryRun: boolean
  ) => {
    setConfirmingMigrate(false);
    setActiveAction(label);
    setErrorMsg(null);
    try {
      const res = await apiFetch('/api/admin/supabase/migration/run', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          mode,
          dryRun,
          reEncryptForNew: mode === 'initial' || mode === 'sync' ? reEncryptForNew : false,
          batchSize: 25,
          delayMs: 150,
          includeFallback: true,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success || !json.data) {
        const msg = json.error || 'Session migration request failed.';
        setErrorMsg(msg);
        onNotify?.('error', msg);
        return;
      }
      const nextReport: MigrationReport = json.data;
      setReport(nextReport);
      if (nextReport.ok) {
        const okMsg =
          mode === 'inspect'
            ? `Inspect passed: ${nextReport.sourceCount} session(s) ready to migrate.`
            : dryRun
            ? `Dry run passed: ${nextReport.uploaded} session(s) would be copied.`
            : mode === 'verify'
            ? `Verification passed: ${nextReport.destCountAfter} session(s) confirmed.`
            : `Migration complete: ${nextReport.uploaded} uploaded, ${nextReport.skippedCount} skipped.`;
        onNotify?.('success', okMsg);
      } else {
        onNotify?.(
          'warn',
          `Completed with warnings: ${nextReport.failedCount} failed, ${nextReport.uploadErrors.length} upload error(s).`
        );
      }
    } catch (err: any) {
      const msg = err?.message || 'Network error while running session migration.';
      setErrorMsg(msg);
      onNotify?.('error', msg);
    } finally {
      setActiveAction(null);
    }
  };

  const handleCopyEnvNames = async () => {
    try {
      await navigator.clipboard.writeText(REQUIRED_ENV_NAMES.join('\n'));
      setCopiedNames(true);
      setTimeout(() => setCopiedNames(false), 2000);
    } catch {
      // clipboard unavailable in restricted contexts
    }
  };

  const isBusy = Boolean(activeAction);
  const canRun = Boolean(envStatus?.configured && !isBusy);

  return (
    <div className="exec-glass rounded-3xl p-5 sm:p-6 space-y-5 border border-slate-200/80">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="w-11 h-11 rounded-2xl bg-slate-900 text-amber-400 flex items-center justify-center shrink-0">
            <ArrowRightLeft className="w-5 h-5" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-base sm:text-lg font-extrabold text-slate-950 tracking-tight">
                Supabase Session Migration
              </h3>
              {isLoading ? (
                <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-600 text-[10px] font-bold uppercase">
                  Checking...
                </span>
              ) : envStatus?.configured ? (
                <span className="px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-800 text-[10px] font-bold uppercase">
                  Env Ready
                </span>
              ) : (
                <span className="px-2 py-0.5 rounded-md bg-amber-100 text-amber-900 text-[10px] font-bold uppercase">
                  Setup Required
                </span>
              )}
            </div>
            <p className="text-xs text-slate-600 mt-0.5">
              One-click server-side migration for <strong>encrypted WhatsApp sessions only</strong>{' '}
              (OLD → NEW). Bot Creator data, logos, themes & analytics are excluded.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => void loadStatus()}
          disabled={isLoading || isBusy}
          className="exec-util-btn px-3 py-2 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 shrink-0"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
          <span>Refresh</span>
        </button>
      </div>

      {/* Host & Encryption Readiness Strip */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <div className="rounded-2xl bg-slate-50 border border-slate-200 p-3.5">
          <div className="flex items-center justify-between gap-2 mb-1">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
              Source (OLD)
            </span>
            <Database className="w-3.5 h-3.5 text-slate-400" />
          </div>
          <div className="text-xs font-mono font-bold text-slate-900 truncate">
            {envStatus?.oldHost || 'Not configured'}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">
            Scope: <span className="font-mono">{envStatus?.oldScope || 'primary'}</span>
          </div>
        </div>

        <div className="rounded-2xl bg-slate-50 border border-slate-200 p-3.5">
          <div className="flex items-center justify-between gap-2 mb-1">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
              Target (NEW)
            </span>
            <Database className="w-3.5 h-3.5 text-emerald-600" />
          </div>
          <div className="text-xs font-mono font-bold text-slate-900 truncate">
            {envStatus?.newHost || 'Not configured'}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">
            Scope: <span className="font-mono">{envStatus?.newScope || 'primary'}</span>
          </div>
        </div>

        <div className="rounded-2xl bg-slate-50 border border-slate-200 p-3.5">
          <div className="flex items-center justify-between gap-2 mb-1">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
              Server Encryption Keys
            </span>
            <ShieldCheck
              className={`w-3.5 h-3.5 ${
                envStatus?.hasSharedEncryptionSecret ? 'text-emerald-600' : 'text-amber-500'
              }`}
            />
          </div>
          <div className="text-xs font-bold text-slate-900 truncate">
            {envStatus?.encryptionKeySourceNames?.length
              ? envStatus.encryptionKeySourceNames.join(', ')
              : 'None detected'}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">
            Values stay strictly server-side
          </div>
        </div>
      </div>

      {/* Missing Env Vars Helper */}
      {envStatus && !envStatus.configured && (
        <div className="rounded-2xl bg-amber-50 border border-amber-200 p-4 space-y-2.5">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <div className="text-xs text-amber-950 space-y-1">
              <p className="font-bold">Add these 4 Config Vars on your server (Heroku → Settings → Config Vars):</p>
              <p className="text-amber-900/90">
                No PowerShell needed. After adding them on Heroku, your server automatically has your live encryption key so every session decrypts and migrates safely with one click.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 pl-6">
            {REQUIRED_ENV_NAMES.map((name) => {
              const missing = envStatus.missingVars.includes(name);
              return (
                <span
                  key={name}
                  className={`px-2 py-1 rounded-lg text-[10px] font-mono font-bold border ${
                    missing
                      ? 'bg-white border-amber-300 text-amber-900'
                      : 'bg-emerald-50 border-emerald-200 text-emerald-800'
                  }`}
                >
                  {missing ? 'Missing: ' : 'OK: '}
                  {name}
                </span>
              );
            })}
            <button
              type="button"
              onClick={() => void handleCopyEnvNames()}
              className="px-2 py-1 rounded-lg text-[10px] font-bold bg-slate-900 text-white flex items-center gap-1 cursor-pointer"
            >
              <ClipboardCopy className="w-3 h-3" />
              <span>{copiedNames ? 'Copied' : 'Copy Names'}</span>
            </button>
          </div>
        </div>
      )}

      {/* Optional Re-encrypt Toggle */}
      <label className="flex items-start gap-2.5 rounded-2xl bg-slate-50/80 border border-slate-200/80 px-3.5 py-2.5 cursor-pointer">
        <input
          type="checkbox"
          checked={reEncryptForNew}
          onChange={(e) => setReEncryptForNew(e.target.checked)}
          disabled={isBusy}
          className="mt-0.5 rounded border-slate-300 text-slate-900 focus:ring-slate-900"
        />
        <span className="text-[11px] text-slate-700 leading-relaxed">
          <strong className="text-slate-900">Re-encrypt only if OLD-key-only rows are detected</strong>{' '}
          (leave OFF by default when your Heroku <code>ADMIN_PASSWORD</code> or{' '}
          <code>SESSION_ENCRYPTION_KEY</code> stays the same).
        </span>
      </label>

      {/* Action Buttons */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          data-testid="migration-inspect-btn"
          disabled={!canRun}
          onClick={() => void runAction('inspect', 'inspect', false)}
          className="exec-util-btn px-3.5 py-2.5 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
        >
          {activeAction === 'inspect' ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <Search className="w-3.5 h-3.5 text-blue-600" />
          )}
          <span>Inspect Sessions</span>
        </button>

        <button
          type="button"
          data-testid="migration-dryrun-btn"
          disabled={!canRun}
          onClick={() => void runAction('dryrun', 'initial', true)}
          className="exec-util-btn px-3.5 py-2.5 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
        >
          {activeAction === 'dryrun' ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <ShieldCheck className="w-3.5 h-3.5 text-indigo-600" />
          )}
          <span>Dry Run</span>
        </button>

        <button
          type="button"
          data-testid="migration-run-btn"
          disabled={!canRun}
          onClick={() => setConfirmingMigrate(true)}
          className="exec-emerald-btn px-4 py-2.5 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
        >
          {activeAction === 'initial' ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <Play className="w-3.5 h-3.5" />
          )}
          <span>Migrate All Sessions</span>
        </button>

        <button
          type="button"
          data-testid="migration-sync-btn"
          disabled={!canRun}
          onClick={() => void runAction('sync', 'sync', false)}
          className="exec-util-btn px-3.5 py-2.5 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
        >
          {activeAction === 'sync' ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <RefreshCw className="w-3.5 h-3.5 text-emerald-600" />
          )}
          <span>Sync Updates</span>
        </button>

        <button
          type="button"
          data-testid="migration-verify-btn"
          disabled={!canRun}
          onClick={() => void runAction('verify', 'verify', false)}
          className="exec-util-btn px-3.5 py-2.5 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
        >
          {activeAction === 'verify' ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
          )}
          <span>Verify Migration</span>
        </button>
      </div>

      {/* Inline In-UI Confirmation Banner */}
      {confirmingMigrate && (
        <div className="rounded-2xl bg-slate-900 text-white p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="text-xs leading-relaxed">
            <p className="font-bold">Start copying WhatsApp sessions from OLD → NEW Supabase?</p>
            <p className="text-slate-300 mt-0.5">
              Safe idempotent batches (25/batch). OLD Supabase stays completely untouched for rollback.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setConfirmingMigrate(false)}
              className="px-3 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-bold cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              data-testid="migration-confirm-btn"
              onClick={() => void runAction('initial', 'initial', false)}
              className="px-3.5 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-extrabold cursor-pointer"
            >
              Yes, Migrate Now
            </button>
          </div>
        </div>
      )}

      {/* Error Banner */}
      {errorMsg && (
        <div className="rounded-2xl bg-rose-50 border border-rose-200 p-3.5 flex items-start gap-2.5 text-xs text-rose-800">
          <XCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Last Migration Report */}
      {report && (
        <div className="rounded-2xl bg-slate-50 border border-slate-200 p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              {report.ok ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-600" />
              ) : (
                <AlertTriangle className="w-4 h-4 text-amber-600" />
              )}
              <span className="text-xs font-extrabold text-slate-900 uppercase tracking-wide">
                {report.mode} {report.dryRun ? '(Dry Run)' : ''} — {report.ok ? 'Passed' : 'Needs Attention'}
              </span>
            </div>
            <span className="text-[11px] font-mono text-slate-500">
              {report.durationMs}ms • {report.sourceTable}
            </span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            <div className="rounded-xl bg-white border border-slate-200 p-2.5">
              <div className="text-[10px] font-bold uppercase text-slate-500">Source</div>
              <div className="text-lg font-extrabold text-slate-900 tabular-nums">
                {report.sourceCount}
              </div>
            </div>
            <div className="rounded-xl bg-white border border-slate-200 p-2.5">
              <div className="text-[10px] font-bold uppercase text-slate-500">Target After</div>
              <div className="text-lg font-extrabold text-emerald-700 tabular-nums">
                {report.destCountAfter}
              </div>
            </div>
            <div className="rounded-xl bg-white border border-slate-200 p-2.5">
              <div className="text-[10px] font-bold uppercase text-slate-500">Uploaded</div>
              <div className="text-lg font-extrabold text-blue-700 tabular-nums">
                {report.uploaded}
              </div>
            </div>
            <div className="rounded-xl bg-white border border-slate-200 p-2.5">
              <div className="text-[10px] font-bold uppercase text-slate-500">Failed</div>
              <div
                className={`text-lg font-extrabold tabular-nums ${
                  report.failedCount > 0 ? 'text-rose-600' : 'text-slate-900'
                }`}
              >
                {report.failedCount}
              </div>
            </div>
          </div>

          {(report.skippedCount > 0 || report.reEncryptedCount > 0 || report.fallbackSessionRowsFound > 0) && (
            <div className="flex flex-wrap gap-2 text-[11px] text-slate-600">
              <span>Skipped: <strong className="text-slate-900">{report.skippedCount}</strong></span>
              <span>Re-encrypted: <strong className="text-slate-900">{report.reEncryptedCount}</strong></span>
              <span>Fallback rows: <strong className="text-slate-900">{report.fallbackSessionRowsFound}</strong></span>
            </div>
          )}

          {report.keyWarnings.length > 0 && (
            <div className="rounded-xl bg-amber-50 border border-amber-200 p-3 text-[11px] text-amber-900 space-y-1">
              <div className="font-bold">Encryption Key Warnings:</div>
              {report.keyWarnings.map((w, i) => (
                <div key={i}>• {w}</div>
              ))}
            </div>
          )}

          {report.uploadErrors.length > 0 && (
            <div className="rounded-xl bg-rose-50 border border-rose-200 p-3 text-[11px] text-rose-900 space-y-1">
              <div className="font-bold">Upload Errors:</div>
              {report.uploadErrors.map((e, i) => (
                <div key={i} className="font-mono">
                  Batch {e.batch}: {e.error}
                </div>
              ))}
            </div>
          )}

          {report.failedRows.length > 0 && (
            <div className="rounded-xl bg-white border border-slate-200 p-3 text-[11px] space-y-1 max-h-40 overflow-y-auto">
              <div className="font-bold text-slate-800">
                Sample Failed Rows ({report.failedRows.length}
                {report.failedRowsTruncated ? ` of ${report.failedCount}` : ''}):
              </div>
              {report.failedRows.map((row, idx) => (
                <div key={idx} className="font-mono text-slate-600 truncate">
                  {row.key} — <span className="text-rose-600">{row.reason}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Safety Footnote */}
      <p className="text-[11px] text-slate-500">
        OLD Supabase is strictly read-only during migration. After verification passes, update{' '}
        <code className="font-mono text-slate-700">SUPABASE_URL</code> and{' '}
        <code className="font-mono text-slate-700">SUPABASE_SERVICE_ROLE_KEY</code> on Heroku (leave{' '}
        <code className="font-mono text-slate-700">SUPABASE_DB_URL</code> empty for sessions-only mode).
      </p>
    </div>
  );
};
