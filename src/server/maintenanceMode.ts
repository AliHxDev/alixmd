export const MAINTENANCE_SETTING_KEYS = {
  websiteEnabled: 'maintenance_website_enabled',
  creatorEnabled: 'maintenance_creator_enabled',
  message: 'maintenance_message',
  eta: 'maintenance_eta',
  updatedAt: 'maintenance_updated_at',
} as const;

export const MAINTENANCE_SETTING_KEY_SET = new Set<string>(
  Object.values(MAINTENANCE_SETTING_KEYS)
);

export const DEFAULT_MAINTENANCE_MESSAGE =
  'We are performing scheduled upgrades to improve speed, reliability, and WhatsApp connectivity. Existing bots remain online while maintenance is underway.';

export const MAX_MAINTENANCE_MESSAGE_LENGTH = 500;
export const MAX_MAINTENANCE_ETA_LENGTH = 120;

export interface MaintenanceState {
  websiteEnabled: boolean;
  creatorEnabled: boolean;
  message: string;
  eta: string;
  updatedAt: number;
}

export interface MaintenanceInput {
  websiteEnabled?: unknown;
  creatorEnabled?: unknown;
  message?: unknown;
  eta?: unknown;
}

export interface MaintenanceDecision {
  blocked: boolean;
  statusCode: 200 | 503;
  code: 'NONE' | 'MAINTENANCE_WEBSITE' | 'MAINTENANCE_BOT_CREATOR';
  scope: 'none' | 'website' | 'creator';
  reason: string;
}

export function isMaintenanceSettingKey(key: string): boolean {
  return MAINTENANCE_SETTING_KEY_SET.has(String(key || '').trim());
}

export function parseMaintenanceBool(value: unknown, fallback = false): boolean {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value === 1;
  if (typeof value === 'string') {
    const clean = value.trim().toLowerCase();
    if (clean === 'true' || clean === '1' || clean === 'yes' || clean === 'on') return true;
    if (clean === 'false' || clean === '0' || clean === 'no' || clean === 'off' || clean === '') return false;
  }
  return fallback;
}

export function sanitizeMaintenanceText(value: unknown, maxLength: number): string {
  if (typeof value !== 'string') return '';
  return value
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .trim()
    .slice(0, maxLength);
}

export function parseMaintenanceStateFromSettings(
  settings: Record<string, string> | null | undefined
): MaintenanceState {
  const src = settings && typeof settings === 'object' ? settings : {};
  const rawUpdatedAt = Number(src[MAINTENANCE_SETTING_KEYS.updatedAt] || 0);
  return {
    websiteEnabled: parseMaintenanceBool(src[MAINTENANCE_SETTING_KEYS.websiteEnabled], false),
    creatorEnabled: parseMaintenanceBool(src[MAINTENANCE_SETTING_KEYS.creatorEnabled], false),
    message: sanitizeMaintenanceText(
      src[MAINTENANCE_SETTING_KEYS.message],
      MAX_MAINTENANCE_MESSAGE_LENGTH
    ),
    eta: sanitizeMaintenanceText(src[MAINTENANCE_SETTING_KEYS.eta], MAX_MAINTENANCE_ETA_LENGTH),
    updatedAt: Number.isFinite(rawUpdatedAt) && rawUpdatedAt > 0 ? rawUpdatedAt : 0,
  };
}

export function mergeMaintenanceUpdate(
  current: MaintenanceState,
  patch: MaintenanceInput,
  now = Date.now()
): MaintenanceState {
  return {
    websiteEnabled:
      patch.websiteEnabled !== undefined
        ? parseMaintenanceBool(patch.websiteEnabled, current.websiteEnabled)
        : current.websiteEnabled,
    creatorEnabled:
      patch.creatorEnabled !== undefined
        ? parseMaintenanceBool(patch.creatorEnabled, current.creatorEnabled)
        : current.creatorEnabled,
    message:
      patch.message !== undefined
        ? sanitizeMaintenanceText(patch.message, MAX_MAINTENANCE_MESSAGE_LENGTH)
        : current.message,
    eta:
      patch.eta !== undefined
        ? sanitizeMaintenanceText(patch.eta, MAX_MAINTENANCE_ETA_LENGTH)
        : current.eta,
    updatedAt: now,
  };
}

export function serializeMaintenanceStateToSettings(
  state: MaintenanceState
): Record<string, string> {
  return {
    [MAINTENANCE_SETTING_KEYS.websiteEnabled]: state.websiteEnabled ? 'true' : 'false',
    [MAINTENANCE_SETTING_KEYS.creatorEnabled]: state.creatorEnabled ? 'true' : 'false',
    [MAINTENANCE_SETTING_KEYS.message]: sanitizeMaintenanceText(
      state.message,
      MAX_MAINTENANCE_MESSAGE_LENGTH
    ),
    [MAINTENANCE_SETTING_KEYS.eta]: sanitizeMaintenanceText(
      state.eta,
      MAX_MAINTENANCE_ETA_LENGTH
    ),
    [MAINTENANCE_SETTING_KEYS.updatedAt]: String(state.updatedAt || Date.now()),
  };
}

export function buildPublicMaintenancePayload(state: MaintenanceState): MaintenanceState {
  return {
    websiteEnabled: Boolean(state.websiteEnabled),
    creatorEnabled: Boolean(state.creatorEnabled),
    message: state.message || '',
    eta: state.eta || '',
    updatedAt: Number(state.updatedAt || 0),
  };
}

function normalizeApiPath(rawPath: string): string {
  const clean = String(rawPath || '/')
    .split('?')[0]
    .replace(/\/+/g, '/')
    .toLowerCase();
  if (!clean.startsWith('/')) return `/${clean}`;
  if (clean.length > 1 && clean.endsWith('/')) return clean.slice(0, -1);
  return clean;
}

const ALWAYS_ALLOWED_EXACT_PATHS = new Set<string>([
  '/health',
  '/ping',
  '/status',
  '/maintenance/status',
  '/public/contact',
  '/cluster/status',
  '/cluster/ping',
  '/admin/auth-status',
  '/admin/login',
  '/admin/logout',
]);

const INTERNAL_CLUSTER_PREFIXES = [
  '/cluster/sessions',
  '/cluster/socket-call',
  '/cluster/sync',
  '/cluster/auto-joins',
  '/cluster/vault-export',
  '/cluster/vault-restore',
  '/cluster/worker-vault',
  '/cluster/messages',
  '/cluster/sender-broadcast',
  '/cluster/commands',
  '/cluster/channel',
];

function isAlwaysExemptApiPath(method: string, path: string): boolean {
  if (method === 'OPTIONS') return true;
  if (ALWAYS_ALLOWED_EXACT_PATHS.has(path)) return true;
  if (path === '/admin' || path.startsWith('/admin/')) return true;
  if (INTERNAL_CLUSTER_PREFIXES.some((prefix) => path === prefix || path.startsWith(`${prefix}/`))) {
    return true;
  }
  // Keep tenant brand logos accessible so existing running bots and pages never break images.
  if (method === 'GET' && path.startsWith('/tenants/logo/')) return true;
  return false;
}

function isBotCreatorBlockedRequest(method: string, path: string): boolean {
  if (path !== '/tenants' && !path.startsWith('/tenants/')) {
    return false;
  }

  // Always preserve existing bot logos and already-created public pairing pages (/pair/:slug)
  // so existing bots and paired users keep functioning normally during Bot Creator maintenance.
  if (method === 'GET' && path.startsWith('/tenants/logo/')) {
    return false;
  }
  if (path.startsWith('/tenants/public/')) {
    return false;
  }
  // Keep read-only session verification working cleanly so frontend doesn't needlessly log users out.
  if (method === 'GET' && (path === '/tenants/me' || path === '/tenants/auth/me')) {
    return false;
  }
  if (method === 'POST' && path === '/tenants/auth/logout') {
    return false;
  }

  // Block creating new accounts/bots, logging into Bot Creator, wizard setup, and config mutations.
  const creatorPrefixes = [
    '/tenants/auth/signup',
    '/tenants/auth/login',
    '/tenants/auth/forgot-password',
    '/tenants/auth/reset-password',
    '/tenants/wizard',
    '/tenants/bot-config',
    '/tenants/bot-settings',
    '/tenants/channel-settings',
    '/tenants/logo',
    '/tenants/validate-channel',
    '/tenants/page-customization',
    '/tenants/customization',
    '/tenants/bot-controls',
    '/tenants/auto-replies',
    '/tenants/devices',
    '/tenants/connection',
    '/tenants/account',
  ];

  if (creatorPrefixes.some((prefix) => path === prefix || path.startsWith(`${prefix}/`))) {
    return true;
  }

  return method !== 'GET' && method !== 'HEAD';
}

export function evaluateMaintenanceBlock(params: {
  method: string;
  path: string;
  hasValidAdminToken: boolean;
  state: MaintenanceState;
}): MaintenanceDecision {
  const method = String(params.method || 'GET').toUpperCase();
  const path = normalizeApiPath(params.path);
  const { state, hasValidAdminToken } = params;

  if (!state.websiteEnabled && !state.creatorEnabled) {
    return { blocked: false, statusCode: 200, code: 'NONE', scope: 'none', reason: '' };
  }

  if (isAlwaysExemptApiPath(method, path) || hasValidAdminToken) {
    return { blocked: false, statusCode: 200, code: 'NONE', scope: 'none', reason: '' };
  }

  if (state.websiteEnabled) {
    return {
      blocked: true,
      statusCode: 503,
      code: 'MAINTENANCE_WEBSITE',
      scope: 'website',
      reason: state.message || DEFAULT_MAINTENANCE_MESSAGE,
    };
  }

  if (state.creatorEnabled && isBotCreatorBlockedRequest(method, path)) {
    return {
      blocked: true,
      statusCode: 503,
      code: 'MAINTENANCE_BOT_CREATOR',
      scope: 'creator',
      reason:
        state.message ||
        'Bot Creator is temporarily undergoing maintenance. Existing bots and paired sessions remain active.',
    };
  }

  return { blocked: false, statusCode: 200, code: 'NONE', scope: 'none', reason: '' };
}
