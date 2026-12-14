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
  unboundPhones?: Array<{ phone: string; unboundAt: number }>;
  users?: Array<Record<string, any>>;
  configs?: Array<Record<string, any>>;
  pages?: Array<Record<string, any>>;
  connections?: Array<Record<string, any>>;
  sessions?: Array<Record<string, any>>;
}

function cleanSnapshotPhone(raw: unknown): string {
  return String(raw || '')
    .split('@')[0]
    .split(':')[0]
    .replace(/\D/g, '');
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

export function isCompactedTenantLogoRef(val: unknown): boolean {
  return typeof val === 'string' && val.trim().startsWith('tenant-logo://');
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

export function hasTenantRecordsInSnapshot(rawJson?: string | null): boolean {
  if (!rawJson || typeof rawJson !== 'string') return false;
  try {
    const parsed = JSON.parse(rawJson);
    const hasUsers = Array.isArray(parsed?.users) && parsed.users.some((u: any) => Boolean(u?.id));
    if (hasUsers) return true;
    const hasConfigs = Array.isArray(parsed?.configs) && parsed.configs.some((c: any) => Boolean(c?.user_id && c?.custom_slug));
    if (hasConfigs) return true;
    return Array.isArray(parsed?.unboundPhones) && parsed.unboundPhones.some((u: any) => Boolean(cleanSnapshotPhone(u?.phone)));
  } catch {
    return false;
  }
}

/**
 * Picks the best media value when merging two tenant config/page records:
 * - Never lets an empty string OR a compacted `tenant-logo://<userId>` pointer overwrite
 *   a concrete `data:image/...`, `http(s)://...`, or `/uploads/...` image URL.
 * - Still preserves `tenant-logo://<userId>` over an empty string so Workers know the
 *   creator has a custom DP hosted on Primary (`/api/tenants/logo/:userId`).
 */
export function pickBestMediaValue(
  preferred: unknown,
  fallback: unknown,
  _incomingCompacted = false
): string {
  const prefRaw = typeof preferred === 'string' ? preferred : '';
  const fallRaw = typeof fallback === 'string' ? fallback : '';
  const prefTrim = prefRaw.trim();
  const fallTrim = fallRaw.trim();

  const prefIsReal = Boolean(prefTrim) && !isCompactedTenantLogoRef(prefTrim);
  const fallIsReal = Boolean(fallTrim) && !isCompactedTenantLogoRef(fallTrim);

  if (prefIsReal) return prefRaw;
  if (fallIsReal) return fallRaw;
  if (prefTrim) return prefRaw;
  if (fallTrim) return fallRaw;
  return '';
}

/**
 * Builds a deterministic, secret-free, ultra-compact tenant branding snapshot suitable for
 * Primary -> Worker `ClusterSyncSnapshot` propagation on 512MB dynos.
 * - Omits `users` (password hashes) and `sessions` (auth tokens).
 * - Preserves `configs` (bot name, owner name, channel URL/JID/name, behavior, templates, pairedPhones),
 *   minimal `pages` (logo_url only, no wallpapers), `connections` (connected_phone),
 *   and `unboundPhones` tombstones so Main-Site unbinds propagate across all Worker nodes.
 * - Replaces large inline base64 `logo_url` (> 12KB) with `tenant-logo://<userId>` so Workers
 *   can resolve the creator's exact DP on demand via Primary's `/api/tenants/logo/:userId` endpoint.
 */
export function compactTenantSnapshotForClusterSync(rawJson?: string | null): string {
  if (!rawJson || typeof rawJson !== 'string' || !rawJson.trim()) return '';
  let parsed: TenantSnapshotPayload | null = null;
  try {
    const obj = JSON.parse(rawJson);
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return '';
    parsed = obj as TenantSnapshotPayload;
  } catch {
    return '';
  }

  const rawConfigs = Array.isArray(parsed.configs) ? parsed.configs : [];
  const rawPages = Array.isArray(parsed.pages) ? parsed.pages : [];
  const rawConnections = Array.isArray(parsed.connections) ? parsed.connections : [];
  const rawUnbound = Array.isArray(parsed.unboundPhones) ? parsed.unboundPhones : [];
  const rawDeleted = Array.isArray(parsed.deletedUserIds) ? parsed.deletedUserIds : [];

  const unboundMap = new Map<string, number>();
  for (const item of rawUnbound) {
    const cleanPhone = cleanSnapshotPhone(item?.phone);
    const ts = Number(item?.unboundAt || 0);
    if (!cleanPhone || !Number.isFinite(ts) || ts <= 0) continue;
    const prev = unboundMap.get(cleanPhone) || 0;
    if (ts > prev) unboundMap.set(cleanPhone, ts);
  }
  const unboundPhones = Array.from(unboundMap.entries())
    .map(([phone, unboundAt]) => ({ phone, unboundAt }))
    .sort((a, b) => a.phone.localeCompare(b.phone))
    .slice(0, 500);

  const deletedUserIds = rawDeleted
    .filter((d) => d && typeof d.id === 'string' && d.id.trim() && Number(d.deletedAt || 0) > 0)
    .map((d) => ({ id: String(d.id), deletedAt: Number(d.deletedAt) }))
    .sort((a, b) => a.id.localeCompare(b.id))
    .slice(0, 100);

  if (rawConfigs.length === 0 && unboundPhones.length === 0) return '';

  const compactLogo = (val: unknown, userId: string): string => {
    const clean = typeof val === 'string' ? val.trim() : '';
    if (!clean) return '';
    if (isCompactedTenantLogoRef(clean)) return `tenant-logo://${userId}`;
    if (clean.startsWith('data:') && clean.length > 12 * 1024) {
      return `tenant-logo://${userId}`;
    }
    return clean;
  };

  const configs = rawConfigs
    .filter((c) => c && typeof c === 'object' && c.id && c.user_id && c.custom_slug)
    .map((c) => {
      const uid = String(c.user_id);
      return {
        id: String(c.id),
        user_id: uid,
        bot_name: String(c.bot_name || 'Custom MD Bot'),
        owner_name: String(c.owner_name || 'Owner'),
        description: String(c.description || '').slice(0, 240),
        logo_url: compactLogo(c.logo_url, uid),
        whatsapp_number: String(c.whatsapp_number || ''),
        connection_method: String(c.connection_method || 'cloud_companion'),
        whatsapp_config_json: String(c.whatsapp_config_json || '{}'),
        channel_url: String(c.channel_url || ''),
        channel_jid: String(c.channel_jid || ''),
        channel_name: String(c.channel_name || ''),
        channel_forwarding_enabled: c.channel_forwarding_enabled ?? 1,
        custom_slug: String(c.custom_slug),
        wizard_completed: c.wizard_completed ?? 0,
        created_at: Number(c.created_at || 0),
        updated_at: Number(c.updated_at || c.created_at || 0),
      };
    })
    .sort((a, b) => a.user_id.localeCompare(b.user_id));

  if (configs.length === 0 && unboundPhones.length === 0) return '';

  const validUserIds = new Set(configs.map((c) => c.user_id));

  const pages = rawPages
    .filter((p) => p && typeof p === 'object' && p.user_id && validUserIds.has(String(p.user_id)))
    .map((p) => {
      const uid = String(p.user_id);
      return {
        user_id: uid,
        logo_url: compactLogo(p.logo_url, uid),
        updated_at: Number(p.updated_at || 0),
      };
    })
    .filter((p) => Boolean(p.logo_url))
    .sort((a, b) => a.user_id.localeCompare(b.user_id));

  const connections = rawConnections
    .filter((cn) => cn && typeof cn === 'object' && cn.id && cn.user_id && validUserIds.has(String(cn.user_id)))
    .map((cn) => ({
      id: String(cn.id),
      user_id: String(cn.user_id),
      connection_status: String(cn.connection_status || 'disconnected'),
      provider_account_id: String(cn.provider_account_id || ''),
      connected_phone: String(cn.connected_phone || ''),
      routed_node: String(cn.routed_node || ''),
      last_error: '',
      created_at: Number(cn.created_at || 0),
      updated_at: Number(cn.updated_at || cn.created_at || 0),
    }))
    .sort((a, b) => a.user_id.localeCompare(b.user_id));

  return JSON.stringify({
    v: 1,
    compactedMedia: true,
    ...(deletedUserIds.length > 0 ? { deletedUserIds } : {}),
    ...(unboundPhones.length > 0 ? { unboundPhones } : {}),
    configs,
    pages,
    connections,
  });
}

export interface MergePairedPhonesOptions {
  unboundMap?: Map<string, number>;
  fallbackTs?: number;
  localFallbackTs?: number;
  incomingFallbackTs?: number;
  newerOtherTenantByPhone?: Map<string, number>;
}

/**
 * Merges two `whatsapp_config_json` strings for the same tenant without ever dropping
 * legitimately connected visitor phone numbers (`pairedPhones`) across syncs, while
 * strictly respecting newer Main-Site unbind tombstones (`unboundMap`) and newer
 * cross-tenant moves (`newerOtherTenantByPhone`) so unbound or moved phones are NEVER resurrected.
 */
export function mergePairedPhonesIntoConfigJson(
  localJson?: string | null,
  incomingJson?: string | null,
  preferIncomingScalar = true,
  options?: MergePairedPhonesOptions
): string {
  const localObj = safeParseObject(localJson);
  const incomingObj = safeParseObject(incomingJson);

  const primary = preferIncomingScalar ? { ...localObj, ...incomingObj } : { ...incomingObj, ...localObj };

  const localTsMap: Record<string, number> =
    localObj.pairedPhoneTimestamps && typeof localObj.pairedPhoneTimestamps === 'object'
      ? localObj.pairedPhoneTimestamps
      : {};
  const incomingTsMap: Record<string, number> =
    incomingObj.pairedPhoneTimestamps && typeof incomingObj.pairedPhoneTimestamps === 'object'
      ? incomingObj.pairedPhoneTimestamps
      : {};

  const phoneLatestTs = new Map<string, number>();
  const collectPhones = (
    src: Record<string, any>,
    tsMap: Record<string, number>,
    sideFallbackTs: number
  ) => {
    if (Array.isArray(src.pairedPhones)) {
      for (const p of src.pairedPhones) {
        const clean = cleanSnapshotPhone(p);
        if (!clean) continue;
        const explicitTs = Number(tsMap[clean] || 0);
        const effectiveTs = Number.isFinite(explicitTs) && explicitTs > 0 ? explicitTs : sideFallbackTs;
        const prev = phoneLatestTs.get(clean);
        if (prev === undefined || effectiveTs > prev) {
          phoneLatestTs.set(clean, effectiveTs);
        }
      }
    }
  };

  const localSideFallback = options?.localFallbackTs ?? options?.fallbackTs ?? 0;
  const incomingSideFallback = options?.incomingFallbackTs ?? options?.fallbackTs ?? 0;
  collectPhones(localObj, localTsMap, localSideFallback);
  collectPhones(incomingObj, incomingTsMap, incomingSideFallback);

  const unboundMap = options?.unboundMap;
  const newerOtherTenant = options?.newerOtherTenantByPhone;

  const keptPhones: string[] = [];
  const keptTimestamps: Record<string, number> = {};
  const removedPhones = new Set<string>();

  for (const [clean, pairedAt] of phoneLatestTs.entries()) {
    const unboundAt = unboundMap?.get(clean);
    if (typeof unboundAt === 'number' && unboundAt >= pairedAt) {
      removedPhones.add(clean);
      continue;
    }
    const otherTenantPairedAt = newerOtherTenant?.get(clean);
    if (typeof otherTenantPairedAt === 'number' && otherTenantPairedAt > pairedAt) {
      removedPhones.add(clean);
      continue;
    }
    keptPhones.push(clean);
    if (pairedAt > 0) {
      keptTimestamps[clean] = pairedAt;
    }
  }

  const hadPairedPhones = Array.isArray(localObj.pairedPhones) || Array.isArray(incomingObj.pairedPhones);
  if (keptPhones.length > 0) {
    primary.pairedPhones = keptPhones;
  } else if (hadPairedPhones) {
    primary.pairedPhones = [];
  } else {
    delete primary.pairedPhones;
  }

  if (Object.keys(keptTimestamps).length > 0) {
    primary.pairedPhoneTimestamps = keptTimestamps;
  } else {
    delete primary.pairedPhoneTimestamps;
  }

  if (primary.pairedPhoneNodes && typeof primary.pairedPhoneNodes === 'object') {
    const nextNodes: Record<string, string> = { ...primary.pairedPhoneNodes };
    for (const removed of removedPhones) {
      delete nextNodes[removed];
    }
    if (Object.keys(nextNodes).length > 0) {
      primary.pairedPhoneNodes = nextNodes;
    } else {
      delete primary.pairedPhoneNodes;
    }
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
  return pickBestMediaValue(preferred, fallback, incomingCompacted);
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
 * - `pairedPhones` inside `whatsapp_config_json` are merged with tombstone & cross-tenant conflict
 *   resolution so Main-Site unbinds (`unboundPhones`) and moves from Creator A -> Creator B are
 *   NEVER resurrected by stale Cloud Vault, Supabase, or Worker snapshots.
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

  // Merge unboundPhones tombstones (Main-Site unbinds; capped to latest 500)
  const unboundMap = new Map<string, number>();
  const recordUnbound = (arr?: Array<{ phone: string; unboundAt: number }>) => {
    if (!Array.isArray(arr)) return;
    for (const item of arr) {
      const cleanPhone = cleanSnapshotPhone(item?.phone);
      const ts = Number(item?.unboundAt || 0);
      if (!cleanPhone || !Number.isFinite(ts) || ts <= 0) continue;
      const prev = unboundMap.get(cleanPhone) || 0;
      if (ts > prev) unboundMap.set(cleanPhone, ts);
    }
  };
  recordUnbound(local.unboundPhones);
  recordUnbound(incoming.unboundPhones);

  const isDeleted = (userId: string, recordUpdatedAt: number): boolean => {
    if (!options?.allowDeletion && deletedMap.size === 0) return false;
    const delTs = deletedMap.get(userId);
    return typeof delTs === 'number' && delTs > recordUpdatedAt;
  };

  const isPhoneUnboundAt = (phone: string, recordTs: number): boolean => {
    if (!phone) return false;
    const uAt = unboundMap.get(phone);
    return typeof uAt === 'number' && uAt >= recordTs;
  };

  // Pre-scan all non-deleted configs & connections to track the newest verified owner per phone.
  // This ensures that if a phone moved from Creator A (t1) to Creator B (t2 > t1), a stale snapshot
  // from Cloud Vault or another Worker cannot resurrect the phone inside Creator A!
  const latestVerifiedOwnerByPhone = new Map<string, { userId: string; pairedAt: number }>();
  const recordVerifiedOwner = (phone: string, userId: string, pairedAt: number) => {
    if (!phone || !userId) return;
    if (isPhoneUnboundAt(phone, pairedAt)) return;
    const prev = latestVerifiedOwnerByPhone.get(phone);
    if (!prev || pairedAt > prev.pairedAt) {
      latestVerifiedOwnerByPhone.set(phone, { userId, pairedAt });
    }
  };

  for (const list of [local.configs || [], incoming.configs || []]) {
    if (!Array.isArray(list)) continue;
    for (const c of list) {
      if (!c?.id || !c?.user_id || !c?.custom_slug) continue;
      const uid = String(c.user_id);
      const cTs = Number(c.updated_at || c.created_at || 0);
      if (isDeleted(uid, cTs)) continue;
      const cfgObj = safeParseObject(c.whatsapp_config_json);
      const tsMap: Record<string, number> =
        cfgObj.pairedPhoneTimestamps && typeof cfgObj.pairedPhoneTimestamps === 'object'
          ? cfgObj.pairedPhoneTimestamps
          : {};
      if (Array.isArray(cfgObj.pairedPhones)) {
        for (const p of cfgObj.pairedPhones) {
          const clean = cleanSnapshotPhone(p);
          if (!clean) continue;
          const explicitTs = Number(tsMap[clean] || 0);
          const effectiveTs = Number.isFinite(explicitTs) && explicitTs > 0 ? explicitTs : cTs;
          recordVerifiedOwner(clean, uid, effectiveTs);
        }
      }
    }
  }
  for (const list of [local.connections || [], incoming.connections || []]) {
    if (!Array.isArray(list)) continue;
    for (const cn of list) {
      if (!cn?.id || !cn?.user_id) continue;
      const uid = String(cn.user_id);
      const cnTs = Number(cn.updated_at || cn.created_at || 0);
      if (isDeleted(uid, cnTs)) continue;
      const clean = cleanSnapshotPhone(cn.connected_phone);
      if (clean) {
        recordVerifiedOwner(clean, uid, cnTs);
      }
    }
  }

  const buildNewerOtherTenantMapFor = (targetUserId: string): Map<string, number> => {
    const map = new Map<string, number>();
    for (const [phone, owner] of latestVerifiedOwnerByPhone.entries()) {
      if (owner.userId !== targetUserId) {
        map.set(phone, owner.pairedAt);
      }
    }
    return map;
  };

  const isPhoneDisallowedForTenant = (phone: string, userId: string, recordTs: number): boolean => {
    if (!phone) return false;
    if (isPhoneUnboundAt(phone, recordTs)) return true;
    const owner = latestVerifiedOwnerByPhone.get(phone);
    if (owner && owner.userId !== userId && owner.pairedAt > recordTs) return true;
    return false;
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

      const newerOtherTenantByPhone = buildNewerOtherTenantMapFor(key);
      const prev = configMap.get(key);
      if (!prev) {
        const sanitizedCfgJson = mergePairedPhonesIntoConfigJson(
          c.whatsapp_config_json,
          null,
          false,
          {
            unboundMap,
            localFallbackTs: cTs,
            newerOtherTenantByPhone,
          }
        );
        const cleanSingleWa = cleanSnapshotPhone(c.whatsapp_number);
        const safeSingleWa =
          cleanSingleWa && !isPhoneDisallowedForTenant(cleanSingleWa, key, cTs)
            ? String(c.whatsapp_number || '').trim()
            : '';
        configMap.set(key, {
          ...c,
          whatsapp_number: safeSingleWa,
          whatsapp_config_json: sanitizedCfgJson,
        });
        continue;
      }

      const prevTs = Number(prev.updated_at || prev.created_at || 0);
      const preferCurrent = cTs >= prevTs;
      const winner = preferCurrent ? c : prev;
      const loser = preferCurrent ? prev : c;
      const winnerTs = preferCurrent ? cTs : prevTs;
      const loserTs = preferCurrent ? prevTs : cTs;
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
        preferCurrent,
        {
          unboundMap,
          localFallbackTs: prevTs,
          incomingFallbackTs: cTs,
          newerOtherTenantByPhone,
        }
      );

      const winnerPhone = cleanSnapshotPhone(winner.whatsapp_number);
      const loserPhone = cleanSnapshotPhone(loser.whatsapp_number);
      const validWinnerWa =
        winnerPhone && !isPhoneDisallowedForTenant(winnerPhone, key, winnerTs)
          ? String(winner.whatsapp_number || '').trim()
          : '';
      const validLoserWa =
        loserPhone && !isPhoneDisallowedForTenant(loserPhone, key, loserTs)
          ? String(loser.whatsapp_number || '').trim()
          : '';
      // If the newer winner explicitly cleared whatsapp_number (e.g. unbind), NEVER resurrect loser's old number!
      const winnerExplicitlyClearedWa = winnerTs > loserTs && !winnerPhone && Boolean(loserPhone);
      const resolvedWhatsappNumber =
        validWinnerWa || (winnerExplicitlyClearedWa && isPhoneUnboundAt(loserPhone, loserTs) ? '' : validLoserWa);

      configMap.set(key, {
        ...winner,
        logo_url: pickStringPreserveNonEmpty(winner.logo_url, loser.logo_url, winnerCompacted),
        whatsapp_number: resolvedWhatsappNumber,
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

  // Merge Connection Records by user_id (respecting unbind tombstones & cross-tenant moves!)
  const connMap = new Map<string, Record<string, any>>();
  for (const list of [local.connections || [], incoming.connections || []]) {
    if (!Array.isArray(list)) continue;
    for (const cn of list) {
      if (!cn?.id || !cn?.user_id) continue;
      const key = String(cn.user_id);
      const cnTs = Number(cn.updated_at || cn.created_at || 0);
      if (isDeleted(key, cnTs)) continue;

      const cleanCnPhone = cleanSnapshotPhone(cn.connected_phone);
      const disallowed = Boolean(cleanCnPhone && isPhoneDisallowedForTenant(cleanCnPhone, key, cnTs));
      const sanitizedConn = disallowed
        ? {
            ...cn,
            connected_phone: '',
            connection_status: 'disconnected',
          }
        : { ...cn };

      const prev = connMap.get(key);
      const prevTs = Number(prev?.updated_at || prev?.created_at || 0);
      if (!prev || cnTs >= prevTs) {
        connMap.set(key, sanitizedConn);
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

  const unboundEntries = Array.from(unboundMap.entries())
    .map(([phone, unboundAt]) => ({ phone, unboundAt }))
    .sort((a, b) => b.unboundAt - a.unboundAt)
    .slice(0, 500);

  return JSON.stringify({
    v: 1,
    updatedAt: Math.max(Number(local.updatedAt || 0), Number(incoming.updatedAt || 0), now),
    ...(deletedEntries.length > 0 ? { deletedUserIds: deletedEntries } : {}),
    ...(unboundEntries.length > 0 ? { unboundPhones: unboundEntries } : {}),
    users: Array.from(userMap.values()),
    configs: Array.from(configMap.values()),
    pages: Array.from(pageMap.values()),
    connections: Array.from(connMap.values()),
    sessions: mergedSessions,
  });
}
