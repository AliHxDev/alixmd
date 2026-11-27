import React, { useState, useEffect, useCallback } from 'react';
import { Navbar } from './components/Navbar';
import { PairingPortal } from './components/PairingPortal';
import { AdminLogin } from './components/admin/AdminLogin';
import { AdminDashboard } from './components/admin/AdminDashboard';
import type { BotStatus } from './types';

const ADMIN_TOKEN_KEY = 'ali_md_admin_token';

export default function App() {
  const [status, setStatus] = useState<BotStatus | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [viewMode, setViewMode] = useState<'portal' | 'admin'>('portal');

  // Admin Auth State
  const [adminToken, setAdminToken] = useState<string | null>(() => {
    return typeof window !== 'undefined' ? localStorage.getItem(ADMIN_TOKEN_KEY) : null;
  });
  const [isAdminConfigured, setIsAdminConfigured] = useState(true);
  const [isAdminAuthenticated, setIsAdminAuthenticated] = useState(false);

  // Check Admin Auth Status with Server
  const checkAdminAuth = useCallback(async (tokenToCheck?: string | null) => {
    const token = tokenToCheck !== undefined ? tokenToCheck : adminToken;
    try {
      const headers: Record<string, string> = { Accept: 'application/json' };
      if (token) {
        headers['Authorization'] = `Bearer ${token}`;
      }
      const res = await fetch('/api/admin/auth-status', { headers });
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
      console.warn('[ALI-MD BOT] Could not verify admin status:', err);
    }
  }, [adminToken]);

  // Fetch live connection status
  const fetchStatus = useCallback(async (signal?: AbortSignal) => {
    try {
      const res = await fetch('/api/status', {
        signal,
        headers: { Accept: 'application/json' },
      });
      if (!res.ok) {
        console.warn(`[ALI-MD BOT] Status check responded with HTTP ${res.status}`);
        return;
      }
      const json = await res.json();
      if (json.success && json.data) {
        setStatus(json.data);
      }
    } catch (err: any) {
      if (err?.name === 'AbortError') return;
      console.warn('[ALI-MD BOT] Polling retry notice:', err?.message || err);
    }
  }, []);

  // Poll status periodically (every 4 seconds)
  useEffect(() => {
    const controller = new AbortController();
    fetchStatus(controller.signal);
    checkAdminAuth();

    const interval = setInterval(() => {
      fetchStatus(controller.signal);
    }, 4000);

    return () => {
      controller.abort();
      clearInterval(interval);
    };
  }, [fetchStatus, checkAdminAuth]);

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

  if (viewMode === 'portal') {
    return (
      <PairingPortal
        status={status}
        onOpenAdmin={() => setViewMode('admin')}
        isAdminAuthenticated={isAdminAuthenticated}
      />
    );
  }

  return (
    <div className="min-h-screen bg-gradient-to-b from-slate-950 via-slate-900 to-indigo-950 text-slate-100 flex flex-col selection:bg-cyan-500 selection:text-slate-950">
      {/* Global Header */}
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
      />

      {/* Main Content Area: Admin Control Panel */}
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
            />
          </div>
        )}
      </main>

      {/* Minimal Footer */}
      <footer className="border-t border-slate-900 bg-slate-950/90 py-4 text-center text-[11px] text-slate-500 flex flex-col sm:flex-row items-center justify-center gap-2 sm:gap-6">
        <p>ALI-MD BOT • Official Admin Control Panel (Render Host)</p>
        <span className="hidden sm:inline text-slate-700">•</span>
        <button
          type="button"
          onClick={() => setViewMode('portal')}
          className="text-emerald-400 hover:text-emerald-300 underline underline-offset-4 transition-colors cursor-pointer"
        >
          Return to Pairing Control Center
        </button>
      </footer>
    </div>
  );
}

