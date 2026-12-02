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
  Wifi,
  WifiOff,
  ShieldCheck,
  ChevronRight,
  Radio,
  Download,
  Loader2,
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
  const [overviewData, setOverviewData] = useState<AdminOverviewData | null>(null);
  const [commands, setCommands] = useState<DynamicCommand[]>([]);
  const [sessions, setSessions] = useState<any[]>([]);
  const [sessionString, setSessionString] = useState<string | null>(null);
  const [hasBackup, setHasBackup] = useState<boolean>(false);
  const [backupUpdated, setBackupUpdated] = useState<number | null>(null);
  const [backupPhone, setBackupPhone] = useState<string | null>(null);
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

  return (
    <div className="space-y-6">
      {/* Toast Notifications */}
      <ToastContainer toasts={toasts} onDismiss={removeToast} />

      {/* Admin Panel Header & Sub-Bar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 border-b border-cyan-900/30">
        <div>
          <div className="flex items-center space-x-2 text-xs font-bold text-cyan-400 mb-1">
            <ShieldCheck className="w-4 h-4 text-cyan-400" />
            <span className="uppercase tracking-widest font-mono">ALI-MD BOT Admin Panel</span>
            <span className="text-slate-600">•</span>
            <span className="text-slate-400">Authenticated Owner Session</span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-white tracking-tight flex items-center space-x-3">
            <span>Management Center</span>
            <span
              className={`inline-flex items-center space-x-1.5 px-2.5 py-0.5 rounded-full text-xs font-bold border ${
                isConnected
                  ? 'bg-emerald-950/70 border-emerald-500/40 text-emerald-400'
                  : 'bg-slate-900 border-cyan-500/30 text-cyan-300'
              }`}
            >
              {isConnected ? (
                <>
                  <Wifi className="w-3.5 h-3.5 text-emerald-400" />
                  <span>Online (+{officialOwnerNumber})</span>
                </>
              ) : (
                <>
                  <span className="w-2 h-2 rounded-full bg-cyan-400 animate-pulse" />
                  <span>Standby (+{officialOwnerNumber})</span>
                </>
              )}
            </span>
          </h1>
        </div>

        {/* Action Controls */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleDownloadAllCommandsZip}
            disabled={isDownloadingCommandsZip}
            className="px-3.5 py-2 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-400 hover:from-emerald-400 hover:to-teal-300 disabled:opacity-60 text-slate-950 text-xs font-extrabold flex items-center space-x-1.5 transition-all cursor-pointer shadow-md shadow-emerald-500/20"
            title="Download all bot commands from A to Z in a single .ZIP file"
          >
            {isDownloadingCommandsZip ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Download className="w-3.5 h-3.5" />
            )}
            <span>
              {isDownloadingCommandsZip ? 'Packing ZIP...' : 'Download All Commands A–Z (.ZIP)'}
            </span>
          </button>

          <button
            onClick={refreshAllData}
            disabled={isLoading}
            className="px-3 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 hover:border-cyan-500 text-slate-300 hover:text-cyan-400 text-xs font-semibold flex items-center space-x-1.5 transition-all cursor-pointer"
            title="Refresh All Admin Data"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>

          {onBackToPublic && (
            <button
              onClick={onBackToPublic}
              className="px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 hover:border-slate-600 text-slate-300 text-xs font-semibold flex items-center space-x-1.5 transition-all cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Pairing View</span>
            </button>
          )}

          <button
            onClick={handleLogoutClick}
            className="px-3.5 py-2 rounded-xl bg-rose-950/30 hover:bg-rose-950/80 border border-rose-500/40 hover:border-rose-500 text-rose-300 text-xs font-bold flex items-center space-x-1.5 transition-all cursor-pointer shadow-sm"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Log Out</span>
          </button>
        </div>
      </div>

      {/* Main Tab Navigation */}
      <nav className="flex items-center space-x-1.5 overflow-x-auto p-1.5 rounded-2xl bg-slate-950/90 border border-cyan-900/30 text-xs scrollbar-none">
        <button
          onClick={() => setActiveTab('overview')}
          className={`px-3.5 py-2 rounded-xl font-bold flex items-center space-x-2 transition-all cursor-pointer shrink-0 ${
            activeTab === 'overview'
              ? 'bg-cyan-500 text-slate-950 shadow-md shadow-cyan-500/20'
              : 'text-slate-400 hover:text-white hover:bg-slate-900/60'
          }`}
        >
          <LayoutDashboard className="w-4 h-4" />
          <span>Overview</span>
        </button>

        <button
          onClick={() => setActiveTab('sessions')}
          className={`px-3.5 py-2 rounded-xl font-bold flex items-center space-x-2 transition-all cursor-pointer shrink-0 ${
            activeTab === 'sessions'
              ? 'bg-cyan-500 text-slate-950 shadow-md shadow-cyan-500/20'
              : 'text-slate-400 hover:text-white hover:bg-slate-900/60'
          }`}
        >
          <Smartphone className="w-4 h-4" />
          <span>WhatsApp Sessions</span>
          {sessions.length > 0 && (
            <span
              className={`px-1.5 py-0.2 rounded-full text-[10px] font-mono ${
                activeTab === 'sessions'
                  ? 'bg-slate-950 text-cyan-300'
                  : 'bg-slate-800 text-slate-300'
              }`}
            >
              {sessions.length}
            </span>
          )}
        </button>

        <button
          onClick={() => setActiveTab('commands')}
          className={`px-3.5 py-2 rounded-xl font-bold flex items-center space-x-2 transition-all cursor-pointer shrink-0 ${
            activeTab === 'commands'
              ? 'bg-cyan-500 text-slate-950 shadow-md shadow-cyan-500/20'
              : 'text-slate-400 hover:text-white hover:bg-slate-900/60'
          }`}
        >
          <Terminal className="w-4 h-4" />
          <span>Commands</span>
          {commands.length > 0 && (
            <span
              className={`px-1.5 py-0.2 rounded-full text-[10px] font-mono ${
                activeTab === 'commands'
                  ? 'bg-slate-950 text-cyan-300'
                  : 'bg-slate-800 text-slate-300'
              }`}
            >
              {commands.length}
            </span>
          )}
        </button>

        <button
          onClick={() => setActiveTab('inbox')}
          className={`px-3.5 py-2 rounded-xl font-bold flex items-center space-x-2 transition-all cursor-pointer shrink-0 ${
            activeTab === 'inbox'
              ? 'bg-cyan-500 text-slate-950 shadow-md shadow-cyan-500/20'
              : 'text-slate-400 hover:text-white hover:bg-slate-900/60'
          }`}
        >
          <Inbox className="w-4 h-4" />
          <span>Inbox & Chats</span>
          {inboxTotal > 0 && (
            <span
              className={`px-1.5 py-0.2 rounded-full text-[10px] font-mono ${
                activeTab === 'inbox'
                  ? 'bg-slate-950 text-cyan-300'
                  : 'bg-slate-800 text-slate-300'
              }`}
            >
              {inboxTotal}
            </span>
          )}
        </button>

        <button
          onClick={() => setActiveTab('autojoin')}
          className={`px-3.5 py-2 rounded-xl font-bold flex items-center space-x-2 transition-all cursor-pointer shrink-0 ${
            activeTab === 'autojoin'
              ? 'bg-cyan-500 text-slate-950 shadow-md shadow-cyan-500/20'
              : 'text-slate-400 hover:text-white hover:bg-slate-900/60'
          }`}
        >
          <Radio className="w-4 h-4" />
          <span>Channels &amp; Groups</span>
        </button>

        <button
          onClick={() => setActiveTab('send')}
          className={`px-3.5 py-2 rounded-xl font-bold flex items-center space-x-2 transition-all cursor-pointer shrink-0 ${
            activeTab === 'send'
              ? 'bg-cyan-500 text-slate-950 shadow-md shadow-cyan-500/20'
              : 'text-slate-400 hover:text-white hover:bg-slate-900/60'
          }`}
        >
          <Send className="w-4 h-4" />
          <span>Message Dispatch</span>
        </button>

        <button
          onClick={() => setActiveTab('controls')}
          className={`px-3.5 py-2 rounded-xl font-bold flex items-center space-x-2 transition-all cursor-pointer shrink-0 ${
            activeTab === 'controls'
              ? 'bg-cyan-500 text-slate-950 shadow-md shadow-cyan-500/20'
              : 'text-slate-400 hover:text-white hover:bg-slate-900/60'
          }`}
        >
          <Zap className="w-4 h-4" />
          <span>Bot Controls</span>
        </button>

        <button
          onClick={() => setActiveTab('settings')}
          className={`px-3.5 py-2 rounded-xl font-bold flex items-center space-x-2 transition-all cursor-pointer shrink-0 ${
            activeTab === 'settings'
              ? 'bg-cyan-500 text-slate-950 shadow-md shadow-cyan-500/20'
              : 'text-slate-400 hover:text-white hover:bg-slate-900/60'
          }`}
        >
          <Settings className="w-4 h-4" />
          <span>Settings</span>
        </button>
      </nav>

      {/* Tab Contents */}
      <div className="pt-2">
        {activeTab === 'overview' && (
          <AdminOverview
            data={overviewData}
            onNavigateTab={(tab) => setActiveTab(tab as AdminTab)}
            onQuickRestart={() => handleRestartWorker('Quick restart from Overview Dashboard')}
            onDownloadAllCommandsZip={handleDownloadAllCommandsZip}
            isDownloadingCommandsZip={isDownloadingCommandsZip}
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
            onDownloadAllCommandsZip={handleDownloadAllCommandsZip}
            isDownloadingCommandsZip={isDownloadingCommandsZip}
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
    </div>
  );
};
