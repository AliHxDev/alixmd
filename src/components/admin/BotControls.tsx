import React, { useState } from 'react';
import {
  RotateCcw,
  Zap,
  History,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Terminal,
  ShieldAlert,
} from 'lucide-react';
import type { RestartEvent, LogEntry } from '../../types.ts';

interface BotControlsProps {
  onRestartWorker: (reason?: string) => Promise<void>;
  onReconnectSession: () => Promise<void>;
  restartHistory: RestartEvent[];
  recentLogs: LogEntry[];
  workerStatus?: string;
  isWhatsappConnected: boolean;
}

export const BotControls: React.FC<BotControlsProps> = ({
  onRestartWorker,
  onReconnectSession,
  restartHistory,
  recentLogs,
  workerStatus = 'operational',
  isWhatsappConnected,
}) => {
  const [showConfirmModal, setShowConfirmModal] = useState(false);
  const [restartReason, setRestartReason] = useState(
    'Manual supervisor restart from admin dashboard'
  );
  const [isProcessing, setIsProcessing] = useState(false);
  const [actionStatus, setActionStatus] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);

  const handleConfirmRestart = async () => {
    setIsProcessing(true);
    setActionStatus(null);
    try {
      await onRestartWorker(restartReason);
      setActionStatus({
        type: 'success',
        message: 'Bot worker supervisor successfully restarted.',
      });
      setShowConfirmModal(false);
    } catch (err: any) {
      setActionStatus({ type: 'error', message: err.message || 'Failed to restart worker.' });
    } finally {
      setIsProcessing(false);
    }
  };

  const handleReconnect = async () => {
    setIsProcessing(true);
    setActionStatus(null);
    try {
      await onReconnectSession();
      setActionStatus({ type: 'success', message: 'WhatsApp session reconnect initiated.' });
    } catch (err: any) {
      setActionStatus({ type: 'error', message: err.message || 'Failed to reconnect session.' });
    } finally {
      setIsProcessing(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Top Header */}
      <div>
        <h2 className="text-xl font-extrabold text-slate-950 tracking-tight">
          Bot Controls &amp; Process Management
        </h2>
        <p className="text-xs font-medium text-slate-600 mt-0.5">
          Controlled supervisor operations for bot workers and session connectivity.
        </p>
      </div>

      {actionStatus && (
        <div
          className={`p-4 rounded-2xl border text-xs flex items-center gap-2.5 ${
            actionStatus.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}
        >
          {actionStatus.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
          ) : (
            <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
          )}
          <span className="font-bold">{actionStatus.message}</span>
        </div>
      )}

      {/* Control Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {/* Card 1: Restart Bot Worker */}
        <div className="exec-glass rounded-3xl p-6 space-y-4">
          <div className="flex items-center gap-3.5">
            <div className="w-11 h-11 rounded-2xl bg-amber-50 border border-amber-200/80 text-amber-600 flex items-center justify-center shrink-0">
              <Zap className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-extrabold text-slate-950">Restart Bot Worker</h3>
              <p className="text-xs font-medium text-slate-600">
                Gracefully reboots Baileys socket without dropping credentials.
              </p>
            </div>
          </div>

          <div className="p-3.5 rounded-2xl bg-slate-50/90 border border-slate-200/75 text-xs space-y-2">
            <div className="flex justify-between">
              <span className="text-slate-500 font-semibold">Supervisor State:</span>
              <span className="font-bold text-emerald-700 font-mono capitalize">
                {workerStatus}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500 font-semibold">WhatsApp Socket:</span>
              <span
                className={`font-bold font-mono ${
                  isWhatsappConnected ? 'text-emerald-700' : 'text-slate-600'
                }`}
              >
                {isWhatsappConnected ? 'Online (Active)' : 'Closed / Standby'}
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setShowConfirmModal(true)}
            disabled={isProcessing}
            className="w-full py-3 px-4 rounded-xl font-bold text-xs bg-amber-500 hover:bg-amber-600 text-white shadow-sm flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 transition-colors"
          >
            <Zap className="w-4 h-4" />
            <span>Initiate Safe Worker Restart</span>
          </button>
        </div>

        {/* Card 2: Reconnect Session */}
        <div className="exec-glass rounded-3xl p-6 space-y-4">
          <div className="flex items-center gap-3.5">
            <div className="w-11 h-11 rounded-2xl bg-blue-50 border border-blue-200/80 text-blue-600 flex items-center justify-center shrink-0">
              <RotateCcw className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-extrabold text-slate-950">Reconnect WhatsApp Socket</h3>
              <p className="text-xs font-medium text-slate-600">
                Forces a reconnection attempt using saved auth keys.
              </p>
            </div>
          </div>

          <p className="text-xs text-slate-600 font-medium leading-relaxed">
            Use this if network drops occurred or WhatsApp reports temporary disconnect. Persistent
            credentials in{' '}
            <code className="px-1.5 py-0.5 rounded-md bg-slate-100 border border-slate-200 text-blue-700 font-mono font-bold">
              session/
            </code>{' '}
            are preserved.
          </p>

          <button
            type="button"
            onClick={handleReconnect}
            disabled={isProcessing}
            className="exec-sapphire-btn w-full py-3 px-4 rounded-xl font-bold text-xs flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
          >
            {isProcessing ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Reconnecting...</span>
              </>
            ) : (
              <>
                <RotateCcw className="w-4 h-4" />
                <span>Trigger Socket Reconnect</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* Restart History & Audit Log */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Restart History Table */}
        <div className="exec-glass rounded-3xl p-5 sm:p-6 space-y-4">
          <div className="flex items-center gap-2.5 pb-3 border-b border-slate-200/70">
            <div className="w-8 h-8 rounded-xl bg-blue-50 border border-blue-200/70 text-blue-600 flex items-center justify-center">
              <History className="w-4 h-4" />
            </div>
            <h3 className="text-xs font-extrabold text-slate-950 uppercase tracking-wider">
              Supervisor Restart History
            </h3>
          </div>

          <div className="space-y-2 max-h-60 overflow-y-auto">
            {restartHistory.length === 0 ? (
              <p className="text-xs text-slate-500 font-medium p-4 rounded-2xl bg-slate-50 border border-slate-200/70 text-center">
                No restart events logged.
              </p>
            ) : (
              restartHistory.map((r) => (
                <div
                  key={r.id}
                  className="flex items-center justify-between p-3 rounded-xl bg-slate-50/90 border border-slate-200/70 text-xs"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" />
                    <span className="text-slate-900 font-semibold truncate">{r.reason}</span>
                  </div>
                  <span className="text-[11px] text-slate-500 font-mono font-semibold shrink-0 ml-2 tabular-nums">
                    {new Date(r.timestamp).toLocaleTimeString()}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Engine Activity Logs */}
        <div className="exec-glass rounded-3xl p-5 sm:p-6 space-y-4">
          <div className="flex items-center gap-2.5 pb-3 border-b border-slate-200/70">
            <div className="w-8 h-8 rounded-xl bg-indigo-50 border border-indigo-200/70 text-indigo-600 flex items-center justify-center">
              <Terminal className="w-4 h-4" />
            </div>
            <h3 className="text-xs font-extrabold text-slate-950 uppercase tracking-wider">
              Engine Diagnostics
            </h3>
          </div>

          <div className="space-y-2 max-h-60 overflow-y-auto font-mono text-[11px]">
            {recentLogs.slice(0, 8).map((l) => (
              <div
                key={l.id}
                className="p-2.5 rounded-xl bg-slate-50/90 border border-slate-200/70 flex items-start gap-2 min-w-0"
              >
                <span className="text-[10px] text-slate-400 font-bold shrink-0 tabular-nums">
                  {l.timestamp}
                </span>
                <span
                  className={`font-semibold break-words min-w-0 flex-1 ${
                    l.type === 'error'
                      ? 'text-rose-700'
                      : l.type === 'warn'
                      ? 'text-amber-700'
                      : l.type === 'success'
                      ? 'text-emerald-700'
                      : 'text-slate-800'
                  }`}
                >
                  {l.message}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Confirmation Modal */}
      {showConfirmModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/50 backdrop-blur-sm">
          <div className="exec-glass rounded-3xl p-6 max-w-md w-full space-y-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-amber-50 border border-amber-200 text-amber-600 flex items-center justify-center">
                <ShieldAlert className="w-5 h-5" />
              </div>
              <h3 className="text-base font-extrabold text-slate-950">Confirm Bot Worker Restart</h3>
            </div>

            <p className="text-xs text-slate-600 font-medium leading-relaxed">
              Are you sure you want to restart the bot worker? Ongoing commands and socket
              connections will momentarily pause for 2–3 seconds while the worker supervisor
              re-initializes.
            </p>

            <div>
              <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-widest mb-1.5">
                Reason (recorded in audit log)
              </label>
              <input
                type="text"
                value={restartReason}
                onChange={(e) => setRestartReason(e.target.value)}
                className="exec-input w-full px-3.5 py-2.5 rounded-xl text-xs font-semibold"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowConfirmModal(false)}
                disabled={isProcessing}
                className="exec-util-btn px-4 py-2 rounded-xl text-xs font-bold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmRestart}
                disabled={isProcessing}
                className="px-4 py-2 rounded-xl text-xs font-bold bg-amber-500 hover:bg-amber-600 text-white flex items-center gap-1.5 cursor-pointer transition-colors"
              >
                {isProcessing ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Restarting...</span>
                  </>
                ) : (
                  <span>Yes, Restart Worker</span>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
