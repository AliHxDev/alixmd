import React, { useState, useEffect, useCallback } from 'react';
import { PairingPortal } from './components/PairingPortal';
import { AdminLogin } from './components/admin/AdminLogin';
import { AdminDashboard } from './components/admin/AdminDashboard';
import {
  TenantCreatorWizard,
  TENANT_AUTH_TOKEN_KEY,
} from './components/tenant/TenantCreatorWizard';
import { TenantDashboard } from './components/tenant/TenantDashboard';
import { TenantPublicPairPage } from './components/tenant/TenantPublicPairPage';
import { MaintenancePage } from './components/MaintenancePage';
import {
  RENDER_BACKEND_URL,
  apiFetch,
  buildMountedPath,
  getBackendBaseUrl,
  setSavedBackendBaseUrl,
  stripMountPrefix,
} from './config/backendUrl';
import type { BotStatus, MaintenanceModeStatus } from './types';

const ADMIN_TOKEN_KEY = 'ali_md_admin_token';

type ViewMode =
  | 'api-status'
  | 'portal'
  | 'commands'
  | 'admin'
  | 'tenant-create'
  | 'tenant-dashboard'
  | 'tenant-pair';

function parsePairSlugFromPath(): string {
  if (typeof window === 'undefined') return '';
  const cleanPath = stripMountPrefix(window.location.pathname);
  const match = cleanPath.match(/^\/pair\/([a-zA-Z0-9_-]+)/);
  if (match && match[1]) return match[1].toLowerCase();
  const params = new URLSearchParams(window.location.search);
  return (params.get('pair') || '').toLowerCase();
}

function getInitialViewMode(): ViewMode {
  if (typeof window === 'undefined') return 'portal';
  const rawPath = window.location.pathname.toLowerCase();
  const path = stripMountPrefix(rawPath).toLowerCase();
  const hash = window.location.hash.toLowerCase();
  const params = new URLSearchParams(window.location.search);

  if (path.startsWith('/pair/') || params.get('pair')) {
    return 'tenant-pair';
  }
  if (
    path.startsWith('/dashboard') ||
    path.startsWith('/admindemohx') ||
    path.startsWith('/studio') ||
    params.get('view') === 'dashboard'
  ) {
    return 'tenant-dashboard';
  }
  if (
    path.startsWith('/create') ||
    path.startsWith('/signup') ||
    path.startsWith('/login') ||
    params.get('view') === 'create'
  ) {
    return 'tenant-create';
  }
  if (rawPath.startsWith('/bot/admin') || path.startsWith('/admin') || hash.includes('admin')) {
    return 'admin';
  }
  if (path.startsWith('/api-status') || hash.includes('api-status')) {
    return 'api-status';
  }

  const forced = (window as any).__INITIAL_VIEW_MODE__;
  if (forced === 'admin' || forced === 'portal' || forced === 'api-status') {
    return forced;
  }
  return 'portal';
}

function formatUptime(seconds?: number): string {
  const s = Math.max(0, Math.floor(Number(seconds) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  return `${h}h ${m}m ${rem}s`;
}

export default function App() {
  const [status, setStatus] = useState<BotStatus | null>(null);
  const [viewMode, setViewMode] = useState<ViewMode>(getInitialViewMode);
  const [pairSlug, setPairSlug] = useState<string>(parsePairSlugFromPath);
  const [copiedUrl, setCopiedUrl] = useState(false);

  // Render Backend URL modal & live indicator
  const [backendUrl, setBackendUrl] = useState<string>(() => getBackendBaseUrl());
  const [showDeployModal, setShowDeployModal] = useState(false);
  const [backendInput, setBackendInput] = useState<string>(() => getBackendBaseUrl());

  // Master Admin Auth State
  const [adminToken, setAdminToken] = useState<string | null>(() => {
    return typeof window !== 'undefined' ? localStorage.getItem(ADMIN_TOKEN_KEY) : null;
  });

  // Live Maintenance Mode State (synced with backend /api/maintenance/status)
  const [maintenance, setMaintenance] = useState<MaintenanceModeStatus>({
    websiteEnabled: false,
    creatorEnabled: false,
    message: '',
    eta: '',
    updatedAt: 0,
  });
  const [isAdminConfigured, setIsAdminConfigured] = useState(true);
  const [isAdminAuthenticated, setIsAdminAuthenticated] = useState(false);

  // Multi-Tenant Creator Platform Auth State
  const [tenantToken, setTenantToken] = useState<string | null>(() => {
    return typeof window !== 'undefined' ? localStorage.getItem(TENANT_AUTH_TOKEN_KEY) : null;
  });
  const [tenantBundle, setTenantBundle] = useState<any>(null);
  const [forceWizardMode, setForceWizardMode] = useState(false);

  const navigateRoute = useCallback((nextMode: ViewMode, urlPath?: string, nextSlug?: string) => {
    if (nextSlug !== undefined) {
      setPairSlug(nextSlug);
    }
    setViewMode(nextMode);
    if (typeof window !== 'undefined' && urlPath) {
      try {
        const targetPath = urlPath.startsWith('/bot')
          ? urlPath
          : buildMountedPath(urlPath);
        window.history.pushState({}, '', targetPath);
      } catch {
        // ignore history error in restricted iframe contexts
      }
      window.scrollTo(0, 0);
    }
  }, []);

  // Sync browser Back/Forward navigation
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handlePopState = () => {
      setPairSlug(parsePairSlugFromPath());
      setViewMode(getInitialViewMode());
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  // Dynamically update canonical link, OpenGraph/Twitter tags, and document.title per active route
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const canonicalBase = 'https://alixbot.site';
    let canonicalPath = '/';
    let pageTitle = 'AliXBot — Ali Gillani WhatsApp MD Bot & Free Bot Studio';
    let pageDescription =
      'Pair Ali Gillani WhatsApp MD Bot (Ali MD Bot) for free or learn how to create your own WhatsApp MD Bot free on AliXBot — instant 8-digit pairing & 24/7 cloud.';

    if (viewMode === 'tenant-create') {
      canonicalPath = '/create';
      pageTitle = 'How to Create Own WhatsApp MD Bot Free — AliXBot by Ali Gillani';
      pageDescription =
        'Create your own WhatsApp MD Bot for free in 3 minutes with AliXBot Studio by Ali Gillani. Custom bot logo, 8-digit pairing code, QR scanner & 24/7 cloud.';
    } else if (viewMode === 'tenant-dashboard') {
      canonicalPath = '/studio';
      pageTitle = 'AliXBot Studio Dashboard — Manage WhatsApp MD Bot | Ali Gillani';
      pageDescription =
        'Customize your WhatsApp MD Bot prefix, menu logo, custom pairing code, and auto-reply rules in AliXBot Studio by Ali Gillani.';
    } else if (viewMode === 'tenant-pair' && pairSlug) {
      canonicalPath = `/pair/${pairSlug}`;
      pageTitle = `Pair ${pairSlug.toUpperCase()} WhatsApp MD Bot — AliXBot by Ali Gillani`;
      pageDescription = `Pair ${pairSlug.toUpperCase()} WhatsApp MD Bot free in seconds using an 8-digit code or live QR scanner powered by AliXBot (by Ali Gillani).`;
    } else if (viewMode === 'commands') {
      canonicalPath = '/#commands';
      pageTitle = 'Ali Gillani WhatsApp MD Bot Commands (200+) — AliXBot';
      pageDescription =
        'Browse 200+ free WhatsApp MD Bot commands on AliXBot by Ali Gillani across AI assistants, media downloaders, stickers, and group protection.';
    }

    document.title = pageTitle;
    const canonicalEl = document.getElementById('canonical-link') as HTMLLinkElement | null;
    if (canonicalEl) {
      canonicalEl.href = `${canonicalBase}${canonicalPath}`;
    }
    const ogUrlEl = document.getElementById('og-url-meta') as HTMLMetaElement | null;
    if (ogUrlEl) {
      ogUrlEl.content = `${canonicalBase}${canonicalPath}`;
    }
    const setMeta = (selector: string, val: string) => {
      const el = document.querySelector(selector) as HTMLMetaElement | null;
      if (el) el.content = val;
    };
    setMeta('meta[name="description"]', pageDescription);
    setMeta('meta[property="og:site_name"]', 'AliXBot — by Ali Gillani');
    setMeta('meta[property="og:title"]', pageTitle);
    setMeta('meta[property="og:description"]', pageDescription);
    setMeta('meta[name="twitter:title"]', pageTitle);
    setMeta('meta[name="twitter:description"]', pageDescription);
  }, [viewMode, pairSlug]);

  // Verify Tenant Session
  const checkTenantAuth = useCallback(
    async (tokenToCheck?: string | null) => {
      const tk = tokenToCheck !== undefined ? tokenToCheck : tenantToken;
      if (!tk) {
        setTenantBundle(null);
        return;
      }
      try {
        const res = await apiFetch('/api/tenants/auth/me', {
          headers: {
            Accept: 'application/json',
            Authorization: `Bearer ${tk}`,
          },
        });
        if (!res.ok) {
          localStorage.removeItem(TENANT_AUTH_TOKEN_KEY);
          setTenantToken(null);
          setTenantBundle(null);
          return;
        }
        const json = await res.json();
        if (json.success && json.data) {
          setTenantBundle(json.data);
        }
      } catch {
        // ignore transient network error
      }
    },
    [tenantToken]
  );

  // Check Admin Auth Status with Server
  const checkAdminAuth = useCallback(
    async (tokenToCheck?: string | null) => {
      const token = tokenToCheck !== undefined ? tokenToCheck : adminToken;
      try {
        const headers: Record<string, string> = { Accept: 'application/json' };
        if (token) {
          headers['Authorization'] = `Bearer ${token}`;
        }
        const res = await apiFetch('/api/admin/auth-status', { headers });
        if (res.ok) {
          const json = await res.json();
          if (json.success && json.data) {
            setIsAdminConfigured(json.data.configured);
            setIsAdminAuthenticated(json.data.authenticated);
            if (!json.data.authenticated && token) {
              localStorage.removeItem(ADMIN_TOKEN_KEY);
              setAdminToken(null);
            }
          }
        }
      } catch (err) {
        console.warn('[MR ALI MD] Could not verify admin status:', err);
      }
    },
    [adminToken]
  );

  const applyMaintenanceStatus = useCallback((next: MaintenanceModeStatus) => {
    setMaintenance((prev) => {
      const prevTs = Number(prev?.updatedAt || 0);
      const nextTs = Number(next?.updatedAt || 0);
      if (prevTs > 0 && nextTs > 0 && nextTs < prevTs) {
        return prev;
      }
      return next;
    });
  }, []);

  // Fetch live maintenance mode status (non-cached so toggles apply immediately without redeploy)
  const fetchMaintenanceStatus = useCallback(async (signal?: AbortSignal) => {
    try {
      const res = await apiFetch('/api/maintenance/status', {
        signal,
        headers: { Accept: 'application/json' },
        cache: 'no-store',
      });
      if (!res.ok) return;
      const json = await res.json();
      if (json.success && json.data) {
        applyMaintenanceStatus(json.data);
      }
    } catch (err: any) {
      if (err?.name === 'AbortError') return;
    }
  }, [applyMaintenanceStatus]);

  // Fetch live connection status
  const fetchStatus = useCallback(async (signal?: AbortSignal) => {
    try {
      const res = await apiFetch('/api/status', {
        signal,
        headers: { Accept: 'application/json' },
      });
      if (!res.ok) {
        return;
      }
      const json = await res.json();
      if (json.success && json.data) {
        setStatus(json.data);
        if (json.data.maintenance) {
          applyMaintenanceStatus(json.data.maintenance);
        }
      }
    } catch (err: any) {
      if (err?.name === 'AbortError') return;
    }
  }, [applyMaintenanceStatus]);

  // Poll status periodically (every 5 seconds for lightweight footprint)
  useEffect(() => {
    const controller = new AbortController();
    fetchStatus(controller.signal);
    fetchMaintenanceStatus(controller.signal);
    checkAdminAuth();
    checkTenantAuth();

    const interval = setInterval(() => {
      fetchStatus(controller.signal);
    }, 5000);

    const onVisibility = () => {
      if (!document.hidden) {
        fetchMaintenanceStatus(controller.signal);
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      controller.abort();
      clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [fetchStatus, fetchMaintenanceStatus, checkAdminAuth, checkTenantAuth]);

  const handleSaveBackendUrl = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = backendInput.trim().replace(/\/+$/, '');
    setSavedBackendBaseUrl(clean);
    setBackendUrl(getBackendBaseUrl());
    setShowDeployModal(false);
    fetchStatus();
    checkAdminAuth();
    checkTenantAuth();
  };

  // Master Admin Login/Logout
  const handleAdminLoginSuccess = (token: string) => {
    localStorage.setItem(ADMIN_TOKEN_KEY, token);
    setAdminToken(token);
    setIsAdminAuthenticated(true);
  };

  const handleAdminLogout = () => {
    localStorage.removeItem(ADMIN_TOKEN_KEY);
    setAdminToken(null);
    setIsAdminAuthenticated(false);
  };

  // Tenant Auth Login/Logout
  const handleTenantAuthSuccess = (newToken: string, bundle: any) => {
    localStorage.setItem(TENANT_AUTH_TOKEN_KEY, newToken);
    setTenantToken(newToken);
    setTenantBundle(bundle);
  };

  const handleTenantLogout = async () => {
    if (tenantToken) {
      try {
        await apiFetch('/api/tenants/auth/logout', {
          method: 'POST',
          headers: { Authorization: `Bearer ${tenantToken}` },
        });
      } catch {
        // ignore
      }
    }
    localStorage.removeItem(TENANT_AUTH_TOKEN_KEY);
    setTenantToken(null);
    setTenantBundle(null);
    navigateRoute('tenant-create', '/login');
  };

  const currentOrigin =
    backendUrl ||
    RENDER_BACKEND_URL ||
    (typeof window !== 'undefined' ? window.location.origin : 'https://your-app.herokuapp.com');

  const isConnected =
    status?.connected === true || (status as any)?.connectionStatus === 'connected';

  // DEFAULT VIEW: Ultra-Lightweight Heroku "API WORKING" Status Screen
  if (viewMode === 'api-status') {
    return (
      <div className="min-h-screen bg-[#050811] text-slate-100 flex flex-col items-center justify-center p-4 selection:bg-emerald-500 selection:text-slate-950">
        <div className="w-full max-w-lg rounded-2xl bg-[#0b1120] border border-emerald-500/35 p-6 sm:p-8 shadow-2xl space-y-6 text-center">
          <div className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 text-xs font-extrabold tracking-wide">
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 animate-pulse shadow-[0_0_10px_#10b981]" />
            <span>API WORKING • 24/7 HEROKU ENGINE ACTIVE</span>
          </div>

          <div className="space-y-1.5">
            <h1 className="text-2xl sm:text-3xl font-extrabold text-white tracking-tight">
              ⚡ MR ALI MD — Heroku Bot API
            </h1>
            <p className="text-xs sm:text-sm text-slate-400">
              Full-Speed Heroku Backend Server is online and running without artificial memory limits.
            </p>
          </div>

          <div className="grid grid-cols-2 gap-3 text-left">
            <div className="p-3.5 rounded-xl bg-[#050811] border border-slate-800">
              <div className="text-[11px] uppercase font-semibold text-slate-500">API & Socket</div>
              <div className="text-sm font-extrabold text-emerald-400 mt-1">
                {isConnected ? '🟢 WhatsApp Connected' : '🟢 API Online (Ready)'}
              </div>
            </div>
            <div className="p-3.5 rounded-xl bg-[#050811] border border-slate-800">
              <div className="text-[11px] uppercase font-semibold text-slate-500">Privacy &amp; Security</div>
              <div className="text-sm font-extrabold text-emerald-400 mt-1">
                🔒 End-to-End Protected
              </div>
            </div>
            <div className="p-3.5 rounded-xl bg-[#050811] border border-slate-800">
              <div className="text-[11px] uppercase font-semibold text-slate-500">Server Uptime</div>
              <div className="text-sm font-mono font-extrabold text-slate-200 mt-1">
                {formatUptime((status as any)?.uptime || status?.processUptimeSeconds || 0)}
              </div>
            </div>
            <div className="p-3.5 rounded-xl bg-[#050811] border border-slate-800">
              <div className="text-[11px] uppercase font-semibold text-slate-500">24/7 Self-Ping</div>
              <div className="text-sm font-extrabold text-emerald-400 mt-1">🟢 Zero-Sleep Active</div>
            </div>
          </div>

          <div className="p-3 rounded-xl bg-[#050811] border border-slate-800 flex items-center justify-between gap-2 text-left">
            <div className="min-w-0">
              <div className="text-[10px] uppercase font-semibold text-slate-500">
                Heroku API Base URL
              </div>
              <div className="text-xs font-mono text-emerald-400 truncate mt-0.5">{currentOrigin}</div>
            </div>
            <button
              type="button"
              onClick={() => {
                navigator.clipboard.writeText(currentOrigin);
                setCopiedUrl(true);
                setTimeout(() => setCopiedUrl(false), 2000);
              }}
              className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-bold text-slate-200 shrink-0 cursor-pointer"
            >
              {copiedUrl ? '✅ Copied' : '📋 Copy URL'}
            </button>
          </div>

          <div className="pt-4 border-t border-slate-800/90 flex flex-wrap items-center justify-center gap-3 text-xs text-slate-400">
            <button
              type="button"
              onClick={() => navigateRoute('portal', '/bot')}
              className="px-4 py-2 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/40 text-emerald-300 font-bold cursor-pointer transition-colors"
            >
              📱 Open Pairing Portal
            </button>
            <button
              type="button"
              onClick={() => navigateRoute('tenant-create', '/create')}
              className="px-4 py-2 rounded-xl bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/40 text-cyan-300 font-bold cursor-pointer transition-colors"
            >
              ✨ Create Your Bot
            </button>
          </div>
        </div>
      </div>
    );
  }

  const isStandaloneVercelPortal =
    typeof window !== 'undefined' &&
    (Boolean((window as any).__HIDE_DEPLOY_BAR__) ||
      window.location.hostname.includes('herokuapp.com') ||
      window.location.hostname.includes('aligillani.dev') ||
      window.location.hostname.includes('alixbot.site'));

  const renderDeploySetupBar = () => {
    if (isStandaloneVercelPortal) return null;
    return (
      <div className="bg-slate-950/95 border-b border-emerald-500/25 px-3 sm:px-6 py-2 text-xs flex items-center justify-between gap-2 z-40 overflow-x-auto no-scrollbar">
        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          <button
            type="button"
            onClick={() => navigateRoute('portal', '/bot')}
            className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md border font-mono font-semibold text-[11px] whitespace-nowrap shrink-0 cursor-pointer ${
              viewMode === 'portal' || viewMode === 'commands'
                ? 'bg-emerald-500 text-slate-950 border-emerald-400'
                : 'bg-emerald-500/15 hover:bg-emerald-500/25 border-emerald-500/30 text-emerald-300'
            }`}
          >
            🌐 Pairing Site (/bot)
          </button>
          <button
            type="button"
            onClick={() => navigateRoute('tenant-create', '/create')}
            className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md border font-mono font-semibold text-[11px] whitespace-nowrap shrink-0 cursor-pointer ${
              viewMode === 'tenant-create'
                ? 'bg-emerald-400 text-slate-950 border-emerald-300'
                : 'bg-emerald-500/15 hover:bg-emerald-500/25 border-emerald-500/30 text-emerald-200'
            }`}
          >
            ✨ Create Bot (/create)
          </button>
          <button
            type="button"
            onClick={() => navigateRoute('tenant-dashboard', '/dashboard')}
            className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md border font-mono font-semibold text-[11px] whitespace-nowrap shrink-0 cursor-pointer ${
              viewMode === 'tenant-dashboard'
                ? 'bg-indigo-400 text-slate-950 border-indigo-300'
                : 'bg-indigo-500/15 hover:bg-indigo-500/25 border-indigo-500/30 text-indigo-300'
            }`}
          >
            🎛️ Bot Dashboard (/dashboard)
          </button>
          <button
            type="button"
            onClick={() => navigateRoute('admin', '/bot/admin')}
            className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md border font-mono font-semibold text-[11px] whitespace-nowrap shrink-0 cursor-pointer ${
              viewMode === 'admin'
                ? 'bg-cyan-500 text-slate-950 border-cyan-400'
                : 'bg-cyan-500/15 hover:bg-cyan-500/25 border-cyan-500/30 text-cyan-300'
            }`}
          >
            🛡️ Master Admin (/bot/admin)
          </button>
          <button
            type="button"
            onClick={() => navigateRoute('api-status', '/api-status')}
            className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-300 font-mono font-semibold text-[11px] whitespace-nowrap shrink-0 cursor-pointer"
          >
            🟢 Heroku API View
          </button>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          <a
            href="/api/download/bot-folder"
            className="px-2.5 py-1 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-extrabold text-[11px] whitespace-nowrap transition"
          >
            📥 Download /bot Folder
          </a>
          <button
            type="button"
            onClick={() => {
              setBackendInput(getBackendBaseUrl() || RENDER_BACKEND_URL);
              setShowDeployModal(true);
            }}
            className="px-2.5 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-200 font-mono text-[11px] whitespace-nowrap transition cursor-pointer"
          >
            ⚙️ Heroku URL
          </button>
        </div>
      </div>
    );
  };

  const renderDeployModal = () =>
    showDeployModal ? (
      <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
        <div className="w-full max-w-lg rounded-2xl bg-slate-900 border border-slate-700 p-5 sm:p-6 space-y-4 shadow-2xl text-slate-100">
          <div className="flex items-center justify-between">
            <h3 className="text-base font-extrabold text-white">
              🚀 Heroku Backend URL Setup
            </h3>
            <button
              type="button"
              onClick={() => setShowDeployModal(false)}
              className="text-slate-400 hover:text-white text-sm cursor-pointer"
            >
              ✕
            </button>
          </div>

          <form onSubmit={handleSaveBackendUrl} className="space-y-3">
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-slate-300 mb-1">
                Heroku App URL
              </label>
              <input
                type="url"
                value={backendInput}
                onChange={(e) => setBackendInput(e.target.value)}
                placeholder="https://your-app.herokuapp.com"
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 focus:border-emerald-500 focus:outline-none text-xs font-mono text-white"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowDeployModal(false)}
                className="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs text-slate-300 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-extrabold text-xs cursor-pointer"
              >
                Save Heroku URL
              </button>
            </div>
          </form>
        </div>
      </div>
    ) : null;

  // FULL WEBSITE MAINTENANCE GATE: blocks all public & creator views while keeping Admin Panel 100% accessible
  if (maintenance.websiteEnabled && viewMode !== 'admin') {
    return (
      <div className="min-h-screen flex flex-col bg-[#050811]">
        {renderDeploySetupBar()}
        {renderDeployModal()}
        <MaintenancePage
          variant="website"
          maintenance={maintenance}
          onRetry={() => fetchMaintenanceStatus()}
          onOpenAdmin={() => navigateRoute('admin', '/bot/admin')}
        />
      </div>
    );
  }

  // MULTI-TENANT PUBLIC PAIRING PAGE (/pair/:slug)
  if (viewMode === 'tenant-pair') {
    return (
      <div className="min-h-screen flex flex-col">
        {renderDeploySetupBar()}
        {renderDeployModal()}
        <TenantPublicPairPage
          slug={pairSlug}
          onNavigateCreate={() => navigateRoute('tenant-create', '/create')}
        />
      </div>
    );
  }

  // MULTI-TENANT PRIVATE ADMIN DASHBOARD (/dashboard, /admindemohx, /studio)
  if (viewMode === 'tenant-dashboard') {
    if (maintenance.creatorEnabled) {
      return (
        <div className="min-h-screen flex flex-col bg-[#F0F7FF]">
          {renderDeploySetupBar()}
          {renderDeployModal()}
          <MaintenancePage
            variant="creator"
            maintenance={maintenance}
            onRetry={() => fetchMaintenanceStatus()}
            onBackToPortal={() => navigateRoute('portal', '/bot')}
          />
        </div>
      );
    }

    if (!tenantToken || !tenantBundle) {
      return (
        <div className="min-h-screen flex flex-col bg-[#F0F7FF]">
          {renderDeploySetupBar()}
          {renderDeployModal()}
          <TenantCreatorWizard
            token={null}
            initialAuthTab="login"
            onAuthSuccess={(tk, bundle) => {
              handleTenantAuthSuccess(tk, bundle);
              navigateRoute('tenant-dashboard', '/dashboard');
            }}
            onWizardCompleted={(bundle) => {
              setTenantBundle(bundle);
            }}
            onOpenDashboard={() => navigateRoute('tenant-dashboard', '/dashboard')}
            onOpenPublicPair={(slug) => navigateRoute('tenant-pair', `/pair/${slug}`, slug)}
            onBackToMainPortal={() => navigateRoute('portal', '/bot')}
            onLogout={handleTenantLogout}
          />
        </div>
      );
    }

    return (
      <div className="min-h-screen flex flex-col bg-[#F0F7FF]">
        {renderDeploySetupBar()}
        {renderDeployModal()}
        <TenantDashboard
          token={tenantToken}
          bundle={tenantBundle}
          onBundleUpdated={(nextBundle) => setTenantBundle(nextBundle)}
          onLogout={handleTenantLogout}
          onOpenPublicPair={(slug) => navigateRoute('tenant-pair', `/pair/${slug}`, slug)}
          onOpenWizard={() => {
            setForceWizardMode(true);
            navigateRoute('tenant-create', '/create?wizard=1');
          }}
          onBackToMainPortal={() => navigateRoute('portal', '/bot')}
        />
      </div>
    );
  }

  // MULTI-TENANT 5-STEP BOT CREATOR WIZARD (/create, /signup, /login)
  if (viewMode === 'tenant-create') {
    if (maintenance.creatorEnabled) {
      return (
        <div className="min-h-screen flex flex-col bg-[#F0F7FF]">
          {renderDeploySetupBar()}
          {renderDeployModal()}
          <MaintenancePage
            variant="creator"
            maintenance={maintenance}
            onRetry={() => fetchMaintenanceStatus()}
            onBackToPortal={() => navigateRoute('portal', '/bot')}
          />
        </div>
      );
    }

    const cleanCreatePath =
      typeof window !== 'undefined' ? stripMountPrefix(window.location.pathname).toLowerCase() : '';
    const initialTab = cleanCreatePath.startsWith('/login') ? 'login' : 'signup';
    const hasWizardQuery =
      typeof window !== 'undefined' &&
      new URLSearchParams(window.location.search).get('wizard') === '1';
    return (
      <div className="min-h-screen flex flex-col bg-[#F0F7FF]">
        {renderDeploySetupBar()}
        {renderDeployModal()}
        <TenantCreatorWizard
          token={tenantToken}
          initialBundle={tenantBundle}
          initialAuthTab={initialTab}
          forceWizard={forceWizardMode || hasWizardQuery}
          onAuthSuccess={(tk, bundle) => {
            setForceWizardMode(!bundle?.botConfig?.wizard_completed);
            handleTenantAuthSuccess(tk, bundle);
          }}
          onWizardCompleted={(bundle) => {
            setForceWizardMode(false);
            setTenantBundle(bundle);
          }}
          onOpenDashboard={() => {
            setForceWizardMode(false);
            navigateRoute('tenant-dashboard', '/dashboard');
          }}
          onOpenPublicPair={(slug) => navigateRoute('tenant-pair', `/pair/${slug}`, slug)}
          onBackToMainPortal={() => navigateRoute('portal', '/bot')}
          onLogout={handleTenantLogout}
        />
      </div>
    );
  }

  if (viewMode === 'portal' || viewMode === 'commands') {
    return (
      <div className="min-h-screen flex flex-col bg-[#050811]">
        {renderDeploySetupBar()}
        {renderDeployModal()}
        <PairingPortal
          status={status}
          onOpenAdmin={() => navigateRoute('admin', '/bot/admin')}
          onOpenCreateBot={() => navigateRoute('tenant-create', '/create')}
          onOpenStudio={() => navigateRoute('tenant-dashboard', '/studio')}
          isAdminAuthenticated={isAdminAuthenticated}
          activePage={viewMode === 'commands' ? 'commands' : 'home'}
          onNavigatePage={(page) => setViewMode(page === 'commands' ? 'commands' : 'portal')}
        />
      </div>
    );
  }

  return (
    <div className="admin-executive-theme min-h-screen flex flex-col selection:bg-blue-600 selection:text-white">
      {renderDeploySetupBar()}
      {renderDeployModal()}

      {isAdminAuthenticated && adminToken ? (
        <AdminDashboard
          token={adminToken}
          onLogout={handleAdminLogout}
          publicStatus={status}
          maintenanceStatus={maintenance}
          onMaintenanceChanged={applyMaintenanceStatus}
          onBackToPublic={() => navigateRoute('portal', '/bot')}
        />
      ) : (
        <main className="flex-1 w-full flex items-center justify-center px-4 sm:px-6 py-10 relative z-10">
          <AdminLogin
            onLoginSuccess={handleAdminLoginSuccess}
            isConfigured={isAdminConfigured}
            onBackToPublic={() => navigateRoute('portal', '/bot')}
          />
        </main>
      )}
    </div>
  );
}

