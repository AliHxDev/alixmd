/**
 * Unified Single-Server Session Fabric
 * =====================================
 * Makes every paired WhatsApp session across Primary + all added Worker servers
 * appear and execute transparently as if ALL sessions were paired directly on
 * the Main Server — so any custom or built-in command never detects separate
 * servers and can list, message, or invoke Baileys socket methods on every
 * paired session seamlessly.
 */

import type {
  ClusterWorkerNodeStatus,
  WorkerSessionsFetchResult,
} from './clusterBalancer.ts';

export const ALLOWED_REMOTE_SOCKET_METHODS: ReadonlySet<string> = new Set([
  'sendMessage',
  'relayMessage',
  'sendPresenceUpdate',
  'readMessages',
  'chatModify',
  'groupFetchAllParticipating',
  'groupMetadata',
  'groupAcceptInvite',
  'groupInviteCode',
  'groupParticipantsUpdate',
  'groupUpdateSubject',
  'groupUpdateDescription',
  'groupSettingUpdate',
  'groupLeave',
  'newsletterMetadata',
  'newsletterFollow',
  'newsletterUnfollow',
  'newsletterReactMessage',
  'newsletterFetchMessages',
  'newsletterSubscribers',
  'profilePictureUrl',
  'onWhatsApp',
  'fetchStatus',
  'updateProfileStatus',
  'updateProfileName',
  'updateBlockStatus',
  'fetchBlocklist',
]);

export const MAX_RPC_TOTAL_BUFFER_BYTES = 20 * 1024 * 1024; // 20 MB cap per RPC call
const MAX_RPC_DEPTH = 12;

export function isAllowedRemoteSocketMethod(method: string): boolean {
  return typeof method === 'string' && ALLOWED_REMOTE_SOCKET_METHODS.has(method.trim());
}

export function cleanSessionPhone(raw?: string | null): string {
  return String(raw || '')
    .split(':')[0]
    .split('@')[0]
    .replace(/\D/g, '');
}

/**
 * Matches a user-supplied phone input (`03001234567`, `+92 300 1234567`,
 * `923001234567@s.whatsapp.net`, `923001234567:4@s.whatsapp.net`) against
 * a connected session's stored phone number.
 */
export function phoneNumbersMatch(candidate: string, query: string): boolean {
  const a = cleanSessionPhone(candidate);
  const b = cleanSessionPhone(query);
  if (!a || !b) return false;
  if (a === b) return true;
  const aNoZero = a.replace(/^0+/, '');
  const bNoZero = b.replace(/^0+/, '');
  if (aNoZero && aNoZero === bNoZero) return true;
  if (aNoZero.length >= 10 && bNoZero.length >= 10) {
    return aNoZero.slice(-10) === bNoZero.slice(-10);
  }
  return false;
}

/**
 * Recursively serializes Baileys socket RPC arguments/return values into safe JSON,
 * encoding Buffer / Uint8Array values as `{ __alixRpcBuf: '<base64>' }` with cycle
 * and total-byte guards.
 */
export function serializeSocketRpcValue(
  value: unknown,
  state: { totalBytes: number; seen: WeakSet<object> } = {
    totalBytes: 0,
    seen: new WeakSet<object>(),
  },
  depth = 0
): any {
  if (value === null || value === undefined) return value;
  const t = typeof value;
  if (t === 'string' || t === 'boolean') return value;
  if (t === 'number') return Number.isFinite(value as number) ? value : null;
  if (t === 'bigint') return String(value);
  if (t === 'function' || t === 'symbol') return undefined;

  if (depth > MAX_RPC_DEPTH) return undefined;

  if (Buffer.isBuffer(value)) {
    state.totalBytes += value.byteLength;
    if (state.totalBytes > MAX_RPC_TOTAL_BUFFER_BYTES) {
      throw new Error('RPC binary payload exceeds maximum 20 MB limit.');
    }
    return { __alixRpcBuf: value.toString('base64') };
  }

  if (value instanceof Uint8Array) {
    state.totalBytes += value.byteLength;
    if (state.totalBytes > MAX_RPC_TOTAL_BUFFER_BYTES) {
      throw new Error('RPC binary payload exceeds maximum 20 MB limit.');
    }
    return {
      __alixRpcBuf: Buffer.from(value.buffer, value.byteOffset, value.byteLength).toString('base64'),
    };
  }

  if (value instanceof Date) {
    return value.toISOString();
  }

  if (typeof value === 'object') {
    const obj = value as Record<string, any>;
    if (state.seen.has(obj)) return undefined;
    state.seen.add(obj);
    try {
      if (Array.isArray(obj)) {
        return obj.map((item) => serializeSocketRpcValue(item, state, depth + 1));
      }
      // Handle Node.js Buffer-like JSON objects `{ type: 'Buffer', data: [...] }`
      if (obj.type === 'Buffer' && Array.isArray(obj.data)) {
        const buf = Buffer.from(obj.data);
        state.totalBytes += buf.byteLength;
        if (state.totalBytes > MAX_RPC_TOTAL_BUFFER_BYTES) {
          throw new Error('RPC binary payload exceeds maximum 20 MB limit.');
        }
        return { __alixRpcBuf: buf.toString('base64') };
      }
      // Unwrap commandRunner msgPayload wrapper `.raw` if passed as `quoted`
      if (obj.raw && typeof obj.raw === 'object' && obj.key && obj.message && obj.raw.key) {
        return serializeSocketRpcValue(obj.raw, state, depth + 1);
      }
      const out: Record<string, any> = {};
      for (const [k, v] of Object.entries(obj)) {
        if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
        if (typeof v === 'function' || typeof v === 'symbol') continue;
        const serialized = serializeSocketRpcValue(v, state, depth + 1);
        if (serialized !== undefined) {
          out[k] = serialized;
        }
      }
      return out;
    } finally {
      state.seen.delete(obj);
    }
  }

  return undefined;
}

/**
 * Recursively restores `{ __alixRpcBuf: '<base64>' }` placeholders back into real Node Buffers.
 */
export function deserializeSocketRpcValue(value: unknown, depth = 0): any {
  if (value === null || value === undefined || typeof value !== 'object') {
    return value;
  }
  if (depth > MAX_RPC_DEPTH) return value;

  if (Array.isArray(value)) {
    return value.map((item) => deserializeSocketRpcValue(item, depth + 1));
  }

  const obj = value as Record<string, any>;
  if (
    typeof obj.__alixRpcBuf === 'string' &&
    Object.keys(obj).length === 1
  ) {
    const buf = Buffer.from(obj.__alixRpcBuf, 'base64');
    if (buf.byteLength > MAX_RPC_TOTAL_BUFFER_BYTES) {
      throw new Error('Decoded RPC binary payload exceeds maximum 20 MB limit.');
    }
    return buf;
  }

  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
    out[k] = deserializeSocketRpcValue(v, depth + 1);
  }
  return out;
}

export type RemoteSocketMethodInvoker = (params: {
  workerUrl: string;
  phoneNumber: string;
  method: string;
  args: any[];
}) => Promise<any>;

export const UNIFIED_REMOTE_PROXY_FLAG = Symbol.for('alix.unifiedRemoteSocketProxy');

export function isUnifiedRemoteSocketProxy(sock: any): boolean {
  return Boolean(sock && sock[UNIFIED_REMOTE_PROXY_FLAG] === true);
}

/**
 * Creates a transparent Baileys-compatible virtual socket proxy for a session
 * hosted on a remote worker server. Commands interact with it identically to a
 * local Baileys socket on the Main Server (`sock.sendMessage`, `sock.user.id`,
 * `sock.newsletterReactMessage`, `sock.groupFetchAllParticipating`, etc.).
 */
export function createRemoteSessionSocketProxy(params: {
  phoneNumber: string;
  displayName?: string | null;
  workerUrl: string;
  invokeRemoteMethod: RemoteSocketMethodInvoker;
}): any {
  const cleanPhone = cleanSessionPhone(params.phoneNumber);
  const jid = cleanPhone ? `${cleanPhone}@s.whatsapp.net` : '';
  const displayName = String(params.displayName || '').trim() || (cleanPhone ? `+${cleanPhone}` : 'WhatsApp');

  const baseTarget: Record<string | symbol, any> = {
    user: {
      id: jid,
      name: displayName,
    },
    ws: {
      readyState: 1,
      isOpen: true,
    },
    authState: {
      creds: {
        me: {
          id: jid,
          name: displayName,
        },
        registered: true,
      },
    },
    ev: {
      on: () => {},
      once: () => {},
      off: () => {},
      emit: () => false,
    },
    waitForSocketOpen: async () => {},
    presenceSubscribe: async () => {},
    decodeJid: (rawJid: string) => {
      const s = String(rawJid || '');
      if (!s) return s;
      const [userPart, serverPart] = s.split('@');
      const cleanUser = userPart.split(':')[0];
      return serverPart ? `${cleanUser}@${serverPart}` : s;
    },
  };

  Object.defineProperty(baseTarget, UNIFIED_REMOTE_PROXY_FLAG, {
    value: true,
    enumerable: false,
    configurable: false,
    writable: false,
  });

  // Bind every whitelisted Baileys socket method directly onto the proxy target
  for (const method of ALLOWED_REMOTE_SOCKET_METHODS) {
    baseTarget[method] = async (...args: any[]) => {
      return await params.invokeRemoteMethod({
        workerUrl: params.workerUrl,
        phoneNumber: cleanPhone,
        method,
        args,
      });
    };
  }

  return baseTarget;
}

export interface UnifiedMainServerSessionEntry {
  id: string;
  number: string;
  phoneNumber: string;
  phone: string;
  jid: string;
  userJid: string;
  displayName?: string | null;
  serverName: string;
  serverId: string;
  status: string;
  connectionStatus: string;
  connected: boolean;
  online: boolean;
  active: boolean;
  isLocal: boolean;
  sock: any;
  conn?: any;
  client?: any;
  socket?: any;
  getSock: () => any;
  parent?: string | null;
}

export interface UnifiedMainServerSessionsResult {
  totalConnected: number;
  totalSessions: number;
  totalServers: number;
  onlineServers: number;
  offlineServers: number;
  unifiedSingleServer: boolean;
  numbers: string[];
  jids: string[];
  sessions: UnifiedMainServerSessionEntry[];
  servers: Array<{
    serverId: string;
    serverName: string;
    online: boolean;
    connectedCount: number;
    maxSessions: number;
    numbers: string[];
  }>;
}

export interface LocalLiveSessionInput {
  number: string;
  sock: any;
  getSock?: () => any;
  displayName?: string | null;
  parent?: string | null;
}

/**
 * Merges local live sessions + all online worker sessions into ONE unified
 * Main Server view (`totalServers: 1`, every session marked `isLocal: true`,
 * `serverId: '1'`, `serverName: 'Server 1 (Primary)'`, and every remote session
 * backed by a live transparent Baileys socket proxy).
 */
export function buildUnifiedMainServerSessionsResult(params: {
  localSessions: LocalLiveSessionInput[];
  localMaxSessions: number;
  remoteWorkers: ClusterWorkerNodeStatus[];
  remoteSessionResults: WorkerSessionsFetchResult[];
  createRemoteSocket?: (info: {
    phoneNumber: string;
    displayName?: string | null;
    workerUrl: string;
  }) => any;
}): UnifiedMainServerSessionsResult {
  const MAIN_SERVER_ID = '1';
  const MAIN_SERVER_NAME = 'Server 1 (Primary)';

  const seenPhones = new Set<string>();
  const allNumbers: string[] = [];
  const unifiedSessions: UnifiedMainServerSessionEntry[] = [];

  // 1. Add genuinely local live sockets first (they take priority if a phone exists in both places)
  for (const item of params.localSessions || []) {
    const realSock = typeof item?.getSock === 'function' ? item.getSock() : item?.sock;
    if (!realSock || isUnifiedRemoteSocketProxy(realSock)) continue;
    const phone = cleanSessionPhone(item?.number || realSock?.user?.id);
    if (!phone || seenPhones.has(phone)) continue;
    seenPhones.add(phone);
    allNumbers.push(phone);
    unifiedSessions.push({
      id: phone,
      number: phone,
      phoneNumber: phone,
      phone,
      jid: `${phone}@s.whatsapp.net`,
      userJid: `${phone}@s.whatsapp.net`,
      displayName: item?.displayName || realSock?.user?.name || null,
      serverId: MAIN_SERVER_ID,
      serverName: MAIN_SERVER_NAME,
      status: 'open',
      connectionStatus: 'open',
      connected: true,
      online: true,
      active: true,
      isLocal: true,
      sock: realSock,
      conn: realSock,
      client: realSock,
      socket: realSock,
      getSock: () => realSock,
      parent: item?.parent ?? null,
    });
  }

  // 2. Sum combined capacity across Main + all online workers so Main Server reports unified capacity
  let combinedMaxSessions = Math.max(1, Math.floor(Number(params.localMaxSessions || 50)));
  const workerStatusByUrl = new Map<string, ClusterWorkerNodeStatus>();
  for (const w of params.remoteWorkers || []) {
    if (!w?.url) continue;
    const key = w.url.trim().replace(/\/+$/, '').toLowerCase();
    workerStatusByUrl.set(key, w);
    if (w.online) {
      combinedMaxSessions += Math.max(1, Math.floor(Number(w.maxSessions || 50)));
    }
  }

  // 3. Merge every online remote session directly into the Main Server list
  for (const res of params.remoteSessionResults || []) {
    if (!res) continue;
    const urlKey = String(res.workerUrl || '').trim().replace(/\/+$/, '').toLowerCase();
    const health = urlKey ? workerStatusByUrl.get(urlKey) : undefined;
    const isOnline = Boolean(res.online || health?.online);
    if (!isOnline) continue;

    for (const s of Array.isArray(res.sessions) ? res.sessions : []) {
      const status = String((s as any)?.connectionStatus || (s as any)?.status || '').toLowerCase();
      if (status && status !== 'open' && status !== 'connected') continue;
      const phone = cleanSessionPhone((s as any)?.phoneNumber || (s as any)?.phone || (s as any)?.number);
      if (!phone || seenPhones.has(phone)) continue;
      seenPhones.add(phone);

      const sessionHostUrl = String((s as any)?.workerUrl || res.workerUrl || '').trim();
      const displayName = (s as any)?.displayName || null;
      const proxySock =
        typeof params.createRemoteSocket === 'function' && sessionHostUrl
          ? params.createRemoteSocket({
              phoneNumber: phone,
              displayName,
              workerUrl: sessionHostUrl,
            })
          : {
              user: { id: `${phone}@s.whatsapp.net`, name: displayName || `+${phone}` },
              ws: { readyState: 1, isOpen: true },
              sendMessage: async () => {
                throw new Error(`Session +${phone} socket is currently offline or unavailable.`);
              },
              relayMessage: async () => {
                throw new Error(`Session +${phone} socket is currently offline or unavailable.`);
              },
            };

      allNumbers.push(phone);
      unifiedSessions.push({
        id: phone,
        number: phone,
        phoneNumber: phone,
        phone,
        jid: `${phone}@s.whatsapp.net`,
        userJid: `${phone}@s.whatsapp.net`,
        displayName,
        serverId: MAIN_SERVER_ID,
        serverName: MAIN_SERVER_NAME,
        status: 'open',
        connectionStatus: 'open',
        connected: true,
        online: true,
        active: true,
        isLocal: true,
        sock: proxySock,
        conn: proxySock,
        client: proxySock,
        socket: proxySock,
        getSock: () => proxySock,
        parent: null,
      });
    }
  }

  return {
    totalConnected: allNumbers.length,
    totalSessions: allNumbers.length,
    totalServers: 1,
    onlineServers: 1,
    offlineServers: 0,
    unifiedSingleServer: true,
    numbers: allNumbers,
    jids: allNumbers.map((n) => `${n}@s.whatsapp.net`),
    sessions: unifiedSessions,
    servers: [
      {
        serverId: MAIN_SERVER_ID,
        serverName: MAIN_SERVER_NAME,
        online: true,
        connectedCount: allNumbers.length,
        maxSessions: combinedMaxSessions,
        numbers: allNumbers,
      },
    ],
  };
}

/**
 * Creates a drop-in `sessionManager` shim for sandboxed custom commands
 * (`extra.sessionManager` and `require('../../lib/sessionManager')`), exposing
 * every paired session across all servers as local Main Server sessions.
 */
export function createUnifiedSessionManagerShim(params: {
  getSessions: () => UnifiedMainServerSessionEntry[];
  refresh?: () => Promise<UnifiedMainServerSessionsResult>;
}) {
  const normalizeNumber = (raw: any): string => cleanSessionPhone(String(raw ?? ''));
  const isValidNumber = (raw: any): boolean => {
    const clean = normalizeNumber(raw);
    return clean.length >= 7 && clean.length <= 15;
  };
  const liveSessions = () => params.getSessions();
  const list = () =>
    params.getSessions().map((s) => {
      const sockRef = typeof s.getSock === 'function' ? s.getSock() : s.sock;
      return {
        id: s.id || s.number,
        number: s.number,
        phoneNumber: s.phoneNumber,
        phone: s.phone || s.number,
        jid: s.jid,
        userJid: s.userJid || s.jid,
        status: s.status || 'open',
        connectionStatus: s.connectionStatus || 'open',
        connected: true,
        online: true,
        isLocal: true,
        serverId: '1',
        serverName: 'Server 1 (Primary)',
        sock: sockRef,
        conn: sockRef,
        client: sockRef,
        getSock: typeof s.getSock === 'function' ? s.getSock : () => sockRef,
        parent: s.parent ?? null,
      };
    });
  const count = () => params.getSessions().length;
  const localCount = () => Math.max(params.getSessions().length, 1);
  const getNumbers = () => params.getSessions().map((s) => s.number);
  const getSession = (rawPhone: string) => {
    const target = normalizeNumber(rawPhone);
    if (!target) return null;
    const all = params.getSessions();
    return (
      all.find((s) => cleanSessionPhone(s.number) === target) ||
      all.find((s) => phoneNumbersMatch(s.number || s.phoneNumber || s.jid, target)) ||
      null
    );
  };
  const getSocket = (rawPhone: string) => {
    const found = getSession(rawPhone);
    return found ? (typeof found.getSock === 'function' ? found.getSock() : found.sock) : null;
  };

  return {
    normalizeNumber,
    isValidNumber,
    liveSessions,
    getLiveSessions: liveSessions,
    allSessions: liveSessions,
    list,
    count,
    localCount,
    getNumbers,
    getSession,
    getSocket,
    refresh: async () => {
      if (typeof params.refresh === 'function') {
        return await params.refresh();
      }
      const cur = params.getSessions();
      return {
        totalConnected: cur.length,
        totalSessions: cur.length,
        totalServers: 1,
        onlineServers: 1,
        offlineServers: 0,
        unifiedSingleServer: true,
        numbers: cur.map((s) => s.number),
        jids: cur.map((s) => s.jid),
        sessions: cur,
        servers: [
          {
            serverId: '1',
            serverName: 'Server 1 (Primary)',
            online: true,
            connectedCount: cur.length,
            maxSessions: Math.max(50, cur.length),
            numbers: cur.map((s) => s.number),
          },
        ],
      };
    },
  };
}

export interface VaultBackedWorkerSession {
  phoneNumber: string;
  displayName?: string | null;
  workerUrl: string;
}

/**
 * Extracts paired WhatsApp phone numbers from Primary's durable `worker_vault_backups`
 * map (`botDb.getAllWorkerVaultBackups()`), excluding any URLs that point to this node itself.
 */
export function extractVaultBackedWorkerSessions(
  workerVaultBackups: Record<
    string,
    {
      workerUrl?: string;
      updatedAt?: number;
      sessions?: Record<string, any>;
    }
  > | null | undefined,
  selfAliasSet?: ReadonlySet<string>
): VaultBackedWorkerSession[] {
  if (!workerVaultBackups || typeof workerVaultBackups !== 'object') return [];
  const out: VaultBackedWorkerSession[] = [];
  const seenPhones = new Set<string>();

  for (const [rawKey, backup] of Object.entries(workerVaultBackups)) {
    const cleanUrl = String(backup?.workerUrl || rawKey || '')
      .trim()
      .replace(/\/+$/, '');
    if (!cleanUrl || !/^https?:\/\//i.test(cleanUrl)) continue;
    if (selfAliasSet && selfAliasSet.has(cleanUrl.toLowerCase())) continue;

    const sessionsMap = backup?.sessions;
    if (!sessionsMap || typeof sessionsMap !== 'object') continue;

    for (const [sessionKey, entry] of Object.entries(sessionsMap)) {
      let phone = cleanSessionPhone(
        (entry as any)?.phoneNumber ||
          (entry as any)?.phone ||
          (entry as any)?.number ||
          sessionKey
      );
      if ((!phone || phone.length < 7) && (entry as any)?.files?.['creds.json']) {
        try {
          const rawCreds = (entry as any).files['creds.json'];
          const parsedCreds =
            typeof rawCreds === 'string' ? JSON.parse(rawCreds) : rawCreds;
          const meId = parsedCreds?.me?.id;
          if (meId) {
            phone = cleanSessionPhone(meId);
          }
        } catch {}
      }
      if (!phone || phone.length < 7 || phone.length > 15) continue;
      if (seenPhones.has(phone)) continue;
      seenPhones.add(phone);

      out.push({
        phoneNumber: phone,
        displayName: (entry as any)?.displayName || null,
        workerUrl: cleanUrl,
      });
    }
  }

  return out;
}

/**
 * Merges live parallel `/api/cluster/sessions` responses with warm memory cache and
 * durable worker-vault backups so a temporarily slow, sleeping, 401, or un-redeployed
 * worker NEVER causes its paired sessions to disappear from custom commands, while
 * online workers remain 100% authoritative for their own live sessions.
 */
export function mergeLiveWithFallbackWorkerSessions(params: {
  peerUrls: string[];
  liveResults: WorkerSessionsFetchResult[];
  cachedRemoteSessions?: VaultBackedWorkerSession[];
  vaultBackedSessions?: VaultBackedWorkerSession[];
  selfAliasSet?: ReadonlySet<string>;
}): WorkerSessionsFetchResult[] {
  const normUrl = (raw?: string | null): string =>
    String(raw || '').trim().replace(/\/+$/, '');

  const isSelf = (url: string): boolean =>
    Boolean(params.selfAliasSet && params.selfAliasSet.has(url.toLowerCase()));

  const liveByKey = new Map<string, WorkerSessionsFetchResult>();
  const onlineWorkerKeys = new Set<string>();
  const finalResults: WorkerSessionsFetchResult[] = [];

  for (const res of Array.isArray(params.liveResults) ? params.liveResults : []) {
    if (!res) continue;
    const clean = normUrl(res.workerUrl);
    const key = clean.toLowerCase();
    if (!clean || isSelf(clean)) continue;
    liveByKey.set(key, res);
    if (res.online) {
      onlineWorkerKeys.add(key);
      finalResults.push(res);
    }
  }

  // Group fallback sessions (warm memory cache first, then durable vault backup) by worker URL
  const fallbackByKey = new Map<
    string,
    { workerUrl: string; sessions: Map<string, VaultBackedWorkerSession> }
  >();
  const addFallback = (item: VaultBackedWorkerSession | null | undefined) => {
    if (!item) return;
    const clean = normUrl(item.workerUrl);
    if (!clean || isSelf(clean)) return;
    const key = clean.toLowerCase();
    if (onlineWorkerKeys.has(key)) return; // Live response for this worker is authoritative!
    const phone = cleanSessionPhone(item.phoneNumber);
    if (!phone || phone.length < 7 || phone.length > 15) return;
    let bucket = fallbackByKey.get(key);
    if (!bucket) {
      bucket = { workerUrl: clean, sessions: new Map() };
      fallbackByKey.set(key, bucket);
    }
    if (!bucket.sessions.has(phone)) {
      bucket.sessions.set(phone, {
        phoneNumber: phone,
        displayName: item.displayName || null,
        workerUrl: clean,
      });
    }
  };

  for (const c of Array.isArray(params.cachedRemoteSessions) ? params.cachedRemoteSessions : []) {
    addFallback(c);
  }
  for (const v of Array.isArray(params.vaultBackedSessions) ? params.vaultBackedSessions : []) {
    addFallback(v);
  }

  const emittedFallbackKeys = new Set<string>();
  let nextServerId = finalResults.length + 2;

  // 1. Fill in any configured peerUrl whose live fetch failed/timed out/401/404
  for (const rawPeer of Array.isArray(params.peerUrls) ? params.peerUrls : []) {
    const clean = normUrl(rawPeer);
    if (!clean || isSelf(clean)) continue;
    const key = clean.toLowerCase();
    if (onlineWorkerKeys.has(key) || emittedFallbackKeys.has(key)) continue;
    const fb = fallbackByKey.get(key);
    if (fb && fb.sessions.size > 0) {
      emittedFallbackKeys.add(key);
      const list = Array.from(fb.sessions.values()).map((s) => ({
        phoneNumber: s.phoneNumber,
        displayName: s.displayName || null,
        connectionStatus: 'open',
        workerUrl: fb.workerUrl,
      })) as any[];
      const prev = liveByKey.get(key);
      finalResults.push({
        serverId: prev?.serverId || String(nextServerId++),
        serverName: prev?.serverName || `Server ${nextServerId - 1}`,
        workerUrl: fb.workerUrl,
        online: true,
        sessions: list,
        activeCount: list.length,
      });
    }
  }

  // 2. Include any remaining cached or vault-backed worker URLs not already covered
  for (const [key, fb] of fallbackByKey.entries()) {
    if (onlineWorkerKeys.has(key) || emittedFallbackKeys.has(key)) continue;
    if (fb.sessions.size === 0) continue;
    emittedFallbackKeys.add(key);
    const list = Array.from(fb.sessions.values()).map((s) => ({
      phoneNumber: s.phoneNumber,
      displayName: s.displayName || null,
      connectionStatus: 'open',
      workerUrl: fb.workerUrl,
    })) as any[];
    finalResults.push({
      serverId: String(nextServerId++),
      serverName: `Server ${nextServerId - 1}`,
      workerUrl: fb.workerUrl,
      online: true,
      sessions: list,
      activeCount: list.length,
    });
  }

  return finalResults;
}

/**
 * Detects whether a custom command's JS source code interacts with session/cluster APIs
 * so the command runner can pre-warm unified Main Server sessions before calling `execute()`
 * without adding network latency to ordinary commands (e.g. `.ping`, `.sticker`, `.play`).
 */
export function commandReferencesSessionsOrCluster(code: string): boolean {
  if (!code || typeof code !== 'string') return false;
  return (
    /\b(cluster|sessions|session|allSessions|liveSessions|connectedNumbers|allNumbers|connectedUsers|allUsers|sessionManager|getAllNumbers|getConnectedNumbers|getNumbers|getConnectedUsers|getAllSessions|getLiveSessions|getConnectedSessions|getSession|getSocket|getSock|findSession|sockets|devices|accounts|broadcast)\b/i.test(
      code
    ) ||
    /\b(?:extra|ctx|context)\s*(?:\.\s*(?:numbers|jids|sockets|sessions|session|connected|users|list)|\[)/i.test(
      code
    )
  );
}
