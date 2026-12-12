import React, { useState, useEffect, useCallback, useMemo } from 'react';
import QRCode from 'qrcode';
import {
  AlertCircle,
  ArrowRight,
  Bot,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  KeyRound,
  Loader2,
  MessageSquare,
  Phone,
  QrCode,
  RefreshCw,
  ShieldCheck,
  Smartphone,
} from 'lucide-react';
import { apiFetch, buildMountedPath } from '../../config/backendUrl';
import {
  sanitizePairingCode,
  normalizePairingCodeDraft,
  validatePhoneNumber,
} from '../../utils/phone';
import { getContrastTextForHex } from '../../utils/tenantPresets';
import { OWNER_PROFILE_IMAGE_URL } from '../../utils/pairingPortal';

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
  pairedCount?: number;
  effectivePairedLimit?: number;
  remainingPairedSlots?: number;
  customization: PublicTenantCustomization;
}

interface TenantPublicPairPageProps {
  slug: string;
  previewOverride?: PublicTenantPayload | null;
  isLivePreview?: boolean;
  onNavigateCreate?: () => void;
}

const PUBLIC_TENANT_CACHE_PREFIX = 'alix_pair_public_v1:';
const PUBLIC_THEME_HINT_KEY = 'alix_pair_theme_hint_v1';

interface StoredThemeHint {
  theme_mode: 'dark' | 'light';
  primary_color: string;
  secondary_color: string;
  background_style: string;
}

export function writeCachedPublicTenant(slug: string, payload: PublicTenantPayload): void {
  if (typeof window === 'undefined' || !slug || !payload) return;
  try {
    const cleanSlug = slug.trim().toLowerCase();
    window.localStorage.setItem(
      `${PUBLIC_TENANT_CACHE_PREFIX}${cleanSlug}`,
      JSON.stringify({ ts: Date.now(), payload })
    );
    const c = payload.customization;
    if (c) {
      const hint: StoredThemeHint = {
        theme_mode: c.theme_mode === 'light' ? 'light' : 'dark',
        primary_color: c.primary_color || '#10b981',
        secondary_color: c.secondary_color || '#06b6d4',
        background_style: c.background_style || 'obsidian',
      };
      window.localStorage.setItem(PUBLIC_THEME_HINT_KEY, JSON.stringify(hint));
    }
  } catch {}
}

export function readCachedPublicTenant(slug: string): PublicTenantPayload | null {
  if (typeof window === 'undefined' || !slug) return null;
  try {
    const raw = window.localStorage.getItem(
      `${PUBLIC_TENANT_CACHE_PREFIX}${slug.trim().toLowerCase()}`
    );
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { ts?: number; payload?: PublicTenantPayload };
    if (!parsed?.payload?.slug || !parsed.payload.customization) return null;
    // Accept cached profile up to 24 hours old while refreshing silently in background
    if (parsed.ts && Date.now() - parsed.ts > 24 * 60 * 60 * 1000) return null;
    return parsed.payload;
  } catch {
    return null;
  }
}

function readStoredThemeHint(): StoredThemeHint | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(PUBLIC_THEME_HINT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredThemeHint>;
    if (!parsed?.primary_color) return null;
    return {
      theme_mode: parsed.theme_mode === 'light' ? 'light' : 'dark',
      primary_color: parsed.primary_color,
      secondary_color: parsed.secondary_color || '#06b6d4',
      background_style: parsed.background_style || 'obsidian',
    };
  } catch {
    return null;
  }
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

interface TemplateAtmosphere {
  baseBg: string;
  cardBg: string;
  cardBorder: string;
  subCardBg: string;
  headerBg: string;
  backdropImage?: string;
  backdropSize?: string;
  orbOneColor: string;
  orbTwoColor: string;
  showGridOverlay: boolean;
}

function resolveTemplateAtmosphere(
  bgStyle: string,
  isLight: boolean,
  primaryColor: string,
  secondaryColor: string
): TemplateAtmosphere {
  if (isLight || bgStyle === 'clean-light' || bgStyle === 'alabaster-clean' || bgStyle === 'arctic-crystal') {
    const isArctic = bgStyle === 'arctic-crystal';
    return {
      baseBg: isArctic ? '#EFF6FF' : '#F8FAFC',
      cardBg: isArctic ? 'rgba(255, 255, 255, 0.90)' : 'rgba(255, 255, 255, 0.96)',
      cardBorder: isArctic ? 'rgba(37, 99, 235, 0.16)' : 'rgba(15, 23, 42, 0.10)',
      subCardBg: isArctic ? 'rgba(241, 245, 249, 0.85)' : '#F1F5F9',
      headerBg: 'rgba(255, 255, 255, 0.88)',
      backdropImage: isArctic
        ? `radial-gradient(50rem 32rem at 12% 0%, ${primaryColor}1A 0%, transparent 60%), radial-gradient(44rem 30rem at 90% 95%, ${secondaryColor}18 0%, transparent 60%)`
        : `radial-gradient(52rem 30rem at 50% -5%, ${primaryColor}14 0%, transparent 62%), radial-gradient(circle at 1px 1px, rgba(15, 23, 42, 0.045) 1px, transparent 0)`,
      backdropSize: isArctic ? 'auto' : 'auto, 26px 26px',
      orbOneColor: `${primaryColor}22`,
      orbTwoColor: `${secondaryColor}1C`,
      showGridOverlay: false,
    };
  }

  switch (bgStyle) {
    case 'cyber-grid':
    case 'midnight-grid':
      return {
        baseBg: '#060B14',
        cardBg: 'rgba(10, 18, 34, 0.90)',
        cardBorder: `${primaryColor}38`,
        subCardBg: 'rgba(15, 28, 52, 0.72)',
        headerBg: 'rgba(6, 11, 20, 0.85)',
        backdropImage: `linear-gradient(to right, ${primaryColor}14 1px, transparent 1px), linear-gradient(to bottom, ${primaryColor}14 1px, transparent 1px), radial-gradient(ellipse at top, ${primaryColor}26 0%, transparent 60%)`,
        backdropSize: '34px 34px, 34px 34px, auto',
        orbOneColor: `${primaryColor}2A`,
        orbTwoColor: `${secondaryColor}24`,
        showGridOverlay: true,
      };

    case 'royal-vault':
      return {
        baseBg: '#090806',
        cardBg: 'rgba(20, 17, 13, 0.92)',
        cardBorder: 'rgba(245, 158, 11, 0.28)',
        subCardBg: 'rgba(32, 26, 18, 0.78)',
        headerBg: 'rgba(12, 10, 8, 0.86)',
        backdropImage: `radial-gradient(48rem 30rem at 18% 8%, rgba(245, 158, 11, 0.16) 0%, transparent 60%), radial-gradient(42rem 28rem at 85% 90%, rgba(234, 179, 8, 0.12) 0%, transparent 60%)`,
        orbOneColor: 'rgba(245, 158, 11, 0.22)',
        orbTwoColor: 'rgba(234, 179, 8, 0.16)',
        showGridOverlay: false,
      };

    case 'nebula-stars':
    case 'radial-glow':
      return {
        baseBg: '#070914',
        cardBg: 'rgba(15, 19, 38, 0.88)',
        cardBorder: 'rgba(129, 140, 248, 0.24)',
        subCardBg: 'rgba(24, 29, 58, 0.72)',
        headerBg: 'rgba(8, 11, 24, 0.84)',
        backdropImage: `radial-gradient(ellipse at 20% 0%, ${primaryColor}2E 0%, transparent 55%), radial-gradient(ellipse at 85% 90%, ${secondaryColor}28 0%, transparent 55%)`,
        orbOneColor: `${primaryColor}2C`,
        orbTwoColor: `${secondaryColor}24`,
        showGridOverlay: false,
      };

    case 'whatsapp-matrix':
      return {
        baseBg: '#05110B',
        cardBg: 'rgba(10, 26, 18, 0.90)',
        cardBorder: 'rgba(37, 211, 102, 0.28)',
        subCardBg: 'rgba(14, 38, 27, 0.78)',
        headerBg: 'rgba(6, 18, 12, 0.86)',
        backdropImage: `radial-gradient(circle at 15% 15%, rgba(37, 211, 102, 0.18) 0%, transparent 48%), radial-gradient(circle at 88% 82%, rgba(18, 140, 126, 0.18) 0%, transparent 48%)`,
        orbOneColor: 'rgba(37, 211, 102, 0.22)',
        orbTwoColor: 'rgba(18, 140, 126, 0.20)',
        showGridOverlay: false,
      };

    case 'sunset-aura':
    case 'aurora-glass':
      return {
        baseBg: '#100712',
        cardBg: 'rgba(26, 13, 30, 0.88)',
        cardBorder: 'rgba(236, 72, 153, 0.26)',
        subCardBg: 'rgba(42, 18, 46, 0.72)',
        headerBg: 'rgba(16, 7, 18, 0.85)',
        backdropImage: `radial-gradient(48rem 32rem at 10% 12%, ${primaryColor}2A 0%, transparent 58%), radial-gradient(48rem 32rem at 92% 88%, ${secondaryColor}26 0%, transparent 58%)`,
        orbOneColor: `${primaryColor}2A`,
        orbTwoColor: `${secondaryColor}24`,
        showGridOverlay: false,
      };

    case 'grid-carbon':
    case 'carbon-mesh':
      return {
        baseBg: '#09090B',
        cardBg: 'rgba(17, 17, 21, 0.94)',
        cardBorder: 'rgba(255, 255, 255, 0.12)',
        subCardBg: 'rgba(26, 26, 32, 0.85)',
        headerBg: 'rgba(9, 9, 11, 0.88)',
        backdropImage: `linear-gradient(to right, rgba(255,255,255,0.045) 1px, transparent 1px), linear-gradient(to bottom, rgba(255,255,255,0.045) 1px, transparent 1px)`,
        backdropSize: '28px 28px',
        orbOneColor: 'rgba(148, 163, 184, 0.14)',
        orbTwoColor: 'rgba(56, 189, 248, 0.12)',
        showGridOverlay: true,
      };

    case 'obsidian':
    case 'mesh-dark':
    default:
      return {
        baseBg: '#080B12',
        cardBg: 'rgba(16, 20, 31, 0.90)',
        cardBorder: 'rgba(255, 255, 255, 0.11)',
        subCardBg: 'rgba(24, 30, 46, 0.78)',
        headerBg: 'rgba(9, 12, 20, 0.85)',
        backdropImage: `radial-gradient(circle at 14% 14%, ${primaryColor}24 0%, transparent 46%), radial-gradient(circle at 86% 84%, ${secondaryColor}20 0%, transparent 46%)`,
        orbOneColor: `${primaryColor}26`,
        orbTwoColor: `${secondaryColor}20`,
        showGridOverlay: false,
      };
  }
}

export const TenantPublicPairPage: React.FC<TenantPublicPairPageProps> = ({
  slug,
  previewOverride = null,
  isLivePreview = false,
  onNavigateCreate,
}) => {
  const initialCached = useMemo(
    () => previewOverride || readCachedPublicTenant(slug),
    [previewOverride, slug]
  );
  const [tenant, setTenant] = useState<PublicTenantPayload | null>(initialCached);
  const [loading, setLoading] = useState<boolean>(!initialCached);
  const [notFoundError, setNotFoundError] = useState<string | null>(null);
  const [logoFailed, setLogoFailed] = useState(false);

  // Segmented Pairing Mode: 8-Digit Code vs Scan QR Code (2-Step: Choose App -> Code/QR)
  const [pairMethodTab, setPairMethodTab] = useState<'code' | 'qr'>('code');
  const [companionApp, setCompanionApp] = useState<'android' | 'smb_android' | null>(null);

  // 8-Digit Code State
  const [phoneInput, setPhoneInput] = useState('');
  const [customCode, setCustomCode] = useState('');
  const [showCustomCode, setShowCustomCode] = useState(false);
  const [isRequestingCode, setIsRequestingCode] = useState(false);
  const [pairCode, setPairCode] = useState<string | null>(null);
  const [codeCountdown, setCodeCountdown] = useState<number>(0);
  const [pairedPhone, setPairedPhone] = useState<string | null>(null);

  // Live QR Scan State
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [isRequestingQr, setIsRequestingQr] = useState(false);
  const [qrCountdown, setQrCountdown] = useState<number>(0);
  const [qrRequestedAt, setQrRequestedAt] = useState<number>(0);

  // Shared Status & Feedback
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [liveConnected, setLiveConnected] = useState(
    Boolean(initialCached?.connectionStatus === 'connected')
  );
  const [connectedPhoneLabel, setConnectedPhoneLabel] = useState<string | null>(null);

  const fetchTenantProfile = useCallback(async () => {
    if (previewOverride) {
      setTenant(previewOverride);
      setLoading(false);
      return;
    }
    if (!slug) return;
    const cached = readCachedPublicTenant(slug);
    if (cached) {
      setTenant(cached);
      setLoading(false);
    }
    try {
      const res = await apiFetch(`/api/tenants/public/${encodeURIComponent(slug)}`);
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success || !json.data) {
        if (!cached) {
          setNotFoundError(
            json.message || json.error || `No bot configuration found for /pair/${slug}`
          );
        } else if (res.status === 404) {
          setTenant(null);
          setNotFoundError(
            json.message || json.error || `No bot configuration found for /pair/${slug}`
          );
        }
        setLoading(false);
        return;
      }
      setTenant(json.data);
      writeCachedPublicTenant(slug, json.data);
      setLogoFailed(false);
      setNotFoundError(null);
      if (json.data.connectionStatus === 'connected') {
        setLiveConnected(true);
      }
    } catch (err: any) {
      if (!cached) {
        setNotFoundError(err?.message || 'Unable to load pairing portal');
      }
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
      setLogoFailed(false);
      setLoading(false);
    }
  }, [previewOverride]);

  // Never auto-generate QR on tab switch or inside Studio Live Preview — user always clicks "Generate Live QR Code" explicitly.

  // Countdown tick for active code or QR
  useEffect(() => {
    if (codeCountdown <= 0 && qrCountdown <= 0) return;
    const interval = setInterval(() => {
      setCodeCountdown((prev) => (prev > 0 ? prev - 1 : 0));
      setQrCountdown((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(interval);
  }, [codeCountdown, qrCountdown]);

  // Poll connection status (supports both phone pairing code & live QR scan!)
  useEffect(() => {
    if (isLivePreview || !slug) return;
    const isPollingQr = pairMethodTab === 'qr' && qrRequestedAt > 0 && !liveConnected;
    const isPollingPhone = Boolean(pairedPhone) && !liveConnected;
    if (!isPollingQr && !isPollingPhone) return;

    const poll = async () => {
      try {
        const query = isPollingQr
          ? `?qr=1&since=${encodeURIComponent(String(qrRequestedAt))}`
          : `?phone=${encodeURIComponent(pairedPhone || '')}`;
        const res = await apiFetch(
          `/api/tenants/public/${encodeURIComponent(slug)}/status${query}`
        );
        if (!res.ok) return;
        const json = await res.json().catch(() => ({}));
        if (json.success && json.data) {
          if (typeof json.data.pairedCount === 'number' || typeof json.data.effectivePairedLimit === 'number') {
            setTenant((prev) =>
              prev
                ? {
                    ...prev,
                    ...(typeof json.data.pairedCount === 'number' ? { pairedCount: json.data.pairedCount } : {}),
                    ...(typeof json.data.effectivePairedLimit === 'number'
                      ? { effectivePairedLimit: json.data.effectivePairedLimit }
                      : {}),
                    ...(typeof json.data.remainingPairedSlots === 'number'
                      ? { remainingPairedSlots: json.data.remainingPairedSlots }
                      : {}),
                  }
                : prev
            );
          }
          if (json.data.connected) {
            setLiveConnected(true);
            if (json.data.phone) {
              setConnectedPhoneLabel(String(json.data.phone));
            }
          }
        }
      } catch {
        // ignore transient poll failures
      }
    };

    const timer = setInterval(poll, 3500);
    return () => clearInterval(timer);
  }, [slug, pairedPhone, pairMethodTab, qrRequestedAt, liveConnected, isLivePreview]);

  const handleRequestPairCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    const phoneValidation = validatePhoneNumber(phoneInput);
    if (!phoneValidation.valid || !phoneValidation.normalized) {
      setErrorMsg(
        phoneValidation.error ||
          'Enter a valid WhatsApp number including country code (e.g. +92 300 1234567, +971 50 123 4567, +44 7911 123456).'
      );
      return;
    }
    const digits = phoneValidation.normalized;

    if (isLivePreview) {
      const previewCode =
        showCustomCode && customCode.trim()
          ? sanitizePairingCode(customCode.trim())
          : tenant?.customPairingCode
          ? sanitizePairingCode(tenant.customPairingCode)
          : 'AL1XMD24';
      setPairCode(previewCode);
      setCodeCountdown(120);
      setPairedPhone(digits);
      return;
    }

    setIsRequestingCode(true);
    try {
      const trimmedCustom =
        showCustomCode && customCode.trim()
          ? sanitizePairingCode(customCode.trim())
          : undefined;
      const res = await apiFetch(`/api/tenants/public/${encodeURIComponent(slug)}/pair`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          phoneNumber: digits,
          customCode: trimmedCustom,
          companionApp: companionApp || 'android',
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        throw new Error(
          json.message || json.error || 'Failed to generate pairing code. Please try again.'
        );
      }
      const code = json.data?.code || json.code || '';
      if (!code) {
        throw new Error('Server did not return a pairing code. Check your number and try again.');
      }
      setPairCode(code);
      setCodeCountdown(120);
      setPairedPhone(json.data?.phone || digits);
      setLiveConnected(false);
      setConnectedPhoneLabel(null);
      if (typeof json.data?.pairedCount === 'number' || typeof json.data?.effectivePairedLimit === 'number') {
        setTenant((prev) =>
          prev
            ? {
                ...prev,
                ...(typeof json.data.pairedCount === 'number' ? { pairedCount: json.data.pairedCount } : {}),
                ...(typeof json.data.effectivePairedLimit === 'number'
                  ? { effectivePairedLimit: json.data.effectivePairedLimit }
                  : {}),
                ...(typeof json.data.remainingPairedSlots === 'number'
                  ? { remainingPairedSlots: json.data.remainingPairedSlots }
                  : {}),
              }
            : prev
        );
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Connection request failed.');
    } finally {
      setIsRequestingCode(false);
    }
  };

  const handleGenerateQrCode = async () => {
    setErrorMsg(null);
    if (isLivePreview) {
      if (tenant) {
        const url = await QRCode.toDataURL(
          `https://alixbot.site/pair/${tenant.slug}?t=${Date.now()}`,
          {
            width: 260,
            margin: 1.5,
            color: { dark: '#0F172A', light: '#FFFFFF' },
          }
        );
        setQrDataUrl(url);
        setQrCountdown(60);
      }
      return;
    }

    setIsRequestingQr(true);
    try {
      const requestedTs = Date.now();
      const res = await apiFetch(`/api/tenants/public/${encodeURIComponent(slug)}/qr`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ companionApp: companionApp || 'android' }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        throw new Error(
          json.message || json.error || 'Unable to create live QR code right now.'
        );
      }
      const rawQr = json.data?.qr || json.qr || '';
      if (!rawQr) {
        throw new Error('WhatsApp server did not return a QR payload. Please retry.');
      }
      const dataUrl = await QRCode.toDataURL(rawQr, {
        width: 280,
        margin: 1.5,
        color: { dark: '#0F172A', light: '#FFFFFF' },
      });
      setQrDataUrl(dataUrl);
      setQrCountdown(Number(json.data?.expiresIn || json.expiresIn || 60));
      setQrRequestedAt(requestedTs);
      setLiveConnected(false);
      setConnectedPhoneLabel(null);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Could not generate QR session. Please try again.');
    } finally {
      setIsRequestingQr(false);
    }
  };

  const fallbackThemeHint = useMemo(() => readStoredThemeHint(), []);
  const customization = tenant?.customization;
  const isLight = customization
    ? customization.theme_mode === 'light'
    : fallbackThemeHint?.theme_mode === 'light';
  const primaryColor = customization?.primary_color || fallbackThemeHint?.primary_color || '#10b981';
  const secondaryColor =
    customization?.secondary_color || fallbackThemeHint?.secondary_color || '#06b6d4';
  const accentColor = customization?.accent_color || primaryColor || '#34d399';
  const bgStyleKey =
    customization?.background_style || fallbackThemeHint?.background_style || 'obsidian';

  const atmosphere = useMemo(
    () => resolveTemplateAtmosphere(bgStyleKey, isLight, primaryColor, secondaryColor),
    [bgStyleKey, isLight, primaryColor, secondaryColor]
  );

  if (loading) {
    const shimmerBar = isLight ? 'bg-slate-200/80' : 'bg-white/10';
    const shimmerSoft = isLight ? 'bg-slate-200/55' : 'bg-white/[0.06]';
    return (
      <div
        id="tenant-pair-loading-skeleton"
        style={{
          backgroundColor: atmosphere.baseBg,
          backgroundImage: atmosphere.backdropImage,
          backgroundSize: atmosphere.backdropSize || 'cover',
        }}
        className={`min-h-screen relative overflow-hidden flex flex-col ${
          isLight ? 'text-slate-900' : 'text-slate-100'
        }`}
      >
        <div
          aria-hidden="true"
          style={{ backgroundColor: atmosphere.orbOneColor }}
          className="pointer-events-none absolute -top-24 -left-24 w-72 h-72 rounded-full blur-3xl opacity-60"
        />
        <div
          aria-hidden="true"
          style={{ backgroundColor: atmosphere.orbTwoColor }}
          className="pointer-events-none absolute -bottom-24 -right-24 w-72 h-72 rounded-full blur-3xl opacity-55"
        />

        {/* Theme-Matched Header Skeleton */}
        <header
          style={{
            backgroundColor: atmosphere.headerBg,
            borderColor: atmosphere.cardBorder,
          }}
          className="relative z-10 border-b backdrop-blur-xl"
        >
          <div className="max-w-5xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div
                style={{
                  backgroundImage: `linear-gradient(135deg, ${primaryColor}55, ${secondaryColor}55)`,
                }}
                className="w-10 h-10 rounded-xl shrink-0 animate-pulse"
              />
              <div className="space-y-1.5">
                <div className={`h-3.5 w-36 sm:w-48 rounded-md animate-pulse ${shimmerBar}`} />
                <div className={`h-2.5 w-24 sm:w-32 rounded-md animate-pulse ${shimmerSoft}`} />
              </div>
            </div>
            <div className={`h-9 w-24 rounded-xl animate-pulse ${shimmerBar}`} />
          </div>
        </header>

        {/* Theme-Matched 2-Column Skeleton Mirroring Exact Pairing Portal Geometry */}
        <main className="relative z-10 flex-1 max-w-5xl w-full mx-auto px-4 sm:px-6 py-5 sm:py-10 grid grid-cols-1 lg:grid-cols-12 lg:grid-rows-[auto_1fr] gap-5 sm:gap-7 lg:gap-x-9 lg:gap-y-6 items-start">
          <div className="lg:col-span-6 lg:col-start-1 lg:row-start-1 space-y-3 pt-1">
            <div className={`h-3 w-44 rounded-md animate-pulse ${shimmerSoft}`} />
            <div className={`h-9 w-72 max-w-full rounded-xl animate-pulse ${shimmerBar}`} />
            <div className="space-y-2 pt-1">
              <div className={`h-3.5 w-full rounded-md animate-pulse ${shimmerSoft}`} />
              <div className={`h-3.5 w-4/5 rounded-md animate-pulse ${shimmerSoft}`} />
            </div>
          </div>

          <div className="lg:col-span-6 lg:col-start-1 lg:row-start-2 space-y-5">
            <div
              style={{
                backgroundColor: atmosphere.cardBg,
                borderColor: atmosphere.cardBorder,
              }}
              className="rounded-2xl border p-5 backdrop-blur-md shadow-lg"
            >
              <div className="flex items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                  <div className={`w-11 h-11 rounded-xl animate-pulse ${shimmerBar}`} />
                  <div className="space-y-1.5">
                    <div className={`h-3 w-24 rounded animate-pulse ${shimmerBar}`} />
                    <div className={`h-2.5 w-20 rounded animate-pulse ${shimmerSoft}`} />
                  </div>
                </div>
                <div className={`h-1 flex-1 max-w-[90px] rounded-full animate-pulse ${shimmerSoft}`} />
                <div className="flex items-center gap-3">
                  <div className="space-y-1.5">
                    <div className={`h-3 w-20 rounded animate-pulse ${shimmerBar}`} />
                    <div className={`h-2.5 w-16 rounded animate-pulse ${shimmerSoft}`} />
                  </div>
                  <div
                    style={{
                      backgroundImage: `linear-gradient(135deg, ${primaryColor}55, ${secondaryColor}55)`,
                    }}
                    className="w-11 h-11 rounded-xl animate-pulse"
                  />
                </div>
              </div>
            </div>

            <div
              style={{
                backgroundColor: atmosphere.cardBg,
                borderColor: atmosphere.cardBorder,
              }}
              className="rounded-2xl border p-5 space-y-3.5 backdrop-blur-md shadow-lg"
            >
              <div className={`h-3 w-36 rounded animate-pulse ${shimmerBar}`} />
              <div className="space-y-2.5">
                <div className={`h-4 w-full rounded animate-pulse ${shimmerSoft}`} />
                <div className={`h-4 w-11/12 rounded animate-pulse ${shimmerSoft}`} />
                <div className={`h-4 w-4/5 rounded animate-pulse ${shimmerSoft}`} />
              </div>
            </div>
          </div>

          <div className="lg:col-span-6 lg:col-start-7 lg:row-start-1 lg:row-span-2">
            <div
              style={{
                backgroundColor: atmosphere.cardBg,
                borderColor: atmosphere.cardBorder,
              }}
              className="rounded-2xl border p-5 sm:p-7 space-y-5 shadow-2xl backdrop-blur-md"
            >
              <div
                style={{ borderColor: atmosphere.cardBorder }}
                className="flex items-center gap-3 border-b pb-4"
              >
                <div
                  style={{
                    backgroundImage: `linear-gradient(135deg, ${primaryColor}55, ${secondaryColor}55)`,
                  }}
                  className="w-11 h-11 rounded-xl shrink-0 animate-pulse"
                />
                <div className="space-y-1.5 flex-1">
                  <div className={`h-4 w-40 rounded-md animate-pulse ${shimmerBar}`} />
                  <div className={`h-3 w-52 max-w-full rounded-md animate-pulse ${shimmerSoft}`} />
                </div>
              </div>

              <div
                style={{
                  backgroundColor: atmosphere.subCardBg,
                  borderColor: atmosphere.cardBorder,
                }}
                className="grid grid-cols-2 gap-1.5 p-1 rounded-xl border"
              >
                <div
                  style={{
                    backgroundImage: `linear-gradient(135deg, ${primaryColor}66, ${secondaryColor}66)`,
                  }}
                  className="h-[42px] rounded-lg animate-pulse"
                />
                <div className={`h-[42px] rounded-lg animate-pulse ${shimmerSoft}`} />
              </div>

              <div
                style={{
                  backgroundColor: atmosphere.subCardBg,
                  borderColor: atmosphere.cardBorder,
                }}
                className="rounded-2xl border p-5 space-y-4"
              >
                <div className="space-y-2">
                  <div className={`h-3 w-20 rounded animate-pulse ${shimmerSoft}`} />
                  <div className={`h-5 w-48 rounded animate-pulse ${shimmerBar}`} />
                  <div className={`h-3 w-full rounded animate-pulse ${shimmerSoft}`} />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div className={`h-24 rounded-xl animate-pulse ${shimmerSoft}`} />
                  <div className={`h-24 rounded-xl animate-pulse ${shimmerSoft}`} />
                </div>
              </div>
            </div>
          </div>
        </main>
      </div>
    );
  }

  if (notFoundError || !tenant) {
    return (
      <div className="min-h-screen bg-[#080B12] text-slate-100 flex items-center justify-center p-6">
        <div className="w-full max-w-md rounded-2xl bg-[#10141F] border border-white/10 p-6 sm:p-8 text-center space-y-5 shadow-2xl">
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
              className="px-4 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-xs transition whitespace-nowrap"
            >
              Create Your Own Bot
            </a>
            <a
              href={buildMountedPath('/')}
              className="px-4 py-2.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-slate-200 font-semibold text-xs transition whitespace-nowrap"
            >
              Main Pairing Hub
            </a>
          </div>
        </div>
      </div>
    );
  }

  const c = tenant.customization;
  const logoToUse = !logoFailed ? c.custom_logo_url || tenant.logoUrl : '';
  const fontCss = getFontFamilyCss(c.font_family);
  const ctaTextColor = getContrastTextForHex(primaryColor);
  const accentTextOnSurface = isLight
    ? getContrastTextForHex(primaryColor) === '#061018'
      ? '#0F172A'
      : primaryColor
    : accentColor;
  const isConnectedNow = liveConnected || tenant.connectionStatus === 'connected';

  const getButtonStyle = (): React.CSSProperties => {
    const radius =
      c.button_style === 'pill-glow' || c.button_style === 'cyber'
        ? '9999px'
        : c.button_style === 'sharp-minimal' || c.button_style === 'sharp'
        ? '8px'
        : '12px';

    if (c.button_style === 'outline-glass' || c.button_style === 'outline-glow') {
      return {
        borderRadius: radius,
        backgroundColor: `${primaryColor}1E`,
        border: `1.5px solid ${primaryColor}`,
        color: isLight ? '#0F172A' : '#FFFFFF',
        boxShadow: `0 10px 26px -10px ${primaryColor}55`,
      };
    }

    return {
      borderRadius: radius,
      backgroundImage: `linear-gradient(135deg, ${primaryColor}, ${secondaryColor})`,
      color: ctaTextColor,
      boxShadow: `0 12px 28px -10px ${primaryColor}65`,
    };
  };

  const shareUrl =
    typeof window !== 'undefined'
      ? `${window.location.origin}/pair/${tenant.slug}`
      : `https://alixbot.site/pair/${tenant.slug}`;

  const cleanCodeChars = pairCode
    ? pairCode.replace(/[^A-Z0-9]/gi, '').toUpperCase().slice(0, 8).split('')
    : [];

  return (
    <div
      style={{
        fontFamily: fontCss,
        backgroundColor: atmosphere.baseBg,
        color: isLight ? '#0F172A' : '#F8FAFC',
        backgroundImage: atmosphere.backdropImage,
        backgroundSize: atmosphere.backdropSize,
      }}
      className={`${
        isLivePreview ? 'min-h-[640px] rounded-2xl' : 'min-h-screen'
      } flex flex-col justify-between transition-colors duration-300 relative overflow-x-clip isolate`}
    >
      {/* Ambient Floating 2D Aura Orbs (compositor-only animation) */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 overflow-hidden z-0"
      >
        <div
          style={{ background: atmosphere.orbOneColor }}
          className="anim-2d-bg-shape-1 absolute -top-28 -left-24 w-80 h-80 rounded-full blur-3xl opacity-75"
        />
        <div
          style={{ background: atmosphere.orbTwoColor }}
          className="anim-2d-bg-shape-2 absolute -bottom-24 -right-20 w-96 h-96 rounded-full blur-3xl opacity-70"
        />
      </div>

      {/* Optional Uploaded Background Wallpaper with Readability Scrim */}
      {c.wallpaper_url && (
        <>
          <img
            src={c.wallpaper_url}
            alt="Pairing Site Background Wallpaper"
            referrerPolicy="no-referrer"
            className="absolute inset-0 w-full h-full object-cover pointer-events-none select-none z-0 opacity-30"
          />
          <div
            aria-hidden="true"
            className={`absolute inset-0 pointer-events-none z-0 ${
              isLight ? 'bg-white/78 backdrop-blur-[3px]' : 'bg-[#080B12]/78 backdrop-blur-[3px]'
            }`}
          />
        </>
      )}

      {/* Top Navigation Bar */}
      <header
        style={{
          backgroundColor: atmosphere.headerBg,
          borderColor: atmosphere.cardBorder,
        }}
        className="border-b backdrop-blur-md sticky top-0 z-20"
      >
        <div className="max-w-5xl mx-auto px-4 sm:px-6 min-h-16 py-2.5 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <img
              src={logoToUse || OWNER_PROFILE_IMAGE_URL}
              alt={tenant.botName || 'AliXBot — by Ali Gillani'}
              referrerPolicy="no-referrer"
              onError={() => {
                if (logoToUse) setLogoFailed(true);
              }}
              className="w-10 h-10 rounded-xl object-cover border border-white/15 shrink-0 bg-white"
            />
            <div className="min-w-0">
              <div className="text-sm sm:text-base font-extrabold tracking-tight truncate">
                {c.page_title || tenant.botName}
              </div>
              <div
                className={`text-[11px] truncate ${
                  isLight ? 'text-slate-600' : 'text-slate-400'
                }`}
              >
                Managed by {tenant.ownerName} · <span className="font-mono">/{tenant.slug}</span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <div
              className={`hidden sm:inline-flex items-center gap-2 text-xs font-semibold whitespace-nowrap ${
                isConnectedNow
                  ? isLight
                    ? 'text-emerald-700'
                    : 'text-emerald-300'
                  : isLight
                  ? 'text-slate-600'
                  : 'text-slate-300'
              }`}
            >
              <CheckCircle2
                className={`w-3.5 h-3.5 shrink-0 ${
                  isConnectedNow ? 'text-emerald-500' : 'opacity-60'
                }`}
              />
              <span>{isConnectedNow ? 'Gateway Active' : 'Ready to Pair'}</span>
            </div>

            {!isLivePreview && (
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(shareUrl).catch(() => {});
                  setCopiedLink(true);
                  setTimeout(() => setCopiedLink(false), 2000);
                }}
                style={getButtonStyle()}
                className="px-3.5 py-2 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 transition active:scale-[0.98]"
              >
                {copiedLink ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedLink ? 'Copied Link' : 'Share Link'}</span>
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="relative z-10 flex-1 max-w-5xl w-full mx-auto px-4 sm:px-6 py-5 sm:py-10 grid grid-cols-1 lg:grid-cols-12 lg:grid-rows-[auto_1fr] gap-5 sm:gap-7 lg:gap-x-9 lg:gap-y-6 items-start">
        {/* Hero Headline Block (Top-left on desktop, first on mobile) */}
        <div className="lg:col-span-6 lg:col-start-1 lg:row-start-1 order-1 space-y-2.5 sm:space-y-3 anim-2d-enter">
          <div
            style={{ color: accentTextOnSurface }}
            className="inline-flex items-center gap-2 text-xs font-mono font-bold tracking-wider uppercase"
          >
            <ShieldCheck className="w-4 h-4 shrink-0" />
            <span>Multi-Device Cloud Pairing</span>
          </div>

          <h1 className="text-2xl sm:text-4xl font-extrabold tracking-tight leading-tight alix-headline-balance">
            {c.page_heading || `Connect to ${tenant.botName}`}
          </h1>

          <p
            className={`text-sm sm:text-base leading-relaxed ${
              isLight ? 'text-slate-600' : 'text-slate-300'
            }`}
          >
            {c.page_description ||
              tenant.description ||
              'Link your WhatsApp securely via 8-digit pairing code or instant QR scan.'}
          </p>
        </div>

        {/* Info / Visual Bridge / Guide / Channel Column (Under headline on desktop, after Pairing Card on mobile) */}
        <div className="lg:col-span-6 lg:col-start-1 lg:row-start-2 order-3 space-y-5 anim-2d-enter anim-2d-delay-1">
          {/* Animated 2D Phone ↔ Bot Handshake Illustration */}
          <div
            style={{
              backgroundColor: atmosphere.cardBg,
              borderColor: atmosphere.cardBorder,
            }}
            className="rounded-2xl border p-4 sm:p-5 backdrop-blur-md shadow-lg"
          >
            <div className="flex items-center justify-between gap-2">
              {/* Left Node: Phone */}
              <div className="flex items-center gap-2.5 min-w-0 anim-2d-float-phone">
                <div
                  style={{
                    backgroundColor: `${primaryColor}20`,
                    borderColor: `${primaryColor}45`,
                    color: accentTextOnSurface,
                  }}
                  className="w-11 h-11 rounded-xl border flex items-center justify-center shrink-0"
                >
                  <Smartphone className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-extrabold truncate">Your WhatsApp</div>
                  <div
                    className={`text-[11px] truncate ${
                      isLight ? 'text-slate-500' : 'text-slate-400'
                    }`}
                  >
                    Code or QR Scan
                  </div>
                </div>
              </div>

              {/* Animated SVG Packet Flow Bridge */}
              <div className="flex-1 px-2 flex items-center justify-center" aria-hidden="true">
                <svg viewBox="0 0 120 24" className="w-full max-w-[110px] h-6 overflow-visible">
                  <line
                    x1="4"
                    y1="12"
                    x2="116"
                    y2="12"
                    stroke={primaryColor}
                    strokeOpacity="0.45"
                    strokeWidth="2"
                    strokeDasharray="6 6"
                    className="anim-2d-dash"
                  />
                  <circle cx="60" cy="12" r="4" fill={secondaryColor} />
                </svg>
              </div>

              {/* Right Node: Cloud Bot */}
              <div className="flex items-center gap-2.5 min-w-0 anim-2d-float-bot">
                <div className="min-w-0 text-right">
                  <div className="text-xs font-extrabold truncate">{tenant.botName}</div>
                  <div
                    className={`text-[11px] truncate ${
                      isLight ? 'text-slate-500' : 'text-slate-400'
                    }`}
                  >
                    24/7 Cloud Bot
                  </div>
                </div>
                <img
                  src={logoToUse || OWNER_PROFILE_IMAGE_URL}
                  alt={tenant.botName || 'AliXBot'}
                  referrerPolicy="no-referrer"
                  className="w-11 h-11 rounded-xl object-cover border border-white/15 shrink-0 shadow-sm bg-white"
                />
              </div>
            </div>
          </div>

          {/* 3-Step Guide */}
          <div
            style={{
              backgroundColor: atmosphere.cardBg,
              borderColor: atmosphere.cardBorder,
            }}
            className="rounded-2xl border p-5 space-y-3.5 backdrop-blur-md shadow-lg"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-mono uppercase tracking-wider font-bold opacity-85">
                Quick Pairing Guide
              </h2>
              <span className="text-[11px] font-mono opacity-65">3 Easy Steps</span>
            </div>

            <ol className="space-y-3 text-xs sm:text-sm">
              <li className="flex items-start gap-3">
                <span
                  style={{ backgroundColor: `${primaryColor}22`, color: accentTextOnSurface }}
                  className="w-6 h-6 rounded-lg font-mono font-bold text-xs flex items-center justify-center shrink-0 mt-0.5 tabular-nums"
                >
                  1
                </span>
                <div>
                  Select your app (<span className="font-semibold">WhatsApp</span> or{' '}
                  <span className="font-semibold">WhatsApp Business</span>), then choose{' '}
                  <span className="font-semibold">8-Digit Code</span> or tap{' '}
                  <span className="font-semibold">Generate Live QR Code</span>.
                </div>
              </li>
              <li className="flex items-start gap-3">
                <span
                  style={{ backgroundColor: `${primaryColor}22`, color: accentTextOnSurface }}
                  className="w-6 h-6 rounded-lg font-mono font-bold text-xs flex items-center justify-center shrink-0 mt-0.5 tabular-nums"
                >
                  2
                </span>
                <div>
                  Open WhatsApp on your phone → <span className="font-semibold">Linked Devices</span>{' '}
                  → tap <span className="font-semibold">Link a Device</span>.
                </div>
              </li>
              <li className="flex items-start gap-3">
                <span
                  style={{ backgroundColor: `${primaryColor}22`, color: accentTextOnSurface }}
                  className="w-6 h-6 rounded-lg font-mono font-bold text-xs flex items-center justify-center shrink-0 mt-0.5 tabular-nums"
                >
                  3
                </span>
                <div>
                  Point your camera at the QR code or tap{' '}
                  <span className="font-semibold">"Link with phone number instead"</span> and
                  enter the 8-digit code.
                </div>
              </li>
            </ol>
          </div>

          {/* Optional Channel Banner */}
          {Boolean(c.show_channel_banner) && tenant.channelUrl && (
            <div
              style={{
                backgroundColor: atmosphere.cardBg,
                borderColor: atmosphere.cardBorder,
              }}
              className="rounded-2xl border p-4 sm:p-5 flex items-center justify-between gap-4 backdrop-blur-md shadow-lg"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div
                  style={{ backgroundColor: `${primaryColor}22`, color: accentTextOnSurface }}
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
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                    )}
                  </div>
                  <p
                    className={`text-[11px] truncate ${
                      isLight ? 'text-slate-500' : 'text-slate-400'
                    }`}
                  >
                    Official bot updates &amp; announcements
                  </p>
                </div>
              </div>

              <a
                href={tenant.channelUrl}
                target="_blank"
                rel="noopener noreferrer"
                style={{
                  borderColor: `${primaryColor}55`,
                  color: accentTextOnSurface,
                }}
                className="px-3.5 py-2 rounded-xl border text-xs font-bold inline-flex items-center gap-1.5 shrink-0 hover:opacity-85 transition whitespace-nowrap"
              >
                <span>Open Channel</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>
          )}
        </div>

        {/* Interactive Dual-Mode Pairing Card (Right column on desktop, above fold on mobile) */}
        <div className="lg:col-span-6 lg:col-start-7 lg:row-start-1 lg:row-span-2 order-2 anim-2d-enter">
          <div
            style={{
              backgroundColor: atmosphere.cardBg,
              borderColor: atmosphere.cardBorder,
            }}
            className="rounded-2xl border p-5 sm:p-7 space-y-5 shadow-2xl backdrop-blur-md"
          >
            {/* Card Header */}
            <div
              style={{ borderColor: atmosphere.cardBorder }}
              className="flex items-center justify-between border-b pb-4 gap-3"
            >
              <div className="flex items-center gap-3 min-w-0">
                <img
                  src={logoToUse || OWNER_PROFILE_IMAGE_URL}
                  alt={tenant.botName || 'AliXBot Pairing'}
                  referrerPolicy="no-referrer"
                  onError={() => {
                    if (logoToUse) setLogoFailed(true);
                  }}
                  className="w-11 h-11 rounded-xl object-cover border border-white/15 shrink-0 bg-white"
                />
                <div className="min-w-0">
                  <h2 className="text-base sm:text-lg font-extrabold tracking-tight truncate">
                    {tenant.botName} Pairing
                  </h2>
                  <p
                    className={`text-xs truncate ${
                      isLight ? 'text-slate-500' : 'text-slate-400'
                    }`}
                  >
                    Owner: {tenant.ownerName} · Encrypted MD Session
                  </p>
                </div>
              </div>
            </div>

            {/* Paired Numbers Capacity & Limit Indicator */}
            {(() => {
              const limitVal = Math.max(1, Number(tenant.effectivePairedLimit ?? 50));
              const usedVal = Math.max(0, Number(tenant.pairedCount ?? 0));
              const remainingVal = Math.max(
                0,
                Number(tenant.remainingPairedSlots ?? Math.max(0, limitVal - usedVal))
              );
              const pct = Math.min(100, Math.round((usedVal / limitVal) * 100));
              const isFull = remainingVal <= 0;
              return (
                <div
                  data-testid="pairing-capacity-meter"
                  style={{
                    backgroundColor: atmosphere.subCardBg,
                    borderColor: isFull ? 'rgba(244, 63, 94, 0.4)' : atmosphere.cardBorder,
                  }}
                  className="rounded-xl border px-3.5 py-2.5 space-y-2"
                >
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <Smartphone
                        style={{ color: isFull ? '#f43f5e' : accentTextOnSurface }}
                        className="w-3.5 h-3.5 shrink-0"
                      />
                      <span className="font-bold truncate">Paired Numbers</span>
                    </div>
                    <div className="flex items-center gap-2 shrink-0 tabular-nums">
                      <span className="font-extrabold">
                        {usedVal} / {limitVal}
                      </span>
                      <span
                        className={`text-[11px] font-semibold ${
                          isFull
                            ? 'text-rose-400'
                            : isLight
                            ? 'text-slate-600'
                            : 'text-slate-300'
                        }`}
                      >
                        {isFull ? 'Limit Reached' : `${remainingVal} left`}
                      </span>
                    </div>
                  </div>
                  <div
                    className={`h-1.5 w-full rounded-full overflow-hidden ${
                      isLight ? 'bg-slate-200' : 'bg-white/10'
                    }`}
                  >
                    <div
                      style={{
                        width: `${pct}%`,
                        backgroundImage: isFull
                          ? 'linear-gradient(90deg, #f43f5e, #fb7185)'
                          : `linear-gradient(90deg, ${primaryColor}, ${secondaryColor})`,
                      }}
                      className="h-full rounded-full transition-all duration-300"
                    />
                  </div>
                </div>
              );
            })()}

            {/* Method Segmented Tabs: 8-Digit Code vs Scan QR Code */}
            <div
              role="tablist"
              aria-label="WhatsApp pairing method"
              style={{
                backgroundColor: atmosphere.subCardBg,
                borderColor: atmosphere.cardBorder,
              }}
              className="grid grid-cols-2 gap-1.5 p-1 rounded-xl border"
            >
              <button
                type="button"
                role="tab"
                aria-selected={pairMethodTab === 'code'}
                onClick={() => {
                  setPairMethodTab('code');
                  setErrorMsg(null);
                }}
                style={
                  pairMethodTab === 'code'
                    ? {
                        backgroundImage: `linear-gradient(135deg, ${primaryColor}, ${secondaryColor})`,
                        color: ctaTextColor,
                      }
                    : undefined
                }
                className={`min-h-[42px] px-3 rounded-lg text-xs font-extrabold inline-flex items-center justify-center gap-2 transition cursor-pointer whitespace-nowrap ${
                  pairMethodTab === 'code'
                    ? 'shadow-sm'
                    : isLight
                    ? 'text-slate-600 hover:text-slate-900'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                <KeyRound className="w-3.5 h-3.5 shrink-0" />
                <span>8-Digit Code</span>
              </button>

              <button
                type="button"
                role="tab"
                aria-selected={pairMethodTab === 'qr'}
                onClick={() => {
                  setPairMethodTab('qr');
                  setErrorMsg(null);
                }}
                style={
                  pairMethodTab === 'qr'
                    ? {
                        backgroundImage: `linear-gradient(135deg, ${primaryColor}, ${secondaryColor})`,
                        color: ctaTextColor,
                      }
                    : undefined
                }
                className={`min-h-[42px] px-3 rounded-lg text-xs font-extrabold inline-flex items-center justify-center gap-2 transition cursor-pointer whitespace-nowrap ${
                  pairMethodTab === 'qr'
                    ? 'shadow-sm'
                    : isLight
                    ? 'text-slate-600 hover:text-slate-900'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                <QrCode className="w-3.5 h-3.5 shrink-0" />
                <span>Scan QR Code</span>
              </button>
            </div>

            {/* TAB 1: 8-DIGIT PAIRING CODE (2-Step: Choose App -> Enter Number & Generate Code) */}
            {pairMethodTab === 'code' && (
              <div key="tab-panel-code" className="space-y-4 sigma-panel-enter">
                {companionApp === null ? (
                  <div
                    id="tenant-pair-app-step"
                    style={{
                      backgroundColor: atmosphere.subCardBg,
                      borderColor: atmosphere.cardBorder,
                    }}
                    className="rounded-2xl border p-4 sm:p-5 space-y-3.5 text-left"
                  >
                    <div className="space-y-1">
                      <span
                        style={{ color: accentTextOnSurface }}
                        className="block text-[11px] font-mono font-bold tracking-wide"
                      >
                        Step 1 of 2
                      </span>
                      <h3 className="text-sm sm:text-base font-extrabold tracking-tight">
                        Choose Your WhatsApp App
                      </h3>
                      <p
                        className={`text-xs leading-relaxed ${
                          isLight ? 'text-slate-600' : 'text-slate-300'
                        }`}
                      >
                        Select your phone&apos;s WhatsApp app first so your 8-Digit Pairing Code
                        links cleanly as Android (Chrome) with full .vv support.
                      </p>
                    </div>

                    <div
                      className="grid grid-cols-1 sm:grid-cols-2 gap-2.5"
                      role="group"
                      aria-label="Choose WhatsApp app"
                    >
                      <button
                        id="tenant-app-whatsapp"
                        type="button"
                        onClick={() => {
                          setCompanionApp('android');
                          setErrorMsg(null);
                          setPairCode(null);
                        }}
                        style={{
                          backgroundColor: isLight ? '#FFFFFF' : 'rgba(8, 11, 18, 0.72)',
                          borderColor: atmosphere.cardBorder,
                        }}
                        className="group rounded-xl border p-3.5 text-left transition-all cursor-pointer hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-sm font-extrabold">WhatsApp</span>
                          <ArrowRight
                            style={{ color: accentTextOnSurface }}
                            className="w-4 h-4 opacity-70 group-hover:opacity-100 group-hover:translate-x-0.5 transition-transform shrink-0"
                          />
                        </div>
                        <p
                          className={`mt-1 text-[11px] font-medium ${
                            isLight ? 'text-slate-500' : 'text-slate-400'
                          }`}
                        >
                          Regular WhatsApp Messenger
                        </p>
                        <div
                          style={{ color: accentTextOnSurface }}
                          className="mt-2.5 text-[11px] font-semibold whitespace-nowrap"
                        >
                          Android · .vv Ready
                        </div>
                      </button>

                      <button
                        id="tenant-app-business"
                        type="button"
                        onClick={() => {
                          setCompanionApp('smb_android');
                          setErrorMsg(null);
                          setPairCode(null);
                        }}
                        style={{
                          backgroundColor: isLight ? '#FFFFFF' : 'rgba(8, 11, 18, 0.72)',
                          borderColor: atmosphere.cardBorder,
                        }}
                        className="group rounded-xl border p-3.5 text-left transition-all cursor-pointer hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-sm font-extrabold">WhatsApp Business</span>
                          <ArrowRight
                            style={{ color: accentTextOnSurface }}
                            className="w-4 h-4 opacity-70 group-hover:opacity-100 group-hover:translate-x-0.5 transition-transform shrink-0"
                          />
                        </div>
                        <p
                          className={`mt-1 text-[11px] font-medium ${
                            isLight ? 'text-slate-500' : 'text-slate-400'
                          }`}
                        >
                          WA Business App
                        </p>
                        <div
                          style={{ color: accentTextOnSurface }}
                          className="mt-2.5 text-[11px] font-semibold whitespace-nowrap"
                        >
                          Android · .vv Ready
                        </div>
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    <div
                      style={{
                        backgroundColor: atmosphere.subCardBg,
                        borderColor: atmosphere.cardBorder,
                      }}
                      className="flex items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-left"
                    >
                      <div className="min-w-0">
                        <span
                          className={`block text-[10px] font-mono font-bold tracking-wide ${
                            isLight ? 'text-slate-500' : 'text-slate-400'
                          }`}
                        >
                          Step 2 of 2 · Selected App
                        </span>
                        <span className="text-xs font-extrabold truncate block">
                          {companionApp === 'smb_android'
                            ? 'WhatsApp Business · Android (Chrome)'
                            : 'WhatsApp · Android (Chrome)'}
                        </span>
                      </div>
                      <button
                        id="tenant-change-pair-app-btn"
                        type="button"
                        onClick={() => {
                          setCompanionApp(null);
                          setPairCode(null);
                          setQrDataUrl(null);
                          setQrCountdown(0);
                          setErrorMsg(null);
                        }}
                        className={`shrink-0 rounded-lg border px-3 py-1.5 text-xs font-bold transition cursor-pointer whitespace-nowrap ${
                          isLight
                            ? 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                            : 'bg-white/5 border-white/15 text-slate-200 hover:bg-white/10'
                        }`}
                      >
                        Change App
                      </button>
                    </div>

                    <form noValidate onSubmit={handleRequestPairCode} className="space-y-4">
                      <div className="space-y-1.5">
                        <label
                          htmlFor="tenant-pair-phone"
                          className="block text-xs font-bold opacity-85"
                        >
                          WhatsApp Number{' '}
                          <span className="font-normal opacity-70">(with country code)</span>
                        </label>
                        <div className="relative">
                          <Phone className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 opacity-50 pointer-events-none" />
                          <input
                            id="tenant-pair-phone"
                            type="tel"
                            inputMode="tel"
                            autoComplete="tel"
                            maxLength={28}
                            value={phoneInput}
                            onChange={(e) => {
                              setPhoneInput(e.target.value);
                              if (errorMsg) setErrorMsg(null);
                            }}
                            placeholder="e.g. 923001234567"
                            className={`w-full pl-10 pr-4 min-h-[48px] rounded-xl border text-sm font-mono tabular-nums focus:outline-none transition ${
                              isLight
                                ? 'bg-white border-slate-300 text-slate-900 focus:border-slate-900'
                                : 'bg-[#080B12] border-white/15 text-white focus:border-white/45'
                            }`}
                          />
                        </div>
                        <p className="text-[11px] opacity-65">
                          Include country code without + or leading zero. No OTP or password
                          required.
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
                            <KeyRound
                              style={{ color: accentTextOnSurface }}
                              className="w-4 h-4 shrink-0"
                            />
                            <span className="font-semibold truncate">
                              Creator Custom Code Active
                            </span>
                          </div>
                          {tenant.customPairingCode && (
                            <span className="font-mono font-extrabold tracking-wider shrink-0 tabular-nums">
                              {formatEightCharCode(tenant.customPairingCode)}
                            </span>
                          )}
                        </div>
                      )}

                      {/* Optional Custom Code Override Toggle */}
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
                                  e.target.value
                                    .toUpperCase()
                                    .replace(/[^A-Z0-9]/g, '')
                                    .slice(0, 8)
                                )
                              }
                              placeholder={
                                tenant.customPairingCode
                                  ? `Default: ${tenant.customPairingCode}`
                                  : 'e.g. AL1XBOT1 (8 letters/digits)'
                              }
                              className={`w-full px-3.5 min-h-[44px] rounded-xl border text-xs font-mono uppercase ${
                                isLight
                                  ? 'bg-white border-slate-300 text-slate-900'
                                  : 'bg-[#080B12] border-white/15 text-white'
                              }`}
                            />
                            {normalizePairingCodeDraft(customCode).adjusted && (
                              <p className="text-[11px] opacity-75">
                                Auto-maps I → 1, 0/O → 8, U → V (Preview:{' '}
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
                        <div className="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/35 text-rose-400 text-xs flex items-start gap-2.5">
                          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                          <span>{errorMsg}</span>
                        </div>
                      )}

                      <button
                        id="tenant-get-code-btn"
                        type="submit"
                        disabled={isRequestingCode}
                        style={getButtonStyle()}
                        className="btn-2d-shimmer w-full min-h-[48px] px-5 font-extrabold text-sm flex items-center justify-center gap-2 transition hover:opacity-95 disabled:opacity-55 cursor-pointer active:scale-[0.985] whitespace-nowrap"
                      >
                        {isRequestingCode ? (
                          <>
                            <Loader2 className="w-4 h-4 animate-spin" />
                            <span>Generating 8-Digit Code...</span>
                          </>
                        ) : (
                          <>
                            <KeyRound className="w-4 h-4" />
                            <span>{c.button_label || 'Generate 8-Digit Pairing Code'}</span>
                          </>
                        )}
                      </button>
                    </form>

                    {/* Animated 8-Digit Pairing Code Tile Display */}
                    {pairCode && (
                      <div
                        style={{
                          borderColor: `${primaryColor}55`,
                          backgroundColor: `${primaryColor}12`,
                        }}
                        className="rounded-2xl border p-5 space-y-4 text-center anim-2d-enter"
                      >
                        <div className="flex items-center justify-between gap-2 text-[11px] font-mono font-bold tracking-wide opacity-85">
                          <span>Your 8-Digit Code</span>
                          <span className="tabular-nums">
                            {codeCountdown > 0 ? `Expires in ${codeCountdown}s` : 'Refresh if needed'}
                          </span>
                        </div>

                        {/* 8 Animated Monospace Tiles */}
                        <div className="flex flex-wrap items-center justify-center gap-1.5 sm:gap-2">
                          {cleanCodeChars.slice(0, 4).map((ch, idx) => (
                            <span
                              key={`c1-${idx}`}
                              style={{
                                borderColor: `${primaryColor}50`,
                                backgroundColor: isLight ? '#FFFFFF' : 'rgba(8, 11, 18, 0.85)',
                              }}
                              className="w-9 h-11 sm:w-10 sm:h-12 rounded-xl border font-mono text-lg sm:text-xl font-black flex items-center justify-center shadow-sm tabular-nums"
                            >
                              {ch}
                            </span>
                          ))}
                          <span className="font-mono font-black text-lg px-0.5 opacity-60">-</span>
                          {cleanCodeChars.slice(4, 8).map((ch, idx) => (
                            <span
                              key={`c2-${idx}`}
                              style={{
                                borderColor: `${primaryColor}50`,
                                backgroundColor: isLight ? '#FFFFFF' : 'rgba(8, 11, 18, 0.85)',
                              }}
                              className="w-9 h-11 sm:w-10 sm:h-12 rounded-xl border font-mono text-lg sm:text-xl font-black flex items-center justify-center shadow-sm tabular-nums"
                            >
                              {ch}
                            </span>
                          ))}
                        </div>

                        <div className="flex flex-wrap items-center justify-center gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              const rawClean = pairCode.replace(/[^A-Z0-9]/gi, '');
                              navigator.clipboard?.writeText(rawClean).catch(() => {});
                              setCopiedCode(true);
                              setTimeout(() => setCopiedCode(false), 2000);
                            }}
                            className={`px-4 min-h-[40px] rounded-xl border text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition whitespace-nowrap ${
                              isLight
                                ? 'bg-white hover:bg-slate-50 border-slate-300 text-slate-900'
                                : 'bg-white/10 hover:bg-white/15 border-white/15 text-white'
                            }`}
                          >
                            {copiedCode ? (
                              <>
                                <Check className="w-3.5 h-3.5 text-emerald-500" />
                                <span>Copied Code</span>
                              </>
                            ) : (
                              <>
                                <Copy className="w-3.5 h-3.5" />
                                <span>Copy 8-Digit Code</span>
                              </>
                            )}
                          </button>
                        </div>

                        <p className="text-[11px] opacity-75 leading-relaxed">
                          Enter this code in WhatsApp → Linked Devices → Link with phone number. If
                          you get an error on WhatsApp, tap Generate Code again or try Scan QR Code.
                        </p>
                      </div>
                    )}
                  </>
                )}
              </div>
            )}

            {/* TAB 2: LIVE SCAN QR CODE (2-Step: Choose App -> Explicit Generate Live QR Button) */}
            {pairMethodTab === 'qr' && (
              <div key="tab-panel-qr" className="space-y-4 text-center sigma-panel-enter">
                {companionApp === null ? (
                  <div
                    id="tenant-qr-app-step"
                    style={{
                      backgroundColor: atmosphere.subCardBg,
                      borderColor: atmosphere.cardBorder,
                    }}
                    className="rounded-2xl border p-4 sm:p-5 space-y-3.5 text-left"
                  >
                    <div className="space-y-1">
                      <span
                        style={{ color: accentTextOnSurface }}
                        className="block text-[11px] font-mono font-bold tracking-wide"
                      >
                        Step 1 of 2
                      </span>
                      <h3 className="text-sm sm:text-base font-extrabold tracking-tight">
                        Choose Your WhatsApp App
                      </h3>
                      <p
                        className={`text-xs leading-relaxed ${
                          isLight ? 'text-slate-600' : 'text-slate-300'
                        }`}
                      >
                        Select the WhatsApp app on your phone first, then tap Generate Live QR Code
                        to link as Android (Chrome) with full .vv support.
                      </p>
                    </div>

                    <div
                      className="grid grid-cols-1 sm:grid-cols-2 gap-2.5"
                      role="group"
                      aria-label="Choose WhatsApp app for QR"
                    >
                      <button
                        id="tenant-qr-app-whatsapp"
                        type="button"
                        onClick={() => {
                          setCompanionApp('android');
                          setQrDataUrl(null);
                          setQrCountdown(0);
                          setErrorMsg(null);
                        }}
                        style={{
                          backgroundColor: isLight ? '#FFFFFF' : 'rgba(8, 11, 18, 0.72)',
                          borderColor: atmosphere.cardBorder,
                        }}
                        className="group rounded-xl border p-3.5 text-left transition-all cursor-pointer hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-sm font-extrabold">WhatsApp</span>
                          <ArrowRight
                            style={{ color: accentTextOnSurface }}
                            className="w-4 h-4 opacity-70 group-hover:opacity-100 group-hover:translate-x-0.5 transition-transform shrink-0"
                          />
                        </div>
                        <p
                          className={`mt-1 text-[11px] font-medium ${
                            isLight ? 'text-slate-500' : 'text-slate-400'
                          }`}
                        >
                          Regular WhatsApp Messenger
                        </p>
                        <div
                          style={{ color: accentTextOnSurface }}
                          className="mt-2.5 text-[11px] font-semibold whitespace-nowrap"
                        >
                          Android · .vv Ready
                        </div>
                      </button>

                      <button
                        id="tenant-qr-app-business"
                        type="button"
                        onClick={() => {
                          setCompanionApp('smb_android');
                          setQrDataUrl(null);
                          setQrCountdown(0);
                          setErrorMsg(null);
                        }}
                        style={{
                          backgroundColor: isLight ? '#FFFFFF' : 'rgba(8, 11, 18, 0.72)',
                          borderColor: atmosphere.cardBorder,
                        }}
                        className="group rounded-xl border p-3.5 text-left transition-all cursor-pointer hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-sm font-extrabold">WhatsApp Business</span>
                          <ArrowRight
                            style={{ color: accentTextOnSurface }}
                            className="w-4 h-4 opacity-70 group-hover:opacity-100 group-hover:translate-x-0.5 transition-transform shrink-0"
                          />
                        </div>
                        <p
                          className={`mt-1 text-[11px] font-medium ${
                            isLight ? 'text-slate-500' : 'text-slate-400'
                          }`}
                        >
                          WA Business App
                        </p>
                        <div
                          style={{ color: accentTextOnSurface }}
                          className="mt-2.5 text-[11px] font-semibold whitespace-nowrap"
                        >
                          Android · .vv Ready
                        </div>
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    <div
                      style={{
                        backgroundColor: atmosphere.subCardBg,
                        borderColor: atmosphere.cardBorder,
                      }}
                      className="flex items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-left"
                    >
                      <div className="min-w-0">
                        <span
                          className={`block text-[10px] font-mono font-bold tracking-wide ${
                            isLight ? 'text-slate-500' : 'text-slate-400'
                          }`}
                        >
                          Step 2 of 2 · Selected App
                        </span>
                        <span className="text-xs font-extrabold truncate block">
                          {companionApp === 'smb_android'
                            ? 'WhatsApp Business · Android (Chrome)'
                            : 'WhatsApp · Android (Chrome)'}
                        </span>
                      </div>
                      <button
                        id="tenant-change-qr-app-btn"
                        type="button"
                        onClick={() => {
                          setCompanionApp(null);
                          setQrDataUrl(null);
                          setQrCountdown(0);
                          setIsRequestingQr(false);
                          setErrorMsg(null);
                        }}
                        className={`shrink-0 rounded-lg border px-3 py-1.5 text-xs font-bold transition cursor-pointer whitespace-nowrap ${
                          isLight
                            ? 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                            : 'bg-white/5 border-white/15 text-slate-200 hover:bg-white/10'
                        }`}
                      >
                        Change App
                      </button>
                    </div>

                    <div
                      id="tenant-qr-scanner-stage"
                      style={{
                        borderColor: `${primaryColor}45`,
                        backgroundColor: '#FFFFFF',
                      }}
                      className="relative overflow-hidden mx-auto w-56 h-56 sm:w-60 sm:h-60 rounded-2xl border-2 grid place-items-center p-3.5 shadow-lg"
                    >
                      {/* 2D Optical Viewfinder Corner Brackets */}
                      <span
                        style={{ borderColor: primaryColor }}
                        className="pointer-events-none absolute top-2.5 left-2.5 h-5 w-5 border-t-[3px] border-l-[3px] rounded-tl-md z-20"
                        aria-hidden="true"
                      />
                      <span
                        style={{ borderColor: primaryColor }}
                        className="pointer-events-none absolute top-2.5 right-2.5 h-5 w-5 border-t-[3px] border-r-[3px] rounded-tr-md z-20"
                        aria-hidden="true"
                      />
                      <span
                        style={{ borderColor: primaryColor }}
                        className="pointer-events-none absolute bottom-2.5 left-2.5 h-5 w-5 border-b-[3px] border-l-[3px] rounded-bl-md z-20"
                        aria-hidden="true"
                      />
                      <span
                        style={{ borderColor: primaryColor }}
                        className="pointer-events-none absolute bottom-2.5 right-2.5 h-5 w-5 border-b-[3px] border-r-[3px] rounded-br-md z-20"
                        aria-hidden="true"
                      />

                      {/* Animated Laser Beam ONLY while generating or displaying an active QR */}
                      {(isRequestingQr || Boolean(qrDataUrl)) && (
                        <div
                          className="pointer-events-none absolute left-2.5 right-2.5 top-4 h-11 flex items-center anim-2d-qr-laser z-10"
                          aria-hidden="true"
                        >
                          <div
                            style={{
                              background: `linear-gradient(to bottom, transparent, ${primaryColor}30, transparent)`,
                            }}
                            className="w-full h-11 flex items-center"
                          >
                            <div
                              style={{
                                background: `linear-gradient(to right, transparent, ${primaryColor}, transparent)`,
                                boxShadow: `0 0 12px ${primaryColor}`,
                              }}
                              className="w-full h-[3px] rounded-full"
                            />
                          </div>
                        </div>
                      )}

                      {qrDataUrl ? (
                        <img
                          src={qrDataUrl}
                          alt={`Live WhatsApp Pairing QR Code for ${tenant.botName}`}
                          className="relative z-0 w-full h-full object-contain rounded-lg"
                        />
                      ) : isRequestingQr ? (
                        <div className="relative z-0 space-y-2.5 px-3 text-slate-800">
                          <Loader2 className="w-8 h-8 animate-spin mx-auto text-slate-700" />
                          <p className="text-xs font-semibold text-slate-600">
                            Generating live QR…
                          </p>
                        </div>
                      ) : (
                        <div className="relative z-0 space-y-2.5 px-3 text-slate-800">
                          <div className="h-12 w-12 rounded-2xl bg-slate-100 border border-slate-200 grid place-items-center mx-auto">
                            <QrCode className="w-7 h-7 text-slate-700" />
                          </div>
                          <p className="text-xs font-medium text-slate-600 leading-relaxed">
                            Tap <span className="font-bold text-slate-900">Generate Live QR Code</span>{' '}
                            below for{' '}
                            <span className="font-bold text-slate-900">
                              {companionApp === 'smb_android' ? 'WhatsApp Business' : 'WhatsApp'}
                            </span>
                            .
                          </p>
                        </div>
                      )}
                    </div>

                    {qrDataUrl && (
                      <div className="text-xs font-mono font-semibold opacity-80 tabular-nums">
                        {qrCountdown > 0
                          ? `QR active · expires in ${qrCountdown}s`
                          : 'QR expired · tap Refresh Live QR Code below'}
                      </div>
                    )}

                    {errorMsg && (
                      <div className="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/35 text-rose-400 text-xs flex items-start gap-2.5 text-left">
                        <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                        <span>{errorMsg}</span>
                      </div>
                    )}

                    <button
                      id="tenant-generate-qr-btn"
                      type="button"
                      disabled={isRequestingQr}
                      onClick={handleGenerateQrCode}
                      style={getButtonStyle()}
                      className="btn-2d-shimmer w-full min-h-[48px] px-5 font-extrabold text-sm flex items-center justify-center gap-2 transition hover:opacity-95 disabled:opacity-55 cursor-pointer active:scale-[0.985] whitespace-nowrap"
                    >
                      {isRequestingQr ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin" />
                          <span>Generating Live QR...</span>
                        </>
                      ) : qrDataUrl ? (
                        <>
                          <RefreshCw className="w-4 h-4" />
                          <span>Refresh Live QR Code</span>
                        </>
                      ) : (
                        <>
                          <QrCode className="w-4 h-4" />
                          <span>Generate Live QR Code</span>
                        </>
                      )}
                    </button>

                    <p className="text-[11px] opacity-70 leading-relaxed">
                      Open {companionApp === 'smb_android' ? 'WhatsApp Business' : 'WhatsApp'} →
                      Linked Devices → Link a Device and point your phone camera at the QR frame
                      above.
                    </p>
                  </>
                )}
              </div>
            )}

            {/* Live Connected Confirmation Banner */}
            {isConnectedNow && (
              <div
                className={`p-4 rounded-xl border text-xs flex items-center gap-3 anim-2d-enter ${
                  isLight
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                    : 'bg-emerald-500/15 border-emerald-500/40 text-emerald-200'
                }`}
              >
                <CheckCircle2 className="w-5 h-5 text-emerald-500 shrink-0" />
                <div>
                  <div className="font-bold text-sm">
                    WhatsApp Connected to {tenant.botName}
                    {connectedPhoneLabel ? ` (+${connectedPhoneLabel})` : ''}!
                  </div>
                  <div className="opacity-85 mt-0.5">
                    Send <code className="font-mono font-bold">.menu</code> in any WhatsApp chat to
                    open your personalized bot menu.
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </main>

      {/* Footer */}
      <footer
        style={{
          borderColor: atmosphere.cardBorder,
          backgroundColor: atmosphere.headerBg,
        }}
        className={`relative z-10 border-t py-4 px-4 sm:px-6 text-xs ${
          isLight ? 'text-slate-600' : 'text-slate-400'
        }`}
      >
        <div className="max-w-5xl mx-auto flex flex-wrap items-center justify-between gap-2">
          <div>
            <span className="font-bold">{tenant.botName}</span> · Powered by AliXBot (alixbot.site)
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
                Owner Studio
              </a>
            </div>
          )}
        </div>
      </footer>
    </div>
  );
};
