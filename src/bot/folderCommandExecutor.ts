import { createRequire } from 'module';
import fs from 'fs';
import path from 'path';
import axios from 'axios';
import * as baileysModule from '@whiskeysockets/baileys';
import { botDb } from '../server/db.ts';
import { tenantPlatform } from '../server/tenantPlatform.ts';
import { formatUptime } from '../utils/format.ts';
import {
  buildBrandConfig,
  buildTenantBrandConfig,
  sanitizeBrandText,
  sanitizeOutgoingPayload,
  sanitizeOutgoingMessageProto,
  shouldForwardCommandReply,
  shouldPreserveChannelData,
} from './brandingSanitizer.ts';
import { containsProhibitedGroupLink } from './sessionFeatures.ts';
import { generateWelcomeCard, generateGoodbyeCard } from './welcomeCard.ts';
import {
  enrichQuotedMessageFromCache,
  getCachedMessage,
  getCachedViewOnceBuffer,
  cacheViewOnceBuffer,
  getLatestViewOnceForChat,
  getKnownContactName,
  isKnownViewOnceId,
  markKnownViewOnceMessage,
} from './messageCache.ts';
import {
  withTimeout,
  isRateOverlimitError,
  retryOnRateOverlimit,
  getOrCreateSocketRateLimitGate,
  patchCachedGroupMetadataFields,
  patchCachedGroupMetadataParticipants,
  collectGroupParticipantLidPnPairs,
  ProfilePictureCache,
} from './runtimeResilience.ts';
import {
  cleanSessionPhone,
  commandReferencesSessionsOrCluster,
  phoneNumbersMatch,
  type UnifiedMainServerSessionsResult,
} from '../server/unifiedSessionFabric.ts';

const require = createRequire(import.meta.url);
const commandFileSourceCache = new Map<string, string>();
const MAX_COMMAND_SOURCE_CACHE_ENTRIES = 120;

const HEAVY_COMMAND_CATEGORIES = new Set([
  'download',
  'downloader',
  'media',
  'video',
  'audio',
  'sticker',
  'converter',
  'convert',
  'image',
  'ai',
  'canvas',
  'logo',
  'maker',
  'ephoto',
  'textpro',
  'photooxy',
]);

const HEAVY_COMMAND_NAME_RE =
  /^(play|song|mp3|mp4|yt|ytmp3|ytmp4|ytv|yta|video|audio|music|tiktok|tt|ig|insta|instagram|fb|facebook|twitter|x|pinterest|pin|mediafire|gdrive|terabox|apk|sticker|s|steal|take|wm|toimg|tovideo|togif|tomp3|toaudio|tovn|ptt|hd|remini|enhance|upscale|removebg|rmbg|bg|blur|crop|resize|convert|bass|slow|fast|nightcore|reverse|robot|deep|chipmunk|earrape|volume|trim|cut|compress|gif|qc|quotly|brat|ss|ssweb|screenshot|img|image|aiimg|dalle|imagine|flux|anim|anime|meme|trigger|triggered|wasted|jail|wanted|rip|burn|trash|hitler|ship|tweet|ytcomment|emix|mix|tts|say|speak)/i;

function isLowRamRuntime(): boolean {
  const envMemMb = Number(process.env.WEB_MEMORY || process.env.MEMORY_LIMIT_MB || 0);
  if (envMemMb > 0) return envMemMb <= 640;
  if (process.env.DYNO) return true;
  return false;
}

const MAX_CONCURRENT_HEAVY_COMMANDS = isLowRamRuntime() ? 2 : 4;
let activeHeavyCommands = 0;
const heavyCommandQueue: Array<() => void> = [];

function acquireHeavyCommandSlot(): Promise<void> {
  if (activeHeavyCommands < MAX_CONCURRENT_HEAVY_COMMANDS) {
    activeHeavyCommands++;
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    heavyCommandQueue.push(() => {
      activeHeavyCommands++;
      resolve();
    });
  });
}

function releaseHeavyCommandSlot(): void {
  activeHeavyCommands = Math.max(0, activeHeavyCommands - 1);
  if (activeHeavyCommands < MAX_CONCURRENT_HEAVY_COMMANDS && heavyCommandQueue.length > 0) {
    const next = heavyCommandQueue.shift();
    if (next) next();
  }
}

export function isHeavyFolderCommand(cmd: Pick<FolderLoadedCommand, 'name' | 'category'>, commandName?: string): boolean {
  const cat = String(cmd?.category || '').trim().toLowerCase();
  if (HEAVY_COMMAND_CATEGORIES.has(cat)) return true;
  const n = String(commandName || cmd?.name || '').trim().toLowerCase();
  return HEAVY_COMMAND_NAME_RE.test(n);
}

function triggerPostHeavyCommandMemoryRelief(): void {
  try {
    const mem = process.memoryUsage();
    const rssMb = mem.rss / (1024 * 1024);
    const heapMb = mem.heapUsed / (1024 * 1024);
    const lowRam = isLowRamRuntime();
    const shouldRelieve = lowRam ? rssMb >= 310 || heapMb >= 165 : rssMb >= 700 || heapMb >= 380;
    if (!shouldRelieve) return;
    if (commandFileSourceCache.size > 40) {
      commandFileSourceCache.clear();
    }
    const gcFn = (globalThis as { gc?: () => void }).gc;
    if (typeof gcFn === 'function') {
      gcFn();
    }
  } catch {}
}

function getFolderCommandFullSource(cmd: FolderLoadedCommand): string {
  const execSrc = String(cmd?.execute || '');
  const fp = cmd?.filePath ? String(cmd.filePath) : '';
  if (!fp) return execSrc;
  let fileSrc = commandFileSourceCache.get(fp);
  if (fileSrc === undefined) {
    try {
      fileSrc = fs.existsSync(fp) ? fs.readFileSync(fp, 'utf8') : '';
    } catch {
      fileSrc = '';
    }
    if (commandFileSourceCache.size >= MAX_COMMAND_SOURCE_CACHE_ENTRIES) {
      const oldestKey = commandFileSourceCache.keys().next().value;
      if (oldestKey !== undefined) commandFileSourceCache.delete(oldestKey);
    }
    commandFileSourceCache.set(fp, fileSrc);
  }
  return fileSrc ? `${execSrc}\n${fileSrc}` : execSrc;
}

export interface FolderLoadedCommand {
  name: string;
  aliases: string[];
  category: string;
  description: string;
  usage: string;
  ownerOnly?: boolean;
  modOnly?: boolean;
  globalOwnerOnly?: boolean;
  groupOnly?: boolean;
  privateOnly?: boolean;
  adminOnly?: boolean;
  botAdminNeeded?: boolean;
  hidden?: boolean;
  feature?: string | null;
  filePath?: string;
  execute: (sock: any, msg: any, args: string[], extra: any) => Promise<any>;
  handleTicTacToeMove?: (sock: any, msg: any, extra: any) => Promise<boolean>;
  handleMessage?: (sock: any, msg: any, extra: any) => Promise<any>;
  handleGroupUpdate?: (sock: any, update: any, extra: any) => Promise<any>;
  handleChat?: (sock: any, msg: any, text: string, senderId: string) => Promise<any>;
}

interface RuntimeBundle {
  loader: {
    loadAllFolderCommands: (force?: boolean) => {
      totalFiles: number;
      uniqueCount: number;
      commands: FolderLoadedCommand[];
      commandsMap: Map<string, FolderLoadedCommand>;
      errors: Array<{ file: string; error: string }>;
    };
    findFolderCommandFast?: (nameOrAlias: string, allowRefresh?: boolean) => FolderLoadedCommand | undefined;
    reloadSingleFolderCommandFile?: (relPath: string) => boolean;
    removeFolderCommandFile?: (relPath: string) => boolean;
  };
  config: any;
  adapter: any;
  sessionContext: any;
  sessionManager: any;
  database: any;
  groupstats: any;
  jidHelper: any;
}

let cachedRuntime: RuntimeBundle | null = null;
const spamTracker = new Map<string, { timestamps: number[]; lastText: string; repeatCount: number }>();
const stickerSpamTracker = new Map<string, number[]>();
const claimedGroupEventDeliveries = new Map<string, { sessionNumber: string; at: number }>();
const claimedGroupModerationMsgs = new Map<string, { sessionNumber: string; at: number }>();
const GROUP_METADATA_TTL_MS = 900_000; // 15 min fresh TTL (updated incrementally on participant/group events)
const GROUP_METADATA_STALE_TTL_MS = 3_600_000; // Serve stale immediately up to 60 min while refreshing in background
const GROUP_METADATA_429_COOLDOWN_MS = 20_000; // Back off 20s on 429 rate-overlimit instead of hammering WhatsApp
const MAX_GROUP_METADATA_CACHE = 300;
const groupMetadataCache = new Map<string, { data: any; expiresAt: number; staleUntil: number }>();
const groupMetadataInFlight = new Map<string, Promise<any>>();
const groupMetadataRateLimitUntil = new Map<string, number>();
const sharedProfilePicCache = new ProfilePictureCache({
  maxEntries: 300,
  positiveTtlMs: 15 * 60 * 1000,
  negativeTtlMs: 60 * 1000,
  rateLimitCooldownMs: 6 * 1000,
});

function claimCrossSessionDelivery(
  store: Map<string, { sessionNumber: string; at: number }>,
  key: string,
  sessionNumber: string,
  ttlMs = 15_000
): boolean {
  if (!key) return true;
  const now = Date.now();
  const prev = store.get(key);
  if (prev && prev.sessionNumber !== sessionNumber && now - prev.at < ttlMs) {
    return false;
  }
  if (store.size >= 500) {
    const oldest = store.keys().next().value;
    if (oldest) store.delete(oldest);
  }
  store.set(key, { sessionNumber, at: now });
  return true;
}

export function isGroupAdminProtectedCommand(nameOrAlias: string): boolean {
  const clean = String(nameOrAlias || '')
    .trim()
    .toLowerCase()
    .replace(/^[\.\!\#\/\u06d4]+/, '');
  if (!clean) return false;
  if (clean === 'gctime' || clean === 'gcmute' || clean === 'gcschedule' || clean === 'autotime') {
    return true;
  }
  const cmd = findFolderCommand(clean);
  if (!cmd) return false;
  return Boolean(cmd.adminOnly || cmd.botAdminNeeded || cmd.category === 'admin');
}

export async function isBotGroupAdmin(
  sock: any,
  groupId: string,
  ownerPhone?: string,
  preloadedParticipants?: any[]
): Promise<boolean> {
  if (!sock || !groupId || !groupId.endsWith('@g.us')) return false;
  let participants = Array.isArray(preloadedParticipants) ? preloadedParticipants : [];
  if (!participants.length && typeof sock.groupMetadata === 'function') {
    try {
      const meta = await getCachedGroupMetadata(sock, groupId);
      participants = Array.isArray(meta?.participants) ? meta.participants : [];
    } catch {}
  }
  if (!participants.length) return false;

  const botNum = normalizeNum(sock?.user?.id || (sock as any)?.authState?.creds?.me?.id || ownerPhone);
  const ownerNum = normalizeNum(ownerPhone);
  let botLidNum = normalizeNum(
    sock?.user?.lid ||
      (sock as any)?.authState?.creds?.me?.lid ||
      (sock as any)?.__discoveredSelfLid
  );
  try {
    const lidMap = sock?.signalRepository?.lidMapping;
    if (!botLidNum && botNum && lidMap && typeof lidMap.getLIDForPN === 'function') {
      botLidNum = normalizeNum(await lidMap.getLIDForPN(`${botNum}@s.whatsapp.net`));
    }
  } catch {}

  const botCandidates = new Set([botNum, ownerNum, botLidNum].filter(Boolean));
  if (botCandidates.size === 0) return false;

  for (const p of participants) {
    if (!p || (p.admin !== 'admin' && p.admin !== 'superadmin')) continue;
    const pIdNum = normalizeNum(p.id || p.jid || p.participant);
    const pPhoneNum = normalizeNum(p.phoneNumber);
    const pLidNum = normalizeNum(p.lid);
    if (
      (pIdNum && botCandidates.has(pIdNum)) ||
      (pPhoneNum && botCandidates.has(pPhoneNum)) ||
      (pLidNum && botCandidates.has(pLidNum))
    ) {
      return true;
    }
  }
  return false;
}

export function invalidateGroupMetadataCache(groupId?: string): void {
  if (!groupId) {
    groupMetadataCache.clear();
    groupMetadataRateLimitUntil.clear();
    return;
  }
  groupMetadataCache.delete(groupId);
  groupMetadataRateLimitUntil.delete(groupId);
}

export function primeGroupMetadataCache(meta: any, options?: { shortTtlMs?: number }): void {
  const groupId = String(meta?.id || '').trim();
  if (!groupId || !groupId.endsWith('@g.us') || !Array.isArray(meta?.participants)) return;
  const nowTs = Date.now();
  const freshTtlMs =
    typeof options?.shortTtlMs === 'number' && Number.isFinite(options.shortTtlMs) && options.shortTtlMs > 0
      ? Math.min(GROUP_METADATA_TTL_MS, Math.floor(options.shortTtlMs))
      : GROUP_METADATA_TTL_MS;
  if (groupMetadataCache.size >= MAX_GROUP_METADATA_CACHE && !groupMetadataCache.has(groupId)) {
    const oldest = groupMetadataCache.keys().next().value;
    if (oldest) groupMetadataCache.delete(oldest);
  }
  groupMetadataCache.set(groupId, {
    data: meta,
    expiresAt: nowTs + freshTtlMs,
    staleUntil: nowTs + GROUP_METADATA_STALE_TTL_MS,
  });
}

/**
 * Softly trims oldest group metadata entries under critical RAM pressure instead of wiping
 * the entire cache and causing an immediate groupMetadata + USync 429 storm.
 */
export function trimGroupMetadataCache(maxKeep = 80): void {
  const keep = Math.max(0, Math.floor(maxKeep));
  const nowTs = Date.now();
  for (const [gid, entry] of groupMetadataCache.entries()) {
    if (entry.staleUntil <= nowTs) {
      groupMetadataCache.delete(gid);
    }
  }
  while (groupMetadataCache.size > keep) {
    const oldest = groupMetadataCache.keys().next().value;
    if (!oldest) break;
    groupMetadataCache.delete(oldest);
  }
}

export function patchGroupMetadataCache(update: any): void {
  const groupId = String(update?.id || '').trim();
  if (!groupId) return;
  const existing = groupMetadataCache.get(groupId);
  if (!existing?.data) return;
  const patched = patchCachedGroupMetadataFields(existing.data, update);
  if (patched) {
    existing.data = patched;
    const nowTs = Date.now();
    existing.staleUntil = Math.max(existing.staleUntil, nowTs + GROUP_METADATA_STALE_TTL_MS);
  }
}

export function patchGroupMetadataParticipantsCache(
  groupId: string | undefined,
  action: string | undefined,
  participants: any[] | undefined
): void {
  const cleanId = String(groupId || '').trim();
  if (!cleanId) return;
  const existing = groupMetadataCache.get(cleanId);
  if (!existing?.data) return;
  const patched = patchCachedGroupMetadataParticipants(existing.data, action, participants);
  if (patched) {
    existing.data = patched;
    const nowTs = Date.now();
    // Extend fresh TTL slightly so Baileys sendMessage immediately reuses the patched participant list
    existing.expiresAt = Math.max(existing.expiresAt, nowTs + 120_000);
    existing.staleUntil = Math.max(existing.staleUntil, nowTs + GROUP_METADATA_STALE_TTL_MS);
  }
}

export function clearProfilePictureCache(): void {
  sharedProfilePicCache.clear();
}

export async function getCachedProfilePictureUrl(
  sock: any,
  jid: string,
  type: 'image' | 'preview' = 'image',
  timeoutMs?: number
): Promise<string | undefined> {
  if (!jid || !sock) return undefined;
  const rawFn =
    typeof sock.__rawProfilePictureUrl === 'function'
      ? sock.__rawProfilePictureUrl
      : typeof sock.profilePictureUrl === 'function'
        ? sock.profilePictureUrl.bind(sock)
        : null;
  if (!rawFn) return undefined;
  const viewerKey = normalizeNum(sock?.user?.id || sock?.__sessionPhoneOverride) || 'default';
  const cacheKey = `${viewerKey}|${jid}|${type}`;
  return sharedProfilePicCache.getOrFetch(cacheKey, () => rawFn(jid, type, timeoutMs));
}

async function fetchAndCacheGroupMetadata(sock: any, groupId: string): Promise<any> {
  const existing = groupMetadataInFlight.get(groupId);
  if (existing) return existing;

  const rawGroupMetaFn =
    typeof sock?.__rawGroupMetadata === 'function'
      ? sock.__rawGroupMetadata
      : typeof sock?.groupMetadata === 'function'
        ? sock.groupMetadata.bind(sock)
        : null;
  if (!rawGroupMetaFn) return null;

  const task = (async () => {
    try {
      const rateGate = getOrCreateSocketRateLimitGate(sock);
      const fresh = await rateGate.runWithRetry(
        () =>
          withTimeout(
            Promise.resolve(rawGroupMetaFn(groupId)),
            8000,
            'Group metadata lookup timed out'
          ),
        { maxRetries: 2, sock }
      );
      if (fresh && typeof fresh === 'object') {
        const lidMap = sock?.signalRepository?.lidMapping;
        if (Array.isArray(fresh.participants) && lidMap && typeof lidMap.getPNForLID === 'function') {
          await Promise.all(
            fresh.participants.map(async (p: any) => {
              if (p && !p.phoneNumber && typeof p.id === 'string' && p.id.endsWith('@lid')) {
                try {
                  const pn = await lidMap.getPNForLID(p.id);
                  if (pn) {
                    const pnNum = normalizeNum(pn);
                    if (pnNum) p.phoneNumber = `${pnNum}@s.whatsapp.net`;
                  }
                } catch {}
              }
            })
          );
        }
        if (Array.isArray(fresh.participants) && lidMap && typeof lidMap.storeLIDPNMappings === 'function') {
          const pairs = collectGroupParticipantLidPnPairs(fresh.participants);
          if (pairs.length > 0) {
            try {
              await lidMap.storeLIDPNMappings(pairs);
            } catch {}
          }
        }
        const nowTs = Date.now();
        groupMetadataRateLimitUntil.delete(groupId);
        if (groupMetadataCache.size >= MAX_GROUP_METADATA_CACHE && !groupMetadataCache.has(groupId)) {
          const oldest = groupMetadataCache.keys().next().value;
          if (oldest) groupMetadataCache.delete(oldest);
        }
        groupMetadataCache.set(groupId, {
          data: fresh,
          expiresAt: nowTs + GROUP_METADATA_TTL_MS,
          staleUntil: nowTs + GROUP_METADATA_STALE_TTL_MS,
        });
      }
      return fresh;
    } catch (err) {
      if (isRateOverlimitError(err)) {
        const nowTs = Date.now();
        groupMetadataRateLimitUntil.set(groupId, nowTs + GROUP_METADATA_429_COOLDOWN_MS);
        const staleFallback = groupMetadataCache.get(groupId)?.data;
        if (staleFallback) {
          return staleFallback;
        }
      }
      throw err;
    }
  })().finally(() => {
    if (groupMetadataInFlight.get(groupId) === task) {
      groupMetadataInFlight.delete(groupId);
    }
  });

  groupMetadataInFlight.set(groupId, task);
  return task;
}

export async function getCachedGroupMetadata(sock: any, groupId: string): Promise<any> {
  if (!groupId || !sock || (typeof sock.groupMetadata !== 'function' && typeof sock.__rawGroupMetadata !== 'function')) {
    return null;
  }
  const now = Date.now();
  const cached = groupMetadataCache.get(groupId);
  if (cached && cached.expiresAt > now) {
    return cached.data;
  }
  const cooldownUntil = groupMetadataRateLimitUntil.get(groupId);
  if (cooldownUntil && cooldownUntil > now) {
    // During active 429 cooldown, serve stale cached metadata immediately rather than hammering WhatsApp
    if (cached?.data) return cached.data;
  }
  // Stale-while-revalidate: return cached metadata immediately (0ms!) and refresh in background
  if (cached && cached.staleUntil > now) {
    if (!cooldownUntil || cooldownUntil <= now) {
      void fetchAndCacheGroupMetadata(sock, groupId).catch(() => {});
    }
    return cached.data;
  }
  return fetchAndCacheGroupMetadata(sock, groupId);
}

export async function refreshGroupMetadataCache(sock: any, groupId: string): Promise<any> {
  if (!groupId || !sock || (typeof sock.groupMetadata !== 'function' && typeof sock.__rawGroupMetadata !== 'function')) {
    return null;
  }
  return fetchAndCacheGroupMetadata(sock, groupId);
}

const DEFAULT_BAD_WORDS = [
  'fuck', 'bitch', 'asshole', 'bastard', 'motherfucker', 'madarchod',
  'bhenchod', 'chutiya', 'gandu', 'randi', 'harami', 'kamina', 'bsdk',
];

let onGroupStoreMutatedListener: (() => void) | null = null;

export function setOnGroupStoreMutatedListener(listener: (() => void) | null): void {
  onGroupStoreMutatedListener = listener;
}

export function triggerSettingsVaultSync(): void {
  try {
    onGroupStoreMutatedListener?.();
  } catch {}
}

export function reloadRuntimeDatabaseFromBridge(): void {
  try {
    if (!cachedRuntime) return;
    if (typeof cachedRuntime.database?.reloadFromExternalBridge === 'function') {
      cachedRuntime.database.reloadFromExternalBridge();
    }
  } catch {}
}

function getRuntime(): RuntimeBundle {
  if (cachedRuntime) return cachedRuntime;
  const runtimeRoot = path.resolve(process.cwd(), 'src', 'bot-runtime');
  const baileysBridge = require(path.join(runtimeRoot, 'lib', 'baileysBridge.cjs'));
  baileysBridge.setBaileys(baileysModule);
  try {
    const soundStickerProto = require(path.join(runtimeRoot, 'lib', 'soundStickerProto.cjs'));
    if (typeof soundStickerProto?.installSoundStickerProtoPatch === 'function') {
      soundStickerProto.installSoundStickerProtoPatch((baileysModule as any).proto);
    }
  } catch {}
  const messageCacheBridge = require(path.join(runtimeRoot, 'lib', 'messageCacheBridge.cjs'));
  messageCacheBridge.setMessageCacheApi({
    getCachedMessage,
    enrichQuotedMessageFromCache,
    getCachedViewOnceBuffer,
    cacheViewOnceBuffer,
    getLatestViewOnceForChat,
    isKnownViewOnceId,
    markKnownViewOnceMessage,
  });
  const config = require(path.join(runtimeRoot, 'config.cjs'));
  const loader = require(path.join(runtimeRoot, 'loadFolderCommands.cjs'));
  const adapter = require(path.join(runtimeRoot, 'utils', 'adapter.cjs'));
  const sessionContext = require(path.join(runtimeRoot, 'lib', 'sessionContext.cjs'));
  const sessionManager = require(path.join(runtimeRoot, 'lib', 'sessionManager.cjs'));
  const database = require(path.join(runtimeRoot, 'database.cjs'));
  const groupstats = require(path.join(runtimeRoot, 'utils', 'groupstats.cjs'));
  const jidHelper = require(path.join(runtimeRoot, 'utils', 'jidHelper.cjs'));

  if (typeof config.setDbSettingsGetter === 'function') {
    config.setDbSettingsGetter(() => {
      try {
        return botDb.getSettings();
      } catch {
        return {};
      }
    });
  }

  if (typeof database.setExternalBridge === 'function') {
    database.setExternalBridge({
      load: () => {
        try {
          return botDb.getSettings()?.group_moderation_store_json || '';
        } catch {
          return '';
        }
      },
      save: (serialized: string, meta?: { fromMutation?: boolean }) => {
        try {
          botDb.updateSetting('group_moderation_store_json', serialized);
          if (meta?.fromMutation && onGroupStoreMutatedListener) {
            onGroupStoreMutatedListener();
          }
        } catch {}
      },
    });
  }

  cachedRuntime = {
    loader,
    config,
    adapter,
    sessionContext,
    sessionManager,
    database,
    groupstats,
    jidHelper,
  };
  return cachedRuntime;
}

export function setRuntimeSessionBridge(bridge: {
  getLocalLiveSessions?: () => Array<{ number: string; dbDir?: string; sock: any; getSock: () => any; parent?: string | null }>;
  getLiveSessions: () => Array<{ number: string; dbDir?: string; sock: any; getSock: () => any; parent?: string | null }>;
  listSessions: () => Array<{ number: string; status: string; parent?: string | null }>;
  createSession: (phone: string, opts?: any) => Promise<{ code: string }>;
  removeSession: (phone: string) => Promise<boolean>;
}): void {
  try {
    const rt = getRuntime();
    rt.sessionManager.setLiveBridge(bridge);
  } catch {}
}

export function getLocalRuntimeLiveSessions(): Array<{ number: string; sock: any; getSock?: () => any }> {
  try {
    const rt = getRuntime();
    if (typeof rt?.sessionManager?.localLiveSessions === 'function') {
      return rt.sessionManager.localLiveSessions() || [];
    }
    if (typeof rt?.sessionManager?.liveSessions === 'function') {
      const sym = Symbol.for('alix.unifiedRemoteSocketProxy');
      return (rt.sessionManager.liveSessions() || []).filter((s: any) => {
        const sk = typeof s?.getSock === 'function' ? s.getSock() : s?.sock;
        return !(sk && sk[sym] === true);
      });
    }
  } catch {}
  return [];
}

export function getRuntimeLiveSessions(): Array<{ number: string; sock: any; getSock?: () => any }> {
  try {
    const rt = getRuntime();
    if (typeof rt?.sessionManager?.liveSessions === 'function') {
      return rt.sessionManager.liveSessions() || [];
    }
    if (typeof rt?.sessionManager?.getLiveSessions === 'function') {
      return rt.sessionManager.getLiveSessions() || [];
    }
  } catch {}
  return [];
}

export type ClusterSessionRefresher = (opts?: {
  sock?: any;
  ownerPhone?: string;
}) => Promise<UnifiedMainServerSessionsResult | null>;

let clusterSessionRefresher: ClusterSessionRefresher | null = null;

export function setClusterSessionRefresher(fn: ClusterSessionRefresher | null): void {
  clusterSessionRefresher = typeof fn === 'function' ? fn : null;
}

export function getClusterSessionRefresher(): ClusterSessionRefresher | null {
  return clusterSessionRefresher;
}

export function getLoadedFolderStats() {
  return getRuntime().loader.loadAllFolderCommands();
}

let lastFolderReloadAt = 0;

export function findFolderCommand(
  nameOrAlias: string,
  allowRefresh = false
): FolderLoadedCommand | undefined {
  const clean = String(nameOrAlias || '')
    .trim()
    .toLowerCase()
    .replace(/^[\.\!\#\/\u06d4]+/, '');
  if (!clean) return undefined;
  const loader = getRuntime().loader;
  if (typeof loader.findFolderCommandFast === 'function') {
    return loader.findFolderCommandFast(clean, allowRefresh);
  }
  let found = loader.loadAllFolderCommands().commandsMap.get(clean);
  if (!found && allowRefresh && Date.now() - lastFolderReloadAt > 30_000) {
    lastFolderReloadAt = Date.now();
    found = loader.loadAllFolderCommands(true).commandsMap.get(clean);
  }
  return found;
}

export function reloadFolderCommandFile(relPath: string): boolean {
  try {
    const loader = getRuntime().loader;
    if (typeof loader.reloadSingleFolderCommandFile === 'function') {
      return Boolean(loader.reloadSingleFolderCommandFile(relPath));
    }
  } catch {}
  return false;
}

export function removeFolderCommandFile(relPath: string): boolean {
  try {
    const loader = getRuntime().loader;
    if (typeof loader.removeFolderCommandFile === 'function') {
      return Boolean(loader.removeFolderCommandFile(relPath));
    }
  } catch {}
  return false;
}

function normalizeNum(jidOrPhone: string | undefined | null): string {
  return String(jidOrPhone || '')
    .split('@')[0]
    .split(':')[0]
    .replace(/\D/g, '');
}

function normalizePnJid(jid: string | undefined | null): string {
  const s = String(jid || '').trim();
  if (!s) return '';
  if (s.endsWith('@s.whatsapp.net')) {
    const num = normalizeNum(s);
    return num ? `${num}@s.whatsapp.net` : s;
  }
  return s;
}

/**
 * Unwraps ephemeralMessage / documentWithCaptionMessage / editedMessage wrappers
 * while strictly preserving viewOnceMessage / viewOnceMessageV2 / viewOnceMessageV2Extension
 * so .vv, .vv2, .viewonce, .take, .getpp, .kick, .promote, etc. work inside disappearing chats.
 */
function unwrapContainerPreserveViewOnce(raw: any): any {
  let m = raw;
  for (let i = 0; i < 8 && m && typeof m === 'object'; i++) {
    if (m.ephemeralMessage?.message) m = m.ephemeralMessage.message;
    else if (m.deviceSentMessage?.message) m = m.deviceSentMessage.message;
    else if (m.futureProofMessage?.message) m = m.futureProofMessage.message;
    else if (m.documentWithCaptionMessage?.message) m = m.documentWithCaptionMessage.message;
    else if (m.editedMessage?.message) m = m.editedMessage.message;
    else if (m.protocolMessage?.editedMessage) m = m.protocolMessage.editedMessage;
    else if (m.associatedChildMessage?.message) m = m.associatedChildMessage.message;
    else if (m.botInvokeMessage?.message) m = m.botInvokeMessage.message;
    else break;
  }
  return m;
}

export interface StickerDetectionResult {
  isSticker: boolean;
  kind: 'sticker' | 'lottie_sticker' | 'sticker_pack' | 'audio_sticker' | 'webp_document' | null;
  reason: string;
}

const STICKER_CONTAINER_KEYS = [
  'ephemeralMessage',
  'viewOnceMessage',
  'viewOnceMessageV2',
  'viewOnceMessageV2Extension',
  'deviceSentMessage',
  'futureProofMessage',
  'documentWithCaptionMessage',
  'editedMessage',
  'associatedChildMessage',
  'botInvokeMessage',
  'botForwardedMessage',
  'groupMentionedMessage',
  'lottieStickerMessage',
  'groupStatusMessage',
  'groupStatusMessageV2',
] as const;

export function detectStickerOrAudioSticker(rawMessage: any): StickerDetectionResult {
  if (!rawMessage || typeof rawMessage !== 'object') {
    return { isSticker: false, kind: null, reason: '' };
  }

  const queue: any[] = [rawMessage];
  const visited = new Set<any>();

  while (queue.length > 0 && visited.size < 16) {
    const node = queue.shift();
    if (!node || typeof node !== 'object' || visited.has(node)) continue;
    visited.add(node);

    if (node.audioStickerMessage && typeof node.audioStickerMessage === 'object') {
      return { isSticker: true, kind: 'audio_sticker', reason: 'Audio stickers are not allowed' };
    }
    if (node.stickerMessage && typeof node.stickerMessage === 'object') {
      if ((node.stickerMessage as any).audioMessage) {
        return { isSticker: true, kind: 'audio_sticker', reason: 'Audio stickers are not allowed' };
      }
      return { isSticker: true, kind: 'sticker', reason: 'Stickers are not allowed' };
    }
    if (node.lottieStickerMessage && typeof node.lottieStickerMessage === 'object') {
      return { isSticker: true, kind: 'lottie_sticker', reason: 'Stickers are not allowed' };
    }
    if (node.stickerPackMessage && typeof node.stickerPackMessage === 'object') {
      return { isSticker: true, kind: 'sticker_pack', reason: 'Sticker packs are not allowed' };
    }

    const doc = node.documentMessage;
    if (doc && typeof doc === 'object') {
      const mime = String(doc.mimetype || '').toLowerCase();
      const fname = String(doc.fileName || doc.title || '').toLowerCase();
      if (mime.includes('webp') || fname.endsWith('.webp')) {
        return { isSticker: true, kind: 'webp_document', reason: 'Stickers are not allowed' };
      }
    }

    const vid = node.videoMessage || node.ptvMessage;
    if (vid && typeof vid === 'object') {
      const vMime = String(vid.mimetype || '').toLowerCase();
      const vLabel = String(vid.accessibilityLabel || '').toLowerCase();
      if (vMime.includes('webp') || vMime.includes('sticker') || vLabel.includes('sticker')) {
        return { isSticker: true, kind: 'sticker', reason: 'Stickers are not allowed' };
      }
    }

    const aud = node.audioMessage;
    if (aud && typeof aud === 'object') {
      const aMime = String(aud.mimetype || '').toLowerCase();
      const aLabel = String(aud.accessibilityLabel || '').toLowerCase();
      const ctx = aud.contextInfo || {};
      const ad = ctx.externalAdReply;
      const hasExternalCard = Boolean(
        ad &&
          typeof ad === 'object' &&
          (ad.thumbnail ||
            ad.jpegThumbnail ||
            ad.thumbnailUrl ||
            ad.mediaType === 1 ||
            ad.mediaType === 2 ||
            ad.renderLargerThumbnail ||
            /sticker|audio\s*sticker|voice\s*sticker/i.test(
              `${ad.title || ''} ${ad.body || ''} ${ad.sourceType || ''}`
            ))
      );
      const hasQuotedStickerWithoutStanza = Boolean(
        !ctx.stanzaId &&
          ctx.quotedMessage &&
          typeof ctx.quotedMessage === 'object' &&
          (ctx.quotedMessage.stickerMessage || ctx.quotedMessage.lottieStickerMessage)
      );
      const hasStickerMarkers = Boolean(
        hasExternalCard ||
          ctx.quotedAd ||
          ctx.isAvatarSticker ||
          (aud as any).isSticker ||
          (aud as any).stickerSentTs ||
          aMime.includes('webp') ||
          aMime.includes('sticker') ||
          aLabel.includes('sticker') ||
          hasQuotedStickerWithoutStanza
      );
      if (hasStickerMarkers) {
        return { isSticker: true, kind: 'audio_sticker', reason: 'Audio stickers are not allowed' };
      }
    }

    if (node.protocolMessage?.editedMessage && typeof node.protocolMessage.editedMessage === 'object') {
      queue.push(node.protocolMessage.editedMessage);
    }
    for (const key of STICKER_CONTAINER_KEYS) {
      if (node[key]?.message && typeof node[key].message === 'object') {
        queue.push(node[key].message);
      }
    }
  }

  return { isSticker: false, kind: null, reason: '' };
}

function normalizeMessageForPlugin(msg: any): any {
  if (!msg || typeof msg !== 'object') return msg;
  const unwrapped = unwrapContainerPreserveViewOnce(msg.message);
  if (!unwrapped || typeof unwrapped !== 'object') return msg;

  const clonedMsgObj: Record<string, any> = { ...unwrapped };
  const ctxKeys = [
    'extendedTextMessage',
    'imageMessage',
    'videoMessage',
    'ptvMessage',
    'audioMessage',
    'documentMessage',
    'stickerMessage',
    'buttonsResponseMessage',
    'listResponseMessage',
    'interactiveResponseMessage',
    'templateButtonReplyMessage',
  ];

  for (const k of ctxKeys) {
    const node = clonedMsgObj[k];
    if (node?.contextInfo && (node.contextInfo.quotedMessage || node.contextInfo.stanzaId)) {
      const qUnwrapped = node.contextInfo.quotedMessage
        ? unwrapContainerPreserveViewOnce(node.contextInfo.quotedMessage)
        : node.contextInfo.quotedMessage;
      const qEnriched = enrichQuotedMessageFromCache(
        qUnwrapped,
        node.contextInfo.stanzaId,
        msg?.key?.remoteJid,
        msg?.key?.remoteJidAlt
      );
      if (qEnriched && qEnriched !== node.contextInfo.quotedMessage) {
        clonedMsgObj[k] = {
          ...node,
          contextInfo: {
            ...node.contextInfo,
            quotedMessage: qEnriched,
          },
        };
      }
    }
  }

  return {
    ...msg,
    key: msg.key ? { ...msg.key } : undefined,
    message: clonedMsgObj,
  };
}

async function resolvePnJid(
  sock: any,
  jid: string | undefined | null,
  participants: any[] = [],
  msgKey?: any
): Promise<string> {
  const raw = String(jid || '').trim();
  if (!raw) return '';
  if (raw.endsWith('@s.whatsapp.net')) return normalizePnJid(raw);

  if (msgKey?.remoteJid === raw && msgKey?.remoteJidAlt && String(msgKey.remoteJidAlt).endsWith('@s.whatsapp.net')) {
    return normalizePnJid(msgKey.remoteJidAlt);
  }
  if (msgKey?.participant === raw && msgKey?.participantAlt && String(msgKey.participantAlt).endsWith('@s.whatsapp.net')) {
    return normalizePnJid(msgKey.participantAlt);
  }

  const rawNum = normalizeNum(raw);
  for (const p of participants || []) {
    if (
      p.id === raw ||
      p.lid === raw ||
      (rawNum && (normalizeNum(p.lid) === rawNum || normalizeNum(p.id) === rawNum))
    ) {
      if (p.phoneNumber) {
        const pNum = normalizeNum(p.phoneNumber);
        if (pNum) return `${pNum}@s.whatsapp.net`;
      }
      if (p.id && String(p.id).endsWith('@s.whatsapp.net')) {
        return normalizePnJid(p.id);
      }
    }
  }

  try {
    if (raw.endsWith('@lid') && sock?.signalRepository?.lidMapping?.getPNForLID) {
      const pn = await sock.signalRepository.lidMapping.getPNForLID(raw);
      if (pn) {
        const pnNum = normalizeNum(pn);
        if (pnNum) return `${pnNum}@s.whatsapp.net`;
      }
    }
  } catch {}

  return raw;
}

export function recordGroupActivity(chatId: string, senderJid: string): void {
  try {
    if (chatId && chatId.endsWith('@g.us') && senderJid) {
      getRuntime().groupstats.recordMessage(chatId, senderJid);
    }
  } catch {}
}

function wrapSocketForTracking(
  sock: any,
  onMessageSent?: (sentId: string, text: string) => void,
  participants: any[] = [],
  msgKey?: any,
  allowChannelForward: boolean = true,
  preserveChannelData: boolean = false,
  ownerPhone?: string
) {
  if (!sock) return sock;
  return new Proxy(sock, {
    get(target, prop, receiver) {
      if (prop === 'groupMetadata' && typeof target.groupMetadata === 'function') {
        return async (jid: string) => getCachedGroupMetadata(target, jid);
      }
      if (prop === 'groupParticipantsUpdate' && typeof target.groupParticipantsUpdate === 'function') {
        return async (jid: string, list: string[], action: string) => {
          let effectiveList = Array.isArray(list) ? list : [];
          if (action !== 'add' && effectiveList.length > 0) {
            try {
              const cachedMeta = groupMetadataCache.get(jid)?.data;
              const activeParticipants =
                (Array.isArray(participants) && participants.length > 0 ? participants : null) ||
                (Array.isArray(cachedMeta?.participants) ? cachedMeta.participants : null) ||
                (await getCachedGroupMetadata(target, jid).then((m) => m?.participants).catch(() => null)) ||
                [];
              if (Array.isArray(activeParticipants) && activeParticipants.length > 0) {
                effectiveList = effectiveList.map((itemJid) => {
                  const itemNum = normalizeNum(itemJid);
                  const found = activeParticipants.find((p: any) => {
                    const pIdNum = normalizeNum(p.id);
                    const pPhoneNum = normalizeNum(p.phoneNumber);
                    const pLidNum = normalizeNum(p.lid);
                    return (
                      p.id === itemJid ||
                      p.lid === itemJid ||
                      (itemNum && (pIdNum === itemNum || pPhoneNum === itemNum || pLidNum === itemNum))
                    );
                  });
                  return found?.id || itemJid;
                });
              }
            } catch {}
          }
          invalidateGroupMetadataCache(jid);
          return await target.groupParticipantsUpdate(jid, effectiveList, action);
        };
      }
      if (prop === 'sendMessage') {
        return async (jid: string, content: any, sendOpts?: any) => {
          let finalContent = content;
          try {
            const liveSettings = typeof botDb !== 'undefined' ? botDb.getSettings() : {};
            const resolvedSessionPhone =
              ownerPhone || target?.__sessionPhoneOverride || target?.user?.id || sock?.__sessionPhoneOverride || sock?.user?.id;
            const tBrand = tenantPlatform.resolveTenantBrandByPhone(resolvedSessionPhone);
            const sessionPrefs =
              typeof botDb !== 'undefined' && resolvedSessionPhone
                ? botDb.getSessionFeaturePrefs(String(resolvedSessionPhone).split('@')[0].split(':')[0].replace(/\D/g, ''))
                : undefined;
            const brand = tBrand
              ? buildTenantBrandConfig(liveSettings, tBrand, sessionPrefs)
              : buildBrandConfig(liveSettings);
            finalContent = sanitizeOutgoingPayload(content, brand, { allowChannelForward, preserveChannelData });
          } catch {}
          let effectiveSendOpts = sendOpts;
          if (
            effectiveSendOpts?.quoted &&
            (finalContent?.video || finalContent?.image) &&
            finalContent?.contextInfo?.forwardedNewsletterMessageInfo?.newsletterJid
          ) {
            const { quoted: _omitQuoted, ...restOpts } = effectiveSendOpts;
            effectiveSendOpts = Object.keys(restOpts).length > 0 ? restOpts : undefined;
          }
          const isDecorativeReact = Boolean(
            finalContent &&
              typeof finalContent === 'object' &&
              finalContent.react &&
              !finalContent.text &&
              !finalContent.image &&
              !finalContent.video &&
              !finalContent.audio &&
              !finalContent.document &&
              !finalContent.sticker
          );
          let sent: any;
          if ((target as any).__rateLimitGuarded) {
            sent = await target.sendMessage(jid, finalContent, effectiveSendOpts);
          } else {
            const rateGate = getOrCreateSocketRateLimitGate(target);
            if (isDecorativeReact) {
              if (rateGate.isCoolingDown(target)) return undefined;
              try {
                sent = await target.sendMessage(jid, finalContent, effectiveSendOpts);
              } catch (reactErr) {
                if (isRateOverlimitError(reactErr)) {
                  rateGate.noteRateOverlimit(target);
                  return undefined;
                }
                throw reactErr;
              }
            } else {
              sent = await rateGate.runWithRetry(
                () => target.sendMessage(jid, finalContent, effectiveSendOpts),
                { maxRetries: 3, sock: target }
              );
            }
          }
          if (sent?.key?.id && onMessageSent) {
            const textPreview =
              typeof finalContent?.text === 'string'
                ? finalContent.text
                : typeof finalContent?.caption === 'string'
                ? finalContent.caption
                : '[Media Response]';
            onMessageSent(sent.key.id, textPreview);
          }
          return sent;
        };
      }
      if (prop === 'relayMessage') {
        return async (jid: string, message: any, sendOpts?: any) => {
          let finalMessage = message;
          try {
            const liveSettings = typeof botDb !== 'undefined' ? botDb.getSettings() : {};
            const resolvedSessionPhone =
              ownerPhone || target?.__sessionPhoneOverride || target?.user?.id || sock?.__sessionPhoneOverride || sock?.user?.id;
            const tBrand = tenantPlatform.resolveTenantBrandByPhone(resolvedSessionPhone);
            const sessionPrefs =
              typeof botDb !== 'undefined' && resolvedSessionPhone
                ? botDb.getSessionFeaturePrefs(String(resolvedSessionPhone).split('@')[0].split(':')[0].replace(/\D/g, ''))
                : undefined;
            const brand = tBrand
              ? buildTenantBrandConfig(liveSettings, tBrand, sessionPrefs)
              : buildBrandConfig(liveSettings);
            finalMessage = sanitizeOutgoingMessageProto(message, brand, { allowChannelForward, preserveChannelData });
          } catch {}
          const relayedId = (target as any).__rateLimitGuarded
            ? await target.relayMessage(jid, finalMessage, sendOpts)
            : await getOrCreateSocketRateLimitGate(target).runWithRetry(
                () => target.relayMessage(jid, finalMessage, sendOpts),
                { maxRetries: 3, sock: target }
              );
          const effectiveId = sendOpts?.messageId || (typeof relayedId === 'string' ? relayedId : null);
          if (effectiveId && onMessageSent) {
            onMessageSent(effectiveId, '[Interactive Response]');
          }
          return relayedId;
        };
      }
      if (prop === 'profilePictureUrl' && typeof target.profilePictureUrl === 'function') {
        return async (jid: string, type: any = 'image') => {
          const fetchPic = (candidateJid: string) =>
            (target as any).__rateLimitGuarded
              ? target.profilePictureUrl(candidateJid, type)
              : retryOnRateOverlimit(() => target.profilePictureUrl(candidateJid, type), {
                  maxRetries: 2,
                  baseDelayMs: 900,
                  maxDelayMs: 3200,
                });
          try {
            const url = await fetchPic(jid);
            if (url) return url;
          } catch (primaryErr) {
            if (isRateOverlimitError(primaryErr)) {
              throw primaryErr;
            }
            const resolved = await resolvePnJid(target, jid, participants, msgKey);
            if (resolved && resolved !== jid) {
              return await fetchPic(resolved);
            }
            throw primaryErr;
          }
          const resolved = await resolvePnJid(target, jid, participants, msgKey);
          if (resolved && resolved !== jid) {
            return await fetchPic(resolved);
          }
          return undefined;
        };
      }
      const val = Reflect.get(target, prop, receiver);
      return typeof val === 'function' ? val.bind(target) : val;
    },
  });
}

export interface ExecuteFolderCommandOptions {
  sock: any;
  msg: any;
  args: string[];
  commandName: string;
  rawText: string;
  remoteJid: string;
  senderJid: string;
  senderName: string;
  ownerPhone?: string;
  prefix: string;
  botName: string;
  ownerName: string;
  uptimeSec: number;
  onMessageSent?: (sentId: string, text: string) => void;
}

export async function executeFolderCommand(
  cmd: FolderLoadedCommand,
  options: ExecuteFolderCommandOptions
): Promise<string | null> {
  const rt = getRuntime();
  const {
    sock,
    msg: rawMsg,
    args,
    commandName,
    rawText,
    remoteJid,
    senderJid: rawSenderJid,
    senderName,
    ownerPhone,
    prefix,
    botName,
    ownerName,
    uptimeSec,
    onMessageSent,
  } = options;

  const msg = normalizeMessageForPlugin(rawMsg);
  const isGroup = Boolean(remoteJid && remoteJid.endsWith('@g.us'));
  const botNum = normalizeNum(sock?.user?.id || (sock as any)?.authState?.creds?.me?.id || ownerPhone);

  let groupMetadata: any = null;
  let participants: any[] = [];

  if (isGroup && sock?.groupMetadata) {
    try {
      groupMetadata = await getCachedGroupMetadata(sock, remoteJid);
      participants = Array.isArray(groupMetadata?.participants) ? groupMetadata.participants : [];
    } catch {}
  }

  // Resolve effective sender JID carefully:
  // - For .vv2 / .viewonce2 when bot owner runs it (`fromMe`), route to owner's private self-chat PN JID!
  // - In private DMs for other commands (e.g. .getpp), target the chat partner's PN JID ("jiski chat me likha").
  // - In groups, resolve member @lid -> PN @s.whatsapp.net when available.
  const isPrivateRevealCmd = cmd.name === 'vv2' || cmd.name === 'viewonce2';
  let effectiveSenderJid = rawSenderJid;

  if (isPrivateRevealCmd && msg?.key?.fromMe && botNum) {
    effectiveSenderJid = `${botNum}@s.whatsapp.net`;
  } else if (!isGroup) {
    const partnerRaw = msg?.key?.remoteJidAlt || remoteJid || rawSenderJid;
    effectiveSenderJid = await resolvePnJid(sock, partnerRaw, [], msg?.key);
  } else {
    let candidateRaw = msg?.key?.participantAlt || msg?.key?.participant || rawSenderJid;
    if (
      msg?.key?.fromMe &&
      (!candidateRaw || String(candidateRaw).endsWith('@g.us')) &&
      botNum
    ) {
      candidateRaw = `${botNum}@s.whatsapp.net`;
    }
    effectiveSenderJid = await resolvePnJid(sock, candidateRaw, participants, msg?.key);
  }

  const senderNum = normalizeNum(effectiveSenderJid);
  const rawSenderNum = normalizeNum(rawSenderJid);
  const participantNum = normalizeNum(msg?.key?.participant);
  const participantAltNum = normalizeNum(msg?.key?.participantAlt);

  if (
    isGroup &&
    msg?.key?.fromMe &&
    typeof msg?.key?.participant === 'string' &&
    msg.key.participant.endsWith('@lid') &&
    sock &&
    typeof sock === 'object'
  ) {
    (sock as any).__discoveredSelfLid = msg.key.participant;
  }

  let senderAltLidNum = '';
  let botLidNum = normalizeNum(
    sock?.user?.lid ||
      (sock as any)?.authState?.creds?.me?.lid ||
      (sock as any)?.__discoveredSelfLid
  );
  try {
    const lidMap = sock?.signalRepository?.lidMapping;
    if (lidMap) {
      if (effectiveSenderJid?.endsWith('@s.whatsapp.net') && typeof lidMap.getLIDForPN === 'function') {
        senderAltLidNum = normalizeNum(await lidMap.getLIDForPN(effectiveSenderJid));
      }
      if (!botLidNum && botNum && typeof lidMap.getLIDForPN === 'function') {
        const mappedBotLid = await lidMap.getLIDForPN(`${botNum}@s.whatsapp.net`);
        if (mappedBotLid) {
          botLidNum = normalizeNum(mappedBotLid);
          if (sock && typeof sock === 'object') (sock as any).__discoveredSelfLid = mappedBotLid;
        }
      }
    }
  } catch {}

  const rawOwnerNums = rt.config.ownerNumber;
  const configuredOwners = (Array.isArray(rawOwnerNums)
    ? rawOwnerNums
    : rawOwnerNums ? [rawOwnerNums] : []
  ).map(normalizeNum).filter(Boolean);
  const rawSudo = typeof rt.database?.getSudoUsers === 'function' ? rt.database.getSudoUsers() : [];
  const sudoNums = [
    ...(Array.isArray(rt.config.sudoNumbers) ? rt.config.sudoNumbers : []).map(normalizeNum),
    ...(Array.isArray(rawSudo) ? rawSudo : []).map(normalizeNum),
  ].filter(Boolean);

  const isGlobalOwner = Boolean(senderNum && configuredOwners.includes(senderNum));
  const isSelfSessionMessage = Boolean(
    msg?.key?.fromMe ||
      (botNum && senderNum && botNum === senderNum) ||
      (botLidNum && ((rawSenderNum && rawSenderNum === botLidNum) || (participantNum && participantNum === botLidNum)))
  );
  const isOwner = Boolean(isSelfSessionMessage || isGlobalOwner);
  const isSudo = Boolean(isOwner || (senderNum && sudoNums.includes(senderNum)));

  let isAdmin = false;
  let isBotAdmin = false;

  if (isGroup && participants.length > 0) {
    const senderCandidates = new Set(
      [senderNum, rawSenderNum, participantNum, participantAltNum, senderAltLidNum].filter(Boolean)
    );
    const botCandidates = new Set(
      [
        botNum,
        normalizeNum(ownerPhone),
        botLidNum,
        ...(isSelfSessionMessage ? [participantNum, participantAltNum, rawSenderNum, senderAltLidNum] : []),
      ].filter(Boolean)
    );

    for (const p of participants) {
      const pAdm = p.admin === 'admin' || p.admin === 'superadmin';
      if (!pAdm) continue;
      const pIdNum = normalizeNum(p.id || p.jid || p.participant);
      const pPhoneNum = normalizeNum(p.phoneNumber);
      const pLidNum = normalizeNum(p.lid);

      if (
        p.id === effectiveSenderJid ||
        p.id === rawSenderJid ||
        (pIdNum && senderCandidates.has(pIdNum)) ||
        (pPhoneNum && senderCandidates.has(pPhoneNum)) ||
        (pLidNum && senderCandidates.has(pLidNum))
      ) {
        isAdmin = true;
      }

      if (
        (pIdNum && botCandidates.has(pIdNum)) ||
        (pPhoneNum && botCandidates.has(pPhoneNum)) ||
        (pLidNum && botCandidates.has(pLidNum))
      ) {
        isBotAdmin = true;
      }
    }

    if (isSelfSessionMessage && isBotAdmin) {
      isAdmin = true;
    }
  }

  const effectiveCmdName = commandName || cmd.name;
  const resolvedPhoneForBrand =
    ownerPhone || (sock as any)?.__sessionPhoneOverride || sock?.user?.id || botNum;
  const activeTenantBrand = tenantPlatform.resolveTenantBrandByPhone(resolvedPhoneForBrand);
  const allowChannelForward = shouldForwardCommandReply(
    effectiveCmdName,
    cmd.category,
    Boolean(activeTenantBrand)
  );
  const preserveChannelData = shouldPreserveChannelData(effectiveCmdName) || shouldPreserveChannelData(cmd.name);
  const proxiedSock = wrapSocketForTracking(
    sock,
    onMessageSent,
    participants,
    msg?.key,
    allowChannelForward,
    preserveChannelData,
    ownerPhone || botNum
  );

  let capturedText: string | null = null;

  const reply = async (textOrPayload: any, replyOpts?: any) => {
    const payload =
      typeof textOrPayload === 'string'
        ? { text: textOrPayload }
        : textOrPayload && typeof textOrPayload === 'object'
        ? textOrPayload
        : { text: String(textOrPayload ?? '') };
    if (!proxiedSock?.sendMessage) {
      capturedText = payload.text || payload.caption || '';
      return { key: { id: `mock_${Date.now()}` } };
    }
    try {
      const sent = await proxiedSock.sendMessage(remoteJid, payload, { quoted: msg, ...(replyOpts || {}) });
      return sent;
    } catch (quoteErr) {
      if (replyOpts?.quoted !== null) {
        try {
          return await proxiedSock.sendMessage(remoteJid, payload);
        } catch {
          throw quoteErr;
        }
      }
      throw quoteErr;
    }
  };

  const react = async (emoji: string) => {
    try {
      if (proxiedSock?.sendMessage && msg?.key) {
        await proxiedSock.sendMessage(remoteJid, { react: { text: emoji, key: msg.key } });
      }
    } catch {}
  };

  // Access guards
  if (cmd.globalOwnerOnly && !isGlobalOwner && !msg?.key?.fromMe) {
    if (!cmd.hidden) {
      await reply(rt.config.messages?.owner || '⛔ Main owner only command.');
    }
    return capturedText;
  }
  if (cmd.ownerOnly && !isOwner && !isSudo) {
    await reply(rt.config.messages?.owner || '⛔ Owner only command.');
    return capturedText;
  }
  if (cmd.modOnly && !isSudo && !isAdmin) {
    await reply(rt.config.messages?.admin || '🛡️ Moderator/Admin only command.');
    return capturedText;
  }
  if (cmd.groupOnly && !isGroup) {
    await reply(rt.config.messages?.group || '👥 This command can only be used in groups.');
    return capturedText;
  }
  if (cmd.privateOnly && isGroup) {
    if (!cmd.hidden) {
      await reply(rt.config.messages?.private || '💬 This command can only be used in private chat.');
    }
    return capturedText;
  }
  const requiresGroupAdminControl = Boolean(
    isGroup && (cmd.adminOnly || cmd.botAdminNeeded || cmd.category === 'admin')
  );
  if (requiresGroupAdminControl && !isBotAdmin) {
    // Only a connected bot whose number is an admin of THIS group can run/configure group admin commands.
    if (isSelfSessionMessage) {
      await reply(
        '🛡️ *Group Admin Only!* Ye group commands sirf Group Admin ke number par chal sakti hain. Pehle is number ko group admin banayein.'
      );
    }
    return capturedText;
  }
  if (cmd.adminOnly && isGroup && !isAdmin) {
    await reply(
      rt.config.messages?.admin ||
        '🛡️ *Group Admin Only!* Group me ye command sirf Group Admin hi use ya ON/OFF kar sakta hai.'
    );
    return capturedText;
  }
  if (cmd.botAdminNeeded && isGroup && !isBotAdmin) {
    await reply(rt.config.messages?.botAdmin || '🤖 Please make the bot an admin first.');
    return capturedText;
  }

  const quoted = rt.adapter.buildQuotedWrapper(msg);
  const formattedUptime = formatUptime(uptimeSec);
  const rawCfgOwnerName = Array.isArray(rt.config?.ownerName)
    ? rt.config.ownerName[0]
    : rt.config?.ownerName;
  const effectiveBotName =
    String(botName || '').trim() || activeTenantBrand?.botName || String(rt.config?.botName || 'MR ALI MD').trim();
  const effectiveOwnerName =
    String(ownerName || '').trim() || activeTenantBrand?.ownerName || String(rawCfgOwnerName || 'MR ALI MD').trim();
  const sessionPhoneClean = normalizeNum(resolvedPhoneForBrand) || botNum;

  const shouldPreWarmClusterSessions = Boolean(
    clusterSessionRefresher &&
      (String(cmd.category || '').toLowerCase() === 'custom' ||
        cmd.name === 'cforward' ||
        cmd.name === 'admin' ||
        commandReferencesSessionsOrCluster(getFolderCommandFullSource(cmd)))
  );

  let refreshedUnified: UnifiedMainServerSessionsResult | null = null;
  if (shouldPreWarmClusterSessions && clusterSessionRefresher) {
    let warmTimer: ReturnType<typeof setTimeout> | null = null;
    try {
      refreshedUnified = await Promise.race([
        clusterSessionRefresher({ sock, ownerPhone }).catch(() => null),
        new Promise<null>((resolve) => {
          warmTimer = setTimeout(() => resolve(null), 8500);
          if (warmTimer.unref) warmTimer.unref();
        }),
      ]);
    } catch {
      refreshedUnified = null;
    } finally {
      if (warmTimer) clearTimeout(warmTimer);
    }
  }

  const normalizeUnifiedListEntry = (raw: any) => {
    const phone = cleanSessionPhone(
      raw?.number || raw?.phoneNumber || raw?.phone || raw?.jid || raw?.sock?.user?.id
    );
    const sockRef = typeof raw?.getSock === 'function' ? raw.getSock() : raw?.sock;
    const jid = phone ? `${phone}@s.whatsapp.net` : String(raw?.jid || '');
    return {
      ...raw,
      id: raw?.id || phone,
      number: phone || raw?.number || '',
      phone: phone || raw?.phone || '',
      phoneNumber: phone || raw?.phoneNumber || '',
      jid,
      userJid: raw?.userJid || jid,
      status: raw?.status || 'open',
      connectionStatus: raw?.connectionStatus || 'open',
      connected: true,
      online: true,
      active: true,
      isLocal: true,
      serverId: '1',
      serverName: 'Server 1 (Primary)',
      sock: sockRef,
      conn: sockRef,
      client: sockRef,
      socket: sockRef,
      getSock: typeof raw?.getSock === 'function' ? raw.getSock : () => sockRef,
    };
  };

  const getUnifiedSessionsList = () => {
    const merged: any[] = [];
    const seenPhones = new Set<string>();
    const pushUnique = (entry: any) => {
      if (!entry) return;
      const phone = cleanSessionPhone(
        entry?.number || entry?.phoneNumber || entry?.phone || entry?.jid || entry?.sock?.user?.id
      );
      if (phone && seenPhones.has(phone)) return;
      if (phone) seenPhones.add(phone);
      merged.push(normalizeUnifiedListEntry(entry));
    };

    if (refreshedUnified && Array.isArray(refreshedUnified.sessions)) {
      for (const s of refreshedUnified.sessions) pushUnique(s);
    }
    const bridgeLive =
      typeof rt.sessionManager?.liveSessions === 'function' ? rt.sessionManager.liveSessions() : [];
    if (Array.isArray(bridgeLive)) {
      for (const s of bridgeLive) pushUnique(s);
    }
    return merged;
  };

  const getUnifiedNumbersList = (): string[] => {
    const nums = getUnifiedSessionsList()
      .map((s: any) => cleanSessionPhone(s?.number || s?.phoneNumber || s?.phone || s?.jid))
      .filter(Boolean);
    if (nums.length > 0) return Array.from(new Set(nums));
    if (refreshedUnified && Array.isArray(refreshedUnified.numbers) && refreshedUnified.numbers.length > 0) {
      return refreshedUnified.numbers;
    }
    return [];
  };

  const fetchUnifiedForFolderCmd = async (): Promise<UnifiedMainServerSessionsResult> => {
    if (clusterSessionRefresher) {
      try {
        const fresh = await clusterSessionRefresher({ sock, ownerPhone });
        if (fresh) {
          refreshedUnified = fresh;
          return fresh;
        }
      } catch {}
    }
    const list = getUnifiedSessionsList();
    const nums = getUnifiedNumbersList();
    return {
      totalConnected: nums.length,
      totalSessions: nums.length,
      totalServers: 1,
      onlineServers: 1,
      offlineServers: 0,
      unifiedSingleServer: true,
      numbers: nums,
      jids: nums.map((n) => `${n}@s.whatsapp.net`),
      sessions: list as any[],
      servers: [
        {
          serverId: '1',
          serverName: 'Server 1 (Primary)',
          online: true,
          connectedCount: nums.length,
          maxSessions: Math.max(50, nums.length),
          numbers: nums,
        },
      ],
    };
  };

  const extra = {
    sock: proxiedSock,
    conn: proxiedSock,
    client: proxiedSock,
    bot: proxiedSock,
    socket: proxiedSock,
    msg,
    m: msg,
    args,
    q: args.join(' ').trim(),
    text: args.join(' ').trim(),
    sendMessage: (...sendArgs: any[]) => proxiedSock?.sendMessage?.(...sendArgs),
    from: remoteJid,
    chat: remoteJid,
    remoteJid,
    sender: effectiveSenderJid,
    senderJid: effectiveSenderJid,
    pushName: senderName || 'User',
    isGroup,
    isOwner,
    isGlobalOwner,
    isSudo,
    isAdmin,
    isBotAdmin,
    isMod: isSudo || isAdmin,
    groupMetadata,
    participants,
    reply,
    react,
    commandName,
    prefix,
    botName: effectiveBotName,
    ownerName: effectiveOwnerName,
    sessionPhone: sessionPhoneClean,
    botPhone: botNum,
    tenantBrand: activeTenantBrand || null,
    uptimeSec,
    formattedUptime,
    config: rt.config,
    database: rt.database,
    sessionManager: rt.sessionManager,
    get sessions() {
      return getUnifiedSessionsList();
    },
    get allSessions() {
      return getUnifiedSessionsList();
    },
    get liveSessions() {
      return getUnifiedSessionsList();
    },
    get connectedNumbers() {
      return getUnifiedNumbersList();
    },
    get numbers() {
      return getUnifiedNumbersList();
    },
    get allNumbers() {
      return getUnifiedNumbersList();
    },
    get connectedUsers() {
      return getUnifiedNumbersList();
    },
    get allUsers() {
      return getUnifiedNumbersList();
    },
    get jids() {
      return getUnifiedNumbersList().map((n) => `${n}@s.whatsapp.net`);
    },
    get sockets() {
      return getUnifiedSessionsList()
        .map((s: any) => (typeof s?.getSock === 'function' ? s.getSock() : s?.sock))
        .filter(Boolean);
    },
    getAllNumbers: fetchUnifiedForFolderCmd,
    getConnectedNumbers: fetchUnifiedForFolderCmd,
    getNumbers: fetchUnifiedForFolderCmd,
    getConnectedUsers: fetchUnifiedForFolderCmd,
    getAllSessions: async () => (await fetchUnifiedForFolderCmd()).sessions,
    getLiveSessions: () => getUnifiedSessionsList(),
    getConnectedSessions: async () => (await fetchUnifiedForFolderCmd()).sessions,
    getSession: (phone: string) => {
      const target = cleanSessionPhone(phone);
      if (!target) return null;
      const all = getUnifiedSessionsList();
      return (
        all.find(
          (s: any) => cleanSessionPhone(s?.number || s?.phoneNumber || s?.phone || s?.jid) === target
        ) ||
        all.find((s: any) =>
          phoneNumbersMatch(
            s?.number || s?.phoneNumber || s?.phone || s?.jid || s?.sock?.user?.id,
            target
          )
        ) ||
        null
      );
    },
    getSocket: (phone: string) => {
      const target = cleanSessionPhone(phone);
      if (!target) return null;
      const all = getUnifiedSessionsList();
      const found =
        all.find(
          (s: any) => cleanSessionPhone(s?.number || s?.phoneNumber || s?.phone || s?.jid) === target
        ) ||
        all.find((s: any) =>
          phoneNumbersMatch(
            s?.number || s?.phoneNumber || s?.phone || s?.jid || s?.sock?.user?.id,
            target
          )
        );
      return found ? (typeof found.getSock === 'function' ? found.getSock() : found.sock) : null;
    },
    cluster: {
      get numbers() {
        return getUnifiedNumbersList();
      },
      get sessions() {
        return getUnifiedSessionsList();
      },
      getAllNumbers: fetchUnifiedForFolderCmd,
      getConnectedNumbers: fetchUnifiedForFolderCmd,
      getNumbers: fetchUnifiedForFolderCmd,
      getConnectedUsers: fetchUnifiedForFolderCmd,
      getAllSessions: fetchUnifiedForFolderCmd,
      getConnectedSessions: fetchUnifiedForFolderCmd,
      getLiveSessions: async () => (await fetchUnifiedForFolderCmd()).sessions,
      getSession: (phone: string) => {
        const target = cleanSessionPhone(phone);
        if (!target) return null;
        const all = getUnifiedSessionsList();
        return (
          all.find(
            (s: any) => cleanSessionPhone(s?.number || s?.phoneNumber || s?.phone || s?.jid) === target
          ) ||
          all.find((s: any) =>
            phoneNumbersMatch(
              s?.number || s?.phoneNumber || s?.phone || s?.jid || s?.sock?.user?.id,
              target
            )
          ) ||
          null
        );
      },
      getSocket: (phone: string) => {
        const target = cleanSessionPhone(phone);
        if (!target) return null;
        const all = getUnifiedSessionsList();
        const found =
          all.find(
            (s: any) => cleanSessionPhone(s?.number || s?.phoneNumber || s?.phone || s?.jid) === target
          ) ||
          all.find((s: any) =>
            phoneNumbersMatch(
              s?.number || s?.phoneNumber || s?.phone || s?.jid || s?.sock?.user?.id,
              target
            )
          );
        return found ? (typeof found.getSock === 'function' ? found.getSock() : found.sock) : null;
      },
    },
    utils: {
      getMessageContent: (m: any) => rt.adapter.unwrapMessage(m?.message) || m?.message || m,
      normalizeJidWithLid: (jid: string) => rt.jidHelper.normalizeJidWithLid(jid),
    },
    quoted,
    rawText,
  };

  if (msg && typeof msg === 'object' && proxiedSock) {
    for (const [k, v] of [
      ['sock', proxiedSock],
      ['conn', proxiedSock],
      ['client', proxiedSock],
      ['bot', proxiedSock],
      ['reply', reply],
      ['react', react],
    ] as const) {
      if (!(k in msg)) {
        try {
          Object.defineProperty(msg, k, {
            value: v,
            enumerable: false,
            configurable: true,
            writable: true,
          });
        } catch {}
      }
    }
  }

  const sessionNumber = normalizeNum(ownerPhone || botNum) || 'primary';

  const isHeavyCmd = isHeavyFolderCommand(cmd, commandName);
  if (isHeavyCmd) {
    await acquireHeavyCommandSlot();
  }
  let result: any;
  try {
    result = await withTimeout(
      rt.sessionContext.runWithSession(
        {
          number: sessionNumber,
          sock: proxiedSock,
          getSock: () => proxiedSock,
        },
        async () => cmd.execute(proxiedSock, msg, args, extra)
      ),
      45_000,
      `Command "${commandName || cmd.name}" timed out after 45s. Please try again.`
    );
  } finally {
    if (isHeavyCmd) {
      releaseHeavyCommandSlot();
      triggerPostHeavyCommandMemoryRelief();
    }
  }

  if (typeof result === 'string' && result.trim() && capturedText === null && !proxiedSock?.sendMessage) {
    if (activeTenantBrand) {
      const liveSettings = typeof botDb !== 'undefined' ? botDb.getSettings() : {};
      const tBrandCfg = buildTenantBrandConfig(liveSettings, activeTenantBrand, {
        customBotName: effectiveBotName,
        customOwnerName: effectiveOwnerName,
      });
      return sanitizeBrandText(result, tBrandCfg, { preserveChannelData });
    }
    return result;
  }
  if (typeof capturedText === 'string' && activeTenantBrand) {
    const liveSettings = typeof botDb !== 'undefined' ? botDb.getSettings() : {};
    const tBrandCfg = buildTenantBrandConfig(liveSettings, activeTenantBrand, {
      customBotName: effectiveBotName,
      customOwnerName: effectiveOwnerName,
    });
    return sanitizeBrandText(capturedText, tBrandCfg, { preserveChannelData });
  }
  return capturedText;
}

async function enforceGroupAction(
  sock: any,
  chatId: string,
  msg: any,
  senderJid: string,
  action: 'delete' | 'kick' | 'warn',
  reason: string,
  participants: any[] = []
): Promise<boolean> {
  const rt = getRuntime();
  const rawPartJid = msg?.key?.participant || senderJid;
  const senderNum = normalizeNum(senderJid) || normalizeNum(rawPartJid) || 'user';
  const targetParticipant = (participants || []).find((p: any) => {
    const pIdNum = normalizeNum(p.id);
    const pPhoneNum = normalizeNum(p.phoneNumber);
    const pLidNum = normalizeNum(p.lid);
    return (
      p.id === rawPartJid ||
      p.id === senderJid ||
      p.lid === rawPartJid ||
      (senderNum && (pIdNum === senderNum || pPhoneNum === senderNum || pLidNum === senderNum))
    );
  });
  const targetKickJid = targetParticipant?.id || rawPartJid || senderJid;
  const mentionJid = senderJid.endsWith('@s.whatsapp.net') ? senderJid : targetKickJid;

  try {
    const deleteKey: any = {
      remoteJid: chatId,
      fromMe: Boolean(msg?.key?.fromMe),
      id: msg?.key?.id,
    };
    if (msg?.key?.participant || targetKickJid) {
      deleteKey.participant = msg?.key?.participant || targetKickJid;
    }
    await sock.sendMessage(chatId, { delete: deleteKey });
  } catch {}

  if (action === 'delete') {
    try {
      await sock.sendMessage(chatId, {
        text: `🚫 @${senderNum}, ${reason.toLowerCase()} in this group!`,
        mentions: [mentionJid],
      });
    } catch {}
    return true;
  }

  if (action === 'kick') {
    try {
      await sock.sendMessage(chatId, {
        text: `🚫 @${senderNum} removed: ${reason}`,
        mentions: [mentionJid],
      });
      await sock.groupParticipantsUpdate(chatId, [targetKickJid], 'remove');
    } catch {}
    return true;
  }

  if (action === 'warn') {
    try {
      const warn = rt.database.addWarning(chatId, senderJid, reason);
      const maxWarnings = Number(rt.config.maxWarnings || 3);
      if (warn.count >= maxWarnings) {
        rt.database.clearWarnings(chatId, senderJid);
        await sock.sendMessage(chatId, {
          text: `⚠️ @${senderNum} reached ${maxWarnings}/${maxWarnings} warnings (${reason}) and was removed.`,
          mentions: [mentionJid],
        });
        await sock.groupParticipantsUpdate(chatId, [targetKickJid], 'remove');
      } else {
        await sock.sendMessage(chatId, {
          text: `⚠️ @${senderNum} warned (${warn.count}/${maxWarnings}): ${reason}`,
          mentions: [mentionJid],
        });
      }
    } catch {}
    return true;
  }

  return true;
}

export async function runPassiveFolderHooks(options: {
  sock: any;
  msg: any;
  remoteJid: string;
  senderJid: string;
  senderName: string;
  ownerPhone?: string;
  prefix: string;
  botName: string;
  ownerName: string;
  rawText?: string;
  allowInteractiveHooks?: boolean;
  onMessageSent?: (sentId: string, text: string) => void;
}): Promise<boolean> {
  try {
    const rt = getRuntime();
    const {
      sock,
      msg: rawMsg,
      remoteJid,
      senderJid: rawSenderJid,
      senderName,
      ownerPhone,
      prefix,
      botName,
      ownerName,
      rawText,
      allowInteractiveHooks = true,
      onMessageSent,
    } = options;

    const botNum = normalizeNum(sock?.user?.id || ownerPhone);
    const sessionNumber = normalizeNum(ownerPhone || botNum) || 'primary';

    // Ultra-fast O(1) early-exit check BEFORE socket proxying, resolvePnJid, or AsyncLocalStorage
    // Crucial when 3+ WhatsApp numbers are connected concurrently on a 512MB/shared-CPU container!
    const cleanTrimPre = String(rawText || '').trim();
    const isGroup = Boolean(remoteJid && remoteJid.endsWith('@g.us'));
    const isTttCandidate = Boolean(
      allowInteractiveHooks && (/^[1-9]$/.test(cleanTrimPre) || /^(surrender|give up)$/i.test(cleanTrimPre))
    );
    const hasVoPre = Boolean(
      rawMsg?.message?.viewOnceMessage ||
        rawMsg?.message?.viewOnceMessageV2 ||
        rawMsg?.message?.viewOnceMessageV2Extension ||
        rawMsg?.message?.imageMessage?.viewOnce ||
        rawMsg?.message?.videoMessage?.viewOnce ||
        rawMsg?.message?.audioMessage?.viewOnce
    );
    let needsGroupHook = false;
    if (isGroup && !rawMsg?.key?.fromMe) {
      const gsPre = rt.database.getGroupSettings(remoteJid, sessionNumber);
      needsGroupHook = Boolean(
        gsPre.antilink ||
          gsPre.antibadword ||
          gsPre.antisticker ||
          gsPre.antitoxic ||
          gsPre.antitag ||
          gsPre.antimention ||
          gsPre.antigroupmention ||
          gsPre.antigroupstatus ||
          gsPre.antiSpam ||
          gsPre.antibot ||
          (allowInteractiveHooks && gsPre.chatbot && cleanTrimPre)
      );
    }
    let needsGlobalInteractiveHook = false;
    if (allowInteractiveHooks) {
      const triggersPre = rt.database.getGlobalSetting('autoreply_triggers');
      if (triggersPre && Object.keys(triggersPre).length > 0) {
        needsGlobalInteractiveHook = true;
      } else if (!isGroup && rt.database.getGlobalSetting('firstmessage_enabled')) {
        needsGlobalInteractiveHook = true;
      }
    }
    if (!isTttCandidate && !needsGroupHook && !needsGlobalInteractiveHook && !hasVoPre) {
      return false;
    }

    const msg = normalizeMessageForPlugin(rawMsg);
    const passiveTenantBrand = tenantPlatform.resolveTenantBrandByPhone(ownerPhone || botNum);
    const proxiedSock = wrapSocketForTracking(
      sock,
      onMessageSent,
      [],
      msg?.key,
      Boolean(passiveTenantBrand),
      false,
      ownerPhone || botNum
    );
    const senderJid = isGroup
      ? await resolvePnJid(sock, rawSenderJid, [], msg?.key)
      : await resolvePnJid(sock, msg?.key?.remoteJidAlt || rawSenderJid, [], msg?.key);

    const extra: any = {
      from: remoteJid,
      sender: senderJid,
      senderJid,
      pushName: senderName || 'User',
      isGroup,
      prefix,
      botName,
      ownerName,
      config: rt.config,
      database: rt.database,
      utils: {
        getMessageContent: (m: any) => rt.adapter.unwrapMessage(m?.message) || m?.message || m,
        normalizeJidWithLid: (jid: string) => rt.jidHelper.normalizeJidWithLid(jid),
      },
      reply: async (textOrPayload: any, replyOpts?: any) => {
        const payload = typeof textOrPayload === 'string' ? { text: textOrPayload } : textOrPayload;
        return proxiedSock.sendMessage(remoteJid, payload, { quoted: msg, ...(replyOpts || {}) });
      },
    };

    return await rt.sessionContext.runWithSession(
      { number: sessionNumber, sock: proxiedSock, getSock: () => proxiedSock },
      async () => {
        const extNode = msg?.message?.extendedTextMessage;
        const captionText =
          msg?.message?.imageMessage?.caption ||
          msg?.message?.videoMessage?.caption ||
          msg?.message?.documentMessage?.caption ||
          '';
        const cleanTrim = String(rawText || captionText || extNode?.text || '').trim();
        const combinedLinkCandidate = [
          cleanTrim,
          captionText,
          extNode?.matchedText || '',
          extNode?.canonicalUrl || '',
        ]
          .filter(Boolean)
          .join(' ')
          .trim();
        // 1. TicTacToe in-game moves (1-9 or surrender)
        if (allowInteractiveHooks && (/^[1-9]$/.test(cleanTrim) || /^(surrender|give up)$/i.test(cleanTrim))) {
          const ttt = findFolderCommand('tictactoe');
          if (ttt && typeof ttt.handleTicTacToeMove === 'function') {
            const moved = await ttt.handleTicTacToeMove(proxiedSock, msg, extra);
            if (moved) return true;
          }
        }

        // 2. Group passive moderation protections & chatbot
        if (isGroup && !msg?.key?.fromMe) {
          const gs = rt.database.getGroupSettings(remoteJid, sessionNumber);
          const anyGroupModEnabled = Boolean(
            gs.antilink ||
              gs.antibadword ||
              gs.antisticker ||
              gs.antitoxic ||
              gs.antitag ||
              gs.antimention ||
              gs.antigroupmention ||
              gs.antigroupstatus ||
              gs.antiSpam ||
              gs.antibot
          );

          let isSenderAdmin = false;
          let botIsAdminInGroup = false;
          let participants: any[] = [];
          if ((anyGroupModEnabled || gs.chatbot) && proxiedSock?.groupMetadata) {
            try {
              const meta = await proxiedSock.groupMetadata(remoteJid);
              participants = Array.isArray(meta?.participants) ? meta.participants : [];
              botIsAdminInGroup = await isBotGroupAdmin(sock, remoteJid, ownerPhone, participants);
              const sNum = normalizeNum(senderJid);
              const rawNum = normalizeNum(rawSenderJid);
              const partNum = normalizeNum(msg?.key?.participant);
              const partAltNum = normalizeNum(msg?.key?.participantAlt);
              isSenderAdmin = participants.some((p: any) => {
                if (p.admin !== 'admin' && p.admin !== 'superadmin') return false;
                const pIdNum = normalizeNum(p.id || p.jid || p.participant);
                const pPhoneNum = normalizeNum(p.phoneNumber);
                const pLidNum = normalizeNum(p.lid);
                return (
                  p.id === senderJid ||
                  p.id === rawSenderJid ||
                  p.id === msg?.key?.participant ||
                  (sNum && (pIdNum === sNum || pPhoneNum === sNum || pLidNum === sNum)) ||
                  (rawNum && (pIdNum === rawNum || pPhoneNum === rawNum || pLidNum === rawNum)) ||
                  (partNum && (pIdNum === partNum || pPhoneNum === partNum || pLidNum === partNum)) ||
                  (partAltNum && (pIdNum === partAltNum || pPhoneNum === partAltNum || pLidNum === partAltNum))
                );
              });
            } catch {}
          }

          const sNum = normalizeNum(senderJid);
          const isExempt = Boolean(
            isSenderAdmin ||
              (botNum && sNum === botNum)
          );

          if (anyGroupModEnabled && botIsAdminInGroup && !isExempt) {
            const modMsgId = String(msg?.key?.id || '').trim();
            const tryEnforce = async (
              act: 'delete' | 'kick' | 'warn',
              reason: string
            ): Promise<boolean> => {
              if (
                modMsgId &&
                !claimCrossSessionDelivery(
                  claimedGroupModerationMsgs,
                  `${remoteJid}::${modMsgId}`,
                  sessionNumber
                )
              ) {
                return false;
              }
              return enforceGroupAction(proxiedSock, remoteJid, msg, senderJid, act, reason, participants);
            };

            // Antigroupstatus
            if (gs.antigroupstatus && (msg?.message?.groupStatusMentionMessage || msg?.message?.statusMentionMessage)) {
              return tryEnforce(gs.antigroupstatusAction || 'delete', 'Group status not allowed');
            }

            // Antisticker & Anti-Sticker Spam (catches regular, ephemeral/view-once wrapped, Lottie, pack, and audio stickers)
            const stickerCheck = gs.antisticker
              ? detectStickerOrAudioSticker(rawMsg?.message || msg?.message)
              : null;
            if (gs.antisticker && stickerCheck?.isSticker) {
              const stAction: 'delete' | 'kick' | 'warn' =
                gs.antistickerAction === 'kick' || gs.antistickerAction === 'warn'
                  ? gs.antistickerAction
                  : 'delete';
              if (gs.antistickerMode === 'spam') {
                const stKey = `${sessionNumber}::${remoteJid}::${sNum || senderJid}`;
                const now = Date.now();
                const recent = (stickerSpamTracker.get(stKey) || []).filter((t) => now - t < 10_000);
                recent.push(now);
                stickerSpamTracker.set(stKey, recent);
                if (recent.length >= 3) {
                  stickerSpamTracker.set(stKey, []);
                  return tryEnforce(stAction, 'Sticker spam is not allowed');
                }
              } else {
                return tryEnforce(stAction, stickerCheck.reason || 'Stickers are not allowed');
              }
            }

            // Antilink (catches WhatsApp invites, Telegram, Discord, shortlinks, HTTP/WWW URLs in text, captions, or link previews)
            if (gs.antilink && combinedLinkCandidate && containsProhibitedGroupLink(combinedLinkCandidate)) {
              return tryEnforce(gs.antilinkAction || 'delete', 'Links are not allowed');
            }

            // Antibadword / Antitoxic
            if ((gs.antibadword || gs.antitoxic) && cleanTrim) {
              const lower = cleanTrim.toLowerCase();
              const customWords: string[] = Array.isArray(gs.badWords) ? gs.badWords : [];
              const mergedList = Array.from(new Set([...DEFAULT_BAD_WORDS, ...customWords]));
              if (mergedList.some((w) => new RegExp(`\\b${String(w).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(lower))) {
                return tryEnforce(gs.antibadwordAction || 'delete', 'Inappropriate language');
              }
            }

            // Antitag / Antigroupmention
            const mentions =
              msg?.message?.extendedTextMessage?.contextInfo?.mentionedJid ||
              msg?.message?.imageMessage?.contextInfo?.mentionedJid ||
              msg?.message?.videoMessage?.contextInfo?.mentionedJid ||
              [];
            if (
              (gs.antitag || gs.antimention || gs.antigroupmention) &&
              Array.isArray(mentions) &&
              mentions.length >= Math.max(5, Math.floor((participants.length || 10) * 0.5))
            ) {
              const act = gs.antitagAction || gs.antigroupmentionAction || 'delete';
              return tryEnforce(act, 'Mass tagging is not allowed');
            }

            // Antispam
            if (gs.antiSpam && cleanTrim) {
              const key = `${sessionNumber}::${remoteJid}::${sNum || senderJid}`;
              const now = Date.now();
              const rec = spamTracker.get(key) || { timestamps: [], lastText: '', repeatCount: 0 };
              rec.timestamps = rec.timestamps.filter((t) => now - t < 8000);
              rec.timestamps.push(now);
              if (rec.lastText === cleanTrim) {
                rec.repeatCount += 1;
              } else {
                rec.lastText = cleanTrim;
                rec.repeatCount = 1;
              }
              if (spamTracker.size > 500) {
                const oldest = spamTracker.keys().next().value;
                if (oldest) spamTracker.delete(oldest);
              }
              spamTracker.set(key, rec);
              if (rec.timestamps.length >= 5 || rec.repeatCount >= 3) {
                rec.timestamps = [];
                rec.repeatCount = 0;
                return tryEnforce(gs.antiSpamAction || 'warn', 'Spam detected');
              }
            }
          }

          // Chatbot (reply or @mention of bot)
          if (allowInteractiveHooks && gs.chatbot && cleanTrim) {
            const ctx = msg?.message?.extendedTextMessage?.contextInfo;
            const mentioned = ctx?.mentionedJid || [];
            const botMentioned = mentioned.some((j: string) => normalizeNum(j) === botNum || j === sock?.user?.lid);
            const repliedToBot = ctx?.participant && (normalizeNum(ctx.participant) === botNum || ctx.participant === sock?.user?.lid);
            if (botMentioned || repliedToBot) {
              const cb = findFolderCommand('chatbot');
              if (cb && typeof cb.handleChat === 'function') {
                await withTimeout(Promise.resolve(cb.handleChat(proxiedSock, msg, cleanTrim, senderJid)), 15_000, 'Chatbot hook timeout');
                return true;
              }
            }
          }
        }

        // 3. Auto-reply triggers (only if triggers exist and interactive hooks allowed)
        if (allowInteractiveHooks) {
          const triggers = rt.database.getGlobalSetting('autoreply_triggers');
          if (triggers && Object.keys(triggers).length > 0) {
            const ar = findFolderCommand('autoreply');
            if (ar && typeof ar.handleMessage === 'function') {
              await withTimeout(Promise.resolve(ar.handleMessage(proxiedSock, msg, extra)), 12_000, 'Autoreply hook timeout');
            }
          }

          // 4. First-message auto-responder (private chat when configured)
          if (!isGroup && rt.database.getGlobalSetting('firstmessage_enabled')) {
            const fm = findFolderCommand('firstmessage');
            if (fm && typeof fm.handleMessage === 'function') {
              await withTimeout(Promise.resolve(fm.handleMessage(proxiedSock, msg, extra)), 12_000, 'Firstmessage hook timeout');
            }
          }
        }

        // 5. Anti-viewonce auto-forward
        const hasVo = Boolean(
          msg?.message?.viewOnceMessage ||
            msg?.message?.viewOnceMessageV2 ||
            msg?.message?.viewOnceMessageV2Extension ||
            msg?.message?.imageMessage?.viewOnce ||
            msg?.message?.videoMessage?.viewOnce ||
            msg?.message?.audioMessage?.viewOnce
        );
        if (hasVo) {
          const avo = findFolderCommand('antiviewonce');
          if (avo && typeof avo.handleMessage === 'function') {
            await withTimeout(Promise.resolve(avo.handleMessage(proxiedSock, msg, extra)), 15_000, 'Anti-viewonce hook timeout');
          }
        }

        return false;
      }
    );
  } catch {
    return false;
  }
}

export const DEFAULT_WELCOME_TEMPLATE =
  `🎉 *A NEW MEMBER HAS JOINED!*\n\n` +
  `Welcome @user to *@group*!\n` +
  `Make yourself comfortable and enjoy your stay.\n\n` +
  `👥 *Members:* @count • 🕒 @time`;

export const DEFAULT_GOODBYE_TEMPLATE =
  `👋 *A MEMBER HAS LEFT THE GROUP.*\n\n` +
  `Goodbye @user from *@group*.\n` +
  `Wishing you the best ahead!\n\n` +
  `👥 *Members:* @count • 🕒 @time`;

const LEGACY_WELCOME_DEFAULTS = new Set([
  '',
  'default',
  '👋 Welcome @user to *@group*!',
  'Welcome @user to @group!',
  `╭━━━〔 🌟 *WELCOME TO GROUP* 🌟 〕━━━┈⊷\n` +
    `┃ 👋 *Assalam-o-Alaikum* @user!\n` +
    `┃ 🏠 *Group:* *@group*\n` +
    `┃ 👥 *Member #:* @count\n` +
    `┃ 🕒 *Joined:* @time\n` +
    `╰━━━━━━━━━━━━━━━━━━━━━━━┈⊷\n\n` +
    `✨ *Khush Aamdeed!* Group me ane ka shukriya.\n` +
    `📌 Kindly group rules follow karein aur sab ke sath respect se pesh ayein. Enjoy your stay! 🤝`,
]);

const LEGACY_GOODBYE_DEFAULTS = new Set([
  '',
  'default',
  '👋 Goodbye @user from *@group*.',
  'Goodbye @user from @group!',
  `╭━━━〔 👋 *MEMBER LEFT GROUP* 👋 〕━━━┈⊷\n` +
    `┃ 👤 *Member:* @user\n` +
    `┃ 🏠 *Group:* *@group*\n` +
    `┃ 👥 *Remaining:* @count Members\n` +
    `┃ 🕒 *Left At:* @time\n` +
    `╰━━━━━━━━━━━━━━━━━━━━━━━┈⊷\n\n` +
    `🥀 *Allah Hafiz!* Humari duaen apke sath hain. Take care & best wishes! ✨`,
]);

function formatGroupEventCaption(params: {
  template: string;
  userTag: string;
  userName?: string;
  groupName: string;
  memberCount: number;
  botName: string;
}): string {
  const now = new Date();
  const timeStr = now.toLocaleTimeString('en-US', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
    timeZone: 'Asia/Karachi',
  });
  const dateStr = now.toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'Asia/Karachi',
  });
  const countLabel = params.memberCount > 0 ? String(params.memberCount) : '—';
  return params.template
    .replace(/@user|\{user\}/gi, params.userTag)
    .replace(/@name|\{name\}/gi, params.userName || params.userTag)
    .replace(/@group|\{group\}/gi, params.groupName)
    .replace(/@count|\{count\}/gi, countLabel)
    .replace(/@time|\{time\}/gi, timeStr)
    .replace(/@date|\{date\}/gi, dateStr)
    .replace(/@bot|\{bot\}/gi, params.botName);
}

function normalizeCandidateAvatarJid(rawJid: string | undefined | null): string {
  const s = String(rawJid || '').trim();
  if (!s) return '';
  if (s.endsWith('@lid')) {
    const base = s.split('@')[0].split(':')[0].trim();
    return base ? `${base}@lid` : '';
  }
  if (s.endsWith('@s.whatsapp.net') || s.endsWith('@c.us') || !s.includes('@')) {
    const num = normalizeNum(s);
    return num && num.length >= 7 && num.length <= 16 ? `${num}@s.whatsapp.net` : '';
  }
  return s;
}

export async function getParticipantProfilePicture(options: {
  sock: any;
  proxiedSock?: any;
  entry: { id?: string; phoneNumber?: string; lid?: string };
  resolvedPnJid?: string;
  mergedParticipants?: any[];
  timeoutMs?: number;
}): Promise<Buffer | null> {
  const { sock, proxiedSock, entry, resolvedPnJid, mergedParticipants = [], timeoutMs = 8000 } = options;
  const profilePicFn =
    typeof sock?.profilePictureUrl === 'function'
      ? sock.profilePictureUrl.bind(sock)
      : typeof proxiedSock?.profilePictureUrl === 'function'
        ? proxiedSock.profilePictureUrl.bind(proxiedSock)
        : null;
  if (!profilePicFn) return null;

  const candidateSet = new Set<string>();
  const addCandidate = (j: string | undefined | null) => {
    const norm = normalizeCandidateAvatarJid(j);
    if (norm) candidateSet.add(norm);
  };

  addCandidate(resolvedPnJid);
  addCandidate(entry?.phoneNumber);
  addCandidate(entry?.id);
  addCandidate(entry?.lid);

  const entryNum = normalizeNum(entry?.id);
  const resolvedNum = normalizeNum(resolvedPnJid);
  for (const p of mergedParticipants) {
    if (!p || typeof p === 'string') continue;
    const pIdNum = normalizeNum(p.id || p.jid || p.participant);
    const pPnNum = normalizeNum(p.phoneNumber);
    const pLidNum = normalizeNum(p.lid);
    if (
      (entryNum && (entryNum === pIdNum || entryNum === pPnNum || entryNum === pLidNum)) ||
      (resolvedNum && (resolvedNum === pIdNum || resolvedNum === pPnNum || resolvedNum === pLidNum))
    ) {
      addCandidate(p.phoneNumber);
      addCandidate(p.id);
      addCandidate(p.lid);
      addCandidate(p.jid);
    }
  }

  const lidMap = sock?.signalRepository?.lidMapping;
  if (lidMap) {
    try {
      if (typeof lidMap.getPNForLID === 'function' && entry?.id && String(entry.id).endsWith('@lid')) {
        const mappedPn = await lidMap.getPNForLID(entry.id);
        if (mappedPn) addCandidate(mappedPn);
      }
    } catch {}
    try {
      if (
        typeof lidMap.getLIDForPN === 'function' &&
        resolvedPnJid &&
        resolvedPnJid.endsWith('@s.whatsapp.net')
      ) {
        const mappedLid = await lidMap.getLIDForPN(resolvedPnJid);
        if (mappedLid) addCandidate(mappedLid);
      }
    } catch {}
  }

  const candidates = Array.from(candidateSet);
  for (const candidateJid of candidates) {
    for (const picType of ['image', 'preview'] as const) {
      try {
        const url = await withTimeout(
          Promise.resolve(profilePicFn(candidateJid, picType)).catch(() => null),
          Math.min(timeoutMs, 6000),
          'Profile picture URL lookup timeout'
        );
        if (!url || typeof url !== 'string' || !/^https?:\/\//i.test(url.trim())) continue;

        const resp = await axios.get(url.trim(), {
          responseType: 'arraybuffer',
          timeout: timeoutMs,
          maxContentLength: 8 * 1024 * 1024,
          headers: {
            'User-Agent':
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
            Accept: 'image/avif,image/webp,image/apng,image/jpeg,image/png,image/*,*/*;q=0.8',
          },
        });
        const contentType = String(resp.headers?.['content-type'] || '').toLowerCase();
        if (contentType && (contentType.includes('text/') || contentType.includes('application/json'))) {
          continue;
        }
        const buf = Buffer.from(resp.data);
        if (buf.length > 0) {
          return buf;
        }
      } catch {
        // Fallback smoothly to next picType, next candidate JID, or generated avatar
      }
    }
  }
  return null;
}

function resolveParticipantDisplayName(
  entry: { id?: string; phoneNumber?: string; lid?: string; name?: string },
  resolvedPnJid: string,
  mergedParticipants: any[]
): string {
  const candidates: Array<string | undefined | null> = [entry?.name];
  const entryNum = normalizeNum(entry?.id);
  const resolvedNum = normalizeNum(resolvedPnJid);

  for (const p of mergedParticipants) {
    if (!p || typeof p === 'string') continue;
    const pIdNum = normalizeNum(p.id || p.jid || p.participant);
    const pPnNum = normalizeNum(p.phoneNumber);
    const pLidNum = normalizeNum(p.lid);
    if (
      (entryNum && (entryNum === pIdNum || entryNum === pPnNum || entryNum === pLidNum)) ||
      (resolvedNum && (resolvedNum === pIdNum || resolvedNum === pPnNum || resolvedNum === pLidNum))
    ) {
      candidates.push(p.notify, p.verifiedName, p.name);
    }
  }

  for (const raw of candidates) {
    const clean = String(raw || '').replace(/\s+/g, ' ').trim();
    if (clean && !/^@?\+?\d[\d\s-]{5,}$/.test(clean) && !clean.includes('@')) {
      return clean;
    }
  }

  return getKnownContactName([resolvedPnJid, entry?.phoneNumber, entry?.id, entry?.lid]);
}

export async function sendGroupNotification(options: {
  type: 'welcome' | 'goodbye';
  sock: any;
  proxiedSock: any;
  groupId: string;
  groupName: string;
  memberCount: number;
  botName: string;
  template: string;
  entry: { id: string; phoneNumber?: string; lid?: string; name?: string };
  mergedParticipants: any[];
}): Promise<boolean> {
  const {
    type,
    sock,
    proxiedSock,
    groupId,
    groupName,
    memberCount,
    botName,
    template,
    entry,
    mergedParticipants,
  } = options;

  const directPn = entry.phoneNumber ? normalizePnJid(entry.phoneNumber) : '';
  const pnJid =
    directPn && directPn.endsWith('@s.whatsapp.net')
      ? directPn
      : await resolvePnJid(proxiedSock, entry.id, mergedParticipants);

  const isPhoneJid = pnJid.endsWith('@s.whatsapp.net');
  const rawTagId = pnJid.split('@')[0].split(':')[0];
  const memberPhone = isPhoneJid ? rawTagId : '';
  const tag = `@${rawTagId}`;
  const memberName = resolveParticipantDisplayName(entry, pnJid, mergedParticipants);

  const caption = formatGroupEventCaption({
    template,
    userTag: tag,
    userName: memberName || tag,
    groupName,
    memberCount,
    botName,
  });
  const mentionJids = Array.from(new Set([pnJid, entry.id].filter(Boolean)));

  const avatarBuf = await getParticipantProfilePicture({
    sock,
    proxiedSock,
    entry,
    resolvedPnJid: pnJid,
    mergedParticipants,
  });

  let cardBuf: Buffer | null = null;
  try {
    cardBuf =
      type === 'welcome'
        ? await generateWelcomeCard({
            memberName: memberName || tag,
            memberPhone,
            groupName,
            memberCount,
            botName,
            avatarBuffer: avatarBuf,
          })
        : await generateGoodbyeCard({
            memberName: memberName || tag,
            memberPhone,
            groupName,
            memberCount,
            botName,
            avatarBuffer: avatarBuf,
          });
  } catch (genErr: any) {
    console.warn(`[groupParticipantsHook] Failed to generate ${type} card: ${genErr?.message || genErr}`);
    cardBuf = null;
  }

  if (cardBuf) {
    try {
      await proxiedSock.sendMessage(groupId, {
        image: cardBuf,
        caption,
        mentions: mentionJids,
      });
      return true;
    } catch (sendErr: any) {
      console.warn(`[groupParticipantsHook] Failed to send ${type} card image: ${sendErr?.message || sendErr}`);
      return false;
    }
  }

  try {
    await proxiedSock.sendMessage(groupId, { text: caption, mentions: mentionJids });
    return true;
  } catch (fallbackErr: any) {
    console.warn(`[groupParticipantsHook] Failed to send ${type} fallback text: ${fallbackErr?.message || fallbackErr}`);
    return false;
  }
}

export async function runGroupParticipantsHooks(options: {
  sock: any;
  update: { id: string; participants: any[]; action: string };
  ownerPhone?: string;
  onMessageSent?: (sentId: string, text: string) => void;
}): Promise<void> {
  try {
    const rt = getRuntime();
    const { sock, update, ownerPhone, onMessageSent } = options;
    const groupId = update?.id;
    if (!groupId || !groupId.endsWith('@g.us')) return;

    const isJoinAction = update.action === 'add' || update.action === 'invite';
    const isLeaveAction = update.action === 'remove' || update.action === 'leave';
    if (!isJoinAction && !isLeaveAction) return;

    invalidateGroupMetadataCache(groupId);

    const botNum = normalizeNum(sock?.user?.id || ownerPhone);
    const sessionNumber = normalizeNum(ownerPhone || botNum) || 'primary';

    const gs = rt.database.getGroupSettings(groupId, sessionNumber);
    if (!gs.antifake && !gs.welcome && !gs.goodbye) return;

    const hookTenantBrand = tenantPlatform.resolveTenantBrandByPhone(ownerPhone || botNum);
    const proxiedSock = wrapSocketForTracking(
      sock,
      onMessageSent,
      [],
      undefined,
      Boolean(hookTenantBrand),
      false,
      ownerPhone || botNum
    );

    let groupMetadata: any = null;
    try {
      if (proxiedSock?.groupMetadata) {
        groupMetadata = await proxiedSock.groupMetadata(groupId);
      } else if (typeof sock?.groupMetadata === 'function') {
        groupMetadata = await getCachedGroupMetadata(sock, groupId);
      }
    } catch {}

    const metaParticipants = Array.isArray(groupMetadata?.participants) ? groupMetadata.participants : [];
    const botIsGroupAdmin = await isBotGroupAdmin(sock, groupId, ownerPhone, metaParticipants);
    if (!botIsGroupAdmin) {
      // Strictly send Welcome/Goodbye/Antifake ONLY from a session whose WhatsApp number is a Group Admin
      return;
    }

    await rt.sessionContext.runWithSession(
      { number: sessionNumber, sock: proxiedSock, getSock: () => proxiedSock },
      async () => {
        if (isJoinAction && gs.antifake) {
          const af = findFolderCommand('antifake');
          if (af && typeof af.handleGroupUpdate === 'function') {
            await af.handleGroupUpdate(proxiedSock, update, { groupMetadata });
          }
        }

        const participantEntries = (update.participants || [])
          .map((p: any) => {
            if (typeof p === 'string') return { id: p, phoneNumber: '', lid: p.endsWith('@lid') ? p : '' };
            return {
              id: p?.id || p?.jid || p?.participant || p?.phoneNumber || '',
              phoneNumber: p?.phoneNumber || (typeof p?.id === 'string' && p.id.endsWith('@s.whatsapp.net') ? p.id : ''),
              lid: p?.lid || (typeof p?.id === 'string' && p.id.endsWith('@lid') ? p.id : ''),
              name: p?.notify || p?.name || p?.verifiedName || '',
            };
          })
          .filter((entry: any) => Boolean(entry.id));

        if (!participantEntries.length) return;

        const eventActionTag = isJoinAction ? 'join' : 'leave';
        const eligibleEntries = participantEntries.filter((entry: any) => {
          const idKey = normalizeNum(entry.phoneNumber) || normalizeNum(entry.id) || String(entry.id);
          return claimCrossSessionDelivery(
            claimedGroupEventDeliveries,
            `${groupId}::${eventActionTag}::${idKey}`,
            sessionNumber
          );
        });
        if (!eligibleEntries.length) return;

        const mergedParticipants = [...metaParticipants, ...eligibleEntries];
        const sessionPrefs = botDb.getSessionFeaturePrefs(ownerPhone || botNum);
        const effectiveBotName =
          sessionPrefs.customBotName || hookTenantBrand?.botName || botDb.getSettings().bot_name || 'ALI-MD BOT';
        const memberCount = Array.isArray(groupMetadata?.participants) ? groupMetadata.participants.length : 0;
        const groupName = groupMetadata?.subject || 'WhatsApp Group';

        if (isJoinAction && gs.welcome) {
          const rawTemplate = (gs.welcomeMessage || '').trim();
          const template = LEGACY_WELCOME_DEFAULTS.has(rawTemplate) ? DEFAULT_WELCOME_TEMPLATE : rawTemplate;
          for (const entry of eligibleEntries) {
            await sendGroupNotification({
              type: 'welcome',
              sock,
              proxiedSock,
              groupId,
              groupName,
              memberCount,
              botName: effectiveBotName,
              template,
              entry,
              mergedParticipants,
            });
          }
        } else if (isLeaveAction && gs.goodbye) {
          const rawTemplate = (gs.goodbyeMessage || '').trim();
          const template = LEGACY_GOODBYE_DEFAULTS.has(rawTemplate) ? DEFAULT_GOODBYE_TEMPLATE : rawTemplate;
          for (const entry of eligibleEntries) {
            await sendGroupNotification({
              type: 'goodbye',
              sock,
              proxiedSock,
              groupId,
              groupName,
              memberCount,
              botName: effectiveBotName,
              template,
              entry,
              mergedParticipants,
            });
          }
        }
      }
    );
  } catch (err: any) {
    console.warn(`[groupParticipantsHook] ${err?.message || err}`);
  }
}
