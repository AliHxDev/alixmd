import React, { useState, useEffect, useCallback } from 'react';
import {
  Bot,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  KeyRound,
  Loader2,
  MessageSquare,
  Phone,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Wifi,
  AlertCircle,
  ArrowLeft,
} from 'lucide-react';
import { apiFetch, buildMountedPath } from '../../config/backendUrl';
import {
  sanitizePairingCode,
  normalizePairingCodeDraft,
} from '../../utils/phone';

export interface PublicTenantCustomization {
  page_title: string;
  page_heading: string;
  page_description: string;
  primary_color: string;
  secondary_color: string;
  accent_color: string;
  background_style: string;
  button_style: string;
  button_label: string;
  font_family: string;
  theme_mode: 'dark' | 'light';
  preset_key: string;
  custom_logo_url: string;
  wallpaper_url?: string;
  show_channel_banner: number;
}

export interface PublicTenantPayload {
  slug: string;
  botName: string;
  ownerName: string;
  description: string;
  logoUrl: string;
  channelUrl: string;
  channelName: string;
  channelVerified: boolean;
  connectionMode: string;
  connectionStatus: string;
  customPairingCode?: string;
  hasCustomPairingCode?: boolean;
  customization: PublicTenantCustomization;
}

interface TenantPublicPairPageProps {
  slug: string;
  previewOverride?: PublicTenantPayload | null;
  isLivePreview?: boolean;
  onNavigateCreate?: () => void;
}

function getFontFamilyCss(fontKey: string): string {
  switch (fontKey) {
    case 'Inter':
      return "'Inter', -apple-system, BlinkMacSystemFont, sans-serif";
    case 'Space Grotesk':
      return "'Space Grotesk', 'Plus Jakarta Sans', sans-serif";
    case 'JetBrains Mono':
      return "'JetBrains Mono', monospace";
    case 'Outfit':
      return "'Outfit', 'Plus Jakarta Sans', sans-serif";
    default:
      return "'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, sans-serif";
  }
}

function formatEightCharCode(raw: string): string {
  const clean = String(raw || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 8);
  if (clean.length > 4) {
    return `${clean.slice(0, 4)}-${clean.slice(4)}`;
  }
  return clean || '— — — —';
}

export const TenantPublicPairPage: React.FC<TenantPublicPairPageProps> = ({
  slug,
  previewOverride = null,
  isLivePreview = false,
  onNavigateCreate,
}) => {
  const [tenant, setTenant] = useState<PublicTenantPayload | null>(previewOverride);
  const [loading, setLoading] = useState<boolean>(!previewOverride);
  const [notFoundError, setNotFoundError] = useState<string | null>(null);

  // Pairing form state
  const [phoneInput, setPhoneInput] = useState('');
  const [companionApp, setCompanionApp] = useState<'android' | 'smb_android'>('android');
  const [customCode, setCustomCode] = useState('');
  const [showCustomCode, setShowCustomCode] = useState(false);
  const [isRequesting, setIsRequesting] = useState(false);
  const [pairCode, setPairCode] = useState<string | null>(null);
  const [pairedPhone, setPairedPhone] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [liveConnected, setLiveConnected] = useState(false);

  const fetchTenantProfile = useCallback(async () => {
    if (previewOverride) {
      setTenant(previewOverride);
      setLoading(false);
      return;
    }
    if (!slug) return;
    try {
      const res = await apiFetch(`/api/tenants/public/${encodeURIComponent(slug)}`);
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success || !json.data) {
        setNotFoundError(json.message || json.error || `No bot configuration found for /pair/${slug}`);
        setLoading(false);
        return;
      }
      setTenant(json.data);
      setNotFoundError(null);
      if (json.data.connectionStatus === 'connected') {
        setLiveConnected(true);
      }
    } catch (err: any) {
      setNotFoundError(err?.message || 'Unable to load pairing portal');
    } finally {
      setLoading(false);
    }
  }, [slug, previewOverride]);

  useEffect(() => {
    void fetchTenantProfile();
  }, [fetchTenantProfile]);

  useEffect(() => {
    if (previewOverride) {
      setTenant(previewOverride);
      setLoading(false);
    }
  }, [previewOverride]);

  // Poll connection status when user has requested a pairing code
  useEffect(() => {
    if (isLivePreview || !slug || (!pairedPhone && !tenant)) return;
    const poll = async () => {
      try {
        const query = pairedPhone ? `?phone=${encodeURIComponent(pairedPhone)}` : '';
        const res = await apiFetch(`/api/tenants/public/${encodeURIComponent(slug)}/status${query}`);
        if (!res.ok) return;
        const json = await res.json().catch(() => ({}));
        if (json.success && json.data) {
          if (json.data.connected) {
            setLiveConnected(true);
          }
        }
      } catch {
        // ignore transient poll errors
      }
    };
    const timer = setInterval(poll, 4500);
    return () => clearInterval(timer);
  }, [slug, pairedPhone, tenant, isLivePreview]);

  const handleRequestPairCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    const digits = phoneInput.replace(/[^\d]/g, '');
    if (digits.length < 8 || digits.length > 15) {
      setErrorMsg('Enter a valid WhatsApp number with country code (e.g., 923001234567).');
      return;
    }

    if (isLivePreview) {
      const previewCode =
        showCustomCode && customCode.trim()
          ? sanitizePairingCode(customCode.trim())
          : tenant?.customPairingCode
          ? sanitizePairingCode(tenant.customPairingCode)
          : 'B8TM2826';
      setPairCode(previewCode);
      setPairedPhone(digits);
      return;
    }

    setIsRequesting(true);
    try {
      const trimmedCustom = showCustomCode && customCode.trim()
        ? sanitizePairingCode(customCode.trim())
        : undefined;
      const res = await apiFetch(`/api/tenants/public/${encodeURIComponent(slug)}/pair`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          phoneNumber: digits,
          customCode: trimmedCustom,
          companionApp,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        throw new Error(json.message || json.error || 'Failed to generate pairing code. Please try again.');
      }
      const code = json.data?.code || json.code || '';
      if (!code) {
        throw new Error('Server did not return a pairing code. Check number and try again.');
      }
      setPairCode(code);
      setPairedPhone(digits);
      setLiveConnected(false);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Connection request failed.');
    } finally {
      setIsRequesting(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-[#090A0F] text-slate-100 flex items-center justify-center p-6">
        <div className="flex flex-col items-center gap-3">
          <Loader2 className="w-8 h-8 text-emerald-400 animate-spin" />
          <p className="text-xs font-mono uppercase tracking-widest text-slate-400">
            Loading Bot Pairing Gateway...
          </p>
        </div>
      </div>
    );
  }

  if (notFoundError || !tenant) {
    return (
      <div className="min-h-screen bg-[#090A0F] text-slate-100 flex items-center justify-center p-6">
        <div className="w-full max-w-md rounded-2xl bg-[#11131A] border border-white/10 p-6 sm:p-8 text-center space-y-5 shadow-2xl">
          <div className="w-12 h-12 rounded-xl bg-rose-500/10 border border-rose-500/30 flex items-center justify-center mx-auto text-rose-400">
            <AlertCircle className="w-6 h-6" />
          </div>
          <div className="space-y-1.5">
            <h1 className="text-xl font-bold text-white">Pairing Portal Not Found</h1>
            <p className="text-sm text-slate-400">
              {notFoundError || `No bot exists at /pair/${slug}.`}
            </p>
          </div>
          <div className="pt-2 flex flex-wrap items-center justify-center gap-3">
            <a
              href={buildMountedPath('/create')}
              onClick={(e) => {
                if (onNavigateCreate) {
                  e.preventDefault();
                  onNavigateCreate();
                }
              }}
              className="px-4 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-xs transition"
            >
              Create Your Own Bot
            </a>
            <a
              href="/bot"
              className="px-4 py-2.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-slate-200 font-semibold text-xs transition"
            >
              Main Pairing Hub
            </a>
          </div>
        </div>
      </div>
    );
  }

  const c = tenant.customization;
  const isLight = c.theme_mode === 'light';
  const primaryColor = c.primary_color || '#10b981';
  const secondaryColor = c.secondary_color || '#06b6d4';
  const accentColor = c.accent_color || '#34d399';
  const logoToUse = c.custom_logo_url || tenant.logoUrl;
  const fontCss = getFontFamilyCss(c.font_family);

  // Compute background canvas style
  const bgCanvasStyle: React.CSSProperties = {
    fontFamily: fontCss,
    backgroundColor: isLight ? '#F8FAFC' : '#090A0F',
    color: isLight ? '#0F172A' : '#F8FAFC',
    backgroundImage:
      c.background_style === 'mesh-dark' || c.background_style === 'obsidian'
        ? `radial-gradient(circle at 15% 15%, ${primaryColor}22 0%, transparent 45%), radial-gradient(circle at 85% 80%, ${secondaryColor}1e 0%, transparent 45%)`
        : c.background_style === 'radial-glow' || c.background_style === 'midnight-grid'
        ? `radial-gradient(ellipse at top, ${primaryColor}28 0%, transparent 65%)`
        : c.background_style === 'cyber-grid' || c.background_style === 'aurora-glass'
        ? `linear-gradient(to right, ${primaryColor}10 1px, transparent 1px), linear-gradient(to bottom, ${primaryColor}10 1px, transparent 1px)`
        : c.background_style === 'clean-light' || c.background_style === 'alabaster-clean'
        ? `radial-gradient(circle at 50% 0%, ${primaryColor}15 0%, transparent 60%)`
        : undefined,
    backgroundSize:
      c.background_style === 'cyber-grid' || c.background_style === 'aurora-glass'
        ? '36px 36px'
        : undefined,
  };

  // Compute button style
  const getButtonStyle = (): React.CSSProperties => {
    const radius =
      c.button_style === 'pill-glow' || c.button_style === 'cyber'
        ? '9999px'
        : c.button_style === 'sharp-minimal' || c.button_style === 'sharp'
        ? '6px'
        : '12px';

    if (c.button_style === 'outline-glass' || c.button_style === 'outline-glow') {
      return {
        borderRadius: radius,
        backgroundColor: `${primaryColor}1A`,
        border: `1.5px solid ${primaryColor}`,
        color: isLight ? '#0F172A' : '#FFFFFF',
        boxShadow: `0 8px 25px -6px ${primaryColor}45`,
      };
    }
    return {
      borderRadius: radius,
      backgroundImage: `linear-gradient(135deg, ${primaryColor}, ${secondaryColor})`,
      color: isLight && primaryColor.toLowerCase() === '#18181b' ? '#FFFFFF' : '#06110C',
      boxShadow: `0 10px 28px -6px ${primaryColor}55`,
    };
  };

  const shareUrl =
    typeof window !== 'undefined'
      ? `${window.location.origin}/pair/${tenant.slug}`
      : `https://yourdomain.com/pair/${tenant.slug}`;

  return (
    <div
      style={bgCanvasStyle}
      className={`${isLivePreview ? 'min-h-[620px] rounded-2xl' : 'min-h-screen'} flex flex-col justify-between transition-colors duration-200 relative overflow-x-hidden`}
    >
      {c.wallpaper_url && (
        <>
          <img
            src={c.wallpaper_url}
            alt="Pairing Site Background Wallpaper"
            className="absolute inset-0 w-full h-full object-cover pointer-events-none select-none z-0 opacity-35"
          />
          <div
            aria-hidden="true"
            className={`absolute inset-0 pointer-events-none z-0 ${
              isLight ? 'bg-white/75 backdrop-blur-[2px]' : 'bg-[#090A0F]/75 backdrop-blur-[2px]'
            }`}
          />
        </>
      )}
      {/* Top Navbar */}
      <header
        className={`border-b ${
          isLight ? 'border-slate-200/90 bg-white/85' : 'border-white/10 bg-[#0D0F17]/80'
        } backdrop-blur-md sticky top-0 z-20`}
      >
        <div className="max-w-5xl mx-auto px-4 sm:px-6 min-h-16 py-2.5 flex flex-wrap sm:flex-nowrap items-center justify-between gap-2.5 sm:gap-3">
          <div className="flex items-center gap-3 min-w-0 flex-1 basis-[220px]">
            {logoToUse ? (
              <img
                src={logoToUse}
                alt={tenant.botName}
                className="w-10 h-10 rounded-xl object-cover border border-white/15 shrink-0 bg-slate-900"
              />
            ) : (
              <div
                style={{
                  background: `linear-gradient(135deg, ${primaryColor}, ${secondaryColor})`,
                }}
                className="w-10 h-10 rounded-xl flex items-center justify-center text-slate-950 font-black shrink-0 shadow-sm"
              >
                <Bot className="w-5 h-5" />
              </div>
            )}
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 min-w-0">
                <span className="font-extrabold text-sm sm:text-base tracking-tight truncate">
                  {c.page_title || tenant.botName}
                </span>
                <span
                  style={{
                    backgroundColor: `${primaryColor}1F`,
                    color: accentColor,
                    borderColor: `${primaryColor}45`,
                  }}
                  className="px-2 py-0.5 rounded-md text-[10px] font-mono font-bold border shrink-0"
                >
                  /{tenant.slug}
                </span>
              </div>
              <p
                className={`text-[11px] truncate ${
                  isLight ? 'text-slate-500' : 'text-slate-400'
                }`}
              >
                Managed by {tenant.ownerName}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0 ml-auto">
            <div
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border ${
                liveConnected || tenant.connectionStatus === 'connected'
                  ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-400'
                  : isLight
                  ? 'bg-slate-100 border-slate-200 text-slate-700'
                  : 'bg-white/5 border-white/10 text-slate-300'
              }`}
            >
              <span
                className={`w-2 h-2 rounded-full ${
                  liveConnected || tenant.connectionStatus === 'connected'
                    ? 'bg-emerald-400 animate-pulse'
                    : 'bg-amber-400'
                }`}
              />
              <span>
                {liveConnected || tenant.connectionStatus === 'connected'
                  ? 'Gateway Active'
                  : 'Ready to Pair'}
              </span>
            </div>

            {!isLivePreview && (
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard.writeText(shareUrl);
                  setCopiedLink(true);
                  setTimeout(() => setCopiedLink(false), 2000);
                }}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition cursor-pointer ${
                  isLight
                    ? 'bg-white hover:bg-slate-50 border-slate-200 text-slate-700'
                    : 'bg-white/5 hover:bg-white/10 border-white/10 text-slate-200'
                }`}
              >
                {copiedLink ? 'Copied URL' : 'Share Link'}
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-5xl w-full mx-auto px-4 sm:px-6 py-8 sm:py-12 grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Left Column: Brand Hero + Instructions + Channel Banner */}
        <div className="lg:col-span-6 space-y-6">
          <div className="space-y-3">
            <div
              style={{
                backgroundColor: `${primaryColor}18`,
                borderColor: `${primaryColor}40`,
                color: isLight ? primaryColor : accentColor,
              }}
              className="inline-flex items-center gap-2 px-3 py-1 rounded-md border text-xs font-mono font-semibold"
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>OFFICIAL WHATSAPP COMPANION PAIRING</span>
            </div>

            <h1 className="text-2xl sm:text-4xl font-extrabold tracking-tight leading-tight">
              {c.page_heading || `Connect to ${tenant.botName}`}
            </h1>

            <p
              className={`text-sm sm:text-base leading-relaxed ${
                isLight ? 'text-slate-600' : 'text-slate-300'
              }`}
            >
              {c.page_description ||
                tenant.description ||
                'Link your WhatsApp account securely using an 8-digit multi-device pairing code.'}
            </p>
          </div>

          {/* Step-by-Step Connection Instructions */}
          <div
            className={`rounded-2xl border p-5 space-y-4 ${
              isLight
                ? 'bg-white border-slate-200/90 shadow-sm'
                : 'bg-[#12151F]/90 border-white/10'
            }`}
          >
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-mono uppercase tracking-wider font-bold opacity-80">
                How to Connect Your WhatsApp
              </h2>
              <span className="text-[11px] font-mono opacity-60">3 Steps</span>
            </div>

            <ol className="space-y-3 text-xs sm:text-sm">
              <li className="flex items-start gap-3">
                <span
                  style={{ backgroundColor: `${primaryColor}25`, color: accentColor }}
                  className="w-6 h-6 rounded-lg font-mono font-bold text-xs flex items-center justify-center shrink-0 mt-0.5"
                >
                  1
                </span>
                <div>
                  <span className="font-semibold">Enter your WhatsApp number</span> including your
                  country code (without <code className="font-mono">+</code> or leading zeros) and
                  request an 8-digit pairing code.
                </div>
              </li>
              <li className="flex items-start gap-3">
                <span
                  style={{ backgroundColor: `${primaryColor}25`, color: accentColor }}
                  className="w-6 h-6 rounded-lg font-mono font-bold text-xs flex items-center justify-center shrink-0 mt-0.5"
                >
                  2
                </span>
                <div>
                  Open WhatsApp on your phone → tap <span className="font-semibold">Menu / Settings</span> →{' '}
                  <span className="font-semibold">Linked Devices</span> →{' '}
                  <span className="font-semibold">Link a Device</span>.
                </div>
              </li>
              <li className="flex items-start gap-3">
                <span
                  style={{ backgroundColor: `${primaryColor}25`, color: accentColor }}
                  className="w-6 h-6 rounded-lg font-mono font-bold text-xs flex items-center justify-center shrink-0 mt-0.5"
                >
                  3
                </span>
                <div>
                  Tap <span className="font-semibold">"Link with phone number instead"</span> at the
                  bottom of your screen and enter the 8-digit code shown here.
                </div>
              </li>
            </ol>
          </div>

          {/* Optional Official WhatsApp Channel Card */}
          {Boolean(c.show_channel_banner) && tenant.channelUrl && (
            <div
              className={`rounded-2xl border p-4 sm:p-5 flex items-center justify-between gap-4 ${
                isLight
                  ? 'bg-white border-slate-200/90 shadow-sm'
                  : 'bg-[#12151F]/90 border-white/10'
              }`}
            >
              <div className="flex items-center gap-3.5 min-w-0">
                <div
                  style={{ backgroundColor: `${primaryColor}20`, color: accentColor }}
                  className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0"
                >
                  <MessageSquare className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="text-xs font-bold truncate">
                      {tenant.channelName || `${tenant.botName} Channel`}
                    </span>
                    {tenant.channelVerified && (
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                    )}
                  </div>
                  <p
                    className={`text-[11px] truncate ${
                      isLight ? 'text-slate-500' : 'text-slate-400'
                    }`}
                  >
                    Follow official updates and announcements
                  </p>
                </div>
              </div>

              <a
                href={tenant.channelUrl}
                target="_blank"
                rel="noopener noreferrer"
                style={{
                  borderColor: `${primaryColor}50`,
                  color: isLight ? primaryColor : accentColor,
                }}
                className="px-3.5 py-2 rounded-xl border text-xs font-bold inline-flex items-center gap-1.5 shrink-0 hover:opacity-90 transition"
              >
                <span>Open Channel</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>
          )}
        </div>

        {/* Right Column: Interactive Pairing Studio Card */}
        <div className="lg:col-span-6">
          <div
            className={`rounded-2xl border p-6 sm:p-7 space-y-6 shadow-2xl ${
              isLight
                ? 'bg-white border-slate-200/90'
                : 'bg-[#12151F]/95 border-white/10'
            }`}
          >
            {/* Card Header */}
            <div className="flex items-center justify-between border-b pb-4 border-current/10">
              <div className="flex items-center gap-3">
                {logoToUse ? (
                  <img
                    src={logoToUse}
                    alt={tenant.botName}
                    className="w-11 h-11 rounded-xl object-cover border border-white/15"
                  />
                ) : (
                  <div
                    style={{
                      background: `linear-gradient(135deg, ${primaryColor}, ${secondaryColor})`,
                    }}
                    className="w-11 h-11 rounded-xl flex items-center justify-center text-slate-950 font-black"
                  >
                    <KeyRound className="w-5 h-5" />
                  </div>
                )}
                <div>
                  <h2 className="text-base sm:text-lg font-extrabold tracking-tight">
                    {tenant.botName} Pairing
                  </h2>
                  <p
                    className={`text-xs ${
                      isLight ? 'text-slate-500' : 'text-slate-400'
                    }`}
                  >
                    Owner: {tenant.ownerName} • Instant 8-Digit Handshake
                  </p>
                </div>
              </div>
              <Wifi style={{ color: accentColor }} className="w-5 h-5 shrink-0" />
            </div>

            {/* App Type Switcher */}
            <div className="space-y-2">
              <label className="block text-xs font-semibold uppercase tracking-wider opacity-75">
                Select Your WhatsApp App
              </label>
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => setCompanionApp('android')}
                  style={
                    companionApp === 'android'
                      ? {
                          borderColor: primaryColor,
                          backgroundColor: `${primaryColor}18`,
                        }
                      : undefined
                  }
                  className={`px-3.5 py-2.5 rounded-xl border text-xs font-bold text-left transition cursor-pointer ${
                    companionApp === 'android'
                      ? ''
                      : isLight
                      ? 'border-slate-200 bg-slate-50 text-slate-700'
                      : 'border-white/10 bg-white/5 text-slate-300'
                  }`}
                >
                  <div className="font-extrabold">WhatsApp Messenger</div>
                  <div className="text-[10px] opacity-70 mt-0.5">Standard Personal Account</div>
                </button>
                <button
                  type="button"
                  onClick={() => setCompanionApp('smb_android')}
                  style={
                    companionApp === 'smb_android'
                      ? {
                          borderColor: primaryColor,
                          backgroundColor: `${primaryColor}18`,
                        }
                      : undefined
                  }
                  className={`px-3.5 py-2.5 rounded-xl border text-xs font-bold text-left transition cursor-pointer ${
                    companionApp === 'smb_android'
                      ? ''
                      : isLight
                      ? 'border-slate-200 bg-slate-50 text-slate-700'
                      : 'border-white/10 bg-white/5 text-slate-300'
                  }`}
                >
                  <div className="font-extrabold">WhatsApp Business</div>
                  <div className="text-[10px] opacity-70 mt-0.5">Official Business App</div>
                </button>
              </div>
            </div>

            {/* Form */}
            <form onSubmit={handleRequestPairCode} className="space-y-4">
              <div className="space-y-1.5">
                <label className="block text-xs font-semibold uppercase tracking-wider opacity-80">
                  WhatsApp Number (With Country Code)
                </label>
                <div className="relative">
                  <Phone className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 opacity-50" />
                  <input
                    type="tel"
                    value={phoneInput}
                    onChange={(e) => setPhoneInput(e.target.value)}
                    placeholder="e.g. 923001234567"
                    className={`w-full pl-10 pr-4 py-3 rounded-xl border text-sm font-mono focus:outline-none transition ${
                      isLight
                        ? 'bg-slate-50 border-slate-300 text-slate-900 focus:border-slate-900'
                        : 'bg-[#090A0F] border-white/15 text-white focus:border-white/40'
                    }`}
                  />
                </div>
                <p className="text-[11px] opacity-60">
                  Never enter OTPs or personal passwords. Only your public phone number is used to
                  request an official Linked Device code.
                </p>
              </div>

              {/* Creator Custom Code Active Indicator */}
              {(tenant.customPairingCode || tenant.hasCustomPairingCode) && (
                <div
                  style={{
                    borderColor: `${primaryColor}45`,
                    backgroundColor: `${primaryColor}14`,
                  }}
                  className="px-3.5 py-2.5 rounded-xl border text-xs flex items-center justify-between gap-2"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <KeyRound style={{ color: accentColor }} className="w-4 h-4 shrink-0" />
                    <span className="font-semibold truncate">
                      Creator Custom Code Active
                    </span>
                  </div>
                  {tenant.customPairingCode && (
                    <span className="font-mono font-extrabold tracking-wider shrink-0">
                      {formatEightCharCode(tenant.customPairingCode)}
                    </span>
                  )}
                </div>
              )}

              {/* Optional Custom 8-Char Code Toggle */}
              <div>
                <button
                  type="button"
                  onClick={() => setShowCustomCode((v) => !v)}
                  className="text-xs font-semibold underline opacity-75 hover:opacity-100 cursor-pointer"
                >
                  {showCustomCode
                    ? 'Hide custom 8-character code'
                    : tenant.customPairingCode
                    ? 'Override creator pairing code (optional)'
                    : 'Use custom 8-character pairing code (optional)'}
                </button>
                {showCustomCode && (
                  <div className="mt-2 space-y-1.5">
                    <input
                      type="text"
                      maxLength={8}
                      value={customCode}
                      onChange={(e) =>
                        setCustomCode(
                          e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8)
                        )
                      }
                      placeholder={
                        tenant.customPairingCode
                          ? `Default: ${tenant.customPairingCode} (enter override)`
                          : 'e.g. AL1XBOT1 (8 letters/digits)'
                      }
                      className={`w-full px-3.5 py-2.5 rounded-xl border text-xs font-mono uppercase ${
                        isLight
                          ? 'bg-slate-50 border-slate-300 text-slate-900'
                          : 'bg-[#090A0F] border-white/15 text-white'
                      }`}
                    />
                    {normalizePairingCodeDraft(customCode).adjusted && (
                      <p className="text-[11px] opacity-75">
                        WhatsApp keypad auto-maps I → 1, 0/O → 8, U → V (Preview:{' '}
                        <span className="font-mono font-bold">
                          {formatEightCharCode(sanitizePairingCode(customCode))}
                        </span>
                        ).
                      </p>
                    )}
                  </div>
                )}
              </div>

              {errorMsg && (
                <div className="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-400 text-xs flex items-start gap-2.5">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{errorMsg}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={isRequesting}
                style={getButtonStyle()}
                className="w-full py-3.5 px-5 font-extrabold text-sm flex items-center justify-center gap-2 transition hover:opacity-95 disabled:opacity-50 cursor-pointer"
              >
                {isRequesting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Generating 8-Digit Code...</span>
                  </>
                ) : (
                  <>
                    <Sparkles className="w-4 h-4" />
                    <span>{c.button_label || 'Generate 8-Digit Pairing Code'}</span>
                  </>
                )}
              </button>
            </form>

            {/* Generated Pairing Code Display */}
            {pairCode && (
              <div
                style={{
                  borderColor: `${primaryColor}55`,
                  backgroundColor: `${primaryColor}12`,
                }}
                className="rounded-2xl border p-5 space-y-3 text-center animate-fadeIn"
              >
                <div className="text-[11px] font-mono uppercase tracking-widest font-bold opacity-80">
                  Your 8-Digit WhatsApp Pairing Code
                </div>
                <div className="text-2xl sm:text-3xl font-mono font-black tracking-widest select-all">
                  {formatEightCharCode(pairCode)}
                </div>
                <div className="flex items-center justify-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      const rawClean = pairCode.replace(/[^A-Z0-9]/gi, '');
                      navigator.clipboard.writeText(rawClean);
                      setCopiedCode(true);
                      setTimeout(() => setCopiedCode(false), 2000);
                    }}
                    className="px-4 py-2 rounded-xl bg-white/10 hover:bg-white/20 border border-white/15 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition"
                  >
                    {copiedCode ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-400" />
                        <span>Copied Code!</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        <span>Copy 8-Digit Code</span>
                      </>
                    )}
                  </button>
                </div>
                <p className="text-[11px] opacity-75">
                  Enter this code inside WhatsApp → Linked Devices → Link with phone number.
                </p>
              </div>
            )}

            {/* Live Connected Confirmation Banner */}
            {liveConnected && (
              <div className="p-4 rounded-xl bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 text-xs flex items-center gap-3">
                <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0" />
                <div>
                  <div className="font-bold text-sm text-emerald-200">
                    WhatsApp Connected to {tenant.botName}!
                  </div>
                  <div className="opacity-85 mt-0.5">
                    Send <code className="font-mono font-bold">.menu</code> in any chat to open your
                    personalized bot menu.
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </main>

      {/* Footer */}
      <footer
        className={`border-t py-4 px-4 sm:px-6 text-xs ${
          isLight
            ? 'border-slate-200/80 text-slate-500 bg-white/60'
            : 'border-white/10 text-slate-400 bg-[#090A0F]/60'
        }`}
      >
        <div className="max-w-5xl mx-auto flex flex-wrap items-center justify-between gap-2">
          <div>
            <span className="font-bold">{tenant.botName}</span> • Powered by Multi-Tenant Bot
            Platform
          </div>
          {!isLivePreview && (
            <div className="flex items-center gap-4">
              <a
                href={buildMountedPath('/create')}
                onClick={(e) => {
                  if (onNavigateCreate) {
                    e.preventDefault();
                    onNavigateCreate();
                  }
                }}
                className="hover:underline font-semibold"
              >
                Create Your Own Bot
              </a>
              <a href={buildMountedPath('/dashboard')} className="hover:underline font-semibold">
                Owner Dashboard
              </a>
            </div>
          )}
        </div>
      </footer>
    </div>
  );
};
