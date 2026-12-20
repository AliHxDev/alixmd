/**
 * Hybrid Supabase Persistence Store for Multi-Tenant Bot Creator Accounts & Added Heroku Servers.
 *
 * Division of responsibilities in Hybrid Architecture:
 *   - Supabase (PostgreSQL via `pg` AND/OR HTTPS REST via `SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY`):
 *       1. Bot Creator Accounts (`alix_bot_accounts_vault` + readable `alix_bot_creator_users` rows):
 *          accounts, credentials, plans, bot configs, themes/logos, paired phone bindings, login sessions.
 *       2. Added Heroku Servers (`alix_cluster_servers`):
 *          configured worker server URLs, routing strategy, primary node URL.
 *   - GitHub Private Repository (`GITHUB_TOKEN` + `GITHUB_BACKUP_REPO`):
 *       All Baileys WhatsApp auth sessions (primary + secondary + workers), `autovv`/`antilink`/
 *       `antisticker`/`autostatus` settings, group schedules, custom commands, auto-joins, and mirror backup.
 *
 * Guarantees:
 *   - Auto-creates required PostgreSQL tables automatically when `DATABASE_URL` / `SUPABASE_DB_URL` is set.
 *   - HTTPS REST automatic failover when `SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY` are set (avoids IPv6 issues).
 *   - Read-Before-Write non-destructive merge guarantees an empty/fresh Heroku dyno NEVER wipes saved accounts or servers.
 *   - Parameterized queries & sanitized error messages (never leaks DB passwords or API keys).
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import dns from 'node:dns';
import net from 'node:net';
import http from 'node:http';
import https from 'node:https';
import { Pool, type PoolConfig } from 'pg';

try {
  if (typeof dns.setDefaultResultOrder === 'function') {
    dns.setDefaultResultOrder('ipv4first');
  }
  if (typeof (net as any).setDefaultAutoSelectFamily === 'function') {
    (net as any).setDefaultAutoSelectFamily(false);
  }
} catch {}
import {
  mergeTenantPlatformSnapshotJson,
  countTenantUsersInSnapshot,
} from './tenantSnapshotMerge.ts';
import type {
  VaultSessionEntry,
  VaultAutoJoinEntry,
  VaultCommandEntry,
  VaultCategoryEntry,
} from './sessionCloudSync.ts';

export const DEFAULT_SUPABASE_SCOPE = 'primary';

export type SupabaseBotStateKey =
  | 'bot_settings'
  | 'commands_snapshot'
  | 'auto_joins'
  | 'migration_state';

export interface SupabaseBotSettingsState {
  botSettings: Record<string, string>;
  settingTimestamps?: Record<string, number>;
  ownerUrl?: string | null;
  ownerAppName?: string | null;
  knownWorkerUrls?: string[];
  updatedAt: number;
}

export interface SupabaseCommandsState {
  customCommands: VaultCommandEntry[];
  deletedBuiltInCommands: string[];
  deletedCustomCommands?: Array<{ name: string; deletedAt?: number }>;
  deletedCategories?: Array<{ name: string; deletedAt?: number }>;
  customCategories: VaultCategoryEntry[];
  updatedAt: number;
}

export interface SupabaseAutoJoinsState {
  autoJoins: VaultAutoJoinEntry[];
  updatedAt: number;
}

export interface SupabaseMigrationState {
  githubVaultMigratedV1: boolean;
  migratedAt: number;
  sessionCount?: number;
  workerCount?: number;
  updatedAt: number;
}

export const SUPABASE_SETUP_SQL = `-- Run once in your Supabase SQL Editor (Dashboard -> SQL Editor -> New Query -> Run):
CREATE TABLE IF NOT EXISTS public.alix_wa_sessions (
  scope TEXT NOT NULL DEFAULT 'primary',
  node_scope TEXT NOT NULL DEFAULT 'primary',
  phone TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'secondary',
  user_jid TEXT NOT NULL DEFAULT '',
  payload_enc TEXT NOT NULL,
  updated_at BIGINT NOT NULL,
  PRIMARY KEY (scope, node_scope, phone)
);

CREATE INDEX IF NOT EXISTS idx_alix_wa_sessions_scope_updated
  ON public.alix_wa_sessions (scope, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_alix_wa_sessions_scope_node
  ON public.alix_wa_sessions (scope, node_scope);

CREATE TABLE IF NOT EXISTS public.alix_bot_state (
  scope TEXT NOT NULL DEFAULT 'primary',
  state_key TEXT NOT NULL,
  payload_enc TEXT NOT NULL,
  updated_at BIGINT NOT NULL,
  PRIMARY KEY (scope, state_key)
);

CREATE TABLE IF NOT EXISTS public.alix_bot_accounts_vault (
  scope TEXT PRIMARY KEY,
  snapshot_json TEXT NOT NULL,
  user_count INTEGER NOT NULL DEFAULT 0,
  updated_at BIGINT NOT NULL,
  writer_node TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS public.alix_bot_creator_users (
  id TEXT PRIMARY KEY,
  scope TEXT NOT NULL DEFAULT 'primary',
  username TEXT NOT NULL,
  email TEXT NOT NULL,
  bot_name TEXT NOT NULL DEFAULT '',
  custom_slug TEXT NOT NULL DEFAULT '',
  whatsapp_number TEXT NOT NULL DEFAULT '',
  paired_phones_json TEXT NOT NULL DEFAULT '[]',
  plan_tier TEXT NOT NULL DEFAULT 'free',
  connection_status TEXT NOT NULL DEFAULT 'disconnected',
  routed_node TEXT NOT NULL DEFAULT '',
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_alix_bot_creator_scope
  ON public.alix_bot_creator_users (scope);

CREATE INDEX IF NOT EXISTS idx_alix_bot_creator_slug
  ON public.alix_bot_creator_users (custom_slug);

CREATE INDEX IF NOT EXISTS idx_alix_bot_creator_phone
  ON public.alix_bot_creator_users (whatsapp_number);

CREATE TABLE IF NOT EXISTS public.alix_cluster_servers (
  scope TEXT PRIMARY KEY,
  worker_urls_json TEXT NOT NULL DEFAULT '[]',
  strategy TEXT NOT NULL DEFAULT 'least_loaded',
  primary_url TEXT NOT NULL DEFAULT '',
  explicit_empty BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at BIGINT NOT NULL
);
`;

export interface SupabaseVaultConfig {
  configured: boolean;
  mode: 'postgres+rest' | 'postgres' | 'rest' | 'none';
  dbUrl: string | null;
  restUrl: string | null;
  serviceRoleKey: string | null;
  scope: string;
  hostLabel: string | null;
}

export interface SupabaseClusterServersState {
  workerUrls: string[];
  strategy: 'least_loaded' | 'fill_local_first';
  primaryUrl: string;
  explicitEmpty?: boolean;
  updatedAt: number;
}

export interface NormalizedBotCreatorRow {
  id: string;
  scope: string;
  username: string;
  email: string;
  bot_name: string;
  custom_slug: string;
  whatsapp_number: string;
  paired_phones_json: string;
  plan_tier: string;
  connection_status: string;
  routed_node: string;
  created_at: number;
  updated_at: number;
}

export interface SupabaseVaultStatus {
  configured: boolean;
  connected: boolean;
  mode: 'postgres+rest' | 'postgres' | 'rest' | 'none';
  scope: string;
  hostLabel: string | null;
  lastAccountsPushAt: number | null;
  lastAccountsPullAt: number | null;
  lastServersPushAt: number | null;
  lastServersPullAt: number | null;
  accountCount: number;
  serverCount: number;
  incrementalStoreActive: boolean;
  incrementalFallbackMode?: boolean;
  incrementalSessionCount: number;
  lastIncrementalSyncAt: number | null;
  lastError: string | null;
  needsSqlSetup: boolean;
}

export interface SupabaseHealthProbeResult extends SupabaseVaultStatus {
  connected: boolean;
  latencyMs: number | null;
  tablesReady: boolean;
  setupSql: string | null;
}

function stripQuotes(raw: string | undefined | null): string {
  const s = String(raw || '')
    .replace(/[\r\n\t\u200B-\u200D\uFEFF]+/g, '')
    .trim();
  if (
    s.length >= 2 &&
    ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'")))
  ) {
    return s.slice(1, -1).trim();
  }
  return s;
}

export function normalizeSupabaseRestUrl(raw: string | undefined | null): string | null {
  let clean = stripQuotes(raw);
  if (!clean) return null;
  if (!/^https?:\/\//i.test(clean)) {
    const lower = clean.toLowerCase();
    const isLocal = lower.startsWith('localhost') || lower.startsWith('127.0.0.1');
    clean = `${isLocal ? 'http' : 'https'}://${clean}`;
  }
  try {
    const parsed = new URL(clean);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    if (
      !parsed.hostname ||
      parsed.hostname.endsWith('.') ||
      (!parsed.hostname.includes('.') && parsed.hostname !== 'localhost')
    ) {
      return null;
    }
    const cleanPath = parsed.pathname
      .replace(/\/+(rest|auth|storage|graphql)\/v1\/?.*$/i, '')
      .replace(/\/+$/, '');
    return `${parsed.origin}${cleanPath}`.replace(/\/+$/, '');
  } catch {
    return null;
  }
}

export function normalizeSupabaseApiKey(raw: string | undefined | null): string | null {
  const clean = stripQuotes(raw)
    .replace(/^Bearer\s+/i, '')
    .trim();
  return clean || null;
}

/**
 * Supabase's modern API keys (`sb_secret_...` / `sb_publishable_...`) are opaque tokens,
 * NOT JWTs. Passing them in `Authorization: Bearer` triggers HTTP 401 / invalid JWT errors.
 */
export function isModernSupabaseApiKey(apiKey: string | null | undefined): boolean {
  const clean = normalizeSupabaseApiKey(apiKey);
  return Boolean(clean && /^sb_(secret|publishable)_/i.test(clean));
}

export function buildSupabaseRestHeaders(
  apiKey: string,
  extraHeaders?: HeadersInit,
  options?: { includeContentType?: boolean }
): Record<string, string> {
  const cleanKey = normalizeSupabaseApiKey(apiKey) || apiKey.trim();
  const headers: Record<string, string> = {
    apikey: cleanKey,
  };
  if (options?.includeContentType !== false) {
    headers['Content-Type'] = 'application/json';
  }
  if (!isModernSupabaseApiKey(cleanKey)) {
    headers.Authorization = `Bearer ${cleanKey}`;
  }
  if (extraHeaders) {
    if (extraHeaders instanceof Headers) {
      extraHeaders.forEach((value, key) => {
        headers[key] = value;
      });
    } else if (Array.isArray(extraHeaders)) {
      for (const [key, value] of extraHeaders) {
        headers[key] = value;
      }
    } else {
      Object.assign(headers, extraHeaders);
    }
  }
  return headers;
}

export function formatSupabaseRestError(
  status: number,
  rawBody: string,
  apiKey?: string | null
): string {
  const cleanKey = normalizeSupabaseApiKey(apiKey);
  const trimmed = String(rawBody || '').trim();
  let detail = '';
  if (trimmed) {
    try {
      const parsed = JSON.parse(trimmed);
      const parts = [parsed?.message, parsed?.error_description, parsed?.hint]
        .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
        .map((v) => v.trim());
      if (parts.length > 0) {
        detail = parts.join(' — ');
      }
    } catch {
      if (!/^<!doctype|<html/i.test(trimmed)) {
        detail = trimmed;
      }
    }
  }

  if (status === 401 && cleanKey && /^sb_publishable_/i.test(cleanKey)) {
    return sanitizeSupabaseError(
      'HTTP 401: Publishable key cannot access admin tables — paste your Supabase Secret key (sb_secret_...) or legacy service_role key.'
    );
  }
  if (status === 401) {
    return sanitizeSupabaseError(
      detail
        ? `HTTP 401 Unauthorized: ${detail}`
        : 'HTTP 401 Unauthorized: Verify your Supabase Secret (sb_secret_...) or legacy service_role API key.'
    );
  }
  if (status === 403) {
    return sanitizeSupabaseError(
      detail
        ? `HTTP 403 Forbidden: ${detail}`
        : 'HTTP 403 Forbidden: Use the Secret (sb_secret_...) or service_role key with full server access.'
    );
  }
  return sanitizeSupabaseError(detail || `Supabase REST HTTP ${status}`);
}

export function isSupabaseTimeoutOrNetworkError(err: unknown): boolean {
  if (!err) return false;
  const name = String((err as any)?.name || '');
  const code = String((err as any)?.code || (err as any)?.cause?.code || '');
  const msg = String((err as any)?.message || err || '');
  return (
    name === 'TimeoutError' ||
    name === 'AbortError' ||
    /ETIMEDOUT|ECONNRESET|ECONNREFUSED|EAI_AGAIN|ENOTFOUND|ENETUNREACH|EHOSTUNREACH|UND_ERR_CONNECT_TIMEOUT|UND_ERR_HEADERS_TIMEOUT|UND_ERR_BODY_TIMEOUT|UND_ERR_SOCKET/i.test(
      code
    ) ||
    /timeout|timed out|aborted due to timeout|fetch failed|socket hang up|EAI_AGAIN|ENETUNREACH|ECONNRESET/i.test(
      msg
    )
  );
}

const SUPABASE_DNS_CACHE = new Map<string, { ips: string[]; expiresAt: number }>();
const SUPABASE_PUBLIC_RESOLVER = (() => {
  try {
    const r = new dns.promises.Resolver({ timeout: 1500, tries: 1 });
    r.setServers(['1.1.1.1', '8.8.8.8']);
    return r;
  } catch {
    return null;
  }
})();

export async function resolveSupabaseIpv4Addresses(
  hostname: string,
  timeoutMs = 2_000
): Promise<string[]> {
  const cleanHost = String(hostname || '').trim().toLowerCase();
  if (!cleanHost || cleanHost === 'localhost' || net.isIP(cleanHost)) {
    return [];
  }
  const now = Date.now();
  const cached = SUPABASE_DNS_CACHE.get(cleanHost);
  if (cached && cached.expiresAt > now && cached.ips.length > 0) {
    return cached.ips;
  }

  const raceTimeout = <T>(p: Promise<T>, ms: number): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('DNS timeout')), Math.max(400, ms));
      if (t.unref) t.unref();
      p.then(
        (v) => {
          clearTimeout(t);
          resolve(v);
        },
        (e) => {
          clearTimeout(t);
          reject(e);
        }
      );
    });

  // 1. Try OS c-ares DNS (non-blocking, bypasses libuv dns.lookup threadpool)
  try {
    const ips = await raceTimeout(dns.promises.resolve4(cleanHost), Math.min(timeoutMs, 1_500));
    const valid = Array.from(new Set(ips.filter((ip) => net.isIPv4(ip))));
    if (valid.length > 0) {
      SUPABASE_DNS_CACHE.set(cleanHost, { ips: valid, expiresAt: now + 5 * 60_000 });
      return valid;
    }
  } catch {
    // Fall through to public DNS resolver
  }

  // 2. Fallback to direct Cloudflare/Google UDP DNS (helps if container /etc/resolv.conf stalls)
  if (SUPABASE_PUBLIC_RESOLVER) {
    try {
      const ips = await raceTimeout(
        SUPABASE_PUBLIC_RESOLVER.resolve4(cleanHost),
        Math.min(timeoutMs, 1_800)
      );
      const valid = Array.from(new Set(ips.filter((ip) => net.isIPv4(ip))));
      if (valid.length > 0) {
        SUPABASE_DNS_CACHE.set(cleanHost, { ips: valid, expiresAt: now + 5 * 60_000 });
        return valid;
      }
    } catch {
      // Fall through to empty list (caller uses OS lookup)
    }
  }

  return [];
}

function performSingleNodeHttpRequest(
  parsed: URL,
  init: RequestInit | undefined,
  options: { timeoutMs: number; family?: 4 | 6; connectIp?: string; abortSignal?: AbortSignal }
): Promise<{ ok: boolean; status: number; text: string; headers: Record<string, string> }> {
  return new Promise((resolve, reject) => {
    const isHttps = parsed.protocol === 'https:';
    const transport = isHttps ? https : http;
    const method = String(init?.method || 'GET').toUpperCase();
    const timeoutMs = Math.max(800, options.timeoutMs);
    const outHeaders: Record<string, string> = {
      Accept: 'application/json',
      'Accept-Encoding': 'identity',
      'User-Agent': 'AliXBot-Server/1.0 (Node.js)',
      Connection: 'close',
    };
    if (init?.headers) {
      if (init.headers instanceof Headers) {
        init.headers.forEach((value, key) => {
          outHeaders[key] = value;
        });
      } else if (Array.isArray(init.headers)) {
        for (const [key, value] of init.headers) {
          outHeaders[key] = value;
        }
      } else {
        Object.assign(outHeaders, init.headers);
      }
    }

    if (options.connectIp && !outHeaders.Host && !outHeaders.host) {
      outHeaders.Host = parsed.host;
    }

    let bodyBuf: Buffer | null = null;
    if (init?.body !== undefined && init?.body !== null && method !== 'GET' && method !== 'HEAD') {
      const encoded: Buffer =
        typeof init.body === 'string'
          ? Buffer.from(init.body, 'utf8')
          : Buffer.isBuffer(init.body)
            ? init.body
            : init.body instanceof Uint8Array
              ? Buffer.from(init.body)
              : Buffer.from(String(init.body), 'utf8');
      bodyBuf = encoded;
      outHeaders['Content-Length'] = String(encoded.byteLength);
    }

    let settled = false;
    let phase: 'dns' | 'tcp-connect' | 'tls-handshake' | 'awaiting-headers' | 'reading-body' =
      options.connectIp ? 'tcp-connect' : 'dns';
    const targetLabel = options.connectIp ? ` via ${options.connectIp}` : '';
    const finishErr = (err: Error) => {
      if (settled) return;
      settled = true;
      cleanupAbort();
      reject(err);
    };

    let req: http.ClientRequest;
    const onExternalAbort = () => {
      clearTimeout(timer);
      const err: any = new Error('Request cancelled (superseded by faster IPv4 attempt)');
      err.name = 'AbortError';
      err.code = 'ABORT_ERR';
      if (req) req.destroy(err);
      finishErr(err);
    };
    const cleanupAbort = () => {
      if (options.abortSignal) {
        options.abortSignal.removeEventListener('abort', onExternalAbort);
      }
    };

    if (options.abortSignal?.aborted) {
      const err: any = new Error('Request cancelled');
      err.name = 'AbortError';
      err.code = 'ABORT_ERR';
      reject(err);
      return;
    }

    const reqOptions: https.RequestOptions = {
      protocol: parsed.protocol,
      hostname: options.connectIp || parsed.hostname,
      port: parsed.port || (isHttps ? 443 : 80),
      path: `${parsed.pathname}${parsed.search}`,
      method,
      headers: outHeaders,
      agent: false,
      timeout: timeoutMs,
      ...(options.family ? { family: options.family } : {}),
      ...(isHttps && options.connectIp ? { servername: parsed.hostname } : {}),
    };

    req = transport.request(reqOptions, (res) => {
      phase = 'reading-body';
      const chunks: Buffer[] = [];
      res.on('data', (chunk) => {
        if (Buffer.isBuffer(chunk)) chunks.push(chunk);
        else chunks.push(Buffer.from(chunk));
      });
      res.on('end', () => {
        clearTimeout(timer);
        cleanupAbort();
        if (settled) return;
        settled = true;
        const status = res.statusCode || 0;
        const respHeaders: Record<string, string> = {};
        for (const [k, v] of Object.entries(res.headers || {})) {
          if (typeof v === 'string') respHeaders[k.toLowerCase()] = v;
          else if (Array.isArray(v)) respHeaders[k.toLowerCase()] = v.join(', ');
        }
        resolve({
          ok: status >= 200 && status < 300,
          status,
          text: Buffer.concat(chunks).toString('utf8'),
          headers: respHeaders,
        });
      });
      res.on('error', (err) => {
        clearTimeout(timer);
        finishErr(err);
      });
    });

    if (options.abortSignal) {
      options.abortSignal.addEventListener('abort', onExternalAbort, { once: true });
    }

    req.on('socket', (sock) => {
      sock.on('lookup', () => {
        if (phase === 'dns') phase = 'tcp-connect';
      });
      sock.on('connect', () => {
        phase = isHttps ? 'tls-handshake' : 'awaiting-headers';
      });
      sock.on('secureConnect', () => {
        phase = 'awaiting-headers';
      });
    });

    const buildTimeoutErr = () => {
      const err: any = new Error(
        `IPv4 HTTPS request timed out after ${timeoutMs}ms (phase=${phase}${targetLabel})`
      );
      err.name = 'TimeoutError';
      err.code = 'ETIMEDOUT';
      err.phase = phase;
      return err;
    };

    const timer = setTimeout(() => {
      const err = buildTimeoutErr();
      req.destroy(err);
      finishErr(err);
    }, timeoutMs);
    if (timer.unref) timer.unref();

    req.on('timeout', () => {
      const err = buildTimeoutErr();
      req.destroy(err);
      finishErr(err);
    });
    req.on('error', (err) => {
      clearTimeout(timer);
      finishErr(err);
    });
    req.on('close', () => {
      clearTimeout(timer);
      cleanupAbort();
    });

    if (bodyBuf) {
      req.write(bodyBuf);
    }
    req.end();
  });
}

export async function fetchSupabaseViaNodeHttp(
  urlStr: string,
  init: RequestInit | undefined,
  options?: { timeoutMs?: number; family?: 4 | 6; connectIp?: string; skipCaresDns?: boolean }
): Promise<{ ok: boolean; status: number; text: string; headers: Record<string, string> }> {
  let parsed: URL;
  try {
    parsed = new URL(urlStr);
  } catch (err) {
    throw err;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error(`Unsupported protocol: ${parsed.protocol}`);
  }

  const totalTimeoutMs = Math.max(1000, options?.timeoutMs ?? 8_500);
  const requestedFamily = options?.family ?? 4;

  // Direct single request for loopback, literal IPs, or explicit connectIp overrides
  if (
    options?.connectIp ||
    options?.skipCaresDns ||
    parsed.hostname === 'localhost' ||
    net.isIP(parsed.hostname) !== 0
  ) {
    return await performSingleNodeHttpRequest(parsed, init, {
      timeoutMs: totalTimeoutMs,
      family: options?.connectIp ? 4 : requestedFamily,
      connectIp: options?.connectIp,
    });
  }

  // Non-blocking c-ares DNS lookup (+ 1.1.1.1/8.8.8.8 fallback) bypasses libuv threadpool stalls.
  // Hedge resolved Cloudflare IPv4 addresses concurrently (staggered 150ms) so EVERY IP gets
  // the FULL timeout budget instead of starving sequential attempts into 3.3s / 1.5s / 1.2s slices.
  const startedAt = Date.now();
  const dnsBudgetMs = Math.min(1_500, Math.floor(totalTimeoutMs * 0.25));
  const resolvedIps =
    requestedFamily === 4
      ? await resolveSupabaseIpv4Addresses(parsed.hostname, dnsBudgetMs)
      : [];

  const hedgeIps = resolvedIps.slice(0, 2);
  const remainingAfterDns = Math.max(1_500, totalTimeoutMs - (Date.now() - startedAt));

  if (hedgeIps.length > 0) {
    const controllers = hedgeIps.map(() => new AbortController());
    const errors: Array<{ ip: string; err: unknown }> = [];

    const hedgeResult = await new Promise<
      | { ok: true; value: { ok: boolean; status: number; text: string; headers: Record<string, string> } }
      | { ok: false; primaryErr: unknown; allAwaitingHeaders: boolean }
    >((resolve) => {
      let settled = false;
      let finished = 0;
      const timers: NodeJS.Timeout[] = [];

      const cleanupTimers = () => {
        for (const t of timers) clearTimeout(t);
        timers.length = 0;
      };

      const startAttempt = (idx: number) => {
        if (settled) return;
        const ip = hedgeIps[idx];
        performSingleNodeHttpRequest(parsed, init, {
          timeoutMs: remainingAfterDns,
          family: 4,
          connectIp: ip,
          abortSignal: controllers[idx].signal,
        }).then(
          (res) => {
            if (settled) return;
            settled = true;
            cleanupTimers();
            controllers.forEach((c, cIdx) => {
              if (cIdx !== idx) c.abort();
            });
            resolve({ ok: true, value: res });
          },
          (err) => {
            if (settled) return;
            errors.push({ ip, err });
            finished += 1;
            if (finished >= hedgeIps.length) {
              settled = true;
              cleanupTimers();
              const allAwaitingHeaders = errors.every((e) => (e.err as any)?.phase === 'awaiting-headers');
              const primaryErr = errors[0]?.err || err;
              resolve({ ok: false, primaryErr, allAwaitingHeaders });
            }
          }
        );
      };

      startAttempt(0);
      if (hedgeIps.length > 1) {
        const t = setTimeout(() => startAttempt(1), 150);
        if (t.unref) t.unref();
        timers.push(t);
      }
    });

    if (hedgeResult.ok) {
      return hedgeResult.value;
    }

    const leftForOsFallback = totalTimeoutMs - (Date.now() - startedAt);
    // Only try OS-default fallback when IPv4 hedging failed quickly (e.g. TCP/DNS/network error)
    // and sufficient budget remains — never overwrite a full-budget awaiting-headers timeout with a 1.2s stub!
    if (hedgeResult.allAwaitingHeaders || leftForOsFallback < 2_000 || !isSupabaseTimeoutOrNetworkError(hedgeResult.primaryErr)) {
      throw hedgeResult.primaryErr instanceof Error
        ? hedgeResult.primaryErr
        : new Error(`IPv4 HTTPS request timed out after ${remainingAfterDns}ms`);
    }

    try {
      return await performSingleNodeHttpRequest(parsed, init, {
        timeoutMs: Math.max(1_500, leftForOsFallback),
        family: undefined,
      });
    } catch {
      throw hedgeResult.primaryErr instanceof Error
        ? hedgeResult.primaryErr
        : new Error(`IPv4 HTTPS request timed out after ${totalTimeoutMs}ms`);
    }
  }

  // No c-ares IPv4 addresses resolved: perform single OS-default request with the full remaining budget
  return await performSingleNodeHttpRequest(parsed, init, {
    timeoutMs: remainingAfterDns,
    family: requestedFamily,
  });
}

export function isLikelySupabasePostgresUrl(raw: string | undefined | null): boolean {
  const clean = stripQuotes(raw);
  if (!/^postgres(?:ql)?:\/\//i.test(clean)) return false;
  try {
    const host = new URL(clean).hostname.toLowerCase();
    return host.includes('supabase.co') || host.includes('supabase.com') || host.includes('supabase.in');
  } catch {
    return /supabase\.(co|com|in)/i.test(clean);
  }
}

export function sanitizeSupabaseError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err || 'Unknown Supabase error');
  return raw
    .replace(/postgres(?:ql)?:\/\/[^\s"'`]+/gi, 'postgresql://[REDACTED]')
    .replace(/eyJ[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]+/g, '[REDACTED_JWT]')
    .replace(/sb_(?:secret|publishable)_[a-zA-Z0-9_-]+/gi, '[REDACTED_KEY]')
    .slice(0, 220);
}

export function sanitizeScopeName(raw: string | undefined | null): string {
  const clean = stripQuotes(raw || '')
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .slice(0, 64);
  return clean || DEFAULT_SUPABASE_SCOPE;
}

export function sanitizeNodeScope(raw: string | undefined | null): string {
  const clean = stripQuotes(raw || '')
    .toLowerCase()
    .replace(/^https?:\/\//i, '')
    .replace(/\/.*$/, '')
    .replace(/[^a-z0-9._:-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  return clean || DEFAULT_SUPABASE_SCOPE;
}

export function buildWorkerNodeScope(workerUrlOrName: string): string {
  const cleaned = sanitizeNodeScope(workerUrlOrName);
  if (!cleaned || cleaned === DEFAULT_SUPABASE_SCOPE) return 'worker-default';
  return (cleaned.startsWith('worker-') ? cleaned : `worker-${cleaned}`).slice(0, 80);
}

export function buildFallbackSessionScopePrefix(scope: string, nodeScope: string): string {
  return `wa_session::${scope}::${nodeScope}::`;
}

export function buildFallbackSessionScopeKey(scope: string, nodeScope: string, phone: string): string {
  return `${buildFallbackSessionScopePrefix(scope, nodeScope)}${phone}`;
}

export function buildFallbackStateScopePrefix(scope: string): string {
  return `bot_state::${scope}::`;
}

export function buildFallbackStateScopeKey(scope: string, stateKey: SupabaseBotStateKey): string {
  return `${buildFallbackStateScopePrefix(scope)}${stateKey}`;
}

function getRowEncryptionCandidateSecrets(env: NodeJS.ProcessEnv = process.env): string[] {
  const cfg = getSupabaseVaultConfig(env);
  const rawList = [
    stripQuotes(env.SESSION_CLOUD_SECRET),
    stripQuotes(env.SESSION_ENCRYPTION_KEY),
    stripQuotes(env.ADMIN_PASSWORD),
    cfg.serviceRoleKey || '',
    normalizeSupabaseApiKey(
      env.SUPABASE_SERVICE_ROLE_KEY ||
        env.SUPABASE_SERVICE_KEY ||
        env.SUPABASE_KEY ||
        env.SUPABASE_SECRET_KEY
    ) || '',
    stripQuotes(env.GITHUB_TOKEN),
    stripQuotes(env.GH_TOKEN),
    cfg.dbUrl || '',
    stripQuotes(env.SUPABASE_DB_URL || env.DATABASE_URL),
    'alix-md-supabase-row-v1-fallback',
  ].filter(Boolean);
  return Array.from(new Set(rawList));
}

function deriveRowAesKey(secret: string): Buffer {
  return crypto.createHash('sha256').update(`alix-sb-row-v1:${secret}`, 'utf8').digest();
}

export function encryptSupabaseRowPayload(payloadObj: unknown, env: NodeJS.ProcessEnv = process.env): string {
  const secret = getRowEncryptionCandidateSecrets(env)[0];
  const key = deriveRowAesKey(secret);
  const iv = crypto.randomBytes(12);
  const compressed = zlib.gzipSync(Buffer.from(JSON.stringify(payloadObj), 'utf8'), { level: 6 });
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(compressed), cipher.final()]);
  const tag = cipher.getAuthTag();
  return JSON.stringify({
    v: 1,
    alg: 'aes-256-gcm+gzip',
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    data: encrypted.toString('base64'),
  });
}

export function decryptSupabaseRowPayload<T = any>(
  rawPayload: string,
  env: NodeJS.ProcessEnv = process.env
): T | null {
  if (!rawPayload || typeof rawPayload !== 'string') return null;
  let parsed: any = null;
  try {
    parsed = JSON.parse(rawPayload);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object') return null;
  if (parsed.alg !== 'aes-256-gcm+gzip' || !parsed.iv || !parsed.tag || !parsed.data) {
    return parsed as T;
  }

  const iv = Buffer.from(String(parsed.iv), 'base64');
  const tag = Buffer.from(String(parsed.tag), 'base64');
  const data = Buffer.from(String(parsed.data), 'base64');

  for (const secret of getRowEncryptionCandidateSecrets(env)) {
    try {
      const key = deriveRowAesKey(secret);
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
      decipher.setAuthTag(tag);
      const plainGzip = Buffer.concat([decipher.update(data), decipher.final()]);
      const jsonStr = zlib.gunzipSync(plainGzip).toString('utf8');
      return JSON.parse(jsonStr) as T;
    } catch {
      // try next candidate secret
    }
  }
  return null;
}

export interface RuntimeSupabaseOverride {
  restUrl: string;
  serviceRoleKey: string;
  dbUrl?: string | null;
  scope?: string | null;
  updatedAt: number;
}

export interface MaskedRuntimeSupabaseConfig {
  configured: boolean;
  source: 'admin' | 'env' | 'none';
  mode: SupabaseVaultConfig['mode'];
  supabaseUrl: string;
  hasApiKey: boolean;
  apiKeyMasked: string;
  hasDbUrl: boolean;
  dbUrlMasked: string;
  scope: string;
  hostLabel: string | null;
  updatedAt: number | null;
}

const RUNTIME_CONFIG_FILENAME = 'supabase-config.enc.json';
let cachedRuntimeOverride: RuntimeSupabaseOverride | null | undefined = undefined;

function resolveDataDirForSupabaseConfig(customDataDir?: string): string {
  if (customDataDir && customDataDir.trim()) return path.resolve(customDataDir.trim());
  if (process.env.DATA_DIR && process.env.DATA_DIR.trim()) return path.resolve(process.env.DATA_DIR.trim());
  return path.resolve(process.cwd(), 'data');
}

function getRuntimeConfigSecret(env: NodeJS.ProcessEnv = process.env): string {
  return (
    stripQuotes(env.SESSION_ENCRYPTION_KEY) ||
    stripQuotes(env.ADMIN_PASSWORD) ||
    stripQuotes(env.SESSION_CLOUD_SECRET) ||
    'alix-md-runtime-supabase-config-v1'
  );
}

function deriveRuntimeConfigKey(secret: string): Buffer {
  return crypto.createHash('sha256').update(`alix-sb-cfg:${secret}`, 'utf8').digest();
}

export function maskSecretValue(raw: string | null | undefined): string {
  const clean = stripQuotes(raw || '');
  if (!clean) return '';
  if (clean.length <= 10) return '••••••••';
  return `${clean.slice(0, 6)}••••••${clean.slice(-4)}`;
}

export function maskPostgresUrl(raw: string | null | undefined): string {
  const clean = stripQuotes(raw || '');
  if (!clean) return '';
  try {
    const u = new URL(clean);
    const userPart = u.username ? `${u.username}:••••@` : '';
    const portPart = u.port ? `:${u.port}` : '';
    return `${u.protocol}//${userPart}${u.hostname}${portPart}${u.pathname || ''}`;
  } catch {
    return 'postgresql://[CONFIGURED]';
  }
}

export function loadRuntimeSupabaseConfig(customDataDir?: string): RuntimeSupabaseOverride | null {
  try {
    const cfgPath = path.join(resolveDataDirForSupabaseConfig(customDataDir), RUNTIME_CONFIG_FILENAME);
    if (!fs.existsSync(cfgPath)) {
      cachedRuntimeOverride = null;
      return null;
    }
    const raw = fs.readFileSync(cfgPath, 'utf8');
    const parsed = JSON.parse(raw);
    if (!parsed || !parsed.iv || !parsed.tag || !parsed.data) {
      cachedRuntimeOverride = null;
      return null;
    }
    const candidates = Array.from(
      new Set([
        getRuntimeConfigSecret(process.env),
        stripQuotes(process.env.ADMIN_PASSWORD),
        stripQuotes(process.env.SESSION_ENCRYPTION_KEY),
        'alix-md-runtime-supabase-config-v1',
      ].filter(Boolean))
    );
    for (const secret of candidates) {
      try {
        const key = deriveRuntimeConfigKey(secret);
        const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(parsed.iv, 'base64'));
        decipher.setAuthTag(Buffer.from(parsed.tag, 'base64'));
        const plain = Buffer.concat([
          decipher.update(Buffer.from(parsed.data, 'base64')),
          decipher.final(),
        ]).toString('utf8');
        const obj = JSON.parse(plain) as RuntimeSupabaseOverride;
        const hasValidRestOverride = Boolean(
          normalizeSupabaseRestUrl(obj?.restUrl) && normalizeSupabaseApiKey(obj?.serviceRoleKey)
        );
        const hasValidDbOverride = Boolean(obj?.dbUrl && /^postgres(?:ql)?:\/\//i.test(String(obj.dbUrl).trim()));
        if (obj && (hasValidRestOverride || hasValidDbOverride)) {
          cachedRuntimeOverride = obj;
          return obj;
        }
      } catch {
        // try next key
      }
    }
  } catch {
    // ignore read failure
  }
  cachedRuntimeOverride = null;
  return null;
}

export function getActiveRuntimeSupabaseOverride(): RuntimeSupabaseOverride | null {
  if (cachedRuntimeOverride === undefined) {
    return loadRuntimeSupabaseConfig();
  }
  return cachedRuntimeOverride;
}

export function validateAndSaveRuntimeSupabaseConfig(
  input: {
    supabaseUrl?: string | null;
    apiKey?: string | null;
    dbUrl?: string | null;
    scope?: string | null;
  },
  customDataDir?: string
): { ok: boolean; error?: string; override?: RuntimeSupabaseOverride } {
  const existing = getActiveRuntimeSupabaseOverride();
  const rawUrl = stripQuotes(input.supabaseUrl ?? existing?.restUrl ?? '');
  const cleanUrl = rawUrl.replace(/\/+$/, '');
  const incomingKey = normalizeSupabaseApiKey(input.apiKey ?? '') || '';
  const envRestUrl = normalizeSupabaseRestUrl(
    process.env.SUPABASE_URL ||
      process.env.NEXT_PUBLIC_SUPABASE_URL ||
      process.env.VITE_SUPABASE_URL ||
      process.env.SUPABASE_PROJECT_URL ||
      process.env.SUPABASE_REST_URL
  );
  const envApiKey = normalizeSupabaseApiKey(
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
      process.env.SUPABASE_SERVICE_KEY ||
      process.env.SUPABASE_SECRET_KEY ||
      process.env.SUPABASE_KEY ||
      process.env.SUPABASE_API_KEY
  );
  const normalizedIncomingUrl = cleanUrl ? normalizeSupabaseRestUrl(cleanUrl) : null;
  const matchingEnvKey =
    envRestUrl && envApiKey && normalizedIncomingUrl === envRestUrl ? envApiKey : '';
  const cleanKey =
    incomingKey || normalizeSupabaseApiKey(existing?.serviceRoleKey ?? '') || matchingEnvKey || '';
  const rawDb =
    input.dbUrl !== undefined ? stripQuotes(input.dbUrl || '') : stripQuotes(existing?.dbUrl || '');
  const cleanScope = sanitizeScopeName(input.scope ?? existing?.scope ?? process.env.SUPABASE_BACKUP_SCOPE);

  if (!cleanUrl && !rawDb) {
    return { ok: false, error: 'Please provide your Supabase Project URL and API Key.' };
  }

  let normalizedRestUrl = '';
  if (cleanUrl) {
    const parsedUrl = normalizeSupabaseRestUrl(cleanUrl);
    if (!parsedUrl) {
      return { ok: false, error: 'Invalid Supabase URL format. Example: https://your-project.supabase.co' };
    }
    const parsed = new URL(parsedUrl);
    const host = parsed.hostname.toLowerCase();
    if (
      parsed.protocol !== 'https:' ||
      !host.includes('.') ||
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host.startsWith('169.254.') ||
      host.startsWith('10.') ||
      host.startsWith('192.168.')
    ) {
      return { ok: false, error: 'Supabase URL must be a valid public HTTPS Supabase project URL.' };
    }
    if (!cleanKey) {
      return { ok: false, error: 'Please provide your Supabase Service Role API Key.' };
    }
    normalizedRestUrl = parsedUrl;
  }

  if (rawDb && !/^postgres(?:ql)?:\/\//i.test(rawDb)) {
    return { ok: false, error: 'Database URL must start with postgresql:// or postgres://' };
  }

  const payload: RuntimeSupabaseOverride = {
    restUrl: normalizedRestUrl,
    serviceRoleKey: cleanKey,
    dbUrl: rawDb || null,
    scope: cleanScope,
    updatedAt: Date.now(),
  };

  try {
    const dir = resolveDataDirForSupabaseConfig(customDataDir);
    fs.mkdirSync(dir, { recursive: true });
    const cfgPath = path.join(dir, RUNTIME_CONFIG_FILENAME);
    const key = deriveRuntimeConfigKey(getRuntimeConfigSecret(process.env));
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const encrypted = Buffer.concat([cipher.update(JSON.stringify(payload), 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    fs.writeFileSync(
      cfgPath,
      JSON.stringify({
        v: 1,
        iv: iv.toString('base64'),
        tag: tag.toString('base64'),
        data: encrypted.toString('base64'),
      }),
      { mode: 0o600 }
    );
    cachedRuntimeOverride = payload;
    return { ok: true, override: payload };
  } catch (err: any) {
    return { ok: false, error: sanitizeSupabaseError(err) || 'Failed to persist Supabase config.' };
  }
}

export function clearRuntimeSupabaseConfig(customDataDir?: string): void {
  cachedRuntimeOverride = null;
  try {
    const cfgPath = path.join(resolveDataDirForSupabaseConfig(customDataDir), RUNTIME_CONFIG_FILENAME);
    if (fs.existsSync(cfgPath)) {
      fs.unlinkSync(cfgPath);
    }
  } catch {}
}

export function getMaskedRuntimeSupabaseConfig(env: NodeJS.ProcessEnv = process.env): MaskedRuntimeSupabaseConfig {
  const override = env === process.env ? getActiveRuntimeSupabaseOverride() : null;
  const cfg = getSupabaseVaultConfig(env);
  const source: MaskedRuntimeSupabaseConfig['source'] = override
    ? 'admin'
    : cfg.configured
    ? 'env'
    : 'none';
  return {
    configured: cfg.configured,
    source,
    mode: cfg.mode,
    supabaseUrl: cfg.restUrl || '',
    hasApiKey: Boolean(cfg.serviceRoleKey),
    apiKeyMasked: maskSecretValue(cfg.serviceRoleKey),
    hasDbUrl: Boolean(cfg.dbUrl),
    dbUrlMasked: maskPostgresUrl(cfg.dbUrl),
    scope: cfg.scope,
    hostLabel: cfg.hostLabel,
    updatedAt: override?.updatedAt ?? null,
  };
}

export function getSupabaseVaultConfig(env: NodeJS.ProcessEnv = process.env): SupabaseVaultConfig {
  // Only apply Admin Panel runtime override when resolving live process.env so unit tests passing custom env objects stay isolated
  const runtimeOverride = env === process.env ? getActiveRuntimeSupabaseOverride() : null;

  const validRestUrl = normalizeSupabaseRestUrl(
    (runtimeOverride?.restUrl || undefined) ||
      env.SUPABASE_URL ||
      env.NEXT_PUBLIC_SUPABASE_URL ||
      env.VITE_SUPABASE_URL ||
      env.SUPABASE_PROJECT_URL ||
      env.SUPABASE_REST_URL ||
      env.SUPABASE_ENDPOINT ||
      env.SUPABASE_HOST ||
      env.REACT_APP_SUPABASE_URL ||
      env.PUBLIC_SUPABASE_URL
  );
  const serviceKey = normalizeSupabaseApiKey(
    (runtimeOverride?.serviceRoleKey || undefined) ||
      env.SUPABASE_SERVICE_ROLE_KEY ||
      env.SUPABASE_SERVICE_KEY ||
      env.SUPABASE_SECRET_KEY ||
      env.SUPABASE_KEY ||
      env.SUPABASE_API_KEY ||
      env.SUPABASE_ADMIN_KEY ||
      env.SUPABASE_ROLE_KEY ||
      env.SUPABASE_SERVICE_TOKEN ||
      env.SUPABASE_ANON_KEY ||
      env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
      env.VITE_SUPABASE_ANON_KEY ||
      env.REACT_APP_SUPABASE_ANON_KEY
  );
  const hasRest = Boolean(validRestUrl && serviceKey);

  const explicitSupabaseDb = stripQuotes(
    (runtimeOverride?.dbUrl || undefined) ||
      env.SUPABASE_DB_URL ||
      env.SUPABASE_POSTGRES_URL ||
      env.SUPABASE_DATABASE_URL ||
      env.SUPABASE_CONNECTION_STRING
  );
  const genericPgDb = stripQuotes(
    env.DATABASE_URL ||
      env.POSTGRES_URL ||
      env.POSTGRESQL_URL ||
      env.POSTGRES_URI ||
      env.DATABASE_URI
  );
  // Prevent an unrelated Heroku Postgres add-on DATABASE_URL from hijacking/stalling Supabase REST calls
  const selectedRawDb =
    explicitSupabaseDb ||
    (genericPgDb && (!hasRest || isLikelySupabasePostgresUrl(genericPgDb)) ? genericPgDb : '');
  const validDbUrl = /^postgres(?:ql)?:\/\//i.test(selectedRawDb) ? selectedRawDb : null;

  const scope = sanitizeScopeName(runtimeOverride?.scope || env.SUPABASE_BACKUP_SCOPE);

  let hostLabel: string | null = null;
  if (validRestUrl) {
    try {
      hostLabel = new URL(validRestUrl).hostname;
    } catch {
      hostLabel = 'supabase';
    }
  } else if (validDbUrl) {
    try {
      hostLabel = new URL(validDbUrl).hostname;
    } catch {
      hostLabel = 'postgres';
    }
  }

  const mode: SupabaseVaultConfig['mode'] =
    validDbUrl && hasRest
      ? 'postgres+rest'
      : validDbUrl
      ? 'postgres'
      : hasRest
      ? 'rest'
      : 'none';

  return {
    configured: mode !== 'none',
    mode,
    dbUrl: validDbUrl,
    restUrl: hasRest ? validRestUrl : null,
    serviceRoleKey: hasRest ? serviceKey : null,
    scope,
    hostLabel,
  };
}

export function isSupabaseVaultConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return getSupabaseVaultConfig(env).configured;
}

/**
 * Pure helper extracting normalized Bot Creator summary rows from a Multi-Tenant snapshot JSON
 * (strictly excluding `password_hash` and reset codes from the readable table).
 */
export function buildNormalizedCreatorRowsFromSnapshot(
  snapshotJson: string,
  scope = DEFAULT_SUPABASE_SCOPE
): NormalizedBotCreatorRow[] {
  if (!snapshotJson || typeof snapshotJson !== 'string') return [];
  let parsed: any = null;
  try {
    parsed = JSON.parse(snapshotJson);
  } catch {
    return [];
  }
  if (!parsed || !Array.isArray(parsed.users)) return [];

  const cfgByUser = new Map<string, any>();
  if (Array.isArray(parsed.configs)) {
    for (const c of parsed.configs) {
      if (c?.user_id) cfgByUser.set(String(c.user_id), c);
    }
  }
  const connByUser = new Map<string, any>();
  if (Array.isArray(parsed.connections)) {
    for (const cn of parsed.connections) {
      if (cn?.user_id) connByUser.set(String(cn.user_id), cn);
    }
  }

  const rows: NormalizedBotCreatorRow[] = [];
  for (const u of parsed.users) {
    if (!u?.id || !u?.username) continue;
    const uid = String(u.id);
    const cfg = cfgByUser.get(uid);
    const conn = connByUser.get(uid);
    let pairedPhones: string[] = [];
    let planTier = 'free';
    if (cfg?.whatsapp_config_json && typeof cfg.whatsapp_config_json === 'string') {
      try {
        const wcfg = JSON.parse(cfg.whatsapp_config_json);
        if (Array.isArray(wcfg?.pairedPhones)) {
          pairedPhones = wcfg.pairedPhones
            .map((p: any) => String(p || '').replace(/\D/g, ''))
            .filter(Boolean);
        }
        if (typeof wcfg?.plan?.tier === 'string' && wcfg.plan.tier) {
          planTier = String(wcfg.plan.tier);
        }
      } catch {}
    }
    const ownerPhone = String(cfg?.whatsapp_number || '').replace(/\D/g, '');
    if (ownerPhone && !pairedPhones.includes(ownerPhone)) {
      pairedPhones.unshift(ownerPhone);
    }
    rows.push({
      id: uid,
      scope: sanitizeScopeName(scope),
      username: String(u.username || ''),
      email: String(u.email || ''),
      bot_name: String(cfg?.bot_name || ''),
      custom_slug: String(cfg?.custom_slug || ''),
      whatsapp_number: ownerPhone || String(conn?.connected_phone || '').replace(/\D/g, ''),
      paired_phones_json: JSON.stringify(Array.from(new Set(pairedPhones))),
      plan_tier: planTier,
      connection_status: String(conn?.connection_status || 'disconnected'),
      routed_node: String(conn?.routed_node || ''),
      created_at: Number(u.created_at || Date.now()),
      updated_at: Number(u.updated_at || u.created_at || Date.now()),
    });
  }
  return rows;
}

function normalizeServerUrlsList(urls: Iterable<string>): string[] {
  const seen = new Map<string, string>();
  for (const raw of urls) {
    const clean = String(raw || '').trim().replace(/\/+$/, '');
    if (!clean) continue;
    try {
      const parsed = new URL(/^https?:\/\//i.test(clean) ? clean : `https://${clean}`);
      if (!parsed.hostname || !parsed.hostname.includes('.')) continue;
      const canonical = `${parsed.protocol}//${parsed.host}`.replace(/\/+$/, '');
      const key = canonical.toLowerCase();
      if (!seen.has(key)) seen.set(key, canonical);
    } catch {
      // ignore invalid
    }
  }
  return Array.from(seen.values());
}

/**
 * Pure non-destructive merge for Heroku worker server lists so a freshly restarted
 * dyno with 0 local servers NEVER wipes saved worker servers in Supabase.
 */
export function mergeClusterServerStates(
  local: SupabaseClusterServersState | null,
  remote: SupabaseClusterServersState | null,
  options?: {
    allowEmptyOverwrite?: boolean;
    explicitlyRemovedUrls?: Iterable<string>;
    now?: number;
  }
): SupabaseClusterServersState {
  const now = options?.now ?? Date.now();
  const removedKeys = new Set<string>();
  if (options?.explicitlyRemovedUrls) {
    for (const u of normalizeServerUrlsList(options.explicitlyRemovedUrls)) {
      removedKeys.add(u.toLowerCase());
    }
  }

  const localUrls = normalizeServerUrlsList(local?.workerUrls || []);
  const remoteUrls = normalizeServerUrlsList(remote?.workerUrls || []);

  // If admin explicitly cleared all workers with a newer timestamp and allowEmptyOverwrite=true, honor it
  if (
    options?.allowEmptyOverwrite &&
    localUrls.length === 0 &&
    local?.explicitEmpty &&
    (local.updatedAt || 0) >= (remote?.updatedAt || 0)
  ) {
    return {
      workerUrls: [],
      strategy: local.strategy || remote?.strategy || 'least_loaded',
      primaryUrl: (local.primaryUrl || remote?.primaryUrl || '').trim(),
      explicitEmpty: true,
      updatedAt: Math.max(local.updatedAt || 0, now),
    };
  }

  const mergedMap = new Map<string, string>();
  for (const u of remoteUrls) {
    if (!removedKeys.has(u.toLowerCase())) mergedMap.set(u.toLowerCase(), u);
  }
  for (const u of localUrls) {
    if (!removedKeys.has(u.toLowerCase())) mergedMap.set(u.toLowerCase(), u);
  }

  const localNewer = (local?.updatedAt || 0) >= (remote?.updatedAt || 0);
  const strategy: 'least_loaded' | 'fill_local_first' = localNewer
    ? local?.strategy || remote?.strategy || 'least_loaded'
    : remote?.strategy || local?.strategy || 'least_loaded';

  const primaryUrl = localNewer
    ? (local?.primaryUrl || '').trim() || (remote?.primaryUrl || '').trim()
    : (remote?.primaryUrl || '').trim() || (local?.primaryUrl || '').trim();

  return {
    workerUrls: Array.from(mergedMap.values()),
    strategy: strategy === 'fill_local_first' ? 'fill_local_first' : 'least_loaded',
    primaryUrl,
    explicitEmpty: mergedMap.size === 0 && Boolean(local?.explicitEmpty),
    updatedAt: Math.max(local?.updatedAt || 0, remote?.updatedAt || 0, now),
  };
}

export interface SupabaseIoMetrics {
  dbReads: number;
  dbWrites: number;
  skippedReads: number;
  skippedWrites: number;
  creatorRowWrites: number;
  creatorRowSkips: number;
}

/**
 * Streams a canonical JSON representation directly into a SHA-256 Hash object
 * with sorted object keys so key-order differences never cause false cache misses,
 * and without allocating a second multi-MB serialized string in memory.
 */
export function updateSha256Canonical(
  hash: crypto.Hash,
  value: unknown,
  ignoreTopLevelKeys?: ReadonlySet<string>,
  depth = 0
): void {
  if (value === null || value === undefined) {
    hash.update('null');
    return;
  }
  const t = typeof value;
  if (t === 'string' || t === 'number' || t === 'boolean') {
    hash.update(JSON.stringify(value));
    return;
  }
  if (Array.isArray(value)) {
    hash.update('[');
    for (let i = 0; i < value.length; i++) {
      if (i > 0) hash.update(',');
      updateSha256Canonical(hash, value[i], undefined, depth + 1);
    }
    hash.update(']');
    return;
  }
  if (t === 'object') {
    const obj = value as Record<string, unknown>;
    const keys = Object.keys(obj)
      .filter((k) => {
        if (obj[k] === undefined) return false;
        if (depth === 0 && ignoreTopLevelKeys?.has(k)) return false;
        return true;
      })
      .sort();
    hash.update('{');
    for (let i = 0; i < keys.length; i++) {
      if (i > 0) hash.update(',');
      const k = keys[i];
      hash.update(JSON.stringify(k));
      hash.update(':');
      updateSha256Canonical(hash, obj[k], undefined, depth + 1);
    }
    hash.update('}');
    return;
  }
  hash.update('null');
}

export function computeSessionContentHash(
  files: Record<string, string>,
  role: 'primary' | 'secondary',
  userJid: string
): string {
  const hash = crypto.createHash('sha256');
  const keys = Object.keys(files).sort();
  for (const k of keys) {
    const val = files[k];
    if (typeof val !== 'string') continue;
    hash.update(k, 'utf8');
    hash.update('\0', 'utf8');
    hash.update(val, 'utf8');
    hash.update('\0', 'utf8');
  }
  hash.update(`:${role}:${userJid}`, 'utf8');
  return hash.digest('hex');
}

const BOT_STATE_IGNORED_TOP_KEYS = new Set<string>(['updatedAt']);

export function computeBotStateContentHash(payloadObj: Record<string, unknown>): string {
  const hash = crypto.createHash('sha256');
  updateSha256Canonical(hash, payloadObj, BOT_STATE_IGNORED_TOP_KEYS, 0);
  return hash.digest('hex');
}

export function computeClusterServersHash(state: SupabaseClusterServersState): string {
  const normalizedUrls = normalizeServerUrlsList(state.workerUrls || []).sort((a, b) =>
    a.toLowerCase().localeCompare(b.toLowerCase())
  );
  const hash = crypto.createHash('sha256');
  updateSha256Canonical(hash, {
    workerUrls: normalizedUrls,
    strategy: state.strategy === 'fill_local_first' ? 'fill_local_first' : 'least_loaded',
    primaryUrl: String(state.primaryUrl || '').trim().replace(/\/+$/, ''),
    explicitEmpty: Boolean(state.explicitEmpty),
  });
  return hash.digest('hex');
}

const ACCOUNTS_SNAPSHOT_IGNORED_TOP_KEYS = new Set<string>(['updatedAt']);

export function computeAccountsSnapshotStableHash(snapshotJson: string): string {
  const hash = crypto.createHash('sha256');
  if (!snapshotJson || typeof snapshotJson !== 'string') {
    return hash.update('', 'utf8').digest('hex');
  }
  try {
    const parsed = JSON.parse(snapshotJson);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      updateSha256Canonical(hash, parsed, ACCOUNTS_SNAPSHOT_IGNORED_TOP_KEYS, 0);
      return hash.digest('hex');
    }
  } catch {
    // Fall back to raw string hash if unparseable
  }
  return hash.update(snapshotJson, 'utf8').digest('hex');
}

export function computeCreatorRowHash(row: NormalizedBotCreatorRow): string {
  const hash = crypto.createHash('sha256');
  updateSha256Canonical(hash, {
    scope: row.scope,
    username: row.username,
    email: row.email,
    bot_name: row.bot_name,
    custom_slug: row.custom_slug,
    whatsapp_number: row.whatsapp_number,
    paired_phones_json: row.paired_phones_json,
    plan_tier: row.plan_tier,
    connection_status: row.connection_status,
    routed_node: row.routed_node,
    created_at: row.created_at,
  });
  return hash.digest('hex');
}

export class SupabaseHybridVault {
  private pool: Pool | null = null;
  private poolUrl: string | null = null;
  private schemaReady = false;
  private schemaPromise: Promise<void> | null = null;
  private writeQueue: Promise<unknown> = Promise.resolve();

  private lastAccountsPushAt: number | null = null;
  private lastAccountsPullAt: number | null = null;
  private lastServersPushAt: number | null = null;
  private lastServersPullAt: number | null = null;
  private lastKnownAccountCount = 0;
  private lastKnownServerCount = 0;
  private lastAccountsSnapshotHash: string | null = null;
  private lastServersStateHash: string | null = null;
  private lastCreatorRowHashes = new Map<string, string>();
  private lastHealthProbeCache: { key: string; result: SupabaseHealthProbeResult; at: number } | null = null;
  private healthProbeInFlight: { key: string; promise: Promise<SupabaseHealthProbeResult> } | null = null;
  private lastSessionCountRefreshedAt = 0;
  private ioMetrics: SupabaseIoMetrics = {
    dbReads: 0,
    dbWrites: 0,
    skippedReads: 0,
    skippedWrites: 0,
    creatorRowWrites: 0,
    creatorRowSkips: 0,
  };
  private incrementalStoreReady = false;
  private incrementalFallbackActive = false;
  private useFallbackForSessions = false;
  private useFallbackForState = false;
  private incrementalSessionCount = 0;
  private knownSessionKeysByNode = new Map<string, Set<string>>();
  private lastIncrementalSyncAt: number | null = null;
  private lastSessionHashes = new Map<string, string>();
  private lastStateHashes = new Map<string, string>();
  private lastError: string | null = null;
  private needsSqlSetup = false;
  private lastAccountsPullFailed = false;
  private lastClusterPullFailed = false;
  private lastSessionsPullFailed = false;
  private lastStatePullFailed = false;
  private pgDisabledUntil = 0;

  public getIoMetrics(): SupabaseIoMetrics {
    return { ...this.ioMetrics };
  }

  public resetIoMetrics(): void {
    this.ioMetrics = {
      dbReads: 0,
      dbWrites: 0,
      skippedReads: 0,
      skippedWrites: 0,
      creatorRowWrites: 0,
      creatorRowSkips: 0,
    };
  }

  private shouldUsePostgres(cfg: SupabaseVaultConfig): boolean {
    return Boolean(cfg.dbUrl) && Date.now() >= this.pgDisabledUntil;
  }

  private notePostgresFailure(err: unknown, hasRestFallback = false): void {
    const msg = String((err as any)?.message || err || '');
    const code = String((err as any)?.code || '');
    if (
      /timeout|timed out|ETIMEDOUT|ECONNREFUSED|ENOTFOUND|ENETUNREACH|EAI_AGAIN|ECONNRESET|EHOSTUNREACH|terminated|self[- ]signed|SASL|password authentication/i.test(
        `${msg} ${code}`
      )
    ) {
      this.pgDisabledUntil = Date.now() + (hasRestFallback ? 300_000 : 120_000);
      this.schemaReady = false;
    }
  }

  private recomputeIncrementalSessionCount(): void {
    let total = 0;
    for (const set of this.knownSessionKeysByNode.values()) {
      total += set.size;
    }
    this.incrementalSessionCount = total;
  }

  private trackNodeSessionPhone(nodeScope: string, phone: string, present: boolean): void {
    const cleanPhone = String(phone || '').replace(/\D/g, '');
    if (!cleanPhone) return;
    let set = this.knownSessionKeysByNode.get(nodeScope);
    if (!set) {
      if (!present) return;
      set = new Set<string>();
      this.knownSessionKeysByNode.set(nodeScope, set);
    }
    if (present) {
      set.add(cleanPhone);
    } else {
      set.delete(cleanPhone);
    }
    this.recomputeIncrementalSessionCount();
  }

  private replaceNodeSessionPhones(nodeScope: string, phones: Iterable<string>): void {
    const next = new Set<string>();
    for (const p of phones) {
      const clean = String(p || '').replace(/\D/g, '');
      if (clean) next.add(clean);
    }
    this.knownSessionKeysByNode.set(nodeScope, next);
    this.recomputeIncrementalSessionCount();
  }

  private enqueueWrite<T>(task: () => Promise<T>): Promise<T> {
    const next = this.writeQueue.catch(() => undefined).then(() => task());
    this.writeQueue = next.then(
      () => undefined,
      () => undefined
    );
    return next;
  }

  private getOrCreatePool(dbUrl: string): Pool {
    if (this.pool && this.poolUrl === dbUrl) {
      return this.pool;
    }
    if (this.pool) {
      void this.pool.end().catch(() => {});
      this.pool = null;
      this.schemaReady = false;
    }
    let isLocalHost = false;
    try {
      const host = new URL(dbUrl).hostname.toLowerCase();
      isLocalHost = host === 'localhost' || host === '127.0.0.1';
    } catch {}

    const config: PoolConfig = {
      connectionString: dbUrl,
      ssl: isLocalHost ? false : { rejectUnauthorized: false },
      max: 3,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 2_000,
    };
    const pool = new Pool(config);
    pool.on('error', (err) => {
      this.notePostgresFailure(err, true);
      this.lastError = sanitizeSupabaseError(err);
    });
    this.pool = pool;
    this.poolUrl = dbUrl;
    return pool;
  }

  private async ensurePostgresSchema(pool: Pool): Promise<void> {
    if (this.schemaReady) return;
    if (this.schemaPromise) {
      await this.schemaPromise;
      return;
    }
    this.schemaPromise = (async () => {
      await pool.query(`
        CREATE TABLE IF NOT EXISTS alix_bot_accounts_vault (
          scope TEXT PRIMARY KEY,
          snapshot_json TEXT NOT NULL,
          user_count INTEGER NOT NULL DEFAULT 0,
          updated_at BIGINT NOT NULL,
          writer_node TEXT NOT NULL DEFAULT ''
        );
      `);
      await pool.query(`
        CREATE TABLE IF NOT EXISTS alix_bot_creator_users (
          id TEXT PRIMARY KEY,
          scope TEXT NOT NULL DEFAULT 'primary',
          username TEXT NOT NULL,
          email TEXT NOT NULL,
          bot_name TEXT NOT NULL DEFAULT '',
          custom_slug TEXT NOT NULL DEFAULT '',
          whatsapp_number TEXT NOT NULL DEFAULT '',
          paired_phones_json TEXT NOT NULL DEFAULT '[]',
          plan_tier TEXT NOT NULL DEFAULT 'free',
          connection_status TEXT NOT NULL DEFAULT 'disconnected',
          routed_node TEXT NOT NULL DEFAULT '',
          created_at BIGINT NOT NULL,
          updated_at BIGINT NOT NULL
        );
      `);
      await pool.query(`
        CREATE TABLE IF NOT EXISTS alix_cluster_servers (
          scope TEXT PRIMARY KEY,
          worker_urls_json TEXT NOT NULL DEFAULT '[]',
          strategy TEXT NOT NULL DEFAULT 'least_loaded',
          primary_url TEXT NOT NULL DEFAULT '',
          explicit_empty BOOLEAN NOT NULL DEFAULT FALSE,
          updated_at BIGINT NOT NULL
        );
      `);
      await pool.query(`
        CREATE TABLE IF NOT EXISTS alix_wa_sessions (
          scope TEXT NOT NULL DEFAULT 'primary',
          node_scope TEXT NOT NULL DEFAULT 'primary',
          phone TEXT NOT NULL,
          role TEXT NOT NULL DEFAULT 'secondary',
          user_jid TEXT NOT NULL DEFAULT '',
          payload_enc TEXT NOT NULL,
          updated_at BIGINT NOT NULL,
          PRIMARY KEY (scope, node_scope, phone)
        );
      `);
      await pool.query(`
        CREATE TABLE IF NOT EXISTS alix_bot_state (
          scope TEXT NOT NULL DEFAULT 'primary',
          state_key TEXT NOT NULL,
          payload_enc TEXT NOT NULL,
          updated_at BIGINT NOT NULL,
          PRIMARY KEY (scope, state_key)
        );
      `);
      this.schemaReady = true;
      this.incrementalStoreReady = true;
      this.needsSqlSetup = false;
    })();
    try {
      await this.schemaPromise;
    } finally {
      this.schemaPromise = null;
    }
  }

  private async restRequest<T = any>(
    cfg: SupabaseVaultConfig,
    relPath: string,
    init?: RequestInit,
    options?: { timeoutMs?: number; fallbackTimeoutMs?: number }
  ): Promise<{ ok: boolean; status: number; data: T | null; missingTable: boolean; errorText: string }> {
    if (!cfg.restUrl || !cfg.serviceRoleKey) {
      return { ok: false, status: 0, data: null, missingTable: false, errorText: 'REST not configured' };
    }
    const url = `${cfg.restUrl}/rest/v1/${relPath}`;
    const method = String(init?.method || 'GET').toUpperCase();
    const includeContentType = method !== 'GET' && method !== 'HEAD';
    const headers = buildSupabaseRestHeaders(cfg.serviceRoleKey, init?.headers, { includeContentType });
    const primaryTimeoutMs = options?.timeoutMs ?? 8_000;
    const fallbackTimeoutMs = options?.fallbackTimeoutMs ?? 12_000;
    let lastThrown: unknown = null;

    const finalizeResponse = (ok: boolean, status: number, text: string) => {
      if (!ok) {
        const isHtml = /^<!doctype|<html/i.test(text.trim());
        const missingTable =
          (status === 404 && !isHtml) ||
          /relation .* does not exist|PGRST205|Could not find the table/i.test(text);
        return {
          ok: false,
          status,
          data: null,
          missingTable,
          errorText: formatSupabaseRestError(status, text, cfg.serviceRoleKey),
        };
      }
      let parsed: any = null;
      if (text.trim()) {
        try {
          parsed = JSON.parse(text);
        } catch {
          parsed = null;
        }
      }
      return { ok: true, status, data: parsed as T, missingTable: false, errorText: '' };
    };

    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        if (attempt === 0) {
          const res = await fetch(url, {
            ...init,
            headers,
            signal: AbortSignal.timeout(primaryTimeoutMs),
          });
          const text = await res.text().catch(() => '');
          if (!res.ok && (res.status >= 500 || res.status === 429)) {
            await new Promise((r) => setTimeout(r, 150));
            continue;
          }
          return finalizeResponse(res.ok, res.status, text);
        }

        // Attempt 1: bypass Node/undici keep-alive pool & IPv6 stalls with a fresh IPv4 socket
        const fbRes = await fetchSupabaseViaNodeHttp(
          url,
          { ...init, headers },
          { timeoutMs: fallbackTimeoutMs, family: 4 }
        );
        return finalizeResponse(fbRes.ok, fbRes.status, fbRes.text);
      } catch (err) {
        lastThrown = err;
        if (attempt === 0) {
          if (!isSupabaseTimeoutOrNetworkError(err)) {
            await new Promise((r) => setTimeout(r, 150));
          }
          continue;
        }
      }
    }
    throw lastThrown instanceof Error ? lastThrown : new Error(String(lastThrown || 'Supabase REST request failed'));
  }

  public async pullBotAccounts(env: NodeJS.ProcessEnv = process.env): Promise<{
    ok: boolean;
    snapshotJson: string | null;
    userCount: number;
    updatedAt: number;
  }> {
    const cfg = getSupabaseVaultConfig(env);
    if (!cfg.configured) {
      this.lastAccountsPullFailed = false;
      return { ok: true, snapshotJson: null, userCount: 0, updatedAt: 0 };
    }

    let lastErr: unknown = null;

    if (this.shouldUsePostgres(cfg)) {
      try {
        const pool = this.getOrCreatePool(cfg.dbUrl!);
        await this.ensurePostgresSchema(pool);
        this.ioMetrics.dbReads++;
        const res = await pool.query<{
          snapshot_json: string;
          user_count: number;
          updated_at: string | number;
        }>(
          'SELECT snapshot_json, user_count, updated_at FROM alix_bot_accounts_vault WHERE scope = $1 LIMIT 1',
          [cfg.scope]
        );
        this.lastAccountsPullAt = Date.now();
        this.lastAccountsPullFailed = false;
        this.lastError = null;
        this.needsSqlSetup = false;
        const row = res.rows[0];
        if (!row?.snapshot_json) {
          return { ok: true, snapshotJson: null, userCount: 0, updatedAt: 0 };
        }
        const cnt = countTenantUsersInSnapshot(row.snapshot_json);
        this.lastKnownAccountCount = cnt;
        this.lastAccountsSnapshotHash = computeAccountsSnapshotStableHash(row.snapshot_json);
        return {
          ok: true,
          snapshotJson: row.snapshot_json,
          userCount: cnt,
          updatedAt: Number(row.updated_at || 0),
        };
      } catch (err) {
        lastErr = err;
        this.notePostgresFailure(err, Boolean(cfg.restUrl && cfg.serviceRoleKey));
        this.lastError = sanitizeSupabaseError(err);
      }
    }

    if (cfg.restUrl && cfg.serviceRoleKey) {
      try {
        this.ioMetrics.dbReads++;
        const res = await this.restRequest<Array<{
          snapshot_json?: string;
          user_count?: number;
          updated_at?: number;
        }>>(
          cfg,
          `alix_bot_accounts_vault?scope=eq.${encodeURIComponent(cfg.scope)}&select=snapshot_json,user_count,updated_at&limit=1`,
          { method: 'GET' }
        );
        if (res.ok) {
          this.lastAccountsPullAt = Date.now();
          this.lastAccountsPullFailed = false;
          this.lastError = null;
          this.needsSqlSetup = false;
          const row = Array.isArray(res.data) ? res.data[0] : null;
          if (!row?.snapshot_json) {
            return { ok: true, snapshotJson: null, userCount: 0, updatedAt: 0 };
          }
          const cnt = countTenantUsersInSnapshot(row.snapshot_json);
          this.lastKnownAccountCount = cnt;
          this.lastAccountsSnapshotHash = computeAccountsSnapshotStableHash(row.snapshot_json);
          return {
            ok: true,
            snapshotJson: row.snapshot_json,
            userCount: cnt,
            updatedAt: Number(row.updated_at || 0),
          };
        }
        if (res.missingTable) {
          this.needsSqlSetup = true;
        }
        lastErr = new Error(res.errorText || `Supabase REST HTTP ${res.status}`);
      } catch (err) {
        lastErr = err;
      }
    }

    this.lastAccountsPullFailed = true;
    this.lastError = sanitizeSupabaseError(lastErr);
    return { ok: false, snapshotJson: null, userCount: 0, updatedAt: 0 };
  }

  public async pushBotAccounts(
    localSnapshotJson: string,
    options?: {
      allowDeletion?: boolean;
      writerNode?: string;
      env?: NodeJS.ProcessEnv;
    }
  ): Promise<{ ok: boolean; mergedSnapshotJson: string; userCount: number }> {
    const env = options?.env || process.env;
    const cfg = getSupabaseVaultConfig(env);
    if (!cfg.configured) {
      return {
        ok: false,
        mergedSnapshotJson: localSnapshotJson,
        userCount: countTenantUsersInSnapshot(localSnapshotJson),
      };
    }

    return await this.enqueueWrite(async () => {
      // Fast-path RAM guard: compare canonical content hash (ignoring ephemeral top-level updatedAt)
      // so unchanged snapshots skip pulling and re-uploading multi-MB TOASTed JSON rows.
      const localHash = computeAccountsSnapshotStableHash(localSnapshotJson);
      if (
        !options?.allowDeletion &&
        !this.lastAccountsPullFailed &&
        this.lastAccountsSnapshotHash &&
        this.lastAccountsSnapshotHash === localHash
      ) {
        this.ioMetrics.skippedReads++;
        this.ioMetrics.skippedWrites++;
        const userCount =
          this.lastKnownAccountCount > 0
            ? this.lastKnownAccountCount
            : countTenantUsersInSnapshot(localSnapshotJson);
        return { ok: true, mergedSnapshotJson: localSnapshotJson, userCount };
      }

      // Read-Before-Write non-destructive merge so a fresh/restarted dyno NEVER erases Supabase users.
      // CRITICAL ANTI-WIPE GUARD: If pre-write read verification fails (!pulled.ok), ALWAYS abort
      // so a restarted dyno with 1 new signup can NEVER overwrite 12+ existing Bot Creator accounts!
      const pulled = await this.pullBotAccounts(env);
      if (!pulled.ok) {
        return {
          ok: false,
          mergedSnapshotJson: localSnapshotJson,
          userCount: countTenantUsersInSnapshot(localSnapshotJson),
        };
      }

      const remoteHash = pulled.snapshotJson ? this.lastAccountsSnapshotHash : null;
      const identicalToRemote = Boolean(remoteHash && remoteHash === localHash);
      const mergedJson = identicalToRemote
        ? localSnapshotJson
        : pulled.snapshotJson
        ? mergeTenantPlatformSnapshotJson(pulled.snapshotJson, localSnapshotJson, {
            allowDeletion: Boolean(options?.allowDeletion),
          })
        : localSnapshotJson;
      // Release pulled string early so V8 can reclaim it before Postgres/REST network I/O
      const pulledUserCount = pulled.userCount;
      pulled.snapshotJson = null;

      const userCount = identicalToRemote ? pulledUserCount : countTenantUsersInSnapshot(mergedJson);
      if (pulledUserCount > 0 && userCount === 0 && !options?.allowDeletion) {
        return { ok: false, mergedSnapshotJson: mergedJson, userCount: pulledUserCount };
      }

      const mergedHash = identicalToRemote ? localHash : computeAccountsSnapshotStableHash(mergedJson);
      if (remoteHash && mergedHash === remoteHash && !options?.allowDeletion) {
        this.ioMetrics.skippedWrites++;
        this.lastAccountsSnapshotHash = mergedHash;
        this.lastKnownAccountCount = userCount;
        return { ok: true, mergedSnapshotJson: mergedJson, userCount };
      }

      const now = Date.now();
      const writerNode = String(options?.writerNode || env.HEROKU_APP_NAME || 'primary').slice(0, 120);
      const allRows = buildNormalizedCreatorRowsFromSnapshot(mergedJson, cfg.scope);
      const nextRowHashMap = new Map<string, string>();
      const changedRows: NormalizedBotCreatorRow[] = [];
      let skippedRowCount = 0;
      for (const r of allRows) {
        const rKey = `${cfg.scope}:${r.id}`;
        const rHash = computeCreatorRowHash(r);
        nextRowHashMap.set(rKey, rHash);
        if (this.lastCreatorRowHashes.get(rKey) === rHash) {
          skippedRowCount++;
        } else {
          changedRows.push(r);
        }
      }

      const recordConfirmedRowHashes = () => {
        if (options?.allowDeletion) {
          const scopePrefix = `${cfg.scope}:`;
          for (const existingKey of Array.from(this.lastCreatorRowHashes.keys())) {
            if (existingKey.startsWith(scopePrefix) && !nextRowHashMap.has(existingKey)) {
              this.lastCreatorRowHashes.delete(existingKey);
            }
          }
        }
        for (const [k, v] of nextRowHashMap.entries()) {
          this.lastCreatorRowHashes.set(k, v);
        }
        this.ioMetrics.creatorRowSkips += skippedRowCount;
        this.ioMetrics.creatorRowWrites += changedRows.length;
      };

      let lastErr: unknown = null;

      if (this.shouldUsePostgres(cfg)) {
        try {
          const pool = this.getOrCreatePool(cfg.dbUrl!);
          await this.ensurePostgresSchema(pool);
          const client = await pool.connect();
          try {
            await client.query('BEGIN');
            await client.query(
              `INSERT INTO alix_bot_accounts_vault (scope, snapshot_json, user_count, updated_at, writer_node)
               VALUES ($1, $2, $3, $4, $5)
               ON CONFLICT (scope) DO UPDATE SET
                 snapshot_json = EXCLUDED.snapshot_json,
                 user_count = EXCLUDED.user_count,
                 updated_at = EXCLUDED.updated_at,
                 writer_node = EXCLUDED.writer_node`,
              [cfg.scope, mergedJson, userCount, now, writerNode]
            );
            this.ioMetrics.dbWrites++;

            // Batch multi-row upsert ONLY for changed Bot Creator rows (eliminates N round-trips & unchanged row WAL!)
            const ROW_CHUNK = 50;
            for (let i = 0; i < changedRows.length; i += ROW_CHUNK) {
              const slice = changedRows.slice(i, i + ROW_CHUNK);
              const placeholders: string[] = [];
              const values: any[] = [];
              for (let j = 0; j < slice.length; j++) {
                const r = slice[j];
                const b = j * 13;
                placeholders.push(
                  `($${b + 1},$${b + 2},$${b + 3},$${b + 4},$${b + 5},$${b + 6},$${b + 7},$${b + 8},$${b + 9},$${b + 10},$${b + 11},$${b + 12},$${b + 13})`
                );
                values.push(
                  r.id,
                  r.scope,
                  r.username,
                  r.email,
                  r.bot_name,
                  r.custom_slug,
                  r.whatsapp_number,
                  r.paired_phones_json,
                  r.plan_tier,
                  r.connection_status,
                  r.routed_node,
                  r.created_at,
                  r.updated_at
                );
              }
              await client.query(
                `INSERT INTO alix_bot_creator_users (
                  id, scope, username, email, bot_name, custom_slug, whatsapp_number,
                  paired_phones_json, plan_tier, connection_status, routed_node, created_at, updated_at
                ) VALUES ${placeholders.join(',')}
                ON CONFLICT (id) DO UPDATE SET
                  scope = EXCLUDED.scope,
                  username = EXCLUDED.username,
                  email = EXCLUDED.email,
                  bot_name = EXCLUDED.bot_name,
                  custom_slug = EXCLUDED.custom_slug,
                  whatsapp_number = EXCLUDED.whatsapp_number,
                  paired_phones_json = EXCLUDED.paired_phones_json,
                  plan_tier = EXCLUDED.plan_tier,
                  connection_status = EXCLUDED.connection_status,
                  routed_node = EXCLUDED.routed_node,
                  updated_at = EXCLUDED.updated_at`,
                values
              );
              this.ioMetrics.dbWrites++;
            }

            if (options?.allowDeletion) {
              const activeIds = allRows.map((r) => r.id);
              if (activeIds.length === 0) {
                await client.query('DELETE FROM alix_bot_creator_users WHERE scope = $1', [cfg.scope]);
              } else {
                await client.query(
                  'DELETE FROM alix_bot_creator_users WHERE scope = $1 AND NOT (id = ANY($2::text[]))',
                  [cfg.scope, activeIds]
                );
              }
              this.ioMetrics.dbWrites++;
            }

            await client.query('COMMIT');
          } catch (txErr) {
            await client.query('ROLLBACK').catch(() => {});
            throw txErr;
          } finally {
            client.release();
          }

          recordConfirmedRowHashes();
          this.lastAccountsPushAt = now;
          this.lastAccountsSnapshotHash = mergedHash;
          this.lastKnownAccountCount = userCount;
          this.lastError = null;
          this.needsSqlSetup = false;
          return { ok: true, mergedSnapshotJson: mergedJson, userCount };
        } catch (err) {
          lastErr = err;
          this.notePostgresFailure(err, Boolean(cfg.restUrl && cfg.serviceRoleKey));
          this.lastError = sanitizeSupabaseError(err);
        }
      }

      if (cfg.restUrl && cfg.serviceRoleKey) {
        try {
          this.ioMetrics.dbWrites++;
          const vaultRes = await this.restRequest(cfg, 'alix_bot_accounts_vault?on_conflict=scope', {
            method: 'POST',
            headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
            body: JSON.stringify([
              {
                scope: cfg.scope,
                snapshot_json: mergedJson,
                user_count: userCount,
                updated_at: now,
                writer_node: writerNode,
              },
            ]),
          });
          if (vaultRes.ok) {
            if (changedRows.length > 0) {
              this.ioMetrics.dbWrites++;
              await this.restRequest(cfg, 'alix_bot_creator_users?on_conflict=id', {
                method: 'POST',
                headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
                body: JSON.stringify(changedRows),
              }).catch(() => {});
            }
            recordConfirmedRowHashes();
            this.lastAccountsPushAt = now;
            this.lastAccountsSnapshotHash = mergedHash;
            this.lastKnownAccountCount = userCount;
            this.lastError = null;
            this.needsSqlSetup = false;
            return { ok: true, mergedSnapshotJson: mergedJson, userCount };
          }
          if (vaultRes.missingTable) {
            this.needsSqlSetup = true;
          }
          lastErr = new Error(vaultRes.errorText || `Supabase REST HTTP ${vaultRes.status}`);
        } catch (err) {
          lastErr = err;
        }
      }

      this.lastError = sanitizeSupabaseError(lastErr);
      return { ok: false, mergedSnapshotJson: mergedJson, userCount };
    });
  }

  public async pullClusterServers(env: NodeJS.ProcessEnv = process.env): Promise<{
    ok: boolean;
    state: SupabaseClusterServersState | null;
  }> {
    const cfg = getSupabaseVaultConfig(env);
    if (!cfg.configured) {
      this.lastClusterPullFailed = false;
      return { ok: true, state: null };
    }

    let lastErr: unknown = null;

    if (this.shouldUsePostgres(cfg)) {
      try {
        const pool = this.getOrCreatePool(cfg.dbUrl!);
        await this.ensurePostgresSchema(pool);
        this.ioMetrics.dbReads++;
        const res = await pool.query<{
          worker_urls_json: string;
          strategy: string;
          primary_url: string;
          explicit_empty: boolean;
          updated_at: string | number;
        }>(
          'SELECT worker_urls_json, strategy, primary_url, explicit_empty, updated_at FROM alix_cluster_servers WHERE scope = $1 LIMIT 1',
          [cfg.scope]
        );
        this.lastServersPullAt = Date.now();
        this.lastClusterPullFailed = false;
        this.lastError = null;
        this.needsSqlSetup = false;
        const row = res.rows[0];
        if (!row) {
          return { ok: true, state: null };
        }
        let parsedUrls: string[] = [];
        try {
          const arr = JSON.parse(row.worker_urls_json || '[]');
          if (Array.isArray(arr)) parsedUrls = normalizeServerUrlsList(arr);
        } catch {}
        this.lastKnownServerCount = parsedUrls.length;
        const state: SupabaseClusterServersState = {
          workerUrls: parsedUrls,
          strategy: row.strategy === 'fill_local_first' ? 'fill_local_first' : 'least_loaded',
          primaryUrl: String(row.primary_url || ''),
          explicitEmpty: Boolean(row.explicit_empty),
          updatedAt: Number(row.updated_at || 0),
        };
        this.lastServersStateHash = computeClusterServersHash(state);
        return { ok: true, state };
      } catch (err) {
        lastErr = err;
        this.notePostgresFailure(err, Boolean(cfg.restUrl && cfg.serviceRoleKey));
        this.lastError = sanitizeSupabaseError(err);
      }
    }

    if (cfg.restUrl && cfg.serviceRoleKey) {
      try {
        this.ioMetrics.dbReads++;
        const res = await this.restRequest<Array<{
          worker_urls_json?: string;
          strategy?: string;
          primary_url?: string;
          explicit_empty?: boolean;
          updated_at?: number;
        }>>(
          cfg,
          `alix_cluster_servers?scope=eq.${encodeURIComponent(cfg.scope)}&select=worker_urls_json,strategy,primary_url,explicit_empty,updated_at&limit=1`,
          { method: 'GET' }
        );
        if (res.ok) {
          this.lastServersPullAt = Date.now();
          this.lastClusterPullFailed = false;
          this.lastError = null;
          this.needsSqlSetup = false;
          const row = Array.isArray(res.data) ? res.data[0] : null;
          if (!row) {
            return { ok: true, state: null };
          }
          let parsedUrls: string[] = [];
          try {
            const arr = JSON.parse(row.worker_urls_json || '[]');
            if (Array.isArray(arr)) parsedUrls = normalizeServerUrlsList(arr);
          } catch {}
          this.lastKnownServerCount = parsedUrls.length;
          const state: SupabaseClusterServersState = {
            workerUrls: parsedUrls,
            strategy: row.strategy === 'fill_local_first' ? 'fill_local_first' : 'least_loaded',
            primaryUrl: String(row.primary_url || ''),
            explicitEmpty: Boolean(row.explicit_empty),
            updatedAt: Number(row.updated_at || 0),
          };
          this.lastServersStateHash = computeClusterServersHash(state);
          return { ok: true, state };
        }
        if (res.missingTable) {
          this.needsSqlSetup = true;
        }
        lastErr = new Error(res.errorText || `Supabase REST HTTP ${res.status}`);
      } catch (err) {
        lastErr = err;
      }
    }

    this.lastClusterPullFailed = true;
    this.lastError = sanitizeSupabaseError(lastErr);
    return { ok: false, state: null };
  }

  public async pushClusterServers(
    localState: SupabaseClusterServersState,
    options?: {
      allowEmptyOverwrite?: boolean;
      explicitlyRemovedUrls?: Iterable<string>;
      env?: NodeJS.ProcessEnv;
    }
  ): Promise<{ ok: boolean; mergedState: SupabaseClusterServersState }> {
    const env = options?.env || process.env;
    const cfg = getSupabaseVaultConfig(env);
    if (!cfg.configured) {
      return { ok: false, mergedState: localState };
    }

    return await this.enqueueWrite(async () => {
      const removedList = options?.explicitlyRemovedUrls ? Array.from(options.explicitlyRemovedUrls) : [];
      const localHash = computeClusterServersHash(localState);

      // Fast-path RAM guard: if cluster server state is canonically identical to the last
      // confirmed pulled/pushed state and no deletion/empty-overwrite was requested, skip BOTH read and write!
      if (
        !options?.allowEmptyOverwrite &&
        removedList.length === 0 &&
        !this.lastClusterPullFailed &&
        this.lastServersStateHash &&
        this.lastServersStateHash === localHash
      ) {
        this.ioMetrics.skippedReads++;
        this.ioMetrics.skippedWrites++;
        return { ok: true, mergedState: localState };
      }

      // CRITICAL ANTI-WIPE GUARD: If pre-write read verification fails (!pulled.ok), ALWAYS abort
      // so a restarted dyno with 1 local server can NEVER overwrite all 9+ saved Heroku worker servers!
      const pulled = await this.pullClusterServers(env);
      if (!pulled.ok) {
        return { ok: false, mergedState: localState };
      }

      const merged = mergeClusterServerStates(localState, pulled.state, {
        allowEmptyOverwrite: options?.allowEmptyOverwrite,
        explicitlyRemovedUrls: removedList,
      });

      const mergedHash = computeClusterServersHash(merged);
      const remoteHash = pulled.state ? computeClusterServersHash(pulled.state) : null;
      if (remoteHash !== null && mergedHash === remoteHash) {
        this.ioMetrics.skippedWrites++;
        this.lastServersStateHash = mergedHash;
        this.lastKnownServerCount = merged.workerUrls.length;
        return { ok: true, mergedState: merged };
      }

      const urlsJson = JSON.stringify(merged.workerUrls);
      const now = Date.now();
      let lastErr: unknown = null;

      if (this.shouldUsePostgres(cfg)) {
        try {
          const pool = this.getOrCreatePool(cfg.dbUrl!);
          await this.ensurePostgresSchema(pool);
          this.ioMetrics.dbWrites++;
          await pool.query(
            `INSERT INTO alix_cluster_servers (scope, worker_urls_json, strategy, primary_url, explicit_empty, updated_at)
             VALUES ($1, $2, $3, $4, $5, $6)
             ON CONFLICT (scope) DO UPDATE SET
               worker_urls_json = EXCLUDED.worker_urls_json,
               strategy = EXCLUDED.strategy,
               primary_url = EXCLUDED.primary_url,
               explicit_empty = EXCLUDED.explicit_empty,
               updated_at = EXCLUDED.updated_at`,
            [
              cfg.scope,
              urlsJson,
              merged.strategy,
              merged.primaryUrl,
              Boolean(merged.explicitEmpty),
              now,
            ]
          );
          this.lastServersPushAt = now;
          this.lastServersStateHash = mergedHash;
          this.lastKnownServerCount = merged.workerUrls.length;
          this.lastError = null;
          this.needsSqlSetup = false;
          return { ok: true, mergedState: merged };
        } catch (err) {
          lastErr = err;
          this.notePostgresFailure(err, Boolean(cfg.restUrl && cfg.serviceRoleKey));
          this.lastError = sanitizeSupabaseError(err);
        }
      }

      if (cfg.restUrl && cfg.serviceRoleKey) {
        try {
          this.ioMetrics.dbWrites++;
          const res = await this.restRequest(cfg, 'alix_cluster_servers?on_conflict=scope', {
            method: 'POST',
            headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
            body: JSON.stringify([
              {
                scope: cfg.scope,
                worker_urls_json: urlsJson,
                strategy: merged.strategy,
                primary_url: merged.primaryUrl,
                explicit_empty: Boolean(merged.explicitEmpty),
                updated_at: now,
              },
            ]),
          });
          if (res.ok) {
            this.lastServersPushAt = now;
            this.lastServersStateHash = mergedHash;
            this.lastKnownServerCount = merged.workerUrls.length;
            this.lastError = null;
            this.needsSqlSetup = false;
            return { ok: true, mergedState: merged };
          }
          if (res.missingTable) {
            this.needsSqlSetup = true;
          }
          lastErr = new Error(res.errorText || `Supabase REST HTTP ${res.status}`);
        } catch (err) {
          lastErr = err;
        }
      }

      this.lastError = sanitizeSupabaseError(lastErr);
      return { ok: false, mergedState: merged };
    });
  }

  public async testConnection(
    env: NodeJS.ProcessEnv = process.env,
    options?: { force?: boolean; cacheTtlMs?: number }
  ): Promise<SupabaseHealthProbeResult> {
    const cfg = getSupabaseVaultConfig(env);
    if (!cfg.configured) {
      return {
        ...this.getStatus(env),
        connected: false,
        latencyMs: null,
        tablesReady: false,
        setupSql: null,
        lastError:
          'Set SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY (or SUPABASE_DB_URL) in Heroku Config Vars or save them below.',
      };
    }

    const keyTag = cfg.serviceRoleKey
      ? crypto.createHash('sha256').update(cfg.serviceRoleKey, 'utf8').digest('hex').slice(0, 12)
      : '';
    const probeKey = `${cfg.scope}|${cfg.mode}|${cfg.restUrl || ''}|${cfg.dbUrl ? 'pg' : ''}|${keyTag}`;
    const force = Boolean(options?.force);

    if (!force && this.lastHealthProbeCache && this.lastHealthProbeCache.key === probeKey) {
      const ttl =
        options?.cacheTtlMs ?? (this.lastHealthProbeCache.result.connected ? 20_000 : 8_000);
      if (Date.now() - this.lastHealthProbeCache.at < ttl) {
        this.ioMetrics.skippedReads++;
        return { ...this.lastHealthProbeCache.result };
      }
    }

    if (!force && this.healthProbeInFlight && this.healthProbeInFlight.key === probeKey) {
      return await this.healthProbeInFlight.promise;
    }

    const runProbe = async (): Promise<SupabaseHealthProbeResult> => {
    const startedAt = Date.now();
    let connected = false;
    let missingTable = false;
    let probeErr: unknown = null;
    const hasRest = Boolean(cfg.restUrl && cfg.serviceRoleKey);

    if (this.shouldUsePostgres(cfg)) {
      try {
        this.ioMetrics.dbReads += 2;
        const pool = this.getOrCreatePool(cfg.dbUrl!);
        await this.ensurePostgresSchema(pool);
        const [accRes, srvRes] = await Promise.all([
          pool.query<{ user_count: number }>(
            'SELECT user_count FROM alix_bot_accounts_vault WHERE scope = $1 LIMIT 1',
            [cfg.scope]
          ),
          pool.query<{ worker_urls_json: string }>(
            'SELECT worker_urls_json FROM alix_cluster_servers WHERE scope = $1 LIMIT 1',
            [cfg.scope]
          ),
        ]);
        if (accRes.rows[0] && Number.isFinite(Number(accRes.rows[0].user_count))) {
          this.lastKnownAccountCount = Number(accRes.rows[0].user_count);
        }
        if (srvRes.rows[0]?.worker_urls_json) {
          try {
            const arr = JSON.parse(srvRes.rows[0].worker_urls_json);
            if (Array.isArray(arr)) this.lastKnownServerCount = normalizeServerUrlsList(arr).length;
          } catch {}
        }
        this.pgDisabledUntil = 0;
        this.lastAccountsPullFailed = false;
        this.lastClusterPullFailed = false;
        this.lastError = null;
        this.needsSqlSetup = false;
        connected = true;
      } catch (err) {
        probeErr = err;
        this.notePostgresFailure(err, hasRest);
        this.lastError = sanitizeSupabaseError(err);
      }
    }

    if (!connected && hasRest) {
      this.ioMetrics.dbReads += 2;
      const probeOpts = { timeoutMs: 4_500, fallbackTimeoutMs: 7_500 };
      const [accSettled, srvSettled] = await Promise.allSettled([
        this.restRequest<Array<{ user_count?: number }>>(
          cfg,
          `alix_bot_accounts_vault?scope=eq.${encodeURIComponent(cfg.scope)}&select=user_count&limit=1`,
          { method: 'GET' },
          probeOpts
        ),
        this.restRequest<Array<{ worker_urls_json?: string }>>(
          cfg,
          `alix_cluster_servers?scope=eq.${encodeURIComponent(cfg.scope)}&select=worker_urls_json&limit=1`,
          { method: 'GET' },
          probeOpts
        ),
      ]);

      const accRes = accSettled.status === 'fulfilled' ? accSettled.value : null;
      const srvRes = srvSettled.status === 'fulfilled' ? srvSettled.value : null;
      const accErr = accSettled.status === 'rejected' ? accSettled.reason : null;
      const srvErr = srvSettled.status === 'rejected' ? srvSettled.reason : null;

      if (accRes?.missingTable || srvRes?.missingTable) {
        missingTable = true;
      }

      const accAuthFailed = Boolean(accRes && (accRes.status === 401 || accRes.status === 403));
      const srvAuthFailed = Boolean(srvRes && (srvRes.status === 401 || srvRes.status === 403));

      if (accRes?.ok || (srvRes?.ok && !accAuthFailed)) {
        if (accRes?.ok) {
          const row = Array.isArray(accRes.data) ? accRes.data[0] : null;
          if (row && Number.isFinite(Number(row.user_count))) {
            this.lastKnownAccountCount = Number(row.user_count);
          }
        }
        if (srvRes?.ok) {
          const srvRow = Array.isArray(srvRes.data) ? srvRes.data[0] : null;
          if (srvRow?.worker_urls_json) {
            try {
              const arr = JSON.parse(srvRow.worker_urls_json);
              if (Array.isArray(arr)) this.lastKnownServerCount = normalizeServerUrlsList(arr).length;
            } catch {}
          }
        }
        this.lastAccountsPullFailed = !accRes?.ok;
        this.lastClusterPullFailed = !srvRes?.ok;
        if (accRes?.ok && srvRes?.ok) {
          this.lastError = null;
        } else {
          const partialErr = !accRes?.ok
            ? accRes?.errorText || sanitizeSupabaseError(accErr)
            : srvRes?.errorText || sanitizeSupabaseError(srvErr);
          this.lastError = sanitizeSupabaseError(partialErr);
        }
        this.needsSqlSetup = missingTable;
        connected = true;
      } else if (accAuthFailed || srvAuthFailed) {
        const authRes = accAuthFailed ? accRes : srvRes;
        probeErr = new Error(authRes?.errorText || `Supabase REST HTTP ${authRes?.status}`);
      } else if (missingTable) {
        // Sessions-only NEW Supabase project compatibility:
        // If alix_bot_accounts_vault and alix_cluster_servers were intentionally omitted
        // (NEW_SUPABASE_SETUP.sql), verify alix_wa_sessions directly before flagging setup needed.
        let sessionsReady = false;
        try {
          this.ioMetrics.dbReads += 1;
          const sessRes = await this.restRequest<Array<{ phone?: string }>>(
            cfg,
            `alix_wa_sessions?scope=eq.${encodeURIComponent(cfg.scope)}&select=phone&limit=1`,
            { method: 'GET' },
            probeOpts
          );
          if (sessRes.ok) {
            sessionsReady = true;
          } else if (sessRes.status === 401 || sessRes.status === 403) {
            probeErr = new Error(sessRes.errorText || `Supabase REST HTTP ${sessRes.status}`);
          }
        } catch {
          sessionsReady = false;
        }

        if (sessionsReady) {
          this.incrementalStoreReady = true;
          this.useFallbackForSessions = false;
          this.lastAccountsPullFailed = true;
          this.lastClusterPullFailed = true;
          this.needsSqlSetup = false;
          this.lastError = null;
          connected = true;
        } else if (!probeErr) {
          this.needsSqlSetup = true;
          probeErr = new Error(
            accRes?.errorText || srvRes?.errorText || 'Supabase tables missing — run NEW_SUPABASE_SETUP.sql or supabase_schema.sql.'
          );
        }
      } else {
        const firstErr = accErr || srvErr || (accRes ? new Error(accRes.errorText) : new Error(srvRes?.errorText || 'Supabase probe failed'));
        // If table probes timed out, run a fast 4s IPv4 gateway check (no Postgres table scan)
        // to pinpoint whether the issue is network reachability, auth key, or slow Postgres wakeup.
        if (isSupabaseTimeoutOrNetworkError(firstErr)) {
          try {
            const gwRes = await fetchSupabaseViaNodeHttp(
              `${cfg.restUrl}/rest/v1/`,
              {
                method: 'GET',
                headers: buildSupabaseRestHeaders(cfg.serviceRoleKey!, undefined, {
                  includeContentType: false,
                }),
              },
              { timeoutMs: 6_000, family: 4 }
            );
            if (gwRes.status === 401 || gwRes.status === 403) {
              probeErr = new Error(formatSupabaseRestError(gwRes.status, gwRes.text, cfg.serviceRoleKey));
            } else if (gwRes.ok) {
              probeErr = new Error(
                'Supabase API is reachable and key is valid, but database table query timed out (Postgres DB may be waking up or busy).'
              );
            } else {
              probeErr = new Error(
                `Connection to ${cfg.hostLabel || 'Supabase'} timed out on table query (gateway HTTP ${gwRes.status}).`
              );
            }
          } catch (gwErr) {
            // /rest/v1/ with a valid key asks PostgREST to introspect Postgres (can hang if DB is paused/overloaded).
            // First check /auth/v1/health WITH the user's apikey (GoTrue does not hit PostgREST),
            // then fall back to a no-key edge ping to separate Kong reachability from Postgres/PostgREST hangs.
            let authHealthStatus: number | null = null;
            let authHealthBody = '';
            try {
              const authRes = await fetchSupabaseViaNodeHttp(
                `${cfg.restUrl}/auth/v1/health`,
                {
                  method: 'GET',
                  headers: buildSupabaseRestHeaders(cfg.serviceRoleKey!, undefined, {
                    includeContentType: false,
                  }),
                },
                { timeoutMs: 3_000, family: 4 }
              );
              authHealthStatus = authRes.status;
              authHealthBody = authRes.text;
            } catch {
              authHealthStatus = null;
            }

            if (authHealthStatus === 401 || authHealthStatus === 403) {
              probeErr = new Error(formatSupabaseRestError(authHealthStatus, authHealthBody, cfg.serviceRoleKey));
            } else if (authHealthStatus !== null && authHealthStatus >= 200 && authHealthStatus < 300) {
              probeErr = new Error(
                `Supabase Auth/Edge is healthy & key is valid, but Postgres/PostgREST timed out — restart DB or check Disk IO in Supabase Dashboard.`
              );
            } else {
              let edgeReachable = authHealthStatus !== null && authHealthStatus > 0;
              if (!edgeReachable) {
                try {
                  const edgeRes = await fetchSupabaseViaNodeHttp(
                    `${cfg.restUrl}/auth/v1/health`,
                    { method: 'GET' },
                    { timeoutMs: 2_500, family: 4 }
                  );
                  edgeReachable = edgeRes.status > 0;
                } catch {
                  edgeReachable = false;
                }
              }
              if (edgeReachable) {
                probeErr = new Error(
                  `Supabase edge (${cfg.hostLabel || 'host'}) IS reachable, but Postgres/PostgREST timed out — project may be paused, waking up, or overloaded. Check Supabase Dashboard.`
                );
              } else {
                probeErr = new Error(
                  `Connection to ${cfg.hostLabel || 'Supabase'} timed out from server (${sanitizeSupabaseError(gwErr)}).`
                );
              }
            }
          }
        } else {
          probeErr = firstErr;
        }
      }
    }

    if (!connected) {
      this.lastAccountsPullFailed = true;
      this.lastClusterPullFailed = true;
      this.lastError = sanitizeSupabaseError(probeErr);
      if (missingTable) {
        this.needsSqlSetup = true;
      }
    }

    const latencyMs = Date.now() - startedAt;

    const result: SupabaseHealthProbeResult = {
      ...this.getStatus(env),
      connected,
      latencyMs,
      accountCount: this.lastKnownAccountCount,
      serverCount: this.lastKnownServerCount,
      tablesReady: connected && !this.needsSqlSetup,
      setupSql: SUPABASE_SETUP_SQL,
    };
    this.lastHealthProbeCache = { key: probeKey, result, at: Date.now() };
    return result;
    };

    const p = runProbe().finally(() => {
      if (this.healthProbeInFlight?.promise === p) {
        this.healthProbeInFlight = null;
      }
    });
    this.healthProbeInFlight = { key: probeKey, promise: p };
    return await p;
  }

  /**
   * Resets cached pools, fallback flags, SHA-256 dedupe hashes, and pull-failure markers
   * so updating Supabase URL/API Key in Admin Panel reconnects immediately without restart.
   */
  public async resetForReconfiguration(): Promise<void> {
    await this.closePool().catch(() => {});
    this.schemaReady = false;
    this.schemaPromise = null;
    this.pgDisabledUntil = 0;
    this.useFallbackForSessions = false;
    this.useFallbackForState = false;
    this.incrementalFallbackActive = false;
    this.incrementalStoreReady = false;
    this.needsSqlSetup = false;
    this.lastAccountsPullFailed = false;
    this.lastClusterPullFailed = false;
    this.lastSessionsPullFailed = false;
    this.lastStatePullFailed = false;
    this.lastError = null;
    this.lastAccountsSnapshotHash = null;
    this.lastServersStateHash = null;
    this.lastHealthProbeCache = null;
    this.healthProbeInFlight = null;
    this.lastSessionCountRefreshedAt = 0;
    this.lastCreatorRowHashes.clear();
    this.lastSessionHashes.clear();
    this.lastStateHashes.clear();
    this.knownSessionKeysByNode.clear();
    this.incrementalSessionCount = 0;
  }

  public async refreshIncrementalSessionCount(
    env: NodeJS.ProcessEnv = process.env,
    options?: { force?: boolean; cacheTtlMs?: number }
  ): Promise<number> {
    const cfg = getSupabaseVaultConfig(env);
    if (!cfg.configured) return 0;

    const ttlMs = options?.cacheTtlMs ?? 60_000;
    if (
      !options?.force &&
      this.lastSessionCountRefreshedAt > 0 &&
      Date.now() - this.lastSessionCountRefreshedAt < ttlMs
    ) {
      this.ioMetrics.skippedReads++;
      return this.incrementalSessionCount;
    }

    if (this.shouldUsePostgres(cfg)) {
      try {
        const pool = this.getOrCreatePool(cfg.dbUrl!);
        await this.ensurePostgresSchema(pool);
        this.ioMetrics.dbReads++;
        const res = await pool.query<{ cnt: string | number }>(
          'SELECT COUNT(*)::int AS cnt FROM alix_wa_sessions WHERE scope = $1',
          [cfg.scope]
        );
        const cnt = Number(res.rows[0]?.cnt || 0);
        if (cnt > this.incrementalSessionCount) {
          this.incrementalSessionCount = cnt;
        }
        this.lastSessionCountRefreshedAt = Date.now();
        return Math.max(cnt, this.incrementalSessionCount);
      } catch (err) {
        this.notePostgresFailure(err, Boolean(cfg.restUrl && cfg.serviceRoleKey));
      }
    }

    if (cfg.restUrl && cfg.serviceRoleKey && !this.useFallbackForSessions) {
      this.ioMetrics.dbReads++;
      const url = `${cfg.restUrl}/rest/v1/alix_wa_sessions?scope=eq.${encodeURIComponent(cfg.scope)}&select=phone`;
      const headers = buildSupabaseRestHeaders(
        cfg.serviceRoleKey,
        { Prefer: 'count=exact' },
        { includeContentType: false }
      );
      const parseRange = (range: string) => {
        const slashIdx = range.indexOf('/');
        if (slashIdx === -1) return null;
        const total = parseInt(range.slice(slashIdx + 1), 10);
        return Number.isFinite(total) && total >= 0 ? total : null;
      };
      try {
        const res = await fetch(url, {
          method: 'HEAD',
          headers,
          signal: AbortSignal.timeout(6_000),
        });
        const total = parseRange(res.headers.get('content-range') || '');
        if (total !== null) {
          this.incrementalSessionCount = Math.max(total, this.incrementalSessionCount);
          this.lastSessionCountRefreshedAt = Date.now();
          return this.incrementalSessionCount;
        }
      } catch {
        try {
          const fbRes = await fetchSupabaseViaNodeHttp(
            url,
            { method: 'HEAD', headers },
            { timeoutMs: 8_000, family: 4 }
          );
          const total = parseRange(fbRes.headers['content-range'] || '');
          if (total !== null) {
            this.incrementalSessionCount = Math.max(total, this.incrementalSessionCount);
            this.lastSessionCountRefreshedAt = Date.now();
            return this.incrementalSessionCount;
          }
        } catch {}
      }
    }

    return this.incrementalSessionCount;
  }

  /**
   * High-throughput batched session upsert for 1,000+ sessions:
   * Only serializes & uploads sessions whose content hash changed since last confirmed sync.
   */
  public async upsertSessionsBatch(
    nodeScopeRaw: string,
    entries: VaultSessionEntry[],
    env: NodeJS.ProcessEnv = process.env
  ): Promise<{ synced: number; failed: number }> {
    const cfg = getSupabaseVaultConfig(env);
    if (!cfg.configured || !Array.isArray(entries) || entries.length === 0) {
      return { synced: 0, failed: 0 };
    }

    const nodeScope = sanitizeNodeScope(nodeScopeRaw);
    const now = Date.now();
    const pendingRows: Array<{
      phone: string;
      role: 'primary' | 'secondary';
      userJid: string;
      payloadEnc: string;
      cacheKey: string;
      contentHash: string;
    }> = [];
    let skippedUnchanged = 0;

    for (const entry of entries) {
      const cleanPhone = String(entry?.phone || '').replace(/\D/g, '');
      if (!cleanPhone || !entry?.files?.['creds.json']) continue;
      const role: 'primary' | 'secondary' = entry.role === 'primary' ? 'primary' : 'secondary';
      const userJid = entry.userJid || `${cleanPhone}@s.whatsapp.net`;
      const cacheKey = `${cfg.scope}:${nodeScope}:${cleanPhone}`;
      const contentHash = computeSessionContentHash(entry.files, role, userJid);
      if (this.lastSessionHashes.get(cacheKey) === contentHash) {
        this.ioMetrics.skippedWrites++;
        skippedUnchanged++;
        continue;
      }
      const payloadEnc = encryptSupabaseRowPayload(
        {
          phone: cleanPhone,
          role,
          userJid,
          files: entry.files,
          updatedAt: Number(entry.updatedAt || now),
        },
        env
      );
      pendingRows.push({ phone: cleanPhone, role, userJid, payloadEnc, cacheKey, contentHash });
    }

    if (pendingRows.length === 0) {
      return { synced: skippedUnchanged, failed: 0 };
    }

    let syncedNew = 0;
    let failedCount = 0;

    if (this.shouldUsePostgres(cfg)) {
      try {
        const pool = this.getOrCreatePool(cfg.dbUrl!);
        await this.ensurePostgresSchema(pool);
        const client = await pool.connect();
        try {
          const CHUNK = 40;
          for (let i = 0; i < pendingRows.length; i += CHUNK) {
            const slice = pendingRows.slice(i, i + CHUNK);
            const values: any[] = [];
            const placeholders: string[] = [];
            for (let j = 0; j < slice.length; j++) {
              const r = slice[j];
              const base = j * 7;
              placeholders.push(
                `($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5}, $${base + 6}, $${base + 7})`
              );
              values.push(cfg.scope, nodeScope, r.phone, r.role, r.userJid, r.payloadEnc, now);
            }
            this.ioMetrics.dbWrites++;
            await client.query(
              `INSERT INTO alix_wa_sessions (scope, node_scope, phone, role, user_jid, payload_enc, updated_at)
               VALUES ${placeholders.join(',')}
               ON CONFLICT (scope, node_scope, phone) DO UPDATE SET
                 role = EXCLUDED.role,
                 user_jid = EXCLUDED.user_jid,
                 payload_enc = EXCLUDED.payload_enc,
                 updated_at = EXCLUDED.updated_at`,
              values
            );
            for (const r of slice) {
              this.lastSessionHashes.set(r.cacheKey, r.contentHash);
              this.trackNodeSessionPhone(nodeScope, r.phone, true);
            }
            syncedNew += slice.length;
          }
          this.incrementalStoreReady = true;
          this.lastIncrementalSyncAt = now;
          this.lastError = null;
          return { synced: skippedUnchanged + syncedNew, failed: 0 };
        } finally {
          client.release();
        }
      } catch (err) {
        this.notePostgresFailure(err, Boolean(cfg.restUrl && cfg.serviceRoleKey));
        this.lastError = sanitizeSupabaseError(err);
      }
    }

    if (cfg.restUrl && cfg.serviceRoleKey) {
      const CHUNK = 20;
      for (let i = 0; i < pendingRows.length; i += CHUNK) {
        const slice = pendingRows.slice(i, i + CHUNK);
        try {
          if (!this.useFallbackForSessions) {
            this.ioMetrics.dbWrites++;
            const res = await this.restRequest(cfg, 'alix_wa_sessions?on_conflict=scope,node_scope,phone', {
              method: 'POST',
              headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
              body: JSON.stringify(
                slice.map((r) => ({
                  scope: cfg.scope,
                  node_scope: nodeScope,
                  phone: r.phone,
                  role: r.role,
                  user_jid: r.userJid,
                  payload_enc: r.payloadEnc,
                  updated_at: now,
                }))
              ),
            });
            if (res.ok) {
              for (const r of slice) {
                this.lastSessionHashes.set(r.cacheKey, r.contentHash);
                this.trackNodeSessionPhone(nodeScope, r.phone, true);
              }
              syncedNew += slice.length;
              this.incrementalStoreReady = true;
              this.lastIncrementalSyncAt = now;
              this.lastError = null;
              continue;
            }
            if (res.missingTable) {
              this.useFallbackForSessions = true;
            } else {
              this.lastError = sanitizeSupabaseError(res.errorText || `HTTP ${res.status}`);
              failedCount += slice.length;
              continue;
            }
          }

          if (this.useFallbackForSessions) {
            const fbRes = await this.restRequest(cfg, 'alix_bot_accounts_vault?on_conflict=scope', {
              method: 'POST',
              headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
              body: JSON.stringify(
                slice.map((r) => ({
                  scope: buildFallbackSessionScopeKey(cfg.scope, nodeScope, r.phone),
                  snapshot_json: r.payloadEnc,
                  user_count: r.role === 'primary' ? 1 : 0,
                  updated_at: now,
                  writer_node: `${nodeScope}:${r.phone}`.slice(0, 120),
                }))
              ),
            });
            if (fbRes.ok) {
              for (const r of slice) {
                this.lastSessionHashes.set(r.cacheKey, r.contentHash);
                this.trackNodeSessionPhone(nodeScope, r.phone, true);
              }
              syncedNew += slice.length;
              this.incrementalStoreReady = true;
              this.incrementalFallbackActive = true;
              this.needsSqlSetup = false;
              this.lastIncrementalSyncAt = now;
              this.lastError = null;
            } else {
              if (fbRes.missingTable) this.needsSqlSetup = true;
              failedCount += slice.length;
            }
          }
        } catch (err) {
          this.lastError = sanitizeSupabaseError(err);
          failedCount += slice.length;
        }
      }
      return { synced: skippedUnchanged + syncedNew, failed: failedCount };
    }

    return { synced: skippedUnchanged, failed: pendingRows.length };
  }

  /**
   * Lightweight O(1) per-session upsert: encrypts and writes ONLY this single WhatsApp number's
   * essential auth files (~5-25KB) instead of re-serializing a giant multi-MB cluster monolith.
   */
  public async upsertSessionRow(
    nodeScopeRaw: string,
    entry: VaultSessionEntry,
    env: NodeJS.ProcessEnv = process.env
  ): Promise<boolean> {
    const cfg = getSupabaseVaultConfig(env);
    const cleanPhone = String(entry?.phone || '').replace(/\D/g, '');
    if (!cfg.configured || !cleanPhone || !entry?.files?.['creds.json']) {
      return false;
    }

    const nodeScope = sanitizeNodeScope(nodeScopeRaw);
    const cacheKey = `${cfg.scope}:${nodeScope}:${cleanPhone}`;
    const payloadObj = {
      phone: cleanPhone,
      role: entry.role === 'primary' ? 'primary' : 'secondary',
      userJid: entry.userJid || `${cleanPhone}@s.whatsapp.net`,
      files: entry.files,
      updatedAt: Number(entry.updatedAt || Date.now()),
    };
    const contentHash = computeSessionContentHash(
      payloadObj.files,
      payloadObj.role as 'primary' | 'secondary',
      payloadObj.userJid
    );
    if (this.lastSessionHashes.get(cacheKey) === contentHash) {
      this.ioMetrics.skippedWrites++;
      return true;
    }

    const payloadEnc = encryptSupabaseRowPayload(payloadObj, env);
    const now = Date.now();
    let lastErr: unknown = null;

    if (this.shouldUsePostgres(cfg)) {
      try {
        const pool = this.getOrCreatePool(cfg.dbUrl!);
        await this.ensurePostgresSchema(pool);
        this.ioMetrics.dbWrites++;
        await pool.query(
          `INSERT INTO alix_wa_sessions (scope, node_scope, phone, role, user_jid, payload_enc, updated_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7)
           ON CONFLICT (scope, node_scope, phone) DO UPDATE SET
             role = EXCLUDED.role,
             user_jid = EXCLUDED.user_jid,
             payload_enc = EXCLUDED.payload_enc,
             updated_at = EXCLUDED.updated_at`,
          [cfg.scope, nodeScope, cleanPhone, payloadObj.role, payloadObj.userJid, payloadEnc, now]
        );
        this.lastSessionHashes.set(cacheKey, contentHash);
        this.trackNodeSessionPhone(nodeScope, cleanPhone, true);
        this.incrementalStoreReady = true;
        this.lastIncrementalSyncAt = now;
        this.lastError = null;
        return true;
      } catch (err) {
        lastErr = err;
        this.notePostgresFailure(err, Boolean(cfg.restUrl && cfg.serviceRoleKey));
        this.lastError = sanitizeSupabaseError(err);
      }
    }

    if (cfg.restUrl && cfg.serviceRoleKey) {
      try {
        if (!this.useFallbackForSessions) {
          this.ioMetrics.dbWrites++;
          const res = await this.restRequest(cfg, 'alix_wa_sessions?on_conflict=scope,node_scope,phone', {
            method: 'POST',
            headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
            body: JSON.stringify([
              {
                scope: cfg.scope,
                node_scope: nodeScope,
                phone: cleanPhone,
                role: payloadObj.role,
                user_jid: payloadObj.userJid,
                payload_enc: payloadEnc,
                updated_at: now,
              },
            ]),
          });
          if (res.ok) {
            this.lastSessionHashes.set(cacheKey, contentHash);
            this.trackNodeSessionPhone(nodeScope, cleanPhone, true);
            this.incrementalStoreReady = true;
            this.lastIncrementalSyncAt = now;
            this.lastError = null;
            return true;
          }
          if (res.missingTable) {
            this.useFallbackForSessions = true;
          } else {
            lastErr = new Error(res.errorText || `Supabase REST HTTP ${res.status}`);
          }
        }

        if (this.useFallbackForSessions) {
          const fbScope = buildFallbackSessionScopeKey(cfg.scope, nodeScope, cleanPhone);
          const fbRes = await this.restRequest(cfg, 'alix_bot_accounts_vault?on_conflict=scope', {
            method: 'POST',
            headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
            body: JSON.stringify([
              {
                scope: fbScope,
                snapshot_json: payloadEnc,
                user_count: payloadObj.role === 'primary' ? 1 : 0,
                updated_at: now,
                writer_node: `${nodeScope}:${cleanPhone}`.slice(0, 120),
              },
            ]),
          });
          if (fbRes.ok) {
            this.lastSessionHashes.set(cacheKey, contentHash);
            this.trackNodeSessionPhone(nodeScope, cleanPhone, true);
            this.incrementalStoreReady = true;
            this.incrementalFallbackActive = true;
            this.needsSqlSetup = false;
            this.lastIncrementalSyncAt = now;
            this.lastError = null;
            return true;
          }
          if (fbRes.missingTable) {
            this.incrementalStoreReady = false;
            this.needsSqlSetup = true;
          }
          lastErr = new Error(fbRes.errorText || `Supabase REST HTTP ${fbRes.status}`);
        }
      } catch (err) {
        lastErr = err;
      }
    }

    if (lastErr) {
      this.lastError = sanitizeSupabaseError(lastErr);
    }
    return false;
  }

  /**
   * Lightweight O(1) single-session delete when a WhatsApp number logs out or is manually purged.
   */
  public async deleteSessionRow(
    nodeScopeRaw: string,
    phoneRaw: string,
    env: NodeJS.ProcessEnv = process.env
  ): Promise<boolean> {
    const cfg = getSupabaseVaultConfig(env);
    const cleanPhone = String(phoneRaw || '').replace(/\D/g, '');
    if (!cfg.configured || !cleanPhone) return false;

    const nodeScope = sanitizeNodeScope(nodeScopeRaw);
    const cacheKey = `${cfg.scope}:${nodeScope}:${cleanPhone}`;
    this.lastSessionHashes.delete(cacheKey);
    let lastErr: unknown = null;

    if (this.shouldUsePostgres(cfg)) {
      try {
        const pool = this.getOrCreatePool(cfg.dbUrl!);
        await this.ensurePostgresSchema(pool);
        await pool.query(
          'DELETE FROM alix_wa_sessions WHERE scope = $1 AND node_scope = $2 AND phone = $3',
          [cfg.scope, nodeScope, cleanPhone]
        );
        this.trackNodeSessionPhone(nodeScope, cleanPhone, false);
        this.incrementalStoreReady = true;
        this.lastIncrementalSyncAt = Date.now();
        this.lastError = null;
        return true;
      } catch (err) {
        lastErr = err;
        this.notePostgresFailure(err, Boolean(cfg.restUrl && cfg.serviceRoleKey));
        this.lastError = sanitizeSupabaseError(err);
      }
    }

    if (cfg.restUrl && cfg.serviceRoleKey) {
      try {
        if (!this.useFallbackForSessions) {
          const res = await this.restRequest(
            cfg,
            `alix_wa_sessions?scope=eq.${encodeURIComponent(cfg.scope)}&node_scope=eq.${encodeURIComponent(nodeScope)}&phone=eq.${encodeURIComponent(cleanPhone)}`,
            { method: 'DELETE', headers: { Prefer: 'return=minimal' } }
          );
          if (res.ok) {
            this.trackNodeSessionPhone(nodeScope, cleanPhone, false);
            this.incrementalStoreReady = true;
            this.lastIncrementalSyncAt = Date.now();
            this.lastError = null;
            return true;
          }
          if (res.missingTable) {
            this.useFallbackForSessions = true;
          } else {
            lastErr = new Error(res.errorText || `Supabase REST HTTP ${res.status}`);
          }
        }

        if (this.useFallbackForSessions) {
          const fbScope = buildFallbackSessionScopeKey(cfg.scope, nodeScope, cleanPhone);
          const fbRes = await this.restRequest(
            cfg,
            `alix_bot_accounts_vault?scope=eq.${encodeURIComponent(fbScope)}`,
            { method: 'DELETE', headers: { Prefer: 'return=minimal' } }
          );
          if (fbRes.ok) {
            this.trackNodeSessionPhone(nodeScope, cleanPhone, false);
            this.incrementalStoreReady = true;
            this.incrementalFallbackActive = true;
            this.lastIncrementalSyncAt = Date.now();
            this.lastError = null;
            return true;
          }
          if (fbRes.missingTable) {
            this.incrementalStoreReady = false;
            this.needsSqlSetup = true;
          }
          lastErr = new Error(fbRes.errorText || `Supabase REST HTTP ${fbRes.status}`);
        }
      } catch (err) {
        lastErr = err;
      }
    }

    if (lastErr) {
      this.lastError = sanitizeSupabaseError(lastErr);
    }
    return false;
  }

  /**
   * Pulls ONLY this server node's WhatsApp sessions directly from `alix_wa_sessions`
   * (typically ~100KB total instead of pulling a multi-MB 10-server monolith).
   */
  public async pullNodeSessions(
    nodeScopeRaw: string,
    env: NodeJS.ProcessEnv = process.env
  ): Promise<{
    ok: boolean;
    tableReady: boolean;
    sessions: Record<string, VaultSessionEntry>;
    primaryPhone: string | null;
  }> {
    const cfg = getSupabaseVaultConfig(env);
    if (!cfg.configured) {
      return { ok: true, tableReady: false, sessions: {}, primaryPhone: null };
    }

    const nodeScope = sanitizeNodeScope(nodeScopeRaw);
    const decodeRows = (
      rows: Array<{
        phone?: string;
        role?: string;
        user_jid?: string;
        payload_enc?: string;
        updated_at?: string | number;
      }>
    ) => {
      const sessions: Record<string, VaultSessionEntry> = {};
      let primaryPhone: string | null = null;
      let decryptFailures = 0;
      for (const row of rows) {
        const cleanPhone = String(row.phone || '').replace(/\D/g, '');
        if (!cleanPhone || !row.payload_enc) continue;
        const decoded = decryptSupabaseRowPayload<{
          phone?: string;
          role?: 'primary' | 'secondary';
          userJid?: string;
          files?: Record<string, string>;
          updatedAt?: number;
        }>(row.payload_enc, env);
        if (!decoded?.files || typeof decoded.files !== 'object' || !decoded.files['creds.json']) {
          decryptFailures++;
          continue;
        }
        const role: 'primary' | 'secondary' =
          row.role === 'primary' || decoded.role === 'primary' ? 'primary' : 'secondary';
        const userJid = String(row.user_jid || decoded.userJid || `${cleanPhone}@s.whatsapp.net`);
        const updatedAt = Number(row.updated_at || decoded.updatedAt || Date.now());
        sessions[cleanPhone] = {
          phone: cleanPhone,
          role,
          userJid,
          updatedAt,
          files: decoded.files,
        };
        if (role === 'primary' && !primaryPhone) {
          primaryPhone = cleanPhone;
        }
        const cacheKey = `${cfg.scope}:${nodeScope}:${cleanPhone}`;
        const hash = computeSessionContentHash(decoded.files, role, userJid);
        this.lastSessionHashes.set(cacheKey, hash);
      }
      return { sessions, primaryPhone, decryptFailures };
    };

    const finalizeDecodedSessions = (
      parsed: {
        sessions: Record<string, VaultSessionEntry>;
        primaryPhone: string | null;
        decryptFailures: number;
      },
      usedFallback = false
    ) => {
      const decodedKeys = Object.keys(parsed.sessions);
      if (parsed.decryptFailures > 0 && decodedKeys.length === 0) {
        this.lastSessionsPullFailed = true;
        this.lastError = 'Failed to decrypt WhatsApp session row(s) from Supabase Vault.';
        return { ok: false, tableReady: true, sessions: {}, primaryPhone: null };
      }
      if (parsed.decryptFailures > 0) {
        this.lastSessionsPullFailed = true;
        for (const p of decodedKeys) {
          this.trackNodeSessionPhone(nodeScope, p, true);
        }
      } else {
        this.lastSessionsPullFailed = false;
        this.replaceNodeSessionPhones(nodeScope, decodedKeys);
        this.lastError = null;
      }
      this.incrementalStoreReady = true;
      if (usedFallback) {
        this.incrementalFallbackActive = true;
        this.needsSqlSetup = false;
      }
      this.lastIncrementalSyncAt = Date.now();
      return {
        ok: true,
        tableReady: true,
        sessions: parsed.sessions,
        primaryPhone: parsed.primaryPhone,
      };
    };

    let lastErr: unknown = null;

    if (this.shouldUsePostgres(cfg)) {
      try {
        const pool = this.getOrCreatePool(cfg.dbUrl!);
        await this.ensurePostgresSchema(pool);
        const res = await pool.query<{
          phone: string;
          role: string;
          user_jid: string;
          payload_enc: string;
          updated_at: string | number;
        }>(
          'SELECT phone, role, user_jid, payload_enc, updated_at FROM alix_wa_sessions WHERE scope = $1 AND node_scope = $2 ORDER BY updated_at DESC',
          [cfg.scope, nodeScope]
        );
        const parsed = decodeRows(res.rows);
        return finalizeDecodedSessions(parsed, false);
      } catch (err) {
        lastErr = err;
        this.notePostgresFailure(err, Boolean(cfg.restUrl && cfg.serviceRoleKey));
        this.lastError = sanitizeSupabaseError(err);
      }
    }

    if (cfg.restUrl && cfg.serviceRoleKey) {
      try {
        if (!this.useFallbackForSessions) {
          // Paginated loop (1,000 rows per page) so 1,000+ / 5,000+ paired sessions ALL restore cleanly
          const PAGE_SIZE = 1000;
          const allRestRows: Array<{
            phone?: string;
            role?: string;
            user_jid?: string;
            payload_enc?: string;
            updated_at?: number;
          }> = [];
          let offset = 0;
          let restOk = true;
          while (true) {
            const res = await this.restRequest<
              Array<{
                phone?: string;
                role?: string;
                user_jid?: string;
                payload_enc?: string;
                updated_at?: number;
              }>
            >(
              cfg,
              `alix_wa_sessions?scope=eq.${encodeURIComponent(cfg.scope)}&node_scope=eq.${encodeURIComponent(nodeScope)}&select=phone,role,user_jid,payload_enc,updated_at&order=updated_at.desc&limit=${PAGE_SIZE}&offset=${offset}`,
              {
                method: 'GET',
                headers: {
                  Range: `${offset}-${offset + PAGE_SIZE - 1}`,
                },
              }
            );
            if (!res.ok) {
              if (res.missingTable) {
                this.useFallbackForSessions = true;
              } else {
                lastErr = new Error(res.errorText || `Supabase REST HTTP ${res.status}`);
              }
              restOk = false;
              break;
            }
            const page = Array.isArray(res.data) ? res.data : [];
            allRestRows.push(...page);
            if (page.length < PAGE_SIZE || offset >= 20_000) {
              break;
            }
            offset += PAGE_SIZE;
          }
          if (restOk) {
            const parsed = decodeRows(allRestRows);
            return finalizeDecodedSessions(parsed, false);
          }
        }

        if (this.useFallbackForSessions) {
          const PAGE_SIZE = 1000;
          const prefix = buildFallbackSessionScopePrefix(cfg.scope, nodeScope);
          const allFbRows: Array<{
            scope?: string;
            snapshot_json?: string;
            user_count?: number;
            updated_at?: number;
          }> = [];
          let offset = 0;
          while (true) {
            const fbRes = await this.restRequest<
              Array<{
                scope?: string;
                snapshot_json?: string;
                user_count?: number;
                updated_at?: number;
              }>
            >(
              cfg,
              `alix_bot_accounts_vault?scope=like.${encodeURIComponent(`${prefix}*`)}&select=scope,snapshot_json,user_count,updated_at&limit=${PAGE_SIZE}&offset=${offset}`,
              {
                method: 'GET',
                headers: {
                  Range: `${offset}-${offset + PAGE_SIZE - 1}`,
                },
              }
            );
            if (!fbRes.ok) {
              if (fbRes.missingTable) {
                this.incrementalStoreReady = false;
                this.needsSqlSetup = true;
                this.lastSessionsPullFailed = false;
                return { ok: true, tableReady: false, sessions: {}, primaryPhone: null };
              }
              lastErr = new Error(fbRes.errorText || `Supabase REST HTTP ${fbRes.status}`);
              allFbRows.length = 0;
              break;
            }
            const page = Array.isArray(fbRes.data) ? fbRes.data : [];
            allFbRows.push(...page);
            if (page.length < PAGE_SIZE || offset >= 20_000) {
              const mapped = allFbRows
                .filter((r) => typeof r.scope === 'string' && r.scope.startsWith(prefix))
                .map((r) => ({
                  phone: String(r.scope || '').slice(prefix.length).replace(/\D/g, ''),
                  role: Number(r.user_count) === 1 ? 'primary' : 'secondary',
                  payload_enc: r.snapshot_json,
                  updated_at: r.updated_at,
                }));
              const parsed = decodeRows(mapped);
              return finalizeDecodedSessions(parsed, true);
            }
            offset += PAGE_SIZE;
          }
        }
      } catch (err) {
        lastErr = err;
      }
    }

    if (lastErr) {
      this.lastError = sanitizeSupabaseError(lastErr);
    }
    this.lastSessionsPullFailed = true;
    return { ok: false, tableReady: false, sessions: {}, primaryPhone: null };
  }

  /**
   * Lightweight independent upsert for small bot state rows (`bot_settings`, `commands_snapshot`, `auto_joins`).
   * Deduplicates via SHA-256 hash so unchanged rows skip DB writes completely.
   */
  public async upsertBotStateRow(
    stateKey: SupabaseBotStateKey,
    payloadObj: unknown,
    env: NodeJS.ProcessEnv = process.env
  ): Promise<boolean> {
    const cfg = getSupabaseVaultConfig(env);
    if (!cfg.configured || !payloadObj || typeof payloadObj !== 'object') return false;

    // Canonical hash (sorted keys, ignoring ephemeral updatedAt) so unchanged rows skip DB writes completely
    const hash = computeBotStateContentHash(payloadObj as Record<string, unknown>);
    const cacheKey = `${cfg.scope}:${stateKey}`;
    if (this.lastStateHashes.get(cacheKey) === hash) {
      this.ioMetrics.skippedWrites++;
      return true;
    }

    const payloadEnc = encryptSupabaseRowPayload(payloadObj, env);
    const now = Date.now();
    let lastErr: unknown = null;

    if (this.shouldUsePostgres(cfg)) {
      try {
        const pool = this.getOrCreatePool(cfg.dbUrl!);
        await this.ensurePostgresSchema(pool);
        this.ioMetrics.dbWrites++;
        await pool.query(
          `INSERT INTO alix_bot_state (scope, state_key, payload_enc, updated_at)
           VALUES ($1, $2, $3, $4)
           ON CONFLICT (scope, state_key) DO UPDATE SET
             payload_enc = EXCLUDED.payload_enc,
             updated_at = EXCLUDED.updated_at`,
          [cfg.scope, stateKey, payloadEnc, now]
        );
        this.lastStateHashes.set(cacheKey, hash);
        this.incrementalStoreReady = true;
        this.lastIncrementalSyncAt = now;
        this.lastError = null;
        return true;
      } catch (err) {
        lastErr = err;
        this.notePostgresFailure(err, Boolean(cfg.restUrl && cfg.serviceRoleKey));
        this.lastError = sanitizeSupabaseError(err);
      }
    }

    if (cfg.restUrl && cfg.serviceRoleKey) {
      try {
        if (!this.useFallbackForState) {
          this.ioMetrics.dbWrites++;
          const res = await this.restRequest(cfg, 'alix_bot_state?on_conflict=scope,state_key', {
            method: 'POST',
            headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
            body: JSON.stringify([
              {
                scope: cfg.scope,
                state_key: stateKey,
                payload_enc: payloadEnc,
                updated_at: now,
              },
            ]),
          });
          if (res.ok) {
            this.lastStateHashes.set(cacheKey, hash);
            this.incrementalStoreReady = true;
            this.lastIncrementalSyncAt = now;
            this.lastError = null;
            return true;
          }
          if (res.missingTable) {
            this.useFallbackForState = true;
          } else {
            lastErr = new Error(res.errorText || `Supabase REST HTTP ${res.status}`);
          }
        }

        if (this.useFallbackForState) {
          const fbScope = buildFallbackStateScopeKey(cfg.scope, stateKey);
          const fbRes = await this.restRequest(cfg, 'alix_bot_accounts_vault?on_conflict=scope', {
            method: 'POST',
            headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
            body: JSON.stringify([
              {
                scope: fbScope,
                snapshot_json: payloadEnc,
                user_count: 0,
                updated_at: now,
                writer_node: stateKey,
              },
            ]),
          });
          if (fbRes.ok) {
            this.lastStateHashes.set(cacheKey, hash);
            this.incrementalStoreReady = true;
            this.incrementalFallbackActive = true;
            this.needsSqlSetup = false;
            this.lastIncrementalSyncAt = now;
            this.lastError = null;
            return true;
          }
          if (fbRes.missingTable) {
            this.incrementalStoreReady = false;
            this.needsSqlSetup = true;
          }
          lastErr = new Error(fbRes.errorText || `Supabase REST HTTP ${fbRes.status}`);
        }
      } catch (err) {
        lastErr = err;
      }
    }

    if (lastErr) {
      this.lastError = sanitizeSupabaseError(lastErr);
    }
    return false;
  }

  /**
   * Pulls all lightweight bot state rows (`bot_settings`, `commands_snapshot`, `auto_joins`, `migration_state`) in one small query.
   */
  public async pullAllBotStateRows(env: NodeJS.ProcessEnv = process.env): Promise<{
    ok: boolean;
    tableReady: boolean;
    botSettings: SupabaseBotSettingsState | null;
    commands: SupabaseCommandsState | null;
    autoJoins: SupabaseAutoJoinsState | null;
    migrationState: SupabaseMigrationState | null;
  }> {
    const cfg = getSupabaseVaultConfig(env);
    if (!cfg.configured) {
      return {
        ok: true,
        tableReady: false,
        botSettings: null,
        commands: null,
        autoJoins: null,
        migrationState: null,
      };
    }

    const decodeStateRows = (
      rows: Array<{ state_key?: string; payload_enc?: string; updated_at?: string | number }>
    ) => {
      let botSettings: SupabaseBotSettingsState | null = null;
      let commands: SupabaseCommandsState | null = null;
      let autoJoins: SupabaseAutoJoinsState | null = null;
      let migrationState: SupabaseMigrationState | null = null;
      let decryptFailures = 0;

      for (const row of rows) {
        const key = String(row.state_key || '') as SupabaseBotStateKey;
        if (!row.payload_enc) continue;
        const decoded = decryptSupabaseRowPayload<any>(row.payload_enc, env);
        if (!decoded || typeof decoded !== 'object') {
          decryptFailures++;
          continue;
        }
        const hash = computeBotStateContentHash(decoded);
        this.lastStateHashes.set(`${cfg.scope}:${key}`, hash);

        if (key === 'bot_settings' && decoded.botSettings && typeof decoded.botSettings === 'object') {
          botSettings = decoded as SupabaseBotSettingsState;
        } else if (key === 'commands_snapshot') {
          commands = decoded as SupabaseCommandsState;
        } else if (key === 'auto_joins' && Array.isArray(decoded.autoJoins)) {
          autoJoins = decoded as SupabaseAutoJoinsState;
        } else if (key === 'migration_state' && typeof decoded.githubVaultMigratedV1 === 'boolean') {
          migrationState = decoded as SupabaseMigrationState;
        }
      }
      return { botSettings, commands, autoJoins, migrationState, decryptFailures };
    };

    const finalizeDecodedState = (
      decoded: {
        botSettings: SupabaseBotSettingsState | null;
        commands: SupabaseCommandsState | null;
        autoJoins: SupabaseAutoJoinsState | null;
        migrationState: SupabaseMigrationState | null;
        decryptFailures: number;
      },
      usedFallback = false
    ) => {
      const hasAnyDecoded = Boolean(
        decoded.botSettings || decoded.commands || decoded.autoJoins || decoded.migrationState
      );
      if (decoded.decryptFailures > 0 && !hasAnyDecoded) {
        this.lastStatePullFailed = true;
        this.lastError = 'Failed to decrypt bot state row(s) from Supabase Vault.';
        return {
          ok: false,
          tableReady: true,
          botSettings: null,
          commands: null,
          autoJoins: null,
          migrationState: null,
        };
      }
      if (decoded.decryptFailures > 0) {
        this.lastStatePullFailed = true;
      } else {
        this.lastStatePullFailed = false;
        this.lastError = null;
      }
      this.incrementalStoreReady = true;
      if (usedFallback) {
        this.incrementalFallbackActive = true;
        this.needsSqlSetup = false;
      }
      this.lastIncrementalSyncAt = Date.now();
      return {
        ok: true,
        tableReady: true,
        botSettings: decoded.botSettings,
        commands: decoded.commands,
        autoJoins: decoded.autoJoins,
        migrationState: decoded.migrationState,
      };
    };

    let lastErr: unknown = null;

    if (this.shouldUsePostgres(cfg)) {
      try {
        const pool = this.getOrCreatePool(cfg.dbUrl!);
        await this.ensurePostgresSchema(pool);
        const res = await pool.query<{
          state_key: string;
          payload_enc: string;
          updated_at: string | number;
        }>('SELECT state_key, payload_enc, updated_at FROM alix_bot_state WHERE scope = $1', [cfg.scope]);
        const decoded = decodeStateRows(res.rows);
        return finalizeDecodedState(decoded, false);
      } catch (err) {
        lastErr = err;
        this.notePostgresFailure(err, Boolean(cfg.restUrl && cfg.serviceRoleKey));
        this.lastError = sanitizeSupabaseError(err);
      }
    }

    if (cfg.restUrl && cfg.serviceRoleKey) {
      try {
        if (!this.useFallbackForState) {
          const res = await this.restRequest<
            Array<{ state_key?: string; payload_enc?: string; updated_at?: number }>
          >(
            cfg,
            `alix_bot_state?scope=eq.${encodeURIComponent(cfg.scope)}&select=state_key,payload_enc,updated_at`,
            { method: 'GET' }
          );
          if (res.ok) {
            const decoded = decodeStateRows(Array.isArray(res.data) ? res.data : []);
            return finalizeDecodedState(decoded, false);
          }
          if (res.missingTable) {
            this.useFallbackForState = true;
          } else {
            lastErr = new Error(res.errorText || `Supabase REST HTTP ${res.status}`);
          }
        }

        if (this.useFallbackForState) {
          const statePrefix = buildFallbackStateScopePrefix(cfg.scope);
          const fbRes = await this.restRequest<
            Array<{ scope?: string; snapshot_json?: string; updated_at?: number; writer_node?: string }>
          >(
            cfg,
            `alix_bot_accounts_vault?scope=like.${encodeURIComponent(`${statePrefix}*`)}&select=scope,snapshot_json,updated_at,writer_node`,
            { method: 'GET' }
          );
          if (fbRes.ok) {
            const mapped = (Array.isArray(fbRes.data) ? fbRes.data : [])
              .filter((r) => typeof r.scope === 'string' && r.scope.startsWith(statePrefix))
              .map((r) => ({
                state_key: String(r.scope || '').slice(statePrefix.length) || r.writer_node || '',
                payload_enc: r.snapshot_json,
                updated_at: r.updated_at,
              }));
            const decoded = decodeStateRows(mapped);
            return finalizeDecodedState(decoded, true);
          }
          if (fbRes.missingTable) {
            this.incrementalStoreReady = false;
            this.needsSqlSetup = true;
            this.lastStatePullFailed = false;
            return {
              ok: true,
              tableReady: false,
              botSettings: null,
              commands: null,
              autoJoins: null,
              migrationState: null,
            };
          }
          lastErr = new Error(fbRes.errorText || `Supabase REST HTTP ${fbRes.status}`);
        }
      } catch (err) {
        lastErr = err;
      }
    }

    if (lastErr) {
      this.lastError = sanitizeSupabaseError(lastErr);
    }
    this.lastStatePullFailed = true;
    return {
      ok: false,
      tableReady: false,
      botSettings: null,
      commands: null,
      autoJoins: null,
      migrationState: null,
    };
  }

  public isIncrementalStoreActive(): boolean {
    return this.incrementalStoreReady;
  }

  public didLastPullFail(): boolean {
    return (
      this.lastAccountsPullFailed ||
      this.lastClusterPullFailed ||
      this.lastSessionsPullFailed ||
      this.lastStatePullFailed
    );
  }

  public getStatus(env: NodeJS.ProcessEnv = process.env): SupabaseVaultStatus {
    const cfg = getSupabaseVaultConfig(env);
    return {
      configured: cfg.configured,
      connected: Boolean(cfg.configured && !this.lastError && !this.didLastPullFail()),
      mode: cfg.mode,
      scope: cfg.scope,
      hostLabel: cfg.hostLabel,
      lastAccountsPushAt: this.lastAccountsPushAt,
      lastAccountsPullAt: this.lastAccountsPullAt,
      lastServersPushAt: this.lastServersPushAt,
      lastServersPullAt: this.lastServersPullAt,
      accountCount: this.lastKnownAccountCount,
      serverCount: this.lastKnownServerCount,
      incrementalStoreActive: this.incrementalStoreReady,
      incrementalFallbackMode: this.incrementalFallbackActive,
      incrementalSessionCount: this.incrementalSessionCount,
      lastIncrementalSyncAt: this.lastIncrementalSyncAt,
      lastError: this.lastError,
      needsSqlSetup: this.needsSqlSetup,
    };
  }

  public async closePool(): Promise<void> {
    if (this.pool) {
      try {
        await this.pool.end();
      } catch {}
      this.pool = null;
      this.poolUrl = null;
      this.schemaReady = false;
    }
  }
}

export const supabaseVault = new SupabaseHybridVault();
