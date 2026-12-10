/**
 * Indestructible Multi-Session Cloud Vault for Render Free Tier & Zero-Downtime Redeploys.
 *
 * Render's free tier wipes local files (`./data/`) on every git push / redeploy.
 * This zero-dependency module packs ALL paired WhatsApp sessions (primary + all secondary users),
 * compresses them with gzip, encrypts them with AES-256-GCM, and mirrors them to whichever
 * persistent cloud backend is configured via environment variables:
 *   1. Upstash Redis REST (`UPSTASH_REDIS_REST_URL` + `UPSTASH_REDIS_REST_TOKEN`)
 *   2. GitHub Private Gist (`GITHUB_TOKEN` + optional `SESSION_GIST_ID`)
 *   3. Custom Cloud KV URL (`SESSION_CLOUD_URL` + optional `SESSION_CLOUD_TOKEN`)
 */
import crypto from 'node:crypto';
import zlib from 'node:zlib';

export interface VaultSessionEntry {
  phone: string;
  role: 'primary' | 'secondary';
  userJid?: string | null;
  updatedAt: number;
  files: Record<string, string>;
}

export interface VaultCommandEntry {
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
}

export interface VaultCategoryEntry {
  name: string;
  description: string;
  created_at: number;
}

export interface VaultAutoJoinEntry {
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
}

export interface WorkerVaultBackupEntry {
  workerUrl: string;
  updatedAt: number;
  sessions: Record<string, VaultSessionEntry>;
  userSettings?: Record<string, string>;
}

export interface MultiSessionVault {
  version: 1;
  updatedAt: number;
  primaryPhone: string | null;
  ownerUrl?: string | null;
  ownerAppName?: string | null;
  knownWorkerUrls?: string[];
  sessions: Record<string, VaultSessionEntry>;
  workerVaults?: Record<string, WorkerVaultBackupEntry>;
  botSettings?: Record<string, string>;
  autoJoins?: VaultAutoJoinEntry[];
  customCommands?: VaultCommandEntry[];
  deletedBuiltInCommands?: string[];
  customCategories?: VaultCategoryEntry[];
  migratedFromGistAt?: number | null;
}

export interface SettingsVault {
  version: 1;
  updatedAt: number;
  ownerUrl?: string | null;
  ownerAppName?: string | null;
  knownWorkerUrls?: string[];
  botSettings: Record<string, string>;
  settingTimestamps?: Record<string, number>;
}

export interface EncryptedVaultEnvelope {
  v: 1;
  alg: 'aes-256-gcm+gzip';
  iv: string;
  tag: string;
  data: string;
  updatedAt: number;
  sessionCount: number;
}

export type CloudVaultProvider = 'upstash' | 'github-gist' | 'custom-url' | 'none';

export type CloudVaultMigrationStatus =
  | 'migrated'
  | 'pending'
  | 'no_legacy_gist'
  | 'failed'
  | 'not_needed';

export interface CloudVaultStatus {
  configured: boolean;
  provider: CloudVaultProvider;
  lastPushAt: number | null;
  lastPullAt: number | null;
  lastRestoredCount: number;
  lastError: string | null;
  gistId?: string | null;
  lastMigratedFrom?: CloudVaultProvider | null;
  lastMigratedAt?: number | null;
  hasLegacyGitHubToken?: boolean;
  migrationStatus?: CloudVaultMigrationStatus;
  migrationMessage?: string | null;
}

const GIST_FILENAME = 'mr-ali-md-session-vault.enc.json';
const GIST_SETTINGS_FILENAME = 'mr-ali-md-settings-vault.enc.json';
const GIST_DESCRIPTION = 'MR ALI MD Multi-Session Encrypted Vault (Auto-Managed)';
const UPSTASH_KEY = 'mr_ali_md:session_vault:v1';
export const DEFAULT_FALLBACK_RENDER_URL = 'https://aligillani-mdbot-50e58574e195.herokuapp.com';

export function resolveExplicitGistId(env: NodeJS.ProcessEnv = process.env): string {
  return (env.SESSION_GIST_ID || env.GITHUB_GIST_ID || '').trim();
}

export function normalizeClusterUrlKey(rawUrl: string | null | undefined): string {
  if (!rawUrl || typeof rawUrl !== 'string') return '';
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';
  const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(withProto);
    return `${parsed.protocol}//${parsed.host}`.toLowerCase().replace(/\/+$/, '');
  } catch {
    return trimmed.toLowerCase().replace(/\/+$/, '');
  }
}

export function getVaultNodeScope(env: NodeJS.ProcessEnv = process.env): string {
  const explicitNs = (env.SESSION_CLOUD_NAMESPACE || env.CLUSTER_NODE_ID || '').trim();
  if (explicitNs) {
    return explicitNs.toLowerCase().replace(/[^a-z0-9._-]+/g, '-').slice(0, 64);
  }
  const isWorkerEnv =
    Boolean(env.PRIMARY_SERVER_URL?.trim()) ||
    env.IS_CLUSTER_WORKER === 'true' ||
    env.IS_CLUSTER_WORKER === '1';
  if (isWorkerEnv) {
    const appHint = (env.HEROKU_APP_NAME || env.APP_URL || '').trim();
    if (appHint) {
      const cleaned = appHint
        .replace(/^https?:\/\//i, '')
        .split('/')[0]
        .toLowerCase()
        .replace(/[^a-z0-9._-]+/g, '-');
      if (cleaned) return `worker-${cleaned.slice(0, 56)}`;
    }
    return 'worker';
  }
  return 'primary';
}

function isEphemeralPreviewOrPlaceholderUrl(rawUrl: string | null | undefined): boolean {
  if (!rawUrl || typeof rawUrl !== 'string') return true;
  const lower = rawUrl.toLowerCase().trim();
  if (!lower) return true;
  return (
    lower.includes('my-live-instance.onrender.com') ||
    lower.includes('alixmd-mo4x.onrender.com') ||
    lower.includes('ali-md-bot.onrender.com') ||
    lower.includes('alixmd-7de8.onrender.com') ||
    lower.includes('ais-dev-') ||
    lower.includes('ais-pre-') ||
    lower.includes('.run.app') ||
    lower.includes('localhost') ||
    lower.includes('127.0.0.1') ||
    lower.includes('example.com') ||
    lower.includes('placeholder')
  );
}

function isPlatformBackendHost(rawUrl: string | null | undefined): boolean {
  const key = normalizeClusterUrlKey(rawUrl);
  if (!key) return false;
  return (
    key.endsWith('.herokuapp.com') ||
    key.endsWith('.onrender.com') ||
    key.endsWith('.railway.app') ||
    key.endsWith('.fly.dev') ||
    key.endsWith('.koyeb.app')
  );
}

export interface CloudVaultPushSafetyInput {
  bootstrapSettled: boolean;
  isShuttingDown: boolean;
  lastPullFailed: boolean;
  isResetting: boolean;
  allowEmptySessions: boolean;
  hasPendingAdminMutation: boolean;
  sessionCount: number;
  workerVaultCount: number;
  hasCommandsOrDeletions: boolean;
}

export interface CloudVaultPushSafetyDecision {
  allowPush: boolean;
  shouldPreserveRemoteSessions: boolean;
  reason: string;
}

/**
 * Pure safety gate preventing a freshly booted, shutting-down, or transiently failed server
 * from overwriting a populated remote Cloud Vault with empty local state or factory defaults.
 */
export function evaluateCloudVaultPushSafety(
  input: CloudVaultPushSafetyInput
): CloudVaultPushSafetyDecision {
  if (!input.bootstrapSettled && !input.isResetting) {
    return {
      allowPush: false,
      shouldPreserveRemoteSessions: false,
      reason: 'bootstrap_not_settled',
    };
  }

  const hasLocalSessionsOrWorkers = input.sessionCount > 0 || input.workerVaultCount > 0;
  const hasExplicitAdminChange = Boolean(input.allowEmptySessions && input.hasPendingAdminMutation);

  if (input.lastPullFailed && !hasLocalSessionsOrWorkers && !input.isResetting) {
    return {
      allowPush: false,
      shouldPreserveRemoteSessions: false,
      reason: 'initial_pull_failed_empty_local',
    };
  }

  if (input.isShuttingDown && !hasLocalSessionsOrWorkers && !input.hasPendingAdminMutation && !input.isResetting) {
    return {
      allowPush: false,
      shouldPreserveRemoteSessions: false,
      reason: 'shutdown_with_empty_local_state',
    };
  }

  if (!hasLocalSessionsOrWorkers && !input.hasCommandsOrDeletions && !hasExplicitAdminChange && !input.isResetting) {
    return {
      allowPush: false,
      shouldPreserveRemoteSessions: false,
      reason: 'empty_local_state_no_mutation',
    };
  }

  return {
    allowPush: true,
    shouldPreserveRemoteSessions: !hasLocalSessionsOrWorkers && !input.isResetting,
    reason: 'allowed',
  };
}

export function isVaultOwnedByAnotherNode(
  vault: Pick<MultiSessionVault, 'ownerUrl' | 'ownerAppName' | 'knownWorkerUrls'> | null | undefined,
  localCtx: {
    selfUrl?: string | null;
    selfAppName?: string | null;
    isWorkerNode?: boolean;
    isSelfUrlFallback?: boolean;
  }
): boolean {
  if (!vault) return false;
  if (localCtx.isWorkerNode) return true;

  const selfKey = normalizeClusterUrlKey(localCtx.selfUrl);
  const selfApp = (localCtx.selfAppName || '').trim().toLowerCase();
  const ownerKey = normalizeClusterUrlKey(vault.ownerUrl);
  const ownerApp = (vault.ownerAppName || '').trim().toLowerCase();

  // Explicit worker entry registered by Primary always isolates as worker
  if (selfKey && Array.isArray(vault.knownWorkerUrls)) {
    const workerSet = new Set(vault.knownWorkerUrls.map((u) => normalizeClusterUrlKey(u)).filter(Boolean));
    if (workerSet.has(selfKey) && (!ownerKey || ownerKey !== selfKey)) {
      return true;
    }
  }

  // Ephemeral AI Studio preview containers / Cloud Run URLs / fallback URLs without explicit worker config
  // represent the upgraded/redeployed Primary node and must NEVER flip into isolated worker mode
  if (!selfApp && (localCtx.isSelfUrlFallback || isEphemeralPreviewOrPlaceholderUrl(localCtx.selfUrl))) {
    return false;
  }

  if (selfApp && ownerApp && selfApp !== ownerApp) {
    return true;
  }

  // Only treat URL mismatch as a separate worker server if selfUrl is a distinct platform dyno host
  // (e.g. a second *.herokuapp.com or *.onrender.com app). Custom domains like https://alixbot.site
  // pointing at Primary must NEVER flip Primary into isolated Worker mode and wipe settings/sessions!
  if (selfKey && ownerKey && selfKey !== ownerKey) {
    if (!isPlatformBackendHost(localCtx.selfUrl)) {
      return false;
    }
    const usingUnconfiguredDefault =
      Boolean(localCtx.isSelfUrlFallback) &&
      !selfApp &&
      selfKey === normalizeClusterUrlKey(DEFAULT_FALLBACK_RENDER_URL);
    if (!usingUnconfiguredDefault) {
      return true;
    }
  }
  return false;
}

/**
 * Filters a Baileys auth directory map down to essential cryptographic keys so
 * multi-user vaults stay compact, fast to upload, and well within free-tier limits.
 */
export function selectEssentialAuthFiles(
  files: Record<string, string>,
  maxPreKeys = 60
): Record<string, string> {
  const result: Record<string, string> = {};
  const preKeys: Array<{ name: string; num: number; content: string }> = [];

  for (const [name, content] of Object.entries(files)) {
    if (!name.endsWith('.json') || typeof content !== 'string' || !content) continue;
    if (name === 'creds.json' || name === 'companion_mode.json') {
      result[name] = content;
      continue;
    }
    const preKeyMatch = /^pre-key-(\d+)\.json$/.exec(name);
    if (preKeyMatch) {
      preKeys.push({ name, num: Number(preKeyMatch[1]) || 0, content });
      continue;
    }
    // Keep all critical Signal session, sender-key, LID mapping, and app-state keys
    if (
      name.startsWith('session-') ||
      name.startsWith('sender-key-') ||
      name.startsWith('app-state-sync-') ||
      name.startsWith('lid-mapping-') ||
      name.startsWith('device-list-') ||
      name.startsWith('tctoken-')
    ) {
      result[name] = content;
    }
  }

  // Keep highest-numbered (most recent) pre-keys
  preKeys.sort((a, b) => b.num - a.num);
  for (const pk of preKeys.slice(0, maxPreKeys)) {
    result[pk.name] = pk.content;
  }

  return result;
}

function deriveAesKey(secret: string): Buffer {
  return crypto.createHash('sha256').update(secret || 'mr-ali-md-default-vault-key-v1', 'utf8').digest();
}

export function encryptVaultPayload(vault: MultiSessionVault, secret: string): EncryptedVaultEnvelope {
  const key = deriveAesKey(secret);
  const iv = crypto.randomBytes(12);
  const compressed = zlib.gzipSync(Buffer.from(JSON.stringify(vault), 'utf8'), { level: 1 });

  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(compressed), cipher.final()]);
  const tag = cipher.getAuthTag();

  return {
    v: 1,
    alg: 'aes-256-gcm+gzip',
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    data: encrypted.toString('base64'),
    updatedAt: vault.updatedAt || Date.now(),
    sessionCount: Object.keys(vault.sessions || {}).length,
  };
}

export async function encryptVaultPayloadAsync(
  vault: MultiSessionVault,
  secret: string
): Promise<EncryptedVaultEnvelope> {
  const key = deriveAesKey(secret);
  const iv = crypto.randomBytes(12);
  const raw = Buffer.from(JSON.stringify(vault), 'utf8');
  const compressed = await new Promise<Buffer>((resolve, reject) => {
    zlib.gzip(raw, { level: 1 }, (err, out) => {
      if (err) reject(err);
      else resolve(out);
    });
  });

  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(compressed), cipher.final()]);
  const tag = cipher.getAuthTag();

  return {
    v: 1,
    alg: 'aes-256-gcm+gzip',
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    data: encrypted.toString('base64'),
    updatedAt: vault.updatedAt || Date.now(),
    sessionCount: Object.keys(vault.sessions || {}).length,
  };
}

export function decryptVaultPayload(
  envelope: EncryptedVaultEnvelope | string,
  secret: string
): MultiSessionVault | null {
  try {
    const parsed: EncryptedVaultEnvelope =
      typeof envelope === 'string' ? JSON.parse(envelope) : envelope;
    if (!parsed || parsed.v !== 1 || !parsed.iv || !parsed.tag || !parsed.data) {
      return null;
    }

    const key = deriveAesKey(secret);
    const decipher = crypto.createDecipheriv(
      'aes-256-gcm',
      key,
      Buffer.from(parsed.iv, 'base64')
    );
    decipher.setAuthTag(Buffer.from(parsed.tag, 'base64'));
    const compressed = Buffer.concat([
      decipher.update(Buffer.from(parsed.data, 'base64')),
      decipher.final(),
    ]);
    const jsonStr = zlib.gunzipSync(compressed).toString('utf8');
    const vault = JSON.parse(jsonStr) as MultiSessionVault;
    if (!vault || vault.version !== 1 || !vault.sessions || typeof vault.sessions !== 'object') {
      return null;
    }
    return vault;
  } catch {
    return null;
  }
}

export async function encryptSettingsVaultAsync(
  vault: SettingsVault,
  secret: string
): Promise<EncryptedVaultEnvelope> {
  const key = deriveAesKey(secret);
  const iv = crypto.randomBytes(12);
  const raw = Buffer.from(JSON.stringify(vault), 'utf8');
  const compressed = await new Promise<Buffer>((resolve, reject) => {
    zlib.gzip(raw, { level: 1 }, (err, out) => {
      if (err) reject(err);
      else resolve(out);
    });
  });

  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(compressed), cipher.final()]);
  const tag = cipher.getAuthTag();

  return {
    v: 1,
    alg: 'aes-256-gcm+gzip',
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    data: encrypted.toString('base64'),
    updatedAt: vault.updatedAt || Date.now(),
    sessionCount: 0,
  };
}

export function decryptSettingsVaultPayload(
  envelope: EncryptedVaultEnvelope | string,
  secret: string
): SettingsVault | null {
  try {
    const parsed: EncryptedVaultEnvelope =
      typeof envelope === 'string' ? JSON.parse(envelope) : envelope;
    if (!parsed || parsed.v !== 1 || !parsed.iv || !parsed.tag || !parsed.data) {
      return null;
    }
    const key = deriveAesKey(secret);
    const decipher = crypto.createDecipheriv(
      'aes-256-gcm',
      key,
      Buffer.from(parsed.iv, 'base64')
    );
    decipher.setAuthTag(Buffer.from(parsed.tag, 'base64'));
    const compressed = Buffer.concat([
      decipher.update(Buffer.from(parsed.data, 'base64')),
      decipher.final(),
    ]);
    const jsonStr = zlib.gunzipSync(compressed).toString('utf8');
    const vault = JSON.parse(jsonStr) as SettingsVault;
    if (!vault || vault.version !== 1 || !vault.botSettings || typeof vault.botSettings !== 'object') {
      return null;
    }
    return vault;
  } catch {
    return null;
  }
}

export function detectCloudVaultProvider(env: NodeJS.ProcessEnv = process.env): CloudVaultProvider {
  if (env.UPSTASH_REDIS_REST_URL?.trim() && env.UPSTASH_REDIS_REST_TOKEN?.trim()) {
    return 'upstash';
  }
  if (env.GITHUB_TOKEN?.trim() || env.GH_TOKEN?.trim()) {
    return 'github-gist';
  }
  if (env.SESSION_CLOUD_URL?.trim()) {
    return 'custom-url';
  }
  return 'none';
}

export function hasMeaningfulVaultData(vault: MultiSessionVault | null | undefined): boolean {
  if (!vault || typeof vault !== 'object') return false;
  if (vault.sessions && Object.keys(vault.sessions).length > 0) return true;
  if (vault.workerVaults && typeof vault.workerVaults === 'object') {
    for (const entry of Object.values(vault.workerVaults)) {
      if (entry?.sessions && Object.keys(entry.sessions).length > 0) return true;
    }
  }
  if (Array.isArray(vault.customCommands) && vault.customCommands.length > 0) return true;
  if (Array.isArray(vault.customCategories) && vault.customCategories.length > 0) return true;
  if (Array.isArray(vault.deletedBuiltInCommands) && vault.deletedBuiltInCommands.length > 0) return true;
  if (Array.isArray(vault.autoJoins) && vault.autoJoins.length > 0) return true;
  return false;
}

export function countWorkerVaultSessions(
  workerVaults: Record<string, WorkerVaultBackupEntry> | null | undefined
): number {
  if (!workerVaults || typeof workerVaults !== 'object') return 0;
  let total = 0;
  for (const entry of Object.values(workerVaults)) {
    if (entry?.sessions && typeof entry.sessions === 'object') {
      total += Object.keys(entry.sessions).length;
    }
  }
  return total;
}

/**
 * Safely merges a legacy GitHub Gist vault into an existing (possibly default-only or partially populated)
 * Upstash Redis vault without losing any primary sessions, worker server sessions, custom commands, or settings.
 */
export function mergeLegacyGistVaultIntoRedisVault(
  redisVault: MultiSessionVault | null | undefined,
  legacyVault: MultiSessionVault,
  migratedAt = Date.now()
): MultiSessionVault {
  if (!redisVault) {
    return {
      ...legacyVault,
      migratedFromGistAt: migratedAt,
    };
  }

  const redisHadRealData = hasMeaningfulVaultData(redisVault);

  // Merge primary & secondary sessions (newer updatedAt wins per phone)
  const mergedSessions: Record<string, VaultSessionEntry> = { ...(legacyVault.sessions || {}) };
  for (const [phone, entry] of Object.entries(redisVault.sessions || {})) {
    if (!entry?.files?.['creds.json']) continue;
    const prev = mergedSessions[phone];
    if (!prev || (entry.updatedAt || 0) >= (prev.updatedAt || 0)) {
      mergedSessions[phone] = entry;
    }
  }

  // Merge workerVaults across all worker servers (normalized URL key + session union)
  const mergedWorkerVaults: Record<string, WorkerVaultBackupEntry> = {};
  const addWorkerVaults = (source?: Record<string, WorkerVaultBackupEntry>) => {
    if (!source || typeof source !== 'object') return;
    for (const [rawKey, entry] of Object.entries(source)) {
      if (!entry?.sessions || typeof entry.sessions !== 'object') continue;
      const normKey = normalizeClusterUrlKey(entry.workerUrl || rawKey) || rawKey;
      if (!normKey) continue;
      const existing = mergedWorkerVaults[normKey];
      if (!existing) {
        mergedWorkerVaults[normKey] = {
          workerUrl: normKey,
          updatedAt: entry.updatedAt || Date.now(),
          sessions: { ...entry.sessions },
          ...(entry.userSettings ? { userSettings: { ...entry.userSettings } } : {}),
        };
      } else {
        const combinedSessions: Record<string, VaultSessionEntry> = { ...existing.sessions };
        for (const [p, s] of Object.entries(entry.sessions)) {
          if (!s?.files?.['creds.json']) continue;
          const prev = combinedSessions[p];
          if (!prev || (s.updatedAt || 0) >= (prev.updatedAt || 0)) {
            combinedSessions[p] = s;
          }
        }
        const mergedWorkerSettings =
          (entry.updatedAt || 0) >= (existing.updatedAt || 0)
            ? { ...(existing.userSettings || {}), ...(entry.userSettings || {}) }
            : { ...(entry.userSettings || {}), ...(existing.userSettings || {}) };
        mergedWorkerVaults[normKey] = {
          workerUrl: normKey,
          updatedAt: Math.max(existing.updatedAt || 0, entry.updatedAt || 0),
          sessions: combinedSessions,
          ...(Object.keys(mergedWorkerSettings).length > 0 ? { userSettings: mergedWorkerSettings } : {}),
        };
      }
    }
  };
  addWorkerVaults(legacyVault.workerVaults);
  addWorkerVaults(redisVault.workerVaults);

  // Merge custom commands by lowercase name (newer updated_at wins)
  const cmdMap = new Map<string, VaultCommandEntry>();
  for (const cmd of legacyVault.customCommands || []) {
    if (cmd?.name) cmdMap.set(cmd.name.toLowerCase(), cmd);
  }
  for (const cmd of redisVault.customCommands || []) {
    if (!cmd?.name) continue;
    const k = cmd.name.toLowerCase();
    const prev = cmdMap.get(k);
    if (!prev || (cmd.updated_at || 0) >= (prev.updated_at || 0)) {
      cmdMap.set(k, cmd);
    }
  }

  // Merge custom categories by lowercase name
  const catMap = new Map<string, VaultCategoryEntry>();
  for (const cat of legacyVault.customCategories || []) {
    if (cat?.name) catMap.set(cat.name.toLowerCase(), cat);
  }
  for (const cat of redisVault.customCategories || []) {
    if (cat?.name) catMap.set(cat.name.toLowerCase(), cat);
  }

  // Merge deleted built-in commands & known worker URLs
  const deletedBuiltIns = Array.from(
    new Set([
      ...(legacyVault.deletedBuiltInCommands || []),
      ...(redisVault.deletedBuiltInCommands || []),
    ])
  );
  const knownWorkerUrls = Array.from(
    new Set(
      [...(legacyVault.knownWorkerUrls || []), ...(redisVault.knownWorkerUrls || [])]
        .map((u) => normalizeClusterUrlKey(u))
        .filter(Boolean)
    )
  );

  // Merge auto-join links by original_link
  const autoJoinMap = new Map<string, VaultAutoJoinEntry>();
  for (const item of legacyVault.autoJoins || []) {
    if (item?.original_link) autoJoinMap.set(item.original_link.trim(), item);
  }
  for (const item of redisVault.autoJoins || []) {
    if (item?.original_link) autoJoinMap.set(item.original_link.trim(), item);
  }

  // Prefer legacy custom settings over factory defaults when Redis only held an empty/default snapshot
  const mergedSettings: Record<string, string> = redisHadRealData
    ? { ...(legacyVault.botSettings || {}), ...(redisVault.botSettings || {}) }
    : { ...(redisVault.botSettings || {}), ...(legacyVault.botSettings || {}) };

  return {
    version: 1,
    updatedAt: Math.max(legacyVault.updatedAt || 0, redisVault.updatedAt || 0, migratedAt),
    primaryPhone: redisVault.primaryPhone || legacyVault.primaryPhone || null,
    ownerUrl: redisVault.ownerUrl || legacyVault.ownerUrl || null,
    ownerAppName: redisVault.ownerAppName || legacyVault.ownerAppName || null,
    knownWorkerUrls: knownWorkerUrls.length > 0 ? knownWorkerUrls : undefined,
    sessions: mergedSessions,
    workerVaults: Object.keys(mergedWorkerVaults).length > 0 ? mergedWorkerVaults : undefined,
    botSettings: Object.keys(mergedSettings).length > 0 ? mergedSettings : undefined,
    autoJoins: autoJoinMap.size > 0 ? Array.from(autoJoinMap.values()) : undefined,
    customCommands: cmdMap.size > 0 ? Array.from(cmdMap.values()) : undefined,
    deletedBuiltInCommands: deletedBuiltIns.length > 0 ? deletedBuiltIns : undefined,
    customCategories: catMap.size > 0 ? Array.from(catMap.values()) : undefined,
    migratedFromGistAt: migratedAt,
  };
}

/**
 * Picks the canonical encryption secret for the active provider.
 * CRITICAL: When `provider === 'upstash'`, this intentionally excludes `GITHUB_TOKEN`
 * so migrating from GitHub Gist -> Upstash Redis and subsequently deleting `GITHUB_TOKEN`
 * will NEVER break Redis vault decryption!
 */
export function resolveVaultEncryptionSecret(
  env: NodeJS.ProcessEnv = process.env,
  provider: CloudVaultProvider = detectCloudVaultProvider(env)
): string {
  const explicitKey = env.SESSION_ENCRYPTION_KEY?.trim();
  if (explicitKey) return explicitKey;

  const adminPass = env.ADMIN_PASSWORD?.trim();
  if (adminPass) return adminPass;

  if (provider === 'upstash') {
    return env.UPSTASH_REDIS_REST_TOKEN?.trim() || 'mr-ali-md-default-vault-key-v1';
  }
  if (provider === 'github-gist') {
    return env.GITHUB_TOKEN?.trim() || env.GH_TOKEN?.trim() || 'mr-ali-md-default-vault-key-v1';
  }
  if (provider === 'custom-url') {
    return env.SESSION_CLOUD_TOKEN?.trim() || 'mr-ali-md-default-vault-key-v1';
  }
  return (
    env.GITHUB_TOKEN?.trim() ||
    env.GH_TOKEN?.trim() ||
    env.UPSTASH_REDIS_REST_TOKEN?.trim() ||
    'mr-ali-md-default-vault-key-v1'
  );
}

/**
 * Ordered deduplicated candidate secrets used during decryption / auto-migration
 * (e.g. decrypting an older GitHub Gist vault encrypted with `GITHUB_TOKEN` while
 * migrating to Upstash Redis).
 */
export function getCandidateVaultDecryptionSecrets(
  env: NodeJS.ProcessEnv = process.env,
  provider: CloudVaultProvider = detectCloudVaultProvider(env)
): string[] {
  const candidates = [
    resolveVaultEncryptionSecret(env, provider),
    env.SESSION_ENCRYPTION_KEY?.trim(),
    env.ADMIN_PASSWORD?.trim(),
    env.GITHUB_TOKEN?.trim(),
    env.GH_TOKEN?.trim(),
    env.UPSTASH_REDIS_REST_TOKEN?.trim(),
    env.SESSION_CLOUD_TOKEN?.trim(),
    'mr-ali-md-default-vault-key-v1',
  ];
  const seen = new Set<string>();
  const unique: string[] = [];
  for (const c of candidates) {
    if (c && !seen.has(c)) {
      seen.add(c);
      unique.push(c);
    }
  }
  return unique;
}

export function decryptVaultWithFallbackSecrets(
  raw: string | EncryptedVaultEnvelope,
  secrets: string[]
): { vault: MultiSessionVault; usedSecret: string } | null {
  for (const secret of secrets) {
    const vault = decryptVaultPayload(raw, secret);
    if (vault) {
      return { vault, usedSecret: secret };
    }
  }
  return null;
}

export function decryptSettingsWithFallbackSecrets(
  raw: string | EncryptedVaultEnvelope,
  secrets: string[]
): { vault: SettingsVault; usedSecret: string } | null {
  for (const secret of secrets) {
    const vault = decryptSettingsVaultPayload(raw, secret);
    if (vault) {
      return { vault, usedSecret: secret };
    }
  }
  return null;
}

export class SessionCloudSyncService {
  private lastPushAt: number | null = null;
  private lastPullAt: number | null = null;
  private lastRestoredCount = 0;
  private lastError: string | null = null;
  private lastPullFailed = false;
  private lastSettingsPullFailed = false;
  private discoveredGistId: string | null = null;
  private pushInFlight: Promise<boolean> | null = null;
  private settingsPushInFlight: Promise<boolean> | null = null;
  private lastKnownSessions: Record<string, VaultSessionEntry> = {};
  private lastKnownWorkerVaults: Record<string, WorkerVaultBackupEntry> = {};
  private lastKnownOwnerUrl: string | null = null;
  private lastKnownWorkerUrls: string[] = [];
  private workerNodeFlag = false;
  private lastMigratedFrom: CloudVaultProvider | null = null;
  private lastMigratedAt: number | null = null;
  private migratedFromGistAt: number | null = null;
  private migrationStatus: CloudVaultMigrationStatus | null = null;
  private migrationMessage: string | null = null;

  public didLastPullFail(): boolean {
    return this.lastPullFailed;
  }

  public didLastSettingsPullFail(): boolean {
    return this.lastSettingsPullFailed;
  }

  public setWorkerNodeFlag(isWorker: boolean): void {
    this.workerNodeFlag = Boolean(isWorker);
  }

  public isWorkerNode(): boolean {
    return this.workerNodeFlag || getVaultNodeScope(process.env) !== 'primary';
  }

  public getLastKnownSessions(): Record<string, VaultSessionEntry> {
    return { ...this.lastKnownSessions };
  }

  public getLastKnownWorkerVaults(): Record<string, WorkerVaultBackupEntry> {
    return { ...this.lastKnownWorkerVaults };
  }

  public recordClusterTopology(meta?: {
    ownerUrl?: string | null;
    knownWorkerUrls?: string[] | null;
    workerVaults?: Record<string, WorkerVaultBackupEntry> | null;
    botSettings?: Record<string, string> | null;
  } | null): void {
    if (!meta) return;
    if (meta.ownerUrl && typeof meta.ownerUrl === 'string' && meta.ownerUrl.trim()) {
      this.lastKnownOwnerUrl = meta.ownerUrl.trim().replace(/\/+$/, '');
    }
    const urls = new Set<string>(this.lastKnownWorkerUrls);
    if (Array.isArray(meta.knownWorkerUrls)) {
      for (const u of meta.knownWorkerUrls) {
        const clean = normalizeClusterUrlKey(u);
        if (clean) urls.add(clean);
      }
    }
    if (meta.workerVaults && typeof meta.workerVaults === 'object') {
      for (const [wk, wv] of Object.entries(meta.workerVaults)) {
        const c1 = normalizeClusterUrlKey(wk);
        const c2 = normalizeClusterUrlKey(wv?.workerUrl);
        if (c1) urls.add(c1);
        if (c2) urls.add(c2);
      }
    }
    if (meta.botSettings?.cluster_worker_urls) {
      for (const part of String(meta.botSettings.cluster_worker_urls).split(/[\r\n,;]+/)) {
        const c = normalizeClusterUrlKey(part);
        if (c) urls.add(c);
      }
    }
    if (urls.size > 0) {
      this.lastKnownWorkerUrls = Array.from(urls);
    }
  }

  public getKnownClusterUrls(): string[] {
    const urls = new Set<string>();
    if (this.lastKnownOwnerUrl) {
      const cleanOwner = normalizeClusterUrlKey(this.lastKnownOwnerUrl);
      if (cleanOwner) urls.add(cleanOwner);
    }
    for (const u of this.lastKnownWorkerUrls) {
      const clean = normalizeClusterUrlKey(u);
      if (clean) urls.add(clean);
    }
    for (const [wk, wv] of Object.entries(this.lastKnownWorkerVaults)) {
      const c1 = normalizeClusterUrlKey(wk);
      const c2 = normalizeClusterUrlKey(wv?.workerUrl);
      if (c1) urls.add(c1);
      if (c2) urls.add(c2);
    }
    return Array.from(urls);
  }

  public recordKnownSessions(sessions: Record<string, VaultSessionEntry>): void {
    this.lastKnownSessions = { ...sessions };
  }

  public removeKnownSession(phone: string): void {
    const clean = String(phone || '').replace(/\D/g, '');
    if (!clean) return;
    delete this.lastKnownSessions[clean];
  }

  public clearAllKnownSessions(): void {
    this.lastKnownSessions = {};
  }

  private getScopedUpstashKey(): string {
    const scope = this.workerNodeFlag && getVaultNodeScope(process.env) === 'primary'
      ? 'worker'
      : getVaultNodeScope(process.env);
    return scope === 'primary' ? UPSTASH_KEY : `${UPSTASH_KEY}:${scope}`;
  }

  private getScopedSettingsUpstashKey(): string {
    return `${this.getScopedUpstashKey()}:settings`;
  }

  private getScopedGistFilename(): string {
    const scope = this.workerNodeFlag && getVaultNodeScope(process.env) === 'primary'
      ? 'worker'
      : getVaultNodeScope(process.env);
    return scope === 'primary' ? GIST_FILENAME : `mr-ali-md-session-vault.${scope}.enc.json`;
  }

  private getScopedSettingsGistFilename(): string {
    const scope = this.workerNodeFlag && getVaultNodeScope(process.env) === 'primary'
      ? 'worker'
      : getVaultNodeScope(process.env);
    return scope === 'primary' ? GIST_SETTINGS_FILENAME : `mr-ali-md-settings-vault.${scope}.enc.json`;
  }

  private getSecret(): string {
    return resolveVaultEncryptionSecret(process.env, this.getProvider());
  }

  public getProvider(): CloudVaultProvider {
    return detectCloudVaultProvider(process.env);
  }

  public isConfigured(): boolean {
    return this.getProvider() !== 'none';
  }

  public getStatus(): CloudVaultStatus {
    const provider = this.getProvider();
    const hasLegacyGitHubToken = Boolean(this.getGitHubToken());
    let derivedMigrationStatus: CloudVaultMigrationStatus = 'not_needed';
    if (this.lastMigratedFrom === 'github-gist' || this.migratedFromGistAt) {
      derivedMigrationStatus = 'migrated';
    } else if (this.migrationStatus) {
      derivedMigrationStatus = this.migrationStatus;
    } else if (provider === 'upstash' && hasLegacyGitHubToken) {
      derivedMigrationStatus = 'pending';
    }
    return {
      configured: provider !== 'none',
      provider,
      lastPushAt: this.lastPushAt,
      lastPullAt: this.lastPullAt,
      lastRestoredCount: this.lastRestoredCount,
      lastError: this.lastError,
      gistId: resolveExplicitGistId(process.env) || this.discoveredGistId,
      lastMigratedFrom: this.lastMigratedFrom,
      lastMigratedAt: this.lastMigratedAt,
      hasLegacyGitHubToken,
      migrationStatus: derivedMigrationStatus,
      migrationMessage: this.migrationMessage,
    };
  }

  private getGitHubToken(): string {
    return (process.env.GITHUB_TOKEN || process.env.GH_TOKEN || '').trim();
  }

  private async resolveGitHubGistId(createIfMissing: boolean): Promise<string | null> {
    const explicit = resolveExplicitGistId(process.env);
    if (explicit) return explicit;
    if (this.discoveredGistId) return this.discoveredGistId;

    const token = this.getGitHubToken();
    if (!token) return null;
    const scopedFilename = this.getScopedGistFilename();

    // 1. Search authenticated user's gists for existing managed vault
    const listRes = await fetch('https://api.github.com/gists?per_page=100', {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
        'User-Agent': 'mr-ali-md-bot',
      },
      signal: AbortSignal.timeout(10000),
    });

    if (!listRes.ok) {
      const errText = await listRes.text().catch(() => '');
      throw new Error(`GitHub Gist list failed (${listRes.status}): ${errText.slice(0, 120)}`);
    }

    const gists = (await listRes.json()) as any[];
    const match = gists.find(
      (g) =>
        g?.files?.[scopedFilename] ||
        g?.files?.[GIST_FILENAME] ||
        Object.keys(g?.files || {}).some((fn) => fn.startsWith('mr-ali-md-session-vault') && fn.endsWith('.enc.json')) ||
        String(g?.description || '').includes('MR ALI MD Multi-Session Encrypted Vault')
    );
    if (match?.id) {
      this.discoveredGistId = String(match.id);
      return this.discoveredGistId;
    }

    if (!createIfMissing) return null;

    // 2. Auto-create a private (secret) Gist if none exists yet
    const createRes = await fetch('https://api.github.com/gists', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
        'Content-Type': 'application/json',
        'User-Agent': 'mr-ali-md-bot',
      },
      body: JSON.stringify({
        description: GIST_DESCRIPTION,
        public: false,
        files: {
          [scopedFilename]: { content: '{}' },
        },
      }),
      signal: AbortSignal.timeout(10000),
    });

    if (!createRes.ok) {
      const text = await createRes.text().catch(() => '');
      throw new Error(`GitHub Gist create failed (${createRes.status}): ${text.slice(0, 120)}`);
    }

    const created = (await createRes.json()) as any;
    if (created?.id) {
      this.discoveredGistId = String(created.id);
      return this.discoveredGistId;
    }
    return null;
  }

  public async pushVault(vault: MultiSessionVault): Promise<boolean> {
    const provider = this.getProvider();
    if (provider === 'none') return false;
    const upstashKey = this.getScopedUpstashKey();
    const scopedGistFilename = this.getScopedGistFilename();

    const run = async (): Promise<boolean> => {
      try {
        const vaultToPush: MultiSessionVault =
          this.migratedFromGistAt && !vault.migratedFromGistAt
            ? { ...vault, migratedFromGistAt: this.migratedFromGistAt }
            : vault;
        const envelope = await encryptVaultPayloadAsync(vaultToPush, this.getSecret());
        const serialized = JSON.stringify(envelope);

        if (provider === 'upstash') {
          const baseUrl = process.env.UPSTASH_REDIS_REST_URL!.trim().replace(/\/+$/, '');
          const token = process.env.UPSTASH_REDIS_REST_TOKEN!.trim();
          const res = await fetch(`${baseUrl}/set/${encodeURIComponent(upstashKey)}`, {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${token}`,
              'Content-Type': 'text/plain',
            },
            body: serialized,
            signal: AbortSignal.timeout(12000),
          });
          if (!res.ok) {
            throw new Error(`Upstash SET failed (${res.status})`);
          }
        } else if (provider === 'github-gist') {
          const gistId = await this.resolveGitHubGistId(true);
          if (!gistId) throw new Error('Could not resolve or create private GitHub Gist');
          const token = this.getGitHubToken();
          const res = await fetch(`https://api.github.com/gists/${encodeURIComponent(gistId)}`, {
            method: 'PATCH',
            headers: {
              Authorization: `Bearer ${token}`,
              Accept: 'application/vnd.github+json',
              'Content-Type': 'application/json',
              'User-Agent': 'mr-ali-md-bot',
            },
            body: JSON.stringify({
              description: GIST_DESCRIPTION,
              files: {
                [scopedGistFilename]: { content: serialized },
              },
            }),
            signal: AbortSignal.timeout(12000),
          });
          if (!res.ok) {
            throw new Error(`GitHub Gist PATCH failed (${res.status})`);
          }
        } else if (provider === 'custom-url') {
          const url = process.env.SESSION_CLOUD_URL!.trim();
          const token = (process.env.SESSION_CLOUD_TOKEN || '').trim();
          const headers: Record<string, string> = { 'Content-Type': 'application/json' };
          if (token) headers.Authorization = `Bearer ${token}`;
          const res = await fetch(url, {
            method: 'PUT',
            headers,
            body: serialized,
            signal: AbortSignal.timeout(12000),
          });
          if (!res.ok) {
            throw new Error(`Custom Cloud PUT failed (${res.status})`);
          }
        }

        if (vault.sessions && typeof vault.sessions === 'object') {
          this.lastKnownSessions = { ...vault.sessions };
        }
        if (vault.workerVaults && typeof vault.workerVaults === 'object') {
          this.lastKnownWorkerVaults = { ...vault.workerVaults };
        }
        this.lastPushAt = Date.now();
        this.lastError = null;
        return true;
      } catch (err: any) {
        this.lastError = err?.message || 'Cloud vault push failed';
        console.warn(`[SessionCloudSync:push:${provider}] ${this.lastError}`);
        return false;
      }
    };

    const next = this.pushInFlight ? this.pushInFlight.then(() => run()) : run();
    this.pushInFlight = next.finally(() => {
      if (this.pushInFlight === next) this.pushInFlight = null;
    });
    return next;
  }

  private async pullRawFromGitHubGist(scopedGistFilename: string): Promise<string | null> {
    const token = this.getGitHubToken();
    if (!token) return null;
    const gistId = await this.resolveGitHubGistId(false);
    if (!gistId) return null;

    const res = await fetch(`https://api.github.com/gists/${encodeURIComponent(gistId)}`, {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
        'User-Agent': 'mr-ali-md-bot',
      },
      signal: AbortSignal.timeout(12000),
    });
    if (!res.ok) throw new Error(`GitHub Gist GET failed (${res.status})`);
    const gist = (await res.json()) as any;
    const fileEntry = gist?.files?.[scopedGistFilename] || gist?.files?.[GIST_FILENAME];
    if (fileEntry?.truncated && fileEntry?.raw_url) {
      const rawRes = await fetch(fileEntry.raw_url, {
        headers: { Authorization: `Bearer ${token}`, 'User-Agent': 'mr-ali-md-bot' },
        signal: AbortSignal.timeout(12000),
      });
      if (rawRes.ok) return await rawRes.text();
    } else if (typeof fileEntry?.content === 'string') {
      return fileEntry.content;
    }
    return null;
  }

  public async pullVault(): Promise<MultiSessionVault | null> {
    const provider = this.getProvider();
    if (provider === 'none') return null;
    const upstashKey = this.getScopedUpstashKey();
    const scopedGistFilename = this.getScopedGistFilename();
    const primarySecret = this.getSecret();
    const candidateSecrets = getCandidateVaultDecryptionSecrets(process.env, provider);

    try {
      let rawEnvelope: string | null = null;

      if (provider === 'upstash') {
        const baseUrl = process.env.UPSTASH_REDIS_REST_URL!.trim().replace(/\/+$/, '');
        const token = process.env.UPSTASH_REDIS_REST_TOKEN!.trim();
        const res = await fetch(`${baseUrl}/get/${encodeURIComponent(upstashKey)}`, {
          headers: { Authorization: `Bearer ${token}` },
          signal: AbortSignal.timeout(12000),
        });
        if (!res.ok) throw new Error(`Upstash GET failed (${res.status})`);
        const json = (await res.json()) as { result?: string | null };
        rawEnvelope = typeof json?.result === 'string' ? json.result : null;
      } else if (provider === 'github-gist') {
        rawEnvelope = await this.pullRawFromGitHubGist(scopedGistFilename);
      } else if (provider === 'custom-url') {
        const url = process.env.SESSION_CLOUD_URL!.trim();
        const token = (process.env.SESSION_CLOUD_TOKEN || '').trim();
        const headers: Record<string, string> = { Accept: 'application/json' };
        if (token) headers.Authorization = `Bearer ${token}`;
        const res = await fetch(url, {
          headers,
          signal: AbortSignal.timeout(12000),
        });
        if (!res.ok) throw new Error(`Custom Cloud GET failed (${res.status})`);
        rawEnvelope = await res.text();
      }

      this.lastPullAt = Date.now();
      this.lastPullFailed = false;

      let decrypted: { vault: MultiSessionVault; usedSecret: string } | null = null;
      const hasNonEmptyRemoteEnvelope = Boolean(rawEnvelope && rawEnvelope.trim() && rawEnvelope.trim() !== '{}');
      if (hasNonEmptyRemoteEnvelope) {
        decrypted = decryptVaultWithFallbackSecrets(rawEnvelope!, candidateSecrets);
        if (!decrypted) {
          // CRITICAL: Remote vault EXISTS with encrypted data, but could not be decrypted with current keys!
          // Flag lastPullFailed = true so subsequent pushes REFUSE to overwrite the populated remote vault with empty defaults.
          this.lastPullFailed = true;
          this.lastError =
            'Remote Cloud Vault exists but could not be decrypted with current ADMIN_PASSWORD / SESSION_ENCRYPTION_KEY — write protection active.';
          console.warn(`[SessionCloudSync:pull:${provider}] ${this.lastError}`);
        }
      }

      // Automatic zero-loss migration: if Upstash Redis is active, a legacy GITHUB_TOKEN is still
      // configured, and this Redis vault has not yet completed a one-time GitHub Gist merge
      // (even if Redis already held default settings or a partial snapshot!), pull the legacy
      // GitHub Gist vault ONCE, merge all primary sessions, worker server sessions, custom commands,
      // categories, auto-joins & settings cleanly, stamp migratedFromGistAt, and save into Upstash Redis!
      if (
        provider === 'upstash' &&
        !decrypted?.vault?.migratedFromGistAt &&
        this.getGitHubToken()
      ) {
        try {
          const legacyRaw = await this.pullRawFromGitHubGist(scopedGistFilename);
          if (legacyRaw && legacyRaw.trim() && legacyRaw.trim() !== '{}') {
            const legacyDecrypted = decryptVaultWithFallbackSecrets(legacyRaw, candidateSecrets);
            const legacyHasAnyData =
              legacyDecrypted &&
              (hasMeaningfulVaultData(legacyDecrypted.vault) ||
                (!decrypted?.vault &&
                  legacyDecrypted.vault.botSettings &&
                  Object.keys(legacyDecrypted.vault.botSettings).length > 0));
            if (legacyDecrypted && legacyHasAnyData) {
              const migratedAt = Date.now();
              const migratedVault = mergeLegacyGistVaultIntoRedisVault(
                decrypted?.vault,
                legacyDecrypted.vault,
                migratedAt
              );
              this.migratedFromGistAt = migratedAt;
              const pushed = await this.pushVault(migratedVault);
              this.lastMigratedFrom = 'github-gist';
              this.lastMigratedAt = migratedAt;
              this.migrationStatus = 'migrated';
              const sessionCount = Object.keys(migratedVault.sessions || {}).length;
              const workerSessionCount = countWorkerVaultSessions(migratedVault.workerVaults);
              const cmdCount = Array.isArray(migratedVault.customCommands)
                ? migratedVault.customCommands.length
                : 0;
              this.migrationMessage = `Migrated ${sessionCount} session(s), ${workerSessionCount} worker session(s) & ${cmdCount} custom command(s) from GitHub Gist to Upstash Redis.`;
              console.log(
                `[SessionCloudSync] ✅ Auto-migrated ${sessionCount} primary/secondary session(s), ${workerSessionCount} worker session(s), & ${cmdCount} custom command(s) from GitHub Gist → Upstash Redis (${pushed ? 'saved to Redis' : 'will retry Redis push'}).`
              );
              decrypted = { vault: migratedVault, usedSecret: primarySecret };
            } else {
              this.migrationStatus = 'no_legacy_gist';
              this.migrationMessage = legacyDecrypted
                ? 'Legacy GitHub Gist was empty — Upstash Redis is active.'
                : 'Could not decrypt legacy GitHub Gist with current keys.';
            }
          } else {
            this.migrationStatus = 'no_legacy_gist';
            this.migrationMessage = 'No previous GitHub Gist vault found — Upstash Redis is ready.';
          }
        } catch (migErr: any) {
          this.migrationStatus = 'failed';
          this.migrationMessage = `GitHub Gist check failed: ${migErr?.message || 'Unknown error'}`;
          console.warn(
            `[SessionCloudSync] GitHub Gist → Upstash Redis migration check skipped: ${migErr?.message || migErr}`
          );
        }
      }

      const vault = decrypted?.vault || null;
      if (vault) {
        this.lastRestoredCount = Object.keys(vault.sessions || {}).length;
        this.lastError = null;
        if (vault.migratedFromGistAt && !this.migratedFromGistAt) {
          this.migratedFromGistAt = vault.migratedFromGistAt;
          this.lastMigratedFrom = 'github-gist';
          this.lastMigratedAt = vault.migratedFromGistAt;
          this.migrationStatus = 'migrated';
          if (!this.migrationMessage) {
            const sc = Object.keys(vault.sessions || {}).length;
            const wc = countWorkerVaultSessions(vault.workerVaults);
            const cc = Array.isArray(vault.customCommands) ? vault.customCommands.length : 0;
            this.migrationMessage = `Verified in Upstash Redis (${sc} primary/secondary, ${wc} worker session(s), ${cc} custom command(s)).`;
          }
        }
        if (vault.sessions && typeof vault.sessions === 'object') {
          this.lastKnownSessions = { ...vault.sessions };
        }
        if (vault.workerVaults && typeof vault.workerVaults === 'object') {
          this.lastKnownWorkerVaults = { ...vault.workerVaults };
        }
        this.recordClusterTopology(vault);
        // Self-healing key upgrade: if Redis vault was previously encrypted with a legacy secret
        // (e.g. old GITHUB_TOKEN), re-encrypt in place with the canonical Redis secret!
        if (provider === 'upstash' && decrypted && decrypted.usedSecret !== primarySecret) {
          void this.pushVault(vault);
        }
      }
      return vault;
    } catch (err: any) {
      this.lastPullFailed = true;
      this.lastError = err?.message || 'Cloud vault pull failed';
      console.warn(`[SessionCloudSync:pull:${provider}] ${this.lastError}`);
      return null;
    }
  }

  /**
   * Pushes a dedicated lightweight (<25KB) encrypted SettingsVault snapshot independently
   * from heavy Signal session files so settings (autovv, antilink, antisticker, autostatus,
   * mode, prefix, etc.) always save in <100ms and never get dropped by payload size limits.
   */
  public async pushSettingsVault(vault: SettingsVault): Promise<boolean> {
    const provider = this.getProvider();
    if (provider === 'none') return false;
    if (provider === 'custom-url' && !process.env.SESSION_CLOUD_SETTINGS_URL?.trim()) {
      return false;
    }

    const upstashSettingsKey = this.getScopedSettingsUpstashKey();
    const scopedSettingsFilename = this.getScopedSettingsGistFilename();

    const run = async (): Promise<boolean> => {
      try {
        const envelope = await encryptSettingsVaultAsync(vault, this.getSecret());
        const serialized = JSON.stringify(envelope);

        if (provider === 'upstash') {
          const baseUrl = process.env.UPSTASH_REDIS_REST_URL!.trim().replace(/\/+$/, '');
          const token = process.env.UPSTASH_REDIS_REST_TOKEN!.trim();
          const res = await fetch(`${baseUrl}/set/${encodeURIComponent(upstashSettingsKey)}`, {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${token}`,
              'Content-Type': 'text/plain',
            },
            body: serialized,
            signal: AbortSignal.timeout(8000),
          });
          if (!res.ok) {
            throw new Error(`Upstash Settings SET failed (${res.status})`);
          }
        } else if (provider === 'github-gist') {
          const gistId = await this.resolveGitHubGistId(true);
          if (!gistId) throw new Error('Could not resolve GitHub Gist for Settings Vault');
          const token = this.getGitHubToken();
          const res = await fetch(`https://api.github.com/gists/${encodeURIComponent(gistId)}`, {
            method: 'PATCH',
            headers: {
              Authorization: `Bearer ${token}`,
              Accept: 'application/vnd.github+json',
              'Content-Type': 'application/json',
              'User-Agent': 'mr-ali-md-bot',
            },
            body: JSON.stringify({
              description: GIST_DESCRIPTION,
              files: {
                [scopedSettingsFilename]: { content: serialized },
              },
            }),
            signal: AbortSignal.timeout(10000),
          });
          if (!res.ok) {
            throw new Error(`GitHub Gist Settings PATCH failed (${res.status})`);
          }
        } else if (provider === 'custom-url') {
          const url = process.env.SESSION_CLOUD_SETTINGS_URL!.trim();
          const token = (process.env.SESSION_CLOUD_TOKEN || '').trim();
          const headers: Record<string, string> = { 'Content-Type': 'application/json' };
          if (token) headers.Authorization = `Bearer ${token}`;
          const res = await fetch(url, {
            method: 'PUT',
            headers,
            body: serialized,
            signal: AbortSignal.timeout(8000),
          });
          if (!res.ok) {
            throw new Error(`Custom Cloud Settings PUT failed (${res.status})`);
          }
        }
        return true;
      } catch (err: any) {
        console.warn(`[SessionCloudSync:pushSettings:${provider}] ${err?.message || err}`);
        return false;
      }
    };

    const next = this.settingsPushInFlight ? this.settingsPushInFlight.then(() => run()) : run();
    this.settingsPushInFlight = next.finally(() => {
      if (this.settingsPushInFlight === next) this.settingsPushInFlight = null;
    });
    return next;
  }

  public async pullSettingsVault(): Promise<SettingsVault | null> {
    const provider = this.getProvider();
    if (provider === 'none') return null;
    if (provider === 'custom-url' && !process.env.SESSION_CLOUD_SETTINGS_URL?.trim()) {
      return null;
    }

    const upstashSettingsKey = this.getScopedSettingsUpstashKey();
    const scopedSettingsFilename = this.getScopedSettingsGistFilename();
    const candidateSecrets = getCandidateVaultDecryptionSecrets(process.env, provider);

    try {
      let rawEnvelope: string | null = null;
      if (provider === 'upstash') {
        const baseUrl = process.env.UPSTASH_REDIS_REST_URL!.trim().replace(/\/+$/, '');
        const token = process.env.UPSTASH_REDIS_REST_TOKEN!.trim();
        const res = await fetch(`${baseUrl}/get/${encodeURIComponent(upstashSettingsKey)}`, {
          headers: { Authorization: `Bearer ${token}` },
          signal: AbortSignal.timeout(8000),
        });
        if (!res.ok) throw new Error(`Upstash Settings GET failed (${res.status})`);
        const json = (await res.json()) as { result?: string | null };
        rawEnvelope = typeof json?.result === 'string' ? json.result : null;
      } else if (provider === 'github-gist') {
        const token = this.getGitHubToken();
        const gistId = await this.resolveGitHubGistId(false);
        if (token && gistId) {
          const res = await fetch(`https://api.github.com/gists/${encodeURIComponent(gistId)}`, {
            headers: {
              Authorization: `Bearer ${token}`,
              Accept: 'application/vnd.github+json',
              'User-Agent': 'mr-ali-md-bot',
            },
            signal: AbortSignal.timeout(10000),
          });
          if (!res.ok) throw new Error(`GitHub Gist Settings GET failed (${res.status})`);
          const gist = (await res.json()) as any;
          const fileEntry =
            gist?.files?.[scopedSettingsFilename] || gist?.files?.[GIST_SETTINGS_FILENAME];
          if (fileEntry?.truncated && fileEntry?.raw_url) {
            const rawRes = await fetch(fileEntry.raw_url, {
              headers: { Authorization: `Bearer ${token}`, 'User-Agent': 'mr-ali-md-bot' },
              signal: AbortSignal.timeout(10000),
            });
            if (rawRes.ok) rawEnvelope = await rawRes.text();
          } else if (typeof fileEntry?.content === 'string') {
            rawEnvelope = fileEntry.content;
          }
        }
      } else if (provider === 'custom-url') {
        const url = process.env.SESSION_CLOUD_SETTINGS_URL!.trim();
        const token = (process.env.SESSION_CLOUD_TOKEN || '').trim();
        const headers: Record<string, string> = { Accept: 'application/json' };
        if (token) headers.Authorization = `Bearer ${token}`;
        const res = await fetch(url, { headers, signal: AbortSignal.timeout(8000) });
        if (!res.ok) throw new Error(`Custom Cloud Settings GET failed (${res.status})`);
        rawEnvelope = await res.text();
      }

      this.lastSettingsPullFailed = false;
      if (!rawEnvelope || !rawEnvelope.trim() || rawEnvelope.trim() === '{}') {
        return null;
      }
      const decrypted = decryptSettingsWithFallbackSecrets(rawEnvelope, candidateSecrets);
      if (!decrypted) {
        this.lastSettingsPullFailed = true;
        console.warn(
          `[SessionCloudSync:pullSettings:${provider}] Remote Settings Vault exists but could not be decrypted — write protection active.`
        );
        return null;
      }
      if (decrypted.vault) {
        this.recordClusterTopology(decrypted.vault);
      }
      return decrypted.vault || null;
    } catch (err: any) {
      this.lastSettingsPullFailed = true;
      console.warn(`[SessionCloudSync:pullSettings:${provider}] ${err?.message || err}`);
      return null;
    }
  }

  /**
   * Live on-demand migration trigger from Admin Panel: pulls any legacy GitHub Gist vault,
   * merges it safely with the current Upstash Redis vault, saves immediately to Upstash Redis,
   * and returns the merged vault + human-readable summary.
   */
  public async runManualGitHubGistMigration(): Promise<{
    migrated: boolean;
    vault: MultiSessionVault | null;
    sessionCount: number;
    workerSessionCount: number;
    commandCount: number;
    message: string;
  }> {
    const provider = this.getProvider();
    if (provider !== 'upstash') {
      return {
        migrated: false,
        vault: null,
        sessionCount: 0,
        workerSessionCount: 0,
        commandCount: 0,
        message: 'Upstash Redis is not configured on Server 1 yet. Add UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN first.',
      };
    }

    const token = this.getGitHubToken();
    if (!token) {
      return {
        migrated: false,
        vault: null,
        sessionCount: 0,
        workerSessionCount: 0,
        commandCount: 0,
        message: 'GITHUB_TOKEN is not set on Server 1. Upstash Redis is already running independently.',
      };
    }

    const upstashKey = this.getScopedUpstashKey();
    const scopedGistFilename = this.getScopedGistFilename();
    const candidateSecrets = getCandidateVaultDecryptionSecrets(process.env, provider);

    try {
      // 1. Read current Upstash Redis vault (if any)
      let currentRedisVault: MultiSessionVault | null = null;
      const baseUrl = process.env.UPSTASH_REDIS_REST_URL!.trim().replace(/\/+$/, '');
      const upstashToken = process.env.UPSTASH_REDIS_REST_TOKEN!.trim();
      const redisRes = await fetch(`${baseUrl}/get/${encodeURIComponent(upstashKey)}`, {
        headers: { Authorization: `Bearer ${upstashToken}` },
        signal: AbortSignal.timeout(12000),
      });
      if (!redisRes.ok) {
        throw new Error(`Upstash GET failed (${redisRes.status})`);
      }
      const redisJson = (await redisRes.json()) as { result?: string | null };
      if (typeof redisJson?.result === 'string' && redisJson.result.trim() && redisJson.result.trim() !== '{}') {
        const decRedis = decryptVaultWithFallbackSecrets(redisJson.result, candidateSecrets);
        if (decRedis) currentRedisVault = decRedis.vault;
      }

      // 2. Read legacy GitHub Gist vault
      this.discoveredGistId = null;
      const legacyRaw = await this.pullRawFromGitHubGist(scopedGistFilename);
      if (!legacyRaw || !legacyRaw.trim() || legacyRaw.trim() === '{}') {
        this.migrationStatus = 'no_legacy_gist';
        this.migrationMessage = 'No previous GitHub Gist vault found for this GitHub token.';
        return {
          migrated: false,
          vault: currentRedisVault,
          sessionCount: Object.keys(currentRedisVault?.sessions || {}).length,
          workerSessionCount: countWorkerVaultSessions(currentRedisVault?.workerVaults),
          commandCount: Array.isArray(currentRedisVault?.customCommands)
            ? currentRedisVault!.customCommands.length
            : 0,
          message: this.migrationMessage,
        };
      }

      const legacyDecrypted = decryptVaultWithFallbackSecrets(legacyRaw, candidateSecrets);
      if (!legacyDecrypted) {
        this.migrationStatus = 'failed';
        this.migrationMessage =
          'Found legacy GitHub Gist, but could not decrypt it (verify ADMIN_PASSWORD or SESSION_ENCRYPTION_KEY matches your previous setup).';
        return {
          migrated: false,
          vault: currentRedisVault,
          sessionCount: 0,
          workerSessionCount: 0,
          commandCount: 0,
          message: this.migrationMessage,
        };
      }

      const migratedAt = Date.now();
      const mergedVault = mergeLegacyGistVaultIntoRedisVault(
        currentRedisVault,
        legacyDecrypted.vault,
        migratedAt
      );
      this.migratedFromGistAt = migratedAt;
      const pushed = await this.pushVault(mergedVault);
      if (!pushed) {
        this.migrationStatus = 'failed';
        this.migrationMessage = this.lastError || 'Failed to save migrated vault into Upstash Redis.';
        return {
          migrated: false,
          vault: null,
          sessionCount: 0,
          workerSessionCount: 0,
          commandCount: 0,
          message: this.migrationMessage,
        };
      }

      this.lastMigratedFrom = 'github-gist';
      this.lastMigratedAt = migratedAt;
      this.migrationStatus = 'migrated';
      const sessionCount = Object.keys(mergedVault.sessions || {}).length;
      const workerSessionCount = countWorkerVaultSessions(mergedVault.workerVaults);
      const commandCount = Array.isArray(mergedVault.customCommands)
        ? mergedVault.customCommands.length
        : 0;
      this.migrationMessage = `Migrated ${sessionCount} session(s), ${workerSessionCount} worker session(s) & ${commandCount} custom command(s) from GitHub Gist to Upstash Redis.`;
      return {
        migrated: true,
        vault: mergedVault,
        sessionCount,
        workerSessionCount,
        commandCount,
        message: this.migrationMessage,
      };
    } catch (err: any) {
      this.migrationStatus = 'failed';
      this.migrationMessage = `GitHub Gist migration error: ${err?.message || 'Unknown error'}`;
      return {
        migrated: false,
        vault: null,
        sessionCount: 0,
        workerSessionCount: 0,
        commandCount: 0,
        message: this.migrationMessage,
      };
    }
  }
}

export const sessionCloudSync = new SessionCloudSyncService();
