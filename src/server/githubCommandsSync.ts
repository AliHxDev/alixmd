import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import vm from 'vm';
import {
  DEFAULT_GITHUB_BACKUP_BRANCH,
  githubRepoDeleteFileWithConfig,
  githubRepoGetFileWithConfig,
  githubRepoListTreeWithConfig,
  githubRepoPutFileWithConfig,
  parseGitHubRepoSpec,
  resolveGitHubRepoToken,
  sanitizeGitHubBranch,
  type GitHubRepoVaultConfig,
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

const CUSTOM_CMD_META_RE = /^\/\*\s*@ali-custom-meta\s+(\{[^\n]*?\})\s*\*\/\s*\n?/;

export interface CustomCommandHeaderMeta {
  name?: string;
  aliases?: string;
  category?: string;
  description?: string;
  enabled?: boolean;
  fileName?: string;
}

export function stripCustomCommandMetaHeader(code: string): string {
  return String(code || '').replace(/\r\n/g, '\n').replace(CUSTOM_CMD_META_RE, '');
}

export function injectCustomCommandMetaHeader(code: string, meta: CustomCommandHeaderMeta): string {
  const cleanCode = stripCustomCommandMetaHeader(code).trim();
  const payload: Record<string, any> = {
    name: sanitizeCommandNameSlug(meta.name),
    category: sanitizeCommandFolderCategory(meta.category),
    description: String(meta.description || '').trim().slice(0, 180),
    aliases: String(meta.aliases || '').trim().slice(0, 240),
    enabled: meta.enabled !== false,
  };
  if (meta.fileName) {
    payload.fileName = sanitizeCommandFileName(meta.fileName, payload.name);
  }
  const jsonSafe = JSON.stringify(payload).replace(/\*\//g, '*\\/');
  const out = `/* @ali-custom-meta ${jsonSafe} */\n${cleanCode}`;
  return out.endsWith('\n') ? out : `${out}\n`;
}

export function buildCommandJsFileContent(cmd: CommandSyncInput): string {
  const isJs = cmd.is_js === 1 || cmd.is_js === true;
  const cleanName = sanitizeCommandNameSlug(cmd.name);
  const category = sanitizeCommandFolderCategory(cmd.category);
  const description = String(cmd.description || `Custom ${cleanName} command`).trim() || `Custom ${cleanName} command`;
  const aliasesStr = String(cmd.aliases || '')
    .split(',')
    .map((a) => a.trim().toLowerCase().replace(/^\./, ''))
    .filter((a) => a && a !== cleanName)
    .join(',');
  const enabledFlag = cmd.enabled !== 0 && cmd.enabled !== false;

  const rawSource = String(cmd.source_code || '').replace(/\r\n/g, '\n').trim();
  if (isJs && rawSource) {
    return injectCustomCommandMetaHeader(rawSource, {
      name: cleanName,
      category,
      description,
      aliases: aliasesStr,
      enabled: enabledFlag,
      fileName: cmd.file_name || undefined,
    });
  }

  const aliases = aliasesStr ? aliasesStr.split(',') : [];
  const responseTemplate = String(cmd.response || `Command .${cleanName} executed.`);

  const generated = `/**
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
  return injectCustomCommandMetaHeader(generated, {
    name: cleanName,
    category,
    description,
    aliases: aliasesStr,
    enabled: enabledFlag,
    fileName: cmd.file_name || undefined,
  });
}

export function resolveGitHubCommandsConfig(
  settings: Record<string, string> = {},
  env: NodeJS.ProcessEnv = process.env
): GitHubCommandsConfig {
  const enabled = settings.github_commands_enabled !== 'false' &&
    stripWrappingQuotes(env.GITHUB_COMMANDS_ENABLED).toLowerCase() !== 'false';

  const envCmdToken = stripWrappingQuotes(
    env.GITHUB_COMMANDS_TOKEN ||
      env.GITHUB_CODE_TOKEN ||
      env.GITHUB_COMMANDS_SECRET_TOKEN ||
      ''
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

  const envCmdRepo = stripWrappingQuotes(
    env.GITHUB_COMMANDS_REPO ||
      env.GITHUB_CODE_REPO ||
      env.GITHUB_COMMANDS_REPO_URL ||
      ''
  );
  const settingsRepo = stripWrappingQuotes(settings.github_commands_repo || '');
  const envMainRepo = stripWrappingQuotes(
    env.GITHUB_REPO ||
      env.GITHUB_REPO_URL ||
      env.GITHUB_LINK ||
      env.GITHUB_REPO_LINK ||
      ''
  );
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

export function isGitHubCommandsSyncActive(
  settings: Record<string, string> = {},
  env: NodeJS.ProcessEnv = process.env
): boolean {
  const cfg = resolveGitHubCommandsConfig(settings, env);
  return Boolean(cfg.configured && cfg.enabled);
}

export function computeGitBlobSha(content: string | Buffer): string {
  const buf = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8');
  const header = Buffer.from(`blob ${buf.length}\0`, 'utf8');
  return crypto.createHash('sha1').update(header).update(buf).digest('hex');
}

export function parseCommandHeaderMetadata(
  code: string,
  relPath: string
): {
  name: string;
  aliases: string;
  category: string;
  description: string;
  fileName: string;
  enabled: boolean;
  isCustomTagged: boolean;
} {
  const parts = String(relPath || '').replace(/\\/g, '/').split('/').filter(Boolean);
  const fileName = parts[parts.length - 1] || 'command.js';
  const fallbackCategory = parts.length >= 3 ? sanitizeCommandFolderCategory(parts[1]) : 'general';
  const fallbackName = sanitizeCommandNameSlug(fileName.replace(/\.js$/i, ''));

  const normalized = String(code || '').replace(/\r\n/g, '\n');
  const tagMatch = normalized.match(CUSTOM_CMD_META_RE);
  if (tagMatch) {
    try {
      const parsed = JSON.parse(tagMatch[1].replace(/\*\\\//g, '*/')) as CustomCommandHeaderMeta;
      const taggedName = parsed.name ? sanitizeCommandNameSlug(parsed.name) : fallbackName;
      return {
        name: taggedName,
        aliases: String(parsed.aliases || '').trim(),
        category: parsed.category ? sanitizeCommandFolderCategory(parsed.category) : fallbackCategory,
        description: String(parsed.description || '').trim() || `Custom command .${taggedName}`,
        fileName: parsed.fileName ? sanitizeCommandFileName(parsed.fileName, taggedName) : fileName,
        enabled: parsed.enabled !== false,
        isCustomTagged: true,
      };
    } catch {}
  }

  const exportIdx = normalized.search(/\bmodule\.exports\s*=\s*\{|\bexports\.\w+\s*=/);
  const headerSlice =
    exportIdx >= 0
      ? normalized.slice(exportIdx, exportIdx + 700)
      : normalized.slice(0, 700);
  // Stop before execute/run function bodies so nested payload keys like { name: 'catbox.moe' } are never matched
  const bodyBoundary = headerSlice.search(/\b(?:async\s+)?(?:execute|run|handler|exec)\s*[:(]/);
  const metaBlock = bodyBoundary > 0 ? headerSlice.slice(0, bodyBoundary) : headerSlice;

  const nameMatch =
    metaBlock.match(/\b(?:name|pattern|cmd)\s*:\s*(['"`])([^'"`]+)\1/) ||
    metaBlock.match(/\bcommand\s*:\s*(['"`])([^'"`]+)\1/) ||
    metaBlock.match(/\bcommand\s*:\s*\[\s*(['"`])([^'"`]+)\1/);
  const descMatch = metaBlock.match(/\bdescription\s*:\s*(['"`])([^'"`]{0,180})\1/);
  const catMatch = metaBlock.match(/\bcategory\s*:\s*(['"`])([^'"`]{1,40})\1/);
  const aliasMatch = metaBlock.match(/\b(?:aliases|alias)\s*:\s*\[([^\]]{0,300})\]/);

  const name = nameMatch ? sanitizeCommandNameSlug(nameMatch[2]) : fallbackName;
  const category = catMatch ? sanitizeCommandFolderCategory(catMatch[2]) : fallbackCategory;
  const description = descMatch ? descMatch[2].trim() : `GitHub command .${name}`;
  let aliases = '';
  if (aliasMatch) {
    const found: string[] = [];
    const itemRe = /(['"`])([^'"`]+)\1/g;
    let m: RegExpExecArray | null;
    while ((m = itemRe.exec(aliasMatch[1])) !== null) {
      const a = m[2].trim().toLowerCase().replace(/^\./, '');
      if (a && a !== name && !found.includes(a)) found.push(a);
    }
    aliases = found.join(',');
  }

  return { name, aliases, category, description, fileName, enabled: true, isCustomTagged: false };
}

/**
 * Fast (<5ms) offline scan of local `commands/<category>/*.js` files to find
 * user-uploaded / customized commands marked with `@ali-custom-meta`
 * so they survive restarts even without GitHub API access or when SHA matches the checked-out slug,
 * without touching any of the 478 built-in command files.
 */
export function scanLocalCustomCommandFiles(
  rootDir = process.cwd()
): Array<{ relPath: string; content: string; isCustomTagged: boolean }> {
  const results: Array<{ relPath: string; content: string; isCustomTagged: boolean }> = [];
  const commandsBase = path.resolve(rootDir, 'commands');
  if (!fs.existsSync(commandsBase)) return results;

  try {
    const categories = fs.readdirSync(commandsBase, { withFileTypes: true });
    for (const catEnt of categories) {
      if (!catEnt.isDirectory()) continue;
      const catDir = path.join(commandsBase, catEnt.name);
      let files: fs.Dirent[] = [];
      try {
        files = fs.readdirSync(catDir, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const fEnt of files) {
        if (!fEnt.isFile() || !fEnt.name.endsWith('.js')) continue;
        const relPath = `commands/${catEnt.name}/${fEnt.name}`;
        const absPath = path.join(catDir, fEnt.name);
        try {
          const content = fs.readFileSync(absPath, 'utf8');
          if (!content.includes('@ali-custom-meta')) continue;
          const meta = parseCommandHeaderMetadata(content, relPath);
          if (meta.isCustomTagged) {
            results.push({ relPath, content, isCustomTagged: true });
          }
        } catch {}
      }
    }
  } catch {}
  return results;
}

export interface GitHubHydratedCommandFile {
  relPath: string;
  category: string;
  fileName: string;
  content: string;
  action: 'added' | 'updated';
}

export interface GitHubCommandsHydrateResult {
  configured: boolean;
  ok: boolean;
  repo: string | null;
  branch: string;
  scannedRemote: number;
  hydratedCount: number;
  skippedCount: number;
  failedCount: number;
  hydratedFiles: GitHubHydratedCommandFile[];
  localMatchedPaths: string[];
  error: string | null;
}

/**
 * Lightweight startup hydration: lists GitHub `commands/` in a SINGLE Git Trees API call,
 * compares remote blob SHAs against local `commands/<category>/*.js` files, and downloads
 * ONLY missing or updated `.js` command modules to local disk.
 */
export async function hydrateCommandsFromGitHubRepo(options?: {
  settings?: Record<string, string>;
  env?: NodeJS.ProcessEnv;
  rootDir?: string;
  timeoutMs?: number;
  maxDownloads?: number;
}): Promise<GitHubCommandsHydrateResult> {
  const cfg = resolveGitHubCommandsConfig(options?.settings || {}, options?.env || process.env);
  const vaultCfg = toGitHubCommandsVaultConfig(cfg);
  if (!vaultCfg || !cfg.enabled) {
    return {
      configured: cfg.configured,
      ok: false,
      repo: cfg.configured ? cfg.fullName : null,
      branch: cfg.branch,
      scannedRemote: 0,
      hydratedCount: 0,
      skippedCount: 0,
      failedCount: 0,
      hydratedFiles: [],
      localMatchedPaths: [],
      error: null,
    };
  }

  const rootDir = options?.rootDir || process.cwd();
  const timeoutMs = options?.timeoutMs ?? 12_000;
  const maxDownloads = Math.max(1, options?.maxDownloads ?? 250);
  const treeRes = await githubRepoListTreeWithConfig(vaultCfg, timeoutMs);
  if (!treeRes.ok) {
    return {
      configured: true,
      ok: false,
      repo: treeRes.repo || cfg.fullName,
      branch: treeRes.branch || cfg.branch,
      scannedRemote: 0,
      hydratedCount: 0,
      skippedCount: 0,
      failedCount: 0,
      hydratedFiles: [],
      localMatchedPaths: [],
      error: treeRes.error || 'Failed to inspect GitHub commands/ tree',
    };
  }

  const commandsBase = path.resolve(rootDir, 'commands');
  const safeCmdPathRe = /^commands\/[a-zA-Z0-9._-]+\/[a-zA-Z0-9._-]+\.js$/;
  const remoteCmds = treeRes.entries.filter(
    (e) => e && e.type === 'blob' && typeof e.path === 'string' && safeCmdPathRe.test(e.path) && !e.path.includes('..')
  );

  let skippedCount = 0;
  let failedCount = 0;
  const hydratedFiles: GitHubHydratedCommandFile[] = [];
  const localMatchedPaths: string[] = [];
  const toDownload: Array<{ relPath: string; remoteSha: string; existedLocally: boolean }> = [];

  for (const entry of remoteCmds) {
    const absPath = path.resolve(rootDir, entry.path);
    if (!absPath.startsWith(commandsBase + path.sep)) continue;
    if (fs.existsSync(absPath)) {
      try {
        const localBuf = fs.readFileSync(absPath);
        const exactSha = computeGitBlobSha(localBuf);
        if (exactSha === entry.sha) {
          skippedCount++;
          localMatchedPaths.push(entry.path);
          continue;
        }
        // Tolerate CRLF vs LF checkout differences without triggering downloads
        const lfText = localBuf.toString('utf8').replace(/\r\n/g, '\n');
        if (computeGitBlobSha(lfText) === entry.sha) {
          skippedCount++;
          localMatchedPaths.push(entry.path);
          continue;
        }
        toDownload.push({ relPath: entry.path, remoteSha: entry.sha, existedLocally: true });
      } catch {
        toDownload.push({ relPath: entry.path, remoteSha: entry.sha, existedLocally: true });
      }
    } else {
      toDownload.push({ relPath: entry.path, remoteSha: entry.sha, existedLocally: false });
    }
  }

  const fetchCfg: GitHubRepoVaultConfig = {
    ...vaultCfg,
    branch: treeRes.branch || vaultCfg.branch,
    explicitBranch: true,
  };

  const downloadSlice = toDownload.slice(0, maxDownloads);
  const downloadConcurrency = Math.min(4, Math.max(1, downloadSlice.length));
  let dlCursor = 0;
  const downloadWorker = async () => {
    while (dlCursor < downloadSlice.length) {
      const idx = dlCursor++;
      const item = downloadSlice[idx];
      try {
        const fileRes = await githubRepoGetFileWithConfig(item.relPath, fetchCfg, timeoutMs);
        if (!fileRes.exists || typeof fileRes.content !== 'string' || !fileRes.content.trim()) {
          failedCount++;
          continue;
        }
        const syntax = verifyGeneratedCommandModuleSyntax(fileRes.content);
        if (!syntax.valid) {
          failedCount++;
          continue;
        }
        const saved = writeLocalCommandFile(item.relPath, fileRes.content, rootDir);
        if (!saved) {
          failedCount++;
          continue;
        }
        const parts = item.relPath.split('/');
        hydratedFiles.push({
          relPath: item.relPath,
          category: sanitizeCommandFolderCategory(parts[1] || 'general'),
          fileName: parts[2] || 'command.js',
          content: fileRes.content,
          action: item.existedLocally ? 'updated' : 'added',
        });
      } catch {
        failedCount++;
      }
    }
  };
  await Promise.all(Array.from({ length: downloadConcurrency }, () => downloadWorker()));

  return {
    configured: true,
    ok: true,
    repo: treeRes.repo || cfg.fullName,
    branch: treeRes.branch || cfg.branch,
    scannedRemote: remoteCmds.length,
    hydratedCount: hydratedFiles.length,
    skippedCount,
    failedCount,
    hydratedFiles,
    localMatchedPaths,
    error: null,
  };
}
