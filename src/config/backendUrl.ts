/**
 * ============================================================================
 * 👇 1 SINGLE PLACE TO SET YOUR RENDER BACKEND URL 👇
 * ============================================================================
 * Jab aap bot backend ko Render.com (ya Railway/Koyeb) par host karein,
 * to apna Render URL neechay RENDER_BACKEND_URL me paste kar dein.
 *
 * Example:
 *   export const RENDER_BACKEND_URL = 'https://ali-md-bot.onrender.com';
 *
 * Agar empty ('') chhorhenge to same-domain (/api/...) use hoga (e.g. jab Render
 * par direct khola ho ya local dev me).
 */
export const RENDER_BACKEND_URL: string =
  (typeof window !== 'undefined' && (window as any).BOT_BACKEND_URL) ||
  ((import.meta as any).env?.VITE_BACKEND_URL as string) ||
  '';

const STORAGE_KEY = 'ali_md_render_backend_url';

/**
 * Returns the active backend base URL (trimmed, without trailing slash).
 */
export function getBackendBaseUrl(): string {
  const configured = String(RENDER_BACKEND_URL || '').trim().replace(/\/+$/, '');
  if (configured) return configured;

  if (typeof window !== 'undefined') {
    try {
      const saved = (localStorage.getItem(STORAGE_KEY) || '').trim().replace(/\/+$/, '');
      if (saved && /^https?:\/\//i.test(saved)) {
        return saved;
      }
    } catch {
      // ignore storage errors
    }
  }
  return '';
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
  if (pathOrUrl.startsWith('/api/') || pathOrUrl === '/api' || pathOrUrl.startsWith('/uploads/')) {
    return `${base}${pathOrUrl}`;
  }
  return pathOrUrl;
}

/**
 * Safe wrapper around window.fetch that automatically prepends RENDER_BACKEND_URL
 * to any '/api/...' or '/uploads/...' request.
 */
export function apiFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const target = typeof input === 'string' ? resolveApiUrl(input) : input;
  return window.fetch(target, init);
}

/**
 * Safely attempts to install a global fetch interceptor where allowed by the browser,
 * without throwing in iframe environments where window.fetch has only a getter.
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
    // In sandboxed iframes where window.fetch is a non-configurable getter,
    // apiFetch() / resolveApiUrl() handles routing safely without mutating window.fetch.
  }
}
