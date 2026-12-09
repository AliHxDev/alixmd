/**
 * ============================================================================
 * ⚡ HEROKU BACKEND URL CONFIGURATION (Auto same-origin on *.herokuapp.com)
 * ============================================================================
 */
export const LIVE_RENDER_BACKEND_URL = 'https://aligillani-mdbot-50e58574e195.herokuapp.com';

export const RENDER_BACKEND_URL: string =
  (typeof window !== 'undefined' &&
    ((window as any).BOT_CONFIG?.BACKEND_API_URL || (window as any).BOT_BACKEND_URL)) ||
  ((import.meta as any).env?.VITE_BACKEND_URL as string) ||
  LIVE_RENDER_BACKEND_URL;

const STORAGE_KEY = 'ali_md_render_backend_url';

/**
 * Checks if the current browser tab is running on the backend server itself
 * (Heroku instance, localhost, or AI Studio Cloud Run container).
 */
function isRunningOnBackendOrigin(): boolean {
  if (typeof window === 'undefined') return true;
  const host = (window.location.hostname || '').toLowerCase();
  return (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host.endsWith('.herokuapp.com') ||
    host.endsWith('.run.app')
  );
}

/**
 * Returns true if a URL is an ephemeral AI Studio preview host (*.run.app),
 * a placeholder, or a dead legacy Render URL that must never be used from
 * public custom domains like aligillani.dev.
 */
export function isInvalidOrPreviewBackendUrl(
  rawUrl: string | null | undefined,
  onBackendOrigin: boolean
): boolean {
  const clean = String(rawUrl || '').trim().replace(/\/+$/, '');
  if (!clean || !/^https?:\/\//i.test(clean)) return true;
  const lower = clean.toLowerCase();
  if (
    lower.includes('your-') ||
    lower.includes('placeholder') ||
    lower.includes('example.com') ||
    lower.includes('alixmd-7de8.onrender.com') ||
    lower.includes('alixmd-mo4x.onrender.com') ||
    lower.includes('ali-md-bot.onrender.com') ||
    lower.includes('my-live-instance.onrender.com')
  ) {
    return true;
  }
  if (!onBackendOrigin) {
    if (
      lower.includes('localhost') ||
      lower.includes('127.0.0.1') ||
      lower.includes('ais-dev-') ||
      lower.includes('ais-pre-') ||
      lower.includes('.run.app')
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Pure URL resolver (unit-testable) deciding the active backend base URL.
 */
export function resolveEffectiveBackendBaseUrl(options: {
  hostname: string;
  savedUrl?: string | null;
  runtimeConfigUrl?: string | null;
  envBackendUrl?: string | null;
  fallbackUrl?: string;
}): string {
  const host = (options.hostname || '').toLowerCase();
  const onBackendOrigin =
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host.endsWith('.herokuapp.com') ||
    host.endsWith('.run.app');

  const fallback = String(options.fallbackUrl || LIVE_RENDER_BACKEND_URL)
    .trim()
    .replace(/\/+$/, '');

  const saved = String(options.savedUrl || '').trim().replace(/\/+$/, '');
  if (saved && !isInvalidOrPreviewBackendUrl(saved, onBackendOrigin)) {
    return saved;
  }

  if (onBackendOrigin) {
    return '';
  }

  const runtime = String(options.runtimeConfigUrl || '').trim().replace(/\/+$/, '');
  if (runtime && !isInvalidOrPreviewBackendUrl(runtime, false)) {
    return runtime;
  }

  const envUrl = String(options.envBackendUrl || '').trim().replace(/\/+$/, '');
  if (envUrl && !isInvalidOrPreviewBackendUrl(envUrl, false)) {
    return envUrl;
  }

  return fallback;
}

/**
 * Returns the active backend base URL (trimmed, without trailing slash).
 * - Automatically rejects stale localStorage or AI Studio *.run.app preview URLs on external origins.
 * - Uses same-origin ('') when running directly on Heroku / localhost / preview.
 */
export function getBackendBaseUrl(): string {
  const onBackendOrigin = isRunningOnBackendOrigin();
  let saved = '';

  if (typeof window !== 'undefined') {
    try {
      saved = (localStorage.getItem(STORAGE_KEY) || '').trim().replace(/\/+$/, '');
      if (saved && isInvalidOrPreviewBackendUrl(saved, onBackendOrigin)) {
        localStorage.removeItem(STORAGE_KEY);
        saved = '';
      }
    } catch {
      saved = '';
    }
  }

  const runtimeConfigured =
    typeof window !== 'undefined'
      ? (window as any).BOT_CONFIG?.BACKEND_API_URL || (window as any).BOT_BACKEND_URL || ''
      : '';

  return resolveEffectiveBackendBaseUrl({
    hostname: typeof window !== 'undefined' ? window.location.hostname || '' : 'localhost',
    savedUrl: saved,
    runtimeConfigUrl: runtimeConfigured,
    envBackendUrl: RENDER_BACKEND_URL,
    fallbackUrl: LIVE_RENDER_BACKEND_URL,
  });
}

/**
 * Saves or clears a custom backend URL in browser storage.
 */
export function setSavedBackendBaseUrl(url: string): void {
  if (typeof window === 'undefined') return;
  try {
    const clean = String(url || '').trim().replace(/\/+$/, '');
    if (!clean || isInvalidOrPreviewBackendUrl(clean, isRunningOnBackendOrigin())) {
      localStorage.removeItem(STORAGE_KEY);
    } else {
      localStorage.setItem(STORAGE_KEY, clean);
    }
  } catch {
    // ignore storage errors
  }
}

/**
 * Resolves any '/api/...' path to the configured backend URL.
 */
export function resolveApiUrl(pathOrUrl: string): string {
  if (!pathOrUrl) return pathOrUrl;
  if (/^https?:\/\//i.test(pathOrUrl)) return pathOrUrl;
  const base = getBackendBaseUrl();
  if (!base) return pathOrUrl;
  if (
    pathOrUrl.startsWith('/api/') ||
    pathOrUrl === '/api' ||
    pathOrUrl.startsWith('/uploads/') ||
    pathOrUrl === '/health' ||
    pathOrUrl === '/ping'
  ) {
    return `${base}${pathOrUrl}`;
  }
  return pathOrUrl;
}

/**
 * Safe wrapper around window.fetch that automatically prepends the live Heroku
 * backend URL on external domains (like aligillani.dev) and gracefully falls
 * back to LIVE_RENDER_BACKEND_URL if a stale custom override fails to connect.
 */
export async function apiFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const isApiString =
    typeof input === 'string' &&
    (input.startsWith('/api/') ||
      input === '/api' ||
      input.startsWith('/uploads/') ||
      input === '/health' ||
      input === '/ping');

  const target = isApiString ? resolveApiUrl(input) : input;

  try {
    return await window.fetch(target, init);
  } catch (err: any) {
    if (
      isApiString &&
      !isRunningOnBackendOrigin() &&
      err?.name !== 'AbortError' &&
      typeof target === 'string' &&
      !target.startsWith(LIVE_RENDER_BACKEND_URL)
    ) {
      try {
        localStorage.removeItem(STORAGE_KEY);
      } catch {
        // ignore storage errors
      }
      return window.fetch(`${LIVE_RENDER_BACKEND_URL}${input}`, init);
    }
    throw err;
  }
}

/**
 * Safely attempts to install a global fetch interceptor where allowed by the browser.
 */
export function installBackendFetchInterceptor(): void {
  if (typeof window === 'undefined') return;
  if ((window as any).__ALI_MD_FETCH_PATCHED__) return;
  (window as any).__ALI_MD_FETCH_PATCHED__ = true;

  try {
    const originalFetch = window.fetch.bind(window);
    const wrappedFetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      if (typeof input === 'string' && (input.startsWith('/api/') || input.startsWith('/uploads/'))) {
        return originalFetch(resolveApiUrl(input), init);
      }
      return originalFetch(input, init);
    };

    Object.defineProperty(window, 'fetch', {
      value: wrappedFetch,
      configurable: true,
      writable: true,
    });
  } catch {
    // Safe fallback in sandboxed iframes
  }
}

/**
 * Resolves the active sub-path mount prefix ('/bot', '/bot-static', or '')
 * so multi-tenant links and SPA navigation stay inside '/bot/*' when hosted
 * under a sub-path (like https://aligillani.dev/bot).
 */
export function getMountPrefixFromLocation(
  pathname?: string,
  hostname?: string
): '' | '/bot' | '/bot-static' {
  const path = String(
    pathname !== undefined
      ? pathname
      : typeof window !== 'undefined'
      ? window.location.pathname || ''
      : ''
  ).toLowerCase();

  if (path === '/bot-static' || path.startsWith('/bot-static/')) {
    return '/bot-static';
  }
  if (path === '/bot' || path.startsWith('/bot/')) {
    return '/bot';
  }

  const host = String(
    hostname !== undefined
      ? hostname
      : typeof window !== 'undefined'
      ? window.location.hostname || ''
      : ''
  ).toLowerCase();

  if (host === 'aligillani.dev' || host.endsWith('.aligillani.dev')) {
    return '/bot';
  }

  return '';
}

/**
 * Strips any leading '/bot' or '/bot-static' mount prefix from a pathname
 * so route matching works identically at '/create' and '/bot/create'.
 */
export function stripMountPrefix(pathname: string): string {
  const raw = String(pathname || '/').trim() || '/';
  const lower = raw.toLowerCase();
  if (lower === '/bot-static' || lower === '/bot-static/') return '/';
  if (lower.startsWith('/bot-static/')) return raw.slice('/bot-static'.length) || '/';
  if (lower === '/bot' || lower === '/bot/') return '/';
  if (lower.startsWith('/bot/')) return raw.slice('/bot'.length) || '/';
  return raw;
}

/**
 * Converts a logical app path (e.g. '/create', '/dashboard', '/pair/mybot', '/bot')
 * into a URL path respecting the active mount prefix ('/bot' on aligillani.dev).
 */
export function buildMountedPath(
  logicalPath: string,
  pathname?: string,
  hostname?: string
): string {
  const clean = logicalPath.startsWith('/') ? logicalPath : `/${logicalPath}`;
  const prefix = getMountPrefixFromLocation(pathname, hostname);

  if (!prefix) {
    return clean;
  }

  if (clean === '/' || clean === '/bot' || clean === '/bot/') {
    return prefix;
  }
  if (clean.startsWith('/bot/') || clean.startsWith('/bot-static/')) {
    return clean;
  }
  return `${prefix}${clean}`;
}

