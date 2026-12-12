import React, { useState } from 'react';
import {
  Smartphone,
  Copy,
  Check,
  AlertCircle,
  Loader2,
  CheckCircle2,
  ArrowRight,
  Wifi,
  WifiOff,
  RotateCcw,
  Sparkles,
} from 'lucide-react';
import type { BotStatus } from '../types';
import { validatePhoneNumber, formatPairingCode } from '../utils/phone';

interface PairingSectionProps {
  status: BotStatus | null;
  onPair: (phone: string) => Promise<void>;
  onReset: () => Promise<void>;
  isPairingLoading: boolean;
  pairingError: string | null;
}

const COMMON_COUNTRIES = [
  { code: '', name: 'Auto-Detect (Any Country +)' },
  { code: '+92', name: 'Pakistan (+92)' },
  { code: '+91', name: 'India (+91)' },
  { code: '+1', name: 'US / Canada (+1)' },
  { code: '+44', name: 'UK (+44)' },
  { code: '+971', name: 'UAE (+971)' },
  { code: '+966', name: 'Saudi Arabia (+966)' },
  { code: '+234', name: 'Nigeria (+234)' },
  { code: '+62', name: 'Indonesia (+62)' },
  { code: '+55', name: 'Brazil (+55)' },
  { code: '+54', name: 'Argentina (+54)' },
  { code: '+52', name: 'Mexico (+52)' },
  { code: '+27', name: 'South Africa (+27)' },
  { code: '+880', name: 'Bangladesh (+880)' },
  { code: '+49', name: 'Germany (+49)' },
  { code: '+90', name: 'Turkey (+90)' },
];

export const PairingSection: React.FC<PairingSectionProps> = ({
  status,
  onPair,
  onReset,
  isPairingLoading,
  pairingError,
}) => {
  const [selectedCountryCode, setSelectedCountryCode] = useState('+92');
  const [phoneNumber, setPhoneNumber] = useState('');
  const [copied, setCopied] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [isResetting, setIsResetting] = useState(false);

  const isConnected = status?.connected ?? false;
  const connectionState = status?.connectionState ?? 'idle';
  const pairingCode = status?.pairingCode;

  const handleCopyCode = async () => {
    if (!pairingCode) return;
    try {
      // Copy clean 8 characters without dash for direct pasting into WhatsApp
      const cleanCode = pairingCode.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
      await navigator.clipboard.writeText(cleanCode);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // fallback
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);

    const validation = validatePhoneNumber(phoneNumber, selectedCountryCode);
    if (!validation.valid || !validation.normalized) {
      setLocalError(validation.error || 'Please enter a valid phone number');
      return;
    }

    await onPair(validation.normalized);
  };

  const handleResetClick = async () => {
    if (confirm('Are you sure you want to unlink and reset the session?')) {
      setIsResetting(true);
      try {
        await onReset();
      } finally {
        setIsResetting(false);
      }
    }
  };

  // Split pairing code into characters for clear visual boxes
  const cleanCodeChars = pairingCode
    ? pairingCode.replace(/[^A-Za-z0-9]/g, '').toUpperCase().split('')
    : [];

  return (
    <div className="w-full max-w-xl mx-auto space-y-6">
      {/* Simple Connection Status Banner */}
      <div className="flex items-center justify-between p-3.5 rounded-xl bg-slate-900/80 border border-slate-800 text-xs">
        <span className="text-slate-400 font-medium">Connection Status:</span>
        <div className="flex items-center space-x-1.5 font-semibold">
          {isConnected ? (
            <span className="text-emerald-400 flex items-center space-x-1">
              <span className="w-2 h-2 rounded-full bg-emerald-400 animate-ping mr-1" />
              <Wifi className="w-3.5 h-3.5" />
              <span>Connected Successfully ✅</span>
            </span>
          ) : connectionState === 'pairing' ? (
            <span className="text-amber-300 flex items-center space-x-1">
              <span className="w-2 h-2 rounded-full bg-amber-400 animate-pulse mr-1" />
              <span>Awaiting Code Entry in WhatsApp</span>
            </span>
          ) : connectionState === 'connecting' ? (
            <span className="text-cyan-300 flex items-center space-x-1">
              <span className="w-2 h-2 rounded-full bg-cyan-400 animate-pulse mr-1" />
              <span>Connecting to WhatsApp...</span>
            </span>
          ) : (
            <span className="text-slate-400 flex items-center space-x-1">
              <WifiOff className="w-3.5 h-3.5" />
              <span>Not Connected</span>
            </span>
          )}
        </div>
      </div>

      {isConnected ? (
        /* Connected State */
        <div className="glass-panel-glow rounded-2xl p-6 sm:p-8 text-center border-emerald-500/40 bg-gradient-to-b from-emerald-950/25 to-slate-900/90 space-y-4">
          <div className="inline-flex items-center justify-center w-14 h-14 rounded-full bg-emerald-500/20 border border-emerald-400/40 text-emerald-400 mx-auto">
            <CheckCircle2 className="w-8 h-8" />
          </div>

          <h2 className="text-2xl font-extrabold text-white">
            Connected Successfully! ✅
          </h2>

          <p className="text-slate-300 text-sm max-w-md mx-auto leading-relaxed">
            Your WhatsApp account is successfully linked. ALI-MD BOT is running automatically.
          </p>

          <div className="py-2 px-4 rounded-xl bg-slate-950/70 border border-slate-800 text-xs text-slate-300 inline-block font-mono">
            Session Status: <strong className="text-emerald-400">🔒 Active &amp; Privacy Protected</strong>
          </div>

          <div className="pt-2 text-xs text-slate-400">
            Open WhatsApp and send <code className="text-cyan-300 font-bold bg-cyan-950/80 px-2 py-0.5 rounded border border-cyan-500/30">.alive</code> in any chat.
          </div>

          <div className="pt-4 border-t border-slate-800/80">
            <button
              onClick={handleResetClick}
              disabled={isResetting}
              className="text-xs text-slate-400 hover:text-rose-400 transition-colors flex items-center justify-center space-x-1 mx-auto cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" />
              <span>{isResetting ? 'Unlinking...' : 'Unlink / Link Different Number'}</span>
            </button>
          </div>
        </div>
      ) : (
        /* Pairing Form & Code Card */
        <div className="glass-panel rounded-2xl p-6 sm:p-8 space-y-6">
          <div className="text-center space-y-1.5">
            <h2 className="text-2xl font-extrabold text-white tracking-tight">
              Connect Your WhatsApp
            </h2>
            <p className="text-slate-400 text-xs sm:text-sm">
              Enter your WhatsApp number to generate a real pairing code.
            </p>
          </div>

          {/* Error Message */}
          {(localError || pairingError) && (
            <div className="p-3.5 rounded-xl bg-rose-950/60 border border-rose-500/40 text-rose-200 text-xs flex items-start space-x-2.5">
              <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
              <div>
                <p className="font-bold">Pairing Error</p>
                <p className="text-rose-300 mt-0.5">{localError || pairingError}</p>
              </div>
            </div>
          )}

          {/* Form */}
          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label
                htmlFor="phone-input"
                className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-2"
              >
                WhatsApp Number
              </label>

              <div className="flex flex-col sm:flex-row gap-2">
                <div className="sm:w-44 shrink-0">
                  <label htmlFor="country-select" className="sr-only">Country Code</label>
                  <select
                    id="country-select"
                    value={selectedCountryCode}
                    onChange={(e) => setSelectedCountryCode(e.target.value)}
                    disabled={isPairingLoading}
                    className="w-full px-3 py-2.5 rounded-xl bg-slate-950 border border-slate-700/80 text-white text-xs focus:outline-none focus:border-cyan-400"
                  >
                    {COMMON_COUNTRIES.map((c) => (
                      <option key={c.code} value={c.code}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="relative flex-1">
                  <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-400">
                    <Smartphone className="w-4 h-4" />
                  </div>
                  <input
                    id="phone-input"
                    type="tel"
                    inputMode="tel"
                    maxLength={28}
                    value={phoneNumber}
                    onChange={(e) => {
                      setPhoneNumber(e.target.value);
                      if (localError) setLocalError(null);
                    }}
                    placeholder={selectedCountryCode ? 'e.g. 0300 1234567' : 'e.g. +971 50 123 4567'}
                    disabled={isPairingLoading}
                    required
                    className="w-full pl-9 pr-3 py-2.5 rounded-xl bg-slate-950 border border-slate-700/80 text-white placeholder-slate-500 text-xs font-mono focus:outline-none focus:border-cyan-400"
                  />
                </div>
              </div>
              <p className="text-[11px] text-slate-400 mt-1.5">
                Any country supported: choose <code className="text-cyan-300">Auto-Detect</code> and enter with country code (e.g. <code className="text-cyan-300">+44...</code>, <code className="text-cyan-300">+971...</code>, <code className="text-cyan-300">+55...</code>).
              </p>
            </div>

            {/* Single Generate Button */}
            <button
              type="submit"
              disabled={isPairingLoading || !phoneNumber.trim()}
              className="w-full py-3 px-4 rounded-xl font-bold text-xs sm:text-sm text-slate-950 bg-gradient-to-r from-cyan-400 to-cyan-300 hover:from-cyan-300 hover:to-cyan-200 active:scale-[0.98] transition-all disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center space-x-2 shadow-lg shadow-cyan-500/20 cursor-pointer"
            >
              {isPairingLoading ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Requesting Real Pairing Code...</span>
                </>
              ) : (
                <>
                  <span>Generate Pairing Code</span>
                  <ArrowRight className="w-4 h-4" />
                </>
              )}
            </button>
          </form>

          {/* Pairing Code Display Area */}
          {pairingCode && (
            <div className="p-5 rounded-xl bg-slate-950 border-2 border-cyan-400/60 shadow-2xl space-y-4">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold uppercase tracking-wider text-cyan-400 flex items-center space-x-1.5">
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>Your Official WhatsApp Pairing Code</span>
                </span>
                <span className="text-[10px] text-amber-300 font-medium px-2 py-0.5 rounded bg-amber-950/70 border border-amber-500/30 animate-pulse">
                  Active
                </span>
              </div>

              {/* Individual Character Boxes */}
              <div className="flex items-center justify-center gap-1.5 sm:gap-2 select-all my-2">
                {cleanCodeChars.slice(0, 4).map((char, index) => (
                  <div
                    key={`char-1-${index}`}
                    className="w-8 h-10 sm:w-10 sm:h-12 flex items-center justify-center rounded-lg bg-slate-900 border border-cyan-500/50 text-white font-mono text-xl sm:text-2xl font-extrabold shadow-inner"
                  >
                    {char}
                  </div>
                ))}
                <span className="text-cyan-400 text-xl font-bold px-1">-</span>
                {cleanCodeChars.slice(4, 8).map((char, index) => (
                  <div
                    key={`char-2-${index}`}
                    className="w-8 h-10 sm:w-10 sm:h-12 flex items-center justify-center rounded-lg bg-slate-900 border border-cyan-500/50 text-white font-mono text-xl sm:text-2xl font-extrabold shadow-inner"
                  >
                    {char}
                  </div>
                ))}
              </div>

              {/* Copy Button */}
              <div className="flex justify-center">
                <button
                  onClick={handleCopyCode}
                  className={`px-4 py-2 rounded-xl text-xs font-bold flex items-center space-x-2 transition-all cursor-pointer shadow-md ${
                    copied
                      ? 'bg-emerald-600 text-white shadow-emerald-600/30'
                      : 'bg-cyan-500 hover:bg-cyan-400 text-slate-950 shadow-cyan-500/20'
                  }`}
                  aria-label="Copy pairing code"
                >
                  {copied ? (
                    <>
                      <Check className="w-4 h-4" />
                      <span>Code Copied!</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-4 h-4" />
                      <span>Copy 8-Digit Code</span>
                    </>
                  )}
                </button>
              </div>

              {/* Instructions on how to enter to prevent "Incorrect Code" */}
              <div className="p-3 rounded-lg bg-slate-900/90 border border-slate-800 text-[11px] text-slate-300 space-y-1.5 leading-relaxed">
                <p className="text-cyan-300 font-semibold flex items-center space-x-1">
                  <span>⚠️ Important to avoid "Incorrect Code":</span>
                </p>
                <ul className="list-disc list-inside space-y-1 text-slate-400 text-[11px]">
                  <li>
                    Phone par sirf <strong>8 letters/digits</strong> type karein (dash <code className="text-cyan-300 font-mono">-</code> likhne ki zaroorat nahi hai).
                  </li>
                  <li>
                    Code aate hi agle 1-2 minute ke andar WhatsApp par daal dein.
                  </li>
                  <li>
                    Phone ka internet on rakhein aur WhatsApp band na karein jab tak link na ho jaye.
                  </li>
                </ul>
              </div>
            </div>
          )}

          {/* Short Instructions Section */}
          <div className="pt-4 border-t border-slate-800 space-y-2.5">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-300">
              How to Link WhatsApp (Steps)
            </h3>
            <ol className="text-xs text-slate-400 space-y-1.5 list-decimal list-inside leading-relaxed">
              <li>Open <strong className="text-white">WhatsApp</strong> on your phone.</li>
              <li>Tap <strong className="text-white">Settings</strong> (or 3 dots ⋮) → <strong className="text-white">Linked Devices</strong>.</li>
              <li>Tap <strong className="text-white">Link a Device</strong> → choose <strong className="text-cyan-300">Link with phone number instead</strong> at the bottom.</li>
              <li>Enter the <strong className="text-white">8-character code</strong> displayed above.</li>
            </ol>
          </div>
        </div>
      )}
    </div>
  );
};
