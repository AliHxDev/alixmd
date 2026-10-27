import fs from 'fs';
import path from 'path';
import pino from 'pino';
import axios from 'axios';
import sharp from 'sharp';
import baileysPkg, {
  DisconnectReason,
  useMultiFileAuthState,
  makeCacheableSignalKeyStore,
  Browsers,
  generateWAMessageFromContent,
  prepareWAMessageMedia,
  proto,
  type WASocket,
  type ConnectionState,
} from '@whiskeysockets/baileys';
import {
  CONNECTION_WELCOME_MESSAGE,
  extractMessageContentText,
  handleCommand,
  isMenuCommand,
  getCategorySubmenuMessage,
  DEFAULT_MENU_IMAGE_URL,
} from '../bot/commands.ts';
import { normalizePhoneNumber, sanitizePairingCode } from '../utils/phone.ts';
import { botDb, type AutoJoinRecord } from './db.ts';

const makeWASocket: any = (baileysPkg as any).default || baileysPkg;

export interface LogEntry {
  id: string;
  timestamp: string;
  message: string;
  type: 'info' | 'success' | 'warn' | 'error';
}

export interface BotStatus {
  connected: boolean;
  connectionState: 'idle' | 'pairing' | 'connecting' | 'open' | 'close';
  pairingCode: string | null;
  phoneNumber: string | null;
  userJid: string | null;
  connectedAt: number | null;
  processUptimeSeconds: number;
  logs: LogEntry[];
  hasSession: boolean;
  workerStatus: 'operational' | 'restarting' | 'stopped';
  processedMessagesCount: number;
  executedCommandsCount: number;
  lastActivityAt: number | null;
  sessionHealth: 'Optimal' | 'Degraded' | 'Offline';
}

// In-memory cache for normalized WhatsApp menu images to ensure 0ms command latency
interface ImageCacheEntry {
  buffer: Buffer;
  timestamp: number;
}
const menuImageCache = new Map<string, ImageCacheEntry>();
const IMAGE_CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour

export function invalidateMenuImageCache(url?: string): void {
  if (url) {
    menuImageCache.delete(url.trim());
  } else {
    menuImageCache.clear();
  }
}

let cachedFallbackBanner: Buffer | null = null;
export function getFallbackBannerBuffer(): Buffer | null {
  if (cachedFallbackBanner && cachedFallbackBanner.length > 0) {
    return cachedFallbackBanner;
  }
  const bannerPath = path.resolve(process.cwd(), 'data', 'assets', 'default_menu_banner.jpg');
  if (fs.existsSync(bannerPath)) {
    try {
      cachedFallbackBanner = fs.readFileSync(bannerPath);
      return cachedFallbackBanner;
    } catch {
      // fallback
    }
  }
  return null;
}

/**
 * Resilient image buffer resolver for Baileys media messages.
 * Normalizes input (AVIF, WebP, PNG, base64, uploads, remote URLs) into a clean,
 * standard WhatsApp MMS-compliant JPEG buffer (< 150 KB) and caches it in RAM.
 */
export async function resolveImageBuffer(imgSrc: string): Promise<Buffer | null> {
  if (!imgSrc || typeof imgSrc !== 'string') {
    return getFallbackBannerBuffer();
  }
  const clean = imgSrc.trim();
  if (!clean) {
    return getFallbackBannerBuffer();
  }

  // 1. Check in-memory RAM cache for 0ms instantaneous response
  const cached = menuImageCache.get(clean);
  if (cached && Date.now() - cached.timestamp < IMAGE_CACHE_TTL_MS) {
    return cached.buffer;
  }

  let rawBuffer: Buffer | null = null;

  try {
    // 2. Base64 Data URI
    if (clean.startsWith('data:image/')) {
      const parts = clean.split(',');
      if (parts.length > 1) {
        rawBuffer = Buffer.from(parts[1], 'base64');
      }
    }
    // 3. Local uploads path (e.g. /uploads/menu_banner.jpg)
    else if (clean.startsWith('/uploads/') || clean.startsWith('uploads/')) {
      const filename = clean.replace(/^\/?uploads\//, '');
      const localPath = path.resolve(process.cwd(), 'data', 'uploads', filename);
      if (fs.existsSync(localPath)) {
        rawBuffer = fs.readFileSync(localPath);
      }
    }
    // 4. Absolute or relative disk file path
    else if (fs.existsSync(clean)) {
      rawBuffer = fs.readFileSync(clean);
    }
    // 5. Remote HTTP/HTTPS URL
    else if (clean.startsWith('http://') || clean.startsWith('https://')) {
      try {
        const response = await axios.get(clean, {
          responseType: 'arraybuffer',
          timeout: 6000,
          headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
            'Accept': 'image/jpeg,image/png,image/*;q=0.8,*/*;q=0.5',
            'Accept-Language': 'en-US,en;q=0.9',
          },
        });

        if (response.status >= 200 && response.status < 300 && response.data) {
          rawBuffer = Buffer.from(response.data);
        }
      } catch (httpErr: any) {
        console.warn(`[resolveImageBuffer] Remote fetch warning for ${clean}: ${httpErr.message}`);
      }
    }
  } catch (err: any) {
    console.warn(`[resolveImageBuffer] Error resolving source ${clean}: ${err.message}`);
  }

  // 6. Convert & normalize raw buffer to WhatsApp-compliant standard JPEG via Sharp
  if (rawBuffer && rawBuffer.length > 0) {
    try {
      const normalizedJpeg = await sharp(rawBuffer)
        .resize({ width: 1280, height: 720, fit: 'inside', withoutEnlargement: true })
        .jpeg({ quality: 85, mozjpeg: false })
        .toBuffer();

      menuImageCache.set(clean, {
        buffer: normalizedJpeg,
        timestamp: Date.now(),
      });
      return normalizedJpeg;
    } catch (sharpErr: any) {
      console.warn(`[resolveImageBuffer] Sharp normalization error: ${sharpErr.message}`);
      // If already JPEG buffer
      if (rawBuffer[0] === 0xff && rawBuffer[1] === 0xd8) {
        menuImageCache.set(clean, { buffer: rawBuffer, timestamp: Date.now() });
        return rawBuffer;
      }
    }
  }

  // 7. Offline fallback: return bundled local banner so bot never fails to show picture
  const fallback = getFallbackBannerBuffer();
  if (fallback) {
    menuImageCache.set(clean, { buffer: fallback, timestamp: Date.now() });
    return fallback;
  }

  return null;
}

class WhatsAppService {
  private sock: WASocket | null = null;
  private sessionDir =
    process.env.SESSION_DIR ||
    (process.env.DATA_DIR
      ? path.join(process.env.DATA_DIR, 'session')
      : path.resolve(process.cwd(), 'data', 'session'));
  private connectionState: 'idle' | 'pairing' | 'connecting' | 'open' | 'close' = 'idle';
  private pairingCode: string | null = null;
  private phoneNumber: string | null = null;
  private userJid: string | null = null;
  private connectedAt: number | null = null;
  private processStartTime = Date.now();
  private welcomeMessageSent = false;
  private logs: LogEntry[] = [];
  private reconnectTimeout: NodeJS.Timeout | null = null;
  private isInitializing = false;
  private isPairingInProgress = false;
  private isResetting = false;
  private processedMessageIds = new Set<string>();
  private botSentMessageIds = new Set<string>();
  private reconnectAttempts = 0;
  private watchdogInterval: NodeJS.Timeout | null = null;

  // Metrics for admin monitoring
  private processedMessagesCount = 0;
  private executedCommandsCount = 0;
  private lastActivityAt: number | null = null;
  private workerStatus: 'operational' | 'restarting' | 'stopped' = 'operational';

  constructor() {
    this.addLog('ALI-MD BOT engine initialized.', 'info');
    // First, attempt automatic restoration of existing session credentials & cryptographic keys
    this.restoreSessionIfNeeded();

    if (this.hasRegisteredSession()) {
      this.addLog('Existing authenticated session found. Connecting automatically...', 'info');
      this.initWhatsApp().catch((err) => {
        this.addLog(`Auto-reconnect error: ${err.message}`, 'error');
      });
    } else {
      this.addLog('Bot ready for pairing. Connect your number via Vercel pairing portal.', 'info');
    }

    // Start 24/7 continuous connection watchdog
    this.startWatchdog();

    // Warm up menu banner in RAM cache for instantaneous 0ms response
    resolveImageBuffer(DEFAULT_MENU_IMAGE_URL).catch(() => {});
  }

  /**
   * Continuous 24/7 watchdog: verifies socket liveness, recovers from silent drops,
   * and prevents bot from remaining offline when idle.
   */
  private startWatchdog(): void {
    if (this.watchdogInterval) {
      clearInterval(this.watchdogInterval);
    }

    this.watchdogInterval = setInterval(() => {
      try {
        // 1. If has registered session but connection is not open and no active reconnect is running
        if (
          this.hasRegisteredSession() &&
          this.connectionState !== 'open' &&
          !this.isInitializing &&
          !this.isPairingInProgress &&
          !this.isResetting
        ) {
          if (!this.reconnectTimeout) {
            this.addLog('Watchdog detected idle disconnected state. Auto-recovering session...', 'info');
            this.initWhatsApp().catch((err) => {
              this.addLog(`Watchdog recovery notice: ${err.message}`, 'warn');
            });
          }
        }

        // 2. If connected, verify socket WebSocket readiness and send keepalive probe
        if (this.connectionState === 'open' && this.sock) {
          const wsState = (this.sock as any).ws?.readyState;
          // WebSocket readyState: 0=CONNECTING, 1=OPEN, 2=CLOSING, 3=CLOSED
          if (wsState === 2 || wsState === 3) {
            this.addLog('Watchdog detected dead WebSocket channel. Triggering instant reconnect...', 'warn');
            this.connectionState = 'close';
            this.initWhatsApp().catch((err) => {
              this.addLog(`Watchdog socket revive error: ${err.message}`, 'error');
            });
          }
        }
      } catch (err: any) {
        console.warn(`[Watchdog Error] ${err.message}`);
      }
    }, 25000);

    if (this.watchdogInterval.unref) {
      this.watchdogInterval.unref();
    }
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
            this.phoneNumber = creds.me.id.split(':')[0];
            this.userJid = `${this.phoneNumber}@s.whatsapp.net`;
            if (this.phoneNumber) {
              this.syncSessionFilesToDatabase(this.phoneNumber);
            }
          }
        } catch {
          // ignore
        }
        return true;
      }

      // 1. PRIMARY: Restore ALL auth files (keys, pre-keys, creds) from SQLite database
      try {
        const latestBackup = botDb.getLatestSessionBackup();
        const activeSessionId = latestBackup?.session_id || latestBackup?.phone_number || 'primary';
        let authFiles = botDb.getSessionAuthFiles(activeSessionId);
        if (authFiles.length === 0) {
          authFiles = botDb.getAllSessionAuthFiles();
        }

        if (authFiles.length > 0) {
          for (const af of authFiles) {
            fs.writeFileSync(path.join(this.sessionDir, af.file_name), af.file_content, 'utf-8');
          }

          if (fs.existsSync(credsPath)) {
            const raw = fs.readFileSync(credsPath, 'utf-8');
            const creds = JSON.parse(raw);
            if (creds?.me?.id) {
              this.phoneNumber = creds.me.id.split(':')[0];
              this.userJid = `${this.phoneNumber}@s.whatsapp.net`;
            } else if (latestBackup?.phone_number) {
              this.phoneNumber = latestBackup.phone_number;
              this.userJid = latestBackup.user_jid || `${this.phoneNumber}@s.whatsapp.net`;
            }
            this.addLog(`⚡ Automatically restored complete WhatsApp session (+${this.phoneNumber || 'paired'}) with ${authFiles.length} cryptographic keys from database!`, 'success');
            return true;
          }
        }
      } catch (err: any) {
        this.addLog(`Notice: Could not restore full keys from SQLite: ${err.message}`, 'warn');
      }

      // 2. Full filesystem archive in data/session_full_backup.json
      const fullBackupFile = path.resolve(process.cwd(), 'data', 'session_full_backup.json');
      if (fs.existsSync(fullBackupFile)) {
        try {
          const raw = fs.readFileSync(fullBackupFile, 'utf-8');
          const parsed = JSON.parse(raw);
          if (parsed?.keys && typeof parsed.keys === 'object') {
            for (const [fname, content] of Object.entries(parsed.keys)) {
              fs.writeFileSync(path.join(this.sessionDir, fname), content as string, 'utf-8');
            }
            if (parsed.phoneNumber) {
              this.phoneNumber = parsed.phoneNumber;
              this.userJid = parsed.userJid || `${this.phoneNumber}@s.whatsapp.net`;
            }
            this.addLog(`⚡ Automatically restored WhatsApp session (+${this.phoneNumber || 'paired'}) from full archive!`, 'success');
            return true;
          }
        } catch {
          // ignore
        }
      }

      // 3. Fallback: SQLite session_backups table
      try {
        const backup = botDb.getLatestSessionBackup();
        if (backup && backup.creds_json) {
          const credsObj = JSON.parse(backup.creds_json);
          if (credsObj?.registered || credsObj?.me) {
            fs.writeFileSync(credsPath, backup.creds_json, 'utf-8');
            if (backup.phone_number) {
              this.phoneNumber = backup.phone_number;
              this.userJid = backup.user_jid || `${this.phoneNumber}@s.whatsapp.net`;
            }
            this.addLog(`⚡ Automatically restored WhatsApp session (+${backup.phone_number || 'paired'}) from database backup!`, 'success');
            return true;
          }
        }
      } catch (err: any) {
        this.addLog(`Notice: Could not restore session from SQLite: ${err.message}`, 'warn');
      }

      // 4. Local fallback file data/session_backup.json
      const backupFile = path.resolve(process.cwd(), 'data', 'session_backup.json');
      if (fs.existsSync(backupFile)) {
        try {
          const raw = fs.readFileSync(backupFile, 'utf-8');
          const parsed = JSON.parse(raw);
          if (parsed?.credsRaw) {
            const credsObj = JSON.parse(parsed.credsRaw);
            if (credsObj?.registered || credsObj?.me) {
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
              this.phoneNumber = parsed.me.id.split(':')[0];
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

  /**
   * Mirrors all Baileys authentication files (creds & Signal cryptographic keys)
   * into persistent SQLite database and data/session_full_backup.json
   */
  public syncSessionFilesToDatabase(phone: string): void {
    if (!fs.existsSync(this.sessionDir)) return;
    try {
      const files = fs.readdirSync(this.sessionDir);
      const fullArchive: Record<string, string> = {};

      for (const f of files) {
        if (f.endsWith('.json')) {
          const filePath = path.join(this.sessionDir, f);
          try {
            const content = fs.readFileSync(filePath, 'utf-8');
            botDb.saveSessionAuthFile(phone, f, content);
            fullArchive[f] = content;
          } catch {
            // ignore individual read issue
          }
        }
      }

      const dataDir = path.resolve(process.cwd(), 'data');
      if (!fs.existsSync(dataDir)) {
        fs.mkdirSync(dataDir, { recursive: true });
      }
      fs.writeFileSync(
        path.join(dataDir, 'session_full_backup.json'),
        JSON.stringify(
          {
            phoneNumber: phone,
            userJid: this.userJid,
            keys: fullArchive,
            updatedAt: Date.now(),
          },
          null,
          2
        )
      );
    } catch (err: any) {
      console.warn(`[syncSessionFilesToDatabase] ${err.message}`);
    }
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

  public hasRegisteredSession(): boolean {
    const credsPath = path.join(this.sessionDir, 'creds.json');
    if (!fs.existsSync(credsPath)) return false;
    try {
      const raw = fs.readFileSync(credsPath, 'utf-8');
      const creds = JSON.parse(raw);
      return creds?.registered === true || !!(creds?.me?.id);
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

  public getStatus(): BotStatus {
    const hasSession = this.hasRegisteredSession();
    const processUptimeSeconds = Math.floor((Date.now() - this.processStartTime) / 1000);

    let sessionHealth: 'Optimal' | 'Degraded' | 'Offline' = 'Offline';
    if (this.connectionState === 'open') {
      sessionHealth = 'Optimal';
    } else if (this.connectionState === 'connecting' || this.connectionState === 'pairing') {
      sessionHealth = 'Degraded';
    }

    return {
      connected: this.connectionState === 'open',
      connectionState: this.connectionState,
      pairingCode: this.pairingCode,
      phoneNumber: this.phoneNumber,
      userJid: this.userJid,
      connectedAt: this.connectedAt,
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
    return this.sock !== null && this.connectionState === 'open';
  }

  public sendPresenceKeepAlive(): void {
    if (this.sock && this.connectionState === 'open') {
      try {
        (this.sock as any).sendPresenceUpdate?.('available').catch(() => {});
      } catch {}
    }
  }

  /**
   * Sends modern WhatsApp interactive native-flow buttons & selectable list messages.
   * Gracefully falls back to template/standard buttons or clean text if rejected by client.
   */
  public async sendInteractiveMessage(
    sock: WASocket,
    remoteJid: string,
    options: {
      bodyText: string;
      title?: string;
      footer?: string;
      imageBuffer?: Buffer | null;
      buttons: Array<{
        name: 'quick_reply' | 'cta_url' | 'single_select';
        buttonParamsJson: string;
      }>;
      contextInfo?: any;
      mentions?: string[];
      quoted?: any;
      fallbackPayload?: any;
    }
  ): Promise<any> {
    try {
      let headerObj: any = {
        title: options.title || '',
        hasMediaAttachment: false,
      };

      if (options.imageBuffer && options.imageBuffer.length > 0 && typeof (sock as any).waUploadToServer === 'function') {
        try {
          const media = await prepareWAMessageMedia(
            { image: options.imageBuffer },
            { upload: (sock as any).waUploadToServer }
          );
          if (media?.imageMessage) {
            headerObj = {
              title: options.title || '',
              hasMediaAttachment: true,
              imageMessage: media.imageMessage,
            };
          }
        } catch (mediaErr: any) {
          console.warn(`[sendInteractiveMessage] Media prep warning: ${mediaErr?.message}`);
        }
      }

      const interactiveMessage = proto.Message.InteractiveMessage.create({
        body: proto.Message.InteractiveMessage.Body.create({ text: options.bodyText }),
        footer: proto.Message.InteractiveMessage.Footer.create({
          text: options.footer || '⚡ ALI-MD BOT • 24/7 Active',
        }),
        header: proto.Message.InteractiveMessage.Header.create(headerObj),
        nativeFlowMessage: proto.Message.InteractiveMessage.NativeFlowMessage.create({
          buttons: options.buttons,
        }),
        ...(options.contextInfo ? { contextInfo: options.contextInfo } : {}),
      });

      const messageContent = {
        viewOnceMessage: {
          message: {
            messageContextInfo: {
              deviceListMetadata: {},
              deviceListMetadataVersion: 2,
            },
            interactiveMessage,
          },
        },
      };

      const waMsg = generateWAMessageFromContent(remoteJid, messageContent, {
        quoted: options.quoted,
        userJid: sock.user?.id || this.userJid || '123456789@s.whatsapp.net',
      } as any);

      await sock.relayMessage(remoteJid, waMsg.message!, {
        messageId: waMsg.key.id!,
      });

      return waMsg;
    } catch (interactiveErr: any) {
      console.warn(`[sendInteractiveMessage] Interactive message relay notice: ${interactiveErr?.message}, using fallback.`);
      if (options.fallbackPayload) {
        return await sock.sendMessage(remoteJid, options.fallbackPayload, { quoted: options.quoted });
      }
      return await sock.sendMessage(
        remoteJid,
        {
          text: options.bodyText,
          ...(options.contextInfo ? { contextInfo: options.contextInfo } : {}),
          ...(options.mentions ? { mentions: options.mentions } : {}),
        },
        { quoted: options.quoted }
      );
    }
  }

  public async initWhatsApp(forPairingNumber?: string): Promise<WASocket> {
    if (this.isInitializing) {
      await new Promise((r) => setTimeout(r, 600));
    }
    this.isInitializing = true;

    try {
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

      this.connectionState = forPairingNumber ? 'pairing' : 'connecting';
      this.addLog(`Connecting to WhatsApp servers (Ubuntu Chrome identity)...`, 'info');

      // Use makeCacheableSignalKeyStore to prevent signal key caching desyncs
      const sock = makeWASocket({
        auth: {
          creds: state.creds,
          keys: makeCacheableSignalKeyStore(state.keys, logger),
        },
        logger,
        printQRInTerminal: false,
        browser: Browsers.ubuntu('Chrome'), // Canonical supported browser identity for pairing code
        syncFullHistory: false,
        markOnlineOnConnect: true,
        generateHighQualityLinkPreview: true,
        connectTimeoutMs: 60000,
        defaultQueryTimeoutMs: 60000,
        keepAliveIntervalMs: 15000,
      });

      this.sock = sock;

      // Ensure credentials are saved to disk as soon as Baileys updates them and synced to SQLite
      const syncCredentialsBackup = async () => {
        try {
          await saveCreds();
          const credsPath = path.join(this.sessionDir, 'creds.json');
          if (fs.existsSync(credsPath)) {
            const raw = fs.readFileSync(credsPath, 'utf-8');
            const creds = JSON.parse(raw);
            if (creds && (creds.registered || creds.me)) {
              const phone = creds.me?.id ? creds.me.id.split(':')[0] : (this.phoneNumber || 'primary');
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

              // Indestructible key persistence: Sync all signal key files and creds into SQLite
              this.syncSessionFilesToDatabase(phone);

              const dataDir = path.resolve(process.cwd(), 'data');
              if (!fs.existsSync(dataDir)) {
                fs.mkdirSync(dataDir, { recursive: true });
              }
              const backupFile = path.join(dataDir, 'session_backup.json');
              fs.writeFileSync(
                backupFile,
                JSON.stringify({
                  phoneNumber: phone,
                  userJid,
                  credsRaw: raw,
                  sessionString,
                  updatedAt: Date.now(),
                }, null, 2)
              );
            }
          }
        } catch (err: any) {
          console.warn(`[syncCredentialsBackup] ${err.message}`);
        }
      };

      sock.ev.on('creds.update', syncCredentialsBackup);

      sock.ev.on('connection.update', async (update: Partial<ConnectionState>) => {
        const { connection, lastDisconnect } = update;

        if (connection === 'open') {
          this.connectionState = 'open';
          this.workerStatus = 'operational';
          this.connectedAt = Date.now();
          this.lastActivityAt = Date.now();
          this.pairingCode = null; // Clear code upon connect
          this.isPairingInProgress = false;
          this.reconnectAttempts = 0; // Reset backoff counter on successful connection

          const meId = sock.user?.id || '';
          this.userJid = meId ? meId.split(':')[0] + '@s.whatsapp.net' : null;
          this.phoneNumber = meId ? meId.split(':')[0] : this.phoneNumber;

          if (this.phoneNumber) {
            botDb.upsertConnectedAccount({
              phoneNumber: this.phoneNumber,
              userJid: this.userJid,
              displayName: sock.user?.name || 'ALI-MD Paired Account',
              status: 'active',
            });
          }

          this.addLog('Your bot is successfully connected and operational 24/7! ✅', 'success');

          // Send automatic connection message once per session
          if (!this.welcomeMessageSent && this.userJid) {
            this.welcomeMessageSent = true;
            try {
              await sock.sendMessage(this.userJid, { text: CONNECTION_WELCOME_MESSAGE });
              this.addLog('Automatic welcome message sent to paired WhatsApp account.', 'success');
            } catch (err: any) {
              this.addLog(`Welcome message notice: ${err.message}`, 'warn');
            }
          }

          // Trigger automatic joining/following of configured WhatsApp Channels & Groups
          const autoJoinEnabled = botDb.getSettings().auto_join_on_connect_enabled !== 'false';
          if (autoJoinEnabled) {
            setTimeout(() => {
              this.triggerAutoJoinAll().catch((err) => {
                this.addLog(`Auto-join background notice: ${err.message}`, 'warn');
              });
            }, 1200);
          }
        } else if (connection === 'close') {
          this.connectionState = 'close';
          this.connectedAt = null;

          const statusCode = (lastDisconnect?.error as any)?.output?.statusCode;
          this.addLog(`Connection closed (code: ${statusCode || 'unknown'})`, 'warn');

          // Check reason for disconnection
          if (statusCode === DisconnectReason.loggedOut) {
            const loggedOutPhone = this.phoneNumber;
            this.addLog('WhatsApp session was logged out or unlinked. Resetting session credentials...', 'warn');
            this.connectionState = 'idle';
            this.pairingCode = null;
            this.userJid = null;
            this.phoneNumber = null;
            this.connectedAt = null;
            this.welcomeMessageSent = false;
            this.cleanSessionFolder();
            if (loggedOutPhone) {
              botDb.deleteSessionBackup(loggedOutPhone);
              botDb.deleteSessionAuthFiles(loggedOutPhone);
              botDb.upsertConnectedAccount({
                phoneNumber: loggedOutPhone,
                status: 'disconnected',
              });
            }
            try {
              const b1 = path.resolve(process.cwd(), 'data', 'session_backup.json');
              if (fs.existsSync(b1)) fs.unlinkSync(b1);
              const b2 = path.resolve(process.cwd(), 'data', 'session_full_backup.json');
              if (fs.existsSync(b2)) fs.unlinkSync(b2);
            } catch {}
            botDb.logAudit('SESSION_LOGOUT', `WhatsApp session for ${loggedOutPhone ? `+${loggedOutPhone}` : 'active account'} logged out and cleaned`);
            this.addLog('Session reset cleanly. Ready for re-linking anytime.', 'info');
          } else if (statusCode === DisconnectReason.restartRequired || statusCode === 515) {
            // CRITICAL: Status code 515 (restartRequired) is sent by WhatsApp server immediately after
            // the user enters the pairing code into their phone. WhatsApp asks the companion client to restart
            // with the newly paired credentials. We MUST reconnect immediately within 400ms.
            this.addLog('Pairing accepted by WhatsApp! Finalizing connection...', 'info');
            this.connectionState = 'connecting';
            if (this.reconnectTimeout) clearTimeout(this.reconnectTimeout);
            this.reconnectTimeout = setTimeout(() => {
              this.reconnectTimeout = null;
              this.initWhatsApp().catch((err) => {
                this.addLog(`Finalize connection error: ${err.message}`, 'error');
              });
            }, 400);
          } else if (!this.isResetting) {
            // Exponential backoff automatic recovery for network drops, timeouts, or server restarts
            this.reconnectAttempts++;
            const backoffDelay = Math.min(2500 * Math.pow(1.3, Math.min(this.reconnectAttempts, 8)), 45000);
            this.addLog(
              `Auto-reconnecting to WhatsApp in ${(backoffDelay / 1000).toFixed(1)}s (recovery attempt #${this.reconnectAttempts})...`,
              'info'
            );
            this.connectionState = 'connecting';
            if (this.reconnectTimeout) clearTimeout(this.reconnectTimeout);
            this.reconnectTimeout = setTimeout(() => {
              this.reconnectTimeout = null;
              this.initWhatsApp().catch((err) => {
                this.addLog(`Reconnection attempt #${this.reconnectAttempts} failed: ${err.message}`, 'error');
              });
            }, backoffDelay);
          } else {
            this.connectionState = 'idle';
          }
        } else if (connection === 'connecting') {
          if (this.connectionState !== 'pairing') {
            this.connectionState = 'connecting';
          }
        }
      });

      // Automatic command handler & message inbox tracker
      sock.ev.on('messages.upsert', async ({ messages }: { messages: any[]; type: any }) => {
        for (const msg of messages) {
          try {
            if (!msg || !msg.message) continue;

            const msgId = msg.key?.id;

            // Prevent infinite reply loops: Ignore messages that were dispatched by the bot itself
            if (msgId && this.botSentMessageIds.has(msgId)) {
              continue;
            }

            // Prevent duplicate message processing
            if (msgId && this.processedMessageIds.has(msgId)) continue;
            if (msgId) {
              this.processedMessageIds.add(msgId);
              if (this.processedMessageIds.size > 2000) {
                const first = this.processedMessageIds.values().next().value;
                if (first) this.processedMessageIds.delete(first);
              }
            }

            const remoteJid = msg.key?.remoteJid;
            if (!remoteJid || remoteJid === 'status@broadcast' || remoteJid.endsWith('@broadcast')) {
              continue;
            }

            // Extract message content including unwrapping ephemeral and viewOnce messages
            const rawText = extractMessageContentText(msg.message);
            if (!rawText) continue;

            this.processedMessagesCount++;
            this.lastActivityAt = Date.now();

            const senderName = msg.pushName || (msg.key?.fromMe ? 'Owner' : 'User');
            const trimmed = rawText.trim();
            const configuredPrefix = (botDb.getSettings().prefix || '.');
            const isCommand = trimmed.startsWith(configuredPrefix) || trimmed.startsWith('.');

            // Save incoming message asynchronously in background so command processing is never blocked
            setImmediate(() => {
              try {
                botDb.saveMessage({
                  id: msgId || `in_${Date.now()}_${Math.random()}`,
                  sessionId: this.phoneNumber || 'primary',
                  remoteJid,
                  chatName: remoteJid.endsWith('@g.us') ? 'Group Chat' : senderName,
                  senderName,
                  text: rawText,
                  direction: 'in',
                  isCommand,
                  timestamp: Date.now(),
                });
              } catch (saveErr: any) {
                console.warn(`[saveMessage:in] ${saveErr?.message}`);
              }
            });

            // If not a command, we are done saving
            if (!isCommand) continue;

            // Route command through the command parser (with dynamic JS & template support)
            const cmdName = trimmed.split(/\s+/)[0];
            const chatDisplay = remoteJid.endsWith('@g.us')
              ? '[Group Chat]'
              : remoteJid.replace('@s.whatsapp.net', '');

            // Route command through the command parser (with dynamic JS & template support)
            const responseText = await Promise.resolve(
              handleCommand(rawText, {
                senderName,
                isWhatsappConnected: true,
                startTime: this.processStartTime,
                sock,
                rawMessage: msg,
                remoteJid,
                senderJid: msg.key?.participant || remoteJid,
                onMessageSent: (sentId: string, text: string) => {
                  this.botSentMessageIds.add(sentId);
                  setImmediate(() => {
                    try {
                      botDb.saveMessage({
                        id: sentId,
                        sessionId: this.phoneNumber || 'primary',
                        remoteJid,
                        chatName: chatDisplay,
                        senderName: 'ALI-MD BOT',
                        text,
                        direction: 'out',
                        isCommand: true,
                        timestamp: Date.now(),
                      });
                    } catch (err: any) {
                      console.warn(`[saveMessage:onSent] ${err?.message}`);
                    }
                  });
                  this.executedCommandsCount++;
                  this.addLog(
                    `⚡ Executed "${cmdName}" for ${senderName} in ${chatDisplay}`,
                    'success'
                  );
                },
              })
            );

            if (!responseText) continue;

            this.executedCommandsCount++;

            this.addLog(
              `⚡ Executed "${cmdName}" for ${senderName} in ${chatDisplay}`,
              'success'
            );

            const isMenu = isMenuCommand(rawText, configuredPrefix);
            const currentSettings = botDb.getSettings();
            const menuImageEnabled = currentSettings.menu_image_enabled !== 'false';
            const menuImageUrl = (currentSettings.menu_image_url || DEFAULT_MENU_IMAGE_URL).trim();

            // Official Channel / Newsletter Forwarding context
            const forwardChannelEnabled = currentSettings.menu_forward_channel_enabled !== 'false';
            let channelJid = (currentSettings.menu_forward_channel_jid || '').trim();
            const channelName = (currentSettings.menu_forward_channel_name || currentSettings.bot_name || 'Official WhatsApp Channel').trim();

            if (!channelJid) {
              try {
                const autoJoins = botDb.getAutoJoins();
                const firstChannel = autoJoins.find((j) => j.type === 'channel' && j.resolved_jid);
                if (firstChannel?.resolved_jid) {
                  channelJid = firstChannel.resolved_jid;
                } else {
                  channelJid = '120363403978278535@newsletter';
                }
              } catch {
                channelJid = '120363403978278535@newsletter';
              }
            }

            let messagePayload: any = { text: responseText };
            let hasImageAttachment = false;

            if (isMenu && menuImageEnabled && menuImageUrl) {
              const imageBuffer = await resolveImageBuffer(menuImageUrl);
              if (imageBuffer && imageBuffer.length > 0) {
                messagePayload = {
                  image: imageBuffer,
                  caption: responseText,
                  mimetype: 'image/jpeg',
                };
                hasImageAttachment = true;
              } else {
                this.addLog(`Notice: Sending text menu (menu banner unavailable)`, 'info');
              }
            }

            // Determine interactive buttons based on command type
            let interactiveButtons: Array<{
              name: 'quick_reply' | 'cta_url' | 'single_select';
              buttonParamsJson: string;
            }> = [];

            const channelLink = (
              currentSettings.menu_forward_channel_link ||
              'https://whatsapp.com/channel/120363403978278535@newsletter'
            ).trim();

            if (isMenu) {
              interactiveButtons = [
                {
                  name: 'quick_reply',
                  buttonParamsJson: JSON.stringify({
                    display_text: '⚡ Alive Status',
                    id: `${configuredPrefix}alive`,
                  }),
                },
                {
                  name: 'quick_reply',
                  buttonParamsJson: JSON.stringify({
                    display_text: '🏓 Speed Ping',
                    id: `${configuredPrefix}ping`,
                  }),
                },
                {
                  name: 'quick_reply',
                  buttonParamsJson: JSON.stringify({
                    display_text: '👑 Owner Info',
                    id: `${configuredPrefix}owner`,
                  }),
                },
                {
                  name: 'single_select',
                  buttonParamsJson: JSON.stringify({
                    title: '📂 Browse Categories',
                    sections: [
                      {
                        title: 'Command Categories',
                        highlight_label: '⚡ Instant',
                        rows: [
                          {
                            header: '🛠️ General',
                            title: 'General Commands',
                            description: 'Alive, ping, rules, info, runtime',
                            id: `${configuredPrefix}general`,
                          },
                          {
                            header: '👥 Group',
                            title: 'Group Controls',
                            description: 'Tagall, hidetag, admins, link',
                            id: `${configuredPrefix}group`,
                          },
                          {
                            header: '🎮 Fun',
                            title: 'Fun & Entertainment',
                            description: 'Jokes, quotes, facts, 8ball, coin',
                            id: `${configuredPrefix}fun`,
                          },
                          {
                            header: '🧰 Utility',
                            title: 'Everyday Tools',
                            description: 'Calculator, clock, date, password',
                            id: `${configuredPrefix}utility`,
                          },
                          {
                            header: '👑 Owner',
                            title: 'Owner Profile',
                            description: 'Developer & bot administrator',
                            id: `${configuredPrefix}owner`,
                          },
                          {
                            header: '📜 Rules',
                            title: 'Bot Rules',
                            description: 'Official bot & group rules',
                            id: `${configuredPrefix}rules`,
                          },
                          {
                            header: '⏱️ Runtime',
                            title: 'Active Runtime',
                            description: '24/7 continuous uptime monitor',
                            id: `${configuredPrefix}runtime`,
                          },
                        ],
                      },
                    ],
                  }),
                },
                {
                  name: 'cta_url',
                  buttonParamsJson: JSON.stringify({
                    display_text: '📢 Join Official Channel',
                    url: channelLink,
                  }),
                },
              ];
            } else if (cmdName === 'general' || cmdName === 'gen') {
              interactiveButtons = [
                {
                  name: 'quick_reply',
                  buttonParamsJson: JSON.stringify({
                    display_text: '⚡ Alive Status',
                    id: `${configuredPrefix}alive`,
                  }),
                },
                {
                  name: 'quick_reply',
                  buttonParamsJson: JSON.stringify({
                    display_text: '🏓 Speed Ping',
                    id: `${configuredPrefix}ping`,
                  }),
                },
                {
                  name: 'quick_reply',
                  buttonParamsJson: JSON.stringify({
                    display_text: '📜 Bot Rules',
                    id: `${configuredPrefix}rules`,
                  }),
                },
                {
                  name: 'quick_reply',
                  buttonParamsJson: JSON.stringify({
                    display_text: '📋 Main Menu',
                    id: `${configuredPrefix}menu`,
                  }),
                },
              ];
            } else if (cmdName === 'group') {
              interactiveButtons = [
                {
                  name: 'quick_reply',
                  buttonParamsJson: JSON.stringify({
                    display_text: '📢 Tag All',
                    id: `${configuredPrefix}tagall`,
                  }),
                },
                {
                  name: 'quick_reply',
                  buttonParamsJson: JSON.stringify({
                    display_text: '👑 Group Admins',
                    id: `${configuredPrefix}admins`,
                  }),
                },
                {
                  name: 'quick_reply',
                  buttonParamsJson: JSON.stringify({
                    display_text: '👥 Group Info',
                    id: `${configuredPrefix}groupinfo`,
                  }),
                },
                {
                  name: 'quick_reply',
                  buttonParamsJson: JSON.stringify({
                    display_text: '📋 Main Menu',
                    id: `${configuredPrefix}menu`,
                  }),
                },
              ];
            } else if (cmdName === 'fun') {
              interactiveButtons = [
                {
                  name: 'quick_reply',
                  buttonParamsJson: JSON.stringify({
                    display_text: '🎭 Random Joke',
                    id: `${configuredPrefix}joke`,
                  }),
                },
                {
                  name: 'quick_reply',
                  buttonParamsJson: JSON.stringify({
                    display_text: '💡 Inspiring Quote',
                    id: `${configuredPrefix}quote`,
                  }),
                },
                {
                  name: 'quick_reply',
                  buttonParamsJson: JSON.stringify({
                    display_text: '🧠 Trivia Fact',
                    id: `${configuredPrefix}fact`,
                  }),
                },
                {
                  name: 'quick_reply',
                  buttonParamsJson: JSON.stringify({
                    display_text: '📋 Main Menu',
                    id: `${configuredPrefix}menu`,
                  }),
                },
              ];
            } else if (cmdName === 'utility' || cmdName === 'util') {
              interactiveButtons = [
                {
                  name: 'quick_reply',
                  buttonParamsJson: JSON.stringify({
                    display_text: '⏰ Current Time',
                    id: `${configuredPrefix}time`,
                  }),
                },
                {
                  name: 'quick_reply',
                  buttonParamsJson: JSON.stringify({
                    display_text: '📅 Today Date',
                    id: `${configuredPrefix}date`,
                  }),
                },
                {
                  name: 'quick_reply',
                  buttonParamsJson: JSON.stringify({
                    display_text: '🔐 Strong Password',
                    id: `${configuredPrefix}password`,
                  }),
                },
                {
                  name: 'quick_reply',
                  buttonParamsJson: JSON.stringify({
                    display_text: '📋 Main Menu',
                    id: `${configuredPrefix}menu`,
                  }),
                },
              ];
            } else if (cmdName === 'alive') {
              interactiveButtons = [
                {
                  name: 'quick_reply',
                  buttonParamsJson: JSON.stringify({
                    display_text: '📋 Main Menu',
                    id: `${configuredPrefix}menu`,
                  }),
                },
                {
                  name: 'quick_reply',
                  buttonParamsJson: JSON.stringify({
                    display_text: '🏓 Speed Ping',
                    id: `${configuredPrefix}ping`,
                  }),
                },
                {
                  name: 'quick_reply',
                  buttonParamsJson: JSON.stringify({
                    display_text: '👑 Owner Info',
                    id: `${configuredPrefix}owner`,
                  }),
                },
              ];
            } else if (cmdName === 'ping') {
              interactiveButtons = [
                {
                  name: 'quick_reply',
                  buttonParamsJson: JSON.stringify({
                    display_text: '⚡ Alive Status',
                    id: `${configuredPrefix}alive`,
                  }),
                },
                {
                  name: 'quick_reply',
                  buttonParamsJson: JSON.stringify({
                    display_text: '📋 Main Menu',
                    id: `${configuredPrefix}menu`,
                  }),
                },
                {
                  name: 'quick_reply',
                  buttonParamsJson: JSON.stringify({
                    display_text: '⏱️ Runtime',
                    id: `${configuredPrefix}runtime`,
                  }),
                },
              ];
            } else if (cmdName === 'owner' || cmdName === 'onwer') {
              interactiveButtons = [
                {
                  name: 'quick_reply',
                  buttonParamsJson: JSON.stringify({
                    display_text: '📋 Main Menu',
                    id: `${configuredPrefix}menu`,
                  }),
                },
                {
                  name: 'quick_reply',
                  buttonParamsJson: JSON.stringify({
                    display_text: '⚡ Alive Status',
                    id: `${configuredPrefix}alive`,
                  }),
                },
                {
                  name: 'cta_url',
                  buttonParamsJson: JSON.stringify({
                    display_text: '📢 Join Channel',
                    url: channelLink,
                  }),
                },
              ];
            }

            // Extract mentions from responseText if present (e.g. for .tagall or .admins)
            const mentionMatches = Array.from(responseText.matchAll(/@(\d{7,16})/g)).map(
              (m) => `${m[1]}@s.whatsapp.net`
            );

            // Construct contextInfo with official WhatsApp newsletter forwarding headers
            let contextInfo: any = undefined;
            if (isMenu && forwardChannelEnabled && channelJid) {
              contextInfo = {
                forwardingScore: 999,
                isForwarded: true,
                forwardedNewsletterMessageInfo: {
                  newsletterJid: channelJid,
                  newsletterName: channelName,
                  serverMessageId: 100,
                },
              };
            }

            if (mentionMatches.length > 0) {
              contextInfo = contextInfo || {};
              contextInfo.mentionedJid = mentionMatches;
              messagePayload.mentions = mentionMatches;
            }

            if (contextInfo) {
              messagePayload.contextInfo = contextInfo;
            }

            // Reply to the same chat using modern Interactive Buttons with fallback
            try {
              let sent: any = null;
              if (interactiveButtons.length > 0) {
                sent = await this.sendInteractiveMessage(sock, remoteJid, {
                  bodyText: responseText,
                  title: currentSettings.bot_name || 'ALI-MD BOT',
                  footer: currentSettings.response_footer || '⚡ Powered by ALI-MD BOT',
                  imageBuffer: hasImageAttachment && (messagePayload as any).image ? (messagePayload as any).image : null,
                  buttons: interactiveButtons,
                  contextInfo,
                  mentions: mentionMatches.length > 0 ? mentionMatches : undefined,
                  quoted: msg,
                  fallbackPayload: messagePayload,
                });
              } else if (hasImageAttachment) {
                try {
                  sent = await sock.sendMessage(
                    remoteJid,
                    messagePayload,
                    { quoted: msg }
                  );
                } catch (imgErr: any) {
                  sent = await sock.sendMessage(
                    remoteJid,
                    {
                      text: responseText,
                      ...(contextInfo ? { contextInfo } : {}),
                      ...(messagePayload.mentions ? { mentions: messagePayload.mentions } : {}),
                    },
                    { quoted: msg }
                  );
                }
              } else {
                sent = await sock.sendMessage(
                  remoteJid,
                  messagePayload,
                  { quoted: msg }
                );
              }

              if (sent?.key?.id) {
                this.botSentMessageIds.add(sent.key.id);
                // Save outgoing command response into database asynchronously
                setImmediate(() => {
                  try {
                    botDb.saveMessage({
                      id: sent.key.id,
                      sessionId: this.phoneNumber || 'primary',
                      remoteJid,
                      chatName: chatDisplay,
                      senderName: 'ALI-MD BOT',
                      text: hasImageAttachment ? `[🖼️ Menu Picture Attached]\n${responseText}` : responseText,
                      direction: 'out',
                      isCommand: true,
                      timestamp: Date.now(),
                    });
                  } catch (saveErr: any) {
                    console.warn(`[saveMessage:out] ${saveErr?.message}`);
                  }
                });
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
                      ...(contextInfo ? { contextInfo } : {}),
                      ...(messagePayload.mentions ? { mentions: messagePayload.mentions } : {}),
                    });
                  }
                } else {
                  sent = await sock.sendMessage(remoteJid, messagePayload);
                }

                if (sent?.key?.id) {
                  this.botSentMessageIds.add(sent.key.id);
                  setImmediate(() => {
                    try {
                      botDb.saveMessage({
                        id: sent.key.id,
                        sessionId: this.phoneNumber || 'primary',
                        remoteJid,
                        chatName: chatDisplay,
                        senderName: 'ALI-MD BOT',
                        text: hasImageAttachment ? `[🖼️ Menu Picture Attached]\n${responseText}` : responseText,
                        direction: 'out',
                        isCommand: true,
                        timestamp: Date.now(),
                      });
                    } catch (saveErr: any) {
                      console.warn(`[saveMessage:fallbackOut] ${saveErr?.message}`);
                    }
                  });
                }
              } catch (innerErr: any) {
                this.addLog(`Failed to send command response: ${innerErr.message}`, 'error');
              }
            }
          } catch (err: any) {
            this.addLog(`Error processing incoming message: ${err.message}`, 'error');
          }
        }
      });

      return sock;
    } finally {
      this.isInitializing = false;
    }
  }

  public async requestPairingCode(phone: string, requestedCustomCode?: string): Promise<string> {
    const cleanPhone = normalizePhoneNumber(phone);

    // Prevent duplicate simultaneous pairing requests
    if (this.isPairingInProgress) {
      throw new Error('A pairing request is currently in progress. Please check WhatsApp or wait a moment.');
    }

    if (this.connectionState === 'open') {
      throw new Error('WhatsApp is already connected and active.');
    }

    // Determine custom pairing code (from request or bot admin settings)
    const settings = botDb.getSettings();
    const isCustomEnabled = settings.custom_pairing_code_enabled !== 'false';
    let targetCode: string | undefined = undefined;

    if (requestedCustomCode && requestedCustomCode.trim()) {
      targetCode = sanitizePairingCode(requestedCustomCode.trim());
    } else if (isCustomEnabled) {
      targetCode = sanitizePairingCode(settings.custom_pairing_code || 'AL1XMD24');
    }

    this.isPairingInProgress = true;
    this.phoneNumber = cleanPhone;
    this.welcomeMessageSent = false;

    this.addLog(
      `Initiating pairing handshake for WhatsApp: +${cleanPhone}${targetCode ? ` with custom code [${targetCode}]` : ''}...`,
      'info'
    );

    try {
      // Clean up previous socket and any stale/unlinked session files so a fresh, clean cryptographic keypair is generated
      this.cleanSessionFolder();
      botDb.deleteSessionBackup(cleanPhone);
      botDb.deleteSessionAuthFiles(cleanPhone);
      try {
        const backupFile = path.resolve(process.cwd(), 'data', 'session_backup.json');
        if (fs.existsSync(backupFile)) fs.unlinkSync(backupFile);
        const fullBackupFile = path.resolve(process.cwd(), 'data', 'session_full_backup.json');
        if (fs.existsSync(fullBackupFile)) fs.unlinkSync(fullBackupFile);
      } catch {}

      // Initialize socket
      const sock = await this.initWhatsApp(cleanPhone);

      // Wait until WhatsApp server delivers registration challenge
      await new Promise<void>((resolve, reject) => {
        let isDone = false;
        const timeout = setTimeout(() => {
          if (!isDone) {
            isDone = true;
            if (sock.ws?.isOpen) {
              resolve();
            } else {
              reject(new Error('WhatsApp server connection timed out. Please check your internet and try again.'));
            }
          }
        }, 12000);

        const onUpdate = (u: Partial<ConnectionState> & { qr?: string }) => {
          if (u.qr || (u.connection === 'connecting' && sock.ws?.isOpen)) {
            if (!isDone) {
              isDone = true;
              clearTimeout(timeout);
              sock.ev.off('connection.update', onUpdate);
              setTimeout(resolve, 300);
            }
          } else if (u.connection === 'close') {
            if (!isDone) {
              isDone = true;
              clearTimeout(timeout);
              sock.ev.off('connection.update', onUpdate);
              reject(new Error('WhatsApp connection dropped before pairing code could be established.'));
            }
          }
        };

        sock.ev.on('connection.update', onUpdate);
      });

      if (sock.authState?.creds?.registered) {
        this.addLog('Account is already registered in this session.', 'info');
        this.isPairingInProgress = false;
        throw new Error('This session is already registered. Reset session if you want to link a different number.');
      }

      // Call Baileys with target custom pairing code (or undefined for random)
      const code = await sock.requestPairingCode(cleanPhone, targetCode);
      this.pairingCode = code;
      this.connectionState = 'pairing';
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

  public async sendMessage(recipient: string, text: string): Promise<{ success: boolean; messageId: string }> {
    if (!this.sock || this.connectionState !== 'open') {
      throw new Error('WhatsApp is not currently connected. Please ensure the bot is online.');
    }
    if (!recipient || !recipient.trim()) {
      throw new Error('Recipient number is required.');
    }
    if (!text || !text.trim()) {
      throw new Error('Message text cannot be empty.');
    }
    if (text.length > 4096) {
      throw new Error('Message length exceeds the 4096 character limit.');
    }

    const clean = normalizePhoneNumber(recipient);
    const targetJid = clean.includes('@') ? clean : `${clean}@s.whatsapp.net`;

    try {
      const sent = await this.sock.sendMessage(targetJid, { text: text.trim() });
      const msgId = sent?.key?.id || `out_${Date.now()}`;
      if (sent?.key?.id) {
        this.botSentMessageIds.add(sent.key.id);
      }
      this.lastActivityAt = Date.now();

      botDb.saveMessage({
        id: msgId,
        sessionId: this.phoneNumber || 'primary',
        remoteJid: targetJid,
        chatName: `+${clean}`,
        senderName: 'Owner (Admin Panel)',
        text: text.trim(),
        direction: 'out',
        isCommand: false,
        timestamp: Date.now(),
      });

      this.addLog(`Dispatched message to +${clean} via admin message center`, 'success');
      return { success: true, messageId: msgId };
    } catch (err: any) {
      this.addLog(`Failed to dispatch message to +${clean}: ${err.message}`, 'error');
      throw new Error(`WhatsApp API rejected message: ${err.message}`);
    }
  }

  public async getBroadcastRecipients(): Promise<{ jid: string; name: string; isGroup: boolean }[]> {
    const list: { jid: string; name: string; isGroup: boolean }[] = [];
    const seen = new Set<string>();

    // 1. Fetch distinct contacts from SQLite inbox
    const dbContacts = botDb.getDistinctContacts();
    for (const c of dbContacts) {
      if (c.remoteJid && !seen.has(c.remoteJid)) {
        seen.add(c.remoteJid);
        list.push({
          jid: c.remoteJid,
          name: c.chatName || (c.remoteJid.endsWith('@g.us') ? 'Group Chat' : c.remoteJid.replace('@s.whatsapp.net', '')),
          isGroup: c.remoteJid.endsWith('@g.us'),
        });
      }
    }

    // 2. Fetch participating groups from live Baileys socket if connected
    if (this.sock && this.connectionState === 'open') {
      try {
        const groups = await this.sock.groupFetchAllParticipating();
        for (const [gid, meta] of Object.entries(groups)) {
          if (!seen.has(gid)) {
            seen.add(gid);
            list.push({
              jid: gid,
              name: (meta as any).subject || 'Group Chat',
              isGroup: true,
            });
          }
        }
      } catch {
        // ignore
      }
    }

    return list;
  }

  public async broadcastMessage(
    text: string,
    options?: { targetType?: 'all' | 'groups' | 'contacts'; customJids?: string[] }
  ): Promise<{ total: number; sent: number; failed: number; errors: string[] }> {
    if (!this.sock || this.connectionState !== 'open') {
      throw new Error('WhatsApp is not currently connected. Please link your session first.');
    }
    if (!text || !text.trim()) {
      throw new Error('Broadcast message text cannot be empty.');
    }

    let targets: { jid: string; name: string; isGroup: boolean }[] = [];

    if (options?.customJids && options.customJids.length > 0) {
      targets = options.customJids.map((j) => {
        const clean = normalizePhoneNumber(j);
        return {
          jid: j.includes('@') ? j : `${clean}@s.whatsapp.net`,
          name: `+${clean}`,
          isGroup: j.endsWith('@g.us'),
        };
      });
    } else {
      const all = await this.getBroadcastRecipients();
      if (options?.targetType === 'groups') {
        targets = all.filter((x) => x.isGroup);
      } else if (options?.targetType === 'contacts') {
        targets = all.filter((x) => !x.isGroup);
      } else {
        targets = all;
      }
    }

    if (targets.length === 0) {
      throw new Error('No contacts or chats found in bot memory to broadcast to. You can send to an individual number or enter custom numbers.');
    }

    let sent = 0;
    let failed = 0;
    const errors: string[] = [];

    this.addLog(`Broadcasting message to ${targets.length} recipients...`, 'info');

    for (const target of targets) {
      try {
        const sentResult = await this.sock.sendMessage(target.jid, { text: text.trim() });
        const msgId = sentResult?.key?.id || `bcast_${Date.now()}_${Math.random()}`;
        if (sentResult?.key?.id) {
          this.botSentMessageIds.add(sentResult.key.id);
        }

        botDb.saveMessage({
          id: msgId,
          sessionId: this.phoneNumber || 'primary',
          remoteJid: target.jid,
          chatName: target.name,
          senderName: 'Broadcast (Admin)',
          text: text.trim(),
          direction: 'out',
          isCommand: false,
          timestamp: Date.now(),
        });

        sent++;
        this.lastActivityAt = Date.now();

        // Safe delay to stay below WhatsApp anti-spam triggers
        await new Promise((r) => setTimeout(r, 400));
      } catch (err: any) {
        failed++;
        errors.push(`${target.name}: ${err.message}`);
      }
    }

    this.addLog(`Broadcast dispatch completed: ${sent} sent, ${failed} failed (Total: ${targets.length})`, 'success');
    return {
      total: targets.length,
      sent,
      failed,
      errors: errors.slice(0, 5),
    };
  }

  /**
   * Send WhatsApp notification to all connected numbers and users when a new command is added
   */
  public async notifyNewCommand(command: {
    name: string;
    description: string;
    category: string;
    aliases?: string;
  }): Promise<{ total: number; sent: number; failed: number; recipients: string[] }> {
    if (!this.sock || this.connectionState !== 'open') {
      this.addLog(`Command notification skipped for .${command.name}: Bot is not connected.`, 'info');
      return { total: 0, sent: 0, failed: 0, recipients: [] };
    }

    const settings = botDb.getSettings();
    const prefix = settings.prefix || '.';
    const botName = settings.bot_name || 'ALI-MD BOT';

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
    const targets = new Set<string>();

    // 1. Paired bot owner / host account
    if (this.userJid) {
      targets.add(this.userJid);
    }
    if (this.phoneNumber) {
      targets.add(`${this.phoneNumber}@s.whatsapp.net`);
    }

    // 2. All connected accounts registered in database
    try {
      const accounts = botDb.getConnectedAccounts();
      for (const acc of accounts) {
        if (acc.phone_number) {
          const clean = acc.phone_number.replace(/[^0-9]/g, '');
          if (clean) targets.add(`${clean}@s.whatsapp.net`);
        }
      }
    } catch {
      // ignore
    }

    // 3. All previously paired session backups in database
    try {
      const backups = botDb.getAllSessionBackups();
      for (const b of backups) {
        if (b.phone_number) {
          const clean = b.phone_number.replace(/[^0-9]/g, '');
          if (clean) targets.add(`${clean}@s.whatsapp.net`);
        }
      }
    } catch {
      // ignore
    }

    // 4. All individual contacts who have interacted with the bot
    try {
      const contacts = botDb.getDistinctContacts();
      for (const c of contacts) {
        if (
          c.remoteJid &&
          c.remoteJid.endsWith('@s.whatsapp.net') &&
          !c.remoteJid.includes('status') &&
          !c.remoteJid.includes('broadcast')
        ) {
          targets.add(c.remoteJid);
        }
      }
    } catch {
      // ignore
    }

    const recipientList = Array.from(targets);
    if (recipientList.length === 0) {
      this.addLog(`Command notification for .${command.name}: No connected recipients found.`, 'info');
      return { total: 0, sent: 0, failed: 0, recipients: [] };
    }

    let sent = 0;
    let failed = 0;

    this.addLog(
      `📢 Dispatching new command .${command.name} notification to ${recipientList.length} connected numbers...`,
      'info'
    );

    for (const jid of recipientList) {
      try {
        const sentResult = await this.sock.sendMessage(jid, { text: announcementText });
        if (sentResult?.key?.id) {
          this.botSentMessageIds.add(sentResult.key.id);
        }

        botDb.saveMessage({
          id: sentResult?.key?.id || `cmd_notify_${Date.now()}_${Math.random()}`,
          sessionId: this.phoneNumber || 'primary',
          remoteJid: jid,
          chatName: 'Connected User',
          senderName: botName,
          text: announcementText,
          direction: 'out',
          isCommand: false,
          timestamp: Date.now(),
        });

        sent++;
        this.lastActivityAt = Date.now();
        // safe delay to avoid rate limiting
        await new Promise((r) => setTimeout(r, 400));
      } catch (err: any) {
        failed++;
      }
    }

    this.addLog(
      `📢 New command .${command.name} notification finished: ${sent} sent, ${failed} failed (out of ${recipientList.length})`,
      'success'
    );

    return {
      total: recipientList.length,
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

    await new Promise((r) => setTimeout(r, 800));
    try {
      await this.initWhatsApp();
      this.workerStatus = 'operational';
      this.addLog('Bot worker restarted successfully and operational.', 'success');
    } catch (err: any) {
      this.workerStatus = 'stopped';
      this.addLog(`Worker restart encounter: ${err.message}`, 'error');
      throw err;
    }
  }

  public async reconnectSession(): Promise<void> {
    this.addLog('Reconnecting WhatsApp session on demand...', 'info');
    if (this.reconnectTimeout) {
      clearTimeout(this.reconnectTimeout);
      this.reconnectTimeout = null;
    }
    await this.initWhatsApp();
  }

  public async resetSession(specificPhone?: string): Promise<void> {
    this.isResetting = true;
    this.addLog('Clearing session credentials and resetting connection state...', 'warn');
    if (this.reconnectTimeout) {
      clearTimeout(this.reconnectTimeout);
      this.reconnectTimeout = null;
    }

    const currentPhone = specificPhone || this.phoneNumber;
    this.cleanSessionFolder();

    try {
      const backupFile = path.resolve(process.cwd(), 'data', 'session_backup.json');
      if (fs.existsSync(backupFile)) {
        fs.unlinkSync(backupFile);
      }
      const fullBackupFile = path.resolve(process.cwd(), 'data', 'session_full_backup.json');
      if (fs.existsSync(fullBackupFile)) {
        fs.unlinkSync(fullBackupFile);
      }

      if (currentPhone) {
        botDb.deleteSessionBackup(currentPhone);
        botDb.deleteSessionAuthFiles(currentPhone);
        botDb.upsertConnectedAccount({
          phoneNumber: currentPhone,
          status: 'disconnected',
        });
      }
      botDb.deleteSessionBackup('primary');
      botDb.deleteSessionAuthFiles('primary');
    } catch {
      // ignore
    }

    this.connectionState = 'idle';
    this.pairingCode = null;
    this.userJid = null;
    this.phoneNumber = null;
    this.connectedAt = null;
    this.welcomeMessageSent = false;
    this.isPairingInProgress = false;
    this.isResetting = false;
    botDb.logAudit('SESSION_RESET', `Owner unlinked session credentials${currentPhone ? ` for +${currentPhone}` : ''}`);
    this.addLog('Session cleared cleanly. Ready for re-linking anytime.', 'info');
  }

  /**
   * Processes a single auto-join target for the active WhatsApp account.
   * Prevents duplicate join attempts if already successfully joined (unless force=true).
   */
  public async processAutoJoinItem(
    item: AutoJoinRecord,
    force = false
  ): Promise<{ success: boolean; error?: string; jid?: string }> {
    if (!this.sock || this.connectionState !== 'open') {
      return { success: false, error: 'WhatsApp bot is not currently connected' };
    }

    if (!force && item.last_status === 'success') {
      return { success: true, jid: item.resolved_jid || undefined };
    }

    try {
      if (item.type === 'channel') {
        let jid = item.resolved_jid;

        // If JID not resolved yet and has invite code, resolve via newsletterMetadata
        if ((!jid || !jid.endsWith('@newsletter')) && item.invite_code) {
          try {
            const meta: any = await (this.sock as any).newsletterMetadata('invite', item.invite_code);
            if (meta?.id) {
              jid = meta.id;
              botDb.updateAutoJoinJid(item.id, meta.id, meta.name || item.title || undefined);
            }
          } catch (err: any) {
            console.warn(`[AutoJoin] Failed to resolve channel metadata for "${item.invite_code}": ${err.message}`);
          }
        }

        if (jid && jid.endsWith('@newsletter')) {
          try {
            await (this.sock as any).newsletterFollow(jid);
            try {
              await (this.sock as any).newsletterUnmute(jid);
            } catch {}
          } catch (followErr: any) {
            const msg = (followErr?.message || '').toLowerCase();
            // WhatsApp throws 409 or conflict if already following
            if (msg.includes('already') || msg.includes('409') || msg.includes('conflict')) {
              // Treated as success
            } else {
              throw followErr;
            }
          }

          botDb.updateAutoJoinStatus(item.id, 'success', null, jid);
          this.addLog(`✅ Auto-followed WhatsApp Channel: ${item.title || 'Official Channel'}`, 'success');
          return { success: true, jid };
        } else {
          throw new Error('Could not resolve channel invite to official newsletter target');
        }
      } else if (item.type === 'group') {
        if (item.invite_code) {
          let finalJid = item.resolved_jid;
          try {
            const joinedJid = await (this.sock as any).groupAcceptInvite(item.invite_code);
            if (joinedJid) finalJid = joinedJid;
          } catch (groupErr: any) {
            const msg = (groupErr?.message || '').toLowerCase();
            // WhatsApp throws 409 if already in group
            if (msg.includes('already') || msg.includes('409') || msg.includes('conflict')) {
              // Treated as success
            } else {
              throw groupErr;
            }
          }

          botDb.updateAutoJoinStatus(item.id, 'success', null, finalJid || undefined);
          this.addLog(`✅ Auto-joined WhatsApp Group: ${item.title || 'Official Group'}`, 'success');
          return { success: true, jid: finalJid || undefined };
        } else {
          throw new Error('Group invite code is missing');
        }
      }

      return { success: false, error: 'Unknown target type' };
    } catch (err: any) {
      botDb.updateAutoJoinStatus(item.id, 'failed', err.message);
      this.addLog(`⚠️ Auto-join failed for "${item.title || item.original_link}": ${err.message}`, 'warn');
      return { success: false, error: err.message };
    }
  }

  /**
   * Automatically joins/follows all enabled WhatsApp Channels (Newsletters) and WhatsApp Groups.
   * Works for both newly paired and already-connected accounts.
   */
  public async triggerAutoJoinAll(force = false): Promise<{
    followedChannels: number;
    joinedGroups: number;
    failed: number;
    details: { id: number; title: string; type: string; jid?: string; success: boolean; error?: string }[];
  }> {
    if (!this.sock || this.connectionState !== 'open') {
      throw new Error('WhatsApp is not currently connected. Please ensure bot is online.');
    }

    const items = botDb.getAutoJoins().filter((x) => x.enabled === 1);
    if (items.length === 0) {
      return { followedChannels: 0, joinedGroups: 0, failed: 0, details: [] };
    }

    this.addLog(`⚡ Processing auto-join for ${items.length} configured target(s)...`, 'info');

    let followedChannels = 0;
    let joinedGroups = 0;
    let failed = 0;
    const details: any[] = [];

    for (const item of items) {
      // If not forcing and already successfully joined, avoid duplicate network calls
      if (!force && item.last_status === 'success') {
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

      const res = await this.processAutoJoinItem(item, force);
      if (res.success) {
        if (item.type === 'channel') followedChannels++;
        else joinedGroups++;
        details.push({
          id: item.id,
          title: item.title || item.original_link,
          type: item.type,
          jid: res.jid,
          success: true,
        });
      } else {
        failed++;
        details.push({
          id: item.id,
          title: item.title || item.original_link,
          type: item.type,
          success: false,
          error: res.error,
        });
      }

      // Small delay between joins to respect WhatsApp rate limits
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }

    return { followedChannels, joinedGroups, failed, details };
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
    if (!this.sock || this.connectionState !== 'open') {
      return null;
    }

    let code = inviteCodeOrLink.trim();
    if (code.includes('whatsapp.com/channel/')) {
      const match = code.match(/whatsapp\.com\/channel\/([a-zA-Z0-9_-]+)/i);
      if (match) code = match[1];
    }

    if (code.endsWith('@newsletter')) {
      try {
        const meta: any = await (this.sock as any).newsletterMetadata('jid', code);
        return {
          id: code,
          name: meta?.name,
          subscribers: meta?.subscribers,
          description: meta?.description,
        };
      } catch {
        return { id: code };
      }
    }

    try {
      const meta: any = await (this.sock as any).newsletterMetadata('invite', code);
      if (meta?.id) {
        return {
          id: meta.id,
          name: meta.name,
          subscribers: meta.subscribers,
          description: meta.description,
        };
      }
    } catch (err: any) {
      console.warn(`[resolveChannelInvite] Error: ${err.message}`);
    }

    return null;
  }
}

export const whatsappService = new WhatsAppService();
