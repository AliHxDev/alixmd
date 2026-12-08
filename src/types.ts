export interface LogEntry {
  id: string;
  timestamp: string;
  message: string;
  type: 'info' | 'success' | 'warn' | 'error';
}

export interface PairedEventInfo {
  phoneNumber: string;
  displayName?: string | null;
  method: 'code' | 'qr';
  pairedAt: number;
}

export interface BotStatus {
  connected: boolean;
  connectionState: 'idle' | 'pairing' | 'connecting' | 'open' | 'close';
  pairingCode: string | null;
  phoneNumber: string | null;
  userJid: string | null;
  connectedAt: number | null;
  lastPairedEvent?: PairedEventInfo | null;
  processUptimeSeconds?: number;
  logs: LogEntry[];
  hasSession: boolean;
  workerStatus?: 'operational' | 'restarting' | 'stopped';
  processedMessagesCount?: number;
  executedCommandsCount?: number;
  lastActivityAt?: number | null;
  sessionHealth?: 'Optimal' | 'Degraded' | 'Offline';
}

export interface DynamicCommand {
  id: number;
  name: string;
  description: string;
  category: string;
  response: string;
  aliases: string;
  enabled: number;
  source_code?: string | null;
  file_name?: string | null;
  last_error?: string | null;
  last_loaded_at?: number | null;
  is_js?: number;
  created_at: number;
  updated_at: number;
}

export interface CategoryItem {
  name: string;
  description: string;
  created_at: number;
  command_count?: number;
}

export interface InboxMessage {
  id: string;
  session_id: string;
  remote_jid: string;
  chat_name: string;
  sender_name: string;
  text: string;
  direction: 'in' | 'out';
  is_command: number;
  timestamp: number;
}

export interface AuditLog {
  id: number;
  action: string;
  details: string;
  ip: string;
  timestamp: number;
}

export interface RestartEvent {
  id: number;
  reason: string;
  status: string;
  timestamp: number;
}

export interface ConnectedAccount {
  phoneNumber: string;
  userJid?: string | null;
  displayName?: string | null;
  firstPairedAt: number;
  lastConnectedAt: number;
  status: 'active' | 'standby' | 'disconnected';
}

export interface SessionBackupInfo {
  sessionId: string;
  phoneNumber?: string;
  userJid?: string;
  hasBackup: boolean;
  sessionString?: string;
  updatedAt: number;
}

export interface CloudVaultStatusInfo {
  configured: boolean;
  provider: string;
  lastPushAt: number | null;
  lastPullAt: number | null;
  lastRestoredCount: number;
  lastError: string | null;
  gistId?: string | null;
  lastMigratedFrom?: string | null;
  lastMigratedAt?: number | null;
  hasLegacyGitHubToken?: boolean;
  migrationStatus?: 'migrated' | 'pending' | 'no_legacy_gist' | 'failed' | 'not_needed';
  migrationMessage?: string | null;
}

export interface ConnectedSessionClusterSummary {
  totalServers: number;
  onlineServers: number;
  totalSessions: number;
  onlineSessions: number;
  cloudVault?: CloudVaultStatusInfo;
  workerErrors: Array<{
    serverId: string;
    serverName: string;
    workerUrl: string;
    error: string;
  }>;
}

export interface AdminOverviewData {
  bot: BotStatus;
  totalCommands: number;
  enabledCommands: number;
  totalCategories?: number;
  totalInboxMessages: number;
  totalConnectedAccounts?: number;
  onlineSessionsCount?: number;
  clusterTotalServers?: number;
  clusterOnlineServers?: number;
  clusterOutOfSyncCount?: number;
  cloudVault?: CloudVaultStatusInfo;
  sessionString?: string | null;
  memory: {
    rssMb: number;
    heapUsedMb: number;
  };
  systemUptime: number;
  recentAuditLogs: AuditLog[];
}

export interface AutoJoinItem {
  id: number;
  type: 'channel' | 'group';
  original_link: string;
  invite_code?: string | null;
  resolved_jid?: string | null; // e.g. 120363403978278535@newsletter or ...@g.us
  title?: string | null;
  enabled: number;
  last_joined_at?: number | null;
  last_status?: 'pending' | 'success' | 'failed' | null;
  last_error?: string | null;
  created_at: number;
  updated_at: number;
}
