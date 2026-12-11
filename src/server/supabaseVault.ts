/**
 * High-speed Supabase persistence client supporting BOTH:
 *   1. Direct Supabase PostgreSQL URI (`SUPABASE_DB_URL`, `DATABASE_URL`, `POSTGRES_URL`,
 *      or `SUPABASE_URL=postgresql://...`) — auto-runs table migrations on first boot!
 *   2. Supabase HTTPS PostgREST API (`SUPABASE_URL=https://xxx.supabase.co` + `SUPABASE_SERVICE_ROLE_KEY`)
 *      — works over IPv4 & IPv6 with zero port-5432 issues and no 1MB Upstash Redis payload cap.
 *
 * All SQL queries use parameterized placeholders ($1, $2, ...), table names are strictly
 * validated, and credentials stay exclusively in server-side environment variables.
 */
import crypto from 'node:crypto';
import { Pool } from 'pg';

export interface SupabaseVaultConfig {
  mode: 'postgres' | 'rest';
  url: string;
  serviceKey: string;
  postgresUrl: string;
  tableName: string;
  keyWarning?: string | null;
}

export interface SupabaseVaultRow {
  vault_key: string;
  payload: string;
  kind?: string;
  item_count?: number;
  updated_at: number;
}

export interface SupabaseHealthResult {
  configured: boolean;
  connected: boolean;
  mode: 'postgres' | 'rest' | 'none';
  needsTableSetup: boolean;
  migrationsApplied: boolean;
  latencyMs: number | null;
  tableName: string;
  error: string | null;
}

export const DEFAULT_SUPABASE_VAULT_TABLE = 'alix_cloud_vault';
export const SUPABASE_COMMANDS_MIRROR_TABLE = 'alix_custom_commands';
export const SUPABASE_TENANTS_MIRROR_TABLE = 'alix_tenant_accounts';

/**
 * One-click SQL script for Supabase SQL Editor (also auto-executed automatically
 * whenever a PostgreSQL URI is provided via SUPABASE_URL / SUPABASE_DB_URL / DATABASE_URL).
 */
export const SUPABASE_SETUP_SQL = `-- Run once in Supabase -> SQL Editor -> New Query -> Run
CREATE TABLE IF NOT EXISTS public.alix_cloud_vault (
  vault_key TEXT PRIMARY KEY,
  payload TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'vault',
  item_count INTEGER NOT NULL DEFAULT 0,
  updated_at BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_alix_cloud_vault_updated_at
  ON public.alix_cloud_vault (updated_at DESC);

-- Optional readable mirror of custom commands (auto-synced by bot)
CREATE TABLE IF NOT EXISTS public.alix_custom_commands (
  name TEXT PRIMARY KEY,
  category TEXT NOT NULL DEFAULT 'General',
  description TEXT NOT NULL DEFAULT '',
  aliases TEXT NOT NULL DEFAULT '',
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  is_js BOOLEAN NOT NULL DEFAULT FALSE,
  file_name TEXT,
  updated_at BIGINT NOT NULL
);

-- Optional readable mirror of created user accounts & custom bots (auto-synced by bot)
CREATE TABLE IF NOT EXISTS public.alix_tenant_accounts (
  user_id TEXT PRIMARY KEY,
  username TEXT NOT NULL,
  email TEXT NOT NULL,
  bot_name TEXT NOT NULL DEFAULT '',
  custom_slug TEXT NOT NULL DEFAULT '',
  whatsapp_number TEXT NOT NULL DEFAULT '',
  updated_at BIGINT NOT NULL
);

-- Lock tables to service_role (server-only access)
ALTER TABLE public.alix_cloud_vault ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.alix_custom_commands ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.alix_tenant_accounts ENABLE ROW LEVEL SECURITY;
`;

function sanitizeTableName(raw: string | undefined): string {
  const cleaned = String(raw || '').trim();
  if (/^[a-z_][a-z0-9_]{1,60}$/i.test(cleaned)) {
    return cleaned;
  }
  return DEFAULT_SUPABASE_VAULT_TABLE;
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

function isPostgresUri(raw: string | undefined): boolean {
  const v = stripEnvQuotes(raw);
  return /^postgres(?:ql)?:\/\//i.test(v);
}

export function resolveSupabasePostgresUrl(env: NodeJS.ProcessEnv = process.env): string {
  const candidates = [
    env.SUPABASE_DB_URL,
    env.DATABASE_URL,
    env.POSTGRES_URL,
    env.SUPABASE_POSTGRES_URL,
    isPostgresUri(env.SUPABASE_URL) ? env.SUPABASE_URL : '',
  ];
  for (const raw of candidates) {
    const trimmed = stripEnvQuotes(raw);
    if (trimmed && isPostgresUri(trimmed)) {
      return trimmed;
    }
  }
  return '';
}

export function resolveSupabaseServiceKey(env: NodeJS.ProcessEnv = process.env): string {
  const explicitKey = stripEnvQuotes(
    env.SUPABASE_SERVICE_ROLE_KEY ||
      env.SUPABASE_SECRET_KEY ||
      env.SUPABASE_KEY ||
      env.SUPABASE_ANON_KEY ||
      ''
  ).replace(/^Bearer\s+/i, '');
  if (explicitKey) return explicitKey;

  // Deterministic fallback key derived from Postgres URI when using direct Postgres mode
  const pgUri = resolveSupabasePostgresUrl(env);
  if (pgUri) {
    return `sb_pg_${crypto.createHash('sha256').update(pgUri, 'utf8').digest('hex').slice(0, 40)}`;
  }
  return '';
}

export function resolveSupabaseUrl(env: NodeJS.ProcessEnv = process.env): string {
  const raw = stripEnvQuotes(env.SUPABASE_URL || env.NEXT_PUBLIC_SUPABASE_URL || '');
  if (!raw || isPostgresUri(raw)) return '';
  try {
    const parsed = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return '';
    return `${parsed.protocol}//${parsed.host}${parsed.pathname}`.replace(/\/+$/, '');
  } catch {
    return '';
  }
}

/**
 * Detects when a user accidentally pastes Supabase's public `anon` or `sb_publishable_` key
 * instead of `service_role` / `sb_secret_`, which causes RLS to silently return empty rows.
 */
export function detectSupabaseKeyRoleWarning(key: string): string | null {
  const clean = String(key || '').trim();
  if (!clean) return null;
  if (clean.startsWith('sb_publishable_')) {
    return 'You pasted a Supabase publishable (anon) key. Use the service_role / sb_secret_ key in SUPABASE_SERVICE_ROLE_KEY so Row Level Security allows reads & writes.';
  }
  const parts = clean.split('.');
  if (parts.length === 3) {
    try {
      const payloadJson = Buffer.from(parts[1], 'base64url').toString('utf8');
      const payload = JSON.parse(payloadJson) as { role?: string };
      if (payload?.role === 'anon') {
        return 'You pasted the public Supabase "anon" JWT key. Replace SUPABASE_SERVICE_ROLE_KEY with your "service_role" secret key from Supabase Project Settings -> API.';
      }
    } catch {}
  }
  return null;
}

export function isSupabaseConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  const pgUri = resolveSupabasePostgresUrl(env);
  if (pgUri) return true;
  const restUrl = resolveSupabaseUrl(env);
  const restKey = stripEnvQuotes(
    env.SUPABASE_SERVICE_ROLE_KEY ||
      env.SUPABASE_SECRET_KEY ||
      env.SUPABASE_KEY ||
      env.SUPABASE_ANON_KEY ||
      ''
  ).replace(/^Bearer\s+/i, '');
  return Boolean(restUrl && restKey);
}

export function getSupabaseConfig(env: NodeJS.ProcessEnv = process.env): SupabaseVaultConfig | null {
  const tableName = sanitizeTableName(env.SUPABASE_VAULT_TABLE);
  const pgUri = resolveSupabasePostgresUrl(env);
  const restUrl = resolveSupabaseUrl(env);
  const rawRestKey = stripEnvQuotes(
    env.SUPABASE_SERVICE_ROLE_KEY ||
      env.SUPABASE_SECRET_KEY ||
      env.SUPABASE_KEY ||
      env.SUPABASE_ANON_KEY ||
      ''
  ).replace(/^Bearer\s+/i, '');

  // Prefer HTTPS REST when both URL + valid service_role key are configured (works over IPv4 & IPv6),
  // while still allowing pgUri to run automatic table migrations!
  if (restUrl && rawRestKey) {
    return {
      mode: 'rest',
      url: restUrl,
      serviceKey: rawRestKey,
      postgresUrl: pgUri,
      tableName,
      keyWarning: detectSupabaseKeyRoleWarning(rawRestKey),
    };
  }

  if (pgUri) {
    return {
      mode: 'postgres',
      url: '',
      serviceKey: resolveSupabaseServiceKey(env),
      postgresUrl: pgUri,
      tableName,
      keyWarning: null,
    };
  }

  return null;
}

// ==========================================
// DIRECT POSTGRESQL POOL + AUTO-MIGRATIONS
// ==========================================

let cachedPgPool: Pool | null = null;
let cachedPgUri = '';
let pgMigratedForKey = '';

function getPgPool(postgresUrl: string): Pool {
  if (cachedPgPool && cachedPgUri === postgresUrl) {
    return cachedPgPool;
  }
  if (cachedPgPool) {
    void cachedPgPool.end().catch(() => {});
  }
  const isLocal =
    postgresUrl.includes('localhost') ||
    postgresUrl.includes('127.0.0.1') ||
    postgresUrl.includes('sslmode=disable');

  cachedPgPool = new Pool({
    connectionString: postgresUrl,
    ssl: isLocal ? false : { rejectUnauthorized: false },
    max: 5,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
  });
  cachedPgPool.on('error', (err) => {
    console.warn('[SupabasePG:pool]', err?.message || err);
  });
  cachedPgUri = postgresUrl;
  pgMigratedForKey = '';
  return cachedPgPool;
}

export async function closeSupabasePgPool(): Promise<void> {
  if (cachedPgPool) {
    const p = cachedPgPool;
    cachedPgPool = null;
    cachedPgUri = '';
    pgMigratedForKey = '';
    try {
      await p.end();
    } catch {}
  }
}

export async function ensureSupabasePostgresSchema(
  postgresUrl: string,
  tableName = DEFAULT_SUPABASE_VAULT_TABLE
): Promise<boolean> {
  const safeTable = sanitizeTableName(tableName);
  const cacheKey = `${postgresUrl}::${safeTable}`;
  if (pgMigratedForKey === cacheKey) return true;

  const pool = getPgPool(postgresUrl);
  const idxName = `idx_${safeTable}_updated_at`;
  await pool.query(`
    CREATE TABLE IF NOT EXISTS public.${safeTable} (
      vault_key TEXT PRIMARY KEY,
      payload TEXT NOT NULL,
      kind TEXT NOT NULL DEFAULT 'vault',
      item_count INTEGER NOT NULL DEFAULT 0,
      updated_at BIGINT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS ${idxName}
      ON public.${safeTable} (updated_at DESC);
    CREATE TABLE IF NOT EXISTS public.${SUPABASE_COMMANDS_MIRROR_TABLE} (
      name TEXT PRIMARY KEY,
      category TEXT NOT NULL DEFAULT 'General',
      description TEXT NOT NULL DEFAULT '',
      aliases TEXT NOT NULL DEFAULT '',
      enabled BOOLEAN NOT NULL DEFAULT TRUE,
      is_js BOOLEAN NOT NULL DEFAULT FALSE,
      file_name TEXT,
      updated_at BIGINT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS public.${SUPABASE_TENANTS_MIRROR_TABLE} (
      user_id TEXT PRIMARY KEY,
      username TEXT NOT NULL,
      email TEXT NOT NULL,
      bot_name TEXT NOT NULL DEFAULT '',
      custom_slug TEXT NOT NULL DEFAULT '',
      whatsapp_number TEXT NOT NULL DEFAULT '',
      updated_at BIGINT NOT NULL
    );
  `);
  pgMigratedForKey = cacheKey;
  return true;
}

function buildSupabaseHeaders(
  serviceKey: string,
  extra?: Record<string, string>
): Record<string, string> {
  return {
    apikey: serviceKey,
    Authorization: `Bearer ${serviceKey}`,
    Accept: 'application/json',
    ...extra,
  };
}

export function isSupabaseMissingTableError(status: number, bodyText: string): boolean {
  const lower = String(bodyText || '').toLowerCase();
  if (
    lower.includes('pgrst205') ||
    lower.includes('42p01') ||
    lower.includes('could not find the table') ||
    lower.includes('does not exist')
  ) {
    return true;
  }
  // Only treat HTTP 404 as missing table when PostgREST explicitly references the table/schema cache
  return status === 404 && (lower.includes('schema cache') || lower.includes('relation "'));
}

export function isSupabaseRlsError(status: number, bodyText: string): boolean {
  const lower = String(bodyText || '').toLowerCase();
  return (
    (status === 401 || status === 403) &&
    (lower.includes('42501') || lower.includes('row-level security'))
  );
}

export async function supabaseGetVaultPayload(
  vaultKey: string,
  env: NodeJS.ProcessEnv = process.env,
  timeoutMs = 10_000
): Promise<{ payload: string | null; needsTableSetup: boolean }> {
  const cfg = getSupabaseConfig(env);
  if (!cfg) {
    throw new Error('Supabase is not configured');
  }

  // Mode 1: Direct PostgreSQL URI (auto-runs table migration before reading!)
  if (cfg.mode === 'postgres') {
    await ensureSupabasePostgresSchema(cfg.postgresUrl, cfg.tableName);
    const pool = getPgPool(cfg.postgresUrl);
    const result = await pool.query<{ payload: string }>(
      `SELECT payload FROM public.${cfg.tableName} WHERE vault_key = $1 LIMIT 1`,
      [vaultKey]
    );
    const first = result.rows[0];
    return {
      payload: typeof first?.payload === 'string' ? first.payload : null,
      needsTableSetup: false,
    };
  }

  // Mode 2: Supabase HTTPS PostgREST
  if (cfg.keyWarning) {
    throw new Error(cfg.keyWarning);
  }

  const endpoint = `${cfg.url}/rest/v1/${encodeURIComponent(cfg.tableName)}?vault_key=eq.${encodeURIComponent(
    vaultKey
  )}&select=payload,updated_at&limit=1`;

  const res = await fetch(endpoint, {
    method: 'GET',
    headers: buildSupabaseHeaders(cfg.serviceKey),
    signal: AbortSignal.timeout(timeoutMs),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    if (isSupabaseMissingTableError(res.status, errText)) {
      // If a Postgres URI is ALSO configured alongside REST, auto-run the migration and retry once!
      if (cfg.postgresUrl) {
        try {
          await ensureSupabasePostgresSchema(cfg.postgresUrl, cfg.tableName);
          const retryRes = await fetch(endpoint, {
            method: 'GET',
            headers: buildSupabaseHeaders(cfg.serviceKey),
            signal: AbortSignal.timeout(timeoutMs),
          });
          if (retryRes.ok) {
            const retryRows = (await retryRes.json()) as Array<{ payload?: string | null }>;
            return {
              payload: typeof retryRows?.[0]?.payload === 'string' ? retryRows[0].payload : null,
              needsTableSetup: false,
            };
          }
        } catch {}
      }
      return { payload: null, needsTableSetup: true };
    }
    throw new Error(`Supabase GET failed (${res.status}): ${errText.slice(0, 140)}`);
  }

  const rows = (await res.json()) as Array<{ payload?: string | null }>;
  const first = Array.isArray(rows) && rows.length > 0 ? rows[0] : null;
  return {
    payload: typeof first?.payload === 'string' ? first.payload : null,
    needsTableSetup: false,
  };
}

export async function supabaseUpsertVaultPayload(
  vaultKey: string,
  payload: string,
  meta: { kind?: string; itemCount?: number; updatedAt?: number } = {},
  env: NodeJS.ProcessEnv = process.env,
  timeoutMs = 12_000
): Promise<{ ok: boolean; needsTableSetup: boolean; error?: string }> {
  const cfg = getSupabaseConfig(env);
  if (!cfg) {
    return { ok: false, needsTableSetup: false, error: 'Supabase is not configured' };
  }

  const kind = meta.kind || 'vault';
  const itemCount = Number.isFinite(meta.itemCount) ? Math.max(0, Math.floor(meta.itemCount!)) : 0;
  const updatedAt = meta.updatedAt || Date.now();

  // Mode 1: Direct PostgreSQL URI (auto-creates table if missing, atomic UPSERT)
  if (cfg.mode === 'postgres') {
    try {
      await ensureSupabasePostgresSchema(cfg.postgresUrl, cfg.tableName);
      const pool = getPgPool(cfg.postgresUrl);
      await pool.query(
        `INSERT INTO public.${cfg.tableName} (vault_key, payload, kind, item_count, updated_at)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (vault_key) DO UPDATE SET
           payload = EXCLUDED.payload,
           kind = EXCLUDED.kind,
           item_count = EXCLUDED.item_count,
           updated_at = EXCLUDED.updated_at`,
        [vaultKey, payload, kind, itemCount, updatedAt]
      );
      return { ok: true, needsTableSetup: false };
    } catch (err: any) {
      return {
        ok: false,
        needsTableSetup: false,
        error: `Supabase PostgreSQL UPSERT failed: ${err?.message || 'Unknown error'}`,
      };
    }
  }

  // Mode 2: Supabase HTTPS PostgREST
  if (cfg.keyWarning) {
    return { ok: false, needsTableSetup: false, error: cfg.keyWarning };
  }

  const endpoint = `${cfg.url}/rest/v1/${encodeURIComponent(cfg.tableName)}?on_conflict=vault_key`;
  const row: SupabaseVaultRow = {
    vault_key: vaultKey,
    payload,
    kind,
    item_count: itemCount,
    updated_at: updatedAt,
  };

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: buildSupabaseHeaders(cfg.serviceKey, {
      'Content-Type': 'application/json',
      Prefer: 'resolution=merge-duplicates,return=minimal',
    }),
    body: JSON.stringify([row]),
    signal: AbortSignal.timeout(timeoutMs),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    if (isSupabaseRlsError(res.status, errText)) {
      return {
        ok: false,
        needsTableSetup: false,
        error:
          'Supabase blocked write via Row Level Security (42501). Make sure SUPABASE_SERVICE_ROLE_KEY contains your service_role / sb_secret_ key (not the public anon key).',
      };
    }
    if (isSupabaseMissingTableError(res.status, errText)) {
      if (cfg.postgresUrl) {
        try {
          await ensureSupabasePostgresSchema(cfg.postgresUrl, cfg.tableName);
          const retry = await fetch(endpoint, {
            method: 'POST',
            headers: buildSupabaseHeaders(cfg.serviceKey, {
              'Content-Type': 'application/json',
              Prefer: 'resolution=merge-duplicates,return=minimal',
            }),
            body: JSON.stringify([row]),
            signal: AbortSignal.timeout(timeoutMs),
          });
          if (retry.ok) return { ok: true, needsTableSetup: false };
        } catch {}
      }
      return {
        ok: false,
        needsTableSetup: true,
        error: `Supabase table "${cfg.tableName}" not found — run the Setup SQL in Supabase SQL Editor once (or set SUPABASE_DB_URL for auto-migration).`,
      };
    }
    return {
      ok: false,
      needsTableSetup: false,
      error: `Supabase UPSERT failed (${res.status}): ${errText.slice(0, 140)}`,
    };
  }

  return { ok: true, needsTableSetup: false };
}

/**
 * Best-effort async mirror of custom commands into `alix_custom_commands` so the
 * owner can browse all saved custom commands right inside Supabase Table Editor.
 */
export async function mirrorCustomCommandsToSupabase(
  commands: Array<{
    name: string;
    category?: string;
    description?: string;
    aliases?: string;
    enabled?: number;
    is_js?: number;
    file_name?: string | null;
    updated_at?: number;
  }>,
  env: NodeJS.ProcessEnv = process.env
): Promise<boolean> {
  const cfg = getSupabaseConfig(env);
  if (!cfg || !Array.isArray(commands) || commands.length === 0) return false;

  try {
    const rows = commands
      .filter((c) => c && typeof c.name === 'string' && c.name.trim())
      .map((c) => ({
        name: c.name.trim().toLowerCase(),
        category: String(c.category || 'General'),
        description: String(c.description || '').slice(0, 500),
        aliases: String(c.aliases || '').slice(0, 500),
        enabled: c.enabled !== 0,
        is_js: Boolean(c.is_js),
        file_name: c.file_name ? String(c.file_name) : null,
        updated_at: Number(c.updated_at || Date.now()),
      }));
    if (rows.length === 0) return false;

    if (cfg.mode === 'postgres') {
      await ensureSupabasePostgresSchema(cfg.postgresUrl, cfg.tableName);
      const pool = getPgPool(cfg.postgresUrl);
      for (const r of rows) {
        await pool.query(
          `INSERT INTO public.${SUPABASE_COMMANDS_MIRROR_TABLE}
             (name, category, description, aliases, enabled, is_js, file_name, updated_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
           ON CONFLICT (name) DO UPDATE SET
             category = EXCLUDED.category,
             description = EXCLUDED.description,
             aliases = EXCLUDED.aliases,
             enabled = EXCLUDED.enabled,
             is_js = EXCLUDED.is_js,
             file_name = EXCLUDED.file_name,
             updated_at = EXCLUDED.updated_at`,
          [r.name, r.category, r.description, r.aliases, r.enabled, r.is_js, r.file_name, r.updated_at]
        );
      }
      return true;
    }

    const endpoint = `${cfg.url}/rest/v1/${encodeURIComponent(
      SUPABASE_COMMANDS_MIRROR_TABLE
    )}?on_conflict=name`;
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: buildSupabaseHeaders(cfg.serviceKey, {
        'Content-Type': 'application/json',
        Prefer: 'resolution=merge-duplicates,return=minimal',
      }),
      body: JSON.stringify(rows),
      signal: AbortSignal.timeout(8000),
    });
    return res.ok;
  } catch {
    return false;
  }
}

/**
 * Best-effort async mirror of created user accounts & custom bots into `alix_tenant_accounts`
 * so the owner can inspect users & created bots directly in Supabase Table Editor.
 */
export async function mirrorTenantAccountsToSupabase(
  tenantSnapshotJson: string | null | undefined,
  env: NodeJS.ProcessEnv = process.env
): Promise<boolean> {
  const cfg = getSupabaseConfig(env);
  if (!cfg || !tenantSnapshotJson) return false;

  try {
    const parsed = JSON.parse(tenantSnapshotJson) as {
      users?: Array<{ id?: string; username?: string; email?: string; updated_at?: number }>;
      configs?: Array<{
        user_id?: string;
        bot_name?: string;
        custom_slug?: string;
        whatsapp_number?: string;
        updated_at?: number;
      }>;
    };
    const users = Array.isArray(parsed?.users) ? parsed.users : [];
    if (users.length === 0) return false;

    const cfgByUser = new Map<
      string,
      { bot_name?: string; custom_slug?: string; whatsapp_number?: string; updated_at?: number }
    >();
    for (const c of Array.isArray(parsed?.configs) ? parsed.configs : []) {
      if (c?.user_id) cfgByUser.set(c.user_id, c);
    }

    const rows = users
      .filter((u) => u?.id && u?.username)
      .map((u) => {
        const botCfg = cfgByUser.get(u.id!);
        return {
          user_id: String(u.id),
          username: String(u.username),
          email: String(u.email || ''),
          bot_name: String(botCfg?.bot_name || ''),
          custom_slug: String(botCfg?.custom_slug || ''),
          whatsapp_number: String(botCfg?.whatsapp_number || ''),
          updated_at: Number(Math.max(u.updated_at || 0, botCfg?.updated_at || 0) || Date.now()),
        };
      });
    if (rows.length === 0) return false;

    if (cfg.mode === 'postgres') {
      await ensureSupabasePostgresSchema(cfg.postgresUrl, cfg.tableName);
      const pool = getPgPool(cfg.postgresUrl);
      for (const r of rows) {
        await pool.query(
          `INSERT INTO public.${SUPABASE_TENANTS_MIRROR_TABLE}
             (user_id, username, email, bot_name, custom_slug, whatsapp_number, updated_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7)
           ON CONFLICT (user_id) DO UPDATE SET
             username = EXCLUDED.username,
             email = EXCLUDED.email,
             bot_name = EXCLUDED.bot_name,
             custom_slug = EXCLUDED.custom_slug,
             whatsapp_number = EXCLUDED.whatsapp_number,
             updated_at = EXCLUDED.updated_at`,
          [r.user_id, r.username, r.email, r.bot_name, r.custom_slug, r.whatsapp_number, r.updated_at]
        );
      }
      return true;
    }

    const endpoint = `${cfg.url}/rest/v1/${encodeURIComponent(
      SUPABASE_TENANTS_MIRROR_TABLE
    )}?on_conflict=user_id`;
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: buildSupabaseHeaders(cfg.serviceKey, {
        'Content-Type': 'application/json',
        Prefer: 'resolution=merge-duplicates,return=minimal',
      }),
      body: JSON.stringify(rows),
      signal: AbortSignal.timeout(8000),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function testSupabaseVaultConnection(
  env: NodeJS.ProcessEnv = process.env
): Promise<SupabaseHealthResult> {
  const cfg = getSupabaseConfig(env);
  if (!cfg) {
    return {
      configured: false,
      connected: false,
      mode: 'none',
      needsTableSetup: false,
      migrationsApplied: false,
      latencyMs: null,
      tableName: DEFAULT_SUPABASE_VAULT_TABLE,
      error: 'Set SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY (or SUPABASE_DB_URL / DATABASE_URL).',
    };
  }

  const startedAt = Date.now();

  // Direct PostgreSQL connection + auto-migration
  if (cfg.mode === 'postgres') {
    try {
      await ensureSupabasePostgresSchema(cfg.postgresUrl, cfg.tableName);
      const pool = getPgPool(cfg.postgresUrl);
      await pool.query(`SELECT 1 FROM public.${cfg.tableName} LIMIT 1`);
      return {
        configured: true,
        connected: true,
        mode: 'postgres',
        needsTableSetup: false,
        migrationsApplied: true,
        latencyMs: Date.now() - startedAt,
        tableName: cfg.tableName,
        error: null,
      };
    } catch (err: any) {
      return {
        configured: true,
        connected: false,
        mode: 'postgres',
        needsTableSetup: false,
        migrationsApplied: false,
        latencyMs: Date.now() - startedAt,
        tableName: cfg.tableName,
        error: err?.message || 'Could not connect to Supabase PostgreSQL URI',
      };
    }
  }

  // REST mode key validation
  if (cfg.keyWarning) {
    return {
      configured: true,
      connected: false,
      mode: 'rest',
      needsTableSetup: false,
      migrationsApplied: false,
      latencyMs: Date.now() - startedAt,
      tableName: cfg.tableName,
      error: cfg.keyWarning,
    };
  }

  try {
    if (cfg.postgresUrl) {
      try {
        await ensureSupabasePostgresSchema(cfg.postgresUrl, cfg.tableName);
      } catch {}
    }
    const endpoint = `${cfg.url}/rest/v1/${encodeURIComponent(cfg.tableName)}?select=vault_key&limit=1`;
    const res = await fetch(endpoint, {
      method: 'GET',
      headers: buildSupabaseHeaders(cfg.serviceKey),
      signal: AbortSignal.timeout(8000),
    });
    const latencyMs = Date.now() - startedAt;
    if (res.ok) {
      return {
        configured: true,
        connected: true,
        mode: 'rest',
        needsTableSetup: false,
        migrationsApplied: true,
        latencyMs,
        tableName: cfg.tableName,
        error: null,
      };
    }
    const errText = await res.text().catch(() => '');
    if (isSupabaseMissingTableError(res.status, errText)) {
      return {
        configured: true,
        connected: true,
        mode: 'rest',
        needsTableSetup: true,
        migrationsApplied: false,
        latencyMs,
        tableName: cfg.tableName,
        error: `Connected to Supabase, but table "${cfg.tableName}" does not exist yet. Run the 1-click Setup SQL in Supabase SQL Editor (or add SUPABASE_DB_URL for auto-migration).`,
      };
    }
    return {
      configured: true,
      connected: false,
      mode: 'rest',
      needsTableSetup: false,
      migrationsApplied: false,
      latencyMs,
      tableName: cfg.tableName,
      error: `Supabase check failed (HTTP ${res.status}): ${errText.slice(0, 140)}`,
    };
  } catch (err: any) {
    return {
      configured: true,
      connected: false,
      mode: 'rest',
      needsTableSetup: false,
      migrationsApplied: false,
      latencyMs: Date.now() - startedAt,
      tableName: cfg.tableName,
      error: err?.message || 'Could not reach Supabase',
    };
  }
}
