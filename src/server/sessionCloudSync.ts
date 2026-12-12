/**
 * Indestructible Multi-Session Cloud Vault for Render Free Tier & Zero-Downtime Redeploys.
 *
 * Render's free tier wipes local files (`./data/`) on every git push / redeploy.
 * This zero-dependency module packs ALL paired WhatsApp sessions (primary + all secondary users),
 * compresses them with gzip, encrypts them with AES-256-GCM, and mirrors them to whichever
 * persistent cloud backend is configured via environment variables:
 *   1. Supabase PostgreSQL REST (`SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY`) — 500MB free, zero 1MB cap
 *   2. Upstash Redis REST (`UPSTASH_REDIS_REST_URL` + `UPSTASH_REDIS_REST_TOKEN`)
 *   3. GitHub Private Gist (`GITHUB_TOKEN` + optional `SESSION_GIST_ID`)
 *   4. Custom Cloud KV URL (`SESSION_CLOUD_URL` + optional `SESSION_CLOUD_TOKEN`)
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import {
  isSupabaseConfigured,
  resolveSupabaseServiceKey,
  supabaseGetVaultPayload,
  supabaseUpsertVaultPayload,
  mirrorCustomCommandsToSupabase,
  mirrorTenantAccountsToSupabase,
} from './supabaseVault.ts';
import {
  isGitHubRepoConfigured,
  getGitHubRepoConfig,
  resolveGitHubRepoToken,
  buildGitHubVaultFilePaths,
  githubRepoGetFile,
  githubRepoPutFile,
  type GitHubRepoManifest,
} from './githubRepoVault.ts';
import {
  mergeTenantPlatformSnapshotJson,
  countTenantUsersInSnapshot,
} from './tenantSnapshotMerge.ts';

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
  migratedFromUpstashAt?: number | null;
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

export type CloudVaultProvider = 'supabase' | 'github-repo' | 'upstash' | 'github-gist' | 'custom-url' | 'none';

export type CloudVaultMigrationStatus =
  | 'migrated'
  | 'pending'
  | 'no_legacy_gist'
  | 'no_legacy_redis'
  | 'legacy_redis_unreachable'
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
  githubRepo?: string | null;
  githubBranch?: string | null;
  githubBasePath?: string | null;
  githubMirrorConfigured?: boolean;
  lastGithubMirrorPushAt?: number | null;
  lastGithubCommitSha?: string | null;
  lastGithubMirrorError?: string | null;
  lastMigratedFrom?: CloudVaultProvider | null;
  lastMigratedAt?: number | null;
  hasLegacyGitHubToken?: boolean;
  hasLegacyUpstashRedis?: boolean;
  supabaseNeedsTable?: boolean;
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

  if (input.lastPullFailed && !input.isResetting) {
    return {
      allowPush: false,
      shouldPreserveRemoteSessions: hasLocalSessionsOrWorkers,
      reason: hasLocalSessionsOrWorkers
        ? 'initial_pull_failed_merge_required'
        : 'initial_pull_failed_empty_local',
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

  if (selfApp && ownerApp && selfApp === ownerApp) {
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

export interface MergePreservedVaultSessionsInput {
  localSessions: Record<string, VaultSessionEntry>;
  lastKnownSessions?: Record<string, VaultSessionEntry> | null;
  explicitlyRemovedPhones?: Iterable<string> | null;
  localPrimaryPhone?: string | null;
  isResetting?: boolean;
  isWorkerNode?: boolean;
}

/**
 * Merges currently active on-disk sessions with known un-removed vault sessions so a
 * partial startup/update state (e.g., Primary connected before Secondaries finish restoring)
 * NEVER overwrites and deletes the remaining Cloud Vault sessions.
 */
export function mergePreservedVaultSessions(
  input: MergePreservedVaultSessionsInput
): Record<string, VaultSessionEntry> {
  const merged: Record<string, VaultSessionEntry> = {};
  for (const [k, v] of Object.entries(input.localSessions || {})) {
    const clean = String(v?.phone || k).replace(/\D/g, '');
    if (!clean || !v?.files?.['creds.json']) continue;
    merged[clean] = { ...v, phone: clean };
  }

  if (input.isResetting || input.isWorkerNode) {
    return merged;
  }

  const removed = new Set<string>();
  if (input.explicitlyRemovedPhones) {
    for (const p of input.explicitlyRemovedPhones) {
      const clean = String(p || '').replace(/\D/g, '');
      if (clean) removed.add(clean);
    }
  }

  const cleanLocalPrimary = String(input.localPrimaryPhone || '').replace(/\D/g, '');
  const hasLocalPrimary = Boolean(
    cleanLocalPrimary && merged[cleanLocalPrimary]?.role === 'primary'
  );

  for (const [k, v] of Object.entries(input.lastKnownSessions || {})) {
    const clean = String(v?.phone || k).replace(/\D/g, '');
    if (!clean || !v?.files?.['creds.json']) continue;
    if (removed.has(clean)) continue;
    if (merged[clean]) continue;

    // Avoid dual 'primary' entries if local node already owns an active primary number
    const normalizedRole: 'primary' | 'secondary' =
      hasLocalPrimary && clean !== cleanLocalPrimary ? 'secondary' : v.role;

    merged[clean] = {
      ...v,
      phone: clean,
      role: normalizedRole,
      userJid: v.userJid || `${clean}@s.whatsapp.net`,
    };
  }

  return merged;
}

export interface PlannedVaultSessionRestore {
  phone: string;
  targetRole: 'primary' | 'secondary';
  entry: VaultSessionEntry;
}

/**
 * Classifies Cloud Vault sessions into primary vs secondary restore targets without ever
 * dropping sessions when a primary session already exists on disk or when multiple entries
 * claim role='primary'.
 */
export function planVaultSessionRestore(params: {
  sessions: Record<string, VaultSessionEntry>;
  vaultPrimaryPhone?: string | null;
  hasLocalPrimary: boolean;
  localPrimaryPhone?: string | null;
  foreignVault?: boolean;
  isCredsValid?: (credsJson: string) => boolean;
}): PlannedVaultSessionRestore[] {
  const plan: PlannedVaultSessionRestore[] = [];
  const seenPhones = new Set<string>();
  let primaryAssigned = Boolean(params.hasLocalPrimary);
  const cleanVaultPrimary = String(params.vaultPrimaryPhone || '').replace(/\D/g, '');
  let cleanLocalPrimary = String(params.localPrimaryPhone || '').replace(/\D/g, '');

  const entries = Object.entries(params.sessions || {});
  // Sort so explicit primary candidate comes first when primary slot is unclaimed
  entries.sort(([kA, a], [kB, b]) => {
    const pA = String(a?.phone || kA).replace(/\D/g, '');
    const pB = String(b?.phone || kB).replace(/\D/g, '');
    const score = (p: string, e?: VaultSessionEntry) =>
      (!params.foreignVault && cleanVaultPrimary && p === cleanVaultPrimary ? 2 : 0) +
      (e?.role === 'primary' ? 1 : 0);
    return score(pB, b) - score(pA, a);
  });

  for (const [phoneKey, entry] of entries) {
    const credsJson = entry?.files?.['creds.json'];
    if (!credsJson || typeof credsJson !== 'string') continue;
    if (params.isCredsValid && !params.isCredsValid(credsJson)) continue;

    const cleanPhone = String(entry.phone || phoneKey).replace(/\D/g, '');
    if (!cleanPhone || seenPhones.has(cleanPhone)) continue;
    seenPhones.add(cleanPhone);

    const claimsPrimary =
      entry.role === 'primary' ||
      (!params.foreignVault && Boolean(cleanVaultPrimary) && cleanPhone === cleanVaultPrimary);

    if (!primaryAssigned && (claimsPrimary || plan.length === 0)) {
      primaryAssigned = true;
      cleanLocalPrimary = cleanPhone;
      plan.push({ phone: cleanPhone, targetRole: 'primary', entry });
    } else if (primaryAssigned && cleanLocalPrimary && cleanPhone === cleanLocalPrimary) {
      // Matches active primary phone: allow startup/import to supplement missing key files cleanly
      plan.push({ phone: cleanPhone, targetRole: 'primary', entry });
    } else {
      // Never drop extra sessions (even if entry.role === 'primary'): restore to secondary slot
      plan.push({ phone: cleanPhone, targetRole: 'secondary', entry });
    }
  }

  return plan;
}

export const PAIRING_DB_SYNC_DELAY_MS = 400;
export const PAIRING_CLOUD_SYNC_DELAY_MS = 600;

export interface ForeignVaultTakeoverInput {
  foreignVault: boolean;
  envExplicitWorker: boolean;
  selfUrl?: string | null;
  ownerUrl?: string | null;
  knownWorkerUrls?: string[] | null;
  workerVaults?: Record<string, WorkerVaultBackupEntry> | null;
  hasLocalPrimary: boolean;
  hasLocalSecondary: boolean;
  ownerReachable: boolean;
}

export interface ForeignVaultTakeoverDecision {
  treatAsWorker: boolean;
  reason:
    | 'already_primary'
    | 'explicit_worker_env'
    | 'listed_worker_node'
    | 'has_local_sessions'
    | 'owner_node_online'
    | 'owner_unreachable_takeover';
}

/**
 * Pure takeover guard for relaunched/migrated servers:
 * When a new Heroku/Render app connects to an existing Cloud Vault WITHOUT explicit worker env vars,
 * NOT listed in knownWorkerUrls/workerVaults, holding 0 local sessions, and the old ownerUrl is dead/deleted,
 * promote this server as Primary so users' paired sessions & settings recover automatically instead of locking out.
 */
export function evaluateForeignVaultTakeover(
  input: ForeignVaultTakeoverInput
): ForeignVaultTakeoverDecision {
  if (!input.foreignVault) {
    return { treatAsWorker: false, reason: 'already_primary' };
  }
  if (input.envExplicitWorker) {
    return { treatAsWorker: true, reason: 'explicit_worker_env' };
  }

  const selfKey = normalizeClusterUrlKey(input.selfUrl);
  const ownerKey = normalizeClusterUrlKey(input.ownerUrl);
  if (selfKey && (!ownerKey || selfKey !== ownerKey)) {
    const listedWorkers = new Set<string>();
    if (Array.isArray(input.knownWorkerUrls)) {
      for (const u of input.knownWorkerUrls) {
        const clean = normalizeClusterUrlKey(u);
        if (clean) listedWorkers.add(clean);
      }
    }
    if (input.workerVaults && typeof input.workerVaults === 'object') {
      for (const [wk, wv] of Object.entries(input.workerVaults)) {
        const c1 = normalizeClusterUrlKey(wk);
        const c2 = normalizeClusterUrlKey(wv?.workerUrl);
        if (c1) listedWorkers.add(c1);
        if (c2) listedWorkers.add(c2);
      }
    }
    if (listedWorkers.has(selfKey)) {
      return { treatAsWorker: true, reason: 'listed_worker_node' };
    }
  }

  if (input.hasLocalPrimary || input.hasLocalSecondary) {
    return { treatAsWorker: true, reason: 'has_local_sessions' };
  }
  if (input.ownerReachable) {
    return { treatAsWorker: true, reason: 'owner_node_online' };
  }

  return { treatAsWorker: false, reason: 'owner_unreachable_takeover' };
}

export const PROCESS_BOOT_INSTANCE_ID = crypto.randomUUID();

export async function probeVaultOwnerHealth(
  ownerUrl: string | null | undefined,
  timeoutMs = 3500,
  selfInstanceId?: string | null
): Promise<boolean> {
  const cleanKey = normalizeClusterUrlKey(ownerUrl);
  if (!cleanKey || isEphemeralPreviewOrPlaceholderUrl(cleanKey)) {
    return false;
  }
  try {
    const res = await fetch(`${cleanKey}/api/health`, {
      method: 'GET',
      headers: { Accept: 'application/json', 'User-Agent': 'mr-ali-md-vault-probe/1.0' },
      signal: AbortSignal.timeout(Math.max(1000, timeoutMs)),
    });
    if (res.ok) {
      if (selfInstanceId) {
        try {
          const data = (await res.json()) as { instanceId?: string } | null;
          if (data?.instanceId && String(data.instanceId) === String(selfInstanceId)) {
            // Self-ping matched our own running process UUID: this dyno IS the owner node, NOT a worker!
            return false;
          }
        } catch {
          // Non-JSON 200 response still counts as reachable remote server
        }
      }
      return true;
    }
    return res.status === 401 || res.status === 403;
  } catch {
    return false;
  }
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

export function encryptSettingsVaultPayload(
  vault: SettingsVault,
  secret: string
): EncryptedVaultEnvelope {
  const key = deriveAesKey(secret);
  const iv = crypto.randomBytes(12);
  const raw = Buffer.from(JSON.stringify(vault), 'utf8');
  const compressed = zlib.gzipSync(raw, { level: 1 });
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

function stripEnvValueQuotes(raw: string | undefined): string {
  const trimmed = String(raw || '').trim();
  if (
    trimmed.length >= 2 &&
    ((trimmed.startsWith('"') && trimmed.endsWith('"')) ||
      (trimmed.startsWith("'") && trimmed.endsWith("'")))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

export interface SanitizedUpstashRestConfig {
  baseUrl: string;
  token: string;
}

/**
 * Sanitizes UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN pasted from
 * Upstash .env snippets (strips accidental surrounding quotes, leading "Bearer ",
 * and trailing slashes).
 */
export function sanitizeUpstashRestConfig(
  env: NodeJS.ProcessEnv = process.env
): SanitizedUpstashRestConfig | null {
  const rawUrl = stripEnvValueQuotes(env.UPSTASH_REDIS_REST_URL);
  const rawToken = stripEnvValueQuotes(env.UPSTASH_REDIS_REST_TOKEN).replace(/^Bearer\s+/i, '').trim();
  if (!rawUrl || !rawToken) return null;
  try {
    const parsed = new URL(/^https?:\/\//i.test(rawUrl) ? rawUrl : `https://${rawUrl}`);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    const baseUrl = `${parsed.protocol}//${parsed.host}${parsed.pathname}`.replace(/\/+$/, '');
    return { baseUrl, token: rawToken };
  } catch {
    return null;
  }
}

export class UpstashHttpError extends Error {
  public readonly status: number;
  public readonly detail: string;

  constructor(status: number, detail = '', operation = 'GET') {
    const cleanDetail = detail.trim();
    super(
      cleanDetail
        ? `Upstash ${operation} failed (${status}): ${cleanDetail}`
        : `Upstash ${operation} failed (${status})`
    );
    this.name = 'UpstashHttpError';
    this.status = status;
    this.detail = cleanDetail;
  }
}

export function extractUpstashErrorDetail(rawBody: string): string {
  const trimmed = String(rawBody || '').trim();
  if (!trimmed) return '';
  try {
    const parsed = JSON.parse(trimmed) as { error?: unknown; message?: unknown };
    const msg = typeof parsed?.error === 'string'
      ? parsed.error
      : typeof parsed?.message === 'string'
      ? parsed.message
      : '';
    if (msg.trim()) return msg.trim().slice(0, 160);
  } catch {}
  return trimmed.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 160);
}

export function formatLegacyUpstashFailure(
  err: unknown,
  supabaseAlreadyHasData: boolean
): { status: CloudVaultMigrationStatus; message: string } {
  const httpStatus = err instanceof UpstashHttpError ? err.status : 0;
  const detail = err instanceof UpstashHttpError ? err.detail : String((err as any)?.message || '');
  const lower = detail.toLowerCase();

  if (httpStatus === 401 || httpStatus === 403 || httpStatus === 404) {
    const isLimit =
      lower.includes('limit') ||
      lower.includes('quota') ||
      lower.includes('max') ||
      lower.includes('exceeded');
    const isArchivedOrDeleted =
      lower.includes('archived') ||
      lower.includes('deleted') ||
      lower.includes('not found') ||
      lower.includes('disabled') ||
      lower.includes('paused');
    const reason = isLimit
      ? `Upstash Redis free limit exceeded (${httpStatus}${detail ? `: ${detail}` : ''})`
      : isArchivedOrDeleted
      ? `Old Upstash Redis database is archived/deleted (${httpStatus})`
      : `Old Upstash Redis rejected access (${httpStatus} — deleted, paused, quota full, or wrong token${detail ? `: ${detail}` : ''})`;
    const guidance = supabaseAlreadyHasData
      ? 'Supabase is already active with your data — you can safely delete UPSTASH_REDIS_REST_URL & UPSTASH_REDIS_REST_TOKEN from Config Vars.'
      : 'Supabase is active & protecting new data. Remove old UPSTASH_REDIS_REST_URL & UPSTASH_REDIS_REST_TOKEN from Config Vars if you already deleted Redis (or verify your Upstash REST token).';
    return {
      status: 'legacy_redis_unreachable',
      message: `${reason}. ${guidance}`,
    };
  }

  return {
    status: 'failed',
    message: `Upstash Redis → Supabase check failed: ${(err as any)?.message || 'Unknown error'}`,
  };
}

export function detectCloudVaultProvider(env: NodeJS.ProcessEnv = process.env): CloudVaultProvider {
  const forced = String(env.CLOUD_VAULT_PROVIDER || '').trim().toLowerCase();
  if (forced === 'github-repo' || forced === 'github') {
    if (isGitHubRepoConfigured(env)) return 'github-repo';
  }
  if (isSupabaseConfigured(env)) {
    return 'supabase';
  }
  if (isGitHubRepoConfigured(env)) {
    return 'github-repo';
  }
  if (sanitizeUpstashRestConfig(env)) {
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
  if (Array.isArray(vault.knownWorkerUrls) && vault.knownWorkerUrls.length > 0) return true;
  if (vault.botSettings?.cluster_worker_urls && vault.botSettings.cluster_worker_urls.trim().length > 0) return true;
  if (countTenantUsersInSnapshot(vault.botSettings?.multi_tenant_platform_snapshot_v1) > 0) return true;
  if (Array.isArray(vault.customCommands) && vault.customCommands.length > 0) return true;
  if (Array.isArray(vault.customCategories) && vault.customCategories.length > 0) return true;
  if (Array.isArray(vault.deletedBuiltInCommands) && vault.deletedBuiltInCommands.length > 0) return true;
  if (Array.isArray(vault.autoJoins) && vault.autoJoins.length > 0) return true;
  return false;
}

export function scoreVaultRichness(vault: MultiSessionVault | null | undefined): number {
  if (!vault || typeof vault !== 'object') return 0;
  const sessionCount = Object.keys(vault.sessions || {}).length;
  const workerSessions = countWorkerVaultSessions(vault.workerVaults);
  const workerUrls = extractNormalizedWorkerUrlList(
    vault.botSettings?.cluster_worker_urls,
    vault.knownWorkerUrls
  ).length;
  const tenantUsers = countTenantUsersInSnapshot(vault.botSettings?.multi_tenant_platform_snapshot_v1);
  const customCommands = Array.isArray(vault.customCommands) ? vault.customCommands.length : 0;
  const autoJoins = Array.isArray(vault.autoJoins) ? vault.autoJoins.length : 0;
  return (
    sessionCount * 100 +
    workerSessions * 80 +
    tenantUsers * 50 +
    workerUrls * 30 +
    customCommands * 10 +
    autoJoins * 5
  );
}

/**
 * Pure anti-catastrophic-shrink check: ensures an outgoing vault push can NEVER
 * collapse a previously populated remote vault down to 0 sessions, 0 workers, or 0 tenants
 * unless explicitly resetting or every removed item was explicitly deleted by the admin.
 */
export function evaluateVaultShrinkGuard(params: {
  outgoing: MultiSessionVault;
  remoteBaseline: MultiSessionVault | null | undefined;
  isResetting?: boolean;
  isWorkerNode?: boolean;
  explicitlyRemovedPhones?: Iterable<string> | null;
  explicitlyRemovedWorkerUrls?: Iterable<string> | null;
  explicitlyClearedAllTenants?: boolean;
}): { blocked: boolean; reason: string } {
  if (!params.remoteBaseline || params.isResetting || params.isWorkerNode) {
    return { blocked: false, reason: 'ok' };
  }

  const removedPhones = new Set<string>();
  for (const p of params.explicitlyRemovedPhones || []) {
    const clean = String(p || '').replace(/\D/g, '');
    if (clean) removedPhones.add(clean);
  }
  const remoteSessionPhones = Object.keys(params.remoteBaseline.sessions || {})
    .map((p) => p.replace(/\D/g, ''))
    .filter(Boolean);
  const outgoingSessionPhones = new Set(
    Object.keys(params.outgoing.sessions || {})
      .map((p) => p.replace(/\D/g, ''))
      .filter(Boolean)
  );
  const unexplainedMissingSessions = remoteSessionPhones.filter(
    (p) => !outgoingSessionPhones.has(p) && !removedPhones.has(p)
  );
  if (remoteSessionPhones.length > 0 && unexplainedMissingSessions.length > 0) {
    return {
      blocked: true,
      reason: `unexplained_session_drop:${unexplainedMissingSessions.length}`,
    };
  }

  const removedWorkers = new Set<string>();
  for (const u of params.explicitlyRemovedWorkerUrls || []) {
    const clean = normalizeClusterUrlKey(u);
    if (clean) removedWorkers.add(clean);
  }
  const remoteWorkers = extractNormalizedWorkerUrlList(
    params.remoteBaseline.botSettings?.cluster_worker_urls,
    params.remoteBaseline.knownWorkerUrls
  );
  const outgoingWorkers = new Set(
    extractNormalizedWorkerUrlList(
      params.outgoing.botSettings?.cluster_worker_urls,
      params.outgoing.knownWorkerUrls
    )
  );
  const unexplainedMissingWorkers = remoteWorkers.filter(
    (u) => !outgoingWorkers.has(u) && !removedWorkers.has(u)
  );
  if (remoteWorkers.length > 0 && unexplainedMissingWorkers.length > 0) {
    return {
      blocked: true,
      reason: `unexplained_worker_drop:${unexplainedMissingWorkers.length}`,
    };
  }

  const remoteTenants = countTenantUsersInSnapshot(
    params.remoteBaseline.botSettings?.multi_tenant_platform_snapshot_v1
  );
  const outgoingTenants = countTenantUsersInSnapshot(
    params.outgoing.botSettings?.multi_tenant_platform_snapshot_v1
  );
  if (remoteTenants > 0 && outgoingTenants < remoteTenants && !params.explicitlyClearedAllTenants) {
    return {
      blocked: true,
      reason: `unexplained_tenant_drop:${remoteTenants}->${outgoingTenants}`,
    };
  }

  return { blocked: false, reason: 'ok' };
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

const FACTORY_DEFAULT_AUTO_JOIN_INVITE = '0029Vb78kB48kyyJDcRGII1m';

export const FACTORY_DEFAULT_BOT_SETTINGS: Readonly<Record<string, string>> = Object.freeze({
  bot_name: 'ALI-MD BOT',
  prefix: '.',
  owner_name: 'ALI-MD Owner',
  welcome_msg_enabled: 'true',
  response_footer: '⚡ Powered by ALI-MD BOT',
  menu_image_url: '/assets/aistudio/file_00000000de588208b20749b6aeb2ed64_7f8debe1.png',
  menu_image_enabled: 'true',
  bot_mode: 'public',
  keep_alive_enabled: 'true',
  keep_alive_interval_minutes: '5',
  custom_pairing_code_enabled: 'false',
  custom_pairing_code: '',
  auto_join_on_connect_enabled: 'true',
  menu_forward_channel_enabled: 'true',
  menu_forward_channel_link: 'https://whatsapp.com/channel/0029Vb78kB48kyyJDcRGII1m',
  menu_forward_channel_jid: '',
  menu_forward_channel_name: '',
  menu_forward_channel_server_msg_id: '',
  render_url: DEFAULT_FALLBACK_RENDER_URL,
  reset_foreign_channel_jid_v3: 'true',
  cluster_load_balancer_strategy: 'least_loaded',
  max_local_sessions: 'auto',
  is_cluster_worker: 'false',
  primary_server_url: '',
  cluster_worker_urls: '',
});

export function isFactoryDefaultBotSetting(key: string, value: string | undefined | null): boolean {
  const normalized = String(value ?? '').trim();
  if (!normalized) return true;
  if (key === 'render_url') {
    return (
      normalizeClusterUrlKey(normalized) === normalizeClusterUrlKey(DEFAULT_FALLBACK_RENDER_URL) ||
      isEphemeralPreviewOrPlaceholderUrl(normalized)
    );
  }
  const def = FACTORY_DEFAULT_BOT_SETTINGS[key];
  if (def !== undefined) {
    return normalized === def;
  }
  return false;
}

function parseSettingTimestampsBlob(
  settings?: Record<string, string> | null,
  explicit?: Record<string, number> | null
): Record<string, number> {
  const out: Record<string, number> = {};
  const rawJson = settings?.bot_settings_timestamps_v1;
  if (rawJson && typeof rawJson === 'string') {
    try {
      const parsed = JSON.parse(rawJson);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        for (const [k, v] of Object.entries(parsed)) {
          const n = Number(v);
          if (k && Number.isFinite(n) && n > 0) out[k] = n;
        }
      }
    } catch {}
  }
  if (explicit && typeof explicit === 'object') {
    for (const [k, v] of Object.entries(explicit)) {
      const n = Number(v);
      if (k && Number.isFinite(n) && n > 0) {
        out[k] = Math.max(out[k] || 0, n);
      }
    }
  }
  return out;
}

function extractNormalizedWorkerUrlList(
  rawSetting?: string | null,
  extraList?: string[] | null
): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const push = (u?: string | null) => {
    const clean = normalizeClusterUrlKey(u);
    if (clean && !seen.has(clean)) {
      seen.add(clean);
      out.push(clean);
    }
  };
  if (typeof rawSetting === 'string' && rawSetting.trim()) {
    for (const part of rawSetting.split(/[\r\n,;]+/)) {
      push(part);
    }
  }
  if (Array.isArray(extraList)) {
    for (const u of extraList) push(u);
  }
  return out;
}

export interface MergeProtectedBotSettingsResult {
  botSettings: Record<string, string>;
  settingTimestamps: Record<string, number>;
  knownWorkerUrls: string[];
}

/**
 * Pure non-destructive settings merger that prevents a freshly booted/crashed dyno holding
 * factory-default SQLite settings from EVER overwriting custom remote bot settings,
 * Heroku cluster worker URLs, per-session prefs, or Bot Creator accounts.
 */
export function mergeProtectedBotSettings(
  localSettings: Record<string, string> | null | undefined,
  remoteSettings: Record<string, string> | null | undefined,
  options?: {
    localTimestamps?: Record<string, number> | null;
    remoteTimestamps?: Record<string, number> | null;
    localKnownWorkerUrls?: string[] | null;
    remoteKnownWorkerUrls?: string[] | null;
    explicitlyRemovedWorkerUrls?: Iterable<string> | null;
    explicitlyClearedAllTenants?: boolean;
  }
): MergeProtectedBotSettingsResult {
  const localMap: Record<string, string> = { ...(localSettings || {}) };
  const remoteMap: Record<string, string> = { ...(remoteSettings || {}) };
  const localTsMap = parseSettingTimestampsBlob(localMap, options?.localTimestamps);
  const remoteTsMap = parseSettingTimestampsBlob(remoteMap, options?.remoteTimestamps);

  const merged: Record<string, string> = {};
  const mergedTs: Record<string, number> = {};

  // 1. Protect multi-tenant Bot Creator accounts & configs
  const localTenantSnap = localMap.multi_tenant_platform_snapshot_v1;
  const remoteTenantSnap = remoteMap.multi_tenant_platform_snapshot_v1;
  if (remoteTenantSnap && countTenantUsersInSnapshot(remoteTenantSnap) > 0 && !options?.explicitlyClearedAllTenants) {
    merged.multi_tenant_platform_snapshot_v1 = mergeTenantPlatformSnapshotJson(
      localTenantSnap,
      remoteTenantSnap,
      { allowDeletion: false }
    );
    const ts = Math.max(
      localTsMap.multi_tenant_platform_snapshot_v1 || 0,
      remoteTsMap.multi_tenant_platform_snapshot_v1 || 0
    );
    if (ts > 0) mergedTs.multi_tenant_platform_snapshot_v1 = ts;
  } else if (localTenantSnap !== undefined) {
    merged.multi_tenant_platform_snapshot_v1 = localTenantSnap;
    if (localTsMap.multi_tenant_platform_snapshot_v1) {
      mergedTs.multi_tenant_platform_snapshot_v1 = localTsMap.multi_tenant_platform_snapshot_v1;
    }
  } else if (remoteTenantSnap !== undefined) {
    merged.multi_tenant_platform_snapshot_v1 = remoteTenantSnap;
    if (remoteTsMap.multi_tenant_platform_snapshot_v1) {
      mergedTs.multi_tenant_platform_snapshot_v1 = remoteTsMap.multi_tenant_platform_snapshot_v1;
    }
  }

  // 2. Non-destructive Heroku worker server pool merge (honors explicit admin removals only)
  const removedWorkerSet = new Set<string>();
  if (options?.explicitlyRemovedWorkerUrls) {
    for (const u of options.explicitlyRemovedWorkerUrls) {
      const clean = normalizeClusterUrlKey(u);
      if (clean) removedWorkerSet.add(clean);
    }
  }
  const localWorkers = extractNormalizedWorkerUrlList(
    localMap.cluster_worker_urls,
    options?.localKnownWorkerUrls
  );
  const remoteWorkers = extractNormalizedWorkerUrlList(
    remoteMap.cluster_worker_urls,
    options?.remoteKnownWorkerUrls
  );
  const mergedWorkersSet = new Set<string>();
  for (const w of remoteWorkers) {
    if (!removedWorkerSet.has(w)) mergedWorkersSet.add(w);
  }
  for (const w of localWorkers) {
    mergedWorkersSet.add(w);
  }
  const knownWorkerUrls = Array.from(mergedWorkersSet);
  if (knownWorkerUrls.length > 0) {
    merged.cluster_worker_urls = knownWorkerUrls.join('\n');
    const ts = Math.max(localTsMap.cluster_worker_urls || 0, remoteTsMap.cluster_worker_urls || 0);
    if (ts > 0) mergedTs.cluster_worker_urls = ts;
  } else if (localMap.cluster_worker_urls !== undefined || remoteMap.cluster_worker_urls !== undefined) {
    merged.cluster_worker_urls = '';
    const ts = Math.max(localTsMap.cluster_worker_urls || 0, remoteTsMap.cluster_worker_urls || 0);
    if (ts > 0) mergedTs.cluster_worker_urls = ts;
  }

  // 3. Protect all remaining bot settings using per-key timestamps + factory-default awareness
  const allKeys = new Set<string>([...Object.keys(remoteMap), ...Object.keys(localMap)]);
  allKeys.delete('bot_settings_timestamps_v1');
  allKeys.delete('multi_tenant_platform_snapshot_v1');
  allKeys.delete('cluster_worker_urls');

  for (const key of allKeys) {
    const hasLocal = Object.prototype.hasOwnProperty.call(localMap, key) && localMap[key] !== undefined;
    const hasRemote = Object.prototype.hasOwnProperty.call(remoteMap, key) && remoteMap[key] !== undefined;
    const localVal = hasLocal ? String(localMap[key]) : '';
    const remoteVal = hasRemote ? String(remoteMap[key]) : '';
    const lTs = localTsMap[key] || 0;
    const rTs = remoteTsMap[key] || 0;

    if (!hasLocal && hasRemote) {
      merged[key] = remoteVal;
      if (rTs > 0) mergedTs[key] = rTs;
      continue;
    }
    if (hasLocal && !hasRemote) {
      merged[key] = localVal;
      if (lTs > 0) mergedTs[key] = lTs;
      continue;
    }
    if (localVal === remoteVal) {
      merged[key] = localVal;
      const ts = Math.max(lTs, rTs);
      if (ts > 0) mergedTs[key] = ts;
      continue;
    }

    const localIsDefault = isFactoryDefaultBotSetting(key, localVal);
    const remoteIsDefault = isFactoryDefaultBotSetting(key, remoteVal);

    // Low-priority auto-detected render_url (timestamp <= 1) must never beat a real saved remote render_url
    if (key === 'render_url' && lTs <= 1 && !remoteIsDefault) {
      merged[key] = remoteVal;
      if (rTs > 0) mergedTs[key] = rTs;
      continue;
    }

    if (lTs > rTs && !(localIsDefault && !remoteIsDefault && lTs <= 1)) {
      merged[key] = localVal;
      if (lTs > 0) mergedTs[key] = lTs;
    } else if (rTs > lTs) {
      merged[key] = remoteVal;
      if (rTs > 0) mergedTs[key] = rTs;
    } else {
      // Tie (including both untimestamped / 0 on fresh dyno): never overwrite custom remote setting with factory default!
      if (localIsDefault && !remoteIsDefault) {
        merged[key] = remoteVal;
        if (rTs > 0) mergedTs[key] = rTs;
      } else if (!localIsDefault && remoteIsDefault) {
        merged[key] = localVal;
        if (lTs > 0) mergedTs[key] = lTs;
      } else if (
        (key.startsWith('session_prefs_') ||
          key === 'group_moderation_store_json' ||
          key === 'group_time_schedules_v1') &&
        remoteVal.length > localVal.length
      ) {
        merged[key] = remoteVal;
        if (rTs > 0) mergedTs[key] = rTs;
      } else {
        merged[key] = localVal;
        const ts = Math.max(lTs, rTs);
        if (ts > 0) mergedTs[key] = ts;
      }
    }
  }

  if (Object.keys(mergedTs).length > 0) {
    merged.bot_settings_timestamps_v1 = JSON.stringify(mergedTs);
  }

  return {
    botSettings: merged,
    settingTimestamps: mergedTs,
    knownWorkerUrls,
  };
}

function isOnlyFactoryDefaultAutoJoins(entries?: VaultAutoJoinEntry[] | null): boolean {
  if (!Array.isArray(entries) || entries.length === 0) return true;
  if (entries.length === 1) {
    const item = entries[0];
    if (
      item?.invite_code === FACTORY_DEFAULT_AUTO_JOIN_INVITE ||
      String(item?.original_link || '').includes(FACTORY_DEFAULT_AUTO_JOIN_INVITE)
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Pure non-destructive vault guard applied right before pushing a local MultiSessionVault
 * to Cloud Vault so a freshly booted, partially restored, or single-paired node NEVER erases
 * remote paired WhatsApp sessions, worker server vaults, cluster URLs, custom bot settings,
 * custom commands, auto-joins, or Bot Creator accounts (`multi_tenant_platform_snapshot_v1`).
 */
export function mergeRemoteVaultProtection(
  localVault: MultiSessionVault,
  remoteVault: MultiSessionVault | null | undefined,
  options?: {
    isResetting?: boolean;
    isWorkerNode?: boolean;
    explicitlyRemovedPhones?: Iterable<string> | null;
    explicitlyRemovedWorkerUrls?: Iterable<string> | null;
    explicitlyClearedAllTenants?: boolean;
  }
): MultiSessionVault {
  if (!remoteVault || options?.isResetting || options?.isWorkerNode) {
    return localVault;
  }

  // 1. Non-destructive session union (honoring explicit disconnects / unlinks)
  const mergedSessions = mergePreservedVaultSessions({
    localSessions: localVault.sessions || {},
    lastKnownSessions: remoteVault.sessions || {},
    explicitlyRemovedPhones: options?.explicitlyRemovedPhones,
    localPrimaryPhone: localVault.primaryPhone,
    isResetting: false,
    isWorkerNode: false,
  });

  // 2. Non-destructive workerVaults union (per worker URL + per phone)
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
        const mergedUserSettings =
          (entry.updatedAt || 0) >= (existing.updatedAt || 0)
            ? { ...(existing.userSettings || {}), ...(entry.userSettings || {}) }
            : { ...(entry.userSettings || {}), ...(existing.userSettings || {}) };
        mergedWorkerVaults[normKey] = {
          workerUrl: normKey,
          updatedAt: Math.max(existing.updatedAt || 0, entry.updatedAt || 0),
          sessions: combinedSessions,
          ...(Object.keys(mergedUserSettings).length > 0 ? { userSettings: mergedUserSettings } : {}),
        };
      }
    }
  };
  addWorkerVaults(remoteVault.workerVaults);
  addWorkerVaults(localVault.workerVaults);

  // 3 & 4. Protect ALL botSettings + knownWorkerUrls + cluster_worker_urls + Bot Creator accounts
  const protectedSettings = mergeProtectedBotSettings(
    localVault.botSettings,
    remoteVault.botSettings,
    {
      localKnownWorkerUrls: localVault.knownWorkerUrls,
      remoteKnownWorkerUrls: remoteVault.knownWorkerUrls,
      explicitlyRemovedWorkerUrls: options?.explicitlyRemovedWorkerUrls,
      explicitlyClearedAllTenants: options?.explicitlyClearedAllTenants,
    }
  );

  // 5. Preserve remote autoJoins if local only has empty or factory-default channel
  const mergedAutoJoins =
    isOnlyFactoryDefaultAutoJoins(localVault.autoJoins) &&
    Array.isArray(remoteVault.autoJoins) &&
    !isOnlyFactoryDefaultAutoJoins(remoteVault.autoJoins)
      ? remoteVault.autoJoins
      : localVault.autoJoins ?? remoteVault.autoJoins;

  // 6. Union customCommands, customCategories, and deletedBuiltInCommands safely
  let mergedCustomCommands = localVault.customCommands;
  if (Array.isArray(remoteVault.customCommands) && remoteVault.customCommands.length > 0) {
    if (!Array.isArray(localVault.customCommands) || localVault.customCommands.length === 0) {
      mergedCustomCommands = remoteVault.customCommands;
    } else {
      const cmdMap = new Map<string, VaultCommandEntry>();
      for (const c of remoteVault.customCommands) {
        if (c?.name) cmdMap.set(c.name.toLowerCase(), c);
      }
      for (const c of localVault.customCommands) {
        if (!c?.name) continue;
        const key = c.name.toLowerCase();
        const prev = cmdMap.get(key);
        if (!prev || (c.updated_at || 0) >= (prev.updated_at || 0)) {
          cmdMap.set(key, c);
        }
      }
      mergedCustomCommands = Array.from(cmdMap.values());
    }
  }

  let mergedCustomCategories = localVault.customCategories;
  if (Array.isArray(remoteVault.customCategories) && remoteVault.customCategories.length > 0) {
    if (!Array.isArray(localVault.customCategories) || localVault.customCategories.length === 0) {
      mergedCustomCategories = remoteVault.customCategories;
    } else {
      const catMap = new Map<string, VaultCategoryEntry>();
      for (const c of remoteVault.customCategories) {
        if (c?.name) catMap.set(c.name.toLowerCase(), c);
      }
      for (const c of localVault.customCategories) {
        if (c?.name) catMap.set(c.name.toLowerCase(), c);
      }
      mergedCustomCategories = Array.from(catMap.values());
    }
  }

  const mergedDeletedBuiltIns =
    Array.isArray(localVault.deletedBuiltInCommands) || Array.isArray(remoteVault.deletedBuiltInCommands)
      ? Array.from(
          new Set([
            ...(remoteVault.deletedBuiltInCommands || []),
            ...(localVault.deletedBuiltInCommands || []),
          ])
        )
      : localVault.deletedBuiltInCommands;

  return {
    ...localVault,
    primaryPhone: localVault.primaryPhone || remoteVault.primaryPhone || null,
    knownWorkerUrls:
      protectedSettings.knownWorkerUrls.length > 0
        ? protectedSettings.knownWorkerUrls
        : localVault.knownWorkerUrls,
    sessions: mergedSessions,
    workerVaults: Object.keys(mergedWorkerVaults).length > 0 ? mergedWorkerVaults : localVault.workerVaults,
    botSettings:
      Object.keys(protectedSettings.botSettings).length > 0
        ? protectedSettings.botSettings
        : localVault.botSettings,
    autoJoins: mergedAutoJoins,
    customCommands: mergedCustomCommands,
    customCategories: mergedCustomCategories,
    deletedBuiltInCommands: mergedDeletedBuiltIns,
  };
}

/**
 * Pure non-destructive SettingsVault guard applied right before pushing SettingsVault
 * so a freshly booted dyno NEVER clobbers remote bot settings, Heroku worker URLs, or tenant accounts.
 */
export function mergeRemoteSettingsVaultProtection(
  localVault: SettingsVault,
  remoteSettingsVault?: SettingsVault | null,
  remoteMainVault?: MultiSessionVault | null,
  options?: {
    isWorkerNode?: boolean;
    explicitlyRemovedWorkerUrls?: Iterable<string> | null;
    explicitlyClearedAllTenants?: boolean;
  }
): SettingsVault {
  if (options?.isWorkerNode || (!remoteSettingsVault && !remoteMainVault)) {
    return localVault;
  }

  // Combine remote SettingsVault over remote MainVault as the freshest known remote baseline
  const remoteBaseline = remoteSettingsVault && remoteMainVault
    ? mergeProtectedBotSettings(remoteSettingsVault.botSettings, remoteMainVault.botSettings, {
        localTimestamps: remoteSettingsVault.settingTimestamps,
        localKnownWorkerUrls: remoteSettingsVault.knownWorkerUrls,
        remoteKnownWorkerUrls: remoteMainVault.knownWorkerUrls,
      })
    : remoteSettingsVault
    ? {
        botSettings: remoteSettingsVault.botSettings || {},
        settingTimestamps: parseSettingTimestampsBlob(
          remoteSettingsVault.botSettings,
          remoteSettingsVault.settingTimestamps
        ),
        knownWorkerUrls: extractNormalizedWorkerUrlList(
          remoteSettingsVault.botSettings?.cluster_worker_urls,
          remoteSettingsVault.knownWorkerUrls
        ),
      }
    : {
        botSettings: remoteMainVault?.botSettings || {},
        settingTimestamps: parseSettingTimestampsBlob(remoteMainVault?.botSettings),
        knownWorkerUrls: extractNormalizedWorkerUrlList(
          remoteMainVault?.botSettings?.cluster_worker_urls,
          remoteMainVault?.knownWorkerUrls
        ),
      };

  const merged = mergeProtectedBotSettings(localVault.botSettings, remoteBaseline.botSettings, {
    localTimestamps: localVault.settingTimestamps,
    remoteTimestamps: remoteBaseline.settingTimestamps,
    localKnownWorkerUrls: localVault.knownWorkerUrls,
    remoteKnownWorkerUrls: remoteBaseline.knownWorkerUrls,
    explicitlyRemovedWorkerUrls: options?.explicitlyRemovedWorkerUrls,
    explicitlyClearedAllTenants: options?.explicitlyClearedAllTenants,
  });

  return {
    ...localVault,
    ownerUrl:
      localVault.ownerUrl && !isEphemeralPreviewOrPlaceholderUrl(localVault.ownerUrl)
        ? localVault.ownerUrl
        : remoteSettingsVault?.ownerUrl || remoteMainVault?.ownerUrl || localVault.ownerUrl || null,
    ownerAppName:
      localVault.ownerAppName ||
      remoteSettingsVault?.ownerAppName ||
      remoteMainVault?.ownerAppName ||
      null,
    knownWorkerUrls: merged.knownWorkerUrls,
    botSettings: merged.botSettings,
    settingTimestamps:
      Object.keys(merged.settingTimestamps).length > 0
        ? merged.settingTimestamps
        : localVault.settingTimestamps,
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

  // CRITICAL: Each provider uses its own independent token fallback so deleting legacy
  // Upstash Redis or GitHub env vars after migrating to Supabase NEVER breaks decryption!
  if (provider === 'supabase') {
    return resolveSupabaseServiceKey(env) || 'mr-ali-md-default-vault-key-v1';
  }
  if (provider === 'github-repo') {
    return resolveGitHubRepoToken(env) || 'mr-ali-md-default-vault-key-v1';
  }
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
    resolveSupabaseServiceKey(env) ||
    resolveGitHubRepoToken(env) ||
    env.GITHUB_TOKEN?.trim() ||
    env.GH_TOKEN?.trim() ||
    env.UPSTASH_REDIS_REST_TOKEN?.trim() ||
    'mr-ali-md-default-vault-key-v1'
  );
}

/**
 * Ordered deduplicated candidate secrets used during decryption / auto-migration
 * (e.g. decrypting an older Upstash Redis or GitHub Gist vault while migrating to Supabase or GitHub Repo).
 */
export function getCandidateVaultDecryptionSecrets(
  env: NodeJS.ProcessEnv = process.env,
  provider: CloudVaultProvider = detectCloudVaultProvider(env)
): string[] {
  const candidates = [
    resolveVaultEncryptionSecret(env, provider),
    env.SESSION_ENCRYPTION_KEY?.trim(),
    env.ADMIN_PASSWORD?.trim(),
    resolveSupabaseServiceKey(env),
    resolveGitHubRepoToken(env),
    env.UPSTASH_REDIS_REST_TOKEN?.trim(),
    env.GITHUB_TOKEN?.trim(),
    env.GH_TOKEN?.trim(),
    env.SESSION_CLOUD_TOKEN?.trim(),
    'admin123',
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
  private explicitlyRemovedPhones = new Set<string>();
  private explicitlyRemovedWorkerUrls = new Set<string>();
  private lastKnownWorkerVaults: Record<string, WorkerVaultBackupEntry> = {};
  private lastPulledVault: MultiSessionVault | null = null;
  private lastPulledSettingsVault: SettingsVault | null = null;
  private lastKnownOwnerUrl: string | null = null;
  private lastKnownWorkerUrls: string[] = [];
  private workerNodeFlag = false;
  private lastMigratedFrom: CloudVaultProvider | null = null;
  private lastMigratedAt: number | null = null;
  private migratedFromGistAt: number | null = null;
  private migratedFromUpstashAt: number | null = null;
  private supabaseNeedsTable = false;
  private migrationStatus: CloudVaultMigrationStatus | null = null;
  private migrationMessage: string | null = null;
  private lastGithubMirrorPushAt: number | null = null;
  private lastGithubCommitSha: string | null = null;
  private lastGithubMirrorError: string | null = null;
  private lastKnownGoodRichness = 0;
  private lastGithubVaultContentHash: string | null = null;
  private lastGithubSettingsContentHash: string | null = null;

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

  public getLastPulledVault(): MultiSessionVault | null {
    return this.lastPulledVault;
  }

  public getLastPulledSettingsVault(): SettingsVault | null {
    return this.lastPulledSettingsVault;
  }

  /**
   * Tracks explicit admin additions/removals of Heroku cluster worker URLs so intentional deletions
   * are honored during Cloud Vault merges while accidental empty local state NEVER erases workers.
   */
  public recordClusterWorkerListChange(previousUrls: string[], nextUrls: string[]): void {
    const nextSet = new Set(
      (nextUrls || []).map((u) => normalizeClusterUrlKey(u)).filter(Boolean)
    );
    for (const u of nextSet) {
      this.explicitlyRemovedWorkerUrls.delete(u);
    }
    for (const u of previousUrls || []) {
      const clean = normalizeClusterUrlKey(u);
      if (clean && !nextSet.has(clean)) {
        this.explicitlyRemovedWorkerUrls.add(clean);
      }
    }
    this.lastKnownWorkerUrls = Array.from(nextSet);
  }

  public getExplicitlyRemovedWorkerUrls(): string[] {
    return Array.from(this.explicitlyRemovedWorkerUrls);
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

  public getExplicitlyRemovedPhones(): string[] {
    return Array.from(this.explicitlyRemovedPhones);
  }

  public recordKnownSessions(sessions: Record<string, VaultSessionEntry>): void {
    for (const [k, v] of Object.entries(sessions || {})) {
      const clean = String(v?.phone || k).replace(/\D/g, '');
      if (!clean || !v?.files?.['creds.json']) continue;
      this.explicitlyRemovedPhones.delete(clean);
      this.lastKnownSessions[clean] = { ...v, phone: clean };
    }
  }

  public removeKnownSession(phone: string): void {
    const clean = String(phone || '').replace(/\D/g, '');
    if (!clean) return;
    delete this.lastKnownSessions[clean];
    this.explicitlyRemovedPhones.add(clean);
  }

  public clearAllKnownSessions(): void {
    for (const key of Object.keys(this.lastKnownSessions)) {
      const clean = String(key || '').replace(/\D/g, '');
      if (clean) this.explicitlyRemovedPhones.add(clean);
    }
    this.lastKnownSessions = {};
  }

  private getVaultScopeName(): string {
    return this.workerNodeFlag && getVaultNodeScope(process.env) === 'primary'
      ? 'worker'
      : getVaultNodeScope(process.env);
  }

  private getScopedUpstashKey(): string {
    const scope = this.getVaultScopeName();
    return scope === 'primary' ? UPSTASH_KEY : `${UPSTASH_KEY}:${scope}`;
  }

  private getScopedSettingsUpstashKey(): string {
    return `${this.getScopedUpstashKey()}:settings`;
  }

  private getScopedGistFilename(): string {
    const scope = this.getVaultScopeName();
    return scope === 'primary' ? GIST_FILENAME : `mr-ali-md-session-vault.${scope}.enc.json`;
  }

  private getScopedSettingsGistFilename(): string {
    const scope = this.getVaultScopeName();
    return scope === 'primary' ? GIST_SETTINGS_FILENAME : `mr-ali-md-settings-vault.${scope}.enc.json`;
  }

  private getLocalMirrorDir(customDir?: string): string {
    if (customDir && customDir.trim()) return path.resolve(customDir);
    return process.env.DATA_DIR
      ? path.resolve(process.env.DATA_DIR)
      : path.resolve(process.cwd(), 'data');
  }

  private shouldSkipDefaultLocalDiskMirror(customDir?: string): boolean {
    if (customDir && customDir.trim()) return false;
    return process.execArgv.includes('--test') || process.env.NODE_ENV === 'test';
  }

  public writeLocalEncryptedVaultMirror(vault: MultiSessionVault, customDir?: string): boolean {
    if (this.shouldSkipDefaultLocalDiskMirror(customDir)) return false;
    if (!hasMeaningfulVaultData(vault)) return false;
    try {
      const dir = this.getLocalMirrorDir(customDir);
      fs.mkdirSync(dir, { recursive: true });
      const scope = this.getVaultScopeName();
      const target = path.join(dir, `vault-snapshot-${scope}.enc.json`);
      const tmp = `${target}.${process.pid}.${Date.now()}.tmp`;
      const envelope = encryptVaultPayload(vault, this.getSecret());
      fs.writeFileSync(tmp, JSON.stringify(envelope), 'utf-8');
      fs.renameSync(tmp, target);
      return true;
    } catch {
      return false;
    }
  }

  public readLocalEncryptedVaultMirror(customDir?: string): MultiSessionVault | null {
    if (this.shouldSkipDefaultLocalDiskMirror(customDir)) return null;
    try {
      const dir = this.getLocalMirrorDir(customDir);
      const scope = this.getVaultScopeName();
      const target = path.join(dir, `vault-snapshot-${scope}.enc.json`);
      if (!fs.existsSync(target)) return null;
      const raw = fs.readFileSync(target, 'utf-8');
      if (!raw || !raw.trim()) return null;
      const secrets = getCandidateVaultDecryptionSecrets(process.env, this.getProvider());
      const dec = decryptVaultWithFallbackSecrets(raw, secrets);
      return dec?.vault || null;
    } catch {
      return null;
    }
  }

  public writeLocalEncryptedSettingsMirror(vault: SettingsVault, customDir?: string): boolean {
    if (this.shouldSkipDefaultLocalDiskMirror(customDir)) return false;
    if (!vault?.botSettings || Object.keys(vault.botSettings).length === 0) return false;
    try {
      const dir = this.getLocalMirrorDir(customDir);
      fs.mkdirSync(dir, { recursive: true });
      const scope = this.getVaultScopeName();
      const target = path.join(dir, `settings-snapshot-${scope}.enc.json`);
      const tmp = `${target}.${process.pid}.${Date.now()}.tmp`;
      const envelope = encryptSettingsVaultPayload(vault, this.getSecret());
      fs.writeFileSync(tmp, JSON.stringify(envelope), 'utf-8');
      fs.renameSync(tmp, target);
      return true;
    } catch {
      return false;
    }
  }

  public readLocalEncryptedSettingsMirror(customDir?: string): SettingsVault | null {
    if (this.shouldSkipDefaultLocalDiskMirror(customDir)) return null;
    try {
      const dir = this.getLocalMirrorDir(customDir);
      const scope = this.getVaultScopeName();
      const target = path.join(dir, `settings-snapshot-${scope}.enc.json`);
      if (!fs.existsSync(target)) return null;
      const raw = fs.readFileSync(target, 'utf-8');
      if (!raw || !raw.trim()) return null;
      const secrets = getCandidateVaultDecryptionSecrets(process.env, this.getProvider());
      const dec = decryptSettingsWithFallbackSecrets(raw, secrets);
      return dec?.vault || null;
    } catch {
      return null;
    }
  }

  private buildGitHubManifest(vault: MultiSessionVault, scope: string): GitHubRepoManifest {
    const workerUrls = new Set<string>();
    for (const u of vault.knownWorkerUrls || []) {
      const c = normalizeClusterUrlKey(u);
      if (c) workerUrls.add(c);
    }
    if (vault.botSettings?.cluster_worker_urls) {
      for (const part of String(vault.botSettings.cluster_worker_urls).split(/[\r\n,;]+/)) {
        const c = normalizeClusterUrlKey(part);
        if (c) workerUrls.add(c);
      }
    }
    const updatedAt = vault.updatedAt || Date.now();
    return {
      v: 1,
      updatedAt,
      updatedAtIso: new Date(updatedAt).toISOString(),
      nodeScope: scope,
      encryption: 'aes-256-gcm+gzip',
      sessionCount: Object.keys(vault.sessions || {}).length,
      workerServerCount: workerUrls.size,
      workerSessionCount: countWorkerVaultSessions(vault.workerVaults),
      commandCount: Array.isArray(vault.customCommands) ? vault.customCommands.length : 0,
      tenantCount: countTenantUsersInSnapshot(
        vault.botSettings?.multi_tenant_platform_snapshot_v1
      ),
      autoJoinCount: Array.isArray(vault.autoJoins) ? vault.autoJoins.length : 0,
    };
  }

  private computeStableVaultFingerprint(keyPrefix: string, payload: Record<string, unknown>): string {
    const clone: Record<string, unknown> = { ...payload };
    delete clone.updatedAt;
    return crypto
      .createHash('sha256')
      .update(keyPrefix + ':' + JSON.stringify(clone), 'utf8')
      .digest('hex');
  }

  private async pushVaultToGitHubRepo(
    vaultToPush: MultiSessionVault,
    scope: string
  ): Promise<{ ok: boolean; commitSha: string | null; error?: string }> {
    const cfg = getGitHubRepoConfig(process.env);
    if (!cfg) {
      return { ok: false, commitSha: null, error: 'GitHub Repo Vault is not configured' };
    }
    const fingerprint = this.computeStableVaultFingerprint(
      `${cfg.fullName}:${cfg.branch}:${cfg.basePath}:${scope}`,
      vaultToPush as unknown as Record<string, unknown>
    );
    if (
      this.lastGithubVaultContentHash === fingerprint &&
      !this.lastGithubMirrorError &&
      this.lastGithubMirrorPushAt
    ) {
      return { ok: true, commitSha: this.lastGithubCommitSha };
    }
    const paths = buildGitHubVaultFilePaths(cfg.basePath, scope);
    const repoSecret = resolveVaultEncryptionSecret(process.env, 'github-repo');
    const candidateSecrets = getCandidateVaultDecryptionSecrets(process.env, 'github-repo');
    const envelope = await encryptVaultPayloadAsync(vaultToPush, repoSecret);
    const serialized = JSON.stringify(envelope);
    const sessionCount = Object.keys(vaultToPush.sessions || {}).length;
    const workerCount = Array.isArray(vaultToPush.knownWorkerUrls) ? vaultToPush.knownWorkerUrls.length : 0;

    const putRes = await githubRepoPutFile(
      paths.vaultPath,
      serialized,
      `vault(${scope}): sync ${sessionCount} session(s), ${workerCount} worker(s)`,
      {
        env: process.env,
        onConflictMerge: (remoteRaw) => {
          const remoteDec = decryptVaultWithFallbackSecrets(remoteRaw, candidateSecrets);
          if (!remoteDec?.vault) return serialized;
          const merged = mergeRemoteVaultProtection(vaultToPush, remoteDec.vault, {
            isWorkerNode: this.isWorkerNode(),
            explicitlyRemovedPhones: this.getExplicitlyRemovedPhones(),
            explicitlyRemovedWorkerUrls: this.getExplicitlyRemovedWorkerUrls(),
          });
          return JSON.stringify(encryptVaultPayload(merged, repoSecret));
        },
      }
    );

    if (!putRes.ok) {
      this.lastGithubMirrorError = putRes.error || 'GitHub Repo vault write failed';
      return { ok: false, commitSha: null, error: this.lastGithubMirrorError };
    }

    this.lastGithubMirrorPushAt = Date.now();
    this.lastGithubCommitSha = putRes.commitSha || this.lastGithubCommitSha;
    this.lastGithubMirrorError = null;
    this.lastGithubVaultContentHash = fingerprint;

    // Monotonic Last-Known-Good snapshot: never shrinks if an accidental partial snapshot ever slips through
    const richness = scoreVaultRichness(vaultToPush);
    if (hasMeaningfulVaultData(vaultToPush) && richness >= this.lastKnownGoodRichness) {
      this.lastKnownGoodRichness = richness;
      await githubRepoPutFile(
        paths.lastKnownGoodPath,
        serialized,
        `vault(${scope}): update last-known-good snapshot (${sessionCount} session(s))`,
        { env: process.env }
      ).catch(() => {});
    }

    // Best-effort non-secret aggregate manifest (zero PII/tokens/phone numbers)
    const manifest = this.buildGitHubManifest(vaultToPush, scope);
    await githubRepoPutFile(
      paths.manifestPath,
      JSON.stringify(manifest, null, 2),
      `vault(${scope}): update manifest (${manifest.sessionCount} sessions, ${manifest.tenantCount} creators)`,
      { env: process.env }
    ).catch(() => {});

    return { ok: true, commitSha: putRes.commitSha || null };
  }

  private async pullVaultFromGitHubRepo(
    scope: string,
    candidateSecrets: string[]
  ): Promise<{
    vault: MultiSessionVault | null;
    usedSecret?: string;
    rawFound: boolean;
    decryptFailed: boolean;
  }> {
    const cfg = getGitHubRepoConfig(process.env);
    if (!cfg) {
      return { vault: null, rawFound: false, decryptFailed: false };
    }
    const paths = buildGitHubVaultFilePaths(cfg.basePath, scope);

    const tryPath = async (filePath: string) => {
      const fileRes = await githubRepoGetFile(filePath, process.env);
      if (!fileRes.exists || !fileRes.content || !fileRes.content.trim() || fileRes.content.trim() === '{}') {
        return { vault: null as MultiSessionVault | null, usedSecret: undefined as string | undefined, rawFound: false, decryptFailed: false };
      }
      const dec = decryptVaultWithFallbackSecrets(fileRes.content, candidateSecrets);
      if (!dec) {
        return { vault: null as MultiSessionVault | null, usedSecret: undefined as string | undefined, rawFound: true, decryptFailed: true };
      }
      return { vault: dec.vault, usedSecret: dec.usedSecret, rawFound: true, decryptFailed: false };
    };

    const primaryAttempt = await tryPath(paths.vaultPath);
    if (primaryAttempt.vault && hasMeaningfulVaultData(primaryAttempt.vault)) {
      this.lastKnownGoodRichness = Math.max(
        this.lastKnownGoodRichness,
        scoreVaultRichness(primaryAttempt.vault)
      );
      return primaryAttempt;
    }

    // Fallback to monotonic last-known-good snapshot if main file is missing, empty, or corrupt
    const lkgAttempt = await tryPath(paths.lastKnownGoodPath).catch(() => ({
      vault: null as MultiSessionVault | null,
      usedSecret: undefined as string | undefined,
      rawFound: false,
      decryptFailed: false,
    }));
    if (lkgAttempt.vault) {
      this.lastKnownGoodRichness = Math.max(
        this.lastKnownGoodRichness,
        scoreVaultRichness(lkgAttempt.vault)
      );
      return lkgAttempt;
    }

    if (primaryAttempt.vault) {
      this.lastKnownGoodRichness = Math.max(
        this.lastKnownGoodRichness,
        scoreVaultRichness(primaryAttempt.vault)
      );
      return primaryAttempt;
    }

    return primaryAttempt.decryptFailed ? primaryAttempt : lkgAttempt;
  }

  private async pushSettingsVaultToGitHubRepo(
    vault: SettingsVault,
    scope: string
  ): Promise<{ ok: boolean; commitSha: string | null; error?: string }> {
    const cfg = getGitHubRepoConfig(process.env);
    if (!cfg) {
      return { ok: false, commitSha: null, error: 'GitHub Repo Vault is not configured' };
    }
    const fingerprint = this.computeStableVaultFingerprint(
      `${cfg.fullName}:${cfg.branch}:${cfg.basePath}:${scope}:settings`,
      vault as unknown as Record<string, unknown>
    );
    if (
      this.lastGithubSettingsContentHash === fingerprint &&
      !this.lastGithubMirrorError &&
      this.lastGithubMirrorPushAt
    ) {
      return { ok: true, commitSha: this.lastGithubCommitSha };
    }
    const paths = buildGitHubVaultFilePaths(cfg.basePath, scope);
    const repoSecret = resolveVaultEncryptionSecret(process.env, 'github-repo');
    const candidateSecrets = getCandidateVaultDecryptionSecrets(process.env, 'github-repo');
    const envelope = await encryptSettingsVaultAsync(vault, repoSecret);
    const serialized = JSON.stringify(envelope);

    const putRes = await githubRepoPutFile(
      paths.settingsPath,
      serialized,
      `vault(${scope}): sync settings (${Object.keys(vault.botSettings || {}).length} keys)`,
      {
        env: process.env,
        onConflictMerge: (remoteRaw) => {
          const remoteDec = decryptSettingsWithFallbackSecrets(remoteRaw, candidateSecrets);
          if (!remoteDec?.vault) return serialized;
          const merged = mergeRemoteSettingsVaultProtection(vault, remoteDec.vault, this.lastPulledVault, {
            isWorkerNode: this.isWorkerNode(),
            explicitlyRemovedWorkerUrls: this.getExplicitlyRemovedWorkerUrls(),
          });
          return JSON.stringify(encryptSettingsVaultPayload(merged, repoSecret));
        },
      }
    );

    if (!putRes.ok) {
      this.lastGithubMirrorError = putRes.error || 'GitHub Repo settings write failed';
      return { ok: false, commitSha: null, error: this.lastGithubMirrorError };
    }

    this.lastGithubMirrorPushAt = Date.now();
    this.lastGithubCommitSha = putRes.commitSha || this.lastGithubCommitSha;
    this.lastGithubMirrorError = null;
    this.lastGithubSettingsContentHash = fingerprint;
    return { ok: true, commitSha: putRes.commitSha || null };
  }

  private async pullSettingsVaultFromGitHubRepo(
    scope: string,
    candidateSecrets: string[]
  ): Promise<{ vault: SettingsVault | null; rawFound: boolean; decryptFailed: boolean }> {
    const cfg = getGitHubRepoConfig(process.env);
    if (!cfg) {
      return { vault: null, rawFound: false, decryptFailed: false };
    }
    const paths = buildGitHubVaultFilePaths(cfg.basePath, scope);
    const fileRes = await githubRepoGetFile(paths.settingsPath, process.env);
    if (!fileRes.exists || !fileRes.content || !fileRes.content.trim() || fileRes.content.trim() === '{}') {
      return { vault: null, rawFound: false, decryptFailed: false };
    }
    const dec = decryptSettingsWithFallbackSecrets(fileRes.content, candidateSecrets);
    if (!dec) {
      return { vault: null, rawFound: true, decryptFailed: true };
    }
    return { vault: dec.vault, rawFound: true, decryptFailed: false };
  }

  /**
   * Safely mirrors a vault directly to the configured GitHub Private Repo even when Primary
   * (e.g. Supabase/Upstash) is temporarily down or missing its table. Always performs a
   * Read-Before-Write against GitHub Repo first so existing GitHub backups can never be overwritten.
   */
  public async mirrorVaultToGitHubRepoSafely(
    vault: MultiSessionVault,
    options?: { isResetting?: boolean; explicitlyClearedAllTenants?: boolean }
  ): Promise<boolean> {
    if (!isGitHubRepoConfigured(process.env)) return false;
    const scope = this.getVaultScopeName();
    const ghSecrets = getCandidateVaultDecryptionSecrets(process.env, 'github-repo');
    try {
      const existingGh = await this.pullVaultFromGitHubRepo(scope, ghSecrets);
      if (existingGh.decryptFailed) {
        this.lastGithubMirrorError =
          'GitHub Repo Vault exists but could not be decrypted with current ADMIN_PASSWORD / SESSION_ENCRYPTION_KEY — mirror write blocked.';
        return false;
      }
      const protectedVault = mergeRemoteVaultProtection(vault, existingGh.vault, {
        isResetting: Boolean(options?.isResetting),
        isWorkerNode: this.isWorkerNode(),
        explicitlyRemovedPhones: this.getExplicitlyRemovedPhones(),
        explicitlyRemovedWorkerUrls: this.getExplicitlyRemovedWorkerUrls(),
        explicitlyClearedAllTenants: Boolean(options?.explicitlyClearedAllTenants),
      });
      const shrinkGuard = evaluateVaultShrinkGuard({
        outgoing: protectedVault,
        remoteBaseline: existingGh.vault,
        isResetting: Boolean(options?.isResetting),
        isWorkerNode: this.isWorkerNode(),
        explicitlyRemovedPhones: this.getExplicitlyRemovedPhones(),
        explicitlyRemovedWorkerUrls: this.getExplicitlyRemovedWorkerUrls(),
        explicitlyClearedAllTenants: Boolean(options?.explicitlyClearedAllTenants),
      });
      if (shrinkGuard.blocked) {
        this.lastGithubMirrorError = `Blocked unsafe GitHub mirror shrink: ${shrinkGuard.reason}`;
        return false;
      }
      const res = await this.pushVaultToGitHubRepo(protectedVault, scope);
      return res.ok;
    } catch (err: any) {
      this.lastGithubMirrorError = err?.message || 'GitHub Repo direct mirror failed';
      return false;
    }
  }

  public async mirrorSettingsToGitHubRepoSafely(
    vault: SettingsVault,
    options?: { explicitlyClearedAllTenants?: boolean }
  ): Promise<boolean> {
    if (!isGitHubRepoConfigured(process.env)) return false;
    const scope = this.getVaultScopeName();
    const ghSecrets = getCandidateVaultDecryptionSecrets(process.env, 'github-repo');
    try {
      const existingGh = await this.pullSettingsVaultFromGitHubRepo(scope, ghSecrets);
      if (existingGh.decryptFailed) {
        this.lastGithubMirrorError =
          'GitHub Repo Settings Vault exists but could not be decrypted — mirror write blocked.';
        return false;
      }
      const protectedSettings = mergeRemoteSettingsVaultProtection(
        vault,
        existingGh.vault,
        this.lastPulledVault,
        {
          isWorkerNode: this.isWorkerNode(),
          explicitlyRemovedWorkerUrls: this.getExplicitlyRemovedWorkerUrls(),
          explicitlyClearedAllTenants: Boolean(options?.explicitlyClearedAllTenants),
        }
      );
      const res = await this.pushSettingsVaultToGitHubRepo(protectedSettings, scope);
      return res.ok;
    } catch (err: any) {
      this.lastGithubMirrorError = err?.message || 'GitHub Repo direct settings mirror failed';
      return false;
    }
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
    const githubRepoCfg = getGitHubRepoConfig(process.env);
    const hasLegacyGitHubToken = Boolean(this.getGitHubToken());
    const hasLegacyUpstashRedis = this.hasLegacyUpstashRedis();
    let derivedMigrationStatus: CloudVaultMigrationStatus = 'not_needed';
    if (
      this.lastMigratedFrom === 'upstash' ||
      this.migratedFromUpstashAt ||
      this.lastMigratedFrom === 'github-gist' ||
      this.migratedFromGistAt
    ) {
      derivedMigrationStatus = 'migrated';
    } else if (this.migrationStatus) {
      derivedMigrationStatus = this.migrationStatus;
    } else if (
      (provider === 'supabase' || provider === 'github-repo') &&
      (hasLegacyUpstashRedis || hasLegacyGitHubToken)
    ) {
      derivedMigrationStatus = 'pending';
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
      githubRepo: githubRepoCfg
        ? githubRepoCfg.owner
          ? `${githubRepoCfg.owner}/${githubRepoCfg.repo}`
          : githubRepoCfg.repo
        : null,
      githubBranch: githubRepoCfg ? githubRepoCfg.branch : null,
      githubBasePath: githubRepoCfg ? githubRepoCfg.basePath : null,
      githubMirrorConfigured: Boolean(githubRepoCfg),
      lastGithubMirrorPushAt: this.lastGithubMirrorPushAt,
      lastGithubCommitSha: this.lastGithubCommitSha,
      lastGithubMirrorError: this.lastGithubMirrorError,
      lastMigratedFrom: this.lastMigratedFrom,
      lastMigratedAt: this.lastMigratedAt,
      hasLegacyGitHubToken,
      hasLegacyUpstashRedis,
      supabaseNeedsTable: provider === 'supabase' ? this.supabaseNeedsTable : false,
      migrationStatus: derivedMigrationStatus,
      migrationMessage: this.migrationMessage,
    };
  }

  private getGitHubToken(): string {
    return resolveGitHubRepoToken(process.env);
  }

  private hasLegacyUpstashRedis(): boolean {
    return Boolean(sanitizeUpstashRestConfig(process.env));
  }

  private async pullRawFromUpstash(key: string, timeoutMs = 12000): Promise<string | null> {
    const cfg = sanitizeUpstashRestConfig(process.env);
    if (!cfg) return null;
    const { baseUrl, token } = cfg;

    // 1. Primary Upstash REST GET endpoint
    let res = await fetch(`${baseUrl}/get/${encodeURIComponent(key)}`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(timeoutMs),
    });

    // 2. Fallback to Upstash official JSON command POST endpoint if GET path hits 400/403/405
    //    (avoids WAF/path-encoding issues with ":" keys or ACL restrictions)
    if (!res.ok && (res.status === 400 || res.status === 403 || res.status === 405)) {
      const postRes = await fetch(baseUrl, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(['GET', key]),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (postRes.ok) {
        const postJson = (await postRes.json()) as { result?: string | null };
        return typeof postJson?.result === 'string' ? postJson.result : null;
      }
      res = postRes;
    }

    if (!res.ok) {
      const rawBody = await res.text().catch(() => '');
      const detail = extractUpstashErrorDetail(rawBody);
      throw new UpstashHttpError(res.status, detail, 'GET');
    }
    const json = (await res.json()) as { result?: string | null };
    return typeof json?.result === 'string' ? json.result : null;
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
    const scope = this.getVaultScopeName();
    const upstashKey = this.getScopedUpstashKey();
    const scopedGistFilename = this.getScopedGistFilename();
    const hasGitHubMirror = provider !== 'github-repo' && isGitHubRepoConfigured(process.env);

    const run = async (): Promise<boolean> => {
      try {
        const vaultToPush: MultiSessionVault = {
          ...vault,
          ...(this.migratedFromGistAt && !vault.migratedFromGistAt
            ? { migratedFromGistAt: this.migratedFromGistAt }
            : {}),
          ...(this.migratedFromUpstashAt && !vault.migratedFromUpstashAt
            ? { migratedFromUpstashAt: this.migratedFromUpstashAt }
            : {}),
        };
        let primaryOk = false;
        let primaryError: string | null = null;

        if (provider === 'github-repo') {
          const ghRes = await this.pushVaultToGitHubRepo(vaultToPush, scope);
          if (!ghRes.ok) {
            throw new Error(ghRes.error || 'GitHub Private Repo vault push failed');
          }
          primaryOk = true;
        } else {
          const envelope = await encryptVaultPayloadAsync(vaultToPush, this.getSecret());
          const serialized = JSON.stringify(envelope);

          try {
            if (provider === 'supabase') {
              const itemCount =
                Object.keys(vaultToPush.sessions || {}).length +
                (Array.isArray(vaultToPush.customCommands) ? vaultToPush.customCommands.length : 0);
              const upRes = await supabaseUpsertVaultPayload(upstashKey, serialized, {
                kind: 'vault',
                itemCount,
                updatedAt: vaultToPush.updatedAt || Date.now(),
              });
              this.supabaseNeedsTable = upRes.needsTableSetup;
              if (!upRes.ok) {
                throw new Error(upRes.error || 'Supabase vault UPSERT failed');
              }
              if (Array.isArray(vaultToPush.customCommands) && vaultToPush.customCommands.length > 0) {
                void mirrorCustomCommandsToSupabase(vaultToPush.customCommands);
              }
              if (vaultToPush.botSettings?.multi_tenant_platform_snapshot_v1) {
                void mirrorTenantAccountsToSupabase(vaultToPush.botSettings.multi_tenant_platform_snapshot_v1);
              }
              primaryOk = true;
            } else if (provider === 'upstash') {
              const cfg = sanitizeUpstashRestConfig(process.env);
              if (!cfg) throw new Error('Upstash Redis REST URL/token is missing or invalid');
              const { baseUrl, token } = cfg;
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
                const detail = extractUpstashErrorDetail(await res.text().catch(() => ''));
                throw new UpstashHttpError(res.status, detail, 'SET');
              }
              primaryOk = true;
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
              primaryOk = true;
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
              primaryOk = true;
            }
          } catch (primErr: any) {
            primaryOk = false;
            primaryError = primErr?.message || 'Primary cloud vault push failed';
            if (!hasGitHubMirror) {
              throw primErr;
            }
            console.warn(`[SessionCloudSync:push:${provider}] Primary failed, falling back to GitHub Repo mirror: ${primaryError}`);
          }

          // Dual-Mirror Redundancy: always mirror to GitHub Private Repo when configured alongside Primary
          if (hasGitHubMirror) {
            const mirrorRes = await this.pushVaultToGitHubRepo(vaultToPush, scope).catch((e: any) => ({
              ok: false,
              commitSha: null,
              error: e?.message || 'GitHub Repo mirror failed',
            }));
            if (!primaryOk && !mirrorRes.ok) {
              throw new Error(`${primaryError || 'Primary push failed'} | GitHub mirror: ${mirrorRes.error}`);
            }
            if (!primaryOk && mirrorRes.ok) {
              this.lastError = `${primaryError} (safely mirrored to GitHub Repo)`;
            }
          }
        }

        if (vault.sessions && typeof vault.sessions === 'object') {
          const nextKnown: Record<string, VaultSessionEntry> = {};
          for (const [k, v] of Object.entries(vault.sessions)) {
            const clean = String(v?.phone || k).replace(/\D/g, '');
            if (!clean || this.explicitlyRemovedPhones.has(clean)) continue;
            nextKnown[clean] = v;
          }
          this.lastKnownSessions = nextKnown;
        }
        if (vault.workerVaults && typeof vault.workerVaults === 'object') {
          this.lastKnownWorkerVaults = { ...vault.workerVaults };
        }
        this.lastPulledVault = vaultToPush;
        this.lastPushAt = Date.now();
        if (primaryOk) {
          this.lastError = null;
        }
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
    const scope = this.getVaultScopeName();
    const upstashKey = this.getScopedUpstashKey();
    const scopedGistFilename = this.getScopedGistFilename();
    const primarySecret = this.getSecret();
    const candidateSecrets = getCandidateVaultDecryptionSecrets(process.env, provider);
    const hasGitHubMirror = provider !== 'github-repo' && isGitHubRepoConfigured(process.env);

    try {
      let rawEnvelope: string | null = null;
      let decrypted: { vault: MultiSessionVault; usedSecret: string } | null = null;
      let primaryThrewError: Error | null = null;
      let recoveredFromGitHubMirror = false;

      if (provider === 'github-repo') {
        const ghPull = await this.pullVaultFromGitHubRepo(scope, candidateSecrets);
        this.lastPullAt = Date.now();
        if (ghPull.vault) {
          this.lastPullFailed = false;
          decrypted = { vault: ghPull.vault, usedSecret: ghPull.usedSecret || primarySecret };
        } else if (ghPull.decryptFailed) {
          this.lastPullFailed = true;
          this.lastError =
            'Remote GitHub Repo Vault exists but could not be decrypted with current ADMIN_PASSWORD / SESSION_ENCRYPTION_KEY — write protection active.';
          console.warn(`[SessionCloudSync:pull:github-repo] ${this.lastError}`);
        } else {
          this.lastPullFailed = false;
        }
      } else {
        try {
          if (provider === 'supabase') {
            const sbRes = await supabaseGetVaultPayload(upstashKey);
            this.supabaseNeedsTable = sbRes.needsTableSetup;
            if (sbRes.needsTableSetup) {
              this.lastPullFailed = true;
              this.lastError =
                'Supabase table "alix_cloud_vault" not created yet — run the Setup SQL in Supabase SQL Editor once.';
            } else {
              rawEnvelope = sbRes.payload;
            }
          } else if (provider === 'upstash') {
            rawEnvelope = await this.pullRawFromUpstash(upstashKey, 12000);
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
          if (!this.supabaseNeedsTable) {
            this.lastPullFailed = false;
          }

          const hasNonEmptyRemoteEnvelope = Boolean(rawEnvelope && rawEnvelope.trim() && rawEnvelope.trim() !== '{}');
          if (hasNonEmptyRemoteEnvelope) {
            decrypted = decryptVaultWithFallbackSecrets(rawEnvelope!, candidateSecrets);
            if (!decrypted) {
              this.lastPullFailed = true;
              this.lastError =
                'Remote Cloud Vault exists but could not be decrypted with current ADMIN_PASSWORD / SESSION_ENCRYPTION_KEY — write protection active.';
              console.warn(`[SessionCloudSync:pull:${provider}] ${this.lastError}`);
            }
          }
        } catch (err: any) {
          primaryThrewError = err instanceof Error ? err : new Error(String(err));
          this.lastPullFailed = true;
          this.lastError = primaryThrewError.message || 'Cloud vault pull failed';
          if (!hasGitHubMirror) {
            throw primaryThrewError;
          }
        }

        // Dual-Mirror Auto-Fallback: if Primary failed, returned empty, or had fewer sessions than GitHub Repo mirror,
        // recover automatically from GitHub Private Repo and self-heal Primary!
        if (hasGitHubMirror && (!decrypted?.vault || !hasMeaningfulVaultData(decrypted.vault))) {
          try {
            const ghSecrets = getCandidateVaultDecryptionSecrets(process.env, 'github-repo');
            const ghPull = await this.pullVaultFromGitHubRepo(scope, ghSecrets);
            if (ghPull.vault && hasMeaningfulVaultData(ghPull.vault)) {
              decrypted = {
                vault: ghPull.vault,
                usedSecret: ghPull.usedSecret || primarySecret,
              };
              this.lastPullAt = Date.now();
              this.lastPullFailed = false;
              recoveredFromGitHubMirror = true;
              console.log(
                `[SessionCloudSync] 🛡️ Recovered vault from GitHub Private Repo mirror after ${provider} ${primaryThrewError ? 'outage' : 'empty response'}.`
              );
            } else if (this.supabaseNeedsTable && !ghPull.decryptFailed) {
              // Supabase table doesn't exist yet (so Supabase holds 0 rows) AND GitHub Repo is reachable & cleanly empty:
              // unblock pushes so GitHub Repo Mirror immediately receives & persists all sessions and settings!
              this.lastPullAt = Date.now();
              this.lastPullFailed = false;
            } else if (primaryThrewError) {
              throw primaryThrewError;
            }
          } catch (mirrorErr: any) {
            if (primaryThrewError) throw primaryThrewError;
            console.warn(`[SessionCloudSync:pull:github-mirror] ${mirrorErr?.message || mirrorErr}`);
          }
        } else if (this.supabaseNeedsTable && !decrypted?.vault) {
          return null;
        }
      }

      // Automatic zero-loss migration: Upstash Redis -> Supabase or GitHub Repo
      if (
        (provider === 'supabase' || provider === 'github-repo') &&
        !(provider === 'supabase' && this.supabaseNeedsTable) &&
        !this.lastPullFailed &&
        !decrypted?.vault?.migratedFromUpstashAt &&
        this.hasLegacyUpstashRedis()
      ) {
        try {
          const settingsKey = this.getScopedSettingsUpstashKey();
          const [legacyRaw, legacySettingsRaw] = await Promise.all([
            this.pullRawFromUpstash(upstashKey, 12000),
            this.pullRawFromUpstash(settingsKey, 8000).catch(() => null),
          ]);
          const legacyDecrypted =
            legacyRaw && legacyRaw.trim() && legacyRaw.trim() !== '{}'
              ? decryptVaultWithFallbackSecrets(legacyRaw, candidateSecrets)
              : null;
          const legacySettingsDecrypted =
            legacySettingsRaw && legacySettingsRaw.trim() && legacySettingsRaw.trim() !== '{}'
              ? decryptSettingsWithFallbackSecrets(legacySettingsRaw, candidateSecrets)
              : null;

          const baseLegacyVault: MultiSessionVault | null = legacyDecrypted?.vault
            ? {
                ...legacyDecrypted.vault,
                botSettings: {
                  ...(legacyDecrypted.vault.botSettings || {}),
                  ...(legacySettingsDecrypted?.vault?.botSettings || {}),
                },
              }
            : legacySettingsDecrypted?.vault
            ? {
                version: 1,
                updatedAt: legacySettingsDecrypted.vault.updatedAt || Date.now(),
                primaryPhone: null,
                ownerUrl: legacySettingsDecrypted.vault.ownerUrl || null,
                ownerAppName: legacySettingsDecrypted.vault.ownerAppName || null,
                knownWorkerUrls: legacySettingsDecrypted.vault.knownWorkerUrls,
                sessions: {},
                botSettings: legacySettingsDecrypted.vault.botSettings,
              }
            : null;

          const legacyHasAnyData =
            baseLegacyVault &&
            (hasMeaningfulVaultData(baseLegacyVault) ||
              (baseLegacyVault.botSettings && Object.keys(baseLegacyVault.botSettings).length > 0));

          if (baseLegacyVault && legacyHasAnyData) {
            const migratedAt = Date.now();
            const merged = mergeLegacyGistVaultIntoRedisVault(
              decrypted?.vault,
              baseLegacyVault,
              migratedAt
            );
            const migratedVault: MultiSessionVault = {
              ...merged,
              migratedFromGistAt: decrypted?.vault?.migratedFromGistAt || baseLegacyVault.migratedFromGistAt || null,
              migratedFromUpstashAt: migratedAt,
            };
            this.migratedFromUpstashAt = migratedAt;
            const pushed = await this.pushVault(migratedVault);
            if (legacySettingsDecrypted?.vault) {
              await this.pushSettingsVault(legacySettingsDecrypted.vault);
            } else if (migratedVault.botSettings && Object.keys(migratedVault.botSettings).length > 0) {
              await this.pushSettingsVault({
                version: 1,
                updatedAt: migratedAt,
                ownerUrl: migratedVault.ownerUrl || null,
                ownerAppName: migratedVault.ownerAppName || null,
                knownWorkerUrls: migratedVault.knownWorkerUrls,
                botSettings: migratedVault.botSettings,
              });
            }
            this.lastMigratedFrom = 'upstash';
            this.lastMigratedAt = migratedAt;
            this.migrationStatus = 'migrated';
            const targetLabel = provider === 'github-repo' ? 'GitHub Private Repo' : 'Supabase';
            const sessionCount = Object.keys(migratedVault.sessions || {}).length;
            const workerSessionCount = countWorkerVaultSessions(migratedVault.workerVaults);
            const cmdCount = Array.isArray(migratedVault.customCommands)
              ? migratedVault.customCommands.length
              : 0;
            this.migrationMessage = `Migrated ${sessionCount} session(s), ${workerSessionCount} worker session(s) & ${cmdCount} custom command(s) from Upstash Redis to ${targetLabel}.`;
            console.log(
              `[SessionCloudSync] ✅ Auto-migrated ${sessionCount} session(s), ${workerSessionCount} worker session(s), & ${cmdCount} custom command(s) from Upstash Redis → ${targetLabel} (${pushed ? 'saved' : 'will retry'}).`
            );
            decrypted = { vault: migratedVault, usedSecret: primarySecret };
          } else {
            this.migrationStatus = 'no_legacy_redis';
            this.migrationMessage = `No previous Upstash Redis vault data found — ${provider === 'github-repo' ? 'GitHub Private Repo' : 'Supabase'} is active.`;
          }
        } catch (migErr: any) {
          const formatted = formatLegacyUpstashFailure(migErr, Boolean(decrypted?.vault));
          this.migrationStatus = formatted.status;
          this.migrationMessage = formatted.message;
          console.warn(
            `[SessionCloudSync] Upstash Redis migration check skipped: ${migErr?.message || migErr}`
          );
        }
      }

      // Automatic zero-loss migration: legacy GitHub Gist -> active target (Upstash Redis, Supabase, or GitHub Repo)
      if (
        (provider === 'upstash' ||
          provider === 'github-repo' ||
          (provider === 'supabase' && !this.supabaseNeedsTable)) &&
        !this.lastPullFailed &&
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
              if (this.migratedFromUpstashAt) {
                migratedVault.migratedFromUpstashAt = this.migratedFromUpstashAt;
              }
              this.migratedFromGistAt = migratedAt;
              const pushed = await this.pushVault(migratedVault);
              if (!this.lastMigratedFrom) {
                this.lastMigratedFrom = 'github-gist';
                this.lastMigratedAt = migratedAt;
              }
              this.migrationStatus = 'migrated';
              const targetLabel =
                provider === 'github-repo'
                  ? 'GitHub Private Repo'
                  : provider === 'supabase'
                  ? 'Supabase'
                  : 'Upstash Redis';
              const sessionCount = Object.keys(migratedVault.sessions || {}).length;
              const workerSessionCount = countWorkerVaultSessions(migratedVault.workerVaults);
              const cmdCount = Array.isArray(migratedVault.customCommands)
                ? migratedVault.customCommands.length
                : 0;
              this.migrationMessage = `Migrated ${sessionCount} session(s), ${workerSessionCount} worker session(s) & ${cmdCount} custom command(s) from GitHub Gist to ${targetLabel}.`;
              console.log(
                `[SessionCloudSync] ✅ Auto-migrated ${sessionCount} primary/secondary session(s), ${workerSessionCount} worker session(s), & ${cmdCount} custom command(s) from GitHub Gist → ${targetLabel} (${pushed ? 'saved' : 'will retry'}).`
              );
              decrypted = { vault: migratedVault, usedSecret: primarySecret };
            } else {
              this.migrationStatus = 'no_legacy_gist';
              this.migrationMessage = legacyDecrypted
                ? `Legacy GitHub Gist was empty — ${provider === 'github-repo' ? 'GitHub Private Repo' : provider === 'supabase' ? 'Supabase' : 'Upstash Redis'} is active.`
                : 'Could not decrypt legacy GitHub Gist with current keys.';
            }
          } else if (provider === 'upstash') {
            this.migrationStatus = 'no_legacy_gist';
            this.migrationMessage = 'No previous GitHub Gist vault found — Upstash Redis is ready.';
          }
        } catch (migErr: any) {
          this.migrationStatus = 'failed';
          this.migrationMessage = `GitHub Gist check failed: ${migErr?.message || 'Unknown error'}`;
          console.warn(
            `[SessionCloudSync] GitHub Gist migration check skipped: ${migErr?.message || migErr}`
          );
        }
      }

      const vault = decrypted?.vault || null;
      if (vault) {
        this.lastRestoredCount = Object.keys(vault.sessions || {}).length;
        if (!primaryThrewError) {
          this.lastError = null;
        }
        if (vault.migratedFromUpstashAt && !this.migratedFromUpstashAt) {
          this.migratedFromUpstashAt = vault.migratedFromUpstashAt;
          this.lastMigratedFrom = 'upstash';
          this.lastMigratedAt = vault.migratedFromUpstashAt;
          this.migrationStatus = 'migrated';
          if (!this.migrationMessage) {
            const sc = Object.keys(vault.sessions || {}).length;
            const wc = countWorkerVaultSessions(vault.workerVaults);
            const cc = Array.isArray(vault.customCommands) ? vault.customCommands.length : 0;
            const targetLabel = provider === 'github-repo' ? 'GitHub Private Repo' : 'Supabase';
            this.migrationMessage = `Verified in ${targetLabel} (${sc} primary/secondary, ${wc} worker session(s), ${cc} custom command(s)).`;
          }
        } else if (vault.migratedFromGistAt && !this.migratedFromGistAt) {
          this.migratedFromGistAt = vault.migratedFromGistAt;
          this.lastMigratedFrom = 'github-gist';
          this.lastMigratedAt = vault.migratedFromGistAt;
          this.migrationStatus = 'migrated';
          if (!this.migrationMessage) {
            const sc = Object.keys(vault.sessions || {}).length;
            const wc = countWorkerVaultSessions(vault.workerVaults);
            const cc = Array.isArray(vault.customCommands) ? vault.customCommands.length : 0;
            const targetLabel =
              provider === 'github-repo'
                ? 'GitHub Private Repo'
                : provider === 'supabase'
                ? 'Supabase'
                : 'Upstash Redis';
            this.migrationMessage = `Verified in ${targetLabel} (${sc} primary/secondary, ${wc} worker session(s), ${cc} custom command(s)).`;
          }
        }
        if (vault.sessions && typeof vault.sessions === 'object') {
          for (const [k, v] of Object.entries(vault.sessions)) {
            const clean = String(v?.phone || k).replace(/\D/g, '');
            if (!clean || !v?.files?.['creds.json']) continue;
            if (this.explicitlyRemovedPhones.has(clean)) continue;
            this.lastKnownSessions[clean] = v;
          }
        }
        if (vault.workerVaults && typeof vault.workerVaults === 'object') {
          this.lastKnownWorkerVaults = { ...vault.workerVaults };
        }
        this.lastPulledVault = vault;
        this.recordClusterTopology(vault);
        // Self-heal Primary if recovered from GitHub Repo mirror while Primary is healthy,
        // or re-encrypt in place if decrypted via legacy key.
        if (recoveredFromGitHubMirror && !primaryThrewError && !this.supabaseNeedsTable) {
          void this.pushVault(vault);
        } else if (
          (provider === 'supabase' || provider === 'upstash' || provider === 'github-repo') &&
          decrypted &&
          decrypted.usedSecret !== primarySecret
        ) {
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

    const scope = this.getVaultScopeName();
    const upstashSettingsKey = this.getScopedSettingsUpstashKey();
    const scopedSettingsFilename = this.getScopedSettingsGistFilename();
    const hasGitHubMirror = provider !== 'github-repo' && isGitHubRepoConfigured(process.env);

    const run = async (): Promise<boolean> => {
      try {
        if (provider === 'github-repo') {
          const ghRes = await this.pushSettingsVaultToGitHubRepo(vault, scope);
          if (!ghRes.ok) {
            throw new Error(ghRes.error || 'GitHub Private Repo settings push failed');
          }
          this.lastPulledSettingsVault = vault;
          return true;
        }

        const envelope = await encryptSettingsVaultAsync(vault, this.getSecret());
        const serialized = JSON.stringify(envelope);
        let primaryOk = false;
        let primaryErr: string | null = null;

        try {
          if (provider === 'supabase') {
            const upRes = await supabaseUpsertVaultPayload(upstashSettingsKey, serialized, {
              kind: 'settings',
              itemCount: Object.keys(vault.botSettings || {}).length,
              updatedAt: vault.updatedAt || Date.now(),
            });
            this.supabaseNeedsTable = upRes.needsTableSetup;
            if (!upRes.ok) {
              throw new Error(upRes.error || 'Supabase Settings UPSERT failed');
            }
            if (vault.botSettings?.multi_tenant_platform_snapshot_v1) {
              void mirrorTenantAccountsToSupabase(vault.botSettings.multi_tenant_platform_snapshot_v1);
            }
            primaryOk = true;
          } else if (provider === 'upstash') {
            const cfg = sanitizeUpstashRestConfig(process.env);
            if (!cfg) throw new Error('Upstash Redis REST URL/token is missing or invalid');
            const { baseUrl, token } = cfg;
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
              const detail = extractUpstashErrorDetail(await res.text().catch(() => ''));
              throw new UpstashHttpError(res.status, detail, 'Settings SET');
            }
            primaryOk = true;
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
            primaryOk = true;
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
            primaryOk = true;
          }
        } catch (err: any) {
          primaryErr = err?.message || 'Settings push failed';
          if (!hasGitHubMirror) throw err;
        }

        if (hasGitHubMirror) {
          const ghRes = await this.pushSettingsVaultToGitHubRepo(vault, scope).catch((e: any) => ({
            ok: false,
            commitSha: null,
            error: e?.message || 'GitHub Repo settings mirror failed',
          }));
          if (!primaryOk && !ghRes.ok) {
            throw new Error(`${primaryErr} | GitHub mirror: ${ghRes.error}`);
          }
        }

        this.lastPulledSettingsVault = vault;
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

    const scope = this.getVaultScopeName();
    const upstashSettingsKey = this.getScopedSettingsUpstashKey();
    const scopedSettingsFilename = this.getScopedSettingsGistFilename();
    const candidateSecrets = getCandidateVaultDecryptionSecrets(process.env, provider);
    const hasGitHubMirror = provider !== 'github-repo' && isGitHubRepoConfigured(process.env);

    try {
      if (provider === 'github-repo') {
        const ghRes = await this.pullSettingsVaultFromGitHubRepo(scope, candidateSecrets);
        if (ghRes.decryptFailed) {
          this.lastSettingsPullFailed = true;
          return null;
        }
        this.lastSettingsPullFailed = false;
        if (ghRes.vault) {
          this.lastPulledSettingsVault = ghRes.vault;
          this.recordClusterTopology(ghRes.vault);
        }
        return ghRes.vault || null;
      }

      let rawEnvelope: string | null = null;
      let primaryThrew: Error | null = null;

      try {
        if (provider === 'supabase') {
          const sbRes = await supabaseGetVaultPayload(upstashSettingsKey, process.env, 8000);
          this.supabaseNeedsTable = sbRes.needsTableSetup;
          if (sbRes.needsTableSetup) {
            this.lastSettingsPullFailed = true;
          } else {
            rawEnvelope = sbRes.payload;
          }
          if ((!rawEnvelope || !rawEnvelope.trim()) && !sbRes.needsTableSetup && this.hasLegacyUpstashRedis()) {
            try {
              const legacyRaw = await this.pullRawFromUpstash(upstashSettingsKey, 8000);
              if (legacyRaw && legacyRaw.trim() && legacyRaw.trim() !== '{}') {
                const legacyDec = decryptSettingsWithFallbackSecrets(legacyRaw, candidateSecrets);
                if (legacyDec?.vault) {
                  this.lastPulledSettingsVault = legacyDec.vault;
                  this.recordClusterTopology(legacyDec.vault);
                  void this.pushSettingsVault(legacyDec.vault);
                  this.lastSettingsPullFailed = false;
                  return legacyDec.vault;
                }
              }
            } catch {}
          }
        } else if (provider === 'upstash') {
          rawEnvelope = await this.pullRawFromUpstash(upstashSettingsKey, 8000);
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
      } catch (err: any) {
        primaryThrew = err instanceof Error ? err : new Error(String(err));
        this.lastSettingsPullFailed = true;
        if (!hasGitHubMirror) throw primaryThrew;
      }

      if (!primaryThrew && !this.supabaseNeedsTable) {
        this.lastSettingsPullFailed = false;
      }

      if (rawEnvelope && rawEnvelope.trim() && rawEnvelope.trim() !== '{}') {
        const decrypted = decryptSettingsWithFallbackSecrets(rawEnvelope, candidateSecrets);
        if (!decrypted) {
          this.lastSettingsPullFailed = true;
          console.warn(
            `[SessionCloudSync:pullSettings:${provider}] Remote Settings Vault exists but could not be decrypted — write protection active.`
          );
          return null;
        }
        if (decrypted.vault) {
          this.lastPulledSettingsVault = decrypted.vault;
          this.recordClusterTopology(decrypted.vault);
        }
        return decrypted.vault || null;
      }

      // Dual-Mirror Fallback for Settings Vault
      if (hasGitHubMirror) {
        try {
          const ghSecrets = getCandidateVaultDecryptionSecrets(process.env, 'github-repo');
          const ghRes = await this.pullSettingsVaultFromGitHubRepo(scope, ghSecrets);
          if (ghRes.vault) {
            this.lastSettingsPullFailed = false;
            this.lastPulledSettingsVault = ghRes.vault;
            this.recordClusterTopology(ghRes.vault);
            if (!primaryThrew && !this.supabaseNeedsTable) {
              void this.pushSettingsVault(ghRes.vault);
            }
            return ghRes.vault;
          }
          if (this.supabaseNeedsTable && !ghRes.decryptFailed) {
            this.lastSettingsPullFailed = false;
            return null;
          }
        } catch {}
      }

      if (primaryThrew) throw primaryThrew;
      return null;
    } catch (err: any) {
      this.lastSettingsPullFailed = true;
      console.warn(`[SessionCloudSync:pullSettings:${provider}] ${err?.message || err}`);
      return null;
    }
  }

  /**
   * Startup-resilient pull with bounded exponential backoff so transient Heroku cold-boot
   * network/Supabase/Upstash hiccups recover cleanly before settling bootstrap.
   */
  public async pullVaultWithRetry(maxAttempts = 3, baseDelayMs = 700): Promise<MultiSessionVault | null> {
    const attempts = Math.max(1, Math.min(5, Math.floor(maxAttempts)));
    let result: MultiSessionVault | null = null;
    for (let attempt = 1; attempt <= attempts; attempt++) {
      result = await this.pullVault();
      if (!this.lastPullFailed) return result;
      // Do not waste boot time retrying permanent schema/key errors
      if (this.supabaseNeedsTable || (this.lastError && this.lastError.includes('could not be decrypted'))) {
        return result;
      }
      if (attempt < attempts) {
        await new Promise((r) => setTimeout(r, Math.max(50, baseDelayMs * attempt)));
      }
    }
    return result;
  }

  public async pullSettingsVaultWithRetry(maxAttempts = 3, baseDelayMs = 700): Promise<SettingsVault | null> {
    const attempts = Math.max(1, Math.min(5, Math.floor(maxAttempts)));
    let result: SettingsVault | null = null;
    for (let attempt = 1; attempt <= attempts; attempt++) {
      result = await this.pullSettingsVault();
      if (!this.lastSettingsPullFailed) return result;
      if (this.supabaseNeedsTable) return result;
      if (attempt < attempts) {
        await new Promise((r) => setTimeout(r, Math.max(50, baseDelayMs * attempt)));
      }
    }
    return result;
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
      const redisRaw = await this.pullRawFromUpstash(upstashKey, 12000);
      if (redisRaw && redisRaw.trim() && redisRaw.trim() !== '{}') {
        const decRedis = decryptVaultWithFallbackSecrets(redisRaw, candidateSecrets);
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

  /**
   * Live on-demand migration trigger from Admin Panel: pulls ALL data from Upstash Redis
   * (and legacy GitHub Gist if configured) — including custom commands, custom categories,
   * deleted built-in commands, auto-joins, settings, worker vaults, sessions, and created
   * tenant bot accounts — merges losslessly with any existing Supabase vault, and saves
   * everything into Supabase so Upstash Redis can be safely deleted afterwards.
   */
  public async runManualMigrationToSupabase(): Promise<{
    migrated: boolean;
    vault: MultiSessionVault | null;
    sessionCount: number;
    workerSessionCount: number;
    commandCount: number;
    tenantCount: number;
    message: string;
  }> {
    const provider = this.getProvider();
    if (provider !== 'supabase') {
      return {
        migrated: false,
        vault: null,
        sessionCount: 0,
        workerSessionCount: 0,
        commandCount: 0,
        tenantCount: 0,
        message:
          'Supabase is not configured on Server 1 yet. Add SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY first.',
      };
    }

    const hasRedis = this.hasLegacyUpstashRedis();
    const hasGist = Boolean(this.getGitHubToken());
    if (!hasRedis && !hasGist) {
      return {
        migrated: false,
        vault: null,
        sessionCount: 0,
        workerSessionCount: 0,
        commandCount: 0,
        tenantCount: 0,
        message:
          'No legacy Upstash Redis or GitHub Gist config vars found — Supabase is already running independently.',
      };
    }

    const upstashKey = this.getScopedUpstashKey();
    const settingsKey = this.getScopedSettingsUpstashKey();
    const scopedGistFilename = this.getScopedGistFilename();
    const candidateSecrets = getCandidateVaultDecryptionSecrets(process.env, provider);

    try {
      // 1. Read existing Supabase vault (also verifies table exists!)
      const sbMain = await supabaseGetVaultPayload(upstashKey);
      this.supabaseNeedsTable = sbMain.needsTableSetup;
      if (sbMain.needsTableSetup) {
        this.migrationStatus = 'failed';
        this.migrationMessage =
          'Supabase table "alix_cloud_vault" does not exist yet. Copy and run the Setup SQL in Supabase SQL Editor first.';
        return {
          migrated: false,
          vault: null,
          sessionCount: 0,
          workerSessionCount: 0,
          commandCount: 0,
          tenantCount: 0,
          message: this.migrationMessage,
        };
      }

      let currentTargetVault: MultiSessionVault | null = null;
      if (sbMain.payload && sbMain.payload.trim() && sbMain.payload.trim() !== '{}') {
        const decSb = decryptVaultWithFallbackSecrets(sbMain.payload, candidateSecrets);
        if (decSb) currentTargetVault = decSb.vault;
      }

      const migratedAt = Date.now();
      let workingVault: MultiSessionVault | null = currentTargetVault;
      let mergedSettingsVault: SettingsVault | null = null;
      const sourcesMigrated: string[] = [];

      // 2. Pull & merge Upstash Redis (Main Vault + Settings Vault)
      let redisFailure: { status: CloudVaultMigrationStatus; message: string } | null = null;
      if (hasRedis) {
        try {
          const [redisMainRaw, redisSettingsRaw] = await Promise.all([
            this.pullRawFromUpstash(upstashKey, 12000),
            this.pullRawFromUpstash(settingsKey, 8000).catch(() => null),
          ]);
          const decRedisMain =
            redisMainRaw && redisMainRaw.trim() && redisMainRaw.trim() !== '{}'
              ? decryptVaultWithFallbackSecrets(redisMainRaw, candidateSecrets)
              : null;
          const decRedisSettings =
            redisSettingsRaw && redisSettingsRaw.trim() && redisSettingsRaw.trim() !== '{}'
              ? decryptSettingsWithFallbackSecrets(redisSettingsRaw, candidateSecrets)
              : null;

          if (decRedisSettings?.vault) {
            mergedSettingsVault = decRedisSettings.vault;
          }

          const redisCombined: MultiSessionVault | null = decRedisMain?.vault
            ? {
                ...decRedisMain.vault,
                botSettings: {
                  ...(decRedisMain.vault.botSettings || {}),
                  ...(decRedisSettings?.vault?.botSettings || {}),
                },
              }
            : decRedisSettings?.vault
            ? {
                version: 1,
                updatedAt: decRedisSettings.vault.updatedAt || migratedAt,
                primaryPhone: null,
                ownerUrl: decRedisSettings.vault.ownerUrl || null,
                ownerAppName: decRedisSettings.vault.ownerAppName || null,
                knownWorkerUrls: decRedisSettings.vault.knownWorkerUrls,
                sessions: {},
                botSettings: decRedisSettings.vault.botSettings,
              }
            : null;

          if (
            redisCombined &&
            (hasMeaningfulVaultData(redisCombined) ||
              (redisCombined.botSettings && Object.keys(redisCombined.botSettings).length > 0))
          ) {
            workingVault = mergeLegacyGistVaultIntoRedisVault(workingVault, redisCombined, migratedAt);
            workingVault.migratedFromUpstashAt = migratedAt;
            sourcesMigrated.push('Upstash Redis');
          }
        } catch (redisErr: any) {
          redisFailure = formatLegacyUpstashFailure(redisErr, Boolean(currentTargetVault));
          console.warn(`[SessionCloudSync:manualMigrate] Upstash Redis skipped: ${redisErr?.message || redisErr}`);
        }
      }

      // 3. Also pull & merge legacy GitHub Gist if configured
      if (hasGist) {
        try {
          this.discoveredGistId = null;
          const gistRaw = await this.pullRawFromGitHubGist(scopedGistFilename);
          if (gistRaw && gistRaw.trim() && gistRaw.trim() !== '{}') {
            const decGist = decryptVaultWithFallbackSecrets(gistRaw, candidateSecrets);
            if (decGist?.vault && hasMeaningfulVaultData(decGist.vault)) {
              workingVault = mergeLegacyGistVaultIntoRedisVault(workingVault, decGist.vault, migratedAt);
              workingVault.migratedFromGistAt = migratedAt;
              if (sourcesMigrated.includes('Upstash Redis')) {
                workingVault.migratedFromUpstashAt = migratedAt;
              }
              sourcesMigrated.push('GitHub Gist');
            }
          }
        } catch {}
      }

      if (!workingVault || sourcesMigrated.length === 0) {
        if (redisFailure) {
          this.migrationStatus = redisFailure.status;
          this.migrationMessage = redisFailure.message;
        } else {
          this.migrationStatus = hasRedis ? 'no_legacy_redis' : 'no_legacy_gist';
          this.migrationMessage =
            'No legacy data found in Upstash Redis / GitHub Gist — Supabase is already up to date.';
        }
        return {
          migrated: false,
          vault: currentTargetVault,
          sessionCount: Object.keys(currentTargetVault?.sessions || {}).length,
          workerSessionCount: countWorkerVaultSessions(currentTargetVault?.workerVaults),
          commandCount: Array.isArray(currentTargetVault?.customCommands)
            ? currentTargetVault!.customCommands.length
            : 0,
          tenantCount: 0,
          message: this.migrationMessage,
        };
      }

      this.migratedFromUpstashAt = workingVault.migratedFromUpstashAt || migratedAt;
      const pushed = await this.pushVault(workingVault);
      if (!pushed) {
        this.migrationStatus = 'failed';
        this.migrationMessage = this.lastError || 'Failed to save migrated vault into Supabase.';
        return {
          migrated: false,
          vault: null,
          sessionCount: 0,
          workerSessionCount: 0,
          commandCount: 0,
          tenantCount: 0,
          message: this.migrationMessage,
        };
      }

      if (mergedSettingsVault) {
        await this.pushSettingsVault(mergedSettingsVault);
      } else if (workingVault.botSettings && Object.keys(workingVault.botSettings).length > 0) {
        await this.pushSettingsVault({
          version: 1,
          updatedAt: migratedAt,
          ownerUrl: workingVault.ownerUrl || null,
          ownerAppName: workingVault.ownerAppName || null,
          knownWorkerUrls: workingVault.knownWorkerUrls,
          botSettings: workingVault.botSettings,
        });
      }

      let tenantCount = 0;
      try {
        const snap = workingVault.botSettings?.multi_tenant_platform_snapshot_v1;
        if (snap) {
          const parsed = JSON.parse(snap);
          if (Array.isArray(parsed?.users)) tenantCount = parsed.users.length;
        }
      } catch {}

      this.lastMigratedFrom = sourcesMigrated.includes('Upstash Redis') ? 'upstash' : 'github-gist';
      this.lastMigratedAt = migratedAt;
      this.migrationStatus = 'migrated';
      const sessionCount = Object.keys(workingVault.sessions || {}).length;
      const workerSessionCount = countWorkerVaultSessions(workingVault.workerVaults);
      const commandCount = Array.isArray(workingVault.customCommands)
        ? workingVault.customCommands.length
        : 0;
      this.migrationMessage = `Migrated ${sessionCount} session(s), ${workerSessionCount} worker session(s), ${commandCount} custom command(s) & ${tenantCount} user account(s) from ${sourcesMigrated.join(' + ')} to Supabase — safe to delete Redis now!`;

      return {
        migrated: true,
        vault: workingVault,
        sessionCount,
        workerSessionCount,
        commandCount,
        tenantCount,
        message: this.migrationMessage,
      };
    } catch (err: any) {
      this.migrationStatus = 'failed';
      this.migrationMessage = `Supabase migration error: ${err?.message || 'Unknown error'}`;
      return {
        migrated: false,
        vault: null,
        sessionCount: 0,
        workerSessionCount: 0,
        commandCount: 0,
        tenantCount: 0,
        message: this.migrationMessage,
      };
    }
  }
}

export const sessionCloudSync = new SessionCloudSyncService();
