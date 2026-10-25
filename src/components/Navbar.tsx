import React from 'react';
import { Bot, Wifi, RefreshCw, Shield, Key } from 'lucide-react';
import type { BotStatus } from '../types';

interface NavbarProps {
  status: BotStatus | null;
  onRefresh: () => void;
  isLoading: boolean;
  isAdminAuthenticated?: boolean;
}

export const Navbar: React.FC<NavbarProps> = ({
  status,
  onRefresh,
  isLoading,
  isAdminAuthenticated = false,
}) => {
  const isConnected = status?.connected ?? false;
  const connectionState = status?.connectionState ?? 'idle';

  return (
    <header className="sticky top-0 z-50 backdrop-blur-xl bg-slate-950/90 border-b border-cyan-900/30 shadow-sm shadow-cyan-950/20">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
        {/* Brand identity */}
        <div className="flex items-center space-x-3 group">
          <div className="relative">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-tr from-cyan-600 to-blue-600 flex items-center justify-center shadow-lg shadow-cyan-500/20 border border-cyan-400/30 group-hover:border-cyan-400 transition-colors">
              <Bot className="w-5 h-5 text-white" />
            </div>
            <span
              className={`absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full border-2 border-slate-950 ${
                isConnected
                  ? 'bg-emerald-500 shadow-sm shadow-emerald-500/50'
                  : 'bg-cyan-400 animate-pulse'
              }`}
            />
          </div>

          <div>
            <div className="flex items-center space-x-2">
              <h1 className="text-base sm:text-lg font-extrabold tracking-tight cyan-gradient-text leading-tight">
                ALI-MD BOT
              </h1>
              <span className="px-1.5 py-0.2 rounded text-[10px] font-mono font-bold bg-cyan-950/80 border border-cyan-500/30 text-cyan-300">
                ADMIN
              </span>
            </div>
            <p className="text-[11px] text-slate-400 leading-none">
              Render Host &amp; Supervisor Engine
            </p>
          </div>
        </div>

        {/* Center / Admin Badge */}
        <div className="hidden sm:flex items-center space-x-2 px-3 py-1 rounded-xl bg-slate-900/80 border border-slate-800 text-xs text-slate-300">
          <Shield className="w-3.5 h-3.5 text-cyan-400" />
          <span className="font-semibold">Master Admin Console</span>
          {isAdminAuthenticated && (
            <span className="w-2 h-2 rounded-full bg-emerald-400 ring-2 ring-slate-950 shrink-0" />
          )}
        </div>

        {/* Right Status Badge & Refresh */}
        <div className="flex items-center space-x-2 sm:space-x-3">
          <div
            className={`flex items-center space-x-1.5 px-3 py-1.5 rounded-full text-xs font-semibold border ${
              isConnected
                ? 'bg-emerald-950/50 border-emerald-500/40 text-emerald-400'
                : connectionState === 'pairing' || connectionState === 'connecting'
                ? 'bg-amber-950/50 border-amber-500/40 text-amber-300 animate-pulse'
                : 'bg-slate-900/90 border-cyan-500/30 text-cyan-300'
            }`}
          >
            {isConnected ? (
              <>
                <Wifi className="w-3.5 h-3.5 text-emerald-400" />
                <span>Online &amp; Active</span>
              </>
            ) : connectionState === 'pairing' ? (
              <>
                <span className="w-2 h-2 rounded-full bg-amber-400 animate-pulse" />
                <span>Pairing</span>
              </>
            ) : connectionState === 'connecting' ? (
              <>
                <span className="w-2 h-2 rounded-full bg-amber-400 animate-pulse" />
                <span>Connecting...</span>
              </>
            ) : (
              <>
                <span className="w-2 h-2 rounded-full bg-cyan-400 animate-pulse" />
                <span>Standby / Ready</span>
              </>
            )}
          </div>

          {/* Refresh button */}
          <button
            onClick={onRefresh}
            disabled={isLoading}
            className="p-2 rounded-xl bg-slate-900 border border-slate-800 hover:border-cyan-500 text-slate-300 hover:text-cyan-400 transition-colors disabled:opacity-50 cursor-pointer shadow-sm"
            title="Refresh status"
            aria-label="Refresh status"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>
    </header>
  );
};
