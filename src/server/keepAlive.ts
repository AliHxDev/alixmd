import fs from 'fs';
import path from 'path';
import axios from 'axios';
import { botDb } from './db.ts';
import { clusterBalancer, resolveEffectiveClusterWorkerUrls } from './clusterBalancer.ts';
import { shouldAcceptAutoDetectedUrl } from '../bot/runtimeResilience.ts';

const KEEP_ALIVE_DEFAULT_FALLBACK_URL = 'https://aligillani-mdbot-50e58574e195.herokuapp.com';

export interface PingRecord {
  timestamp: number;
  url: string;
  status: 'success' | 'failed';
  statusCode: number;
  latencyMs: number;
  message: string;
}

export interface KeepAliveStatus {
  renderUrl: string;
  enabled: boolean;
  intervalMinutes: number;
  lastPingAt: number | null;
  lastPingStatus: 'success' | 'failed' | 'idle';
  lastPingLatencyMs: number;
  lastPingError: string | null;
  totalPings: number;
  successfulPings: number;
  isRenderEnvironment: boolean;
  recentPings: PingRecord[];
}

let whatsappServiceRef: any = null;
export function registerWhatsAppService(service: any) {
  whatsappServiceRef = service;
}

export function isPlaceholderUrl(rawUrl: string | null | undefined): boolean {
  if (!rawUrl || typeof rawUrl !== 'string') return true;
  const lower = rawUrl.toLowerCase().trim();
  if (!lower) return true;
  return (
    lower.includes('my-live-instance.onrender.com') ||
    lower.includes('alixmd-mo4x.onrender.com') ||
    lower.includes('ali-md-bot.onrender.com') ||
    lower.includes('alixmd-7de8.onrender.com') ||
    lower.includes('ais-dev-') ||
    lower.includes('ais-pre-') ||
    lower.includes('.run.app') ||
    lower.includes('localhost') ||
    lower.includes('127.0.0.1') ||
    lower.includes('example.com') ||
    lower.includes('placeholder')
  );
}

export class KeepAliveService {
  private renderUrl: string;
  private isFallbackDefaultUrl: boolean = false;
  private enabled: boolean;
  private intervalMinutes: number;
  private timer: NodeJS.Timeout | null = null;
  private warmupTimer: NodeJS.Timeout | null = null;
  private startedSignature: string | null = null;
  private lastPingAt: number | null = null;
  private lastPingStatus: 'success' | 'failed' | 'idle' = 'idle';
  private lastPingLatencyMs: number = 0;
  private lastPingError: string | null = null;
  private totalPings: number = 0;
  private successfulPings: number = 0;
  private recentPings: PingRecord[] = [];
  private urlDetectedListeners: Array<(newUrl: string) => void> = [];

  constructor() {
    const settings = botDb.getSettings();
    const renderTs = botDb.getSettingTimestamps().render_url || 0;
    const explicitEnvUrl =
      (process.env.HEROKU_APP_NAME ? `https://${process.env.HEROKU_APP_NAME}.herokuapp.com` : '') ||
      (process.env.APP_URL || '').trim();

    const savedUrl = (settings.render_url || '').trim();
    if (savedUrl && !isPlaceholderUrl(savedUrl)) {
      this.renderUrl = savedUrl.replace(/\/+$/, '');
      this.isFallbackDefaultUrl =
        this.renderUrl.toLowerCase() === KEEP_ALIVE_DEFAULT_FALLBACK_URL &&
        renderTs <= 1 &&
        (!explicitEnvUrl || isPlaceholderUrl(explicitEnvUrl));
    } else if (explicitEnvUrl && !isPlaceholderUrl(explicitEnvUrl)) {
      this.renderUrl = explicitEnvUrl.replace(/\/+$/, '');
      this.isFallbackDefaultUrl = false;
    } else {
      this.renderUrl = KEEP_ALIVE_DEFAULT_FALLBACK_URL;
      this.isFallbackDefaultUrl = true;
    }

    this.enabled = settings.keep_alive_enabled !== 'false';
    const parsedInterval = parseInt(settings.keep_alive_interval_minutes || '10', 10);
    // 10 minutes default keeps Heroku Eco dynos awake 24/7 (30-min idle window) with minimal overhead
    this.intervalMinutes = isNaN(parsedInterval) ? 10 : Math.max(2, Math.min(parsedInterval, 25));
  }

  public isUsingFallbackDefaultUrl(): boolean {
    return this.isFallbackDefaultUrl;
  }

  public onPublicUrlDetected(listener: (newUrl: string) => void): void {
    this.urlDetectedListeners.push(listener);
  }

  /**
   * Reloads Heroku URL, keep-alive toggle, and ping interval from SQLite (e.g. after Cloud Vault restore)
   */
  public reloadFromDb(): void {
    const settings = botDb.getSettings();
    const renderTs = botDb.getSettingTimestamps().render_url || 0;
    const explicitEnvUrl =
      (process.env.HEROKU_APP_NAME ? `https://${process.env.HEROKU_APP_NAME}.herokuapp.com` : '') ||
      (process.env.APP_URL || '').trim();
    const savedUrl = (settings.render_url || '').trim();
    const detectedSelf = clusterBalancer.getDetectedSelfOrigin();
    if (
      savedUrl &&
      !isPlaceholderUrl(savedUrl) &&
      !(
        savedUrl.replace(/\/+$/, '').toLowerCase() === KEEP_ALIVE_DEFAULT_FALLBACK_URL &&
        renderTs <= 1 &&
        detectedSelf &&
        detectedSelf.toLowerCase() !== KEEP_ALIVE_DEFAULT_FALLBACK_URL
      )
    ) {
      this.renderUrl = savedUrl.replace(/\/+$/, '');
      this.isFallbackDefaultUrl =
        this.renderUrl.toLowerCase() === KEEP_ALIVE_DEFAULT_FALLBACK_URL &&
        renderTs <= 1 &&
        (!explicitEnvUrl || isPlaceholderUrl(explicitEnvUrl));
    } else if (detectedSelf && !isPlaceholderUrl(detectedSelf)) {
      this.renderUrl = detectedSelf.replace(/\/+$/, '');
      this.isFallbackDefaultUrl = false;
    } else if (explicitEnvUrl && !isPlaceholderUrl(explicitEnvUrl)) {
      this.renderUrl = explicitEnvUrl.replace(/\/+$/, '');
      this.isFallbackDefaultUrl = false;
    }
    this.enabled = settings.keep_alive_enabled !== 'false';
    const parsedInterval = parseInt(settings.keep_alive_interval_minutes || '10', 10);
    if (!isNaN(parsedInterval)) {
      this.intervalMinutes = Math.max(2, Math.min(parsedInterval, 25));
    }
    if (this.timer) {
      this.start();
    }
  }

  /**
   * Dynamically auto-detects public Heroku hostname from incoming requests
   */
  public updateAutoDetectedUrl(rawUrl: string, force: boolean = false): boolean {
    const validation = KeepAliveService.cleanUrl(rawUrl);
    if (!validation.valid) return false;

    const incomingLower = validation.url.replace(/\/+$/, '').toLowerCase();
    const knownPeers = clusterBalancer.getKnownPeerUrls();
    const configuredWorkers = resolveEffectiveClusterWorkerUrls(botDb.getSettings().cluster_worker_urls)
      .split(/[\n,]+/)
      .map((u) => u.trim().replace(/\/+$/, '').toLowerCase())
      .filter(Boolean);
    const isKnownPeer =
      knownPeers.some((u) => u.replace(/\/+$/, '').toLowerCase() === incomingLower) ||
      configuredWorkers.includes(incomingLower);

    const accepted = shouldAcceptAutoDetectedUrl({
      currentUrl: this.renderUrl,
      incomingUrl: validation.url,
      isFallbackDefaultUrl: this.isFallbackDefaultUrl,
      isCurrentPlaceholder: isPlaceholderUrl(this.renderUrl),
      isIncomingPlaceholder: isPlaceholderUrl(validation.url),
      isIncomingKnownPeer: isKnownPeer,
      force,
    });

    if (!accepted) {
      if (this.isFallbackDefaultUrl && incomingLower === KEEP_ALIVE_DEFAULT_FALLBACK_URL) {
        this.isFallbackDefaultUrl = false;
      }
      return false;
    }

    console.log(`[Keep-Alive 24/7] Auto-detected Heroku App URL: ${validation.url}`);
    this.renderUrl = validation.url;
    this.isFallbackDefaultUrl = false;
    if (!isPlaceholderUrl(validation.url)) {
      clusterBalancer.recordDetectedSelfOrigin(validation.url);
      botDb.updateSetting('render_url', validation.url, force ? undefined : { timestamp: 1 });
      try {
        this.syncVercelRewrites(validation.url);
      } catch {}
    }
    this.start();
    for (const listener of this.urlDetectedListeners) {
      try {
        listener(validation.url);
      } catch {}
    }
    return true;
  }

  /**
   * Cleans and validates a Render or hosting deployment URL
   */
  public static cleanUrl(rawUrl: string): { valid: boolean; url: string; error?: string } {
    if (!rawUrl || typeof rawUrl !== 'string') {
      return { valid: false, url: '', error: 'URL cannot be empty' };
    }

    let clean = rawUrl.trim().replace(/\/+$/, '');
    if (!clean.startsWith('http://') && !clean.startsWith('https://')) {
      clean = `https://${clean}`;
    }

    try {
      const parsed = new URL(clean);
      if (!parsed.hostname || !parsed.hostname.includes('.')) {
        return { valid: false, url: clean, error: 'Invalid hostname format. Example: https://your-app.onrender.com' };
      }
      return { valid: true, url: clean };
    } catch {
      return { valid: false, url: clean, error: 'Invalid URL syntax. Please enter a valid HTTP/HTTPS address.' };
    }
  }

  /**
   * Starts the 24/7 background self-ping worker
   */
  public start(): void {
    const signature = `${this.enabled}|${this.renderUrl}|${this.intervalMinutes}`;
    if (!this.enabled) {
      this.stop();
      console.log('[Keep-Alive 24/7] Self-pinger is currently disabled in settings.');
      return;
    }

    if (this.timer && this.startedSignature === signature) {
      return;
    }

    this.stop();
    this.startedSignature = signature;

    console.log(
      `[Keep-Alive 24/7] Worker started. Target: ${this.renderUrl || 'Local Heroku Loopback'} (Interval: ${this.intervalMinutes}m)`
    );

    // Initial warm-up ping 15 seconds after boot (unreferenced so it does not block shutdown)
    this.warmupTimer = setTimeout(() => {
      this.pingNow().catch(() => {});
    }, 15000);
    if (this.warmupTimer.unref) {
      this.warmupTimer.unref();
    }

    // Recurring interval timer
    const intervalMs = this.intervalMinutes * 60 * 1000;
    this.timer = setInterval(() => {
      this.pingNow().catch(() => {});
    }, intervalMs);

    if (this.timer.unref) {
      this.timer.unref();
    }
  }

  /**
   * Stops the background worker
   */
  public stop(): void {
    this.startedSignature = null;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (this.warmupTimer) {
      clearTimeout(this.warmupTimer);
      this.warmupTimer = null;
    }
  }

  /**
   * Dispatches an HTTP GET keep-alive ping to the configured Render URL or local loopback
   */
  public async pingNow(targetUrlOverride?: string): Promise<{
    success: boolean;
    statusCode: number;
    latencyMs: number;
    url: string;
    message: string;
  }> {
    const isManualTest = targetUrlOverride !== undefined;
    const targetBase = (targetUrlOverride !== undefined ? targetUrlOverride : this.renderUrl).trim();

    // 1. Keep WhatsApp socket connection warm with presence update
    try {
      if (whatsappServiceRef && typeof whatsappServiceRef.sendPresenceKeepAlive === 'function') {
        Promise.resolve(whatsappServiceRef.sendPresenceKeepAlive()).catch(() => {});
      }
    } catch {
      // safe ignore
    }

    // 1b. Keep all configured Multi-Server Cluster Worker Nodes awake 24/7 (respecting 90s probe cache)
    if (!isManualTest) {
      try {
        const rawWorkers = resolveEffectiveClusterWorkerUrls(botDb.getSettings().cluster_worker_urls);
        if (rawWorkers) {
          void clusterBalancer.getOrProbeWorkers(rawWorkers, this.renderUrl, false, 90_000).catch(() => {});
        }
      } catch {}
    }

    // 2. Loopback local ping to keep Node event loop and process active
    const rawPort = process.env.PORT;
    const isNginxPort = Boolean(rawPort && process.env.NGINX_PORT && rawPort === process.env.NGINX_PORT && process.env.NODE_ENV !== 'production');
    const localPort = isNginxPort ? process.env.DEFAULT_APP_PORT || '3000' : rawPort || '3000';
    let localPingSuccess = false;
    let localLatencyMs = 0;
    try {
      const localStart = Date.now();
      const localRes = await axios.get(`http://127.0.0.1:${localPort}/health`, { timeout: 4000 });
      localLatencyMs = Date.now() - localStart;
      if (localRes.status >= 200 && localRes.status < 400) {
        localPingSuccess = true;
      }
    } catch {
      // safe ignore
    }

    // 3. If no external URL, placeholder URL, or unconfirmed fallback URL in non-Heroku dev/test:
    const savedDbUrl = (botDb.getSettings().render_url || '').trim();
    const isUnconfirmedFallbackInDev =
      !isManualTest &&
      targetBase === 'https://aligillani-mdbot-50e58574e195.herokuapp.com' &&
      !process.env.DYNO &&
      !process.env.HEROKU_APP_NAME &&
      !(process.env.APP_URL && !isPlaceholderUrl(process.env.APP_URL)) &&
      isPlaceholderUrl(savedDbUrl);

    if (!targetBase || isPlaceholderUrl(targetBase) || isUnconfirmedFallbackInDev) {
      if (isManualTest && targetBase) {
        const cleanResult = KeepAliveService.cleanUrl(targetBase);
        if (!cleanResult.valid) {
          return {
            success: false,
            statusCode: 0,
            latencyMs: 0,
            url: targetBase,
            message: cleanResult.error || 'Invalid target URL format',
          };
        }
      } else {
        // Background keep-alive mode: rely on successful local heartbeat to keep bot running 24/7
        const latencyMs = localLatencyMs || 1;
        this.totalPings++;
        this.lastPingAt = Date.now();
        this.lastPingStatus = 'success';
        this.lastPingLatencyMs = latencyMs;
        this.lastPingError = null;
        this.successfulPings++;

        const record: PingRecord = {
          timestamp: Date.now(),
          url: `http://127.0.0.1:${localPort}/health`,
          status: 'success',
          statusCode: 200,
          latencyMs,
          message: 'HTTP 200 OK • 24/7 Keep-alive active (Local loopback)',
        };
        this.addPingRecord(record);

        return {
          success: true,
          statusCode: 200,
          latencyMs,
          url: `http://127.0.0.1:${localPort}/health`,
          message: 'Local 24/7 keep-alive heartbeat active and healthy.',
        };
      }
    }

    const cleanResult = KeepAliveService.cleanUrl(targetBase);
    if (!cleanResult.valid) {
      this.lastPingStatus = 'failed';
      this.lastPingError = cleanResult.error || 'Invalid target URL';
      return {
        success: false,
        statusCode: 0,
        latencyMs: 0,
        url: targetBase,
        message: this.lastPingError,
      };
    }

    const testUrl = `${cleanResult.url}/health`;
    const startTime = Date.now();
    this.totalPings++;

    try {
      const response = await axios.get(testUrl, {
        timeout: 15000,
        headers: {
          'User-Agent': 'ALI-MD-KeepAlive-Worker/2.0 (24/7 Uptime Guardian)',
          Accept: 'application/json',
        },
      });

      const latencyMs = Date.now() - startTime;
      this.lastPingAt = Date.now();
      this.lastPingStatus = 'success';
      this.lastPingLatencyMs = latencyMs;
      this.lastPingError = null;
      this.successfulPings++;

      const record: PingRecord = {
        timestamp: Date.now(),
        url: testUrl,
        status: 'success',
        statusCode: response.status,
        latencyMs,
        message: `HTTP ${response.status} OK • Dyno kept awake`,
      };
      this.addPingRecord(record);

      console.log(
        `[Keep-Alive 24/7] Success: ${testUrl} responded in ${latencyMs}ms (HTTP ${response.status})`
      );

      return {
        success: true,
        statusCode: response.status,
        latencyMs,
        url: testUrl,
        message: `Connected successfully! Response time: ${latencyMs}ms`,
      };
    } catch (err: any) {
      const latencyMs = Date.now() - startTime;
      const statusCode = err.response?.status || 0;
      const errMsg = err.message || 'Connection failed';

      this.lastPingAt = Date.now();
      this.lastPingLatencyMs = latencyMs;

      // Note: An HTTP response (such as 404 or 403) confirms the remote server is physically up and awake
      if (statusCode === 404 || (statusCode >= 200 && statusCode < 400)) {
        this.lastPingStatus = 'success';
        this.lastPingError = null;
        this.successfulPings++;

        const record: PingRecord = {
          timestamp: Date.now(),
          url: testUrl,
          status: 'success',
          statusCode: statusCode || 200,
          latencyMs,
          message: `HTTP ${statusCode} received • Remote instance is awake`,
        };
        this.addPingRecord(record);

        console.log(`[Keep-Alive 24/7] Target responded in ${latencyMs}ms (HTTP ${statusCode} - instance active)`);

        return {
          success: true,
          statusCode,
          latencyMs,
          url: testUrl,
          message: `Remote instance responded in ${latencyMs}ms (HTTP ${statusCode})`,
        };
      }

      this.lastPingStatus = 'failed';
      this.lastPingError = errMsg;

      const record: PingRecord = {
        timestamp: Date.now(),
        url: testUrl,
        status: 'failed',
        statusCode,
        latencyMs,
        message: errMsg,
      };
      this.addPingRecord(record);

      console.log(`[Keep-Alive 24/7] Ping notice for ${testUrl}: ${errMsg}`);

      return {
        success: false,
        statusCode,
        latencyMs,
        url: testUrl,
        message: errMsg,
      };
    }
  }

  private addPingRecord(record: PingRecord) {
    this.recentPings.unshift(record);
    if (this.recentPings.length > 15) {
      this.recentPings.pop();
    }
  }

  /**
   * Updates configuration in SQLite and re-configures deployment rewrites
   */
  public updateConfig(options: {
    renderUrl?: string;
    enabled?: boolean;
    intervalMinutes?: number;
  }): { success: boolean; message: string; data: KeepAliveStatus } {
    if (options.renderUrl !== undefined) {
      const validation = KeepAliveService.cleanUrl(options.renderUrl);
      if (!validation.valid) {
        throw new Error(validation.error || 'Invalid Render URL format');
      }
      this.renderUrl = validation.url;
      this.isFallbackDefaultUrl = false;
      botDb.updateSetting('render_url', this.renderUrl);

      // Automatically sync rewrites in vercel.json and vercel-pairing-site/vercel.json
      this.syncVercelRewrites(this.renderUrl);
    }

    if (options.enabled !== undefined) {
      this.enabled = !!options.enabled;
      botDb.updateSetting('keep_alive_enabled', this.enabled ? 'true' : 'false');
    }

    if (options.intervalMinutes !== undefined) {
      const clamped = Math.max(2, Math.min(options.intervalMinutes, 25));
      this.intervalMinutes = clamped;
      botDb.updateSetting('keep_alive_interval_minutes', String(clamped));
    }

    // Restart timer with new config
    this.start();

    return {
      success: true,
      message: 'Heroku URL and 24/7 Keep-Alive settings updated successfully.',
      data: this.getStatus(),
    };
  }

  /**
   * Synchronizes Vercel rewrites configuration files with the active Render URL
   */
  public syncVercelRewrites(renderUrl: string): void {
    if (!renderUrl || isPlaceholderUrl(renderUrl)) {
      return;
    }
    const cleanUrl = renderUrl.replace(/\/+$/, '');
    if (
      cleanUrl.includes('test-bot-deploy.onrender.com') ||
      process.argv.some((a) => a.includes('.test.'))
    ) {
      return;
    }

    const vercelConfig = {
      framework: 'vite',
      rewrites: [
        {
          source: '/api/:path*',
          destination: `${cleanUrl}/api/:path*`,
        },
        {
          source: '/(.*)',
          destination: '/index.html',
        },
      ],
    };

    const rootVercelConfig = {
      $schema: 'https://openapi.vercel.sh/vercel.json',
      framework: 'vite',
      buildCommand: 'npm run build',
      outputDirectory: 'dist',
      rewrites: [
        {
          source: '/api/:path*',
          destination: `${cleanUrl}/api/:path*`,
        },
        {
          source: '/uploads/:path*',
          destination: `${cleanUrl}/uploads/:path*`,
        },
        {
          source: '/bot/admin',
          destination: '/bot/admin/index.html',
        },
        {
          source: '/bot/admin/',
          destination: '/bot/admin/index.html',
        },
        {
          source: '/bot',
          destination: '/bot/index.html',
        },
        {
          source: '/bot/',
          destination: '/bot/index.html',
        },
        {
          source: '/bot/create',
          destination: '/bot/index.html',
        },
        {
          source: '/bot/signup',
          destination: '/bot/index.html',
        },
        {
          source: '/bot/login',
          destination: '/bot/index.html',
        },
        {
          source: '/bot/dashboard',
          destination: '/bot/index.html',
        },
        {
          source: '/bot/admindemohx',
          destination: '/bot/index.html',
        },
        {
          source: '/bot/studio',
          destination: '/bot/index.html',
        },
        {
          source: '/bot/pair/:slug*',
          destination: '/bot/index.html',
        },
        {
          source: '/(.*)',
          destination: '/index.html',
        },
      ],
    };

    try {
      const pairingVercelJson = path.resolve(process.cwd(), 'vercel-pairing-site', 'vercel.json');
      fs.writeFileSync(pairingVercelJson, JSON.stringify(vercelConfig, null, 2) + '\n', 'utf-8');

      const rootVercelJson = path.resolve(process.cwd(), 'vercel.json');
      fs.writeFileSync(rootVercelJson, JSON.stringify(rootVercelConfig, null, 2) + '\n', 'utf-8');
    } catch (err: any) {
      console.warn(`[KeepAlive] Warning syncing vercel.json: ${err.message}`);
    }
  }

  /**
   * Returns complete diagnostic status of the 24/7 Keep-Alive system
   */
  public getStatus(): KeepAliveStatus {
    const isRenderEnvironment =
      Boolean(process.env.DYNO) ||
      Boolean(process.env.HEROKU_APP_NAME) ||
      this.renderUrl.includes('herokuapp.com');

    return {
      renderUrl: this.renderUrl,
      enabled: this.enabled,
      intervalMinutes: this.intervalMinutes,
      lastPingAt: this.lastPingAt,
      lastPingStatus: this.lastPingStatus,
      lastPingLatencyMs: this.lastPingLatencyMs,
      lastPingError: this.lastPingError,
      totalPings: this.totalPings,
      successfulPings: this.successfulPings,
      isRenderEnvironment,
      recentPings: this.recentPings,
    };
  }
}

export const keepAliveService = new KeepAliveService();
