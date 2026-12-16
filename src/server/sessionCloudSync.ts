/**
 * Indestructible Multi-Session & Settings Cloud Vault backed by GitHub Private Repository.
 *
 * Packs ALL paired WhatsApp sessions (primary + all secondary + cluster workers),
 * bot/group settings (autovv, antilink, antisticker, autostatus, mode, prefix, schedules),
 * custom commands, auto-joins, and multi-tenant Bot Creator accounts, compresses them with gzip,
 * encrypts them with AES-256-GCM, and commits them to a Private GitHub Repository using
 * `GITHUB_TOKEN` + `GITHUB_BACKUP_REPO`.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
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
import { extractCredsOwnerTokens } from '../bot/runtimeResilience.ts';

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
  deletedCustomCommands?: Array<{ name: string; deletedAt?: number }>;
  deletedCategories?: Array<{ name: string; deletedAt?: number }>;
  customCategories?: VaultCategoryEntry[];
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

export type CloudVaultProvider = 'github-repo' | 'custom-url' | 'none';

export interface CloudVaultStatus {
  configured: boolean;
  provider: CloudVaultProvider;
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
}

export const DEFAULT_FALLBACK_RENDER_URL = 'https://aligillani-mdbot-50e58574e195.herokuapp.com';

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

export interface SelectEssentialAuthOptions {
  compactForWorkerVault?: boolean;
  maxSessions?: number;
  maxSenderKeys?: number;
  maxLidMappings?: number;
  maxDeviceLists?: number;
  maxTcTokens?: number;
  maxAppStateSync?: number;
  maxTotalBytes?: number;
  /** Optional owner phone/LID digit tokens (auto-augmented from creds.json when present) */
  priorityTokens?: string[];
  /** Optional map of filename -> mtimeMs so active Signal ratchets are always kept first */
  fileMtimes?: Record<string, number>;
}

/**
 * Filters a Baileys auth directory map down to essential cryptographic keys so
 * multi-user & multi-worker vaults stay compact, fast to upload, and well within 512MB RAM limits.
 * Always preserves creds.json, companion_mode.json, app-state-sync-*, and the session owner's
 * own Signal sessions & LID mappings first, then keeps the most recently modified Signal ratchets.
 */
export function selectEssentialAuthFiles(
  files: Record<string, string>,
  maxPreKeys = 30,
  options?: SelectEssentialAuthOptions
): Record<string, string> {
  const compact = Boolean(options?.compactForWorkerVault);
  const effectiveMaxPreKeys = Math.max(0, compact ? Math.min(maxPreKeys, 15) : maxPreKeys);
  const maxSessions = Math.max(0, options?.maxSessions ?? (compact ? 25 : 80));
  const maxSenderKeys = Math.max(0, options?.maxSenderKeys ?? (compact ? 15 : 60));
  const maxLidMappings = Math.max(0, options?.maxLidMappings ?? (compact ? 25 : 80));
  const maxDeviceLists = Math.max(0, options?.maxDeviceLists ?? (compact ? 15 : 40));
  const maxTcTokens = Math.max(0, options?.maxTcTokens ?? (compact ? 10 : 30));
  const maxAppStateSync = Math.max(0, options?.maxAppStateSync ?? (compact ? 16 : 40));
  const maxTotalBytes = Math.max(32 * 1024, options?.maxTotalBytes ?? (compact ? 160 * 1024 : 512 * 1024));

  const ownerTokens = extractCredsOwnerTokens(files?.['creds.json'], options?.priorityTokens);
  const fileMtimes = options?.fileMtimes;
  const matchesOwner = (name: string): boolean =>
    ownerTokens.some((tok) => tok && name.includes(tok));
  const sortBucket = <T extends { name: string }>(items: T[]): T[] => {
    if (items.length <= 1 || (ownerTokens.length === 0 && !fileMtimes)) return items;
    return [...items].sort((a, b) => {
      const aOwn = matchesOwner(a.name) ? 1 : 0;
      const bOwn = matchesOwner(b.name) ? 1 : 0;
      if (aOwn !== bOwn) return bOwn - aOwn;
      const aM = fileMtimes?.[a.name] ?? 0;
      const bM = fileMtimes?.[b.name] ?? 0;
      if (aM !== bM) return bM - aM;
      return 0;
    });
  };

  const result: Record<string, string> = {};
  const preKeys: Array<{ name: string; num: number; content: string }> = [];
  const appState: Array<{ name: string; content: string }> = [];
  const sessions: Array<{ name: string; content: string }> = [];
  const senderKeys: Array<{ name: string; content: string }> = [];
  const lidMappings: Array<{ name: string; content: string }> = [];
  const deviceLists: Array<{ name: string; content: string }> = [];
  const tcTokens: Array<{ name: string; content: string }> = [];

  for (const [name, content] of Object.entries(files || {})) {
    if (!name.endsWith('.json') || typeof content !== 'string' || !content) continue;
    if (
      name === 'creds.json' ||
      name === 'companion_mode.json' ||
      (name === 'tenant_binding.json' && content.length <= 24 * 1024)
    ) {
      result[name] = content;
      continue;
    }
    const preKeyMatch = /^pre-key-(\d+)\.json$/.exec(name);
    if (preKeyMatch) {
      preKeys.push({ name, num: Number(preKeyMatch[1]) || 0, content });
      continue;
    }
    if (name.startsWith('app-state-sync-')) {
      appState.push({ name, content });
    } else if (name.startsWith('session-')) {
      sessions.push({ name, content });
    } else if (name.startsWith('sender-key-')) {
      senderKeys.push({ name, content });
    } else if (name.startsWith('lid-mapping-')) {
      lidMappings.push({ name, content });
    } else if (name.startsWith('device-list-')) {
      deviceLists.push({ name, content });
    } else if (name.startsWith('tctoken-')) {
      tcTokens.push({ name, content });
    }
  }

  let totalBytes = 0;
  for (const [k, v] of Object.entries(result)) {
    totalBytes += k.length + v.length;
  }

  // App-state-sync keys are tiny and important for chat sync; keep them right after creds.json
  for (const item of sortBucket(appState).slice(0, maxAppStateSync)) {
    result[item.name] = item.content;
    totalBytes += item.name.length + item.content.length;
  }

  const addWithinBudget = (items: Array<{ name: string; content: string }>, cap: number) => {
    let added = 0;
    for (const item of items) {
      if (added >= cap) break;
      const sz = item.name.length + item.content.length;
      if (totalBytes + sz > maxTotalBytes) continue;
      result[item.name] = item.content;
      totalBytes += sz;
      added++;
    }
  };

  // Always reserve the owner's own Signal session & LID-mapping files FIRST before any general cap
  // so restoring a session after Heroku deploy NEVER drops the owner's own self-chat ratchet or LID!
  const sortedSessions = sortBucket(sessions);
  const sortedLidMappings = sortBucket(lidMappings);
  if (ownerTokens.length > 0) {
    for (const item of sortedSessions) {
      if (!matchesOwner(item.name) || result[item.name]) continue;
      result[item.name] = item.content;
      totalBytes += item.name.length + item.content.length;
    }
    for (const item of sortedLidMappings) {
      if (!matchesOwner(item.name) || result[item.name]) continue;
      result[item.name] = item.content;
      totalBytes += item.name.length + item.content.length;
    }
  }

  // Keep highest-numbered (most recent) pre-keys first
  preKeys.sort((a, b) => b.num - a.num);
  addWithinBudget(preKeys, effectiveMaxPreKeys);
  addWithinBudget(sortedSessions.filter((i) => !result[i.name]), maxSessions);
  addWithinBudget(sortBucket(senderKeys), maxSenderKeys);
  addWithinBudget(sortedLidMappings.filter((i) => !result[i.name]), maxLidMappings);
  addWithinBudget(sortBucket(deviceLists), maxDeviceLists);
  addWithinBudget(sortBucket(tcTokens), maxTcTokens);

  return result;
}

export function compactVaultSessionEntry(
  entry: VaultSessionEntry,
  options?: { compactForWorkerVault?: boolean }
): { entry: VaultSessionEntry; trimmedFiles: number } {
  if (!entry || typeof entry !== 'object' || !entry.files || typeof entry.files !== 'object') {
    return { entry, trimmedFiles: 0 };
  }
  const beforeCount = Object.keys(entry.files).length;
  const compactedFiles = selectEssentialAuthFiles(
    entry.files,
    options?.compactForWorkerVault ? 15 : 30,
    { compactForWorkerVault: Boolean(options?.compactForWorkerVault) }
  );
  const afterCount = Object.keys(compactedFiles).length;
  const trimmedFiles = Math.max(0, beforeCount - afterCount);
  if (trimmedFiles === 0) {
    return { entry, trimmedFiles: 0 };
  }
  return {
    entry: {
      ...entry,
      files: compactedFiles,
    },
    trimmedFiles,
  };
}

export function compactWorkerVaultSessions(
  sessions: Record<string, VaultSessionEntry>
): { sessions: Record<string, VaultSessionEntry>; trimmedFiles: number } {
  const out: Record<string, VaultSessionEntry> = {};
  let trimmedFiles = 0;
  for (const [k, v] of Object.entries(sessions || {})) {
    if (!v || typeof v !== 'object') continue;
    const res = compactVaultSessionEntry(v, { compactForWorkerVault: true });
    out[k] = res.entry;
    trimmedFiles += res.trimmedFiles;
  }
  return { sessions: out, trimmedFiles };
}

export function compactMultiSessionVault(vault: MultiSessionVault): {
  vault: MultiSessionVault;
  trimmedFiles: number;
} {
  let trimmedFiles = 0;
  const nextSessions: Record<string, VaultSessionEntry> = {};
  for (const [k, v] of Object.entries(vault.sessions || {})) {
    if (!v || typeof v !== 'object') continue;
    const res = compactVaultSessionEntry(v, { compactForWorkerVault: false });
    nextSessions[k] = res.entry;
    trimmedFiles += res.trimmedFiles;
  }

  let nextWorkerVaults: MultiSessionVault['workerVaults'] = vault.workerVaults;
  if (vault.workerVaults && typeof vault.workerVaults === 'object') {
    const compactedWorkers: Record<string, WorkerVaultBackupEntry> = {};
    for (const [wk, wv] of Object.entries(vault.workerVaults)) {
      if (!wv || typeof wv !== 'object' || !wv.sessions) continue;
      const wRes = compactWorkerVaultSessions(wv.sessions);
      trimmedFiles += wRes.trimmedFiles;
      compactedWorkers[wk] = {
        ...wv,
        sessions: wRes.sessions,
      };
    }
    nextWorkerVaults = compactedWorkers;
  }

  let nextBotSettings = vault.botSettings;
  const rawTenantSnap = vault.botSettings?.multi_tenant_platform_snapshot_v1;
  if (typeof rawTenantSnap === 'string' && rawTenantSnap.length > 2 * 1024 * 1024) {
    try {
      const parsed = JSON.parse(rawTenantSnap);
      if (parsed && typeof parsed === 'object') {
        let strippedMediaCount = 0;
        if (Array.isArray(parsed.configs)) {
          for (const cfg of parsed.configs) {
            if (!cfg || typeof cfg !== 'object') continue;
            if (typeof cfg.logo_url === 'string' && cfg.logo_url.startsWith('data:') && cfg.logo_url.length > 4096) {
              cfg.logo_url = '';
              strippedMediaCount++;
            }
            if (
              typeof cfg.background_image_url === 'string' &&
              cfg.background_image_url.startsWith('data:') &&
              cfg.background_image_url.length > 4096
            ) {
              cfg.background_image_url = '';
              strippedMediaCount++;
            }
          }
        }
        if (Array.isArray(parsed.pages)) {
          for (const page of parsed.pages) {
            if (!page || typeof page !== 'object') continue;
            if (typeof page.logo_url === 'string' && page.logo_url.startsWith('data:') && page.logo_url.length > 4096) {
              page.logo_url = '';
              strippedMediaCount++;
            }
            if (
              typeof page.wallpaper_url === 'string' &&
              page.wallpaper_url.startsWith('data:') &&
              page.wallpaper_url.length > 4096
            ) {
              page.wallpaper_url = '';
              strippedMediaCount++;
            }
          }
        }
        if (strippedMediaCount > 0) {
          parsed.compactedMedia = true;
          nextBotSettings = {
            ...vault.botSettings,
            multi_tenant_platform_snapshot_v1: JSON.stringify(parsed),
          };
          // Mark as significant compaction so bloated GitHub Vault re-saves compactly after boot
          trimmedFiles += Math.max(100, strippedMediaCount);
        }
      }
    } catch {
      // non-fatal
    }
  }

  return {
    vault: {
      ...vault,
      sessions: nextSessions,
      ...(nextBotSettings !== undefined ? { botSettings: nextBotSettings } : {}),
      ...(nextWorkerVaults !== undefined ? { workerVaults: nextWorkerVaults } : {}),
    },
    trimmedFiles,
  };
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

async function encryptSerializedJsonAsync(
  rawJson: string,
  meta: { updatedAt: number; sessionCount: number },
  secret: string
): Promise<EncryptedVaultEnvelope> {
  const key = deriveAesKey(secret);
  const iv = crypto.randomBytes(12);
  const raw = Buffer.from(rawJson, 'utf8');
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
    updatedAt: meta.updatedAt || Date.now(),
    sessionCount: meta.sessionCount,
  };
}

export async function encryptVaultPayloadAsync(
  vault: MultiSessionVault,
  secret: string
): Promise<EncryptedVaultEnvelope> {
  return encryptSerializedJsonAsync(
    JSON.stringify(vault),
    {
      updatedAt: vault.updatedAt || Date.now(),
      sessionCount: Object.keys(vault.sessions || {}).length,
    },
    secret
  );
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

export function detectCloudVaultProvider(env: NodeJS.ProcessEnv = process.env): CloudVaultProvider {
  if (isGitHubRepoConfigured(env)) {
    return 'github-repo';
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
  if (Array.isArray(vault.deletedCustomCommands) && vault.deletedCustomCommands.length > 0) return true;
  if (Array.isArray(vault.deletedCategories) && vault.deletedCategories.length > 0) return true;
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
  if (localTenantSnap && remoteTenantSnap && localTenantSnap === remoteTenantSnap && !options?.explicitlyClearedAllTenants) {
    merged.multi_tenant_platform_snapshot_v1 = localTenantSnap;
    const ts = Math.max(
      localTsMap.multi_tenant_platform_snapshot_v1 || 0,
      remoteTsMap.multi_tenant_platform_snapshot_v1 || 0
    );
    if (ts > 0) mergedTs.multi_tenant_platform_snapshot_v1 = ts;
  } else if (remoteTenantSnap && countTenantUsersInSnapshot(remoteTenantSnap) > 0 && !options?.explicitlyClearedAllTenants) {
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

  // 6. Union customCommands, customCategories, and deletion tombstones safely
  const deletedCustomMap = new Map<string, number>();
  for (const item of remoteVault.deletedCustomCommands || []) {
    const clean = String(item?.name || '').toLowerCase().trim().replace(/^\./, '');
    if (!clean) continue;
    const ts = Number(item?.deletedAt || 0);
    if (ts >= (deletedCustomMap.get(clean) || 0)) deletedCustomMap.set(clean, ts);
  }
  for (const item of localVault.deletedCustomCommands || []) {
    const clean = String(item?.name || '').toLowerCase().trim().replace(/^\./, '');
    if (!clean) continue;
    const ts = Number(item?.deletedAt || 0);
    if (ts >= (deletedCustomMap.get(clean) || 0)) deletedCustomMap.set(clean, ts);
  }

  const deletedCatMap = new Map<string, number>();
  for (const item of remoteVault.deletedCategories || []) {
    const clean = String(item?.name || '').trim().toLowerCase();
    if (!clean) continue;
    const ts = Number(item?.deletedAt || 0);
    if (ts >= (deletedCatMap.get(clean) || 0)) deletedCatMap.set(clean, ts);
  }
  for (const item of localVault.deletedCategories || []) {
    const clean = String(item?.name || '').trim().toLowerCase();
    if (!clean) continue;
    const ts = Number(item?.deletedAt || 0);
    if (ts >= (deletedCatMap.get(clean) || 0)) deletedCatMap.set(clean, ts);
  }

  let mergedCustomCommands = localVault.customCommands;
  if (
    (Array.isArray(remoteVault.customCommands) && remoteVault.customCommands.length > 0) ||
    deletedCustomMap.size > 0
  ) {
    const cmdMap = new Map<string, VaultCommandEntry>();
    for (const c of remoteVault.customCommands || []) {
      if (c?.name) cmdMap.set(c.name.toLowerCase(), c);
    }
    for (const c of localVault.customCommands || []) {
      if (!c?.name) continue;
      const key = c.name.toLowerCase();
      const prev = cmdMap.get(key);
      if (!prev || (c.updated_at || 0) >= (prev.updated_at || 0)) {
        cmdMap.set(key, c);
      }
    }
    for (const [key, c] of Array.from(cmdMap.entries())) {
      const delTs = deletedCustomMap.get(key) || 0;
      const cmdTs = Math.max(Number(c.updated_at || 0), Number(c.created_at || 0));
      if (delTs > 0 && delTs >= cmdTs) {
        cmdMap.delete(key);
      } else if (delTs > 0 && cmdTs > delTs) {
        deletedCustomMap.delete(key);
      }
    }
    mergedCustomCommands = Array.from(cmdMap.values());
  }

  let mergedCustomCategories = localVault.customCategories;
  if (
    (Array.isArray(remoteVault.customCategories) && remoteVault.customCategories.length > 0) ||
    deletedCatMap.size > 0
  ) {
    const catMap = new Map<string, VaultCategoryEntry>();
    for (const c of remoteVault.customCategories || []) {
      if (c?.name) catMap.set(c.name.toLowerCase(), c);
    }
    for (const c of localVault.customCategories || []) {
      if (!c?.name) continue;
      const key = c.name.toLowerCase();
      const prev = catMap.get(key);
      if (!prev || Number(c.created_at || 0) >= Number(prev.created_at || 0)) {
        catMap.set(key, c);
      }
    }
    for (const [key, c] of Array.from(catMap.entries())) {
      const delTs = deletedCatMap.get(key) || 0;
      const createdAt = Number(c.created_at || 0);
      if (delTs > 0 && delTs >= createdAt) {
        catMap.delete(key);
      } else if (delTs > 0 && createdAt > delTs) {
        deletedCatMap.delete(key);
      }
    }
    mergedCustomCategories = Array.from(catMap.values());
  }

  const mergedDeletedCustomCommands = Array.from(deletedCustomMap.entries()).map(([name, deletedAt]) => ({
    name,
    deletedAt,
  }));
  const mergedDeletedCategories = Array.from(deletedCatMap.entries()).map(([name, deletedAt]) => ({
    name,
    deletedAt,
  }));

  const activeLocalNewerNames = new Set(
    (localVault.customCommands || [])
      .filter((c) => c?.name && Number(c.updated_at || 0) > Number(remoteVault.updatedAt || 0))
      .map((c) => c.name.toLowerCase())
  );

  const mergedDeletedBuiltIns =
    Array.isArray(localVault.deletedBuiltInCommands) || Array.isArray(remoteVault.deletedBuiltInCommands)
      ? Array.from(
          new Set([
            ...(remoteVault.deletedBuiltInCommands || []).filter(
              (n) => !activeLocalNewerNames.has(String(n || '').toLowerCase())
            ),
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
    deletedCustomCommands: mergedDeletedCustomCommands,
    deletedCategories: mergedDeletedCategories,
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
 */
export function resolveVaultEncryptionSecret(
  env: NodeJS.ProcessEnv = process.env,
  provider: CloudVaultProvider = detectCloudVaultProvider(env)
): string {
  const explicitKey = env.SESSION_ENCRYPTION_KEY?.trim();
  if (explicitKey) return explicitKey;

  const adminPass = env.ADMIN_PASSWORD?.trim();
  if (adminPass) return adminPass;

  if (provider === 'github-repo') {
    return resolveGitHubRepoToken(env) || 'mr-ali-md-default-vault-key-v1';
  }
  if (provider === 'custom-url') {
    return env.SESSION_CLOUD_TOKEN?.trim() || 'mr-ali-md-default-vault-key-v1';
  }
  return (
    resolveGitHubRepoToken(env) ||
    env.GITHUB_TOKEN?.trim() ||
    env.GH_TOKEN?.trim() ||
    'mr-ali-md-default-vault-key-v1'
  );
}

/**
 * Ordered deduplicated candidate secrets used during vault decryption.
 */
export function getCandidateVaultDecryptionSecrets(
  env: NodeJS.ProcessEnv = process.env,
  provider: CloudVaultProvider = detectCloudVaultProvider(env)
): string[] {
  const candidates = [
    resolveVaultEncryptionSecret(env, provider),
    env.SESSION_ENCRYPTION_KEY?.trim(),
    env.ADMIN_PASSWORD?.trim(),
    resolveGitHubRepoToken(env),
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
  private pushInFlight: Promise<boolean> | null = null;
  private settingsPushInFlight: Promise<boolean> | null = null;
  private lastKnownSessionsGzip: Buffer | null = null;
  private lastKnownSessionPhones = new Set<string>();
  private explicitlyRemovedPhones = new Set<string>();
  private explicitlyRemovedWorkerUrls = new Set<string>();
  private lastKnownWorkerVaultsGzip: Buffer | null = null;
  private lastPulledVaultGzip: Buffer | null = null;
  private lastPulledVaultSettingsOnly: MultiSessionVault | null = null;
  private lastPulledSettingsVaultGzip: Buffer | null = null;
  private lastPulledVaultCompactedTrimmed = 0;
  private lastKnownOwnerUrl: string | null = null;
  private lastKnownWorkerUrls: string[] = [];
  private workerNodeFlag = false;
  private lastGithubMirrorPushAt: number | null = null;
  private lastGithubCommitSha: string | null = null;
  private lastGithubMirrorError: string | null = null;
  private githubQuotaExceededUntil = 0;
  private lastKnownGoodRichness = 0;
  private lastKnownGoodPushedAt: number | null = null;
  private lastGithubVaultContentHash: string | null = null;
  private lastGithubSettingsContentHash: string | null = null;

  public isGithubQuotaPaused(): boolean {
    return this.githubQuotaExceededUntil > Date.now();
  }

  private gzipObjectToOffHeapBuffer(obj: unknown): Buffer | null {
    try {
      return zlib.gzipSync(Buffer.from(JSON.stringify(obj), 'utf8'), { level: 1 });
    } catch {
      return null;
    }
  }

  private gunzipOffHeapBuffer<T>(buf: Buffer | null): T | null {
    if (!buf || buf.length === 0) return null;
    try {
      return JSON.parse(zlib.gunzipSync(buf).toString('utf8')) as T;
    } catch {
      return null;
    }
  }

  private setLastKnownSessionsMap(sessions: Record<string, VaultSessionEntry>): void {
    const keys = Object.keys(sessions || {});
    this.lastKnownSessionPhones = new Set(keys);
    this.lastKnownSessionsGzip = keys.length > 0 ? this.gzipObjectToOffHeapBuffer(sessions) : null;
  }

  private setLastKnownWorkerVaultsMap(workerVaults: Record<string, WorkerVaultBackupEntry> | null | undefined): void {
    if (!workerVaults || typeof workerVaults !== 'object' || Object.keys(workerVaults).length === 0) {
      this.lastKnownWorkerVaultsGzip = null;
      return;
    }
    const compacted: Record<string, WorkerVaultBackupEntry> = {};
    for (const [wk, wv] of Object.entries(workerVaults)) {
      if (!wv?.sessions || Object.keys(wv.sessions).length === 0) continue;
      compacted[wk] = {
        ...wv,
        sessions: compactWorkerVaultSessions(wv.sessions).sessions,
      };
    }
    this.lastKnownWorkerVaultsGzip =
      Object.keys(compacted).length > 0 ? this.gzipObjectToOffHeapBuffer(compacted) : null;
  }

  private setLastPulledVaultCompressed(vault: MultiSessionVault | null): void {
    this.lastPulledVaultGzip = vault ? this.gzipObjectToOffHeapBuffer(vault) : null;
    this.lastPulledVaultSettingsOnly = vault
      ? {
          version: vault.version ?? 1,
          updatedAt: vault.updatedAt,
          ownerUrl: vault.ownerUrl ?? null,
          ownerAppName: vault.ownerAppName ?? null,
          primaryPhone: vault.primaryPhone ?? null,
          knownWorkerUrls: Array.isArray(vault.knownWorkerUrls) ? [...vault.knownWorkerUrls] : [],
          sessions: {},
          botSettings: vault.botSettings && typeof vault.botSettings === 'object' ? { ...vault.botSettings } : {},
        }
      : null;
  }

  private setLastPulledSettingsVaultCompressed(vault: SettingsVault | null): void {
    this.lastPulledSettingsVaultGzip = vault ? this.gzipObjectToOffHeapBuffer(vault) : null;
  }

  public didLastPullFail(): boolean {
    return this.lastPullFailed;
  }

  public didLastSettingsPullFail(): boolean {
    return this.lastSettingsPullFailed;
  }

  public hasLastPulledVault(): boolean {
    return this.lastPulledVaultGzip !== null;
  }

  public hasLastPulledSettingsVault(): boolean {
    return this.lastPulledSettingsVaultGzip !== null;
  }

  public didLastPullCompactBloatedVault(): boolean {
    return this.lastPulledVaultCompactedTrimmed >= 100;
  }

  public setWorkerNodeFlag(isWorker: boolean): void {
    this.workerNodeFlag = Boolean(isWorker);
  }

  public isWorkerNode(): boolean {
    return this.workerNodeFlag || getVaultNodeScope(process.env) !== 'primary';
  }

  public getLastKnownSessions(): Record<string, VaultSessionEntry> {
    return this.gunzipOffHeapBuffer<Record<string, VaultSessionEntry>>(this.lastKnownSessionsGzip) || {};
  }

  public getLastKnownWorkerVaults(): Record<string, WorkerVaultBackupEntry> {
    return this.gunzipOffHeapBuffer<Record<string, WorkerVaultBackupEntry>>(this.lastKnownWorkerVaultsGzip) || {};
  }

  public getLastPulledVault(): MultiSessionVault | null {
    return this.gunzipOffHeapBuffer<MultiSessionVault>(this.lastPulledVaultGzip);
  }

  public getLastPulledVaultSettingsBaseline(): MultiSessionVault | null {
    if (!this.lastPulledVaultSettingsOnly) return null;
    return {
      ...this.lastPulledVaultSettingsOnly,
      sessions: {},
      knownWorkerUrls: this.lastPulledVaultSettingsOnly.knownWorkerUrls
        ? [...this.lastPulledVaultSettingsOnly.knownWorkerUrls]
        : [],
      botSettings: this.lastPulledVaultSettingsOnly.botSettings
        ? { ...this.lastPulledVaultSettingsOnly.botSettings }
        : {},
    };
  }

  public getLastPulledSettingsVault(): SettingsVault | null {
    return this.gunzipOffHeapBuffer<SettingsVault>(this.lastPulledSettingsVaultGzip);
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
    return Array.from(urls);
  }

  public getExplicitlyRemovedPhones(): string[] {
    return Array.from(this.explicitlyRemovedPhones);
  }

  public recordKnownSessions(sessions: Record<string, VaultSessionEntry>): void {
    const entries = Object.entries(sessions || {});
    if (entries.length === 0) return;
    const current = this.getLastKnownSessions();
    let changed = false;
    for (const [k, v] of entries) {
      const clean = String(v?.phone || k).replace(/\D/g, '');
      if (!clean || !v?.files?.['creds.json']) continue;
      this.explicitlyRemovedPhones.delete(clean);
      const compacted = compactVaultSessionEntry({ ...v, phone: clean }, { compactForWorkerVault: false }).entry;
      current[clean] = compacted;
      changed = true;
    }
    if (changed) {
      this.setLastKnownSessionsMap(current);
    }
  }

  public removeKnownSession(phone: string): void {
    const clean = String(phone || '').replace(/\D/g, '');
    if (!clean) return;
    this.explicitlyRemovedPhones.add(clean);
    if (!this.lastKnownSessionPhones.has(clean)) return;
    const current = this.getLastKnownSessions();
    delete current[clean];
    this.setLastKnownSessionsMap(current);
  }

  public clearAllKnownSessions(): void {
    for (const key of this.lastKnownSessionPhones) {
      const clean = String(key || '').replace(/\D/g, '');
      if (clean) this.explicitlyRemovedPhones.add(clean);
    }
    this.lastKnownSessionPhones.clear();
    this.lastKnownSessionsGzip = null;
  }

  private getVaultScopeName(): string {
    return this.workerNodeFlag && getVaultNodeScope(process.env) === 'primary'
      ? 'worker'
      : getVaultNodeScope(process.env);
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

  public writeLocalEncryptedVaultMirrorFromSerialized(serializedEnvelope: string, customDir?: string): boolean {
    if (this.shouldSkipDefaultLocalDiskMirror(customDir)) return false;
    if (!serializedEnvelope || !serializedEnvelope.trim()) return false;
    try {
      const dir = this.getLocalMirrorDir(customDir);
      fs.mkdirSync(dir, { recursive: true });
      const scope = this.getVaultScopeName();
      const target = path.join(dir, `vault-snapshot-${scope}.enc.json`);
      const tmp = `${target}.${process.pid}.${Date.now()}.tmp`;
      fs.writeFileSync(tmp, serializedEnvelope, 'utf-8');
      fs.renameSync(tmp, target);
      return true;
    } catch {
      return false;
    }
  }

  public writeLocalEncryptedVaultMirror(vault: MultiSessionVault, customDir?: string): boolean {
    if (this.shouldSkipDefaultLocalDiskMirror(customDir)) return false;
    if (!hasMeaningfulVaultData(vault)) return false;
    try {
      const compacted = compactMultiSessionVault(vault).vault;
      const envelope = encryptVaultPayload(compacted, this.getSecret());
      return this.writeLocalEncryptedVaultMirrorFromSerialized(JSON.stringify(envelope), customDir);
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

  private computeNormalizedPayloadHash(
    keyPrefix: string,
    payload: Record<string, unknown>
  ): string {
    // Stream canonical SHA-256 chunks directly without cloning multi-MB session/worker maps
    // or building a monolithic JSON string in V8 heap, while still ignoring volatile timestamps.
    const hasher = crypto.createHash('sha256');
    hasher.update(keyPrefix, 'utf8');
    hasher.update(':', 'utf8');

    const streamValue = (val: unknown): void => {
      if (val === null || val === undefined) {
        hasher.update('null', 'utf8');
        return;
      }
      const t = typeof val;
      if (t === 'string' || t === 'number' || t === 'boolean') {
        hasher.update(JSON.stringify(val), 'utf8');
        return;
      }
      if (Array.isArray(val)) {
        hasher.update('[', 'utf8');
        for (let i = 0; i < val.length; i++) {
          if (i > 0) hasher.update(',', 'utf8');
          const el = val[i];
          if (el === undefined || typeof el === 'function' || typeof el === 'symbol') {
            hasher.update('null', 'utf8');
          } else {
            streamValue(el);
          }
        }
        hasher.update(']', 'utf8');
        return;
      }
      if (t === 'object') {
        const obj = val as Record<string, unknown>;
        hasher.update('{', 'utf8');
        let first = true;
        for (const k of Object.keys(obj)) {
          const propVal = obj[k];
          if (propVal === undefined || typeof propVal === 'function' || typeof propVal === 'symbol') {
            continue;
          }
          if (!first) hasher.update(',', 'utf8');
          first = false;
          hasher.update(JSON.stringify(k), 'utf8');
          hasher.update(':', 'utf8');
          streamValue(propVal);
        }
        hasher.update('}', 'utf8');
        return;
      }
      hasher.update('null', 'utf8');
    };

    const streamObjectExcluding = (
      obj: Record<string, unknown>,
      overrideProp: (k: string, v: unknown) => { skip?: boolean; value?: unknown }
    ): void => {
      hasher.update('{', 'utf8');
      let first = true;
      for (const k of Object.keys(obj).sort()) {
        const rawV = obj[k];
        if (rawV === undefined || typeof rawV === 'function' || typeof rawV === 'symbol') continue;
        const decision = overrideProp(k, rawV);
        if (decision.skip) continue;
        if (!first) hasher.update(',', 'utf8');
        first = false;
        hasher.update(JSON.stringify(k), 'utf8');
        hasher.update(':', 'utf8');
        streamValue(decision.value !== undefined ? decision.value : rawV);
      }
      hasher.update('}', 'utf8');
    };

    const streamNormalizedSessionMap = (sessionsObj: Record<string, any>): void => {
      hasher.update('{', 'utf8');
      let first = true;
      for (const sk of Object.keys(sessionsObj).sort()) {
        const sv = sessionsObj[sk];
        if (!sv || typeof sv !== 'object') continue;
        if (!first) hasher.update(',', 'utf8');
        first = false;
        hasher.update(JSON.stringify(sk), 'utf8');
        hasher.update(':', 'utf8');
        streamObjectExcluding(sv as Record<string, unknown>, (k, v) =>
          k === 'updatedAt' ? { value: 0 } : { value: v }
        );
      }
      hasher.update('}', 'utf8');
    };

    hasher.update('{', 'utf8');
    let firstTop = true;
    for (const topKey of Object.keys(payload).sort()) {
      if (topKey === 'updatedAt') continue;
      const topVal = payload[topKey];
      if (topVal === undefined || typeof topVal === 'function' || typeof topVal === 'symbol') continue;
      if (!firstTop) hasher.update(',', 'utf8');
      firstTop = false;
      hasher.update(JSON.stringify(topKey), 'utf8');
      hasher.update(':', 'utf8');

      if (topKey === 'sessions' && topVal && typeof topVal === 'object' && !Array.isArray(topVal)) {
        streamNormalizedSessionMap(topVal as Record<string, any>);
      } else if (
        topKey === 'workerVaults' &&
        topVal &&
        typeof topVal === 'object' &&
        !Array.isArray(topVal)
      ) {
        hasher.update('{', 'utf8');
        let firstW = true;
        const wMap = topVal as Record<string, any>;
        for (const wk of Object.keys(wMap).sort()) {
          const wv = wMap[wk];
          if (!wv || typeof wv !== 'object') continue;
          if (!firstW) hasher.update(',', 'utf8');
          firstW = false;
          hasher.update(JSON.stringify(wk), 'utf8');
          hasher.update(':{', 'utf8');
          let firstWp = true;
          for (const wpk of Object.keys(wv).sort()) {
            const wpv = wv[wpk];
            if (wpv === undefined || typeof wpv === 'function' || typeof wpv === 'symbol') continue;
            if (!firstWp) hasher.update(',', 'utf8');
            firstWp = false;
            hasher.update(JSON.stringify(wpk), 'utf8');
            hasher.update(':', 'utf8');
            if (wpk === 'updatedAt') {
              hasher.update('0', 'utf8');
            } else if (wpk === 'sessions' && wpv && typeof wpv === 'object' && !Array.isArray(wpv)) {
              streamNormalizedSessionMap(wpv as Record<string, any>);
            } else {
              streamValue(wpv);
            }
          }
          hasher.update('}', 'utf8');
        }
        hasher.update('}', 'utf8');
      } else if (
        topKey === 'settingTimestamps' &&
        topVal &&
        typeof topVal === 'object' &&
        !Array.isArray(topVal)
      ) {
        streamObjectExcluding(topVal as Record<string, unknown>, (k, v) =>
          k === 'last_cluster_sync_at' || k === 'master_prompt_generated_at'
            ? { skip: true }
            : { value: v }
        );
      } else if (
        topKey === 'botSettings' &&
        topVal &&
        typeof topVal === 'object' &&
        !Array.isArray(topVal)
      ) {
        streamObjectExcluding(topVal as Record<string, unknown>, (k, v) => {
          if (k === 'last_cluster_sync_at') return { skip: true };
          if (k === 'bot_settings_timestamps_v1' && typeof v === 'string') {
            try {
              const tsObj = JSON.parse(v);
              if (tsObj && typeof tsObj === 'object' && !Array.isArray(tsObj)) {
                delete tsObj.last_cluster_sync_at;
                delete tsObj.master_prompt_generated_at;
                return { value: JSON.stringify(tsObj) };
              }
            } catch {}
          }
          return { value: v };
        });
      } else {
        streamValue(topVal);
      }
    }
    hasher.update('}', 'utf8');
    return hasher.digest('hex');
  }

  private async pushVaultToGitHubRepo(
    vaultToPush: MultiSessionVault,
    scope: string,
    options?: { writeLocalMirror?: boolean }
  ): Promise<{ ok: boolean; commitSha: string | null; error?: string }> {
    const cfg = getGitHubRepoConfig(process.env);
    if (!cfg) {
      return { ok: false, commitSha: null, error: 'GitHub Repo Vault is not configured' };
    }
    const fingerprint = this.computeNormalizedPayloadHash(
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
    if (this.isGithubQuotaPaused()) {
      if (options?.writeLocalMirror && hasMeaningfulVaultData(vaultToPush)) {
        this.writeLocalEncryptedVaultMirror(vaultToPush);
      }
      return {
        ok: false,
        commitSha: null,
        error:
          this.lastGithubMirrorError ||
          `GitHub Repo "${cfg.fullName}" exceeded its repository size quota (403).`,
      };
    }
    const paths = buildGitHubVaultFilePaths(cfg.basePath, scope);
    const repoSecret = resolveVaultEncryptionSecret(process.env, 'github-repo');
    const candidateSecrets = getCandidateVaultDecryptionSecrets(process.env, 'github-repo');
    const sessionCount = Object.keys(vaultToPush.sessions || {}).length;
    const rawJson = JSON.stringify(vaultToPush);
    const envelope = await encryptSerializedJsonAsync(
      rawJson,
      { updatedAt: vaultToPush.updatedAt || Date.now(), sessionCount },
      repoSecret
    );
    const serialized = JSON.stringify(envelope);
    if (options?.writeLocalMirror && hasMeaningfulVaultData(vaultToPush)) {
      this.writeLocalEncryptedVaultMirrorFromSerialized(serialized);
    }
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
      if (putRes.quotaExceeded) {
        this.githubQuotaExceededUntil = Date.now() + 6 * 60 * 60 * 1000;
      }
      return { ok: false, commitSha: null, error: this.lastGithubMirrorError };
    }

    const now = Date.now();
    this.lastGithubMirrorPushAt = now;
    this.lastGithubCommitSha = putRes.commitSha || this.lastGithubCommitSha;
    this.lastGithubMirrorError = null;
    this.githubQuotaExceededUntil = 0;
    this.lastGithubVaultContentHash = fingerprint;

    // Monotonic Last-Known-Good snapshot: write on first seed, richness growth, or every 6 hours
    // (skipping duplicate multi-MB uploads on routine session updates keeps peak 512MB RAM low).
    const richness = scoreVaultRichness(vaultToPush);
    const lkgStale = !this.lastKnownGoodPushedAt || now - this.lastKnownGoodPushedAt >= 6 * 60 * 60 * 1000;
    if (hasMeaningfulVaultData(vaultToPush) && (richness > this.lastKnownGoodRichness || (richness >= this.lastKnownGoodRichness && lkgStale))) {
      this.lastKnownGoodRichness = Math.max(this.lastKnownGoodRichness, richness);
      this.lastKnownGoodPushedAt = now;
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

    if (!primaryAttempt.rawFound && !lkgAttempt.rawFound && !process.env.GITHUB_BACKUP_PATH?.trim()) {
      const legacyPaths = buildGitHubVaultFilePaths('vault', scope);
      const legacyAttempt = await tryPath(legacyPaths.vaultPath).catch(() => ({
        vault: null as MultiSessionVault | null,
        usedSecret: undefined as string | undefined,
        rawFound: false,
        decryptFailed: false,
      }));
      if (legacyAttempt.vault) {
        this.lastKnownGoodRichness = Math.max(
          this.lastKnownGoodRichness,
          scoreVaultRichness(legacyAttempt.vault)
        );
        return legacyAttempt;
      }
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
    const fingerprint = this.computeNormalizedPayloadHash(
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
    if (this.isGithubQuotaPaused()) {
      return {
        ok: false,
        commitSha: null,
        error:
          this.lastGithubMirrorError ||
          `GitHub Repo "${cfg.fullName}" exceeded its repository size quota (403).`,
      };
    }
    const paths = buildGitHubVaultFilePaths(cfg.basePath, scope);
    const repoSecret = resolveVaultEncryptionSecret(process.env, 'github-repo');
    const candidateSecrets = getCandidateVaultDecryptionSecrets(process.env, 'github-repo');
    const rawJson = JSON.stringify(vault);
    const envelope = await encryptSerializedJsonAsync(
      rawJson,
      { updatedAt: vault.updatedAt || Date.now(), sessionCount: 0 },
      repoSecret
    );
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
          const merged = mergeRemoteSettingsVaultProtection(vault, remoteDec.vault, this.getLastPulledVaultSettingsBaseline(), {
            isWorkerNode: this.isWorkerNode(),
            explicitlyRemovedWorkerUrls: this.getExplicitlyRemovedWorkerUrls(),
          });
          return JSON.stringify(encryptSettingsVaultPayload(merged, repoSecret));
        },
      }
    );

    if (!putRes.ok) {
      this.lastGithubMirrorError = putRes.error || 'GitHub Repo settings write failed';
      if (putRes.quotaExceeded) {
        this.githubQuotaExceededUntil = Date.now() + 6 * 60 * 60 * 1000;
      }
      return { ok: false, commitSha: null, error: this.lastGithubMirrorError };
    }

    this.lastGithubMirrorPushAt = Date.now();
    this.lastGithubCommitSha = putRes.commitSha || this.lastGithubCommitSha;
    this.lastGithubMirrorError = null;
    this.githubQuotaExceededUntil = 0;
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
    let fileRes = await githubRepoGetFile(paths.settingsPath, process.env);
    if ((!fileRes.exists || !fileRes.content) && !process.env.GITHUB_BACKUP_PATH?.trim()) {
      const legacyPaths = buildGitHubVaultFilePaths('vault', scope);
      fileRes = await githubRepoGetFile(legacyPaths.settingsPath, process.env).catch(() => fileRes);
    }
    if (!fileRes.exists || !fileRes.content || !fileRes.content.trim() || fileRes.content.trim() === '{}') {
      return { vault: null, rawFound: false, decryptFailed: false };
    }
    const dec = decryptSettingsWithFallbackSecrets(fileRes.content, candidateSecrets);
    if (!dec) {
      return { vault: null, rawFound: true, decryptFailed: true };
    }
    return { vault: dec.vault, rawFound: true, decryptFailed: false };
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
    return {
      configured: provider !== 'none',
      provider,
      lastPushAt: this.lastPushAt,
      lastPullAt: this.lastPullAt,
      lastRestoredCount: this.lastRestoredCount,
      lastError: this.lastError,
      githubRepo: githubRepoCfg
        ? githubRepoCfg.owner
          ? `${githubRepoCfg.owner}/${githubRepoCfg.repo}`
          : githubRepoCfg.repo
        : null,
      githubBranch: githubRepoCfg ? githubRepoCfg.branch : null,
      githubBasePath: githubRepoCfg ? githubRepoCfg.basePath : null,
      lastGithubMirrorPushAt: this.lastGithubMirrorPushAt,
      lastGithubCommitSha: this.lastGithubCommitSha,
      lastGithubMirrorError: this.lastGithubMirrorError,
      githubQuotaExceeded: this.isGithubQuotaPaused(),
    };
  }

  public async pushVault(
    vault: MultiSessionVault,
    options?: { writeLocalMirror?: boolean }
  ): Promise<boolean> {
    const provider = this.getProvider();
    if (provider === 'none') return false;
    const scope = this.getVaultScopeName();

    const run = async (): Promise<boolean> => {
      try {
        const vaultToPush = compactMultiSessionVault(vault).vault;

        if (provider === 'github-repo') {
          const ghRes = await this.pushVaultToGitHubRepo(vaultToPush, scope, {
            writeLocalMirror: options?.writeLocalMirror,
          });
          if (!ghRes.ok) {
            throw new Error(ghRes.error || 'GitHub Private Repo vault push failed');
          }
        } else if (provider === 'custom-url') {
          const envelope = await encryptVaultPayloadAsync(vaultToPush, this.getSecret());
          const serialized = JSON.stringify(envelope);
          if (options?.writeLocalMirror && hasMeaningfulVaultData(vaultToPush)) {
            this.writeLocalEncryptedVaultMirrorFromSerialized(serialized);
          }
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

        if (vaultToPush.sessions && typeof vaultToPush.sessions === 'object') {
          const nextKnown: Record<string, VaultSessionEntry> = {};
          for (const [k, v] of Object.entries(vaultToPush.sessions)) {
            const clean = String(v?.phone || k).replace(/\D/g, '');
            if (!clean || this.explicitlyRemovedPhones.has(clean)) continue;
            nextKnown[clean] = v;
          }
          this.setLastKnownSessionsMap(nextKnown);
        }
        if (vaultToPush.workerVaults && typeof vaultToPush.workerVaults === 'object') {
          this.setLastKnownWorkerVaultsMap(vaultToPush.workerVaults);
        }
        this.setLastPulledVaultCompressed(vaultToPush);
        this.recordClusterTopology(vaultToPush);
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

  public async pullVault(): Promise<MultiSessionVault | null> {
    const provider = this.getProvider();
    if (provider === 'none') return null;
    const scope = this.getVaultScopeName();
    const primarySecret = this.getSecret();
    const candidateSecrets = getCandidateVaultDecryptionSecrets(process.env, provider);

    try {
      let decrypted: { vault: MultiSessionVault; usedSecret: string } | null = null;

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
        const rawEnvelope = await res.text();
        this.lastPullAt = Date.now();
        this.lastPullFailed = false;
        if (rawEnvelope && rawEnvelope.trim() && rawEnvelope.trim() !== '{}') {
          decrypted = decryptVaultWithFallbackSecrets(rawEnvelope, candidateSecrets);
          if (!decrypted) {
            this.lastPullFailed = true;
            this.lastError =
              'Remote Cloud Vault exists but could not be decrypted with current ADMIN_PASSWORD / SESSION_ENCRYPTION_KEY — write protection active.';
          }
        }
      }

      const rawVault = decrypted?.vault || null;
      if (rawVault) {
        // Immediately compact bloated Signal ratchet keys across all local & 9-worker vaults
        // so stale session/pre-key/sender-key files are never pinned in V8 heap on 512MB dynos!
        const compacted = compactMultiSessionVault(rawVault);
        const vault = compacted.vault;
        this.lastPulledVaultCompactedTrimmed = compacted.trimmedFiles;
        this.lastRestoredCount = Object.keys(vault.sessions || {}).length;
        this.lastError = null;
        if (vault.sessions && typeof vault.sessions === 'object') {
          const mergedKnown = this.getLastKnownSessions();
          for (const [k, v] of Object.entries(vault.sessions)) {
            const clean = String(v?.phone || k).replace(/\D/g, '');
            if (!clean || !v?.files?.['creds.json']) continue;
            if (this.explicitlyRemovedPhones.has(clean)) continue;
            mergedKnown[clean] = v;
          }
          this.setLastKnownSessionsMap(mergedKnown);
        }
        if (vault.workerVaults && typeof vault.workerVaults === 'object') {
          this.setLastKnownWorkerVaultsMap(vault.workerVaults);
        }
        this.setLastPulledVaultCompressed(vault);
        this.recordClusterTopology(vault);
        if (provider === 'github-repo' && decrypted && decrypted.usedSecret !== primarySecret) {
          this.scheduleLegacySecretReencrypt();
        }
        return vault;
      }
      return null;
    } catch (err: any) {
      this.lastPullFailed = true;
      this.lastError = err?.message || 'Cloud vault pull failed';
      console.warn(`[SessionCloudSync:pull:${provider}] ${this.lastError}`);
      return null;
    }
  }

  private scheduleLegacySecretReencrypt(): void {
    const t = setTimeout(() => {
      const latest = this.getLastPulledVault();
      if (latest) void this.pushVault(latest);
    }, 25_000);
    if (t.unref) t.unref();
  }

  /**
   * Pushes a dedicated encrypted SettingsVault snapshot independently from Signal session files
   * so settings (autovv, antilink, antisticker, autostatus, mode, prefix, etc.) and Bot Creators
   * save immediately without waiting on full session directory reads.
   */
  public async pushSettingsVault(vault: SettingsVault): Promise<boolean> {
    const provider = this.getProvider();
    if (provider === 'none') return false;
    if (provider === 'custom-url' && !process.env.SESSION_CLOUD_SETTINGS_URL?.trim()) {
      return false;
    }

    const scope = this.getVaultScopeName();

    const run = async (): Promise<boolean> => {
      try {
        if (provider === 'github-repo') {
          const ghRes = await this.pushSettingsVaultToGitHubRepo(vault, scope);
          if (!ghRes.ok) {
            throw new Error(ghRes.error || 'GitHub Private Repo settings push failed');
          }
          this.setLastPulledSettingsVaultCompressed(vault);
          return true;
        }

        const envelope = await encryptSettingsVaultAsync(vault, this.getSecret());
        const serialized = JSON.stringify(envelope);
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
        this.setLastPulledSettingsVaultCompressed(vault);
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
    const candidateSecrets = getCandidateVaultDecryptionSecrets(process.env, provider);

    try {
      if (provider === 'github-repo') {
        const ghRes = await this.pullSettingsVaultFromGitHubRepo(scope, candidateSecrets);
        if (ghRes.decryptFailed) {
          this.lastSettingsPullFailed = true;
          return null;
        }
        this.lastSettingsPullFailed = false;
        if (ghRes.vault) {
          this.setLastPulledSettingsVaultCompressed(ghRes.vault);
          this.recordClusterTopology(ghRes.vault);
        }
        return ghRes.vault || null;
      }

      const url = process.env.SESSION_CLOUD_SETTINGS_URL!.trim();
      const token = (process.env.SESSION_CLOUD_TOKEN || '').trim();
      const headers: Record<string, string> = { Accept: 'application/json' };
      if (token) headers.Authorization = `Bearer ${token}`;
      const res = await fetch(url, { headers, signal: AbortSignal.timeout(8000) });
      if (!res.ok) throw new Error(`Custom Cloud Settings GET failed (${res.status})`);
      const rawEnvelope = await res.text();
      this.lastSettingsPullFailed = false;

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
          this.setLastPulledSettingsVaultCompressed(decrypted.vault);
          this.recordClusterTopology(decrypted.vault);
        }
        return decrypted.vault || null;
      }

      return null;
    } catch (err: any) {
      this.lastSettingsPullFailed = true;
      console.warn(`[SessionCloudSync:pullSettings:${provider}] ${err?.message || err}`);
      return null;
    }
  }

  /**
   * Startup-resilient pull with bounded exponential backoff so transient Heroku cold-boot
   * network hiccups recover cleanly before settling bootstrap.
   */
  public async pullVaultWithRetry(maxAttempts = 3, baseDelayMs = 700): Promise<MultiSessionVault | null> {
    const attempts = Math.max(1, Math.min(5, Math.floor(maxAttempts)));
    let result: MultiSessionVault | null = null;
    for (let attempt = 1; attempt <= attempts; attempt++) {
      result = await this.pullVault();
      if (!this.lastPullFailed) return result;
      if (this.lastError && this.lastError.includes('could not be decrypted')) {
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
      if (attempt < attempts) {
        await new Promise((r) => setTimeout(r, Math.max(50, baseDelayMs * attempt)));
      }
    }
    return result;
  }
}

export const sessionCloudSync = new SessionCloudSyncService();
