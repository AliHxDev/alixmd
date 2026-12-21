import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import {
  githubRepoGetFileWithConfig,
  githubRepoPutFileWithConfig,
} from './githubRepoVault.ts';
import {
  isGitHubCommandsSyncActive,
  resolveGitHubCommandsConfig,
  toGitHubCommandsVaultConfig,
} from './githubCommandsSync.ts';

export const GITHUB_BOT_SETTINGS_PATH = 'config/bot-settings.json';
export const GITHUB_HEROKU_SERVERS_PATH = 'config/heroku-servers.json';

const MAX_SETTING_VALUE_BYTES = 64 * 1024;

const EXCLUDED_SETTING_KEYS = new Set([
  'github_commands_token',
  'github_commands_token_configured',
  'multi_tenant_platform_snapshot_v1',
  'menu_image_data_uri',
  'render_url',
  'primary_server_url',
  'is_cluster_worker',
  'cluster_worker_urls',
  'cluster_load_balancer_strategy',
  'cluster_route_node',
  'bot_settings_timestamps_v1',
  'purged_all_except_menu_pair_v2',
  'unified_10_categories_v1',
  'deleted_builtin_commands_v1',
  'deleted_custom_commands_v1',
  'deleted_categories_v1',
  'heroku_defaults_seeded_v1',
  'reset_foreign_channel_jid_v3',
]);

const SENSITIVE_KEY_RE =
  /(?:token|secret|password|passwd|api[_-]?key|apikey|service[_-]?role|database[_-]?url|supabase|private[_-]?key|encryption[_-]?key)/i;

export interface GitHubBotSettingsPayload {
  version: 1;
  updatedAt: number;
  botSettings: Record<string, string>;
  settingTimestamps: Record<string, number>;
}

export interface GitHubHerokuServersPayload {
  version: 1;
  updatedAt: number;
  workers: string[];
  strategy: 'least_loaded' | 'fill_local_first';
  explicitEmpty: boolean;
}

export interface GitHubConfigPullResult {
  configured: boolean;
  ok: boolean;
  settings: GitHubBotSettingsPayload | null;
  servers: GitHubHerokuServersPayload | null;
  error: string | null;
}

export interface GitHubConfigPushResult {
  configured: boolean;
  synced: boolean;
  skipped: boolean;
  path: string;
  commitSha: string | null;
  error: string | null;
}

function stableSortObject<T>(input: Record<string, T>): Record<string, T> {
  const out: Record<string, T> = {};
  for (const key of Object.keys(input).sort()) {
    out[key] = input[key];
  }
  return out;
}

function sha256Hex(raw: string): string {
  return crypto.createHash('sha256').update(raw, 'utf8').digest('hex');
}

function normalizeUrlList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    const trimmed = String(item || '').trim().replace(/\/+$/, '');
    if (!trimmed) continue;
    try {
      const u = new URL(/^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
      if (!u.hostname || !u.hostname.includes('.')) continue;
      const clean = `${u.protocol}//${u.host}`.replace(/\/+$/, '');
      const key = clean.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        out.push(clean);
      }
    } catch {
      continue;
    }
  }
  return out;
}

/**
 * Strips secrets, tokens, node-specific fields, and oversized blobs so `config/bot-settings.json`
 * stays ultra-lightweight (~2KB) and completely safe to commit in GitHub.
 */
export function buildPortableBotSettingsPayload(
  rawSettings: Record<string, string>,
  rawTimestamps: Record<string, number> = {},
  updatedAt = Date.now()
): GitHubBotSettingsPayload {
  const botSettings: Record<string, string> = {};
  const settingTimestamps: Record<string, number> = {};

  for (const [k, v] of Object.entries(rawSettings || {})) {
    if (!k || typeof v !== 'string') continue;
    if (EXCLUDED_SETTING_KEYS.has(k)) continue;
    if (SENSITIVE_KEY_RE.test(k)) continue;
    if (k.startsWith('session_prefs_') || k.startsWith('bot_mode_session_')) continue;
    if (Buffer.byteLength(v, 'utf8') > MAX_SETTING_VALUE_BYTES) continue;
    botSettings[k] = v;
    const ts = Number(rawTimestamps?.[k] || 0);
    if (Number.isFinite(ts) && ts > 0) {
      settingTimestamps[k] = ts;
    }
  }

  return {
    version: 1,
    updatedAt,
    botSettings: stableSortObject(botSettings),
    settingTimestamps: stableSortObject(settingTimestamps),
  };
}

let lastPushedSettingsHash: string | null = null;
let lastPushedServersHash: string | null = null;

export function clearGitHubConfigSyncCaches(): void {
  lastPushedSettingsHash = null;
  lastPushedServersHash = null;
}

export function isGitHubConfigSyncActive(
  settings: Record<string, string> = {},
  env: NodeJS.ProcessEnv = process.env
): boolean {
  return isGitHubCommandsSyncActive(settings, env);
}

/**
 * Loads committed `config/bot-settings.json` (and optional `config/heroku-servers.json`)
 * directly from local disk so saved settings restore instantaneously on every restart,
 * even if GitHub API is slow, unreachable, or env tokens aren't set.
 */
export function loadLocalBotConfigFromDisk(
  rootDir = process.cwd()
): { settings: GitHubBotSettingsPayload | null; servers: GitHubHerokuServersPayload | null } {
  let settings: GitHubBotSettingsPayload | null = null;
  let servers: GitHubHerokuServersPayload | null = null;

  try {
    const settingsPath = path.join(rootDir, GITHUB_BOT_SETTINGS_PATH);
    if (fs.existsSync(settingsPath)) {
      const json = JSON.parse(fs.readFileSync(settingsPath, 'utf8')) as Partial<GitHubBotSettingsPayload>;
      if (json && typeof json.botSettings === 'object' && json.botSettings !== null) {
        settings = buildPortableBotSettingsPayload(
          json.botSettings as Record<string, string>,
          (json.settingTimestamps || {}) as Record<string, number>,
          Number(json.updatedAt || Date.now())
        );
      }
    }
  } catch {}

  try {
    const serversPath = path.join(rootDir, GITHUB_HEROKU_SERVERS_PATH);
    if (fs.existsSync(serversPath)) {
      const json = JSON.parse(fs.readFileSync(serversPath, 'utf8')) as Partial<GitHubHerokuServersPayload>;
      if (json && Array.isArray(json.workers)) {
        const workers = normalizeUrlList(json.workers);
        const strategy: 'least_loaded' | 'fill_local_first' =
          json.strategy === 'fill_local_first' ? 'fill_local_first' : 'least_loaded';
        const explicitEmpty = Boolean(json.explicitEmpty && workers.length === 0);
        servers = {
          version: 1,
          updatedAt: Number(json.updatedAt || Date.now()),
          workers,
          strategy,
          explicitEmpty,
        };
      }
    }
  } catch {}

  return { settings, servers };
}

export async function pullBotConfigFromGitHub(
  settings: Record<string, string> = {},
  env: NodeJS.ProcessEnv = process.env,
  timeoutMs = 5_000
): Promise<GitHubConfigPullResult> {
  const cfg = resolveGitHubCommandsConfig(settings, env);
  const vaultCfg = toGitHubCommandsVaultConfig(cfg);
  if (!vaultCfg || !cfg.enabled) {
    return {
      configured: cfg.configured,
      ok: false,
      settings: null,
      servers: null,
      error: null,
    };
  }

  try {
    const [settingsFile, serversFile] = await Promise.all([
      githubRepoGetFileWithConfig(GITHUB_BOT_SETTINGS_PATH, vaultCfg, timeoutMs).catch(() => ({
        exists: false,
        content: null,
        sha: null,
      })),
      githubRepoGetFileWithConfig(GITHUB_HEROKU_SERVERS_PATH, vaultCfg, timeoutMs).catch(() => ({
        exists: false,
        content: null,
        sha: null,
      })),
    ]);

    let parsedSettings: GitHubBotSettingsPayload | null = null;
    if (settingsFile.exists && settingsFile.content) {
      try {
        const json = JSON.parse(settingsFile.content) as Partial<GitHubBotSettingsPayload>;
        if (json && typeof json.botSettings === 'object' && json.botSettings !== null) {
          const clean = buildPortableBotSettingsPayload(
            json.botSettings as Record<string, string>,
            (json.settingTimestamps || {}) as Record<string, number>,
            Number(json.updatedAt || Date.now())
          );
          parsedSettings = clean;
          lastPushedSettingsHash = sha256Hex(JSON.stringify(clean.botSettings));
        }
      } catch {}
    }

    let parsedServers: GitHubHerokuServersPayload | null = null;
    if (serversFile.exists && serversFile.content) {
      try {
        const json = JSON.parse(serversFile.content) as Partial<GitHubHerokuServersPayload>;
        if (json && Array.isArray(json.workers)) {
          const workers = normalizeUrlList(json.workers);
          const strategy: 'least_loaded' | 'fill_local_first' =
            json.strategy === 'fill_local_first' ? 'fill_local_first' : 'least_loaded';
          const explicitEmpty = Boolean(json.explicitEmpty && workers.length === 0);
          parsedServers = {
            version: 1,
            updatedAt: Number(json.updatedAt || Date.now()),
            workers,
            strategy,
            explicitEmpty,
          };
          lastPushedServersHash = sha256Hex(
            JSON.stringify({ workers, strategy, explicitEmpty })
          );
        }
      } catch {}
    }

    return {
      configured: true,
      ok: Boolean(parsedSettings || parsedServers || (!settingsFile.exists && !serversFile.exists)),
      settings: parsedSettings,
      servers: parsedServers,
      error: null,
    };
  } catch (err: any) {
    return {
      configured: true,
      ok: false,
      settings: null,
      servers: null,
      error: err?.message || 'Failed to pull config from GitHub',
    };
  }
}

export async function pushBotSettingsToGitHub(
  rawSettings: Record<string, string>,
  rawTimestamps: Record<string, number> = {},
  options?: {
    env?: NodeJS.ProcessEnv;
    timeoutMs?: number;
    force?: boolean;
  }
): Promise<GitHubConfigPushResult> {
  const env = options?.env || process.env;
  const cfg = resolveGitHubCommandsConfig(rawSettings, env);
  const vaultCfg = toGitHubCommandsVaultConfig(cfg);
  if (!vaultCfg || !cfg.enabled) {
    return {
      configured: cfg.configured,
      synced: false,
      skipped: true,
      path: GITHUB_BOT_SETTINGS_PATH,
      commitSha: null,
      error: null,
    };
  }

  const payload = buildPortableBotSettingsPayload(rawSettings, rawTimestamps, Date.now());
  const contentHash = sha256Hex(JSON.stringify(payload.botSettings));
  if (!options?.force && lastPushedSettingsHash === null) {
    const existingRemote = await githubRepoGetFileWithConfig(
      GITHUB_BOT_SETTINGS_PATH,
      vaultCfg,
      options?.timeoutMs ?? 6_000
    ).catch(() => null);
    if (existingRemote?.exists && existingRemote.content) {
      try {
        const json = JSON.parse(existingRemote.content) as Partial<GitHubBotSettingsPayload>;
        if (json && typeof json.botSettings === 'object' && json.botSettings !== null) {
          const cleanRemote = buildPortableBotSettingsPayload(
            json.botSettings as Record<string, string>,
            (json.settingTimestamps || {}) as Record<string, number>,
            Number(json.updatedAt || Date.now())
          );
          lastPushedSettingsHash = sha256Hex(JSON.stringify(cleanRemote.botSettings));
        }
      } catch {}
    }
  }
  if (!options?.force && lastPushedSettingsHash === contentHash) {
    return {
      configured: true,
      synced: true,
      skipped: true,
      path: GITHUB_BOT_SETTINGS_PATH,
      commitSha: null,
      error: null,
    };
  }

  const serialized = JSON.stringify(payload, null, 2) + '\n';
  const putRes = await githubRepoPutFileWithConfig(
    GITHUB_BOT_SETTINGS_PATH,
    serialized,
    'chore(config): save bot settings',
    vaultCfg,
    { timeoutMs: options?.timeoutMs ?? 8_000, maxRetries: 2 }
  );

  if (putRes.ok) {
    lastPushedSettingsHash = contentHash;
  }

  return {
    configured: true,
    synced: putRes.ok,
    skipped: false,
    path: GITHUB_BOT_SETTINGS_PATH,
    commitSha: putRes.commitSha,
    error: putRes.ok ? null : putRes.error || 'Failed to save bot settings to GitHub',
  };
}

export async function pushHerokuServersToGitHub(
  state: {
    workers: string[];
    strategy: 'least_loaded' | 'fill_local_first';
    explicitEmpty?: boolean;
    updatedAt?: number;
  },
  settings: Record<string, string> = {},
  options?: {
    env?: NodeJS.ProcessEnv;
    timeoutMs?: number;
    force?: boolean;
  }
): Promise<GitHubConfigPushResult> {
  const env = options?.env || process.env;
  const cfg = resolveGitHubCommandsConfig(settings, env);
  const vaultCfg = toGitHubCommandsVaultConfig(cfg);
  if (!vaultCfg || !cfg.enabled) {
    return {
      configured: cfg.configured,
      synced: false,
      skipped: true,
      path: GITHUB_HEROKU_SERVERS_PATH,
      commitSha: null,
      error: null,
    };
  }

  const workers = normalizeUrlList(state.workers);
  const strategy: 'least_loaded' | 'fill_local_first' =
    state.strategy === 'fill_local_first' ? 'fill_local_first' : 'least_loaded';
  const explicitEmpty = Boolean(state.explicitEmpty && workers.length === 0);
  const contentHash = sha256Hex(JSON.stringify({ workers, strategy, explicitEmpty }));

  if (!options?.force && lastPushedServersHash === null) {
    const existingRemote = await githubRepoGetFileWithConfig(
      GITHUB_HEROKU_SERVERS_PATH,
      vaultCfg,
      options?.timeoutMs ?? 6_000
    ).catch(() => null);
    if (existingRemote?.exists && existingRemote.content) {
      try {
        const json = JSON.parse(existingRemote.content) as Partial<GitHubHerokuServersPayload>;
        if (json && Array.isArray(json.workers)) {
          const remWorkers = normalizeUrlList(json.workers);
          const remStrategy: 'least_loaded' | 'fill_local_first' =
            json.strategy === 'fill_local_first' ? 'fill_local_first' : 'least_loaded';
          const remEmpty = Boolean(json.explicitEmpty && remWorkers.length === 0);
          lastPushedServersHash = sha256Hex(
            JSON.stringify({ workers: remWorkers, strategy: remStrategy, explicitEmpty: remEmpty })
          );
        }
      } catch {}
    }
  }

  if (!options?.force && lastPushedServersHash === contentHash) {
    return {
      configured: true,
      synced: true,
      skipped: true,
      path: GITHUB_HEROKU_SERVERS_PATH,
      commitSha: null,
      error: null,
    };
  }

  const payload: GitHubHerokuServersPayload = {
    version: 1,
    updatedAt: state.updatedAt || Date.now(),
    workers,
    strategy,
    explicitEmpty,
  };
  const serialized = JSON.stringify(payload, null, 2) + '\n';
  const putRes = await githubRepoPutFileWithConfig(
    GITHUB_HEROKU_SERVERS_PATH,
    serialized,
    `chore(config): update heroku worker servers (${workers.length})`,
    vaultCfg,
    { timeoutMs: options?.timeoutMs ?? 8_000, maxRetries: 2 }
  );

  if (putRes.ok) {
    lastPushedServersHash = contentHash;
  }

  return {
    configured: true,
    synced: putRes.ok,
    skipped: false,
    path: GITHUB_HEROKU_SERVERS_PATH,
    commitSha: putRes.commitSha,
    error: putRes.ok ? null : putRes.error || 'Failed to save Heroku servers to GitHub',
  };
}
