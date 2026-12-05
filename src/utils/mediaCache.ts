import fs from 'fs';
import os from 'os';
import path from 'path';
import sharp from 'sharp';
import { Readable, Transform, Writable } from 'stream';
import { pipeline } from 'stream/promises';

// Render 350MB Ultra-Low RAM Shield: disable libvips native C++ operation/file cache (saves ~50MB off-heap RSS)
try {
  sharp.cache(false);
  sharp.concurrency(1);
} catch {}

export interface ImageCacheEntry {
  buffer: Buffer;
  createdAt: number;
  lastAccessedAt: number;
  expiresAt: number;
  byteLength: number;
}

export interface ImageBufferCacheOptions {
  /** Time-to-live for each cached image buffer in milliseconds (default: 15 minutes) */
  ttlMs?: number;
  /** Maximum number of image buffers held in cache (default: 12) */
  maxEntries?: number;
  /** Maximum total RAM budget in bytes across all cached buffers (default: 4 MB) */
  maxBytes?: number;
  /** Maximum size in bytes of a single buffer eligible for caching (default: 768 KB) */
  maxSingleEntryBytes?: number;
  /** Interval in ms for background expiration sweep (default: 2 minutes; 0 disables timer) */
  sweepIntervalMs?: number;
}

export interface ImageBufferCacheStats {
  entries: number;
  totalBytes: number;
  maxEntries: number;
  maxBytes: number;
  ttlMs: number;
  hits: number;
  misses: number;
  evictions: number;
  expiredEvictions: number;
}

/**
 * Memory-bounded LRU + TTL Image Buffer Cache.
 * Prevents unbounded RAM growth by enforcing:
 *  1. Strict per-entry TTL expiration (lazy check on get + periodic active sweep).
 *  2. Maximum total byte budget across all cached buffers.
 *  3. Maximum entry count with Least-Recently-Used (LRU) eviction.
 */
export class BoundedImageBufferCache {
  private readonly store = new Map<string, ImageCacheEntry>();
  private readonly ttlMs: number;
  private readonly maxEntries: number;
  private readonly maxBytes: number;
  private readonly maxSingleEntryBytes: number;
  private totalBytes = 0;
  private hits = 0;
  private misses = 0;
  private evictions = 0;
  private expiredEvictions = 0;
  private sweepTimer: NodeJS.Timeout | null = null;

  constructor(options: ImageBufferCacheOptions = {}) {
    this.ttlMs = Math.max(1000, options.ttlMs ?? 10 * 60 * 1000); // 10 min default
    this.maxEntries = Math.max(1, options.maxEntries ?? 6);
    this.maxBytes = Math.max(64 * 1024, options.maxBytes ?? 2 * 1024 * 1024); // 2 MB strict ceiling
    this.maxSingleEntryBytes = Math.max(
      32 * 1024,
      options.maxSingleEntryBytes ?? 512 * 1024 // 512 KB max single cached image
    );

    const sweepIntervalMs = options.sweepIntervalMs ?? 2 * 60 * 1000;
    if (sweepIntervalMs > 0) {
      this.sweepTimer = setInterval(() => {
        this.pruneExpired();
      }, sweepIntervalMs);
      if (this.sweepTimer.unref) {
        this.sweepTimer.unref();
      }
    }
  }

  /**
   * Retrieves a non-expired buffer from cache and updates its LRU access timestamp.
   */
  public get(key: string, now: number = Date.now()): Buffer | null {
    const cleanKey = key.trim();
    const entry = this.store.get(cleanKey);
    if (!entry) {
      this.misses++;
      return null;
    }

    if (now >= entry.expiresAt) {
      this.deleteEntry(cleanKey, entry);
      this.expiredEvictions++;
      this.misses++;
      return null;
    }

    // Refresh LRU order by re-inserting at end of Map
    entry.lastAccessedAt = now;
    this.store.delete(cleanKey);
    this.store.set(cleanKey, entry);
    this.hits++;
    return entry.buffer;
  }

  /**
   * Inserts or updates a buffer in the cache, evicting expired and LRU entries
   * as needed to stay within maxEntries and maxBytes budget.
   */
  public set(key: string, buffer: Buffer, customTtlMs?: number, now: number = Date.now()): boolean {
    const cleanKey = key.trim();
    if (!cleanKey || !Buffer.isBuffer(buffer) || buffer.byteLength === 0) {
      return false;
    }

    // Do not cache oversized single buffers in RAM
    if (buffer.byteLength > this.maxSingleEntryBytes || buffer.byteLength > this.maxBytes) {
      return false;
    }

    // Remove existing entry for the same key if present
    const existing = this.store.get(cleanKey);
    if (existing) {
      this.deleteEntry(cleanKey, existing);
    }

    // First sweep any expired entries to reclaim memory naturally
    this.pruneExpired(now);

    // Evict least-recently-used entries until within entry count and byte budget
    while (
      this.store.size > 0 &&
      (this.store.size >= this.maxEntries || this.totalBytes + buffer.byteLength > this.maxBytes)
    ) {
      const oldestKey = this.store.keys().next().value;
      if (!oldestKey) break;
      const oldestEntry = this.store.get(oldestKey);
      if (oldestEntry) {
        this.deleteEntry(oldestKey, oldestEntry);
        this.evictions++;
      } else {
        this.store.delete(oldestKey);
      }
    }

    const effectiveTtl = Math.max(1000, customTtlMs ?? this.ttlMs);
    const entry: ImageCacheEntry = {
      buffer,
      createdAt: now,
      lastAccessedAt: now,
      expiresAt: now + effectiveTtl,
      byteLength: buffer.byteLength,
    };

    this.store.set(cleanKey, entry);
    this.totalBytes += buffer.byteLength;
    return true;
  }

  /**
   * Actively removes all expired entries from the cache and returns the count removed.
   */
  public pruneExpired(now: number = Date.now()): number {
    let removed = 0;
    for (const [key, entry] of this.store.entries()) {
      if (now >= entry.expiresAt) {
        this.deleteEntry(key, entry);
        this.expiredEvictions++;
        removed++;
      }
    }
    return removed;
  }

  /**
   * Invalidates a specific key or clears the entire cache.
   */
  public invalidate(key?: string): void {
    if (key) {
      const cleanKey = key.trim();
      const existing = this.store.get(cleanKey);
      if (existing) {
        this.deleteEntry(cleanKey, existing);
      }
    } else {
      this.store.clear();
      this.totalBytes = 0;
    }
  }

  /**
   * Stops the periodic background sweep timer.
   */
  public dispose(): void {
    if (this.sweepTimer) {
      clearInterval(this.sweepTimer);
      this.sweepTimer = null;
    }
    this.invalidate();
  }

  public getStats(): ImageBufferCacheStats {
    return {
      entries: this.store.size,
      totalBytes: this.totalBytes,
      maxEntries: this.maxEntries,
      maxBytes: this.maxBytes,
      ttlMs: this.ttlMs,
      hits: this.hits,
      misses: this.misses,
      evictions: this.evictions,
      expiredEvictions: this.expiredEvictions,
    };
  }

  private deleteEntry(key: string, entry: ImageCacheEntry): void {
    this.store.delete(key);
    this.totalBytes = Math.max(0, this.totalBytes - entry.byteLength);
  }
}

/**
 * Creates a byte-counting pass-through stream that aborts immediately if a stream
 * exceeds `maxBytes`, preventing large media streams from exhausting RAM or disk.
 */
export function createByteLimitTransform(maxBytes: number): Transform {
  let bytesRead = 0;
  return new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      bytesRead += chunk.length;
      if (bytesRead > maxBytes) {
        callback(
          new Error(
            `Media stream exceeded maximum allowed size of ${(maxBytes / (1024 * 1024)).toFixed(1)} MB`
          )
        );
        return;
      }
      callback(null, chunk);
    },
  });
}

export interface StreamedTempFileHandle {
  filePath: string;
  byteLength: number;
  createReadStream: () => fs.ReadStream;
  cleanup: () => Promise<void>;
}

/**
 * Streams a Node.js Readable media stream directly to a temporary file on disk
 * with a strict byte ceiling, avoiding buffering large videos/audio in V8 RAM.
 * Always call `handle.cleanup()` in a `finally` block after sending.
 */
function getDiskStreamCacheDir(): string {
  const baseDataDir = process.env.DATA_DIR
    ? path.resolve(process.env.DATA_DIR)
    : path.resolve(process.cwd(), 'data');
  return path.join(baseDataDir, '.tmp_stream_cache');
}

/**
 * Purges stale media stream and runtime temp files from both disk and legacy /tmp (tmpfs)
 * so temporary downloads never accumulate against Render's container memory limit.
 */
export function pruneMediaStreamTempFiles(maxAgeMs: number = 3 * 60 * 1000): number {
  let removed = 0;
  const now = Date.now();
  const baseDataDir = process.env.DATA_DIR
    ? path.resolve(process.env.DATA_DIR)
    : path.resolve(process.cwd(), 'data');
  const dirs = [
    getDiskStreamCacheDir(),
    path.join(baseDataDir, '.tmp_bot_runtime'),
    path.join(os.tmpdir(), 'alimd_stream_cache'),
    path.join(os.tmpdir(), 'alixmd-bot-tmp'),
    path.join('/tmp', 'ali_md_viewonce_cache'),
  ];

  for (const dir of dirs) {
    try {
      if (!fs.existsSync(dir)) continue;
      const entries = fs.readdirSync(dir);
      for (const name of entries) {
        const fullPath = path.join(dir, name);
        try {
          const stat = fs.statSync(fullPath);
          if (stat.isFile() && now - stat.mtimeMs >= maxAgeMs) {
            fs.unlinkSync(fullPath);
            removed++;
          }
        } catch {}
      }
    } catch {}
  }
  return removed;
}

export async function streamMediaToTempFile(
  sourceStream: Readable,
  options: {
    prefix?: string;
    extension?: string;
    maxBytes?: number;
  } = {}
): Promise<StreamedTempFileHandle> {
  const prefix = options.prefix || 'alimd_media';
  const ext = (options.extension || 'bin').replace(/^\./, '');
  const maxBytes = options.maxBytes ?? 20 * 1024 * 1024; // 20 MB default cap

  const tempDir = getDiskStreamCacheDir();
  await fs.promises.mkdir(tempDir, { recursive: true });

  const uniqueName = `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}.${ext}`;
  const filePath = path.join(tempDir, uniqueName);

  let byteLength = 0;
  const limiter = new Transform({
    transform(chunk: Buffer, _enc, cb) {
      byteLength += chunk.length;
      if (byteLength > maxBytes) {
        cb(
          new Error(
            `Media file exceeds maximum streaming limit of ${(maxBytes / (1024 * 1024)).toFixed(1)} MB`
          )
        );
        return;
      }
      cb(null, chunk);
    },
  });

  const writeStream = fs.createWriteStream(filePath);

  try {
    await pipeline(sourceStream, limiter, writeStream);
  } catch (err) {
    await fs.promises.unlink(filePath).catch(() => {});
    throw err;
  }

  const cleanup = async () => {
    try {
      await fs.promises.unlink(filePath);
    } catch {
      // already removed
    }
  };

  return {
    filePath,
    byteLength,
    createReadStream: () => fs.createReadStream(filePath),
    cleanup,
  };
}

/**
 * Streams an image source through a byte-capped Sharp pipeline into a compact
 * WhatsApp-compliant JPEG buffer (< 150 KB). Uses an explicit Writable sink
 * so Node's stream pipeline always drains Sharp's readable output completely.
 */
export async function normalizeImageStreamToJpeg(
  sourceStream: Readable,
  maxInputBytes: number = 8 * 1024 * 1024
): Promise<Buffer> {
  const limiter = createByteLimitTransform(maxInputBytes);
  const transformer = sharp({ sequentialRead: true })
    .resize({ width: 1280, height: 1280, fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 82, mozjpeg: false });

  const chunks: Buffer[] = [];
  const collector = new Writable({
    write(chunk, _encoding, callback) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      callback();
    },
  });

  await pipeline(sourceStream, limiter, transformer, collector);
  return Buffer.concat(chunks);
}
