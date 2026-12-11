import React from 'react';
import { Wifi, RefreshCw, Shield } from 'lucide-react';
import { OWNER_PROFILE_IMAGE_URL } from '../utils/pairingPortal';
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
    <header className="sticky top-0 z-40 px-3 sm:px-6 pt-3">
      <div className="max-w-6xl mx-auto liquid-glass-box rounded-2xl px-4 sm:px-6 h-14 sm:h-16 flex items-center justify-between gap-2 sm:gap-3">
        {/* Brand identity */}
        <div className="flex items-center gap-3 group min-w-0">
          <div className="relative shrink-0">
            <img
              src={OWNER_PROFILE_IMAGE_URL}
              alt="AliXBot — by Ali Gillani"
              className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl object-cover border border-slate-200/80 shadow-sm block bg-white"
            />
            <span
              className={`absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full border-2 border-white ${
                isConnected
                  ? 'bg-[#1d755d] shadow-sm shadow-[#48b899]/60'
                  : 'bg-[#5b7fff] animate-pulse'
              }`}
            />
          </div>

          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h1 className="text-sm sm:text-lg font-black tracking-tight text-[#09090b] leading-tight whitespace-nowrap">
                ALI-MD BOT
              </h1>
              <span className="px-2 py-0.5 rounded-full text-[10px] font-mono font-extrabold glass-orb glass-orb-amber shrink-0">
                ADMIN 3D
              </span>
            </div>
            <p className="hidden sm:block text-[11px] font-medium text-[#52525b] leading-none truncate mt-0.5">
              Render Host &amp; Supervisor Engine
            </p>
          </div>
        </div>

        {/* Center / Admin Badge */}
        <div className="hidden lg:flex items-center space-x-2 px-3.5 py-1.5 rounded-xl clay-well text-xs text-[#18181b]">
          <Shield className="w-3.5 h-3.5 text-[#2b44b8]" />
          <span className="font-extrabold tracking-tight text-[#09090b]">Master Admin Console</span>
          {isAdminAuthenticated && (
            <span className="w-2 h-2 rounded-full bg-[#1d755d] ring-2 ring-white shrink-0" />
          )}
        </div>

        {/* Right Status Badge & Refresh */}
        <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
          <div
            className={`flex items-center gap-1.5 px-3 sm:px-3.5 py-1.5 rounded-full text-[11px] sm:text-xs font-extrabold whitespace-nowrap ${
              isConnected
                ? 'glass-orb glass-orb-green'
                : connectionState === 'pairing' || connectionState === 'connecting'
                ? 'glass-orb glass-orb-amber animate-pulse'
                : 'glass-orb glass-orb-blue'
            }`}
          >
            {isConnected ? (
              <>
                <Wifi className="w-3.5 h-3.5 text-white shrink-0" />
                <span className="sm:hidden">Online</span>
                <span className="hidden sm:inline">Online &amp; Active</span>
              </>
            ) : connectionState === 'pairing' ? (
              <>
                <span className="w-2 h-2 rounded-full bg-[#09090b] animate-pulse shrink-0" />
                <span>Pairing</span>
              </>
            ) : connectionState === 'connecting' ? (
              <>
                <span className="w-2 h-2 rounded-full bg-[#09090b] animate-pulse shrink-0" />
                <span>Connecting…</span>
              </>
            ) : (
              <>
                <span className="w-2 h-2 rounded-full bg-white animate-pulse shrink-0" />
                <span className="sm:hidden">Ready</span>
                <span className="hidden sm:inline">Standby / Ready</span>
              </>
            )}
          </div>

          {/* 3D Glossy Orb Refresh button */}
          <button
            onClick={onRefresh}
            disabled={isLoading}
            className="w-9 h-9 rounded-full glass-orb text-[#18181b] hover:text-[#2b44b8] disabled:opacity-50 cursor-pointer shrink-0"
            title="Refresh status"
            aria-label="Refresh status"
          >
            <RefreshCw className={`w-4 h-4 ${isLoading ? 'animate-spin text-[#2b44b8]' : ''}`} />
          </button>
        </div>
      </div>
    </header>
  );
};
