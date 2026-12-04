import React, { useState, useEffect, useCallback } from 'react';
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
  const [restartHistory, setRestartHistory] = useState<RestartEvent[]>([]);
  const [recentLogs, setRecentLogs] = useState<LogEntry[]>([]);

  // Inbox pagination and filters
  const [inboxMessages, setInboxMessages] = useState<InboxMessage[]>([]);
  const [inboxTotal, setInboxTotal] = useState(0);
  const [inboxPage, setInboxPage] = useState(1);
  const [inboxSearch, setInboxSearch] = useState('');
  const [inboxDirection, setInboxDirection] = useState<string | undefined>(undefined);

  // Bot settings (prefix, bot_name, etc.)
  const [botSettings, setBotSettings] = useState<Record<string, string>>({});

  // Loading & Toasts
  const [isLoading, setIsLoading] = useState(false);
  const [isDownloadingCommandsZip, setIsDownloadingCommandsZip] = useState(false);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const addToast = (type: ToastMessage['type'], message: string) => {
    const id = Math.random().toString(36).substring(2, 9);
    setToasts((prev) => [...prev, { id, type, message }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  };

  const removeToast = (id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  };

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
    [token, onLogout]
  );

  // Fetch Overview Data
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

  // Fetch Inbox Messages
  const fetchInbox = useCallback(
    async (page = inboxPage, search = inboxSearch, direction = inboxDirection) => {
      try {
        const limit = 20;
        const offset = (page - 1) * limit;
        const params = new URLSearchParams({
          limit: String(limit),
          offset: String(offset),
        });
        if (search) params.append('search', search);
        if (direction) params.append('direction', direction);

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
    [authFetch, inboxPage, inboxSearch, inboxDirection]
  );

  // Fetch Logs & History
  const fetchLogs = useCallback(async () => {
    try {
      const resHistory = await authFetch('/api/admin/restart-history');
      if (resHistory.ok) {
        const json = await resHistory.json();
        if (json.success && json.data) {
          setRestartHistory(json.data);
        }
      }

      const resLogs = await authFetch('/api/admin/logs');
      if (resLogs.ok) {
        const json = await resLogs.json();
        if (json.success && json.data) {
          setRecentLogs(json.data.botLogs || []);
        }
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

  // Refresh everything
  const refreshAllData = useCallback(async () => {
    setIsLoading(true);
    await Promise.all([
      fetchOverview(),
      fetchSessions(),
      fetchCommands(),
      fetchInbox(),
      fetchLogs(),
      fetchSettings(),
    ]);
    setIsLoading(false);
  }, [fetchOverview, fetchSessions, fetchCommands, fetchInbox, fetchLogs, fetchSettings]);

  // Initial load and periodic background poll
  useEffect(() => {
    refreshAllData();
    const interval = setInterval(() => {
      fetchOverview();
      fetchSessions();
    }, 6000);
    return () => clearInterval(interval);
  }, [refreshAllData, fetchOverview, fetchSessions]);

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
    await refreshAllData();
  };

  const handleReconnectSession = async () => {
    const res = await authFetch('/api/admin/sessions/reconnect', {
      method: 'POST',
    });
    const json = await res.json();
    if (!res.ok || !json.success) {
      throw new Error(json.error || 'Failed to reconnect session');
    }
    addToast('success', 'WhatsApp reconnect signal dispatched to socket.');
    await refreshAllData();
  };

  const handleDisconnectSession = async (sessionId: string) => {
    const res = await authFetch('/api/admin/sessions/disconnect', {
      method: 'POST',
      body: JSON.stringify({ sessionId }),
    });
    const json = await res.json();
    if (!res.ok || !json.success) {
      throw new Error(json.error || 'Failed to disconnect session');
    }
    addToast('warn', 'Session disconnected and credentials cleared.');
    await refreshAllData();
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
    await fetchCommands();
    await fetchOverview();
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
    await fetchCommands();
    await fetchOverview();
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
    await fetchCommands();
    await fetchOverview();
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
    await fetchCommands();
    await fetchOverview();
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
    await fetchCommands();
    await fetchOverview();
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
    await fetchInbox();
    return json.data;
  };

  const handleBroadcastMessage = async (message: string, targetType: 'all' | 'groups' | 'contacts') => {
    const res = await authFetch('/api/admin/messages/broadcast', {
      method: 'POST',
      body: JSON.stringify({ message, targetType }),
    });
    const json = await res.json();
    if (!res.ok || !json.success) {
      throw new Error(json.error || 'Failed to dispatch broadcast');
    }
    addToast('success', `Broadcast completed! Sent: ${json.data.sent}, Failed: ${json.data.failed}`);
    await fetchInbox();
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
    await fetchInbox();
    await fetchOverview();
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

  const isConnected = overviewData?.bot.connected ?? publicStatus?.connected ?? false;
  const connectedNumber = overviewData?.bot.phoneNumber ?? publicStatus?.phoneNumber ?? null;
  const officialOwnerNumber = '923402748529';
  const enabledCommandsCount = commands.filter((c) => c.enabled !== 0).length;
  const openSessionsCount = sessions.filter((s) => s.connectionStatus === 'open').length;

  const navItems: Array<{
    id: AdminTab;
    label: string;
    icon: React.FC<{ className?: string }>;
    activeIconColor: string;
    count?: number;
  }> = [
    { id: 'overview', label: 'Overview', icon: LayoutDashboard, activeIconColor: 'text-blue-400' },
    { id: 'commands', label: 'Commands', icon: Terminal, activeIconColor: 'text-blue-400', count: commands.length },
    { id: 'sessions', label: 'Sessions', icon: Smartphone, activeIconColor: 'text-indigo-400', count: sessions.length },
    { id: 'inbox', label: 'Inbox', icon: Inbox, activeIconColor: 'text-emerald-400', count: inboxTotal },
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
    <div className="flex flex-col min-h-screen w-full">
      {/* Toast Notifications */}
      <ToastContainer toasts={toasts} onDismiss={removeToast} />

      {/* ================================================================= */}
      {/* 3. STICKY EXECUTIVE TOP CONSOLE HEADER                            */}
      {/* ================================================================= */}
      <header className="sticky top-0 z-40 exec-header w-full">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-3 flex items-center justify-between gap-3">
          {/* Left Zone */}
          <div className="flex items-center gap-3 min-w-0">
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

            <div className="w-10 h-10 rounded-xl exec-navy flex items-center justify-center shrink-0 shadow-sm">
              <ShieldCheck className="w-5 h-5 text-blue-400" />
            </div>

            <div className="min-w-0">
              <div className="flex items-center gap-1.5 sm:gap-2">
                <span className="text-sm sm:text-base font-extrabold text-slate-950 tracking-tight truncate">
                  {botSettings.bot_name || 'ALI-MD BOT'}
                </span>
                <span className="px-1.5 sm:px-2 py-0.5 rounded-md bg-slate-900 text-white text-[9px] sm:text-[10px] font-bold uppercase tracking-wider shrink-0">
                  ADMIN CONSOLE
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
                Multi-Device Supervisor •{' '}
                <span className="font-mono text-slate-600">
                  +{connectedNumber || officialOwnerNumber}
                </span>
              </p>
            </div>
          </div>

          {/* Right Zone: Streamlined Utility Controls */}
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setActiveTab('settings')}
              className={`exec-util-btn hidden md:inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold cursor-pointer ${
                activeTab === 'settings' ? 'ring-2 ring-blue-600/20 border-blue-300 text-blue-700' : ''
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
              onClick={refreshAllData}
              disabled={isLoading}
              className="exec-util-btn w-9 h-9 rounded-xl flex items-center justify-center cursor-pointer disabled:opacity-50"
              title="Refresh Telemetry"
              aria-label="Refresh Telemetry"
            >
              <RefreshCw className={`w-4 h-4 text-slate-600 ${isLoading ? 'animate-spin text-blue-600' : ''}`} />
            </button>

            <button
              type="button"
              onClick={handleLogoutClick}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200/80 transition-colors cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Sign Out</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Executive Workspace Container */}
      <main className="flex-1 w-full max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8 space-y-6">
        {/* =============================================================== */}
        {/* 4. 4-CARD EXECUTIVE KPI RIBBON                                  */}
        {/* =============================================================== */}
        <section
          aria-label="Executive KPI Summary"
          className="grid grid-cols-2 lg:grid-cols-4 gap-3.5 sm:gap-4"
        >
          {/* KPI 1: Commands Registry (Blue) */}
          <button
            type="button"
            onClick={() => setActiveTab('commands')}
            className={`exec-glass exec-glass-interactive rounded-2xl p-4 sm:p-5 text-left flex flex-col justify-between gap-4 cursor-pointer ${
              activeTab === 'commands'
                ? 'ring-2 ring-blue-600/35 !border-blue-400'
                : ''
            }`}
          >
            <div className="flex items-center justify-between gap-2 w-full">
              <span className="text-[10px] font-bold uppercase tracking-widest text-slate-500">
                Commands
              </span>
              <span className="w-8 h-8 rounded-xl bg-blue-50 border border-blue-200/70 text-blue-600 flex items-center justify-center shrink-0">
                <Terminal className="w-4 h-4" />
              </span>
            </div>
            <div className="flex items-end justify-between gap-2 w-full">
              <span className="text-2xl sm:text-3xl font-extrabold text-slate-950 tabular-nums tracking-tight leading-none">
                {commands.length}
              </span>
              <span className="px-2 py-0.5 rounded-lg bg-blue-50 text-blue-700 border border-blue-200/60 text-[10px] font-bold tabular-nums">
                {enabledCommandsCount} Active
              </span>
            </div>
          </button>

          {/* KPI 2: Message Traffic / Inbox (Emerald) */}
          <button
            type="button"
            onClick={() => setActiveTab('inbox')}
            className={`exec-glass exec-glass-interactive rounded-2xl p-4 sm:p-5 text-left flex flex-col justify-between gap-4 cursor-pointer ${
              activeTab === 'inbox'
                ? 'ring-2 ring-emerald-600/35 !border-emerald-400'
                : ''
            }`}
          >
            <div className="flex items-center justify-between gap-2 w-full">
              <span className="text-[10px] font-bold uppercase tracking-widest text-slate-500">
                Message Traffic
              </span>
              <span className="w-8 h-8 rounded-xl bg-emerald-50 border border-emerald-200/70 text-emerald-600 flex items-center justify-center shrink-0">
                <Activity className="w-4 h-4" />
              </span>
            </div>
            <div className="flex items-end justify-between gap-2 w-full">
              <span className="text-2xl sm:text-3xl font-extrabold text-slate-950 tabular-nums tracking-tight leading-none">
                {overviewData?.bot.processedMessagesCount ?? inboxTotal}
              </span>
              <span className="px-2 py-0.5 rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200/60 text-[10px] font-bold tabular-nums">
                {inboxTotal} Logged
              </span>
            </div>
          </button>

          {/* KPI 3: Connected Sessions (Indigo) */}
          <button
            type="button"
            onClick={() => setActiveTab('sessions')}
            className={`exec-glass exec-glass-interactive rounded-2xl p-4 sm:p-5 text-left flex flex-col justify-between gap-4 cursor-pointer ${
              activeTab === 'sessions'
                ? 'ring-2 ring-indigo-600/35 !border-indigo-400'
                : ''
            }`}
          >
            <div className="flex items-center justify-between gap-2 w-full">
              <span className="text-[10px] font-bold uppercase tracking-widest text-slate-500">
                Linked Sessions
              </span>
              <span className="w-8 h-8 rounded-xl bg-indigo-50 border border-indigo-200/70 text-indigo-600 flex items-center justify-center shrink-0">
                <Smartphone className="w-4 h-4" />
              </span>
            </div>
            <div className="flex items-end justify-between gap-2 w-full">
              <span className="text-2xl sm:text-3xl font-extrabold text-slate-950 tabular-nums tracking-tight leading-none">
                {sessions.length}
              </span>
              <span className="px-2 py-0.5 rounded-lg bg-indigo-50 text-indigo-700 border border-indigo-200/60 text-[10px] font-bold tabular-nums">
                {isConnected ? `${Math.max(1, openSessionsCount)} Online` : 'Standby'}
              </span>
            </div>
          </button>

          {/* KPI 4: Worker Uptime & Alerts (Amber) */}
          <button
            type="button"
            onClick={() => setActiveTab('controls')}
            className={`exec-glass exec-glass-interactive rounded-2xl p-4 sm:p-5 text-left flex flex-col justify-between gap-4 cursor-pointer ${
              activeTab === 'controls'
                ? 'ring-2 ring-amber-500/40 !border-amber-400'
                : ''
            }`}
          >
            <div className="flex items-center justify-between gap-2 w-full">
              <span className="text-[10px] font-bold uppercase tracking-widest text-slate-500">
                Worker Uptime
              </span>
              <span className="w-8 h-8 rounded-xl bg-amber-50 border border-amber-200/80 text-amber-600 flex items-center justify-center shrink-0">
                <Zap className="w-4 h-4" />
              </span>
            </div>
            <div className="flex items-end justify-between gap-2 w-full">
              <span className="text-2xl sm:text-3xl font-extrabold text-slate-950 tabular-nums tracking-tight leading-none">
                {formatUptime(overviewData?.systemUptime ?? 0)}
              </span>
              <span className="px-2 py-0.5 rounded-lg bg-amber-50 text-amber-800 border border-amber-200/70 text-[10px] font-bold font-mono tabular-nums">
                {overviewData?.memory.heapUsedMb ?? 0} MB
              </span>
            </div>
          </button>
        </section>

        {/* =============================================================== */}
        {/* 5. SEGMENTED WORKSPACE NAVIGATION BAR + EMERALD CTA             */}
        {/* =============================================================== */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <nav
            aria-label="Admin Workspace Tabs"
            className="exec-glass rounded-2xl p-1.5 flex items-center gap-1 overflow-x-auto no-scrollbar"
          >
            {navItems.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-2 transition-all cursor-pointer shrink-0 ${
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
                        isActive
                          ? 'bg-white/15 text-white'
                          : 'bg-slate-200/70 text-slate-700'
                      }`}
                    >
                      {item.count}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          {/* Sleek Emerald Green Primary CTA Button */}
          <button
            type="button"
            onClick={handleCreateCommandClick}
            className="exec-emerald-btn px-4 py-2.5 rounded-xl text-xs font-bold flex items-center justify-center gap-2 cursor-pointer shrink-0"
          >
            <Plus className="w-4 h-4" />
            <span>Create Command</span>
          </button>
        </div>

        {/* =============================================================== */}
        {/* TAB WORKSPACE CONTENT                                           */}
        {/* =============================================================== */}
        <div className="pb-10">
          {activeTab === 'overview' && (
            <AdminOverview
              data={overviewData}
              onNavigateTab={(tab) => setActiveTab(tab as AdminTab)}
              onQuickRestart={() => handleRestartWorker('Quick restart from Overview Dashboard')}
            />
          )}

          {activeTab === 'sessions' && (
            <ConnectedSessions
              sessions={sessions}
              onRefresh={fetchSessions}
              onReconnect={handleReconnectSession}
              onRestartWorker={() => handleRestartWorker('Worker restarted from sessions panel')}
              onDisconnect={handleDisconnectSession}
              isLoading={isLoading}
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
              total={inboxTotal}
              currentPage={inboxPage}
              pageSize={20}
              onPageChange={(page) => {
                setInboxPage(page);
                fetchInbox(page, inboxSearch, inboxDirection);
              }}
              onSearchChange={(search) => {
                setInboxSearch(search);
                setInboxPage(1);
                fetchInbox(1, search, inboxDirection);
              }}
              onDirectionFilter={(dir) => {
                setInboxDirection(dir);
                setInboxPage(1);
                fetchInbox(1, inboxSearch, dir);
              }}
              onClearInbox={handleClearInbox}
              onRefresh={() => fetchInbox(inboxPage, inboxSearch, inboxDirection)}
              isLoading={isLoading}
            />
          )}

          {activeTab === 'autojoin' && (
            <AutoJoinManager
              token={token}
              onRefresh={refreshAllData}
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
              onRefresh={refreshAllData}
            />
          )}
        </div>
      </main>
    </div>
  );
};
