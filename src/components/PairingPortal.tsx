import React, { useState, useEffect, useRef, useCallback } from 'react';
import QRCode from 'qrcode';
import {
  CLUSTER_NODE_COUNT,
  PORTAL_COMMAND_SHORTCUTS,
  buildClusterNodes,
  computeClusterMetrics,
  filterPortalCommands,
  formatPortalPairingCode,
  type ClusterNodeInfo,
} from '../utils/pairingPortal';
import type { BotStatus } from '../types';

interface PairingPortalProps {
  status: BotStatus | null;
  onOpenAdmin: () => void;
  isAdminAuthenticated: boolean;
}

interface ActivityEntry {
  id: string;
  time: string;
  message: string;
  type: 'info' | 'success' | 'warn' | 'error';
}

interface DeviceTelemetry {
  os: string;
  browser: string;
  screen: string;
  cores: string;
  ram: string;
  network: string;
  apiStatus: string;
  batteryPct: string;
  batterySub: string;
}

export const PairingPortal: React.FC<PairingPortalProps> = ({
  status,
  onOpenAdmin,
  isAdminAuthenticated,
}) => {
  // Pairing mode tab ('pair' | 'qr')
  const [activeMode, setActiveMode] = useState<'pair' | 'qr'>('pair');

  // 8-digit pairing state
  const [phoneInput, setPhoneInput] = useState('');
  const [isRequestingCode, setIsRequestingCode] = useState(false);
  const [showPairResult, setShowPairResult] = useState(false);
  const [pairCode, setPairCode] = useState('');
  const [pairDisplay, setPairDisplay] = useState('— — — —');
  const [pairTimerLabel, setPairTimerLabel] = useState('Waiting for API');
  const [pairStatusNote, setPairStatusNote] = useState(
    'Your real pairing code will appear here after the backend responds.'
  );

  // Live QR state
  const [isRequestingQr, setIsRequestingQr] = useState(false);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [qrStatusNote, setQrStatusNote] = useState(
    'Open WhatsApp → Linked devices → Link a device → Scan QR.'
  );

  // 49-Node cluster state
  const [nodes, setNodes] = useState<ClusterNodeInfo[]>(() =>
    buildClusterNodes({ baseLatencyMs: 36, activePairedCount: 1 })
  );
  const [selectedNodeId, setSelectedNodeId] = useState<string>('auto');
  const [clusterConnected, setClusterConnected] = useState<boolean>(true);
  const [isPingingCluster, setIsPingingCluster] = useState<boolean>(false);
  const [overridePairedCount, setOverridePairedCount] = useState<number | undefined>(undefined);

  // Command shortcuts filter
  const [selectedCategory, setSelectedCategory] = useState<string>('All');

  // Activity timeline feed
  const [activityFeed, setActivityFeed] = useState<ActivityEntry[]>([]);

  // Device telemetry
  const [deviceInfo, setDeviceInfo] = useState<DeviceTelemetry>({
    os: 'Detecting…',
    browser: 'Detecting…',
    screen: '—',
    cores: 'Unavailable',
    ram: 'Unavailable',
    network: 'Unavailable',
    apiStatus: 'Checking supported APIs…',
    batteryPct: '—',
    batterySub: 'Device API availability',
  });

  // Toast notification
  const [toast, setToast] = useState<{
    message: string;
    type: 'success' | 'warn' | 'error';
  } | null>(null);

  const pairCountdownRef = useRef<any>(null);
  const toastTimerRef = useRef<any>(null);
  const feedContainerRef = useRef<HTMLDivElement | null>(null);
  const phoneInputRef = useRef<HTMLInputElement | null>(null);

  const logActivity = useCallback(
    (message: string, type: 'info' | 'success' | 'warn' | 'error' = 'info') => {
      const time = new Date().toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      });
      setActivityFeed((prev) => {
        const next = [
          ...prev,
          {
            id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
            time,
            message,
            type,
          },
        ];
        return next.slice(-40);
      });
    },
    []
  );

  useEffect(() => {
    if (feedContainerRef.current) {
      feedContainerRef.current.scrollTop = feedContainerRef.current.scrollHeight;
    }
  }, [activityFeed]);

  const showToast = useCallback(
    (message: string, type: 'success' | 'warn' | 'error' = 'success') => {
      setToast({ message, type });
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      toastTimerRef.current = setTimeout(() => {
        setToast(null);
      }, 2800);
    },
    []
  );

  const copyText = useCallback(
    async (text: string, successMessage?: string) => {
      try {
        if (navigator.clipboard && window.isSecureContext) {
          await navigator.clipboard.writeText(text);
        } else {
          const area = document.createElement('textarea');
          area.value = text;
          area.style.position = 'fixed';
          area.style.opacity = '0';
          document.body.appendChild(area);
          area.select();
          const ok = document.execCommand('copy');
          area.remove();
          if (!ok) throw new Error('Clipboard unavailable');
        }
        showToast(successMessage || 'Copied to clipboard', 'success');
        return true;
      } catch {
        showToast('Copy failed. Please copy manually.', 'error');
        return false;
      }
    },
    [showToast]
  );

  // Detect local browser device telemetry
  useEffect(() => {
    const ua = navigator.userAgent || '';
    let os = 'Unknown OS';
    if (/Windows/i.test(ua)) os = 'Windows';
    else if (/Android/i.test(ua)) os = 'Android';
    else if (/iPhone|iPad|iPod/i.test(ua)) os = 'iOS';
    else if (/Mac OS X|Macintosh/i.test(ua)) os = 'macOS';
    else if (/Linux/i.test(ua)) os = 'Linux';

    let browser = 'Browser';
    if (/Edg\//i.test(ua)) browser = 'Microsoft Edge';
    else if (/Firefox\//i.test(ua)) browser = 'Firefox';
    else if (/Chrome\//i.test(ua)) browser = 'Chrome';
    else if (/Safari\//i.test(ua)) browser = 'Safari';

    const screenRes =
      typeof window !== 'undefined' && window.screen
        ? `${window.screen.width} × ${window.screen.height}`
        : '1440 × 900';
    const cores = navigator.hardwareConcurrency
      ? `${navigator.hardwareConcurrency} threads`
      : 'Unavailable';
    const navAny = navigator as any;
    const ram = navAny.deviceMemory ? `~${navAny.deviceMemory} GB` : 'Unavailable';
    const conn = navAny.connection || navAny.mozConnection || navAny.webkitConnection;
    const network = conn ? conn.effectiveType || conn.type || 'Available' : 'Broadband / LAN';

    const supported = [
      typeof navAny.getBattery === 'function' ? 'Battery' : null,
      navigator.hardwareConcurrency ? 'CPU' : null,
      navAny.deviceMemory ? 'Memory' : null,
    ].filter(Boolean);

    const apiStatus = supported.length
      ? `${supported.join(', ')} API${supported.length > 1 ? 's' : ''} available in this browser`
      : 'Limited device APIs in this browser';

    setDeviceInfo((prev) => ({
      ...prev,
      os,
      browser,
      screen: screenRes,
      cores,
      ram,
      network,
      apiStatus,
    }));

    if (typeof navAny.getBattery === 'function') {
      navAny
        .getBattery()
        .then((battery: any) => {
          const updateBattery = () => {
            const pct = Math.round((battery.level ?? 1) * 100);
            setDeviceInfo((prev) => ({
              ...prev,
              batteryPct: `${pct}%`,
              batterySub: battery.charging ? 'Charging' : 'On battery',
            }));
          };
          updateBattery();
          battery.addEventListener?.('levelchange', updateBattery);
          battery.addEventListener?.('chargingchange', updateBattery);
        })
        .catch(() => {
          setDeviceInfo((prev) => ({
            ...prev,
            batteryPct: 'N/A',
            batterySub: 'Permission unavailable',
          }));
        });
    } else {
      setDeviceInfo((prev) => ({
        ...prev,
        batteryPct: 'N/A',
        batterySub: 'Not supported',
      }));
    }
  }, []);

  // Load 49-node cluster status from backend
  const loadClusterStatus = useCallback(
    async (silent = false) => {
      try {
        const res = await fetch('/api/cluster/status', {
          headers: { Accept: 'application/json' },
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        if (Array.isArray(data.nodes) && data.nodes.length > 0) {
          setNodes(data.nodes);
        }
        if (typeof data.totalPaired === 'number') {
          setOverridePairedCount(data.totalPaired);
        }
        if (data.selectedNodeId) {
          setSelectedNodeId(String(data.selectedNodeId));
        }
        setClusterConnected(true);
        if (!silent) {
          logActivity('Cluster telemetry refreshed from backend.', 'success');
        }
      } catch (err: any) {
        setClusterConnected(false);
        if (!silent) {
          logActivity(`Cluster status unavailable: ${err.message}`, 'warn');
        }
      }
    },
    [logActivity]
  );

  useEffect(() => {
    logActivity('Pairing Control Center initialized.', 'info');
    logActivity('Backend API connected. Loading 49-node cluster telemetry…', 'info');
    loadClusterStatus(false);

    return () => {
      if (pairCountdownRef.current) clearInterval(pairCountdownRef.current);
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, [loadClusterStatus, logActivity]);

  // Handle 8-digit pairing code request
  const handleRequestPairingCode = async () => {
    const cleanPhone = phoneInput.replace(/\D/g, '');
    if (cleanPhone.length < 8 || cleanPhone.length > 15) {
      showToast('Enter a valid number with country code.', 'warn');
      phoneInputRef.current?.focus();
      return;
    }

    setIsRequestingCode(true);
    setShowPairResult(true);
    setPairCode('');
    setPairDisplay('···· ····');
    setPairStatusNote('Waiting for a response from your bot server…');
    setPairTimerLabel('Connecting');

    try {
      const res = await fetch('/api/pair/code', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({ phone: cleanPhone }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.success === false) {
        throw new Error(data.message || data.error || `Server error (${res.status})`);
      }

      const rawCode = String(data.code || data.data?.pairingCode || '')
        .replace(/[^a-z0-9]/gi, '')
        .toUpperCase();

      if (rawCode.length !== 8) {
        throw new Error('The server did not return a valid 8-character pairing code.');
      }

      setPairCode(rawCode);
      setPairDisplay(formatPortalPairingCode(rawCode));
      setPairStatusNote(
        'On your phone: WhatsApp → Linked devices → Link a device → Link with phone number instead.'
      );

      let seconds = Math.max(1, Math.min(600, Number(data.expiresIn) || 120));
      if (pairCountdownRef.current) clearInterval(pairCountdownRef.current);

      const tick = () => {
        if (seconds > 0) {
          setPairTimerLabel(`Expires in ${seconds}s`);
          seconds -= 1;
        } else {
          setPairTimerLabel('Expired');
          setPairCode('');
          if (pairCountdownRef.current) clearInterval(pairCountdownRef.current);
        }
      };
      tick();
      pairCountdownRef.current = setInterval(tick, 1000);

      logActivity(`Pairing code [${formatPortalPairingCode(rawCode)}] generated for +${cleanPhone}.`, 'success');
      showToast('Pairing code received', 'success');
    } catch (err: any) {
      setPairDisplay('— — — —');
      setPairTimerLabel('Request failed');
      setPairStatusNote(err.message || 'Unable to create a pairing session.');
      logActivity(`Pairing request failed: ${err.message}`, 'error');
      showToast(err.message || 'Pairing request failed', 'error');
    } finally {
      setIsRequestingCode(false);
    }
  };

  // Handle Live QR session generation
  const handleCreateQrSession = async () => {
    setIsRequestingQr(true);
    setQrStatusNote('Requesting a fresh session from your bot server…');

    try {
      const res = await fetch('/api/pair/qr', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({}),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.success === false) {
        throw new Error(data.message || data.error || `Server error (${res.status})`);
      }

      const qrPayload = data.qr || data.data?.qr;
      if (!qrPayload || typeof qrPayload !== 'string') {
        throw new Error('The server did not return a valid QR payload.');
      }

      const dataUrl = await QRCode.toDataURL(qrPayload, {
        width: 196,
        margin: 1,
        color: {
          dark: '#07111c',
          light: '#ffffff',
        },
        errorCorrectionLevel: 'M',
      });

      setQrDataUrl(dataUrl);
      const expiry = Number(data.expiresIn) > 0 ? ` QR session expires in ${Number(data.expiresIn)} seconds.` : '';
      setQrStatusNote(`Scan in WhatsApp → Linked devices → Link a device.${expiry}`);
      logActivity('A live QR session was returned by the bot backend.', 'success');
      showToast('Live QR session created', 'success');
    } catch (err: any) {
      setQrStatusNote(err.message || 'Unable to create a QR session.');
      logActivity(`QR session failed: ${err.message}`, 'error');
      showToast(err.message || 'QR request failed', 'error');
    } finally {
      setIsRequestingQr(false);
    }
  };

  // Select manual cluster node routing
  const handleSelectNode = async (node: ClusterNodeInfo) => {
    if (node.online !== true) return;
    try {
      const res = await fetch('/api/cluster/route', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'manual', nodeId: String(node.id) }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.message || 'Routing update failed');

      setSelectedNodeId(String(node.id));
      logActivity(`Manual routing set to ${node.name} (${node.host}).`, 'success');
      showToast(`Routing set to ${node.name}`, 'success');
    } catch (err: any) {
      logActivity(`Unable to change route: ${err.message}`, 'error');
      showToast(err.message || 'Routing update failed', 'error');
    }
  };

  // Smart auto cluster routing
  const handleSmartAutoRoute = async () => {
    try {
      const res = await fetch('/api/cluster/route', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'auto' }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.message || 'Routing update failed');

      setSelectedNodeId('auto');
      logActivity('Smart automatic routing enabled.', 'success');
      showToast('Smart auto routing enabled', 'success');
    } catch (err: any) {
      logActivity(`Auto routing failed: ${err.message}`, 'error');
      showToast(err.message || 'Routing update failed', 'error');
    }
  };

  // Refresh cluster ping
  const handlePingCluster = async () => {
    setIsPingingCluster(true);
    try {
      const res = await fetch('/api/cluster/ping', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.message || 'Cluster refresh failed');

      if (Array.isArray(data.nodes)) {
        setNodes(data.nodes);
      }
      if (typeof data.totalPaired === 'number') {
        setOverridePairedCount(data.totalPaired);
      }
      setClusterConnected(true);
      logActivity('Cluster ping completed by backend.', 'success');
      showToast('Cluster status updated', 'success');
    } catch (err: any) {
      logActivity(`Cluster refresh failed: ${err.message}`, 'error');
      showToast(err.message || 'Cluster refresh failed', 'error');
    } finally {
      setIsPingingCluster(false);
    }
  };

  const clusterMetrics = computeClusterMetrics(nodes, overridePairedCount);
  const filteredCommands = filterPortalCommands(PORTAL_COMMAND_SHORTCUTS, selectedCategory);
  const isBotConnected = status?.connected ?? false;
  const linkedPhone = status?.phoneNumber || (status?.userJid ? status.userJid.split('@')[0] : null);

  return (
    <div className="min-h-screen portal-bg text-[#e7edf5] relative overflow-x-hidden selection:bg-emerald-400/25 selection:text-emerald-100">
      {/* Subtle fixed background grid & ambient glows */}
      <div className="fixed inset-0 portal-grid-overlay opacity-25 pointer-events-none -z-10" aria-hidden="true" />
      <div className="fixed inset-0 pointer-events-none overflow-hidden -z-10" aria-hidden="true">
        <div className="absolute w-72 h-72 -left-40 top-[28%] rounded-full bg-emerald-500/10 blur-3xl" />
        <div className="absolute w-80 h-80 -right-48 top-[58%] rounded-full bg-cyan-500/10 blur-3xl" />
      </div>

      <div className="mx-auto max-w-[1440px] px-4 py-5 sm:px-6 lg:px-8 lg:py-7 space-y-5 sm:space-y-6">
        {/* Top Navigation Bar (Strict 3-Zone Contract) */}
        <header className="portal-glass rounded-2xl px-4 py-3.5 sm:px-6 flex items-center justify-between gap-8">
          {/* Zone 1: Brand Title */}
          <a
            href="#top"
            className="flex items-center gap-3 min-w-0 whitespace-nowrap shrink-0"
            aria-label="ALI-MD BOT Pairing Control Center"
          >
            <div className="portal-brand-mark h-10 w-10 rounded-[13px] flex items-center justify-center text-sm font-black text-[#052018] shrink-0">
              AM
            </div>
            <span className="text-base sm:text-lg font-extrabold tracking-tight text-white">
              ALI-MD <span className="text-emerald-300">BOT</span>
            </span>
          </a>

          {/* Zone 2: Concise Navigation Links */}
          <nav
            className="hidden md:flex items-center gap-6 text-xs font-semibold text-slate-400"
            aria-label="Main navigation"
          >
            <a
              href="#pairing"
              className="hover:text-white transition-colors whitespace-nowrap shrink-0"
            >
              Pairing
            </a>
            <a
              href="#cluster"
              className="hover:text-white transition-colors whitespace-nowrap shrink-0"
            >
              Cluster
            </a>
            <a
              href="#commands"
              className="hover:text-white transition-colors whitespace-nowrap shrink-0"
            >
              Commands
            </a>
            <a
              href="#telemetry"
              className="hover:text-white transition-colors whitespace-nowrap shrink-0"
            >
              Telemetry
            </a>
          </nav>

          {/* Zone 3: 1 Primary Action (Owner Admin Portal Switch) */}
          <div className="flex items-center shrink-0">
            <button
              type="button"
              onClick={onOpenAdmin}
              className="portal-btn-ghost rounded-xl px-3.5 py-2 text-xs font-bold inline-flex items-center gap-2 cursor-pointer whitespace-nowrap shrink-0"
            >
              <svg
                className="w-4 h-4 text-emerald-300"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
              >
                <path d="M12 3 4.5 6v5.5c0 4.6 3.2 7.8 7.5 9.5 4.3-1.7 7.5-4.9 7.5-9.5V6L12 3Z" />
                <path d="m9 12 2 2 4-4" />
              </svg>
              <span>{isAdminAuthenticated ? 'Admin Dashboard' : 'Admin Portal'}</span>
            </button>
          </div>
        </header>

        {/* Main Workspace */}
        <main id="top" className="space-y-5 sm:space-y-6">
          {/* Hero / Pairing Workspace */}
          <section
            id="pairing"
            className="portal-glass rounded-[22px] relative overflow-hidden p-5 sm:p-7 lg:p-8"
          >
            <div className="portal-scan-line" />
            <div className="relative grid grid-cols-1 xl:grid-cols-[minmax(0,1.08fr)_minmax(340px,0.92fr)] gap-8 xl:gap-12 items-center">
              {/* Left Hero Copy */}
              <div className="space-y-5 relative z-10">
                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
                  <span className="inline-flex items-center gap-2 font-bold text-emerald-300">
                    <span className="h-2 w-2 rounded-full bg-emerald-300 portal-live-dot" />
                    <span>Pairing Control Center</span>
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="text-slate-300">
                    {isBotConnected
                      ? `Active session linked (+${linkedPhone || 'Connected'})`
                      : 'Live Baileys v7 Multi-Device Engine'}
                  </span>
                </div>

                <div className="space-y-3">
                  <p className="text-xs font-bold tracking-wider uppercase text-emerald-300/80">
                    A smarter way to connect
                  </p>
                  <h1 className="text-[2.35rem] leading-[1.08] sm:text-5xl xl:text-[3.55rem] font-black tracking-[-0.04em] text-white">
                    Your bot.
                    <br />
                    <span className="portal-gradient-text">One secure connection.</span>
                  </h1>
                  <p className="max-w-2xl text-sm sm:text-base leading-7 text-slate-400">
                    Connect a WhatsApp device through an 8-digit pairing code or a live QR session.
                    Choose your method and follow the guided steps.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-slate-400">
                  <span className="inline-flex items-center gap-2">
                    <svg
                      className="w-4 h-4 text-emerald-300"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.8"
                    >
                      <path d="M12 3 4.5 6v5.5c0 4.6 3.2 7.8 7.5 9.5 4.3-1.7 7.5-4.9 7.5-9.5V6L12 3Z" />
                      <path d="m9 12 2 2 4-4" />
                    </svg>
                    <span>Secure API-based pairing</span>
                  </span>
                  <span className="inline-flex items-center gap-2">
                    <svg
                      className="w-4 h-4 text-cyan-300"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.8"
                    >
                      <path d="M4 7h16M4 12h16M4 17h10" />
                      <circle cx="18" cy="17" r="2" />
                    </svg>
                    <span>Live cluster routing ({selectedNodeId === 'auto' ? 'Smart Auto' : `Node ${selectedNodeId}`})</span>
                  </span>
                </div>
              </div>

              {/* Right Interactive Pairing Card */}
              <div className="relative z-10">
                <div className="relative rounded-[22px] border border-white/10 bg-[#08111c]/90 p-4 sm:p-5 shadow-2xl">
                  <div className="flex items-center justify-between gap-3 mb-4">
                    <div>
                      <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                        Connection setup
                      </p>
                      <h2 className="text-lg font-bold text-white mt-0.5">Link your WhatsApp</h2>
                    </div>
                    <div className="h-10 w-10 rounded-xl bg-emerald-400/10 text-emerald-300 grid place-items-center">
                      <svg
                        className="w-5 h-5"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.8"
                      >
                        <path d="M20.5 11.5a8.4 8.4 0 0 1-12.4 7.4L3 20l1.2-4.8A8.4 8.4 0 1 1 20.5 11.5Z" />
                        <path d="M8.8 8.5c.3-.7.6-.7 1-.7h.4c.2 0 .4.1.5.4l.7 1.6c.1.2.1.4-.1.6l-.6.7c-.2.2-.2.4 0 .6.6 1 1.8 2.4 2.3.2.1.4.1.6-.1l.8-.9c.2-.2.4-.2.6-.1l1.6.8c.2.1.3.3.3.5 0 .4-.2 1.2-.8 1.5-.5.3-1.1.4-1.8.2-1.2-.3-2.7-1-4.1-2.3-1.1-1-1.9-2.3-2.2-3.3-.3-.9-.1-1.6.2-2Z" />
                      </svg>
                    </div>
                  </div>

                  {/* Pairing Method Tabs */}
                  <div
                    className="grid grid-cols-2 gap-2 rounded-xl bg-slate-950/75 p-1.5 border border-white/[0.06] mb-4"
                    role="tablist"
                    aria-label="Pairing method"
                  >
                    <button
                      id="tab-pair"
                      type="button"
                      role="tab"
                      aria-selected={activeMode === 'pair'}
                      aria-controls="panel-pair"
                      onClick={() => setActiveMode('pair')}
                      className={`portal-tab-btn rounded-lg px-3 py-2.5 text-xs sm:text-sm font-bold cursor-pointer whitespace-nowrap ${
                        activeMode === 'pair' ? 'active' : ''
                      }`}
                    >
                      8-digit code
                    </button>
                    <button
                      id="tab-qr"
                      type="button"
                      role="tab"
                      aria-selected={activeMode === 'qr'}
                      aria-controls="panel-qr"
                      onClick={() => setActiveMode('qr')}
                      className={`portal-tab-btn rounded-lg px-3 py-2.5 text-xs sm:text-sm font-bold cursor-pointer whitespace-nowrap ${
                        activeMode === 'qr' ? 'active' : ''
                      }`}
                    >
                      QR scan
                    </button>
                  </div>

                  {/* Tab 1: 8-Digit Code Panel */}
                  {activeMode === 'pair' ? (
                    <div
                      id="panel-pair"
                      role="tabpanel"
                      aria-labelledby="tab-pair"
                      className="space-y-3"
                    >
                      <label
                        htmlFor="phone-input"
                        className="block text-xs font-semibold text-slate-300"
                      >
                        WhatsApp number{' '}
                        <span className="text-slate-500 font-normal">(with country code)</span>
                      </label>
                      <div className="relative">
                        <span className="absolute left-3.5 top-1/2 -translate-y-1/2 font-mono text-sm text-emerald-300">
                          +
                        </span>
                        <input
                          ref={phoneInputRef}
                          id="phone-input"
                          className="portal-field py-3.5 pl-8 pr-4 font-mono text-sm tabular-nums"
                          type="tel"
                          inputMode="numeric"
                          autoComplete="tel"
                          maxLength={16}
                          value={phoneInput}
                          onChange={(e) => setPhoneInput(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              handleRequestPairingCode();
                            }
                          }}
                          placeholder="923001234567"
                          aria-describedby="phone-hint"
                        />
                      </div>
                      <p id="phone-hint" className="text-[11px] text-slate-500">
                        Enter digits only. Do not include spaces or the + sign.
                      </p>

                      <button
                        id="get-code-btn"
                        type="button"
                        disabled={isRequestingCode}
                        onClick={handleRequestPairingCode}
                        className="portal-btn-primary w-full rounded-xl px-4 py-3.5 text-sm font-extrabold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-70 disabled:cursor-wait whitespace-nowrap"
                      >
                        {isRequestingCode ? (
                          <span>Requesting secure code…</span>
                        ) : (
                          <>
                            <span>Request pairing code</span>
                            <svg
                              className="w-4 h-4"
                              viewBox="0 0 24 24"
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="2.2"
                            >
                              <path d="M5 12h14m-6-6 6 6-6 6" />
                            </svg>
                          </>
                        )}
                      </button>

                      {showPairResult && (
                        <div
                          id="pair-result"
                          className="rounded-xl border border-emerald-400/25 bg-emerald-400/[0.07] p-4 space-y-3"
                          aria-live="polite"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-300">
                              Pairing response
                            </span>
                            <span
                              id="pair-timer"
                              className="font-mono text-[11px] text-slate-400 tabular-nums"
                            >
                              {pairTimerLabel}
                            </span>
                          </div>
                          <div className="flex items-center justify-between gap-3">
                            <span
                              id="pair-code-display"
                              className="font-mono text-2xl sm:text-3xl font-bold tracking-[0.18em] text-white tabular-nums select-all"
                            >
                              {pairDisplay}
                            </span>
                            <button
                              id="copy-pair-btn"
                              type="button"
                              disabled={!pairCode}
                              onClick={() => copyText(pairCode, 'Pairing code copied')}
                              className="portal-btn-ghost rounded-lg px-3 py-2 text-xs font-bold cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap"
                            >
                              Copy
                            </button>
                          </div>
                          <p id="pair-status-note" className="text-xs leading-5 text-slate-400">
                            {pairStatusNote}
                          </p>
                        </div>
                      )}
                    </div>
                  ) : (
                    /* Tab 2: Live QR Scan Panel */
                    <div
                      id="panel-qr"
                      role="tabpanel"
                      aria-labelledby="tab-qr"
                      className="space-y-3"
                    >
                      <div className="rounded-xl border border-white/10 bg-slate-950/70 p-4 grid place-items-center min-h-[208px]">
                        {!qrDataUrl ? (
                          <div id="qr-placeholder" className="text-center space-y-3 max-w-[230px]">
                            <div className="mx-auto h-16 w-16 rounded-2xl border border-emerald-400/20 bg-emerald-400/10 grid place-items-center text-emerald-300">
                              <svg
                                className="w-8 h-8"
                                viewBox="0 0 24 24"
                                fill="none"
                                stroke="currentColor"
                                strokeWidth="1.6"
                              >
                                <rect x="3" y="3" width="7" height="7" rx="1" />
                                <rect x="14" y="3" width="7" height="7" rx="1" />
                                <rect x="3" y="14" width="7" height="7" rx="1" />
                                <path d="M14 14h3v3h-3zM20 14v2m-3 3h2m1 0v2m-6-3v3" />
                              </svg>
                            </div>
                            <p className="text-sm font-semibold text-white">
                              Your live QR will appear here
                            </p>
                            <p className="text-[11px] leading-5 text-slate-500">
                              A scannable QR is created directly from a live session returned by
                              your bot backend.
                            </p>
                          </div>
                        ) : (
                          <div id="qr-code" className="rounded-xl bg-white p-3">
                            <img
                              src={qrDataUrl}
                              alt="WhatsApp Live Pairing QR Code"
                              className="w-[190px] h-[190px] block"
                            />
                          </div>
                        )}
                      </div>
                      <button
                        id="create-qr-btn"
                        type="button"
                        disabled={isRequestingQr}
                        onClick={handleCreateQrSession}
                        className="portal-btn-primary w-full rounded-xl px-4 py-3.5 text-sm font-extrabold cursor-pointer disabled:opacity-70 disabled:cursor-wait whitespace-nowrap"
                      >
                        {isRequestingQr ? 'Creating QR session…' : 'Create live QR session'}
                      </button>
                      <p
                        id="qr-status-note"
                        className="text-center text-[11px] text-slate-500"
                        aria-live="polite"
                      >
                        {qrStatusNote}
                      </p>
                    </div>
                  )}

                  {/* 4-Step Quick Guide */}
                  <div className="border-t border-white/[0.07] mt-4 pt-4">
                    <div className="flex items-center justify-between text-[10px] text-slate-500 mb-3">
                      <span className="font-bold uppercase tracking-wider">Quick guide</span>
                      <span>4 steps</span>
                    </div>
                    <div className="grid grid-cols-4 gap-2">
                      <div className="space-y-1">
                        <div className="h-1 rounded-full bg-emerald-400" />
                        <p className="text-[10px] text-slate-400">Enter</p>
                      </div>
                      <div className="space-y-1">
                        <div className="h-1 rounded-full bg-emerald-400/65" />
                        <p className="text-[10px] text-slate-400">Request</p>
                      </div>
                      <div className="space-y-1">
                        <div className="h-1 rounded-full bg-cyan-400/55" />
                        <p className="text-[10px] text-slate-400">WhatsApp</p>
                      </div>
                      <div className="space-y-1">
                        <div className="h-1 rounded-full bg-slate-700" />
                        <p className="text-[10px] text-slate-400">Connect</p>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </section>

          {/* Overview Metrics Strip */}
          <section
            className="grid grid-cols-2 xl:grid-cols-4 gap-3 sm:gap-4"
            aria-label="Portal overview"
          >
            <article className="portal-glass rounded-2xl p-4 sm:p-5 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[11px] font-semibold text-slate-500">Cluster nodes</p>
                <p
                  id="metric-nodes"
                  className="text-2xl font-extrabold text-white mt-1 font-mono tabular-nums"
                >
                  {clusterMetrics.onlineCount}{' '}
                  <span className="text-xs font-medium text-slate-500">
                    / {CLUSTER_NODE_COUNT}
                  </span>
                </p>
                <p id="metric-nodes-sub" className="text-[10px] text-slate-500 mt-1">
                  {clusterMetrics.offlineCount} offline · {clusterMetrics.unknownCount} standby
                </p>
              </div>
              <div className="w-[42px] h-[42px] rounded-[14px] grid place-items-center bg-emerald-400/10 text-emerald-300 shrink-0">
                <svg
                  className="w-5 h-5"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                >
                  <rect x="3" y="3" width="7" height="7" rx="1.5" />
                  <rect x="14" y="3" width="7" height="7" rx="1.5" />
                  <rect x="3" y="14" width="7" height="7" rx="1.5" />
                  <rect x="14" y="14" width="7" height="7" rx="1.5" />
                </svg>
              </div>
            </article>

            <article className="portal-glass rounded-2xl p-4 sm:p-5 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[11px] font-semibold text-slate-500">Linked sessions</p>
                <p
                  id="metric-paired"
                  className="text-2xl font-extrabold text-white mt-1 font-mono tabular-nums"
                >
                  {clusterMetrics.totalPaired}
                </p>
                <p className="text-[10px] text-slate-500 mt-1">Reported by backend</p>
              </div>
              <div className="w-[42px] h-[42px] rounded-[14px] grid place-items-center bg-cyan-400/10 text-cyan-300 shrink-0">
                <svg
                  className="w-5 h-5"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                >
                  <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM20 8v6m3-3h-6" />
                </svg>
              </div>
            </article>

            <article className="portal-glass rounded-2xl p-4 sm:p-5 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[11px] font-semibold text-slate-500">Average latency</p>
                <p
                  id="metric-latency"
                  className="text-2xl font-extrabold text-white mt-1 font-mono tabular-nums"
                >
                  {clusterMetrics.averageLatencyMs !== null
                    ? `${clusterMetrics.averageLatencyMs}ms`
                    : '—'}
                </p>
                <p className="text-[10px] text-slate-500 mt-1">Live node measurement</p>
              </div>
              <div className="w-[42px] h-[42px] rounded-[14px] grid place-items-center bg-violet-400/10 text-violet-300 shrink-0">
                <svg
                  className="w-5 h-5"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                >
                  <path d="M3 12h4l3-8 4 16 3-8h4" />
                </svg>
              </div>
            </article>

            <article className="portal-glass rounded-2xl p-4 sm:p-5 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[11px] font-semibold text-slate-500">Browser battery</p>
                <p
                  id="metric-battery"
                  className="text-2xl font-extrabold text-white mt-1 font-mono tabular-nums"
                >
                  {deviceInfo.batteryPct}
                </p>
                <p id="metric-battery-sub" className="text-[10px] text-slate-500 mt-1">
                  {deviceInfo.batterySub}
                </p>
              </div>
              <div className="w-[42px] h-[42px] rounded-[14px] grid place-items-center bg-amber-400/10 text-amber-300 shrink-0">
                <svg
                  className="w-5 h-5"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                >
                  <rect x="2" y="7" width="18" height="10" rx="2" />
                  <path d="M22 10v4M6 10v4m4-4v4" />
                </svg>
              </div>
            </article>
          </section>

          {/* 49-Node Cluster + Client Device Telemetry */}
          <section
            id="cluster"
            className="grid grid-cols-1 xl:grid-cols-[minmax(0,1.25fr)_minmax(320px,0.75fr)] gap-5"
          >
            {/* 49-Node Cluster Directory */}
            <article className="portal-glass rounded-[22px] p-5 sm:p-6 space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
                <div>
                  <p className="text-[10px] font-extrabold uppercase tracking-widest text-emerald-300">
                    Infrastructure
                  </p>
                  <h2 className="text-xl font-extrabold text-white mt-1">49-node cluster</h2>
                  <p className="text-xs text-slate-500 mt-1">
                    Live node health and routing controls
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    id="smart-auto-btn"
                    type="button"
                    onClick={handleSmartAutoRoute}
                    className={`portal-btn-ghost rounded-xl px-3 py-2 text-xs font-bold cursor-pointer whitespace-nowrap ${
                      selectedNodeId === 'auto'
                        ? 'border-emerald-400/50 bg-emerald-400/10 text-emerald-200'
                        : ''
                    }`}
                  >
                    Smart auto
                  </button>
                  <button
                    id="ping-cluster-btn"
                    type="button"
                    disabled={isPingingCluster}
                    onClick={handlePingCluster}
                    className="portal-btn-ghost rounded-xl px-3 py-2 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60 whitespace-nowrap"
                  >
                    <svg
                      className={`w-3.5 h-3.5 ${isPingingCluster ? 'animate-spin' : ''}`}
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                    >
                      <path d="M20 7v5h-5M4 17v-5h5" />
                      <path d="M5.6 9a7 7 0 0 1 11.8-2L20 12M4 12l2.6 5a7 7 0 0 0 11.8-2" />
                    </svg>
                    <span>{isPingingCluster ? 'Refreshing…' : 'Refresh status'}</span>
                  </button>
                </div>
              </div>

              <div className="portal-glass-soft rounded-xl p-3.5 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="text-xs font-bold text-slate-200">Routing preference</p>
                  <p id="selected-node-pill" className="text-[11px] text-slate-400 mt-0.5">
                    {selectedNodeId === 'auto'
                      ? 'Smart auto routing'
                      : `Manual · Node ${selectedNodeId}`}
                  </p>
                </div>
                <span
                  id="cluster-health-label"
                  className={`text-xs font-semibold ${
                    clusterConnected ? 'text-emerald-300' : 'text-amber-300'
                  }`}
                >
                  {clusterConnected ? 'Live API connected' : 'Local fallback telemetry'}
                </span>
              </div>

              <div className="flex items-center justify-between gap-2">
                <p className="text-[11px] font-semibold text-slate-400">Node directory</p>
                <p className="text-[10px] text-slate-500">
                  Select an online node to route manually
                </p>
              </div>

              <div
                id="nodes-grid"
                className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-5 gap-2 max-h-[340px] overflow-y-auto pr-1"
                aria-live="polite"
              >
                {nodes.map((node) => {
                  const online = node.online === true;
                  const offline = node.online === false;
                  const isSelected = selectedNodeId === String(node.id);
                  const statusColor = online
                    ? 'bg-emerald-400'
                    : offline
                    ? 'bg-rose-400'
                    : 'bg-slate-500';
                  const statusText = online ? 'Online' : offline ? 'Offline' : 'Unknown';
                  const statusTextColor = online
                    ? 'text-emerald-300'
                    : offline
                    ? 'text-rose-300'
                    : 'text-slate-500';

                  return (
                    <button
                      key={node.id}
                      type="button"
                      disabled={!online}
                      onClick={() => handleSelectNode(node)}
                      className={`portal-node-card rounded-xl p-2.5 text-left cursor-pointer ${
                        isSelected ? 'selected' : ''
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-[11px] font-bold text-slate-200 truncate">
                          {node.name}
                        </span>
                        <span className={`w-1.5 h-1.5 rounded-full ${statusColor} shrink-0`} />
                      </div>
                      <p className="text-[9px] text-slate-500 mt-1 truncate font-mono">
                        {node.host}
                      </p>
                      <div className="mt-2 flex items-center justify-between gap-1 font-mono tabular-nums">
                        <span className={`text-[9px] font-bold ${statusTextColor}`}>
                          {statusText}
                        </span>
                        <span className="text-[9px] text-slate-400">
                          {online && typeof node.latency === 'number' ? `${node.latency}ms` : '—'}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>

              <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-[11px] text-slate-400">
                <span>Online: {clusterMetrics.onlineCount}</span>
                <span aria-hidden="true">·</span>
                <span>Offline: {clusterMetrics.offlineCount}</span>
                <span aria-hidden="true">·</span>
                <span>Total capacity: {CLUSTER_NODE_COUNT} nodes</span>
              </div>
            </article>

            {/* Client Device Telemetry */}
            <article
              id="telemetry"
              className="portal-glass rounded-[22px] p-5 sm:p-6 space-y-5"
            >
              <div>
                <p className="text-[10px] font-extrabold uppercase tracking-widest text-cyan-300">
                  Client environment
                </p>
                <h2 className="text-xl font-extrabold text-white mt-1">Device telemetry</h2>
                <p className="text-xs text-slate-500 mt-1">
                  Browser-provided details from this device
                </p>
              </div>

              <div className="rounded-xl border border-cyan-400/15 bg-cyan-400/[0.055] p-3.5 flex gap-3">
                <div className="h-9 w-9 rounded-xl bg-cyan-400/10 text-cyan-300 grid place-items-center shrink-0">
                  <svg
                    className="w-4 h-4"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.8"
                  >
                    <rect x="3" y="4" width="18" height="13" rx="2" />
                    <path d="M8 21h8m-4-4v4" />
                  </svg>
                </div>
                <div>
                  <p className="text-xs font-bold text-cyan-100">Local device information</p>
                  <p className="text-[11px] text-slate-400 mt-1 leading-4">
                    No GPS location or public IP lookup is performed by this portal.
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div className="portal-glass-soft rounded-xl p-3">
                  <p className="text-[10px] text-slate-500">Operating system</p>
                  <p id="api-os" className="text-sm font-bold text-white mt-1 truncate">
                    {deviceInfo.os}
                  </p>
                </div>
                <div className="portal-glass-soft rounded-xl p-3">
                  <p className="text-[10px] text-slate-500">Browser</p>
                  <p id="api-browser" className="text-sm font-bold text-white mt-1 truncate">
                    {deviceInfo.browser}
                  </p>
                </div>
                <div className="portal-glass-soft rounded-xl p-3">
                  <p className="text-[10px] text-slate-500">Screen resolution</p>
                  <p
                    id="api-screen"
                    className="text-sm font-mono font-bold text-white mt-1 truncate tabular-nums"
                  >
                    {deviceInfo.screen}
                  </p>
                </div>
                <div className="portal-glass-soft rounded-xl p-3">
                  <p className="text-[10px] text-slate-500">CPU threads</p>
                  <p
                    id="api-cores"
                    className="text-sm font-mono font-bold text-white mt-1 truncate tabular-nums"
                  >
                    {deviceInfo.cores}
                  </p>
                </div>
                <div className="portal-glass-soft rounded-xl p-3">
                  <p className="text-[10px] text-slate-500">Device memory</p>
                  <p
                    id="api-ram"
                    className="text-sm font-mono font-bold text-white mt-1 truncate tabular-nums"
                  >
                    {deviceInfo.ram}
                  </p>
                </div>
                <div className="portal-glass-soft rounded-xl p-3">
                  <p className="text-[10px] text-slate-500">Connection type</p>
                  <p id="api-network" className="text-sm font-bold text-white mt-1 truncate">
                    {deviceInfo.network}
                  </p>
                </div>
              </div>

              <div className="border-t border-white/[0.07] pt-4 flex items-center justify-between gap-3">
                <div>
                  <p className="text-xs font-bold text-slate-300">Device API status</p>
                  <p id="device-api-status" className="text-[11px] text-slate-400 mt-1">
                    {deviceInfo.apiStatus}
                  </p>
                </div>
                <span className="text-xs font-semibold text-emerald-300 shrink-0">Local only</span>
              </div>
            </article>
          </section>

          {/* Popular Bot Commands Section */}
          <section id="commands" className="portal-glass rounded-[22px] p-5 sm:p-6 space-y-5">
            <div className="flex flex-col lg:flex-row lg:items-end lg:justify-between gap-4">
              <div>
                <p className="text-[10px] font-extrabold uppercase tracking-widest text-emerald-300">
                  Bot shortcuts
                </p>
                <h2 className="text-xl font-extrabold text-white mt-1">Popular commands</h2>
                <p className="text-xs text-slate-500 mt-1">
                  Tap a command to copy it to your clipboard.
                </p>
              </div>
              <div
                className="flex flex-wrap gap-1.5"
                id="cmd-filters"
                role="group"
                aria-label="Filter commands"
              >
                {[
                  { key: 'All', label: 'All' },
                  { key: 'Media', label: 'Media' },
                  { key: 'AI', label: 'AI & tools' },
                  { key: 'GROUP', label: 'Groups' },
                  { key: 'Greetings', label: 'Greetings' },
                ].map((cat) => {
                  const active = selectedCategory === cat.key;
                  return (
                    <button
                      key={cat.key}
                      type="button"
                      onClick={() => setSelectedCategory(cat.key)}
                      className={`rounded-lg px-3 py-2 text-[11px] font-bold cursor-pointer transition-all whitespace-nowrap ${
                        active
                          ? 'bg-emerald-400 text-[#032016]'
                          : 'portal-btn-ghost text-slate-300'
                      }`}
                    >
                      {cat.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div
              id="commands-grid"
              className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3"
            >
              {filteredCommands.map((item) => (
                <button
                  key={item.cmd}
                  type="button"
                  onClick={async () => {
                    const ok = await copyText(item.cmd, `Copied: ${item.cmd}`);
                    if (ok) logActivity(`Copied command: ${item.cmd}`, 'info');
                  }}
                  className="portal-command-card portal-glass-soft rounded-xl p-3.5 text-left cursor-pointer"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className="h-8 w-8 rounded-lg bg-emerald-400/10 text-emerald-300 grid place-items-center text-sm shrink-0">
                        {item.icon}
                      </span>
                      <code className="font-mono text-xs font-bold text-emerald-200 truncate">
                        {item.cmd}
                      </code>
                    </div>
                    <span className="text-[9px] font-bold text-slate-500">COPY</span>
                  </div>
                  <p className="mt-2 pl-[42px] text-[11px] text-slate-400">{item.desc}</p>
                </button>
              ))}
            </div>
          </section>

          {/* Developer Hub + Activity Timeline */}
          <section className="grid grid-cols-1 xl:grid-cols-2 gap-5">
            {/* Developer Hub */}
            <article className="portal-glass rounded-[22px] p-5 sm:p-6 space-y-5">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-[10px] font-extrabold uppercase tracking-widest text-violet-300">
                    About the architecture
                  </p>
                  <h2 className="text-xl font-extrabold text-white mt-1">Developer hub</h2>
                  <p className="text-xs text-slate-500 mt-1">
                    Project information, engine status, and quick access
                  </p>
                </div>
                <div className="h-10 w-10 rounded-xl bg-violet-400/10 text-violet-300 grid place-items-center">
                  <svg
                    className="w-5 h-5"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.8"
                  >
                    <path d="m8 17-5-5 5-5m8 10 5-5-5-5m-3 7 2-4" />
                  </svg>
                </div>
              </div>

              <div className="portal-glass-soft rounded-2xl p-4 flex items-center gap-4">
                <div className="portal-brand-mark h-14 w-14 rounded-2xl grid place-items-center text-lg font-black text-[#052018] shrink-0">
                  AM
                </div>
                <div className="min-w-0">
                  <h3 className="text-base font-extrabold text-white">ALI-MD BOT Engine</h3>
                  <p className="text-xs text-emerald-300 font-semibold mt-1">
                    Full-Stack WhatsApp Automation &amp; Pairing System
                  </p>
                  <p className="text-[11px] text-slate-400 mt-1">
                    Baileys v7 Socket · 24/7 Keep-Alive Guardian · Dynamic JS Plugins
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    document.getElementById('pairing')?.scrollIntoView({ behavior: 'smooth' });
                  }}
                  className="portal-btn-ghost rounded-xl p-3 text-center text-xs font-bold cursor-pointer"
                >
                  Pair WhatsApp Now <span className="text-emerald-300">↑</span>
                </button>
                <button
                  type="button"
                  onClick={onOpenAdmin}
                  className="portal-btn-ghost rounded-xl p-3 text-center text-xs font-bold cursor-pointer"
                >
                  Owner Admin Console <span className="text-cyan-300">→</span>
                </button>
              </div>

              <p className="text-[11px] leading-5 text-slate-500">
                All WhatsApp pairing handshakes use official end-to-end encrypted multi-device
                keys. Session credentials are automatically backed up in SQLite.
              </p>
            </article>

            {/* Activity Timeline */}
            <article className="portal-glass rounded-[22px] p-5 sm:p-6 flex flex-col min-h-[300px]">
              <div className="flex items-start justify-between gap-3 mb-4">
                <div>
                  <p className="text-[10px] font-extrabold uppercase tracking-widest text-amber-300">
                    System events
                  </p>
                  <h2 className="text-xl font-extrabold text-white mt-1">Activity timeline</h2>
                  <p className="text-xs text-slate-500 mt-1">
                    Actions performed in this browser session
                  </p>
                </div>
                <button
                  id="clear-feed-btn"
                  type="button"
                  onClick={() => {
                    setActivityFeed([]);
                    logActivity('Local activity timeline cleared.', 'info');
                  }}
                  className="portal-btn-ghost rounded-lg px-3 py-2 text-[10px] font-bold cursor-pointer whitespace-nowrap"
                >
                  Clear log
                </button>
              </div>

              <div
                id="activity-feed"
                ref={feedContainerRef}
                className="flex-1 rounded-xl border border-white/[0.06] bg-[#060b12]/80 p-3.5 space-y-2.5 font-mono text-[11px] overflow-y-auto max-h-[250px]"
                aria-live="polite"
              >
                {activityFeed.map((entry) => {
                  const dotClass =
                    entry.type === 'error'
                      ? 'bg-rose-400'
                      : entry.type === 'warn'
                      ? 'bg-amber-400'
                      : 'bg-emerald-400';
                  return (
                    <div
                      key={entry.id}
                      className="flex gap-2.5 items-start text-[#aab8c9] leading-relaxed"
                    >
                      <time className="shrink-0 text-slate-500 text-[10px] tabular-nums">
                        {entry.time}
                      </time>
                      <span className={`w-1.5 h-1.5 rounded-full mt-1.5 shrink-0 ${dotClass}`} />
                      <span className="break-words">{entry.message}</span>
                    </div>
                  );
                })}
              </div>

              <div className="mt-3 flex items-center gap-2 text-[11px] text-slate-500">
                <span>Local activity log · Real-time session events</span>
              </div>
            </article>
          </section>
        </main>

        {/* Footer */}
        <footer className="pb-5 pt-2 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-slate-500">
          <p className="font-semibold text-slate-400">
            ALI-MD BOT <span className="text-slate-700">/</span> Pairing Control Center
          </p>
          <p>© {new Date().getFullYear()} · Automated Baileys Multi-Device Pairing Portal</p>
        </footer>
      </div>

      {/* Toast Notification */}
      {toast && (
        <div
          id="toast"
          className="fixed bottom-4 left-1/2 -translate-x-1/2 z-[80] flex max-w-[calc(100%-2rem)] items-center gap-2.5 rounded-xl border border-white/10 bg-[#111c2a]/95 px-4 py-3 text-xs font-semibold text-slate-100 shadow-2xl backdrop-blur-xl"
          role="status"
          aria-live="polite"
        >
          <span
            className={
              toast.type === 'error'
                ? 'text-rose-300'
                : toast.type === 'warn'
                ? 'text-amber-300'
                : 'text-emerald-300'
            }
          >
            {toast.type === 'error' ? '!' : toast.type === 'warn' ? '•' : '✓'}
          </span>
          <span>{toast.message}</span>
        </div>
      )}
    </div>
  );
};
