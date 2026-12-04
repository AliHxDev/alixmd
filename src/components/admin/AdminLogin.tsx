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
  Sparkles,
} from 'lucide-react';
import { apiFetch } from '../../config/backendUrl';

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
    <div className="w-full max-w-md mx-auto px-4 py-8 relative">
      {/* Back button (only shown if provided) */}
      {onBackToPublic && (
        <div className="mb-5">
          <button
            onClick={onBackToPublic}
            className="px-3.5 py-2 rounded-full glass-orb text-xs font-extrabold text-[#18181b] inline-flex items-center space-x-2 cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5 text-[#2b44b8]" />
            <span>Back to WhatsApp Pairing Site</span>
          </button>
        </div>
      )}

      <div className="liquid-glass-box clay-board rounded-3xl p-6 sm:p-8 space-y-6">
        {/* Header */}
        <div className="text-center flex flex-col items-center space-y-2.5">
          <div className="w-14 h-14 rounded-full glass-orb glass-orb-blue flex items-center justify-center mx-auto">
            <ShieldCheck className="w-7 h-7 text-white" />
          </div>
          <div className="inline-flex items-center gap-1.5 px-3 py-0.5 rounded-full glass-orb glass-orb-amber text-[10px] font-mono font-extrabold uppercase tracking-wider">
            <Sparkles className="w-3 h-3" />
            <span>OWNER CONTROL VAULT</span>
          </div>
          <h2 className="text-2xl sm:text-3xl font-black text-[#09090b] tracking-tight">
            Owner Admin Portal
          </h2>
          <p className="text-[#52525b] text-xs font-medium leading-relaxed">
            Enter your authorized{' '}
            <code className="px-1.5 py-0.5 rounded-md clay-well text-[#2b44b8] font-mono font-bold">
              ADMIN_PASSWORD
            </code>{' '}
            to manage ALI-MD BOT.
          </p>
        </div>

        {/* Configuration Warning if ADMIN_PASSWORD is not set on server */}
        {!isConfigured && (
          <div className="p-4 rounded-2xl clay-well border border-[#f59e0b]/50 text-[#18181b] text-xs space-y-1.5">
            <div className="flex items-center space-x-2 font-extrabold text-[#09090b]">
              <AlertCircle className="w-4 h-4 text-[#d97706] shrink-0" />
              <span>Server Configuration Required</span>
            </div>
            <p className="text-[11px] text-[#52525b] leading-relaxed">
              The <code className="font-mono font-bold text-[#09090b]">ADMIN_PASSWORD</code>{' '}
              environment variable is not configured on the server. Admin access is disabled until
              configured.
            </p>
            <div className="pt-1 flex items-center space-x-1 text-[10px] text-[#52525b] font-mono">
              <Terminal className="w-3 h-3 text-[#2b44b8]" />
              <span>
                Add <strong>ADMIN_PASSWORD="..."</strong> in your server environment or .env file.
              </span>
            </div>
          </div>
        )}

        {/* Error Message */}
        {errorMessage && (
          <div className="p-4 rounded-2xl clay-well border border-[#d93d2a]/40 text-xs flex items-start space-x-2.5">
            <div className="w-7 h-7 rounded-full glass-orb glass-orb-red flex items-center justify-center shrink-0">
              <AlertCircle className="w-4 h-4 text-white" />
            </div>
            <div className="space-y-0.5">
              <p className="font-extrabold text-[#961f12]">Authentication Failed</p>
              <p className="text-[11px] text-[#52525b] leading-relaxed font-medium">{errorMessage}</p>
              {remainingAttempts !== null && remainingAttempts > 0 && (
                <p className="text-[10px] text-[#961f12] font-mono font-bold pt-0.5">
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
              className="block text-xs font-extrabold text-[#18181b] uppercase tracking-wider mb-2"
            >
              Master Admin Password
            </label>
            <div className="relative">
              <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-[#52525b]">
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
                className="w-full pl-10 pr-11 py-3 rounded-2xl clay-well text-xs font-mono font-bold text-[#09090b] placeholder-[#71717a]"
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                className="absolute inset-y-0 right-0 pr-3.5 flex items-center text-[#52525b] hover:text-[#09090b] cursor-pointer"
                aria-label={showPassword ? 'Hide password' : 'Show password'}
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <button
            type="submit"
            disabled={isLoading || !password.trim() || !isConfigured}
            className="w-full py-3.5 px-5 rounded-2xl font-extrabold text-xs sm:text-sm glass-orb glass-orb-blue disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center space-x-2 cursor-pointer"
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
        <div className="pt-4 border-t border-white/60 text-center">
          <p className="text-[11px] font-semibold text-[#52525b] flex items-center justify-center space-x-1.5">
            <Lock className="w-3.5 h-3.5 text-[#2b44b8]" />
            <span>End-to-End Server-Side Protection • Rate Limited</span>
          </p>
        </div>
      </div>
    </div>
  );
};
