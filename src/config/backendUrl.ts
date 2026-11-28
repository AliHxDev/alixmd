/**
 * ============================================================================
 * 👇 AAPKA LIVE RENDER BACKEND URL YAHAN SET KAR DIYA GAYA HAI 👇
 * ============================================================================
 */
export const LIVE_RENDER_BACKEND_URL = 'https://alixmd-7de8.onrender.com';

export const RENDER_BACKEND_URL: string =
  (typeof window !== 'undefined' &&
    ((window as any).BOT_CONFIG?.BACKEND_API_URL || (window as any).BOT_BACKEND_URL)) ||
  ((import.meta as any).env?.VITE_BACKEND_URL as string) ||
  LIVE_RENDER_BACKEND_URL;

const STORAGE_KEY = 'ali_md_render_backend_url';

/**
 * Checks if the current browser tab is running on the backend server itself
 * (Render.com instance, localhost, or AI Studio Cloud Run container).
 */
function isRunningOnBackendOrigin(): boolean {
  if (typeof window === 'undefined') return true;
  const host = (window.location.hostname || '').toLowerCase();
  return (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host.endsWith('.onrender.com') ||
    host.endsWith('.run.app')
  );
}

/**
 * Returns the active backend base URL (trimmed, without trailing slash).
 * - If user explicitly saved a custom URL in localStorage, uses that.
 * - If running on Vercel (e.g. aligillani.dev or *.vercel.app), uses https://alixmd-7de8.onrender.com.
 * - If running directly on the backend server (Render / localhost / preview), uses same-origin ('') for zero-latency local routing.
 */
export function getBackendBaseUrl(): string {
  const onBackendOrigin = isRunningOnBackendOrigin();

  if (typeof window !== 'undefined') {
    try {
      const saved = (localStorage.getItem(STORAGE_KEY) || '').trim().replace(/\/+$/, '');
      const isInvalidSaved =
        !saved ||
        !/^https?:\/\//i.test(saved) ||
        saved.includes('your-') ||
        (!onBackendOrigin && (saved.includes('localhost') || saved.includes('127.0.0.1')));
      if (!isInvalidSaved) {
        return saved;
      }
    } catch {
      // ignore storage errors
    }
  }

  if (onBackendOrigin) {
    return '';
  }

  const runtimeConfigured =
    (typeof window !== 'undefined' &&
      ((window as any).BOT_CONFIG?.BACKEND_API_URL || (window as any).BOT_BACKEND_URL)) ||
    RENDER_BACKEND_URL ||
    LIVE_RENDER_BACKEND_URL;

  return String(runtimeConfigured).trim().replace(/\/+$/, '');
}

/**
 * Saves or clears a custom Render backend URL in browser storage.
 */
export function setSavedBackendBaseUrl(url: string): void {
  if (typeof window === 'undefined') return;
  try {
    const clean = String(url || '').trim().replace(/\/+$/, '');
    if (!clean) {
      localStorage.removeItem(STORAGE_KEY);
    } else {
      localStorage.setItem(STORAGE_KEY, clean);
    }
  } catch {
    // ignore storage errors
  }
}

/**
 * Resolves any '/api/...' path to the configured Render backend URL.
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
 * Safe wrapper around window.fetch that automatically prepends RENDER_BACKEND_URL
 * to any '/api/...' or '/uploads/...' request when hosted on Vercel.
 */
export function apiFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const target = typeof input === 'string' ? resolveApiUrl(input) : input;
  return window.fetch(target, init);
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
