import React, { useState } from 'react';
import {
  ShieldCheck,
  Lock,
  Eye,
  EyeOff,
  Loader2,
  AlertCircle,
  ArrowLeft,
  KeyRound,
  Terminal,
  Download,
} from 'lucide-react';
import { apiFetch } from '../../config/backendUrl';

interface AdminLoginProps {
  onLoginSuccess: (token: string) => void;
  onBackToPublic?: () => void;
  isConfigured: boolean;
  onDownloadAllCommandsZip?: () => void;
  isDownloadingCommandsZip?: boolean;
}

export const AdminLogin: React.FC<AdminLoginProps> = ({
  onLoginSuccess,
  onBackToPublic,
  isConfigured,
  onDownloadAllCommandsZip,
  isDownloadingCommandsZip = false,
}) => {
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [remainingAttempts, setRemainingAttempts] = useState<number | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!password.trim() || isLoading) return;

    setIsLoading(true);
    setErrorMessage(null);

    try {
      const res = await apiFetch('/api/admin/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password }),
      });

      const data = await res.json();

      if (!res.ok || !data.success) {
        if (data.remainingAttempts !== undefined) {
          setRemainingAttempts(data.remainingAttempts);
        }
        throw new Error(data.error || 'Authentication failed. Please try again.');
      }

      if (data.data?.token) {
        onLoginSuccess(data.data.token);
      }
    } catch (err: any) {
      setErrorMessage(err.message || 'Login failed.');
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="w-full max-w-md mx-auto px-4 py-8">
      {/* Back button (only shown if provided) */}
      {onBackToPublic && (
        <div className="mb-6">
          <button
            onClick={onBackToPublic}
            className="inline-flex items-center space-x-1.5 text-xs font-semibold text-slate-400 hover:text-cyan-400 transition-colors cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Back to WhatsApp Pairing Site</span>
          </button>
        </div>
      )}

      <div className="glass-panel-glow rounded-2xl p-6 sm:p-8 space-y-6 border-cyan-500/30">
        {/* Header */}
        <div className="text-center space-y-2">
          <div className="inline-flex items-center justify-center w-12 h-12 rounded-xl bg-gradient-to-tr from-cyan-600 to-blue-600 text-white shadow-lg shadow-cyan-500/20 border border-cyan-400/40 mx-auto">
            <ShieldCheck className="w-6 h-6" />
          </div>
          <h2 className="text-2xl font-extrabold text-white tracking-tight">
            Owner Admin Portal
          </h2>
          <p className="text-slate-400 text-xs">
            Enter your authorized <code className="text-cyan-300 font-mono">ADMIN_PASSWORD</code> to manage ALI-MD BOT.
          </p>
        </div>

        {/* Direct 1-Click All Commands A-to-Z (.ZIP) Download Card */}
        {onDownloadAllCommandsZip && (
          <div className="p-3.5 rounded-xl bg-emerald-950/40 border border-emerald-500/40 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-extrabold uppercase tracking-wider text-emerald-300">
                📦 Complete Bot Commands Archive (A to Z)
              </span>
              <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                1,220+ Commands
              </span>
            </div>
            <p className="text-[11px] text-slate-300 leading-relaxed">
              Download all bot commands from A to Z (every category plugin, core engine &amp; master index) in a single <code className="text-emerald-300 font-mono">.zip</code> file.
            </p>
            <button
              type="button"
              onClick={onDownloadAllCommandsZip}
              disabled={isDownloadingCommandsZip}
              className="w-full py-2.5 px-4 rounded-xl font-extrabold text-xs text-slate-950 bg-gradient-to-r from-emerald-400 to-teal-300 hover:from-emerald-300 hover:to-teal-200 disabled:opacity-60 transition-all flex items-center justify-center space-x-2 shadow-lg shadow-emerald-500/20 cursor-pointer"
            >
              {isDownloadingCommandsZip ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Packing All Commands A–Z (.ZIP)...</span>
                </>
              ) : (
                <>
                  <Download className="w-4 h-4" />
                  <span>Download All Commands A–Z (.ZIP)</span>
                </>
              )}
            </button>
          </div>
        )}

        {/* Configuration Warning if ADMIN_PASSWORD is not set on server */}
        {!isConfigured && (
          <div className="p-3.5 rounded-xl bg-amber-950/70 border border-amber-500/40 text-amber-200 text-xs space-y-1.5">
            <div className="flex items-center space-x-2 font-bold text-amber-300">
              <AlertCircle className="w-4 h-4 text-amber-400 shrink-0" />
              <span>Server Configuration Required</span>
            </div>
            <p className="text-[11px] text-amber-200/90 leading-relaxed">
              The <code className="text-amber-100 font-mono bg-amber-900/60 px-1 py-0.5 rounded">ADMIN_PASSWORD</code> environment variable is not configured on the server. Admin access is disabled until configured.
            </p>
            <div className="pt-1 flex items-center space-x-1 text-[10px] text-amber-300/80">
              <Terminal className="w-3 h-3" />
              <span>Add <strong className="font-mono">ADMIN_PASSWORD="..."</strong> in your server environment or .env file.</span>
            </div>
          </div>
        )}

        {/* Error Message */}
        {errorMessage && (
          <div className="p-3.5 rounded-xl bg-rose-950/70 border border-rose-500/40 text-rose-200 text-xs flex items-start space-x-2.5">
            <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              <p className="font-bold text-rose-300">Authentication Failed</p>
              <p className="text-[11px] text-rose-200/90 leading-relaxed">{errorMessage}</p>
              {remainingAttempts !== null && remainingAttempts > 0 && (
                <p className="text-[10px] text-rose-300/80 font-medium pt-0.5">
                  Remaining attempts before lockout: {remainingAttempts}
                </p>
              )}
            </div>
          </div>
        )}

        {/* Form */}
        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label
              htmlFor="admin-password-input"
              className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-2"
            >
              Master Admin Password
            </label>
            <div className="relative">
              <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-500">
                <Lock className="w-4 h-4" />
              </div>
              <input
                id="admin-password-input"
                type={showPassword ? 'text' : 'password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter admin password..."
                disabled={isLoading || !isConfigured}
                required
                className="w-full pl-9 pr-10 py-2.5 rounded-xl bg-slate-950 border border-slate-700/80 text-white placeholder-slate-500 text-xs focus:outline-none focus:border-cyan-400 font-mono"
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                className="absolute inset-y-0 right-0 pr-3 flex items-center text-slate-400 hover:text-slate-200 cursor-pointer"
                aria-label={showPassword ? 'Hide password' : 'Show password'}
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <button
            type="submit"
            disabled={isLoading || !password.trim() || !isConfigured}
            className="w-full py-2.5 px-4 rounded-xl font-bold text-xs sm:text-sm text-slate-950 bg-gradient-to-r from-cyan-400 to-cyan-300 hover:from-cyan-300 hover:to-cyan-200 active:scale-[0.98] transition-all disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center space-x-2 shadow-lg shadow-cyan-500/20 cursor-pointer"
          >
            {isLoading ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Authenticating with Server...</span>
              </>
            ) : (
              <>
                <KeyRound className="w-4 h-4" />
                <span>Unlock Admin Dashboard</span>
              </>
            )}
          </button>
        </form>

        {/* Security Notice */}
        <div className="pt-4 border-t border-slate-800 text-center">
          <p className="text-[11px] text-slate-500 flex items-center justify-center space-x-1">
            <Lock className="w-3 h-3 text-cyan-400" />
            <span>End-to-End Server-Side Protection • Rate Limited</span>
          </p>
        </div>
      </div>
    </div>
  );
};
