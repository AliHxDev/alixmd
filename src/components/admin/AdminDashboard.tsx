import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  LayoutDashboard,
  Smartphone,
  Terminal,
  Send,
  Zap,
  Settings,
  LogOut,
  RefreshCw,
  ArrowLeft,
  ShieldCheck,
  Radio,
  Download,
  Plus,
  Loader2,
  Activity,
  Bot,
  Megaphone,
  Wrench,
} from 'lucide-react';
import { AdminOverview } from './AdminOverview.tsx';
import { ConnectedSessions } from './ConnectedSessions.tsx';
import { CommandManager } from './CommandManager.tsx';
import { MessageCenter } from './MessageCenter.tsx';
import { SenderBroadcast } from './SenderBroadcast.tsx';
import { BotControls } from './BotControls.tsx';
import { BotSettings } from './BotSettings.tsx';
import { AutoJoinManager } from './AutoJoinManager.tsx';
import { CreatedBotsManager } from './CreatedBotsManager.tsx';
import { MaintenanceSettings } from './MaintenanceSettings.tsx';
import { ToastContainer, type ToastMessage } from './Toast.tsx';
import { apiFetch } from '../../config/backendUrl.ts';
import { triggerDownloadAllCommandsZip } from '../../utils/downloadCommandsZip.ts';
import { formatUptime } from '../../utils/format.ts';
import type {
  AdminOverviewData,
  AdminCreatedBotRecord,
  ConnectedSessionClusterSummary,
  DynamicCommand,
  RestartEvent,
  LogEntry,
  BotStatus,
  MaintenanceModeStatus,
} from '../../types.ts';

interface AdminDashboardProps {
  token: string;
  onLogout: () => void;
  onBackToPublic?: () => void;
  publicStatus: BotStatus | null;
  maintenanceStatus?: MaintenanceModeStatus | null;
  onMaintenanceChanged?: (next: MaintenanceModeStatus) => void;
}

export type AdminTab =
  | 'overview'
  | 'sessions'
  | 'tenants'
  | 'commands'
  | 'autojoin'
  | 'send'
  | 'broadcast'
  | 'controls'
  | 'maintenance'
  | 'settings';

export const AdminDashboard: React.FC<AdminDashboardProps> = ({
  token,
  onLogout,
  onBackToPublic,
  publicStatus,
  maintenanceStatus,
  onMaintenanceChanged,
}) => {
  const [activeTab, setActiveTab] = useState<AdminTab>('overview');
  const [localMaintenance, setLocalMaintenance] = useState<MaintenanceModeStatus | null>(
    maintenanceStatus ?? null
  );
  const [createCommandSignal, setCreateCommandSignal] = useState(0);
  const [overviewData, setOverviewData] = useState<AdminOverviewData | null>(null);
  const [commands, setCommands] = useState<DynamicCommand[]>([]);
  const [sessions, setSessions] = useState<any[]>([]);
  const [createdBots, setCreatedBots] = useState<AdminCreatedBotRecord[]>([]);
  const [sessionsClusterSummary, setSessionsClusterSummary] = useState<ConnectedSessionClusterSummary | null>(null);
  const [restartHistory, setRestartHistory] = useState<RestartEvent[]>([]);
  const [recentLogs, setRecentLogs] = useState<LogEntry[]>([]);

  // Refs to keep callbacks stable and avoid redundant full-dashboard reloads
  const activeTabRef = useRef<AdminTab>('overview');
  const loadedTabsRef = useRef<Set<AdminTab>>(new Set());

  // Bot settings (prefix, bot_name, etc.)
  const [botSettings, setBotSettings] = useState<Record<string, string>>({});

  // Loading & Toasts
  const [isLoading, setIsLoading] = useState(false);
  const [tabLoading, setTabLoading] = useState<AdminTab | null>(null);
  const [isDownloadingCommandsZip, setIsDownloadingCommandsZip] = useState(false);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  useEffect(() => {
    activeTabRef.current = activeTab;
  }, [activeTab]);

  useEffect(() => {
    if (maintenanceStatus) {
      setLocalMaintenance(maintenanceStatus);
    }
  }, [maintenanceStatus]);

  const effectiveMaintenance = localMaintenance ?? maintenanceStatus ?? publicStatus?.maintenance ?? null;
  const anyMaintenanceActive = Boolean(
    effectiveMaintenance?.websiteEnabled || effectiveMaintenance?.creatorEnabled
  );

  const addToast = useCallback((type: ToastMessage['type'], message: string) => {
    const id = Math.random().toString(36).substring(2, 9);
    setToasts((prev) => [...prev, { id, type, message }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, []);

  const removeToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  // Helper for authorized API calls
  const authFetch = useCallback(
    async (url: string, options: RequestInit = {}) => {
      const headers = {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        ...(options.headers || {}),
      };
      const res = await apiFetch(url, { ...options, headers });
      if (res.status === 401) {
        addToast('error', 'Session expired. Please log in again.');
        onLogout();
        throw new Error('Unauthorized');
      }
      return res;
    },
    [token, onLogout, addToast]
  );

  // Fetch Overview Data (fast & lightweight)
  const fetchOverview = useCallback(async () => {
    try {
      const res = await authFetch('/api/admin/overview');
      if (res.ok) {
        const json = await res.json();
        if (json.success && json.data) {
          setOverviewData(json.data);
        }
      }
    } catch {
      // Handled
    }
  }, [authFetch]);

  // Fetch Sessions Data
  const fetchSessions = useCallback(async () => {
    try {
      const res = await authFetch('/api/admin/sessions');
      if (res.ok) {
        const json = await res.json();
        if (json.success && json.data?.sessions) {
          setSessions(json.data.sessions);
          if (json.data.clusterSummary) {
            setSessionsClusterSummary(json.data.clusterSummary);
          }
        }
      }
    } catch {
      // Handled
    }
  }, [authFetch]);

  // Fetch Created Bots & Link 1 Registry
  const fetchCreatedBots = useCallback(async () => {
    try {
      const res = await authFetch('/api/admin/tenants');
      if (res.ok) {
        const json = await res.json();
        if (json.success && Array.isArray(json.data?.tenants)) {
          setCreatedBots(json.data.tenants);
        }
      }
    } catch {
      // Handled
    }
  }, [authFetch]);

  // Fetch Commands
  const fetchCommands = useCallback(async () => {
    try {
      const res = await authFetch('/api/admin/commands');
      if (res.ok) {
        const json = await res.json();
        if (json.success && json.data) {
          setCommands(json.data);
        }
      }
    } catch {
      // Handled
    }
  }, [authFetch]);

  // Fetch Logs & Restart History in parallel
  const fetchLogs = useCallback(async () => {
    try {
      const [resHistory, resLogs] = await Promise.all([
        authFetch('/api/admin/restart-history'),
        authFetch('/api/admin/logs'),
      ]);

      const [histJson, logsJson] = await Promise.all([
        resHistory.ok ? resHistory.json() : Promise.resolve(null),
        resLogs.ok ? resLogs.json() : Promise.resolve(null),
      ]);

      if (histJson?.success && histJson.data) {
        setRestartHistory(histJson.data);
      }
      if (logsJson?.success && logsJson.data) {
        setRecentLogs(logsJson.data.botLogs || []);
      }
    } catch {
      // Handled
    }
  }, [authFetch]);

  // Fetch bot settings (prefix, bot name, etc.)
  const fetchSettings = useCallback(async () => {
    try {
      const res = await authFetch('/api/admin/settings');
      if (res.ok) {
        const json = await res.json();
        if (json.success && json.data) {
          setBotSettings(json.data);
        }
      }
    } catch {
      // Handled
    }
  }, [authFetch]);

  // Load only the data needed for a specific tab
  const loadTabData = useCallback(
    async (tab: AdminTab, showSpinner = false) => {
      if (showSpinner) setTabLoading(tab);
      try {
        switch (tab) {
          case 'overview':
            await fetchOverview();
            break;
          case 'sessions':
          case 'broadcast':
            await fetchSessions();
            break;
          case 'tenants':
            await fetchCreatedBots();
            break;
          case 'commands':
            await fetchCommands();
            break;
          case 'controls':
            await fetchLogs();
            break;
          case 'settings':
            await fetchSettings();
            break;
          default:
            break;
        }
        loadedTabsRef.current.add(tab);
      } finally {
        if (showSpinner) {
          setTabLoading((curr) => (curr === tab ? null : curr));
        }
      }
    },
    [fetchOverview, fetchSessions, fetchCreatedBots, fetchCommands, fetchLogs, fetchSettings]
  );

  // Fast targeted refresh (Overview + currently active tab only)
  const refreshActiveData = useCallback(async () => {
    setIsLoading(true);
    const current = activeTabRef.current;
    const tasks: Promise<unknown>[] = [fetchOverview()];
    if (current === 'sessions' || current === 'broadcast') tasks.push(fetchSessions());
    else if (current === 'tenants') tasks.push(fetchCreatedBots());
    else if (current === 'commands') tasks.push(fetchCommands());
    else if (current === 'controls') tasks.push(fetchLogs());
    else if (current === 'settings') tasks.push(fetchSettings());
    await Promise.all(tasks);
    setIsLoading(false);
  }, [fetchOverview, fetchSessions, fetchCreatedBots, fetchCommands, fetchLogs, fetchSettings]);

  // Initial fast boot: fetch overview, settings & sessions in parallel so Sessions/Broadcast sync immediately after deploy
  useEffect(() => {
    let cancelled = false;
    let prefetchTimer: number | null = null;
    setIsLoading(true);
    Promise.all([fetchOverview(), fetchSettings(), fetchSessions()]).finally(() => {
      if (!cancelled) {
        loadedTabsRef.current.add('overview');
        loadedTabsRef.current.add('settings');
        loadedTabsRef.current.add('sessions');
        setIsLoading(false);
        prefetchTimer = window.setTimeout(() => {
          if (!cancelled && !loadedTabsRef.current.has('commands')) {
            void fetchCommands().then(() => {
              if (!cancelled) loadedTabsRef.current.add('commands');
            });
          }
        }, 350);
      }
    });

    const onVisibilityChange = () => {
      if (!document.hidden) {
        fetchOverview();
        if (activeTabRef.current === 'sessions' || activeTabRef.current === 'broadcast') {
          fetchSessions();
        }
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      cancelled = true;
      if (prefetchTimer !== null) window.clearTimeout(prefetchTimer);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [fetchOverview, fetchSettings, fetchSessions, fetchCommands]);

  // Adaptive visibility-aware polling: poll every 4s while any session is connecting or a cluster server is booting
  // right after deploy, then settle to 15s once everything is online and synced.
  const isClusterSettling =
    sessions.some((s) => s.connectionStatus === 'connecting') ||
    Boolean(
      sessionsClusterSummary &&
        sessionsClusterSummary.totalServers > 1 &&
        sessionsClusterSummary.onlineServers < sessionsClusterSummary.totalServers
    ) ||
    Boolean(
      overviewData &&
        overviewData.clusterTotalServers &&
        overviewData.clusterOnlineServers !== undefined &&
        overviewData.clusterOnlineServers < overviewData.clusterTotalServers
    ) ||
    Boolean(overviewData && overviewData.systemUptime < 60 && sessions.length === 0);

  useEffect(() => {
    const pollMs = isClusterSettling ? 4000 : 15000;
    const interval = setInterval(() => {
      if (document.hidden) return;
      fetchOverview();
      if (
        isClusterSettling ||
        activeTabRef.current === 'sessions' ||
        activeTabRef.current === 'broadcast'
      ) {
        fetchSessions();
      } else if (activeTabRef.current === 'tenants') {
        fetchCreatedBots();
      }
    }, pollMs);
    return () => clearInterval(interval);
  }, [isClusterSettling, fetchOverview, fetchSessions, fetchCreatedBots]);

  // Lazy-load tab data on first visit; always silently refresh live sessions when entering Sessions or Broadcast
  useEffect(() => {
    if (!loadedTabsRef.current.has(activeTab)) {
      loadTabData(activeTab, true);
    } else if (activeTab === 'sessions' || activeTab === 'broadcast') {
      void fetchSessions();
    }
  }, [activeTab, loadTabData, fetchSessions]);

  // Handlers
  const handleRestartWorker = async (reason?: string) => {
    const res = await authFetch('/api/admin/restart', {
      method: 'POST',
      body: JSON.stringify({ reason }),
    });
    const json = await res.json();
    if (!res.ok || !json.success) {
      throw new Error(json.error || 'Worker restart failed');
    }
    addToast('success', 'Bot worker supervisor restarted successfully.');
    await Promise.all([fetchOverview(), fetchLogs()]);
  };

  const handleReconnectSession = async (
    sessionId?: string,
    phoneNumber?: string,
    workerUrl?: string | null
  ) => {
    const res = await authFetch('/api/admin/sessions/reconnect', {
      method: 'POST',
      body: JSON.stringify({ sessionId, phoneNumber, workerUrl }),
    });
    const json = await res.json();
    if (!res.ok || !json.success) {
      throw new Error(json.error || 'Failed to reconnect session');
    }
    addToast('success', json.message || 'WhatsApp reconnect signal dispatched to socket.');
    await Promise.all([fetchOverview(), fetchSessions()]);
  };

  const handleDisconnectSession = async (
    sessionId: string,
    phoneNumber?: string,
    workerUrl?: string | null
  ) => {
    const res = await authFetch('/api/admin/sessions/disconnect', {
      method: 'POST',
      body: JSON.stringify({ sessionId, phoneNumber, workerUrl }),
    });
    const json = await res.json();
    if (!res.ok || !json.success) {
      throw new Error(json.error || 'Failed to disconnect session');
    }
    addToast('warn', json.message || 'Session disconnected and credentials cleared.');
    await Promise.all([fetchOverview(), fetchSessions()]);
  };

  const handleDeleteCreatedBot = async (userId: string, label: string) => {
    const res = await authFetch(`/api/admin/tenants/${encodeURIComponent(userId)}`, {
      method: 'DELETE',
    });
    const json = await res.json();
    if (!res.ok || !json.success) {
      throw new Error(json.error || 'Failed to delete created bot');
    }
    addToast('info', `Removed created bot ${label}.`);
    await Promise.all([fetchOverview(), fetchCreatedBots()]);
  };

  const handleUpdateCreatedBotPlan = async (
    userId: string,
    label: string,
    payload: { tier: 'free' | 'pro' | 'vip'; maxPairedNumbers: number; expiresAt: string }
  ) => {
    const res = await authFetch(`/api/admin/tenants/${encodeURIComponent(userId)}/plan`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok || !json.success) {
      throw new Error(json.error || json.message || 'Failed to update creator plan');
    }
    addToast(
      'success',
      `Updated ${label} plan to ${payload.tier.toUpperCase()} (${payload.maxPairedNumbers} paired numbers limit).`
    );
    await fetchCreatedBots();
  };

  const handleCreateCommand = async (data: any) => {
    const res = await authFetch('/api/admin/commands', {
      method: 'POST',
      body: JSON.stringify(data),
    });
    const json = await res.json();
    if (!res.ok || !json.success) {
      throw new Error(json.error || 'Failed to create command');
    }
    const baseMsg =
      json.notification && json.notification.sent > 0
        ? `Command .${json.data.name} created & announcement sent to ${json.notification.sent} connected numbers!`
        : `Command .${json.data.name} created successfully!`;
    addToast('success', baseMsg);
    await Promise.all([fetchCommands(), fetchOverview()]);
  };

  const handleUpdateCommand = async (id: number, data: any) => {
    const res = await authFetch(`/api/admin/commands/${id}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    });
    const json = await res.json();
    if (!res.ok || !json.success) {
      throw new Error(json.error || 'Failed to update command');
    }
    addToast('success', `Command .${json.data.name} updated.`);
    await Promise.all([fetchCommands(), fetchOverview()]);
  };

  const handleDeleteCommand = async (id: number) => {
    const res = await authFetch(`/api/admin/commands/${id}`, {
      method: 'DELETE',
    });
    const json = await res.json();
    if (!res.ok || !json.success) {
      throw new Error(json.error || 'Failed to delete command');
    }
    addToast('info', 'Command deleted successfully.');
    await Promise.all([fetchCommands(), fetchOverview()]);
  };

  const handleToggleCommand = async (id: number, enabled: boolean) => {
    const res = await authFetch(`/api/admin/commands/${id}/toggle`, {
      method: 'POST',
      body: JSON.stringify({ enabled }),
    });
    const json = await res.json();
    if (!res.ok || !json.success) {
      throw new Error(json.error || 'Failed to toggle command');
    }
    addToast('info', `Command status set to ${enabled ? 'Enabled' : 'Disabled'}.`);
    await Promise.all([fetchCommands(), fetchOverview()]);
  };

  const handleUploadJs = async (payloadOrFileName: any, maybeContent?: string) => {
    const body =
      typeof payloadOrFileName === 'string'
        ? { fileName: payloadOrFileName, content: maybeContent }
        : payloadOrFileName;

    const res = await authFetch('/api/admin/commands/upload-js', {
      method: 'POST',
      body: JSON.stringify(body),
    });
    const json = await res.json();
    if (res.status === 409 && json.code === 'COMMAND_EXISTS') {
      return json;
    }
    if (!res.ok || !json.success) {
      throw new Error(json.error || 'Script validation failed');
    }
    addToast('success', json.message || 'Script validated and registered.');
    await Promise.all([fetchCommands(), fetchOverview()]);
    return json;
  };

  const handleReloadCommand = async (id: number) => {
    const res = await authFetch(`/api/admin/commands/${id}/reload`, {
      method: 'POST',
    });
    const json = await res.json();
    if (!res.ok || !json.success) {
      throw new Error(json.error || 'Failed to reload command');
    }
    addToast('success', json.message || 'Command reloaded successfully.');
    await fetchCommands();
    return json;
  };

  const handleDownloadAllCommandsZip = async () => {
    if (isDownloadingCommandsZip) return;
    setIsDownloadingCommandsZip(true);
    addToast('info', 'Preparing A-to-Z All Commands (.ZIP) archive...');
    try {
      const { totalCommands } = await triggerDownloadAllCommandsZip({
        token,
        prefix: botSettings.prefix || '.',
      });
      addToast('success', `Downloaded all ${totalCommands} bot commands A-to-Z (.ZIP)!`);
    } catch (err: any) {
      addToast('error', err?.message || 'Failed to download commands ZIP');
    } finally {
      setIsDownloadingCommandsZip(false);
    }
  };

  const handleSendMessage = async (recipient: string, message: string) => {
    const res = await authFetch('/api/admin/messages/send', {
      method: 'POST',
      body: JSON.stringify({ recipient, message }),
    });
    const json = await res.json();
    if (!res.ok || !json.success) {
      throw new Error(json.error || 'Failed to send WhatsApp message');
    }
    addToast('success', `Message dispatched to +${recipient}!`);
    fetchOverview();
    return json.data;
  };

  const handleBroadcastMessage = async (
    message: string,
    targetType: 'all' | 'groups' | 'contacts'
  ) => {
    const res = await authFetch('/api/admin/messages/broadcast', {
      method: 'POST',
      body: JSON.stringify({ message, targetType }),
    });
    const json = await res.json();
    if (!res.ok || !json.success) {
      throw new Error(json.error || 'Failed to dispatch broadcast');
    }
    addToast(
      'success',
      `Broadcast completed! Sent: ${json.data.sent}, Failed: ${json.data.failed}`
    );
    fetchOverview();
    return json.data;
  };

  const handleSaveSetting = async (key: string, value: string) => {
    const res = await authFetch('/api/admin/settings', {
      method: 'PUT',
      body: JSON.stringify({ key, value }),
    });
    const json = await res.json();
    if (!res.ok || !json.success) {
      throw new Error(json.error || 'Failed to save setting');
    }
    setBotSettings((prev) => ({ ...prev, [key]: value }));
    addToast('success', `Setting "${key}" saved.`);
  };

  const handleSaveBatchSettings = async (settingsMap: Record<string, string>) => {
    const res = await authFetch('/api/admin/settings', {
      method: 'PUT',
      body: JSON.stringify({ settings: settingsMap }),
    });
    const json = await res.json();
    if (!res.ok || !json.success) {
      throw new Error(json.error || 'Failed to save batch settings');
    }
    setBotSettings((prev) => ({ ...prev, ...settingsMap }));
    addToast('success', json.message || 'Settings saved successfully.');
  };

  const handleLogoutClick = async () => {
    try {
      await authFetch('/api/admin/logout', { method: 'POST' });
    } catch {
      // ignore
    }
    onLogout();
  };

  // Derive instant KPI metrics from overviewData first so first paint is complete before lazy tabs load
  const isConnected = overviewData?.bot.connected ?? publicStatus?.connected ?? false;
  const connectedNumber = overviewData?.bot.phoneNumber ?? publicStatus?.phoneNumber ?? null;
  const officialOwnerNumber = '923402748529';

  const totalCommandsCount =
    commands.length > 0 ? commands.length : (overviewData?.totalCommands ?? 0);
  const enabledCommandsCount =
    commands.length > 0
      ? commands.filter((c) => c.enabled !== 0).length
      : (overviewData?.enabledCommands ?? 0);
  const totalSessionsCount =
    sessions.length > 0
      ? Math.max(sessions.length, overviewData?.totalConnectedAccounts ?? 0)
      : Math.max(isConnected ? 1 : 0, overviewData?.totalConnectedAccounts ?? 0);
  const openSessionsCount =
    sessions.length > 0
      ? sessions.filter((s) => s.connectionStatus === 'open').length
      : (overviewData?.onlineSessionsCount ?? (isConnected ? 1 : 0));

  const totalCreatedBotsCount =
    createdBots.length > 0 ? createdBots.length : (overviewData?.totalCreatedBots ?? 0);

  const navItems: Array<{
    id: AdminTab;
    label: string;
    icon: React.FC<{ className?: string }>;
    activeIconColor: string;
    count?: number;
  }> = [
    { id: 'overview', label: 'Overview', icon: LayoutDashboard, activeIconColor: 'text-blue-400' },
    {
      id: 'commands',
      label: 'Commands',
      icon: Terminal,
      activeIconColor: 'text-blue-400',
      count: totalCommandsCount,
    },
    {
      id: 'sessions',
      label: 'Sessions',
      icon: Smartphone,
      activeIconColor: 'text-indigo-400',
      count: totalSessionsCount,
    },
    {
      id: 'tenants',
      label: 'Created Bots',
      icon: Bot,
      activeIconColor: 'text-purple-400',
      count: totalCreatedBotsCount,
    },
    { id: 'autojoin', label: 'Channels', icon: Radio, activeIconColor: 'text-sky-400' },
    { id: 'send', label: 'Dispatch', icon: Send, activeIconColor: 'text-emerald-400' },
    { id: 'broadcast', label: 'Broadcast', icon: Megaphone, activeIconColor: 'text-blue-400' },
    { id: 'controls', label: 'Controls', icon: Zap, activeIconColor: 'text-amber-400' },
    { id: 'settings', label: 'Settings', icon: Settings, activeIconColor: 'text-slate-300' },
    { id: 'maintenance', label: 'Maintenance', icon: Wrench, activeIconColor: 'text-amber-400' },
  ];

  const handleCreateCommandClick = () => {
    setActiveTab('commands');
    setCreateCommandSignal((n) => n + 1);
  };

  return (
    <div className="flex flex-col min-h-dvh w-full overflow-x-clip">
      {/* Toast Notifications */}
      <ToastContainer toasts={toasts} onDismiss={removeToast} />

      {/* ================================================================= */}
      {/* STICKY EXECUTIVE TOP CONSOLE HEADER (Mobile-First Responsive)     */}
      {/* ================================================================= */}
      <header className="sticky top-0 z-40 exec-header w-full">
        <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 py-2.5 sm:py-3 flex items-center justify-between gap-2 sm:gap-3">
          {/* Left Zone */}
          <div className="flex items-center gap-2 sm:gap-3 min-w-0 flex-1">
            {onBackToPublic && (
              <button
                type="button"
                onClick={onBackToPublic}
                className="exec-util-btn w-9 h-9 rounded-xl flex items-center justify-center shrink-0 cursor-pointer"
                title="Back to Website"
                aria-label="Back to Website"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
            )}

            <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl exec-navy flex items-center justify-center shrink-0 shadow-sm">
              <ShieldCheck className="w-4 h-4 sm:w-5 sm:h-5 text-blue-400" />
            </div>

            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
                <span className="text-sm sm:text-base font-extrabold text-slate-950 tracking-tight truncate">
                  {botSettings.bot_name || 'ALI-MD BOT'}
                </span>
                <span className="px-1.5 sm:px-2 py-0.5 rounded-md bg-slate-900 text-white text-[9px] sm:text-[10px] font-bold uppercase tracking-wider shrink-0">
                  <span className="sm:hidden">ADMIN</span>
                  <span className="hidden sm:inline">ADMIN CONSOLE</span>
                </span>
                <span className="hidden md:inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-emerald-50 border border-emerald-200/80 text-emerald-700 text-[10px] font-bold shrink-0">
                  <span className="relative flex h-1.5 w-1.5">
                    <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                    <span className="relative inline-flex rounded-full h-1.5 w-1.5 bg-emerald-500" />
                  </span>
                  <span>Live Telemetry</span>
                </span>
              </div>
              <p className="text-[11px] text-slate-500 font-medium truncate mt-0.5">
                <span className="hidden sm:inline">Multi-Device Supervisor • </span>
                <span className="font-mono text-slate-600">
                  +{connectedNumber || officialOwnerNumber}
                </span>
              </p>
            </div>
          </div>

          {/* Right Zone: Streamlined Utility Controls */}
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setActiveTab('settings')}
              className={`exec-util-btn hidden md:inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold cursor-pointer ${
                activeTab === 'settings'
                  ? 'ring-2 ring-blue-600/20 border-blue-300 text-blue-700'
                  : ''
              }`}
              title="Profile & Security Settings"
            >
              <Settings className="w-3.5 h-3.5 text-slate-500" />
              <span>Security</span>
            </button>

            <button
              type="button"
              onClick={handleDownloadAllCommandsZip}
              disabled={isDownloadingCommandsZip}
              className="exec-util-btn hidden sm:inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold cursor-pointer disabled:opacity-50"
              title="Export All A–Z Commands (.ZIP)"
            >
              {isDownloadingCommandsZip ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-600" />
              ) : (
                <Download className="w-3.5 h-3.5 text-blue-600" />
              )}
              <span>Export ZIP</span>
            </button>

            <button
              type="button"
              onClick={refreshActiveData}
              disabled={isLoading}
              className="exec-util-btn w-9 h-9 rounded-xl flex items-center justify-center cursor-pointer disabled:opacity-50"
              title="Refresh Telemetry"
              aria-label="Refresh Telemetry"
            >
              <RefreshCw
                className={`w-4 h-4 text-slate-600 ${isLoading ? 'animate-spin text-blue-600' : ''}`}
              />
            </button>

            <button
              type="button"
              onClick={handleLogoutClick}
              className="inline-flex items-center justify-center gap-1.5 h-9 px-2.5 sm:px-3 rounded-xl text-xs font-bold bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200/80 transition-colors cursor-pointer"
              aria-label="Sign Out"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Sign Out</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Executive Workspace Container */}
      <main className="flex-1 w-full max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 py-4 sm:py-7 space-y-4 sm:space-y-6">
        {anyMaintenanceActive && activeTab !== 'maintenance' && (
          <div className="rounded-2xl bg-amber-50 border border-amber-300/90 px-4 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 text-xs text-amber-950">
            <div className="flex items-center gap-2.5 font-semibold">
              <Wrench className="w-4 h-4 text-amber-600 shrink-0" />
              <span>
                Maintenance Mode Active:{' '}
                <strong>
                  {effectiveMaintenance?.websiteEnabled && effectiveMaintenance?.creatorEnabled
                    ? 'Full Website & Bot Creator'
                    : effectiveMaintenance?.websiteEnabled
                    ? 'Full Website'
                    : 'Bot Creator Only'}
                </strong>
                . Admin access and running WhatsApp bots remain online.
              </span>
            </div>
            <button
              type="button"
              onClick={() => setActiveTab('maintenance')}
              className="px-3 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-[11px] shrink-0 self-start sm:self-auto cursor-pointer"
            >
              Manage Maintenance
            </button>
          </div>
        )}

        {/* =============================================================== */}
        {/* 4-CARD EXECUTIVE KPI RIBBON                                     */}
        {/* =============================================================== */}
        <section
          aria-label="Executive KPI Summary"
          className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-4"
        >
          {/* KPI 1: Commands Registry (Blue) */}
          <button
            type="button"
            onClick={() => setActiveTab('commands')}
            className={`exec-glass exec-glass-interactive rounded-2xl p-3 sm:p-5 text-left flex flex-col justify-between gap-2.5 sm:gap-4 cursor-pointer min-w-0 ${
              activeTab === 'commands' ? 'ring-2 ring-blue-600/35 !border-blue-400' : ''
            }`}
          >
            <div className="flex items-center justify-between gap-1.5 w-full min-w-0">
              <span className="text-[10px] font-bold uppercase tracking-wider sm:tracking-widest text-slate-500 truncate">
                Commands
              </span>
              <span className="w-7 h-7 sm:w-8 sm:h-8 rounded-lg sm:rounded-xl bg-blue-50 border border-blue-200/70 text-blue-600 flex items-center justify-center shrink-0">
                <Terminal className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
              </span>
            </div>
            <div className="flex flex-wrap items-end justify-between gap-1.5 w-full">
              <span className="text-xl sm:text-3xl font-extrabold text-slate-950 tabular-nums tracking-tight leading-none">
                {totalCommandsCount}
              </span>
              <span className="px-1.5 sm:px-2 py-0.5 rounded-md sm:rounded-lg bg-blue-50 text-blue-700 border border-blue-200/60 text-[10px] font-bold tabular-nums whitespace-nowrap">
                {enabledCommandsCount} Active
              </span>
            </div>
          </button>

          {/* KPI 2: Executed Commands Traffic (Emerald) */}
          <button
            type="button"
            onClick={() => setActiveTab('overview')}
            className={`exec-glass exec-glass-interactive rounded-2xl p-3 sm:p-5 text-left flex flex-col justify-between gap-2.5 sm:gap-4 cursor-pointer min-w-0 ${
              activeTab === 'overview' ? 'ring-2 ring-emerald-600/35 !border-emerald-400' : ''
            }`}
          >
            <div className="flex items-center justify-between gap-1.5 w-full min-w-0">
              <span className="text-[10px] font-bold uppercase tracking-wider sm:tracking-widest text-slate-500 truncate">
                Commands Run
              </span>
              <span className="w-7 h-7 sm:w-8 sm:h-8 rounded-lg sm:rounded-xl bg-emerald-50 border border-emerald-200/70 text-emerald-600 flex items-center justify-center shrink-0">
                <Activity className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
              </span>
            </div>
            <div className="flex flex-wrap items-end justify-between gap-1.5 w-full">
              <span className="text-xl sm:text-3xl font-extrabold text-slate-950 tabular-nums tracking-tight leading-none">
                {overviewData?.bot.executedCommandsCount ?? 0}
              </span>
              <span className="px-1.5 sm:px-2 py-0.5 rounded-md sm:rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200/60 text-[10px] font-bold tabular-nums whitespace-nowrap">
                {overviewData?.bot.processedMessagesCount ?? 0} Processed
              </span>
            </div>
          </button>

          {/* KPI 3: Connected Sessions (Indigo) */}
          <button
            type="button"
            onClick={() => setActiveTab('sessions')}
            className={`exec-glass exec-glass-interactive rounded-2xl p-3 sm:p-5 text-left flex flex-col justify-between gap-2.5 sm:gap-4 cursor-pointer min-w-0 ${
              activeTab === 'sessions' ? 'ring-2 ring-indigo-600/35 !border-indigo-400' : ''
            }`}
          >
            <div className="flex items-center justify-between gap-1.5 w-full min-w-0">
              <span className="text-[10px] font-bold uppercase tracking-wider sm:tracking-widest text-slate-500 truncate">
                Sessions
              </span>
              <span className="w-7 h-7 sm:w-8 sm:h-8 rounded-lg sm:rounded-xl bg-indigo-50 border border-indigo-200/70 text-indigo-600 flex items-center justify-center shrink-0">
                <Smartphone className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
              </span>
            </div>
            <div className="flex flex-wrap items-end justify-between gap-1.5 w-full">
              <span className="text-xl sm:text-3xl font-extrabold text-slate-950 tabular-nums tracking-tight leading-none">
                {totalSessionsCount}
              </span>
              <span className="px-1.5 sm:px-2 py-0.5 rounded-md sm:rounded-lg bg-indigo-50 text-indigo-700 border border-indigo-200/60 text-[10px] font-bold tabular-nums whitespace-nowrap">
                {openSessionsCount > 0 ? `${openSessionsCount} Online` : 'Standby'}
              </span>
            </div>
          </button>

          {/* KPI 4: Worker Uptime & RAM (Amber) */}
          <button
            type="button"
            onClick={() => setActiveTab('controls')}
            className={`exec-glass exec-glass-interactive rounded-2xl p-3 sm:p-5 text-left flex flex-col justify-between gap-2.5 sm:gap-4 cursor-pointer min-w-0 ${
              activeTab === 'controls' ? 'ring-2 ring-amber-500/40 !border-amber-400' : ''
            }`}
          >
            <div className="flex items-center justify-between gap-1.5 w-full min-w-0">
              <span className="text-[10px] font-bold uppercase tracking-wider sm:tracking-widest text-slate-500 truncate">
                Uptime
              </span>
              <span className="w-7 h-7 sm:w-8 sm:h-8 rounded-lg sm:rounded-xl bg-amber-50 border border-amber-200/80 text-amber-600 flex items-center justify-center shrink-0">
                <Zap className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
              </span>
            </div>
            <div className="flex flex-wrap items-end justify-between gap-1.5 w-full">
              <span className="text-xl sm:text-3xl font-extrabold text-slate-950 tabular-nums tracking-tight leading-none">
                {formatUptime(overviewData?.systemUptime ?? 0)}
              </span>
              <span className="px-1.5 sm:px-2 py-0.5 rounded-md sm:rounded-lg bg-amber-50 text-amber-800 border border-amber-200/70 text-[10px] font-bold font-mono tabular-nums whitespace-nowrap">
                {overviewData?.memory.heapUsedMb ?? 0} MB
              </span>
            </div>
          </button>
        </section>

        {/* =============================================================== */}
        {/* RESPONSIVE WORKSPACE NAVIGATION BAR + PRIMARY CTA               */}
        {/* Mobile (<md): 4x2 touch grid (all 8 tabs visible, zero hidden   */}
        {/* horizontal scroll) + Create/Export bar                          */}
        {/* Desktop (md+): sleek segmented pill bar + Emerald CTA           */}
        {/* =============================================================== */}
        <div className="space-y-2.5 md:space-y-0 md:flex md:items-center md:justify-between md:gap-2 xl:gap-3">
          {/* Mobile 3x3 Quick Navigation Grid */}
          <nav
            aria-label="Mobile Admin Workspace Tabs"
            className="md:hidden exec-glass rounded-2xl p-1.5 grid grid-cols-3 gap-1"
          >
            {navItems.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              const isMaintenanceTab = item.id === 'maintenance';
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`relative px-1.5 py-2 rounded-xl text-[11px] font-bold flex flex-col items-center justify-center gap-1 transition-colors cursor-pointer min-h-[52px] ${
                    isMaintenanceTab ? 'col-span-3 flex-row gap-2 min-h-[42px]' : ''
                  } ${
                    isActive
                      ? 'bg-slate-900 text-white shadow-xs'
                      : isMaintenanceTab && anyMaintenanceActive
                      ? 'bg-amber-50 text-amber-900 border border-amber-300'
                      : 'text-slate-700 hover:text-slate-950 hover:bg-slate-100/80'
                  }`}
                >
                  <Icon
                    className={`w-4 h-4 shrink-0 ${
                      isActive
                        ? item.activeIconColor
                        : isMaintenanceTab && anyMaintenanceActive
                        ? 'text-amber-600'
                        : 'text-slate-500'
                    }`}
                  />
                  <span className="truncate max-w-full leading-none">{item.label}</span>
                  {isMaintenanceTab && anyMaintenanceActive && (
                    <span className="px-1.5 py-0.5 rounded bg-amber-500 text-slate-950 text-[9px] font-extrabold uppercase leading-none">
                      ON
                    </span>
                  )}
                  {item.count !== undefined && item.count > 0 && (
                    <span
                      className={`absolute top-1 right-1 px-1 py-0.2 rounded text-[9px] font-mono font-bold tabular-nums leading-tight ${
                        isActive ? 'bg-white/20 text-white' : 'bg-slate-200/80 text-slate-700'
                      }`}
                    >
                      {item.count > 999 ? '999+' : item.count}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          {/* Mobile Quick Actions Row */}
          <div className="md:hidden grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={handleCreateCommandClick}
              className="exec-emerald-btn px-3 py-2.5 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer min-h-[42px]"
            >
              <Plus className="w-4 h-4" />
              <span>Create Command</span>
            </button>
            <button
              type="button"
              onClick={handleDownloadAllCommandsZip}
              disabled={isDownloadingCommandsZip}
              className="exec-util-btn px-3 py-2.5 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 min-h-[42px]"
            >
              {isDownloadingCommandsZip ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-600" />
              ) : (
                <Download className="w-3.5 h-3.5 text-blue-600" />
              )}
              <span>Export ZIP</span>
            </button>
          </div>

          {/* Desktop Segmented Navigation Bar */}
          <nav
            aria-label="Admin Workspace Tabs"
            className="hidden md:flex exec-glass rounded-2xl p-1 lg:p-1.5 items-center gap-0.5 2xl:gap-1 overflow-x-auto no-scrollbar min-w-0"
          >
            {navItems.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              const isMaintenanceTab = item.id === 'maintenance';
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`px-1.5 xl:px-2 py-2 rounded-xl text-[11px] 2xl:text-xs font-bold flex items-center gap-1 transition-colors cursor-pointer shrink-0 ${
                    isActive
                      ? 'bg-slate-900 text-white shadow-sm'
                      : isMaintenanceTab && anyMaintenanceActive
                      ? 'bg-amber-50 text-amber-900 border border-amber-300'
                      : 'text-slate-700 hover:text-slate-950 hover:bg-slate-100/80'
                  }`}
                >
                  <Icon
                    className={`w-3.5 h-3.5 shrink-0 ${
                      isActive
                        ? item.activeIconColor
                        : isMaintenanceTab && anyMaintenanceActive
                        ? 'text-amber-600'
                        : 'text-slate-500'
                    }`}
                  />
                  <span className="whitespace-nowrap">{item.label}</span>
                  {isMaintenanceTab && anyMaintenanceActive && (
                    <span className="px-1 py-0.5 rounded bg-amber-500 text-slate-950 text-[9px] font-extrabold uppercase leading-none">
                      ON
                    </span>
                  )}
                  {item.count !== undefined && item.count > 0 && (
                    <span
                      className={`px-1 py-0.5 rounded text-[9px] 2xl:text-[10px] font-mono font-bold tabular-nums leading-none ${
                        isActive ? 'bg-white/15 text-white' : 'bg-slate-200/70 text-slate-700'
                      }`}
                    >
                      {item.count}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          {/* Desktop Emerald Primary CTA Button */}
          <button
            type="button"
            onClick={handleCreateCommandClick}
            className="hidden md:flex exec-emerald-btn px-2.5 2xl:px-3 py-2 rounded-xl text-xs font-bold items-center justify-center gap-1.5 cursor-pointer shrink-0 whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5 shrink-0" />
            <span className="2xl:hidden">Create</span>
            <span className="hidden 2xl:inline">Create Command</span>
          </button>
        </div>

        {/* =============================================================== */}
        {/* TAB WORKSPACE CONTENT                                           */}
        {/* =============================================================== */}
        <div className="pb-10">
          {tabLoading === activeTab &&
          ((activeTab === 'commands' && commands.length === 0) ||
            (activeTab === 'sessions' && sessions.length === 0) ||
            (activeTab === 'tenants' && createdBots.length === 0) ||
            (activeTab === 'controls' &&
              restartHistory.length === 0 &&
              recentLogs.length === 0)) ? (
            <div className="exec-glass rounded-3xl p-10 flex flex-col items-center justify-center gap-3 text-center">
              <Loader2 className="w-6 h-6 animate-spin text-blue-600" />
              <p className="text-xs font-bold text-slate-600">Loading workspace data...</p>
            </div>
          ) : (
            <>
              {activeTab === 'overview' && (
                <AdminOverview
                  data={overviewData}
                  onNavigateTab={(tab) => setActiveTab(tab as AdminTab)}
                  onQuickRestart={() =>
                    handleRestartWorker('Quick restart from Overview Dashboard')
                  }
                />
              )}

              {activeTab === 'sessions' && (
                <ConnectedSessions
                  sessions={sessions}
                  clusterSummary={sessionsClusterSummary}
                  token={token}
                  onRefresh={fetchSessions}
                  onReconnect={handleReconnectSession}
                  onRestartWorker={() =>
                    handleRestartWorker('Worker restarted from sessions panel')
                  }
                  onDisconnect={handleDisconnectSession}
                  isLoading={isLoading || tabLoading === 'sessions'}
                />
              )}

              {activeTab === 'tenants' && (
                <CreatedBotsManager
                  tenants={createdBots}
                  isLoading={isLoading || tabLoading === 'tenants'}
                  onRefresh={fetchCreatedBots}
                  onDeleteTenant={handleDeleteCreatedBot}
                  onUpdateTenantPlan={handleUpdateCreatedBotPlan}
                />
              )}

              {activeTab === 'commands' && (
                <CommandManager
                  commands={commands}
                  configuredPrefix={botSettings.prefix || '.'}
                  openCreateSignal={createCommandSignal}
                  onRefresh={fetchCommands}
                  onCreateCommand={handleCreateCommand}
                  onUpdateCommand={handleUpdateCommand}
                  onDeleteCommand={handleDeleteCommand}
                  onToggleCommand={handleToggleCommand}
                  onUploadJs={handleUploadJs}
                  onReloadCommand={handleReloadCommand}
                  onDownloadAllCommandsZip={handleDownloadAllCommandsZip}
                  isDownloadingCommandsZip={isDownloadingCommandsZip}
                  token={token}
                />
              )}

              {activeTab === 'autojoin' && (
                <AutoJoinManager
                  token={token}
                  onRefresh={refreshActiveData}
                  isBotConnected={isConnected}
                />
              )}

              {activeTab === 'send' && (
                <MessageCenter
                  token={token}
                  connectedNumber={connectedNumber}
                  isConnected={isConnected || openSessionsCount > 0}
                  onSendMessage={handleSendMessage}
                  onBroadcastMessage={handleBroadcastMessage}
                />
              )}

              {activeTab === 'broadcast' && (
                <SenderBroadcast
                  token={token}
                  sessions={sessions}
                  isLoadingSessions={isLoading || tabLoading === 'broadcast'}
                  onRefreshSessions={fetchSessions}
                />
              )}

              {activeTab === 'controls' && (
                <BotControls
                  onRestartWorker={handleRestartWorker}
                  onReconnectSession={handleReconnectSession}
                  restartHistory={restartHistory}
                  recentLogs={recentLogs}
                  workerStatus={overviewData?.bot.workerStatus}
                  isWhatsappConnected={isConnected}
                />
              )}

              {activeTab === 'maintenance' && (
                <MaintenanceSettings
                  token={token}
                  onStatusChanged={(next) => {
                    setLocalMaintenance(next);
                    onMaintenanceChanged?.(next);
                  }}
                  onNotify={(type, msg) => addToast(type, msg)}
                />
              )}

              {activeTab === 'settings' && (
                <BotSettings
                  token={token}
                  onSaveSetting={handleSaveSetting}
                  onSaveBatchSettings={handleSaveBatchSettings}
                  onRefresh={refreshActiveData}
                />
              )}
            </>
          )}
        </div>
      </main>
    </div>
  );
};
