/**
 * DLA (Download All Media Web Site) Universal Downloader Plugin for MR ALI MD
 *
 * Adapted from the user-provided `dd_c66661f3.js` (`dla`) plugin for Baileys:
 *  - Supports all `dla` syntax modes:
 *      • `.dla <query>`              -> Search & download song / audio MP3
 *      • `.dla vd <query>`           -> Search & download video MP4
 *      • `.dla vd 1080 <query>`      -> Search & download video with quality preset
 *      • `.dla <url>`                -> Download media from any URL (YouTube, TikTok, Instagram, Facebook, X/Twitter, GitHub, Google Drive, or direct file link)
 *      • `.dla 1080 <url>` / `.dla best <url>` / `.dla 4k <url>` -> Download media with quality preset
 *      • `.dla <url> --t <start-end>` -> Download specific time segment (when yt-dlp + ffmpeg available)
 *      • `.dla mp3 <url>`            -> Extract / download MP3 audio from URL or playlist
 *      • `.dla cookies <cookie_text>` -> Upload or quote cookies for authenticated yt-dlp downloads
 *  - Hybrid execution engine:
 *      1. Automatically utilizes local/downloaded `yt-dlp` + `ffmpeg` binary queue with time-ranges (`--download-sections`) and quality presets (`360`, `480/sd`, `720/hd`, `1080/fhd`, `1440/2k`, `2160/4k`, `best`) when available on the host.
 *      2. Automatically falls back to the instant Open-Source Multi-Provider API Engine (JioSaavn 320kbps, Audius, iTunes CDN, TikWM, FB Embed, InstaFix, FxTwitter, GitHub, Google Drive, Direct File Stream) so `.dla` ALWAYS works out-of-the-box on Render, Vercel, and any cloud container even without system packages!
 */

import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { promisify } from 'node:util';
import { execFile } from 'node:child_process';
import { downloadContentFromMessage } from '@whiskeysockets/baileys';
import {
  resolveOpenSourceAudioDownload,
  resolveOpenSourceVideoDownload,
  resolveTikTokDownload,
  resolveFacebookDownload,
  resolveInstagramDownload,
  resolveTwitterDownload,
  resolveGoogleDriveDirectUrl,
  parseGitHubRepoInput,
  searchYouTubeVideos,
} from './openSourceDownloaders.ts';

const execFileAsync = promisify(execFile);

export interface DlaQualityPreset {
  key: string;
  height: number | null;
  label: string;
}

export const DLA_QUALITY_PRESETS = new Map<string, DlaQualityPreset>([
  ['360',  { key: '360',  height: 360,  label: '360p' }],
  ['480',  { key: '480',  height: 480,  label: '480p (SD)' }],
  ['sd',   { key: 'sd',   height: 480,  label: '480p (SD)' }],
  ['720',  { key: '720',  height: 720,  label: '720p (HD)' }],
  ['hd',   { key: 'hd',   height: 720,  label: '720p (HD)' }],
  ['1080', { key: '1080', height: 1080, label: '1080p (FHD)' }],
  ['fhd',  { key: 'fhd',  height: 1080, label: '1080p (FHD)' }],
  ['1440', { key: '1440', height: 1440, label: '1440p (2K)' }],
  ['2k',   { key: '2k',   height: 1440, label: '1440p (2K)' }],
  ['2160', { key: '2160', height: 2160, label: '2160p (4K)' }],
  ['4k',   { key: '4k',   height: 2160, label: '2160p (4K)' }],
  ['best', { key: 'best', height: null, label: 'Best available' }],
]);

export function parseDlaQuality(token?: string | null): DlaQualityPreset | null {
  if (!token) return null;
  return DLA_QUALITY_PRESETS.get(token.trim().toLowerCase()) || null;
}

export function normalizeDlaTimeSegment(segment: string): string {
  const parts = segment.trim().split(':');
  if (parts.length === 2) {
    const [min, sec] = parts;
    return `00:${min.padStart(2, '0')}:${sec.padStart(2, '0')}`;
  } else if (parts.length === 3) {
    const [h, m, s] = parts;
    return `${h.padStart(2, '0')}:${m.padStart(2, '0')}:${s.padStart(2, '0')}`;
  }
  return segment.trim();
}

export function parseDlaTimeRanges(timeString?: string | null): string | null {
  if (!timeString?.trim()) return null;
  const ranges = timeString.split(/\s+|,/).filter((r) => r.trim());
  const normalized: string[] = [];
  for (const range of ranges) {
    if (range.includes('-')) {
      const [start, end] = range.split('-');
      if (start?.trim() && end?.trim()) {
        normalized.push(`*${normalizeDlaTimeSegment(start)}-${normalizeDlaTimeSegment(end)}`);
      }
    }
  }
  return normalized.length > 0 ? normalized.join(',') : null;
}

export function isValidHttpUrl(candidate: string): boolean {
  try {
    const u = new URL(candidate);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

export interface ParsedDlaCommand {
  mode: 'help' | 'cookies' | 'url_audio' | 'url_video' | 'search_video' | 'search_audio';
  urls: string[];
  query: string;
  quality: DlaQualityPreset | null;
  timeRanges: string | null;
  cookieText: string | null;
}

/**
 * Parses the exact command syntax of the `dla` plugin (`dd_c66661f3.js`).
 */
export function parseDlaCommandInput(rawInput: string, quotedText?: string | null): ParsedDlaCommand {
  const input = (rawInput || '').trim() || (quotedText || '').trim();
  if (!input) {
    return {
      mode: 'help',
      urls: [],
      query: '',
      quality: null,
      timeRanges: null,
      cookieText: null,
    };
  }

  if (input.toLowerCase().startsWith('cookies')) {
    const cookieText = input.substring('cookies'.length).trim() || null;
    return {
      mode: 'cookies',
      urls: [],
      query: '',
      quality: null,
      timeRanges: null,
      cookieText,
    };
  }

  const urls = (input.match(/(https?:\/\/[^\s]+)/g) || []).filter((u) => isValidHttpUrl(u));
  if (urls.length > 0) {
    let commandPart = input;
    for (const url of urls) {
      commandPart = commandPart.replace(url, '').trim();
    }
    const parts = commandPart.split(/\s+/).filter(Boolean);
    if (parts.some((p) => p.toLowerCase() === 'mp3' || p.toLowerCase() === 'audio')) {
      return {
        mode: 'url_audio',
        urls,
        query: '',
        quality: null,
        timeRanges: null,
        cookieText: null,
      };
    }

    let quality: DlaQualityPreset | null = null;
    const remainingParts: string[] = [];
    for (const p of parts) {
      const q = parseDlaQuality(p);
      if (q && !quality) {
        quality = q;
      } else {
        remainingParts.push(p);
      }
    }

    let timeRanges: string | null = null;
    const timeIndex = remainingParts.indexOf('--t');
    if (timeIndex !== -1 && remainingParts[timeIndex + 1]) {
      timeRanges = parseDlaTimeRanges(remainingParts.slice(timeIndex + 1).join(' '));
    }

    return {
      mode: 'url_video',
      urls,
      query: '',
      quality,
      timeRanges,
      cookieText: null,
    };
  }

  const args = input.split(/\s+/).filter(Boolean);
  const firstToken = args[0]?.toLowerCase();
  let remainingArgs = args.slice(1);

  if (firstToken === 'vd' || firstToken === 'video') {
    let quality: DlaQualityPreset | null = null;
    if (remainingArgs.length > 0) {
      const q = parseDlaQuality(remainingArgs[0]);
      if (q) {
        quality = q;
        remainingArgs = remainingArgs.slice(1);
      }
    }
    const query = remainingArgs.join(' ').trim();
    if (!query) {
      return {
        mode: 'help',
        urls: [],
        query: '',
        quality,
        timeRanges: null,
        cookieText: null,
      };
    }
    return {
      mode: 'search_video',
      urls: [],
      query,
      quality,
      timeRanges: null,
      cookieText: null,
    };
  }

  if (firstToken === 'mp3' || firstToken === 'audio') {
    const query = remainingArgs.join(' ').trim() || input;
    return {
      mode: 'search_audio',
      urls: [],
      query,
      quality: null,
      timeRanges: null,
      cookieText: null,
    };
  }

  return {
    mode: 'search_audio',
    urls: [],
    query: input,
    quality: null,
    timeRanges: null,
    cookieText: null,
  };
}

const FILE_TYPES = {
  video: {
    extensions: new Set(['mp4', 'mkv', 'avi', 'webm', 'mov', 'flv', 'm4v']),
    mimetype: 'video/mp4',
  },
  image: {
    extensions: new Set(['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp', 'tiff', 'svg']),
    mimetype: 'image/jpeg',
  },
  document: {
    extensions: new Set([
      'pdf', 'epub', 'docx', 'txt', 'apk', 'apks', 'zip', 'rar', 'iso', 'ini',
      'cbr', 'cbz', 'torrent', 'json', 'xml', 'html', 'css', 'js', 'csv', 'xls',
      'xlsx', 'ppt', 'pptx',
    ]),
    mimetypes: new Map<string, string>([
      ['pdf', 'application/pdf'],
      ['epub', 'application/epub+zip'],
      ['docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
      ['txt', 'text/plain'],
      ['apk', 'application/vnd.android.package-archive'],
      ['apks', 'application/vnd.android.package-archive'],
      ['zip', 'application/zip'],
      ['rar', 'application/x-rar-compressed'],
      ['iso', 'application/x-iso9660-image'],
      ['ini', 'text/plain'],
      ['cbr', 'application/x-cbr'],
      ['cbz', 'application/x-cbz'],
      ['torrent', 'application/x-bittorrent'],
      ['json', 'application/json'],
      ['xml', 'application/xml'],
      ['html', 'text/html'],
      ['css', 'text/css'],
      ['js', 'application/javascript'],
      ['csv', 'text/csv'],
      ['xls', 'application/vnd.ms-excel'],
      ['xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
      ['ppt', 'application/vnd.ms-powerpoint'],
      ['pptx', 'application/vnd.openxmlformats-officedocument.presentationml.presentation'],
    ]),
    defaultMimetype: 'application/octet-stream',
  },
  audio: {
    extensions: new Set(['mp3', 'wav', 'ogg', 'flac', 'm4a', 'aac', 'wma']),
    mimetype: 'audio/mpeg',
  },
};

export function getDlaFileDetails(filePathOrUrl: string): {
  category: 'video' | 'image' | 'document' | 'audio';
  mimetype: string;
  ext: string;
} {
  const cleanPath = filePathOrUrl.split('?')[0].split('#')[0];
  const ext = path.extname(cleanPath).slice(1).toLowerCase();
  if (FILE_TYPES.video.extensions.has(ext)) {
    return { category: 'video', mimetype: FILE_TYPES.video.mimetype, ext };
  }
  if (FILE_TYPES.image.extensions.has(ext)) {
    return { category: 'image', mimetype: FILE_TYPES.image.mimetype, ext };
  }
  if (FILE_TYPES.audio.extensions.has(ext)) {
    return { category: 'audio', mimetype: FILE_TYPES.audio.mimetype, ext };
  }
  if (FILE_TYPES.document.extensions.has(ext)) {
    return {
      category: 'document',
      mimetype: FILE_TYPES.document.mimetypes.get(ext) || FILE_TYPES.document.defaultMimetype,
      ext,
    };
  }
  return { category: 'document', mimetype: FILE_TYPES.document.defaultMimetype, ext };
}

export function getDlaHelpMessage(prefix = '.'): string {
  return (
    `╭━━〔 📥 *DLA UNIVERSAL DOWNLOADER* 〕━━┈⊷\n` +
    `┃ 🎶 *Search & Download Song:*\n` +
    `┃ \`${prefix}dla <song query>\`\n` +
    `┃\n` +
    `┃ 🎥 *Search & Download Video:*\n` +
    `┃ \`${prefix}dla vd <video query>\`\n` +
    `┃ \`${prefix}dla vd 1080 <video query>\`\n` +
    `┃\n` +
    `┃ ⬇️ *Download Media from Any URL:*\n` +
    `┃ \`${prefix}dla <url>\`\n` +
    `┃ \`${prefix}dla 1080 <url>\`\n` +
    `┃ \`${prefix}dla best <url>\`\n` +
    `┃ \`${prefix}dla 4k <url>\`\n` +
    `┃\n` +
    `┃ ✂️ *Download Time Segment:*\n` +
    `┃ \`${prefix}dla <url> --t 00:10-00:40\`\n` +
    `┃\n` +
    `┃ 🎵 *Extract Audio / MP3 from URL:*\n` +
    `┃ \`${prefix}dla mp3 <url>\`\n` +
    `┃\n` +
    `┃ 📊 *Quality Presets:*\n` +
    `┃ \`360\` \`480/sd\` \`720/hd\` \`1080/fhd\` \`1440/2k\` \`2160/4k\` \`best\`\n` +
    `┃\n` +
    `┃ 🍪 *Cookies:* \`${prefix}dla cookies <cookie_text>\`\n` +
    `╰━━━━━━━━━━━━━━━━━━━━━━━━━━┈⊷`
  );
}

class DownloadQueue {
  private queue: Array<{
    task: () => Promise<any>;
    resolve: (v: any) => void;
    reject: (e: any) => void;
  }> = [];
  private activeDownloads = 0;
  private maxConcurrent: number;
  private isProcessing = false;

  constructor(maxConcurrent = 2) {
    this.maxConcurrent = maxConcurrent;
  }

  async add<T>(task: () => Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      this.queue.push({ task, resolve, reject });
      this.processNext();
    });
  }

  private processNext(): void {
    if (this.isProcessing) return;
    this.isProcessing = true;
    try {
      while (this.activeDownloads < this.maxConcurrent && this.queue.length > 0) {
        const next = this.queue.shift()!;
        this.activeDownloads++;
        next
          .task()
          .then(next.resolve)
          .catch(next.reject)
          .finally(() => {
            this.activeDownloads--;
            setImmediate(() => this.processNext());
          });
      }
    } finally {
      this.isProcessing = false;
    }
  }
}

const dlaQueue = new DownloadQueue(2);

function getYtDlpBinaryName(): string {
  const p = os.platform();
  const a = os.arch();
  const m = new Map<string, string>([
    ['win32-x64', 'yt-dlp.exe'],
    ['win32-ia32', 'yt-dlp_x86.exe'],
    ['darwin', 'yt-dlp_macos'],
    ['linux-x64', 'yt-dlp_linux'],
    ['linux-arm64', 'yt-dlp_linux_aarch64'],
    ['linux-arm', 'yt-dlp_linux_armv7l'],
  ]);
  return m.get(`${p}-${a}`) || m.get(p) || 'yt-dlp';
}

async function detectLocalYtDlpBinary(binDir: string): Promise<string | null> {
  try {
    await execFileAsync('yt-dlp', ['--version'], { timeout: 5000 });
    return 'yt-dlp';
  } catch {}
  const localPath = path.join(binDir, getYtDlpBinaryName());
  try {
    await fs.access(localPath);
    await execFileAsync(localPath, ['--version'], { timeout: 5000 });
    return localPath;
  } catch {}
  return null;
}

async function detectLocalFfmpegBinary(binDir: string): Promise<string | null> {
  try {
    await execFileAsync('ffmpeg', ['-version'], { timeout: 5000 });
    return 'ffmpeg';
  } catch {}
  const localPath = path.join(binDir, 'ffmpeg');
  try {
    await fs.access(localPath);
    await execFileAsync(localPath, ['-version'], { timeout: 5000 });
    return localPath;
  } catch {}
  return null;
}

export interface DlaExecutionContext {
  argString: string;
  prefix: string;
  footer: string;
  sock?: any;
  remoteJid?: string;
  rawMessage?: any;
  onMessageSent?: (id: string, summary: string) => void;
}

/**
 * Extracts quoted message text or document buffer from a Baileys rawMessage.
 */
function getQuotedMessageInfo(rawMessage: any): { text: string | null; documentMessage: any | null } {
  const ctxInfo =
    rawMessage?.message?.extendedTextMessage?.contextInfo ||
    rawMessage?.message?.imageMessage?.contextInfo ||
    rawMessage?.message?.videoMessage?.contextInfo;
  const quoted = ctxInfo?.quotedMessage;
  if (!quoted) return { text: null, documentMessage: null };
  const text =
    quoted.conversation ||
    quoted.extendedTextMessage?.text ||
    quoted.imageMessage?.caption ||
    quoted.videoMessage?.caption ||
    null;
  const documentMessage = quoted.documentMessage || null;
  return { text, documentMessage };
}

/**
 * Runs a yt-dlp binary download if yt-dlp is installed on the host and sends the resulting file(s).
 * Returns true if yt-dlp succeeded and sent media, or false so the Open-Source Multi-Provider engine takes over.
 */
async function tryYtDlpDownload(
  parsed: ParsedDlaCommand,
  ctx: DlaExecutionContext
): Promise<boolean> {
  const { sock, remoteJid, rawMessage } = ctx;
  if (!sock || !remoteJid) return false;

  const binDir = path.join(process.cwd(), 'media', 'bin');
  const ytDlpBin = await detectLocalYtDlpBinary(binDir);
  if (!ytDlpBin) return false;

  const ffmpegBin = await detectLocalFfmpegBinary(binDir);
  const tempDir = path.join(process.cwd(), 'temp', `dla_${Date.now()}`);
  await fs.mkdir(tempDir, { recursive: true });

  try {
    const cookiesPath = path.join(binDir, 'yt-dlp.cookies.txt');
    const cookiesArgs = fsSync.existsSync(cookiesPath) ? ['--cookies', cookiesPath] : [];
    const ffmpegArgs =
      ffmpegBin && ffmpegBin !== 'ffmpeg' ? ['--ffmpeg-location', path.dirname(ffmpegBin)] : [];
    const outputTemplate = path.join(tempDir, '%(title).70s.%(ext)s');

    const isAudio = parsed.mode === 'url_audio' || parsed.mode === 'search_audio';
    const formatArgs = isAudio
      ? ['-f', 'ba/best', '-x', '--audio-format', 'mp3', '--audio-quality', '0']
      : parsed.quality?.height
      ? [
          '-f',
          `bv*[height<=${parsed.quality.height}][vcodec*=h264]+ba[acodec*=aac]/bv*[height<=${parsed.quality.height}]+ba/b`,
        ]
      : ['-f', 'bv*[height<=720][vcodec*=h264]+ba/b'];

    const timeArgs = parsed.timeRanges ? ['--download-sections', parsed.timeRanges] : [];
    const targets =
      parsed.urls.length > 0 ? parsed.urls : [`ytsearch1:${parsed.query}`];

    for (const target of targets) {
      const args = [
        ...ffmpegArgs,
        '--restrict-filenames',
        '--no-playlist',
        '--no-part',
        '--no-mtime',
        '--max-filesize',
        '100M',
        ...cookiesArgs,
        ...timeArgs,
        ...formatArgs,
        '-o',
        outputTemplate,
        target,
      ];
      await execFileAsync(ytDlpBin, args, { timeout: 90000, maxBuffer: 50 * 1024 * 1024 });
    }

    const files = (await fs.readdir(tempDir)).filter((f) => !f.endsWith('.info.json'));
    if (files.length === 0) return false;

    for (const file of files) {
      const fullPath = path.join(tempDir, file);
      const stat = await fs.stat(fullPath);
      const buffer = await fs.readFile(fullPath);
      const details = getDlaFileDetails(fullPath);
      const maxPreviewBytes = 30 * 1024 * 1024;
      const category =
        details.category !== 'document' && stat.size > maxPreviewBytes
          ? 'document'
          : details.category;

      let sent: any;
      if (category === 'video') {
        sent = await sock.sendMessage(
          remoteJid,
          {
            video: buffer,
            mimetype: details.mimetype,
            caption: `🎬 *DLA Video*${parsed.quality ? ` (${parsed.quality.label})` : ''}\n📁 ${file}\n\n${ctx.footer}`,
          },
          rawMessage ? { quoted: rawMessage } : undefined
        );
      } else if (category === 'audio') {
        sent = await sock.sendMessage(
          remoteJid,
          {
            audio: buffer,
            mimetype: details.mimetype,
            ptt: false,
            fileName: file,
          },
          rawMessage ? { quoted: rawMessage } : undefined
        );
      } else if (category === 'image') {
        sent = await sock.sendMessage(
          remoteJid,
          {
            image: buffer,
            caption: `🖼️ *DLA Media*\n📁 ${file}\n\n${ctx.footer}`,
          },
          rawMessage ? { quoted: rawMessage } : undefined
        );
      } else {
        sent = await sock.sendMessage(
          remoteJid,
          {
            document: buffer,
            mimetype: details.mimetype,
            fileName: file,
            caption: `📦 *DLA File*\n📁 ${file}\n\n${ctx.footer}`,
          },
          rawMessage ? { quoted: rawMessage } : undefined
        );
      }
      if (sent?.key?.id && ctx.onMessageSent) {
        ctx.onMessageSent(sent.key.id, `[📥 DLA: ${file}]`);
      }
    }

    return true;
  } catch {
    return false;
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true }).catch(() => {});
  }
}

/**
 * Executes the `.dla` Universal Media Downloader command.
 */
export async function executeDlaCommand(ctx: DlaExecutionContext): Promise<string> {
  const { argString, prefix, footer, sock, remoteJid, rawMessage } = ctx;
  const quoted = getQuotedMessageInfo(rawMessage);
  const parsed = parseDlaCommandInput(argString, quoted.text);

  if (parsed.mode === 'help') {
    return `${getDlaHelpMessage(prefix)}\n\n${footer}`;
  }

  // 1. Cookies upload (`dla cookies <text>` or reply to a cookies file)
  if (parsed.mode === 'cookies') {
    const binDir = path.join(process.cwd(), 'media', 'bin');
    await fs.mkdir(binDir, { recursive: true });
    let cookieContent = parsed.cookieText;

    if (!cookieContent && quoted.documentMessage) {
      try {
        const stream = await downloadContentFromMessage(quoted.documentMessage, 'document');
        let buf = Buffer.from([]);
        for await (const chunk of stream) {
          buf = Buffer.concat([buf, chunk]);
        }
        cookieContent = buf.toString('utf8');
      } catch {}
    }

    if (!cookieContent) {
      return `╭━━〔 🍪 *DLA COOKIES* 〕━━┈⊷\n┃ ⚠️ Provide cookies text or reply to a \`cookies.txt\` file:\n┃ \`${prefix}dla cookies <Netscape cookies text>\`\n╰━━━━━━━━━━━━━━━━━━┈⊷\n\n${footer}`;
    }

    const cookieFile = path.join(binDir, 'yt-dlp.cookies.txt');
    await fs.writeFile(cookieFile, cookieContent, 'utf8');
    return `╭━━〔 🍪 *DLA COOKIES SAVED* 〕━━┈⊷\n┃ ✅ Cookies uploaded and stored in \`media/bin/yt-dlp.cookies.txt\`.\n╰━━━━━━━━━━━━━━━━━━━━━━┈⊷\n\n${footer}`;
  }

  return dlaQueue.add(async () => {
    if (sock && remoteJid && rawMessage?.key) {
      try {
        await sock.sendMessage(remoteJid, { react: { text: '⏳', key: rawMessage.key } });
      } catch {}
    }

    // 2. Try native yt-dlp binary first if available on host (especially when time segments `--t` are requested)
    const ytDlpHandled = await tryYtDlpDownload(parsed, ctx);
    if (ytDlpHandled) {
      if (sock && remoteJid && rawMessage?.key) {
        try {
          await sock.sendMessage(remoteJid, { react: { text: '✅', key: rawMessage.key } });
        } catch {}
      }
      return '';
    }

    const qualityBadge = parsed.quality ? ` • ${parsed.quality.label}` : '';
    const segmentBadge = parsed.timeRanges ? ` • Segment: ${parsed.timeRanges}` : '';

    // 3. URL Downloads (`dla <url>`, `dla 1080 <url>`, `dla mp3 <url>`)
    if (parsed.mode === 'url_video' || parsed.mode === 'url_audio') {
      const targetUrl = parsed.urls[0];
      const lowerUrl = targetUrl.toLowerCase();

      // 3A. TikTok URL
      if (lowerUrl.includes('tiktok.com')) {
        const tk = await resolveTikTokDownload(targetUrl);
        if (tk) {
          const wantAudio = parsed.mode === 'url_audio';
          const caption =
            `╭━━〔 📥 *DLA · TIKTOK${qualityBadge.toUpperCase()}* 〕━━┈⊷\n` +
            `┃ 🎬 *Title:* ${tk.title.slice(0, 180)}\n` +
            `┃ 👤 *Creator:* ${tk.author}\n` +
            `┃ ⏱ *Duration:* ${tk.duration}\n` +
            `┃ 📥 *Direct Link:* ${wantAudio && tk.audioUrl ? tk.audioUrl : tk.videoUrl}\n` +
            `╰━━━━━━━━━━━━━━━━━━━━━━━━┈⊷\n\n${footer}`;

          if (sock && remoteJid) {
            try {
              if (wantAudio && tk.audioUrl) {
                const sent = await sock.sendMessage(
                  remoteJid,
                  { audio: { url: tk.audioUrl }, mimetype: 'audio/mpeg', ptt: false, fileName: 'dla-tiktok.mp3' },
                  rawMessage ? { quoted: rawMessage } : undefined
                );
                if (sent?.key?.id && ctx.onMessageSent) ctx.onMessageSent(sent.key.id, `[📥 DLA TikTok MP3]`);
                return '';
              }
              const sent = await sock.sendMessage(
                remoteJid,
                { video: { url: tk.videoUrl }, mimetype: 'video/mp4', caption },
                rawMessage ? { quoted: rawMessage } : undefined
              );
              if (sent?.key?.id && ctx.onMessageSent) ctx.onMessageSent(sent.key.id, `[📥 DLA TikTok Video]`);
              return '';
            } catch {}
          }
          return caption;
        }
      }

      // 3B. Facebook URL
      if (lowerUrl.includes('facebook.com') || lowerUrl.includes('fb.watch')) {
        const fb = await resolveFacebookDownload(targetUrl);
        if (fb) {
          const caption =
            `╭━━〔 📥 *DLA · FACEBOOK${qualityBadge.toUpperCase()}* 〕━━┈⊷\n` +
            `┃ 🎬 *Title:* ${fb.title}\n` +
            `┃ 🎞 *Stream:* ${fb.duration}\n` +
            `┃ 📥 *Direct MP4:* ${fb.videoUrl}\n` +
            `╰━━━━━━━━━━━━━━━━━━━━━━━━┈⊷\n\n${footer}`;
          if (sock && remoteJid) {
            try {
              const sent = await sock.sendMessage(
                remoteJid,
                { video: { url: fb.videoUrl }, mimetype: 'video/mp4', caption },
                rawMessage ? { quoted: rawMessage } : undefined
              );
              if (sent?.key?.id && ctx.onMessageSent) ctx.onMessageSent(sent.key.id, `[📥 DLA Facebook Video]`);
              return '';
            } catch {}
          }
          return caption;
        }
      }

      // 3C. Instagram URL
      if (lowerUrl.includes('instagram.com')) {
        const ig = await resolveInstagramDownload(targetUrl);
        if (ig) {
          const caption =
            `╭━━〔 📥 *DLA · INSTAGRAM${qualityBadge.toUpperCase()}* 〕━━┈⊷\n` +
            `┃ 📸 *Post:* ${ig.title}\n` +
            `┃ 🎞 *Type:* ${ig.mediaType.toUpperCase()}\n` +
            `┃ 📥 *Direct Media:* ${ig.mediaUrl}\n` +
            `╰━━━━━━━━━━━━━━━━━━━━━━━━┈⊷\n\n${footer}`;
          if (sock && remoteJid) {
            try {
              const payload =
                ig.mediaType === 'video'
                  ? { video: { url: ig.mediaUrl }, mimetype: 'video/mp4', caption }
                  : { image: { url: ig.mediaUrl }, caption };
              const sent = await sock.sendMessage(remoteJid, payload, rawMessage ? { quoted: rawMessage } : undefined);
              if (sent?.key?.id && ctx.onMessageSent) ctx.onMessageSent(sent.key.id, `[📥 DLA Instagram]`);
              return '';
            } catch {}
          }
          return caption;
        }
      }

      // 3D. Twitter / X URL
      if (lowerUrl.includes('twitter.com') || lowerUrl.includes('x.com')) {
        const tw = await resolveTwitterDownload(targetUrl);
        if (tw) {
          const caption =
            `╭━━〔 📥 *DLA · TWITTER / X${qualityBadge.toUpperCase()}* 〕━━┈⊷\n` +
            `┃ 👤 *Author:* ${tw.author}\n` +
            `┃ 💬 *Post:* ${tw.title}\n` +
            `┃ 📥 *Direct Media:* ${tw.mediaUrl}\n` +
            `╰━━━━━━━━━━━━━━━━━━━━━━━━┈⊷\n\n${footer}`;
          if (sock && remoteJid) {
            try {
              const payload =
                tw.mediaType === 'video'
                  ? { video: { url: tw.mediaUrl }, mimetype: 'video/mp4', caption }
                  : { image: { url: tw.mediaUrl }, caption };
              const sent = await sock.sendMessage(remoteJid, payload, rawMessage ? { quoted: rawMessage } : undefined);
              if (sent?.key?.id && ctx.onMessageSent) ctx.onMessageSent(sent.key.id, `[📥 DLA Twitter]`);
              return '';
            } catch {}
          }
          return caption;
        }
      }

      // 3E. Google Drive URL
      if (lowerUrl.includes('drive.google.com')) {
        const gd = resolveGoogleDriveDirectUrl(targetUrl);
        if (gd) {
          return (
            `╭━━〔 📥 *DLA · GOOGLE DRIVE* 〕━━┈⊷\n` +
            `┃ 🆔 *File ID:* \`${gd.fileId}\`\n` +
            `┃ 📥 *Direct Download:* ${gd.directUrl}\n` +
            `╰━━━━━━━━━━━━━━━━━━━━━━━━┈⊷\n\n${footer}`
          );
        }
      }

      // 3F. GitHub Repo URL
      if (lowerUrl.includes('github.com') && !lowerUrl.match(/\.(zip|tar\.gz|apk|mp4|mp3)$/i)) {
        const gh = parseGitHubRepoInput(targetUrl);
        if (gh) {
          return (
            `╭━━〔 📥 *DLA · GITHUB ARCHIVE* 〕━━┈⊷\n` +
            `┃ 📦 *Repo:* ${gh.fullName}\n` +
            `┃ 📥 *Direct ZIP:* ${gh.zipUrl}\n` +
            `╰━━━━━━━━━━━━━━━━━━━━━━━━┈⊷\n\n${footer}`
          );
        }
      }

      // 3G. Direct Media/Document File URL (.mp4, .mp3, .jpg, .png, .pdf, .apk, .zip, etc.)
      const fileDetails = getDlaFileDetails(targetUrl);
      if (fileDetails.ext && !lowerUrl.includes('youtube.com') && !lowerUrl.includes('youtu.be')) {
        const fileName = path.basename(targetUrl.split('?')[0]) || `dla_file.${fileDetails.ext}`;
        const caption =
          `╭━━〔 📥 *DLA · DIRECT ${fileDetails.category.toUpperCase()}* 〕━━┈⊷\n` +
          `┃ 📁 *File:* ${fileName}\n` +
          `┃ 🏷️ *MIME:* ${fileDetails.mimetype}\n` +
          `┃ 🔗 *URL:* ${targetUrl}\n` +
          `╰━━━━━━━━━━━━━━━━━━━━━━━━┈⊷\n\n${footer}`;
        if (sock && remoteJid) {
          try {
            let payload: any;
            if (fileDetails.category === 'video') {
              payload = { video: { url: targetUrl }, mimetype: fileDetails.mimetype, caption };
            } else if (fileDetails.category === 'audio') {
              payload = { audio: { url: targetUrl }, mimetype: fileDetails.mimetype, ptt: false, fileName };
            } else if (fileDetails.category === 'image') {
              payload = { image: { url: targetUrl }, caption };
            } else {
              payload = { document: { url: targetUrl }, mimetype: fileDetails.mimetype, fileName, caption };
            }
            const sent = await sock.sendMessage(remoteJid, payload, rawMessage ? { quoted: rawMessage } : undefined);
            if (sent?.key?.id && ctx.onMessageSent) ctx.onMessageSent(sent.key.id, `[📥 DLA File: ${fileName}]`);
            return '';
          } catch {}
        }
        return caption;
      }

      // 3H. YouTube or Generic Web Video/Audio URL
      if (parsed.mode === 'url_audio') {
        const audio = await resolveOpenSourceAudioDownload(targetUrl);
        if (audio) {
          const caption =
            `╭━━〔 🎵 *DLA MP3 · ${audio.provider.toUpperCase()}* 〕━━┈⊷\n` +
            `┃ 🎶 *Title:* ${audio.title}\n` +
            `┃ 👤 *Artist:* ${audio.artist}\n` +
            `┃ ⏱ *Duration:* ${audio.duration}\n` +
            `┃ 📥 *Direct Audio:* ${audio.audioUrl}\n` +
            `╰━━━━━━━━━━━━━━━━━━━━━━━━┈⊷\n\n${footer}`;
          if (sock && remoteJid) {
            try {
              const sent = await sock.sendMessage(
                remoteJid,
                {
                  audio: { url: audio.audioUrl },
                  mimetype: audio.mimetype || 'audio/mp4',
                  ptt: false,
                  fileName: `${audio.title.replace(/[^\w\s-]/g, '').trim() || 'dla-audio'}.mp3`,
                },
                rawMessage ? { quoted: rawMessage } : undefined
              );
              if (sent?.key?.id && ctx.onMessageSent) ctx.onMessageSent(sent.key.id, `[🎵 DLA Audio: ${audio.title}]`);
              return '';
            } catch {}
          }
          return caption;
        }
      } else {
        const video = await resolveOpenSourceVideoDownload(targetUrl);
        if (video) {
          const caption =
            `╭━━〔 🎬 *DLA VIDEO${qualityBadge.toUpperCase()} · ${video.provider.toUpperCase()}* 〕━━┈⊷\n` +
            `┃ 🎥 *Title:* ${video.title}\n` +
            `┃ 👤 *Author:* ${video.author}\n` +
            `┃ ⏱ *Duration:* ${video.duration}${segmentBadge}\n` +
            `┃ 📥 *Direct MP4:* ${video.videoUrl}\n` +
            `╰━━━━━━━━━━━━━━━━━━━━━━━━┈⊷\n\n${footer}`;
          if (sock && remoteJid) {
            try {
              const sent = await sock.sendMessage(
                remoteJid,
                { video: { url: video.videoUrl }, mimetype: 'video/mp4', caption },
                rawMessage ? { quoted: rawMessage } : undefined
              );
              if (sent?.key?.id && ctx.onMessageSent) ctx.onMessageSent(sent.key.id, `[🎬 DLA Video: ${video.title}]`);
              return '';
            } catch {}
          }
          return caption;
        }
      }
    }

    // 4. Video Search (`dla vd <query>` or `dla vd 1080 <query>`)
    if (parsed.mode === 'search_video') {
      const [video, ytList] = await Promise.all([
        resolveOpenSourceVideoDownload(parsed.query),
        searchYouTubeVideos(parsed.query, 1),
      ]);
      const ytTop = ytList[0];

      if (video) {
        const caption =
          `╭━━〔 🎥 *DLA VIDEO${qualityBadge.toUpperCase()} · ${video.provider.toUpperCase()}* 〕━━┈⊷\n` +
          `┃ 🎬 *Title:* ${video.title}\n` +
          `┃ 👤 *Channel:* ${video.author}\n` +
          `┃ ⏱ *Duration:* ${video.duration}\n` +
          `┃ 🔗 *Source:* ${ytTop?.url || video.sourceUrl}\n` +
          `┃ 📥 *Direct MP4:* ${video.videoUrl}\n` +
          `╰━━━━━━━━━━━━━━━━━━━━━━━━┈⊷\n\n${footer}`;

        if (sock && remoteJid) {
          try {
            const sent = await sock.sendMessage(
              remoteJid,
              { video: { url: video.videoUrl }, mimetype: 'video/mp4', caption },
              rawMessage ? { quoted: rawMessage } : undefined
            );
            if (sent?.key?.id && ctx.onMessageSent) ctx.onMessageSent(sent.key.id, `[🎥 DLA Video: ${video.title}]`);
            if (rawMessage?.key) {
              try {
                await sock.sendMessage(remoteJid, { react: { text: '✅', key: rawMessage.key } });
              } catch {}
            }
            return '';
          } catch {}
        }
        return caption;
      }

      if (ytTop) {
        return (
          `╭━━〔 🎥 *DLA VIDEO SEARCH${qualityBadge.toUpperCase()}* 〕━━┈⊷\n` +
          `┃ 🎬 *Title:* ${ytTop.title}\n` +
          `┃ 👤 *Channel:* ${ytTop.channel}\n` +
          `┃ ⏱ *Duration:* ${ytTop.duration}\n` +
          `┃ 🔗 *Watch:* ${ytTop.url}\n` +
          `╰━━━━━━━━━━━━━━━━━━━━━━━━┈⊷\n\n${footer}`
        );
      }
    }

    // 5. Default Song / Audio Search (`dla <query>`)
    const [audio, ytList] = await Promise.all([
      resolveOpenSourceAudioDownload(parsed.query || argString),
      searchYouTubeVideos(parsed.query || argString, 1),
    ]);
    const ytTop = ytList[0];

    if (audio) {
      const caption =
        `╭━━〔 🎶 *DLA AUDIO · ${audio.provider.toUpperCase()}* 〕━━┈⊷\n` +
        `┃ 🎵 *Title:* ${audio.title}\n` +
        `┃ 👤 *Artist:* ${audio.artist}\n` +
        `┃ ⏱ *Duration:* ${audio.duration}\n` +
        `┃ 🔗 *Source:* ${ytTop?.url || audio.sourceUrl}\n` +
        `┃ 📥 *Direct Stream:* ${audio.audioUrl}\n` +
        `╰━━━━━━━━━━━━━━━━━━━━━━━━┈⊷\n\n${footer}`;

      if (sock && remoteJid) {
        try {
          if (audio.thumbnail || ytTop?.thumbnail) {
            try {
              const infoSent = await sock.sendMessage(
                remoteJid,
                { image: { url: (audio.thumbnail || ytTop?.thumbnail)! }, caption },
                rawMessage ? { quoted: rawMessage } : undefined
              );
              if (infoSent?.key?.id && ctx.onMessageSent) ctx.onMessageSent(infoSent.key.id, caption);
            } catch {}
          }
          const sent = await sock.sendMessage(
            remoteJid,
            {
              audio: { url: audio.audioUrl },
              mimetype: audio.mimetype || 'audio/mp4',
              ptt: false,
              fileName: `${audio.title.replace(/[^\w\s-]/g, '').trim() || 'dla-song'}.mp3`,
            },
            rawMessage ? { quoted: rawMessage } : undefined
          );
          if (sent?.key?.id && ctx.onMessageSent) ctx.onMessageSent(sent.key.id, `[🎶 DLA Song: ${audio.title}]`);
          if (rawMessage?.key) {
            try {
              await sock.sendMessage(remoteJid, { react: { text: '✅', key: rawMessage.key } });
            } catch {}
          }
          return '';
        } catch {}
      }
      return caption;
    }

    return `${getDlaHelpMessage(prefix)}\n\n${footer}`;
  });
}
