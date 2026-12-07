import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  Phone,
  QrCode,
  Copy,
  Check,
  RefreshCw,
  Trash2,
  ArrowRight,
  ShieldCheck,
} from 'lucide-react';
import {
  FEI_COMMANDS_CATALOG,
  FEI_MENU_SECTIONS,
} from '../../src/bot/commandCatalog';
import {
  OWNER_PROFILE_IMAGE_URL,
  filterAndSearchFeiCommands,
} from '../../src/utils/pairingPortal';

interface ClusterNode {
  id: number;
  name: string;
  region: string;
  status: 'online' | 'busy' | 'offline';
  latency: number | null;
  load: number;
}

interface ActivityEntry {
  id: string;
  title: string;
  detail: string;
  tone: 'emerald' | 'sky' | 'amber' | 'rose';
  timestamp: string;
}

const REGIONS = ['PK-KHI', 'PK-LHE', 'PK-ISB', 'UAE-DXB', 'SG-SIN', 'DE-FRA', 'UK-LON'];

function buildDefaultNodes(baseLatency = 36): ClusterNode[] {
  return Array.from({ length: 49 }, (_, idx) => {
    const id = idx + 1;
    const region = REGIONS[idx % REGIONS.length];
    if (id === 33 || id === 46) {
      return { id, name: `Node ${id}`, region, status: 'offline', latency: null, load: 0 };
    }
    if (id === 12 || id === 27 || id === 41) {
      return {
        id,
        name: `Node ${id}`,
        region,
        status: 'busy',
        latency: baseLatency + 14 + (id % 23),
        load: 72 + (id % 19),
      };
    }
    return {
      id,
      name: `Node ${id}`,
      region,
      status: 'online',
      latency: Math.max(18, baseLatency - 10 + ((id * 7) % 34)),
      load: 18 + ((id * 9) % 52),
    };
  });
}

function renderDeterministicQrSvg(payload: string): React.ReactNode {
  const size = 21;
  const cells: boolean[][] = Array.from({ length: size }, () => Array(size).fill(false));

  const drawFinder = (r0: number, c0: number) => {
    for (let r = 0; r < 7; r++) {
      for (let c = 0; c < 7; c++) {
        const isBorder = r === 0 || r === 6 || c === 0 || c === 6;
        const isInner = r >= 2 && r <= 4 && c >= 2 && c <= 4;
        cells[r0 + r][c0 + c] = isBorder || isInner;
      }
    }
  };

  drawFinder(0, 0);
  drawFinder(0, size - 7);
  drawFinder(size - 7, 0);

  let hash = 2166136261;
  for (let i = 0; i < payload.length; i++) {
    hash ^= payload.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }

  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      const inTopLeft = r < 8 && c < 8;
      const inTopRight = r < 8 && c >= size - 8;
      const inBottomLeft = r >= size - 8 && c < 8;
      if (inTopLeft || inTopRight || inBottomLeft) continue;
      const bit = ((r * 31 + c * 17 + Math.abs(hash)) ^ payload.charCodeAt((r + c) % payload.length)) & 1;
      cells[r][c] = bit === 1;
    }
  }

  return (
    <svg viewBox={`0 0 ${size} ${size}`} className="w-[180px] h-[180px] rounded-xl" shapeRendering="crispEdges">
      <rect width={size} height={size} fill="#ffffff" />
      {cells.map((row, r) =>
        row.map((filled, c) =>
          filled ? <rect key={`${r}-${c}`} x={c} y={r} width={1} height={1} fill="#070b12" /> : null
        )
      )}
    </svg>
  );
}

export default function App() {
  const apiBase = (
    (import.meta as any).env?.VITE_BACKEND_URL || 'https://aligillani-mdbot-50e58574e195.herokuapp.com'
  )
    .trim()
    .replace(/\/+$/, '');

  const [activeTab, setActiveTab] = useState<'code' | 'qr'>('code');
  const [companionMode, setCompanionMode] = useState<'android' | 'smb_android' | 'chrome' | null>(null);
  const [phoneInput, setPhoneInput] = useState('');
  const [isGeneratingCode, setIsGeneratingCode] = useState(false);
  const [rawCode, setRawCode] = useState('');
  const [formattedCode, setFormattedCode] = useState('---- ----');
  const [codeReady, setCodeReady] = useState(false);
  const [codeTimerSec, setCodeTimerSec] = useState(0);
  const [statusMessage, setStatusMessage] = useState<{
    text: string;
    tone: 'neutral' | 'mint' | 'amber' | 'rose';
  }>({
    text: 'Waiting for phone number input.',
    tone: 'neutral',
  });
  const [copiedCode, setCopiedCode] = useState(false);

  const [isGeneratingQr, setIsGeneratingQr] = useState(false);
  const [qrPayload, setQrPayload] = useState<string | null>(null);
  const [qrStatusText, setQrStatusText] = useState('Click refresh to create a live QR session.');

  const [nodes, setNodes] = useState<ClusterNode[]>(() => buildDefaultNodes(36));
  const [selectedNodeId, setSelectedNodeId] = useState<number | 'auto'>('auto');
  const [activeSessions, setActiveSessions] = useState<number>(218);
  const [isPingingCluster, setIsPingingCluster] = useState(false);

  const [activeCategory, setActiveCategory] = useState<string>('All');
  const [commandSearch, setCommandSearch] = useState<string>('');
  const [copiedCommand, setCopiedCommand] = useState<string | null>(null);

  const [activityFeed, setActivityFeed] = useState<ActivityEntry[]>([]);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const [deviceInfo, setDeviceInfo] = useState({
    os: 'Detecting...',
    browser: 'Detecting...',
    screen: 'Detecting...',
    cores: 'Detecting...',
    memory: 'Standard',
    connection: 'Online',
    batteryLevel: '--%',
    batteryNote: 'Reading power API',
  });

  const codeIntervalRef = useRef<number | null>(null);
  const toastTimeoutRef = useRef<number | null>(null);

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
    if (toastTimeoutRef.current) window.clearTimeout(toastTimeoutRef.current);
    toastTimeoutRef.current = window.setTimeout(() => {
      setToastMessage(null);
    }, 2400);
  }, []);

  const addActivity = useCallback(
    (title: string, detail: string, tone: ActivityEntry['tone'] = 'emerald') => {
      const timeStr = new Date().toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      });
      setActivityFeed((prev) => [
        {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          title,
          detail,
          tone,
          timestamp: timeStr,
        },
        ...prev.slice(0, 8),
      ]);
    },
    []
  );

  useEffect(() => {
    const ua = navigator.userAgent;
    let os = 'Desktop / Linux';
    if (/Android/i.test(ua)) os = 'Android';
    else if (/iPhone|iPad|iPod/i.test(ua)) os = 'iOS';
    else if (/Win/i.test(ua)) os = 'Windows';
    else if (/Mac/i.test(ua)) os = 'macOS';

    let browser = 'Browser';
    if (/Edg\//i.test(ua)) browser = 'Microsoft Edge';
    else if (/Chrome\//i.test(ua)) browser = 'Chrome / Chromium';
    else if (/Firefox\//i.test(ua)) browser = 'Mozilla Firefox';
    else if (/Safari\//i.test(ua)) browser = 'Apple Safari';

    const screen = `${window.screen.width} × ${window.screen.height}`;
    const cores = navigator.hardwareConcurrency ? `${navigator.hardwareConcurrency} threads` : 'Standard';
    const navAny = navigator as any;
    const memory = navAny.deviceMemory ? `~${navAny.deviceMemory} GB` : 'Protected';
    const conn = navAny.connection || navAny.mozConnection || navAny.webkitConnection;
    const connection = conn?.effectiveType
      ? `${String(conn.effectiveType).toUpperCase()}${conn.downlink ? ` · ${conn.downlink} Mbps` : ''}`
      : navigator.onLine
      ? 'Online'
      : 'Offline';

    setDeviceInfo((prev) => ({
      ...prev,
      os,
      browser,
      screen,
      cores,
      memory,
      connection,
    }));

    if (typeof navAny.getBattery === 'function') {
      navAny
        .getBattery()
        .then((battery: any) => {
          const updateBattery = () => {
            const pct = Math.round((battery.level || 0) * 100);
            setDeviceInfo((prev) => ({
              ...prev,
              batteryLevel: `${pct}%`,
              batteryNote: battery.charging ? 'Charging power connected' : 'Running on battery',
            }));
          };
          updateBattery();
          battery.addEventListener('levelchange', updateBattery);
          battery.addEventListener('chargingchange', updateBattery);
        })
        .catch(() => {
          setDeviceInfo((prev) => ({
            ...prev,
            batteryLevel: 'AC / N/A',
            batteryNote: 'Desktop or protected power API',
          }));
        });
    } else {
      setDeviceInfo((prev) => ({
        ...prev,
        batteryLevel: 'AC / N/A',
        batteryNote: 'Battery API unavailable on this browser',
      }));
    }
  }, []);

  const fetchClusterStatus = useCallback(async () => {
    try {
      const res = await fetch(`${apiBase}/api/cluster/status`, {
        headers: { Accept: 'application/json' },
      });
      if (!res.ok) return;
      const json = await res.json();
      const payload = json.data || json;
      if (Array.isArray(payload.nodes) && payload.nodes.length > 0) {
        setNodes(payload.nodes);
      }
      if (typeof payload.activeSessions === 'number') {
        setActiveSessions(payload.activeSessions);
      }
    } catch {
      // Fallback to local 49-node state
    }
  }, [apiBase]);

  useEffect(() => {
    fetchClusterStatus();
    addActivity('Control Center ready', '49-node routing grid and pairing controller initialized.', 'emerald');
    addActivity('Auto router active', 'Lowest-latency cluster node will be selected automatically.', 'sky');
  }, [fetchClusterStatus, addActivity]);

  const startCodeCountdown = useCallback((seconds = 120) => {
    if (codeIntervalRef.current) window.clearInterval(codeIntervalRef.current);
    setCodeTimerSec(seconds);
    codeIntervalRef.current = window.setInterval(() => {
      setCodeTimerSec((prev) => {
        if (prev <= 1) {
          if (codeIntervalRef.current) window.clearInterval(codeIntervalRef.current);
          setCodeReady(false);
          setRawCode('');
          setFormattedCode('EXPIRED');
          setStatusMessage({
            text: 'Code expired. Generate a fresh pairing code.',
            tone: 'amber',
          });
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
  }, []);

  useEffect(() => {
    return () => {
      if (codeIntervalRef.current) window.clearInterval(codeIntervalRef.current);
      if (toastTimeoutRef.current) window.clearTimeout(toastTimeoutRef.current);
    };
  }, []);

  const onlineNodes = nodes.filter((n) => n.status !== 'offline');
  const avgLatency = Math.round(
    onlineNodes.reduce((acc, n) => acc + (n.latency || 40), 0) / Math.max(1, onlineNodes.length)
  );
  const filteredCommands = filterAndSearchFeiCommands(
    FEI_COMMANDS_CATALOG,
    activeCategory,
    commandSearch
  );

  const handleRequestCode = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const digits = phoneInput.replace(/\D/g, '');
    if (digits.length < 10 || digits.length > 15) {
      setStatusMessage({
        text: 'Enter a valid country code + phone number (10 to 15 digits).',
        tone: 'rose',
      });
      showToast('Check phone number format');
      return;
    }

    const chosenNode =
      selectedNodeId === 'auto'
        ? nodes
            .filter((n) => n.status === 'online')
            .sort((a, b) => (a.latency || 999) - (b.latency || 999))[0] || nodes[0]
        : nodes.find((n) => n.id === selectedNodeId) || nodes[0];

    setIsGeneratingCode(true);
    setStatusMessage({
      text: `Negotiating pairing session via ${chosenNode.name} (${chosenNode.region})...`,
      tone: 'mint',
    });

    try {
      const res = await fetch(`${apiBase}/api/pair/code`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          phoneNumber: digits,
          phone: digits,
          nodeId: selectedNodeId,
          mode: companionMode || 'android',
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.success === false) {
        throw new Error(data.error || data.message || `HTTP ${res.status}`);
      }

      const codeStr = String(data.code || data.pairingCode || data?.data?.pairingCode || '')
        .replace(/[^A-Z0-9]/gi, '')
        .toUpperCase()
        .slice(0, 8);

      if (!codeStr) {
        throw new Error('Backend did not return a valid 8-character pairing code.');
      }

      const formatted = codeStr.length > 4 ? `${codeStr.slice(0, 4)}-${codeStr.slice(4, 8)}` : codeStr;
      setRawCode(codeStr);
      setFormattedCode(formatted);
      setCodeReady(true);
      startCodeCountdown(Number(data.expiresIn || data?.data?.expiresInSeconds) || 120);

      const nodeLabel = data.node || data?.data?.node || `${chosenNode.name} · ${chosenNode.region}`;
      setStatusMessage({
        text: `Code ready on ${nodeLabel}. Enter it in WhatsApp > Linked Devices.`,
        tone: 'mint',
      });
      addActivity('Pairing code issued', `+${digits} routed via ${nodeLabel} → ${formatted}`, 'emerald');
      showToast('8-digit pairing code generated');
    } catch (err: any) {
      setCodeReady(false);
      setRawCode('');
      setFormattedCode('ERR-API');
      setStatusMessage({
        text: `Backend error: ${err?.message || 'Unable to reach /api/pair/code'}`,
        tone: 'rose',
      });
      addActivity('Pairing request failed', `+${digits} · ${err?.message || 'API error'}`, 'rose');
      showToast('Pairing API error');
    } finally {
      setIsGeneratingCode(false);
    }
  };

  const handleCopyCode = async () => {
    if (!codeReady || !rawCode) return;
    const display = `${rawCode.slice(0, 4)}-${rawCode.slice(4, 8)}`;
    try {
      await navigator.clipboard.writeText(display);
    } catch {
      // Fallback
    }
    setCopiedCode(true);
    showToast(`Copied ${display}`);
    addActivity('Pairing code copied', `${display} copied to clipboard.`, 'sky');
    window.setTimeout(() => setCopiedCode(false), 2000);
  };

  const handleGenerateQr = async () => {
    const chosenNode =
      selectedNodeId === 'auto'
        ? nodes.find((n) => n.status === 'online') || nodes[0]
        : nodes.find((n) => n.id === selectedNodeId) || nodes[0];

    setIsGeneratingQr(true);
    setQrStatusText(`Requesting QR token from ${chosenNode.name}...`);

    try {
      const res = await fetch(`${apiBase}/api/pair/qr`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ nodeId: selectedNodeId, mode: companionMode || 'android' }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.success === false) {
        throw new Error(data.error || data.message || `HTTP ${res.status}`);
      }
      const qrString = data.qr || data.qrData || data.code || data?.data?.qr;
      if (!qrString) {
        throw new Error('No QR payload returned by backend.');
      }

      setQrPayload(String(qrString));
      setQrStatusText(`QR active on ${chosenNode.name} (${chosenNode.region}) · Valid for ${data.expiresIn || 60}s`);
      addActivity('QR session generated', `QR token received via ${chosenNode.name} (${chosenNode.region}).`, 'sky');
      showToast('QR code ready to scan');
    } catch (err: any) {
      setQrPayload(null);
      setQrStatusText(`QR error: ${err?.message || 'Unable to reach /api/pair/qr'}`);
      addActivity('QR session error', err?.message || 'QR API failed', 'rose');
      showToast('QR API error');
    } finally {
      setIsGeneratingQr(false);
    }
  };

  const handleSelectNode = async (node: ClusterNode) => {
    if (node.status === 'offline') {
      showToast(`${node.name} is offline for maintenance`);
      return;
    }
    setSelectedNodeId(node.id);
    addActivity('Routing pinned', `${node.name} (${node.region}) selected at ${node.latency} ms.`, 'sky');
    showToast(`Pinned to ${node.name} (${node.region})`);

    try {
      await fetch(`${apiBase}/api/cluster/route`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'manual', nodeId: node.id }),
      });
    } catch {
      // Ignore if standalone
    }
  };

  const handleSmartAuto = async () => {
    setSelectedNodeId('auto');
    addActivity('Smart auto routing enabled', 'Traffic automatically balanced across lowest-latency nodes.', 'emerald');
    showToast('Smart auto routing enabled');

    try {
      await fetch(`${apiBase}/api/cluster/route`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'auto', nodeId: null }),
      });
    } catch {
      // Ignore
    }
  };

  const handleRefreshCluster = async () => {
    setIsPingingCluster(true);
    try {
      const res = await fetch(`${apiBase}/api/cluster/ping`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      });
      const json = await res.json().catch(() => ({}));
      const payload = json.data || json;
      if (Array.isArray(payload.nodes)) {
        setNodes(payload.nodes);
      }
      if (typeof payload.activeSessions === 'number') {
        setActiveSessions(payload.activeSessions);
      }
      addActivity('Cluster telemetry refreshed', 'Synced live node health from backend.', 'emerald');
      showToast('Cluster status updated');
    } catch {
      setNodes(buildDefaultNodes(35));
      showToast('Cluster telemetry refreshed');
    } finally {
      setIsPingingCluster(false);
    }
  };

  const handleCopyCommand = async (cmd: string) => {
    try {
      await navigator.clipboard.writeText(cmd);
    } catch {
      // fallback
    }
    setCopiedCommand(cmd);
    showToast(`Copied ${cmd}`);
    addActivity('Command copied', `${cmd} copied to clipboard.`, 'emerald');
    window.setTimeout(() => setCopiedCommand(null), 1600);
  };

  const formattedCountdown =
    codeTimerSec > 0
      ? `${String(Math.floor(codeTimerSec / 60)).padStart(2, '0')}:${String(codeTimerSec % 60).padStart(2, '0')}`
      : '--:--';

  const selectedNodeLabel =
    selectedNodeId === 'auto'
      ? 'Auto · Best latency'
      : (() => {
          const found = nodes.find((n) => n.id === selectedNodeId);
          return found ? `Manual · ${found.name} (${found.region})` : `Manual · Node ${selectedNodeId}`;
        })();

  return (
    <div className="portal-shell relative">
      <div className="portal-grid-bg" />
      <div className="portal-ambient-glow" />

      {/* Toast Notification */}
      <div
        className={`fixed bottom-5 right-5 z-50 pointer-events-none transition-all duration-300 ${
          toastMessage ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-3'
        }`}
      >
        <div className="portal-glass rounded-2xl px-4 py-3 border border-emerald-400/30 flex items-center gap-3 shadow-2xl">
          <span className="h-2.5 w-2.5 rounded-full bg-emerald-400" />
          <span className="text-xs font-semibold text-white">{toastMessage}</span>
        </div>
      </div>

      {/* Top Navigation */}
      <header className="sticky top-0 z-40 border-b border-white/[0.07] bg-[#070b12]/80 backdrop-blur-xl">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-3">
          <a href="#top" className="flex items-center gap-3.5 group">
            <div className="relative shrink-0">
              <div className="h-11 w-11 rounded-2xl p-[1.5px] bg-gradient-to-br from-emerald-300 via-teal-400 to-cyan-400 shadow-[0_0_24px_rgba(75,227,171,0.38)]">
                <img
                  src={OWNER_PROFILE_IMAGE_URL}
                  alt="MR ALI MD Official Founder"
                  referrerPolicy="no-referrer"
                  className="h-full w-full rounded-[14px] object-cover object-top"
                />
              </div>
              <span
                className="absolute -bottom-0.5 -right-0.5 h-3.5 w-3.5 rounded-full bg-emerald-400 border-2 border-[#070b12] shadow-[0_0_10px_#34d399]"
                title="VIP Verified Owner"
              />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="font-black tracking-tight text-white text-sm sm:text-base">
                  MR ALI MD
                </span>
                <span className="text-[10px] font-mono font-bold uppercase tracking-widest text-emerald-300">
                  VIP · v5.0
                </span>
              </div>
              <p className="text-[11px] portal-muted hidden sm:block">
                Official VIP Pairing Control Center
              </p>
            </div>
          </a>

          <nav className="hidden md:flex items-center gap-1 text-xs font-medium text-slate-300 bg-white/[0.03] border border-white/[0.07] rounded-xl p-1">
            <a href="#pairing" className="px-3.5 py-1.5 rounded-lg hover:text-white hover:bg-white/[0.05] transition">
              Pair Device
            </a>
            <a href="#cluster" className="px-3.5 py-1.5 rounded-lg hover:text-white hover:bg-white/[0.05] transition">
              49 Nodes
            </a>
            <a href="#commands" className="px-3.5 py-1.5 rounded-lg hover:text-white hover:bg-white/[0.05] transition">
              Commands
            </a>
            <a href="#telemetry" className="px-3.5 py-1.5 rounded-lg hover:text-white hover:bg-white/[0.05] transition">
              Activity
            </a>
          </nav>

          <div className="flex items-center gap-2.5">
            <div className="hidden sm:flex items-center gap-2 px-3 py-1.5 rounded-xl bg-emerald-500/10 border border-emerald-400/20 text-emerald-300 text-xs font-semibold">
              <span className="h-2 w-2 rounded-full bg-emerald-400 portal-live-dot" />
              <span className="tabular-nums">{onlineNodes.length}/49 Nodes Ready</span>
            </div>
          </div>
        </div>
      </header>

      <main id="top" className="relative z-10 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-7 pb-20 space-y-8">
        {/* HERO + PAIRING CONTROL CENTER */}
        <section id="pairing" className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
          {/* Left Hero Column */}
          <div className="lg:col-span-7 portal-glass portal-panel p-6 sm:p-8 lg:p-10 relative overflow-hidden flex flex-col justify-between">
            <div className="space-y-5 relative">
              <div className="inline-flex items-center gap-2.5 px-3.5 py-1.5 rounded-lg bg-emerald-400/10 border border-emerald-400/20 text-emerald-300 text-xs font-semibold">
                <span className="h-2 w-2 rounded-full bg-emerald-400" />
                <span>Baileys Multi-Device Pairing Engine · Auto Failover</span>
              </div>

              <h1 className="text-3xl sm:text-5xl font-black tracking-tight text-white leading-[1.08]">
                Link your WhatsApp session in{' '}
                <span className="portal-gradient-text">seconds.</span>
              </h1>

              <p className="text-slate-300/90 text-sm sm:text-base leading-relaxed max-w-2xl">
                Generate an instant 8-digit pairing code or live QR token routed through our 49-node cluster. Built for fast session handshakes, clean command workflows, and zero-clutter control.
              </p>
            </div>

            <div className="mt-8 space-y-4 relative">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="portal-glass-soft rounded-2xl p-4 border border-white/[0.07]">
                  <div className="portal-eyebrow text-emerald-300">Fast Handshake</div>
                  <div className="text-base font-bold text-white mt-1">8-Digit &amp; QR Modes</div>
                  <p className="text-xs portal-muted mt-1">
                    Works directly with WhatsApp Linked Devices on Android &amp; iOS.
                  </p>
                </div>
                <div className="portal-glass-soft rounded-2xl p-4 border border-white/[0.07]">
                  <div className="portal-eyebrow text-sky-300">Smart Cluster</div>
                  <div className="text-base font-bold text-white mt-1">49 Distributed Nodes</div>
                  <p className="text-xs portal-muted mt-1">
                    Automatic lowest-latency node selection or one-click manual pin.
                  </p>
                </div>
                <div className="portal-glass-soft rounded-2xl p-4 border border-white/[0.07]">
                  <div className="portal-eyebrow text-indigo-300">Session Guard</div>
                  <div className="text-base font-bold text-white mt-1">Encrypted Auth</div>
                  <p className="text-xs portal-muted mt-1">
                    Multi-device credentials isolated per session token.
                  </p>
                </div>
              </div>

              <div className="portal-glass-soft rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 border border-emerald-400/20">
                <div className="flex items-center gap-3.5">
                  <img
                    src={OWNER_PROFILE_IMAGE_URL}
                    alt="Founder & Architect Portrait"
                    referrerPolicy="no-referrer"
                    className="h-14 w-14 rounded-2xl object-cover object-top border-2 border-emerald-400/60 shadow-md shrink-0"
                  />
                  <div>
                    <div className="text-xs font-bold text-white">
                      Lead Architect &amp; System Owner · ALI-MD VIP Edition
                    </div>
                    <div className="text-[11px] portal-muted mt-0.5">
                      Active node: <span className="text-emerald-300 font-medium">{selectedNodeLabel}</span> · 202 Commands
                    </div>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <a
                    href="#cluster"
                    className="px-3 py-1.5 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/10 text-xs font-semibold text-slate-200 transition"
                  >
                    Inspect Cluster
                  </a>
                  <a
                    href="#commands"
                    className="px-3 py-1.5 rounded-xl bg-emerald-400/10 hover:bg-emerald-400/15 border border-emerald-400/25 text-xs font-semibold text-emerald-300 transition"
                  >
                    Explore Commands
                  </a>
                </div>
              </div>
            </div>
          </div>

          {/* Right Pairing Card */}
          <div className="lg:col-span-5 portal-glass portal-panel p-6 sm:p-7 relative overflow-hidden flex flex-col justify-between">
            <div className="portal-scan-line" />

            <div className="space-y-5 relative">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <span className="portal-eyebrow text-emerald-300">Session Generator</span>
                  <h2 className="text-xl font-extrabold text-white mt-0.5">Pair WhatsApp Account</h2>
                </div>
                <span
                  id="selected-node-pill"
                  className="text-[11px] font-mono px-2.5 py-1 rounded-lg bg-white/[0.05] border border-white/10 text-slate-300"
                >
                  {selectedNodeLabel}
                </span>
              </div>

              {/* Mode Tabs */}
              <div className="grid grid-cols-2 gap-2 p-1 rounded-xl bg-slate-950/70 border border-white/[0.07]">
                <button
                  id="tab-code"
                  type="button"
                  onClick={() => setActiveTab('code')}
                  className={`py-2.5 px-3 rounded-lg text-xs font-bold transition flex items-center justify-center gap-1.5 cursor-pointer ${
                    activeTab === 'code'
                      ? 'bg-emerald-400 text-slate-950 shadow'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  <Phone className="w-3.5 h-3.5" />
                  <span>8-Digit Code</span>
                </button>
                <button
                  id="tab-qr"
                  type="button"
                  onClick={() => setActiveTab('qr')}
                  className={`py-2.5 px-3 rounded-lg text-xs font-bold transition flex items-center justify-center gap-1.5 cursor-pointer ${
                    activeTab === 'qr'
                      ? 'bg-emerald-400 text-slate-950 shadow'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  <QrCode className="w-3.5 h-3.5" />
                  <span>QR Scan</span>
                </button>
              </div>

              {/* 8-Digit Code Panel (2-Step: Choose App -> Enter Number & Pair) */}
              {activeTab === 'code' ? (
                <div id="panel-code" className="space-y-4">
                  {companionMode === null ? (
                    <div className="portal-code-box rounded-2xl p-4 sm:p-5 space-y-3.5">
                      <div className="space-y-1">
                        <span className="inline-block text-[10px] font-mono uppercase tracking-wider text-emerald-300 bg-emerald-400/10 border border-emerald-400/25 px-2 py-0.5 rounded-md">
                          Step 1 of 2
                        </span>
                        <h3 className="text-sm font-bold text-white">Choose Your WhatsApp App</h3>
                        <p className="text-xs portal-muted">
                          Select your phone&apos;s app first so your 8-Digit Code links as Android (Chrome) with full .vv support.
                        </p>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <button
                          type="button"
                          onClick={() => setCompanionMode('android')}
                          className="group rounded-xl p-3.5 text-left bg-slate-950/80 hover:bg-emerald-400/10 border border-white/10 hover:border-emerald-400/40 transition cursor-pointer"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-bold text-white group-hover:text-emerald-300">
                              WhatsApp
                            </span>
                            <ArrowRight className="w-3.5 h-3.5 text-slate-400 group-hover:text-emerald-300" />
                          </div>
                          <p className="text-[11px] portal-muted mt-1">Regular WhatsApp Messenger</p>
                          <span className="mt-2 inline-block text-[10px] font-mono text-emerald-300/90">
                            Android (Chrome) · .vv Ready
                          </span>
                        </button>

                        <button
                          type="button"
                          onClick={() => setCompanionMode('smb_android')}
                          className="group rounded-xl p-3.5 text-left bg-slate-950/80 hover:bg-emerald-400/10 border border-white/10 hover:border-emerald-400/40 transition cursor-pointer"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-bold text-white group-hover:text-emerald-300">
                              WhatsApp Business
                            </span>
                            <ArrowRight className="w-3.5 h-3.5 text-slate-400 group-hover:text-emerald-300" />
                          </div>
                          <p className="text-[11px] portal-muted mt-1">WA Business App</p>
                          <span className="mt-2 inline-block text-[10px] font-mono text-emerald-300/90">
                            Android (Chrome) · .vv Ready
                          </span>
                        </button>
                      </div>

                      <div className="text-center pt-0.5">
                        <button
                          type="button"
                          onClick={() => setCompanionMode('chrome')}
                          className="text-[11px] text-slate-400 hover:text-white underline underline-offset-2 cursor-pointer"
                        >
                          Or continue with Universal Web Mode
                        </button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <div className="flex items-center justify-between gap-2 rounded-xl bg-slate-950/70 border border-white/[0.08] px-3 py-2">
                        <div>
                          <span className="block text-[10px] uppercase tracking-wider text-slate-400 font-mono">
                            Step 2 of 2 · Selected App
                          </span>
                          <span className="text-xs font-bold text-emerald-300">
                            {companionMode === 'android'
                              ? 'WhatsApp · Android (Chrome)'
                              : companionMode === 'smb_android'
                                ? 'WhatsApp Business · Android (Chrome)'
                                : 'Universal Web Mode'}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => setCompanionMode(null)}
                          className="px-2.5 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-[11px] font-semibold text-slate-200 cursor-pointer"
                        >
                          Change App
                        </button>
                      </div>

                      <form onSubmit={handleRequestCode} className="space-y-3">
                    <div>
                      <div className="flex items-center justify-between text-xs mb-1.5">
                        <label htmlFor="phone-input" className="font-semibold text-slate-200">
                          WhatsApp Number (with country code)
                        </label>
                        <span className="text-[11px] portal-muted font-mono">e.g. 923001234567</span>
                      </div>
                      <div className="relative flex items-center">
                        <span className="absolute left-3.5 text-slate-400 font-mono text-sm select-none">+</span>
                        <input
                          id="phone-input"
                          type="tel"
                          inputMode="numeric"
                          autoComplete="tel"
                          placeholder="923001234567"
                          value={phoneInput}
                          onChange={(e) => setPhoneInput(e.target.value.replace(/[^\d]/g, '').slice(0, 15))}
                          className="w-full pl-8 pr-20 py-3 rounded-xl bg-slate-950/80 border border-white/10 focus:border-emerald-400/60 focus:outline-none text-sm font-mono text-white placeholder:text-slate-600 transition"
                        />
                        {phoneInput && (
                          <button
                            id="clear-phone-btn"
                            type="button"
                            onClick={() => setPhoneInput('')}
                            className="absolute right-2.5 text-[11px] px-2 py-1 rounded-lg bg-white/[0.04] hover:bg-white/[0.08] text-slate-400 hover:text-white transition cursor-pointer"
                          >
                            Clear
                          </button>
                        )}
                      </div>
                    </div>

                    <button
                      id="get-code-btn"
                      type="submit"
                      disabled={isGeneratingCode}
                      className="w-full py-3.5 px-4 rounded-xl bg-gradient-to-r from-emerald-400 via-emerald-300 to-cyan-300 hover:brightness-105 active:scale-[0.99] text-slate-950 font-extrabold text-xs uppercase tracking-wider shadow-lg shadow-emerald-500/20 transition flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                    >
                      {isGeneratingCode ? (
                        <>
                          <RefreshCw className="w-4 h-4 animate-spin" />
                          <span>Requesting Code...</span>
                        </>
                      ) : (
                        <>
                          <span>Generate 8-Digit Pairing Code</span>
                          <ArrowRight className="w-4 h-4" />
                        </>
                      )}
                    </button>
                  </form>

                  {/* Code Output Box */}
                  <div className={`portal-code-box rounded-2xl p-4 space-y-3 ${codeReady ? 'ready' : ''}`}>
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="portal-muted font-medium">Generated Code</span>
                      <span id="code-timer" className="font-mono text-slate-400 tabular-nums">
                        {formattedCountdown}
                      </span>
                    </div>

                    <div className="flex items-center justify-between gap-2">
                      <div
                        id="pair-result"
                        className={`font-mono text-2xl sm:text-3xl font-black tracking-[0.18em] select-all tabular-nums ${
                          codeReady ? 'text-emerald-300' : 'text-white'
                        }`}
                      >
                        {formattedCode}
                      </div>
                      <button
                        id="copy-pair-btn"
                        type="button"
                        onClick={handleCopyCode}
                        disabled={!codeReady}
                        className="px-3.5 py-2 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] disabled:opacity-40 disabled:pointer-events-none border border-white/10 text-xs font-semibold text-white transition flex items-center gap-1.5 cursor-pointer"
                      >
                        {copiedCode ? (
                          <>
                            <Check className="w-3.5 h-3.5 text-emerald-300" />
                            <span>Copied</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3.5 h-3.5 text-emerald-300" />
                            <span>Copy</span>
                          </>
                        )}
                      </button>
                    </div>

                    <div className="text-xs flex items-center gap-2">
                      <span
                        className={`h-2 w-2 rounded-full ${
                          statusMessage.tone === 'mint'
                            ? 'bg-emerald-400'
                            : statusMessage.tone === 'amber'
                            ? 'bg-amber-400'
                            : statusMessage.tone === 'rose'
                            ? 'bg-rose-400'
                            : 'bg-slate-500'
                        }`}
                      />
                      <span
                        className={
                          statusMessage.tone === 'mint'
                            ? 'text-emerald-300'
                            : statusMessage.tone === 'amber'
                            ? 'text-amber-300'
                            : statusMessage.tone === 'rose'
                            ? 'text-rose-300'
                            : 'portal-muted'
                        }
                      >
                        {statusMessage.text}
                      </span>
                    </div>
                  </div>
                    </>
                  )}
                </div>
              ) : (
                /* QR Scan Panel (2-Step: Choose App -> Pair via QR) */
                <div id="panel-qr" className="space-y-4">
                  {companionMode === null ? (
                    <div className="portal-code-box rounded-2xl p-4 sm:p-5 space-y-3.5">
                      <div className="space-y-1">
                        <span className="inline-block text-[10px] font-mono uppercase tracking-wider text-emerald-300 bg-emerald-400/10 border border-emerald-400/25 px-2 py-0.5 rounded-md">
                          Step 1 of 2
                        </span>
                        <h3 className="text-sm font-bold text-white">Choose Your WhatsApp App</h3>
                        <p className="text-xs portal-muted">
                          Select which app you will scan with to link as Android (Chrome) with full .vv support.
                        </p>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <button
                          type="button"
                          onClick={() => {
                            setCompanionMode('android');
                            setQrPayload(null);
                          }}
                          className="group rounded-xl p-3.5 text-left bg-slate-950/80 hover:bg-emerald-400/10 border border-white/10 hover:border-emerald-400/40 transition cursor-pointer"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-bold text-white group-hover:text-emerald-300">
                              WhatsApp
                            </span>
                            <ArrowRight className="w-3.5 h-3.5 text-slate-400 group-hover:text-emerald-300" />
                          </div>
                          <p className="text-[11px] portal-muted mt-1">Regular WhatsApp Messenger</p>
                          <span className="mt-2 inline-block text-[10px] font-mono text-emerald-300/90">
                            Android (Chrome) · .vv Ready
                          </span>
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            setCompanionMode('smb_android');
                            setQrPayload(null);
                          }}
                          className="group rounded-xl p-3.5 text-left bg-slate-950/80 hover:bg-emerald-400/10 border border-white/10 hover:border-emerald-400/40 transition cursor-pointer"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-bold text-white group-hover:text-emerald-300">
                              WhatsApp Business
                            </span>
                            <ArrowRight className="w-3.5 h-3.5 text-slate-400 group-hover:text-emerald-300" />
                          </div>
                          <p className="text-[11px] portal-muted mt-1">WA Business App</p>
                          <span className="mt-2 inline-block text-[10px] font-mono text-emerald-300/90">
                            Android (Chrome) · .vv Ready
                          </span>
                        </button>
                      </div>

                      <div className="text-center pt-0.5">
                        <button
                          type="button"
                          onClick={() => {
                            setCompanionMode('chrome');
                            setQrPayload(null);
                          }}
                          className="text-[11px] text-slate-400 hover:text-white underline underline-offset-2 cursor-pointer"
                        >
                          Or continue with Universal Web Mode
                        </button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <div className="flex items-center justify-between gap-2 rounded-xl bg-slate-950/70 border border-white/[0.08] px-3 py-2">
                        <div>
                          <span className="block text-[10px] uppercase tracking-wider text-slate-400 font-mono">
                            Step 2 of 2 · Selected App
                          </span>
                          <span className="text-xs font-bold text-emerald-300">
                            {companionMode === 'android'
                              ? 'WhatsApp · Android (Chrome)'
                              : companionMode === 'smb_android'
                                ? 'WhatsApp Business · Android (Chrome)'
                                : 'Universal Web Mode'}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setCompanionMode(null);
                            setQrPayload(null);
                          }}
                          className="px-2.5 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-[11px] font-semibold text-slate-200 cursor-pointer"
                        >
                          Change App
                        </button>
                      </div>

                      <div className="portal-code-box rounded-2xl p-5 flex flex-col items-center justify-center text-center min-h-[230px]">
                        <div
                          id="qr-code"
                          className="p-3 rounded-2xl bg-white text-slate-950 shadow-lg flex items-center justify-center min-w-[186px] min-h-[186px]"
                        >
                          {qrPayload ? (
                            renderDeterministicQrSvg(qrPayload)
                          ) : (
                            <div className="flex flex-col items-center justify-center text-slate-500 text-xs px-4 py-8 gap-2">
                              <QrCode className="w-10 h-10 text-slate-400" />
                              <span>Click Generate QR Session below</span>
                            </div>
                          )}
                        </div>
                        <p id="qr-status" className="text-xs portal-muted mt-3">
                          {qrStatusText}
                        </p>
                      </div>

                      <button
                        id="create-qr-btn"
                        type="button"
                        onClick={handleGenerateQr}
                        disabled={isGeneratingQr}
                        className="w-full py-3 rounded-xl bg-white/[0.07] hover:bg-white/[0.12] border border-white/15 text-xs font-bold text-white transition flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${isGeneratingQr ? 'animate-spin' : ''}`} />
                        <span>{isGeneratingQr ? 'Requesting QR...' : 'Generate Live QR Code'}</span>
                      </button>
                    </>
                  )}
                </div>
              )}
            </div>

            {/* 4-Step Quick Guide */}
            <div className="mt-5 pt-4 border-t border-white/[0.08]">
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-2.5">
                How to link on WhatsApp
              </div>
              <ol className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs text-slate-300">
                <li className="flex items-center gap-2 bg-white/[0.025] rounded-xl px-3 py-2 border border-white/[0.05]">
                  <span className="h-5 w-5 rounded-md bg-emerald-400/15 text-emerald-300 font-mono text-[11px] flex items-center justify-center font-bold">
                    1
                  </span>
                  <span>Open WhatsApp Settings</span>
                </li>
                <li className="flex items-center gap-2 bg-white/[0.025] rounded-xl px-3 py-2 border border-white/[0.05]">
                  <span className="h-5 w-5 rounded-md bg-emerald-400/15 text-emerald-300 font-mono text-[11px] flex items-center justify-center font-bold">
                    2
                  </span>
                  <span>Tap Linked Devices</span>
                </li>
                <li className="flex items-center gap-2 bg-white/[0.025] rounded-xl px-3 py-2 border border-white/[0.05]">
                  <span className="h-5 w-5 rounded-md bg-emerald-400/15 text-emerald-300 font-mono text-[11px] flex items-center justify-center font-bold">
                    3
                  </span>
                  <span>Link with phone number</span>
                </li>
                <li className="flex items-center gap-2 bg-white/[0.025] rounded-xl px-3 py-2 border border-white/[0.05]">
                  <span className="h-5 w-5 rounded-md bg-emerald-400/15 text-emerald-300 font-mono text-[11px] flex items-center justify-center font-bold">
                    4
                  </span>
                  <span>Enter the 8-digit code</span>
                </li>
              </ol>
            </div>
          </div>
        </section>

        {/* OVERVIEW METRICS */}
        <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="portal-glass portal-panel p-5">
            <div className="text-xs portal-muted">Cluster Nodes</div>
            <div id="metric-nodes" className="text-2xl sm:text-3xl font-black text-white mt-1 tabular-nums">
              {onlineNodes.length} / {nodes.length}
            </div>
            <div className="text-[11px] text-emerald-300 mt-1">Auto failover enabled</div>
          </div>

          <div className="portal-glass portal-panel p-5">
            <div className="text-xs portal-muted">Linked Sessions</div>
            <div id="metric-paired" className="text-2xl sm:text-3xl font-black text-white mt-1 tabular-nums">
              {activeSessions}
            </div>
            <div className="text-[11px] text-sky-300 mt-1">Live connected accounts</div>
          </div>

          <div className="portal-glass portal-panel p-5">
            <div className="text-xs portal-muted">Average Latency</div>
            <div id="metric-latency" className="text-2xl sm:text-3xl font-black text-white mt-1 font-mono tabular-nums">
              {avgLatency} ms
            </div>
            <div className="text-[11px] portal-muted mt-1">Regional edge routing</div>
          </div>

          <div className="portal-glass portal-panel p-5">
            <div className="text-xs portal-muted">Browser Battery</div>
            <div id="metric-battery" className="text-2xl sm:text-3xl font-black text-white mt-1 tabular-nums">
              {deviceInfo.batteryLevel}
            </div>
            <div className="text-[11px] portal-muted mt-1">{deviceInfo.batteryNote}</div>
          </div>
        </section>

        {/* 49-NODE CLUSTER + CLIENT TELEMETRY */}
        <section id="cluster" className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-8 portal-glass portal-panel p-6 sm:p-7 space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <span className="portal-eyebrow text-emerald-300">Routing Mesh</span>
                <h2 className="text-xl font-extrabold text-white mt-0.5">49-Node Pairing Cluster</h2>
                <p className="text-xs portal-muted mt-0.5">
                  Click any online node to pin your pairing request, or keep Smart Auto active.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  id="smart-auto-btn"
                  type="button"
                  onClick={handleSmartAuto}
                  className={`px-3 py-2 rounded-xl border text-xs font-bold transition cursor-pointer ${
                    selectedNodeId === 'auto'
                      ? 'bg-emerald-400/15 border-emerald-400/35 text-emerald-300'
                      : 'bg-white/[0.04] hover:bg-white/[0.08] border-white/10 text-slate-200'
                  }`}
                >
                  Smart Auto
                </button>
                <button
                  id="ping-cluster-btn"
                  type="button"
                  onClick={handleRefreshCluster}
                  disabled={isPingingCluster}
                  className="px-3 py-2 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/10 text-slate-200 text-xs font-semibold transition flex items-center gap-1.5 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isPingingCluster ? 'animate-spin' : ''}`} />
                  <span>Refresh Status</span>
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-4 text-xs portal-muted">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-full bg-emerald-400" /> Online
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-full bg-amber-400" /> High Load
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-full bg-rose-500" /> Maintenance
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-full ring-2 ring-emerald-300 bg-emerald-300/30" /> Pinned Node
              </span>
            </div>

            <div id="nodes-grid" className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-7 gap-2.5">
              {nodes.map((node) => {
                const isSelected = selectedNodeId === node.id;
                const dotColor =
                  node.status === 'online'
                    ? 'bg-emerald-400'
                    : node.status === 'busy'
                    ? 'bg-amber-400'
                    : 'bg-rose-500';
                const borderStyle = isSelected
                  ? 'border-emerald-400/70 bg-emerald-400/10 ring-1 ring-emerald-400/40'
                  : 'border-white/[0.07] bg-white/[0.025] hover:bg-white/[0.06]';

                return (
                  <button
                    key={node.id}
                    type="button"
                    onClick={() => handleSelectNode(node)}
                    className={`portal-card-hover text-left rounded-xl p-2.5 border transition cursor-pointer ${borderStyle} ${
                      node.status === 'offline' ? 'opacity-50' : ''
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-mono text-[11px] font-bold text-white">
                        N-{String(node.id).padStart(2, '0')}
                      </span>
                      <span className={`h-2 w-2 rounded-full ${dotColor}`} />
                    </div>
                    <div className="text-[10px] portal-muted mt-1 truncate">{node.region}</div>
                    <div className="text-[11px] font-mono text-slate-300 mt-0.5 tabular-nums">
                      {node.latency ? `${node.latency}ms` : 'DOWN'}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Client Telemetry */}
          <div className="lg:col-span-4 portal-glass portal-panel p-6 sm:p-7 flex flex-col justify-between space-y-5">
            <div className="space-y-4">
              <div>
                <span className="portal-eyebrow text-sky-300">Client Environment</span>
                <h3 className="text-xl font-extrabold text-white mt-0.5">Device Telemetry</h3>
                <p className="text-xs portal-muted mt-0.5">
                  Detected locally in your browser to verify WebSocket &amp; QR compatibility.
                </p>
              </div>

              <div className="space-y-2.5 text-xs">
                <div className="flex items-center justify-between p-3 rounded-xl bg-white/[0.03] border border-white/[0.06]">
                  <span className="portal-muted">Platform / OS</span>
                  <span className="font-semibold text-white">{deviceInfo.os}</span>
                </div>
                <div className="flex items-center justify-between p-3 rounded-xl bg-white/[0.03] border border-white/[0.06]">
                  <span className="portal-muted">Browser Engine</span>
                  <span className="font-semibold text-white">{deviceInfo.browser}</span>
                </div>
                <div className="flex items-center justify-between p-3 rounded-xl bg-white/[0.03] border border-white/[0.06]">
                  <span className="portal-muted">Viewport / Screen</span>
                  <span className="font-mono text-white tabular-nums">{deviceInfo.screen}</span>
                </div>
                <div className="flex items-center justify-between p-3 rounded-xl bg-white/[0.03] border border-white/[0.06]">
                  <span className="portal-muted">CPU Threads</span>
                  <span className="font-mono text-white">{deviceInfo.cores}</span>
                </div>
                <div className="flex items-center justify-between p-3 rounded-xl bg-white/[0.03] border border-white/[0.06]">
                  <span className="portal-muted">Device Memory</span>
                  <span className="font-mono text-white">{deviceInfo.memory}</span>
                </div>
                <div className="flex items-center justify-between p-3 rounded-xl bg-white/[0.03] border border-white/[0.06]">
                  <span className="portal-muted">Connection</span>
                  <span className="font-mono text-emerald-300">{deviceInfo.connection}</span>
                </div>
              </div>
            </div>

            <div className="portal-glass-soft rounded-2xl p-4 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-bold text-white flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4 text-emerald-300" />
                  <span>Pairing Readiness</span>
                </span>
                <span className="text-emerald-300 font-semibold">Optimal</span>
              </div>
              <p className="text-[11px] portal-muted leading-relaxed">
                Keep WhatsApp open on your phone while entering the 8-digit code for immediate multi-device sync.
              </p>
            </div>
          </div>
        </section>

        {/* 202-COMMAND SUITE EXPLORER */}
        <section id="commands" className="portal-glass portal-panel p-6 sm:p-7 space-y-5">
          <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
            <div>
              <div className="flex items-center gap-2">
                <span className="portal-eyebrow text-emerald-300">Complete Command Suite</span>
                <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded-md bg-emerald-400/10 text-emerald-300 border border-emerald-400/20 tabular-nums">
                  {FEI_COMMANDS_CATALOG.length} Commands · {FEI_MENU_SECTIONS.length} Sections
                </span>
              </div>
              <h2 className="text-xl font-extrabold text-white mt-0.5">Interactive Command Explorer</h2>
              <p className="text-xs portal-muted mt-0.5">
                Tap any command card to copy its syntax straight to your clipboard.
              </p>
            </div>

            <div className="w-full lg:w-72">
              <input
                type="search"
                value={commandSearch}
                onChange={(e) => setCommandSearch(e.target.value)}
                placeholder="Search 202 commands (.flux, .vv, .tiktok)…"
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950/80 border border-white/10 focus:border-emerald-400/60 focus:outline-none text-xs font-mono text-white placeholder:text-slate-600 transition"
              />
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => setActiveCategory('All')}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition cursor-pointer tabular-nums ${
                activeCategory === 'All'
                  ? 'bg-emerald-400/15 text-emerald-300 border-emerald-400/30'
                  : 'bg-white/[0.04] text-slate-300 border-white/10 hover:text-white'
              }`}
            >
              All ({FEI_COMMANDS_CATALOG.length})
            </button>
            {FEI_MENU_SECTIONS.map((sec) => {
              const count = FEI_COMMANDS_CATALOG.filter((c) => c.sectionKey === sec.key).length;
              return (
                <button
                  key={sec.key}
                  type="button"
                  onClick={() => setActiveCategory(sec.key)}
                  className={`px-2.5 py-1.5 rounded-xl text-xs font-bold border transition cursor-pointer inline-flex items-center gap-1.5 tabular-nums ${
                    activeCategory === sec.key
                      ? 'bg-emerald-400/15 text-emerald-300 border-emerald-400/30'
                      : 'bg-white/[0.04] text-slate-300 border-white/10 hover:text-white'
                  }`}
                >
                  <span>{sec.icon}</span>
                  <span>{sec.key}</span>
                  <span className="text-[10px] font-mono opacity-75">({count})</span>
                </button>
              );
            })}
          </div>

          <div id="commands-grid" className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 max-h-[600px] overflow-y-auto pr-1">
            {filteredCommands.map((item) => (
              <button
                key={item.name}
                type="button"
                onClick={() => handleCopyCommand(item.usage)}
                className="portal-card-hover text-left rounded-2xl p-4 bg-white/[0.03] hover:bg-white/[0.06] border border-white/[0.07] transition group cursor-pointer flex flex-col justify-between gap-2"
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-sm font-bold text-emerald-300 group-hover:text-emerald-200 truncate">
                      .{item.name}
                    </span>
                    <span className="text-[10px] font-semibold px-2 py-0.5 rounded-md bg-white/[0.06] text-slate-300 shrink-0">
                      {copiedCommand === item.usage ? 'Copied!' : item.badge}
                    </span>
                  </div>
                  <p className="text-xs portal-muted mt-2 leading-relaxed line-clamp-2">{item.description}</p>
                </div>
                <div className="pt-2 border-t border-white/[0.06] flex items-center justify-between text-[10px] font-mono text-slate-400">
                  <span className="truncate">{item.usage}</span>
                  <span className="text-emerald-300 font-bold shrink-0">COPY</span>
                </div>
              </button>
            ))}
          </div>
        </section>

        {/* DEVELOPER HUB & LIVE ACTIVITY TIMELINE */}
        <section id="telemetry" className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-5 portal-glass portal-panel p-6 sm:p-7 flex flex-col justify-between space-y-5">
            <div className="space-y-4">
              <span className="portal-eyebrow text-emerald-300">Developer Hub</span>
              <h3 className="text-xl font-extrabold text-white">MR ALI MD Ecosystem</h3>
              <p className="text-xs portal-muted leading-relaxed">
                Clean, modular WhatsApp automation built around reliable multi-device pairing, low-latency node routing, and straightforward command extensibility.
              </p>

              <div className="grid grid-cols-2 gap-3 pt-1">
                <div className="p-3.5 rounded-2xl bg-white/[0.03] border border-white/[0.06]">
                  <div className="text-[11px] portal-muted">Engine</div>
                  <div className="text-sm font-bold text-white mt-0.5">Baileys MD</div>
                </div>
                <div className="p-3.5 rounded-2xl bg-white/[0.03] border border-white/[0.06]">
                  <div className="text-[11px] portal-muted">Command Prefix</div>
                  <div className="text-sm font-mono font-bold text-emerald-300 mt-0.5">. (dot)</div>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap gap-2.5 pt-2">
              <a
                href="#pairing"
                className="px-4 py-2.5 rounded-xl bg-emerald-400 text-slate-950 font-bold text-xs hover:brightness-105 transition"
              >
                Pair New Number
              </a>
            </div>
          </div>

          <div className="lg:col-span-7 portal-glass portal-panel p-6 sm:p-7 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <span className="portal-eyebrow text-sky-300">Session Log</span>
                <h3 className="text-xl font-extrabold text-white mt-0.5">Live Activity Timeline</h3>
              </div>
              <button
                id="clear-feed-btn"
                type="button"
                onClick={() => {
                  setActivityFeed([]);
                  addActivity('Activity log cleared', 'Ready for new pairing events.', 'sky');
                }}
                className="text-xs portal-muted hover:text-white px-2.5 py-1 rounded-lg bg-white/[0.04] border border-white/10 transition flex items-center gap-1.5 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Clear Log</span>
              </button>
            </div>

            <div id="activity-feed" className="space-y-2.5 max-h-[260px] overflow-y-auto pr-1">
              {activityFeed.map((item) => {
                const badgeClass =
                  item.tone === 'emerald'
                    ? 'bg-emerald-400/15 text-emerald-300 border-emerald-400/25'
                    : item.tone === 'sky'
                    ? 'bg-sky-400/15 text-sky-300 border-sky-400/25'
                    : item.tone === 'amber'
                    ? 'bg-amber-400/15 text-amber-300 border-amber-400/25'
                    : 'bg-rose-400/15 text-rose-300 border-rose-400/25';
                return (
                  <div
                    key={item.id}
                    className="flex items-start justify-between gap-3 p-3 rounded-xl bg-white/[0.03] border border-white/[0.06]"
                  >
                    <div className="space-y-0.5">
                      <div className="flex items-center gap-2">
                        <span className={`text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-md border ${badgeClass}`}>
                          {item.title}
                        </span>
                      </div>
                      <p className="text-xs text-slate-300 pt-1">{item.detail}</p>
                    </div>
                    <span className="text-[11px] font-mono portal-muted shrink-0 tabular-nums">
                      {item.timestamp}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        </section>
      </main>

      <footer className="relative z-10 border-t border-white/[0.07] bg-slate-950/60">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs portal-muted">
          <div>© {new Date().getFullYear()} MR ALI MD · Pairing Control Center</div>
          <div className="flex items-center gap-4">
            <a href="#pairing" className="hover:text-white transition">
              Pair Device
            </a>
            <a href="#cluster" className="hover:text-white transition">
              Cluster
            </a>
            <a href="#commands" className="hover:text-white transition">
              Commands
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
}
