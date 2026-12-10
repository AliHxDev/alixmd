/**
 * High-speed, zero-dependency Supabase PostgREST client for persistent encrypted
 * Cloud Vault storage (sessions, custom commands, settings, worker vaults, and
 * multi-tenant accounts/bots) plus readable mirror tables in Supabase Dashboard.
 *
 * Uses HTTPS PostgREST (`SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY`) so it works
 * seamlessly over IPv4 & IPv6 on Heroku Eco, Render, Railway, VPS, and Cloud Run
 * with zero connection-pooler/IPv6 failures and no 1MB Upstash Redis payload cap.
 */

export interface SupabaseVaultConfig {
  url: string;
  serviceKey: string;
  tableName: string;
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
  needsTableSetup: boolean;
  latencyMs: number | null;
  tableName: string;
  error: string | null;
}

export const DEFAULT_SUPABASE_VAULT_TABLE = 'alix_cloud_vault';
export const SUPABASE_COMMANDS_MIRROR_TABLE = 'alix_custom_commands';
export const SUPABASE_TENANTS_MIRROR_TABLE = 'alix_tenant_accounts';

/**
 * One-click SQL script for Supabase SQL Editor.
 * Creates the primary `alix_cloud_vault` table (required) plus readable mirror
 * tables for custom commands & created bot accounts so the owner can also inspect
 * them directly inside Supabase Table Editor.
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

export function resolveSupabaseServiceKey(env: NodeJS.ProcessEnv = process.env): string {
  return (
    env.SUPABASE_SERVICE_ROLE_KEY ||
    env.SUPABASE_SECRET_KEY ||
    env.SUPABASE_KEY ||
    env.SUPABASE_ANON_KEY ||
    ''
  ).trim();
}

export function resolveSupabaseUrl(env: NodeJS.ProcessEnv = process.env): string {
  const raw = (env.SUPABASE_URL || env.NEXT_PUBLIC_SUPABASE_URL || '').trim();
  if (!raw) return '';
  try {
    const parsed = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return '';
    return `${parsed.protocol}//${parsed.host}${parsed.pathname}`.replace(/\/+$/, '');
  } catch {
    return '';
  }
}

export function isSupabaseConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(resolveSupabaseUrl(env) && resolveSupabaseServiceKey(env));
}

export function getSupabaseConfig(env: NodeJS.ProcessEnv = process.env): SupabaseVaultConfig | null {
  const url = resolveSupabaseUrl(env);
  const serviceKey = resolveSupabaseServiceKey(env);
  if (!url || !serviceKey) return null;
  return {
    url,
    serviceKey,
    tableName: sanitizeTableName(env.SUPABASE_VAULT_TABLE),
  };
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
  return (
    status === 404 ||
    lower.includes('pgrst205') ||
    lower.includes('42p01') ||
    lower.includes('could not find the table') ||
    lower.includes('does not exist')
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

  const endpoint = `${cfg.url}/rest/v1/${encodeURIComponent(cfg.tableName)}?on_conflict=vault_key`;
  const row: SupabaseVaultRow = {
    vault_key: vaultKey,
    payload,
    kind: meta.kind || 'vault',
    item_count: Number.isFinite(meta.itemCount) ? Math.max(0, Math.floor(meta.itemCount!)) : 0,
    updated_at: meta.updatedAt || Date.now(),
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
    if (isSupabaseMissingTableError(res.status, errText)) {
      return {
        ok: false,
        needsTableSetup: true,
        error: `Supabase table "${cfg.tableName}" not found — run the Setup SQL in Supabase SQL Editor once.`,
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
 * Never throws or blocks primary vault persistence if the optional table isn't created.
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

    const cfgByUser = new Map<string, { bot_name?: string; custom_slug?: string; whatsapp_number?: string; updated_at?: number }>();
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
      needsTableSetup: false,
      latencyMs: null,
      tableName: DEFAULT_SUPABASE_VAULT_TABLE,
      error: 'SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are not set.',
    };
  }

  const startedAt = Date.now();
  try {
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
        needsTableSetup: false,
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
        needsTableSetup: true,
        latencyMs,
        tableName: cfg.tableName,
        error: `Connected to Supabase, but table "${cfg.tableName}" does not exist yet. Run the 1-click Setup SQL in Supabase SQL Editor.`,
      };
    }
    return {
      configured: true,
      connected: false,
      needsTableSetup: false,
      latencyMs,
      tableName: cfg.tableName,
      error: `Supabase check failed (HTTP ${res.status}): ${errText.slice(0, 140)}`,
    };
  } catch (err: any) {
    return {
      configured: true,
      connected: false,
      needsTableSetup: false,
      latencyMs: Date.now() - startedAt,
      tableName: cfg.tableName,
      error: err?.message || 'Could not reach Supabase',
    };
  }
}
