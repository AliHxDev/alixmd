import React, { useState, useEffect, useRef, useCallback } from 'react';
import QRCode from 'qrcode';
import {
  Activity,
  ArrowRight,
  BatteryCharging,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Copy,
  Cpu,
  Crown,
  HardDrive,
  KeyRound,
  Monitor,
  Phone,
  PlusCircle,
  QrCode,
  RefreshCw,
  Server,
  Shield,
  ShieldCheck,
  Shuffle,
  Sparkles,
  Terminal,
  Wifi,
  Zap,
  Compass,
  LayoutGrid,
} from 'lucide-react';
import {
  FEI_COMMANDS_CATALOG,
  FEI_MENU_SECTIONS,
  OWNER_PROFILE_IMAGE_URL,
  buildClusterNodes,
  computeClusterMetrics,
  detectCompletedPairingEvent,
  formatPortalPairingCode,
  getFeaturedMainCommands,
  type ActivePairAttempt,
  type ClusterNodeInfo,
  type PairedEventSnapshot,
} from '../utils/pairingPortal';
import type { BotStatus } from '../types';
import { apiFetch, buildMountedPath } from '../config/backendUrl';
import { sanitizePairingCode, normalizePairingCodeDraft, formatPairingCode, validatePhoneNumber } from '../utils/phone';
import { CommandsDirectoryPage } from './CommandsDirectoryPage';
import { Pairing2DScene } from './Pairing2DScene';
import { WhatsAppMenuCarousel } from './WhatsAppMenuCarousel';
import { FloatingContactBall } from './FloatingContactBall';

interface PairingPortalProps {
  status: BotStatus | null;
  onOpenAdmin: () => void;
  onOpenCreateBot?: () => void;
  onOpenStudio?: () => void;
  isAdminAuthenticated: boolean;
  activePage?: 'home' | 'commands';
  onNavigatePage?: (page: 'home' | 'commands') => void;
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

const POPULAR_FILTER_TABS = ['All', 'General', 'AI', 'Download', 'Group', 'Fun', 'Owner'] as const;
type PopularFilterTab = (typeof POPULAR_FILTER_TABS)[number];

export const PairingPortal: React.FC<PairingPortalProps> = ({
  status,
  onOpenAdmin,
  onOpenCreateBot,
  onOpenStudio,
  isAdminAuthenticated,
  activePage,
  onNavigatePage,
}) => {
  // Active page inside public portal ('home' = Pairing + 12 Main Commands, 'commands' = Full All-Commands Page)
  const [internalPage, setInternalPage] = useState<'home' | 'commands'>('home');
  const [openFaqIndex, setOpenFaqIndex] = useState<number | null>(0);
  const portalPage = activePage ?? internalPage;
  const setPortalPage = (nextPage: 'home' | 'commands') => {
    setInternalPage(nextPage);
    onNavigatePage?.(nextPage);
  };

  // Pairing mode tab ('pair' | 'qr')
  const [activeMode, setActiveMode] = useState<'pair' | 'qr'>('pair');

  // 8-digit pairing state
  const [phoneInput, setPhoneInput] = useState('');
  const [showCustomCodeInput, setShowCustomCodeInput] = useState(false);
  const [customPairCode, setCustomPairCode] = useState('');
  const [customCodeAdjustedNotice, setCustomCodeAdjustedNotice] = useState(false);
  const [isRequestingCode, setIsRequestingCode] = useState(false);
  const [showPairResult, setShowPairResult] = useState(false);
  const [pairCode, setPairCode] = useState('');
  const [pairDisplay, setPairDisplay] = useState('— — — —');
  const [pairTimerLabel, setPairTimerLabel] = useState('Waiting for API');
  const [pairStatusNote, setPairStatusNote] = useState(
    'Your real pairing code will appear here after the backend responds.'
  );

  // Step 1 of pairing: user chooses WhatsApp / WA Business before pairing step appears
  const [companionApp, setCompanionApp] = useState<'android' | 'smb_android' | null>(null);

  // Live QR state
  const [isRequestingQr, setIsRequestingQr] = useState(false);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [qrStatusNote, setQrStatusNote] = useState(
    'Open WhatsApp → Linked Devices → Link a Device → Scan QR.'
  );

  // Pairing completion celebration & "Pair Another Number" state
  const [activePairAttempt, setActivePairAttempt] = useState<ActivePairAttempt | null>(null);
  const [pairedSuccess, setPairedSuccess] = useState<PairedEventSnapshot | null>(null);
  const [pairAnotherMode, setPairAnotherMode] = useState<boolean>(false);

  // Real live multi-server cluster state (Primary + configured Heroku workers)
  const [nodes, setNodes] = useState<ClusterNodeInfo[]>(() =>
    buildClusterNodes({ baseLatencyMs: 24, activePairedCount: 0, maxLocalCapacity: 50 })
  );
  const [selectedNodeId, setSelectedNodeId] = useState<string>('auto');
  const [showServersDrawer, setShowServersDrawer] = useState<boolean>(true);
  const [clusterConnected, setClusterConnected] = useState<boolean>(true);
  const [isPingingCluster, setIsPingingCluster] = useState<boolean>(false);
  const [overridePairedCount, setOverridePairedCount] = useState<number | undefined>(undefined);

  // Popular commands quick filter & Full directory filter/search state
  const [popularFilter, setPopularFilter] = useState<PopularFilterTab>('All');
  const [selectedCategory, setSelectedCategory] = useState<string>('All');
  const [commandSearchQuery, setCommandSearchQuery] = useState<string>('');

  // Live Activity Console
  const [activityFeed, setActivityFeed] = useState<ActivityEntry[]>([]);

  // Live Browser & Device Diagnostics
  const [deviceInfo, setDeviceInfo] = useState<DeviceTelemetry>({
    os: 'Detecting…',
    browser: 'Detecting…',
    screen: '—',
    cores: 'Detecting…',
    ram: 'Detecting…',
    network: 'High-Speed',
    apiStatus: 'Live Synced',
    batteryPct: '100%',
    batterySub: 'Charging',
  });

  // Toast notification & server routing feedback
  const [toast, setToast] = useState<{
    message: string;
    type: 'success' | 'warn' | 'error';
  } | null>(null);
  const [serverRouteError, setServerRouteError] = useState<string | null>(null);
  const [routedNodeLabel, setRoutedNodeLabel] = useState<string | null>(null);

  const pairCountdownRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const feedContainerRef = useRef<HTMLDivElement | null>(null);
  const phoneInputRef = useRef<HTMLInputElement | null>(null);
  const routedNodeIdRef = useRef<string | null>(null);

  const logActivity = useCallback(
    (message: string, type: 'info' | 'success' | 'warn' | 'error' = 'info') => {
      const time = new Date().toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false,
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

  // Detect live browser & device specs
  useEffect(() => {
    const ua = navigator.userAgent || '';
    let os = 'Desktop';
    if (/Windows/i.test(ua)) os = 'Windows';
    else if (/Android/i.test(ua)) os = 'Android';
    else if (/iPhone|iPad|iPod/i.test(ua)) os = 'iOS';
    else if (/Mac OS X|Macintosh/i.test(ua)) os = 'macOS';
    else if (/Linux/i.test(ua)) os = 'Linux';

    let browser = 'Browser';
    if (/Edg\//i.test(ua)) browser = 'Edge';
    else if (/Firefox\//i.test(ua)) browser = 'Firefox';
    else if (/Chrome\//i.test(ua)) browser = 'Chrome';
    else if (/Safari\//i.test(ua)) browser = 'Safari';

    const screenRes =
      typeof window !== 'undefined' && window.screen
        ? `${window.screen.width} × ${window.screen.height}`
        : '1440 × 900';
    const cores = navigator.hardwareConcurrency
      ? `${navigator.hardwareConcurrency} Cores`
      : 'Multi-Core';
    const navAny = navigator as unknown as {
      deviceMemory?: number;
      connection?: { effectiveType?: string; type?: string };
      mozConnection?: { effectiveType?: string; type?: string };
      webkitConnection?: { effectiveType?: string; type?: string };
      getBattery?: () => Promise<{
        level?: number;
        charging?: boolean;
        addEventListener?: (event: string, cb: () => void) => void;
      }>;
    };
    const ram = navAny.deviceMemory ? `${navAny.deviceMemory} GB RAM` : 'Optimized';
    const conn = navAny.connection || navAny.mozConnection || navAny.webkitConnection;
    const network = conn ? String(conn.effectiveType || conn.type || '4G / LAN').toUpperCase() : 'Broadband';

    setDeviceInfo((prev) => ({
      ...prev,
      os,
      browser,
      screen: screenRes,
      cores,
      ram,
      network,
      apiStatus: 'Live Synced',
    }));

    if (typeof navAny.getBattery === 'function') {
      navAny
        .getBattery()
        .then((battery) => {
          const updateBattery = () => {
            const pct = Math.round((battery.level ?? 1) * 100);
            setDeviceInfo((prev) => ({
              ...prev,
              batteryPct: `${pct}%`,
              batterySub: battery.charging ? 'Charging' : 'On Battery',
            }));
          };
          updateBattery();
          battery.addEventListener?.('levelchange', updateBattery);
          battery.addEventListener?.('chargingchange', updateBattery);
        })
        .catch(() => {
          setDeviceInfo((prev) => ({
            ...prev,
            batteryPct: '100%',
            batterySub: 'AC Power',
          }));
        });
    } else {
      setDeviceInfo((prev) => ({
        ...prev,
        batteryPct: '100%',
        batterySub: 'AC Power',
      }));
    }
  }, []);

  // Load real live servers status from backend (Primary + configured Heroku workers)
  const loadClusterStatus = useCallback(
    async (silent = false) => {
      try {
        const res = await apiFetch('/api/cluster/status', {
          headers: { Accept: 'application/json' },
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        if (Array.isArray(data.nodes) && data.nodes.length > 0) {
          setNodes(data.nodes);
          // Preserve visitor's own server selection unless that server no longer exists
          setSelectedNodeId((prev) => {
            if (prev === 'auto') return 'auto';
            const exists = data.nodes.some((n: ClusterNodeInfo) => String(n.id) === String(prev));
            return exists ? prev : 'auto';
          });
        }
        if (typeof data.totalPaired === 'number') {
          setOverridePairedCount(data.totalPaired);
        }
        setClusterConnected(true);
        if (!silent) {
          const count = Array.isArray(data.nodes) ? data.nodes.length : 1;
          logActivity(
            `Live server cluster synced (${count} ${count === 1 ? 'server' : 'servers'} active).`,
            'success'
          );
        }
      } catch (err: unknown) {
        setClusterConnected(false);
        const msg = err instanceof Error ? err.message : 'Network error';
        if (!silent) {
          logActivity(`Cluster status retry notice: ${msg}`, 'warn');
        }
      }
    },
    [logActivity]
  );

  useEffect(() => {
    logActivity('MR ALI MD Pairing Studio initialized.', 'success');
    logActivity('Ready — enter your WhatsApp number or scan a live QR code.', 'info');
    loadClusterStatus(false);

    return () => {
      if (pairCountdownRef.current) clearInterval(pairCountdownRef.current);
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, [loadClusterStatus, logActivity]);

  const completePairingSuccess = useCallback(
    (matched: PairedEventSnapshot) => {
      if (pairCountdownRef.current) {
        clearInterval(pairCountdownRef.current);
        pairCountdownRef.current = null;
      }
      setActivePairAttempt(null);
      setPairAnotherMode(false);
      setPairedSuccess(matched);
      setShowPairResult(false);
      setPairCode('');
      setQrDataUrl(null);
      logActivity(
        `WhatsApp +${matched.phoneNumber} paired successfully via ${
          matched.method === 'qr' ? 'Live QR Scan' : '8-Digit Code'
        }!`,
        'success'
      );
      showToast(`+${matched.phoneNumber} paired successfully!`, 'success');
      loadClusterStatus(true);
    },
    [loadClusterStatus, logActivity, showToast]
  );

  // Detect pairing completion from parent status updates
  useEffect(() => {
    if (!activePairAttempt || pairedSuccess) return;
    const matched = detectCompletedPairingEvent(status, activePairAttempt);
    if (matched) {
      completePairingSuccess(matched);
    }
  }, [activePairAttempt, pairedSuccess, status, completePairingSuccess]);

  // Poll /api/pairing/status every 2.5s while a user is actively pairing (handles primary & secondary numbers)
  useEffect(() => {
    if (!activePairAttempt || pairedSuccess) return;
    let cancelled = false;

    const checkPairingStatus = async () => {
      try {
        const params = new URLSearchParams();
        if (activePairAttempt.targetPhone) {
          params.set('phone', activePairAttempt.targetPhone);
        }
        params.set('method', activePairAttempt.method);
        params.set('since', String(activePairAttempt.startedAt));
        if (routedNodeIdRef.current) {
          params.set('nodeId', routedNodeIdRef.current);
        }
        const res = await apiFetch(`/api/pairing/status?${params.toString()}`, {
          headers: { Accept: 'application/json' },
        });
        if (!res.ok || cancelled) return;
        const payload = await res.json().catch(() => null);
        const snap = payload?.data || payload;
        const matched = detectCompletedPairingEvent(snap, activePairAttempt);
        if (matched && !cancelled) {
          completePairingSuccess(matched);
          return;
        }
        const diag = snap?.pairingDiagnostic;
        if (diag && !cancelled) {
          if (diag.stage === 'code_entered') {
            setPairStatusNote(diag.message || 'Code entered on phone — completing WhatsApp handshake…');
          } else if (diag.stage === 'paired') {
            setPairStatusNote(diag.message || 'WhatsApp verified — syncing session…');
          } else if (
            diag.stage === 'companion_finish_error' ||
            diag.stage === 'stream_error' ||
            diag.stage === 'failure' ||
            diag.stage === 'timeout_after_code_entry'
          ) {
            if (pairCountdownRef.current) {
              clearInterval(pairCountdownRef.current);
              pairCountdownRef.current = null;
            }
            const errText =
              diag.message ||
              `WhatsApp rejected linking${diag.code ? ` (code ${diag.code})` : ''}. Please try QR scan or generate a fresh code.`;
            setActivePairAttempt(null);
            setPairCode('');
            setPairTimerLabel('Linking failed');
            setPairStatusNote(errText);
            logActivity(errText, 'error');
            showToast(errText, 'error');
          }
        }
      } catch {
        // Retry on next poll tick
      }
    };

    const maxPollDurationMs = activePairAttempt.method === 'qr' ? 130_000 : 185_000;
    const interval = setInterval(() => {
      if (Date.now() - activePairAttempt.startedAt > maxPollDurationMs) {
        if (pairCountdownRef.current) {
          clearInterval(pairCountdownRef.current);
          pairCountdownRef.current = null;
        }
        const expiredMsg =
          activePairAttempt.method === 'qr'
            ? 'QR session timed out. Please tap Generate Live QR Code again.'
            : 'Pairing timed out before WhatsApp confirmed linking. Tap Generate Code again to retry cleanly.';
        setActivePairAttempt(null);
        if (activePairAttempt.method === 'code') {
          setPairCode('');
          setPairTimerLabel('Timed out');
          setPairStatusNote(expiredMsg);
        } else {
          setQrStatusNote(expiredMsg);
        }
        return;
      }
      void checkPairingStatus();
    }, 2500);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [activePairAttempt, pairedSuccess, completePairingSuccess]);

  // Reset the pairing studio cleanly so the user can pair another WhatsApp number
  const handlePairAnotherNumber = useCallback(
    (targetMode: 'pair' | 'qr' = 'pair') => {
      if (pairCountdownRef.current) {
        clearInterval(pairCountdownRef.current);
        pairCountdownRef.current = null;
      }
      setPairAnotherMode(true);
      setPairedSuccess(null);
      setActivePairAttempt(null);
      setPhoneInput('');
      setCustomPairCode('');
      setShowPairResult(false);
      setPairCode('');
      setPairDisplay('— — — —');
      setPairTimerLabel('Waiting for API');
      setPairStatusNote('Your real pairing code will appear here after the backend responds.');
      setQrDataUrl(null);
      setQrStatusNote('Open WhatsApp → Linked Devices → Link a Device → Scan QR.');
      setActiveMode(targetMode);
      logActivity('Pairing studio reset — ready to link another WhatsApp number.', 'info');
      if (targetMode === 'pair') {
        setTimeout(() => {
          phoneInputRef.current?.focus();
        }, 80);
      }
    },
    [logActivity]
  );

  // Request real 8-digit Baileys pairing code
  const handleRequestPairingCode = async () => {
    const phoneValidation = validatePhoneNumber(phoneInput);
    if (!phoneValidation.valid || !phoneValidation.normalized) {
      showToast(
        phoneValidation.error || 'Enter a valid number with country code (e.g. 92..., 91..., 44..., 1..., 971...).',
        'warn'
      );
      phoneInputRef.current?.focus();
      return;
    }
    const cleanPhone = phoneValidation.normalized;

    // Pre-check manual server capacity before calling backend
    if (selectedNodeId && selectedNodeId !== 'auto') {
      const chosen = nodes.find((n) => String(n.id) === String(selectedNodeId));
      if (chosen) {
        const pairedCount = chosen.paired ?? 0;
        const free = Math.max(0, chosen.availableSlots ?? (chosen.maxCapacity - pairedCount));
        if (!chosen.online) {
          const msg = `${chosen.name} is offline. Please choose another server or switch to Smart Auto.`;
          setServerRouteError(msg);
          showToast(msg, 'error');
          return;
        }
        if (free <= 0) {
          const msg = `${chosen.name} is FULL (${pairedCount}/${chosen.maxCapacity} slots used). Please choose another server with free slots or switch to Smart Auto.`;
          setServerRouteError(msg);
          showToast(msg, 'error');
          return;
        }
      }
    }

    setServerRouteError(null);
    setRoutedNodeLabel(null);
    routedNodeIdRef.current = null;

    const cleanCustomCode = customPairCode
      .replace(/[^a-zA-Z0-9]/g, '')
      .toUpperCase()
      .slice(0, 8);

    const attemptStart = Date.now();
    setPairedSuccess(null);
    setActivePairAttempt({
      startedAt: attemptStart,
      method: 'code',
      targetPhone: cleanPhone,
      wasConnectedAtStart: Boolean(status?.connected),
    });

    setIsRequestingCode(true);
    setShowPairResult(true);
    setPairCode('');
    setPairDisplay('···· ····');
    setPairStatusNote('Connecting to WhatsApp servers (takes 5–15s)…');
    setPairTimerLabel('Connecting');

    try {
      const payload: Record<string, string> = {
        phone: cleanPhone,
        nodeId: selectedNodeId || 'auto',
        mode: companionApp || 'android',
      };
      if (cleanCustomCode.length >= 4) {
        payload.customCode = sanitizePairingCode(cleanCustomCode);
      }

      const controller = new AbortController();
      const fetchTimer = setTimeout(() => controller.abort(), 48_000);
      let res: Response;
      try {
        res = await apiFetch('/api/pair/code', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
          },
          body: JSON.stringify(payload),
          signal: controller.signal,
        });
      } catch (fetchErr: any) {
        if (fetchErr?.name === 'AbortError') {
          throw new Error('WhatsApp pairing server took too long to respond. Please retry.');
        }
        throw fetchErr;
      } finally {
        clearTimeout(fetchTimer);
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.success === false) {
        const errMsg = data.message || data.error || `Server error (${res.status})`;
        if (res.status === 409 || data.code === 'SERVER_FULL' || data.code === 'CLUSTER_FULL') {
          setServerRouteError(errMsg);
          void loadClusterStatus(true);
        }
        throw new Error(errMsg);
      }

      const rawCode = String(data.code || data.data?.pairingCode || '')
        .replace(/[^a-z0-9]/gi, '')
        .toUpperCase();

      if (rawCode.length !== 8) {
        throw new Error('The server did not return a valid 8-character pairing code.');
      }

      const assignedNode = String(data.node || data.data?.node || 'Server 1 (Primary)');
      const assignedNodeId = String(data.routedNodeId || data.data?.routedNodeId || '1');
      setRoutedNodeLabel(assignedNode);
      routedNodeIdRef.current = assignedNodeId;

      setPairCode(rawCode);
      setPairDisplay(formatPortalPairingCode(rawCode));
      setPairStatusNote(
        `Routed via ${assignedNode} — Open WhatsApp → Linked Devices → Link a Device → Link with phone number instead.`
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
          setActivePairAttempt(null);
          setPairStatusNote('Pairing code expired. Tap Generate Code to get a fresh one.');
          if (pairCountdownRef.current) {
            clearInterval(pairCountdownRef.current);
            pairCountdownRef.current = null;
          }
        }
      };
      tick();
      pairCountdownRef.current = setInterval(tick, 1000);

      logActivity(
        `Pairing code [${formatPortalPairingCode(rawCode)}] generated via ${assignedNode} for +${cleanPhone}.`,
        'success'
      );
      showToast(`Code ready on ${assignedNode}`, 'success');
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Unable to create pairing session.';
      setActivePairAttempt(null);
      setPairDisplay('— — — —');
      setPairTimerLabel('Request failed');
      setPairStatusNote(msg);
      logActivity(`Pairing request failed: ${msg}`, 'error');
      showToast(msg, 'error');
    } finally {
      setIsRequestingCode(false);
    }
  };

  // Request live QR code from real backend (supports Manual Server & Smart Auto least-paired)
  const handleCreateQrSession = async () => {
    if (selectedNodeId && selectedNodeId !== 'auto') {
      const chosen = nodes.find((n) => String(n.id) === String(selectedNodeId));
      if (chosen) {
        const pairedCount = chosen.paired ?? 0;
        const free = Math.max(0, chosen.availableSlots ?? (chosen.maxCapacity - pairedCount));
        if (!chosen.online) {
          const msg = `${chosen.name} is offline. Please choose another server or switch to Smart Auto.`;
          setServerRouteError(msg);
          showToast(msg, 'error');
          return;
        }
        if (free <= 0) {
          const msg = `${chosen.name} is FULL (${pairedCount}/${chosen.maxCapacity} slots used). Please choose another server with free slots or switch to Smart Auto.`;
          setServerRouteError(msg);
          showToast(msg, 'error');
          return;
        }
      }
    }

    setServerRouteError(null);
    setRoutedNodeLabel(null);
    routedNodeIdRef.current = null;

    const attemptStart = Date.now();
    setPairedSuccess(null);
    setActivePairAttempt({
      startedAt: attemptStart,
      method: 'qr',
      targetPhone: null,
      wasConnectedAtStart: Boolean(status?.connected),
    });

    setIsRequestingQr(true);
    setQrStatusNote('Generating a fresh QR session from MR ALI MD backend…');

    try {
      const qrController = new AbortController();
      const qrFetchTimer = setTimeout(() => qrController.abort(), 32_000);
      let res: Response;
      try {
        res = await apiFetch('/api/pair/qr', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
          },
          body: JSON.stringify({ nodeId: selectedNodeId || 'auto', mode: companionApp || 'android' }),
          signal: qrController.signal,
        });
      } catch (fetchErr: any) {
        if (fetchErr?.name === 'AbortError') {
          throw new Error('WhatsApp QR handshake timed out. Please retry.');
        }
        throw fetchErr;
      } finally {
        clearTimeout(qrFetchTimer);
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.success === false) {
        const errMsg = data.message || data.error || `Server error (${res.status})`;
        if (res.status === 409 || data.code === 'SERVER_FULL' || data.code === 'CLUSTER_FULL') {
          setServerRouteError(errMsg);
          void loadClusterStatus(true);
        }
        throw new Error(errMsg);
      }

      const qrPayload = data.qr || data.data?.qr;
      if (!qrPayload || typeof qrPayload !== 'string') {
        throw new Error('The server did not return a valid QR payload.');
      }

      const assignedNode = String(data.node || data.data?.node || 'Server 1 (Primary)');
      const assignedNodeId = String(data.routedNodeId || data.data?.routedNodeId || '1');
      setRoutedNodeLabel(assignedNode);
      routedNodeIdRef.current = assignedNodeId;

      const dataUrl = await QRCode.toDataURL(qrPayload, {
        width: 204,
        margin: 1,
        color: {
          dark: '#0f172a',
          light: '#ffffff',
        },
        errorCorrectionLevel: 'M',
      });

      setQrDataUrl(dataUrl);
      const expiry =
        Number(data.expiresIn) > 0 ? ` Expires in ${Number(data.expiresIn)} seconds.` : '';
      setQrStatusNote(`Routed via ${assignedNode} — Scan in WhatsApp → Linked Devices → Link a Device.${expiry}`);
      logActivity(`Live QR session generated via ${assignedNode}.`, 'success');
      showToast(`Live QR ready on ${assignedNode}`, 'success');
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Unable to create QR session.';
      setActivePairAttempt(null);
      setQrStatusNote(msg);
      logActivity(`QR session failed: ${msg}`, 'error');
      showToast(msg, 'error');
    } finally {
      setIsRequestingQr(false);
    }
  };

  // Select manual cluster server (explicit error if server is FULL 50/50 or OFFLINE)
  const handleSelectNode = async (node: ClusterNodeInfo) => {
    if (node.online !== true) {
      const msg = `${node.name} is offline. Please choose an online server or switch to Smart Auto.`;
      setServerRouteError(msg);
      logActivity(msg, 'error');
      showToast(msg, 'error');
      return;
    }

    const pairedCount = node.paired ?? 0;
    const freeSlots = Math.max(0, node.availableSlots ?? (node.maxCapacity - pairedCount));
    if (freeSlots <= 0) {
      const msg = `${node.name} is FULL (${pairedCount}/${node.maxCapacity} slots used). Please choose another server with free slots or switch to Smart Auto.`;
      setServerRouteError(msg);
      logActivity(msg, 'error');
      showToast(msg, 'error');
      return;
    }

    try {
      const res = await apiFetch('/api/cluster/route', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'manual', nodeId: String(node.id) }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.success === false) {
        const errMsg = data.message || data.error || 'Routing update failed';
        setServerRouteError(errMsg);
        if (res.status === 409 || data.code === 'SERVER_FULL') {
          void loadClusterStatus(true);
        }
        throw new Error(errMsg);
      }

      setServerRouteError(null);
      setSelectedNodeId(String(node.id));
      logActivity(
        `Selected ${node.name} (${node.paired}/${node.maxCapacity} paired · ${freeSlots} free).`,
        'success'
      );
      showToast(`Selected ${node.name} (${freeSlots} free slots)`, 'success');
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Routing update failed';
      logActivity(`Unable to select server: ${msg}`, 'error');
      showToast(msg, 'error');
    }
  };

  // Enable Smart Auto Load-Balancer (always picks server with fewest paired numbers)
  const handleSmartAutoRoute = async () => {
    setServerRouteError(null);
    try {
      const res = await apiFetch('/api/cluster/route', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'auto' }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.message || 'Routing update failed');

      setSelectedNodeId('auto');
      logActivity('Smart Auto enabled — will route to the server with fewest paired numbers.', 'success');
      showToast('Smart Auto enabled (fewest paired)', 'success');
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Auto routing failed';
      logActivity(`Auto routing failed: ${msg}`, 'error');
      showToast(msg, 'error');
    }
  };

  const handleServerDropdownChange = (value: string) => {
    if (value === 'auto') {
      void handleSmartAutoRoute();
      return;
    }
    const target = nodes.find((n) => String(n.id) === String(value));
    if (target) {
      void handleSelectNode(target);
    }
  };

  // Ping & refresh live servers cluster
  const handlePingCluster = async () => {
    setIsPingingCluster(true);
    try {
      const res = await apiFetch('/api/cluster/ping', {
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
      logActivity('Edge cluster ping refresh completed.', 'success');
      showToast('Cluster latencies refreshed', 'success');
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Cluster refresh failed';
      logActivity(`Cluster refresh failed: ${msg}`, 'error');
      showToast(msg, 'error');
    } finally {
      setIsPingingCluster(false);
    }
  };

  const clusterMetrics = computeClusterMetrics(nodes, overridePairedCount);
  const featuredMainCommands = getFeaturedMainCommands(FEI_COMMANDS_CATALOG);

  const visiblePopularCommands =
    popularFilter === 'All'
      ? featuredMainCommands
      : FEI_COMMANDS_CATALOG.filter(
          (cmd) => cmd.sectionKey.toLowerCase() === popularFilter.toLowerCase()
        ).slice(0, 12);

  const isBotConnected = status?.connected ?? false;

  // Privacy-first: ONLY show the paired success card for THIS visitor's own completed pairing attempt.
  // Never display another user's phone number from global server status.
  const displayedPairedSuccess: PairedEventSnapshot | null = pairAnotherMode ? null : pairedSuccess;

  const openCommandsPage = (section: string = 'All') => {
    setSelectedCategory(section);
    setPortalPage('commands');
    if (typeof window !== 'undefined') {
      window.scrollTo(0, 0);
    }
  };

  const openHomePage = () => {
    setPortalPage('home');
    if (typeof window !== 'undefined') {
      window.scrollTo(0, 0);
    }
  };

  const handleCopyCommand = async (usage: string) => {
    const ok = await copyText(usage, `Copied: ${usage}`);
    if (ok) logActivity(`Copied command: ${usage}`, 'info');
  };

  return (
    <div className="min-h-[100dvh] portal-ali-bg text-slate-900 relative overflow-x-clip selection:bg-blue-600/20 selection:text-blue-950">
      {/* Subtle 2D Floating Vector Geometric Backdrop (desktop/tablet only for crisp mobile framing) */}
      <div className="hidden sm:block fixed inset-0 pointer-events-none overflow-hidden z-0" aria-hidden="true">
        <svg
          className="absolute -left-10 top-24 w-44 h-44 text-blue-500/15 anim-2d-bg-shape-1"
          viewBox="0 0 160 160"
          fill="none"
        >
          <circle cx="80" cy="80" r="56" stroke="currentColor" strokeWidth="2.5" strokeDasharray="8 10" />
          <rect x="64" y="64" width="32" height="32" rx="8" fill="currentColor" opacity="0.45" transform="rotate(18 80 80)" />
        </svg>
        <svg
          className="absolute -right-8 top-44 w-48 h-48 text-indigo-500/15 anim-2d-bg-shape-2"
          viewBox="0 0 180 180"
          fill="none"
        >
          <polygon points="90,18 158,136 22,136" stroke="currentColor" strokeWidth="2.5" strokeLinejoin="round" />
          <circle cx="90" cy="96" r="14" fill="#f59e0b" opacity="0.28" />
        </svg>
        <svg
          className="absolute left-12 bottom-24 w-32 h-32 text-amber-500/20 anim-2d-bg-shape-2"
          viewBox="0 0 120 120"
          fill="none"
        >
          <path d="M60 18V102M18 60H102" stroke="currentColor" strokeWidth="4" strokeLinecap="round" />
          <circle cx="60" cy="60" r="36" stroke="#2563eb" strokeOpacity="0.25" strokeWidth="2" strokeDasharray="6 8" />
        </svg>
      </div>

      {portalPage === 'commands' ? (
        <div className="relative z-10">
          <CommandsDirectoryPage
            selectedCategory={selectedCategory}
            onSelectCategory={setSelectedCategory}
            searchQuery={commandSearchQuery}
            onSearchChange={setCommandSearchQuery}
            onCopyCommand={handleCopyCommand}
            onBackToDashboard={openHomePage}
            onOpenAdmin={onOpenAdmin}
            isAdminAuthenticated={isAdminAuthenticated}
          />
        </div>
      ) : (
        <div id="top" className="min-h-[100dvh] flex flex-col relative z-10">
          {/* 1. Original Full-Width Sticky Glass Topbar + Mobile Quick-Nav */}
          <header className="sticky top-0 z-30 border-b border-slate-200/80 bg-white/95 backdrop-blur-md">
            <div className="portal-container px-3 sm:px-6 h-14 sm:h-16 flex items-center justify-between gap-2 sm:gap-6">
              {/* Zone 1: Brand + Squircle Portrait */}
              <a
                href="#top"
                className="flex items-center gap-2 sm:gap-3 min-w-0 whitespace-nowrap shrink group"
                aria-label="AliXBot — by Ali Gillani Pairing Studio"
              >
                <div className="vip-portrait-frame !rounded-xl !p-[2px] shrink-0">
                  <img
                    id="header-owner-avatar"
                    src={OWNER_PROFILE_IMAGE_URL}
                    alt="AliXBot — by Ali Gillani"
                    referrerPolicy="no-referrer"
                    className="h-8 w-8 sm:h-9 sm:w-9 rounded-[9px] sm:rounded-[10px] object-cover object-top block bg-white"
                  />
                </div>
                <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
                  <span className="text-sm sm:text-base font-extrabold tracking-tight text-slate-900">
                    AliXBot <span className="text-blue-700">· Ali Gillani</span>
                  </span>
                </div>
              </a>

              {/* Zone 2: Clean Inline Desktop Navigation */}
              <nav
                className="hidden md:flex items-center gap-6 text-xs font-semibold text-slate-600"
                aria-label="Primary navigation"
              >
                <a href="#pairing" className="hover:text-blue-700 transition-colors whitespace-nowrap shrink-0">
                  Pair Bot
                </a>
                <a
                  href={buildMountedPath('/create')}
                  onClick={(e) => {
                    if (onOpenCreateBot) {
                      e.preventDefault();
                      onOpenCreateBot();
                    }
                  }}
                  className="hover:text-blue-700 font-bold text-slate-900 transition-colors whitespace-nowrap shrink-0"
                >
                  Create Own Bot
                </a>
                <a href="#how-to-create" className="hover:text-blue-700 transition-colors whitespace-nowrap shrink-0">
                  How to Create
                </a>
                <a href="#features" className="hover:text-blue-700 transition-colors whitespace-nowrap shrink-0">
                  Features
                </a>
                <button
                  type="button"
                  onClick={() => openCommandsPage('All')}
                  className="text-blue-700 hover:text-indigo-700 font-bold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  All {FEI_COMMANDS_CATALOG.length} Commands
                </button>
              </nav>

              {/* Zone 3: Primary CTA Action */}
              <div className="flex items-center gap-2 shrink-0">
                <a
                  href={buildMountedPath('/studio')}
                  onClick={(e) => {
                    if (onOpenStudio) {
                      e.preventDefault();
                      onOpenStudio();
                    } else if (onOpenCreateBot) {
                      e.preventDefault();
                      onOpenCreateBot();
                    }
                  }}
                  className="sigma-primary-btn px-3.5 py-2 rounded-xl text-xs font-extrabold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 shadow-sm"
                >
                  <Sparkles className="w-3.5 h-3.5 text-emerald-300" />
                  <span>Open Studio</span>
                </a>
              </div>
            </div>

            {/* Mobile Quick Navigation Strip */}
            <nav
              className="md:hidden border-t border-slate-100 bg-slate-50/85 px-3.5 py-2 flex items-center justify-between gap-3 overflow-x-auto no-scrollbar text-[11px] font-semibold text-slate-600"
              aria-label="Mobile quick navigation"
            >
              <a href="#pairing" className="hover:text-blue-700 whitespace-nowrap shrink-0 py-0.5">
                Pair Bot
              </a>
              <a
                href={buildMountedPath('/create')}
                onClick={(e) => {
                  if (onOpenCreateBot) {
                    e.preventDefault();
                    onOpenCreateBot();
                  }
                }}
                className="text-indigo-700 font-extrabold whitespace-nowrap shrink-0 py-0.5"
              >
                Create Own Bot
              </a>
              <a href="#how-to-create" className="hover:text-blue-700 whitespace-nowrap shrink-0 py-0.5">
                How to Create
              </a>
              <a href="#features" className="hover:text-blue-700 whitespace-nowrap shrink-0 py-0.5">
                Features
              </a>
              <button
                type="button"
                onClick={() => openCommandsPage('All')}
                className="text-blue-700 font-bold whitespace-nowrap shrink-0 py-0.5 cursor-pointer"
              >
                {FEI_COMMANDS_CATALOG.length} Cmds →
              </button>
            </nav>
          </header>

          {/* Main Workspace Container */}
          <main className="portal-container px-3 sm:px-6 py-4 sm:py-7 space-y-4 sm:space-y-6 flex-1">
            {/* 2. Original 2-Column Split Hero: Founder Identity Left + Animated 2D Pairing Studio Right */}
            <section
              id="pairing"
              className="portal-surface-card portal-hero-grid anim-2d-enter rounded-2xl sm:rounded-[24px] p-4 sm:p-7 lg:p-8"
            >
              {/* Left Column: Brand Headline, VIP Founder Card, Guided Steps */}
              <div className="space-y-4 sm:space-y-5 min-w-0">
                <div className="inline-flex items-center gap-2 text-[11px] sm:text-xs font-bold text-blue-700 max-w-full">
                  <span className="break-words leading-snug">
                    {isBotConnected
                      ? '24/7 Cloud Online · AliXBot — by Ali Gillani (Ali MD Bot)'
                      : 'Free WhatsApp MD Bot · AliXBot by Ali Gillani · alixbot.site'}
                  </span>
                </div>

                <div className="space-y-2">
                  <h1 className="portal-hero-title font-extrabold text-slate-900">
                    AliXBot — <span className="text-blue-700">Ali Gillani WhatsApp MD Bot</span> Free.
                  </h1>
                  <p className="portal-hero-lead text-slate-600">
                    Pair Ali MD Bot (MR ALI MD) free in seconds using an 8-digit pairing code or live QR scanner, or create your own custom WhatsApp MD Bot for free in AliXBot Studio.
                  </p>
                </div>

                {/* Bespoke Ali Gillani VIP Founder Card (Zero truncation on mobile) */}
                <div
                  id="vip-owner-card"
                  className="card-2d-lift rounded-2xl border border-blue-100 bg-gradient-to-br from-blue-50/75 via-white to-amber-50/45 p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="relative shrink-0">
                      <div className="vip-portrait-frame">
                        <img
                          id="vip-owner-avatar"
                          src={OWNER_PROFILE_IMAGE_URL}
                          alt="AliXBot — by Ali Gillani Official Logo"
                          referrerPolicy="no-referrer"
                          className="h-12 w-12 sm:h-14 sm:w-14 rounded-[14px] sm:rounded-[15px] object-cover object-top block bg-white"
                        />
                      </div>
                      <span
                        className="absolute -bottom-0.5 -right-0.5 h-3.5 w-3.5 rounded-full bg-emerald-500 ring-2 ring-white"
                        aria-hidden="true"
                      />
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <h2 className="text-sm font-extrabold text-slate-900">Ali Gillani</h2>
                        <CheckCircle2 className="w-4 h-4 text-blue-600 shrink-0" />
                      </div>
                      <p className="text-xs font-medium text-slate-600 leading-snug">
                        Creator · AliXBot (MR ALI MD)
                      </p>
                      <p className="text-[11px] text-amber-700 font-semibold mt-0.5 leading-snug">
                        Free WhatsApp MD Bot &amp; Studio
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => openCommandsPage('All')}
                    className="w-full sm:w-auto text-center rounded-xl border border-blue-200 bg-white px-3 py-2 text-xs font-bold text-blue-700 hover:bg-blue-50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                  >
                    {FEI_COMMANDS_CATALOG.length} Commands →
                  </button>
                </div>

                {/* Clean 3-Step Animated Quick Guide (Responsive CSS Grid stacking on <=380px) */}
                <div className="portal-steps-grid pt-0.5">
                  {[
                    { num: '01', label: 'Enter Number' },
                    { num: '02', label: 'Get 8-Digit Code' },
                    { num: '03', label: 'Link WhatsApp' },
                  ].map((s) => (
                    <div
                      key={s.num}
                      className="portal-step-card card-2d-lift rounded-xl border border-slate-200/80 bg-slate-50/75 px-3 py-2 sm:py-2.5 min-w-0"
                    >
                      <span className="font-mono text-[10px] font-bold text-blue-700 shrink-0 block">{s.num}</span>
                      <p className="text-xs font-bold text-slate-800 sm:mt-0.5 leading-snug">
                        {s.label}
                      </p>
                    </div>
                  ))}
                </div>
              </div>

              {/* Right Column: Dedicated Recessed Animated 2D Pairing Studio */}
              <div className="rounded-2xl border border-slate-200/85 bg-slate-50/80 p-3.5 sm:p-5 space-y-3.5 sm:space-y-4 min-w-0">
                {/* Live 2D Animated Vector Pairing Bridge */}
                <Pairing2DScene
                  activeMode={activeMode}
                  isBusy={isRequestingCode || isRequestingQr}
                  isConnected={Boolean(displayedPairedSuccess) || isBotConnected}
                  hasActiveCode={Boolean(pairCode)}
                />

                {displayedPairedSuccess ? (
                  <div
                    id="pair-success-card"
                    role="status"
                    aria-live="polite"
                    className="rounded-2xl border border-emerald-200/90 bg-gradient-to-br from-emerald-50/90 via-white to-blue-50/45 p-4 sm:p-5 space-y-4 shadow-sm"
                  >
                    {/* Celebratory Verified Header */}
                    <div className="flex items-start gap-3.5">
                      <div className="h-12 w-12 rounded-2xl bg-emerald-600 text-white grid place-items-center shrink-0 shadow-md shadow-emerald-600/25">
                        <CheckCircle2 className="w-6 h-6" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="inline-flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wider text-emerald-700">
                          <Sparkles className="w-3.5 h-3.5" />
                          <span>WhatsApp Connected</span>
                        </div>
                        <h3 className="text-base sm:text-lg font-extrabold text-slate-900 leading-tight mt-0.5">
                          Number Paired Successfully!
                        </h3>
                        <p className="text-xs text-slate-600 mt-0.5 leading-relaxed">
                          Your WhatsApp bot is now live and running 24/7 on cloud servers.
                        </p>
                      </div>
                    </div>

                    {/* Paired Device Summary Strip */}
                    <div className="rounded-xl border border-emerald-200/80 bg-white px-3.5 py-3 flex flex-wrap items-center justify-between gap-2.5">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className="h-9 w-9 rounded-xl bg-emerald-50 border border-emerald-200/80 grid place-items-center shrink-0">
                          <Phone className="w-4 h-4 text-emerald-700" />
                        </div>
                        <div className="min-w-0">
                          <p
                            id="paired-phone-number"
                            className="font-mono text-sm sm:text-base font-extrabold text-slate-900 tabular-nums truncate"
                          >
                            {/^\d+$/.test(displayedPairedSuccess.phoneNumber)
                              ? `+${displayedPairedSuccess.phoneNumber}`
                              : displayedPairedSuccess.phoneNumber}
                          </p>
                          <p className="text-[11px] font-medium text-slate-500 truncate">
                            {displayedPairedSuccess.displayName
                              ? `${displayedPairedSuccess.displayName} · `
                              : ''}
                            {displayedPairedSuccess.method === 'qr'
                              ? 'Linked via Live QR Scan'
                              : 'Linked via 8-Digit Code'}
                          </p>
                        </div>
                      </div>
                      <span className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-50 border border-emerald-200 px-2.5 py-1 text-[11px] font-bold text-emerald-700 whitespace-nowrap">
                        <span className="h-2 w-2 rounded-full bg-emerald-500 animate-pulse" />
                        Online 24/7
                      </span>
                    </div>

                    {/* Quick Test Tip */}
                    <div className="rounded-xl border border-blue-100 bg-blue-50/75 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
                      <p className="text-xs text-slate-700 leading-snug">
                        Send <code className="font-mono font-extrabold text-blue-700">.menu</code> in any WhatsApp chat to test your bot.
                      </p>
                      <button
                        type="button"
                        onClick={() => copyText('.menu', 'Copied .menu command!')}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-white border border-blue-200 px-2.5 py-1 text-[11px] font-bold text-blue-700 hover:bg-blue-100/60 transition-colors cursor-pointer shrink-0"
                      >
                        <Copy className="w-3 h-3" />
                        <span>Copy .menu</span>
                      </button>
                    </div>

                    {/* Primary Action: Pair Another Number */}
                    <div className="space-y-2 pt-0.5">
                      <button
                        id="pair-another-number-btn"
                        type="button"
                        onClick={() => handlePairAnotherNumber('pair')}
                        className="portal-cobalt-btn btn-2d-shimmer w-full rounded-xl px-5 py-3.5 text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap"
                      >
                        <PlusCircle className="w-4 h-4" />
                        <span>Pair Another Number</span>
                      </button>

                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => handlePairAnotherNumber('qr')}
                          className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-700 hover:border-blue-300 hover:text-blue-700 hover:bg-blue-50/40 transition-colors inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
                        >
                          <QrCode className="w-3.5 h-3.5 text-blue-600" />
                          <span>Pair via QR</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => openCommandsPage('All')}
                          className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-700 hover:border-blue-300 hover:text-blue-700 hover:bg-blue-50/40 transition-colors inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
                        >
                          <Terminal className="w-3.5 h-3.5 text-blue-600" />
                          <span>All Commands</span>
                        </button>
                      </div>
                    </div>
                  </div>
                ) : (
                  <>
                {/* Segmented Method Switcher */}
                <div
                  className="grid grid-cols-2 gap-1.5 rounded-xl bg-white border border-slate-200/90 p-1"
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
                    className={`inline-flex items-center justify-center gap-2 rounded-lg px-3.5 py-2.5 text-xs sm:text-sm font-bold cursor-pointer transition-all whitespace-nowrap ${
                      activeMode === 'pair'
                        ? 'portal-cobalt-btn'
                        : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'
                    }`}
                  >
                    <KeyRound className="w-4 h-4" />
                    <span>8-Digit Code</span>
                  </button>
                  <button
                    id="tab-qr"
                    type="button"
                    role="tab"
                    aria-selected={activeMode === 'qr'}
                    aria-controls="panel-qr"
                    onClick={() => setActiveMode('qr')}
                    className={`inline-flex items-center justify-center gap-2 rounded-lg px-3.5 py-2.5 text-xs sm:text-sm font-bold cursor-pointer transition-all whitespace-nowrap ${
                      activeMode === 'qr'
                        ? 'portal-cobalt-btn'
                        : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'
                    }`}
                  >
                    <QrCode className="w-4 h-4" />
                    <span>Live QR Scan</span>
                  </button>
                </div>

                {/* Target Server Picker: Smart Auto (Fewest Paired) or Manual Server Selection */}
                <div className="rounded-xl border border-slate-200/90 bg-slate-50/90 p-2.5 sm:p-3 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor="pairing-server-select"
                      className="inline-flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wider text-slate-600"
                    >
                      <Server className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                      <span>Pairing Server</span>
                    </label>
                    <span className="font-mono text-[10px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200/80 px-2 py-0.5 rounded-md tabular-nums">
                      {clusterMetrics.availableSlots} free slots
                    </span>
                  </div>
                  <select
                    id="pairing-server-select"
                    value={selectedNodeId}
                    onChange={(e) => handleServerDropdownChange(e.target.value)}
                    className="w-full rounded-xl border border-slate-300/90 bg-white px-3 py-2 text-xs font-bold text-slate-800 focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-500/20 cursor-pointer"
                  >
                    <option value="auto">
                      ⚡ Smart Auto — Fewest Paired ({clusterMetrics.onlineCount} online · {clusterMetrics.availableSlots} free)
                    </option>
                    {nodes.map((node) => {
                      const pairedCount = node.paired ?? 0;
                      const free = Math.max(0, node.availableSlots ?? (node.maxCapacity - pairedCount));
                      const isFull = node.online && free <= 0;
                      const label = !node.online
                        ? `${node.name} — OFFLINE`
                        : isFull
                          ? `${node.name} — FULL (${pairedCount}/${node.maxCapacity})`
                          : `${node.name} — ${pairedCount}/${node.maxCapacity} paired (${free} free)`;
                      return (
                        <option key={node.id} value={String(node.id)}>
                          {label}
                        </option>
                      );
                    })}
                  </select>
                  {serverRouteError && (
                    <div
                      role="alert"
                      className="rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-2 text-[11px] font-semibold text-rose-700 leading-snug"
                    >
                      {serverRouteError}
                    </div>
                  )}
                  {routedNodeLabel && !serverRouteError && (
                    <p className="text-[11px] font-semibold text-blue-700 px-0.5">
                      Active pairing server: <span className="font-extrabold">{routedNodeLabel}</span>
                    </p>
                  )}
                </div>



                {/* Panel 1: 8-Digit Code (2-Step: Choose App -> Enter Number & Pair) */}
                {activeMode === 'pair' ? (
                  <div
                    id="panel-pair"
                    role="tabpanel"
                    aria-labelledby="tab-pair"
                    className="space-y-3.5"
                  >
                    {companionApp === null ? (
                      <div
                        id="pair-app-step"
                        className="rounded-2xl border border-slate-200/90 bg-slate-50/90 p-4 sm:p-5 space-y-3.5 text-left"
                      >
                        <div className="space-y-1">
                          <span className="block text-[11px] font-mono font-bold text-blue-700 tracking-wide">
                            Step 1 of 2
                          </span>
                          <h3 className="text-sm sm:text-base font-extrabold text-slate-900">
                            Choose Your WhatsApp App
                          </h3>
                          <p className="text-xs text-slate-500 leading-relaxed">
                            Select your phone&apos;s WhatsApp app first so your 8-Digit Pairing Code links as Android (Chrome) with full .vv support.
                          </p>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5" role="group" aria-label="Choose WhatsApp app">
                          <button
                            id="app-mode-whatsapp"
                            type="button"
                            onClick={() => {
                              setCompanionApp('android');
                              setShowPairResult(false);
                            }}
                            className="group rounded-xl border border-slate-200 bg-white p-3.5 text-left hover:border-emerald-500 hover:bg-emerald-50/40 transition-all cursor-pointer shadow-xs"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-sm font-extrabold text-slate-900 group-hover:text-emerald-800">
                                WhatsApp
                              </span>
                              <ArrowRight className="w-4 h-4 text-slate-400 group-hover:text-emerald-600 group-hover:translate-x-0.5 transition-transform" />
                            </div>
                            <p className="mt-1 text-[11px] font-medium text-slate-500">
                              Regular WhatsApp Messenger
                            </p>
                            <div className="mt-2.5 text-[11px] font-semibold text-emerald-700">
                              Android (Chrome) · .vv Ready
                            </div>
                          </button>

                          <button
                            id="app-mode-business"
                            type="button"
                            onClick={() => {
                              setCompanionApp('smb_android');
                              setShowPairResult(false);
                            }}
                            className="group rounded-xl border border-slate-200 bg-white p-3.5 text-left hover:border-blue-500 hover:bg-blue-50/40 transition-all cursor-pointer shadow-xs"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-sm font-extrabold text-slate-900 group-hover:text-blue-800">
                                WhatsApp Business
                              </span>
                              <ArrowRight className="w-4 h-4 text-slate-400 group-hover:text-blue-600 group-hover:translate-x-0.5 transition-transform" />
                            </div>
                            <p className="mt-1 text-[11px] font-medium text-slate-500">
                              WA Business App
                            </p>
                            <div className="mt-2.5 text-[11px] font-semibold text-emerald-700">
                              Android (Chrome) · .vv Ready
                            </div>
                          </button>
                        </div>
                      </div>
                    ) : (
                      <>
                        <div className="flex items-center justify-between gap-2 rounded-xl border border-slate-200/90 bg-slate-50/90 px-3 py-2 text-left">
                          <div className="min-w-0">
                            <span className="block text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
                              Step 2 of 2 · Selected App
                            </span>
                            <span className="text-xs font-extrabold text-slate-800">
                              {companionApp === 'smb_android'
                                ? 'WhatsApp Business · Android (Chrome)'
                                : 'WhatsApp · Android (Chrome)'}
                            </span>
                          </div>
                          <button
                            id="change-pair-app-btn"
                            type="button"
                            onClick={() => {
                              setCompanionApp(null);
                              setShowPairResult(false);
                              setQrDataUrl(null);
                              setIsRequestingCode(false);
                              setActivePairAttempt(null);
                            }}
                            className="shrink-0 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-bold text-slate-600 hover:text-blue-700 hover:border-blue-300 transition-colors cursor-pointer"
                          >
                            Change App
                          </button>
                        </div>

                        <div className="space-y-1.5">
                          <label
                            htmlFor="phone-input"
                            className="block text-xs font-bold text-slate-700"
                          >
                            WhatsApp Number <span className="font-normal text-slate-400">(with country code)</span>
                          </label>
                          <div className="relative">
                            <Phone className="w-4 h-4 text-blue-600 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                            <input
                              ref={phoneInputRef}
                              id="phone-input"
                              type="tel"
                              inputMode="tel"
                              autoComplete="tel"
                              maxLength={28}
                              value={phoneInput}
                              onChange={(e) => setPhoneInput(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  handleRequestPairingCode();
                                }
                              }}
                              placeholder="e.g. +92 300 1234567"
                              className="portal-input-clean py-3 pl-10 pr-4 text-base sm:text-sm font-mono font-semibold tabular-nums"
                            />
                          </div>
                        </div>

                        {/* Optional Custom 8-Char Code Toggle */}
                        <div>
                          <button
                            type="button"
                            onClick={() => setShowCustomCodeInput((prev) => !prev)}
                            className="inline-flex items-start gap-1.5 text-left text-xs font-medium text-slate-500 hover:text-blue-700 transition-colors cursor-pointer leading-snug"
                          >
                            {showCustomCodeInput ? (
                              <ChevronDown className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                            ) : (
                              <ChevronRight className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                            )}
                            <span>Custom 8-Character Code (Optional: MRAL1V1P)</span>
                          </button>
                          {showCustomCodeInput && (
                            <div className="mt-2 space-y-1.5">
                              <input
                                id="custom-code-input"
                                type="text"
                                maxLength={8}
                                value={customPairCode}
                                onChange={(e) => {
                                  const draft = normalizePairingCodeDraft(e.target.value);
                                  setCustomPairCode(draft.value);
                                  if (draft.adjusted) {
                                    setCustomCodeAdjustedNotice(true);
                                  } else if (!draft.value) {
                                    setCustomCodeAdjustedNotice(false);
                                  }
                                }}
                                placeholder="4–8 chars (e.g. MRAL1V1P or AL1XMD24)"
                                className="portal-input-clean py-2.5 px-3.5 text-base sm:text-xs font-mono tracking-widest uppercase"
                              />
                              {customCodeAdjustedNotice && (
                                <p className="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5">
                                  WhatsApp keypad me <code className="font-mono font-bold">I, O, U, 0</code> nahi hota — is liye <code className="font-mono font-bold">I→1</code>, <code className="font-mono font-bold">0/O→8</code>, <code className="font-mono font-bold">U→V</code> auto-convert hota hai.
                                </p>
                              )}
                              {customPairCode.length >= 4 && (
                                <div className="flex flex-wrap items-center justify-between gap-1 text-[11px] text-slate-500 px-0.5">
                                  <span>
                                    WhatsApp Code:{' '}
                                    <code className="font-mono font-bold text-blue-700">
                                      {formatPairingCode(sanitizePairingCode(customPairCode))}
                                    </code>
                                  </span>
                                  <span className="text-[10px] text-slate-400">
                                    Keypad chars: 1–9 &amp; A–Z (no I, O, U, 0)
                                  </span>
                                </div>
                              )}
                            </div>
                          )}
                        </div>

                        <button
                          id="get-code-btn"
                          type="button"
                          disabled={isRequestingCode}
                          onClick={handleRequestPairingCode}
                          className="portal-cobalt-btn btn-2d-shimmer w-full rounded-xl px-5 py-3.5 text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap disabled:opacity-60"
                        >
                          <Zap className="w-4 h-4 fill-current" />
                          <span>{isRequestingCode ? 'Generating Code…' : 'Generate 8-Digit Code'}</span>
                        </button>

                        <p className="text-[11px] text-slate-500 text-center">
                          Links as Android (Chrome) with .vv support — or switch to{' '}
                          <button
                            type="button"
                            onClick={() => setActiveMode('qr')}
                            className="font-semibold text-blue-700 hover:underline cursor-pointer"
                          >
                            Live QR Scan
                          </button>
                          .
                        </p>
                      </>
                    )}

                    {/* Live Code Output Box */}
                    {showPairResult && (
                      <div
                        id="pair-result-box"
                        className="rounded-xl border border-blue-200 bg-blue-50/75 p-3.5 sm:p-4 space-y-2.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] font-extrabold uppercase tracking-wider text-blue-800">
                            Active Pairing Code
                          </span>
                          <span className="font-mono text-xs font-semibold text-blue-700 tabular-nums">
                            {pairTimerLabel}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-white border border-blue-200/80 px-3 sm:px-3.5 py-2.5">
                          <code
                            id="pair-code-display"
                            className="font-mono text-xl sm:text-2xl font-extrabold tracking-[0.14em] sm:tracking-[0.2em] text-slate-900 tabular-nums"
                          >
                            {pairDisplay}
                          </code>
                          {pairCode && (
                            <button
                              type="button"
                              onClick={() => copyText(pairCode, 'Pairing code copied!')}
                              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-3 py-1.5 text-xs font-bold text-white hover:bg-blue-800 transition-colors cursor-pointer"
                            >
                              <Copy className="w-3.5 h-3.5" />
                              <span>Copy</span>
                            </button>
                          )}
                        </div>
                        <p className="text-[11px] text-slate-600 leading-relaxed">{pairStatusNote}</p>
                      </div>
                    )}
                  </div>
                ) : (
                  <div
                    id="panel-qr"
                    role="tabpanel"
                    aria-labelledby="tab-qr"
                    className="space-y-4 text-center"
                  >
                    {companionApp === null ? (
                      <div
                        id="qr-app-step"
                        className="rounded-2xl border border-slate-200/90 bg-slate-50/90 p-4 sm:p-5 space-y-3.5 text-left"
                      >
                        <div className="space-y-1">
                          <span className="block text-[11px] font-mono font-bold text-blue-700 tracking-wide">
                            Step 1 of 2
                          </span>
                          <h3 className="text-sm sm:text-base font-extrabold text-slate-900">
                            Choose Your WhatsApp App
                          </h3>
                          <p className="text-xs text-slate-500 leading-relaxed">
                            Select the app on your phone first, then tap Generate Live QR Code to pair as Android (Chrome) with full .vv support.
                          </p>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5" role="group" aria-label="Choose WhatsApp app">
                          <button
                            id="app-mode-whatsapp"
                            type="button"
                            onClick={() => {
                              setCompanionApp('android');
                              setQrDataUrl(null);
                              setQrStatusNote('Tap Generate Live QR Code, then scan in WhatsApp → Linked Devices.');
                            }}
                            className="group rounded-xl border border-slate-200 bg-white p-3.5 text-left hover:border-emerald-500 hover:bg-emerald-50/40 transition-all cursor-pointer shadow-xs"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-sm font-extrabold text-slate-900 group-hover:text-emerald-800">
                                WhatsApp
                              </span>
                              <ArrowRight className="w-4 h-4 text-slate-400 group-hover:text-emerald-600 group-hover:translate-x-0.5 transition-transform" />
                            </div>
                            <p className="mt-1 text-[11px] font-medium text-slate-500">
                              Regular WhatsApp Messenger
                            </p>
                            <div className="mt-2.5 text-[11px] font-semibold text-emerald-700">
                              Android (Chrome) · .vv Ready
                            </div>
                          </button>

                          <button
                            id="app-mode-business"
                            type="button"
                            onClick={() => {
                              setCompanionApp('smb_android');
                              setQrDataUrl(null);
                              setQrStatusNote('Tap Generate Live QR Code, then scan in WhatsApp Business → Linked Devices.');
                            }}
                            className="group rounded-xl border border-slate-200 bg-white p-3.5 text-left hover:border-blue-500 hover:bg-blue-50/40 transition-all cursor-pointer shadow-xs"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-sm font-extrabold text-slate-900 group-hover:text-blue-800">
                                WhatsApp Business
                              </span>
                              <ArrowRight className="w-4 h-4 text-slate-400 group-hover:text-blue-600 group-hover:translate-x-0.5 transition-transform" />
                            </div>
                            <p className="mt-1 text-[11px] font-medium text-slate-500">
                              WA Business App
                            </p>
                            <div className="mt-2.5 text-[11px] font-semibold text-emerald-700">
                              Android (Chrome) · .vv Ready
                            </div>
                          </button>
                        </div>
                      </div>
                    ) : (
                      <>
                        <div className="flex items-center justify-between gap-2 rounded-xl border border-slate-200/90 bg-slate-50/90 px-3 py-2 text-left">
                          <div className="min-w-0">
                            <span className="block text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
                              Step 2 of 2 · Selected App
                            </span>
                            <span className="text-xs font-extrabold text-slate-800">
                              {companionApp === 'smb_android'
                                ? 'WhatsApp Business · Android (Chrome)'
                                : 'WhatsApp · Android (Chrome)'}
                            </span>
                          </div>
                          <button
                            id="change-qr-app-btn"
                            type="button"
                            onClick={() => {
                              setCompanionApp(null);
                              setQrDataUrl(null);
                              setIsRequestingQr(false);
                              setActivePairAttempt(null);
                            }}
                            className="shrink-0 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-bold text-slate-600 hover:text-blue-700 hover:border-blue-300 transition-colors cursor-pointer"
                          >
                            Change App
                          </button>
                        </div>

                        <div
                          id="qr-scanner-stage"
                          className="relative overflow-hidden mx-auto w-52 h-52 sm:w-56 sm:h-56 rounded-2xl border border-blue-200/80 bg-white grid place-items-center p-3.5 sm:p-4 shadow-sm"
                        >
                          {/* 2D Optical Viewfinder Corner Brackets */}
                          <span
                            className="pointer-events-none absolute top-2.5 left-2.5 h-5 w-5 border-t-[2.5px] border-l-[2.5px] border-emerald-500 rounded-tl-md z-20"
                            aria-hidden="true"
                          />
                          <span
                            className="pointer-events-none absolute top-2.5 right-2.5 h-5 w-5 border-t-[2.5px] border-r-[2.5px] border-emerald-500 rounded-tr-md z-20"
                            aria-hidden="true"
                          />
                          <span
                            className="pointer-events-none absolute bottom-2.5 left-2.5 h-5 w-5 border-b-[2.5px] border-l-[2.5px] border-emerald-500 rounded-bl-md z-20"
                            aria-hidden="true"
                          />
                          <span
                            className="pointer-events-none absolute bottom-2.5 right-2.5 h-5 w-5 border-b-[2.5px] border-r-[2.5px] border-emerald-500 rounded-br-md z-20"
                            aria-hidden="true"
                          />

                          {/* Animated 2D Bright Emerald Laser Sweep ONLY when QR is loading or active */}
                          {(isRequestingQr || Boolean(qrDataUrl)) && (
                            <div
                              id="qr-laser-sweep"
                              className="pointer-events-none absolute left-2.5 right-2.5 top-4 h-11 flex items-center anim-2d-qr-laser z-10"
                              aria-hidden="true"
                            >
                              <div className="w-full h-11 bg-gradient-to-b from-emerald-400/0 via-emerald-400/25 to-emerald-400/0 flex items-center">
                                <div className="w-full h-[3px] rounded-full bg-gradient-to-r from-emerald-400/0 via-emerald-400 to-emerald-400/0 shadow-[0_0_14px_rgba(16,185,129,0.95),0_0_6px_rgba(52,211,153,1)]" />
                              </div>
                            </div>
                          )}

                          {qrDataUrl ? (
                            <img
                              src={qrDataUrl}
                              alt="Live WhatsApp Pairing QR Code"
                              className="relative z-0 w-full h-full object-contain rounded-lg"
                            />
                          ) : isRequestingQr ? (
                            <div className="relative z-0 space-y-2.5 px-3">
                              <RefreshCw className="w-7 h-7 text-blue-600 animate-spin mx-auto" />
                              <p className="text-xs font-semibold text-slate-600">
                                Generating live QR…
                              </p>
                            </div>
                          ) : (
                            <div className="relative z-0 space-y-2.5 px-3">
                              <div className="h-12 w-12 rounded-2xl bg-blue-50 border border-blue-100 grid place-items-center mx-auto">
                                <QrCode className="w-7 h-7 text-blue-600" />
                              </div>
                              <p className="text-xs font-medium text-slate-500 leading-relaxed">
                                Tap <span className="font-bold text-slate-800">Generate Live QR Code</span> below for{' '}
                                <span className="font-bold text-slate-800">
                                  {companionApp === 'smb_android' ? 'WhatsApp Business' : 'WhatsApp'}
                                </span>
                                .
                              </p>
                            </div>
                          )}
                        </div>

                        <button
                          id="generate-qr-btn"
                          type="button"
                          disabled={isRequestingQr}
                          onClick={handleCreateQrSession}
                          className="portal-cobalt-btn btn-2d-shimmer w-full rounded-xl px-5 py-3 text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap disabled:opacity-60"
                        >
                          {isRequestingQr ? (
                            <>
                              <RefreshCw className="w-4 h-4 animate-spin" />
                              <span>Generating QR…</span>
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

                        <p className="text-xs text-slate-500">{qrStatusNote}</p>
                      </>
                    )}
                  </div>
                )}
                  </>
                )}
              </div>
            </section>

            {/* 3. Clean Single-Elevation Telemetry Strips (Responsive CSS Grid) */}
            <section id="telemetry" className="portal-telemetry-grid anim-2d-enter anim-2d-delay-1">
              <div className="portal-surface-card card-2d-lift rounded-2xl p-3.5 sm:p-4 min-w-0">
                <p className="text-[11px] font-semibold text-slate-500">
                  Average Ping
                </p>
                <div className="mt-1 sm:mt-1.5 flex flex-col sm:flex-row sm:items-baseline sm:justify-between gap-0.5 sm:gap-2">
                  <span className="portal-metric-value font-extrabold text-slate-900 tabular-nums">
                    {clusterMetrics.averageLatencyMs ?? 34}ms
                  </span>
                  <span className="text-[11px] font-semibold text-blue-700 whitespace-nowrap">
                    {clusterConnected ? 'Auto Route' : 'Local'}
                  </span>
                </div>
              </div>

              <div className="portal-surface-card card-2d-lift rounded-2xl p-3.5 sm:p-4 min-w-0">
                <p className="text-[11px] font-semibold text-slate-500">
                  Live Servers
                </p>
                <div className="mt-1 sm:mt-1.5 flex flex-col sm:flex-row sm:items-baseline sm:justify-between gap-0.5 sm:gap-2">
                  <span className="portal-metric-value font-extrabold text-slate-900 tabular-nums">
                    {clusterMetrics.onlineCount}/{clusterMetrics.totalNodes}
                  </span>
                  <span className="text-[11px] font-semibold text-indigo-700 tabular-nums whitespace-nowrap">
                    {clusterMetrics.totalPaired}/{clusterMetrics.totalCapacity} Paired
                  </span>
                </div>
              </div>

              <div className="portal-surface-card card-2d-lift rounded-2xl p-3.5 sm:p-4 min-w-0">
                <p className="text-[11px] font-semibold text-slate-500">
                  Detected Device
                </p>
                <div className="mt-1 sm:mt-1.5 flex flex-col sm:flex-row sm:items-baseline sm:justify-between gap-0.5 sm:gap-2">
                  <span className="portal-metric-value font-extrabold text-slate-900 truncate">
                    {deviceInfo.os}
                  </span>
                  <span className="text-[11px] font-semibold text-amber-700 truncate">
                    {deviceInfo.browser}
                  </span>
                </div>
              </div>

              <div className="portal-surface-card card-2d-lift rounded-2xl p-3.5 sm:p-4 min-w-0">
                <p className="text-[11px] font-semibold text-slate-500">
                  Free Slots
                </p>
                <div className="mt-1 sm:mt-1.5 flex flex-col sm:flex-row sm:items-baseline sm:justify-between gap-0.5 sm:gap-2">
                  <span className="portal-metric-value font-extrabold text-slate-900 tabular-nums">
                    {clusterMetrics.availableSlots}
                  </span>
                  <span className="text-[11px] font-semibold text-emerald-700 whitespace-nowrap">
                    Ready to Pair
                  </span>
                </div>
              </div>
            </section>

            {/* 4. Real Live Multi-Server Cluster Pool (Primary + Added Heroku Workers) */}
            <section
              id="cluster"
              className="portal-navy-surface anim-2d-enter anim-2d-delay-2 scroll-mt-24 rounded-2xl p-4 sm:p-6 space-y-4"
            >
              <div className="portal-cluster-header">
                <div className="space-y-1.5 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="h-2.5 w-2.5 rounded-full bg-emerald-400 anim-2d-radar-dot shrink-0" />
                    <h2 className="text-[13px] sm:text-sm font-extrabold uppercase tracking-wider text-white leading-snug">
                      Live Bot Servers
                    </h2>
                    <span className="rounded-md bg-emerald-500/20 border border-emerald-400/30 px-2 py-0.5 font-mono text-[11px] font-semibold text-emerald-200 tabular-nums whitespace-nowrap">
                      {clusterMetrics.onlineCount}/{clusterMetrics.totalNodes} Online
                    </span>
                    <span className="rounded-md bg-blue-500/20 border border-blue-400/30 px-2 py-0.5 font-mono text-[11px] font-semibold text-blue-200 tabular-nums whitespace-nowrap">
                      {clusterMetrics.totalPaired} / {clusterMetrics.totalCapacity} Paired
                    </span>
                  </div>
                  <p className="text-xs text-slate-300 leading-relaxed">
                    Real-time capacity across all connected servers —{' '}
                    <strong className="text-emerald-300 font-mono tabular-nums">
                      {clusterMetrics.availableSlots}
                    </strong>{' '}
                    free pairing slots available right now.
                  </p>
                </div>

                <div className="portal-cluster-actions shrink-0">
                  <button
                    type="button"
                    onClick={handleSmartAutoRoute}
                    className={`inline-flex items-center gap-1.5 rounded-xl border px-3 sm:px-3.5 py-2 text-xs font-bold transition-colors cursor-pointer whitespace-nowrap ${
                      selectedNodeId === 'auto'
                        ? 'bg-blue-600/30 border-blue-400/60 text-blue-100'
                        : 'bg-slate-800/80 border-slate-700 text-slate-300 hover:border-blue-400/50'
                    }`}
                  >
                    <Shuffle className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                    <span className="truncate">
                      {selectedNodeId === 'auto' ? 'Smart Auto' : `Server ${selectedNodeId}`}
                    </span>
                  </button>

                  <button
                    id="ping-cluster-btn"
                    type="button"
                    disabled={isPingingCluster}
                    onClick={handlePingCluster}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800/80 px-3 py-2 text-xs font-semibold text-slate-200 hover:border-blue-400/50 hover:text-white transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 shrink-0 ${isPingingCluster ? 'animate-spin' : ''}`} />
                    <span>Refresh</span>
                  </button>

                  <button
                    id="toggle-servers-btn"
                    type="button"
                    onClick={() => setShowServersDrawer((prev) => !prev)}
                    aria-expanded={showServersDrawer}
                    className="portal-cluster-inspect-btn inline-flex items-center gap-1.5 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 px-3.5 py-2 text-xs font-bold text-white transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Server className="w-3.5 h-3.5 text-blue-300 shrink-0" />
                    <span>
                      {showServersDrawer
                        ? 'Hide Servers'
                        : `Show Servers (${nodes.length})`}
                    </span>
                    {showServersDrawer ? (
                      <ChevronUp className="w-3.5 h-3.5 shrink-0" />
                    ) : (
                      <ChevronDown className="w-3.5 h-3.5 shrink-0" />
                    )}
                  </button>
                </div>
              </div>

              {showServersDrawer && (
                <div
                  id="cluster-nodes-grid"
                  className="pt-3 border-t border-white/10 portal-cluster-grid"
                >
                  {nodes.map((node) => {
                    const isSelected = selectedNodeId === String(node.id);
                    const isOnline = node.online === true;
                    const paired = node.paired ?? 0;
                    const maxCap = node.maxCapacity ?? 0;
                    const freeSlots = Math.max(0, node.availableSlots ?? (maxCap - paired));
                    const isFull = isOnline && freeSlots <= 0;
                    const loadPct =
                      isOnline && maxCap > 0
                        ? Math.min(100, Math.round((paired / maxCap) * 100))
                        : 0;
                    const barColor =
                      isFull || loadPct >= 90
                        ? 'bg-rose-400'
                        : loadPct >= 70
                          ? 'bg-amber-400'
                          : 'bg-emerald-400';

                    return (
                      <button
                        key={node.id}
                        type="button"
                        onClick={() => handleSelectNode(node)}
                        className={`portal-navy-node rounded-2xl p-3.5 text-left space-y-2.5 cursor-pointer ${
                          isSelected ? 'selected' : ''
                        } ${isFull ? 'border-rose-400/40' : ''}`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span
                                className={`h-2 w-2 rounded-full shrink-0 ${
                                  !isOnline
                                    ? 'bg-rose-400'
                                    : isFull
                                      ? 'bg-amber-400'
                                      : 'bg-emerald-400'
                                }`}
                              />
                              <span className="text-xs font-extrabold text-white truncate">
                                {node.name}
                              </span>
                            </div>
                            <p className="text-[11px] text-slate-400 font-medium truncate mt-0.5">
                              {node.host}
                              {node.ramLabel ? ` · ${node.ramLabel.split(' (')[0]}` : ''}
                            </p>
                          </div>

                          <span
                            className={`px-2 py-0.5 rounded-md font-mono text-[10px] font-bold shrink-0 tabular-nums border ${
                              !isOnline || isFull
                                ? 'bg-rose-500/15 border-rose-400/35 text-rose-300'
                                : 'bg-emerald-500/15 border-emerald-400/30 text-emerald-300'
                            }`}
                          >
                            {!isOnline
                              ? 'OFFLINE'
                              : isFull
                                ? 'FULL'
                                : node.latency != null
                                  ? `${node.latency}ms`
                                  : 'ONLINE'}
                          </span>
                        </div>

                        <div className="grid grid-cols-3 gap-1.5 text-center rounded-xl bg-slate-950/60 border border-white/10 p-2 font-mono tabular-nums">
                          <div>
                            <span className="block text-[9px] uppercase tracking-wider text-slate-400">
                              Paired
                            </span>
                            <span className="text-xs font-extrabold text-white">
                              {paired}
                            </span>
                          </div>
                          <div className="border-x border-white/10">
                            <span className="block text-[9px] uppercase tracking-wider text-slate-400">
                              Max
                            </span>
                            <span className="text-xs font-extrabold text-blue-300">
                              {isOnline ? maxCap : 0}
                            </span>
                          </div>
                          <div>
                            <span className="block text-[9px] uppercase tracking-wider text-slate-400">
                              Free
                            </span>
                            <span
                              className={`text-xs font-extrabold ${
                                freeSlots > 0 ? 'text-emerald-300' : 'text-rose-300'
                              }`}
                            >
                              {isOnline ? freeSlots : 0}
                            </span>
                          </div>
                        </div>

                        <div className="space-y-1">
                          <div className="w-full h-1.5 rounded-full bg-white/10 overflow-hidden">
                            <div
                              className={`h-full rounded-full transition-all ${barColor}`}
                              style={{ width: `${isOnline ? Math.max(4, loadPct) : 0}%` }}
                            />
                          </div>
                          <div className="flex items-center justify-between text-[10px] font-semibold">
                            <span className="text-slate-400">
                              {isOnline ? `${loadPct}% load` : 'Server offline'}
                            </span>
                            <span
                              className={
                                isSelected
                                  ? 'text-blue-300 font-bold'
                                  : isFull
                                    ? 'text-rose-300 font-bold'
                                    : 'text-slate-400'
                              }
                            >
                              {isSelected
                                ? 'Selected'
                                : isOnline
                                  ? freeSlots > 0
                                    ? 'Tap to select'
                                    : 'Slots Full (50/50)'
                                  : 'Unavailable'}
                            </span>
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </section>

            {/* Interactive WhatsApp Bot Swipable Menu Carousel (Matching User Video Recording) */}
            <WhatsAppMenuCarousel
              onCopyCommand={handleCopyCommand}
              onOpenCommandsPage={openCommandsPage}
            />

            {/* 5. Popular Main Commands (Responsive 3->2->1 Grid + Dedicated All 202 Button) */}
            <section id="commands" className="portal-surface-card anim-2d-enter anim-2d-delay-3 rounded-2xl p-4 sm:p-6 space-y-4 sm:space-y-5">
              <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3.5 sm:gap-4 border-b border-slate-100 pb-4">
                <div className="flex items-start sm:items-center gap-3 min-w-0">
                  <span className="h-10 w-10 rounded-xl bg-blue-50 text-blue-700 grid place-items-center shrink-0">
                    <Terminal className="w-5 h-5" />
                  </span>
                  <div className="min-w-0">
                    <h2 className="portal-section-title font-extrabold tracking-tight text-slate-900">
                      Main Bot Commands
                    </h2>
                    <p className="text-xs text-slate-500 leading-relaxed">
                      {FEI_COMMANDS_CATALOG.length} active commands across {FEI_MENU_SECTIONS.length} modules — tap any card to copy instantly.
                    </p>
                  </div>
                </div>

                <button
                  id="open-all-commands-page-btn"
                  type="button"
                  onClick={() => openCommandsPage('All')}
                  className="portal-cobalt-btn btn-2d-shimmer w-full md:w-auto rounded-xl px-4 py-2.5 text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap shrink-0"
                >
                  <span>Show All Commands ({FEI_COMMANDS_CATALOG.length})</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>

              {/* Clean Category Filter Row */}
              <div
                className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center sm:justify-between gap-2.5 sm:gap-3"
                role="group"
                aria-label="Filter main commands"
              >
                <div className="flex sm:flex-wrap items-center gap-1.5 overflow-x-auto sm:overflow-visible pb-1 sm:pb-0 no-scrollbar">
                  {POPULAR_FILTER_TABS.map((tab) => {
                    const active = popularFilter === tab;
                    return (
                      <button
                        key={tab}
                        type="button"
                        onClick={() => setPopularFilter(tab)}
                        className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                          active
                            ? 'bg-blue-700 text-white shadow-xs'
                            : 'bg-slate-50 border border-slate-200 text-slate-600 hover:border-blue-300 hover:text-blue-700'
                        }`}
                      >
                        {tab}
                      </button>
                    );
                  })}
                </div>
                <span className="text-xs text-slate-400 font-medium tabular-nums">
                  {visiblePopularCommands.length} featured · {FEI_MENU_SECTIONS.length} total modules
                </span>
              </div>

              {/* 12 Featured Commands in Responsive CSS Grid */}
              <div
                id="main-commands-grid"
                className="portal-commands-grid"
              >
                {visiblePopularCommands.map((item) => (
                  <button
                    key={`${item.sectionKey}-${item.name}`}
                    type="button"
                    data-command={item.name}
                    onClick={() => handleCopyCommand(item.usage)}
                    className="portal-cmd-card rounded-xl p-3.5 sm:p-4 text-left cursor-pointer flex flex-col justify-between gap-2 min-w-0"
                  >
                    <div className="flex items-start justify-between gap-2 w-full min-w-0">
                      <code className="font-mono text-xs font-bold text-blue-700 break-words min-w-0">
                        {item.usage}
                      </code>
                      <Copy className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
                    </div>
                    <p className="text-xs text-slate-500 leading-relaxed line-clamp-2">{item.description}</p>
                    <div className="pt-1.5 border-t border-slate-100 flex items-center justify-between text-[10px] font-semibold">
                      <span className="text-slate-400">{item.sectionKey}</span>
                      <span className="text-indigo-600">{item.badge}</span>
                    </div>
                  </button>
                ))}
              </div>
            </section>

            {/* 6. Original Side-by-Side Bottom Split: Live Activity Console + System Diagnostics */}
            <section className="portal-bottom-grid anim-2d-enter anim-2d-delay-4">
              {/* Left: Live Activity Console */}
              <div className="portal-surface-card card-2d-lift rounded-2xl p-5 flex flex-col gap-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Activity className="w-4 h-4 text-blue-700" />
                    <h2 className="text-sm font-extrabold text-slate-900">Live Activity Console</h2>
                  </div>
                  <button
                    type="button"
                    onClick={() => setActivityFeed([])}
                    className="text-xs font-semibold text-slate-500 hover:text-blue-700 transition-colors cursor-pointer"
                  >
                    Clear Log
                  </button>
                </div>

                <div className="rounded-xl overflow-hidden border border-slate-800 bg-[#090e1c] flex-1 flex flex-col">
                  <div className="px-3.5 py-2 border-b border-slate-800/90 flex items-center justify-between bg-[#0d1426]">
                    <div className="flex items-center gap-1.5">
                      <span className="h-2.5 w-2.5 rounded-full bg-rose-400/80" />
                      <span className="h-2.5 w-2.5 rounded-full bg-amber-400/80" />
                      <span className="h-2.5 w-2.5 rounded-full bg-emerald-400/80" />
                    </div>
                    <span className="font-mono text-[10px] text-slate-400">
                      mr-ali-md · runtime-stream
                    </span>
                  </div>
                  <div
                    ref={feedContainerRef}
                    id="activity-feed"
                    className="p-3.5 h-48 overflow-y-auto font-mono text-xs space-y-1.5"
                  >
                    {activityFeed.length === 0 ? (
                      <p className="text-slate-500">
                        [--:--:--] Console cleared. Waiting for next pairing event.
                      </p>
                    ) : (
                      activityFeed.map((entry, idx) => {
                        const colorClass =
                          entry.type === 'success'
                            ? 'text-emerald-400'
                            : entry.type === 'warn'
                            ? 'text-amber-300'
                            : entry.type === 'error'
                            ? 'text-rose-400'
                            : 'text-sky-300';
                        const isLast = idx === activityFeed.length - 1;
                        return (
                          <div key={entry.id} className={`${colorClass} leading-relaxed break-words`}>
                            <span className="text-slate-500 mr-2 tabular-nums">[{entry.time}]</span>
                            <span>{entry.message}</span>
                            {isLast && (
                              <span
                                className="inline-block w-2 h-3.5 bg-blue-400 ml-1.5 align-middle anim-2d-cursor"
                                aria-hidden="true"
                              />
                            )}
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              </div>

              {/* Right: Compact Live System & Browser Diagnostics */}
              <div className="portal-surface-card card-2d-lift rounded-2xl p-4 sm:p-5 flex flex-col justify-between gap-4">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <Monitor className="w-4 h-4 text-blue-700 shrink-0" />
                    <h2 className="text-sm font-extrabold text-slate-900 truncate">
                      Client &amp; Engine Specs
                    </h2>
                  </div>
                  <span className="text-[11px] font-semibold text-blue-700 whitespace-nowrap shrink-0">
                    {deviceInfo.apiStatus}
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  {[
                    {
                      label: 'Engine',
                      value: 'Baileys v7 MD',
                      icon: <Server className="w-3.5 h-3.5 text-blue-600" />,
                    },
                    {
                      label: 'System OS',
                      value: deviceInfo.os,
                      icon: <Monitor className="w-3.5 h-3.5 text-indigo-600" />,
                    },
                    {
                      label: 'Browser',
                      value: deviceInfo.browser,
                      icon: <Compass className="w-3.5 h-3.5 text-sky-600" />,
                    },
                    {
                      label: 'Display',
                      value: deviceInfo.screen,
                      icon: <LayoutGrid className="w-3.5 h-3.5 text-amber-600" />,
                    },
                    {
                      label: 'Battery',
                      value: `${deviceInfo.batteryPct} · ${deviceInfo.batterySub}`,
                      icon: <BatteryCharging className="w-3.5 h-3.5 text-emerald-600" />,
                    },
                    {
                      label: 'Processor',
                      value: deviceInfo.cores,
                      icon: <Cpu className="w-3.5 h-3.5 text-violet-600" />,
                    },
                    {
                      label: 'Memory',
                      value: deviceInfo.ram,
                      icon: <HardDrive className="w-3.5 h-3.5 text-amber-600" />,
                    },
                    {
                      label: 'Network',
                      value: deviceInfo.network,
                      icon: <Wifi className="w-3.5 h-3.5 text-rose-600" />,
                    },
                  ].map((spec) => (
                    <div
                      key={spec.label}
                      className="rounded-xl bg-slate-50/90 border border-slate-200/75 px-2.5 sm:px-3 py-2.5 flex items-start sm:items-center gap-2 sm:gap-2.5 min-w-0"
                    >
                      <span className="shrink-0 mt-0.5 sm:mt-0">{spec.icon}</span>
                      <div className="min-w-0">
                        <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                          {spec.label}
                        </p>
                        <p className="text-[11px] sm:text-xs font-bold text-slate-800 leading-snug break-words tabular-nums">
                          {spec.value}
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </section>
            {/* 7. Indexable On-Page SEO Section: Features Showcase */}
            <section
              id="features"
              aria-labelledby="features-heading"
              className="portal-surface-card rounded-2xl p-5 sm:p-7 space-y-5 scroll-mt-24"
            >
              <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 border-b border-slate-100 pb-4">
                <div className="space-y-1">
                  <span className="text-xs font-bold text-blue-700">
                    AliXBot · MR ALI MD Capabilities
                  </span>
                  <h2
                    id="features-heading"
                    className="text-xl sm:text-2xl font-extrabold tracking-tight text-slate-900"
                  >
                    Why Choose MR ALI MD WhatsApp Multi-Device Bot
                  </h2>
                </div>
                <a
                  href={buildMountedPath('/create')}
                  onClick={(e) => {
                    if (onOpenCreateBot) {
                      e.preventDefault();
                      onOpenCreateBot();
                    }
                  }}
                  className="sigma-primary-btn px-4 py-2.5 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  <PlusCircle className="w-4 h-4 text-emerald-300" />
                  <span>Create Your Own Bot Free</span>
                </a>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {[
                  {
                    num: '01.',
                    title: '8-Digit Pairing Code & Live QR Scanner',
                    desc: 'Link WhatsApp or WhatsApp Business in seconds with an encrypted 8-character pairing code or live QR code without needing a second phone.',
                  },
                  {
                    num: '02.',
                    title: '24/7 Cloud Hosting & Multi-Server Cluster',
                    desc: 'Automatic smart load balancing across dedicated cloud server nodes keeps your WhatsApp MD Bot online 24/7 even when your phone is switched off.',
                  },
                  {
                    num: '03.',
                    title: 'Gemini & ChatGPT AI Assistant',
                    desc: 'Built-in conversational AI commands (.ai, .gpt, .gemini, .imagine) for instant research, coding help, translation, and image generation inside WhatsApp.',
                  },
                  {
                    num: '04.',
                    title: 'YouTube, TikTok & Instagram Downloaders',
                    desc: 'High-speed media downloaders (.ytmp4, .ytmp3, .tiktok, .igdl, .fb, .play) fetch HD videos, reels, and audio tracks directly into your chat.',
                  },
                  {
                    num: '05.',
                    title: 'Sticker Maker & View-Once Recovery',
                    desc: 'Turn any photo, video, or text into custom WhatsApp stickers (.sticker, .take) and manage view-once media (.vv) and anti-delete recovery.',
                  },
                  {
                    num: '06.',
                    title: 'Anti-Link Group Protection & Admin Tools',
                    desc: 'Automated group moderation with anti-link protection, welcome alerts, tagall/hidetag announcements, mute/unmute controls, and admin safeguards.',
                  },
                ].map((feat) => (
                  <article
                    key={feat.num}
                    className="rounded-2xl border border-slate-200/85 bg-slate-50/70 p-4 sm:p-5 space-y-2"
                  >
                    <span className="font-mono text-xs font-extrabold text-blue-700">
                      {feat.num}
                    </span>
                    <h3 className="text-sm sm:text-base font-extrabold text-slate-900">
                      {feat.title}
                    </h3>
                    <p className="text-xs text-slate-600 leading-relaxed">{feat.desc}</p>
                  </article>
                ))}
              </div>
            </section>

            {/* 8. Indexable On-Page SEO Section: Step-by-Step Guide (How to Create Your Own WhatsApp MD Bot) */}
            <section
              id="how-to-create"
              aria-labelledby="howto-heading"
              className="portal-surface-card rounded-2xl p-5 sm:p-7 space-y-5 scroll-mt-24"
            >
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-slate-100 pb-4">
                <div className="space-y-1">
                  <span className="text-xs font-bold text-emerald-700">
                    No-Code Multi-Tenant Bot Builder · alixbot.site/create
                  </span>
                  <h2
                    id="howto-heading"
                    className="text-xl sm:text-2xl font-extrabold tracking-tight text-slate-900"
                  >
                    How to Create Your Own WhatsApp MD Bot for Free
                  </h2>
                  <p className="text-xs sm:text-sm text-slate-600">
                    Learn how to create your own WhatsApp Bot &amp; MD Bot for free with custom menu picture, channel forwarding, custom pairing code, and private AliXBot Studio controls in 5 easy steps.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                  <a
                    href={buildMountedPath('/create')}
                    onClick={(e) => {
                      if (onOpenCreateBot) {
                        e.preventDefault();
                        onOpenCreateBot();
                      }
                    }}
                    className="sigma-primary-btn px-4 py-2.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <Sparkles className="w-4 h-4 text-emerald-300" />
                    <span>Start 5-Step Bot Builder</span>
                  </a>
                  <a
                    href={buildMountedPath('/studio')}
                    onClick={(e) => {
                      if (onOpenStudio) {
                        e.preventDefault();
                        onOpenStudio();
                      } else if (onOpenCreateBot) {
                        e.preventDefault();
                        onOpenCreateBot();
                      }
                    }}
                    className="rounded-xl border border-slate-300 bg-white hover:bg-slate-50 px-4 py-2.5 text-xs font-bold text-slate-900 inline-flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <span>Open Studio</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </a>
                </div>
              </div>

              <ol className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3.5">
                {[
                  {
                    step: 'Step 01',
                    title: 'Create Free Account',
                    text: 'Register on alixbot.site/create with your username and email to unlock your isolated bot workspace.',
                  },
                  {
                    step: 'Step 02',
                    title: 'Set Bot Name & Slug',
                    text: 'Choose your custom Bot Name, Owner Name, and public pairing URL (alixbot.site/pair/your-bot).',
                  },
                  {
                    step: 'Step 03',
                    title: 'Custom Pairing Code',
                    text: 'Enter your owner WhatsApp number and optionally set a custom 8-character pairing code of your choice.',
                  },
                  {
                    step: 'Step 04',
                    title: 'Menu Picture & Channel',
                    text: 'Upload your custom Bot Menu Picture and link your WhatsApp Channel so every command shows your branding.',
                  },
                  {
                    step: 'Step 05',
                    title: 'Manage in Studio',
                    text: 'Customize your prefix (. / ! / #), Public/Private mode, custom connected message, and keyword auto-replies.',
                  },
                ].map((item) => (
                  <li
                    key={item.step}
                    className="rounded-2xl border border-slate-200/85 bg-white p-4 space-y-1.5 flex flex-col justify-between"
                  >
                    <div className="space-y-1.5">
                      <span className="font-mono text-xs font-extrabold text-blue-700 block">
                        {item.step}
                      </span>
                      <h3 className="text-sm font-extrabold text-slate-900">{item.title}</h3>
                      <p className="text-xs text-slate-600 leading-relaxed">{item.text}</p>
                    </div>
                  </li>
                ))}
              </ol>
            </section>

            {/* 9. Indexable On-Page SEO Section: Frequently Asked Questions (FAQ Accordion) */}
            <section
              id="faq"
              aria-labelledby="faq-heading"
              className="portal-surface-card rounded-2xl p-5 sm:p-7 space-y-4 scroll-mt-24"
            >
              <div className="space-y-1 border-b border-slate-100 pb-4">
                <span className="text-xs font-bold text-blue-700">
                  Frequently Asked Questions
                </span>
                <h2
                  id="faq-heading"
                  className="text-xl sm:text-2xl font-extrabold tracking-tight text-slate-900"
                >
                  Everything About Ali Gillani Bot &amp; Creating Your Own WhatsApp MD Bot
                </h2>
              </div>

              <div className="divide-y divide-slate-200/80">
                {[
                  {
                    q: 'What is AliXBot (Ali Gillani WhatsApp MD Bot / Ali MD Bot)?',
                    a: 'AliXBot (MR ALI MD, built by Ali Gillani) is a free 24/7 cloud-hosted Ali WhatsApp MD Bot featuring 200+ commands across AI assistants, TikTok/YouTube/Instagram downloaders, sticker tools, and group protection—plus a free studio where anyone can create their own branded WhatsApp MD bot.',
                  },
                  {
                    q: 'How to create my own WhatsApp bot or MD bot for free?',
                    a: 'Visit alixbot.site/create, sign up for a free account, and complete the 5-step builder with your bot name, custom 8-character pairing code, menu picture, and WhatsApp channel. You get your own free public pairing portal and Studio dashboard in under 3 minutes without coding.',
                  },
                  {
                    q: 'How do I pair Ali WhatsApp Bot using an 8-digit pairing code or QR?',
                    a: 'Select WhatsApp or WhatsApp Business on alixbot.site, enter your phone number with country code, and tap Get 8-Digit Code (or Scan QR Code). Then open WhatsApp on your phone, tap Linked Devices → Link a Device → Link with phone number instead, and enter the code.',
                  },
                  {
                    q: 'Is Ali Gillani WhatsApp MD Bot free and online 24/7?',
                    a: 'Yes. AliXBot (MR ALI MD) lets you pair and create your own WhatsApp MD Bot for free on multi-server 24/7 cloud infrastructure with automatic reconnect protection so your bot stays online even when your phone is off.',
                  },
                ].map((faq, idx) => {
                  const isOpen = openFaqIndex === idx;
                  return (
                    <div key={faq.q} className="py-3.5 first:pt-1 last:pb-1">
                      <button
                        type="button"
                        aria-expanded={isOpen}
                        onClick={() => setOpenFaqIndex(isOpen ? null : idx)}
                        className="w-full flex items-center justify-between gap-4 text-left text-sm sm:text-base font-extrabold text-slate-900 hover:text-blue-700 transition-colors cursor-pointer"
                      >
                        <span>{faq.q}</span>
                        {isOpen ? (
                          <ChevronUp className="w-4 h-4 text-blue-700 shrink-0" />
                        ) : (
                          <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
                        )}
                      </button>
                      {isOpen && (
                        <p className="mt-2 text-xs sm:text-sm text-slate-600 leading-relaxed pr-6">
                          {faq.a}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          </main>

          {/* 10. Clean Full-Width Footer Bar with Author Attribution to aligillani.dev */}
          <footer className="border-t border-slate-200/80 bg-white/90 py-6 mt-6 anim-2d-enter anim-2d-delay-5">
            <div className="mx-auto max-w-[1060px] px-4 sm:px-6 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-slate-600 text-center sm:text-left">
              <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2 font-bold text-slate-900">
                <img
                  src={OWNER_PROFILE_IMAGE_URL}
                  alt="AliXBot"
                  className="w-5 h-5 rounded-md object-cover border border-slate-200 shrink-0"
                />
                <span>AliXBot — by Ali Gillani · Free WhatsApp MD Bot &amp; Studio</span>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1.5">
                <a
                  href={buildMountedPath('/create')}
                  onClick={(e) => {
                    if (onOpenCreateBot) {
                      e.preventDefault();
                      onOpenCreateBot();
                    }
                  }}
                  className="hover:text-blue-700 font-semibold transition-colors whitespace-nowrap"
                >
                  Create Own Bot
                </a>
                <span className="text-slate-300" aria-hidden="true">·</span>
                <button
                  type="button"
                  onClick={() => openCommandsPage('All')}
                  className="hover:text-blue-700 font-semibold transition-colors cursor-pointer whitespace-nowrap"
                >
                  All {FEI_COMMANDS_CATALOG.length} Commands
                </button>
                <span className="text-slate-300" aria-hidden="true">·</span>
                <span className="whitespace-nowrap">
                  Built by{' '}
                  <a
                    href="https://aligillani.dev"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-extrabold text-slate-900 hover:text-blue-700 underline underline-offset-2"
                  >
                    Ali Gillani
                  </a>
                </span>
              </div>
            </div>
          </footer>
        </div>
      )}

      {/* Draggable Floating Owner Contact Ball */}
      <FloatingContactBall />

      {/* Clean Floating Toast Notification */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className={`fixed bottom-20 left-4 right-4 sm:left-auto sm:bottom-24 sm:right-5 z-50 rounded-xl px-4 py-2.5 text-xs font-bold shadow-lg border transition-all text-center sm:text-left ${
            toast.type === 'error'
              ? 'bg-rose-600 text-white border-rose-500'
              : toast.type === 'warn'
              ? 'bg-amber-500 text-white border-amber-400'
              : 'bg-slate-900 text-blue-200 border-blue-500/40'
          }`}
        >
          {toast.message}
        </div>
      )}
    </div>
  );
};
