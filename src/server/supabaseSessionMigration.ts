import {
  DEFAULT_SCOPE,
  normalizeApiKey,
  normalizeSupabaseRestUrl,
  redactSecrets,
  runSessionMigration,
  stripQuotes,
} from '../../scripts/migrate-supabase-sessions.js';

export type SessionMigrationMode = 'inspect' | 'initial' | 'sync' | 'verify';

export interface SessionMigrationEnvStatus {
  configured: boolean;
  missingVars: string[];
  sameProjectError: boolean;
  oldHost: string | null;
  newHost: string | null;
  oldScope: string;
  newScope: string;
  hasSharedEncryptionSecret: boolean;
  encryptionKeySourceNames: string[];
  note: string;
}

export interface SessionMigrationRunOptions {
  mode: SessionMigrationMode;
  dryRun?: boolean;
  reEncryptForNew?: boolean;
  batchSize?: number;
  delayMs?: number;
  allScopes?: boolean;
  includeFallback?: boolean;
  env?: NodeJS.ProcessEnv;
}

export interface SessionMigrationReport {
  startedAt: string;
  mode: SessionMigrationMode;
  dryRun: boolean;
  oldHost: string;
  newHost: string;
  scope: string;
  sourceTable: string;
  fallbackSessionRowsFound: number;
  sourceCount: number;
  destCountBefore: number;
  destCountAfter: number;
  pendingUpsertCount?: number;
  uploaded: number;
  batchesSent?: number;
  skippedCount: number;
  failedCount: number;
  failedRowsTruncated?: boolean;
  reEncryptedCount: number;
  keyWarnings: string[];
  failedRows: Array<{ key: string; reason: string }>;
  skippedSummary: Record<string, number>;
  uploadErrors: Array<Record<string, unknown>>;
  verification: Record<string, unknown> | null;
  durationMs: number;
  ok: boolean;
}

const VALID_MODES = new Set<SessionMigrationMode>(['inspect', 'initial', 'sync', 'verify']);

let activeRunPromise: Promise<SessionMigrationReport> | null = null;
let lastMigrationReport: SessionMigrationReport | null = null;

export function sanitizeMigrationMode(raw: unknown): SessionMigrationMode {
  const mode = String(raw || 'inspect').trim().toLowerCase() as SessionMigrationMode;
  if (!VALID_MODES.has(mode)) {
    throw new Error(`Invalid migration mode "${mode}". Allowed: inspect, initial, sync, verify.`);
  }
  return mode;
}

export function getSessionMigrationEnvStatus(
  env: NodeJS.ProcessEnv = process.env
): SessionMigrationEnvStatus {
  const oldUrl = normalizeSupabaseRestUrl(env.OLD_SUPABASE_URL);
  const oldKey = normalizeApiKey(env.OLD_SUPABASE_SERVICE_ROLE_KEY);
  const newUrl = normalizeSupabaseRestUrl(env.NEW_SUPABASE_URL);
  const newKey = normalizeApiKey(env.NEW_SUPABASE_SERVICE_ROLE_KEY);

  const missingVars: string[] = [];
  if (!oldUrl) missingVars.push('OLD_SUPABASE_URL');
  if (!oldKey) missingVars.push('OLD_SUPABASE_SERVICE_ROLE_KEY');
  if (!newUrl) missingVars.push('NEW_SUPABASE_URL');
  if (!newKey) missingVars.push('NEW_SUPABASE_SERVICE_ROLE_KEY');

  const sameProjectError = Boolean(oldUrl && newUrl && oldUrl === newUrl);

  let oldHost: string | null = null;
  let newHost: string | null = null;
  try {
    if (oldUrl) oldHost = new URL(oldUrl).hostname;
  } catch {
    oldHost = null;
  }
  try {
    if (newUrl) newHost = new URL(newUrl).hostname;
  } catch {
    newHost = null;
  }

  const oldScope =
    stripQuotes(env.OLD_SUPABASE_SCOPE || env.SUPABASE_BACKUP_SCOPE || DEFAULT_SCOPE) ||
    DEFAULT_SCOPE;
  const newScope =
    stripQuotes(env.NEW_SUPABASE_SCOPE || env.SUPABASE_BACKUP_SCOPE || oldScope) || oldScope;

  const encryptionKeySourceNames: string[] = [];
  if (stripQuotes(env.SESSION_CLOUD_SECRET)) encryptionKeySourceNames.push('SESSION_CLOUD_SECRET');
  if (stripQuotes(env.SESSION_ENCRYPTION_KEY)) encryptionKeySourceNames.push('SESSION_ENCRYPTION_KEY');
  if (stripQuotes(env.ADMIN_PASSWORD)) encryptionKeySourceNames.push('ADMIN_PASSWORD');
  if (stripQuotes(env.GITHUB_TOKEN)) encryptionKeySourceNames.push('GITHUB_TOKEN');
  if (stripQuotes(env.GH_TOKEN)) encryptionKeySourceNames.push('GH_TOKEN');
  if (stripQuotes(env.OLD_SUPABASE_DB_URL || env.SUPABASE_DB_URL || env.DATABASE_URL)) {
    encryptionKeySourceNames.push('DB_URL');
  }

  const hasSharedEncryptionSecret = Boolean(
    stripQuotes(env.SESSION_CLOUD_SECRET) ||
      stripQuotes(env.SESSION_ENCRYPTION_KEY) ||
      stripQuotes(env.ADMIN_PASSWORD)
  );

  const configured = missingVars.length === 0 && !sameProjectError;
  let note = 'Ready to inspect and migrate encrypted WhatsApp sessions only (OLD Supabase stays untouched).';
  if (missingVars.length > 0) {
    note = `Add ${missingVars.join(', ')} in your server environment / Heroku Config Vars, then restart and click Refresh.`;
  } else if (sameProjectError) {
    note = 'OLD_SUPABASE_URL and NEW_SUPABASE_URL point to the same project. Set different projects for safe migration.';
  } else if (!hasSharedEncryptionSecret) {
    note = 'No shared SESSION_CLOUD_SECRET, SESSION_ENCRYPTION_KEY, or ADMIN_PASSWORD detected. Inspect will check whether sessions use another key.';
  }

  return {
    configured,
    missingVars,
    sameProjectError,
    oldHost,
    newHost,
    oldScope,
    newScope,
    hasSharedEncryptionSecret,
    encryptionKeySourceNames,
    note,
  };
}

export function isSessionMigrationRunning(): boolean {
  return activeRunPromise !== null;
}

export function getLastSessionMigrationReport(): SessionMigrationReport | null {
  return lastMigrationReport;
}

export function sanitizeReportForApi(raw: any): SessionMigrationReport {
  const rawFailed: Array<{ key: string; reason: string }> = Array.isArray(raw?.failedRows)
    ? raw.failedRows
    : [];
  const MAX_FAILED_SAMPLE = 25;
  const failedRows = rawFailed.slice(0, MAX_FAILED_SAMPLE).map((item) => ({
    key: redactSecrets(String(item?.key || '')),
    reason: redactSecrets(String(item?.reason || 'unknown')),
  }));

  return {
    startedAt: String(raw?.startedAt || new Date().toISOString()),
    mode: sanitizeMigrationMode(raw?.mode || 'inspect'),
    dryRun: Boolean(raw?.dryRun),
    oldHost: redactSecrets(String(raw?.oldHost || '')),
    newHost: redactSecrets(String(raw?.newHost || '')),
    scope: redactSecrets(String(raw?.scope || '')),
    sourceTable: String(raw?.sourceTable || ''),
    fallbackSessionRowsFound: Number(raw?.fallbackSessionRowsFound || 0),
    sourceCount: Number(raw?.sourceCount || 0),
    destCountBefore: Number(raw?.destCountBefore || 0),
    destCountAfter: Number(raw?.destCountAfter || 0),
    pendingUpsertCount:
      typeof raw?.pendingUpsertCount === 'number' ? raw.pendingUpsertCount : undefined,
    uploaded: Number(raw?.uploaded || 0),
    batchesSent: typeof raw?.batchesSent === 'number' ? raw.batchesSent : undefined,
    skippedCount: Number(raw?.skippedCount || 0),
    failedCount: Number(raw?.failedCount || 0),
    failedRowsTruncated: rawFailed.length > MAX_FAILED_SAMPLE,
    reEncryptedCount: Number(raw?.reEncryptedCount || 0),
    keyWarnings: Array.isArray(raw?.keyWarnings)
      ? raw.keyWarnings.map((w: unknown) => redactSecrets(String(w || '')))
      : [],
    failedRows,
    skippedSummary: raw?.skippedSummary && typeof raw.skippedSummary === 'object' ? raw.skippedSummary : {},
    uploadErrors: Array.isArray(raw?.uploadErrors)
      ? raw.uploadErrors.slice(0, 10).map((e: any) => ({
          batch: Number(e?.batch || 0),
          error: redactSecrets(String(e?.error || 'upload_error')),
        }))
      : [],
    verification: raw?.verification || null,
    durationMs: Number(raw?.durationMs || 0),
    ok: Boolean(raw?.ok),
  };
}

export async function executeSessionMigration(
  options: SessionMigrationRunOptions
): Promise<SessionMigrationReport> {
  if (activeRunPromise) {
    const err = new Error('A session migration task is already running. Please wait for it to finish.');
    (err as any).statusCode = 409;
    throw err;
  }

  const mode = sanitizeMigrationMode(options.mode);
  const env = options.env || process.env;
  const status = getSessionMigrationEnvStatus(env);
  if (!status.configured) {
    const err = new Error(status.note);
    (err as any).statusCode = 400;
    throw err;
  }

  const batchSize = Math.max(5, Math.min(100, Math.floor(Number(options.batchSize ?? 25) || 25)));
  const delayMs = Math.max(0, Math.min(2000, Math.floor(Number(options.delayMs ?? 150) || 150)));

  const promise = (async () => {
    const rawReport = await runSessionMigration({
      env,
      mode,
      dryRun: Boolean(options.dryRun),
      reEncryptForNew: Boolean(options.reEncryptForNew),
      batchSize,
      delayMs,
      allScopes: Boolean(options.allScopes),
      includeFallback: options.includeFallback !== false,
    });
    const clean = sanitizeReportForApi(rawReport);
    lastMigrationReport = clean;
    return clean;
  })();

  activeRunPromise = promise;
  try {
    return await promise;
  } finally {
    activeRunPromise = null;
  }
}

export function resetSessionMigrationStateForTests(): void {
  activeRunPromise = null;
  lastMigrationReport = null;
}
