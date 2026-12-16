/**
 * Hybrid Supabase Persistence Store for Multi-Tenant Bot Creator Accounts & Added Heroku Servers.
 *
 * Division of responsibilities in Hybrid Architecture:
 *   - Supabase (PostgreSQL via `pg` AND/OR HTTPS REST via `SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY`):
 *       1. Bot Creator Accounts (`alix_bot_accounts_vault` + readable `alix_bot_creator_users` rows):
 *          accounts, credentials, plans, bot configs, themes/logos, paired phone bindings, login sessions.
 *       2. Added Heroku Servers (`alix_cluster_servers`):
 *          configured worker server URLs, routing strategy, primary node URL.
 *   - GitHub Private Repository (`GITHUB_TOKEN` + `GITHUB_BACKUP_REPO`):
 *       All Baileys WhatsApp auth sessions (primary + secondary + workers), `autovv`/`antilink`/
 *       `antisticker`/`autostatus` settings, group schedules, custom commands, auto-joins, and mirror backup.
 *
 * Guarantees:
 *   - Auto-creates required PostgreSQL tables automatically when `DATABASE_URL` / `SUPABASE_DB_URL` is set.
 *   - HTTPS REST automatic failover when `SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY` are set (avoids IPv6 issues).
 *   - Read-Before-Write non-destructive merge guarantees an empty/fresh Heroku dyno NEVER wipes saved accounts or servers.
 *   - Parameterized queries & sanitized error messages (never leaks DB passwords or API keys).
 */

import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { Pool, type PoolConfig } from 'pg';
import {
  mergeTenantPlatformSnapshotJson,
  countTenantUsersInSnapshot,
} from './tenantSnapshotMerge.ts';
import type {
  VaultSessionEntry,
  VaultAutoJoinEntry,
  VaultCommandEntry,
  VaultCategoryEntry,
} from './sessionCloudSync.ts';

export const DEFAULT_SUPABASE_SCOPE = 'primary';

export type SupabaseBotStateKey =
  | 'bot_settings'
  | 'commands_snapshot'
  | 'auto_joins'
  | 'migration_state';

export interface SupabaseBotSettingsState {
  botSettings: Record<string, string>;
  settingTimestamps?: Record<string, number>;
  ownerUrl?: string | null;
  ownerAppName?: string | null;
  knownWorkerUrls?: string[];
  updatedAt: number;
}

export interface SupabaseCommandsState {
  customCommands: VaultCommandEntry[];
  deletedBuiltInCommands: string[];
  deletedCustomCommands?: Array<{ name: string; deletedAt?: number }>;
  deletedCategories?: Array<{ name: string; deletedAt?: number }>;
  customCategories: VaultCategoryEntry[];
  updatedAt: number;
}

export interface SupabaseAutoJoinsState {
  autoJoins: VaultAutoJoinEntry[];
  updatedAt: number;
}

export interface SupabaseMigrationState {
  githubVaultMigratedV1: boolean;
  migratedAt: number;
  sessionCount?: number;
  workerCount?: number;
  updatedAt: number;
}

export const SUPABASE_SETUP_SQL = `-- Run once in Supabase SQL Editor if using SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY without SUPABASE_DB_URL:
CREATE TABLE IF NOT EXISTS alix_bot_accounts_vault (
  scope TEXT PRIMARY KEY,
  snapshot_json TEXT NOT NULL,
  user_count INTEGER NOT NULL DEFAULT 0,
  updated_at BIGINT NOT NULL,
  writer_node TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS alix_bot_creator_users (
  id TEXT PRIMARY KEY,
  scope TEXT NOT NULL DEFAULT 'primary',
  username TEXT NOT NULL,
  email TEXT NOT NULL,
  bot_name TEXT NOT NULL DEFAULT '',
  custom_slug TEXT NOT NULL DEFAULT '',
  whatsapp_number TEXT NOT NULL DEFAULT '',
  paired_phones_json TEXT NOT NULL DEFAULT '[]',
  plan_tier TEXT NOT NULL DEFAULT 'free',
  connection_status TEXT NOT NULL DEFAULT 'disconnected',
  routed_node TEXT NOT NULL DEFAULT '',
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS alix_cluster_servers (
  scope TEXT PRIMARY KEY,
  worker_urls_json TEXT NOT NULL DEFAULT '[]',
  strategy TEXT NOT NULL DEFAULT 'least_loaded',
  primary_url TEXT NOT NULL DEFAULT '',
  explicit_empty BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS alix_wa_sessions (
  scope TEXT NOT NULL DEFAULT 'primary',
  node_scope TEXT NOT NULL DEFAULT 'primary',
  phone TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'secondary',
  user_jid TEXT NOT NULL DEFAULT '',
  payload_enc TEXT NOT NULL,
  updated_at BIGINT NOT NULL,
  PRIMARY KEY (scope, node_scope, phone)
);

CREATE TABLE IF NOT EXISTS alix_bot_state (
  scope TEXT NOT NULL DEFAULT 'primary',
  state_key TEXT NOT NULL,
  payload_enc TEXT NOT NULL,
  updated_at BIGINT NOT NULL,
  PRIMARY KEY (scope, state_key)
);
`;

export interface SupabaseVaultConfig {
  configured: boolean;
  mode: 'postgres+rest' | 'postgres' | 'rest' | 'none';
  dbUrl: string | null;
  restUrl: string | null;
  serviceRoleKey: string | null;
  scope: string;
  hostLabel: string | null;
}

export interface SupabaseClusterServersState {
  workerUrls: string[];
  strategy: 'least_loaded' | 'fill_local_first';
  primaryUrl: string;
  explicitEmpty?: boolean;
  updatedAt: number;
}

export interface NormalizedBotCreatorRow {
  id: string;
  scope: string;
  username: string;
  email: string;
  bot_name: string;
  custom_slug: string;
  whatsapp_number: string;
  paired_phones_json: string;
  plan_tier: string;
  connection_status: string;
  routed_node: string;
  created_at: number;
  updated_at: number;
}

export interface SupabaseVaultStatus {
  configured: boolean;
  mode: 'postgres+rest' | 'postgres' | 'rest' | 'none';
  scope: string;
  hostLabel: string | null;
  lastAccountsPushAt: number | null;
  lastAccountsPullAt: number | null;
  lastServersPushAt: number | null;
  lastServersPullAt: number | null;
  accountCount: number;
  serverCount: number;
  incrementalStoreActive: boolean;
  incrementalFallbackMode?: boolean;
  incrementalSessionCount: number;
  lastIncrementalSyncAt: number | null;
  lastError: string | null;
  needsSqlSetup: boolean;
}

export interface SupabaseHealthProbeResult extends SupabaseVaultStatus {
  connected: boolean;
  latencyMs: number | null;
  tablesReady: boolean;
  setupSql: string | null;
}

function stripQuotes(raw: string | undefined): string {
  const s = String(raw || '').trim();
  if (
    s.length >= 2 &&
    ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'")))
  ) {
    return s.slice(1, -1).trim();
  }
  return s;
}

export function sanitizeSupabaseError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err || 'Unknown Supabase error');
  return raw
    .replace(/postgres(?:ql)?:\/\/[^\s"'`]+/gi, 'postgresql://[REDACTED]')
    .replace(/eyJ[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]+/g, '[REDACTED_JWT]')
    .replace(/sb_secret_[a-zA-Z0-9_-]+/g, '[REDACTED_KEY]')
    .slice(0, 220);
}

export function sanitizeScopeName(raw: string | undefined | null): string {
  const clean = stripQuotes(raw || '')
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .slice(0, 64);
  return clean || DEFAULT_SUPABASE_SCOPE;
}

export function sanitizeNodeScope(raw: string | undefined | null): string {
  const clean = stripQuotes(raw || '')
    .toLowerCase()
    .replace(/^https?:\/\//i, '')
    .replace(/\/.*$/, '')
    .replace(/[^a-z0-9._:-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  return clean || DEFAULT_SUPABASE_SCOPE;
}

export function buildWorkerNodeScope(workerUrlOrName: string): string {
  const cleaned = sanitizeNodeScope(workerUrlOrName);
  if (!cleaned || cleaned === DEFAULT_SUPABASE_SCOPE) return 'worker-default';
  return (cleaned.startsWith('worker-') ? cleaned : `worker-${cleaned}`).slice(0, 80);
}

export function buildFallbackSessionScopePrefix(scope: string, nodeScope: string): string {
  return `wa_session::${scope}::${nodeScope}::`;
}

export function buildFallbackSessionScopeKey(scope: string, nodeScope: string, phone: string): string {
  return `${buildFallbackSessionScopePrefix(scope, nodeScope)}${phone}`;
}

export function buildFallbackStateScopePrefix(scope: string): string {
  return `bot_state::${scope}::`;
}

export function buildFallbackStateScopeKey(scope: string, stateKey: SupabaseBotStateKey): string {
  return `${buildFallbackStateScopePrefix(scope)}${stateKey}`;
}

function getRowEncryptionCandidateSecrets(env: NodeJS.ProcessEnv = process.env): string[] {
  const rawList = [
    stripQuotes(env.SESSION_CLOUD_SECRET),
    stripQuotes(env.SESSION_ENCRYPTION_KEY),
    stripQuotes(env.ADMIN_PASSWORD),
    stripQuotes(env.SUPABASE_SERVICE_ROLE_KEY || env.SUPABASE_KEY || env.SUPABASE_SECRET_KEY),
    stripQuotes(env.GITHUB_TOKEN),
    stripQuotes(env.GH_TOKEN),
    stripQuotes(env.SUPABASE_DB_URL || env.DATABASE_URL),
    'alix-md-supabase-row-v1-fallback',
  ].filter(Boolean);
  return Array.from(new Set(rawList));
}

function deriveRowAesKey(secret: string): Buffer {
  return crypto.createHash('sha256').update(`alix-sb-row-v1:${secret}`, 'utf8').digest();
}

export function encryptSupabaseRowPayload(payloadObj: unknown, env: NodeJS.ProcessEnv = process.env): string {
  const secret = getRowEncryptionCandidateSecrets(env)[0];
  const key = deriveRowAesKey(secret);
  const iv = crypto.randomBytes(12);
  const compressed = zlib.gzipSync(Buffer.from(JSON.stringify(payloadObj), 'utf8'), { level: 6 });
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(compressed), cipher.final()]);
  const tag = cipher.getAuthTag();
  return JSON.stringify({
    v: 1,
    alg: 'aes-256-gcm+gzip',
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    data: encrypted.toString('base64'),
  });
}

export function decryptSupabaseRowPayload<T = any>(
  rawPayload: string,
  env: NodeJS.ProcessEnv = process.env
): T | null {
  if (!rawPayload || typeof rawPayload !== 'string') return null;
  let parsed: any = null;
  try {
    parsed = JSON.parse(rawPayload);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object') return null;
  if (parsed.alg !== 'aes-256-gcm+gzip' || !parsed.iv || !parsed.tag || !parsed.data) {
    return parsed as T;
  }

  const iv = Buffer.from(String(parsed.iv), 'base64');
  const tag = Buffer.from(String(parsed.tag), 'base64');
  const data = Buffer.from(String(parsed.data), 'base64');

  for (const secret of getRowEncryptionCandidateSecrets(env)) {
    try {
      const key = deriveRowAesKey(secret);
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
      decipher.setAuthTag(tag);
      const plainGzip = Buffer.concat([decipher.update(data), decipher.final()]);
      const jsonStr = zlib.gunzipSync(plainGzip).toString('utf8');
      return JSON.parse(jsonStr) as T;
    } catch {
      // try next candidate secret
    }
  }
  return null;
}

export function getSupabaseVaultConfig(env: NodeJS.ProcessEnv = process.env): SupabaseVaultConfig {
  const rawDbUrl = stripQuotes(
    env.SUPABASE_DB_URL ||
      env.DATABASE_URL ||
      env.SUPABASE_POSTGRES_URL ||
      env.POSTGRES_URL ||
      env.SUPABASE_CONNECTION_STRING
  );
  const validDbUrl = /^postgres(?:ql)?:\/\//i.test(rawDbUrl) ? rawDbUrl : null;

  const rawRestUrl = stripQuotes(env.SUPABASE_URL || env.NEXT_PUBLIC_SUPABASE_URL).replace(/\/+$/, '');
  const validRestUrl = /^https?:\/\/[a-zA-Z0-9.-]+/i.test(rawRestUrl) ? rawRestUrl : null;
  const serviceKey =
    stripQuotes(env.SUPABASE_SERVICE_ROLE_KEY || env.SUPABASE_KEY || env.SUPABASE_SECRET_KEY) || null;
  const hasRest = Boolean(validRestUrl && serviceKey);

  const scope = sanitizeScopeName(env.SUPABASE_BACKUP_SCOPE);

  let hostLabel: string | null = null;
  if (validDbUrl) {
    try {
      hostLabel = new URL(validDbUrl).hostname;
    } catch {
      hostLabel = 'postgres';
    }
  } else if (validRestUrl) {
    try {
      hostLabel = new URL(validRestUrl).hostname;
    } catch {
      hostLabel = 'supabase';
    }
  }

  const mode: SupabaseVaultConfig['mode'] =
    validDbUrl && hasRest
      ? 'postgres+rest'
      : validDbUrl
      ? 'postgres'
      : hasRest
      ? 'rest'
      : 'none';

  return {
    configured: mode !== 'none',
    mode,
    dbUrl: validDbUrl,
    restUrl: hasRest ? validRestUrl : null,
    serviceRoleKey: hasRest ? serviceKey : null,
    scope,
    hostLabel,
  };
}

export function isSupabaseVaultConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return getSupabaseVaultConfig(env).configured;
}

/**
 * Pure helper extracting normalized Bot Creator summary rows from a Multi-Tenant snapshot JSON
 * (strictly excluding `password_hash` and reset codes from the readable table).
 */
export function buildNormalizedCreatorRowsFromSnapshot(
  snapshotJson: string,
  scope = DEFAULT_SUPABASE_SCOPE
): NormalizedBotCreatorRow[] {
  if (!snapshotJson || typeof snapshotJson !== 'string') return [];
  let parsed: any = null;
  try {
    parsed = JSON.parse(snapshotJson);
  } catch {
    return [];
  }
  if (!parsed || !Array.isArray(parsed.users)) return [];

  const cfgByUser = new Map<string, any>();
  if (Array.isArray(parsed.configs)) {
    for (const c of parsed.configs) {
      if (c?.user_id) cfgByUser.set(String(c.user_id), c);
    }
  }
  const connByUser = new Map<string, any>();
  if (Array.isArray(parsed.connections)) {
    for (const cn of parsed.connections) {
      if (cn?.user_id) connByUser.set(String(cn.user_id), cn);
    }
  }

  const rows: NormalizedBotCreatorRow[] = [];
  for (const u of parsed.users) {
    if (!u?.id || !u?.username) continue;
    const uid = String(u.id);
    const cfg = cfgByUser.get(uid);
    const conn = connByUser.get(uid);
    let pairedPhones: string[] = [];
    let planTier = 'free';
    if (cfg?.whatsapp_config_json && typeof cfg.whatsapp_config_json === 'string') {
      try {
        const wcfg = JSON.parse(cfg.whatsapp_config_json);
        if (Array.isArray(wcfg?.pairedPhones)) {
          pairedPhones = wcfg.pairedPhones
            .map((p: any) => String(p || '').replace(/\D/g, ''))
            .filter(Boolean);
        }
        if (typeof wcfg?.plan?.tier === 'string' && wcfg.plan.tier) {
          planTier = String(wcfg.plan.tier);
        }
      } catch {}
    }
    const ownerPhone = String(cfg?.whatsapp_number || '').replace(/\D/g, '');
    if (ownerPhone && !pairedPhones.includes(ownerPhone)) {
      pairedPhones.unshift(ownerPhone);
    }
    rows.push({
      id: uid,
      scope: sanitizeScopeName(scope),
      username: String(u.username || ''),
      email: String(u.email || ''),
      bot_name: String(cfg?.bot_name || ''),
      custom_slug: String(cfg?.custom_slug || ''),
      whatsapp_number: ownerPhone || String(conn?.connected_phone || '').replace(/\D/g, ''),
      paired_phones_json: JSON.stringify(Array.from(new Set(pairedPhones))),
      plan_tier: planTier,
      connection_status: String(conn?.connection_status || 'disconnected'),
      routed_node: String(conn?.routed_node || ''),
      created_at: Number(u.created_at || Date.now()),
      updated_at: Number(u.updated_at || u.created_at || Date.now()),
    });
  }
  return rows;
}

function normalizeServerUrlsList(urls: Iterable<string>): string[] {
  const seen = new Map<string, string>();
  for (const raw of urls) {
    const clean = String(raw || '').trim().replace(/\/+$/, '');
    if (!clean) continue;
    try {
      const parsed = new URL(/^https?:\/\//i.test(clean) ? clean : `https://${clean}`);
      if (!parsed.hostname || !parsed.hostname.includes('.')) continue;
      const canonical = `${parsed.protocol}//${parsed.host}`.replace(/\/+$/, '');
      const key = canonical.toLowerCase();
      if (!seen.has(key)) seen.set(key, canonical);
    } catch {
      // ignore invalid
    }
  }
  return Array.from(seen.values());
}

/**
 * Pure non-destructive merge for Heroku worker server lists so a freshly restarted
 * dyno with 0 local servers NEVER wipes saved worker servers in Supabase.
 */
export function mergeClusterServerStates(
  local: SupabaseClusterServersState | null,
  remote: SupabaseClusterServersState | null,
  options?: {
    allowEmptyOverwrite?: boolean;
    explicitlyRemovedUrls?: Iterable<string>;
    now?: number;
  }
): SupabaseClusterServersState {
  const now = options?.now ?? Date.now();
  const removedKeys = new Set<string>();
  if (options?.explicitlyRemovedUrls) {
    for (const u of normalizeServerUrlsList(options.explicitlyRemovedUrls)) {
      removedKeys.add(u.toLowerCase());
    }
  }

  const localUrls = normalizeServerUrlsList(local?.workerUrls || []);
  const remoteUrls = normalizeServerUrlsList(remote?.workerUrls || []);

  // If admin explicitly cleared all workers with a newer timestamp and allowEmptyOverwrite=true, honor it
  if (
    options?.allowEmptyOverwrite &&
    localUrls.length === 0 &&
    local?.explicitEmpty &&
    (local.updatedAt || 0) >= (remote?.updatedAt || 0)
  ) {
    return {
      workerUrls: [],
      strategy: local.strategy || remote?.strategy || 'least_loaded',
      primaryUrl: (local.primaryUrl || remote?.primaryUrl || '').trim(),
      explicitEmpty: true,
      updatedAt: Math.max(local.updatedAt || 0, now),
    };
  }

  const mergedMap = new Map<string, string>();
  for (const u of remoteUrls) {
    if (!removedKeys.has(u.toLowerCase())) mergedMap.set(u.toLowerCase(), u);
  }
  for (const u of localUrls) {
    if (!removedKeys.has(u.toLowerCase())) mergedMap.set(u.toLowerCase(), u);
  }

  const localNewer = (local?.updatedAt || 0) >= (remote?.updatedAt || 0);
  const strategy: 'least_loaded' | 'fill_local_first' = localNewer
    ? local?.strategy || remote?.strategy || 'least_loaded'
    : remote?.strategy || local?.strategy || 'least_loaded';

  const primaryUrl = localNewer
    ? (local?.primaryUrl || '').trim() || (remote?.primaryUrl || '').trim()
    : (remote?.primaryUrl || '').trim() || (local?.primaryUrl || '').trim();

  return {
    workerUrls: Array.from(mergedMap.values()),
    strategy: strategy === 'fill_local_first' ? 'fill_local_first' : 'least_loaded',
    primaryUrl,
    explicitEmpty: mergedMap.size === 0 && Boolean(local?.explicitEmpty),
    updatedAt: Math.max(local?.updatedAt || 0, remote?.updatedAt || 0, now),
  };
}

export class SupabaseHybridVault {
  private pool: Pool | null = null;
  private poolUrl: string | null = null;
  private schemaReady = false;
  private schemaPromise: Promise<void> | null = null;
  private writeQueue: Promise<unknown> = Promise.resolve();

  private lastAccountsPushAt: number | null = null;
  private lastAccountsPullAt: number | null = null;
  private lastServersPushAt: number | null = null;
  private lastServersPullAt: number | null = null;
  private lastKnownAccountCount = 0;
  private lastKnownServerCount = 0;
  private lastAccountsSnapshotHash: string | null = null;
  private incrementalStoreReady = false;
  private incrementalFallbackActive = false;
  private useFallbackForSessions = false;
  private useFallbackForState = false;
  private incrementalSessionCount = 0;
  private knownSessionKeysByNode = new Map<string, Set<string>>();
  private lastIncrementalSyncAt: number | null = null;
  private lastSessionHashes = new Map<string, string>();
  private lastStateHashes = new Map<string, string>();
  private lastError: string | null = null;
  private needsSqlSetup = false;
  private lastAccountsPullFailed = false;
  private lastClusterPullFailed = false;
  private lastSessionsPullFailed = false;
  private lastStatePullFailed = false;

  private recomputeIncrementalSessionCount(): void {
    let total = 0;
    for (const set of this.knownSessionKeysByNode.values()) {
      total += set.size;
    }
    this.incrementalSessionCount = total;
  }

  private trackNodeSessionPhone(nodeScope: string, phone: string, present: boolean): void {
    const cleanPhone = String(phone || '').replace(/\D/g, '');
    if (!cleanPhone) return;
    let set = this.knownSessionKeysByNode.get(nodeScope);
    if (!set) {
      if (!present) return;
      set = new Set<string>();
      this.knownSessionKeysByNode.set(nodeScope, set);
    }
    if (present) {
      set.add(cleanPhone);
    } else {
      set.delete(cleanPhone);
    }
    this.recomputeIncrementalSessionCount();
  }

  private replaceNodeSessionPhones(nodeScope: string, phones: Iterable<string>): void {
    const next = new Set<string>();
    for (const p of phones) {
      const clean = String(p || '').replace(/\D/g, '');
      if (clean) next.add(clean);
    }
    this.knownSessionKeysByNode.set(nodeScope, next);
    this.recomputeIncrementalSessionCount();
  }

  private enqueueWrite<T>(task: () => Promise<T>): Promise<T> {
    const next = this.writeQueue.catch(() => undefined).then(() => task());
    this.writeQueue = next.then(
      () => undefined,
      () => undefined
    );
    return next;
  }

  private getOrCreatePool(dbUrl: string): Pool {
    if (this.pool && this.poolUrl === dbUrl) {
      return this.pool;
    }
    if (this.pool) {
      void this.pool.end().catch(() => {});
      this.pool = null;
      this.schemaReady = false;
    }
    let isLocalHost = false;
    try {
      const host = new URL(dbUrl).hostname.toLowerCase();
      isLocalHost = host === 'localhost' || host === '127.0.0.1';
    } catch {}

    const config: PoolConfig = {
      connectionString: dbUrl,
      ssl: isLocalHost ? false : { rejectUnauthorized: false },
      max: 3,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 10_000,
    };
    const pool = new Pool(config);
    pool.on('error', (err) => {
      this.lastError = sanitizeSupabaseError(err);
    });
    this.pool = pool;
    this.poolUrl = dbUrl;
    return pool;
  }

  private async ensurePostgresSchema(pool: Pool): Promise<void> {
    if (this.schemaReady) return;
    if (this.schemaPromise) {
      await this.schemaPromise;
      return;
    }
    this.schemaPromise = (async () => {
      await pool.query(`
        CREATE TABLE IF NOT EXISTS alix_bot_accounts_vault (
          scope TEXT PRIMARY KEY,
          snapshot_json TEXT NOT NULL,
          user_count INTEGER NOT NULL DEFAULT 0,
          updated_at BIGINT NOT NULL,
          writer_node TEXT NOT NULL DEFAULT ''
        );
      `);
      await pool.query(`
        CREATE TABLE IF NOT EXISTS alix_bot_creator_users (
          id TEXT PRIMARY KEY,
          scope TEXT NOT NULL DEFAULT 'primary',
          username TEXT NOT NULL,
          email TEXT NOT NULL,
          bot_name TEXT NOT NULL DEFAULT '',
          custom_slug TEXT NOT NULL DEFAULT '',
          whatsapp_number TEXT NOT NULL DEFAULT '',
          paired_phones_json TEXT NOT NULL DEFAULT '[]',
          plan_tier TEXT NOT NULL DEFAULT 'free',
          connection_status TEXT NOT NULL DEFAULT 'disconnected',
          routed_node TEXT NOT NULL DEFAULT '',
          created_at BIGINT NOT NULL,
          updated_at BIGINT NOT NULL
        );
      `);
      await pool.query(`
        CREATE TABLE IF NOT EXISTS alix_cluster_servers (
          scope TEXT PRIMARY KEY,
          worker_urls_json TEXT NOT NULL DEFAULT '[]',
          strategy TEXT NOT NULL DEFAULT 'least_loaded',
          primary_url TEXT NOT NULL DEFAULT '',
          explicit_empty BOOLEAN NOT NULL DEFAULT FALSE,
          updated_at BIGINT NOT NULL
        );
      `);
      await pool.query(`
        CREATE TABLE IF NOT EXISTS alix_wa_sessions (
          scope TEXT NOT NULL DEFAULT 'primary',
          node_scope TEXT NOT NULL DEFAULT 'primary',
          phone TEXT NOT NULL,
          role TEXT NOT NULL DEFAULT 'secondary',
          user_jid TEXT NOT NULL DEFAULT '',
          payload_enc TEXT NOT NULL,
          updated_at BIGINT NOT NULL,
          PRIMARY KEY (scope, node_scope, phone)
        );
      `);
      await pool.query(`
        CREATE TABLE IF NOT EXISTS alix_bot_state (
          scope TEXT NOT NULL DEFAULT 'primary',
          state_key TEXT NOT NULL,
          payload_enc TEXT NOT NULL,
          updated_at BIGINT NOT NULL,
          PRIMARY KEY (scope, state_key)
        );
      `);
      this.schemaReady = true;
      this.incrementalStoreReady = true;
      this.needsSqlSetup = false;
    })();
    try {
      await this.schemaPromise;
    } finally {
      this.schemaPromise = null;
    }
  }

  private async restRequest<T = any>(
    cfg: SupabaseVaultConfig,
    relPath: string,
    init?: RequestInit
  ): Promise<{ ok: boolean; status: number; data: T | null; missingTable: boolean; errorText: string }> {
    if (!cfg.restUrl || !cfg.serviceRoleKey) {
      return { ok: false, status: 0, data: null, missingTable: false, errorText: 'REST not configured' };
    }
    const url = `${cfg.restUrl}/rest/v1/${relPath}`;
    const res = await fetch(url, {
      ...init,
      headers: {
        apikey: cfg.serviceRoleKey,
        Authorization: `Bearer ${cfg.serviceRoleKey}`,
        'Content-Type': 'application/json',
        ...(init?.headers || {}),
      },
      signal: AbortSignal.timeout(12_000),
    });
    const text = await res.text().catch(() => '');
    if (!res.ok) {
      const missingTable =
        res.status === 404 ||
        /relation .* does not exist|PGRST205|Could not find the table/i.test(text);
      return {
        ok: false,
        status: res.status,
        data: null,
        missingTable,
        errorText: text.slice(0, 180),
      };
    }
    let parsed: any = null;
    if (text.trim()) {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = null;
      }
    }
    return { ok: true, status: res.status, data: parsed as T, missingTable: false, errorText: '' };
  }

  public async pullBotAccounts(env: NodeJS.ProcessEnv = process.env): Promise<{
    ok: boolean;
    snapshotJson: string | null;
    userCount: number;
    updatedAt: number;
  }> {
    const cfg = getSupabaseVaultConfig(env);
    if (!cfg.configured) {
      this.lastAccountsPullFailed = false;
      return { ok: true, snapshotJson: null, userCount: 0, updatedAt: 0 };
    }

    let lastErr: unknown = null;

    if (cfg.dbUrl) {
      try {
        const pool = this.getOrCreatePool(cfg.dbUrl);
        await this.ensurePostgresSchema(pool);
        const res = await pool.query<{
          snapshot_json: string;
          user_count: number;
          updated_at: string | number;
        }>(
          'SELECT snapshot_json, user_count, updated_at FROM alix_bot_accounts_vault WHERE scope = $1 LIMIT 1',
          [cfg.scope]
        );
        this.lastAccountsPullAt = Date.now();
        this.lastAccountsPullFailed = false;
        this.lastError = null;
        this.needsSqlSetup = false;
        const row = res.rows[0];
        if (!row?.snapshot_json) {
          return { ok: true, snapshotJson: null, userCount: 0, updatedAt: 0 };
        }
        const cnt = countTenantUsersInSnapshot(row.snapshot_json);
        this.lastKnownAccountCount = cnt;
        this.lastAccountsSnapshotHash = crypto
          .createHash('sha256')
          .update(row.snapshot_json, 'utf8')
          .digest('hex');
        return {
          ok: true,
          snapshotJson: row.snapshot_json,
          userCount: cnt,
          updatedAt: Number(row.updated_at || 0),
        };
      } catch (err) {
        lastErr = err;
        this.lastError = sanitizeSupabaseError(err);
      }
    }

    if (cfg.restUrl && cfg.serviceRoleKey) {
      try {
        const res = await this.restRequest<Array<{
          snapshot_json?: string;
          user_count?: number;
          updated_at?: number;
        }>>(
          cfg,
          `alix_bot_accounts_vault?scope=eq.${encodeURIComponent(cfg.scope)}&select=snapshot_json,user_count,updated_at&limit=1`,
          { method: 'GET' }
        );
        if (res.ok) {
          this.lastAccountsPullAt = Date.now();
          this.lastAccountsPullFailed = false;
          this.lastError = null;
          this.needsSqlSetup = false;
          const row = Array.isArray(res.data) ? res.data[0] : null;
          if (!row?.snapshot_json) {
            return { ok: true, snapshotJson: null, userCount: 0, updatedAt: 0 };
          }
          const cnt = countTenantUsersInSnapshot(row.snapshot_json);
          this.lastKnownAccountCount = cnt;
          this.lastAccountsSnapshotHash = crypto
            .createHash('sha256')
            .update(row.snapshot_json, 'utf8')
            .digest('hex');
          return {
            ok: true,
            snapshotJson: row.snapshot_json,
            userCount: cnt,
            updatedAt: Number(row.updated_at || 0),
          };
        }
        if (res.missingTable) {
          this.needsSqlSetup = true;
        }
        lastErr = new Error(res.errorText || `Supabase REST HTTP ${res.status}`);
      } catch (err) {
        lastErr = err;
      }
    }

    this.lastAccountsPullFailed = true;
    this.lastError = sanitizeSupabaseError(lastErr);
    return { ok: false, snapshotJson: null, userCount: 0, updatedAt: 0 };
  }

  public async pushBotAccounts(
    localSnapshotJson: string,
    options?: {
      allowDeletion?: boolean;
      writerNode?: string;
      env?: NodeJS.ProcessEnv;
    }
  ): Promise<{ ok: boolean; mergedSnapshotJson: string; userCount: number }> {
    const env = options?.env || process.env;
    const cfg = getSupabaseVaultConfig(env);
    if (!cfg.configured) {
      return {
        ok: false,
        mergedSnapshotJson: localSnapshotJson,
        userCount: countTenantUsersInSnapshot(localSnapshotJson),
      };
    }

    return await this.enqueueWrite(async () => {
      // Fast-path RAM guard: if local snapshot is byte-for-byte identical to the last
      // confirmed pulled/pushed snapshot and no deletion was requested, skip pulling
      // and re-uploading a 78MB JSON payload over HTTP/Postgres.
      const localHash = crypto.createHash('sha256').update(localSnapshotJson, 'utf8').digest('hex');
      if (
        !options?.allowDeletion &&
        !this.lastAccountsPullFailed &&
        this.lastAccountsSnapshotHash &&
        this.lastAccountsSnapshotHash === localHash
      ) {
        const userCount =
          this.lastKnownAccountCount > 0
            ? this.lastKnownAccountCount
            : countTenantUsersInSnapshot(localSnapshotJson);
        return { ok: true, mergedSnapshotJson: localSnapshotJson, userCount };
      }

      // Read-Before-Write non-destructive merge so a fresh/restarted dyno NEVER erases Supabase users.
      // CRITICAL ANTI-WIPE GUARD: If pre-write read verification fails (!pulled.ok), ALWAYS abort
      // so a restarted dyno with 1 new signup can NEVER overwrite 12+ existing Bot Creator accounts!
      const pulled = await this.pullBotAccounts(env);
      if (!pulled.ok) {
        return {
          ok: false,
          mergedSnapshotJson: localSnapshotJson,
          userCount: countTenantUsersInSnapshot(localSnapshotJson),
        };
      }

      const identicalToRemote = Boolean(pulled.snapshotJson && pulled.snapshotJson === localSnapshotJson);
      const mergedJson = identicalToRemote
        ? localSnapshotJson
        : pulled.snapshotJson
        ? mergeTenantPlatformSnapshotJson(pulled.snapshotJson, localSnapshotJson, {
            allowDeletion: Boolean(options?.allowDeletion),
          })
        : localSnapshotJson;
      // Release pulled string early so V8 can reclaim it before Postgres/REST network I/O
      const pulledUserCount = pulled.userCount;
      pulled.snapshotJson = null;

      const userCount = identicalToRemote ? pulledUserCount : countTenantUsersInSnapshot(mergedJson);
      if (pulledUserCount > 0 && userCount === 0 && !options?.allowDeletion) {
        return { ok: false, mergedSnapshotJson: mergedJson, userCount: pulledUserCount };
      }

      const mergedHash = crypto.createHash('sha256').update(mergedJson, 'utf8').digest('hex');
      if (identicalToRemote && this.lastAccountsPushAt && this.lastAccountsSnapshotHash === mergedHash) {
        this.lastKnownAccountCount = userCount;
        return { ok: true, mergedSnapshotJson: mergedJson, userCount };
      }

      const now = Date.now();
      const writerNode = String(options?.writerNode || env.HEROKU_APP_NAME || 'primary').slice(0, 120);
      const rows = buildNormalizedCreatorRowsFromSnapshot(mergedJson, cfg.scope);

      let lastErr: unknown = null;

      if (cfg.dbUrl) {
        try {
          const pool = this.getOrCreatePool(cfg.dbUrl);
          await this.ensurePostgresSchema(pool);
          const client = await pool.connect();
          try {
            await client.query('BEGIN');
            await client.query(
              `INSERT INTO alix_bot_accounts_vault (scope, snapshot_json, user_count, updated_at, writer_node)
               VALUES ($1, $2, $3, $4, $5)
               ON CONFLICT (scope) DO UPDATE SET
                 snapshot_json = EXCLUDED.snapshot_json,
                 user_count = EXCLUDED.user_count,
                 updated_at = EXCLUDED.updated_at,
                 writer_node = EXCLUDED.writer_node`,
              [cfg.scope, mergedJson, userCount, now, writerNode]
            );

            for (const r of rows) {
              await client.query(
                `INSERT INTO alix_bot_creator_users (
                  id, scope, username, email, bot_name, custom_slug, whatsapp_number,
                  paired_phones_json, plan_tier, connection_status, routed_node, created_at, updated_at
                ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
                ON CONFLICT (id) DO UPDATE SET
                  scope = EXCLUDED.scope,
                  username = EXCLUDED.username,
                  email = EXCLUDED.email,
                  bot_name = EXCLUDED.bot_name,
                  custom_slug = EXCLUDED.custom_slug,
                  whatsapp_number = EXCLUDED.whatsapp_number,
                  paired_phones_json = EXCLUDED.paired_phones_json,
                  plan_tier = EXCLUDED.plan_tier,
                  connection_status = EXCLUDED.connection_status,
                  routed_node = EXCLUDED.routed_node,
                  updated_at = EXCLUDED.updated_at`,
                [
                  r.id,
                  r.scope,
                  r.username,
                  r.email,
                  r.bot_name,
                  r.custom_slug,
                  r.whatsapp_number,
                  r.paired_phones_json,
                  r.plan_tier,
                  r.connection_status,
                  r.routed_node,
                  r.created_at,
                  r.updated_at,
                ]
              );
            }

            if (options?.allowDeletion) {
              const activeIds = rows.map((r) => r.id);
              if (activeIds.length === 0) {
                await client.query('DELETE FROM alix_bot_creator_users WHERE scope = $1', [cfg.scope]);
              } else {
                await client.query(
                  'DELETE FROM alix_bot_creator_users WHERE scope = $1 AND NOT (id = ANY($2::text[]))',
                  [cfg.scope, activeIds]
                );
              }
            }

            await client.query('COMMIT');
          } catch (txErr) {
            await client.query('ROLLBACK').catch(() => {});
            throw txErr;
          } finally {
            client.release();
          }

          this.lastAccountsPushAt = now;
          this.lastAccountsSnapshotHash = mergedHash;
          this.lastKnownAccountCount = userCount;
          this.lastError = null;
          this.needsSqlSetup = false;
          return { ok: true, mergedSnapshotJson: mergedJson, userCount };
        } catch (err) {
          lastErr = err;
          this.lastError = sanitizeSupabaseError(err);
        }
      }

      if (cfg.restUrl && cfg.serviceRoleKey) {
        try {
          const vaultRes = await this.restRequest(cfg, 'alix_bot_accounts_vault?on_conflict=scope', {
            method: 'POST',
            headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
            body: JSON.stringify([
              {
                scope: cfg.scope,
                snapshot_json: mergedJson,
                user_count: userCount,
                updated_at: now,
                writer_node: writerNode,
              },
            ]),
          });
          if (vaultRes.ok) {
            if (rows.length > 0) {
              await this.restRequest(cfg, 'alix_bot_creator_users?on_conflict=id', {
                method: 'POST',
                headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
                body: JSON.stringify(rows),
              }).catch(() => {});
            }
            this.lastAccountsPushAt = now;
            this.lastAccountsSnapshotHash = mergedHash;
            this.lastKnownAccountCount = userCount;
            this.lastError = null;
            this.needsSqlSetup = false;
            return { ok: true, mergedSnapshotJson: mergedJson, userCount };
          }
          if (vaultRes.missingTable) {
            this.needsSqlSetup = true;
          }
          lastErr = new Error(vaultRes.errorText || `Supabase REST HTTP ${vaultRes.status}`);
        } catch (err) {
          lastErr = err;
        }
      }

      this.lastError = sanitizeSupabaseError(lastErr);
      return { ok: false, mergedSnapshotJson: mergedJson, userCount };
    });
  }

  public async pullClusterServers(env: NodeJS.ProcessEnv = process.env): Promise<{
    ok: boolean;
    state: SupabaseClusterServersState | null;
  }> {
    const cfg = getSupabaseVaultConfig(env);
    if (!cfg.configured) {
      this.lastClusterPullFailed = false;
      return { ok: true, state: null };
    }

    let lastErr: unknown = null;

    if (cfg.dbUrl) {
      try {
        const pool = this.getOrCreatePool(cfg.dbUrl);
        await this.ensurePostgresSchema(pool);
        const res = await pool.query<{
          worker_urls_json: string;
          strategy: string;
          primary_url: string;
          explicit_empty: boolean;
          updated_at: string | number;
        }>(
          'SELECT worker_urls_json, strategy, primary_url, explicit_empty, updated_at FROM alix_cluster_servers WHERE scope = $1 LIMIT 1',
          [cfg.scope]
        );
        this.lastServersPullAt = Date.now();
        this.lastClusterPullFailed = false;
        this.lastError = null;
        this.needsSqlSetup = false;
        const row = res.rows[0];
        if (!row) {
          return { ok: true, state: null };
        }
        let parsedUrls: string[] = [];
        try {
          const arr = JSON.parse(row.worker_urls_json || '[]');
          if (Array.isArray(arr)) parsedUrls = normalizeServerUrlsList(arr);
        } catch {}
        this.lastKnownServerCount = parsedUrls.length;
        return {
          ok: true,
          state: {
            workerUrls: parsedUrls,
            strategy: row.strategy === 'fill_local_first' ? 'fill_local_first' : 'least_loaded',
            primaryUrl: String(row.primary_url || ''),
            explicitEmpty: Boolean(row.explicit_empty),
            updatedAt: Number(row.updated_at || 0),
          },
        };
      } catch (err) {
        lastErr = err;
        this.lastError = sanitizeSupabaseError(err);
      }
    }

    if (cfg.restUrl && cfg.serviceRoleKey) {
      try {
        const res = await this.restRequest<Array<{
          worker_urls_json?: string;
          strategy?: string;
          primary_url?: string;
          explicit_empty?: boolean;
          updated_at?: number;
        }>>(
          cfg,
          `alix_cluster_servers?scope=eq.${encodeURIComponent(cfg.scope)}&select=worker_urls_json,strategy,primary_url,explicit_empty,updated_at&limit=1`,
          { method: 'GET' }
        );
        if (res.ok) {
          this.lastServersPullAt = Date.now();
          this.lastClusterPullFailed = false;
          this.lastError = null;
          this.needsSqlSetup = false;
          const row = Array.isArray(res.data) ? res.data[0] : null;
          if (!row) {
            return { ok: true, state: null };
          }
          let parsedUrls: string[] = [];
          try {
            const arr = JSON.parse(row.worker_urls_json || '[]');
            if (Array.isArray(arr)) parsedUrls = normalizeServerUrlsList(arr);
          } catch {}
          this.lastKnownServerCount = parsedUrls.length;
          return {
            ok: true,
            state: {
              workerUrls: parsedUrls,
              strategy: row.strategy === 'fill_local_first' ? 'fill_local_first' : 'least_loaded',
              primaryUrl: String(row.primary_url || ''),
              explicitEmpty: Boolean(row.explicit_empty),
              updatedAt: Number(row.updated_at || 0),
            },
          };
        }
        if (res.missingTable) {
          this.needsSqlSetup = true;
        }
        lastErr = new Error(res.errorText || `Supabase REST HTTP ${res.status}`);
      } catch (err) {
        lastErr = err;
      }
    }

    this.lastClusterPullFailed = true;
    this.lastError = sanitizeSupabaseError(lastErr);
    return { ok: false, state: null };
  }

  public async pushClusterServers(
    localState: SupabaseClusterServersState,
    options?: {
      allowEmptyOverwrite?: boolean;
      explicitlyRemovedUrls?: Iterable<string>;
      env?: NodeJS.ProcessEnv;
    }
  ): Promise<{ ok: boolean; mergedState: SupabaseClusterServersState }> {
    const env = options?.env || process.env;
    const cfg = getSupabaseVaultConfig(env);
    if (!cfg.configured) {
      return { ok: false, mergedState: localState };
    }

    return await this.enqueueWrite(async () => {
      // CRITICAL ANTI-WIPE GUARD: If pre-write read verification fails (!pulled.ok), ALWAYS abort
      // so a restarted dyno with 1 local server can NEVER overwrite all 9+ saved Heroku worker servers!
      const pulled = await this.pullClusterServers(env);
      if (!pulled.ok) {
        return { ok: false, mergedState: localState };
      }

      const merged = mergeClusterServerStates(localState, pulled.state, {
        allowEmptyOverwrite: options?.allowEmptyOverwrite,
        explicitlyRemovedUrls: options?.explicitlyRemovedUrls,
      });

      const urlsJson = JSON.stringify(merged.workerUrls);
      const now = Date.now();
      let lastErr: unknown = null;

      if (cfg.dbUrl) {
        try {
          const pool = this.getOrCreatePool(cfg.dbUrl);
          await this.ensurePostgresSchema(pool);
          await pool.query(
            `INSERT INTO alix_cluster_servers (scope, worker_urls_json, strategy, primary_url, explicit_empty, updated_at)
             VALUES ($1, $2, $3, $4, $5, $6)
             ON CONFLICT (scope) DO UPDATE SET
               worker_urls_json = EXCLUDED.worker_urls_json,
               strategy = EXCLUDED.strategy,
               primary_url = EXCLUDED.primary_url,
               explicit_empty = EXCLUDED.explicit_empty,
               updated_at = EXCLUDED.updated_at`,
            [
              cfg.scope,
              urlsJson,
              merged.strategy,
              merged.primaryUrl,
              Boolean(merged.explicitEmpty),
              now,
            ]
          );
          this.lastServersPushAt = now;
          this.lastKnownServerCount = merged.workerUrls.length;
          this.lastError = null;
          this.needsSqlSetup = false;
          return { ok: true, mergedState: merged };
        } catch (err) {
          lastErr = err;
          this.lastError = sanitizeSupabaseError(err);
        }
      }

      if (cfg.restUrl && cfg.serviceRoleKey) {
        try {
          const res = await this.restRequest(cfg, 'alix_cluster_servers?on_conflict=scope', {
            method: 'POST',
            headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
            body: JSON.stringify([
              {
                scope: cfg.scope,
                worker_urls_json: urlsJson,
                strategy: merged.strategy,
                primary_url: merged.primaryUrl,
                explicit_empty: Boolean(merged.explicitEmpty),
                updated_at: now,
              },
            ]),
          });
          if (res.ok) {
            this.lastServersPushAt = now;
            this.lastKnownServerCount = merged.workerUrls.length;
            this.lastError = null;
            this.needsSqlSetup = false;
            return { ok: true, mergedState: merged };
          }
          if (res.missingTable) {
            this.needsSqlSetup = true;
          }
          lastErr = new Error(res.errorText || `Supabase REST HTTP ${res.status}`);
        } catch (err) {
          lastErr = err;
        }
      }

      this.lastError = sanitizeSupabaseError(lastErr);
      return { ok: false, mergedState: merged };
    });
  }

  public async testConnection(env: NodeJS.ProcessEnv = process.env): Promise<SupabaseHealthProbeResult> {
    const cfg = getSupabaseVaultConfig(env);
    if (!cfg.configured) {
      return {
        ...this.getStatus(env),
        connected: false,
        latencyMs: null,
        tablesReady: false,
        setupSql: null,
        lastError:
          'Set SUPABASE_DB_URL (or DATABASE_URL) and/or SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY in Heroku Config Vars.',
      };
    }

    const startedAt = Date.now();
    const [accountsRes, serversRes] = await Promise.all([
      this.pullBotAccounts(env),
      this.pullClusterServers(env),
    ]);
    if (accountsRes.ok) {
      await this.pullAllBotStateRows(env).catch(() => null);
    }
    const latencyMs = Date.now() - startedAt;
    const connected = Boolean(accountsRes.ok && serversRes.ok);

    return {
      ...this.getStatus(env),
      connected,
      latencyMs,
      accountCount: accountsRes.ok ? accountsRes.userCount : this.lastKnownAccountCount,
      serverCount: serversRes.ok && serversRes.state ? serversRes.state.workerUrls.length : this.lastKnownServerCount,
      tablesReady: connected && !this.needsSqlSetup,
      setupSql: this.needsSqlSetup ? SUPABASE_SETUP_SQL : null,
    };
  }

  /**
   * Lightweight O(1) per-session upsert: encrypts and writes ONLY this single WhatsApp number's
   * essential auth files (~5-25KB) instead of re-serializing a giant multi-MB cluster monolith.
   */
  public async upsertSessionRow(
    nodeScopeRaw: string,
    entry: VaultSessionEntry,
    env: NodeJS.ProcessEnv = process.env
  ): Promise<boolean> {
    const cfg = getSupabaseVaultConfig(env);
    const cleanPhone = String(entry?.phone || '').replace(/\D/g, '');
    if (!cfg.configured || !cleanPhone || !entry?.files?.['creds.json']) {
      return false;
    }

    const nodeScope = sanitizeNodeScope(nodeScopeRaw);
    const cacheKey = `${cfg.scope}:${nodeScope}:${cleanPhone}`;
    const payloadObj = {
      phone: cleanPhone,
      role: entry.role === 'primary' ? 'primary' : 'secondary',
      userJid: entry.userJid || `${cleanPhone}@s.whatsapp.net`,
      files: entry.files,
      updatedAt: Number(entry.updatedAt || Date.now()),
    };
    const contentHash = crypto
      .createHash('sha256')
      .update(JSON.stringify(payloadObj.files), 'utf8')
      .update(`:${payloadObj.role}:${payloadObj.userJid}`)
      .digest('hex');
    if (this.lastSessionHashes.get(cacheKey) === contentHash) {
      return true;
    }

    const payloadEnc = encryptSupabaseRowPayload(payloadObj, env);
    const now = Date.now();
    let lastErr: unknown = null;

    if (cfg.dbUrl) {
      try {
        const pool = this.getOrCreatePool(cfg.dbUrl);
        await this.ensurePostgresSchema(pool);
        await pool.query(
          `INSERT INTO alix_wa_sessions (scope, node_scope, phone, role, user_jid, payload_enc, updated_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7)
           ON CONFLICT (scope, node_scope, phone) DO UPDATE SET
             role = EXCLUDED.role,
             user_jid = EXCLUDED.user_jid,
             payload_enc = EXCLUDED.payload_enc,
             updated_at = EXCLUDED.updated_at`,
          [cfg.scope, nodeScope, cleanPhone, payloadObj.role, payloadObj.userJid, payloadEnc, now]
        );
        this.lastSessionHashes.set(cacheKey, contentHash);
        this.trackNodeSessionPhone(nodeScope, cleanPhone, true);
        this.incrementalStoreReady = true;
        this.lastIncrementalSyncAt = now;
        this.lastError = null;
        return true;
      } catch (err) {
        lastErr = err;
        this.lastError = sanitizeSupabaseError(err);
      }
    }

    if (cfg.restUrl && cfg.serviceRoleKey) {
      try {
        if (!this.useFallbackForSessions) {
          const res = await this.restRequest(cfg, 'alix_wa_sessions?on_conflict=scope,node_scope,phone', {
            method: 'POST',
            headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
            body: JSON.stringify([
              {
                scope: cfg.scope,
                node_scope: nodeScope,
                phone: cleanPhone,
                role: payloadObj.role,
                user_jid: payloadObj.userJid,
                payload_enc: payloadEnc,
                updated_at: now,
              },
            ]),
          });
          if (res.ok) {
            this.lastSessionHashes.set(cacheKey, contentHash);
            this.trackNodeSessionPhone(nodeScope, cleanPhone, true);
            this.incrementalStoreReady = true;
            this.lastIncrementalSyncAt = now;
            this.lastError = null;
            return true;
          }
          if (res.missingTable) {
            this.useFallbackForSessions = true;
          } else {
            lastErr = new Error(res.errorText || `Supabase REST HTTP ${res.status}`);
          }
        }

        if (this.useFallbackForSessions) {
          const fbScope = buildFallbackSessionScopeKey(cfg.scope, nodeScope, cleanPhone);
          const fbRes = await this.restRequest(cfg, 'alix_bot_accounts_vault?on_conflict=scope', {
            method: 'POST',
            headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
            body: JSON.stringify([
              {
                scope: fbScope,
                snapshot_json: payloadEnc,
                user_count: payloadObj.role === 'primary' ? 1 : 0,
                updated_at: now,
                writer_node: `${nodeScope}:${cleanPhone}`.slice(0, 120),
              },
            ]),
          });
          if (fbRes.ok) {
            this.lastSessionHashes.set(cacheKey, contentHash);
            this.trackNodeSessionPhone(nodeScope, cleanPhone, true);
            this.incrementalStoreReady = true;
            this.incrementalFallbackActive = true;
            this.needsSqlSetup = false;
            this.lastIncrementalSyncAt = now;
            this.lastError = null;
            return true;
          }
          if (fbRes.missingTable) {
            this.incrementalStoreReady = false;
            this.needsSqlSetup = true;
          }
          lastErr = new Error(fbRes.errorText || `Supabase REST HTTP ${fbRes.status}`);
        }
      } catch (err) {
        lastErr = err;
      }
    }

    if (lastErr) {
      this.lastError = sanitizeSupabaseError(lastErr);
    }
    return false;
  }

  /**
   * Lightweight O(1) single-session delete when a WhatsApp number logs out or is manually purged.
   */
  public async deleteSessionRow(
    nodeScopeRaw: string,
    phoneRaw: string,
    env: NodeJS.ProcessEnv = process.env
  ): Promise<boolean> {
    const cfg = getSupabaseVaultConfig(env);
    const cleanPhone = String(phoneRaw || '').replace(/\D/g, '');
    if (!cfg.configured || !cleanPhone) return false;

    const nodeScope = sanitizeNodeScope(nodeScopeRaw);
    const cacheKey = `${cfg.scope}:${nodeScope}:${cleanPhone}`;
    this.lastSessionHashes.delete(cacheKey);
    let lastErr: unknown = null;

    if (cfg.dbUrl) {
      try {
        const pool = this.getOrCreatePool(cfg.dbUrl);
        await this.ensurePostgresSchema(pool);
        await pool.query(
          'DELETE FROM alix_wa_sessions WHERE scope = $1 AND node_scope = $2 AND phone = $3',
          [cfg.scope, nodeScope, cleanPhone]
        );
        this.trackNodeSessionPhone(nodeScope, cleanPhone, false);
        this.incrementalStoreReady = true;
        this.lastIncrementalSyncAt = Date.now();
        return true;
      } catch (err) {
        lastErr = err;
        this.lastError = sanitizeSupabaseError(err);
      }
    }

    if (cfg.restUrl && cfg.serviceRoleKey) {
      try {
        if (!this.useFallbackForSessions) {
          const res = await this.restRequest(
            cfg,
            `alix_wa_sessions?scope=eq.${encodeURIComponent(cfg.scope)}&node_scope=eq.${encodeURIComponent(nodeScope)}&phone=eq.${encodeURIComponent(cleanPhone)}`,
            { method: 'DELETE', headers: { Prefer: 'return=minimal' } }
          );
          if (res.ok) {
            this.trackNodeSessionPhone(nodeScope, cleanPhone, false);
            this.incrementalStoreReady = true;
            this.lastIncrementalSyncAt = Date.now();
            this.lastError = null;
            return true;
          }
          if (res.missingTable) {
            this.useFallbackForSessions = true;
          } else {
            lastErr = new Error(res.errorText || `Supabase REST HTTP ${res.status}`);
          }
        }

        if (this.useFallbackForSessions) {
          const fbScope = buildFallbackSessionScopeKey(cfg.scope, nodeScope, cleanPhone);
          const fbRes = await this.restRequest(
            cfg,
            `alix_bot_accounts_vault?scope=eq.${encodeURIComponent(fbScope)}`,
            { method: 'DELETE', headers: { Prefer: 'return=minimal' } }
          );
          if (fbRes.ok) {
            this.trackNodeSessionPhone(nodeScope, cleanPhone, false);
            this.incrementalStoreReady = true;
            this.incrementalFallbackActive = true;
            this.lastIncrementalSyncAt = Date.now();
            this.lastError = null;
            return true;
          }
          if (fbRes.missingTable) {
            this.incrementalStoreReady = false;
            this.needsSqlSetup = true;
          }
          lastErr = new Error(fbRes.errorText || `Supabase REST HTTP ${fbRes.status}`);
        }
      } catch (err) {
        lastErr = err;
      }
    }

    if (lastErr) {
      this.lastError = sanitizeSupabaseError(lastErr);
    }
    return false;
  }

  /**
   * Pulls ONLY this server node's WhatsApp sessions directly from `alix_wa_sessions`
   * (typically ~100KB total instead of pulling a multi-MB 10-server monolith).
   */
  public async pullNodeSessions(
    nodeScopeRaw: string,
    env: NodeJS.ProcessEnv = process.env
  ): Promise<{
    ok: boolean;
    tableReady: boolean;
    sessions: Record<string, VaultSessionEntry>;
    primaryPhone: string | null;
  }> {
    const cfg = getSupabaseVaultConfig(env);
    if (!cfg.configured) {
      return { ok: true, tableReady: false, sessions: {}, primaryPhone: null };
    }

    const nodeScope = sanitizeNodeScope(nodeScopeRaw);
    const decodeRows = (
      rows: Array<{
        phone?: string;
        role?: string;
        user_jid?: string;
        payload_enc?: string;
        updated_at?: string | number;
      }>
    ) => {
      const sessions: Record<string, VaultSessionEntry> = {};
      let primaryPhone: string | null = null;
      let decryptFailures = 0;
      for (const row of rows) {
        const cleanPhone = String(row.phone || '').replace(/\D/g, '');
        if (!cleanPhone || !row.payload_enc) continue;
        const decoded = decryptSupabaseRowPayload<{
          phone?: string;
          role?: 'primary' | 'secondary';
          userJid?: string;
          files?: Record<string, string>;
          updatedAt?: number;
        }>(row.payload_enc, env);
        if (!decoded?.files || typeof decoded.files !== 'object' || !decoded.files['creds.json']) {
          decryptFailures++;
          continue;
        }
        const role: 'primary' | 'secondary' =
          row.role === 'primary' || decoded.role === 'primary' ? 'primary' : 'secondary';
        const userJid = String(row.user_jid || decoded.userJid || `${cleanPhone}@s.whatsapp.net`);
        const updatedAt = Number(row.updated_at || decoded.updatedAt || Date.now());
        sessions[cleanPhone] = {
          phone: cleanPhone,
          role,
          userJid,
          updatedAt,
          files: decoded.files,
        };
        if (role === 'primary' && !primaryPhone) {
          primaryPhone = cleanPhone;
        }
        const cacheKey = `${cfg.scope}:${nodeScope}:${cleanPhone}`;
        const hash = crypto
          .createHash('sha256')
          .update(JSON.stringify(decoded.files), 'utf8')
          .update(`:${role}:${userJid}`)
          .digest('hex');
        this.lastSessionHashes.set(cacheKey, hash);
      }
      return { sessions, primaryPhone, decryptFailures };
    };

    const finalizeDecodedSessions = (
      parsed: {
        sessions: Record<string, VaultSessionEntry>;
        primaryPhone: string | null;
        decryptFailures: number;
      },
      usedFallback = false
    ) => {
      const decodedKeys = Object.keys(parsed.sessions);
      if (parsed.decryptFailures > 0 && decodedKeys.length === 0) {
        this.lastSessionsPullFailed = true;
        this.lastError = 'Failed to decrypt WhatsApp session row(s) from Supabase Vault.';
        return { ok: false, tableReady: true, sessions: {}, primaryPhone: null };
      }
      if (parsed.decryptFailures > 0) {
        this.lastSessionsPullFailed = true;
        for (const p of decodedKeys) {
          this.trackNodeSessionPhone(nodeScope, p, true);
        }
      } else {
        this.lastSessionsPullFailed = false;
        this.replaceNodeSessionPhones(nodeScope, decodedKeys);
        this.lastError = null;
      }
      this.incrementalStoreReady = true;
      if (usedFallback) {
        this.incrementalFallbackActive = true;
        this.needsSqlSetup = false;
      }
      this.lastIncrementalSyncAt = Date.now();
      return {
        ok: true,
        tableReady: true,
        sessions: parsed.sessions,
        primaryPhone: parsed.primaryPhone,
      };
    };

    let lastErr: unknown = null;

    if (cfg.dbUrl) {
      try {
        const pool = this.getOrCreatePool(cfg.dbUrl);
        await this.ensurePostgresSchema(pool);
        const res = await pool.query<{
          phone: string;
          role: string;
          user_jid: string;
          payload_enc: string;
          updated_at: string | number;
        }>(
          'SELECT phone, role, user_jid, payload_enc, updated_at FROM alix_wa_sessions WHERE scope = $1 AND node_scope = $2 ORDER BY updated_at DESC',
          [cfg.scope, nodeScope]
        );
        const parsed = decodeRows(res.rows);
        return finalizeDecodedSessions(parsed, false);
      } catch (err) {
        lastErr = err;
        this.lastError = sanitizeSupabaseError(err);
      }
    }

    if (cfg.restUrl && cfg.serviceRoleKey) {
      try {
        if (!this.useFallbackForSessions) {
          const res = await this.restRequest<
            Array<{
              phone?: string;
              role?: string;
              user_jid?: string;
              payload_enc?: string;
              updated_at?: number;
            }>
          >(
            cfg,
            `alix_wa_sessions?scope=eq.${encodeURIComponent(cfg.scope)}&node_scope=eq.${encodeURIComponent(nodeScope)}&select=phone,role,user_jid,payload_enc,updated_at`,
            { method: 'GET' }
          );
          if (res.ok) {
            const parsed = decodeRows(Array.isArray(res.data) ? res.data : []);
            return finalizeDecodedSessions(parsed, false);
          }
          if (res.missingTable) {
            this.useFallbackForSessions = true;
          } else {
            lastErr = new Error(res.errorText || `Supabase REST HTTP ${res.status}`);
          }
        }

        if (this.useFallbackForSessions) {
          const prefix = buildFallbackSessionScopePrefix(cfg.scope, nodeScope);
          const fbRes = await this.restRequest<
            Array<{
              scope?: string;
              snapshot_json?: string;
              user_count?: number;
              updated_at?: number;
            }>
          >(
            cfg,
            `alix_bot_accounts_vault?scope=like.${encodeURIComponent(`${prefix}*`)}&select=scope,snapshot_json,user_count,updated_at`,
            { method: 'GET' }
          );
          if (fbRes.ok) {
            const mapped = (Array.isArray(fbRes.data) ? fbRes.data : [])
              .filter((r) => typeof r.scope === 'string' && r.scope.startsWith(prefix))
              .map((r) => ({
                phone: String(r.scope || '').slice(prefix.length).replace(/\D/g, ''),
                role: Number(r.user_count) === 1 ? 'primary' : 'secondary',
                payload_enc: r.snapshot_json,
                updated_at: r.updated_at,
              }));
            const parsed = decodeRows(mapped);
            return finalizeDecodedSessions(parsed, true);
          }
          if (fbRes.missingTable) {
            this.incrementalStoreReady = false;
            this.needsSqlSetup = true;
            this.lastSessionsPullFailed = false;
            return { ok: true, tableReady: false, sessions: {}, primaryPhone: null };
          }
          lastErr = new Error(fbRes.errorText || `Supabase REST HTTP ${fbRes.status}`);
        }
      } catch (err) {
        lastErr = err;
      }
    }

    if (lastErr) {
      this.lastError = sanitizeSupabaseError(lastErr);
    }
    this.lastSessionsPullFailed = true;
    return { ok: false, tableReady: false, sessions: {}, primaryPhone: null };
  }

  /**
   * Lightweight independent upsert for small bot state rows (`bot_settings`, `commands_snapshot`, `auto_joins`).
   * Deduplicates via SHA-256 hash so unchanged rows skip DB writes completely.
   */
  public async upsertBotStateRow(
    stateKey: SupabaseBotStateKey,
    payloadObj: unknown,
    env: NodeJS.ProcessEnv = process.env
  ): Promise<boolean> {
    const cfg = getSupabaseVaultConfig(env);
    if (!cfg.configured || !payloadObj || typeof payloadObj !== 'object') return false;

    // Hash stable payload (ignoring ephemeral updatedAt so identical data skips writes)
    const { updatedAt: _ignoreTs, ...stableForHash } = payloadObj as Record<string, unknown>;
    const hash = crypto.createHash('sha256').update(JSON.stringify(stableForHash), 'utf8').digest('hex');
    const cacheKey = `${cfg.scope}:${stateKey}`;
    if (this.lastStateHashes.get(cacheKey) === hash) {
      return true;
    }

    const payloadEnc = encryptSupabaseRowPayload(payloadObj, env);
    const now = Date.now();
    let lastErr: unknown = null;

    if (cfg.dbUrl) {
      try {
        const pool = this.getOrCreatePool(cfg.dbUrl);
        await this.ensurePostgresSchema(pool);
        await pool.query(
          `INSERT INTO alix_bot_state (scope, state_key, payload_enc, updated_at)
           VALUES ($1, $2, $3, $4)
           ON CONFLICT (scope, state_key) DO UPDATE SET
             payload_enc = EXCLUDED.payload_enc,
             updated_at = EXCLUDED.updated_at`,
          [cfg.scope, stateKey, payloadEnc, now]
        );
        this.lastStateHashes.set(cacheKey, hash);
        this.incrementalStoreReady = true;
        this.lastIncrementalSyncAt = now;
        return true;
      } catch (err) {
        lastErr = err;
        this.lastError = sanitizeSupabaseError(err);
      }
    }

    if (cfg.restUrl && cfg.serviceRoleKey) {
      try {
        if (!this.useFallbackForState) {
          const res = await this.restRequest(cfg, 'alix_bot_state?on_conflict=scope,state_key', {
            method: 'POST',
            headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
            body: JSON.stringify([
              {
                scope: cfg.scope,
                state_key: stateKey,
                payload_enc: payloadEnc,
                updated_at: now,
              },
            ]),
          });
          if (res.ok) {
            this.lastStateHashes.set(cacheKey, hash);
            this.incrementalStoreReady = true;
            this.lastIncrementalSyncAt = now;
            this.lastError = null;
            return true;
          }
          if (res.missingTable) {
            this.useFallbackForState = true;
          } else {
            lastErr = new Error(res.errorText || `Supabase REST HTTP ${res.status}`);
          }
        }

        if (this.useFallbackForState) {
          const fbScope = buildFallbackStateScopeKey(cfg.scope, stateKey);
          const fbRes = await this.restRequest(cfg, 'alix_bot_accounts_vault?on_conflict=scope', {
            method: 'POST',
            headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
            body: JSON.stringify([
              {
                scope: fbScope,
                snapshot_json: payloadEnc,
                user_count: 0,
                updated_at: now,
                writer_node: stateKey,
              },
            ]),
          });
          if (fbRes.ok) {
            this.lastStateHashes.set(cacheKey, hash);
            this.incrementalStoreReady = true;
            this.incrementalFallbackActive = true;
            this.needsSqlSetup = false;
            this.lastIncrementalSyncAt = now;
            this.lastError = null;
            return true;
          }
          if (fbRes.missingTable) {
            this.incrementalStoreReady = false;
            this.needsSqlSetup = true;
          }
          lastErr = new Error(fbRes.errorText || `Supabase REST HTTP ${fbRes.status}`);
        }
      } catch (err) {
        lastErr = err;
      }
    }

    if (lastErr) {
      this.lastError = sanitizeSupabaseError(lastErr);
    }
    return false;
  }

  /**
   * Pulls all lightweight bot state rows (`bot_settings`, `commands_snapshot`, `auto_joins`, `migration_state`) in one small query.
   */
  public async pullAllBotStateRows(env: NodeJS.ProcessEnv = process.env): Promise<{
    ok: boolean;
    tableReady: boolean;
    botSettings: SupabaseBotSettingsState | null;
    commands: SupabaseCommandsState | null;
    autoJoins: SupabaseAutoJoinsState | null;
    migrationState: SupabaseMigrationState | null;
  }> {
    const cfg = getSupabaseVaultConfig(env);
    if (!cfg.configured) {
      return {
        ok: true,
        tableReady: false,
        botSettings: null,
        commands: null,
        autoJoins: null,
        migrationState: null,
      };
    }

    const decodeStateRows = (
      rows: Array<{ state_key?: string; payload_enc?: string; updated_at?: string | number }>
    ) => {
      let botSettings: SupabaseBotSettingsState | null = null;
      let commands: SupabaseCommandsState | null = null;
      let autoJoins: SupabaseAutoJoinsState | null = null;
      let migrationState: SupabaseMigrationState | null = null;
      let decryptFailures = 0;

      for (const row of rows) {
        const key = String(row.state_key || '') as SupabaseBotStateKey;
        if (!row.payload_enc) continue;
        const decoded = decryptSupabaseRowPayload<any>(row.payload_enc, env);
        if (!decoded || typeof decoded !== 'object') {
          decryptFailures++;
          continue;
        }
        const { updatedAt: _ignore, ...stableForHash } = decoded;
        const hash = crypto.createHash('sha256').update(JSON.stringify(stableForHash), 'utf8').digest('hex');
        this.lastStateHashes.set(`${cfg.scope}:${key}`, hash);

        if (key === 'bot_settings' && decoded.botSettings && typeof decoded.botSettings === 'object') {
          botSettings = decoded as SupabaseBotSettingsState;
        } else if (key === 'commands_snapshot') {
          commands = decoded as SupabaseCommandsState;
        } else if (key === 'auto_joins' && Array.isArray(decoded.autoJoins)) {
          autoJoins = decoded as SupabaseAutoJoinsState;
        } else if (key === 'migration_state' && typeof decoded.githubVaultMigratedV1 === 'boolean') {
          migrationState = decoded as SupabaseMigrationState;
        }
      }
      return { botSettings, commands, autoJoins, migrationState, decryptFailures };
    };

    const finalizeDecodedState = (
      decoded: {
        botSettings: SupabaseBotSettingsState | null;
        commands: SupabaseCommandsState | null;
        autoJoins: SupabaseAutoJoinsState | null;
        migrationState: SupabaseMigrationState | null;
        decryptFailures: number;
      },
      usedFallback = false
    ) => {
      const hasAnyDecoded = Boolean(
        decoded.botSettings || decoded.commands || decoded.autoJoins || decoded.migrationState
      );
      if (decoded.decryptFailures > 0 && !hasAnyDecoded) {
        this.lastStatePullFailed = true;
        this.lastError = 'Failed to decrypt bot state row(s) from Supabase Vault.';
        return {
          ok: false,
          tableReady: true,
          botSettings: null,
          commands: null,
          autoJoins: null,
          migrationState: null,
        };
      }
      if (decoded.decryptFailures > 0) {
        this.lastStatePullFailed = true;
      } else {
        this.lastStatePullFailed = false;
        this.lastError = null;
      }
      this.incrementalStoreReady = true;
      if (usedFallback) {
        this.incrementalFallbackActive = true;
        this.needsSqlSetup = false;
      }
      this.lastIncrementalSyncAt = Date.now();
      return {
        ok: true,
        tableReady: true,
        botSettings: decoded.botSettings,
        commands: decoded.commands,
        autoJoins: decoded.autoJoins,
        migrationState: decoded.migrationState,
      };
    };

    let lastErr: unknown = null;

    if (cfg.dbUrl) {
      try {
        const pool = this.getOrCreatePool(cfg.dbUrl);
        await this.ensurePostgresSchema(pool);
        const res = await pool.query<{
          state_key: string;
          payload_enc: string;
          updated_at: string | number;
        }>('SELECT state_key, payload_enc, updated_at FROM alix_bot_state WHERE scope = $1', [cfg.scope]);
        const decoded = decodeStateRows(res.rows);
        return finalizeDecodedState(decoded, false);
      } catch (err) {
        lastErr = err;
        this.lastError = sanitizeSupabaseError(err);
      }
    }

    if (cfg.restUrl && cfg.serviceRoleKey) {
      try {
        if (!this.useFallbackForState) {
          const res = await this.restRequest<
            Array<{ state_key?: string; payload_enc?: string; updated_at?: number }>
          >(
            cfg,
            `alix_bot_state?scope=eq.${encodeURIComponent(cfg.scope)}&select=state_key,payload_enc,updated_at`,
            { method: 'GET' }
          );
          if (res.ok) {
            const decoded = decodeStateRows(Array.isArray(res.data) ? res.data : []);
            return finalizeDecodedState(decoded, false);
          }
          if (res.missingTable) {
            this.useFallbackForState = true;
          } else {
            lastErr = new Error(res.errorText || `Supabase REST HTTP ${res.status}`);
          }
        }

        if (this.useFallbackForState) {
          const statePrefix = buildFallbackStateScopePrefix(cfg.scope);
          const fbRes = await this.restRequest<
            Array<{ scope?: string; snapshot_json?: string; updated_at?: number; writer_node?: string }>
          >(
            cfg,
            `alix_bot_accounts_vault?scope=like.${encodeURIComponent(`${statePrefix}*`)}&select=scope,snapshot_json,updated_at,writer_node`,
            { method: 'GET' }
          );
          if (fbRes.ok) {
            const mapped = (Array.isArray(fbRes.data) ? fbRes.data : [])
              .filter((r) => typeof r.scope === 'string' && r.scope.startsWith(statePrefix))
              .map((r) => ({
                state_key: String(r.scope || '').slice(statePrefix.length) || r.writer_node || '',
                payload_enc: r.snapshot_json,
                updated_at: r.updated_at,
              }));
            const decoded = decodeStateRows(mapped);
            return finalizeDecodedState(decoded, true);
          }
          if (fbRes.missingTable) {
            this.incrementalStoreReady = false;
            this.needsSqlSetup = true;
            this.lastStatePullFailed = false;
            return {
              ok: true,
              tableReady: false,
              botSettings: null,
              commands: null,
              autoJoins: null,
              migrationState: null,
            };
          }
          lastErr = new Error(fbRes.errorText || `Supabase REST HTTP ${fbRes.status}`);
        }
      } catch (err) {
        lastErr = err;
      }
    }

    if (lastErr) {
      this.lastError = sanitizeSupabaseError(lastErr);
    }
    this.lastStatePullFailed = true;
    return {
      ok: false,
      tableReady: false,
      botSettings: null,
      commands: null,
      autoJoins: null,
      migrationState: null,
    };
  }

  public isIncrementalStoreActive(): boolean {
    return this.incrementalStoreReady;
  }

  public didLastPullFail(): boolean {
    return (
      this.lastAccountsPullFailed ||
      this.lastClusterPullFailed ||
      this.lastSessionsPullFailed ||
      this.lastStatePullFailed
    );
  }

  public getStatus(env: NodeJS.ProcessEnv = process.env): SupabaseVaultStatus {
    const cfg = getSupabaseVaultConfig(env);
    return {
      configured: cfg.configured,
      mode: cfg.mode,
      scope: cfg.scope,
      hostLabel: cfg.hostLabel,
      lastAccountsPushAt: this.lastAccountsPushAt,
      lastAccountsPullAt: this.lastAccountsPullAt,
      lastServersPushAt: this.lastServersPushAt,
      lastServersPullAt: this.lastServersPullAt,
      accountCount: this.lastKnownAccountCount,
      serverCount: this.lastKnownServerCount,
      incrementalStoreActive: this.incrementalStoreReady,
      incrementalFallbackMode: this.incrementalFallbackActive,
      incrementalSessionCount: this.incrementalSessionCount,
      lastIncrementalSyncAt: this.lastIncrementalSyncAt,
      lastError: this.lastError,
      needsSqlSetup: this.needsSqlSetup,
    };
  }

  public async closePool(): Promise<void> {
    if (this.pool) {
      try {
        await this.pool.end();
      } catch {}
      this.pool = null;
      this.poolUrl = null;
      this.schemaReady = false;
    }
  }
}

export const supabaseVault = new SupabaseHybridVault();
