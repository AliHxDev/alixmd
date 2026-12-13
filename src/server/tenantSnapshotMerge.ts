/**
 * Pure, dependency-free merge & integrity helpers for Multi-Tenant Bot Creator snapshots.
 * Ensures an empty, restarted, or compacted node NEVER overwrites or erases existing Bot Creator
 * accounts, configurations, custom branding/logos, or connected visitor phone bindings.
 */

export interface TenantSnapshotPayload {
  v?: number;
  updatedAt?: number;
  compactedMedia?: boolean;
  deletedUserIds?: Array<{ id: string; deletedAt: number }>;
  users?: Array<Record<string, any>>;
  configs?: Array<Record<string, any>>;
  pages?: Array<Record<string, any>>;
  connections?: Array<Record<string, any>>;
  sessions?: Array<Record<string, any>>;
}

function safeParseObject(raw?: string | null): Record<string, any> {
  if (!raw || typeof raw !== 'string') return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

export function countTenantUsersInSnapshot(rawJson?: string | null): number {
  if (!rawJson || typeof rawJson !== 'string') return 0;
  try {
    const parsed = JSON.parse(rawJson);
    return Array.isArray(parsed?.users) ? parsed.users.filter((u: any) => u?.id).length : 0;
  } catch {
    return 0;
  }
}

/**
 * Merges two `whatsapp_config_json` strings for the same tenant without ever dropping
 * connected visitor phone numbers (`pairedPhones`) or custom pairings across syncs.
 */
export function mergePairedPhonesIntoConfigJson(
  localJson?: string | null,
  incomingJson?: string | null,
  preferIncomingScalar = true
): string {
  const localObj = safeParseObject(localJson);
  const incomingObj = safeParseObject(incomingJson);

  const primary = preferIncomingScalar ? { ...localObj, ...incomingObj } : { ...incomingObj, ...localObj };

  const phoneSet = new Set<string>();
  const collectPhones = (src: Record<string, any>) => {
    if (Array.isArray(src.pairedPhones)) {
      for (const p of src.pairedPhones) {
        const clean = String(p || '')
          .split('@')[0]
          .split(':')[0]
          .replace(/\D/g, '');
        if (clean) phoneSet.add(clean);
      }
    }
  };
  collectPhones(localObj);
  collectPhones(incomingObj);

  if (phoneSet.size > 0) {
    primary.pairedPhones = Array.from(phoneSet);
  }
  return JSON.stringify(primary);
}

function parseSnapshot(rawJson?: string | null): TenantSnapshotPayload | null {
  if (!rawJson || typeof rawJson !== 'string' || !rawJson.trim()) return null;
  try {
    const parsed = JSON.parse(rawJson);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    return parsed as TenantSnapshotPayload;
  } catch {
    return null;
  }
}

function pickStringPreserveNonEmpty(preferred: unknown, fallback: unknown, incomingCompacted: boolean): string {
  const prefStr = typeof preferred === 'string' ? preferred.trim() : '';
  const fallStr = typeof fallback === 'string' ? fallback.trim() : '';
  if (prefStr) return typeof preferred === 'string' ? preferred : prefStr;
  if (incomingCompacted || !prefStr) {
    return typeof fallback === 'string' ? fallback : fallStr;
  }
  return '';
}

/**
 * Non-destructive, timestamp-aware merge between a local and incoming Multi-Tenant snapshot.
 *
 * Guarantees:
 * - An empty snapshot (`users: []`) NEVER wipes a populated snapshot unless `allowDeletion: true`
 *   and explicit `deletedUserIds` cover those user IDs with newer deletion timestamps.
 * - Newer `updated_at` wins per user, config, page, and connection record.
 * - Compacted Vault snapshots (`compactedMedia: true` or cleared base64 data URIs) NEVER blank out
 *   existing `logo_url`, `background_image_url`, or `wallpaper_url`.
 * - `pairedPhones` inside `whatsapp_config_json` are always unioned so visitor bots remain bound.
 * - Active non-expired `tenant_sessions` are preserved across restarts/updates.
 */
export function mergeTenantPlatformSnapshotJson(
  localRawJson?: string | null,
  incomingRawJson?: string | null,
  options?: { allowDeletion?: boolean; now?: number }
): string {
  if (
    localRawJson &&
    incomingRawJson &&
    localRawJson === incomingRawJson &&
    options?.now === undefined
  ) {
    return localRawJson;
  }
  const now = options?.now ?? Date.now();
  const local = parseSnapshot(localRawJson);
  const incoming = parseSnapshot(incomingRawJson);

  if (!local && !incoming) {
    return JSON.stringify({
      v: 1,
      updatedAt: now,
      users: [],
      configs: [],
      pages: [],
      connections: [],
      sessions: [],
    });
  }
  if (!local) {
    return JSON.stringify({
      ...incoming,
      v: 1,
      sessions: Array.isArray(incoming?.sessions)
        ? incoming!.sessions.filter((s) => s?.token && Number(s?.expires_at || 0) > now)
        : [],
    });
  }
  if (!incoming) {
    return JSON.stringify({
      ...local,
      v: 1,
      sessions: Array.isArray(local.sessions)
        ? local.sessions.filter((s) => s?.token && Number(s?.expires_at || 0) > now)
        : [],
    });
  }

  // Merge deletedUserIds tombstones (capped to latest 100)
  const deletedMap = new Map<string, number>();
  const recordDeleted = (arr?: Array<{ id: string; deletedAt: number }>) => {
    if (!Array.isArray(arr)) return;
    for (const item of arr) {
      if (!item?.id) continue;
      const ts = Number(item.deletedAt || 0);
      if (!Number.isFinite(ts) || ts <= 0) continue;
      const prev = deletedMap.get(item.id) || 0;
      if (ts > prev) deletedMap.set(item.id, ts);
    }
  };
  recordDeleted(local.deletedUserIds);
  recordDeleted(incoming.deletedUserIds);

  const isDeleted = (userId: string, recordUpdatedAt: number): boolean => {
    if (!options?.allowDeletion && deletedMap.size === 0) return false;
    const delTs = deletedMap.get(userId);
    return typeof delTs === 'number' && delTs > recordUpdatedAt;
  };

  // Merge Users by id
  const userMap = new Map<string, Record<string, any>>();
  for (const list of [local.users || [], incoming.users || []]) {
    if (!Array.isArray(list)) continue;
    for (const u of list) {
      if (!u?.id || !u?.username || !u?.email || !u?.password_hash) continue;
      const uTs = Number(u.updated_at || u.created_at || 0);
      if (isDeleted(String(u.id), uTs)) continue;
      const prev = userMap.get(String(u.id));
      const prevTs = Number(prev?.updated_at || prev?.created_at || 0);
      if (!prev || uTs >= prevTs) {
        userMap.set(String(u.id), { ...u });
      }
    }
  }

  // Merge Bot Configs by user_id
  const configMap = new Map<string, Record<string, any>>();
  const localCompacted = Boolean(local.compactedMedia);
  const incomingCompacted = Boolean(incoming.compactedMedia);

  for (const listInfo of [
    { list: local.configs || [], isIncoming: false },
    { list: incoming.configs || [], isIncoming: true },
  ]) {
    if (!Array.isArray(listInfo.list)) continue;
    for (const c of listInfo.list) {
      if (!c?.id || !c?.user_id || !c?.custom_slug) continue;
      const key = String(c.user_id);
      const cTs = Number(c.updated_at || c.created_at || 0);
      if (isDeleted(key, cTs)) continue;

      const prev = configMap.get(key);
      if (!prev) {
        configMap.set(key, { ...c });
        continue;
      }

      const prevTs = Number(prev.updated_at || prev.created_at || 0);
      const preferCurrent = cTs >= prevTs;
      const winner = preferCurrent ? c : prev;
      const loser = preferCurrent ? prev : c;
      const winnerCompacted = preferCurrent
        ? listInfo.isIncoming
          ? incomingCompacted
          : localCompacted
        : listInfo.isIncoming
        ? localCompacted
        : incomingCompacted;

      const mergedCfgJson = mergePairedPhonesIntoConfigJson(
        prev.whatsapp_config_json,
        c.whatsapp_config_json,
        preferCurrent
      );

      configMap.set(key, {
        ...winner,
        logo_url: pickStringPreserveNonEmpty(winner.logo_url, loser.logo_url, winnerCompacted),
        whatsapp_number: String(winner.whatsapp_number || '').trim() || String(loser.whatsapp_number || ''),
        channel_url: String(winner.channel_url || '').trim() || String(loser.channel_url || ''),
        channel_jid: String(winner.channel_jid || '').trim() || String(loser.channel_jid || ''),
        channel_name: String(winner.channel_name || '').trim() || String(loser.channel_name || ''),
        whatsapp_config_json: mergedCfgJson,
        updated_at: Math.max(prevTs, cTs),
      });
    }
  }

  // Merge Page Customizations by user_id (protect logos & wallpapers!)
  const pageMap = new Map<string, Record<string, any>>();
  for (const listInfo of [
    { list: local.pages || [], isIncoming: false },
    { list: incoming.pages || [], isIncoming: true },
  ]) {
    if (!Array.isArray(listInfo.list)) continue;
    for (const p of listInfo.list) {
      if (!p?.user_id) continue;
      const key = String(p.user_id);
      const pTs = Number(p.updated_at || 0);
      if (isDeleted(key, pTs)) continue;

      const prev = pageMap.get(key);
      if (!prev) {
        pageMap.set(key, { ...p });
        continue;
      }

      const prevTs = Number(prev.updated_at || 0);
      const preferCurrent = pTs >= prevTs;
      const winner = preferCurrent ? p : prev;
      const loser = preferCurrent ? prev : p;
      const winnerCompacted = preferCurrent
        ? listInfo.isIncoming
          ? incomingCompacted
          : localCompacted
        : listInfo.isIncoming
        ? localCompacted
        : incomingCompacted;

      pageMap.set(key, {
        ...winner,
        logo_url: pickStringPreserveNonEmpty(winner.logo_url, loser.logo_url, winnerCompacted),
        wallpaper_url: pickStringPreserveNonEmpty(winner.wallpaper_url, loser.wallpaper_url, winnerCompacted),
        updated_at: Math.max(prevTs, pTs),
      });
    }
  }

  // Merge Connection Records by user_id
  const connMap = new Map<string, Record<string, any>>();
  for (const list of [local.connections || [], incoming.connections || []]) {
    if (!Array.isArray(list)) continue;
    for (const cn of list) {
      if (!cn?.id || !cn?.user_id) continue;
      const key = String(cn.user_id);
      const cnTs = Number(cn.updated_at || cn.created_at || 0);
      if (isDeleted(key, cnTs)) continue;
      const prev = connMap.get(key);
      const prevTs = Number(prev?.updated_at || prev?.created_at || 0);
      if (!prev || cnTs >= prevTs) {
        connMap.set(key, { ...cn });
      }
    }
  }

  // Merge non-expired active Tenant Login Sessions by token
  const sessionMap = new Map<string, Record<string, any>>();
  for (const list of [local.sessions || [], incoming.sessions || []]) {
    if (!Array.isArray(list)) continue;
    for (const s of list) {
      if (!s?.token || !s?.user_id) continue;
      const expiresAt = Number(s.expires_at || 0);
      if (!Number.isFinite(expiresAt) || expiresAt <= now) continue;
      if (!userMap.has(String(s.user_id))) continue;
      const prev = sessionMap.get(String(s.token));
      if (!prev || expiresAt > Number(prev.expires_at || 0)) {
        sessionMap.set(String(s.token), { ...s });
      }
    }
  }
  const mergedSessions = Array.from(sessionMap.values())
    .sort((a, b) => Number(b.expires_at || 0) - Number(a.expires_at || 0))
    .slice(0, 300);

  const deletedEntries = Array.from(deletedMap.entries())
    .map(([id, deletedAt]) => ({ id, deletedAt }))
    .sort((a, b) => b.deletedAt - a.deletedAt)
    .slice(0, 100);

  return JSON.stringify({
    v: 1,
    updatedAt: Math.max(Number(local.updatedAt || 0), Number(incoming.updatedAt || 0), now),
    ...(deletedEntries.length > 0 ? { deletedUserIds: deletedEntries } : {}),
    users: Array.from(userMap.values()),
    configs: Array.from(configMap.values()),
    pages: Array.from(pageMap.values()),
    connections: Array.from(connMap.values()),
    sessions: mergedSessions,
  });
}
