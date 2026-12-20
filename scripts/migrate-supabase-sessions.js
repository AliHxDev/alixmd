#!/usr/bin/env node
/**
 * AliXBot / MR ALI MD — Safe WhatsApp Session Migration Utility
 * Migrates ONLY WhatsApp authentication session records from OLD Supabase -> NEW Supabase.
 *
 * Strictly EXCLUDES Bot Creator snapshots, user configs, themes, logos, analytics, and unrelated data.
 * Never modifies or deletes anything in the OLD Supabase project (read-only source for safe rollback).
 *
 * Usage examples:
 *   node scripts/migrate-supabase-sessions.js --mode=inspect
 *   node scripts/migrate-supabase-sessions.js --mode=initial --dry-run
 *   node scripts/migrate-supabase-sessions.js --mode=initial --batch-size=25 --delay-ms=150
 *   node scripts/migrate-supabase-sessions.js --mode=sync --batch-size=25 --delay-ms=150
 *   node scripts/migrate-supabase-sessions.js --mode=verify --report=migration-report.json
 *
 * Required env vars:
 *   OLD_SUPABASE_URL
 *   OLD_SUPABASE_SERVICE_ROLE_KEY
 *   NEW_SUPABASE_URL
 *   NEW_SUPABASE_SERVICE_ROLE_KEY
 *
 * Optional env vars (for encryption key parity verification / scope control):
 *   SUPABASE_BACKUP_SCOPE (default: "primary")
 *   OLD_SUPABASE_SCOPE
 *   NEW_SUPABASE_SCOPE
 *   SESSION_CLOUD_SECRET
 *   SESSION_ENCRYPTION_KEY
 *   ADMIN_PASSWORD
 *   GITHUB_TOKEN / GH_TOKEN
 *   OLD_SUPABASE_DB_URL / NEW_SUPABASE_DB_URL (fallback key candidates if old rows used DB URL)
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { pathToFileURL } from 'node:url';

export const DEFAULT_SCOPE = 'primary';
export const FALLBACK_SESSION_PREFIX = 'wa_session::';

export function stripQuotes(raw) {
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

export function normalizeSupabaseRestUrl(raw) {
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
    const cleanPath = parsed.pathname
      .replace(/\/+(rest|auth|storage|graphql)\/v1\/?.*$/i, '')
      .replace(/\/+$/, '');
    return `${parsed.origin}${cleanPath}`.replace(/\/+$/, '');
  } catch {
    return null;
  }
}

export function normalizeApiKey(raw) {
  const clean = stripQuotes(raw).replace(/^Bearer\s+/i, '').trim();
  return clean || null;
}

export function isModernOpaqueKey(apiKey) {
  const clean = normalizeApiKey(apiKey);
  return Boolean(clean && /^sb_(secret|publishable)_/i.test(clean));
}

export function buildRestHeaders(apiKey, extra = {}) {
  const cleanKey = normalizeApiKey(apiKey) || '';
  const headers = {
    apikey: cleanKey,
    Accept: 'application/json',
    'Content-Type': 'application/json',
    ...extra,
  };
  if (cleanKey && !isModernOpaqueKey(cleanKey)) {
    headers.Authorization = `Bearer ${cleanKey}`;
  }
  return headers;
}

export function redactSecrets(input) {
  return String(input || '')
    .replace(/postgres(?:ql)?:\/\/[^\s"'`]+/gi, 'postgresql://[REDACTED]')
    .replace(/eyJ[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]+/g, '[REDACTED_JWT]')
    .replace(/sb_(?:secret|publishable)_[a-zA-Z0-9_-]+/gi, '[REDACTED_KEY]')
    .replace(/ghp_[a-zA-Z0-9]+/g, '[REDACTED_GH_TOKEN]')
    .replace(/github_pat_[a-zA-Z0-9_]+/g, '[REDACTED_GH_TOKEN]');
}

export function sha256Hex(value) {
  return crypto.createHash('sha256').update(String(value || ''), 'utf8').digest('hex');
}

export function deriveRowAesKey(secret) {
  return crypto.createHash('sha256').update(`alix-sb-row-v1:${secret}`, 'utf8').digest();
}

/**
 * Matches src/server/supabaseVault.ts getRowEncryptionCandidateSecrets() ordering EXACTLY,
 * returning labeled entries (labels never contain secret values).
 */
export function buildLabeledEncryptionCandidates(env = {}, projectOverrides = {}) {
  const list = [
    { label: 'SESSION_CLOUD_SECRET', secret: stripQuotes(env.SESSION_CLOUD_SECRET) },
    { label: 'SESSION_ENCRYPTION_KEY', secret: stripQuotes(env.SESSION_ENCRYPTION_KEY) },
    { label: 'ADMIN_PASSWORD', secret: stripQuotes(env.ADMIN_PASSWORD) },
    {
      label: projectOverrides.serviceKeyLabel || 'SUPABASE_SERVICE_ROLE_KEY',
      secret: normalizeApiKey(projectOverrides.serviceRoleKey || '') || '',
    },
    { label: 'GITHUB_TOKEN', secret: stripQuotes(env.GITHUB_TOKEN) },
    { label: 'GH_TOKEN', secret: stripQuotes(env.GH_TOKEN) },
    {
      label: projectOverrides.dbUrlLabel || 'SUPABASE_DB_URL',
      secret: stripQuotes(projectOverrides.dbUrl || ''),
    },
    { label: 'alix-md-supabase-row-v1-fallback', secret: 'alix-md-supabase-row-v1-fallback' },
  ];

  const seen = new Set();
  const deduped = [];
  for (const item of list) {
    if (!item.secret || seen.has(item.secret)) continue;
    seen.add(item.secret);
    deduped.push(item);
  }
  return deduped;
}

export function encryptRowPayloadWithSecret(payloadObj, secret) {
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

export function decryptRowPayloadWithCandidates(rawPayload, labeledCandidates) {
  if (!rawPayload || typeof rawPayload !== 'string') {
    return { ok: false, reason: 'empty_or_non_string_payload' };
  }
  let parsed = null;
  try {
    parsed = JSON.parse(rawPayload);
  } catch {
    return { ok: false, reason: 'invalid_json_envelope' };
  }
  if (!parsed || typeof parsed !== 'object') {
    return { ok: false, reason: 'envelope_not_object' };
  }
  if (parsed.alg !== 'aes-256-gcm+gzip' || !parsed.iv || !parsed.tag || !parsed.data) {
    const hasCreds = Boolean(parsed?.files && typeof parsed.files === 'object' && parsed.files['creds.json']);
    return hasCreds
      ? { ok: true, encrypted: false, matchedLabel: 'plaintext-json', payload: parsed }
      : { ok: false, reason: 'plaintext_missing_creds_json' };
  }

  let iv;
  let tag;
  let data;
  try {
    iv = Buffer.from(String(parsed.iv), 'base64');
    tag = Buffer.from(String(parsed.tag), 'base64');
    data = Buffer.from(String(parsed.data), 'base64');
  } catch {
    return { ok: false, reason: 'invalid_base64_fields' };
  }

  for (const candidate of labeledCandidates) {
    try {
      const key = deriveRowAesKey(candidate.secret);
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
      decipher.setAuthTag(tag);
      const plainGzip = Buffer.concat([decipher.update(data), decipher.final()]);
      const jsonStr = zlib.gunzipSync(plainGzip).toString('utf8');
      const inner = JSON.parse(jsonStr);
      if (!inner || typeof inner !== 'object' || !inner.files || !inner.files['creds.json']) {
        return {
          ok: false,
          encrypted: true,
          matchedLabel: candidate.label,
          reason: 'decrypted_missing_creds_json',
        };
      }
      return {
        ok: true,
        encrypted: true,
        matchedLabel: candidate.label,
        payload: inner,
      };
    } catch {
      // try next candidate secret
    }
  }

  return { ok: false, encrypted: true, reason: 'decryption_failed_no_matching_key' };
}

export function buildSessionRowKey(row) {
  return `${row.scope}::${row.node_scope}::${row.phone}`;
}

export function parseFallbackSessionScopeKey(rawScope) {
  const s = String(rawScope || '');
  if (!s.startsWith(FALLBACK_SESSION_PREFIX)) return null;
  const parts = s.slice(FALLBACK_SESSION_PREFIX.length).split('::');
  if (parts.length < 3) return null;
  const scope = parts[0].trim();
  const node_scope = parts[1].trim();
  const phone = parts.slice(2).join('::').replace(/\D/g, '');
  if (!scope || !node_scope || !phone) return null;
  return { scope, node_scope, phone };
}

export function normalizeSessionRecord(raw, targetScopeOverride = null) {
  if (!raw || typeof raw !== 'object') return null;
  const scope = String(targetScopeOverride || raw.scope || DEFAULT_SCOPE).trim() || DEFAULT_SCOPE;
  const node_scope = String(raw.node_scope || 'primary').trim() || 'primary';
  const phone = String(raw.phone || '').replace(/\D/g, '');
  if (!phone) return null;
  const role = raw.role === 'primary' ? 'primary' : 'secondary';
  const user_jid = String(raw.user_jid || `${phone}@s.whatsapp.net`);
  const payload_enc = typeof raw.payload_enc === 'string' ? raw.payload_enc : '';
  const updated_at = Number(raw.updated_at || 0);
  if (!payload_enc) return null;
  return {
    scope,
    node_scope,
    phone,
    role,
    user_jid,
    payload_enc,
    updated_at: Number.isFinite(updated_at) && updated_at > 0 ? updated_at : Date.now(),
  };
}

export function maskPhone(phone) {
  const clean = String(phone || '').replace(/\D/g, '');
  if (clean.length <= 4) return clean || 'unknown';
  return `${clean.slice(0, 3)}***${clean.slice(-3)}`;
}

export function computeSyncPlan({
  sourceRows,
  destRows,
  mode = 'initial',
  oldCandidates = [],
  newCandidates = [],
  reEncryptForNew = false,
}) {
  const destMap = new Map();
  for (const row of destRows) {
    destMap.set(buildSessionRowKey(row), row);
  }

  const toUpsert = [];
  const skipped = [];
  const failed = [];
  const keyWarnings = [];
  let reEncryptedCount = 0;

  const seenSourceKeys = new Set();
  for (const rawRow of sourceRows) {
    const row = normalizeSessionRecord(rawRow);
    if (!row) {
      failed.push({
        key: String(rawRow?.phone || 'unknown'),
        reason: 'invalid_session_row_missing_phone_or_payload',
      });
      continue;
    }

    const key = buildSessionRowKey(row);
    if (seenSourceKeys.has(key)) {
      continue;
    }
    seenSourceKeys.add(key);

    // Check decryption compatibility against BOTH OLD and NEW candidate keys
    const newDecrypt = decryptRowPayloadWithCandidates(row.payload_enc, newCandidates);
    const oldDecrypt = newDecrypt.ok
      ? newDecrypt
      : decryptRowPayloadWithCandidates(row.payload_enc, oldCandidates);

    if (!oldDecrypt.ok) {
      failed.push({
        key: `${row.scope}::${row.node_scope}::${maskPhone(row.phone)}`,
        reason: oldDecrypt.reason || 'cannot_decrypt_with_old_or_new_keys',
      });
      continue;
    }

    let finalPayloadEnc = row.payload_enc;
    let payloadWasReEncrypted = false;

    if (!newDecrypt.ok) {
      const matchedOldLabel = oldDecrypt.matchedLabel || 'unknown_old_key';
      if (reEncryptForNew && newCandidates.length > 0) {
        const primaryNew = newCandidates[0];
        finalPayloadEnc = encryptRowPayloadWithSecret(oldDecrypt.payload, primaryNew.secret);
        const reVerify = decryptRowPayloadWithCandidates(finalPayloadEnc, newCandidates);
        if (!reVerify.ok) {
          failed.push({
            key: `${row.scope}::${row.node_scope}::${maskPhone(row.phone)}`,
            reason: `re_encryption_verification_failed:${reVerify.reason}`,
          });
          continue;
        }
        payloadWasReEncrypted = true;
        reEncryptedCount++;
        keyWarnings.push({
          key: `${row.scope}::${row.node_scope}::${maskPhone(row.phone)}`,
          action: 're_encrypted_for_new',
          oldKeyLabel: matchedOldLabel,
          newKeyLabel: primaryNew.label,
        });
      } else {
        keyWarnings.push({
          key: `${row.scope}::${row.node_scope}::${maskPhone(row.phone)}`,
          action: 'blocked_incompatible_key',
          oldKeyLabel: matchedOldLabel,
          message:
            'Session decrypted using an OLD-project-only credential and will NOT decrypt in NEW Supabase unless you keep the same SESSION_ENCRYPTION_KEY / ADMIN_PASSWORD / SESSION_CLOUD_SECRET or pass --re-encrypt-for-new.',
        });
        failed.push({
          key: `${row.scope}::${row.node_scope}::${maskPhone(row.phone)}`,
          reason: `incompatible_encryption_key_used_${matchedOldLabel}`,
        });
        continue;
      }
    }

    const existing = destMap.get(key);
    if (existing) {
      const srcHash = sha256Hex(finalPayloadEnc);
      const dstHash = sha256Hex(existing.payload_enc);
      const existingUpdated = Number(existing.updated_at || 0);
      const sourceUpdated = Number(row.updated_at || 0);

      if (existingUpdated > sourceUpdated) {
        skipped.push({
          key: `${row.scope}::${row.node_scope}::${maskPhone(row.phone)}`,
          reason: 'destination_is_newer',
          sourceUpdatedAt: sourceUpdated,
          destUpdatedAt: existingUpdated,
        });
        continue;
      }

      if (srcHash === dstHash && existing.role === row.role && existing.user_jid === row.user_jid) {
        skipped.push({
          key: `${row.scope}::${row.node_scope}::${maskPhone(row.phone)}`,
          reason: 'identical_already_present',
        });
        continue;
      }

      if (mode === 'sync' && existingUpdated === sourceUpdated && srcHash !== dstHash && !payloadWasReEncrypted) {
        // Equal timestamp with different content during incremental sync: keep destination untouched unless explicitly newer
        skipped.push({
          key: `${row.scope}::${row.node_scope}::${maskPhone(row.phone)}`,
          reason: 'equal_timestamp_conflict_preserved_destination',
        });
        continue;
      }
    }

    toUpsert.push({
      ...row,
      payload_enc: finalPayloadEnc,
      __meta: {
        reEncrypted: payloadWasReEncrypted,
        matchedKeyLabel: payloadWasReEncrypted ? newCandidates[0]?.label : newDecrypt.matchedLabel,
        isUpdate: Boolean(existing),
      },
    });
  }

  return {
    toUpsert,
    skipped,
    failed,
    keyWarnings,
    reEncryptedCount,
  };
}

export function verifyMigratedRows({ sourceRows, destRows, newCandidates = [] }) {
  const srcMap = new Map();
  for (const r of sourceRows) {
    const n = normalizeSessionRecord(r);
    if (n) srcMap.set(buildSessionRowKey(n), n);
  }
  const dstMap = new Map();
  for (const r of destRows) {
    const n = normalizeSessionRecord(r);
    if (n) dstMap.set(buildSessionRowKey(n), n);
  }

  const missingInDest = [];
  const mismatchedMetadata = [];
  const payloadHashDiffs = [];
  const decryptFailures = [];
  const keyLabelHistogram = {};
  let verifiedOkCount = 0;

  for (const [key, src] of srcMap.entries()) {
    const maskedKey = `${src.scope}::${src.node_scope}::${maskPhone(src.phone)}`;
    const dst = dstMap.get(key);
    if (!dst) {
      missingInDest.push({ key: maskedKey, reason: 'missing_in_destination' });
      continue;
    }

    if (src.role !== dst.role || src.user_jid !== dst.user_jid) {
      mismatchedMetadata.push({
        key: maskedKey,
        sourceRole: src.role,
        destRole: dst.role,
        sourceUserJidMatch: src.user_jid === dst.user_jid,
      });
    }

    const srcHash = sha256Hex(src.payload_enc);
    const dstHash = sha256Hex(dst.payload_enc);
    if (srcHash !== dstHash) {
      payloadHashDiffs.push({
        key: maskedKey,
        sourceUpdatedAt: src.updated_at,
        destUpdatedAt: dst.updated_at,
        note: 'Different encrypted ciphertext (expected if re-encrypted or destination updated after copy).',
      });
    }

    const dec = decryptRowPayloadWithCandidates(dst.payload_enc, newCandidates);
    if (!dec.ok) {
      decryptFailures.push({
        key: maskedKey,
        reason: dec.reason || 'decryption_failed',
      });
    } else {
      const lbl = dec.matchedLabel || 'unknown';
      keyLabelHistogram[lbl] = (keyLabelHistogram[lbl] || 0) + 1;
      verifiedOkCount++;
    }
  }

  const extraInDest = [];
  for (const [key, dst] of dstMap.entries()) {
    if (!srcMap.has(key)) {
      extraInDest.push({
        key: `${dst.scope}::${dst.node_scope}::${maskPhone(dst.phone)}`,
        updatedAt: dst.updated_at,
      });
    }
  }

  const ok =
    missingInDest.length === 0 &&
    mismatchedMetadata.length === 0 &&
    decryptFailures.length === 0;

  return {
    ok,
    sourceCount: srcMap.size,
    destCount: dstMap.size,
    verifiedDecryptableCount: verifiedOkCount,
    missingInDest,
    extraInDest,
    mismatchedMetadata,
    payloadHashDiffs,
    decryptFailures,
    keyLabelHistogram,
  };
}

async function fetchRestJson(url, options, timeoutMs = 15_000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...options, signal: controller.signal });
    const text = await res.text();
    let json = null;
    if (text) {
      try {
        json = JSON.parse(text);
      } catch {
        json = null;
      }
    }
    return { ok: res.ok, status: res.status, text, json };
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchAllSessionRowsRest({
  baseUrl,
  serviceRoleKey,
  scope = DEFAULT_SCOPE,
  allScopes = false,
  includeFallback = false,
  targetScopeOverride = null,
}) {
  const cleanUrl = normalizeSupabaseRestUrl(baseUrl);
  const cleanKey = normalizeApiKey(serviceRoleKey);
  if (!cleanUrl || !cleanKey) {
    throw new Error('Missing valid Supabase URL or Service Role API Key.');
  }

  const PAGE_SIZE = 500;
  const rows = [];
  let sourceTable = 'alix_wa_sessions';
  let fallbackRowsFound = 0;

  let offset = 0;
  while (true) {
    const scopeFilter = allScopes ? '' : `scope=eq.${encodeURIComponent(scope)}&`;
    const endpoint = `${cleanUrl}/rest/v1/alix_wa_sessions?${scopeFilter}select=scope,node_scope,phone,role,user_jid,payload_enc,updated_at&order=updated_at.asc&limit=${PAGE_SIZE}&offset=${offset}`;
    const res = await fetchRestJson(endpoint, {
      method: 'GET',
      headers: buildRestHeaders(cleanKey, { Range: `${offset}-${offset + PAGE_SIZE - 1}` }),
    });
    if (!res.ok) {
      const bodyStr = redactSecrets(res.text || '');
      const missingTable =
        res.status === 404 || /PGRST205|does not exist|Could not find the table/i.test(bodyStr);
      if (missingTable) {
        sourceTable = 'missing_alix_wa_sessions';
        break;
      }
      throw new Error(`Failed reading alix_wa_sessions (HTTP ${res.status}): ${bodyStr.slice(0, 200)}`);
    }
    const page = Array.isArray(res.json) ? res.json : [];
    for (const r of page) {
      const norm = normalizeSessionRecord(r, targetScopeOverride);
      if (norm) rows.push(norm);
    }
    if (page.length < PAGE_SIZE) break;
    offset += PAGE_SIZE;
  }

  // Detect fallback-stored sessions inside alix_bot_accounts_vault (scope LIKE 'wa_session::%')
  // Strictly IGNORES Bot Creator snapshots, configs, themes, logos, analytics, and bot_state rows.
  if (includeFallback) {
    let fbOffset = 0;
    const prefix = allScopes ? FALLBACK_SESSION_PREFIX : `${FALLBACK_SESSION_PREFIX}${scope}::`;
    while (true) {
      const fbEndpoint = `${cleanUrl}/rest/v1/alix_bot_accounts_vault?scope=like.${encodeURIComponent(`${prefix}*`)}&select=scope,snapshot_json,user_count,updated_at&limit=${PAGE_SIZE}&offset=${fbOffset}`;
      const res = await fetchRestJson(fbEndpoint, {
        method: 'GET',
        headers: buildRestHeaders(cleanKey, { Range: `${fbOffset}-${fbOffset + PAGE_SIZE - 1}` }),
      });
      if (!res.ok) {
        // Optional fallback table absent (e.g., NEW sessions-only DB) — silently stop
        break;
      }
      const page = Array.isArray(res.json) ? res.json : [];
      for (const item of page) {
        const parsedKey = parseFallbackSessionScopeKey(item?.scope);
        if (!parsedKey || !item?.snapshot_json) continue;
        fallbackRowsFound++;
        const norm = normalizeSessionRecord(
          {
            scope: targetScopeOverride || parsedKey.scope,
            node_scope: parsedKey.node_scope,
            phone: parsedKey.phone,
            role: Number(item?.user_count) === 1 ? 'primary' : 'secondary',
            user_jid: `${parsedKey.phone}@s.whatsapp.net`,
            payload_enc: String(item.snapshot_json),
            updated_at: Number(item?.updated_at || Date.now()),
          },
          targetScopeOverride
        );
        if (norm) rows.push(norm);
      }
      if (page.length < PAGE_SIZE) break;
      fbOffset += PAGE_SIZE;
    }
  }

  // Deduplicate keeping newest updated_at per (scope, node_scope, phone)
  const deduped = new Map();
  for (const r of rows) {
    const k = buildSessionRowKey(r);
    const prev = deduped.get(k);
    if (!prev || r.updated_at >= prev.updated_at) {
      deduped.set(k, r);
    }
  }

  return {
    sourceTable,
    fallbackRowsFound,
    rows: Array.from(deduped.values()),
  };
}

export async function upsertSessionBatchRest({
  baseUrl,
  serviceRoleKey,
  rows,
  batchSize = 25,
  delayMs = 150,
  dryRun = false,
}) {
  const cleanUrl = normalizeSupabaseRestUrl(baseUrl);
  const cleanKey = normalizeApiKey(serviceRoleKey);
  if (!cleanUrl || !cleanKey) {
    throw new Error('Missing valid NEW Supabase URL or Service Role API Key.');
  }

  const safeBatchSize = Math.max(1, Math.min(100, Math.floor(Number(batchSize) || 25)));
  const safeDelayMs = Math.max(0, Math.min(5000, Math.floor(Number(delayMs) || 0)));

  let uploaded = 0;
  let batchesSent = 0;
  const errors = [];

  for (let i = 0; i < rows.length; i += safeBatchSize) {
    const slice = rows.slice(i, i + safeBatchSize).map((r) => ({
      scope: r.scope,
      node_scope: r.node_scope,
      phone: r.phone,
      role: r.role,
      user_jid: r.user_jid,
      payload_enc: r.payload_enc,
      updated_at: r.updated_at,
    }));

    if (dryRun) {
      uploaded += slice.length;
      batchesSent++;
      continue;
    }

    const endpoint = `${cleanUrl}/rest/v1/alix_wa_sessions?on_conflict=scope,node_scope,phone`;
    const res = await fetchRestJson(
      endpoint,
      {
        method: 'POST',
        headers: buildRestHeaders(cleanKey, {
          Prefer: 'resolution=merge-duplicates,return=minimal',
        }),
        body: JSON.stringify(slice),
      },
      25_000
    );
    batchesSent++;

    if (!res.ok) {
      const reason = redactSecrets(res.text || `HTTP ${res.status}`).slice(0, 220);
      errors.push({
        batchIndex: batchesSent,
        count: slice.length,
        status: res.status,
        reason,
      });
    } else {
      uploaded += slice.length;
    }

    if (safeDelayMs > 0 && i + safeBatchSize < rows.length) {
      await new Promise((resolve) => setTimeout(resolve, safeDelayMs));
    }
  }

  return { uploaded, batchesSent, errors };
}

export function parseCliArgs(argv) {
  const args = {
    mode: 'inspect',
    dryRun: false,
    batchSize: 25,
    delayMs: 150,
    allScopes: false,
    includeFallback: true,
    reEncryptForNew: false,
    reportPath: '',
  };

  for (const raw of argv) {
    if (raw === '--dry-run') args.dryRun = true;
    else if (raw === '--all-scopes') args.allScopes = true;
    else if (raw === '--no-fallback') args.includeFallback = false;
    else if (raw === '--include-fallback') args.includeFallback = true;
    else if (raw === '--re-encrypt-for-new') args.reEncryptForNew = true;
    else if (raw.startsWith('--mode=')) args.mode = raw.slice(7).trim().toLowerCase();
    else if (raw.startsWith('--batch-size=')) args.batchSize = Math.max(1, Number(raw.slice(13)) || 25);
    else if (raw.startsWith('--delay-ms=')) args.delayMs = Math.max(0, Number(raw.slice(11)) || 150);
    else if (raw.startsWith('--report=')) args.reportPath = raw.slice(9).trim();
  }
  return args;
}

export async function runSessionMigration(options = {}) {
  const env = options.env || process.env;
  const mode = options.mode || 'inspect';
  const dryRun = Boolean(options.dryRun);
  const batchSize = options.batchSize ?? 25;
  const delayMs = options.delayMs ?? 150;
  const allScopes = Boolean(options.allScopes);
  const includeFallback = options.includeFallback !== false;
  const reEncryptForNew = Boolean(options.reEncryptForNew);

  const startedAt = Date.now();
  const oldUrl = normalizeSupabaseRestUrl(env.OLD_SUPABASE_URL);
  const oldKey = normalizeApiKey(env.OLD_SUPABASE_SERVICE_ROLE_KEY);
  const newUrl = normalizeSupabaseRestUrl(env.NEW_SUPABASE_URL);
  const newKey = normalizeApiKey(env.NEW_SUPABASE_SERVICE_ROLE_KEY);

  if (!oldUrl || !oldKey) {
    throw new Error('Missing OLD_SUPABASE_URL or OLD_SUPABASE_SERVICE_ROLE_KEY environment variable.');
  }
  if (!newUrl || !newKey) {
    throw new Error('Missing NEW_SUPABASE_URL or NEW_SUPABASE_SERVICE_ROLE_KEY environment variable.');
  }
  if (oldUrl === newUrl) {
    throw new Error('OLD_SUPABASE_URL and NEW_SUPABASE_URL point to the same project — aborting for safety.');
  }

  const oldScope = stripQuotes(env.OLD_SUPABASE_SCOPE || env.SUPABASE_BACKUP_SCOPE || DEFAULT_SCOPE) || DEFAULT_SCOPE;
  const newScope = stripQuotes(env.NEW_SUPABASE_SCOPE || env.SUPABASE_BACKUP_SCOPE || oldScope) || oldScope;
  const targetScopeOverride = !allScopes && oldScope !== newScope ? newScope : null;

  const oldCandidates = buildLabeledEncryptionCandidates(env, {
    serviceRoleKey: oldKey,
    serviceKeyLabel: 'OLD_SUPABASE_SERVICE_ROLE_KEY',
    dbUrl: env.OLD_SUPABASE_DB_URL,
    dbUrlLabel: 'OLD_SUPABASE_DB_URL',
  });
  const newCandidates = buildLabeledEncryptionCandidates(env, {
    serviceRoleKey: newKey,
    serviceKeyLabel: 'NEW_SUPABASE_SERVICE_ROLE_KEY',
    dbUrl: env.NEW_SUPABASE_DB_URL,
    dbUrlLabel: 'NEW_SUPABASE_DB_URL',
  });

  const sourceFetch = await fetchAllSessionRowsRest({
    baseUrl: oldUrl,
    serviceRoleKey: oldKey,
    scope: oldScope,
    allScopes,
    includeFallback,
    targetScopeOverride,
  });

  const destFetch = await fetchAllSessionRowsRest({
    baseUrl: newUrl,
    serviceRoleKey: newKey,
    scope: newScope,
    allScopes,
    includeFallback: false,
  });

  if (destFetch.sourceTable === 'missing_alix_wa_sessions') {
    throw new Error(
      'Destination NEW Supabase is missing public.alix_wa_sessions. Run NEW_SUPABASE_SETUP.sql in the NEW Supabase SQL Editor first.'
    );
  }

  const report = {
    startedAt: new Date(startedAt).toISOString(),
    mode,
    dryRun,
    oldHost: new URL(oldUrl).hostname,
    newHost: new URL(newUrl).hostname,
    scope: allScopes ? 'ALL' : `${oldScope} -> ${newScope}`,
    sourceTable: sourceFetch.sourceTable,
    fallbackSessionRowsFound: sourceFetch.fallbackRowsFound,
    sourceCount: sourceFetch.rows.length,
    destCountBefore: destFetch.rows.length,
    destCountAfter: destFetch.rows.length,
    uploaded: 0,
    skippedCount: 0,
    failedCount: 0,
    reEncryptedCount: 0,
    keyWarnings: [],
    failedRows: [],
    skippedSummary: {},
    uploadErrors: [],
    verification: null,
    durationMs: 0,
    ok: true,
  };

  if (mode === 'inspect') {
    const plan = computeSyncPlan({
      sourceRows: sourceFetch.rows,
      destRows: destFetch.rows,
      mode: 'initial',
      oldCandidates,
      newCandidates,
      reEncryptForNew: false,
    });
    report.pendingUpsertCount = plan.toUpsert.length;
    report.skippedCount = plan.skipped.length;
    report.failedCount = plan.failed.length;
    report.keyWarnings = plan.keyWarnings;
    report.failedRows = plan.failed;
    report.ok = plan.failed.length === 0;
  } else if (mode === 'initial' || mode === 'sync') {
    const plan = computeSyncPlan({
      sourceRows: sourceFetch.rows,
      destRows: destFetch.rows,
      mode,
      oldCandidates,
      newCandidates,
      reEncryptForNew,
    });
    report.skippedCount = plan.skipped.length;
    report.failedCount = plan.failed.length;
    report.reEncryptedCount = plan.reEncryptedCount;
    report.keyWarnings = plan.keyWarnings;
    report.failedRows = plan.failed;
    for (const s of plan.skipped) {
      report.skippedSummary[s.reason] = (report.skippedSummary[s.reason] || 0) + 1;
    }

    const uploadRes = await upsertSessionBatchRest({
      baseUrl: newUrl,
      serviceRoleKey: newKey,
      rows: plan.toUpsert,
      batchSize,
      delayMs,
      dryRun,
    });
    report.uploaded = uploadRes.uploaded;
    report.batchesSent = uploadRes.batchesSent;
    report.uploadErrors = uploadRes.errors;

    if (!dryRun) {
      const destAfter = await fetchAllSessionRowsRest({
        baseUrl: newUrl,
        serviceRoleKey: newKey,
        scope: newScope,
        allScopes,
        includeFallback: false,
      });
      report.destCountAfter = destAfter.rows.length;
      report.verification = verifyMigratedRows({
        sourceRows: sourceFetch.rows,
        destRows: destAfter.rows,
        newCandidates,
      });
    }
    report.ok =
      uploadRes.errors.length === 0 &&
      plan.failed.length === 0 &&
      (dryRun || Boolean(report.verification?.ok));
  } else if (mode === 'verify') {
    const verification = verifyMigratedRows({
      sourceRows: sourceFetch.rows,
      destRows: destFetch.rows,
      newCandidates,
    });
    report.verification = verification;
    report.ok = verification.ok;
  } else {
    throw new Error(`Unsupported mode "${mode}". Use inspect, initial, sync, or verify.`);
  }

  report.durationMs = Date.now() - startedAt;
  return report;
}

async function main() {
  const args = parseCliArgs(process.argv.slice(2));
  try {
    const report = await runSessionMigration(args);
    if (args.reportPath) {
      const outPath = path.resolve(process.cwd(), args.reportPath);
      fs.writeFileSync(outPath, `${redactSecrets(JSON.stringify(report, null, 2))}\n`, 'utf8');
      console.log(`[migrate-sessions] Wrote redacted report to ${args.reportPath}`);
    }
    console.log(redactSecrets(JSON.stringify(report, null, 2)));
    process.exitCode = report.ok ? 0 : 1;
  } catch (err) {
    console.error(`[migrate-sessions] ERROR: ${redactSecrets(err?.message || err)}`);
    process.exitCode = 1;
  }
}

if (
  process.argv[1] &&
  path.basename(process.argv[1]) === 'migrate-supabase-sessions.js' &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
) {
  void main();
}
