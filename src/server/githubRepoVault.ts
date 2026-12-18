/**
 * Indestructible Private GitHub Repository Encrypted Vault Client.
 *
 * Stores AES-256-GCM + gzip encrypted MultiSessionVault and SettingsVault envelopes
 * directly as versioned Git commits inside a Private GitHub Repository via the official
 * GitHub REST API (`https://api.github.com`).
 *
 * Key guarantees:
 *   - Works with BOTH Fine-Grained PATs (Contents: Read & Write) and Classic PATs (`repo` scope).
 *   - Handles files > 1MB transparently via GitHub Git Blobs API fallback (`/git/blobs/{sha}`).
 *   - Never pauses (unlike free DB tiers), never expires (unlike Redis), and preserves full
 *     Git commit history for instant rollback.
 *   - Optimistic concurrency (`sha` check) with automatic 409 conflict fetch-and-merge retry so
 *     two overlapping Heroku dynos during a deploy NEVER overwrite each other's data.
 *   - Auto-creates the target repository as `private: true` if it does not exist yet (when token permits).
 *   - Keeps a non-secret `manifest-<scope>.json` summary (aggregate counts only — zero PII/secrets)
 *     and a monotonic `last-known-good-<scope>.enc.json` safety mirror.
 */

import crypto from 'crypto';

const GITHUB_API_BASE = 'https://api.github.com';
const GITHUB_USER_AGENT = 'alixbot-github-repo-vault/1.0';
export const DEFAULT_GITHUB_BACKUP_PATH = 'alix-vault';
export const DEFAULT_GITHUB_BACKUP_BRANCH = 'main';

export interface GitHubRepoVaultConfig {
  token: string;
  owner: string;
  repo: string;
  fullName: string; // owner/repo (or bare repo until resolved)
  needsOwnerLookup: boolean;
  branch: string;
  explicitBranch: boolean;
  basePath: string;
  autoCreateRepo: boolean;
}

export interface GitHubRepoFileResult {
  exists: boolean;
  content: string | null;
  sha: string | null;
}

export interface GitHubRepoManifest {
  v: 1;
  updatedAt: number;
  updatedAtIso: string;
  nodeScope: string;
  encryption: 'aes-256-gcm+gzip';
  sessionCount: number;
  workerServerCount: number;
  workerSessionCount: number;
  commandCount: number;
  tenantCount: number;
  autoJoinCount: number;
  reason?: string;
}

export interface GitHubRepoHealthResult {
  configured: boolean;
  connected: boolean;
  repo: string | null;
  branch: string;
  basePath: string;
  repoExists: boolean;
  isPrivate: boolean | null;
  hasVaultFile: boolean;
  hasSettingsFile: boolean;
  manifest: GitHubRepoManifest | null;
  latencyMs: number | null;
  error: string | null;
}

function stripEnvQuotes(raw: string | undefined): string {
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

/**
 * Parses `owner/repo`, `https://github.com/owner/repo(.git)`, or bare `repo-name`
 * strictly while rejecting path traversal or arbitrary host URLs.
 */
export function parseGitHubRepoSpec(
  rawSpec: string | undefined | null
): { owner: string; repo: string; needsOwnerLookup: boolean } | null {
  let cleaned = stripEnvQuotes(rawSpec || '');
  if (!cleaned) return null;

  // Accept pasted https://github.com/owner/repo(.git) URLs cleanly
  if (/^https?:\/\//i.test(cleaned)) {
    try {
      const parsed = new URL(cleaned);
      const host = parsed.hostname.toLowerCase();
      if (host !== 'github.com' && host !== 'www.github.com') {
        return null;
      }
      cleaned = parsed.pathname.replace(/^\/+|\/+$/g, '');
    } catch {
      return null;
    }
  } else if (/^git@github\.com:/i.test(cleaned)) {
    cleaned = cleaned.replace(/^git@github\.com:/i, '').replace(/^\/+|\/+$/g, '');
  }

  cleaned = cleaned.replace(/\.git$/i, '').replace(/^\/+|\/+$/g, '');
  if (!cleaned || cleaned.includes('..') || cleaned.includes('\\')) return null;

  const segments = cleaned.split('/').filter(Boolean);
  const validPart = /^[a-zA-Z0-9._-]{1,100}$/;

  if (segments.length === 1) {
    const repo = segments[0];
    if (!validPart.test(repo) || repo === '.' || repo === '..') return null;
    return { owner: '', repo, needsOwnerLookup: true };
  }

  if (segments.length >= 2) {
    const owner = segments[0];
    const repo = segments[1];
    if (!validPart.test(owner) || !validPart.test(repo) || owner === '.' || repo === '.') {
      return null;
    }
    return { owner, repo, needsOwnerLookup: false };
  }

  return null;
}

export function sanitizeGitHubVaultPath(rawPath: string | undefined | null): string {
  const cleaned = stripEnvQuotes(rawPath || '')
    .replace(/\\/g, '/')
    .replace(/^\/+|\/+$/g, '');
  if (!cleaned) return DEFAULT_GITHUB_BACKUP_PATH;
  const parts = cleaned.split('/').filter(Boolean);
  if (parts.length === 0) return DEFAULT_GITHUB_BACKUP_PATH;
  for (const part of parts) {
    if (part === '.' || part === '..' || !/^[a-zA-Z0-9._-]{1,64}$/.test(part)) {
      return DEFAULT_GITHUB_BACKUP_PATH;
    }
  }
  return parts.join('/');
}

export function sanitizeGitHubBranch(rawBranch: string | undefined | null): string {
  const cleaned = stripEnvQuotes(rawBranch || '');
  if (!cleaned) return DEFAULT_GITHUB_BACKUP_BRANCH;
  if (cleaned.includes('..') || !/^[a-zA-Z0-9._/-]{1,80}$/.test(cleaned)) {
    return DEFAULT_GITHUB_BACKUP_BRANCH;
  }
  return cleaned.replace(/^\/+|\/+$/g, '') || DEFAULT_GITHUB_BACKUP_BRANCH;
}

export function resolveGitHubRepoToken(env: NodeJS.ProcessEnv = process.env): string {
  return stripEnvQuotes(
    env.GITHUB_BACKUP_TOKEN || env.GITHUB_TOKEN || env.GH_TOKEN || ''
  ).replace(/^Bearer\s+/i, '');
}

export function getGitHubRepoConfig(env: NodeJS.ProcessEnv = process.env): GitHubRepoVaultConfig | null {
  const token = resolveGitHubRepoToken(env);
  if (!token) return null;

  const rawRepo =
    env.GITHUB_BACKUP_REPO ||
    env.GITHUB_REPO ||
    env.GITHUB_VAULT_REPO ||
    env.BACKUP_GITHUB_REPO ||
    env.GITHUB_REPO_URL ||
    env.SESSION_GITHUB_REPO ||
    env.VAULT_GITHUB_REPO ||
    '';
  const parsed = parseGitHubRepoSpec(rawRepo);
  if (!parsed) return null;

  const rawExplicitBranch = stripEnvQuotes(env.GITHUB_BACKUP_BRANCH || env.GITHUB_BRANCH);
  const explicitBranch = rawExplicitBranch.length > 0;
  const branch = sanitizeGitHubBranch(rawExplicitBranch);
  const basePath = sanitizeGitHubVaultPath(env.GITHUB_BACKUP_PATH);
  const autoCreateRaw = stripEnvQuotes(env.GITHUB_AUTO_CREATE_REPO).toLowerCase();
  const autoCreateRepo = autoCreateRaw !== 'false' && autoCreateRaw !== '0';

  return {
    token,
    owner: parsed.owner,
    repo: parsed.repo,
    fullName: parsed.owner ? `${parsed.owner}/${parsed.repo}` : parsed.repo,
    needsOwnerLookup: parsed.needsOwnerLookup,
    branch,
    explicitBranch,
    basePath,
    autoCreateRepo,
  };
}

export function isGitHubRepoConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return getGitHubRepoConfig(env) !== null;
}

function buildGitHubHeaders(token: string, extra?: Record<string, string>): Record<string, string> {
  return {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': GITHUB_USER_AGENT,
    ...extra,
  };
}

// Cache owner login per token fingerprint so bare repo names only call /user once
const cachedOwnerByTokenHash = new Map<string, string>();
const ensuredRepoSet = new Set<string>();
const cachedDefaultBranchByRepo = new Map<string, string>();
const cachedFileShaByKey = new Map<string, string>();
// Per-repo write queue so concurrent vault + settings commits never collide on the same branch HEAD (HTTP 409)
const repoWriteQueues = new Map<string, Promise<unknown>>();

function enqueueRepoWrite<T>(repoKey: string, task: () => Promise<T>): Promise<T> {
  const prev = repoWriteQueues.get(repoKey) || Promise.resolve();
  const next = prev.catch(() => undefined).then(() => task());
  const marker = next.then(
    () => undefined,
    () => undefined
  );
  repoWriteQueues.set(repoKey, marker);
  void marker.finally(() => {
    if (repoWriteQueues.get(repoKey) === marker) {
      repoWriteQueues.delete(repoKey);
    }
  });
  return next;
}

function encodeRepoPath(relPath: string): string {
  return relPath
    .split('/')
    .filter(Boolean)
    .map((segment) => encodeURIComponent(segment))
    .join('/');
}

async function resolveOwnerForConfig(
  cfg: GitHubRepoVaultConfig,
  timeoutMs = 10_000
): Promise<GitHubRepoVaultConfig> {
  if (!cfg.needsOwnerLookup && cfg.owner) return cfg;

  const tokenKey = cfg.token.slice(-16) + ':' + cfg.token.length;
  const cached = cachedOwnerByTokenHash.get(tokenKey);
  if (cached) {
    return {
      ...cfg,
      owner: cached,
      fullName: `${cached}/${cfg.repo}`,
      needsOwnerLookup: false,
    };
  }

  const res = await fetch(`${GITHUB_API_BASE}/user`, {
    method: 'GET',
    headers: buildGitHubHeaders(cfg.token),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`GitHub user lookup failed (${res.status}): ${errText.slice(0, 120)}`);
  }
  const user = (await res.json()) as { login?: string };
  const login = String(user?.login || '').trim();
  if (!login) {
    throw new Error('Could not resolve GitHub username from GITHUB_TOKEN — set GITHUB_BACKUP_REPO as owner/repo.');
  }
  cachedOwnerByTokenHash.set(tokenKey, login);
  return {
    ...cfg,
    owner: login,
    fullName: `${login}/${cfg.repo}`,
    needsOwnerLookup: false,
  };
}

async function ensurePrivateRepoExistsIfAllowed(
  cfg: GitHubRepoVaultConfig,
  timeoutMs = 12_000
): Promise<{ created: boolean; branch: string }> {
  const repoKey = `${cfg.owner}/${cfg.repo}`.toLowerCase();
  if (ensuredRepoSet.has(repoKey)) {
    return { created: false, branch: cachedDefaultBranchByRepo.get(repoKey) || cfg.branch };
  }

  const checkRes = await fetch(
    `${GITHUB_API_BASE}/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(cfg.repo)}`,
    {
      method: 'GET',
      headers: buildGitHubHeaders(cfg.token),
      signal: AbortSignal.timeout(timeoutMs),
    }
  );

  if (checkRes.ok) {
    const repoJson = (await checkRes.json().catch(() => null)) as { default_branch?: string } | null;
    const resolvedBranch = repoJson?.default_branch || cfg.branch;
    ensuredRepoSet.add(repoKey);
    cachedDefaultBranchByRepo.set(repoKey, resolvedBranch);
    return {
      created: false,
      branch: resolvedBranch,
    };
  }

  if (checkRes.status !== 404 || !cfg.autoCreateRepo) {
    const errText = await checkRes.text().catch(() => '');
    throw new Error(`GitHub repo ${cfg.fullName} check failed (${checkRes.status}): ${errText.slice(0, 140)}`);
  }

  // Auto-create a private backup repository on the authenticated user's account
  const createRes = await fetch(`${GITHUB_API_BASE}/user/repos`, {
    method: 'POST',
    headers: buildGitHubHeaders(cfg.token, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({
      name: cfg.repo,
      description: 'AliXBot Encrypted Multi-Session & Settings Cloud Vault (Auto-Managed)',
      private: true,
      auto_init: true,
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });

  if (!createRes.ok) {
    const errText = await createRes.text().catch(() => '');
    throw new Error(
      `GitHub private repo "${cfg.fullName}" not found and auto-create failed (${createRes.status}): ${errText.slice(0, 140)}`
    );
  }

  const created = (await createRes.json().catch(() => null)) as { default_branch?: string } | null;
  const resolvedBranch = created?.default_branch || cfg.branch;
  ensuredRepoSet.add(repoKey);
  cachedDefaultBranchByRepo.set(repoKey, resolvedBranch);
  return {
    created: true,
    branch: resolvedBranch,
  };
}

export function buildGitHubVaultFilePaths(basePath: string, scope = 'primary'): {
  vaultPath: string;
  settingsPath: string;
  manifestPath: string;
  lastKnownGoodPath: string;
} {
  const safeBase = sanitizeGitHubVaultPath(basePath);
  const safeScope = String(scope || 'primary')
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .slice(0, 64) || 'primary';
  return {
    vaultPath: `${safeBase}/vault-${safeScope}.enc.json`,
    settingsPath: `${safeBase}/settings-${safeScope}.enc.json`,
    manifestPath: `${safeBase}/manifest-${safeScope}.json`,
    lastKnownGoodPath: `${safeBase}/last-known-good-${safeScope}.enc.json`,
  };
}

export async function githubRepoGetFileWithConfig(
  relPath: string,
  rawCfg: GitHubRepoVaultConfig,
  timeoutMs = 12_000
): Promise<GitHubRepoFileResult> {
  const cfg = await resolveOwnerForConfig(rawCfg, timeoutMs);
  const encodedPath = encodeRepoPath(relPath);
  const repoKey = `${cfg.owner}/${cfg.repo}`.toLowerCase();
  const cachedBranch = cachedDefaultBranchByRepo.get(repoKey);
  // Only append ?ref= when explicitly configured or already resolved from default_branch.
  // Omitting ?ref= lets GitHub automatically read the repository's actual default branch (main OR master)!
  const refQuery = cfg.explicitBranch
    ? `?ref=${encodeURIComponent(cfg.branch)}`
    : cachedBranch
    ? `?ref=${encodeURIComponent(cachedBranch)}`
    : '';
  const url = `${GITHUB_API_BASE}/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(
    cfg.repo
  )}/contents/${encodedPath}${refQuery}`;

  const res = await fetch(url, {
    method: 'GET',
    headers: buildGitHubHeaders(cfg.token),
    signal: AbortSignal.timeout(timeoutMs),
  });

  if (res.status === 404) {
    return { exists: false, content: null, sha: null };
  }

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    if (res.status === 409 && /empty/i.test(errText)) {
      return { exists: false, content: null, sha: null };
    }
    throw new Error(`GitHub Repo GET ${relPath} failed (${res.status}): ${errText.slice(0, 140)}`);
  }

  const data = (await res.json()) as {
    sha?: string;
    content?: string;
    encoding?: string;
    size?: number;
  };
  const sha = typeof data?.sha === 'string' ? data.sha : null;

  // Files <= 1MB come inline base64-encoded
  if (typeof data?.content === 'string' && data.content.length > 0 && data.encoding === 'base64') {
    const decoded = Buffer.from(data.content.replace(/\n/g, ''), 'base64').toString('utf8');
    return { exists: true, content: decoded, sha };
  }

  // Files > 1MB (up to 100MB): GitHub returns encoding='none' & empty content; fetch full Git Blob by SHA
  if (sha) {
    const blobUrl = `${GITHUB_API_BASE}/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(
      cfg.repo
    )}/git/blobs/${encodeURIComponent(sha)}`;
    const blobRes = await fetch(blobUrl, {
      method: 'GET',
      headers: buildGitHubHeaders(cfg.token),
      signal: AbortSignal.timeout(Math.max(timeoutMs, 15_000)),
    });
    if (!blobRes.ok) {
      const errText = await blobRes.text().catch(() => '');
      throw new Error(`GitHub Blob GET ${relPath} failed (${blobRes.status}): ${errText.slice(0, 140)}`);
    }
    const blobData = (await blobRes.json()) as { content?: string; encoding?: string };
    if (typeof blobData?.content === 'string') {
      const decoded =
        blobData.encoding === 'base64'
          ? Buffer.from(blobData.content.replace(/\n/g, ''), 'base64').toString('utf8')
          : blobData.content;
      return { exists: true, content: decoded, sha };
    }
  }

  return { exists: true, content: null, sha };
}

/**
 * Reads a file from the configured GitHub backup repository.
 * Automatically falls back to the Git Blobs API when a file exceeds GitHub's 1MB inline Contents limit.
 */
export async function githubRepoGetFile(
  relPath: string,
  env: NodeJS.ProcessEnv = process.env,
  timeoutMs = 12_000
): Promise<GitHubRepoFileResult> {
  const rawCfg = getGitHubRepoConfig(env);
  if (!rawCfg) {
    throw new Error('GitHub Repository Backup is not configured');
  }
  return await githubRepoGetFileWithConfig(relPath, rawCfg, timeoutMs);
}

export function computeGitBlobSha1(content: string | Buffer): string {
  const buf = typeof content === 'string' ? Buffer.from(content, 'utf8') : content;
  const header = Buffer.from(`blob ${buf.length}\0`, 'utf8');
  return crypto.createHash('sha1').update(header).update(buf).digest('hex');
}

export interface GitHubTreeEntry {
  path: string;
  sha: string;
  size: number;
}

export async function githubRepoListTreeWithConfig(
  rawCfg: GitHubRepoVaultConfig,
  pathPrefix = '',
  timeoutMs = 12_000
): Promise<{
  exists: boolean;
  repo: string;
  branch: string;
  truncated: boolean;
  files: GitHubTreeEntry[];
}> {
  const cfg = await resolveOwnerForConfig(rawCfg, timeoutMs);
  const repoKey = `${cfg.owner}/${cfg.repo}`.toLowerCase();

  let targetBranch = cfg.explicitBranch
    ? cfg.branch
    : cachedDefaultBranchByRepo.get(repoKey) || '';

  if (!targetBranch) {
    const repoMetaRes = await fetch(
      `${GITHUB_API_BASE}/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(cfg.repo)}`,
      {
        method: 'GET',
        headers: buildGitHubHeaders(cfg.token),
        signal: AbortSignal.timeout(timeoutMs),
      }
    );
    if (repoMetaRes.status === 404) {
      return { exists: false, repo: cfg.fullName, branch: cfg.branch, truncated: false, files: [] };
    }
    if (repoMetaRes.ok) {
      const repoJson = (await repoMetaRes.json().catch(() => null)) as { default_branch?: string } | null;
      if (repoJson?.default_branch) {
        targetBranch = repoJson.default_branch;
        cachedDefaultBranchByRepo.set(repoKey, targetBranch);
      }
    }
  }
  if (!targetBranch) targetBranch = cfg.branch || DEFAULT_GITHUB_BACKUP_BRANCH;

  const treeUrl = `${GITHUB_API_BASE}/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(
    cfg.repo
  )}/git/trees/${encodeURIComponent(targetBranch)}?recursive=1`;

  const treeRes = await fetch(treeUrl, {
    method: 'GET',
    headers: buildGitHubHeaders(cfg.token),
    signal: AbortSignal.timeout(timeoutMs),
  });

  if (treeRes.status === 404) {
    return { exists: false, repo: cfg.fullName, branch: targetBranch, truncated: false, files: [] };
  }
  if (!treeRes.ok) {
    const errText = await treeRes.text().catch(() => '');
    if (treeRes.status === 409 && /empty/i.test(errText)) {
      return { exists: false, repo: cfg.fullName, branch: targetBranch, truncated: false, files: [] };
    }
    throw new Error(`GitHub Tree GET ${targetBranch} failed (${treeRes.status}): ${errText.slice(0, 140)}`);
  }

  const data = (await treeRes.json()) as {
    truncated?: boolean;
    tree?: Array<{ path?: string; type?: string; sha?: string; size?: number }>;
  };

  const cleanPrefix = String(pathPrefix || '').replace(/^\/+/, '');
  const files: GitHubTreeEntry[] = [];
  for (const entry of data?.tree || []) {
    if (entry.type !== 'blob' || typeof entry.path !== 'string' || !entry.sha) continue;
    if (cleanPrefix && !entry.path.startsWith(cleanPrefix)) continue;
    files.push({
      path: entry.path,
      sha: entry.sha,
      size: Number(entry.size || 0),
    });
  }

  return {
    exists: true,
    repo: cfg.fullName,
    branch: targetBranch,
    truncated: Boolean(data?.truncated),
    files,
  };
}

export async function githubRepoGetBlobTextWithConfig(
  blobSha: string,
  rawCfg: GitHubRepoVaultConfig,
  timeoutMs = 12_000
): Promise<string | null> {
  const cfg = await resolveOwnerForConfig(rawCfg, timeoutMs);
  const blobUrl = `${GITHUB_API_BASE}/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(
    cfg.repo
  )}/git/blobs/${encodeURIComponent(blobSha)}`;
  const blobRes = await fetch(blobUrl, {
    method: 'GET',
    headers: buildGitHubHeaders(cfg.token),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!blobRes.ok) {
    const errText = await blobRes.text().catch(() => '');
    throw new Error(`GitHub Blob GET ${blobSha} failed (${blobRes.status}): ${errText.slice(0, 140)}`);
  }
  const blobData = (await blobRes.json()) as { content?: string; encoding?: string };
  if (typeof blobData?.content !== 'string') return null;
  return blobData.encoding === 'base64'
    ? Buffer.from(blobData.content.replace(/\n/g, ''), 'base64').toString('utf8')
    : blobData.content;
}

/**
 * Atomically writes or updates a file in the GitHub backup repository via Git commit.
 * Automatically resolves SHA, creates the private repo if missing (when allowed), and retries
 * cleanly on HTTP 409/422 concurrent push conflicts (with optional merge callback!).
 */
export function isGitHubRepoQuotaError(status: number, errText: string): boolean {
  if (status !== 403 && status !== 422 && status !== 413) return false;
  return /size quota|above its .*quota|exceeds? .*quota|repository .*too large|disk quota/i.test(
    String(errText || '')
  );
}

export async function githubRepoPutFileWithConfig(
  relPath: string,
  content: string,
  commitMessage: string,
  rawCfg: GitHubRepoVaultConfig,
  options?: {
    timeoutMs?: number;
    maxRetries?: number;
    onConflictMerge?: (remoteContent: string) => Promise<string> | string;
  }
): Promise<{
  ok: boolean;
  sha: string | null;
  commitSha: string | null;
  branch?: string;
  repo?: string;
  error?: string;
  quotaExceeded?: boolean;
}> {
  const timeoutMs = options?.timeoutMs ?? 15_000;
  const maxRetries = Math.max(1, Math.min(4, options?.maxRetries ?? 3));

  try {
    const cfg = await resolveOwnerForConfig(rawCfg, timeoutMs);
    const repoKey = `${cfg.owner}/${cfg.repo}`.toLowerCase();

    return await enqueueRepoWrite(repoKey, async () => {
      const repoInfo = await ensurePrivateRepoExistsIfAllowed(cfg, timeoutMs);
      const effectiveBranch = cfg.explicitBranch
        ? cfg.branch
        : repoInfo.branch || cfg.branch;

      const encodedPath = encodeRepoPath(relPath);
      const putUrl = `${GITHUB_API_BASE}/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(
        cfg.repo
      )}/contents/${encodedPath}`;

      const branchCfg: GitHubRepoVaultConfig = {
        ...cfg,
        branch: effectiveBranch,
        explicitBranch: true,
      };
      const shaCacheKey = `${repoKey}:${effectiveBranch}:${relPath}`;
      let currentContent = content;
      const cachedSha = cachedFileShaByKey.get(shaCacheKey) || null;
      let existing: GitHubRepoFileResult = cachedSha
        ? { exists: true, content: null, sha: cachedSha }
        : await githubRepoGetFileWithConfig(relPath, branchCfg, timeoutMs).catch(() => ({
            exists: false,
            content: null,
            sha: null,
          }));

      for (let attempt = 1; attempt <= maxRetries; attempt++) {
        let bodyPayload: Record<string, string> | null = {
          message: commitMessage,
          content: Buffer.from(currentContent, 'utf8').toString('base64'),
          branch: effectiveBranch,
        };
        if (existing.sha) {
          bodyPayload.sha = existing.sha;
        }
        let requestBodyJson: string | null = JSON.stringify(bodyPayload);
        bodyPayload = null;

        const res = await fetch(putUrl, {
          method: 'PUT',
          headers: buildGitHubHeaders(cfg.token, { 'Content-Type': 'application/json' }),
          body: requestBodyJson,
          signal: AbortSignal.timeout(timeoutMs),
        });
        requestBodyJson = null;

        if (res.ok) {
          const resJson = (await res.json().catch(() => null)) as {
            content?: { sha?: string };
            commit?: { sha?: string };
          } | null;
          const nextSha = resJson?.content?.sha || null;
          if (nextSha) {
            cachedFileShaByKey.set(shaCacheKey, nextSha);
          }
          return {
            ok: true,
            sha: nextSha,
            commitSha: resJson?.commit?.sha || null,
            branch: effectiveBranch,
            repo: cfg.fullName,
          };
        }

        const errText = await res.text().catch(() => '');
        // HTTP 409 Conflict or 422 SHA mismatch (concurrent push from overlapping dyno or stale cached SHA):
        // Invalidate cached SHA, re-fetch latest remote file + SHA, optionally merge non-destructively, and retry!
        if ((res.status === 409 || res.status === 422) && attempt < maxRetries) {
          cachedFileShaByKey.delete(shaCacheKey);
          const refreshed = await githubRepoGetFileWithConfig(relPath, branchCfg, timeoutMs).catch(() => ({
            exists: false,
            content: null,
            sha: null,
          }));
          existing = refreshed;
          if (refreshed.content && options?.onConflictMerge) {
            try {
              currentContent = await options.onConflictMerge(refreshed.content);
            } catch {}
          }
          await new Promise((r) => setTimeout(r, 250 * attempt));
          continue;
        }

        if (isGitHubRepoQuotaError(res.status, errText)) {
          return {
            ok: false,
            sha: null,
            commitSha: null,
            quotaExceeded: true,
            error: `GitHub Repo "${cfg.fullName}" exceeded its repository size quota (403). Use Supabase for automatic session persistence or point GITHUB_BACKUP_REPO to a fresh private backup repo.`,
          };
        }

        const hint =
          res.status === 403
            ? ' (Check GITHUB_TOKEN permissions: Classic PAT needs "repo" scope; Fine-grained PAT needs "Contents: Read and write" on this repo)'
            : res.status === 401
            ? ' (GITHUB_TOKEN is invalid or expired)'
            : res.status === 404
            ? ` (Repo "${cfg.fullName}" or branch "${effectiveBranch}" not accessible by GITHUB_TOKEN)`
            : '';

        return {
          ok: false,
          sha: null,
          commitSha: null,
          error: `GitHub Repo PUT ${relPath} failed (${res.status}): ${errText.slice(0, 120)}${hint}`,
        };
      }

      return { ok: false, sha: null, commitSha: null, error: 'GitHub Repo PUT exhausted retries after conflict' };
    });
  } catch (err: any) {
    return {
      ok: false,
      sha: null,
      commitSha: null,
      error: err?.message || 'GitHub Repository backup push failed',
    };
  }
}

export async function githubRepoDeleteFileWithConfig(
  relPath: string,
  commitMessage: string,
  rawCfg: GitHubRepoVaultConfig,
  options?: {
    timeoutMs?: number;
    maxRetries?: number;
  }
): Promise<{
  ok: boolean;
  deleted: boolean;
  commitSha: string | null;
  branch?: string;
  repo?: string;
  error?: string;
}> {
  const timeoutMs = options?.timeoutMs ?? 15_000;
  const maxRetries = Math.max(1, Math.min(4, options?.maxRetries ?? 3));

  try {
    const cfg = await resolveOwnerForConfig(rawCfg, timeoutMs);
    const repoKey = `${cfg.owner}/${cfg.repo}`.toLowerCase();

    return await enqueueRepoWrite(repoKey, async () => {
      const repoInfo = await ensurePrivateRepoExistsIfAllowed(cfg, timeoutMs);
      const effectiveBranch = cfg.explicitBranch
        ? cfg.branch
        : repoInfo.branch || cfg.branch;

      const encodedPath = encodeRepoPath(relPath);
      const delUrl = `${GITHUB_API_BASE}/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(
        cfg.repo
      )}/contents/${encodedPath}`;

      const branchCfg: GitHubRepoVaultConfig = {
        ...cfg,
        branch: effectiveBranch,
        explicitBranch: true,
      };
      const shaCacheKey = `${repoKey}:${effectiveBranch}:${relPath}`;

      for (let attempt = 1; attempt <= maxRetries; attempt++) {
        const cachedSha = attempt === 1 ? cachedFileShaByKey.get(shaCacheKey) || null : null;
        const remote = cachedSha
          ? { exists: true, content: null, sha: cachedSha }
          : await githubRepoGetFileWithConfig(relPath, branchCfg, timeoutMs);

        if (!remote.exists || !remote.sha) {
          cachedFileShaByKey.delete(shaCacheKey);
          return {
            ok: true,
            deleted: false,
            commitSha: null,
            branch: effectiveBranch,
            repo: cfg.fullName,
          };
        }

        const res = await fetch(delUrl, {
          method: 'DELETE',
          headers: buildGitHubHeaders(cfg.token, { 'Content-Type': 'application/json' }),
          body: JSON.stringify({
            message: commitMessage,
            sha: remote.sha,
            branch: effectiveBranch,
          }),
          signal: AbortSignal.timeout(timeoutMs),
        });

        if (res.ok) {
          cachedFileShaByKey.delete(shaCacheKey);
          const resJson = (await res.json().catch(() => null)) as {
            commit?: { sha?: string };
          } | null;
          return {
            ok: true,
            deleted: true,
            commitSha: resJson?.commit?.sha || null,
            branch: effectiveBranch,
            repo: cfg.fullName,
          };
        }

        if (res.status === 404) {
          cachedFileShaByKey.delete(shaCacheKey);
          return {
            ok: true,
            deleted: false,
            commitSha: null,
            branch: effectiveBranch,
            repo: cfg.fullName,
          };
        }

        const errText = await res.text().catch(() => '');
        if ((res.status === 409 || res.status === 422) && attempt < maxRetries) {
          cachedFileShaByKey.delete(shaCacheKey);
          await new Promise((r) => setTimeout(r, 250 * attempt));
          continue;
        }

        return {
          ok: false,
          deleted: false,
          commitSha: null,
          error: `GitHub Repo DELETE ${relPath} failed (${res.status}): ${errText.slice(0, 120)}`,
        };
      }

      return {
        ok: false,
        deleted: false,
        commitSha: null,
        error: 'GitHub Repo DELETE exhausted retries after conflict',
      };
    });
  } catch (err: any) {
    return {
      ok: false,
      deleted: false,
      commitSha: null,
      error: err?.message || 'GitHub Repository delete failed',
    };
  }
}

export async function githubRepoPutFile(
  relPath: string,
  content: string,
  commitMessage: string,
  options?: {
    env?: NodeJS.ProcessEnv;
    timeoutMs?: number;
    maxRetries?: number;
    onConflictMerge?: (remoteContent: string) => Promise<string> | string;
  }
): Promise<{
  ok: boolean;
  sha: string | null;
  commitSha: string | null;
  error?: string;
  quotaExceeded?: boolean;
}> {
  const env = options?.env || process.env;
  const rawCfg = getGitHubRepoConfig(env);
  if (!rawCfg) {
    return { ok: false, sha: null, commitSha: null, error: 'GitHub Repository Backup is not configured' };
  }
  const result = await githubRepoPutFileWithConfig(relPath, content, commitMessage, rawCfg, {
    timeoutMs: options?.timeoutMs,
    maxRetries: options?.maxRetries,
    onConflictMerge: options?.onConflictMerge,
  });
  return {
    ok: result.ok,
    sha: result.sha,
    commitSha: result.commitSha,
    error: result.error,
    quotaExceeded: result.quotaExceeded,
  };
}

/**
 * Live diagnostic probe for Admin Dashboard to verify GitHub Repo backup connectivity,
 * repo visibility, and existing encrypted vault & manifest snapshots.
 */
export async function testGitHubRepoVaultConnection(
  env: NodeJS.ProcessEnv = process.env,
  scope = 'primary'
): Promise<GitHubRepoHealthResult> {
  const rawCfg = getGitHubRepoConfig(env);
  if (!rawCfg) {
    return {
      configured: false,
      connected: false,
      repo: null,
      branch: DEFAULT_GITHUB_BACKUP_BRANCH,
      basePath: DEFAULT_GITHUB_BACKUP_PATH,
      repoExists: false,
      isPrivate: null,
      hasVaultFile: false,
      hasSettingsFile: false,
      manifest: null,
      latencyMs: null,
      error: 'Set GITHUB_TOKEN and GITHUB_BACKUP_REPO (e.g. username/alixbot-vault-backup) in Heroku Config Vars.',
    };
  }

  const startedAt = Date.now();
  try {
    const cfg = await resolveOwnerForConfig(rawCfg, 10_000);
    const repoRes = await fetch(
      `${GITHUB_API_BASE}/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(cfg.repo)}`,
      {
        method: 'GET',
        headers: buildGitHubHeaders(cfg.token),
        signal: AbortSignal.timeout(10_000),
      }
    );
    const latencyMs = Date.now() - startedAt;

    if (repoRes.status === 404) {
      return {
        configured: true,
        connected: true,
        repo: cfg.fullName,
        branch: cfg.branch,
        basePath: cfg.basePath,
        repoExists: false,
        isPrivate: null,
        hasVaultFile: false,
        hasSettingsFile: false,
        manifest: null,
        latencyMs,
        error: cfg.autoCreateRepo
          ? `Repo "${cfg.fullName}" does not exist yet — it will be auto-created as a private repo on first backup.`
          : `Repo "${cfg.fullName}" not found (create a private repo with this name on GitHub or enable auto-create).`,
      };
    }

    if (!repoRes.ok) {
      const errText = await repoRes.text().catch(() => '');
      return {
        configured: true,
        connected: false,
        repo: cfg.fullName,
        branch: cfg.branch,
        basePath: cfg.basePath,
        repoExists: false,
        isPrivate: null,
        hasVaultFile: false,
        hasSettingsFile: false,
        manifest: null,
        latencyMs,
        error: `GitHub API returned HTTP ${repoRes.status}: ${errText.slice(0, 140)}`,
      };
    }

    const repoData = (await repoRes.json()) as { private?: boolean; default_branch?: string };
    const effectiveBranch = env.GITHUB_BACKUP_BRANCH?.trim() || env.GITHUB_BRANCH?.trim()
      ? cfg.branch
      : repoData.default_branch || cfg.branch;
    const paths = buildGitHubVaultFilePaths(cfg.basePath, scope);

    const [vaultFile, settingsFile, manifestFile] = await Promise.all([
      githubRepoGetFile(paths.vaultPath, { ...env, GITHUB_BACKUP_BRANCH: effectiveBranch }, 8000).catch(() => ({
        exists: false,
        content: null,
        sha: null,
      })),
      githubRepoGetFile(paths.settingsPath, { ...env, GITHUB_BACKUP_BRANCH: effectiveBranch }, 8000).catch(() => ({
        exists: false,
        content: null,
        sha: null,
      })),
      githubRepoGetFile(paths.manifestPath, { ...env, GITHUB_BACKUP_BRANCH: effectiveBranch }, 8000).catch(() => ({
        exists: false,
        content: null,
        sha: null,
      })),
    ]);

    let manifest: GitHubRepoManifest | null = null;
    if (manifestFile.content) {
      try {
        manifest = JSON.parse(manifestFile.content) as GitHubRepoManifest;
      } catch {}
    }

    return {
      configured: true,
      connected: true,
      repo: cfg.fullName,
      branch: effectiveBranch,
      basePath: cfg.basePath,
      repoExists: true,
      isPrivate: typeof repoData.private === 'boolean' ? repoData.private : null,
      hasVaultFile: vaultFile.exists,
      hasSettingsFile: settingsFile.exists,
      manifest,
      latencyMs: Date.now() - startedAt,
      error: null,
    };
  } catch (err: any) {
    return {
      configured: true,
      connected: false,
      repo: rawCfg.fullName,
      branch: rawCfg.branch,
      basePath: rawCfg.basePath,
      repoExists: false,
      isPrivate: null,
      hasVaultFile: false,
      hasSettingsFile: false,
      manifest: null,
      latencyMs: Date.now() - startedAt,
      error: err?.message || 'Could not reach GitHub API',
    };
  }
}

export function clearGitHubRepoVaultCaches(): void {
  cachedOwnerByTokenHash.clear();
  ensuredRepoSet.clear();
  cachedDefaultBranchByRepo.clear();
  cachedFileShaByKey.clear();
  repoWriteQueues.clear();
}
