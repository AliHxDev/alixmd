import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  LayoutDashboard,
  Smartphone,
  Terminal,
  Inbox,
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
} from 'lucide-react';
import { AdminOverview } from './AdminOverview.tsx';
import { ConnectedSessions } from './ConnectedSessions.tsx';
import { CommandManager } from './CommandManager.tsx';
import { InboxView } from './InboxView.tsx';
import { MessageCenter } from './MessageCenter.tsx';
import { BotControls } from './BotControls.tsx';
import { BotSettings } from './BotSettings.tsx';
import { AutoJoinManager } from './AutoJoinManager.tsx';
import { ToastContainer, type ToastMessage } from './Toast.tsx';
import { apiFetch } from '../../config/backendUrl.ts';
import { triggerDownloadAllCommandsZip } from '../../utils/downloadCommandsZip.ts';
import { formatUptime } from '../../utils/format.ts';
import type {
  AdminOverviewData,
  ConnectedSessionClusterSummary,
  DynamicCommand,
  InboxMessage,
  RestartEvent,
  LogEntry,
  BotStatus,
} from '../../types.ts';

interface AdminDashboardProps {
  token: string;
  onLogout: () => void;
  onBackToPublic?: () => void;
  publicStatus: BotStatus | null;
}

export type AdminTab =
  | 'overview'
  | 'sessions'
  | 'commands'
  | 'inbox'
  | 'autojoin'
  | 'send'
  | 'controls'
  | 'settings';

export const AdminDashboard: React.FC<AdminDashboardProps> = ({
  token,
  onLogout,
  onBackToPublic,
  publicStatus,
}) => {
  const [activeTab, setActiveTab] = useState<AdminTab>('overview');
  const [createCommandSignal, setCreateCommandSignal] = useState(0);
  const [overviewData, setOverviewData] = useState<AdminOverviewData | null>(null);
  const [commands, setCommands] = useState<DynamicCommand[]>([]);
  const [sessions, setSessions] = useState<any[]>([]);
  const [sessionsClusterSummary, setSessionsClusterSummary] = useState<ConnectedSessionClusterSummary | null>(null);
  const [restartHistory, setRestartHistory] = useState<RestartEvent[]>([]);
  const [recentLogs, setRecentLogs] = useState<LogEntry[]>([]);

  // Inbox pagination and filters
  const [inboxMessages, setInboxMessages] = useState<InboxMessage[]>([]);
  const [inboxTotal, setInboxTotal] = useState(0);
  const [inboxPage, setInboxPage] = useState(1);
  const [inboxSearch, setInboxSearch] = useState('');
  const [inboxDirection, setInboxDirection] = useState<string | undefined>(undefined);

  // Refs to keep callbacks stable and avoid redundant full-dashboard reloads
  const inboxParamsRef = useRef({ page: 1, search: '', direction: undefined as string | undefined });
  const activeTabRef = useRef<AdminTab>('overview');
  const loadedTabsRef = useRef<Set<AdminTab>>(new Set());

  // Bot settings (prefix, bot_name, etc.)
  const [botSettings, setBotSettings] = useState<Record<string, string>>({});

  // Loading & Toasts
  const [isLoading, setIsLoading] = useState(false);
  const [tabLoading, setTabLoading] = useState<AdminTab | null>(null);
  const [isDownloadingCommandsZip, setIsDownloadingCommandsZip] = useState(false);
  const [isMigratingGist, setIsMigratingGist] = useState(false);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  useEffect(() => {
    activeTabRef.current = activeTab;
  }, [activeTab]);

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
          if (typeof json.data.totalInboxMessages === 'number') {
            setInboxTotal((prev) => (prev === 0 ? json.data.totalInboxMessages : prev));
          }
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

  // Fetch Inbox Messages (stable dependency list via inboxParamsRef)
  const fetchInbox = useCallback(
    async (page?: number, search?: string, direction?: string | null) => {
      const targetPage = page ?? inboxParamsRef.current.page;
      const targetSearch = search ?? inboxParamsRef.current.search;
      const targetDirection =
        direction === undefined
          ? inboxParamsRef.current.direction
          : direction === null
            ? undefined
            : direction;
      inboxParamsRef.current = {
        page: targetPage,
        search: targetSearch,
        direction: targetDirection,
      };
      try {
        const limit = 20;
        const offset = (targetPage - 1) * limit;
        const params = new URLSearchParams({
          limit: String(limit),
          offset: String(offset),
        });
        if (targetSearch) params.append('search', targetSearch);
        if (targetDirection) params.append('direction', targetDirection);

        const res = await authFetch(`/api/admin/inbox?${params.toString()}`);
        if (res.ok) {
          const json = await res.json();
          if (json.success && json.data) {
            setInboxMessages(json.data.messages || []);
            setInboxTotal(json.data.total || 0);
          }
        }
      } catch {
        // Handled
      }
    },
    [authFetch]
  );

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

  // Live GitHub Gist -> Upstash Redis migration trigger
  const handleMigrateFromGist = useCallback(async () => {
    setIsMigratingGist(true);
    try {
      const res = await authFetch('/api/admin/cluster/migrate-gist', {
        method: 'POST',
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        throw new Error(json.error || `Migration failed (HTTP ${res.status}).`);
      }
      addToast(json.migrated ? 'success' : 'info', json.message || 'Migration check complete.');
      await Promise.all([fetchOverview(), fetchSessions(), fetchCommands(), fetchSettings()]);
    } catch (err: any) {
      addToast('error', err?.message || 'Could not migrate from GitHub Gist.');
    } finally {
      setIsMigratingGist(false);
    }
  }, [authFetch, addToast, fetchOverview, fetchSessions, fetchCommands, fetchSettings]);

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
            await fetchSessions();
            break;
          case 'commands':
            await fetchCommands();
            break;
          case 'inbox':
            await fetchInbox();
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
    [fetchOverview, fetchSessions, fetchCommands, fetchInbox, fetchLogs, fetchSettings]
  );

  // Fast targeted refresh (Overview + currently active tab only)
  const refreshActiveData = useCallback(async () => {
    setIsLoading(true);
    const current = activeTabRef.current;
    const tasks: Promise<unknown>[] = [fetchOverview()];
    if (current === 'sessions') tasks.push(fetchSessions());
    else if (current === 'commands') tasks.push(fetchCommands());
    else if (current === 'inbox') tasks.push(fetchInbox());
    else if (current === 'controls') tasks.push(fetchLogs());
    else if (current === 'settings') tasks.push(fetchSettings());
    await Promise.all(tasks);
    setIsLoading(false);
  }, [fetchOverview, fetchSessions, fetchCommands, fetchInbox, fetchLogs, fetchSettings]);

  // Initial fast boot: fetch ONLY overview + settings in parallel (2 tiny calls instead of 7)
  useEffect(() => {
    let cancelled = false;
    setIsLoading(true);
    Promise.all([fetchOverview(), fetchSettings()]).finally(() => {
      if (!cancelled) {
        loadedTabsRef.current.add('overview');
        loadedTabsRef.current.add('settings');
        setIsLoading(false);
      }
    });

    // Smart visibility-aware polling (every 15s, pauses when tab is hidden)
    const interval = setInterval(() => {
      if (document.hidden) return;
      fetchOverview();
      if (activeTabRef.current === 'sessions') {
        fetchSessions();
      }
    }, 15000);

    const onVisibilityChange = () => {
      if (!document.hidden) {
        fetchOverview();
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      cancelled = true;
      clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [fetchOverview, fetchSettings, fetchSessions]);

  // Lazy-load tab data on first visit (cached on subsequent switches for instant navigation)
  useEffect(() => {
    if (!loadedTabsRef.current.has(activeTab)) {
      loadTabData(activeTab, true);
    }
  }, [activeTab, loadTabData]);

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

  const handleCreateCommand = async (data: any) => {
    const res = await authFetch('/api/admin/commands', {
      method: 'POST',
      body: JSON.stringify(data),
    });
    const json = await res.json();
    if (!res.ok || !json.success) {
      throw new Error(json.error || 'Failed to create command');
    }
    const msg =
      json.notification && json.notification.sent > 0
        ? `Command .${json.data.name} created & announcement sent to ${json.notification.sent} connected numbers!`
        : `Command .${json.data.name} created successfully!`;
    addToast('success', msg);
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
    if (loadedTabsRef.current.has('inbox')) {
      fetchInbox();
    }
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
    if (loadedTabsRef.current.has('inbox')) {
      fetchInbox();
    }
    fetchOverview();
    return json.data;
  };

  const handleClearInbox = async () => {
    const res = await authFetch('/api/admin/inbox', {
      method: 'DELETE',
    });
    const json = await res.json();
    if (!res.ok || !json.success) {
      throw new Error(json.error || 'Failed to clear inbox');
    }
    addToast('info', json.message || 'Inbox cleared.');
    await Promise.all([fetchInbox(), fetchOverview()]);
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
  const displayInboxTotal = inboxTotal || (overviewData?.totalInboxMessages ?? 0);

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
      id: 'inbox',
      label: 'Inbox',
      icon: Inbox,
      activeIconColor: 'text-emerald-400',
      count: displayInboxTotal,
    },
    { id: 'autojoin', label: 'Channels', icon: Radio, activeIconColor: 'text-sky-400' },
    { id: 'send', label: 'Dispatch', icon: Send, activeIconColor: 'text-emerald-400' },
    { id: 'controls', label: 'Controls', icon: Zap, activeIconColor: 'text-amber-400' },
    { id: 'settings', label: 'Settings', icon: Settings, activeIconColor: 'text-slate-300' },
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

          {/* KPI 2: Message Traffic / Inbox (Emerald) */}
          <button
            type="button"
            onClick={() => setActiveTab('inbox')}
            className={`exec-glass exec-glass-interactive rounded-2xl p-3 sm:p-5 text-left flex flex-col justify-between gap-2.5 sm:gap-4 cursor-pointer min-w-0 ${
              activeTab === 'inbox' ? 'ring-2 ring-emerald-600/35 !border-emerald-400' : ''
            }`}
          >
            <div className="flex items-center justify-between gap-1.5 w-full min-w-0">
              <span className="text-[10px] font-bold uppercase tracking-wider sm:tracking-widest text-slate-500 truncate">
                Messages
              </span>
              <span className="w-7 h-7 sm:w-8 sm:h-8 rounded-lg sm:rounded-xl bg-emerald-50 border border-emerald-200/70 text-emerald-600 flex items-center justify-center shrink-0">
                <Activity className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
              </span>
            </div>
            <div className="flex flex-wrap items-end justify-between gap-1.5 w-full">
              <span className="text-xl sm:text-3xl font-extrabold text-slate-950 tabular-nums tracking-tight leading-none">
                {overviewData?.bot.processedMessagesCount ?? displayInboxTotal}
              </span>
              <span className="px-1.5 sm:px-2 py-0.5 rounded-md sm:rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200/60 text-[10px] font-bold tabular-nums whitespace-nowrap">
                {displayInboxTotal} Logged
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
        <div className="space-y-2.5 md:space-y-0 md:flex md:items-center md:justify-between md:gap-3">
          {/* Mobile 4x2 Quick Navigation Grid */}
          <nav
            aria-label="Mobile Admin Workspace Tabs"
            className="md:hidden exec-glass rounded-2xl p-1.5 grid grid-cols-4 gap-1"
          >
            {navItems.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`relative px-1.5 py-2 rounded-xl text-[11px] font-bold flex flex-col items-center justify-center gap-1 transition-colors cursor-pointer min-h-[52px] ${
                    isActive
                      ? 'bg-slate-900 text-white shadow-xs'
                      : 'text-slate-700 hover:text-slate-950 hover:bg-slate-100/80'
                  }`}
                >
                  <Icon
                    className={`w-4 h-4 shrink-0 ${
                      isActive ? item.activeIconColor : 'text-slate-500'
                    }`}
                  />
                  <span className="truncate max-w-full leading-none">{item.label}</span>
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
            className="hidden md:flex exec-glass rounded-2xl p-1.5 items-center gap-1 overflow-x-auto no-scrollbar"
          >
            {navItems.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-2 transition-colors cursor-pointer shrink-0 ${
                    isActive
                      ? 'bg-slate-900 text-white shadow-sm'
                      : 'text-slate-700 hover:text-slate-950 hover:bg-slate-100/80'
                  }`}
                >
                  <Icon
                    className={`w-3.5 h-3.5 ${
                      isActive ? item.activeIconColor : 'text-slate-500'
                    }`}
                  />
                  <span>{item.label}</span>
                  {item.count !== undefined && item.count > 0 && (
                    <span
                      className={`px-1.5 py-0.5 rounded-md text-[10px] font-mono font-bold tabular-nums ${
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
            className="hidden md:flex exec-emerald-btn px-4 py-2.5 rounded-xl text-xs font-bold items-center justify-center gap-2 cursor-pointer shrink-0"
          >
            <Plus className="w-4 h-4" />
            <span>Create Command</span>
          </button>
        </div>

        {/* =============================================================== */}
        {/* TAB WORKSPACE CONTENT                                           */}
        {/* =============================================================== */}
        <div className="pb-10">
          {tabLoading === activeTab &&
          ((activeTab === 'commands' && commands.length === 0) ||
            (activeTab === 'sessions' && sessions.length === 0) ||
            (activeTab === 'inbox' && inboxMessages.length === 0) ||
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
                  onMigrateFromGist={handleMigrateFromGist}
                  isMigratingGist={isMigratingGist}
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

              {activeTab === 'inbox' && (
                <InboxView
                  messages={inboxMessages}
                  total={displayInboxTotal}
                  currentPage={inboxPage}
                  pageSize={20}
                  onPageChange={(page) => {
                    setInboxPage(page);
                    fetchInbox(page, inboxSearch, inboxDirection ?? null);
                  }}
                  onSearchChange={(search) => {
                    setInboxSearch(search);
                    setInboxPage(1);
                    fetchInbox(1, search, inboxDirection ?? null);
                  }}
                  onDirectionFilter={(dir) => {
                    setInboxDirection(dir);
                    setInboxPage(1);
                    fetchInbox(1, inboxSearch, dir ?? null);
                  }}
                  onClearInbox={handleClearInbox}
                  onRefresh={() => fetchInbox(inboxPage, inboxSearch, inboxDirection ?? null)}
                  isLoading={isLoading || tabLoading === 'inbox'}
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
                  isConnected={isConnected}
                  onSendMessage={handleSendMessage}
                  onBroadcastMessage={handleBroadcastMessage}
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
