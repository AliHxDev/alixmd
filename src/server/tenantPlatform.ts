import fs from 'fs';
import path from 'path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { Router, Request, Response, NextFunction } from 'express';
import { botDb } from './db.ts';
import { validatePhoneNumber, sanitizePairingCode } from '../utils/phone.ts';
import {
  countTenantUsersInSnapshot,
  hasTenantRecordsInSnapshot,
  isCompactedTenantLogoRef,
  mergePairedPhonesIntoConfigJson,
  mergeTenantPlatformSnapshotJson,
  pickBestMediaValue,
} from './tenantSnapshotMerge.ts';

export const MULTI_TENANT_SNAPSHOT_SETTING_KEY = 'multi_tenant_platform_snapshot_v1';

export interface TenantUserRecord {
  id: string;
  username: string;
  email: string;
  password_hash: string;
  reset_code_hash: string | null;
  reset_expires_at: number | null;
  pending_email: string | null;
  email_verify_code: string | null;
  created_at: number;
  updated_at: number;
}

export interface TenantBotConfigRecord {
  id: string;
  user_id: string;
  bot_name: string;
  owner_name: string;
  description: string;
  logo_url: string;
  whatsapp_number: string;
  connection_method: 'cloud_companion' | 'cloud_api';
  whatsapp_config_json: string;
  channel_url: string;
  channel_jid: string;
  channel_name: string;
  channel_forwarding_enabled: number;
  custom_slug: string;
  wizard_completed: number;
  created_at: number;
  updated_at: number;
}

export interface TenantPageCustomization {
  user_id: string;
  theme_mode: 'dark' | 'light';
  preset_name: string;
  primary_color: string;
  secondary_color: string;
  accent_color: string;
  background_style: string;
  font_family: 'Plus Jakarta Sans' | 'Outfit' | 'Inter' | 'Space Grotesk' | 'JetBrains Mono';
  button_style: string;
  button_label: string;
  page_title: string;
  page_heading: string;
  page_description: string;
  logo_url: string;
  wallpaper_url?: string;
  show_channel_banner: number;
  updated_at: number;
}

export interface TenantConnectionRecord {
  id: string;
  user_id: string;
  connection_status: 'connected' | 'pairing' | 'disconnected' | 'error';
  provider_account_id: string;
  connected_phone: string;
  routed_node: string;
  last_error: string;
  created_at: number;
  updated_at: number;
}

export interface TenantBotBehaviorConfig {
  prefix: '.' | '!' | '#' | '/';
  botMode: 'public' | 'private';
  autoStatusView: boolean;
  autoStatusReact: boolean;
  autoStatusEmoji: string;
  antiDelete: boolean;
  antiDeleteTarget: 'dm' | 'chat';
  autoTyping: boolean;
  autoRecord: boolean;
  autoRead: boolean;
  alwaysOnline: boolean;
}

export interface TenantBotTemplatesConfig {
  connectedMessage: string;
  menuFooter: string;
  menuBio: string;
  socialYoutube: string;
  socialInstagram: string;
  socialTiktok: string;
}

export interface TenantAutoReplyRule {
  id: string;
  trigger: string;
  response: string;
  matchMode: 'contains' | 'exact';
  enabled: boolean;
}

export interface TenantPlanConfig {
  tier: 'free' | 'pro' | 'vip';
  maxPairedLimit: number;
  expiresAt: number | null;
}

export interface TenantPairedDeviceDetail {
  phoneNumber: string;
  isOwnerPhone: boolean;
  connected: boolean;
  connectionStatus: string;
  routedNode: string;
  processedMessagesCount: number;
  executedCommandsCount: number;
  lastActivityAt: number | null;
  connectedAt: number | null;
}

export const DEFAULT_TENANT_BEHAVIOR: TenantBotBehaviorConfig = {
  prefix: '.',
  botMode: 'public',
  autoStatusView: false,
  autoStatusReact: false,
  autoStatusEmoji: '💚',
  antiDelete: true,
  antiDeleteTarget: 'dm',
  autoTyping: false,
  autoRecord: false,
  autoRead: false,
  alwaysOnline: false,
};

export const DEFAULT_TENANT_TEMPLATES: TenantBotTemplatesConfig = {
  connectedMessage: '',
  menuFooter: '',
  menuBio: '',
  socialYoutube: '',
  socialInstagram: '',
  socialTiktok: '',
};

export const DEFAULT_TENANT_PLAN: TenantPlanConfig = {
  tier: 'free',
  maxPairedLimit: 50,
  expiresAt: null,
};

export interface TenantRuntimeBrand {
  userId: string;
  slug: string;
  botName: string;
  ownerName: string;
  description: string;
  logoUrl: string;
  whatsappNumber: string;
  channelUrl: string;
  channelJid: string;
  channelName: string;
  channelForwardingEnabled: boolean;
  customPairingCode?: string;
  behavior?: TenantBotBehaviorConfig;
  templates?: TenantBotTemplatesConfig;
  autoReplyRules?: TenantAutoReplyRule[];
  plan?: TenantPlanConfig;
}

export interface AdminTenantRecordSummary {
  userId: string;
  username: string;
  email: string;
  botName: string;
  ownerName: string;
  description: string;
  customSlug: string;
  whatsappNumber: string;
  connectedPhone: string;
  connectionMethod: string;
  connectionStatus: string;
  routedNode: string;
  channelUrl: string;
  channelJid: string;
  channelName: string;
  channelForwardingEnabled: boolean;
  customPairingCode: string;
  logoUrl: string;
  wizardCompleted: boolean;
  pairedPhones: string[];
  pairedCount: number;
  createdAt: number;
  updatedAt: number;
  lastError: string;
  behavior: TenantBotBehaviorConfig;
  templates: TenantBotTemplatesConfig;
  autoReplyCount: number;
  plan: TenantPlanConfig;
  effectivePairedLimit: number;
}

function parseWhatsappConfigJson(raw?: string | null): Record<string, any> {
  if (!raw || typeof raw !== 'string') return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function extractTenantCustomPairingCode(whatsappConfigJson?: string | null): string {
  const parsed = parseWhatsappConfigJson(whatsappConfigJson);
  const raw = typeof parsed.customPairingCode === 'string' ? parsed.customPairingCode.trim() : '';
  if (!raw) return '';
  const clean = sanitizePairingCode(raw);
  return /^[1-9A-HJ-NP-TV-Z]{8}$/.test(clean) ? clean : '';
}

export function sanitizeTenantBehavior(input?: Partial<TenantBotBehaviorConfig> | null): TenantBotBehaviorConfig {
  const raw = input && typeof input === 'object' ? input : {};
  const validPrefixes = new Set(['.', '!', '#', '/']);
  const rawPrefix = String(raw.prefix || '').trim();
  const prefix = (validPrefixes.has(rawPrefix) ? rawPrefix : DEFAULT_TENANT_BEHAVIOR.prefix) as TenantBotBehaviorConfig['prefix'];
  const botMode: 'public' | 'private' = raw.botMode === 'private' ? 'private' : 'public';
  const antiDeleteTarget: 'dm' | 'chat' = raw.antiDeleteTarget === 'chat' ? 'chat' : 'dm';
  const rawEmoji = typeof raw.autoStatusEmoji === 'string' ? raw.autoStatusEmoji.trim().slice(0, 12) : '';

  return {
    prefix,
    botMode,
    autoStatusView: Boolean(raw.autoStatusView),
    autoStatusReact: Boolean(raw.autoStatusReact),
    autoStatusEmoji: rawEmoji || DEFAULT_TENANT_BEHAVIOR.autoStatusEmoji,
    antiDelete: raw.antiDelete === undefined ? DEFAULT_TENANT_BEHAVIOR.antiDelete : Boolean(raw.antiDelete),
    antiDeleteTarget,
    autoTyping: Boolean(raw.autoTyping),
    autoRecord: Boolean(raw.autoRecord),
    autoRead: Boolean(raw.autoRead),
    alwaysOnline: Boolean(raw.alwaysOnline),
  };
}

export function extractTenantBehavior(whatsappConfigJson?: string | null): TenantBotBehaviorConfig {
  const parsed = parseWhatsappConfigJson(whatsappConfigJson);
  return sanitizeTenantBehavior(parsed.behavior);
}

export function sanitizeTenantTemplates(input?: Partial<TenantBotTemplatesConfig> | null): TenantBotTemplatesConfig {
  const raw = input && typeof input === 'object' ? input : {};
  return {
    connectedMessage: String(raw.connectedMessage || '').trim().slice(0, 900),
    menuFooter: String(raw.menuFooter || '').trim().slice(0, 140),
    menuBio: String(raw.menuBio || '').trim().slice(0, 180),
    socialYoutube: String(raw.socialYoutube || '').trim().slice(0, 160),
    socialInstagram: String(raw.socialInstagram || '').trim().slice(0, 160),
    socialTiktok: String(raw.socialTiktok || '').trim().slice(0, 160),
  };
}

export function extractTenantTemplates(whatsappConfigJson?: string | null): TenantBotTemplatesConfig {
  const parsed = parseWhatsappConfigJson(whatsappConfigJson);
  return sanitizeTenantTemplates(parsed.templates);
}

export function sanitizeTenantAutoReplyRules(input?: unknown): TenantAutoReplyRule[] {
  if (!Array.isArray(input)) return [];
  const rules: TenantAutoReplyRule[] = [];
  for (const item of input) {
    if (!item || typeof item !== 'object') continue;
    const raw = item as Record<string, any>;
    const trigger = String(raw.trigger || '').trim().slice(0, 80);
    const response = String(raw.response || '').trim().slice(0, 1200);
    if (!trigger || !response) continue;
    const id = String(raw.id || `ar_${crypto.randomBytes(5).toString('hex')}`).trim().slice(0, 40);
    const matchMode: 'contains' | 'exact' = raw.matchMode === 'exact' ? 'exact' : 'contains';
    const enabled = raw.enabled !== false;
    rules.push({ id, trigger, response, matchMode, enabled });
    if (rules.length >= 50) break;
  }
  return rules;
}

export function extractTenantAutoReplyRules(whatsappConfigJson?: string | null): TenantAutoReplyRule[] {
  const parsed = parseWhatsappConfigJson(whatsappConfigJson);
  return sanitizeTenantAutoReplyRules(parsed.autoReplyRules);
}

export function sanitizeTenantPlan(
  input?: (Partial<TenantPlanConfig> & { maxPairedNumbers?: number; expiresAt?: number | string | null }) | null
): TenantPlanConfig & { maxPairedNumbers: number } {
  const raw = input && typeof input === 'object' ? (input as Record<string, any>) : {};
  const tier: 'free' | 'pro' | 'vip' =
    raw.tier === 'pro' ? 'pro' : raw.tier === 'vip' ? 'vip' : 'free';
  const defaultLimitForTier = tier === 'vip' ? 150 : tier === 'pro' ? 100 : 50;
  const candidateLimit =
    raw.maxPairedLimit !== undefined ? Number(raw.maxPairedLimit) : Number(raw.maxPairedNumbers);
  const maxPairedLimit =
    Number.isFinite(candidateLimit) && candidateLimit >= 1 && candidateLimit <= 500
      ? Math.floor(candidateLimit)
      : defaultLimitForTier;

  let parsedExpires: number | null = null;
  if (raw.expiresAt !== null && raw.expiresAt !== undefined && raw.expiresAt !== '') {
    if (typeof raw.expiresAt === 'number') {
      parsedExpires = raw.expiresAt;
    } else if (typeof raw.expiresAt === 'string') {
      const asNum = Number(raw.expiresAt);
      parsedExpires = Number.isFinite(asNum) && asNum > 0 ? asNum : Date.parse(raw.expiresAt);
    }
  }
  const expiresAt =
    parsedExpires !== null && Number.isFinite(parsedExpires) && parsedExpires > 0
      ? Math.floor(parsedExpires)
      : null;
  return {
    tier,
    maxPairedLimit,
    maxPairedNumbers: maxPairedLimit,
    expiresAt,
  };
}

export function extractTenantPlan(whatsappConfigJson?: string | null): TenantPlanConfig {
  const parsed = parseWhatsappConfigJson(whatsappConfigJson);
  return sanitizeTenantPlan(parsed.plan);
}

export interface TenantThemePreset {
  id: string;
  name: string;
  tagline: string;
  theme_mode: 'dark' | 'light';
  primary_color: string;
  secondary_color: string;
  accent_color: string;
  background_style: TenantPageCustomization['background_style'];
  font_family: TenantPageCustomization['font_family'];
  button_style: TenantPageCustomization['button_style'];
}

export const TENANT_THEME_PRESETS: TenantThemePreset[] = [
  {
    id: 'obsidian-emerald',
    name: 'Obsidian Cyber Emerald',
    tagline: 'Signature dark carbon with glowing emerald & cyan aurora orbs',
    theme_mode: 'dark',
    primary_color: '#10b981',
    secondary_color: '#06b6d4',
    accent_color: '#34d399',
    background_style: 'obsidian',
    font_family: 'Plus Jakarta Sans',
    button_style: 'rounded-gradient',
  },
  {
    id: 'cyber-cyan',
    name: 'Cyber Matrix HUD',
    tagline: 'High-frequency terminal cyan with animated laser matrix grid',
    theme_mode: 'dark',
    primary_color: '#06b6d4',
    secondary_color: '#3b82f6',
    accent_color: '#22d3ee',
    background_style: 'cyber-grid',
    font_family: 'JetBrains Mono',
    button_style: 'pill-glow',
  },
  {
    id: 'royal-gold',
    name: 'Royal Gold VIP',
    tagline: 'Luxury onyx black with 24K liquid gold shimmer & VIP frame',
    theme_mode: 'dark',
    primary_color: '#f59e0b',
    secondary_color: '#eab308',
    accent_color: '#fbbf24',
    background_style: 'royal-vault',
    font_family: 'Outfit',
    button_style: 'rounded-gradient',
  },
  {
    id: 'linear-indigo',
    name: 'Cosmic Aurora Glass',
    tagline: 'Deep space indigo & violet nebula with frosted crystal cards',
    theme_mode: 'dark',
    primary_color: '#6366f1',
    secondary_color: '#8b5cf6',
    accent_color: '#818cf8',
    background_style: 'nebula-stars',
    font_family: 'Plus Jakarta Sans',
    button_style: 'rounded-gradient',
  },
  {
    id: 'whatsapp-native',
    name: 'WhatsApp Emerald Pro',
    tagline: 'Authentic WhatsApp dark forest with vibrant #25D366 neon accents',
    theme_mode: 'dark',
    primary_color: '#25d366',
    secondary_color: '#128c7e',
    accent_color: '#4ade80',
    background_style: 'whatsapp-matrix',
    font_family: 'Plus Jakarta Sans',
    button_style: 'pill-glow',
  },
  {
    id: 'crimson-forge',
    name: 'Crimson Esports Pro',
    tagline: 'Tactical esports shell with blazing ruby & fiery orange aura',
    theme_mode: 'dark',
    primary_color: '#f43f5e',
    secondary_color: '#f97316',
    accent_color: '#fb7185',
    background_style: 'mesh-dark',
    font_family: 'Outfit',
    button_style: 'rounded-gradient',
  },
  {
    id: 'sunset-glass',
    name: 'Sunset Neon Rose',
    tagline: 'Vibrant magenta, rose & warm coral gradient mesh with luminous glass',
    theme_mode: 'dark',
    primary_color: '#ec4899',
    secondary_color: '#f43f5e',
    accent_color: '#f472b6',
    background_style: 'sunset-aura',
    font_family: 'Space Grotesk',
    button_style: 'pill-glow',
  },
  {
    id: 'vercel-monochrome',
    name: 'Titanium Monochrome',
    tagline: 'High-contrast pure carbon black & crisp silver architectural grid',
    theme_mode: 'dark',
    primary_color: '#f8fafc',
    secondary_color: '#94a3b8',
    accent_color: '#38bdf8',
    background_style: 'grid-carbon',
    font_family: 'Space Grotesk',
    button_style: 'sharp-minimal',
  },
  {
    id: 'arctic-frost',
    name: 'Arctic Frost Crystal',
    tagline: 'Crisp daylight frosted glass with sapphire & ice-blue highlights',
    theme_mode: 'light',
    primary_color: '#2563eb',
    secondary_color: '#0891b2',
    accent_color: '#0284c7',
    background_style: 'arctic-crystal',
    font_family: 'Plus Jakarta Sans',
    button_style: 'rounded-gradient',
  },
  {
    id: 'daylight-clean',
    name: 'Emerald Studio Light',
    tagline: 'Crisp alabaster light theme with emerald enterprise clarity',
    theme_mode: 'light',
    primary_color: '#059669',
    secondary_color: '#0284c7',
    accent_color: '#10b981',
    background_style: 'clean-light',
    font_family: 'Plus Jakarta Sans',
    button_style: 'rounded-gradient',
  },
];

const RESERVED_SLUGS = new Set([
  'admin',
  'admindemohx',
  'api',
  'bot',
  'create',
  'dashboard',
  'studio',
  'login',
  'signup',
  'register',
  'pair',
  'health',
  'status',
  'uploads',
  'assets',
  'settings',
  'root',
  'system',
  'support',
  'help',
  'null',
  'undefined',
]);

// ==========================================
// 1. PURE SECURITY & VALIDATION HELPERS
// ==========================================

export function hashTenantPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(String(password || ''), salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

export function hashTenantPasswordAsync(password: string): Promise<string> {
  const salt = crypto.randomBytes(16).toString('hex');
  return new Promise((resolve, reject) => {
    crypto.scrypt(String(password || ''), salt, 64, (err, derivedKey) => {
      if (err) reject(err);
      else resolve(`scrypt$${salt}$${derivedKey.toString('hex')}`);
    });
  });
}

export function verifyTenantPassword(password: string, storedHash: string): boolean {
  if (!password || !storedHash || typeof storedHash !== 'string') return false;
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, hexHash] = parts;
  if (!salt || !hexHash) return false;
  try {
    const derived = crypto.scryptSync(String(password), salt, 64);
    const expected = Buffer.from(hexHash, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

export async function verifyTenantPasswordAsync(password: string, storedHash: string): Promise<boolean> {
  if (!password || !storedHash || typeof storedHash !== 'string') return false;
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, hexHash] = parts;
  if (!salt || !hexHash) return false;
  try {
    const derived = await new Promise<Buffer>((resolve, reject) => {
      crypto.scrypt(String(password), salt, 64, (err, key) => {
        if (err) reject(err);
        else resolve(key);
      });
    });
    const expected = Buffer.from(hexHash, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

export function validateTenantUsername(raw: string): {
  valid: boolean;
  normalized: string;
  error?: string;
} {
  const cleaned = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/^@+/, '');
  if (!cleaned) {
    return { valid: false, normalized: '', error: 'Username is required.' };
  }
  if (cleaned.length < 3 || cleaned.length > 30) {
    return {
      valid: false,
      normalized: cleaned,
      error: 'Username must be between 3 and 30 characters.',
    };
  }
  if (!/^[a-z0-9][a-z0-9_-]{1,28}[a-z0-9]$/.test(cleaned)) {
    return {
      valid: false,
      normalized: cleaned,
      error: 'Username may only contain lowercase letters, numbers, hyphens, and underscores.',
    };
  }
  if (RESERVED_SLUGS.has(cleaned)) {
    return {
      valid: false,
      normalized: cleaned,
      error: `Username "${cleaned}" is reserved. Please choose another username.`,
    };
  }
  return { valid: true, normalized: cleaned };
}

export function validateTenantSlug(raw: string): {
  valid: boolean;
  normalized: string;
  error?: string;
} {
  const cleaned = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/^[@/]+/, '')
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  if (!cleaned || cleaned.length < 3 || cleaned.length > 32) {
    return {
      valid: false,
      normalized: cleaned,
      error: 'Custom slug must be 3 to 32 characters (letters, numbers, hyphens, underscores).',
    };
  }
  if (!/^[a-z0-9][a-z0-9_-]{1,30}[a-z0-9]$/.test(cleaned)) {
    return {
      valid: false,
      normalized: cleaned,
      error: 'Custom slug must start and end with a letter or number.',
    };
  }
  if (RESERVED_SLUGS.has(cleaned)) {
    return {
      valid: false,
      normalized: cleaned,
      error: `The URL slug "${cleaned}" is reserved. Please pick a unique slug.`,
    };
  }
  return { valid: true, normalized: cleaned };
}

export function validateTenantEmail(raw: string): {
  valid: boolean;
  normalized: string;
  error?: string;
} {
  const cleaned = String(raw || '').trim().toLowerCase();
  if (!cleaned) {
    return { valid: false, normalized: '', error: 'Email address is required.' };
  }
  if (cleaned.length > 160 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleaned)) {
    return { valid: false, normalized: cleaned, error: 'Please enter a valid email address.' };
  }
  return { valid: true, normalized: cleaned };
}

export function validateWhatsAppChannelUrl(raw: string): {
  valid: boolean;
  normalizedUrl: string;
  inviteCode: string;
  error?: string;
} {
  const trimmed = String(raw || '').trim();
  if (!trimmed) {
    return { valid: true, normalizedUrl: '', inviteCode: '' };
  }
  const match = trimmed.match(
    /^(?:https?:\/\/)?(?:www\.)?(?:whatsapp\.com|wa\.me)\/channel\/([a-zA-Z0-9_-]{8,64})(?:\/\d+)?\/?(?:\?.*)?$/i
  );
  if (!match) {
    return {
      valid: false,
      normalizedUrl: '',
      inviteCode: '',
      error:
        'Please enter a valid WhatsApp Channel URL (e.g. https://whatsapp.com/channel/0029Vb78kB48kyyJDcRGII1m).',
    };
  }
  const inviteCode = match[1];
  return {
    valid: true,
    normalizedUrl: `https://whatsapp.com/channel/${inviteCode}`,
    inviteCode,
  };
}

export function validateHexColor(raw: string | undefined | null, fallback: string): string {
  const cleaned = String(raw || '').trim();
  if (/^#[0-9a-fA-F]{6}$/.test(cleaned)) {
    return cleaned.toLowerCase();
  }
  return fallback;
}

export function validateAndDecodeLogoUpload(dataUrlInput: string): {
  valid: boolean;
  mimeType?: 'image/png' | 'image/jpeg' | 'image/webp';
  extension?: 'png' | 'jpg' | 'webp';
  buffer?: Buffer;
  dataUrl?: string;
  error?: string;
} {
  const raw = String(dataUrlInput || '').trim();
  if (!raw) {
    return { valid: false, error: 'No image data provided.' };
  }
  const match = raw.match(/^data:(image\/(?:png|jpeg|jpg|webp));base64,([A-Za-z0-9+/=\r\n]+)$/i);
  if (!match) {
    return {
      valid: false,
      error: 'Unsupported image format. Only PNG, JPG, JPEG, and WEBP images are allowed.',
    };
  }
  const declaredMime = match[1].toLowerCase();
  const b64 = match[2].replace(/[\r\n]/g, '');
  const buf = Buffer.from(b64, 'base64');

  if (buf.length < 32) {
    return { valid: false, error: 'Uploaded image file is empty or corrupted.' };
  }
  if (buf.length > 5 * 1024 * 1024) {
    return { valid: false, error: 'Logo image exceeds the 5 MB maximum file size.' };
  }

  // Verify magic bytes so non-image payloads can never be disguised as images
  const isPng =
    buf.length >= 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47;
  const isJpeg = buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  const isWebp =
    buf.length >= 12 &&
    buf.toString('ascii', 0, 4) === 'RIFF' &&
    buf.toString('ascii', 8, 12) === 'WEBP';

  if (!isPng && !isJpeg && !isWebp) {
    return {
      valid: false,
      error: 'File signature check failed. Please upload a valid PNG, JPG, JPEG, or WEBP image.',
    };
  }

  const mimeType: 'image/png' | 'image/jpeg' | 'image/webp' = isPng
    ? 'image/png'
    : isWebp
    ? 'image/webp'
    : 'image/jpeg';
  const extension: 'png' | 'jpg' | 'webp' = isPng ? 'png' : isWebp ? 'webp' : 'jpg';
  const normalizedDataUrl = `data:${ declaredMime === 'image/jpg' ? 'image/jpeg' : mimeType };base64,${b64}`;

  return {
    valid: true,
    mimeType,
    extension,
    buffer: buf,
    dataUrl: normalizedDataUrl,
  };
}

export function sanitizePageCustomization(
  input: Partial<TenantPageCustomization>,
  userId: string,
  fallbackBotName = 'Custom WhatsApp Bot'
): TenantPageCustomization {
  const normalizedPresetKey =
    input.preset_name === 'vercel-mono' ? 'vercel-monochrome' : input.preset_name;
  const preset = TENANT_THEME_PRESETS.find((p) => p.id === normalizedPresetKey);
  const validBgStyles = new Set([
    'obsidian',
    'midnight-grid',
    'carbon-mesh',
    'aurora-glass',
    'alabaster-clean',
    'mesh-dark',
    'radial-glow',
    'cyber-grid',
    'grid-carbon',
    'clean-light',
    'royal-vault',
    'nebula-stars',
    'whatsapp-matrix',
    'sunset-aura',
    'arctic-crystal',
  ]);
  const validFonts = new Set([
    'Plus Jakarta Sans',
    'Outfit',
    'Inter',
    'Space Grotesk',
    'JetBrains Mono',
  ]);
  const validButtonStyles = new Set([
    'rounded',
    'sharp',
    'cyber',
    'outline-glow',
    'rounded-gradient',
    'pill-glow',
    'sharp-minimal',
    'outline-glass',
  ]);

  const themeMode: 'dark' | 'light' =
    input.theme_mode === 'light' || input.theme_mode === 'dark'
      ? input.theme_mode
      : preset?.theme_mode || 'dark';

  const bgStyle = validBgStyles.has(String(input.background_style || ''))
    ? (input.background_style as TenantPageCustomization['background_style'])
    : preset?.background_style || 'obsidian';

  const fontFamily = validFonts.has(String(input.font_family || ''))
    ? (input.font_family as TenantPageCustomization['font_family'])
    : preset?.font_family || 'Plus Jakarta Sans';

  const buttonStyle = validButtonStyles.has(String(input.button_style || ''))
    ? (input.button_style as TenantPageCustomization['button_style'])
    : preset?.button_style || 'rounded';

  return {
    user_id: userId,
    theme_mode: themeMode,
    preset_name: preset?.id || String(input.preset_name || 'obsidian-emerald').slice(0, 40),
    primary_color: validateHexColor(input.primary_color, preset?.primary_color || '#10b981'),
    secondary_color: validateHexColor(input.secondary_color, preset?.secondary_color || '#06b6d4'),
    accent_color: validateHexColor(input.accent_color, preset?.accent_color || '#34d399'),
    background_style: bgStyle,
    font_family: fontFamily,
    button_style: buttonStyle,
    button_label:
      String(input.button_label || 'Generate 8-Digit Pairing Code')
        .trim()
        .slice(0, 60) || 'Generate 8-Digit Pairing Code',
    page_title:
      String(input.page_title || `${fallbackBotName} — Official Pairing Portal`)
        .trim()
        .slice(0, 90) || `${fallbackBotName} — Official Pairing Portal`,
    page_heading:
      String(input.page_heading || `Connect to ${fallbackBotName}`)
        .trim()
        .slice(0, 90) || `Connect to ${fallbackBotName}`,
    page_description:
      String(
        input.page_description ||
          'Link your WhatsApp account in seconds using an official 8-digit companion pairing code.'
      )
        .trim()
        .slice(0, 280) ||
      'Link your WhatsApp account in seconds using an official 8-digit companion pairing code.',
    logo_url: String(input.logo_url || '').trim(),
    wallpaper_url: String(input.wallpaper_url || '').trim(),
    show_channel_banner:
      input.show_channel_banner === 0 || (input.show_channel_banner as any) === false ? 0 : 1,
    updated_at: Date.now(),
  };
}

// ==========================================
// 2. MULTI-TENANT PLATFORM DATABASE SERVICE
// ==========================================

export class TenantPlatformService {
  private db: DatabaseSync;
  private phoneToTenantCache = new Map<string, TenantRuntimeBrand>();
  private externalPhoneBrands = new Map<string, TenantRuntimeBrand>();
  private externalPhoneBrandTimestamps = new Map<string, number>();
  private unboundPhoneMap = new Map<string, number>();
  private recentQrPairEvents = new Map<string, { phone: string; serverName: string; pairedAt: number }>();
  private cacheBuilt = false;
  private onMutateCallback: (() => void) | null = null;
  private explicitlyClearedAllTenants = false;
  private deletedUserTombstones: Array<{ id: string; deletedAt: number }> = [];

  constructor(customDb?: DatabaseSync) {
    this.db = customDb || botDb.getRawDatabase();
    this.ensureTablesExist();
  }

  public didExplicitlyClearAllTenants(): boolean {
    return this.explicitlyClearedAllTenants;
  }

  public setOnMutate(cb: () => void): void {
    this.onMutateCallback = cb;
  }

  private ensureTablesExist(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS tenant_users (
        id TEXT PRIMARY KEY,
        username TEXT NOT NULL UNIQUE,
        email TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        reset_code_hash TEXT,
        reset_expires_at INTEGER,
        pending_email TEXT,
        email_verify_code TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS tenant_sessions (
        token TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        expires_at INTEGER NOT NULL,
        ip_address TEXT,
        created_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_tenant_users_lower_username ON tenant_users (LOWER(username));
      CREATE INDEX IF NOT EXISTS idx_tenant_users_lower_email ON tenant_users (LOWER(email));
      CREATE INDEX IF NOT EXISTS idx_tenant_sessions_user_id ON tenant_sessions (user_id);

      CREATE TABLE IF NOT EXISTS bot_configurations (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL UNIQUE,
        bot_name TEXT NOT NULL,
        owner_name TEXT NOT NULL,
        description TEXT DEFAULT '',
        logo_url TEXT DEFAULT '',
        whatsapp_number TEXT DEFAULT '',
        connection_method TEXT DEFAULT 'cloud_companion',
        whatsapp_config_json TEXT DEFAULT '{}',
        channel_url TEXT DEFAULT '',
        channel_jid TEXT DEFAULT '',
        channel_name TEXT DEFAULT '',
        channel_forwarding_enabled INTEGER DEFAULT 1,
        custom_slug TEXT NOT NULL UNIQUE,
        wizard_completed INTEGER DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS page_customizations (
        user_id TEXT PRIMARY KEY,
        theme_mode TEXT DEFAULT 'dark',
        preset_name TEXT DEFAULT 'obsidian-emerald',
        primary_color TEXT DEFAULT '#10b981',
        secondary_color TEXT DEFAULT '#06b6d4',
        accent_color TEXT DEFAULT '#34d399',
        background_style TEXT DEFAULT 'obsidian',
        font_family TEXT DEFAULT 'Plus Jakarta Sans',
        button_style TEXT DEFAULT 'rounded',
        button_label TEXT DEFAULT 'Generate 8-Digit Pairing Code',
        page_title TEXT DEFAULT '',
        page_heading TEXT DEFAULT '',
        page_description TEXT DEFAULT '',
        logo_url TEXT DEFAULT '',
        wallpaper_url TEXT DEFAULT '',
        show_channel_banner INTEGER DEFAULT 1,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS connection_records (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL UNIQUE,
        connection_status TEXT DEFAULT 'disconnected',
        provider_account_id TEXT DEFAULT '',
        connected_phone TEXT DEFAULT '',
        routed_node TEXT DEFAULT '',
        last_error TEXT DEFAULT '',
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS tenant_phone_unbinds (
        phone TEXT PRIMARY KEY,
        unbound_at INTEGER NOT NULL
      );
    `);
    try {
      this.db.exec(`ALTER TABLE page_customizations ADD COLUMN wallpaper_url TEXT DEFAULT ''`);
    } catch {
      // column already exists
    }
    this.reloadUnboundPhoneMap();
  }

  private reloadUnboundPhoneMap(): void {
    this.unboundPhoneMap.clear();
    try {
      const rows = this.db
        .prepare('SELECT phone, unbound_at FROM tenant_phone_unbinds')
        .all() as unknown as Array<{ phone?: string; unbound_at?: number }>;
      for (const row of rows) {
        const clean = String(row.phone || '').replace(/\D/g, '');
        const ts = Number(row.unbound_at || 0);
        if (clean && Number.isFinite(ts) && ts > 0) {
          this.unboundPhoneMap.set(clean, ts);
        }
      }
    } catch {}
  }

  public getPhoneUnboundAt(phone?: string | null): number {
    const clean = String(phone || '')
      .split('@')[0]
      .split(':')[0]
      .replace(/\D/g, '');
    if (!clean) return 0;
    return this.unboundPhoneMap.get(clean) || 0;
  }

  public isPhoneUnboundSince(phone?: string | null, referenceTs = 0): boolean {
    const unboundAt = this.getPhoneUnboundAt(phone);
    return unboundAt > 0 && unboundAt >= referenceTs;
  }

  public clearRuntimeCaches(): void {
    this.cacheBuilt = false;
    this.phoneToTenantCache.clear();
  }

  public getTenantUserCount(): number {
    try {
      const row = this.db.prepare('SELECT COUNT(*) AS cnt FROM tenant_users').get() as { cnt?: number } | undefined;
      return Number(row?.cnt || 0);
    } catch {
      return 0;
    }
  }

  public resolveTenantLogoDataUrl(logoRef: string): string {
    const clean = String(logoRef || '').trim();
    if (!clean.startsWith('tenant-logo://')) return clean;
    const userId = clean.slice('tenant-logo://'.length).trim();
    if (!userId) return '';
    try {
      const row = this.db
        .prepare(
          `SELECT p.logo_url AS page_logo_url, b.logo_url AS bot_logo_url
           FROM bot_configurations b
           LEFT JOIN page_customizations p ON p.user_id = b.user_id
           WHERE b.user_id = ?
           LIMIT 1`
        )
        .get(userId) as { page_logo_url?: string; bot_logo_url?: string } | undefined;
      const pageLogo = String(row?.page_logo_url || '').trim();
      if (pageLogo && !isCompactedTenantLogoRef(pageLogo)) return pageLogo;
      const botLogo = String(row?.bot_logo_url || '').trim();
      if (botLogo && !isCompactedTenantLogoRef(botLogo)) return botLogo;
      return '';
    } catch {
      return '';
    }
  }

  private invalidateCacheAndNotify(): void {
    this.cacheBuilt = false;
    this.phoneToTenantCache.clear();
    if (this.onMutateCallback) {
      try {
        this.onMutateCallback();
      } catch {}
    }
  }

  private rebuildPhoneToTenantCache(): void {
    this.phoneToTenantCache.clear();
    try {
      const rows = this.db
        .prepare(
          `SELECT
             b.id, b.user_id, b.bot_name, b.owner_name, b.description,
             CASE WHEN b.logo_url LIKE 'data:%' AND LENGTH(b.logo_url) > 32768 THEN 'tenant-logo://' || b.user_id ELSE b.logo_url END AS logo_url,
             b.whatsapp_number, b.connection_method, b.whatsapp_config_json,
             b.channel_url, b.channel_jid, b.channel_name, b.channel_forwarding_enabled,
             b.custom_slug, b.wizard_completed, b.created_at, b.updated_at,
             c.connected_phone, c.provider_account_id, c.updated_at AS conn_updated_at,
             CASE WHEN p.logo_url LIKE 'data:%' AND LENGTH(p.logo_url) > 32768 THEN 'tenant-logo://' || b.user_id ELSE p.logo_url END AS page_logo_url
           FROM bot_configurations b
           LEFT JOIN connection_records c ON c.user_id = b.user_id
           LEFT JOIN page_customizations p ON p.user_id = b.user_id
           ORDER BY b.updated_at ASC, b.created_at ASC`
        )
        .all() as unknown as Array<
          TenantBotConfigRecord & {
            connected_phone?: string;
            provider_account_id?: string;
            conn_updated_at?: number;
            page_logo_url?: string;
          }
        >;

      const verifiedBindings: Array<{ phone: string; brand: TenantRuntimeBrand; pairedAt: number }> = [];

      // Pass 1 (LOW priority): unverified `whatsapp_number` wizard input.
      // Never overrides an explicitly unbound phone, and ALWAYS loses to Pass 2 verified pairings.
      for (const row of rows) {
        const rawLogoUrl = String(row.page_logo_url || row.logo_url || '').trim();
        // Never pin multi-MB base64 data URIs in phoneToTenantCache on 512MB dynos; resolve lazily on demand
        const effectiveLogoUrl =
          rawLogoUrl.startsWith('data:') && rawLogoUrl.length > 32 * 1024
            ? `tenant-logo://${row.user_id}`
            : rawLogoUrl;
        const customPairingCode = extractTenantCustomPairingCode(row.whatsapp_config_json);
        const behavior = extractTenantBehavior(row.whatsapp_config_json);
        const templates = extractTenantTemplates(row.whatsapp_config_json);
        const autoReplyRules = extractTenantAutoReplyRules(row.whatsapp_config_json);
        const plan = extractTenantPlan(row.whatsapp_config_json);
        const cleanConfigWhatsapp = String(row.whatsapp_number || '').replace(/\D/g, '');
        const cleanConnectedPhone = String(row.connected_phone || '').replace(/\D/g, '');
        const effectiveWhatsappNumber = cleanConfigWhatsapp || cleanConnectedPhone;
        const brand: TenantRuntimeBrand = {
          userId: row.user_id,
          slug: row.custom_slug,
          botName: row.bot_name || 'Custom MD Bot',
          ownerName: row.owner_name || 'Bot Owner',
          description: row.description || '',
          logoUrl: effectiveLogoUrl,
          whatsappNumber: effectiveWhatsappNumber,
          channelUrl: row.channel_url || '',
          channelJid: row.channel_jid || '',
          channelName: row.channel_name || row.bot_name || 'Official Channel',
          channelForwardingEnabled: row.channel_forwarding_enabled !== 0,
          ...(customPairingCode ? { customPairingCode } : {}),
          behavior,
          templates,
          autoReplyRules,
          plan,
        };

        const rowTs = Number(row.updated_at || row.created_at || 0);
        const connTs = Number(row.conn_updated_at || rowTs);

        if (cleanConfigWhatsapp && !this.isPhoneUnboundSince(cleanConfigWhatsapp, rowTs)) {
          this.phoneToTenantCache.set(cleanConfigWhatsapp, brand);
        }

        if (cleanConnectedPhone && !this.isPhoneUnboundSince(cleanConnectedPhone, connTs)) {
          verifiedBindings.push({ phone: cleanConnectedPhone, brand, pairedAt: connTs });
        }

        // Verified phones paired through this tenant's /pair/:slug portal or Creator Dashboard
        try {
          const cfgJson = JSON.parse(row.whatsapp_config_json || '{}');
          const tsMap: Record<string, number> =
            cfgJson?.pairedPhoneTimestamps && typeof cfgJson.pairedPhoneTimestamps === 'object'
              ? cfgJson.pairedPhoneTimestamps
              : {};
          if (Array.isArray(cfgJson?.pairedPhones)) {
            for (const p of cfgJson.pairedPhones) {
              const cleanP = String(p || '').replace(/\D/g, '');
              if (!cleanP) continue;
              const explicitTs = Number(tsMap[cleanP] || 0);
              const pairedAt = Number.isFinite(explicitTs) && explicitTs > 0 ? explicitTs : rowTs;
              if (!this.isPhoneUnboundSince(cleanP, pairedAt)) {
                verifiedBindings.push({ phone: cleanP, brand, pairedAt });
              }
            }
          }
        } catch {}
      }

      // Pass 2 (HIGH priority): verified pairings sorted chronologically ASC so the most recent
      // genuine pairing ALWAYS wins over unverified `whatsapp_number` claims or stale tenants!
      verifiedBindings.sort((a, b) => a.pairedAt - b.pairedAt);
      for (const entry of verifiedBindings) {
        this.phoneToTenantCache.set(entry.phone, entry.brand);
      }

      // Pass 3: Worker-side external phone brands (e.g. forwarded pairings or tenant_binding.json before sync)
      for (const [extPhone, extBrand] of this.externalPhoneBrands.entries()) {
        const extTs = this.externalPhoneBrandTimestamps.get(extPhone) || 0;
        if (this.isPhoneUnboundSince(extPhone, extTs)) {
          continue;
        }
        if (!this.phoneToTenantCache.has(extPhone)) {
          this.phoneToTenantCache.set(extPhone, extBrand);
        }
      }
      this.cacheBuilt = true;
    } catch {
      this.cacheBuilt = true;
    }
  }

  /**
   * Returns the complete runtime brand payload for a specific creator userId (prioritizing uploaded Studio logo).
   */
  public getRuntimeBrandByUserId(userId: string): TenantRuntimeBrand | null {
    const row = this.getBotConfigByUserId(userId);
    if (!row) return null;
    const page = this.getPageCustomization(userId);
    const conn = this.getConnectionRecord(userId);
    const cleanConfigWhatsapp = String(row.whatsapp_number || '').replace(/\D/g, '');
    const cleanConnectedPhone = String(conn?.connected_phone || '').replace(/\D/g, '');
    const effectiveWhatsappNumber = cleanConfigWhatsapp || cleanConnectedPhone;
    const customPairingCode = extractTenantCustomPairingCode(row.whatsapp_config_json);
    const behavior = extractTenantBehavior(row.whatsapp_config_json);
    const templates = extractTenantTemplates(row.whatsapp_config_json);
    const autoReplyRules = extractTenantAutoReplyRules(row.whatsapp_config_json);
    const plan = extractTenantPlan(row.whatsapp_config_json);
    return {
      userId: row.user_id,
      slug: row.custom_slug,
      botName: row.bot_name || 'Custom MD Bot',
      ownerName: row.owner_name || 'Bot Owner',
      description: row.description || '',
      logoUrl: String(page?.logo_url || row.logo_url || '').trim(),
      whatsappNumber: effectiveWhatsappNumber,
      channelUrl: row.channel_url || '',
      channelJid: row.channel_jid || '',
      channelName: row.channel_name || row.bot_name || 'Official Channel',
      channelForwardingEnabled: row.channel_forwarding_enabled !== 0,
      ...(customPairingCode ? { customPairingCode } : {}),
      behavior,
      templates,
      autoReplyRules,
      plan,
    };
  }

  public getTenantCustomPairingCode(userId: string): string {
    const row = this.getBotConfigByUserId(userId);
    if (!row) return '';
    return extractTenantCustomPairingCode(row.whatsapp_config_json);
  }

  /**
   * Registers a phone->tenant brand override received from a cluster pairing forward before snapshot sync completes.
   * Respects newer Main-Site unbind tombstones so stale disk bindings can never override an explicit unbind.
   */
  public registerExternalPhoneBrand(
    phoneNumber: string,
    brand: TenantRuntimeBrand,
    updatedAt = Date.now()
  ): void {
    const cleanPhone = String(phoneNumber || '')
      .split('@')[0]
      .split(':')[0]
      .replace(/\D/g, '');
    if (!cleanPhone || !brand || !brand.botName) return;
    const effectiveTs = Number.isFinite(updatedAt) && updatedAt > 0 ? updatedAt : Date.now();
    if (this.isPhoneUnboundSince(cleanPhone, effectiveTs)) {
      return;
    }
    // A genuinely newer creator pairing supersedes any older Main-Site unbind tombstone
    const existingUnbind = this.unboundPhoneMap.get(cleanPhone) || 0;
    if (existingUnbind > 0 && effectiveTs > existingUnbind) {
      this.unboundPhoneMap.delete(cleanPhone);
      try {
        this.db.prepare('DELETE FROM tenant_phone_unbinds WHERE phone = ?').run(cleanPhone);
      } catch {}
    }
    const cleanCustomCode = brand.customPairingCode ? sanitizePairingCode(brand.customPairingCode) : '';
    const normalized: TenantRuntimeBrand = {
      userId: String(brand.userId || ''),
      slug: String(brand.slug || ''),
      botName: String(brand.botName || 'Custom MD Bot').trim(),
      ownerName: String(brand.ownerName || brand.botName || 'Bot Owner').trim(),
      description: String(brand.description || ''),
      logoUrl: String(brand.logoUrl || '').trim(),
      whatsappNumber: String(brand.whatsappNumber || ''),
      channelUrl: String(brand.channelUrl || '').trim(),
      channelJid: String(brand.channelJid || '').trim(),
      channelName: String(brand.channelName || brand.botName || 'Official Channel').trim(),
      channelForwardingEnabled: brand.channelForwardingEnabled !== false,
      ...(cleanCustomCode && /^[1-9A-HJ-NP-TV-Z]{8}$/.test(cleanCustomCode)
        ? { customPairingCode: cleanCustomCode }
        : {}),
      behavior: sanitizeTenantBehavior(brand.behavior),
      templates: sanitizeTenantTemplates(brand.templates),
      autoReplyRules: sanitizeTenantAutoReplyRules(brand.autoReplyRules),
      plan: sanitizeTenantPlan(brand.plan),
    };
    this.externalPhoneBrands.set(cleanPhone, normalized);
    this.externalPhoneBrandTimestamps.set(cleanPhone, effectiveTs);
    if (this.cacheBuilt) {
      this.phoneToTenantCache.set(cleanPhone, normalized);
    }
  }

  /**
   * Updates resolved @newsletter JID and channel name on a tenant config once live socket discovery resolves it.
   */
  public updateResolvedChannelMeta(
    userId: string,
    meta: { channelJid?: string; channelName?: string }
  ): void {
    if (!userId) return;
    const current = this.getBotConfigByUserId(userId);
    if (!current) return;
    const nextJid =
      meta.channelJid && meta.channelJid.endsWith('@newsletter')
        ? meta.channelJid.trim()
        : current.channel_jid;
    const nextName =
      meta.channelName && meta.channelName.trim()
        ? meta.channelName.trim().slice(0, 90)
        : current.channel_name;
    if (nextJid === current.channel_jid && nextName === current.channel_name) {
      return;
    }
    this.db
      .prepare(
        'UPDATE bot_configurations SET channel_jid = ?, channel_name = ?, updated_at = ? WHERE user_id = ?'
      )
      .run(nextJid, nextName, Date.now(), userId);
    this.invalidateCacheAndNotify();
  }

  /**
   * Fast O(1) lookup used by the WhatsApp command handler & message formatter so each
   * tenant's WhatsApp session uses strictly their own bot name, owner name, logo, and channel!
   */
  public resolveTenantBrandByPhone(phone?: string | null): TenantRuntimeBrand | null {
    const cleanPhone = String(phone || '')
      .split('@')[0]
      .split(':')[0]
      .replace(/\D/g, '');
    if (!cleanPhone) return null;
    if (!this.cacheBuilt) {
      this.rebuildPhoneToTenantCache();
    }
    return this.phoneToTenantCache.get(cleanPhone) || null;
  }

  /**
   * Detaches a phone number from any third-party creator tenant when the user explicitly
   * pairs on the main bot portal (alixbot.site / /api/pair/code without tenantBrand / Main QR / Main .pair),
   * and writes a durable `tenant_phone_unbinds` tombstone so Cloud Vault, Supabase, and Worker
   * snapshot merges can NEVER resurrect the old creator binding later.
   */
  public unbindPhoneFromTenants(phone?: string | null, unboundAt = Date.now()): boolean {
    const cleanPhone = String(phone || '')
      .split('@')[0]
      .split(':')[0]
      .replace(/\D/g, '');
    if (!cleanPhone) return false;

    const now = Number.isFinite(unboundAt) && unboundAt > 0 ? unboundAt : Date.now();
    const prevUnbind = this.unboundPhoneMap.get(cleanPhone) || 0;
    const effectiveUnbindAt = Math.max(now, prevUnbind);
    let changed = false;

    if (effectiveUnbindAt > prevUnbind) {
      this.unboundPhoneMap.set(cleanPhone, effectiveUnbindAt);
      try {
        this.db
          .prepare('INSERT OR REPLACE INTO tenant_phone_unbinds (phone, unbound_at) VALUES (?, ?)')
          .run(cleanPhone, effectiveUnbindAt);
      } catch {}
      changed = true;
    }

    if (this.externalPhoneBrands.delete(cleanPhone)) {
      changed = true;
    }
    this.externalPhoneBrandTimestamps.delete(cleanPhone);
    if (this.phoneToTenantCache.delete(cleanPhone)) {
      changed = true;
    }

    try {
      const rows = this.db
        .prepare(
          'SELECT user_id, whatsapp_number, whatsapp_config_json FROM bot_configurations'
        )
        .all() as unknown as Array<{
        user_id: string;
        whatsapp_number?: string;
        whatsapp_config_json?: string;
      }>;

      for (const row of rows) {
        let rowModified = false;
        let nextWhatsappNumber = row.whatsapp_number || '';
        const cleanRowNum = String(nextWhatsappNumber).replace(/\D/g, '');
        if (cleanRowNum === cleanPhone) {
          nextWhatsappNumber = '';
          rowModified = true;
        }

        let nextCfgJson = row.whatsapp_config_json || '{}';
        try {
          const parsed = JSON.parse(nextCfgJson);
          if (parsed && typeof parsed === 'object') {
            if (Array.isArray(parsed.pairedPhones)) {
              const filtered = parsed.pairedPhones.filter(
                (p: unknown) => String(p || '').replace(/\D/g, '') !== cleanPhone
              );
              if (filtered.length !== parsed.pairedPhones.length) {
                parsed.pairedPhones = filtered;
                rowModified = true;
              }
            }
            if (parsed.pairedPhoneTimestamps && typeof parsed.pairedPhoneTimestamps === 'object') {
              if (Object.prototype.hasOwnProperty.call(parsed.pairedPhoneTimestamps, cleanPhone)) {
                delete parsed.pairedPhoneTimestamps[cleanPhone];
                rowModified = true;
              }
            }
            if (parsed.pairedPhoneNodes && typeof parsed.pairedPhoneNodes === 'object') {
              if (Object.prototype.hasOwnProperty.call(parsed.pairedPhoneNodes, cleanPhone)) {
                delete parsed.pairedPhoneNodes[cleanPhone];
                rowModified = true;
              }
            }
            if (rowModified) {
              nextCfgJson = JSON.stringify(parsed);
            }
          }
        } catch {}

        if (rowModified) {
          this.db
            .prepare(
              'UPDATE bot_configurations SET whatsapp_number = ?, whatsapp_config_json = ?, updated_at = ? WHERE user_id = ?'
            )
            .run(nextWhatsappNumber, nextCfgJson, effectiveUnbindAt, row.user_id);
          changed = true;
        }
      }

      const connRows = this.db
        .prepare('SELECT user_id, connected_phone FROM connection_records')
        .all() as unknown as Array<{ user_id: string; connected_phone?: string }>;
      for (const conn of connRows) {
        if (String(conn.connected_phone || '').replace(/\D/g, '') === cleanPhone) {
          this.db
            .prepare(
              "UPDATE connection_records SET connected_phone = '', connection_status = 'disconnected', updated_at = ? WHERE user_id = ?"
            )
            .run(effectiveUnbindAt, conn.user_id);
          changed = true;
        }
      }

      if (changed) {
        this.invalidateCacheAndNotify();
      }
    } catch {}

    return changed;
  }

  // --- Authentication & Users ---

  public registerUser(params: {
    username: string;
    email: string;
    password: string;
  }): { user: Omit<TenantUserRecord, 'password_hash'>; token: string } {
    const uVal = validateTenantUsername(params.username);
    if (!uVal.valid) throw new Error(uVal.error);

    const eVal = validateTenantEmail(params.email);
    if (!eVal.valid) throw new Error(eVal.error);

    const rawPassword = String(params.password || '');
    if (rawPassword.length < 6) {
      throw new Error('Password must be at least 6 characters long.');
    }

    const existingUsername = this.db
      .prepare('SELECT id FROM tenant_users WHERE LOWER(username) = ?')
      .get(uVal.normalized) as { id: string } | undefined;
    if (existingUsername) {
      throw new Error(`Username "@${uVal.normalized}" is already taken.`);
    }

    const existingEmail = this.db
      .prepare('SELECT id FROM tenant_users WHERE LOWER(email) = ?')
      .get(eVal.normalized) as { id: string } | undefined;
    if (existingEmail) {
      throw new Error('An account with this email address already exists.');
    }

    const existingSlug = this.db
      .prepare('SELECT id FROM bot_configurations WHERE LOWER(custom_slug) = ?')
      .get(uVal.normalized) as { id: string } | undefined;
    const defaultSlug = existingSlug
      ? `${uVal.normalized}-${crypto.randomBytes(2).toString('hex')}`
      : uVal.normalized;

    const initialConfigJson = JSON.stringify({
      behavior: DEFAULT_TENANT_BEHAVIOR,
      templates: DEFAULT_TENANT_TEMPLATES,
      autoReplyRules: [],
      plan: DEFAULT_TENANT_PLAN,
    });

    const now = Date.now();
    const userId = `usr_${crypto.randomBytes(10).toString('hex')}`;
    const configId = `cfg_${crypto.randomBytes(10).toString('hex')}`;
    const connId = `con_${crypto.randomBytes(10).toString('hex')}`;
    const passwordHash = hashTenantPassword(rawPassword);
    const defaultBotName = `${uVal.normalized.toUpperCase()} MD`;
    const defaultOwnerName = uVal.normalized;

    const defaultPage = sanitizePageCustomization(
      { preset_name: 'obsidian-emerald' },
      userId,
      defaultBotName
    );

    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db
        .prepare(
          `INSERT INTO tenant_users (id, username, email, password_hash, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?)`
        )
        .run(userId, uVal.normalized, eVal.normalized, passwordHash, now, now);

      this.db
        .prepare(
          `INSERT INTO bot_configurations (
            id, user_id, bot_name, owner_name, description, logo_url,
            whatsapp_number, connection_method, whatsapp_config_json,
            channel_url, channel_jid, channel_name, channel_forwarding_enabled,
            custom_slug, wizard_completed, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, '', '', 'cloud_companion', ?, '', '', '', 1, ?, 0, ?, ?)`
        )
        .run(
          configId,
          userId,
          defaultBotName,
          defaultOwnerName,
          `Official multi-device WhatsApp automation bot powered by ${defaultBotName}.`,
          initialConfigJson,
          defaultSlug,
          now,
          now
        );

      this.db
        .prepare(
          `INSERT INTO page_customizations (
            user_id, theme_mode, preset_name, primary_color, secondary_color, accent_color,
            background_style, font_family, button_style, button_label,
            page_title, page_heading, page_description, logo_url, show_channel_banner, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          userId,
          defaultPage.theme_mode,
          defaultPage.preset_name,
          defaultPage.primary_color,
          defaultPage.secondary_color,
          defaultPage.accent_color,
          defaultPage.background_style,
          defaultPage.font_family,
          defaultPage.button_style,
          defaultPage.button_label,
          defaultPage.page_title,
          defaultPage.page_heading,
          defaultPage.page_description,
          defaultPage.logo_url,
          defaultPage.show_channel_banner,
          now
        );

      this.db
        .prepare(
          `INSERT INTO connection_records (
            id, user_id, connection_status, provider_account_id, connected_phone, routed_node, last_error, created_at, updated_at
          ) VALUES (?, ?, 'disconnected', '', '', '', '', ?, ?)`
        )
        .run(connId, userId, now, now);

      this.db.exec('COMMIT');
    } catch (err) {
      try {
        this.db.exec('ROLLBACK');
      } catch {}
      throw err;
    }

    this.explicitlyClearedAllTenants = false;
    const token = this.createSession(userId);
    this.invalidateCacheAndNotify();
    const user = this.getUserById(userId)!;
    return { user, token };
  }

  public async registerUserAsync(params: {
    username: string;
    email: string;
    password: string;
  }): Promise<{ user: Omit<TenantUserRecord, 'password_hash'>; token: string }> {
    const uVal = validateTenantUsername(params.username);
    if (!uVal.valid) throw new Error(uVal.error);

    const eVal = validateTenantEmail(params.email);
    if (!eVal.valid) throw new Error(eVal.error);

    const rawPassword = String(params.password || '');
    if (rawPassword.length < 6) {
      throw new Error('Password must be at least 6 characters long.');
    }

    const existingUsername = this.db
      .prepare('SELECT id FROM tenant_users WHERE LOWER(username) = ?')
      .get(uVal.normalized) as { id: string } | undefined;
    if (existingUsername) {
      throw new Error(`Username "@${uVal.normalized}" is already taken.`);
    }

    const existingEmail = this.db
      .prepare('SELECT id FROM tenant_users WHERE LOWER(email) = ?')
      .get(eVal.normalized) as { id: string } | undefined;
    if (existingEmail) {
      throw new Error('An account with this email address already exists.');
    }

    const passwordHash = await hashTenantPasswordAsync(rawPassword);

    // Re-check uniqueness after async hash to avoid race duplicates
    const existingUsernameAfter = this.db
      .prepare('SELECT id FROM tenant_users WHERE LOWER(username) = ?')
      .get(uVal.normalized) as { id: string } | undefined;
    if (existingUsernameAfter) {
      throw new Error(`Username "@${uVal.normalized}" is already taken.`);
    }
    const existingEmailAfter = this.db
      .prepare('SELECT id FROM tenant_users WHERE LOWER(email) = ?')
      .get(eVal.normalized) as { id: string } | undefined;
    if (existingEmailAfter) {
      throw new Error('An account with this email address already exists.');
    }

    const existingSlug = this.db
      .prepare('SELECT id FROM bot_configurations WHERE LOWER(custom_slug) = ?')
      .get(uVal.normalized) as { id: string } | undefined;
    const defaultSlug = existingSlug
      ? `${uVal.normalized}-${crypto.randomBytes(2).toString('hex')}`
      : uVal.normalized;

    const initialConfigJson = JSON.stringify({
      behavior: DEFAULT_TENANT_BEHAVIOR,
      templates: DEFAULT_TENANT_TEMPLATES,
      autoReplyRules: [],
      plan: DEFAULT_TENANT_PLAN,
    });

    const now = Date.now();
    const userId = `usr_${crypto.randomBytes(10).toString('hex')}`;
    const configId = `cfg_${crypto.randomBytes(10).toString('hex')}`;
    const connId = `con_${crypto.randomBytes(10).toString('hex')}`;
    const defaultBotName = `${uVal.normalized.toUpperCase()} MD`;
    const defaultOwnerName = uVal.normalized;

    const defaultPage = sanitizePageCustomization(
      { preset_name: 'obsidian-emerald' },
      userId,
      defaultBotName
    );

    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db
        .prepare(
          `INSERT INTO tenant_users (id, username, email, password_hash, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?)`
        )
        .run(userId, uVal.normalized, eVal.normalized, passwordHash, now, now);

      this.db
        .prepare(
          `INSERT INTO bot_configurations (
            id, user_id, bot_name, owner_name, description, logo_url,
            whatsapp_number, connection_method, whatsapp_config_json,
            channel_url, channel_jid, channel_name, channel_forwarding_enabled,
            custom_slug, wizard_completed, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, '', '', 'cloud_companion', ?, '', '', '', 1, ?, 0, ?, ?)`
        )
        .run(
          configId,
          userId,
          defaultBotName,
          defaultOwnerName,
          `Official multi-device WhatsApp automation bot powered by ${defaultBotName}.`,
          initialConfigJson,
          defaultSlug,
          now,
          now
        );

      this.db
        .prepare(
          `INSERT INTO page_customizations (
            user_id, theme_mode, preset_name, primary_color, secondary_color, accent_color,
            background_style, font_family, button_style, button_label,
            page_title, page_heading, page_description, logo_url, show_channel_banner, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          userId,
          defaultPage.theme_mode,
          defaultPage.preset_name,
          defaultPage.primary_color,
          defaultPage.secondary_color,
          defaultPage.accent_color,
          defaultPage.background_style,
          defaultPage.font_family,
          defaultPage.button_style,
          defaultPage.button_label,
          defaultPage.page_title,
          defaultPage.page_heading,
          defaultPage.page_description,
          defaultPage.logo_url,
          defaultPage.show_channel_banner,
          now
        );

      this.db
        .prepare(
          `INSERT INTO connection_records (
            id, user_id, connection_status, provider_account_id, connected_phone, routed_node, last_error, created_at, updated_at
          ) VALUES (?, ?, 'disconnected', '', '', '', '', ?, ?)`
        )
        .run(connId, userId, now, now);

      this.db.exec('COMMIT');
    } catch (err) {
      try {
        this.db.exec('ROLLBACK');
      } catch {}
      throw err;
    }

    this.explicitlyClearedAllTenants = false;
    const token = this.createSession(userId);
    this.invalidateCacheAndNotify();
    const user = this.getUserById(userId)!;
    return { user, token };
  }

  public loginUser(params: {
    identifier: string;
    password: string;
    ip?: string;
  }): { user: Omit<TenantUserRecord, 'password_hash'>; token: string } {
    const cleanId = String(params.identifier || '')
      .trim()
      .toLowerCase()
      .replace(/^@+/, '');
    if (!cleanId || !params.password) {
      throw new Error('Email/username and password are required.');
    }

    const row = this.db
      .prepare('SELECT * FROM tenant_users WHERE LOWER(email) = ? OR LOWER(username) = ? LIMIT 1')
      .get(cleanId, cleanId) as unknown as TenantUserRecord | undefined;

    if (!row || !verifyTenantPassword(params.password, row.password_hash)) {
      throw new Error('Invalid email/username or password.');
    }

    const token = this.createSession(row.id, params.ip);
    const { password_hash: _ph, ...safeUser } = row;
    return { user: safeUser, token };
  }

  public async loginUserAsync(params: {
    identifier: string;
    password: string;
    ip?: string;
  }): Promise<{ user: Omit<TenantUserRecord, 'password_hash'>; token: string }> {
    const cleanId = String(params.identifier || '')
      .trim()
      .toLowerCase()
      .replace(/^@+/, '');
    if (!cleanId || !params.password) {
      throw new Error('Email/username and password are required.');
    }

    const row = this.db
      .prepare('SELECT * FROM tenant_users WHERE LOWER(email) = ? OR LOWER(username) = ? LIMIT 1')
      .get(cleanId, cleanId) as unknown as TenantUserRecord | undefined;

    if (!row || !(await verifyTenantPasswordAsync(params.password, row.password_hash))) {
      throw new Error('Invalid email/username or password.');
    }

    const token = this.createSession(row.id, params.ip);
    const { password_hash: _ph, ...safeUser } = row;
    return { user: safeUser, token };
  }

  public createSession(userId: string, ip = '127.0.0.1'): string {
    const now = Date.now();
    const token = `tnt_${crypto.randomBytes(32).toString('hex')}`;
    const expiresAt = now + 30 * 24 * 60 * 60 * 1000; // 30 days
    this.db
      .prepare(
        `INSERT INTO tenant_sessions (token, user_id, expires_at, ip_address, created_at)
         VALUES (?, ?, ?, ?, ?)`
      )
      .run(token, userId, expiresAt, ip, now);
    return token;
  }

  public verifySessionToken(token?: string | null): Omit<TenantUserRecord, 'password_hash'> | null {
    const clean = String(token || '').trim();
    if (!clean) return null;
    const now = Date.now();
    const session = this.db
      .prepare('SELECT * FROM tenant_sessions WHERE token = ? LIMIT 1')
      .get(clean) as { token: string; user_id: string; expires_at: number } | undefined;
    if (!session) return null;
    if (session.expires_at <= now) {
      this.db.prepare('DELETE FROM tenant_sessions WHERE token = ?').run(clean);
      return null;
    }
    return this.getUserById(session.user_id);
  }

  public revokeSession(token?: string | null): void {
    const clean = String(token || '').trim();
    if (!clean) return;
    this.db.prepare('DELETE FROM tenant_sessions WHERE token = ?').run(clean);
  }

  public getUserById(userId: string): Omit<TenantUserRecord, 'password_hash'> | null {
    const row = this.db
      .prepare('SELECT * FROM tenant_users WHERE id = ? LIMIT 1')
      .get(userId) as unknown as TenantUserRecord | undefined;
    if (!row) return null;
    const { password_hash: _ph, ...safe } = row;
    return safe;
  }

  public getAdminTenantCountsSummary(): {
    totalCreatedBots: number;
    totalTenantPairedPhones: number;
  } {
    try {
      const rows = this.db
        .prepare(
          `SELECT
             b.whatsapp_number AS whatsapp_number,
             b.whatsapp_config_json AS whatsapp_config_json,
             c.connected_phone AS connected_phone
           FROM tenant_users u
           LEFT JOIN bot_configurations b ON b.user_id = u.id
           LEFT JOIN connection_records c ON c.user_id = u.id`
        )
        .all() as Array<Record<string, any>>;
      const pairedSet = new Set<string>();
      for (const row of rows) {
        const ownerNum = String(row.whatsapp_number || '').replace(/\D/g, '');
        const connNum = String(row.connected_phone || '').replace(/\D/g, '');
        if (ownerNum) pairedSet.add(ownerNum);
        if (connNum) pairedSet.add(connNum);
        const cfgJson = parseWhatsappConfigJson(row.whatsapp_config_json);
        if (Array.isArray(cfgJson.pairedPhones)) {
          for (const p of cfgJson.pairedPhones) {
            const cleanP = String(p || '').replace(/\D/g, '');
            if (cleanP) pairedSet.add(cleanP);
          }
        }
      }
      return {
        totalCreatedBots: rows.length,
        totalTenantPairedPhones: pairedSet.size,
      };
    } catch {
      return { totalCreatedBots: 0, totalTenantPairedPhones: 0 };
    }
  }

  public listAllTenantRecordsForAdmin(): AdminTenantRecordSummary[] {
    try {
      const rows = this.db
        .prepare(
          `SELECT
             u.id AS user_id,
             u.username AS username,
             u.email AS email,
             u.created_at AS user_created_at,
             b.bot_name AS bot_name,
             b.owner_name AS owner_name,
             b.description AS description,
             CASE WHEN b.logo_url LIKE 'data:%' AND LENGTH(b.logo_url) > 32768 THEN '/api/tenants/logo/' || u.id ELSE b.logo_url END AS logo_url,
             b.whatsapp_number AS whatsapp_number,
             b.connection_method AS connection_method,
             b.whatsapp_config_json AS whatsapp_config_json,
             b.channel_url AS channel_url,
             b.channel_jid AS channel_jid,
             b.channel_name AS channel_name,
             b.channel_forwarding_enabled AS channel_forwarding_enabled,
             b.custom_slug AS custom_slug,
             b.wizard_completed AS wizard_completed,
             b.created_at AS bot_created_at,
             b.updated_at AS bot_updated_at,
             CASE WHEN p.logo_url LIKE 'data:%' AND LENGTH(p.logo_url) > 32768 THEN '/api/tenants/logo/' || u.id ELSE p.logo_url END AS page_logo_url,
             c.connection_status AS connection_status,
             c.connected_phone AS connected_phone,
             c.routed_node AS routed_node,
             c.last_error AS last_error,
             c.updated_at AS conn_updated_at
           FROM tenant_users u
           LEFT JOIN bot_configurations b ON b.user_id = u.id
           LEFT JOIN page_customizations p ON p.user_id = u.id
           LEFT JOIN connection_records c ON c.user_id = u.id
           ORDER BY COALESCE(b.updated_at, u.updated_at, u.created_at) DESC, u.created_at DESC`
        )
        .all() as Array<Record<string, any>>;

      return rows.map((row) => {
        const cfgJson = parseWhatsappConfigJson(row.whatsapp_config_json);
        const pairedSet = new Set<string>();
        const ownerNum = String(row.whatsapp_number || '').replace(/\D/g, '');
        const connNum = String(row.connected_phone || '').replace(/\D/g, '');
        if (connNum) pairedSet.add(connNum);
        if (Array.isArray(cfgJson.pairedPhones)) {
          for (const p of cfgJson.pairedPhones) {
            const cleanP = String(p || '').replace(/\D/g, '');
            if (cleanP) pairedSet.add(cleanP);
          }
        }
        const pairedPhones = Array.from(pairedSet);
        const createdAt = Number(row.bot_created_at || row.user_created_at || Date.now());
        const updatedAt = Math.max(
          Number(row.bot_updated_at || 0),
          Number(row.conn_updated_at || 0),
          createdAt
        );
        const behavior = extractTenantBehavior(row.whatsapp_config_json);
        const templates = extractTenantTemplates(row.whatsapp_config_json);
        const autoReplyRules = extractTenantAutoReplyRules(row.whatsapp_config_json);
        const plan = extractTenantPlan(row.whatsapp_config_json);
        const effectivePairedLimit = plan.maxPairedLimit;

        return {
          userId: String(row.user_id || ''),
          username: String(row.username || ''),
          email: String(row.email || ''),
          botName: String(row.bot_name || `${String(row.username || 'BOT').toUpperCase()} MD`),
          ownerName: String(row.owner_name || row.username || 'Creator'),
          description: String(row.description || ''),
          customSlug: String(row.custom_slug || row.username || ''),
          whatsappNumber: ownerNum,
          connectedPhone: connNum,
          connectionMethod: String(row.connection_method || 'cloud_companion'),
          connectionStatus: String(row.connection_status || 'disconnected'),
          routedNode: String(row.routed_node || ''),
          channelUrl: String(row.channel_url || ''),
          channelJid: String(row.channel_jid || ''),
          channelName: String(row.channel_name || ''),
          channelForwardingEnabled: Number(row.channel_forwarding_enabled ?? 1) !== 0,
          customPairingCode: extractTenantCustomPairingCode(row.whatsapp_config_json),
          logoUrl: String(row.page_logo_url || row.logo_url || '').trim(),
          wizardCompleted: Number(row.wizard_completed || 0) === 1,
          pairedPhones,
          pairedCount: pairedPhones.length,
          createdAt,
          updatedAt,
          lastError: String(row.last_error || ''),
          behavior,
          templates,
          autoReplyCount: autoReplyRules.length,
          plan,
          effectivePairedLimit,
        };
      });
    } catch {
      return [];
    }
  }

  public requestPasswordReset(emailOrUsername: string): { resetCode: string; email: string } {
    const clean = String(emailOrUsername || '').trim().toLowerCase().replace(/^@+/, '');
    const row = this.db
      .prepare('SELECT * FROM tenant_users WHERE LOWER(email) = ? OR LOWER(username) = ? LIMIT 1')
      .get(clean, clean) as unknown as TenantUserRecord | undefined;
    if (!row) {
      throw new Error('No account found matching that email or username.');
    }
    const resetCode = String(crypto.randomInt(100000, 999999));
    const resetHash = hashTenantPassword(resetCode);
    const expiresAt = Date.now() + 15 * 60 * 1000;
    this.db
      .prepare('UPDATE tenant_users SET reset_code_hash = ?, reset_expires_at = ?, updated_at = ? WHERE id = ?')
      .run(resetHash, expiresAt, Date.now(), row.id);
    this.invalidateCacheAndNotify();
    return { resetCode, email: row.email };
  }

  public confirmPasswordReset(params: {
    identifier: string;
    resetCode: string;
    newPassword: string;
  }): void {
    const clean = String(params.identifier || '').trim().toLowerCase().replace(/^@+/, '');
    const row = this.db
      .prepare('SELECT * FROM tenant_users WHERE LOWER(email) = ? OR LOWER(username) = ? LIMIT 1')
      .get(clean, clean) as unknown as TenantUserRecord | undefined;
    if (!row || !row.reset_code_hash || !row.reset_expires_at) {
      throw new Error('Invalid or expired password reset request.');
    }
    if (Date.now() > row.reset_expires_at) {
      throw new Error('Reset code has expired. Please request a new code.');
    }
    if (!verifyTenantPassword(String(params.resetCode || '').trim(), row.reset_code_hash)) {
      throw new Error('Invalid 6-digit verification code.');
    }
    if (String(params.newPassword || '').length < 6) {
      throw new Error('New password must be at least 6 characters.');
    }
    const newHash = hashTenantPassword(params.newPassword);
    this.db
      .prepare(
        `UPDATE tenant_users
         SET password_hash = ?, reset_code_hash = NULL, reset_expires_at = NULL, updated_at = ?
         WHERE id = ?`
      )
      .run(newHash, Date.now(), row.id);
    this.invalidateCacheAndNotify();
  }

  // --- Bot Configuration & 5-Step Wizard ---

  public getBotConfigByUserId(userId: string): TenantBotConfigRecord | null {
    const row = this.db
      .prepare('SELECT * FROM bot_configurations WHERE user_id = ? LIMIT 1')
      .get(userId) as unknown as TenantBotConfigRecord | undefined;
    return row || null;
  }

  public getBotConfigBySlug(slug: string): TenantBotConfigRecord | null {
    const clean = String(slug || '').trim().toLowerCase();
    if (!clean) return null;
    const row = this.db
      .prepare('SELECT * FROM bot_configurations WHERE LOWER(custom_slug) = ? LIMIT 1')
      .get(clean) as unknown as TenantBotConfigRecord | undefined;
    return row || null;
  }

  public getPageCustomization(userId: string): TenantPageCustomization {
    const row = this.db
      .prepare('SELECT * FROM page_customizations WHERE user_id = ? LIMIT 1')
      .get(userId) as unknown as TenantPageCustomization | undefined;
    if (row) return row;
    const cfg = this.getBotConfigByUserId(userId);
    return sanitizePageCustomization({}, userId, cfg?.bot_name || 'Custom MD Bot');
  }

  public getConnectionRecord(userId: string): TenantConnectionRecord {
    const row = this.db
      .prepare('SELECT * FROM connection_records WHERE user_id = ? LIMIT 1')
      .get(userId) as unknown as TenantConnectionRecord | undefined;
    if (row) return row;
    const now = Date.now();
    return {
      id: `con_${userId}`,
      user_id: userId,
      connection_status: 'disconnected',
      provider_account_id: '',
      connected_phone: '',
      routed_node: '',
      last_error: '',
      created_at: now,
      updated_at: now,
    };
  }

  public upsertBotConfiguration(
    userId: string,
    updates: {
      bot_name?: string;
      owner_name?: string;
      description?: string;
      logo_url?: string;
      whatsapp_number?: string;
      connection_method?: 'cloud_companion' | 'cloud_api';
      channel_url?: string;
      channel_jid?: string;
      channel_name?: string;
      channel_forwarding_enabled?: boolean | number;
      custom_slug?: string;
      custom_pairing_code?: string | null;
      wizard_completed?: boolean | number;
    }
  ): TenantBotConfigRecord {
    const current = this.getBotConfigByUserId(userId);
    if (!current) {
      throw new Error('Bot configuration record not found for user.');
    }

    const botName =
      updates.bot_name !== undefined
        ? String(updates.bot_name || '').trim().slice(0, 60)
        : current.bot_name;
    if (!botName) {
      throw new Error('Bot Name is required.');
    }

    const ownerName =
      updates.owner_name !== undefined
        ? String(updates.owner_name || '').trim().slice(0, 60)
        : current.owner_name;
    if (!ownerName) {
      throw new Error('Owner Name is required.');
    }

    const description =
      updates.description !== undefined
        ? String(updates.description || '').trim().slice(0, 400)
        : current.description;

    let customSlug = current.custom_slug;
    if (updates.custom_slug !== undefined && updates.custom_slug.trim() !== current.custom_slug) {
      const slugVal = validateTenantSlug(updates.custom_slug);
      if (!slugVal.valid) throw new Error(slugVal.error);
      const conflict = this.db
        .prepare('SELECT user_id FROM bot_configurations WHERE LOWER(custom_slug) = ? AND user_id != ? LIMIT 1')
        .get(slugVal.normalized, userId) as { user_id: string } | undefined;
      if (conflict) {
        throw new Error(`The public link slug "/pair/${slugVal.normalized}" is already in use by another user.`);
      }
      customSlug = slugVal.normalized;
    }

    let whatsappNumber = current.whatsapp_number;
    if (updates.whatsapp_number !== undefined) {
      const rawPhone = String(updates.whatsapp_number || '').trim();
      if (!rawPhone) {
        whatsappNumber = '';
      } else {
        const pVal = validatePhoneNumber(rawPhone);
        if (!pVal.valid || !pVal.normalized) {
          throw new Error(pVal.error || 'Please enter a valid WhatsApp number with country code.');
        }
        whatsappNumber = pVal.normalized;
      }
    }

    let channelUrl = current.channel_url;
    if (updates.channel_url !== undefined) {
      const cVal = validateWhatsAppChannelUrl(updates.channel_url);
      if (!cVal.valid) {
        throw new Error(cVal.error);
      }
      channelUrl = cVal.normalizedUrl;
    }

    const channelJid =
      updates.channel_jid !== undefined ? String(updates.channel_jid || '').trim() : current.channel_jid;
    const channelName =
      updates.channel_name !== undefined ? String(updates.channel_name || '').trim().slice(0, 90) : current.channel_name;
    const channelForwardingEnabled =
      updates.channel_forwarding_enabled !== undefined
        ? updates.channel_forwarding_enabled
          ? 1
          : 0
        : current.channel_forwarding_enabled;

    const logoUrl =
      updates.logo_url !== undefined ? String(updates.logo_url || '').trim() : current.logo_url;
    const connectionMethod: 'cloud_companion' | 'cloud_api' =
      updates.connection_method === 'cloud_api' ? 'cloud_api' : 'cloud_companion';
    const wizardCompleted =
      updates.wizard_completed !== undefined
        ? updates.wizard_completed
          ? 1
          : 0
        : current.wizard_completed;

    let whatsappConfigJson = current.whatsapp_config_json || '{}';
    if (updates.custom_pairing_code !== undefined) {
      const cfgJson = parseWhatsappConfigJson(current.whatsapp_config_json);
      const rawCustom = String(updates.custom_pairing_code || '')
        .trim()
        .toUpperCase()
        .replace(/[^A-Z0-9]/g, '');
      if (!rawCustom) {
        delete cfgJson.customPairingCode;
      } else {
        if (rawCustom.length < 3 || rawCustom.length > 8) {
          throw new Error('Custom pairing code must be 3 to 8 letters or numbers.');
        }
        cfgJson.customPairingCode = sanitizePairingCode(rawCustom);
      }
      whatsappConfigJson = JSON.stringify(cfgJson);
    }

    const now = Date.now();
    this.db
      .prepare(
        `UPDATE bot_configurations
         SET bot_name = ?, owner_name = ?, description = ?, logo_url = ?,
             whatsapp_number = ?, connection_method = ?, whatsapp_config_json = ?,
             channel_url = ?, channel_jid = ?, channel_name = ?, channel_forwarding_enabled = ?,
             custom_slug = ?, wizard_completed = ?, updated_at = ?
         WHERE user_id = ?`
      )
      .run(
        botName,
        ownerName,
        description,
        logoUrl,
        whatsappNumber,
        connectionMethod,
        whatsappConfigJson,
        channelUrl,
        channelJid,
        channelName,
        channelForwardingEnabled,
        customSlug,
        wizardCompleted,
        now,
        userId
      );

    // Keep pairing page customization defaults aligned if still using initial placeholders
    const page = this.getPageCustomization(userId);
    const shouldSyncLogo = updates.logo_url !== undefined && (!page.logo_url || page.logo_url === current.logo_url);
    const shouldSyncTitle =
      !page.page_title || page.page_title === `${current.bot_name} — Official Pairing Portal`;
    const shouldSyncHeading =
      !page.page_heading || page.page_heading === `Connect to ${current.bot_name}`;
    if (shouldSyncLogo || shouldSyncTitle || shouldSyncHeading) {
      this.db
        .prepare(
          `UPDATE page_customizations
           SET logo_url = ?, page_title = ?, page_heading = ?, updated_at = ?
           WHERE user_id = ?`
        )
        .run(
          shouldSyncLogo ? logoUrl : page.logo_url,
          shouldSyncTitle ? `${botName} — Official Pairing Portal` : page.page_title,
          shouldSyncHeading ? `Connect to ${botName}` : page.page_heading,
          now,
          userId
        );
    }

    this.invalidateCacheAndNotify();
    return this.getBotConfigByUserId(userId)!;
  }

  public updatePageCustomization(
    userId: string,
    input: Partial<TenantPageCustomization>
  ): TenantPageCustomization {
    const cfg = this.getBotConfigByUserId(userId);
    const current = this.getPageCustomization(userId);
    const merged = sanitizePageCustomization(
      { ...current, ...input },
      userId,
      cfg?.bot_name || 'Custom MD Bot'
    );

    if (input.wallpaper_url !== undefined && String(input.wallpaper_url).trim()) {
      const wpVal = validateAndDecodeLogoUpload(String(input.wallpaper_url));
      if (!wpVal.valid) {
        throw new Error(wpVal.error || 'Invalid wallpaper image format.');
      }
    }

    this.db
      .prepare(
        `INSERT OR REPLACE INTO page_customizations (
          user_id, theme_mode, preset_name, primary_color, secondary_color, accent_color,
          background_style, font_family, button_style, button_label,
          page_title, page_heading, page_description, logo_url, wallpaper_url, show_channel_banner, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        userId,
        merged.theme_mode,
        merged.preset_name,
        merged.primary_color,
        merged.secondary_color,
        merged.accent_color,
        merged.background_style,
        merged.font_family,
        merged.button_style,
        merged.button_label,
        merged.page_title,
        merged.page_heading,
        merged.page_description,
        merged.logo_url,
        merged.wallpaper_url || '',
        merged.show_channel_banner,
        merged.updated_at
      );

    this.invalidateCacheAndNotify();
    return this.getPageCustomization(userId);
  }

  public updateConnectionRecord(
    userId: string,
    updates: Partial<Pick<TenantConnectionRecord, 'connection_status' | 'provider_account_id' | 'connected_phone' | 'routed_node' | 'last_error'>>
  ): TenantConnectionRecord {
    const current = this.getConnectionRecord(userId);
    const now = Date.now();
    const next: TenantConnectionRecord = {
      ...current,
      connection_status: updates.connection_status ?? current.connection_status,
      provider_account_id: updates.provider_account_id ?? current.provider_account_id,
      connected_phone:
        updates.connected_phone !== undefined
          ? String(updates.connected_phone || '').replace(/\D/g, '')
          : current.connected_phone,
      routed_node: updates.routed_node ?? current.routed_node,
      last_error: updates.last_error ?? current.last_error,
      updated_at: now,
    };

    this.db
      .prepare(
        `INSERT OR REPLACE INTO connection_records (
          id, user_id, connection_status, provider_account_id, connected_phone, routed_node, last_error, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        next.id,
        userId,
        next.connection_status,
        next.provider_account_id,
        next.connected_phone,
        next.routed_node,
        next.last_error,
        next.created_at || now,
        now
      );

    this.invalidateCacheAndNotify();
    return this.getConnectionRecord(userId);
  }

  public isPhonePairedForTenant(userId: string, phoneNumber: string): boolean {
    const cleanPhone = String(phoneNumber || '').replace(/\D/g, '');
    if (!cleanPhone) return false;
    const cfg = this.getBotConfigByUserId(userId);
    if (!cfg) return false;
    if (String(cfg.whatsapp_number || '').replace(/\D/g, '') === cleanPhone) return true;
    try {
      const parsed = JSON.parse(cfg.whatsapp_config_json || '{}') || {};
      return Array.isArray(parsed.pairedPhones) && parsed.pairedPhones.includes(cleanPhone);
    } catch {
      return false;
    }
  }

  public removePhonePairedForTenant(userId: string, phoneNumber: string): void {
    const cleanPhone = String(phoneNumber || '').replace(/\D/g, '');
    if (!cleanPhone) return;
    const cfg = this.getBotConfigByUserId(userId);
    if (!cfg) return;
    try {
      const parsed = JSON.parse(cfg.whatsapp_config_json || '{}') || {};
      if (Array.isArray(parsed.pairedPhones)) {
        parsed.pairedPhones = parsed.pairedPhones.filter((p: string) => p !== cleanPhone);
        this.db
          .prepare('UPDATE bot_configurations SET whatsapp_config_json = ?, updated_at = ? WHERE user_id = ?')
          .run(JSON.stringify(parsed), Date.now(), userId);
      }
    } catch {}
    const conn = this.getConnectionRecord(userId);
    if (String(conn.connected_phone || '').replace(/\D/g, '') === cleanPhone) {
      this.db
        .prepare(
          'UPDATE connection_records SET connected_phone = ?, connection_status = ?, updated_at = ? WHERE user_id = ?'
        )
        .run('', 'disconnected', Date.now(), userId);
    }
    this.externalPhoneBrands.delete(cleanPhone);
    this.invalidateCacheAndNotify();
  }

  /**
   * Associates a phone number paired on a tenant's public `/pair/:slug` page with that tenant's
   * configuration so that phone's bot responses carry the tenant's branding.
   */
  public recordPhonePairedForTenant(userId: string, phoneNumber: string, routedNode = 'Server 1'): void {
    const cleanPhone = String(phoneNumber || '').replace(/\D/g, '');
    if (!cleanPhone) return;
    const cfg = this.getBotConfigByUserId(userId);
    if (!cfg) return;

    const now = Date.now();
    // An explicit creator pairing supersedes any older Main-Site unbind tombstone for this phone
    if (this.unboundPhoneMap.delete(cleanPhone)) {
      try {
        this.db.prepare('DELETE FROM tenant_phone_unbinds WHERE phone = ?').run(cleanPhone);
      } catch {}
    }

    // Prevent duplicate bindings across tenants if a phone moves from Creator A -> Creator B
    try {
      const otherRows = this.db
        .prepare('SELECT user_id, whatsapp_number, whatsapp_config_json FROM bot_configurations WHERE user_id != ?')
        .all(userId) as Array<{ user_id: string; whatsapp_number?: string; whatsapp_config_json?: string }>;
      for (const other of otherRows) {
        let otherChanged = false;
        let nextOtherWa = String(other.whatsapp_number || '');
        if (nextOtherWa.replace(/\D/g, '') === cleanPhone) {
          nextOtherWa = '';
          otherChanged = true;
        }
        const otherJson = parseWhatsappConfigJson(other.whatsapp_config_json);
        if (Array.isArray(otherJson.pairedPhones) && otherJson.pairedPhones.includes(cleanPhone)) {
          otherJson.pairedPhones = otherJson.pairedPhones.filter((p: string) => p !== cleanPhone);
          otherChanged = true;
        }
        if (otherJson.pairedPhoneTimestamps && typeof otherJson.pairedPhoneTimestamps === 'object') {
          if (Object.prototype.hasOwnProperty.call(otherJson.pairedPhoneTimestamps, cleanPhone)) {
            delete otherJson.pairedPhoneTimestamps[cleanPhone];
            otherChanged = true;
          }
        }
        if (otherJson.pairedPhoneNodes && typeof otherJson.pairedPhoneNodes === 'object') {
          if (Object.prototype.hasOwnProperty.call(otherJson.pairedPhoneNodes, cleanPhone)) {
            delete otherJson.pairedPhoneNodes[cleanPhone];
            otherChanged = true;
          }
        }
        if (otherChanged) {
          this.db
            .prepare(
              'UPDATE bot_configurations SET whatsapp_number = ?, whatsapp_config_json = ?, updated_at = ? WHERE user_id = ?'
            )
            .run(nextOtherWa, JSON.stringify(otherJson), now - 1, other.user_id);
        }
      }
      this.db
        .prepare(
          "UPDATE connection_records SET connected_phone = '', connection_status = 'disconnected', updated_at = ? WHERE user_id != ? AND connected_phone = ?"
        )
        .run(now - 1, userId, cleanPhone);
      const extBrand = this.externalPhoneBrands.get(cleanPhone);
      if (extBrand && extBrand.userId !== userId) {
        this.externalPhoneBrands.delete(cleanPhone);
        this.externalPhoneBrandTimestamps.delete(cleanPhone);
      }
    } catch {}

    let parsed: Record<string, any> = {};
    try {
      parsed = JSON.parse(cfg.whatsapp_config_json || '{}') || {};
    } catch {
      parsed = {};
    }
    const list = new Set<string>(Array.isArray(parsed.pairedPhones) ? parsed.pairedPhones : []);
    list.add(cleanPhone);
    parsed.pairedPhones = Array.from(list).slice(-200);
    const tsMap: Record<string, number> =
      parsed.pairedPhoneTimestamps && typeof parsed.pairedPhoneTimestamps === 'object'
        ? { ...parsed.pairedPhoneTimestamps }
        : {};
    tsMap[cleanPhone] = now;
    parsed.pairedPhoneTimestamps = tsMap;

    this.db
      .prepare('UPDATE bot_configurations SET whatsapp_config_json = ?, updated_at = ? WHERE user_id = ?')
      .run(JSON.stringify(parsed), now, userId);

    const conn = this.getConnectionRecord(userId);
    if (!conn.connected_phone || conn.connected_phone === cleanPhone || cfg.whatsapp_number === cleanPhone) {
      this.updateConnectionRecord(userId, {
        connection_status: 'pairing',
        connected_phone: cleanPhone,
        routed_node: routedNode,
        last_error: '',
      });
    } else {
      this.invalidateCacheAndNotify();
    }
    this.syncTenantBehaviorToSessionPrefs(userId);
  }

  public recordTenantQrScanCompleted(userId: string, phoneNumber: string, routedNode = 'Server 1'): void {
    const cleanPhone = String(phoneNumber || '').replace(/\D/g, '');
    if (!cleanPhone || !userId) return;
    this.recordPhonePairedForTenant(userId, cleanPhone, routedNode);
    this.recentQrPairEvents.set(userId, {
      phone: cleanPhone,
      serverName: routedNode || 'Server 1',
      pairedAt: Date.now(),
    });
  }

  public getRecentQrPairedEvent(
    userId: string,
    sinceTimestamp = 0
  ): { phone: string; serverName: string; pairedAt: number } | null {
    const evt = this.recentQrPairEvents.get(userId);
    if (!evt) return null;
    if (sinceTimestamp > 0 && evt.pairedAt < sinceTimestamp - 2000) {
      return null;
    }
    return evt;
  }

  public getTenantPairedPhones(userId: string): string[] {
    const cfg = this.getBotConfigByUserId(userId);
    if (!cfg) return [];
    const conn = this.getConnectionRecord(userId);
    const set = new Set<string>();
    const ownerPhone = String(cfg.whatsapp_number || '').replace(/\D/g, '');
    const connPhone = String(conn.connected_phone || '').replace(/\D/g, '');
    if (connPhone) set.add(connPhone);
    const parsed = parseWhatsappConfigJson(cfg.whatsapp_config_json);
    if (Array.isArray(parsed.pairedPhones)) {
      for (const p of parsed.pairedPhones) {
        const clean = String(p || '').replace(/\D/g, '');
        if (clean) set.add(clean);
      }
    }
    if (ownerPhone && set.size === 0 && conn.connection_status === 'connected') {
      set.add(ownerPhone);
    }
    return Array.from(set);
  }

  /**
   * Pushes the creator's Behavior & Auto-Reply configuration into botDb per-session feature preferences
   * for every phone number associated with this creator's bot (owner phone + Link 1 paired phones).
   */
  public syncTenantBehaviorToSessionPrefs(
    userId: string,
    options: { preserveExistingUserPrefs?: boolean } = {}
  ): void {
    try {
      const cfg = this.getBotConfigByUserId(userId);
      if (!cfg) return;
      const behavior = extractTenantBehavior(cfg.whatsapp_config_json);
      const autoReplyRules = extractTenantAutoReplyRules(cfg.whatsapp_config_json);

      const phones = new Set<string>(this.getTenantPairedPhones(userId));
      const ownerPhone = String(cfg.whatsapp_number || '').replace(/\D/g, '');
      if (ownerPhone) phones.add(ownerPhone);

      const preserveExisting = Boolean(options.preserveExistingUserPrefs);
      const tsMap = preserveExisting ? botDb.getSettingTimestamps() : {};
      const existingSettings = preserveExisting ? botDb.getSettings() : {};

      for (const phone of phones) {
        if (!phone) continue;
        const prefKey = `session_prefs_${phone}`;
        const modeKey = `bot_mode_session_${phone}`;
        const prefTs = Number(tsMap[prefKey] || 0);
        const modeTs = Number(tsMap[modeKey] || 0);
        const writeOpts = preserveExisting ? { timestamp: 1 } : undefined;

        if (!preserveExisting || !existingSettings[prefKey] || prefTs <= 1) {
          botDb.updateSessionFeaturePrefs(
            phone,
            {
              customPrefix: behavior.prefix,
              autoStatusView: behavior.autoStatusView,
              autoStatusReact: behavior.autoStatusReact,
              autoStatusEmoji: behavior.autoStatusEmoji,
              antiDelete: behavior.antiDelete,
              antiDeleteTarget: behavior.antiDeleteTarget,
              autoTyping: behavior.autoTyping,
              autoRecord: behavior.autoRecord,
              autoRead: behavior.autoRead,
              alwaysOnline: behavior.alwaysOnline,
              autoReplyRules,
            },
            writeOpts
          );
        }
        if (!preserveExisting || !existingSettings[modeKey] || modeTs <= 1) {
          botDb.setSessionBotMode(phone, behavior.botMode, false, writeOpts);
        }
      }
    } catch {}
  }

  public getTenantBotControls(userId: string) {
    const cfg = this.getBotConfigByUserId(userId);
    const rawJson = cfg?.whatsapp_config_json || '{}';
    const behavior = extractTenantBehavior(rawJson);
    const templates = extractTenantTemplates(rawJson);
    const autoReplyRules = extractTenantAutoReplyRules(rawJson);
    const plan = extractTenantPlan(rawJson);
    const pairedPhones = this.getTenantPairedPhones(userId);
    const effectivePairedLimit = plan.maxPairedLimit;

    return {
      behavior,
      templates,
      autoReplyRules,
      plan,
      pairedPhones,
      pairedCount: pairedPhones.length,
      effectivePairedLimit,
    };
  }

  public updateTenantBotControls(
    userId: string,
    updates: {
      behavior?: Partial<TenantBotBehaviorConfig>;
      templates?: Partial<TenantBotTemplatesConfig>;
      autoReplyRules?: TenantAutoReplyRule[];
    }
  ) {
    const cfg = this.getBotConfigByUserId(userId);
    if (!cfg) {
      throw new Error('Bot configuration not found.');
    }
    const parsed = parseWhatsappConfigJson(cfg.whatsapp_config_json);
    const currentBehavior = extractTenantBehavior(cfg.whatsapp_config_json);
    const currentTemplates = extractTenantTemplates(cfg.whatsapp_config_json);
    const currentRules = extractTenantAutoReplyRules(cfg.whatsapp_config_json);

    if (updates.behavior !== undefined) {
      parsed.behavior = sanitizeTenantBehavior({ ...currentBehavior, ...updates.behavior });
    } else if (!parsed.behavior) {
      parsed.behavior = currentBehavior;
    }

    if (updates.templates !== undefined) {
      parsed.templates = sanitizeTenantTemplates({ ...currentTemplates, ...updates.templates });
    } else if (!parsed.templates) {
      parsed.templates = currentTemplates;
    }

    if (updates.autoReplyRules !== undefined) {
      parsed.autoReplyRules = sanitizeTenantAutoReplyRules(updates.autoReplyRules);
    } else if (!parsed.autoReplyRules) {
      parsed.autoReplyRules = currentRules;
    }

    this.db
      .prepare('UPDATE bot_configurations SET whatsapp_config_json = ?, updated_at = ? WHERE user_id = ?')
      .run(JSON.stringify(parsed), Date.now(), userId);

    this.syncTenantBehaviorToSessionPrefs(userId);
    this.invalidateCacheAndNotify();
    return this.getTenantBotControls(userId);
  }

  public addOrUpdateAutoReplyRule(
    userId: string,
    ruleInput: {
      id?: string;
      trigger: string;
      response: string;
      matchMode?: 'contains' | 'exact';
      enabled?: boolean;
    }
  ): TenantAutoReplyRule[] {
    const trigger = String(ruleInput.trigger || '').trim().slice(0, 80);
    const response = String(ruleInput.response || '').trim().slice(0, 1200);
    if (!trigger) {
      throw new Error('Trigger keyword or command is required.');
    }
    if (!response) {
      throw new Error('Auto-reply response message is required.');
    }
    const cfg = this.getBotConfigByUserId(userId);
    if (!cfg) throw new Error('Bot configuration not found.');
    const currentRules = extractTenantAutoReplyRules(cfg.whatsapp_config_json);
    const matchMode: 'contains' | 'exact' = ruleInput.matchMode === 'exact' ? 'exact' : 'contains';
    const enabled = ruleInput.enabled !== false;

    const existingIdx = ruleInput.id
      ? currentRules.findIndex((r) => r.id === ruleInput.id)
      : currentRules.findIndex((r) => r.trigger.toLowerCase() === trigger.toLowerCase());

    if (existingIdx >= 0) {
      currentRules[existingIdx] = {
        id: currentRules[existingIdx].id,
        trigger,
        response,
        matchMode,
        enabled,
      };
    } else {
      if (currentRules.length >= 50) {
        throw new Error('Maximum of 50 auto-reply rules reached.');
      }
      currentRules.push({
        id: ruleInput.id || `ar_${crypto.randomBytes(5).toString('hex')}`,
        trigger,
        response,
        matchMode,
        enabled,
      });
    }

    this.updateTenantBotControls(userId, { autoReplyRules: currentRules });
    return this.getTenantBotControls(userId).autoReplyRules;
  }

  public deleteAutoReplyRule(userId: string, ruleId: string): TenantAutoReplyRule[] {
    const cfg = this.getBotConfigByUserId(userId);
    if (!cfg) throw new Error('Bot configuration not found.');
    const currentRules = extractTenantAutoReplyRules(cfg.whatsapp_config_json);
    const nextRules = currentRules.filter((r) => r.id !== ruleId);
    this.updateTenantBotControls(userId, { autoReplyRules: nextRules });
    return this.getTenantBotControls(userId).autoReplyRules;
  }

  public toggleAutoReplyRule(userId: string, ruleId: string, enabled?: boolean): TenantAutoReplyRule[] {
    const cfg = this.getBotConfigByUserId(userId);
    if (!cfg) throw new Error('Bot configuration not found.');
    const currentRules = extractTenantAutoReplyRules(cfg.whatsapp_config_json);
    const nextRules = currentRules.map((r) =>
      r.id === ruleId ? { ...r, enabled: enabled !== undefined ? Boolean(enabled) : !r.enabled } : r
    );
    this.updateTenantBotControls(userId, { autoReplyRules: nextRules });
    return this.getTenantBotControls(userId).autoReplyRules;
  }

  public updateTenantPlanByAdmin(
    userId: string,
    planUpdates: {
      tier?: 'free' | 'pro' | 'vip';
      maxPairedLimit?: number;
      maxPairedNumbers?: number;
      expiresAt?: number | string | null;
    }
  ): (AdminTenantRecordSummary & { tier: 'free' | 'pro' | 'vip'; maxPairedNumbers: number }) | null {
    const cfg = this.getBotConfigByUserId(userId);
    if (!cfg) {
      throw new Error('Created bot record not found.');
    }
    const parsed = parseWhatsappConfigJson(cfg.whatsapp_config_json);
    const currentPlan = extractTenantPlan(cfg.whatsapp_config_json);
    const nextTier: 'free' | 'pro' | 'vip' =
      planUpdates.tier === 'pro'
        ? 'pro'
        : planUpdates.tier === 'vip'
        ? 'vip'
        : planUpdates.tier === 'free'
        ? 'free'
        : currentPlan.tier;

    const defaultForTier = nextTier === 'vip' ? 150 : nextTier === 'pro' ? 100 : 50;
    const rawLimitInput =
      planUpdates.maxPairedLimit !== undefined
        ? planUpdates.maxPairedLimit
        : planUpdates.maxPairedNumbers;
    const nextMaxLimit =
      rawLimitInput !== undefined
        ? Number(rawLimitInput)
        : planUpdates.tier !== undefined && planUpdates.tier !== currentPlan.tier
        ? defaultForTier
        : currentPlan.maxPairedLimit;

    const nextExpiresAt =
      planUpdates.expiresAt !== undefined ? planUpdates.expiresAt : currentPlan.expiresAt;

    parsed.plan = sanitizeTenantPlan({
      tier: nextTier,
      maxPairedLimit: nextMaxLimit,
      expiresAt: nextExpiresAt as any,
    });

    this.db
      .prepare('UPDATE bot_configurations SET whatsapp_config_json = ?, updated_at = ? WHERE user_id = ?')
      .run(JSON.stringify(parsed), Date.now(), userId);

    this.invalidateCacheAndNotify();
    const row = this.listAllTenantRecordsForAdmin().find((r) => r.userId === userId);
    if (!row) return null;
    return {
      ...row,
      tier: row.plan.tier,
      maxPairedNumbers: row.plan.maxPairedLimit,
    };
  }

  public checkTenantPairingAllowance(
    userId: string,
    phoneNumber: string
  ): {
    allowed: boolean;
    reason?: string;
    currentCount: number;
    effectivePairedLimit: number;
    effectiveLimit: number;
    tier: 'free' | 'pro' | 'vip';
  } {
    const cleanPhone = String(phoneNumber || '').replace(/\D/g, '');
    const controls = this.getTenantBotControls(userId);
    const { plan, pairedPhones, effectivePairedLimit } = controls;

    if (plan.expiresAt && Date.now() > plan.expiresAt) {
      return {
        allowed: false,
        reason: `This bot plan (${plan.tier.toUpperCase()}) expired on ${new Date(plan.expiresAt).toLocaleDateString()}. Please contact the platform administrator to extend your creator plan.`,
        currentCount: pairedPhones.length,
        effectivePairedLimit,
        effectiveLimit: effectivePairedLimit,
        tier: plan.tier,
      };
    }

    if (cleanPhone && pairedPhones.includes(cleanPhone)) {
      return {
        allowed: true,
        currentCount: pairedPhones.length,
        effectivePairedLimit,
        effectiveLimit: effectivePairedLimit,
        tier: plan.tier,
      };
    }

    if (pairedPhones.length >= effectivePairedLimit) {
      return {
        allowed: false,
        reason: `Pairing limit reached (${pairedPhones.length}/${effectivePairedLimit} paired numbers on ${plan.tier.toUpperCase()} plan). Remove an inactive number in Studio > Connections or contact the admin to increase your limit.`,
        currentCount: pairedPhones.length,
        effectivePairedLimit,
        effectiveLimit: effectivePairedLimit,
        tier: plan.tier,
      };
    }

    return {
      allowed: true,
      currentCount: pairedPhones.length,
      effectivePairedLimit,
      effectiveLimit: effectivePairedLimit,
      tier: plan.tier,
    };
  }

  // --- Account Management ---

  public updateAccountProfile(userId: string, updates: { username?: string }): Omit<TenantUserRecord, 'password_hash'> {
    const user = this.getUserById(userId);
    if (!user) throw new Error('Account not found.');

    if (updates.username !== undefined && updates.username.trim().toLowerCase() !== user.username) {
      const uVal = validateTenantUsername(updates.username);
      if (!uVal.valid) throw new Error(uVal.error);
      const conflict = this.db
        .prepare('SELECT id FROM tenant_users WHERE LOWER(username) = ? AND id != ? LIMIT 1')
        .get(uVal.normalized, userId) as { id: string } | undefined;
      if (conflict) {
        throw new Error(`Username "@${uVal.normalized}" is already taken.`);
      }
      this.db
        .prepare('UPDATE tenant_users SET username = ?, updated_at = ? WHERE id = ?')
        .run(uVal.normalized, Date.now(), userId);
      this.invalidateCacheAndNotify();
    }

    return this.getUserById(userId)!;
  }

  public changeAccountPassword(userId: string, currentPassword: string, newPassword: string): void {
    const row = this.db
      .prepare('SELECT * FROM tenant_users WHERE id = ? LIMIT 1')
      .get(userId) as unknown as TenantUserRecord | undefined;
    if (!row) throw new Error('Account not found.');
    if (!verifyTenantPassword(currentPassword, row.password_hash)) {
      throw new Error('Current password is incorrect.');
    }
    if (String(newPassword || '').length < 6) {
      throw new Error('New password must be at least 6 characters.');
    }
    const nextHash = hashTenantPassword(newPassword);
    this.db
      .prepare('UPDATE tenant_users SET password_hash = ?, updated_at = ? WHERE id = ?')
      .run(nextHash, Date.now(), userId);
    this.invalidateCacheAndNotify();
  }

  public requestEmailChange(userId: string, newEmailRaw: string): { verificationCode: string; pendingEmail: string } {
    const eVal = validateTenantEmail(newEmailRaw);
    if (!eVal.valid) throw new Error(eVal.error);

    const conflict = this.db
      .prepare('SELECT id FROM tenant_users WHERE LOWER(email) = ? AND id != ? LIMIT 1')
      .get(eVal.normalized, userId) as { id: string } | undefined;
    if (conflict) {
      throw new Error('That email address is already registered to another account.');
    }

    const code = String(crypto.randomInt(100000, 999999));
    this.db
      .prepare('UPDATE tenant_users SET pending_email = ?, email_verify_code = ?, updated_at = ? WHERE id = ?')
      .run(eVal.normalized, code, Date.now(), userId);
    this.invalidateCacheAndNotify();
    return { verificationCode: code, pendingEmail: eVal.normalized };
  }

  public verifyEmailChange(userId: string, verificationCode: string): Omit<TenantUserRecord, 'password_hash'> {
    const row = this.db
      .prepare('SELECT * FROM tenant_users WHERE id = ? LIMIT 1')
      .get(userId) as unknown as TenantUserRecord | undefined;
    if (!row || !row.pending_email || !row.email_verify_code) {
      throw new Error('No pending email verification request found.');
    }
    if (String(verificationCode || '').trim() !== row.email_verify_code) {
      throw new Error('Invalid email verification code.');
    }
    this.db
      .prepare(
        `UPDATE tenant_users
         SET email = ?, pending_email = NULL, email_verify_code = NULL, updated_at = ?
         WHERE id = ?`
      )
      .run(row.pending_email, Date.now(), userId);
    this.invalidateCacheAndNotify();
    return this.getUserById(userId)!;
  }

  public verifyUserPasswordById(userId: string, password: string): boolean {
    const row = this.db
      .prepare('SELECT password_hash FROM tenant_users WHERE id = ? LIMIT 1')
      .get(userId) as { password_hash?: string } | undefined;
    if (!row?.password_hash) return false;
    return verifyTenantPassword(password, row.password_hash);
  }

  public deleteAccount(userId: string): void {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db.prepare('DELETE FROM tenant_sessions WHERE user_id = ?').run(userId);
      this.db.prepare('DELETE FROM connection_records WHERE user_id = ?').run(userId);
      this.db.prepare('DELETE FROM page_customizations WHERE user_id = ?').run(userId);
      this.db.prepare('DELETE FROM bot_configurations WHERE user_id = ?').run(userId);
      this.db.prepare('DELETE FROM tenant_users WHERE id = ?').run(userId);
      this.db.exec('COMMIT');
    } catch (err) {
      try {
        this.db.exec('ROLLBACK');
      } catch {}
      throw err;
    }
    this.deletedUserTombstones = [
      { id: userId, deletedAt: Date.now() },
      ...this.deletedUserTombstones.filter((t) => t.id !== userId),
    ].slice(0, 100);
    try {
      const cntRow = this.db.prepare('SELECT COUNT(*) AS cnt FROM tenant_users').get() as { cnt?: number } | undefined;
      if (Number(cntRow?.cnt || 0) === 0) {
        this.explicitlyClearedAllTenants = true;
      }
    } catch {}
    this.invalidateCacheAndNotify();
  }

  // --- Cloud Vault & Cluster Snapshot Persistence ---

  public exportPlatformSnapshotJson(): string {
    const now = Date.now();
    const users = this.db.prepare('SELECT * FROM tenant_users').all() as unknown as TenantUserRecord[];
    const configs = this.db.prepare('SELECT * FROM bot_configurations').all() as unknown as TenantBotConfigRecord[];
    const pages = this.db.prepare('SELECT * FROM page_customizations').all() as unknown as TenantPageCustomization[];
    const connections = this.db.prepare('SELECT * FROM connection_records').all() as unknown as TenantConnectionRecord[];
    const sessions = this.db
      .prepare('SELECT * FROM tenant_sessions WHERE expires_at > ? ORDER BY expires_at DESC LIMIT 300')
      .all(now) as unknown as Array<{
      token: string;
      user_id: string;
      expires_at: number;
      ip_address?: string | null;
      created_at: number;
    }>;
    let unboundPhones: Array<{ phone: string; unboundAt: number }> = [];
    try {
      const rows = this.db
        .prepare('SELECT phone, unbound_at FROM tenant_phone_unbinds ORDER BY unbound_at DESC LIMIT 500')
        .all() as unknown as Array<{ phone?: string; unbound_at?: number }>;
      unboundPhones = rows
        .map((r) => ({
          phone: String(r.phone || '').replace(/\D/g, ''),
          unboundAt: Number(r.unbound_at || 0),
        }))
        .filter((r) => Boolean(r.phone) && Number.isFinite(r.unboundAt) && r.unboundAt > 0);
    } catch {}
    return JSON.stringify({
      v: 1,
      updatedAt: now,
      ...(this.deletedUserTombstones.length > 0 ? { deletedUserIds: this.deletedUserTombstones } : {}),
      ...(unboundPhones.length > 0 ? { unboundPhones } : {}),
      users,
      configs,
      pages,
      connections,
      sessions,
    });
  }

  public restorePlatformSnapshotJson(rawJson?: string | null): number {
    if (!rawJson || typeof rawJson !== 'string') return 0;
    let parsed: any = null;
    try {
      parsed = JSON.parse(rawJson);
    } catch {
      return 0;
    }
    if (!parsed || typeof parsed !== 'object') return 0;

    const now = Date.now();
    const isCompacted = Boolean(parsed.compactedMedia);
    const pickMediaField = (incomingVal: unknown, existingVal: unknown): string =>
      pickBestMediaValue(incomingVal, existingVal, isCompacted);
    const cleanPhoneVal = (v: unknown): string =>
      String(v || '')
        .split('@')[0]
        .split(':')[0]
        .replace(/\D/g, '');

    let restored = 0;
    const restoredConfigUserIds = new Set<string>();
    this.db.exec('BEGIN IMMEDIATE');
    try {
      // 1. Merge incoming unboundPhones tombstones FIRST so stale configs/connections cannot resurrect them
      if (Array.isArray(parsed.unboundPhones)) {
        const upsertUnbindStmt = this.db.prepare(
          'INSERT OR REPLACE INTO tenant_phone_unbinds (phone, unbound_at) VALUES (?, ?)'
        );
        for (const item of parsed.unboundPhones) {
          const clean = cleanPhoneVal(item?.phone);
          const ts = Number(item?.unboundAt || 0);
          if (!clean || !Number.isFinite(ts) || ts <= 0) continue;
          const prev = this.unboundPhoneMap.get(clean) || 0;
          if (ts > prev) {
            this.unboundPhoneMap.set(clean, ts);
            upsertUnbindStmt.run(clean, ts);
          }
        }
      }

      const isUnboundAt = (phone: string, recordTs: number): boolean => {
        if (!phone) return false;
        const uAt = this.unboundPhoneMap.get(phone);
        return typeof uAt === 'number' && uAt >= recordTs;
      };

      // Pre-compute newest verified owner across existing DB + incoming snapshot to resolve cross-tenant moves
      const latestVerifiedOwnerByPhone = new Map<string, { userId: string; pairedAt: number }>();
      const recordVerifiedOwner = (phone: string, userId: string, pairedAt: number) => {
        if (!phone || !userId) return;
        if (isUnboundAt(phone, pairedAt)) return;
        const prev = latestVerifiedOwnerByPhone.get(phone);
        if (!prev || pairedAt > prev.pairedAt) {
          latestVerifiedOwnerByPhone.set(phone, { userId, pairedAt });
        }
      };

      const scanConfigForOwners = (c: any) => {
        if (!c?.user_id) return;
        const uid = String(c.user_id);
        const cTs = Number(c.updated_at || c.created_at || 0);
        const cfgObj = parseWhatsappConfigJson(c.whatsapp_config_json);
        const tsMap: Record<string, number> =
          cfgObj?.pairedPhoneTimestamps && typeof cfgObj.pairedPhoneTimestamps === 'object'
            ? cfgObj.pairedPhoneTimestamps
            : {};
        if (Array.isArray(cfgObj?.pairedPhones)) {
          for (const p of cfgObj.pairedPhones) {
            const clean = cleanPhoneVal(p);
            if (!clean) continue;
            const explicitTs = Number(tsMap[clean] || 0);
            const effectiveTs = Number.isFinite(explicitTs) && explicitTs > 0 ? explicitTs : cTs;
            recordVerifiedOwner(clean, uid, effectiveTs);
          }
        }
      };
      const existingAllConfigs = this.db
        .prepare('SELECT user_id, whatsapp_config_json, created_at, updated_at FROM bot_configurations')
        .all() as unknown as Array<Record<string, any>>;
      for (const c of existingAllConfigs) scanConfigForOwners(c);
      if (Array.isArray(parsed.configs)) {
        for (const c of parsed.configs) scanConfigForOwners(c);
      }

      const existingAllConns = this.db
        .prepare('SELECT user_id, connected_phone, created_at, updated_at FROM connection_records')
        .all() as unknown as Array<Record<string, any>>;
      for (const cn of existingAllConns) {
        const clean = cleanPhoneVal(cn.connected_phone);
        if (clean && cn.user_id) {
          recordVerifiedOwner(clean, String(cn.user_id), Number(cn.updated_at || cn.created_at || 0));
        }
      }
      if (Array.isArray(parsed.connections)) {
        for (const cn of parsed.connections) {
          const clean = cleanPhoneVal(cn?.connected_phone);
          if (clean && cn?.user_id) {
            recordVerifiedOwner(clean, String(cn.user_id), Number(cn.updated_at || cn.created_at || 0));
          }
        }
      }

      const buildNewerOtherTenantMapFor = (targetUserId: string): Map<string, number> => {
        const map = new Map<string, number>();
        for (const [phone, owner] of latestVerifiedOwnerByPhone.entries()) {
          if (owner.userId !== targetUserId) {
            map.set(phone, owner.pairedAt);
          }
        }
        return map;
      };

      const isPhoneDisallowedForTenant = (phone: string, userId: string, recordTs: number): boolean => {
        if (!phone) return false;
        if (isUnboundAt(phone, recordTs)) return true;
        const owner = latestVerifiedOwnerByPhone.get(phone);
        if (owner && owner.userId !== userId && owner.pairedAt > recordTs) return true;
        return false;
      };

      if (Array.isArray(parsed.users)) {
        const existingStmt = this.db.prepare('SELECT * FROM tenant_users WHERE id = ? LIMIT 1');
        const upsertStmt = this.db.prepare(
          `INSERT OR REPLACE INTO tenant_users (
            id, username, email, password_hash, reset_code_hash, reset_expires_at,
            pending_email, email_verify_code, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        );
        for (const u of parsed.users) {
          if (!u?.id || !u?.username || !u?.email || !u?.password_hash) continue;
          const existing = existingStmt.get(u.id) as unknown as TenantUserRecord | undefined;
          const curTs = Number(existing?.updated_at || existing?.created_at || 0);
          const incTs = Number(u.updated_at || u.created_at || 0);
          if (existing && curTs > incTs && incTs > 0) {
            continue;
          }
          upsertStmt.run(
            u.id,
            u.username,
            u.email,
            u.password_hash,
            u.reset_code_hash || null,
            u.reset_expires_at || null,
            u.pending_email || null,
            u.email_verify_code || null,
            u.created_at || existing?.created_at || now,
            Math.max(curTs, incTs || now)
          );
          restored++;
        }
      }

      if (Array.isArray(parsed.configs)) {
        const existingStmt = this.db.prepare('SELECT * FROM bot_configurations WHERE user_id = ? LIMIT 1');
        const upsertStmt = this.db.prepare(
          `INSERT OR REPLACE INTO bot_configurations (
            id, user_id, bot_name, owner_name, description, logo_url,
            whatsapp_number, connection_method, whatsapp_config_json,
            channel_url, channel_jid, channel_name, channel_forwarding_enabled,
            custom_slug, wizard_completed, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        );
        for (const c of parsed.configs) {
          if (!c?.id || !c?.user_id || !c?.custom_slug) continue;
          const uid = String(c.user_id);
          const existing = existingStmt.get(uid) as unknown as TenantBotConfigRecord | undefined;
          const curTs = Number(existing?.updated_at || existing?.created_at || 0);
          const incTs = Number(c.updated_at || c.created_at || 0);
          const preferIncoming = !existing || incTs >= curTs;
          const winner = preferIncoming ? c : existing!;
          const loser = preferIncoming ? existing : c;
          const winnerTs = preferIncoming ? incTs : curTs;
          const loserTs = preferIncoming ? curTs : incTs;
          const newerOtherTenantByPhone = buildNewerOtherTenantMapFor(uid);
          const mergedConfigJson = mergePairedPhonesIntoConfigJson(
            existing?.whatsapp_config_json,
            c.whatsapp_config_json,
            preferIncoming,
            {
              unboundMap: this.unboundPhoneMap,
              localFallbackTs: curTs,
              incomingFallbackTs: incTs,
              newerOtherTenantByPhone,
            }
          );

          const winnerPhone = cleanPhoneVal(winner.whatsapp_number);
          const loserPhone = cleanPhoneVal(loser?.whatsapp_number);
          const validWinnerWa =
            winnerPhone && !isPhoneDisallowedForTenant(winnerPhone, uid, winnerTs)
              ? String(winner.whatsapp_number || '').trim()
              : '';
          const validLoserWa =
            loserPhone && !isPhoneDisallowedForTenant(loserPhone, uid, loserTs)
              ? String(loser?.whatsapp_number || '').trim()
              : '';
          const winnerClearedWa = winnerTs > loserTs && !winnerPhone && Boolean(loserPhone);
          const resolvedWa =
            validWinnerWa || (winnerClearedWa && isUnboundAt(loserPhone, loserTs) ? '' : validLoserWa);

          upsertStmt.run(
            existing?.id || c.id,
            uid,
            winner.bot_name || 'Custom MD Bot',
            winner.owner_name || 'Owner',
            winner.description || '',
            pickMediaField(winner.logo_url, loser?.logo_url),
            resolvedWa,
            winner.connection_method || 'cloud_companion',
            mergedConfigJson,
            String(winner.channel_url || '').trim() || String(loser?.channel_url || ''),
            String(winner.channel_jid || '').trim() || String(loser?.channel_jid || ''),
            String(winner.channel_name || '').trim() || String(loser?.channel_name || ''),
            winner.channel_forwarding_enabled ?? 1,
            winner.custom_slug,
            winner.wizard_completed ?? 0,
            existing?.created_at || c.created_at || now,
            Math.max(curTs, incTs || now)
          );
          restoredConfigUserIds.add(uid);
          restored++;
        }
      }

      if (Array.isArray(parsed.pages)) {
        const existingStmt = this.db.prepare('SELECT * FROM page_customizations WHERE user_id = ? LIMIT 1');
        const upsertStmt = this.db.prepare(
          `INSERT OR REPLACE INTO page_customizations (
            user_id, theme_mode, preset_name, primary_color, secondary_color, accent_color,
            background_style, font_family, button_style, button_label,
            page_title, page_heading, page_description, logo_url, wallpaper_url, show_channel_banner, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        );
        for (const p of parsed.pages) {
          if (!p?.user_id) continue;
          const existing = existingStmt.get(p.user_id) as unknown as TenantPageCustomization | undefined;
          const curTs = Number(existing?.updated_at || 0);
          const incTs = Number(p.updated_at || 0);
          const preferIncoming = !existing || incTs >= curTs;
          const winner = preferIncoming ? p : existing!;
          const loser = preferIncoming ? existing : p;
          upsertStmt.run(
            p.user_id,
            winner.theme_mode || 'dark',
            winner.preset_name || 'obsidian-emerald',
            winner.primary_color || '#10b981',
            winner.secondary_color || '#06b6d4',
            winner.accent_color || '#34d399',
            winner.background_style || 'obsidian',
            winner.font_family || 'Plus Jakarta Sans',
            winner.button_style || 'rounded',
            winner.button_label || 'Generate 8-Digit Pairing Code',
            winner.page_title || '',
            winner.page_heading || '',
            winner.page_description || '',
            pickMediaField(winner.logo_url, loser?.logo_url),
            pickMediaField(winner.wallpaper_url, loser?.wallpaper_url),
            winner.show_channel_banner ?? 1,
            Math.max(curTs, incTs || now)
          );
        }
      }

      if (Array.isArray(parsed.connections)) {
        const existingStmt = this.db.prepare('SELECT * FROM connection_records WHERE user_id = ? LIMIT 1');
        const upsertStmt = this.db.prepare(
          `INSERT OR REPLACE INTO connection_records (
            id, user_id, connection_status, provider_account_id, connected_phone, routed_node, last_error, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        );
        for (const cn of parsed.connections) {
          if (!cn?.id || !cn?.user_id) continue;
          const uid = String(cn.user_id);
          const existing = existingStmt.get(uid) as unknown as TenantConnectionRecord | undefined;
          const curTs = Number(existing?.updated_at || existing?.created_at || 0);
          const incTs = Number(cn.updated_at || cn.created_at || 0);
          if (existing && curTs > incTs && incTs > 0) {
            continue;
          }
          const incPhone = cleanPhoneVal(cn.connected_phone);
          const exPhone = cleanPhoneVal(existing?.connected_phone);
          const validIncPhone =
            incPhone && !isPhoneDisallowedForTenant(incPhone, uid, incTs) ? incPhone : '';
          const validExPhone =
            exPhone && !isPhoneDisallowedForTenant(exPhone, uid, curTs) ? exPhone : '';
          const incClearedPhone = incTs > curTs && !incPhone && Boolean(exPhone);
          const resolvedConnPhone =
            validIncPhone || (incClearedPhone && isUnboundAt(exPhone, curTs) ? '' : validExPhone);
          const resolvedStatus = resolvedConnPhone
            ? cn.connection_status || 'disconnected'
            : 'disconnected';

          upsertStmt.run(
            existing?.id || cn.id,
            uid,
            resolvedStatus,
            cn.provider_account_id || '',
            resolvedConnPhone,
            cn.routed_node || '',
            cn.last_error || '',
            existing?.created_at || cn.created_at || now,
            Math.max(curTs, incTs || now)
          );
        }
      }

      // Scrub any existing DB rows whose phone is covered by a newer unboundPhone tombstone
      if (this.unboundPhoneMap.size > 0) {
        const dbConfigs = this.db
          .prepare('SELECT user_id, whatsapp_number, whatsapp_config_json, created_at, updated_at FROM bot_configurations')
          .all() as unknown as Array<{
          user_id: string;
          whatsapp_number?: string;
          whatsapp_config_json?: string;
          created_at?: number;
          updated_at?: number;
        }>;
        for (const row of dbConfigs) {
          const rowTs = Number(row.updated_at || row.created_at || 0);
          let nextWa = String(row.whatsapp_number || '');
          let modified = false;
          const cleanWa = cleanPhoneVal(nextWa);
          if (cleanWa && isUnboundAt(cleanWa, rowTs)) {
            nextWa = '';
            modified = true;
          }
          const scrubbedJson = mergePairedPhonesIntoConfigJson(row.whatsapp_config_json, null, false, {
            unboundMap: this.unboundPhoneMap,
            localFallbackTs: rowTs,
          });
          if (scrubbedJson !== (row.whatsapp_config_json || '{}')) {
            modified = true;
          }
          if (modified) {
            this.db
              .prepare(
                'UPDATE bot_configurations SET whatsapp_number = ?, whatsapp_config_json = ? WHERE user_id = ?'
              )
              .run(nextWa, scrubbedJson, row.user_id);
          }
        }

        const dbConns = this.db
          .prepare('SELECT user_id, connected_phone, created_at, updated_at FROM connection_records')
          .all() as unknown as Array<{
          user_id: string;
          connected_phone?: string;
          created_at?: number;
          updated_at?: number;
        }>;
        for (const conn of dbConns) {
          const cPhone = cleanPhoneVal(conn.connected_phone);
          const cTs = Number(conn.updated_at || conn.created_at || 0);
          if (cPhone && isUnboundAt(cPhone, cTs)) {
            this.db
              .prepare("UPDATE connection_records SET connected_phone = '', connection_status = 'disconnected' WHERE user_id = ?")
              .run(conn.user_id);
          }
        }
      }

      if (Array.isArray(parsed.sessions)) {
        const sessionStmt = this.db.prepare(
          `INSERT OR IGNORE INTO tenant_sessions (
            token, user_id, expires_at, ip_address, created_at
          ) VALUES (?, ?, ?, ?, ?)`
        );
        for (const s of parsed.sessions) {
          if (!s?.token || !s?.user_id) continue;
          const exp = Number(s.expires_at || 0);
          if (!Number.isFinite(exp) || exp <= now) continue;
          sessionStmt.run(
            String(s.token),
            String(s.user_id),
            exp,
            s.ip_address || null,
            Number(s.created_at || now)
          );
        }
      }

      this.db.exec('COMMIT');
    } catch (err) {
      try {
        this.db.exec('ROLLBACK');
      } catch {}
      throw err;
    }

    // Evict stale RAM externalPhoneBrands that are now covered by an unbind tombstone
    // or superseded by an updated DB bot_configuration (so Workers always pick up fresh Creator edits!)
    for (const [extPhone, extBrand] of Array.from(this.externalPhoneBrands.entries())) {
      const extTs = this.externalPhoneBrandTimestamps.get(extPhone) || 0;
      if (this.isPhoneUnboundSince(extPhone, extTs)) {
        this.externalPhoneBrands.delete(extPhone);
        this.externalPhoneBrandTimestamps.delete(extPhone);
      } else if (extBrand?.userId && restoredConfigUserIds.has(extBrand.userId)) {
        const freshBrand = this.getRuntimeBrandByUserId(extBrand.userId);
        if (freshBrand) {
          this.externalPhoneBrands.set(extPhone, freshBrand);
        }
      }
    }

    if (restored > 0) {
      this.explicitlyClearedAllTenants = false;
    }
    this.cacheBuilt = false;
    this.phoneToTenantCache.clear();
    if (Array.isArray(parsed.configs)) {
      for (const c of parsed.configs) {
        if (c?.user_id) {
          this.syncTenantBehaviorToSessionPrefs(c.user_id, { preserveExistingUserPrefs: true });
        }
      }
    }
    return restored;
  }
}

export const tenantPlatform = new TenantPlatformService();

let tenantSnapshotSyncPending = false;
let tenantSnapshotDirty = false;

export function markTenantSnapshotClean(): void {
  tenantSnapshotDirty = false;
  tenantSnapshotSyncPending = false;
}

export function flushTenantSnapshotToDbNow(force = false): void {
  const wasPending = tenantSnapshotSyncPending;
  const wasDirty = tenantSnapshotDirty;
  tenantSnapshotSyncPending = false;
  try {
    if (!force && !wasPending && !wasDirty) {
      const existingRaw = botDb.getSetting(MULTI_TENANT_SNAPSHOT_SETTING_KEY);
      if (existingRaw && existingRaw.length > 2) {
        return;
      }
      if (tenantPlatform.getTenantUserCount() === 0 && !tenantPlatform.didExplicitlyClearAllTenants()) {
        return;
      }
    }

    const snap = tenantPlatform.exportPlatformSnapshotJson();
    const exportedUserCount = countTenantUsersInSnapshot(snap);

    if (exportedUserCount === 0 && !tenantPlatform.didExplicitlyClearAllTenants()) {
      const existingRaw = botDb.getSetting(MULTI_TENANT_SNAPSHOT_SETTING_KEY);
      if (countTenantUsersInSnapshot(existingRaw) > 0) {
        // Never let an empty/unhydrated container overwrite populated Bot Creator records in bot_settings!
        // Merge any new unboundPhones tombstones from `snap` into `existingRaw`, then hydrate local SQLite.
        const mergedWithTombstones = mergeTenantPlatformSnapshotJson(existingRaw, snap, {
          allowDeletion: false,
        });
        if (mergedWithTombstones !== existingRaw) {
          botDb.updateSetting(MULTI_TENANT_SNAPSHOT_SETTING_KEY, mergedWithTombstones);
        }
        tenantPlatform.restorePlatformSnapshotJson(mergedWithTombstones);
        tenantSnapshotDirty = false;
        return;
      }
      if (hasTenantRecordsInSnapshot(snap)) {
        // Compacted worker snapshot or Main-Site unbind tombstones — merge safely without wiping prior configs
        const merged = existingRaw
          ? mergeTenantPlatformSnapshotJson(existingRaw, snap, { allowDeletion: false })
          : snap;
        botDb.updateSetting(MULTI_TENANT_SNAPSHOT_SETTING_KEY, merged);
        tenantSnapshotDirty = false;
        return;
      }
      // When genuinely empty on a fresh container boot, do NOT stamp Date.now() in bot_settings_timestamps_v1
      // so a subsequent Cloud Vault restore is never rejected as "older than local"!
      botDb.updateSetting(MULTI_TENANT_SNAPSHOT_SETTING_KEY, snap, { skipTimestamp: true });
      tenantSnapshotDirty = false;
      return;
    }

    botDb.updateSetting(MULTI_TENANT_SNAPSHOT_SETTING_KEY, snap);
    tenantSnapshotDirty = false;
  } catch {}
}

// Wire automatic Cloud Vault & Cluster sync persistence for tenant accounts & configurations
try {
  const existingSnapshot = botDb.getSetting(MULTI_TENANT_SNAPSHOT_SETTING_KEY);
  if (existingSnapshot && hasTenantRecordsInSnapshot(existingSnapshot)) {
    tenantPlatform.restorePlatformSnapshotJson(existingSnapshot);
  }
  botDb.setOnTenantSnapshotRestored((json) => {
    tenantPlatform.restorePlatformSnapshotJson(json);
    tenantSnapshotDirty = false;
  });
  tenantPlatform.setOnMutate(() => {
    tenantSnapshotDirty = true;
    if (tenantSnapshotSyncPending) return;
    tenantSnapshotSyncPending = true;
    // Defer full-table JSON snapshot export off the HTTP hot path so signup/login/saves reply in <30ms
    setImmediate(() => {
      if (!tenantSnapshotSyncPending) return;
      flushTenantSnapshotToDbNow();
    });
  });
} catch {}

// ==========================================
// 3. EXPRESS ROUTER (/api/tenants/*)
// ==========================================

const authRateLimitMap = new Map<string, { count: number; resetAt: number }>();

function checkTenantRateLimit(ip: string, limit = 25, windowMs = 60_000): boolean {
  const now = Date.now();
  const entry = authRateLimitMap.get(ip);
  if (!entry || now > entry.resetAt) {
    authRateLimitMap.set(ip, { count: 1, resetAt: now + windowMs });
    return true;
  }
  entry.count += 1;
  return entry.count <= limit;
}

function extractTenantBearerToken(req: Request): string {
  const authHeader = req.headers.authorization || '';
  if (authHeader.startsWith('Bearer ')) {
    return authHeader.slice(7).trim();
  }
  const headerToken = req.headers['x-tenant-token'];
  if (typeof headerToken === 'string') {
    return headerToken.trim();
  }
  return '';
}

export interface TenantAuthedRequest extends Request {
  tenantUser?: Omit<TenantUserRecord, 'password_hash'>;
  tenantToken?: string;
}

export function requireTenantAuth(req: TenantAuthedRequest, res: Response, next: NextFunction) {
  const token = extractTenantBearerToken(req);
  const user = tenantPlatform.verifySessionToken(token);
  if (!user) {
    return res.status(401).json({
      success: false,
      message: 'Authentication required. Please log in to your creator account.',
      error: 'Authentication required. Please log in to your creator account.',
    });
  }
  req.tenantUser = user;
  req.tenantToken = token;
  next();
}

export interface TenantRouterDependencies {
  syncClusterState: (options?: { skipFullCloudVault?: boolean }) => void;
  waitForBootstrap?: (timeoutMs?: number) => Promise<void>;
  isPhoneLiveOnDifferentBrand?: (phone: string, targetUserId: string) => boolean;
  pairWhatsAppPhone: (params: {
    phone: string;
    customCode?: string;
    companionMode?: 'android' | 'smb_android';
    tenantBrand?: TenantRuntimeBrand | null;
    deferBindingUntilConnect?: boolean;
  }) => Promise<{
    pairingCode: string;
    formattedCode: string;
    phone: string;
    node: string;
    routedNodeId: string;
  }>;
  checkPhoneLiveStatus: (phone: string) => Promise<{
    connected: boolean;
    serverName?: string;
  }>;
  getPhoneSessionDetails?: (phone: string) => {
    connected?: boolean;
    connectionStatus?: string;
    serverName?: string;
    processedMessagesCount?: number;
    executedCommandsCount?: number;
    lastActivityAt?: number | null;
    connectedAt?: number | null;
  } | null;
  disconnectPhoneSession: (phone: string) => Promise<void>;
  reconnectPhoneSession: (phone: string) => Promise<void>;
  requestTenantQrSession?: (params: {
    userId: string;
    slug: string;
    companionMode?: 'android' | 'smb_android';
    tenantBrand?: TenantRuntimeBrand | null;
  }) => Promise<{
    qr: string;
    expiresIn: number;
    companionMode: 'android' | 'smb_android' | 'chrome';
    node: string;
    routedNodeId: string;
  }>;
  fetchChannelPreview: (channelUrl: string) => Promise<{
    name: string;
    subscribers: string | null;
    description: string;
    imageUrl: string | null;
    inviteCode: string;
    resolvedJid?: string;
  }>;
}

export function createTenantRouter(deps: TenantRouterDependencies): Router {
  const router = Router();

  const resolveBotConfigBySlugWithBootWait = async (slug: string) => {
    const clean = String(slug || '').trim().toLowerCase();
    if (!clean) return undefined;
    let cfg = tenantPlatform.getBotConfigBySlug(clean);
    if (!cfg && deps.waitForBootstrap) {
      try {
        await deps.waitForBootstrap(7000);
      } catch {}
      cfg = tenantPlatform.getBotConfigBySlug(clean);
    }
    return cfg;
  };

  // Serve creator logo on demand so /api/admin/tenants never serializes multi-MB base64 blobs in JSON
  router.get('/logo/:userId', (req: Request, res: Response) => {
    const userId = String(req.params.userId || '').trim();
    if (!userId) return res.status(404).end();
    const raw = tenantPlatform.resolveTenantLogoDataUrl(`tenant-logo://${userId}`);
    if (!raw) return res.status(404).end();
    if (raw.startsWith('data:')) {
      const match = /^data:([^;]+);base64,(.+)$/s.exec(raw);
      if (!match) return res.status(404).end();
      const mime = match[1] || 'image/png';
      const buf = Buffer.from(match[2], 'base64');
      res.setHeader('Content-Type', mime);
      res.setHeader('Cache-Control', 'public, max-age=3600');
      return res.send(buf);
    }
    if (raw.startsWith('http://') || raw.startsWith('https://') || raw.startsWith('/')) {
      return res.redirect(302, raw);
    }
    return res.status(404).end();
  });

  const buildPairedDevicesList = async (
    userId: string,
    liveStatusCache?: Map<string, { connected: boolean; serverName?: string }>
  ): Promise<TenantPairedDeviceDetail[]> => {
    const cfg = tenantPlatform.getBotConfigByUserId(userId);
    const conn = tenantPlatform.getConnectionRecord(userId);
    const ownerPhone = String(cfg?.whatsapp_number || '').replace(/\D/g, '');
    const phones = tenantPlatform.getTenantPairedPhones(userId);
    if (phones.length === 0) return [];

    // Probe all paired phones in parallel (deduplicating against liveStatusCache)
    return Promise.all(
      phones.map(async (phone) => {
        let connected = false;
        let serverName = conn.routed_node || 'Server 1';
        try {
          let live = liveStatusCache?.get(phone);
          if (!live) {
            live = await deps.checkPhoneLiveStatus(phone);
            liveStatusCache?.set(phone, live);
          }
          connected = Boolean(live.connected);
          if (live.serverName) serverName = live.serverName;
        } catch {}
        const detail = deps.getPhoneSessionDetails ? deps.getPhoneSessionDetails(phone) : null;
        if (detail?.connected !== undefined) {
          connected = connected || Boolean(detail.connected);
        }
        if (detail?.serverName) {
          serverName = detail.serverName;
        }
        return {
          phoneNumber: phone,
          isOwnerPhone: Boolean(ownerPhone && phone === ownerPhone),
          connected,
          connectionStatus: connected ? 'connected' : detail?.connectionStatus || 'standby',
          routedNode: serverName,
          processedMessagesCount: Number(detail?.processedMessagesCount || 0),
          executedCommandsCount: Number(detail?.executedCommandsCount || 0),
          lastActivityAt: detail?.lastActivityAt ?? null,
          connectedAt: detail?.connectedAt ?? null,
        };
      })
    );
  };

  const buildTenantBundle = async (userId: string, options?: { skipLiveProbe?: boolean }) => {
    const user = tenantPlatform.getUserById(userId);
    const botConfig = tenantPlatform.getBotConfigByUserId(userId);
    const pageCustomization = tenantPlatform.getPageCustomization(userId);
    let connection = tenantPlatform.getConnectionRecord(userId);
    const liveStatusCache = new Map<string, { connected: boolean; serverName?: string }>();

    const targetPhone = connection.connected_phone || botConfig?.whatsapp_number || '';
    if (targetPhone && !options?.skipLiveProbe) {
      try {
        const live = await deps.checkPhoneLiveStatus(targetPhone);
        liveStatusCache.set(targetPhone, live);
        if (live.connected && connection.connection_status !== 'connected') {
          connection = tenantPlatform.updateConnectionRecord(userId, {
            connection_status: 'connected',
            connected_phone: targetPhone,
            routed_node: live.serverName || connection.routed_node || 'Server 1',
            last_error: '',
          });
        } else if (!live.connected && connection.connection_status === 'connected') {
          connection = tenantPlatform.updateConnectionRecord(userId, {
            connection_status: 'disconnected',
          });
        }
      } catch {}
    }

    const normalizedCustomization = {
      ...pageCustomization,
      preset_key: pageCustomization.preset_name,
      custom_logo_url: pageCustomization.logo_url,
      wallpaper_url: pageCustomization.wallpaper_url || '',
    };

    const botControls = tenantPlatform.getTenantBotControls(userId);
    const pairedDevices = options?.skipLiveProbe
      ? []
      : await buildPairedDevicesList(userId, liveStatusCache);

    return {
      user,
      botConfig: botConfig
        ? {
            ...botConfig,
            custom_pairing_code: extractTenantCustomPairingCode(botConfig.whatsapp_config_json),
            behavior: botControls.behavior,
            templates: botControls.templates,
            autoReplyRules: botControls.autoReplyRules,
            plan: botControls.plan,
          }
        : botConfig,
      botControls,
      pairedDevices,
      pageCustomization: normalizedCustomization,
      customization: normalizedCustomization,
      connection,
      connectionRecord: connection,
      presets: TENANT_THEME_PRESETS,
    };
  };

  // --- Auth Endpoints ---

  router.post('/auth/signup', async (req: Request, res: Response) => {
    const ip = (req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim() || req.ip || '127.0.0.1';
    if (!checkTenantRateLimit(ip, 15, 60_000)) {
      return res.status(429).json({
        success: false,
        message: 'Too many registration attempts. Please wait a minute and try again.',
        error: 'Too many registration attempts. Please wait a minute and try again.',
      });
    }
    try {
      const { username, email, password, confirmPassword } = req.body || {};
      if (confirmPassword !== undefined && password !== confirmPassword) {
        return res.status(400).json({
          success: false,
          message: 'Password and confirmation password do not match.',
          error: 'Password and confirmation password do not match.',
        });
      }
      const { token, user } = await tenantPlatform.registerUserAsync({
        username,
        email,
        password,
      });
      setImmediate(() => {
        try {
          deps.syncClusterState();
        } catch {}
      });
      const bundle = await buildTenantBundle(user.id, { skipLiveProbe: true });
      return res.status(201).json({
        success: true,
        token,
        data: {
          ...bundle,
          token,
          bundle,
        },
      });
    } catch (err: any) {
      return res.status(400).json({
        success: false,
        message: err?.message || 'Registration failed.',
        error: err?.message || 'Registration failed.',
      });
    }
  });

  router.post('/auth/login', async (req: Request, res: Response) => {
    const ip = (req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim() || req.ip || '127.0.0.1';
    if (!checkTenantRateLimit(ip, 20, 60_000)) {
      return res.status(429).json({
        success: false,
        message: 'Too many login attempts. Please wait a minute and try again.',
        error: 'Too many login attempts. Please wait a minute and try again.',
      });
    }
    try {
      if (tenantPlatform.getTenantUserCount() === 0 && deps.waitForBootstrap) {
        try {
          await deps.waitForBootstrap(7000);
        } catch {}
      }
      const { identifier, email, username, password } = req.body || {};
      const loginId = identifier || email || username || '';
      const { token, user } = await tenantPlatform.loginUserAsync({ identifier: loginId, password, ip });
      const bundle = await buildTenantBundle(user.id, { skipLiveProbe: true });
      return res.json({
        success: true,
        token,
        data: {
          ...bundle,
          token,
          bundle,
        },
      });
    } catch (err: any) {
      return res.status(401).json({
        success: false,
        message: err?.message || 'Invalid credentials.',
        error: err?.message || 'Invalid credentials.',
      });
    }
  });

  router.post('/auth/forgot-password', (req: Request, res: Response) => {
    const ip = (req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim() || req.ip || '127.0.0.1';
    if (!checkTenantRateLimit(ip, 10, 60_000)) {
      return res.status(429).json({
        success: false,
        message: 'Too many reset requests. Please try again shortly.',
        error: 'Too many reset requests. Please try again shortly.',
      });
    }
    try {
      const { identifier, email } = req.body || {};
      const result = tenantPlatform.requestPasswordReset(identifier || email || '');
      deps.syncClusterState();
      return res.json({
        success: true,
        message: 'Verification code generated for your account.',
        data: {
          email: result.email,
          verificationCode: result.resetCode,
        },
      });
    } catch (err: any) {
      return res.status(400).json({
        success: false,
        message: err?.message || 'Failed to initiate password reset.',
        error: err?.message || 'Failed to initiate password reset.',
      });
    }
  });

  router.post('/auth/reset-password', (req: Request, res: Response) => {
    try {
      const { identifier, email, resetCode, code, newPassword, confirmPassword } = req.body || {};
      if (confirmPassword !== undefined && String(newPassword || '') !== String(confirmPassword || '')) {
        return res.status(400).json({
          success: false,
          message: 'New password and confirmation password do not match.',
          error: 'New password and confirmation password do not match.',
        });
      }
      tenantPlatform.confirmPasswordReset({
        identifier: identifier || email || '',
        resetCode: String(resetCode || code || ''),
        newPassword: String(newPassword || ''),
      });
      deps.syncClusterState();
      return res.json({
        success: true,
        message: 'Your password has been reset. You can now sign in.',
      });
    } catch (err: any) {
      return res.status(400).json({
        success: false,
        message: err?.message || 'Password reset failed.',
        error: err?.message || 'Password reset failed.',
      });
    }
  });

  router.post('/auth/logout', requireTenantAuth, (req: TenantAuthedRequest, res: Response) => {
    tenantPlatform.revokeSession(req.tenantToken);
    return res.json({ success: true, message: 'Logged out successfully.' });
  });

  router.get(['/me', '/auth/me'], requireTenantAuth, async (req: TenantAuthedRequest, res: Response) => {
    try {
      const bundle = await buildTenantBundle(req.tenantUser!.id);
      return res.json({ success: true, data: bundle });
    } catch (err: any) {
      return res.status(500).json({
        success: false,
        message: err?.message || 'Failed to load tenant profile.',
        error: err?.message || 'Failed to load tenant profile.',
      });
    }
  });

  const resolveOptionalChannelFields = async (
    userId: string,
    rawChannelUrl: unknown,
    rawChannelJid: unknown,
    rawChannelName: unknown
  ): Promise<{ channel_jid?: string; channel_name?: string }> => {
    if (rawChannelUrl === undefined) {
      return {
        ...(rawChannelJid !== undefined ? { channel_jid: String(rawChannelJid || '') } : {}),
        ...(rawChannelName !== undefined ? { channel_name: String(rawChannelName || '') } : {}),
      };
    }
    const chVal = validateWhatsAppChannelUrl(String(rawChannelUrl || ''));
    if (!chVal.valid) {
      return {
        ...(rawChannelJid !== undefined ? { channel_jid: String(rawChannelJid || '') } : {}),
        ...(rawChannelName !== undefined ? { channel_name: String(rawChannelName || '') } : {}),
      };
    }
    if (!chVal.normalizedUrl) {
      return {
        channel_jid: rawChannelJid !== undefined ? String(rawChannelJid || '') : '',
        channel_name: rawChannelName !== undefined ? String(rawChannelName || '') : '',
      };
    }
    let resolvedJid = rawChannelJid !== undefined ? String(rawChannelJid || '').trim() : '';
    let resolvedName = rawChannelName !== undefined ? String(rawChannelName || '').trim() : '';
    const existingCfg = tenantPlatform.getBotConfigByUserId(userId);
    const sameUrl = existingCfg?.channel_url === chVal.normalizedUrl;
    if (!resolvedJid && sameUrl && existingCfg?.channel_jid) {
      resolvedJid = existingCfg.channel_jid;
    }
    if (!resolvedName && sameUrl && existingCfg?.channel_name) {
      resolvedName = existingCfg.channel_name;
    }
    if (!sameUrl && rawChannelJid === undefined) {
      resolvedJid = '';
    }
    if (!resolvedJid || !resolvedName) {
      try {
        const preview = await Promise.race([
          deps.fetchChannelPreview(chVal.normalizedUrl),
          new Promise<null>((resolve) => setTimeout(() => resolve(null), 2500)),
        ]);
        if (preview) {
          if (!resolvedJid && preview.resolvedJid && preview.resolvedJid.endsWith('@newsletter')) {
            resolvedJid = preview.resolvedJid;
          }
          if (!resolvedName && preview.name) {
            resolvedName = preview.name;
          }
        }
      } catch {}
    }
    return {
      ...(resolvedJid ? { channel_jid: resolvedJid } : !sameUrl ? { channel_jid: '' } : {}),
      ...(resolvedName ? { channel_name: resolvedName } : !sameUrl ? { channel_name: '' } : {}),
    };
  };

  // --- 5-Step Wizard & Bot Configuration ---

  router.post('/wizard/complete', requireTenantAuth, async (req: TenantAuthedRequest, res: Response) => {
    try {
      const userId = req.tenantUser!.id;
      const body = req.body || {};
      const rawChannelUrl = body.channelUrl ?? body.channel_url;
      const rawChannelJid = body.channelJid ?? body.channel_jid;
      const rawChannelName = body.channelName ?? body.channel_name;
      const existingCfg = tenantPlatform.getBotConfigByUserId(userId);
      const chVal = rawChannelUrl !== undefined ? validateWhatsAppChannelUrl(String(rawChannelUrl || '')) : null;
      const normalizedChannelUrl = chVal?.valid ? chVal.normalizedUrl : '';
      const sameUrl = Boolean(normalizedChannelUrl && existingCfg?.channel_url === normalizedChannelUrl);
      const immediateChannelJid =
        (rawChannelJid !== undefined ? String(rawChannelJid || '').trim() : '') ||
        (sameUrl ? existingCfg?.channel_jid || '' : '');
      const immediateChannelName =
        (rawChannelName !== undefined ? String(rawChannelName || '').trim() : '') ||
        (sameUrl ? existingCfg?.channel_name || '' : '');

      const updatedConfig = tenantPlatform.upsertBotConfiguration(userId, {
        bot_name: body.botName ?? body.bot_name,
        owner_name: body.ownerName ?? body.owner_name,
        description: body.description,
        custom_slug: body.customSlug ?? body.custom_slug,
        whatsapp_number: body.whatsappNumber ?? body.whatsapp_number,
        connection_method: body.connectionMethod ?? body.connection_method,
        logo_url: body.logoUrl ?? body.logo_url,
        channel_url: rawChannelUrl,
        ...(immediateChannelJid ? { channel_jid: immediateChannelJid } : rawChannelUrl !== undefined && !sameUrl ? { channel_jid: '' } : {}),
        ...(immediateChannelName ? { channel_name: immediateChannelName } : rawChannelUrl !== undefined && !sameUrl ? { channel_name: '' } : {}),
        channel_forwarding_enabled:
          body.channelForwardingEnabled ?? body.channel_forwarding_enabled ?? true,
        custom_pairing_code: body.customPairingCode ?? body.custom_pairing_code,
        wizard_completed: true,
      });

      // Resolve optional WhatsApp Channel JID/name in the background so bot creation returns in <30ms
      if (normalizedChannelUrl && (!immediateChannelJid || !immediateChannelName)) {
        void resolveOptionalChannelFields(userId, normalizedChannelUrl, immediateChannelJid || undefined, immediateChannelName || undefined)
          .then((resolved) => {
            if (resolved.channel_jid || resolved.channel_name) {
              tenantPlatform.updateResolvedChannelMeta(userId, {
                channelJid: resolved.channel_jid,
                channelName: resolved.channel_name,
              });
              deps.syncClusterState();
            }
          })
          .catch(() => {});
      }

      if (updatedConfig.whatsapp_number) {
        tenantPlatform.updateConnectionRecord(userId, {
          connected_phone: updatedConfig.whatsapp_number,
        });
      }

      const rawPresetKey = String(body.presetKey || body.preset_name || '').trim();
      if (rawPresetKey) {
        const normalizedKey = rawPresetKey === 'vercel-mono' ? 'vercel-monochrome' : rawPresetKey;
        const selectedPreset = TENANT_THEME_PRESETS.find((p) => p.id === normalizedKey);
        if (selectedPreset) {
          tenantPlatform.updatePageCustomization(userId, {
            preset_name: selectedPreset.id,
            theme_mode: selectedPreset.theme_mode,
            primary_color: selectedPreset.primary_color,
            secondary_color: selectedPreset.secondary_color,
            accent_color: selectedPreset.accent_color,
            background_style: selectedPreset.background_style,
            font_family: selectedPreset.font_family,
            button_style: selectedPreset.button_style,
          });
        }
      }

      deps.syncClusterState();
      const bundle = await buildTenantBundle(userId, { skipLiveProbe: true });
      const slug = updatedConfig.custom_slug;
      return res.json({
        success: true,
        message: 'Your Bot Configuration Is Ready!',
        data: {
          ...bundle,
          bundle,
          links: {
            publicPairPath: `/pair/${slug}`,
            dashboardPath: '/dashboard',
          },
        },
      });
    } catch (err: any) {
      return res.status(400).json({
        success: false,
        message: err?.message || 'Failed to save bot configuration.',
        error: err?.message || 'Failed to save bot configuration.',
      });
    }
  });

  router.put(['/bot-config', '/bot-settings', '/channel-settings'], requireTenantAuth, async (req: TenantAuthedRequest, res: Response) => {
    try {
      const userId = req.tenantUser!.id;
      const body = req.body || {};
      const resolvedChannel = await resolveOptionalChannelFields(
        userId,
        body.channelUrl ?? body.channel_url,
        body.channelJid ?? body.channel_jid,
        body.channelName ?? body.channel_name
      );
      tenantPlatform.upsertBotConfiguration(userId, {
        bot_name: body.botName ?? body.bot_name,
        owner_name: body.ownerName ?? body.owner_name,
        description: body.description,
        custom_slug: body.customSlug ?? body.custom_slug,
        whatsapp_number: body.whatsappNumber ?? body.whatsapp_number,
        connection_method: body.connectionMethod ?? body.connectionMode ?? body.connection_method,
        logo_url: body.logoUrl ?? body.logo_url,
        channel_url: body.channelUrl ?? body.channel_url,
        channel_jid: resolvedChannel.channel_jid,
        channel_name: resolvedChannel.channel_name,
        channel_forwarding_enabled:
          body.channelForwardingEnabled ?? body.channel_forwarding_enabled,
        custom_pairing_code: body.customPairingCode ?? body.custom_pairing_code,
        wizard_completed: body.wizardCompleted ?? body.wizard_completed,
      });
      deps.syncClusterState();
      const bundle = await buildTenantBundle(userId, { skipLiveProbe: true });
      return res.json({
        success: true,
        message: 'Bot configuration updated.',
        data: bundle,
      });
    } catch (err: any) {
      return res.status(400).json({
        success: false,
        message: err?.message || 'Failed to update bot configuration.',
        error: err?.message || 'Failed to update bot configuration.',
      });
    }
  });

  // --- Logo Upload & Removal ---

  router.post('/logo', requireTenantAuth, async (req: TenantAuthedRequest, res: Response) => {
    try {
      const userId = req.tenantUser!.id;
      const { dataUrl } = req.body || {};
      const check = validateAndDecodeLogoUpload(dataUrl);
      if (!check.valid || !check.buffer || !check.dataUrl) {
        const msg = check.error || 'Invalid image upload.';
        return res.status(400).json({
          success: false,
          message: msg,
          error: msg,
        });
      }

      // Persist file to /data/uploads for local static serving AND store compact dataUrl if <350KB
      const uploadsDir = path.resolve(process.cwd(), 'data', 'uploads');
      fs.mkdirSync(uploadsDir, { recursive: true });
      const fileName = `tenant_${userId.replace(/[^a-zA-Z0-9_-]/g, '')}_${Date.now()}.${check.extension}`;
      const filePath = path.join(uploadsDir, fileName);
      fs.writeFileSync(filePath, check.buffer);

      const finalLogoUrl = check.buffer.length <= 350 * 1024 ? check.dataUrl : `/uploads/${fileName}`;
      tenantPlatform.upsertBotConfiguration(userId, { logo_url: finalLogoUrl });
      tenantPlatform.updatePageCustomization(userId, { logo_url: finalLogoUrl });
      deps.syncClusterState();

      const bundle = await buildTenantBundle(userId, { skipLiveProbe: true });
      return res.json({
        success: true,
        logoUrl: finalLogoUrl,
        data: bundle,
      });
    } catch (err: any) {
      const msg = err?.message || 'Logo upload failed.';
      return res.status(400).json({
        success: false,
        message: msg,
        error: msg,
      });
    }
  });

  router.delete('/logo', requireTenantAuth, async (req: TenantAuthedRequest, res: Response) => {
    try {
      const userId = req.tenantUser!.id;
      tenantPlatform.upsertBotConfiguration(userId, { logo_url: '' });
      tenantPlatform.updatePageCustomization(userId, { logo_url: '' });
      deps.syncClusterState();
      const bundle = await buildTenantBundle(userId, { skipLiveProbe: true });
      return res.json({
        success: true,
        message: 'Bot logo removed.',
        data: bundle,
      });
    } catch (err: any) {
      const msg = err?.message || 'Failed to remove logo.';
      return res.status(400).json({
        success: false,
        message: msg,
        error: msg,
      });
    }
  });

  // --- WhatsApp Channel Validation & Preview ---

  router.post('/validate-channel', requireTenantAuth, async (req: TenantAuthedRequest, res: Response) => {
    try {
      const { channelUrl } = req.body || {};
      const val = validateWhatsAppChannelUrl(channelUrl);
      if (!val.valid) {
        return res.status(400).json({
          success: false,
          message: val.error,
          error: val.error,
        });
      }
      if (!val.normalizedUrl) {
        return res.json({
          success: true,
          data: {
            valid: true,
            normalizedUrl: '',
            inviteCode: '',
            name: '',
            subscribers: null,
            description: '',
            imageUrl: null,
            resolvedJid: '',
          },
        });
      }

      const preview = await deps.fetchChannelPreview(val.normalizedUrl);
      return res.json({
        success: true,
        data: {
          valid: true,
          normalizedUrl: val.normalizedUrl,
          inviteCode: val.inviteCode,
          name: preview.name || 'Verified WhatsApp Channel',
          subscribers: preview.subscribers,
          description: preview.description || '',
          imageUrl: preview.imageUrl,
          resolvedJid: preview.resolvedJid || '',
        },
      });
    } catch (err: any) {
      const msg = err?.message || 'Could not validate WhatsApp Channel link.';
      return res.status(400).json({
        success: false,
        message: msg,
        error: msg,
      });
    }
  });

  // --- Pairing Website Customization ---

  router.put(['/page-customization', '/customization'], requireTenantAuth, async (req: TenantAuthedRequest, res: Response) => {
    try {
      const userId = req.tenantUser!.id;
      const b = req.body || {};
      tenantPlatform.updatePageCustomization(userId, {
        theme_mode: b.themeMode ?? b.theme_mode,
        preset_name: b.presetKey ?? b.presetName ?? b.preset_name,
        primary_color: b.primaryColor ?? b.primary_color,
        secondary_color: b.secondaryColor ?? b.secondary_color,
        accent_color: b.accentColor ?? b.accent_color,
        background_style: b.backgroundStyle ?? b.background_style,
        font_family: b.fontFamily ?? b.font_family,
        button_style: b.buttonStyle ?? b.button_style,
        button_label: b.buttonLabel ?? b.button_label,
        page_title: b.pageTitle ?? b.page_title,
        page_heading: b.pageHeading ?? b.page_heading,
        page_description: b.pageDescription ?? b.page_description,
        logo_url: b.customLogoUrl ?? b.logoUrl ?? b.logo_url,
        wallpaper_url: b.wallpaperUrl ?? b.wallpaper_url ?? b.backgroundImageUrl,
        show_channel_banner: b.showChannelBanner ?? b.show_channel_banner,
      });
      deps.syncClusterState();
      const bundle = await buildTenantBundle(userId, { skipLiveProbe: true });
      return res.json({
        success: true,
        message: 'Pairing page customization saved.',
        data: bundle,
      });
    } catch (err: any) {
      return res.status(400).json({
        success: false,
        message: err?.message || 'Failed to save page customization.',
        error: err?.message || 'Failed to save page customization.',
      });
    }
  });

  // --- Per-Bot Behavior, Prefix, Templates & No-Code Auto-Replies ---

  router.get('/bot-controls', requireTenantAuth, async (req: TenantAuthedRequest, res: Response) => {
    try {
      const userId = req.tenantUser!.id;
      const controls = tenantPlatform.getTenantBotControls(userId);
      const devices = await buildPairedDevicesList(userId);
      return res.json({
        success: true,
        data: {
          ...controls,
          pairedDevices: devices,
        },
      });
    } catch (err: any) {
      return res.status(500).json({
        success: false,
        message: err?.message || 'Failed to load bot controls.',
        error: err?.message || 'Failed to load bot controls.',
      });
    }
  });

  router.put('/bot-controls', requireTenantAuth, async (req: TenantAuthedRequest, res: Response) => {
    try {
      const userId = req.tenantUser!.id;
      const b = req.body || {};
      tenantPlatform.updateTenantBotControls(userId, {
        ...(b.behavior !== undefined ? { behavior: b.behavior } : {}),
        ...(b.templates !== undefined ? { templates: b.templates } : {}),
        ...(b.autoReplyRules !== undefined ? { autoReplyRules: b.autoReplyRules } : {}),
      });
      deps.syncClusterState();
      const bundle = await buildTenantBundle(userId);
      return res.json({
        success: true,
        message: 'Bot controls, templates, and behavior settings saved.',
        data: bundle,
      });
    } catch (err: any) {
      return res.status(400).json({
        success: false,
        message: err?.message || 'Failed to save bot controls.',
        error: err?.message || 'Failed to save bot controls.',
      });
    }
  });

  router.post('/auto-replies', requireTenantAuth, async (req: TenantAuthedRequest, res: Response) => {
    try {
      const userId = req.tenantUser!.id;
      const b = req.body || {};
      tenantPlatform.addOrUpdateAutoReplyRule(userId, {
        id: b.id,
        trigger: String(b.trigger || ''),
        response: String(b.response || ''),
        matchMode: b.matchMode === 'exact' ? 'exact' : 'contains',
        enabled: b.enabled !== false,
      });
      deps.syncClusterState();
      const bundle = await buildTenantBundle(userId);
      return res.json({
        success: true,
        message: 'Auto-reply rule saved.',
        data: bundle,
      });
    } catch (err: any) {
      return res.status(400).json({
        success: false,
        message: err?.message || 'Failed to save auto-reply rule.',
        error: err?.message || 'Failed to save auto-reply rule.',
      });
    }
  });

  router.put('/auto-replies/:ruleId', requireTenantAuth, async (req: TenantAuthedRequest, res: Response) => {
    try {
      const userId = req.tenantUser!.id;
      const ruleId = String(req.params.ruleId || '').trim();
      tenantPlatform.toggleAutoReplyRule(userId, ruleId, req.body?.enabled);
      deps.syncClusterState();
      const bundle = await buildTenantBundle(userId);
      return res.json({
        success: true,
        message: 'Auto-reply rule updated.',
        data: bundle,
      });
    } catch (err: any) {
      return res.status(400).json({
        success: false,
        message: err?.message || 'Failed to update auto-reply rule.',
        error: err?.message || 'Failed to update auto-reply rule.',
      });
    }
  });

  router.delete('/auto-replies/:ruleId', requireTenantAuth, async (req: TenantAuthedRequest, res: Response) => {
    try {
      const userId = req.tenantUser!.id;
      const ruleId = String(req.params.ruleId || '').trim();
      tenantPlatform.deleteAutoReplyRule(userId, ruleId);
      deps.syncClusterState();
      const bundle = await buildTenantBundle(userId);
      return res.json({
        success: true,
        message: 'Auto-reply rule deleted.',
        data: bundle,
      });
    } catch (err: any) {
      return res.status(400).json({
        success: false,
        message: err?.message || 'Failed to delete auto-reply rule.',
        error: err?.message || 'Failed to delete auto-reply rule.',
      });
    }
  });

  // --- Per-Device Controls & Live Usage Stats ---

  router.get('/devices', requireTenantAuth, async (req: TenantAuthedRequest, res: Response) => {
    try {
      const userId = req.tenantUser!.id;
      const devices = await buildPairedDevicesList(userId);
      const controls = tenantPlatform.getTenantBotControls(userId);
      return res.json({
        success: true,
        data: {
          devices,
          pairedCount: devices.length,
          effectivePairedLimit: controls.effectivePairedLimit,
          plan: controls.plan,
        },
      });
    } catch (err: any) {
      return res.status(500).json({
        success: false,
        message: err?.message || 'Failed to load paired devices.',
        error: err?.message || 'Failed to load paired devices.',
      });
    }
  });

  router.post('/devices/:phone/reconnect', requireTenantAuth, async (req: TenantAuthedRequest, res: Response) => {
    try {
      const userId = req.tenantUser!.id;
      const cleanPhone = String(req.params.phone || '').replace(/\D/g, '');
      if (!cleanPhone || !tenantPlatform.isPhonePairedForTenant(userId, cleanPhone)) {
        return res.status(404).json({
          success: false,
          message: 'Device is not registered under your bot.',
          error: 'Device is not registered under your bot.',
        });
      }
      await deps.reconnectPhoneSession(cleanPhone);
      tenantPlatform.syncTenantBehaviorToSessionPrefs(userId);
      deps.syncClusterState();
      const bundle = await buildTenantBundle(userId);
      return res.json({
        success: true,
        message: `Reconnect signal sent for +${cleanPhone}.`,
        data: bundle,
      });
    } catch (err: any) {
      return res.status(400).json({
        success: false,
        message: err?.message || 'Failed to reconnect device.',
        error: err?.message || 'Failed to reconnect device.',
      });
    }
  });

  router.post('/devices/:phone/disconnect', requireTenantAuth, async (req: TenantAuthedRequest, res: Response) => {
    try {
      const userId = req.tenantUser!.id;
      const cleanPhone = String(req.params.phone || '').replace(/\D/g, '');
      if (!cleanPhone || !tenantPlatform.isPhonePairedForTenant(userId, cleanPhone)) {
        return res.status(404).json({
          success: false,
          message: 'Device is not registered under your bot.',
          error: 'Device is not registered under your bot.',
        });
      }
      await deps.disconnectPhoneSession(cleanPhone);
      const conn = tenantPlatform.getConnectionRecord(userId);
      if (String(conn.connected_phone || '').replace(/\D/g, '') === cleanPhone) {
        tenantPlatform.updateConnectionRecord(userId, {
          connection_status: 'disconnected',
          last_error: '',
        });
      }
      deps.syncClusterState();
      const bundle = await buildTenantBundle(userId);
      return res.json({
        success: true,
        message: `Device +${cleanPhone} disconnected.`,
        data: bundle,
      });
    } catch (err: any) {
      return res.status(400).json({
        success: false,
        message: err?.message || 'Failed to disconnect device.',
        error: err?.message || 'Failed to disconnect device.',
      });
    }
  });

  router.delete('/devices/:phone', requireTenantAuth, async (req: TenantAuthedRequest, res: Response) => {
    try {
      const userId = req.tenantUser!.id;
      const cleanPhone = String(req.params.phone || '').replace(/\D/g, '');
      if (!cleanPhone) {
        return res.status(400).json({
          success: false,
          message: 'Invalid phone number.',
          error: 'Invalid phone number.',
        });
      }
      try {
        await deps.disconnectPhoneSession(cleanPhone);
      } catch {}
      tenantPlatform.removePhonePairedForTenant(userId, cleanPhone);
      deps.syncClusterState();
      const bundle = await buildTenantBundle(userId);
      return res.json({
        success: true,
        message: `Device +${cleanPhone} removed from your bot slots.`,
        data: bundle,
      });
    } catch (err: any) {
      return res.status(400).json({
        success: false,
        message: err?.message || 'Failed to remove device.',
        error: err?.message || 'Failed to remove device.',
      });
    }
  });

  // --- Connection Management (Owner Dashboard) ---

  router.get('/connection/status', requireTenantAuth, async (req: TenantAuthedRequest, res: Response) => {
    try {
      const userId = req.tenantUser!.id;
      const bundle = await buildTenantBundle(userId);
      const conn = bundle.connection;
      return res.json({
        success: true,
        data: {
          ...conn,
          status: conn.connection_status,
          liveConnected: conn.connection_status === 'connected',
          node_id: conn.routed_node || 'Smart Auto Cluster',
        },
      });
    } catch (err: any) {
      return res.status(500).json({
        success: false,
        message: err?.message || 'Could not check connection status.',
        error: err?.message || 'Could not check connection status.',
      });
    }
  });

  router.post(['/connection/pair', '/connection/reconnect'], requireTenantAuth, async (req: TenantAuthedRequest, res: Response) => {
    try {
      const userId = req.tenantUser!.id;
      const cfg = tenantPlatform.getBotConfigByUserId(userId);
      const conn = tenantPlatform.getConnectionRecord(userId);
      const rawPhone = String(
        req.body?.phoneNumber || req.body?.phone || conn.connected_phone || cfg?.whatsapp_number || ''
      ).trim();
      const phoneVal = validatePhoneNumber(rawPhone);
      if (!phoneVal.valid || !phoneVal.normalized) {
        return res.status(400).json({
          success: false,
          message: phoneVal.error || 'Enter a valid WhatsApp number with country code.',
          error: phoneVal.error || 'Enter a valid WhatsApp number with country code.',
        });
      }
      const allowance = tenantPlatform.checkTenantPairingAllowance(userId, phoneVal.normalized);
      if (!allowance.allowed) {
        return res.status(403).json({
          success: false,
          message: allowance.reason || 'Device limit reached for your creator plan.',
          error: allowance.reason || 'Device limit reached for your creator plan.',
        });
      }
      const rawCompanion = String(
        req.body?.companionApp || req.body?.companionMode || req.body?.mode || ''
      )
        .trim()
        .toLowerCase();
      const companionMode: 'android' | 'smb_android' | undefined =
        rawCompanion === 'business' || rawCompanion === 'smb' || rawCompanion === 'smb_android'
          ? 'smb_android'
          : rawCompanion === 'simple' ||
              rawCompanion === 'regular' ||
              rawCompanion === 'wa' ||
              rawCompanion === 'android' ||
              rawCompanion === 'whatsapp'
            ? 'android'
            : undefined;
      const explicitCustomCode = req.body?.customCode
        ? sanitizePairingCode(String(req.body.customCode)) || undefined
        : undefined;
      const ownerCustomCode = tenantPlatform.getTenantCustomPairingCode(userId) || undefined;
      const customCode = explicitCustomCode || ownerCustomCode;
      const tenantBrand = tenantPlatform.getRuntimeBrandByUserId(userId);
      const wasAlreadyPaired = tenantPlatform.isPhonePairedForTenant(userId, phoneVal.normalized);
      const deferBinding = Boolean(deps.isPhoneLiveOnDifferentBrand?.(phoneVal.normalized, userId));
      if (!deferBinding) {
        tenantPlatform.upsertBotConfiguration(userId, {
          whatsapp_number: phoneVal.normalized,
        });
        tenantPlatform.recordPhonePairedForTenant(userId, phoneVal.normalized, 'Pending');
      }

      let pairRes;
      try {
        pairRes = await deps.pairWhatsAppPhone({
          phone: phoneVal.normalized,
          customCode,
          companionMode,
          tenantBrand,
          deferBindingUntilConnect: deferBinding,
        });
      } catch (pairErr) {
        if (!deferBinding && !wasAlreadyPaired) {
          tenantPlatform.removePhonePairedForTenant(userId, phoneVal.normalized);
        }
        throw pairErr;
      }

      if (!deferBinding) {
        tenantPlatform.recordPhonePairedForTenant(userId, phoneVal.normalized, pairRes.node);
        deps.syncClusterState({ skipFullCloudVault: true });
      }

      const bundle = await buildTenantBundle(userId);
      return res.json({
        success: true,
        code: pairRes.pairingCode,
        pairingCode: pairRes.pairingCode,
        formattedCode: pairRes.formattedCode,
        phone: pairRes.phone,
        node: pairRes.node,
        data: {
          ...bundle,
          code: pairRes.pairingCode,
          pairingCode: pairRes.pairingCode,
        },
      });
    } catch (err: any) {
      tenantPlatform.updateConnectionRecord(req.tenantUser!.id, {
        connection_status: 'error',
        last_error: err?.message || 'Pairing request failed',
      });
      return res.status(400).json({
        success: false,
        message: err?.message || 'Failed to generate pairing code.',
        error: err?.message || 'Failed to generate pairing code.',
      });
    }
  });

  router.post('/connection/disconnect', requireTenantAuth, async (req: TenantAuthedRequest, res: Response) => {
    try {
      const userId = req.tenantUser!.id;
      const conn = tenantPlatform.getConnectionRecord(userId);
      const cfg = tenantPlatform.getBotConfigByUserId(userId);
      const targetPhone = conn.connected_phone || cfg?.whatsapp_number || '';
      if (targetPhone) {
        await deps.disconnectPhoneSession(targetPhone);
      }
      tenantPlatform.updateConnectionRecord(userId, {
        connection_status: 'disconnected',
        last_error: '',
      });
      deps.syncClusterState();
      const bundle = await buildTenantBundle(userId);
      return res.json({
        success: true,
        message: 'WhatsApp session disconnected.',
        data: bundle,
      });
    } catch (err: any) {
      return res.status(500).json({
        success: false,
        message: err?.message || 'Failed to disconnect session.',
        error: err?.message || 'Failed to disconnect session.',
      });
    }
  });

  // --- Account Settings ---

  router.put('/account/profile', requireTenantAuth, async (req: TenantAuthedRequest, res: Response) => {
    try {
      const userId = req.tenantUser!.id;
      tenantPlatform.updateAccountProfile(userId, { username: req.body?.username });
      deps.syncClusterState();
      const bundle = await buildTenantBundle(userId);
      return res.json({
        success: true,
        message: 'Account profile updated.',
        data: bundle,
      });
    } catch (err: any) {
      return res.status(400).json({
        success: false,
        message: err?.message || 'Failed to update profile.',
        error: err?.message || 'Failed to update profile.',
      });
    }
  });

  router.put('/account/password', requireTenantAuth, (req: TenantAuthedRequest, res: Response) => {
    try {
      const userId = req.tenantUser!.id;
      const { currentPassword, newPassword } = req.body || {};
      tenantPlatform.changeAccountPassword(userId, String(currentPassword || ''), String(newPassword || ''));
      deps.syncClusterState();
      return res.json({
        success: true,
        message: 'Password updated successfully.',
      });
    } catch (err: any) {
      return res.status(400).json({
        success: false,
        message: err?.message || 'Failed to change password.',
        error: err?.message || 'Failed to change password.',
      });
    }
  });

  router.post(['/account/email-request', '/account/email/request-change'], requireTenantAuth, (req: TenantAuthedRequest, res: Response) => {
    try {
      const userId = req.tenantUser!.id;
      const { newEmail } = req.body || {};
      const result = tenantPlatform.requestEmailChange(userId, String(newEmail || ''));
      deps.syncClusterState();
      return res.json({
        success: true,
        message: 'Verification code generated for your new email.',
        data: result,
      });
    } catch (err: any) {
      return res.status(400).json({
        success: false,
        message: err?.message || 'Failed to initiate email change.',
        error: err?.message || 'Failed to initiate email change.',
      });
    }
  });

  router.post(['/account/email-verify', '/account/email/confirm-change'], requireTenantAuth, async (req: TenantAuthedRequest, res: Response) => {
    try {
      const userId = req.tenantUser!.id;
      const { verificationCode } = req.body || {};
      tenantPlatform.verifyEmailChange(userId, String(verificationCode || ''));
      deps.syncClusterState();
      const bundle = await buildTenantBundle(userId);
      return res.json({
        success: true,
        message: 'Email address verified and updated.',
        data: bundle,
      });
    } catch (err: any) {
      return res.status(400).json({
        success: false,
        message: err?.message || 'Email verification failed.',
        error: err?.message || 'Email verification failed.',
      });
    }
  });

  router.delete('/account', requireTenantAuth, (req: TenantAuthedRequest, res: Response) => {
    try {
      const userId = req.tenantUser!.id;
      if (req.body?.password !== undefined) {
        const pw = String(req.body.password || '');
        if (!pw || !tenantPlatform.verifyUserPasswordById(userId, pw)) {
          return res.status(400).json({
            success: false,
            message: 'Incorrect password. Account deletion cancelled.',
            error: 'Incorrect password. Account deletion cancelled.',
          });
        }
      }
      tenantPlatform.deleteAccount(userId);
      deps.syncClusterState();
      return res.json({
        success: true,
        message: 'Your account and bot configuration have been permanently deleted.',
      });
    } catch (err: any) {
      return res.status(500).json({
        success: false,
        message: err?.message || 'Failed to delete account.',
        error: err?.message || 'Failed to delete account.',
      });
    }
  });

  // --- Public Pairing Website Endpoints (/api/tenants/public/:slug) ---

  router.get('/public/:slug', async (req: Request, res: Response) => {
    try {
      const slug = String(req.params.slug || '').trim().toLowerCase();
      const cfg = await resolveBotConfigBySlugWithBootWait(slug);
      if (!cfg) {
        return res.status(404).json({
          success: false,
          message: 'No bot pairing page found for this link.',
          error: 'No bot pairing page found for this link.',
        });
      }
      const page = tenantPlatform.getPageCustomization(cfg.user_id);
      const conn = tenantPlatform.getConnectionRecord(cfg.user_id);
      const ownerPhone = conn.connected_phone || cfg.whatsapp_number || '';
      let isBotOnline = conn.connection_status === 'connected';
      // 0ms local live check only — NEVER block public pairing portal load on slow remote worker HTTP probes
      if (ownerPhone && !isBotOnline && deps.getPhoneSessionDetails) {
        try {
          const localDetail = deps.getPhoneSessionDetails(ownerPhone);
          if (localDetail?.connected) {
            isBotOnline = true;
          }
        } catch {}
      }

      const customPairingCode = tenantPlatform.getTenantCustomPairingCode(cfg.user_id);
      const controls = tenantPlatform.getTenantBotControls(cfg.user_id);
      const pairedCount = controls.pairedPhones.length;
      const effectivePairedLimit = controls.effectivePairedLimit;
      const remainingPairedSlots = Math.max(0, effectivePairedLimit - pairedCount);
      res.setHeader('Cache-Control', 'public, max-age=0, stale-while-revalidate=5');

      // Strictly sanitized public payload: NEVER expose email, user_id, password_hash, tokens, or private phone numbers
      return res.json({
        success: true,
        data: {
          slug: cfg.custom_slug,
          botName: cfg.bot_name,
          ownerName: cfg.owner_name,
          description: cfg.description,
          logoUrl: page.logo_url || cfg.logo_url || '',
          channelUrl: cfg.channel_url || '',
          channelName: cfg.channel_name || cfg.bot_name,
          channelVerified: Boolean(cfg.channel_url),
          channelForwardingEnabled: cfg.channel_forwarding_enabled !== 0,
          customPairingCode: customPairingCode || '',
          hasCustomPairingCode: Boolean(customPairingCode),
          pairedCount,
          effectivePairedLimit,
          remainingPairedSlots,
          connectionMethod: cfg.connection_method,
          connectionMode: cfg.connection_method,
          connectionStatus: isBotOnline ? 'connected' : 'ready',
          botOnline: isBotOnline,
          customization: {
            theme_mode: page.theme_mode,
            preset_name: page.preset_name,
            preset_key: page.preset_name,
            primary_color: page.primary_color,
            secondary_color: page.secondary_color,
            accent_color: page.accent_color,
            background_style: page.background_style,
            font_family: page.font_family,
            button_style: page.button_style,
            button_label: page.button_label,
            page_title: page.page_title || `${cfg.bot_name} — Pairing Portal`,
            page_heading: page.page_heading || `Connect to ${cfg.bot_name}`,
            page_description: page.page_description || cfg.description,
            custom_logo_url: page.logo_url || '',
            wallpaper_url: page.wallpaper_url || '',
            show_channel_banner: page.show_channel_banner !== 0 ? 1 : 0,
          },
        },
      });
    } catch (err: any) {
      const msg = err?.message || 'Failed to load public pairing page.';
      return res.status(500).json({
        success: false,
        message: msg,
        error: msg,
      });
    }
  });

  router.post('/public/:slug/pair', async (req: Request, res: Response) => {
    const ip = (req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim() || req.ip || '127.0.0.1';
    if (!checkTenantRateLimit(`pair:${ip}`, 10, 60_000)) {
      const msg = 'Rate limit exceeded. Please wait a minute before requesting another pairing code.';
      return res.status(429).json({
        success: false,
        message: msg,
        error: msg,
      });
    }
    try {
      const slug = String(req.params.slug || '').trim().toLowerCase();
      const cfg = await resolveBotConfigBySlugWithBootWait(slug);
      if (!cfg) {
        return res.status(404).json({
          success: false,
          message: 'Bot pairing portal not found.',
          error: 'Bot pairing portal not found.',
        });
      }

      const rawPhone = String(req.body?.phoneNumber || req.body?.phone || '').trim();
      const phoneVal = validatePhoneNumber(rawPhone);
      if (!phoneVal.valid || !phoneVal.normalized) {
        return res.status(400).json({
          success: false,
          message: phoneVal.error || 'Please enter a valid WhatsApp phone number with country code.',
          error: phoneVal.error || 'Please enter a valid WhatsApp phone number with country code.',
        });
      }

      const allowance = tenantPlatform.checkTenantPairingAllowance(cfg.user_id, phoneVal.normalized);
      if (!allowance.allowed) {
        return res.status(403).json({
          success: false,
          message: allowance.reason || 'Device limit reached for this bot.',
          error: allowance.reason || 'Device limit reached for this bot.',
        });
      }

      const visitorCustomCode = req.body?.customCode
        ? sanitizePairingCode(String(req.body.customCode)) || undefined
        : undefined;
      const ownerCustomCode = tenantPlatform.getTenantCustomPairingCode(cfg.user_id) || undefined;
      const customCode = visitorCustomCode || ownerCustomCode;
      const rawCompanion = String(
        req.body?.companionApp || req.body?.companionMode || req.body?.mode || ''
      )
        .trim()
        .toLowerCase();
      const companionMode: 'android' | 'smb_android' | undefined =
        rawCompanion === 'business' || rawCompanion === 'smb' || rawCompanion === 'smb_android'
          ? 'smb_android'
          : rawCompanion === 'simple' ||
              rawCompanion === 'regular' ||
              rawCompanion === 'wa' ||
              rawCompanion === 'android' ||
              rawCompanion === 'whatsapp'
            ? 'android'
            : undefined;
      const brandForSlug = tenantPlatform.getRuntimeBrandByUserId(cfg.user_id);
      const wasAlreadyPaired = tenantPlatform.isPhonePairedForTenant(cfg.user_id, phoneVal.normalized);
      const deferBinding = Boolean(deps.isPhoneLiveOnDifferentBrand?.(phoneVal.normalized, cfg.user_id));

      // Pre-bind only when this phone is NOT already live under another brand (Main Bot or another Creator),
      // so a stranger typing a live user's number on /pair/:slug can NEVER hijack their active session
      // without completing the WhatsApp pairing handshake!
      if (!deferBinding) {
        tenantPlatform.recordPhonePairedForTenant(cfg.user_id, phoneVal.normalized, 'Pending');
      }

      let pairRes;
      try {
        pairRes = await deps.pairWhatsAppPhone({
          phone: phoneVal.normalized,
          customCode,
          companionMode,
          tenantBrand: brandForSlug,
          deferBindingUntilConnect: deferBinding,
        });
      } catch (pairErr) {
        if (!deferBinding && !wasAlreadyPaired) {
          tenantPlatform.removePhonePairedForTenant(cfg.user_id, phoneVal.normalized);
        }
        throw pairErr;
      }

      if (!deferBinding) {
        // Persist routed node assignment & sync metadata without triggering urgent multi-MB full vault rewrite mid-handshake
        tenantPlatform.recordPhonePairedForTenant(cfg.user_id, phoneVal.normalized, pairRes.node);
        deps.syncClusterState({ skipFullCloudVault: true });
      }
      const updatedControls = tenantPlatform.getTenantBotControls(cfg.user_id);
      const pairedCount = updatedControls.pairedPhones.length;
      const effectivePairedLimit = updatedControls.effectivePairedLimit;
      const remainingPairedSlots = Math.max(0, effectivePairedLimit - pairedCount);

      return res.json({
        success: true,
        code: pairRes.pairingCode,
        data: {
          code: pairRes.pairingCode,
          pairingCode: pairRes.pairingCode,
          formattedCode: pairRes.formattedCode,
          phone: pairRes.phone,
          node: pairRes.node,
          botName: cfg.bot_name,
          pairedCount,
          effectivePairedLimit,
          remainingPairedSlots,
          expiresInSeconds: 60,
          instructions:
            'Open WhatsApp > Settings > Linked Devices > Link a Device > Link with phone number instead, then enter this 8-digit code.',
        },
      });
    } catch (err: any) {
      return res.status(400).json({
        success: false,
        message: err?.message || 'Could not generate pairing code. Please try again.',
        error: err?.message || 'Could not generate pairing code. Please try again.',
      });
    }
  });

  router.post('/public/:slug/qr', async (req: Request, res: Response) => {
    const ip = (req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim() || req.ip || '127.0.0.1';
    if (!checkTenantRateLimit(`qr:${ip}`, 10, 60_000)) {
      const msg = 'Rate limit exceeded. Please wait a minute before requesting another QR code.';
      return res.status(429).json({
        success: false,
        message: msg,
        error: msg,
      });
    }
    try {
      const slug = String(req.params.slug || '').trim().toLowerCase();
      const cfg = await resolveBotConfigBySlugWithBootWait(slug);
      if (!cfg) {
        return res.status(404).json({
          success: false,
          message: 'Bot pairing portal not found.',
          error: 'Bot pairing portal not found.',
        });
      }

      const allowance = tenantPlatform.checkTenantPairingAllowance(cfg.user_id, '');
      if (!allowance.allowed) {
        return res.status(403).json({
          success: false,
          message: allowance.reason || 'Device limit reached for this bot.',
          error: allowance.reason || 'Device limit reached for this bot.',
        });
      }

      const rawCompanion = String(
        req.body?.companionApp || req.body?.companionMode || req.body?.mode || ''
      )
        .trim()
        .toLowerCase();
      const companionMode: 'android' | 'smb_android' =
        rawCompanion === 'business' || rawCompanion === 'smb' || rawCompanion === 'smb_android'
          ? 'smb_android'
          : 'android';

      const brandForSlug = tenantPlatform.getRuntimeBrandByUserId(cfg.user_id);

      if (!deps.requestTenantQrSession) {
        throw new Error('QR code pairing is not enabled on this server.');
      }

      const qrRes = await deps.requestTenantQrSession({
        userId: cfg.user_id,
        slug: cfg.custom_slug,
        companionMode,
        tenantBrand: brandForSlug,
      });

      return res.json({
        success: true,
        qr: qrRes.qr,
        expiresIn: qrRes.expiresIn,
        companionMode: qrRes.companionMode,
        node: qrRes.node,
        botName: cfg.bot_name,
        data: {
          qr: qrRes.qr,
          expiresIn: qrRes.expiresIn,
          companionMode: qrRes.companionMode,
          node: qrRes.node,
          routedNodeId: qrRes.routedNodeId,
          botName: cfg.bot_name,
        },
      });
    } catch (err: any) {
      return res.status(400).json({
        success: false,
        message: err?.message || 'Could not generate QR session. Please try again.',
        error: err?.message || 'Could not generate QR session. Please try again.',
      });
    }
  });

  router.get('/public/:slug/status', async (req: Request, res: Response) => {
    try {
      const slug = String(req.params.slug || '').trim().toLowerCase();
      const cfg = await resolveBotConfigBySlugWithBootWait(slug);
      if (!cfg) {
        return res.status(404).json({
          success: false,
          message: 'Bot not found.',
          error: 'Bot not found.',
        });
      }
      const controls = tenantPlatform.getTenantBotControls(cfg.user_id);
      const pairedCount = controls.pairedPhones.length;
      const effectivePairedLimit = controls.effectivePairedLimit;
      const remainingPairedSlots = Math.max(0, effectivePairedLimit - pairedCount);
      const isQrMode = req.query.qr === '1' || req.query.mode === 'qr';
      if (isQrMode) {
        const sinceTs = Number(req.query.since || 0) || 0;
        const recentQr = tenantPlatform.getRecentQrPairedEvent(cfg.user_id, sinceTs);
        if (recentQr && recentQr.phone) {
          const live = await deps.checkPhoneLiveStatus(recentQr.phone);
          const isConnected = live.connected || Date.now() - recentQr.pairedAt < 25_000;
          if (isConnected && (cfg.whatsapp_number === recentQr.phone || !cfg.whatsapp_number)) {
            tenantPlatform.updateConnectionRecord(cfg.user_id, {
              connection_status: 'connected',
              connected_phone: recentQr.phone,
              routed_node: live.serverName || recentQr.serverName || 'Server 1',
            });
          }
          const latestControls = tenantPlatform.getTenantBotControls(cfg.user_id);
          const latestPairedCount = latestControls.pairedPhones.length;
          return res.json({
            success: true,
            data: {
              connected: isConnected,
              phone: recentQr.phone,
              serverName: live.serverName || recentQr.serverName || 'Server 1',
              pairedCount: latestPairedCount,
              effectivePairedLimit: latestControls.effectivePairedLimit,
              remainingPairedSlots: Math.max(0, latestControls.effectivePairedLimit - latestPairedCount),
            },
          });
        }
        return res.json({
          success: true,
          data: {
            connected: false,
            pairedCount,
            effectivePairedLimit,
            remainingPairedSlots,
          },
        });
      }

      const rawPhone = String(req.query.phone || '').replace(/\D/g, '');
      if (!rawPhone) {
        return res.json({
          success: true,
          data: {
            connected: false,
            pairedCount,
            effectivePairedLimit,
            remainingPairedSlots,
          },
        });
      }
      const live = await deps.checkPhoneLiveStatus(rawPhone);
      if (live.connected && (cfg.whatsapp_number === rawPhone || !cfg.whatsapp_number)) {
        tenantPlatform.updateConnectionRecord(cfg.user_id, {
          connection_status: 'connected',
          connected_phone: rawPhone,
          routed_node: live.serverName || 'Server 1',
        });
      }
      return res.json({
        success: true,
        data: {
          connected: live.connected,
          phone: rawPhone,
          serverName: live.serverName || 'Server 1',
          pairedCount,
          effectivePairedLimit,
          remainingPairedSlots,
        },
      });
    } catch {
      return res.json({ success: true, data: { connected: false } });
    }
  });

  return router;
}
