import fs from 'fs';
import path from 'path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { FEI_COMMANDS_CATALOG, FEI_MENU_SECTIONS } from '../bot/commandCatalog.ts';
import {
  normalizeSessionFeaturePrefs,
  type SessionFeaturePrefs,
} from '../bot/sessionFeatures.ts';
import { sanitizePairingCode } from '../utils/phone.ts';
import {
  mergeTenantPlatformSnapshotJson,
  countTenantUsersInSnapshot,
  hasTenantRecordsInSnapshot,
  compactTenantSnapshotForClusterSync,
} from './tenantSnapshotMerge.ts';
import { compactWorkerVaultSessions } from './sessionCloudSync.ts';

export const LARGE_SETTING_CACHE_LIMIT_BYTES = 64 * 1024;

export const NODE_LOCAL_SETTING_KEYS = new Set<string>([
  'cluster_worker_urls',
  'cluster_load_balancer_strategy',
  'cluster_route_node',
  'render_url',
  'max_local_sessions',
  'keep_alive_enabled',
  'keep_alive_interval_minutes',
  'primary_server_url',
  'is_cluster_worker',
  'last_cluster_sync_at',
  'deleted_builtin_commands_v1',
  'deleted_custom_commands_v1',
  'deleted_categories_v1',
  'purged_all_except_menu_pair_v2',
  'unified_10_categories_v1',
  'reset_foreign_channel_jid_v3',
  'master_prompt',
  'master_prompt_generated_at',
  'group_moderation_store_json',
  'bot_settings_timestamps_v1',
  'multi_tenant_platform_snapshot_v1',
]);

export function isNodeLocalSettingKey(key: string): boolean {
  const clean = String(key || '').trim();
  if (!clean) return true;
  if (NODE_LOCAL_SETTING_KEYS.has(clean)) return true;
  if (
    clean.startsWith('session_prefs_') ||
    clean.startsWith('bot_mode_session_') ||
    clean === 'group_time_schedules_v1'
  ) {
    return true;
  }
  return false;
}

export function filterSyncableClusterSettings(
  settings: Record<string, string>
): Record<string, string> {
  const result: Record<string, string> = {};
  if (!settings || typeof settings !== 'object') return result;
  for (const key of Object.keys(settings).sort()) {
    const val = settings[key];
    if (typeof val !== 'string' || isNodeLocalSettingKey(key)) continue;
    result[key] = val;
  }
  return result;
}

export interface ClusterSyncSnapshot {
  version: 1;
  updatedAt: number;
  syncHash: string;
  primaryUrl?: string;
  clusterPeers?: string[];
  botSettings: Record<string, string>;
  commandSnapshot: ReturnType<BotDatabase['getCommandPersistenceSnapshot']>;
  autoJoins: ReturnType<BotDatabase['getAutoJoinPersistenceSnapshot']>;
  tenantSnapshot?: string;
}

export interface DynamicCommandRecord {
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

export interface CategoryRecord {
  name: string;
  description: string;
  created_at: number;
  command_count?: number;
}

export interface AuditLogRecord {
  id: number;
  action: string;
  details: string;
  ip: string;
  timestamp: number;
}

export interface RestartEventRecord {
  id: number;
  reason: string;
  status: string;
  timestamp: number;
}

export interface AdminSessionRecord {
  token: string;
  created_at: number;
  expires_at: number;
  ip: string;
}

export interface SessionBackupRecord {
  session_id: string;
  phone_number: string | null;
  user_jid: string | null;
  creds_json: string;
  session_string: string | null;
  connected_at: number | null;
  last_active_at: number | null;
  is_active: number;
  created_at: number;
  updated_at: number;
}

export interface ConnectedAccountRecord {
  phone_number: string;
  user_jid: string | null;
  display_name: string | null;
  first_paired_at: number;
  last_connected_at: number;
  status: string;
}

export interface AutoJoinRecord {
  id: number;
  type: 'channel' | 'group';
  original_link: string;
  invite_code?: string | null;
  resolved_jid?: string | null;
  title?: string | null;
  enabled: number;
  last_joined_at?: number | null;
  last_status?: string | null;
  last_error?: string | null;
  created_at: number;
  updated_at: number;
}

export const DEFAULT_SUGGESTED_CATEGORIES = [
  { name: 'General', description: 'Core bot menu and navigation commands' },
];

export class BotDatabase {
  private db: DatabaseSync;
  private dbPath: string;
  private settingsCache: Record<string, string> | null = null;
  private settingTimestampsCache: Record<string, number> | null = null;
  private sessionPrefsCache = new Map<string, SessionFeaturePrefs>();
  private commandsCache: DynamicCommandRecord[] | null = null;
  private enabledCommandsCache: DynamicCommandRecord[] | null = null;
  private commandNameLookup: Map<string, DynamicCommandRecord> | null = null;
  private deletedCommandsCache: Set<string> | null = null;
  private autoJoinsCache: AutoJoinRecord[] | null = null;
  private clusterConfigSyncHashCache: string | null = null;
  private clusterSyncSnapshotJsonCache: { key: string; syncHash: string; responseJson: string } | null = null;
  private compactedTenantSnapshotCache: { allowLargePayload: boolean; maxBytes: number; compacted: string } | null = null;
  private commandsRevision = 1;

  public getCommandsRevision(): number {
    return this.commandsRevision;
  }

  public invalidateSettingsCache(): void {
    this.settingsCache = null;
    this.settingTimestampsCache = null;
    this.sessionPrefsCache.clear();
    this.deletedCommandsCache = null;
    this.autoJoinsCache = null;
    this.clusterConfigSyncHashCache = null;
    this.clusterSyncSnapshotJsonCache = null;
    this.compactedTenantSnapshotCache = null;
  }

  public invalidateCommandCache(): void {
    this.commandsCache = null;
    this.enabledCommandsCache = null;
    this.commandNameLookup = null;
    this.deletedCommandsCache = null;
    this.clusterConfigSyncHashCache = null;
    this.clusterSyncSnapshotJsonCache = null;
    this.commandsRevision++;
  }

  constructor(customPath?: string) {
    const isTestRunner = process.execArgv.includes('--test') || process.env.NODE_TEST_CONTEXT !== undefined;
    if (customPath) {
      this.dbPath = customPath;
    } else if (isTestRunner) {
      this.dbPath = ':memory:';
    } else {
      const dataDir = process.env.DATA_DIR || path.resolve(process.cwd(), 'data');
      if (!fs.existsSync(dataDir)) {
        fs.mkdirSync(dataDir, { recursive: true });
      }
      this.dbPath = path.join(dataDir, 'bot.sqlite');
    }
    this.db = this.openDatabaseWithRecovery(this.dbPath);
    this.initSchema();
  }

  private cachedMediaWriteCount = 0;

  private applyWalPragmas(instance: DatabaseSync, targetPath: string): void {
    if (targetPath === ':memory:') return;
    const herokuMemMb = Number(process.env.MEMORY_AVAILABLE || process.env.CONTAINER_RAM_MB || process.env.WEB_MEMORY || 0);
    const isLowRamHeroku =
      (Number.isFinite(herokuMemMb) && herokuMemMb > 0 && herokuMemMb <= 640) ||
      (Boolean(process.env.DYNO || process.env.HEROKU_APP_NAME) && (!Number.isFinite(herokuMemMb) || herokuMemMb <= 640));

    instance.exec('PRAGMA busy_timeout = 10000;');
    instance.exec('PRAGMA journal_mode = WAL;');
    instance.exec('PRAGMA synchronous = NORMAL;');
    instance.exec('PRAGMA wal_autocheckpoint = 200;');
    instance.exec('PRAGMA journal_size_limit = 2097152;');
    // Keep SQLite page cache compact on 512MB Heroku dynos (2MB) so native RSS never spikes toward R14/R15
    instance.exec(isLowRamHeroku ? 'PRAGMA cache_size = -2000;' : 'PRAGMA cache_size = -8000;');
    instance.exec(isLowRamHeroku ? 'PRAGMA temp_store = FILE;' : 'PRAGMA temp_store = MEMORY;');
    instance.exec('PRAGMA mmap_size = 0;');
  }

  public shrinkMemory(aggressive = false): void {
    try {
      this.clusterConfigSyncHashCache = null;
      this.clusterSyncSnapshotJsonCache = null;
      this.compactedTenantSnapshotCache = null;
      if (aggressive) {
        this.settingsCache = null;
        this.settingTimestampsCache = null;
        this.sessionPrefsCache.clear();
        this.commandsCache = null;
        this.enabledCommandsCache = null;
        this.commandNameLookup = null;
        this.deletedCommandsCache = null;
        this.autoJoinsCache = null;
      }
      this.db.exec('PRAGMA shrink_memory;');
      this.checkpointWal('PASSIVE');
    } catch {
      // non-fatal
    }
  }

  public checkpointWal(mode: 'PASSIVE' | 'TRUNCATE' = 'PASSIVE'): void {
    if (this.dbPath === ':memory:') return;
    try {
      this.db.exec(`PRAGMA wal_checkpoint(${mode});`);
    } catch {
      // non-fatal
    }
  }

  private openDatabaseWithRecovery(targetPath: string): DatabaseSync {
    try {
      const instance = new DatabaseSync(targetPath);
      if (targetPath !== ':memory:') {
        this.applyWalPragmas(instance, targetPath);
        const check = instance.prepare('PRAGMA quick_check;').get() as { quick_check?: string } | undefined;
        if (check?.quick_check && check.quick_check !== 'ok') {
          throw new Error(`SQLite quick_check failed: ${check.quick_check}`);
        }
      }
      return instance;
    } catch (err: any) {
      const msg = String(err?.message || '');
      if (
        targetPath !== ':memory:' &&
        (msg.includes('malformed') || msg.includes('corrupt') || msg.includes('quick_check'))
      ) {
        const backupStamp = Date.now();
        const backupMain = `${targetPath}.corrupt.${backupStamp}`;
        // 1. Snapshot corrupted files for forensics instead of blindly deleting them
        for (const suffix of ['', '-wal', '-shm']) {
          const src = `${targetPath}${suffix}`;
          const dst = `${backupMain}${suffix}`;
          try {
            if (fs.existsSync(src)) {
              fs.copyFileSync(src, dst);
            }
          } catch {}
        }

        // 2. Salvage intact critical tables (settings, paired sessions, auth keys, auto-joins, custom plugins, multi-tenant creators)
        const salvaged: {
          botSettings: Array<{ key: string; value: string }>;
          sessionBackups: any[];
          sessionAuthFiles: any[];
          connectedAccounts: any[];
          autoJoins: any[];
          customCommands: any[];
          tenantUsers: any[];
          tenantSessions: any[];
          botConfigurations: any[];
          pageCustomizations: any[];
          connectionRecords: any[];
        } = {
          botSettings: [],
          sessionBackups: [],
          sessionAuthFiles: [],
          connectedAccounts: [],
          autoJoins: [],
          customCommands: [],
          tenantUsers: [],
          tenantSessions: [],
          botConfigurations: [],
          pageCustomizations: [],
          connectionRecords: [],
        };

        try {
          const salvageDb = new DatabaseSync(backupMain);
          try {
            salvageDb.exec('PRAGMA busy_timeout = 3000;');
          } catch {}
          const safeAll = (sql: string): any[] => {
            try {
              return salvageDb.prepare(sql).all() as any[];
            } catch {
              return [];
            }
          };
          salvaged.botSettings = safeAll('SELECT key, value FROM bot_settings');
          salvaged.sessionBackups = safeAll('SELECT * FROM session_backups');
          salvaged.sessionAuthFiles = safeAll('SELECT * FROM session_auth_files');
          salvaged.connectedAccounts = safeAll('SELECT * FROM connected_accounts');
          salvaged.autoJoins = safeAll('SELECT * FROM bot_auto_joins');
          salvaged.customCommands = safeAll(
            "SELECT * FROM dynamic_commands WHERE is_js = 1 OR enabled = 0 OR response NOT LIKE '╭━━〔%'"
          );
          salvaged.tenantUsers = safeAll('SELECT * FROM tenant_users');
          salvaged.tenantSessions = safeAll('SELECT * FROM tenant_sessions');
          salvaged.botConfigurations = safeAll('SELECT * FROM bot_configurations');
          salvaged.pageCustomizations = safeAll('SELECT * FROM page_customizations');
          salvaged.connectionRecords = safeAll('SELECT * FROM connection_records');
          try {
            salvageDb.close();
          } catch {}
        } catch {}

        // 3. Remove damaged files only after backup + salvage attempt
        try {
          for (const suffix of ['', '-wal', '-shm']) {
            const p = `${targetPath}${suffix}`;
            if (fs.existsSync(p)) fs.unlinkSync(p);
          }
        } catch {}

        const fresh = new DatabaseSync(targetPath);
        try {
          this.applyWalPragmas(fresh, targetPath);
          fresh.exec(`
            CREATE TABLE IF NOT EXISTS bot_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS session_backups (
              session_id TEXT PRIMARY KEY, phone_number TEXT, user_jid TEXT, creds_json TEXT NOT NULL,
              session_string TEXT, connected_at INTEGER, last_active_at INTEGER, is_active INTEGER DEFAULT 1,
              created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS session_auth_files (
              session_id TEXT NOT NULL, file_name TEXT NOT NULL, file_content TEXT NOT NULL,
              updated_at INTEGER NOT NULL, PRIMARY KEY (session_id, file_name)
            );
            CREATE TABLE IF NOT EXISTS connected_accounts (
              phone_number TEXT PRIMARY KEY, user_jid TEXT, display_name TEXT,
              first_paired_at INTEGER NOT NULL, last_connected_at INTEGER NOT NULL, status TEXT DEFAULT 'active'
            );
            CREATE TABLE IF NOT EXISTS bot_auto_joins (
              id INTEGER PRIMARY KEY AUTOINCREMENT, type TEXT NOT NULL, original_link TEXT NOT NULL,
              invite_code TEXT, resolved_jid TEXT, title TEXT, enabled INTEGER DEFAULT 1,
              last_joined_at INTEGER, last_status TEXT DEFAULT 'pending', last_error TEXT,
              created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS dynamic_commands (
              id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE, description TEXT,
              category TEXT DEFAULT 'General', response TEXT NOT NULL, aliases TEXT DEFAULT '',
              enabled INTEGER DEFAULT 1, source_code TEXT, file_name TEXT, last_error TEXT,
              last_loaded_at INTEGER, is_js INTEGER DEFAULT 0, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS tenant_users (
              id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE, email TEXT NOT NULL UNIQUE,
              password_hash TEXT NOT NULL, reset_code_hash TEXT, reset_expires_at INTEGER,
              pending_email TEXT, email_verify_code TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS tenant_sessions (
              token TEXT PRIMARY KEY, user_id TEXT NOT NULL, expires_at INTEGER NOT NULL,
              ip_address TEXT, created_at INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS bot_configurations (
              id TEXT PRIMARY KEY, user_id TEXT NOT NULL UNIQUE, bot_name TEXT NOT NULL, owner_name TEXT NOT NULL,
              description TEXT DEFAULT '', logo_url TEXT DEFAULT '', whatsapp_number TEXT DEFAULT '',
              connection_method TEXT DEFAULT 'cloud_companion', whatsapp_config_json TEXT DEFAULT '{}',
              channel_url TEXT DEFAULT '', channel_jid TEXT DEFAULT '', channel_name TEXT DEFAULT '',
              channel_forwarding_enabled INTEGER DEFAULT 1, custom_slug TEXT NOT NULL UNIQUE,
              wizard_completed INTEGER DEFAULT 0, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS page_customizations (
              user_id TEXT PRIMARY KEY, theme_mode TEXT DEFAULT 'dark', preset_name TEXT DEFAULT 'obsidian-emerald',
              primary_color TEXT DEFAULT '#10b981', secondary_color TEXT DEFAULT '#06b6d4', accent_color TEXT DEFAULT '#34d399',
              background_style TEXT DEFAULT 'obsidian', font_family TEXT DEFAULT 'Plus Jakarta Sans',
              button_style TEXT DEFAULT 'rounded', button_label TEXT DEFAULT 'Generate 8-Digit Pairing Code',
              page_title TEXT DEFAULT '', page_heading TEXT DEFAULT '', page_description TEXT DEFAULT '',
              logo_url TEXT DEFAULT '', wallpaper_url TEXT DEFAULT '', show_channel_banner INTEGER DEFAULT 1,
              updated_at INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS connection_records (
              id TEXT PRIMARY KEY, user_id TEXT NOT NULL UNIQUE, connection_status TEXT DEFAULT 'disconnected',
              provider_account_id TEXT DEFAULT '', connected_phone TEXT DEFAULT '', routed_node TEXT DEFAULT '',
              last_error TEXT DEFAULT '', created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
            );
          `);

          fresh.exec('BEGIN IMMEDIATE');
          try {
            const insSet = fresh.prepare('INSERT OR REPLACE INTO bot_settings (key, value) VALUES (?, ?)');
            for (const row of salvaged.botSettings) {
              if (row?.key && typeof row?.value === 'string') insSet.run(row.key, row.value);
            }
            const insBak = fresh.prepare(`
              INSERT OR REPLACE INTO session_backups (
                session_id, phone_number, user_jid, creds_json, session_string,
                connected_at, last_active_at, is_active, created_at, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            `);
            for (const r of salvaged.sessionBackups) {
              if (r?.session_id && r?.creds_json) {
                insBak.run(
                  r.session_id, r.phone_number ?? null, r.user_jid ?? null, r.creds_json,
                  r.session_string ?? null, r.connected_at ?? null, r.last_active_at ?? null,
                  r.is_active ?? 1, r.created_at ?? backupStamp, r.updated_at ?? backupStamp
                );
              }
            }
            const insAuth = fresh.prepare(
              'INSERT OR REPLACE INTO session_auth_files (session_id, file_name, file_content, updated_at) VALUES (?, ?, ?, ?)'
            );
            for (const r of salvaged.sessionAuthFiles) {
              if (r?.session_id && r?.file_name && r?.file_content) {
                insAuth.run(r.session_id, r.file_name, r.file_content, r.updated_at ?? backupStamp);
              }
            }
            const insAcc = fresh.prepare(
              'INSERT OR REPLACE INTO connected_accounts (phone_number, user_jid, display_name, first_paired_at, last_connected_at, status) VALUES (?, ?, ?, ?, ?, ?)'
            );
            for (const r of salvaged.connectedAccounts) {
              if (r?.phone_number) {
                insAcc.run(r.phone_number, r.user_jid ?? null, r.display_name ?? null, r.first_paired_at ?? backupStamp, r.last_connected_at ?? backupStamp, r.status ?? 'active');
              }
            }
            const insAj = fresh.prepare(
              'INSERT INTO bot_auto_joins (type, original_link, invite_code, resolved_jid, title, enabled, last_joined_at, last_status, last_error, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
            );
            for (const r of salvaged.autoJoins) {
              if (r?.type && r?.original_link) {
                insAj.run(r.type, r.original_link, r.invite_code ?? null, r.resolved_jid ?? null, r.title ?? null, r.enabled ?? 1, r.last_joined_at ?? null, r.last_status ?? 'pending', r.last_error ?? null, r.created_at ?? backupStamp, r.updated_at ?? backupStamp);
              }
            }
            const insCmd = fresh.prepare(
              'INSERT OR IGNORE INTO dynamic_commands (name, description, category, response, aliases, enabled, source_code, file_name, last_error, last_loaded_at, is_js, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
            );
            for (const r of salvaged.customCommands) {
              if (r?.name) {
                insCmd.run(
                  r.name,
                  r.description ?? '',
                  r.category ?? 'General',
                  r.response ?? '',
                  r.aliases ?? '',
                  r.enabled ?? 1,
                  r.source_code ?? null,
                  r.file_name ?? null,
                  r.last_error ?? null,
                  r.last_loaded_at ?? null,
                  r.is_js ? 1 : 0,
                  r.created_at ?? backupStamp,
                  r.updated_at ?? backupStamp
                );
              }
            }
            const insTenantUser = fresh.prepare(
              `INSERT OR REPLACE INTO tenant_users (
                id, username, email, password_hash, reset_code_hash, reset_expires_at,
                pending_email, email_verify_code, created_at, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            );
            for (const r of salvaged.tenantUsers) {
              if (r?.id && r?.username && r?.email && r?.password_hash) {
                insTenantUser.run(
                  r.id, r.username, r.email, r.password_hash, r.reset_code_hash ?? null,
                  r.reset_expires_at ?? null, r.pending_email ?? null, r.email_verify_code ?? null,
                  r.created_at ?? backupStamp, r.updated_at ?? backupStamp
                );
              }
            }
            const insTenantSession = fresh.prepare(
              'INSERT OR REPLACE INTO tenant_sessions (token, user_id, expires_at, ip_address, created_at) VALUES (?, ?, ?, ?, ?)'
            );
            for (const r of salvaged.tenantSessions) {
              if (r?.token && r?.user_id && Number(r?.expires_at || 0) > backupStamp) {
                insTenantSession.run(r.token, r.user_id, r.expires_at, r.ip_address ?? null, r.created_at ?? backupStamp);
              }
            }
            const insBotCfg = fresh.prepare(
              `INSERT OR REPLACE INTO bot_configurations (
                id, user_id, bot_name, owner_name, description, logo_url, whatsapp_number,
                connection_method, whatsapp_config_json, channel_url, channel_jid, channel_name,
                channel_forwarding_enabled, custom_slug, wizard_completed, created_at, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            );
            for (const r of salvaged.botConfigurations) {
              if (r?.id && r?.user_id && r?.custom_slug) {
                insBotCfg.run(
                  r.id, r.user_id, r.bot_name ?? 'Custom MD Bot', r.owner_name ?? 'Owner',
                  r.description ?? '', r.logo_url ?? '', r.whatsapp_number ?? '',
                  r.connection_method ?? 'cloud_companion', r.whatsapp_config_json ?? '{}',
                  r.channel_url ?? '', r.channel_jid ?? '', r.channel_name ?? '',
                  r.channel_forwarding_enabled ?? 1, r.custom_slug, r.wizard_completed ?? 0,
                  r.created_at ?? backupStamp, r.updated_at ?? backupStamp
                );
              }
            }
            const insPage = fresh.prepare(
              `INSERT OR REPLACE INTO page_customizations (
                user_id, theme_mode, preset_name, primary_color, secondary_color, accent_color,
                background_style, font_family, button_style, button_label,
                page_title, page_heading, page_description, logo_url, wallpaper_url, show_channel_banner, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            );
            for (const r of salvaged.pageCustomizations) {
              if (r?.user_id) {
                insPage.run(
                  r.user_id, r.theme_mode ?? 'dark', r.preset_name ?? 'obsidian-emerald',
                  r.primary_color ?? '#10b981', r.secondary_color ?? '#06b6d4', r.accent_color ?? '#34d399',
                  r.background_style ?? 'obsidian', r.font_family ?? 'Plus Jakarta Sans',
                  r.button_style ?? 'rounded', r.button_label ?? 'Generate 8-Digit Pairing Code',
                  r.page_title ?? '', r.page_heading ?? '', r.page_description ?? '',
                  r.logo_url ?? '', r.wallpaper_url ?? '', r.show_channel_banner ?? 1, r.updated_at ?? backupStamp
                );
              }
            }
            const insConn = fresh.prepare(
              `INSERT OR REPLACE INTO connection_records (
                id, user_id, connection_status, provider_account_id, connected_phone,
                routed_node, last_error, created_at, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
            );
            for (const r of salvaged.connectionRecords) {
              if (r?.id && r?.user_id) {
                insConn.run(
                  r.id, r.user_id, r.connection_status ?? 'disconnected',
                  r.provider_account_id ?? '', r.connected_phone ?? '',
                  r.routed_node ?? '', r.last_error ?? '',
                  r.created_at ?? backupStamp, r.updated_at ?? backupStamp
                );
              }
            }
            fresh.exec('COMMIT');
            console.warn(
              `[BotDatabase] Recovered corrupt DB cleanly (salvaged ${salvaged.botSettings.length} settings, ${salvaged.sessionBackups.length} session backups, ${salvaged.sessionAuthFiles.length} auth keys, ${salvaged.tenantUsers.length} creator accounts).`
            );
          } catch (txErr) {
            try {
              fresh.exec('ROLLBACK');
            } catch {}
          }
        } catch {}

        // Clean up backup artifacts after salvage succeeded so ephemeral disks stay lean
        try {
          for (const suffix of ['', '-wal', '-shm']) {
            const b = `${backupMain}${suffix}`;
            if (fs.existsSync(b)) fs.unlinkSync(b);
          }
        } catch {}
        return fresh;
      }
      throw err;
    }
  }

  private initSchema() {
    let retries = 5;
    while (retries > 0) {
      try {
        this.db.exec(`
          CREATE TABLE IF NOT EXISTS dynamic_commands (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL UNIQUE,
        description TEXT,
        category TEXT DEFAULT 'General',
        response TEXT NOT NULL,
        aliases TEXT DEFAULT '',
        enabled INTEGER DEFAULT 1,
        source_code TEXT,
        file_name TEXT,
        last_error TEXT,
        last_loaded_at INTEGER,
        is_js INTEGER DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS categories (
        name TEXT PRIMARY KEY,
        description TEXT,
        created_at INTEGER NOT NULL
      );

      DROP TABLE IF EXISTS inbox_messages;

      CREATE TABLE IF NOT EXISTS audit_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        action TEXT NOT NULL,
        details TEXT,
        ip TEXT,
        timestamp INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_audit_timestamp ON audit_logs(timestamp DESC);

      CREATE TABLE IF NOT EXISTS restart_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        reason TEXT NOT NULL,
        status TEXT NOT NULL,
        timestamp INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS admin_sessions (
        token TEXT PRIMARY KEY,
        created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,
        ip TEXT
      );

      CREATE TABLE IF NOT EXISTS bot_settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS session_backups (
        session_id TEXT PRIMARY KEY,
        phone_number TEXT,
        user_jid TEXT,
        creds_json TEXT NOT NULL,
        session_string TEXT,
        connected_at INTEGER,
        last_active_at INTEGER,
        is_active INTEGER DEFAULT 1,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS connected_accounts (
        phone_number TEXT PRIMARY KEY,
        user_jid TEXT,
        display_name TEXT,
        first_paired_at INTEGER NOT NULL,
        last_connected_at INTEGER NOT NULL,
        status TEXT DEFAULT 'active'
      );

      CREATE TABLE IF NOT EXISTS session_auth_files (
        session_id TEXT NOT NULL,
        file_name TEXT NOT NULL,
        file_content TEXT NOT NULL,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (session_id, file_name)
      );

      CREATE TABLE IF NOT EXISTS bot_auto_joins (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        type TEXT NOT NULL,
        original_link TEXT NOT NULL,
        invite_code TEXT,
        resolved_jid TEXT,
        title TEXT,
        enabled INTEGER DEFAULT 1,
        last_joined_at INTEGER,
        last_status TEXT DEFAULT 'pending',
        last_error TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS cached_media_messages (
        msg_id TEXT PRIMARY KEY,
        remote_jid TEXT,
        proto_b64 TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_cached_media_updated ON cached_media_messages(updated_at DESC);

      CREATE TABLE IF NOT EXISTS worker_vault_backups (
        worker_url TEXT PRIMARY KEY,
        sessions_json TEXT NOT NULL,
        session_count INTEGER NOT NULL DEFAULT 0,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS tenant_users (
        id TEXT PRIMARY KEY,
        username TEXT NOT NULL UNIQUE,
        email TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        reset_code_hash TEXT,
        reset_expires_at INTEGER,
        pending_email TEXT,
        email_verify_code TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS tenant_sessions (
        token TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        expires_at INTEGER NOT NULL,
        ip_address TEXT,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_tenant_sessions_user ON tenant_sessions(user_id);

      CREATE TABLE IF NOT EXISTS bot_configurations (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL UNIQUE,
        bot_name TEXT NOT NULL,
        owner_name TEXT NOT NULL,
        description TEXT DEFAULT '',
        logo_url TEXT DEFAULT '',
        whatsapp_number TEXT DEFAULT '',
        connection_method TEXT DEFAULT 'cloud_companion',
        whatsapp_config_json TEXT DEFAULT '{}',
        channel_url TEXT DEFAULT '',
        channel_jid TEXT DEFAULT '',
        channel_name TEXT DEFAULT '',
        channel_forwarding_enabled INTEGER DEFAULT 1,
        custom_slug TEXT NOT NULL UNIQUE,
        wizard_completed INTEGER DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_bot_config_slug ON bot_configurations(custom_slug);
      CREATE INDEX IF NOT EXISTS idx_bot_config_phone ON bot_configurations(whatsapp_number);

      CREATE TABLE IF NOT EXISTS page_customizations (
        user_id TEXT PRIMARY KEY,
        theme_mode TEXT DEFAULT 'dark',
        preset_name TEXT DEFAULT 'obsidian-emerald',
        primary_color TEXT DEFAULT '#10b981',
        secondary_color TEXT DEFAULT '#06b6d4',
        accent_color TEXT DEFAULT '#34d399',
        background_style TEXT DEFAULT 'obsidian',
        font_family TEXT DEFAULT 'Plus Jakarta Sans',
        button_style TEXT DEFAULT 'rounded',
        button_label TEXT DEFAULT 'Generate 8-Digit Pairing Code',
        page_title TEXT DEFAULT '',
        page_heading TEXT DEFAULT '',
        page_description TEXT DEFAULT '',
        logo_url TEXT DEFAULT '',
        show_channel_banner INTEGER DEFAULT 1,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS connection_records (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL UNIQUE,
        connection_status TEXT DEFAULT 'disconnected',
        provider_account_id TEXT DEFAULT '',
        connected_phone TEXT DEFAULT '',
        routed_node TEXT DEFAULT '',
        last_error TEXT DEFAULT '',
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_conn_records_phone ON connection_records(connected_phone);
    `);

    // Migration columns for existing database
    const migrationColumns = [
      'ALTER TABLE dynamic_commands ADD COLUMN source_code TEXT;',
      'ALTER TABLE dynamic_commands ADD COLUMN file_name TEXT;',
      'ALTER TABLE dynamic_commands ADD COLUMN last_error TEXT;',
      'ALTER TABLE dynamic_commands ADD COLUMN last_loaded_at INTEGER;',
      'ALTER TABLE dynamic_commands ADD COLUMN is_js INTEGER DEFAULT 0;',
      'ALTER TABLE worker_vault_backups ADD COLUMN user_settings_json TEXT;',
    ];
    for (const sql of migrationColumns) {
      try {
        this.db.exec(sql);
      } catch {
        // column already exists, safe to ignore
      }
    }

    this.seedDefaultCategories();
    this.seedDefaultCommands();
    this.seedDefaultSettings();
    this.seedDefaultAutoJoins();
    try {
      const current = this.db.prepare("SELECT value FROM bot_settings WHERE key = 'render_url'").get() as any;
      if (current?.value && (
        current.value.includes('my-live-instance.onrender.com') ||
        current.value.includes('alixmd-mo4x.onrender.com') ||
        current.value.includes('ali-md-bot.onrender.com') ||
        current.value.includes('alixmd-7de8.onrender.com')
      )) {
        this.db.prepare("UPDATE bot_settings SET value = 'https://aligillani-mdbot-50e58574e195.herokuapp.com' WHERE key = 'render_url'").run();
      }
    } catch {
      // safe fallback
    }
    this.checkpointWal('TRUNCATE');
    break;
      } catch (err: any) {
        retries--;
        if (retries === 0) throw err;
        try {
          Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 150);
        } catch {
          // ignore
        }
      }
    }
  }

  private seedDefaultCategories() {
    const insert = this.db.prepare(
      'INSERT OR IGNORE INTO categories (name, description, created_at) VALUES (?, ?, ?)'
    );
    const now = Date.now();
    this.db.exec('BEGIN IMMEDIATE');
    try {
      for (const cat of DEFAULT_SUGGESTED_CATEGORIES) {
        insert.run(cat.name, cat.description, now);
      }
      for (const sec of FEI_MENU_SECTIONS) {
        insert.run(sec.key, sec.description, now);
      }
      this.db.exec('COMMIT');
    } catch (err) {
      try {
        this.db.exec('ROLLBACK');
      } catch {}
      throw err;
    }
  }

  private seedDefaultCommands() {
    const now = Date.now();
    // One-time cleanup purging previously installed/seeded commands except .menu, .swipemenu, and .pair
    try {
      const purgedFlag = this.db
        .prepare("SELECT value FROM bot_settings WHERE key = 'purged_all_except_menu_pair_v2'")
        .get() as { value?: string } | undefined;
      if (purgedFlag?.value !== 'true') {
        this.db.exec('BEGIN IMMEDIATE');
        try {
          this.db.prepare("DELETE FROM dynamic_commands WHERE LOWER(name) NOT IN ('menu', 'swipemenu', 'pair')").run();
          this.db.prepare("DELETE FROM categories WHERE name != 'General'").run();
          this.db
            .prepare("INSERT OR REPLACE INTO bot_settings (key, value) VALUES ('purged_all_except_menu_pair_v2', 'true')")
            .run();
          this.db.exec('COMMIT');
        } catch (err) {
          try {
            this.db.exec('ROLLBACK');
          } catch {}
          throw err;
        }
      }
    } catch {}

    const deletedBuiltIns = this.getDeletedCommandNamesSet();
    const existingAllRows = this.db
      .prepare('SELECT name, is_js, response FROM dynamic_commands')
      .all() as { name: string; is_js: number; response: string }[];
    const existingAnyNames = new Set(existingAllRows.map((r) => r.name.toLowerCase()));
    const deleteStmt = this.db.prepare('DELETE FROM dynamic_commands WHERE name = ? AND is_js = 0');
    const insert = this.db.prepare(`
      INSERT OR IGNORE INTO dynamic_commands (name, description, category, response, aliases, enabled, is_js, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, 1, 0, ?, ?)
    `);

    // Delete any auto-seeded catalog stub whose command was explicitly deleted by the admin
    const deletedStillPresent = existingAllRows.filter(
      (r) =>
        r.is_js === 0 &&
        deletedBuiltIns.has(r.name.toLowerCase()) &&
        /^╭━━〔 .*? 〕━━┈⊷/.test(String(r.response || '').trim())
    );
    // Only seed catalog commands that are NOT in the database AND were NOT deleted by the admin
    const missingSpecs = FEI_COMMANDS_CATALOG.filter(
      (spec) =>
        !existingAnyNames.has(spec.name.toLowerCase()) &&
        !deletedBuiltIns.has(spec.name.toLowerCase())
    );
    if (deletedStillPresent.length > 0 || missingSpecs.length > 0) {
      this.db.exec('BEGIN IMMEDIATE');
      try {
        for (const row of deletedStillPresent) {
          deleteStmt.run(row.name);
        }
        for (const spec of missingSpecs) {
          insert.run(
            spec.name,
            spec.description,
            spec.sectionKey,
            `╭━━〔 ${spec.badge.toUpperCase()} · ${spec.name.toUpperCase()} 〕━━┈⊷\n┃ ✧ Usage: ${spec.usage}\n┃ ✧ ${spec.description}\n╰━━━━━━━━━━━━┈⊷`,
            spec.aliases.join(','),
            now,
            now
          );
        }
        this.db.exec('COMMIT');
      } catch (err) {
        try {
          this.db.exec('ROLLBACK');
        } catch {}
        throw err;
      }
    }

    // Migrate pre-existing built-in (is_js = 0) rows to the 10 unified categories once
    try {
      const unifiedFlag = this.db
        .prepare("SELECT value FROM bot_settings WHERE key = 'unified_10_categories_v1'")
        .get() as { value?: string } | undefined;
      if (unifiedFlag?.value !== 'true') {
        const updateBuiltIn = this.db.prepare(
          'UPDATE dynamic_commands SET category = ?, description = ?, aliases = ?, updated_at = ? WHERE name = ? AND is_js = 0'
        );
        this.db.exec('BEGIN IMMEDIATE');
        try {
          for (const spec of FEI_COMMANDS_CATALOG) {
            updateBuiltIn.run(spec.sectionKey, spec.description, spec.aliases.join(','), now, spec.name);
          }
          this.db
            .prepare("INSERT OR REPLACE INTO bot_settings (key, value) VALUES ('unified_10_categories_v1', 'true')")
            .run();
          this.db.exec('COMMIT');
        } catch (txErr) {
          try {
            this.db.exec('ROLLBACK');
          } catch {}
          throw txErr;
        }
      }
    } catch {}
  }

  private seedDefaultSettings() {
    const getSetting = this.db.prepare('SELECT value FROM bot_settings WHERE key = ?');
    if (!getSetting.get('bot_name')) {
      this.db.prepare('INSERT INTO bot_settings (key, value) VALUES (?, ?)').run('bot_name', 'ALI-MD BOT');
    }
    if (!getSetting.get('prefix')) {
      this.db.prepare('INSERT INTO bot_settings (key, value) VALUES (?, ?)').run('prefix', '.');
    }
    if (!getSetting.get('owner_name')) {
      this.db.prepare('INSERT INTO bot_settings (key, value) VALUES (?, ?)').run('owner_name', 'ALI-MD Owner');
    }
    if (!getSetting.get('welcome_msg_enabled')) {
      this.db.prepare('INSERT INTO bot_settings (key, value) VALUES (?, ?)').run('welcome_msg_enabled', 'true');
    }
    if (!getSetting.get('response_footer')) {
      this.db.prepare('INSERT INTO bot_settings (key, value) VALUES (?, ?)').run('response_footer', '⚡ Powered by ALI-MD BOT');
    }
    const existingMenuImg = getSetting.get('menu_image_url') as { value?: string } | undefined;
    if (
      !existingMenuImg ||
      !existingMenuImg.value ||
      existingMenuImg.value.includes('WhatsApp_Image_2026-11-27_at_10.02.08_AM') ||
      existingMenuImg.value.includes('media-generation-i-have-provided-you-with-two-p') ||
      existingMenuImg.value.includes('images.unsplash.com')
    ) {
      this.db
        .prepare('INSERT OR REPLACE INTO bot_settings (key, value) VALUES (?, ?)')
        .run('menu_image_url', '/assets/aistudio/file_00000000de588208b20749b6aeb2ed64_7f8debe1.png');
    }
    if (!getSetting.get('menu_image_enabled')) {
      this.db.prepare('INSERT INTO bot_settings (key, value) VALUES (?, ?)').run('menu_image_enabled', 'true');
    }
    if (!getSetting.get('bot_mode')) {
      this.db.prepare('INSERT INTO bot_settings (key, value) VALUES (?, ?)').run('bot_mode', 'public');
    }

    const existingChannelLink = (getSetting.get('menu_forward_channel_link') as { value?: string } | undefined)?.value || '';
    if (
      !existingChannelLink ||
      existingChannelLink.includes('120363403978278535') ||
      existingChannelLink.includes('0029VaoRxGmJpe8lgCqT1T2h')
    ) {
      this.db
        .prepare('INSERT OR REPLACE INTO bot_settings (key, value) VALUES (?, ?)')
        .run('menu_forward_channel_link', 'https://whatsapp.com/channel/0029Vb78kB48kyyJDcRGII1m');
    }

    const existingChannelJid = (getSetting.get('menu_forward_channel_jid') as { value?: string } | undefined)?.value || '';
    if (existingChannelJid === '120363403978278535@newsletter') {
      this.db
        .prepare('INSERT OR REPLACE INTO bot_settings (key, value) VALUES (?, ?)')
        .run('menu_forward_channel_jid', '');
    }

    const resetForeignJidV3 = (getSetting.get('reset_foreign_channel_jid_v3') as { value?: string } | undefined)?.value;
    if (resetForeignJidV3 !== 'true') {
      this.db
        .prepare('INSERT OR REPLACE INTO bot_settings (key, value) VALUES (?, ?)')
        .run('menu_forward_channel_jid', '');
      this.db
        .prepare('INSERT OR REPLACE INTO bot_settings (key, value) VALUES (?, ?)')
        .run('menu_forward_channel_server_msg_id', '');
      try {
        this.db
          .prepare("UPDATE bot_auto_joins SET resolved_jid = NULL, last_status = 'pending' WHERE type = 'channel'")
          .run();
      } catch {}
      this.db
        .prepare('INSERT OR REPLACE INTO bot_settings (key, value) VALUES (?, ?)')
        .run('reset_foreign_channel_jid_v3', 'true');
    }
  }

  private seedDefaultAutoJoins() {
    try {
      const now = Date.now();
      this.db
        .prepare(`
          UPDATE bot_auto_joins
          SET original_link = ?, invite_code = ?, resolved_jid = NULL, last_status = 'pending', updated_at = ?
          WHERE original_link LIKE '%120363403978278535%'
             OR original_link LIKE '%0029VaoRxGmJpe8lgCqT1T2h%'
             OR invite_code = '120363403978278535@newsletter'
             OR resolved_jid = '120363403978278535@newsletter'
        `)
        .run(
          'https://whatsapp.com/channel/0029Vb78kB48kyyJDcRGII1m',
          '0029Vb78kB48kyyJDcRGII1m',
          now
        );

      const check = this.db.prepare('SELECT COUNT(*) as cnt FROM bot_auto_joins').get() as any;
      if (check && check.cnt === 0) {
        this.db.prepare(`
          INSERT INTO bot_auto_joins (type, original_link, invite_code, resolved_jid, title, enabled, last_status, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, 1, 'pending', ?, ?)
        `).run(
          'channel',
          'https://whatsapp.com/channel/0029Vb78kB48kyyJDcRGII1m',
          '0029Vb78kB48kyyJDcRGII1m',
          null,
          'Official WhatsApp Channel',
          now,
          now
        );
      }
    } catch {
      // safe fallback
    }
  }

  // --- Categories Management ---
  public getCategories(): CategoryRecord[] {
    const rows = this.db.prepare('SELECT * FROM categories ORDER BY name ASC').all() as unknown as CategoryRecord[];
    // Append command counts dynamically
    const countRows = this.db.prepare(`
      SELECT category, COUNT(*) as cnt FROM dynamic_commands GROUP BY category
    `).all() as unknown as { category: string; cnt: number }[];

    const countMap: Record<string, number> = {};
    for (const r of countRows) {
      countMap[r.category] = r.cnt;
    }

    return rows.map((cat) => ({
      ...cat,
      command_count: countMap[cat.name] || 0,
    }));
  }

  public ensureCategory(name: string, description: string = ''): void {
    const clean = name.trim();
    if (!clean) return;
    this.unmarkCategoryDeleted(clean);
    const res = this.db
      .prepare('INSERT OR IGNORE INTO categories (name, description, created_at) VALUES (?, ?, ?)')
      .run(clean, description || `${clean} commands`, Date.now());
    if ((res.changes ?? 0) > 0) {
      this.clusterConfigSyncHashCache = null;
    }
  }

  public createCategory(name: string, description: string = ''): CategoryRecord {
    const clean = name.trim();
    if (!clean || !/^[a-zA-Z0-9_\-\s]{1,40}$/.test(clean)) {
      throw new Error('Category name must be 1-40 alphanumeric characters.');
    }
    const existing = this.db.prepare('SELECT * FROM categories WHERE LOWER(name) = ?').get(clean.toLowerCase());
    if (existing) {
      throw new Error(`Category "${clean}" already exists.`);
    }
    const now = Date.now();
    this.db.prepare('INSERT INTO categories (name, description, created_at) VALUES (?, ?, ?)')
      .run(clean, description.trim() || `${clean} commands`, now);
    this.unmarkCategoryDeleted(clean);
    this.invalidateCommandCache();
    this.checkpointWal('PASSIVE');
    return { name: clean, description, created_at: now, command_count: 0 };
  }

  public renameCategory(oldName: string, newName: string): void {
    const cleanOld = oldName.trim();
    const cleanNew = newName.trim();
    if (!cleanNew || !/^[a-zA-Z0-9_\-\s]{1,40}$/.test(cleanNew)) {
      throw new Error('New category name must be 1-40 alphanumeric characters.');
    }

    // Check if new name exists
    const target = this.db.prepare('SELECT * FROM categories WHERE LOWER(name) = ?').get(cleanNew.toLowerCase());
    if (target && cleanOld.toLowerCase() !== cleanNew.toLowerCase()) {
      throw new Error(`Category "${cleanNew}" already exists.`);
    }

    // Update categories table
    this.db.prepare('UPDATE categories SET name = ? WHERE name = ?').run(cleanNew, cleanOld);
    // Move existing commands to the renamed category
    this.db.prepare('UPDATE dynamic_commands SET category = ?, updated_at = ? WHERE category = ?').run(cleanNew, Date.now(), cleanOld);
    if (cleanOld.toLowerCase() !== cleanNew.toLowerCase()) {
      this.markCategoryDeleted(cleanOld);
    }
    this.unmarkCategoryDeleted(cleanNew);
    this.invalidateCommandCache();
    this.checkpointWal('PASSIVE');
  }

  public deleteCategory(name: string): void {
    const clean = name.trim();
    // Check if there are commands in this category
    const check = this.db.prepare('SELECT COUNT(*) as cnt FROM dynamic_commands WHERE category = ?').get(clean) as any;
    if (check && check.cnt > 0) {
      throw new Error(`Cannot delete category "${clean}" because it contains ${check.cnt} command(s). Move or delete the commands first.`);
    }
    const res = this.db.prepare('DELETE FROM categories WHERE name = ?').run(clean);
    if ((res.changes ?? 0) > 0) {
      this.markCategoryDeleted(clean);
    }
    this.invalidateCommandCache();
    this.checkpointWal('PASSIVE');
  }

  // --- Dynamic Commands ---
  public getCommands(): DynamicCommandRecord[] {
    if (this.commandsCache) {
      return this.commandsCache;
    }
    const stmt = this.db.prepare('SELECT * FROM dynamic_commands ORDER BY category ASC, name ASC');
    const rows = stmt.all() as unknown as DynamicCommandRecord[];
    this.commandsCache = rows;
    return rows;
  }

  public getEnabledCommands(): DynamicCommandRecord[] {
    if (this.enabledCommandsCache) {
      return this.enabledCommandsCache;
    }
    const stmt = this.db.prepare('SELECT * FROM dynamic_commands WHERE enabled = 1 ORDER BY name ASC');
    const rows = stmt.all() as unknown as DynamicCommandRecord[];
    this.enabledCommandsCache = rows;
    return rows;
  }

  private buildCommandLookup(): Map<string, DynamicCommandRecord> {
    const map = new Map<string, DynamicCommandRecord>();
    const all = this.getCommands();
    for (const cmd of all) {
      const nameKey = cmd.name.toLowerCase().trim().replace(/^\./, '');
      if (nameKey && !map.has(nameKey)) {
        map.set(nameKey, cmd);
      }
      if (cmd.aliases) {
        for (const a of cmd.aliases.split(',')) {
          const aliasKey = a.toLowerCase().trim().replace(/^\./, '');
          if (aliasKey && !map.has(aliasKey)) {
            map.set(aliasKey, cmd);
          }
        }
      }
    }
    this.commandNameLookup = map;
    return map;
  }

  public getCommandByName(name: string): DynamicCommandRecord | null {
    const cleanName = name.toLowerCase().trim().replace(/^\./, '');
    if (!this.commandNameLookup) {
      this.buildCommandLookup();
    }
    const cached = this.commandNameLookup?.get(cleanName);
    if (cached) return cached;

    // Fallback direct SQLite query if lookup missed
    const stmt = this.db.prepare('SELECT * FROM dynamic_commands WHERE LOWER(name) = ? LIMIT 1');
    const directMatch = stmt.get(cleanName) as unknown as DynamicCommandRecord | undefined;
    if (directMatch) {
      this.commandNameLookup?.set(cleanName, directMatch);
      return directMatch;
    }
    return null;
  }

  public getCommandById(id: number): DynamicCommandRecord | null {
    if (this.commandsCache) {
      const found = this.commandsCache.find((c) => c.id === id);
      if (found) return found;
    }
    const stmt = this.db.prepare('SELECT * FROM dynamic_commands WHERE id = ? LIMIT 1');
    return (stmt.get(id) as unknown as DynamicCommandRecord) || null;
  }

  public createCommand(data: {
    name: string;
    description?: string;
    category?: string;
    response: string;
    aliases?: string;
    enabled?: boolean;
    source_code?: string | null;
    file_name?: string | null;
    is_js?: boolean;
    last_error?: string | null;
    last_loaded_at?: number | null;
  }): DynamicCommandRecord {
    const cleanName = data.name.toLowerCase().trim().replace(/^\./, '');
    if (!cleanName || !/^[a-z0-9_-]+$/.test(cleanName)) {
      throw new Error('Command name must contain only letters, numbers, hyphens, and underscores.');
    }

    const existing = this.getCommandByName(cleanName);
    if (existing) {
      throw new Error(`Command or alias "${cleanName}" already exists.`);
    }

    const category = data.category?.trim() || 'General';
    this.ensureCategory(category);

    const now = Date.now();
    const insert = this.db.prepare(`
      INSERT INTO dynamic_commands (
        name, description, category, response, aliases, enabled,
        source_code, file_name, last_error, last_loaded_at, is_js,
        created_at, updated_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    insert.run(
      cleanName,
      data.description?.trim() || '',
      category,
      data.response ? data.response.trim() : '',
      data.aliases ? data.aliases.toLowerCase().replace(/\s+/g, '') : '',
      data.enabled === false ? 0 : 1,
      data.source_code || null,
      data.file_name || `${cleanName}.js`,
      data.last_error || null,
      data.last_loaded_at || now,
      data.is_js ? 1 : 0,
      now,
      now
    );

    this.unmarkCommandDeleted(cleanName);
    this.unmarkCustomCommandDeleted(cleanName);
    this.invalidateCommandCache();
    this.checkpointWal('PASSIVE');
    return this.getCommandByName(cleanName)!;
  }

  public updateCommand(
    id: number,
    data: {
      name?: string;
      description?: string;
      category?: string;
      response?: string;
      aliases?: string;
      enabled?: boolean;
      source_code?: string | null;
      file_name?: string | null;
      last_error?: string | null;
      last_loaded_at?: number | null;
      is_js?: boolean;
    }
  ): DynamicCommandRecord {
    const existing = this.getCommandById(id);
    if (!existing) {
      throw new Error('Command not found');
    }

    const name = data.name !== undefined ? data.name.toLowerCase().trim().replace(/^\./, '') : existing.name;
    if (!name || !/^[a-z0-9_-]+$/.test(name)) {
      throw new Error('Command name must contain only letters, numbers, hyphens, and underscores.');
    }

    // Check duplicate name on other rows
    if (name !== existing.name) {
      const dup = this.getCommandByName(name);
      if (dup && dup.id !== id) {
        throw new Error(`Command "${name}" already exists.`);
      }
    }

    const category = data.category !== undefined ? data.category.trim() : existing.category;
    if (category) {
      this.ensureCategory(category);
    }

    const description = data.description !== undefined ? data.description.trim() : (existing.description || '');
    const response = data.response !== undefined ? data.response.trim() : (existing.response || '');
    const aliases = data.aliases !== undefined ? data.aliases.toLowerCase().replace(/\s+/g, '') : (existing.aliases || '');
    const enabled = data.enabled !== undefined ? (data.enabled ? 1 : 0) : (existing.enabled ? 1 : 0);
    const source_code = data.source_code !== undefined ? (data.source_code || null) : (existing.source_code || null);
    const file_name = data.file_name !== undefined ? (data.file_name || null) : (existing.file_name || null);
    const last_error = data.last_error !== undefined ? (data.last_error || null) : (existing.last_error || null);
    const last_loaded_at = data.last_loaded_at !== undefined ? (data.last_loaded_at || null) : (existing.last_loaded_at || null);
    const is_js = data.is_js !== undefined ? (data.is_js ? 1 : 0) : (existing.is_js ? 1 : 0);
    const now = Date.now();

    const stmt = this.db.prepare(`
      UPDATE dynamic_commands
      SET name = ?, description = ?, category = ?, response = ?, aliases = ?, enabled = ?,
          source_code = ?, file_name = ?, last_error = ?, last_loaded_at = ?, is_js = ?, updated_at = ?
      WHERE id = ?
    `);

    stmt.run(
      name,
      description,
      category,
      response,
      aliases,
      enabled,
      source_code,
      file_name,
      last_error,
      last_loaded_at,
      is_js,
      now,
      id
    );

    this.unmarkCommandDeleted(name);
    this.unmarkCustomCommandDeleted(name);
    if (existing.name && existing.name.toLowerCase() !== name) {
      const oldClean = existing.name.toLowerCase().trim().replace(/^\./, '');
      const oldIsBuiltIn = FEI_COMMANDS_CATALOG.some((c) => c.name.toLowerCase() === oldClean);
      if (oldIsBuiltIn) {
        this.markCommandDeleted(oldClean);
      } else {
        this.markCustomCommandDeleted(oldClean, now);
      }
    }
    this.invalidateCommandCache();
    this.checkpointWal('PASSIVE');
    return this.getCommandById(id)!;
  }

  public updateCommandError(id: number, error: string | null): void {
    const stmt = this.db.prepare('UPDATE dynamic_commands SET last_error = ?, updated_at = ? WHERE id = ?');
    stmt.run(error, Date.now(), id);
    this.invalidateCommandCache();
  }

  private readonly protectedCoreChannelCommands = new Set([
    'getcid',
    'cid',
    'getchannelid',
    'channelid',
    'chinfo',
    'channelstats',
    'autochreact',
    'autochannelreact',
    'chautoreact',
    'channelautoreact',
    'autochanreact',
    'chreactboost',
    'chboost',
    'channelboost',
    'boostch',
    'creactboost',
  ]);

  public getDeletedCommandNamesSet(): Set<string> {
    if (this.deletedCommandsCache) {
      return this.deletedCommandsCache;
    }
    const set = new Set<string>();
    try {
      const row = this.db
        .prepare("SELECT value FROM bot_settings WHERE key = 'deleted_builtin_commands_v1'")
        .get() as { value?: string } | undefined;
      if (row?.value) {
        const parsed = JSON.parse(row.value);
        if (Array.isArray(parsed)) {
          for (const item of parsed) {
            const clean = String(item || '').toLowerCase().trim().replace(/^\./, '');
            if (clean && !this.protectedCoreChannelCommands.has(clean)) set.add(clean);
          }
        }
      }
    } catch {}
    this.deletedCommandsCache = set;
    return set;
  }

  public getDeletedCommandNames(): string[] {
    return Array.from(this.getDeletedCommandNamesSet()).sort();
  }

  public isCommandDeleted(nameOrAlias: string): boolean {
    const clean = String(nameOrAlias || '').toLowerCase().trim().replace(/^\./, '');
    if (!clean || this.protectedCoreChannelCommands.has(clean)) return false;
    return this.getDeletedCommandNamesSet().has(clean);
  }

  private saveDeletedCommandNamesSet(set: Set<string>): void {
    const arr = Array.from(set).sort();
    this.db
      .prepare("INSERT OR REPLACE INTO bot_settings (key, value) VALUES ('deleted_builtin_commands_v1', ?)")
      .run(JSON.stringify(arr));
    this.deletedCommandsCache = new Set(arr);
    this.settingsCache = null;
  }

  private markCommandDeleted(name: string): void {
    const clean = String(name || '').toLowerCase().trim().replace(/^\./, '');
    if (!clean) return;
    const set = new Set(this.getDeletedCommandNamesSet());
    if (!set.has(clean)) {
      set.add(clean);
      this.saveDeletedCommandNamesSet(set);
    }
  }

  private unmarkCommandDeleted(name: string): void {
    const clean = String(name || '').toLowerCase().trim().replace(/^\./, '');
    if (!clean) return;
    const set = new Set(this.getDeletedCommandNamesSet());
    if (set.has(clean)) {
      set.delete(clean);
      this.saveDeletedCommandNamesSet(set);
    }
  }

  private getDeletedCustomCommandsMap(): Map<string, number> {
    const map = new Map<string, number>();
    try {
      const row = this.db
        .prepare("SELECT value FROM bot_settings WHERE key = 'deleted_custom_commands_v1'")
        .get() as { value?: string } | undefined;
      if (row?.value) {
        const parsed = JSON.parse(row.value);
        if (Array.isArray(parsed)) {
          for (const item of parsed) {
            const clean = String(item?.name || '').toLowerCase().trim().replace(/^\./, '');
            const ts = Number(item?.deletedAt || 0);
            if (clean && !this.protectedCoreChannelCommands.has(clean)) {
              const prev = map.get(clean) || 0;
              if (ts >= prev) map.set(clean, ts);
            }
          }
        }
      }
    } catch {}
    return map;
  }

  private saveDeletedCustomCommandsMap(map: Map<string, number>): void {
    const arr = Array.from(map.entries())
      .map(([name, deletedAt]) => ({ name, deletedAt }))
      .sort((a, b) => a.name.localeCompare(b.name))
      .slice(-500);
    this.db
      .prepare("INSERT OR REPLACE INTO bot_settings (key, value) VALUES ('deleted_custom_commands_v1', ?)")
      .run(JSON.stringify(arr));
    this.settingsCache = null;
    this.clusterConfigSyncHashCache = null;
  }

  private markCustomCommandDeleted(name: string, deletedAt = Date.now()): void {
    const clean = String(name || '').toLowerCase().trim().replace(/^\./, '');
    if (!clean || this.protectedCoreChannelCommands.has(clean)) return;
    const map = this.getDeletedCustomCommandsMap();
    const prev = map.get(clean) || 0;
    if (deletedAt >= prev) {
      map.set(clean, deletedAt);
      this.saveDeletedCustomCommandsMap(map);
    }
  }

  private unmarkCustomCommandDeleted(name: string): void {
    const clean = String(name || '').toLowerCase().trim().replace(/^\./, '');
    if (!clean) return;
    const map = this.getDeletedCustomCommandsMap();
    if (map.delete(clean)) {
      this.saveDeletedCustomCommandsMap(map);
    }
  }

  private getDeletedCategoriesMap(): Map<string, number> {
    const map = new Map<string, number>();
    try {
      const row = this.db
        .prepare("SELECT value FROM bot_settings WHERE key = 'deleted_categories_v1'")
        .get() as { value?: string } | undefined;
      if (row?.value) {
        const parsed = JSON.parse(row.value);
        if (Array.isArray(parsed)) {
          for (const item of parsed) {
            const clean = String(item?.name || '').trim().toLowerCase();
            const ts = Number(item?.deletedAt || 0);
            if (clean) {
              const prev = map.get(clean) || 0;
              if (ts >= prev) map.set(clean, ts);
            }
          }
        }
      }
    } catch {}
    return map;
  }

  private saveDeletedCategoriesMap(map: Map<string, number>): void {
    const arr = Array.from(map.entries())
      .map(([name, deletedAt]) => ({ name, deletedAt }))
      .sort((a, b) => a.name.localeCompare(b.name))
      .slice(-200);
    this.db
      .prepare("INSERT OR REPLACE INTO bot_settings (key, value) VALUES ('deleted_categories_v1', ?)")
      .run(JSON.stringify(arr));
    this.settingsCache = null;
    this.clusterConfigSyncHashCache = null;
  }

  private markCategoryDeleted(name: string, deletedAt = Date.now()): void {
    const clean = String(name || '').trim().toLowerCase();
    if (!clean) return;
    const map = this.getDeletedCategoriesMap();
    const prev = map.get(clean) || 0;
    if (deletedAt >= prev) {
      map.set(clean, deletedAt);
      this.saveDeletedCategoriesMap(map);
    }
  }

  private unmarkCategoryDeleted(name: string): void {
    const clean = String(name || '').trim().toLowerCase();
    if (!clean) return;
    const map = this.getDeletedCategoriesMap();
    if (map.delete(clean)) {
      this.saveDeletedCategoriesMap(map);
    }
  }

  public deleteCommand(id: number): boolean {
    const existing = this.getCommandById(id);
    const stmt = this.db.prepare('DELETE FROM dynamic_commands WHERE id = ?');
    const result = stmt.run(id);
    const deleted = (result.changes ?? 0) > 0;
    if (deleted && existing?.name) {
      // If this command is part of the built-in catalog, record its deletion permanently
      // so seedDefaultCommands() and folderCommandExecutor never auto-restore or execute it.
      // Also record deleted custom/JS commands with a timestamp so stale Vault snapshots never resurrect them.
      const cleanName = existing.name.toLowerCase().trim().replace(/^\./, '');
      const isCatalogBuiltIn = FEI_COMMANDS_CATALOG.some(
        (c) => c.name.toLowerCase() === cleanName
      );
      if (isCatalogBuiltIn || existing.is_js === 0) {
        this.markCommandDeleted(cleanName);
      }
      if (!isCatalogBuiltIn) {
        this.markCustomCommandDeleted(cleanName, Date.now());
      }
    }
    this.invalidateCommandCache();
    this.checkpointWal('PASSIVE');
    return deleted;
  }

  public toggleCommand(id: number, enabled: boolean): DynamicCommandRecord {
    const stmt = this.db.prepare('UPDATE dynamic_commands SET enabled = ?, updated_at = ? WHERE id = ?');
    stmt.run(enabled ? 1 : 0, Date.now(), id);
    this.invalidateCommandCache();
    this.checkpointWal('PASSIVE');
    return this.getCommandById(id)!;
  }

  /**
   * Exports all user-created / modified dynamic commands (JS plugins, custom template commands,
   * disabled built-in commands, and customized built-in commands), custom categories, and deleted
   * command/category tombstones so they can be mirrored to the encrypted Cloud Vault and survive
   * ephemeral container restarts/redeploys permanently.
   */
  public getCommandPersistenceSnapshot(): {
    customCommands: Array<{
      name: string;
      description: string;
      category: string;
      response: string;
      aliases: string;
      enabled: number;
      source_code: string | null;
      file_name: string | null;
      is_js: number;
      created_at: number;
      updated_at: number;
    }>;
    deletedBuiltInCommands: string[];
    deletedCustomCommands: Array<{ name: string; deletedAt: number }>;
    deletedCategories: Array<{ name: string; deletedAt: number }>;
    customCategories: Array<{ name: string; description: string; created_at: number }>;
  } {
    const catalogByLower = new Map(
      FEI_COMMANDS_CATALOG.map((spec) => [spec.name.toLowerCase(), spec])
    );
    const allCmds = this.getCommands();
    const customCommands = allCmds
      .filter((c) => {
        if (c.is_js === 1) return true;
        if (c.enabled === 0) return true;
        const cleanName = String(c.name || '').toLowerCase().trim();
        const catalogSpec = catalogByLower.get(cleanName);
        if (!catalogSpec) return true;
        const defaultStub = `╭━━〔 ${catalogSpec.badge.toUpperCase()} · ${catalogSpec.name.toUpperCase()} 〕━━┈⊷\n┃ ✧ Usage: ${catalogSpec.usage}\n┃ ✧ ${catalogSpec.description}\n╰━━━━━━━━━━━━┈⊷`;
        if (String(c.response || '').trim() !== defaultStub.trim()) return true;
        if (String(c.description || '').trim() !== String(catalogSpec.description || '').trim()) return true;
        if (String(c.category || '').trim() !== String(catalogSpec.sectionKey || '').trim()) return true;
        if (String(c.aliases || '').trim() !== catalogSpec.aliases.join(',').trim()) return true;
        return false;
      })
      .map((c) => ({
        name: c.name,
        description: c.description || '',
        category: c.category || 'General',
        response: c.response || '',
        aliases: c.aliases || '',
        enabled: c.enabled ? 1 : 0,
        source_code: c.source_code || null,
        file_name: c.file_name || null,
        is_js: c.is_js ? 1 : 0,
        created_at: c.created_at || Date.now(),
        updated_at: c.updated_at || Date.now(),
      }));

    const customCategories = (
      this.db.prepare('SELECT name, description, created_at FROM categories').all() as Array<{
        name: string;
        description: string;
        created_at: number;
      }>
    ).map((cat) => ({
      name: cat.name,
      description: cat.description || '',
      created_at: cat.created_at || Date.now(),
    }));

    const deletedCustomCommands = Array.from(this.getDeletedCustomCommandsMap().entries())
      .map(([name, deletedAt]) => ({ name, deletedAt }))
      .sort((a, b) => a.name.localeCompare(b.name));
    const deletedCategories = Array.from(this.getDeletedCategoriesMap().entries())
      .map(([name, deletedAt]) => ({ name, deletedAt }))
      .sort((a, b) => a.name.localeCompare(b.name));

    return {
      customCommands,
      deletedBuiltInCommands: this.getDeletedCommandNames(),
      deletedCustomCommands,
      deletedCategories,
      customCategories,
    };
  }

  /**
   * Restores user-created/modified commands, custom categories, and deleted command/category
   * tombstones from a Cloud Vault snapshot so commands added, edited, or deleted in the Admin Panel
   * never vanish or resurrect after a container restart or redeploy.
   */
  public restoreCommandPersistenceSnapshot(
    snapshot: {
      customCommands?: Array<{
        name: string;
        description?: string;
        category?: string;
        response?: string;
        aliases?: string;
        enabled?: number;
        source_code?: string | null;
        file_name?: string | null;
        is_js?: number;
        created_at?: number;
        updated_at?: number;
      }>;
      deletedBuiltInCommands?: string[];
      deletedCustomCommands?: Array<{ name: string; deletedAt?: number }>;
      deletedCategories?: Array<{ name: string; deletedAt?: number }>;
      customCategories?: Array<{ name: string; description?: string; created_at?: number }>;
    },
    options: { replaceCustomCommands?: boolean; replaceDeletedBuiltIns?: boolean } = {}
  ): void {
    if (!snapshot || typeof snapshot !== 'object') return;
    const now = Date.now();
    const replaceCustom = Boolean(options.replaceCustomCommands);
    const replaceDeleted = Boolean(options.replaceDeletedBuiltIns);

    this.db.exec('BEGIN IMMEDIATE');
    try {
      // 0. Merge category deletion tombstones first
      const deletedCategoriesMap = replaceDeleted
        ? new Map<string, number>()
        : this.getDeletedCategoriesMap();
      if (Array.isArray(snapshot.deletedCategories)) {
        for (const item of snapshot.deletedCategories) {
          const clean = String(item?.name || '').trim().toLowerCase();
          const ts = Number(item?.deletedAt || 0);
          if (!clean) continue;
          const prev = deletedCategoriesMap.get(clean) || 0;
          if (ts >= prev) deletedCategoriesMap.set(clean, ts);
        }
        const delEmptyCatStmt = this.db.prepare(
          `DELETE FROM categories
           WHERE LOWER(name) = ?
             AND NOT EXISTS (SELECT 1 FROM dynamic_commands WHERE LOWER(category) = ?)`
        );
        for (const cleanCat of deletedCategoriesMap.keys()) {
          delEmptyCatStmt.run(cleanCat, cleanCat);
        }
      }

      // 1. Restore custom categories (ignoring ones deleted more recently than created_at)
      if (Array.isArray(snapshot.customCategories)) {
        const insCat = this.db.prepare(
          'INSERT OR IGNORE INTO categories (name, description, created_at) VALUES (?, ?, ?)'
        );
        for (const cat of snapshot.customCategories) {
          const clean = String(cat?.name || '').trim();
          if (!clean) continue;
          const lower = clean.toLowerCase();
          const deletedAt = deletedCategoriesMap.get(lower) || 0;
          const createdAt = Number(cat.created_at || 0);
          if (deletedAt > 0 && deletedAt >= createdAt) continue;
          if (deletedAt > 0 && createdAt > deletedAt) {
            deletedCategoriesMap.delete(lower);
          }
          insCat.run(clean, String(cat.description || `${clean} commands`), createdAt || now);
        }
      }
      this.saveDeletedCategoriesMap(deletedCategoriesMap);

      // 2. Apply deleted custom command tombstones BEFORE restoring customCommands
      const deletedCustomMap = replaceDeleted
        ? new Map<string, number>()
        : this.getDeletedCustomCommandsMap();
      if (Array.isArray(snapshot.deletedCustomCommands)) {
        for (const item of snapshot.deletedCustomCommands) {
          const clean = String(item?.name || '').toLowerCase().trim().replace(/^\./, '');
          const ts = Number(item?.deletedAt || 0);
          if (!clean || this.protectedCoreChannelCommands.has(clean)) continue;
          const prev = deletedCustomMap.get(clean) || 0;
          if (ts >= prev) deletedCustomMap.set(clean, ts);
        }
      }
      const catalogSet = new Set(FEI_COMMANDS_CATALOG.map((c) => c.name.toLowerCase()));
      const delCustomStmt = this.db.prepare('DELETE FROM dynamic_commands WHERE LOWER(name) = ?');
      const existingRowsForTombstone = this.db
        .prepare('SELECT LOWER(name) as lname, updated_at, created_at FROM dynamic_commands')
        .all() as unknown as Array<{ lname: string; updated_at: number; created_at: number }>;
      const existingTsByName = new Map<string, number>();
      for (const r of existingRowsForTombstone) {
        existingTsByName.set(r.lname, Math.max(Number(r.updated_at || 0), Number(r.created_at || 0)));
      }
      for (const [delName, delTs] of Array.from(deletedCustomMap.entries())) {
        if (catalogSet.has(delName)) continue;
        const localTs = existingTsByName.get(delName) || 0;
        if (localTs > 0 && localTs > delTs) {
          deletedCustomMap.delete(delName);
        } else if (delTs > 0) {
          delCustomStmt.run(delName);
        }
      }

      // 3. Apply deleted built-in commands (authoritative replace when replaceDeleted=true, safe merge otherwise)
      const localDeletedBuiltInsBeforeRestore = this.getDeletedCommandNamesSet();
      const mergedDeleted = replaceDeleted
        ? new Set<string>()
        : new Set(localDeletedBuiltInsBeforeRestore);

      if (Array.isArray(snapshot.deletedBuiltInCommands)) {
        for (const rawName of snapshot.deletedBuiltInCommands) {
          const clean = String(rawName || '').toLowerCase().trim().replace(/^\./, '');
          if (clean) mergedDeleted.add(clean);
        }
      }

      // If incoming snapshot explicitly includes an active/modified command in customCommands
      // (and it was not deleted more recently via deletedCustomCommands), honor its existence
      // regardless of replaceCustom so custom commands survive cold-boot & GitHub restores.
      if (Array.isArray(snapshot.customCommands)) {
        const hasAuthoritativeDeletedList = Array.isArray(snapshot.deletedBuiltInCommands);
        for (const c of snapshot.customCommands) {
          const cName = String(c?.name || '').toLowerCase().trim().replace(/^\./, '');
          if (!cName || !mergedDeleted.has(cName)) continue;
          const incomingUpdated = Math.max(Number(c?.updated_at || 0), Number(c?.created_at || 0));
          const customDeletedAt = deletedCustomMap.get(cName) || 0;
          if (!replaceCustom && customDeletedAt > 0 && customDeletedAt >= incomingUpdated) {
            continue;
          }
          if (
            replaceCustom ||
            hasAuthoritativeDeletedList ||
            !localDeletedBuiltInsBeforeRestore.has(cName) ||
            Boolean(c?.is_js)
          ) {
            mergedDeleted.delete(cName);
          }
        }
      }

      if (Array.isArray(snapshot.deletedBuiltInCommands) || mergedDeleted.size !== localDeletedBuiltInsBeforeRestore.size) {
        const delStmt = this.db.prepare('DELETE FROM dynamic_commands WHERE LOWER(name) = ?');
        for (const delName of mergedDeleted) {
          delStmt.run(delName);
        }
        this.saveDeletedCommandNamesSet(mergedDeleted);
      }

      // 4. Upsert custom / modified commands
      if (Array.isArray(snapshot.customCommands)) {
        const deletedSet = this.getDeletedCommandNamesSet();
        const incomingNames = new Set(
          snapshot.customCommands
            .map((c) => String(c?.name || '').toLowerCase().trim().replace(/^\./, ''))
            .filter(Boolean)
        );

        // If authoritative Primary sync: prune deleted custom commands & revert un-customized built-ins
        if (replaceCustom) {
          const catalogByLower = new Map(
            FEI_COMMANDS_CATALOG.map((spec) => [spec.name.toLowerCase(), spec])
          );
          const allExisting = this.db
            .prepare('SELECT id, name, is_js, enabled, response FROM dynamic_commands')
            .all() as unknown as Array<{
            id: number;
            name: string;
            is_js: number;
            enabled: number;
            response: string;
          }>;
          const delRowStmt = this.db.prepare('DELETE FROM dynamic_commands WHERE id = ?');
          const revertBuiltInStmt = this.db.prepare(`
            UPDATE dynamic_commands
            SET description = ?, category = ?, response = ?, aliases = ?, enabled = 1,
                source_code = NULL, file_name = NULL, is_js = 0, updated_at = ?
            WHERE id = ?
          `);

          for (const row of allExisting) {
            const lower = String(row.name || '').toLowerCase();
            if (!lower || incomingNames.has(lower) || deletedSet.has(lower)) continue;

            const catalogSpec = catalogByLower.get(lower);
            if (catalogSpec) {
              const defaultStub = `╭━━〔 ${catalogSpec.badge.toUpperCase()} · ${catalogSpec.name.toUpperCase()} 〕━━┈⊷\n┃ ✧ Usage: ${catalogSpec.usage}\n┃ ✧ ${catalogSpec.description}\n╰━━━━━━━━━━━━┈⊷`;
              const isAlreadyDefault =
                row.is_js === 0 &&
                row.enabled !== 0 &&
                String(row.response || '').trim() === defaultStub.trim();
              if (isAlreadyDefault) continue;
              revertBuiltInStmt.run(
                catalogSpec.description,
                catalogSpec.sectionKey,
                `╭━━〔 ${catalogSpec.badge.toUpperCase()} · ${catalogSpec.name.toUpperCase()} 〕━━┈⊷\n┃ ✧ Usage: ${catalogSpec.usage}\n┃ ✧ ${catalogSpec.description}\n╰━━━━━━━━━━━━┈⊷`,
                catalogSpec.aliases.join(','),
                now,
                row.id
              );
            } else {
              delRowStmt.run(row.id);
            }
          }

          // Re-seed any built-in catalog command that was previously deleted on worker but un-deleted on Primary
          const existingAfterClean = new Set(
            (
              this.db.prepare('SELECT LOWER(name) as lname FROM dynamic_commands').all() as unknown as Array<{
                lname: string;
              }>
            ).map((r) => r.lname)
          );
          const insertMissingBuiltIn = this.db.prepare(`
            INSERT OR IGNORE INTO dynamic_commands (name, description, category, response, aliases, enabled, is_js, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, 1, 0, ?, ?)
          `);
          for (const spec of FEI_COMMANDS_CATALOG) {
            const lower = spec.name.toLowerCase();
            if (!deletedSet.has(lower) && !existingAfterClean.has(lower)) {
              insertMissingBuiltIn.run(
                spec.name,
                spec.description,
                spec.sectionKey,
                `╭━━〔 ${spec.badge.toUpperCase()} · ${spec.name.toUpperCase()} 〕━━┈⊷\n┃ ✧ Usage: ${spec.usage}\n┃ ✧ ${spec.description}\n╰━━━━━━━━━━━━┈⊷`,
                spec.aliases.join(','),
                now,
                now
              );
            }
          }
        }

        const findStmt = this.db.prepare('SELECT id, updated_at, is_js, response FROM dynamic_commands WHERE LOWER(name) = ? LIMIT 1');
        const insertStmt = this.db.prepare(`
          INSERT INTO dynamic_commands (
            name, description, category, response, aliases, enabled,
            source_code, file_name, last_error, last_loaded_at, is_js,
            created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?)
        `);
        const updateStmt = this.db.prepare(`
          UPDATE dynamic_commands
          SET description = ?, category = ?, response = ?, aliases = ?, enabled = ?,
              source_code = ?, file_name = ?, is_js = ?, updated_at = ?
          WHERE id = ?
        `);
        const insCat = this.db.prepare(
          'INSERT OR IGNORE INTO categories (name, description, created_at) VALUES (?, ?, ?)'
        );

        for (const cmd of snapshot.customCommands) {
          const cleanName = String(cmd?.name || '').toLowerCase().trim().replace(/^\./, '');
          if (!cleanName || deletedSet.has(cleanName)) continue;

          const incomingUpdated = Math.max(Number(cmd.updated_at || 0), Number(cmd.created_at || 0));
          const customDeletedAt = deletedCustomMap.get(cleanName) || 0;
          if (!replaceCustom && customDeletedAt > 0 && customDeletedAt >= incomingUpdated) {
            continue;
          }
          if (customDeletedAt > 0 && (replaceCustom || incomingUpdated > customDeletedAt)) {
            deletedCustomMap.delete(cleanName);
          }

          const cat = String(cmd.category || 'General').trim() || 'General';
          insCat.run(cat, `${cat} commands`, now);

          const existing = findStmt.get(cleanName) as
            | { id: number; updated_at: number; is_js: number; response: string }
            | undefined;

          if (!existing) {
            insertStmt.run(
              cleanName,
              String(cmd.description || ''),
              cat,
              String(cmd.response || `Command .${cleanName} executed.`),
              String(cmd.aliases || ''),
              cmd.enabled === 0 ? 0 : 1,
              cmd.source_code || null,
              cmd.file_name || (cmd.is_js ? `${cleanName}.js` : null),
              cmd.updated_at || now,
              cmd.is_js ? 1 : 0,
              cmd.created_at || now,
              cmd.updated_at || now
            );
          } else {
            const isExistingStub =
              existing.is_js === 0 && /^╭━━〔 .*? 〕━━┈⊷/.test(String(existing.response || '').trim());
            const existingTs = Number(existing.updated_at || 0);
            if (replaceCustom || isExistingStub || existingTs === 0 || incomingUpdated > existingTs) {
              updateStmt.run(
                String(cmd.description || ''),
                cat,
                String(cmd.response || `Command .${cleanName} executed.`),
                String(cmd.aliases || ''),
                cmd.enabled === 0 ? 0 : 1,
                cmd.source_code || null,
                cmd.file_name || (cmd.is_js ? `${cleanName}.js` : null),
                cmd.is_js ? 1 : 0,
                cmd.updated_at || now,
                existing.id
              );
            }
          }
        }
      }

      this.saveDeletedCustomCommandsMap(deletedCustomMap);
      this.db.exec('COMMIT');
    } catch (err) {
      try {
        this.db.exec('ROLLBACK');
      } catch {}
      throw err;
    }

    this.invalidateCommandCache();
    this.checkpointWal('PASSIVE');
  }

  public getClusterConfigSyncHash(): string {
    if (this.clusterConfigSyncHashCache) {
      return this.clusterConfigSyncHashCache;
    }
    const allSettings = this.getSettings();
    const syncableSettings = filterSyncableClusterSettings(allSettings);
    const cmdSnap = this.getCommandPersistenceSnapshot();
    const autoJoins = this.getAutoJoinPersistenceSnapshot();
    const compactTenantSnapshot = compactTenantSnapshotForClusterSync(
      this.getSetting('multi_tenant_platform_snapshot_v1')
    );

    const canonical = {
      botSettings: syncableSettings,
      ...(compactTenantSnapshot ? { tenantSnapshot: compactTenantSnapshot } : {}),
      customCommands: [...cmdSnap.customCommands]
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((c) => ({
          name: c.name,
          description: c.description,
          category: c.category,
          response: c.response,
          aliases: c.aliases,
          enabled: c.enabled,
          source_code: c.source_code,
          file_name: c.file_name,
          is_js: c.is_js,
        })),
      deletedBuiltInCommands: [...cmdSnap.deletedBuiltInCommands].sort(),
      deletedCustomCommands: [...cmdSnap.deletedCustomCommands].sort((a, b) => a.name.localeCompare(b.name)),
      deletedCategories: [...cmdSnap.deletedCategories].sort((a, b) => a.name.localeCompare(b.name)),
      customCategories: [...cmdSnap.customCategories]
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((cat) => ({ name: cat.name, description: cat.description })),
      autoJoins: [...autoJoins]
        .sort((a, b) => a.original_link.localeCompare(b.original_link))
        .map((j) => ({
          type: j.type,
          original_link: j.original_link,
          invite_code: j.invite_code,
          title: j.title,
          enabled: j.enabled,
        })),
    };

    const hash = crypto
      .createHash('sha256')
      .update(JSON.stringify(canonical), 'utf8')
      .digest('hex')
      .slice(0, 16);
    this.clusterConfigSyncHashCache = hash;
    return hash;
  }

  public getClusterSyncSnapshot(primaryUrl?: string): ClusterSyncSnapshot {
    const rawSettings = this.getSettings();
    const botSettings = filterSyncableClusterSettings(rawSettings);
    const commandSnapshot = this.getCommandPersistenceSnapshot();
    const autoJoins = this.getAutoJoinPersistenceSnapshot();
    const tenantSnapshot = compactTenantSnapshotForClusterSync(
      this.getSetting('multi_tenant_platform_snapshot_v1')
    );
    const peerList: string[] = [];
    const seen = new Set<string>();
    const addPeer = (raw?: string | null) => {
      const clean = String(raw || '').trim().replace(/\/+$/, '');
      if (!clean) return;
      const normalized = /^https?:\/\//i.test(clean) ? clean : `https://${clean}`;
      const lower = normalized.toLowerCase();
      if (!seen.has(lower)) {
        seen.add(lower);
        peerList.push(normalized);
      }
    };
    addPeer(primaryUrl || rawSettings.render_url);
    for (const part of String(rawSettings.cluster_worker_urls || '').split(/[\r\n,;]+/)) {
      addPeer(part);
    }
    return {
      version: 1,
      updatedAt: Date.now(),
      syncHash: this.getClusterConfigSyncHash(),
      ...(primaryUrl ? { primaryUrl } : {}),
      ...(peerList.length > 0 ? { clusterPeers: peerList } : {}),
      botSettings,
      commandSnapshot,
      autoJoins,
      ...(tenantSnapshot ? { tenantSnapshot } : {}),
    };
  }

  public getClusterSyncResponseJson(primaryUrl?: string): { syncHash: string; responseJson: string } {
    const syncHash = this.getClusterConfigSyncHash();
    const cacheKey = `${primaryUrl || ''}:${syncHash}`;
    if (
      this.clusterSyncSnapshotJsonCache &&
      this.clusterSyncSnapshotJsonCache.key === cacheKey &&
      this.clusterSyncSnapshotJsonCache.syncHash === syncHash
    ) {
      return {
        syncHash,
        responseJson: this.clusterSyncSnapshotJsonCache.responseJson,
      };
    }
    const snapshot = this.getClusterSyncSnapshot(primaryUrl);
    const responseJson = JSON.stringify({
      success: true,
      upToDate: false,
      data: snapshot,
    });
    this.clusterSyncSnapshotJsonCache = {
      key: cacheKey,
      syncHash: snapshot.syncHash,
      responseJson,
    };
    return {
      syncHash: snapshot.syncHash,
      responseJson,
    };
  }

  public applyClusterSyncSnapshot(
    payload: Partial<ClusterSyncSnapshot>,
    options?: {
      selfOrigin?: string | null;
      allowPrimaryUrlSave?: boolean;
    }
  ): {
    restoredSettings: number;
    restoredCommands: number;
    restoredAutoJoins: number;
    syncHash: string;
  } {
    let restoredSettings = 0;
    let restoredCommands = 0;
    let restoredAutoJoins = 0;

    if (payload.botSettings && typeof payload.botSettings === 'object') {
      const safeSettings = filterSyncableClusterSettings(payload.botSettings);
      restoredSettings = this.restoreSettingsSnapshot(safeSettings, {
        allowUntimestampedOverwrite: true,
      });
    }

    if (typeof payload.tenantSnapshot === 'string' && payload.tenantSnapshot.trim().length > 2) {
      restoredSettings += this.restoreSettingsSnapshot(
        { multi_tenant_platform_snapshot_v1: payload.tenantSnapshot },
        { allowUntimestampedOverwrite: true }
      );
    }

    if (payload.commandSnapshot && typeof payload.commandSnapshot === 'object') {
      this.restoreCommandPersistenceSnapshot(payload.commandSnapshot, {
        replaceCustomCommands: true,
        replaceDeletedBuiltIns: true,
      });
      restoredCommands = Array.isArray(payload.commandSnapshot.customCommands)
        ? payload.commandSnapshot.customCommands.length
        : 0;
    }

    if (Array.isArray(payload.autoJoins)) {
      restoredAutoJoins = this.restoreAutoJoinPersistenceSnapshot(payload.autoJoins);
    }

    if (payload.primaryUrl && typeof payload.primaryUrl === 'string' && payload.primaryUrl.trim()) {
      const cleanPrimary = payload.primaryUrl.trim().replace(/\/+$/, '');
      const currentSettings = this.getSettings();
      const rawSelfUrl = String(currentSettings.render_url || '').trim().replace(/\/+$/, '');
      const renderTs = this.getSettingTimestamps().render_url || 0;
      const isFallbackDefaultSelf =
        rawSelfUrl.toLowerCase() === 'https://aligillani-mdbot-50e58574e195.herokuapp.com' &&
        renderTs <= 1 &&
        !process.env.HEROKU_APP_NAME?.trim() &&
        !process.env.APP_URL?.trim();
      const effectiveSelf = String(
        options?.selfOrigin || (isFallbackDefaultSelf ? '' : rawSelfUrl)
      )
        .trim()
        .replace(/\/+$/, '');
      const hasOwnConfiguredWorkers = Boolean(String(currentSettings.cluster_worker_urls || '').trim());
      if (
        !hasOwnConfiguredWorkers &&
        (options?.allowPrimaryUrlSave ||
          !effectiveSelf ||
          cleanPrimary.toLowerCase() !== effectiveSelf.toLowerCase())
      ) {
        this.updateSetting('primary_server_url', cleanPrimary);
        this.updateSetting('is_cluster_worker', 'true');
      }
    }
    this.updateSetting('last_cluster_sync_at', String(Date.now()), { skipTimestamp: true });

    return {
      restoredSettings,
      restoredCommands,
      restoredAutoJoins,
      syncHash: this.getClusterConfigSyncHash(),
    };
  }

  // --- Audit Logs ---
  public logAudit(action: string, details: string, ip: string = '127.0.0.1'): void {
    const stmt = this.db.prepare(`
      INSERT INTO audit_logs (action, details, ip, timestamp)
      VALUES (?, ?, ?, ?)
    `);
    stmt.run(action, details, ip, Date.now());
  }

  public getAuditLogs(limit: number = 50): AuditLogRecord[] {
    const stmt = this.db.prepare('SELECT * FROM audit_logs ORDER BY timestamp DESC LIMIT ?');
    return stmt.all(limit) as unknown as AuditLogRecord[];
  }

  // --- Restart Events ---
  public logRestartEvent(reason: string, status: string): void {
    const stmt = this.db.prepare(`
      INSERT INTO restart_events (reason, status, timestamp)
      VALUES (?, ?, ?)
    `);
    stmt.run(reason, status, Date.now());
  }

  public getRestartHistory(limit: number = 20): RestartEventRecord[] {
    const stmt = this.db.prepare('SELECT * FROM restart_events ORDER BY timestamp DESC LIMIT ?');
    return stmt.all(limit) as unknown as RestartEventRecord[];
  }

  // --- Admin Sessions ---
  public createSession(token: string, expiresAt: number, ip: string = ''): void {
    const stmt = this.db.prepare(`
      INSERT INTO admin_sessions (token, created_at, expires_at, ip)
      VALUES (?, ?, ?, ?)
    `);
    stmt.run(token, Date.now(), expiresAt, ip);
  }

  public getSession(token: string): AdminSessionRecord | null {
    const stmt = this.db.prepare('SELECT * FROM admin_sessions WHERE token = ? LIMIT 1');
    const session = stmt.get(token) as unknown as AdminSessionRecord | undefined;
    if (!session) return null;

    if (session.expires_at < Date.now()) {
      this.deleteSession(token);
      return null;
    }
    return session;
  }

  public deleteSession(token: string): void {
    this.db.prepare('DELETE FROM admin_sessions WHERE token = ?').run(token);
  }

  public cleanExpiredSessions(): void {
    this.db.prepare('DELETE FROM admin_sessions WHERE expires_at < ?').run(Date.now());
  }

  // --- Bot Settings ---
  public getSetting(key: string): string | undefined {
    const cleanKey = String(key || '').trim();
    if (!cleanKey) return undefined;
    if (this.settingsCache && Object.prototype.hasOwnProperty.call(this.settingsCache, cleanKey)) {
      return this.settingsCache[cleanKey];
    }
    const row = this.db
      .prepare('SELECT value FROM bot_settings WHERE key = ? LIMIT 1')
      .get(cleanKey) as { value?: string } | undefined;
    return typeof row?.value === 'string' ? row.value : undefined;
  }

  public getLargestSettingsSummary(limit = 3): Array<{ key: string; bytes: number }> {
    try {
      const safeLimit = Math.max(1, Math.min(20, Math.floor(limit)));
      const rows = this.db
        .prepare('SELECT key, LENGTH(value) AS bytes FROM bot_settings ORDER BY bytes DESC LIMIT ?')
        .all(safeLimit) as unknown as Array<{ key: string; bytes: number }>;
      return rows.map((r) => ({
        key: String(r.key || ''),
        bytes: Number(r.bytes || 0),
      }));
    } catch {
      return [];
    }
  }

  public getSettings(options?: { includeLargeBlobs?: boolean }): Record<string, string> {
    const includeLargeBlobs = Boolean(options?.includeLargeBlobs);
    if (!includeLargeBlobs && this.settingsCache) {
      return { ...this.settingsCache };
    }
    const rows = includeLargeBlobs
      ? (this.db.prepare('SELECT key, value FROM bot_settings').all() as unknown as { key: string; value: string }[])
      : (this.db
          .prepare('SELECT key, value FROM bot_settings WHERE LENGTH(value) <= ?')
          .all(LARGE_SETTING_CACHE_LIMIT_BYTES) as unknown as { key: string; value: string }[]);
    const map: Record<string, string> = {};
    for (const r of rows) {
      map[r.key] = r.value;
    }
    if (
      !map.menu_image_url ||
      map.menu_image_url.includes('images.unsplash.com') ||
      map.menu_image_url.includes('media-generation-i-have-provided-you-with-two-p') ||
      map.menu_image_url.includes('WhatsApp_Image_2026-11-27_at_10.02.08_AM')
    ) {
      map.menu_image_url = '/assets/aistudio/file_00000000de588208b20749b6aeb2ed64_7f8debe1.png';
    }
    if (!map.menu_image_enabled) {
      map.menu_image_enabled = 'true';
    }
    if (
      !map.render_url ||
      map.render_url.includes('alixmd-mo4x.onrender.com') ||
      map.render_url.includes('my-live-instance.onrender.com') ||
      map.render_url.includes('ali-md-bot.onrender.com') ||
      map.render_url.includes('alixmd-7de8.onrender.com')
    ) {
      map.render_url = (
        process.env.APP_URL ||
        (process.env.HEROKU_APP_NAME ? `https://${process.env.HEROKU_APP_NAME}.herokuapp.com` : 'https://aligillani-mdbot-50e58574e195.herokuapp.com')
      ).trim();
    }
    if (!map.keep_alive_enabled) {
      map.keep_alive_enabled = 'true';
    }
    if (!map.keep_alive_interval_minutes) {
      map.keep_alive_interval_minutes = '4';
    }
    if (!map.custom_pairing_code_enabled) {
      map.custom_pairing_code_enabled = 'false';
    }
    if (!map.custom_pairing_code) {
      map.custom_pairing_code = 'AL1XMD24';
    } else {
      map.custom_pairing_code = sanitizePairingCode(map.custom_pairing_code);
    }
    if (!map.auto_join_on_connect_enabled) {
      map.auto_join_on_connect_enabled = 'true';
    }
    if (!map.menu_forward_channel_enabled) {
      map.menu_forward_channel_enabled = 'true';
    }
    if (
      !map.menu_forward_channel_link ||
      map.menu_forward_channel_link.includes('120363403978278535') ||
      map.menu_forward_channel_link.includes('0029VaoRxGmJpe8lgCqT1T2h')
    ) {
      map.menu_forward_channel_link = 'https://whatsapp.com/channel/0029Vb78kB48kyyJDcRGII1m';
    }
    if (!map.menu_forward_channel_jid || map.menu_forward_channel_jid === '120363403978278535@newsletter') {
      map.menu_forward_channel_jid = '';
    }
    if (!map.menu_forward_channel_name) {
      map.menu_forward_channel_name = 'Official WhatsApp Channel';
    }
    if (!map.bot_mode || (map.bot_mode !== 'public' && map.bot_mode !== 'private')) {
      map.bot_mode = 'public';
    }
    if (!includeLargeBlobs) {
      this.settingsCache = map;
      return { ...this.settingsCache };
    }
    return map;
  }

  public getSettingTimestamps(): Record<string, number> {
    if (this.settingTimestampsCache) {
      return { ...this.settingTimestampsCache };
    }
    try {
      const row = this.db
        .prepare("SELECT value FROM bot_settings WHERE key = 'bot_settings_timestamps_v1'")
        .get() as { value?: string } | undefined;
      if (row?.value) {
        const parsed = JSON.parse(row.value);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          const clean: Record<string, number> = {};
          for (const [k, v] of Object.entries(parsed)) {
            if (typeof v === 'number' && Number.isFinite(v) && v > 0) {
              clean[k] = v;
            }
          }
          this.settingTimestampsCache = clean;
          return { ...clean };
        }
      }
    } catch {}
    this.settingTimestampsCache = {};
    return {};
  }

  public updateSetting(
    key: string,
    value: string,
    options?: { timestamp?: number; skipTimestamp?: boolean }
  ): void {
    this.db.prepare('INSERT OR REPLACE INTO bot_settings (key, value) VALUES (?, ?)').run(key, value);
    if (this.settingsCache) {
      if (typeof value === 'string' && value.length <= LARGE_SETTING_CACHE_LIMIT_BYTES) {
        this.settingsCache[key] = value;
      } else {
        delete this.settingsCache[key];
      }
    }
    this.clusterConfigSyncHashCache = null;
    this.clusterSyncSnapshotJsonCache = null;
    if (key === 'multi_tenant_platform_snapshot_v1') {
      this.compactedTenantSnapshotCache = null;
    }
    if (key.startsWith('session_prefs_')) {
      this.sessionPrefsCache.delete(key);
    }
    if (!options?.skipTimestamp && key && key !== 'bot_settings_timestamps_v1') {
      const tsMap = this.getSettingTimestamps();
      tsMap[key] = typeof options?.timestamp === 'number' && Number.isFinite(options.timestamp)
        ? options.timestamp
        : Date.now();
      const serializedTs = JSON.stringify(tsMap);
      this.settingTimestampsCache = tsMap;
      this.db
        .prepare('INSERT OR REPLACE INTO bot_settings (key, value) VALUES (?, ?)')
        .run('bot_settings_timestamps_v1', serializedTs);
      if (this.settingsCache) {
        if (serializedTs.length <= LARGE_SETTING_CACHE_LIMIT_BYTES) {
          this.settingsCache['bot_settings_timestamps_v1'] = serializedTs;
        } else {
          delete this.settingsCache['bot_settings_timestamps_v1'];
        }
      }
    } else if (key === 'bot_settings_timestamps_v1') {
      this.settingTimestampsCache = null;
    }
  }

  private parseSettingTimestampsJson(raw: string | undefined | null): Record<string, number> {
    if (!raw || typeof raw !== 'string') return {};
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const out: Record<string, number> = {};
        for (const [k, v] of Object.entries(parsed)) {
          if (typeof v === 'number' && Number.isFinite(v) && v > 0) {
            out[k] = v;
          }
        }
        return out;
      }
    } catch {}
    return {};
  }

  private isFactoryDefaultSessionPrefsJson(rawJson: string | undefined | null): boolean {
    if (!rawJson || typeof rawJson !== 'string') return true;
    try {
      const normalized = normalizeSessionFeaturePrefs(JSON.parse(rawJson));
      const factory = normalizeSessionFeaturePrefs(null);
      return JSON.stringify(normalized) === JSON.stringify(factory);
    } catch {
      return false;
    }
  }

  private mergeGroupModerationStoreJson(
    localJson: string | undefined | null,
    incomingJson: string
  ): string {
    try {
      const incoming = JSON.parse(incomingJson);
      if (!incoming || typeof incoming !== 'object') return localJson || incomingJson;
      if (!localJson) return JSON.stringify(incoming);
      const local = JSON.parse(localJson);
      if (!local || typeof local !== 'object') return JSON.stringify(incoming);

      const countGroupNonDefault = (entry: any): number => {
        if (!entry || typeof entry !== 'object') return 0;
        let c = 0;
        for (const [k, v] of Object.entries(entry)) {
          if (k === '_updatedAt') continue;
          if (k.endsWith('Action') && v === 'delete') continue;
          if (v === true || (typeof v === 'string' && v.trim() !== '') || (Array.isArray(v) && v.length > 0)) {
            c++;
          }
        }
        return c;
      };

      const mergeDictByUpdatedAt = (curObj: any, incObj: any) => {
        const out: Record<string, any> = { ...(curObj && typeof curObj === 'object' ? curObj : {}) };
        if (incObj && typeof incObj === 'object') {
          for (const [k, incVal] of Object.entries(incObj)) {
            if (!incVal || typeof incVal !== 'object') continue;
            const curVal = out[k];
            if (!curVal || typeof curVal !== 'object') {
              out[k] = incVal;
              continue;
            }
            const curTs = Number((curVal as any)._updatedAt || 0);
            const incTs = Number((incVal as any)._updatedAt || 0);
            if (incTs > curTs) {
              out[k] = { ...curVal, ...incVal };
            } else if (curTs > incTs) {
              out[k] = { ...incVal, ...curVal };
            } else if (countGroupNonDefault(incVal) > countGroupNonDefault(curVal)) {
              out[k] = { ...curVal, ...incVal };
            } else {
              out[k] = { ...incVal, ...curVal };
            }
          }
        }
        return out;
      };

      const mergedWarnings: Record<string, any> = {
        ...(local.warnings && typeof local.warnings === 'object' ? local.warnings : {}),
      };
      if (incoming.warnings && typeof incoming.warnings === 'object') {
        for (const [k, v] of Object.entries(incoming.warnings)) {
          const cur = mergedWarnings[k];
          if (!cur || Number((v as any)?.count || 0) > Number(cur?.count || 0)) {
            mergedWarnings[k] = v;
          }
        }
      }

      const incGlobalTs = Number(incoming.updatedAt || 0);
      const curGlobalTs = Number(local.updatedAt || 0);
      const mergedGlobal =
        incGlobalTs > curGlobalTs
          ? { ...(local.global || {}), ...(incoming.global || {}) }
          : { ...(incoming.global || {}), ...(local.global || {}) };

      const merged = {
        groups: mergeDictByUpdatedAt(local.groups, incoming.groups),
        chats: mergeDictByUpdatedAt(local.chats, incoming.chats),
        warnings: mergedWarnings,
        global: mergedGlobal,
        sudo: Array.from(
          new Set([
            ...(Array.isArray(incoming.sudo) ? incoming.sudo : []),
            ...(Array.isArray(local.sudo) ? local.sudo : []),
          ])
        ),
        updatedAt: Math.max(curGlobalTs, incGlobalTs),
      };
      return JSON.stringify(merged);
    } catch {
      return incomingJson || localJson || '';
    }
  }

  private mergeGroupTimeSchedulesJson(
    localJson: string | undefined | null,
    incomingJson: string
  ): string {
    try {
      const incoming = JSON.parse(incomingJson);
      if (!incoming || typeof incoming !== 'object') return localJson || incomingJson;
      if (!localJson) return JSON.stringify(incoming);
      const local = JSON.parse(localJson);
      if (!local || typeof local !== 'object') return JSON.stringify(incoming);
      const out: Record<string, any> = { ...local };
      for (const [k, incVal] of Object.entries(incoming)) {
        if (!incVal || typeof incVal !== 'object') continue;
        const curVal = out[k];
        if (!curVal || Number((incVal as any).updatedAt || 0) >= Number((curVal as any).updatedAt || 0)) {
          out[k] = incVal;
        }
      }
      return JSON.stringify(out);
    } catch {
      return incomingJson || localJson || '';
    }
  }

  /**
   * Restores all bot_settings keys from a Cloud Vault snapshot atomically so user-configured
   * settings (bot name, prefix, owner name, forward channel, menu image, keep-alive, modes,
   * group moderation rules, and per-session prefs) survive ephemeral container wipes/redeploys without resetting.
   */
  public restoreSettingsSnapshot(
    settings: Record<string, string>,
    options: {
      uploadsDir?: string;
      settingTimestamps?: Record<string, number>;
      allowUntimestampedOverwrite?: boolean;
    } = {}
  ): number {
    if (!settings || typeof settings !== 'object') return 0;
    const selectOneStmt = this.db.prepare('SELECT value FROM bot_settings WHERE key = ? LIMIT 1');
    const getLocalRawValue = (settingKey: string): string | undefined => {
      const row = selectOneStmt.get(settingKey) as { value?: string } | undefined;
      return typeof row?.value === 'string' ? row.value : undefined;
    };

    const localTs = this.parseSettingTimestampsJson(getLocalRawValue('bot_settings_timestamps_v1'));
    const incomingTs = {
      ...this.parseSettingTimestampsJson(settings['bot_settings_timestamps_v1']),
      ...(options.settingTimestamps || {}),
    };
    const mergedTs: Record<string, number> = { ...localTs };

    const upsertStmt = this.db.prepare('INSERT OR REPLACE INTO bot_settings (key, value) VALUES (?, ?)');
    let applied = 0;
    let mergedTenantSnapshotForCallback: string | null = null;

    this.db.exec('BEGIN IMMEDIATE');
    try {
      for (const [k, v] of Object.entries(settings)) {
        if (!k || typeof v !== 'string' || k === 'bot_settings_timestamps_v1') continue;
        const kLocalTs = Number(localTs[k] || 0);
        const kIncTs = Number(incomingTs[k] || 0);

        const localVal = getLocalRawValue(k);

        if (k === 'multi_tenant_platform_snapshot_v1') {
          if (localVal && localVal === v) {
            if (hasTenantRecordsInSnapshot(localVal)) {
              mergedTenantSnapshotForCallback = localVal;
            }
            continue;
          }
          const mergedTenantJson = mergeTenantPlatformSnapshotJson(localVal, v, {
            allowDeletion: false,
          });
          if (mergedTenantJson && mergedTenantJson !== localVal) {
            upsertStmt.run(k, mergedTenantJson);
            this.compactedTenantSnapshotCache = null;
            if (hasTenantRecordsInSnapshot(mergedTenantJson) && Math.max(kLocalTs, kIncTs) > 0) {
              mergedTs[k] = Math.max(kLocalTs, kIncTs);
            }
            mergedTenantSnapshotForCallback = mergedTenantJson;
            applied++;
          } else if (hasTenantRecordsInSnapshot(mergedTenantJson)) {
            // Even when bot_settings string matched, still notify callback to ensure SQLite creator tables are hydrated
            mergedTenantSnapshotForCallback = mergedTenantJson;
          }
          continue;
        }

        if (k === 'group_moderation_store_json') {
          const mergedGroupJson = this.mergeGroupModerationStoreJson(localVal, v);
          if (mergedGroupJson !== localVal) {
            upsertStmt.run(k, mergedGroupJson);
            mergedTs[k] = Math.max(kLocalTs, kIncTs);
            applied++;
          }
          continue;
        }

        if (k === 'group_time_schedules_v1') {
          const mergedSchedJson = this.mergeGroupTimeSchedulesJson(localVal, v);
          if (mergedSchedJson !== localVal) {
            upsertStmt.run(k, mergedSchedJson);
            mergedTs[k] = Math.max(kLocalTs, kIncTs);
            applied++;
          }
          continue;
        }

        if (k.startsWith('session_prefs_')) {
          const hasLocal = Boolean(localVal);
          const localIsFactory = this.isFactoryDefaultSessionPrefsJson(localVal);
          const incomingIsFactory = this.isFactoryDefaultSessionPrefsJson(v);
          const shouldTakeIncoming =
            !hasLocal ||
            kIncTs > kLocalTs ||
            (kLocalTs <= 1 && !incomingIsFactory) ||
            (localIsFactory && !incomingIsFactory && kLocalTs === 0);
          if (!shouldTakeIncoming) continue;
          upsertStmt.run(k, v);
          if (kIncTs > 0) mergedTs[k] = kIncTs;
          applied++;
          continue;
        }

        if (k.startsWith('bot_mode_session_')) {
          const hasLocal = Boolean(localVal);
          const shouldTakeIncoming =
            !hasLocal ||
            kIncTs > kLocalTs ||
            (kLocalTs <= 1 && v !== localVal) ||
            (kLocalTs === 0 && localVal === 'public' && v === 'private');
          if (!shouldTakeIncoming) continue;
          upsertStmt.run(k, v);
          if (kIncTs > 0) mergedTs[k] = kIncTs;
          applied++;
          continue;
        }

        if (k === 'cluster_worker_urls') {
          const localHasWorkers = Boolean(String(localVal || '').trim());
          const incomingEmpty = !String(v || '').trim();
          // Never wipe configured cluster worker servers unless a strictly newer timestamped update cleared them
          if (localHasWorkers && incomingEmpty && !(kIncTs > kLocalTs && kLocalTs > 0)) {
            continue;
          }
        }

        // Standard settings: preserve genuinely newer local mutations AND never let untimestamped/empty snapshots clobber saved values
        if (kLocalTs > 0 && kIncTs > 0 && kLocalTs > kIncTs) {
          continue;
        }
        if (kIncTs === 0 && !options.allowUntimestampedOverwrite) {
          if (kLocalTs > 1) {
            continue;
          }
          if (localVal && localVal.trim() !== '' && v.trim() === '') {
            continue;
          }
        }
        upsertStmt.run(k, v);
        if (kIncTs > 0) mergedTs[k] = Math.max(kLocalTs, kIncTs);
        applied++;
      }
      if (Object.keys(mergedTs).length > 0) {
        upsertStmt.run('bot_settings_timestamps_v1', JSON.stringify(mergedTs));
      }
      this.db.exec('COMMIT');
    } catch (err) {
      try {
        this.db.exec('ROLLBACK');
      } catch {}
      throw err;
    }

    // Invalidate in-memory caches so every subsequent getSettings() call reflects restored values immediately
    this.settingsCache = null;
    this.settingTimestampsCache = null;
    this.sessionPrefsCache.clear();
    this.clusterConfigSyncHashCache = null;
    this.clusterSyncSnapshotJsonCache = null;
    this.compactedTenantSnapshotCache = null;

    // If a custom menu image was uploaded to /uploads/... and persisted as menu_image_data_uri,
    // recreate the file on disk so both WhatsApp menu commands and Admin Panel previews work after redeploy
    try {
      const menuUrl = String(settings.menu_image_url || '').trim();
      const dataUri = String(settings.menu_image_data_uri || '').trim();
      if (menuUrl.startsWith('/uploads/') && dataUri.includes(';base64,')) {
        const safeFileName = path.basename(menuUrl);
        if (safeFileName && !safeFileName.includes('..')) {
          const uploadsDir = options.uploadsDir || path.resolve(process.cwd(), 'data', 'uploads');
          const targetFile = path.join(uploadsDir, safeFileName);
          if (!fs.existsSync(targetFile)) {
            fs.mkdirSync(uploadsDir, { recursive: true });
            const base64Part = dataUri.split(';base64,')[1] || '';
            const buf = Buffer.from(base64Part, 'base64');
            if (buf.length >= 50) {
              fs.writeFileSync(targetFile, buf);
            }
          }
        }
      }
    } catch {
      // Non-fatal: resolveImageBuffer still falls back to menu_image_data_uri directly
    }

    if (mergedTenantSnapshotForCallback && this.onTenantSnapshotRestored) {
      try {
        this.onTenantSnapshotRestored(mergedTenantSnapshotForCallback);
      } catch {}
    }

    return applied;
  }

  private compactTenantSnapshotForVault(rawJson: string, maxBytes = 384 * 1024): string {
    if (!rawJson || rawJson.length <= maxBytes) return rawJson;
    try {
      const parsed = JSON.parse(rawJson);
      if (!parsed || typeof parsed !== 'object') return rawJson;
      let compacted = false;

      // Pass 1: Strip oversized web wallpapers / background images FIRST while keeping tenant DPs intact
      if (Array.isArray(parsed.configs)) {
        for (const cfg of parsed.configs) {
          if (!cfg || typeof cfg !== 'object') continue;
          if (
            typeof cfg.background_image_url === 'string' &&
            cfg.background_image_url.startsWith('data:') &&
            cfg.background_image_url.length > 4096
          ) {
            cfg.background_image_url = '';
            compacted = true;
          }
        }
      }
      if (Array.isArray(parsed.pages)) {
        for (const page of parsed.pages) {
          if (!page || typeof page !== 'object') continue;
          if (
            typeof page.wallpaper_url === 'string' &&
            page.wallpaper_url.startsWith('data:') &&
            page.wallpaper_url.length > 4096
          ) {
            page.wallpaper_url = '';
            compacted = true;
          }
        }
      }

      if (compacted) {
        parsed.compactedMedia = true;
      }
      let outJson = JSON.stringify(parsed);
      if (outJson.length <= maxBytes) {
        return outJson;
      }

      // Pass 2: Only if still above budget, replace oversized base64 logo_url with a `tenant-logo://<userId>`
      // pointer (NEVER blank `''`!) so Workers & restarts still know this creator has a custom DP!
      for (const logoThreshold of [32 * 1024, 4096]) {
        if (Array.isArray(parsed.configs)) {
          for (const cfg of parsed.configs) {
            if (!cfg || typeof cfg !== 'object') continue;
            if (
              typeof cfg.logo_url === 'string' &&
              cfg.logo_url.startsWith('data:') &&
              cfg.logo_url.length > logoThreshold
            ) {
              cfg.logo_url = cfg.user_id ? `tenant-logo://${cfg.user_id}` : '';
              compacted = true;
            }
          }
        }
        if (Array.isArray(parsed.pages)) {
          for (const page of parsed.pages) {
            if (!page || typeof page !== 'object') continue;
            if (
              typeof page.logo_url === 'string' &&
              page.logo_url.startsWith('data:') &&
              page.logo_url.length > logoThreshold
            ) {
              page.logo_url = page.user_id ? `tenant-logo://${page.user_id}` : '';
              compacted = true;
            }
          }
        }
        if (compacted) {
          parsed.compactedMedia = true;
        }
        outJson = JSON.stringify(parsed);
        if (outJson.length <= maxBytes) {
          return outJson;
        }
      }
      return outJson;
    } catch {
      return rawJson;
    }
  }

  public getSettingsSnapshotForSettingsVault(allowLargePayload = false): Record<string, string> {
    const all = this.getSettings();
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(all)) {
      if (typeof v !== 'string') continue;
      if (k === 'menu_image_data_uri' && !allowLargePayload && v.length > 32 * 1024) continue;
      if (k === 'multi_tenant_platform_snapshot_v1' || k === 'last_cluster_sync_at') continue;
      out[k] = v;
    }
    const menuImgUri = this.getSetting('menu_image_data_uri');
    if (typeof menuImgUri === 'string' && menuImgUri.length > 0) {
      if (allowLargePayload || menuImgUri.length <= 32 * 1024) {
        out.menu_image_data_uri = menuImgUri;
      }
    }
    const maxTenantVaultBytes = allowLargePayload ? 3 * 1024 * 1024 : 384 * 1024;
    if (
      this.compactedTenantSnapshotCache &&
      this.compactedTenantSnapshotCache.allowLargePayload === allowLargePayload &&
      this.compactedTenantSnapshotCache.maxBytes === maxTenantVaultBytes
    ) {
      if (this.compactedTenantSnapshotCache.compacted) {
        out.multi_tenant_platform_snapshot_v1 = this.compactedTenantSnapshotCache.compacted;
      }
      return out;
    }
    const tenantSnap = this.getSetting('multi_tenant_platform_snapshot_v1');
    if (typeof tenantSnap === 'string' && tenantSnap.length > 0) {
      const compacted = this.compactTenantSnapshotForVault(tenantSnap, maxTenantVaultBytes);
      out.multi_tenant_platform_snapshot_v1 = compacted;
      if (!allowLargePayload || compacted.length <= 256 * 1024) {
        this.compactedTenantSnapshotCache = {
          allowLargePayload,
          maxBytes: maxTenantVaultBytes,
          compacted,
        };
      }
    } else {
      this.compactedTenantSnapshotCache = {
        allowLargePayload,
        maxBytes: maxTenantVaultBytes,
        compacted: '',
      };
    }
    return out;
  }

  public exportUserAndGroupSettingsSnapshot(): Record<string, string> {
    const all = this.getSettings();
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(all)) {
      if (typeof v !== 'string') continue;
      if (
        k.startsWith('session_prefs_') ||
        k.startsWith('bot_mode_session_') ||
        k === 'group_moderation_store_json' ||
        k === 'group_time_schedules_v1' ||
        k === 'bot_settings_timestamps_v1' ||
        k === 'bot_mode'
      ) {
        out[k] = v;
      }
    }
    return out;
  }

  public getSessionBotMode(sessionPhone?: string | null, isPrimary: boolean = false): 'public' | 'private' {
    const settings = this.getSettings();
    const cleanPhone = String(sessionPhone || '')
      .split('@')[0]
      .split(':')[0]
      .replace(/\D/g, '');
    if (cleanPhone) {
      const sessionVal = settings[`bot_mode_session_${cleanPhone}`];
      if (sessionVal === 'private' || sessionVal === 'public') {
        return sessionVal;
      }
      // Secondary sessions default independently to 'public' if not explicitly toggled
      if (!isPrimary) {
        return 'public';
      }
    }
    return settings.bot_mode === 'private' ? 'private' : 'public';
  }

  public setSessionBotMode(
    sessionPhone: string | null | undefined,
    mode: 'public' | 'private',
    syncGlobal: boolean = false,
    options?: { timestamp?: number; skipTimestamp?: boolean }
  ): 'public' | 'private' {
    const normalized: 'public' | 'private' = mode === 'private' ? 'private' : 'public';
    const cleanPhone = String(sessionPhone || '')
      .split('@')[0]
      .split(':')[0]
      .replace(/\D/g, '');
    if (cleanPhone) {
      this.updateSetting(`bot_mode_session_${cleanPhone}`, normalized, options);
    }
    if (syncGlobal || !cleanPhone) {
      this.updateSetting('bot_mode', normalized, options);
    }
    return normalized;
  }

  public getSessionFeaturePrefs(sessionPhone?: string | null): SessionFeaturePrefs {
    const cleanPhone = String(sessionPhone || '')
      .split('@')[0]
      .split(':')[0]
      .replace(/\D/g, '');
    const key = cleanPhone ? `session_prefs_${cleanPhone}` : 'session_prefs_primary';
    const cached = this.sessionPrefsCache.get(key);
    if (cached) {
      return { ...cached };
    }
    const settings = this.getSettings();
    const rawJson = settings[key];
    let resolved: SessionFeaturePrefs;
    if (rawJson) {
      try {
        resolved = normalizeSessionFeaturePrefs(JSON.parse(rawJson));
      } catch {
        resolved = normalizeSessionFeaturePrefs(null);
      }
    } else {
      resolved = normalizeSessionFeaturePrefs(null);
    }
    this.sessionPrefsCache.set(key, resolved);
    return { ...resolved };
  }

  public updateSessionFeaturePrefs(
    sessionPhone: string | null | undefined,
    patch: Partial<SessionFeaturePrefs>,
    options?: { timestamp?: number; skipTimestamp?: boolean }
  ): SessionFeaturePrefs {
    const current = this.getSessionFeaturePrefs(sessionPhone);
    const merged = normalizeSessionFeaturePrefs({ ...current, ...patch });
    const cleanPhone = String(sessionPhone || '')
      .split('@')[0]
      .split(':')[0]
      .replace(/\D/g, '');
    const key = cleanPhone ? `session_prefs_${cleanPhone}` : 'session_prefs_primary';
    this.updateSetting(key, JSON.stringify(merged), options);
    return merged;
  }

  public getGroupTimeSchedules(): Record<
    string,
    {
      groupId: string;
      sessionPhone: string;
      closeTime?: string;
      openTime?: string;
      lastClosedDate?: string;
      lastOpenedDate?: string;
      timerCloseAt?: number;
      timerOpenAt?: number;
      updatedAt: number;
    }
  > {
    const raw = this.getSettings()['group_time_schedules_v1'];
    if (!raw) return {};
    try {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  }

  public updateGroupTimeSchedule(
    groupId: string,
    patch: {
      sessionPhone?: string;
      closeTime?: string | null;
      openTime?: string | null;
      lastClosedDate?: string;
      lastOpenedDate?: string;
      timerCloseAt?: number | null;
      timerOpenAt?: number | null;
    }
  ) {
    const all = this.getGroupTimeSchedules();
    const actualGroupId = groupId.includes('::') ? groupId.split('::').slice(1).join('::') : groupId;
    const prev = all[groupId] || {
      groupId: actualGroupId,
      sessionPhone: patch.sessionPhone || 'primary',
      updatedAt: Date.now(),
    };
    const next = {
      ...prev,
      groupId: actualGroupId,
      sessionPhone: patch.sessionPhone ?? prev.sessionPhone,
      closeTime: patch.closeTime === null ? undefined : (patch.closeTime ?? prev.closeTime),
      openTime: patch.openTime === null ? undefined : (patch.openTime ?? prev.openTime),
      lastClosedDate: patch.lastClosedDate ?? prev.lastClosedDate,
      lastOpenedDate: patch.lastOpenedDate ?? prev.lastOpenedDate,
      timerCloseAt: patch.timerCloseAt === null ? undefined : (patch.timerCloseAt ?? prev.timerCloseAt),
      timerOpenAt: patch.timerOpenAt === null ? undefined : (patch.timerOpenAt ?? prev.timerOpenAt),
      updatedAt: Date.now(),
    };
    if (!next.closeTime && !next.openTime && !next.timerCloseAt && !next.timerOpenAt) {
      delete all[groupId];
    } else {
      all[groupId] = next;
    }
    this.updateSetting('group_time_schedules_v1', JSON.stringify(all));
    return all[groupId] || null;
  }

  public removeGroupTimeSchedule(groupId: string): void {
    const all = this.getGroupTimeSchedules();
    if (all[groupId]) {
      delete all[groupId];
      this.updateSetting('group_time_schedules_v1', JSON.stringify(all));
    }
  }

  // --- Session Backups (Persistent Auth Recovery) ---
  public saveSessionBackup(data: {
    sessionId: string;
    phoneNumber?: string | null;
    userJid?: string | null;
    credsJson: string;
    sessionString?: string | null;
    connectedAt?: number | null;
  }): void {
    const now = Date.now();
    const stmt = this.db.prepare(`
      INSERT OR REPLACE INTO session_backups (
        session_id, phone_number, user_jid, creds_json, session_string,
        connected_at, last_active_at, is_active, created_at, updated_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, 1, COALESCE((SELECT created_at FROM session_backups WHERE session_id = ?), ?), ?)
    `);
    stmt.run(
      data.sessionId,
      data.phoneNumber || null,
      data.userJid || null,
      data.credsJson,
      data.sessionString || null,
      data.connectedAt || now,
      now,
      data.sessionId,
      now,
      now
    );
  }

  public getLatestSessionBackup(): SessionBackupRecord | null {
    try {
      const stmt = this.db.prepare(`
        SELECT * FROM session_backups
        WHERE is_active = 1 AND creds_json IS NOT NULL
        ORDER BY updated_at DESC
        LIMIT 1
      `);
      const row = stmt.get() as unknown as SessionBackupRecord | undefined;
      return row || null;
    } catch {
      return null;
    }
  }

  public getSessionBackup(sessionId: string): SessionBackupRecord | null {
    try {
      const stmt = this.db.prepare('SELECT * FROM session_backups WHERE session_id = ?');
      const row = stmt.get(sessionId) as unknown as SessionBackupRecord | undefined;
      return row || null;
    } catch {
      return null;
    }
  }

  public getAllSessionBackups(): SessionBackupRecord[] {
    try {
      const stmt = this.db.prepare('SELECT * FROM session_backups ORDER BY updated_at DESC');
      return stmt.all() as unknown as SessionBackupRecord[];
    } catch {
      return [];
    }
  }

  public deleteSessionBackup(sessionId: string): void {
    try {
      this.db.prepare('DELETE FROM session_backups WHERE session_id = ? OR phone_number = ?').run(sessionId, sessionId);
      this.db.prepare('DELETE FROM session_auth_files WHERE session_id = ?').run(sessionId);
    } catch {
      // ignore
    }
  }

  public deleteAllSessionBackups(): void {
    try {
      this.db.prepare('DELETE FROM session_backups').run();
      this.db.prepare('DELETE FROM session_auth_files').run();
    } catch {
      // ignore
    }
  }

  // --- Session Auth Files Persistence (Indestructible Keys & Creds) ---
  public saveSessionAuthFile(sessionId: string, fileName: string, fileContent: string): void {
    try {
      const now = Date.now();
      const stmt = this.db.prepare(`
        INSERT OR REPLACE INTO session_auth_files (session_id, file_name, file_content, updated_at)
        VALUES (?, ?, ?, ?)
      `);
      stmt.run(sessionId, fileName, fileContent, now);
    } catch {
      // ignore
    }
  }

  public saveSessionAuthFilesBatch(sessionId: string, files: Record<string, string>): void {
    const entries = Object.entries(files || {});
    if (!sessionId || entries.length === 0) return;
    try {
      const now = Date.now();
      const stmt = this.db.prepare(`
        INSERT OR REPLACE INTO session_auth_files (session_id, file_name, file_content, updated_at)
        VALUES (?, ?, ?, ?)
      `);
      this.db.exec('BEGIN IMMEDIATE');
      try {
        for (const [fileName, fileContent] of entries) {
          if (fileName && typeof fileContent === 'string' && fileContent.length > 0) {
            stmt.run(sessionId, fileName, fileContent, now);
          }
        }
        this.db.exec('COMMIT');
      } catch (err) {
        try {
          this.db.exec('ROLLBACK');
        } catch {}
        throw err;
      }
    } catch {
      // ignore
    }
  }

  public getSessionAuthFiles(sessionId: string): { file_name: string; file_content: string }[] {
    try {
      const stmt = this.db.prepare(`
        SELECT file_name, file_content FROM session_auth_files
        WHERE session_id = ?
      `);
      return stmt.all(sessionId) as unknown as { file_name: string; file_content: string }[];
    } catch {
      return [];
    }
  }

  public getAllSessionAuthFiles(): { session_id: string; file_name: string; file_content: string }[] {
    try {
      const stmt = this.db.prepare('SELECT session_id, file_name, file_content FROM session_auth_files');
      return stmt.all() as unknown as { session_id: string; file_name: string; file_content: string }[];
    } catch {
      return [];
    }
  }

  public deleteSessionAuthFiles(sessionId: string): void {
    try {
      this.db.prepare('DELETE FROM session_auth_files WHERE session_id = ?').run(sessionId);
    } catch {
      // ignore
    }
  }

  // --- Connected Accounts Tracking ---
  public upsertConnectedAccount(data: {
    phoneNumber: string;
    userJid?: string | null;
    displayName?: string | null;
    status?: string;
  }): void {
    const now = Date.now();
    const cleanPhone = data.phoneNumber.replace(/[^0-9]/g, '');
    if (!cleanPhone) return;

    const stmt = this.db.prepare(`
      INSERT INTO connected_accounts (
        phone_number, user_jid, display_name, first_paired_at, last_connected_at, status
      )
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(phone_number) DO UPDATE SET
        user_jid = COALESCE(excluded.user_jid, connected_accounts.user_jid),
        display_name = COALESCE(excluded.display_name, connected_accounts.display_name),
        last_connected_at = excluded.last_connected_at,
        status = excluded.status
    `);
    stmt.run(
      cleanPhone,
      data.userJid || `${cleanPhone}@s.whatsapp.net`,
      data.displayName || null,
      now,
      now,
      data.status || 'active'
    );
  }

  public getConnectedAccounts(): ConnectedAccountRecord[] {
    try {
      const stmt = this.db.prepare('SELECT * FROM connected_accounts ORDER BY last_connected_at DESC');
      return stmt.all() as unknown as ConnectedAccountRecord[];
    } catch {
      return [];
    }
  }

  public removeConnectedAccount(phoneNumber: string): void {
    try {
      const cleanPhone = phoneNumber.replace(/[^0-9]/g, '');
      this.db.prepare('DELETE FROM connected_accounts WHERE phone_number = ?').run(cleanPhone);
    } catch {
      // ignore
    }
  }

  public removeDisconnectedAccounts(): number {
    try {
      const result = this.db
        .prepare("DELETE FROM connected_accounts WHERE LOWER(COALESCE(status, '')) = 'disconnected'")
        .run();
      return Number((result as any)?.changes || 0);
    } catch {
      return 0;
    }
  }

  // --- Auto-Join Channels & Groups Management ---
  public getAutoJoins(): AutoJoinRecord[] {
    if (this.autoJoinsCache) {
      return [...this.autoJoinsCache];
    }
    try {
      const stmt = this.db.prepare('SELECT * FROM bot_auto_joins ORDER BY id ASC');
      const rows = stmt.all() as unknown as AutoJoinRecord[];
      this.autoJoinsCache = rows;
      return [...rows];
    } catch {
      return [];
    }
  }

  public getAutoJoinById(id: number): AutoJoinRecord | null {
    const stmt = this.db.prepare('SELECT * FROM bot_auto_joins WHERE id = ? LIMIT 1');
    return (stmt.get(id) as unknown as AutoJoinRecord) || null;
  }

  public createAutoJoin(data: {
    type: 'channel' | 'group';
    original_link: string;
    invite_code?: string | null;
    resolved_jid?: string | null;
    title?: string | null;
    enabled?: boolean;
  }): AutoJoinRecord {
    const now = Date.now();
    const cleanLink = data.original_link.trim();
    const cleanInvite = data.invite_code ? data.invite_code.trim() : null;
    const cleanJid = data.resolved_jid ? data.resolved_jid.trim().toLowerCase() : null;
    const cleanTitle = data.title ? data.title.trim() : null;
    const enabledVal = data.enabled === false ? 0 : 1;

    // Prevent duplicate entries when the same link, invite code, or JID is added again
    const existingAll = this.getAutoJoins();
    const existing = existingAll.find((row) => {
      if (row.type !== data.type) return false;
      if (cleanLink && String(row.original_link || '').trim().toLowerCase() === cleanLink.toLowerCase()) {
        return true;
      }
      if (
        cleanInvite &&
        row.invite_code &&
        String(row.invite_code).trim().toLowerCase() === cleanInvite.toLowerCase()
      ) {
        return true;
      }
      if (
        cleanJid &&
        row.resolved_jid &&
        String(row.resolved_jid).trim().toLowerCase() === cleanJid
      ) {
        return true;
      }
      return false;
    });

    if (existing) {
      this.db
        .prepare(
          `UPDATE bot_auto_joins
           SET original_link = COALESCE(NULLIF(?, ''), original_link),
               invite_code = COALESCE(NULLIF(?, ''), invite_code),
               resolved_jid = COALESCE(NULLIF(?, ''), resolved_jid),
               title = COALESCE(NULLIF(?, ''), title),
               enabled = ?,
               updated_at = ?
           WHERE id = ?`
        )
        .run(
          cleanLink,
          cleanInvite || '',
          cleanJid || '',
          cleanTitle || '',
          enabledVal,
          now,
          existing.id
        );
      this.clusterConfigSyncHashCache = null;
      this.autoJoinsCache = null;
      return this.getAutoJoinById(existing.id)!;
    }

    const stmt = this.db.prepare(`
      INSERT INTO bot_auto_joins (
        type, original_link, invite_code, resolved_jid, title, enabled, last_status, created_at, updated_at
      )
      VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?)
    `);

    const result = stmt.run(
      data.type,
      cleanLink,
      cleanInvite,
      cleanJid,
      cleanTitle,
      enabledVal,
      now,
      now
    );

    this.clusterConfigSyncHashCache = null;
    this.autoJoinsCache = null;
    const newId = Number(result.lastInsertRowid);
    return this.getAutoJoinById(newId)!;
  }

  public updateAutoJoinJid(id: number, resolvedJid: string, title?: string): void {
    const now = Date.now();
    if (title) {
      this.db.prepare(`
        UPDATE bot_auto_joins
        SET resolved_jid = ?, title = ?, updated_at = ?
        WHERE id = ?
      `).run(resolvedJid, title, now, id);
    } else {
      this.db.prepare(`
        UPDATE bot_auto_joins
        SET resolved_jid = ?, updated_at = ?
        WHERE id = ?
      `).run(resolvedJid, now, id);
    }
    this.clusterConfigSyncHashCache = null;
    this.autoJoinsCache = null;
  }

  public updateAutoJoinInviteCode(id: number, inviteCode: string): void {
    const now = Date.now();
    this.db.prepare(`
      UPDATE bot_auto_joins
      SET invite_code = ?, updated_at = ?
      WHERE id = ?
    `).run(inviteCode, now, id);
    this.clusterConfigSyncHashCache = null;
    this.autoJoinsCache = null;
  }

  public updateAutoJoinStatus(
    id: number,
    status: 'pending' | 'success' | 'failed',
    error?: string | null,
    resolvedJid?: string
  ): void {
    const now = Date.now();
    if (resolvedJid) {
      this.db.prepare(`
        UPDATE bot_auto_joins
        SET last_status = ?, last_error = ?, last_joined_at = (CASE WHEN ? = 'success' THEN ? ELSE last_joined_at END), resolved_jid = ?, updated_at = ?
        WHERE id = ?
      `).run(status, error || null, status, now, resolvedJid, now, id);
    } else {
      this.db.prepare(`
        UPDATE bot_auto_joins
        SET last_status = ?, last_error = ?, last_joined_at = (CASE WHEN ? = 'success' THEN ? ELSE last_joined_at END), updated_at = ?
        WHERE id = ?
      `).run(status, error || null, status, now, now, id);
    }
    this.clusterConfigSyncHashCache = null;
    this.autoJoinsCache = null;
  }

  public toggleAutoJoin(id: number, enabled: boolean): AutoJoinRecord {
    const now = Date.now();
    this.db.prepare('UPDATE bot_auto_joins SET enabled = ?, updated_at = ? WHERE id = ?')
      .run(enabled ? 1 : 0, now, id);
    this.clusterConfigSyncHashCache = null;
    this.autoJoinsCache = null;
    return this.getAutoJoinById(id)!;
  }

  public deleteAutoJoin(id: number): boolean {
    const stmt = this.db.prepare('DELETE FROM bot_auto_joins WHERE id = ?');
    const deleted = Number(stmt.run(id).changes ?? 0) > 0;
    if (deleted) {
      this.clusterConfigSyncHashCache = null;
      this.autoJoinsCache = null;
    }
    return deleted;
  }

  /**
   * Returns a clean portable snapshot of all configured auto-join channels & groups
   * for persistence in the encrypted Cloud Vault across Render redeploys.
   */
  public getAutoJoinPersistenceSnapshot(): Array<{
    type: 'channel' | 'group';
    original_link: string;
    invite_code: string | null;
    resolved_jid: string | null;
    title: string | null;
    enabled: number;
    last_joined_at: number | null;
    last_status: string;
    last_error: string | null;
    created_at: number;
    updated_at: number;
  }> {
    const now = Date.now();
    return this.getAutoJoins().map((row) => ({
      type: row.type === 'group' ? 'group' : 'channel',
      original_link: String(row.original_link || '').trim(),
      invite_code: row.invite_code || null,
      resolved_jid: row.resolved_jid || null,
      title: row.title || null,
      enabled: row.enabled === 0 ? 0 : 1,
      last_joined_at: row.last_joined_at ?? null,
      last_status: row.last_status || 'pending',
      last_error: row.last_error || null,
      created_at: row.created_at || now,
      updated_at: row.updated_at || now,
    }));
  }

  /**
   * Atomically replaces the default-seeded bot_auto_joins table with the saved Cloud Vault list.
   * Respects empty arrays (`[]`) so if the admin deleted all channels, the default does not return.
   */
  public restoreAutoJoinPersistenceSnapshot(
    items: Array<{
      type?: string;
      original_link?: string;
      invite_code?: string | null;
      resolved_jid?: string | null;
      title?: string | null;
      enabled?: number | boolean;
      last_joined_at?: number | null;
      last_status?: string | null;
      last_error?: string | null;
      created_at?: number;
      updated_at?: number;
    }>
  ): number {
    if (!Array.isArray(items)) return 0;
    const now = Date.now();
    const insertStmt = this.db.prepare(`
      INSERT INTO bot_auto_joins (
        type, original_link, invite_code, resolved_jid, title, enabled,
        last_joined_at, last_status, last_error, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    let restored = 0;
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db.exec('DELETE FROM bot_auto_joins');
      for (const item of items) {
        const cleanLink = String(item?.original_link || '').trim();
        if (!cleanLink) continue;
        const type = item?.type === 'group' ? 'group' : 'channel';
        const enabledVal = item?.enabled === 0 || item?.enabled === false ? 0 : 1;
        insertStmt.run(
          type,
          cleanLink,
          item?.invite_code || null,
          item?.resolved_jid || null,
          item?.title || null,
          enabledVal,
          item?.last_joined_at ?? null,
          item?.last_status || 'pending',
          item?.last_error || null,
          item?.created_at || now,
          item?.updated_at || now
        );
        restored++;
      }
      this.db.exec('COMMIT');
      this.clusterConfigSyncHashCache = null;
      this.autoJoinsCache = null;
    } catch (err) {
      try {
        this.db.exec('ROLLBACK');
      } catch {}
      throw err;
    }

    return restored;
  }

  public saveCachedMediaProto(msgId: string, remoteJid: string, protoB64: string): void {
    if (!msgId || !protoB64) return;
    try {
      const now = Date.now();
      this.db.prepare(`
        INSERT OR REPLACE INTO cached_media_messages (msg_id, remote_jid, proto_b64, updated_at)
        VALUES (?, ?, ?, ?)
      `).run(msgId, remoteJid || '', protoB64, now);
      this.cachedMediaWriteCount++;
      if (this.cachedMediaWriteCount % 25 === 0) {
        this.db.prepare(`
          DELETE FROM cached_media_messages
          WHERE msg_id NOT IN (
            SELECT msg_id FROM cached_media_messages ORDER BY updated_at DESC LIMIT 250
          )
        `).run();
      }
    } catch {
      // non-fatal
    }
  }

  public getCachedMediaProto(msgId: string): { remote_jid: string; proto_b64: string } | null {
    if (!msgId) return null;
    try {
      const row = this.db.prepare(
        'SELECT remote_jid, proto_b64 FROM cached_media_messages WHERE msg_id = ?'
      ).get(msgId) as { remote_jid?: string; proto_b64?: string } | undefined;
      if (row?.proto_b64) {
        return { remote_jid: row.remote_jid || '', proto_b64: row.proto_b64 };
      }
      return null;
    } catch {
      return null;
    }
  }

  public hasWorkerVaultBackups(): boolean {
    try {
      const row = this.db
        .prepare('SELECT 1 AS present FROM worker_vault_backups WHERE session_count > 0 LIMIT 1')
        .get() as { present?: number } | undefined;
      return Boolean(row?.present);
    } catch {
      return false;
    }
  }

  public upsertWorkerVaultBackup(
    workerUrl: string,
    sessions: Record<string, any>,
    updatedAt = Date.now(),
    userSettings?: Record<string, string>,
    options?: {
      replace?: boolean;
      removedPhones?: Iterable<string> | null;
    }
  ): boolean {
    const cleanUrl = String(workerUrl || '').trim().replace(/\/+$/, '').toLowerCase();
    if (!cleanUrl || !sessions || typeof sessions !== 'object') return false;
    const incomingCompacted = compactWorkerVaultSessions(sessions).sessions;
    const removedSet = new Set<string>();
    if (options?.removedPhones) {
      for (const p of options.removedPhones) {
        const clean = String(p || '').replace(/\D/g, '');
        if (clean) removedSet.add(clean);
      }
    }
    try {
      const existingRow = this.db
        .prepare('SELECT sessions_json, user_settings_json FROM worker_vault_backups WHERE worker_url = ?')
        .get(cleanUrl) as { sessions_json?: string | null; user_settings_json?: string | null } | undefined;

      let parsedExistingSessions: Record<string, any> | null = null;
      let mergedSessions: Record<string, any> = {};
      if (options?.replace === true) {
        mergedSessions = { ...incomingCompacted };
      } else {
        // CRITICAL ANTI-WIPE MERGE:
        // Never allow an empty or partially restored worker push to erase previously backed-up
        // sessions on this worker unless explicitly listed in removedPhones or replace: true.
        if (existingRow?.sessions_json) {
          try {
            const parsedExisting = JSON.parse(existingRow.sessions_json);
            if (parsedExisting && typeof parsedExisting === 'object' && !Array.isArray(parsedExisting)) {
              parsedExistingSessions = parsedExisting;
              for (const [phone, entry] of Object.entries(parsedExisting)) {
                const cleanPhone = String(phone || '').replace(/\D/g, '');
                if (!cleanPhone || removedSet.has(cleanPhone)) continue;
                if (entry && typeof entry === 'object') {
                  mergedSessions[cleanPhone] = entry;
                }
              }
            }
          } catch {}
        }
        for (const [phone, entry] of Object.entries(incomingCompacted)) {
          const cleanPhone = String(phone || '').replace(/\D/g, '');
          if (!cleanPhone) continue;
          const prev = mergedSessions[cleanPhone];
          if (!prev) {
            mergedSessions[cleanPhone] = entry;
          } else {
            const prevTs = Number(prev?.updatedAt || 0);
            const nextTs = Number((entry as any)?.updatedAt || 0);
            if (nextTs >= prevTs || !prev?.files?.['creds.json']) {
              mergedSessions[cleanPhone] = entry;
            }
          }
        }
      }

      const finalCompacted = compactWorkerVaultSessions(mergedSessions).sessions;
      const count = Object.keys(finalCompacted).length;

      let existingUserSettings: Record<string, string> | undefined;
      if (existingRow?.user_settings_json) {
        try {
          const parsedSettings = JSON.parse(existingRow.user_settings_json);
          if (parsedSettings && typeof parsedSettings === 'object' && !Array.isArray(parsedSettings)) {
            existingUserSettings = parsedSettings;
          }
        } catch {}
      }

      let mergedUserSettings: Record<string, string> | undefined;
      if (options?.replace === true) {
        mergedUserSettings = userSettings && typeof userSettings === 'object' ? userSettings : existingUserSettings;
      } else if (existingUserSettings || (userSettings && typeof userSettings === 'object')) {
        mergedUserSettings = {
          ...(existingUserSettings || {}),
          ...(userSettings && typeof userSettings === 'object' ? userSettings : {}),
        };
      }
      const serializedSettings = mergedUserSettings ? JSON.stringify(mergedUserSettings) : null;
      const serializedSessions = JSON.stringify(finalCompacted);

      const normalizeForDiff = (map: Record<string, any> | null | undefined): string => {
        if (!map || typeof map !== 'object') return '{}';
        const norm: Record<string, any> = {};
        for (const key of Object.keys(map).sort()) {
          const item = map[key];
          if (item && typeof item === 'object') {
            norm[key] = { ...item, updatedAt: 0 };
          }
        }
        return JSON.stringify(norm);
      };

      let contentChanged = !existingRow;
      if (existingRow) {
        const prevNorm = normalizeForDiff(parsedExistingSessions);
        const nextNorm = normalizeForDiff(finalCompacted);
        const prevSettings = existingRow.user_settings_json || null;
        contentChanged = prevNorm !== nextNorm || prevSettings !== serializedSettings;
      }

      this.db
        .prepare(
          `INSERT OR REPLACE INTO worker_vault_backups (worker_url, sessions_json, session_count, updated_at, user_settings_json)
           VALUES (?, ?, ?, ?, ?)`
        )
        .run(
          cleanUrl,
          serializedSessions,
          count,
          updatedAt,
          serializedSettings
        );
      return contentChanged;
    } catch {
      return false;
    }
  }

  public getWorkerVaultBackup(workerUrl: string): {
    workerUrl: string;
    sessions: Record<string, any>;
    sessionCount: number;
    updatedAt: number;
    userSettings?: Record<string, string>;
  } | null {
    const cleanUrl = String(workerUrl || '').trim().replace(/\/+$/, '').toLowerCase();
    if (!cleanUrl) return null;
    try {
      const row = this.db
        .prepare(
          'SELECT worker_url, sessions_json, session_count, updated_at, user_settings_json FROM worker_vault_backups WHERE worker_url = ?'
        )
        .get(cleanUrl) as
        | {
            worker_url: string;
            sessions_json: string;
            session_count: number;
            updated_at: number;
            user_settings_json?: string | null;
          }
        | undefined;
      if (!row?.sessions_json) return null;
      const parsed = JSON.parse(row.sessions_json);
      if (!parsed || typeof parsed !== 'object') return null;
      let userSettings: Record<string, string> | undefined;
      if (row.user_settings_json) {
        try {
          const parsedSettings = JSON.parse(row.user_settings_json);
          if (parsedSettings && typeof parsedSettings === 'object') {
            userSettings = parsedSettings;
          }
        } catch {}
      }
      return {
        workerUrl: row.worker_url,
        sessions: parsed,
        sessionCount: Object.keys(parsed).length,
        updatedAt: row.updated_at,
        ...(userSettings ? { userSettings } : {}),
      };
    } catch {
      return null;
    }
  }

  public getAllWorkerVaultBackups(): Record<
    string,
    {
      workerUrl: string;
      updatedAt: number;
      sessions: Record<string, any>;
      userSettings?: Record<string, string>;
    }
  > {
    const out: Record<
      string,
      {
        workerUrl: string;
        updatedAt: number;
        sessions: Record<string, any>;
        userSettings?: Record<string, string>;
      }
    > = {};
    try {
      const rows = this.db
        .prepare('SELECT worker_url, sessions_json, updated_at, user_settings_json FROM worker_vault_backups')
        .all() as unknown as Array<{
        worker_url: string;
        sessions_json: string;
        updated_at: number;
        user_settings_json?: string | null;
      }>;
      for (const row of rows) {
        if (!row?.worker_url || !row?.sessions_json) continue;
        try {
          const parsed = JSON.parse(row.sessions_json);
          if (parsed && typeof parsed === 'object' && Object.keys(parsed).length > 0) {
            let userSettings: Record<string, string> | undefined;
            if (row.user_settings_json) {
              try {
                const ps = JSON.parse(row.user_settings_json);
                if (ps && typeof ps === 'object') userSettings = ps;
              } catch {}
            }
            out[row.worker_url] = {
              workerUrl: row.worker_url,
              updatedAt: row.updated_at || Date.now(),
              sessions: parsed,
              ...(userSettings ? { userSettings } : {}),
            };
          }
        } catch {}
      }
    } catch {}
    return out;
  }

  public restoreWorkerVaultBackupsSnapshot(
    workerVaults:
      | Record<
          string,
          {
            workerUrl?: string;
            updatedAt?: number;
            sessions?: Record<string, any>;
            userSettings?: Record<string, string>;
          }
        >
      | undefined
      | null
  ): number {
    if (!workerVaults || typeof workerVaults !== 'object') return 0;
    let count = 0;
    for (const [key, entry] of Object.entries(workerVaults)) {
      const url = String(entry?.workerUrl || key || '').trim().replace(/\/+$/, '').toLowerCase();
      if (!url || !entry?.sessions || typeof entry.sessions !== 'object') continue;
      if (Object.keys(entry.sessions).length === 0) continue;
      this.upsertWorkerVaultBackup(
        url,
        entry.sessions,
        entry.updatedAt || Date.now(),
        entry.userSettings
      );
      count++;
    }
    return count;
  }

  public deleteWorkerVaultBackup(workerUrl: string): void {
    const cleanUrl = String(workerUrl || '').trim().replace(/\/+$/, '').toLowerCase();
    if (!cleanUrl) return;
    try {
      this.db.prepare('DELETE FROM worker_vault_backups WHERE worker_url = ?').run(cleanUrl);
    } catch {}
  }

  private onTenantSnapshotRestored: ((snapshotJson: string) => void) | null = null;

  public setOnTenantSnapshotRestored(cb: (snapshotJson: string) => void): void {
    this.onTenantSnapshotRestored = cb;
  }

  /**
   * Exports a complete portable JSON backup of all bot settings, worker server list,
   * auto-join channels/groups, custom commands/categories, deleted built-in commands,
   * multi-tenant accounts/configs, and worker vault backups.
   */
  public exportFullBackupSnapshot(sessions?: Record<string, any>): {
    version: 1;
    exportedAt: number;
    botSettings: Record<string, string>;
    settingTimestamps: Record<string, number>;
    autoJoins: Array<{
      type: 'channel' | 'group';
      original_link: string;
      invite_code?: string | null;
      resolved_jid?: string | null;
      title?: string | null;
      enabled: number;
    }>;
    customCommands: Array<{
      name: string;
      description: string;
      category: string;
      response: string;
      aliases: string;
      enabled: number;
      source_code: string | null;
      file_name: string | null;
      is_js: number;
      updated_at: number;
    }>;
    deletedBuiltInCommands: string[];
    deletedCustomCommands?: Array<{ name: string; deletedAt: number }>;
    deletedCategories?: Array<{ name: string; deletedAt: number }>;
    customCategories: Array<{ name: string; description: string }>;
    workerVaults: Record<
      string,
      {
        workerUrl: string;
        updatedAt: number;
        sessions: Record<string, any>;
        userSettings?: Record<string, string>;
      }
    >;
    sessions?: Record<string, any>;
  } {
    const cmdSnap = this.getCommandPersistenceSnapshot();
    return {
      version: 1,
      exportedAt: Date.now(),
      botSettings: this.getSettings({ includeLargeBlobs: true }),
      settingTimestamps: this.getSettingTimestamps(),
      autoJoins: this.getAutoJoinPersistenceSnapshot(),
      customCommands: cmdSnap.customCommands,
      deletedBuiltInCommands: cmdSnap.deletedBuiltInCommands,
      deletedCustomCommands: cmdSnap.deletedCustomCommands,
      deletedCategories: cmdSnap.deletedCategories,
      customCategories: cmdSnap.customCategories,
      workerVaults: this.getAllWorkerVaultBackups(),
      ...(sessions && Object.keys(sessions).length > 0 ? { sessions } : {}),
    };
  }

  /**
   * Restores a portable JSON backup cleanly into SQLite without losing existing newer data.
   */
  public importFullBackupSnapshot(backup: {
    botSettings?: Record<string, string>;
    settingTimestamps?: Record<string, number>;
    autoJoins?: Array<{
      type: 'channel' | 'group';
      original_link: string;
      invite_code?: string | null;
      resolved_jid?: string | null;
      title?: string | null;
      enabled?: number;
    }>;
    customCommands?: Array<{
      name: string;
      description?: string;
      category?: string;
      response?: string;
      aliases?: string;
      enabled?: number;
      source_code?: string | null;
      file_name?: string | null;
      is_js?: number;
      updated_at?: number;
    }>;
    deletedBuiltInCommands?: string[];
    deletedCustomCommands?: Array<{ name: string; deletedAt?: number }>;
    deletedCategories?: Array<{ name: string; deletedAt?: number }>;
    customCategories?: Array<{ name: string; description?: string }>;
    workerVaults?: Record<string, any>;
  }): {
    restoredSettings: number;
    restoredAutoJoins: number;
    restoredCommands: number;
    restoredWorkerVaults: number;
  } {
    let restoredSettings = 0;
    let restoredAutoJoins = 0;
    let restoredCommands = 0;
    let restoredWorkerVaults = 0;

    if (backup?.botSettings && typeof backup.botSettings === 'object') {
      restoredSettings = this.restoreSettingsSnapshot(backup.botSettings, {
        settingTimestamps: backup.settingTimestamps,
        allowUntimestampedOverwrite: true,
      });
    }
    if (Array.isArray(backup?.autoJoins)) {
      restoredAutoJoins = this.restoreAutoJoinPersistenceSnapshot(backup.autoJoins);
    }
    if (
      Array.isArray(backup?.customCommands) ||
      Array.isArray(backup?.deletedBuiltInCommands) ||
      Array.isArray(backup?.deletedCustomCommands) ||
      Array.isArray(backup?.deletedCategories) ||
      Array.isArray(backup?.customCategories)
    ) {
      this.restoreCommandPersistenceSnapshot({
        customCommands: backup.customCommands,
        deletedBuiltInCommands: backup.deletedBuiltInCommands,
        deletedCustomCommands: backup.deletedCustomCommands,
        deletedCategories: backup.deletedCategories,
        customCategories: backup.customCategories,
      });
      restoredCommands = Array.isArray(backup.customCommands) ? backup.customCommands.length : 0;
    }
    if (backup?.workerVaults && typeof backup.workerVaults === 'object') {
      restoredWorkerVaults = this.restoreWorkerVaultBackupsSnapshot(backup.workerVaults);
    }
    this.checkpointWal('PASSIVE');
    return {
      restoredSettings,
      restoredAutoJoins,
      restoredCommands,
      restoredWorkerVaults,
    };
  }

  public getRawDatabase(): DatabaseSync {
    return this.db;
  }

  public close(): void {
    try {
      this.checkpointWal('TRUNCATE');
      this.db.close();
    } catch {
      // ignore
    }
  }
}

export const botDb = new BotDatabase();
