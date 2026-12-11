import React, { useState } from 'react';
import {
  ShieldCheck,
  Lock,
  User,
  Eye,
  EyeOff,
  Loader2,
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Terminal,
} from 'lucide-react';
import { apiFetch } from '../../config/backendUrl';
import { OWNER_PROFILE_IMAGE_URL } from '../../utils/pairingPortal';

interface AdminLoginProps {
  onLoginSuccess: (token: string) => void;
  onBackToPublic?: () => void;
  isConfigured: boolean;
}

export const AdminLogin: React.FC<AdminLoginProps> = ({
  onLoginSuccess,
  onBackToPublic,
  isConfigured,
}) => {
  const [username, setUsername] = useState('owner');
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
        body: JSON.stringify({ username: username.trim() || 'owner', password }),
      });

      const rawText = await res.text();
      let data: any = null;
      try {
        data = rawText ? JSON.parse(rawText) : null;
      } catch {
        data = null;
      }

      if (!res.ok || !data?.success) {
        if (data?.remainingAttempts !== undefined) {
          setRemainingAttempts(data.remainingAttempts);
        }
        throw new Error(
          data?.error ||
            (res.status >= 500
              ? 'Server is starting up or temporarily unavailable. Please wait a few seconds and try again.'
              : 'Authentication failed. Please check your password and try again.')
        );
      }

      if (data.data?.token) {
        onLoginSuccess(data.data.token);
      }
    } catch (err: any) {
      const msg = String(err?.message || '').trim();
      if (/failed to fetch|networkerror|load failed/i.test(msg)) {
        setErrorMessage(
          'Could not reach the Heroku bot server. Please check your internet connection or wait 5 seconds for the server to wake up, then try again.'
        );
      } else {
        setErrorMessage(msg || 'Login failed.');
      }
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="w-full max-w-md mx-auto">
      <div className="exec-glass rounded-3xl p-7 sm:p-9 space-y-6">
        {/* Top Gateway Identity */}
        <div className="flex flex-col items-center text-center space-y-3">
          {/* Subtle Sapphire Security Pill Badge */}
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-blue-50/90 border border-blue-200/80 text-blue-700 text-[11px] font-bold tracking-wide">
            <span className="relative flex h-2 w-2">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-blue-400 opacity-75" />
              <span className="relative inline-flex rounded-full h-2 w-2 bg-blue-600" />
            </span>
            <span>Security Gateway</span>
          </div>

          {/* Official AliXBot Brand Emblem */}
          <div className="w-16 h-16 rounded-2xl overflow-hidden shadow-lg shadow-slate-900/20 ring-2 ring-blue-500/30 bg-white">
            <img
              src={OWNER_PROFILE_IMAGE_URL}
              alt="AliXBot — by Ali Gillani"
              className="w-full h-full object-cover block"
            />
          </div>

          {/* Bold Heading & Concise Subtitle */}
          <div className="space-y-1">
            <h1 className="text-2xl font-extrabold text-slate-950 tracking-tight">
              Executive Admin Console
            </h1>
            <p className="text-xs sm:text-sm text-slate-600 font-medium leading-relaxed">
              Sign in with your authorized operator credentials to manage ALI-MD BOT.
            </p>
          </div>
        </div>

        {/* Configuration Warning if ADMIN_PASSWORD is not set on server */}
        {!isConfigured && (
          <div className="p-4 rounded-2xl bg-amber-50/90 border border-amber-200/90 text-amber-950 text-xs space-y-1.5">
            <div className="flex items-center gap-2 font-bold text-amber-900">
              <AlertCircle className="w-4 h-4 text-amber-600 shrink-0" />
              <span>Server Configuration Required</span>
            </div>
            <p className="text-[11px] text-amber-800 leading-relaxed">
              The <code className="font-mono font-bold text-amber-950">ADMIN_PASSWORD</code>{' '}
              environment variable is not configured on the server.
            </p>
            <div className="pt-0.5 flex items-center gap-1.5 text-[10px] text-amber-700 font-mono">
              <Terminal className="w-3 h-3 text-amber-600 shrink-0" />
              <span>Set ADMIN_PASSWORD in your environment or .env file.</span>
            </div>
          </div>
        )}

        {/* Error Alert */}
        {errorMessage && (
          <div className="p-3.5 rounded-2xl bg-rose-50/95 border border-rose-200 text-xs flex items-start gap-2.5">
            <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              <p className="font-bold text-rose-900">Authentication Failed</p>
              <p className="text-[11px] text-rose-700 leading-relaxed">{errorMessage}</p>
              {remainingAttempts !== null && remainingAttempts > 0 && (
                <p className="text-[10px] text-rose-700 font-mono font-semibold pt-0.5 tabular-nums">
                  Remaining attempts before lockout: {remainingAttempts}
                </p>
              )}
            </div>
          </div>
        )}

        {/* Authentication Form */}
        <form onSubmit={handleSubmit} className="space-y-4">
          {/* Username Field */}
          <div className="space-y-1.5">
            <label
              htmlFor="admin-username-input"
              className="block text-[10px] font-bold text-slate-500 uppercase tracking-widest"
            >
              Operator Username
            </label>
            <div className="relative">
              <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none z-10 text-slate-400">
                <User className="w-4 h-4" />
              </div>
              <input
                id="admin-username-input"
                type="text"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="owner"
                autoComplete="username"
                disabled={isLoading || !isConfigured}
                className="exec-input w-full pl-10 pr-4 py-3 rounded-2xl text-sm font-semibold text-slate-950 disabled:opacity-60"
              />
            </div>
          </div>

          {/* Access Key / Password Field */}
          <div className="space-y-1.5">
            <label
              htmlFor="admin-password-input"
              className="block text-[10px] font-bold text-slate-500 uppercase tracking-widest"
            >
              Access Key / Password
            </label>
            <div className="relative">
              <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none z-10 text-slate-400">
                <Lock className="w-4 h-4" />
              </div>
              <input
                id="admin-password-input"
                type={showPassword ? 'text' : 'password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter your master access key..."
                autoComplete="current-password"
                disabled={isLoading || !isConfigured}
                required
                className="exec-input w-full pl-10 pr-11 py-3 rounded-2xl text-sm font-mono font-semibold text-slate-950 disabled:opacity-60"
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                className="absolute inset-y-0 right-0 pr-3.5 flex items-center z-10 text-slate-400 hover:text-slate-700 transition-colors cursor-pointer"
                aria-label={showPassword ? 'Hide password' : 'Show password'}
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          {/* Primary Sapphire Submit Button */}
          <button
            type="submit"
            disabled={isLoading || !password.trim() || !isConfigured}
            className="exec-sapphire-btn w-full py-3.5 px-5 rounded-2xl font-bold text-sm flex items-center justify-center gap-2 cursor-pointer disabled:opacity-75 disabled:cursor-not-allowed mt-2"
          >
            {isLoading ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Authenticating...</span>
              </>
            ) : (
              <>
                <span>Authenticate &amp; Enter Console</span>
                <ArrowRight className="w-4 h-4" />
              </>
            )}
          </button>
        </form>

        {/* Clean Card Footer Strip */}
        <div className="pt-4 border-t border-slate-200/80 flex items-center justify-between text-xs">
          {onBackToPublic ? (
            <button
              type="button"
              onClick={onBackToPublic}
              className="inline-flex items-center gap-1.5 font-semibold text-slate-600 hover:text-blue-700 transition-colors cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Back to Website</span>
            </button>
          ) : (
            <a
              href="/bot"
              className="inline-flex items-center gap-1.5 font-semibold text-slate-600 hover:text-blue-700 transition-colors"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Back to Website</span>
            </a>
          )}

          <span className="font-mono text-[11px] font-bold text-slate-500">
            ALI-MD BOT
          </span>
        </div>
      </div>
    </div>
  );
};
