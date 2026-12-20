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

export interface MaintenanceModeStatus {
  websiteEnabled: boolean;
  creatorEnabled: boolean;
  message: string;
  eta: string;
  updatedAt: number;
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
  maintenance?: MaintenanceModeStatus;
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

export interface SupabaseVaultStatusInfo {
  configured: boolean;
  connected?: boolean;
  mode: 'postgres+rest' | 'postgres' | 'rest' | 'none';
  scope: string;
  hostLabel: string | null;
  lastAccountsPushAt: number | null;
  lastAccountsPullAt: number | null;
  lastServersPushAt: number | null;
  lastServersPullAt: number | null;
  accountCount: number;
  serverCount: number;
  incrementalStoreActive?: boolean;
  incrementalFallbackMode?: boolean;
  incrementalSessionCount?: number;
  lastIncrementalSyncAt?: number | null;
  lastError: string | null;
  needsSqlSetup: boolean;
}

export interface RuntimeSupabaseConfigInfo {
  configured: boolean;
  source: 'admin' | 'env' | 'none';
  mode: 'postgres+rest' | 'postgres' | 'rest' | 'none';
  supabaseUrl: string;
  hasApiKey: boolean;
  apiKeyMasked: string;
  hasDbUrl: boolean;
  dbUrlMasked: string;
  scope: string;
  hostLabel: string | null;
  updatedAt: number | null;
}

export interface SupabaseHealthProbeResult extends SupabaseVaultStatusInfo {
  connected: boolean;
  latencyMs: number | null;
  tablesReady: boolean;
  setupSql: string | null;
}

export interface CloudVaultStatusInfo {
  configured: boolean;
  provider: string;
  lastPushAt: number | null;
  lastPullAt: number | null;
  lastRestoredCount: number;
  lastError: string | null;
  githubRepo?: string | null;
  githubBranch?: string | null;
  githubBasePath?: string | null;
  lastGithubMirrorPushAt?: number | null;
  lastGithubCommitSha?: string | null;
  lastGithubMirrorError?: string | null;
  githubQuotaExceeded?: boolean;
  supabase?: SupabaseVaultStatusInfo | null;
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

export interface TenantBotBehaviorConfig {
  prefix: '.' | '!' | '#' | '/';
  botMode: 'public' | 'private';
  autoStatusView: boolean;
  autoStatusReact: boolean;
  autoStatusEmoji: string;
  antiDelete: boolean;
  antiDeleteTarget: 'dm' | 'chat';
  autoTyping: boolean;
  autoRecord: boolean;
  autoRead: boolean;
  alwaysOnline: boolean;
}

export interface TenantBotTemplatesConfig {
  connectedMessage: string;
  menuFooter: string;
  menuBio: string;
  socialYoutube: string;
  socialInstagram: string;
  socialTiktok: string;
}

export interface TenantAutoReplyRule {
  id: string;
  trigger: string;
  response: string;
  matchMode: 'contains' | 'exact';
  enabled: boolean;
}

export interface TenantPlanConfig {
  tier: 'free' | 'pro' | 'vip';
  maxPairedLimit: number;
  maxPairedNumbers?: number;
  expiresAt: number | string | null;
}

export interface TenantPairedDeviceDetail {
  phoneNumber: string;
  isOwnerPhone: boolean;
  connected: boolean;
  connectionStatus: string;
  routedNode: string;
  routedServerId?: string;
  processedMessagesCount: number;
  executedCommandsCount: number;
  lastActivityAt: number | null;
  connectedAt: number | null;
}

export interface AdminCreatedBotRecord {
  userId: string;
  username: string;
  email: string;
  botName: string;
  ownerName: string;
  description: string;
  customSlug: string;
  whatsappNumber: string;
  connectedPhone: string;
  connectionMethod: string;
  connectionStatus: string;
  liveConnected?: boolean;
  routedNode: string;
  channelUrl: string;
  channelJid: string;
  channelName: string;
  channelForwardingEnabled: boolean;
  customPairingCode: string;
  logoUrl: string;
  wizardCompleted: boolean;
  pairedPhones: string[];
  pairedCount: number;
  createdAt: number;
  updatedAt: number;
  lastError: string;
  behavior?: TenantBotBehaviorConfig;
  templates?: TenantBotTemplatesConfig;
  autoReplyCount?: number;
  plan?: TenantPlanConfig;
  effectivePairedLimit?: number;
}

export interface AdminOverviewData {
  bot: BotStatus;
  totalCommands: number;
  enabledCommands: number;
  totalCategories?: number;
  totalConnectedAccounts?: number;
  onlineSessionsCount?: number;
  totalCreatedBots?: number;
  totalTenantPairedPhones?: number;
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
