import React, { useState } from 'react';
import {
  RotateCcw,
  Zap,
  Activity,
  History,
  AlertTriangle,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Terminal,
  ShieldAlert,
  Download,
} from 'lucide-react';
import type { RestartEvent, LogEntry } from '../../types.ts';

interface BotControlsProps {
  onRestartWorker: (reason?: string) => Promise<void>;
  onReconnectSession: () => Promise<void>;
  restartHistory: RestartEvent[];
  recentLogs: LogEntry[];
  workerStatus?: string;
  isWhatsappConnected: boolean;
  onDownloadAllCommandsZip?: () => void;
  isDownloadingCommandsZip?: boolean;
}

export const BotControls: React.FC<BotControlsProps> = ({
  onRestartWorker,
  onReconnectSession,
  restartHistory,
  recentLogs,
  workerStatus = 'operational',
  isWhatsappConnected,
  onDownloadAllCommandsZip,
  isDownloadingCommandsZip = false,
}) => {
  const [showConfirmModal, setShowConfirmModal] = useState(false);
  const [restartReason, setRestartReason] = useState('Manual supervisor restart from admin dashboard');
  const [isProcessing, setIsProcessing] = useState(false);
  const [actionStatus, setActionStatus] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  const handleConfirmRestart = async () => {
    setIsProcessing(true);
    setActionStatus(null);
    try {
      await onRestartWorker(restartReason);
      setActionStatus({ type: 'success', message: 'Bot worker supervisor successfully restarted.' });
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
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h2 className="text-xl sm:text-2xl font-extrabold text-white">
            Bot Controls &amp; Process Management
          </h2>
          <p className="text-xs text-slate-400">
            Controlled supervisor operations for bot workers, command archives and session connectivity.
          </p>
        </div>

        {onDownloadAllCommandsZip && (
          <button
            type="button"
            onClick={onDownloadAllCommandsZip}
            disabled={isDownloadingCommandsZip}
            className="px-4 py-2.5 rounded-xl font-extrabold text-xs text-slate-950 bg-gradient-to-r from-emerald-400 to-teal-300 hover:from-emerald-300 hover:to-teal-200 disabled:opacity-60 transition-all flex items-center justify-center space-x-2 shadow-lg shadow-emerald-500/20 cursor-pointer shrink-0"
          >
            {isDownloadingCommandsZip ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Packing A–Z Commands (.ZIP)...</span>
              </>
            ) : (
              <>
                <Download className="w-4 h-4" />
                <span>Download All Commands A–Z (.ZIP)</span>
              </>
            )}
          </button>
        )}
      </div>

      {actionStatus && (
        <div
          className={`p-3.5 rounded-xl border text-xs flex items-center space-x-2 ${
            actionStatus.type === 'success'
              ? 'bg-emerald-950/70 border-emerald-500/40 text-emerald-200'
              : 'bg-rose-950/70 border-rose-500/40 text-rose-200'
          }`}
        >
          {actionStatus.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          ) : (
            <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
          )}
          <span>{actionStatus.message}</span>
        </div>
      )}

      {/* Control Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {/* Card 1: Restart Bot Worker */}
        <div className="glass-panel-glow rounded-2xl p-6 border-slate-800 space-y-4">
          <div className="flex items-center space-x-3">
            <div className="w-10 h-10 rounded-xl bg-amber-500/20 border border-amber-500/40 text-amber-400 flex items-center justify-center">
              <Zap className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-white">Restart Bot Worker</h3>
              <p className="text-xs text-slate-400">
                Gracefully reboots Baileys socket without dropping credentials.
              </p>
            </div>
          </div>

          <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-400 space-y-1">
            <div className="flex justify-between">
              <span>Supervisor State:</span>
              <span className="font-bold text-emerald-400 font-mono capitalize">
                {workerStatus}
              </span>
            </div>
            <div className="flex justify-between">
              <span>WhatsApp Socket:</span>
              <span className={`font-bold font-mono ${isWhatsappConnected ? 'text-emerald-400' : 'text-slate-400'}`}>
                {isWhatsappConnected ? 'Online (Active)' : 'Closed / Awaiting'}
              </span>
            </div>
          </div>

          <button
            onClick={() => setShowConfirmModal(true)}
            disabled={isProcessing}
            className="w-full py-2.5 px-4 rounded-xl font-bold text-xs text-slate-950 bg-amber-400 hover:bg-amber-300 active:scale-[0.98] transition-all flex items-center justify-center space-x-2 cursor-pointer disabled:opacity-50"
          >
            <Zap className="w-4 h-4" />
            <span>Initiate Safe Worker Restart</span>
          </button>
        </div>

        {/* Card 2: Reconnect Session */}
        <div className="glass-panel-glow rounded-2xl p-6 border-slate-800 space-y-4">
          <div className="flex items-center space-x-3">
            <div className="w-10 h-10 rounded-xl bg-cyan-500/20 border border-cyan-500/40 text-cyan-400 flex items-center justify-center">
              <RotateCcw className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-white">Reconnect WhatsApp Socket</h3>
              <p className="text-xs text-slate-400">
                Forces a reconnection attempt using saved auth keys.
              </p>
            </div>
          </div>

          <p className="text-xs text-slate-400 leading-relaxed">
            Use this if network drops occurred or WhatsApp reports temporary disconnect. Persistent credentials in <code className="text-cyan-300 font-mono">session/</code> are preserved.
          </p>

          <button
            onClick={handleReconnect}
            disabled={isProcessing}
            className="w-full py-2.5 px-4 rounded-xl font-bold text-xs text-white bg-slate-900 hover:bg-slate-800 border border-slate-700 hover:border-cyan-500 active:scale-[0.98] transition-all flex items-center justify-center space-x-2 cursor-pointer disabled:opacity-50"
          >
            {isProcessing ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin text-cyan-400" />
                <span>Reconnecting...</span>
              </>
            ) : (
              <>
                <RotateCcw className="w-4 h-4 text-cyan-400" />
                <span>Trigger Socket Reconnect</span>
              </>
            )}
          </button>
        </div>

        {/* Card 3: Download All Commands A-to-Z (.ZIP) */}
        <div className="glass-panel-glow rounded-2xl p-6 border-emerald-500/30 space-y-4">
          <div className="flex items-center space-x-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-500/20 border border-emerald-500/40 text-emerald-400 flex items-center justify-center">
              <Download className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-white">All Commands Archive (.ZIP)</h3>
              <p className="text-xs text-slate-400">
                Export all 1,220+ bot commands from A to Z in one ZIP.
              </p>
            </div>
          </div>

          <p className="text-xs text-slate-400 leading-relaxed">
            Includes <code className="text-emerald-300 font-mono">commands-a-to-z/</code>, all 28 category plugin folders, custom DB commands, core engines &amp; A–Z master documentation.
          </p>

          {onDownloadAllCommandsZip && (
            <button
              type="button"
              onClick={onDownloadAllCommandsZip}
              disabled={isDownloadingCommandsZip}
              className="w-full py-2.5 px-4 rounded-xl font-extrabold text-xs text-slate-950 bg-gradient-to-r from-emerald-400 to-teal-300 hover:from-emerald-300 hover:to-teal-200 active:scale-[0.98] transition-all flex items-center justify-center space-x-2 cursor-pointer disabled:opacity-50"
            >
              {isDownloadingCommandsZip ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Packing A–Z ZIP...</span>
                </>
              ) : (
                <>
                  <Download className="w-4 h-4" />
                  <span>Download All Commands A–Z (.ZIP)</span>
                </>
              )}
            </button>
          )}
        </div>
      </div>

      {/* Restart History & Audit Log */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Restart History Table */}
        <div className="glass-panel rounded-2xl p-5 border-slate-800 space-y-3">
          <div className="flex items-center space-x-2">
            <History className="w-4 h-4 text-cyan-400" />
            <h3 className="text-xs font-bold text-white uppercase tracking-wider">
              Supervisor Restart History
            </h3>
          </div>

          <div className="space-y-2 max-h-60 overflow-y-auto">
            {restartHistory.length === 0 ? (
              <p className="text-xs text-slate-500 p-4 text-center">No restart events logged.</p>
            ) : (
              restartHistory.map((r) => (
                <div
                  key={r.id}
                  className="flex items-center justify-between p-2.5 rounded-xl bg-slate-950/60 border border-slate-800/80 text-xs"
                >
                  <div className="flex items-center space-x-2">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                    <span className="text-slate-300 font-medium">{r.reason}</span>
                  </div>
                  <span className="text-[10px] text-slate-500 font-mono">
                    {new Date(r.timestamp).toLocaleTimeString()}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Engine Activity Logs */}
        <div className="glass-panel rounded-2xl p-5 border-slate-800 space-y-3">
          <div className="flex items-center space-x-2">
            <Terminal className="w-4 h-4 text-indigo-400" />
            <h3 className="text-xs font-bold text-white uppercase tracking-wider">
              Engine Diagnostics
            </h3>
          </div>

          <div className="space-y-1.5 max-h-60 overflow-y-auto font-mono text-[11px]">
            {recentLogs.slice(0, 8).map((l) => (
              <div
                key={l.id}
                className="p-2 rounded-lg bg-slate-950/70 border border-slate-800/60 flex items-start space-x-2"
              >
                <span className="text-[10px] text-slate-500 shrink-0">{l.timestamp}</span>
                <span
                  className={
                    l.type === 'error'
                      ? 'text-rose-400'
                      : l.type === 'warn'
                      ? 'text-amber-400'
                      : l.type === 'success'
                      ? 'text-emerald-400'
                      : 'text-slate-300'
                  }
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
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm">
          <div className="glass-panel-glow rounded-2xl p-6 max-w-md w-full border-amber-500/40 space-y-4">
            <div className="flex items-center space-x-3 text-amber-400">
              <ShieldAlert className="w-6 h-6" />
              <h3 className="text-lg font-bold text-white">Confirm Bot Worker Restart</h3>
            </div>

            <p className="text-xs text-slate-300 leading-relaxed">
              Are you sure you want to restart the bot worker? Ongoing commands and socket connections will momentarily pause for 2-3 seconds while the worker supervisor re-initializes.
            </p>

            <div>
              <label className="block text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-1">
                Reason (recorded in audit log)
              </label>
              <input
                type="text"
                value={restartReason}
                onChange={(e) => setRestartReason(e.target.value)}
                className="w-full px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-white focus:outline-none focus:border-cyan-400"
              />
            </div>

            <div className="flex justify-end space-x-2 pt-2">
              <button
                onClick={() => setShowConfirmModal(false)}
                disabled={isProcessing}
                className="px-4 py-2 rounded-xl text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-slate-300 cursor-pointer"
              >
                Cancel
              </button>
              <button
                onClick={handleConfirmRestart}
                disabled={isProcessing}
                className="px-4 py-2 rounded-xl text-xs font-bold bg-amber-400 hover:bg-amber-300 text-slate-950 transition-all flex items-center space-x-1.5 cursor-pointer shadow-lg shadow-amber-500/20"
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
