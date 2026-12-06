import React from 'react';

interface Pairing2DSceneProps {
  activeMode: 'pair' | 'qr';
  isBusy: boolean;
  isConnected: boolean;
  hasActiveCode: boolean;
}

/**
 * Interactive 2D vector animation showing the live encrypted pairing bridge
 * between the user's smartphone and the MR ALI MD 49-node bot core.
 */
export const Pairing2DScene: React.FC<Pairing2DSceneProps> = ({
  activeMode,
  isBusy,
  isConnected,
  hasActiveCode,
}) => {
  const statusLabel = isBusy
    ? 'Encrypting Handshake…'
    : hasActiveCode
    ? 'Code Ready · Enter on Phone'
    : isConnected
    ? 'Live Bridge Active'
    : activeMode === 'qr'
    ? 'QR Optical Sync Ready'
    : '8-Digit Handshake Ready';

  return (
    <div
      id="pairing-2d-stage"
      className="relative overflow-hidden rounded-2xl border border-blue-200/75 bg-gradient-to-br from-[#eff5ff] via-[#ffffff] to-[#eef2ff] p-3 sm:p-4 select-none"
      aria-label="Animated 2D WhatsApp pairing diagram"
    >
      {/* Subtle 2D dot-grid backdrop */}
      <div
        className="absolute inset-0 opacity-45 pointer-events-none"
        style={{
          backgroundImage: 'radial-gradient(rgba(37, 99, 235, 0.22) 1px, transparent 1px)',
          backgroundSize: '16px 16px',
        }}
        aria-hidden="true"
      />

      {/* Top mini status ribbon inside the 2D stage */}
      <div className="relative z-10 flex items-center justify-between gap-2 mb-1.5 min-w-0">
        <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-blue-800 min-w-0">
          <span
            className={`h-2 w-2 rounded-full shrink-0 ${
              isBusy
                ? 'bg-amber-500 animate-ping'
                : isConnected || hasActiveCode
                ? 'bg-emerald-500'
                : 'bg-blue-600'
            }`}
          />
          <span className="truncate">{statusLabel}</span>
        </span>
        <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-indigo-600 bg-white/90 border border-indigo-100 rounded-md px-2 py-0.5 whitespace-nowrap shrink-0">
          {activeMode === 'qr' ? 'QR STREAM' : 'PAIR BRIDGE'}
        </span>
      </div>

      {/* Main 2D Vector Animation Canvas */}
      <svg
        viewBox="0 0 460 148"
        className="relative z-10 w-full h-auto block"
        role="img"
        aria-label="2D animated illustration of smartphone connecting to MR ALI MD cloud bot server"
      >
        <defs>
          <linearGradient id="aliCobaltGrad" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#1d4ed8" />
            <stop offset="100%" stopColor="#4f46e5" />
          </linearGradient>
          <linearGradient id="aliNavyGrad" x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="#172554" />
            <stop offset="100%" stopColor="#0b132b" />
          </linearGradient>
          <linearGradient id="aliGoldGrad" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#fbbf24" />
            <stop offset="100%" stopColor="#d97706" />
          </linearGradient>
          <linearGradient id="aliGreenGrad" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#10b981" />
            <stop offset="100%" stopColor="#059669" />
          </linearGradient>
        </defs>

        {/* Decorative floating 2D clouds / geometric shapes */}
        <g className="anim-2d-drift-slow" opacity="0.6">
          <circle cx="152" cy="24" r="5" fill="#93c5fd" />
          <rect x="298" y="18" width="9" height="9" rx="2.5" fill="#fcd34d" transform="rotate(24 302 22)" />
          <circle cx="230" cy="132" r="4" fill="#a5b4fc" />
        </g>

        {/* Ground soft 2D shadows */}
        <ellipse cx="78" cy="134" rx="34" ry="5" fill="#cbd5e1" opacity="0.65" />
        <ellipse cx="230" cy="132" rx="26" ry="4" fill="#bfdbfe" opacity="0.7" />
        <ellipse cx="382" cy="134" rx="38" ry="5" fill="#cbd5e1" opacity="0.65" />

        {/* === ANIMATED 2D SIGNAL BRIDGE LINES === */}
        {/* Top curved transfer track */}
        <path
          d="M 118 66 Q 174 36 206 66"
          fill="none"
          stroke="#bfdbfe"
          strokeWidth="3"
          strokeLinecap="round"
        />
        <path
          d="M 118 66 Q 174 36 206 66"
          fill="none"
          stroke={isBusy ? '#f59e0b' : '#2563eb'}
          strokeWidth="3"
          strokeLinecap="round"
          strokeDasharray="8 10"
          className={isBusy ? 'anim-2d-dash-fast' : 'anim-2d-dash'}
        />

        {/* Bottom curved return track */}
        <path
          d="M 254 84 Q 300 112 340 84"
          fill="none"
          stroke="#c7d2fe"
          strokeWidth="3"
          strokeLinecap="round"
        />
        <path
          d="M 254 84 Q 300 112 340 84"
          fill="none"
          stroke={isConnected || hasActiveCode ? '#10b981' : '#4f46e5'}
          strokeWidth="3"
          strokeLinecap="round"
          strokeDasharray="8 10"
          className={isBusy ? 'anim-2d-dash-fast-rev' : 'anim-2d-dash-rev'}
        />

        {/* Straight center energy conduit */}
        <line
          x1="120"
          y1="76"
          x2="340"
          y2="76"
          stroke="#dbeafe"
          strokeWidth="2.5"
          strokeDasharray="4 6"
        />
        <circle cx="155" cy="76" r="4" fill="#2563eb" className="anim-2d-packet-1" />
        <circle cx="295" cy="76" r="4" fill="#10b981" className="anim-2d-packet-2" />

        {/* === LEFT: 2D ANIMATED SMARTPHONE === */}
        <g className="anim-2d-float-phone">
          {/* Phone outer body */}
          <rect
            x="44"
            y="22"
            width="68"
            height="104"
            rx="14"
            fill="url(#aliNavyGrad)"
            stroke="#1e3a8a"
            strokeWidth="2"
          />
          {/* Screen */}
          <rect x="50" y="32" width="56" height="82" rx="8" fill="#ffffff" />
          {/* Speaker notch */}
          <rect x="69" y="26" width="18" height="3" rx="1.5" fill="#475569" />

          {/* Screen top header bar */}
          <rect x="50" y="32" width="56" height="16" rx="6" fill="url(#aliCobaltGrad)" />
          <circle cx="59" cy="40" r="3.2" fill="#34d399" />
          <rect x="66" y="38.5" width="28" height="3" rx="1.5" fill="#dbeafe" />

          {activeMode === 'qr' ? (
            /* 2D Mini QR Viewfinder on Phone Screen */
            <g>
              <rect x="61" y="55" width="34" height="34" rx="5" fill="#f1f5f9" stroke="#cbd5e1" strokeWidth="1.2" />
              <rect x="66" y="60" width="8" height="8" rx="1.5" fill="#1e293b" />
              <rect x="82" y="60" width="8" height="8" rx="1.5" fill="#1e293b" />
              <rect x="66" y="76" width="8" height="8" rx="1.5" fill="#1e293b" />
              <rect x="78" y="74" width="5" height="5" rx="1" fill="#2563eb" />
              <rect x="85" y="80" width="5" height="4" rx="1" fill="#1e293b" />
              {/* Sweeping 2D emerald laser scan line */}
              <line
                x1="62"
                y1="62"
                x2="94"
                y2="62"
                stroke="#10b981"
                strokeWidth="2.2"
                strokeLinecap="round"
                className="anim-2d-scan-mini"
              />
              <rect x="62" y="96" width="32" height="8" rx="4" fill="#dbeafe" />
            </g>
          ) : (
            /* 2D 8-Digit Code Cards on Phone Screen */
            <g>
              <rect x="56" y="55" width="44" height="14" rx="4" fill="#eff6ff" stroke="#93c5fd" strokeWidth="1" />
              <rect x="61" y="60" width="14" height="4" rx="2" fill="#1d4ed8" />
              <rect x="80" y="60" width="14" height="4" rx="2" fill="#4f46e5" />
              <rect x="56" y="75" width="34" height="7" rx="3.5" fill="#e2e8f0" />
              <rect x="56" y="86" width="44" height="7" rx="3.5" fill="#dcfce7" />
              <rect x="62" y="98" width="32" height="9" rx="4.5" fill="url(#aliGreenGrad)" />
            </g>
          )}

          {/* Floating 2D WhatsApp-style Notification Bubble popping above phone */}
          <g className="anim-2d-pop-bubble">
            <rect x="96" y="12" width="32" height="22" rx="8" fill="url(#aliGreenGrad)" />
            <path d="M 103 33 L 100 39 L 110 34 Z" fill="#059669" />
            <path
              d="M 106 23 L 110 27 L 119 18"
              fill="none"
              stroke="#ffffff"
              strokeWidth="2.4"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </g>
        </g>

        {/* === CENTER: 2D ENCRYPTED SHIELD CORE === */}
        <g className="anim-2d-pulse-core">
          {/* Outer rotating dashed orbit ring */}
          <circle
            cx="230"
            cy="74"
            r="34"
            fill="none"
            stroke="#93c5fd"
            strokeWidth="1.6"
            strokeDasharray="5 6"
            className="anim-2d-spin-slow"
            style={{ transformOrigin: '230px 74px' }}
          />
          {/* Solid badge circle */}
          <circle cx="230" cy="74" r="24" fill="#ffffff" stroke="#2563eb" strokeWidth="2.5" />
          {/* 2D Shield Icon inside */}
          <path
            d="M 230 58 L 243 63 V 73 C 243 81.5 237.4 87.6 230 90.5 C 222.6 87.6 217 81.5 217 73 V 63 Z"
            fill={isConnected || hasActiveCode ? 'url(#aliGreenGrad)' : 'url(#aliCobaltGrad)'}
          />
          {/* Lightning bolt / Check inside shield */}
          {isConnected || hasActiveCode ? (
            <path
              d="M 224.5 74 L 228.5 78 L 236 69.5"
              fill="none"
              stroke="#ffffff"
              strokeWidth="2.6"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          ) : (
            <path
              d="M 231.5 64 L 224.5 74.5 H 230 L 228.5 83 L 235.5 72.5 H 230 Z"
              fill="#fef08a"
            />
          )}
          {/* Gold crown spark at top of center orb */}
          <circle cx="250" cy="54" r="5" fill="url(#aliGoldGrad)" />
        </g>

        {/* === RIGHT: 2D ANIMATED BOT SERVER NODE === */}
        <g className="anim-2d-float-bot">
          {/* Antenna */}
          <line x1="382" y1="16" x2="382" y2="28" stroke="#1d4ed8" strokeWidth="3" strokeLinecap="round" />
          <circle cx="382" cy="14" r="4.5" fill="url(#aliGoldGrad)" className="anim-2d-blink-fast" />

          {/* Main 2D Bot / Server Chassis */}
          <rect
            x="342"
            y="28"
            width="80"
            height="94"
            rx="16"
            fill="url(#aliNavyGrad)"
            stroke="#3b82f6"
            strokeWidth="2"
          />

          {/* Friendly 2D Bot Face Visor */}
          <rect x="352" y="38" width="60" height="32" rx="9" fill="#0f172a" stroke="#38bdf8" strokeWidth="1.5" />
          {/* Animated blinking 2D bot eyes */}
          <g className="anim-2d-bot-eyes" style={{ transformOrigin: '382px 54px' }}>
            <rect x="364" y="49" width="10" height="10" rx="5" fill="#38bdf8" />
            <rect x="390" y="49" width="10" height="10" rx="5" fill="#38bdf8" />
          </g>
          {/* Cute tiny happy LED smile */}
          <path
            d="M 377 62 Q 382 66 387 62"
            fill="none"
            stroke="#34d399"
            strokeWidth="2"
            strokeLinecap="round"
          />

          {/* Server Rack Telemetry Bars */}
          <rect x="352" y="78" width="60" height="14" rx="4" fill="#1e293b" />
          <circle cx="360" cy="85" r="2.8" fill="#34d399" className="anim-2d-blink-1" />
          <circle cx="369" cy="85" r="2.8" fill="#60a5fa" className="anim-2d-blink-2" />
          <rect x="378" y="83" width="26" height="4" rx="2" fill="#334155" />

          <rect x="352" y="98" width="60" height="14" rx="4" fill="#1e293b" />
          <circle cx="360" cy="105" r="2.8" fill="#fbbf24" className="anim-2d-blink-2" />
          <rect x="369" y="103" width="35" height="4" rx="2" fill="#3b82f6" opacity="0.7" />

          {/* Floating 2D "LIVE" Node Badge */}
          <g className="anim-2d-pop-badge">
            <rect x="404" y="16" width="38" height="20" rx="7" fill="url(#aliCobaltGrad)" />
            <text
              x="423"
              y="29.5"
              textAnchor="middle"
              fill="#ffffff"
              fontSize="9.5"
              fontWeight="800"
              fontFamily="ui-monospace, monospace"
            >
              LIVE
            </text>
          </g>
        </g>
      </svg>
    </div>
  );
};
