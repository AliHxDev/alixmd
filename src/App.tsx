import React, { useState, useEffect, useCallback } from 'react';
import { Navbar } from './components/Navbar';
import { PairingPortal } from './components/PairingPortal';
import { AdminLogin } from './components/admin/AdminLogin';
import { AdminDashboard } from './components/admin/AdminDashboard';
import {
  RENDER_BACKEND_URL,
  apiFetch,
  getBackendBaseUrl,
  setSavedBackendBaseUrl,
} from './config/backendUrl';
import { triggerDownloadAllCommandsZip } from './utils/downloadCommandsZip';
import type { BotStatus } from './types';

const ADMIN_TOKEN_KEY = 'ali_md_admin_token';

type ViewMode = 'api-status' | 'portal' | 'commands' | 'admin';

function getInitialViewMode(): ViewMode {
  if (typeof window === 'undefined') return 'portal';
  const forced = (window as any).__INITIAL_VIEW_MODE__;
  if (forced === 'admin' || forced === 'portal' || forced === 'api-status') {
    return forced;
  }
  const path = window.location.pathname.toLowerCase();
  const hash = window.location.hash.toLowerCase();
  if (path.startsWith('/bot/admin') || path.startsWith('/admin') || hash.includes('admin')) {
    return 'admin';
  }
  if (path.startsWith('/api-status') || hash.includes('api-status')) {
    return 'api-status';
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
  const [isLoading, setIsLoading] = useState(false);
  const [isDownloadingCommandsZip, setIsDownloadingCommandsZip] = useState(false);
  const [viewMode, setViewMode] = useState<ViewMode>(getInitialViewMode);
  const [copiedUrl, setCopiedUrl] = useState(false);

  // Render Backend URL modal & live indicator
  const [backendUrl, setBackendUrl] = useState<string>(() => getBackendBaseUrl());
  const [showDeployModal, setShowDeployModal] = useState(false);
  const [backendInput, setBackendInput] = useState<string>(() => getBackendBaseUrl());

  // Admin Auth State
  const [adminToken, setAdminToken] = useState<string | null>(() => {
    return typeof window !== 'undefined' ? localStorage.getItem(ADMIN_TOKEN_KEY) : null;
  });
  const [isAdminConfigured, setIsAdminConfigured] = useState(true);
  const [isAdminAuthenticated, setIsAdminAuthenticated] = useState(false);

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
      }
    } catch (err: any) {
      if (err?.name === 'AbortError') return;
    }
  }, []);

  // Poll status periodically (every 5 seconds for lightweight footprint)
  useEffect(() => {
    const controller = new AbortController();
    fetchStatus(controller.signal);
    checkAdminAuth();

    const interval = setInterval(() => {
      fetchStatus(controller.signal);
    }, 5000);

    return () => {
      controller.abort();
      clearInterval(interval);
    };
  }, [fetchStatus, checkAdminAuth]);

  const handleSaveBackendUrl = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = backendInput.trim().replace(/\/+$/, '');
    setSavedBackendBaseUrl(clean);
    setBackendUrl(getBackendBaseUrl());
    setShowDeployModal(false);
    fetchStatus();
    checkAdminAuth();
  };

  // Admin Login success
  const handleAdminLoginSuccess = (token: string) => {
    localStorage.setItem(ADMIN_TOKEN_KEY, token);
    setAdminToken(token);
    setIsAdminAuthenticated(true);
  };

  // Admin Logout
  const handleAdminLogout = () => {
    localStorage.removeItem(ADMIN_TOKEN_KEY);
    setAdminToken(null);
    setIsAdminAuthenticated(false);
  };

  const currentOrigin =
    backendUrl ||
    RENDER_BACKEND_URL ||
    (typeof window !== 'undefined' ? window.location.origin : 'https://your-bot.onrender.com');

  const isConnected =
    status?.connected === true || (status as any)?.connectionStatus === 'connected';

  // DEFAULT VIEW: Ultra-Lightweight Render "API WORKING" Status Screen
  if (viewMode === 'api-status') {
    return (
      <div className="min-h-screen bg-[#050811] text-slate-100 flex flex-col items-center justify-center p-4 selection:bg-emerald-500 selection:text-slate-950">
        <div className="w-full max-w-lg rounded-2xl bg-[#0b1120] border border-emerald-500/35 p-6 sm:p-8 shadow-2xl space-y-6 text-center">
          {/* Status Pill */}
          <div className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 text-xs font-extrabold tracking-wide">
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 animate-pulse shadow-[0_0_10px_#10b981]" />
            <span>API WORKING • 24/7 RENDER ENGINE ACTIVE</span>
          </div>

          <div className="space-y-1.5">
            <h1 className="text-2xl sm:text-3xl font-extrabold text-white tracking-tight">
              ⚡ MR ALI MD — Bot API
            </h1>
            <p className="text-xs sm:text-sm text-slate-400">
              Lightweight Render Backend Server is online and ready to serve your Vercel Pairing Site (<code className="text-emerald-400 font-mono">aligillani.dev/bot</code>) & Vercel Admin Panel.
            </p>
          </div>

          {/* 4 Quick Live Stats */}
          <div className="grid grid-cols-2 gap-3 text-left">
            <div className="p-3.5 rounded-xl bg-[#050811] border border-slate-800">
              <div className="text-[11px] uppercase font-semibold text-slate-500">API & Socket</div>
              <div className="text-sm font-extrabold text-emerald-400 mt-1">
                {isConnected ? '🟢 WhatsApp Connected' : '🟢 API Online (Ready)'}
              </div>
            </div>
            <div className="p-3.5 rounded-xl bg-[#050811] border border-slate-800">
              <div className="text-[11px] uppercase font-semibold text-slate-500">Linked Number</div>
              <div className="text-sm font-mono font-extrabold text-slate-200 mt-1">
                +923402748529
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

          {/* Copyable Render API Base URL */}
          <div className="p-3 rounded-xl bg-[#050811] border border-slate-800 flex items-center justify-between gap-2 text-left">
            <div className="min-w-0">
              <div className="text-[10px] uppercase font-semibold text-slate-500">
                Render API URL (Paste in config.js on Vercel)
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

          {/* Optional Preview Switchers for Testing */}
          <div className="pt-4 border-t border-slate-800/90 flex flex-wrap items-center justify-center gap-3 text-xs text-slate-400">
            <button
              type="button"
              onClick={() => setViewMode('portal')}
              className="hover:text-emerald-400 underline underline-offset-4 cursor-pointer"
            >
              Preview Pairing Site (/bot)
            </button>
            <span>•</span>
            <button
              type="button"
              onClick={() => setViewMode('admin')}
              className="hover:text-cyan-400 underline underline-offset-4 cursor-pointer"
            >
              Preview Admin Panel (/bot/admin)
            </button>
            <span>•</span>
            <a
              href="/health"
              target="_blank"
              rel="noopener noreferrer"
              className="hover:text-white font-mono underline underline-offset-4"
            >
              /health JSON
            </a>
          </div>
        </div>
      </div>
    );
  }

  const handleGlobalDownloadCommandsZip = async () => {
    if (isDownloadingCommandsZip) return;
    setIsDownloadingCommandsZip(true);
    try {
      await triggerDownloadAllCommandsZip({ token: adminToken, prefix: '.' });
    } finally {
      setIsDownloadingCommandsZip(false);
    }
  };

  const isStandaloneVercelPortal =
    typeof window !== 'undefined' &&
    Boolean((window as any).__HIDE_DEPLOY_BAR__);

  const renderDeploySetupBar = () => {
    if (isStandaloneVercelPortal) return null;
    return (
      <div className="bg-slate-950/95 border-b border-emerald-500/25 px-3 sm:px-6 py-2 text-xs flex flex-wrap items-center justify-between gap-2 z-40">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setViewMode('portal')}
            className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md border font-mono font-semibold text-[11px] cursor-pointer ${
              viewMode === 'portal' || viewMode === 'commands'
                ? 'bg-emerald-500 text-slate-950 border-emerald-400'
                : 'bg-emerald-500/15 hover:bg-emerald-500/25 border-emerald-500/30 text-emerald-300'
            }`}
          >
            🌐 Pairing Site (/bot)
          </button>
          <button
            type="button"
            onClick={() => setViewMode('admin')}
            className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md border font-mono font-semibold text-[11px] cursor-pointer ${
              viewMode === 'admin'
                ? 'bg-cyan-500 text-slate-950 border-cyan-400'
                : 'bg-cyan-500/15 hover:bg-cyan-500/25 border-cyan-500/30 text-cyan-300'
            }`}
          >
            🛡️ Admin Panel (/bot/admin)
          </button>
          <button
            type="button"
            onClick={() => setViewMode('api-status')}
            className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-300 font-mono font-semibold text-[11px] cursor-pointer"
          >
            🟢 Render API View
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
          <button
            type="button"
            onClick={handleGlobalDownloadCommandsZip}
            disabled={isDownloadingCommandsZip}
            className="px-2.5 py-1 rounded-lg bg-cyan-400 hover:bg-cyan-300 disabled:opacity-60 text-slate-950 font-extrabold text-[11px] transition cursor-pointer shadow-sm shadow-cyan-500/20"
            title="Download all bot commands from A to Z in one .ZIP file"
          >
            {isDownloadingCommandsZip
              ? '⏳ Packing Commands ZIP...'
              : '📦 Download All Commands A–Z (.ZIP)'}
          </button>
          <a
            href="/api/download/bot-folder"
            className="px-2.5 py-1 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-extrabold text-[11px] transition"
          >
            📥 Download /bot Folder (Exact UI for Vercel)
          </a>
          <button
            type="button"
            onClick={() => {
              setBackendInput(getBackendBaseUrl() || RENDER_BACKEND_URL);
              setShowDeployModal(true);
            }}
            className="px-2.5 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-200 font-mono text-[11px] transition cursor-pointer"
          >
            ⚙️ Render URL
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
              🚀 Render API + Vercel Setup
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
                Render Backend URL
              </label>
              <input
                type="url"
                value={backendInput}
                onChange={(e) => setBackendInput(e.target.value)}
                placeholder="https://alixmd-7de8.onrender.com"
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
                Save Render URL
              </button>
            </div>
          </form>
        </div>
      </div>
    ) : null;

  if (viewMode === 'portal' || viewMode === 'commands') {
    return (
      <div className="min-h-screen flex flex-col bg-[#050811]">
        {renderDeploySetupBar()}
        {renderDeployModal()}
        <PairingPortal
          status={status}
          onOpenAdmin={() => setViewMode('admin')}
          isAdminAuthenticated={isAdminAuthenticated}
          activePage={viewMode === 'commands' ? 'commands' : 'home'}
          onNavigatePage={(page) => setViewMode(page === 'commands' ? 'commands' : 'portal')}
        />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gradient-to-b from-slate-950 via-slate-900 to-indigo-950 text-slate-100 flex flex-col selection:bg-cyan-500 selection:text-slate-950">
      {renderDeploySetupBar()}
      {renderDeployModal()}

      <Navbar
        status={status}
        onRefresh={async () => {
          setIsLoading(true);
          await fetchStatus();
          await checkAdminAuth();
          setIsLoading(false);
        }}
        isLoading={isLoading}
        isAdminAuthenticated={isAdminAuthenticated}
        onDownloadAllCommandsZip={handleGlobalDownloadCommandsZip}
        isDownloadingCommandsZip={isDownloadingCommandsZip}
      />

      <main className="flex-1 w-full max-w-6xl mx-auto px-4 sm:px-6 py-6 sm:py-10 flex flex-col justify-start">
        {isAdminAuthenticated && adminToken ? (
          <AdminDashboard
            token={adminToken}
            onLogout={handleAdminLogout}
            publicStatus={status}
            onBackToPublic={() => setViewMode('portal')}
          />
        ) : (
          <div className="my-auto">
            <AdminLogin
              onLoginSuccess={handleAdminLoginSuccess}
              isConfigured={isAdminConfigured}
              onBackToPublic={() => setViewMode('portal')}
              onDownloadAllCommandsZip={handleGlobalDownloadCommandsZip}
              isDownloadingCommandsZip={isDownloadingCommandsZip}
            />
          </div>
        )}
      </main>
    </div>
  );
}
