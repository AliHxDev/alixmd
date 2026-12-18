import fs from 'fs';
import path from 'path';
import vm from 'vm';
import { validateCommandCode } from './commandRunner.ts';
import {
  computeGitBlobSha1,
  DEFAULT_GITHUB_BACKUP_BRANCH,
  githubRepoDeleteFileWithConfig,
  githubRepoGetBlobTextWithConfig,
  githubRepoGetFileWithConfig,
  githubRepoListTreeWithConfig,
  githubRepoPutFileWithConfig,
  parseGitHubRepoSpec,
  resolveGitHubRepoToken,
  sanitizeGitHubBranch,
  type GitHubRepoVaultConfig,
  type GitHubTreeEntry,
} from './githubRepoVault.ts';

export type GitHubCommandsSource =
  | 'env_commands'
  | 'admin_settings'
  | 'env_repo'
  | 'env_backup_repo'
  | 'none';

export interface GitHubCommandsConfig {
  configured: boolean;
  enabled: boolean;
  repoInput: string;
  owner: string;
  repo: string;
  fullName: string;
  needsOwnerLookup: boolean;
  branch: string;
  explicitBranch: boolean;
  token: string;
  tokenSource: 'env_commands' | 'admin_settings' | 'env_github' | 'none';
  source: GitHubCommandsSource;
  sameAsVaultRepo: boolean;
}

export interface CommandSyncInput {
  id?: number;
  name: string;
  description?: string | null;
  category?: string | null;
  response?: string | null;
  aliases?: string | null;
  enabled?: number | boolean | null;
  source_code?: string | null;
  file_name?: string | null;
  is_js?: number | boolean | null;
}

export interface GitHubCommandSyncResult {
  configured: boolean;
  enabled: boolean;
  synced: boolean;
  action: 'create' | 'update' | 'delete' | 'skip';
  relPath: string;
  previousRelPath?: string | null;
  previousDeleted?: boolean;
  localSaved: boolean;
  localDeleted?: boolean;
  repo: string | null;
  branch: string;
  commitSha: string | null;
  fileSha?: string | null;
  htmlUrl: string | null;
  skippedReason?: string | null;
  error: string | null;
}

export interface GitHubCommandsBulkSyncResult {
  configured: boolean;
  repo: string | null;
  branch: string;
  total: number;
  syncedCount: number;
  failedCount: number;
  skippedCount: number;
  results: Array<{
    name: string;
    relPath: string;
    synced: boolean;
    commitSha: string | null;
    error: string | null;
  }>;
}

const CATEGORY_FOLDER_ALIASES: Record<string, string> = {
  ai: 'ai',
  'ai & chat': 'ai',
  'ai chat': 'ai',
  'artificial intelligence': 'ai',
  admin: 'admin',
  anime: 'anime',
  audio: 'audio',
  channel: 'channel',
  convert: 'convert',
  converter: 'convert',
  dev: 'dev',
  developer: 'dev',
  download: 'download',
  downloader: 'download',
  downloads: 'download',
  encode: 'encode',
  finance: 'finance',
  fun: 'fun',
  game: 'games',
  games: 'games',
  general: 'general',
  group: 'group',
  groups: 'group',
  health: 'health',
  imagefx: 'imagefx',
  islamic: 'islamic',
  math: 'math',
  media: 'media',
  owner: 'owner',
  quote: 'quotes',
  quotes: 'quotes',
  random: 'random',
  schedule: 'schedule',
  textmaker: 'textmaker',
  texttools: 'texttools',
  timetools: 'timetools',
  util: 'utility',
  utils: 'utility',
  utility: 'utility',
  utilities: 'utility',
  videofx: 'videofx',
};

function stripWrappingQuotes(raw: string | undefined | null): string {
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

export function isAutoSeededCatalogStub(cmd: Pick<CommandSyncInput, 'is_js' | 'response' | 'source_code'>): boolean {
  const isJs = cmd.is_js === 1 || cmd.is_js === true;
  if (isJs && String(cmd.source_code || '').trim()) return false;
  return /^╭━━〔 .*? 〕━━┈⊷/.test(String(cmd.response || '').trim());
}

export function isCustomSaveableCommand(cmd: CommandSyncInput): boolean {
  if (!cmd || !cmd.name) return false;
  const isJs = cmd.is_js === 1 || cmd.is_js === true;
  if (isJs && String(cmd.source_code || '').trim()) return true;
  if (isAutoSeededCatalogStub(cmd)) return false;
  return String(cmd.response || '').trim().length > 0;
}

export function sanitizeCommandFolderCategory(rawCategory?: string | null): string {
  const trimmed = String(rawCategory || '')
    .trim()
    .toLowerCase();
  if (!trimmed) return 'general';
  if (CATEGORY_FOLDER_ALIASES[trimmed]) {
    return CATEGORY_FOLDER_ALIASES[trimmed];
  }
  const normalized = trimmed
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[-_.]+|[-_.]+$/g, '')
    .slice(0, 40);
  if (!normalized || normalized === '.' || normalized === '..') {
    return 'general';
  }
  return normalized;
}

export function sanitizeCommandNameSlug(rawName?: string | null): string {
  const cleaned = String(rawName || '')
    .trim()
    .toLowerCase()
    .replace(/^\./, '')
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[-_]+|[-_]+$/g, '')
    .slice(0, 64);
  return cleaned || 'command';
}

export function sanitizeCommandFileName(
  rawFileName?: string | null,
  fallbackCmdName?: string | null
): string {
  const raw = String(rawFileName || '')
    .replace(/\\/g, '/')
    .trim();
  const baseRaw = raw ? path.posix.basename(raw) : '';
  let clean = baseRaw
    .toLowerCase()
    .replace(/\.{2,}/g, '')
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^[-_.]+/, '')
    .replace(/-+/g, '-');

  if (clean && !clean.endsWith('.js')) {
    clean = clean.replace(/\.[a-z0-9]+$/i, '') + '.js';
  }

  if (!clean || clean === '.js' || clean.length < 4) {
    clean = `${sanitizeCommandNameSlug(fallbackCmdName)}.js`;
  }

  if (clean.length > 80) {
    const stem = clean.replace(/\.js$/, '').slice(0, 77);
    clean = `${stem}.js`;
  }
  return clean;
}

export function buildGitHubCommandRelPath(cmd: {
  name: string;
  category?: string | null;
  file_name?: string | null;
}): string {
  const folder = sanitizeCommandFolderCategory(cmd.category);
  const fileName = sanitizeCommandFileName(cmd.file_name, cmd.name);
  return `commands/${folder}/${fileName}`;
}

export function buildCommandJsFileContent(cmd: CommandSyncInput): string {
  const isJs = cmd.is_js === 1 || cmd.is_js === true;
  const rawSource = String(cmd.source_code || '').replace(/\r\n/g, '\n').trim();
  if (isJs && rawSource) {
    return rawSource.endsWith('\n') ? rawSource : `${rawSource}\n`;
  }

  const cleanName = sanitizeCommandNameSlug(cmd.name);
  const category = sanitizeCommandFolderCategory(cmd.category);
  const description = String(cmd.description || `Custom ${cleanName} command`).trim() || `Custom ${cleanName} command`;
  const aliases = String(cmd.aliases || '')
    .split(',')
    .map((a) => a.trim().toLowerCase().replace(/^\./, ''))
    .filter((a) => a && a !== cleanName);
  const responseTemplate = String(cmd.response || `Command .${cleanName} executed.`);

  return `/**
 * .${cleanName} Command - ${description.replace(/\*\//g, '* /')}
 */

module.exports = {
  name: ${JSON.stringify(cleanName)},
  aliases: ${JSON.stringify(aliases)},
  category: ${JSON.stringify(category)},
  description: ${JSON.stringify(description)},
  usage: ${JSON.stringify(`.${cleanName}`)},

  async execute(sock, msg, args, extra) {
    const template = ${JSON.stringify(responseTemplate)};
    const senderName =
      (extra && extra.pushName) ||
      (msg && msg.pushName) ||
      'User';
    const senderPhone = String(
      (extra && extra.sender) ||
      (msg && msg.key && (msg.key.participant || msg.key.remoteJid)) ||
      ''
    )
      .split('@')[0]
      .split(':')[0];

    const rendered = template
      .replace(/\\{sender\\}/gi, senderName)
      .replace(/\\{user\\}/gi, senderName)
      .replace(/\\{number\\}/gi, senderPhone || senderName)
      .replace(/\\{botName\\}/gi, (extra && extra.botName) || 'ALI-MD BOT')
      .replace(/\\{prefix\\}/gi, (extra && extra.prefix) || '.')
      .replace(/\\{ownerName\\}/gi, (extra && extra.ownerName) || 'Owner')
      .replace(/\\{args\\}/gi, Array.isArray(args) ? args.join(' ') : '');

    if (extra && typeof extra.reply === 'function') {
      return await extra.reply(rendered);
    }

    const jid = (extra && extra.from) || (msg && msg.key && msg.key.remoteJid);
    if (sock && typeof sock.sendMessage === 'function' && jid) {
      return await sock.sendMessage(jid, { text: rendered }, { quoted: msg });
    }
  },
};
`;
}

export function resolveGitHubCommandsConfig(
  settings: Record<string, string> = {},
  env: NodeJS.ProcessEnv = process.env
): GitHubCommandsConfig {
  const enabled = settings.github_commands_enabled !== 'false' &&
    stripWrappingQuotes(env.GITHUB_COMMANDS_ENABLED).toLowerCase() !== 'false';

  const envCmdToken = stripWrappingQuotes(
    env.GITHUB_COMMANDS_TOKEN || env.GITHUB_CODE_TOKEN || ''
  ).replace(/^Bearer\s+/i, '');
  const settingsToken = stripWrappingQuotes(settings.github_commands_token || '').replace(
    /^Bearer\s+/i,
    ''
  );
  const envSharedToken = resolveGitHubRepoToken(env);

  let token = '';
  let tokenSource: GitHubCommandsConfig['tokenSource'] = 'none';
  if (envCmdToken) {
    token = envCmdToken;
    tokenSource = 'env_commands';
  } else if (settingsToken) {
    token = settingsToken;
    tokenSource = 'admin_settings';
  } else if (envSharedToken) {
    token = envSharedToken;
    tokenSource = 'env_github';
  }

  const envCmdRepo = stripWrappingQuotes(env.GITHUB_COMMANDS_REPO || env.GITHUB_CODE_REPO || '');
  const settingsRepo = stripWrappingQuotes(settings.github_commands_repo || '');
  const envMainRepo = stripWrappingQuotes(env.GITHUB_REPO || env.GITHUB_REPO_URL || '');
  const envBackupRepo = stripWrappingQuotes(
    env.GITHUB_BACKUP_REPO ||
      env.GITHUB_VAULT_REPO ||
      env.BACKUP_GITHUB_REPO ||
      env.SESSION_GITHUB_REPO ||
      env.VAULT_GITHUB_REPO ||
      ''
  );

  let repoInput = '';
  let source: GitHubCommandsSource = 'none';
  if (envCmdRepo && parseGitHubRepoSpec(envCmdRepo)) {
    repoInput = envCmdRepo;
    source = 'env_commands';
  } else if (settingsRepo && parseGitHubRepoSpec(settingsRepo)) {
    repoInput = settingsRepo;
    source = 'admin_settings';
  } else if (envMainRepo && parseGitHubRepoSpec(envMainRepo)) {
    repoInput = envMainRepo;
    source = 'env_repo';
  } else if (envBackupRepo && parseGitHubRepoSpec(envBackupRepo)) {
    repoInput = envBackupRepo;
    source = 'env_backup_repo';
  }

  const parsed = parseGitHubRepoSpec(repoInput);
  const rawExplicitBranch = stripWrappingQuotes(
    env.GITHUB_COMMANDS_BRANCH ||
      env.GITHUB_CODE_BRANCH ||
      settings.github_commands_branch ||
      env.GITHUB_BRANCH ||
      env.GITHUB_BACKUP_BRANCH ||
      ''
  );
  const explicitBranch = rawExplicitBranch.length > 0;
  const branch = sanitizeGitHubBranch(rawExplicitBranch);

  const backupParsed = parseGitHubRepoSpec(envBackupRepo);
  const sameAsVaultRepo = Boolean(
    parsed &&
      backupParsed &&
      parsed.repo.toLowerCase() === backupParsed.repo.toLowerCase() &&
      (!parsed.owner ||
        !backupParsed.owner ||
        parsed.owner.toLowerCase() === backupParsed.owner.toLowerCase())
  );

  if (!parsed || !token) {
    return {
      configured: false,
      enabled,
      repoInput,
      owner: parsed?.owner || '',
      repo: parsed?.repo || '',
      fullName: parsed ? (parsed.owner ? `${parsed.owner}/${parsed.repo}` : parsed.repo) : '',
      needsOwnerLookup: parsed?.needsOwnerLookup ?? false,
      branch,
      explicitBranch,
      token,
      tokenSource,
      source,
      sameAsVaultRepo,
    };
  }

  return {
    configured: true,
    enabled,
    repoInput,
    owner: parsed.owner,
    repo: parsed.repo,
    fullName: parsed.owner ? `${parsed.owner}/${parsed.repo}` : parsed.repo,
    needsOwnerLookup: parsed.needsOwnerLookup,
    branch,
    explicitBranch,
    token,
    tokenSource,
    source,
    sameAsVaultRepo,
  };
}

export function toGitHubCommandsVaultConfig(cfg: GitHubCommandsConfig): GitHubRepoVaultConfig | null {
  if (!cfg.configured || !cfg.token || !cfg.repo) return null;
  return {
    token: cfg.token,
    owner: cfg.owner,
    repo: cfg.repo,
    fullName: cfg.fullName,
    needsOwnerLookup: cfg.needsOwnerLookup,
    branch: cfg.branch,
    explicitBranch: cfg.explicitBranch,
    basePath: 'commands',
    autoCreateRepo: false,
  };
}

export function maskGitHubToken(rawToken?: string | null): string {
  const clean = stripWrappingQuotes(rawToken || '');
  if (!clean) return '';
  if (clean.length <= 8) return '••••••••';
  return `${clean.slice(0, 4)}••••${clean.slice(-4)}`;
}

export function writeLocalCommandFile(
  relPath: string,
  content: string,
  rootDir: string = process.cwd()
): boolean {
  try {
    const commandsBase = path.resolve(rootDir, 'commands');
    const targetPath = path.resolve(rootDir, relPath);
    if (!targetPath.startsWith(commandsBase + path.sep)) {
      return false;
    }
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    fs.writeFileSync(targetPath, content, 'utf8');
    return true;
  } catch {
    return false;
  }
}

export function deleteLocalCommandFile(
  relPath: string,
  rootDir: string = process.cwd()
): boolean {
  try {
    const commandsBase = path.resolve(rootDir, 'commands');
    const targetPath = path.resolve(rootDir, relPath);
    if (!targetPath.startsWith(commandsBase + path.sep)) {
      return false;
    }
    if (fs.existsSync(targetPath)) {
      fs.unlinkSync(targetPath);
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function verifyGeneratedCommandModuleSyntax(code: string): { valid: boolean; error?: string } {
  try {
    new vm.Script(code, { filename: 'command.js' });
    return { valid: true };
  } catch (err: any) {
    return { valid: false, error: err?.message || 'Syntax error in generated command module' };
  }
}

export async function syncCommandToGitHubAndDisk(
  cmd: CommandSyncInput,
  options?: {
    action?: 'create' | 'update';
    previousCmd?: CommandSyncInput | null;
    settings?: Record<string, string>;
    env?: NodeJS.ProcessEnv;
    rootDir?: string;
    writeLocalDisk?: boolean;
    timeoutMs?: number;
  }
): Promise<GitHubCommandSyncResult> {
  const action = options?.action || 'create';
  const relPath = buildGitHubCommandRelPath(cmd);
  const previousRelPath = options?.previousCmd
    ? buildGitHubCommandRelPath(options.previousCmd)
    : null;
  const cfg = resolveGitHubCommandsConfig(options?.settings || {}, options?.env || process.env);

  if (!isCustomSaveableCommand(cmd)) {
    return {
      configured: cfg.configured,
      enabled: cfg.enabled,
      synced: false,
      action: 'skip',
      relPath,
      previousRelPath,
      localSaved: false,
      repo: cfg.configured ? cfg.fullName : null,
      branch: cfg.branch,
      commitSha: null,
      htmlUrl: null,
      skippedReason: 'Built-in catalog placeholder command skipped',
      error: null,
    };
  }

  const content = buildCommandJsFileContent(cmd);
  const syntaxCheck = verifyGeneratedCommandModuleSyntax(content);
  if (!syntaxCheck.valid) {
    return {
      configured: cfg.configured,
      enabled: cfg.enabled,
      synced: false,
      action,
      relPath,
      previousRelPath,
      localSaved: false,
      repo: cfg.configured ? cfg.fullName : null,
      branch: cfg.branch,
      commitSha: null,
      htmlUrl: null,
      error: syntaxCheck.error || 'Generated JS module failed syntax check',
    };
  }

  const rootDir = options?.rootDir || process.cwd();
  const shouldWriteDisk = options?.writeLocalDisk !== false;
  let localSaved = false;
  if (shouldWriteDisk) {
    localSaved = writeLocalCommandFile(relPath, content, rootDir);
    if (previousRelPath && previousRelPath !== relPath) {
      deleteLocalCommandFile(previousRelPath, rootDir);
    }
  }

  if (!cfg.enabled) {
    return {
      configured: cfg.configured,
      enabled: false,
      synced: false,
      action: 'skip',
      relPath,
      previousRelPath,
      localSaved,
      repo: cfg.configured ? cfg.fullName : null,
      branch: cfg.branch,
      commitSha: null,
      htmlUrl: null,
      skippedReason: 'GitHub commands auto-save is paused in settings',
      error: null,
    };
  }

  const vaultCfg = toGitHubCommandsVaultConfig(cfg);
  if (!vaultCfg) {
    return {
      configured: false,
      enabled: true,
      synced: false,
      action,
      relPath,
      previousRelPath,
      localSaved,
      repo: null,
      branch: cfg.branch,
      commitSha: null,
      htmlUrl: null,
      skippedReason: 'Set GitHub repo & token (GITHUB_COMMANDS_REPO / Admin UI) to commit directly to GitHub commands/',
      error: null,
    };
  }

  const cleanName = sanitizeCommandNameSlug(cmd.name);
  const commitMessage =
    action === 'update'
      ? `chore(commands): update .${cleanName} in ${relPath}`
      : `feat(commands): add .${cleanName} to ${relPath}`;

  const putRes = await githubRepoPutFileWithConfig(relPath, content, commitMessage, vaultCfg, {
    timeoutMs: options?.timeoutMs ?? 15_000,
    maxRetries: 3,
  });

  let previousDeleted = false;
  if (putRes.ok && previousRelPath && previousRelPath !== relPath) {
    const delOldRes = await githubRepoDeleteFileWithConfig(
      previousRelPath,
      `chore(commands): move .${cleanName} from ${previousRelPath} to ${relPath}`,
      vaultCfg,
      { timeoutMs: options?.timeoutMs ?? 12_000, maxRetries: 2 }
    ).catch(() => ({ ok: false, deleted: false }));
    previousDeleted = Boolean(delOldRes.deleted);
  }

  const resolvedRepo = putRes.repo || cfg.fullName;
  const resolvedBranch = putRes.branch || cfg.branch;
  const htmlUrl =
    putRes.ok && resolvedRepo
      ? `https://github.com/${resolvedRepo}/blob/${encodeURIComponent(resolvedBranch)}/${relPath}`
      : null;

  return {
    configured: true,
    enabled: true,
    synced: putRes.ok,
    action,
    relPath,
    previousRelPath,
    previousDeleted,
    localSaved,
    repo: resolvedRepo,
    branch: resolvedBranch,
    commitSha: putRes.commitSha,
    fileSha: putRes.sha,
    htmlUrl,
    skippedReason: null,
    error: putRes.ok ? null : putRes.error || 'Failed to push command to GitHub commands/ folder',
  };
}

export async function deleteCommandFromGitHubAndDisk(
  cmd: CommandSyncInput,
  options?: {
    settings?: Record<string, string>;
    env?: NodeJS.ProcessEnv;
    rootDir?: string;
    writeLocalDisk?: boolean;
    timeoutMs?: number;
  }
): Promise<GitHubCommandSyncResult> {
  const relPath = buildGitHubCommandRelPath(cmd);
  const cfg = resolveGitHubCommandsConfig(options?.settings || {}, options?.env || process.env);
  const rootDir = options?.rootDir || process.cwd();
  const shouldWriteDisk = options?.writeLocalDisk !== false;

  const localDeleted = shouldWriteDisk ? deleteLocalCommandFile(relPath, rootDir) : false;

  if (!cfg.enabled) {
    return {
      configured: cfg.configured,
      enabled: false,
      synced: false,
      action: 'skip',
      relPath,
      localSaved: false,
      localDeleted,
      repo: cfg.configured ? cfg.fullName : null,
      branch: cfg.branch,
      commitSha: null,
      htmlUrl: null,
      skippedReason: 'GitHub commands auto-save is paused in settings',
      error: null,
    };
  }

  const vaultCfg = toGitHubCommandsVaultConfig(cfg);
  if (!vaultCfg) {
    return {
      configured: false,
      enabled: true,
      synced: false,
      action: 'delete',
      relPath,
      localSaved: false,
      localDeleted,
      repo: null,
      branch: cfg.branch,
      commitSha: null,
      htmlUrl: null,
      skippedReason: 'GitHub repo & token not configured',
      error: null,
    };
  }

  const cleanName = sanitizeCommandNameSlug(cmd.name);
  const delRes = await githubRepoDeleteFileWithConfig(
    relPath,
    `chore(commands): remove .${cleanName} (${relPath})`,
    vaultCfg,
    { timeoutMs: options?.timeoutMs ?? 15_000, maxRetries: 2 }
  );

  return {
    configured: true,
    enabled: true,
    synced: delRes.ok,
    action: 'delete',
    relPath,
    localSaved: false,
    localDeleted,
    repo: delRes.repo || cfg.fullName,
    branch: delRes.branch || cfg.branch,
    commitSha: delRes.commitSha,
    htmlUrl: null,
    skippedReason: delRes.ok && !delRes.deleted ? 'File was not present in GitHub commands/ folder' : null,
    error: delRes.ok ? null : delRes.error || 'Failed to delete command from GitHub',
  };
}

export async function syncAllCustomCommandsToGitHub(
  commands: CommandSyncInput[],
  options?: {
    settings?: Record<string, string>;
    env?: NodeJS.ProcessEnv;
    rootDir?: string;
    writeLocalDisk?: boolean;
    timeoutMs?: number;
  }
): Promise<GitHubCommandsBulkSyncResult> {
  const cfg = resolveGitHubCommandsConfig(options?.settings || {}, options?.env || process.env);
  const saveable = (Array.isArray(commands) ? commands : []).filter((c) => isCustomSaveableCommand(c));
  const vaultCfg = toGitHubCommandsVaultConfig(cfg);

  if (!vaultCfg || !cfg.enabled) {
    return {
      configured: cfg.configured,
      repo: cfg.configured ? cfg.fullName : null,
      branch: cfg.branch,
      total: saveable.length,
      syncedCount: 0,
      failedCount: 0,
      skippedCount: saveable.length,
      results: [],
    };
  }

  let syncedCount = 0;
  let failedCount = 0;
  let skippedCount = 0;
  const results: GitHubCommandsBulkSyncResult['results'] = [];

  for (const cmd of saveable) {
    const relPath = buildGitHubCommandRelPath(cmd);
    const content = buildCommandJsFileContent(cmd);
    try {
      // Skip unnecessary commits if exact same content already exists in GitHub commands/
      const existing = await githubRepoGetFileWithConfig(relPath, vaultCfg, options?.timeoutMs ?? 10_000).catch(
        () => ({ exists: false, content: null, sha: null })
      );
      if (existing.exists && existing.content === content) {
        if (options?.writeLocalDisk !== false) {
          writeLocalCommandFile(relPath, content, options?.rootDir || process.cwd());
        }
        skippedCount++;
        results.push({
          name: cmd.name,
          relPath,
          synced: true,
          commitSha: null,
          error: null,
        });
        continue;
      }

      const res = await syncCommandToGitHubAndDisk(cmd, {
        action: existing.exists ? 'update' : 'create',
        settings: options?.settings,
        env: options?.env,
        rootDir: options?.rootDir,
        writeLocalDisk: options?.writeLocalDisk,
        timeoutMs: options?.timeoutMs,
      });

      if (res.synced) {
        syncedCount++;
      } else {
        failedCount++;
      }
      results.push({
        name: cmd.name,
        relPath,
        synced: res.synced,
        commitSha: res.commitSha,
        error: res.error,
      });
    } catch (err: any) {
      failedCount++;
      results.push({
        name: cmd.name,
        relPath,
        synced: false,
        commitSha: null,
        error: err?.message || 'Unexpected error syncing command',
      });
    }
  }

  return {
    configured: true,
    repo: cfg.fullName,
    branch: cfg.branch,
    total: saveable.length,
    syncedCount,
    failedCount,
    skippedCount,
    results,
  };
}

export async function probeGitHubCommandsRepo(
  settings: Record<string, string> = {},
  env: NodeJS.ProcessEnv = process.env,
  timeoutMs = 10_000
): Promise<{
  configured: boolean;
  connected: boolean;
  repo: string | null;
  branch: string;
  hasCommandsDir: boolean;
  error: string | null;
}> {
  const cfg = resolveGitHubCommandsConfig(settings, env);
  const vaultCfg = toGitHubCommandsVaultConfig(cfg);
  if (!vaultCfg) {
    return {
      configured: false,
      connected: false,
      repo: null,
      branch: cfg.branch,
      hasCommandsDir: false,
      error: 'GitHub repository or token is not configured yet.',
    };
  }

  try {
    const check = await githubRepoGetFileWithConfig('commands', vaultCfg, timeoutMs);
    return {
      configured: true,
      connected: true,
      repo: cfg.fullName,
      branch: cfg.branch,
      hasCommandsDir: check.exists,
      error: null,
    };
  } catch (err: any) {
    return {
      configured: true,
      connected: false,
      repo: cfg.fullName,
      branch: cfg.branch,
      hasCommandsDir: false,
      error: err?.message || 'Failed to verify GitHub commands repository',
    };
  }
}

export interface PulledCustomCommandSnapshotEntry {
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

export interface GitHubPullCandidate {
  entry: GitHubTreeEntry;
  relPath: string;
  source: 'remote' | 'disk';
  isBuiltIn: boolean;
}

export interface GitHubCommandsPullResult {
  configured: boolean;
  enabled: boolean;
  synced: boolean;
  repo: string | null;
  branch: string;
  inspectedCount: number;
  pulledCommands: PulledCustomCommandSnapshotEntry[];
  writtenDiskCount: number;
  skippedCount: number;
  errors: Array<{ path: string; error: string }>;
  error: string | null;
}

const DISPLAY_CATEGORY_MAP: Record<string, string> = {
  ai: 'AI',
  admin: 'Admin',
  anime: 'Anime',
  audio: 'Audio',
  channel: 'Channel',
  convert: 'Convert',
  dev: 'Dev',
  download: 'Download',
  encode: 'Encode',
  finance: 'Finance',
  fun: 'Fun',
  games: 'Games',
  general: 'General',
  group: 'Group',
  health: 'Health',
  imagefx: 'ImageFX',
  islamic: 'Islamic',
  math: 'Math',
  media: 'Media',
  owner: 'Owner',
  quotes: 'Quotes',
  random: 'Random',
  schedule: 'Schedule',
  textmaker: 'Textmaker',
  texttools: 'TextTools',
  timetools: 'TimeTools',
  utility: 'Utility',
  videofx: 'VideoFX',
};

export function normalizeDisplayCommandCategory(rawCategory?: string | null, folderSlug?: string | null): string {
  const raw = String(rawCategory || '').trim();
  const folder = String(folderSlug || '').trim().toLowerCase();
  if (raw) {
    const mapped = DISPLAY_CATEGORY_MAP[raw.toLowerCase()];
    if (mapped) return mapped;
    return raw;
  }
  if (folder) {
    return DISPLAY_CATEGORY_MAP[folder] || folder.charAt(0).toUpperCase() + folder.slice(1);
  }
  return 'General';
}

export function loadBuiltInCommandFilePathsLowerSet(rootDir: string = process.cwd()): Set<string> {
  const out = new Set<string>();
  try {
    const indexPath = path.join(rootDir, 'src', 'bot-runtime', 'commandIndex.json');
    if (!fs.existsSync(indexPath)) return out;
    const raw = JSON.parse(fs.readFileSync(indexPath, 'utf8')) as { files?: unknown[] };
    if (Array.isArray(raw?.files)) {
      for (const f of raw.files) {
        if (typeof f === 'string' && f.trim()) {
          out.add(f.trim().replace(/\\/g, '/').toLowerCase());
        }
      }
    }
  } catch {}
  return out;
}

export function selectGitHubCommandPullCandidates(options: {
  treeFiles: GitHubTreeEntry[];
  builtInPathsLower: Set<string>;
  getLocalBlobSha: (relPath: string) => string | null;
  existingCommands?: CommandSyncInput[];
  maxRemoteFetches?: number;
}): GitHubPullCandidate[] {
  const existingDb = Array.isArray(options.existingCommands) ? options.existingCommands : [];
  const dbSaveableRelPaths = new Set<string>();
  const dbSaveableNames = new Set<string>();
  for (const cmd of existingDb) {
    if (!cmd || !isCustomSaveableCommand(cmd)) continue;
    dbSaveableRelPaths.add(buildGitHubCommandRelPath(cmd).toLowerCase());
    dbSaveableNames.add(sanitizeCommandNameSlug(cmd.name));
  }

  const maxRemote = Math.max(1, options.maxRemoteFetches ?? 60);
  let remoteCount = 0;
  const candidates: GitHubPullCandidate[] = [];

  for (const entry of options.treeFiles || []) {
    const relPath = String(entry?.path || '').replace(/\\/g, '/').replace(/^\/+/, '');
    if (!/^commands\/[a-z0-9_-]+\/[a-z0-9._-]+\.js$/i.test(relPath)) continue;
    const baseName = path.posix.basename(relPath);
    if (baseName.startsWith('.') || baseName.startsWith('_')) continue;
    if (Number(entry.size || 0) > 65536) continue;

    const lower = relPath.toLowerCase();
    const isBuiltIn = options.builtInPathsLower.has(lower);
    const localSha = options.getLocalBlobSha(relPath);
    const matchesDisk = Boolean(localSha && entry.sha && localSha === entry.sha);

    if (!matchesDisk) {
      if (remoteCount < maxRemote) {
        remoteCount++;
        candidates.push({ entry, relPath, source: 'remote', isBuiltIn });
      }
      continue;
    }

    if (!isBuiltIn) {
      const stemSlug = sanitizeCommandNameSlug(baseName.replace(/\.js$/i, ''));
      if (!dbSaveableRelPaths.has(lower) && !dbSaveableNames.has(stemSlug)) {
        candidates.push({ entry, relPath, source: 'disk', isBuiltIn: false });
      }
    }
  }

  return candidates;
}

export function parseGitHubCommandModuleToSnapshotEntry(options: {
  relPath: string;
  rawCode: string;
  source: 'remote' | 'disk';
  existingCommandsByName?: Map<string, CommandSyncInput>;
  deletedCustomNames?: Set<string>;
  deletedBuiltInNames?: Set<string>;
  validator?: typeof validateCommandCode;
  now?: number;
}):
  | { ok: true; entry: PulledCustomCommandSnapshotEntry }
  | { ok: false; skipped?: boolean; error?: string } {
  const validator = options.validator || validateCommandCode;
  const val = validator(options.rawCode);
  if (!val.valid || !val.metadata) {
    return { ok: false, error: val.error || 'Command failed syntax/security validation' };
  }

  const cleanName = sanitizeCommandNameSlug(val.metadata.name);
  if (options.deletedBuiltInNames?.has(cleanName) || options.deletedCustomNames?.has(cleanName)) {
    return { ok: false, skipped: true };
  }

  const existing = options.existingCommandsByName?.get(cleanName);
  const sanitizedCode = (val.sanitizedCode || options.rawCode).replace(/\r\n/g, '\n');
  if (existing && isCustomSaveableCommand(existing)) {
    const existingCode = buildCommandJsFileContent(existing).replace(/\r\n/g, '\n').trim();
    if (existingCode === sanitizedCode.trim() || options.source === 'disk') {
      return { ok: false, skipped: true };
    }
  }

  const parts = options.relPath.replace(/\\/g, '/').split('/');
  const folderSlug = parts.length >= 3 ? parts[1] : 'general';
  const fileName = sanitizeCommandFileName(path.posix.basename(options.relPath), cleanName);
  const category = normalizeDisplayCommandCategory(val.metadata.category, folderSlug);
  const description = String(val.metadata.description || `Custom ${cleanName} command`).trim();
  const aliases = Array.isArray(val.metadata.alias) ? val.metadata.alias.join(',') : '';
  const ts = options.now || Date.now();

  return {
    ok: true,
    entry: {
      name: cleanName,
      description,
      category,
      response: description || `Command .${cleanName} executed.`,
      aliases,
      enabled: 1,
      source_code: sanitizedCode.endsWith('\n') ? sanitizedCode : `${sanitizedCode}\n`,
      file_name: fileName,
      is_js: 1,
      created_at: ts,
      updated_at: ts,
    },
  };
}

export async function pullCustomCommandsFromGitHub(options?: {
  settings?: Record<string, string>;
  env?: NodeJS.ProcessEnv;
  rootDir?: string;
  existingCommands?: CommandSyncInput[];
  deletedCustomNames?: Iterable<string>;
  deletedBuiltInNames?: Iterable<string>;
  writeLocalDisk?: boolean;
  timeoutMs?: number;
}): Promise<GitHubCommandsPullResult> {
  const cfg = resolveGitHubCommandsConfig(options?.settings || {}, options?.env || process.env);
  const vaultCfg = toGitHubCommandsVaultConfig(cfg);
  if (!vaultCfg || !cfg.enabled) {
    return {
      configured: cfg.configured,
      enabled: cfg.enabled,
      synced: false,
      repo: cfg.configured ? cfg.fullName : null,
      branch: cfg.branch,
      inspectedCount: 0,
      pulledCommands: [],
      writtenDiskCount: 0,
      skippedCount: 0,
      errors: [],
      error: !cfg.configured ? 'GitHub commands repository not configured.' : null,
    };
  }

  const rootDir = options?.rootDir || process.cwd();
  const timeoutMs = options?.timeoutMs ?? 8_000;

  try {
    const tree = await githubRepoListTreeWithConfig(vaultCfg, 'commands/', timeoutMs);
    if (!tree.exists) {
      return {
        configured: true,
        enabled: true,
        synced: false,
        repo: tree.repo,
        branch: tree.branch,
        inspectedCount: 0,
        pulledCommands: [],
        writtenDiskCount: 0,
        skippedCount: 0,
        errors: [],
        error: null,
      };
    }

    const builtInPathsLower = loadBuiltInCommandFilePathsLowerSet(rootDir);
    const commandsBase = path.resolve(rootDir, 'commands');
    const getLocalBlobSha = (relPath: string): string | null => {
      try {
        const targetPath = path.resolve(rootDir, relPath);
        if (!targetPath.startsWith(commandsBase + path.sep) || !fs.existsSync(targetPath)) {
          return null;
        }
        return computeGitBlobSha1(fs.readFileSync(targetPath));
      } catch {
        return null;
      }
    };

    const existingList = Array.isArray(options?.existingCommands) ? options!.existingCommands : [];
    const candidates = selectGitHubCommandPullCandidates({
      treeFiles: tree.files,
      builtInPathsLower,
      getLocalBlobSha,
      existingCommands: existingList,
      maxRemoteFetches: 60,
    });

    if (candidates.length === 0) {
      return {
        configured: true,
        enabled: true,
        synced: true,
        repo: tree.repo,
        branch: tree.branch,
        inspectedCount: tree.files.length,
        pulledCommands: [],
        writtenDiskCount: 0,
        skippedCount: tree.files.length,
        errors: [],
        error: null,
      };
    }

    const existingByName = new Map<string, CommandSyncInput>();
    for (const c of existingList) {
      if (c?.name) existingByName.set(sanitizeCommandNameSlug(c.name), c);
    }
    const deletedCustomSet = new Set<string>(
      Array.from(options?.deletedCustomNames || []).map((n) => sanitizeCommandNameSlug(n))
    );
    const deletedBuiltInSet = new Set<string>(
      Array.from(options?.deletedBuiltInNames || []).map((n) => sanitizeCommandNameSlug(n))
    );

    const pulledCommands: PulledCustomCommandSnapshotEntry[] = [];
    const errors: Array<{ path: string; error: string }> = [];
    let writtenDiskCount = 0;
    let skippedCount = Math.max(0, tree.files.length - candidates.length);
    const shouldWriteDisk = options?.writeLocalDisk !== false;

    const processCandidate = async (candidate: GitHubPullCandidate): Promise<void> => {
      try {
        let rawCode: string | null = null;
        if (candidate.source === 'disk') {
          const targetPath = path.resolve(rootDir, candidate.relPath);
          if (targetPath.startsWith(commandsBase + path.sep) && fs.existsSync(targetPath)) {
            rawCode = fs.readFileSync(targetPath, 'utf8');
          }
        } else {
          rawCode = await githubRepoGetBlobTextWithConfig(candidate.entry.sha, vaultCfg, timeoutMs);
        }

        if (!rawCode || !rawCode.trim()) {
          skippedCount++;
          return;
        }

        const parsed = parseGitHubCommandModuleToSnapshotEntry({
          relPath: candidate.relPath,
          rawCode,
          source: candidate.source,
          existingCommandsByName: existingByName,
          deletedCustomNames: deletedCustomSet,
          deletedBuiltInNames: deletedBuiltInSet,
        });

        if (!parsed.ok) {
          if (parsed.skipped) {
            skippedCount++;
          } else if (parsed.error) {
            errors.push({ path: candidate.relPath, error: parsed.error });
          }
          return;
        }

        if (shouldWriteDisk && candidate.source === 'remote') {
          if (writeLocalCommandFile(candidate.relPath, rawCode, rootDir)) {
            writtenDiskCount++;
          }
        }
        pulledCommands.push(parsed.entry);
      } catch (err: any) {
        errors.push({
          path: candidate.relPath,
          error: err?.message || 'Failed to download command file from GitHub',
        });
      }
    };

    // Bounded concurrency of 5 so GitHub REST API never throttles on restart
    const CONCURRENCY = 5;
    for (let i = 0; i < candidates.length; i += CONCURRENCY) {
      await Promise.all(candidates.slice(i, i + CONCURRENCY).map((c) => processCandidate(c)));
    }

    return {
      configured: true,
      enabled: true,
      synced: true,
      repo: tree.repo,
      branch: tree.branch,
      inspectedCount: tree.files.length,
      pulledCommands,
      writtenDiskCount,
      skippedCount,
      errors,
      error: null,
    };
  } catch (err: any) {
    return {
      configured: true,
      enabled: true,
      synced: false,
      repo: cfg.fullName,
      branch: cfg.branch,
      inspectedCount: 0,
      pulledCommands: [],
      writtenDiskCount: 0,
      skippedCount: 0,
      errors: [],
      error: err?.message || 'Failed to list GitHub commands/ tree',
    };
  }
}
