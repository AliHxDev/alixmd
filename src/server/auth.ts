import crypto from 'crypto';
import type { Request, Response, NextFunction } from 'express';
import { botDb } from './db.ts';

interface RateLimitEntry {
  attempts: number;
  firstAttempt: number;
  blockedUntil: number;
}

const loginAttempts = new Map<string, RateLimitEntry>();
const MAX_ATTEMPTS = 5;
const WINDOW_MS = 15 * 60 * 1000; // 15 minutes
const BLOCK_DURATION_MS = 15 * 60 * 1000; // 15 minutes
const SESSION_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

export function isPasswordConfigured(): boolean {
  const pwd = process.env.ADMIN_PASSWORD;
  return typeof pwd === 'string' && pwd.trim().length > 0;
}

export function verifyPassword(providedPassword: string): boolean {
  if (!isPasswordConfigured()) {
    return false;
  }

  const expectedPassword = process.env.ADMIN_PASSWORD!.trim();
  const provided = (providedPassword || '').trim();

  // Timing-safe comparison to prevent timing attacks
  const expectedBuffer = Buffer.from(expectedPassword, 'utf8');
  const providedBuffer = Buffer.from(provided, 'utf8');

  if (expectedBuffer.length !== providedBuffer.length) {
    // Constant time dummy check to prevent length leak
    crypto.timingSafeEqual(expectedBuffer, expectedBuffer);
    return false;
  }

  return crypto.timingSafeEqual(expectedBuffer, providedBuffer);
}

export function checkRateLimit(ip: string): { allowed: boolean; remainingAttempts: number; retryAfterSeconds?: number } {
  const now = Date.now();
  const entry = loginAttempts.get(ip);

  if (!entry) {
    return { allowed: true, remainingAttempts: MAX_ATTEMPTS };
  }

  if (entry.blockedUntil > now) {
    const retryAfterSeconds = Math.ceil((entry.blockedUntil - now) / 1000);
    return { allowed: false, remainingAttempts: 0, retryAfterSeconds };
  }

  // If window expired, reset attempts
  if (now - entry.firstAttempt > WINDOW_MS) {
    loginAttempts.delete(ip);
    return { allowed: true, remainingAttempts: MAX_ATTEMPTS };
  }

  const remaining = Math.max(0, MAX_ATTEMPTS - entry.attempts);
  return { allowed: remaining > 0, remainingAttempts: remaining };
}

export function recordFailedAttempt(ip: string): { remainingAttempts: number; retryAfterSeconds?: number } {
  const now = Date.now();
  const entry = loginAttempts.get(ip) || { attempts: 0, firstAttempt: now, blockedUntil: 0 };

  entry.attempts += 1;
  if (entry.attempts >= MAX_ATTEMPTS) {
    entry.blockedUntil = now + BLOCK_DURATION_MS;
    loginAttempts.set(ip, entry);
    const retryAfterSeconds = Math.ceil(BLOCK_DURATION_MS / 1000);
    return { remainingAttempts: 0, retryAfterSeconds };
  }

  loginAttempts.set(ip, entry);
  return { remainingAttempts: Math.max(0, MAX_ATTEMPTS - entry.attempts) };
}

export function clearRateLimit(ip: string): void {
  loginAttempts.delete(ip);
}

export function createAdminSession(ip: string): string {
  const token = `adm_${crypto.randomBytes(32).toString('hex')}`;
  const expiresAt = Date.now() + SESSION_TTL_MS;
  botDb.createSession(token, expiresAt, ip);
  return token;
}

export function extractToken(req: Request): string | null {
  // Check Authorization: Bearer <token>
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    return authHeader.substring(7).trim();
  }

  // Check custom header x-admin-token
  const customHeader = req.headers['x-admin-token'];
  if (typeof customHeader === 'string' && customHeader.trim()) {
    return customHeader.trim();
  }

  // Check cookies if present
  const cookies = req.headers.cookie;
  if (cookies) {
    const match = cookies.match(/(?:^|;\s*)admin_token=([^;]+)/);
    if (match && match[1]) {
      return decodeURIComponent(match[1]);
    }
  }

  return null;
}

export function requireAdminAuth(req: Request, res: Response, next: NextFunction) {
  const token = extractToken(req);

  if (!token) {
    return res.status(401).json({
      success: false,
      error: 'Authentication required. Please log in to the Admin Panel.',
    });
  }

  const session = botDb.getSession(token);
  if (!session) {
    return res.status(401).json({
      success: false,
      error: 'Session expired or invalid. Please log in again.',
    });
  }

  // Attach session info to request
  (req as any).adminSession = session;
  next();
}

const CLUSTER_SIGNATURE_MAX_SKEW_MS = 5 * 60 * 1000;

export function getClusterSigningSecrets(): string[] {
  const candidates = [
    process.env.CLUSTER_SHARED_SECRET,
    process.env.ADMIN_PASSWORD,
    process.env.SESSION_ENCRYPTION_KEY,
  ];
  const unique: string[] = [];
  for (const c of candidates) {
    const clean = typeof c === 'string' ? c.trim() : '';
    if (clean && !unique.includes(clean)) {
      unique.push(clean);
    }
  }
  return unique;
}

export function createClusterAuthHeaders(
  method: string,
  requestPath: string,
  secretOverride?: string
): Record<string, string> {
  const secret = (secretOverride || getClusterSigningSecrets()[0] || '').trim();
  if (!secret) {
    return {};
  }
  const ts = String(Date.now());
  const normalizedMethod = String(method || 'GET').toUpperCase();
  const normalizedPath = String(requestPath || '/').split('?')[0];
  const payload = `${ts}:${normalizedMethod}:${normalizedPath}`;
  const sig = crypto.createHmac('sha256', secret).update(payload, 'utf8').digest('hex');
  return {
    'X-Cluster-Timestamp': ts,
    'X-Cluster-Signature': sig,
  };
}

export function verifyClusterRequestSignature(params: {
  timestampHeader?: string | string[] | undefined;
  signatureHeader?: string | string[] | undefined;
  method: string;
  requestPath: string;
  secrets?: string[];
  nowMs?: number;
}): boolean {
  const rawTs = Array.isArray(params.timestampHeader)
    ? params.timestampHeader[0]
    : params.timestampHeader;
  const rawSig = Array.isArray(params.signatureHeader)
    ? params.signatureHeader[0]
    : params.signatureHeader;
  if (!rawTs || !rawSig) return false;

  const tsNum = Number(rawTs);
  const now = params.nowMs ?? Date.now();
  if (!Number.isFinite(tsNum) || Math.abs(now - tsNum) > CLUSTER_SIGNATURE_MAX_SKEW_MS) {
    return false;
  }

  const secrets = (params.secrets ?? getClusterSigningSecrets()).filter(
    (s) => typeof s === 'string' && s.trim().length > 0
  );
  if (secrets.length === 0) return false;

  const normalizedMethod = String(params.method || 'GET').toUpperCase();
  const normalizedPath = String(params.requestPath || '/').split('?')[0];
  const payload = `${String(rawTs).trim()}:${normalizedMethod}:${normalizedPath}`;
  const providedBuf = Buffer.from(String(rawSig).trim(), 'utf8');

  for (const secret of secrets) {
    const expected = crypto.createHmac('sha256', secret).update(payload, 'utf8').digest('hex');
    const expectedBuf = Buffer.from(expected, 'utf8');
    if (
      providedBuf.length === expectedBuf.length &&
      crypto.timingSafeEqual(expectedBuf, providedBuf)
    ) {
      return true;
    }
  }
  return false;
}

export function requireClusterAuth(req: Request, res: Response, next: NextFunction) {
  // 1. Allow authenticated Admin Panel Bearer token
  const token = extractToken(req);
  if (token) {
    const session = botDb.getSession(token);
    if (session) {
      (req as any).adminSession = session;
      return next();
    }
  }

  // 2. Verify HMAC-signed inter-server cluster headers
  const secrets = getClusterSigningSecrets();
  if (secrets.length === 0) {
    return res.status(503).json({
      success: false,
      code: 'CLUSTER_SECRET_NOT_CONFIGURED',
      error: 'Set ADMIN_PASSWORD or CLUSTER_SHARED_SECRET on this worker server to allow cluster sync.',
    });
  }

  const fullPath = req.originalUrl || `${req.baseUrl || ''}${req.path || ''}` || req.path;
  const isValidSig = verifyClusterRequestSignature({
    timestampHeader: req.headers['x-cluster-timestamp'],
    signatureHeader: req.headers['x-cluster-signature'],
    method: req.method,
    requestPath: fullPath,
    secrets,
  });

  if (!isValidSig) {
    return res.status(401).json({
      success: false,
      code: 'CLUSTER_AUTH_FAILED',
      error: 'Cluster signature invalid. Ensure ADMIN_PASSWORD or CLUSTER_SHARED_SECRET matches Server 1.',
    });
  }

  next();
}

