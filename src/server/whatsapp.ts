import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { AsyncLocalStorage } from 'node:async_hooks';
import { createRequire } from 'module';
import pino from 'pino';
import axios from 'axios';
import sharp from 'sharp';
import baileysPkg, {
  DisconnectReason,
  useMultiFileAuthState,
  makeCacheableSignalKeyStore,
  fetchLatestBaileysVersion,
  fetchLatestWaWebVersion,
  Browsers,
  generateWAMessageFromContent,
  prepareWAMessageMedia,
  proto,
  type WASocket,
  type ConnectionState,
} from '@whiskeysockets/baileys';
import {
  CONNECTION_WELCOME_MESSAGE,
  CONNECTION_WELCOME_IMAGE_URL,
  formatConnectionWelcomeMessage,
  extractMessageContentText,
  handleCommand,
  isMenuCommand,
  isMenuOverviewQuery,
  shouldSendMenuGooglePromo,
  shouldAttachBannerToCommandReply,
  buildMenuGooglePromoPayload,
  isSwipeCarouselCommand,
  isPairCommand,
  parsePairCommandArgs,
  resolvePendingPairModeReply,
  resolveEffectivePairCustomCode,
  extractSenderPhoneForPair,
  resolveRenderPairingApiUrl,
  formatPairUsageMessage,
  formatPairAppSelectionMessage,
  formatPairCodeMessage,
  buildPairStep1InteractiveOptions,
  buildPairStep2InteractiveOptions,
  isBotCommand,
  isButtonAlias,
  resolveIncomingCommand,
  resolveSectionFromMenuQuery,
  getCategorySubmenuMessage,
  formatUptime,
  formatBotLocalTime,
  DEFAULT_MENU_IMAGE_URL,
} from '../bot/commands.ts';
import {
  setRuntimeSessionBridge,
  setOnGroupStoreMutatedListener,
  reloadRuntimeDatabaseFromBridge,
  recordGroupActivity,
  runPassiveFolderHooks,
  runGroupParticipantsHooks,
  isBotGroupAdmin,
  isGroupAdminProtectedCommand,
  invalidateGroupMetadataCache,
  trimGroupMetadataCache,
  getCachedGroupMetadata,
  refreshGroupMetadataCache,
  primeGroupMetadataCache,
  patchGroupMetadataCache,
  patchGroupMetadataParticipantsCache,
  getCachedProfilePictureUrl,
  reloadFolderCommandFile,
} from '../bot/folderCommandExecutor.ts';
import {
  hydrateCommandsFromGitHubRepo,
  isGitHubCommandsSyncActive,
  parseCommandHeaderMetadata,
  scanLocalCustomCommandFiles,
} from './githubCommandsSync.ts';
import {
  isGitHubConfigSyncActive,
  loadLocalBotConfigFromDisk,
  pullBotConfigFromGitHub,
  pushBotSettingsToGitHub,
} from './githubConfigSync.ts';
import {
  cleanSessionPhone,
  createRemoteSessionSocketProxy,
  extractVaultBackedWorkerSessions,
  isAllowedRemoteSocketMethod,
  phoneNumbersMatch,
} from './unifiedSessionFabric.ts';
import {
  buildTenantBrandConfig,
  sanitizeBrandText,
  sanitizeOutgoingPayload,
  shouldForwardCommandReply,
  shouldPreserveChannelData,
} from '../bot/brandingSanitizer.ts';
import {
  CHANNEL_AUTO_REACT_SETTING_KEY,
  normalizeChannelAutoReactConfig,
  findMatchingAutoReactRule,
  extractNewsletterPostInfo,
  extractNewsletterServerIds,
  findNewChannelPostServerIds,
  boostChannelPostAcrossSessions,
  mergeBoostResults,
  normalizeNewsletterJidStrict,
  type BoostPostResult,
  type LiveBoostSession,
} from '../bot/channelAutoReact.ts';
import { findFeiCommand } from '../bot/commandCatalog.ts';
import {
  resolveMultiSessionCommandOwnership,
  buildPublicCommandClaimKey,
  type LiveSessionIdentity,
  parseModeCommand,
  formatModeStatusMessage,
  formatModeChangedMessage,
} from '../bot/modeControl.ts';
import {
  cacheIncomingMessage,
  getCachedMessage,
  getBaileysMessageForRetry,
  inspectMessageMediaMeta,
  markKnownViewOnceMessage,
  isKnownViewOnceId,
  getCachedViewOnceBuffer,
  cacheStatusMessage,
  getCachedStatusMessage,
  getCachedGeneralMediaBuffer,
  downloadMediaBufferFromMessage,
  triggerGeneralMediaPreDownload,
  extractEditedMessageDetails,
  getPreviousTextForEditedMessage,
  registerKnownSessionJids,
  recordKnownContactName,
  trimMemoryCachesForPressure,
  type EditedMessageDetails,
} from '../bot/messageCache.ts';
import {
  parseSessionFeatureCommand,
  validateCustomPrefix,
  validateCustomBotName,
  formatMyBotDashboard,
  formatAutoStatusMenuMessage,
  pickAutoReactEmoji,
  AUTO_REACT_RANDOM_EMOJIS,
  shouldAutoReactToMessage,
  applyAutoReactCommandAction,
  applyAutoReplyCommandAction,
  findMatchingAutoReplyRule,
  formatAutoReplyMenuMessage,
  applyAntiBugCommandAction,
  inspectBugMessagePayload,
  evaluateBugBotBurst,
  isEligibleForBugBurstTracking,
  measureNonBinaryProtobufSize,
  parseBugTestCommandArgs,
  shouldInspectForAntiBug,
  buildAntiBugTestPayload,
  formatAntiBugMenuMessage,
  type BugBurstState,
  formatAfkDuration,
  DEFAULT_AFK_REASON,
  applyAutoSocialDlCommandAction,
  parseGcTimeCommandArgs,
  parseToggleBooleanArg,
  extractAutoStatusReplyArg,
  isViewableStatusMessage,
  isOwnStatusBroadcast,
  buildStatusReadKeys,
  dispatchStatusViewReceipt,
  buildStatusReactCandidates,
  dispatchStatusReaction,
  buildStatusReplyTargets,
  dispatchStatusReply,
  resolvePresenceTargetJids,
  shouldTriggerPresenceForMessage,
  buildPresencePulseSequence,
  buildMessageReadKeys,
  matchesViewOnceReactEmoji,
  applyAutoVvCommandAction,
  formatAutoVvMenuMessage,
  type PresencePulseStep,
  type ParsedSessionFeatureCommand,
  type SessionFeaturePrefs,
} from '../bot/sessionFeatures.ts';
import {
  buildInteractiveRelayAdditionalNodes,
  buildTopLevelInteractiveMessageContent,
  resolveInteractiveUserJid,
  sanitizeInteractiveContextInfo,
  shouldSendPairFallbackOnOutcome,
} from '../bot/interactivePayload.ts';
import {
  buildDeleteChatPayloads,
  buildSpamReportIqPayloads,
  findBlockedTargetJid,
  normalizeBroadcastPhone,
  runWithConcurrency,
  SENDER_BROADCAST_FAST_TIMINGS,
  validateSenderBroadcastRequest,
  buildSenderBroadcastSummary,
  type BroadcastDeliveryItem,
} from '../utils/senderBroadcast.ts';
import {
  extractTikTokUrl,
  shouldAutoDownloadTikTok,
  applyAutoTikTokCommandAction,
  buildChannelForwardContext,
  buildChannelForwardContextOrFallback,
  buildMediaChannelForwardContext,
  extractNewsletterFromMexPayload,
  extractLatestNewsletterServerMsgId,
  buildViewChannelInteractiveButton,
  normalizeNewsletterJid,
  resolveAndDownloadTikTok,
  downloadTikTokVideoWithFallback,
  formatAutoTikTokCaption,
} from '../bot/autoTiktok.ts';
import {
  extractSocialMediaUrl,
  shouldAutoDownloadSocial,
  shouldAutoDownloadTikTokLink,
  resolveAndDownloadSocialMedia,
  formatAutoSocialCaption,
  type SocialMediaLinkMatch,
} from '../bot/autoSocialDl.ts';
import { Readable } from 'stream';
import {
  normalizePhoneNumber,
  sanitizePairingCode,
  parseAutoJoinLink,
  extractGroupInviteCode,
  getAlternateWhatsAppPairingPhones,
  classifyWhatsAppPairingError,
} from '../utils/phone.ts';
import {
  parseMexPayloadSafely,
  extractRichNewsletterMeta,
  isBenignNewsletterFollowError,
  isGenericChannelLabel,
  normalizeChannelInviteCode,
  fetchChannelInviteWebHint,
  resolveChannelInviteMultiStrategyWithSocket,
} from '../utils/newsletterPayload.ts';
import {
  BoundedImageBufferCache,
  normalizeImageStreamToJpeg,
  pruneMediaStreamTempFiles,
  type ImageBufferCacheStats,
} from '../utils/mediaCache.ts';
import {
  clusterBalancer,
  getDefaultHerokuWorkerUrls,
  normalizeWorkerBaseUrl,
  parseClusterWorkerUrls,
  resolveEffectiveClusterWorkerUrls,
  resolveEffectiveLocalMaxSessions,
  selectClusterNodeForPairing,
} from './clusterBalancer.ts';
import {
  sessionCloudSync,
  PROCESS_BOOT_INSTANCE_ID,
  selectEssentialAuthFiles,
  isVaultOwnedByAnotherNode,
  evaluateForeignVaultTakeover,
  probeVaultOwnerHealth,
  evaluateCloudVaultPushSafety,
  evaluateVaultShrinkGuard,
  mergePreservedVaultSessions,
  mergeRemoteVaultProtection,
  mergeRemoteSettingsVaultProtection,
  planVaultSessionRestore,
  normalizeClusterUrlKey,
  DEFAULT_FALLBACK_RENDER_URL,
  PAIRING_DB_SYNC_DELAY_MS,
  PAIRING_CLOUD_SYNC_DELAY_MS,
  type MultiSessionVault,
  type SettingsVault,
  type VaultSessionEntry,
} from './sessionCloudSync.ts';
import {
  countTenantUsersInSnapshot,
  mergeTenantPlatformSnapshotJson,
} from './tenantSnapshotMerge.ts';
import {
  supabaseVault,
  isSupabaseVaultConfigured,
  mergeClusterServerStates,
  sanitizeNodeScope,
  buildWorkerNodeScope,
} from './supabaseVault.ts';
import {
  AbsentRecoveryLimiter,
  withTimeout,
  buildCachedImageProtoPayload,
  evaluatePrimaryWatchdogAction,
  evaluateSecondaryStuckConnecting,
  computeReconnectDelayMs,
  evaluateDisconnectAutoClear,
  DEFAULT_FALLBACK_WA_VERSION,
  pickHighestWaVersion,
  parseWaClientRevisionFromText,
  SessionSyncThrottle,
  RetryBackoff,
  AsyncConcurrencyLimiter,
  evaluateMemoryPressureLevel,
  BoundedTtlCache,
  selectEssentialAuthFileNames,
  extractCredsOwnerTokens,
  createMonitoredSignalKeyStore,
  shouldAllowFreshAppendCommand,
  isRateOverlimitError,
  retryOnRateOverlimit,
  getOrCreateSocketRateLimitGate,
  isSocketInRateLimitCooldown,
  shouldPullGitHubVaultOnBoot,
  resolveNodeScopeAfterDiscovery,
  selectPrimaryRestoreBackup,
  evaluateRestartExecutionPlan,
  evaluateLocalSessionConnectionStatus,
  evaluateMissingDiskSecondaryRecovery,
  evaluateClusterRoleFromDiscovery,
  collectGroupParticipantLidPnPairs,
  planVaultSessionFileWrites,
  evaluateBootRestore401Recovery,
  evaluateClusterIdentityHintSafety,
  evaluatePreOpenLoginRecovery,
  shouldRetryPairingAsFreshLogin,
  shouldRecoverPostPair401OnTempSocket,
  shouldBypassAndroidOnPairingRetry,
  PAIR_RETRY_FALLBACK_TTL_MS,
  shouldFallbackToChromeOnPairingIqError,
  shouldRecordPairingFailureOnClose,
  evaluateInitialAppStateSyncAction,
  resolveInitialAppStateSyncCollections,
  shouldReuseActivePairingSession,
  classifySignalDecryptionError,
  extractDecryptionFailurePeerJids,
  jidToCandidateSignalAddressKeys,
  SignalDecryptionRecovery,
} from '../bot/runtimeResilience.ts';
import { botDb, type AutoJoinRecord } from './db.ts';
import { keepAliveService, isPlaceholderUrl } from './keepAlive.ts';
import {
  tenantPlatform,
  flushTenantSnapshotToDbNow,
  markTenantSnapshotClean,
  MULTI_TENANT_SNAPSHOT_SETTING_KEY,
  type TenantRuntimeBrand,
} from './tenantPlatform.ts';

// Optimize libvips (Sharp) native memory footprint for 512MB Render containers
sharp.cache(false);
sharp.concurrency(1);

const makeWASocket: any = (baileysPkg as any).default || baileysPkg;

// Ensure WhatsApp Native Sound Sticker (Field 134 audioStickerMessage) proto encode/decode
// patch is active immediately on boot for both incoming & outgoing sound stickers.
try {
  const _req = createRequire(import.meta.url);
  const _soundStickerProto = _req(path.resolve(process.cwd(), 'src', 'bot-runtime', 'lib', 'soundStickerProto.cjs'));
  _soundStickerProto.installSoundStickerProtoPatch(proto);
} catch (err) {
  console.warn('[SoundStickerProto] Early proto patch skipped:', (err as any)?.message || err);
}

export type CompanionMode = 'android' | 'smb_android' | 'chrome';

const groupSendQueueAls = new AsyncLocalStorage<Set<string>>();
const groupSendTailBySocket = new WeakMap<object, Map<string, Promise<void>>>();

async function withSerializedGroupSend<T>(
  sock: object,
  jid: string,
  task: () => Promise<T>
): Promise<T> {
  if (!jid || !jid.endsWith('@g.us')) {
    return await task();
  }
  const activeSet = groupSendQueueAls.getStore();
  if (activeSet && activeSet.has(jid)) {
    return await task();
  }
  let perGroupMap = groupSendTailBySocket.get(sock);
  if (!perGroupMap) {
    perGroupMap = new Map<string, Promise<void>>();
    groupSendTailBySocket.set(sock, perGroupMap);
  }
  const prevTail = perGroupMap.get(jid) || Promise.resolve();
  let releaseCurrent!: () => void;
  const currentSlot = new Promise<void>((resolve) => {
    releaseCurrent = resolve;
  });
  const nextTail = prevTail.catch(() => {}).then(() => currentSlot);
  perGroupMap.set(jid, nextTail);

  try {
    await prevTail.catch(() => {});
    const nextSet = new Set(activeSet || []);
    nextSet.add(jid);
    return await groupSendQueueAls.run(nextSet, task);
  } finally {
    releaseCurrent();
    if (perGroupMap.get(jid) === nextTail) {
      perGroupMap.delete(jid);
    }
  }
}

function readLocalAuthDirSnapshot(dirPath: string): {
  localFiles: Record<string, string>;
  localCredsMtimeMs: number;
} {
  const localFiles: Record<string, string> = {};
  let localCredsMtimeMs = 0;
  try {
    if (fs.existsSync(dirPath)) {
      for (const f of fs.readdirSync(dirPath)) {
        if (!f.endsWith('.json')) continue;
        const fullPath = path.join(dirPath, f);
        try {
          localFiles[f] = fs.readFileSync(fullPath, 'utf-8');
          if (f === 'creds.json') {
            localCredsMtimeMs = fs.statSync(fullPath).mtimeMs || 0;
          }
        } catch {}
      }
    }
  } catch {}
  return { localFiles, localCredsMtimeMs };
}

const COMPANION_MODE_FILE = 'companion_mode.json';

export function isAndroidCompanionMode(mode?: unknown): boolean {
  return mode === 'android' || mode === 'smb_android';
}

export function normalizeCompanionMode(
  requestedMode?: unknown,
  fallback: CompanionMode = 'android'
): CompanionMode {
  const raw = String(requestedMode || '').trim().toLowerCase();
  if (raw === 'android' || raw === 'whatsapp' || raw === 'regular') return 'android';
  if (raw === 'smb_android' || raw === 'business' || raw === 'whatsapp_business' || raw === 'smb') {
    return 'smb_android';
  }
  if (raw === 'chrome' || raw === 'web') return 'chrome';
  return fallback;
}

export function describeCompanionMode(mode: CompanionMode): string {
  if (mode === 'android') return 'WhatsApp Android Companion (View-Once Ready)';
  if (mode === 'smb_android') return 'WhatsApp Business Android Companion (View-Once Ready)';
  return 'Ubuntu Chrome Web';
}

export function readCompanionMode(sessionDir: string): CompanionMode {
  try {
    const filePath = path.join(sessionDir, COMPANION_MODE_FILE);
    if (!fs.existsSync(filePath)) return 'chrome';
    const raw = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
    return normalizeCompanionMode(raw?.mode, 'chrome');
  } catch {
    return 'chrome';
  }
}

export function writeCompanionMode(sessionDir: string, mode: CompanionMode): void {
  try {
    if (!fs.existsSync(sessionDir)) {
      fs.mkdirSync(sessionDir, { recursive: true });
    }
    fs.writeFileSync(
      path.join(sessionDir, COMPANION_MODE_FILE),
      JSON.stringify({ mode, updatedAt: Date.now() }),
      'utf-8'
    );
  } catch {}
}

export function resolveQrCompanionMode(requestedMode?: unknown): CompanionMode {
  return normalizeCompanionMode(requestedMode, 'android');
}

const TENANT_BINDING_FILE = 'tenant_binding.json';

export interface TenantQrBindingMeta {
  tenantUserId?: string;
  tenantBrand?: TenantRuntimeBrand | null;
  mainSiteOnly?: boolean;
  updatedAt?: number;
}

export function compactTenantBrandForBindingFile(
  brand?: TenantRuntimeBrand | null
): TenantRuntimeBrand | null {
  if (!brand || !brand.botName) return null;
  const uid = String(brand.userId || '').trim();
  const rawLogo = String(brand.logoUrl || '').trim();
  const compactLogo =
    uid && rawLogo.startsWith('data:') && rawLogo.length > 12 * 1024
      ? `tenant-logo://${uid}`
      : rawLogo;
  return {
    ...brand,
    logoUrl: compactLogo,
  };
}

export function writeTenantBinding(
  sessionDir: string,
  binding?: TenantQrBindingMeta | null
): void {
  try {
    const filePath = path.join(sessionDir, TENANT_BINDING_FILE);
    if (!binding || (!binding.mainSiteOnly && !binding.tenantUserId && !binding.tenantBrand)) {
      if (fs.existsSync(filePath)) {
        fs.unlinkSync(filePath);
      }
      return;
    }
    if (!fs.existsSync(sessionDir)) {
      fs.mkdirSync(sessionDir, { recursive: true });
    }
    const updatedAt = Number(binding.updatedAt || 0) > 0 ? Number(binding.updatedAt) : Date.now();
    if (binding.mainSiteOnly) {
      fs.writeFileSync(
        filePath,
        JSON.stringify({
          mainSiteOnly: true,
          updatedAt,
        }),
        'utf-8'
      );
      return;
    }
    const compactBrand = compactTenantBrandForBindingFile(binding.tenantBrand);
    fs.writeFileSync(
      filePath,
      JSON.stringify({
        tenantUserId: binding.tenantUserId || compactBrand?.userId || '',
        tenantBrand: compactBrand,
        updatedAt,
      }),
      'utf-8'
    );
  } catch {}
}

export function readTenantBinding(sessionDir: string): TenantQrBindingMeta | null {
  try {
    const filePath = path.join(sessionDir, TENANT_BINDING_FILE);
    if (!fs.existsSync(filePath)) return null;
    const raw = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
    if (!raw || (!raw.mainSiteOnly && !raw.tenantUserId && !raw.tenantBrand)) return null;
    const updatedAt = Number(raw.updatedAt || 0);
    if (raw.mainSiteOnly) {
      return {
        mainSiteOnly: true,
        updatedAt: Number.isFinite(updatedAt) && updatedAt > 0 ? updatedAt : undefined,
      };
    }
    return {
      tenantUserId: typeof raw.tenantUserId === 'string' ? raw.tenantUserId : undefined,
      tenantBrand: raw.tenantBrand || null,
      updatedAt: Number.isFinite(updatedAt) && updatedAt > 0 ? updatedAt : undefined,
    };
  } catch {
    return null;
  }
}

export function ensureTenantBindingFileForPhone(sessionDir: string, phone: string): void {
  try {
    const cleanPhone = String(phone || '').replace(/\D/g, '');
    if (!sessionDir || !cleanPhone || !/^\d{7,16}$/.test(cleanPhone)) return;
    const brand = tenantPlatform.resolveTenantBrandByPhone(cleanPhone);
    const existing = readTenantBinding(sessionDir);
    if (!brand) {
      // Only remove stale tenant_binding.json when the phone has an explicit newer Main-Site unbind tombstone.
      // Do NOT delete during Worker cold reboot before cluster sync hydrates bot_configurations!
      if (existing && !existing.mainSiteOnly && tenantPlatform.isPhoneUnboundSince(cleanPhone, existing.updatedAt || 0)) {
        writeTenantBinding(sessionDir, null);
      }
      return;
    }
    const compactBrand = compactTenantBrandForBindingFile(brand);
    if (!compactBrand) return;
    if (
      existing &&
      !existing.mainSiteOnly &&
      existing.tenantUserId === (compactBrand.userId || '') &&
      existing.tenantBrand?.botName === compactBrand.botName &&
      existing.tenantBrand?.ownerName === compactBrand.ownerName &&
      existing.tenantBrand?.logoUrl === compactBrand.logoUrl &&
      existing.tenantBrand?.channelUrl === compactBrand.channelUrl &&
      existing.tenantBrand?.channelJid === compactBrand.channelJid &&
      existing.tenantBrand?.channelName === compactBrand.channelName
    ) {
      return;
    }
    writeTenantBinding(sessionDir, {
      tenantUserId: compactBrand.userId || undefined,
      tenantBrand: compactBrand,
      updatedAt: Date.now(),
    });
  } catch {}
}

export function applyTenantBindingForPhone(
  sessionDir: string,
  phone: string,
  options?: { recordQrEvent?: boolean }
): void {
  try {
    const cleanPhone = String(phone || '').replace(/\D/g, '');
    if (!cleanPhone || !/^\d{7,16}$/.test(cleanPhone)) return;
    const binding = readTenantBinding(sessionDir);
    if (!binding) return;

    if (binding.mainSiteOnly) {
      tenantPlatform.unbindPhoneFromTenants(cleanPhone, binding.updatedAt || Date.now());
      writeTenantBinding(sessionDir, null);
      flushTenantSnapshotToDbNow();
      return;
    }

    const bindingTs = Number(binding.updatedAt || 0);
    if (tenantPlatform.isPhoneUnboundSince(cleanPhone, bindingTs)) {
      // Stale disk/backup tenant_binding.json predating an explicit Main-Site unbind — scrub it!
      writeTenantBinding(sessionDir, null);
      return;
    }

    const targetUserId = binding.tenantUserId || binding.tenantBrand?.userId || '';
    const freshDbBrand = targetUserId ? tenantPlatform.getRuntimeBrandByUserId(targetUserId) : null;
    const effectiveBrand = freshDbBrand || binding.tenantBrand || null;
    if (effectiveBrand) {
      tenantPlatform.registerExternalPhoneBrand(cleanPhone, effectiveBrand, bindingTs || Date.now());
    }
    if (targetUserId && tenantPlatform.getBotConfigByUserId(targetUserId)) {
      if (options?.recordQrEvent) {
        tenantPlatform.recordTenantQrScanCompleted(targetUserId, cleanPhone, 'Server 1 (Primary)');
        flushTenantSnapshotToDbNow();
      } else if (!tenantPlatform.isPhonePairedForTenant(targetUserId, cleanPhone)) {
        tenantPlatform.recordPhonePairedForTenant(targetUserId, cleanPhone, 'Server 1 (Primary)');
        flushTenantSnapshotToDbNow();
      }
    }
  } catch {}
}

/**
 * Empirically verified against WhatsApp's live `link_code_companion_reg` servers:
 * WhatsApp accepts BOTH `Browsers.android('Chrome')` (`Platform.ANDROID` +
 * `DeviceProps.PlatformType.ANDROID_PHONE`) and `['Chrome', 'SMBAndroid', '']`
 * (`Platform.SMB_ANDROID` + `ANDROID_PHONE`) during 8-Digit Pairing Code WITH
 * `<iq type="result">` (zero `400 bad-request`), PROVIDED the IQ's
 * `companion_platform_id` is `'1'` and `companion_platform_display` is
 * `'Chrome (Ubuntu)'`! This registers the linked device as `Android (Chrome)`
 * so native `.vv` / `.vv2` View-Once media works on Pairing Code AND QR Scan.
 */
export function resolvePairingCompanionMode(requestedMode?: unknown): CompanionMode {
  return normalizeCompanionMode(requestedMode, 'android');
}

/**
 * Resolves the Baileys companion identity used for an 8-digit Pairing Code handshake.
 * Uses native Android companion (`'android'` -> `Browsers.android('Chrome')`) for Personal
 * WhatsApp and `'smb_android'` (`['Chrome', 'SMBAndroid', '']`) for WhatsApp Business on
 * the first attempt so View-Once (`.vv` / `.vv2` / `.autovv`) media is delivered natively.
 * If a specific phone number stalls or rejects, `shouldBypassAndroidOnPairingRetry` and
 * `evaluatePreOpenLoginRecovery` automatically fall back to Chrome Web (`'chrome'`) so
 * pairing still finishes smoothly without affecting other numbers.
 */
export function resolvePairingHandshakeMode(requestedMode?: unknown): CompanionMode {
  return resolvePairingCompanionMode(requestedMode);
}

export function getBrowserForCompanionMode(mode: CompanionMode): [string, string, string] {
  if (mode === 'android') return Browsers.android('Chrome');
  if (mode === 'smb_android') return ['Chrome', 'SMBAndroid', ''];
  return Browsers.ubuntu('Chrome');
}

/**
 * Returns true ONLY when a WhatsApp `w:biz` business profile contains concrete
 * Business metadata (category, description, address, email, website, or hours),
 * preventing false positives on personal WhatsApp accounts.
 */
export function isBusinessProfileDetected(profile: any): boolean {
  if (!profile || typeof profile !== 'object') return false;
  if (typeof profile.category === 'string' && profile.category.trim().length > 0) return true;
  if (typeof profile.description === 'string' && profile.description.trim().length > 0) return true;
  if (typeof profile.address === 'string' && profile.address.trim().length > 0) return true;
  if (typeof profile.email === 'string' && profile.email.trim().length > 0) return true;
  if (Array.isArray(profile.website) && profile.website.some((w: unknown) => String(w || '').trim().length > 0)) {
    return true;
  }
  if (typeof profile.business_hours?.timezone === 'string' && profile.business_hours.timezone.trim().length > 0) {
    return true;
  }
  if (Array.isArray(profile.business_hours?.business_config) && profile.business_hours.business_config.length > 0) {
    return true;
  }
  return false;
}

/**
 * Aligns stored companion mode with the primary phone's actual platform reported
 * by WhatsApp inside `pair-success` (`creds.platform`: `smba`/`smbi` for
 * WhatsApp Business vs `android`/`iphone` for Personal WhatsApp).
 * Prevents post-pair `401 cco` / `516` disconnects when a Business user pairs
 * via Regular mode or vice versa.
 */
export function reconcileCompanionModeWithCredsPlatform(
  currentMode: CompanionMode,
  credsPlatform?: unknown
): CompanionMode {
  const platform = String(credsPlatform || '').trim().toLowerCase();
  if (!platform) return currentMode;
  if (platform === 'smba' || platform === 'smbi') {
    return currentMode === 'android' ? 'smb_android' : currentMode;
  }
  if (platform === 'android' || platform === 'iphone') {
    return currentMode === 'smb_android' ? 'android' : currentMode;
  }
  return currentMode;
}

/**
 * Determines whether a pairing socket closing after handshake should be finalized
 * (reconnect using the newly issued `creds.json`) instead of being wiped as abandoned.
 * Handles WhatsApp's standard `515` restartRequired, WhatsApp Business `516` post-pair
 * stream close, and `isNewLogin` / populated `creds.account` closes.
 */
export function shouldFinalizePairedSessionOnClose(params: {
  statusCode?: number;
  pairAccepted?: boolean;
  isNewLoginReceived?: boolean;
  creds?: any;
}): boolean {
  const { statusCode, pairAccepted, isNewLoginReceived, creds } = params;
  if (statusCode === DisconnectReason.restartRequired || statusCode === 515) {
    return true;
  }
  if (statusCode === 516) {
    return Boolean(isNewLoginReceived || pairAccepted || (creds?.account && creds?.me?.id));
  }
  if (statusCode === DisconnectReason.loggedOut || statusCode === 401) {
    return false;
  }
  if (isNewLoginReceived || pairAccepted) {
    return true;
  }
  return Boolean(creds?.account && creds?.me?.id);
}

/**
 * Only fire Baileys initial login queries (`fetchProps`, `fetchBlocklist`,
 * `fetchPrivacySettings`) and critical app-state sync on a brand-newly paired
 * session (`accountSyncCounter === 0`, not a startup restore). This ensures the
 * WhatsApp mobile app exits "Logging in..." immediately after pairing while
 * preventing query bursts / 429 storms when restoring dozens of existing sessions.
 */
export function shouldFireInitQueriesForCreds(creds: any, isRestore = false): boolean {
  if (isRestore) return false;
  const syncCounter = Number(creds?.accountSyncCounter || 0);
  return !Number.isFinite(syncCounter) || syncCounter <= 0;
}

/**
 * Allows Baileys to process INITIAL_BOOTSTRAP (required so WhatsApp exits
 * "Logging in..." cleanly and populates initial LID-PN mappings), ON_DEMAND
 * (`fetchMessageHistory`), and NON_BLOCKING_DATA history sync notifications
 * while skipping heavy RECENT / FULL / PUSH_NAME / STATUS blobs so commands
 * remain instant with zero 20s startup stall.
 */
export function shouldSyncBotHistoryMessage(historyMsg: any): boolean {
  const syncType = historyMsg?.syncType;
  const INITIAL_BOOTSTRAP = proto?.HistorySync?.HistorySyncType?.INITIAL_BOOTSTRAP ?? 0;
  const ON_DEMAND = proto?.HistorySync?.HistorySyncType?.ON_DEMAND ?? 5;
  const NON_BLOCKING_DATA = proto?.HistorySync?.HistorySyncType?.NON_BLOCKING_DATA ?? 6;
  return (
    syncType === INITIAL_BOOTSTRAP ||
    syncType === ON_DEMAND ||
    syncType === NON_BLOCKING_DATA ||
    syncType === 'INITIAL_BOOTSTRAP' ||
    syncType === 'ON_DEMAND' ||
    syncType === 'NON_BLOCKING_DATA'
  );
}

/**
 * Inspects a raw incoming `<message>` stanza before Baileys' `handleMessage` runs.
 * Rewrites `view_once_unavailable_fanout` (which Baileys skips for PDO) to `'view_once'`
 * so Baileys BOTH sets `fullMessage.key.isViewOnce = true` in `decodeMessageNode`
 * AND automatically triggers `requestPlaceholderResend`.
 */
export function rewriteViewOnceUnavailableStanza(
  node: any,
  selfJids?: { id?: string | null; lid?: string | null }
): {
  matched: boolean;
  msgId?: string;
  candidateChats: string[];
  altJid?: string;
  participant?: string;
  participantAlt?: string;
  fromMe?: boolean;
} {
  const empty = { matched: false, candidateChats: [] as string[] };
  if (!node || !Array.isArray(node.content)) return empty;

  const stripDevice = (val: unknown): string => {
    const s = String(val || '').trim();
    return s ? s.replace(/:\d+@/, '@') : '';
  };
  const bareDigits = (val: unknown): string =>
    String(val || '').split('@')[0].split(':')[0].replace(/\D/g, '');

  let matched = false;
  for (const child of node.content) {
    if (child && child.tag === 'unavailable') {
      const uType = child.attrs?.type;
      if (
        uType === 'view_once' ||
        uType === 'view_once_unavailable_fanout' ||
        uType === 'view_once_pdo'
      ) {
        matched = true;
        // Keep/normalize to 'view_once' so decode-wa-message sets key.isViewOnce = true
        // AND messages-recv runs requestPlaceholderResend instead of dropping the fanout!
        child.attrs = { ...(child.attrs || {}), type: 'view_once' };
      }
    }
  }

  if (!matched) return empty;

  const attrs = node.attrs || {};
  const msgId = String(attrs.id || '').trim() || undefined;
  const fromJid = stripDevice(attrs.from);
  const altJid =
    stripDevice(attrs.sender_pn) ||
    stripDevice(attrs.sender_lid) ||
    stripDevice(attrs.peer_recipient_pn) ||
    stripDevice(attrs.peer_recipient_lid) ||
    stripDevice(attrs.recipient_pn) ||
    stripDevice(attrs.recipient_lid) ||
    stripDevice(attrs.recipient) ||
    undefined;
  const participant = stripDevice(attrs.participant) || undefined;
  const participantAlt =
    stripDevice(attrs.participant_pn) || stripDevice(attrs.participant_lid) || undefined;

  const candidateChats = Array.from(
    new Set(
      [
        fromJid,
        stripDevice(attrs.sender_pn),
        stripDevice(attrs.sender_lid),
        stripDevice(attrs.peer_recipient_pn),
        stripDevice(attrs.peer_recipient_lid),
        stripDevice(attrs.recipient),
        stripDevice(attrs.recipient_pn),
        stripDevice(attrs.recipient_lid),
      ].filter(Boolean)
    )
  );

  const selfIdDigits = bareDigits(selfJids?.id);
  const selfLidDigits = bareDigits(selfJids?.lid);
  const actorDigits = bareDigits(participant || fromJid);
  const actorAltDigits = bareDigits(participantAlt || attrs.sender_pn || attrs.sender_lid);
  let fromMe: boolean | undefined;
  if (selfIdDigits || selfLidDigits) {
    const matchesSelf = (d: string) =>
      Boolean(d && ((selfIdDigits && d === selfIdDigits) || (selfLidDigits && d === selfLidDigits)));
    if (matchesSelf(actorDigits) || matchesSelf(actorAltDigits)) {
      fromMe = true;
    } else if (actorDigits) {
      fromMe = false;
    }
  }

  return {
    matched: true,
    msgId,
    candidateChats,
    altJid,
    participant,
    participantAlt,
    fromMe,
  };
}

/**
 * Auto-Read (`sock.readMessages`) must NEVER mark incoming View-Once messages as read/opened,
 * because once marked opened the sender's phone or primary device may refuse media re-upload/PDO.
 */
export function shouldSkipAutoReadForMessage(msg: any): boolean {
  if (!msg) return false;
  const msgId = String(msg?.key?.id || '').trim();
  if (msg?.key?.isViewOnce) return true;
  if (msgId && isKnownViewOnceId(msgId)) return true;
  if (msg?.message) {
    const meta = inspectMessageMediaMeta(msg.message);
    if (meta.isViewOnce) return true;
  }
  return false;
}

/**
 * Refreshes stripped View-Once media URLs via `sock.updateMediaMessage` safely,
 * including `ptvMessage` (video notes) which Baileys' `assertMediaContent` does not
 * recognize natively unless temporarily wrapped as `videoMessage`.
 */
export async function refreshViewOnceMediaSafely(sock: any, msg: any): Promise<any | null> {
  if (!sock || typeof sock.updateMediaMessage !== 'function' || !msg?.message || !msg?.key?.id) {
    return null;
  }
  const meta = inspectMessageMediaMeta(msg.message);
  if (!meta.hasMediaKey || meta.hasUrl || meta.hasDirectPath) {
    return null;
  }

  const keyVariants: any[] = [];
  const seen = new Set<string>();
  const addKey = (k: any) => {
    if (!k?.remoteJid || !k?.id) return;
    const cleanRemote = String(k.remoteJid).replace(/:\d+@/, '@');
    const cleanPart = k.participant ? String(k.participant).replace(/:\d+@/, '@') : undefined;
    const sig = `${cleanRemote}|${Boolean(k.fromMe)}|${cleanPart || ''}|${k.id}`;
    if (seen.has(sig)) return;
    seen.add(sig);
    keyVariants.push({
      remoteJid: cleanRemote,
      fromMe: Boolean(k.fromMe),
      id: k.id,
      ...(cleanPart ? { participant: cleanPart } : {}),
    });
  };

  addKey(msg.key);
  if (msg.key?.remoteJidAlt) {
    addKey({
      ...msg.key,
      remoteJid: msg.key.remoteJidAlt,
      participant: msg.key.participantAlt || msg.key.participant,
    });
  }
  if (msg.key?.participantAlt && msg.key?.remoteJid) {
    addKey({
      ...msg.key,
      participant: msg.key.participantAlt,
    });
  }

  const isPtv = meta.mediaKeyName === 'ptvMessage';
  for (const key of keyVariants.slice(0, 4)) {
    try {
      let targetMessage = msg.message;
      if (isPtv) {
        // Temporarily unwrap ptvMessage -> videoMessage so Baileys' assertMediaContent succeeds
        const rawPtv =
          msg.message?.viewOnceMessageV2?.message?.ptvMessage ||
          msg.message?.viewOnceMessage?.message?.ptvMessage ||
          msg.message?.viewOnceMessageV2Extension?.message?.ptvMessage ||
          msg.message?.ephemeralMessage?.message?.viewOnceMessageV2?.message?.ptvMessage ||
          msg.message?.ptvMessage;
        if (!rawPtv) continue;
        targetMessage = {
          viewOnceMessageV2: {
            message: {
              videoMessage: { ...rawPtv },
            },
          },
        };
      }
      const refreshed = await Promise.race([
        sock.updateMediaMessage({ key, message: targetMessage }),
        new Promise((_, reject) => setTimeout(() => reject(new Error('mediaretry timeout')), 3000)),
      ]);
      const refreshedMsg = (refreshed as any)?.message;
      if (!refreshedMsg) continue;
      if (isPtv) {
        const refreshedVideo =
          refreshedMsg?.viewOnceMessageV2?.message?.videoMessage ||
          refreshedMsg?.videoMessage;
        if (refreshedVideo && (refreshedVideo.url || refreshedVideo.directPath)) {
          return {
            viewOnceMessageV2: {
              message: {
                ptvMessage: { ...refreshedVideo, viewOnce: true },
              },
            },
          };
        }
      } else {
        const refreshedMeta = inspectMessageMediaMeta(refreshedMsg);
        if (refreshedMeta.hasUrl || refreshedMeta.hasDirectPath) {
          return refreshedMsg;
        }
      }
    } catch {
      // try next key variant
    }
  }
  return null;
}

const CROCKFORD_ALPHABET = '123456789ABCDEFGHJKLMNPQRSTVWXYZ';

/**
 * Generates an 8-character WhatsApp Pairing Code using a verified `sock.query` IQ
 * (awaiting WhatsApp's `<iq type="result"><link_code_pairing_ref>` instead of
 * Baileys' fire-and-forget `sendNode`) with canonical Chrome Web companion headers
 * compatible with BOTH WhatsApp Messenger and WhatsApp Business.
 */
export async function requestVerifiedPairingCode(
  sock: WASocket,
  phoneNumber: string,
  customPairingCode?: string,
  _companionMode: CompanionMode = 'chrome',
  onBeforeSend?: () => void
): Promise<string> {
  const cleanPhone = String(phoneNumber || '').replace(/\D/g, '');
  if (!cleanPhone) {
    throw new Error('Phone number is required for pairing code.');
  }

  let pairingCode = customPairingCode ? sanitizePairingCode(customPairingCode) : '';
  if (!pairingCode) {
    const buf = crypto.randomBytes(5);
    let value = 0;
    let bitCount = 0;
    const chars: string[] = [];
    for (const byte of buf) {
      value = (value << 8) | (byte & 0xff);
      bitCount += 8;
      while (bitCount >= 5) {
        chars.push(CROCKFORD_ALPHABET.charAt((value >>> (bitCount - 5)) & 31));
        bitCount -= 5;
      }
    }
    if (bitCount > 0) {
      chars.push(CROCKFORD_ALPHABET.charAt((value << (5 - bitCount)) & 31));
    }
    pairingCode = chars.join('').slice(0, 8);
  }
  if (pairingCode.length !== 8) {
    throw new Error('Custom pairing code must be exactly 8 chars');
  }

  const creds: any = (sock as any).authState?.creds;
  if (!creds?.pairingEphemeralKeyPair?.public || !creds?.noiseKey?.public) {
    if (typeof onBeforeSend === 'function') {
      try {
        onBeforeSend();
      } catch {}
    }
    return await sock.requestPairingCode(cleanPhone, customPairingCode);
  }

  const previousCreds = {
    me: creds.me,
    pairingCode: creds.pairingCode,
  };
  const nextMe = {
    id: `${cleanPhone}@s.whatsapp.net`,
    name: '~',
  };
  creds.pairingCode = pairingCode;
  creds.me = nextMe;
  sock.ev.emit('creds.update', creds);

  const salt = crypto.randomBytes(32);
  const iv = crypto.randomBytes(16);
  const derivedKey = crypto.pbkdf2Sync(pairingCode, salt, 2 << 16, 32, 'sha256');
  const cipher = crypto.createCipheriv('aes-256-ctr', derivedKey, iv);
  const pubBuf = Buffer.from(creds.pairingEphemeralKeyPair.public);
  const ciphered = Buffer.concat([cipher.update(pubBuf), cipher.final()]);
  const wrappedPub = Buffer.concat([salt, iv, ciphered]);

  const generateMessageTag = (sock as any).generateMessageTag;
  const queryFn = (sock as any).query;
  const sendNodeFn = (sock as any).sendNode;
  const tagId = typeof generateMessageTag === 'function' ? generateMessageTag() : `pair_${Date.now()}`;

  const iqNode = {
    tag: 'iq',
    attrs: {
      to: 's.whatsapp.net',
      type: 'set',
      id: tagId,
      xmlns: 'md',
    },
    content: [
      {
        tag: 'link_code_companion_reg',
        attrs: {
          jid: nextMe.id,
          stage: 'companion_hello',
          should_show_push_notification: 'true',
        },
        content: [
          {
            tag: 'link_code_pairing_wrapped_companion_ephemeral_pub',
            attrs: {},
            content: wrappedPub,
          },
          {
            tag: 'companion_server_auth_key_pub',
            attrs: {},
            content: Buffer.from(creds.noiseKey.public),
          },
          {
            tag: 'companion_platform_id',
            attrs: {},
            content: '1',
          },
          {
            tag: 'companion_platform_display',
            attrs: {},
            content: 'Chrome (Ubuntu)',
          },
          {
            tag: 'link_code_pairing_nonce',
            attrs: {},
            content: Buffer.alloc(1),
          },
        ],
      },
    ],
  };

  if (typeof onBeforeSend === 'function') {
    try {
      onBeforeSend();
    } catch {}
  }

  if (typeof queryFn === 'function') {
    try {
      await Promise.race([
        queryFn(iqNode),
        new Promise((_, reject) =>
          setTimeout(() => reject(new Error('WhatsApp pairing IQ timed out. Please retry.')), 12000)
        ),
      ]);
    } catch (iqErr: any) {
      // Match Baileys v7.2.4: roll back unregistered creds so retries never look registered
      if (creds.pairingCode === pairingCode && creds.me === nextMe) {
        creds.pairingCode = previousCreds.pairingCode;
        creds.me = previousCreds.me;
        sock.ev.emit('creds.update', creds);
      }
      const decision = classifyWhatsAppPairingError(iqErr, cleanPhone);
      const classifiedErr: any = new Error(decision.userMessage);
      classifiedErr.iqCode = decision.iqCode;
      classifiedErr.retryAlternatePhone = decision.retryAlternatePhone;
      classifiedErr.retryTransient = decision.retryTransient;
      throw classifiedErr;
    }
  } else if (typeof sendNodeFn === 'function') {
    await sendNodeFn(iqNode);
  } else {
    return await sock.requestPairingCode(cleanPhone, customPairingCode);
  }

  return pairingCode;
}

export const requestAndroidCompanionPairingCode = requestVerifiedPairingCode;

export interface LogEntry {
  id: string;
  timestamp: string;
  message: string;
  type: 'info' | 'success' | 'warn' | 'error';
}

export interface PairedEventInfo {
  phoneNumber: string;
  displayName?: string | null;
  method: 'code' | 'qr';
  pairedAt: number;
}

export interface BotStatus {
  connected: boolean;
  connectionState: 'idle' | 'pairing' | 'connecting' | 'open' | 'close';
  pairingCode: string | null;
  phoneNumber: string | null;
  userJid: string | null;
  connectedAt: number | null;
  lastPairedEvent: PairedEventInfo | null;
  processUptimeSeconds: number;
  logs: LogEntry[];
  hasSession: boolean;
  workerStatus: 'operational' | 'restarting' | 'stopped';
  processedMessagesCount: number;
  executedCommandsCount: number;
  lastActivityAt: number | null;
  sessionHealth: 'Optimal' | 'Degraded' | 'Offline';
}

// Memory-bounded LRU + TTL cache for normalized WhatsApp menu images
const menuImageCache = new BoundedImageBufferCache({
  ttlMs: 15 * 60 * 1000, // 15-minute expiration TTL
  maxEntries: 12, // Max 12 cached images
  maxBytes: 4 * 1024 * 1024, // Max 4 MB total RAM budget
  maxSingleEntryBytes: 512 * 1024, // Max 512 KB per normalized JPEG
  sweepIntervalMs: 2 * 60 * 1000, // Active expiration sweep every 2 minutes
});

let menuImageCacheVersion = 0;

export function invalidateMenuImageCache(url?: string): void {
  menuImageCacheVersion++;
  menuImageCache.invalidate(url);
}

export function getImageBufferCacheStats(): ImageBufferCacheStats {
  return menuImageCache.getStats();
}

const FALLBACK_BANNER_KEY = '__fallback_default_banner__';
export function getFallbackBannerBuffer(): Buffer | null {
  const cached = menuImageCache.get(FALLBACK_BANNER_KEY);
  if (cached) return cached;

  const bannerPath = path.resolve(process.cwd(), 'data', 'assets', 'default_menu_banner.jpg');
  if (fs.existsSync(bannerPath)) {
    try {
      const buf = fs.readFileSync(bannerPath);
      menuImageCache.set(FALLBACK_BANNER_KEY, buf);
      return buf;
    } catch {
      // fallback
    }
  }
  return null;
}

async function getFallbackOwnerPortraitBuffer(): Promise<Buffer | null> {
  const portraitCandidates = [
    path.resolve(
      process.cwd(),
      'public',
      'assets',
      'aistudio',
      'file_00000000de588208b20749b6aeb2ed64_7f8debe1.png'
    ),
    path.resolve(process.cwd(), 'public', 'assets', 'alixbot-logo.png'),
    path.resolve(process.cwd(), 'public', 'bot', 'assets', 'alixbot-logo.png'),
    path.resolve(process.cwd(), 'dist', 'bot', 'assets', 'alixbot-logo.png'),
  ];
  for (const candidate of portraitCandidates) {
    if (fs.existsSync(candidate)) {
      try {
        const buf = await normalizeImageStreamToJpeg(fs.createReadStream(candidate));
        if (buf && buf.length > 0) return buf;
      } catch {}
    }
  }
  return getFallbackBannerBuffer();
}

/**
 * Resilient, streaming image buffer resolver for Baileys media messages.
 * Streams disk files and remote URLs directly through Sharp into a compact
 * WhatsApp-compliant JPEG buffer (< 150 KB) and caches it in BoundedImageBufferCache.
 */
export async function resolveImageBuffer(imgSrc: string): Promise<Buffer | null> {
  if (!imgSrc || typeof imgSrc !== 'string') {
    return getFallbackOwnerPortraitBuffer();
  }
  const clean = imgSrc.trim();
  if (!clean) {
    return getFallbackOwnerPortraitBuffer();
  }

  // 1. Check bounded LRU + TTL RAM cache for 0ms instantaneous response
  const cached = menuImageCache.get(clean);
  if (cached) {
    return cached;
  }

  const isTenantLogo = clean.startsWith('tenant-logo://');
  const tenantLogoUserId = isTenantLogo ? clean.slice('tenant-logo://'.length).trim() : '';

  const getPrimaryOriginForMedia = (): string => {
    try {
      const raw =
        String(botDb.getSetting('primary_server_url') || '').trim() ||
        String(process.env.PRIMARY_SERVER_URL || '').trim();
      const normalized = raw ? normalizeWorkerBaseUrl(raw) : '';
      return normalized ? normalized.replace(/\/+$/, '') : '';
    } catch {
      return '';
    }
  };

  try {
    let normalizedJpeg: Buffer | null = null;
    let effectiveSource = isTenantLogo
      ? tenantPlatform.resolveTenantLogoDataUrl(clean)
      : clean;

    // On Worker nodes where large base64 tenant logos were compacted to `tenant-logo://<userId>`,
    // fetch the creator's exact logo directly from Primary's `/api/tenants/logo/:userId` endpoint!
    if (isTenantLogo && !effectiveSource && tenantLogoUserId) {
      const primaryBase = getPrimaryOriginForMedia();
      if (primaryBase) {
        effectiveSource = `${primaryBase}/api/tenants/logo/${encodeURIComponent(tenantLogoUserId)}`;
      }
    }

    if (!effectiveSource) {
      return getFallbackOwnerPortraitBuffer();
    }

    // 2. Base64 Data URI
    if (effectiveSource.startsWith('data:image/')) {
      const parts = effectiveSource.split(',');
      if (parts.length > 1) {
        const rawBuffer = Buffer.from(parts[1], 'base64');
        normalizedJpeg = await normalizeImageStreamToJpeg(Readable.from([rawBuffer]));
      }
    }
    // 3. Local uploads path (streamed from disk instead of fs.readFileSync, with owner-only SQLite fallback)
    else if (effectiveSource.startsWith('/uploads/') || effectiveSource.startsWith('uploads/')) {
      const filename = effectiveSource.replace(/^\/?uploads\//, '');
      const localPath = path.resolve(process.cwd(), 'data', 'uploads', filename);
      if (fs.existsSync(localPath)) {
        normalizedJpeg = await normalizeImageStreamToJpeg(fs.createReadStream(localPath));
      } else {
        const ownerMenuUrl = String(botDb.getSetting('menu_image_url') || '').trim();
        const normalizedEff = effectiveSource.startsWith('/') ? effectiveSource : `/${effectiveSource}`;
        if (!isTenantLogo && ownerMenuUrl && normalizedEff === ownerMenuUrl) {
          const persistedUri = botDb.getSetting('menu_image_data_uri');
          if (persistedUri && persistedUri.startsWith('data:image/')) {
            const parts = persistedUri.split(',');
            if (parts.length > 1) {
              const rawBuffer = Buffer.from(parts[1], 'base64');
              normalizedJpeg = await normalizeImageStreamToJpeg(Readable.from([rawBuffer]));
            }
          }
        } else {
          // On a Worker node or after redeploy, try fetching missing `/uploads/...` from Primary
          const primaryBase = getPrimaryOriginForMedia();
          if (primaryBase) {
            try {
              const response = await axios.get(`${primaryBase}${normalizedEff}`, {
                responseType: 'stream',
                timeout: 4000,
                maxContentLength: 8 * 1024 * 1024,
              });
              if (response.status >= 200 && response.status < 300 && response.data) {
                normalizedJpeg = await normalizeImageStreamToJpeg(response.data as Readable);
              }
            } catch {}
          }
        }
      }
    }
    // 3b. Local public/dist assets path (/assets/... or /bot/assets/...)
    else if (
      effectiveSource.startsWith('/assets/') ||
      effectiveSource.startsWith('assets/') ||
      effectiveSource.startsWith('/bot/assets/') ||
      effectiveSource.startsWith('bot/assets/')
    ) {
      const relAsset = effectiveSource.replace(/^\/+/, '');
      const candidates = [
        path.resolve(process.cwd(), 'public', relAsset),
        path.resolve(process.cwd(), 'dist', relAsset),
        path.resolve(process.cwd(), relAsset),
      ];
      const targetPath = candidates.find((p) => fs.existsSync(p)) || null;
      if (targetPath) {
        normalizedJpeg = await normalizeImageStreamToJpeg(fs.createReadStream(targetPath));
      }
    }
    // 4. Absolute or relative disk file path (streamed from disk)
    else if (fs.existsSync(effectiveSource)) {
      normalizedJpeg = await normalizeImageStreamToJpeg(fs.createReadStream(effectiveSource));
    }
    // 5. Remote HTTP/HTTPS URL (streamed via responseType: 'stream' instead of 'arraybuffer')
    else if (effectiveSource.startsWith('http://') || effectiveSource.startsWith('https://')) {
      try {
        const response = await axios.get(effectiveSource, {
          responseType: 'stream',
          timeout: 4500,
          maxContentLength: 8 * 1024 * 1024,
          headers: {
            'User-Agent':
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
            Accept: 'image/jpeg,image/png,image/*;q=0.8,*/*;q=0.5',
            'Accept-Language': 'en-US,en;q=0.9',
          },
        });

        if (response.status >= 200 && response.status < 300 && response.data) {
          normalizedJpeg = await normalizeImageStreamToJpeg(response.data as Readable);
        }
      } catch (httpErr: any) {
        console.warn(`[resolveImageBuffer] Remote stream warning for ${effectiveSource}: ${httpErr.message}`);
      }
    }

    if (normalizedJpeg && normalizedJpeg.length > 0) {
      menuImageCache.set(clean, normalizedJpeg);
      return normalizedJpeg;
    }
  } catch (err: any) {
    console.warn(`[resolveImageBuffer] Stream normalization warning for ${clean}: ${err.message}`);
  }

  // 6. Offline fallback: NEVER poison a tenant-logo:// or custom HTTP URL cache entry with the main owner's DP!
  const fallback = await getFallbackOwnerPortraitBuffer();
  if (fallback) {
    if (!isTenantLogo && !clean.startsWith('http://') && !clean.startsWith('https://')) {
      menuImageCache.set(clean, fallback);
    }
    return fallback;
  }

  return null;
}

class WhatsAppService {
  private sock: WASocket | null = null;
  private dataRoot = process.env.DATA_DIR
    ? path.resolve(process.env.DATA_DIR)
    : path.resolve(process.cwd(), 'data');
  private sessionDir =
    process.env.SESSION_DIR || path.join(this.dataRoot, 'session');
  private secondarySessionsRoot = path.join(this.dataRoot, 'sessions');
  private connectionState: 'idle' | 'pairing' | 'connecting' | 'open' | 'close' = 'idle';
  private pairingCode: string | null = null;
  private latestQr: string | null = null;
  private latestQrAt = 0;
  private ephemeralQrSock: WASocket | null = null;
  private ephemeralQrDir: string | null = null;
  private ephemeralQrTimer: NodeJS.Timeout | null = null;
  private ephemeralPairSock: WASocket | null = null;
  private ephemeralPairDir: string | null = null;
  private ephemeralPairTimer: NodeJS.Timeout | null = null;
  private activePairSessions = new Map<
    string,
    {
      sock: WASocket;
      dir: string;
      code: string;
      customCode?: string;
      companionMode: CompanionMode;
      handshakeMode: CompanionMode;
      createdAt: number;
      timer: NodeJS.Timeout;
      primaryHelloSeen?: boolean;
      pairAccepted?: boolean;
    }
  >();
  private pairingCodeGeneratedAt = 0;
  private primaryPairHelloSeen = false;
  private businessAccountCache = new Map<string, { isBusiness: boolean; checkedAt: number }>();
  private secondarySessions = new Map<string, { sock: WASocket; dir: string; liveAuthDir?: string }>();
  private liveSessionIdentitiesCache: LiveSessionIdentity[] | null = null;
  private secondaryReconnectTimers = new Map<string, NodeJS.Timeout>();
  private secondaryReconnectAttempts = new Map<string, number>();
  private preparedMediaCache = new WeakMap<WASocket, { cacheKey: string; imageMessage: any; cachedAt: number }>();
  private preparedMediaInFlight = new WeakMap<WASocket, { cacheKey: string; promise: Promise<any | null> }>();
  private sessionBackupTimer: NodeJS.Timeout | null = null;
  private cloudSyncTimer: NodeJS.Timeout | null = null;
  private cloudSyncTargetAt = 0;
  private settingsSyncTimer: NodeJS.Timeout | null = null;
  private isFlushingSettingsVault = false;
  private settingsVaultDirtyAfterFlush = false;
  private activeSettingsFlushPromise: Promise<boolean> | null = null;
  private sessionDbSyncThrottle = new SessionSyncThrottle(25_000);
  private sessionCloudSyncThrottle = new SessionSyncThrottle(120_000);
  private dirtyCloudSessionPhones = new Set<string>();
  private supabaseSessionRetryBackoff = new RetryBackoff([5_000, 15_000, 45_000, 120_000, 300_000], 5);
  private supabaseStateRetryBackoff = new RetryBackoff([5_000, 15_000, 45_000, 120_000, 300_000], 5);
  private pendingAutoReactStats = new Map<string, { reactedCount: number; lastBoostAt: number }>();
  private autoReactStatsFlushTimer: NodeJS.Timeout | null = null;
  private cloudVaultSyncThrottle = new SessionSyncThrottle(60_000);
  private isFlushingCloudVault = false;
  private activeCloudFlushPromise: Promise<boolean> | null = null;
  private cloudVaultDirtyAfterFlush = false;
  private cloudVaultDirtyUrgent = false;
  private hasPendingAdminMutation = false;
  private heavyCloudSyncQueue: Promise<unknown> = Promise.resolve();
  private workerVaultPushTimer: NodeJS.Timeout | null = null;
  private cloudVaultBootstrapPromise: Promise<void> = Promise.resolve();
  private cloudVaultBootstrapSettled = false;
  private fastStateBootstrapSettled = false;
  private fastStateBootstrapResolve: (() => void) | null = null;
  private fastStateBootstrapPromise: Promise<void> = new Promise<void>((resolve) => {
    this.fastStateBootstrapResolve = resolve;
  });
  private supabaseStatePullVerified = false;
  private supabaseServersPullVerified = false;
  private supabaseServersExplicitEmpty = false;
  private hasUnsyncedGitHubCommands = false;
  private githubCommandsHydratePromise: Promise<number> | null = null;
  private githubCommandsHydrateSettled = false;
  private githubCommandsHydrateOk = false;
  private lastGitHubCommandsHydrateAttemptAt = 0;
  private inFlightWaVersionPromise: Promise<[number, number, number]> | null = null;
  private inFlightLazyStatePull: Promise<boolean> | null = null;
  private lastLazyStatePullAt = 0;
  private sessionsBootstrapSettled = false;
  private sessionsBootstrapResolve: (() => void) | null = null;
  private sessionsBootstrapPromise: Promise<void> = new Promise<void>((resolve) => {
    this.sessionsBootstrapResolve = resolve;
  });
  private isApplyingVaultRestore = false;
  private bootImportedPrimaryScopePhones = new Set<string>();
  private bootRestoredPhones = new Set<string>();
  private bootRestoredAtByPhone = new Map<string, number>();
  private establishedOpenSinceBootPhones = new Set<string>();
  private boot401AttemptsByPhone = new Map<string, number>();
  private preOpenLoginAttemptsByPhone = new Map<string, number>();
  private androidPairFailureByPhone = new Map<string, number>();
  private smbPairFailureByPhone = new Map<string, number>();
  private pairingDiagnosticsByPhone = new Map<
    string,
    {
      stage:
        | 'code_ready'
        | 'code_entered'
        | 'companion_finish_error'
        | 'stream_error'
        | 'failure'
        | 'timeout_after_code_entry'
        | 'paired';
      code?: string | number | null;
      message?: string;
      mode?: CompanionMode;
      updatedAt: number;
    }
  >();
  private primaryPreOpenLoginAttempts = 0;
  private primaryPairHelloWatchdog: ReturnType<typeof setTimeout> | null = null;
  private primaryPairPostLoginWatchdog: ReturnType<typeof setTimeout> | null = null;
  private sessionRefreshInFlight = new Set<string>();
  private activeCredsFlushers = new Map<string, () => Promise<void>>();
  private githubSyncedSessionFingerprints = new Map<string, string>();
  private isReconcilingWorkerIdentity = false;
  private workerIdentityReconciledKey = '';
  private lastSupabaseSessionWriteFailed = false;
  private lastSupabaseStateWriteFailed = false;
  private cloudVaultRecoveryTimer: NodeJS.Timeout | null = null;
  private cloudVaultRecoveryAttempts = 0;
  private periodicVaultBackupTimer: NodeJS.Timeout | null = null;
  private isPeriodicBackupRunning = false;
  private supabaseSyncTimer: NodeJS.Timeout | null = null;
  private supabaseStateSyncTimer: NodeJS.Timeout | null = null;
  private isFlushingSupabaseState = false;
  private supabaseStateDirtyAfterFlush = false;
  private activeSupabaseStateFlushPromise: Promise<boolean> | null = null;
  private isFlushingSupabase = false;
  private supabaseDirtyAfterFlush = false;
  private supabaseDirtyAccounts = false;
  private supabaseDirtyServers = false;
  private supabaseAllowDeletion = false;
  private supabaseAllowEmptyServers = false;
  private supabaseRemovedServerUrls = new Set<string>();
  private activeSupabaseFlushPromise: Promise<boolean> | null = null;
  private cachedWaVersion: { version: [number, number, number]; fetchedAt: number } | null = null;
  private phoneNumber: string | null = null;
  private userJid: string | null = null;
  private connectedAt: number | null = null;
  private lastPairedEvent: PairedEventInfo | null = null;
  private pendingPrimaryPairMethod: 'code' | 'qr' | null = null;
  private processStartTime = Date.now();
  private welcomeMessageSent = false;
  private logs: LogEntry[] = [];
  private reconnectTimeout: NodeJS.Timeout | null = null;
  private isInitializing = false;
  private isPairingInProgress = false;
  private isResetting = false;
  private isShuttingDown = false;
  private processedMessageIds = new Set<string>();
  private claimedPublicCommandIds = new Set<string>();
  private claimedAutoTiktokIds = new Set<string>();
  private claimedAutoDlIds = new Set<string>();
  private botSentMessageIds = new Set<string>();
  private deliveredInteractiveIds = new BoundedTtlCache<boolean>({ maxEntries: 500, ttlMs: 5 * 60 * 1000 });
  private failedInteractiveIds = new BoundedTtlCache<boolean>({ maxEntries: 500, ttlMs: 5 * 60 * 1000 });
  private interactiveDeliveryWaiters = new Map<
    string,
    Array<(res: { delivered: boolean; errored: boolean }) => void>
  >();
  private handledCallIds = new Set<string>();
  private handledRevokeIds = new Set<string>();
  private handledEditKeys = new Set<string>();
  private handledAutoVvIds = new Set<string>();
  private handledVvReactionIds = new Set<string>();
  private afkReplyCooldowns = new Map<string, number>();
  private autoReplyCooldowns = new Map<string, number>();
  private bugBurstTrackers = new Map<string, BugBurstState>();
  private bugAlertCooldowns = new Map<string, number>();
  private handledGroupEventKeys = new Map<string, number>();
  private channelAutoReactDedup = new Map<string, number>();
  private channelAutoReactLastSeenPostId = new Map<string, number>();
  private channelAutoReactSubscribedJids = new Set<string>();
  private channelAutoReactWatcherTimer: NodeJS.Timeout | null = null;
  private isChannelAutoReactPollRunning = false;
  private alwaysOnlineTimers = new Map<string, NodeJS.Timeout>();
  private presencePulseTimers = new Map<
    string,
    { timers: NodeJS.Timeout[]; targets: string[]; sock: WASocket }
  >();
  private groupScheduleTimer: NodeJS.Timeout | null = null;
  private reconnectAttempts = 0;
  private connectingStartedAt: number | null = null;
  private initStartedAt: number | null = null;
  private secondaryConnectingSince = new Map<string, { startedAt: number; dir: string; sourceLabel: string }>();
  private secondaryFinalizeGen = new Map<string, number>();
  private secondaryFinalizeSock = new Map<string, WASocket>();
  private watchdogInterval: NodeJS.Timeout | null = null;
  private ramShieldInterval: NodeJS.Timeout | null = null;
  private absentRecoveryLimiter = new AbsentRecoveryLimiter();
  private mediaDownloadLimiter = new AsyncConcurrencyLimiter(1);
  private primaryWatchdogProbeFailures = 0;
  private secondaryWatchdogProbeFailures = new Map<string, number>();
  private signalDecryptionRecovery = new SignalDecryptionRecovery();
  // Zero-timer bounded caches for Baileys sockets (per-socket retry/placeholder caches avoid
  // multi-session group message ID collisions while keeping heap strictly bounded).
  private baileysUserDevicesCache = new BoundedTtlCache<any>({ maxEntries: 1500, ttlMs: 25 * 60 * 1000 });
  private baileysCallOfferCache = new BoundedTtlCache<any>({ maxEntries: 100, ttlMs: 5 * 60 * 1000 });
  private trackedSignalKeyCaches = new Set<BoundedTtlCache<any>>();
  private trackedMsgRetryCaches = new Set<BoundedTtlCache<number>>();
  private trackedPlaceholderResendCaches = new Set<BoundedTtlCache<any>>();
  private lastElevatedGcAt = 0;
  private lastCriticalRamLogAt = 0;
  private resolvedChannelInviteCache = new Map<string, { jid: string; name?: string; expiresAt: number }>();
  private pendingChannelInviteLookups = new Map<string, Promise<{ jid: string; name?: string } | null>>();
  private startupAutoJoinRetryTimer: NodeJS.Timeout | null = null;

  private recordInteractiveDeliveryOutcome(msgId: string, outcome: 'delivered' | 'errored'): void {
    const cleanId = String(msgId || '').trim();
    if (!cleanId) return;
    if (outcome === 'delivered') {
      this.deliveredInteractiveIds.set(cleanId, true);
    } else {
      this.failedInteractiveIds.set(cleanId, true);
    }
    const waiters = this.interactiveDeliveryWaiters.get(cleanId);
    if (waiters && waiters.length > 0) {
      this.interactiveDeliveryWaiters.delete(cleanId);
      const payload = { delivered: outcome === 'delivered', errored: outcome === 'errored' };
      for (const resolve of waiters) {
        try {
          resolve(payload);
        } catch {}
      }
    }
  }

  private waitForInteractiveDeliveryOutcome(
    msgId: string,
    timeoutMs: number = 2200
  ): Promise<{ delivered: boolean; errored: boolean }> {
    const cleanId = String(msgId || '').trim();
    if (!cleanId) return Promise.resolve({ delivered: false, errored: false });
    if (this.deliveredInteractiveIds.get(cleanId)) {
      return Promise.resolve({ delivered: true, errored: false });
    }
    if (this.failedInteractiveIds.get(cleanId)) {
      return Promise.resolve({ delivered: false, errored: true });
    }
    return new Promise((resolve) => {
      let settled = false;
      const done = (res: { delivered: boolean; errored: boolean }) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(res);
      };
      const timer = setTimeout(() => {
        const list = this.interactiveDeliveryWaiters.get(cleanId);
        if (list) {
          const remaining = list.filter((fn) => fn !== done);
          if (remaining.length > 0) {
            this.interactiveDeliveryWaiters.set(cleanId, remaining);
          } else {
            this.interactiveDeliveryWaiters.delete(cleanId);
          }
        }
        done({ delivered: false, errored: false });
      }, timeoutMs);
      const existing = this.interactiveDeliveryWaiters.get(cleanId) || [];
      existing.push(done);
      this.interactiveDeliveryWaiters.set(cleanId, existing);
    });
  }

  private createTrackedBoundedCache<V>(
    registry: Set<BoundedTtlCache<V>>,
    maxEntries: number,
    ttlMs: number
  ): BoundedTtlCache<V> {
    const isLowRam = clusterBalancer.getHardwareProfile().isLowRam512MbTier;
    const cache = new BoundedTtlCache<V>({ maxEntries, ttlMs });
    registry.add(cache);
    const maxTrackedCaches = isLowRam ? 20 : 60;
    while (registry.size > maxTrackedCaches) {
      const oldest = registry.values().next().value;
      if (!oldest) break;
      oldest.flushAll();
      registry.delete(oldest);
    }
    return cache;
  }

  private createBoundedSignalKeyCache(): BoundedTtlCache<any> {
    const isLowRam = clusterBalancer.getHardwareProfile().isLowRam512MbTier;
    return this.createTrackedBoundedCache(
      this.trackedSignalKeyCaches,
      isLowRam ? 320 : 900,
      isLowRam ? 5 * 60 * 1000 : 10 * 60 * 1000
    );
  }

  private createBoundedMsgRetryCache(): BoundedTtlCache<number> {
    const isLowRam = clusterBalancer.getHardwareProfile().isLowRam512MbTier;
    return this.createTrackedBoundedCache(
      this.trackedMsgRetryCaches,
      isLowRam ? 120 : 300,
      5 * 60 * 1000
    );
  }

  private createBoundedPlaceholderResendCache(): BoundedTtlCache<any> {
    const isLowRam = clusterBalancer.getHardwareProfile().isLowRam512MbTier;
    return this.createTrackedBoundedCache(
      this.trackedPlaceholderResendCaches,
      isLowRam ? 80 : 180,
      10 * 60 * 1000
    );
  }

  private async handleSignalDecryptionStubFailure(
    sock: WASocket,
    msg: any,
    sessionKey: string
  ): Promise<void> {
    try {
      const stubParams = Array.isArray(msg?.messageStubParameters) ? msg.messageStubParameters : [];
      const errorKind = classifySignalDecryptionError(stubParams);
      if (!errorKind || errorKind === 'missing_key') return;

      const { peerJids, groupJid } = extractDecryptionFailurePeerJids(msg);
      const primaryPeerKey = peerJids[0] || groupJid || '';
      if (!primaryPeerKey) return;

      const decision = this.signalDecryptionRecovery.evaluateFailure({
        sessionKey,
        peerKey: primaryPeerKey,
        errorKind,
        isGroup: Boolean(groupJid),
      });

      if (decision.shouldPurgePeerSession && peerJids.length > 0) {
        const allPeerJids = new Set<string>(peerJids);
        const lidMapping = (sock as any)?.signalRepository?.lidMapping;
        if (lidMapping) {
          for (const jid of peerJids) {
            try {
              if (jid.endsWith('@s.whatsapp.net') && typeof lidMapping.getLIDForPN === 'function') {
                const lid = await lidMapping.getLIDForPN(jid);
                if (lid) allPeerJids.add(String(lid));
              } else if (jid.endsWith('@lid') && typeof lidMapping.getPNForLID === 'function') {
                const pn = await lidMapping.getPNForLID(jid);
                if (pn) allPeerJids.add(String(pn));
              }
            } catch {}
          }
        }

        const sessionUpdates: Record<string, null> = {};
        for (const candidateJid of allPeerJids) {
          for (const addrKey of jidToCandidateSignalAddressKeys(candidateJid)) {
            sessionUpdates[addrKey] = null;
          }
        }

        const authKeys = (sock as any)?.authState?.keys;
        if (Object.keys(sessionUpdates).length > 0 && authKeys?.set) {
          await authKeys.set({ session: sessionUpdates }).catch(() => {});
        }
        if (typeof (sock as any)?.signalRepository?.deleteSession === 'function') {
          await (sock as any).signalRepository.deleteSession(Array.from(allPeerJids)).catch(() => {});
        }
        if (decision.shouldResetSenderKey && groupJid && authKeys?.set) {
          await authKeys.set({ 'sender-key-memory': { [groupJid]: null } }).catch(() => {});
        }
        this.addLog(
          `🔐 Auto-repaired Signal session ratchet for ${primaryPeerKey} on +${sessionKey} (${decision.reason}).`,
          'info'
        );
      }

      if (
        decision.shouldReplenishPreKeys &&
        (sock as any)?.ws?.isOpen &&
        typeof (sock as any)?.uploadPreKeysToServerIfRequired === 'function'
      ) {
        await (sock as any).uploadPreKeysToServerIfRequired().catch(() => {});
      }
    } catch {}
  }

  private enqueueHeavyCloudSync<T>(task: () => Promise<T>): Promise<T> {
    const run = this.heavyCloudSyncQueue.then(task, task);
    this.heavyCloudSyncQueue = run.then(
      () => undefined,
      () => undefined
    );
    return run;
  }

  private recordBotSentId(sentId?: string | null): void {
    const clean = String(sentId || '').trim();
    if (!clean) return;
    this.botSentMessageIds.add(clean);
    while (this.botSentMessageIds.size > 500) {
      const oldest = this.botSentMessageIds.values().next().value;
      if (!oldest) break;
      this.botSentMessageIds.delete(oldest);
    }
  }

  private trimSetToMax(set: Set<string>, maxEntries: number): void {
    while (set.size > maxEntries) {
      const first = set.values().next().value;
      if (!first) break;
      set.delete(first);
    }
  }

  private trimMapToMax<K, V>(map: Map<K, V>, maxEntries: number): void {
    while (map.size > maxEntries) {
      const first = map.keys().next().value;
      if (first === undefined) break;
      map.delete(first);
    }
  }

  private startRamShieldWatcher(): void {
    if (this.ramShieldInterval) {
      clearInterval(this.ramShieldInterval);
    }
    // Check every 20s on 512MB dynos (45s on >=1GB dynos) so temporary spikes never build toward R14/R15
    const checkMs = clusterBalancer.getHardwareProfile().isLowRam512MbTier ? 20_000 : 45_000;
    this.ramShieldInterval = setInterval(() => {
      if (this.isShuttingDown) return;
      this.checkAndRelieveMemoryPressure();
    }, checkMs);
    if (this.ramShieldInterval.unref) {
      this.ramShieldInterval.unref();
    }
  }

  private checkAndRelieveMemoryPressure(): void {
    try {
      // Gentle housekeeping on unbounded dedupe sets — never blocks event loop or drops active sessions
      this.trimSetToMax(this.processedMessageIds, 2500);
      this.trimSetToMax(this.botSentMessageIds, 1000);
      this.trimSetToMax(this.claimedPublicCommandIds, 1500);
      this.trimSetToMax(this.claimedAutoTiktokIds, 1000);
      this.trimSetToMax(this.claimedAutoDlIds, 1000);
      this.trimSetToMax(this.handledCallIds, 500);
      this.trimSetToMax(this.handledRevokeIds, 1000);
      this.trimSetToMax(this.handledEditKeys, 1000);
      this.trimSetToMax(this.handledAutoVvIds, 1000);
      this.trimSetToMax(this.handledVvReactionIds, 1000);
      this.trimMapToMax(this.afkReplyCooldowns, 500);
      this.trimMapToMax(this.autoReplyCooldowns, 500);
      this.trimMapToMax(this.bugBurstTrackers, 500);
      this.trimMapToMax(this.bugAlertCooldowns, 500);
      this.trimMapToMax(this.handledGroupEventKeys, 500);
      this.trimMapToMax(this.channelAutoReactDedup, 300);
      this.trimMapToMax(this.channelAutoReactLastSeenPostId, 100);
      this.trimSetToMax(this.channelAutoReactSubscribedJids, 100);
      this.signalDecryptionRecovery.prune();
      this.baileysUserDevicesCache.prune();
      this.baileysCallOfferCache.prune();
      for (const sigCache of this.trackedSignalKeyCaches) {
        sigCache.prune();
      }
      for (const retryCache of this.trackedMsgRetryCaches) {
        retryCache.prune();
      }
      for (const placeholderCache of this.trackedPlaceholderResendCaches) {
        placeholderCache.prune();
      }

      // Clean up abandoned pairing sockets older than 5 minutes
      const now = Date.now();
      for (const [pKey, entry] of Array.from(this.activePairSessions.entries())) {
        if (now - entry.createdAt > 5 * 60 * 1000) {
          try {
            entry.sock?.end(undefined);
          } catch {}
          this.activePairSessions.delete(pKey);
        }
      }

      const mem = process.memoryUsage();
      const hw = clusterBalancer.getHardwareProfile();
      const level = evaluateMemoryPressureLevel({
        rssBytes: mem.rss,
        heapUsedBytes: mem.heapUsed,
        elevatedRssMb: hw.elevatedRssMb,
        criticalRssMb: hw.criticalRssMb,
        elevatedHeapMb: hw.elevatedHeapMb,
        criticalHeapMb: hw.criticalHeapMb,
      });
      if (level === 'elevated' || level === 'critical') {
        trimMemoryCachesForPressure(level);
        menuImageCache.pruneExpired();
        botDb.shrinkMemory(level === 'critical');
        pruneMediaStreamTempFiles(level === 'critical' ? 30_000 : 120_000);
        if (level === 'critical') {
          tenantPlatform.clearRuntimeCaches();
          // Soft-trim instead of full wipe: keeping hottest groups & user device lists prevents
          // instant groupMetadata + USync IQ storms that trigger WhatsApp 429 rate-overlimit.
          trimGroupMetadataCache(80);
          this.baileysUserDevicesCache.trimToMax(450);
          this.baileysCallOfferCache.flushAll();
          for (const sigCache of this.trackedSignalKeyCaches) {
            sigCache.trimToMax(120);
          }
          for (const retryCache of this.trackedMsgRetryCaches) {
            retryCache.trimToMax(60);
          }
          for (const placeholderCache of this.trackedPlaceholderResendCaches) {
            placeholderCache.flushAll();
          }
          try {
            (this.sock as any)?.messageRetryManager?.clear?.();
            for (const sec of this.secondarySessions.values()) {
              (sec.sock as any)?.messageRetryManager?.clear?.();
            }
          } catch {}
          if (now - this.lastCriticalRamLogAt >= 60_000) {
            this.lastCriticalRamLogAt = now;
            const rssMb = (mem.rss / 1048576).toFixed(1);
            const heapMb = (mem.heapUsed / 1048576).toFixed(1);
            const extMb = (mem.external / 1048576).toFixed(1);
            const abMb = (mem.arrayBuffers / 1048576).toFixed(1);
            console.warn(
              `[RAM Shield] Critical pressure relieved: rss=${rssMb}MB heap=${heapMb}MB ext=${extMb}MB ab=${abMb}MB sessions=${this.getActiveSessionCount()} limit=${hw.detectedRamMb}MB`
            );
          }
          if (typeof (globalThis as any).gc === 'function') {
            try {
              (globalThis as any).gc();
            } catch {}
          }
        } else if (
          now - this.lastElevatedGcAt >= 60_000 &&
          typeof (globalThis as any).gc === 'function'
        ) {
          this.lastElevatedGcAt = now;
          try {
            (globalThis as any).gc();
          } catch {}
        }
      }
    } catch {}
  }

  // Metrics for admin monitoring
  private processedMessagesCount = 0;
  private executedCommandsCount = 0;
  private lastActivityAt: number | null = null;
  private workerStatus: 'operational' | 'restarting' | 'stopped' = 'operational';

  constructor() {
    this.addLog('ALI-MD BOT engine initialized.', 'info');
    try {
      if (!fs.existsSync(this.secondarySessionsRoot)) {
        fs.mkdirSync(this.secondarySessionsRoot, { recursive: true });
      }
    } catch {}

    // Automatically persist & sync group moderation toggles (.antilink, .antisticker, .welcome, .goodbye, etc.)
    setOnGroupStoreMutatedListener(() => {
      this.scheduleSupabaseBotStateSync(500);
      this.scheduleWorkerVaultPushToPrimary(1500);
    });

    // Reconcile Cluster Worker identity immediately if incoming Heroku/cluster traffic reveals
    // our real hostname after cold boot initialized with DEFAULT_FALLBACK_RENDER_URL.
    keepAliveService.onPublicUrlDetected((newUrl) => {
      void this.onClusterIdentityHint(newUrl);
    });

    const isTestRunnerProcess =
      Boolean(process.env.NODE_TEST_CONTEXT) ||
      process.argv.includes('--test');

    // Restore local + cloud sessions, settings, commands, and auto-joins so bot updates
    // and deploys NEVER reset settings or force users to re-pair!
    if (!isTestRunnerProcess) {
      this.cloudVaultBootstrapPromise = this.bootstrapAllSessionsOnStartup();

      // Start 24/7 continuous connection watchdog + RAM Shield + Group Time Scheduler + 5-min Auto-Backup Heartbeat
      this.startWatchdog();
      this.startRamShieldWatcher();
      this.startGroupScheduleWatcher();
      this.startPeriodicVaultBackupHeartbeat();
      this.startChannelAutoReactWatcher();

      // Warm up live WA Web protocol version; defer eager menu banner RAM pre-loads on 512MB dynos
      void this.getLatestWaVersion().catch(() => {});
      if (!clusterBalancer.getHardwareProfile().isLowRam512MbTier) {
        resolveImageBuffer(DEFAULT_MENU_IMAGE_URL).catch(() => {});
        try {
          const configuredImg = (botDb.getSettings().menu_image_url || '').trim();
          if (configuredImg && configuredImg !== DEFAULT_MENU_IMAGE_URL) {
            resolveImageBuffer(configuredImg).catch(() => {});
          }
        } catch {}
      }
    } else {
      this.cloudVaultBootstrapPromise = Promise.resolve();
    }

    // Expose live primary & secondary sockets (+ unified remote worker proxies) to commands
    const getLocalLiveSessions = (): Array<{ number: string; dbDir?: string; sock: any; getSock: () => any; parent?: string | null }> => {
      const sessions: Array<{ number: string; dbDir?: string; sock: any; getSock: () => any; parent?: string | null }> = [];
      if (this.sock && this.connectionState === 'open' && this.phoneNumber) {
        sessions.push({
          number: this.phoneNumber,
          sock: this.sock,
          getSock: () => this.sock,
          parent: null,
        });
      }
      for (const [phone, info] of this.secondarySessions.entries()) {
        if (!info?.sock) continue;
        const ws = (info.sock as any)?.ws;
        const wsState = ws?.readyState;
        const wsClosed = wsState === 2 || wsState === 3 || ws?.isOpen === false;
        if (wsClosed) continue;
        sessions.push({
          number: phone,
          sock: info.sock,
          getSock: () => info.sock,
          parent: this.phoneNumber,
        });
      }
      return sessions;
    };

    setRuntimeSessionBridge({
      getLocalLiveSessions,
      getLiveSessions: () => {
        const sessions: Array<{
          id?: string;
          number: string;
          phone?: string;
          phoneNumber?: string;
          jid?: string;
          userJid?: string;
          status?: string;
          connectionStatus?: string;
          connected?: boolean;
          online?: boolean;
          active?: boolean;
          isLocal?: boolean;
          serverId?: string;
          serverName?: string;
          dbDir?: string;
          sock: any;
          getSock: () => any;
          parent?: string | null;
        }> = [];
        const seenPhones = new Set<string>();
        for (const loc of getLocalLiveSessions()) {
          const clean = cleanSessionPhone(loc.number);
          if (clean) seenPhones.add(clean);
          const effectiveNum = clean || loc.number;
          const jid = effectiveNum ? `${effectiveNum}@s.whatsapp.net` : '';
          sessions.push({
            ...loc,
            id: effectiveNum,
            phone: effectiveNum,
            phoneNumber: effectiveNum,
            jid,
            userJid: jid,
            status: 'open',
            connectionStatus: 'open',
            connected: true,
            online: true,
            active: true,
            isLocal: true,
            serverId: '1',
            serverName: 'Server 1 (Primary)',
          });
        }
        // Seamlessly include cached remote cluster sessions + durable worker vault backups as unified Main Server sockets
        const cachedRemote = clusterBalancer.getCachedRemoteSessions();
        const selfAliasSet = new Set(
          clusterBalancer
            .getSelfOriginAliases([
              clusterBalancer.getDetectedSelfOrigin(),
              process.env.HEROKU_APP_NAME
                ? `https://${process.env.HEROKU_APP_NAME}.herokuapp.com`
                : '',
              process.env.APP_URL || '',
              botDb.getSettings().render_url || '',
            ])
            .map((u) => u.toLowerCase())
        );
        const vaultBacked = extractVaultBackedWorkerSessions(
          botDb.getAllWorkerVaultBackups(),
          selfAliasSet
        );
        for (const rem of [...cachedRemote, ...vaultBacked]) {
          const clean = cleanSessionPhone(rem.phoneNumber);
          if (!clean || seenPhones.has(clean)) continue;
          seenPhones.add(clean);
          const proxySock = createRemoteSessionSocketProxy({
            phoneNumber: clean,
            displayName: rem.displayName,
            workerUrl: rem.workerUrl,
            invokeRemoteMethod: (rpcParams) => clusterBalancer.invokeRemoteSocketMethod(rpcParams),
          });
          const jid = `${clean}@s.whatsapp.net`;
          sessions.push({
            id: clean,
            number: clean,
            phone: clean,
            phoneNumber: clean,
            jid,
            userJid: jid,
            status: 'open',
            connectionStatus: 'open',
            connected: true,
            online: true,
            active: true,
            isLocal: true,
            serverId: '1',
            serverName: 'Server 1 (Primary)',
            sock: proxySock,
            getSock: () => proxySock,
            parent: this.phoneNumber,
          });
        }
        return sessions;
      },
      listSessions: () => {
        const rows: Array<{ number: string; status: string; parent?: string | null }> = [];
        const seen = new Set<string>();
        if (this.phoneNumber) {
          const clean = cleanSessionPhone(this.phoneNumber);
          if (clean) seen.add(clean);
          rows.push({
            number: this.phoneNumber,
            status: this.connectionState === 'open' ? 'open' : this.connectionState,
            parent: null,
          });
        }
        for (const [phone] of this.secondarySessions.entries()) {
          const clean = cleanSessionPhone(phone);
          if (clean && seen.has(clean)) continue;
          if (clean) seen.add(clean);
          rows.push({
            number: phone,
            status: 'open',
            parent: this.phoneNumber,
          });
        }
        const selfAliasSet = new Set(
          clusterBalancer
            .getSelfOriginAliases([
              clusterBalancer.getDetectedSelfOrigin(),
              process.env.HEROKU_APP_NAME
                ? `https://${process.env.HEROKU_APP_NAME}.herokuapp.com`
                : '',
              process.env.APP_URL || '',
              botDb.getSettings().render_url || '',
            ])
            .map((u) => u.toLowerCase())
        );
        const remoteCandidates = [
          ...clusterBalancer.getCachedRemoteSessions(),
          ...extractVaultBackedWorkerSessions(botDb.getAllWorkerVaultBackups(), selfAliasSet),
        ];
        for (const rem of remoteCandidates) {
          const clean = cleanSessionPhone(rem.phoneNumber);
          if (!clean || seen.has(clean)) continue;
          seen.add(clean);
          rows.push({
            number: clean,
            status: 'open',
            parent: this.phoneNumber,
          });
        }
        return rows;
      },
      createSession: async (phone: string) => {
        const code = await this.requestPairingCode(phone);
        return { code };
      },
      removeSession: async (phone: string) => {
        const clean = phone.replace(/\D/g, '');
        const sec = this.secondarySessions.get(clean);
        if (sec) {
          try {
            sec.sock?.end(undefined);
          } catch {}
          this.deleteSecondarySessionEntry(clean);
          return true;
        }
        if (clean && clean === (this.phoneNumber || '').replace(/\D/g, '')) {
          await this.resetSession(clean);
          return true;
        }
        return false;
      },
    });
  }

  private resolveConfiguredPrimaryUrl(): string {
    const settings = botDb.getSettings();
    const rawPrimary = (
      settings.primary_server_url ||
      process.env.PRIMARY_SERVER_URL ||
      ''
    ).trim();
    if (!rawPrimary) return '';
    const cleanPrimary = rawPrimary.replace(/\/+$/, '');
    const detectedOrigin = clusterBalancer.getDetectedSelfOrigin();
    const renderTs = botDb.getSettingTimestamps().render_url || 0;
    const isFallbackDefaultSelf =
      normalizeClusterUrlKey(settings.render_url || '') === normalizeClusterUrlKey(DEFAULT_FALLBACK_RENDER_URL) &&
      renderTs <= 1 &&
      !process.env.HEROKU_APP_NAME?.trim() &&
      !process.env.APP_URL?.trim();
    const selfUrl = (
      detectedOrigin ||
      (!isFallbackDefaultSelf ? settings.render_url : '') ||
      (process.env.HEROKU_APP_NAME ? `https://${process.env.HEROKU_APP_NAME}.herokuapp.com` : '') ||
      process.env.APP_URL ||
      ''
    )
      .trim()
      .replace(/\/+$/, '');
    if (selfUrl && normalizeClusterUrlKey(cleanPrimary) === normalizeClusterUrlKey(selfUrl)) {
      return '';
    }
    return cleanPrimary;
  }

  private markSessionRestoredForBootGrace(phone?: string | null): void {
    const clean = String(phone || '').replace(/\D/g, '') || 'primary';
    const now = Date.now();
    this.bootRestoredPhones.add(clean);
    if (!this.bootRestoredAtByPhone.has(clean)) {
      this.bootRestoredAtByPhone.set(clean, now);
    }
    this.establishedOpenSinceBootPhones.delete(clean);
    this.boot401AttemptsByPhone.delete(clean);
  }

  private markSessionOpenedSinceBoot(phone?: string | null): void {
    const clean = String(phone || '').replace(/\D/g, '') || 'primary';
    this.establishedOpenSinceBootPhones.add(clean);
    this.boot401AttemptsByPhone.delete(clean);
    this.preOpenLoginAttemptsByPhone.delete(clean);
    if (clean !== 'primary') {
      this.establishedOpenSinceBootPhones.add('primary');
      this.boot401AttemptsByPhone.delete('primary');
    } else {
      this.primaryPreOpenLoginAttempts = 0;
    }
  }

  private clearSessionBootRecoveryTracking(phone?: string | null): void {
    const clean = String(phone || '').replace(/\D/g, '') || 'primary';
    this.bootRestoredPhones.delete(clean);
    this.bootRestoredAtByPhone.delete(clean);
    this.establishedOpenSinceBootPhones.delete(clean);
    this.boot401AttemptsByPhone.delete(clean);
    this.preOpenLoginAttemptsByPhone.delete(clean);
    if (clean === 'primary') {
      this.bootRestoredPhones.delete('primary');
      this.bootRestoredAtByPhone.delete('primary');
      this.establishedOpenSinceBootPhones.delete('primary');
      this.boot401AttemptsByPhone.delete('primary');
      this.primaryPreOpenLoginAttempts = 0;
    }
  }

  private doesGitHubVaultHaveFreshSession(phone: string, credsJson?: string): boolean {
    const clean = String(phone || '').replace(/\D/g, '');
    if (!clean) return true;
    const pulled = sessionCloudSync.getLastPulledVault();
    const known = sessionCloudSync.getLastKnownSessions();
    const existing = pulled?.sessions?.[clean] || known?.[clean];
    if (!existing?.files?.['creds.json']) return false;
    if (credsJson && existing.files['creds.json'] !== credsJson) {
      try {
        const cur = JSON.parse(credsJson);
        const saved = JSON.parse(existing.files['creds.json']);
        if (
          Number(cur?.accountSyncCounter || 0) > Number(saved?.accountSyncCounter || 0) ||
          Boolean(cur?.me?.lid && !saved?.me?.lid)
        ) {
          return false;
        }
      } catch {}
    }
    const prevFp = this.githubSyncedSessionFingerprints.get(clean);
    if (!prevFp && !pulled?.sessions?.[clean]) return false;
    return true;
  }

  private hasUnpushedSessionChangesForGithub(): boolean {
    if (!sessionCloudSync.isConfigured()) return false;
    const pulled = sessionCloudSync.getLastPulledVault();
    if (this.hasRegisteredSession() && this.phoneNumber) {
      const clean = this.phoneNumber.replace(/\D/g, '');
      if (clean && !pulled?.sessions?.[clean]) return true;
    }
    for (const secPhone of this.secondarySessions.keys()) {
      const clean = secPhone.replace(/\D/g, '');
      if (clean && !pulled?.sessions?.[clean]) return true;
    }
    try {
      if (fs.existsSync(this.secondarySessionsRoot)) {
        for (const entry of fs.readdirSync(this.secondarySessionsRoot, { withFileTypes: true })) {
          if (!entry.isDirectory()) continue;
          const clean = entry.name.replace(/\D/g, '');
          if (
            clean &&
            fs.existsSync(path.join(this.secondarySessionsRoot, entry.name, 'creds.json')) &&
            !pulled?.sessions?.[clean]
          ) {
            return true;
          }
        }
      }
    } catch {}
    return false;
  }

  private async tryRefreshSessionCredsFromCloudBeforeRetry(
    rawPhone: string,
    targetDir: string,
    isPrimary: boolean
  ): Promise<boolean> {
    const cleanPhone = String(rawPhone || '').replace(/\D/g, '');
    const inflightKey = `${isPrimary ? 'p' : 's'}:${cleanPhone || 'primary'}`;
    if (this.sessionRefreshInFlight.has(inflightKey)) return false;
    this.sessionRefreshInFlight.add(inflightKey);
    try {
      const candidateEntries: VaultSessionEntry[] = [];
      if (isSupabaseVaultConfigured()) {
        const sbRes = await supabaseVault
          .pullNodeSessions(this.getSupabaseNodeScope())
          .catch(() => null);
        if (sbRes?.ok && sbRes.sessions) {
          if (cleanPhone && sbRes.sessions[cleanPhone]) {
            candidateEntries.push(sbRes.sessions[cleanPhone]);
          } else if (isPrimary) {
            const pKey = sbRes.primaryPhone && sbRes.sessions[sbRes.primaryPhone] ? sbRes.primaryPhone : '';
            if (pKey) {
              candidateEntries.push(sbRes.sessions[pKey]);
            } else {
              const firstPrimary = Object.values(sbRes.sessions).find((s) => s?.role === 'primary');
              if (firstPrimary) candidateEntries.push(firstPrimary);
            }
          }
        }
      }


      let refreshedAny = false;
      for (const entry of candidateEntries) {
        if (!entry?.files?.['creds.json']) continue;
        try {
          if (!this.isCredsPaired(JSON.parse(entry.files['creds.json']))) continue;
        } catch {
          continue;
        }
        fs.mkdirSync(targetDir, { recursive: true });
        const { localFiles, localCredsMtimeMs } = readLocalAuthDirSnapshot(targetDir);
        const writePlan = planVaultSessionFileWrites({
          localFiles,
          localCredsMtimeMs,
          vaultFiles: entry.files,
          vaultUpdatedAt: entry.updatedAt,
          isLocalCredsValid: fs.existsSync(path.join(targetDir, 'creds.json')),
        });
        if (writePlan.vaultIsFresher && writePlan.filesToWrite.length > 0) {
          for (const fileItem of writePlan.filesToWrite) {
            fs.writeFileSync(path.join(targetDir, fileItem.fileName), fileItem.content, 'utf-8');
          }
          const resolvedPhone = cleanPhone || String(entry.phone || '').replace(/\D/g, '');
          if (resolvedPhone) {
            botDb.saveSessionAuthFilesBatch(resolvedPhone, entry.files);
            botDb.saveSessionBackup({
              sessionId: resolvedPhone,
              phoneNumber: resolvedPhone,
              userJid: entry.userJid || `${resolvedPhone}@s.whatsapp.net`,
              credsJson: entry.files['creds.json'],
              sessionString: 'ALIXMD~' + Buffer.from(entry.files['creds.json']).toString('base64'),
              connectedAt: entry.updatedAt || Date.now(),
            });
          }
          refreshedAny = true;
        }
      }
      return refreshedAny;
    } catch {
      return false;
    } finally {
      this.sessionRefreshInFlight.delete(inflightKey);
    }
  }

  private async detachMistakenPrimaryScopeSessionLocally(cleanPhone: string): Promise<void> {
    const clean = String(cleanPhone || '').replace(/\D/g, '');
    if (!clean) return;

    const currentPrimaryPhone = (this.phoneNumber || '').replace(/\D/g, '');
    if (currentPrimaryPhone && clean === currentPrimaryPhone) {
      if (this.reconnectTimeout) {
        clearTimeout(this.reconnectTimeout);
        this.reconnectTimeout = null;
      }
      if (this.sock) {
        try {
          this.sock.ev.removeAllListeners('connection.update');
          this.sock.ev.removeAllListeners('creds.update');
          this.sock.ev.removeAllListeners('messages.upsert');
          this.sock.end(undefined);
        } catch {}
        this.sock = null;
      }
      this.setConnectionState('idle');
      this.connectedAt = null;
      this.phoneNumber = null;
      this.userJid = null;
      this.cleanSessionFolder();
    }

    const existingSec = this.secondarySessions.get(clean);
    if (existingSec?.sock) {
      try {
        existingSec.sock.ev.removeAllListeners('connection.update');
        existingSec.sock.ev.removeAllListeners('creds.update');
        existingSec.sock.ev.removeAllListeners('messages.upsert');
        existingSec.sock.end(undefined);
      } catch {}
    }
    this.deleteSecondarySessionEntry(clean);

    const pendingSecTimer = this.secondaryReconnectTimers.get(clean);
    if (pendingSecTimer) {
      clearTimeout(pendingSecTimer);
      this.secondaryReconnectTimers.delete(clean);
    }
    this.secondaryReconnectAttempts.delete(clean);
    this.secondaryWatchdogProbeFailures.delete(clean);
    this.secondaryConnectingSince.delete(clean);
    this.sessionDbSyncThrottle.clear(clean);

    const secDir = path.join(this.secondarySessionsRoot, clean);
    try {
      if (fs.existsSync(secDir)) {
        fs.rmSync(secDir, { recursive: true, force: true });
      }
    } catch {}
    try {
      botDb.deleteSessionBackup(clean);
      botDb.deleteSessionAuthFiles(clean);
      botDb.removeConnectedAccount(clean);
    } catch {}
  }

  public async onClusterIdentityHint(
    selfUrlCandidate?: string | null,
    primaryUrlCandidate?: string | null,
    options?: { explicitClusterForwarding?: boolean }
  ): Promise<void> {
    if (this.isShuttingDown) return;
    if (
      !this.cloudVaultBootstrapSettled &&
      (sessionCloudSync.isConfigured() || isSupabaseVaultConfigured())
    ) {
      await this.waitForCloudVaultBootstrap(5000);
    }

    const detectedSelf = clusterBalancer.getDetectedSelfOrigin();
    const keepAliveSelf = !keepAliveService.isUsingFallbackDefaultUrl()
      ? keepAliveService.getStatus().renderUrl
      : '';
    const candidateSelf =
      normalizeWorkerBaseUrl(selfUrlCandidate || '') ||
      detectedSelf ||
      (!isPlaceholderUrl(keepAliveSelf) ? keepAliveSelf : '');

    const settings = botDb.getSettings();
    const lastMainVault = sessionCloudSync.getLastPulledVault();
    const lastSettingsVault = sessionCloudSync.getLastPulledSettingsVault();
    const knownWorkers = [
      ...parseClusterWorkerUrls(settings.cluster_worker_urls || ''),
      ...clusterBalancer.getKnownPeerUrls(),
      ...this.getAllKnownClusterPeerUrls(),
      ...(Array.isArray(lastMainVault?.knownWorkerUrls) ? lastMainVault.knownWorkerUrls : []),
      ...(Array.isArray(lastSettingsVault?.knownWorkerUrls) ? lastSettingsVault.knownWorkerUrls : []),
    ];

    const envExplicitWorker =
      Boolean(process.env.PRIMARY_SERVER_URL?.trim()) ||
      process.env.IS_CLUSTER_WORKER === 'true' ||
      process.env.IS_CLUSTER_WORKER === '1' ||
      Boolean(process.env.SESSION_CLOUD_NAMESPACE?.trim());
    const hasLocalClusterWorkersConfigured =
      parseClusterWorkerUrls(settings.cluster_worker_urls || '').length > 0;
    const explicitIncomingPrimaryFromClusterPeer = Boolean(
      options?.explicitClusterForwarding && primaryUrlCandidate && primaryUrlCandidate.trim()
    );

    const role = evaluateClusterRoleFromDiscovery({
      selfUrl: candidateSelf,
      primaryCandidateUrl:
        primaryUrlCandidate ||
        settings.primary_server_url ||
        process.env.PRIMARY_SERVER_URL ||
        lastSettingsVault?.ownerUrl ||
        lastMainVault?.ownerUrl ||
        null,
      knownWorkerUrls: knownWorkers,
      ownerUrl: lastSettingsVault?.ownerUrl || lastMainVault?.ownerUrl || null,
      isSelfFallbackDefault: !candidateSelf || keepAliveService.isUsingFallbackDefaultUrl(),
    });

    if (!role.isWorker) {
      return;
    }

    let safety = evaluateClusterIdentityHintSafety({
      envExplicitWorker,
      roleIsWorker: role.isWorker,
      selfUrl: role.selfUrl || candidateSelf,
      primaryUrl: role.primaryUrl,
      matchedWorkerUrl: role.matchedWorkerUrl,
      defaultFallbackUrl: DEFAULT_FALLBACK_RENDER_URL,
      hasLocalClusterWorkersConfigured,
      explicitIncomingPrimaryFromClusterPeer,
      ownerProbeReachable: null,
    });

    if (safety.shouldProbeOwnerHealth && role.primaryUrl) {
      const ownerReachable = await probeVaultOwnerHealth(
        role.primaryUrl,
        3500,
        PROCESS_BOOT_INSTANCE_ID
      );
      safety = evaluateClusterIdentityHintSafety({
        envExplicitWorker,
        roleIsWorker: role.isWorker,
        selfUrl: role.selfUrl || candidateSelf,
        primaryUrl: role.primaryUrl,
        matchedWorkerUrl: role.matchedWorkerUrl,
        defaultFallbackUrl: DEFAULT_FALLBACK_RENDER_URL,
        hasLocalClusterWorkersConfigured,
        explicitIncomingPrimaryFromClusterPeer,
        ownerProbeReachable: ownerReachable,
      });
    }

    if (!safety.allowWorkerTransition) {
      if (safety.shouldAdoptSelfAsPrimaryUrl && candidateSelf && !isPlaceholderUrl(candidateSelf)) {
        botDb.updateSetting('render_url', candidateSelf, { timestamp: Date.now() });
        keepAliveService.updateAutoDetectedUrl(candidateSelf);
        if (!envExplicitWorker && settings.is_cluster_worker === 'true') {
          sessionCloudSync.setWorkerNodeFlag(false);
          botDb.updateSetting('is_cluster_worker', 'false');
          botDb.updateSetting('primary_server_url', '');
        }
      }
      return;
    }

    const effectiveSelf = role.selfUrl || candidateSelf;
    if (effectiveSelf) {
      clusterBalancer.recordDetectedSelfOrigin(effectiveSelf);
    }

    const reconcileKey = `${normalizeClusterUrlKey(effectiveSelf)}|${normalizeClusterUrlKey(role.primaryUrl)}|${this.bootImportedPrimaryScopePhones.size}`;
    if (
      this.isReconcilingWorkerIdentity ||
      (this.workerIdentityReconciledKey === reconcileKey &&
        this.bootImportedPrimaryScopePhones.size === 0 &&
        sessionCloudSync.isWorkerNode())
    ) {
      return;
    }

    this.isReconcilingWorkerIdentity = true;
    try {
      sessionCloudSync.setWorkerNodeFlag(true);
      botDb.updateSetting('is_cluster_worker', 'true');
      if (role.primaryUrl) {
        botDb.updateSetting('primary_server_url', role.primaryUrl);
      }
      if (effectiveSelf) {
        botDb.updateSetting('render_url', effectiveSelf, { timestamp: 1 });
        keepAliveService.updateAutoDetectedUrl(effectiveSelf);
      }
      if (
        (envExplicitWorker || !hasLocalClusterWorkersConfigured) &&
        (botDb.getSettings().cluster_worker_urls || '').trim()
      ) {
        botDb.updateSetting('cluster_worker_urls', '', { timestamp: Date.now() });
      }

      const trueWorkerSessions: Record<string, VaultSessionEntry> = {};
      if (isSupabaseVaultConfigured() && effectiveSelf) {
        const sbWorkerRes = await supabaseVault
          .pullNodeSessions(buildWorkerNodeScope(effectiveSelf))
          .catch(() => null);
        if (sbWorkerRes?.ok && sbWorkerRes.sessions) {
          Object.assign(trueWorkerSessions, sbWorkerRes.sessions);
        }
      }
      if (Object.keys(trueWorkerSessions).length === 0 && role.primaryUrl && effectiveSelf) {
        const primaryPull = await clusterBalancer
          .pullWorkerVaultFromPrimary(role.primaryUrl, effectiveSelf)
          .catch(() => null);
        if (primaryPull?.userSettings && typeof primaryPull.userSettings === 'object') {
          botDb.restoreSettingsSnapshot(primaryPull.userSettings);
          reloadRuntimeDatabaseFromBridge();
        }
        if (primaryPull?.sessions && Object.keys(primaryPull.sessions).length > 0) {
          Object.assign(trueWorkerSessions, primaryPull.sessions);
        }
      }

      if (this.bootImportedPrimaryScopePhones.size > 0) {
        let detachedCount = 0;
        for (const importedPhone of Array.from(this.bootImportedPrimaryScopePhones)) {
          if (!trueWorkerSessions[importedPhone]) {
            await this.detachMistakenPrimaryScopeSessionLocally(importedPhone);
            detachedCount++;
          }
        }
        this.bootImportedPrimaryScopePhones.clear();
        if (detachedCount > 0) {
          this.addLog(
            `🛡️ Reconciled worker identity (${effectiveSelf}) — detached ${detachedCount} Primary-scope session(s) cloned during cold boot.`,
            'info'
          );
        }
      }

      if (Object.keys(trueWorkerSessions).length > 0) {
        await this.importClusterVaultSessions(trueWorkerSessions, true);
      }

      if (role.primaryUrl) {
        void this.syncFromPrimaryIfNeeded({ force: false, minIntervalMs: 30_000, maxWaitMs: 3000 });
      }

      const localWorkerSessions = this.exportLocalVaultSessions();
      if (Object.keys(localWorkerSessions).length > 0) {
        if (isSupabaseVaultConfigured()) {
          await this.flushAllLocalSessionsToSupabaseNow().catch(() => 0);
        }
        if (role.primaryUrl) {
          await this.pushWorkerVaultToPrimaryNow(4500).catch(() => false);
        }
      }

      this.workerIdentityReconciledKey = `${normalizeClusterUrlKey(effectiveSelf)}|${normalizeClusterUrlKey(role.primaryUrl)}|0`;
    } finally {
      this.isReconcilingWorkerIdentity = false;
    }
  }

  private async syncFromPrimaryIfNeeded(options?: {
    force?: boolean;
    minIntervalMs?: number;
    maxWaitMs?: number;
  }): Promise<boolean> {
    const primaryUrl = this.resolveConfiguredPrimaryUrl();
    if (!primaryUrl) return false;
    const timeoutMs = options?.maxWaitMs ?? 3000;
    try {
      const res = await Promise.race([
        clusterBalancer.ensureSyncedFromPrimary({
          primaryUrl,
          knownHash: botDb.getClusterConfigSyncHash(),
          force: Boolean(options?.force),
          minIntervalMs: options?.minIntervalMs,
          timeoutMs: timeoutMs + 500,
        }),
        new Promise<{ applied: boolean }>((resolve) =>
          setTimeout(() => resolve({ applied: false }), timeoutMs)
        ),
      ]);
      return Boolean(res?.applied);
    } catch {
      return false;
    }
  }

  /**
   * Restores primary AND every secondary paired user session from local disk, SQLite,
   * and (if configured) encrypted Cloud Vault on every server restart or Render redeploy.
   */
  private async bootstrapAllSessionsOnStartup(): Promise<void> {
    this.isApplyingVaultRestore = true;
    let sbAccountsStartupSummary: { ok: boolean; userCount: number } | null = null;
    let sbServersStartupRes: Awaited<ReturnType<typeof supabaseVault.pullClusterServers>> | null = null;
    let shouldMigrateToSupabaseIncremental = false;
    try {
      // 1. Try local disk + SQLite restore for primary session first
      let hasLocalPrimary = this.restoreSessionIfNeeded();
      if (hasLocalPrimary) {
        this.markSessionRestoredForBootGrace(this.phoneNumber || 'primary');
      }

      const envExplicitWorker =
        Boolean(process.env.PRIMARY_SERVER_URL?.trim()) ||
        process.env.IS_CLUSTER_WORKER === 'true' ||
        process.env.IS_CLUSTER_WORKER === '1' ||
        Boolean(process.env.SESSION_CLOUD_NAMESPACE?.trim());
      const earlySelfUrl = keepAliveService.getStatus().renderUrl;
      const earlySettings = botDb.getSettings();
      const dbWorkerFlag = earlySettings.is_cluster_worker === 'true';
      const dbPrimaryUrl = (earlySettings.primary_server_url || '').trim();
      const dbPrimaryPointsToSelf =
        Boolean(dbPrimaryUrl && earlySelfUrl) &&
        normalizeClusterUrlKey(dbPrimaryUrl) === normalizeClusterUrlKey(earlySelfUrl);
      const dbPrimaryIsFallbackDefault =
        normalizeClusterUrlKey(dbPrimaryUrl) === normalizeClusterUrlKey(DEFAULT_FALLBACK_RENDER_URL);
      const isExplicitWorker =
        envExplicitWorker ||
        (dbWorkerFlag &&
          Boolean(dbPrimaryUrl) &&
          !dbPrimaryPointsToSelf &&
          !dbPrimaryIsFallbackDefault &&
          !keepAliveService.isUsingFallbackDefaultUrl() &&
          !isPlaceholderUrl(earlySelfUrl));
      if (isExplicitWorker) {
        sessionCloudSync.setWorkerNodeFlag(true);
      }

      // 2. Fast Local Disk + GitHub Config + Built-in Heroku Servers + Supabase Permanent Restore:
      //    Immediately hydrate committed config/bot-settings.json from local disk so saved settings
      //    restore in <1ms even when GitHub API is slow/unconfigured, then fetch remote updates in PARALLEL.
      let earlyNodeScope = this.getSupabaseNodeScope();
      if (!isExplicitWorker) {
        const localDiskCfg = loadLocalBotConfigFromDisk(process.cwd());
        if (localDiskCfg.settings) {
          const appliedLocal = botDb.restoreSettingsSnapshot(localDiskCfg.settings.botSettings, {
            settingTimestamps: localDiskCfg.settings.settingTimestamps,
            allowUntimestampedOverwrite: false,
          });
          if (appliedLocal > 0) {
            invalidateMenuImageCache();
            reloadRuntimeDatabaseFromBridge();
            try {
              keepAliveService.reloadFromDb();
            } catch {}
          }
        }
      }
      const ghConfigActive = !isExplicitWorker && isGitHubConfigSyncActive(botDb.getSettings(), process.env);
      const earlySbSessionsPromise = isSupabaseVaultConfigured()
        ? supabaseVault.pullNodeSessions(earlyNodeScope).catch(() => null)
        : Promise.resolve(null);
      const [ghConfigRes, pulledSbServers, sbBotStateRes] = await Promise.all([
        ghConfigActive
          ? pullBotConfigFromGitHub(botDb.getSettings(), process.env, 2500).catch(() => null)
          : Promise.resolve(null),
        isSupabaseVaultConfigured()
          ? supabaseVault.pullClusterServers().catch(() => null)
          : Promise.resolve(null),
        isSupabaseVaultConfigured()
          ? supabaseVault.pullAllBotStateRows().catch(() => null)
          : Promise.resolve(null),
      ]);
      sbServersStartupRes = pulledSbServers;
      if (ghConfigRes?.settings) {
        const appliedGh = botDb.restoreSettingsSnapshot(ghConfigRes.settings.botSettings, {
          settingTimestamps: ghConfigRes.settings.settingTimestamps,
          allowUntimestampedOverwrite: true,
        });
        if (appliedGh > 0) {
          invalidateMenuImageCache();
          reloadRuntimeDatabaseFromBridge();
          try {
            keepAliveService.reloadFromDb();
          } catch {}
        }
      }
      if (pulledSbServers?.ok) {
        this.supabaseServersPullVerified = true;
        this.supabaseServersExplicitEmpty = Boolean(pulledSbServers.state?.explicitEmpty);
      }
      if (sbBotStateRes?.ok) {
        this.supabaseStatePullVerified = true;
      }
      const sbMetadataReachable = Boolean(pulledSbServers?.ok || sbBotStateRes?.ok);
      const sbSessionsStartupPromise =
        isSupabaseVaultConfigured() && sbMetadataReachable
          ? earlySbSessionsPromise
          : Promise.resolve(null);

      // Fast-path restore for bot_settings, commands_snapshot, auto_joins & cluster_worker_urls (~150ms)
      try {
        const earlyKnownWorkersFast = [
          ...(sbServersStartupRes?.state?.workerUrls || []),
          ...(sbBotStateRes?.botSettings?.knownWorkerUrls || []),
        ];
        const earlyDetectedOrigin = clusterBalancer.getDetectedSelfOrigin();
        const fastSelfUrl =
          earlyDetectedOrigin && !isPlaceholderUrl(earlyDetectedOrigin)
            ? earlyDetectedOrigin
            : earlySelfUrl;
        const earlyOwnerUrlRaw = sbBotStateRes?.botSettings?.ownerUrl || null;
        const earlyOwnerIsFallback =
          Boolean(earlyOwnerUrlRaw) &&
          normalizeClusterUrlKey(earlyOwnerUrlRaw) === normalizeClusterUrlKey(DEFAULT_FALLBACK_RENDER_URL) &&
          !envExplicitWorker &&
          !process.env.PRIMARY_SERVER_URL?.trim() &&
          !earlyKnownWorkersFast.some(
            (w) => normalizeClusterUrlKey(w) === normalizeClusterUrlKey(fastSelfUrl)
          );
        const earlyRoleFast = evaluateClusterRoleFromDiscovery({
          selfUrl: fastSelfUrl,
          primaryCandidateUrl:
            (earlyOwnerIsFallback ? null : earlyOwnerUrlRaw) ||
            (dbPrimaryIsFallbackDefault ? '' : dbPrimaryUrl) ||
            process.env.PRIMARY_SERVER_URL ||
            null,
          knownWorkerUrls: earlyKnownWorkersFast,
          ownerUrl: earlyOwnerIsFallback ? null : earlyOwnerUrlRaw,
          isSelfFallbackDefault: !earlyDetectedOrigin && !process.env.APP_URL?.trim() && !process.env.HEROKU_APP_NAME?.trim(),
        });
        const treatAsWorkerFast = Boolean(isExplicitWorker || earlyRoleFast.isWorker);

        if (sbBotStateRes?.ok && sbBotStateRes.botSettings?.botSettings) {
          const fastSettingsCopy: Record<string, string> = { ...sbBotStateRes.botSettings.botSettings };
          delete fastSettingsCopy[MULTI_TENANT_SNAPSHOT_SETTING_KEY];
          if (treatAsWorkerFast) {
            delete fastSettingsCopy.render_url;
            delete fastSettingsCopy.primary_server_url;
            delete fastSettingsCopy.is_cluster_worker;
            delete fastSettingsCopy.cluster_worker_urls;
          }
          const fastApplied = botDb.restoreSettingsSnapshot(fastSettingsCopy, {
            settingTimestamps: sbBotStateRes.botSettings.settingTimestamps,
            allowUntimestampedOverwrite: false,
          });
          if (fastApplied > 0) {
            invalidateMenuImageCache();
            reloadRuntimeDatabaseFromBridge();
            try {
              keepAliveService.reloadFromDb();
            } catch {}
          }
        }

        if (sbBotStateRes?.ok && sbBotStateRes.autoJoins?.autoJoins?.length) {
          try {
            botDb.restoreAutoJoinPersistenceSnapshot(sbBotStateRes.autoJoins.autoJoins);
          } catch {}
        }
        if (sbBotStateRes?.ok && sbBotStateRes.commands) {
          try {
            botDb.restoreCommandPersistenceSnapshot({
              customCommands: sbBotStateRes.commands.customCommands,
              deletedBuiltInCommands: sbBotStateRes.commands.deletedBuiltInCommands,
              deletedCustomCommands: sbBotStateRes.commands.deletedCustomCommands,
              deletedCategories: sbBotStateRes.commands.deletedCategories,
              customCategories: sbBotStateRes.commands.customCategories,
            });
          } catch {}
        }

        if (
          !treatAsWorkerFast &&
          (sbServersStartupRes?.state ||
            sbBotStateRes?.botSettings?.knownWorkerUrls?.length ||
            sbBotStateRes?.botSettings?.botSettings?.cluster_worker_urls)
        ) {
          const curFast = botDb.getSettings();
          const mergedFastUrls = new Set<string>();
          for (const u of parseClusterWorkerUrls(curFast.cluster_worker_urls, fastSelfUrl || undefined)) {
            const clean = normalizeWorkerBaseUrl(u);
            if (clean) mergedFastUrls.add(clean);
          }
          if (!sbServersStartupRes?.state?.explicitEmpty) {
            for (const u of sbBotStateRes?.botSettings?.knownWorkerUrls || []) {
              const clean = normalizeWorkerBaseUrl(u);
              if (clean) mergedFastUrls.add(clean);
            }
            for (const u of parseClusterWorkerUrls(
              sbBotStateRes?.botSettings?.botSettings?.cluster_worker_urls,
              fastSelfUrl || undefined
            )) {
              const clean = normalizeWorkerBaseUrl(u);
              if (clean) mergedFastUrls.add(clean);
            }
          }
          const mergedFastServers = mergeClusterServerStates(
            {
              workerUrls: Array.from(mergedFastUrls),
              strategy:
                curFast.cluster_load_balancer_strategy === 'fill_local_first'
                  ? 'fill_local_first'
                  : 'least_loaded',
              primaryUrl: fastSelfUrl || curFast.render_url || '',
              updatedAt: botDb.getSettingTimestamps().cluster_worker_urls || 0,
            },
            sbServersStartupRes?.state || null,
            { allowEmptyOverwrite: Boolean(sbServersStartupRes?.state?.explicitEmpty) }
          );
          if (mergedFastServers.workerUrls.length > 0) {
            clusterBalancer.recordKnownPeerUrls(mergedFastServers.workerUrls);
            botDb.updateSetting('cluster_worker_urls', mergedFastServers.workerUrls.join('\n'), {
              timestamp: mergedFastServers.updatedAt || Date.now(),
            });
            botDb.updateSetting('cluster_load_balancer_strategy', mergedFastServers.strategy, {
              timestamp: mergedFastServers.updatedAt || Date.now(),
            });
          }
        }

        // Apply GitHub `config/heroku-servers.json` if present, otherwise seed built-in 9 Heroku servers
        // from `src/config/herokuServers.json` immediately on primary nodes (0ms, zero Supabase load).
        if (!treatAsWorkerFast) {
          const curAfterMerge = botDb.getSettings();
          if (ghConfigRes?.servers) {
            const ghUrls = parseClusterWorkerUrls(
              ghConfigRes.servers.workers.join('\n'),
              fastSelfUrl || undefined
            );
            const ghTs = ghConfigRes.servers.updatedAt || Date.now();
            const localWorkersTs = botDb.getSettingTimestamps().cluster_worker_urls || 0;
            if (ghTs >= localWorkersTs && (ghUrls.length > 0 || ghConfigRes.servers.explicitEmpty)) {
              if (ghUrls.length > 0) clusterBalancer.recordKnownPeerUrls(ghUrls);
              botDb.updateSetting('cluster_worker_urls', ghUrls.join('\n'), { timestamp: ghTs });
              botDb.updateSetting('cluster_load_balancer_strategy', ghConfigRes.servers.strategy, {
                timestamp: ghTs,
              });
              botDb.updateSetting('heroku_defaults_seeded_v1', 'true', { timestamp: ghTs });
            }
          } else if (
            !String(curAfterMerge.cluster_worker_urls || '').trim() &&
            curAfterMerge.heroku_defaults_seeded_v1 !== 'true' &&
            !sbServersStartupRes?.state?.explicitEmpty
          ) {
            const defaultWorkers = getDefaultHerokuWorkerUrls(fastSelfUrl || undefined);
            if (defaultWorkers.length > 0) {
              const nowTs = Date.now();
              clusterBalancer.recordKnownPeerUrls(defaultWorkers);
              botDb.updateSetting('cluster_worker_urls', defaultWorkers.join('\n'), { timestamp: nowTs });
              botDb.updateSetting('heroku_defaults_seeded_v1', 'true', { timestamp: nowTs });
            }
          }
        }
      } catch {}
      this.markFastStateBootstrapReady();
      this.githubCommandsHydratePromise = this.hydrateCommandsFromGitHubInBackground();

      let initialSbNodeSessionsRes = await sbSessionsStartupPromise;
      if (
        isSupabaseVaultConfigured() &&
        sbMetadataReachable &&
        !isExplicitWorker &&
        earlyNodeScope !== 'primary' &&
        (!initialSbNodeSessionsRes?.ok || Object.keys(initialSbNodeSessionsRes.sessions || {}).length === 0)
      ) {
        const primaryFallbackRes = await supabaseVault.pullNodeSessions('primary').catch(() => null);
        if (primaryFallbackRes?.ok && Object.keys(primaryFallbackRes.sessions || {}).length > 0) {
          initialSbNodeSessionsRes = primaryFallbackRes;
          earlyNodeScope = 'primary';
        }
      }

      let sbNodeSessionsRes = initialSbNodeSessionsRes;
      let sbIncrementalSessions: Record<string, VaultSessionEntry> = sbNodeSessionsRes?.ok
        ? { ...sbNodeSessionsRes.sessions }
        : {};
      let sbIncrementalSessionCount = Object.keys(sbIncrementalSessions).length;
      const sbHasIncrementalState = Boolean(
        sbBotStateRes?.ok && (sbBotStateRes.botSettings || sbBotStateRes.commands || sbBotStateRes.autoJoins)
      );
      const sbMigrationDone = Boolean(
        sbBotStateRes?.ok && sbBotStateRes.migrationState?.githubVaultMigratedV1
      );
      let hasLocalSecondaryOnBoot = false;
      try {
        hasLocalSecondaryOnBoot =
          fs.existsSync(this.secondarySessionsRoot) &&
          fs.readdirSync(this.secondarySessionsRoot).some((entry) =>
            fs.existsSync(path.join(this.secondarySessionsRoot, entry, 'creds.json'))
          );
      } catch {}

      shouldMigrateToSupabaseIncremental = Boolean(
        isSupabaseVaultConfigured() &&
          (sbNodeSessionsRes?.tableReady || sbBotStateRes?.tableReady) &&
          (!sbMigrationDone || sbIncrementalSessionCount === 0 || !sbHasIncrementalState)
      );

      const sbSettingsTs = Number(sbBotStateRes?.botSettings?.updatedAt || 0);
      const settingsMeta = sbBotStateRes?.botSettings
        ? {
            ownerUrl: sbBotStateRes.botSettings.ownerUrl || null,
            ownerAppName: sbBotStateRes.botSettings.ownerAppName || null,
            knownWorkerUrls: sbBotStateRes.botSettings.knownWorkerUrls || [],
          }
        : null;
      type BootSettingsLayer = {
        botSettings: Record<string, string>;
        settingTimestamps?: Record<string, number>;
        updatedAt: number;
        label: string;
      };
      const sbSettingsSnapshotForBoot: BootSettingsLayer | null = sbBotStateRes?.botSettings?.botSettings
        ? {
            botSettings: sbBotStateRes.botSettings.botSettings,
            settingTimestamps: sbBotStateRes.botSettings.settingTimestamps,
            updatedAt: sbSettingsTs,
            label: 'SupabaseState',
          }
        : null;
      let settingsTenantSnapshot: string | null =
        sbSettingsSnapshotForBoot &&
        typeof sbSettingsSnapshotForBoot.botSettings[MULTI_TENANT_SNAPSHOT_SETTING_KEY] === 'string'
          ? sbSettingsSnapshotForBoot.botSettings[MULTI_TENANT_SNAPSHOT_SETTING_KEY]
          : null;

      let vaultTenantSnapshot: string | null = null;
      const vaultKnownWorkerUrls: string[] = [];
      const vaultWorkerVaultUrls: string[] = [];

      const detectedOriginAtBoot = clusterBalancer.getDetectedSelfOrigin();
      const rawKeepAliveSelf = keepAliveService.getStatus().renderUrl;
      const selfUrl =
        detectedOriginAtBoot && !isPlaceholderUrl(detectedOriginAtBoot)
          ? detectedOriginAtBoot
          : rawKeepAliveSelf;
      const selfAppName = process.env.HEROKU_APP_NAME || null;
      const rawConfiguredRenderUrl = (botDb.getSettings().render_url || '').trim();
      const renderUrlTimestamp = botDb.getSettingTimestamps().render_url || 0;
      const isSelfUrlFallback =
        !detectedOriginAtBoot &&
        !process.env.APP_URL?.trim() &&
        !process.env.HEROKU_APP_NAME?.trim() &&
        (((!rawConfiguredRenderUrl ||
          normalizeClusterUrlKey(rawConfiguredRenderUrl) ===
            normalizeClusterUrlKey(DEFAULT_FALLBACK_RENDER_URL)) &&
          normalizeClusterUrlKey(selfUrl) === normalizeClusterUrlKey(DEFAULT_FALLBACK_RENDER_URL)) ||
          renderUrlTimestamp <= 1);
      const ownerVaultMeta = settingsMeta;
      const rawOwnerUrlForNode = ownerVaultMeta?.ownerUrl || null;
      const earlyKnownWorkers = [
        ...(sbServersStartupRes?.state?.workerUrls || []),
        ...(settingsMeta?.knownWorkerUrls || []),
        ...vaultKnownWorkerUrls,
        ...vaultWorkerVaultUrls,
      ];
      const selfListedInKnownWorkers = Boolean(
        normalizeClusterUrlKey(selfUrl) &&
          earlyKnownWorkers.some((w) => normalizeClusterUrlKey(w) === normalizeClusterUrlKey(selfUrl))
      );
      // Never treat baked-in DEFAULT_FALLBACK_RENDER_URL stored in Vault ownerUrl as a separate Primary node
      // unless explicitly configured via PRIMARY_SERVER_URL or this node itself is listed as a Worker.
      const ownerUrlIsStaleFallbackDefault =
        Boolean(rawOwnerUrlForNode) &&
        normalizeClusterUrlKey(rawOwnerUrlForNode) === normalizeClusterUrlKey(DEFAULT_FALLBACK_RENDER_URL) &&
        !envExplicitWorker &&
        !process.env.PRIMARY_SERVER_URL?.trim() &&
        !selfListedInKnownWorkers;
      const ownerUrlForNode = ownerUrlIsStaleFallbackDefault ? null : rawOwnerUrlForNode;
      const effectiveDbPrimaryUrl =
        dbPrimaryUrl &&
        normalizeClusterUrlKey(dbPrimaryUrl) === normalizeClusterUrlKey(DEFAULT_FALLBACK_RENDER_URL) &&
        !envExplicitWorker &&
        !process.env.PRIMARY_SERVER_URL?.trim()
          ? ''
          : dbPrimaryUrl;

      const earlyRoleDiscovery = evaluateClusterRoleFromDiscovery({
        selfUrl,
        primaryCandidateUrl: ownerUrlForNode || effectiveDbPrimaryUrl || process.env.PRIMARY_SERVER_URL || null,
        knownWorkerUrls: earlyKnownWorkers,
        ownerUrl: ownerUrlForNode,
        isSelfFallbackDefault: isSelfUrlFallback,
      });
      let foreignVault = earlyRoleDiscovery.isWorker;
      if (foreignVault) {
        sessionCloudSync.setWorkerNodeFlag(true);
      }

      if (
        (sessionCloudSync.isConfigured() && settingsMeta) ||
        (foreignVault && (ownerUrlForNode || effectiveDbPrimaryUrl))
      ) {
        if (sessionCloudSync.isConfigured() && settingsMeta) {
          foreignVault =
            foreignVault ||
            isVaultOwnedByAnotherNode(
              ownerUrlIsStaleFallbackDefault && ownerVaultMeta
                ? { ...ownerVaultMeta, ownerUrl: null }
                : ownerVaultMeta,
              {
                selfUrl,
                selfAppName,
                isWorkerNode: sessionCloudSync.isWorkerNode(),
                isSelfUrlFallback,
              }
            );
        }

        const effectiveOwnerUrl = ownerUrlForNode || effectiveDbPrimaryUrl || null;
        if (foreignVault && !envExplicitWorker) {
          let hasLocalSecondaryDir = false;
          try {
            hasLocalSecondaryDir =
              fs.existsSync(this.secondarySessionsRoot) &&
              fs.readdirSync(this.secondarySessionsRoot).length > 0;
          } catch {}
          const quickSelfCheck = evaluateForeignVaultTakeover({
            foreignVault,
            envExplicitWorker,
            selfUrl,
            ownerUrl: effectiveOwnerUrl,
            knownWorkerUrls: ownerVaultMeta?.knownWorkerUrls || earlyKnownWorkers,
            workerVaults: null,
            hasLocalPrimary,
            hasLocalSecondary: hasLocalSecondaryDir,
            ownerReachable: true,
          });
          if (quickSelfCheck.reason === 'owner_node_online') {
            const ownerReachable = await probeVaultOwnerHealth(
              effectiveOwnerUrl,
              3500,
              PROCESS_BOOT_INSTANCE_ID
            );
            const finalDecision = evaluateForeignVaultTakeover({
              foreignVault,
              envExplicitWorker,
              selfUrl,
              ownerUrl: effectiveOwnerUrl,
              knownWorkerUrls: ownerVaultMeta?.knownWorkerUrls || earlyKnownWorkers,
              workerVaults: null,
              hasLocalPrimary,
              hasLocalSecondary: hasLocalSecondaryDir,
              ownerReachable,
            });
            if (!finalDecision.treatAsWorker) {
              foreignVault = false;
              sessionCloudSync.setWorkerNodeFlag(false);
              botDb.updateSetting('is_cluster_worker', 'false');
              botDb.updateSetting('primary_server_url', '');
              this.addLog(
                '☁️ Previous Primary server offline/replaced — taking over as Primary & restoring Cloud Vault sessions...',
                'info'
              );
            }
          }
        }

        if (!foreignVault && dbWorkerFlag && !envExplicitWorker && (isPlaceholderUrl(selfUrl) || ownerUrlIsStaleFallbackDefault || !effectiveDbPrimaryUrl)) {
          sessionCloudSync.setWorkerNodeFlag(false);
          botDb.updateSetting('is_cluster_worker', 'false');
          botDb.updateSetting('primary_server_url', '');
        }

        // Prevent Heroku rolling-deploy false-positive: if node is NOT explicitly a worker,
        // has a placeholder/default URL, and is not listed in knownWorkerUrls/workerVaults,
        // never trap Primary in permanent worker mode.
        if (foreignVault && !envExplicitWorker && isPlaceholderUrl(selfUrl)) {
          const selfKey = normalizeClusterUrlKey(selfUrl);
          const listedAsWorker =
            Boolean(selfKey) &&
            (ownerVaultMeta?.knownWorkerUrls || []).some((u) => normalizeClusterUrlKey(u) === selfKey);
          if (!listedAsWorker) {
            foreignVault = false;
            sessionCloudSync.setWorkerNodeFlag(false);
            botDb.updateSetting('is_cluster_worker', 'false');
            botDb.updateSetting('primary_server_url', '');
          }
        }

        if (!foreignVault && isSelfUrlFallback && ownerVaultMeta?.ownerUrl?.trim() && !ownerUrlIsStaleFallbackDefault) {
          const adoptedUrl = ownerVaultMeta.ownerUrl.trim().replace(/\/+$/, '');
          if (adoptedUrl) {
            botDb.updateSetting('render_url', adoptedUrl, { timestamp: 1 });
            try {
              keepAliveService.reloadFromDb();
            } catch {}
          }
        }

        if (foreignVault) {
          sessionCloudSync.setWorkerNodeFlag(true);
          if (effectiveOwnerUrl && typeof effectiveOwnerUrl === 'string' && effectiveOwnerUrl.trim()) {
            const ownerNorm = normalizeClusterUrlKey(effectiveOwnerUrl);
            if (ownerNorm) {
              botDb.updateSetting('primary_server_url', effectiveOwnerUrl.trim().replace(/\/+$/, ''));
              botDb.updateSetting('is_cluster_worker', 'true');
            }
          }
        }
      }

      const sanitizeVaultSettingsForNode = (rawSettings: Record<string, string>) => {
        const copy = { ...rawSettings };
        // Handle multi_tenant_platform_snapshot_v1 in a single consolidated merge below (prevents 3x redundant parses!)
        delete copy[MULTI_TENANT_SNAPSHOT_SETTING_KEY];
        if (foreignVault || sessionCloudSync.isWorkerNode()) {
          delete copy.render_url;
          delete copy.primary_server_url;
          delete copy.is_cluster_worker;
          delete copy.cluster_worker_urls;
        }
        return copy;
      };

      let restoredSettingsTotal = 0;
      const orderedSettingsLayers = [sbSettingsSnapshotForBoot]
        .filter((item): item is BootSettingsLayer => Boolean(item))
        .sort((a, b) => a.updatedAt - b.updatedAt);
      for (const layer of orderedSettingsLayers) {
        try {
          restoredSettingsTotal += botDb.restoreSettingsSnapshot(
            sanitizeVaultSettingsForNode(layer.botSettings),
            {
              settingTimestamps: layer.settingTimestamps,
              allowUntimestampedOverwrite: false,
            }
          );
        } catch (settingsRestoreErr: any) {
          console.warn(`[${layer.label}:restoreSettings]`, settingsRestoreErr?.message || settingsRestoreErr);
        }
      }

      // 2-Incremental: Restore commands, auto-joins & this node's sessions from Lightweight Supabase Rows if present
      if (sbBotStateRes?.ok) {
        if (sbBotStateRes.autoJoins?.autoJoins?.length) {
          try {
            const restoredSbAutoJoins = botDb.restoreAutoJoinPersistenceSnapshot(sbBotStateRes.autoJoins.autoJoins);
            if (restoredSbAutoJoins > 0) {
              this.addLog(
                `⚡ Restored ${restoredSbAutoJoins} auto-join rule(s) from Lightweight Supabase Store.`,
                'success'
              );
            }
          } catch {}
        }
        if (sbBotStateRes.commands) {
          try {
            botDb.restoreCommandPersistenceSnapshot({
              customCommands: sbBotStateRes.commands.customCommands,
              deletedBuiltInCommands: sbBotStateRes.commands.deletedBuiltInCommands,
              deletedCustomCommands: sbBotStateRes.commands.deletedCustomCommands,
              deletedCategories: sbBotStateRes.commands.deletedCategories,
              customCategories: sbBotStateRes.commands.customCategories,
            });
          } catch {}
        }
      }

      // Re-resolve Supabase node_scope AFTER foreignVault, ownerUrl & knownWorkerUrls settle on cold boot
      const mergedKnownWorkerUrlsForScope = [
        ...(sbServersStartupRes?.state?.workerUrls || []),
        ...(settingsMeta?.knownWorkerUrls || []),
        ...vaultKnownWorkerUrls,
        ...vaultWorkerVaultUrls,
      ];
      const postDiscoverySelfUrl =
        clusterBalancer.getDetectedSelfOrigin() || keepAliveService.getStatus().renderUrl;
      const scopePlan = resolveNodeScopeAfterDiscovery({
        earlyNodeScope,
        isWorkerNode: sessionCloudSync.isWorkerNode(),
        foreignVault,
        selfUrl: postDiscoverySelfUrl,
        selfAppName,
        sessionCloudNamespace: process.env.SESSION_CLOUD_NAMESPACE || null,
        isSelfUrlPlaceholder: isSelfUrlFallback || isPlaceholderUrl(postDiscoverySelfUrl),
        knownWorkerUrls: mergedKnownWorkerUrlsForScope,
        earlyPulledSessionCount: sbIncrementalSessionCount,
        buildWorkerScope: buildWorkerNodeScope,
      });
      if (scopePlan.matchedKnownWorkerUrl) {
        sessionCloudSync.setWorkerNodeFlag(true);
        foreignVault = true;
        clusterBalancer.recordDetectedSelfOrigin(scopePlan.matchedKnownWorkerUrl);
        const resolvedPrimaryFromBoot = (
          sbServersStartupRes?.state?.primaryUrl ||
          ownerUrlForNode ||
          ''
        )
          .trim()
          .replace(/\/+$/, '');
        if (
          resolvedPrimaryFromBoot &&
          normalizeClusterUrlKey(resolvedPrimaryFromBoot) !==
            normalizeClusterUrlKey(scopePlan.matchedKnownWorkerUrl)
        ) {
          botDb.updateSetting('primary_server_url', resolvedPrimaryFromBoot);
          botDb.updateSetting('is_cluster_worker', 'true');
        }
        if ((botDb.getSettings().cluster_worker_urls || '').trim()) {
          botDb.updateSetting('cluster_worker_urls', '', { timestamp: Date.now() });
        }
        if (isSelfUrlFallback) {
          try {
            botDb.updateSetting('render_url', scopePlan.matchedKnownWorkerUrl, { timestamp: 1 });
            keepAliveService.reloadFromDb();
          } catch {}
        }
      }
      if (scopePlan.discardEarlyPrimaryRows) {
        sbIncrementalSessions = {};
        sbIncrementalSessionCount = 0;
      }
      if (scopePlan.shouldPullResolvedScope && isSupabaseVaultConfigured()) {
        for (const candScope of scopePlan.candidateScopes) {
          if (candScope === earlyNodeScope && !scopePlan.discardEarlyPrimaryRows) continue;
          const res = await supabaseVault.pullNodeSessions(candScope).catch(() => null);
          if (res?.ok && Object.keys(res.sessions).length > 0) {
            sbNodeSessionsRes = res;
            sbIncrementalSessions = { ...res.sessions };
            sbIncrementalSessionCount = Object.keys(sbIncrementalSessions).length;
            break;
          }
        }
      }

      if (sbIncrementalSessionCount > 0) {
        try {
          const sbPlan = planVaultSessionRestore({
            sessions: sbIncrementalSessions,
            vaultPrimaryPhone: sbNodeSessionsRes?.primaryPhone || null,
            hasLocalPrimary: this.hasRegisteredSession(),
            localPrimaryPhone: this.phoneNumber,
            foreignVault: false,
            isCredsValid: (credsJson) => {
              try {
                return this.isCredsPaired(JSON.parse(credsJson));
              } catch {
                return false;
              }
            },
          });
          let sbRestoredCount = 0;
          for (const item of sbPlan) {
            const { phone: cleanPhone, targetRole, entry } = item;
            if (earlyNodeScope === 'primary' && !scopePlan.discardEarlyPrimaryRows && !foreignVault) {
              this.bootImportedPrimaryScopePhones.add(cleanPhone);
            }
            this.markSessionRestoredForBootGrace(cleanPhone);
            if (targetRole === 'primary') {
              const primaryAlreadyExists = this.hasRegisteredSession();
              fs.mkdirSync(this.sessionDir, { recursive: true });
              const { localFiles, localCredsMtimeMs } = readLocalAuthDirSnapshot(this.sessionDir);
              const writePlan = planVaultSessionFileWrites({
                localFiles,
                localCredsMtimeMs,
                vaultFiles: entry.files,
                vaultUpdatedAt: entry.updatedAt,
                isLocalCredsValid: primaryAlreadyExists,
              });
              let wroteAny = false;
              for (const fileItem of writePlan.filesToWrite) {
                fs.writeFileSync(path.join(this.sessionDir, fileItem.fileName), fileItem.content, 'utf-8');
                wroteAny = true;
              }
              botDb.saveSessionAuthFilesBatch(cleanPhone, entry.files);
              this.phoneNumber = cleanPhone;
              this.userJid = entry.userJid || `${cleanPhone}@s.whatsapp.net`;
              botDb.saveSessionBackup({
                sessionId: cleanPhone,
                phoneNumber: cleanPhone,
                userJid: this.userJid,
                credsJson: entry.files['creds.json'],
                sessionString: 'ALIXMD~' + Buffer.from(entry.files['creds.json']).toString('base64'),
                connectedAt: entry.updatedAt || Date.now(),
              });
              botDb.upsertConnectedAccount({
                phoneNumber: cleanPhone,
                userJid: this.userJid,
                status: 'active',
              });
              hasLocalPrimary = true;
              if (!primaryAlreadyExists || wroteAny) sbRestoredCount++;
            } else {
              const secDir = path.join(this.secondarySessionsRoot, cleanPhone);
              const secCredsPath = path.join(secDir, 'creds.json');
              let localSecValid = false;
              if (fs.existsSync(secCredsPath)) {
                try {
                  localSecValid = this.isCredsPaired(JSON.parse(fs.readFileSync(secCredsPath, 'utf-8')));
                } catch {
                  localSecValid = false;
                }
              }
              fs.mkdirSync(secDir, { recursive: true });
              const { localFiles, localCredsMtimeMs } = readLocalAuthDirSnapshot(secDir);
              const writePlan = planVaultSessionFileWrites({
                localFiles,
                localCredsMtimeMs,
                vaultFiles: entry.files,
                vaultUpdatedAt: entry.updatedAt,
                isLocalCredsValid: localSecValid,
              });
              let wroteAnySec = false;
              for (const fileItem of writePlan.filesToWrite) {
                fs.writeFileSync(path.join(secDir, fileItem.fileName), fileItem.content, 'utf-8');
                wroteAnySec = true;
              }
              botDb.saveSessionAuthFilesBatch(cleanPhone, entry.files);
              botDb.saveSessionBackup({
                sessionId: cleanPhone,
                phoneNumber: cleanPhone,
                userJid: entry.userJid || `${cleanPhone}@s.whatsapp.net`,
                credsJson: entry.files['creds.json'],
                sessionString: 'ALIXMD~' + Buffer.from(entry.files['creds.json']).toString('base64'),
                connectedAt: entry.updatedAt || Date.now(),
              });
              botDb.upsertConnectedAccount({
                phoneNumber: cleanPhone,
                userJid: entry.userJid || `${cleanPhone}@s.whatsapp.net`,
                status: 'active',
              });
              if (!localSecValid || wroteAnySec) sbRestoredCount++;
            }
          }
          if (sbRestoredCount > 0) {
            this.addLog(
              `⚡ Restored ${sbRestoredCount} WhatsApp session(s) directly from Supabase Permanent Store!`,
              'success'
            );
          }
        } catch (sbSessErr: any) {
          console.warn('[SupabaseVault:restoreNodeSessions]', sbSessErr?.message || sbSessErr);
        }
      }



      // 2-Hybrid-A: Pull & Merge Bot Creator Accounts ONCE (Supabase + GitHub Repo + Local SQLite)
      // 2-Hybrid-A: Kick off multi-tenant Bot Creator accounts restore in background so it NEVER delays
      // WhatsApp Primary & Secondary socket startup after a Heroku deploy! (Awaited before bootstrapSettled.)
      const deferredVaultTenantSnap = vaultTenantSnapshot;
      const deferredSettingsTenantSnap = settingsTenantSnapshot;
      vaultTenantSnapshot = null;
      settingsTenantSnapshot = null;
      const pendingBotAccountsTask = (async (): Promise<{ ok: boolean; userCount: number } | null> => {
        let localSummary: { ok: boolean; userCount: number } | null = null;
        try {
          let pulledSbAccounts =
            isSupabaseVaultConfigured() && sbMetadataReachable
              ? await supabaseVault.pullBotAccounts().catch(() => null)
              : null;
          if (pulledSbAccounts) {
            localSummary = {
              ok: Boolean(pulledSbAccounts.ok),
              userCount: Number(pulledSbAccounts.userCount || 0),
            };
          }

          let localTenantSnap = botDb.getSetting(MULTI_TENANT_SNAPSHOT_SETTING_KEY) || null;
          if (!localTenantSnap && tenantPlatform.getTenantUserCount() > 0) {
            flushTenantSnapshotToDbNow();
            localTenantSnap = botDb.getSetting(MULTI_TENANT_SNAPSHOT_SETTING_KEY) || null;
          }

          const rawCandidates = [
            localTenantSnap,
            deferredVaultTenantSnap,
            deferredSettingsTenantSnap,
            pulledSbAccounts?.snapshotJson || null,
          ].filter((s): s is string => typeof s === 'string' && s.trim().length > 2);

          const uniqueCandidates: string[] = [];
          for (const cand of rawCandidates) {
            if (!uniqueCandidates.includes(cand)) {
              uniqueCandidates.push(cand);
            }
          }
          const hadSbAccountsSnapshot = Boolean(pulledSbAccounts?.snapshotJson);
          localTenantSnap = null;
          pulledSbAccounts = null;

          if (uniqueCandidates.length > 0) {
            let mergedTenantsJson = uniqueCandidates[0];
            for (let i = 1; i < uniqueCandidates.length; i++) {
              mergedTenantsJson = mergeTenantPlatformSnapshotJson(mergedTenantsJson, uniqueCandidates[i], {
                allowDeletion: true,
              });
              uniqueCandidates[i] = '';
            }
            uniqueCandidates.length = 0;

            const mergedUserCount = countTenantUsersInSnapshot(mergedTenantsJson);
            if (mergedUserCount > 0 || hadSbAccountsSnapshot) {
              botDb.updateSetting(MULTI_TENANT_SNAPSHOT_SETTING_KEY, mergedTenantsJson, { timestamp: Date.now() });
              const restoredCreatorCount = tenantPlatform.restorePlatformSnapshotJson(mergedTenantsJson);
              markTenantSnapshotClean();
              if (restoredCreatorCount > 0 && hadSbAccountsSnapshot) {
                this.addLog(
                  `🗄️ Restored ${restoredCreatorCount} Bot Creator account(s) from Supabase Hybrid Vault.`,
                  'success'
                );
              }
            }
            mergedTenantsJson = '';
          }
        } catch (sbAcctErr: any) {
          console.warn('[SupabaseVault:restoreBotAccounts]', sbAcctErr?.message || sbAcctErr);
        }
        return localSummary;
      })();

      // Re-assert primary_server_url on worker nodes after settings restore
      if (foreignVault && ownerUrlForNode?.trim()) {
        botDb.updateSetting('primary_server_url', ownerUrlForNode.trim().replace(/\/+$/, ''));
        botDb.updateSetting('is_cluster_worker', 'true');
      }

      // 2-Hybrid-B: Merge & Auto-Recover Heroku Worker Servers from Supabase + GitHub Repo + Local SQLite + Env
      let pendingWorkerHydrationTask: Promise<void> = Promise.resolve();
      if (!foreignVault && !sessionCloudSync.isWorkerNode()) {
        try {
          const postSettings = botDb.getSettings();
          const candidateWorkerSet = new Set<string>();
          for (const u of parseClusterWorkerUrls(postSettings.cluster_worker_urls, selfUrl || undefined)) {
            const clean = normalizeWorkerBaseUrl(u);
            if (clean) candidateWorkerSet.add(clean);
          }
          for (const u of vaultKnownWorkerUrls) {
            const clean = normalizeWorkerBaseUrl(u);
            if (clean) candidateWorkerSet.add(clean);
          }
          for (const u of settingsMeta?.knownWorkerUrls || []) {
            const clean = normalizeWorkerBaseUrl(u);
            if (clean) candidateWorkerSet.add(clean);
          }
          for (const u of vaultWorkerVaultUrls) {
            const clean = normalizeWorkerBaseUrl(u);
            if (clean) candidateWorkerSet.add(clean);
          }
          if (process.env.CLUSTER_WORKER_URLS) {
            for (const u of parseClusterWorkerUrls(process.env.CLUSTER_WORKER_URLS, selfUrl || undefined)) {
              const clean = normalizeWorkerBaseUrl(u);
              if (clean) candidateWorkerSet.add(clean);
            }
          }

          const localServerState = {
            workerUrls: Array.from(candidateWorkerSet),
            strategy:
              postSettings.cluster_load_balancer_strategy === 'fill_local_first'
                ? ('fill_local_first' as const)
                : ('least_loaded' as const),
            primaryUrl: selfUrl || postSettings.render_url || '',
            updatedAt: botDb.getSettingTimestamps().cluster_worker_urls || 0,
          };
          const mergedServerState = mergeClusterServerStates(localServerState, sbServersStartupRes?.state || null, {
            allowEmptyOverwrite: Boolean(sbServersStartupRes?.state?.explicitEmpty),
          });
          if (mergedServerState.workerUrls.length > 0) {
            clusterBalancer.recordKnownPeerUrls(mergedServerState.workerUrls);
            botDb.updateSetting('cluster_worker_urls', mergedServerState.workerUrls.join('\n'), {
              timestamp: mergedServerState.updatedAt || Date.now(),
            });
            botDb.updateSetting('cluster_load_balancer_strategy', mergedServerState.strategy, {
              timestamp: mergedServerState.updatedAt || Date.now(),
            });
            if (sbServersStartupRes?.state?.workerUrls.length) {
              this.addLog(
                `🗄️ Restored ${mergedServerState.workerUrls.length} Heroku worker server(s) from Supabase Hybrid Vault.`,
                'success'
              );
            }
            if (isSupabaseVaultConfigured() && supabaseVault.isIncrementalStoreActive()) {
              const workerUrlsToHydrate = [...mergedServerState.workerUrls];
              // Hydrate worker backups in parallel WITHOUT blocking local Primary & Secondary socket startup!
              pendingWorkerHydrationTask = (async () => {
                let hydratedWorkerSessions = 0;
                const batchSize = 4;
                for (let i = 0; i < workerUrlsToHydrate.length; i += batchSize) {
                  const batch = workerUrlsToHydrate.slice(i, i + batchSize);
                  const pulledBatch = await Promise.allSettled(
                    batch.map((workerUrl) =>
                      supabaseVault
                        .pullNodeSessions(buildWorkerNodeScope(workerUrl))
                        .then((pulledWorker) => ({ workerUrl, pulledWorker }))
                    )
                  );
                  for (const item of pulledBatch) {
                    if (item.status === 'fulfilled') {
                      const { workerUrl, pulledWorker } = item.value;
                      if (pulledWorker?.ok && Object.keys(pulledWorker.sessions).length > 0) {
                        botDb.upsertWorkerVaultBackup(workerUrl, pulledWorker.sessions, Date.now());
                        hydratedWorkerSessions += Object.keys(pulledWorker.sessions).length;
                      }
                    }
                  }
                }
                if (hydratedWorkerSessions > 0) {
                  this.addLog(
                    `⚡ Restored ${hydratedWorkerSessions} worker WhatsApp session backup(s) from Supabase Store.`,
                    'success'
                  );
                }
              })();
            }
          }
        } catch (sbSrvErr: any) {
          console.warn('[SupabaseVault:restoreClusterServers]', sbSrvErr?.message || sbSrvErr);
        }
      }

      if (restoredSettingsTotal > 0) {
        invalidateMenuImageCache();
        reloadRuntimeDatabaseFromBridge();
        try {
          keepAliveService.reloadFromDb();
        } catch {}
        this.addLog(
          `☁️ Restored ${restoredSettingsTotal} bot/user setting(s) automatically from Cloud Vault.`,
          'success'
        );
      }

      // Reclaim temporary boot JSON buffers & SQLite caches BEFORE spinning up Baileys WebSockets!
      botDb.shrinkMemory(false);
      tenantPlatform.clearRuntimeCaches();
      if (typeof (globalThis as any).gc === 'function') {
        try {
          (globalThis as any).gc();
        } catch {}
      }

      // 2a. Local Encrypted Disaster-Recovery Mirror fallback: if remote Cloud Vault was unconfigured,
      //     unreachable, or empty AND local SQLite has no sessions/workers yet, recover from local
      //     atomic encrypted snapshot (`data/vault-snapshot-*.enc.json`).
      if (!this.hasRegisteredSession() && botDb.getAllSessionBackups().length === 0) {
        try {
          const localMirrorVault = sessionCloudSync.readLocalEncryptedVaultMirror();
          const localMirrorSettings = sessionCloudSync.readLocalEncryptedSettingsMirror();
          let recoveredLocalSettings = 0;
          if (localMirrorVault?.botSettings && typeof localMirrorVault.botSettings === 'object') {
            recoveredLocalSettings += botDb.restoreSettingsSnapshot(localMirrorVault.botSettings, {
              allowUntimestampedOverwrite: false,
            });
          }
          if (localMirrorSettings?.botSettings && typeof localMirrorSettings.botSettings === 'object') {
            recoveredLocalSettings += botDb.restoreSettingsSnapshot(localMirrorSettings.botSettings, {
              settingTimestamps: localMirrorSettings.settingTimestamps,
              allowUntimestampedOverwrite: false,
            });
          }
          if (recoveredLocalSettings > 0) {
            invalidateMenuImageCache();
            reloadRuntimeDatabaseFromBridge();
          }
          if (
            localMirrorVault?.autoJoins &&
            Array.isArray(localMirrorVault.autoJoins) &&
            localMirrorVault.autoJoins.length > 0
          ) {
            botDb.restoreAutoJoinPersistenceSnapshot(localMirrorVault.autoJoins);
          }
          if (
            localMirrorVault &&
            (Array.isArray(localMirrorVault.customCommands) ||
              Array.isArray(localMirrorVault.deletedBuiltInCommands) ||
              Array.isArray(localMirrorVault.deletedCustomCommands) ||
              Array.isArray(localMirrorVault.deletedCategories) ||
              Array.isArray(localMirrorVault.customCategories))
          ) {
            botDb.restoreCommandPersistenceSnapshot({
              customCommands: localMirrorVault.customCommands,
              deletedBuiltInCommands: localMirrorVault.deletedBuiltInCommands,
              deletedCustomCommands: localMirrorVault.deletedCustomCommands,
              deletedCategories: localMirrorVault.deletedCategories,
              customCategories: localMirrorVault.customCategories,
            });
          }
          if (localMirrorVault?.workerVaults) {
            botDb.restoreWorkerVaultBackupsSnapshot(localMirrorVault.workerVaults);
          }
          if (localMirrorVault?.sessions && Object.keys(localMirrorVault.sessions).length > 0) {
            const restoredLocalSessions = await this.importClusterVaultSessions(
              localMirrorVault.sessions,
              false
            );
            hasLocalPrimary = this.hasRegisteredSession();
            if (restoredLocalSessions > 0) {
              this.addLog(
                `🛡️ Recovered ${restoredLocalSessions} session(s) from local encrypted disaster-recovery mirror.`,
                'success'
              );
            }
          }
        } catch {}
      }

      // 2b. On worker servers, pull latest commands, settings & auto-joins from Primary regardless of local session state,
      //     and also restore worker session vault from Primary if no local primary session exists yet.
      const configuredPrimaryUrl = this.resolveConfiguredPrimaryUrl();
      const selfUrlForPull = keepAliveService.getStatus().renderUrl;
      if (configuredPrimaryUrl) {
        try {
          const pulledConfig = await this.syncFromPrimaryIfNeeded({
            force: true,
            minIntervalMs: 0,
            maxWaitMs: 5000,
          });
          if (pulledConfig) {
            reloadRuntimeDatabaseFromBridge();
            this.addLog('🔄 Synced latest commands & settings from Primary Server on startup.', 'success');
          }
        } catch {}

        if (
          normalizeClusterUrlKey(configuredPrimaryUrl) !== normalizeClusterUrlKey(selfUrlForPull) &&
          !this.hasRegisteredSession()
        ) {
          try {
            const pulledBackup = await clusterBalancer.pullWorkerVaultFromPrimary(
              configuredPrimaryUrl,
              selfUrlForPull
            );
            if (pulledBackup?.userSettings && typeof pulledBackup.userSettings === 'object') {
              botDb.restoreSettingsSnapshot(pulledBackup.userSettings);
              reloadRuntimeDatabaseFromBridge();
            }
            if (pulledBackup?.sessions && Object.keys(pulledBackup.sessions).length > 0) {
              await this.importClusterVaultSessions(pulledBackup.sessions, false);
              hasLocalPrimary = this.hasRegisteredSession();
            }
          } catch {}
        }
      }

      if (this.isShuttingDown) return;

      // Disk/SQLite/Vault session file writes are complete — lift isApplyingVaultRestore BEFORE
      // launching live Baileys sockets so transient early disconnects never drop their reconnect handler!
      this.isApplyingVaultRestore = false;

      // 3. Auto-connect Primary Session
      if (this.hasRegisteredSession()) {
        this.markSessionRestoredForBootGrace(this.phoneNumber || 'primary');
        this.welcomeMessageSent = true; // Do not spam welcome message on routine update/redeploy!
        this.addLog('Existing authenticated primary session found. Reconnecting silently...', 'info');
        this.initWhatsApp().catch((err) => {
          this.addLog(`Auto-reconnect error: ${err.message}`, 'error');
        });
      } else {
        this.addLog('Bot ready for pairing. Connect your number via Vercel pairing portal.', 'info');
      }

      // 4. Auto-prune any stale disconnected account rows from previous runs
      const prunedOnBoot = botDb.removeDisconnectedAccounts();
      if (prunedOnBoot > 0) {
        this.addLog(`🧹 Auto-cleared ${prunedOnBoot} previously disconnected account record(s) on boot.`, 'info');
      }

      // 4a. Discover & Auto-Reconnect ALL Secondary Paired User Sessions (from disk & SQLite)
      const primaryPhoneClean = (this.phoneNumber || '').replace(/\D/g, '');
      const secondaryMap = new Map<string, string>(); // phone -> dir

      // From persistent data/sessions/<phone> folders
      if (fs.existsSync(this.secondarySessionsRoot)) {
        for (const entry of fs.readdirSync(this.secondarySessionsRoot, { withFileTypes: true })) {
          if (!entry.isDirectory()) continue;
          const cleanPhone = entry.name.replace(/\D/g, '');
          if (!cleanPhone || cleanPhone === primaryPhoneClean) continue;
          const dir = path.join(this.secondarySessionsRoot, entry.name);
          const credsFile = path.join(dir, 'creds.json');
          let isValidPaired = false;
          if (fs.existsSync(credsFile)) {
            try {
              const creds = JSON.parse(fs.readFileSync(credsFile, 'utf-8'));
              if (this.isCredsPaired(creds)) {
                secondaryMap.set(cleanPhone, dir);
                isValidPaired = true;
              }
            } catch {}
          }
          if (!isValidPaired) {
            // Before purging disk + SQLite, check if SQLite holds a valid paired backup
            // so a partial/corrupt creds.json write during an abrupt update recovers instead of deleting DB!
            let recoveredFromDb = false;
            try {
              const authFiles = botDb.getSessionAuthFiles(cleanPhone);
              const credsAf = authFiles.find((af) => af.file_name === 'creds.json');
              if (credsAf && this.isCredsPaired(JSON.parse(credsAf.file_content))) {
                fs.mkdirSync(dir, { recursive: true });
                for (const af of authFiles) {
                  fs.writeFileSync(path.join(dir, af.file_name), af.file_content, 'utf-8');
                }
                secondaryMap.set(cleanPhone, dir);
                recoveredFromDb = true;
              } else {
                const dbBackup = botDb.getSessionBackup(cleanPhone);
                if (dbBackup && dbBackup.is_active !== 0 && dbBackup.creds_json) {
                  const parsedBackup = JSON.parse(dbBackup.creds_json);
                  if (this.isCredsPaired(parsedBackup)) {
                    fs.mkdirSync(dir, { recursive: true });
                    if (authFiles.length > 0) {
                      for (const af of authFiles) {
                        fs.writeFileSync(path.join(dir, af.file_name), af.file_content, 'utf-8');
                      }
                    }
                    fs.writeFileSync(credsFile, dbBackup.creds_json, 'utf-8');
                    secondaryMap.set(cleanPhone, dir);
                    recoveredFromDb = true;
                  }
                }
              }
            } catch {}

            if (!recoveredFromDb) {
              // Last-chance check: if Cloud Vault has a valid paired copy for this phone, restore it instead of wiping!
              try {
                const cloudKnown = sessionCloudSync.getLastKnownSessions()[cleanPhone];
                if (cloudKnown?.files?.['creds.json']) {
                  const parsedCloud = JSON.parse(cloudKnown.files['creds.json']);
                  if (this.isCredsPaired(parsedCloud)) {
                    fs.mkdirSync(dir, { recursive: true });
                    for (const [fname, content] of Object.entries(cloudKnown.files)) {
                      if (fname.endsWith('.json') && typeof content === 'string') {
                        fs.writeFileSync(path.join(dir, fname), content, 'utf-8');
                        botDb.saveSessionAuthFile(cleanPhone, fname, content);
                      }
                    }
                    botDb.saveSessionBackup({
                      sessionId: cleanPhone,
                      phoneNumber: cleanPhone,
                      userJid: cloudKnown.userJid || `${cleanPhone}@s.whatsapp.net`,
                      credsJson: cloudKnown.files['creds.json'],
                      sessionString: 'ALIXMD~' + Buffer.from(cloudKnown.files['creds.json']).toString('base64'),
                      connectedAt: cloudKnown.updatedAt || Date.now(),
                    });
                    secondaryMap.set(cleanPhone, dir);
                    recoveredFromDb = true;
                  }
                }
              } catch {}
            }

            if (!recoveredFromDb) {
              // Remove invalid/empty local folder only; preserve SQLite session_backups so transient disk issues never delete saved accounts
              try {
                fs.rmSync(dir, { recursive: true, force: true });
              } catch {}
            }
          }
        }
      }

      // 4b. From SQLite session_backups & session_auth_files (for any secondary user not yet on disk)
      try {
        const allBackups = botDb.getAllSessionBackups();
        for (const backup of allBackups) {
          if (backup.is_active === 0 || !backup.creds_json) continue;
          const cleanPhone = String(backup.phone_number || backup.session_id || '').replace(/\D/g, '');
          if (!cleanPhone || cleanPhone === primaryPhoneClean || secondaryMap.has(cleanPhone)) continue;
          try {
            const creds = JSON.parse(backup.creds_json);
            if (!this.isCredsPaired(creds)) continue;
            const secDir = path.join(this.secondarySessionsRoot, cleanPhone);
            fs.mkdirSync(secDir, { recursive: true });
            const authFiles = botDb.getSessionAuthFiles(backup.session_id);
            if (authFiles.length > 0) {
              for (const af of authFiles) {
                fs.writeFileSync(path.join(secDir, af.file_name), af.file_content, 'utf-8');
              }
            } else {
              fs.writeFileSync(path.join(secDir, 'creds.json'), backup.creds_json, 'utf-8');
            }
            secondaryMap.set(cleanPhone, secDir);
          } catch {}
        }
      } catch {}

      if (secondaryMap.size > 0) {
        const secondaryQueue = Array.from(secondaryMap.entries());
        this.addLog(
          `🔄 Auto-reconnecting all ${secondaryQueue.length} paired secondary WhatsApp user(s) via bounded worker pool...`,
          'info'
        );
        const hw = clusterBalancer.getHardwareProfile();
        const maxConcurrency = hw.isLowRam512MbTier ? 3 : 6;
        const staggerMs = hw.isLowRam512MbTier ? 80 : 40;
        let nextIndex = 0;

        // Pre-warm shared WA Web version once before spawning workers so all sockets connect faster
        void this.getLatestWaVersion().catch(() => {});

        for (const [secPhone] of secondaryQueue) {
          this.markSessionRestoredForBootGrace(secPhone);
        }

        const runWorker = async (workerIdx: number): Promise<void> => {
          if (workerIdx > 0) {
            await new Promise((r) => setTimeout(r, workerIdx * staggerMs));
          }
          while (!this.isShuttingDown && nextIndex < secondaryQueue.length) {
            const currentIdx = nextIndex++;
            const [secPhone, secDir] = secondaryQueue[currentIdx];

            if (hw.isLowRam512MbTier) {
              const mem = process.memoryUsage();
              const lvl = evaluateMemoryPressureLevel({
                rssBytes: mem.rss,
                heapUsedBytes: mem.heapUsed,
                elevatedRssMb: hw.elevatedRssMb,
                criticalRssMb: hw.criticalRssMb,
                elevatedHeapMb: hw.elevatedHeapMb,
                criticalHeapMb: hw.criticalHeapMb,
              });
              if (lvl === 'critical') {
                this.checkAndRelieveMemoryPressure();
                await new Promise((r) => setTimeout(r, 1500));
              }
            }

            try {
              await this.finalizeSecondarySessionAfterPairing(secDir, secPhone, 'Pairing Code', {
                isRestore: true,
              });
            } catch {
              // Isolated: single session restore failure never blocks other sessions
            }
            if (!this.isShuttingDown && nextIndex < secondaryQueue.length) {
              await new Promise((r) => setTimeout(r, staggerMs));
            }
          }
        };

        const workerCount = Math.min(maxConcurrency, secondaryQueue.length);
        for (let w = 0; w < workerCount; w++) {
          void runWorker(w);
        }
      }

      // Mark session bootstrap ready immediately so Admin Panel & /api/admin/sessions don't wait for heavy tenant blobs
      this.markSessionsBootstrapReady();

      // Finish background Bot Creator accounts & worker vault hydration before settling anti-wipe bootstrap flag
      const [accountsSettled] = await Promise.allSettled([pendingBotAccountsTask, pendingWorkerHydrationTask]);
      if (accountsSettled.status === 'fulfilled' && accountsSettled.value) {
        sbAccountsStartupSummary = accountsSettled.value;
      }
    } catch (err: any) {
      this.addLog(`Startup session bootstrap notice: ${err?.message || err}`, 'warn');
    } finally {
      this.markFastStateBootstrapReady();
      this.markSessionsBootstrapReady();
      this.isApplyingVaultRestore = false;
      this.cloudVaultBootstrapSettled = true;
      if (!this.isShuttingDown && isSupabaseVaultConfigured() && supabaseVault.didLastPullFail()) {
        const sbErr = supabaseVault.getStatus().lastError;
        if (sbErr) {
          this.addLog(`⚠️ Supabase startup connect error: ${sbErr}`, 'warn');
        }
        this.scheduleCloudVaultStartupRecovery();
      } else if (!this.isShuttingDown) {
        if (isSupabaseVaultConfigured()) {
          const sbStatus = supabaseVault.getStatus();
          this.addLog(
            `✅ Supabase auto-connected on startup (${sbStatus.hostLabel || 'cloud'}, mode=${sbStatus.mode}).`,
            'success'
          );
          void supabaseVault.refreshIncrementalSessionCount(process.env).catch(() => {});
        }
        const localTenantsCount = tenantPlatform.getTenantUserCount();
        const cmdSnapSeed = botDb.getCommandPersistenceSnapshot();
        const hasAnySeedData =
          this.hasRegisteredSession() ||
          this.secondarySessions.size > 0 ||
          botDb.hasWorkerVaultBackups() ||
          Boolean(botDb.getSettings().cluster_worker_urls?.trim()) ||
          cmdSnapSeed.customCommands.length > 0 ||
          cmdSnapSeed.deletedBuiltInCommands.length > 0 ||
          cmdSnapSeed.deletedCustomCommands.length > 0 ||
          cmdSnapSeed.deletedCategories.length > 0 ||
          cmdSnapSeed.customCategories.length > 0 ||
          localTenantsCount > 0 ||
          Object.keys(botDb.exportUserAndGroupSettingsSnapshot()).length > 0 ||
          Object.keys(botDb.getSettingTimestamps()).length > 0;

        // One-time migration / seed of local sessions & state into Supabase Permanent Store
        if (shouldMigrateToSupabaseIncremental && hasAnySeedData) {
          const migrateTimer = setTimeout(() => {
            if (!this.isShuttingDown) {
              void this.migrateLocalSessionsAndStateToSupabaseAsync().catch(() => {});
            }
          }, 3000);
          if (migrateTimer.unref) migrateTimer.unref();
        }

        if (isSupabaseVaultConfigured() && !sessionCloudSync.isWorkerNode()) {
          const localWorkersCount = parseClusterWorkerUrls(botDb.getSettings().cluster_worker_urls).length;
          const needsSbAccountsSeed =
            localTenantsCount > 0 &&
            (!sbAccountsStartupSummary?.ok || sbAccountsStartupSummary.userCount < localTenantsCount);
          const needsSbServersSeed =
            localWorkersCount > 0 &&
            (!sbServersStartupRes?.ok ||
              !sbServersStartupRes.state ||
              sbServersStartupRes.state.workerUrls.length < localWorkersCount);
          if (needsSbAccountsSeed || needsSbServersSeed) {
            this.scheduleSupabaseSync(1800, {
              syncAccounts: needsSbAccountsSeed,
              syncServers: needsSbServersSeed,
            });
          }
        }
      }
      botDb.shrinkMemory(false);
      if (typeof (globalThis as any).gc === 'function') {
        try {
          (globalThis as any).gc();
        } catch {}
      }
      this.checkAndRelieveMemoryPressure();
      const bootMem = process.memoryUsage();
      const topSettingsSummary = botDb
        .getLargestSettingsSummary(3)
        .filter((s) => s.bytes >= 4096)
        .map((s) => `${s.key}:${Math.round(s.bytes / 1024)}KB`)
        .join(', ');
      this.addLog(
        `📊 Boot restore settled (RSS: ${Math.round(bootMem.rss / 1024 / 1024)}MB, Heap: ${Math.round(bootMem.heapUsed / 1024 / 1024)}MB/${Math.round(bootMem.heapTotal / 1024 / 1024)}MB, Ext: ${Math.round(bootMem.external / 1024 / 1024)}MB${topSettingsSummary ? `, TopDB: ${topSettingsSummary}` : ''}).`,
        'info'
      );
    }
  }

  /**
   * Background self-healing recovery loop when Heroku cold-boot experienced a transient
   * GitHub Repo/Supabase network outage. Keeps write-protection active while retrying until
   * Bot Creators, Heroku worker servers, settings, commands, and paired sessions are restored.
   */
  private scheduleCloudVaultStartupRecovery(): void {
    if (this.isShuttingDown || (!sessionCloudSync.isConfigured() && !isSupabaseVaultConfigured())) return;
    if (this.cloudVaultRecoveryTimer) return;
    if (this.cloudVaultRecoveryAttempts >= 8) {
      this.addLog(
        '⚠️ Cloud Vault recovery paused after 8 attempts (write-protection remains active to prevent data overwrite).',
        'warn'
      );
      return;
    }

    const backoffDelays = [10_000, 20_000, 30_000, 60_000, 60_000, 60_000, 60_000, 60_000];
    const delayMs = backoffDelays[Math.min(this.cloudVaultRecoveryAttempts, backoffDelays.length - 1)];
    this.cloudVaultRecoveryAttempts++;

    this.addLog(
      `🔄 Supabase startup pull had an error — scheduling automatic recovery #${this.cloudVaultRecoveryAttempts} in ${Math.round(delayMs / 1000)}s...`,
      'warn'
    );

    this.cloudVaultRecoveryTimer = setTimeout(async () => {
      this.cloudVaultRecoveryTimer = null;
      if (this.isShuttingDown || !isSupabaseVaultConfigured()) return;

      try {
        const nodeScope = this.getSupabaseNodeScope();
        const isWorker = sessionCloudSync.isWorkerNode();
        let sbBotState: Awaited<ReturnType<typeof supabaseVault.pullAllBotStateRows>> | null = null;
        let sbSrv: Awaited<ReturnType<typeof supabaseVault.pullClusterServers>> | null = null;

        // Probe lightweight metadata FIRST so a waking/overloaded Supabase Postgres isn't flooded with heavy session/account pulls
        if (!isWorker) {
          [sbBotState, sbSrv] = await Promise.all([
            supabaseVault.pullAllBotStateRows().catch(() => null),
            supabaseVault.pullClusterServers().catch(() => null),
          ]);
          if (!sbBotState?.ok && !sbSrv?.ok) {
            this.scheduleCloudVaultStartupRecovery();
            return;
          }
        }

        const sbSessions = await supabaseVault.pullNodeSessions(nodeScope).catch(() => null);
        const sbAcc = !isWorker ? await supabaseVault.pullBotAccounts().catch(() => null) : null;

        if (supabaseVault.didLastPullFail()) {
          this.scheduleCloudVaultStartupRecovery();
          return;
        }

        // Supabase recovered! Apply settings, Bot Creators, worker pool, commands, auto-joins, and sessions non-destructively
        this.isApplyingVaultRestore = true;
        let restoredSettingsTotal = 0;
        const selfUrl = keepAliveService.getStatus().renderUrl;
        try {
          if (sbBotState?.ok) {
            this.supabaseStatePullVerified = true;
          }
          if (sbSrv?.ok) {
            this.supabaseServersPullVerified = true;
            this.supabaseServersExplicitEmpty = Boolean(sbSrv.state?.explicitEmpty);
          }
          if (sbBotState?.botSettings?.botSettings && typeof sbBotState.botSettings.botSettings === 'object') {
            restoredSettingsTotal += botDb.restoreSettingsSnapshot(sbBotState.botSettings.botSettings, {
              settingTimestamps: sbBotState.botSettings.settingTimestamps,
              allowUntimestampedOverwrite: false,
            });
          }
          if (sbAcc?.snapshotJson) {
            const localTenants = botDb.getSetting(MULTI_TENANT_SNAPSHOT_SETTING_KEY);
            const mergedJson = mergeTenantPlatformSnapshotJson(localTenants, sbAcc.snapshotJson, {
              allowDeletion: false,
            });
            botDb.updateSetting(MULTI_TENANT_SNAPSHOT_SETTING_KEY, mergedJson, { timestamp: Date.now() });
            restoredSettingsTotal += tenantPlatform.restorePlatformSnapshotJson(mergedJson);
          }
          if (sbSrv?.state && !sessionCloudSync.isWorkerNode()) {
            const curSettings = botDb.getSettings();
            const mergedSrv = mergeClusterServerStates(
              {
                workerUrls: parseClusterWorkerUrls(curSettings.cluster_worker_urls, selfUrl || undefined),
                strategy:
                  curSettings.cluster_load_balancer_strategy === 'fill_local_first'
                    ? 'fill_local_first'
                    : 'least_loaded',
                primaryUrl: selfUrl || curSettings.render_url || '',
                updatedAt: botDb.getSettingTimestamps().cluster_worker_urls || 0,
              },
              sbSrv.state,
              { allowEmptyOverwrite: Boolean(sbSrv.state.explicitEmpty) }
            );
            if (mergedSrv.workerUrls.length > 0) {
              botDb.updateSetting('cluster_worker_urls', mergedSrv.workerUrls.join('\n'), {
                timestamp: mergedSrv.updatedAt || Date.now(),
              });
              botDb.updateSetting('cluster_load_balancer_strategy', mergedSrv.strategy, {
                timestamp: mergedSrv.updatedAt || Date.now(),
              });
              restoredSettingsTotal++;
            }
          }
          if (restoredSettingsTotal > 0) {
            invalidateMenuImageCache();
            reloadRuntimeDatabaseFromBridge();
            try {
              keepAliveService.reloadFromDb();
            } catch {}
          }
          if (sbBotState?.autoJoins?.autoJoins?.length) {
            try {
              botDb.restoreAutoJoinPersistenceSnapshot(sbBotState.autoJoins.autoJoins);
            } catch {}
          }
          if (sbBotState?.commands) {
            try {
              botDb.restoreCommandPersistenceSnapshot({
                customCommands: sbBotState.commands.customCommands,
                deletedBuiltInCommands: sbBotState.commands.deletedBuiltInCommands,
                deletedCustomCommands: sbBotState.commands.deletedCustomCommands,
                deletedCategories: sbBotState.commands.deletedCategories,
                customCategories: sbBotState.commands.customCategories,
              });
            } catch {}
          }
        } finally {
          this.isApplyingVaultRestore = false;
        }

        const sessionsToRestore = sbSessions?.ok && Object.keys(sbSessions.sessions || {}).length > 0
          ? sbSessions.sessions
          : null;

        void supabaseVault.refreshIncrementalSessionCount(process.env).catch(() => {});
        if (sessionsToRestore) {
          const restoredCount = await this.importClusterVaultSessions(sessionsToRestore, true);
          this.addLog(
            `✅ Supabase auto-recovery succeeded! Restored ${restoredSettingsTotal} setting(s) & ${restoredCount} WhatsApp session(s).`,
            'success'
          );
        } else if (restoredSettingsTotal > 0) {
          this.addLog(
            `✅ Supabase auto-recovery succeeded! Restored ${restoredSettingsTotal} bot/cluster setting(s).`,
            'success'
          );
        } else {
          this.addLog('✅ Supabase auto-recovery succeeded! Connection is live.', 'success');
        }
      } catch {
        this.scheduleCloudVaultStartupRecovery();
      }
    }, delayMs);
    if (this.cloudVaultRecoveryTimer.unref) this.cloudVaultRecoveryTimer.unref();
  }

  private invalidateLiveSessionIdentitiesCache(): void {
    this.liveSessionIdentitiesCache = null;
  }

  private setSecondarySessionEntry(
    phone: string,
    entry: { sock: WASocket; dir: string; liveAuthDir?: string }
  ): void {
    this.secondarySessions.set(phone, entry);
    this.liveSessionIdentitiesCache = null;
  }

  private deleteSecondarySessionEntry(phone: string): boolean {
    const deleted = this.secondarySessions.delete(phone);
    if (deleted) {
      this.liveSessionIdentitiesCache = null;
    }
    return deleted;
  }

  private clearSecondarySessionsMap(): void {
    this.secondarySessions.clear();
    this.liveSessionIdentitiesCache = null;
  }

  private setConnectionState(next: 'idle' | 'connecting' | 'open' | 'close' | 'pairing'): void {
    this.connectionState = next;
    this.invalidateLiveSessionIdentitiesCache();
    if (next === 'connecting') {
      if (this.connectingStartedAt === null) {
        this.connectingStartedAt = Date.now();
      }
    } else if (next === 'open' || next === 'idle') {
      this.connectingStartedAt = null;
    }
  }

  private schedulePrimaryReconnect(delayMs: number, reasonLog: string, beforeInit?: () => Promise<void>): void {
    if (this.isShuttingDown || this.isResetting) return;
    if (this.reconnectTimeout) {
      clearTimeout(this.reconnectTimeout);
      this.reconnectTimeout = null;
    }
    this.addLog(reasonLog, 'info');
    this.setConnectionState('connecting');
    this.connectingStartedAt = Date.now();
    this.reconnectTimeout = setTimeout(async () => {
      this.reconnectTimeout = null;
      if (this.isShuttingDown || this.isResetting) return;
      if (beforeInit) {
        try {
          await beforeInit();
        } catch {}
      }
      this.initWhatsApp().catch((err) => {
        this.addLog(`Reconnection attempt #${this.reconnectAttempts} failed: ${err?.message || err}`, 'error');
        this.setConnectionState('close');
        if (!this.isShuttingDown && !this.isResetting && this.hasRegisteredSession()) {
          this.reconnectAttempts++;
          const retryDelay = computeReconnectDelayMs({
            attempts: this.reconnectAttempts,
            jitterMs: Math.floor(Math.random() * 1500),
          });
          this.schedulePrimaryReconnect(
            retryDelay,
            `Retrying WhatsApp reconnect in ${(retryDelay / 1000).toFixed(1)}s (attempt #${this.reconnectAttempts})...`
          );
        }
      });
    }, delayMs);
    if (this.reconnectTimeout.unref) {
      this.reconnectTimeout.unref();
    }
  }

  /**
   * Completely auto-clears a disconnected primary WhatsApp session from memory,
   * disk, SQLite, connected_accounts, and schedules Cloud Vault purge so the
   * slot is freed immediately and never resurrects.
   */
  private purgePrimarySession(reason: string): void {
    const clearedPhone = this.phoneNumber;
    this.clearSessionBootRecoveryTracking(clearedPhone || 'primary');
    this.activeCredsFlushers.delete('primary');
    if (this.reconnectTimeout) {
      clearTimeout(this.reconnectTimeout);
      this.reconnectTimeout = null;
    }
    this.reconnectAttempts = 0;
    this.primaryPreOpenLoginAttempts = 0;
    this.primaryWatchdogProbeFailures = 0;
    this.setConnectionState('idle');
    this.pairingCode = null;
    this.userJid = null;
    this.phoneNumber = null;
    this.connectedAt = null;
    this.welcomeMessageSent = false;
    this.cleanSessionFolder();

    try {
      const b1 = path.join(this.dataRoot, 'session_backup.json');
      if (fs.existsSync(b1)) fs.unlinkSync(b1);
      const b2 = path.join(this.dataRoot, 'session_full_backup.json');
      if (fs.existsSync(b2)) fs.unlinkSync(b2);
    } catch {}

    try {
      if (clearedPhone) {
        botDb.deleteSessionBackup(clearedPhone);
        botDb.deleteSessionAuthFiles(clearedPhone);
        botDb.removeConnectedAccount(clearedPhone);
      }
      botDb.deleteSessionBackup('primary');
      botDb.deleteSessionAuthFiles('primary');
      botDb.removeDisconnectedAccounts();
    } catch {}

    botDb.logAudit(
      'SESSION_AUTO_CLEAR',
      `Primary WhatsApp session ${clearedPhone ? `+${clearedPhone}` : ''} auto-cleared (${reason})`
    );
    if (clearedPhone) {
      sessionCloudSync.removeKnownSession(clearedPhone);
      if (isSupabaseVaultConfigured()) {
        void supabaseVault.deleteSessionRow(this.getSupabaseNodeScope(), clearedPhone).catch(() => {});
      }
    }
    this.addLog(
      `🧹 Primary number${clearedPhone ? ` (+${clearedPhone})` : ''} disconnected (${reason}) — auto-cleared cleanly & slot freed!`,
      'warn'
    );
    this.scheduleSupabaseBotStateSync(1000);
    this.scheduleWorkerVaultPushToPrimary(1500);
  }

  /**
   * Completely auto-clears a disconnected secondary WhatsApp number from RAM maps,
   * timers, disk folders, SQLite backups/auth/connected_accounts, and Supabase
   * so its slot is freed instantaneously.
   */
  private purgeSecondarySession(
    rawPhone: string,
    activeDir?: string,
    reason = 'disconnected'
  ): void {
    const cleanPhone = String(rawPhone || '').replace(/\D/g, '');
    if (!cleanPhone) return;
    this.clearSessionBootRecoveryTracking(cleanPhone);
    this.activeCredsFlushers.delete(cleanPhone);

    const existing = this.secondarySessions.get(cleanPhone);
    if (existing?.sock) {
      try {
        existing.sock.ev.removeAllListeners('connection.update');
        existing.sock.ev.removeAllListeners('creds.update');
        existing.sock.ev.removeAllListeners('messages.upsert');
        existing.sock.end(undefined);
      } catch {}
    }
    this.deleteSecondarySessionEntry(cleanPhone);

    const pendingTimer = this.secondaryReconnectTimers.get(cleanPhone);
    if (pendingTimer) {
      clearTimeout(pendingTimer);
      this.secondaryReconnectTimers.delete(cleanPhone);
    }
    this.secondaryReconnectAttempts.delete(cleanPhone);
    this.secondaryWatchdogProbeFailures.delete(cleanPhone);
    this.secondaryConnectingSince.delete(cleanPhone);
    this.cleanupEphemeralPairForPhone(cleanPhone, true);
    this.sessionDbSyncThrottle.clear(cleanPhone);

    const dirsToDelete = new Set<string>();
    if (activeDir) dirsToDelete.add(activeDir);
    if (existing?.dir) dirsToDelete.add(existing.dir);
    dirsToDelete.add(path.join(this.secondarySessionsRoot, cleanPhone));

    for (const dir of dirsToDelete) {
      try {
        if (dir && fs.existsSync(dir)) {
          fs.rmSync(dir, { recursive: true, force: true });
        }
      } catch {}
    }

    try {
      botDb.deleteSessionBackup(cleanPhone);
      botDb.deleteSessionAuthFiles(cleanPhone);
      botDb.removeConnectedAccount(cleanPhone);
      botDb.removeDisconnectedAccounts();
    } catch {}

    sessionCloudSync.removeKnownSession(cleanPhone);
    if (isSupabaseVaultConfigured()) {
      void supabaseVault.deleteSessionRow(this.getSupabaseNodeScope(), cleanPhone).catch(() => {});
    }
    botDb.logAudit('SESSION_AUTO_CLEAR', `Secondary number +${cleanPhone} auto-cleared (${reason})`);
    this.addLog(
      `🧹 Disconnected number (+${cleanPhone}) auto-cleared (${reason}) — session purged cleanly!`,
      'warn'
    );
    this.scheduleSupabaseBotStateSync(1000);
    this.scheduleWorkerVaultPushToPrimary(1500);
  }

  private handlePrimaryDisconnect(
    statusCode: number | undefined,
    flushCreds?: () => Promise<void>,
    inMemoryCreds?: any
  ): void {
    this.setConnectionState('close');
    this.connectedAt = null;
    this.primaryWatchdogProbeFailures = 0;

    this.addLog(`Connection closed (code: ${statusCode || 'unknown'})`, 'warn');

    if (statusCode === 405) {
      // HTTP 405 means WhatsApp rotated its minimum required WA Web revision — flush cached version immediately
      this.cachedWaVersion = null;
      this.addLog('WhatsApp rejected protocol revision (405). Refreshing live WA Web version for next reconnect...', 'warn');
    }

    const hasInMemoryPairedCreds = Boolean(inMemoryCreds && this.isCredsPaired(inMemoryCreds));
    const hasPairedSession = hasInMemoryPairedCreds || this.hasRegisteredSession();

    if (statusCode === 401 && !this.isShuttingDown && !this.isResetting) {
      const primaryKey = (this.phoneNumber || '').replace(/\D/g, '') || 'primary';
      const isRestored =
        this.bootRestoredPhones.has(primaryKey) ||
        this.bootRestoredPhones.has('primary') ||
        this.welcomeMessageSent;
      const restoredAt =
        this.bootRestoredAtByPhone.get(primaryKey) ??
        this.bootRestoredAtByPhone.get('primary') ??
        this.processStartTime;
      const boot401Attempts =
        this.boot401AttemptsByPhone.get(primaryKey) ??
        this.boot401AttemptsByPhone.get('primary') ??
        0;
      const recovery = evaluateBootRestore401Recovery({
        statusCode,
        isRestoredSession: isRestored,
        hasReachedOpenSinceBoot:
          this.establishedOpenSinceBootPhones.has(primaryKey) ||
          this.establishedOpenSinceBootPhones.has('primary'),
        msSinceBootOrRestore: Date.now() - restoredAt,
        consecutiveBoot401Attempts: boot401Attempts,
      });
      if (recovery.shouldDeferPurge) {
        this.boot401AttemptsByPhone.set(primaryKey, boot401Attempts + 1);
        this.cachedWaVersion = null;
        this.schedulePrimaryReconnect(
          recovery.retryDelayMs,
          `🛡️ Primary session (${primaryKey !== 'primary' ? `+${primaryKey}` : 'restored'}) hit 401 during deploy/boot recovery — re-checking Cloud Vault & retrying in ${(recovery.retryDelayMs / 1000).toFixed(1)}s (attempt ${boot401Attempts + 1}/2)...`,
          async () => {
            if (recovery.shouldPullVaultBeforeRetry) {
              await this.tryRefreshSessionCredsFromCloudBeforeRetry(
                this.phoneNumber || '',
                this.sessionDir,
                true
              );
            }
          }
        );
        return;
      }
    }

    // Fresh primary pairing pre-open recovery: never abandon on async creds flush lag or
    // Android/SMBAndroid post-pair stream errors/stalls before initial open completes.
    if (
      !this.welcomeMessageSent &&
      !this.isShuttingDown &&
      !this.isResetting &&
      !this.isApplyingVaultRestore &&
      hasPairedSession
    ) {
      const currentMode = readCompanionMode(this.sessionDir);
      const syncCounter = Number(inMemoryCreds?.accountSyncCounter || 0);
      const preOpenDecision = evaluatePreOpenLoginRecovery({
        companionMode: currentMode,
        statusCode,
        preOpenAttempts: this.primaryPreOpenLoginAttempts,
        hasEverOpened: false,
        accountSyncCounter: syncCounter,
        credsPlatform: (inMemoryCreds as any)?.platform,
      });
      if (preOpenDecision.action === 'purge') {
        this.purgePrimarySession('logged_out');
        return;
      }
      if (preOpenDecision.action === 'retry') {
        this.primaryPreOpenLoginAttempts++;
        if (preOpenDecision.nextCompanionMode !== currentMode) {
          writeCompanionMode(this.sessionDir, preOpenDecision.nextCompanionMode);
        }
        if (preOpenDecision.switchedToChrome) {
          this.addLog(
            `Primary login stalled/errored (${statusCode || 'network'}) after retry on ${describeCompanionMode(currentMode)} — falling back to Chrome Web companion for clean login completion...`,
            'warn'
          );
        } else if (preOpenDecision.nextCompanionMode !== currentMode) {
          this.addLog(
            `Aligned primary companion identity to ${describeCompanionMode(preOpenDecision.nextCompanionMode)} to match WhatsApp phone platform.`,
            'info'
          );
        }
        this.schedulePrimaryReconnect(
          preOpenDecision.retryDelayMs,
          statusCode === DisconnectReason.restartRequired || statusCode === 515 || statusCode === 516
            ? `Pairing accepted by WhatsApp (${statusCode})! Flushing credentials & finalizing connection...`
            : `Completing primary WhatsApp login handshake (attempt #${this.primaryPreOpenLoginAttempts}, code: ${statusCode || 'network'})...`,
          async () => {
            if (flushCreds) {
              try {
                await flushCreds();
              } catch {}
            }
            if (!preOpenDecision.switchedToChrome) {
              try {
                const credsPath = path.join(this.sessionDir, 'creds.json');
                if (fs.existsSync(credsPath)) {
                  const parsedCreds = JSON.parse(fs.readFileSync(credsPath, 'utf-8'));
                  const cur = readCompanionMode(this.sessionDir);
                  const aligned = reconcileCompanionModeWithCredsPlatform(cur, parsedCreds?.platform);
                  if (aligned !== cur) {
                    writeCompanionMode(this.sessionDir, aligned);
                  }
                }
              } catch {}
            }
          }
        );
        return;
      }
    }

    const immediateDecision = evaluateDisconnectAutoClear({
      statusCode,
      consecutiveFailures: this.reconnectAttempts,
      isShuttingDown: this.isShuttingDown || this.isApplyingVaultRestore,
    });

    if (immediateDecision.shouldAutoClear) {
      this.purgePrimarySession(immediateDecision.reason);
      return;
    }

    if (!hasPairedSession && !this.welcomeMessageSent && !this.isShuttingDown && !this.isResetting) {
      const pPhone = String(this.phoneNumber || '').replace(/\D/g, '');
      const existingDiag = pPhone ? this.getPairingDiagnostic(pPhone) : null;
      const hasEarlyErr = Boolean(
        existingDiag &&
          (existingDiag.stage === 'companion_finish_error' ||
            existingDiag.stage === 'stream_error' ||
            existingDiag.stage === 'failure')
      );
      const closeDecision = shouldRecordPairingFailureOnClose({
        statusCode,
        primaryHelloSeen: this.primaryPairHelloSeen,
        pairAccepted: this.welcomeMessageSent,
        hasEarlyError: hasEarlyErr,
      });
      if (closeDecision.recordFailure && pPhone) {
        const curMode = readCompanionMode(this.sessionDir);
        this.recordAndroidPairFailure(pPhone, curMode);
        if (closeDecision.recordDiagnostic) {
          const msg =
            closeDecision.reason === 'post_hello_close'
              ? 'WhatsApp closed the link after you entered the code. Tap Generate Code again — compatibility mode will be used automatically.'
              : `WhatsApp rejected pairing (code ${statusCode || 'closed'}). Tap Generate Code again — compatibility mode will be used automatically.`;
          this.recordPairingDiagnostic(pPhone, 'failure', curMode, statusCode ?? 'closed', msg);
        }
        this.pairingCode = null;
        this.setConnectionState('idle');
      }
    }

    if (
      statusCode === DisconnectReason.restartRequired ||
      statusCode === 515 ||
      (statusCode === 516 && hasPairedSession)
    ) {
      this.schedulePrimaryReconnect(
        150,
        `Pairing accepted by WhatsApp (${statusCode})! Flushing credentials & finalizing connection...`,
        async () => {
          if (flushCreds) {
            try {
              await flushCreds();
            } catch {}
          }
          try {
            const credsPath = path.join(this.sessionDir, 'creds.json');
            if (fs.existsSync(credsPath)) {
              const parsedCreds = JSON.parse(fs.readFileSync(credsPath, 'utf-8'));
              const currentMode = readCompanionMode(this.sessionDir);
              const nextMode = reconcileCompanionModeWithCredsPlatform(currentMode, parsedCreds?.platform);
              if (nextMode !== currentMode) {
                writeCompanionMode(this.sessionDir, nextMode);
              }
            }
          } catch {}
        }
      );
    } else if (this.isShuttingDown || this.isApplyingVaultRestore) {
      return;
    } else if (!this.isResetting && hasPairedSession) {
      this.reconnectAttempts++;
      const retryDecision = evaluateDisconnectAutoClear({
        statusCode,
        consecutiveFailures: this.reconnectAttempts,
        isShuttingDown: this.isShuttingDown || this.isApplyingVaultRestore,
      });
      if (retryDecision.shouldAutoClear) {
        this.purgePrimarySession(retryDecision.reason);
        return;
      }

      const isDeployConflict =
        statusCode === DisconnectReason.connectionReplaced || statusCode === 440;
      const backoffDelay = computeReconnectDelayMs({
        statusCode,
        attempts: this.reconnectAttempts,
        jitterMs: Math.floor(Math.random() * 1500),
      });
      this.schedulePrimaryReconnect(
        backoffDelay,
        isDeployConflict
          ? `Deploy overlap (440) detected — waiting ${(backoffDelay / 1000).toFixed(1)}s for clean handoff before reconnecting...`
          : `Auto-reconnecting to WhatsApp in ${(backoffDelay / 1000).toFixed(1)}s (recovery attempt #${this.reconnectAttempts})...`,
        flushCreds
      );
    } else {
      this.setConnectionState('idle');
      this.pairingCode = null;
    }
  }

  /**
   * Continuous 24/7 watchdog: verifies socket liveness, rescues sockets stuck in `connecting`,
   * recovers from silent drops / zombie channels, and keeps both primary & secondary sessions online.
   */
  private startWatchdog(): void {
    if (this.watchdogInterval) {
      clearInterval(this.watchdogInterval);
    }

    this.watchdogInterval = setInterval(() => {
      if (this.isShuttingDown) return;
      try {
        const now = Date.now();
        const ws = (this.sock as any)?.ws;
        const wsState = ws?.readyState;
        const wsClosed = !this.sock || wsState === 2 || wsState === 3 || ws?.isOpen === false;

        const action = evaluatePrimaryWatchdogAction({
          isShuttingDown: this.isShuttingDown,
          isPairingInProgress: this.isPairingInProgress,
          isResetting: this.isResetting,
          hasRegisteredSession: this.hasRegisteredSession(),
          connectionState: this.connectionState,
          isInitializing: this.isInitializing,
          initStartedAt: this.initStartedAt,
          connectingStartedAt: this.connectingStartedAt,
          hasPendingReconnectTimer: Boolean(this.reconnectTimeout),
          hasSocket: Boolean(this.sock),
          wsClosed,
          now,
        });

        if (action === 'recover_idle_disconnected') {
          this.addLog('Watchdog detected idle disconnected state. Auto-recovering session...', 'info');
          this.initWhatsApp().catch((err) => {
            this.addLog(`Watchdog recovery notice: ${err.message}`, 'warn');
            this.setConnectionState('close');
          });
        } else if (action === 'recover_stuck_connecting') {
          const stuckSecs = this.connectingStartedAt
            ? Math.round((now - this.connectingStartedAt) / 1000)
            : 65;
          this.addLog(
            `Watchdog detected WhatsApp socket stuck in "Connecting..." for ${stuckSecs}s. Force-reviving fresh socket...`,
            'warn'
          );
          this.isInitializing = false;
          this.initStartedAt = null;
          this.connectingStartedAt = null;
          this.primaryWatchdogProbeFailures = 0;
          if (this.sock) {
            try {
              this.sock.ev.removeAllListeners('connection.update');
              this.sock.ev.removeAllListeners('creds.update');
              this.sock.ev.removeAllListeners('messages.upsert');
              this.sock.end(undefined);
            } catch {}
            this.sock = null;
          }
          this.setConnectionState('close');
          this.initWhatsApp().catch((err) => {
            this.addLog(`Watchdog stuck-connecting revive error: ${err.message}`, 'error');
            this.setConnectionState('close');
          });
        } else if (action === 'revive_dead_ws') {
          this.primaryWatchdogProbeFailures = 0;
          this.addLog('Watchdog detected dead WebSocket channel. Triggering instant reconnect...', 'warn');
          this.setConnectionState('close');
          this.initWhatsApp().catch((err) => {
            this.addLog(`Watchdog socket revive error: ${err.message}`, 'error');
            this.setConnectionState('close');
          });
        } else if (action === 'probe_open_socket' && this.sock && typeof (this.sock as any).sendPresenceUpdate === 'function') {
          const activeSock = this.sock;
          void withTimeout(
            Promise.resolve((activeSock as any).sendPresenceUpdate('available')),
            12000,
            'Watchdog presence probe timeout'
          )
            .then(() => {
              if (this.sock === activeSock) {
                this.primaryWatchdogProbeFailures = 0;
              }
            })
            .catch(() => {
              if (this.sock !== activeSock || this.isShuttingDown) return;
              this.primaryWatchdogProbeFailures++;
              if (this.primaryWatchdogProbeFailures >= 5 && !this.isInitializing) {
                this.primaryWatchdogProbeFailures = 0;
                this.addLog('Watchdog detected unresponsive zombie socket after 5 failed probes. Reviving...', 'warn');
                try {
                  activeSock.ev.removeAllListeners('connection.update');
                  activeSock.end(undefined);
                } catch {}
                this.sock = null;
                this.setConnectionState('close');
                this.initWhatsApp().catch((err) => {
                  this.addLog(`Watchdog zombie revive error: ${err.message}`, 'error');
                  this.setConnectionState('close');
                });
              }
            });
        }

        // 3. Monitor all connected secondary user sockets so none silently go stale
        for (const [secPhone, info] of Array.from(this.secondarySessions.entries())) {
          const secWs = (info.sock as any)?.ws;
          const secWsState = secWs?.readyState;
          const secWsClosed = secWsState === 2 || secWsState === 3 || secWs?.isOpen === false;
          if (secWsClosed && !this.secondaryReconnectTimers.has(secPhone)) {
            this.secondaryWatchdogProbeFailures.delete(secPhone);
            this.addLog(`Watchdog detected dead channel for secondary user +${secPhone}. Reviving...`, 'warn');
            try {
              info.sock.end(undefined);
            } catch {}
            this.deleteSecondarySessionEntry(secPhone);
            this.finalizeSecondarySessionAfterPairing(info.dir, secPhone, 'Pairing Code', {
              isRestore: true,
            }).catch(() => {});
          } else if (!secWsClosed && typeof (info.sock as any)?.sendPresenceUpdate === 'function') {
            const secSock = info.sock;
            void withTimeout(
              Promise.resolve((secSock as any).sendPresenceUpdate('available')),
              12000,
              'Secondary probe timeout'
            )
              .then(() => {
                if (this.secondarySessions.get(secPhone)?.sock === secSock) {
                  this.secondaryWatchdogProbeFailures.delete(secPhone);
                }
              })
              .catch(() => {
                if (this.secondarySessions.get(secPhone)?.sock !== secSock || this.isShuttingDown) return;
                const nextFailures = (this.secondaryWatchdogProbeFailures.get(secPhone) || 0) + 1;
                this.secondaryWatchdogProbeFailures.set(secPhone, nextFailures);
                if (nextFailures >= 5 && !this.secondaryReconnectTimers.has(secPhone)) {
                  this.secondaryWatchdogProbeFailures.delete(secPhone);
                  this.addLog(`Watchdog detected zombie channel for +${secPhone}. Reviving...`, 'warn');
                  try {
                    secSock.end(undefined);
                  } catch {}
                  this.deleteSecondarySessionEntry(secPhone);
                  this.finalizeSecondarySessionAfterPairing(info.dir, secPhone, 'Pairing Code', {
                    isRestore: true,
                  }).catch(() => {});
                }
              });
          }
        }

        // 4. Rescue any secondary user session stuck in connecting > 45s without emitting open/close
        const stuckSecondaries = evaluateSecondaryStuckConnecting(
          Array.from(this.secondaryConnectingSince.entries()).map(([phone, meta]) => ({
            phone,
            startedAt: meta.startedAt,
            dir: meta.dir,
            sourceLabel: meta.sourceLabel,
          })),
          new Set(this.secondarySessions.keys()),
          new Set(this.secondaryReconnectTimers.keys()),
          now,
          45_000
        );
        for (const stuck of stuckSecondaries) {
          this.secondaryConnectingSince.delete(stuck.phone);
          const credsPath = path.join(stuck.dir, 'creds.json');
          if (fs.existsSync(credsPath)) {
            let parsedCreds: any = null;
            try {
              parsedCreds = JSON.parse(fs.readFileSync(credsPath, 'utf-8'));
            } catch {}
            const isFreshPending = shouldRetryPairingAsFreshLogin({
              hasReachedOpenSinceBoot: this.establishedOpenSinceBootPhones.has(stuck.phone),
              creds: parsedCreds,
            });
            if (isFreshPending) {
              const curMode = readCompanionMode(stuck.dir);
              const preDecision = evaluatePreOpenLoginRecovery({
                companionMode: curMode,
                preOpenAttempts: this.preOpenLoginAttemptsByPhone.get(stuck.phone) || 0,
                hasEverOpened: false,
                stalledConnecting: true,
                accountSyncCounter: Number(parsedCreds?.accountSyncCounter || 0),
                credsPlatform: parsedCreds?.platform,
              });
              if (preDecision.nextCompanionMode !== curMode) {
                writeCompanionMode(stuck.dir, preDecision.nextCompanionMode);
              }
              this.preOpenLoginAttemptsByPhone.set(
                stuck.phone,
                (this.preOpenLoginAttemptsByPhone.get(stuck.phone) || 0) + 1
              );
            }
            this.addLog(
              `Watchdog detected secondary user +${stuck.phone} stuck in connecting${isFreshPending ? ' during login (switching to resilient handshake)' : ''}. Reviving...`,
              'warn'
            );
            const normalizedSource: 'QR' | 'Pairing Code' = stuck.sourceLabel === 'QR' ? 'QR' : 'Pairing Code';
            this.finalizeSecondarySessionAfterPairing(stuck.dir, stuck.phone, normalizedSource, {
              isRestore: !isFreshPending,
            }).catch(() => {});
          }
        }

        // 4b. Recover any paired secondary folders on disk whose sockets are offline without an active reconnect timer
        if (this.sessionsBootstrapSettled && fs.existsSync(this.secondarySessionsRoot)) {
          try {
            const diskPhones: string[] = [];
            for (const entry of fs.readdirSync(this.secondarySessionsRoot, { withFileTypes: true })) {
              if (!entry.isDirectory()) continue;
              const cleanPhone = entry.name.replace(/\D/g, '');
              if (!cleanPhone) continue;
              const credsFile = path.join(this.secondarySessionsRoot, entry.name, 'creds.json');
              if (!fs.existsSync(credsFile)) continue;
              try {
                const parsedCreds = JSON.parse(fs.readFileSync(credsFile, 'utf-8'));
                if (this.isCredsPaired(parsedCreds)) {
                  diskPhones.push(cleanPhone);
                }
              } catch {}
            }
            const missingSecondaries = evaluateMissingDiskSecondaryRecovery({
              diskSecondaryPhones: diskPhones,
              liveSecondaryPhones: this.secondarySessions.keys(),
              connectingSecondaryPhones: this.secondaryConnectingSince.keys(),
              reconnectTimerPhones: this.secondaryReconnectTimers.keys(),
              primaryPhone: this.phoneNumber,
              maxToRecover: 6,
            });
            missingSecondaries.forEach((missingPhone, idx) => {
              const secDir = path.join(this.secondarySessionsRoot, missingPhone);
              if (fs.existsSync(path.join(secDir, 'creds.json'))) {
                const launch = () => {
                  if (this.isShuttingDown || this.secondarySessions.has(missingPhone)) return;
                  this.addLog(
                    `Watchdog auto-reconnecting offline paired user +${missingPhone}...`,
                    'info'
                  );
                  this.finalizeSecondarySessionAfterPairing(secDir, missingPhone, 'Pairing Code', {
                    isRestore: true,
                  }).catch(() => {});
                };
                if (idx === 0) {
                  launch();
                } else {
                  const staggerTimer = setTimeout(launch, idx * 600);
                  if (staggerTimer.unref) staggerTimer.unref();
                }
              }
            });
          } catch {}
        }

        // 5. Auto-prune any orphaned disconnected rows in SQLite
        botDb.removeDisconnectedAccounts();

        // 5b. On Worker Servers, periodically keep commands & settings synced with Primary Server
        if (this.resolveConfiguredPrimaryUrl()) {
          void this.syncFromPrimaryIfNeeded({
            force: false,
            minIntervalMs: 55_000,
            maxWaitMs: 4000,
          }).catch(() => {});
        }

        // 6. Proactive Render 512MB RAM Guardian: trim volatile buffers & run GC before OOM
        this.checkAndRelieveMemoryPressure();
      } catch (err: any) {
        console.warn(`[Watchdog Error] ${err.message}`);
      }
    }, 25000);

    if (this.watchdogInterval.unref) {
      this.watchdogInterval.unref();
    }
  }

  private startGroupScheduleWatcher(): void {
    if (this.groupScheduleTimer) {
      clearInterval(this.groupScheduleTimer);
    }
    this.groupScheduleTimer = setInterval(() => {
      if (this.isShuttingDown) return;
      void this.checkGroupTimeSchedules();
    }, 20000);
    if (this.groupScheduleTimer.unref) {
      this.groupScheduleTimer.unref();
    }
  }

  private async checkGroupTimeSchedules(): Promise<void> {
    try {
      const schedules = botDb.getGroupTimeSchedules();
      const groupIds = Object.keys(schedules);
      if (!groupIds.length) return;

      const now = new Date();
      const nowMs = now.getTime();
      const currentHHMM = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
      const currentYYYYMMDD = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;

      for (const schedKey of groupIds) {
        const sched = schedules[schedKey];
        const rawGroupId = schedKey.includes('::')
          ? schedKey.split('::').slice(1).join('::')
          : (sched?.groupId || schedKey);
        const groupId = rawGroupId.includes('::')
          ? rawGroupId.split('::').slice(1).join('::')
          : rawGroupId;
        if (!sched || !groupId || !groupId.endsWith('@g.us')) continue;

        const cleanPhone = String(sched.sessionPhone || '').replace(/\D/g, '');
        const secSock = cleanPhone ? this.secondarySessions.get(cleanPhone)?.sock : undefined;
        const activeSock = secSock || (this.connectionState === 'open' ? this.sock : null);
        if (!activeSock || typeof (activeSock as any).groupSettingUpdate !== 'function') continue;

        const stillBotAdmin = await isBotGroupAdmin(activeSock, groupId, cleanPhone || undefined);
        if (!stillBotAdmin) continue;

        const prefs = botDb.getSessionFeaturePrefs(cleanPhone);
        const effectiveBotName = prefs.customBotName || botDb.getSettings().bot_name || 'MR ALI MD';

        // 1. Countdown Timer Auto-Close
        if (sched.timerCloseAt && nowMs >= sched.timerCloseAt) {
          botDb.updateGroupTimeSchedule(schedKey, { timerCloseAt: null });
          try {
            await activeSock.groupSettingUpdate(groupId, 'announcement');
            const sent = await activeSock.sendMessage(groupId, {
              text:
                `╭━━━〔 🔒 *GROUP AUTO-CLOSED* 〕━━━┈⊷\n` +
                `┃ ⏰ *Scheduled Timer Completed*\n` +
                `┃ 🛡️ *Mode:* Only Admins Can Send Messages\n` +
                `┃ 🤖 *Bot:* ${effectiveBotName}\n` +
                `╰━━━━━━━━━━━━━━━━━━┈⊷`,
            });
            if (sent?.key?.id) this.botSentMessageIds.add(sent.key.id);
          } catch {}
        }

        // 2. Countdown Timer Auto-Open
        if (sched.timerOpenAt && nowMs >= sched.timerOpenAt) {
          botDb.updateGroupTimeSchedule(schedKey, { timerOpenAt: null });
          try {
            await activeSock.groupSettingUpdate(groupId, 'not_announcement');
            const sent = await activeSock.sendMessage(groupId, {
              text:
                `╭━━━〔 🔓 *GROUP AUTO-OPENED* 〕━━━┈⊷\n` +
                `┃ ⏰ *Scheduled Timer Completed*\n` +
                `┃ 💬 *Mode:* All Participants Can Send Messages\n` +
                `┃ 🤖 *Bot:* ${effectiveBotName}\n` +
                `╰━━━━━━━━━━━━━━━━━━┈⊷`,
            });
            if (sent?.key?.id) this.botSentMessageIds.add(sent.key.id);
          } catch {}
        }

        // 3. Daily Scheduled Auto-Close
        if (sched.closeTime && sched.closeTime === currentHHMM && sched.lastClosedDate !== currentYYYYMMDD) {
          botDb.updateGroupTimeSchedule(schedKey, { lastClosedDate: currentYYYYMMDD });
          try {
            await activeSock.groupSettingUpdate(groupId, 'announcement');
            const sent = await activeSock.sendMessage(groupId, {
              text:
                `╭━━━〔 🔒 *SCHEDULED GROUP CLOSE* 〕━━━┈⊷\n` +
                `┃ 🕒 *Time:* ${sched.closeTime}\n` +
                `┃ 🛡️ *Status:* Group Closed (Admins Only)\n` +
                (sched.openTime ? `┃ 🔓 *Re-opens At:* ${sched.openTime}\n` : '') +
                `╰━━━━━━━━━━━━━━━━━━┈⊷`,
            });
            if (sent?.key?.id) this.botSentMessageIds.add(sent.key.id);
          } catch {}
        }

        // 4. Daily Scheduled Auto-Open
        if (sched.openTime && sched.openTime === currentHHMM && sched.lastOpenedDate !== currentYYYYMMDD) {
          botDb.updateGroupTimeSchedule(schedKey, { lastOpenedDate: currentYYYYMMDD });
          try {
            await activeSock.groupSettingUpdate(groupId, 'not_announcement');
            const sent = await activeSock.sendMessage(groupId, {
              text:
                `╭━━━〔 🔓 *SCHEDULED GROUP OPEN* 〕━━━┈⊷\n` +
                `┃ 🕒 *Time:* ${sched.openTime}\n` +
                `┃ 💬 *Status:* Group Opened (All Members)\n` +
                (sched.closeTime ? `┃ 🔒 *Closes At:* ${sched.closeTime}\n` : '') +
                `╰━━━━━━━━━━━━━━━━━━┈⊷`,
            });
            if (sent?.key?.id) this.botSentMessageIds.add(sent.key.id);
          } catch {}
        }
      }
    } catch {}
  }

  /**
   * Resilient session credential & cryptographic key restoration across bot updates, rebuilds, and git pulls.
   * Checks: 1. Legacy folder migration (./session -> ./data/session)
   *         2. SQLite session_auth_files table (stores complete Baileys key pairs & state)
   *         3. Local data/session_full_backup.json archive
   *         4. SQLite session_backups table
   *         5. Local data/session_backup.json
   *         6. Environment variable (SESSION_DATA / SESSION_ID / SESSION_STRING)
   */
  public restoreSessionIfNeeded(): boolean {
    try {
      if (!fs.existsSync(this.sessionDir)) {
        fs.mkdirSync(this.sessionDir, { recursive: true });
      }

      // 0. Automatic migration from legacy ./session path if it exists
      const legacySessionDir = path.resolve(process.cwd(), 'session');
      if (fs.existsSync(legacySessionDir) && legacySessionDir !== this.sessionDir) {
        try {
          const legacyCreds = path.join(legacySessionDir, 'creds.json');
          const currentCreds = path.join(this.sessionDir, 'creds.json');
          if (fs.existsSync(legacyCreds) && !fs.existsSync(currentCreds)) {
            const files = fs.readdirSync(legacySessionDir);
            for (const f of files) {
              fs.copyFileSync(path.join(legacySessionDir, f), path.join(this.sessionDir, f));
            }
            this.addLog('⚡ Migrated existing WhatsApp session files to persistent data/session storage.', 'info');
          }
        } catch {
          // ignore
        }
      }

      const credsPath = path.join(this.sessionDir, 'creds.json');

      // If already has registered creds on disk, extract metadata and ensure DB is synced
      if (this.hasRegisteredSession()) {
        try {
          const raw = fs.readFileSync(credsPath, 'utf-8');
          const creds = JSON.parse(raw);
          if (creds?.me?.id) {
            this.phoneNumber = String(creds.me.id).split(':')[0].split('@')[0].replace(/\D/g, '');
            this.userJid = `${this.phoneNumber}@s.whatsapp.net`;
            if (this.phoneNumber) {
              applyTenantBindingForPhone(this.sessionDir, this.phoneNumber);
              this.syncSessionFilesToDatabase(this.phoneNumber);
            }
          }
        } catch {
          // ignore
        }
        return true;
      }

      // Collect already-known secondary phone directories so SQLite primary restore never hijacks a secondary user
      const diskSecondaryPhones: string[] = [];
      try {
        if (fs.existsSync(this.secondarySessionsRoot)) {
          for (const entry of fs.readdirSync(this.secondarySessionsRoot, { withFileTypes: true })) {
            if (!entry.isDirectory()) continue;
            const clean = entry.name.replace(/\D/g, '');
            if (clean && fs.existsSync(path.join(this.secondarySessionsRoot, entry.name, 'creds.json'))) {
              diskSecondaryPhones.push(clean);
            }
          }
        }
      } catch {}

      const allSqlBackups = botDb.getAllSessionBackups();
      const selectedPrimaryBackup = selectPrimaryRestoreBackup(allSqlBackups, {
        existingSecondaryPhones: diskSecondaryPhones,
        explicitPrimaryPhone: this.phoneNumber,
        isCredsValid: (credsJson) => {
          try {
            return this.isCredsPaired(JSON.parse(credsJson));
          } catch {
            return false;
          }
        },
      });

      // 1. PRIMARY: Restore ALL auth files (keys, pre-keys, creds) for the selected primary session from SQLite
      try {
        const activeSessionId =
          selectedPrimaryBackup?.session_id || selectedPrimaryBackup?.phone_number || 'primary';
        let authFiles = botDb.getSessionAuthFiles(activeSessionId);
        if (authFiles.length === 0 && !selectedPrimaryBackup && diskSecondaryPhones.length === 0) {
          authFiles = botDb.getSessionAuthFiles('primary');
        }

        if (authFiles.length > 0 && (selectedPrimaryBackup || diskSecondaryPhones.length === 0)) {
          for (const af of authFiles) {
            fs.writeFileSync(path.join(this.sessionDir, af.file_name), af.file_content, 'utf-8');
          }

          if (fs.existsSync(credsPath)) {
            const raw = fs.readFileSync(credsPath, 'utf-8');
            const creds = JSON.parse(raw);
            if (this.isCredsPaired(creds)) {
              if (creds?.me?.id) {
                this.phoneNumber = String(creds.me.id).split(':')[0].split('@')[0].replace(/\D/g, '');
                this.userJid = `${this.phoneNumber}@s.whatsapp.net`;
              } else if (selectedPrimaryBackup?.phone_number) {
                this.phoneNumber = String(selectedPrimaryBackup.phone_number).replace(/\D/g, '');
                this.userJid = selectedPrimaryBackup.user_jid || `${this.phoneNumber}@s.whatsapp.net`;
              }
              if (this.phoneNumber) {
                applyTenantBindingForPhone(this.sessionDir, this.phoneNumber);
              }
              this.addLog(`⚡ Automatically restored complete WhatsApp session (+${this.phoneNumber || 'paired'}) with ${authFiles.length} cryptographic keys from database!`, 'success');
              return true;
            }
          }
        }
      } catch (err: any) {
        this.addLog(`Notice: Could not restore full keys from SQLite: ${err.message}`, 'warn');
      }

      // 2. Full filesystem archive in data/session_full_backup.json
      const fullBackupFile = path.join(this.dataRoot, 'session_full_backup.json');
      if (fs.existsSync(fullBackupFile)) {
        try {
          const raw = fs.readFileSync(fullBackupFile, 'utf-8');
          const parsed = JSON.parse(raw);
          if (parsed?.keys && typeof parsed.keys === 'object') {
            for (const [fname, content] of Object.entries(parsed.keys)) {
              fs.writeFileSync(path.join(this.sessionDir, fname), content as string, 'utf-8');
            }
            if (parsed.phoneNumber) {
              const restoredPhone = String(parsed.phoneNumber);
              this.phoneNumber = restoredPhone;
              this.userJid = parsed.userJid || `${restoredPhone}@s.whatsapp.net`;
              applyTenantBindingForPhone(this.sessionDir, restoredPhone);
            }
            this.addLog(`⚡ Automatically restored WhatsApp session (+${this.phoneNumber || 'paired'}) from full archive!`, 'success');
            return true;
          }
        } catch {
          // ignore
        }
      }

      // 3. Fallback: SQLite session_backups table (scoped strictly to primary-eligible backup)
      try {
        if (selectedPrimaryBackup && selectedPrimaryBackup.creds_json) {
          fs.writeFileSync(credsPath, selectedPrimaryBackup.creds_json, 'utf-8');
          if (selectedPrimaryBackup.phone_number) {
            this.phoneNumber = selectedPrimaryBackup.phone_number;
            this.userJid = selectedPrimaryBackup.user_jid || `${this.phoneNumber}@s.whatsapp.net`;
          }
          this.addLog(`⚡ Automatically restored WhatsApp session (+${selectedPrimaryBackup.phone_number || 'paired'}) from database backup!`, 'success');
          return true;
        }
      } catch (err: any) {
        this.addLog(`Notice: Could not restore session from SQLite: ${err.message}`, 'warn');
      }

      // 4. Local fallback file data/session_backup.json
      const backupFile = path.join(this.dataRoot, 'session_backup.json');
      if (fs.existsSync(backupFile)) {
        try {
          const raw = fs.readFileSync(backupFile, 'utf-8');
          const parsed = JSON.parse(raw);
          if (parsed?.credsRaw) {
            const credsObj = JSON.parse(parsed.credsRaw);
            if (this.isCredsPaired(credsObj)) {
              fs.writeFileSync(credsPath, parsed.credsRaw, 'utf-8');
              if (parsed.phoneNumber) {
                this.phoneNumber = parsed.phoneNumber;
                this.userJid = parsed.userJid || `${this.phoneNumber}@s.whatsapp.net`;
              }
              this.addLog('⚡ Automatically restored WhatsApp session from local backup (data/session_backup.json)!', 'success');
              return true;
            }
          }
        } catch (err: any) {
          this.addLog(`Notice: Could not parse session_backup.json: ${err.message}`, 'warn');
        }
      }

      // 5. Environment variable SESSION_DATA or SESSION_ID or SESSION_STRING
      const envSession = process.env.SESSION_DATA || process.env.SESSION_ID || process.env.SESSION_STRING;
      if (envSession && envSession.trim()) {
        try {
          let clean = envSession.trim();
          if (clean.includes('~')) {
            clean = clean.split('~')[1];
          }
          const decoded = Buffer.from(clean, 'base64').toString('utf-8');
          const parsed = JSON.parse(decoded);
          if (parsed && (parsed.registered || parsed.me)) {
            fs.writeFileSync(credsPath, JSON.stringify(parsed, null, 2), 'utf-8');
            if (parsed.me?.id) {
              this.phoneNumber = String(parsed.me.id).split(':')[0].split('@')[0].replace(/\D/g, '');
              this.userJid = `${this.phoneNumber}@s.whatsapp.net`;
            }
            this.addLog('⚡ Automatically restored WhatsApp session from environment variable (SESSION_DATA)!', 'success');
            return true;
          }
        } catch (err: any) {
          this.addLog(`Notice: Failed to parse SESSION_DATA from env: ${err.message}`, 'warn');
        }
      }
    } catch (err: any) {
      console.warn(`[restoreSessionIfNeeded] ${err.message}`);
    }

    return false;
  }

  private mirrorAuthDirFiles(srcDir: string, destDir: string): void {
    if (!srcDir || !destDir) return;
    try {
      const resolvedSrc = path.resolve(srcDir);
      const resolvedDest = path.resolve(destDir);
      if (resolvedSrc === resolvedDest || !fs.existsSync(resolvedSrc)) return;
      fs.mkdirSync(resolvedDest, { recursive: true });
      for (const f of fs.readdirSync(resolvedSrc)) {
        if (f.endsWith('.json')) {
          try {
            fs.copyFileSync(path.join(resolvedSrc, f), path.join(resolvedDest, f));
          } catch {}
        }
      }
    } catch {}
  }

  private syncLiveAuthDirForSession(phone: string): void {
    const clean = String(phone || '').replace(/\D/g, '');
    if (!clean) return;
    const info = this.secondarySessions.get(clean);
    if (info?.liveAuthDir && info.dir && path.resolve(info.liveAuthDir) !== path.resolve(info.dir)) {
      this.mirrorAuthDirFiles(info.liveAuthDir, info.dir);
    }
  }

  private async readSessionJsonFilesAsync(
    dir: string,
    phoneHint?: string
  ): Promise<Record<string, string>> {
    if (!dir) return {};
    let files: string[];
    try {
      files = await fs.promises.readdir(dir);
    } catch {
      return {};
    }
    // Read creds.json first to extract owner phone & LID tokens, and collect mtimes so
    // active Signal ratchets and owner self-chat sessions are NEVER evicted by alphabetical order!
    let credsRaw: string | null = null;
    if (files.includes('creds.json')) {
      try {
        credsRaw = await fs.promises.readFile(path.join(dir, 'creds.json'), 'utf-8');
      } catch {}
    }
    const priorityTokens = extractCredsOwnerTokens(credsRaw, phoneHint ? [phoneHint] : undefined);
    const fileMtimes: Record<string, number> = {};
    let statCount = 0;
    for (const f of files) {
      if (!f.endsWith('.json')) continue;
      if (
        f.startsWith('session-') ||
        f.startsWith('lid-mapping-') ||
        f.startsWith('sender-key-') ||
        f.startsWith('device-list-') ||
        f.startsWith('tctoken-') ||
        f.startsWith('app-state-sync-')
      ) {
        try {
          const st = await fs.promises.stat(path.join(dir, f));
          fileMtimes[f] = st.mtimeMs || 0;
        } catch {}
        statCount++;
        if (statCount % 64 === 0) {
          await new Promise<void>((resolve) => setImmediate(resolve));
        }
      }
    }

    const essentialNames = selectEssentialAuthFileNames(files, undefined, undefined, {
      priorityTokens,
      fileMtimes,
    });
    const rawFiles: Record<string, string> = {};
    if (credsRaw) {
      rawFiles['creds.json'] = credsRaw;
    }
    let readCount = 0;
    for (const f of essentialNames) {
      if (f === 'creds.json' && credsRaw) continue;
      try {
        rawFiles[f] = await fs.promises.readFile(path.join(dir, f), 'utf-8');
      } catch {
        // ignore individual read issue
      }
      readCount++;
      if (readCount % 32 === 0) {
        await new Promise<void>((resolve) => setImmediate(resolve));
      }
    }
    return selectEssentialAuthFiles(rawFiles, 30, {
      priorityTokens,
      fileMtimes,
    });
  }

  /**
   * Non-blocking async session persistence for multi-session runtime:
   * Enforces a per-session cooldown on routine updates while ensuring rotated Signal ratchets
   * and liveAuthDir files are always mirrored and persisted cleanly before deploys.
   */
  public async syncSessionDirToDatabaseAsync(
    phone: string,
    dir: string,
    isPrimary = false,
    force = false,
    options?: { skipCloudSync?: boolean }
  ): Promise<boolean> {
    if (!phone || !dir) return false;
    const cleanPhone = phone.replace(/\D/g, '') || phone;
    if (!this.sessionDbSyncThrottle.shouldSync(cleanPhone, Date.now(), force)) {
      return false;
    }
    this.sessionDbSyncThrottle.markSynced(cleanPhone);
    let supabaseSyncedOk = true;
    let credsPairedPersisted = false;
    try {
      if (!isPrimary) {
        this.syncLiveAuthDirForSession(cleanPhone);
      }
      ensureTenantBindingFileForPhone(dir, cleanPhone);
      const essential = await this.readSessionJsonFilesAsync(dir, cleanPhone);
      if (Object.keys(essential).length === 0) {
        this.sessionDbSyncThrottle.clear(cleanPhone);
        return false;
      }

      botDb.saveSessionAuthFilesBatch(cleanPhone, essential);

      if (essential['creds.json']) {
        try {
          const creds = JSON.parse(essential['creds.json']);
          if (this.isCredsPaired(creds)) {
            credsPairedPersisted = true;
            const userJid = `${cleanPhone}@s.whatsapp.net`;
            const nowTs = Date.now();
            botDb.saveSessionBackup({
              sessionId: cleanPhone,
              phoneNumber: cleanPhone,
              userJid,
              credsJson: essential['creds.json'],
              sessionString: 'ALIXMD~' + Buffer.from(essential['creds.json']).toString('base64'),
              connectedAt: nowTs,
            });
            if (isSupabaseVaultConfigured()) {
              // Always track dirty state once written safely to local disk + SQLite.
              this.dirtyCloudSessionPhones.add(cleanPhone);
              const shouldPushCloudNow =
                !options?.skipCloudSync &&
                (force ||
                  (this.sessionCloudSyncThrottle.shouldSync(cleanPhone, nowTs, false) &&
                    this.supabaseSessionRetryBackoff.canAttempt(cleanPhone, nowTs, false)));
              if (shouldPushCloudNow) {
                const entry: VaultSessionEntry = {
                  phone: cleanPhone,
                  role: isPrimary ? 'primary' : 'secondary',
                  userJid,
                  updatedAt: nowTs,
                  files: essential,
                };
                const targetNodeScope = this.getSupabaseNodeScope();
                supabaseSyncedOk = await supabaseVault
                  .upsertSessionRow(targetNodeScope, entry)
                  .catch(() => false);
                if (supabaseSyncedOk) {
                  this.sessionCloudSyncThrottle.markSynced(cleanPhone, nowTs);
                  this.supabaseSessionRetryBackoff.recordSuccess(cleanPhone);
                  this.dirtyCloudSessionPhones.delete(cleanPhone);
                  this.lastSupabaseSessionWriteFailed = false;
                } else {
                  this.supabaseSessionRetryBackoff.recordFailure(cleanPhone, nowTs);
                  this.lastSupabaseSessionWriteFailed = true;
                }
              }
            }
          }
        } catch {}
      }

      if (!credsPairedPersisted) {
        this.sessionDbSyncThrottle.clear(cleanPhone);
        return false;
      }

      if (isPrimary) {
        await fs.promises.mkdir(this.dataRoot, { recursive: true });
        await fs.promises.writeFile(
          path.join(this.dataRoot, 'session_full_backup.json'),
          JSON.stringify({
            phoneNumber: cleanPhone,
            userJid: this.userJid || `${cleanPhone}@s.whatsapp.net`,
            keys: essential,
            updatedAt: Date.now(),
          })
        );
      }

      if (force) {
        botDb.checkpointWal('PASSIVE');
        if (!options?.skipCloudSync) {
          this.scheduleWorkerVaultPushToPrimary(PAIRING_DB_SYNC_DELAY_MS + 200);
          this.scheduleSupabaseBotStateSync(PAIRING_CLOUD_SYNC_DELAY_MS);
        }
      }
      return supabaseSyncedOk;
    } catch (err: any) {
      this.sessionDbSyncThrottle.clear(cleanPhone);
      console.warn(`[syncSessionDirToDatabaseAsync:${cleanPhone}] ${err.message}`);
      return false;
    }
  }

  private triggerImmediatePostPairingPersistence(
    phone: string,
    dir: string,
    isPrimary: boolean,
    liveDirToMirror?: string | null
  ): void {
    const cleanPhone = String(phone || '').replace(/\D/g, '');
    if (!cleanPhone || !dir || this.isShuttingDown) return;
    try {
      if (liveDirToMirror && path.resolve(liveDirToMirror) !== path.resolve(dir)) {
        if (isPrimary) {
          if (fs.existsSync(liveDirToMirror)) {
            fs.mkdirSync(dir, { recursive: true });
            for (const f of fs.readdirSync(liveDirToMirror)) {
              if (f.endsWith('.json')) {
                fs.copyFileSync(path.join(liveDirToMirror, f), path.join(dir, f));
              }
            }
          }
        } else {
          this.mirrorAuthDirFiles(liveDirToMirror, dir);
        }
      }
    } catch {}
    void this.syncSessionDirToDatabaseAsync(cleanPhone, dir, isPrimary, true, { skipCloudSync: false })
      .then(() => {
        if (this.resolveConfiguredPrimaryUrl()) {
          void this.pushWorkerVaultToPrimaryNow(4000).catch(() => false);
        }
      })
      .catch(() => {});
  }

  /**
   * Mirrors all Baileys authentication files (creds & Signal cryptographic keys)
   * from any session folder (primary or secondary) into SQLite & local archive,
   * then schedules an encrypted Cloud Vault sync.
   * Retained synchronously for gracefulShutdown and immediate startup recovery.
   */
  public syncSessionDirToDatabase(phone: string, dir: string, isPrimary = false): void {
    if (!phone || !dir) return;
    const cleanPhone = phone.replace(/\D/g, '') || phone;
    if (!isPrimary) {
      this.syncLiveAuthDirForSession(cleanPhone);
    }
    if (!fs.existsSync(dir)) return;
    this.sessionDbSyncThrottle.markSynced(cleanPhone);
    try {
      ensureTenantBindingFileForPhone(dir, cleanPhone);
      const allNames = fs.readdirSync(dir);
      let credsRaw: string | null = null;
      if (allNames.includes('creds.json')) {
        try {
          credsRaw = fs.readFileSync(path.join(dir, 'creds.json'), 'utf-8');
        } catch {}
      }
      const priorityTokens = extractCredsOwnerTokens(credsRaw, [cleanPhone]);
      const fileMtimes: Record<string, number> = {};
      for (const f of allNames) {
        if (
          f.endsWith('.json') &&
          (f.startsWith('session-') ||
            f.startsWith('lid-mapping-') ||
            f.startsWith('sender-key-') ||
            f.startsWith('device-list-') ||
            f.startsWith('tctoken-') ||
            f.startsWith('app-state-sync-'))
        ) {
          try {
            fileMtimes[f] = fs.statSync(path.join(dir, f)).mtimeMs || 0;
          } catch {}
        }
      }

      const files = selectEssentialAuthFileNames(allNames, undefined, undefined, {
        priorityTokens,
        fileMtimes,
      });
      const rawFiles: Record<string, string> = {};
      if (credsRaw) rawFiles['creds.json'] = credsRaw;

      for (const f of files) {
        if (f === 'creds.json' && credsRaw) continue;
        const filePath = path.join(dir, f);
        try {
          const content = fs.readFileSync(filePath, 'utf-8');
          rawFiles[f] = content;
        } catch {
          // ignore individual read issue
        }
      }

      const essential = selectEssentialAuthFiles(rawFiles, 30, {
        priorityTokens,
        fileMtimes,
      });
      botDb.saveSessionAuthFilesBatch(cleanPhone, essential);

      if (essential['creds.json']) {
        try {
          const creds = JSON.parse(essential['creds.json']);
          if (this.isCredsPaired(creds)) {
            const userJid = `${cleanPhone}@s.whatsapp.net`;
            botDb.saveSessionBackup({
              sessionId: cleanPhone,
              phoneNumber: cleanPhone,
              userJid,
              credsJson: essential['creds.json'],
              sessionString: 'ALIXMD~' + Buffer.from(essential['creds.json']).toString('base64'),
              connectedAt: Date.now(),
            });
          }
        } catch {}
      }

      if (isPrimary) {
        if (!fs.existsSync(this.dataRoot)) {
          fs.mkdirSync(this.dataRoot, { recursive: true });
        }
        fs.writeFileSync(
          path.join(this.dataRoot, 'session_full_backup.json'),
          JSON.stringify({
            phoneNumber: cleanPhone,
            userJid: this.userJid || `${cleanPhone}@s.whatsapp.net`,
            keys: essential,
            updatedAt: Date.now(),
          })
        );
      }

      botDb.checkpointWal('PASSIVE');
      this.scheduleCloudVaultSync(60_000, false);
    } catch (err: any) {
      console.warn(`[syncSessionDirToDatabase:${cleanPhone}] ${err.message}`);
    }
  }

  public syncSessionFilesToDatabase(phone: string): void {
    this.syncSessionDirToDatabase(phone, this.sessionDir, true);
  }

  public exportLocalVaultSessions(): Record<string, VaultSessionEntry> {
    const sessions: Record<string, VaultSessionEntry> = {};
    const primaryPhoneClean = (this.phoneNumber || '').replace(/\D/g, '') || null;

    const readJsonSyncSafe = (dir: string, phoneHint?: string | null): Record<string, string> => {
      if (!dir || !fs.existsSync(dir)) return {};
      const rawFiles: Record<string, string> = {};
      try {
        const allNames = fs.readdirSync(dir);
        let credsRaw: string | null = null;
        if (allNames.includes('creds.json')) {
          try {
            credsRaw = fs.readFileSync(path.join(dir, 'creds.json'), 'utf-8');
            rawFiles['creds.json'] = credsRaw;
          } catch {}
        }
        const priorityTokens = extractCredsOwnerTokens(credsRaw, phoneHint ? [phoneHint] : undefined);
        const fileMtimes: Record<string, number> = {};
        for (const f of allNames) {
          if (
            f.endsWith('.json') &&
            (f.startsWith('session-') ||
              f.startsWith('lid-mapping-') ||
              f.startsWith('sender-key-') ||
              f.startsWith('device-list-') ||
              f.startsWith('tctoken-') ||
              f.startsWith('app-state-sync-'))
          ) {
            try {
              fileMtimes[f] = fs.statSync(path.join(dir, f)).mtimeMs || 0;
            } catch {}
          }
        }
        const essentialNames = selectEssentialAuthFileNames(allNames, undefined, undefined, {
          priorityTokens,
          fileMtimes,
        });
        for (const f of essentialNames) {
          if (f === 'creds.json' && credsRaw) continue;
          try {
            rawFiles[f] = fs.readFileSync(path.join(dir, f), 'utf-8');
          } catch {}
        }
        return selectEssentialAuthFiles(rawFiles, 30, {
          priorityTokens,
          fileMtimes,
        });
      } catch {}
      return selectEssentialAuthFiles(rawFiles);
    };

    if (this.hasRegisteredSession()) {
      const primaryFiles = readJsonSyncSafe(this.sessionDir, primaryPhoneClean);
      if (primaryFiles['creds.json']) {
        let pPhone = primaryPhoneClean;
        try {
          const parsed = JSON.parse(primaryFiles['creds.json']);
          if (parsed?.me?.id) {
            pPhone = String(parsed.me.id).split(':')[0].split('@')[0].replace(/\D/g, '');
          }
        } catch {}
        if (pPhone) {
          sessions[pPhone] = {
            phone: pPhone,
            role: 'primary',
            userJid: `${pPhone}@s.whatsapp.net`,
            updatedAt: Date.now(),
            files: primaryFiles,
          };
        }
      }
    }

    const secondaryDirs = new Map<string, string>();
    for (const [phone, info] of this.secondarySessions.entries()) {
      const clean = phone.replace(/\D/g, '');
      if (clean) {
        if (info.liveAuthDir && info.dir && path.resolve(info.liveAuthDir) !== path.resolve(info.dir)) {
          this.mirrorAuthDirFiles(info.liveAuthDir, info.dir);
        }
        secondaryDirs.set(clean, info.dir);
      }
    }
    try {
      if (fs.existsSync(this.secondarySessionsRoot)) {
        for (const entry of fs.readdirSync(this.secondarySessionsRoot, { withFileTypes: true })) {
          if (!entry.isDirectory()) continue;
          const p = entry.name.replace(/\D/g, '');
          if (p && !secondaryDirs.has(p)) {
            secondaryDirs.set(p, path.join(this.secondarySessionsRoot, entry.name));
          }
        }
      }
    } catch {}

    for (const [secPhone, secDir] of secondaryDirs.entries()) {
      if (!secPhone || sessions[secPhone]) continue;
      const secFiles = readJsonSyncSafe(secDir, secPhone);
      if (!secFiles['creds.json']) continue;
      try {
        const parsed = JSON.parse(secFiles['creds.json']);
        if (!this.isCredsPaired(parsed)) continue;
      } catch {
        continue;
      }
      sessions[secPhone] = {
        phone: secPhone,
        role: 'secondary',
        userJid: `${secPhone}@s.whatsapp.net`,
        updatedAt: Date.now(),
        files: secFiles,
      };
    }

    return sessions;
  }

  public async importClusterVaultSessions(
    sessions: Record<string, any>,
    autoConnect = true
  ): Promise<number> {
    if (!sessions || typeof sessions !== 'object') return 0;
    let restoredCount = 0;
    let secondaryOffset = 0;

    const restorePlan = planVaultSessionRestore({
      sessions: sessions as Record<string, VaultSessionEntry>,
      hasLocalPrimary: this.hasRegisteredSession(),
      localPrimaryPhone: this.phoneNumber,
      isCredsValid: (credsJson) => {
        try {
          return this.isCredsPaired(JSON.parse(credsJson));
        } catch {
          return false;
        }
      },
    });

    for (const item of restorePlan) {
      const { phone: cleanPhone, targetRole, entry } = item;
      this.markSessionRestoredForBootGrace(cleanPhone);

      if (targetRole === 'primary') {
        const primaryAlreadyExists = this.hasRegisteredSession();
        fs.mkdirSync(this.sessionDir, { recursive: true });
        const { localFiles, localCredsMtimeMs } = readLocalAuthDirSnapshot(this.sessionDir);
        const writePlan = planVaultSessionFileWrites({
          localFiles,
          localCredsMtimeMs,
          vaultFiles: entry.files,
          vaultUpdatedAt: entry.updatedAt,
          isLocalCredsValid: primaryAlreadyExists,
        });
        let wroteAnyPrimaryFile = false;
        for (const fileItem of writePlan.filesToWrite) {
          fs.writeFileSync(path.join(this.sessionDir, fileItem.fileName), fileItem.content, 'utf-8');
          wroteAnyPrimaryFile = true;
        }
        if (!primaryAlreadyExists || writePlan.vaultIsFresher || wroteAnyPrimaryFile) {
          botDb.saveSessionAuthFilesBatch(cleanPhone, entry.files);
        }
        this.phoneNumber = cleanPhone;
        this.userJid = entry.userJid || `${cleanPhone}@s.whatsapp.net`;
        this.welcomeMessageSent = true;
        applyTenantBindingForPhone(this.sessionDir, cleanPhone);
        botDb.saveSessionBackup({
          sessionId: cleanPhone,
          phoneNumber: cleanPhone,
          userJid: this.userJid,
          credsJson: entry.files['creds.json'],
          sessionString: 'ALIXMD~' + Buffer.from(entry.files['creds.json']).toString('base64'),
          connectedAt: entry.updatedAt || Date.now(),
        });
        botDb.upsertConnectedAccount({
          phoneNumber: cleanPhone,
          userJid: this.userJid,
          status: 'active',
        });
        if (!primaryAlreadyExists || wroteAnyPrimaryFile) {
          restoredCount++;
        }

        if (autoConnect && !this.isShuttingDown && this.connectionState !== 'open' && !this.isInitializing) {
          this.initWhatsApp().catch((err) => {
            this.addLog(`Cluster session restore reconnect notice (+${cleanPhone}): ${err?.message || err}`, 'warn');
          });
        }
      } else {
        const secDir = path.join(this.secondarySessionsRoot, cleanPhone);
        const secCredsPath = path.join(secDir, 'creds.json');
        const alreadyActive = this.secondarySessions.has(cleanPhone);
        let localSecValid = false;
        if (fs.existsSync(secCredsPath)) {
          try {
            localSecValid = this.isCredsPaired(JSON.parse(fs.readFileSync(secCredsPath, 'utf-8')));
          } catch {
            localSecValid = false;
          }
        }
        if (!alreadyActive) {
          fs.mkdirSync(secDir, { recursive: true });
          const { localFiles, localCredsMtimeMs } = readLocalAuthDirSnapshot(secDir);
          const writePlan = planVaultSessionFileWrites({
            localFiles,
            localCredsMtimeMs,
            vaultFiles: entry.files,
            vaultUpdatedAt: entry.updatedAt,
            isLocalCredsValid: localSecValid,
          });
          let wroteAnySecFile = false;
          for (const fileItem of writePlan.filesToWrite) {
            fs.writeFileSync(path.join(secDir, fileItem.fileName), fileItem.content, 'utf-8');
            wroteAnySecFile = true;
          }
          if (!localSecValid || writePlan.vaultIsFresher || wroteAnySecFile) {
            botDb.saveSessionAuthFilesBatch(cleanPhone, entry.files);
            applyTenantBindingForPhone(secDir, cleanPhone);
            botDb.saveSessionBackup({
              sessionId: cleanPhone,
              phoneNumber: cleanPhone,
              userJid: entry.userJid || `${cleanPhone}@s.whatsapp.net`,
              credsJson: entry.files['creds.json'],
              sessionString: 'ALIXMD~' + Buffer.from(entry.files['creds.json']).toString('base64'),
              connectedAt: entry.updatedAt || Date.now(),
            });
            botDb.upsertConnectedAccount({
              phoneNumber: cleanPhone,
              userJid: entry.userJid || `${cleanPhone}@s.whatsapp.net`,
              status: 'active',
            });
          }
          if (!localSecValid || wroteAnySecFile) {
            restoredCount++;
          }

          if (autoConnect && !this.isShuttingDown && (!localSecValid || !fs.existsSync(secCredsPath) || writePlan.vaultIsFresher)) {
            secondaryOffset++;
            const delayMs = 1000 * secondaryOffset;
            const t = setTimeout(() => {
              if (!this.isShuttingDown && !this.secondarySessions.has(cleanPhone)) {
                this.finalizeSecondarySessionAfterPairing(secDir, cleanPhone, 'Pairing Code', {
                  isRestore: true,
                }).catch(() => {});
              }
            }, delayMs);
            if (t.unref) t.unref();
          }
        }
      }
    }

    if (restoredCount > 0) {
      this.addLog(
        `🔄 Restored ${restoredCount} WhatsApp session(s) from cluster Primary backup vault!`,
        'success'
      );
    }
    return restoredCount;
  }

  public scheduleWorkerVaultPushToPrimary(delayMs = 3000): void {
    if (this.isShuttingDown) return;
    const primaryUrl = this.resolveConfiguredPrimaryUrl();
    const detectedSelf = clusterBalancer.getDetectedSelfOrigin();
    const keepAliveUrl = !keepAliveService.isUsingFallbackDefaultUrl()
      ? keepAliveService.getStatus().renderUrl
      : '';
    const selfUrl = detectedSelf || keepAliveUrl;
    if (!primaryUrl || !selfUrl || normalizeClusterUrlKey(primaryUrl) === normalizeClusterUrlKey(selfUrl)) {
      return;
    }

    if (this.workerVaultPushTimer) {
      clearTimeout(this.workerVaultPushTimer);
    }
    this.workerVaultPushTimer = setTimeout(() => {
      this.workerVaultPushTimer = null;
      void this.pushWorkerVaultToPrimaryNow(4000);
    }, Math.max(200, delayMs));
    if (this.workerVaultPushTimer.unref) {
      this.workerVaultPushTimer.unref();
    }
  }

  public async pushWorkerVaultToPrimaryNow(timeoutMs = 3500): Promise<boolean> {
    const primaryUrl = this.resolveConfiguredPrimaryUrl();
    const detectedSelf = clusterBalancer.getDetectedSelfOrigin();
    const keepAliveUrl = !keepAliveService.isUsingFallbackDefaultUrl()
      ? keepAliveService.getStatus().renderUrl
      : '';
    const selfUrl = detectedSelf || keepAliveUrl;
    if (!primaryUrl || !selfUrl || normalizeClusterUrlKey(primaryUrl) === normalizeClusterUrlKey(selfUrl)) {
      return false;
    }
    try {
      const sessions = this.exportLocalVaultSessions();
      const userSettings = botDb.exportUserAndGroupSettingsSnapshot();
      const removedPhones = sessionCloudSync.getExplicitlyRemovedPhones();
      // Never push a blank empty payload from a cold-booted worker with zero sessions and no explicit removals
      if (
        Object.keys(sessions).length === 0 &&
        removedPhones.length === 0 &&
        Object.keys(userSettings).length === 0
      ) {
        return false;
      }
      return await clusterBalancer.pushWorkerVaultToPrimary(
        primaryUrl,
        selfUrl,
        sessions,
        timeoutMs,
        userSettings,
        removedPhones
      );
    } catch {
      return false;
    }
  }

  private async buildMultiSessionVaultAsync(): Promise<MultiSessionVault> {
    const sessions: Record<string, VaultSessionEntry> = {};
    const primaryPhoneClean = (this.phoneNumber || '').replace(/\D/g, '') || null;

    // 1. Primary session
    if (this.hasRegisteredSession()) {
      const primaryFiles = await this.readSessionJsonFilesAsync(
        this.sessionDir,
        primaryPhoneClean || undefined
      );
      if (primaryFiles['creds.json']) {
        let pPhone = primaryPhoneClean;
        try {
          const parsed = JSON.parse(primaryFiles['creds.json']);
          if (parsed?.me?.id) pPhone = parsed.me.id.split(':')[0].split('@')[0].replace(/\D/g, '');
        } catch {}
        if (pPhone) {
          sessions[pPhone] = {
            phone: pPhone,
            role: 'primary',
            userJid: `${pPhone}@s.whatsapp.net`,
            updatedAt: Date.now(),
            files: primaryFiles,
          };
        }
      }
    }

    // 2. Active & on-disk secondary sessions
    const secondaryDirs = new Map<string, string>();
    for (const [phone, info] of this.secondarySessions.entries()) {
      const cleanSec = phone.replace(/\D/g, '');
      if (cleanSec) {
        if (info.liveAuthDir && info.dir && path.resolve(info.liveAuthDir) !== path.resolve(info.dir)) {
          this.mirrorAuthDirFiles(info.liveAuthDir, info.dir);
        }
        secondaryDirs.set(cleanSec, info.dir);
      }
    }
    try {
      const entries = await fs.promises.readdir(this.secondarySessionsRoot, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        const p = entry.name.replace(/\D/g, '');
        if (p && !secondaryDirs.has(p)) {
          secondaryDirs.set(p, path.join(this.secondarySessionsRoot, entry.name));
        }
      }
    } catch {}

    for (const [secPhone, secDir] of secondaryDirs.entries()) {
      if (!secPhone || sessions[secPhone]) continue;
      // Yield between sessions so 3+ sessions never monopolize the event loop
      await new Promise<void>((resolve) => setImmediate(resolve));
      const secFiles = await this.readSessionJsonFilesAsync(secDir, secPhone);
      if (!secFiles['creds.json']) continue;
      try {
        const parsed = JSON.parse(secFiles['creds.json']);
        if (!this.isCredsPaired(parsed)) continue;
      } catch {
        continue;
      }
      sessions[secPhone] = {
        phone: secPhone,
        role: 'secondary',
        userJid: `${secPhone}@s.whatsapp.net`,
        updatedAt: Date.now(),
        files: secFiles,
      };
    }

    // Preserve all non-removed Cloud Vault sessions so partial local disk state during
    // an update or staggered startup NEVER erases other connected numbers from Cloud Vault!
    if (!this.isResetting) {
      if (Object.keys(sessions).length > 0) {
        sessionCloudSync.recordKnownSessions(sessions);
      }
      const mergedSessions = mergePreservedVaultSessions({
        localSessions: sessions,
        lastKnownSessions: sessionCloudSync.getLastKnownSessions(),
        explicitlyRemovedPhones: sessionCloudSync.getExplicitlyRemovedPhones(),
        localPrimaryPhone: primaryPhoneClean,
        isResetting: this.isResetting,
        isWorkerNode: sessionCloudSync.isWorkerNode(),
      });
      for (const k of Object.keys(sessions)) {
        delete sessions[k];
      }
      Object.assign(sessions, mergedSessions);
    }

    // Flush any pending multi-tenant accounts/bots mutations before exporting compacted bot_settings!
    flushTenantSnapshotToDbNow();

    const cmdSnapshot = botDb.getCommandPersistenceSnapshot();
    const autoJoinsSnapshot = botDb.getAutoJoinPersistenceSnapshot();
    // Always include compacted Bot Creator records (keeps all accounts/configs/pairedPhones in ~15KB while keeping multi-MB media in SQLite & Supabase)
    const currentSettings = botDb.getSettingsSnapshotForSettingsVault(false);
    const selfUrl = keepAliveService.getStatus().renderUrl || currentSettings.render_url || null;
    const knownWorkerUrls = parseClusterWorkerUrls(
      currentSettings.cluster_worker_urls,
      selfUrl || undefined
    );

    let workerVaults: MultiSessionVault['workerVaults'] = undefined;
    if (!sessionCloudSync.isWorkerNode()) {
      const mergedWorkerVaults: Record<string, { workerUrl: string; updatedAt: number; sessions: Record<string, VaultSessionEntry> }> = {};
      for (const [wk, wv] of Object.entries(sessionCloudSync.getLastKnownWorkerVaults())) {
        if (wv?.sessions && Object.keys(wv.sessions).length > 0) {
          mergedWorkerVaults[wk] = wv;
        }
      }
      for (const [wk, wv] of Object.entries(botDb.getAllWorkerVaultBackups())) {
        if (wv?.sessions && Object.keys(wv.sessions).length > 0) {
          mergedWorkerVaults[wk] = wv;
        }
      }
      if (Object.keys(mergedWorkerVaults).length > 0) {
        workerVaults = mergedWorkerVaults;
      }
    }

    return {
      version: 1,
      updatedAt: Date.now(),
      ownerUrl: selfUrl,
      ownerAppName: process.env.HEROKU_APP_NAME || null,
      primaryPhone: primaryPhoneClean,
      knownWorkerUrls,
      sessions,
      workerVaults,
      botSettings: currentSettings,
      autoJoins: autoJoinsSnapshot,
      customCommands: cmdSnapshot.customCommands,
      deletedBuiltInCommands: cmdSnapshot.deletedBuiltInCommands,
      deletedCustomCommands: cmdSnapshot.deletedCustomCommands,
      deletedCategories: cmdSnapshot.deletedCategories,
      customCategories: cmdSnapshot.customCategories,
    };
  }

  /**
   * Waits for the initial startup Cloud Vault pull/restore to settle (with a bounded timeout)
   * so early admin reads or writes right after a Render redeploy never see or push factory defaults.
   */
  public isCloudVaultBootstrapSettled(): boolean {
    return (
      this.cloudVaultBootstrapSettled ||
      (!sessionCloudSync.isConfigured() && !isSupabaseVaultConfigured())
    );
  }

  private markFastStateBootstrapReady(): void {
    if (this.fastStateBootstrapSettled) return;
    this.fastStateBootstrapSettled = true;
    if (this.fastStateBootstrapResolve) {
      const resolveFn = this.fastStateBootstrapResolve;
      this.fastStateBootstrapResolve = null;
      resolveFn();
    }
  }

  public isFastStateBootstrapSettled(): boolean {
    const ghConfigured = isGitHubConfigSyncActive(botDb.getSettings(), process.env);
    return this.fastStateBootstrapSettled || this.cloudVaultBootstrapSettled || (!isSupabaseVaultConfigured() && !ghConfigured);
  }

  public async waitForFastStateBootstrap(timeoutMs = 3500): Promise<void> {
    const ghConfigured = isGitHubConfigSyncActive(botDb.getSettings(), process.env);
    if ((!isSupabaseVaultConfigured() && !ghConfigured) || this.fastStateBootstrapSettled || this.cloudVaultBootstrapSettled) {
      return;
    }
    try {
      await Promise.race([
        this.fastStateBootstrapPromise,
        this.cloudVaultBootstrapPromise,
        new Promise<void>((resolve) => {
          const t = setTimeout(resolve, Math.max(200, timeoutMs));
          if (t.unref) t.unref();
        }),
      ]);
    } catch {
      // Non-fatal
    }
  }

  public async waitForGitHubCommandsHydration(timeoutMs = 2500): Promise<void> {
    if (
      this.githubCommandsHydrateSettled &&
      !this.githubCommandsHydrateOk &&
      !this.isShuttingDown &&
      isGitHubCommandsSyncActive(botDb.getSettings(), process.env) &&
      Date.now() - this.lastGitHubCommandsHydrateAttemptAt > 30_000
    ) {
      this.githubCommandsHydrateSettled = false;
      this.githubCommandsHydratePromise = this.hydrateCommandsFromGitHubInBackground();
    }
    if (this.githubCommandsHydrateSettled) return;
    if (!this.githubCommandsHydratePromise) return;
    try {
      await Promise.race([
        this.githubCommandsHydratePromise,
        new Promise<void>((resolve) => {
          const t = setTimeout(resolve, Math.max(200, timeoutMs));
          if (t.unref) t.unref();
        }),
      ]);
    } catch {
      // Non-fatal
    }
  }

  private markSessionsBootstrapReady(): void {
    if (this.sessionsBootstrapSettled) return;
    this.sessionsBootstrapSettled = true;
    if (this.sessionsBootstrapResolve) {
      const resolveFn = this.sessionsBootstrapResolve;
      this.sessionsBootstrapResolve = null;
      resolveFn();
    }
  }

  public async waitForSessionsBootstrap(timeoutMs = 3500): Promise<void> {
    if (this.sessionsBootstrapSettled || this.cloudVaultBootstrapSettled) {
      return;
    }
    try {
      await Promise.race([
        this.sessionsBootstrapPromise,
        this.cloudVaultBootstrapPromise,
        new Promise<void>((resolve) => {
          const t = setTimeout(resolve, Math.max(200, timeoutMs));
          if (t.unref) t.unref();
        }),
      ]);
    } catch {
      // Non-fatal
    }
  }

  public async waitForCloudVaultBootstrap(timeoutMs = 5000): Promise<void> {
    if ((!sessionCloudSync.isConfigured() && !isSupabaseVaultConfigured()) || this.cloudVaultBootstrapSettled) {
      return;
    }
    try {
      await Promise.race([
        this.cloudVaultBootstrapPromise,
        new Promise<void>((resolve) => {
          const t = setTimeout(resolve, Math.max(200, timeoutMs));
          if (t.unref) t.unref();
        }),
      ]);
    } catch {
      // Non-fatal
    }
  }

  private buildSettingsVaultSnapshot(): SettingsVault {
    flushTenantSnapshotToDbNow();
    // When Supabase Hybrid Vault holds full creator logos/wallpapers, keep GitHub Settings Vault ultra-compact (<100KB)
    const allowLargePayload =
      !isSupabaseVaultConfigured() && sessionCloudSync.getProvider() !== 'custom-url';
    const currentSettings = botDb.getSettingsSnapshotForSettingsVault(allowLargePayload);
    const settingTimestamps = botDb.getSettingTimestamps();
    const selfUrl = keepAliveService.getStatus().renderUrl || currentSettings.render_url || null;
    const knownWorkerUrls = parseClusterWorkerUrls(
      currentSettings.cluster_worker_urls,
      selfUrl || undefined
    );
    return {
      version: 1,
      updatedAt: Date.now(),
      ownerUrl: selfUrl,
      ownerAppName: process.env.HEROKU_APP_NAME || null,
      knownWorkerUrls,
      botSettings: currentSettings,
      settingTimestamps,
    };
  }

  private getSupabaseNodeScope(): string {
    if (!sessionCloudSync.isWorkerNode()) return 'primary';
    const detectedOrigin = clusterBalancer.getDetectedSelfOrigin();
    const selfRenderUrl = !keepAliveService.isUsingFallbackDefaultUrl()
      ? keepAliveService.getStatus().renderUrl
      : '';
    const rawId =
      (!isPlaceholderUrl(detectedOrigin) ? detectedOrigin : '') ||
      (!isPlaceholderUrl(selfRenderUrl) ? selfRenderUrl : '') ||
      process.env.SESSION_CLOUD_NAMESPACE?.trim() ||
      process.env.HEROKU_APP_NAME?.trim() ||
      keepAliveService.getStatus().renderUrl ||
      'worker';
    return buildWorkerNodeScope(rawId);
  }

  public isLightweightSupabasePrimaryActive(): boolean {
    return isSupabaseVaultConfigured();
  }

  public async flushAllLocalSessionsToSupabaseNow(options?: { onlyDirty?: boolean }): Promise<number> {
    if (!isSupabaseVaultConfigured()) return 0;
    if (options?.onlyDirty && this.dirtyCloudSessionPhones.size === 0) {
      return 0;
    }
    const nowTs = Date.now();
    if (options?.onlyDirty && !this.supabaseSessionRetryBackoff.canAttempt('__batch__', nowTs, false)) {
      return 0;
    }
    const nodeScope = this.getSupabaseNodeScope();
    try {
      const localSessions = this.exportLocalVaultSessions();
      const entries = Object.values(localSessions).filter((entry) => {
        if (!options?.onlyDirty) return true;
        const clean = String(entry?.phone || '').replace(/\D/g, '');
        return Boolean(clean && this.dirtyCloudSessionPhones.has(clean));
      });
      if (entries.length === 0) return 0;
      const res = await supabaseVault.upsertSessionsBatch(nodeScope, entries);
      this.lastSupabaseSessionWriteFailed = res.failed > 0;
      if (res.failed === 0) {
        this.supabaseSessionRetryBackoff.recordSuccess('__batch__');
        for (const e of entries) {
          const clean = String(e?.phone || '').replace(/\D/g, '');
          if (clean) {
            this.dirtyCloudSessionPhones.delete(clean);
            this.sessionCloudSyncThrottle.markSynced(clean, nowTs);
            this.supabaseSessionRetryBackoff.recordSuccess(clean);
          }
        }
      } else {
        this.supabaseSessionRetryBackoff.recordFailure('__batch__', nowTs);
      }
      return res.synced;
    } catch {
      this.lastSupabaseSessionWriteFailed = true;
      this.supabaseSessionRetryBackoff.recordFailure('__batch__', nowTs);
      return 0;
    }
  }

  public async syncWorkerSessionsToSupabase(
    workerUrl: string,
    sessions: Record<string, VaultSessionEntry>,
    removedPhones?: string[]
  ): Promise<number> {
    if (!isSupabaseVaultConfigured() || !workerUrl) return 0;
    const workerNodeScope = buildWorkerNodeScope(workerUrl);
    let synced = 0;
    try {
      if (Array.isArray(removedPhones)) {
        for (const p of removedPhones) {
          const clean = String(p || '').replace(/\D/g, '');
          if (clean) {
            await supabaseVault.deleteSessionRow(workerNodeScope, clean).catch(() => false);
          }
        }
      }
      if (sessions && typeof sessions === 'object') {
        const validEntries: VaultSessionEntry[] = [];
        for (const [key, entry] of Object.entries(sessions)) {
          if (!entry?.files?.['creds.json']) continue;
          const cleanPhone = String(entry.phone || key).replace(/\D/g, '');
          if (!cleanPhone) continue;
          try {
            if (!this.isCredsPaired(JSON.parse(entry.files['creds.json']))) continue;
          } catch {
            continue;
          }
          validEntries.push({
            ...entry,
            phone: cleanPhone,
            userJid: entry.userJid || `${cleanPhone}@s.whatsapp.net`,
            updatedAt: Number(entry.updatedAt || Date.now()),
          });
        }
        if (validEntries.length > 0) {
          const res = await supabaseVault.upsertSessionsBatch(workerNodeScope, validEntries);
          synced = res.synced;
        }
      }
    } catch {}
    return synced;
  }

  public scheduleSupabaseBotStateSync(delayMs = 800): void {
    if (!isSupabaseVaultConfigured() || this.isShuttingDown || this.isApplyingVaultRestore) return;
    if (sessionCloudSync.isWorkerNode()) return;
    if (this.isFlushingSupabaseState) {
      this.supabaseStateDirtyAfterFlush = true;
      return;
    }
    if (this.supabaseStateSyncTimer) {
      clearTimeout(this.supabaseStateSyncTimer);
    }
    this.supabaseStateSyncTimer = setTimeout(() => {
      this.supabaseStateSyncTimer = null;
      void this.flushSupabaseBotStateNow();
    }, Math.max(100, delayMs));
    if (this.supabaseStateSyncTimer.unref) this.supabaseStateSyncTimer.unref();
  }

  public async syncClusterServersToSupabaseNow(options?: {
    workerUrls?: string[];
    strategy?: 'least_loaded' | 'fill_local_first';
    allowEmptyOverwrite?: boolean;
    removedUrls?: string[];
    timeoutMs?: number;
  }): Promise<boolean> {
    if (!isSupabaseVaultConfigured() || this.isShuttingDown || sessionCloudSync.isWorkerNode()) {
      return false;
    }
    this.hasPendingAdminMutation = true;
    this.supabaseDirtyServers = true;
    const doPush = async (): Promise<boolean> => {
      const curSettings = botDb.getSettings();
      const selfUrl = keepAliveService.getStatus().renderUrl || curSettings.render_url || '';
      const workerList = options?.workerUrls
        ? options.workerUrls
        : parseClusterWorkerUrls(curSettings.cluster_worker_urls, selfUrl || undefined);
      const strategy: 'least_loaded' | 'fill_local_first' =
        options?.strategy ||
        (curSettings.cluster_load_balancer_strategy === 'fill_local_first'
          ? 'fill_local_first'
          : 'least_loaded');
      const res = await supabaseVault.pushClusterServers(
        {
          workerUrls: workerList,
          strategy,
          primaryUrl: selfUrl,
          explicitEmpty: Boolean(options?.allowEmptyOverwrite && workerList.length === 0),
          updatedAt: Date.now(),
        },
        {
          allowEmptyOverwrite: Boolean(options?.allowEmptyOverwrite),
          explicitlyRemovedUrls: options?.removedUrls,
        }
      );
      if (res.ok) {
        this.supabaseDirtyServers = false;
        this.supabaseServersPullVerified = true;
        this.supabaseServersExplicitEmpty = Boolean(res.mergedState.explicitEmpty);
        const requestedKey = workerList
          .map((u) => normalizeClusterUrlKey(u))
          .filter(Boolean)
          .sort()
          .join('|');
        const mergedKey = res.mergedState.workerUrls
          .map((u) => normalizeClusterUrlKey(u))
          .filter(Boolean)
          .sort()
          .join('|');
        if (mergedKey !== requestedKey) {
          if (res.mergedState.workerUrls.length > 0) {
            clusterBalancer.recordKnownPeerUrls(res.mergedState.workerUrls);
          }
          botDb.updateSetting('cluster_worker_urls', res.mergedState.workerUrls.join('\n'), {
            timestamp: res.mergedState.updatedAt || Date.now(),
          });
        }
        if (res.mergedState.strategy && res.mergedState.strategy !== strategy) {
          botDb.updateSetting('cluster_load_balancer_strategy', res.mergedState.strategy, {
            timestamp: res.mergedState.updatedAt || Date.now(),
          });
        }
      }
      return Boolean(res.ok);
    };
    const ok = await Promise.race([
      doPush().catch(() => false),
      new Promise<boolean>((resolve) => {
        const t = setTimeout(() => resolve(false), Math.max(800, options?.timeoutMs ?? 5000));
        if (t.unref) t.unref();
      }),
    ]);
    if (!ok) {
      this.scheduleSupabaseSync(1000, {
        syncAccounts: false,
        syncServers: true,
        allowEmptyServers: options?.allowEmptyOverwrite,
        removedUrls: options?.removedUrls,
      });
    }
    return ok;
  }

  public async ensureSupabaseStateHydrated(options?: {
    includeServers?: boolean;
    includeSettings?: boolean;
    force?: boolean;
    timeoutMs?: number;
  }): Promise<boolean> {
    const sbConfigured = isSupabaseVaultConfigured();
    const ghConfigured = isGitHubConfigSyncActive(botDb.getSettings(), process.env);
    if ((!sbConfigured && !ghConfigured) || this.isShuttingDown || sessionCloudSync.isWorkerNode()) {
      return true;
    }
    const wantServers = options?.includeServers !== false;
    const wantSettings = options?.includeSettings !== false;
    const curSettings = botDb.getSettings();
    const selfUrl = keepAliveService.getStatus().renderUrl || curSettings.render_url || '';
    const hasLocalWorkers =
      parseClusterWorkerUrls(curSettings.cluster_worker_urls, selfUrl || undefined).length > 0;
    const needServers =
      wantServers &&
      (!this.supabaseServersPullVerified || (!hasLocalWorkers && !this.supabaseServersExplicitEmpty));
    const needSettings = wantSettings && !this.supabaseStatePullVerified;
    if (!options?.force && !needServers && !needSettings) {
      return true;
    }
    if (!options?.force && this.inFlightLazyStatePull) {
      return this.inFlightLazyStatePull;
    }
    const now = Date.now();
    // Lightweight cooldown prevents repeated admin refreshes from hammering a waking Supabase DB
    if (!options?.force && now - this.lastLazyStatePullAt < 10_000) {
      return false;
    }
    this.lastLazyStatePullAt = now;

    const runPull = async (): Promise<boolean> => {
      const pullServers = Boolean(options?.force ? wantServers : needServers);
      const pullSettings = Boolean(options?.force ? wantSettings : needSettings);
      const ghActive = isGitHubConfigSyncActive(botDb.getSettings(), process.env);
      const ghRes = ghActive
        ? await pullBotConfigFromGitHub(botDb.getSettings(), process.env, options?.timeoutMs ?? 3500).catch(
            () => null
          )
        : null;
      const ghCoveredSettings = Boolean(ghRes?.ok && ghRes.settings);
      const ghCoveredServers = Boolean(ghRes?.ok && ghRes.servers);

      const [sbSrv, sbBotState] = await Promise.all([
        sbConfigured && pullServers && !ghCoveredServers
          ? supabaseVault.pullClusterServers().catch(() => null)
          : Promise.resolve(null),
        sbConfigured && pullSettings && !ghCoveredSettings
          ? supabaseVault.pullAllBotStateRows().catch(() => null)
          : Promise.resolve(null),
      ]);

      let changed = false;
      this.isApplyingVaultRestore = true;
      try {
        if (ghRes?.settings) {
          const appliedGh = botDb.restoreSettingsSnapshot(ghRes.settings.botSettings, {
            settingTimestamps: ghRes.settings.settingTimestamps,
            allowUntimestampedOverwrite: false,
          });
          if (appliedGh > 0) changed = true;
          this.supabaseStatePullVerified = true;
        } else if (!sbConfigured && ghRes?.ok && pullSettings) {
          this.supabaseStatePullVerified = true;
        }
        if (ghRes?.servers) {
          const ghUrls = parseClusterWorkerUrls(ghRes.servers.workers.join('\n'), selfUrl || undefined);
          if (ghUrls.length > 0 || ghRes.servers.explicitEmpty) {
            if (ghUrls.length > 0) clusterBalancer.recordKnownPeerUrls(ghUrls);
            botDb.updateSetting('cluster_worker_urls', ghUrls.join('\n'), {
              timestamp: ghRes.servers.updatedAt || Date.now(),
            });
            botDb.updateSetting('cluster_load_balancer_strategy', ghRes.servers.strategy, {
              timestamp: ghRes.servers.updatedAt || Date.now(),
            });
            botDb.updateSetting('heroku_defaults_seeded_v1', 'true', {
              timestamp: ghRes.servers.updatedAt || Date.now(),
            });
            this.supabaseServersPullVerified = true;
            this.supabaseServersExplicitEmpty = Boolean(ghRes.servers.explicitEmpty);
            changed = true;
          }
        }
        if (sbBotState?.ok) {
          this.supabaseStatePullVerified = true;
          if (sbBotState.botSettings?.botSettings && typeof sbBotState.botSettings.botSettings === 'object') {
            const copy: Record<string, string> = { ...sbBotState.botSettings.botSettings };
            delete copy[MULTI_TENANT_SNAPSHOT_SETTING_KEY];
            const applied = botDb.restoreSettingsSnapshot(copy, {
              settingTimestamps: sbBotState.botSettings.settingTimestamps,
              allowUntimestampedOverwrite: false,
            });
            if (applied > 0) changed = true;
          }
          if (sbBotState.autoJoins?.autoJoins?.length) {
            try {
              botDb.restoreAutoJoinPersistenceSnapshot(sbBotState.autoJoins.autoJoins);
            } catch {}
          }
          if (sbBotState.commands) {
            try {
              botDb.restoreCommandPersistenceSnapshot({
                customCommands: sbBotState.commands.customCommands,
                deletedBuiltInCommands: sbBotState.commands.deletedBuiltInCommands,
                deletedCustomCommands: sbBotState.commands.deletedCustomCommands,
                deletedCategories: sbBotState.commands.deletedCategories,
                customCategories: sbBotState.commands.customCategories,
              });
            } catch {}
          }
        }

        if (pullServers && (sbSrv?.ok || sbBotState?.ok)) {
          if (sbSrv?.ok) {
            this.supabaseServersPullVerified = true;
            this.supabaseServersExplicitEmpty = Boolean(sbSrv.state?.explicitEmpty);
          }
          const latestSettings = botDb.getSettings();
          const localUrls = parseClusterWorkerUrls(latestSettings.cluster_worker_urls, selfUrl || undefined);
          const candidateUrls = new Set<string>(
            localUrls.map((u) => normalizeWorkerBaseUrl(u)).filter(Boolean)
          );
          if (!sbSrv?.state?.explicitEmpty) {
            for (const u of sbBotState?.botSettings?.knownWorkerUrls || []) {
              const clean = normalizeWorkerBaseUrl(u);
              if (clean) candidateUrls.add(clean);
            }
            for (const u of parseClusterWorkerUrls(
              sbBotState?.botSettings?.botSettings?.cluster_worker_urls,
              selfUrl || undefined
            )) {
              const clean = normalizeWorkerBaseUrl(u);
              if (clean) candidateUrls.add(clean);
            }
          }
          const mergedSrv = mergeClusterServerStates(
            {
              workerUrls: Array.from(candidateUrls),
              strategy:
                latestSettings.cluster_load_balancer_strategy === 'fill_local_first'
                  ? 'fill_local_first'
                  : 'least_loaded',
              primaryUrl: selfUrl,
              updatedAt: botDb.getSettingTimestamps().cluster_worker_urls || 0,
            },
            sbSrv?.state || null,
            { allowEmptyOverwrite: Boolean(sbSrv?.state?.explicitEmpty) }
          );
          const prevKey = localUrls
            .map((u) => normalizeClusterUrlKey(u))
            .filter(Boolean)
            .sort()
            .join('|');
          const nextKey = mergedSrv.workerUrls
            .map((u) => normalizeClusterUrlKey(u))
            .filter(Boolean)
            .sort()
            .join('|');
          if (nextKey !== prevKey && (mergedSrv.workerUrls.length > 0 || sbSrv?.state?.explicitEmpty)) {
            if (mergedSrv.workerUrls.length > 0) {
              clusterBalancer.recordKnownPeerUrls(mergedSrv.workerUrls);
            }
            botDb.updateSetting('cluster_worker_urls', mergedSrv.workerUrls.join('\n'), {
              timestamp: mergedSrv.updatedAt || Date.now(),
            });
            changed = true;
          }
          if (
            mergedSrv.strategy &&
            mergedSrv.strategy !== latestSettings.cluster_load_balancer_strategy &&
            (mergedSrv.workerUrls.length > 0 || sbSrv?.state)
          ) {
            botDb.updateSetting('cluster_load_balancer_strategy', mergedSrv.strategy, {
              timestamp: mergedSrv.updatedAt || Date.now(),
            });
            changed = true;
          }
        }
      } finally {
        this.isApplyingVaultRestore = false;
      }

      if (changed) {
        invalidateMenuImageCache();
        reloadRuntimeDatabaseFromBridge();
        try {
          keepAliveService.reloadFromDb();
        } catch {}
      }
      return Boolean((!pullServers || sbSrv?.ok || sbBotState?.ok) && (!pullSettings || sbBotState?.ok));
    };

    const bounded = Promise.race([
      runPull().catch(() => false),
      new Promise<boolean>((resolve) => {
        const t = setTimeout(() => resolve(false), Math.max(800, options?.timeoutMs ?? 3500));
        if (t.unref) t.unref();
      }),
    ]).finally(() => {
      if (this.inFlightLazyStatePull === bounded) {
        this.inFlightLazyStatePull = null;
      }
    });
    this.inFlightLazyStatePull = bounded;
    return bounded;
  }

  public markGitHubCommandSyncFailure(failed = true): void {
    this.hasUnsyncedGitHubCommands = Boolean(failed);
  }

  public async flushSupabaseBotStateNow(options?: {
    skipGitHubSettingsPush?: boolean;
    pushSettingsToGitHub?: boolean;
  }): Promise<boolean> {
    if (!isSupabaseVaultConfigured() || this.isApplyingVaultRestore || sessionCloudSync.isWorkerNode()) {
      return false;
    }
    if (!this.isShuttingDown) {
      await this.waitForFastStateBootstrap(3500);
    }
    if (!this.fastStateBootstrapSettled && !this.cloudVaultBootstrapSettled && !this.isResetting) {
      this.lastSupabaseStateWriteFailed = true;
      if (!this.isShuttingDown) {
        this.scheduleSupabaseBotStateSync(1200);
      }
      return false;
    }
    if (this.isFlushingSupabaseState) {
      this.supabaseStateDirtyAfterFlush = true;
      if (this.activeSupabaseStateFlushPromise) {
        try {
          await this.activeSupabaseStateFlushPromise;
        } catch {}
      }
      if (this.isFlushingSupabaseState || this.isShuttingDown) {
        return false;
      }
    }

    this.isFlushingSupabaseState = true;
    this.supabaseStateDirtyAfterFlush = false;

    const runStateFlush = async (): Promise<boolean> => {
      try {
        // Anti-wipe guard: if startup pull of bot state failed, verify & merge remote state BEFORE pushing
        if (!this.supabaseStatePullVerified && !this.isResetting) {
          const prePull = await supabaseVault.pullAllBotStateRows().catch(() => null);
          if (!prePull?.ok) {
            this.lastSupabaseStateWriteFailed = true;
            return false;
          }
          if (prePull.botSettings?.botSettings) {
            botDb.restoreSettingsSnapshot(prePull.botSettings.botSettings, {
              settingTimestamps: prePull.botSettings.settingTimestamps,
              allowUntimestampedOverwrite: false,
            });
          }
          if (prePull.commands) {
            botDb.restoreCommandPersistenceSnapshot({
              customCommands: prePull.commands.customCommands,
              deletedBuiltInCommands: prePull.commands.deletedBuiltInCommands,
              deletedCustomCommands: prePull.commands.deletedCustomCommands,
              deletedCategories: prePull.commands.deletedCategories,
              customCategories: prePull.commands.customCategories,
            });
          }
          if (prePull.autoJoins?.autoJoins?.length) {
            botDb.restoreAutoJoinPersistenceSnapshot(prePull.autoJoins.autoJoins);
          }
          this.supabaseStatePullVerified = true;
        }

        const settingsSnap = this.buildSettingsVaultSnapshot();
        const leanSettings = { ...settingsSnap.botSettings };
        delete leanSettings[MULTI_TENANT_SNAPSHOT_SETTING_KEY];
        const cmdSnap = botDb.getCommandPersistenceSnapshot();
        const commandsInGitHubOnly = isGitHubCommandsSyncActive(botDb.getSettings(), process.env);
        const autoJoins = botDb.getAutoJoinPersistenceSnapshot();

        // Only push bot settings to GitHub when explicitly requested by an admin action —
        // NEVER from background group-store/pairing/retry timers, otherwise commits to `main`
        // can trigger continuous Heroku auto-deploy restart loops.
        // Always persist bot_settings to Supabase unless the caller explicitly pushed to GitHub.
        let ghSettingsOk = false;
        if (commandsInGitHubOnly && options?.pushSettingsToGitHub && !options?.skipGitHubSettingsPush) {
          const ghRes = await pushBotSettingsToGitHub(botDb.getSettings(), botDb.getSettingTimestamps(), {
            env: process.env,
            timeoutMs: 6000,
          }).catch(() => null);
          ghSettingsOk = Boolean(ghRes?.synced);
        }

        const shouldSyncCommandsToSupabase =
          !commandsInGitHubOnly || this.hasUnsyncedGitHubCommands;

        const [ok1, ok2, ok3] = await Promise.all([
          ghSettingsOk
            ? Promise.resolve(true)
            : supabaseVault.upsertBotStateRow('bot_settings', {
                botSettings: leanSettings,
                settingTimestamps: settingsSnap.settingTimestamps,
                ownerUrl: settingsSnap.ownerUrl || null,
                ownerAppName: settingsSnap.ownerAppName || null,
                knownWorkerUrls: settingsSnap.knownWorkerUrls || [],
                updatedAt: Date.now(),
              }),
          shouldSyncCommandsToSupabase
            ? supabaseVault.upsertBotStateRow('commands_snapshot', {
                customCommands: cmdSnap.customCommands,
                deletedBuiltInCommands: cmdSnap.deletedBuiltInCommands,
                deletedCustomCommands: cmdSnap.deletedCustomCommands,
                deletedCategories: cmdSnap.deletedCategories,
                customCategories: cmdSnap.customCategories,
                updatedAt: Date.now(),
              })
            : Promise.resolve(true),
          supabaseVault.upsertBotStateRow('auto_joins', {
            autoJoins,
            updatedAt: Date.now(),
          }),
        ]);
        const allOk = Boolean(ok1 && ok2 && ok3);
        this.lastSupabaseStateWriteFailed = !allOk;
        if (allOk) {
          this.hasPendingAdminMutation = false;
          this.supabaseStateRetryBackoff.recordSuccess('bot_state');
        } else {
          this.supabaseStateRetryBackoff.recordFailure('bot_state', Date.now());
        }
        return allOk;
      } catch {
        this.lastSupabaseStateWriteFailed = true;
        this.supabaseStateRetryBackoff.recordFailure('bot_state', Date.now());
        return false;
      } finally {
        this.isFlushingSupabaseState = false;
        this.activeSupabaseStateFlushPromise = null;
        if (this.supabaseStateDirtyAfterFlush && !this.isShuttingDown) {
          this.supabaseStateDirtyAfterFlush = false;
          const retryDelay = this.lastSupabaseStateWriteFailed
            ? Math.max(5_000, this.supabaseStateRetryBackoff.getDelayMs('bot_state'))
            : 600;
          if (!this.lastSupabaseStateWriteFailed || !this.supabaseStateRetryBackoff.isExhausted('bot_state')) {
            this.scheduleSupabaseBotStateSync(retryDelay);
          }
        }
      }
    };

    const p = runStateFlush();
    this.activeSupabaseStateFlushPromise = p;
    return await p;
  }

  /**
   * Immediately persists custom/built-in commands & categories to Supabase (`commands_snapshot`)
   * without blocking behind session uploads or aborting on bootstrap settlement.
   */
  public async hydrateCommandsFromGitHubInBackground(): Promise<number> {
    if (this.isShuttingDown) {
      this.githubCommandsHydrateSettled = true;
      return 0;
    }
    if (this.githubCommandsHydratePromise && !this.githubCommandsHydrateSettled) {
      return await this.githubCommandsHydratePromise;
    }
    this.lastGitHubCommandsHydrateAttemptAt = Date.now();
    const task = (async (): Promise<number> => {
      try {
        const deletedSet = new Set(
          (botDb.getCommandPersistenceSnapshot().deletedCustomCommands || []).map((d) =>
            String(d?.name || '').trim().toLowerCase()
          )
        );
        let syncedLocal = 0;

        const registerCommandModule = (relPath: string, content: string, forceUpdate: boolean) => {
          if (!content || !content.trim()) return;
          const meta = parseCommandHeaderMetadata(content, relPath);
          if (deletedSet.has(meta.name.toLowerCase())) return;
          const isCustomOverride = forceUpdate || meta.isCustomTagged;
          const existing = botDb.getCommandByName(meta.name);
          if (existing) {
            const needsUpgrade =
              existing.is_js !== 1 ||
              existing.source_code !== content ||
              (meta.isCustomTagged && (existing.enabled === 1) !== meta.enabled);
            if (isCustomOverride && needsUpgrade) {
              reloadFolderCommandFile(relPath);
              botDb.updateCommand(existing.id, {
                description: meta.description || existing.description,
                category: meta.category || existing.category,
                aliases: meta.aliases || existing.aliases,
                enabled: meta.isCustomTagged ? meta.enabled : existing.enabled === 1,
                source_code: content,
                file_name: meta.fileName,
                is_js: true,
                last_loaded_at: Date.now(),
                last_error: null,
              });
              syncedLocal++;
            }
          } else if (isCustomOverride) {
            reloadFolderCommandFile(relPath);
            try {
              botDb.createCommand({
                name: meta.name,
                description: meta.description,
                category: meta.category,
                response: `Command .${meta.name} executed.`,
                aliases: meta.aliases,
                enabled: meta.enabled,
                source_code: content,
                file_name: meta.fileName,
                is_js: true,
                last_loaded_at: Date.now(),
                last_error: null,
              });
              syncedLocal++;
            } catch {}
          }
        };

        // 1. Always restore local @ali-custom-meta tagged custom commands first (<5ms, zero network)
        const localCustomFiles = scanLocalCustomCommandFiles(process.cwd());
        for (const lf of localCustomFiles) {
          registerCommandModule(lf.relPath, lf.content, true);
        }

        // 2. Pull any missing/updated commands directly from GitHub commands/ if configured
        const settings = botDb.getSettings();
        if (!isGitHubCommandsSyncActive(settings, process.env)) {
          this.githubCommandsHydrateOk = true;
          return syncedLocal;
        }

        const res = await hydrateCommandsFromGitHubRepo({
          settings,
          env: process.env,
          timeoutMs: 12_000,
          maxDownloads: 250,
        });
        if (!res.ok) {
          this.githubCommandsHydrateOk = false;
          // Schedule one delayed retry so temporary GitHub blips after restart never leave commands missing
          const retryT = setTimeout(() => {
            if (!this.isShuttingDown && !this.githubCommandsHydrateOk) {
              this.githubCommandsHydrateSettled = false;
              this.githubCommandsHydratePromise = this.hydrateCommandsFromGitHubInBackground();
            }
          }, 20_000);
          if (retryT.unref) retryT.unref();
          return syncedLocal;
        }

        this.githubCommandsHydrateOk = true;
        for (const file of res.hydratedFiles) {
          registerCommandModule(file.relPath, file.content, true);
        }

        // Also ensure SHA-matched @ali-custom-meta tagged commands on disk are registered even if overriding a built-in stub
        const rootDir = process.cwd();
        const commandsBase = path.resolve(rootDir, 'commands');
        for (const relPath of res.localMatchedPaths || []) {
          try {
            const absPath = path.resolve(rootDir, relPath);
            if (!absPath.startsWith(commandsBase + path.sep) || !fs.existsSync(absPath)) continue;
            const diskContent = fs.readFileSync(absPath, 'utf8');
            if (!diskContent.includes('@ali-custom-meta')) continue;
            registerCommandModule(relPath, diskContent, false);
          } catch {}
        }

        if (res.hydratedCount > 0 || syncedLocal > 0) {
          console.log(
            `[GitHubCommands] Hydrated ${res.hydratedCount} downloaded / ${syncedLocal} registered command file(s) from ${res.repo} (${res.branch})`
          );
        }
        return syncedLocal;
      } catch (err: any) {
        this.githubCommandsHydrateOk = false;
        console.warn(`[GitHubCommands] Startup hydrate skipped: ${err?.message || err}`);
        return 0;
      } finally {
        this.githubCommandsHydrateSettled = true;
      }
    })();
    this.githubCommandsHydratePromise = task;
    return await task;
  }

  public async syncCommandsToSupabaseNow(
    timeoutMs = 5000,
    options?: { forceSupabaseFallback?: boolean }
  ): Promise<boolean> {
    if (!isSupabaseVaultConfigured() || this.isShuttingDown || sessionCloudSync.isWorkerNode()) {
      return false;
    }
    if (
      !options?.forceSupabaseFallback &&
      isGitHubCommandsSyncActive(botDb.getSettings(), process.env)
    ) {
      return false;
    }
    this.hasPendingAdminMutation = true;
    const doSync = async (): Promise<boolean> => {
      if (!this.cloudVaultBootstrapSettled && !this.isShuttingDown) {
        await this.waitForCloudVaultBootstrap(1200).catch(() => {});
      }
      const cmdSnap = botDb.getCommandPersistenceSnapshot();
      const ok = await supabaseVault
        .upsertBotStateRow('commands_snapshot', {
          customCommands: cmdSnap.customCommands,
          deletedBuiltInCommands: cmdSnap.deletedBuiltInCommands,
          deletedCustomCommands: cmdSnap.deletedCustomCommands,
          deletedCategories: cmdSnap.deletedCategories,
          customCategories: cmdSnap.customCategories,
          updatedAt: Date.now(),
        })
        .catch(() => false);
      if (!ok) {
        this.lastSupabaseStateWriteFailed = true;
        this.scheduleSupabaseBotStateSync(800);
      }
      return Boolean(ok);
    };
    const ok = await Promise.race([
      doSync(),
      new Promise<boolean>((resolve) => {
        const t = setTimeout(() => resolve(false), Math.max(500, timeoutMs));
        if (t.unref) t.unref();
      }),
    ]);
    if (!ok) {
      this.scheduleSupabaseBotStateSync(800);
    }
    return ok;
  }

  private async migrateLocalSessionsAndStateToSupabaseAsync(): Promise<void> {
    if (!isSupabaseVaultConfigured() || this.isShuttingDown) return;
    const nodeScope = this.getSupabaseNodeScope();
    let migratedSessions = 0;
    let migratedWorkers = 0;
    let migratedWorkerSessions = 0;
    try {
      const localSessions = this.exportLocalVaultSessions();
      const localEntries = Object.values(localSessions);
      if (localEntries.length > 0) {
        const batchRes = await supabaseVault.upsertSessionsBatch(nodeScope, localEntries).catch(() => ({ synced: 0, failed: 0 }));
        migratedSessions = batchRes.synced;
      }
      let botStateOk = false;
      if (!sessionCloudSync.isWorkerNode()) {
        const allWorkerVaults = botDb.getAllWorkerVaultBackups();
        for (const [wk, wv] of Object.entries(allWorkerVaults)) {
          if (this.isShuttingDown) break;
          const workerUrl = wv?.workerUrl || wk;
          if (!workerUrl || !wv?.sessions || Object.keys(wv.sessions).length === 0) continue;
          const count = await this.syncWorkerSessionsToSupabase(workerUrl, wv.sessions);
          if (count > 0) {
            migratedWorkers++;
            migratedWorkerSessions += count;
          }
        }
        botStateOk = await this.flushSupabaseBotStateNow().catch(() => false);
        if (botStateOk || migratedSessions > 0 || migratedWorkerSessions > 0) {
          const now = Date.now();
          await supabaseVault
            .upsertBotStateRow('migration_state', {
              githubVaultMigratedV1: true,
              migratedAt: now,
              sessionCount: migratedSessions + migratedWorkerSessions,
              workerCount: migratedWorkers,
              updatedAt: now,
            })
            .catch(() => false);
        }
      }
      if (migratedSessions > 0 || migratedWorkerSessions > 0) {
        this.addLog(
          `⚡ Synced ${migratedSessions} local + ${migratedWorkerSessions} worker session(s) & bot state to Supabase Permanent Store.`,
          'success'
        );
      }
    } catch {}
  }

  public scheduleSettingsVaultSync(delayMs = 500): void {
    if (this.isShuttingDown || this.isApplyingVaultRestore) return;
    this.hasPendingAdminMutation = true;
    if (isSupabaseVaultConfigured() && !sessionCloudSync.isWorkerNode()) {
      this.scheduleSupabaseBotStateSync(Math.max(250, delayMs));
    }
  }

  public async flushSettingsVaultNow(): Promise<boolean> {
    if (this.isApplyingVaultRestore) return false;
    if (!isSupabaseVaultConfigured() || sessionCloudSync.isWorkerNode()) return false;
    return await this.flushSupabaseBotStateNow().catch(() => false);
  }

  public scheduleSupabaseSync(
    delayMs = 500,
    options?: {
      syncAccounts?: boolean;
      syncServers?: boolean;
      allowDeletion?: boolean;
      allowEmptyServers?: boolean;
      removedUrls?: string[];
    }
  ): void {
    if (!isSupabaseVaultConfigured() || this.isShuttingDown || this.isApplyingVaultRestore) return;
    if (options?.syncAccounts !== false) this.supabaseDirtyAccounts = true;
    if (options?.syncServers !== false) this.supabaseDirtyServers = true;
    if (options?.allowDeletion) this.supabaseAllowDeletion = true;
    if (options?.allowEmptyServers) this.supabaseAllowEmptyServers = true;
    if (options?.removedUrls) {
      for (const u of options.removedUrls) {
        if (u) this.supabaseRemovedServerUrls.add(u);
      }
    }

    if (this.isFlushingSupabase) {
      this.supabaseDirtyAfterFlush = true;
      return;
    }
    if (this.supabaseSyncTimer) {
      clearTimeout(this.supabaseSyncTimer);
    }
    this.supabaseSyncTimer = setTimeout(() => {
      this.supabaseSyncTimer = null;
      void this.flushSupabaseSyncNow();
    }, Math.max(50, delayMs));
    if (this.supabaseSyncTimer.unref) this.supabaseSyncTimer.unref();
  }

  public async flushSupabaseSyncNow(options?: {
    syncAccounts?: boolean;
    syncServers?: boolean;
    allowDeletion?: boolean;
    allowEmptyServers?: boolean;
    removedUrls?: string[];
  }): Promise<boolean> {
    if (!isSupabaseVaultConfigured() || this.isApplyingVaultRestore) return false;
    if (!this.isShuttingDown) {
      await this.waitForCloudVaultBootstrap(5000);
    }
    if (!this.cloudVaultBootstrapSettled && !this.isResetting) {
      return false;
    }

    if (options?.syncAccounts !== false) this.supabaseDirtyAccounts = true;
    if (options?.syncServers !== false) this.supabaseDirtyServers = true;
    if (options?.allowDeletion) this.supabaseAllowDeletion = true;
    if (options?.allowEmptyServers) this.supabaseAllowEmptyServers = true;
    if (options?.removedUrls) {
      for (const u of options.removedUrls) {
        if (u) this.supabaseRemovedServerUrls.add(u);
      }
    }

    if (this.isFlushingSupabase) {
      this.supabaseDirtyAfterFlush = true;
      if (this.activeSupabaseFlushPromise) {
        try {
          await this.activeSupabaseFlushPromise;
        } catch {}
      }
      if (this.isFlushingSupabase) return false;
    }

    this.isFlushingSupabase = true;
    this.supabaseDirtyAfterFlush = false;

    const runSupabaseFlush = (): Promise<boolean> =>
      this.enqueueHeavyCloudSync(async () => {
        const doAccounts = this.supabaseDirtyAccounts;
        const doServers = this.supabaseDirtyServers;
        const allowDel = this.supabaseAllowDeletion;
        const allowEmptySrv = this.supabaseAllowEmptyServers;
        const removedSrvUrls = Array.from(this.supabaseRemovedServerUrls);

        this.supabaseDirtyAccounts = false;
        this.supabaseDirtyServers = false;
        this.supabaseAllowDeletion = false;
        this.supabaseAllowEmptyServers = false;
        this.supabaseRemovedServerUrls.clear();

        let allOk = true;
        try {
          if (clusterBalancer.getHardwareProfile().isLowRam512MbTier) {
            this.checkAndRelieveMemoryPressure();
          }
          const curSettings = botDb.getSettings();
          const selfUrl = keepAliveService.getStatus().renderUrl || curSettings.render_url || '';

          if (doAccounts && !sessionCloudSync.isWorkerNode()) {
            flushTenantSnapshotToDbNow();
            let snapJson: string | null =
              botDb.getSetting(MULTI_TENANT_SNAPSHOT_SETTING_KEY) ||
              tenantPlatform.exportPlatformSnapshotJson();
            let hasTombstones = allowDel || tenantPlatform.didExplicitlyClearAllTenants();
            if (!hasTombstones && snapJson) {
              try {
                const parsed = JSON.parse(snapJson);
                if (Array.isArray(parsed?.deletedUserIds) && parsed.deletedUserIds.length > 0) {
                  hasTombstones = true;
                }
              } catch {}
            }
            const localCount = countTenantUsersInSnapshot(snapJson);
            const res = await supabaseVault.pushBotAccounts(snapJson, {
              allowDeletion: hasTombstones,
              writerNode: process.env.HEROKU_APP_NAME || selfUrl || 'primary',
            });
            snapJson = null;
            if (!res.ok) {
              allOk = false;
            } else if (res.mergedSnapshotJson) {
              if (res.userCount > localCount) {
                botDb.updateSetting(MULTI_TENANT_SNAPSHOT_SETTING_KEY, res.mergedSnapshotJson, {
                  timestamp: Date.now(),
                });
                tenantPlatform.restorePlatformSnapshotJson(res.mergedSnapshotJson);
              }
              markTenantSnapshotClean();
            }
          }

          if (doServers && !sessionCloudSync.isWorkerNode()) {
            const workerList = parseClusterWorkerUrls(curSettings.cluster_worker_urls, selfUrl || undefined);
            const res = await supabaseVault.pushClusterServers(
              {
                workerUrls: workerList,
                strategy:
                  curSettings.cluster_load_balancer_strategy === 'fill_local_first'
                    ? 'fill_local_first'
                    : 'least_loaded',
                primaryUrl: selfUrl,
                explicitEmpty: allowEmptySrv && workerList.length === 0,
                updatedAt: Date.now(),
              },
              {
                allowEmptyOverwrite: allowEmptySrv,
                explicitlyRemovedUrls: removedSrvUrls,
              }
            );
            if (!res.ok) {
              allOk = false;
            }
          }
          return allOk;
        } catch {
          return false;
        } finally {
          this.isFlushingSupabase = false;
          this.activeSupabaseFlushPromise = null;
          botDb.shrinkMemory(false);
          if (typeof (globalThis as any).gc === 'function') {
            try {
              (globalThis as any).gc();
            } catch {}
          }
          if (this.supabaseDirtyAfterFlush && !this.isShuttingDown) {
            this.supabaseDirtyAfterFlush = false;
            this.scheduleSupabaseSync(500);
          }
        }
      });

    const p = runSupabaseFlush();
    this.activeSupabaseFlushPromise = p;
    return await p;
  }

  /**
   * Immediately flushes admin mutations (settings, auto-join channels/groups, menu image, commands,
   * Bot Creator accounts & cluster worker servers) to Supabase Permanent Storage with a bounded wait.
   */
  public async syncAdminStateToCloudVault(
    timeoutMs = 12000,
    options?: { skipGitHubSettingsPush?: boolean }
  ): Promise<boolean> {
    if (!isSupabaseVaultConfigured() || this.isShuttingDown) {
      return false;
    }
    this.hasPendingAdminMutation = true;
    if (this.settingsSyncTimer) {
      clearTimeout(this.settingsSyncTimer);
      this.settingsSyncTimer = null;
    }
    if (this.cloudSyncTimer) {
      clearTimeout(this.cloudSyncTimer);
      this.cloudSyncTimer = null;
      this.cloudSyncTargetAt = 0;
    }
    if (this.supabaseSyncTimer) {
      clearTimeout(this.supabaseSyncTimer);
      this.supabaseSyncTimer = null;
    }
    if (this.supabaseStateSyncTimer) {
      clearTimeout(this.supabaseStateSyncTimer);
      this.supabaseStateSyncTimer = null;
    }
    try {
      const runSequentialSync = async (): Promise<boolean> => {
        // Flush only dirty/relevant state FIRST so saving settings NEVER triggers unnecessary
        // account snapshots or cluster server rewrites.
        let sbStateOk = true;
        let sbServersOk = true;
        if (!sessionCloudSync.isWorkerNode()) {
          const tasks: Promise<boolean>[] = [this.flushSupabaseBotStateNow(options).catch(() => false)];
          if (this.supabaseDirtyServers) {
            tasks.push(this.syncClusterServersToSupabaseNow({ timeoutMs: 5000 }).catch(() => false));
          }
          const results = await Promise.all(tasks);
          sbStateOk = results[0];
          sbServersOk = results.length > 1 ? results[1] : true;
        }
        const sbAccountsOk =
          !sessionCloudSync.isWorkerNode() && this.supabaseDirtyAccounts
            ? await this.flushSupabaseSyncNow({
                syncAccounts: true,
                syncServers: false,
              }).catch(() => false)
            : true;
        const sbSessionsCount =
          this.dirtyCloudSessionPhones.size > 0
            ? await this.flushAllLocalSessionsToSupabaseNow({ onlyDirty: true }).catch(() => 0)
            : 0;
        return Boolean((sbStateOk && sbServersOk && sbAccountsOk) || sbSessionsCount > 0);
      };
      const ok = await Promise.race([
        runSequentialSync(),
        new Promise<boolean>((resolve) => {
          const t = setTimeout(() => resolve(false), Math.max(500, timeoutMs));
          if (t.unref) t.unref();
        }),
      ]);
      if (!ok || this.lastSupabaseStateWriteFailed || this.lastSupabaseSessionWriteFailed) {
        if (!this.supabaseStateRetryBackoff.isExhausted('bot_state')) {
          const retryDelay = Math.max(5_000, this.supabaseStateRetryBackoff.getDelayMs('bot_state'));
          this.scheduleSupabaseBotStateSync(retryDelay);
          if (this.supabaseDirtyAccounts || this.supabaseDirtyServers) {
            this.scheduleSupabaseSync(retryDelay, {
              syncAccounts: this.supabaseDirtyAccounts,
              syncServers: this.supabaseDirtyServers,
            });
          }
        }
      }
      return ok;
    } catch {
      const fail = this.supabaseStateRetryBackoff.recordFailure('bot_state', Date.now());
      if (!fail.exhausted) {
        this.scheduleSupabaseBotStateSync(fail.delayMs);
      }
      return false;
    }
  }

  public scheduleCloudVaultSync(
    delayMs = 4500,
    urgent = false,
    _forceGithubFallback = false,
    scope?: { syncAccounts?: boolean; syncServers?: boolean }
  ): void {
    if (this.isShuttingDown || this.isApplyingVaultRestore) return;
    if (urgent) {
      this.hasPendingAdminMutation = true;
    }
    if (!isSupabaseVaultConfigured()) return;
    if (!sessionCloudSync.isWorkerNode()) {
      this.scheduleSupabaseBotStateSync(
        urgent ? Math.max(300, Math.min(delayMs, 1500)) : Math.max(1500, delayMs)
      );
      const shouldSyncAccounts = Boolean(scope?.syncAccounts ?? this.supabaseDirtyAccounts);
      const shouldSyncServers = Boolean(scope?.syncServers ?? this.supabaseDirtyServers);
      if (shouldSyncAccounts || shouldSyncServers) {
        this.scheduleSupabaseSync(Math.max(400, Math.min(delayMs, 2000)), {
          syncAccounts: shouldSyncAccounts,
          syncServers: shouldSyncServers,
        });
      }
    }
  }

  public async flushCloudVaultNow(_allowEmptySessions = false): Promise<boolean> {
    if (!isSupabaseVaultConfigured()) {
      return false;
    }
    if (!this.isShuttingDown) {
      await this.waitForCloudVaultBootstrap(5000);
    }
    if (this.isFlushingCloudVault) {
      if (this.activeCloudFlushPromise) {
        try {
          await this.activeCloudFlushPromise;
        } catch {}
      }
      return false;
    }

    this.isFlushingCloudVault = true;
    const runFlush = (): Promise<boolean> =>
      this.enqueueHeavyCloudSync(async () => {
        try {
          const syncedSessions = await this.flushAllLocalSessionsToSupabaseNow().catch(() => 0);
          let stateOk = true;
          let tenantOk = true;
          if (!sessionCloudSync.isWorkerNode()) {
            stateOk = await this.flushSupabaseBotStateNow().catch(() => false);
            tenantOk = await this.flushSupabaseSyncNow({
              syncAccounts: true,
              syncServers: true,
            }).catch(() => false);
          } else {
            await this.pushWorkerVaultToPrimaryNow(4000).catch(() => false);
          }
          const ok = Boolean((stateOk && tenantOk) || syncedSessions > 0);
          if (ok) {
            this.hasPendingAdminMutation = false;
          }
          return ok;
        } catch {
          return false;
        } finally {
          this.isFlushingCloudVault = false;
          this.activeCloudFlushPromise = null;
          botDb.shrinkMemory(false);
        }
      });

    const p = runFlush();
    this.activeCloudFlushPromise = p;
    return await p;
  }

  /**
   * Moves/copies a newly paired secondary session out of a temporary pairing directory
   * into durable `data/sessions/<phone>` storage so restarts & updates keep it alive.
   */
  private promoteSecondaryDir(sourceDir: string, phone: string): string {
    const cleanPhone = phone.replace(/\D/g, '') || phone;
    const durableDir = path.join(this.secondarySessionsRoot, cleanPhone);
    if (path.resolve(sourceDir) === path.resolve(durableDir)) {
      return durableDir;
    }
    try {
      // Wipe stale Signal keys & old companion_mode.json when promoting a freshly paired session
      // so old Chrome Web device keys never pollute the newly linked Android Companion session.
      if (fs.existsSync(durableDir)) {
        for (const oldFile of fs.readdirSync(durableDir)) {
          if (oldFile.endsWith('.json')) {
            try {
              fs.unlinkSync(path.join(durableDir, oldFile));
            } catch {}
          }
        }
      } else {
        fs.mkdirSync(durableDir, { recursive: true });
      }
      if (fs.existsSync(sourceDir)) {
        for (const f of fs.readdirSync(sourceDir)) {
          if (f.endsWith('.json')) {
            fs.copyFileSync(path.join(sourceDir, f), path.join(durableDir, f));
          }
        }
      }
      return durableDir;
    } catch {
      return sourceDir;
    }
  }

  /**
   * Graceful shutdown handler for Render zero-downtime redeploys (`SIGTERM` / `SIGINT`).
   * Flushes all primary + secondary sessions to SQLite and Cloud Vault, then cleanly closes
   * every WhatsApp socket so the new Render container connects with zero 440 conflict!
   */
  public async gracefulShutdown(signal = 'SIGTERM'): Promise<void> {
    if (this.isShuttingDown) return;
    this.isShuttingDown = true;
    this.workerStatus = 'restarting';
    this.addLog(`Received ${signal}. Flushing all WhatsApp sessions & handing off cleanly...`, 'info');

    // Stop all background timers immediately so no socket attempts reconnect during shutdown
    if (this.watchdogInterval) {
      clearInterval(this.watchdogInterval);
      this.watchdogInterval = null;
    }
    if (this.reconnectTimeout) {
      clearTimeout(this.reconnectTimeout);
      this.reconnectTimeout = null;
    }
    if (this.sessionBackupTimer) {
      clearTimeout(this.sessionBackupTimer);
      this.sessionBackupTimer = null;
    }
    if (this.settingsSyncTimer) {
      clearTimeout(this.settingsSyncTimer);
      this.settingsSyncTimer = null;
    }
    if (this.cloudSyncTimer) {
      clearTimeout(this.cloudSyncTimer);
      this.cloudSyncTimer = null;
      this.cloudSyncTargetAt = 0;
    }
    if (this.workerVaultPushTimer) {
      clearTimeout(this.workerVaultPushTimer);
      this.workerVaultPushTimer = null;
    }
    if (this.cloudVaultRecoveryTimer) {
      clearTimeout(this.cloudVaultRecoveryTimer);
      this.cloudVaultRecoveryTimer = null;
    }
    if (this.periodicVaultBackupTimer) {
      clearInterval(this.periodicVaultBackupTimer);
      this.periodicVaultBackupTimer = null;
    }
    if (this.supabaseSyncTimer) {
      clearTimeout(this.supabaseSyncTimer);
      this.supabaseSyncTimer = null;
    }
    if (this.supabaseStateSyncTimer) {
      clearTimeout(this.supabaseStateSyncTimer);
      this.supabaseStateSyncTimer = null;
    }
    if (this.channelAutoReactWatcherTimer) {
      clearInterval(this.channelAutoReactWatcherTimer);
      this.channelAutoReactWatcherTimer = null;
    }
    if (this.autoReactStatsFlushTimer) {
      clearTimeout(this.autoReactStatsFlushTimer);
      this.autoReactStatsFlushTimer = null;
    }
    // Persist any batched channel auto-reaction counters into SQLite before shutdown flush
    this.flushPendingAutoReactStatsNow(false);
    for (const timer of this.secondaryReconnectTimers.values()) {
      clearTimeout(timer);
    }
    this.secondaryReconnectTimers.clear();

    // Flush all pending Baileys saveCreds() disk writes BEFORE reading session files for SQLite/Cloud sync
    if (this.activeCredsFlushers.size > 0) {
      try {
        await Promise.race([
          Promise.allSettled(Array.from(this.activeCredsFlushers.values()).map((fn) => fn())),
          new Promise((resolve) => setTimeout(resolve, 900)),
        ]);
      } catch {}
    }

    // Flush latest multi-tenant accounts/bots + primary & secondary sessions to SQLite,
    // then immediately close all WhatsApp sockets BEFORE awaiting Cloud Vault HTTP pushes
    // so the new container takes over with zero 440 deploy-overlap conflict!
    const hadLocalPrimary = this.hasRegisteredSession();
    const hadSecondaryCount = this.secondarySessions.size;
    let hasLocalSecondaryOnDisk = false;
    try {
      flushTenantSnapshotToDbNow();
      if (this.phoneNumber && hadLocalPrimary) {
        this.syncSessionDirToDatabase(this.phoneNumber, this.sessionDir, true);
      }
      for (const [secPhone, info] of this.secondarySessions.entries()) {
        if (info.liveAuthDir && info.dir && path.resolve(info.liveAuthDir) !== path.resolve(info.dir)) {
          this.mirrorAuthDirFiles(info.liveAuthDir, info.dir);
        }
        this.syncSessionDirToDatabase(secPhone, info.dir, false);
      }
      if (fs.existsSync(this.secondarySessionsRoot)) {
        for (const entry of fs.readdirSync(this.secondarySessionsRoot, { withFileTypes: true })) {
          if (!entry.isDirectory()) continue;
          const clean = entry.name.replace(/\D/g, '');
          const secDir = path.join(this.secondarySessionsRoot, entry.name);
          if (clean && fs.existsSync(path.join(secDir, 'creds.json'))) {
            hasLocalSecondaryOnDisk = true;
            if (!this.secondarySessions.has(clean)) {
              this.syncSessionDirToDatabase(clean, secDir, false);
            }
          }
        }
      }
      botDb.checkpointWal('TRUNCATE');
    } catch {}

    try {
      if (this.sock) {
        this.sock.ev.removeAllListeners('connection.update');
        this.sock.ev.removeAllListeners('creds.update');
        this.sock.ev.removeAllListeners('messages.upsert');
        this.sock.end(undefined);
      }
    } catch {}
    this.sock = null;
    for (const info of this.secondarySessions.values()) {
      try {
        info.sock.ev.removeAllListeners('connection.update');
        info.sock.ev.removeAllListeners('creds.update');
        info.sock.ev.removeAllListeners('messages.upsert');
        info.sock.end(undefined);
      } catch {}
    }
    this.clearSecondarySessionsMap();

    // Flush sessions, bot state, accounts & servers strictly to Supabase Permanent Store
    const localTenantCountForShutdown = tenantPlatform.getTenantUserCount();
    const cmdSnapForShutdown = botDb.getCommandPersistenceSnapshot();
    const hasLocalSessionsForShutdown =
      hadLocalPrimary || hadSecondaryCount > 0 || hasLocalSecondaryOnDisk;
    const hasLocalPersistentDataForShutdown =
      hasLocalSessionsForShutdown ||
      botDb.hasWorkerVaultBackups() ||
      cmdSnapForShutdown.customCommands.length > 0 ||
      cmdSnapForShutdown.deletedBuiltInCommands.length > 0 ||
      cmdSnapForShutdown.deletedCustomCommands.length > 0 ||
      cmdSnapForShutdown.deletedCategories.length > 0 ||
      cmdSnapForShutdown.customCategories.length > 0 ||
      Boolean(botDb.getSettings().cluster_worker_urls?.trim()) ||
      localTenantCountForShutdown > 0 ||
      Object.keys(botDb.exportUserAndGroupSettingsSnapshot()).length > 0 ||
      Object.keys(botDb.getSettingTimestamps()).length > 0;

    const runShutdownFlushesSequentially = async (): Promise<void> => {
      // Always push worker sessions to Primary during shutdown so newly paired worker numbers survive dyno restarts
      await this.pushWorkerVaultToPrimaryNow(4500).catch(() => false);
      if (isSupabaseVaultConfigured()) {
        if (hasLocalSessionsForShutdown) {
          await this.flushAllLocalSessionsToSupabaseNow().catch(() => 0);
        }
        if (this.cloudVaultBootstrapSettled && !sessionCloudSync.isWorkerNode()) {
          if (this.hasPendingAdminMutation || hasLocalPersistentDataForShutdown) {
            await this.flushSupabaseBotStateNow().catch(() => false);
          }
          if (
            this.supabaseDirtyAccounts ||
            this.supabaseDirtyServers ||
            this.hasPendingAdminMutation ||
            !supabaseVault.getStatus().lastAccountsPullAt
          ) {
            await this.flushSupabaseSyncNow({
              syncAccounts:
                this.supabaseDirtyAccounts ||
                (localTenantCountForShutdown > 0 && !supabaseVault.getStatus().lastAccountsPullAt),
              syncServers:
                this.supabaseDirtyServers ||
                (Boolean(botDb.getSettings().cluster_worker_urls?.trim()) && !supabaseVault.getStatus().lastServersPullAt),
            }).catch(() => false);
          }
        }
      }
    };

    try {
      await Promise.race([
        runShutdownFlushesSequentially(),
        new Promise((resolve) => setTimeout(resolve, 18000)),
      ]);
    } catch {}
    await supabaseVault.closePool().catch(() => {});
  }

  /**
   * Periodic 5-minute auto-backup heartbeat to Supabase Permanent Storage.
   * Keeps all WhatsApp sessions, settings, Bot Creator accounts, and worker cluster topology up to date
   * without touching GitHub (GitHub is reserved exclusively for commands).
   */
  private startPeriodicVaultBackupHeartbeat(): void {
    if (this.periodicVaultBackupTimer) {
      clearInterval(this.periodicVaultBackupTimer);
    }
    this.periodicVaultBackupTimer = setInterval(() => {
      if (this.isShuttingDown || !this.cloudVaultBootstrapSettled || this.isPeriodicBackupRunning) return;
      this.isPeriodicBackupRunning = true;
      void (async () => {
        try {
          const localTenantsCount = tenantPlatform.getTenantUserCount();
          const curSettings = botDb.getSettings();
          const localWorkersCount = parseClusterWorkerUrls(curSettings.cluster_worker_urls).length;
          const cmdSnapHeartbeat = botDb.getCommandPersistenceSnapshot();
          const hasLocalData =
            this.hasRegisteredSession() ||
            this.secondarySessions.size > 0 ||
            botDb.hasWorkerVaultBackups() ||
            cmdSnapHeartbeat.customCommands.length > 0 ||
            cmdSnapHeartbeat.deletedBuiltInCommands.length > 0 ||
            cmdSnapHeartbeat.deletedCustomCommands.length > 0 ||
            cmdSnapHeartbeat.deletedCategories.length > 0 ||
            cmdSnapHeartbeat.customCategories.length > 0 ||
            localWorkersCount > 0 ||
            localTenantsCount > 0 ||
            Object.keys(botDb.exportUserAndGroupSettingsSnapshot()).length > 0 ||
            Object.keys(botDb.getSettingTimestamps()).length > 0;
          if (!hasLocalData) return;

          if (isSupabaseVaultConfigured()) {
            const hadDirtySessions =
              this.dirtyCloudSessionPhones.size > 0 || this.lastSupabaseSessionWriteFailed;
            // Only scan/upload sessions that changed locally or previously failed cloud upload.
            if (hadDirtySessions) {
              await this.flushAllLocalSessionsToSupabaseNow({ onlyDirty: true }).catch(() => 0);
            }
            if (sessionCloudSync.isWorkerNode()) {
              if (hadDirtySessions) {
                await this.pushWorkerVaultToPrimaryNow(4000).catch(() => false);
              }
            } else {
              const sbStatus = supabaseVault.getStatus();
              const needsAccountsPush =
                localTenantsCount > 0 &&
                (this.supabaseDirtyAccounts ||
                  !sbStatus.lastAccountsPullAt ||
                  localTenantsCount > sbStatus.accountCount);
              const needsServersPush =
                (localWorkersCount > 0 || this.supabaseDirtyServers) &&
                (this.supabaseDirtyServers ||
                  !sbStatus.lastServersPullAt ||
                  localWorkersCount > sbStatus.serverCount);
              if (needsAccountsPush || needsServersPush) {
                await this.flushSupabaseSyncNow({
                  syncAccounts: needsAccountsPush,
                  syncServers: needsServersPush,
                }).catch(() => false);
              }
              if (
                (this.hasPendingAdminMutation || this.lastSupabaseStateWriteFailed) &&
                this.supabaseStateRetryBackoff.canAttempt('bot_state')
              ) {
                await this.flushSupabaseBotStateNow().catch(() => false);
              }
            }
          }
        } catch {
          // Non-fatal periodic heartbeat
        } finally {
          this.isPeriodicBackupRunning = false;
        }
      })();
    }, 5 * 60 * 1000);
    if (this.periodicVaultBackupTimer.unref) {
      this.periodicVaultBackupTimer.unref();
    }
  }

  public getCloudVaultStatus() {
    const sb = supabaseVault.getStatus();
    const base = sessionCloudSync.getStatus();
    return {
      ...base,
      configured: isSupabaseVaultConfigured(),
      provider: isSupabaseVaultConfigured() ? ('supabase' as const) : ('none' as const),
      lastPushAt: sb.lastIncrementalSyncAt || sb.lastAccountsPushAt || base.lastPushAt,
      lastPullAt: sb.lastAccountsPullAt || sb.lastServersPullAt || sb.lastIncrementalSyncAt || base.lastPullAt,
      lastError: sb.lastError,
      activeSecondarySessions: this.secondarySessions.size,
      totalActiveSessions: (this.connectionState === 'open' ? 1 : 0) + this.secondarySessions.size,
      supabase: sb,
    };
  }

  /**
   * On-demand Restore triggered from Admin Panel:
   * pulls sessions, Bot Creator accounts, bot settings, auto-joins, custom commands & cluster servers
   * strictly from Supabase Permanent Storage non-destructively.
   */
  public async forceRestoreFromCloudVault(): Promise<{
    restored: boolean;
    restoredSettings: number;
    restoredSessions: number;
    restoredAutoJoins: number;
    restoredCommands: number;
    restoredWorkerVaults: number;
    restoredAccounts: number;
    restoredServers: number;
    message: string;
    cloudVault: ReturnType<WhatsAppService['getCloudVaultStatus']>;
  }> {
    if (!isSupabaseVaultConfigured()) {
      return {
        restored: false,
        restoredSettings: 0,
        restoredSessions: 0,
        restoredAutoJoins: 0,
        restoredCommands: 0,
        restoredWorkerVaults: 0,
        restoredAccounts: 0,
        restoredServers: 0,
        message:
          'Supabase Permanent Storage is not configured yet. Add your Supabase URL and Service Role Key in Settings -> Supabase Storage.',
        cloudVault: this.getCloudVaultStatus(),
      };
    }

    this.isApplyingVaultRestore = true;
    try {
      const envExplicitWorker =
        Boolean(process.env.PRIMARY_SERVER_URL?.trim()) ||
        process.env.IS_CLUSTER_WORKER === 'true' ||
        process.env.IS_CLUSTER_WORKER === '1' ||
        Boolean(process.env.SESSION_CLOUD_NAMESPACE?.trim());
      if (!envExplicitWorker && sessionCloudSync.isWorkerNode()) {
        sessionCloudSync.setWorkerNodeFlag(false);
        botDb.updateSetting('is_cluster_worker', 'false');
        botDb.updateSetting('primary_server_url', '');
      }

      const nodeScope = this.getSupabaseNodeScope();
      const sbServersRes = await supabaseVault.pullClusterServers();
      const sbBotStateRes = await supabaseVault.pullAllBotStateRows().catch(() => null);
      let sbNodeSessionsRes = await supabaseVault.pullNodeSessions(nodeScope).catch(() => null);
      if (
        (!sbNodeSessionsRes?.ok || Object.keys(sbNodeSessionsRes.sessions || {}).length === 0) &&
        !sessionCloudSync.isWorkerNode() &&
        nodeScope !== 'primary'
      ) {
        const primaryFallback = await supabaseVault.pullNodeSessions('primary').catch(() => null);
        if (primaryFallback?.ok && Object.keys(primaryFallback.sessions || {}).length > 0) {
          sbNodeSessionsRes = primaryFallback;
        }
      }
      const sbAccountsRes = await supabaseVault.pullBotAccounts();

      const hasSbState = Boolean(
        sbBotStateRes?.botSettings || sbBotStateRes?.commands || sbBotStateRes?.autoJoins
      );
      const hasSbSessions = Boolean(sbNodeSessionsRes?.ok && Object.keys(sbNodeSessionsRes.sessions || {}).length > 0);
      if (!sbAccountsRes?.snapshotJson && !sbServersRes?.state && !hasSbState && !hasSbSessions) {
        return {
          restored: false,
          restoredSettings: 0,
          restoredSessions: 0,
          restoredAutoJoins: 0,
          restoredCommands: 0,
          restoredWorkerVaults: 0,
          restoredAccounts: 0,
          restoredServers: 0,
          message:
            supabaseVault.getStatus().lastError ||
            'No Supabase backup data was found for this server yet.',
          cloudVault: this.getCloudVaultStatus(),
        };
      }

      let restoredSettings = 0;
      let restoredSessions = 0;
      let restoredAutoJoins = 0;
      let restoredCommands = 0;
      const restoredWorkerVaults = 0;
      let restoredAccounts = 0;
      let restoredServers = 0;

      if (sbBotStateRes?.ok) {
        this.supabaseStatePullVerified = true;
      }
      if (sbBotStateRes?.botSettings?.botSettings) {
        restoredSettings += botDb.restoreSettingsSnapshot(sbBotStateRes.botSettings.botSettings, {
          settingTimestamps: sbBotStateRes.botSettings.settingTimestamps,
          allowUntimestampedOverwrite: false,
        });
      }

      if (sbAccountsRes?.snapshotJson) {
        const localTenants = botDb.getSetting(MULTI_TENANT_SNAPSHOT_SETTING_KEY);
        const mergedJson = mergeTenantPlatformSnapshotJson(localTenants, sbAccountsRes.snapshotJson, {
          allowDeletion: true,
        });
        botDb.updateSetting(MULTI_TENANT_SNAPSHOT_SETTING_KEY, mergedJson, { timestamp: Date.now() });
        restoredAccounts = tenantPlatform.restorePlatformSnapshotJson(mergedJson);
      }

      const selfUrl = keepAliveService.getStatus().renderUrl;
      const fallbackKnownUrls = Array.isArray(sbBotStateRes?.botSettings?.knownWorkerUrls)
        ? sbBotStateRes!.botSettings!.knownWorkerUrls
        : [];
      if ((sbServersRes?.state || fallbackKnownUrls.length > 0) && !sessionCloudSync.isWorkerNode()) {
        const curSettings = botDb.getSettings();
        const localMergedUrls = new Set<string>();
        for (const u of parseClusterWorkerUrls(curSettings.cluster_worker_urls, selfUrl || undefined)) {
          const clean = normalizeWorkerBaseUrl(u);
          if (clean) localMergedUrls.add(clean);
        }
        for (const u of fallbackKnownUrls) {
          const clean = normalizeWorkerBaseUrl(u);
          if (clean) localMergedUrls.add(clean);
        }
        const mergedSrv = mergeClusterServerStates(
          {
            workerUrls: Array.from(localMergedUrls),
            strategy:
              curSettings.cluster_load_balancer_strategy === 'fill_local_first'
                ? 'fill_local_first'
                : 'least_loaded',
            primaryUrl: selfUrl || curSettings.render_url || '',
            updatedAt: botDb.getSettingTimestamps().cluster_worker_urls || 0,
          },
          sbServersRes?.state || null,
          { allowEmptyOverwrite: Boolean(sbServersRes?.state?.explicitEmpty) }
        );
        if (mergedSrv.workerUrls.length > 0) {
          botDb.updateSetting('cluster_worker_urls', mergedSrv.workerUrls.join('\n'), {
            timestamp: mergedSrv.updatedAt || Date.now(),
          });
          botDb.updateSetting('cluster_load_balancer_strategy', mergedSrv.strategy, {
            timestamp: mergedSrv.updatedAt || Date.now(),
          });
          restoredServers = mergedSrv.workerUrls.length;
        }
      }

      if (sbBotStateRes?.autoJoins?.autoJoins?.length) {
        restoredAutoJoins += botDb.restoreAutoJoinPersistenceSnapshot(sbBotStateRes.autoJoins.autoJoins);
      }

      if (sbBotStateRes?.commands) {
        botDb.restoreCommandPersistenceSnapshot({
          customCommands: sbBotStateRes.commands.customCommands,
          deletedBuiltInCommands: sbBotStateRes.commands.deletedBuiltInCommands,
          deletedCustomCommands: sbBotStateRes.commands.deletedCustomCommands,
          deletedCategories: sbBotStateRes.commands.deletedCategories,
          customCategories: sbBotStateRes.commands.customCategories,
        });
        restoredCommands = Array.isArray(sbBotStateRes.commands.customCommands)
          ? sbBotStateRes.commands.customCommands.length
          : 0;
      }

      if (hasSbSessions && sbNodeSessionsRes?.sessions) {
        restoredSessions += await this.importClusterVaultSessions(sbNodeSessionsRes.sessions, true);
      }

      if (restoredSettings > 0 || restoredAccounts > 0 || restoredServers > 0) {
        invalidateMenuImageCache();
        reloadRuntimeDatabaseFromBridge();
        try {
          keepAliveService.reloadFromDb();
        } catch {}
      }

      const message = `Restored ${restoredSettings} setting(s), ${restoredSessions} session(s), ${restoredAccounts} Bot Creator account(s), ${restoredServers} server(s), ${restoredAutoJoins} auto-join(s), and ${restoredCommands} custom command(s) from Supabase.`;
      this.addLog(`⚡ ${message}`, 'success');
      return {
        restored: true,
        restoredSettings,
        restoredSessions,
        restoredAutoJoins,
        restoredCommands,
        restoredWorkerVaults,
        restoredAccounts,
        restoredServers,
        message,
        cloudVault: this.getCloudVaultStatus(),
      };
    } finally {
      this.isApplyingVaultRestore = false;
      markTenantSnapshotClean();
      botDb.shrinkMemory(false);
      tenantPlatform.clearRuntimeCaches();
      if (typeof (globalThis as any).gc === 'function') {
        try {
          (globalThis as any).gc();
        } catch {}
      }
    }
  }

  public async exportFullAdminBackup() {
    const localSessions = this.exportLocalVaultSessions();
    return botDb.exportFullBackupSnapshot(localSessions);
  }

  public async importFullAdminBackup(backup: any): Promise<{
    restoredSettings: number;
    restoredSessions: number;
    restoredAutoJoins: number;
    restoredCommands: number;
    restoredWorkerVaults: number;
  }> {
    this.isApplyingVaultRestore = true;
    let dbRes = {
      restoredSettings: 0,
      restoredAutoJoins: 0,
      restoredCommands: 0,
      restoredWorkerVaults: 0,
    };
    let restoredSessions = 0;
    try {
      dbRes = botDb.importFullBackupSnapshot(backup);
      if (backup?.sessions && typeof backup.sessions === 'object' && Object.keys(backup.sessions).length > 0) {
        restoredSessions = await this.importClusterVaultSessions(backup.sessions, true);
      }
      invalidateMenuImageCache();
      reloadRuntimeDatabaseFromBridge();
      try {
        keepAliveService.reloadFromDb();
      } catch {}
    } finally {
      this.isApplyingVaultRestore = false;
    }
    this.hasPendingAdminMutation = true;
    void this.syncAdminStateToCloudVault(5000).catch(() => {});
    return {
      ...dbRes,
      restoredSessions,
    };
  }

  public getSessionString(): string | null {
    const credsPath = path.join(this.sessionDir, 'creds.json');
    if (fs.existsSync(credsPath)) {
      try {
        const raw = fs.readFileSync(credsPath, 'utf-8');
        const creds = JSON.parse(raw);
        if (creds?.registered || creds?.me) {
          return 'ALIXMD~' + Buffer.from(raw).toString('base64');
        }
      } catch {
        // ignore
      }
    }

    // Fallback to SQLite backup
    const backup = botDb.getLatestSessionBackup();
    if (backup?.session_string) {
      return backup.session_string;
    }
    if (backup?.creds_json) {
      return 'ALIXMD~' + Buffer.from(backup.creds_json).toString('base64');
    }

    return null;
  }

  public async restoreFromSessionString(sessionString: string): Promise<boolean> {
    if (!sessionString || typeof sessionString !== 'string') {
      throw new Error('Session string cannot be empty.');
    }

    let clean = sessionString.trim();
    if (clean.includes('~')) {
      clean = clean.split('~')[1];
    }

    const decoded = Buffer.from(clean, 'base64').toString('utf-8');
    const parsed = JSON.parse(decoded);
    if (!parsed || (!parsed.registered && !parsed.me)) {
      throw new Error('Invalid session string: registration credentials not found in payload.');
    }

    if (!fs.existsSync(this.sessionDir)) {
      fs.mkdirSync(this.sessionDir, { recursive: true });
    }

    const credsPath = path.join(this.sessionDir, 'creds.json');
    fs.writeFileSync(credsPath, JSON.stringify(parsed, null, 2), 'utf-8');

    const phone = parsed.me?.id ? parsed.me.id.split(':')[0] : 'primary';
    const userJid = parsed.me?.id ? `${phone}@s.whatsapp.net` : undefined;

    botDb.saveSessionBackup({
      sessionId: phone,
      phoneNumber: phone,
      userJid,
      credsJson: JSON.stringify(parsed),
      sessionString: sessionString.trim().startsWith('ALIXMD~') ? sessionString.trim() : `ALIXMD~${clean}`,
      connectedAt: Date.now(),
    });

    botDb.upsertConnectedAccount({
      phoneNumber: phone,
      userJid,
      displayName: parsed.me?.name || 'Restored WhatsApp Account',
      status: 'active',
    });

    this.addLog(`Session string successfully loaded for +${phone}. Reconnecting...`, 'success');
    await this.initWhatsApp();
    return true;
  }

  private isCredsPaired(creds: any): boolean {
    // CRITICAL: Baileys requestPairingCode() writes creds.me = { id, name: '~' } BEFORE
    // the user enters the 8-digit code in WhatsApp! Only treat credentials as paired when
    // creds.registered === true OR creds.account (signed ADVSignedDeviceIdentity) exists.
    return Boolean(creds && (creds.registered === true || (creds.account && creds.me?.id)));
  }

  public hasRegisteredSession(): boolean {
    const credsPath = path.join(this.sessionDir, 'creds.json');
    if (!fs.existsSync(credsPath)) return false;
    try {
      const raw = fs.readFileSync(credsPath, 'utf-8');
      const creds = JSON.parse(raw);
      return this.isCredsPaired(creds);
    } catch {
      return false;
    }
  }

  private cleanSessionFolder(): void {
    if (this.sock) {
      try {
        this.sock.ev.removeAllListeners('connection.update');
        this.sock.ev.removeAllListeners('creds.update');
        this.sock.ev.removeAllListeners('messages.upsert');
        this.sock.end(undefined);
      } catch {
        // ignore
      }
      this.sock = null;
    }

    this.latestQr = null;
    this.latestQrAt = 0;

    if (fs.existsSync(this.sessionDir)) {
      try {
        fs.rmSync(this.sessionDir, { recursive: true, force: true });
      } catch {
        // ignore
      }
    }
  }

  private addLog(message: string, type: 'info' | 'success' | 'warn' | 'error' = 'info') {
    const entry: LogEntry = {
      id: Math.random().toString(36).substring(2, 9),
      timestamp: new Date().toLocaleTimeString(),
      message,
      type,
    };
    this.logs.unshift(entry);
    if (this.logs.length > 50) {
      this.logs.pop();
    }
    console.log(`[ALI-MD BOT] [${type.toUpperCase()}] ${message}`);
  }

  private getAllLiveConnectedSockets(): Array<{ sock: WASocket; phone: string }> {
    const list: Array<{ sock: WASocket; phone: string }> = [];
    const seenPhones = new Set<string>();
    if (this.sock && this.connectionState === 'open') {
      const rawPrimary =
        cleanSessionPhone(this.phoneNumber) ||
        cleanSessionPhone(this.userJid) ||
        cleanSessionPhone((this.sock as any)?.user?.id) ||
        cleanSessionPhone((this.sock as any)?.authState?.creds?.me?.id) ||
        'primary';
      const p = rawPrimary.replace(/\D/g, '') || 'primary';
      seenPhones.add(p);
      list.push({ sock: this.sock, phone: p });
    }
    for (const [phone, info] of this.secondarySessions.entries()) {
      const clean = phone.replace(/\D/g, '') || phone;
      if (seenPhones.has(clean) || !info?.sock) continue;
      const ws = (info.sock as any)?.ws;
      const wsState = ws?.readyState;
      const wsClosed = wsState === 2 || wsState === 3 || ws?.isOpen === false;
      if (!wsClosed) {
        seenPhones.add(clean);
        list.push({ sock: info.sock, phone: clean });
      }
    }
    return list;
  }

  public getStatus(): BotStatus {
    const hasSession = this.hasRegisteredSession() || this.secondarySessions.size > 0;
    const processUptimeSeconds = Math.floor((Date.now() - this.processStartTime) / 1000);
    const liveSockets = this.getAllLiveConnectedSockets();
    const isAnyConnected = this.connectionState === 'open' || liveSockets.length > 0;

    let sessionHealth: 'Optimal' | 'Degraded' | 'Offline' = 'Offline';
    if (isAnyConnected) {
      sessionHealth = 'Optimal';
    } else if (this.connectionState === 'connecting' || this.connectionState === 'pairing') {
      sessionHealth = 'Degraded';
    }

    return {
      connected: isAnyConnected,
      connectionState: isAnyConnected ? 'open' : this.connectionState,
      pairingCode: this.pairingCode,
      phoneNumber: this.phoneNumber || (liveSockets[0]?.phone !== 'primary' ? liveSockets[0]?.phone || null : null),
      userJid: this.userJid,
      connectedAt: this.connectedAt,
      lastPairedEvent: this.lastPairedEvent,
      processUptimeSeconds,
      logs: this.logs,
      hasSession,
      workerStatus: this.workerStatus,
      processedMessagesCount: this.processedMessagesCount,
      executedCommandsCount: this.executedCommandsCount,
      lastActivityAt: this.lastActivityAt,
      sessionHealth,
    };
  }

  public isConnected(): boolean {
    return this.getAllLiveConnectedSockets().length > 0;
  }

  public getActiveSessionCount(): number {
    return this.getAllLiveConnectedSockets().length;
  }

  public getMaxLocalSessionCapacity(): number {
    try {
      const maxSetting = botDb.getSettings().max_local_sessions;
      return resolveEffectiveLocalMaxSessions(maxSetting, clusterBalancer.getHardwareProfile());
    } catch {
      return clusterBalancer.getHardwareProfile().recommendedMaxSessions;
    }
  }

  public isPhonePairedLocally(phone: string): boolean {
    const clean = String(phone || '').replace(/\D/g, '');
    if (!clean) return false;
    if (this.phoneNumber && this.phoneNumber.replace(/\D/g, '') === clean && this.connectionState === 'open') {
      return true;
    }
    return this.secondarySessions.has(clean);
  }

  /**
   * Returns the live local Baileys socket for a phone number hosted on THIS server,
   * or `null` if not currently connected locally.
   */
  public getLiveSocketForPhone(phone: string): any | null {
    const clean = cleanSessionPhone(phone);
    if (!clean) return null;
    const allLive = this.getAllLiveConnectedSockets();
    for (const item of allLive) {
      const p = cleanSessionPhone(item.phone || item.sock?.user?.id);
      if (p === clean && item.sock) {
        return item.sock;
      }
    }
    for (const item of allLive) {
      const candidate = item.phone || item.sock?.user?.id;
      if (candidate && item.sock && phoneNumbersMatch(candidate, clean)) {
        return item.sock;
      }
    }
    return null;
  }

  /**
   * Executes a whitelisted Baileys socket method on a live local session socket
   * (used by `/api/cluster/socket-call` so commands across any server transparently
   * operate on every paired session as if hosted on the Main Server).
   */
  public async invokeLocalSocketMethod(
    phoneNumber: string,
    method: string,
    args: any[],
    timeoutMs = 25_000
  ): Promise<any> {
    const cleanMethod = String(method || '').trim();
    if (!isAllowedRemoteSocketMethod(cleanMethod)) {
      const err: any = new Error(`Socket method "${cleanMethod}" is not permitted.`);
      err.code = 'METHOD_NOT_ALLOWED';
      throw err;
    }
    const sock = this.getLiveSocketForPhone(phoneNumber);
    if (!sock) {
      const err: any = new Error(`Session +${cleanSessionPhone(phoneNumber)} is not connected locally.`);
      err.code = 'SESSION_NOT_LOCAL';
      throw err;
    }
    const fn = sock[cleanMethod];
    if (typeof fn !== 'function') {
      const err: any = new Error(`Socket does not support method "${cleanMethod}".`);
      err.code = 'METHOD_UNSUPPORTED';
      throw err;
    }
    let timer: ReturnType<typeof setTimeout> | null = null;
    try {
      return await Promise.race([
        Promise.resolve(fn.apply(sock, Array.isArray(args) ? args : [])),
        new Promise((_, reject) => {
          timer = setTimeout(() => {
            reject(new Error(`Socket method "${cleanMethod}" timed out after ${timeoutMs}ms`));
          }, timeoutMs);
          if (timer.unref) timer.unref();
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  public getAllLocalSessionDetails(): Array<{
    id: string;
    phoneNumber: string;
    connectionStatus: string;
    botWorkerStatus: string;
    connectedAt: number | null;
    lastActivityAt: number | null;
    processedMessagesCount: number;
    executedCommandsCount: number;
    sessionHealth: string;
    userJid: string | null;
    displayName: string | null;
    isPrimary: boolean;
  }> {
    botDb.removeDisconnectedAccounts();
    const status = this.getStatus();
    const registeredAccounts = botDb.getConnectedAccounts();
    const accountsByPhone = new Map<string, (typeof registeredAccounts)[number]>();
    for (const acc of registeredAccounts) {
      const cleanAcc = String(acc.phone_number || '').replace(/\D/g, '');
      if (cleanAcc) accountsByPhone.set(cleanAcc, acc);
    }

    const sessions: Array<{
      id: string;
      phoneNumber: string;
      connectionStatus: string;
      botWorkerStatus: string;
      connectedAt: number | null;
      lastActivityAt: number | null;
      processedMessagesCount: number;
      executedCommandsCount: number;
      sessionHealth: string;
      userJid: string | null;
      displayName: string | null;
      isPrimary: boolean;
    }> = [];
    const seenPhones = new Set<string>();

    // 1. Primary session on this node
    if (status.hasSession || status.phoneNumber || status.connected) {
      const rawPhone = status.phoneNumber || (status.userJid ? status.userJid.split('@')[0] : 'Unknown');
      const cleanPrimary = String(rawPhone || '').replace(/\D/g, '') || rawPhone;
      seenPhones.add(cleanPrimary);
      const dbMeta = accountsByPhone.get(cleanPrimary);
      sessions.push({
        id: 'session-primary',
        phoneNumber: cleanPrimary,
        connectionStatus: status.connectionState,
        botWorkerStatus: status.workerStatus || 'operational',
        connectedAt: status.connectedAt,
        lastActivityAt: status.lastActivityAt ?? null,
        processedMessagesCount: status.processedMessagesCount ?? 0,
        executedCommandsCount: status.executedCommandsCount ?? 0,
        sessionHealth: status.sessionHealth || 'Optimal',
        userJid: status.userJid,
        displayName: dbMeta?.display_name || null,
        isPrimary: true,
      });
    }

    // 2. Live secondary sessions in memory (even if SQLite metadata lags briefly)
    for (const [secPhone, info] of this.secondarySessions.entries()) {
      const cleanSec = String(secPhone || '').replace(/\D/g, '') || secPhone;
      if (!cleanSec || seenPhones.has(cleanSec)) continue;
      seenPhones.add(cleanSec);

      const ws = (info?.sock as any)?.ws;
      const wsState = ws?.readyState;
      const wsClosed = wsState === 2 || wsState === 3 || ws?.isOpen === false;
      const isOpen = Boolean(info?.sock && !wsClosed);
      const dbMeta = accountsByPhone.get(cleanSec);
      const sockUser = (info?.sock as any)?.user;

      sessions.push({
        id: `account-${cleanSec}`,
        phoneNumber: cleanSec,
        connectionStatus: isOpen ? 'open' : 'connecting',
        botWorkerStatus: isOpen ? 'operational' : 'standby',
        connectedAt: dbMeta?.last_connected_at || Date.now(),
        lastActivityAt: dbMeta?.last_connected_at || Date.now(),
        processedMessagesCount: 0,
        executedCommandsCount: 0,
        sessionHealth: isOpen ? 'Optimal' : 'Degraded',
        userJid: dbMeta?.user_jid || sockUser?.id || `${cleanSec}@s.whatsapp.net`,
        displayName: dbMeta?.display_name || sockUser?.name || null,
        isPrimary: false,
      });
    }

    // 3. Remaining registered accounts in SQLite DB — always report TRUE live socket state
    const primaryCleanForList = (this.phoneNumber || '').replace(/\D/g, '');
    for (const acc of registeredAccounts) {
      const cleanAcc = String(acc.phone_number || '').replace(/\D/g, '') || acc.phone_number;
      if (!cleanAcc || seenPhones.has(cleanAcc)) continue;
      seenPhones.add(cleanAcc);

      const liveSec = this.secondarySessions.get(cleanAcc);
      const secWs = (liveSec?.sock as any)?.ws;
      const secWsState = secWs?.readyState;
      const isOpenSec = Boolean(
        liveSec?.sock && !(secWsState === 2 || secWsState === 3 || secWs?.isOpen === false)
      );
      const isConnectingSec =
        this.secondaryConnectingSince.has(cleanAcc) ||
        this.secondaryReconnectTimers.has(cleanAcc) ||
        (cleanAcc === primaryCleanForList &&
          (this.connectionState === 'connecting' || this.isInitializing));

      const statusEval = evaluateLocalSessionConnectionStatus({
        isOpenSocket: isOpenSec || (cleanAcc === primaryCleanForList && this.connectionState === 'open'),
        isConnectingOrReconnecting: isConnectingSec,
      });

      sessions.push({
        id: `account-${cleanAcc}`,
        phoneNumber: cleanAcc,
        connectionStatus: statusEval.connectionStatus,
        botWorkerStatus: statusEval.botWorkerStatus,
        connectedAt: acc.last_connected_at,
        lastActivityAt: acc.last_connected_at,
        processedMessagesCount: 0,
        executedCommandsCount: 0,
        sessionHealth: statusEval.sessionHealth,
        userJid: acc.user_jid,
        displayName: acc.display_name,
        isPrimary: false,
      });
    }

    return sessions;
  }

  public getMemoryPressureLevel(): 'normal' | 'elevated' | 'critical' {
    const mem = process.memoryUsage();
    const hw = clusterBalancer.getHardwareProfile();
    return evaluateMemoryPressureLevel({
      rssBytes: mem.rss,
      heapUsedBytes: mem.heapUsed,
      elevatedRssMb: hw.elevatedRssMb,
      criticalRssMb: hw.criticalRssMb,
      elevatedHeapMb: hw.elevatedHeapMb,
      criticalHeapMb: hw.criticalHeapMb,
    });
  }

  public async sendPresenceKeepAlive(): Promise<void> {
    if (this.isShuttingDown) return;
    const tasks: Promise<any>[] = [];
    if (this.sock && this.connectionState === 'open') {
      try {
        const p = (this.sock as any).sendPresenceUpdate?.('available');
        if (p && typeof p.then === 'function') {
          tasks.push(withTimeout(p, 8000, 'Presence update timeout').catch(() => {}));
        }
      } catch {}
    }
    for (const info of this.secondarySessions.values()) {
      try {
        const p = (info.sock as any).sendPresenceUpdate?.('available');
        if (p && typeof p.then === 'function') {
          tasks.push(withTimeout(p, 8000, 'Secondary presence timeout').catch(() => {}));
        }
      } catch {}
    }
    if (tasks.length > 0) {
      await Promise.allSettled(tasks);
    }
  }

  private async getOrPrepareImageMessage(
    sock: WASocket,
    imageBuffer: Buffer,
    cacheKeyHint?: string,
    forceFreshUpload = false
  ): Promise<any | null> {
    if (!imageBuffer || imageBuffer.length === 0 || typeof (sock as any).waUploadToServer !== 'function') {
      return null;
    }
    const cacheKey = `${menuImageCacheVersion}:${cacheKeyHint || imageBuffer.length}`;
    if (!forceFreshUpload) {
      const existing = this.preparedMediaCache.get(sock);
      if (existing && existing.cacheKey === cacheKey && Date.now() - existing.cachedAt < 5 * 60 * 1000) {
        return existing.imageMessage;
      }
      const inFlight = this.preparedMediaInFlight.get(sock);
      if (inFlight && inFlight.cacheKey === cacheKey) {
        return await inFlight.promise;
      }
    }

    const uploadPromise = (async (): Promise<any | null> => {
      try {
        const media = await Promise.race([
          prepareWAMessageMedia(
            { image: imageBuffer, mimetype: 'image/jpeg' },
            { upload: (sock as any).waUploadToServer }
          ),
          new Promise<any>((_, reject) =>
            setTimeout(() => reject(new Error('prepareWAMessageMedia timeout')), 6500)
          ),
        ]);
        if (media?.imageMessage) {
          this.preparedMediaCache.set(sock, {
            cacheKey,
            imageMessage: media.imageMessage,
            cachedAt: Date.now(),
          });
          return media.imageMessage;
        }
      } catch (mediaErr: any) {
        this.preparedMediaCache.delete(sock);
        console.warn(`[prepareImageMessage] Media prep warning: ${mediaErr?.message}`);
      } finally {
        if (this.preparedMediaInFlight.get(sock)?.cacheKey === cacheKey) {
          this.preparedMediaInFlight.delete(sock);
        }
      }
      return null;
    })();

    this.preparedMediaInFlight.set(sock, { cacheKey, promise: uploadPromise });
    return await uploadPromise;
  }

  private async sendCachedBannerReply(
    sock: WASocket,
    remoteJid: string,
    options: {
      imageBuffer: Buffer;
      cacheKey?: string;
      caption: string;
      contextInfo?: any;
      mentions?: string[];
      quoted?: any;
    }
  ): Promise<any> {
    const preparedImg = await this.getOrPrepareImageMessage(sock, options.imageBuffer, options.cacheKey);
    if (preparedImg) {
      const msgContent = buildCachedImageProtoPayload({
        preparedImageMessage: preparedImg,
        caption: options.caption,
        contextInfo: options.contextInfo,
        mentions: options.mentions,
      });
      if (msgContent) {
        try {
          const waMsg = generateWAMessageFromContent(remoteJid, msgContent as any, {
            quoted: options.quoted,
            userJid: sock.user?.id || this.userJid || '123456789@s.whatsapp.net',
          } as any);
          if (waMsg?.key?.id) {
            this.botSentMessageIds.add(waMsg.key.id);
          }
          await withTimeout(
            Promise.resolve(
              sock.relayMessage(remoteJid, waMsg.message!, {
                messageId: waMsg.key.id!,
                useCachedGroupMetadata: true,
              } as any)
            ),
            15_000,
            'Cached banner relay timed out'
          );
          return waMsg;
        } catch {
          this.preparedMediaCache.delete(sock);
        }
      }
    }

    const fallbackPayload: any = {
      image: options.imageBuffer,
      caption: options.caption,
      ...(options.contextInfo ? { contextInfo: options.contextInfo } : {}),
      ...(options.mentions && options.mentions.length > 0 ? { mentions: options.mentions } : {}),
    };
    try {
      return await withTimeout(
        sock.sendMessage(remoteJid, fallbackPayload, options.quoted ? { quoted: options.quoted } : undefined),
        20_000,
        'Image reply timed out'
      );
    } catch {
      if (options.quoted) {
        try {
          return await withTimeout(
            sock.sendMessage(remoteJid, fallbackPayload),
            20_000,
            'Image reply unquoted timed out'
          );
        } catch {}
      }
    }

    const plainTextFallback: any = {
      text: options.caption,
      linkPreview: null,
      ...(options.contextInfo ? { contextInfo: options.contextInfo } : {}),
      ...(options.mentions && options.mentions.length > 0 ? { mentions: options.mentions } : {}),
    };
    return await withTimeout(
      sock.sendMessage(remoteJid, plainTextFallback),
      15_000,
      'Text reply fallback timed out'
    );
  }

  private getMenuImageCacheKey(rawSrc: string): string {
    const clean = String(rawSrc || '').trim();
    if (!clean) return 'default';
    if (clean.startsWith('data:') || clean.length > 180) {
      const digest = crypto.createHash('sha1').update(clean).digest('hex').slice(0, 14);
      return `img_${digest}`;
    }
    return clean;
  }

  private resolveSessionBranding(phoneOverride?: string | null, sock?: WASocket | null) {
    const extractDigits = (val?: string | null) =>
      String(val || '')
        .split(':')[0]
        .split('@')[0]
        .replace(/\D/g, '');
    const cleanPhone =
      extractDigits(phoneOverride) ||
      extractDigits((sock as any)?.__sessionPhoneOverride) ||
      extractDigits(sock?.user?.id) ||
      extractDigits(this.phoneNumber) ||
      '';
    const globalSettings = botDb.getSettings();
    const sessionPrefs = botDb.getSessionFeaturePrefs(cleanPhone);
    const tenantBrand = cleanPhone ? tenantPlatform.resolveTenantBrandByPhone(cleanPhone) : null;
    const effectivePrefix =
      sessionPrefs.customPrefix ||
      tenantBrand?.behavior?.prefix ||
      globalSettings.prefix ||
      '.';
    const effectiveBotName =
      sessionPrefs.customBotName ||
      tenantBrand?.botName ||
      globalSettings.bot_name ||
      'MR ALI MD';
    const effectiveOwnerName =
      sessionPrefs.customOwnerName ||
      tenantBrand?.ownerName ||
      globalSettings.owner_name ||
      'ALI-MD Owner';
    const effectiveMenuImageUrl = tenantBrand
      ? (tenantBrand.logoUrl || DEFAULT_MENU_IMAGE_URL).trim()
      : (globalSettings.menu_image_url || DEFAULT_MENU_IMAGE_URL).trim();
    const effectiveChannelUrl = tenantBrand
      ? (tenantBrand.channelUrl || '').trim()
      : this.getPrimaryChannelUrl();
    let effectiveChannelJid = normalizeNewsletterJid(
      tenantBrand ? tenantBrand.channelJid : globalSettings.menu_forward_channel_jid
    );
    if (effectiveChannelJid === '120363403978278535@newsletter') {
      effectiveChannelJid = '';
    }
    const effectiveChannelName = (
      (tenantBrand
        ? tenantBrand.channelName || tenantBrand.botName
        : globalSettings.menu_forward_channel_name || globalSettings.bot_name) ||
      effectiveBotName ||
      'Official WhatsApp Channel'
    ).trim();
    const channelForwardingEnabled = tenantBrand
      ? Boolean(tenantBrand.channelForwardingEnabled && (effectiveChannelUrl || effectiveChannelJid))
      : globalSettings.menu_forward_channel_enabled !== 'false';

    return {
      cleanPhone,
      globalSettings,
      sessionPrefs,
      tenantBrand,
      effectivePrefix,
      effectiveBotName,
      effectiveOwnerName,
      effectiveMenuImageUrl,
      effectiveChannelUrl,
      effectiveChannelJid,
      effectiveChannelName,
      channelForwardingEnabled,
    };
  }

  private async followNewsletterJidOnSocket(
    targetSock: WASocket | null | undefined,
    jid: string
  ): Promise<{ followed: boolean; error?: string }> {
    if (!targetSock || !jid || !jid.endsWith('@newsletter')) {
      return { followed: false, error: 'Invalid newsletter socket or JID' };
    }
    let followed = false;
    let lastFollowErr: any = null;

    if (typeof (targetSock as any).newsletterFollow === 'function') {
      try {
        await (targetSock as any).newsletterFollow(jid);
        followed = true;
      } catch (followErr: any) {
        if (isBenignNewsletterFollowError(followErr)) {
          followed = true;
        } else {
          lastFollowErr = followErr;
        }
      }
    }

    if (!followed && typeof (targetSock as any).query === 'function') {
      for (const qid of ['24404358912487870', '9926858900771341']) {
        try {
          const msgTag =
            typeof (targetSock as any).generateMessageTag === 'function'
              ? (targetSock as any).generateMessageTag()
              : `nlf_${Date.now()}`;
          const iq = await withTimeout(
            (targetSock as any).query({
              tag: 'iq',
              attrs: { id: msgTag, type: 'get', to: 's.whatsapp.net', xmlns: 'w:mex' },
              content: [
                {
                  tag: 'query',
                  attrs: { query_id: qid },
                  content: Buffer.from(JSON.stringify({ variables: { newsletter_id: jid } }), 'utf-8'),
                },
              ],
            }),
            4000,
            'MEX newsletter follow timeout'
          );
          const iqType = String((iq as any)?.attrs?.type || '').toLowerCase();
          const children = Array.isArray((iq as any)?.content) ? (iq as any).content : [];
          const resultNode = children.find((c: any) => c?.tag === 'result');
          if (iqType === 'result' || resultNode) {
            const parsed = resultNode?.content ? parseMexPayloadSafely(resultNode.content) : null;
            const gqlErrors = parsed?.data?.errors;
            if (!Array.isArray(gqlErrors) || gqlErrors.length === 0) {
              followed = true;
              break;
            }
          }
        } catch (mexErr: any) {
          if (isBenignNewsletterFollowError(mexErr)) {
            followed = true;
            break;
          }
          lastFollowErr = mexErr;
        }
      }
    }

    if (!followed && typeof (targetSock as any).query === 'function') {
      try {
        const msgTag =
          typeof (targetSock as any).generateMessageTag === 'function'
            ? (targetSock as any).generateMessageTag()
            : `nlx_${Date.now()}`;
        const iq = await withTimeout(
          (targetSock as any).query({
            tag: 'iq',
            attrs: { id: msgTag, type: 'set', to: jid, xmlns: 'newsletter' },
            content: [{ tag: 'follow', attrs: {} }],
          }),
          3500,
          'XML newsletter follow timeout'
        );
        if (String((iq as any)?.attrs?.type || '').toLowerCase() === 'result') {
          followed = true;
        }
      } catch (xmlErr: any) {
        if (isBenignNewsletterFollowError(xmlErr)) {
          followed = true;
        } else {
          lastFollowErr = xmlErr;
        }
      }
    }

    if (followed) {
      try {
        await (targetSock as any).newsletterUnmute?.(jid);
      } catch {}
      return { followed: true };
    }

    return {
      followed: false,
      error: lastFollowErr?.message ? String(lastFollowErr.message) : 'Channel follow failed',
    };
  }

  public async ensureTenantChannelResolved(
    sock: WASocket | null | undefined,
    tenantBrand: TenantRuntimeBrand,
    timeoutMs: number = 4500
  ): Promise<{ channelJid: string; channelName: string; channelUrl: string }> {
    const channelUrl = (tenantBrand.channelUrl || '').trim();
    let channelJid = normalizeNewsletterJid(tenantBrand.channelJid);
    if (channelJid === '120363403978278535@newsletter') {
      channelJid = '';
    }
    let channelName = (tenantBrand.channelName || tenantBrand.botName || 'Official WhatsApp Channel').trim();

    // Strictly read-only metadata resolution ONLY: NEVER auto-follow any Bot Creator's channel
    // on any socket so creator-added links never auto-join members or Main Owner sessions.
    if (channelJid && channelJid.endsWith('@newsletter')) {
      return { channelJid, channelName, channelUrl };
    }
    if (!channelUrl) {
      return { channelJid: '', channelName, channelUrl: '' };
    }

    try {
      const parsedLink = parseAutoJoinLink(channelUrl);
      const parsedResolvedJid = normalizeNewsletterJid(parsedLink.resolvedJid);
      if (
        parsedLink.valid &&
        parsedResolvedJid &&
        parsedResolvedJid !== '120363403978278535@newsletter'
      ) {
        channelJid = parsedResolvedJid;
        tenantPlatform.updateResolvedChannelMeta(tenantBrand.userId, { channelJid, channelName });
        return { channelJid, channelName, channelUrl };
      }

      const candidateSockets: WASocket[] = [];
      const seenSocks = new Set<WASocket>();
      const pushSock = (s?: WASocket | null) => {
        if (s && !seenSocks.has(s)) {
          seenSocks.add(s);
          candidateSockets.push(s);
        }
      };
      pushSock(sock);
      for (const live of this.getAllLiveConnectedSockets()) {
        pushSock(live.sock);
      }
      pushSock(this.getAnyOpenNewsletterSocket(sock));

      const orderedLookupSockets = candidateSockets
        .sort((a, b) => {
          const aLimited = typeof (a as any)?.__alixIsRateLimited === 'function' && (a as any).__alixIsRateLimited() ? 1 : 0;
          const bLimited = typeof (b as any)?.__alixIsRateLimited === 'function' && (b as any).__alixIsRateLimited() ? 1 : 0;
          return aLimited - bLimited;
        })
        .slice(0, 4);

      if (parsedLink.valid && parsedLink.inviteCode) {
        const cleanInvite = normalizeChannelInviteCode(parsedLink.inviteCode) || parsedLink.inviteCode;
        for (const candidateSock of orderedLookupSockets) {
          // Use candidateSock strictly read-only for metadata lookup; NEVER call newsletterFollow!
          const resolved = await this.queryNewsletterInviteMultiStrategy(
            candidateSock,
            cleanInvite,
            channelName,
            timeoutMs,
            { includeMainChannelHints: false }
          );
          if (resolved?.jid && resolved.jid.endsWith('@newsletter')) {
            channelJid = resolved.jid;
            if (resolved.name) {
              channelName = resolved.name;
            }
            tenantPlatform.updateResolvedChannelMeta(tenantBrand.userId, {
              channelJid,
              channelName,
            });
            return { channelJid, channelName, channelUrl };
          }
        }
        const webHint = await fetchChannelInviteWebHint(cleanInvite, Math.min(timeoutMs, 4000)).catch(() => null);
        if (webHint?.jid && webHint.jid.endsWith('@newsletter')) {
          channelJid = webHint.jid;
          if (webHint.name) {
            channelName = webHint.name;
          }
          tenantPlatform.updateResolvedChannelMeta(tenantBrand.userId, {
            channelJid,
            channelName,
          });
          return { channelJid, channelName, channelUrl };
        }
      }
    } catch {}

    return { channelJid, channelName, channelUrl };
  }

  private buildBrandForwardContextInfo(params: {
    channelJid?: string | null;
    channelName?: string | null;
    channelUrl?: string | null;
    botName?: string | null;
    serverMessageId?: number;
  }): any {
    const cleanJid = normalizeNewsletterJid(params.channelJid || '');
    const cleanUrl = String(params.channelUrl || '').trim();
    const cleanName = String(params.channelName || params.botName || 'Official WhatsApp Channel').trim();
    const cleanBot = String(params.botName || cleanName).trim();

    if (cleanJid && cleanJid.endsWith('@newsletter')) {
      return {
        forwardingScore: 999,
        isForwarded: true,
        forwardedNewsletterMessageInfo: {
          newsletterJid: cleanJid,
          newsletterName: cleanName,
          serverMessageId: params.serverMessageId || 100,
          contentType: 1,
        },
      };
    }

    if (cleanUrl) {
      return {
        forwardingScore: 999,
        isForwarded: true,
        externalAdReply: {
          title: cleanName,
          body: cleanBot,
          sourceUrl: cleanUrl,
          mediaType: 1,
        },
      };
    }

    return undefined;
  }

  private async sendInstantWelcomeMessage(
    sock: WASocket,
    targetJid: string,
    phoneOverride?: string
  ): Promise<void> {
    const branding = this.resolveSessionBranding(phoneOverride, sock);
    const tenantBrand = branding.tenantBrand;
    const configuredWelcomeImg = tenantBrand
      ? (tenantBrand.logoUrl || CONNECTION_WELCOME_IMAGE_URL).trim()
      : (branding.globalSettings.menu_image_url || CONNECTION_WELCOME_IMAGE_URL).trim();
    const welcomeCaption = tenantBrand
      ? formatConnectionWelcomeMessage({
          botName: branding.effectiveBotName,
          ownerName: branding.effectiveOwnerName,
          prefix: branding.effectivePrefix,
          channelUrl: branding.effectiveChannelUrl,
          isTenantBrand: true,
          customConnectedMessage: tenantBrand.templates?.connectedMessage,
          menuFooter: tenantBrand.templates?.menuFooter,
          menuBio: tenantBrand.templates?.menuBio,
        })
      : branding.effectiveBotName !== 'MR ALI MD' || branding.effectivePrefix !== '.'
        ? formatConnectionWelcomeMessage({
            botName: branding.effectiveBotName,
            ownerName: branding.effectiveOwnerName,
            prefix: branding.effectivePrefix,
          })
        : CONNECTION_WELCOME_MESSAGE;

    let welcomeContextInfo: any = undefined;
    if (branding.channelForwardingEnabled) {
      if (tenantBrand) {
        let resolvedChannelJid = branding.effectiveChannelJid;
        let resolvedChannelName = branding.effectiveChannelName;
        if ((!resolvedChannelJid || !resolvedChannelJid.endsWith('@newsletter')) && branding.effectiveChannelUrl) {
          const resolved = await this.ensureTenantChannelResolved(sock, tenantBrand, 2500).catch(() => null);
          if (resolved?.channelJid) {
            resolvedChannelJid = resolved.channelJid;
            resolvedChannelName = resolved.channelName || resolvedChannelName;
          }
        }
        welcomeContextInfo = this.buildBrandForwardContextInfo({
          channelJid: resolvedChannelJid,
          channelName: resolvedChannelName,
          channelUrl: branding.effectiveChannelUrl,
          botName: branding.effectiveBotName,
        });
      } else {
        welcomeContextInfo = this.getChannelForwardContextInfo(branding.effectiveBotName);
      }
    }

    let welcomeImgBuffer: Buffer | null = null;
    try {
      welcomeImgBuffer = await withTimeout(
        resolveImageBuffer(configuredWelcomeImg),
        2500,
        'Welcome image resolve timeout'
      );
    } catch {
      welcomeImgBuffer = null;
    }

    if (welcomeImgBuffer && welcomeImgBuffer.length > 0) {
      try {
        const sentWelcome = await withTimeout(
          this.sendCachedBannerReply(sock, targetJid, {
            imageBuffer: welcomeImgBuffer,
            cacheKey: this.getMenuImageCacheKey(configuredWelcomeImg),
            caption: welcomeCaption,
            ...(welcomeContextInfo ? { contextInfo: welcomeContextInfo } : {}),
          }),
          7500,
          'Welcome image send timeout'
        );
        if (sentWelcome?.key?.id) {
          this.botSentMessageIds.add(sentWelcome.key.id);
        }
        return;
      } catch {
        // Fall through immediately to lightweight text so user sees connected confirmation right away
      }
    }

    const sentText = await withTimeout(
      sock.sendMessage(targetJid, {
        text: welcomeCaption,
        ...(welcomeContextInfo ? { contextInfo: welcomeContextInfo } : {}),
      }),
      8000,
      'Welcome text send timeout'
    );
    if (sentText?.key?.id) {
      this.botSentMessageIds.add(sentText.key.id);
    }
  }

  /**
   * Completes the initial app-state handshake ONCE on a brand-newly paired session
   * once `APP_STATE_SYNC_KEY_SHARE` (`myAppStateKeyId`) arrives from the phone.
   * Because heavy `RECENT` history sync is disabled for instant `.menu` latency, Baileys
   * skips `doAppStateSync()` in `chats.js` unless we explicitly trigger this sync across
   * `ALL_WA_PATCH_NAMES` (with critical-only fallback) — ensuring WhatsApp mobile exits
   * "Logging in..." cleanly within seconds instead of stalling.
   */
  private attachInitialLoginSyncCompletion(sock: WASocket, stateCreds: any): void {
    if (typeof (sock as any)?.resyncAppState !== 'function') return;
    let alreadySucceeded = false;
    let inFlight = false;
    let attemptsUsed = 0;
    let isOpen = false;
    let safetyWindowTimer: ReturnType<typeof setTimeout> | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let pendingSyncTimer: ReturnType<typeof setTimeout> | null = null;

    const cleanup = () => {
      if (safetyWindowTimer) {
        clearTimeout(safetyWindowTimer);
        safetyWindowTimer = null;
      }
      if (retryTimer) {
        clearTimeout(retryTimer);
        retryTimer = null;
      }
      if (pendingSyncTimer) {
        clearTimeout(pendingSyncTimer);
        pendingSyncTimer = null;
      }
      try {
        sock.ev.off('creds.update', onCredsUpdate);
        sock.ev.off('connection.update', onConnUpdate);
        sock.ev.off('messaging-history.status' as any, onHistoryStatus);
      } catch {}
    };

    const finalizeCounter = () => {
      try {
        const nextCounter = Math.max(1, Number(stateCreds?.accountSyncCounter || 0) + 1);
        if (stateCreds && typeof stateCreds === 'object') {
          stateCreds.accountSyncCounter = nextCounter;
        }
        sock.ev.emit('creds.update', { accountSyncCounter: nextCounter });
        (sock.ev as any).flush?.();
      } catch {}
    };

    const scheduleSync = (delayMs: number) => {
      if (alreadySucceeded || inFlight || pendingSyncTimer) return;
      pendingSyncTimer = setTimeout(() => {
        pendingSyncTimer = null;
        runInitialAppStateSync();
      }, delayMs);
      if (pendingSyncTimer.unref) pendingSyncTimer.unref();
    };

    const runInitialAppStateSync = () => {
      if (alreadySucceeded || inFlight) return;
      if (Number(stateCreds?.accountSyncCounter || 0) > 0) {
        alreadySucceeded = true;
        cleanup();
        return;
      }
      const openNow = isOpen || Boolean((sock as any)?.ws?.isOpen);
      const action = evaluateInitialAppStateSyncAction({
        isOpen: openNow && Boolean(stateCreds?.account || isOpen),
        hasMyAppStateKeyId: Boolean(stateCreds?.myAppStateKeyId),
        alreadySucceeded,
        attemptsUsed,
        maxAttempts: 3,
      });
      if (action === 'done') {
        cleanup();
        return;
      }
      if (action === 'wait') return;

      inFlight = true;
      attemptsUsed++;
      const { criticalFirst, secondaryRegular } = resolveInitialAppStateSyncCollections();
      void (async () => {
        let syncOk = false;
        try {
          // Sync critical collections FIRST (each w:sync:app:state IQ is bounded to 12s inside
          // Baileys chats.js with its own isolated 'resync-app-state' mutex so it never blocks
          // APP_STATE_SYNC_KEY_SHARE or piles up duplicate mutex waiters).
          await (sock as any).resyncAppState(criticalFirst, true);
          syncOk = true;
        } catch {
          syncOk = false;
        } finally {
          inFlight = false;
        }

        if (syncOk) {
          alreadySucceeded = true;
          cleanup();
          finalizeCounter();
          try {
            void (sock as any).sendPresenceUpdate?.('available')?.catch?.(() => {});
          } catch {}
          // Complete non-critical regular collections sequentially AFTER critical sync exits
          // "Logging in..." so it never contends for the app-state mutex during login dismissal.
          void Promise.resolve((sock as any).resyncAppState(secondaryRegular, true)).catch(() => {});
          return;
        }

        // Retry cleanly after 2s once the previous transaction actually settled
        // (do NOT poison accountSyncCounter = 1 on failure so reconnect retries cleanly).
        const nextAction = evaluateInitialAppStateSyncAction({
          isOpen: isOpen || Boolean((sock as any)?.ws?.isOpen),
          hasMyAppStateKeyId: Boolean(stateCreds?.myAppStateKeyId),
          alreadySucceeded: false,
          attemptsUsed,
          maxAttempts: 3,
        });
        if (nextAction === 'retry_sync' && (sock as any)?.ws?.isOpen) {
          if (retryTimer) clearTimeout(retryTimer);
          retryTimer = setTimeout(() => {
            retryTimer = null;
            runInitialAppStateSync();
          }, 2000);
          if (retryTimer.unref) retryTimer.unref();
        } else if (nextAction === 'done') {
          cleanup();
        }
      })();
    };

    const onCredsUpdate = (update: any) => {
      if (alreadySucceeded) return;
      if (Number(update?.accountSyncCounter || stateCreds?.accountSyncCounter || 0) > 0) {
        alreadySucceeded = true;
        cleanup();
        return;
      }
      if (update?.myAppStateKeyId || stateCreds?.myAppStateKeyId) {
        if (isOpen || (sock as any)?.ws?.isOpen) {
          scheduleSync(1200);
        }
      }
    };

    const onHistoryStatus = () => {
      if (alreadySucceeded) return;
      if (Number(stateCreds?.accountSyncCounter || 0) > 0) {
        alreadySucceeded = true;
        cleanup();
        return;
      }
      if (stateCreds?.myAppStateKeyId && (isOpen || (sock as any)?.ws?.isOpen)) {
        scheduleSync(1200);
      }
    };

    const onConnUpdate = (u: Partial<ConnectionState>) => {
      if (u.connection === 'open') {
        isOpen = true;
        try {
          (sock.ev as any).flush?.();
        } catch {}
        if (Number(stateCreds?.accountSyncCounter || 0) > 0) {
          alreadySucceeded = true;
          cleanup();
          return;
        }
        if (stateCreds?.myAppStateKeyId) {
          scheduleSync(1200);
        } else if (!safetyWindowTimer) {
          // Wait up to 35s for slow phones/Business accounts delivering APP_STATE_SYNC_KEY_SHARE;
          // do NOT set accountSyncCounter=1 if the key never arrived so reconnect retries cleanly.
          safetyWindowTimer = setTimeout(() => {
            safetyWindowTimer = null;
            if (stateCreds?.myAppStateKeyId) {
              runInitialAppStateSync();
            } else {
              cleanup();
            }
          }, 35_000);
          if (safetyWindowTimer.unref) safetyWindowTimer.unref();
        }
      } else if (u.receivedPendingNotifications && !alreadySucceeded) {
        isOpen = true;
        try {
          (sock.ev as any).flush?.();
        } catch {}
        if (Number(stateCreds?.accountSyncCounter || 0) > 0) {
          alreadySucceeded = true;
          cleanup();
          return;
        }
        if (stateCreds?.myAppStateKeyId) {
          scheduleSync(900);
        }
      } else if (u.connection === 'close') {
        cleanup();
      }
    };

    sock.ev.on('creds.update', onCredsUpdate);
    sock.ev.on('connection.update', onConnUpdate);
    sock.ev.on('messaging-history.status' as any, onHistoryStatus);
  }

  private warmUpSocketForInstantMenu(
    sock: WASocket,
    phoneOverride?: string,
    options?: { skipImageWarmup?: boolean }
  ): void {
    // 1. Flush Baileys initial event buffer across the connect + receivedPendingNotifications window
    //    so live commands & welcomes are never held back by Baileys' AwaitingInitialSync buffer!
    for (const delay of [20, 250, 900, 2200]) {
      const flushTimer = setTimeout(() => {
        try {
          (sock.ev as any).flush?.();
        } catch {}
      }, delay);
      if (flushTimer.unref) flushTimer.unref();
    }

    // 1b. Seed own LID <-> PN mapping immediately from creds.me so restored sessions always resolve
    //     owner commands & Signal device addressing cleanly even after a minimal vault restore.
    try {
      const meId = (sock as any)?.authState?.creds?.me?.id || sock?.user?.id;
      const meLid = (sock as any)?.authState?.creds?.me?.lid || (sock?.user as any)?.lid;
      const lidMapping = (sock as any)?.signalRepository?.lidMapping;
      if (
        meId &&
        meLid &&
        String(meLid).includes('@lid') &&
        typeof lidMapping?.storeLIDPNMappings === 'function'
      ) {
        void lidMapping
          .storeLIDPNMappings([
            {
              lid: String(meLid).replace(/:\d+@/, '@'),
              pn: String(meId).replace(/:\d+@/, '@'),
            },
          ])
          .catch(() => {});
      }
    } catch {}

    // 1c. Verify & replenish PreKeys on restored sockets shortly after open so incoming PreKey
    //     handshakes never stall with decryption failures after a Heroku dyno restart.
    const preKeyCheckTimer = setTimeout(() => {
      if (this.isShuttingDown) return;
      try {
        if ((sock as any)?.ws?.isOpen && typeof (sock as any)?.uploadPreKeysToServerIfRequired === 'function') {
          void (sock as any).uploadPreKeysToServerIfRequired().catch(() => {});
        }
      } catch {}
    }, 2500);
    if (preKeyCheckTimer.unref) preKeyCheckTimer.unref();

    // 2. Pre-warm configured menu banner & resolve official WhatsApp channel JID after welcome send
    const warmTimer = setTimeout(async () => {
      const branding = this.resolveSessionBranding(phoneOverride, sock);
      try {
        if (branding.tenantBrand) {
          if (branding.tenantBrand.channelUrl && !branding.effectiveChannelJid) {
            await this.ensureTenantChannelResolved(sock, branding.tenantBrand, 8500);
          }
        } else {
          await this.ensureForwardChannelResolved(sock, 8500);
        }
      } catch {}
      if (options?.skipImageWarmup) return;
      if (clusterBalancer.getHardwareProfile().isLowRam512MbTier && this.getMemoryPressureLevel() !== 'normal') {
        return;
      }
      try {
        const hasTenantLogo = Boolean(branding.tenantBrand?.logoUrl);
        if (!hasTenantLogo && branding.globalSettings.menu_image_enabled === 'false') return;
        const menuUrl = branding.effectiveMenuImageUrl;
        const buf = await resolveImageBuffer(menuUrl);
        if (buf && buf.length > 0) {
          await this.getOrPrepareImageMessage(sock, buf, this.getMenuImageCacheKey(menuUrl));
        }
      } catch {}
    }, 3500);
    if (warmTimer.unref) warmTimer.unref();

    // 3. Secondary retry at 9.5s in case MEX or 429 cooldown was still settling at 3.5s post-connect
    const retryChannelTimer = setTimeout(async () => {
      try {
        const branding = this.resolveSessionBranding(phoneOverride, sock);
        if (branding.tenantBrand) {
          if (branding.tenantBrand.channelUrl && !branding.effectiveChannelJid) {
            await this.ensureTenantChannelResolved(sock, branding.tenantBrand, 8500);
          }
        } else {
          const curJid = normalizeNewsletterJid(botDb.getSettings().menu_forward_channel_jid);
          if (!curJid || curJid === '120363403978278535@newsletter') {
            await this.ensureForwardChannelResolved(sock, 8500);
          }
        }
      } catch {}
    }, 9500);
    if (retryChannelTimer.unref) retryChannelTimer.unref();
  }

  private getAnyOpenNewsletterSocket(preferredSock?: WASocket | null): WASocket | null {
    if (preferredSock && typeof (preferredSock as any)?.newsletterMetadata === 'function') {
      return preferredSock;
    }
    if (this.sock && this.connectionState === 'open' && typeof (this.sock as any)?.newsletterMetadata === 'function') {
      return this.sock;
    }
    for (const entry of this.secondarySessions.values()) {
      if (entry?.sock && typeof (entry.sock as any)?.newsletterMetadata === 'function') {
        return entry.sock;
      }
    }
    return this.sock || null;
  }

  /**
   * Wraps sock.sendMessage so EVERY outgoing bot message (videos, photos, audio, text, menus)
   * is immediately cached in messageCache. When any recipient's WhatsApp client sends a Signal
   * `<receipt type="retry">`, Baileys `getMessage(key)` finds the exact encrypted proto and
   * re-delivers immediately instead of leaving the message stuck on a single tick (✓)!
   */
  private attachOutgoingRetryCache(sock: WASocket | null | undefined): void {
    if (!sock || (sock as any).__outgoingRetryCacheAttached) return;
    (sock as any).__outgoingRetryCacheAttached = true;
    (sock as any).__rateLimitGuarded = true;
    try {
      const ws = (sock as any).ws;
      if (ws && typeof ws.on === 'function' && !(ws as any).__safeErrGuard) {
        (ws as any).__safeErrGuard = true;
        ws.on('error', () => {});
      }
    } catch {}
    const origGroupMetadata =
      typeof (sock as any).groupMetadata === 'function'
        ? (sock as any).groupMetadata.bind(sock)
        : null;
    if (origGroupMetadata) {
      (sock as any).__rawGroupMetadata = origGroupMetadata;
      (sock as any).groupMetadata = async (jid: string) => getCachedGroupMetadata(sock, jid);
    }
    const origProfilePictureUrl =
      typeof (sock as any).profilePictureUrl === 'function'
        ? (sock as any).profilePictureUrl.bind(sock)
        : null;
    if (origProfilePictureUrl) {
      (sock as any).__rawProfilePictureUrl = origProfilePictureUrl;
      (sock as any).profilePictureUrl = async (jid: string, type: 'image' | 'preview' = 'image', timeoutMs?: number) =>
        getCachedProfilePictureUrl(sock, jid, type, timeoutMs);
    }
    const rateGate = getOrCreateSocketRateLimitGate(sock);
    const origSendPresenceUpdate =
      typeof (sock as any).sendPresenceUpdate === 'function'
        ? (sock as any).sendPresenceUpdate.bind(sock)
        : null;
    if (origSendPresenceUpdate) {
      (sock as any).sendPresenceUpdate = async (type: any, toJid?: string) => {
        if (rateGate.isCoolingDown(sock)) {
          return undefined;
        }
        try {
          return await origSendPresenceUpdate(type, toJid);
        } catch (presErr) {
          if (isRateOverlimitError(presErr)) {
            rateGate.noteRateOverlimit(sock);
            return undefined;
          }
          throw presErr;
        }
      };
    }
    const origSend = sock.sendMessage.bind(sock);
    (sock as any).sendMessage = async (jid: string, content: any, options?: any) => {
      const isDecorativeReact = Boolean(
        content &&
          typeof content === 'object' &&
          content.react &&
          !content.text &&
          !content.image &&
          !content.video &&
          !content.audio &&
          !content.document &&
          !content.sticker
      );
      if (isDecorativeReact && rateGate.isCoolingDown(sock)) {
        return undefined;
      }
      const sent = await withSerializedGroupSend(sock, jid, async () => {
        if (isDecorativeReact) {
          try {
            return await origSend(jid, content, options);
          } catch (reactErr) {
            if (isRateOverlimitError(reactErr)) {
              rateGate.noteRateOverlimit(sock);
              return undefined;
            }
            throw reactErr;
          }
        }
        return await rateGate.runWithRetry(() => origSend(jid, content, options), {
          maxRetries: 3,
          sock,
        });
      });
      try {
        if (sent?.key?.id && sent?.message) {
          cacheIncomingMessage(sent);
        }
      } catch {}
      return sent;
    };
    const origRelay = typeof sock.relayMessage === 'function' ? sock.relayMessage.bind(sock) : null;
    if (origRelay) {
      (sock as any).relayMessage = async (jid: string, message: any, opts?: any) => {
        const msgId = await withSerializedGroupSend(sock, jid, async () => {
          return await rateGate.runWithRetry(() => origRelay(jid, message, opts), {
            maxRetries: 3,
            sock,
          });
        });
        try {
          if (msgId && message && !message.protocolMessage && !message.reactionMessage) {
            cacheIncomingMessage({
              key: { remoteJid: jid, id: String(msgId), fromMe: true },
              message,
            });
          }
        } catch {}
        return msgId;
      };
    }
  }

  /**
   * Multi-strategy WhatsApp Channel invite -> `@newsletter` JID resolver:
   * Deduplicates concurrent lookups per invite code, caches recent hits, and delegates to the parallel
   * Baileys + w:mex (standard + `view_role: 'GUEST'`) + web-preview-enriched subscribed fallback + XML IQ solver.
   */
  private async queryNewsletterInviteMultiStrategy(
    activeSock: WASocket,
    inviteCode: string,
    expectedName?: string,
    timeoutMs: number = 6500,
    options?: { includeMainChannelHints?: boolean }
  ): Promise<{ jid: string; name?: string } | null> {
    const rawCode = String(inviteCode || '').trim();
    if (!rawCode || !activeSock) return null;
    if (rawCode.endsWith('@newsletter') && /^\d{12,}@newsletter$/i.test(rawCode)) {
      return { jid: rawCode.toLowerCase(), name: expectedName };
    }
    const cleanCode = normalizeChannelInviteCode(rawCode) || rawCode;
    if (!cleanCode) return null;

    const cacheKey = cleanCode.toLowerCase();
    const cached = this.resolvedChannelInviteCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now() && cached.jid.endsWith('@newsletter')) {
      return { jid: cached.jid, name: cached.name };
    }

    const inFlight = this.pendingChannelInviteLookups.get(cacheKey);
    if (inFlight) {
      return await inFlight;
    }

    const expectedNames: Array<string | null | undefined> = [expectedName];
    if (options?.includeMainChannelHints) {
      const settings = botDb.getSettings();
      expectedNames.push(settings.menu_forward_channel_name, settings.bot_name);
    }

    const lookupPromise = resolveChannelInviteMultiStrategyWithSocket(activeSock, cleanCode, {
      expectedNames,
      timeoutMs: Math.max(timeoutMs, 6500),
    })
      .then((res) => {
        if (res?.jid && res.jid.endsWith('@newsletter')) {
          this.resolvedChannelInviteCache.set(cacheKey, {
            jid: res.jid,
            name: res.name,
            expiresAt: Date.now() + 5 * 60 * 1000,
          });
          return res;
        }
        return null;
      })
      .catch(() => null)
      .finally(() => {
        if (this.pendingChannelInviteLookups.get(cacheKey) === lookupPromise) {
          this.pendingChannelInviteLookups.delete(cacheKey);
        }
      });

    this.pendingChannelInviteLookups.set(cacheKey, lookupPromise);
    return await lookupPromise;
  }

  /**
   * Resolves the configured official WhatsApp channel invite link (default:
   * https://whatsapp.com/channel/0029Vb78kB48kyyJDcRGII1m) into its live @newsletter JID
   * and latest post serverMessageId via multi-strategy MEX/IQ queries and caches both in bot_settings.
   */
  private async ensureForwardChannelResolved(
    sock?: WASocket | null,
    timeoutMs: number = 4500
  ): Promise<{ channelJid: string; channelName: string; channelUrl: string; serverMessageId?: number }> {
    const settings = botDb.getSettings();
    const channelUrl = this.getPrimaryChannelUrl();
    let channelJid = normalizeNewsletterJid(settings.menu_forward_channel_jid);
    if (channelJid === '120363403978278535@newsletter' && !channelUrl.includes('120363403978278535')) {
      channelJid = '';
      botDb.updateSetting('menu_forward_channel_jid', '');
    }
    let channelName = (
      settings.menu_forward_channel_name ||
      settings.bot_name ||
      'Official WhatsApp Channel'
    ).trim();
    let serverMessageId = Number(settings.menu_forward_channel_server_msg_id || 0) || undefined;

    const refreshLatestServerMsgId = async (targetSock: WASocket | null | undefined, jid: string) => {
      if (!jid || serverMessageId || typeof (targetSock as any)?.newsletterFetchMessages !== 'function') {
        return;
      }
      try {
        const res = await withTimeout(
          (targetSock as any).newsletterFetchMessages(jid, 1),
          2500,
          'newsletterFetchMessages timeout'
        );
        const sid = extractLatestNewsletterServerMsgId(res);
        if (sid && sid > 0) {
          serverMessageId = sid;
          botDb.updateSetting('menu_forward_channel_server_msg_id', String(sid));
        }
      } catch {}
    };

    if (channelJid && channelJid.endsWith('@newsletter')) {
      const activeSock = this.getAnyOpenNewsletterSocket(sock);
      if (!serverMessageId && activeSock) {
        void refreshLatestServerMsgId(activeSock, channelJid);
      }
      return { channelJid, channelName, channelUrl, serverMessageId };
    }

    try {
      const parsedLink = parseAutoJoinLink(channelUrl);
      const parsedResolvedJid = normalizeNewsletterJid(parsedLink.resolvedJid);
      if (
        parsedLink.valid &&
        parsedResolvedJid &&
        parsedResolvedJid !== '120363403978278535@newsletter'
      ) {
        channelJid = parsedResolvedJid;
        botDb.updateSetting('menu_forward_channel_jid', channelJid);
        const activeSock = this.getAnyOpenNewsletterSocket(sock);
        void refreshLatestServerMsgId(activeSock, channelJid);
        return { channelJid, channelName, channelUrl, serverMessageId };
      }

      // Check if bot_auto_joins already resolved this exact invite code earlier
      if (parsedLink.valid && parsedLink.inviteCode) {
        const cachedJoin = botDb
          .getAutoJoins()
          .find(
            (j) =>
              j.type === 'channel' &&
              j.invite_code === parsedLink.inviteCode &&
              normalizeNewsletterJid(j.resolved_jid) &&
              normalizeNewsletterJid(j.resolved_jid) !== '120363403978278535@newsletter'
          );
        const cachedJoinJid = normalizeNewsletterJid(cachedJoin?.resolved_jid);
        if (cachedJoinJid) {
          channelJid = cachedJoinJid;
          botDb.updateSetting('menu_forward_channel_jid', channelJid);
          if (
            cachedJoin?.title &&
            (!settings.menu_forward_channel_name ||
              settings.menu_forward_channel_name === 'Official WhatsApp Channel')
          ) {
            channelName = cachedJoin.title;
            botDb.updateSetting('menu_forward_channel_name', channelName);
          }
          const activeSock = this.getAnyOpenNewsletterSocket(sock);
          void refreshLatestServerMsgId(activeSock, channelJid);
          return { channelJid, channelName, channelUrl, serverMessageId };
        }
      }

      const candidateSockets: WASocket[] = [];
      const seenSocks = new Set<WASocket>();
      const pushSock = (s?: WASocket | null) => {
        if (s && !seenSocks.has(s)) {
          seenSocks.add(s);
          candidateSockets.push(s);
        }
      };
      pushSock(sock);
      for (const live of this.getAllLiveConnectedSockets()) {
        pushSock(live.sock);
      }
      pushSock(this.getAnyOpenNewsletterSocket(sock));

      if (candidateSockets.length > 0 && parsedLink.valid && parsedLink.inviteCode) {
        for (const candidateSock of candidateSockets) {
          const resolved = await this.queryNewsletterInviteMultiStrategy(
            candidateSock,
            parsedLink.inviteCode,
            channelName,
            timeoutMs,
            { includeMainChannelHints: true }
          );
          if (resolved?.jid && resolved.jid.endsWith('@newsletter')) {
            channelJid = resolved.jid;
            botDb.updateSetting('menu_forward_channel_jid', channelJid);
            if (
              resolved.name &&
              isGenericChannelLabel(settings.menu_forward_channel_name)
            ) {
              channelName = resolved.name;
              botDb.updateSetting('menu_forward_channel_name', resolved.name);
            }
            const followPromise = this.followNewsletterJidOnSocket(candidateSock, channelJid).catch(() => ({
              followed: false,
            }));
            void followPromise.then((followRes) => {
              try {
                const matchingJoins = botDb
                  .getAutoJoins()
                  .filter((j) => j.type === 'channel' && j.invite_code === parsedLink.inviteCode);
                for (const row of matchingJoins) {
                  const updatedTitle =
                    resolved.name && isGenericChannelLabel(row.title) ? resolved.name : row.title || undefined;
                  botDb.updateAutoJoinJid(row.id, channelJid, updatedTitle);
                  if (followRes?.followed && row.last_status === 'failed') {
                    botDb.updateAutoJoinStatus(row.id, 'success', null, channelJid);
                  }
                }
              } catch {}
            });
            void refreshLatestServerMsgId(candidateSock, channelJid);
            this.addLog(`📢 Resolved official channel JID: ${channelJid} (${channelName})`, 'success');
            return { channelJid, channelName, channelUrl, serverMessageId };
          }
        }
      }
    } catch (err: any) {
      console.warn(`[ensureForwardChannelResolved] Could not resolve ${channelUrl}: ${err?.message || err}`);
    }

    try {
      const firstChannel = botDb
        .getAutoJoins()
        .find((j) => {
          const jid = normalizeNewsletterJid(j.resolved_jid);
          return j.type === 'channel' && Boolean(jid) && jid !== '120363403978278535@newsletter';
        });
      const fallbackJid = normalizeNewsletterJid(firstChannel?.resolved_jid);
      if (fallbackJid) {
        channelJid = fallbackJid;
        botDb.updateSetting('menu_forward_channel_jid', channelJid);
      }
    } catch {}

    return { channelJid, channelName, channelUrl, serverMessageId };
  }

  /**
   * Sends modern WhatsApp interactive native-flow buttons & selectable list messages.
   * Uses top-level { interactiveMessage } (no viewOnceMessage wrapper, no <bot biz_bot="1"/>)
   * and strips forwarding/ad metadata from contextInfo so both .pair and .menu/.swipemenu
   * deliver reliably with buttons visible to all recipients.
   */
  public async sendInteractiveMessage(
    sock: WASocket,
    remoteJid: string,
    options: {
      bodyText: string;
      title?: string;
      footer?: string;
      imageBuffer?: Buffer | null;
      imageCacheKey?: string;
      videoBuffer?: Buffer | { url: string } | null;
      videoMimetype?: string;
      requireMedia?: boolean;
      buttons: Array<{
        name: 'quick_reply' | 'cta_url' | 'single_select' | 'cta_copy';
        buttonParamsJson: string;
      }>;
      contextInfo?: any;
      mentions?: string[];
      quoted?: any;
      fallbackPayload?: any;
      directNativeFlow?: boolean;
    }
  ): Promise<any> {
    try {
      const validButtons = options.buttons.filter(
        (b) =>
          b.name === 'quick_reply' ||
          b.name === 'cta_url' ||
          b.name === 'single_select' ||
          b.name === 'cta_copy'
      );
      if (validButtons.length === 0) return null;

      let headerObj: any = { title: options.title || '' };

      const hasVideoPayload =
        options.videoBuffer &&
        (Buffer.isBuffer(options.videoBuffer)
          ? options.videoBuffer.length > 0
          : typeof (options.videoBuffer as any)?.url === 'string' &&
            Boolean((options.videoBuffer as any).url));

      if (hasVideoPayload) {
        const preparedVid = await withTimeout(
          prepareWAMessageMedia(
            {
              video: options.videoBuffer as any,
              mimetype: options.videoMimetype || 'video/mp4',
            },
            {
              upload: sock.waUploadToServer,
              mediaUploadTimeoutMs: 45_000,
            } as any
          ),
          45_000,
          'Interactive video upload timed out'
        );
        if (preparedVid?.videoMessage) {
          headerObj = {
            title: options.title || '',
            hasMediaAttachment: true,
            videoMessage: preparedVid.videoMessage,
          };
        } else if (options.requireMedia) {
          return null;
        }
      } else if (options.imageBuffer && options.imageBuffer.length > 0) {
        const preparedImg = await this.getOrPrepareImageMessage(
          sock,
          options.imageBuffer,
          options.imageCacheKey
        );
        if (preparedImg) {
          headerObj = {
            title: options.title || '',
            hasMediaAttachment: true,
            imageMessage: preparedImg,
          };
        } else if (options.requireMedia) {
          return null;
        }
      } else if (options.requireMedia) {
        return null;
      }

      const cleanContextInfo = sanitizeInteractiveContextInfo(
        options.contextInfo,
        options.mentions
      );

      const interactiveMessage = proto.Message.InteractiveMessage.create({
        body: proto.Message.InteractiveMessage.Body.create({ text: options.bodyText }),
        footer: proto.Message.InteractiveMessage.Footer.create({
          text: options.footer || '🔥 Powered by MR ALI MD • 24/7 Active',
        }),
        header: proto.Message.InteractiveMessage.Header.create(headerObj),
        nativeFlowMessage: proto.Message.InteractiveMessage.NativeFlowMessage.create({
          buttons: validButtons,
        }),
        ...(cleanContextInfo ? { contextInfo: cleanContextInfo } : {}),
      });

      const messageContent = buildTopLevelInteractiveMessageContent(interactiveMessage);
      const relayUserJid = resolveInteractiveUserJid(remoteJid, sock.user as any, this.userJid);
      const additionalNodes = buildInteractiveRelayAdditionalNodes(remoteJid, 'native_flow');

      const relayInteractive = async (quotedArg?: any) => {
        const waMsg = generateWAMessageFromContent(remoteJid, messageContent as any, {
          ...(quotedArg ? { quoted: quotedArg } : {}),
          userJid: relayUserJid,
        } as any);

        if (waMsg?.key?.id) {
          this.botSentMessageIds.add(waMsg.key.id);
          if (waMsg.message) {
            cacheIncomingMessage({
              key: { remoteJid, id: waMsg.key.id, fromMe: true },
              message: waMsg.message,
            });
          }
        }

        await sock.relayMessage(remoteJid, waMsg.message!, {
          messageId: waMsg.key.id!,
          additionalNodes,
        } as any);

        return waMsg;
      };

      try {
        return await relayInteractive(options.quoted);
      } catch (quotedErr) {
        if (options.quoted) {
          return await relayInteractive(undefined);
        }
        throw quotedErr;
      }
    } catch (interactiveErr: any) {
      console.warn(`[sendInteractiveMessage] Interactive message relay notice: ${interactiveErr?.message}`);
      return null;
    }
  }

  /**
   * Sends a swipeable 10-card WhatsApp CarouselMessage displaying 100% of all 14 categories
   * and all active commands (+ custom plugins) in uniform-height cards.
   */
  public async sendMenuCarouselMessage(
    sock: WASocket,
    remoteJid: string,
    options: {
      botName: string;
      ownerName: string;
      prefix: string;
      imageBuffer?: Buffer | null;
      imageCacheKey?: string;
      channelUrl?: string;
      isTenantBrand?: boolean;
      contextInfo?: any;
      quoted?: any;
    }
  ): Promise<any> {
    try {
      const { FEI_COMMANDS_CATALOG } = await import('../bot/commandCatalog.ts');
      const { buildUniformSwipeMenuCards } = await import('../bot/swipeMenuBuilder.ts');

      let sharedImageMsg: any = null;
      if (options.imageBuffer && options.imageBuffer.length > 0) {
        sharedImageMsg = await this.getOrPrepareImageMessage(
          sock,
          options.imageBuffer,
          this.getMenuImageCacheKey(options.imageCacheKey || '')
        );
      }

      const customCmds = botDb.getEnabledCommands().filter((c) => c.enabled !== 0);
      const uniformCards = buildUniformSwipeMenuCards({
        prefix: options.prefix,
        ownerName: options.ownerName,
        customCommands: customCmds,
      });

      const waChannelUrl = options.isTenantBrand
        ? String(options.channelUrl || '').trim()
        : String(options.channelUrl || this.getPrimaryChannelUrl()).trim();
      const cards = uniformCards.map((card) => {
        const headerObj: any = sharedImageMsg
          ? {
              title: card.title,
              subtitle: card.subtitle,
              hasMediaAttachment: true,
              imageMessage: sharedImageMsg,
            }
          : {
              title: card.title,
              subtitle: card.subtitle,
            };

        const cardButtons: any[] = [
          {
            name: 'quick_reply',
            buttonParamsJson: JSON.stringify({
              display_text: card.buttonLabel,
              id: card.buttonId,
            }),
          },
          {
            name: 'quick_reply',
            buttonParamsJson: JSON.stringify({
              display_text: '📚 All Menu',
              id: `${options.prefix}menu`,
            }),
          },
        ];
        if (waChannelUrl) {
          cardButtons.push({
            name: 'cta_url',
            buttonParamsJson: JSON.stringify({
              display_text: '🟢 WA Channel',
              url: waChannelUrl,
              merchant_url: waChannelUrl,
            }),
          });
        }

        return proto.Message.InteractiveMessage.create({
          header: proto.Message.InteractiveMessage.Header.create(headerObj),
          body: proto.Message.InteractiveMessage.Body.create({
            text: card.bodyText,
          }),
          footer: proto.Message.InteractiveMessage.Footer.create({
            text: card.footerText,
          }),
          nativeFlowMessage: proto.Message.InteractiveMessage.NativeFlowMessage.create({
            buttons: cardButtons,
          }),
        });
      });

      const totalVisibleCommands = uniformCards.reduce((sum, c) => sum + c.commands.length, 0);
      const cleanContextInfo = sanitizeInteractiveContextInfo(options.contextInfo);
      const carouselInteractive = proto.Message.InteractiveMessage.create({
        body: proto.Message.InteractiveMessage.Body.create({
          text: `╭───〔 ✦ *${options.botName.toUpperCase()}* ✦ 〕\n│ 🎠 *Interactive Swipe Menu*\n│ 🟢 *Status:* Online 24/7\n│ 🔧 *Prefix:* [ ${options.prefix} ]\n│ 📦 *Commands:* ${totalVisibleCommands || FEI_COMMANDS_CATALOG.length} Ready\n╰─────────────────\n\n➤ Swipe left or right to browse all categories.`,
        }),
        footer: proto.Message.InteractiveMessage.Footer.create({
          text: `✦ Powered by ${options.ownerName} • Swipe Cards ➡️`,
        }),
        carouselMessage: proto.Message.InteractiveMessage.CarouselMessage.create({
          cards,
          messageVersion: 1,
        }),
        ...(cleanContextInfo ? { contextInfo: cleanContextInfo } : {}),
      });

      const messageContent = buildTopLevelInteractiveMessageContent(carouselInteractive);
      const relayUserJid = resolveInteractiveUserJid(remoteJid, sock.user as any, this.userJid);
      const additionalNodes = buildInteractiveRelayAdditionalNodes(remoteJid, 'carousel');

      const relayCarousel = async (quotedArg?: any) => {
        const waMsg = generateWAMessageFromContent(remoteJid, messageContent as any, {
          ...(quotedArg ? { quoted: quotedArg } : {}),
          userJid: relayUserJid,
        } as any);

        if (waMsg?.key?.id) {
          this.botSentMessageIds.add(waMsg.key.id);
          if (waMsg.message) {
            cacheIncomingMessage({
              key: { remoteJid, id: waMsg.key.id, fromMe: true },
              message: waMsg.message,
            });
          }
        }

        await sock.relayMessage(remoteJid, waMsg.message!, {
          messageId: waMsg.key.id!,
          additionalNodes,
        } as any);

        return waMsg;
      };

      try {
        return await relayCarousel(options.quoted);
      } catch (quotedErr) {
        if (options.quoted) {
          return await relayCarousel(undefined);
        }
        throw quotedErr;
      }
    } catch (carouselErr: any) {
      console.warn(`[sendMenuCarouselMessage] Carousel relay notice: ${carouselErr?.message}`);
      return null;
    }
  }

  public async initWhatsApp(forPairingNumber?: string, requestedMode?: CompanionMode): Promise<WASocket> {
    if (
      this.isInitializing &&
      !forPairingNumber &&
      this.initStartedAt &&
      Date.now() - this.initStartedAt < 45_000 &&
      this.sock
    ) {
      return this.sock;
    }
    if (this.reconnectTimeout) {
      clearTimeout(this.reconnectTimeout);
      this.reconnectTimeout = null;
    }
    this.isInitializing = true;
    this.initStartedAt = Date.now();

    try {
      if (forPairingNumber) {
        this.clearSessionBootRecoveryTracking(forPairingNumber);
        this.clearSessionBootRecoveryTracking('primary');
      }
      if (!fs.existsSync(this.sessionDir)) {
        fs.mkdirSync(this.sessionDir, { recursive: true });
      }

      const logger = pino({ level: 'silent' });
      const { state, saveCreds } = await useMultiFileAuthState(this.sessionDir);

      // Clean up previous socket instance listeners safely
      if (this.sock) {
        try {
          this.sock.ev.removeAllListeners('connection.update');
          this.sock.ev.removeAllListeners('creds.update');
          this.sock.ev.removeAllListeners('messages.upsert');
          this.sock.end(undefined);
        } catch {
          // ignore
        }
        this.sock = null;
      }

      this.connectingStartedAt = forPairingNumber ? null : Date.now();
      this.setConnectionState(forPairingNumber ? 'pairing' : 'connecting');
      const companionMode: CompanionMode = forPairingNumber
        ? resolvePairingHandshakeMode(requestedMode)
        : readCompanionMode(this.sessionDir);
      if (forPairingNumber) {
        writeCompanionMode(this.sessionDir, companionMode);
      } else if (!fs.existsSync(path.join(this.sessionDir, COMPANION_MODE_FILE))) {
        writeCompanionMode(this.sessionDir, companionMode);
      }
      const waVersion = await this.getLatestWaVersion();
      this.addLog(
        `Connecting to WhatsApp servers (v${waVersion.join('.')}, ${describeCompanionMode(companionMode)} identity)...`,
        'info'
      );

      // Use makeCacheableSignalKeyStore to prevent signal key caching desyncs
      // Skip heavy RECENT/PUSH_NAME/STATUS history blobs (keep INITIAL_BOOTSTRAP for LID mappings)
      // so newly paired devices respond to .menu immediately without a 20s sync storm!
      const isFreshLoginSync = !forPairingNumber && shouldFireInitQueriesForCreds(state.creds, false);
      let schedulePrimaryBackupRef: ((force?: boolean, syncOptions?: { skipCloudSync?: boolean }) => void) | null = null;
      const monitoredPrimaryKeys = createMonitoredSignalKeyStore(state.keys as any, {
        onKeysMutated: () => {
          schedulePrimaryBackupRef?.(false);
        },
      });
      let primarySockRef: WASocket | null = null;
      const sock = makeWASocket({
        version: waVersion,
        auth: {
          creds: state.creds,
          keys: makeCacheableSignalKeyStore(monitoredPrimaryKeys as any, logger, this.createBoundedSignalKeyCache()),
        },
        logger,
        printQRInTerminal: false,
        browser: getBrowserForCompanionMode(companionMode),
        qrTimeout: forPairingNumber ? 120000 : 60000,
        fireInitQueries: isFreshLoginSync || Boolean(forPairingNumber),
        syncFullHistory: false,
        shouldSyncHistoryMessage: shouldSyncBotHistoryMessage,
        markOnlineOnConnect: true,
        generateHighQualityLinkPreview: false,
        enableRecentMessageCache: true,
        enableAutoSessionRecreation: true,
        connectTimeoutMs: 60000,
        defaultQueryTimeoutMs: 60000,
        keepAliveIntervalMs: 15000,
        msgRetryCounterCache: this.createBoundedMsgRetryCache(),
        userDevicesCache: this.baileysUserDevicesCache,
        placeholderResendCache: this.createBoundedPlaceholderResendCache(),
        callOfferCache: this.baileysCallOfferCache,
        cachedGroupMetadata: async (jid: string) =>
          (await getCachedGroupMetadata(primarySockRef, jid).catch(() => undefined)) || undefined,
        getMessage: async (key: any) => getBaileysMessageForRetry(key),
      });
      primarySockRef = sock;

      (sock as any).__isAndroidCompanion = isAndroidCompanionMode(companionMode);
      this.attachOutgoingRetryCache(sock);
      if (isFreshLoginSync || Boolean(forPairingNumber)) {
        this.attachInitialLoginSyncCompletion(sock, state.creds);
      }
      this.sock = sock;

      // 15s pre-open handshake guard for freshly paired primary sessions:
      // gives healthy CB:success + pre-key upload room to finish without thrashing reconnects.
      let primaryPreOpenStallTimer: ReturnType<typeof setTimeout> | null = null;
      const clearPrimaryPreOpenStallTimer = () => {
        if (primaryPreOpenStallTimer) {
          clearTimeout(primaryPreOpenStallTimer);
          primaryPreOpenStallTimer = null;
        }
      };
      const clearPrimaryPairWatchdogs = () => {
        if (this.primaryPairHelloWatchdog) {
          clearTimeout(this.primaryPairHelloWatchdog);
          this.primaryPairHelloWatchdog = null;
        }
        if (this.primaryPairPostLoginWatchdog) {
          clearTimeout(this.primaryPairPostLoginWatchdog);
          this.primaryPairPostLoginWatchdog = null;
        }
      };
      clearPrimaryPairWatchdogs();
      if (isFreshLoginSync && this.isCredsPaired(state.creds) && !this.welcomeMessageSent) {
        primaryPreOpenStallTimer = setTimeout(() => {
          primaryPreOpenStallTimer = null;
          if (
            this.isShuttingDown ||
            this.isResetting ||
            this.sock !== sock ||
            this.connectionState === 'open' ||
            this.welcomeMessageSent
          ) {
            return;
          }
          const stallDecision = evaluatePreOpenLoginRecovery({
            companionMode,
            preOpenAttempts: this.primaryPreOpenLoginAttempts,
            hasEverOpened: false,
            stalledConnecting: true,
            accountSyncCounter: Number((state.creds as any)?.accountSyncCounter || 0),
            credsPlatform: (state.creds as any)?.platform,
          });
          if (stallDecision.action === 'retry') {
            this.primaryPreOpenLoginAttempts++;
            if (stallDecision.nextCompanionMode !== companionMode) {
              writeCompanionMode(this.sessionDir, stallDecision.nextCompanionMode);
            }
            if (stallDecision.switchedToChrome) {
              const pPhone = (this.phoneNumber || '').replace(/\D/g, '');
              if (pPhone && (companionMode === 'android' || companionMode === 'smb_android')) {
                this.recordAndroidPairFailure(pPhone, companionMode);
              }
              this.addLog(
                `Primary login stalled on "Logging in..." (${describeCompanionMode(companionMode)}). Switching to Chrome Web companion & reviving cleanly...`,
                'warn'
              );
            } else {
              this.addLog(
                `Primary login handshake stalled >15s — forcing clean socket retry (attempt #${this.primaryPreOpenLoginAttempts})...`,
                'warn'
              );
            }
            try {
              sock.ev.removeAllListeners('connection.update');
              sock.ev.removeAllListeners('creds.update');
              sock.ev.removeAllListeners('messages.upsert');
              sock.end(undefined);
            } catch {}
            if (this.sock === sock) {
              this.sock = null;
            }
            this.setConnectionState('close');
            this.schedulePrimaryReconnect(
              stallDecision.retryDelayMs,
              'Retrying primary WhatsApp login handshake...'
            );
          }
        }, 15_000);
        if (primaryPreOpenStallTimer.unref) primaryPreOpenStallTimer.unref();
      }

      // Save creds.json fast on every creds.update, and DEBOUNCE heavy SQLite/full-archive
      // backups so post-connect creds.update bursts never freeze the event loop during first .menu!
      let pendingCredsSave: Promise<void> = Promise.resolve();
      const persistPairedSessionBackup = async (
        force = false,
        syncOptions?: { skipCloudSync?: boolean }
      ) => {
        try {
          if (force) {
            try {
              await pendingCredsSave;
              await saveCreds();
            } catch {}
          }
          const credsPath = path.join(this.sessionDir, 'creds.json');
          let raw: string;
          try {
            raw = await fs.promises.readFile(credsPath, 'utf-8');
          } catch {
            return;
          }
          let creds = JSON.parse(raw);
          if (!this.isCredsPaired(creds)) {
            try {
              await pendingCredsSave;
              await saveCreds();
              raw = await fs.promises.readFile(credsPath, 'utf-8');
              creds = JSON.parse(raw);
            } catch {}
          }
          if (!this.isCredsPaired(creds)) return;

          const phone = creds.me?.id
            ? String(creds.me.id).split(':')[0].split('@')[0].replace(/\D/g, '')
            : (this.phoneNumber || 'primary');
          const userJid = creds.me?.id ? `${phone}@s.whatsapp.net` : (this.userJid || undefined);
          const sessionString = 'ALIXMD~' + Buffer.from(raw).toString('base64');

          this.phoneNumber = phone;
          this.userJid = userJid || `${phone}@s.whatsapp.net`;

          botDb.saveSessionBackup({
            sessionId: phone,
            phoneNumber: phone,
            userJid,
            credsJson: raw,
            sessionString,
            connectedAt: this.connectedAt || Date.now(),
          });

          botDb.upsertConnectedAccount({
            phoneNumber: phone,
            userJid,
            displayName: creds.me?.name || 'ALI-MD Paired Account',
            status: 'active',
          });

          await this.syncSessionDirToDatabaseAsync(phone, this.sessionDir, true, force, syncOptions);

          const dataDir = this.dataRoot;
          await fs.promises.mkdir(dataDir, { recursive: true });
          const backupFile = path.join(dataDir, 'session_backup.json');
          await fs.promises.writeFile(
            backupFile,
            JSON.stringify({
              phoneNumber: phone,
              userJid,
              credsRaw: raw,
              sessionString,
              updatedAt: Date.now(),
            })
          );
        } catch (err: any) {
          console.warn(`[persistPairedSessionBackup] ${err.message}`);
        }
      };

      const scheduleSessionBackupSync = (
        force = false,
        syncOptions?: { skipCloudSync?: boolean }
      ) => {
        if (this.sessionBackupTimer) {
          if (!force) return; // Keep existing timer running without resetting/spamming
          clearTimeout(this.sessionBackupTimer);
        }
        const delayMs = force ? PAIRING_DB_SYNC_DELAY_MS : 25_000;
        this.sessionBackupTimer = setTimeout(() => {
          this.sessionBackupTimer = null;
          void persistPairedSessionBackup(force, syncOptions);
        }, delayMs);
        if (this.sessionBackupTimer.unref) {
          this.sessionBackupTimer.unref();
        }
      };
      schedulePrimaryBackupRef = scheduleSessionBackupSync;

      const syncCredentialsBackup = async () => {
        try {
          await saveCreds();
          scheduleSessionBackupSync(false);
        } catch (err: any) {
          console.warn(`[syncCredentialsBackup] ${err.message}`);
        }
      };

      sock.ev.on('creds.update', () => {
        pendingCredsSave = pendingCredsSave.then(() => syncCredentialsBackup()).catch(() => {});
      });
      this.activeCredsFlushers.set('primary', async () => {
        await pendingCredsSave;
        await saveCreds();
      });

      sock.ev.on('connection.update', async (update: Partial<ConnectionState>) => {
        // Ignore stale events from any superseded socket instance so old closes never kill a fresh socket
        if (this.sock !== sock) return;
        if ((update as any).isNewLogin) {
          if (this.primaryPairHelloWatchdog) {
            clearTimeout(this.primaryPairHelloWatchdog);
            this.primaryPairHelloWatchdog = null;
          }
          const curPrimaryMode = readCompanionMode(this.sessionDir);
          const alignedPrimaryMode = reconcileCompanionModeWithCredsPlatform(
            curPrimaryMode,
            (state.creds as any)?.platform
          );
          if (alignedPrimaryMode !== curPrimaryMode) {
            writeCompanionMode(this.sessionDir, alignedPrimaryMode);
          }
          pendingCredsSave = pendingCredsSave.then(() => saveCreds()).catch(() => {});
          if (!this.primaryPairPostLoginWatchdog && !this.welcomeMessageSent && !this.isShuttingDown) {
            this.primaryPairPostLoginWatchdog = setTimeout(async () => {
              this.primaryPairPostLoginWatchdog = null;
              if (this.isShuttingDown || this.isResetting || this.sock !== sock || this.connectionState === 'open' || this.welcomeMessageSent) {
                return;
              }
              try {
                await pendingCredsSave;
                await saveCreds();
              } catch {}
              const latestMode = readCompanionMode(this.sessionDir);
              const reAligned = reconcileCompanionModeWithCredsPlatform(latestMode, (state.creds as any)?.platform);
              if (reAligned !== latestMode) {
                writeCompanionMode(this.sessionDir, reAligned);
              } else if (reAligned !== 'chrome') {
                this.primaryPreOpenLoginAttempts = Math.max(1, this.primaryPreOpenLoginAttempts);
              }
              this.addLog(
                `Primary pairing socket stalled >10s after isNewLogin — handing off directly to finalize connection (${describeCompanionMode(reAligned)})...`,
                'warn'
              );
              try {
                sock.ev.removeAllListeners('connection.update');
                sock.ev.removeAllListeners('creds.update');
                sock.ev.removeAllListeners('messages.upsert');
                sock.end(undefined);
              } catch {}
              if (this.sock === sock) {
                this.sock = null;
              }
              this.setConnectionState('close');
              this.schedulePrimaryReconnect(150, 'Finalizing primary WhatsApp login handshake...');
            }, 10_000);
            if (this.primaryPairPostLoginWatchdog.unref) this.primaryPairPostLoginWatchdog.unref();
          }
        }
        const { connection, lastDisconnect } = update;

        if (connection === 'open') {
          clearPrimaryPreOpenStallTimer();
          clearPrimaryPairWatchdogs();
          this.setConnectionState('open');
          this.workerStatus = 'operational';
          this.connectedAt = Date.now();
          this.lastActivityAt = Date.now();
          this.pairingCode = null; // Clear code upon connect
          this.isPairingInProgress = false;
          this.reconnectAttempts = 0; // Reset backoff counter on successful connection
          this.primaryPreOpenLoginAttempts = 0;
          this.primaryWatchdogProbeFailures = 0;

          const meId = sock.user?.id || '';
          const cleanMePhone = meId ? meId.split(':')[0].split('@')[0].replace(/\D/g, '') : '';
          this.userJid = cleanMePhone ? cleanMePhone + '@s.whatsapp.net' : null;
          this.phoneNumber = cleanMePhone || this.phoneNumber;
          if (this.phoneNumber) {
            this.clearAndroidPairFailure(this.phoneNumber);
          }
          this.markSessionOpenedSinceBoot(this.phoneNumber || cleanMePhone || 'primary');

          if (this.phoneNumber) {
            applyTenantBindingForPhone(this.sessionDir, this.phoneNumber);
            const displayName = sock.user?.name || 'ALI-MD Paired Account';
            botDb.upsertConnectedAccount({
              phoneNumber: this.phoneNumber,
              userJid: this.userJid,
              displayName,
              status: 'active',
            });
            this.lastPairedEvent = {
              phoneNumber: this.phoneNumber,
              displayName,
              method: this.pendingPrimaryPairMethod || 'code',
              pairedAt: Date.now(),
            };
            this.pendingPrimaryPairMethod = null;
          }

          this.addLog('Your bot is successfully connected and operational 24/7! ✅', 'success');

          // Immediately flush initial event buffer & pre-warm menu banner upload for 0ms first .menu!
          const isStartupReconnect = this.welcomeMessageSent;
          this.warmUpSocketForInstantMenu(sock, this.phoneNumber || cleanMePhone || undefined);
          if (!isStartupReconnect) {
            void persistPairedSessionBackup(true, { skipCloudSync: false }).then(() => {
              if (this.resolveConfiguredPrimaryUrl()) {
                void this.pushWorkerVaultToPrimaryNow(4000).catch(() => false);
              }
            });
            // Follow-up post-handshake flushes after WhatsApp delivers initial app-state-sync & PreKeys (12s & 30s)
            const postHandshakePrimaryTimer = setTimeout(() => {
              if (!this.isShuttingDown && this.sock === sock && this.connectionState === 'open') {
                void persistPairedSessionBackup(true, { skipCloudSync: false });
              }
            }, 12_000);
            if (postHandshakePrimaryTimer.unref) postHandshakePrimaryTimer.unref();
            const lateSettledPrimaryTimer = setTimeout(() => {
              if (!this.isShuttingDown && this.sock === sock && this.connectionState === 'open') {
                void persistPairedSessionBackup(true, { skipCloudSync: false });
              }
            }, 30_000);
            if (lateSettledPrimaryTimer.unref) lateSettledPrimaryTimer.unref();
          } else {
            scheduleSessionBackupSync(true, { skipCloudSync: true });
            // Push any startup PreKey uploads / Signal noise-key rotations after handshake settles
            const settledReconnectPrimaryTimer = setTimeout(() => {
              if (!this.isShuttingDown && this.sock === sock && this.connectionState === 'open') {
                void persistPairedSessionBackup(true, { skipCloudSync: false });
              }
            }, 18_000);
            if (settledReconnectPrimaryTimer.unref) settledReconnectPrimaryTimer.unref();
          }

          // Send automatic connection message once per session (non-blocking so commands are never queued behind it)
          if (!this.welcomeMessageSent && this.userJid) {
            this.welcomeMessageSent = true;
            await this.waitForCloudVaultBootstrap(5000);
            // Every newly connected user starts in PUBLIC mode with Auto TikTok HD (ALL: DM + Groups) enabled by default,
            // without overwriting any already-saved preferences restored from SQLite / Cloud Vault.
            const existingSettings = botDb.getSettings();
            if (!this.phoneNumber || !existingSettings[`bot_mode_session_${this.phoneNumber}`]) {
              botDb.setSessionBotMode(this.phoneNumber, 'public', true, { timestamp: 1 });
            }
            if (!this.phoneNumber || !existingSettings[`session_prefs_${this.phoneNumber}`]) {
              botDb.updateSessionFeaturePrefs(
                this.phoneNumber,
                { autoTiktok: true, autoTiktokScope: 'all' },
                { timestamp: 1 }
              );
            }
            const targetWelcomeJid = this.userJid;
            const welcomePhone = this.phoneNumber || cleanMePhone || undefined;
            void (async () => {
              try {
                await this.sendInstantWelcomeMessage(sock, targetWelcomeJid, welcomePhone);
                this.addLog('Automatic welcome message with portrait image sent to paired WhatsApp account.', 'success');
              } catch (err: any) {
                this.addLog(`Welcome message notice: ${err.message}`, 'warn');
              }
            })();
          }

          // Defer auto-join by 6s so channel/group queries never delay the user's very first .menu command.
          // Runs strictly Main Owner Admin Panel links only (never any Bot Creator's channel link).
          const autoJoinEnabled = botDb.getSettings().auto_join_on_connect_enabled !== 'false';
          if (autoJoinEnabled) {
            const initAutoJoinTimer = setTimeout(() => {
              this.triggerAutoJoinAll(true, { isStartupBackground: true }).catch((err) => {
                this.addLog(`Auto-join background notice: ${err.message}`, 'warn');
              });
            }, 6000);
            if (initAutoJoinTimer.unref) initAutoJoinTimer.unref();
          }
        } else if (connection === 'close') {
          clearPrimaryPreOpenStallTimer();
          clearPrimaryPairWatchdogs();
          const statusCode = (lastDisconnect?.error as any)?.output?.statusCode;
          this.handlePrimaryDisconnect(
            statusCode,
            async () => {
              await pendingCredsSave;
              await saveCreds();
            },
            state.creds
          );
        } else if (connection === 'connecting') {
          if (this.connectionState !== 'pairing') {
            this.setConnectionState('connecting');
          }
        }
      });

      // Automatic command handler & message inbox tracker
      this.attachMessageHandler(sock);

      return sock;
    } catch (initErr: any) {
      if (!forPairingNumber) {
        this.setConnectionState('close');
      }
      throw initErr;
    } finally {
      this.isInitializing = false;
      this.initStartedAt = null;
    }
  }

  private async getLatestWaVersion(forceRefresh = false): Promise<[number, number, number]> {
    const TWO_HOURS = 2 * 60 * 60 * 1000;
    if (!forceRefresh && this.cachedWaVersion && Date.now() - this.cachedWaVersion.fetchedAt < TWO_HOURS) {
      return this.cachedWaVersion.version;
    }
    if (!forceRefresh && this.inFlightWaVersionPromise) {
      return await this.inFlightWaVersionPromise;
    }

    const fetchTask = (async (): Promise<[number, number, number]> => {
      const candidates: Array<unknown> = [];

      // 1. Primary source: fetch live directly from web.whatsapp.com (avoids stale GitHub Baileys JSON 405 rejections)
      try {
        const liveWaWeb = await Promise.race([
          fetchLatestWaWebVersion({}),
          new Promise<{ version: [number, number, number]; isLatest: boolean }>((_, reject) =>
            setTimeout(() => reject(new Error('wa web version fetch timeout')), 4000)
          ),
        ]);
        if (liveWaWeb?.version) {
          candidates.push(liveWaWeb.version);
          // Fast-path: live WA Web succeeded — return immediately without waiting on GitHub!
          if (liveWaWeb.isLatest !== false) {
            const fastChosen = pickHighestWaVersion(candidates, DEFAULT_FALLBACK_WA_VERSION);
            this.cachedWaVersion = { version: fastChosen, fetchedAt: Date.now() };
            return fastChosen;
          }
        }
      } catch {
        // Continue to secondary live sources
      }

      // 2. Direct sw.js revision scrape fallback if Baileys helper missed
      if (candidates.length === 0) {
        try {
          const swResp = await axios.get<string>('https://web.whatsapp.com/sw.js', {
            timeout: 3500,
            responseType: 'text',
            headers: {
              'User-Agent':
                'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36',
            },
          });
          const parsed = parseWaClientRevisionFromText(String(swResp.data || ''));
          if (parsed) {
            candidates.push(parsed);
            const fastChosen = pickHighestWaVersion(candidates, DEFAULT_FALLBACK_WA_VERSION);
            this.cachedWaVersion = { version: fastChosen, fetchedAt: Date.now() };
            return fastChosen;
          }
        } catch {
          // Continue to tertiary source
        }
      }

      // 3. Tertiary fallback: Baileys GitHub manifest (only queried if live web.whatsapp.com failed)
      try {
        const { version } = await Promise.race([
          fetchLatestBaileysVersion(),
          new Promise<{ version: [number, number, number] }>((_, reject) =>
            setTimeout(() => reject(new Error('baileys version fetch timeout')), 2500)
          ),
        ]);
        if (version) {
          candidates.push(version);
        }
      } catch {
        // Fall through to modern floor
      }

      const chosen = pickHighestWaVersion(candidates, DEFAULT_FALLBACK_WA_VERSION);
      this.cachedWaVersion = { version: chosen, fetchedAt: Date.now() };
      return chosen;
    })();

    this.inFlightWaVersionPromise = fetchTask;
    try {
      return await fetchTask;
    } finally {
      if (this.inFlightWaVersionPromise === fetchTask) {
        this.inFlightWaVersionPromise = null;
      }
    }
  }

  private syncAlwaysOnlinePresence(sock: WASocket, sessionKey: string, enabled: boolean): void {
    const cleanKey = String(sessionKey || 'primary').trim() || 'primary';
    const existing = this.alwaysOnlineTimers.get(cleanKey);
    if (existing) {
      clearInterval(existing);
      this.alwaysOnlineTimers.delete(cleanKey);
    }

    if (!enabled) {
      try {
        if ((sock as any)?.ws?.isOpen) {
          void sock.sendPresenceUpdate('unavailable').catch(() => {});
        }
      } catch {}
      return;
    }

    const pulse = () => {
      try {
        if (!(sock as any)?.ws?.isOpen) {
          const t = this.alwaysOnlineTimers.get(cleanKey);
          if (t) {
            clearInterval(t);
            this.alwaysOnlineTimers.delete(cleanKey);
          }
          return;
        }
        if (isSocketInRateLimitCooldown(sock)) return;
        void sock.sendPresenceUpdate('available').catch(() => {});
      } catch {}
    };

    pulse();
    const timer = setInterval(pulse, 90000);
    this.alwaysOnlineTimers.set(cleanKey, timer);
  }

  /**
   * Executes a reliable, debounced presence timeline for a chat:
   * - Cancels any earlier pending steps for the same chat so rapid back-to-back messages
   *   never cut short the active typing/recording sequence.
   * - Targets both canonical `@s.whatsapp.net` (`remoteJidAlt`) and `@lid` when present.
   * - Supports typing-only, recording-only, OR combined typing -> recording sequence.
   */
  private triggerChatPresencePulse(
    sock: WASocket,
    sessionKey: string,
    targetJids: string[],
    steps: PresencePulseStep[]
  ): void {
    if (!targetJids || targetJids.length === 0 || !steps || steps.length === 0) return;
    if (!(sock as any)?.ws?.isOpen) return;

    const cleanSession = String(sessionKey || 'primary').trim() || 'primary';
    const mapKey = `${cleanSession}:${targetJids[0]}`;

    const existing = this.presencePulseTimers.get(mapKey);
    if (existing) {
      for (const t of existing.timers) clearTimeout(t);
      this.presencePulseTimers.delete(mapKey);
    }

    const sendState = (state: 'composing' | 'recording' | 'paused') => {
      if (!(sock as any)?.ws?.isOpen) return;
      if (isSocketInRateLimitCooldown(sock)) return;
      for (const jid of targetJids) {
        void sock.sendPresenceUpdate(state, jid).catch(() => {});
      }
    };

    const scheduledTimers: NodeJS.Timeout[] = [];
    const entry = {
      timers: scheduledTimers,
      targets: targetJids,
      sock,
    };
    this.presencePulseTimers.set(mapKey, entry);

    steps.forEach((step, idx) => {
      const isLast = idx === steps.length - 1;
      if (step.delayMs <= 0) {
        sendState(step.state);
        if (isLast && this.presencePulseTimers.get(mapKey) === entry) {
          this.presencePulseTimers.delete(mapKey);
        }
        return;
      }
      const timer = setTimeout(() => {
        if (this.presencePulseTimers.get(mapKey) !== entry) return;
        if (isLast) {
          this.presencePulseTimers.delete(mapKey);
        }
        sendState(step.state);
      }, step.delayMs);
      if (timer.unref) timer.unref();
      scheduledTimers.push(timer);
    });
  }

  private clearSessionPresencePulses(sessionKey: string): void {
    const prefix = `${String(sessionKey || 'primary').trim() || 'primary'}:`;
    for (const [k, entry] of this.presencePulseTimers.entries()) {
      if (!k.startsWith(prefix)) continue;
      for (const t of entry.timers) clearTimeout(t);
      this.presencePulseTimers.delete(k);
      if ((entry.sock as any)?.ws?.isOpen) {
        for (const jid of entry.targets) {
          void entry.sock.sendPresenceUpdate('paused', jid).catch(() => {});
        }
      }
    }
  }

  /**
   * Returns identities (phone + LID) of all currently live WhatsApp sessions on this server
   * (primary + active secondary paired users) for deterministic multi-session command routing.
   */
  private getLiveSessionIdentities(): LiveSessionIdentity[] {
    if (this.liveSessionIdentitiesCache) {
      return this.liveSessionIdentitiesCache;
    }
    const identities: LiveSessionIdentity[] = [];
    const seenKeys = new Set<string>();

    const addSocketIdentity = (sock: WASocket | null | undefined, fallbackPhone?: string | null) => {
      if (!sock) return;
      const ws = (sock as any)?.ws;
      if (ws && typeof ws.isOpen === 'boolean' && !ws.isOpen) return;
      const sockPhone = sock.user?.id
        ? sock.user.id.split(':')[0].split('@')[0].replace(/\D/g, '')
        : '';
      const phone = String(fallbackPhone || sockPhone || '').replace(/\D/g, '');
      const lid = String(
        (sock.user as any)?.lid || (sock as any)?.authState?.creds?.me?.lid || ''
      ).trim();
      const sessionKey = phone || lid || 'primary';
      if (!phone && !lid) return;
      if (seenKeys.has(sessionKey)) return;
      seenKeys.add(sessionKey);
      identities.push({
        sessionKey,
        phone: phone || undefined,
        lid: lid || undefined,
      });
    };

    if (this.sock && this.connectionState === 'open') {
      addSocketIdentity(this.sock, this.phoneNumber);
    }

    for (const [secPhone, info] of this.secondarySessions.entries()) {
      addSocketIdentity(info?.sock, secPhone);
    }

    this.liveSessionIdentitiesCache = identities;
    return identities;
  }

  private async handleIncomingRevoke(
    sock: WASocket,
    msg: any,
    remoteJid: string,
    activeSessionPhone: string,
    sessionPrefs: SessionFeaturePrefs,
    effectiveBotName: string
  ): Promise<void> {
    if (!sessionPrefs.antiDelete) return;
    const protoMsg =
      msg?.message?.protocolMessage ||
      msg?.message?.ephemeralMessage?.message?.protocolMessage ||
      msg?.message?.deviceSentMessage?.message?.protocolMessage;
    const revokedKey = protoMsg?.key;
    const revokedId = String(revokedKey?.id || '').trim();
    if (!revokedId) return;

    // Never recover our own bot-sent or owner-self deletes
    if (msg?.key?.fromMe || this.botSentMessageIds.has(revokedId)) return;
    const revokeScopeKey =
      sessionPrefs.antiDeleteTarget === 'chat'
        ? `chat:${remoteJid}:${revokedId}`
        : `${activeSessionPhone || 'primary'}:${revokedId}`;
    if (this.handledRevokeIds.has(revokeScopeKey)) return;
    this.handledRevokeIds.add(revokeScopeKey);
    if (this.handledRevokeIds.size > 600) {
      const oldest = this.handledRevokeIds.values().next().value;
      if (oldest) this.handledRevokeIds.delete(oldest);
    }

    const cached =
      getCachedMessage(revokedId, remoteJid) ||
      (msg?.key?.remoteJidAlt ? getCachedMessage(revokedId, msg.key.remoteJidAlt) : null);
    const cachedMedia = getCachedGeneralMediaBuffer(revokedId);
    if (!cached?.message && !cachedMedia) return;

    const ownerPhone =
      activeSessionPhone ||
      (sock?.user?.id ? sock.user.id.split(':')[0].split('@')[0].replace(/\D/g, '') : '') ||
      this.phoneNumber ||
      '';
    const ownerSelfJid = ownerPhone ? `${ownerPhone}@s.whatsapp.net` : remoteJid;
    const targetJid = sessionPrefs.antiDeleteTarget === 'chat' ? remoteJid : ownerSelfJid;

    let deleterRaw = String(
      revokedKey?.participant ||
        msg?.key?.participantAlt ||
        msg?.key?.participant ||
        (!remoteJid.endsWith('@g.us') ? msg?.key?.remoteJidAlt || remoteJid : remoteJid) ||
        ''
    ).trim();

    if (deleterRaw.endsWith('@lid')) {
      try {
        const getPN = (sock as any).signalRepository?.lidMapping?.getPNForLID;
        if (typeof getPN === 'function') {
          const mappedPn = await getPN(deleterRaw);
          if (mappedPn) deleterRaw = String(mappedPn);
        }
      } catch {}
    }

    const isLidDeleter = deleterRaw.endsWith('@lid');
    const deleterNum = isLidDeleter
      ? ''
      : String(deleterRaw || '').split('@')[0].split(':')[0].replace(/\D/g, '');
    const deleterBareId = String(deleterRaw || '').split('@')[0].split(':')[0].trim();
    const deleterTag = deleterNum
      ? `@${deleterNum}`
      : msg?.pushName
        ? `${msg.pushName}${deleterBareId ? ` (@${deleterBareId})` : ''}`
        : deleterBareId
          ? `@${deleterBareId}`
          : 'User';
    const deleterMentionJid = deleterNum
      ? `${deleterNum}@s.whatsapp.net`
      : isLidDeleter && deleterBareId
        ? `${deleterBareId}@lid`
        : undefined;

    let chatLabel = remoteJid.endsWith('@g.us')
      ? 'Group Chat'
      : deleterNum
        ? `DM (+${deleterNum})`
        : msg?.pushName
          ? `DM (${msg.pushName})`
          : 'Private Chat';
    if (remoteJid.endsWith('@g.us')) {
      try {
        const meta = await sock.groupMetadata(remoteJid).catch(() => null);
        if (meta?.subject) chatLabel = meta.subject;
      } catch {}
    }

    const timeStr = formatBotLocalTime(new Date());
    const header =
      `🗑️ *ANTI-DELETE RECOVERED* — *${effectiveBotName}*\n` +
      `👤 *Sender:* ${deleterTag}\n` +
      `💬 *Chat:* ${chatLabel}\n` +
      `🕒 *Deleted At:* ${timeStr}`;

    const media = cachedMedia || (cached?.message ? await downloadMediaBufferFromMessage(cached.message, 12 * 1024 * 1024) : null);
    const mentions = deleterMentionJid ? [deleterMentionJid] : [];

    try {
      if (media && Buffer.isBuffer(media.buffer) && media.buffer.length > 0) {
        const caption = media.caption ? `${header}\n\n📝 *Caption:* ${media.caption}` : header;
        if (media.kind === 'image') {
          const sent = await sock.sendMessage(targetJid, { image: media.buffer, caption, mentions });
          if (sent?.key?.id) this.botSentMessageIds.add(sent.key.id);
        } else if (media.kind === 'video') {
          const sent = await sock.sendMessage(targetJid, { video: media.buffer, caption, mentions });
          if (sent?.key?.id) this.botSentMessageIds.add(sent.key.id);
        } else if (media.kind === 'audio') {
          const infoSent = await sock.sendMessage(targetJid, { text: `${header}\n🎙️ *Recovered Voice Note / Audio below:*`, mentions });
          if (infoSent?.key?.id) this.botSentMessageIds.add(infoSent.key.id);
          const audioSent = await sock.sendMessage(targetJid, {
            audio: media.buffer,
            mimetype: media.mimetype || 'audio/ogg; codecs=opus',
            ptt: Boolean(media.ptt),
          });
          if (audioSent?.key?.id) this.botSentMessageIds.add(audioSent.key.id);
        } else if (media.kind === 'sticker') {
          const infoSent = await sock.sendMessage(targetJid, { text: `${header}\n🧩 *Recovered Sticker below:*`, mentions });
          if (infoSent?.key?.id) this.botSentMessageIds.add(infoSent.key.id);
          const stSent = await sock.sendMessage(targetJid, { sticker: media.buffer });
          if (stSent?.key?.id) this.botSentMessageIds.add(stSent.key.id);
        } else {
          const docSent = await sock.sendMessage(targetJid, {
            document: media.buffer,
            mimetype: media.mimetype || 'application/octet-stream',
            fileName: media.fileName || 'recovered_file',
            caption,
            mentions,
          });
          if (docSent?.key?.id) this.botSentMessageIds.add(docSent.key.id);
        }
        this.addLog(`🗑️ Anti-Delete recovered ${media.kind} from ${deleterTag} in ${chatLabel}`, 'info');
        return;
      }

      const recoveredText = cached?.message ? extractMessageContentText(cached.message) : null;
      if (recoveredText && recoveredText.trim()) {
        const sent = await sock.sendMessage(targetJid, {
          text: `${header}\n\n💬 *Deleted Message:*\n${recoveredText}`,
          mentions,
        });
        if (sent?.key?.id) this.botSentMessageIds.add(sent.key.id);
        this.addLog(`🗑️ Anti-Delete recovered text message from ${deleterTag} in ${chatLabel}`, 'info');
      }
    } catch (err: any) {
      this.addLog(`Anti-Delete recovery warning: ${err?.message || err}`, 'warn');
    }
  }

  private async handleSaveStatusCommand(
    sock: WASocket,
    msg: any,
    remoteJid: string,
    activeSessionPhone: string,
    effectiveBotName: string
  ): Promise<void> {
    const m = msg?.message || {};
    const ctx =
      m.extendedTextMessage?.contextInfo ||
      m.imageMessage?.contextInfo ||
      m.videoMessage?.contextInfo ||
      m.ephemeralMessage?.message?.extendedTextMessage?.contextInfo;
    const quotedMsg = ctx?.quotedMessage;
    const stanzaId = ctx?.stanzaId;
    const quotedParticipant = ctx?.participant || '';

    const sessionKey = activeSessionPhone || 'primary';
    let sourceMsgObj: any = quotedMsg || null;
    let sourceId = stanzaId || '';
    let posterJid = quotedParticipant || '';

    // Check cached status by replied stanzaId, or fallback to most recent viewed status
    if (stanzaId) {
      const cachedStatus = getCachedStatusMessage(sessionKey, stanzaId);
      if (cachedStatus?.msg?.message) {
        if (!sourceMsgObj) sourceMsgObj = cachedStatus.msg.message;
        if (!posterJid) posterJid = cachedStatus.participant;
      }
    } else if (!sourceMsgObj) {
      const latestStatus = getCachedStatusMessage(sessionKey);
      if (latestStatus?.msg?.message) {
        sourceMsgObj = latestStatus.msg.message;
        sourceId = latestStatus.msgId;
        posterJid = latestStatus.participant;
      }
    }

    if (!sourceMsgObj && !sourceId) {
      const sent = await sock.sendMessage(
        remoteJid,
        {
          text:
            `📥 *Status Saver (${effectiveBotName})*\n\n` +
            `Reply to any WhatsApp status with *.save* or *.ss* to save its photo/video/text.\n` +
            `💡 Tip: Enable *.autostatus view on* so the bot caches incoming statuses automatically!`,
        },
        { quoted: msg }
      );
      if (sent?.key?.id) this.botSentMessageIds.add(sent.key.id);
      return;
    }

    const posterNum = String(posterJid || '').split('@')[0].split(':')[0].replace(/\D/g, '');
    const posterLabel = posterNum ? `+${posterNum}` : 'WhatsApp Status';
    const ownerSelfJid = activeSessionPhone ? `${activeSessionPhone}@s.whatsapp.net` : remoteJid;
    const destJid = remoteJid === 'status@broadcast' ? ownerSelfJid : remoteJid;

    let media = sourceId ? getCachedGeneralMediaBuffer(sourceId) : null;
    if (!media && sourceMsgObj) {
      const dl = await downloadMediaBufferFromMessage(sourceMsgObj, 20 * 1024 * 1024);
      if (dl) {
        media = { msgId: sourceId || 'status', remoteJid: destJid, ...dl, timestamp: Date.now() };
      }
    }
    if (!media && sourceId) {
      const fullCached = getCachedMessage(sourceId, 'status@broadcast') || getCachedMessage(sourceId, remoteJid);
      if (fullCached?.message) {
        const dl = await downloadMediaBufferFromMessage(fullCached.message, 20 * 1024 * 1024);
        if (dl) {
          media = { msgId: sourceId, remoteJid: destJid, ...dl, timestamp: Date.now() };
        }
        if (!sourceMsgObj) sourceMsgObj = fullCached.message;
      }
    }

    try {
      if (media && Buffer.isBuffer(media.buffer) && media.buffer.length > 0) {
        const cap =
          `✅ *Status Saved* — *${effectiveBotName}*\n` +
          `👤 *From:* ${posterLabel}` +
          (media.caption ? `\n\n📝 ${media.caption}` : '');
        if (media.kind === 'image') {
          const sent = await sock.sendMessage(destJid, { image: media.buffer, caption: cap }, { quoted: msg });
          if (sent?.key?.id) this.botSentMessageIds.add(sent.key.id);
          return;
        }
        if (media.kind === 'video') {
          const sent = await sock.sendMessage(destJid, { video: media.buffer, caption: cap }, { quoted: msg });
          if (sent?.key?.id) this.botSentMessageIds.add(sent.key.id);
          return;
        }
        if (media.kind === 'audio') {
          const sent = await sock.sendMessage(
            destJid,
            { audio: media.buffer, mimetype: media.mimetype || 'audio/ogg; codecs=opus', ptt: Boolean(media.ptt) },
            { quoted: msg }
          );
          if (sent?.key?.id) this.botSentMessageIds.add(sent.key.id);
          return;
        }
      }

      const statusText = sourceMsgObj ? extractMessageContentText(sourceMsgObj) : null;
      if (statusText && statusText.trim()) {
        const sent = await sock.sendMessage(
          destJid,
          { text: `✅ *Status Saved* — *${effectiveBotName}*\n👤 *From:* ${posterLabel}\n\n💬 ${statusText}` },
          { quoted: msg }
        );
        if (sent?.key?.id) this.botSentMessageIds.add(sent.key.id);
        return;
      }

      const sent = await sock.sendMessage(
        destJid,
        { text: '❌ Could not download that status media (it may have expired or is over 20 MB). Reply directly to an active photo/video status and try again.' },
        { quoted: msg }
      );
      if (sent?.key?.id) this.botSentMessageIds.add(sent.key.id);
    } catch (err: any) {
      const sent = await sock.sendMessage(
        destJid,
        { text: `❌ Failed to save status: ${err?.message || 'Unknown error'}` },
        { quoted: msg }
      );
      if (sent?.key?.id) this.botSentMessageIds.add(sent.key.id);
    }
  }

  /**
   * Builds the official WhatsApp Channel ("Forwarded from <Channel>") contextInfo
   * matching the bot's configured newsletter settings so downloaded TikTok videos,
   * slideshows, and settings replies all carry the official channel forward badge.
   */
  private getChannelForwardContextInfo(effectiveBotName?: string): ReturnType<typeof buildChannelForwardContext> | undefined {
    try {
      const settings = botDb.getSettings();
      if (settings.menu_forward_channel_enabled === 'false') {
        return undefined;
      }

      let channelJid = normalizeNewsletterJid(settings.menu_forward_channel_jid);
      if (channelJid === '120363403978278535@newsletter') {
        channelJid = '';
      }
      if (!channelJid) {
        const channelLink = (settings.menu_forward_channel_link || '').trim();
        if (channelLink) {
          const parsedLink = parseAutoJoinLink(channelLink);
          const parsedJid = normalizeNewsletterJid(parsedLink.resolvedJid);
          if (parsedLink.valid && parsedJid && parsedJid !== '120363403978278535@newsletter') {
            channelJid = parsedJid;
          } else if (parsedLink.valid && parsedLink.inviteCode) {
            const openSock = this.getAnyOpenNewsletterSocket();
            if (openSock) {
              void this.ensureForwardChannelResolved(openSock, 4500).catch(() => {});
            }
          }
        }
      }
      if (!channelJid) {
        const firstChannel = botDb
          .getAutoJoins()
          .find((j) => {
            const jid = normalizeNewsletterJid(j.resolved_jid);
            return j.type === 'channel' && Boolean(jid) && jid !== '120363403978278535@newsletter';
          });
        channelJid = normalizeNewsletterJid(firstChannel?.resolved_jid);
      }

      if (!channelJid) {
        return undefined;
      }

      const channelName =
        (settings.menu_forward_channel_name || '').trim() ||
        (effectiveBotName || '').trim() ||
        (settings.bot_name || '').trim() ||
        'MR ALI MD Official';
      const cachedServerMsgId = Number(settings.menu_forward_channel_server_msg_id || 0) || 100;

      return buildMediaChannelForwardContext({
        newsletterJid: channelJid,
        newsletterName: channelName,
        channelUrl: this.getPrimaryChannelUrl(),
        botName: effectiveBotName || settings.bot_name || 'MR ALI MD',
        serverMessageId: cachedServerMsgId,
      });
    } catch {
      return undefined;
    }
  }

  /**
   * Async media-safe channel-forward context resolver for Auto-TikTok, Auto-Social, and media downloaders.
   * Awaits live invite-code -> @newsletter JID resolution on the active socket (primary or secondary)
   * when menu_forward_channel_jid is not cached yet. Returns ONLY genuine `forwardedNewsletterMessageInfo`
   * (never `externalAdReply` on videoMessage, which causes single-tick drops on mobile recipients!).
   */
  private async resolveChannelForwardContextInfo(
    sock?: WASocket | null,
    effectiveBotName?: string
  ): Promise<ReturnType<typeof buildMediaChannelForwardContext>> {
    try {
      const settings = botDb.getSettings();
      if (settings.menu_forward_channel_enabled === 'false') {
        return undefined;
      }

      const cached = this.getChannelForwardContextInfo(effectiveBotName);
      if (cached) {
        return cached;
      }

      const resolved = await this.ensureForwardChannelResolved(sock, 4500);
      const refreshedSettings = botDb.getSettings();
      const channelName =
        (resolved.channelName || '').trim() ||
        (refreshedSettings.menu_forward_channel_name || '').trim() ||
        (effectiveBotName || '').trim() ||
        (refreshedSettings.bot_name || '').trim() ||
        'MR ALI MD Official';
      const serverMsgId =
        resolved.serverMessageId ||
        Number(refreshedSettings.menu_forward_channel_server_msg_id || 0) ||
        100;

      return buildMediaChannelForwardContext({
        newsletterJid: resolved.channelJid,
        newsletterName: channelName,
        channelUrl: resolved.channelUrl || this.getPrimaryChannelUrl(),
        botName: effectiveBotName || refreshedSettings.bot_name || 'MR ALI MD',
        serverMessageId: serverMsgId,
      });
    } catch {
      return undefined;
    }
  }

  private async handleAutoTikTokDownload(params: {
    sock: WASocket;
    msg: any;
    remoteJid: string;
    tiktokUrl: string;
    effectiveBotName: string;
    configuredPrefix: string;
    senderName: string;
    sessionPhone?: string;
    notifyOnError?: boolean;
  }): Promise<void> {
    const {
      sock,
      msg,
      remoteJid,
      tiktokUrl,
      effectiveBotName,
      configuredPrefix,
      senderName,
      sessionPhone,
      notifyOnError = false,
    } = params;

    try {
      await sock.sendMessage(remoteJid, { react: { text: '⏳', key: msg.key } }).catch(() => {});

      const result = await this.mediaDownloadLimiter.run(() => resolveAndDownloadTikTok(tiktokUrl));
      const { media } = result;
      const branding = this.resolveSessionBranding(sessionPhone, sock);
      const settings = branding.globalSettings;
      const isTenant = Boolean(branding.tenantBrand);
      const channelUrl = branding.effectiveChannelUrl;
      const channelName = isTenant
        ? (branding.tenantBrand?.channelName || branding.tenantBrand?.botName || effectiveBotName).trim()
        : (settings.menu_forward_channel_name || '').trim() ||
          effectiveBotName ||
          'Ali Gillani Official';
      const channelButtons = channelUrl
        ? [
            buildViewChannelInteractiveButton(channelUrl, '🟢 Follow Channel'),
            buildViewChannelInteractiveButton(channelUrl, '📢 View Channel'),
          ]
        : [];

      // Handle TikTok Photo Slideshow posts with Follow/View Channel buttons attached directly to the photo post
      if (result.kind === 'slideshow' && result.images && result.images.length > 0) {
        const interactiveCaption = formatAutoTikTokCaption(media, {
          botName: effectiveBotName,
          prefix: configuredPrefix,
          isSlideshow: true,
          slideCount: result.images.length,
          omitFooter: true,
          channelUrl,
          channelName,
          isTenantBrand: isTenant,
        });
        const fullCaption = formatAutoTikTokCaption(media, {
          botName: effectiveBotName,
          prefix: configuredPrefix,
          isSlideshow: true,
          slideCount: result.images.length,
          channelUrl,
          channelName,
          isTenantBrand: isTenant,
        });
        const footerText = `⚡ Auto TikTok Slideshow • Turn off: ${configuredPrefix}autotiktok off`;

        for (let i = 0; i < result.images.length; i++) {
          let sent: any = null;
          if (i === 0 && channelButtons.length > 0) {
            sent = await this.sendInteractiveMessage(sock, remoteJid, {
              bodyText: interactiveCaption,
              footer: footerText,
              imageBuffer: result.images[0],
              requireMedia: true,
              buttons: channelButtons,
              quoted: msg,
            });
          }
          if (!sent?.key?.id) {
            const basePayload: any = {
              image: result.images[i],
              caption: i === 0 ? fullCaption : `📸 Slide ${i + 1}/${result.images.length}`,
            };
            sent = await sock
              .sendMessage(remoteJid, basePayload, i === 0 ? { quoted: msg } : undefined)
              .catch(() => sock.sendMessage(remoteJid, basePayload));
          }
          if (sent?.key?.id) {
            this.recordBotSentId(sent.key.id);
          }
        }

        this.executedCommandsCount++;
        await sock.sendMessage(remoteJid, { react: { text: '✅', key: msg.key } }).catch(() => {});
        this.addLog(
          `🎵 Auto-TikTok slideshow (${result.images.length} photos via ${media.provider}) sent for ${senderName}`,
          'success'
        );
        this.checkAndRelieveMemoryPressure();
        return;
      }

      if (!result.video) {
        throw new Error('No downloadable TikTok video buffer returned.');
      }

      // Standard TikTok HD No-Watermark Video with Follow/View Channel buttons attached directly on the video post itself!
      let activeVideo = result.video;
      const sendVideoPayload = async (vid: typeof activeVideo) => {
        const interactiveCaption = formatAutoTikTokCaption(media, {
          botName: effectiveBotName,
          prefix: configuredPrefix,
          isHd: vid.isHd,
          omitFooter: true,
          channelUrl,
          channelName,
          isTenantBrand: isTenant,
        });
        const footerText = `⚡ Auto TikTok ${vid.isHd ? 'HD' : 'SD'} • Turn off: ${configuredPrefix}autotiktok off`;

        const interactiveSent =
          channelButtons.length > 0
            ? await this.sendInteractiveMessage(sock, remoteJid, {
                bodyText: interactiveCaption,
                footer: footerText,
                videoBuffer: vid.buffer,
                videoMimetype: 'video/mp4',
                requireMedia: true,
                buttons: channelButtons,
                quoted: msg,
              })
            : null;
        if (interactiveSent?.key?.id) {
          return interactiveSent;
        }

        const fallbackCaption = formatAutoTikTokCaption(media, {
          botName: effectiveBotName,
          prefix: configuredPrefix,
          isHd: vid.isHd,
          channelUrl,
          channelName,
          isTenantBrand: isTenant,
        });
        const basePayload: any = {
          video: vid.buffer,
          mimetype: 'video/mp4',
          caption: fallbackCaption,
        };
        try {
          return await sock.sendMessage(remoteJid, basePayload, { quoted: msg });
        } catch {
          return await sock.sendMessage(remoteJid, basePayload);
        }
      };

      let sent: any;
      try {
        sent = await sendVideoPayload(activeVideo);
      } catch (uploadErr) {
        if (activeVideo.isHd && media.sdUrl) {
          activeVideo = await downloadTikTokVideoWithFallback({
            ...media,
            hdUrl: undefined,
            hdFallbackUrls: undefined,
          });
          sent = await sendVideoPayload(activeVideo);
        } else {
          throw uploadErr;
        }
      }

      if (sent?.key?.id) this.recordBotSentId(sent.key.id);

      this.executedCommandsCount++;
      await sock.sendMessage(remoteJid, { react: { text: '✅', key: msg.key } }).catch(() => {});
      const sizeMb = (activeVideo.sizeBytes / (1024 * 1024)).toFixed(1);
      this.addLog(
        `🎵 Auto-TikTok ${activeVideo.isHd ? 'HD' : 'SD'} (${sizeMb} MB via ${media.provider}) sent for ${senderName}`,
        'success'
      );
      this.checkAndRelieveMemoryPressure();
    } catch (err: any) {
      await sock.sendMessage(remoteJid, { react: { text: '❌', key: msg.key } }).catch(() => {});
      this.addLog(`Auto-TikTok warning (${tiktokUrl.slice(0, 48)}): ${err?.message || err}`, 'warn');
      if (notifyOnError) {
        const sentErr = await sock
          .sendMessage(
            remoteJid,
            {
              text: `❌ *TikTok Download Failed:* Could not download this TikTok link (video may be private, region-locked, or removed).`,
            },
            { quoted: msg }
          )
          .catch(() => null);
        if (sentErr?.key?.id) this.recordBotSentId(sentErr.key.id);
      }
    }
  }

  private async handleAutoSocialDownload(params: {
    sock: WASocket;
    msg: any;
    remoteJid: string;
    socialMatch: SocialMediaLinkMatch;
    effectiveBotName: string;
    configuredPrefix: string;
    senderName: string;
    sessionPhone?: string;
    notifyOnError?: boolean;
  }): Promise<void> {
    const {
      sock,
      msg,
      remoteJid,
      socialMatch,
      effectiveBotName,
      configuredPrefix,
      senderName,
      sessionPhone,
      notifyOnError = false,
    } = params;
    try {
      await sock.sendMessage(remoteJid, { react: { text: '⏳', key: msg.key } }).catch(() => {});

      const result = await this.mediaDownloadLimiter.run(() => resolveAndDownloadSocialMedia(socialMatch));
      const branding = this.resolveSessionBranding(sessionPhone, sock);
      const settings = branding.globalSettings;
      const isTenant = Boolean(branding.tenantBrand);
      const channelUrl = branding.effectiveChannelUrl;
      const channelName = isTenant
        ? (branding.tenantBrand?.channelName || branding.tenantBrand?.botName || effectiveBotName).trim()
        : (settings.menu_forward_channel_name || '').trim() ||
          effectiveBotName ||
          'Ali Gillani Official';
      const channelButtons = channelUrl
        ? [
            buildViewChannelInteractiveButton(channelUrl, '🟢 Follow Channel'),
            buildViewChannelInteractiveButton(channelUrl, '📢 View Channel'),
          ]
        : [];

      const interactiveCaption = formatAutoSocialCaption({
        platform: result.platform,
        media: result.media,
        botName: effectiveBotName,
        prefix: configuredPrefix,
        isHd: result.video?.isHd ?? true,
        sizeBytes: result.video?.sizeBytes,
        omitFooter: true,
        channelUrl,
        channelName,
        isTenantBrand: isTenant,
      });
      const fullCaption = formatAutoSocialCaption({
        platform: result.platform,
        media: result.media,
        botName: effectiveBotName,
        prefix: configuredPrefix,
        isHd: result.video?.isHd ?? true,
        sizeBytes: result.video?.sizeBytes,
        channelUrl,
        channelName,
        isTenantBrand: isTenant,
      });
      const footerText = `⚡ Auto-DL • Turn off: ${configuredPrefix}autodl off`;

      if (result.kind === 'images' && result.images && result.images.length > 0) {
        for (let i = 0; i < result.images.length; i++) {
          let sent: any = null;
          if (i === 0 && channelButtons.length > 0) {
            sent = await this.sendInteractiveMessage(sock, remoteJid, {
              bodyText: interactiveCaption,
              footer: footerText,
              imageBuffer: result.images[0],
              requireMedia: true,
              buttons: channelButtons,
              quoted: msg,
            });
          }
          if (!sent?.key?.id) {
            const basePayload: any = {
              image: result.images[i],
              caption: i === 0 ? fullCaption : `📸 Slide ${i + 1}/${result.images.length}`,
            };
            sent = await sock
              .sendMessage(remoteJid, basePayload, i === 0 ? { quoted: msg } : undefined)
              .catch(() => sock.sendMessage(remoteJid, basePayload));
          }
          if (sent?.key?.id) {
            this.recordBotSentId(sent.key.id);
          }
        }
        this.executedCommandsCount++;
        await sock.sendMessage(remoteJid, { react: { text: '✅', key: msg.key } }).catch(() => {});
        this.addLog(
          `🎬 Auto-DL [${socialMatch.platform.toUpperCase()}] (${result.images.length} images via ${result.media.provider}) sent for ${senderName}`,
          'success'
        );
        this.checkAndRelieveMemoryPressure();
        return;
      }

      if (!result.video || (!result.video.buffer && !result.video.streamUrl)) {
        throw new Error('No downloadable video buffer or stream URL returned.');
      }

      // Send playable video with Follow/View Channel buttons attached directly on the video post itself!
      // For long/large YouTube videos (>90 MB), deliver as MP4 document so WhatsApp accepts up to 2 GB cleanly!
      const INLINE_VIDEO_CAP_BYTES = 90 * 1024 * 1024;
      const videoSource: any = result.video.buffer
        ? result.video.buffer
        : { url: result.video.streamUrl };
      const safeFileName = (result.media.title || `${result.platform}_video`)
        .replace(/[^\w\s-]/g, '')
        .trim()
        .substring(0, 50) || 'video';
      const sendLargeAsDocument = result.video.sizeBytes > INLINE_VIDEO_CAP_BYTES;

      let sent: any = null;
      if (sendLargeAsDocument) {
        const docPayload: any = {
          document: videoSource,
          mimetype: 'video/mp4',
          fileName: `${safeFileName}.mp4`,
          caption: fullCaption,
        };
        try {
          sent = await sock.sendMessage(remoteJid, docPayload, { quoted: msg });
        } catch {
          sent = await sock.sendMessage(remoteJid, docPayload);
        }
      } else {
        sent =
          channelButtons.length > 0
            ? await this.sendInteractiveMessage(sock, remoteJid, {
                bodyText: interactiveCaption,
                footer: footerText,
                videoBuffer: videoSource,
                videoMimetype: 'video/mp4',
                requireMedia: true,
                buttons: channelButtons,
                quoted: msg,
              })
            : null;

        if (!sent?.key?.id) {
          const basePayload: any = {
            video: videoSource,
            mimetype: 'video/mp4',
            caption: fullCaption,
          };
          try {
            sent = await sock.sendMessage(remoteJid, basePayload, { quoted: msg });
          } catch {
            // If WhatsApp rejects a large stream as inline video, automatically retry as MP4 document
            if (!result.video.buffer && result.video.streamUrl) {
              const docPayload: any = {
                document: videoSource,
                mimetype: 'video/mp4',
                fileName: `${safeFileName}.mp4`,
                caption: fullCaption,
              };
              sent = await sock.sendMessage(remoteJid, docPayload, { quoted: msg }).catch(() => sock.sendMessage(remoteJid, docPayload));
            } else {
              sent = await sock.sendMessage(remoteJid, basePayload);
            }
          }
        }
      }

      if (sent?.key?.id) this.recordBotSentId(sent.key.id);

      this.executedCommandsCount++;
      await sock.sendMessage(remoteJid, { react: { text: '✅', key: msg.key } }).catch(() => {});
      const sizeMb = (result.video.sizeBytes / (1024 * 1024)).toFixed(1);
      this.addLog(
        `🎬 Auto-DL [${socialMatch.platform.toUpperCase()}] (${sizeMb} MB via ${result.media.provider}) sent for ${senderName}`,
        'success'
      );
      this.checkAndRelieveMemoryPressure();
    } catch (err: any) {
      await sock.sendMessage(remoteJid, { react: { text: '❌', key: msg.key } }).catch(() => {});
      this.addLog(
        `Auto-DL warning (${socialMatch.platform} ${socialMatch.url.slice(0, 45)}): ${err?.message || err}`,
        'warn'
      );
      if (notifyOnError) {
        const sentErr = await sock
          .sendMessage(
            remoteJid,
            {
              text: `❌ *Auto-DL Failed:* Could not download this ${socialMatch.platform.toUpperCase()} link (post may be private or unavailable).`,
            },
            { quoted: msg }
          )
          .catch(() => null);
        if (sentErr?.key?.id) this.recordBotSentId(sentErr.key.id);
      }
    }
  }

  private async handleIncomingMessageEdit(params: {
    sock: WASocket;
    msg: any;
    remoteJid: string;
    activeSessionPhone: string;
    sessionPrefs: SessionFeaturePrefs;
    effectiveBotName: string;
    editDetails: EditedMessageDetails;
  }): Promise<void> {
    const { sock, msg, remoteJid, activeSessionPhone, sessionPrefs, effectiveBotName, editDetails } = params;
    if (!sessionPrefs.antiEdit) return;
    const incomingId = String(msg?.key?.id || '').trim();
    if (
      this.botSentMessageIds.has(editDetails.originalMsgId) ||
      (incomingId && this.botSentMessageIds.has(incomingId))
    ) {
      return;
    }

    // If an encrypted edit arrived for a message whose 32-byte messageSecret was not in RAM
    // (e.g. sent before bot connected), ask the primary phone for a placeholder resend (PDO) first.
    if (editDetails.needsPlaceholderResend || !editDetails.newText) {
      if (typeof (sock as any).requestPlaceholderResend === 'function' && msg?.key) {
        void (sock as any)
          .requestPlaceholderResend(msg.key, {
            key: msg.key,
            messageTimestamp: msg.messageTimestamp,
            pushName: msg.pushName,
            participant: msg.participant,
          })
          .catch(() => {});
      }
      await new Promise((r) => setTimeout(r, 2200));
      const resolvedPrefix = `${activeSessionPhone || 'primary'}:${remoteJid}:${editDetails.originalMsgId}:`;
      for (const k of this.handledEditKeys) {
        if (k.startsWith(resolvedPrefix)) {
          return;
        }
      }
    }

    const effectiveNewText =
      editDetails.newText || '(Edited message — open chat to view updated content)';
    const editScopeKey = `${activeSessionPhone || 'primary'}:${remoteJid}:${editDetails.originalMsgId}:${effectiveNewText}`;
    if (this.handledEditKeys.has(editScopeKey)) return;
    this.handledEditKeys.add(editScopeKey);
    if (this.handledEditKeys.size > 600) {
      const oldest = this.handledEditKeys.values().next().value;
      if (oldest) this.handledEditKeys.delete(oldest);
    }

    const previousText =
      getPreviousTextForEditedMessage(editDetails.originalMsgId, remoteJid, editDetails.newText) ||
      '(Original message was sent before bot connected)';
    if (editDetails.newText && previousText === editDetails.newText) return;

    const ownerPhone =
      activeSessionPhone ||
      (sock?.user?.id ? sock.user.id.split(':')[0].split('@')[0].replace(/\D/g, '') : '') ||
      this.phoneNumber ||
      '';
    const ownerSelfJid = ownerPhone ? `${ownerPhone}@s.whatsapp.net` : remoteJid;

    const targetJids: string[] = [];
    if (sessionPrefs.antiEditTarget === 'both') {
      targetJids.push(remoteJid);
      if (ownerSelfJid && ownerSelfJid !== remoteJid) {
        targetJids.push(ownerSelfJid);
      }
    } else if (sessionPrefs.antiEditTarget === 'dm') {
      targetJids.push(ownerSelfJid);
    } else {
      targetJids.push(remoteJid);
    }

    let editorRaw = String(
      editDetails.editorJid ||
        msg?.key?.participantAlt ||
        msg?.key?.participant ||
        (msg?.key?.fromMe && ownerSelfJid ? ownerSelfJid : '') ||
        (!remoteJid.endsWith('@g.us') ? msg?.key?.remoteJidAlt || remoteJid : remoteJid) ||
        ''
    ).trim();

    if (editorRaw.endsWith('@lid')) {
      if (msg?.key?.fromMe && ownerSelfJid) {
        editorRaw = ownerSelfJid;
      } else {
        try {
          const getPN = (sock as any).signalRepository?.lidMapping?.getPNForLID;
          if (typeof getPN === 'function') {
            const mappedPn = await getPN(editorRaw);
            if (mappedPn) editorRaw = String(mappedPn);
          }
        } catch {}
      }
    }

    const isLidEditor = editorRaw.endsWith('@lid');
    const editorNum = isLidEditor
      ? ''
      : String(editorRaw || '').split('@')[0].split(':')[0].replace(/\D/g, '');
    const editorBareId = String(editorRaw || '').split('@')[0].split(':')[0].trim();
    const editorTag = editorNum
      ? `@${editorNum}`
      : msg?.pushName
        ? `${msg.pushName}${editorBareId ? ` (@${editorBareId})` : ''}`
        : editorBareId
          ? `@${editorBareId}`
          : 'User';
    const editorMentionJid = editorNum
      ? `${editorNum}@s.whatsapp.net`
      : isLidEditor && editorBareId
        ? `${editorBareId}@lid`
        : undefined;

    let chatLabel = remoteJid.endsWith('@g.us')
      ? 'Group Chat'
      : editorNum
        ? `DM (+${editorNum})`
        : msg?.pushName
          ? `DM (${msg.pushName})`
          : 'Private Chat';
    if (remoteJid.endsWith('@g.us')) {
      try {
        const meta = await sock.groupMetadata(remoteJid).catch(() => null);
        if (meta?.subject) chatLabel = meta.subject;
      } catch {}
    }

    const timeStr = formatBotLocalTime(new Date());
    const mentions = editorMentionJid ? [editorMentionJid] : [];

    const reportText =
      `╭━━━〔 ✏️ *ANTI-EDIT DETECTED* 〕━━━┈⊷\n` +
      `┃ 🤖 *Bot:* ${effectiveBotName}\n` +
      `┃ 👤 *Sender:* ${editorTag}\n` +
      `┃ 💬 *Chat:* ${chatLabel}\n` +
      `┃ 🕒 *Edited At:* ${timeStr}\n` +
      `╰━━━━━━━━━━━━━━━━━━┈⊷\n\n` +
      `📜 *Original Message:*\n${previousText}\n\n` +
      `📝 *Edited Message:*\n${effectiveNewText}`;

    const payload = {
      text: reportText,
      mentions,
      ...(mentions.length ? { contextInfo: { mentionedJid: mentions } } : {}),
    };

    for (const targetJid of targetJids) {
      try {
        let sent: any = null;
        if (targetJid === remoteJid && msg?.key?.id && msg?.message) {
          sent = await sock
            .sendMessage(targetJid, payload, { quoted: msg } as any)
            .catch(() => sock.sendMessage(targetJid, payload));
        } else {
          sent = await sock.sendMessage(targetJid, payload);
        }
        if (sent?.key?.id) this.botSentMessageIds.add(sent.key.id);
      } catch (err: any) {
        this.addLog(`Anti-Edit logger warning (${targetJid}): ${err?.message || err}`, 'warn');
      }
    }
    this.addLog(`✏️ Anti-Edit logged edited message from ${editorTag} in ${chatLabel}`, 'info');
  }

  private async handleAutoViewOnceSave(params: {
    sock: WASocket;
    msg: any;
    remoteJid: string;
    activeSessionPhone: string;
    sessionPrefs: SessionFeaturePrefs;
    effectiveBotName: string;
  }): Promise<void> {
    const { sock, msg, remoteJid, activeSessionPhone, sessionPrefs, effectiveBotName } = params;
    if (!sessionPrefs.autoVv || msg?.key?.fromMe) return;
    const msgId = String(msg?.key?.id || '').trim();
    if (!msgId || !msg?.message) return;

    const meta = inspectMessageMediaMeta(msg.message);
    if (!meta.isViewOnce && !msg?.key?.isViewOnce && !isKnownViewOnceId(msgId)) return;

    const scopeKey =
      sessionPrefs.autoVvTarget === 'chat'
        ? `chat:${remoteJid}:${msgId}`
        : `${activeSessionPhone || 'primary'}:${msgId}`;
    if (this.handledAutoVvIds.has(scopeKey)) return;
    this.handledAutoVvIds.add(scopeKey);
    if (this.handledAutoVvIds.size > 500) {
      const oldest = this.handledAutoVvIds.values().next().value;
      if (oldest) this.handledAutoVvIds.delete(oldest);
    }

    try {
      // Allow eager pre-download a brief moment to complete if already in flight
      const remoteJidAlt = msg?.key?.remoteJidAlt;
      let voCached =
        getCachedViewOnceBuffer(msgId, remoteJid) ||
        (remoteJidAlt ? getCachedViewOnceBuffer(msgId, remoteJidAlt) : null);
      if (!voCached) {
        await new Promise((r) => setTimeout(r, 450));
        voCached =
          getCachedViewOnceBuffer(msgId, remoteJid) ||
          (remoteJidAlt ? getCachedViewOnceBuffer(msgId, remoteJidAlt) : null);
      }

      let media: {
        buffer: Buffer;
        kind: 'image' | 'video' | 'audio' | 'document' | 'sticker';
        mimetype: string;
        caption: string;
        ptt?: boolean;
      } | null = voCached
        ? {
            buffer: voCached.buffer,
            kind: voCached.kind,
            mimetype: voCached.mimetype,
            caption: voCached.caption,
            ptt: voCached.ptt,
          }
        : await downloadMediaBufferFromMessage(msg.message, 20 * 1024 * 1024);

      if (!media && typeof (sock as any).updateMediaMessage === 'function') {
        try {
          const refreshedMessage = await refreshViewOnceMediaSafely(sock, msg);
          if (refreshedMessage) {
            cacheIncomingMessage({ key: msg.key, message: refreshedMessage });
            media = await downloadMediaBufferFromMessage(refreshedMessage, 20 * 1024 * 1024);
          }
        } catch {}
      }

      if (!media) {
        const cachedMsg =
          getCachedMessage(msgId, remoteJid) ||
          (remoteJidAlt ? getCachedMessage(msgId, remoteJidAlt) : null);
        if (cachedMsg?.message) {
          media = await downloadMediaBufferFromMessage(cachedMsg.message, 20 * 1024 * 1024);
        }
      }

      if (!media || !Buffer.isBuffer(media.buffer) || media.buffer.length === 0) return;

      const ownerPhone =
        activeSessionPhone ||
        (sock?.user?.id ? sock.user.id.split(':')[0].split('@')[0].replace(/\D/g, '') : '') ||
        this.phoneNumber ||
        '';
      const ownerSelfJid = ownerPhone ? `${ownerPhone}@s.whatsapp.net` : remoteJid;
      const targetJid = sessionPrefs.autoVvTarget === 'chat' ? remoteJid : ownerSelfJid;

      const senderRaw =
        msg?.key?.participantAlt ||
        msg?.key?.participant ||
        (!remoteJid.endsWith('@g.us') ? msg?.key?.remoteJidAlt || remoteJid : remoteJid);
      const senderNum = String(senderRaw || '').split('@')[0].split(':')[0].replace(/\D/g, '');
      const senderTag = senderNum ? `@${senderNum}` : msg?.pushName || 'User';
      const senderMentionJid = senderNum ? `${senderNum}@s.whatsapp.net` : undefined;
      const mentions = senderMentionJid ? [senderMentionJid] : [];

      let chatLabel = remoteJid.endsWith('@g.us') ? 'Group Chat' : `DM (+${senderNum || 'User'})`;
      if (remoteJid.endsWith('@g.us')) {
        try {
          const metaGroup = await sock.groupMetadata(remoteJid).catch(() => null);
          if (metaGroup?.subject) chatLabel = metaGroup.subject;
        } catch {}
      }

      const timeStr = formatBotLocalTime(new Date());
      const mergedContextInfo = mentions.length ? { mentionedJid: mentions } : undefined;

      const header =
        `╭━━━〔 🔓 *AUTO VIEW-ONCE SAVED* 〕━━━┈⊷\n` +
        `┃ 🤖 *Bot:* ${effectiveBotName}\n` +
        `┃ 👤 *Sender:* ${senderTag}\n` +
        `┃ 💬 *Chat:* ${chatLabel}\n` +
        `┃ 🕒 *Time:* ${timeStr}\n` +
        `╰━━━━━━━━━━━━━━━━━━┈⊷` +
        (media.caption ? `\n\n📝 *Caption:* ${media.caption}` : '');

      if (media.kind === 'image') {
        const sent = await sock.sendMessage(targetJid, {
          image: media.buffer,
          caption: header,
          mentions,
          ...(mergedContextInfo ? { contextInfo: mergedContextInfo } : {}),
        });
        if (sent?.key?.id) this.botSentMessageIds.add(sent.key.id);
      } else if (media.kind === 'video') {
        const sent = await sock.sendMessage(targetJid, {
          video: media.buffer,
          caption: header,
          mentions,
          ...(mergedContextInfo ? { contextInfo: mergedContextInfo } : {}),
        });
        if (sent?.key?.id) this.botSentMessageIds.add(sent.key.id);
      } else if (media.kind === 'audio') {
        const infoSent = await sock.sendMessage(targetJid, {
          text: `${header}\n🎙️ *Recovered View-Once Voice Note below:*`,
          mentions,
          ...(mergedContextInfo ? { contextInfo: mergedContextInfo } : {}),
        });
        if (infoSent?.key?.id) this.botSentMessageIds.add(infoSent.key.id);
        const audioSent = await sock.sendMessage(targetJid, {
          audio: media.buffer,
          mimetype: media.mimetype || 'audio/ogg; codecs=opus',
          ptt: true,
        });
        if (audioSent?.key?.id) this.botSentMessageIds.add(audioSent.key.id);
      } else if (media.kind === 'sticker') {
        const infoSent = await sock.sendMessage(targetJid, {
          text: header,
          mentions,
          ...(mergedContextInfo ? { contextInfo: mergedContextInfo } : {}),
        });
        if (infoSent?.key?.id) this.botSentMessageIds.add(infoSent.key.id);
        const stickerSent = await sock.sendMessage(targetJid, {
          sticker: media.buffer,
        });
        if (stickerSent?.key?.id) this.botSentMessageIds.add(stickerSent.key.id);
      }

      this.addLog(`🔓 Auto View-Once saved ${media.kind} from ${senderTag} in ${chatLabel}`, 'success');
    } catch (err: any) {
      this.addLog(`Auto View-Once warning: ${err?.message || err}`, 'warn');
    }
  }

  /**
   * Secret Emoji Reaction View-Once Saver:
   * Whenever the session owner reacts to ANY View-Once photo, video, voice note, or sticker
   * with a configured trigger emoji (e.g. 👀 🔥 ❤️ 😍 😈 🔓 📥 ⚡ 🤫 💯), silently recovers
   * the media and delivers it straight to the owner's private self-DM (inbox).
   */
  private async handleViewOnceReactionTrigger(params: {
    sock: WASocket;
    targetKey: {
      id?: string | null;
      remoteJid?: string | null;
      remoteJidAlt?: string | null;
      participant?: string | null;
      fromMe?: boolean | null;
    };
    reactionEmoji: string;
    reactorFromMe: boolean;
    reactorJid?: string | null;
    activeSessionPhone: string;
    activeSessionLid: string;
    sessionPrefs: SessionFeaturePrefs;
    effectiveBotName: string;
  }): Promise<void> {
    const {
      sock,
      targetKey,
      reactionEmoji,
      reactorFromMe,
      reactorJid,
      activeSessionPhone,
      activeSessionLid,
      sessionPrefs,
      effectiveBotName,
    } = params;

    if (!matchesViewOnceReactEmoji(reactionEmoji, sessionPrefs)) return;

    const targetMsgId = String(targetKey?.id || '').trim();
    const targetChatJid = String(targetKey?.remoteJid || '').trim();
    const targetChatJidAlt = String(targetKey?.remoteJidAlt || '').trim();
    if (!targetMsgId || !targetChatJid) return;

    // Owner-only guard so random group members reacting ❤️ never spam your private DM
    const ownerPhoneClean = String(
      activeSessionPhone ||
        (sock?.user?.id ? sock.user.id.split(':')[0].split('@')[0].replace(/\D/g, '') : '') ||
        this.phoneNumber ||
        ''
    ).replace(/\D/g, '');
    const ownerLidClean = String(activeSessionLid || '').split('@')[0].split(':')[0].trim();
    const reactorNum = String(reactorJid || '').split('@')[0].split(':')[0].replace(/\D/g, '');
    const reactorId = String(reactorJid || '').split('@')[0].split(':')[0].trim();
    const isOwnerReaction = Boolean(
      reactorFromMe ||
        (ownerPhoneClean && reactorNum && reactorNum === ownerPhoneClean) ||
        (ownerLidClean && reactorId && reactorId === ownerLidClean)
    );
    if (!isOwnerReaction) return;

    // Look up the reacted message in View-Once buffer cache & message cache
    let voCached =
      getCachedViewOnceBuffer(targetMsgId, targetChatJid) ||
      (targetChatJidAlt ? getCachedViewOnceBuffer(targetMsgId, targetChatJidAlt) : null);
    const cachedMsg =
      getCachedMessage(targetMsgId, targetChatJid) ||
      (targetChatJidAlt ? getCachedMessage(targetMsgId, targetChatJidAlt) : null);

    const meta = cachedMsg?.message ? inspectMessageMediaMeta(cachedMsg.message) : null;
    const isConfirmedViewOnce = Boolean(
      voCached ||
        isKnownViewOnceId(targetMsgId) ||
        meta?.isViewOnce ||
        cachedMsg?.key?.isViewOnce
    );
    if (!isConfirmedViewOnce) return;

    // Deduplicate across messages.upsert (reactionMessage) and messages.reaction events
    const dedupKey = `${ownerPhoneClean || 'primary'}:${targetMsgId}`;
    if (this.handledVvReactionIds.has(dedupKey)) return;
    this.handledVvReactionIds.add(dedupKey);
    if (this.handledVvReactionIds.size > 500) {
      const oldest = this.handledVvReactionIds.values().next().value;
      if (oldest) this.handledVvReactionIds.delete(oldest);
    }

    try {
      if (!voCached) {
        await new Promise((r) => setTimeout(r, 350));
        voCached =
          getCachedViewOnceBuffer(targetMsgId, targetChatJid) ||
          (targetChatJidAlt ? getCachedViewOnceBuffer(targetMsgId, targetChatJidAlt) : null);
      }

      let media: {
        buffer: Buffer;
        kind: 'image' | 'video' | 'audio' | 'document' | 'sticker';
        mimetype: string;
        caption: string;
        ptt?: boolean;
      } | null = voCached
        ? {
            buffer: voCached.buffer,
            kind: voCached.kind,
            mimetype: voCached.mimetype,
            caption: voCached.caption,
            ptt: voCached.ptt,
          }
        : cachedMsg?.message
          ? await downloadMediaBufferFromMessage(cachedMsg.message, 20 * 1024 * 1024)
          : null;

      if (!media && cachedMsg && typeof (sock as any).updateMediaMessage === 'function') {
        try {
          const refreshedMessage = await refreshViewOnceMediaSafely(sock, cachedMsg);
          if (refreshedMessage) {
            cacheIncomingMessage({ key: cachedMsg.key || targetKey, message: refreshedMessage });
            media = await downloadMediaBufferFromMessage(refreshedMessage, 20 * 1024 * 1024);
          }
        } catch {}
      }

      if (!media || !Buffer.isBuffer(media.buffer) || media.buffer.length === 0) {
        this.handledVvReactionIds.delete(dedupKey);
        return;
      }

      const ownerSelfJid = ownerPhoneClean ? `${ownerPhoneClean}@s.whatsapp.net` : '';
      if (!ownerSelfJid) return;

      const senderRaw =
        cachedMsg?.key?.participantAlt ||
        cachedMsg?.key?.participant ||
        targetKey?.participant ||
        (!targetChatJid.endsWith('@g.us') ? cachedMsg?.key?.remoteJidAlt || targetChatJidAlt || targetChatJid : targetChatJid);
      const senderNum = String(senderRaw || '').split('@')[0].split(':')[0].replace(/\D/g, '');
      const senderTag = senderNum ? `@${senderNum}` : cachedMsg?.pushName || 'User';
      const senderMentionJid = senderNum ? `${senderNum}@s.whatsapp.net` : undefined;
      const mentions = senderMentionJid ? [senderMentionJid] : [];

      let chatLabel = targetChatJid.endsWith('@g.us') ? 'Group Chat' : `DM (+${senderNum || 'User'})`;
      if (targetChatJid.endsWith('@g.us')) {
        try {
          const metaGroup = await sock.groupMetadata(targetChatJid).catch(() => null);
          if (metaGroup?.subject) chatLabel = metaGroup.subject;
        } catch {}
      }

      const timeStr = formatBotLocalTime(new Date());
      const mergedContextInfo = mentions.length ? { mentionedJid: mentions } : undefined;
      const header =
        `╭━━━〔 ${reactionEmoji} *SECRET VIEW-ONCE SAVED* 〕━━━┈⊷\n` +
        `┃ 🤖 *Bot:* ${effectiveBotName}\n` +
        `┃ 👤 *Sender:* ${senderTag}\n` +
        `┃ 💬 *Chat:* ${chatLabel}\n` +
        `┃ ✨ *Trigger:* Reacted ${reactionEmoji}\n` +
        `┃ 🕒 *Time:* ${timeStr}\n` +
        `╰━━━━━━━━━━━━━━━━━━┈⊷` +
        (media.caption ? `\n\n📝 *Caption:* ${media.caption}` : '');

      if (media.kind === 'image') {
        const sent = await sock.sendMessage(ownerSelfJid, {
          image: media.buffer,
          caption: header,
          mentions,
          ...(mergedContextInfo ? { contextInfo: mergedContextInfo } : {}),
        });
        if (sent?.key?.id) this.botSentMessageIds.add(sent.key.id);
      } else if (media.kind === 'video') {
        const sent = await sock.sendMessage(ownerSelfJid, {
          video: media.buffer,
          caption: header,
          mentions,
          ...(mergedContextInfo ? { contextInfo: mergedContextInfo } : {}),
        });
        if (sent?.key?.id) this.botSentMessageIds.add(sent.key.id);
      } else if (media.kind === 'audio') {
        const infoSent = await sock.sendMessage(ownerSelfJid, {
          text: `${header}\n🎙️ *Recovered View-Once Voice Note below:*`,
          mentions,
          ...(mergedContextInfo ? { contextInfo: mergedContextInfo } : {}),
        });
        if (infoSent?.key?.id) this.botSentMessageIds.add(infoSent.key.id);
        const audioSent = await sock.sendMessage(ownerSelfJid, {
          audio: media.buffer,
          mimetype: media.mimetype || 'audio/ogg; codecs=opus',
          ptt: true,
        });
        if (audioSent?.key?.id) this.botSentMessageIds.add(audioSent.key.id);
      } else if (media.kind === 'sticker') {
        const infoSent = await sock.sendMessage(ownerSelfJid, {
          text: header,
          mentions,
          ...(mergedContextInfo ? { contextInfo: mergedContextInfo } : {}),
        });
        if (infoSent?.key?.id) this.botSentMessageIds.add(infoSent.key.id);
        const stickerSent = await sock.sendMessage(ownerSelfJid, {
          sticker: media.buffer,
        });
        if (stickerSent?.key?.id) this.botSentMessageIds.add(stickerSent.key.id);
      }

      this.addLog(
        `👀 Emoji React (${reactionEmoji}) saved View-Once ${media.kind} from ${senderTag} to Private DM`,
        'success'
      );
    } catch (err: any) {
      this.handledVvReactionIds.delete(dedupKey);
      this.addLog(`View-Once Emoji React warning: ${err?.message || err}`, 'warn');
    }
  }

  private async handleAfkAutoReply(params: {
    sock: WASocket;
    msg: any;
    remoteJid: string;
    senderJid: string;
    activeSessionPhone: string;
    activeSessionLid: string;
    sessionPrefs: SessionFeaturePrefs;
    effectiveBotName: string;
    effectiveOwnerName: string;
  }): Promise<void> {
    const {
      sock,
      msg,
      remoteJid,
      senderJid,
      activeSessionPhone,
      activeSessionLid,
      sessionPrefs,
      effectiveBotName,
      effectiveOwnerName,
    } = params;

    if (!sessionPrefs.afkEnabled || msg?.key?.fromMe) return;
    if (msg.message?.protocolMessage || msg.message?.reactionMessage) return;

    const ownerPhoneClean = String(activeSessionPhone || '').replace(/\D/g, '');
    const ownerLidClean = String(activeSessionLid || '').split('@')[0].split(':')[0].trim();
    const senderNum = String(senderJid || '').split('@')[0].split(':')[0].replace(/\D/g, '');
    if (ownerPhoneClean && senderNum === ownerPhoneClean) return;

    const isGroup = remoteJid.endsWith('@g.us');
    if (isGroup) {
      const m = msg.message || {};
      const ctx =
        m.extendedTextMessage?.contextInfo ||
        m.imageMessage?.contextInfo ||
        m.videoMessage?.contextInfo ||
        m.ephemeralMessage?.message?.extendedTextMessage?.contextInfo;
      const mentioned: string[] = Array.isArray(ctx?.mentionedJid) ? ctx.mentionedJid : [];
      const quotedParticipant = String(ctx?.participant || '');

      const matchesOwner = (jid: string) => {
        if (!jid) return false;
        const cleanNum = jid.split('@')[0].split(':')[0].replace(/\D/g, '');
        const cleanId = jid.split('@')[0].split(':')[0].trim();
        return Boolean(
          (ownerPhoneClean && cleanNum === ownerPhoneClean) ||
            (ownerLidClean && cleanId === ownerLidClean)
        );
      };

      const isOwnerMentioned = mentioned.some(matchesOwner);
      const isReplyToOwner = matchesOwner(quotedParticipant);
      if (!isOwnerMentioned && !isReplyToOwner) {
        return;
      }
    }

    const cooldownKey = `${ownerPhoneClean || 'primary'}:${remoteJid}:${senderNum || senderJid}`;
    const now = Date.now();
    const lastRepliedAt = this.afkReplyCooldowns.get(cooldownKey) || 0;
    if (now - lastRepliedAt < 180_000) {
      return;
    }
    this.afkReplyCooldowns.set(cooldownKey, now);
    if (this.afkReplyCooldowns.size > 600) {
      const oldest = this.afkReplyCooldowns.keys().next().value;
      if (oldest) this.afkReplyCooldowns.delete(oldest);
    }

    const durationLabel = formatAfkDuration(sessionPrefs.afkSince, now);
    const afkCard =
      `╭━━━〔 💤 *AFK / AUTO-BUSY MODE* 〕━━━┈⊷\n` +
      `┃ 👑 *Owner:* ${effectiveOwnerName}\n` +
      `┃ ⏳ *Away For:* ${durationLabel}\n` +
      `┃ 📝 *Reason:* ${sessionPrefs.afkReason || DEFAULT_AFK_REASON}\n` +
      `╰━━━━━━━━━━━━━━━━━━┈⊷\n` +
      `_🤖 Automated reply by *${effectiveBotName}* — Owner will reply as soon as they are back._`;

    try {
      const sent = await sock.sendMessage(
        remoteJid,
        {
          text: afkCard,
        },
        { quoted: msg }
      );
      if (sent?.key?.id) this.botSentMessageIds.add(sent.key.id);
    } catch {}
  }

  private async handleIncomingBugShield(params: {
    sock: WASocket;
    msg: any;
    remoteJid: string;
    senderJid: string;
    senderName: string;
    rawText: string;
    activeSessionPhone: string;
    isSessionOwner: boolean;
    sessionPrefs: SessionFeaturePrefs;
    effectiveBotName: string;
    inspectionOverride?: ReturnType<typeof inspectBugMessagePayload>;
  }): Promise<boolean> {
    const {
      sock,
      msg,
      remoteJid,
      senderJid,
      senderName,
      rawText,
      activeSessionPhone,
      isSessionOwner,
      sessionPrefs,
      effectiveBotName,
      inspectionOverride,
    } = params;

    if (!shouldInspectForAntiBug(sessionPrefs, remoteJid)) {
      return false;
    }

    const inspection = inspectionOverride || inspectBugMessagePayload(rawText, msg.message);
    if (!inspection.isBug) {
      return false;
    }

    const isGroup = remoteJid.endsWith('@g.us');
    const senderNum = String(senderJid || '').split('@')[0].split(':')[0].replace(/\D/g, '');
    const senderLabel = senderNum ? `@${senderNum}` : senderName || 'User';
    const mentionJid = senderNum ? `${senderNum}@s.whatsapp.net` : undefined;
    const mentions = mentionJid ? [mentionJid] : [];
    const action = sessionPrefs.antiBugAction || 'warn';

    let punishmentStatus = '🗑️ Bug Message Deleted & Purged from Phone';
    let blockedAttacker = false;

    // 1. Cut off external DM crash-bot attackers FIRST (before remaining .bug <number> loop packets arrive!)
    if (!isSessionOwner && !msg?.key?.fromMe) {
      const shouldBlockInDm =
        !isGroup &&
        (action === 'block' || action === 'kick' || (action !== 'delete' && inspection.score >= 85));
      if (shouldBlockInDm || (isGroup && action === 'block')) {
        const blockCandidates = Array.from(
          new Set(
            [
              !isGroup ? msg?.key?.remoteJidAlt : '',
              !isGroup ? remoteJid : '',
              senderJid,
              senderNum ? `${senderNum}@s.whatsapp.net` : '',
            ]
              .map((j) => String(j || '').trim())
              .filter((j) => j && !j.endsWith('@g.us') && !j.endsWith('@broadcast'))
          )
        );
        if (typeof (sock as any).updateBlockStatus === 'function') {
          for (const targetBlockJid of blockCandidates) {
            try {
              await (sock as any).updateBlockStatus(targetBlockJid, 'block');
              blockedAttacker = true;
            } catch {}
          }
        }
        if (blockedAttacker) {
          punishmentStatus = '🔒 Purged from Phone & Auto-Blocked Crash Attacker';
        }
      }

      if (isGroup && action === 'kick') {
        const kickTarget = msg?.key?.participant || senderJid;
        if (kickTarget) {
          try {
            await sock.groupParticipantsUpdate(remoteJid, [kickTarget], 'remove');
            punishmentStatus = '🚫 Purged & Kicked Crash Attacker from Group';
          } catch {
            punishmentStatus = '🗑️ Purged Bug (Make bot Group Admin to kick)';
          }
        }
      }
    } else if (inspection.isTestPayload) {
      punishmentStatus = '🗑️ Safe Crash Probe Intercepted & Purged (Owner Exempt from Block/Kick)';
    }

    // 2. Delete & Purge the malicious bug message from chat AND from the owner's linked mobile phone via App-State Sync
    const rawTs = Number(msg?.messageTimestamp || Math.floor(Date.now() / 1000));
    const msgTimestamp =
      rawTs > 1_000_000_000_000
        ? Math.floor(rawTs / 1000)
        : rawTs > 0
          ? rawTs
          : Math.floor(Date.now() / 1000);

    if (msg?.key?.id) {
      try {
        await sock.sendMessage(remoteJid, {
          delete: {
            remoteJid,
            fromMe: Boolean(msg.key.fromMe),
            id: msg.key.id,
            ...(isGroup && msg.key.participant ? { participant: msg.key.participant } : {}),
          },
        });
      } catch (delErr: any) {
        console.warn(`[AntiBug] Delete warning in ${remoteJid}: ${delErr?.message || delErr}`);
      }

      // CRITICAL for 1:1 DM Crash Protection: Issue App-State Sync deleteForMe (and clear on severe DM crash bombs)
      // so the victim's linked mobile phone deletes the corrupted message locally and never freezes on open!
      if (typeof (sock as any).chatModify === 'function') {
        try {
          await (sock as any).chatModify(
            {
              deleteForMe: {
                deleteMedia: true,
                key: {
                  remoteJid,
                  fromMe: Boolean(msg.key.fromMe),
                  id: msg.key.id,
                  ...(msg.key.participant ? { participant: msg.key.participant } : {}),
                },
                timestamp: msgTimestamp,
              },
            },
            remoteJid
          );
        } catch {}

        if (!isGroup && !isSessionOwner && !msg?.key?.fromMe && inspection.score >= 90) {
          try {
            await (sock as any).chatModify(
              {
                clear: true,
                lastMessages: [
                  {
                    key: {
                      remoteJid,
                      fromMe: Boolean(msg.key.fromMe),
                      id: msg.key.id,
                    },
                    messageTimestamp: msgTimestamp,
                  },
                ],
              } as any,
              remoteJid
            );
            punishmentStatus = blockedAttacker
              ? '🔒 Chat Purged on Phone + Attacker Auto-Blocked'
              : '🧹 Crash Node Purged from Phone via App-State Sync';
          } catch {}
        }
      }
    }

    // 3. Send Anti-Bug Shield alert card (throttled per attacker for burst floods so bot never spams alerts)
    const cooldownKey = `${activeSessionPhone || 'primary'}:${remoteJid}:${senderNum || 'anon'}`;
    const nowMs = Date.now();
    const lastAlertAt = this.bugAlertCooldowns.get(cooldownKey) || 0;
    const shouldSendAlert =
      inspection.isTestPayload ||
      (action !== 'delete' && nowMs - lastAlertAt >= 8000);

    if (shouldSendAlert) {
      this.bugAlertCooldowns.set(cooldownKey, nowMs);
      if (this.bugAlertCooldowns.size > 500) {
        const oldest = this.bugAlertCooldowns.keys().next().value;
        if (oldest) this.bugAlertCooldowns.delete(oldest);
      }

      const alertCard =
        `╭━━━〔 🛡️ *ANTI-CRASH & ANTI-BUG SHIELD* 〕━━━┈⊷\n` +
        `┃ 🤖 *Bot:* ${effectiveBotName}\n` +
        `┃ 👤 *Attacker:* ${senderLabel}\n` +
        `┃ ☣️ *Threat:* ${inspection.reason || 'Targeted Crash / Virtex Payload'}\n` +
        `┃ 🧬 *Category:* ${(inspection.category || 'crash_payload').toUpperCase()}\n` +
        `┃ 📊 *Stats:* ${inspection.charLength} chars • ${inspection.zeroWidthCount} hidden • ${inspection.combiningCount} marks\n` +
        `┃ ⚡ *Defense:* ${punishmentStatus}\n` +
        `╰━━━━━━━━━━━━━━━━━━┈⊷`;
      try {
        const sentAlert = await sock.sendMessage(remoteJid, {
          text: alertCard,
          ...(mentions.length ? { mentions } : {}),
        });
        this.recordBotSentId(sentAlert?.key?.id);
      } catch {}

      // Also notify the owner's private Self-DM when an external DM crash attack is blocked & purged
      const ownerSelfJid = activeSessionPhone ? `${activeSessionPhone}@s.whatsapp.net` : '';
      if (
        !isGroup &&
        !isSessionOwner &&
        !msg?.key?.fromMe &&
        ownerSelfJid &&
        ownerSelfJid !== remoteJid
      ) {
        try {
          const sentOwnerAlert = await sock.sendMessage(ownerSelfJid, {
            text:
              `${alertCard}\n\n` +
              `✅ *Apka WhatsApp Safe Hai:* Attacker (${senderLabel}) ne apke number par heavy crash bug bhejne ki koshish ki thi. Bot ne message ko phone se purge kar diya hai aur attacker ko block kar diya hai!`,
            ...(mentions.length ? { mentions } : {}),
          });
          this.recordBotSentId(sentOwnerAlert?.key?.id);
        } catch {}
      }
    }

    this.addLog(
      `🛡️ Anti-Bug neutralized ${inspection.reason || 'bug payload'} from ${senderNum || senderName} in ${remoteJid} (${punishmentStatus})`,
      'success'
    );
    return true;
  }

  /**
   * Collects every currently connected local WhatsApp socket on this server
   * (primary session + all connected secondary sessions).
   */
  public getLocalLiveBoostSessions(): LiveBoostSession[] {
    const sessions: LiveBoostSession[] = [];
    if (this.sock && this.connectionState === 'open') {
      sessions.push({
        number: this.phoneNumber || 'primary',
        sock: this.sock,
      });
    }
    for (const [phone, info] of this.secondarySessions.entries()) {
      if (!info?.sock) continue;
      const ws = (info.sock as any)?.ws;
      const wsState = ws?.readyState;
      const wsClosed = wsState === 2 || wsState === 3 || ws?.isOpen === false;
      if (!wsClosed) {
        sessions.push({ number: phone, sock: info.sock });
      }
    }
    return sessions;
  }

  /**
   * Returns all known peer server URLs across Primary, configured workers, worker vault backups, balancer sync, and Cloud Vault.
   */
  public getAllKnownClusterPeerUrls(): string[] {
    const settings = botDb.getSettings();
    const urls = new Set<string>();
    const add = (raw?: string | null) => {
      const clean = normalizeWorkerBaseUrl(raw || '');
      if (clean) urls.add(clean);
    };
    for (const u of parseClusterWorkerUrls(settings.cluster_worker_urls || '')) {
      add(u);
    }
    add(settings.primary_server_url);
    add(process.env.PRIMARY_SERVER_URL);
    for (const [wk, wv] of Object.entries(botDb.getAllWorkerVaultBackups())) {
      add(wk);
      add(wv?.workerUrl);
    }
    for (const u of sessionCloudSync.getKnownClusterUrls()) {
      add(u);
    }
    for (const u of clusterBalancer.getKnownPeerUrls()) {
      add(u);
    }
    return Array.from(urls);
  }

  /**
   * Boosts a WhatsApp Channel post using all connected sessions on THIS server node.
   * Called both locally and via authenticated POST /api/cluster/channel/boost from peer servers.
   */
  public async boostLocalSessionsForChannel(params: {
    jid: string;
    serverId: string;
    inviteCode?: string;
    emojis?: string[];
    sessionOffset?: number;
    minDelayMs?: number;
    maxDelayMs?: number;
    skipDedup?: boolean;
    fallbackSock?: WASocket;
    excludePhones?: string[];
    concurrency?: number;
    opTimeoutMs?: number;
    totalTimeoutMs?: number;
  }): Promise<BoostPostResult & { ignoredSelf?: boolean }> {
    const jid = normalizeNewsletterJidStrict(params.jid);
    const serverId = String(params.serverId || '').trim();
    if (!jid || !serverId) {
      return {
        jid,
        serverId,
        totalSessions: 0,
        reactedCount: 0,
        emojiBreakdown: {},
        errors: [],
      };
    }

    const excludeSet = new Set(
      (params.excludePhones || []).map((p) => String(p || '').replace(/\D/g, '')).filter(Boolean)
    );
    const allLocalSessions = this.getLocalLiveBoostSessions();
    if (allLocalSessions.length === 0 && params.fallbackSock) {
      const trigPhone =
        String((params.fallbackSock as any)?.__sessionPhoneOverride || params.fallbackSock?.user?.id || 'primary')
          .split(':')[0]
          .split('@')[0]
          .replace(/\D/g, '') || 'primary';
      allLocalSessions.push({ number: trigPhone, sock: params.fallbackSock });
    }

    const sessions =
      excludeSet.size > 0
        ? allLocalSessions.filter((s) => !excludeSet.has(String(s.number || '').replace(/\D/g, '')))
        : allLocalSessions;

    // If every local session on this server was already boosted by the caller, this was a self-loop call
    if (allLocalSessions.length > 0 && sessions.length === 0 && excludeSet.size > 0) {
      return {
        jid,
        serverId,
        totalSessions: 0,
        reactedCount: 0,
        emojiBreakdown: {},
        errors: [],
        ignoredSelf: true,
      };
    }

    if (!params.skipDedup) {
      const now = Date.now();
      const dedupKey = `${jid}:${serverId}`;
      const prevTs = this.channelAutoReactDedup.get(dedupKey) || 0;
      if (prevTs && now - prevTs < 10 * 60_000) {
        return {
          jid,
          serverId,
          totalSessions: 0,
          reactedCount: 0,
          emojiBreakdown: {},
          errors: [],
        };
      }
      this.channelAutoReactDedup.set(dedupKey, now);
      if (this.channelAutoReactDedup.size > 500) {
        const oldestKey = this.channelAutoReactDedup.keys().next().value;
        if (oldestKey) this.channelAutoReactDedup.delete(oldestKey);
      }
    }

    return await boostChannelPostAcrossSessions({
      jid,
      serverId,
      inviteCode: params.inviteCode,
      emojis: params.emojis,
      sessions,
      sessionOffset: params.sessionOffset ?? 0,
      minDelayMs: params.minDelayMs ?? 50,
      maxDelayMs: params.maxDelayMs ?? 150,
      autoFollowOnRetry: true,
      concurrency: params.concurrency ?? 8,
      opTimeoutMs: params.opTimeoutMs ?? 4500,
      totalTimeoutMs: params.totalTimeoutMs ?? 12_000,
    });
  }

  /**
   * Follows a WhatsApp Channel across all connected sessions on THIS server node.
   */
  public async followLocalSessionsForChannel(
    jidRaw: string,
    excludePhones?: string[]
  ): Promise<{ total: number; followed: number; ignoredSelf?: boolean }> {
    const jid = normalizeNewsletterJidStrict(jidRaw);
    const excludeSet = new Set(
      (excludePhones || []).map((p) => String(p || '').replace(/\D/g, '')).filter(Boolean)
    );
    const allLocal = this.getLocalLiveBoostSessions();
    const sessions =
      excludeSet.size > 0
        ? allLocal.filter((s) => !excludeSet.has(String(s.number || '').replace(/\D/g, '')))
        : allLocal;
    if (allLocal.length > 0 && sessions.length === 0 && excludeSet.size > 0) {
      return { total: 0, followed: 0, ignoredSelf: true };
    }
    if (!jid || sessions.length === 0) {
      return { total: sessions.length, followed: 0 };
    }
    let followed = 0;
    await Promise.all(
      sessions.map(async (s) => {
        if (typeof s.sock?.newsletterFollow === 'function') {
          try {
            await withTimeout(
              Promise.resolve(s.sock.newsletterFollow(jid)),
              3500,
              'newsletterFollow timeout'
            );
            followed += 1;
          } catch (fErr: any) {
            if (/409|already|following|Unexpected token|not valid JSON/i.test(String(fErr?.message || ''))) {
              followed += 1;
            }
          }
        }
      })
    );
    return { total: sessions.length, followed };
  }

  /**
   * Starts a lightweight 20-second fallback watcher on Primary so permanent channels set via
   * `.chreactboost set` / `.autochreact add` ALWAYS react to every new post even if WhatsApp
   * does not push a real-time `messages.upsert` event (e.g. channel owner posting from phone).
   * Zero-load no-op when disabled or no permanent channels are configured.
   */
  private startChannelAutoReactWatcher(): void {
    if (this.channelAutoReactWatcherTimer) {
      clearInterval(this.channelAutoReactWatcherTimer);
      this.channelAutoReactWatcherTimer = null;
    }
    this.channelAutoReactWatcherTimer = setInterval(() => {
      if (this.isShuttingDown) return;
      void this.pollPermanentChannelAutoReactsOnce().catch(() => {});
    }, 20_000);
    if (this.channelAutoReactWatcherTimer.unref) {
      this.channelAutoReactWatcherTimer.unref();
    }
  }

  public async pollPermanentChannelAutoReactsOnce(): Promise<number> {
    if (this.isShuttingDown || this.isChannelAutoReactPollRunning) return 0;
    if (sessionCloudSync.isWorkerNode()) return 0;

    const settings = botDb.getSettings();
    const cfg = normalizeChannelAutoReactConfig(settings[CHANNEL_AUTO_REACT_SETTING_KEY]);
    if (!cfg.enabled) return 0;

    const enabledChannels = cfg.channels.filter((c) => c.enabled && c.jid.endsWith('@newsletter'));
    if (enabledChannels.length === 0) return 0;

    const liveSessions = this.getLocalLiveBoostSessions();
    const pollSession = liveSessions.find((s) => typeof s.sock?.newsletterFetchMessages === 'function');
    if (!pollSession?.sock) return 0;

    this.isChannelAutoReactPollRunning = true;
    let triggeredPosts = 0;
    try {
      const sock = pollSession.sock;
      for (const rule of enabledChannels) {
        if (this.isShuttingDown) break;
        try {
          // Best-effort follow + subscribe to WhatsApp live newsletter updates once per channel per boot
          if (!this.channelAutoReactSubscribedJids.has(rule.jid)) {
            this.channelAutoReactSubscribedJids.add(rule.jid);
            if (typeof sock.newsletterFollow === 'function') {
              await withTimeout(
                Promise.resolve(sock.newsletterFollow(rule.jid)),
                3000,
                'newsletterFollow poll timeout'
              ).catch(() => {});
            }
            if (typeof sock.subscribeNewsletterUpdates === 'function') {
              void withTimeout(
                Promise.resolve(sock.subscribeNewsletterUpdates(rule.jid)),
                2500,
                'subscribeNewsletterUpdates timeout'
              ).catch(() => {});
            }
          }

          const res = await withTimeout(
            Promise.resolve(sock.newsletterFetchMessages(rule.jid, 3)),
            4000,
            'newsletterFetchMessages poll timeout'
          );
          const fetchedIds = extractNewsletterServerIds(res);

          let prevSeen = this.channelAutoReactLastSeenPostId.get(rule.jid);
          // Honor persisted baselineServerId across restarts so posts arriving right after `set`/`on` or restart
          // are never treated as historical (findNewChannelPostServerIds safely caps catch-up at 3 newest posts).
          if (
            prevSeen === undefined &&
            typeof rule.baselineServerId === 'number' &&
            Number.isFinite(rule.baselineServerId) &&
            rule.baselineServerId >= 0
          ) {
            prevSeen = rule.baselineServerId;
          }

          const diff = findNewChannelPostServerIds(fetchedIds, prevSeen, 3);
          if (fetchedIds.length > 0 || prevSeen === undefined) {
            this.channelAutoReactLastSeenPostId.set(rule.jid, diff.nextBaseline);
          }

          for (const newSid of diff.newServerIds) {
            if (this.isShuttingDown) break;
            triggeredPosts += 1;
            await this.triggerChannelAutoReactForPost(sock, rule.jid, String(newSid)).catch(() => {});
          }
        } catch {
          // Ignore transient network/timeout error on individual channel poll
        }
      }
    } finally {
      this.isChannelAutoReactPollRunning = false;
    }
    return triggeredPosts;
  }

  /**
   * Automatically reacts to newly arriving WhatsApp Channel (@newsletter) posts
   * using configured custom emojis across ALL connected sessions (local + all cluster servers).
   */
  private async handleIncomingChannelAutoReact(triggerSock: WASocket, msg: any): Promise<void> {
    const postInfo = extractNewsletterPostInfo(msg);
    if (!postInfo) return;
    await this.triggerChannelAutoReactForPost(triggerSock, postInfo.jid, postInfo.serverId);
  }

  public async triggerChannelAutoReactForPost(
    triggerSock: WASocket,
    jidRaw: string,
    serverIdRaw: string
  ): Promise<void> {
    const jid = normalizeNewsletterJidStrict(jidRaw);
    const serverId = String(serverIdRaw || '').replace(/\D/g, '');
    if (!jid || !serverId) return;

    const settings = botDb.getSettings();
    const cfg = normalizeChannelAutoReactConfig(settings[CHANNEL_AUTO_REACT_SETTING_KEY]);
    const rule = findMatchingAutoReactRule(cfg, jid);
    if (!rule) return;

    // Advance watcher watermark immediately so periodic polling never re-triggers the same post
    const numericSid = Number(serverId);
    if (Number.isFinite(numericSid) && numericSid > 0) {
      const prevSeen = this.channelAutoReactLastSeenPostId.get(rule.jid) || 0;
      if (numericSid > prevSeen) {
        this.channelAutoReactLastSeenPostId.set(rule.jid, numericSid);
      }
    }

    // Deduplicate once BEFORE both local boost and cluster fan-out so multiple local sessions
    // receiving the same messages.upsert (or real-time + watcher overlap) never double-react!
    const now = Date.now();
    const dedupKey = `${jid}:${serverId}`;
    const prevTs = this.channelAutoReactDedup.get(dedupKey) || 0;
    if (prevTs && now - prevTs < 10 * 60_000) return;
    this.channelAutoReactDedup.set(dedupKey, now);
    if (this.channelAutoReactDedup.size > 500) {
      const oldestKey = this.channelAutoReactDedup.keys().next().value;
      if (oldestKey) this.channelAutoReactDedup.delete(oldestKey);
    }

    const useAllSessions = cfg.allSessions && rule.allSessions !== false;

    if (!useAllSessions) {
      const trigPhone =
        String((triggerSock as any)?.__sessionPhoneOverride || triggerSock?.user?.id || 'primary')
          .split(':')[0]
          .split('@')[0]
          .replace(/\D/g, '') || 'primary';
      const singleRes = await boostChannelPostAcrossSessions({
        jid,
        serverId,
        inviteCode: rule.inviteCode,
        emojis: rule.emojis,
        sessions: [{ number: trigPhone, sock: triggerSock }],
        minDelayMs: 500,
        maxDelayMs: 1500,
        autoFollowOnRetry: true,
      });
      if (singleRes.reactedCount > 0) {
        this.recordAutoReactStats(jid, rule.name, serverId, singleRes);
      }
      return;
    }

    // All-Sessions Cluster Mode: boost all local sessions AND fan out to every peer server in parallel
    const selfOrigin =
      clusterBalancer.getDetectedSelfOrigin() ||
      normalizeWorkerBaseUrl(
        (process.env.HEROKU_APP_NAME ? `https://${process.env.HEROKU_APP_NAME}.herokuapp.com` : '') ||
          process.env.APP_URL ||
          settings.render_url ||
          ''
      );
    const primaryNorm = normalizeWorkerBaseUrl(settings.primary_server_url || process.env.PRIMARY_SERVER_URL || '');
    const renderNorm = normalizeWorkerBaseUrl(settings.render_url || '');
    const selfAliases = [
      selfOrigin,
      ...(renderNorm && (!primaryNorm || renderNorm !== primaryNorm) ? [renderNorm] : []),
    ].filter(Boolean);
    const rawWorkers = resolveEffectiveClusterWorkerUrls(settings.cluster_worker_urls);
    const localSessions = this.getLocalLiveBoostSessions();
    const localPhones = localSessions.map((s) => String(s.number || '').replace(/\D/g, '')).filter(Boolean);

    const [localRes, clusterRes] = await Promise.all([
      this.boostLocalSessionsForChannel({
        jid,
        serverId,
        inviteCode: rule.inviteCode,
        emojis: rule.emojis,
        minDelayMs: 120,
        maxDelayMs: 350,
        skipDedup: true,
        fallbackSock: triggerSock,
      }),
      clusterBalancer.fanOutChannelBoostToCluster({
        rawWorkerUrls: rawWorkers,
        primaryServerUrl: settings.primary_server_url || process.env.PRIMARY_SERVER_URL,
        selfOrigin,
        selfAliases,
        extraPeerUrls: this.getAllKnownClusterPeerUrls(),
        excludePhones: localPhones,
        jid,
        serverId,
        inviteCode: rule.inviteCode,
        emojis: rule.emojis,
        sessionOffsetBase: Math.max(1, localSessions.length),
        minDelayMs: 120,
        maxDelayMs: 350,
        skipDedup: false,
      }),
    ]);

    const merged = mergeBoostResults(localRes, [clusterRes]);
    if (merged.reactedCount > 0) {
      this.recordAutoReactStats(jid, rule.name, serverId, merged);
    }
  }

  private recordAutoReactStats(jid: string, channelName: string, serverId: string, boostResult: BoostPostResult): void {
    try {
      const prev = this.pendingAutoReactStats.get(jid);
      this.pendingAutoReactStats.set(jid, {
        reactedCount: (prev?.reactedCount || 0) + boostResult.reactedCount,
        lastBoostAt: Date.now(),
      });
      // Batch stats persistence every 5 minutes (and on graceful shutdown) instead of rewriting
      // the entire encrypted bot_settings row 1.5s after every single channel post.
      if (!this.autoReactStatsFlushTimer && !this.isShuttingDown) {
        this.autoReactStatsFlushTimer = setTimeout(() => {
          this.autoReactStatsFlushTimer = null;
          this.flushPendingAutoReactStatsNow(true);
        }, 5 * 60_000);
        if (this.autoReactStatsFlushTimer.unref) {
          this.autoReactStatsFlushTimer.unref();
        }
      }
    } catch {}

    const emojiSummary = Object.entries(boostResult.emojiBreakdown)
      .map(([e, n]) => `${e}×${n}`)
      .join(' ');
    this.addLog(
      `🔥 Channel Auto-React boosted ${channelName} (post #${serverId}) with ${boostResult.reactedCount}/${boostResult.totalSessions} session(s): ${emojiSummary}`,
      'success'
    );
  }

  private flushPendingAutoReactStatsNow(scheduleVaultSync = true): void {
    if (this.pendingAutoReactStats.size === 0) return;
    const batch = Array.from(this.pendingAutoReactStats.entries());
    this.pendingAutoReactStats.clear();
    try {
      const latestSettings = botDb.getSettings();
      const latestCfg = normalizeChannelAutoReactConfig(latestSettings[CHANNEL_AUTO_REACT_SETTING_KEY]);
      let changed = false;
      for (const [jid, delta] of batch) {
        const targetRule = latestCfg.channels.find((c) => c.jid === jid);
        if (targetRule && delta.reactedCount > 0) {
          targetRule.totalReactions += delta.reactedCount;
          targetRule.lastBoostAt = Math.max(targetRule.lastBoostAt || 0, delta.lastBoostAt);
          changed = true;
        }
      }
      if (changed) {
        botDb.updateSetting(CHANNEL_AUTO_REACT_SETTING_KEY, JSON.stringify(latestCfg));
        if (scheduleVaultSync) {
          this.scheduleSettingsVaultSync(2000);
        }
      }
    } catch {}
  }

  private async handleIncomingStatusBroadcast(params: {
    sock: WASocket;
    msg: any;
    activeSessionPhone: string;
    activeSessionLid: string;
    sessionPrefs: SessionFeaturePrefs;
  }): Promise<boolean> {
    const { sock, msg, activeSessionPhone, activeSessionLid, sessionPrefs } = params;
    if (!isViewableStatusMessage(msg)) {
      return false;
    }

    cacheStatusMessage(activeSessionPhone || 'primary', msg);

    if (isOwnStatusBroadcast(msg.key, activeSessionPhone, activeSessionLid)) {
      return true;
    }

    if (
      !sessionPrefs.autoStatusView &&
      !sessionPrefs.autoStatusReact &&
      !sessionPrefs.autoStatusReply &&
      !sessionPrefs.autoStatusSave
    ) {
      return true;
    }

    const extraParticipants: string[] = [];
    const lidMapping = (sock as any)?.signalRepository?.lidMapping;
    const rawCandidates = [
      msg.key?.participant,
      (msg.key as any)?.participantAlt,
      (msg.key as any)?.remoteJidAlt,
    ]
      .map((x) => (typeof x === 'string' ? x.trim() : ''))
      .filter(Boolean);

    if (lidMapping) {
      for (const cand of rawCandidates) {
        const bareAt = cand.indexOf('@');
        const normalizedCand =
          bareAt > 0 ? `${cand.slice(0, bareAt).split(':')[0]}${cand.slice(bareAt)}` : cand;
        try {
          if (normalizedCand.endsWith('@lid') && typeof lidMapping.getPNForLID === 'function') {
            const pn = await lidMapping.getPNForLID(normalizedCand);
            if (pn && typeof pn === 'string') {
              const atIdx = pn.indexOf('@');
              extraParticipants.push(atIdx > 0 ? `${pn.slice(0, atIdx).split(':')[0]}${pn.slice(atIdx)}` : pn);
            }
          } else if (
            normalizedCand.endsWith('@s.whatsapp.net') &&
            typeof lidMapping.getLIDForPN === 'function'
          ) {
            const lid = await lidMapping.getLIDForPN(normalizedCand);
            if (lid && typeof lid === 'string') {
              const atIdx = lid.indexOf('@');
              extraParticipants.push(atIdx > 0 ? `${lid.slice(0, atIdx).split(':')[0]}${lid.slice(atIdx)}` : lid);
            }
          }
        } catch {}
      }
    }

    if (sessionPrefs.autoStatusView) {
      const readKeys = buildStatusReadKeys(msg.key, extraParticipants);
      const waitForReceiptAck = (sock as any).__waitForReceiptAck;
      const result = await dispatchStatusViewReceipt(
        sock,
        readKeys,
        typeof waitForReceiptAck === 'function' ? { waitForReceiptAck } : undefined
      );
      if (result.sent === 0 && result.error) {
        console.warn(
          `[AutoStatusSeen] Receipt error for ${msg.key?.id || 'status'} (${msg.key?.participant || 'unknown'}): ${result.error}`
        );
        this.addLog(
          `⚠️ Auto Status Seen receipt rejected for ${msg.key?.participant || 'contact'} (${result.error})`,
          'warn'
        );
      } else if (result.sent > 0) {
        const who =
          (msg.pushName ? `${msg.pushName} ` : '') +
          (msg.key?.remoteJidAlt || msg.key?.participant || '').split('@')[0];
        this.addLog(
          `👁️ Auto Status Seen: viewed status from ${who || 'contact'}${result.ackConfirmed ? ' ✓' : ''}`,
          'info'
        );
      }
    }

    if (sessionPrefs.autoStatusReact) {
      if (sessionPrefs.autoStatusView) {
        await new Promise((r) => setTimeout(r, 350));
      }
      const reactCandidates = buildStatusReactCandidates({
        key: msg.key,
        extraParticipants,
        selfId: sock.user?.id || (sock as any)?.authState?.creds?.me?.id,
        selfLid: (sock.user as any)?.lid || (sock as any)?.authState?.creds?.me?.lid || activeSessionLid,
      });
      if (reactCandidates.length > 0) {
        const reactEmoji = String(sessionPrefs.autoStatusEmoji || '').trim() || '💚';
        const waitForMessageAck = (sock as any).__waitForMessageAck;
        const reactResult = await dispatchStatusReaction(sock, reactCandidates, reactEmoji, {
          ...(typeof waitForMessageAck === 'function' ? { waitForMessageAck } : {}),
          onSentMessageId: (id) => {
            this.botSentMessageIds.add(id);
          },
        });
        const who =
          (msg.pushName ? `${msg.pushName} ` : '') +
          (msg.key?.remoteJidAlt || msg.key?.participant || '').split('@')[0];
        if (reactResult.sent === 0 && reactResult.error) {
          console.warn(
            `[AutoStatusReact] Failed reacting to status ${msg.key?.id} (${msg.key?.participant || 'unknown'}): ${reactResult.error}`
          );
          this.addLog(
            `⚠️ Auto Status Like rejected for ${who || msg.key?.participant || 'contact'} (${reactResult.error})`,
            'warn'
          );
        } else if (reactResult.sent > 0) {
          this.addLog(
            `💖 Auto Status Like: reacted ${reactEmoji} to ${who || 'contact'} (${reactResult.mode || 'ok'})${reactResult.ackConfirmed ? ' ✓' : ''}`,
            'info'
          );
        }
      }
    }

    if (sessionPrefs.autoStatusReply) {
      if (sessionPrefs.autoStatusView || sessionPrefs.autoStatusReact) {
        await new Promise((r) => setTimeout(r, 450));
      }
      const replyTargets = buildStatusReplyTargets({
        msg,
        extraParticipants,
        selfId: sock.user?.id || (sock as any)?.authState?.creds?.me?.id,
        selfLid: (sock.user as any)?.lid || (sock as any)?.authState?.creds?.me?.lid || activeSessionLid,
      });
      if (replyTargets.length > 0) {
        const replyText = String(sessionPrefs.autoStatusReplyText || '').trim() || 'Nice status! 🔥';
        const waitForMessageAck = (sock as any).__waitForMessageAck;
        const replyResult = await dispatchStatusReply(sock, replyTargets, replyText, {
          ...(typeof waitForMessageAck === 'function' ? { waitForMessageAck } : {}),
          onSentMessageId: (id) => {
            this.botSentMessageIds.add(id);
          },
        });
        const who =
          (msg.pushName ? `${msg.pushName} ` : '') +
          (msg.key?.remoteJidAlt || msg.key?.participant || '').split('@')[0];
        if (replyResult.sent === 0 && replyResult.error) {
          console.warn(
            `[AutoStatusReply] Failed replying to status ${msg.key?.id} (${msg.key?.participant || 'unknown'}): ${replyResult.error}`
          );
          this.addLog(
            `⚠️ Auto Status Reply failed for ${who || msg.key?.participant || 'contact'} (${replyResult.error})`,
            'warn'
          );
        } else if (replyResult.sent > 0) {
          this.addLog(
            `💬 Auto Status Reply: sent to ${who || 'contact'}${replyResult.ackConfirmed ? ' ✓' : ''}`,
            'info'
          );
        }
      }
    }

    if (sessionPrefs.autoStatusSave) {
      try {
        const ownerPhone =
          activeSessionPhone ||
          (sock?.user?.id ? sock.user.id.split(':')[0].split('@')[0].replace(/\D/g, '') : '') ||
          this.phoneNumber ||
          '';
        const ownerSelfJid = ownerPhone ? `${ownerPhone}@s.whatsapp.net` : '';
        if (ownerSelfJid) {
          const allPosterCandidates = [
            (msg.key as any)?.remoteJidAlt,
            (msg.key as any)?.participantAlt,
            msg.key?.participant,
            ...extraParticipants,
          ]
            .map((x) => (typeof x === 'string' ? x.trim() : ''))
            .filter(Boolean);
          const pnPoster = allPosterCandidates.find((j) => j.endsWith('@s.whatsapp.net'));
          const fallbackPoster = allPosterCandidates[0] || '';
          const posterDigits = (pnPoster || fallbackPoster)
            .split('@')[0]
            .split(':')[0]
            .replace(/\D/g, '');
          const posterLabel = pnPoster && posterDigits ? `+${posterDigits}` : posterDigits || 'Contact';
          const posterDisplay = msg.pushName ? `${msg.pushName} (${posterLabel})` : posterLabel;
          const posterMentionJid = pnPoster && posterDigits ? `${posterDigits}@s.whatsapp.net` : undefined;
          const mentions = posterMentionJid ? [posterMentionJid] : [];
          const tenantBrand = tenantPlatform.resolveTenantBrandByPhone(ownerPhone);
          const botNameForCard =
            sessionPrefs.customBotName ||
            tenantBrand?.botName ||
            botDb.getSettings().bot_name ||
            'MR ALI MD';
          const timeStr = formatBotLocalTime(new Date());

          let media = msg.key?.id ? getCachedGeneralMediaBuffer(msg.key.id) : null;
          if (!media) {
            const dl = await downloadMediaBufferFromMessage(msg.message, 25 * 1024 * 1024);
            if (dl) {
              media = {
                msgId: String(msg.key?.id || 'status'),
                remoteJid: ownerSelfJid,
                ...dl,
                timestamp: Date.now(),
              };
            }
          }
          if (!media && typeof (sock as any).updateMediaMessage === 'function') {
            try {
              const refreshed = await (sock as any).updateMediaMessage(msg);
              if (refreshed?.message) {
                const dlRef = await downloadMediaBufferFromMessage(refreshed.message, 25 * 1024 * 1024);
                if (dlRef) {
                  media = {
                    msgId: String(msg.key?.id || 'status'),
                    remoteJid: ownerSelfJid,
                    ...dlRef,
                    timestamp: Date.now(),
                  };
                }
              }
            } catch {}
          }

          const header =
            `╭━━━〔 💾 *AUTO STATUS SAVED* 〕━━━┈⊷\n` +
            `┃ 🤖 *Bot:* ${botNameForCard}\n` +
            `┃ 👤 *From:* ${posterDisplay}\n` +
            `┃ 🕒 *Time:* ${timeStr}\n` +
            `╰━━━━━━━━━━━━━━━━━━┈⊷`;

          if (media && Buffer.isBuffer(media.buffer) && media.buffer.length > 0) {
            const captionWithText = `${header}${media.caption ? `\n\n📝 *Caption:* ${media.caption}` : ''}`;
            const ctxInfo = mentions.length ? { mentionedJid: mentions } : undefined;
            if (media.kind === 'image') {
              const sent = await sock.sendMessage(ownerSelfJid, {
                image: media.buffer,
                caption: captionWithText,
                mentions,
                ...(ctxInfo ? { contextInfo: ctxInfo } : {}),
              });
              this.recordBotSentId(sent?.key?.id);
              this.addLog(`💾 Auto Status Save: saved image from ${posterDisplay} to DM`, 'info');
            } else if (media.kind === 'video') {
              const sent = await sock.sendMessage(ownerSelfJid, {
                video: media.buffer,
                caption: captionWithText,
                mentions,
                ...(ctxInfo ? { contextInfo: ctxInfo } : {}),
              });
              this.recordBotSentId(sent?.key?.id);
              this.addLog(`💾 Auto Status Save: saved video from ${posterDisplay} to DM`, 'info');
            } else if (media.kind === 'audio') {
              const infoSent = await sock.sendMessage(ownerSelfJid, {
                text: `${header}\n🎵 *Audio Status saved below:*`,
                mentions,
                ...(ctxInfo ? { contextInfo: ctxInfo } : {}),
              });
              this.recordBotSentId(infoSent?.key?.id);
              const audioSent = await sock.sendMessage(ownerSelfJid, {
                audio: media.buffer,
                mimetype: media.mimetype || 'audio/ogg; codecs=opus',
                ptt: Boolean(media.ptt),
              });
              this.recordBotSentId(audioSent?.key?.id);
              this.addLog(`💾 Auto Status Save: saved audio from ${posterDisplay} to DM`, 'info');
            } else if (media.kind === 'sticker') {
              const infoSent = await sock.sendMessage(ownerSelfJid, {
                text: `${header}\n🧩 *Sticker Status saved below:*`,
                mentions,
                ...(ctxInfo ? { contextInfo: ctxInfo } : {}),
              });
              this.recordBotSentId(infoSent?.key?.id);
              const stSent = await sock.sendMessage(ownerSelfJid, { sticker: media.buffer });
              this.recordBotSentId(stSent?.key?.id);
              this.addLog(`💾 Auto Status Save: saved sticker from ${posterDisplay} to DM`, 'info');
            } else if (media.kind === 'document') {
              const docSent = await sock.sendMessage(ownerSelfJid, {
                document: media.buffer,
                mimetype: media.mimetype || 'application/octet-stream',
                fileName: media.fileName || 'status-file',
                caption: captionWithText,
                mentions,
                ...(ctxInfo ? { contextInfo: ctxInfo } : {}),
              });
              this.recordBotSentId(docSent?.key?.id);
              this.addLog(`💾 Auto Status Save: saved document from ${posterDisplay} to DM`, 'info');
            }
          } else {
            const statusText = extractMessageContentText(msg.message);
            if (statusText && statusText.trim()) {
              const ctxInfo = mentions.length ? { mentionedJid: mentions } : undefined;
              const sent = await sock.sendMessage(ownerSelfJid, {
                text: `${header}\n\n💬 ${statusText.trim()}`,
                mentions,
                ...(ctxInfo ? { contextInfo: ctxInfo } : {}),
              });
              this.recordBotSentId(sent?.key?.id);
              this.addLog(`💾 Auto Status Save: saved text status from ${posterDisplay} to DM`, 'info');
            }
          }
        }
      } catch (saveErr: any) {
        this.addLog(`Auto Status Save warning: ${saveErr?.message || saveErr}`, 'warn');
      }
    }

    return true;
  }

  private async handleSessionFeatureCommand(params: {
    sock: WASocket;
    msg: any;
    remoteJid: string;
    senderName: string;
    activeSessionPhone: string;
    isPrimarySession: boolean;
    isSessionOwner: boolean;
    activeBotMode: 'public' | 'private';
    sessionPrefs: SessionFeaturePrefs;
    effectivePrefix: string;
    effectiveBotName: string;
    effectiveOwnerName: string;
    tenantBrand?: TenantRuntimeBrand | null;
    parsed: ParsedSessionFeatureCommand;
  }): Promise<void> {
    const {
      sock,
      msg,
      remoteJid,
      senderName,
      activeSessionPhone,
      isPrimarySession,
      isSessionOwner,
      activeBotMode,
      sessionPrefs,
      effectivePrefix: p,
      effectiveBotName,
      effectiveOwnerName,
      tenantBrand,
      parsed,
    } = params;

    const savePrefs = (patch: Partial<SessionFeaturePrefs>): SessionFeaturePrefs => {
      const updated = botDb.updateSessionFeaturePrefs(activeSessionPhone, patch);
      if (isPrimarySession && activeSessionPhone) {
        botDb.updateSessionFeaturePrefs('primary', patch);
      }
      this.scheduleSettingsVaultSync(500);
      this.scheduleCloudVaultSync(1500, true);
      this.scheduleWorkerVaultPushToPrimary(1500);
      return updated;
    };
    const reply = async (text: string) => {
      try {
        let finalText = text;
        let featureCtx: any = undefined;
        if (tenantBrand) {
          const brandConfig = buildTenantBrandConfig(botDb.getSettings(), tenantBrand, sessionPrefs);
          finalText = sanitizeBrandText(text, brandConfig);
          if (tenantBrand.channelForwardingEnabled && (tenantBrand.channelUrl || tenantBrand.channelJid)) {
            let resolvedJid = normalizeNewsletterJid(tenantBrand.channelJid);
            let resolvedName = tenantBrand.channelName || effectiveBotName;
            if ((!resolvedJid || !resolvedJid.endsWith('@newsletter')) && tenantBrand.channelUrl) {
              const resolved = await this.ensureTenantChannelResolved(sock, tenantBrand, 1800).catch(() => null);
              if (resolved?.channelJid) {
                resolvedJid = resolved.channelJid;
                resolvedName = resolved.channelName || resolvedName;
              }
            }
            featureCtx = this.buildBrandForwardContextInfo({
              channelJid: resolvedJid,
              channelName: resolvedName,
              channelUrl: tenantBrand.channelUrl,
              botName: effectiveBotName,
            });
          }
        }
        const sent = await sock.sendMessage(
          remoteJid,
          { text: finalText, ...(featureCtx ? { contextInfo: featureCtx } : {}) },
          { quoted: msg }
        );
        if (sent?.key?.id) this.botSentMessageIds.add(sent.key.id);
        this.executedCommandsCount++;
      } catch {}
    };

    const args = parsed.args || [];
    const sub = (parsed.subCommand || '').toLowerCase();
    const sessionKey = activeSessionPhone || 'primary';

    // Direct URL or Reply-to-Link support for .autodl / .autotiktok:
    // If the user runs `.autodl <link>` or replies `.autodl` to a message containing an IG/FB/YT/TikTok link,
    // immediately download the media instead of showing a settings usage error.
    if (parsed.type === 'autodl' || parsed.type === 'autotiktok') {
      const mInner = msg?.message || {};
      const ctxInfo =
        mInner.extendedTextMessage?.contextInfo ||
        mInner.imageMessage?.contextInfo ||
        mInner.videoMessage?.contextInfo ||
        mInner.ephemeralMessage?.message?.extendedTextMessage?.contextInfo ||
        mInner.viewOnceMessage?.message?.extendedTextMessage?.contextInfo;
      const quotedText = extractMessageContentText(ctxInfo?.quotedMessage) || '';
      const candidateLinkText = `${parsed.rawArgs || ''} ${quotedText}`.trim();
      const isToggleKeyword = [
        'on', 'off', 'enable', 'disable', '1', '0', 'true', 'false',
        'dm', 'dms', 'private', 'inbox', 'pm',
        'group', 'groups', 'gc',
        'all', 'both', 'everywhere', 'status',
      ].includes(sub);

      if (!isToggleKeyword && candidateLinkText) {
        const directSocialMatch = extractSocialMediaUrl(candidateLinkText);
        if (directSocialMatch) {
          this.addLog(
            `🎬 Direct "${p}${parsed.type}" download [${directSocialMatch.platform.toUpperCase()}] for ${senderName}`,
            'info'
          );
          await this.handleAutoSocialDownload({
            sock,
            msg,
            remoteJid,
            socialMatch: directSocialMatch,
            effectiveBotName,
            configuredPrefix: p,
            senderName,
            sessionPhone: activeSessionPhone,
            notifyOnError: true,
          });
          return;
        }
        const directTiktokUrl = extractTikTokUrl(candidateLinkText);
        if (directTiktokUrl) {
          this.addLog(`🎵 Direct "${p}${parsed.type}" TikTok download for ${senderName}`, 'info');
          await this.handleAutoTikTokDownload({
            sock,
            msg,
            remoteJid,
            tiktokUrl: directTiktokUrl,
            effectiveBotName,
            configuredPrefix: p,
            senderName,
            sessionPhone: activeSessionPhone,
            notifyOnError: true,
          });
          return;
        }
      }
    }

    if (parsed.ownerOnly && !isSessionOwner) {
      await reply('⛔ Only the connected bot owner can change bot settings and automation controls.');
      return;
    }

    this.addLog(
      `⚙️ Executed "${p}${parsed.type}${sub ? ' ' + sub : ''}" for ${senderName} in ${remoteJid}`,
      'info'
    );

    switch (parsed.type) {
      case 'savestatus': {
        await this.handleSaveStatusCommand(sock, msg, remoteJid, activeSessionPhone, effectiveBotName);
        this.executedCommandsCount++;
        return;
      }

      case 'mybot': {
        await reply(
          formatMyBotDashboard({
            prefs: sessionPrefs,
            mode: activeBotMode,
            effectivePrefix: p,
            effectiveBotName,
            effectiveOwnerName,
          })
        );
        return;
      }

      case 'autostatus': {
        const cmdLabel = parsed.commandName || 'autoseen';
        const getPrivacyReadReceipts = async (): Promise<string | null> => {
          try {
            if (typeof (sock as any).fetchPrivacySettings !== 'function') return null;
            const privacy = await withTimeout(
              Promise.resolve((sock as any).fetchPrivacySettings()),
              2000,
              'privacy_timeout'
            ).catch(() => null);
            return privacy?.readreceipts ? String(privacy.readreceipts) : null;
          } catch {
            return null;
          }
        };
        const getReadReceiptsWarning = async (): Promise<string> => {
          const rr = await getPrivacyReadReceipts();
          if (rr && rr !== 'all') {
            return (
              `\n\n⚠️ *WhatsApp Read Receipts Privacy (${rr}):* Agar status poster ko seen show na ho to *${p}autoseen receipts on* run karein.`
            );
          }
          return '';
        };
        const sendUnifiedMenu = async () => {
          const rrPrivacy = await getPrivacyReadReceipts();
          await reply(
            formatAutoStatusMenuMessage({
              prefs: sessionPrefs,
              prefix: p,
              botName: effectiveBotName,
              readReceiptsPrivacy: rrPrivacy,
            })
          );
        };

        if (!args.length) {
          await sendUnifiedMenu();
          return;
        }
        if (sub === 'on') {
          savePrefs({ autoStatusView: true, autoStatusReact: true });
          const rrWarn = await getReadReceiptsWarning();
          await reply(
            `✅ *Auto Status Enabled!*\n👁️ Auto Seen: *ON*\n💖 Auto Like: *ON* (${sessionPrefs.autoStatusEmoji})${rrWarn}`
          );
          return;
        }
        if (sub === 'off') {
          savePrefs({
            autoStatusView: false,
            autoStatusReact: false,
            autoStatusReply: false,
            autoStatusSave: false,
          });
          await reply('❌ *Auto Status Disabled!* (Auto Seen, Like, Reply & Save are now OFF)');
          return;
        }
        if (sub === 'save') {
          const argVal = String(args[1] || '').trim().toLowerCase();
          let parsedVal = parseToggleBooleanArg(argVal);
          if (parsedVal === null && argVal === 'toggle') {
            parsedVal = !sessionPrefs.autoStatusSave;
          }
          if (parsedVal === null) {
            await sendUnifiedMenu();
            return;
          }
          savePrefs({ autoStatusSave: parsedVal });
          await reply(
            `💾 *Auto Status Save* turned *${parsedVal ? 'ON ✅' : 'OFF ❌'}*\n` +
              (parsedVal
                ? 'Ab contacts ke saare naye statuses (photo, video, audio, text) automatically aapke DM mein save honge.'
                : 'Auto status save ab band kar diya gaya hai. Manual *.ss* / *.save* abhi bhi work karega.')
          );
          return;
        }
        if (sub === 'view' || sub === 'seen') {
          const argVal = String(args[1] || '').trim().toLowerCase();
          let parsedVal = parseToggleBooleanArg(argVal);
          if (parsedVal === null && argVal === 'toggle') {
            parsedVal = !sessionPrefs.autoStatusView;
          }
          if (parsedVal === null) {
            await sendUnifiedMenu();
            return;
          }
          savePrefs({ autoStatusView: parsedVal });
          const rrWarn = parsedVal ? await getReadReceiptsWarning() : '';
          const likeHint =
            parsedVal && !sessionPrefs.autoStatusReact
              ? `\n💡 Auto Like bhi ON karne ke liye *${p}autolike on* (ya *${p}autostatus on*) run karein.`
              : '';
          await reply(
            `👁️ *Auto Status Seen* turned *${parsedVal ? 'ON ✅' : 'OFF ❌'}*\n${
              parsedVal
                ? 'Contacts ke naye WhatsApp statuses ab automatically seen ho jayenge.'
                : 'Auto status seen ab band kar diya gaya hai.'
            }${likeHint}${rrWarn}`
          );
          return;
        }
        if (sub === 'react' || sub === 'like') {
          const argVal = String(args[1] || '').trim().toLowerCase();
          let parsedVal = parseToggleBooleanArg(argVal);
          if (parsedVal === null && argVal === 'toggle') {
            parsedVal = !sessionPrefs.autoStatusReact;
          }
          if (parsedVal === null) {
            await sendUnifiedMenu();
            return;
          }
          savePrefs({ autoStatusReact: parsedVal });
          await reply(`💖 *Auto Status Like* turned *${parsedVal ? 'ON' : 'OFF'}* ${parsedVal ? `✅ (${sessionPrefs.autoStatusEmoji})` : '❌'}`);
          return;
        }
        if (sub === 'emoji' || sub === 'reaction') {
          const emoji = (args[1] || '').trim();
          if (!emoji) {
            await reply(`Current emoji: ${sessionPrefs.autoStatusEmoji}\nUsage: *${p}autostatus emoji ❤️*`);
            return;
          }
          const updated = savePrefs({ autoStatusEmoji: emoji });
          await reply(`💖 *Auto Status Emoji* updated to ${updated.autoStatusEmoji}`);
          return;
        }
        if (sub === 'reply') {
          const restRaw = extractAutoStatusReplyArg(parsed.rawArgs);
          const arg1 = String(args[1] || '').trim().toLowerCase();
          if (!restRaw) {
            await sendUnifiedMenu();
            return;
          }
          let parsedVal = args.length === 2 ? parseToggleBooleanArg(arg1) : null;
          if (parsedVal === null && args.length === 2 && arg1 === 'toggle') {
            parsedVal = !sessionPrefs.autoStatusReply;
          }
          if (parsedVal !== null) {
            const updated = savePrefs({ autoStatusReply: parsedVal });
            await reply(
              `💬 *Auto Status Reply* turned *${parsedVal ? 'ON ✅' : 'OFF ❌'}*\n` +
                (parsedVal
                  ? `📝 *Message:* "${updated.autoStatusReplyText}"\n💡 Change message anytime: *${p}autostatus reply <your message>*`
                  : 'Contacts ke statuses par auto reply ab band kar diya gaya hai.')
            );
            return;
          }
          const updated = savePrefs({
            autoStatusReply: true,
            autoStatusReplyText: restRaw.slice(0, 280),
          });
          await reply(
            `💬 *Auto Status Reply Enabled ✅*\n📝 *Reply Message:* "${updated.autoStatusReplyText}"\nAb contacts ke naye statuses par ye reply automatically jayega.`
          );
          return;
        }
        if (sub === 'replymsg') {
          const restRaw = extractAutoStatusReplyArg(parsed.rawArgs);
          if (!restRaw) {
            await reply(
              `💬 *Current Auto Status Reply:* "${sessionPrefs.autoStatusReplyText}"\n` +
                `• Status: ${sessionPrefs.autoStatusReply ? '✅ ON' : '❌ OFF'}\n` +
                `• Usage: *${p}autostatus replymsg <message>*`
            );
            return;
          }
          const updated = savePrefs({
            autoStatusReply: true,
            autoStatusReplyText: restRaw.slice(0, 280),
          });
          await reply(
            `💬 *Auto Status Reply Updated & Enabled ✅*\n📝 *Reply Message:* "${updated.autoStatusReplyText}"`
          );
          return;
        }
        if (sub === 'readreceipts' || sub === 'receipts') {
          const parsedVal = parseToggleBooleanArg(args[1]);
          if (parsedVal === null) {
            await reply(`Usage: *${p}${cmdLabel} receipts on* or *${p}${cmdLabel} receipts off*`);
            return;
          }
          if (typeof (sock as any).updateReadReceiptsPrivacy !== 'function') {
            await reply('⚠️ Read receipts privacy update is not supported on this socket.');
            return;
          }
          try {
            await (sock as any).updateReadReceiptsPrivacy(parsedVal ? 'all' : 'none');
            await reply(
              parsedVal
                ? '✅ *WhatsApp Read Receipts Enabled!* Ab status posters ko aapka view zaroor show hoga.'
                : '❌ *WhatsApp Read Receipts Disabled.*'
            );
          } catch (rrErr: any) {
            await reply(`⚠️ Read receipts privacy update failed: ${rrErr?.message || rrErr}`);
          }
          return;
        }
        await reply(
          `❌ Unknown option. Use *${p}autoseen on/off*, *${p}autolike on/off*, *${p}status save on/off*, *${p}autostatus reply on/off*, *${p}autostatus reply <text>*, *${p}autoseen receipts on*, or *${p}autostatus emoji ❤️*`
        );
        return;
      }

      case 'antidelete': {
        if (!sub) {
          await reply(
            `🗑️ *Anti-Delete Protection (${effectiveBotName})*\n\n` +
              `• *Status:* ${sessionPrefs.antiDelete ? '✅ ON' : '❌ OFF'}\n` +
              `• *Recovery Target:* ${sessionPrefs.antiDeleteTarget === 'dm' ? '📩 Your Private DM' : '💬 Same Chat/Group'}\n\n` +
              `📌 *Commands:*\n` +
              `• *${p}antidelete on* — Recover deleted text, photos, videos & voice notes\n` +
              `• *${p}antidelete off* — Disable anti-delete\n` +
              `• *${p}antidelete dm* — Send recovered items privately to your DM\n` +
              `• *${p}antidelete chat* — Send recovered items directly in the same chat`
          );
          return;
        }
        if (sub === 'on') {
          savePrefs({ antiDelete: true });
          await reply(
            `✅ *Anti-Delete Enabled!*\nDeleted messages, photos, videos & voice notes will be recovered to *${
              sessionPrefs.antiDeleteTarget === 'dm' ? 'your Private DM' : 'the same chat'
            }*.`
          );
          return;
        }
        if (sub === 'off') {
          savePrefs({ antiDelete: false });
          await reply('❌ *Anti-Delete Disabled.*');
          return;
        }
        if (['dm', 'pm', 'self', 'inbox'].includes(sub)) {
          savePrefs({ antiDelete: true, antiDeleteTarget: 'dm' });
          await reply('✅ *Anti-Delete ON* — Deleted messages & media will be sent privately to *your DM*.');
          return;
        }
        if (['chat', 'here', 'same', 'group'].includes(sub)) {
          savePrefs({ antiDelete: true, antiDeleteTarget: 'chat' });
          await reply('✅ *Anti-Delete ON* — Deleted messages & media will be recovered *in the same chat*.');
          return;
        }
        await reply(`Usage: *${p}antidelete on*, *${p}antidelete off*, *${p}antidelete dm*, or *${p}antidelete chat*`);
        return;
      }

      case 'anticall': {
        if (!sub) {
          await reply(
            `📵 *Anti-Call Protection (${effectiveBotName})*\n\n` +
              `• *Status:* ${sessionPrefs.antiCall ? '✅ ON' : '❌ OFF'}\n` +
              `• *Action:* ${sessionPrefs.antiCallAction === 'block' ? '🚫 Reject + Warn + Block' : '⚠️ Reject + Warn'}\n\n` +
              `📌 *Commands:*\n` +
              `• *${p}anticall on* — Auto-reject incoming calls + send warning\n` +
              `• *${p}anticall off* — Allow calls normally\n` +
              `• *${p}anticall warn* — Reject + warning message only\n` +
              `• *${p}anticall block* — Reject + warning + auto-block caller`
          );
          return;
        }
        if (sub === 'on') {
          savePrefs({ antiCall: true });
          await reply(
            `✅ *Anti-Call Enabled!*\nIncoming voice & video calls will be automatically rejected (${
              sessionPrefs.antiCallAction === 'block' ? 'and caller blocked' : 'with warning message'
            }).`
          );
          return;
        }
        if (sub === 'off') {
          savePrefs({ antiCall: false });
          await reply('❌ *Anti-Call Disabled.* Incoming calls are allowed normally.');
          return;
        }
        if (sub === 'block') {
          savePrefs({ antiCall: true, antiCallAction: 'block' });
          await reply('🚫 *Anti-Call Enabled (REJECT + BLOCK)* — Incoming callers will be rejected, warned, and blocked.');
          return;
        }
        if (sub === 'warn' || sub === 'reject') {
          savePrefs({ antiCall: true, antiCallAction: 'reject' });
          await reply('⚠️ *Anti-Call Enabled (REJECT + WARN)* — Incoming calls will be rejected with a warning message.');
          return;
        }
        await reply(`Usage: *${p}anticall on*, *${p}anticall off*, *${p}anticall warn*, or *${p}anticall block*`);
        return;
      }

      case 'antibug': {
        const abRes = applyAntiBugCommandAction(sessionPrefs, parsed.rawArgs || '');
        if (abRes.action === 'status') {
          await reply(
            formatAntiBugMenuMessage({
              prefs: sessionPrefs,
              prefix: p,
              botName: effectiveBotName,
            })
          );
          return;
        }
        if (abRes.action === 'test') {
          const payloadText = buildAntiBugTestPayload('Self Crash-Shield Test', activeSessionPhone);
          const sentBug = await sock.sendMessage(remoteJid, { text: payloadText }, { quoted: msg });
          this.recordBotSentId(sentBug?.key?.id);
          if (sessionPrefs.antiBug && shouldInspectForAntiBug(sessionPrefs, remoteJid)) {
            await new Promise((r) => setTimeout(r, 650));
            const syntheticBugMsg = sentBug?.key?.id
              ? {
                  key: {
                    remoteJid,
                    fromMe: true,
                    id: sentBug.key.id,
                    ...(remoteJid.endsWith('@g.us') ? { participant: sock.user?.id } : {}),
                  },
                  message: { conversation: payloadText },
                }
              : msg;
            await this.handleIncomingBugShield({
              sock,
              msg: syntheticBugMsg,
              remoteJid,
              senderJid: activeSessionPhone ? `${activeSessionPhone}@s.whatsapp.net` : remoteJid,
              senderName,
              rawText: payloadText,
              activeSessionPhone,
              isSessionOwner: true,
              sessionPrefs,
              effectiveBotName,
            });
          } else {
            await reply(
              `⚠️ *Anti-Bug is currently OFF* (ya is chat scope ke liye active nahi hai), is liye upar wala test bug message delete nahi kiya gaya.\n\n` +
                `💡 Ab *${p}antibug on* likhein aur phir *${p}bug* (ya *${p}bug ${activeSessionPhone || '923001234567'}*) lagayein — bot foran crash-bug probe ko pakar kar phone se purge aur alert karega!`
            );
          }
          return;
        }
        if (abRes.action === 'update' && abRes.patch) {
          const updated = savePrefs(abRes.patch);
          if (!updated.antiBug) {
            await reply('❌ *Anti-Crash & Anti-Bug Shield Disabled.*');
            return;
          }
          const scopeLabel =
            updated.antiBugScope === 'dm'
              ? 'DM Only'
              : updated.antiBugScope === 'group'
                ? 'Groups Only'
                : 'DM + Groups';
          await reply(
            `✅ *Anti-Crash & Anti-Bug Shield Enabled!*\n` +
              `• *Status:* ON 🛡️\n` +
              `• *Action:* ${updated.antiBugAction.toUpperCase()} (Auto-Purges Phone & Blocks Targeted DM Crash Attacks)\n` +
              `• *Scope:* ${scopeLabel}\n` +
              `• *Protects Against:* Targeted \`.bug <number>\` Bots • NativeFlow/Carousel JSON Bombs • Mention Bombs • vCard/Location/2GB Media Crash • Virtex/Zalgo Floods\n\n` +
              `🧪 *Live Test Karein:* Ab isi chat mein *${p}bug* ya *${p}bug ${activeSessionPhone || '923001234567'}* likhein — bot safe crash-probe bhej kar usay live intercept aur phone se purge kar ke dikhayega!`
          );
          return;
        }
        await reply(
          `Usage: *${p}antibug on*, *${p}antibug off*, *${p}antibug block*, *${p}antibug warn*, *${p}antibug delete*, *${p}antibug kick*, *${p}antibug dm/group/all*, or *${p}bug [number]*`
        );
        return;
      }

      case 'testbug': {
        const bugArgs = parseBugTestCommandArgs(parsed.rawArgs);
        const payloadText = buildAntiBugTestPayload(
          bugArgs.label,
          bugArgs.targetNumber || activeSessionPhone
        );
        const sentBug = await sock.sendMessage(remoteJid, { text: payloadText }, { quoted: msg });
        this.recordBotSentId(sentBug?.key?.id);

        if (sessionPrefs.antiBug && shouldInspectForAntiBug(sessionPrefs, remoteJid)) {
          await new Promise((r) => setTimeout(r, 650));
          const syntheticBugMsg = sentBug?.key?.id
            ? {
                key: {
                  remoteJid,
                  fromMe: true,
                  id: sentBug.key.id,
                  ...(remoteJid.endsWith('@g.us') ? { participant: sock.user?.id } : {}),
                },
                message: { conversation: payloadText },
              }
            : msg;
          await this.handleIncomingBugShield({
            sock,
            msg: syntheticBugMsg,
            remoteJid,
            senderJid: activeSessionPhone ? `${activeSessionPhone}@s.whatsapp.net` : remoteJid,
            senderName,
            rawText: payloadText,
            activeSessionPhone,
            isSessionOwner: true,
            sessionPrefs,
            effectiveBotName,
          });
        } else {
          await reply(
            `🧪 *Safe Crash-Bug Probe Sent!* Lekin abhi *Anti-Bug OFF* hai is liye message block/purge nahi hua.\n\n` +
              `👉 Pehle *${p}antibug on* lagayein aur phir dobara *${p}bug${bugArgs.targetNumber ? ` ${bugArgs.targetNumber}` : ''}* send karein!`
          );
        }
        return;
      }

      case 'alwaysonline': {
        if (sub !== 'on' && sub !== 'off') {
          await reply(
            `🟢 *Always Online*\nStatus: *${sessionPrefs.alwaysOnline ? 'ON ✅' : 'OFF ❌'}*\n\nUsage: *${p}alwaysonline on* or *${p}alwaysonline off*`
          );
          return;
        }
        const enabled = sub === 'on';
        savePrefs({ alwaysOnline: enabled });
        this.syncAlwaysOnlinePresence(sock, sessionKey, enabled);
        await reply(`🟢 *Always Online* turned *${enabled ? 'ON ✅' : 'OFF ❌'}*`);
        return;
      }

      case 'autotyping': {
        const parsedVal = parseToggleBooleanArg(sub);
        if (parsedVal === null) {
          await reply(
            `✍️ *Auto Typing*\n` +
              `• *Auto Typing:* *${sessionPrefs.autoTyping ? 'ON ✅' : 'OFF ❌'}*\n` +
              `• *Auto Recording:* *${sessionPrefs.autoRecord ? 'ON ✅' : 'OFF ❌'}*\n\n` +
              `Usage: *${p}autotyping on* or *${p}autotyping off*\n` +
              `_Tip: Dono ON rakhne par pehle typing phir recording show hota hai._`
          );
          return;
        }
        const updated = savePrefs({ autoTyping: parsedVal });
        if (!updated.autoTyping && !updated.autoRecord) {
          this.clearSessionPresencePulses(sessionKey);
        }
        await reply(
          `✍️ *Auto Typing* turned *${parsedVal ? 'ON ✅' : 'OFF ❌'}*` +
            (parsedVal && updated.autoRecord
              ? `\n🎙️ *Combo Active:* Pehle *typing...* show hoga phir *recording...*!`
              : '')
        );
        return;
      }

      case 'autorecord': {
        const parsedVal = parseToggleBooleanArg(sub);
        if (parsedVal === null) {
          await reply(
            `🎙️ *Auto Recording*\n` +
              `• *Auto Recording:* *${sessionPrefs.autoRecord ? 'ON ✅' : 'OFF ❌'}*\n` +
              `• *Auto Typing:* *${sessionPrefs.autoTyping ? 'ON ✅' : 'OFF ❌'}*\n\n` +
              `Usage: *${p}autorecord on* or *${p}autorecord off*\n` +
              `_Tip: Dono ON rakhne par pehle typing phir recording show hota hai._`
          );
          return;
        }
        const updated = savePrefs({ autoRecord: parsedVal });
        if (!updated.autoTyping && !updated.autoRecord) {
          this.clearSessionPresencePulses(sessionKey);
        }
        await reply(
          `🎙️ *Auto Recording* turned *${parsedVal ? 'ON ✅' : 'OFF ❌'}*` +
            (parsedVal && updated.autoTyping
              ? `\n✍️ *Combo Active:* Pehle *typing...* show hoga phir *recording...*!`
              : '')
        );
        return;
      }

      case 'autotiktok': {
        const scopeLabel =
          sessionPrefs.autoTiktokScope === 'dm'
            ? 'DM Only'
            : sessionPrefs.autoTiktokScope === 'group'
            ? 'Groups Only'
            : 'DM + Groups';

        if (!sub) {
          await reply(
            `╭━━━〔 🎵 *AUTO TIKTOK HD (${effectiveBotName.toUpperCase()})* 〕━━━┈⊷\n` +
              `┃ 📡 *Status:* ${sessionPrefs.autoTiktok ? '✅ ON' : '❌ OFF'}\n` +
              `┃ 🎯 *Chats:* ${scopeLabel}\n` +
              `┃ 🎬 *Quality:* HD 1080p (No Watermark)\n` +
              `┃ 🔒 *Private Mode:* Works even in Private Mode!\n` +
              `╰━━━━━━━━━━━━━━━━━━┈⊷\n\n` +
              `📌 *Commands:*\n` +
              `• *${p}autotiktok on* (or *${p}att on*) — Enable HD auto-download\n` +
              `• *${p}autotiktok off* (or *${p}att off*) — Disable auto-download\n` +
              `• *${p}autotiktok dm* — Auto-download in DMs only\n` +
              `• *${p}autotiktok group* — Auto-download in Groups only\n` +
              `• *${p}autotiktok all* — Auto-download in both DMs & Groups`
          );
          return;
        }

        const transition = applyAutoTikTokCommandAction(sessionPrefs, sub, args[1]);
        if (transition.handled && transition.patch) {
          const updated = savePrefs(transition.patch);
          if (!updated.autoTiktok) {
            this.addLog(`🎵 Auto-TikTok HD disabled for +${sessionKey}`, 'info');
            await reply(
              `❌ *Auto TikTok HD Disabled!*\n` +
                `TikTok links will no longer auto-download.\n` +
                `💡 Turn back on anytime: *${p}autotiktok on*`
            );
            return;
          }
          const activeLabel =
            updated.autoTiktokScope === 'dm'
              ? 'DM Only'
              : updated.autoTiktokScope === 'group'
              ? 'Groups Only'
              : 'DM + Groups';
          this.addLog(`🎵 Auto-TikTok HD enabled (${activeLabel}) for +${sessionKey}`, 'success');
          await reply(
            `✅ *Auto TikTok HD Enabled (${activeLabel})!*\n` +
              `🎬 Any TikTok link sent in *${activeLabel}* will auto-download in *HD without watermark* (even if your bot is in Private Mode).\n` +
              `💡 Turn off anytime: *${p}autotiktok off*`
          );
          return;
        }

        await reply(
          `Usage: *${p}autotiktok on*, *${p}autotiktok off*, *${p}autotiktok dm*, *${p}autotiktok group*, or *${p}autotiktok all*`
        );
        return;
      }

      case 'autodl': {
        const scopeLabel =
          sessionPrefs.autoDlScope === 'dm'
            ? 'DM Only'
            : sessionPrefs.autoDlScope === 'group'
            ? 'Groups Only'
            : 'DM + Groups';

        if (!sub) {
          await reply(
            `╭━━━〔 🎬 *AUTO SOCIAL HD (${effectiveBotName.toUpperCase()})* 〕━━━┈⊷\n` +
              `┃ 📡 *Status:* ${sessionPrefs.autoDl ? '✅ ON' : '❌ OFF'}\n` +
              `┃ 🎯 *Chats:* ${scopeLabel}\n` +
              `┃ 🌐 *Platforms:* TikTok • Instagram • Facebook • YouTube\n` +
              `┃ 🔒 *Private Mode:* Works even in Private Mode!\n` +
              `╰━━━━━━━━━━━━━━━━━━┈⊷\n\n` +
              `📌 *Commands:*\n` +
              `• *${p}autodl on* — Enable HD auto-downloader\n` +
              `• *${p}autodl off* — Disable auto-downloader\n` +
              `• *${p}autodl dm* — Auto-download in DMs only\n` +
              `• *${p}autodl group* — Auto-download in Groups only\n` +
              `• *${p}autodl all* — Auto-download in both DMs & Groups\n` +
              `• *${p}autodl <link>* — Directly download any TikTok/IG/FB/YT link`
          );
          return;
        }

        const transition = applyAutoSocialDlCommandAction(sessionPrefs, sub, args[1]);
        if (transition.handled && transition.patch) {
          const updated = savePrefs(transition.patch);
          if (!updated.autoDl) {
            this.addLog(`🎬 Auto-DL (TikTok/IG/FB/YT) disabled for +${sessionKey}`, 'info');
            await reply(
              `❌ *Auto Social Downloader Disabled!*\n` +
                `Instagram, Facebook & YouTube links will no longer auto-download.\n` +
                `💡 Turn back on anytime: *${p}autodl on*`
            );
            return;
          }
          const activeLabel =
            updated.autoDlScope === 'dm'
              ? 'DM Only'
              : updated.autoDlScope === 'group'
              ? 'Groups Only'
              : 'DM + Groups';
          this.addLog(`🎬 Auto-DL (TikTok/IG/FB/YT) enabled (${activeLabel}) for +${sessionKey}`, 'success');
          await reply(
            `✅ *Auto Social Downloader Enabled (${activeLabel})!*\n` +
              `🎬 Any TikTok, Instagram Reel, Facebook Video, or YouTube Short sent in *${activeLabel}* will auto-download in *HD*.\n` +
              `💡 Turn off anytime: *${p}autodl off*`
          );
          return;
        }

        await reply(
          `Usage: *${p}autodl on*, *${p}autodl off*, *${p}autodl dm*, *${p}autodl group*, *${p}autodl all*, or *${p}autodl <link>*`
        );
        return;
      }

      case 'autovv': {
        const result = applyAutoVvCommandAction(sessionPrefs, parsed.rawArgs || '');
        if (result.action === 'status') {
          await reply(
            formatAutoVvMenuMessage({
              prefs: sessionPrefs,
              prefix: p,
              botName: effectiveBotName,
            })
          );
          return;
        }
        if (result.action === 'update' && result.patch) {
          savePrefs(result.patch);
          await reply(result.summary || '✅ *Auto View-Once updated!*');
          return;
        }
        await reply(
          `📌 *Usage:*\n` +
            `• *${p}autovv on dm* (or *${p}autovv private*) — Auto save view-once to Private DM\n` +
            `• *${p}autovv on chat* — Auto reveal view-once in same chat\n` +
            `• *${p}autovv off* — Disable auto view-once\n` +
            `• *${p}autovv emoji 👀 🔥 ❤️* — Set secret emoji triggers\n` +
            `• *${p}autovv react on/off* — Toggle secret emoji view-once saver`
        );
        return;
      }

      case 'autoread': {
        const parsedVal = parseToggleBooleanArg(sub);
        if (parsedVal === null) {
          await reply(
            `☑️ *Auto-Seen All Messages (${effectiveBotName})*\n` +
              `• *Status:* *${sessionPrefs.autoRead ? '✅ ON' : '❌ OFF'}*\n\n` +
              `📌 *Commands:*\n` +
              `• *${p}msgseen on* (or *${p}autoread on*) — Saare DM & Group messages auto-seen (Blue Tick)\n` +
              `• *${p}msgseen off* (or *${p}autoread off*) — Auto-seen band karein`
          );
          return;
        }
        savePrefs({ autoRead: parsedVal });
        await reply(
          `☑️ *Auto-Seen All Messages* turned *${parsedVal ? 'ON ✅' : 'OFF ❌'}*\n${
            parsedVal
              ? 'Ab DM aur Groups ke saare aane wale messages automatically seen (Blue Tick) ho jayenge.'
              : 'Messages auto-seen band kar diya gaya hai.'
          }`
        );
        return;
      }

      case 'autoreact': {
        const scopeLabel = (s: 'all' | 'dm' | 'group') =>
          s === 'dm' ? 'DM Only' : s === 'group' ? 'Groups Only' : 'DM + Groups';
        const targetLabel = (t: 'all' | 'bot') =>
          t === 'bot' ? 'Bot Commands Only' : 'All Incoming Messages';
        const reactAction = applyAutoReactCommandAction(sessionPrefs, parsed.rawArgs || '');

        if (reactAction.action === 'status') {
          await reply(
            `╭━━━〔 😍 *AUTO-REACT EMOJI (${effectiveBotName.toUpperCase()})* 〕━━━┈⊷\n` +
              `┃ 📡 *Status:* ${sessionPrefs.autoReact ? '✅ ON' : '❌ OFF'}\n` +
              `┃ 🎨 *Mode:* ${sessionPrefs.autoReactMode === 'fixed' ? `Fixed (${sessionPrefs.autoReactEmoji})` : `Random (${AUTO_REACT_RANDOM_EMOJIS.length} Emojis ❤️🔥😍👑💎)`}\n` +
              `┃ 🎯 *Scope:* ${scopeLabel(sessionPrefs.autoReactScope)} • ${targetLabel(sessionPrefs.autoReactTarget)}\n` +
              `╰━━━━━━━━━━━━━━━━━━┈⊷\n\n` +
              `📌 *Commands:*\n` +
              `• *${p}autoreact on* — Enable auto-reaction on incoming messages\n` +
              `• *${p}autoreact off* — Disable auto-reaction\n` +
              `• *${p}autoreact random* — React with ${AUTO_REACT_RANDOM_EMOJIS.length} random VIP emojis\n` +
              `• *${p}autoreact ❤️* (or *${p}autoreact emoji 🔥*) — Set a fixed reaction emoji\n` +
              `• *${p}autoreact dm* / *${p}autoreact group* / *${p}autoreact all*\n` +
              `• *${p}autoreact set bot* / *${p}autoreact set all*`
          );
          return;
        }

        if (reactAction.action === 'update' && reactAction.patch) {
          const updated = savePrefs(reactAction.patch);
          if (!updated.autoReact) {
            await reply('❌ *Auto-React Disabled.*');
            return;
          }
          await reply(
            `✅ *Auto-React Enabled!*\n` +
              `• *Mode:* ${updated.autoReactMode === 'fixed' ? `Fixed (${updated.autoReactEmoji})` : `Random VIP (${AUTO_REACT_RANDOM_EMOJIS.length} Emojis)`}\n` +
              `• *Scope:* ${scopeLabel(updated.autoReactScope)} • ${targetLabel(updated.autoReactTarget)}`
          );
          return;
        }

        await reply(
          `Usage: *${p}autoreact on*, *${p}autoreact off*, *${p}autoreact random*, *${p}autoreact ❤️*, *${p}autoreact dm/group/all*, or *${p}autoreact set bot*`
        );
        return;
      }

      case 'autoreply': {
        const arRes = applyAutoReplyCommandAction(sessionPrefs, parsed.rawArgs || '');
        if (arRes.action === 'status') {
          await reply(
            formatAutoReplyMenuMessage({
              prefs: sessionPrefs,
              prefix: p,
              botName: effectiveBotName,
            })
          );
          return;
        }
        if (arRes.action === 'list') {
          const rules = sessionPrefs.autoReplyRules || [];
          if (rules.length === 0) {
            await reply(
              `📭 *No Auto-Reply Rules Saved Yet.*\n\nAdd one now:\n• *${p}autoreply add hi | Assalam o Alaikum!*`
            );
            return;
          }
          const lines = rules.map(
            (r, idx) => `${idx + 1}. *${r.trigger}* → ${r.response}`
          );
          await reply(
            `📋 *Saved Auto-Replies (${rules.length})*\n` +
              `• *Status:* ${sessionPrefs.autoReply ? '✅ ON' : '❌ OFF'} • *Scope:* ${sessionPrefs.autoReplyScope.toUpperCase()} • *Match:* ${sessionPrefs.autoReplyMatchMode}\n\n` +
              lines.join('\n') +
              `\n\n🗑️ Delete rule: *${p}autoreply del <keyword|num>*`
          );
          return;
        }
        if (arRes.action === 'invalid') {
          await reply(
            `❌ ${arRes.message || 'Invalid auto-reply syntax.'}\n` +
              `Example: *${p}autoreply add hi | Assalam o Alaikum!*`
          );
          return;
        }
        if (arRes.action === 'update' && arRes.patch) {
          const updated = savePrefs(arRes.patch);
          this.autoReplyCooldowns.clear();
          if (arRes.cleared) {
            await reply('🗑️ *All Auto-Reply Rules Cleared!*');
            return;
          }
          if (arRes.removedTriggers && arRes.removedTriggers.length > 1) {
            await reply(
              `🗑️ *Removed ${arRes.removedTriggers.length} Auto-Reply Rules:* ${arRes.removedTriggers.map((t) => `"${t}"`).join(', ')}\n📚 Remaining rules: *${updated.autoReplyRules.length}*`
            );
            return;
          }
          if (arRes.removedTrigger) {
            await reply(
              `🗑️ *Auto-Reply Rule Removed:* "${arRes.removedTrigger}"\n📚 Remaining rules: *${updated.autoReplyRules.length}*`
            );
            return;
          }
          if (arRes.addedRules && arRes.addedRules.length > 1) {
            const addedN = arRes.addedCount || 0;
            const updatedN = arRes.updatedCount || 0;
            const summaryParts: string[] = [];
            if (addedN > 0) summaryParts.push(`${addedN} Added`);
            if (updatedN > 0) summaryParts.push(`${updatedN} Updated`);
            const previewList = arRes.addedRules
              .slice(0, 8)
              .map((r, i) => `${i + 1}. *${r.trigger}* → ${r.response.slice(0, 40)}${r.response.length > 40 ? '…' : ''}`)
              .join('\n');
            const moreNote =
              arRes.addedRules.length > 8
                ? `\n_...and ${arRes.addedRules.length - 8} more_`
                : '';
            const limitNote =
              arRes.skippedLimitCount && arRes.skippedLimitCount > 0
                ? `\n⚠️ _${arRes.skippedLimitCount} skipped (max rule limit reached)_`
                : '';
            await reply(
              `✅ *Bulk Auto-Reply Saved & Enabled!* (${summaryParts.join(', ')})\n` +
                `• *Scope:* ${updated.autoReplyScope.toUpperCase()} (${updated.autoReplyMatchMode})\n` +
                `📚 *Total Rules:* ${updated.autoReplyRules.length}\n\n` +
                `${previewList}${moreNote}${limitNote}`
            );
            return;
          }
          if (arRes.addedRule) {
            await reply(
              `✅ *Auto-Reply Rule ${arRes.updatedExisting ? 'Updated' : 'Added'} & Enabled!*\n` +
                `• *Trigger:* ${arRes.addedRule.trigger}\n` +
                `• *Reply:* ${arRes.addedRule.response}\n` +
                `• *Scope:* ${updated.autoReplyScope.toUpperCase()} (${updated.autoReplyMatchMode})\n` +
                `📚 Total rules: *${updated.autoReplyRules.length}*`
            );
            return;
          }
          if (arRes.patch.autoReply === false) {
            await reply('❌ *Auto-Reply Disabled.* Saved rules are preserved.');
            return;
          }
          await reply(
            `✅ *Auto-Reply Updated & Enabled!*\n` +
              `• *Status:* ON\n` +
              `• *Scope:* ${updated.autoReplyScope.toUpperCase()}\n` +
              `• *Match:* ${updated.autoReplyMatchMode}\n` +
              `• *Rules:* ${updated.autoReplyRules.length}` +
              (updated.autoReplyRules.length === 0
                ? `\n\n💡 Rule add karein: *${p}autoreply add hi | Salam!*`
                : '')
          );
          return;
        }
        return;
      }

      case 'antiedit': {
        const targetLabel =
          sessionPrefs.antiEditTarget === 'dm'
            ? '📩 Your Private DM'
            : sessionPrefs.antiEditTarget === 'both'
              ? '💬 Same Chat + 📩 Private DM'
              : '💬 Same Chat/Group';
        if (!sub) {
          await reply(
            `╭━━━〔 ✏️ *ANTI-EDIT MESSAGE LOGGER (${effectiveBotName.toUpperCase()})* 〕━━━┈⊷\n` +
              `┃ 📡 *Status:* ${sessionPrefs.antiEdit ? '✅ ON' : '❌ OFF'}\n` +
              `┃ 🎯 *Target:* ${targetLabel}\n` +
              `╰━━━━━━━━━━━━━━━━━━┈⊷\n\n` +
              `📌 *Commands:*\n` +
              `• *${p}antiedit on* — Enable anti-edit (keeps current mode or Private DM by default)\n` +
              `• *${p}antiedit off* — Disable anti-edit logger\n` +
              `• *${p}antiedit chat* — Show original + edited message in the same chat\n` +
              `• *${p}antiedit dm* — Send original + edited message privately to your DM\n` +
              `• *${p}antiedit both* — Send in both the same chat and your DM`
          );
          return;
        }
        if (sub === 'on' || sub === 'enable' || sub === '1') {
          const arg2 = String(parsed.args?.[1] || '').toLowerCase();
          const nextTarget: 'chat' | 'dm' | 'both' =
            ['dm', 'pm', 'private', 'inbox'].includes(arg2)
              ? 'dm'
              : ['both', 'all'].includes(arg2)
                ? 'both'
                : ['chat', 'group', 'same'].includes(arg2)
                  ? 'chat'
                  : sessionPrefs.antiEditTarget || 'dm';
          savePrefs({
            antiEdit: true,
            antiEditTarget: nextTarget,
          });
          await reply(
            `✅ *Anti-Edit Enabled!*\n` +
              `Whenever anyone edits a message, both the *Original* and *Edited* text will be shown in *${
                nextTarget === 'dm'
                  ? 'your Private DM'
                  : nextTarget === 'both'
                    ? 'both the Same Chat and your Private DM'
                    : 'the same chat'
              }*.\n\n` +
              `💡 _Tip: Use *${p}antiedit chat*, *${p}antiedit dm*, or *${p}antiedit both* anytime to switch delivery mode._`
          );
          return;
        }
        if (sub === 'off' || sub === 'disable' || sub === '0') {
          savePrefs({ antiEdit: false });
          await reply('❌ *Anti-Edit Disabled.*');
          return;
        }
        if (['dm', 'pm', 'self', 'inbox', 'private'].includes(sub)) {
          savePrefs({ antiEdit: true, antiEditTarget: 'dm' });
          await reply('✅ *Anti-Edit ON (Private DM)* — Original & Edited messages will be sent to *your DM*.');
          return;
        }
        if (['chat', 'here', 'same', 'group'].includes(sub)) {
          savePrefs({ antiEdit: true, antiEditTarget: 'chat' });
          await reply('✅ *Anti-Edit ON (Same Chat)* — Original & Edited messages will be shown *in the same chat*.');
          return;
        }
        if (['both', 'all', 'everywhere'].includes(sub)) {
          savePrefs({ antiEdit: true, antiEditTarget: 'both' });
          await reply('✅ *Anti-Edit ON (Chat + DM)* — Original & Edited messages will be sent in *both the same chat and your DM*.');
          return;
        }
        await reply(
          `Usage: *${p}antiedit on*, *${p}antiedit off*, *${p}antiedit chat*, *${p}antiedit dm*, or *${p}antiedit both*`
        );
        return;
      }

      case 'afk': {
        const rawAfkArgs = (parsed.rawArgs || '').trim();
        if (sub === 'off' || sub === 'disable' || sub === 'back' || sub === '0') {
          const wasAfk = sessionPrefs.afkEnabled;
          const awayDuration = formatAfkDuration(sessionPrefs.afkSince);
          savePrefs({ afkEnabled: false, afkSince: 0 });
          this.afkReplyCooldowns.clear();
          await reply(
            `👋 *Welcome Back, ${effectiveOwnerName}!*\n` +
              `💤 *AFK Mode:* ❌ OFF` +
              (wasAfk ? `\n⏳ *You were away for:* ${awayDuration}` : '')
          );
          return;
        }

        if (sub === 'status' || sub === 'info') {
          await reply(
            `💤 *AFK / Auto-Busy Status (${effectiveBotName})*\n\n` +
              `• *Status:* ${sessionPrefs.afkEnabled ? '✅ ON' : '❌ OFF'}\n` +
              (sessionPrefs.afkEnabled ? `• *Away For:* ${formatAfkDuration(sessionPrefs.afkSince)}\n` : '') +
              `• *Reason:* ${sessionPrefs.afkReason || DEFAULT_AFK_REASON}\n\n` +
              `📌 *Commands:*\n` +
              `• *${p}afk <reason>* — Turn on AFK with custom reason\n` +
              `• *${p}afk off* — Turn off AFK mode`
          );
          return;
        }

        let customReason = rawAfkArgs;
        if (sub === 'on' || sub === 'enable') {
          customReason = rawAfkArgs.slice(args[0].length).trim();
        }
        const finalReason = customReason || sessionPrefs.afkReason || DEFAULT_AFK_REASON;
        const now = Date.now();
        savePrefs({
          afkEnabled: true,
          afkReason: finalReason,
          afkSince: now,
        });
        this.afkReplyCooldowns.clear();
        await reply(
          `╭━━━〔 💤 *AFK MODE ACTIVATED* 〕━━━┈⊷\n` +
            `┃ 👑 *Owner:* ${effectiveOwnerName}\n` +
            `┃ 📝 *Reason:* ${finalReason}\n` +
            `┃ 🎯 *Auto-Reply:* DMs & Group @Mentions/Replies\n` +
            `╰━━━━━━━━━━━━━━━━━━┈⊷\n` +
            `💡 Type *${p}afk off* anytime when you are back!`
        );
        return;
      }

      case 'gctime': {
        if (!remoteJid.endsWith('@g.us')) {
          await reply(`👥 *Group Command Only!* Use *${p}gctime* inside a group chat.`);
          return;
        }

        let isCallerGroupAdmin = false;
        let isBotGroupAdminFlag = false;
        try {
          const meta = await sock.groupMetadata(remoteJid);
          const participants = Array.isArray(meta?.participants) ? meta.participants : [];
          const botNum = (sock?.user?.id || activeSessionPhone || '').split(':')[0].split('@')[0].replace(/\D/g, '');
          let botLid = String((sock?.user as any)?.lid || (sock as any)?.__discoveredSelfLid || '')
            .split(':')[0]
            .split('@')[0]
            .trim();
          const lidMap = (sock as any)?.signalRepository?.lidMapping;
          if (!botLid && botNum && lidMap && typeof lidMap.getLIDForPN === 'function') {
            try {
              const mapped = await lidMap.getLIDForPN(`${botNum}@s.whatsapp.net`);
              if (mapped) botLid = String(mapped).split(':')[0].split('@')[0].trim();
            } catch {}
          }
          const callerRaw = msg?.key?.participantAlt || msg?.key?.participant || '';
          const callerNum = String(callerRaw).split(':')[0].split('@')[0].replace(/\D/g, '');
          const callerLid = String(msg?.key?.participant || '').split(':')[0].split('@')[0].trim();

          for (const pt of participants) {
            if (pt.admin !== 'admin' && pt.admin !== 'superadmin') continue;
            const pIdNum = String(pt.id || '').split(':')[0].split('@')[0].replace(/\D/g, '');
            const pPhoneNum = String(pt.phoneNumber || '').split(':')[0].split('@')[0].replace(/\D/g, '');
            const pLid = String(pt.lid || pt.id || '').split(':')[0].split('@')[0].trim();

            if (
              (botNum && (pIdNum === botNum || pPhoneNum === botNum)) ||
              (botLid && pLid === botLid)
            ) {
              isBotGroupAdminFlag = true;
            }
            if (
              (callerNum && (pIdNum === callerNum || pPhoneNum === callerNum)) ||
              (callerLid && pLid === callerLid)
            ) {
              isCallerGroupAdmin = true;
            }
          }
          if (msg?.key?.fromMe && isBotGroupAdminFlag) {
            isCallerGroupAdmin = true;
          }
        } catch {}

        if (!isBotGroupAdminFlag) {
          if (isSessionOwner) {
            await reply('🛡️ *Group Admin Only!* Ye group commands sirf Group Admin ke number par chal sakti hain.');
          }
          return;
        }
        if (!isCallerGroupAdmin) {
          await reply('🛡️ *Group Admin Only!* Group me ye command sirf Group Admin hi use ya ON/OFF kar sakta hai.');
          return;
        }

        const schedScopeKey = `${(activeSessionPhone || 'primary').replace(/\D/g, '') || 'primary'}::${remoteJid}`;
        const gcCmd = parseGcTimeCommandArgs(parsed.rawArgs || '');
        const existingSched = botDb.getGroupTimeSchedules()[schedScopeKey];

        if (gcCmd.action === 'status') {
          const dailyClose = existingSched?.closeTime || 'Not Set';
          const dailyOpen = existingSched?.openTime || 'Not Set';
          const timerClose =
            existingSched?.timerCloseAt && existingSched.timerCloseAt > Date.now()
              ? `In ${formatAfkDuration(Date.now(), existingSched.timerCloseAt)}`
              : 'None';
          const timerOpen =
            existingSched?.timerOpenAt && existingSched.timerOpenAt > Date.now()
              ? `In ${formatAfkDuration(Date.now(), existingSched.timerOpenAt)}`
              : 'None';

          await reply(
            `╭━━━〔 ⏰ *VIP GROUP TIME SCHEDULER* 〕━━━┈⊷\n` +
              `┃ 🔒 *Daily Auto-Close:* ${dailyClose}\n` +
              `┃ 🔓 *Daily Auto-Open:* ${dailyOpen}\n` +
              `┃ ⏳ *Close Countdown:* ${timerClose}\n` +
              `┃ ⏳ *Open Countdown:* ${timerOpen}\n` +
              `╰━━━━━━━━━━━━━━━━━━┈⊷\n\n` +
              `📌 *Commands:*\n` +
              `• *${p}gctime close 23:00 open 07:00* — Daily auto-close & open\n` +
              `• *${p}gctime close 30m* — Auto-close group in 30 minutes\n` +
              `• *${p}gctime open 1h* — Auto-open group in 1 hour\n` +
              `• *${p}gctime close now* / *${p}gctime open now*\n` +
              `• *${p}gctime off* — Clear all schedules for this group`
          );
          return;
        }

        if (gcCmd.action === 'off') {
          botDb.removeGroupTimeSchedule(schedScopeKey);
          this.scheduleSettingsVaultSync(500);
          this.scheduleCloudVaultSync(1500, true);
          this.scheduleWorkerVaultPushToPrimary(1500);
          await reply('✅ *Group Time Schedule Cleared!* Auto-open and auto-close timers for this group are now OFF.');
          return;
        }

        if (gcCmd.action === 'close_now') {
          await sock.groupSettingUpdate(remoteJid, 'announcement');
          await reply('🔒 *Group Closed (Admins Only)!* Only admins can send messages now.');
          return;
        }

        if (gcCmd.action === 'open_now') {
          await sock.groupSettingUpdate(remoteJid, 'not_announcement');
          await reply('🔓 *Group Opened (All Members)!* All participants can send messages now.');
          return;
        }

        if (gcCmd.action === 'timer_close' && gcCmd.durationMs) {
          const targetAt = Date.now() + gcCmd.durationMs;
          botDb.updateGroupTimeSchedule(schedScopeKey, {
            sessionPhone: activeSessionPhone,
            timerCloseAt: targetAt,
          });
          this.scheduleSettingsVaultSync(500);
          this.scheduleCloudVaultSync(1500, true);
          this.scheduleWorkerVaultPushToPrimary(1500);
          await reply(
            `⏰ *Auto-Close Timer Scheduled!*\n` +
              `🔒 This group will automatically close in *${gcCmd.durationLabel}*.\n` +
              `💡 Cancel anytime with *${p}gctime off*`
          );
          return;
        }

        if (gcCmd.action === 'timer_open' && gcCmd.durationMs) {
          const targetAt = Date.now() + gcCmd.durationMs;
          botDb.updateGroupTimeSchedule(schedScopeKey, {
            sessionPhone: activeSessionPhone,
            timerOpenAt: targetAt,
          });
          this.scheduleSettingsVaultSync(500);
          this.scheduleCloudVaultSync(1500, true);
          this.scheduleWorkerVaultPushToPrimary(1500);
          await reply(
            `⏰ *Auto-Open Timer Scheduled!*\n` +
              `🔓 This group will automatically open in *${gcCmd.durationLabel}*.\n` +
              `💡 Cancel anytime with *${p}gctime off*`
          );
          return;
        }

        if (gcCmd.action === 'daily_schedule') {
          const updated = botDb.updateGroupTimeSchedule(schedScopeKey, {
            sessionPhone: activeSessionPhone,
            ...(gcCmd.closeTime ? { closeTime: gcCmd.closeTime } : {}),
            ...(gcCmd.openTime ? { openTime: gcCmd.openTime } : {}),
          });
          this.scheduleSettingsVaultSync(500);
          this.scheduleCloudVaultSync(1500, true);
          this.scheduleWorkerVaultPushToPrimary(1500);
          await reply(
            `╭━━━〔 ✅ *GROUP SCHEDULE SAVED* 〕━━━┈⊷\n` +
              `┃ 🔒 *Daily Auto-Close:* ${updated?.closeTime || 'Not Set'}\n` +
              `┃ 🔓 *Daily Auto-Open:* ${updated?.openTime || 'Not Set'}\n` +
              `╰━━━━━━━━━━━━━━━━━━┈⊷\n` +
              `💡 Use *${p}gctime off* anytime to disable.`
          );
          return;
        }

        await reply(`❌ ${gcCmd.error || `Use *${p}gctime* to view usage options.`}`);
        return;
      }

      case 'setprefix': {
        const rawVal = (parsed.rawArgs || '').trim();
        if (!rawVal) {
          await reply(
            `⌨️ *Personal Bot Prefix*\n\n` +
              `• *Your Current Prefix:* \`${p}\` ${sessionPrefs.customPrefix ? '(Custom)' : '(Default)'}\n\n` +
              `📌 *Usage:*\n` +
              `• *${p}setprefix !* — Set your personal prefix to \`!\`\n` +
              `• *${p}setprefix #* — Set your personal prefix to \`#\`\n` +
              `• *${p}setprefix reset* — Reset back to default prefix`
          );
          return;
        }
        if (rawVal.toLowerCase() === 'reset' || rawVal.toLowerCase() === 'default') {
          savePrefs({ customPrefix: '' });
          const defaultP = botDb.getSettings().prefix || '.';
          await reply(
            `✅ *Personal Prefix Reset!*\n\n` +
              `• *Active Prefix:* \`${defaultP}\` (Default)\n` +
              (p !== defaultP ? `• *Old Prefix:* \`${p}\` (Disabled ❌)\n` : '') +
              `• *Example:* *${defaultP}menu*, *${defaultP}mybot*`
          );
          return;
        }
        const check = validateCustomPrefix(rawVal);
        if (!check.valid || !check.value) {
          await reply(`❌ ${check.error}`);
          return;
        }
        savePrefs({ customPrefix: check.value });
        this.addLog(`Personal prefix for +${sessionKey} updated to "${check.value}" by ${senderName}`, 'success');
        await reply(
          `✅ *Personal Prefix Updated!*\n\n` +
            `• *Active Prefix:* \`${check.value}\`\n` +
            (p !== check.value ? `• *Old Prefix:* \`${p}\` (Disabled ❌)\n` : '') +
            `• *Example:* *${check.value}menu*, *${check.value}private*, *${check.value}mybot*\n` +
            `• *Change Again:* *${check.value}setprefix !* or *${check.value}setprefix reset*\n` +
            `_(Only \`${check.value}\` works now for your connected number — other users & admin are unaffected.)_`
        );
        return;
      }

      case 'setbotname': {
        const rawVal = (parsed.rawArgs || '').trim();
        if (!rawVal) {
          await reply(
            `🤖 *Personal Bot Name*\n\n` +
              `• *Your Current Bot Name:* *${effectiveBotName}*\n\n` +
              `📌 *Usage:*\n` +
              `• *${p}setbotname HAMZA MD* — Set your own bot branding\n` +
              `• *${p}setbotname reset* — Reset back to default name`
          );
          return;
        }
        if (rawVal.toLowerCase() === 'reset' || rawVal.toLowerCase() === 'default') {
          savePrefs({ customBotName: '' });
          const defName = tenantBrand?.botName || botDb.getSettings().bot_name || 'MR ALI MD';
          await reply(`✅ Your bot name has been reset to default: *${defName}*`);
          return;
        }
        const check = validateCustomBotName(rawVal);
        if (!check.valid || !check.value) {
          await reply(`❌ ${check.error}`);
          return;
        }
        savePrefs({ customBotName: check.value });
        this.addLog(`Personal bot name for +${sessionKey} updated to "${check.value}" by ${senderName}`, 'success');
        await reply(
          `✅ *Personal Bot Name Updated!*\n\n` +
            `• *New Bot Name:* *${check.value}*\n` +
            `_(Your menus, cards, and settings now display *${check.value}* without affecting other users.)_`
        );
        return;
      }

      case 'setownername': {
        const rawVal = (parsed.rawArgs || '').trim();
        if (!rawVal) {
          await reply(
            `👑 *Personal Owner Name*\n• *Current:* *${effectiveOwnerName}*\n\nUsage: *${p}setownername Hamza* or *${p}setownername reset*`
          );
          return;
        }
        if (rawVal.toLowerCase() === 'reset' || rawVal.toLowerCase() === 'default') {
          savePrefs({ customOwnerName: '' });
          await reply(`✅ Your owner name has been reset to default.`);
          return;
        }
        const check = validateCustomBotName(rawVal);
        if (!check.valid || !check.value) {
          await reply(`❌ ${check.error}`);
          return;
        }
        savePrefs({ customOwnerName: check.value });
        await reply(`✅ *Personal Owner Name Updated* to *${check.value}*!`);
        return;
      }
    }
  }

  private attachMessageHandler(sock: WASocket, sessionPhoneOverride?: string): void {
      if (sessionPhoneOverride) {
        (sock as any).__sessionPhoneOverride = sessionPhoneOverride;
      }
      if ((sock as any).__messageHandlerAttached) {
        return;
      }
      (sock as any).__messageHandlerAttached = true;
      if (!(sock as any).__groupHooksAttached) {
        (sock as any).__groupHooksAttached = true;
        sock.ev.on('groups.upsert', (groups: any[]) => {
          if (!Array.isArray(groups)) return;
          for (const g of groups) {
            primeGroupMetadataCache(g, { shortTtlMs: 8_000 });
            const gid = String(g?.id || '').trim();
            if (!gid || !gid.endsWith('@g.us')) continue;
            const lidMap = (sock as any)?.signalRepository?.lidMapping;
            const pairs = collectGroupParticipantLidPnPairs(g?.participants);
            if (pairs.length > 0 && lidMap && typeof lidMap.storeLIDPNMappings === 'function') {
              void Promise.resolve(lidMap.storeLIDPNMappings(pairs)).catch(() => {});
            }
            const authKeys = (sock as any)?.authState?.keys;
            if (authKeys && typeof authKeys.set === 'function') {
              void Promise.resolve(authKeys.set({ 'sender-key-memory': { [gid]: null } })).catch(() => {});
            }
            const refreshTimer = setTimeout(() => {
              if (!this.isShuttingDown) {
                void refreshGroupMetadataCache(sock, gid).catch(() => {});
              }
            }, 1200);
            if (refreshTimer.unref) refreshTimer.unref();
          }
        });
        sock.ev.on('groups.update', (updates: any[]) => {
          if (!Array.isArray(updates)) return;
          for (const u of updates) {
            patchGroupMetadataCache(u);
          }
        });
        sock.ev.on('group-participants.update', (update: any) => {
          const groupId = String(update?.id || '');
          const action = String(update?.action || '');
          if (groupId && action && Array.isArray(update?.participants)) {
            patchGroupMetadataParticipantsCache(groupId, action, update.participants);
            if (action === 'add' || action === 'remove' || action === 'demote') {
              const authKeys = (sock as any)?.authState?.keys;
              if (authKeys && typeof authKeys.set === 'function') {
                void Promise.resolve(authKeys.set({ 'sender-key-memory': { [groupId]: null } })).catch(() => {});
              }
            }
          }
          const participantsKey = Array.isArray(update?.participants)
            ? update.participants
                .map((p: any) => (typeof p === 'string' ? p : p?.id || p?.jid || ''))
                .sort()
                .join(',')
            : '';
          if (groupId && action && participantsKey) {
            const evtSession =
              String(sessionPhoneOverride || this.phoneNumber || (sock?.user?.id || '').split(':')[0].split('@')[0] || 'primary')
                .replace(/\D/g, '') || 'primary';
            const eventKey = `${evtSession}:${groupId}:${action}:${participantsKey}`;
            const now = Date.now();
            const prevAt = this.handledGroupEventKeys.get(eventKey);
            if (prevAt && now - prevAt < 15000) {
              return;
            }
            this.handledGroupEventKeys.set(eventKey, now);
            if (this.handledGroupEventKeys.size > 200) {
              const oldestKey = this.handledGroupEventKeys.keys().next().value;
              if (oldestKey) this.handledGroupEventKeys.delete(oldestKey);
            }
          }
          void runGroupParticipantsHooks({
            sock,
            update,
            ownerPhone: sessionPhoneOverride || this.phoneNumber || undefined,
            onMessageSent: (sentId: string) => {
              this.botSentMessageIds.add(sentId);
            },
          });
        });

        try {
          const ingestContacts = (contacts: any[]) => {
            if (!Array.isArray(contacts)) return;
            for (const c of contacts) {
              if (!c || typeof c !== 'object') continue;
              const bestName = c.notify || c.name || c.verifiedName;
              if (bestName) {
                recordKnownContactName([c.id, c.lid, c.phoneNumber, c.jid], bestName);
              }
            }
          };
          sock.ev.on('contacts.upsert', ingestContacts);
          sock.ev.on('contacts.update', ingestContacts);
        } catch {}
      }

      // Attach Anti-Call Protection hook (for both primary and secondary connected sessions)
      if (!(sock as any).__antiCallHookAttached) {
        (sock as any).__antiCallHookAttached = true;
        sock.ev.on('call', (calls: any[]) => {
          void (async () => {
            try {
              if (!Array.isArray(calls)) return;
              const activePhone =
                sessionPhoneOverride ||
                (sock?.user?.id ? sock.user.id.split(':')[0].split('@')[0].replace(/\D/g, '') : '') ||
                this.phoneNumber ||
                '';
              const prefs = botDb.getSessionFeaturePrefs(activePhone);
              if (!prefs.antiCall) return;

              const callTenantBrand = activePhone ? tenantPlatform.resolveTenantBrandByPhone(activePhone) : null;
              const effectiveBotName =
                prefs.customBotName || callTenantBrand?.botName || botDb.getSettings().bot_name || 'MR ALI MD';
              const ownerSelfJid = activePhone ? `${activePhone}@s.whatsapp.net` : '';

              for (const call of calls) {
                if (!call || call.status !== 'offer' || !call.id || !call.from) continue;
                const callScopeKey = `${activePhone || 'primary'}:${call.id}`;
                if (this.handledCallIds.has(callScopeKey)) continue;
                this.handledCallIds.add(callScopeKey);
                if (this.handledCallIds.size > 300) {
                  const oldest = this.handledCallIds.values().next().value;
                  if (oldest) this.handledCallIds.delete(oldest);
                }

                const callerNum = String(call.from).split('@')[0].split(':')[0].replace(/\D/g, '');
                if (activePhone && callerNum === activePhone) continue;

                try {
                  if (typeof (sock as any).rejectCall === 'function') {
                    await (sock as any).rejectCall(call.id, call.from);
                  }
                } catch {}

                const callKind = call.isVideo ? 'video' : 'voice';
                try {
                  const warnSent = await sock.sendMessage(call.from, {
                    text:
                      `📵 *Anti-Call Protection (${effectiveBotName})*\n\n` +
                      `Your ${callKind} call was automatically rejected.\n` +
                      (prefs.antiCallAction === 'block'
                        ? `🚫 Because Auto-Block is active, your number is being blocked.`
                        : `💬 Please send a text message instead of calling.`),
                  });
                  if (warnSent?.key?.id) this.botSentMessageIds.add(warnSent.key.id);
                } catch {}

                if (prefs.antiCallAction === 'block') {
                  try {
                    if (typeof (sock as any).updateBlockStatus === 'function') {
                      await (sock as any).updateBlockStatus(call.from, 'block');
                    }
                  } catch {}
                }

                this.addLog(
                  `📵 Anti-Call rejected ${callKind} call from +${callerNum || call.from} (${prefs.antiCallAction})`,
                  'warn'
                );

                if (ownerSelfJid && callerNum && callerNum !== activePhone) {
                  try {
                    const noticeSent = await sock.sendMessage(ownerSelfJid, {
                      text:
                        `📵 *Anti-Call Alert*\n` +
                        `• *Caller:* +${callerNum}\n` +
                        `• *Type:* ${callKind === 'video' ? 'Video Call' : 'Voice Call'}\n` +
                        `• *Action:* ${prefs.antiCallAction === 'block' ? 'Rejected & Blocked 🚫' : 'Rejected & Warned ⚠️'}`,
                    });
                    if (noticeSent?.key?.id) this.botSentMessageIds.add(noticeSent.key.id);
                  } catch {}
                }
              }
            } catch (err: any) {
              this.addLog(`Anti-Call handler notice: ${err?.message || err}`, 'warn');
            }
          })();
        });
      }

      // Initialize Always Online presence heartbeat if enabled for this session
      const initSessionPhone =
        ((sock as any).__sessionPhoneOverride || sessionPhoneOverride || '').replace(/\D/g, '') ||
        (sock?.user?.id ? sock.user.id.split(':')[0].split('@')[0].replace(/\D/g, '') : '') ||
        '';
      if (initSessionPhone) {
        const initPrefs = botDb.getSessionFeaturePrefs(initSessionPhone);
        if (initPrefs.alwaysOnline) {
          this.syncAlwaysOnlinePresence(sock, initSessionPhone, true);
        }
      }

      // Intercept raw <message> stanzas containing <unavailable type="view_once_unavailable_fanout"/>
      // or <unavailable type="view_once"/> BEFORE Baileys' messages-recv handler drops them.
      // Rewriting type -> 'view_once_pdo' makes Baileys automatically execute requestPlaceholderResend(cleanKey, msgData)
      // with full LID/PN metadata and emit the message to messages.upsert.
      try {
        const wsClient = (sock as any).ws;
        if (wsClient && !(sock as any).__voWsHookAttached) {
          (sock as any).__voWsHookAttached = true;
          const onRawMessageStanza = (node: any) => {
            try {
              const rewritten = rewriteViewOnceUnavailableStanza(node, {
                id: sock?.user?.id || (sock as any)?.authState?.creds?.me?.id,
                lid: (sock?.user as any)?.lid || (sock as any)?.authState?.creds?.me?.lid,
              });
              if (!rewritten.matched || !rewritten.msgId) return;
              const meta = {
                remoteJidAlt: rewritten.altJid,
                participant: rewritten.participant,
                participantAlt: rewritten.participantAlt,
                fromMe: rewritten.fromMe,
              };
              if (rewritten.candidateChats.length === 0) {
                markKnownViewOnceMessage(rewritten.msgId, node?.attrs?.from, meta);
              } else {
                for (const cj of rewritten.candidateChats) {
                  markKnownViewOnceMessage(rewritten.msgId, cj, meta);
                }
              }
            } catch {}
          };
          if (typeof wsClient.prependListener === 'function') {
            wsClient.prependListener('CB:message', onRawMessageStanza);
          } else if (typeof wsClient.on === 'function') {
            wsClient.on('CB:message', onRawMessageStanza);
          }
        }
        if (wsClient && !(sock as any).__receiptAckTrackerAttached) {
          (sock as any).__receiptAckTrackerAttached = true;
          const pendingReceiptAcks = new Map<
            string,
            Array<(ack: { ok: boolean; error?: string; timedOut?: boolean }) => void>
          >();
          const onReceiptAck = (node: any) => {
            try {
              const id = String(node?.attrs?.id || '').trim();
              if (!id) return;
              const errCode = node?.attrs?.error ? String(node.attrs.error) : undefined;
              const waiters = pendingReceiptAcks.get(id);
              if (waiters && waiters.length > 0) {
                const resolveNext = waiters.shift()!;
                if (waiters.length === 0) pendingReceiptAcks.delete(id);
                resolveNext({ ok: !errCode, ...(errCode ? { error: errCode } : {}) });
              }
            } catch {}
          };
          if (typeof wsClient.on === 'function') {
            wsClient.on('CB:ack,class:receipt', onReceiptAck);
          }
          (sock as any).__waitForReceiptAck = (id: string, timeoutMs = 1200) => {
            const cleanId = String(id || '').trim();
            if (!cleanId) return Promise.resolve({ ok: true, timedOut: true });
            return new Promise<{ ok: boolean; error?: string; timedOut?: boolean }>((resolve) => {
              const list = pendingReceiptAcks.get(cleanId) || [];
              let settled = false;
              const finish = (res: { ok: boolean; error?: string; timedOut?: boolean }) => {
                if (settled) return;
                settled = true;
                clearTimeout(timer);
                resolve(res);
              };
              const timer = setTimeout(() => {
                const current = pendingReceiptAcks.get(cleanId);
                if (current) {
                  const idx = current.indexOf(finish);
                  if (idx >= 0) current.splice(idx, 1);
                  if (current.length === 0) pendingReceiptAcks.delete(cleanId);
                }
                finish({ ok: true, timedOut: true });
              }, timeoutMs);
              if (typeof timer.unref === 'function') timer.unref();
              list.push(finish);
              pendingReceiptAcks.set(cleanId, list);
            });
          };
        }
        if (wsClient && !(sock as any).__messageAckTrackerAttached) {
          (sock as any).__messageAckTrackerAttached = true;
          const pendingMessageAcks = new Map<
            string,
            Array<(ack: { ok: boolean; error?: string; timedOut?: boolean }) => void>
          >();
          const recentMessageAcks = new Map<string, { ok: boolean; error?: string; ts: number }>();
          const onMessageAck = (node: any) => {
            try {
              const id = String(node?.attrs?.id || '').trim();
              if (!id) return;
              const errCode = node?.attrs?.error ? String(node.attrs.error) : undefined;
              const result = { ok: !errCode, ...(errCode ? { error: errCode } : {}) };
              const waiters = pendingMessageAcks.get(id);
              if (waiters && waiters.length > 0) {
                const resolveNext = waiters.shift()!;
                if (waiters.length === 0) pendingMessageAcks.delete(id);
                resolveNext(result);
                return;
              }
              recentMessageAcks.set(id, { ...result, ts: Date.now() });
              if (recentMessageAcks.size > 200) {
                const firstKey = recentMessageAcks.keys().next().value;
                if (firstKey) recentMessageAcks.delete(firstKey);
              }
            } catch {}
          };
          if (typeof wsClient.on === 'function') {
            wsClient.on('CB:ack,class:message', onMessageAck);
          }
          (sock as any).__waitForMessageAck = (id: string, timeoutMs = 1500) => {
            const cleanId = String(id || '').trim();
            if (!cleanId) return Promise.resolve({ ok: true, timedOut: true });
            const cachedAck = recentMessageAcks.get(cleanId);
            if (cachedAck) {
              recentMessageAcks.delete(cleanId);
              if (Date.now() - cachedAck.ts <= 15000) {
                return Promise.resolve({
                  ok: cachedAck.ok,
                  ...(cachedAck.error ? { error: cachedAck.error } : {}),
                });
              }
            }
            return new Promise<{ ok: boolean; error?: string; timedOut?: boolean }>((resolve) => {
              const list = pendingMessageAcks.get(cleanId) || [];
              let settled = false;
              const finish = (res: { ok: boolean; error?: string; timedOut?: boolean }) => {
                if (settled) return;
                settled = true;
                clearTimeout(timer);
                resolve(res);
              };
              const timer = setTimeout(() => {
                const current = pendingMessageAcks.get(cleanId);
                if (current) {
                  const idx = current.indexOf(finish);
                  if (idx >= 0) current.splice(idx, 1);
                  if (current.length === 0) pendingMessageAcks.delete(cleanId);
                }
                finish({ ok: true, timedOut: true });
              }, timeoutMs);
              if (typeof timer.unref === 'function') timer.unref();
              list.push(finish);
              pendingMessageAcks.set(cleanId, list);
            });
          };
        }
      } catch {}

      try {
        sock.ev.on('messaging-history.set', ({ messages: histMsgs }: { messages?: any[] }) => {
          if (Array.isArray(histMsgs) && histMsgs.length > 0) {
            // Cap history processing to the most recent 60 messages and skip synchronous SQLite / eager
            // downloads so reconnect history sync bursts never freeze the event loop or spike RAM.
            const recentHist = histMsgs.length > 60 ? histMsgs.slice(-60) : histMsgs;
            let voRefreshCount = 0;
            for (const hm of recentHist) {
              cacheIncomingMessage(hm, { skipPersistence: true, skipEagerDownload: true });
              if (voRefreshCount < 3 && hm?.message && hm?.key?.id) {
                const hMeta = inspectMessageMediaMeta(hm.message);
                if (hMeta.isViewOnce && !hMeta.hasUrl && !hMeta.hasDirectPath && hMeta.hasMediaKey) {
                  voRefreshCount++;
                  void refreshViewOnceMediaSafely(sock, hm)
                    .then((refreshedMessage) => {
                      if (refreshedMessage) {
                        cacheIncomingMessage(
                          { key: hm.key, message: refreshedMessage },
                          { skipEagerDownload: true }
                        );
                      }
                    })
                    .catch(() => {});
                }
              }
            }
          }
        });
      } catch {}

      try {
        sock.ev.on('messages.update', (updates: any[]) => {
          if (!Array.isArray(updates)) return;
          const liveOverride = String((sock as any).__sessionPhoneOverride || sessionPhoneOverride || '').trim();
          registerKnownSessionJids([
            sock?.user?.id,
            (sock?.user as any)?.lid,
            (sock as any)?.authState?.creds?.me?.id,
            (sock as any)?.authState?.creds?.me?.lid,
            liveOverride ? `${liveOverride.replace(/\D/g, '')}@s.whatsapp.net` : '',
            this.phoneNumber ? `${this.phoneNumber.replace(/\D/g, '')}@s.whatsapp.net` : '',
          ]);
          for (const u of updates) {
            if (u?.key?.id && u?.key?.fromMe) {
              const st = u?.update?.status;
              if (st === 0 || st === 'ERROR') {
                this.recordInteractiveDeliveryOutcome(u.key.id, 'errored');
              } else if (
                (typeof st === 'number' && st >= 3) ||
                st === 'DELIVERY_ACK' ||
                st === 'READ' ||
                st === 'PLAYED'
              ) {
                this.recordInteractiveDeliveryOutcome(u.key.id, 'delivered');
              }
            }
            const cleanOverridePhone = liveOverride.replace(/\D/g, '');
            const sockPhone = sock?.user?.id
              ? sock.user.id.split(':')[0].split('@')[0].replace(/\D/g, '')
              : '';
            const primaryPhone = (this.phoneNumber || '').replace(/\D/g, '');
            const activeSessionPhone = cleanOverridePhone || sockPhone || primaryPhone || '';
            const activeSessionLid =
              (sock?.user as any)?.lid || (sock as any)?.authState?.creds?.me?.lid || '';
            const sessionKey = activeSessionPhone || 'primary';

            const updateProto =
              u?.update?.message?.protocolMessage ||
              u?.update?.message?.ephemeralMessage?.message?.protocolMessage ||
              u?.update?.message?.deviceSentMessage?.message?.protocolMessage;
            const isUpdateRevoke =
              Boolean(u?.key?.id && u?.key?.remoteJid) &&
              (u.update?.messageStubType === 1 ||
                u.update?.messageStubType === 'REVOKE' ||
                updateProto?.type === 0 ||
                updateProto?.type === proto.Message.ProtocolMessage.Type.REVOKE);
            if (isUpdateRevoke) {
              const globalSettings = botDb.getSettings();
              const sessionPrefs = botDb.getSessionFeaturePrefs(activeSessionPhone);
              const revokeTenantBrand = activeSessionPhone
                ? tenantPlatform.resolveTenantBrandByPhone(activeSessionPhone)
                : null;
              const effectiveBotName =
                sessionPrefs.customBotName ||
                revokeTenantBrand?.botName ||
                globalSettings.bot_name ||
                'MR ALI MD';
              const syntheticRevoke = {
                key: u.key,
                message: {
                  protocolMessage: {
                    type: 0,
                    key: updateProto?.key || u.key,
                  },
                },
                pushName: (u as any).pushName || (u.update as any)?.pushName,
              };
              void this.handleIncomingRevoke(
                sock,
                syntheticRevoke,
                String(u.key.remoteJid),
                activeSessionPhone,
                sessionPrefs,
                effectiveBotName
              );
              continue;
            }

            if (u?.key && u?.update?.message) {
              const syntheticMsg = {
                key: u.key,
                message: u.update.message,
                messageTimestamp: u.update.messageTimestamp,
                pushName: (u as any).pushName || (u.update as any).pushName,
                participant: u.key.participant || (u.update as any).participant,
              };
              cacheIncomingMessage(syntheticMsg);

              if (u.key.remoteJid === 'status@broadcast' && isViewableStatusMessage(syntheticMsg)) {
                const statusDedupKey = u.key.id ? `${sessionKey}:status:${u.key.id}` : '';
                if (!statusDedupKey || !this.processedMessageIds.has(statusDedupKey)) {
                  if (statusDedupKey) this.processedMessageIds.add(statusDedupKey);
                  const sessionPrefs = botDb.getSessionFeaturePrefs(activeSessionPhone);
                  void this.handleIncomingStatusBroadcast({
                    sock,
                    msg: syntheticMsg,
                    activeSessionPhone,
                    activeSessionLid,
                    sessionPrefs,
                  });
                }
              }

              const editDetails = extractEditedMessageDetails(syntheticMsg);
              if (editDetails && editDetails.isEdit && u.key.remoteJid) {
                const globalSettings = botDb.getSettings();
                const sessionPrefs = botDb.getSessionFeaturePrefs(activeSessionPhone);
                const editTenantBrand = activeSessionPhone
                  ? tenantPlatform.resolveTenantBrandByPhone(activeSessionPhone)
                  : null;
                const effectiveBotName =
                  sessionPrefs.customBotName ||
                  editTenantBrand?.botName ||
                  globalSettings.bot_name ||
                  'MR ALI MD';
                void this.handleIncomingMessageEdit({
                  sock,
                  msg: syntheticMsg,
                  remoteJid: String(u.key.remoteJid),
                  activeSessionPhone,
                  sessionPrefs,
                  effectiveBotName,
                  editDetails,
                });
              }
            }
          }
        });
      } catch {}

      try {
        sock.ev.on('message-receipt.update', (receipts: any[]) => {
          if (!Array.isArray(receipts)) return;
          for (const item of receipts) {
            const msgId = String(item?.key?.id || '').trim();
            if (!msgId || !item?.key?.fromMe) continue;
            const rcpt = item?.receipt;
            if (rcpt && (rcpt.receiptTimestamp || rcpt.readTimestamp || rcpt.playedTimestamp)) {
              this.recordInteractiveDeliveryOutcome(msgId, 'delivered');
            }
          }
        });
      } catch {}

      // Secret Emoji Reaction View-Once Saver (also handles Baileys `messages.reaction` events)
      try {
        sock.ev.on('messages.reaction', (reactions: any[]) => {
          if (!Array.isArray(reactions) || reactions.length === 0) return;
          const cleanOverridePhone = String((sock as any).__sessionPhoneOverride || sessionPhoneOverride || '').replace(/\D/g, '');
          const sockPhone = sock?.user?.id ? sock.user.id.split(':')[0].split('@')[0].replace(/\D/g, '') : '';
          const activeSessionPhone = cleanOverridePhone || sockPhone || (this.phoneNumber || '').replace(/\D/g, '');
          const activeSessionLid = (sock?.user as any)?.lid || (sock as any)?.authState?.creds?.me?.lid || '';
          const sessionPrefs = botDb.getSessionFeaturePrefs(activeSessionPhone);
          if (!sessionPrefs.vvReactEnabled) return;
          const globalSettings = botDb.getSettings();
          const reactTenantBrand = activeSessionPhone
            ? tenantPlatform.resolveTenantBrandByPhone(activeSessionPhone)
            : null;
          const effectiveBotName =
            sessionPrefs.customBotName ||
            reactTenantBrand?.botName ||
            globalSettings.bot_name ||
            'MR ALI MD';

          for (const item of reactions) {
            const targetKey = item?.key;
            const reactionObj = item?.reaction;
            const emoji = String(reactionObj?.text || '').trim();
            if (!targetKey?.id || !targetKey?.remoteJid || !emoji) continue;
            const reactorKey = reactionObj?.key || {};
            const reactorJid =
              reactorKey.participantAlt ||
              reactorKey.participant ||
              reactorKey.remoteJidAlt ||
              reactorKey.remoteJid ||
              '';
            void this.handleViewOnceReactionTrigger({
              sock,
              targetKey,
              reactionEmoji: emoji,
              reactorFromMe: Boolean(reactorKey.fromMe),
              reactorJid,
              activeSessionPhone,
              activeSessionLid,
              sessionPrefs,
              effectiveBotName,
            });
          }
        });
      } catch {}

      sock.ev.on('messages.upsert', ({ messages, type }: { messages: any[]; type: any }) => {
        const liveOverride = String((sock as any).__sessionPhoneOverride || sessionPhoneOverride || '').trim();
        registerKnownSessionJids([
          sock?.user?.id,
          (sock?.user as any)?.lid,
          (sock as any)?.authState?.creds?.me?.id,
          (sock as any)?.authState?.creds?.me?.lid,
          liveOverride ? `${liveOverride.replace(/\D/g, '')}@s.whatsapp.net` : '',
          this.phoneNumber ? `${this.phoneNumber.replace(/\D/g, '')}@s.whatsapp.net` : '',
        ]);
        // Cache every incoming/offline message proto FIRST (including view-once photo/video/audio)
        // so .vv/.vv2/.take recover url, directPath & mediaKey even if WhatsApp strips them from quotes!
        if (Array.isArray(messages)) {
          for (const m of messages) {
            if (
              m?.key?.remoteJid &&
              String(m.key.remoteJid).endsWith('@g.us') &&
              (m?.messageStubType === 27 ||
                m?.messageStubType === 28 ||
                m?.messageStubType === 31 ||
                m?.messageStubType === 32 ||
                m?.messageStubType === 37) &&
              Array.isArray(m?.messageStubParameters) &&
              m.messageStubParameters.length > 0
            ) {
              const stubGroupId = String(m.key.remoteJid);
              const stubAction =
                m.messageStubType === 27 || m.messageStubType === 31 || m.messageStubType === 37
                  ? 'add'
                  : 'remove';
              const stubParticipants: any[] = [];
              for (const rawParam of m.messageStubParameters) {
                try {
                  const parsedParam =
                    typeof rawParam === 'string' && rawParam.startsWith('{')
                      ? JSON.parse(rawParam)
                      : rawParam;
                  if (typeof parsedParam === 'string' && parsedParam.includes('@')) {
                    stubParticipants.push(parsedParam);
                  } else if (parsedParam && typeof parsedParam === 'object' && (parsedParam.id || parsedParam.phoneNumber)) {
                    stubParticipants.push(parsedParam);
                  }
                } catch {}
              }
              if (stubParticipants.length > 0) {
                const participantsKey = stubParticipants
                  .map((p: any) => (typeof p === 'string' ? p : p?.id || p?.jid || p?.phoneNumber || ''))
                  .sort()
                  .join(',');
                const stubSession =
                  String(sessionPhoneOverride || this.phoneNumber || (sock?.user?.id || '').split(':')[0].split('@')[0] || 'primary')
                    .replace(/\D/g, '') || 'primary';
                const eventKey = `${stubSession}:${stubGroupId}:${stubAction}:${participantsKey}`;
                const now = Date.now();
                const prevAt = this.handledGroupEventKeys.get(eventKey);
                if (!prevAt || now - prevAt >= 15000) {
                  this.handledGroupEventKeys.set(eventKey, now);
                  if (this.handledGroupEventKeys.size > 200) {
                    const oldestKey = this.handledGroupEventKeys.keys().next().value;
                    if (oldestKey) this.handledGroupEventKeys.delete(oldestKey);
                  }
                  void runGroupParticipantsHooks({
                    sock,
                    update: {
                      id: stubGroupId,
                      participants: stubParticipants,
                      action: stubAction,
                    },
                    ownerPhone: sessionPhoneOverride || this.phoneNumber || undefined,
                    onMessageSent: (sentId: string) => {
                      this.botSentMessageIds.add(sentId);
                    },
                  });
                }
              }
            }

            if (m?.message) {
              // Never cache or pre-download media for incoming crash-bug payloads
              const quickBugCheck = inspectBugMessagePayload(
                extractMessageContentText(m.message) || '',
                m.message
              );
              if (quickBugCheck.isBug) {
                continue;
              }
              cacheIncomingMessage(m);
              const meta = inspectMessageMediaMeta(m.message);
              if (meta.isViewOnce) {
                console.log(
                  `[ViewOnceCache] id=${m.key?.id} type=${type} media=${meta.mediaKeyName} url=${meta.hasUrl} directPath=${meta.hasDirectPath} key=${meta.hasMediaKey}`
                );
                // If view-once arrived with stripped url/directPath, immediately attempt media retry
                // AND fall back to PDO placeholder resend when url/directPath or mediaKey are missing.
                if (!meta.hasUrl && !meta.hasDirectPath && m.key?.id) {
                  markKnownViewOnceMessage(m.key.id, m.key.remoteJid, {
                    remoteJidAlt: m.key.remoteJidAlt,
                    participant: m.key.participant || m.participant,
                    participantAlt: m.key.participantAlt,
                    fromMe: typeof m.key.fromMe === 'boolean' ? m.key.fromMe : undefined,
                  });
                  void (async () => {
                    try {
                      let recoveredViaRetry = false;
                      if (meta.hasMediaKey && typeof (sock as any).updateMediaMessage === 'function') {
                        const refreshedMessage = await refreshViewOnceMediaSafely(sock, m);
                        if (refreshedMessage) {
                          recoveredViaRetry = true;
                          cacheIncomingMessage({ key: m.key, message: refreshedMessage });
                        }
                      }
                      if (!recoveredViaRetry && typeof (sock as any).requestPlaceholderResend === 'function') {
                        const gate = this.absentRecoveryLimiter.evaluate({
                          msgId: m.key.id,
                          isConfirmedViewOnce: true,
                          upsertType: type,
                          batchSize: messages.length,
                        });
                        if (gate.allowed) {
                          const msgData = {
                            key: m.key,
                            messageTimestamp: m.messageTimestamp,
                            pushName: m.pushName,
                            participant: m.participant,
                          };
                          await (sock as any).requestPlaceholderResend(m.key, msgData).catch(() => {});
                          if (typeof (sock as any).sendPeerDataOperationMessage === 'function' && m.key?.remoteJid) {
                            await (sock as any).sendPeerDataOperationMessage({
                              placeholderMessageResendRequest: [{
                                messageKey: {
                                  remoteJid: String(m.key.remoteJid).replace(/:\d+@/, '@'),
                                  fromMe: Boolean(m.key.fromMe),
                                  id: m.key.id,
                                  ...(m.key.participant ? { participant: String(m.key.participant).replace(/:\d+@/, '@') } : {}),
                                },
                              }],
                              peerDataOperationRequestType: 4,
                            }).catch(() => {});
                          }
                        }
                      }
                    } catch (err: any) {
                      console.warn('[ViewOnceCache] proactive recovery error:', err?.message || err);
                    }
                  })();
                }
              }
            } else if (
              !m?.message &&
              (m?.messageStubType === proto.WebMessageInfo.StubType.CIPHERTEXT || m?.messageStubType === 2) &&
              classifySignalDecryptionError(m?.messageStubParameters)
            ) {
              const decSessionPhone =
                String(
                  liveOverride ||
                    (sock?.user?.id || '').split(':')[0].split('@')[0] ||
                    this.phoneNumber ||
                    'primary'
                ).replace(/\D/g, '') || 'primary';
              void this.handleSignalDecryptionStubFailure(sock, m, decSessionPhone);
            } else if (
              m?.key?.id &&
              (m?.key?.isViewOnce ||
                isKnownViewOnceId(m.key.id) ||
                m?.messageStubParameters?.[0] === 'Message absent from node')
            ) {
              const isConfirmedViewOnce = Boolean(m?.key?.isViewOnce || isKnownViewOnceId(m.key.id));
              const recoveryGate = this.absentRecoveryLimiter.evaluate({
                msgId: m.key.id,
                isConfirmedViewOnce,
                upsertType: type,
                batchSize: messages.length,
              });
              if (!recoveryGate.allowed) {
                continue;
              }
              if (isConfirmedViewOnce) {
                if (m.key) {
                  (m.key as any).isViewOnce = true;
                }
                markKnownViewOnceMessage(m.key.id, m.key.remoteJid, {
                  remoteJidAlt: m.key.remoteJidAlt,
                  participant: m.key.participant || m.participant,
                  participantAlt: m.key.participantAlt,
                  fromMe: typeof m.key.fromMe === 'boolean' ? m.key.fromMe : undefined,
                });
              }
              const msgData = {
                key: m.key,
                messageTimestamp: m.messageTimestamp,
                pushName: m.pushName,
                participant: m.participant,
              };
              if (typeof (sock as any).requestPlaceholderResend === 'function') {
                void (sock as any).requestPlaceholderResend(m.key, msgData).catch((err: any) => {
                  console.warn('[ViewOnceRecovery] requestPlaceholderResend error:', err?.message || err);
                });
              }
              const lidMapping = (sock as any).signalRepository?.lidMapping;
              const resolveAllCandidateChats = async () => {
                const jids = new Set<string>();
                if (m.key?.remoteJid) jids.add(String(m.key.remoteJid));
                if (m.key?.remoteJidAlt) jids.add(String(m.key.remoteJidAlt));
                if (lidMapping) {
                  for (const j of Array.from(jids)) {
                    try {
                      if (j.endsWith('@lid') && typeof lidMapping.getPNForLID === 'function') {
                        const pn = await lidMapping.getPNForLID(j);
                        if (pn) jids.add(String(pn));
                      } else if (j.endsWith('@s.whatsapp.net') && typeof lidMapping.getLIDForPN === 'function') {
                        const lid = await lidMapping.getLIDForPN(j);
                        if (lid) jids.add(String(lid));
                      }
                    } catch {}
                  }
                }
                return Array.from(jids);
              };

              if (typeof (sock as any).sendPeerDataOperationMessage === 'function' && m.key?.remoteJid) {
                void (async () => {
                  try {
                    const chatJids = await resolveAllCandidateChats();
                    const partJids = new Set<string>();
                    if (m.key.participant) partJids.add(String(m.key.participant));
                    if (m.key.participantAlt) partJids.add(String(m.key.participantAlt));
                    if (lidMapping && partJids.size > 0) {
                      for (const p of Array.from(partJids)) {
                        try {
                          if (p.endsWith('@lid') && typeof lidMapping.getPNForLID === 'function') {
                            const pn = await lidMapping.getPNForLID(p);
                            if (pn) partJids.add(String(pn));
                          } else if (p.endsWith('@s.whatsapp.net') && typeof lidMapping.getLIDForPN === 'function') {
                            const lid = await lidMapping.getLIDForPN(p);
                            if (lid) partJids.add(String(lid));
                          }
                        } catch {}
                      }
                    }

                    const batchKeys: any[] = [];
                    const seenSig = new Set<string>();
                    const fromMeOrder = [Boolean(m.key.fromMe), !m.key.fromMe];
                    for (const rJid of chatJids) {
                      const isGrp = rJid.endsWith('@g.us');
                      for (const fm of fromMeOrder) {
                        if (isGrp && partJids.size > 0) {
                          for (const pJid of partJids) {
                            const sig = `${rJid}|${fm}|${pJid}`;
                            if (!seenSig.has(sig)) {
                              seenSig.add(sig);
                              batchKeys.push({
                                messageKey: {
                                  remoteJid: rJid,
                                  fromMe: fm,
                                  id: m.key.id,
                                  participant: pJid,
                                },
                              });
                            }
                          }
                        } else {
                          const sig = `${rJid}|${fm}|`;
                          if (!seenSig.has(sig)) {
                            seenSig.add(sig);
                            batchKeys.push({
                              messageKey: {
                                remoteJid: rJid,
                                fromMe: fm,
                                id: m.key.id,
                              },
                            });
                          }
                        }
                      }
                    }
                    await new Promise((r) => setTimeout(r, 300));
                    const alreadyResolved =
                      getCachedViewOnceBuffer(m.key.id, m.key.remoteJid) ||
                      (m.key.remoteJidAlt ? getCachedViewOnceBuffer(m.key.id, m.key.remoteJidAlt) : null);
                    if (!alreadyResolved && batchKeys.length > 0) {
                      await (sock as any).sendPeerDataOperationMessage({
                        placeholderMessageResendRequest: batchKeys.slice(0, 8),
                        peerDataOperationRequestType: 4,
                      });
                    }
                  } catch (err: any) {
                    console.warn('[ViewOnceRecovery] sendPeerDataOperationMessage error:', err?.message || err);
                  }
                })();
              }
              if (typeof (sock as any).fetchMessageHistory === 'function' && m.key?.remoteJid) {
                const rawTs = Number(m.messageTimestamp || 0);
                const tsMs = (rawTs > 1_000_000_000_000 ? rawTs : (rawTs || Math.floor(Date.now() / 1000)) * 1000) + 2000;
                setTimeout(() => {
                  void (async () => {
                    try {
                      const hasBuf =
                        getCachedViewOnceBuffer(m.key.id, m.key.remoteJid) ||
                        (m.key.remoteJidAlt ? getCachedViewOnceBuffer(m.key.id, m.key.remoteJidAlt) : null);
                      if (hasBuf) return;
                      const existing =
                        getCachedMessage(m.key.id, m.key.remoteJid) ||
                        (m.key.remoteJidAlt ? getCachedMessage(m.key.id, m.key.remoteJidAlt) : null);
                      const existingMeta = existing?.message ? inspectMessageMediaMeta(existing.message) : null;
                      if (existingMeta && (existingMeta.hasUrl || existingMeta.hasDirectPath)) return;

                      const histJids = await resolveAllCandidateChats();
                      for (const rJid of histJids.slice(0, 2)) {
                        await (sock as any)
                          .fetchMessageHistory(8, {
                            remoteJid: rJid,
                            fromMe: Boolean(m.key.fromMe),
                            id: m.key.id,
                          }, tsMs)
                          .catch((err: any) => {
                            console.warn('[ViewOnceRecovery] fetchMessageHistory error:', err?.message || err);
                          });
                      }
                    } catch (err: any) {
                      console.warn('[ViewOnceRecovery] history recovery error:', err?.message || err);
                    }
                  })();
                }, 2600);
              }
            }
          }
        }

        // Ignore historical/offline 'append' batches for normal command execution so initial sync never floods
        // live commands, EXCEPT allow live message edits AND fresh status@broadcast updates through (multi-device
        // self-edits and status updates frequently arrive with type === 'append').
        const nowSec = Math.floor(Date.now() / 1000);
        const listToProcess =
          type && type !== 'notify'
            ? (Array.isArray(messages) ? messages : []).filter((m) => {
                if (!m?.message) return false;
                if (extractEditedMessageDetails(m)?.isEdit) return true;
                if (m?.key?.remoteJid === 'status@broadcast') {
                  const ts = Number(m.messageTimestamp || 0);
                  return !ts || nowSec - ts <= 24 * 60 * 60;
                }
                // In Baileys v7, fresh WhatsApp Channel (@newsletter) posts often arrive with type === 'append'.
                // Allow fresh posts (<= 3 min old) through so permanent auto-react triggers in real time without
                // ever blasting historical posts during initial sync!
                if (m?.key?.remoteJid?.endsWith('@newsletter')) {
                  const ts = Number(m.messageTimestamp || 0);
                  return !ts || nowSec - ts <= 180;
                }
                // Allow fresh emoji reactions (e.g. owner reacting 👀/🔥/❤️ on a View-Once from phone)
                // and fresh View-Once messages (often synced via placeholder retry with type === 'append')!
                const ts = Number(m.messageTimestamp || 0);
                const isFresh = !ts || nowSec - ts <= 900;
                if (
                  isFresh &&
                  (m.message?.reactionMessage ||
                    m.message?.ephemeralMessage?.message?.reactionMessage)
                ) {
                  return true;
                }
                if (
                  isFresh &&
                  (inspectMessageMediaMeta(m.message).isViewOnce ||
                    Boolean(m?.key?.isViewOnce) ||
                    isKnownViewOnceId(m?.key?.id))
                ) {
                  return true;
                }
                // Also intercept offline/reconnect crash-bug payloads so they are purged & blocked immediately
                const appendRawText = extractMessageContentText(m.message) || '';
                if (
                  inspectBugMessagePayload(
                    appendRawText,
                    m.message
                  ).isBug
                ) {
                  return true;
                }
                // Allow fresh commands (<= 120s old) delivered as 'append' right after dyno restart
                // offline-drain or Signal retry/PDO decryption recovery so live commands are never lost!
                if (
                  appendRawText &&
                  shouldAllowFreshAppendCommand({
                    rawText: appendRawText,
                    messageTimestamp: m.messageTimestamp,
                    nowSec,
                    maxAgeSec: 120,
                  })
                ) {
                  return true;
                }
                return false;
              })
            : Array.isArray(messages)
              ? messages
              : [];
        if (listToProcess.length === 0) {
          return;
        }

        for (const msg of listToProcess) {
          void (async () => {
          try {
            if (!msg || !msg.message) return;

            const msgId = msg.key?.id;

            // Prevent infinite reply loops: Ignore messages that were dispatched by ANY bot session
            if (msgId && this.botSentMessageIds.has(msgId)) {
              return;
            }

            const remoteJid = msg.key?.remoteJid;
            if (!remoteJid) {
              return;
            }

            // Ensure Baileys v7 LID <-> PN mapping is persisted whenever both are present on a 1:1 DM or Group message
            // so Signal device enumeration, delivery receipts, and @lid group admin checks always resolve cleanly.
            const remoteJidAltForMap = String((msg.key as any)?.remoteJidAlt || '').trim();
            if (
              remoteJid.endsWith('@lid') &&
              remoteJidAltForMap.endsWith('@s.whatsapp.net') &&
              typeof (sock as any)?.signalRepository?.lidMapping?.storeLIDPNMappings === 'function'
            ) {
              void (sock as any).signalRepository.lidMapping
                .storeLIDPNMappings([{ lid: remoteJid, pn: remoteJidAltForMap }])
                .catch(() => {});
            }
            const partForMap = String(msg.key?.participant || '').trim();
            const partAltForMap = String((msg.key as any)?.participantAlt || '').trim();
            if (partForMap.endsWith('@lid')) {
              if (msg.key?.fromMe) {
                (sock as any).__discoveredSelfLid = partForMap;
              }
              if (
                partAltForMap.endsWith('@s.whatsapp.net') &&
                typeof (sock as any)?.signalRepository?.lidMapping?.storeLIDPNMappings === 'function'
              ) {
                void (sock as any).signalRepository.lidMapping
                  .storeLIDPNMappings([{ lid: partForMap, pn: partAltForMap }])
                  .catch(() => {});
              }
            }

            // NEVER execute bot commands, auto-downloads, or auto-replies inside WhatsApp Channels (@newsletter).
            // Only trigger the explicit opt-in Channel Auto-React Booster for configured channels.
            if (remoteJid.endsWith('@newsletter')) {
              void this.handleIncomingChannelAutoReact(sock, msg).catch(() => {});
              return;
            }

            const cleanOverridePhone = String((sock as any).__sessionPhoneOverride || sessionPhoneOverride || '').replace(/\D/g, '');
            const sockPhone = sock?.user?.id ? sock.user.id.split(':')[0].split('@')[0].replace(/\D/g, '') : '';
            const primaryPhone = (this.phoneNumber || '').replace(/\D/g, '');
            const isPrimarySession =
              !cleanOverridePhone ||
              (Boolean(primaryPhone) && cleanOverridePhone === primaryPhone);
            const activeSessionPhone =
              cleanOverridePhone ||
              sockPhone ||
              primaryPhone ||
              '';
            const activeSessionLid =
              (sock?.user as any)?.lid || (sock as any)?.authState?.creds?.me?.lid || (sock as any)?.__discoveredSelfLid || '';
            const sessionKey = activeSessionPhone || (isPrimarySession ? 'primary' : 'secondary');

            // 1. Handle WhatsApp Status Broadcasts BEFORE general dedup so non-viewable stubs
            //    (e.g. senderKeyDistributionMessage before retry decryption) never poison processedMessageIds.
            if (remoteJid === 'status@broadcast') {
              if (!isViewableStatusMessage(msg)) {
                return;
              }
              const statusDedupKey = msgId ? `${sessionKey}:status:${msgId}` : '';
              if (statusDedupKey && this.processedMessageIds.has(statusDedupKey)) {
                return;
              }
              if (statusDedupKey) {
                this.processedMessageIds.add(statusDedupKey);
                if (this.processedMessageIds.size > 4000) {
                  const first = this.processedMessageIds.values().next().value;
                  if (first) this.processedMessageIds.delete(first);
                }
              }
              const sessionPrefs = botDb.getSessionFeaturePrefs(activeSessionPhone);
              await this.handleIncomingStatusBroadcast({
                sock,
                msg,
                activeSessionPhone,
                activeSessionLid,
                sessionPrefs,
              });
              return;
            }

            if (remoteJid.endsWith('@broadcast')) {
              return;
            }

            // Ignore bare Signal SenderKey distribution stubs in groups (@g.us) BEFORE adding msgId to
            // processedMessageIds so retry-decrypted group commands & antilink checks are never dropped!
            const msgTopKeys = Object.keys(msg.message || {}).filter(
              (k) => k !== 'senderKeyDistributionMessage' && k !== 'messageContextInfo'
            );
            if (msgTopKeys.length === 0) {
              return;
            }

            // Pre-check if this message is an edit so deduplication uses originalMsgId:newText
            // instead of dropping edits whose outer msg.key.id equals originalMsgId!
            const preParsedEdit = extractEditedMessageDetails(msg);

            // Per-session duplicate message protection (CRITICAL: keyed by sessionKey:msgId so when two
            // connected users chat with each other, one session can NEVER block the other's delivery
            // of the same WhatsApp msgId — especially when one user is in Private mode!)
            const sessionDedupKey = preParsedEdit?.isEdit
              ? `${sessionKey}:edit:${preParsedEdit.originalMsgId}:${preParsedEdit.newText || msgId || 'pdo'}`
              : msgId
                ? `${sessionKey}:${msgId}`
                : '';
            if (sessionDedupKey && this.processedMessageIds.has(sessionDedupKey)) return;
            if (sessionDedupKey) {
              this.processedMessageIds.add(sessionDedupKey);
              if (this.processedMessageIds.size > 4000) {
                const first = this.processedMessageIds.values().next().value;
                if (first) this.processedMessageIds.delete(first);
              }
            }

            const globalSettings = botDb.getSettings();
            const rawSessionPrefs = botDb.getSessionFeaturePrefs(activeSessionPhone);
            const hasExplicitSessionPrefs = Boolean(
              activeSessionPhone && globalSettings[`session_prefs_${activeSessionPhone}`]
            );
            const tenantBrand = tenantPlatform.resolveTenantBrandByPhone(activeSessionPhone);
            const sessionPrefs =
              tenantBrand && !hasExplicitSessionPrefs
                ? {
                    ...rawSessionPrefs,
                    customPrefix: rawSessionPrefs.customPrefix || tenantBrand.behavior?.prefix || '',
                    autoStatusView: Boolean(rawSessionPrefs.autoStatusView || tenantBrand.behavior?.autoStatusView),
                    autoStatusReact: Boolean(rawSessionPrefs.autoStatusReact || tenantBrand.behavior?.autoStatusReact),
                    autoStatusEmoji:
                      rawSessionPrefs.autoStatusEmoji ||
                      tenantBrand.behavior?.autoStatusEmoji ||
                      '💚',
                    antiDelete: Boolean(rawSessionPrefs.antiDelete || tenantBrand.behavior?.antiDelete),
                    antiDeleteTarget:
                      rawSessionPrefs.antiDeleteTarget ||
                      tenantBrand.behavior?.antiDeleteTarget ||
                      'dm',
                    autoTyping: Boolean(rawSessionPrefs.autoTyping || tenantBrand.behavior?.autoTyping),
                    autoRecord: Boolean(rawSessionPrefs.autoRecord || tenantBrand.behavior?.autoRecord),
                    autoRead: Boolean(rawSessionPrefs.autoRead || tenantBrand.behavior?.autoRead),
                    alwaysOnline: Boolean(rawSessionPrefs.alwaysOnline || tenantBrand.behavior?.alwaysOnline),
                    autoReplyRules:
                      rawSessionPrefs.autoReplyRules && rawSessionPrefs.autoReplyRules.length > 0
                        ? rawSessionPrefs.autoReplyRules
                        : tenantBrand.autoReplyRules || [],
                  }
                : tenantBrand
                  ? {
                      ...rawSessionPrefs,
                      autoReplyRules:
                        rawSessionPrefs.autoReplyRules && rawSessionPrefs.autoReplyRules.length > 0
                          ? rawSessionPrefs.autoReplyRules
                          : tenantBrand.autoReplyRules || [],
                    }
                  : rawSessionPrefs;
            let configuredPrefix =
              sessionPrefs.customPrefix ||
              tenantBrand?.behavior?.prefix ||
              globalSettings.prefix ||
              '.';
            let effectiveBotName =
              sessionPrefs.customBotName ||
              tenantBrand?.botName ||
              globalSettings.bot_name ||
              'MR ALI MD';
            let effectiveOwnerName =
              sessionPrefs.customOwnerName ||
              tenantBrand?.ownerName ||
              globalSettings.owner_name ||
              'ALI-MD Owner';

            // 2. Intercept WhatsApp "Delete for Everyone" (REVOKE) for Anti-Delete recovery
            const revokeProto =
              msg.message?.protocolMessage ||
              msg.message?.ephemeralMessage?.message?.protocolMessage ||
              msg.message?.deviceSentMessage?.message?.protocolMessage;
            const protoType = revokeProto?.type;
            if (protoType === 0 || protoType === proto.Message.ProtocolMessage.Type.REVOKE) {
              await this.handleIncomingRevoke(
                sock,
                msg,
                remoteJid,
                activeSessionPhone,
                sessionPrefs,
                effectiveBotName
              );
              return;
            }

            // 2b. Intercept WhatsApp Edited Messages for Anti-Edit Logger (.antiedit)
            const editDetails = extractEditedMessageDetails(msg);
            if (editDetails && editDetails.isEdit) {
              await this.handleIncomingMessageEdit({
                sock,
                msg,
                remoteJid,
                activeSessionPhone,
                sessionPrefs,
                effectiveBotName,
                editDetails,
              });
              return;
            }

            // 2b-ii. Intercept Emoji Reactions on View-Once messages (Secret Emoji -> Private DM Saver)
            const incomingReaction =
              msg.message?.reactionMessage ||
              msg.message?.ephemeralMessage?.message?.reactionMessage;
            if (incomingReaction) {
              const reactionEmoji = String(incomingReaction.text || '').trim();
              const targetKey = incomingReaction.key;
              if (reactionEmoji && targetKey?.id) {
                const reactorJid =
                  msg.key?.participantAlt ||
                  msg.key?.participant ||
                  (!remoteJid.endsWith('@g.us') ? (msg.key as any)?.remoteJidAlt || remoteJid : remoteJid);
                void this.handleViewOnceReactionTrigger({
                  sock,
                  targetKey: {
                    id: targetKey.id,
                    remoteJid: targetKey.remoteJid || remoteJid,
                    remoteJidAlt: (targetKey as any)?.remoteJidAlt || (msg.key as any)?.remoteJidAlt,
                    participant: targetKey.participant,
                    fromMe: targetKey.fromMe,
                  },
                  reactionEmoji,
                  reactorFromMe: Boolean(msg.key?.fromMe),
                  reactorJid,
                  activeSessionPhone,
                  activeSessionLid,
                  sessionPrefs,
                  effectiveBotName,
                });
              }
              return;
            }

            // Extract message content including unwrapping ephemeral messages
            const rawText = extractMessageContentText(msg.message) || '';
            const senderName = msg.pushName || (msg.key?.fromMe ? 'Owner' : 'User');
            const senderJid =
              msg.key?.participantAlt ||
              msg.key?.participant ||
              (!remoteJid.endsWith('@g.us') ? msg.key?.remoteJidAlt : undefined) ||
              remoteJid;
            const activeBotMode = botDb.getSessionBotMode(activeSessionPhone, isPrimarySession);
            const accessContext = {
              fromMe: Boolean(msg.key?.fromMe),
              remoteJid,
              senderJid,
              participant: msg.key?.participant,
              participantAlt: (msg.key as any)?.participantAlt,
              remoteJidAlt: (msg.key as any)?.remoteJidAlt,
              sessionPhone: activeSessionPhone,
              sessionLid: activeSessionLid,
            };
            const routing = resolveMultiSessionCommandOwnership({
              mode: activeBotMode,
              ...accessContext,
              currentSessionKey: sessionKey,
              liveSessions: this.getLiveSessionIdentities(),
            });
            const isSessionOwner = routing.isOwner;
            const allowInteractiveHooks = routing.shouldHandle;

            // 2c. Anti-Crash & Anti-Bug Shield (.antibug) — Runs BEFORE media pre-download, view-once caching,
            //     blue ticks, or auto-reactions so targeted `.bug <number>` attacks are neutralized at top of pipeline!
            if (
              sessionPrefs.antiBug &&
              !preParsedEdit?.isEdit &&
              !msg.message?.protocolMessage &&
              !msg.message?.reactionMessage
            ) {
              let bugCheck = inspectBugMessagePayload(rawText, msg.message);
              if (
                !bugCheck.isBug &&
                !isSessionOwner &&
                !msg.key?.fromMe &&
                shouldInspectForAntiBug(sessionPrefs, remoteJid) &&
                isEligibleForBugBurstTracking(rawText, msg.message)
              ) {
                const approxBytes = Math.max(
                  rawText.length,
                  measureNonBinaryProtobufSize(msg.message)
                );
                const burstRes = evaluateBugBotBurst(
                  this.bugBurstTrackers,
                  `${sessionKey}:${remoteJid}:${senderJid}`,
                  approxBytes
                );
                if (burstRes.isBurstBug) {
                  bugCheck = {
                    isBug: true,
                    reason: burstRes.reason || 'Targeted Bug-Bot Rapid Flood Attack',
                    category: 'rapid_bug_bot_burst',
                    score: 98,
                    charLength: burstRes.totalBytes,
                    zeroWidthCount: 0,
                    combiningCount: 0,
                    payloadBytes: burstRes.totalBytes,
                  };
                }
              }

              if (bugCheck.isBug && (!msg.key?.fromMe || bugCheck.isTestPayload)) {
                const blockedByShield = await this.handleIncomingBugShield({
                  sock,
                  msg,
                  remoteJid,
                  senderJid,
                  senderName,
                  rawText,
                  activeSessionPhone,
                  isSessionOwner,
                  sessionPrefs,
                  effectiveBotName,
                  inspectionOverride: bugCheck,
                });
                if (blockedByShield) {
                  return;
                }
              }
            }

            // 2d. Auto View-Once Secret Saver (.autovv) for incoming view-once photos, videos & voice notes
            if (sessionPrefs.autoVv && !msg.key?.fromMe) {
              void this.handleAutoViewOnceSave({
                sock,
                msg,
                remoteJid,
                activeSessionPhone,
                sessionPrefs,
                effectiveBotName,
              });
            }

            // Pre-cache incoming media in background when Anti-Delete is enabled (recovers deleted photos/voice notes/videos)
            if (sessionPrefs.antiDelete && !msg.key?.fromMe && msgId) {
              triggerGeneralMediaPreDownload(msgId, remoteJid, msg.message);
            }

            // 3. Auto-Read / Auto-Seen Messages (Blue Tick) & Auto-React Emoji + Auto Typing / Auto Recording presence pulse
            if (!msg.key?.fromMe && !isSocketInRateLimitCooldown(sock)) {
              if (sessionPrefs.autoRead && !shouldSkipAutoReadForMessage(msg)) {
                const msgReadKeys = buildMessageReadKeys(msg.key);
                if (msgReadKeys.length > 0) {
                  void (async () => {
                    for (const rk of msgReadKeys) {
                      if (isSocketInRateLimitCooldown(sock)) break;
                      try {
                        await sock.readMessages([rk]);
                      } catch {}
                    }
                  })();
                }
              }
              const isCmdForReact = Boolean(
                rawText &&
                  (parseSessionFeatureCommand(rawText, configuredPrefix).matched ||
                    isBotCommand(rawText, configuredPrefix))
              );
              if (
                shouldAutoReactToMessage(sessionPrefs, remoteJid, isCmdForReact) &&
                !msg.message?.protocolMessage &&
                !msg.message?.reactionMessage &&
                !msg.message?.encReactionMessage &&
                !msg.message?.secretEncryptedMessage
              ) {
                const reactEmoji = pickAutoReactEmoji(sessionPrefs);
                const reactKey: any = {
                  remoteJid: msg.key?.remoteJid || remoteJid,
                  fromMe: Boolean(msg.key?.fromMe),
                  id: msg.key?.id,
                };
                if (msg.key?.participant) {
                  reactKey.participant = msg.key.participant;
                }
                if (reactKey.id) {
                  void sock
                    .sendMessage(remoteJid, { react: { text: reactEmoji, key: reactKey } })
                    .then((sentReact: any) => {
                      if (sentReact?.key?.id) {
                        this.botSentMessageIds.add(sentReact.key.id);
                      }
                    })
                    .catch((reactErr: any) => {
                      console.warn(`[AutoReact] Failed reacting in ${remoteJid}: ${reactErr?.message || reactErr}`);
                    });
                }
              }
              if ((sessionPrefs.autoRecord || sessionPrefs.autoTyping) && shouldTriggerPresenceForMessage(msg)) {
                const presenceSteps = buildPresencePulseSequence(
                  sessionPrefs.autoTyping,
                  sessionPrefs.autoRecord
                );
                const presenceTargets = resolvePresenceTargetJids(msg.key);
                this.triggerChatPresencePulse(sock, sessionKey, presenceTargets, presenceSteps);
              }
            }

            // 4. AFK / Auto-Busy Mode Auto-Responder (triggers on incoming DMs or Group @mentions/replies to owner)
            if (sessionPrefs.afkEnabled && !msg.key?.fromMe) {
              void this.handleAfkAutoReply({
                sock,
                msg,
                remoteJid,
                senderJid,
                activeSessionPhone,
                activeSessionLid,
                sessionPrefs,
                effectiveBotName,
                effectiveOwnerName,
              });
            }

            if (remoteJid.endsWith('@g.us')) {
              recordGroupActivity(remoteJid, senderJid);
            }

            if (!rawText) {
              await runPassiveFolderHooks({
                sock,
                msg,
                remoteJid,
                senderJid,
                senderName,
                ownerPhone: cleanOverridePhone || this.phoneNumber || undefined,
                prefix: configuredPrefix,
                botName: effectiveBotName,
                ownerName: effectiveOwnerName,
                rawText: '',
                allowInteractiveHooks,
                onMessageSent: (sentId: string) => {
                  this.botSentMessageIds.add(sentId);
                },
              });
              return;
            }

            this.processedMessagesCount++;
            this.lastActivityAt = Date.now();

            const trimmed = rawText.trim();
            const hasConfiguredPrimary = Boolean(this.resolveConfiguredPrimaryUrl());
            let featureCmd = parseSessionFeatureCommand(rawText, configuredPrefix);
            const pairSenderKey = `${remoteJid}:${senderJid || msg.key?.participant || ''}`;
            const pendingPairSelection =
              this.pendingPairSelections.get(pairSenderKey) || this.pendingPairSelections.get(remoteJid);
            const pendingPairModeReply =
              pendingPairSelection &&
              pendingPairSelection.expiresAt > Date.now() &&
              !trimmed.startsWith(configuredPrefix)
                ? resolvePendingPairModeReply(trimmed)
                : null;
            let isCommand =
              featureCmd.matched ||
              isBotCommand(rawText, configuredPrefix) ||
              Boolean(pendingPairModeReply);

            // On Worker Servers, refresh global prefix asynchronously in background (0ms block on incoming messages!)
            if (
              !isCommand &&
              hasConfiguredPrimary &&
              !sessionPrefs.customPrefix &&
              /^[.!#/$?~*+\-,;][a-zA-Z0-9]/.test(trimmed)
            ) {
              void this.syncFromPrimaryIfNeeded({
                force: false,
                minIntervalMs: 30_000,
                maxWaitMs: 1200,
              }).catch(() => {});
            }

            // If not a command:
            // 1) Run passive folder hooks FIRST (so .antilink / .antibadword / .antisticker / .antispam delete or kick
            //    prohibited links/messages BEFORE Auto-TikTok or Auto-Social-DL can auto-download them!).
            // 2) Check VIP Auto-TikTok HD No-Watermark downloader & Auto-Social Downloader (.autodl).
            if (!isCommand) {
              const handledByPassiveHook = await runPassiveFolderHooks({
                sock,
                msg,
                remoteJid,
                senderJid,
                senderName,
                ownerPhone: cleanOverridePhone || this.phoneNumber || undefined,
                prefix: configuredPrefix,
                botName: effectiveBotName,
                ownerName: effectiveOwnerName,
                rawText,
                allowInteractiveHooks,
                onMessageSent: (sentId: string) => {
                  this.botSentMessageIds.add(sentId);
                },
              });
              if (handledByPassiveHook) {
                return;
              }

              const extMsg =
                msg.message?.extendedTextMessage ||
                msg.message?.ephemeralMessage?.message?.extendedTextMessage ||
                msg.message?.viewOnceMessage?.message?.extendedTextMessage;
              const tiktokUrl =
                extractTikTokUrl(rawText) ||
                extractTikTokUrl(extMsg?.canonicalUrl) ||
                extractTikTokUrl(extMsg?.matchedText);
              if (tiktokUrl && shouldAutoDownloadTikTokLink(sessionPrefs, remoteJid)) {
                let yieldToSenderAutoTt = false;
                if (
                  routing.reason === 'yield_to_sender_live_session' &&
                  routing.matchedOtherSessionKey
                ) {
                  const otherPrefs = botDb.getSessionFeaturePrefs(routing.matchedOtherSessionKey);
                  if (shouldAutoDownloadTikTokLink(otherPrefs, remoteJid)) {
                    yieldToSenderAutoTt = true;
                  }
                }

                if (!yieldToSenderAutoTt) {
                  const alreadyClaimed = Boolean(msgId && this.claimedAutoTiktokIds.has(msgId));
                  if (!alreadyClaimed) {
                    if (msgId) {
                      this.claimedAutoTiktokIds.add(msgId);
                      if (this.claimedAutoTiktokIds.size > 500) {
                        const oldestClaim = this.claimedAutoTiktokIds.values().next().value;
                        if (oldestClaim) this.claimedAutoTiktokIds.delete(oldestClaim);
                      }
                    }
                    void this.handleAutoTikTokDownload({
                      sock,
                      msg,
                      remoteJid,
                      tiktokUrl,
                      effectiveBotName,
                      configuredPrefix,
                      senderName,
                      sessionPhone: activeSessionPhone,
                    });
                  }
                }
              } else {
                // Check VIP Auto-Social Downloader (.autodl) for Instagram Reels/Posts, Facebook Videos & YouTube Shorts
                const socialMatch =
                  extractSocialMediaUrl(rawText) ||
                  extractSocialMediaUrl(extMsg?.canonicalUrl) ||
                  extractSocialMediaUrl(extMsg?.matchedText);
                if (socialMatch && shouldAutoDownloadSocial(sessionPrefs, remoteJid)) {
                  let yieldToSenderAutoDl = false;
                  if (
                    routing.reason === 'yield_to_sender_live_session' &&
                    routing.matchedOtherSessionKey
                  ) {
                    const otherPrefs = botDb.getSessionFeaturePrefs(routing.matchedOtherSessionKey);
                    if (shouldAutoDownloadSocial(otherPrefs, remoteJid)) {
                      yieldToSenderAutoDl = true;
                    }
                  }

                  if (!yieldToSenderAutoDl) {
                    const alreadyClaimed = Boolean(msgId && this.claimedAutoDlIds.has(msgId));
                    if (!alreadyClaimed) {
                      if (msgId) {
                        this.claimedAutoDlIds.add(msgId);
                        if (this.claimedAutoDlIds.size > 500) {
                          const oldestClaim = this.claimedAutoDlIds.values().next().value;
                          if (oldestClaim) this.claimedAutoDlIds.delete(oldestClaim);
                        }
                      }
                      void this.handleAutoSocialDownload({
                        sock,
                        msg,
                        remoteJid,
                        socialMatch,
                        effectiveBotName,
                        configuredPrefix,
                        senderName,
                        sessionPhone: activeSessionPhone,
                      });
                    }
                  }
                }
              }

              if (
                !msg.key?.fromMe &&
                !preParsedEdit?.isEdit &&
                !msg.message?.protocolMessage &&
                !msg.message?.reactionMessage &&
                !(msgId && this.botSentMessageIds.has(msgId))
              ) {
                const matchedRule = findMatchingAutoReplyRule(sessionPrefs, rawText, remoteJid, false);
                if (matchedRule) {
                  const arCooldownKey = `${sessionKey}:${remoteJid}:${matchedRule.trigger.toLowerCase()}`;
                  const nowTs = Date.now();
                  const lastSentAt = this.autoReplyCooldowns.get(arCooldownKey) || 0;
                  if (nowTs - lastSentAt >= 8000) {
                    this.autoReplyCooldowns.set(arCooldownKey, nowTs);
                    if (this.autoReplyCooldowns.size > 600) {
                      const oldest = this.autoReplyCooldowns.keys().next().value;
                      if (oldest) this.autoReplyCooldowns.delete(oldest);
                    }
                    try {
                      const sentAr = await sock.sendMessage(
                        remoteJid,
                        { text: matchedRule.response },
                        { quoted: msg }
                      );
                      this.recordBotSentId(sentAr?.key?.id);
                      this.addLog(
                        `🤖 Auto-Reply matched "${matchedRule.trigger}" in ${remoteJid}`,
                        'info'
                      );
                    } catch (arErr: any) {
                      this.addLog(`Auto-Reply warning: ${arErr?.message || arErr}`, 'warn');
                    }
                  }
                }
              }

              return;
            }

            // Multi-Session Ownership + Public / Private Mode Gate:
            // - Connected user's OWN session always executes their command (in Public & Private mode).
            // - If sender is ANOTHER live connected user on this server, this session cleanly yields
            //   so only the sender's own bot responds (zero confusion, zero Private-mode drops).
            // - For third-party users in shared groups where multiple Public bots are present,
            //   claim msgId atomically AFTER passing mode+prefix checks so only ONE bot replies.
            if (!routing.shouldHandle) {
              return;
            }
            if (routing.reason === 'public_third_party_allowed' && remoteJid.endsWith('@g.us')) {
              const parsedCmdToken = trimmed.toLowerCase().startsWith(configuredPrefix.toLowerCase())
                ? trimmed.slice(configuredPrefix.length).trim().split(/\s+/)[0].toLowerCase()
                : '';
              if (parsedCmdToken && isGroupAdminProtectedCommand(parsedCmdToken)) {
                const botAdminHere = await isBotGroupAdmin(
                  sock,
                  remoteJid,
                  cleanOverridePhone || this.phoneNumber || undefined
                );
                if (!botAdminHere) {
                  return;
                }
              }
            }
            if (routing.reason === 'public_third_party_allowed' && msgId) {
              const claimKey = buildPublicCommandClaimKey(sessionKey, msgId);
              if (this.claimedPublicCommandIds.has(claimKey)) {
                return;
              }
              this.claimedPublicCommandIds.add(claimKey);
              if (this.claimedPublicCommandIds.size > 500) {
                const oldestClaim = this.claimedPublicCommandIds.values().next().value;
                if (oldestClaim) this.claimedPublicCommandIds.delete(oldestClaim);
              }
            }

            // Trigger background Primary config refresh on Worker nodes WITHOUT blocking command execution (0ms latency!)
            if (hasConfiguredPrimary) {
              void this.syncFromPrimaryIfNeeded({
                force: false,
                minIntervalMs: 30_000,
                maxWaitMs: 1200,
              }).catch(() => {});
            }

            const cmdName = trimmed.split(/\s+/)[0];
            const chatDisplay = remoteJid.endsWith('@g.us')
              ? '[Group Chat]'
              : remoteJid.replace('@s.whatsapp.net', '');

            // Handle .mode / .private / .public / .self directly (owner-only switch)
            const modeCmd = parseModeCommand(rawText, configuredPrefix);
            if (modeCmd.matched) {
              let replyText = '';

              if (!isSessionOwner) {
                replyText = '⛔ Only the connected bot owner can switch between *Private* and *Public* mode.';
              } else if (modeCmd.action === 'status') {
                replyText = formatModeStatusMessage(activeBotMode, configuredPrefix, effectiveBotName);
              } else if (modeCmd.action === 'invalid') {
                replyText = `❌ Invalid mode: *${modeCmd.invalidArg}*\n\n${formatModeStatusMessage(
                  activeBotMode,
                  configuredPrefix,
                  effectiveBotName
                )}`;
              } else if (modeCmd.action === 'set' && modeCmd.targetMode) {
                const alreadyActive = activeBotMode === modeCmd.targetMode;
                botDb.setSessionBotMode(activeSessionPhone, modeCmd.targetMode, isPrimarySession);
                this.scheduleSettingsVaultSync(500);
                this.scheduleCloudVaultSync(1500, true);
                this.scheduleWorkerVaultPushToPrimary(1500);
                replyText = formatModeChangedMessage(
                  modeCmd.targetMode,
                  alreadyActive,
                  configuredPrefix,
                  effectiveBotName
                );
                this.addLog(
                  `Bot mode for +${activeSessionPhone || 'primary'} set to ${modeCmd.targetMode.toUpperCase()} by ${senderName}`,
                  'success'
                );
              }

              if (replyText) {
                try {
                  let modeCtx: any = undefined;
                  if (tenantBrand?.channelForwardingEnabled && (tenantBrand.channelUrl || tenantBrand.channelJid)) {
                    let resolvedJid = normalizeNewsletterJid(tenantBrand.channelJid);
                    let resolvedName = tenantBrand.channelName || effectiveBotName;
                    if ((!resolvedJid || !resolvedJid.endsWith('@newsletter')) && tenantBrand.channelUrl) {
                      const resolved = await this.ensureTenantChannelResolved(sock, tenantBrand, 1800).catch(() => null);
                      if (resolved?.channelJid) {
                        resolvedJid = resolved.channelJid;
                        resolvedName = resolved.channelName || resolvedName;
                      }
                    }
                    modeCtx = this.buildBrandForwardContextInfo({
                      channelJid: resolvedJid,
                      channelName: resolvedName,
                      channelUrl: tenantBrand.channelUrl,
                      botName: effectiveBotName,
                    });
                  }
                  const sent = await sock.sendMessage(
                    remoteJid,
                    { text: replyText, ...(modeCtx ? { contextInfo: modeCtx } : {}) },
                    { quoted: msg }
                  );
                  if (sent?.key?.id) this.botSentMessageIds.add(sent.key.id);
                  this.executedCommandsCount++;
                } catch {}
              }
              return;
            }

            // Handle per-session automation, protection, status saver, presence, and branding commands
            if (featureCmd.matched) {
              await this.handleSessionFeatureCommand({
                sock,
                msg,
                remoteJid,
                senderName,
                activeSessionPhone,
                isPrimarySession,
                isSessionOwner,
                activeBotMode,
                sessionPrefs,
                effectivePrefix: configuredPrefix,
                effectiveBotName,
                effectiveOwnerName,
                tenantBrand,
                parsed: featureCmd,
              });
              return;
            }

            if (pendingPairModeReply || isPairCommand(rawText, configuredPrefix)) {
              const pairCommandText = pendingPairModeReply
                ? `${configuredPrefix}pair ${pendingPairModeReply}`
                : rawText;
              await this.handleWhatsAppPairCommand(
                sock,
                remoteJid,
                msg,
                pairCommandText,
                configuredPrefix,
                senderName,
                chatDisplay,
                sessionPhoneOverride || this.phoneNumber || 'primary',
                senderJid
              );
              return;
            }

            // Route manual social download commands (.tiktok/.tt, .ig/.insta/.reels, .fb/.facebook, .yt/.ytv/.ytmp4/.shorts)
            // straight through the verified native-delivery HD downloader pipeline!
            const preBareCmd = cmdName.toLowerCase().startsWith(configuredPrefix.toLowerCase())
              ? cmdName.slice(configuredPrefix.length).toLowerCase()
              : cmdName.toLowerCase();
            if (
              preBareCmd === 'tiktok' ||
              preBareCmd === 'tt' ||
              preBareCmd === 'ttdl' ||
              preBareCmd === 'tiktokdl'
            ) {
              const quotedInner =
                msg.message?.extendedTextMessage?.contextInfo?.quotedMessage ||
                msg.message?.ephemeralMessage?.message?.extendedTextMessage?.contextInfo?.quotedMessage;
              const quotedText = quotedInner ? extractMessageContentText(quotedInner) : '';
              const manualTiktokUrl = extractTikTokUrl(rawText) || extractTikTokUrl(quotedText);
              if (manualTiktokUrl) {
                await this.handleAutoTikTokDownload({
                  sock,
                  msg,
                  remoteJid,
                  tiktokUrl: manualTiktokUrl,
                  effectiveBotName,
                  configuredPrefix,
                  senderName,
                  sessionPhone: activeSessionPhone,
                  notifyOnError: true,
                });
                return;
              }
            } else if (
              preBareCmd === 'ig' ||
              preBareCmd === 'insta' ||
              preBareCmd === 'instagram' ||
              preBareCmd === 'igdl' ||
              preBareCmd === 'reels' ||
              preBareCmd === 'fb' ||
              preBareCmd === 'facebook' ||
              preBareCmd === 'fbdl' ||
              preBareCmd === 'facebookdl' ||
              preBareCmd === 'yt' ||
              preBareCmd === 'ytv' ||
              preBareCmd === 'ytmp4' ||
              preBareCmd === 'shorts'
            ) {
              const quotedInner =
                msg.message?.extendedTextMessage?.contextInfo?.quotedMessage ||
                msg.message?.ephemeralMessage?.message?.extendedTextMessage?.contextInfo?.quotedMessage;
              const quotedText = quotedInner ? extractMessageContentText(quotedInner) : '';
              const manualSocialMatch =
                extractSocialMediaUrl(rawText) || extractSocialMediaUrl(quotedText);
              if (manualSocialMatch) {
                await this.handleAutoSocialDownload({
                  sock,
                  msg,
                  remoteJid,
                  socialMatch: manualSocialMatch,
                  effectiveBotName,
                  configuredPrefix,
                  senderName,
                  sessionPhone: activeSessionPhone,
                  notifyOnError: true,
                });
                return;
              }
            }

            // Warm official WhatsApp Channel @newsletter JID asynchronously in the background (0ms wait!)
            try {
              if (tenantBrand) {
                if (
                  tenantBrand.channelForwardingEnabled &&
                  tenantBrand.channelUrl &&
                  (!tenantBrand.channelJid || !tenantBrand.channelJid.endsWith('@newsletter'))
                ) {
                  void this.ensureTenantChannelResolved(sock, tenantBrand, 2500).catch(() => {});
                }
              } else {
                const preSettings = botDb.getSettings();
                const preChannelJid = normalizeNewsletterJid(preSettings.menu_forward_channel_jid);
                if (
                  preSettings.menu_forward_channel_enabled !== 'false' &&
                  (!preChannelJid || preChannelJid === '120363403978278535@newsletter')
                ) {
                  void this.ensureForwardChannelResolved(sock, 2500).catch(() => {});
                }
              }
            } catch {}

            // Route command through the command parser (.menu / .swipemenu + dynamic plugins)
            const runCommandInvocation = async () =>
              await withTimeout(
                Promise.resolve(
                  handleCommand(rawText, {
                    senderName,
                    isWhatsappConnected: true,
                    startTime: this.processStartTime,
                    sock,
                    rawMessage: msg,
                    remoteJid,
                    senderJid,
                    ownerPhone: cleanOverridePhone || this.phoneNumber || undefined,
                    prefixOverride: configuredPrefix,
                    botNameOverride: effectiveBotName,
                    ownerNameOverride: effectiveOwnerName,
                    onMessageSent: (sentId: string) => {
                      this.botSentMessageIds.add(sentId);
                      if (this.botSentMessageIds.size > 500) {
                        const oldest = this.botSentMessageIds.values().next().value;
                        if (oldest) this.botSentMessageIds.delete(oldest);
                      }
                      this.executedCommandsCount++;
                      this.addLog(
                        `⚡ Executed "${cmdName}" for ${senderName} in ${chatDisplay}`,
                        'success'
                      );
                    },
                  })
                ),
                50_000,
                `⏱️ Command *${cmdName}* timed out. Please try again.`
              ).catch((err: any) => `⚠️ ${err?.message || 'Command timed out.'}`);

            let responseText = await runCommandInvocation();

            if (
              hasConfiguredPrimary &&
              typeof responseText === 'string' &&
              /not recognized|is disabled/i.test(responseText)
            ) {
              const refreshedOnMiss = await this.syncFromPrimaryIfNeeded({
                force: true,
                minIntervalMs: 5000,
                maxWaitMs: 900,
              });
              if (refreshedOnMiss) {
                const updatedSettings = botDb.getSettings();
                configuredPrefix = sessionPrefs.customPrefix || updatedSettings.prefix || '.';
                effectiveBotName =
                  sessionPrefs.customBotName ||
                  tenantBrand?.botName ||
                  updatedSettings.bot_name ||
                  'MR ALI MD';
                effectiveOwnerName =
                  sessionPrefs.customOwnerName ||
                  tenantBrand?.ownerName ||
                  updatedSettings.owner_name ||
                  'ALI-MD Owner';
                responseText = await runCommandInvocation();
              }
            }

            if (!responseText) return;

            this.executedCommandsCount++;

            this.addLog(
              `⚡ Executed "${cmdName}" for ${senderName} in ${chatDisplay}`,
              'success'
            );

            const isMenu = isMenuCommand(rawText, configuredPrefix);
            const isSwipeCarousel = isSwipeCarouselCommand(rawText, configuredPrefix);
            const matchedSubmenuSection = resolveSectionFromMenuQuery(rawText, configuredPrefix);
            const bareCommandName = cmdName.toLowerCase().startsWith(configuredPrefix.toLowerCase())
              ? cmdName.slice(configuredPrefix.length).toLowerCase()
              : cmdName.toLowerCase();
            const matchedCatalogSpec = findFeiCommand(bareCommandName);
            const currentSettings = botDb.getSettings();
            const menuImageEnabled = tenantBrand
              ? Boolean(tenantBrand.logoUrl) || currentSettings.menu_image_enabled !== 'false'
              : currentSettings.menu_image_enabled !== 'false';
            const menuImageUrl = (
              tenantBrand
                ? tenantBrand.logoUrl || DEFAULT_MENU_IMAGE_URL
                : currentSettings.menu_image_url || DEFAULT_MENU_IMAGE_URL
            ).trim();
            const menuImageCacheKey = this.getMenuImageCacheKey(menuImageUrl);

            // Official Channel / Newsletter Forwarding context
            const forwardChannelEnabled = tenantBrand
              ? Boolean(
                  tenantBrand.channelForwardingEnabled &&
                    (tenantBrand.channelUrl || tenantBrand.channelJid)
                )
              : currentSettings.menu_forward_channel_enabled !== 'false';
            const allowChannelForwardForReply =
              forwardChannelEnabled &&
              (isMenu ||
                isSwipeCarousel ||
                Boolean(matchedSubmenuSection) ||
                shouldForwardCommandReply(
                  bareCommandName,
                  matchedCatalogSpec?.sectionKey,
                  Boolean(tenantBrand)
                ));

            let channelJid = (
              (tenantBrand ? tenantBrand.channelJid : currentSettings.menu_forward_channel_jid) || ''
            ).trim();
            if (channelJid === '120363403978278535@newsletter') {
              channelJid = '';
            }
            let channelName = (
              (tenantBrand
                ? tenantBrand.channelName || tenantBrand.botName
                : currentSettings.menu_forward_channel_name || currentSettings.bot_name) ||
              effectiveBotName ||
              'Official WhatsApp Channel'
            ).trim();

            const effectiveChannelUrl = tenantBrand
              ? (tenantBrand.channelUrl || '').trim()
              : this.getPrimaryChannelUrl();

            // 0ms synchronous cache fallback from bot_auto_joins so we never block .menu on network IQ queries
            if (!tenantBrand && (!channelJid || !channelJid.endsWith('@newsletter'))) {
              try {
                const parsedPrimary = parseAutoJoinLink(effectiveChannelUrl);
                const autoJoinMatch = botDb.getAutoJoins().find((j) => {
                  const jid = normalizeNewsletterJid(j.resolved_jid);
                  if (j.type !== 'channel' || !jid || jid === '120363403978278535@newsletter') {
                    return false;
                  }
                  return parsedPrimary.inviteCode ? j.invite_code === parsedPrimary.inviteCode : true;
                });
                const cachedJid = normalizeNewsletterJid(autoJoinMatch?.resolved_jid);
                if (cachedJid) {
                  channelJid = cachedJid;
                }
              } catch {}
            }

            // Never block reply on channel JID resolution — resolve in background if not cached yet
            if (tenantBrand) {
              if (
                allowChannelForwardForReply &&
                tenantBrand.channelUrl &&
                (!channelJid || !channelJid.endsWith('@newsletter'))
              ) {
                void this.ensureTenantChannelResolved(sock, tenantBrand, 2500).catch(() => {});
              }
            } else if (
              allowChannelForwardForReply &&
              (!channelJid || !channelJid.endsWith('@newsletter'))
            ) {
              void this.ensureForwardChannelResolved(sock, 2500).catch(() => {});
            }

            if (tenantBrand) {
              const replyBrandCfg = buildTenantBrandConfig(
                currentSettings,
                { ...tenantBrand, channelJid, channelName, channelUrl: effectiveChannelUrl },
                sessionPrefs
              );
              responseText = sanitizeBrandText(responseText, replyBrandCfg, {
                preserveChannelData: shouldPreserveChannelData(bareCommandName),
              });
            }

            // Explicitly set linkPreview: null so Baileys never blocks 3s+ scraping URLs via getUrlInfo
            let messagePayload: any = { text: responseText, linkPreview: null };
            let hasImageAttachment = false;

            // Extract mentions from responseText if present
            const mentionMatches = Array.from(responseText.matchAll(/@(\d{7,16})/g)).map(
              (m) => `${m[1]}@s.whatsapp.net`
            );

            // Attach official channel forwarding ONLY on allowed replies
            let contextInfo: any = undefined;
            if (allowChannelForwardForReply) {
              contextInfo = this.buildBrandForwardContextInfo({
                channelJid,
                channelName,
                channelUrl: effectiveChannelUrl,
                botName: effectiveBotName,
              });
            }

            if (mentionMatches.length > 0) {
              contextInfo = contextInfo || {};
              contextInfo.mentionedJid = mentionMatches;
              messagePayload.mentions = mentionMatches;
            }

            if (contextInfo) {
              messagePayload.contextInfo = contextInfo;
            }

            if (tenantBrand) {
              const payloadBrandCfg = buildTenantBrandConfig(
                currentSettings,
                { ...tenantBrand, channelJid, channelName, channelUrl: effectiveChannelUrl },
                sessionPrefs
              );
              messagePayload = sanitizeOutgoingPayload(messagePayload, payloadBrandCfg, {
                allowChannelForward: allowChannelForwardForReply,
                preserveChannelData: shouldPreserveChannelData(bareCommandName),
              });
            }

            // Reply to the same chat
            let deliveredReply = false;
            try {
              let sent: any = null;

              if (matchedSubmenuSection) {
                // User clicked a category card button ("⚡ Open <Category>") or sent ".menu <1..10|name>":
                // Show clean structured category menu with Switch Category selector, Swipe Menu, All Menu & WA Channel buttons!
                const imageBuffer = menuImageEnabled && menuImageUrl ? await resolveImageBuffer(menuImageUrl) : null;
                hasImageAttachment = Boolean(imageBuffer && imageBuffer.length > 0);
                const waChannelUrl = effectiveChannelUrl;
                const { FEI_MENU_SECTIONS, FEI_COMMANDS_CATALOG } = await import('../bot/commandCatalog.ts');

                const switchRows = FEI_MENU_SECTIONS.map((sec, idx) => {
                  const count = FEI_COMMANDS_CATALOG.filter((c) => c.sectionKey === sec.key).length;
                  return {
                    header: `${sec.icon} ${sec.key} — ${sec.title} (${count})`,
                    title: `Open ${sec.key} (${count} Cmds)`,
                    description: sec.description,
                    id: `${configuredPrefix}menu ${idx + 1}`,
                  };
                });

                const sectionButtons: Array<{
                  name: 'quick_reply' | 'cta_url' | 'single_select';
                  buttonParamsJson: string;
                }> = [
                  {
                    name: 'single_select',
                    buttonParamsJson: JSON.stringify({
                      title: '📂 Switch Category',
                      sections: [
                        {
                          title: '📂 All 10 VIP Categories',
                          highlight_label: 'Categories',
                          rows: switchRows,
                        },
                      ],
                    }),
                  },
                  {
                    name: 'quick_reply',
                    buttonParamsJson: JSON.stringify({
                      display_text: '🎠 Swipe Menu',
                      id: `${configuredPrefix}swipemenu`,
                    }),
                  },
                  {
                    name: 'quick_reply',
                    buttonParamsJson: JSON.stringify({
                      display_text: '📚 All Menu',
                      id: `${configuredPrefix}menu`,
                    }),
                  },
                  ...(waChannelUrl
                    ? [
                        {
                          name: 'cta_url' as const,
                          buttonParamsJson: JSON.stringify({
                            display_text: '🟢 WA Channel',
                            url: waChannelUrl,
                            merchant_url: waChannelUrl,
                          }),
                        },
                      ]
                    : []),
                ];

                const interactiveSectionMsg = await this.sendInteractiveMessage(sock, remoteJid, {
                  bodyText: responseText,
                  title: `📂 ${matchedSubmenuSection.toUpperCase()} MENU`,
                  footer: `✦ ${effectiveBotName} • ${configuredPrefix}menu <cmd> for help`,
                  imageBuffer: responseText.length <= 3600 ? imageBuffer : null,
                  imageCacheKey: menuImageCacheKey,
                  buttons: sectionButtons,
                  contextInfo,
                  quoted: msg,
                });

                if (interactiveSectionMsg?.key?.id) {
                  sent = interactiveSectionMsg;
                } else if (imageBuffer && imageBuffer.length > 0 && responseText.length <= 3600) {
                  sent = await this.sendCachedBannerReply(sock, remoteJid, {
                    imageBuffer,
                    cacheKey: menuImageCacheKey,
                    caption: responseText,
                    contextInfo,
                    quoted: msg,
                  });
                } else {
                  sent = await sock.sendMessage(remoteJid, messagePayload, { quoted: msg });
                }
              } else if (isSwipeCarousel) {
                // User clicked the "🎠 Swipe Card Menu" button: show ONLY the 10-card swipeable Carousel!
                const imageBuffer = menuImageEnabled && menuImageUrl ? await resolveImageBuffer(menuImageUrl) : null;
                hasImageAttachment = Boolean(imageBuffer && imageBuffer.length > 0);
                const carouselSent = await this.sendMenuCarouselMessage(sock, remoteJid, {
                  botName: effectiveBotName,
                  ownerName: effectiveOwnerName,
                  prefix: configuredPrefix,
                  imageBuffer,
                  imageCacheKey: menuImageCacheKey,
                  channelUrl: effectiveChannelUrl,
                  isTenantBrand: Boolean(tenantBrand),
                  contextInfo,
                  quoted: msg,
                });

                if (carouselSent?.key?.id) {
                  sent = carouselSent;
                } else if (imageBuffer && imageBuffer.length > 0) {
                  sent = await this.sendCachedBannerReply(sock, remoteJid, {
                    imageBuffer,
                    cacheKey: menuImageCacheKey,
                    caption: responseText,
                    contextInfo,
                    quoted: msg,
                  });
                } else {
                  sent = await sock.sendMessage(remoteJid, messagePayload, { quoted: msg });
                }
              } else if (isMenuOverviewQuery(rawText, configuredPrefix)) {
                // User typed .menu: send interactive greeting card with menu image banner (and guaranteed image fallback)
                const imageBuffer = menuImageEnabled && menuImageUrl ? await resolveImageBuffer(menuImageUrl) : null;
                hasImageAttachment = Boolean(imageBuffer && imageBuffer.length > 0);
                const waChannelUrl = effectiveChannelUrl;
                const { FEI_MENU_SECTIONS, FEI_COMMANDS_CATALOG } = await import('../bot/commandCatalog.ts');

                const categoryRows = FEI_MENU_SECTIONS.map((sec, idx) => {
                  const count = FEI_COMMANDS_CATALOG.filter((c) => c.sectionKey === sec.key).length;
                  return {
                    header: `${sec.icon} ${sec.key} — ${sec.title} (${count})`,
                    title: `Open ${sec.key} (${count} Cmds)`,
                    description: sec.description,
                    id: `${configuredPrefix}menu ${idx + 1}`,
                  };
                });

                const listSections: Array<{
                  title: string;
                  highlight_label?: string;
                  rows: typeof categoryRows;
                }> = [];
                for (let i = 0; i < categoryRows.length; i += 10) {
                  const chunkIndex = Math.floor(i / 10) + 1;
                  const totalChunks = Math.ceil(categoryRows.length / 10);
                  listSections.push({
                    title: totalChunks > 1 ? `📂 Categories (${chunkIndex}/${totalChunks})` : '📂 All 10 VIP Categories',
                    ...(i === 0 ? { highlight_label: 'VIP Menu' } : {}),
                    rows: categoryRows.slice(i, i + 10),
                  });
                }

                const enabledCustomCmds = botDb.getEnabledCommands().filter((c) => c.enabled !== 0);
                if (enabledCustomCmds.length > 0) {
                  listSections.push({
                    title: `📦 CUSTOM COMMANDS (${enabledCustomCmds.length} Added)`,
                    highlight_label: 'Custom',
                    rows: [
                      {
                        header: '📦 Custom Commands',
                        title: 'Open Custom Commands',
                        description: 'View all custom commands added from the Admin Panel.',
                        id: `${configuredPrefix}menu custom`,
                      },
                    ],
                  });
                }

                const interactiveButtons: Array<{
                  name: 'quick_reply' | 'cta_url' | 'single_select';
                  buttonParamsJson: string;
                }> = [
                  {
                    name: 'single_select',
                    buttonParamsJson: JSON.stringify({
                      title: `📂 Browse ${FEI_MENU_SECTIONS.length} Categories`,
                      sections: listSections,
                    }),
                  },
                  {
                    name: 'quick_reply',
                    buttonParamsJson: JSON.stringify({
                      display_text: '🎠 Swipe Card Menu',
                      id: `${configuredPrefix}swipemenu`,
                    }),
                  },
                  {
                    name: 'quick_reply',
                    buttonParamsJson: JSON.stringify({
                      display_text: '🔗 Pair New Number',
                      id: `${configuredPrefix}pair`,
                    }),
                  },
                  ...(waChannelUrl
                    ? [
                        {
                          name: 'cta_url' as const,
                          buttonParamsJson: JSON.stringify({
                            display_text: '🟢 WA Channel',
                            url: waChannelUrl,
                            merchant_url: waChannelUrl,
                          }),
                        },
                      ]
                    : []),
                ];

                const interactiveGreetingSent = await this.sendInteractiveMessage(sock, remoteJid, {
                  bodyText: responseText,
                  title: `✦ ${effectiveBotName} ✦`,
                  footer: `✦ Powered by ${effectiveOwnerName}`,
                  imageBuffer,
                  imageCacheKey: menuImageCacheKey,
                  buttons: interactiveButtons,
                  contextInfo,
                  quoted: msg,
                });

                if (interactiveGreetingSent?.key?.id) {
                  sent = interactiveGreetingSent;
                } else if (imageBuffer && imageBuffer.length > 0) {
                  sent = await this.sendCachedBannerReply(sock, remoteJid, {
                    imageBuffer,
                    cacheKey: menuImageCacheKey,
                    caption: responseText,
                    contextInfo,
                    quoted: msg,
                  });
                } else {
                  sent = await sock.sendMessage(remoteJid, messagePayload, { quoted: msg });
                }
              } else if (isMenu && responseText.includes('\n\n---\n\n')) {
                const chunks = responseText.split('\n\n---\n\n').map((c) => c.trim()).filter(Boolean);
                const firstImg = menuImageEnabled && menuImageUrl ? await resolveImageBuffer(menuImageUrl) : null;
                hasImageAttachment = Boolean(firstImg && firstImg.length > 0);
                for (let ci = 0; ci < chunks.length; ci++) {
                  const chunkText = chunks[ci];
                  if (ci === 0 && firstImg && firstImg.length > 0 && chunkText.length <= 3500) {
                    const firstSent = await this.sendCachedBannerReply(sock, remoteJid, {
                      imageBuffer: firstImg,
                      cacheKey: menuImageCacheKey,
                      caption: chunkText,
                      contextInfo,
                      quoted: msg,
                    });
                    if (firstSent?.key?.id) {
                      sent = firstSent;
                      this.botSentMessageIds.add(firstSent.key.id);
                    }
                  } else {
                    const partSent = await sock.sendMessage(
                      remoteJid,
                      { text: chunkText, ...(ci === 0 && contextInfo ? { contextInfo } : {}) },
                      ci === 0 ? { quoted: msg } : undefined
                    );
                    if (partSent?.key?.id) {
                      if (!sent) sent = partSent;
                      this.botSentMessageIds.add(partSent.key.id);
                    }
                  }
                }
              } else {
                // All other commands (.ping, .ram, .runtime, .owner, .info, .support, custom commands, etc.):
                // Never attach the banner picture to unknown-command, disabled, timeout, or error replies.
                const allowBannerForReply = shouldAttachBannerToCommandReply(responseText);
                // ONLY use cached CDN banner image if it is ALREADY warm in preparedMediaCache (0ms instant send!).
                // If not warm yet, warm it in the background and send the text reply immediately with zero delay!
                const warmEntry = this.preparedMediaCache.get(sock);
                const isBannerAlreadyWarm = Boolean(
                  allowBannerForReply &&
                    menuImageEnabled &&
                    menuImageUrl &&
                    warmEntry &&
                    warmEntry.cacheKey === `${menuImageCacheVersion}:${menuImageCacheKey}` &&
                    Date.now() - warmEntry.cachedAt < 4.5 * 60 * 1000
                );

                if (allowBannerForReply && menuImageEnabled && menuImageUrl && !isBannerAlreadyWarm) {
                  void resolveImageBuffer(menuImageUrl)
                    .then((buf) => {
                      if (buf && buf.length > 0) {
                        return this.getOrPrepareImageMessage(sock, buf, menuImageCacheKey);
                      }
                    })
                    .catch(() => {});
                }

                const cmdImageBuffer =
                  allowBannerForReply && isBannerAlreadyWarm && menuImageUrl
                    ? await resolveImageBuffer(menuImageUrl)
                    : null;
                hasImageAttachment = Boolean(cmdImageBuffer && cmdImageBuffer.length > 0);

                if (cmdImageBuffer && cmdImageBuffer.length > 0 && responseText.length <= 3500) {
                  try {
                    sent = await this.sendCachedBannerReply(sock, remoteJid, {
                      imageBuffer: cmdImageBuffer,
                      cacheKey: menuImageCacheKey,
                      caption: responseText,
                      contextInfo,
                      mentions: mentionMatches,
                      quoted: msg,
                    });
                  } catch {
                    try {
                      sent = await sock.sendMessage(remoteJid, messagePayload, { quoted: msg });
                    } catch {
                      sent = await sock.sendMessage(remoteJid, messagePayload);
                    }
                  }
                } else {
                  try {
                    sent = await sock.sendMessage(
                      remoteJid,
                      messagePayload,
                      { quoted: msg }
                    );
                  } catch {
                    sent = await sock.sendMessage(remoteJid, messagePayload);
                  }
                }
              }

              if (sent?.key?.id) {
                deliveredReply = true;
                this.botSentMessageIds.add(sent.key.id);
                if (this.botSentMessageIds.size > 2000) {
                  const first = this.botSentMessageIds.values().next().value;
                  if (first) this.botSentMessageIds.delete(first);
                }
              }
            } catch (err: any) {
              // Fallback send without quote
              try {
                let sent: any = null;
                if (hasImageAttachment) {
                  try {
                    sent = await sock.sendMessage(remoteJid, messagePayload);
                  } catch {
                    sent = await sock.sendMessage(remoteJid, {
                      text: responseText,
                      linkPreview: null,
                      ...(contextInfo ? { contextInfo } : {}),
                      ...(messagePayload.mentions ? { mentions: messagePayload.mentions } : {}),
                    });
                  }
                } else {
                  sent = await sock.sendMessage(remoteJid, messagePayload);
                }

                if (sent?.key?.id) {
                  deliveredReply = true;
                  this.botSentMessageIds.add(sent.key.id);
                }
              } catch (innerErr: any) {
                this.addLog(`Failed to send command response: ${innerErr.message}`, 'error');
              }
            }

            // Send stylish VIP Google Search & Channel Links follow-up immediately after .menu delivery
            // Uses 0ms cached channel metadata + linkPreview: null (never blocks on MEX/IQ or getUrlInfo scraping!)
            if (deliveredReply && shouldSendMenuGooglePromo(rawText, configuredPrefix)) {
              try {
                const cachedServerMsgId =
                  Number(currentSettings.menu_forward_channel_server_msg_id || 0) || undefined;
                if (tenantBrand) {
                  if (tenantBrand.channelUrl || tenantBrand.channelForwardingEnabled) {
                    const promoChannelJid = channelJid;
                    const promoChannelName = channelName;
                    if (
                      tenantBrand.channelUrl &&
                      (!promoChannelJid || !promoChannelJid.endsWith('@newsletter'))
                    ) {
                      void this.ensureTenantChannelResolved(sock, tenantBrand, 2500).catch(() => {});
                    }
                    const promoPayload: any = buildMenuGooglePromoPayload({
                      botName: effectiveBotName,
                      channelUrl: effectiveChannelUrl,
                      channelJid: promoChannelJid,
                      channelName: promoChannelName,
                      isTenantBrand: true,
                    });
                    const promoSent = await withTimeout(
                      sock.sendMessage(remoteJid, promoPayload),
                      8_000,
                      'Menu Google promo send timed out'
                    );
                    if (promoSent?.key?.id) {
                      this.botSentMessageIds.add(promoSent.key.id);
                    }
                  }
                } else {
                  const promoChannelJid = channelJid;
                  if (!promoChannelJid || !promoChannelJid.endsWith('@newsletter')) {
                    void this.ensureForwardChannelResolved(sock, 2500).catch(() => {});
                  }
                  const promoPayload: any =
                    promoChannelJid && promoChannelJid.endsWith('@newsletter')
                      ? buildMenuGooglePromoPayload({
                          botName: effectiveBotName,
                          channelUrl: effectiveChannelUrl,
                          channelJid: promoChannelJid,
                          channelName,
                          serverMessageId: cachedServerMsgId,
                        })
                      : {
                          text: buildMenuGooglePromoPayload({
                            botName: effectiveBotName,
                            channelUrl: effectiveChannelUrl,
                            channelName,
                          }).text,
                          linkPreview: null,
                          contextInfo: {
                            forwardingScore: 999,
                            isForwarded: true,
                            externalAdReply: {
                              title: channelName,
                              body: effectiveBotName,
                              sourceUrl: effectiveChannelUrl || this.getPrimaryChannelUrl(),
                              mediaType: 1,
                            },
                          },
                        };
                  const promoSent = await withTimeout(
                    sock.sendMessage(remoteJid, promoPayload),
                    8_000,
                    'Menu Google promo send timed out'
                  );
                  if (promoSent?.key?.id) {
                    this.botSentMessageIds.add(promoSent.key.id);
                  }
                }
              } catch (promoErr: any) {
                console.warn(`[menu-google-promo] ${promoErr?.message || promoErr}`);
              }
            }
          } catch (err: any) {
            this.addLog(`Error processing incoming message: ${err.message}`, 'error');
          }
          })();
        }
      });
  }

  private cleanupEphemeralQrSession(): void {
    if (this.ephemeralQrTimer) {
      clearTimeout(this.ephemeralQrTimer);
      this.ephemeralQrTimer = null;
    }
    if (this.ephemeralQrSock) {
      try {
        this.ephemeralQrSock.ev.removeAllListeners('connection.update');
        this.ephemeralQrSock.ev.removeAllListeners('creds.update');
        this.ephemeralQrSock.end(undefined);
      } catch {
        // ignore cleanup error
      }
      this.ephemeralQrSock = null;
    }
    if (this.ephemeralQrDir) {
      try {
        if (fs.existsSync(this.ephemeralQrDir)) {
          fs.rmSync(this.ephemeralQrDir, { recursive: true, force: true });
        }
      } catch {
        // ignore fs cleanup error
      }
      this.ephemeralQrDir = null;
    }
  }

  private cleanupEphemeralPairForPhone(phone: string, deleteDir = true): void {
    const entry = this.activePairSessions.get(phone);
    if (!entry) return;
    this.activePairSessions.delete(phone);
    clearTimeout(entry.timer);
    try {
      entry.sock.ev.removeAllListeners('connection.update');
      entry.sock.ev.removeAllListeners('creds.update');
      entry.sock.end(undefined);
    } catch {}
    if (deleteDir && entry.dir) {
      try {
        if (fs.existsSync(entry.dir)) {
          fs.rmSync(entry.dir, { recursive: true, force: true });
        }
      } catch {}
    }
  }

  private cleanupEphemeralPairSession(): void {
    for (const phone of Array.from(this.activePairSessions.keys())) {
      this.cleanupEphemeralPairForPhone(phone, true);
    }
    if (this.ephemeralPairTimer) {
      clearTimeout(this.ephemeralPairTimer);
      this.ephemeralPairTimer = null;
    }
    if (this.ephemeralPairSock) {
      try {
        this.ephemeralPairSock.ev.removeAllListeners('connection.update');
        this.ephemeralPairSock.ev.removeAllListeners('creds.update');
        this.ephemeralPairSock.end(undefined);
      } catch {
        // ignore cleanup error
      }
      this.ephemeralPairSock = null;
    }
    if (this.ephemeralPairDir) {
      try {
        if (fs.existsSync(this.ephemeralPairDir)) {
          fs.rmSync(this.ephemeralPairDir, { recursive: true, force: true });
        }
      } catch {
        // ignore fs cleanup error
      }
      this.ephemeralPairDir = null;
    }
  }

  /**
   * Reconnects a newly paired or startup-restored secondary session, persists it
   * into durable `data/sessions/<phone>` + SQLite + encrypted Cloud Vault, and
   * automatically recovers from any non-logout disconnects (408/428/440/500/515).
   */
  private async finalizeSecondarySessionAfterPairing(
    tempDir: string,
    fallbackPhone: string,
    sourceLabel: 'QR' | 'Pairing Code',
    options: { isRestore?: boolean } = {}
  ): Promise<void> {
    if (this.isShuttingDown) return;
    const cleanFallback = (fallbackPhone || '').replace(/\D/g, '') || fallbackPhone;
    let activeDir = tempDir;
    try {
      // Promote temporary pairing folder into durable data/sessions/<phone> when phone is known
      if (cleanFallback && /^\d{7,16}$/.test(cleanFallback)) {
        const promoted = this.promoteSecondaryDir(tempDir, cleanFallback);
        if (promoted !== tempDir) {
          try {
            if (fs.existsSync(tempDir) && (tempDir.includes('temp_qr_sessions') || tempDir.includes('temp_pair_sessions'))) {
              fs.rmSync(tempDir, { recursive: true, force: true });
            }
          } catch {}
          activeDir = promoted;
        }
      }

      if (!fs.existsSync(path.join(activeDir, 'creds.json'))) {
        return;
      }

      const authStateDir = activeDir;
      const logger = pino({ level: 'silent' });
      const { state, saveCreds } = await useMultiFileAuthState(authStateDir);
      const waVersion = await this.getLatestWaVersion();

      const credsPhone = state.creds?.me?.id
        ? state.creds.me.id.split(':')[0].split('@')[0].replace(/\D/g, '')
        : '';
      let activePhone = credsPhone || (cleanFallback || '').replace(/\D/g, '') || cleanFallback;
      if (activePhone) {
        applyTenantBindingForPhone(activeDir, activePhone);
        this.secondaryConnectingSince.set(activePhone, {
          startedAt: Date.now(),
          dir: activeDir,
          sourceLabel,
        });
      }
      let secCredsSyncTimer: ReturnType<typeof setTimeout> | null = null;
      let pendingSecCredsSave: Promise<void> = Promise.resolve();
      const mirrorAuthDirToPrimary = (srcDir: string) => {
        try {
          if (!srcDir || path.resolve(srcDir) === path.resolve(this.sessionDir)) return;
          fs.mkdirSync(this.sessionDir, { recursive: true });
          if (fs.existsSync(srcDir)) {
            for (const f of fs.readdirSync(srcDir)) {
              if (f.endsWith('.json')) {
                fs.copyFileSync(path.join(srcDir, f), path.join(this.sessionDir, f));
              }
            }
          }
        } catch {}
      };

      let postConnectDone = false;
      let promotedToPrimary = false;
      const scheduleSecDbSync = (
        force = false,
        syncOptions?: { skipCloudSync?: boolean }
      ) => {
        if (this.isShuttingDown) return;
        if (secCredsSyncTimer) {
          if (!force) return;
          clearTimeout(secCredsSyncTimer);
        }
        secCredsSyncTimer = setTimeout(() => {
          secCredsSyncTimer = null;
          if (activePhone && /^\d{7,16}$/.test(activePhone)) {
            if (promotedToPrimary) {
              mirrorAuthDirToPrimary(authStateDir);
              void this.syncSessionDirToDatabaseAsync(activePhone, this.sessionDir, true, force, syncOptions);
            } else {
              if (path.resolve(authStateDir) !== path.resolve(activeDir)) {
                this.mirrorAuthDirFiles(authStateDir, activeDir);
              }
              void this.syncSessionDirToDatabaseAsync(activePhone, activeDir, false, force, syncOptions);
            }
          }
        }, force ? PAIRING_DB_SYNC_DELAY_MS : 25_000);
        if (secCredsSyncTimer.unref) secCredsSyncTimer.unref();
      };

      const storedSecMode = readCompanionMode(activeDir);
      const secCompanionMode = reconcileCompanionModeWithCredsPlatform(
        storedSecMode,
        (state.creds as any)?.platform
      );
      if (secCompanionMode !== storedSecMode) {
        writeCompanionMode(activeDir, secCompanionMode);
        this.addLog(
          `Aligned companion identity for +${activePhone} to ${describeCompanionMode(secCompanionMode)} (matched WhatsApp platform: ${(state.creds as any)?.platform}).`,
          'info'
        );
      }
      const isFreshSecLoginSync = shouldFireInitQueriesForCreds(state.creds, Boolean(options.isRestore));
      const monitoredSecKeys = createMonitoredSignalKeyStore(state.keys as any, {
        mirrorFiles: () => {
          if (promotedToPrimary) {
            mirrorAuthDirToPrimary(authStateDir);
          } else if (path.resolve(authStateDir) !== path.resolve(activeDir)) {
            this.mirrorAuthDirFiles(authStateDir, activeDir);
          }
        },
        onKeysMutated: () => {
          scheduleSecDbSync(false);
        },
      });
      let secSockRef: WASocket | null = null;
      const liveSock: WASocket = makeWASocket({
        version: waVersion,
        auth: {
          creds: state.creds,
          keys: makeCacheableSignalKeyStore(monitoredSecKeys as any, logger, this.createBoundedSignalKeyCache()),
        },
        logger,
        printQRInTerminal: false,
        browser: getBrowserForCompanionMode(secCompanionMode),
        fireInitQueries: isFreshSecLoginSync,
        syncFullHistory: false,
        shouldSyncHistoryMessage: shouldSyncBotHistoryMessage,
        markOnlineOnConnect: true,
        generateHighQualityLinkPreview: false,
        enableRecentMessageCache: true,
        enableAutoSessionRecreation: true,
        connectTimeoutMs: 45000,
        defaultQueryTimeoutMs: 45000,
        keepAliveIntervalMs: 15000,
        msgRetryCounterCache: this.createBoundedMsgRetryCache(),
        userDevicesCache: this.baileysUserDevicesCache,
        placeholderResendCache: this.createBoundedPlaceholderResendCache(),
        callOfferCache: this.baileysCallOfferCache,
        cachedGroupMetadata: async (jid: string) =>
          (await getCachedGroupMetadata(secSockRef, jid).catch(() => undefined)) || undefined,
        getMessage: async (key: any) => getBaileysMessageForRetry(key),
      });
      secSockRef = liveSock;
      const finalizePhoneKey = String(activePhone || cleanFallback || '').replace(/\D/g, '') || activePhone;
      const myFinalizeGen = (this.secondaryFinalizeGen.get(finalizePhoneKey) || 0) + 1;
      if (finalizePhoneKey) {
        this.secondaryFinalizeGen.set(finalizePhoneKey, myFinalizeGen);
        const prevConnectingSock = this.secondaryFinalizeSock.get(finalizePhoneKey);
        if (prevConnectingSock && prevConnectingSock !== liveSock) {
          try {
            prevConnectingSock.ev.removeAllListeners('connection.update');
            prevConnectingSock.ev.removeAllListeners('creds.update');
            prevConnectingSock.ev.removeAllListeners('messages.upsert');
            prevConnectingSock.end(undefined);
          } catch {}
        }
        this.secondaryFinalizeSock.set(finalizePhoneKey, liveSock);
      }
      const isSupersededFinalize = () =>
        Boolean(finalizePhoneKey && this.secondaryFinalizeGen.get(finalizePhoneKey) !== myFinalizeGen);

      (liveSock as any).__isAndroidCompanion = isAndroidCompanionMode(secCompanionMode);
      this.attachOutgoingRetryCache(liveSock);
      if (isFreshSecLoginSync) {
        this.attachInitialLoginSyncCompletion(liveSock, state.creds);
      }

      if (options.isRestore && activePhone) {
        this.markSessionRestoredForBootGrace(activePhone);
      }

      liveSock.ev.on('creds.update', () => {
        pendingSecCredsSave = pendingSecCredsSave
          .then(async () => {
            await saveCreds();
            if (promotedToPrimary) {
              mirrorAuthDirToPrimary(authStateDir);
            } else if (path.resolve(authStateDir) !== path.resolve(activeDir)) {
              try {
                fs.mkdirSync(activeDir, { recursive: true });
                for (const f of fs.readdirSync(authStateDir)) {
                  if (f.endsWith('.json')) {
                    fs.copyFileSync(path.join(authStateDir, f), path.join(activeDir, f));
                  }
                }
              } catch {}
            }
            scheduleSecDbSync(false);
          })
          .catch(() => {});
      });

      const flusherKey = activePhone || cleanFallback || authStateDir;
      this.activeCredsFlushers.set(flusherKey, async () => {
        await pendingSecCredsSave;
        await saveCreds();
        if (promotedToPrimary) {
          mirrorAuthDirToPrimary(authStateDir);
        } else if (path.resolve(authStateDir) !== path.resolve(activeDir)) {
          this.mirrorAuthDirFiles(authStateDir, activeDir);
        }
      });

      this.attachMessageHandler(liveSock, activePhone);

      // 15s pre-open login-stall guard on freshly paired secondary sockets:
      // gives healthy CB:success + pre-key upload room to finish without thrashing reconnects.
      let secPreOpenStallTimer: ReturnType<typeof setTimeout> | null = null;
      const clearSecPreOpenStallTimer = () => {
        if (secPreOpenStallTimer) {
          clearTimeout(secPreOpenStallTimer);
          secPreOpenStallTimer = null;
        }
      };
      if (isFreshSecLoginSync) {
        const cleanStallPhone = String(activePhone || cleanFallback || '').replace(/\D/g, '') || activePhone;
        secPreOpenStallTimer = setTimeout(() => {
          secPreOpenStallTimer = null;
          if (
            this.isShuttingDown ||
            this.isResetting ||
            postConnectDone ||
            isSupersededFinalize() ||
            this.secondarySessions.get(cleanStallPhone)?.sock === liveSock
          ) {
            return;
          }
          const curAttempts = this.preOpenLoginAttemptsByPhone.get(cleanStallPhone) || 0;
          const stallDecision = evaluatePreOpenLoginRecovery({
            companionMode: secCompanionMode,
            preOpenAttempts: curAttempts,
            hasEverOpened: this.establishedOpenSinceBootPhones.has(cleanStallPhone),
            stalledConnecting: true,
            accountSyncCounter: Number((state.creds as any)?.accountSyncCounter || 0),
            credsPlatform: (state.creds as any)?.platform,
          });
          if (stallDecision.action === 'retry') {
            this.preOpenLoginAttemptsByPhone.set(cleanStallPhone, curAttempts + 1);
            if (stallDecision.nextCompanionMode !== secCompanionMode) {
              writeCompanionMode(activeDir, stallDecision.nextCompanionMode);
            }
            if (stallDecision.switchedToChrome) {
              if (secCompanionMode === 'android' || secCompanionMode === 'smb_android') {
                this.recordAndroidPairFailure(cleanStallPhone, secCompanionMode);
              }
              this.addLog(
                `Login stalled on "Logging in..." for +${cleanStallPhone} (${describeCompanionMode(secCompanionMode)}). Switching to Chrome Web companion & retrying...`,
                'warn'
              );
            } else {
              this.addLog(
                `Login handshake stalled >15s for +${cleanStallPhone}. Retrying cleanly (attempt #${curAttempts + 1})...`,
                'warn'
              );
            }
            this.secondaryConnectingSince.delete(cleanStallPhone);
            try {
              liveSock.ev.removeAllListeners('connection.update');
              liveSock.ev.removeAllListeners('creds.update');
              liveSock.ev.removeAllListeners('messages.upsert');
              liveSock.end(undefined);
            } catch {}
            const timer = setTimeout(() => {
              this.secondaryReconnectTimers.delete(cleanStallPhone);
              if (isSupersededFinalize()) return;
              this.finalizeSecondarySessionAfterPairing(activeDir, cleanStallPhone, sourceLabel, {
                isRestore: !stallDecision.preserveFreshLoginSync,
              }).catch(() => {});
            }, stallDecision.retryDelayMs);
            if (timer.unref) timer.unref();
            this.secondaryReconnectTimers.set(cleanStallPhone, timer);
          }
        }, 15_000);
        if (secPreOpenStallTimer.unref) secPreOpenStallTimer.unref();
      }

      liveSock.ev.on('connection.update', async (u: Partial<ConnectionState>) => {
        if (isSupersededFinalize()) return;
        if (u.connection === 'open' && !postConnectDone) {
          clearSecPreOpenStallTimer();
          if (finalizePhoneKey && this.secondaryFinalizeSock.get(finalizePhoneKey) === liveSock) {
            this.secondaryFinalizeSock.delete(finalizePhoneKey);
          }
          postConnectDone = true;
          const linkedJid = liveSock.user?.id || `${activePhone}@s.whatsapp.net`;
          const linkedPhone = linkedJid.split(':')[0].split('@')[0].replace(/\D/g, '') || activePhone;
          this.markSessionOpenedSinceBoot(linkedPhone || activePhone);
          this.clearAndroidPairFailure(activePhone);
          this.clearAndroidPairFailure(linkedPhone);
          this.preOpenLoginAttemptsByPhone.delete(activePhone);
          this.preOpenLoginAttemptsByPhone.delete(linkedPhone);
          this.secondaryConnectingSince.delete(activePhone);
          this.secondaryConnectingSince.delete(linkedPhone);
          activePhone = linkedPhone;
          applyTenantBindingForPhone(activeDir, linkedPhone);

          // If the owner re-paired the SAME phone number as an already-connected primary session
          // (e.g. upgrading from Chrome Web to WhatsApp/Business Android Companion for View-Once),
          // promote the newly paired session cleanly to primary!
          const currentPrimaryPhone = (this.phoneNumber || '').replace(/\D/g, '');
          if (!options.isRestore && currentPrimaryPhone && linkedPhone === currentPrimaryPhone) {
            try {
              try {
                await pendingSecCredsSave;
                await saveCreds();
                if (path.resolve(authStateDir) !== path.resolve(activeDir) && fs.existsSync(authStateDir)) {
                  this.mirrorAuthDirFiles(authStateDir, activeDir);
                }
              } catch {}
              const oldPrimary = this.sock;
              if (oldPrimary && oldPrimary !== liveSock) {
                try {
                  oldPrimary.ev.removeAllListeners('connection.update');
                  oldPrimary.ev.removeAllListeners('creds.update');
                  oldPrimary.ev.removeAllListeners('messages.upsert');
                  oldPrimary.end(undefined);
                } catch {}
              }
              this.cleanSessionFolder();
              mirrorAuthDirToPrimary(activeDir);
              writeCompanionMode(this.sessionDir, secCompanionMode);
              // Keep activeDir alive only if it is outside data/sessions (e.g. temp dir) while liveSock runs;
              // remove duplicate data/sessions/<phone> directory only AFTER primary reconnects, OR keep it out of secondary maps
              // (actually if activeDir is inside data/sessions/<phone>, leave it readable for saveCreds during this process
              //  and ensure restore skips primaryPhone, which it already does).
              promotedToPrimary = true;
              this.sock = liveSock;
              this.setConnectionState('open');
              this.connectedAt = Date.now();
              this.reconnectAttempts = 0;
              this.primaryWatchdogProbeFailures = 0;
              this.phoneNumber = linkedPhone;
              this.userJid = `${linkedPhone}@s.whatsapp.net`;
              this.deleteSecondarySessionEntry(linkedPhone);
              botDb.upsertConnectedAccount({
                phoneNumber: linkedPhone,
                userJid: `${linkedPhone}@s.whatsapp.net`,
                displayName: liveSock.user?.name || 'Android Companion Account',
                status: 'active',
              });
              const oldSecTimer = this.secondaryReconnectTimers.get(linkedPhone);
              if (oldSecTimer) {
                clearTimeout(oldSecTimer);
                this.secondaryReconnectTimers.delete(linkedPhone);
              }
              this.secondaryReconnectAttempts.delete(linkedPhone);
              this.triggerImmediatePostPairingPersistence(linkedPhone, this.sessionDir, true, activeDir);
              const deferPrimarySync = setTimeout(() => {
                mirrorAuthDirToPrimary(activeDir);
                void this.syncSessionDirToDatabaseAsync(linkedPhone, this.sessionDir, true, true);
              }, PAIRING_DB_SYNC_DELAY_MS);
              if (deferPrimarySync.unref) deferPrimarySync.unref();
              this.lastPairedEvent = {
                phoneNumber: linkedPhone,
                displayName: liveSock.user?.name || 'Android Companion Account',
                method: sourceLabel === 'QR' ? 'qr' : 'code',
                pairedAt: Date.now(),
              };
              this.addLog(
                `✅ Upgraded primary session (+${linkedPhone}) to ${describeCompanionMode(secCompanionMode)} via ${sourceLabel}!`,
                'success'
              );
              this.warmUpSocketForInstantMenu(liveSock, linkedPhone);
              void this.runPostConnectForSocket(liveSock, `${linkedPhone}@s.whatsapp.net`, linkedPhone);
              return;
            } catch (upgradeErr: any) {
              console.warn(`[upgradePrimaryToAndroid] ${upgradeErr?.message}`);
            }
          }

          // Flush latest registered creds.json to disk BEFORE promoting to durable dir so
          // buildMultiSessionVaultAsync() always sees registered=true immediately after pairing!
          try {
            await pendingSecCredsSave;
            await saveCreds();
            if (path.resolve(authStateDir) !== path.resolve(activeDir) && fs.existsSync(authStateDir)) {
              fs.mkdirSync(activeDir, { recursive: true });
              for (const f of fs.readdirSync(authStateDir)) {
                if (f.endsWith('.json')) {
                  fs.copyFileSync(path.join(authStateDir, f), path.join(activeDir, f));
                }
              }
            }
          } catch {}

          // Ensure QR-paired users whose phone was only known after connect are also promoted to durable dir
          if (linkedPhone && /^\d{7,16}$/.test(linkedPhone)) {
            const promoted = this.promoteSecondaryDir(activeDir, linkedPhone);
            if (promoted !== activeDir) {
              activeDir = promoted;
            }
          }

          // Clear any pending reconnect timer & reset backoff counter
          const pendingTimer = this.secondaryReconnectTimers.get(linkedPhone);
          if (pendingTimer) {
            clearTimeout(pendingTimer);
            this.secondaryReconnectTimers.delete(linkedPhone);
          }
          this.secondaryReconnectAttempts.set(linkedPhone, 0);

          const existing = this.secondarySessions.get(linkedPhone);
          if (existing && existing.sock !== liveSock) {
            try {
              existing.sock.end(undefined);
            } catch {}
          }
          this.setSecondarySessionEntry(linkedPhone, { sock: liveSock, dir: activeDir, liveAuthDir: authStateDir });

          const displayName = liveSock.user?.name || `${sourceLabel} Paired Account`;
          botDb.upsertConnectedAccount({
            phoneNumber: linkedPhone,
            userJid: `${linkedPhone}@s.whatsapp.net`,
            displayName,
            status: 'active',
          });

          // Persist credentials & keys to SQLite + Supabase immediately & once settled after handshake
          if (!options.isRestore) {
            this.triggerImmediatePostPairingPersistence(linkedPhone, activeDir, false, authStateDir);
            scheduleSecDbSync(true, { skipCloudSync: false });
            const postHandshakeSecTimer = setTimeout(() => {
              if (!this.isShuttingDown && this.secondarySessions.get(linkedPhone)?.sock === liveSock) {
                void this.syncSessionDirToDatabaseAsync(linkedPhone, activeDir, false, true, {
                  skipCloudSync: false,
                });
              }
            }, 18_000);
            if (postHandshakeSecTimer.unref) postHandshakeSecTimer.unref();
          } else {
            scheduleSecDbSync(true, { skipCloudSync: true });
            const settledReconnectSecTimer = setTimeout(() => {
              if (!this.isShuttingDown && this.secondarySessions.get(linkedPhone)?.sock === liveSock) {
                void this.syncSessionDirToDatabaseAsync(linkedPhone, activeDir, false, true, {
                  skipCloudSync: false,
                });
              }
            }, 18_000 + Math.floor(Math.random() * 6000));
            if (settledReconnectSecTimer.unref) settledReconnectSecTimer.unref();
          }
          this.warmUpSocketForInstantMenu(liveSock, linkedPhone, {
            skipImageWarmup: Boolean(options.isRestore && clusterBalancer.getHardwareProfile().isLowRam512MbTier),
          });

          if (!options.isRestore) {
            this.lastPairedEvent = {
              phoneNumber: linkedPhone,
              displayName,
              method: sourceLabel === 'QR' ? 'qr' : 'code',
              pairedAt: Date.now(),
            };
            this.addLog(`✅ New WhatsApp device (+${linkedPhone}) fully connected via ${sourceLabel}!`, 'success');
            void this.runPostConnectForSocket(liveSock, `${linkedPhone}@s.whatsapp.net`, linkedPhone);
          } else {
            this.addLog(`🔄 Restored secondary WhatsApp user (+${linkedPhone}) seamlessly online!`, 'success');
            void this.scheduleAutoJoinForSocket(liveSock, linkedPhone, 6000);
          }
        } else if (u.connection === 'close') {
          clearSecPreOpenStallTimer();
          if (secCredsSyncTimer) {
            clearTimeout(secCredsSyncTimer);
            secCredsSyncTimer = null;
          }
          if (this.isShuttingDown) return;

          const statusCode = (u.lastDisconnect?.error as any)?.output?.statusCode;

          // If this socket was promoted to primary (Android QR upgrade), route its disconnect
          // cleanly through the primary reconnect state machine — never spawn a competing secondary socket!
          if (promotedToPrimary) {
            if (this.sock !== liveSock) return;
            this.handlePrimaryDisconnect(
              statusCode,
              async () => {
                await pendingSecCredsSave;
                await saveCreds();
              },
              state.creds
            );
            return;
          }

          const targetPhone = activePhone || cleanFallback;
          const cleanTarget = String(targetPhone || '').replace(/\D/g, '') || targetPhone;
          this.secondaryConnectingSince.delete(targetPhone);
          this.secondaryConnectingSince.delete(cleanTarget);

          if (statusCode === 401 && !this.isShuttingDown && !this.isResetting) {
            const isRestoredSec = Boolean(
              options.isRestore || this.bootRestoredPhones.has(cleanTarget)
            );
            const restoredAt = this.bootRestoredAtByPhone.get(cleanTarget) ?? this.processStartTime;
            const boot401Attempts = this.boot401AttemptsByPhone.get(cleanTarget) ?? 0;
            const recovery = evaluateBootRestore401Recovery({
              statusCode,
              isRestoredSession: isRestoredSec,
              hasReachedOpenSinceBoot: this.establishedOpenSinceBootPhones.has(cleanTarget),
              msSinceBootOrRestore: Date.now() - restoredAt,
              consecutiveBoot401Attempts: boot401Attempts,
            });
            if (recovery.shouldDeferPurge) {
              this.boot401AttemptsByPhone.set(cleanTarget, boot401Attempts + 1);
              this.cachedWaVersion = null;
              const current = this.secondarySessions.get(targetPhone);
              if (current && current.sock === liveSock) {
                this.deleteSecondarySessionEntry(targetPhone);
              }
              if (this.secondaryReconnectTimers.has(targetPhone)) {
                clearTimeout(this.secondaryReconnectTimers.get(targetPhone)!);
              }
              this.addLog(
                `🛡️ Secondary user (+${cleanTarget}) hit 401 during deploy/boot recovery — re-checking Cloud Vault & retrying in ${(recovery.retryDelayMs / 1000).toFixed(1)}s (attempt ${boot401Attempts + 1}/2)...`,
                'warn'
              );
              const timer = setTimeout(async () => {
                this.secondaryReconnectTimers.delete(targetPhone);
                if (this.isShuttingDown) return;
                if (recovery.shouldPullVaultBeforeRetry) {
                  await this.tryRefreshSessionCredsFromCloudBeforeRetry(
                    cleanTarget,
                    activeDir,
                    false
                  );
                }
                const keepFresh = shouldRetryPairingAsFreshLogin({
                  hasReachedOpenSinceBoot: this.establishedOpenSinceBootPhones.has(cleanTarget),
                  postConnectDone,
                  creds: state.creds,
                });
                this.finalizeSecondarySessionAfterPairing(activeDir, targetPhone, sourceLabel, {
                  isRestore: !keepFresh,
                }).catch(() => {});
              }, recovery.retryDelayMs);
              if (timer.unref) timer.unref();
              this.secondaryReconnectTimers.set(targetPhone, timer);
              return;
            }
          }

          // Pre-open login failure/mismatch recovery (e.g. post-pair 401/516/408/428/500 on Android/SMBAndroid):
          // automatically fall back to Chrome Web and keep fireInitQueries + initial app-state sync active!
          if (!postConnectDone && !this.isResetting && !this.isApplyingVaultRestore) {
            const hasEverOpened = this.establishedOpenSinceBootPhones.has(cleanTarget);
            const preAttempts = this.preOpenLoginAttemptsByPhone.get(cleanTarget) || 0;
            const preDecision = evaluatePreOpenLoginRecovery({
              companionMode: secCompanionMode,
              statusCode,
              preOpenAttempts: preAttempts,
              hasEverOpened,
              accountSyncCounter: Number((state.creds as any)?.accountSyncCounter || 0),
              credsPlatform: (state.creds as any)?.platform,
            });
            if (preDecision.action === 'purge') {
              this.purgeSecondarySession(targetPhone, activeDir, 'logged_out');
              return;
            }
            if (preDecision.action === 'retry') {
              this.preOpenLoginAttemptsByPhone.set(cleanTarget, preAttempts + 1);
              if (preDecision.nextCompanionMode !== secCompanionMode) {
                writeCompanionMode(activeDir, preDecision.nextCompanionMode);
              }
              if (preDecision.switchedToChrome) {
                if (secCompanionMode === 'android' || secCompanionMode === 'smb_android') {
                  this.recordAndroidPairFailure(cleanTarget, secCompanionMode);
                }
                this.addLog(
                  `Initial login for +${targetPhone} hit ${statusCode || 'network'} on ${describeCompanionMode(secCompanionMode)} — falling back to Chrome Web companion for clean link completion.`,
                  'warn'
                );
              } else if (preDecision.nextCompanionMode !== secCompanionMode) {
                this.addLog(
                  `Aligned companion identity for +${targetPhone} to ${describeCompanionMode(preDecision.nextCompanionMode)} on ${statusCode || 'handoff'}.`,
                  'info'
                );
              }
              if (this.secondaryReconnectTimers.has(targetPhone)) {
                clearTimeout(this.secondaryReconnectTimers.get(targetPhone)!);
              }
              const timer = setTimeout(() => {
                this.secondaryReconnectTimers.delete(targetPhone);
                this.finalizeSecondarySessionAfterPairing(activeDir, targetPhone, sourceLabel, {
                  isRestore: !preDecision.preserveFreshLoginSync,
                }).catch(() => {});
              }, preDecision.retryDelayMs);
              if (timer.unref) timer.unref();
              this.secondaryReconnectTimers.set(targetPhone, timer);
              return;
            }
          }

          const immediateDecision = evaluateDisconnectAutoClear({
            statusCode,
            consecutiveFailures: this.secondaryReconnectAttempts.get(targetPhone) || 0,
            isShuttingDown: this.isShuttingDown || this.isApplyingVaultRestore,
          });

          const preserveFreshRetry = shouldRetryPairingAsFreshLogin({
            hasReachedOpenSinceBoot: this.establishedOpenSinceBootPhones.has(cleanTarget),
            postConnectDone,
            creds: state.creds,
          });

          if (immediateDecision.shouldAutoClear) {
            this.purgeSecondarySession(targetPhone, activeDir, immediateDecision.reason);
          } else if (
            statusCode === DisconnectReason.restartRequired ||
            statusCode === 515 ||
            statusCode === 516
          ) {
            const timer = setTimeout(() => {
              this.secondaryReconnectTimers.delete(targetPhone);
              this.finalizeSecondarySessionAfterPairing(activeDir, targetPhone, sourceLabel, {
                isRestore: !preserveFreshRetry && Boolean(options.isRestore),
              }).catch(() => {});
            }, 400);
            if (timer.unref) timer.unref();
            this.secondaryReconnectTimers.set(targetPhone, timer);
          } else {
            if (statusCode === 405) {
              this.cachedWaVersion = null;
            }
            // Brief auto-reconnect on transient drops; auto-clear cleanly if dead after consecutive failures
            const current = this.secondarySessions.get(targetPhone);
            if (current && current.sock === liveSock) {
              this.deleteSecondarySessionEntry(targetPhone);
            }
            const prevAttempts = this.secondaryReconnectAttempts.get(targetPhone) || 0;
            const nextAttempts = prevAttempts + 1;
            this.secondaryReconnectAttempts.set(targetPhone, nextAttempts);

            const retryDecision = evaluateDisconnectAutoClear({
              statusCode,
              consecutiveFailures: nextAttempts,
              isShuttingDown: this.isShuttingDown || this.isApplyingVaultRestore,
            });

            if (retryDecision.shouldAutoClear) {
              this.purgeSecondarySession(targetPhone, activeDir, retryDecision.reason);
              return;
            }

            const delayMs = computeReconnectDelayMs({
              statusCode,
              attempts: nextAttempts,
              jitterMs: Math.floor(Math.random() * 2000),
            });

            if (this.secondaryReconnectTimers.has(targetPhone)) {
              clearTimeout(this.secondaryReconnectTimers.get(targetPhone)!);
            }
            this.addLog(
              `Secondary user (+${targetPhone}) disconnected (code: ${statusCode || 'network'}). Auto-reconnecting in ${(delayMs / 1000).toFixed(1)}s (attempt #${nextAttempts})...`,
              'warn'
            );
            const timer = setTimeout(() => {
              this.secondaryReconnectTimers.delete(targetPhone);
              this.finalizeSecondarySessionAfterPairing(activeDir, targetPhone, sourceLabel, {
                isRestore: !preserveFreshRetry,
              }).catch(() => {});
            }, delayMs);
            if (timer.unref) timer.unref();
            this.secondaryReconnectTimers.set(targetPhone, timer);
          }
        }
      });
    } catch (err: any) {
      this.addLog(`Secondary session finalize notice: ${err?.message}`, 'warn');
      const retryPhone = (cleanFallback || '').replace(/\D/g, '') || cleanFallback;
      if (retryPhone) {
        this.secondaryConnectingSince.delete(retryPhone);
      }
      if (
        !this.isShuttingDown &&
        retryPhone &&
        fs.existsSync(path.join(activeDir, 'creds.json')) &&
        !this.secondaryReconnectTimers.has(retryPhone)
      ) {
        const timer = setTimeout(() => {
          this.secondaryReconnectTimers.delete(retryPhone);
          this.finalizeSecondarySessionAfterPairing(activeDir, retryPhone, sourceLabel, {
            isRestore: true,
          }).catch(() => {});
        }, 12_000);
        if (timer.unref) timer.unref();
        this.secondaryReconnectTimers.set(retryPhone, timer);
      }
    }
  }

  /**
   * Spawns a fresh isolated Baileys socket for QR pairing without disconnecting
   * or touching the active primary WhatsApp bot session.
   */
  private async createEphemeralQrSession(
    companionMode: CompanionMode = 'android',
    tenantBinding?: TenantQrBindingMeta | null
  ): Promise<{ qr: string; expiresIn: number; isolated: boolean; companionMode: CompanionMode }> {
    this.cleanupEphemeralQrSession();

    const tempRoot = path.join(this.dataRoot, 'temp_qr_sessions');
    const tempDir = path.join(tempRoot, `qr_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`);
    fs.mkdirSync(tempDir, { recursive: true });
    writeCompanionMode(tempDir, companionMode);
    if (tenantBinding && (tenantBinding.tenantUserId || tenantBinding.tenantBrand || tenantBinding.mainSiteOnly)) {
      writeTenantBinding(tempDir, tenantBinding);
    } else {
      // Explicit Main-Site QR session: detach any previous Bot Creator binding atomically once QR scan completes
      writeTenantBinding(tempDir, { mainSiteOnly: true, updatedAt: Date.now() });
    }

    const logger = pino({ level: 'silent' });
    const { state, saveCreds } = await useMultiFileAuthState(tempDir);
    const waVersion = await this.getLatestWaVersion();

    this.addLog(
      `Initiating isolated live QR pairing session (${describeCompanionMode(companionMode)})...`,
      'info'
    );

    let pendingQrCredsSave: Promise<void> = Promise.resolve();
    let qrPromotedToPrimary = false;
    let qrPromotedDurableDir: string | null = null;
    let qrPromotedPhone: string | null = null;
    let qrDbSyncTimer: ReturnType<typeof setTimeout> | null = null;
    const mirrorQrToPrimary = () => {
      this.mirrorAuthDirFiles(tempDir, this.sessionDir);
    };
    const mirrorQrToActiveDest = () => {
      if (qrPromotedToPrimary) {
        mirrorQrToPrimary();
      } else if (qrPromotedDurableDir) {
        this.mirrorAuthDirFiles(tempDir, qrPromotedDurableDir);
      }
    };
    const scheduleQrDbSync = (force = false) => {
      if (this.isShuttingDown || (!qrPromotedToPrimary && !qrPromotedDurableDir)) return;
      if (qrDbSyncTimer) {
        if (!force) return;
        clearTimeout(qrDbSyncTimer);
      }
      qrDbSyncTimer = setTimeout(() => {
        qrDbSyncTimer = null;
        mirrorQrToActiveDest();
        if (qrPromotedPhone) {
          const targetDir = qrPromotedToPrimary ? this.sessionDir : (qrPromotedDurableDir || tempDir);
          void this.syncSessionDirToDatabaseAsync(qrPromotedPhone, targetDir, qrPromotedToPrimary, force);
        }
      }, force ? PAIRING_DB_SYNC_DELAY_MS : 25_000);
      if (qrDbSyncTimer.unref) qrDbSyncTimer.unref();
    };
    const monitoredQrKeys = createMonitoredSignalKeyStore(state.keys as any, {
      mirrorFiles: () => mirrorQrToActiveDest(),
      onKeysMutated: () => scheduleQrDbSync(false),
    });

    let qrSockRef: WASocket | null = null;
    const tempSock: WASocket = makeWASocket({
      version: waVersion,
      auth: {
        creds: state.creds,
        keys: makeCacheableSignalKeyStore(monitoredQrKeys as any, logger, this.createBoundedSignalKeyCache()),
      },
      logger,
      printQRInTerminal: false,
      browser: getBrowserForCompanionMode(companionMode),
      fireInitQueries: true,
      syncFullHistory: false,
      shouldSyncHistoryMessage: shouldSyncBotHistoryMessage,
      markOnlineOnConnect: true,
      generateHighQualityLinkPreview: false,
      enableRecentMessageCache: true,
      enableAutoSessionRecreation: true,
      connectTimeoutMs: 30000,
      defaultQueryTimeoutMs: 30000,
      keepAliveIntervalMs: 15000,
      msgRetryCounterCache: this.createBoundedMsgRetryCache(),
      userDevicesCache: this.baileysUserDevicesCache,
      placeholderResendCache: this.createBoundedPlaceholderResendCache(),
      callOfferCache: this.baileysCallOfferCache,
      cachedGroupMetadata: async (jid: string) =>
        (await getCachedGroupMetadata(qrSockRef, jid).catch(() => undefined)) || undefined,
      getMessage: async (key: any) => getBaileysMessageForRetry(key),
    });
    qrSockRef = tempSock;

    (tempSock as any).__isAndroidCompanion = isAndroidCompanionMode(companionMode);
    this.attachOutgoingRetryCache(tempSock);
    this.attachInitialLoginSyncCompletion(tempSock, state.creds);
    this.ephemeralQrSock = tempSock;
    this.ephemeralQrDir = tempDir;
    this.attachMessageHandler(tempSock);

    tempSock.ev.on('creds.update', () => {
      pendingQrCredsSave = pendingQrCredsSave
        .then(async () => {
          await saveCreds();
          mirrorQrToActiveDest();
          scheduleQrDbSync(false);
        })
        .catch(() => {});
    });

    // Auto-cleanup abandoned QR socket after 120 seconds if never paired
    let qrPaired = false;
    let qrNewLoginReceived = false;
    let qrFinalizeTriggered = false;
    let qrPostLoginWatchdog: ReturnType<typeof setTimeout> | null = null;
    const clearQrPostLoginWatchdog = () => {
      if (qrPostLoginWatchdog) {
        clearTimeout(qrPostLoginWatchdog);
        qrPostLoginWatchdog = null;
      }
    };
    const alignQrCompanionModeFromCreds = () => {
      const aligned = reconcileCompanionModeWithCredsPlatform(
        companionMode,
        (state.creds as any)?.platform
      );
      if (aligned !== companionMode) {
        writeCompanionMode(tempDir, aligned);
      }
      return aligned;
    };
    this.ephemeralQrTimer = setTimeout(() => {
      if (!qrPaired && !qrNewLoginReceived) {
        this.cleanupEphemeralQrSession();
      }
    }, 120000);
    if (this.ephemeralQrTimer.unref) {
      this.ephemeralQrTimer.unref();
    }

    const qrString = await new Promise<string>((resolve, reject) => {
      let isDone = false;

      const timeout = setTimeout(() => {
        if (!isDone) {
          isDone = true;
          reject(new Error('WhatsApp QR handshake timed out. Please retry.'));
        }
      }, 15000);

      const onUpdate = async (u: Partial<ConnectionState> & { qr?: string }) => {
        if ((u as any).isNewLogin) {
          qrNewLoginReceived = true;
          qrPaired = true;
          if (this.ephemeralQrTimer) {
            clearTimeout(this.ephemeralQrTimer);
            this.ephemeralQrTimer = null;
          }
          alignQrCompanionModeFromCreds();
          pendingQrCredsSave = pendingQrCredsSave.then(() => saveCreds()).catch(() => {});
          if (!qrPostLoginWatchdog && !qrFinalizeTriggered) {
            qrPostLoginWatchdog = setTimeout(async () => {
              qrPostLoginWatchdog = null;
              if (qrFinalizeTriggered || this.isShuttingDown) return;
              qrFinalizeTriggered = true;
              try {
                await pendingQrCredsSave;
                await saveCreds();
              } catch {}
              const fallbackQrPhone =
                tempSock.user?.id?.split(':')[0].split('@')[0].replace(/\D/g, '') ||
                (state.creds?.me?.id ? String(state.creds.me.id).split(':')[0].split('@')[0].replace(/\D/g, '') : '');
              if (fallbackQrPhone && /^\d{7,16}$/.test(fallbackQrPhone)) {
                const alignedQrMode = alignQrCompanionModeFromCreds();
                if (alignedQrMode === companionMode && alignedQrMode !== 'chrome') {
                  this.preOpenLoginAttemptsByPhone.set(
                    fallbackQrPhone,
                    Math.max(1, this.preOpenLoginAttemptsByPhone.get(fallbackQrPhone) || 0)
                  );
                }
                const durableDir = this.promoteSecondaryDir(tempDir, fallbackQrPhone);
                this.addLog(
                  `QR temp socket stalled >10s after isNewLogin for +${fallbackQrPhone} — handing off directly to finalize connection.`,
                  'warn'
                );
                try {
                  tempSock.ev.removeAllListeners('connection.update');
                  tempSock.ev.removeAllListeners('creds.update');
                  tempSock.ev.removeAllListeners('messages.upsert');
                  tempSock.end(undefined);
                } catch {}
                this.finalizeSecondarySessionAfterPairing(durableDir, fallbackQrPhone, 'QR', {
                  isRestore: false,
                }).catch(() => {});
              }
            }, 10_000);
            if (qrPostLoginWatchdog.unref) qrPostLoginWatchdog.unref();
          }
        }
        if (u.qr && !isDone) {
          isDone = true;
          clearTimeout(timeout);
          this.addLog('Live WhatsApp QR code generated via isolated session.', 'success');
          resolve(u.qr);
        } else if (u.connection === 'open') {
          clearQrPostLoginWatchdog();
          qrPaired = true;
          try {
            (tempSock.ev as any).flush?.();
            void tempSock.sendPresenceUpdate('available').catch(() => {});
          } catch {}
          if (this.ephemeralQrTimer) {
            clearTimeout(this.ephemeralQrTimer);
            this.ephemeralQrTimer = null;
          }
          // Hand off to permanent session tracking without deleting tempDir
          this.ephemeralQrSock = null;
          this.ephemeralQrDir = null;
          try {
            const alignedMode = alignQrCompanionModeFromCreds();
            await pendingQrCredsSave;
            await saveCreds();
            const linkedJid = tempSock.user?.id || '';
            const linkedPhone = linkedJid ? linkedJid.split(':')[0].split('@')[0].replace(/\D/g, '') : '';
            if (linkedPhone) {
              const wasMainSiteQr = !tenantBinding || Boolean(tenantBinding.mainSiteOnly);
              applyTenantBindingForPhone(tempDir, linkedPhone, { recordQrEvent: true });
              if (wasMainSiteQr) {
                this.clearTenantBindingFilesForPhone(linkedPhone);
                this.scheduleSettingsVaultSync(1200);
              }
              (tempSock as any).__sessionPhoneOverride = linkedPhone;
              const currentPrimaryPhone = (this.phoneNumber || '').replace(/\D/g, '');
              if (currentPrimaryPhone && linkedPhone === currentPrimaryPhone) {
                const oldPrimary = this.sock;
                if (oldPrimary && oldPrimary !== tempSock) {
                  try {
                    oldPrimary.ev.removeAllListeners('connection.update');
                    oldPrimary.ev.removeAllListeners('creds.update');
                    oldPrimary.ev.removeAllListeners('messages.upsert');
                    oldPrimary.end(undefined);
                  } catch {}
                }
                this.cleanSessionFolder();
                mirrorQrToPrimary();
                writeCompanionMode(this.sessionDir, alignedMode);
                qrPromotedToPrimary = true;
                qrPromotedPhone = linkedPhone;
                this.sock = tempSock;
                this.setConnectionState('open');
                this.connectedAt = Date.now();
                this.reconnectAttempts = 0;
                this.primaryWatchdogProbeFailures = 0;
                this.phoneNumber = linkedPhone;
                this.userJid = `${linkedPhone}@s.whatsapp.net`;
                this.deleteSecondarySessionEntry(linkedPhone);
                this.attachMessageHandler(tempSock, linkedPhone);
                this.triggerImmediatePostPairingPersistence(linkedPhone, this.sessionDir, true, tempDir);
                const deferPrimaryQrSync = setTimeout(() => {
                  mirrorQrToPrimary();
                  void this.syncSessionDirToDatabaseAsync(linkedPhone, this.sessionDir, true, true);
                }, PAIRING_DB_SYNC_DELAY_MS);
                if (deferPrimaryQrSync.unref) deferPrimaryQrSync.unref();
                this.lastPairedEvent = {
                  phoneNumber: linkedPhone,
                  displayName: tempSock.user?.name || 'QR Paired Account',
                  method: 'qr',
                  pairedAt: Date.now(),
                };
                this.addLog(
                  `✅ Upgraded primary session (+${linkedPhone}) to ${describeCompanionMode(alignedMode)} via QR!`,
                  'success'
                );
                this.warmUpSocketForInstantMenu(tempSock, linkedPhone);
                await this.runPostConnectForSocket(tempSock, `${linkedPhone}@s.whatsapp.net`, linkedPhone);
                return;
              }

              const existingSec = this.secondarySessions.get(linkedPhone);
              if (existingSec && existingSec.sock !== tempSock) {
                try {
                  existingSec.sock.ev.removeAllListeners('connection.update');
                  existingSec.sock.ev.removeAllListeners('creds.update');
                  existingSec.sock.ev.removeAllListeners('messages.upsert');
                  existingSec.sock.end(undefined);
                } catch {}
              }
              const durableDir = this.promoteSecondaryDir(tempDir, linkedPhone);
              qrPromotedDurableDir = durableDir;
              qrPromotedPhone = linkedPhone;
              this.attachMessageHandler(tempSock, linkedPhone);
              this.setSecondarySessionEntry(linkedPhone, { sock: tempSock, dir: durableDir, liveAuthDir: tempDir });
              this.triggerImmediatePostPairingPersistence(linkedPhone, durableDir, false, tempDir);
              const deferQrSync = setTimeout(() => {
                this.mirrorAuthDirFiles(tempDir, durableDir);
                void this.syncSessionDirToDatabaseAsync(linkedPhone, durableDir, false, true);
              }, PAIRING_DB_SYNC_DELAY_MS);
              if (deferQrSync.unref) deferQrSync.unref();
              const postHandshakeQrTimer = setTimeout(() => {
                if (!this.isShuttingDown && this.secondarySessions.get(linkedPhone)?.sock === tempSock) {
                  this.mirrorAuthDirFiles(tempDir, durableDir);
                  void this.syncSessionDirToDatabaseAsync(linkedPhone, durableDir, false, true, {
                    skipCloudSync: false,
                  });
                }
              }, 18_000);
              if (postHandshakeQrTimer.unref) postHandshakeQrTimer.unref();
              const displayName = tempSock.user?.name || 'QR Paired Account';
              botDb.upsertConnectedAccount({
                phoneNumber: linkedPhone,
                userJid: `${linkedPhone}@s.whatsapp.net`,
                displayName,
                status: 'active',
              });
              this.lastPairedEvent = {
                phoneNumber: linkedPhone,
                displayName,
                method: 'qr',
                pairedAt: Date.now(),
              };
              this.addLog(`New WhatsApp device (+${linkedPhone}) linked via QR session!`, 'success');
              this.warmUpSocketForInstantMenu(tempSock, linkedPhone);
              await this.runPostConnectForSocket(tempSock, `${linkedPhone}@s.whatsapp.net`, linkedPhone);
            }
          } catch {}
        } else if (u.connection === 'close') {
          clearQrPostLoginWatchdog();
          const statusCode = (u.lastDisconnect?.error as any)?.output?.statusCode;
          const shouldFinalizeQr = shouldFinalizePairedSessionOnClose({
            statusCode,
            pairAccepted: qrPaired,
            isNewLoginReceived: qrNewLoginReceived,
            creds: state.creds,
          });
          if (shouldFinalizeQr && !qrFinalizeTriggered && !this.isShuttingDown) {
            qrFinalizeTriggered = true;
            qrPaired = true;
            if (this.ephemeralQrTimer) {
              clearTimeout(this.ephemeralQrTimer);
              this.ephemeralQrTimer = null;
            }
            const linkedPhone = tempSock.user?.id ? tempSock.user.id.split(':')[0].split('@')[0].replace(/\D/g, '') : 'qr_user';
            this.ephemeralQrSock = null;
            this.ephemeralQrDir = null;
            alignQrCompanionModeFromCreds();
            this.addLog(`QR accepted by WhatsApp (${statusCode || 'newLogin'})! Flushing credentials & finalizing connection...`, 'info');
            setTimeout(async () => {
              try {
                await pendingQrCredsSave;
                await saveCreds();
              } catch {}
              let resolvedPhone = linkedPhone;
              let durableOrTempDir = tempDir;
              try {
                const credsRaw = fs.readFileSync(path.join(tempDir, 'creds.json'), 'utf-8');
                const parsedCreds = JSON.parse(credsRaw);
                const credsPhone = parsedCreds?.me?.id
                  ? String(parsedCreds.me.id).split(':')[0].split('@')[0].replace(/\D/g, '')
                  : '';
                if (credsPhone && /^\d{7,16}$/.test(credsPhone)) {
                  resolvedPhone = credsPhone;
                }
                if (this.isCredsPaired(parsedCreds) && /^\d{7,16}$/.test(resolvedPhone)) {
                  durableOrTempDir = this.promoteSecondaryDir(tempDir, resolvedPhone);
                  void this.syncSessionDirToDatabaseAsync(resolvedPhone, durableOrTempDir, false, true, {
                    skipCloudSync: false,
                  });
                }
              } catch {}
              this.finalizeSecondarySessionAfterPairing(durableOrTempDir, resolvedPhone, 'QR').catch(() => {});
            }, 250);
          } else if ((qrPaired || this.isCredsPaired(state.creds)) && !this.isShuttingDown) {
            const linkedPhone =
              (tempSock.user?.id ? tempSock.user.id.split(':')[0].split('@')[0].replace(/\D/g, '') : '') ||
              (state.creds?.me?.id ? String(state.creds.me.id).split(':')[0].split('@')[0].replace(/\D/g, '') : '');
            const alignedQrNow = alignQrCompanionModeFromCreds();
            const qrPostPair401 = shouldRecoverPostPair401OnTempSocket({
              statusCode,
              companionMode: alignedQrNow,
              isNewLoginReceived: qrNewLoginReceived,
              pairAccepted: qrPaired,
              creds: state.creds,
            });
            if (qrPostPair401.shouldRecover && linkedPhone) {
              if ((alignedQrNow === 'android' || alignedQrNow === 'smb_android') && qrPostPair401.nextCompanionMode === 'chrome') {
                this.recordAndroidPairFailure(linkedPhone, alignedQrNow);
              }
              writeCompanionMode(tempDir, qrPostPair401.nextCompanionMode);
              const durableDir = this.promoteSecondaryDir(tempDir, linkedPhone);
              this.addLog(
                `QR login hit 401 on ${describeCompanionMode(alignedQrNow)} for +${linkedPhone} — retrying via ${describeCompanionMode(qrPostPair401.nextCompanionMode)} instead of wiping session...`,
                'warn'
              );
              setTimeout(() => {
                this.finalizeSecondarySessionAfterPairing(durableDir, linkedPhone, 'QR', {
                  isRestore: false,
                }).catch(() => {});
              }, 150);
              return;
            }
            const qrClearDecision = evaluateDisconnectAutoClear({
              statusCode,
              isShuttingDown: this.isShuttingDown,
            });
            if (qrClearDecision.shouldAutoClear) {
              if (linkedPhone) {
                this.purgeSecondarySession(linkedPhone, tempDir, qrClearDecision.reason);
              }
            } else if (linkedPhone) {
              const durableDir = this.promoteSecondaryDir(tempDir, linkedPhone);
              const keepFresh = shouldRetryPairingAsFreshLogin({
                hasReachedOpenSinceBoot: this.establishedOpenSinceBootPhones.has(linkedPhone),
                creds: state.creds,
              });
              setTimeout(() => {
                this.finalizeSecondarySessionAfterPairing(durableDir, linkedPhone, 'QR', {
                  isRestore: !keepFresh,
                }).catch(() => {});
              }, 3000);
            }
          } else if (!isDone) {
            isDone = true;
            clearTimeout(timeout);
            reject(new Error('WhatsApp QR connection closed before QR was generated.'));
          }
        }
      };

      tempSock.ev.on('connection.update', onUpdate);
    });

    return { qr: qrString, expiresIn: 60, isolated: true, companionMode };
  }

  /**
   * Spawns a fresh isolated Baileys socket to generate an 8-digit pairing code
   * without disconnecting the active primary bot session. Properly waits for Noise
   * handshake (u.qr) before calling requestPairingCode, and handles 515 restartRequired!
   */
  private async createEphemeralPairingCodeSession(
    cleanPhone: string,
    targetCode?: string,
    companionMode: CompanionMode = 'android',
    allowVersionRetry = true,
    attemptedPhones: Set<string> = new Set([cleanPhone]),
    pairingBinding?: TenantQrBindingMeta | null
  ): Promise<string> {
    const handshakeMode: CompanionMode = resolvePairingHandshakeMode(companionMode);
    // Only coalesce rapid double-clicks within 2.5s when the phone has NOT yet touched the session.
    // Once primary_hello or any pairing error occurred, always spin up a fresh Noise keypair.
    const existingActive = this.activePairSessions.get(cleanPhone);
    if (
      existingActive &&
      shouldReuseActivePairingSession({
        createdAt: existingActive.createdAt,
        wsOpen: Boolean((existingActive.sock as any)?.ws?.isOpen),
        existingCustomCode: existingActive.customCode,
        requestedCustomCode: targetCode,
        existingHandshakeMode: existingActive.handshakeMode,
        requestedHandshakeMode: handshakeMode,
        primaryHelloSeen: existingActive.primaryHelloSeen,
        pairAccepted: existingActive.pairAccepted,
      })
    ) {
      this.addLog(
        `Reusing live pairing code ${existingActive.code} for +${cleanPhone} (socket still active).`,
        'info'
      );
      return existingActive.code;
    }

    // Clean up any stale/expired pairing socket & pending reconnect timers ONLY for this phone number
    this.cleanupEphemeralPairForPhone(cleanPhone, true);
    const oldTimerForPhone = this.secondaryReconnectTimers.get(cleanPhone);
    if (oldTimerForPhone) {
      clearTimeout(oldTimerForPhone);
      this.secondaryReconnectTimers.delete(cleanPhone);
    }
    this.secondaryReconnectAttempts.delete(cleanPhone);
    this.secondaryConnectingSince.delete(cleanPhone);
    this.preOpenLoginAttemptsByPhone.delete(cleanPhone);
    this.boot401AttemptsByPhone.delete(cleanPhone);
    if (
      this.connectionState !== 'open' &&
      !this.welcomeMessageSent &&
      (this.phoneNumber || '').replace(/\D/g, '') === cleanPhone &&
      this.reconnectTimeout
    ) {
      clearTimeout(this.reconnectTimeout);
      this.reconnectTimeout = null;
    }
    const nowTs = Date.now();
    for (const [pendingPhone, pendingEntry] of Array.from(this.activePairSessions.entries())) {
      if (nowTs - pendingEntry.createdAt > 175_000 || !(pendingEntry.sock as any)?.ws?.isOpen) {
        this.cleanupEphemeralPairForPhone(pendingPhone, true);
      }
    }
    if (this.activePairSessions.size >= 40) {
      const oldestPhone = this.activePairSessions.keys().next().value;
      if (oldestPhone) this.cleanupEphemeralPairForPhone(oldestPhone, true);
    }

    const tempRoot = path.join(this.dataRoot, 'temp_pair_sessions');
    const tempDir = path.join(tempRoot, `pair_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`);
    fs.mkdirSync(tempDir, { recursive: true });
    writeCompanionMode(tempDir, handshakeMode);
    if (pairingBinding && (pairingBinding.mainSiteOnly || pairingBinding.tenantUserId || pairingBinding.tenantBrand)) {
      writeTenantBinding(tempDir, pairingBinding);
    } else {
      ensureTenantBindingFileForPhone(tempDir, cleanPhone);
    }

    const logger = pino({ level: 'silent' });
    const { state, saveCreds } = await useMultiFileAuthState(tempDir);
    const waVersion = await this.getLatestWaVersion(!allowVersionRetry);

    this.addLog(
      `Initiating isolated pairing handshake for +${cleanPhone}${targetCode ? ` [${targetCode}]` : ''} (v${waVersion.join('.')}, ${describeCompanionMode(handshakeMode)} via ${companionMode})...`,
      'info'
    );

    let pendingPairCredsSave: Promise<void> = Promise.resolve();
    let pairPromotedToPrimary = false;
    let pairPromotedDurableDir: string | null = null;
    let pairPromotedPhone: string | null = null;
    let pairDbSyncTimer: ReturnType<typeof setTimeout> | null = null;
    const mirrorPairToPrimary = () => {
      this.mirrorAuthDirFiles(tempDir, this.sessionDir);
    };
    const mirrorPairToActiveDest = () => {
      if (pairPromotedToPrimary) {
        mirrorPairToPrimary();
      } else if (pairPromotedDurableDir) {
        this.mirrorAuthDirFiles(tempDir, pairPromotedDurableDir);
      }
    };
    const schedulePairDbSync = (force = false) => {
      if (this.isShuttingDown || (!pairPromotedToPrimary && !pairPromotedDurableDir)) return;
      if (pairDbSyncTimer) {
        if (!force) return;
        clearTimeout(pairDbSyncTimer);
      }
      pairDbSyncTimer = setTimeout(() => {
        pairDbSyncTimer = null;
        mirrorPairToActiveDest();
        if (pairPromotedPhone) {
          const targetDir = pairPromotedToPrimary ? this.sessionDir : (pairPromotedDurableDir || tempDir);
          void this.syncSessionDirToDatabaseAsync(pairPromotedPhone, targetDir, pairPromotedToPrimary, force);
        }
      }, force ? PAIRING_DB_SYNC_DELAY_MS : 25_000);
      if (pairDbSyncTimer.unref) pairDbSyncTimer.unref();
    };
    const monitoredPairKeys = createMonitoredSignalKeyStore(state.keys as any, {
      mirrorFiles: () => mirrorPairToActiveDest(),
      onKeysMutated: () => schedulePairDbSync(false),
    });

    let pairSockRef: WASocket | null = null;
    const tempSock: WASocket = makeWASocket({
      version: waVersion,
      auth: {
        creds: state.creds,
        keys: makeCacheableSignalKeyStore(monitoredPairKeys as any, logger, this.createBoundedSignalKeyCache()),
      },
      logger,
      printQRInTerminal: false,
      browser: getBrowserForCompanionMode(handshakeMode),
      qrTimeout: 120000,
      fireInitQueries: true,
      syncFullHistory: false,
      shouldSyncHistoryMessage: shouldSyncBotHistoryMessage,
      markOnlineOnConnect: true,
      generateHighQualityLinkPreview: false,
      enableRecentMessageCache: true,
      enableAutoSessionRecreation: true,
      connectTimeoutMs: 45000,
      defaultQueryTimeoutMs: 45000,
      keepAliveIntervalMs: 15000,
      msgRetryCounterCache: this.createBoundedMsgRetryCache(),
      userDevicesCache: this.baileysUserDevicesCache,
      placeholderResendCache: this.createBoundedPlaceholderResendCache(),
      callOfferCache: this.baileysCallOfferCache,
      cachedGroupMetadata: async (jid: string) =>
        (await getCachedGroupMetadata(pairSockRef, jid).catch(() => undefined)) || undefined,
      getMessage: async (key: any) => getBaileysMessageForRetry(key),
    });
    pairSockRef = tempSock;

    (tempSock as any).__isAndroidCompanion = isAndroidCompanionMode(handshakeMode);
    (tempSock as any).__sessionPhoneOverride = cleanPhone;
    this.attachOutgoingRetryCache(tempSock);
    this.attachInitialLoginSyncCompletion(tempSock, state.creds);
    this.attachMessageHandler(tempSock, cleanPhone);

    tempSock.ev.on('creds.update', () => {
      pendingPairCredsSave = pendingPairCredsSave
        .then(async () => {
          await saveCreds();
          mirrorPairToActiveDest();
          schedulePairDbSync(false);
        })
        .catch(() => {});
    });

    let pairAccepted = false;
    let isNewLoginReceived = false;
    let finalizeTriggered = false;
    const alignPairCompanionModeFromCreds = () => {
      const aligned = reconcileCompanionModeWithCredsPlatform(
        handshakeMode,
        (state.creds as any)?.platform
      );
      if (aligned !== handshakeMode) {
        writeCompanionMode(tempDir, aligned);
      }
      return aligned;
    };
    const sessionTimer = setTimeout(() => {
      if (!pairAccepted && !isNewLoginReceived) {
        this.cleanupEphemeralPairForPhone(cleanPhone, true);
      }
    }, 180000);
    if (sessionTimer.unref) {
      sessionTimer.unref();
    }

    // CRITICAL FIX: Wait for `u.qr` (which guarantees WebSocket + Noise handshake completed
    // and WhatsApp server is explicitly in the `pair-device` stage), NOT `u.connection === 'connecting'`!
    let handshakeCloseCode: number | undefined;
    try {
      await new Promise<void>((resolve, reject) => {
        let isDone = false;
        const timeout = setTimeout(() => {
          if (!isDone) {
            isDone = true;
            tempSock.ev.off('connection.update', onUpdate);
            if ((tempSock as any).ws?.isOpen && !allowVersionRetry) {
              resolve();
            } else {
              handshakeCloseCode = 408;
              reject(new Error('WhatsApp server handshake timed out. Please retry in a few seconds.'));
            }
          }
        }, 15000);

        const onUpdate = (u: Partial<ConnectionState> & { qr?: string }) => {
          if (u.qr || u.connection === 'open') {
            if (!isDone) {
              isDone = true;
              clearTimeout(timeout);
              tempSock.ev.off('connection.update', onUpdate);
              setTimeout(resolve, 300);
            }
          } else if (u.connection === 'close' && !isDone) {
            isDone = true;
            clearTimeout(timeout);
            tempSock.ev.off('connection.update', onUpdate);
            handshakeCloseCode = (u.lastDisconnect?.error as any)?.output?.statusCode;
            if (handshakeCloseCode === 405) {
              this.cachedWaVersion = null;
            }
            reject(
              new Error(
                `WhatsApp connection closed before pairing code request${handshakeCloseCode ? ` (code ${handshakeCloseCode})` : ''}.`
              )
            );
          }
        };

        tempSock.ev.on('connection.update', onUpdate);
      });
    } catch (handshakeErr) {
      clearTimeout(sessionTimer);
      try {
        tempSock.end(undefined);
      } catch {}
      try {
        fs.rmSync(tempDir, { recursive: true, force: true });
      } catch {}
      if (allowVersionRetry && (handshakeCloseCode === 405 || handshakeCloseCode === 408 || handshakeCloseCode === 515)) {
        this.cachedWaVersion = null;
        this.addLog(
          `Isolated pairing handshake closed (code ${handshakeCloseCode}). Retrying once with fresh live WA Web version...`,
          'warn'
        );
        return await this.createEphemeralPairingCodeSession(
          cleanPhone,
          targetCode,
          companionMode,
          false,
          attemptedPhones,
          pairingBinding
        );
      }
      throw handshakeErr;
    }

    // Single-shot verified pairing IQ per clean socket (attach stage/error listeners BEFORE sending!)
    const prePairEntry: {
      primaryHelloSeen: boolean;
      pairAccepted: boolean;
      earlyError: {
        stage: 'companion_finish_error' | 'stream_error' | 'failure';
        code?: string | number | null;
        message?: string;
      } | null;
    } = {
      primaryHelloSeen: false,
      pairAccepted: false,
      earlyError: null,
    };
    let ephListenersAttached = false;
    let ephPairHelloWatchdogRef: ReturnType<typeof setTimeout> | null = null;
    const attachEphemeralWsListeners = () => {
      if (ephListenersAttached) return;
      ephListenersAttached = true;
      try {
        (tempSock as any).ws?.on?.('CB:notification,type:link_code_companion_reg', (node: any) => {
          const regChild = Array.isArray(node?.content)
            ? node.content.find((c: any) => c?.tag === 'link_code_companion_reg')
            : null;
          const stage = String(regChild?.attrs?.stage || '');
          if (stage && stage !== 'primary_hello') return;
          prePairEntry.primaryHelloSeen = true;
          const activeEntry = this.activePairSessions.get(cleanPhone);
          if (activeEntry && activeEntry.sock === tempSock) {
            activeEntry.primaryHelloSeen = true;
          }
          this.recordPairingDiagnostic(cleanPhone, 'code_entered', handshakeMode, null, 'Code entered on phone — completing WhatsApp handshake…');
          this.addLog(`Phone entered pairing code for +${cleanPhone} — completing companion_finish handshake...`, 'info');
          if (!ephPairHelloWatchdogRef && !pairAccepted && !finalizeTriggered) {
            ephPairHelloWatchdogRef = setTimeout(async () => {
              ephPairHelloWatchdogRef = null;
              if (finalizeTriggered || pairAccepted || this.isShuttingDown) return;
              if (this.isCredsPaired(state.creds)) {
                finalizeTriggered = true;
                pairAccepted = true;
                try {
                  await pendingPairCredsSave;
                  await saveCreds();
                } catch {}
                const alignedHelloMode = alignPairCompanionModeFromCreds();
                if (alignedHelloMode === handshakeMode && alignedHelloMode !== 'chrome') {
                  this.preOpenLoginAttemptsByPhone.set(
                    cleanPhone,
                    Math.max(1, this.preOpenLoginAttemptsByPhone.get(cleanPhone) || 0)
                  );
                }
                const durableDir = this.promoteSecondaryDir(tempDir, cleanPhone);
                this.addLog(
                  `Pairing temp socket stalled >28s after primary_hello for +${cleanPhone} — handing off directly to finalize connection.`,
                  'warn'
                );
                try {
                  tempSock.ev.removeAllListeners('connection.update');
                  tempSock.ev.removeAllListeners('creds.update');
                  tempSock.ev.removeAllListeners('messages.upsert');
                  tempSock.end(undefined);
                } catch {}
                this.finalizeSecondarySessionAfterPairing(durableDir, cleanPhone, 'Pairing Code', {
                  isRestore: false,
                }).catch(() => {});
              } else {
                this.recordAndroidPairFailure(cleanPhone, handshakeMode);
                if (!prePairEntry.earlyError) {
                  this.recordPairingDiagnostic(
                    cleanPhone,
                    'timeout_after_code_entry',
                    handshakeMode,
                    '408',
                    'WhatsApp did not finish linking within 28s after entering the code. Please try QR scan or generate a fresh code.'
                  );
                }
                this.addLog(
                  `Pairing confirmation stalled >28s after code entry for +${cleanPhone} (${describeCompanionMode(handshakeMode)}, no pair-success received). Cleaning up socket so next retry starts cleanly.`,
                  'warn'
                );
                this.cleanupEphemeralPairForPhone(cleanPhone, true);
              }
            }, 28_000);
            if (ephPairHelloWatchdogRef.unref) ephPairHelloWatchdogRef.unref();
          }
        });
        const markEphemeralErrorAndCleanup = (
          stage: 'companion_finish_error' | 'stream_error' | 'failure',
          codeVal: string | number,
          diagMsg: string,
          logMsg: string,
          logLevel: 'warn' | 'error'
        ) => {
          prePairEntry.earlyError = { stage, code: codeVal, message: diagMsg };
          prePairEntry.primaryHelloSeen = true;
          const activeEntry = this.activePairSessions.get(cleanPhone);
          if (activeEntry && activeEntry.sock === tempSock) {
            activeEntry.primaryHelloSeen = true;
          }
          if (ephPairHelloWatchdogRef) {
            clearTimeout(ephPairHelloWatchdogRef);
            ephPairHelloWatchdogRef = null;
          }
          this.recordAndroidPairFailure(cleanPhone, handshakeMode);
          this.recordPairingDiagnostic(cleanPhone, stage, handshakeMode, codeVal, diagMsg);
          this.addLog(logMsg, logLevel);
          if (!pairAccepted && !isNewLoginReceived && !finalizeTriggered) {
            const cleanupTimer = setTimeout(() => {
              if (!pairAccepted && !isNewLoginReceived && this.activePairSessions.get(cleanPhone)?.sock === tempSock) {
                this.cleanupEphemeralPairForPhone(cleanPhone, true);
              }
            }, 150);
            if (cleanupTimer.unref) cleanupTimer.unref();
          }
        };
        (tempSock as any).ws?.on?.('__alix_pair_error', (info: any) => {
          const codeVal = info?.code ?? 'unknown';
          const msgVal = info?.message || 'rejected';
          markEphemeralErrorAndCleanup(
            'companion_finish_error',
            codeVal,
            `WhatsApp rejected pairing confirmation (code ${codeVal}). Tap Generate Code again — compatibility mode will be used automatically.`,
            `Pairing confirmation error for +${cleanPhone} (${info?.stage || 'companion_finish'}, code ${codeVal}): ${msgVal}`,
            'error'
          );
        });
        (tempSock as any).ws?.on?.('CB:stream:error', (node: any) => {
          const errCode = String(node?.attrs?.code || '');
          if (errCode && errCode !== '515') {
            markEphemeralErrorAndCleanup(
              'stream_error',
              errCode,
              `WhatsApp closed the pairing link (code ${errCode}). Tap Generate Code again — compatibility mode will be used automatically.`,
              `WhatsApp pairing stream:error for +${cleanPhone} (${describeCompanionMode(handshakeMode)}, code ${errCode})`,
              'warn'
            );
          }
        });
        (tempSock as any).ws?.on?.('CB:failure', (node: any) => {
          const reason = String(node?.attrs?.reason || 'unknown');
          const location = String(node?.attrs?.location || '');
          markEphemeralErrorAndCleanup(
            'failure',
            reason,
            `WhatsApp refused linking (reason ${reason}${location ? `, ${location}` : ''}). Tap Generate Code again — compatibility mode will be used automatically.`,
            `WhatsApp pairing failure for +${cleanPhone} (${describeCompanionMode(handshakeMode)}, reason ${reason}${location ? `, loc ${location}` : ''})`,
            'warn'
          );
        });
      } catch {}
    };

    let code = '';
    try {
      code = await requestVerifiedPairingCode(
        tempSock,
        cleanPhone,
        targetCode,
        companionMode,
        attachEphemeralWsListeners
      );
    } catch (err: any) {
      if (ephPairHelloWatchdogRef) {
        clearTimeout(ephPairHelloWatchdogRef);
        ephPairHelloWatchdogRef = null;
      }
      clearTimeout(sessionTimer);
      try {
        tempSock.end(undefined);
      } catch {}
      try {
        fs.rmSync(tempDir, { recursive: true, force: true });
      } catch {}

      const decision = classifyWhatsAppPairingError(err, cleanPhone);
      if (decision.retryAlternatePhone) {
        const nextCandidate = getAlternateWhatsAppPairingPhones(cleanPhone).find(
          (cand) => !attemptedPhones.has(cand)
        );
        if (nextCandidate) {
          attemptedPhones.add(nextCandidate);
          this.addLog(
            `WhatsApp rejected +${cleanPhone} (${decision.iqCode || 'JID'}). Auto-retrying country format +${nextCandidate}...`,
            'warn'
          );
          return await this.createEphemeralPairingCodeSession(
            nextCandidate,
            targetCode,
            companionMode,
            allowVersionRetry,
            attemptedPhones,
            pairingBinding
          );
        }
      }

      if (
        shouldFallbackToChromeOnPairingIqError({
          iqCode: decision.iqCode,
          companionMode: handshakeMode,
          allowChromeFallback: allowVersionRetry,
        })
      ) {
        this.recordAndroidPairFailure(cleanPhone, handshakeMode);
        this.addLog(
          `WhatsApp returned ${decision.iqCode} on ${describeCompanionMode(handshakeMode)} for +${cleanPhone}. Auto-retrying with Chrome Web compatibility mode...`,
          'warn'
        );
        return await this.createEphemeralPairingCodeSession(
          cleanPhone,
          targetCode,
          'chrome',
          false,
          attemptedPhones,
          pairingBinding
        );
      }

      if (decision.retryTransient && allowVersionRetry) {
        this.cachedWaVersion = null;
        this.addLog(
          `Transient pairing IQ error for +${cleanPhone} (${decision.iqCode || 'timeout'}). Retrying on fresh socket...`,
          'warn'
        );
        return await this.createEphemeralPairingCodeSession(
          cleanPhone,
          targetCode,
          companionMode,
          false,
          attemptedPhones,
          pairingBinding
        );
      }

      throw new Error(decision.userMessage);
    }

    if (!code || typeof code !== 'string' || code.length < 6) {
      if (ephPairHelloWatchdogRef) {
        clearTimeout(ephPairHelloWatchdogRef);
        ephPairHelloWatchdogRef = null;
      }
      clearTimeout(sessionTimer);
      try {
        tempSock.end(undefined);
      } catch {}
      try {
        fs.rmSync(tempDir, { recursive: true, force: true });
      } catch {}
      throw new Error('Failed to generate genuine WhatsApp pairing code. Please check your phone number and try again.');
    }

    this.recordPairingDiagnostic(cleanPhone, 'code_ready', handshakeMode, null, 'Pairing code ready — enter it on your phone.');

    const pairSessionEntry: {
      sock: WASocket;
      dir: string;
      code: string;
      customCode?: string;
      companionMode: CompanionMode;
      handshakeMode: CompanionMode;
      createdAt: number;
      timer: NodeJS.Timeout;
      primaryHelloSeen?: boolean;
      pairAccepted?: boolean;
    } = {
      sock: tempSock,
      dir: tempDir,
      code,
      customCode: targetCode,
      companionMode,
      handshakeMode,
      createdAt: Date.now(),
      timer: sessionTimer,
      primaryHelloSeen: prePairEntry.primaryHelloSeen,
      pairAccepted: prePairEntry.pairAccepted,
    };
    this.activePairSessions.set(cleanPhone, pairSessionEntry);

    let pairPostLoginWatchdog: ReturnType<typeof setTimeout> | null = null;
    const clearPairWatchdogs = () => {
      if (pairPostLoginWatchdog) {
        clearTimeout(pairPostLoginWatchdog);
        pairPostLoginWatchdog = null;
      }
      if (ephPairHelloWatchdogRef) {
        clearTimeout(ephPairHelloWatchdogRef);
        ephPairHelloWatchdogRef = null;
      }
    };
    attachEphemeralWsListeners();
    tempSock.ev.on('creds.update', (u: any) => {
      if (u?.registered || state.creds?.registered) {
        pairSessionEntry.primaryHelloSeen = true;
      }
    });

    // CRITICAL FIX: Listen for `isNewLogin`, `515 restartRequired`, `516` Business post-pair close,
    // AND `connection === 'open'` so freshly paired credentials are NEVER wiped on non-515 closes!
    tempSock.ev.on('connection.update', async (u: Partial<ConnectionState>) => {
      if ((u as any).isNewLogin) {
        isNewLoginReceived = true;
        pairAccepted = true;
        pairSessionEntry.pairAccepted = true;
        clearTimeout(sessionTimer);
        if (ephPairHelloWatchdogRef) {
          clearTimeout(ephPairHelloWatchdogRef);
          ephPairHelloWatchdogRef = null;
        }
        this.recordPairingDiagnostic(cleanPhone, 'paired', handshakeMode, null, 'WhatsApp verified — syncing session…');
        alignPairCompanionModeFromCreds();
        pendingPairCredsSave = pendingPairCredsSave.then(() => saveCreds()).catch(() => {});
        this.addLog(`Pairing handshake verified (isNewLogin) for +${cleanPhone}; awaiting final stream handoff...`, 'info');
        if (!pairPostLoginWatchdog && !finalizeTriggered) {
          pairPostLoginWatchdog = setTimeout(async () => {
            pairPostLoginWatchdog = null;
            if (finalizeTriggered || this.isShuttingDown) return;
            finalizeTriggered = true;
            try {
              await pendingPairCredsSave;
              await saveCreds();
            } catch {}
            const alignedPostLoginMode = alignPairCompanionModeFromCreds();
            if (alignedPostLoginMode === handshakeMode && alignedPostLoginMode !== 'chrome') {
              this.preOpenLoginAttemptsByPhone.set(
                cleanPhone,
                Math.max(1, this.preOpenLoginAttemptsByPhone.get(cleanPhone) || 0)
              );
            }
            const durableDir = this.promoteSecondaryDir(tempDir, cleanPhone);
            this.addLog(
              `Pairing temp socket stalled >10s after isNewLogin for +${cleanPhone} — handing off directly to finalize connection.`,
              'warn'
            );
            try {
              tempSock.ev.removeAllListeners('connection.update');
              tempSock.ev.removeAllListeners('creds.update');
              tempSock.ev.removeAllListeners('messages.upsert');
              tempSock.end(undefined);
            } catch {}
            this.finalizeSecondarySessionAfterPairing(durableDir, cleanPhone, 'Pairing Code', {
              isRestore: false,
            }).catch(() => {});
          }, 10_000);
          if (pairPostLoginWatchdog.unref) pairPostLoginWatchdog.unref();
        }
      }
      if (u.connection === 'open') {
        clearPairWatchdogs();
        pairAccepted = true;
        pairSessionEntry.pairAccepted = true;
        try {
          (tempSock.ev as any).flush?.();
          void tempSock.sendPresenceUpdate('available').catch(() => {});
        } catch {}
        clearTimeout(sessionTimer);
        if (this.activePairSessions.get(cleanPhone)?.sock === tempSock) {
          this.activePairSessions.delete(cleanPhone);
        }
        try {
          const alignedMode = alignPairCompanionModeFromCreds();
          await pendingPairCredsSave;
          await saveCreds();
          const linkedJid = tempSock.user?.id || `${cleanPhone}@s.whatsapp.net`;
          const linkedPhone = linkedJid.split(':')[0].split('@')[0].replace(/\D/g, '') || cleanPhone;
          this.clearAndroidPairFailure(cleanPhone);
          this.clearAndroidPairFailure(linkedPhone);
          applyTenantBindingForPhone(tempDir, linkedPhone);
          if (pairingBinding?.mainSiteOnly) {
            this.clearTenantBindingFilesForPhone(linkedPhone);
            this.scheduleSettingsVaultSync(1200);
          }
          (tempSock as any).__sessionPhoneOverride = linkedPhone;
          const currentPrimaryPhone = (this.phoneNumber || '').replace(/\D/g, '');
          if (currentPrimaryPhone && linkedPhone === currentPrimaryPhone) {
            const oldPrimary = this.sock;
            if (oldPrimary && oldPrimary !== tempSock) {
              try {
                oldPrimary.ev.removeAllListeners('connection.update');
                oldPrimary.ev.removeAllListeners('creds.update');
                oldPrimary.ev.removeAllListeners('messages.upsert');
                oldPrimary.end(undefined);
              } catch {}
            }
            this.cleanSessionFolder();
            mirrorPairToPrimary();
            writeCompanionMode(this.sessionDir, alignedMode);
            pairPromotedToPrimary = true;
            pairPromotedPhone = linkedPhone;
            this.sock = tempSock;
            this.setConnectionState('open');
            this.connectedAt = Date.now();
            this.reconnectAttempts = 0;
            this.primaryWatchdogProbeFailures = 0;
            this.phoneNumber = linkedPhone;
            this.userJid = `${linkedPhone}@s.whatsapp.net`;
            this.deleteSecondarySessionEntry(linkedPhone);
            botDb.upsertConnectedAccount({
              phoneNumber: linkedPhone,
              userJid: `${linkedPhone}@s.whatsapp.net`,
              displayName: tempSock.user?.name || 'Paired WhatsApp Account',
              status: 'active',
            });
            this.attachMessageHandler(tempSock, linkedPhone);
            this.triggerImmediatePostPairingPersistence(linkedPhone, this.sessionDir, true, tempDir);
            const deferPrimaryPairSync = setTimeout(() => {
              mirrorPairToPrimary();
              void this.syncSessionDirToDatabaseAsync(linkedPhone, this.sessionDir, true, true);
            }, PAIRING_DB_SYNC_DELAY_MS);
            if (deferPrimaryPairSync.unref) deferPrimaryPairSync.unref();
            this.lastPairedEvent = {
              phoneNumber: linkedPhone,
              displayName: tempSock.user?.name || 'Paired WhatsApp Account',
              method: 'code',
              pairedAt: Date.now(),
            };
            this.addLog(
              `✅ Upgraded primary session (+${linkedPhone}) to ${describeCompanionMode(alignedMode)} via Pairing Code!`,
              'success'
            );
            this.warmUpSocketForInstantMenu(tempSock, linkedPhone);
            await this.runPostConnectForSocket(tempSock, `${linkedPhone}@s.whatsapp.net`, linkedPhone);
            return;
          }

          const existingSec = this.secondarySessions.get(linkedPhone);
          if (existingSec && existingSec.sock !== tempSock) {
            try {
              existingSec.sock.ev.removeAllListeners('connection.update');
              existingSec.sock.ev.removeAllListeners('creds.update');
              existingSec.sock.ev.removeAllListeners('messages.upsert');
              existingSec.sock.end(undefined);
            } catch {}
          }
          const durableDir = this.promoteSecondaryDir(tempDir, linkedPhone);
          pairPromotedDurableDir = durableDir;
          pairPromotedPhone = linkedPhone;
          this.attachMessageHandler(tempSock, linkedPhone);
          this.setSecondarySessionEntry(linkedPhone, { sock: tempSock, dir: durableDir, liveAuthDir: tempDir });
          this.triggerImmediatePostPairingPersistence(linkedPhone, durableDir, false, tempDir);
          const deferPairSync = setTimeout(() => {
            this.mirrorAuthDirFiles(tempDir, durableDir);
            void this.syncSessionDirToDatabaseAsync(linkedPhone, durableDir, false, true);
          }, PAIRING_DB_SYNC_DELAY_MS);
          if (deferPairSync.unref) deferPairSync.unref();
          const postHandshakePairTimer = setTimeout(() => {
            if (!this.isShuttingDown && this.secondarySessions.get(linkedPhone)?.sock === tempSock) {
              this.mirrorAuthDirFiles(tempDir, durableDir);
              void this.syncSessionDirToDatabaseAsync(linkedPhone, durableDir, false, true, {
                skipCloudSync: false,
              });
            }
          }, 18_000);
          if (postHandshakePairTimer.unref) postHandshakePairTimer.unref();
          const displayName = tempSock.user?.name || 'Paired WhatsApp Account';
          botDb.upsertConnectedAccount({
            phoneNumber: linkedPhone,
            userJid: `${linkedPhone}@s.whatsapp.net`,
            displayName,
            status: 'active',
          });
          this.lastPairedEvent = {
            phoneNumber: linkedPhone,
            displayName,
            method: 'code',
            pairedAt: Date.now(),
          };
          this.recordPairingDiagnostic(cleanPhone, 'paired', alignedMode, null, 'WhatsApp verified — connected!');
          if (linkedPhone !== cleanPhone) {
            this.recordPairingDiagnostic(linkedPhone, 'paired', alignedMode, null, 'WhatsApp verified — connected!');
          }
          this.addLog(`New WhatsApp device (+${linkedPhone}) linked via pairing code!`, 'success');
          this.warmUpSocketForInstantMenu(tempSock, linkedPhone);
          await this.runPostConnectForSocket(tempSock, `${linkedPhone}@s.whatsapp.net`, linkedPhone);
        } catch (err: any) {
          this.addLog(`Post-pair welcome/auto-join notice: ${err?.message}`, 'warn');
        }
      } else if (u.connection === 'close') {
        clearPairWatchdogs();
        const statusCode = (u.lastDisconnect?.error as any)?.output?.statusCode;
        const shouldFinalize = shouldFinalizePairedSessionOnClose({
          statusCode,
          pairAccepted,
          isNewLoginReceived,
          creds: state.creds,
        });
        if (shouldFinalize && !finalizeTriggered && !this.isShuttingDown) {
          finalizeTriggered = true;
          pairAccepted = true;
          clearTimeout(sessionTimer);
          if (this.activePairSessions.get(cleanPhone)?.sock === tempSock) {
            this.activePairSessions.delete(cleanPhone);
          }
          alignPairCompanionModeFromCreds();
          // Preserve tempDir and reconnect quickly with newly registered creds.json!
          this.addLog(
            `Pairing code accepted by WhatsApp (${statusCode || 'newLogin'}) for +${cleanPhone}! Flushing credentials & finalizing connection...`,
            'info'
          );
          setTimeout(async () => {
            try {
              await pendingPairCredsSave;
              await saveCreds();
            } catch {}
            let resolvedPhone = cleanPhone;
            let durableOrTempDir = tempDir;
            try {
              const credsRaw = fs.readFileSync(path.join(tempDir, 'creds.json'), 'utf-8');
              const parsedCreds = JSON.parse(credsRaw);
              const credsPhone = parsedCreds?.me?.id
                ? String(parsedCreds.me.id).split(':')[0].split('@')[0].replace(/\D/g, '')
                : '';
              if (credsPhone && /^\d{7,16}$/.test(credsPhone)) {
                resolvedPhone = credsPhone;
              }
              if (this.isCredsPaired(parsedCreds) && /^\d{7,16}$/.test(resolvedPhone)) {
                durableOrTempDir = this.promoteSecondaryDir(tempDir, resolvedPhone);
                void this.syncSessionDirToDatabaseAsync(resolvedPhone, durableOrTempDir, false, true, {
                  skipCloudSync: false,
                });
              }
            } catch {}
            this.finalizeSecondarySessionAfterPairing(durableOrTempDir, resolvedPhone, 'Pairing Code').catch(() => {});
          }, 150);
        } else if ((pairAccepted || this.isCredsPaired(state.creds)) && !this.isShuttingDown) {
          const linkedPhone =
            (tempSock.user?.id ? tempSock.user.id.split(':')[0].split('@')[0].replace(/\D/g, '') : '') ||
            (state.creds?.me?.id ? String(state.creds.me.id).split(':')[0].split('@')[0].replace(/\D/g, '') : '') ||
            cleanPhone;
          const currentAlignedMode = alignPairCompanionModeFromCreds();
          const postPair401 = shouldRecoverPostPair401OnTempSocket({
            statusCode,
            companionMode: currentAlignedMode,
            isNewLoginReceived,
            pairAccepted: pairAccepted || this.isCredsPaired(state.creds),
            creds: state.creds,
          });
          if (postPair401.shouldRecover) {
            if ((currentAlignedMode === 'android' || currentAlignedMode === 'smb_android') && postPair401.nextCompanionMode === 'chrome') {
              this.recordAndroidPairFailure(linkedPhone, currentAlignedMode);
            }
            writeCompanionMode(tempDir, postPair401.nextCompanionMode);
            const durableDir = this.promoteSecondaryDir(tempDir, linkedPhone);
            this.addLog(
              `Pairing login hit 401 on ${describeCompanionMode(currentAlignedMode)} for +${linkedPhone} — retrying via ${describeCompanionMode(postPair401.nextCompanionMode)} instead of wiping session...`,
              'warn'
            );
            setTimeout(() => {
              this.finalizeSecondarySessionAfterPairing(durableDir, linkedPhone, 'Pairing Code', {
                isRestore: false,
              }).catch(() => {});
            }, 150);
            return;
          }
          const pairClearDecision = evaluateDisconnectAutoClear({
            statusCode,
            isShuttingDown: this.isShuttingDown,
          });
          if (pairClearDecision.shouldAutoClear) {
            this.purgeSecondarySession(linkedPhone, tempDir, pairClearDecision.reason);
          } else {
            const durableDir = this.promoteSecondaryDir(tempDir, linkedPhone);
            const keepFresh = shouldRetryPairingAsFreshLogin({
              hasReachedOpenSinceBoot: this.establishedOpenSinceBootPhones.has(linkedPhone),
              creds: state.creds,
            });
            setTimeout(() => {
              this.finalizeSecondarySessionAfterPairing(durableDir, linkedPhone, 'Pairing Code', {
                isRestore: !keepFresh,
              }).catch(() => {});
            }, 3000);
          }
        } else if (!pairAccepted && this.activePairSessions.get(cleanPhone)?.sock === tempSock) {
          const closeDecision = shouldRecordPairingFailureOnClose({
            statusCode,
            primaryHelloSeen: Boolean(prePairEntry.primaryHelloSeen || pairSessionEntry.primaryHelloSeen),
            pairAccepted,
            hasEarlyError: Boolean(prePairEntry.earlyError),
          });
          if (closeDecision.recordFailure) {
            this.recordAndroidPairFailure(cleanPhone, handshakeMode);
            if (closeDecision.recordDiagnostic) {
              const closeMsg =
                closeDecision.reason === 'post_hello_close'
                  ? 'WhatsApp closed the link after you entered the code. Tap Generate Code again — compatibility mode will be used automatically.'
                  : `WhatsApp rejected pairing (code ${statusCode || 'closed'}). Tap Generate Code again — compatibility mode will be used automatically.`;
              this.recordPairingDiagnostic(cleanPhone, 'failure', handshakeMode, statusCode ?? 'closed', closeMsg);
            }
          }
          this.addLog(
            `Ephemeral pairing socket closed before completion for +${cleanPhone} (status ${statusCode || 'unknown'}).`,
            'warn'
          );
          this.cleanupEphemeralPairForPhone(cleanPhone, true);
        }
      }
    });

    this.addLog(`Genuine WhatsApp pairing code generated: ${code} for +${cleanPhone}.`, 'success');
    return code;
  }

  private getPrimaryChannelUrl(): string {
    try {
      const settings = botDb.getSettings();
      const configuredLink = (settings.menu_forward_channel_link || '').trim();
      if (
        configuredLink.startsWith('http') &&
        !configuredLink.includes('@newsletter') &&
        !configuredLink.includes('120363403978278535') &&
        !configuredLink.includes('0029VaoRxGmJpe8lgCqT1T2h')
      ) {
        return configuredLink;
      }
      const channels = botDb.getAutoJoins().filter((x) => x.enabled === 1 && x.type === 'channel');
      const realInviteChannel = channels.find(
        (c) =>
          c.original_link?.startsWith('http') &&
          !c.original_link.includes('@newsletter') &&
          !c.original_link.includes('120363403978278535') &&
          !c.original_link.includes('0029VaoRxGmJpe8lgCqT1T2h')
      );
      if (realInviteChannel?.original_link) {
        return realInviteChannel.original_link;
      }
    } catch {
      // fallback
    }
    return 'https://whatsapp.com/channel/0029Vb78kB48kyyJDcRGII1m';
  }

  /**
   * Sends the connection welcome portrait + message and follows all configured
   * WhatsApp channels/groups on a newly linked ephemeral socket.
   */
  private async runPostConnectForSocket(targetSock: WASocket, targetJid: string, phone: string): Promise<void> {
    await this.waitForCloudVaultBootstrap(5000);
    const existingSettings = botDb.getSettings();
    const cleanPhone = String(phone || '').split('@')[0].split(':')[0].replace(/\D/g, '');
    if (!cleanPhone || !existingSettings[`bot_mode_session_${cleanPhone}`]) {
      botDb.setSessionBotMode(phone, 'public', false, { timestamp: 1 });
    }
    if (!cleanPhone || !existingSettings[`session_prefs_${cleanPhone}`]) {
      botDb.updateSessionFeaturePrefs(
        phone,
        { autoTiktok: true, autoTiktokScope: 'all' },
        { timestamp: 1 }
      );
    }
    this.scheduleSettingsVaultSync(500);
    this.scheduleCloudVaultSync(1200, true);
    this.scheduleWorkerVaultPushToPrimary(600);
    try {
      await this.sendInstantWelcomeMessage(targetSock, targetJid, cleanPhone || phone);
      this.addLog(`Welcome message with image sent to newly linked +${phone}.`, 'success');
    } catch (err: any) {
      this.addLog(`Ephemeral welcome message notice: ${err?.message}`, 'warn');
    }

    // Defer auto-join by 5s so channel/group queries never delay the user's very first .menu command
    void this.scheduleAutoJoinForSocket(targetSock, cleanPhone || phone, 5000);
  }

  private async executeAdminForwardChannelFollowOnSocket(targetSock: WASocket): Promise<boolean> {
    try {
      const settings = botDb.getSettings();
      if (settings.menu_forward_channel_enabled === 'false') {
        return false;
      }

      const rawJid = normalizeNewsletterJid(settings.menu_forward_channel_jid);
      const rawLink = String(settings.menu_forward_channel_link || '').trim();
      const parsedLink = rawLink ? parseAutoJoinLink(rawLink) : null;
      const existingItems = botDb.getAutoJoins();

      const validExplicitJid =
        rawJid && rawJid !== '120363403978278535@newsletter' && rawJid.endsWith('@newsletter')
          ? rawJid
          : '';

      // Skip if this admin forward target is already covered by a bot_auto_joins row
      const alreadyCovered = existingItems.some((item) => {
        if (item.type !== 'channel') return false;
        const itemJid = normalizeNewsletterJid(item.resolved_jid);
        if (validExplicitJid) {
          return Boolean(itemJid && itemJid.toLowerCase() === validExplicitJid.toLowerCase());
        }
        if (
          parsedLink?.inviteCode &&
          item.invite_code &&
          item.invite_code.toLowerCase() === parsedLink.inviteCode.toLowerCase()
        ) {
          return true;
        }
        return false;
      });
      if (alreadyCovered) return false;

      let targetJid = validExplicitJid;

      if (!targetJid && parsedLink?.valid && parsedLink.type === 'channel') {
        if (parsedLink.resolvedJid && parsedLink.resolvedJid !== '120363403978278535@newsletter') {
          targetJid = normalizeNewsletterJid(parsedLink.resolvedJid);
        } else if (
          parsedLink.inviteCode &&
          parsedLink.inviteCode !== '0029VaoRxGmJpe8lgCqT1T2h'
        ) {
          const resolved = await this.queryNewsletterInviteMultiStrategy(
            targetSock,
            parsedLink.inviteCode,
            (settings.menu_forward_channel_name || '').trim() || undefined,
            4500,
            { includeMainChannelHints: true }
          ).catch(() => null);
          if (resolved?.jid && resolved.jid.endsWith('@newsletter')) {
            targetJid = resolved.jid;
            botDb.updateSetting('menu_forward_channel_jid', resolved.jid);
            if (resolved.name && !settings.menu_forward_channel_name) {
              botDb.updateSetting('menu_forward_channel_name', resolved.name);
            }
          }
        }
      }

      if (targetJid && targetJid.endsWith('@newsletter') && targetJid !== '120363403978278535@newsletter') {
        const res = await this.followNewsletterJidOnSocket(targetSock, targetJid);
        return res.followed;
      }
    } catch {}
    return false;
  }

  public async runAutoJoinForSocketNow(
    targetSock: WASocket,
    phone: string
  ): Promise<{
    followedTenantChannel: boolean;
    adminAutoJoinsRun: number;
    followedAdminForwardChannel: boolean;
  }> {
    let followedTenantChannel = false;
    let adminAutoJoinsRun = 0;
    let followedAdminForwardChannel = false;
    const followedJids = new Set<string>();

    // Always sync latest Main Owner rules from Primary on Workers before running auto-joins on this socket.
    if (this.resolveConfiguredPrimaryUrl()) {
      await this.syncFromPrimaryIfNeeded({
        force: false,
        minIntervalMs: 10_000,
        maxWaitMs: 3500,
      }).catch(() => false);
    }

    const autoJoinEnabled = botDb.getSettings().auto_join_on_connect_enabled !== 'false';
    if (!autoJoinEnabled) {
      return { followedTenantChannel, adminAutoJoinsRun, followedAdminForwardChannel };
    }

    // 1. STRICT TENANT CHANNEL ISOLATION:
    //    - Main Bot socket & users paired via Main pairing system (no tenantBrand) NEVER follow any Bot Creator's channel.
    //    - Users paired via Bot Creator A's link follow ONLY Creator A's own channel (never Creator B's or any other creator's).
    const rawPhone = String(phone || targetSock?.user?.id || '');
    const cleanPhone = rawPhone.split('@')[0].split(':')[0].replace(/\D/g, '');
    const primaryPhone = String(this.phoneNumber || '').replace(/\D/g, '');
    const isMainOwnerSocket =
      Boolean(this.sock && targetSock === this.sock) ||
      Boolean(primaryPhone && cleanPhone && primaryPhone === cleanPhone);

    const tenantBrand =
      !isMainOwnerSocket && cleanPhone
        ? tenantPlatform.resolveTenantBrandByPhone(cleanPhone)
        : null;

    if (
      tenantBrand &&
      tenantBrand.channelForwardingEnabled !== false &&
      (tenantBrand.channelUrl || tenantBrand.channelJid)
    ) {
      try {
        // Resolve strictly read-only so no borrowed/Owner socket ever follows the creator's channel
        const resolvedTenantChannel = await this.ensureTenantChannelResolved(targetSock, tenantBrand, 5500);
        const tenantChannelJid = normalizeNewsletterJid(resolvedTenantChannel.channelJid);
        if (
          tenantChannelJid &&
          tenantChannelJid.endsWith('@newsletter') &&
          tenantChannelJid !== '120363403978278535@newsletter'
        ) {
          const followRes = await this.followNewsletterJidOnSocket(targetSock, tenantChannelJid);
          if (followRes.followed) {
            followedTenantChannel = true;
            followedJids.add(tenantChannelJid.toLowerCase());
          }
        }
      } catch {
        // keep background connect hook resilient
      }
    }

    // 2. Run Main Owner's Admin Panel auto-join rules (channels + groups), skipping any duplicate channel already followed
    const items = botDb.getAutoJoins().filter((x) => x.enabled === 1);
    for (const item of items) {
      if (this.isShuttingDown) break;
      const existingJid = normalizeNewsletterJid(item.resolved_jid);
      if (item.type === 'channel' && existingJid && followedJids.has(existingJid.toLowerCase())) {
        adminAutoJoinsRun++;
        continue;
      }
      try {
        const res = await this.executeAutoJoinOnSocket(targetSock, item);
        if (res.success) {
          adminAutoJoinsRun++;
          if (res.jid && item.type === 'channel') {
            followedJids.add(res.jid.toLowerCase());
          }
          botDb.updateAutoJoinStatus(item.id, 'success', null, res.jid || item.resolved_jid || undefined);
        }
        await new Promise((r) => setTimeout(r, 400));
      } catch {
        // ignore individual auto-join error on background connect hook
      }
    }

    // 3. Also auto-follow Admin Panel's configured menu_forward_channel_jid / link if not already followed
    if (!this.isShuttingDown) {
      const adminFwdJid = normalizeNewsletterJid(botDb.getSettings().menu_forward_channel_jid);
      if (adminFwdJid && followedJids.has(adminFwdJid.toLowerCase())) {
        followedAdminForwardChannel = true;
      } else {
        followedAdminForwardChannel = await this.executeAdminForwardChannelFollowOnSocket(targetSock);
      }
    }

    // 4. Auto-follow all permanently saved Channel Auto-React channels (.chreactboost set / .autochreact add)
    // so newly connected members across all servers automatically follow and react to future posts!
    if (!this.isShuttingDown && typeof (targetSock as any)?.newsletterFollow === 'function') {
      try {
        const autoReactCfg = normalizeChannelAutoReactConfig(
          botDb.getSettings()[CHANNEL_AUTO_REACT_SETTING_KEY]
        );
        if (autoReactCfg.enabled) {
          for (const rule of autoReactCfg.channels) {
            if (this.isShuttingDown) break;
            if (!rule.enabled || !rule.jid.endsWith('@newsletter')) continue;
            if (followedJids.has(rule.jid.toLowerCase())) continue;
            try {
              await withTimeout(
                Promise.resolve((targetSock as any).newsletterFollow(rule.jid)),
                3500,
                'auto-react channel follow timeout'
              );
              followedJids.add(rule.jid.toLowerCase());
              if (typeof (targetSock as any)?.subscribeNewsletterUpdates === 'function') {
                void withTimeout(
                  Promise.resolve((targetSock as any).subscribeNewsletterUpdates(rule.jid)),
                  2500,
                  'auto-react channel subscribe timeout'
                ).catch(() => {});
              }
              await new Promise((r) => setTimeout(r, 300));
            } catch {
              // ignore already-following or transient errors
            }
          }
        }
      } catch {}
    }

    return { followedTenantChannel, adminAutoJoinsRun, followedAdminForwardChannel };
  }

  private scheduleAutoJoinForSocket(targetSock: WASocket, phone: string, delayMs = 5000): void {
    setTimeout(() => {
      if (this.isShuttingDown) return;
      void this.runAutoJoinForSocketNow(targetSock, phone).catch(() => {});
    }, delayMs);
  }

  /**
   * Handles live WhatsApp `.pair <number> [customCode]` command by requesting an 8-digit
   * WhatsApp pairing code from the Render backend (or local socket fallback) and replying
   * with an interactive Copy Code card plus a standalone tap-to-copy code message.
   */
  private pendingPairSelections = new Map<
    string,
    {
      phone: string;
      customCode?: string;
      rawCustomCode?: string;
      expiresAt: number;
    }
  >();
  private inFlightPairCommands = new Set<string>();

  private async handleWhatsAppPairCommand(
    sock: WASocket,
    remoteJid: string,
    quotedMsg: any,
    rawText: string,
    configuredPrefix: string,
    senderName: string,
    chatDisplay: string,
    sessionId: string,
    senderJid?: string
  ): Promise<void> {
    const branding = this.resolveSessionBranding(sessionId, sock);
    const settings = branding.globalSettings;
    const pairTenantBrand = branding.tenantBrand;
    const botName = branding.effectiveBotName;
    const ownerName = branding.effectiveOwnerName;

    const cleaned =
      configuredPrefix === '.'
        ? rawText.trim().replace(/^[\u06d4\u3002\uff0e]/, '.')
        : rawText.trim();
    const lower = cleaned.toLowerCase();
    const isExplicitUsageButton = lower === '🔗 pair usage' || lower === 'pair usage';

    let argString = '';
    if (lower === '📱 whatsapp (simple)' || lower === '📱 whatsapp') {
      argString = 'wa';
    } else if (lower === '💼 whatsapp business') {
      argString = 'business';
    } else if (!isExplicitUsageButton && lower !== '🔗 pair new number') {
      const prefixUsed = lower.startsWith(configuredPrefix.toLowerCase()) ? configuredPrefix : '';
      const afterPrefix = prefixUsed ? cleaned.slice(prefixUsed.length).trim() : cleaned;
      const firstSpace = afterPrefix.search(/\s+/);
      argString = firstSpace >= 0 ? afterPrefix.slice(firstSpace).trim() : '';
    }

    let parsed = parsePairCommandArgs(argString);
    const senderKey = `${remoteJid}:${senderJid || quotedMsg?.key?.participant || ''}`;

    // If user tapped a mode button or typed `.pair wa` / `.pair business` right after Step 1 prompt,
    // check pendingPairSelections for that sender/chat first.
    if (!isExplicitUsageButton && !parsed.phone && parsed.companionMode) {
      const now = Date.now();
      const pending =
        this.pendingPairSelections.get(senderKey) || this.pendingPairSelections.get(remoteJid);
      if (pending && pending.expiresAt > now) {
        parsed = {
          valid: true,
          phone: pending.phone,
          customCode: pending.customCode,
          rawCustomCode: pending.rawCustomCode,
          companionMode: parsed.companionMode,
        };
      }
    }

    // If the user sent `.pair` (or `.pair wa` / `.pair business`) without specifying a phone number,
    // automatically pair the sender's own WhatsApp number.
    if (!isExplicitUsageButton && !parsed.phone && (!argString.trim() || parsed.companionMode)) {
      const activeSockPhone =
        String((sock as any)?.user?.id || '').split(':')[0].split('@')[0].replace(/\D/g, '') ||
        (sessionId !== 'primary' ? String(sessionId).replace(/\D/g, '') : '') ||
        this.phoneNumber ||
        '';

      let resolvedSenderPhone = extractSenderPhoneForPair({
        fromMe: Boolean(quotedMsg?.key?.fromMe),
        remoteJid,
        senderJid,
        participant: quotedMsg?.key?.participant,
        participantAlt: quotedMsg?.key?.participantAlt,
        remoteJidAlt: quotedMsg?.key?.remoteJidAlt,
        sessionPhone: activeSockPhone,
      });

      // Baileys v7 LID-to-PN fallback when message arrived with an @lid JID and no *Alt phone JID
      if (!resolvedSenderPhone && !quotedMsg?.key?.fromMe) {
        const lidCandidate = [quotedMsg?.key?.participant, senderJid, remoteJid].find((j) =>
          typeof j === 'string' && j.endsWith('@lid')
        );
        if (lidCandidate) {
          try {
            const lidMapping = (sock as any)?.signalRepository?.lidMapping;
            if (lidMapping && typeof lidMapping.getPNForLID === 'function') {
              const pn = await lidMapping.getPNForLID(lidCandidate);
              resolvedSenderPhone = extractSenderPhoneForPair({
                senderJid: typeof pn === 'string' ? pn : '',
              });
            }
          } catch {
            // fall through to usage prompt if LID cannot be mapped
          }
        }
      }

      if (resolvedSenderPhone) {
        parsed = {
          valid: true,
          phone: resolvedSenderPhone,
          companionMode: parsed.companionMode,
        };
      }
    }

    if (!parsed.valid || !parsed.phone) {
      const usageMsg = formatPairUsageMessage(configuredPrefix, botName);
      const replyText =
        argString.trim().length > 0 && parsed.error && !parsed.companionMode
          ? `❌ *${parsed.error}*\n\n${usageMsg}`
          : usageMsg;
      try {
        const sent = await sock.sendMessage(remoteJid, { text: replyText }, { quoted: quotedMsg });
        if (sent?.key?.id) this.botSentMessageIds.add(sent.key.id);
        this.executedCommandsCount++;
        this.addLog(`⚡ Executed "${configuredPrefix}pair" (usage) for ${senderName} in ${chatDisplay}`, 'info');
      } catch {}
      return;
    }

    const freshSessionBrand =
      pairTenantBrand?.userId
        ? tenantPlatform.getRuntimeBrandByUserId(pairTenantBrand.userId) || pairTenantBrand
        : pairTenantBrand;
    // Only preserve a creator's brand/custom code when `.pair` is run INSIDE that creator's own bot session.
    // Running `.pair` on the main bot must NEVER inherit another creator's custom pairing code!
    const activePairTenantBrand = freshSessionBrand || null;
    if (!activePairTenantBrand && parsed.phone) {
      const liveOnCreator =
        this.hasLiveSelfSession(parsed.phone) &&
        Boolean(tenantPlatform.resolveTenantBrandByPhone(parsed.phone));
      if (!liveOnCreator) {
        tenantPlatform.unbindPhoneFromTenants(parsed.phone);
        this.clearTenantBindingFilesForPhone(parsed.phone);
        flushTenantSnapshotToDbNow();
        this.scheduleSettingsVaultSync(1200);
      }
    }
    const resolvedPairCode = resolveEffectivePairCustomCode({
      explicitCode: parsed.customCode,
      explicitRawCode: parsed.rawCustomCode,
      sessionTenantBrand: freshSessionBrand,
      adminSettings: settings,
    });
    if (!parsed.customCode && resolvedPairCode.customCode) {
      parsed.customCode = resolvedPairCode.customCode;
    }

    // Step 1 of 2: If WhatsApp app mode ('android' vs 'smb_android') has not been selected yet,
    // ask the user whether they are pairing Regular WhatsApp or WhatsApp Business via interactive buttons.
    if (!parsed.companionMode) {
      const pendingPayload = {
        phone: parsed.phone,
        customCode: parsed.customCode,
        rawCustomCode: parsed.rawCustomCode,
        expiresAt: Date.now() + 5 * 60 * 1000,
      };
      this.pendingPairSelections.set(senderKey, pendingPayload);
      this.pendingPairSelections.set(remoteJid, pendingPayload);

      const buttonCodeToken = parsed.rawCustomCode || parsed.customCode;
      const step1 = buildPairStep1InteractiveOptions({
        phone: parsed.phone,
        prefix: configuredPrefix,
        botName,
        ownerName,
        customCode: parsed.customCode,
        buttonCodeToken,
      });

      try {
        let sentPrompt = await this.sendInteractiveMessage(sock, remoteJid, {
          title: step1.title,
          bodyText: step1.bodyText,
          footer: step1.footer,
          buttons: step1.buttons,
          directNativeFlow: true,
        });

        const usedStep1Buttons = Boolean(sentPrompt?.key?.id);
        if (!usedStep1Buttons) {
          try {
            sentPrompt = await sock.sendMessage(
              remoteJid,
              { text: step1.fallbackText },
              { quoted: quotedMsg }
            );
          } catch {
            sentPrompt = await sock.sendMessage(remoteJid, { text: step1.fallbackText });
          }
        }
        if (sentPrompt?.key?.id) this.botSentMessageIds.add(sentPrompt.key.id);

        if (usedStep1Buttons && sentPrompt?.key?.id) {
          const promptId = String(sentPrompt.key.id);
          void (async () => {
            const outcome = await this.waitForInteractiveDeliveryOutcome(promptId, 2200);
            if (shouldSendPairFallbackOnOutcome(outcome)) {
              const fb = await sock
                .sendMessage(remoteJid, { text: step1.fallbackText }, quotedMsg ? { quoted: quotedMsg } : undefined)
                .catch(() => sock.sendMessage(remoteJid, { text: step1.fallbackText }).catch(() => null));
              if (fb?.key?.id) this.botSentMessageIds.add(fb.key.id);
            }
          })();
        }

        this.executedCommandsCount++;
        this.addLog(
          `⚡ Prompted WhatsApp app selection for "${configuredPrefix}pair ${parsed.phone}" (${senderName})`,
          'info'
        );
      } catch {}
      return;
    }

    // Clear pending selection once mode is chosen
    this.pendingPairSelections.delete(senderKey);
    this.pendingPairSelections.delete(remoteJid);

    // Prevent duplicate pairing runs when users rapidly double-tap a Simple/Business button
    const inFlightPairKey = `${sessionId}:${remoteJid}:${parsed.phone}:${parsed.companionMode}`;
    if (this.inFlightPairCommands.has(inFlightPairKey)) {
      return;
    }
    this.inFlightPairCommands.add(inFlightPairKey);

    const selectedAppLabel =
      parsed.companionMode === 'smb_android' ? 'WhatsApp Business' : 'WhatsApp (Simple)';
    const formattedRequestedCustom = parsed.customCode
      ? `${parsed.customCode.slice(0, 4)}-${parsed.customCode.slice(4)}`
      : '';

    let ackSent: any = null;
    try {
      ackSent = await sock.sendMessage(
        remoteJid,
        {
          text: parsed.customCode
            ? `⏳ Pairing *+${parsed.phone}* (*${selectedAppLabel}*) with your custom code *${formattedRequestedCustom}*...`
            : `⏳ Generating live 8-digit *${selectedAppLabel}* pairing code for *+${parsed.phone}*...`,
        },
        { quoted: quotedMsg }
      );
      if (ackSent?.key?.id) this.botSentMessageIds.add(ackSent.key.id);
    } catch {}

    let rawCode = '';
    let expiresIn = 120;

    try {
      // 1. Consult Multi-Server Cluster Load Balancer first when worker nodes are configured
      const rawWorkers = resolveEffectiveClusterWorkerUrls(settings.cluster_worker_urls);
      let routedRemotely = false;
      if (rawWorkers) {
        try {
          const remoteWorkers = await clusterBalancer.getOrProbeWorkers(rawWorkers, settings.render_url);
          const strategy =
            settings.cluster_load_balancer_strategy === 'fill_local_first' ? 'fill_local_first' : 'least_loaded';
          const decision = selectClusterNodeForPairing({
            phone: parsed.phone,
            strategy,
            localNode: {
              activeSessions: this.getActiveSessionCount(),
              maxSessions: this.getMaxLocalSessionCapacity(),
              memoryPressure: this.getMemoryPressureLevel(),
              hasPhonePairedLocally: this.isPhonePairedLocally(parsed.phone),
            },
            remoteWorkers,
            stickyPhoneWorkerMap: clusterBalancer.getStickyPhoneMap(),
          });

          if (decision.target === 'remote' && decision.workerUrl) {
            await clusterBalancer.ensureWorkerSyncedBestEffort(
              decision.workerUrl,
              Math.max(0, parseInt(decision.nodeId, 10) - 2)
            );
            const selfPrimaryOrigin = (
              settings.render_url ||
              keepAliveService.getStatus().renderUrl ||
              (process.env.HEROKU_APP_NAME ? `https://${process.env.HEROKU_APP_NAME}.herokuapp.com` : '') ||
              ''
            ).trim();
            const forwarded = await clusterBalancer.forwardPairingRequestToWorker({
              workerUrl: decision.workerUrl,
              nodeName: decision.nodeName,
              phone: parsed.phone,
              customCode: parsed.customCode,
              mode: parsed.companionMode,
              primaryOrigin: selfPrimaryOrigin || undefined,
              ...(activePairTenantBrand ? { tenantBrand: activePairTenantBrand } : { mainSiteUnbind: true }),
            });
            rawCode = forwarded.code;
            expiresIn = forwarded.expiresIn;
            routedRemotely = true;
            this.addLog(
              `🌐 Load-balanced .pair (${parsed.companionMode}) for +${parsed.phone} to ${decision.nodeName} (${decision.workerUrl})`,
              'success'
            );
          }
        } catch (clusterErr: any) {
          this.addLog(
            `Cluster worker pair forward notice for +${parsed.phone}: ${clusterErr?.message} — falling back to local node`,
            'warn'
          );
        }
      }

      if (!routedRemotely) {
        const pairBindingMeta: TenantQrBindingMeta = activePairTenantBrand
          ? {
              tenantUserId: activePairTenantBrand.userId || undefined,
              tenantBrand: activePairTenantBrand,
              updatedAt: Date.now(),
            }
          : {
              mainSiteOnly: true,
              updatedAt: Date.now(),
            };
        if (activePairTenantBrand && !this.hasLiveSelfSession(parsed.phone)) {
          tenantPlatform.registerExternalPhoneBrand(parsed.phone, activePairTenantBrand);
        }
        // Execute directly on this live WhatsApp backend
        try {
          rawCode = await this.requestPairingCode(
            parsed.phone,
            parsed.customCode,
            parsed.companionMode,
            pairBindingMeta
          );
        } catch (localErr: any) {
          const isRateLimit = /rate-limit|429|wait 2/i.test(String(localErr?.message || ''));
          if (isRateLimit) {
            throw localErr;
          }
          this.addLog(
            `Local pair attempt failed for +${parsed.phone}: ${localErr?.message || 'Socket error'} — trying Render API fallback`,
            'warn'
          );
          const apiUrl = resolveRenderPairingApiUrl(settings);
          const resp = await axios.post(
            apiUrl,
            {
              phone: parsed.phone,
              mode: parsed.companionMode,
              ...(parsed.customCode ? { customCode: parsed.customCode } : {}),
              ...(activePairTenantBrand ? { tenantBrand: activePairTenantBrand } : {}),
            },
            { timeout: 35000 }
          );
          const candidate = String(resp.data?.code || resp.data?.data?.pairingCode || '')
            .replace(/[^a-zA-Z0-9]/g, '')
            .toUpperCase();
          if (candidate.length >= 6) {
            rawCode = candidate;
            if (typeof resp.data?.expiresIn === 'number' && resp.data.expiresIn > 0) {
              expiresIn = resp.data.expiresIn;
            }
          } else {
            throw localErr;
          }
        }
      }

      const primaryPortalBase = (
        settings.primary_server_url ||
        settings.render_url ||
        'https://alixbot.site'
      )
        .trim()
        .replace(/\/+$/, '');
      const portalUrl = pairTenantBrand?.slug
        ? `${primaryPortalBase}/pair/${pairTenantBrand.slug}`
        : 'https://alixbot.site';

      const step2 = buildPairStep2InteractiveOptions({
        phone: parsed.phone,
        rawCode,
        expiresIn,
        botName,
        ownerName,
        isCustomCode: Boolean(parsed.customCode),
        adjustedFrom:
          parsed.rawCustomCode && parsed.rawCustomCode !== rawCode
            ? parsed.rawCustomCode
            : undefined,
        companionMode: parsed.companionMode,
        portalUrl,
      });

      // Send clean direct native_flow Copy Code + Open Pairing Portal card (gifted-btns compatible)
      const sentCard = await this.sendInteractiveMessage(sock, remoteJid, {
        title: step2.title,
        bodyText: step2.bodyText,
        footer: step2.footer,
        buttons: step2.buttons,
        directNativeFlow: true,
      });

      const usedButtonCard = Boolean(sentCard?.key?.id);
      if (usedButtonCard) {
        if (sentCard?.key?.id) this.botSentMessageIds.add(sentCard.key.id);

        // Reuse the temporary "Generating..." bubble in place for effortless tap-to-copy
        // instead of emitting duplicate summary or extra messages.
        let editedAckToCode = false;
        if (ackSent?.key) {
          const editedAck = await sock
            .sendMessage(remoteJid, {
              text: rawCode,
              edit: ackSent.key,
            })
            .catch(() => null);
          if (editedAck?.key?.id) {
            this.botSentMessageIds.add(editedAck.key.id);
            editedAckToCode = true;
          }
        }
        if (!editedAckToCode) {
          const copyOnlySent = await sock.sendMessage(remoteJid, { text: rawCode }).catch(() => null);
          if (copyOnlySent?.key?.id) this.botSentMessageIds.add(copyOnlySent.key.id);
        }

        // Only send the plain-text fallback card if WhatsApp explicitly reports a delivery error
        // for the interactive card — never on a slow DELIVERY_ACK timeout.
        const cardId = String(sentCard.key.id);
        void (async () => {
          const outcome = await this.waitForInteractiveDeliveryOutcome(cardId, 2200);
          if (shouldSendPairFallbackOnOutcome(outcome)) {
            const fallbackCardSent = await sock
              .sendMessage(remoteJid, { text: step2.fallbackText }, quotedMsg ? { quoted: quotedMsg } : undefined)
              .catch(() => sock.sendMessage(remoteJid, { text: step2.fallbackText }).catch(() => null));
            if (fallbackCardSent?.key?.id) this.botSentMessageIds.add(fallbackCardSent.key.id);
          }
        })();
      } else {
        // Interactive relay failed synchronously: reuse the "Generating..." bubble for the full
        // fallback text card (or send it once if edit fails).
        let editedAckToFallback = false;
        if (ackSent?.key) {
          const editedAck = await sock
            .sendMessage(remoteJid, {
              text: step2.fallbackText,
              edit: ackSent.key,
            })
            .catch(() => null);
          if (editedAck?.key?.id) {
            this.botSentMessageIds.add(editedAck.key.id);
            editedAckToFallback = true;
          }
        }
        if (!editedAckToFallback) {
          let fallbackSent: any = null;
          try {
            fallbackSent = await sock.sendMessage(
              remoteJid,
              { text: step2.fallbackText },
              { quoted: quotedMsg }
            );
          } catch {
            fallbackSent = await sock.sendMessage(remoteJid, { text: step2.fallbackText }).catch(() => null);
          }
          if (fallbackSent?.key?.id) this.botSentMessageIds.add(fallbackSent.key.id);
        }
      }

      this.executedCommandsCount++;
      this.addLog(
        `⚡ Executed "${configuredPrefix}pair ${parsed.phone} (${selectedAppLabel})" -> [${step2.formattedDisplay}] for ${senderName}`,
        'success'
      );
    } catch (err: any) {
      const errMsg = err?.message || 'Unable to generate pairing code right now.';
      const failText = `❌ *Pairing Failed for +${parsed.phone}*\n_${errMsg}_\n\n💡 Make sure the number includes country code (e.g. *${configuredPrefix}pair 923001234567*) and try again.`;
      this.addLog(`WhatsApp .pair failed for +${parsed.phone}: ${errMsg}`, 'error');
      try {
        let updatedFail = false;
        if (ackSent?.key) {
          const editedFail = await sock
            .sendMessage(remoteJid, { text: failText, edit: ackSent.key })
            .catch(() => null);
          if (editedFail?.key?.id) {
            this.botSentMessageIds.add(editedFail.key.id);
            updatedFail = true;
          }
        }
        if (!updatedFail) {
          const failSent = await sock.sendMessage(
            remoteJid,
            { text: failText },
            { quoted: quotedMsg }
          );
          if (failSent?.key?.id) this.botSentMessageIds.add(failSent.key.id);
        }
      } catch {}
    } finally {
      this.inFlightPairCommands.delete(inFlightPairKey);
    }
  }

  /**
   * Removes any stale `tenant_binding.json` from local session directories for a phone
   * when that phone is explicitly unbound back to the Main Bot portal.
   */
  public clearTenantBindingFilesForPhone(phone?: string | null): void {
    const cleanPhone = String(phone || '')
      .split('@')[0]
      .split(':')[0]
      .replace(/\D/g, '');
    if (!cleanPhone) return;
    try {
      const secDir = path.join(this.dataRoot, 'sessions', cleanPhone);
      writeTenantBinding(secDir, null);
      const primaryPhone = String(this.phoneNumber || '').replace(/\D/g, '');
      if (primaryPhone && primaryPhone === cleanPhone) {
        writeTenantBinding(this.sessionDir, null);
      }
      const existingSec = this.secondarySessions.get(cleanPhone);
      if (existingSec?.dir) {
        writeTenantBinding(existingSec.dir, null);
      }
    } catch {}
  }

  /**
   * Probes whether a target WhatsApp number is registered on WhatsApp Business (`w:biz`)
   * using any live connected socket (with 10-minute cache and 1.5s timeout).
   * Prevents "Couldn't link device" when a WhatsApp Business user requests a pairing code
   * under the default Regular WhatsApp (`android`) mode.
   */
  private async detectBusinessAccountCompanionMode(
    cleanPhone: string,
    initialMode: CompanionMode
  ): Promise<CompanionMode> {
    if (initialMode !== 'android' || !cleanPhone || !/^\d{7,16}$/.test(cleanPhone)) {
      return initialMode;
    }

    const now = Date.now();
    const cached = this.businessAccountCache.get(cleanPhone);
    if (cached && now - cached.checkedAt < 10 * 60 * 1000) {
      return cached.isBusiness ? 'smb_android' : initialMode;
    }

    let probeSock: WASocket | null = null;
    if (this.sock && this.connectionState === 'open' && (this.sock as any)?.ws?.isOpen) {
      probeSock = this.sock;
    } else {
      for (const entry of this.secondarySessions.values()) {
        if ((entry.sock as any)?.ws?.isOpen && typeof (entry.sock as any)?.getBusinessProfile === 'function') {
          probeSock = entry.sock;
          break;
        }
      }
    }

    if (!probeSock || typeof (probeSock as any).getBusinessProfile !== 'function') {
      return initialMode;
    }

    try {
      const jid = `${cleanPhone}@s.whatsapp.net`;
      const profile = await Promise.race([
        (probeSock as any).getBusinessProfile(jid),
        new Promise<null>((resolve) => {
          const t = setTimeout(() => resolve(null), 1500);
          if (typeof t.unref === 'function') t.unref();
        }),
      ]);
      const isBusiness = isBusinessProfileDetected(profile);
      this.businessAccountCache.set(cleanPhone, { isBusiness, checkedAt: now });
      if (this.businessAccountCache.size > 500) {
        const oldestKey = this.businessAccountCache.keys().next().value;
        if (oldestKey) this.businessAccountCache.delete(oldestKey);
      }
      if (isBusiness) {
        this.addLog(
          `Auto-detected WhatsApp Business account for +${cleanPhone}; upgrading pairing handshake to SMB_ANDROID.`,
          'info'
        );
        return 'smb_android';
      }
    } catch {
      // Non-fatal: keep requested mode if w:biz lookup fails or is throttled
    }

    return initialMode;
  }

  private recordAndroidPairFailure(phone: string, mode: CompanionMode): void {
    const clean = String(phone || '').replace(/\D/g, '');
    if (!clean) return;
    if (mode === 'android') {
      this.androidPairFailureByPhone.set(clean, Date.now());
      if (this.androidPairFailureByPhone.size > 500) {
        const oldestKey = this.androidPairFailureByPhone.keys().next().value;
        if (oldestKey) this.androidPairFailureByPhone.delete(oldestKey);
      }
    } else if (mode === 'smb_android') {
      this.smbPairFailureByPhone.set(clean, Date.now());
      if (this.smbPairFailureByPhone.size > 500) {
        const oldestKey = this.smbPairFailureByPhone.keys().next().value;
        if (oldestKey) this.smbPairFailureByPhone.delete(oldestKey);
      }
    }
  }

  private clearAndroidPairFailure(phone: string): void {
    const clean = String(phone || '').replace(/\D/g, '');
    if (!clean) return;
    this.androidPairFailureByPhone.delete(clean);
    this.smbPairFailureByPhone.delete(clean);
  }

  private recordPairingDiagnostic(
    phone: string,
    stage:
      | 'code_ready'
      | 'code_entered'
      | 'companion_finish_error'
      | 'stream_error'
      | 'failure'
      | 'timeout_after_code_entry'
      | 'paired',
    mode?: CompanionMode,
    code?: string | number | null,
    message?: string
  ): void {
    const clean = String(phone || '').replace(/\D/g, '');
    if (!clean) return;
    this.pairingDiagnosticsByPhone.set(clean, {
      stage,
      mode,
      code: code ?? null,
      message: message ? String(message).slice(0, 220) : undefined,
      updatedAt: Date.now(),
    });
    if (this.pairingDiagnosticsByPhone.size > 500) {
      const oldestKey = this.pairingDiagnosticsByPhone.keys().next().value;
      if (oldestKey) this.pairingDiagnosticsByPhone.delete(oldestKey);
    }
  }

  public getPairingDiagnostic(phone: string) {
    const clean = String(phone || '').replace(/\D/g, '');
    if (!clean) return null;
    return this.pairingDiagnosticsByPhone.get(clean) || null;
  }

  public async requestPairingCode(
    phone: string,
    requestedCustomCode?: string,
    requestedMode?: CompanionMode,
    pairingBinding?: TenantQrBindingMeta | null
  ): Promise<string> {
    const cleanPhone = normalizePhoneNumber(phone);
    const initialMode: CompanionMode = resolvePairingCompanionMode(requestedMode);
    const nowTs = Date.now();
    const PAIR_FALLBACK_TTL_MS = PAIR_RETRY_FALLBACK_TTL_MS;
    const lastAndroidFailAt = this.androidPairFailureByPhone.get(cleanPhone) ?? null;
    const lastSmbFailAt = this.smbPairFailureByPhone.get(cleanPhone) ?? null;
    const hasActiveAndroidFail =
      lastAndroidFailAt !== null && nowTs - lastAndroidFailAt >= 0 && nowTs - lastAndroidFailAt < PAIR_FALLBACK_TTL_MS;
    const hasActiveSmbFail =
      lastSmbFailAt !== null && nowTs - lastSmbFailAt >= 0 && nowTs - lastSmbFailAt < PAIR_FALLBACK_TTL_MS;
    // Detect Business accounts on fresh attempts so they get SMB_ANDROID (smooth Business
    // pairing + native .vv). Skip auto-upgrade if this phone recently failed so retry falls
    // back cleanly to Chrome Web.
    const detectedMode: CompanionMode =
      hasActiveAndroidFail || hasActiveSmbFail
        ? initialMode
        : await this.detectBusinessAccountCompanionMode(cleanPhone, initialMode);
    const companionMode: CompanionMode =
      initialMode === 'android' && hasActiveSmbFail && !hasActiveAndroidFail
        ? 'chrome'
        : shouldBypassAndroidOnPairingRetry({
            requestedMode: detectedMode,
            lastAndroidPairFailureAt: lastAndroidFailAt,
            lastSmbPairFailureAt: lastSmbFailAt,
            now: nowTs,
            ttlMs: PAIR_FALLBACK_TTL_MS,
          });
    if (companionMode !== detectedMode) {
      this.addLog(
        `Auto-switching retry for +${cleanPhone} from ${describeCompanionMode(detectedMode)} to ${describeCompanionMode(companionMode)} after recent pairing stall/rejection so linking finishes cleanly.`,
        'warn'
      );
    }
    const handshakeMode: CompanionMode = resolvePairingHandshakeMode(companionMode);

    // Determine custom pairing code ONLY when explicitly passed by the caller
    // (Tenant portal/dashboard, explicit user input, or enabled Admin Panel default).
    // Never silently pull another creator's customPairingCode from phoneToTenantCache!
    const settings = botDb.getSettings();
    const isCustomEnabled = settings.custom_pairing_code_enabled === 'true';
    let targetCode: string | undefined = undefined;

    if (requestedCustomCode && requestedCustomCode.trim()) {
      const sanitized = sanitizePairingCode(requestedCustomCode.trim());
      if (/^[1-9A-HJ-NP-TV-Z]{8}$/.test(sanitized)) {
        targetCode = sanitized;
      }
    } else if (isCustomEnabled && settings.custom_pairing_code) {
      const sanitized = sanitizePairingCode(settings.custom_pairing_code);
      if (/^[1-9A-HJ-NP-TV-Z]{8}$/.test(sanitized)) {
        targetCode = sanitized;
      }
    }

    // Never destroy an active primary session OR another user's live primary pairing handshake!
    const otherPrimaryPairingActive =
      !this.hasRegisteredSession() &&
      ((this.connectionState === 'pairing' &&
        Boolean(this.pairingCode) &&
        Boolean(this.phoneNumber) &&
        this.phoneNumber !== cleanPhone &&
        Date.now() - this.pairingCodeGeneratedAt < 160_000 &&
        Boolean((this.sock as any)?.ws?.isOpen)) ||
        (this.isPairingInProgress && this.phoneNumber !== cleanPhone));

    if (this.connectionState === 'open' || this.hasRegisteredSession() || otherPrimaryPairingActive) {
      return await this.createEphemeralPairingCodeSession(
        cleanPhone,
        targetCode,
        companionMode,
        true,
        new Set([cleanPhone]),
        pairingBinding
      );
    }

    // Prevent duplicate simultaneous pairing requests for the exact same primary number
    if (this.isPairingInProgress) {
      throw new Error('A pairing request is currently in progress. Please check WhatsApp or wait a moment.');
    }

    // Brief 2.5s guard ONLY for accidental double-clicks when the phone has not touched the handshake yet
    if (
      this.connectionState === 'pairing' &&
      this.pairingCode &&
      this.phoneNumber === cleanPhone &&
      shouldReuseActivePairingSession({
        createdAt: this.pairingCodeGeneratedAt,
        wsOpen: Boolean((this.sock as any)?.ws?.isOpen),
        existingCustomCode: this.pairingCode,
        requestedCustomCode: targetCode || this.pairingCode,
        existingHandshakeMode: readCompanionMode(this.sessionDir),
        requestedHandshakeMode: handshakeMode,
        primaryHelloSeen: this.primaryPairHelloSeen,
        pairAccepted: this.welcomeMessageSent,
      })
    ) {
      this.addLog(`Reusing live primary pairing code ${this.pairingCode} for +${cleanPhone}.`, 'info');
      return this.pairingCode;
    }

    this.isPairingInProgress = true;
    this.pendingPrimaryPairMethod = 'code';
    this.primaryPreOpenLoginAttempts = 0;
    this.primaryPairHelloSeen = false;
    this.phoneNumber = cleanPhone;
    this.welcomeMessageSent = false;

    this.addLog(
      `Initiating pairing handshake for WhatsApp: +${cleanPhone}${targetCode ? ` with custom code [${targetCode}]` : ''} (${describeCompanionMode(handshakeMode)})...`,
      'info'
    );

    try {
      const attemptedPhones = new Set<string>([cleanPhone]);
      let activePhone = cleanPhone;
      let activeHandshakeMode: CompanionMode = handshakeMode;
      let allowChromeFallback = true;
      let allowTransientRetry = true;
      let code = '';

      while (true) {
        this.phoneNumber = activePhone;
        // Clean up previous socket and any stale/unlinked session files so a fresh, clean cryptographic keypair is generated
        this.cleanSessionFolder();
        botDb.deleteSessionBackup(activePhone);
        botDb.deleteSessionAuthFiles(activePhone);
        try {
          const backupFile = path.join(this.dataRoot, 'session_backup.json');
          if (fs.existsSync(backupFile)) fs.unlinkSync(backupFile);
          const fullBackupFile = path.join(this.dataRoot, 'session_full_backup.json');
          if (fs.existsSync(fullBackupFile)) fs.unlinkSync(fullBackupFile);
        } catch {}

        // Initialize socket & wait for `u.qr` (with 1 automatic live-version retry if WhatsApp drops with 405/408/515)
        let sock!: WASocket;
        for (let attempt = 1; attempt <= 2; attempt++) {
          if (attempt === 2) {
            this.cachedWaVersion = null;
            this.cleanSessionFolder();
          }
          if (pairingBinding && (pairingBinding.mainSiteOnly || pairingBinding.tenantUserId || pairingBinding.tenantBrand)) {
            writeTenantBinding(this.sessionDir, pairingBinding);
          } else {
            ensureTenantBindingFileForPhone(this.sessionDir, activePhone);
          }
          sock = await this.initWhatsApp(activePhone, activeHandshakeMode);

          let handshakeCloseCode: number | undefined;
          try {
            await new Promise<void>((resolve, reject) => {
              let isDone = false;
              const timeout = setTimeout(() => {
                if (!isDone) {
                  isDone = true;
                  sock.ev.off('connection.update', onUpdate);
                  if ((sock as any).ws?.isOpen && attempt === 2) {
                    resolve();
                  } else {
                    handshakeCloseCode = 408;
                    reject(new Error('WhatsApp server handshake timed out. Please retry in a few seconds.'));
                  }
                }
              }, 15000);

              const onUpdate = (u: Partial<ConnectionState> & { qr?: string }) => {
                if (u.qr || u.connection === 'open') {
                  if (!isDone) {
                    isDone = true;
                    clearTimeout(timeout);
                    sock.ev.off('connection.update', onUpdate);
                    setTimeout(resolve, 450);
                  }
                } else if (u.connection === 'close') {
                  if (!isDone) {
                    isDone = true;
                    clearTimeout(timeout);
                    sock.ev.off('connection.update', onUpdate);
                    handshakeCloseCode = (u.lastDisconnect?.error as any)?.output?.statusCode;
                    if (handshakeCloseCode === 405) {
                      this.cachedWaVersion = null;
                    }
                    reject(
                      new Error(
                        `WhatsApp connection dropped before pairing code could be established${handshakeCloseCode ? ` (code ${handshakeCloseCode})` : ''}.`
                      )
                    );
                  }
                }
              };

              sock.ev.on('connection.update', onUpdate);
            });
            break;
          } catch (handshakeErr) {
            if (
              attempt === 1 &&
              (handshakeCloseCode === 405 || handshakeCloseCode === 408 || handshakeCloseCode === 515)
            ) {
              this.addLog(
                `Primary pairing handshake dropped (code ${handshakeCloseCode}). Retrying with refreshed live WA Web version...`,
                'warn'
              );
              continue;
            }
            throw handshakeErr;
          }
        }

        if (sock.authState?.creds?.registered) {
          this.addLog('Account is already registered in this session.', 'info');
          this.isPairingInProgress = false;
          throw new Error('This session is already registered. Reset session if you want to link a different number.');
        }

        // Single-shot verified pairing IQ per clean socket (attach stage/error listeners BEFORE sending!)
        const recordPrimaryDiag = (
          stage:
            | 'code_ready'
            | 'code_entered'
            | 'companion_finish_error'
            | 'stream_error'
            | 'failure'
            | 'timeout_after_code_entry'
            | 'paired',
          diagCode?: string | number | null,
          diagMessage?: string
        ) => {
          this.recordPairingDiagnostic(cleanPhone, stage, activeHandshakeMode, diagCode, diagMessage);
          if (activePhone !== cleanPhone) {
            this.recordPairingDiagnostic(activePhone, stage, activeHandshakeMode, diagCode, diagMessage);
          }
        };
        const recordPrimaryFailureBoth = () => {
          this.recordAndroidPairFailure(cleanPhone, activeHandshakeMode);
          if (activePhone !== cleanPhone) {
            this.recordAndroidPairFailure(activePhone, activeHandshakeMode);
          }
        };
        const attachPrimaryWsListeners = () => {
          try {
            const markPrimaryErrorAndCleanup = (
              stage: 'companion_finish_error' | 'stream_error' | 'failure',
              codeVal: string | number,
              diagMsg: string,
              logMsg: string,
              logLevel: 'warn' | 'error'
            ) => {
              this.primaryPairHelloSeen = true;
              if (this.primaryPairHelloWatchdog) {
                clearTimeout(this.primaryPairHelloWatchdog);
                this.primaryPairHelloWatchdog = null;
              }
              recordPrimaryFailureBoth();
              recordPrimaryDiag(stage, codeVal, diagMsg);
              this.addLog(logMsg, logLevel);
              if (!this.welcomeMessageSent && !this.isCredsPaired((sock as any)?.authState?.creds)) {
                this.pairingCode = null;
                this.setConnectionState('idle');
                const cleanupTimer = setTimeout(() => {
                  if (this.sock === sock && !this.welcomeMessageSent) {
                    try {
                      sock?.ev?.removeAllListeners('connection.update');
                      sock?.ev?.removeAllListeners('creds.update');
                      sock?.end(undefined);
                    } catch {}
                    if (this.sock === sock) {
                      this.sock = null;
                    }
                  }
                }, 150);
                if (cleanupTimer.unref) cleanupTimer.unref();
              }
            };
            (sock as any)?.ws?.on?.('CB:notification,type:link_code_companion_reg', (node: any) => {
              if (this.sock !== sock) return;
              const regChild = Array.isArray(node?.content)
                ? node.content.find((c: any) => c?.tag === 'link_code_companion_reg')
                : null;
              const stage = String(regChild?.attrs?.stage || '');
              if (stage && stage !== 'primary_hello') return;
              this.primaryPairHelloSeen = true;
              recordPrimaryDiag('code_entered', null, 'Code entered on phone — completing WhatsApp handshake…');
              this.addLog(`Phone entered pairing code for +${activePhone} — completing companion_finish handshake...`, 'info');
              if (!this.primaryPairHelloWatchdog && !this.welcomeMessageSent) {
                this.primaryPairHelloWatchdog = setTimeout(() => {
                  this.primaryPairHelloWatchdog = null;
                  if (this.sock !== sock || this.connectionState === 'open' || this.welcomeMessageSent || this.isShuttingDown) {
                    return;
                  }
                  const liveCreds = (sock as any)?.authState?.creds;
                  if (this.isCredsPaired(liveCreds)) {
                    const curMode = readCompanionMode(this.sessionDir);
                    const aligned = reconcileCompanionModeWithCredsPlatform(curMode, liveCreds?.platform);
                    if (aligned !== curMode) {
                      writeCompanionMode(this.sessionDir, aligned);
                    } else if (aligned !== 'chrome') {
                      this.primaryPreOpenLoginAttempts = Math.max(1, this.primaryPreOpenLoginAttempts);
                    }
                    this.addLog(
                      `Primary pairing socket stalled >28s after primary_hello for +${activePhone} — handing off directly to finalize connection.`,
                      'warn'
                    );
                    this.schedulePrimaryReconnect(150, 'Finalizing primary WhatsApp login handshake...');
                  } else {
                    recordPrimaryFailureBoth();
                    const existingDiag = this.getPairingDiagnostic(cleanPhone) || this.getPairingDiagnostic(activePhone);
                    const hasTerminalDiag =
                      existingDiag &&
                      (existingDiag.stage === 'companion_finish_error' ||
                        existingDiag.stage === 'stream_error' ||
                        existingDiag.stage === 'failure');
                    if (!hasTerminalDiag) {
                      recordPrimaryDiag(
                        'timeout_after_code_entry',
                        '408',
                        'WhatsApp did not finish linking within 28s after entering the code. Tap Generate Code again — compatibility mode will be used automatically.'
                      );
                    }
                    this.addLog(
                      `Primary pairing confirmation stalled >28s after code entry for +${activePhone} (${describeCompanionMode(activeHandshakeMode)}, no pair-success received). Cleaning up so next retry starts cleanly.`,
                      'warn'
                    );
                    this.pairingCode = null;
                    this.setConnectionState('idle');
                    try {
                      sock?.ev?.removeAllListeners('connection.update');
                      sock?.ev?.removeAllListeners('creds.update');
                      sock?.end(undefined);
                    } catch {}
                    if (this.sock === sock) {
                      this.sock = null;
                    }
                  }
                }, 28_000);
                if (this.primaryPairHelloWatchdog.unref) this.primaryPairHelloWatchdog.unref();
              }
            });
            (sock as any)?.ws?.on?.('__alix_pair_error', (info: any) => {
              if (this.sock !== sock) return;
              const codeVal = info?.code ?? 'unknown';
              const msgVal = info?.message || 'rejected';
              markPrimaryErrorAndCleanup(
                'companion_finish_error',
                codeVal,
                `WhatsApp rejected pairing confirmation (code ${codeVal}). Tap Generate Code again — compatibility mode will be used automatically.`,
                `Primary pairing confirmation error for +${activePhone} (${info?.stage || 'companion_finish'}, code ${codeVal}): ${msgVal}`,
                'error'
              );
            });
            (sock as any)?.ws?.on?.('CB:stream:error', (node: any) => {
              const errCode = String(node?.attrs?.code || '');
              if (this.sock === sock && errCode && errCode !== '515') {
                markPrimaryErrorAndCleanup(
                  'stream_error',
                  errCode,
                  `WhatsApp closed the pairing link (code ${errCode}). Tap Generate Code again — compatibility mode will be used automatically.`,
                  `Primary WhatsApp pairing stream:error for +${activePhone} (${describeCompanionMode(activeHandshakeMode)}, code ${errCode})`,
                  'warn'
                );
              }
            });
            (sock as any)?.ws?.on?.('CB:failure', (node: any) => {
              if (this.sock !== sock) return;
              const reason = String(node?.attrs?.reason || 'unknown');
              const location = String(node?.attrs?.location || '');
              markPrimaryErrorAndCleanup(
                'failure',
                reason,
                `WhatsApp refused linking (reason ${reason}${location ? `, ${location}` : ''}). Tap Generate Code again — compatibility mode will be used automatically.`,
                `Primary WhatsApp pairing failure for +${activePhone} (${describeCompanionMode(activeHandshakeMode)}, reason ${reason}${location ? `, loc ${location}` : ''})`,
                'warn'
              );
            });
            sock?.ev?.on('creds.update', (u: any) => {
              if (this.sock === sock && (u?.registered || sock?.authState?.creds?.registered)) {
                this.primaryPairHelloSeen = true;
              }
            });
          } catch {}
        };
        try {
          code = await requestVerifiedPairingCode(
            sock,
            activePhone,
            targetCode,
            activeHandshakeMode,
            attachPrimaryWsListeners
          );
          break;
        } catch (iqErr: any) {
          const decision = classifyWhatsAppPairingError(iqErr, activePhone);
          if (decision.retryAlternatePhone) {
            const nextCandidate = getAlternateWhatsAppPairingPhones(activePhone).find(
              (cand) => !attemptedPhones.has(cand)
            );
            if (nextCandidate) {
              attemptedPhones.add(nextCandidate);
              this.addLog(
                `WhatsApp rejected +${activePhone} (${decision.iqCode || 'JID'}). Auto-retrying country format +${nextCandidate}...`,
                'warn'
              );
              activePhone = nextCandidate;
              continue;
            }
          }
          if (
            shouldFallbackToChromeOnPairingIqError({
              iqCode: decision.iqCode,
              companionMode: activeHandshakeMode,
              allowChromeFallback,
            })
          ) {
            allowChromeFallback = false;
            recordPrimaryFailureBoth();
            this.addLog(
              `WhatsApp returned ${decision.iqCode} on ${describeCompanionMode(activeHandshakeMode)} for +${activePhone}. Auto-retrying with Chrome Web compatibility mode...`,
              'warn'
            );
            activeHandshakeMode = 'chrome';
            continue;
          }
          if (decision.retryTransient && allowTransientRetry) {
            allowTransientRetry = false;
            this.cachedWaVersion = null;
            this.addLog(
              `Transient pairing IQ failure for +${activePhone} (${decision.iqCode || 'timeout'}). Retrying with fresh socket...`,
              'warn'
            );
            continue;
          }
          throw new Error(decision.userMessage);
        }
      }

      if (!code || typeof code !== 'string' || code.length < 6) {
        throw new Error('Failed to generate genuine WhatsApp pairing code. Please check your phone number and try again.');
      }

      this.pairingCode = code;
      this.pairingCodeGeneratedAt = Date.now();
      this.connectionState = 'pairing';
      this.recordPairingDiagnostic(cleanPhone, 'code_ready', activeHandshakeMode, null, 'Pairing code ready — enter it on your phone.');
      this.addLog(
        `Pairing code generated: ${code}${targetCode ? ` (Custom Code: ${targetCode})` : ''}. Enter in WhatsApp Linked Devices now!`,
        'success'
      );
      return code;
    } catch (err: any) {
      this.addLog(`Failed to request pairing code: ${err.message}`, 'error');
      throw err;
    } finally {
      this.isPairingInProgress = false;
    }
  }

  public async requestQrSession(
    requestedMode: CompanionMode = 'android',
    tenantBinding?: TenantQrBindingMeta | null
  ): Promise<{ qr: string; expiresIn: number; isolated?: boolean; companionMode?: CompanionMode }> {
    const companionMode: CompanionMode = resolveQrCompanionMode(requestedMode);
    // If primary bot is already connected, has a registered session, or is a tenant QR session,
    // never block QR generation and never wipe the primary session — spin up an isolated ephemeral QR socket instead.
    if (
      this.connectionState === 'open' ||
      this.hasRegisteredSession() ||
      tenantBinding?.tenantUserId ||
      tenantBinding?.tenantBrand
    ) {
      return await this.createEphemeralQrSession(companionMode, tenantBinding);
    }

    const activeWsOpen = Boolean(this.sock && (this.sock as any).ws?.isOpen);
    if (
      activeWsOpen &&
      this.latestQr &&
      Date.now() - this.latestQrAt < 25000 &&
      readCompanionMode(this.sessionDir) === companionMode
    ) {
      const remaining = Math.max(15, 60 - Math.floor((Date.now() - this.latestQrAt) / 1000));
      return { qr: this.latestQr, expiresIn: remaining, companionMode };
    }

    this.pendingPrimaryPairMethod = 'qr';
    this.primaryPreOpenLoginAttempts = 0;
    this.addLog(
      `Initiating live QR pairing session (${describeCompanionMode(companionMode)})...`,
      'info'
    );
    this.cleanSessionFolder();
    writeCompanionMode(this.sessionDir, companionMode);
    writeTenantBinding(this.sessionDir, { mainSiteOnly: true, updatedAt: Date.now() });
    const sock = await this.initWhatsApp();

    const qrString = await new Promise<string>((resolve, reject) => {
      let isDone = false;

      const timeout = setTimeout(() => {
        if (!isDone) {
          isDone = true;
          sock.ev.off('connection.update', onUpdate);
          if (this.latestQr && Date.now() - this.latestQrAt < 25000) {
            resolve(this.latestQr);
          } else {
            reject(new Error('WhatsApp QR handshake timed out. Please tap Generate Live QR Code again.'));
          }
        }
      }, 15000);

      const onUpdate = (u: Partial<ConnectionState> & { qr?: string }) => {
        if (u.qr && !isDone) {
          isDone = true;
          clearTimeout(timeout);
          sock.ev.off('connection.update', onUpdate);
          this.latestQr = u.qr;
          this.latestQrAt = Date.now();
          this.connectionState = 'pairing';
          this.addLog('Live WhatsApp QR session payload generated.', 'success');
          resolve(u.qr);
        } else if (u.connection === 'close' && !isDone) {
          isDone = true;
          clearTimeout(timeout);
          sock.ev.off('connection.update', onUpdate);
          this.addLog('QR socket closed during handshake before QR was generated.', 'warn');
          reject(new Error('WhatsApp QR connection closed before QR was generated. Please retry.'));
        }
      };

      sock.ev.on('connection.update', onUpdate);
    });

    return { qr: qrString, expiresIn: 60, companionMode };
  }

  /**
   * Resolves a connected socket's own authenticated WhatsApp phone number & Self-DM JID
   * strictly from its paired credentials (`authState.creds.me.id` / `sock.user.id`).
   * Guarantees that `sock.sendMessage(selfJid, ...)` can ONLY ever deliver into that
   * user's own private Self-DM ("You" / Message Yourself) and NEVER from one user's number to another.
   */
  private resolveSocketAuthenticatedSelf(
     candidateSock: WASocket | null | undefined
  ): { phone: string; selfJid: string; displayName: string } | null {
    if (!candidateSock || typeof candidateSock.sendMessage !== 'function') return null;
    const ws = (candidateSock as any).ws;
    const wsState = ws?.readyState;
    if (wsState === 2 || wsState === 3 || ws?.isOpen === false) return null;

    const creds = (candidateSock as any)?.authState?.creds;
    if (creds && !this.isCredsPaired(creds)) {
      return null;
    }

    const rawMeId = String(creds?.me?.id || candidateSock.user?.id || '').trim();
    if (!rawMeId || rawMeId.endsWith('@lid')) {
      return null;
    }

    const cleanPhone = rawMeId.split(':')[0].split('@')[0].replace(/\D/g, '');
    if (!/^\d{7,16}$/.test(cleanPhone)) {
      return null;
    }

    const rawName = String(creds?.me?.name || candidateSock.user?.name || '').trim();
    const displayName = rawName && rawName !== '~' ? rawName : `+${cleanPhone}`;

    return {
      phone: cleanPhone,
      selfJid: `${cleanPhone}@s.whatsapp.net`,
      displayName,
    };
  }

  /**
   * Collects every live, authenticated WhatsApp session on this server keyed by
   * its own verified phone number.
   */
  public getLiveSelfSessionMap(): Map<
    string,
    { phone: string; selfJid: string; displayName: string; sock: WASocket; isPrimary: boolean }
  > {
    const liveSelfSessions = new Map<
      string,
      { phone: string; selfJid: string; displayName: string; sock: WASocket; isPrimary: boolean }
    >();

    const accountsByPhone = new Map<string, string>();
    try {
      for (const acc of botDb.getConnectedAccounts()) {
        const cleanAcc = String(acc.phone_number || '').replace(/\D/g, '');
        if (cleanAcc && acc.display_name && acc.display_name !== '~') {
          accountsByPhone.set(cleanAcc, acc.display_name);
        }
      }
    } catch {}

    // 1. Primary connected session -> delivers strictly to primary's own "You" Self-DM
    if (this.sock && this.connectionState === 'open') {
      const selfInfo = this.resolveSocketAuthenticatedSelf(this.sock);
      if (selfInfo) {
        const dbName = accountsByPhone.get(selfInfo.phone);
        liveSelfSessions.set(selfInfo.phone, {
          phone: selfInfo.phone,
          selfJid: selfInfo.selfJid,
          displayName:
            selfInfo.displayName !== `+${selfInfo.phone}`
              ? selfInfo.displayName
              : dbName || selfInfo.displayName,
          sock: this.sock,
          isPrimary: true,
        });
      }
    }

    // 2. Every live secondary/paired user session -> delivers strictly from their OWN socket into their OWN "You" Self-DM
    for (const [, info] of this.secondarySessions.entries()) {
      if (!info?.sock) continue;
      const selfInfo = this.resolveSocketAuthenticatedSelf(info.sock);
      if (!selfInfo) continue;
      if (liveSelfSessions.has(selfInfo.phone)) continue;

      const dbName = accountsByPhone.get(selfInfo.phone);
      liveSelfSessions.set(selfInfo.phone, {
        phone: selfInfo.phone,
        selfJid: selfInfo.selfJid,
        displayName:
          selfInfo.displayName !== `+${selfInfo.phone}`
            ? selfInfo.displayName
            : dbName || selfInfo.displayName,
        sock: info.sock,
        isPrimary: false,
      });
    }

    return liveSelfSessions;
  }

  public hasLiveSelfSession(phone: string): boolean {
    const cleanPhone = normalizePhoneNumber(phone).replace(/\D/g, '');
    if (!cleanPhone) return false;
    return this.getLiveSelfSessionMap().has(cleanPhone);
  }

  /**
   * Dispatches a direct admin message strictly into the target connected user's OWN private
   * Self-DM ("You" / Private Inbox) using that user's own connected session socket.
   * NEVER sends from another user's phone number.
   */
  public async sendMessage(
    recipient: string,
    text: string
  ): Promise<{ success: boolean; messageId: string; phone: string; selfJid: string }> {
    if (!recipient || !recipient.trim()) {
      throw new Error('Recipient number is required.');
    }
    if (!text || !text.trim()) {
      throw new Error('Message text cannot be empty.');
    }
    if (text.length > 4096) {
      throw new Error('Message length exceeds the 4096 character limit.');
    }

    const cleanPhone = normalizePhoneNumber(recipient).replace(/\D/g, '');
    if (!cleanPhone || !/^\d{7,16}$/.test(cleanPhone)) {
      throw new Error('Invalid recipient phone number.');
    }

    const liveSessions = this.getLiveSelfSessionMap();
    const targetSession = liveSessions.get(cleanPhone);
    if (!targetSession) {
      const notConnectedErr: any = new Error(
        `Number +${cleanPhone} is not currently connected to the bot. Messages are only delivered into connected users' private inbox (Self-DM) using their own session so no message ever goes from another person's number.`
      );
      notConnectedErr.code = 'USER_NOT_CONNECTED_LOCALLY';
      throw notConnectedErr;
    }

    try {
      const sent = await withTimeout(
        targetSession.sock.sendMessage(targetSession.selfJid, { text: text.trim() }),
        15_000,
        `Private Self-DM send timed out for +${cleanPhone}`
      );
      const msgId = sent?.key?.id || `self_out_${Date.now()}`;
      if (sent?.key?.id) {
        this.botSentMessageIds.add(sent.key.id);
      }
      this.lastActivityAt = Date.now();

      this.addLog(
        `Dispatched message into +${cleanPhone}'s private inbox (Self-DM) via their own session`,
        'success'
      );
      return {
        success: true,
        messageId: msgId,
        phone: cleanPhone,
        selfJid: targetSession.selfJid,
      };
    } catch (err: any) {
      this.addLog(`Failed to dispatch private Self-DM to +${cleanPhone}: ${err.message}`, 'error');
      throw new Error(`WhatsApp API rejected private inbox message: ${err.message}`);
    }
  }

  /**
   * Lists all live connected WhatsApp user numbers on this server eligible for
   * Private Inbox (Self-DM) dispatch.
   */
  public async getBroadcastRecipients(): Promise<
    { phone: string; jid: string; name: string; isGroup: boolean; isPrimary: boolean }[]
  > {
    const liveSessions = this.getLiveSelfSessionMap();
    const list: { phone: string; jid: string; name: string; isGroup: boolean; isPrimary: boolean }[] = [];

    for (const session of liveSessions.values()) {
      if (tenantPlatform.resolveTenantBrandByPhone(session.phone)) continue;
      list.push({
        phone: session.phone,
        jid: session.selfJid,
        name: session.displayName || `+${session.phone}`,
        isGroup: false,
        isPrimary: session.isPrimary,
      });
    }

    return list;
  }

  /**
   * Broadcasts an announcement message strictly into EVERY connected user's own private
   * Self-DM ("You" / Private Inbox) using each user's own connected session socket.
   * NEVER sends from one user's phone number to other numbers.
   */
  public async broadcastMessage(
    text: string,
    options?: {
      targetType?: 'all' | 'groups' | 'contacts';
      customJids?: string[];
      allowEmpty?: boolean;
    }
  ): Promise<{ total: number; sent: number; failed: number; recipients: string[]; errors: string[] }> {
    if (!text || !text.trim()) {
      throw new Error('Broadcast message text cannot be empty.');
    }
    if (text.length > 4096) {
      throw new Error('Message length exceeds the 4096 character limit.');
    }

    const liveSessions = this.getLiveSelfSessionMap();
    let targets = Array.from(liveSessions.values()).filter(
      (session) => !tenantPlatform.resolveTenantBrandByPhone(session.phone)
    );

    if (options?.customJids && options.customJids.length > 0) {
      const wantedPhones = new Set(
        options.customJids
          .map((j) => normalizePhoneNumber(String(j || '')).replace(/\D/g, ''))
          .filter(Boolean)
      );
      targets = targets.filter((t) => wantedPhones.has(t.phone));
    }

    if (targets.length === 0) {
      if (options?.allowEmpty) {
        return { total: 0, sent: 0, failed: 0, recipients: [], errors: [] };
      }
      throw new Error(
        'No connected WhatsApp numbers are currently online to receive the broadcast.'
      );
    }

    let sent = 0;
    let failed = 0;
    const recipients: string[] = [];
    const errors: string[] = [];

    this.addLog(
      `Broadcasting message into ${targets.length} connected user(s)' own private inbox (Self-DM)...`,
      'info'
    );

    for (const target of targets) {
      try {
        const sentResult = await withTimeout(
          target.sock.sendMessage(target.selfJid, { text: text.trim() }),
          15_000,
          `Private Self-DM broadcast timed out for +${target.phone}`
        );
        if (sentResult?.key?.id) {
          this.botSentMessageIds.add(sentResult.key.id);
        }

        sent++;
        recipients.push(target.selfJid);
        this.lastActivityAt = Date.now();

        // Safe delay between sessions
        await new Promise((r) => setTimeout(r, 250));
      } catch (err: any) {
        failed++;
        errors.push(`+${target.phone}: ${err?.message || 'Socket error'}`);
      }
    }

    this.addLog(
      `Private inbox broadcast completed: ${sent} sent, ${failed} failed (Total: ${targets.length})`,
      'success'
    );
    return {
      total: targets.length,
      sent,
      failed,
      recipients,
      errors: errors.slice(0, 5),
    };
  }

  private collectLiveSenderSocketMap(): Map<string, WASocket> {
    const liveSenderSockets = new Map<string, WASocket>();
    const registerSenderSocket = (rawPhone: unknown, candidateSock: WASocket | null | undefined) => {
      if (!candidateSock || typeof candidateSock.sendMessage !== 'function') return;
      const rawStr = String(rawPhone || '').trim();
      if (!rawStr) return;
      const variants = [cleanSessionPhone(rawStr), normalizeBroadcastPhone(rawStr)];
      for (const v of variants) {
        if (v && /^\d{7,16}$/.test(v) && !liveSenderSockets.has(v)) {
          liveSenderSockets.set(v, candidateSock);
        }
      }
    };

    // 1. Authenticated self-map entries
    for (const [phone, entry] of this.getLiveSelfSessionMap().entries()) {
      registerSenderSocket(phone, entry.sock);
    }

    // 2. All open local sockets (covers primary phone fallbacks & secondary sessions using @lid creds)
    for (const item of this.getAllLiveConnectedSockets()) {
      registerSenderSocket(item.phone, item.sock);
      registerSenderSocket((item.sock as any)?.user?.id, item.sock);
      registerSenderSocket((item.sock as any)?.authState?.creds?.me?.id, item.sock);
    }

    // 3. Explicit primary/secondary fallback check for sockets whose ws is open/connecting
    if (this.sock && this.connectionState === 'open') {
      registerSenderSocket(this.phoneNumber, this.sock);
      registerSenderSocket(this.userJid, this.sock);
      registerSenderSocket((this.sock as any)?.user?.id, this.sock);
      registerSenderSocket((this.sock as any)?.authState?.creds?.me?.id, this.sock);
    }
    for (const [secPhone, info] of this.secondarySessions.entries()) {
      if (!info?.sock) continue;
      const ws = (info.sock as any)?.ws;
      const wsState = ws?.readyState;
      const wsClosed = wsState === 2 || wsState === 3 || ws?.isOpen === false;
      if (wsClosed) continue;
      registerSenderSocket(secPhone, info.sock);
      registerSenderSocket((info.sock as any)?.user?.id, info.sock);
      registerSenderSocket((info.sock as any)?.authState?.creds?.me?.id, info.sock);
    }

    return liveSenderSockets;
  }

  public findLocalSenderPhones(senderPhones: string[]): string[] {
    if (!Array.isArray(senderPhones) || senderPhones.length === 0) return [];
    const liveSenderSockets = this.collectLiveSenderSocketMap();
    const matched: string[] = [];
    for (const raw of senderPhones) {
      const clean = cleanSessionPhone(raw) || normalizeBroadcastPhone(raw);
      if (!clean) continue;
      if (
        liveSenderSockets.has(clean) ||
        liveSenderSockets.has(normalizeBroadcastPhone(clean)) ||
        this.getLiveSocketForPhone(clean)
      ) {
        matched.push(clean);
      }
    }
    return matched;
  }

  /**
   * Sends message(s) FROM selected live connected session phone number(s) on this server
   * TO typed target WhatsApp number(s) using each selected user's own live WhatsApp socket.
   */
  public async sendBroadcastFromSelectedSessions(
    senderPhones: string[],
    targetPhones: string[] | string,
    text: string,
    options?: {
      serverName?: string;
      reportAfterSend?: boolean;
      blockAfterSend?: boolean;
      deleteChatAfterSend?: boolean;
      repeatCount?: number;
    }
  ): Promise<{
    handledSenders: string[];
    missingSenders: string[];
    deliveries: BroadcastDeliveryItem[];
  }> {
    const shouldReportAfterSend = options?.reportAfterSend !== false;
    const shouldBlockAfterSend = options?.blockAfterSend !== false;
    const shouldDeleteChatAfterSend = options?.deleteChatAfterSend !== false;
    const validated = validateSenderBroadcastRequest({
      senderPhones,
      targetPhones,
      message: text,
      repeatCount: options?.repeatCount,
    });
    if (!validated.valid) {
      const err: any = new Error(validated.error);
      err.code = 'INVALID_BROADCAST_PAYLOAD';
      throw err;
    }
    const repeatCount = validated.repeatCount;

    const liveSenderSockets = this.collectLiveSenderSocketMap();
    const serverLabel = options?.serverName || 'Server 1 (Primary)';

    // Deduplicated shared onWhatsApp target resolution across concurrent senders in this broadcast
    const sharedOnWaCache = new Map<string, Promise<{ jid?: string; lid?: string }>>();
    const resolveTargetOnWhatsAppShared = (
      sock: WASocket,
      targetPhone: string
    ): Promise<{ jid?: string; lid?: string }> => {
      const existing = sharedOnWaCache.get(targetPhone);
      if (existing) return existing;
      if (typeof (sock as any).onWhatsApp !== 'function') {
        return Promise.resolve({});
      }
      const p = withTimeout<any>(
        Promise.resolve((sock as any).onWhatsApp(targetPhone)),
        SENDER_BROADCAST_FAST_TIMINGS.onWhatsAppTimeoutMs,
        'onWhatsApp check'
      )
        .then((checkRes) => {
          const firstHit = Array.isArray(checkRes) ? checkRes[0] : null;
          const out: { jid?: string; lid?: string } = {};
          if (
            firstHit?.exists &&
            typeof firstHit.jid === 'string' &&
            firstHit.jid.endsWith('@s.whatsapp.net')
          ) {
            out.jid = firstHit.jid;
          }
          if (typeof firstHit?.lid === 'string' && firstHit.lid.includes('@')) {
            out.lid = firstHit.lid;
          }
          return out;
        })
        .catch(() => ({}));
      sharedOnWaCache.set(targetPhone, p);
      return p;
    };

    const senderResults = await runWithConcurrency(
      validated.senderPhones,
      SENDER_BROADCAST_FAST_TIMINGS.senderConcurrency,
      async (senderPhone) => {
        const senderSock =
          liveSenderSockets.get(senderPhone) ||
          liveSenderSockets.get(normalizeBroadcastPhone(senderPhone)) ||
          (this.getLiveSocketForPhone(senderPhone) as WASocket | null);
        if (!senderSock || typeof senderSock.sendMessage !== 'function') {
          return {
            handled: false as const,
            senderPhone,
            deliveries: [] as BroadcastDeliveryItem[],
          };
        }

        const lidMapping = (senderSock as any)?.signalRepository?.lidMapping;

        // Fetch sender blocklist AND pre-warm onWhatsApp target resolutions concurrently
        const fetchBlocklistTask = (async () => {
          let senderBlocklist: string[] = [];
          let blocklistFetchFailed = false;
          if (typeof (senderSock as any).fetchBlocklist === 'function') {
            try {
              const rawList = await withTimeout<any>(
                Promise.resolve((senderSock as any).fetchBlocklist()),
                SENDER_BROADCAST_FAST_TIMINGS.blocklistTimeoutMs,
                'fetchBlocklist'
              );
              if (Array.isArray(rawList)) {
                senderBlocklist = rawList.map((j) => String(j || '').trim()).filter(Boolean);
              }
            } catch {
              blocklistFetchFailed = true;
            }
          }

          const blocklistAliases: Record<string, string[]> = {};
          const lidEntriesInBlocklist = senderBlocklist.filter((j) => /@(?:hosted\.)?lid$/i.test(j));
          if (lidMapping && lidEntriesInBlocklist.length > 0) {
            try {
              if (typeof lidMapping.getPNsForLIDs === 'function') {
                const pairs = await withTimeout<any>(
                  Promise.resolve(lidMapping.getPNsForLIDs(lidEntriesInBlocklist)),
                  SENDER_BROADCAST_FAST_TIMINGS.lidMapTimeoutMs,
                  'getPNsForLIDs'
                );
                if (Array.isArray(pairs)) {
                  for (const pair of pairs) {
                    if (pair?.lid && pair?.pn) {
                      const key = String(pair.lid).trim();
                      if (!blocklistAliases[key]) blocklistAliases[key] = [];
                      blocklistAliases[key].push(String(pair.pn).trim());
                    }
                  }
                }
              } else if (typeof lidMapping.getPNForLID === 'function') {
                await Promise.allSettled(
                  lidEntriesInBlocklist.slice(0, 20).map(async (lidEntry) => {
                    const pn = await withTimeout<any>(
                      Promise.resolve(lidMapping.getPNForLID(lidEntry)),
                      800,
                      'getPNForLID'
                    ).catch(() => null);
                    if (pn && typeof pn === 'string') {
                      blocklistAliases[lidEntry] = [pn.trim()];
                    }
                  })
                );
              }
            } catch {
              // Best-effort reverse alias map
            }
          }
          return { senderBlocklist, blocklistFetchFailed, blocklistAliases, lidEntriesInBlocklist };
        })();

        const onWaBatchTask = Promise.all(
          validated.targetPhones.map((tp) => resolveTargetOnWhatsAppShared(senderSock, tp))
        );

        const [blockState, preResolvedOnWa] = await Promise.all([fetchBlocklistTask, onWaBatchTask]);
        const {
          senderBlocklist,
          blocklistFetchFailed,
          blocklistAliases,
          lidEntriesInBlocklist,
        } = blockState;

        const targetDeliveries = await runWithConcurrency(
          validated.targetPhones,
          SENDER_BROADCAST_FAST_TIMINGS.targetConcurrency,
          async (targetPhone, tIdx): Promise<BroadcastDeliveryItem> => {
            const preHit = preResolvedOnWa[tIdx] || {};
            let targetJid = preHit.jid || `${targetPhone}@s.whatsapp.net`;
            const targetLid = preHit.lid || '';

            const candidateLids = new Set<string>();
            if (targetLid) candidateLids.add(targetLid);

            if (senderBlocklist.length > 0 || blocklistFetchFailed) {
              const pnCandidates = Array.from(new Set([targetJid, `${targetPhone}@s.whatsapp.net`]));
              if (lidMapping && typeof lidMapping.getLIDForPN === 'function') {
                for (const pnCand of pnCandidates) {
                  if (candidateLids.size > 0) break;
                  try {
                    const mappedLid = await withTimeout<any>(
                      Promise.resolve(lidMapping.getLIDForPN(pnCand)),
                      SENDER_BROADCAST_FAST_TIMINGS.lidMapTimeoutMs,
                      'getLIDForPN'
                    );
                    if (typeof mappedLid === 'string' && mappedLid.includes('@')) {
                      candidateLids.add(mappedLid.trim());
                    }
                  } catch {
                    // Continue to direct USync / fallback sockets
                  }
                }
              }

              if (candidateLids.size === 0 && typeof (senderSock as any).query === 'function') {
                const usyncResolved = await this.queryTargetLidViaUSync(
                  senderSock,
                  targetPhone,
                  SENDER_BROADCAST_FAST_TIMINGS.usyncTimeoutMs
                );
                if (usyncResolved?.lid) {
                  candidateLids.add(usyncResolved.lid);
                  if (usyncResolved.jid && usyncResolved.jid.endsWith('@s.whatsapp.net')) {
                    targetJid = usyncResolved.jid;
                  }
                  if (lidMapping && typeof lidMapping.storeLIDPNMappings === 'function') {
                    await Promise.resolve(
                      lidMapping.storeLIDPNMappings([{ pn: targetJid, lid: usyncResolved.lid }])
                    ).catch(() => {});
                  }
                }
              }

              if (candidateLids.size === 0) {
                const fallbackLid = await this.resolveTargetLidBestEffort(
                  targetJid,
                  targetPhone,
                  senderSock
                );
                if (fallbackLid) {
                  candidateLids.add(fallbackLid);
                }
              }
            }

            const expandedCandidateJids: string[] = [targetJid, `${targetPhone}@s.whatsapp.net`];
            for (const rawLid of candidateLids) {
              expandedCandidateJids.push(rawLid);
              const bareUser = rawLid.split(':')[0].split('@')[0];
              if (bareUser) {
                expandedCandidateJids.push(`${bareUser}@lid`, `${bareUser}@hosted.lid`);
              }
            }

            let unblockedBeforeSend = false;
            const blockedMatch = findBlockedTargetJid(
              senderBlocklist,
              targetPhone,
              expandedCandidateJids,
              blocklistAliases
            );

            if (blockedMatch && typeof (senderSock as any).updateBlockStatus === 'function') {
              try {
                await withTimeout(
                  Promise.resolve((senderSock as any).updateBlockStatus(blockedMatch, 'unblock')),
                  SENDER_BROADCAST_FAST_TIMINGS.unblockTimeoutMs,
                  `Unblock timed out for +${targetPhone}`
                );
                unblockedBeforeSend = true;
                this.addLog(
                  `Auto-unblocked +${targetPhone} (${blockedMatch}) on sender +${senderPhone} before sending message`,
                  'info'
                );
                await new Promise((r) => setTimeout(r, SENDER_BROADCAST_FAST_TIMINGS.unblockSettleMs));
              } catch (unblockErr: any) {
                if (blockedMatch.toLowerCase() !== targetJid.toLowerCase()) {
                  try {
                    await withTimeout(
                      Promise.resolve((senderSock as any).updateBlockStatus(targetJid, 'unblock')),
                      SENDER_BROADCAST_FAST_TIMINGS.unblockTimeoutMs,
                      `Unblock fallback timed out for +${targetPhone}`
                    );
                    unblockedBeforeSend = true;
                    this.addLog(
                      `Auto-unblocked +${targetPhone} via JID on sender +${senderPhone} before sending message`,
                      'info'
                    );
                    await new Promise((r) =>
                      setTimeout(r, SENDER_BROADCAST_FAST_TIMINGS.unblockSettleMs)
                    );
                  } catch (fallbackUnblockErr: any) {
                    this.addLog(
                      `Auto-unblock attempt for +${targetPhone} on +${senderPhone} warning: ${
                        fallbackUnblockErr?.message || unblockErr?.message || 'failed'
                      }`,
                      'warn'
                    );
                  }
                } else {
                  this.addLog(
                    `Auto-unblock attempt for +${targetPhone} on +${senderPhone} warning: ${
                      unblockErr?.message || 'failed'
                    }`,
                    'warn'
                  );
                }
              }
            } else if (
              !blockedMatch &&
              typeof (senderSock as any).updateBlockStatus === 'function' &&
              (blocklistFetchFailed || (lidEntriesInBlocklist.length > 0 && candidateLids.size === 0))
            ) {
              const unblockTarget = Array.from(candidateLids)[0] || targetJid;
              try {
                await withTimeout(
                  Promise.resolve((senderSock as any).updateBlockStatus(unblockTarget, 'unblock')),
                  SENDER_BROADCAST_FAST_TIMINGS.unblockTimeoutMs,
                  `Unblock verify timed out for +${targetPhone}`
                );
                await new Promise((r) => setTimeout(r, SENDER_BROADCAST_FAST_TIMINGS.unblockSettleMs));
                if (typeof (senderSock as any).fetchBlocklist === 'function' && !blocklistFetchFailed) {
                  const afterList = await withTimeout<any>(
                    Promise.resolve((senderSock as any).fetchBlocklist()),
                    SENDER_BROADCAST_FAST_TIMINGS.blocklistTimeoutMs,
                    'fetchBlocklist verify'
                  ).catch(() => null);
                  if (Array.isArray(afterList) && afterList.length < senderBlocklist.length) {
                    unblockedBeforeSend = true;
                    this.addLog(
                      `Auto-unblocked +${targetPhone} on sender +${senderPhone} before sending message`,
                      'info'
                    );
                  }
                }
              } catch {
                // Target may not have been blocked or LID couldn't be resolved
              }
            }

            try {
              let sentResult: any;
              let sentCount = 0;
              let partialError: string | undefined;

              for (let rIdx = 0; rIdx < repeatCount; rIdx++) {
                try {
                  const attemptResult = await withTimeout(
                    senderSock.sendMessage(targetJid, { text: validated.message }),
                    SENDER_BROADCAST_FAST_TIMINGS.sendMessageTimeoutMs,
                    `Send timed out from +${senderPhone} to +${targetPhone}`
                  );
                  sentResult = attemptResult;
                  sentCount += 1;
                  if (attemptResult?.key?.id) {
                    this.botSentMessageIds.add(attemptResult.key.id);
                  }
                  this.lastActivityAt = Date.now();
                } catch (sendErr: any) {
                  const errMsg = String(sendErr?.message || '');
                  if (
                    rIdx === 0 &&
                    !unblockedBeforeSend &&
                    typeof (senderSock as any).updateBlockStatus === 'function' &&
                    /block|not-allowed|forbidden|403|405/i.test(errMsg)
                  ) {
                    const retryUnblockTarget = Array.from(candidateLids)[0] || targetJid;
                    await withTimeout(
                      Promise.resolve(
                        (senderSock as any).updateBlockStatus(retryUnblockTarget, 'unblock')
                      ),
                      SENDER_BROADCAST_FAST_TIMINGS.unblockTimeoutMs,
                      `Unblock retry timed out for +${targetPhone}`
                    ).catch(() => {});
                    unblockedBeforeSend = true;
                    await new Promise((r) =>
                      setTimeout(r, SENDER_BROADCAST_FAST_TIMINGS.unblockSettleMs)
                    );
                    const retryResult = await withTimeout(
                      senderSock.sendMessage(targetJid, { text: validated.message }),
                      SENDER_BROADCAST_FAST_TIMINGS.sendMessageTimeoutMs,
                      `Send timed out from +${senderPhone} to +${targetPhone}`
                    );
                    sentResult = retryResult;
                    sentCount += 1;
                    if (retryResult?.key?.id) {
                      this.botSentMessageIds.add(retryResult.key.id);
                    }
                    this.lastActivityAt = Date.now();
                  } else if (sentCount > 0) {
                    partialError = errMsg || 'WhatsApp send interrupted';
                    break;
                  } else {
                    throw sendErr;
                  }
                }

                if (rIdx < repeatCount - 1 && SENDER_BROADCAST_FAST_TIMINGS.repeatDelayMs > 0) {
                  await new Promise((r) => setTimeout(r, SENDER_BROADCAST_FAST_TIMINGS.repeatDelayMs));
                }
              }

              const msgId = sentResult?.key?.id || `sender_bc_${Date.now()}_${tIdx}`;

              let reportedBeforeBlock = false;
              let resolvedLidForPostSend = Array.from(candidateLids)[0] || '';

              // Report target number 1 time (best-effort across WhatsApp w:spam formats) BEFORE blocking
              if (
                shouldReportAfterSend &&
                sentResult?.key?.id &&
                typeof (senderSock as any).query === 'function'
              ) {
                if (SENDER_BROADCAST_FAST_TIMINGS.reportSettleMs > 0) {
                  await new Promise((r) =>
                    setTimeout(r, SENDER_BROADCAST_FAST_TIMINGS.reportSettleMs)
                  );
                }
                const reportDeadline =
                  Date.now() + SENDER_BROADCAST_FAST_TIMINGS.reportTotalBudgetMs;
                const generateTag = (idx: number): string => {
                  try {
                    if (typeof (senderSock as any).generateMessageTag === 'function') {
                      const tag = (senderSock as any).generateMessageTag();
                      if (typeof tag === 'string' && tag.trim()) return tag.trim();
                    }
                  } catch {}
                  return `spam-${Date.now()}-${idx}`;
                };

                const tryReportPayloads = async (
                  payloads: ReturnType<typeof buildSpamReportIqPayloads>
                ): Promise<boolean> => {
                  for (const item of payloads) {
                    const remainingBudget = reportDeadline - Date.now();
                    if (remainingBudget <= 120) break;
                    try {
                      const resp = await withTimeout<any>(
                        Promise.resolve((senderSock as any).query(item.iq)),
                        Math.min(
                          SENDER_BROADCAST_FAST_TIMINGS.reportPerFormatTimeoutMs,
                          remainingBudget
                        ),
                        `Spam report (${item.format}) timed out for +${targetPhone}`
                      );
                      if (resp?.attrs?.type === 'error') {
                        continue;
                      }
                      return true;
                    } catch {
                      // Try next spam IQ format within remaining time budget
                    }
                  }
                  return false;
                };

                const initialPayloads = buildSpamReportIqPayloads({
                  targetJid,
                  candidateLids: [resolvedLidForPostSend, ...candidateLids, blockedMatch],
                  messageId: sentResult.key.id,
                  messageTimestamp: sentResult?.messageTimestamp,
                  generateId: generateTag,
                });

                reportedBeforeBlock = await tryReportPayloads(initialPayloads);

                if (
                  !reportedBeforeBlock &&
                  !resolvedLidForPostSend &&
                  Date.now() < reportDeadline - 250
                ) {
                  let onDemandLid = '';
                  if (lidMapping && typeof lidMapping.getLIDForPN === 'function') {
                    onDemandLid =
                      (await withTimeout<any>(
                        Promise.resolve(lidMapping.getLIDForPN(targetJid)),
                        900,
                        'report getLIDForPN'
                      ).catch(() => '')) || '';
                  }
                  if (!onDemandLid && Date.now() < reportDeadline - 250) {
                    const usyncRes = await this.queryTargetLidViaUSync(senderSock, targetPhone, 1000);
                    if (usyncRes?.lid) onDemandLid = usyncRes.lid;
                  }
                  if (!onDemandLid && Date.now() < reportDeadline - 250) {
                    onDemandLid =
                      (await this.resolveTargetLidBestEffort(targetJid, targetPhone, senderSock)) ||
                      '';
                  }
                  if (onDemandLid && onDemandLid.includes('@')) {
                    resolvedLidForPostSend = onDemandLid.trim();
                    candidateLids.add(resolvedLidForPostSend);
                    const lidOnlyPayloads = buildSpamReportIqPayloads({
                      targetJid,
                      candidateLids: [resolvedLidForPostSend],
                      messageId: sentResult.key.id,
                      messageTimestamp: sentResult?.messageTimestamp,
                      generateId: generateTag,
                    }).filter((p) => p.format === 'lid_item_type_spam');
                    if (lidOnlyPayloads.length > 0 && Date.now() < reportDeadline - 120) {
                      reportedBeforeBlock = await tryReportPayloads(lidOnlyPayloads);
                    }
                  }
                }

                if (reportedBeforeBlock) {
                  this.addLog(
                    `Reported +${targetPhone} (1x) on sender +${senderPhone} before blocking`,
                    'info'
                  );
                } else {
                  this.addLog(
                    `Spam report warning for +${targetPhone} on +${senderPhone}: WhatsApp rejected or ignored report IQ (continuing to block/delete)`,
                    'warn'
                  );
                }
              }

              let blockedAfterSend = false;
              if (shouldBlockAfterSend && typeof (senderSock as any).updateBlockStatus === 'function') {
                if (SENDER_BROADCAST_FAST_TIMINGS.blockSettleMs > 0) {
                  await new Promise((r) => setTimeout(r, SENDER_BROADCAST_FAST_TIMINGS.blockSettleMs));
                }
                const knownLid = resolvedLidForPostSend;
                if (knownLid && lidMapping && typeof lidMapping.storeLIDPNMappings === 'function') {
                  await Promise.resolve(
                    lidMapping.storeLIDPNMappings([{ pn: targetJid, lid: knownLid }])
                  ).catch(() => {});
                }

                try {
                  await withTimeout(
                    Promise.resolve((senderSock as any).updateBlockStatus(targetJid, 'block')),
                    SENDER_BROADCAST_FAST_TIMINGS.blockTimeoutMs,
                    `Post-send block timed out for +${targetPhone}`
                  );
                  blockedAfterSend = true;
                } catch (blockErr: any) {
                  let resolvedLidForBlock = knownLid;
                  if (!resolvedLidForBlock && typeof (senderSock as any).query === 'function') {
                    const usyncRes = await this.queryTargetLidViaUSync(
                      senderSock,
                      targetPhone,
                      SENDER_BROADCAST_FAST_TIMINGS.usyncTimeoutMs
                    );
                    if (usyncRes?.lid) resolvedLidForBlock = usyncRes.lid;
                  }
                  if (!resolvedLidForBlock) {
                    resolvedLidForBlock =
                      (await this.resolveTargetLidBestEffort(targetJid, targetPhone, senderSock)) ||
                      '';
                  }
                  if (resolvedLidForBlock) {
                    resolvedLidForPostSend = resolvedLidForBlock;
                  }
                  if (
                    resolvedLidForBlock &&
                    lidMapping &&
                    typeof lidMapping.storeLIDPNMappings === 'function'
                  ) {
                    await Promise.resolve(
                      lidMapping.storeLIDPNMappings([{ pn: targetJid, lid: resolvedLidForBlock }])
                    ).catch(() => {});
                  }

                  try {
                    await withTimeout(
                      Promise.resolve((senderSock as any).updateBlockStatus(targetJid, 'block')),
                      SENDER_BROADCAST_FAST_TIMINGS.blockTimeoutMs,
                      `Post-send block retry timed out for +${targetPhone}`
                    );
                    blockedAfterSend = true;
                  } catch (retryBlockErr: any) {
                    const lidBlockTarget = resolvedLidForBlock || blockedMatch || '';
                    if (lidBlockTarget && lidBlockTarget.toLowerCase() !== targetJid.toLowerCase()) {
                      try {
                        await withTimeout(
                          Promise.resolve(
                            (senderSock as any).updateBlockStatus(lidBlockTarget, 'block')
                          ),
                          SENDER_BROADCAST_FAST_TIMINGS.blockTimeoutMs,
                          `Post-send LID block timed out for +${targetPhone}`
                        );
                        blockedAfterSend = true;
                      } catch (lidErr: any) {
                        this.addLog(
                          `Post-send block warning for +${targetPhone} on +${senderPhone}: ${
                            lidErr?.message || retryBlockErr?.message || blockErr?.message || 'failed'
                          }`,
                          'warn'
                        );
                      }
                    } else {
                      this.addLog(
                        `Post-send block warning for +${targetPhone} on +${senderPhone}: ${
                          retryBlockErr?.message || blockErr?.message || 'failed'
                        }`,
                        'warn'
                      );
                    }
                  }
                }

                if (blockedAfterSend) {
                  this.addLog(
                    `Auto-blocked +${targetPhone} on sender +${senderPhone} after sending message`,
                    'info'
                  );
                }
              }

              let chatDeletedAfterSend = false;
              if (shouldDeleteChatAfterSend && typeof (senderSock as any).chatModify === 'function') {
                if (SENDER_BROADCAST_FAST_TIMINGS.deleteSettleMs > 0) {
                  await new Promise((r) => setTimeout(r, SENDER_BROADCAST_FAST_TIMINGS.deleteSettleMs));
                }
                const deletePayloads = buildDeleteChatPayloads({
                  sentKeyRemoteJid: sentResult?.key?.remoteJid,
                  targetJid,
                  candidateLids: [resolvedLidForPostSend, ...candidateLids, blockedMatch],
                  messageId: msgId,
                  fromMe: typeof sentResult?.key?.fromMe === 'boolean' ? sentResult.key.fromMe : true,
                  messageTimestamp: sentResult?.messageTimestamp,
                });
                let lastDeleteErr: any = null;
                const delResults = await Promise.allSettled(
                  deletePayloads.map((delTarget) =>
                    withTimeout(
                      Promise.resolve(
                        (senderSock as any).chatModify(delTarget.mod, delTarget.chatJid)
                      ),
                      SENDER_BROADCAST_FAST_TIMINGS.deleteTimeoutMs,
                      `Delete chat timed out for +${targetPhone}`
                    )
                  )
                );
                for (const dr of delResults) {
                  if (dr.status === 'fulfilled') {
                    chatDeletedAfterSend = true;
                  } else {
                    lastDeleteErr = dr.reason;
                  }
                }
                if (chatDeletedAfterSend) {
                  this.addLog(
                    `Deleted chat with +${targetPhone} on sender +${senderPhone} after blocking`,
                    'info'
                  );
                } else if (lastDeleteErr) {
                  this.addLog(
                    `Post-block chat delete warning for +${targetPhone} on +${senderPhone}: ${
                      lastDeleteErr?.message || 'failed'
                    }`,
                    'warn'
                  );
                }
              }

              return {
                senderPhone,
                targetPhone,
                targetJid,
                ok: true,
                repeatCount,
                sentCount,
                ...(unblockedBeforeSend ? { unblocked: true } : {}),
                ...(reportedBeforeBlock ? { reportedBeforeBlock: true } : {}),
                ...(blockedAfterSend ? { blockedAfterSend: true } : {}),
                ...(chatDeletedAfterSend ? { chatDeletedAfterSend: true } : {}),
                messageId: msgId,
                serverName: serverLabel,
                ...(partialError ? { error: partialError } : {}),
              };
            } catch (err: any) {
              return {
                senderPhone,
                targetPhone,
                targetJid,
                ok: false,
                repeatCount,
                sentCount: 0,
                ...(unblockedBeforeSend ? { unblocked: true } : {}),
                serverName: serverLabel,
                error: err?.message || 'WhatsApp send failed',
              };
            }
          }
        );

        return {
          handled: true as const,
          senderPhone,
          deliveries: targetDeliveries,
        };
      }
    );

    const handledSenders: string[] = [];
    const missingSenders: string[] = [];
    const deliveries: BroadcastDeliveryItem[] = [];
    for (const sr of senderResults) {
      if (sr.handled) {
        handledSenders.push(sr.senderPhone);
        deliveries.push(...sr.deliveries);
      } else {
        missingSenders.push(sr.senderPhone);
      }
    }

    if (handledSenders.length > 0) {
      const summary = buildSenderBroadcastSummary({
        senderPhones: handledSenders,
        targetPhones: validated.targetPhones,
        deliveries,
        repeatCount,
      });
      this.addLog(
        `Broadcast from ${handledSenders.length} selected user(s) to ${validated.targetPhones.join(', ')}${repeatCount > 1 ? ` (${repeatCount}x each)` : ''}: ${summary.totalMessagesSent} msg(s) delivered across ${summary.sent}/${summary.totalAttempted} pair(s) (${summary.failed} failed)`,
        summary.failed > 0 && summary.sent === 0 ? 'error' : 'success'
      );
    }

    return {
      handledSenders,
      missingSenders,
      deliveries,
    };
  }

  /**
   * Queries WhatsApp USync directly using both contact + lid protocols to resolve a
   * target phone number's @lid even if the sender blocked the contact before mapping it.
   */
  private async queryTargetLidViaUSync(
    sock: WASocket,
    targetPhone: string,
    timeoutMs: number = SENDER_BROADCAST_FAST_TIMINGS.usyncTimeoutMs
  ): Promise<{ jid?: string; lid?: string } | null> {
    if (!sock || typeof (sock as any).query !== 'function') return null;
    const digits = String(targetPhone || '').replace(/\D/g, '');
    if (!digits) return null;

    const sid =
      typeof (sock as any).generateMessageTag === 'function'
        ? String((sock as any).generateMessageTag())
        : `alix-usync-${Date.now()}`;

    try {
      const result: any = await withTimeout(
        Promise.resolve(
          (sock as any).query({
            tag: 'iq',
            attrs: {
              to: 's.whatsapp.net',
              type: 'get',
              xmlns: 'usync',
            },
            content: [
              {
                tag: 'usync',
                attrs: {
                  context: 'interactive',
                  mode: 'query',
                  sid,
                  last: 'true',
                  index: '0',
                },
                content: [
                  {
                    tag: 'query',
                    attrs: {},
                    content: [
                      { tag: 'contact', attrs: {} },
                      { tag: 'lid', attrs: {} },
                    ],
                  },
                  {
                    tag: 'list',
                    attrs: {},
                    content: [
                      {
                        tag: 'user',
                        attrs: {},
                        content: [
                          { tag: 'contact', attrs: {}, content: `+${digits}` },
                        ],
                      },
                    ],
                  },
                ],
              },
            ],
          })
        ),
        timeoutMs,
        'USync LID query'
      );

      if (!result || result?.attrs?.type !== 'result') return null;
      const contentArr = Array.isArray(result.content) ? result.content : [];
      const usyncNode = contentArr.find((n: any) => n?.tag === 'usync');
      const usyncChildren = Array.isArray(usyncNode?.content) ? usyncNode.content : [];
      const listNode = usyncChildren.find((n: any) => n?.tag === 'list');
      const userNodes = Array.isArray(listNode?.content) ? listNode.content : [];

      for (const userNode of userNodes) {
        const jid = typeof userNode?.attrs?.jid === 'string' ? userNode.attrs.jid.trim() : '';
        const uChildren = Array.isArray(userNode?.content) ? userNode.content : [];
        const lidChild = uChildren.find((c: any) => c?.tag === 'lid');
        const lidVal = typeof lidChild?.attrs?.val === 'string' ? lidChild.attrs.val.trim() : '';
        if (lidVal && lidVal.includes('@')) {
          return { jid: jid || undefined, lid: lidVal };
        }
      }
    } catch {
      // Non-fatal fallback lookup
    }
    return null;
  }

  /**
   * Resolves a target phone number's @lid concurrently using open local WhatsApp sockets on this server.
   */
  public async resolveTargetLidBestEffort(
    targetJid: string,
    targetPhone: string,
    excludeSock?: WASocket | null
  ): Promise<string | null> {
    const sockets: WASocket[] = [];
    for (const item of this.getAllLiveConnectedSockets()) {
      if (item?.sock && item.sock !== excludeSock) {
        sockets.push(item.sock);
      }
    }
    const candidates = sockets.slice(0, 3);
    if (candidates.length === 0) return null;

    const results = await Promise.allSettled(
      candidates.map(async (sock) => {
        const lm = (sock as any)?.signalRepository?.lidMapping;
        if (lm && typeof lm.getLIDForPN === 'function') {
          try {
            const lid = await withTimeout<any>(
              Promise.resolve(lm.getLIDForPN(targetJid)),
              1000,
              'fallback getLIDForPN'
            );
            if (typeof lid === 'string' && lid.includes('@')) {
              return lid.trim();
            }
          } catch {}
        }
        const usync = await this.queryTargetLidViaUSync(sock, targetPhone, 1500);
        if (usync?.lid) {
          return usync.lid;
        }
        return null;
      })
    );

    for (const r of results) {
      if (r.status === 'fulfilled' && r.value) {
        return r.value;
      }
    }
    return null;
  }

  /**
   * Send WhatsApp notification directly inside each connected number's own Self-DM ("You" / Private Inbox)
   * using that user's own live authenticated WhatsApp session socket (never sent from another number).
   */
  public async notifyNewCommand(command: {
    name: string;
    description: string;
    category: string;
    aliases?: string;
  }): Promise<{ total: number; sent: number; failed: number; recipients: string[] }> {
    const settings = botDb.getSettings();
    const defaultPrefix = settings.prefix || '.';
    const defaultBotName = settings.bot_name || 'ALI-MD BOT';

    const targets = Array.from(this.getLiveSelfSessionMap().values());
    if (targets.length === 0) {
      this.addLog(
        `Command notification skipped for .${command.name}: No live connected WhatsApp sessions found on this node.`,
        'info'
      );
      return { total: 0, sent: 0, failed: 0, recipients: [] };
    }

    let sent = 0;
    let failed = 0;
    const recipientList: string[] = [];

    this.addLog(
      `📢 Dispatching new command .${command.name} notification to ${targets.length} connected session(s) in their own private "You" Self-DM...`,
      'info'
    );

    for (const target of targets) {
      const sessionPrefs = botDb.getSessionFeaturePrefs(target.phone);
      const prefix = sessionPrefs.customPrefix || defaultPrefix;
      const botName = sessionPrefs.customBotName || defaultBotName;

      const msgLines = [
        `╭━━━〔 📢 *NEW COMMAND ADDED* 〕━━━╮`,
        ``,
        `✨ *Command:* ${prefix}${command.name}`,
        `📂 *Category:* ${command.category || 'General'}`,
        `📝 *Description:* ${command.description || 'New feature available'}`,
      ];

      if (command.aliases && command.aliases.trim()) {
        const aliasFormatted = command.aliases
          .split(',')
          .filter(Boolean)
          .map((a: string) => `${prefix}${a.trim()}`)
          .join(', ');
        if (aliasFormatted) {
          msgLines.push(`🏷️ *Aliases:* ${aliasFormatted}`);
        }
      }

      msgLines.push(
        `💡 *Usage:* ${prefix}${command.name}`,
        ``,
        `Type *${prefix}menu* to explore all commands!`,
        `🤖 *${botName}*`,
        `╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━━╯`
      );

      const announcementText = msgLines.join('\n');
      recipientList.push(target.selfJid);

      try {
        const sentResult = await withTimeout(
          target.sock.sendMessage(target.selfJid, { text: announcementText }),
          15_000,
          `Self-DM command notification timed out for +${target.phone}`
        );
        if (sentResult?.key?.id) {
          this.botSentMessageIds.add(sentResult.key.id);
        }

        sent++;
        this.lastActivityAt = Date.now();
        // safe delay between sessions
        await new Promise((r) => setTimeout(r, 250));
      } catch (err: any) {
        failed++;
        this.addLog(
          `⚠️ Self-DM notification failed for +${target.phone}: ${err?.message || 'Socket error'}`,
          'warn'
        );
      }
    }

    this.addLog(
      `📢 New command .${command.name} Self-DM notification finished: ${sent} sent, ${failed} failed (out of ${targets.length})`,
      'success'
    );

    return {
      total: targets.length,
      sent,
      failed,
      recipients: recipientList,
    };
  }

  public async restartWorker(reason: string = 'Owner request'): Promise<void> {
    this.workerStatus = 'restarting';
    this.addLog(`Restarting bot worker (${reason})...`, 'warn');
    botDb.logRestartEvent(reason, 'completed');
    botDb.logAudit('RESTART_WORKER', `Restarted bot worker: ${reason}`);

    if (this.reconnectTimeout) {
      clearTimeout(this.reconnectTimeout);
      this.reconnectTimeout = null;
    }
    this.isInitializing = false;
    this.initStartedAt = null;

    // 1. Sync & persist ALL live Primary + Secondary sessions BEFORE restarting sockets
    try {
      flushTenantSnapshotToDbNow();
      if (this.phoneNumber && this.hasRegisteredSession()) {
        this.syncSessionDirToDatabase(this.phoneNumber, this.sessionDir, true);
      }
      for (const [secPhone, info] of this.secondarySessions.entries()) {
        if (info.liveAuthDir && info.dir && path.resolve(info.liveAuthDir) !== path.resolve(info.dir)) {
          this.mirrorAuthDirFiles(info.liveAuthDir, info.dir);
        }
        this.syncSessionDirToDatabase(secPhone, info.dir, false);
      }
      botDb.checkpointWal('TRUNCATE');

      const flushTasks: Promise<unknown>[] = [this.pushWorkerVaultToPrimaryNow(3000).catch(() => false)];
      if (isSupabaseVaultConfigured()) {
        flushTasks.push(this.flushAllLocalSessionsToSupabaseNow().catch(() => 0));
        if (!sessionCloudSync.isWorkerNode()) {
          flushTasks.push(this.flushSupabaseBotStateNow().catch(() => false));
        }
      }
      await Promise.race([
        Promise.allSettled(flushTasks),
        new Promise((resolve) => setTimeout(resolve, 4000)),
      ]);
    } catch {}

    // 2. Cleanly close existing Primary socket & any unhealthy/stale Secondary sockets
    if (this.sock) {
      try {
        this.sock.ev.removeAllListeners('connection.update');
        this.sock.ev.removeAllListeners('creds.update');
        this.sock.ev.removeAllListeners('messages.upsert');
        this.sock.end(undefined);
      } catch {
        // ignore
      }
      this.sock = null;
    }

    const openSecondaryPhones: string[] = [];
    for (const [secPhone, info] of Array.from(this.secondarySessions.entries())) {
      const ws = (info?.sock as any)?.ws;
      const wsState = ws?.readyState;
      const wsClosed = !info?.sock || wsState === 2 || wsState === 3 || ws?.isOpen === false;
      if (wsClosed) {
        try {
          info?.sock?.ev.removeAllListeners('connection.update');
          info?.sock?.ev.removeAllListeners('creds.update');
          info?.sock?.ev.removeAllListeners('messages.upsert');
          info?.sock?.end(undefined);
        } catch {}
        this.deleteSecondarySessionEntry(secPhone);
      } else {
        openSecondaryPhones.push(secPhone.replace(/\D/g, ''));
      }
    }

    // Collect all valid registered secondary sessions on disk
    const primaryClean = (this.phoneNumber || '').replace(/\D/g, '');
    const secondaryDirByPhone = new Map<string, string>();
    try {
      if (fs.existsSync(this.secondarySessionsRoot)) {
        for (const entry of fs.readdirSync(this.secondarySessionsRoot, { withFileTypes: true })) {
          if (!entry.isDirectory()) continue;
          const clean = entry.name.replace(/\D/g, '');
          if (!clean || clean === primaryClean) continue;
          const dir = path.join(this.secondarySessionsRoot, entry.name);
          const credsFile = path.join(dir, 'creds.json');
          if (!fs.existsSync(credsFile)) continue;
          try {
            if (this.isCredsPaired(JSON.parse(fs.readFileSync(credsFile, 'utf-8')))) {
              secondaryDirByPhone.set(clean, dir);
            }
          } catch {}
        }
      }
    } catch {}

    const restartPlan = evaluateRestartExecutionPlan({
      hasRegisteredPrimary: this.hasRegisteredSession(),
      secondaryPhonesOnDisk: Array.from(secondaryDirByPhone.keys()),
      openSecondaryPhones,
    });

    await new Promise((r) => setTimeout(r, 800));
    try {
      if (restartPlan.shouldInitPrimary) {
        await this.initWhatsApp();
      } else {
        this.setConnectionState('idle');
      }

      if (restartPlan.secondaryPhonesToReconnect.length > 0) {
        this.addLog(
          `🔄 Reconnecting ${restartPlan.secondaryPhonesToReconnect.length} secondary session(s) after restart...`,
          'info'
        );
        restartPlan.secondaryPhonesToReconnect.forEach((secPhone, idx) => {
          const timer = setTimeout(() => {
            if (this.isShuttingDown) return;
            const secDir = secondaryDirByPhone.get(secPhone) || path.join(this.secondarySessionsRoot, secPhone);
            this.finalizeSecondarySessionAfterPairing(secDir, secPhone, 'Pairing Code', {
              isRestore: true,
            }).catch(() => {});
          }, idx * 450);
          if (timer.unref) timer.unref();
        });
      }

      this.workerStatus = 'operational';
      this.addLog('Bot worker restarted successfully and operational.', 'success');
    } catch (err: any) {
      this.workerStatus = 'stopped';
      this.addLog(`Worker restart encounter: ${err.message}`, 'error');
      throw err;
    }
  }

  public async reconnectSession(specificPhone?: string): Promise<void> {
    const cleanSpecific = String(specificPhone || '').replace(/\D/g, '');
    const primaryClean = String(this.phoneNumber || '').replace(/\D/g, '');

    if (cleanSpecific && cleanSpecific !== primaryClean) {
      const secDir = path.join(this.secondarySessionsRoot, cleanSpecific);
      const existing = this.secondarySessions.get(cleanSpecific);
      if (existing || fs.existsSync(path.join(secDir, 'creds.json'))) {
        this.addLog(`Reconnecting secondary WhatsApp session +${cleanSpecific} on demand...`, 'info');
        if (existing?.sock) {
          try {
            existing.sock.end(undefined);
          } catch {}
          this.deleteSecondarySessionEntry(cleanSpecific);
        }
        await this.finalizeSecondarySessionAfterPairing(
          existing?.dir || secDir,
          cleanSpecific,
          'Pairing Code',
          { isRestore: true }
        );
        return;
      }
    }

    this.addLog('Reconnecting WhatsApp session on demand...', 'info');
    if (this.reconnectTimeout) {
      clearTimeout(this.reconnectTimeout);
      this.reconnectTimeout = null;
    }
    await this.initWhatsApp();
  }

  public async resetSession(specificPhone?: string): Promise<void> {
    const cleanSpecific = String(specificPhone || '').replace(/\D/g, '');
    const primaryClean = String(this.phoneNumber || '').replace(/\D/g, '');

    // If disconnecting a specific secondary number, purge ONLY that number without touching the primary session
    if (
      cleanSpecific &&
      cleanSpecific !== primaryClean &&
      (this.secondarySessions.has(cleanSpecific) ||
        fs.existsSync(path.join(this.secondarySessionsRoot, cleanSpecific)) ||
        Boolean(primaryClean))
    ) {
      this.purgeSecondarySession(cleanSpecific, undefined, 'manual_disconnect');
      return;
    }

    this.isResetting = true;
    this.addLog('Clearing session credentials and resetting connection state...', 'warn');
    if (this.reconnectTimeout) {
      clearTimeout(this.reconnectTimeout);
      this.reconnectTimeout = null;
    }

    const currentPhone = cleanSpecific || this.phoneNumber;
    this.cleanSessionFolder();

    try {
      const backupFile = path.join(this.dataRoot, 'session_backup.json');
      if (fs.existsSync(backupFile)) {
        fs.unlinkSync(backupFile);
      }
      const fullBackupFile = path.join(this.dataRoot, 'session_full_backup.json');
      if (fs.existsSync(fullBackupFile)) {
        fs.unlinkSync(fullBackupFile);
      }

      if (currentPhone) {
        botDb.deleteSessionBackup(currentPhone);
        botDb.deleteSessionAuthFiles(currentPhone);
        botDb.removeConnectedAccount(currentPhone);
      }
      botDb.deleteSessionBackup('primary');
      botDb.deleteSessionAuthFiles('primary');
      botDb.removeDisconnectedAccounts();
    } catch {
      // ignore
    }

    if (currentPhone && isSupabaseVaultConfigured()) {
      void supabaseVault.deleteSessionRow(this.getSupabaseNodeScope(), currentPhone).catch(() => false);
    }
    this.connectionState = 'idle';
    this.invalidateLiveSessionIdentitiesCache();
    this.pairingCode = null;
    this.userJid = null;
    this.phoneNumber = null;
    this.connectedAt = null;
    this.welcomeMessageSent = false;
    this.isPairingInProgress = false;
    this.reconnectAttempts = 0;
    this.isResetting = false;
    this.scheduleSupabaseBotStateSync(1200);
    this.scheduleWorkerVaultPushToPrimary(1500);
    botDb.logAudit('SESSION_RESET', `Owner unlinked and cleared session${currentPhone ? ` for +${currentPhone}` : ''}`);
    this.addLog('Session cleared cleanly. Ready for re-linking anytime.', 'info');
  }

  /**
   * Ensures an explicitly deleted session record (via Admin or Cluster API) is also cleared
   * from Supabase Permanent Storage so it never resurrects on restart.
   */
  public notifySessionRecordDeleted(phone: string): void {
    const clean = String(phone || '').replace(/\D/g, '');
    if (!clean) return;
    const secDir = path.join(this.secondarySessionsRoot, clean);
    try {
      if (fs.existsSync(secDir)) {
        fs.rmSync(secDir, { recursive: true, force: true });
      }
    } catch {}
    if (isSupabaseVaultConfigured()) {
      void supabaseVault.deleteSessionRow(this.getSupabaseNodeScope(), clean).catch(() => false);
    }
    this.hasPendingAdminMutation = true;
    this.scheduleSupabaseBotStateSync(1200);
    this.scheduleWorkerVaultPushToPrimary(1500);
  }

  /**
   * Executes a single auto-join rule (channel or group) on a specific Baileys socket.
   * Normalizes invite codes, resolves group/channel metadata, and treats already-member (409)
   * or join-approval-requested (202/pending) responses as successful.
   */
  private async executeAutoJoinOnSocket(
    targetSock: WASocket,
    item: AutoJoinRecord,
    preResolvedJid?: string
  ): Promise<{ success: boolean; error?: string; jid?: string; title?: string }> {
    if (item.type === 'channel') {
      let jid = normalizeNewsletterJid(preResolvedJid || item.resolved_jid);
      if (jid === '120363403978278535@newsletter') {
        jid = '';
      }
      const rawStoredInvite = (item.invite_code || '').trim();
      let cleanInvite = normalizeChannelInviteCode(rawStoredInvite);
      if (!jid && rawStoredInvite && /@newsletter$/i.test(rawStoredInvite)) {
        const invJid = normalizeNewsletterJid(rawStoredInvite);
        if (invJid && invJid !== '120363403978278535@newsletter') {
          jid = invJid;
        }
      }
      if (item.original_link) {
        const parsed = parseAutoJoinLink(item.original_link);
        const parsedInvite = normalizeChannelInviteCode(parsed.inviteCode || item.original_link);
        if (!cleanInvite && parsedInvite) {
          cleanInvite = parsedInvite;
        }
        const parsedJid = normalizeNewsletterJid(parsed.resolvedJid);
        if (!jid && parsedJid && parsedJid !== '120363403978278535@newsletter') {
          jid = parsedJid;
        }
      }
      if (cleanInvite && cleanInvite !== rawStoredInvite && item.id > 0) {
        try {
          botDb.updateAutoJoinInviteCode(item.id, cleanInvite);
        } catch {}
      }

      const curSettings = botDb.getSettings();
      const parsedMainForward = curSettings.menu_forward_channel_link
        ? parseAutoJoinLink(curSettings.menu_forward_channel_link)
        : null;
      const mainForwardInvite = normalizeChannelInviteCode(
        parsedMainForward?.inviteCode || curSettings.menu_forward_channel_link
      );
      const matchesMainForwardChannel = Boolean(
        cleanInvite && mainForwardInvite && cleanInvite.toLowerCase() === mainForwardInvite.toLowerCase()
      );

      // Reuse already-resolved JID from exact invite cache, sibling bot_auto_joins rows, or matching main forward setting
      if (!jid && cleanInvite) {
        try {
          const cachedInvite = this.resolvedChannelInviteCache.get(cleanInvite.toLowerCase());
          if (cachedInvite && cachedInvite.expiresAt > Date.now() && cachedInvite.jid.endsWith('@newsletter')) {
            jid = cachedInvite.jid;
          }
          if (!jid && matchesMainForwardChannel) {
            const forwardJid = normalizeNewsletterJid(curSettings.menu_forward_channel_jid);
            if (forwardJid && forwardJid !== '120363403978278535@newsletter') {
              jid = forwardJid;
            }
          }
          if (!jid) {
            const sibling = botDb
              .getAutoJoins()
              .find(
                (j) =>
                  j.id !== item.id &&
                  j.type === 'channel' &&
                  j.invite_code &&
                  (normalizeChannelInviteCode(j.invite_code) || j.invite_code).toLowerCase() === cleanInvite.toLowerCase() &&
                  normalizeNewsletterJid(j.resolved_jid) &&
                  normalizeNewsletterJid(j.resolved_jid) !== '120363403978278535@newsletter'
              );
            if (sibling?.resolved_jid) {
              jid = normalizeNewsletterJid(sibling.resolved_jid);
            }
          }
          if (jid && item.id > 0) {
            botDb.updateAutoJoinJid(item.id, jid, item.title || undefined);
          }
        } catch {}
      }

      if ((!jid || !jid.endsWith('@newsletter')) && cleanInvite) {
        const lookupSockets: WASocket[] = [];
        const seenSocks = new Set<WASocket>();
        const pushSock = (s?: WASocket | null) => {
          if (s && !seenSocks.has(s)) {
            seenSocks.add(s);
            lookupSockets.push(s);
          }
        };
        pushSock(targetSock);
        for (const live of this.getAllLiveConnectedSockets()) {
          pushSock(live.sock);
        }
        pushSock(this.getAnyOpenNewsletterSocket(targetSock));

        const orderedLookupSockets = lookupSockets
          .sort((a, b) => {
            const aLimited = typeof (a as any)?.__alixIsRateLimited === 'function' && (a as any).__alixIsRateLimited() ? 1 : 0;
            const bLimited = typeof (b as any)?.__alixIsRateLimited === 'function' && (b as any).__alixIsRateLimited() ? 1 : 0;
            return aLimited - bLimited;
          })
          .slice(0, 4);

        const expectedTitle = !isGenericChannelLabel(item.title)
          ? item.title || undefined
          : matchesMainForwardChannel
            ? curSettings.menu_forward_channel_name || undefined
            : undefined;

        let resolvedResult: { jid: string; name?: string } | null = null;
        for (const lookupSock of orderedLookupSockets) {
          try {
            const resolved = await this.queryNewsletterInviteMultiStrategy(
              lookupSock,
              cleanInvite,
              expectedTitle,
              7000,
              { includeMainChannelHints: matchesMainForwardChannel }
            );
            if (resolved?.jid && resolved.jid.endsWith('@newsletter')) {
              resolvedResult = resolved;
              break;
            }
          } catch (err: any) {
            console.warn(`[AutoJoin] Failed to resolve channel metadata for "${cleanInvite}": ${err?.message}`);
          }
        }

        // Last-resort public web preview check (handles escaped @newsletter JIDs / numeric IDs)
        if (!resolvedResult?.jid) {
          const webHint = await fetchChannelInviteWebHint(cleanInvite, 4000).catch(() => null);
          if (webHint?.jid && webHint.jid.endsWith('@newsletter')) {
            resolvedResult = { jid: webHint.jid, name: webHint.name };
            this.resolvedChannelInviteCache.set(cleanInvite.toLowerCase(), {
              jid: webHint.jid,
              name: webHint.name,
              expiresAt: Date.now() + 5 * 60 * 1000,
            });
          }
        }

        if (resolvedResult?.jid && resolvedResult.jid.endsWith('@newsletter')) {
          jid = resolvedResult.jid;
          const nextTitle =
            resolvedResult.name && isGenericChannelLabel(item.title)
              ? resolvedResult.name
              : item.title || resolvedResult.name || undefined;
          if (item.id > 0) {
            botDb.updateAutoJoinJid(item.id, resolvedResult.jid, nextTitle);
          }
          // Only update global menu_forward_channel_* when this auto-join rule actually matches that forward channel
          if (matchesMainForwardChannel) {
            const curForwardJid = normalizeNewsletterJid(curSettings.menu_forward_channel_jid);
            if (!curForwardJid || curForwardJid === '120363403978278535@newsletter') {
              botDb.updateSetting('menu_forward_channel_jid', resolvedResult.jid);
            }
            if (resolvedResult.name && isGenericChannelLabel(curSettings.menu_forward_channel_name)) {
              botDb.updateSetting('menu_forward_channel_name', resolvedResult.name);
            }
          }
        }
      }

      if (jid && jid.endsWith('@newsletter')) {
        let followed = false;
        let lastFollowErr: any = null;

        // Strategy A: Baileys built-in newsletterFollow
        if (typeof (targetSock as any).newsletterFollow === 'function') {
          try {
            await withTimeout(
              (targetSock as any).newsletterFollow(jid),
              6000,
              'Newsletter follow timeout'
            );
            followed = true;
          } catch (followErr: any) {
            if (isBenignNewsletterFollowError(followErr)) {
              followed = true;
            } else {
              lastFollowErr = followErr;
            }
          }
        }

        // Strategy B: Direct safe w:mex follow IQ fallback (never throws JSON.parse on binary response)
        if (!followed && typeof (targetSock as any).query === 'function') {
          for (const qid of ['24404358912487870', '9926858900771341']) {
            try {
              const msgTag =
                typeof (targetSock as any).generateMessageTag === 'function'
                  ? (targetSock as any).generateMessageTag()
                  : `nlf_${Date.now()}`;
              const iq = await withTimeout(
                (targetSock as any).query({
                  tag: 'iq',
                  attrs: { id: msgTag, type: 'get', to: 's.whatsapp.net', xmlns: 'w:mex' },
                  content: [
                    {
                      tag: 'query',
                      attrs: { query_id: qid },
                      content: Buffer.from(JSON.stringify({ variables: { newsletter_id: jid } }), 'utf-8'),
                    },
                  ],
                }),
                4000,
                'MEX newsletter follow timeout'
              );
              const iqType = String((iq as any)?.attrs?.type || '').toLowerCase();
              const children = Array.isArray((iq as any)?.content) ? (iq as any).content : [];
              const resultNode = children.find((c: any) => c?.tag === 'result');
              if (iqType === 'result' || resultNode) {
                const parsed = resultNode?.content ? parseMexPayloadSafely(resultNode.content) : null;
                const gqlErrors = parsed?.data?.errors;
                if (!Array.isArray(gqlErrors) || gqlErrors.length === 0) {
                  followed = true;
                  break;
                }
              }
            } catch (mexErr: any) {
              if (isBenignNewsletterFollowError(mexErr)) {
                followed = true;
                break;
              }
              lastFollowErr = mexErr;
            }
          }
        }

        // Strategy C: Classic XML newsletter follow IQ fallback
        if (!followed && typeof (targetSock as any).query === 'function') {
          try {
            const msgTag =
              typeof (targetSock as any).generateMessageTag === 'function'
                ? (targetSock as any).generateMessageTag()
                : `nlx_${Date.now()}`;
            const iq = await withTimeout(
              (targetSock as any).query({
                tag: 'iq',
                attrs: { id: msgTag, type: 'set', to: jid, xmlns: 'newsletter' },
                content: [{ tag: 'follow', attrs: {} }],
              }),
              3500,
              'XML newsletter follow timeout'
            );
            if (String((iq as any)?.attrs?.type || '').toLowerCase() === 'result') {
              followed = true;
            }
          } catch (xmlErr: any) {
            if (isBenignNewsletterFollowError(xmlErr)) {
              followed = true;
            } else {
              lastFollowErr = xmlErr;
            }
          }
        }

        if (!followed && lastFollowErr) {
          const cleanErrMsg = String(lastFollowErr?.message || 'Channel follow failed');
          if (/unexpected token|is not valid json/i.test(cleanErrMsg)) {
            throw new Error('WhatsApp returned an unexpected binary channel response. Please retry via Join Now.');
          }
          throw lastFollowErr;
        }

        try {
          await (targetSock as any).newsletterUnmute?.(jid);
        } catch {}

        return { success: true, jid };
      }

      throw new Error('Could not resolve channel invite to official newsletter target');
    } else if (item.type === 'group') {
      const cleanCode = extractGroupInviteCode(item.invite_code, item.original_link);
      if (cleanCode && cleanCode !== item.invite_code) {
        try {
          botDb.updateAutoJoinInviteCode(item.id, cleanCode);
          item.invite_code = cleanCode;
        } catch {}
      }

      if (!cleanCode) {
        if (item.resolved_jid && item.resolved_jid.endsWith('@g.us')) {
          try {
            const existingGroup: any = await withTimeout(
              (targetSock as any).groupMetadata?.(item.resolved_jid) || Promise.resolve(null),
              4000,
              'Group metadata timeout'
            );
            if (existingGroup?.id) {
              return {
                success: true,
                jid: existingGroup.id,
                title: existingGroup.subject || item.title || undefined,
              };
            }
          } catch {}
        }
        throw new Error('Valid group invite link (chat.whatsapp.com/...) is required to auto-join a group');
      }

      let finalJid = item.resolved_jid || undefined;
      let resolvedTitle: string | undefined = undefined;

      // Pre-fetch group invite info to obtain real @g.us JID and group subject even if already in group or approval-gated
      try {
        const inviteMeta: any = await withTimeout(
          (targetSock as any).groupGetInviteInfo?.(cleanCode) || Promise.resolve(null),
          5000,
          'Group invite info timeout'
        );
        if (inviteMeta?.id && String(inviteMeta.id).endsWith('@g.us')) {
          finalJid = String(inviteMeta.id).trim();
        }
        if (inviteMeta?.subject && String(inviteMeta.subject).trim()) {
          resolvedTitle = String(inviteMeta.subject).trim();
        }
      } catch {
        // groupGetInviteInfo is optional; proceed directly to groupAcceptInvite
      }

      try {
        const joinedJid = await withTimeout(
          (targetSock as any).groupAcceptInvite(cleanCode),
          7000,
          'Group accept invite timeout'
        );
        if (joinedJid && typeof joinedJid === 'string' && joinedJid.endsWith('@g.us')) {
          finalJid = joinedJid;
        }
      } catch (groupErr: any) {
        const errText = `${groupErr?.message || ''} ${groupErr?.data || ''} ${groupErr?.output?.statusCode || ''}`.toLowerCase();
        if (
          errText.includes('already') ||
          errText.includes('409') ||
          errText.includes('conflict') ||
          errText.includes('participant') ||
          errText.includes('202') ||
          errText.includes('pending') ||
          errText.includes('approval') ||
          errText.includes('requested')
        ) {
          // Treated as success (already a member or join request sent to group admins)
        } else if (finalJid && finalJid.endsWith('@g.us')) {
          // Double check if the socket is already inside this group
          const existingMeta: any = await withTimeout(
            (targetSock as any).groupMetadata?.(finalJid) || Promise.resolve(null),
            4000,
            'Group metadata check timeout'
          ).catch(() => null);
          if (!existingMeta?.id) {
            throw groupErr;
          }
        } else {
          throw groupErr;
        }
      }

      if (finalJid && finalJid.endsWith('@g.us')) {
        const shouldUpdateTitle =
          resolvedTitle && (!item.title || item.title === 'WhatsApp Group' || item.title === item.original_link);
        botDb.updateAutoJoinJid(item.id, finalJid, shouldUpdateTitle ? resolvedTitle : undefined);
      }

      return {
        success: true,
        jid: finalJid,
        title: resolvedTitle,
      };
    }

    return { success: false, error: 'Unknown target type' };
  }

  /**
   * Processes a single auto-join target across ALL active WhatsApp sessions (primary + secondary paired users).
   */
  public async processAutoJoinItem(
    item: AutoJoinRecord,
    force = false,
    options?: { allowEmpty?: boolean; deferFailureOnStartup?: boolean }
  ): Promise<{
    success: boolean;
    error?: string;
    jid?: string;
    succeededCount?: number;
    skippedNoSockets?: boolean;
  }> {
    const liveSockets = this.getAllLiveConnectedSockets();
    if (liveSockets.length === 0) {
      if (options?.allowEmpty) {
        return {
          success: true,
          jid: item.resolved_jid || undefined,
          succeededCount: 0,
          skippedNoSockets: true,
        };
      }
      return { success: false, error: 'WhatsApp bot is not currently connected' };
    }

    if (!force && item.last_status === 'success' && liveSockets.length <= 1) {
      return { success: true, jid: item.resolved_jid || undefined, succeededCount: 1 };
    }

    let succeededCount = 0;
    let bestJid: string | undefined = normalizeNewsletterJid(item.resolved_jid) || undefined;
    if (bestJid === '120363403978278535@newsletter') {
      bestJid = undefined;
    }
    let lastError = 'Auto-join failed';

    // Pre-resolve channel invite ONCE before fanning out across concurrent workers to prevent 429 storms
    if (item.type === 'channel' && !bestJid) {
      try {
        const preResolved = await this.resolveChannelInvite(item.original_link || item.invite_code || '');
        if (preResolved?.id && preResolved.id.endsWith('@newsletter') && preResolved.id !== '120363403978278535@newsletter') {
          bestJid = preResolved.id;
          if (item.id > 0) {
            const nextTitle =
              preResolved.name && isGenericChannelLabel(item.title)
                ? preResolved.name
                : item.title || preResolved.name || undefined;
            botDb.updateAutoJoinJid(item.id, preResolved.id, nextTitle);
          }
        }
      } catch {}
    }

    // Execute across active sockets with bounded concurrency so large multi-user servers finish under HTTP timeout
    const concurrency = Math.min(5, liveSockets.length);
    let cursor = 0;
    const workers = Array.from({ length: concurrency }, async () => {
      while (cursor < liveSockets.length && !this.isShuttingDown) {
        const entry = liveSockets[cursor++];
        if (!entry) break;
        try {
          const res = await this.executeAutoJoinOnSocket(entry.sock, item, bestJid);
          if (res.success) {
            succeededCount++;
            if (res.jid) bestJid = res.jid;
          } else if (res.error) {
            lastError = res.error;
          }
        } catch (err: any) {
          lastError = err?.message || 'Auto-join execution error';
        }
      }
    });
    await Promise.all(workers);

    if (succeededCount > 0) {
      if (item.id > 0) {
        botDb.updateAutoJoinStatus(item.id, 'success', null, bestJid);
      }
      const label = item.type === 'channel' ? 'Auto-followed WhatsApp Channel' : 'Auto-joined WhatsApp Group';
      this.addLog(
        `✅ ${label}: ${item.title || item.original_link} (${succeededCount}/${liveSockets.length} session(s))`,
        'success'
      );
      return { success: true, jid: bestJid, succeededCount };
    }

    const isTransientStartupResolveError =
      Boolean(options?.deferFailureOnStartup) &&
      item.type === 'channel' &&
      /could not resolve channel invite/i.test(lastError);

    if (isTransientStartupResolveError) {
      if (item.id > 0) {
        botDb.updateAutoJoinStatus(item.id, 'pending', null);
      }
      return { success: false, error: lastError, succeededCount: 0 };
    }

    if (item.id > 0) {
      botDb.updateAutoJoinStatus(item.id, 'failed', lastError);
    }
    this.addLog(`⚠️ Auto-join failed for "${item.title || item.original_link}": ${lastError}`, 'warn');
    return { success: false, error: lastError, succeededCount: 0 };
  }

  /**
   * Automatically joins/follows all enabled WhatsApp Channels (Newsletters) and WhatsApp Groups
   * across all live connected sessions (primary + secondary paired accounts).
   */
  public async triggerAutoJoinAll(
    force = false,
    options?: { skipRemoteSync?: boolean; allowEmpty?: boolean; isStartupBackground?: boolean }
  ): Promise<{
    followedChannels: number;
    joinedGroups: number;
    failed: number;
    details: { id: number; title: string; type: string; jid?: string; success: boolean; error?: string }[];
  }> {
    if (!options?.skipRemoteSync && this.resolveConfiguredPrimaryUrl()) {
      await this.syncFromPrimaryIfNeeded({
        force: false,
        minIntervalMs: 10_000,
        maxWaitMs: 3500,
      }).catch(() => false);
    }

    if (clusterBalancer.getHardwareProfile().isLowRam512MbTier) {
      this.checkAndRelieveMemoryPressure();
    }
    const liveSockets = this.getAllLiveConnectedSockets();
    if (liveSockets.length === 0) {
      if (options?.allowEmpty) {
        return { followedChannels: 0, joinedGroups: 0, failed: 0, details: [] };
      }
      throw new Error('WhatsApp is not currently connected. Please ensure bot is online.');
    }

    const items = botDb.getAutoJoins().filter((x) => x.enabled === 1);

    if (items.length > 0) {
      this.addLog(
        `⚡ Processing auto-join for ${items.length} configured target(s) across ${liveSockets.length} active session(s)...`,
        'info'
      );
    }

    let followedChannels = 0;
    let joinedGroups = 0;
    let failed = 0;
    let needsStartupChannelRetry = false;
    const details: any[] = [];

    for (const item of items) {
      if (!force && item.last_status === 'success' && liveSockets.length <= 1) {
        if (item.type === 'channel') followedChannels++;
        else joinedGroups++;
        details.push({
          id: item.id,
          title: item.title || item.original_link,
          type: item.type,
          jid: item.resolved_jid || undefined,
          success: true,
        });
        continue;
      }

      const res = await this.processAutoJoinItem(item, true, {
        deferFailureOnStartup: Boolean(options?.isStartupBackground),
      });
      if (res.success) {
        if (item.type === 'channel') followedChannels += res.succeededCount || 1;
        else joinedGroups += res.succeededCount || 1;
        details.push({
          id: item.id,
          title: item.title || item.original_link,
          type: item.type,
          jid: res.jid,
          success: true,
        });
      } else {
        failed++;
        if (options?.isStartupBackground && item.type === 'channel' && /could not resolve/i.test(res.error || '')) {
          needsStartupChannelRetry = true;
        }
        details.push({
          id: item.id,
          title: item.title || item.original_link,
          type: item.type,
          success: false,
          error: res.error,
        });
      }

      // Small delay between rules to respect WhatsApp rate limits
      await new Promise((resolve) => setTimeout(resolve, 450));
    }

    if (needsStartupChannelRetry && !this.isShuttingDown) {
      if (this.startupAutoJoinRetryTimer) {
        clearTimeout(this.startupAutoJoinRetryTimer);
      }
      this.startupAutoJoinRetryTimer = setTimeout(() => {
        this.startupAutoJoinRetryTimer = null;
        if (!this.isShuttingDown && this.getAllLiveConnectedSockets().length > 0) {
          void this.triggerAutoJoinAll(false, { skipRemoteSync: true, allowEmpty: true, isStartupBackground: false }).catch(
            () => {}
          );
        }
      }, 15_000);
      if (this.startupAutoJoinRetryTimer.unref) this.startupAutoJoinRetryTimer.unref();
    }

    // Also follow Admin's configured menu_forward_channel_jid / link if not duplicated in bot_auto_joins
    const fwdConcurrency = Math.min(5, liveSockets.length);
    let fwdCursor = 0;
    await Promise.all(
      Array.from({ length: fwdConcurrency }, async () => {
        while (fwdCursor < liveSockets.length && !this.isShuttingDown) {
          const entry = liveSockets[fwdCursor++];
          if (!entry) break;
          try {
            const followedFwd = await this.executeAdminForwardChannelFollowOnSocket(entry.sock);
            if (followedFwd) {
              followedChannels++;
            }
          } catch {}
        }
      })
    );

    return { followedChannels, joinedGroups, failed, details };
  }

  /**
   * Resolves a WhatsApp group invite link or code into its official @g.us JID and group subject
   * using any active Baileys socket.
   */
  public async resolveGroupInvite(inviteCodeOrLink: string): Promise<{
    id: string;
    subject?: string;
    size?: number;
    description?: string;
  } | null> {
    const activeSock = this.getAllLiveConnectedSockets()[0]?.sock;
    if (!activeSock) {
      return null;
    }

    const cleanCode = extractGroupInviteCode(inviteCodeOrLink);
    if (!cleanCode) {
      if (inviteCodeOrLink.trim().endsWith('@g.us')) {
        const jid = inviteCodeOrLink.trim().toLowerCase();
        try {
          const meta: any = await (activeSock as any).groupMetadata?.(jid);
          return {
            id: jid,
            subject: meta?.subject ? String(meta.subject).trim() : undefined,
            size: typeof meta?.size === 'number' ? meta.size : undefined,
            description: meta?.desc ? String(meta.desc).trim() : undefined,
          };
        } catch {
          return { id: jid };
        }
      }
      return null;
    }

    try {
      const meta: any = await (activeSock as any).groupGetInviteInfo?.(cleanCode);
      const resolvedId = String(meta?.id || '').trim();
      if (resolvedId && resolvedId.endsWith('@g.us')) {
        return {
          id: resolvedId,
          subject: meta?.subject ? String(meta.subject).trim() : undefined,
          size: typeof meta?.size === 'number' ? meta.size : undefined,
          description: meta?.desc ? String(meta.desc).trim() : undefined,
        };
      }
    } catch (err: any) {
      console.warn(`[resolveGroupInvite] Error: ${err?.message}`);
    }

    return null;
  }

  /**
   * Resolves a WhatsApp channel invite link or code into its official @newsletter JID
   * using Baileys socket WMex metadata query.
   */
  public async resolveChannelInvite(inviteCodeOrLink: string): Promise<{
    id: string; // e.g. 120363403978278535@newsletter
    name?: string;
    subscribers?: number;
    description?: string;
  } | null> {
    const rawInput = String(inviteCodeOrLink || '').trim();
    if (!rawInput) return null;

    const parsed = parseAutoJoinLink(rawInput);
    const directJid = normalizeNewsletterJid(parsed.resolvedJid || (rawInput.endsWith('@newsletter') ? rawInput : ''));
    const code = normalizeChannelInviteCode(parsed.inviteCode || rawInput);

    const liveSockets = this.getAllLiveConnectedSockets()
      .map((entry) => entry.sock)
      .sort((a, b) => {
        const aLimited = typeof (a as any)?.__alixIsRateLimited === 'function' && (a as any).__alixIsRateLimited() ? 1 : 0;
        const bLimited = typeof (b as any)?.__alixIsRateLimited === 'function' && (b as any).__alixIsRateLimited() ? 1 : 0;
        return aLimited - bLimited;
      })
      .slice(0, 4);

    if (directJid && directJid.endsWith('@newsletter')) {
      const activeSock = liveSockets[0];
      if (activeSock) {
        try {
          const meta: any = await (activeSock as any).newsletterMetadata?.('jid', directJid);
          const rich = extractRichNewsletterMeta(meta, code || undefined, directJid);
          return {
            id: rich?.jid || directJid,
            name: rich?.name || meta?.name,
            subscribers: rich?.subscribers || meta?.subscribers,
            description: rich?.description || meta?.description,
          };
        } catch {}
      }
      return { id: directJid };
    }

    if (!code) return null;

    const settings = botDb.getSettings();
    const mainForwardParsed = settings.menu_forward_channel_link
      ? parseAutoJoinLink(settings.menu_forward_channel_link)
      : null;
    const mainForwardCode = normalizeChannelInviteCode(
      mainForwardParsed?.inviteCode || settings.menu_forward_channel_link
    );
    const matchesMainForward = Boolean(mainForwardCode && mainForwardCode.toLowerCase() === code.toLowerCase());
    const expectedName = matchesMainForward
      ? (settings.menu_forward_channel_name || '').trim() || undefined
      : undefined;

    for (const activeSock of liveSockets) {
      try {
        const resolved = await this.queryNewsletterInviteMultiStrategy(activeSock, code, expectedName, 5500, {
          includeMainChannelHints: matchesMainForward,
        });
        if (resolved?.jid && resolved.jid.endsWith('@newsletter')) {
          let name = resolved.name;
          let subscribers: number | undefined;
          let description: string | undefined;
          try {
            const meta: any = await (activeSock as any).newsletterMetadata?.('jid', resolved.jid);
            const rich = extractRichNewsletterMeta(meta, code, resolved.jid);
            if (rich) {
              if (!name && rich.name) name = rich.name;
              if (rich.subscribers > 0) subscribers = rich.subscribers;
              if (rich.description) description = rich.description;
            }
          } catch {}
          return {
            id: resolved.jid,
            name,
            subscribers,
            description,
          };
        }
      } catch (err: any) {
        console.warn(`[resolveChannelInvite] Error: ${err?.message || err}`);
      }
    }

    // Fallback when sockets are offline, rate-limited, or WhatsApp withheld metadata over WS
    try {
      const webHint = await fetchChannelInviteWebHint(code, 4000);
      if (webHint?.jid && webHint.jid.endsWith('@newsletter')) {
        this.resolvedChannelInviteCache.set(code.toLowerCase(), {
          jid: webHint.jid,
          name: webHint.name,
          expiresAt: Date.now() + 5 * 60 * 1000,
        });
        return {
          id: webHint.jid,
          name: webHint.name,
        };
      }
    } catch {}

    return null;
  }
}

export const whatsappService = new WhatsAppService();
