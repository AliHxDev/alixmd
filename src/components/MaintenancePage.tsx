import React, { useState } from 'react';
import {
  ArrowLeft,
  Clock,
  RefreshCw,
  Shield,
  Wrench,
  Bot,
  CheckCircle2,
  X,
} from 'lucide-react';
import type { MaintenanceModeStatus } from '../types';

interface MaintenancePageProps {
  variant: 'website' | 'creator';
  maintenance: MaintenanceModeStatus;
  onRetry?: () => void | Promise<void>;
  onBackToPortal?: () => void;
  onOpenAdmin?: () => void;
  isPreview?: boolean;
  onClosePreview?: () => void;
}

const DEFAULT_WEBSITE_MSG =
  'We are performing scheduled upgrades to improve speed, reliability, and WhatsApp connectivity. Please check back shortly.';

const DEFAULT_CREATOR_MSG =
  'Bot Creator Studio is temporarily paused for maintenance. The main pairing portal, existing WhatsApp bots, and paired sessions remain online and unaffected.';

export const MaintenancePage: React.FC<MaintenancePageProps> = ({
  variant,
  maintenance,
  onRetry,
  onBackToPortal,
  onOpenAdmin,
  isPreview = false,
  onClosePreview,
}) => {
  const [isChecking, setIsChecking] = useState(false);

  const handleRetry = async () => {
    if (!onRetry || isChecking) return;
    setIsChecking(true);
    try {
      await onRetry();
    } finally {
      window.setTimeout(() => setIsChecking(false), 350);
    }
  };

  const displayMessage =
    maintenance.message?.trim() ||
    (variant === 'website' ? DEFAULT_WEBSITE_MSG : DEFAULT_CREATOR_MSG);

  const etaText = maintenance.eta?.trim() || '';

  if (variant === 'creator') {
    return (
      <div
        className={`w-full ${
          isPreview ? 'min-h-[540px] rounded-2xl' : 'min-h-dvh'
        } bg-[#F0F7FF] text-slate-900 flex flex-col items-center justify-center px-4 py-10 relative overflow-hidden`}
      >
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-24 -left-24 w-72 h-72 rounded-full bg-blue-300/25 blur-3xl"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-24 -right-24 w-72 h-72 rounded-full bg-indigo-300/25 blur-3xl"
        />

        {isPreview && onClosePreview && (
          <button
            type="button"
            onClick={onClosePreview}
            className="absolute top-4 right-4 z-20 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white border border-slate-200 text-xs font-bold text-slate-700 hover:bg-slate-50 shadow-xs cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
            <span>Close Preview</span>
          </button>
        )}

        <main className="relative z-10 w-full max-w-lg rounded-3xl bg-white border border-slate-200/80 shadow-[0_24px_60px_-24px_rgba(15,23,42,0.18)] p-6 sm:p-9 text-center space-y-6">
          <div className="flex flex-col items-center gap-4">
            <div className="relative">
              <div className="w-16 h-16 rounded-2xl bg-gradient-to-br from-blue-600 to-indigo-700 flex items-center justify-center shadow-lg shadow-blue-600/25">
                <Bot className="w-8 h-8 text-white" />
              </div>
              <span className="absolute -bottom-1 -right-1 w-6 h-6 rounded-lg bg-amber-500 border-2 border-white flex items-center justify-center shadow-xs">
                <Wrench className="w-3 h-3 text-white" />
              </span>
            </div>

            <div className="inline-flex items-center gap-2 px-3.5 py-1 rounded-full bg-amber-50 border border-amber-200 text-amber-800 text-xs font-bold tracking-wide">
              <span className="w-2 h-2 rounded-full bg-amber-500 animate-pulse" />
              <span>Bot Creator Maintenance</span>
            </div>
          </div>

          <div className="space-y-2.5">
            <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-slate-950">
              Bot Creator is Under Maintenance
            </h1>
            <p className="text-sm leading-relaxed text-slate-600 max-w-md mx-auto">
              {displayMessage}
            </p>
          </div>

          {etaText && (
            <div className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-blue-50 border border-blue-200/80 text-blue-800 text-xs font-semibold">
              <Clock className="w-4 h-4 text-blue-600 shrink-0" />
              <span>Estimated return: {etaText}</span>
            </div>
          )}

          <div className="rounded-2xl bg-slate-50 border border-slate-200/80 p-4 text-left space-y-2.5">
            <div className="flex items-start gap-2.5 text-xs text-slate-700">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
              <span>
                <strong className="text-slate-900">Already created bots stay online</strong> — all
                paired WhatsApp sessions keep responding normally.
              </span>
            </div>
            <div className="flex items-start gap-2.5 text-xs text-slate-700">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
              <span>
                <strong className="text-slate-900">Main pairing portal is available</strong> — new
                and returning users can still pair directly.
              </span>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-center gap-2.5 pt-1">
            {onBackToPortal && (
              <button
                type="button"
                onClick={onBackToPortal}
                className="inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-white text-sm font-bold shadow-md shadow-blue-600/20 transition cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4" />
                <span>Back to Pairing Portal</span>
              </button>
            )}
            <button
              type="button"
              onClick={handleRetry}
              disabled={isChecking || !onRetry}
              className="inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-slate-100 hover:bg-slate-200/80 border border-slate-200 text-slate-800 text-sm font-bold transition disabled:opacity-60 cursor-pointer"
            >
              <RefreshCw className={`w-4 h-4 ${isChecking ? 'animate-spin' : ''}`} />
              <span>{isChecking ? 'Checking...' : 'Check Again'}</span>
            </button>
          </div>

          <p className="text-[11px] font-medium text-slate-400 pt-2 border-t border-slate-100">
            AliXBot — by Ali Gillani
          </p>
        </main>
      </div>
    );
  }

  return (
    <div
      className={`w-full ${
        isPreview ? 'min-h-[540px] rounded-2xl' : 'min-h-dvh'
      } bg-[#050811] text-slate-100 flex flex-col items-center justify-center px-4 py-10 relative overflow-hidden`}
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-28 left-1/2 -translate-x-1/2 w-[520px] h-[300px] rounded-full bg-blue-600/15 blur-3xl"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -bottom-24 -right-16 w-72 h-72 rounded-full bg-emerald-500/10 blur-3xl"
      />

      {isPreview && onClosePreview && (
        <button
          type="button"
          onClick={onClosePreview}
          className="absolute top-4 right-4 z-20 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-900 border border-slate-700 text-xs font-bold text-slate-200 hover:bg-slate-800 cursor-pointer"
        >
          <X className="w-3.5 h-3.5" />
          <span>Close Preview</span>
        </button>
      )}

      <main className="relative z-10 w-full max-w-lg rounded-3xl bg-[#0b1120]/95 border border-slate-800 shadow-[0_24px_80px_-20px_rgba(0,0,0,0.8)] p-6 sm:p-9 text-center space-y-6">
        <div className="flex flex-col items-center gap-4">
          <div className="relative">
            <div className="w-16 h-16 rounded-2xl overflow-hidden border-2 border-blue-500/40 bg-slate-950 shadow-lg shadow-blue-950/60 flex items-center justify-center">
              <img
                src="/assets/alixbot-logo.png"
                alt="AliXBot"
                className="w-full h-full object-cover"
                onError={(e) => {
                  (e.currentTarget as HTMLImageElement).style.display = 'none';
                }}
              />
            </div>
            <span className="absolute -bottom-1 -right-1 w-6 h-6 rounded-lg bg-amber-500 border-2 border-[#0b1120] flex items-center justify-center">
              <Wrench className="w-3 h-3 text-slate-950" />
            </span>
          </div>

          <div className="inline-flex items-center gap-2 px-3.5 py-1 rounded-full bg-amber-500/10 border border-amber-500/35 text-amber-300 text-xs font-bold tracking-wide">
            <span className="w-2 h-2 rounded-full bg-amber-400 animate-pulse" />
            <span>Scheduled Maintenance</span>
          </div>
        </div>

        <div className="space-y-2.5">
          <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-white">
            We&apos;ll Be Back Shortly
          </h1>
          <p className="text-sm leading-relaxed text-slate-300 max-w-md mx-auto">
            {displayMessage}
          </p>
        </div>

        {etaText && (
          <div className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-slate-900 border border-slate-700/80 text-sky-300 text-xs font-semibold">
            <Clock className="w-4 h-4 text-sky-400 shrink-0" />
            <span>Estimated completion: {etaText}</span>
          </div>
        )}

        <div className="rounded-2xl bg-slate-950/70 border border-slate-800/90 p-4 text-left space-y-2.5">
          <div className="flex items-start gap-2.5 text-xs text-slate-300">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
            <span>
              <strong className="text-white">Active WhatsApp bots keep running</strong> — your
              connected sessions and commands continue uninterrupted.
            </span>
          </div>
          <div className="flex items-start gap-2.5 text-xs text-slate-300">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
            <span>
              <strong className="text-white">No re-pairing required</strong> — once maintenance
              finishes, all portal features return automatically.
            </span>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-center gap-2.5 pt-1">
          <button
            type="button"
            onClick={handleRetry}
            disabled={isChecking || !onRetry}
            className="inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-sm font-extrabold transition disabled:opacity-60 cursor-pointer"
          >
            <RefreshCw className={`w-4 h-4 ${isChecking ? 'animate-spin' : ''}`} />
            <span>{isChecking ? 'Checking...' : 'Check Status'}</span>
          </button>
          {onOpenAdmin && (
            <button
              type="button"
              onClick={onOpenAdmin}
              className="inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-200 text-sm font-bold transition cursor-pointer"
            >
              <Shield className="w-4 h-4 text-blue-400" />
              <span>Admin Access</span>
            </button>
          )}
        </div>

        <p className="text-[11px] font-medium text-slate-500 pt-2 border-t border-slate-800/80">
          AliXBot — by Ali Gillani
        </p>
      </main>
    </div>
  );
};
