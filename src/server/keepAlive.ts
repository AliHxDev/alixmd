import fs from 'fs';
import path from 'path';
import axios from 'axios';
import { botDb } from './db.ts';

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

export class KeepAliveService {
  private renderUrl: string;
  private enabled: boolean;
  private intervalMinutes: number;
  private timer: NodeJS.Timeout | null = null;
  private warmupTimer: NodeJS.Timeout | null = null;
  private lastPingAt: number | null = null;
  private lastPingStatus: 'success' | 'failed' | 'idle' = 'idle';
  private lastPingLatencyMs: number = 0;
  private lastPingError: string | null = null;
  private totalPings: number = 0;
  private successfulPings: number = 0;
  private recentPings: PingRecord[] = [];

  constructor() {
    const settings = botDb.getSettings();
    this.renderUrl = (
      settings.render_url ||
      process.env.RENDER_EXTERNAL_URL ||
      'https://alixmd-mo4x.onrender.com'
    ).trim();
    this.enabled = settings.keep_alive_enabled !== 'false';
    const parsedInterval = parseInt(settings.keep_alive_interval_minutes || '10', 10);
    this.intervalMinutes = isNaN(parsedInterval) ? 10 : Math.max(2, Math.min(parsedInterval, 14));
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
    this.stop();

    if (!this.enabled) {
      console.log('[Keep-Alive 24/7] Self-pinger is currently disabled in settings.');
      return;
    }

    console.log(
      `[Keep-Alive 24/7] Worker started. Target: ${this.renderUrl} (Interval: ${this.intervalMinutes}m to prevent Render sleep)`
    );

    // Initial warm-up ping 25 seconds after boot (unreferenced so it does not block shutdown)
    this.warmupTimer = setTimeout(() => {
      this.pingNow().catch(() => {});
    }, 25000);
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
   * Dispatches an HTTP GET keep-alive ping to the configured Render URL
   */
  public async pingNow(targetUrlOverride?: string): Promise<{
    success: boolean;
    statusCode: number;
    latencyMs: number;
    url: string;
    message: string;
  }> {
    const targetBase = targetUrlOverride || this.renderUrl;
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
      this.lastPingStatus = 'failed';
      this.lastPingLatencyMs = latencyMs;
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

      console.warn(`[Keep-Alive 24/7] Ping notice for ${testUrl}: ${errMsg}`);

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
      botDb.updateSetting('render_url', this.renderUrl);

      // Automatically sync rewrites in vercel.json and vercel-pairing-site/vercel.json
      this.syncVercelRewrites(this.renderUrl);
    }

    if (options.enabled !== undefined) {
      this.enabled = !!options.enabled;
      botDb.updateSetting('keep_alive_enabled', this.enabled ? 'true' : 'false');
    }

    if (options.intervalMinutes !== undefined) {
      const clamped = Math.max(2, Math.min(options.intervalMinutes, 14));
      this.intervalMinutes = clamped;
      botDb.updateSetting('keep_alive_interval_minutes', String(clamped));
    }

    // Restart timer with new config
    this.start();

    return {
      success: true,
      message: 'Render URL and 24/7 Keep-Alive settings updated successfully.',
      data: this.getStatus(),
    };
  }

  /**
   * Synchronizes Vercel rewrites configuration files with the active Render URL
   */
  public syncVercelRewrites(renderUrl: string): void {
    const cleanUrl = renderUrl.replace(/\/+$/, '');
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
      buildCommand: 'cd vercel-pairing-site && npm install && npm run build',
      outputDirectory: 'vercel-pairing-site/dist',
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
      process.env.RENDER === 'true' ||
      !!process.env.RENDER_SERVICE_ID ||
      this.renderUrl.includes('onrender.com');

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
