import React, { useState, useEffect, useRef } from 'react';
import {
  Smartphone,
  Copy,
  Check,
  RefreshCw,
  Sparkles,
  Shield,
  Zap,
  Lock,
  ArrowRight,
  Bot,
  Flame,
  DownloadCloud,
  ChevronDown,
  Info,
  Radio,
  CheckCircle2,
} from 'lucide-react';

interface Country {
  name: string;
  code: string;
  dialCode: string;
  flag: string;
}

const COUNTRIES: Country[] = [
  { name: 'Pakistan', code: 'PK', dialCode: '+92', flag: '🇵🇰' },
  { name: 'India', code: 'IN', dialCode: '+91', flag: '🇮🇳' },
  { name: 'Bangladesh', code: 'BD', dialCode: '+880', flag: '🇧🇩' },
  { name: 'Nigeria', code: 'NG', dialCode: '+234', flag: '🇳🇬' },
  { name: 'United Kingdom', code: 'GB', dialCode: '+44', flag: '🇬🇧' },
  { name: 'United States', code: 'US', dialCode: '+1', flag: '🇺🇸' },
  { name: 'United Arab Emirates', code: 'AE', dialCode: '+971', flag: '🇦🇪' },
  { name: 'Saudi Arabia', code: 'SA', dialCode: '+966', flag: '🇸🇦' },
  { name: 'Indonesia', code: 'ID', dialCode: '+62', flag: '🇮🇩' },
  { name: 'South Africa', code: 'ZA', dialCode: '+27', flag: '🇿🇦' },
  { name: 'Germany', code: 'DE', dialCode: '+49', flag: '🇩🇪' },
  { name: 'Canada', code: 'CA', dialCode: '+1', flag: '🇨🇦' },
];

export default function App() {
  // Base API path: defaults to relative /api (proxied securely by Vercel edge rewrites)
  // No hosting or server URLs are exposed in the client bundle or page source
  const apiBase = ((import.meta as any).env?.VITE_BACKEND_URL || '').trim().replace(/\/+$/, '');

  // Live Server Health Status
  const [serverStatus, setServerStatus] = useState<'checking' | 'online' | 'waking' | 'offline'>('checking');
  const [isWakingUp, setIsWakingUp] = useState(false);

  // Phone Input & Selection
  const [selectedCountry, setSelectedCountry] = useState<Country>(COUNTRIES[0]);
  const [phoneNumber, setPhoneNumber] = useState('');
  const [isLoadingCode, setIsLoadingCode] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Pairing Code Generation & Timers
  const [pairingCode, setPairingCode] = useState<string | null>(null);
  const [formattedCode, setFormattedCode] = useState<string | null>(null);
  const [expiresIn, setExpiresIn] = useState<number>(60);
  const [copied, setCopied] = useState(false);
  const [isPairedSuccess, setIsPairedSuccess] = useState(false);
  const [connectedUserJid, setConnectedUserJid] = useState<string | null>(null);
  const [isCustomCode, setIsCustomCode] = useState(false);

  // FAQ Accordion Active State
  const [openFaq, setOpenFaq] = useState<number | null>(null);

  const countdownTimerRef = useRef<any>(null);
  const pollTimerRef = useRef<any>(null);

  // Check backend server health securely via edge rewrite
  const checkServerHealth = async () => {
    setServerStatus((prev) => (prev === 'online' ? 'online' : 'checking'));

    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 12000);

      const res = await fetch(`${apiBase}/api/status`, {
        signal: controller.signal,
        headers: { Accept: 'application/json' },
      });
      clearTimeout(timeout);

      if (res.ok) {
        const json = await res.json().catch(() => ({}));
        setServerStatus('online');
        setIsWakingUp(false);
        if (json.data?.connected) {
          setIsPairedSuccess(true);
          setConnectedUserJid(json.data.userJid);
        }
      } else {
        setServerStatus('offline');
      }
    } catch {
      // If server is cold-starting or waking up from sleep
      setServerStatus('waking');
      setIsWakingUp(true);
    }
  };

  useEffect(() => {
    checkServerHealth();
    const interval = setInterval(() => checkServerHealth(), 20000);
    return () => clearInterval(interval);
  }, []);

  // Request 8-digit Baileys code
  const handleRequestCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);
    setCopied(false);

    let rawDigits = phoneNumber.replace(/[^0-9]/g, '');
    if (rawDigits.startsWith('0')) {
      rawDigits = rawDigits.substring(1);
    }

    if (!rawDigits || rawDigits.length < 7) {
      setErrorMessage('Please enter a valid phone number (at least 7 digits).');
      return;
    }

    const countryCodeDigits = selectedCountry.dialCode.replace(/[^0-9]/g, '');
    let fullPhone = rawDigits;
    if (!rawDigits.startsWith(countryCodeDigits)) {
      fullPhone = `${countryCodeDigits}${rawDigits}`;
    }

    setIsLoadingCode(true);

    try {
      const res = await fetch(`${apiBase}/api/pair`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({ phone: fullPhone }),
      });

      const json = await res.json().catch(() => ({}));

      if (!res.ok || !json.success) {
        throw new Error(json.error || `Server returned status ${res.status}. Please check your connection.`);
      }

      const code = json.data?.pairingCode || '';
      const formatted =
        json.data?.formattedCode || (code.length === 8 ? `${code.slice(0, 4)}-${code.slice(4)}` : code);

      setPairingCode(code);
      setFormattedCode(formatted);
      setIsCustomCode(Boolean(json.data?.isCustomCode));
      setExpiresIn(60);
      setIsPairedSuccess(false);

      if (countdownTimerRef.current) clearInterval(countdownTimerRef.current);
      countdownTimerRef.current = setInterval(() => {
        setExpiresIn((prev) => {
          if (prev <= 1) {
            if (countdownTimerRef.current) clearInterval(countdownTimerRef.current);
            return 0;
          }
          return prev - 1;
        });
      }, 1000);

      startPollingStatus();
    } catch (err: any) {
      if (serverStatus === 'waking' || err.message?.includes('Failed to fetch')) {
        setErrorMessage(
          'Server is currently initializing (~15s). Please wait a moment and try again.'
        );
      } else {
        setErrorMessage(err.message || 'Error generating pairing code. Please try again.');
      }
    } finally {
      setIsLoadingCode(false);
    }
  };

  // Poll for connection approval
  const startPollingStatus = () => {
    if (pollTimerRef.current) clearInterval(pollTimerRef.current);

    let attempts = 0;
    pollTimerRef.current = setInterval(async () => {
      attempts++;
      if (attempts > 35) {
        if (pollTimerRef.current) clearInterval(pollTimerRef.current);
        return;
      }

      try {
        const res = await fetch(`${apiBase}/api/status`);
        if (res.ok) {
          const json = await res.json();
          if (json.data?.connected) {
            setIsPairedSuccess(true);
            setConnectedUserJid(json.data.userJid);
            setPairingCode(null);
            if (pollTimerRef.current) clearInterval(pollTimerRef.current);
            if (countdownTimerRef.current) clearInterval(countdownTimerRef.current);
          }
        }
      } catch {
        // ignore poll errors
      }
    }, 3000);
  };

  const handleCopyCode = () => {
    if (!pairingCode) return;
    navigator.clipboard.writeText(pairingCode);
    setCopied(true);
    setTimeout(() => setCopied(false), 2500);
  };

  const handleResetPairing = () => {
    setPairingCode(null);
    setFormattedCode(null);
    setIsPairedSuccess(false);
    setErrorMessage(null);
    if (countdownTimerRef.current) clearInterval(countdownTimerRef.current);
    if (pollTimerRef.current) clearInterval(pollTimerRef.current);
  };

  return (
    <div className="min-h-screen bg-[#020617] text-slate-100 flex flex-col justify-between selection:bg-emerald-400 selection:text-slate-950 relative overflow-hidden font-sans">
      {/* Dynamic Animated Ambient Background Orbs */}
      <div className="absolute top-[-10%] left-1/2 -translate-x-1/2 w-[700px] sm:w-[900px] h-[450px] bg-gradient-to-b from-emerald-500/15 via-cyan-500/10 to-transparent blur-3xl pointer-events-none animate-pulse-glow" />
      <div className="absolute bottom-[-10%] right-[-10%] w-[500px] h-[500px] bg-emerald-600/10 blur-[120px] pointer-events-none" />
      <div className="absolute top-[40%] left-[-15%] w-[450px] h-[450px] bg-cyan-600/10 blur-[130px] pointer-events-none" />

      {/* Grid Mesh Pattern Overlay */}
      <div className="absolute inset-0 opacity-[0.03] pointer-events-none bg-[radial-gradient(#38bdf8_1px,transparent_1px)] [background-size:24px_24px]" />

      {/* ==================================================== */}
      {/* SLEEK TOP NAVBAR */}
      {/* ==================================================== */}
      <header className="border-b border-slate-800/60 bg-slate-950/70 backdrop-blur-xl sticky top-0 z-40">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between">
          {/* Brand Logo & Name */}
          <div className="flex items-center space-x-3">
            <div className="relative">
              <div className="w-10 h-10 rounded-2xl bg-gradient-to-tr from-emerald-400 via-cyan-400 to-teal-500 p-0.5 flex items-center justify-center shadow-lg shadow-emerald-500/20">
                <div className="w-full h-full bg-slate-950 rounded-[14px] flex items-center justify-center">
                  <Bot className="w-5 h-5 text-emerald-400" />
                </div>
              </div>
              <span className="absolute -bottom-0.5 -right-0.5 w-3.5 h-3.5 rounded-full bg-emerald-500 border-2 border-slate-950 flex items-center justify-center">
                <span className="w-1.5 h-1.5 rounded-full bg-white animate-ping" />
              </span>
            </div>

            <div>
              <div className="flex items-center space-x-2">
                <span className="font-extrabold text-white text-base tracking-tight bg-gradient-to-r from-white via-slate-100 to-slate-300 bg-clip-text">
                  Ali-MD
                </span>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase tracking-wider bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                  Instant Link
                </span>
              </div>
              <p className="text-[11px] text-slate-400 hidden sm:block">
                Automated Baileys WhatsApp Pairing
              </p>
            </div>
          </div>

          {/* Right Controls: Live Server Heartbeat Status */}
          <div className="flex items-center space-x-2.5">
            <div
              className={`px-3 py-1.5 rounded-xl border text-[11px] font-semibold flex items-center space-x-2 transition-all ${
                serverStatus === 'online'
                  ? 'bg-emerald-950/40 border-emerald-500/30 text-emerald-300'
                  : serverStatus === 'waking'
                  ? 'bg-amber-950/40 border-amber-500/30 text-amber-300 animate-pulse'
                  : 'bg-rose-950/40 border-rose-500/30 text-rose-300'
              }`}
            >
              {serverStatus === 'online' ? (
                <>
                  <span className="relative flex h-2 w-2">
                    <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                    <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500" />
                  </span>
                  <span>Server Online</span>
                </>
              ) : serverStatus === 'waking' ? (
                <>
                  <RefreshCw className="w-3.5 h-3.5 animate-spin text-amber-400" />
                  <span>Connecting...</span>
                </>
              ) : (
                <>
                  <Radio className="w-3.5 h-3.5 text-rose-400 animate-pulse" />
                  <span>Connecting...</span>
                </>
              )}
            </div>
          </div>
        </div>
      </header>

      {/* ==================================================== */}
      {/* MAIN HERO & INTERACTIVE PAIRING */}
      {/* ==================================================== */}
      <main className="max-w-4xl mx-auto px-4 py-8 sm:py-14 flex-1 w-full flex flex-col justify-center items-center space-y-10 relative z-10">
        {/* Animated Badge & Heading */}
        <div className="text-center space-y-3.5 max-w-xl">
          <div className="inline-flex items-center space-x-2 px-3.5 py-1.5 rounded-full bg-slate-900/80 border border-emerald-500/30 text-emerald-300 text-xs font-semibold shadow-inner">
            <Zap className="w-3.5 h-3.5 text-emerald-400 fill-emerald-400" />
            <span>Official Pairing Gateway • No QR Code Needed</span>
          </div>

          <h1 className="text-3xl sm:text-5xl font-black text-white tracking-tight leading-tight">
            Connect WhatsApp with{' '}
            <span className="shimmer-text">Zero Hassle</span>
          </h1>

          <p className="text-xs sm:text-sm text-slate-400 leading-relaxed max-w-md mx-auto">
            Generate your secure 8-digit Baileys code in seconds and link your device directly from WhatsApp without camera scanning.
          </p>
        </div>

        {/* Waking Server Notice */}
        {isWakingUp && (
          <div className="max-w-md w-full p-4 rounded-2xl bg-amber-950/40 border border-amber-500/30 text-amber-200 text-xs flex items-start space-x-3 shadow-lg">
            <RefreshCw className="w-4 h-4 text-amber-400 shrink-0 mt-0.5 animate-spin" />
            <div>
              <p className="font-bold">Connecting to bot server...</p>
              <p className="text-amber-300/80 text-[11px] mt-0.5">
                The cloud instance is initializing. This takes a few seconds on cloud hosting.
              </p>
            </div>
          </div>
        )}

        {/* ==================================================== */}
        {/* PAIRING INTERACTIVE CARD */}
        {/* ==================================================== */}
        <div className="w-full max-w-md animate-float">
          <div className="glass-card-glow rounded-3xl p-6 sm:p-8 space-y-6 relative overflow-hidden">
            {/* Top Card Gradient Accent */}
            <div className="absolute top-0 left-0 right-0 h-1 bg-gradient-to-r from-emerald-400 via-cyan-400 to-teal-400" />

            {!isPairedSuccess ? (
              <>
                {/* Number Input Form */}
                <form onSubmit={handleRequestCode} className="space-y-4">
                  <div>
                    <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-2">
                      Enter Your WhatsApp Number
                    </label>

                    <div className="flex gap-2">
                      {/* Country Select Dropdown */}
                      <select
                        value={selectedCountry.code}
                        onChange={(e) => {
                          const c = COUNTRIES.find((x) => x.code === e.target.value);
                          if (c) setSelectedCountry(c);
                        }}
                        className="px-3.5 py-3 rounded-2xl bg-slate-900 border border-slate-800 text-xs text-white focus:outline-none focus:border-emerald-400 cursor-pointer font-medium"
                      >
                        {COUNTRIES.map((c) => (
                          <option key={c.code} value={c.code} className="bg-slate-900 text-white">
                            {c.flag} {c.dialCode}
                          </option>
                        ))}
                      </select>

                      {/* Phone Number Input */}
                      <div className="relative flex-1">
                        <input
                          type="tel"
                          value={phoneNumber}
                          onChange={(e) => setPhoneNumber(e.target.value)}
                          placeholder="326 1234567"
                          required
                          disabled={isLoadingCode}
                          className="w-full px-4 py-3 rounded-2xl bg-slate-950 border border-slate-800 text-sm text-white font-mono focus:outline-none focus:border-emerald-400 placeholder:text-slate-600 font-bold tracking-wide"
                        />
                      </div>
                    </div>

                    <div className="flex items-center justify-between text-[11px] text-slate-500 mt-2">
                      <span>
                        Format:{' '}
                        <strong className="text-emerald-400 font-mono">
                          {selectedCountry.dialCode} 3XXXXXXXXX
                        </strong>
                      </span>
                      <span>No leading zero (0)</span>
                    </div>
                  </div>

                  {errorMessage && (
                    <div className="p-3.5 rounded-xl bg-rose-950/70 border border-rose-500/40 text-rose-200 text-xs flex items-center space-x-2.5">
                      <Info className="w-4 h-4 text-rose-400 shrink-0" />
                      <span>{errorMessage}</span>
                    </div>
                  )}

                  {/* Main Action Button */}
                  <button
                    type="submit"
                    disabled={isLoadingCode}
                    className="w-full py-4 px-6 rounded-2xl font-black text-xs sm:text-sm uppercase tracking-wider text-slate-950 bg-gradient-to-r from-emerald-400 via-teal-300 to-cyan-400 hover:from-emerald-300 hover:to-cyan-300 active:scale-[0.98] transition-all flex items-center justify-center space-x-2 shadow-xl shadow-emerald-500/25 cursor-pointer disabled:opacity-50"
                  >
                    {isLoadingCode ? (
                      <>
                        <RefreshCw className="w-4 h-4 animate-spin text-slate-950" />
                        <span>Generating Secure Code...</span>
                      </>
                    ) : (
                      <>
                        <Smartphone className="w-4 h-4 text-slate-950" />
                        <span>Get 8-Digit Pairing Code</span>
                        <ArrowRight className="w-4 h-4 text-slate-950" />
                      </>
                    )}
                  </button>
                </form>

                {/* Animated Pairing Code Display */}
                {pairingCode && (
                  <div className="mt-6 pt-6 border-t border-slate-800/80 space-y-4">
                    <div className="flex items-center justify-between text-xs text-slate-400">
                      <div className="flex items-center space-x-2">
                        <span className="font-bold uppercase tracking-wider text-emerald-400 flex items-center space-x-1.5">
                          <Sparkles className="w-3.5 h-3.5" />
                          <span>Your Pairing Code</span>
                        </span>
                        {isCustomCode && (
                          <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-cyan-500/20 text-cyan-300 border border-cyan-500/30 flex items-center gap-1 font-bold">
                            <Zap className="w-3 h-3 text-cyan-400" />
                            <span>VIP Code</span>
                          </span>
                        )}
                      </div>
                      <span className="text-[11px] font-mono">
                        Valid for:{' '}
                        <strong className={expiresIn <= 15 ? 'text-rose-400 font-bold' : 'text-slate-300'}>
                          {expiresIn}s
                        </strong>
                      </span>
                    </div>

                    {/* Segmented Glowing Display */}
                    <div className="p-5 rounded-2xl bg-slate-950 border border-emerald-500/40 text-center relative overflow-hidden group shadow-inner">
                      <div className="font-mono text-3xl sm:text-4xl font-extrabold text-transparent bg-clip-text bg-gradient-to-r from-emerald-300 via-white to-cyan-300 tracking-widest select-all">
                        {formattedCode}
                      </div>

                      {/* Expiration Progress Bar */}
                      <div className="absolute bottom-0 left-0 right-0 h-1 bg-slate-900">
                        <div
                          className={`h-full transition-all duration-1000 ${
                            expiresIn <= 15 ? 'bg-rose-500' : 'bg-emerald-400'
                          }`}
                          style={{ width: `${(expiresIn / 60) * 100}%` }}
                        />
                      </div>
                    </div>

                    {/* Action Controls */}
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={handleCopyCode}
                        className={`py-3 px-4 rounded-xl text-xs font-bold flex items-center justify-center space-x-1.5 transition-all cursor-pointer ${
                          copied
                            ? 'bg-emerald-500 text-slate-950 shadow-md shadow-emerald-500/25'
                            : 'bg-slate-900 hover:bg-slate-800 text-white border border-slate-800'
                        }`}
                      >
                        {copied ? (
                          <>
                            <Check className="w-4 h-4" />
                            <span>Copied Code!</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-4 h-4 text-emerald-400" />
                            <span>Copy Code</span>
                          </>
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={handleRequestCode}
                        disabled={isLoadingCode}
                        className="py-3 px-4 rounded-xl text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-slate-300 border border-slate-800 flex items-center justify-center space-x-1.5 cursor-pointer disabled:opacity-50"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        <span>Generate New</span>
                      </button>
                    </div>

                    <p className="text-[11px] text-center text-slate-400">
                      ⚡ Open WhatsApp on your phone now &amp; enter this code to connect.
                    </p>
                  </div>
                )}
              </>
            ) : (
              /* Success Celebration View (Clean & Secure) */
              <div className="text-center py-6 space-y-5">
                <div className="relative inline-flex items-center justify-center">
                  <div className="absolute w-20 h-20 rounded-full bg-emerald-500/20 radar-ring" />
                  <div className="w-16 h-16 rounded-full bg-emerald-500/20 border border-emerald-500/40 text-emerald-400 flex items-center justify-center shadow-lg shadow-emerald-500/20 relative z-10">
                    <CheckCircle2 className="w-8 h-8" />
                  </div>
                </div>

                <div className="space-y-1">
                  <h3 className="text-xl sm:text-2xl font-black text-white">
                    WhatsApp Linked Successfully! 🎉
                  </h3>
                  <p className="text-xs text-slate-400">
                    Your bot connection is now established and running 24/7.
                  </p>
                  {connectedUserJid && (
                    <p className="text-xs font-mono text-emerald-400 pt-1 font-semibold">
                      +{connectedUserJid.replace('@s.whatsapp.net', '')}
                    </p>
                  )}
                </div>

                {/* Popular Commands Showcase */}
                <div className="p-4 rounded-2xl bg-slate-950/80 border border-slate-800/80 text-left space-y-2.5">
                  <span className="text-[11px] font-bold text-emerald-400 uppercase tracking-wider block">
                    Available Commands on WhatsApp:
                  </span>
                  <div className="grid grid-cols-2 gap-2 text-xs font-mono text-slate-300">
                    <div className="p-2 rounded-lg bg-slate-900 border border-slate-800">
                      <strong className="text-emerald-300">.alive</strong>
                      <span className="text-slate-500 text-[10px] block font-sans">Check bot status</span>
                    </div>
                    <div className="p-2 rounded-lg bg-slate-900 border border-slate-800">
                      <strong className="text-cyan-300">.menu</strong>
                      <span className="text-slate-500 text-[10px] block font-sans">Full menu + picture</span>
                    </div>
                    <div className="p-2 rounded-lg bg-slate-900 border border-slate-800">
                      <strong className="text-amber-300">.ping</strong>
                      <span className="text-slate-500 text-[10px] block font-sans">Response speed</span>
                    </div>
                    <div className="p-2 rounded-lg bg-slate-900 border border-slate-800">
                      <strong className="text-pink-300">.runtime</strong>
                      <span className="text-slate-500 text-[10px] block font-sans">Active uptime</span>
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={handleResetPairing}
                  className="w-full py-3 px-4 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-800 text-xs font-bold text-slate-300 cursor-pointer transition-colors"
                >
                  Pair Another Device
                </button>
              </div>
            )}
          </div>
        </div>

        {/* ==================================================== */}
        {/* HOW TO LINK - VISUAL 3-STEP GUIDE */}
        {/* ==================================================== */}
        <div className="w-full max-w-2xl glass-card rounded-3xl p-6 sm:p-8 space-y-5">
          <div className="flex items-center space-x-2 text-emerald-400">
            <Smartphone className="w-5 h-5" />
            <h3 className="text-sm sm:text-base font-bold text-white uppercase tracking-wider">
              How to Link in 3 Simple Steps
            </h3>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="p-4 rounded-2xl bg-slate-950/70 border border-slate-800/80 space-y-2">
              <span className="w-6 h-6 rounded-full bg-emerald-500/20 text-emerald-400 font-mono text-xs font-bold flex items-center justify-center">
                1
              </span>
              <h4 className="text-xs font-bold text-white">Open WhatsApp</h4>
              <p className="text-[11px] text-slate-400 leading-relaxed">
                Open WhatsApp &gt; tap <strong>Settings</strong> (or 3 dots) &gt; select <strong>Linked Devices</strong>.
              </p>
            </div>

            <div className="p-4 rounded-2xl bg-slate-950/70 border border-slate-800/80 space-y-2">
              <span className="w-6 h-6 rounded-full bg-cyan-500/20 text-cyan-400 font-mono text-xs font-bold flex items-center justify-center">
                2
              </span>
              <h4 className="text-xs font-bold text-white">Select Phone Link</h4>
              <p className="text-[11px] text-slate-400 leading-relaxed">
                Tap <strong>Link a device</strong>, then choose <em>"Link with phone number instead"</em> at the bottom.
              </p>
            </div>

            <div className="p-4 rounded-2xl bg-slate-950/70 border border-slate-800/80 space-y-2">
              <span className="w-6 h-6 rounded-full bg-teal-500/20 text-teal-400 font-mono text-xs font-bold flex items-center justify-center">
                3
              </span>
              <h4 className="text-xs font-bold text-white">Enter 8-Digit Code</h4>
              <p className="text-[11px] text-slate-400 leading-relaxed">
                Type the 8-character code shown above. WhatsApp will confirm and connect in seconds!
              </p>
            </div>
          </div>
        </div>

        {/* ==================================================== */}
        {/* BOT CAPABILITIES SHOWCASE */}
        {/* ==================================================== */}
        <div className="w-full max-w-2xl grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
          <div className="p-4 rounded-2xl bg-slate-950/60 border border-slate-800/80 space-y-2">
            <div className="w-8 h-8 rounded-xl bg-emerald-500/10 text-emerald-400 flex items-center justify-center">
              <Flame className="w-4 h-4" />
            </div>
            <h4 className="font-bold text-white">Ultra-Fast Speed</h4>
            <p className="text-[11px] text-slate-400 leading-relaxed">
              Sub-second response latency for commands, media downloaders, and instant menu delivery.
            </p>
          </div>

          <div className="p-4 rounded-2xl bg-slate-950/60 border border-slate-800/80 space-y-2">
            <div className="w-8 h-8 rounded-xl bg-cyan-500/10 text-cyan-400 flex items-center justify-center">
              <Shield className="w-4 h-4" />
            </div>
            <h4 className="font-bold text-white">End-to-End Secure</h4>
            <p className="text-[11px] text-slate-400 leading-relaxed">
              Official Baileys multi-device socket. No passwords or sensitive tokens stored in the browser.
            </p>
          </div>

          <div className="p-4 rounded-2xl bg-slate-950/60 border border-slate-800/80 space-y-2">
            <div className="w-8 h-8 rounded-xl bg-teal-500/10 text-teal-400 flex items-center justify-center">
              <DownloadCloud className="w-4 h-4" />
            </div>
            <h4 className="font-bold text-white">24/7 Cloud Uptime</h4>
            <p className="text-[11px] text-slate-400 leading-relaxed">
              Your bot remains linked and operational even when your mobile phone is offline or charging.
            </p>
          </div>
        </div>

        {/* ==================================================== */}
        {/* INTERACTIVE FAQ ACCORDION */}
        {/* ==================================================== */}
        <div className="w-full max-w-2xl space-y-2 text-xs">
          <h3 className="text-xs font-bold text-slate-400 uppercase tracking-wider mb-2 text-center">
            Frequently Asked Questions
          </h3>

          {[
            {
              q: 'Do I need to keep this webpage open after linking?',
              a: 'No! Once your WhatsApp shows "Device Linked", the bot runs continuously on the cloud server. You can safely close this tab.',
            },
            {
              q: 'Is my WhatsApp personal data safe?',
              a: 'Yes. The Baileys protocol uses WhatsApp standard end-to-end encrypted multi-device authentication, exactly like WhatsApp Web.',
            },
            {
              q: 'What if the 8-digit code expires?',
              a: 'Simply tap "Generate New" to receive a fresh 8-digit pairing code instantly.',
            },
          ].map((item, idx) => (
            <div
              key={idx}
              className="rounded-2xl bg-slate-950/70 border border-slate-800/80 overflow-hidden"
            >
              <button
                type="button"
                onClick={() => setOpenFaq(openFaq === idx ? null : idx)}
                className="w-full p-4 text-left font-bold text-slate-200 flex items-center justify-between hover:text-white cursor-pointer"
              >
                <span>{item.q}</span>
                <ChevronDown
                  className={`w-4 h-4 text-slate-400 transition-transform ${
                    openFaq === idx ? 'rotate-180 text-emerald-400' : ''
                  }`}
                />
              </button>
              {openFaq === idx && (
                <div className="px-4 pb-4 text-[11px] text-slate-400 border-t border-slate-900 pt-2 leading-relaxed">
                  {item.a}
                </div>
              )}
            </div>
          ))}
        </div>
      </main>

      {/* ==================================================== */}
      {/* CLEAN USER-FACING FOOTER (NO SENSITIVE BACKEND URLS) */}
      {/* ==================================================== */}
      <footer className="border-t border-slate-800/60 bg-slate-950/80 py-6 text-center text-xs text-slate-500">
        <div className="max-w-4xl mx-auto px-4 flex flex-col sm:flex-row items-center justify-between gap-3">
          <p className="flex items-center space-x-1.5">
            <Lock className="w-3.5 h-3.5 text-emerald-500/60" />
            <span>End-to-End Encrypted via Baileys Multi-Device Protocol</span>
          </p>
          <p className="text-[11px] text-slate-600">
            © {new Date().getFullYear()} Ali-MD WhatsApp Engine. All rights reserved.
          </p>
        </div>
      </footer>
    </div>
  );
}
