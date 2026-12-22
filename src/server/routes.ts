import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import AdmZip from 'adm-zip';
import { Router, Request, Response } from 'express';
import {
  whatsappService,
  resolveImageBuffer,
  invalidateMenuImageCache,
  resolvePairingCompanionMode,
  resolveQrCompanionMode,
} from './whatsapp.ts';
import {
  validatePhoneNumber,
  sanitizePairingCode,
  validatePairingCode,
  parseAutoJoinLink,
} from '../utils/phone.ts';
import {
  buildSenderBroadcastSummary,
  collectAuthorizedCandidateWorkerUrls,
  validateSenderBroadcastRequest,
  type BroadcastDeliveryItem,
} from '../utils/senderBroadcast.ts';
import { botDb } from './db.ts';
import {
  reloadFolderCommandFile,
  reloadRuntimeDatabaseFromBridge,
  removeFolderCommandFile,
  setClusterSessionRefresher,
} from '../bot/folderCommandExecutor.ts';
import { validateCommandCode } from './commandRunner.ts';
import {
  collectUnifiedMainServerSessions,
  getMenuMessage,
} from '../bot/commands.ts';
import { mergeBoostResults, normalizeNewsletterJidStrict } from '../bot/channelAutoReact.ts';
import { formatUptime } from '../utils/format.ts';
import { generateMasterPrompt } from './masterPrompt.ts';
import {
  isPasswordConfigured,
  verifyPassword,
  checkRateLimit,
  recordFailedAttempt,
  clearRateLimit,
  createAdminSession,
  requireAdminAuth,
  requireClusterAuth,
  extractToken,
} from './auth.ts';
import { keepAliveService } from './keepAlive.ts';
import { buildClusterNodes, computeClusterMetrics } from '../utils/pairingPortal.ts';
import { buildAllCommandsAtoZZip } from './commandsZipExport.ts';
import {
  clusterBalancer,
  formatRamLabel,
  getDefaultHerokuWorkerUrls,
  mergeClusterSessions,
  partitionMainOwnerClusterSessions,
  normalizeWorkerBaseUrl,
  parseClusterWorkerUrls,
  resolveEffectiveClusterWorkerUrls,
  resolveManualServerSelection,
  selectClusterNodeForPairing,
} from './clusterBalancer.ts';
import { createTenantRouter, flushTenantSnapshotToDbNow, tenantPlatform } from './tenantPlatform.ts';
import { sessionCloudSync, DEFAULT_FALLBACK_RENDER_URL } from './sessionCloudSync.ts';
import {
  parseGitHubRepoSpec,
  sanitizeGitHubBranch,
} from './githubRepoVault.ts';
import {
  buildGitHubCommandRelPath,
  deleteCommandFromGitHubAndDisk,
  isCustomSaveableCommand,
  isGitHubCommandsSyncActive,
  maskGitHubToken,
  probeGitHubCommandsRepo,
  resolveGitHubCommandsConfig,
  syncAllCustomCommandsToGitHub,
  syncCommandToGitHubAndDisk,
  type GitHubCommandSyncResult,
} from './githubCommandsSync.ts';
import {
  isGitHubConfigSyncActive,
  pushBotSettingsToGitHub,
  pushHerokuServersToGitHub,
} from './githubConfigSync.ts';
import {
  SUPABASE_SETUP_SQL,
  clearRuntimeSupabaseConfig,
  getMaskedRuntimeSupabaseConfig,
  supabaseVault,
  isSupabaseVaultConfigured,
  buildWorkerNodeScope,
  validateAndSaveRuntimeSupabaseConfig,
} from './supabaseVault.ts';
import {
  evaluateClusterRoleFromDiscovery,
  withTimeout,
} from '../bot/runtimeResilience.ts';
import {
  cleanSessionPhone,
  deserializeSocketRpcValue,
  extractVaultBackedWorkerSessions,
  isAllowedRemoteSocketMethod,
  mergeLiveWithFallbackWorkerSessions,
  serializeSocketRpcValue,
} from './unifiedSessionFabric.ts';
import {
  buildPublicMaintenancePayload,
  evaluateMaintenanceBlock,
  isMaintenanceSettingKey,
  mergeMaintenanceUpdate,
  parseMaintenanceStateFromSettings,
  serializeMaintenanceStateToSettings,
} from './maintenanceMode.ts';

export const apiRouter = Router();

const getCurrentMaintenanceState = () => {
  return parseMaintenanceStateFromSettings(botDb.getSettings());
};

const hasValidAdminRequestToken = (req: Request): boolean => {
  try {
    const token = extractToken(req);
    if (!token) return false;
    return Boolean(botDb.getSession(token));
  } catch {
    return false;
  }
};

apiRouter.use((req, _res, next) => {
  try {
    const targetHeader = String(req.headers['x-cluster-target-url'] || '').split(',')[0].trim();
    const rawHost = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
    if (targetHeader && !targetHeader.includes('localhost') && !targetHeader.includes('127.0.0.1')) {
      clusterBalancer.recordDetectedSelfOrigin(targetHeader);
    } else if (rawHost && !rawHost.includes('localhost') && !rawHost.includes('127.0.0.1')) {
      const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim() || 'https';
      clusterBalancer.recordDetectedSelfOrigin(`${proto}://${rawHost}`);
    }
  } catch {}
  next();
});

// Backend-enforced Maintenance Mode guard (Full Website & Bot Creator-only modes)
apiRouter.use((req, res, next) => {
  const state = getCurrentMaintenanceState();
  if (!state.websiteEnabled && !state.creatorEnabled) {
    return next();
  }
  const decision = evaluateMaintenanceBlock({
    method: req.method,
    path: req.path,
    hasValidAdminToken: hasValidAdminRequestToken(req),
    state,
  });
  if (!decision.blocked) {
    return next();
  }
  res.setHeader('Retry-After', '300');
  res.setHeader('Cache-Control', 'no-store');
  return res.status(decision.statusCode).json({
    success: false,
    code: decision.code,
    error: decision.reason,
    message: decision.reason,
    maintenance: buildPublicMaintenancePayload(state),
  });
});

const resolvePrimaryPublicUrl = (): string => {
  const settings = botDb.getSettings();
  const renderTs = botDb.getSettingTimestamps().render_url || 0;
  const detectedSelf = clusterBalancer.getDetectedSelfOrigin();
  const isFallbackRenderSetting =
    Boolean(settings.render_url) &&
    normalizeWorkerBaseUrl(settings.render_url) === normalizeWorkerBaseUrl(DEFAULT_FALLBACK_RENDER_URL) &&
    renderTs <= 1 &&
    !process.env.HEROKU_APP_NAME?.trim() &&
    !process.env.APP_URL?.trim();
  const keepAliveUrl = keepAliveService.isUsingFallbackDefaultUrl() ? '' : keepAliveService.getStatus().renderUrl;
  const candidate = (
    (isFallbackRenderSetting && detectedSelf ? detectedSelf : '') ||
    keepAliveUrl ||
    (!isFallbackRenderSetting ? settings.render_url : '') ||
    detectedSelf ||
    (process.env.HEROKU_APP_NAME ? `https://${process.env.HEROKU_APP_NAME}.herokuapp.com` : '') ||
    process.env.APP_URL ||
    settings.render_url ||
    keepAliveService.getStatus().renderUrl ||
    ''
  ).trim();
  return normalizeWorkerBaseUrl(candidate) || '';
};

const resolveRequestOrigin = (req: Request): string => {
  try {
    const targetHeader = normalizeWorkerBaseUrl(String(req.headers['x-cluster-target-url'] || '').split(',')[0].trim());
    if (targetHeader && !targetHeader.includes('localhost') && !targetHeader.includes('127.0.0.1')) {
      return targetHeader;
    }
    const rawHost = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
    if (!rawHost || rawHost.includes('localhost') || rawHost.includes('127.0.0.1')) return '';
    const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim() || 'https';
    return normalizeWorkerBaseUrl(`${proto}://${rawHost}`) || '';
  } catch {
    return '';
  }
};

const applyIncomingClusterSnapshot = (
  payload: any,
  options?: { selfOrigin?: string | null; allowPrimaryUrlSave?: boolean }
) => {
  if (payload?.primaryUrl) {
    clusterBalancer.recordKnownPeerUrls([payload.primaryUrl]);
  }
  if (Array.isArray(payload?.clusterPeers)) {
    clusterBalancer.recordKnownPeerUrls(payload.clusterPeers);
  }
  const result = botDb.applyClusterSyncSnapshot(payload, options);
  if (typeof payload?.tenantSnapshot === 'string' && payload.tenantSnapshot.trim().length > 2) {
    try {
      const mergedTenantSnap =
        botDb.getSetting('multi_tenant_platform_snapshot_v1') || payload.tenantSnapshot;
      tenantPlatform.restorePlatformSnapshotJson(mergedTenantSnap);
    } catch {}
  }
  reloadRuntimeDatabaseFromBridge();
  invalidateMenuImageCache();
  try {
    const updatedSettings = botDb.getSettings();
    keepAliveService.updateConfig({
      enabled: updatedSettings.keep_alive_enabled !== 'false',
      intervalMinutes: parseInt(updatedSettings.keep_alive_interval_minutes || '4', 10) || 4,
    });
  } catch {
    // Non-fatal keepAlive sync
  }
  return result;
};

clusterBalancer.setSyncSnapshotProvider(() =>
  botDb.getClusterSyncSnapshot(resolvePrimaryPublicUrl() || undefined)
);
clusterBalancer.setClusterSyncApplier(applyIncomingClusterSnapshot);
setClusterSessionRefresher((opts) =>
  collectUnifiedMainServerSessions({
    sock: opts?.sock,
    ownerPhone: opts?.ownerPhone,
    perWorkerTimeoutMs: 4500,
  })
);

const lastWorkerVaultBackupAt = new Map<string, number>();
const lastWorkerVaultRestoreAt = new Map<string, number>();

clusterBalancer.setOnWorkersProbed(async (workers) => {
  if (!workers || workers.length === 0) return;
  const settings = botDb.getSettings();
  if (settings.is_cluster_worker === 'true') return;
  const primaryUrl = resolvePrimaryPublicUrl();
  const now = Date.now();
  let anyBackupUpdated = false;

  // Process workers strictly SEQUENTIALLY (1 worker at a time) so 9+ worker servers never
  // deserialize, fetch, and JSON.stringify multi-MB session payloads simultaneously on 512MB dynos!
  for (const w of workers) {
    if (!w.online || !w.url) continue;
    const wKey = w.url.trim().replace(/\/+$/, '').toLowerCase();
    const reportedCount = Math.max(w.activeSessions || 0, w.registeredSessions ?? 0);
    let existingBackup = botDb.getWorkerVaultBackup(wKey);

    if (reportedCount === 0 && (!existingBackup || existingBackup.sessionCount === 0) && isSupabaseVaultConfigured()) {
      try {
        const pulledWorkerSb = await supabaseVault.pullNodeSessions(buildWorkerNodeScope(w.url));
        if (pulledWorkerSb?.ok && Object.keys(pulledWorkerSb.sessions).length > 0) {
          botDb.upsertWorkerVaultBackup(w.url, pulledWorkerSb.sessions, Date.now());
          existingBackup = botDb.getWorkerVaultBackup(wKey);
        }
      } catch {}
    }

    if (reportedCount === 0 && existingBackup && existingBackup.sessionCount > 0) {
      const lastRestore = lastWorkerVaultRestoreAt.get(wKey) || 0;
      if (now - lastRestore >= 45_000) {
        lastWorkerVaultRestoreAt.set(wKey, now);
        try {
          await clusterBalancer.pushWorkerVaultRestore(
            w.url,
            existingBackup.sessions,
            primaryUrl || undefined,
            existingBackup.userSettings
          );
        } catch {}
      }
    } else if (reportedCount > 0) {
      const needsBackupRefresh =
        !existingBackup ||
        existingBackup.sessionCount !== reportedCount ||
        now - existingBackup.updatedAt >= 900_000;
      const lastFetch = lastWorkerVaultBackupAt.get(wKey) || 0;
      if (needsBackupRefresh && now - lastFetch >= 30_000) {
        lastWorkerVaultBackupAt.set(wKey, now);
        try {
          const exported = await clusterBalancer.fetchWorkerVaultExport(w.url);
          if (exported.ok && Object.keys(exported.sessions).length > 0) {
            const localPrimaryPhone = String(whatsappService.getStatus().phoneNumber || '').replace(/\D/g, '');
            const filteredExported: Record<string, any> = {};
            for (const [expPhone, expEntry] of Object.entries(exported.sessions)) {
              const cleanExp = String(expPhone || '').replace(/\D/g, '');
              if (localPrimaryPhone && cleanExp === localPrimaryPhone) continue;
              filteredExported[cleanExp || expPhone] = expEntry;
            }
            // Detect sessions backed up on Primary that are missing from this worker (e.g. worker
            // restarted & got 1 new pairing before Primary finished restoring its previous sessions).
            const missingSessions: Record<string, any> = {};
            if (existingBackup?.sessions) {
              const livePhones = new Set(
                Object.keys(filteredExported).map((p) => String(p || '').replace(/\D/g, '')).filter(Boolean)
              );
              for (const [savedPhone, savedEntry] of Object.entries(existingBackup.sessions)) {
                const cleanSaved = String(savedPhone || '').replace(/\D/g, '');
                if (cleanSaved && !livePhones.has(cleanSaved) && savedEntry?.files?.['creds.json']) {
                  missingSessions[cleanSaved] = savedEntry;
                }
              }
            }
            // Non-destructive merge preserves all backed-up sessions while adding new ones
            const backupChanged =
              Object.keys(filteredExported).length > 0
                ? botDb.upsertWorkerVaultBackup(
                    wKey,
                    filteredExported,
                    Date.now(),
                    exported.userSettings
                  )
                : false;
            if (backupChanged || Object.keys(missingSessions).length > 0) {
              anyBackupUpdated = true;
            }
            if (Object.keys(missingSessions).length > 0) {
              const lastRestore = lastWorkerVaultRestoreAt.get(wKey) || 0;
              if (now - lastRestore >= 45_000) {
                lastWorkerVaultRestoreAt.set(wKey, now);
                try {
                  await clusterBalancer.pushWorkerVaultRestore(
                    w.url,
                    missingSessions,
                    primaryUrl || undefined,
                    existingBackup?.userSettings
                  );
                } catch {}
              }
            }
          }
        } catch {}
      }
    }
    // Let GC reclaim each worker's temporary JSON buffer before moving to the next worker
    await new Promise<void>((resolve) => setImmediate(resolve));
  }

  // Keep unified cluster session directory warm for synchronous command APIs (sessionManager.liveSessions())
  const onlineWorkerUrls = workers
    .filter((w) => w.online && w.url)
    .map((w) => w.url);
  if (onlineWorkerUrls.length > 0 && clusterBalancer.getRemoteSessionsCacheAgeMs() >= 20_000) {
    try {
      await clusterBalancer.fetchDirectClusterSessions(onlineWorkerUrls, {
        perWorkerTimeoutMs: 4500,
      });
    } catch {}
  }

  if (anyBackupUpdated) {
    // Worker session backups do NOT modify Bot Creator accounts or cluster server lists.
    whatsappService.scheduleCloudVaultSync(8000, false);
  }
});

const runClusterMaintenanceSweep = () => {
  try {
    if (whatsappService.getMemoryPressureLevel() === 'critical') return;
    const settings = botDb.getSettings();
    if (settings.is_cluster_worker === 'true') return;
    const rawWorkers = resolveEffectiveClusterWorkerUrls(settings.cluster_worker_urls);
    if (!rawWorkers) return;
    const selfOrigin = resolvePrimaryPublicUrl();
    void clusterBalancer
      .getOrProbeWorkers(rawWorkers, selfOrigin, false, 45_000)
      .then((workers) => {
        const primaryHash = botDb.getClusterConfigSyncHash();
        const outOfSync = workers.filter(
          (w) => w.online && (!w.syncHash || w.syncHash !== primaryHash)
        );
        if (outOfSync.length > 0) {
          void clusterBalancer.syncStateToAllWorkers({
            rawWorkerUrls: rawWorkers,
            selfOrigin,
            onlyOutOfSync: true,
          });
        }
      })
      .catch(() => {});
  } catch {}
};

// Post-boot cluster sweep (staggered 25s after startup so primary WhatsApp socket + KeepAlive settle first)
const startupClusterSweepTimer = setTimeout(() => {
  void whatsappService.waitForCloudVaultBootstrap(6000).then(() => {
    runClusterMaintenanceSweep();
  });
}, 25_000);
if (startupClusterSweepTimer.unref) startupClusterSweepTimer.unref();

// Background worker health, config sync & session backup sweep (every 3 minutes on Primary)
const clusterMaintenanceInterval = setInterval(runClusterMaintenanceSweep, 180_000);
if (clusterMaintenanceInterval.unref) clusterMaintenanceInterval.unref();

let clusterSyncDebounceTimer: NodeJS.Timeout | null = null;

function scheduleClusterPushSync(delayMs = 250): void {
  if (clusterSyncDebounceTimer) {
    clearTimeout(clusterSyncDebounceTimer);
  }
  clusterSyncDebounceTimer = setTimeout(() => {
    clusterSyncDebounceTimer = null;
    try {
      const settings = botDb.getSettings();
      const rawWorkers = resolveEffectiveClusterWorkerUrls(settings.cluster_worker_urls);
      if (!rawWorkers) return;
      void clusterBalancer.syncStateToAllWorkers({
        rawWorkerUrls: rawWorkers,
        selfOrigin: resolvePrimaryPublicUrl(),
      });
    } catch {
      // Non-blocking background sync
    }
  }, delayMs);
}

function resolveAuthorizedClusterWorkerUrl(rawUrl?: string | null, sessionIdHint?: string | null): string | null {
  const settings = botDb.getSettings();
  const rawWorkers = resolveEffectiveClusterWorkerUrls(settings.cluster_worker_urls);
  const allowedList = parseClusterWorkerUrls(rawWorkers, resolvePrimaryPublicUrl());
  if (allowedList.length === 0) return null;

  const cleanInput = rawUrl ? normalizeWorkerBaseUrl(String(rawUrl)) : '';
  if (cleanInput) {
    const matched = allowedList.find((u) => u.toLowerCase() === cleanInput.toLowerCase());
    if (matched) return matched;
  }

  // Fallback by namespaced ID: worker-<serverId>-...
  if (sessionIdHint && typeof sessionIdHint === 'string') {
    const m = /^worker-(\d+)-/i.exec(sessionIdHint.trim());
    if (m) {
      const idx = parseInt(m[1], 10) - 2;
      if (idx >= 0 && idx < allowedList.length) {
        return allowedList[idx];
      }
    }
  }
  return null;
}

function extractTargetPhoneFromSessionInput(sessionId?: string | null, phoneNumber?: string | null): string | undefined {
  const cleanPhone = String(phoneNumber || '').replace(/\D/g, '');
  if (cleanPhone) return cleanPhone;
  const rawId = String(sessionId || '').trim();
  if (!rawId) return undefined;
  const unwrapped = rawId.replace(/^worker-\d+-/i, '');
  if (unwrapped.startsWith('account-')) {
    const extracted = unwrapped.slice('account-'.length).replace(/\D/g, '');
    return extracted || undefined;
  }
  if (unwrapped.startsWith('session-primary')) {
    return undefined;
  }
  const digits = unwrapped.replace(/\D/g, '');
  return digits || undefined;
}

// ==========================================
// PUBLIC ENDPOINTS (Preserved & Functional)
// ==========================================

// Retrieve live WhatsApp bot status and recent activity logs
// Public health check and ping endpoints (exposes hardware profile, capacity & sync hash for cluster probing)
const buildPublicHealthJson = () => {
  const hw = clusterBalancer.getHardwareProfile();
  const mem = process.memoryUsage();
  const status = whatsappService.getStatus();
  const cmds = botDb.getCommands();
  let customCommandsCount = 0;
  for (let i = 0; i < cmds.length; i++) {
    if (cmds[i].is_js === 1) customCommandsCount++;
  }
  const localDetails = whatsappService.getAllLocalSessionDetails();
  const activeSessions = whatsappService.getActiveSessionCount();
  return {
    success: true,
    status: 'ok',
    bot: 'ALI-MD BOT',
    connected: status.connected,
    activeSessions,
    registeredSessions: Math.max(activeSessions, localDetails.length),
    maxSessions: whatsappService.getMaxLocalSessionCapacity(),
    syncHash: botDb.getClusterConfigSyncHash(),
    customCommandsCount,
    totalCommandsCount: cmds.length,
    detectedRamMb: hw.detectedRamMb,
    provider: hw.provider,
    hardware: hw,
    memoryUsageMb: Math.round((mem.rss / (1024 * 1024)) * 10) / 10,
    heapUsedMb: Math.round((mem.heapUsed / (1024 * 1024)) * 10) / 10,
    timestamp: Date.now(),
    uptime: process.uptime(),
    keepAlive: keepAliveService.getStatus().enabled,
  };
};

apiRouter.get('/health', (_req: Request, res: Response) => {
  res.json(buildPublicHealthJson());
});

apiRouter.get('/ping', (_req: Request, res: Response) => {
  res.json(buildPublicHealthJson());
});

apiRouter.get('/maintenance/status', async (_req: Request, res: Response) => {
  await whatsappService.waitForFastStateBootstrap(2500);
  await whatsappService.ensureSupabaseStateHydrated({
    includeServers: false,
    includeSettings: true,
    timeoutMs: 2500,
  });
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  res.json({
    success: true,
    data: buildPublicMaintenancePayload(getCurrentMaintenanceState()),
  });
});

apiRouter.get('/status', (_req: Request, res: Response) => {
  const status = whatsappService.getStatus();
  // Privacy-safe public operational status: NEVER expose user phone numbers, JIDs, or pairing codes publicly
  res.json({
    success: true,
    data: {
      connected: status.connected,
      connectionState: status.connectionState,
      workerStatus: status.workerStatus,
      connectedAt: status.connectedAt,
      lastActivityAt: status.lastActivityAt,
      uptime: Math.floor(process.uptime()),
      processUptimeSeconds: status.processUptimeSeconds,
      activeSessions: whatsappService.getActiveSessionCount(),
      maxSessions: whatsappService.getMaxLocalSessionCapacity(),
      hasSession: status.hasSession,
      maintenance: buildPublicMaintenancePayload(getCurrentMaintenanceState()),
    },
  });
});

// Public official owner contact profile for the pairing website's Floating Contact Ball
apiRouter.get('/public/contact', (_req: Request, res: Response) => {
  const settings = botDb.getSettings();
  const rawOwnerName = String(settings.owner_name || '').trim();
  const isGenericDefaultName =
    !rawOwnerName ||
    rawOwnerName.toLowerCase() === 'ali-md owner' ||
    rawOwnerName.toLowerCase() === 'ali-md bot';
  const rawOwnerNum = String(
    (settings as unknown as Record<string, string>).owner_number ||
      process.env.OWNER_NUMBER ||
      '923402748529'
  )
    .split(',')[0]
    .replace(/\D/g, '');
  const rawChannel = String(settings.menu_forward_channel_link || '').trim();
  const validChannel =
    rawChannel.startsWith('https://whatsapp.com/channel/') ||
    rawChannel.startsWith('https://chat.whatsapp.com/')
      ? rawChannel
      : 'https://whatsapp.com/channel/0029Vb78kB48kyyJDcRGII1m';

  res.json({
    success: true,
    data: {
      name: isGenericDefaultName ? 'Ali Gillani' : rawOwnerName,
      role: `Creator · ${settings.bot_name && settings.bot_name !== 'ALI-MD BOT' ? settings.bot_name : 'AliXBot (MR ALI MD)'}`,
      phone: rawOwnerNum.length >= 8 ? rawOwnerNum : '923402748529',
      channelUrl: validChannel,
      websiteUrl: 'https://aligillani.dev',
    },
  });
});

// Privacy-safe scoped pairing status check (NEVER exposes other users' phone numbers, JIDs, or codes)
apiRouter.get('/pairing/status', async (req: Request, res: Response) => {
  const reqPhone = String(req.query.phone || '').replace(/\D/g, '');
  const reqMethod = String(req.query.method || '').toLowerCase();
  const sinceRaw = Number(req.query.since || 0);
  const reqNodeId = String(req.query.nodeId || '').replace(/[^0-9]/g, '');
  const isForwarded = req.headers['x-cluster-forwarded'] === '1';

  // If pairing was routed to a specific remote Heroku worker (Server 2+), proxy status check there
  if (!isForwarded && reqNodeId) {
    const idxNum = parseInt(reqNodeId, 10);
    if (Number.isFinite(idxNum) && idxNum >= 2) {
      try {
        const settings = botDb.getSettings();
        const rawWorkers = resolveEffectiveClusterWorkerUrls(settings.cluster_worker_urls);
        const workers = await clusterBalancer.getOrProbeWorkers(rawWorkers, resolvePrimaryPublicUrl(), false);
        const targetWorker = workers[idxNum - 2];
        if (targetWorker && targetWorker.online && targetWorker.url) {
          const remoteData = await clusterBalancer.checkRemotePairingStatus({
            workerUrl: targetWorker.url,
            phone: reqPhone || undefined,
            method: reqMethod || undefined,
            since: Number.isFinite(sinceRaw) && sinceRaw > 0 ? sinceRaw : undefined,
          });
          if (remoteData) {
            return res.json({ success: true, data: remoteData });
          }
        }
      } catch {
        // Fall through to local status on transient probe error
      }
    }
  }

  const status = whatsappService.getStatus();
  const threshold = Number.isFinite(sinceRaw) && sinceRaw > 0 ? sinceRaw - 5000 : 0;

  let matched = false;
  let matchedMethod: 'code' | 'qr' = reqMethod === 'qr' ? 'qr' : 'code';
  let matchedAt: number | null = null;

  const evt = status.lastPairedEvent;
  if (reqPhone) {
    const evtPhone = String(evt?.phoneNumber || '').replace(/\D/g, '');
    if (evt && evtPhone && evtPhone === reqPhone && typeof evt.pairedAt === 'number' && evt.pairedAt >= threshold) {
      matched = true;
      matchedMethod = evt.method === 'qr' ? 'qr' : 'code';
      matchedAt = evt.pairedAt;
    } else if (status.connected) {
      const primaryPhone = String(status.phoneNumber || (status.userJid ? status.userJid.split('@')[0] : '')).replace(/\D/g, '');
      const connAt = typeof status.connectedAt === 'number' ? status.connectedAt : 0;
      if (primaryPhone && primaryPhone === reqPhone && connAt >= threshold) {
        matched = true;
        matchedMethod = 'code';
        matchedAt = connAt;
      } else {
        try {
          const accounts = botDb.getConnectedAccounts();
          const hit = accounts.find(
            (a: any) =>
              String(a.phone_number || '').replace(/\D/g, '') === reqPhone &&
              a.status === 'active'
          );
          if (hit) {
            const linkedAtMs = typeof hit.last_connected_at === 'number' ? hit.last_connected_at : 0;
            if (!threshold || linkedAtMs >= threshold - 15000) {
              matched = true;
              matchedMethod = 'code';
              matchedAt = linkedAtMs > 0 ? linkedAtMs : Date.now();
            }
          }
        } catch {
          // ignore DB lookup error
        }
      }
    }
  } else if (reqMethod === 'qr' && threshold > 0) {
    if (evt && evt.method === 'qr' && typeof evt.pairedAt === 'number' && evt.pairedAt >= threshold) {
      matched = true;
      matchedMethod = 'qr';
      matchedAt = evt.pairedAt;
    } else if (status.connected && typeof status.connectedAt === 'number' && status.connectedAt >= threshold) {
      matched = true;
      matchedMethod = 'qr';
      matchedAt = status.connectedAt;
    }
  }

  const rawDiag = reqPhone ? whatsappService.getPairingDiagnostic(reqPhone) : null;
  const pairingDiagnostic =
    rawDiag && (!threshold || rawDiag.updatedAt >= threshold) ? rawDiag : null;

  res.json({
    success: true,
    data: {
      connected: status.connected,
      connectionState: status.connectionState,
      workerStatus: status.workerStatus,
      lastActivityAt: status.lastActivityAt,
      matched,
      matchedMethod: matched ? matchedMethod : null,
      matchedAt,
      pairingDiagnostic,
    },
  });
});

// Request real Baileys pairing code (supports both /pair and /pairing/request + Multi-Server Cluster Load Balancing)
const handlePairingRequest = async (req: Request, res: Response) => {
  const {
    phone,
    phoneNumber,
    customCode,
    forwardedByCluster,
    mode: requestedMode,
    tenantBrand,
    mainSiteUnbind,
    deferBindingUntilConnect,
  } = req.body || {};
  const companionMode = resolvePairingCompanionMode(requestedMode);
  const targetPhone = phone || phoneNumber;

  const validation = validatePhoneNumber(targetPhone);
  if (!validation.valid || !validation.normalized) {
    return res.status(400).json({
      success: false,
      error: validation.error || 'Invalid phone number format. Please provide country code + number.',
    });
  }

  try {
    const settings = botDb.getSettings();
    const isForwarded = Boolean(forwardedByCluster || req.headers['x-cluster-forwarded'] === '1');
    const explicitTenantBrand =
      tenantBrand && typeof tenantBrand === 'object' && (tenantBrand as any).botName
        ? tenantBrand
        : null;
    const isLiveLocally = whatsappService.hasLiveSelfSession(validation.normalized);
    const currentLiveBrand = isLiveLocally
      ? tenantPlatform.resolveTenantBrandByPhone(validation.normalized)
      : null;

    let pairingBinding: {
      tenantUserId?: string;
      tenantBrand?: any;
      mainSiteOnly?: boolean;
      updatedAt?: number;
    } | null = null;
    let shouldDeferForwardBinding = Boolean(deferBindingUntilConnect);

    if (explicitTenantBrand) {
      const targetUid = String((explicitTenantBrand as any).userId || '');
      const liveOnDifferentBrand =
        isLiveLocally && (!currentLiveBrand || (targetUid && currentLiveBrand.userId !== targetUid));
      if (!shouldDeferForwardBinding && !liveOnDifferentBrand) {
        tenantPlatform.registerExternalPhoneBrand(validation.normalized, explicitTenantBrand);
      } else {
        shouldDeferForwardBinding = true;
      }
      pairingBinding = {
        tenantUserId: targetUid || undefined,
        tenantBrand: explicitTenantBrand,
        updatedAt: Date.now(),
      };
    } else {
      // Main portal pairing (NOT a /pair/:slug creator portal or Tenant Dashboard):
      // Detach any stale/hijacked creator binding so another creator's custom pairing code
      // (e.g. WAQA-R5AL) or branding can NEVER leak onto main-site pairings.
      // If this phone is ALREADY live under a Creator, defer the unbind until WhatsApp pairing
      // actually completes so a stranger typing a live Creator user's phone on the main site
      // cannot flip their live bot to the Main Bot!
      const liveOnCreator = isLiveLocally && Boolean(currentLiveBrand);
      if (!liveOnCreator) {
        tenantPlatform.unbindPhoneFromTenants(validation.normalized);
        whatsappService.clearTenantBindingFilesForPhone(validation.normalized);
        if (!isForwarded || mainSiteUnbind) {
          flushTenantSnapshotToDbNow();
          if (!isForwarded) {
            scheduleClusterPushSync();
            whatsappService.scheduleSettingsVaultSync(1200);
          }
        }
      }
      pairingBinding = {
        mainSiteOnly: true,
        updatedAt: Date.now(),
      };
    }
    const resolvedBrand = explicitTenantBrand;
    const adminCustomCandidate =
      settings.custom_pairing_code_enabled === 'true' && settings.custom_pairing_code
        ? sanitizePairingCode(settings.custom_pairing_code)
        : '';
    const adminDefaultCode = /^[1-9A-HJ-NP-TV-Z]{8}$/.test(adminCustomCandidate)
      ? adminCustomCandidate
      : undefined;
    const requestedCode =
      customCode && typeof customCode === 'string' && customCode.trim()
        ? sanitizePairingCode(customCode.trim())
        : resolvedBrand?.customPairingCode || adminDefaultCode || undefined;
    const isCustom = Boolean(requestedCode);
    const reqOrigin = resolveRequestOrigin(req);
    if (reqOrigin) {
      keepAliveService.updateAutoDetectedUrl(reqOrigin);
    }
    const primaryPublicUrl = resolvePrimaryPublicUrl();
    if (isForwarded && typeof req.body?.primaryOrigin === 'string' && req.body.primaryOrigin.trim()) {
      const incomingPrimary = normalizeWorkerBaseUrl(req.body.primaryOrigin);
      const effectiveSelf = reqOrigin || clusterBalancer.getDetectedSelfOrigin() || primaryPublicUrl;
      const roleCheck = evaluateClusterRoleFromDiscovery({
        selfUrl: effectiveSelf,
        primaryCandidateUrl: incomingPrimary,
        knownWorkerUrls: [
          ...parseClusterWorkerUrls(settings.cluster_worker_urls),
          ...clusterBalancer.getKnownPeerUrls(),
          ...(reqOrigin ? [reqOrigin] : []),
        ],
        isSelfFallbackDefault: keepAliveService.isUsingFallbackDefaultUrl(),
      });
      if (
        incomingPrimary &&
        (roleCheck.isWorker ||
          !String(settings.cluster_worker_urls || '').trim() ||
          keepAliveService.isUsingFallbackDefaultUrl()) &&
        (!effectiveSelf || incomingPrimary.toLowerCase() !== effectiveSelf.toLowerCase())
      ) {
        await whatsappService.onClusterIdentityHint(effectiveSelf || undefined, incomingPrimary, {
          explicitClusterForwarding: true,
        });
        await Promise.race([
          clusterBalancer
            .ensureSyncedFromPrimary({
              primaryUrl: incomingPrimary,
              knownHash: botDb.getClusterConfigSyncHash(),
              force: false,
              minIntervalMs: 5_000,
              timeoutMs: 2500,
            })
            .catch(() => null),
          new Promise((resolve) => setTimeout(resolve, 2500)),
        ]);
      }
    }
    const rawWorkers = resolveEffectiveClusterWorkerUrls(settings.cluster_worker_urls);
    const requestedNodeId = String(req.body?.nodeId || 'auto').trim().toLowerCase();

    const localActive = whatsappService.getActiveSessionCount();
    const localMax = whatsappService.getMaxLocalSessionCapacity();
    const isAlreadyLocal = whatsappService.isPhonePairedLocally(validation.normalized);

    // 1. Multi-Server Cluster Routing:
    //    - Manual mode (nodeId = "1", "2", ...): routes strictly to that server; returns SERVER_FULL / SERVER_OFFLINE error if unavailable!
    //    - Smart Auto mode (nodeId = "auto"): strictly picks the online server with the FEWEST paired numbers!
    if (!isForwarded) {
      const remoteWorkers = rawWorkers
        ? await clusterBalancer.getOrProbeWorkers(rawWorkers, primaryPublicUrl, false)
        : [];

      if (requestedNodeId && requestedNodeId !== 'auto') {
        const manual = resolveManualServerSelection({
          requestedNodeId,
          localNode: {
            activeSessions: localActive,
            maxSessions: localMax,
            hasPhonePairedLocally: isAlreadyLocal,
          },
          remoteWorkers,
        });

        if (!manual.ok) {
          const statusCode =
            manual.code === 'SERVER_FULL' ? 409 : manual.code === 'SERVER_OFFLINE' ? 503 : 400;
          return res.status(statusCode).json({
            success: false,
            code: manual.code,
            error: manual.error,
            message: manual.error,
          });
        }

        if (manual.target === 'remote' && manual.workerUrl) {
          try {
            await clusterBalancer.ensureWorkerSyncedBestEffort(
              manual.workerUrl,
              Math.max(0, parseInt(manual.nodeId, 10) - 2)
            );
            const forwarded = await clusterBalancer.forwardPairingRequestToWorker({
              workerUrl: manual.workerUrl,
              nodeName: manual.nodeName,
              phone: validation.normalized,
              customCode: requestedCode,
              mode: companionMode,
              primaryOrigin: primaryPublicUrl,
              ...(resolvedBrand
                ? {
                    tenantBrand: resolvedBrand,
                    ...(shouldDeferForwardBinding ? { deferBindingUntilConnect: true } : {}),
                  }
                : { mainSiteUnbind: true }),
            });
            return res.json({
              success: true,
              code: forwarded.code,
              expiresIn: forwarded.expiresIn,
              companionMode,
              node: manual.nodeName,
              routedNodeId: manual.nodeId,
              data: {
                pairingCode: forwarded.code,
                formattedCode: forwarded.formattedCode,
                phone: validation.normalized,
                isCustomCode: isCustom,
                companionMode,
                expiresInSeconds: 60,
                node: manual.nodeName,
                routedNodeId: manual.nodeId,
                instructions:
                  'Open WhatsApp > Settings > Linked Devices > Link a Device > Link with phone number instead, then enter this code.',
              },
            });
          } catch (workerErr: any) {
            const remoteStatus = workerErr?.response?.status;
            const remoteMsg =
              workerErr?.response?.data?.error ||
              workerErr?.response?.data?.message ||
              workerErr?.message ||
              `${manual.nodeName} could not generate a pairing code.`;
            return res.status(remoteStatus === 409 ? 409 : 502).json({
              success: false,
              code: remoteStatus === 409 ? 'SERVER_FULL' : 'WORKER_ERROR',
              error: remoteMsg,
              message: remoteMsg,
            });
          }
        }
      } else {
        // Smart Auto mode: pick the online server with FEWEST paired numbers
        const strategy =
          settings.cluster_load_balancer_strategy === 'fill_local_first' ? 'fill_local_first' : 'least_loaded';
        const decision = selectClusterNodeForPairing({
          phone: validation.normalized,
          strategy,
          localNode: {
            activeSessions: localActive,
            maxSessions: localMax,
            memoryPressure: whatsappService.getMemoryPressureLevel(),
            hasPhonePairedLocally: isAlreadyLocal,
          },
          remoteWorkers,
          stickyPhoneWorkerMap: clusterBalancer.getStickyPhoneMap(),
        });

        if (decision.target === 'full') {
          return res.status(409).json({
            success: false,
            code: 'CLUSTER_FULL',
            error: decision.reason,
            message: decision.reason,
          });
        }

        if (decision.target === 'remote' && decision.workerUrl) {
          try {
            await clusterBalancer.ensureWorkerSyncedBestEffort(
              decision.workerUrl,
              Math.max(0, parseInt(decision.nodeId, 10) - 2)
            );
            const forwarded = await clusterBalancer.forwardPairingRequestToWorker({
              workerUrl: decision.workerUrl,
              nodeName: decision.nodeName,
              phone: validation.normalized,
              customCode: requestedCode,
              mode: companionMode,
              primaryOrigin: primaryPublicUrl,
              ...(resolvedBrand
                ? {
                    tenantBrand: resolvedBrand,
                    ...(shouldDeferForwardBinding ? { deferBindingUntilConnect: true } : {}),
                  }
                : { mainSiteUnbind: true }),
            });
            return res.json({
              success: true,
              code: forwarded.code,
              expiresIn: forwarded.expiresIn,
              companionMode,
              node: decision.nodeName,
              routedNodeId: decision.nodeId,
              data: {
                pairingCode: forwarded.code,
                formattedCode: forwarded.formattedCode,
                phone: validation.normalized,
                isCustomCode: isCustom,
                companionMode,
                expiresInSeconds: 60,
                node: decision.nodeName,
                routedNodeId: decision.nodeId,
                instructions:
                  'Open WhatsApp > Settings > Linked Devices > Link a Device > Link with phone number instead, then enter this code.',
              },
            });
          } catch (clusterErr: any) {
            console.warn(
              `[ClusterLoadBalancer] Auto forward fallback for +${validation.normalized}: ${clusterErr?.message}`
            );
            // Only fall back locally if local server still has free slots (< 50)
            if (!isAlreadyLocal && localActive >= localMax) {
              return res.status(409).json({
                success: false,
                code: 'CLUSTER_FULL',
                error: `Selected auto server failed and Server 1 is full (${localActive}/${localMax}). Please retry in a moment.`,
                message: `Selected auto server failed and Server 1 is full (${localActive}/${localMax}). Please retry in a moment.`,
              });
            }
          }
        }
      }
    }

    // 2. Hard 50-slot capacity guard on THIS server (protects both direct & forwarded requests)
    if (!isAlreadyLocal && localActive >= localMax) {
      const fullMsg = `This server is FULL (${localActive}/${localMax} slots used). Please choose another server with free slots or switch to Smart Auto.`;
      return res.status(409).json({
        success: false,
        code: 'SERVER_FULL',
        error: fullMsg,
        message: fullMsg,
      });
    }

    // 3. Local Node Baileys WhatsApp handshake (up to 35s to accommodate automatic format/version retry)
    const rawCode = await Promise.race([
      whatsappService.requestPairingCode(validation.normalized, requestedCode, companionMode, pairingBinding),
      new Promise<string>((_, reject) =>
        setTimeout(
          () =>
            reject(
              new Error(
                'WhatsApp pairing server took too long to respond. Please retry in a few seconds.'
              )
            ),
          42000
        )
      ),
    ]);

    const cleanCode = (rawCode || '').replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
    const formattedCode = cleanCode.length === 8
      ? `${cleanCode.slice(0, 4)}-${cleanCode.slice(4)}`
      : cleanCode;

    const nodeLabel = 'Server 1 (Primary)';

    return res.json({
      success: true,
      code: cleanCode,
      expiresIn: 120,
      companionMode,
      node: nodeLabel,
      routedNodeId: '1',
      data: {
        pairingCode: cleanCode,
        formattedCode,
        phone: validation.normalized,
        isCustomCode: isCustom,
        companionMode,
        expiresInSeconds: 60,
        node: nodeLabel,
        routedNodeId: '1',
        instructions: 'Open WhatsApp > Settings > Linked Devices > Link a Device > Link with phone number instead, then enter this code.',
      },
    });
  } catch (err: any) {
    return res.status(502).json({
      success: false,
      error: err.message || 'Failed to request pairing code from WhatsApp servers',
      message: err.message || 'Failed to request pairing code from WhatsApp servers',
    });
  }
};

apiRouter.post('/pair', handlePairingRequest);
apiRouter.post('/pair/code', handlePairingRequest);
apiRouter.post('/pairing/request', handlePairingRequest);

// Request live QR session payload for QR tab (supports manual server selection + Smart Auto least-paired + 50-slot cap)
apiRouter.post('/pair/qr', async (req: Request, res: Response) => {
  try {
    const mode = resolveQrCompanionMode(req.body?.mode);
    const isForwarded = Boolean(req.body?.forwardedByCluster || req.headers['x-cluster-forwarded'] === '1');
    const reqOrigin = resolveRequestOrigin(req);
    if (reqOrigin) {
      keepAliveService.updateAutoDetectedUrl(reqOrigin);
    }
    const primaryPublicUrl = resolvePrimaryPublicUrl();
    if (isForwarded && typeof req.body?.primaryOrigin === 'string' && req.body.primaryOrigin.trim()) {
      const incomingPrimary = normalizeWorkerBaseUrl(req.body.primaryOrigin);
      const curPairSettings = botDb.getSettings();
      const effectiveSelf = reqOrigin || clusterBalancer.getDetectedSelfOrigin() || primaryPublicUrl;
      const roleCheck = evaluateClusterRoleFromDiscovery({
        selfUrl: effectiveSelf,
        primaryCandidateUrl: incomingPrimary,
        knownWorkerUrls: [
          ...parseClusterWorkerUrls(curPairSettings.cluster_worker_urls),
          ...clusterBalancer.getKnownPeerUrls(),
          ...(reqOrigin ? [reqOrigin] : []),
        ],
        isSelfFallbackDefault: keepAliveService.isUsingFallbackDefaultUrl(),
      });
      if (
        incomingPrimary &&
        (roleCheck.isWorker ||
          !String(curPairSettings.cluster_worker_urls || '').trim() ||
          keepAliveService.isUsingFallbackDefaultUrl()) &&
        (!effectiveSelf || incomingPrimary.toLowerCase() !== effectiveSelf.toLowerCase())
      ) {
        await whatsappService.onClusterIdentityHint(effectiveSelf || undefined, incomingPrimary, {
          explicitClusterForwarding: true,
        });
        await Promise.race([
          clusterBalancer
            .ensureSyncedFromPrimary({
              primaryUrl: incomingPrimary,
              knownHash: botDb.getClusterConfigSyncHash(),
              force: false,
              minIntervalMs: 5_000,
              timeoutMs: 2500,
            })
            .catch(() => null),
          new Promise((resolve) => setTimeout(resolve, 2500)),
        ]);
      }
    }
    const requestedNodeId = String(req.body?.nodeId || 'auto').trim().toLowerCase();
    const settings = botDb.getSettings();
    const rawWorkers = resolveEffectiveClusterWorkerUrls(settings.cluster_worker_urls);
    const localActive = whatsappService.getActiveSessionCount();
    const localMax = whatsappService.getMaxLocalSessionCapacity();

    if (!isForwarded) {
      const remoteWorkers = rawWorkers
        ? await clusterBalancer.getOrProbeWorkers(rawWorkers, primaryPublicUrl, false)
        : [];

      if (requestedNodeId && requestedNodeId !== 'auto') {
        const manual = resolveManualServerSelection({
          requestedNodeId,
          localNode: {
            activeSessions: localActive,
            maxSessions: localMax,
            hasPhonePairedLocally: false,
          },
          remoteWorkers,
        });

        if (!manual.ok) {
          const statusCode =
            manual.code === 'SERVER_FULL' ? 409 : manual.code === 'SERVER_OFFLINE' ? 503 : 400;
          return res.status(statusCode).json({
            success: false,
            code: manual.code,
            error: manual.error,
            message: manual.error,
          });
        }

        if (manual.target === 'remote' && manual.workerUrl) {
          try {
            await clusterBalancer.ensureWorkerSyncedBestEffort(
              manual.workerUrl,
              Math.max(0, parseInt(manual.nodeId, 10) - 2)
            );
            const forwarded = await clusterBalancer.forwardQrRequestToWorker({
              workerUrl: manual.workerUrl,
              nodeName: manual.nodeName,
              mode,
              primaryOrigin: primaryPublicUrl,
            });
            return res.json({
              success: true,
              qr: forwarded.qr,
              expiresIn: forwarded.expiresIn,
              companionMode: forwarded.companionMode,
              node: manual.nodeName,
              routedNodeId: manual.nodeId,
              data: {
                qr: forwarded.qr,
                expiresIn: forwarded.expiresIn,
                companionMode: forwarded.companionMode,
                node: manual.nodeName,
                routedNodeId: manual.nodeId,
              },
            });
          } catch (workerErr: any) {
            const remoteStatus = workerErr?.response?.status;
            const remoteMsg =
              workerErr?.response?.data?.error ||
              workerErr?.response?.data?.message ||
              workerErr?.message ||
              `${manual.nodeName} could not generate a QR session.`;
            return res.status(remoteStatus === 409 ? 409 : 502).json({
              success: false,
              code: remoteStatus === 409 ? 'SERVER_FULL' : 'WORKER_ERROR',
              error: remoteMsg,
              message: remoteMsg,
            });
          }
        }
      } else {
        const strategy =
          settings.cluster_load_balancer_strategy === 'fill_local_first' ? 'fill_local_first' : 'least_loaded';
        const decision = selectClusterNodeForPairing({
          phone: '',
          strategy,
          localNode: {
            activeSessions: localActive,
            maxSessions: localMax,
            memoryPressure: whatsappService.getMemoryPressureLevel(),
            hasPhonePairedLocally: false,
          },
          remoteWorkers,
        });

        if (decision.target === 'full') {
          return res.status(409).json({
            success: false,
            code: 'CLUSTER_FULL',
            error: decision.reason,
            message: decision.reason,
          });
        }

        if (decision.target === 'remote' && decision.workerUrl) {
          try {
            await clusterBalancer.ensureWorkerSyncedBestEffort(
              decision.workerUrl,
              Math.max(0, parseInt(decision.nodeId, 10) - 2)
            );
            const forwarded = await clusterBalancer.forwardQrRequestToWorker({
              workerUrl: decision.workerUrl,
              nodeName: decision.nodeName,
              mode,
              primaryOrigin: primaryPublicUrl,
            });
            return res.json({
              success: true,
              qr: forwarded.qr,
              expiresIn: forwarded.expiresIn,
              companionMode: forwarded.companionMode,
              node: decision.nodeName,
              routedNodeId: decision.nodeId,
              data: {
                qr: forwarded.qr,
                expiresIn: forwarded.expiresIn,
                companionMode: forwarded.companionMode,
                node: decision.nodeName,
                routedNodeId: decision.nodeId,
              },
            });
          } catch (qrErr: any) {
            console.warn(`[ClusterLoadBalancer] QR auto forward fallback: ${qrErr?.message}`);
            if (localActive >= localMax) {
              return res.status(409).json({
                success: false,
                code: 'CLUSTER_FULL',
                error: `Auto server failed and Server 1 is full (${localActive}/${localMax}). Please retry.`,
                message: `Auto server failed and Server 1 is full (${localActive}/${localMax}). Please retry.`,
              });
            }
          }
        }
      }
    }

    // Hard 50-slot cap on local QR generation
    if (localActive >= localMax) {
      const fullMsg = `This server is FULL (${localActive}/${localMax} slots used). Please choose another server with free slots or switch to Smart Auto.`;
      return res.status(409).json({
        success: false,
        code: 'SERVER_FULL',
        error: fullMsg,
        message: fullMsg,
      });
    }

    const result = await whatsappService.requestQrSession(mode);
    return res.json({
      success: true,
      qr: result.qr,
      expiresIn: result.expiresIn,
      companionMode: result.companionMode || mode,
      node: 'Server 1 (Primary)',
      routedNodeId: '1',
      data: {
        ...result,
        node: 'Server 1 (Primary)',
        routedNodeId: '1',
      },
    });
  } catch (err: any) {
    return res.status(500).json({
      success: false,
      error: err.message || 'Unable to create a QR session.',
      message: err.message || 'Unable to create a QR session.',
    });
  }
});

// 49-Node Cluster Telemetry & Routing Endpoints
const buildClusterTelemetryPayload = async (forceProbe = false) => {
  const botStatus = whatsappService.getStatus();
  const keepAlive = keepAliveService.getStatus();
  const settings = botDb.getSettings();
  const hw = clusterBalancer.getHardwareProfile();

  const baseLatencyMs = keepAlive.lastPingLatencyMs > 0 ? keepAlive.lastPingLatencyMs : 22;
  const localActive = whatsappService.getActiveSessionCount();
  const localMax = whatsappService.getMaxLocalSessionCapacity();

  const rawWorkers = resolveEffectiveClusterWorkerUrls(settings.cluster_worker_urls);
  const remoteWorkers = rawWorkers
    ? await clusterBalancer.getOrProbeWorkers(rawWorkers, settings.render_url, forceProbe)
    : [];

  const nodes = buildClusterNodes({
    baseLatencyMs,
    activePairedCount: localActive,
    maxLocalCapacity: localMax,
    primaryProvider: hw.provider,
    primaryRamLabel: formatRamLabel(hw.detectedRamMb),
    botConnected: botStatus.connected,
    workers: remoteWorkers.map((w) => ({
      online: w.online,
      latencyMs: w.latencyMs,
      activeSessions: w.activeSessions,
      maxSessions: w.maxSessions,
      provider: w.provider,
      ramLabel: w.detectedRamMb ? formatRamLabel(w.detectedRamMb) : null,
    })),
  });

  const metrics = computeClusterMetrics(nodes);

  return {
    success: true,
    nodes,
    totalNodes: metrics.totalNodes,
    totalPaired: metrics.totalPaired,
    totalCapacity: metrics.totalCapacity,
    availableSlots: metrics.availableSlots,
    onlineNodes: metrics.onlineCount,
    averageLatencyMs: metrics.averageLatencyMs,
    selectedNodeId: 'auto',
    botConnected: botStatus.connected,
  };
};

apiRouter.get('/cluster/status', async (_req: Request, res: Response) => {
  try {
    res.json(await buildClusterTelemetryPayload(false));
  } catch (err: any) {
    res.status(500).json({ success: false, message: err?.message || 'Failed to load server cluster status' });
  }
});

apiRouter.post('/cluster/ping', async (_req: Request, res: Response) => {
  try {
    res.json(await buildClusterTelemetryPayload(true));
  } catch (err: any) {
    res.status(500).json({ success: false, message: err?.message || 'Failed to ping cluster servers' });
  }
});

apiRouter.post('/cluster/route', async (req: Request, res: Response) => {
  const { mode, nodeId } = req.body || {};

  if (mode === 'manual' && nodeId) {
    try {
      const settings = botDb.getSettings();
      const rawWorkers = resolveEffectiveClusterWorkerUrls(settings.cluster_worker_urls);
      const remoteWorkers = rawWorkers
        ? await clusterBalancer.getOrProbeWorkers(rawWorkers, settings.render_url, false)
        : [];
      const manual = resolveManualServerSelection({
        requestedNodeId: String(nodeId),
        localNode: {
          activeSessions: whatsappService.getActiveSessionCount(),
          maxSessions: whatsappService.getMaxLocalSessionCapacity(),
          hasPhonePairedLocally: false,
        },
        remoteWorkers,
      });

      if (!manual.ok) {
        const statusCode =
          manual.code === 'SERVER_FULL' ? 409 : manual.code === 'SERVER_OFFLINE' ? 503 : 400;
        return res.status(statusCode).json({
          success: false,
          code: manual.code,
          message: manual.error,
          error: manual.error,
        });
      }

      return res.json({
        success: true,
        mode: 'manual',
        nodeId: manual.nodeId,
        nodeName: manual.nodeName,
        message: `Selected ${manual.nodeName}`,
      });
    } catch (err: any) {
      return res.status(500).json({
        success: false,
        message: err?.message || 'Failed to validate selected server',
      });
    }
  }

  return res.json({
    success: true,
    mode: 'auto',
    nodeId: 'auto',
    message: 'Smart Auto enabled — automatically picks the server with fewest paired numbers.',
  });
});

// Admin Multi-Server Cluster Load Balancer & Hardware Auto-Detection status
const buildAdminClusterSnapshot = async (forceProbe = false, overrideWorkerUrls?: string) => {
  const settings = botDb.getSettings();
  const hw = clusterBalancer.getHardwareProfile();
  const mem = process.memoryUsage();
  const localActive = whatsappService.getActiveSessionCount();
  const localMax = whatsappService.getMaxLocalSessionCapacity();
  const selfOrigin = resolvePrimaryPublicUrl();
  const defaultWorkersRaw = !sessionCloudSync.isWorkerNode()
    ? getDefaultHerokuWorkerUrls(selfOrigin || settings.render_url).join('\n')
    : '';
  const rawWorkers =
    overrideWorkerUrls !== undefined
      ? overrideWorkerUrls
      : resolveEffectiveClusterWorkerUrls(
          settings.cluster_worker_urls,
          process.env.CLUSTER_WORKER_URLS,
          defaultWorkersRaw
        );
  const workers = await clusterBalancer.getOrProbeWorkers(rawWorkers, selfOrigin, forceProbe);
  const primarySyncHash = botDb.getClusterConfigSyncHash();

  // Auto-sync out-of-sync online workers in background when probing
  const outOfSyncWorkers = workers.filter(
    (w) => w.online && w.syncHash && w.syncHash !== primarySyncHash
  );
  if (outOfSyncWorkers.length > 0 && rawWorkers) {
    void clusterBalancer.syncStateToAllWorkers({
      rawWorkerUrls: rawWorkers,
      selfOrigin,
      onlyOutOfSync: true,
    });
  }

  const onlineWorkers = workers.filter((w) => w.online);
  const totalClusterCapacity =
    localMax + onlineWorkers.reduce((sum, w) => sum + (w.maxSessions || 0), 0);
  const totalClusterActiveSessions =
    localActive + onlineWorkers.reduce((sum, w) => sum + (w.activeSessions || 0), 0);

  const workerBackups = botDb.getAllWorkerVaultBackups();
  const backedUpWorkerSessions = Object.values(workerBackups).reduce(
    (sum, entry) => sum + Object.keys(entry?.sessions || {}).length,
    0
  );

  return {
    hardware: hw,
    primarySyncHash,
    outOfSyncCount: outOfSyncWorkers.length,
    cloudVault: whatsappService.getCloudVaultStatus(),
    backedUpWorkerCount: Object.keys(workerBackups).length,
    backedUpWorkerSessions,
    localNode: {
      id: 'local',
      name: `Node 1 (Primary ${hw.provider})`,
      provider: hw.provider,
      detectedRamMb: hw.detectedRamMb,
      detectedRamLabel: formatRamLabel(hw.detectedRamMb),
      dynoName: hw.dynoName,
      is16GbTier: hw.is16GbTier,
      ramShieldTargetCeilingMb: hw.ramShieldTargetCeilingMb,
      memoryUsageMb: Math.round((mem.rss / (1024 * 1024)) * 10) / 10,
      heapUsedMb: Math.round((mem.heapUsed / (1024 * 1024)) * 10) / 10,
      memoryPressure: whatsappService.getMemoryPressureLevel(),
      activeSessions: localActive,
      maxSessions: localMax,
      registeredSessions: Math.max(localActive, whatsappService.getAllLocalSessionDetails().length),
      syncHash: primarySyncHash,
    },
    workers,
    onlineWorkerCount: onlineWorkers.length,
    totalNodesOnline: 1 + onlineWorkers.length,
    totalClusterCapacity,
    totalClusterActiveSessions,
    strategy: settings.cluster_load_balancer_strategy || 'least_loaded',
    maxLocalSessionsSetting: settings.max_local_sessions || 'auto',
    workerUrlsRaw: rawWorkers,
  };
};

apiRouter.get('/admin/cluster', requireAdminAuth, async (_req: Request, res: Response) => {
  try {
    await whatsappService.waitForFastStateBootstrap(4000);
    await whatsappService.ensureSupabaseStateHydrated({
      includeServers: true,
      includeSettings: false,
      timeoutMs: 3500,
    });
    const data = await buildAdminClusterSnapshot(false);
    res.json({ success: true, data });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err?.message || 'Failed to inspect cluster' });
  }
});

apiRouter.post('/admin/cluster/probe', requireAdminAuth, async (req: Request, res: Response) => {
  try {
    await whatsappService.waitForFastStateBootstrap(3500);
    const settings = botDb.getSettings();
    const workerUrls = typeof req.body?.workerUrls === 'string' ? req.body.workerUrls : undefined;
    const strategy = typeof req.body?.strategy === 'string' ? req.body.strategy : undefined;

    let normalizedRaw = workerUrls;
    let removedWorkerUrls: string[] = [];
    let cleanedWorkerList: string[] = [];
    if (workerUrls !== undefined) {
      const trimmedInput = workerUrls.trim();
      const previousWorkers = parseClusterWorkerUrls(settings.cluster_worker_urls, settings.render_url);
      const parsedWithoutSelfFilter = parseClusterWorkerUrls(trimmedInput);
      const cleanedList = parseClusterWorkerUrls(trimmedInput, settings.render_url);
      if (trimmedInput.length > 0 && parsedWithoutSelfFilter.length === 0) {
        return res.status(400).json({
          success: false,
          error: 'Please enter a valid Heroku App URL (e.g. https://your-worker-app.herokuapp.com).',
        });
      }
      if (trimmedInput.length > 0 && parsedWithoutSelfFilter.length > 0 && cleanedList.length === 0) {
        return res.status(400).json({
          success: false,
          error: 'That URL is already your Primary Server (Server 1). Enter a separate Heroku worker app URL.',
        });
      }
      cleanedWorkerList = cleanedList;
      removedWorkerUrls = previousWorkers.filter(
        (prev) => !cleanedList.some((cur) => cur.toLowerCase() === prev.toLowerCase())
      );
      normalizedRaw = cleanedList.join('\n');
      sessionCloudSync.recordClusterWorkerListChange(previousWorkers, cleanedList);
      botDb.updateSetting('cluster_worker_urls', normalizedRaw);
    }

    if (strategy === 'least_loaded' || strategy === 'fill_local_first') {
      botDb.updateSetting('cluster_load_balancer_strategy', strategy);
    }

    let serversCloudSynced = false;
    if (workerUrls !== undefined || strategy !== undefined) {
      const ip = (req.headers['x-forwarded-for'] as string)?.split(',')[0].trim() || req.ip || '127.0.0.1';
      botDb.updateSetting('heroku_defaults_seeded_v1', 'true');
      botDb.logAudit(
        'UPDATE_HEROKU_WORKERS',
        `Updated Heroku worker pool (${parseClusterWorkerUrls(normalizedRaw || '', settings.render_url).length} worker URLs)`,
        ip
      );
      const nextSettings = botDb.getSettings();
      const targetWorkers =
        workerUrls !== undefined
          ? cleanedWorkerList
          : parseClusterWorkerUrls(nextSettings.cluster_worker_urls, nextSettings.render_url);
      const targetStrategy: 'least_loaded' | 'fill_local_first' =
        strategy === 'least_loaded' || strategy === 'fill_local_first'
          ? strategy
          : nextSettings.cluster_load_balancer_strategy === 'fill_local_first'
            ? 'fill_local_first'
            : 'least_loaded';

      // Save directly to GitHub config/heroku-servers.json first (fast, zero Supabase load!)
      let ghSynced = false;
      if (isGitHubConfigSyncActive(nextSettings, process.env)) {
        const ghRes = await pushHerokuServersToGitHub(
          {
            workers: targetWorkers,
            strategy: targetStrategy,
            explicitEmpty: workerUrls !== undefined && cleanedWorkerList.length === 0,
            updatedAt: Date.now(),
          },
          nextSettings,
          { env: process.env, timeoutMs: 8000 }
        ).catch(() => null);
        ghSynced = Boolean(ghRes?.synced);
      }

      if (ghSynced) {
        serversCloudSynced = true;
      } else {
        serversCloudSynced = await whatsappService.syncClusterServersToSupabaseNow({
          workerUrls: workerUrls !== undefined ? cleanedWorkerList : undefined,
          strategy:
            strategy === 'least_loaded' || strategy === 'fill_local_first' ? strategy : undefined,
          allowEmptyOverwrite: workerUrls !== undefined && cleanedWorkerList.length === 0,
          removedUrls: workerUrls !== undefined ? removedWorkerUrls : undefined,
          timeoutMs: 8000,
        });
      }
    }

    // Push commands, categories & settings to any newly connected or out-of-sync workers immediately
    const effectiveRaw = serversCloudSynced
      ? resolveEffectiveClusterWorkerUrls(botDb.getSettings().cluster_worker_urls)
      : normalizedRaw !== undefined
        ? normalizedRaw
        : resolveEffectiveClusterWorkerUrls(botDb.getSettings().cluster_worker_urls);
    if (effectiveRaw) {
      await clusterBalancer.syncStateToAllWorkers({
        rawWorkerUrls: effectiveRaw,
        selfOrigin: resolvePrimaryPublicUrl(),
        onlyOutOfSync: workerUrls === undefined,
      }).catch(() => {});
    }

    const data = await buildAdminClusterSnapshot(true, serversCloudSynced ? undefined : normalizedRaw);
    res.json({ success: true, cloudSynced: serversCloudSynced, data });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err?.message || 'Failed to probe cluster workers' });
  }
});

// Force push Primary commands, categories, settings & auto-joins live to all configured workers
apiRouter.post('/admin/cluster/sync', requireAdminAuth, async (req: Request, res: Response) => {
  try {
    await whatsappService.waitForCloudVaultBootstrap(3000);
    const settings = botDb.getSettings();
    const rawWorkers = resolveEffectiveClusterWorkerUrls(settings.cluster_worker_urls);
    if (!rawWorkers) {
      return res.json({
        success: true,
        message: 'No remote worker servers configured.',
        data: {
          syncedCount: 0,
          failedCount: 0,
          totalWorkers: 0,
          results: [],
          cluster: await buildAdminClusterSnapshot(false),
        },
      });
    }

    const syncResult = await clusterBalancer.syncStateToAllWorkers({
      rawWorkerUrls: rawWorkers,
      selfOrigin: resolvePrimaryPublicUrl(),
      onlyOutOfSync: false,
    });

    const cluster = await buildAdminClusterSnapshot(true);
    const ip = (req.headers['x-forwarded-for'] as string)?.split(',')[0].trim() || req.ip || '127.0.0.1';
    botDb.logAudit(
      'CLUSTER_CONFIG_SYNC',
      `Synced commands & settings to ${syncResult.syncedCount}/${syncResult.totalWorkers} worker servers (${syncResult.failedCount} failed)`,
      ip
    );

    res.json({
      success: true,
      message:
        syncResult.failedCount === 0
          ? `Commands & settings synced live to all ${syncResult.syncedCount} worker server(s)!`
          : `Synced ${syncResult.syncedCount}/${syncResult.totalWorkers} workers (${syncResult.failedCount} failed). Check worker errors below.`,
      data: {
        ...syncResult,
        cluster,
      },
    });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err?.message || 'Failed to sync cluster workers' });
  }
});

// Force snapshot & encrypted GitHub Private Repo Vault backup of Server 1 + all configured Worker Servers
apiRouter.post('/admin/cluster/backup', requireAdminAuth, async (req: Request, res: Response) => {
  try {
    await whatsappService.waitForCloudVaultBootstrap(3000);
    const settings = botDb.getSettings();
    const rawWorkers = resolveEffectiveClusterWorkerUrls(settings.cluster_worker_urls);
    const workers = rawWorkers
      ? await clusterBalancer.getOrProbeWorkers(rawWorkers, settings.render_url, true)
      : [];

    let backedUpWorkers = 0;
    let totalSessionsBackedUp = Object.keys(whatsappService.exportLocalVaultSessions()).length;

    const onlineWorkers = workers.filter((w) => w.online && w.url);
    // Fetch worker vaults strictly SEQUENTIALLY so 9+ worker exports never spike V8 heap simultaneously!
    for (const w of onlineWorkers) {
      const exported = await clusterBalancer.fetchWorkerVaultExport(w.url);
      if (exported.ok) {
        const count = Object.keys(exported.sessions).length;
        if (count > 0) {
          botDb.upsertWorkerVaultBackup(w.url, exported.sessions, Date.now(), exported.userSettings);
          if (isSupabaseVaultConfigured()) {
            await whatsappService.syncWorkerSessionsToSupabase(w.url, exported.sessions).catch(() => 0);
          }
          const mergedBackup = botDb.getWorkerVaultBackup(w.url);
          totalSessionsBackedUp += mergedBackup ? mergedBackup.sessionCount : count;
        }
        backedUpWorkers++;
      }
      await new Promise<void>((resolve) => setImmediate(resolve));
    }

    const vaultSaved = await whatsappService.syncAdminStateToCloudVault(15000);
    const cloudVault = whatsappService.getCloudVaultStatus();
    const cluster = await buildAdminClusterSnapshot(false);
    const sbStatus = cloudVault.supabase;
    const sbConfigured = Boolean(sbStatus?.configured);

    const ip = (req.headers['x-forwarded-for'] as string)?.split(',')[0].trim() || req.ip || '127.0.0.1';
    botDb.logAudit(
      'SUPABASE_VAULT_BACKUP',
      `Backed up ${totalSessionsBackedUp} session(s) across Server 1 & ${backedUpWorkers} worker(s) (Supabase: ${sbConfigured ? (sbStatus?.lastError ? `error: ${sbStatus.lastError}` : 'synced') : 'not configured'})`,
      ip
    );

    const backupMsg = sbConfigured
      ? sbStatus?.connected !== false
        ? `All ${totalSessionsBackedUp} session(s), settings, Bot Creator accounts & servers backed up to Supabase.`
        : `Local SQLite backup saved (${totalSessionsBackedUp} session(s)).`
      : `Saved ${totalSessionsBackedUp} session(s) to local SQLite.`;

    res.json({
      success: true,
      message: backupMsg,
      data: {
        backedUpWorkers,
        totalSessionsBackedUp,
        vaultSaved,
        cloudVault,
        cluster,
      },
    });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err?.message || 'Failed to back up cluster sessions' });
  }
});

// Guard Supabase probe calls so Heroku's 30s router (H12) never drops admin requests with "Failed to fetch"
async function probeSupabaseWithDeadline(deadlineMs = 26_000, options?: { force?: boolean }) {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      supabaseVault.testConnection(process.env, options),
      new Promise<ReturnType<typeof supabaseVault.getStatus> & {
        connected: boolean;
        latencyMs: number;
        accountCount: number;
        serverCount: number;
        tablesReady: boolean;
        setupSql: string;
      }>((resolve) => {
        timer = setTimeout(() => {
          const st = supabaseVault.getStatus(process.env);
          resolve({
            ...st,
            connected: false,
            latencyMs: deadlineMs,
            accountCount: 0,
            serverCount: 0,
            tablesReady: false,
            lastError:
              st.lastError ||
              `Supabase connection check exceeded ${Math.round(deadlineMs / 1000)}s deadline. Check Supabase Dashboard (project may be paused or slow).`,
            setupSql: SUPABASE_SETUP_SQL,
          });
        }, deadlineMs);
        if (timer.unref) timer.unref();
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

// Admin Panel Supabase Permanent Storage configuration & health endpoints
apiRouter.get('/admin/supabase/config', requireAdminAuth, async (req: Request, res: Response) => {
  try {
    const force = req.query.force === '1' || req.query.force === 'true';
    const config = getMaskedRuntimeSupabaseConfig(process.env);
    const health = await probeSupabaseWithDeadline(26_000, { force });
    res.json({
      success: true,
      data: {
        config,
        health,
        setupSql: SUPABASE_SETUP_SQL,
        totalActiveSessions: whatsappService.getActiveSessionCount(),
      },
    });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err?.message || 'Failed to read Supabase configuration' });
  }
});

apiRouter.post('/admin/supabase/config', requireAdminAuth, async (req: Request, res: Response) => {
  try {
    const body = req.body || {};
    const saved = validateAndSaveRuntimeSupabaseConfig({
      supabaseUrl: typeof body.supabaseUrl === 'string' ? body.supabaseUrl : undefined,
      apiKey: typeof body.apiKey === 'string' ? body.apiKey : undefined,
      dbUrl: typeof body.dbUrl === 'string' ? body.dbUrl : undefined,
      scope: typeof body.scope === 'string' ? body.scope : undefined,
    });
    if (!saved.ok) {
      return res.status(400).json({ success: false, error: saved.error || 'Invalid Supabase configuration.' });
    }

    await supabaseVault.resetForReconfiguration();
    const health = await probeSupabaseWithDeadline(26_000, { force: true });
    const config = getMaskedRuntimeSupabaseConfig(process.env);
    const ip = (req.headers['x-forwarded-for'] as string)?.split(',')[0].trim() || req.ip || '127.0.0.1';
    const syncingInBackground = Boolean(health.connected && health.tablesReady);

    if (syncingInBackground) {
      // Run heavy restore + multi-table sync asynchronously so Heroku's 30s router never drops the request (H12 / Failed to fetch).
      setTimeout(() => {
        void (async () => {
          try {
            const restored = await whatsappService.forceRestoreFromCloudVault().catch(() => null);
            await whatsappService.flushSupabaseBotStateNow().catch(() => false);
            await whatsappService
              .flushSupabaseSyncNow({ syncAccounts: true, syncServers: true })
              .catch(() => false);
            let syncedSessions = await whatsappService.flushAllLocalSessionsToSupabaseNow().catch(() => 0);
            const workerBackups = botDb.getAllWorkerVaultBackups();
            for (const [wk, wv] of Object.entries(workerBackups)) {
              const wUrl = wv?.workerUrl || wk;
              if (wUrl && wv?.sessions && Object.keys(wv.sessions).length > 0) {
                syncedSessions += await whatsappService
                  .syncWorkerSessionsToSupabase(wUrl, wv.sessions)
                  .catch(() => 0);
              }
            }
            await supabaseVault.refreshIncrementalSessionCount(process.env).catch(() => {});
            console.log(
              `[Supabase] Background connect sync finished (restoredSettings=${restored?.restoredSettings ?? 0}, restoredServers=${restored?.restoredServers ?? 0}, restoredCommands=${restored?.restoredCommands ?? 0}, syncedSessions=${syncedSessions})`
            );
          } catch (bgErr: any) {
            console.error('[Supabase] Background connect sync notice:', bgErr?.message || bgErr);
          }
        })();
      }, 50).unref?.();
    }

    botDb.logAudit(
      'SUPABASE_CONFIG_SAVED',
      `Updated Admin Supabase config (host=${config.hostLabel || 'custom'}, connected=${health.connected}, tablesReady=${health.tablesReady}, syncingInBackground=${syncingInBackground})`,
      ip
    );

    res.json({
      success: true,
      message: health.tablesReady
        ? 'Connected to Supabase! Restoring and syncing all sessions, settings, commands & servers in background.'
        : health.needsSqlSetup
        ? 'Connected to Supabase! Please run the provided SQL script in Supabase SQL Editor to finish table setup.'
        : health.lastError || 'Saved Supabase credentials, but connection check reported an error.',
      data: {
        config,
        health,
        syncingInBackground,
        syncedSessions: 0,
        syncedState: false,
        syncedCreators: false,
        restoredFromCloud: null,
        cloudVault: whatsappService.getCloudVaultStatus(),
      },
    });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err?.message || 'Failed to save Supabase configuration' });
  }
});

apiRouter.delete('/admin/supabase/config', requireAdminAuth, async (req: Request, res: Response) => {
  try {
    clearRuntimeSupabaseConfig();
    await supabaseVault.resetForReconfiguration();
    const health = await probeSupabaseWithDeadline(26_000, { force: true });
    const config = getMaskedRuntimeSupabaseConfig(process.env);
    const ip = (req.headers['x-forwarded-for'] as string)?.split(',')[0].trim() || req.ip || '127.0.0.1';
    botDb.logAudit('SUPABASE_CONFIG_CLEARED', 'Removed custom Admin Panel Supabase configuration', ip);
    res.json({
      success: true,
      message: config.configured
        ? 'Removed Admin Panel override; reverted to environment variables.'
        : 'Disconnected custom Supabase configuration.',
      data: {
        config,
        health,
        cloudVault: whatsappService.getCloudVaultStatus(),
      },
    });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err?.message || 'Failed to clear Supabase configuration' });
  }
});

apiRouter.get('/admin/supabase/schema.sql', requireAdminAuth, (_req: Request, res: Response) => {
  res.setHeader('Content-Type', 'text/sql; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="supabase_schema.sql"');
  res.send(SUPABASE_SETUP_SQL);
});

// Supabase Permanent Storage live diagnostic probe for Admin Console
apiRouter.get('/admin/cluster/supabase-status', requireAdminAuth, async (req: Request, res: Response) => {
  try {
    const force = req.query.force === '1' || req.query.force === 'true';
    const health = await probeSupabaseWithDeadline(26_000, { force });
    res.json({
      success: true,
      data: {
        health,
        cloudVault: whatsappService.getCloudVaultStatus(),
      },
    });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err?.message || 'Failed to check Supabase status' });
  }
});

// Force immediate push of sessions, Bot Creator accounts, bot state & servers to Supabase
apiRouter.post('/admin/cluster/supabase-sync', requireAdminAuth, async (req: Request, res: Response) => {
  try {
    await whatsappService.waitForCloudVaultBootstrap(3000);
    if (!isSupabaseVaultConfigured()) {
      return res.status(400).json({
        success: false,
        error: 'Supabase is not configured. Save your Supabase URL and API Key in Settings -> Supabase Storage.',
      });
    }
    const syncedSessions = await whatsappService.flushAllLocalSessionsToSupabaseNow().catch(() => 0);
    await whatsappService.flushSupabaseBotStateNow().catch(() => false);
    const synced = await whatsappService.flushSupabaseSyncNow({ syncAccounts: true, syncServers: true });
    await supabaseVault.refreshIncrementalSessionCount(process.env, { force: true }).catch(() => {});
    const health = await supabaseVault.testConnection(process.env, { force: true });
    const cluster = await buildAdminClusterSnapshot(false);
    const ip = (req.headers['x-forwarded-for'] as string)?.split(',')[0].trim() || req.ip || '127.0.0.1';
    botDb.logAudit(
      'SUPABASE_HYBRID_SYNC',
      `Supabase sync (${health.mode}): sessions=${health.incrementalSessionCount}, accounts=${health.accountCount}, servers=${health.serverCount}, ok=${synced}`,
      ip
    );
    res.json({
      success: true,
      message: synced
        ? `Supabase synced (${health.incrementalSessionCount} session(s), ${health.accountCount} Bot Creator account(s), ${health.serverCount} server(s)).`
        : health.lastError || `Synced ${syncedSessions} session(s) with warnings.`,
      data: {
        synced,
        syncedSessions,
        health,
        cloudVault: whatsappService.getCloudVaultStatus(),
        cluster,
      },
    });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err?.message || 'Failed to sync Supabase storage' });
  }
});

// Live on-demand Restore from Supabase Permanent Storage
apiRouter.post('/admin/cluster/restore-vault', requireAdminAuth, async (req: Request, res: Response) => {
  try {
    const result = await whatsappService.forceRestoreFromCloudVault();
    const cluster = await buildAdminClusterSnapshot(false);
    const ip = (req.headers['x-forwarded-for'] as string)?.split(',')[0].trim() || req.ip || '127.0.0.1';
    botDb.logAudit('SUPABASE_VAULT_RESTORE', result.message, ip);
    res.json({
      success: true,
      restored: result.restored,
      message: result.message,
      data: {
        ...result,
        cluster,
      },
    });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err?.message || 'Failed to restore from Supabase' });
  }
});

// Export full Admin Backup JSON (settings, added servers, auto-joins, custom commands, tenants & sessions)
apiRouter.get('/admin/backup/export', requireAdminAuth, async (req: Request, res: Response) => {
  try {
    await whatsappService.waitForCloudVaultBootstrap(3000);
    const backup = await whatsappService.exportFullAdminBackup();
    const ip = (req.headers['x-forwarded-for'] as string)?.split(',')[0].trim() || req.ip || '127.0.0.1';
    botDb.logAudit(
      'ADMIN_BACKUP_EXPORT',
      `Exported full backup (${Object.keys(backup.sessions || {}).length} session(s), ${Object.keys(backup.botSettings || {}).length} setting(s))`,
      ip
    );
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Disposition', `attachment; filename="alixbot-backup-${Date.now()}.json"`);
    res.json({ success: true, data: backup });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err?.message || 'Failed to export backup' });
  }
});

// Import full Admin Backup JSON
apiRouter.post('/admin/backup/import', requireAdminAuth, async (req: Request, res: Response) => {
  try {
    const raw = req.body?.backup && typeof req.body.backup === 'object' ? req.body.backup : req.body;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return res.status(400).json({ success: false, error: 'Invalid backup JSON payload.' });
    }
    const result = await whatsappService.importFullAdminBackup(raw);
    const cluster = await buildAdminClusterSnapshot(false);
    const ip = (req.headers['x-forwarded-for'] as string)?.split(',')[0].trim() || req.ip || '127.0.0.1';
    const msg = `Restored ${result.restoredSettings} setting(s), ${result.restoredSessions} session(s), ${result.restoredAutoJoins} auto-join(s), ${result.restoredCommands} custom command(s), and ${result.restoredWorkerVaults} worker vault(s).`;
    botDb.logAudit('ADMIN_BACKUP_IMPORT', msg, ip);
    res.json({
      success: true,
      message: msg,
      data: {
        ...result,
        cluster,
      },
    });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err?.message || 'Failed to import backup JSON' });
  }
});

// ==========================================
// CLUSTER WORKER INTER-SERVER ENDPOINTS (HMAC-Authenticated)
// ==========================================

apiRouter.get('/cluster/sessions', requireClusterAuth, async (req: Request, res: Response) => {
  try {
    const localSessions = whatsappService.getAllLocalSessionDetails();
    const localActiveCount = whatsappService.getActiveSessionCount();
    const includeCluster = String(req.query.includeCluster || '').trim() === '1';

    if (!includeCluster) {
      return res.json({
        success: true,
        data: {
          sessions: localSessions,
          activeCount: localActiveCount,
          registeredCount: Math.max(localActiveCount, localSessions.length),
          maxSessions: whatsappService.getMaxLocalSessionCapacity(),
          syncHash: botDb.getClusterConfigSyncHash(),
        },
      });
    }

    // Unified cluster session directory (used when a Worker node requests all sessions from Primary)
    const settings = botDb.getSettings();
    const selfOrigin = resolvePrimaryPublicUrl();
    const rawWorkers = resolveEffectiveClusterWorkerUrls(settings.cluster_worker_urls);
    const mergedSessions: Array<Record<string, any>> = localSessions.map((s) => ({
      ...s,
      workerUrl: selfOrigin || undefined,
    }));
    const seenPhones = new Set<string>(
      localSessions.map((s) => cleanSessionPhone(s.phoneNumber)).filter(Boolean)
    );
    let totalActive = localActiveCount;
    let totalMax = whatsappService.getMaxLocalSessionCapacity();

    if (settings.is_cluster_worker !== 'true') {
      try {
        const selfAliasSet = new Set(
          clusterBalancer.getSelfOriginAliases([selfOrigin]).map((u) => u.toLowerCase())
        );
        const peerUrls: string[] = [];
        const seenPeers = new Set<string>();
        const addPeer = (raw?: string | null) => {
          const clean = normalizeWorkerBaseUrl(raw || '');
          if (!clean) return;
          const key = clean.toLowerCase();
          if (selfAliasSet.has(key) || seenPeers.has(key)) return;
          seenPeers.add(key);
          peerUrls.push(clean);
        };
        for (const u of parseClusterWorkerUrls(rawWorkers || '')) addPeer(u);
        for (const [wk, wv] of Object.entries(botDb.getAllWorkerVaultBackups())) {
          addPeer(wk);
          addPeer(wv?.workerUrl);
        }
        for (const u of clusterBalancer.getKnownPeerUrls()) addPeer(u);

        const liveResults =
          peerUrls.length > 0
            ? await clusterBalancer.fetchDirectClusterSessions(peerUrls, {
                perWorkerTimeoutMs: 4500,
              })
            : [];
        const mergedRemoteResults = mergeLiveWithFallbackWorkerSessions({
          peerUrls,
          liveResults,
          cachedRemoteSessions: clusterBalancer.getCachedRemoteSessions(15 * 60_000),
          vaultBackedSessions: extractVaultBackedWorkerSessions(
            botDb.getAllWorkerVaultBackups(),
            selfAliasSet
          ),
          selfAliasSet,
        });

        for (const r of mergedRemoteResults) {
          if (!r.online || !Array.isArray(r.sessions)) continue;
          totalMax += 50;
          for (const s of r.sessions) {
            const st = String((s as any)?.connectionStatus || (s as any)?.status || '').toLowerCase();
            if (st && st !== 'open' && st !== 'connected') continue;
            const phone = cleanSessionPhone((s as any)?.phoneNumber || (s as any)?.phone || (s as any)?.number);
            if (!phone || seenPhones.has(phone)) continue;
            seenPhones.add(phone);
            totalActive += 1;
            mergedSessions.push({
              ...s,
              phoneNumber: phone,
              connectionStatus: 'open',
              workerUrl: (s as any)?.workerUrl || r.workerUrl,
            });
          }
        }
      } catch {}
    }

    res.json({
      success: true,
      data: {
        sessions: mergedSessions,
        activeCount: totalActive,
        registeredCount: Math.max(totalActive, mergedSessions.length),
        maxSessions: totalMax,
        syncHash: botDb.getClusterConfigSyncHash(),
      },
    });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err?.message || 'Failed to list worker sessions' });
  }
});

/**
 * Transparent cross-server Baileys socket RPC endpoint (HMAC-authenticated).
 * Allows any command to invoke whitelisted Baileys socket methods on any paired session
 * across the cluster as if every session were paired directly on the Main Server.
 */
apiRouter.post('/cluster/socket-call', requireClusterAuth, async (req: Request, res: Response) => {
  try {
    const body = req.body || {};
    const phone = cleanSessionPhone(body.phoneNumber);
    const method = String(body.method || '').trim();
    const rawArgs = Array.isArray(body.args) ? body.args : [];
    const relayed = Boolean(body.relayed);

    if (!phone || phone.length < 7 || phone.length > 15) {
      return res.status(400).json({ success: false, error: 'Valid phoneNumber (7-15 digits) is required.' });
    }
    if (!isAllowedRemoteSocketMethod(method)) {
      return res.status(400).json({
        success: false,
        code: 'METHOD_NOT_ALLOWED',
        error: `Socket method "${method}" is not permitted.`,
      });
    }
    if (rawArgs.length > 6) {
      return res.status(400).json({ success: false, error: 'Too many RPC arguments (max 6).' });
    }

    const decodedArgs = rawArgs.map((arg: any) => deserializeSocketRpcValue(arg));

    // 1. Execute locally if this server currently holds the live Baileys socket
    if (whatsappService.getLiveSocketForPhone(phone)) {
      const result = await whatsappService.invokeLocalSocketMethod(phone, method, decodedArgs);
      return res.json({
        success: true,
        data: serializeSocketRpcValue(result),
      });
    }

    // 2. Single-hop relay if this node knows which worker owns the session
    if (!relayed) {
      const targetWorkerUrl = clusterBalancer.findCachedWorkerUrlForPhone(phone);
      const selfOrigin = normalizeWorkerBaseUrl(resolvePrimaryPublicUrl());
      if (
        targetWorkerUrl &&
        (!selfOrigin || normalizeWorkerBaseUrl(targetWorkerUrl).toLowerCase() !== selfOrigin.toLowerCase())
      ) {
        const relayedResult = await clusterBalancer.invokeRemoteSocketMethod({
          workerUrl: targetWorkerUrl,
          phoneNumber: phone,
          method,
          args: decodedArgs,
          relayed: true,
        });
        return res.json({
          success: true,
          data: serializeSocketRpcValue(relayedResult),
        });
      }
    }

    return res.status(404).json({
      success: false,
      code: 'SESSION_NOT_LOCAL',
      error: `Session +${phone} is not currently connected on this server.`,
    });
  } catch (err: any) {
    const code = err?.code;
    const status = code === 'METHOD_NOT_ALLOWED' ? 400 : code === 'SESSION_NOT_LOCAL' ? 404 : 500;
    res.status(status).json({
      success: false,
      code,
      error: err?.message || 'Remote socket RPC execution failed',
    });
  }
});

apiRouter.get('/cluster/sync', requireClusterAuth, async (req: Request, res: Response) => {
  try {
    await whatsappService.waitForCloudVaultBootstrap(5000);
    const primaryUrl = resolvePrimaryPublicUrl() || undefined;
    const knownHash = typeof req.query.knownHash === 'string' ? req.query.knownHash.trim() : '';
    const currentHash = botDb.getClusterConfigSyncHash();
    if (knownHash && knownHash === currentHash) {
      return res.json({
        success: true,
        upToDate: true,
        data: {
          version: 1,
          updatedAt: Date.now(),
          syncHash: currentHash,
          ...(primaryUrl ? { primaryUrl } : {}),
        },
      });
    }
    const { responseJson } = botDb.getClusterSyncResponseJson(primaryUrl);
    res.status(200).type('application/json').send(responseJson);
  } catch (err: any) {
    res.status(500).json({ success: false, error: err?.message || 'Failed to build cluster sync snapshot' });
  }
});

apiRouter.post('/cluster/sync', requireClusterAuth, (req: Request, res: Response) => {
  try {
    const payload = req.body;
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      return res.status(400).json({ success: false, error: 'Invalid cluster sync payload.' });
    }
    const reqOrigin = resolveRequestOrigin(req);
    if (reqOrigin) {
      keepAliveService.updateAutoDetectedUrl(reqOrigin);
    }
    // Guard: never allow an incoming cluster sync push to overwrite a Primary node's own settings/servers,
    // while ensuring Heroku Worker dynos (even if cold boot cloned cluster_worker_urls before host discovery)
    // ALWAYS recognize themselves as Workers and reconcile their sessions!
    const curSettings = botDb.getSettings();
    const isFallbackDefaultSelf = keepAliveService.isUsingFallbackDefaultUrl();
    const detectedSelf = reqOrigin || clusterBalancer.getDetectedSelfOrigin();
    const rawSelfUrl = resolvePrimaryPublicUrl();
    const effectiveSelfUrl = detectedSelf || (isFallbackDefaultSelf ? '' : rawSelfUrl);
    const hasConfiguredWorkers = Boolean(String(curSettings.cluster_worker_urls || '').trim());
    const incomingPrimary = normalizeWorkerBaseUrl(String(payload.primaryUrl || '')) || '';
    const roleCheck = evaluateClusterRoleFromDiscovery({
      selfUrl: effectiveSelfUrl,
      primaryCandidateUrl: incomingPrimary,
      knownWorkerUrls: [
        ...(Array.isArray(payload.clusterPeers) ? payload.clusterPeers : []),
        ...parseClusterWorkerUrls(curSettings.cluster_worker_urls),
      ],
      isSelfFallbackDefault: isFallbackDefaultSelf && !detectedSelf,
    });

    const isConfirmedPrimaryNode =
      !roleCheck.isWorker &&
      curSettings.is_cluster_worker !== 'true' &&
      !process.env.PRIMARY_SERVER_URL?.trim() &&
      !curSettings.primary_server_url?.trim() &&
      (hasConfiguredWorkers ||
        (Boolean(effectiveSelfUrl) &&
          (!incomingPrimary || incomingPrimary.toLowerCase() === effectiveSelfUrl.toLowerCase())));

    if (
      isConfirmedPrimaryNode &&
      (!incomingPrimary ||
        (effectiveSelfUrl && incomingPrimary.toLowerCase() === effectiveSelfUrl.toLowerCase()))
    ) {
      return res.json({
        success: true,
        skipped: true,
        message: 'Primary node skipped self/redundant cluster sync overwrite.',
        data: {
          restoredSettings: 0,
          restoredCommands: 0,
          restoredAutoJoins: 0,
          syncHash: botDb.getClusterConfigSyncHash(),
        },
      });
    }

    const allowWorkerIdentitySave = Boolean(
      incomingPrimary &&
        (!effectiveSelfUrl ||
          effectiveSelfUrl.toLowerCase() !== incomingPrimary.toLowerCase() ||
          roleCheck.isWorker)
    );
    const result = applyIncomingClusterSnapshot(payload, {
      selfOrigin: detectedSelf || null,
      allowPrimaryUrlSave: allowWorkerIdentitySave,
    });
    if (allowWorkerIdentitySave) {
      void whatsappService.onClusterIdentityHint(effectiveSelfUrl || undefined, incomingPrimary, {
        explicitClusterForwarding: true,
      });
    }
    res.json({
      success: true,
      message: 'Worker commands and settings synchronized successfully.',
      data: result,
    });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err?.message || 'Failed to apply cluster sync' });
  }
});

apiRouter.post('/cluster/auto-joins/run', requireClusterAuth, async (req: Request, res: Response) => {
  try {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const reqOrigin = resolveRequestOrigin(req);
    if (reqOrigin) {
      keepAliveService.updateAutoDetectedUrl(reqOrigin);
    }

    const curSettings = botDb.getSettings();
    const renderTs = botDb.getSettingTimestamps().render_url || 0;
    const rawSelfUrl = resolvePrimaryPublicUrl();
    const isFallbackDefaultSelf =
      rawSelfUrl.toLowerCase() === 'https://aligillani-mdbot-50e58574e195.herokuapp.com' &&
      renderTs <= 1 &&
      !process.env.HEROKU_APP_NAME?.trim() &&
      !process.env.APP_URL?.trim();
    const detectedSelf = reqOrigin || clusterBalancer.getDetectedSelfOrigin();
    const effectiveSelfUrl = detectedSelf || (isFallbackDefaultSelf ? '' : rawSelfUrl);
    const hasConfiguredWorkers = Boolean(String(curSettings.cluster_worker_urls || '').trim());

    if (body.syncSnapshot && typeof body.syncSnapshot === 'object' && !Array.isArray(body.syncSnapshot)) {
      const snapPrimary = normalizeWorkerBaseUrl(String(body.syncSnapshot.primaryUrl || '')) || '';
      const isPrimarySelf =
        curSettings.is_cluster_worker !== 'true' &&
        !process.env.PRIMARY_SERVER_URL?.trim() &&
        !curSettings.primary_server_url?.trim() &&
        (hasConfiguredWorkers ||
          (Boolean(effectiveSelfUrl) &&
            (!snapPrimary || snapPrimary.toLowerCase() === effectiveSelfUrl.toLowerCase())));
      if (!isPrimarySelf) {
        applyIncomingClusterSnapshot(body.syncSnapshot, {
          selfOrigin: detectedSelf || null,
          allowPrimaryUrlSave: Boolean(!hasConfiguredWorkers && snapPrimary && (!detectedSelf || detectedSelf.toLowerCase() !== snapPrimary.toLowerCase())),
        });
      }
    }

    const runSingleItem = body.item && typeof body.item === 'object' && body.item.original_link;
    let followedChannels = 0;
    let joinedGroups = 0;
    let failed = 0;
    const details: any[] = [];

    if (runSingleItem) {
      const targetLink = String(body.item.original_link).trim();
      const targetType = body.item.type === 'group' ? 'group' : 'channel';
      const existing = botDb
        .getAutoJoins()
        .find((x) => x.original_link.trim() === targetLink && x.type === targetType);
      const targetItem = existing || {
        id: Number(body.item.id || 0),
        type: targetType as 'channel' | 'group',
        original_link: targetLink,
        invite_code: body.item.invite_code || null,
        resolved_jid: body.item.resolved_jid || null,
        title: body.item.title || null,
        enabled: 1,
        last_joined_at: null,
        last_status: null,
        last_error: null,
        created_at: Date.now(),
        updated_at: Date.now(),
      };
      const itemRes = await whatsappService.processAutoJoinItem(targetItem, true, { allowEmpty: true });
      if (itemRes.skippedNoSockets) {
        details.push({
          id: targetItem.id,
          title: targetItem.title || targetItem.original_link,
          type: targetItem.type,
          success: true,
        });
      } else if (itemRes.success) {
        if (targetItem.type === 'channel') followedChannels += itemRes.succeededCount || 1;
        else joinedGroups += itemRes.succeededCount || 1;
        details.push({
          id: targetItem.id,
          title: targetItem.title || targetItem.original_link,
          type: targetItem.type,
          jid: itemRes.jid,
          success: true,
        });
      } else {
        failed += 1;
        details.push({
          id: targetItem.id,
          title: targetItem.title || targetItem.original_link,
          type: targetItem.type,
          success: false,
          error: itemRes.error,
        });
      }
    } else {
      const localRes = await whatsappService.triggerAutoJoinAll(true, {
        skipRemoteSync: true,
        allowEmpty: true,
      });
      followedChannels += localRes.followedChannels;
      joinedGroups += localRes.joinedGroups;
      failed += localRes.failed;
      details.push(...localRes.details);
    }

    const relayToCluster = Boolean(body.relayToCluster);
    const originUrl = typeof body.originUrl === 'string' ? body.originUrl : undefined;
    const visitedOrigins = Array.isArray(body.visitedOrigins)
      ? body.visitedOrigins.map((u: any) => String(u || '').trim()).filter(Boolean)
      : [];
    const updatedSettings = botDb.getSettings();
    const extraPeers = whatsappService.getAllKnownClusterPeerUrls();
    const rawWorkers = relayToCluster
      ? resolveEffectiveClusterWorkerUrls(updatedSettings.cluster_worker_urls) || extraPeers.join('\n')
      : '';
    const renderUrlNorm = normalizeWorkerBaseUrl(updatedSettings.render_url || '');
    const primaryUrlNorm = normalizeWorkerBaseUrl(updatedSettings.primary_server_url || '');
    const selfAliases = [
      effectiveSelfUrl,
      ...(reqOrigin ? [reqOrigin] : []),
      ...(renderUrlNorm && (!primaryUrlNorm || renderUrlNorm !== primaryUrlNorm) ? [renderUrlNorm] : []),
    ].filter(Boolean);

    const relayedRes =
      relayToCluster && (rawWorkers || extraPeers.length > 0)
        ? await clusterBalancer.fanOutAutoJoinRunToCluster({
            rawWorkerUrls: rawWorkers,
            primaryServerUrl: updatedSettings.primary_server_url,
            selfOrigin: effectiveSelfUrl,
            selfAliases,
            excludeOrigin: originUrl,
            visitedOrigins,
            extraPeerUrls: extraPeers,
            ...(runSingleItem ? { item: body.item } : {}),
            syncSnapshot: body.syncSnapshot,
            isRelayHop: true,
            timeoutMs: 18_000,
          })
        : null;

    res.json({
      success: true,
      data: {
        followedChannels: followedChannels + Number(relayedRes?.followedChannels || 0),
        joinedGroups: joinedGroups + Number(relayedRes?.joinedGroups || 0),
        failed: failed + Number(relayedRes?.failed || 0),
        details,
        serversAttempted: 1 + Number(relayedRes?.serversAttempted || 0),
        serversReached: 1 + Number(relayedRes?.serversReached || 0),
        outdatedWorkers: Number(relayedRes?.outdatedWorkers || 0),
        errors: Array.isArray(relayedRes?.errors) ? relayedRes.errors : [],
      },
    });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err?.message || 'Cluster auto-join execution failed' });
  }
});

apiRouter.post('/cluster/sessions/reconnect', requireClusterAuth, async (req: Request, res: Response) => {
  try {
    const { sessionId, phoneNumber } = req.body || {};
    const targetPhone = extractTargetPhoneFromSessionInput(sessionId, phoneNumber);
    await whatsappService.reconnectSession(targetPhone);
    res.json({
      success: true,
      message: `Session reconnect initiated${targetPhone ? ` for +${targetPhone}` : ''}.`,
    });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err?.message || 'Worker reconnect failed' });
  }
});

apiRouter.post('/cluster/sessions/disconnect', requireClusterAuth, async (req: Request, res: Response) => {
  try {
    const { sessionId, phoneNumber } = req.body || {};
    const targetPhone = extractTargetPhoneFromSessionInput(sessionId, phoneNumber);
    await whatsappService.resetSession(targetPhone);
    res.json({
      success: true,
      message: `Session disconnected${targetPhone ? ` for +${targetPhone}` : ''}.`,
    });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err?.message || 'Worker disconnect failed' });
  }
});

apiRouter.delete('/cluster/sessions/:id', requireClusterAuth, (req: Request, res: Response) => {
  try {
    const targetPhone = extractTargetPhoneFromSessionInput(req.params.id, undefined);
    if (!targetPhone) {
      return res.status(400).json({ success: false, error: 'Valid phone/session identifier required.' });
    }
    botDb.removeConnectedAccount(targetPhone);
    botDb.deleteSessionBackup(targetPhone);
    botDb.deleteSessionAuthFiles(targetPhone);
    whatsappService.notifySessionRecordDeleted(targetPhone);
    res.json({ success: true, message: `Removed worker session record for +${targetPhone}.` });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err?.message || 'Failed to delete worker session' });
  }
});

apiRouter.get('/cluster/vault-export', requireClusterAuth, (_req: Request, res: Response) => {
  try {
    const sessions = whatsappService.exportLocalVaultSessions();
    const userSettings = botDb.exportUserAndGroupSettingsSnapshot();
    const activeCount = whatsappService.getActiveSessionCount();
    const registeredCount = Math.max(activeCount, Object.keys(sessions).length);
    res.json({
      success: true,
      data: {
        sessions,
        userSettings,
        activeCount,
        registeredCount,
      },
    });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err?.message || 'Failed to export worker vault' });
  }
});

apiRouter.post('/cluster/vault-restore', requireClusterAuth, async (req: Request, res: Response) => {
  try {
    const { sessions, primaryOrigin, userSettings } = req.body || {};
    if (!sessions || typeof sessions !== 'object' || Array.isArray(sessions)) {
      return res.status(400).json({ success: false, error: 'Invalid sessions payload.' });
    }
    const reqOrigin = resolveRequestOrigin(req);
    if (reqOrigin) {
      keepAliveService.updateAutoDetectedUrl(reqOrigin);
    }
    if (typeof primaryOrigin === 'string' && primaryOrigin.trim()) {
      const cleanIncomingPrimary = normalizeWorkerBaseUrl(primaryOrigin.trim());
      const effectiveSelf = reqOrigin || clusterBalancer.getDetectedSelfOrigin();
      const localHasConfiguredWorkers = Boolean(String(botDb.getSettings().cluster_worker_urls || '').trim());
      const distinctFromPrimary = Boolean(
        cleanIncomingPrimary &&
          (!effectiveSelf || effectiveSelf.toLowerCase() !== cleanIncomingPrimary.toLowerCase())
      );
      if (distinctFromPrimary && (!localHasConfiguredWorkers || Boolean(effectiveSelf))) {
        await whatsappService.onClusterIdentityHint(effectiveSelf || undefined, cleanIncomingPrimary);
      }
    }
    if (userSettings && typeof userSettings === 'object' && !Array.isArray(userSettings)) {
      botDb.restoreSettingsSnapshot(userSettings);
      reloadRuntimeDatabaseFromBridge();
    }
    const restoredCount = await whatsappService.importClusterVaultSessions(sessions, true);
    res.json({
      success: true,
      data: { restoredCount },
      message: `Restored ${restoredCount} session(s) on worker node.`,
    });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err?.message || 'Failed to restore worker vault' });
  }
});

apiRouter.post('/cluster/worker-vault', requireClusterAuth, async (req: Request, res: Response) => {
  try {
    const { workerUrl, sessions, updatedAt, userSettings, removedPhones } = req.body || {};
    const authorizedUrl = resolveAuthorizedClusterWorkerUrl(
      typeof workerUrl === 'string' ? workerUrl : undefined
    );
    if (!authorizedUrl) {
      return res.status(403).json({ success: false, error: 'Unrecognized or unauthorized cluster worker URL.' });
    }
    if (!sessions || typeof sessions !== 'object' || Array.isArray(sessions)) {
      return res.status(400).json({ success: false, error: 'Invalid sessions payload.' });
    }
    const validUserSettings =
      userSettings && typeof userSettings === 'object' && !Array.isArray(userSettings)
        ? userSettings
        : undefined;
    const validRemovedPhones = Array.isArray(removedPhones)
      ? removedPhones.map((p: any) => String(p || '').replace(/\D/g, '')).filter(Boolean)
      : undefined;
    const ts = typeof updatedAt === 'number' && Number.isFinite(updatedAt) ? updatedAt : Date.now();
    const backupChanged = botDb.upsertWorkerVaultBackup(authorizedUrl, sessions, ts, validUserSettings, {
      removedPhones: validRemovedPhones,
    });
    const mergedBackup = botDb.getWorkerVaultBackup(authorizedUrl);
    let supabaseSynced = 0;
    if (isSupabaseVaultConfigured()) {
      supabaseSynced = await withTimeout(
        whatsappService
          .syncWorkerSessionsToSupabase(authorizedUrl, sessions, validRemovedPhones)
          .catch(() => 0),
        4000,
        'Worker Supabase sync timeout'
      ).catch(() => 0);
    }
    if (backupChanged && isSupabaseVaultConfigured()) {
      whatsappService.scheduleSupabaseBotStateSync(3000);
    }
    res.json({
      success: true,
      data: {
        workerUrl: authorizedUrl,
        sessionCount: mergedBackup ? mergedBackup.sessionCount : Object.keys(sessions).length,
        supabaseSynced,
      },
    });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err?.message || 'Failed to store worker vault backup' });
  }
});

apiRouter.get('/cluster/worker-vault', requireClusterAuth, async (req: Request, res: Response) => {
  try {
    await whatsappService.waitForCloudVaultBootstrap(5000);
    const workerUrlParam = typeof req.query.workerUrl === 'string' ? req.query.workerUrl : '';
    const authorizedUrl = resolveAuthorizedClusterWorkerUrl(workerUrlParam);
    if (!authorizedUrl) {
      return res.status(403).json({ success: false, error: 'Unrecognized or unauthorized cluster worker URL.' });
    }
    let backup = botDb.getWorkerVaultBackup(authorizedUrl);
    if (isSupabaseVaultConfigured()) {
      const pulledSb = await supabaseVault
        .pullNodeSessions(buildWorkerNodeScope(authorizedUrl))
        .catch(() => null);
      if (pulledSb?.ok && Object.keys(pulledSb.sessions).length > 0) {
        const mergedSessions: Record<string, any> = { ...(backup?.sessions || {}) };
        let addedOrNewer = false;
        for (const [phone, entry] of Object.entries(pulledSb.sessions)) {
          const existing = mergedSessions[phone];
          if (!existing || Number(entry.updatedAt || 0) >= Number(existing.updatedAt || 0)) {
            mergedSessions[phone] = entry;
            addedOrNewer = true;
          }
        }
        if (addedOrNewer || !backup) {
          botDb.upsertWorkerVaultBackup(
            authorizedUrl,
            mergedSessions,
            Date.now(),
            backup?.userSettings
          );
          backup = botDb.getWorkerVaultBackup(authorizedUrl);
        }
      }
    }
    res.json({
      success: true,
      data: backup || {
        workerUrl: authorizedUrl,
        sessions: {},
        sessionCount: 0,
        updatedAt: null,
      },
    });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err?.message || 'Failed to fetch worker vault backup' });
  }
});

apiRouter.post('/cluster/messages/send', requireClusterAuth, async (req: Request, res: Response) => {
  try {
    const { recipient, message } = req.body || {};
    const result = await whatsappService.sendMessage(String(recipient || ''), String(message || ''));
    res.json({
      success: true,
      data: result,
    });
  } catch (err: any) {
    const isNotConnected = err?.code === 'USER_NOT_CONNECTED_LOCALLY';
    res.status(isNotConnected ? 404 : 500).json({
      success: false,
      code: err?.code,
      error: err?.message || 'Failed to send private Self-DM on worker',
    });
  }
});

apiRouter.post('/cluster/messages/broadcast', requireClusterAuth, async (req: Request, res: Response) => {
  try {
    const { message, customRecipients } = req.body || {};
    const result = await whatsappService.broadcastMessage(String(message || ''), {
      customJids: Array.isArray(customRecipients) ? customRecipients : undefined,
      allowEmpty: true,
    });
    res.json({
      success: true,
      data: result,
    });
  } catch (err: any) {
    res.status(500).json({
      success: false,
      error: err?.message || 'Failed to broadcast private Self-DM on worker',
    });
  }
});

apiRouter.post('/cluster/sender-broadcast', requireClusterAuth, async (req: Request, res: Response) => {
  try {
    const {
      senderPhones,
      targetPhones,
      message,
      repeatCount,
      serverName,
      reportAfterSend,
      blockAfterSend,
      deleteChatAfterSend,
    } = req.body || {};
    const result = await whatsappService.sendBroadcastFromSelectedSessions(
      Array.isArray(senderPhones) ? senderPhones.map((s: any) => String(s || '')) : [],
      targetPhones,
      String(message || ''),
      {
        serverName: typeof serverName === 'string' && serverName.trim() ? serverName.trim() : undefined,
        reportAfterSend: reportAfterSend !== false,
        blockAfterSend: blockAfterSend !== false,
        deleteChatAfterSend: deleteChatAfterSend !== false,
        repeatCount,
      }
    );
    res.json({
      success: true,
      data: result,
    });
  } catch (err: any) {
    const code = err?.code;
    const status = code === 'INVALID_BROADCAST_PAYLOAD' ? 400 : 500;
    res.status(status).json({
      success: false,
      code,
      error: err?.message || 'Failed to dispatch broadcast on worker',
    });
  }
});

apiRouter.post('/cluster/commands/notify', requireClusterAuth, async (req: Request, res: Response) => {
  try {
    const { command } = req.body || {};
    if (!command || typeof command !== 'object' || !command.name) {
      return res.status(400).json({ success: false, error: 'Valid command object required.' });
    }
    const result = await whatsappService.notifyNewCommand({
      name: String(command.name),
      description: String(command.description || ''),
      category: String(command.category || 'General'),
      aliases: command.aliases ? String(command.aliases) : undefined,
    });
    res.json({
      success: true,
      data: result,
    });
  } catch (err: any) {
    res.status(500).json({
      success: false,
      error: err?.message || 'Failed to dispatch command notification on worker',
    });
  }
});

apiRouter.post('/cluster/channel/boost', requireClusterAuth, async (req: Request, res: Response) => {
  try {
    const body = req.body || {};
    const jid = normalizeNewsletterJidStrict(body.jid);
    const serverId = String(body.serverId || '').trim();
    if (!jid || !/^\d{1,12}$/.test(serverId)) {
      return res.status(400).json({ success: false, error: 'Valid @newsletter jid and numeric serverId required.' });
    }

    const inviteCode = typeof body.inviteCode === 'string' ? body.inviteCode.trim() : '';
    const emojis = Array.isArray(body.emojis) ? body.emojis.map((e: any) => String(e)) : undefined;
    const excludePhones = Array.isArray(body.excludePhones)
      ? body.excludePhones.map((p: any) => String(p || '').replace(/\D/g, '')).filter(Boolean)
      : [];
    const sessionOffset = Math.max(0, Math.floor(Number(body.sessionOffset || 0)));
    const minDelayMs = Number.isFinite(Number(body.minDelayMs)) ? Number(body.minDelayMs) : 40;
    const maxDelayMs = Number.isFinite(Number(body.maxDelayMs)) ? Number(body.maxDelayMs) : 120;
    const skipDedup = Boolean(body.skipDedup);
    const relayToCluster = Boolean(body.relayToCluster);
    const requestedBudget = Number(body.totalTimeoutMs);
    const localBudgetMs =
      Number.isFinite(requestedBudget) && requestedBudget >= 2500
        ? Math.min(14_000, Math.floor(requestedBudget))
        : relayToCluster
        ? 9_500
        : 11_000;
    const originUrl = typeof body.originUrl === 'string' ? body.originUrl : undefined;
    const visitedOrigins = Array.isArray(body.visitedOrigins)
      ? body.visitedOrigins.map((u: any) => String(u || '').trim()).filter(Boolean)
      : [];

    const settings = botDb.getSettings();
    const extraPeers = whatsappService.getAllKnownClusterPeerUrls();
    const rawWorkers = relayToCluster
      ? resolveEffectiveClusterWorkerUrls(settings.cluster_worker_urls) || extraPeers.join('\n')
      : '';
    const selfOrigin = clusterBalancer.getDetectedSelfOrigin() || resolvePrimaryPublicUrl();
    const primaryUrlNorm = normalizeWorkerBaseUrl(settings.primary_server_url || '');
    const renderUrlNorm = normalizeWorkerBaseUrl(settings.render_url || '');
    const reqHost = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
    const reqProto = String(req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim();
    const reqOriginNorm = reqHost ? normalizeWorkerBaseUrl(`${reqProto}://${reqHost}`) : '';
    const selfAliases = [
      selfOrigin,
      resolvePrimaryPublicUrl(),
      ...(reqOriginNorm ? [reqOriginNorm] : []),
      ...(renderUrlNorm && (!primaryUrlNorm || renderUrlNorm !== primaryUrlNorm) ? [renderUrlNorm] : []),
    ].filter(Boolean);

    const localPhones = whatsappService
      .getLocalLiveBoostSessions()
      .map((s) => String(s.number || '').replace(/\D/g, ''))
      .filter(Boolean);
    const combinedExcludePhones = Array.from(new Set([...excludePhones, ...localPhones]));

    const [localRes, relayedRes] = await Promise.all([
      whatsappService.boostLocalSessionsForChannel({
        jid,
        serverId,
        inviteCode,
        emojis,
        sessionOffset,
        minDelayMs,
        maxDelayMs,
        skipDedup,
        excludePhones,
        concurrency: 10,
        opTimeoutMs: 4000,
        totalTimeoutMs: localBudgetMs,
      }),
      relayToCluster && (rawWorkers || extraPeers.length > 0)
        ? clusterBalancer.fanOutChannelBoostToCluster({
            rawWorkerUrls: rawWorkers,
            primaryServerUrl: settings.primary_server_url,
            selfOrigin,
            selfAliases,
            excludeOrigin: originUrl,
            visitedOrigins,
            extraPeerUrls: extraPeers,
            excludePhones: combinedExcludePhones,
            jid,
            serverId,
            inviteCode,
            emojis: emojis || [],
            sessionOffsetBase: sessionOffset + Math.max(1, localPhones.length),
            minDelayMs,
            maxDelayMs,
            skipDedup,
            isRelayHop: true,
            timeoutMs: 12_500,
          })
        : Promise.resolve(null),
    ]);

    const merged = relayedRes ? mergeBoostResults(localRes, [relayedRes]) : localRes;
    const localReached = localRes.ignoredSelf ? 0 : 1;
    const localAttempted = localRes.ignoredSelf ? 0 : 1;
    res.json({
      success: true,
      data: {
        ...merged,
        ignoredSelf: Boolean(localRes.ignoredSelf && (!relayedRes || relayedRes.serversReached === 0)),
        serversAttempted: localAttempted + Number(relayedRes?.serversAttempted || 0),
        serversReached: localReached + Number(relayedRes?.serversReached || 0),
        outdatedWorkers: Number(relayedRes?.outdatedWorkers || 0),
      },
    });
  } catch (err: any) {
    res.status(500).json({
      success: false,
      error: err?.message || 'Failed to boost channel post on cluster node',
    });
  }
});

apiRouter.post('/cluster/channel/follow', requireClusterAuth, async (req: Request, res: Response) => {
  try {
    const body = req.body || {};
    const jid = normalizeNewsletterJidStrict(body.jid);
    if (!jid) {
      return res.status(400).json({ success: false, error: 'Valid @newsletter jid required.' });
    }
    const relayToCluster = Boolean(body.relayToCluster);
    const originUrl = typeof body.originUrl === 'string' ? body.originUrl : undefined;
    const visitedOrigins = Array.isArray(body.visitedOrigins)
      ? body.visitedOrigins.map((u: any) => String(u || '').trim()).filter(Boolean)
      : [];
    const excludePhones = Array.isArray(body.excludePhones)
      ? body.excludePhones.map((p: any) => String(p || '').replace(/\D/g, '')).filter(Boolean)
      : [];

    const settings = botDb.getSettings();
    const extraPeers = whatsappService.getAllKnownClusterPeerUrls();
    const rawWorkers = relayToCluster
      ? resolveEffectiveClusterWorkerUrls(settings.cluster_worker_urls) || extraPeers.join('\n')
      : '';
    const selfOrigin = clusterBalancer.getDetectedSelfOrigin() || resolvePrimaryPublicUrl();
    const primaryUrlNorm = normalizeWorkerBaseUrl(settings.primary_server_url || '');
    const renderUrlNorm = normalizeWorkerBaseUrl(settings.render_url || '');
    const reqHost = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
    const reqProto = String(req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim();
    const reqOriginNorm = reqHost ? normalizeWorkerBaseUrl(`${reqProto}://${reqHost}`) : '';
    const selfAliases = [
      selfOrigin,
      resolvePrimaryPublicUrl(),
      ...(reqOriginNorm ? [reqOriginNorm] : []),
      ...(renderUrlNorm && (!primaryUrlNorm || renderUrlNorm !== primaryUrlNorm) ? [renderUrlNorm] : []),
    ].filter(Boolean);
    const localPhones = whatsappService
      .getLocalLiveBoostSessions()
      .map((s) => String(s.number || '').replace(/\D/g, ''))
      .filter(Boolean);
    const combinedExcludePhones = Array.from(new Set([...excludePhones, ...localPhones]));

    const [localRes, relayedRes] = await Promise.all([
      whatsappService.followLocalSessionsForChannel(jid, excludePhones),
      relayToCluster && (rawWorkers || extraPeers.length > 0)
        ? clusterBalancer.fanOutChannelFollowToCluster({
            rawWorkerUrls: rawWorkers,
            primaryServerUrl: settings.primary_server_url,
            selfOrigin,
            selfAliases,
            excludeOrigin: originUrl,
            visitedOrigins,
            extraPeerUrls: extraPeers,
            excludePhones: combinedExcludePhones,
            jid,
            isRelayHop: true,
          })
        : Promise.resolve(null),
    ]);

    const localReached = localRes.ignoredSelf ? 0 : 1;
    const localAttempted = localRes.ignoredSelf ? 0 : 1;
    res.json({
      success: true,
      data: {
        total: localRes.total + Number(relayedRes?.totalSessions || 0),
        followed: localRes.followed + Number(relayedRes?.followedSessions || 0),
        ignoredSelf: Boolean(localRes.ignoredSelf && (!relayedRes || relayedRes.serversReached === 0)),
        serversAttempted: localAttempted + Number(relayedRes?.serversAttempted || 0),
        serversReached: localReached + Number(relayedRes?.serversReached || 0),
      },
    });
  } catch (err: any) {
    res.status(500).json({
      success: false,
      error: err?.message || 'Failed to follow channel on cluster node',
    });
  }
});

async function dispatchNewCommandNotificationAcrossCluster(command: {
  name: string;
  description: string;
  category: string;
  aliases?: string;
}): Promise<{ total: number; sent: number; failed: number; recipients: string[] }> {
  const settings = botDb.getSettings();
  const rawWorkers = resolveEffectiveClusterWorkerUrls(settings.cluster_worker_urls);
  const selfOrigin = resolvePrimaryPublicUrl();

  const [localRes, remoteRes] = await Promise.all([
    whatsappService.notifyNewCommand(command),
    rawWorkers
      ? clusterBalancer.broadcastCommandNotifyToWorkers({
          rawWorkerUrls: rawWorkers,
          selfOrigin,
          command,
        })
      : Promise.resolve({ total: 0, sent: 0, failed: 0, recipients: [] as string[] }),
  ]);

  return {
    total: localRes.total + remoteRes.total,
    sent: localRes.sent + remoteRes.sent,
    failed: localRes.failed + remoteRes.failed,
    recipients: [...localRes.recipients, ...remoteRes.recipients],
  };
}

// Reset session and delete credentials
apiRouter.post('/bot/reset', async (_req: Request, res: Response) => {
  try {
    await whatsappService.resetSession();
    return res.json({ success: true, message: 'Session reset successfully' });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// ==========================================
// ADMIN AUTHENTICATION ENDPOINTS
// ==========================================

// Check admin configuration & session status
apiRouter.get('/admin/auth-status', (req: Request, res: Response) => {
  const configured = isPasswordConfigured();
  const token = extractToken(req);
  let authenticated = false;

  if (configured && token) {
    const session = botDb.getSession(token);
    authenticated = !!session;
  }

  res.json({
    success: true,
    data: {
      configured,
      authenticated,
    },
  });
});

// Admin login
apiRouter.post('/admin/login', (req: Request, res: Response) => {
  const ip = (req.headers['x-forwarded-for'] as string)?.split(',')[0].trim() || req.ip || '127.0.0.1';

  if (!isPasswordConfigured()) {
    return res.status(503).json({
      success: false,
      error: 'ADMIN_PASSWORD environment variable is not configured on the server. Please set ADMIN_PASSWORD in your environment.',
      code: 'PASSWORD_NOT_CONFIGURED',
    });
  }

  // Check rate limiting
  const rateLimit = checkRateLimit(ip);
  if (!rateLimit.allowed) {
    return res.status(429).json({
      success: false,
      error: `Too many failed login attempts. Please try again in ${rateLimit.retryAfterSeconds} seconds.`,
      retryAfterSeconds: rateLimit.retryAfterSeconds,
    });
  }

  const { password } = req.body || {};
  if (!password || typeof password !== 'string') {
    return res.status(400).json({
      success: false,
      error: 'Password is required.',
    });
  }

  const isValid = verifyPassword(password);
  if (!isValid) {
    const result = recordFailedAttempt(ip);
    botDb.logAudit('FAILED_LOGIN', `Failed admin login attempt from ${ip}`, ip);
    return res.status(401).json({
      success: false,
      error: 'Incorrect password. Access denied.',
      remainingAttempts: result.remainingAttempts,
      retryAfterSeconds: result.retryAfterSeconds,
    });
  }

  // Successful login
  clearRateLimit(ip);
  const token = createAdminSession(ip);
  botDb.logAudit('ADMIN_LOGIN', 'Owner successfully authenticated to Admin Panel', ip);

  res.json({
    success: true,
    data: {
      token,
      message: 'Authentication successful',
    },
  });
});

// Admin logout
apiRouter.post('/admin/logout', requireAdminAuth, (req: Request, res: Response) => {
  const token = extractToken(req);
  if (token) {
    botDb.deleteSession(token);
  }
  const ip = (req.headers['x-forwarded-for'] as string)?.split(',')[0].trim() || req.ip || '127.0.0.1';
  botDb.logAudit('ADMIN_LOGOUT', 'Owner logged out from Admin Panel', ip);
  res.json({ success: true, message: 'Logged out successfully' });
});

// ==========================================
// ADMIN PROTECTED DASHBOARD ENDPOINTS
// ==========================================

// Dashboard Overview metrics (cluster-aware across Server 1 + all configured Heroku workers)
apiRouter.get('/admin/overview', requireAdminAuth, async (_req: Request, res: Response) => {
  await whatsappService.waitForSessionsBootstrap(3500);
  const botStatus = whatsappService.getStatus();
  const commands = botDb.getCommands();
  let enabledCommandsCount = 0;
  for (let i = 0; i < commands.length; i++) {
    if (commands[i].enabled) enabledCommandsCount++;
  }
  const categories = botDb.getCategories();
  const recentLogs = botDb.getAuditLogs(10);
  const memory = process.memoryUsage();
  const localDetails = whatsappService.getAllLocalSessionDetails();
  const localMainDetails = localDetails.filter((s) => {
    const cleanPhone = String(s.phoneNumber || '').replace(/\D/g, '');
    return !cleanPhone || !tenantPlatform.resolveTenantBrandByPhone(cleanPhone);
  });
  const localMainActiveCount = localMainDetails.filter((s) => s.connectionStatus === 'open').length;

  const settings = botDb.getSettings();
  const rawWorkers = resolveEffectiveClusterWorkerUrls(settings.cluster_worker_urls);
  let workers: Awaited<ReturnType<typeof clusterBalancer.getOrProbeWorkers>> = [];
  if (rawWorkers) {
    try {
      workers = await clusterBalancer.getOrProbeWorkers(rawWorkers, settings.render_url, false, 6_000);
    } catch {
      workers = [];
    }
  }
  const onlineWorkers = workers.filter((w) => w.online);
  let totalConnectedAccounts = localMainDetails.length;
  let onlineSessionsCount = localMainActiveCount;
  if (workers.length > 0) {
    const remoteResults = await clusterBalancer.fetchAllClusterSessions(workers).catch(() => []);
    if (remoteResults.length > 0) {
      const merged = mergeClusterSessions({ localSessions: localMainDetails, remoteResults });
      const partitioned = partitionMainOwnerClusterSessions(merged.sessions, (phone) =>
        Boolean(tenantPlatform.resolveTenantBrandByPhone(phone))
      );
      totalConnectedAccounts = partitioned.mainSessions.length;
      onlineSessionsCount = partitioned.mainActiveCount;
    } else {
      const remoteRegistered = onlineWorkers.reduce(
        (sum, w) => sum + Math.max(w.activeSessions || 0, w.registeredSessions ?? 0),
        0
      );
      const remoteActive = onlineWorkers.reduce((sum, w) => sum + (w.activeSessions || 0), 0);
      totalConnectedAccounts = localMainDetails.length + remoteRegistered;
      onlineSessionsCount = localMainActiveCount + remoteActive;
    }
  }

  const tenantSummary = tenantPlatform.getAdminTenantCountsSummary();

  res.json({
    success: true,
    data: {
      bot: botStatus,
      totalCommands: commands.length,
      enabledCommands: enabledCommandsCount,
      totalCategories: categories.length,
      totalConnectedAccounts,
      onlineSessionsCount,
      totalCreatedBots: tenantSummary.totalCreatedBots,
      totalTenantPairedPhones: tenantSummary.totalTenantPairedPhones,
      clusterTotalServers: 1 + workers.length,
      clusterOnlineServers: 1 + onlineWorkers.length,
      clusterOutOfSyncCount: onlineWorkers.filter((w) => w.inSync === false).length,
      cloudVault: whatsappService.getCloudVaultStatus(),
      memory: {
        rssMb: Math.round(memory.rss / 1024 / 1024),
        heapUsedMb: Math.round(memory.heapUsed / 1024 / 1024),
      },
      systemUptime: Math.floor(process.uptime()),
      recentAuditLogs: recentLogs,
    },
  });
});

// Connected Sessions listing and details across Primary Server + all configured worker servers
// Excludes Bot Creator tenant sessions (managed separately under Created Bots).
apiRouter.get('/admin/sessions', requireAdminAuth, async (req: Request, res: Response) => {
  try {
    await whatsappService.waitForSessionsBootstrap(3500);
    const localSessions = whatsappService.getAllLocalSessionDetails();
    const sessionString = whatsappService.getSessionString();
    const latestBackup = botDb.getLatestSessionBackup();

    const settings = botDb.getSettings();
    const rawWorkers = resolveEffectiveClusterWorkerUrls(settings.cluster_worker_urls);
    const forceProbe = req.query.force === '1';
    const workers = rawWorkers
      ? await clusterBalancer.getOrProbeWorkers(rawWorkers, settings.render_url, forceProbe, 6_000)
      : [];
    const remoteResults = workers.length > 0
      ? await clusterBalancer.fetchAllClusterSessions(workers)
      : [];

    const merged = mergeClusterSessions({ localSessions, remoteResults });
    const onlineWorkers = remoteResults.filter((r) => r.online).length;

    const { mainSessions, mainActiveCount } = partitionMainOwnerClusterSessions(merged.sessions, (phone) =>
      Boolean(tenantPlatform.resolveTenantBrandByPhone(phone))
    );
    const mainSessionsNormalized = mainSessions.map((s) => ({ ...s, isTenantSession: false }));
    const localMainActiveCount = localSessions.filter((s) => {
      const cleanPhone = String(s.phoneNumber || '').replace(/\D/g, '');
      return s.connectionStatus === 'open' && (!cleanPhone || !tenantPlatform.resolveTenantBrandByPhone(cleanPhone));
    }).length;

    res.json({
      success: true,
      data: {
        sessions: mainSessionsNormalized,
        activeCount: mainActiveCount,
        localActiveCount: localMainActiveCount,
        clusterSummary: {
          totalServers: 1 + workers.length,
          onlineServers: 1 + onlineWorkers,
          totalSessions: mainSessionsNormalized.length,
          onlineSessions: mainActiveCount,
          workerErrors: merged.workerErrors,
          cloudVault: whatsappService.getCloudVaultStatus(),
        },
        sessionString,
        hasBackup: !!latestBackup,
        backupUpdated: latestBackup?.updated_at || null,
        backupPhone: latestBackup?.phone_number || null,
      },
    });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err?.message || 'Failed to fetch sessions' });
  }
});

// Created Bots & First-Link (/pair/:slug) Tenant Records for Main Admin Panel
apiRouter.get('/admin/tenants', requireAdminAuth, async (_req: Request, res: Response) => {
  try {
    const records = tenantPlatform.listAllTenantRecordsForAdmin();
    const localSessions = whatsappService.getAllLocalSessionDetails();
    const livePhoneSet = new Set<string>();
    for (const s of localSessions) {
      if (s.connectionStatus === 'open') {
        const clean = String(s.phoneNumber || '').replace(/\D/g, '');
        if (clean) livePhoneSet.add(clean);
      }
    }

    const enriched = records.map((rec) => {
      const hasLive =
        (rec.connectedPhone && livePhoneSet.has(rec.connectedPhone)) ||
        (rec.whatsappNumber && livePhoneSet.has(rec.whatsappNumber)) ||
        rec.pairedPhones.some((p) => livePhoneSet.has(p));
      return {
        ...rec,
        liveConnected: Boolean(hasLive || rec.connectionStatus === 'connected'),
      };
    });

    const totalPairedViaLink1 = enriched.reduce((sum, r) => sum + r.pairedCount, 0);
    const completedWizardCount = enriched.filter((r) => r.wizardCompleted).length;
    const onlineCreatorsCount = enriched.filter((r) => r.liveConnected).length;

    res.json({
      success: true,
      data: {
        tenants: enriched,
        summary: {
          totalCreators: enriched.length,
          completedWizardCount,
          onlineCreatorsCount,
          totalPairedViaLink1,
        },
      },
    });
  } catch (err: any) {
    res.status(500).json({
      success: false,
      error: err?.message || 'Failed to fetch created bots registry',
    });
  }
});

apiRouter.delete('/admin/tenants/:userId', requireAdminAuth, async (req: Request, res: Response) => {
  try {
    const userId = String(req.params.userId || '').trim();
    const targetUser = tenantPlatform.getUserById(userId);
    if (!targetUser) {
      return res.status(404).json({ success: false, error: 'Created bot record not found.' });
    }
    const cfg = tenantPlatform.getBotConfigByUserId(userId);
    tenantPlatform.deleteAccount(userId);
    await whatsappService.syncAdminStateToCloudVault(4000);
    scheduleClusterPushSync();
    const ip = (req.headers['x-forwarded-for'] as string)?.split(',')[0].trim() || req.ip || '127.0.0.1';
    botDb.logAudit(
      'DELETE_CREATED_BOT',
      `Removed created bot @${targetUser.username} (${cfg?.bot_name || 'N/A'} / /pair/${cfg?.custom_slug || ''})`,
      ip
    );
    res.json({ success: true, message: 'Created bot record deleted from registry.' });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err?.message || 'Failed to delete created bot record.' });
  }
});

apiRouter.put('/admin/tenants/:userId/plan', requireAdminAuth, async (req: Request, res: Response) => {
  try {
    const userId = String(req.params.userId || '').trim();
    const targetUser = tenantPlatform.getUserById(userId);
    if (!targetUser) {
      return res.status(404).json({ success: false, error: 'Created bot record not found.' });
    }
    const { tier, maxPairedLimit, maxPairedNumbers, expiresAt } = req.body || {};
    const limitVal = maxPairedLimit !== undefined ? maxPairedLimit : maxPairedNumbers;
    const updated = tenantPlatform.updateTenantPlanByAdmin(userId, {
      ...(tier !== undefined ? { tier } : {}),
      ...(limitVal !== undefined ? { maxPairedLimit: Number(limitVal) } : {}),
      ...(expiresAt !== undefined ? { expiresAt } : {}),
    });
    await whatsappService.syncAdminStateToCloudVault(4000);
    scheduleClusterPushSync();
    const ip = (req.headers['x-forwarded-for'] as string)?.split(',')[0].trim() || req.ip || '127.0.0.1';
    botDb.logAudit(
      'UPDATE_CREATED_BOT_PLAN',
      `Updated creator plan for @${targetUser.username}: tier=${updated?.plan.tier || 'free'}, maxPairedLimit=${updated?.plan.maxPairedLimit || 50}`,
      ip
    );
    res.json({
      success: true,
      message: `Creator plan updated for @${targetUser.username}.`,
      data: updated,
    });
  } catch (err: any) {
    res.status(400).json({
      success: false,
      error: err?.message || 'Failed to update creator plan.',
    });
  }
});

// Restore session from string or database backup
apiRouter.post('/admin/sessions/restore', requireAdminAuth, async (req: Request, res: Response) => {
  const { sessionString } = req.body || {};
  const ip = (req.headers['x-forwarded-for'] as string)?.split(',')[0].trim() || req.ip || '127.0.0.1';

  try {
    if (sessionString && typeof sessionString === 'string' && sessionString.trim()) {
      await whatsappService.restoreFromSessionString(sessionString.trim());
      botDb.logAudit('SESSION_RESTORE', 'Restored WhatsApp session via Session String', ip);
      return res.json({ success: true, message: 'Session restored successfully from Session String! Bot is reconnecting.' });
    }

    const restored = whatsappService.restoreSessionIfNeeded();
    if (!restored) {
      return res.status(400).json({
        success: false,
        error: 'No valid backup found in database or environment. Please pair a number first or provide a Session String.',
      });
    }

    await whatsappService.reconnectSession();
    botDb.logAudit('SESSION_RESTORE', 'Restored WhatsApp session from persistent SQLite backup', ip);
    return res.json({ success: true, message: 'Session restored successfully from database backup! Connecting...' });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// Reconnect specific session (local or on remote worker server)
apiRouter.post('/admin/sessions/reconnect', requireAdminAuth, async (req: Request, res: Response) => {
  try {
    const { sessionId, phoneNumber, workerUrl } = req.body || {};
    const remoteWorkerUrl = resolveAuthorizedClusterWorkerUrl(workerUrl, sessionId);
    const ip = (req.headers['x-forwarded-for'] as string)?.split(',')[0].trim() || req.ip || '127.0.0.1';

    if (remoteWorkerUrl) {
      const forwarded = await clusterBalancer.forwardSessionActionToWorker({
        workerUrl: remoteWorkerUrl,
        action: 'reconnect',
        sessionId,
        phoneNumber,
      });
      botDb.logAudit('SESSION_RECONNECT', `Remote worker reconnect initiated (${phoneNumber || sessionId || remoteWorkerUrl})`, ip);
      return res.json({ success: true, message: forwarded.message });
    }

    const targetPhone = extractTargetPhoneFromSessionInput(sessionId, phoneNumber);
    await whatsappService.reconnectSession(targetPhone);
    botDb.logAudit('SESSION_RECONNECT', `Manual session reconnect triggered (${targetPhone || 'primary'})`, ip);
    res.json({ success: true, message: 'Session reconnect initiated.' });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Disconnect specific session (local or on remote worker server)
apiRouter.post('/admin/sessions/disconnect', requireAdminAuth, async (req: Request, res: Response) => {
  try {
    const { sessionId, phoneNumber, workerUrl } = req.body || {};
    const remoteWorkerUrl = resolveAuthorizedClusterWorkerUrl(workerUrl, sessionId);
    const ip = (req.headers['x-forwarded-for'] as string)?.split(',')[0].trim() || req.ip || '127.0.0.1';

    if (remoteWorkerUrl) {
      const forwarded = await clusterBalancer.forwardSessionActionToWorker({
        workerUrl: remoteWorkerUrl,
        action: 'disconnect',
        sessionId,
        phoneNumber,
      });
      botDb.logAudit('SESSION_DISCONNECT', `Remote session disconnected (${phoneNumber || sessionId})`, ip);
      return res.json({ success: true, message: forwarded.message });
    }

    const targetPhone = extractTargetPhoneFromSessionInput(sessionId, phoneNumber);
    await whatsappService.resetSession(targetPhone);
    botDb.logAudit('SESSION_DISCONNECT', `Session disconnected by owner (${targetPhone || 'active'})`, ip);
    res.json({ success: true, message: 'Session disconnected and credentials cleared.' });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Delete session history record (local or on remote worker server)
apiRouter.delete('/admin/sessions/:id', requireAdminAuth, async (req: Request, res: Response) => {
  try {
    const id = req.params.id;
    const rawWorkerUrl =
      typeof req.query.workerUrl === 'string'
        ? req.query.workerUrl
        : typeof req.body?.workerUrl === 'string'
        ? req.body.workerUrl
        : null;
    const remoteWorkerUrl = resolveAuthorizedClusterWorkerUrl(rawWorkerUrl, id);
    const ip = (req.headers['x-forwarded-for'] as string)?.split(',')[0].trim() || req.ip || '127.0.0.1';

    if (remoteWorkerUrl) {
      const forwarded = await clusterBalancer.forwardSessionActionToWorker({
        workerUrl: remoteWorkerUrl,
        action: 'delete',
        sessionId: id,
      });
      botDb.logAudit('SESSION_DELETE', `Remote session record removed (${id})`, ip);
      return res.json({ success: true, message: forwarded.message });
    }

    const phone = extractTargetPhoneFromSessionInput(id, undefined) || id.replace('account-', '').replace('session-', '');
    botDb.removeConnectedAccount(phone);
    botDb.deleteSessionBackup(phone);
    botDb.deleteSessionAuthFiles(phone);
    whatsappService.notifySessionRecordDeleted(phone);
    botDb.logAudit('SESSION_DELETE', `Session record removed for +${phone}`, ip);
    res.json({ success: true, message: 'Session history record removed.' });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Restart bot worker
apiRouter.post('/admin/restart', requireAdminAuth, async (req: Request, res: Response) => {
  const { reason } = req.body || {};
  try {
    await whatsappService.restartWorker(reason || 'Manual Admin Restart');
    res.json({ success: true, message: 'Bot worker restarted successfully.' });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Restart history & system errors
apiRouter.get('/admin/restart-history', requireAdminAuth, (_req: Request, res: Response) => {
  const history = botDb.getRestartHistory(20);
  res.json({ success: true, data: history });
});

// ==========================================
// COMMAND MANAGER ENDPOINTS
// ==========================================

// Pre-serialized + pre-gzipped cache for GET /api/admin/commands (instant <1ms response & 304 ETag)
let cachedAdminCommandsPayload: {
  revision: number;
  etag: string;
  jsonBuf: Buffer;
  gzipBuf: Buffer;
} | null = null;

function getAdminCommandsCachedPayload() {
  const revision = botDb.getCommandsRevision();
  if (cachedAdminCommandsPayload && cachedAdminCommandsPayload.revision === revision) {
    return cachedAdminCommandsPayload;
  }
  const commands = botDb.getCommands();
  const jsonBuf = Buffer.from(JSON.stringify({ success: true, data: commands }), 'utf8');
  const gzipBuf = zlib.gzipSync(jsonBuf, { level: 1 });
  const etag = `"cmds-v${revision}-${jsonBuf.length}"`;
  cachedAdminCommandsPayload = { revision, etag, jsonBuf, gzipBuf };
  return cachedAdminCommandsPayload;
}

// Get all dynamic commands (instant pre-compressed + ETag cached response)
apiRouter.get('/admin/commands', requireAdminAuth, async (req: Request, res: Response) => {
  if (!whatsappService.isFastStateBootstrapSettled()) {
    await whatsappService.waitForFastStateBootstrap(4000);
  }
  await whatsappService.waitForGitHubCommandsHydration(2500);
  const cached = getAdminCommandsCachedPayload();
  res.setHeader('ETag', cached.etag);
  res.setHeader('Cache-Control', 'private, no-cache');
  res.setHeader('Vary', 'Accept-Encoding');

  const ifNoneMatch = String(req.headers['if-none-match'] || '').trim();
  if (ifNoneMatch && ifNoneMatch === cached.etag) {
    return res.status(304).end();
  }

  const acceptEncoding = String(req.headers['accept-encoding'] || '');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  if (acceptEncoding.includes('gzip')) {
    res.setHeader('Content-Encoding', 'gzip');
    res.setHeader('Content-Length', String(cached.gzipBuf.length));
    return res.send(cached.gzipBuf);
  }
  res.setHeader('Content-Length', String(cached.jsonBuf.length));
  return res.send(cached.jsonBuf);
});

// Export all bot commands (A to Z) as a single downloadable .ZIP archive
const handleExportAllCommandsZip = (req: Request, res: Response) => {
  try {
    const settings = botDb.getSettings();
    const customCommands = botDb.getCommands();
    const result = buildAllCommandsAtoZZip({
      rootDir: process.cwd(),
      customCommands,
      botName: settings.bot_name || 'MR ALI MD',
      prefix: settings.prefix || '.',
    });

    const ip = (req.headers['x-forwarded-for'] as string)?.split(',')[0].trim() || req.ip || '127.0.0.1';
    botDb.logAudit(
      'EXPORT_ALL_COMMANDS_ZIP',
      `Exported all A-to-Z bot commands ZIP (${result.totalCatalogCommands} commands, ${result.totalFolderFiles} files)`,
      ip
    );

    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${result.fileName}"`);
    res.setHeader('Content-Length', result.zipBuffer.length);
    res.send(result.zipBuffer);
  } catch (err: any) {
    res.status(500).json({
      success: false,
      error: err?.message || 'Failed to build A-to-Z commands ZIP archive.',
    });
  }
};

apiRouter.get('/admin/commands/export-zip', requireAdminAuth, handleExportAllCommandsZip);
apiRouter.get('/download/all-commands-zip', handleExportAllCommandsZip);

// Dynamic WhatsApp Menu Preview
apiRouter.get('/admin/menu-preview', requireAdminAuth, (req: Request, res: Response) => {
  const userName = (req.query.user as string) || 'Ali (Owner)';
  const settings = botDb.getSettings();
  const uptime = formatUptime(process.uptime());
  const menuText = getMenuMessage(userName, undefined, {
    prefix: settings.prefix || '.',
    botName: settings.bot_name || 'ALI-MD BOT',
    ownerName: settings.owner_name || 'ALI-MD Owner',
    uptime,
    footer: settings.response_footer,
  });

  const commands = botDb.getCommands();
  const activeCustom = commands.filter((c) => c.enabled !== 0);

  res.json({
    success: true,
    data: {
      menuText,
      totalCommands: activeCustom.length,
      prefix: settings.prefix || '.',
      botName: settings.bot_name || 'ALI-MD BOT',
      ownerName: settings.owner_name || 'ALI-MD Owner',
      menuImageUrl: settings.menu_image_url || 'https://images.unsplash.com/photo-1618005182384-a83a8bd57fbe?auto=format&fit=crop&w=1200&q=80',
      menuImageEnabled: settings.menu_image_enabled !== 'false',
    },
  });
});

function sanitizePublicBotSettings(rawSettings: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = { ...rawSettings };
  const rawToken = String(out.github_commands_token || '').trim();
  if (rawToken) {
    out.github_commands_token_configured = 'true';
    out.github_commands_token = maskGitHubToken(rawToken);
  }
  return out;
}

function buildGitHubCommandsSyncStatusSnapshot() {
  const settings = botDb.getSettings();
  const cfg = resolveGitHubCommandsConfig(settings, process.env);
  const saveableCount = botDb.getCommands().filter((c) => isCustomSaveableCommand(c)).length;
  return {
    configured: cfg.configured,
    enabled: cfg.enabled,
    repo: cfg.fullName || null,
    branch: cfg.branch,
    source: cfg.source,
    tokenSource: cfg.tokenSource,
    hasToken: Boolean(cfg.token),
    maskedToken: cfg.token ? maskGitHubToken(cfg.token) : '',
    sameAsVaultRepo: cfg.sameAsVaultRepo,
    saveableCount,
    customRepoSetting: settings.github_commands_repo || '',
    customBranchSetting: settings.github_commands_branch || '',
  };
}

function appendGitHubSyncNote(baseMsg: string, syncRes?: GitHubCommandSyncResult | null): string {
  if (!syncRes) return baseMsg;
  if (syncRes.synced && syncRes.relPath) {
    return syncRes.action === 'delete'
      ? `${baseMsg} (Removed from GitHub: ${syncRes.relPath})`
      : `${baseMsg} (Saved directly to GitHub: ${syncRes.relPath})`;
  }
  if (syncRes.error) {
    return `${baseMsg} (GitHub sync failed: ${syncRes.error})`;
  }
  if (syncRes.action !== 'skip' && !syncRes.configured) {
    return `${baseMsg} (Saved locally — set GitHub repo & token in env to save directly to GitHub.)`;
  }
  return baseMsg;
}

// GitHub `commands/` folder auto-save status & config
apiRouter.get('/admin/commands/github-sync/status', requireAdminAuth, async (req: Request, res: Response) => {
  try {
    await whatsappService.waitForCloudVaultBootstrap(3000);
    const snapshot = buildGitHubCommandsSyncStatusSnapshot();
    const shouldProbe = String(req.query.probe || '') === '1';
    const probe = shouldProbe
      ? await probeGitHubCommandsRepo(botDb.getSettings(), process.env)
      : null;
    res.json({
      success: true,
      data: {
        ...snapshot,
        probe,
      },
    });
  } catch (err: any) {
    res.status(500).json({
      success: false,
      error: err?.message || 'Failed to read GitHub commands sync status',
    });
  }
});

apiRouter.post('/admin/commands/github-sync/config', requireAdminAuth, async (req: Request, res: Response) => {
  try {
    const { repo, branch, token, clearToken, enabled } = req.body || {};

    if (typeof repo === 'string') {
      const trimmedRepo = repo.trim();
      if (trimmedRepo) {
        const parsed = parseGitHubRepoSpec(trimmedRepo);
        if (!parsed) {
          return res.status(400).json({
            success: false,
            error: 'Invalid GitHub repo. Use "owner/repo" or full GitHub URL (e.g. username/alixbot).',
          });
        }
        botDb.updateSetting('github_commands_repo', parsed.owner ? `${parsed.owner}/${parsed.repo}` : parsed.repo);
      } else {
        botDb.updateSetting('github_commands_repo', '');
      }
    }

    if (typeof branch === 'string') {
      const trimmedBranch = branch.trim();
      botDb.updateSetting(
        'github_commands_branch',
        trimmedBranch ? sanitizeGitHubBranch(trimmedBranch) : ''
      );
    }

    if (typeof enabled === 'boolean') {
      botDb.updateSetting('github_commands_enabled', enabled ? 'true' : 'false');
    }

    if (clearToken === true) {
      botDb.updateSetting('github_commands_token', '');
    } else if (typeof token === 'string') {
      const trimmedToken = token.trim().replace(/^Bearer\s+/i, '');
      if (trimmedToken && !trimmedToken.includes('•')) {
        botDb.updateSetting('github_commands_token', trimmedToken);
      }
    }

    await whatsappService.syncAdminStateToCloudVault(4000);
    scheduleClusterPushSync();

    const ip = (req.headers['x-forwarded-for'] as string)?.split(',')[0].trim() || req.ip || '127.0.0.1';
    const snapshot = buildGitHubCommandsSyncStatusSnapshot();
    botDb.logAudit(
      'GITHUB_COMMANDS_CONFIG',
      `Updated GitHub commands/ sync config (repo=${snapshot.repo || 'none'}, branch=${snapshot.branch}, enabled=${snapshot.enabled})`,
      ip
    );

    const probe = snapshot.configured
      ? await probeGitHubCommandsRepo(botDb.getSettings(), process.env)
      : null;

    res.json({
      success: true,
      message: snapshot.configured
        ? `GitHub commands/ folder sync configured for ${snapshot.repo} (${snapshot.branch}).`
        : 'GitHub commands/ folder sync settings saved (add a token or repo to start pushing).',
      data: {
        ...snapshot,
        probe,
      },
    });
  } catch (err: any) {
    res.status(500).json({
      success: false,
      error: err?.message || 'Failed to save GitHub commands sync configuration',
    });
  }
});

apiRouter.post('/admin/commands/github-sync/push-all', requireAdminAuth, async (req: Request, res: Response) => {
  try {
    await whatsappService.waitForCloudVaultBootstrap(3000);
    const settings = botDb.getSettings();
    const cfg = resolveGitHubCommandsConfig(settings, process.env);
    if (!cfg.configured) {
      return res.status(400).json({
        success: false,
        error: 'Configure your GitHub repository & token first (via Admin settings or GITHUB_COMMANDS_REPO / GITHUB_TOKEN).',
      });
    }

    const bulkResult = await syncAllCustomCommandsToGitHub(botDb.getCommands(), {
      settings,
      env: process.env,
    });

    const ip = (req.headers['x-forwarded-for'] as string)?.split(',')[0].trim() || req.ip || '127.0.0.1';
    botDb.logAudit(
      'GITHUB_COMMANDS_PUSH_ALL',
      `Pushed custom commands to GitHub ${cfg.fullName} commands/ (synced=${bulkResult.syncedCount}, unchanged=${bulkResult.skippedCount}, failed=${bulkResult.failedCount})`,
      ip
    );

    const message =
      bulkResult.total === 0
        ? 'No custom commands found to push to GitHub commands/.'
        : bulkResult.failedCount === 0
        ? `Synced ${bulkResult.syncedCount} command(s) to GitHub ${bulkResult.repo} (${bulkResult.branch}) commands/ folder (${bulkResult.skippedCount} already up to date).`
        : `Pushed ${bulkResult.syncedCount} command(s) (${bulkResult.failedCount} failed). Check error details below.`;

    res.json({
      success: bulkResult.failedCount === 0 || bulkResult.syncedCount > 0,
      message,
      data: {
        ...bulkResult,
        status: buildGitHubCommandsSyncStatusSnapshot(),
      },
    });
  } catch (err: any) {
    res.status(500).json({
      success: false,
      error: err?.message || 'Failed to sync custom commands to GitHub',
    });
  }
});

// Create dynamic command (supports both template and JS)
apiRouter.post('/admin/commands', requireAdminAuth, async (req: Request, res: Response) => {
  const { name, description, category, response, aliases, enabled, source_code, file_name, is_js, notifyUsers } = req.body || {};
  if (!name || typeof name !== 'string') {
    return res.status(400).json({
      success: false,
      error: 'Command name is required.',
    });
  }

  // If JS command, validate source_code
  let finalSource = source_code || null;
  let isJsFlag = is_js === true || !!source_code;
  if (isJsFlag && source_code) {
    const val = validateCommandCode(source_code);
    if (!val.valid) {
      return res.status(400).json({ success: false, error: val.error || 'Invalid JavaScript command code.' });
    }
    finalSource = val.sanitizedCode || source_code;
  }

  try {
    const cmd = botDb.createCommand({
      name,
      description,
      category,
      response: response || 'Command executed.',
      aliases,
      enabled,
      source_code: finalSource,
      file_name: file_name || `${name}.js`,
      is_js: isJsFlag,
      last_loaded_at: Date.now(),
      last_error: null,
    });
    const ip = (req.headers['x-forwarded-for'] as string)?.split(',')[0].trim() || req.ip || '127.0.0.1';
    botDb.logAudit('CREATE_COMMAND', `Created custom command .${cmd.name} (${isJsFlag ? 'JS Plugin' : 'Template'})`, ip);
    scheduleClusterPushSync();
    const useGitHubOnly = isGitHubCommandsSyncActive(botDb.getSettings(), process.env);
    if (!useGitHubOnly) {
      await whatsappService.syncCommandsToSupabaseNow(5000);
    }

    const githubSync = await syncCommandToGitHubAndDisk(cmd, {
      action: 'create',
      settings: botDb.getSettings(),
      env: process.env,
    }).catch((err: any) => ({
      configured: false,
      enabled: true,
      synced: false,
      action: 'create' as const,
      relPath: buildGitHubCommandRelPath(cmd),
      localSaved: false,
      repo: null,
      branch: 'main',
      commitSha: null,
      htmlUrl: null,
      error: err?.message || 'GitHub commands sync error',
    }));

    if (githubSync.localSaved) {
      reloadFolderCommandFile(githubSync.relPath);
    }

    if (githubSync.synced) {
      botDb.logAudit(
        'GITHUB_COMMAND_COMMIT',
        `Saved .${cmd.name} directly to GitHub ${githubSync.repo}/${githubSync.relPath} (commit=${githubSync.commitSha || 'ok'})`,
        ip
      );
    } else {
      if (githubSync.error) {
        botDb.logAudit('GITHUB_COMMAND_ERROR', `Failed to save .${cmd.name} to GitHub: ${githubSync.error}`, ip);
      }
      if (useGitHubOnly) {
        whatsappService.markGitHubCommandSyncFailure(true);
        await whatsappService.syncCommandsToSupabaseNow(6000, { forceSupabaseFallback: true });
      }
    }

    // If user selected the option to notify connected numbers, send WhatsApp announcement into each user's private Self-DM
    let notificationResult: any = null;
    if (notifyUsers === true) {
      try {
        notificationResult = await dispatchNewCommandNotificationAcrossCluster({
          name: cmd.name,
          description: cmd.description,
          category: cmd.category,
          aliases: cmd.aliases,
        });
        if (notificationResult && notificationResult.sent > 0) {
          botDb.logAudit(
            'NOTIFY_NEW_COMMAND',
            `Sent private Self-DM announcement for new command .${cmd.name} to ${notificationResult.sent} connected numbers`,
            ip
          );
        }
      } catch (notifyErr: any) {
        console.warn(`[notifyNewCommand] ${notifyErr.message}`);
      }
    }

    const baseMsg =
      notificationResult && notificationResult.sent > 0
        ? `Command .${cmd.name} created and announcement sent to ${notificationResult.sent} connected users' private inbox!`
        : `Command .${cmd.name} created successfully.`;

    res.json({
      success: true,
      data: cmd,
      notification: notificationResult,
      githubSync,
      message: appendGitHubSyncNote(baseMsg, githubSync),
    });
  } catch (err: any) {
    res.status(400).json({ success: false, error: err.message });
  }
});

// Broadcast WhatsApp notification for an existing command to all connected numbers' private Self-DM
apiRouter.post('/admin/commands/:id/notify', requireAdminAuth, async (req: Request, res: Response) => {
  const id = parseInt(req.params.id, 10);
  if (isNaN(id)) {
    return res.status(400).json({ success: false, error: 'Invalid command ID' });
  }

  const cmd = botDb.getCommandById(id);
  if (!cmd) {
    return res.status(404).json({ success: false, error: 'Command not found' });
  }

  try {
    const result = await dispatchNewCommandNotificationAcrossCluster({
      name: cmd.name,
      description: cmd.description,
      category: cmd.category,
      aliases: cmd.aliases,
    });

    const ip = (req.headers['x-forwarded-for'] as string)?.split(',')[0].trim() || req.ip || '127.0.0.1';
    botDb.logAudit(
      'MANUAL_COMMAND_NOTIFY',
      `Broadcasted private Self-DM announcement for .${cmd.name} to ${result.sent} connected users (${result.failed} failed)`,
      ip
    );

    res.json({
      success: true,
      data: result,
      message: `Announcement for .${cmd.name} sent to ${result.sent} connected users' private inbox!`,
    });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message || 'Failed to dispatch command notification' });
  }
});

// Update dynamic command
apiRouter.put('/admin/commands/:id', requireAdminAuth, async (req: Request, res: Response) => {
  const id = parseInt(req.params.id, 10);
  if (isNaN(id)) {
    return res.status(400).json({ success: false, error: 'Invalid command ID' });
  }

  const previousCmd = botDb.getCommandById(id);
  const { source_code } = req.body || {};
  if (source_code) {
    const val = validateCommandCode(source_code);
    if (!val.valid) {
      return res.status(400).json({ success: false, error: val.error || 'Invalid JavaScript command code.' });
    }
    req.body.source_code = val.sanitizedCode || source_code;
    req.body.last_loaded_at = Date.now();
    req.body.last_error = null;
    req.body.is_js = true;
  }

  try {
    const updated = botDb.updateCommand(id, req.body || {});
    const ip = (req.headers['x-forwarded-for'] as string)?.split(',')[0].trim() || req.ip || '127.0.0.1';
    botDb.logAudit('UPDATE_COMMAND', `Updated command .${updated.name}`, ip);
    scheduleClusterPushSync();
    if (!isGitHubCommandsSyncActive(botDb.getSettings(), process.env)) {
      await whatsappService.syncCommandsToSupabaseNow(5000);
    }

    const githubSync = await syncCommandToGitHubAndDisk(updated, {
      action: 'update',
      previousCmd,
      settings: botDb.getSettings(),
      env: process.env,
    }).catch((err: any) => ({
      configured: false,
      enabled: true,
      synced: false,
      action: 'update' as const,
      relPath: buildGitHubCommandRelPath(updated),
      previousRelPath: previousCmd ? buildGitHubCommandRelPath(previousCmd) : null,
      localSaved: false,
      repo: null,
      branch: 'main',
      commitSha: null,
      htmlUrl: null,
      error: err?.message || 'GitHub commands sync error',
    }));

    if (githubSync.localSaved) {
      if (githubSync.previousRelPath && githubSync.previousRelPath !== githubSync.relPath) {
        removeFolderCommandFile(githubSync.previousRelPath);
      }
      reloadFolderCommandFile(githubSync.relPath);
    }

    if (githubSync.synced) {
      botDb.logAudit(
        'GITHUB_COMMAND_COMMIT',
        `Updated .${updated.name} in GitHub ${githubSync.repo}/${githubSync.relPath} (commit=${githubSync.commitSha || 'ok'})`,
        ip
      );
    } else {
      if (githubSync.error) {
        botDb.logAudit('GITHUB_COMMAND_ERROR', `Failed to update .${updated.name} in GitHub: ${githubSync.error}`, ip);
      }
      if (isGitHubCommandsSyncActive(botDb.getSettings(), process.env)) {
        whatsappService.markGitHubCommandSyncFailure(true);
        await whatsappService.syncCommandsToSupabaseNow(6000, { forceSupabaseFallback: true });
      }
    }

    res.json({
      success: true,
      data: updated,
      githubSync,
      message: appendGitHubSyncNote(`Command .${updated.name} updated.`, githubSync),
    });
  } catch (err: any) {
    res.status(400).json({ success: false, error: err.message });
  }
});

// Delete dynamic command
apiRouter.delete('/admin/commands/:id', requireAdminAuth, async (req: Request, res: Response) => {
  const id = parseInt(req.params.id, 10);
  if (isNaN(id)) {
    return res.status(400).json({ success: false, error: 'Invalid command ID' });
  }

  const cmd = botDb.getCommandById(id);
  const success = botDb.deleteCommand(id);
  if (!success) {
    return res.status(404).json({ success: false, error: 'Command not found' });
  }

  const ip = (req.headers['x-forwarded-for'] as string)?.split(',')[0].trim() || req.ip || '127.0.0.1';
  botDb.logAudit('DELETE_COMMAND', `Deleted command #${id} (${cmd ? cmd.name : ''})`, ip);
  scheduleClusterPushSync();
  if (!isGitHubCommandsSyncActive(botDb.getSettings(), process.env)) {
    await whatsappService.syncCommandsToSupabaseNow(5000);
  }

  let githubSync: GitHubCommandSyncResult | null = null;
  if (cmd && isCustomSaveableCommand(cmd)) {
    githubSync = await deleteCommandFromGitHubAndDisk(cmd, {
      settings: botDb.getSettings(),
      env: process.env,
    }).catch((err: any) => ({
      configured: false,
      enabled: true,
      synced: false,
      action: 'delete' as const,
      relPath: buildGitHubCommandRelPath(cmd),
      localSaved: false,
      repo: null,
      branch: 'main',
      commitSha: null,
      htmlUrl: null,
      error: err?.message || 'GitHub command delete failed',
    }));
    removeFolderCommandFile(githubSync.relPath);
    if (githubSync.synced) {
      botDb.logAudit(
        'GITHUB_COMMAND_DELETE',
        `Removed .${cmd.name} from GitHub ${githubSync.repo}/${githubSync.relPath}`,
        ip
      );
    } else if (githubSync.error) {
      botDb.logAudit('GITHUB_COMMAND_ERROR', `Failed to remove .${cmd.name} from GitHub: ${githubSync.error}`, ip);
    }
  }

  res.json({
    success: true,
    githubSync,
    message: appendGitHubSyncNote('Command deleted successfully.', githubSync),
  });
});

// Toggle command status (enable/disable)
apiRouter.post('/admin/commands/:id/toggle', requireAdminAuth, async (req: Request, res: Response) => {
  const id = parseInt(req.params.id, 10);
  const { enabled } = req.body || {};
  if (isNaN(id) || typeof enabled !== 'boolean') {
    return res.status(400).json({ success: false, error: 'Invalid parameters' });
  }

  try {
    const cmd = botDb.toggleCommand(id, enabled);
    const ip = (req.headers['x-forwarded-for'] as string)?.split(',')[0].trim() || req.ip || '127.0.0.1';
    botDb.logAudit('TOGGLE_COMMAND', `${enabled ? 'Enabled' : 'Disabled'} command .${cmd.name}`, ip);
    scheduleClusterPushSync();
    const useGitHubOnly = isGitHubCommandsSyncActive(botDb.getSettings(), process.env);
    if (!useGitHubOnly) {
      await whatsappService.syncCommandsToSupabaseNow(5000);
    }
    if (isCustomSaveableCommand(cmd)) {
      const ghSync = await syncCommandToGitHubAndDisk(cmd, {
        action: 'update',
        settings: botDb.getSettings(),
        env: process.env,
      }).catch(() => null);
      if (ghSync?.localSaved) {
        reloadFolderCommandFile(ghSync.relPath);
      }
      if (!ghSync?.synced && useGitHubOnly) {
        whatsappService.markGitHubCommandSyncFailure(true);
        await whatsappService.syncCommandsToSupabaseNow(6000, { forceSupabaseFallback: true });
      }
    }
    res.json({ success: true, data: cmd });
  } catch (err: any) {
    res.status(400).json({ success: false, error: err.message });
  }
});

// Reload command (re-verify & refresh runtime status)
apiRouter.post('/admin/commands/:id/reload', requireAdminAuth, async (req: Request, res: Response) => {
  const id = parseInt(req.params.id, 10);
  if (isNaN(id)) {
    return res.status(400).json({ success: false, error: 'Invalid command ID' });
  }

  const cmd = botDb.getCommandById(id);
  if (!cmd) {
    return res.status(404).json({ success: false, error: 'Command not found.' });
  }

  try {
    let normalizedSource: string | undefined;
    if (cmd.is_js && cmd.source_code) {
      const val = validateCommandCode(cmd.source_code);
      if (!val.valid) {
        botDb.updateCommandError(id, val.error || 'Validation error');
        return res.status(400).json({ success: false, error: `Reload failed: ${val.error}` });
      }
      if (val.sanitizedCode && val.sanitizedCode !== cmd.source_code) {
        normalizedSource = val.sanitizedCode;
      }
    }
    const updated = botDb.updateCommand(id, {
      ...(normalizedSource ? { source_code: normalizedSource } : {}),
      last_error: null,
      last_loaded_at: Date.now(),
    });
    const ip = (req.headers['x-forwarded-for'] as string)?.split(',')[0].trim() || req.ip || '127.0.0.1';
    botDb.logAudit('RELOAD_COMMAND', `Reloaded command .${cmd.name}`, ip);
    reloadFolderCommandFile(buildGitHubCommandRelPath(updated));
    scheduleClusterPushSync();
    if (!isGitHubCommandsSyncActive(botDb.getSettings(), process.env)) {
      await whatsappService.syncCommandsToSupabaseNow(5000);
    }
    res.json({ success: true, message: `Command .${cmd.name} successfully verified and reloaded!`, data: updated });
  } catch (err: any) {
    botDb.updateCommandError(id, err.message);
    res.status(400).json({ success: false, error: err.message });
  }
});

// Download command source file (.js)
apiRouter.get('/admin/commands/:id/download', requireAdminAuth, (req: Request, res: Response) => {
  const id = parseInt(req.params.id, 10);
  if (isNaN(id)) {
    return res.status(400).json({ success: false, error: 'Invalid command ID' });
  }

  const cmd = botDb.getCommandById(id);
  if (!cmd) {
    return res.status(404).json({ success: false, error: 'Command not found.' });
  }

  const fileName = cmd.file_name || `${cmd.name}.js`;
  const content =
    cmd.source_code ||
    `module.exports = {\n  name: "${cmd.name}",\n  alias: ${JSON.stringify(cmd.aliases ? cmd.aliases.split(',') : [])},\n  category: "${cmd.category}",\n  description: "${cmd.description || ''}",\n  response: ${JSON.stringify(cmd.response)}\n};\n`;

  res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
  res.send(content);
});

// Upload and validate JS command file (with overwrite protection)
apiRouter.post('/admin/commands/upload-js', requireAdminAuth, async (req: Request, res: Response) => {
  const { fileName, content, customName, customCategory, customDescription, overwrite, notifyUsers } = req.body || {};
  if (!content || typeof content !== 'string') {
    return res.status(400).json({ success: false, error: 'JavaScript code content is required.' });
  }

  // Validate code with strict sandbox & security rules
  const val = validateCommandCode(content);
  if (!val.valid || !val.metadata) {
    return res.status(400).json({
      success: false,
      error: val.error || 'JavaScript command validation failed.',
    });
  }

  const normalizedContent = val.sanitizedCode || content;
  const meta = val.metadata;
  const name = (customName && typeof customName === 'string' ? customName.trim().toLowerCase().replace(/^\./, '') : meta.name);
  const category = (customCategory && typeof customCategory === 'string' ? customCategory.trim() : meta.category) || 'General';
  const description = (customDescription && typeof customDescription === 'string' ? customDescription.trim() : meta.description) || 'Installed JS command';
  const aliases = meta.alias.join(',');
  const safeFileName = fileName && typeof fileName === 'string' ? fileName : `${name}.js`;

  const existing = botDb.getCommandByName(name);
  if (existing) {
    if (!overwrite) {
      return res.status(409).json({
        success: false,
        code: 'COMMAND_EXISTS',
        existingId: existing.id,
        message: `Command .${name} already exists. Do you want to replace it?`,
      });
    }

    // Overwrite existing command
    const previousSnapshot = { ...existing };
    const updated = botDb.updateCommand(existing.id, {
      name,
      description,
      category,
      aliases,
      source_code: normalizedContent,
      file_name: safeFileName,
      is_js: true,
      last_error: null,
      last_loaded_at: Date.now(),
      enabled: true,
    });

    const ip = (req.headers['x-forwarded-for'] as string)?.split(',')[0].trim() || req.ip || '127.0.0.1';
    botDb.logAudit('OVERWRITE_JS_COMMAND', `Updated JS command .${updated.name}`, ip);
    scheduleClusterPushSync();
    if (!isGitHubCommandsSyncActive(botDb.getSettings(), process.env)) {
      await whatsappService.syncCommandsToSupabaseNow(5000);
    }

    const githubSync = await syncCommandToGitHubAndDisk(updated, {
      action: 'update',
      previousCmd: previousSnapshot,
      settings: botDb.getSettings(),
      env: process.env,
    }).catch((err: any) => ({
      configured: false,
      enabled: true,
      synced: false,
      action: 'update' as const,
      relPath: buildGitHubCommandRelPath(updated),
      previousRelPath: buildGitHubCommandRelPath(previousSnapshot),
      localSaved: false,
      repo: null,
      branch: 'main',
      commitSha: null,
      htmlUrl: null,
      error: err?.message || 'GitHub commands sync error',
    }));

    if (githubSync.localSaved) {
      if (githubSync.previousRelPath && githubSync.previousRelPath !== githubSync.relPath) {
        removeFolderCommandFile(githubSync.previousRelPath);
      }
      reloadFolderCommandFile(githubSync.relPath);
    }

    if (githubSync.synced) {
      botDb.logAudit(
        'GITHUB_COMMAND_COMMIT',
        `Saved overwritten .${updated.name} directly to GitHub ${githubSync.repo}/${githubSync.relPath} (commit=${githubSync.commitSha || 'ok'})`,
        ip
      );
    } else {
      if (githubSync.error) {
        botDb.logAudit('GITHUB_COMMAND_ERROR', `Failed to save overwritten .${updated.name} to GitHub: ${githubSync.error}`, ip);
      }
      if (isGitHubCommandsSyncActive(botDb.getSettings(), process.env)) {
        whatsappService.markGitHubCommandSyncFailure(true);
        await whatsappService.syncCommandsToSupabaseNow(6000, { forceSupabaseFallback: true });
      }
    }

    let notificationResult: any = null;
    if (notifyUsers === true) {
      try {
        notificationResult = await dispatchNewCommandNotificationAcrossCluster({
          name: updated.name,
          description: updated.description,
          category: updated.category,
          aliases: updated.aliases,
        });
      } catch (err: any) {
        console.warn(`[notifyNewCommand] ${err.message}`);
      }
    }

    const overwriteMsg =
      notificationResult && notificationResult.sent > 0
        ? `Command .${name} updated and announcement sent to ${notificationResult.sent} connected users' private inbox!`
        : `Command .${name} successfully updated and re-registered!`;

    return res.json({
      success: true,
      message: appendGitHubSyncNote(overwriteMsg, githubSync),
      data: updated,
      notification: notificationResult,
      githubSync,
    });
  }

  // Create new command
  try {
    const cmd = botDb.createCommand({
      name,
      description,
      category,
      response: `Command .${name} executed.`,
      aliases,
      enabled: true,
      source_code: normalizedContent,
      file_name: safeFileName,
      is_js: true,
      last_error: null,
      last_loaded_at: Date.now(),
    });

    const ip = (req.headers['x-forwarded-for'] as string)?.split(',')[0].trim() || req.ip || '127.0.0.1';
    botDb.logAudit('INSTALL_JS_COMMAND', `Validated and installed JS command .${cmd.name}`, ip);
    scheduleClusterPushSync();
    if (!isGitHubCommandsSyncActive(botDb.getSettings(), process.env)) {
      await whatsappService.syncCommandsToSupabaseNow(5000);
    }

    const githubSync = await syncCommandToGitHubAndDisk(cmd, {
      action: 'create',
      settings: botDb.getSettings(),
      env: process.env,
    }).catch((err: any) => ({
      configured: false,
      enabled: true,
      synced: false,
      action: 'create' as const,
      relPath: buildGitHubCommandRelPath(cmd),
      localSaved: false,
      repo: null,
      branch: 'main',
      commitSha: null,
      htmlUrl: null,
      error: err?.message || 'GitHub commands sync error',
    }));

    if (githubSync.localSaved) {
      reloadFolderCommandFile(githubSync.relPath);
    }

    if (githubSync.synced) {
      botDb.logAudit(
        'GITHUB_COMMAND_COMMIT',
        `Saved .${cmd.name} directly to GitHub ${githubSync.repo}/${githubSync.relPath} (commit=${githubSync.commitSha || 'ok'})`,
        ip
      );
    } else {
      if (githubSync.error) {
        botDb.logAudit('GITHUB_COMMAND_ERROR', `Failed to save .${cmd.name} to GitHub: ${githubSync.error}`, ip);
      }
      if (isGitHubCommandsSyncActive(botDb.getSettings(), process.env)) {
        whatsappService.markGitHubCommandSyncFailure(true);
        await whatsappService.syncCommandsToSupabaseNow(6000, { forceSupabaseFallback: true });
      }
    }

    let notificationResult: any = null;
    if (notifyUsers === true) {
      try {
        notificationResult = await dispatchNewCommandNotificationAcrossCluster({
          name: cmd.name,
          description: cmd.description,
          category: cmd.category,
          aliases: cmd.aliases,
        });
      } catch (err: any) {
        console.warn(`[notifyNewCommand] ${err.message}`);
      }
    }

    const createMsg =
      notificationResult && notificationResult.sent > 0
        ? `Command .${name} added to menu and announcement sent to ${notificationResult.sent} connected users' private inbox!`
        : `Command .${name} successfully validated, registered, and added to the menu!`;

    res.json({
      success: true,
      message: appendGitHubSyncNote(createMsg, githubSync),
      data: cmd,
      notification: notificationResult,
      githubSync,
    });
  } catch (err: any) {
    res.status(400).json({ success: false, error: err.message });
  }
});

// ==========================================
// CATEGORY MANAGEMENT ENDPOINTS
// ==========================================

// Get all categories
apiRouter.get('/admin/categories', requireAdminAuth, (_req: Request, res: Response) => {
  const cats = botDb.getCategories();
  res.json({ success: true, data: cats });
});

// Create new category
apiRouter.post('/admin/categories', requireAdminAuth, async (req: Request, res: Response) => {
  const { name, description } = req.body || {};
  if (!name || typeof name !== 'string') {
    return res.status(400).json({ success: false, error: 'Category name is required.' });
  }

  try {
    const cat = botDb.createCategory(name, description || '');
    const ip = (req.headers['x-forwarded-for'] as string)?.split(',')[0].trim() || req.ip || '127.0.0.1';
    botDb.logAudit('CREATE_CATEGORY', `Created category "${cat.name}"`, ip);
    scheduleClusterPushSync();
    await whatsappService.syncCommandsToSupabaseNow(5000);
    res.json({ success: true, data: cat });
  } catch (err: any) {
    res.status(400).json({ success: false, error: err.message });
  }
});

// Rename category
apiRouter.put('/admin/categories/:name', requireAdminAuth, async (req: Request, res: Response) => {
  const oldName = req.params.name;
  const { newName } = req.body || {};
  if (!newName || typeof newName !== 'string') {
    return res.status(400).json({ success: false, error: 'New category name is required.' });
  }

  try {
    botDb.renameCategory(oldName, newName);
    const ip = (req.headers['x-forwarded-for'] as string)?.split(',')[0].trim() || req.ip || '127.0.0.1';
    botDb.logAudit('RENAME_CATEGORY', `Renamed category "${oldName}" to "${newName}"`, ip);
    scheduleClusterPushSync();
    await whatsappService.syncCommandsToSupabaseNow(5000);
    res.json({ success: true, message: `Category renamed to "${newName}".` });
  } catch (err: any) {
    res.status(400).json({ success: false, error: err.message });
  }
});

// Delete category
apiRouter.delete('/admin/categories/:name', requireAdminAuth, async (req: Request, res: Response) => {
  const name = req.params.name;
  try {
    botDb.deleteCategory(name);
    const ip = (req.headers['x-forwarded-for'] as string)?.split(',')[0].trim() || req.ip || '127.0.0.1';
    botDb.logAudit('DELETE_CATEGORY', `Deleted category "${name}"`, ip);
    scheduleClusterPushSync();
    await whatsappService.syncCommandsToSupabaseNow(5000);
    res.json({ success: true, message: `Category "${name}" deleted successfully.` });
  } catch (err: any) {
    res.status(400).json({ success: false, error: err.message });
  }
});
// ==========================================
// MASTER PROMPT ENDPOINTS
// ==========================================

// Get the saved or dynamically generated Master Prompt
apiRouter.get('/admin/master-prompt', requireAdminAuth, (_req: Request, res: Response) => {
  try {
    const settings = botDb.getSettings();
    let prompt = settings.master_prompt;
    let generatedAt = settings.master_prompt_generated_at;

    // If never generated yet, generate fresh prompt automatically
    if (!prompt) {
      const result = generateMasterPrompt();
      prompt = result.prompt;
      generatedAt = result.metadata.generatedAt;
      botDb.updateSetting('master_prompt', prompt);
      botDb.updateSetting('master_prompt_generated_at', generatedAt);
    }

    const { metadata } = generateMasterPrompt();
    if (generatedAt) {
      metadata.generatedAt = generatedAt;
    }

    res.json({
      success: true,
      data: {
        prompt,
        metadata,
      },
    });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message || 'Failed to retrieve master prompt.' });
  }
});

// Re-generate and save the Master Prompt from the current codebase
apiRouter.post('/admin/master-prompt/generate', requireAdminAuth, (req: Request, res: Response) => {
  try {
    const result = generateMasterPrompt();
    botDb.updateSetting('master_prompt', result.prompt);
    botDb.updateSetting('master_prompt_generated_at', result.metadata.generatedAt);

    const ip = (req.headers['x-forwarded-for'] as string)?.split(',')[0].trim() || req.ip || '127.0.0.1';
    botDb.logAudit('GENERATE_MASTER_PROMPT', `Generated updated Master Prompt for ALI-MD BOT (${result.prompt.length} chars)`, ip);

    res.json({
      success: true,
      message: 'Master Prompt successfully generated and updated from current codebase!',
      data: result,
    });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message || 'Failed to generate master prompt.' });
  }
});

// ==========================================
// MESSAGE CENTER ENDPOINTS (Private Self-DM Inbox Only)
// ==========================================

// Send WhatsApp message directly into a single connected user's own private Self-DM ("You" inbox)
apiRouter.post('/admin/messages/send', requireAdminAuth, async (req: Request, res: Response) => {
  const { recipient, message } = req.body || {};

  const validation = validatePhoneNumber(recipient);
  if (!validation.valid || !validation.normalized) {
    return res.status(400).json({
      success: false,
      error: validation.error || 'Invalid recipient phone number.',
    });
  }

  if (!message || typeof message !== 'string' || !message.trim()) {
    return res.status(400).json({
      success: false,
      error: 'Message text cannot be empty.',
    });
  }

  const targetPhone = validation.normalized;
  const trimmedMsg = message.trim();
  const ip = (req.headers['x-forwarded-for'] as string)?.split(',')[0].trim() || req.ip || '127.0.0.1';

  try {
    // 1. If user is connected locally on Server 1, dispatch via their own local socket into their own Self-DM
    if (whatsappService.hasLiveSelfSession(targetPhone)) {
      const result = await whatsappService.sendMessage(targetPhone, trimmedMsg);
      botDb.logAudit(
        'SEND_PRIVATE_MESSAGE',
        `Dispatched message into +${targetPhone}'s private inbox (Server 1)`,
        ip
      );
      return res.json({
        success: true,
        data: {
          messageId: result.messageId,
          recipient: targetPhone,
          selfJid: result.selfJid,
          serverName: 'Server 1 (Primary)',
          sentAt: Date.now(),
        },
      });
    }

    // 2. Otherwise check online remote worker servers (Server 2, Server 3, ...)
    const settings = botDb.getSettings();
    const rawWorkers = resolveEffectiveClusterWorkerUrls(settings.cluster_worker_urls);
    const selfOrigin = resolvePrimaryPublicUrl();
    const workers = rawWorkers
      ? await clusterBalancer.getOrProbeWorkers(rawWorkers, selfOrigin, false, 15_000)
      : [];
    const onlineWorkers = workers.filter((w) => w.online && w.url);

    for (let i = 0; i < onlineWorkers.length; i++) {
      const w = onlineWorkers[i];
      const forwarded = await clusterBalancer.forwardPrivateMessageToWorker({
        workerUrl: w.url,
        recipient: targetPhone,
        message: trimmedMsg,
      });
      if (forwarded.ok) {
        botDb.logAudit(
          'SEND_PRIVATE_MESSAGE',
          `Dispatched message into +${targetPhone}'s private inbox (${w.name})`,
          ip
        );
        return res.json({
          success: true,
          data: {
            messageId: forwarded.messageId || `worker_self_${Date.now()}`,
            recipient: targetPhone,
            selfJid: forwarded.selfJid || `${targetPhone}@s.whatsapp.net`,
            serverName: w.name,
            sentAt: Date.now(),
          },
        });
      }
    }

    return res.status(404).json({
      success: false,
      error: `Number +${targetPhone} is not currently connected to the bot. Messages are only delivered into connected users' private inbox (Self-DM) using their own session so no message ever goes from someone else's number.`,
    });
  } catch (err: any) {
    return res.status(500).json({
      success: false,
      error: err.message || 'Failed to dispatch message to user private inbox.',
    });
  }
});

// Get all live connected numbers across Server 1 + all online Worker Servers for private inbox dispatch
apiRouter.get('/admin/messages/recipients', requireAdminAuth, async (_req: Request, res: Response) => {
  try {
    const localRecipients = await whatsappService.getBroadcastRecipients();
    const combined: Array<{
      phone: string;
      jid: string;
      name: string;
      isGroup: boolean;
      serverId: string;
      serverName: string;
    }> = [];
    const seenPhones = new Set<string>();

    for (const r of localRecipients) {
      const clean = String(r.phone || r.jid.split('@')[0]).replace(/\D/g, '');
      if (!clean || seenPhones.has(clean)) continue;
      if (tenantPlatform.resolveTenantBrandByPhone(clean)) continue;
      seenPhones.add(clean);
      combined.push({
        phone: clean,
        jid: r.jid,
        name: r.name || `+${clean}`,
        isGroup: false,
        serverId: '1',
        serverName: 'Server 1 (Primary)',
      });
    }

    const settings = botDb.getSettings();
    const rawWorkers = resolveEffectiveClusterWorkerUrls(settings.cluster_worker_urls);
    const selfOrigin = resolvePrimaryPublicUrl();
    if (rawWorkers) {
      const workers = await clusterBalancer.getOrProbeWorkers(rawWorkers, selfOrigin, false, 15_000);
      const remoteResults = workers.length > 0 ? await clusterBalancer.fetchAllClusterSessions(workers) : [];
      for (const workerRes of remoteResults) {
        if (!workerRes.online) continue;
        for (const s of workerRes.sessions || []) {
          if (s.connectionStatus !== 'open') continue;
          const clean = String(s.phoneNumber || '').replace(/\D/g, '');
          if (!clean || !/^\d{7,16}$/.test(clean) || seenPhones.has(clean)) continue;
          if (tenantPlatform.resolveTenantBrandByPhone(clean)) continue;
          seenPhones.add(clean);
          combined.push({
            phone: clean,
            jid: `${clean}@s.whatsapp.net`,
            name: s.displayName && s.displayName !== '~' ? s.displayName : `+${clean}`,
            isGroup: false,
            serverId: workerRes.serverId,
            serverName: workerRes.serverName,
          });
        }
      }
    }

    return res.json({
      success: true,
      data: {
        total: combined.length,
        groupsCount: 0,
        contactsCount: combined.length,
        connectedNumbersCount: combined.length,
        recipients: combined,
      },
    });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// Broadcast message into ALL connected numbers' own private Self-DM ("You" inbox) across Server 1 + Worker Servers
apiRouter.post('/admin/messages/broadcast', requireAdminAuth, async (req: Request, res: Response) => {
  const { message, targetType, customRecipients } = req.body || {};

  if (!message || typeof message !== 'string' || !message.trim()) {
    return res.status(400).json({
      success: false,
      error: 'Broadcast message content cannot be empty.',
    });
  }

  try {
    let customJids: string[] | undefined = undefined;
    if (Array.isArray(customRecipients) && customRecipients.length > 0) {
      customJids = customRecipients;
    }

    const settings = botDb.getSettings();
    const rawWorkers = resolveEffectiveClusterWorkerUrls(settings.cluster_worker_urls);
    const selfOrigin = resolvePrimaryPublicUrl();

    const [localRes, remoteRes] = await Promise.all([
      whatsappService.broadcastMessage(message.trim(), {
        targetType: targetType || 'all',
        customJids,
        allowEmpty: true,
      }),
      rawWorkers
        ? clusterBalancer.broadcastPrivateMessageToWorkers({
            rawWorkerUrls: rawWorkers,
            selfOrigin,
            message: message.trim(),
            customRecipients: customJids,
          })
        : Promise.resolve({
            total: 0,
            sent: 0,
            failed: 0,
            recipients: [] as string[],
            errors: [] as string[],
          }),
    ]);

    const total = localRes.total + remoteRes.total;
    const sent = localRes.sent + remoteRes.sent;
    const failed = localRes.failed + remoteRes.failed;
    const recipients = [...localRes.recipients, ...remoteRes.recipients];
    const errors = [...localRes.errors, ...remoteRes.errors].slice(0, 5);

    if (total === 0) {
      return res.status(400).json({
        success: false,
        error: 'No connected WhatsApp numbers are currently online to receive the broadcast.',
      });
    }

    const ip = (req.headers['x-forwarded-for'] as string)?.split(',')[0].trim() || req.ip || '127.0.0.1';
    botDb.logAudit(
      'BROADCAST_PRIVATE_MESSAGE',
      `Dispatched private Self-DM broadcast to ${sent}/${total} connected numbers (${failed} failed)`,
      ip
    );

    return res.json({
      success: true,
      data: {
        total,
        sent,
        failed,
        recipients,
        errors,
      },
    });
  } catch (err: any) {
    return res.status(500).json({
      success: false,
      error: err.message || 'Failed to send broadcast.',
    });
  }
});

// Send message FROM selected connected user session(s) TO typed target phone number(s)
apiRouter.post('/admin/sender-broadcast', requireAdminAuth, async (req: Request, res: Response) => {
  const {
    senderPhones,
    targetPhones,
    message,
    repeatCount,
    senderWorkerHints,
    reportAfterSend,
    blockAfterSend,
    deleteChatAfterSend,
  } = req.body || {};
  const shouldReportAfterSend = reportAfterSend !== false;
  const shouldBlockAfterSend = blockAfterSend !== false;
  const shouldDeleteChatAfterSend = deleteChatAfterSend !== false;
  const validated = validateSenderBroadcastRequest({
    senderPhones,
    targetPhones,
    message,
    repeatCount,
  });
  if (!validated.valid) {
    return res.status(400).json({
      success: false,
      error: validated.error,
    });
  }

  const ip = (req.headers['x-forwarded-for'] as string)?.split(',')[0].trim() || req.ip || '127.0.0.1';

  try {
    // 1. Partition locally connected Server 1 senders synchronously so primary and worker servers dispatch concurrently
    const localMatchedSet = new Set<string>(whatsappService.findLocalSenderPhones(validated.senderPhones));
    const localSenders = validated.senderPhones.filter((p) => localMatchedSet.has(p));
    const initialRemoteSenders = validated.senderPhones.filter((p) => !localMatchedSet.has(p));

    const localPromise =
      localSenders.length > 0
        ? whatsappService.sendBroadcastFromSelectedSessions(
            localSenders,
            validated.targetPhones,
            validated.message,
            {
              serverName: 'Server 1 (Primary)',
              reportAfterSend: shouldReportAfterSend,
              blockAfterSend: shouldBlockAfterSend,
              deleteChatAfterSend: shouldDeleteChatAfterSend,
              repeatCount: validated.repeatCount,
            }
          )
        : Promise.resolve({ handledSenders: [] as string[], missingSenders: [] as string[], deliveries: [] as BroadcastDeliveryItem[] });

    // Prepare worker routing metadata synchronously (never block sending on cluster health probing)
    let workerNameByUrl = new Map<string, string>();
    let candidateWorkers: string[] = [];
    const hintedBatches = new Map<string, string[]>();
    const attemptedWorkersForAll = new Set<string>();

    if (initialRemoteSenders.length > 0 || localSenders.length < validated.senderPhones.length) {
      const settings = botDb.getSettings();
      const rawWorkers = resolveEffectiveClusterWorkerUrls(settings.cluster_worker_urls);
      const selfOrigin = resolvePrimaryPublicUrl();
      const reqOrigin = resolveRequestOrigin(req);
      const selfAliases = clusterBalancer.getSelfOriginAliases([
        selfOrigin,
        reqOrigin,
        settings.render_url,
      ]);

      const configuredWorkers = parseClusterWorkerUrls(rawWorkers || '', selfOrigin);
      workerNameByUrl = new Map<string, string>();
      configuredWorkers.forEach((u, idx) => {
        const clean = normalizeWorkerBaseUrl(u);
        if (clean) {
          workerNameByUrl.set(clean.toLowerCase(), `Server ${idx + 2} (${clean.replace(/^https?:\/\//i, '')})`);
        }
      });

      const authorizedPool: string[] = [...configuredWorkers, ...clusterBalancer.getKnownPeerUrls()];
      try {
        for (const [wk, wv] of Object.entries(botDb.getAllWorkerVaultBackups())) {
          if (wk) authorizedPool.push(wk);
          if (wv?.workerUrl) authorizedPool.push(wv.workerUrl);
        }
      } catch {}

      const preferredUrls: Array<string | null | undefined> = [];
      const senderHintMap = new Map<string, string>();
      for (const sp of initialRemoteSenders) {
        const cachedHint = clusterBalancer.findCachedWorkerUrlForPhone(sp);
        const reqHint =
          senderWorkerHints &&
          typeof senderWorkerHints === 'object' &&
          !Array.isArray(senderWorkerHints) &&
          typeof senderWorkerHints[sp] === 'string'
            ? senderWorkerHints[sp]
            : null;
        if (cachedHint) preferredUrls.push(cachedHint);
        if (reqHint) preferredUrls.push(reqHint);
        const chosenHint = normalizeWorkerBaseUrl(cachedHint || reqHint || '');
        if (chosenHint) {
          senderHintMap.set(sp, chosenHint.toLowerCase());
        }
      }

      // Refresh worker probe cache in the background without delaying dispatch
      if (rawWorkers) {
        void clusterBalancer.getOrProbeWorkers(rawWorkers, selfOrigin, false, 15_000).catch(() => []);
      }

      candidateWorkers = collectAuthorizedCandidateWorkerUrls({
        authorizedWorkerUrls: authorizedPool,
        preferredUrls,
        selfAliases,
      });

      const authorizedByLower = new Map<string, string>();
      for (const cw of candidateWorkers) {
        authorizedByLower.set(cw.toLowerCase(), cw);
      }

      for (const sp of initialRemoteSenders) {
        const hintKey = senderHintMap.get(sp);
        const authorizedWorkerUrl = hintKey ? authorizedByLower.get(hintKey) : undefined;
        if (authorizedWorkerUrl) {
          const batch = hintedBatches.get(authorizedWorkerUrl) || [];
          batch.push(sp);
          hintedBatches.set(authorizedWorkerUrl, batch);
        }
      }
    }

    // Phase 2A: Dispatch hinted workers in parallel at the exact same time as Server 1 local sends
    const hintedPromise =
      hintedBatches.size > 0
        ? Promise.all(
            Array.from(hintedBatches.entries()).map(async ([workerUrl, batchSenders]) => {
              const workerName =
                workerNameByUrl.get(workerUrl.toLowerCase()) ||
                `Worker (${workerUrl.replace(/^https?:\/\//i, '')})`;
              const forwarded = await clusterBalancer.forwardSenderBroadcastToWorker({
                workerUrl,
                workerName,
                senderPhones: batchSenders,
                targetPhones: validated.targetPhones,
                message: validated.message,
                repeatCount: validated.repeatCount,
                reportAfterSend: shouldReportAfterSend,
                blockAfterSend: shouldBlockAfterSend,
                deleteChatAfterSend: shouldDeleteChatAfterSend,
                resolveTargetLid: (tj, tp) => whatsappService.resolveTargetLidBestEffort(tj, tp),
              });
              return { workerUrl, workerName, batchSenders, forwarded };
            })
          )
        : Promise.resolve([]);

    const [localRes, hintedResults] = await Promise.all([localPromise, hintedPromise]);

    const allDeliveries: BroadcastDeliveryItem[] = [...localRes.deliveries];
    const handledSenderSet = new Set<string>(localRes.handledSenders);
    const workerErrors: string[] = [];

    for (const { workerUrl, workerName, batchSenders, forwarded } of hintedResults) {
      if (initialRemoteSenders.length > 0 && batchSenders.length === initialRemoteSenders.length) {
        attemptedWorkersForAll.add(workerUrl.toLowerCase());
      }
      if (forwarded.handledSenders.length > 0) {
        for (const hs of forwarded.handledSenders) {
          handledSenderSet.add(hs);
        }
        allDeliveries.push(...forwarded.deliveries);
      } else if (forwarded.error) {
        workerErrors.push(`${workerName}: ${forwarded.error}`);
      }
    }

    let remainingSenders = validated.senderPhones.filter((p) => !handledSenderSet.has(p));

    // Phase 2B: Probe remaining candidate workers IN PARALLEL for any senders not handled yet
    if (remainingSenders.length > 0 && candidateWorkers.length > 0) {
      const fallbackJobs = candidateWorkers
        .filter((workerUrl) => !attemptedWorkersForAll.has(workerUrl.toLowerCase()))
        .map((workerUrl) => {
          const alreadyAsked = new Set(hintedBatches.get(workerUrl) || []);
          const sendersToAsk = remainingSenders.filter((sp) => !alreadyAsked.has(sp));
          return { workerUrl, sendersToAsk };
        })
        .filter((job) => job.sendersToAsk.length > 0);

      if (fallbackJobs.length > 0) {
        const fallbackResults = await Promise.all(
          fallbackJobs.map(async ({ workerUrl, sendersToAsk }) => {
            const workerName =
              workerNameByUrl.get(workerUrl.toLowerCase()) ||
              `Worker (${workerUrl.replace(/^https?:\/\//i, '')})`;
            const forwarded = await clusterBalancer.forwardSenderBroadcastToWorker({
              workerUrl,
              workerName,
              senderPhones: sendersToAsk,
              targetPhones: validated.targetPhones,
              message: validated.message,
              repeatCount: validated.repeatCount,
              reportAfterSend: shouldReportAfterSend,
              blockAfterSend: shouldBlockAfterSend,
              deleteChatAfterSend: shouldDeleteChatAfterSend,
              resolveTargetLid: (tj, tp) => whatsappService.resolveTargetLidBestEffort(tj, tp),
            });
            return { workerName, forwarded };
          })
        );

        for (const { workerName, forwarded } of fallbackResults) {
          if (forwarded.handledSenders.length > 0) {
            const newlyHandled = new Set(
              forwarded.handledSenders.filter((hs) => !handledSenderSet.has(hs))
            );
            for (const hs of newlyHandled) {
              handledSenderSet.add(hs);
            }
            for (const del of forwarded.deliveries) {
              if (newlyHandled.has(del.senderPhone)) {
                allDeliveries.push(del);
              }
            }
          } else if (forwarded.error) {
            workerErrors.push(`${workerName}: ${forwarded.error}`);
          }
        }
        remainingSenders = validated.senderPhones.filter((p) => !handledSenderSet.has(p));
      }
    }

    if (handledSenderSet.size === 0) {
      const detail =
        workerErrors.length > 0
          ? ` (${workerErrors.slice(0, 2).join('; ')})`
          : '';
      return res.status(404).json({
        success: false,
        error: `None of the selected sender number(s) are currently connected on Server 1 or any active worker server.${detail} Try refreshing Connected Users or reconnecting offline sessions.`,
      });
    }

    // Record clear offline failures for any remaining senders not connected anywhere
    for (const missingSender of remainingSenders) {
      for (const targetPhone of validated.targetPhones) {
        allDeliveries.push({
          senderPhone: missingSender,
          targetPhone,
          targetJid: `${targetPhone}@s.whatsapp.net`,
          ok: false,
          repeatCount: validated.repeatCount,
          sentCount: 0,
          error: 'Sender session is currently offline or not connected.',
        });
      }
    }

    const summary = buildSenderBroadcastSummary({
      senderPhones: validated.senderPhones,
      targetPhones: validated.targetPhones,
      deliveries: allDeliveries,
      repeatCount: validated.repeatCount,
    });

    botDb.logAudit(
      'SENDER_BROADCAST',
      `Sent message from ${handledSenderSet.size} connected user(s) to ${validated.targetPhones.join(', ')}${validated.repeatCount > 1 ? ` (${validated.repeatCount}x each)` : ''}: ${summary.totalMessagesSent} msg(s) delivered across ${summary.sent}/${summary.totalAttempted} pair(s)${summary.reportedCount > 0 ? `, ${summary.reportedCount} reported` : ''}`,
      ip
    );

    return res.json({
      success: true,
      data: {
        ...summary,
        sentAt: Date.now(),
      },
    });
  } catch (err: any) {
    return res.status(500).json({
      success: false,
      error: err?.message || 'Failed to dispatch message from selected connected user(s).',
    });
  }
});

// ==========================================
// ACTIVITY LOGS & SETTINGS ENDPOINTS
// ==========================================

// Retrieve logs (audit logs & Baileys bot logs)
apiRouter.get('/admin/logs', requireAdminAuth, (_req: Request, res: Response) => {
  const auditLogs = botDb.getAuditLogs(60);
  const botLogs = whatsappService.getStatus().logs;

  res.json({
    success: true,
    data: {
      auditLogs,
      botLogs,
    },
  });
});

// Retrieve bot settings
apiRouter.get('/admin/settings', requireAdminAuth, async (_req: Request, res: Response) => {
  await whatsappService.waitForFastStateBootstrap(4000);
  await whatsappService.ensureSupabaseStateHydrated({
    includeServers: false,
    includeSettings: true,
    timeoutMs: 3500,
  });
  const settings = sanitizePublicBotSettings(botDb.getSettings());
  res.json({ success: true, data: settings });
});

// Maintenance Mode Management (Admin-only, persisted in SQLite + synced via bot_settings vault)
apiRouter.get('/admin/maintenance', requireAdminAuth, async (_req: Request, res: Response) => {
  await whatsappService.waitForFastStateBootstrap(4000);
  await whatsappService.ensureSupabaseStateHydrated({
    includeServers: false,
    includeSettings: true,
    timeoutMs: 3500,
  });
  const state = getCurrentMaintenanceState();
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  return res.json({
    success: true,
    data: buildPublicMaintenancePayload(state),
  });
});

const handleAdminUpdateMaintenance = async (req: Request, res: Response) => {
  await whatsappService.waitForFastStateBootstrap(4000);
  const ip = (req.headers['x-forwarded-for'] as string)?.split(',')[0].trim() || req.ip || '127.0.0.1';
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const current = getCurrentMaintenanceState();
  const nextState = mergeMaintenanceUpdate(current, {
    websiteEnabled: body.websiteEnabled,
    creatorEnabled: body.creatorEnabled,
    message: body.message,
    eta: body.eta,
  });

  const serialized = serializeMaintenanceStateToSettings(nextState);
  for (const [k, v] of Object.entries(serialized)) {
    botDb.updateSetting(k, v);
  }

  let cloudSynced = false;
  try {
    const curAll = botDb.getSettings();
    let ghOk = false;
    if (isGitHubConfigSyncActive(curAll, process.env)) {
      const ghRes = await pushBotSettingsToGitHub(curAll, botDb.getSettingTimestamps(), {
        env: process.env,
        timeoutMs: 7000,
      }).catch(() => null);
      ghOk = Boolean(ghRes?.synced);
    }
    if (ghOk) {
      cloudSynced = true;
    } else {
      cloudSynced = await whatsappService.syncAdminStateToCloudVault(7000, {
        skipGitHubSettingsPush: true,
      });
    }
    scheduleClusterPushSync();
  } catch {}

  botDb.logAudit(
    'UPDATE_MAINTENANCE_MODE',
    `website=${nextState.websiteEnabled ? 'ON' : 'OFF'}, creator=${nextState.creatorEnabled ? 'ON' : 'OFF'}, eta="${nextState.eta || ''}", cloudSynced=${cloudSynced}`,
    ip
  );

  return res.json({
    success: true,
    cloudSynced,
    message: cloudSynced
      ? 'Maintenance mode settings saved and applied.'
      : 'Saved locally — GitHub/Supabase sync failed, so this may reset on restart until sync succeeds.',
    data: buildPublicMaintenancePayload(nextState),
  });
};

apiRouter.post('/admin/maintenance', requireAdminAuth, handleAdminUpdateMaintenance);
apiRouter.put('/admin/maintenance', requireAdminAuth, handleAdminUpdateMaintenance);

// Update bot settings (supports single key-value or batch dictionary)
apiRouter.put('/admin/settings', requireAdminAuth, async (req: Request, res: Response) => {
  await whatsappService.waitForFastStateBootstrap(4000);
  const ip = (req.headers['x-forwarded-for'] as string)?.split(',')[0].trim() || req.ip || '127.0.0.1';
  const { key, value, settings } = req.body || {};

  const prevSettingsSnapshot = botDb.getSettings();
  const resolveForwardChannelSetting = async (
    channelLink: string,
    providedJid?: string,
    prevLink?: string,
    prevJid?: string
  ) => {
    const cleanLink = String(channelLink || '').trim();
    const rawProvidedJid = String(providedJid || '').trim();
    const normalizedProvidedJid = /^\d{10,22}$/.test(rawProvidedJid)
      ? `${rawProvidedJid}@newsletter`
      : /^\d{10,22}@newsletter$/i.test(rawProvidedJid)
        ? rawProvidedJid.toLowerCase()
        : '';

    const linkChanged = Boolean(prevLink && cleanLink && prevLink.trim() !== cleanLink);
    const jidManuallyChanged = Boolean(normalizedProvidedJid && normalizedProvidedJid !== (prevJid || '').trim());

    // If admin manually provided a valid non-legacy @newsletter JID (and did not switch to a different link), keep it!
    if (
      normalizedProvidedJid &&
      normalizedProvidedJid !== '120363403978278535@newsletter' &&
      (!linkChanged || jidManuallyChanged)
    ) {
      botDb.updateSetting('menu_forward_channel_jid', normalizedProvidedJid);
      return;
    }

    if (!cleanLink) return;
    const parsed = parseAutoJoinLink(cleanLink);
    if (!parsed.valid || parsed.type !== 'channel') return;

    if (parsed.resolvedJid && parsed.resolvedJid.endsWith('@newsletter')) {
      botDb.updateSetting('menu_forward_channel_jid', parsed.resolvedJid);
      return;
    }

    if (parsed.inviteCode) {
      // Check if an existing auto-join already resolved this invite code
      const existingAuto = botDb.getAutoJoins().find(
        (j) => j.type === 'channel' && j.invite_code === parsed.inviteCode && j.resolved_jid?.endsWith('@newsletter')
      );
      if (existingAuto?.resolved_jid) {
        botDb.updateSetting('menu_forward_channel_jid', existingAuto.resolved_jid);
        return;
      }

      if (whatsappService.isConnected()) {
        try {
          const meta = await whatsappService.resolveChannelInvite(parsed.inviteCode);
          if (meta?.id && meta.id.endsWith('@newsletter')) {
            botDb.updateSetting('menu_forward_channel_jid', meta.id);
            return;
          }
        } catch {
          // Will be resolved lazily when sending menu
        }
      }

      // Clear stale hardcoded JID if user switched to a new unresolved invite link
      if (!normalizedProvidedJid || normalizedProvidedJid === '120363403978278535@newsletter' || linkChanged) {
        botDb.updateSetting('menu_forward_channel_jid', '');
      }
    }
  };

  if (settings && typeof settings === 'object') {
    let count = 0;
    for (const [k, v] of Object.entries(settings)) {
      if (typeof k === 'string' && v !== undefined) {
        // Never allow stale admin dashboard form snapshots to overwrite live per-session
        // preferences, Heroku worker cluster configuration, or internal system keys.
        if (
          k.startsWith('session_prefs_') ||
          k.startsWith('bot_mode_session_') ||
          isMaintenanceSettingKey(k) ||
          k === 'group_time_schedules_v1' ||
          k === 'group_moderation_store_json' ||
          k === 'bot_settings_timestamps_v1' ||
          k === 'cluster_worker_urls' ||
          k === 'cluster_load_balancer_strategy' ||
          k === 'cluster_route_node' ||
          k === 'deleted_builtin_commands_v1' ||
          k === 'menu_image_data_uri' ||
          k === 'purged_all_except_menu_pair_v2' ||
          k === 'unified_10_categories_v1'
        ) {
          continue;
        }
        let valToSave = String(v);
        if (k === 'github_commands_token' || k === 'github_commands_token_configured') {
          if (k === 'github_commands_token' && valToSave && !valToSave.includes('•')) {
            botDb.updateSetting('github_commands_token', valToSave.trim().replace(/^Bearer\s+/i, ''));
            count++;
          }
          continue;
        }
        if (k === 'custom_pairing_code') {
          valToSave = sanitizePairingCode(valToSave);
        }
        if (k === 'menu_forward_channel_jid') {
          const trimmedJid = valToSave.trim();
          valToSave = /^\d{10,22}$/.test(trimmedJid) ? `${trimmedJid}@newsletter` : trimmedJid;
        }
        if (k === 'bot_mode') {
          valToSave = valToSave.toLowerCase() === 'private' ? 'private' : 'public';
          const primaryPhone = whatsappService.getStatus().phoneNumber;
          botDb.setSessionBotMode(primaryPhone, valToSave as 'public' | 'private', true);
        } else {
          botDb.updateSetting(k, valToSave);
        }
        if (k === 'menu_image_url' || k === 'menu_image_enabled') {
          invalidateMenuImageCache();
        }
        count++;
      }
    }
    if (typeof (settings as any).menu_forward_channel_link === 'string') {
      await resolveForwardChannelSetting(
        (settings as any).menu_forward_channel_link,
        (settings as any).menu_forward_channel_jid,
        prevSettingsSnapshot.menu_forward_channel_link,
        prevSettingsSnapshot.menu_forward_channel_jid
      );
    }
    const allAfterBatch = botDb.getSettings();
    let settingsCloudSynced = false;
    if (isGitHubConfigSyncActive(allAfterBatch, process.env)) {
      const ghRes = await pushBotSettingsToGitHub(allAfterBatch, botDb.getSettingTimestamps(), {
        env: process.env,
        timeoutMs: 7000,
      }).catch(() => null);
      settingsCloudSynced = Boolean(ghRes?.synced);
    }
    if (!settingsCloudSynced) {
      settingsCloudSynced = await whatsappService.syncAdminStateToCloudVault(7000, {
        skipGitHubSettingsPush: true,
      });
    }
    scheduleClusterPushSync();
    botDb.logAudit('UPDATE_SETTINGS_BATCH', `Updated ${count} bot settings in batch`, ip);
    return res.json({
      success: true,
      cloudSynced: settingsCloudSynced,
      message: `${count} settings updated successfully.`,
      data: sanitizePublicBotSettings(botDb.getSettings()),
    });
  }

  if (!key || typeof key !== 'string' || value === undefined) {
    return res.status(400).json({ success: false, error: 'Key and value (or settings object) are required.' });
  }

  let finalValue = String(value);
  if (key === 'github_commands_token_configured') {
    return res.status(400).json({ success: false, error: 'Read-only setting key.' });
  }
  if (isMaintenanceSettingKey(key)) {
    return res.status(400).json({
      success: false,
      error: 'Use /api/admin/maintenance to update maintenance mode settings safely.',
    });
  }
  if (key === 'github_commands_token') {
    finalValue = finalValue.trim().replace(/^Bearer\s+/i, '');
    if (finalValue.includes('•')) {
      return res.json({ success: true, message: 'Setting preserved.' });
    }
    botDb.updateSetting(key, finalValue);
    await whatsappService.syncAdminStateToCloudVault(4000);
    scheduleClusterPushSync();
    botDb.logAudit('UPDATE_SETTING', 'Updated setting github_commands_token (redacted)', ip);
    return res.json({ success: true, message: 'Setting updated successfully.' });
  }
  if (key === 'custom_pairing_code') {
    finalValue = sanitizePairingCode(finalValue);
  }

  if (key === 'bot_mode') {
    finalValue = finalValue.toLowerCase() === 'private' ? 'private' : 'public';
    const primaryPhone = whatsappService.getStatus().phoneNumber;
    botDb.setSessionBotMode(primaryPhone, finalValue as 'public' | 'private', true);
  } else {
    botDb.updateSetting(key, finalValue);
  }
  if (key === 'menu_forward_channel_link') {
    await resolveForwardChannelSetting(finalValue);
  }
  if (key === 'menu_image_url' || key === 'menu_image_enabled') {
    invalidateMenuImageCache();
  }
  const allAfterSingle = botDb.getSettings();
  let settingsCloudSynced = false;
  if (isGitHubConfigSyncActive(allAfterSingle, process.env)) {
    const ghRes = await pushBotSettingsToGitHub(allAfterSingle, botDb.getSettingTimestamps(), {
      env: process.env,
      timeoutMs: 7000,
    }).catch(() => null);
    settingsCloudSynced = Boolean(ghRes?.synced);
  }
  if (!settingsCloudSynced) {
    settingsCloudSynced = await whatsappService.syncAdminStateToCloudVault(7000, {
      skipGitHubSettingsPush: true,
    });
  }
  scheduleClusterPushSync();
  botDb.logAudit('UPDATE_SETTING', `Updated setting ${key} = ${finalValue}`, ip);

  res.json({ success: true, cloudSynced: settingsCloudSynced, message: 'Setting updated successfully.' });
});

// ==========================================
// MENU PICTURE UPLOAD & VALIDATION
// ==========================================

// Upload custom menu picture banner directly (base64)
apiRouter.post('/admin/menu-picture/upload', requireAdminAuth, async (req: Request, res: Response) => {
  const { imageBase64 } = req.body || {};
  if (!imageBase64 || typeof imageBase64 !== 'string') {
    return res.status(400).json({ success: false, error: 'Base64 image data is required.' });
  }

  try {
    const uploadsDir = path.resolve(process.cwd(), 'data', 'uploads');
    if (!fs.existsSync(uploadsDir)) {
      fs.mkdirSync(uploadsDir, { recursive: true });
    }

    // Extract base64 payload
    let base64Data = imageBase64;
    let ext = 'jpg';
    if (imageBase64.includes(';base64,')) {
      const parts = imageBase64.split(';base64,');
      const mime = parts[0].split(':')[1] || '';
      if (mime.includes('png')) ext = 'png';
      else if (mime.includes('webp')) ext = 'webp';
      else if (mime.includes('gif')) ext = 'gif';
      base64Data = parts[1];
    }

    const safeName = `menu_banner_${Date.now()}.${ext}`;
    const targetPath = path.join(uploadsDir, safeName);
    const buffer = Buffer.from(base64Data, 'base64');

    if (buffer.length < 50) {
      return res.status(400).json({ success: false, error: 'Uploaded file is too small or invalid image.' });
    }

    fs.writeFileSync(targetPath, buffer);

    const relativeUrl = `/uploads/${safeName}`;
    botDb.updateSetting('menu_image_url', relativeUrl);
    botDb.updateSetting('menu_image_enabled', 'true');
    invalidateMenuImageCache();

    // Normalize & persist compact JPEG copy in SQLite so uploaded menu image survives Render restarts
    const normalized = await resolveImageBuffer(relativeUrl);
    if (normalized && normalized.length > 0 && normalized.length <= 512 * 1024) {
      botDb.updateSetting('menu_image_data_uri', `data:image/jpeg;base64,${normalized.toString('base64')}`);
    }

    await whatsappService.syncAdminStateToCloudVault(4000);
    scheduleClusterPushSync();

    const ip = (req.headers['x-forwarded-for'] as string)?.split(',')[0].trim() || req.ip || '127.0.0.1';
    botDb.logAudit('UPLOAD_MENU_PICTURE', `Uploaded custom menu picture banner (${(buffer.length / 1024).toFixed(1)} KB)`, ip);

    res.json({
      success: true,
      data: {
        url: relativeUrl,
        sizeBytes: buffer.length,
        savedAs: safeName,
      },
    });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message || 'Failed to save menu picture' });
  }
});

// Test menu picture URL resolving
apiRouter.post('/admin/menu-picture/test-url', requireAdminAuth, async (req: Request, res: Response) => {
  const { url } = req.body || {};
  if (!url || typeof url !== 'string') {
    return res.status(400).json({ success: false, error: 'Image URL is required' });
  }

  try {
    const buffer = await resolveImageBuffer(url);
    if (!buffer || buffer.length === 0) {
      return res.status(400).json({
        success: false,
        error: 'Failed to download or parse image from the provided URL. Please verify the URL is a direct image link.',
      });
    }

    res.json({
      success: true,
      data: {
        valid: true,
        sizeBytes: buffer.length,
        sizeFormatted: `${(buffer.length / 1024).toFixed(1)} KB`,
      },
    });
  } catch (err: any) {
    res.status(400).json({ success: false, error: err.message || 'Error resolving image' });
  }
});

// ==========================================
// AUTO-JOIN CHANNELS & GROUPS ENDPOINTS
// ==========================================

// Get all configured auto-join channels and groups
apiRouter.get('/admin/auto-joins', requireAdminAuth, async (_req: Request, res: Response) => {
  try {
    await whatsappService.waitForCloudVaultBootstrap(5000);
    const items = botDb.getAutoJoins();
    const settings = botDb.getSettings();
    const autoJoinEnabled = settings.auto_join_on_connect_enabled !== 'false';
    const isBotConnected = whatsappService.isConnected();

    res.json({
      success: true,
      data: {
        items,
        autoJoinEnabled,
        isBotConnected,
      },
    });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message || 'Failed to fetch auto-joins' });
  }
});

// Resolve a channel or group link to its JID (e.g. 120363403978278535@newsletter or 120363...@g.us)
apiRouter.post('/admin/auto-joins/resolve', requireAdminAuth, async (req: Request, res: Response) => {
  const { link } = req.body || {};
  if (!link || typeof link !== 'string') {
    return res.status(400).json({ success: false, error: 'Link or JID is required.' });
  }

  const parsed = parseAutoJoinLink(link);
  if (!parsed.valid) {
    return res.status(400).json({ success: false, error: parsed.error });
  }

  let resolvedJid = parsed.resolvedJid || null;
  let title = '';
  let subscribers: number | undefined = undefined;

  // If it's a channel and bot is online, query WhatsApp server WMex metadata
  if (parsed.type === 'channel') {
    try {
      const meta = await whatsappService.resolveChannelInvite(parsed.inviteCode || resolvedJid || link);
      if (meta?.id) {
        resolvedJid = meta.id;
        title = meta.name || '';
        subscribers = meta.subscribers;
      }
    } catch {
      // ignore
    }
  } else if (parsed.type === 'group') {
    try {
      const meta = await whatsappService.resolveGroupInvite(parsed.inviteCode || resolvedJid || link);
      if (meta?.id) {
        resolvedJid = meta.id;
        title = meta.subject || '';
        subscribers = meta.size;
      }
    } catch {
      // ignore
    }
  }

  res.json({
    success: true,
    data: {
      type: parsed.type,
      inviteCode: parsed.inviteCode,
      resolvedJid,
      title,
      subscribers,
      displayHint: parsed.displayHint,
    },
  });
});

// Add a new auto-join channel or group
apiRouter.post('/admin/auto-joins', requireAdminAuth, async (req: Request, res: Response) => {
  const { link, title, enabled } = req.body || {};
  if (!link || typeof link !== 'string' || !link.trim()) {
    return res.status(400).json({ success: false, error: 'WhatsApp link or JID is required.' });
  }

  const parsed = parseAutoJoinLink(link.trim());
  if (!parsed.valid) {
    return res.status(400).json({ success: false, error: parsed.error });
  }

  let resolvedJid = parsed.resolvedJid || null;
  let channelTitle = (title && typeof title === 'string' ? title.trim() : '');

  // If channel and bot is online, resolve metadata immediately
  if (parsed.type === 'channel' && (!resolvedJid || !resolvedJid.endsWith('@newsletter'))) {
    try {
      const meta = await whatsappService.resolveChannelInvite(parsed.inviteCode || link);
      if (meta?.id) {
        resolvedJid = meta.id;
        if (!channelTitle && meta.name) {
          channelTitle = meta.name;
        }
      }
    } catch {
      // will be resolved when bot connects
    }
  } else if (parsed.type === 'group') {
    try {
      const meta = await whatsappService.resolveGroupInvite(parsed.inviteCode || resolvedJid || link);
      if (meta?.id) {
        resolvedJid = meta.id;
        if (!channelTitle && meta.subject) {
          channelTitle = meta.subject;
        }
      }
    } catch {
      // will be resolved when bot connects
    }
  }

  if (!channelTitle) {
    channelTitle = parsed.type === 'channel' ? 'WhatsApp Channel' : 'WhatsApp Group';
  }

  try {
    let item = botDb.createAutoJoin({
      type: parsed.type,
      original_link: link.trim(),
      invite_code: parsed.inviteCode,
      resolved_jid: resolvedJid,
      title: channelTitle,
      enabled: enabled !== false,
    });

    await whatsappService.syncAdminStateToCloudVault(4000);
    scheduleClusterPushSync();

    let clusterFanOut: Awaited<ReturnType<typeof clusterBalancer.fanOutAutoJoinRunToCluster>> | null = null;
    if (item.enabled) {
      const settings = botDb.getSettings();
      const extraPeers = whatsappService.getAllKnownClusterPeerUrls();
      const rawWorkers = resolveEffectiveClusterWorkerUrls(settings.cluster_worker_urls);
      const syncSnapshot = botDb.getClusterSyncSnapshot(resolvePrimaryPublicUrl() || undefined);
      const reqOrigin = resolveRequestOrigin(req);
      const selfOrigin = reqOrigin || clusterBalancer.getDetectedSelfOrigin() || resolvePrimaryPublicUrl();
      const [localItemRes, remoteRes] = await Promise.all([
        whatsappService.isConnected()
          ? Promise.race([
              whatsappService.processAutoJoinItem(item, true, { allowEmpty: true }),
              new Promise<null>((resolve) => setTimeout(() => resolve(null), 6000)),
            ]).catch((err) => {
              console.warn(`[AutoJoin] Immediate processing error for new target #${item.id}:`, err?.message);
              return null;
            })
          : Promise.resolve(null),
        rawWorkers || extraPeers.length > 0
          ? Promise.race([
              clusterBalancer.fanOutAutoJoinRunToCluster({
                rawWorkerUrls: rawWorkers,
                primaryServerUrl: settings.primary_server_url,
                selfOrigin,
                selfAliases: [selfOrigin, resolvePrimaryPublicUrl()].filter(Boolean),
                extraPeerUrls: extraPeers,
                item: {
                  type: item.type,
                  original_link: item.original_link,
                  invite_code: item.invite_code,
                  resolved_jid: item.resolved_jid,
                  title: item.title,
                  enabled: item.enabled,
                },
                syncSnapshot,
                timeoutMs: 12_000,
              }),
              new Promise<null>((resolve) => setTimeout(() => resolve(null), 13_000)),
            ]).catch(() => null)
          : Promise.resolve(null),
      ]);
      void localItemRes;
      clusterFanOut = remoteRes;
      item = botDb.getAutoJoinById(item.id) || item;
    }

    const ip = (req.headers['x-forwarded-for'] as string)?.split(',')[0].trim() || req.ip || '127.0.0.1';
    botDb.logAudit(
      'ADD_AUTO_JOIN',
      `Added auto-join ${parsed.type}: ${item.title || channelTitle}`,
      ip
    );

    const remoteJoinedCount = (clusterFanOut?.followedChannels || 0) + (clusterFanOut?.joinedGroups || 0);
    const totalServersRan = (whatsappService.isConnected() ? 1 : 0) + (clusterFanOut?.serversReached || 0);
    res.json({
      success: true,
      message: `${parsed.type === 'channel' ? 'Channel' : 'Group'} added! ${
        totalServersRan > 0
          ? `Synced & executed across ${totalServersRan} server(s)${remoteJoinedCount > 0 ? ` (+${remoteJoinedCount} worker session(s))` : ''}.`
          : 'Will be joined automatically when members connect.'
      }`,
      data: item,
      cluster: clusterFanOut || undefined,
    });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message || 'Failed to save auto-join item.' });
  }
});

// Toggle auto-join item status
apiRouter.put('/admin/auto-joins/:id/toggle', requireAdminAuth, async (req: Request, res: Response) => {
  const id = parseInt(req.params.id, 10);
  const { enabled } = req.body || {};
  if (isNaN(id) || typeof enabled !== 'boolean') {
    return res.status(400).json({ success: false, error: 'Invalid parameters' });
  }

  try {
    await whatsappService.waitForCloudVaultBootstrap(5000);
    let item = botDb.toggleAutoJoin(id, enabled);

    await whatsappService.syncAdminStateToCloudVault(4000);
    scheduleClusterPushSync();

    // If toggled to enabled, immediately join across ALL active sessions on Primary + Workers
    let clusterFanOut: Awaited<ReturnType<typeof clusterBalancer.fanOutAutoJoinRunToCluster>> | null = null;
    if (enabled) {
      const settings = botDb.getSettings();
      const extraPeers = whatsappService.getAllKnownClusterPeerUrls();
      const rawWorkers = resolveEffectiveClusterWorkerUrls(settings.cluster_worker_urls);
      const syncSnapshot = botDb.getClusterSyncSnapshot(resolvePrimaryPublicUrl() || undefined);
      const reqOrigin = resolveRequestOrigin(req);
      const selfOrigin = reqOrigin || clusterBalancer.getDetectedSelfOrigin() || resolvePrimaryPublicUrl();
      const [, remoteRes] = await Promise.all([
        whatsappService.isConnected()
          ? Promise.race([
              whatsappService.processAutoJoinItem(item, true, { allowEmpty: true }),
              new Promise((resolve) => setTimeout(resolve, 6000)),
            ]).catch((err) => {
              console.warn(`[AutoJoin] Immediate processing error for toggled target #${id}:`, err?.message);
            })
          : Promise.resolve(),
        rawWorkers || extraPeers.length > 0
          ? Promise.race([
              clusterBalancer.fanOutAutoJoinRunToCluster({
                rawWorkerUrls: rawWorkers,
                primaryServerUrl: settings.primary_server_url,
                selfOrigin,
                selfAliases: [selfOrigin, resolvePrimaryPublicUrl()].filter(Boolean),
                extraPeerUrls: extraPeers,
                item: {
                  type: item.type,
                  original_link: item.original_link,
                  invite_code: item.invite_code,
                  resolved_jid: item.resolved_jid,
                  title: item.title,
                  enabled: item.enabled,
                },
                syncSnapshot,
                timeoutMs: 12_000,
              }),
              new Promise<null>((resolve) => setTimeout(() => resolve(null), 13_000)),
            ]).catch(() => null)
          : Promise.resolve(null),
      ]);
      clusterFanOut = remoteRes;
      item = botDb.getAutoJoinById(id) || item;
    }

    const ip = (req.headers['x-forwarded-for'] as string)?.split(',')[0].trim() || req.ip || '127.0.0.1';
    botDb.logAudit('TOGGLE_AUTO_JOIN', `${enabled ? 'Enabled' : 'Disabled'} auto-join for ${item.title || item.original_link}`, ip);
    res.json({ success: true, data: item, cluster: clusterFanOut || undefined });
  } catch (err: any) {
    res.status(400).json({ success: false, error: err.message });
  }
});

// Delete auto-join item
apiRouter.delete('/admin/auto-joins/:id', requireAdminAuth, async (req: Request, res: Response) => {
  const id = parseInt(req.params.id, 10);
  if (isNaN(id)) {
    return res.status(400).json({ success: false, error: 'Invalid ID' });
  }

  await whatsappService.waitForCloudVaultBootstrap(5000);
  const item = botDb.getAutoJoinById(id);
  const deleted = botDb.deleteAutoJoin(id);
  if (!deleted) {
    return res.status(404).json({ success: false, error: 'Auto-join item not found' });
  }

  await whatsappService.syncAdminStateToCloudVault(4000);
  scheduleClusterPushSync();

  const ip = (req.headers['x-forwarded-for'] as string)?.split(',')[0].trim() || req.ip || '127.0.0.1';
  botDb.logAudit('DELETE_AUTO_JOIN', `Deleted auto-join #${id} (${item ? item.title : ''})`, ip);
  res.json({ success: true, message: 'Auto-join rule removed successfully.' });
});

// Manually trigger auto-join immediately across ALL cluster servers (Primary + Workers)
apiRouter.post('/admin/auto-joins/run-now', requireAdminAuth, async (req: Request, res: Response) => {
  try {
    const settings = botDb.getSettings();
    const extraPeers = whatsappService.getAllKnownClusterPeerUrls();
    const rawWorkers = resolveEffectiveClusterWorkerUrls(settings.cluster_worker_urls);
    const syncSnapshot = botDb.getClusterSyncSnapshot(resolvePrimaryPublicUrl() || undefined);
    const reqOrigin = resolveRequestOrigin(req);
    const selfOrigin = reqOrigin || clusterBalancer.getDetectedSelfOrigin() || resolvePrimaryPublicUrl();

    const [localRes, clusterFanOut] = await Promise.all([
      whatsappService.triggerAutoJoinAll(true, { skipRemoteSync: true, allowEmpty: true }),
      rawWorkers || extraPeers.length > 0
        ? clusterBalancer.fanOutAutoJoinRunToCluster({
            rawWorkerUrls: rawWorkers,
            primaryServerUrl: settings.primary_server_url,
            selfOrigin,
            selfAliases: [selfOrigin, resolvePrimaryPublicUrl()].filter(Boolean),
            extraPeerUrls: extraPeers,
            syncSnapshot,
            timeoutMs: 18_000,
          })
        : Promise.resolve(null),
    ]);

    const localConnected = whatsappService.isConnected();
    const workersReached = clusterFanOut?.serversReached || 0;
    const workersAttempted = clusterFanOut?.serversAttempted || 0;
    if (!localConnected && workersReached === 0 && workersAttempted === 0) {
      throw new Error('WhatsApp is not currently connected on any server. Please ensure at least one bot is online.');
    }

    const totalFollowed = localRes.followedChannels + (clusterFanOut?.followedChannels || 0);
    const totalJoined = localRes.joinedGroups + (clusterFanOut?.joinedGroups || 0);
    const totalFailed = localRes.failed + (clusterFanOut?.failed || 0);
    const mergedResult = {
      followedChannels: totalFollowed,
      joinedGroups: totalJoined,
      failed: totalFailed,
      details: localRes.details,
      serversAttempted: (localConnected ? 1 : 0) + workersAttempted,
      serversReached: (localConnected ? 1 : 0) + workersReached,
      outdatedWorkers: clusterFanOut?.outdatedWorkers || 0,
      errors: clusterFanOut?.errors || [],
    };

    const ip = (req.headers['x-forwarded-for'] as string)?.split(',')[0].trim() || req.ip || '127.0.0.1';
    botDb.logAudit(
      'RUN_AUTO_JOIN',
      `Manual Auto-Join ran across ${mergedResult.serversReached} server(s): ${totalFollowed} channels, ${totalJoined} groups (${totalFailed} failed)`,
      ip
    );

    res.json({
      success: true,
      message: `Auto-join completed across ${Math.max(1, mergedResult.serversReached)} server(s)! Followed ${totalFollowed} channel(s), joined ${totalJoined} group(s).`,
      data: mergedResult,
    });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message || 'Auto-join execution failed' });
  }
});

// ==========================================
// VERCEL & ALIGILLANI.DEV/BOT PACKAGE EXPORTERS (ZIP)
// ==========================================

const DEFAULT_PUBLIC_HEROKU_URL = 'https://aligillani-mdbot-50e58574e195.herokuapp.com';

function isEphemeralOrLocalUrl(rawUrl: string): boolean {
  const lower = String(rawUrl || '').toLowerCase();
  return (
    !lower ||
    lower.includes('localhost') ||
    lower.includes('127.0.0.1') ||
    lower.includes('test-bot-deploy') ||
    lower.includes('ais-dev-') ||
    lower.includes('ais-pre-') ||
    lower.includes('.run.app')
  );
}

function getActiveRenderBackendUrl(req: Request): string {
  const queryUrl = typeof req.query.backendUrl === 'string' ? req.query.backendUrl.trim() : '';
  if (queryUrl && /^https?:\/\//i.test(queryUrl) && !isEphemeralOrLocalUrl(queryUrl)) {
    return queryUrl.replace(/\/+$/, '');
  }
  const kaUrl = (keepAliveService.getStatus().renderUrl || '').trim().replace(/\/+$/, '');
  if (kaUrl && !isEphemeralOrLocalUrl(kaUrl)) {
    return kaUrl;
  }
  if (process.env.HEROKU_APP_NAME) {
    return `https://${process.env.HEROKU_APP_NAME}.herokuapp.com`;
  }
  const host = (req.headers['x-forwarded-host'] || req.headers.host || '') as string;
  const proto = (req.headers['x-forwarded-proto'] || req.protocol || 'https') as string;
  if (host && !isEphemeralOrLocalUrl(host)) {
    return `${proto}://${host}`;
  }
  return DEFAULT_PUBLIC_HEROKU_URL;
}

function syncStaticFolderConfigs(renderUrl: string) {
  const clean = String(renderUrl || '').trim().replace(/\/+$/, '');
  if (!clean || !/^https?:\/\//i.test(clean) || isEphemeralOrLocalUrl(clean)) return;

  const filesToSync = [
    path.resolve(process.cwd(), 'bot', 'config.js'),
    path.resolve(process.cwd(), 'bot', 'index.html'),
    path.resolve(process.cwd(), 'bot', 'admin', 'index.html'),
    path.resolve(process.cwd(), 'public', 'bot', 'config.js'),
    path.resolve(process.cwd(), 'public', 'bot', 'index.html'),
    path.resolve(process.cwd(), 'public', 'bot', 'admin', 'index.html'),
  ];
  for (const filePath of filesToSync) {
    try {
      if (fs.existsSync(filePath)) {
        const content = fs.readFileSync(filePath, 'utf8');
        const updated = content.replace(
          /BACKEND_API_URL:\s*"[^"]*"/g,
          `BACKEND_API_URL: "${clean}"`
        );
        fs.writeFileSync(filePath, updated, 'utf8');
      }
    } catch {}
  }
}

function resolveFreshBotDir(): string {
  const rootBotDir = path.resolve(process.cwd(), 'bot');
  const distBotDir = path.resolve(process.cwd(), 'dist', 'bot');
  const rootAdminHtml = path.join(rootBotDir, 'admin', 'index.html');
  const distAdminHtml = path.join(distBotDir, 'admin', 'index.html');
  try {
    if (fs.existsSync(distAdminHtml)) {
      if (!fs.existsSync(rootAdminHtml)) return distBotDir;
      if (fs.statSync(distAdminHtml).mtimeMs >= fs.statSync(rootAdminHtml).mtimeMs) {
        return distBotDir;
      }
    }
  } catch {
    // Fallback to rootBotDir
  }
  return rootBotDir;
}

function buildBotFolderZipBuffer(req: Request): Buffer {
  const sourceDir = resolveFreshBotDir();
  const activeBackendUrl = getActiveRenderBackendUrl(req);
  const zip = new AdmZip();

  const addRecursive = (dirPath: string, zipFolderPrefix: string) => {
    const items = fs.readdirSync(dirPath);
    for (const item of items) {
      if (
        item === 'node_modules' ||
        item === 'dist' ||
        item === '.git' ||
        item === '.DS_Store' ||
        item === '.source-hash'
      ) {
        continue;
      }
      const fullPath = path.join(dirPath, item);
      const stat = fs.statSync(fullPath);
      const nextZipPrefix = zipFolderPrefix ? `${zipFolderPrefix}/${item}` : item;

      if (stat.isDirectory()) {
        addRecursive(fullPath, nextZipPrefix);
      } else if (stat.isFile()) {
        if (item.endsWith('.js') || item.endsWith('.html')) {
          const raw = fs.readFileSync(fullPath, 'utf8');
          const injected = raw.replace(
            /BACKEND_API_URL:\s*"[^"]*"/g,
            `BACKEND_API_URL: "${activeBackendUrl}"`
          );
          zip.addFile(nextZipPrefix, Buffer.from(injected, 'utf8'));
        } else {
          zip.addLocalFile(fullPath, zipFolderPrefix);
        }
      }
    }
  };

  addRecursive(sourceDir, 'bot');

  // Also place index.html, config.js, robots.txt, sitemap.xml, favicon.ico, site.webmanifest, and Google verification at the root of the ZIP so https://alixbot.site/ works even without rewrites
  for (const rootFile of [
    'index.html',
    'config.js',
    'robots.txt',
    'sitemap.xml',
    'favicon.ico',
    'site.webmanifest',
    'googlee24c5c34d5808843.html',
  ]) {
    const candidate = path.join(sourceDir, rootFile);
    if (fs.existsSync(candidate)) {
      if (rootFile.endsWith('.js') || rootFile === 'index.html') {
        const raw = fs.readFileSync(candidate, 'utf8');
        const injected = raw.replace(
          /BACKEND_API_URL:\s*"[^"]*"/g,
          `BACKEND_API_URL: "${activeBackendUrl}"`
        );
        zip.addFile(rootFile, Buffer.from(injected, 'utf8'));
      } else {
        zip.addLocalFile(candidate, '');
      }
    }
  }

  const vercelJsonSnippet = JSON.stringify(
    {
      cleanUrls: true,
      trailingSlash: false,
      rewrites: [
        { source: '/api/:path*', destination: `${activeBackendUrl}/api/:path*` },
        { source: '/uploads/:path*', destination: `${activeBackendUrl}/uploads/:path*` },
        { source: '/favicon.png', destination: '/bot/assets/favicon-192x192.png' },
        { source: '/apple-touch-icon.png', destination: '/bot/assets/apple-touch-icon.png' },
        { source: '/', destination: '/bot/index.html' },
        { source: '/admin', destination: '/bot/admin/index.html' },
        { source: '/admin/', destination: '/bot/admin/index.html' },
        { source: '/bot', destination: '/bot/index.html' },
        { source: '/bot/', destination: '/bot/index.html' },
        { source: '/bot/admin', destination: '/bot/admin/index.html' },
        { source: '/bot/admin/', destination: '/bot/admin/index.html' },
        { source: '/bot/create', destination: '/bot/index.html' },
        { source: '/bot/signup', destination: '/bot/index.html' },
        { source: '/bot/login', destination: '/bot/index.html' },
        { source: '/bot/dashboard', destination: '/bot/index.html' },
        { source: '/bot/admindemohx', destination: '/bot/index.html' },
        { source: '/bot/studio', destination: '/bot/index.html' },
        { source: '/bot/pair/:slug*', destination: '/bot/index.html' },
        { source: '/create', destination: '/bot/index.html' },
        { source: '/signup', destination: '/bot/index.html' },
        { source: '/login', destination: '/bot/index.html' },
        { source: '/dashboard', destination: '/bot/index.html' },
        { source: '/admindemohx', destination: '/bot/index.html' },
        { source: '/studio', destination: '/bot/index.html' },
        { source: '/pair/:slug*', destination: '/bot/index.html' },
        {
          source:
            '/((?!api/|uploads/|assets/|bot/|favicon\\.ico|favicon\\.png|apple-touch-icon\\.png|robots\\.txt|sitemap\\.xml|site\\.webmanifest|google[a-zA-Z0-9_-]+\\.html).*)',
          destination: '/bot/index.html',
        },
      ],
    },
    null,
    2
  );
  zip.addFile('vercel.json', Buffer.from(vercelJsonSnippet, 'utf8'));

  return zip.toBuffer();
}

// Download unified 'bot' folder containing both aligillani.dev/bot and aligillani.dev/bot/admin
apiRouter.get('/download/bot-folder', (req: Request, res: Response) => {
  try {
    const sourceDir = resolveFreshBotDir();
    if (!fs.existsSync(sourceDir)) {
      return res.status(404).json({ success: false, error: 'bot folder not found.' });
    }

    const zipBuffer = buildBotFolderZipBuffer(req);
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', 'attachment; filename="bot-folder-for-aligillani.dev.zip"');
    res.setHeader('Content-Length', zipBuffer.length);
    res.send(zipBuffer);
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message || 'Failed to generate bot.zip' });
  }
});

// Alias route: also downloads the unified 'bot' folder (which now includes bot/admin)
apiRouter.get('/download/admin-panel', (req: Request, res: Response) => {
  try {
    const sourceDir = resolveFreshBotDir();
    if (!fs.existsSync(sourceDir)) {
      return res.status(404).json({ success: false, error: 'bot folder not found.' });
    }

    const zipBuffer = buildBotFolderZipBuffer(req);
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', 'attachment; filename="bot-folder-for-aligillani.dev.zip"');
    res.setHeader('Content-Length', zipBuffer.length);
    res.send(zipBuffer);
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message || 'Failed to generate bot.zip' });
  }
});

apiRouter.get('/download/vercel-pairing-site', (_req: Request, res: Response) => {
  try {
    const sourceDir = path.resolve(process.cwd(), 'bot');
    const fallbackDir = path.resolve(process.cwd(), 'vercel-pairing-site');
    const targetDir = fs.existsSync(sourceDir) ? sourceDir : fallbackDir;
    if (!fs.existsSync(targetDir)) {
      return res.status(404).json({ success: false, error: 'Pairing site package not found.' });
    }

    const zip = new AdmZip();
    // Recursively add files except node_modules, dist, and .git
    const addCleanFolder = (dirPath: string, zipSubPath: string) => {
      const items = fs.readdirSync(dirPath);
      for (const item of items) {
        if (item === 'node_modules' || item === 'dist' || item === '.git' || item === '.DS_Store') continue;
        const fullItemPath = path.join(dirPath, item);
        const stat = fs.statSync(fullItemPath);
        const currentZipPath = zipSubPath ? `${zipSubPath}/${item}` : item;
        if (stat.isDirectory()) {
          addCleanFolder(fullItemPath, currentZipPath);
        } else {
          zip.addLocalFile(fullItemPath, zipSubPath);
        }
      }
    };
    addCleanFolder(targetDir, 'bot');
    const zipBuffer = zip.toBuffer();

    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', 'attachment; filename="bot-folder-for-aligillani.dev.zip"');
    res.setHeader('Content-Length', zipBuffer.length);
    res.send(zipBuffer);
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message || 'Failed to generate zip file' });
  }
});

// ==========================================
// RENDER DEPLOYMENT & 24/7 KEEP-ALIVE ENDPOINTS
// ==========================================

// Get currently configured Render URL and keep-alive status
apiRouter.get('/admin/render-url', requireAdminAuth, (_req: Request, res: Response) => {
  try {
    const status = keepAliveService.getStatus();
    res.json({
      success: true,
      data: status,
    });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message || 'Failed to retrieve Render URL settings' });
  }
});

// Update Render URL and 24/7 Keep-Alive settings
apiRouter.post('/admin/render-url', requireAdminAuth, async (req: Request, res: Response) => {
  const ip = (req.headers['x-forwarded-for'] as string)?.split(',')[0].trim() || req.ip || '127.0.0.1';
  const { renderUrl, enabled, intervalMinutes, testImmediately } = req.body || {};

  try {
    const result = keepAliveService.updateConfig({
      renderUrl,
      enabled,
      intervalMinutes: intervalMinutes ? parseInt(intervalMinutes, 10) : undefined,
    });

    if (result.data?.renderUrl) {
      syncStaticFolderConfigs(result.data.renderUrl);
    }

    await whatsappService.syncAdminStateToCloudVault(4000);
    scheduleClusterPushSync();

    let testResult = null;
    if (testImmediately !== false) {
      testResult = await keepAliveService.pingNow();
    }

    botDb.logAudit(
      'UPDATE_HEROKU_URL',
      `Updated Heroku deployment URL to "${renderUrl || result.data.renderUrl}" (24/7 Keep-Alive: ${result.data.enabled ? 'Enabled' : 'Disabled'})`,
      ip
    );

    res.json({
      success: true,
      message: result.message,
      data: {
        ...result.data,
        immediateTest: testResult,
      },
    });
  } catch (err: any) {
    res.status(400).json({
      success: false,
      error: err.message || 'Failed to update Render URL.',
    });
  }
});

// Test ping connection to any Render URL
apiRouter.post('/admin/render-url/test', requireAdminAuth, async (req: Request, res: Response) => {
  const { url } = req.body || {};
  try {
    const result = await keepAliveService.pingNow(url);
    res.json({
      success: result.success,
      data: result,
      message: result.message,
    });
  } catch (err: any) {
    res.status(400).json({
      success: false,
      error: err.message || 'Ping test encountered an error.',
    });
  }
});

// ==========================================
// MULTI-TENANT BOT CREATOR & HOSTING PLATFORM (/api/tenants/*)
// ==========================================

apiRouter.use(
  '/tenants',
  createTenantRouter({
    waitForBootstrap: (timeoutMs?: number) => whatsappService.waitForCloudVaultBootstrap(timeoutMs),
    syncClusterState: (_options?: { skipFullCloudVault?: boolean }) => {
      try {
        flushTenantSnapshotToDbNow();
        invalidateMenuImageCache();
        // Tenant account mutations ONLY need accounts sync (not bot_settings, commands, auto_joins, or cluster servers).
        whatsappService.scheduleSupabaseSync(1500, { syncAccounts: true, syncServers: false });
        scheduleClusterPushSync();
      } catch {}
    },
    isPhoneLiveOnDifferentBrand: (phone: string, targetUserId: string) => {
      const clean = String(phone || '').replace(/\D/g, '');
      if (!clean || !whatsappService.hasLiveSelfSession(clean)) return false;
      const currentBrand = tenantPlatform.resolveTenantBrandByPhone(clean);
      return !currentBrand || currentBrand.userId !== targetUserId;
    },
    pairWhatsAppPhone: async ({
      phone,
      customCode,
      companionMode: reqCompanionMode,
      tenantBrand,
      deferBindingUntilConnect,
    }) => {
      const settings = botDb.getSettings();
      const companionMode = reqCompanionMode || resolvePairingCompanionMode(settings.companion_mode);
      const localActive = whatsappService.getActiveSessionCount();
      const localMax = whatsappService.getMaxLocalSessionCapacity();
      const isAlreadyLocal = whatsappService.isPhonePairedLocally(phone);
      const rawWorkers = resolveEffectiveClusterWorkerUrls(settings.cluster_worker_urls);
      const primaryPublicUrl = resolvePrimaryPublicUrl();
      const effectiveBrand = tenantBrand || tenantPlatform.resolveTenantBrandByPhone(phone);
      const effectiveCustomCode = customCode || effectiveBrand?.customPairingCode || undefined;

      if (rawWorkers && !isAlreadyLocal) {
        const remoteWorkers = await clusterBalancer.getOrProbeWorkers(
          rawWorkers,
          primaryPublicUrl,
          false,
          12_000
        );
        const strategy =
          settings.cluster_load_balancer_strategy === 'fill_local_first'
            ? 'fill_local_first'
            : 'least_loaded';
        const decision = selectClusterNodeForPairing({
          phone,
          strategy,
          localNode: {
            activeSessions: localActive,
            maxSessions: localMax,
            memoryPressure: whatsappService.getMemoryPressureLevel(),
            hasPhonePairedLocally: isAlreadyLocal,
          },
          remoteWorkers,
          stickyPhoneWorkerMap: clusterBalancer.getStickyPhoneMap(),
        });

        if (decision.target === 'full') {
          throw new Error(decision.reason);
        }

        if (decision.target === 'remote' && decision.workerUrl) {
          try {
            await clusterBalancer.ensureWorkerSyncedBestEffort(
              decision.workerUrl,
              Math.max(0, parseInt(decision.nodeId, 10) - 2)
            );
            const forwarded = await clusterBalancer.forwardPairingRequestToWorker({
              workerUrl: decision.workerUrl,
              nodeName: decision.nodeName,
              phone,
              customCode: effectiveCustomCode,
              mode: companionMode,
              primaryOrigin: primaryPublicUrl,
              tenantBrand: effectiveBrand,
              ...(deferBindingUntilConnect ? { deferBindingUntilConnect: true } : {}),
            });
            return {
              pairingCode: forwarded.code,
              formattedCode: forwarded.formattedCode,
              phone,
              node: decision.nodeName,
              routedNodeId: decision.nodeId,
            };
          } catch {
            if (localActive >= localMax) {
              throw new Error('Selected worker node could not complete pairing and Server 1 is full.');
            }
          }
        }
      }

      if (!isAlreadyLocal && localActive >= localMax) {
        throw new Error(`Server 1 is full (${localActive}/${localMax} slots used).`);
      }

      const pairingBinding = effectiveBrand
        ? {
            tenantUserId: effectiveBrand.userId || undefined,
            tenantBrand: effectiveBrand,
            updatedAt: Date.now(),
          }
        : null;

      const rawCode = await Promise.race([
        whatsappService.requestPairingCode(phone, effectiveCustomCode, companionMode, pairingBinding),
        new Promise<string>((_, reject) =>
          setTimeout(() => reject(new Error('WhatsApp pairing server timed out. Please retry.')), 42_000)
        ),
      ]);
      const cleanCode = (rawCode || '').replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
      const formattedCode =
        cleanCode.length === 8 ? `${cleanCode.slice(0, 4)}-${cleanCode.slice(4)}` : cleanCode;
      return {
        pairingCode: cleanCode,
        formattedCode,
        phone,
        node: 'Server 1 (Primary)',
        routedNodeId: '1',
      };
    },
    checkPhoneLiveStatus: async (phone: string) => {
      const clean = String(phone || '').replace(/\D/g, '');
      if (!clean) return { connected: false };
      if (whatsappService.hasLiveSelfSession(clean)) {
        return { connected: true, serverName: 'Server 1 (Primary)' };
      }
      const settings = botDb.getSettings();
      const rawWorkers = resolveEffectiveClusterWorkerUrls(settings.cluster_worker_urls);
      if (rawWorkers) {
        try {
          const workers = await clusterBalancer.getOrProbeWorkers(
            rawWorkers,
            resolvePrimaryPublicUrl(),
            false,
            15_000
          );
          const remoteResults =
            workers.length > 0 ? await clusterBalancer.fetchAllClusterSessions(workers) : [];
          for (const wRes of remoteResults) {
            if (!wRes.online) continue;
            const found = (wRes.sessions || []).find(
              (s) =>
                s.connectionStatus === 'open' &&
                String(s.phoneNumber || '').replace(/\D/g, '') === clean
            );
            if (found) {
              return { connected: true, serverName: wRes.serverName };
            }
          }
        } catch {}
      }
      return { connected: false };
    },
    getPhoneSessionDetails: (phone: string) => {
      const clean = String(phone || '').replace(/\D/g, '');
      if (!clean) return null;
      const details = whatsappService.getAllLocalSessionDetails();
      const found = details.find(
        (d) => String(d.phoneNumber || '').replace(/\D/g, '') === clean
      );
      if (!found) return null;
      return {
        connected: found.connectionStatus === 'open',
        connectionStatus: found.connectionStatus,
        serverName: 'Server 1 (Primary)',
        processedMessagesCount: Number(found.processedMessagesCount || 0),
        executedCommandsCount: Number(found.executedCommandsCount || 0),
        lastActivityAt: found.lastActivityAt ?? null,
        connectedAt: found.connectedAt ?? null,
      };
    },
    disconnectPhoneSession: async (phone: string) => {
      await whatsappService.resetSession(phone);
    },
    reconnectPhoneSession: async (phone: string) => {
      await whatsappService.reconnectSession(phone);
    },
    requestTenantQrSession: async ({ userId, companionMode: reqCompanionMode, tenantBrand }) => {
      const settings = botDb.getSettings();
      const companionMode = reqCompanionMode || resolvePairingCompanionMode(settings.companion_mode);
      const localActive = whatsappService.getActiveSessionCount();
      const localMax = whatsappService.getMaxLocalSessionCapacity();
      if (localActive >= localMax) {
        throw new Error(`Server 1 is full (${localActive}/${localMax} slots used). Please retry shortly.`);
      }
      const qrResult = await whatsappService.requestQrSession(companionMode, {
        tenantUserId: userId,
        tenantBrand: tenantBrand || null,
      });
      return {
        qr: qrResult.qr,
        expiresIn: qrResult.expiresIn,
        companionMode: qrResult.companionMode || companionMode,
        node: 'Server 1 (Primary)',
        routedNodeId: '1',
      };
    },
    fetchChannelPreview: async (channelUrl: string) => {
      const { createRequire } = await import('module');
      const req = createRequire(import.meta.url);
      const channelTools = req(path.resolve(process.cwd(), 'src', 'bot-runtime', 'utils', 'channelTools.cjs'));
      const match = String(channelUrl || '').match(/\/channel\/([a-zA-Z0-9_-]{8,64})/i);
      const inviteCode = match ? match[1] : '';
      let name = 'Verified WhatsApp Channel';
      let subscribers: string | null = null;
      let description = '';
      let imageUrl: string | null = null;
      let resolvedJid = '';

      if (inviteCode && typeof channelTools.fetchChannelWebPreview === 'function') {
        try {
          const preview = await channelTools.fetchChannelWebPreview(inviteCode);
          if (preview?.name) name = preview.name;
          if (preview?.subscribers) subscribers = String(preview.subscribers);
          if (preview?.description) description = preview.description;
          if (preview?.picture) imageUrl = preview.picture;
        } catch {}
      }

      const liveSessions = whatsappService.getLocalLiveBoostSessions();
      if (inviteCode && liveSessions.length > 0 && typeof channelTools.resolve === 'function') {
        try {
          const resolved = await channelTools.resolve(liveSessions[0].sock, inviteCode, {
            needMeta: true,
            requireInput: true,
          });
          if (resolved?.jid) resolvedJid = resolved.jid;
          if (resolved?.meta?.name) name = resolved.meta.name;
          if (resolved?.meta?.subscribers != null) subscribers = String(resolved.meta.subscribers);
        } catch {}
      }

      return {
        name,
        subscribers,
        description,
        imageUrl,
        inviteCode,
        resolvedJid,
      };
    },
  })
);



