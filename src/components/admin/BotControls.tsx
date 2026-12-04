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
        <h2 className="text-xl sm:text-2xl font-black text-[#09090b]">
          Bot Controls &amp; Process Management
        </h2>
        <p className="text-xs font-medium text-[#52525b]">
          Controlled supervisor operations for bot workers and session connectivity.
        </p>
      </div>

      {actionStatus && (
        <div className="liquid-glass-box rounded-2xl p-4 text-xs flex items-center space-x-2.5">
          <div
            className={`w-7 h-7 rounded-full glass-orb ${
              actionStatus.type === 'success' ? 'glass-orb-green' : 'glass-orb-red'
            } flex items-center justify-center shrink-0`}
          >
            {actionStatus.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-white" />
            ) : (
              <AlertCircle className="w-4 h-4 text-white" />
            )}
          </div>
          <span className="font-bold text-[#09090b]">{actionStatus.message}</span>
        </div>
      )}

      {/* Control Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {/* Card 1: Restart Bot Worker */}
        <div className="liquid-glass-box clay-board rounded-3xl p-6 space-y-4">
          <div className="flex items-center space-x-3.5">
            <div className="w-11 h-11 rounded-full glass-orb glass-orb-amber flex items-center justify-center shrink-0">
              <Zap className="w-5 h-5 text-[#09090b]" />
            </div>
            <div>
              <h3 className="text-base font-black text-[#09090b]">Restart Bot Worker</h3>
              <p className="text-xs font-medium text-[#52525b]">
                Gracefully reboots Baileys socket without dropping credentials.
              </p>
            </div>
          </div>

          <div className="p-3.5 rounded-2xl clay-well text-xs space-y-1.5">
            <div className="flex justify-between">
              <span className="text-[#52525b] font-semibold">Supervisor State:</span>
              <span className="font-extrabold text-[#0f4737] font-mono capitalize">
                {workerStatus}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-[#52525b] font-semibold">WhatsApp Socket:</span>
              <span
                className={`font-extrabold font-mono ${
                  isWhatsappConnected ? 'text-[#0f4737]' : 'text-[#52525b]'
                }`}
              >
                {isWhatsappConnected ? 'Online (Active)' : 'Closed / Awaiting'}
              </span>
            </div>
          </div>

          <button
            onClick={() => setShowConfirmModal(true)}
            disabled={isProcessing}
            className="w-full py-3 px-4 rounded-2xl font-extrabold text-xs glass-orb glass-orb-amber flex items-center justify-center space-x-2 cursor-pointer disabled:opacity-50"
          >
            <Zap className="w-4 h-4" />
            <span>Initiate Safe Worker Restart</span>
          </button>
        </div>

        {/* Card 2: Reconnect Session */}
        <div className="liquid-glass-box clay-board rounded-3xl p-6 space-y-4">
          <div className="flex items-center space-x-3.5">
            <div className="w-11 h-11 rounded-full glass-orb glass-orb-blue flex items-center justify-center shrink-0">
              <RotateCcw className="w-5 h-5 text-white" />
            </div>
            <div>
              <h3 className="text-base font-black text-[#09090b]">Reconnect WhatsApp Socket</h3>
              <p className="text-xs font-medium text-[#52525b]">
                Forces a reconnection attempt using saved auth keys.
              </p>
            </div>
          </div>

          <p className="text-xs text-[#52525b] font-medium leading-relaxed">
            Use this if network drops occurred or WhatsApp reports temporary disconnect. Persistent
            credentials in{' '}
            <code className="px-1.5 py-0.5 rounded clay-well text-[#2b44b8] font-mono font-bold">
              session/
            </code>{' '}
            are preserved.
          </p>

          <button
            onClick={handleReconnect}
            disabled={isProcessing}
            className="w-full py-3 px-4 rounded-2xl font-extrabold text-xs glass-orb glass-orb-blue flex items-center justify-center space-x-2 cursor-pointer disabled:opacity-50"
          >
            {isProcessing ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin text-white" />
                <span>Reconnecting...</span>
              </>
            ) : (
              <>
                <RotateCcw className="w-4 h-4 text-white" />
                <span>Trigger Socket Reconnect</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* Restart History & Audit Log */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Restart History Table */}
        <div className="liquid-glass-box rounded-3xl p-5 sm:p-6 space-y-3">
          <div className="flex items-center space-x-2.5">
            <div className="w-8 h-8 rounded-full glass-orb glass-orb-blue flex items-center justify-center">
              <History className="w-4 h-4 text-white" />
            </div>
            <h3 className="text-xs font-black text-[#09090b] uppercase tracking-wider">
              Supervisor Restart History
            </h3>
          </div>

          <div className="space-y-2 max-h-60 overflow-y-auto">
            {restartHistory.length === 0 ? (
              <p className="text-xs text-[#52525b] font-semibold p-4 rounded-2xl clay-well text-center">
                No restart events logged.
              </p>
            ) : (
              restartHistory.map((r) => (
                <div
                  key={r.id}
                  className="flex items-center justify-between p-3 rounded-2xl clay-well text-xs"
                >
                  <div className="flex items-center space-x-2">
                    <span className="w-2 h-2 rounded-full bg-[#1d755d]" />
                    <span className="text-[#09090b] font-bold">{r.reason}</span>
                  </div>
                  <span className="text-[10px] text-[#71717a] font-mono font-bold">
                    {new Date(r.timestamp).toLocaleTimeString()}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Engine Activity Logs */}
        <div className="liquid-glass-box rounded-3xl p-5 sm:p-6 space-y-3">
          <div className="flex items-center space-x-2.5">
            <div className="w-8 h-8 rounded-full glass-orb glass-orb-purple flex items-center justify-center">
              <Terminal className="w-4 h-4 text-white" />
            </div>
            <h3 className="text-xs font-black text-[#09090b] uppercase tracking-wider">
              Engine Diagnostics
            </h3>
          </div>

          <div className="space-y-2 max-h-60 overflow-y-auto font-mono text-[11px]">
            {recentLogs.slice(0, 8).map((l) => (
              <div
                key={l.id}
                className="p-2.5 rounded-xl clay-well flex items-start space-x-2"
              >
                <span className="text-[10px] text-[#71717a] font-bold shrink-0">{l.timestamp}</span>
                <span
                  className={`font-bold ${
                    l.type === 'error'
                      ? 'text-[#961f12]'
                      : l.type === 'warn'
                      ? 'text-[#b45309]'
                      : l.type === 'success'
                      ? 'text-[#0f4737]'
                      : 'text-[#18181b]'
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
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/45 backdrop-blur-sm">
          <div className="liquid-glass-box clay-board rounded-3xl p-6 max-w-md w-full space-y-4">
            <div className="flex items-center space-x-3">
              <div className="w-10 h-10 rounded-full glass-orb glass-orb-amber flex items-center justify-center">
                <ShieldAlert className="w-5 h-5 text-[#09090b]" />
              </div>
              <h3 className="text-lg font-black text-[#09090b]">Confirm Bot Worker Restart</h3>
            </div>

            <p className="text-xs text-[#52525b] font-medium leading-relaxed">
              Are you sure you want to restart the bot worker? Ongoing commands and socket
              connections will momentarily pause for 2-3 seconds while the worker supervisor
              re-initializes.
            </p>

            <div>
              <label className="block text-[11px] font-extrabold text-[#18181b] uppercase tracking-wider mb-1.5">
                Reason (recorded in audit log)
              </label>
              <input
                type="text"
                value={restartReason}
                onChange={(e) => setRestartReason(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl clay-well text-xs font-semibold text-[#09090b]"
              />
            </div>

            <div className="flex justify-end space-x-2 pt-2">
              <button
                onClick={() => setShowConfirmModal(false)}
                disabled={isProcessing}
                className="px-4 py-2 rounded-xl text-xs font-extrabold glass-orb text-[#18181b] cursor-pointer"
              >
                Cancel
              </button>
              <button
                onClick={handleConfirmRestart}
                disabled={isProcessing}
                className="px-4 py-2 rounded-xl text-xs font-extrabold glass-orb glass-orb-amber flex items-center space-x-1.5 cursor-pointer"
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
