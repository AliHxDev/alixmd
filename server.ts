import 'dotenv/config';
import express from 'express';
import path from 'path';
import fs from 'fs';
import zlib from 'zlib';
import v8 from 'v8';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';
import dotenv from 'dotenv';
import dns from 'node:dns';
import net from 'node:net';

try {
  if (typeof dns.setDefaultResultOrder === 'function') {
    dns.setDefaultResultOrder('ipv4first');
  }
  if (typeof (net as any).setDefaultAutoSelectFamily === 'function') {
    (net as any).setDefaultAutoSelectFamily(false);
  }
} catch {}

dotenv.config({ override: false });

// Process crash resilience MUST be registered before heavy backend modules load
process.on('uncaughtException', (err: any) => {
  console.error('[MR ALI MD 24/7 Guardian] Caught uncaughtException:', err?.message || err);
});
process.on('unhandledRejection', (reason: any) => {
  console.error('[MR ALI MD 24/7 Guardian] Caught unhandledRejection:', reason?.message || reason);
});

// Lazy-loaded backend singletons so Heroku binds PORT immediately (<100ms, never hits R10 boot timeout)
let apiRouterRef: any = null;
let keepAliveServiceRef: any = null;
let isPlaceholderUrlFn: (rawUrl: string | null | undefined) => boolean = () => true;
let whatsappServiceRef: any = null;
let getImageBufferCacheStatsFn: () => any = () => ({ entries: 0, bytes: 0 });
let clusterBalancerRef: any = null;
let botDbRef: any = null;
let processBootInstanceId = `boot_${Date.now()}`;
let backendLoadError: Error | null = null;
let backendReady = false;
let backendReadyPromise: Promise<void> | null = null;

// Ensure bundled ffmpeg-static binary is available on PATH (Heroku-24 has no system ffmpeg by default)
try {
  const _req = createRequire(import.meta.url);
  const ffmpegStaticPath = _req('ffmpeg-static');
  if (typeof ffmpegStaticPath === 'string' && ffmpegStaticPath && fs.existsSync(ffmpegStaticPath)) {
    const ffmpegDir = path.dirname(ffmpegStaticPath);
    const currentPath = process.env.PATH || '';
    if (!currentPath.split(path.delimiter).includes(ffmpegDir)) {
      process.env.PATH = `${ffmpegDir}${path.delimiter}${currentPath}`;
    }
  }
} catch {}

const __filename = fileURLToPath(import.meta.url);
const __rawDir = path.dirname(__filename);
// When running pre-bundled dist/server.mjs in production, resolve project root one level up
const __dirname =
  path.basename(__rawDir) === 'dist' && fs.existsSync(path.resolve(__rawDir, '..', 'package.json'))
    ? path.resolve(__rawDir, '..')
    : __rawDir;

const app = express();
const isProd = process.env.NODE_ENV === 'production';
const isExplicitHerokuOrApiOnly =
  Boolean(process.env.DYNO) ||
  Boolean(process.env.HEROKU_APP_NAME) ||
  process.env.API_ONLY === 'true';
const distDir = path.resolve(__dirname, 'dist');
const hasBuiltDistSpa = fs.existsSync(path.join(distDir, 'index.html'));
const isHerokuProd =
  isExplicitHerokuOrApiOnly || (isProd && !hasBuiltDistSpa);
const cliPortIndex = process.argv.indexOf('--port');
const cliPortEqArg = process.argv.find((a) => a.startsWith('--port='))?.split('=')[1];
const cliPortArg =
  cliPortEqArg ||
  (cliPortIndex !== -1 && process.argv[cliPortIndex + 1] ? process.argv[cliPortIndex + 1] : undefined);
const rawEnvPort = process.env.PORT;
const isNginxCollision = Boolean(
  !isHerokuProd &&
    rawEnvPort &&
    process.env.NGINX_PORT &&
    rawEnvPort === process.env.NGINX_PORT
);
const PORT = parseInt(
  cliPortArg ||
    (isHerokuProd
      ? rawEnvPort || '3000'
      : isNginxCollision
      ? process.env.DEFAULT_APP_PORT || '3000'
      : rawEnvPort || '3000'),
  10
);

// Support larger image uploads (up to 25MB)
app.use(express.json({ limit: '25mb' }));
app.use(express.urlencoded({ extended: true, limit: '25mb' }));

// Ensure persistent uploads directory exists for custom menu pictures
const uploadsDir = path.resolve(process.cwd(), 'data', 'uploads');
if (!fs.existsSync(uploadsDir)) {
  fs.mkdirSync(uploadsDir, { recursive: true });
}
app.use('/uploads', express.static(uploadsDir));
app.use('/assets', express.static(path.resolve(__dirname, 'public', 'assets')));
app.get('/favicon.ico', (_req, res) => {
  const ico = path.resolve(__dirname, 'public', 'favicon.ico');
  if (fs.existsSync(ico)) return res.type('image/x-icon').sendFile(ico);
  const png48 = path.resolve(__dirname, 'public', 'assets', 'favicon-48x48.png');
  if (fs.existsSync(png48)) return res.type('image/png').sendFile(png48);
  res.status(404).end();
});
app.get('/favicon.png', (_req, res) => {
  const png192 = path.resolve(__dirname, 'public', 'assets', 'favicon-192x192.png');
  if (fs.existsSync(png192)) return res.type('image/png').sendFile(png192);
  res.status(404).end();
});
app.get('/apple-touch-icon.png', (_req, res) => {
  const apple = path.resolve(__dirname, 'public', 'assets', 'apple-touch-icon.png');
  if (fs.existsSync(apple)) return res.type('image/png').sendFile(apple);
  res.status(404).end();
});
app.get('/site.webmanifest', (_req, res) => {
  const manifest = path.resolve(__dirname, 'public', 'site.webmanifest');
  if (fs.existsSync(manifest)) return res.type('application/manifest+json').sendFile(manifest);
  res.status(404).end();
});
app.get('/robots.txt', (_req, res) => {
  const file = path.resolve(__dirname, 'public', 'robots.txt');
  if (fs.existsSync(file)) return res.type('text/plain').sendFile(file);
  res.type('text/plain').send('User-agent: *\nAllow: /\nSitemap: https://alixbot.site/sitemap.xml\n');
});
app.get('/sitemap.xml', (_req, res) => {
  const file = path.resolve(__dirname, 'public', 'sitemap.xml');
  if (fs.existsSync(file)) return res.type('application/xml').sendFile(file);
  res.status(404).end();
});
app.get(['/googlee24c5c34d5808843.html', '/bot/googlee24c5c34d5808843.html'], (_req, res) => {
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  const file = path.resolve(__dirname, 'public', 'googlee24c5c34d5808843.html');
  if (fs.existsSync(file)) return res.sendFile(file);
  res.send('google-site-verification: googlee24c5c34d5808843.html');
});

// CORS and Preflight handler so Vercel (aligillani.dev/bot & admin-panel) can call Render API freely
app.use((req, res, next) => {
  res.header('Access-Control-Allow-Origin', '*');
  res.header('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  res.header(
    'Access-Control-Allow-Headers',
    'Origin, X-Requested-With, Content-Type, Accept, Authorization, X-Cluster-Forwarded, X-Cluster-Timestamp, X-Cluster-Signature, X-Cluster-Target-Url, X-Cluster-Primary-Url'
  );
  if (req.method === 'OPTIONS') {
    return res.sendStatus(200);
  }
  next();
});

// Auto-detect public Heroku domain (e.g. *.herokuapp.com) and cluster worker identity hints from incoming requests
app.use((req, _res, next) => {
  const targetHeader = String(req.headers['x-cluster-target-url'] || '').split(',')[0].trim();
  const primaryHeader = String(req.headers['x-cluster-primary-url'] || '').split(',')[0].trim();
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
  const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim() || 'https';
  const candidateUrl =
    targetHeader && !isPlaceholderUrlFn(targetHeader)
      ? targetHeader
      : host && host.includes('.herokuapp.com') && !isPlaceholderUrlFn(host)
      ? `${proto}://${host}`
      : '';
  if (candidateUrl && keepAliveServiceRef) {
    clusterBalancerRef?.recordDetectedSelfOrigin(candidateUrl);
    keepAliveServiceRef.updateAutoDetectedUrl(candidateUrl);
  }
  if (primaryHeader && !isPlaceholderUrlFn(primaryHeader)) {
    clusterBalancerRef?.recordKnownPeerUrls([primaryHeader]);
    if (whatsappServiceRef && typeof whatsappServiceRef.onClusterIdentityHint === 'function') {
      void whatsappServiceRef.onClusterIdentityHint(candidateUrl || undefined, primaryHeader, {
        explicitClusterForwarding: true,
      });
    }
  }
  next();
});

let cachedCmdStatsRevision = -1;
let cachedCustomCommandsCount = 0;
let cachedTotalCommandsCount = 0;

// Public health check and ping endpoints for Render.com / Cloud VPS zero-downtime & cluster load-balancer
const healthResponse = () => {
  const mem = process.memoryUsage();
  const heapLimitMb = Math.round((v8.getHeapStatistics().heap_size_limit / (1024 * 1024)) * 10) / 10;
  const externalMb = Math.round((mem.external / (1024 * 1024)) * 10) / 10;
  const arrayBuffersMb = Math.round((mem.arrayBuffers / (1024 * 1024)) * 10) / 10;
  if (!backendReady || !whatsappServiceRef || !botDbRef || !clusterBalancerRef || !keepAliveServiceRef) {
    return {
      status: backendLoadError ? 'degraded' : 'ok',
      booting: !backendLoadError,
      message: backendLoadError ? 'Backend recovering' : 'API Booting',
      bot: 'MR ALI MD',
      instanceId: processBootInstanceId,
      connected: false,
      connectionState: 'connecting',
      activeSessions: 0,
      registeredSessions: 0,
      maxSessions: 50,
      timestamp: Date.now(),
      uptime: Math.floor(process.uptime()),
      memoryUsageMb: Math.round((mem.rss / (1024 * 1024)) * 10) / 10,
      heapUsedMb: Math.round((mem.heapUsed / (1024 * 1024)) * 10) / 10,
      heapLimitMb,
      externalMb,
      arrayBuffersMb,
      service: '24/7 Active',
    };
  }

  const botState = whatsappServiceRef.getStatus();
  const hw = clusterBalancerRef.getHardwareProfile();
  const cloudVault = whatsappServiceRef.getCloudVaultStatus();
  const currentRev = typeof botDbRef.getCommandsRevision === 'function' ? botDbRef.getCommandsRevision() : -1;
  if (currentRev !== cachedCmdStatsRevision || cachedCmdStatsRevision < 0) {
    const cmds = botDbRef.getCommands();
    let customCount = 0;
    for (let i = 0; i < cmds.length; i++) {
      if (cmds[i].is_js === 1) customCount++;
    }
    cachedCustomCommandsCount = customCount;
    cachedTotalCommandsCount = cmds.length;
    cachedCmdStatsRevision = currentRev;
  }
  const activeSessions = whatsappServiceRef.getActiveSessionCount();
  const registeredSessions = Math.max(
    activeSessions,
    whatsappServiceRef.getAllLocalSessionDetails().length
  );
  return {
    status: 'ok',
    message: 'API Working',
    bot: 'MR ALI MD',
    instanceId: processBootInstanceId,
    connected: botState.connected,
    connectionState: botState.connectionState,
    activeSessions,
    registeredSessions,
    maxSessions: whatsappServiceRef.getMaxLocalSessionCapacity(),
    syncHash: botDbRef.getClusterConfigSyncHash(),
    customCommandsCount: cachedCustomCommandsCount,
    totalCommandsCount: cachedTotalCommandsCount,
    detectedRamMb: hw.detectedRamMb,
    provider: hw.provider,
    hardware: hw,
    timestamp: Date.now(),
    uptime: Math.floor(process.uptime()),
    memoryUsageMb: Math.round((mem.rss / (1024 * 1024)) * 10) / 10,
    heapUsedMb: Math.round((mem.heapUsed / (1024 * 1024)) * 10) / 10,
    heapLimitMb,
    externalMb,
    arrayBuffersMb,
    imageCache: getImageBufferCacheStatsFn(),
    cloudVault: {
      configured: Boolean(cloudVault?.configured),
    },
    keepAlive: keepAliveServiceRef.getStatus().enabled,
    service: '24/7 Active',
  };
};

app.get('/health', (_req, res) => res.json(healthResponse()));
app.get('/ping', (_req, res) => res.json(healthResponse()));
app.get('/api/health', (_req, res) => res.json(healthResponse()));
app.get('/api/ping', (_req, res) => res.json(healthResponse()));
app.get('/api', (_req, res) => res.json(healthResponse()));

// Lightweight async gzip compression for JSON/text API responses >= 1KB (never blocks event loop on large payloads)
app.use('/api', (req, res, next) => {
  const acceptEncoding = String(req.headers['accept-encoding'] || '');
  if (!acceptEncoding.includes('gzip')) {
    return next();
  }
  const origJson = res.json.bind(res);
  res.json = ((body: any) => {
    try {
      if (res.headersSent || res.getHeader('Content-Encoding')) {
        return origJson(body);
      }
      const rawStr = JSON.stringify(body);
      if (!rawStr || rawStr.length < 1024) {
        return origJson(body);
      }
      const rawBuf = Buffer.from(rawStr, 'utf8');
      zlib.gzip(rawBuf, { level: 1 }, (err, gz) => {
        if (err || !gz || res.headersSent) {
          if (!res.headersSent) {
            origJson(body);
          }
          return;
        }
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Content-Encoding', 'gzip');
        res.setHeader('Vary', 'Accept-Encoding');
        res.setHeader('Content-Length', String(gz.length));
        res.send(gz);
      });
      return res;
    } catch {
      return origJson(body);
    }
  }) as any;
  next();
});

// API endpoints (await brief async boot if a request arrives within the first second after bind)
app.use('/api', (req, res, next) => {
  if (backendReady && apiRouterRef) {
    return apiRouterRef(req, res, next);
  }
  const wait = backendReadyPromise || Promise.resolve();
  wait
    .then(() => {
      if (apiRouterRef) return apiRouterRef(req, res, next);
      return res.status(503).json({ success: false, error: 'Server is warming up. Please retry in a second.' });
    })
    .catch((err) => next(err));
});

// Serve standalone lightweight '/bot' folder (contains both /bot and /bot/admin for aligillani.dev)
function resolveBotBundleDir(): string {
  const rootBotDir = path.resolve(__dirname, 'bot');
  const distBotDir = path.resolve(__dirname, 'dist', 'bot');
  const rootAdminHtml = path.join(rootBotDir, 'admin', 'index.html');
  const distAdminHtml = path.join(distBotDir, 'admin', 'index.html');
  try {
    if (fs.existsSync(distAdminHtml)) {
      if (!fs.existsSync(rootAdminHtml)) return distBotDir;
      const distMtime = fs.statSync(distAdminHtml).mtimeMs;
      const rootMtime = fs.statSync(rootAdminHtml).mtimeMs;
      if (distMtime >= rootMtime) return distBotDir;
    }
  } catch {
    // Fallback to rootBotDir
  }
  return rootBotDir;
}

const sendNoCacheHtml = (res: express.Response, filePath: string) => {
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  res.setHeader('CDN-Cache-Control', 'no-store');
  res.setHeader('Vercel-CDN-Cache-Control', 'no-store');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  res.sendFile(filePath);
};

// Direct handlers for /bot/admin, /bot, and all /bot/* SPA sub-routes so Vercel/Cloudflare proxies never cache stale HTML or 404
for (const mountPath of ['/bot', '/bot-static']) {
  app.get([`${mountPath}/admin`, `${mountPath}/admin/`], (_req, res, next) => {
    const filePath = path.join(resolveBotBundleDir(), 'admin', 'index.html');
    if (fs.existsSync(filePath)) return sendNoCacheHtml(res, filePath);
    next();
  });

  app.get(`${mountPath}/config.js`, (_req, res, next) => {
    const filePath = path.join(resolveBotBundleDir(), 'config.js');
    if (fs.existsSync(filePath)) {
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.setHeader('CDN-Cache-Control', 'no-store');
      res.setHeader('Vercel-CDN-Cache-Control', 'no-store');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
      return res.sendFile(filePath);
    }
    next();
  });

  app.get(
    [
      mountPath,
      `${mountPath}/`,
      `${mountPath}/create`,
      `${mountPath}/create/`,
      `${mountPath}/signup`,
      `${mountPath}/signup/`,
      `${mountPath}/login`,
      `${mountPath}/login/`,
      `${mountPath}/dashboard`,
      `${mountPath}/dashboard/`,
      `${mountPath}/admindemohx`,
      `${mountPath}/admindemohx/`,
      `${mountPath}/studio`,
      `${mountPath}/studio/`,
      `${mountPath}/pair/:slug`,
      `${mountPath}/pair/:slug/`,
    ],
    (_req, res, next) => {
      const filePath = path.join(resolveBotBundleDir(), 'index.html');
      if (fs.existsSync(filePath)) return sendNoCacheHtml(res, filePath);
      next();
    }
  );

  app.use(mountPath, (req, res, next) => {
    const hasVersionParam = typeof req.query?.v === 'string' && req.query.v.length > 0;
    express.static(resolveBotBundleDir(), {
      etag: true,
      lastModified: true,
      setHeaders: (resp, filePath) => {
        if (filePath.endsWith('.html') || filePath.endsWith('config.js')) {
          resp.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
          resp.setHeader('CDN-Cache-Control', 'no-store');
          resp.setHeader('Vercel-CDN-Cache-Control', 'no-store');
          resp.setHeader('Pragma', 'no-cache');
          resp.setHeader('Expires', '0');
        } else if (filePath.endsWith('.js') || filePath.endsWith('.css')) {
          if (hasVersionParam) {
            resp.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          } else {
            resp.setHeader('Cache-Control', 'no-cache, must-revalidate');
          }
        }
      },
    })(req, res, (err?: any) => {
      if (err) return next(err);
      // SPA fallback for any clean sub-route under /bot/* unless requesting a missing static asset file
      const reqPath = (req.path || '').toLowerCase();
      if (!/\.(js|css|map|png|jpg|jpeg|webp|svg|ico|json|txt|woff2?)$/i.test(reqPath)) {
        const filePath = path.join(resolveBotBundleDir(), 'index.html');
        if (fs.existsSync(filePath)) return sendNoCacheHtml(res, filePath);
      }
      next();
    });
  });
}

// Serve Multi-Tenant Platform routes (/admin, /create, /signup, /login, /dashboard, /admindemohx, /studio, /pair/:slug, /config.js) in production / Heroku
if (isProd || isExplicitHerokuOrApiOnly) {
  app.get('/config.js', (_req, res, next) => {
    const filePath = path.join(resolveBotBundleDir(), 'config.js');
    if (fs.existsSync(filePath)) {
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, must-revalidate');
      return res.sendFile(filePath);
    }
    next();
  });

  app.get(['/admin', '/admin/'], (_req, res, next) => {
    const adminHtml = path.join(resolveBotBundleDir(), 'admin', 'index.html');
    const distHtml = path.join(distDir, 'index.html');
    if (fs.existsSync(adminHtml)) return sendNoCacheHtml(res, adminHtml);
    if (fs.existsSync(distHtml)) return sendNoCacheHtml(res, distHtml);
    next();
  });

  app.get(
    [
      '/create',
      '/create/',
      '/signup',
      '/signup/',
      '/login',
      '/login/',
      '/dashboard',
      '/dashboard/',
      '/admindemohx',
      '/admindemohx/',
      '/studio',
      '/studio/',
      '/pair/:slug',
      '/pair/:slug/',
    ],
    (_req, res, next) => {
      const distHtml = path.join(distDir, 'index.html');
      const botHtml = path.join(resolveBotBundleDir(), 'index.html');
      if (fs.existsSync(botHtml)) return sendNoCacheHtml(res, botHtml);
      if (fs.existsSync(distHtml)) return sendNoCacheHtml(res, distHtml);
      next();
    }
  );
}

// Ultra-lightweight Heroku API status page HTML
function renderMinimalApiWorkingHtml(originUrl: string): string {
  const botState = whatsappServiceRef
    ? whatsappServiceRef.getStatus()
    : { connected: false, connectionState: 'connecting' };
  const keepAliveEnabled = keepAliveServiceRef ? keepAliveServiceRef.getStatus().enabled : true;
  const uptimeSec = Math.floor(process.uptime());
  const h = Math.floor(uptimeSec / 3600);
  const m = Math.floor((uptimeSec % 3600) / 60);
  const s = uptimeSec % 60;
  const uptimeStr = `${h}h ${m}m ${s}s`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>AliXBot — Ali Gillani WhatsApp MD Bot Server</title>
  <meta name="google-site-verification" content="yLiHFKvwEDyED7ss8N_cOEGgszWAiyOSJGQPTCA1-HY" />
  <meta name="application-name" content="AliXBot — by Ali Gillani" />
  <meta property="og:site_name" content="AliXBot — by Ali Gillani" />
  <meta property="og:image" content="${originUrl}/assets/alixbot-og-banner.png" />
  <link rel="icon" href="/favicon.ico" sizes="48x48" />
  <link rel="icon" type="image/png" sizes="192x192" href="/assets/favicon-192x192.png" />
  <link rel="apple-touch-icon" sizes="180x180" href="/assets/apple-touch-icon.png" />
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      background: #050811;
      color: #f1f5f9;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, monospace;
      min-height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 20px;
    }
    .card {
      max-width: 520px;
      width: 100%;
      background: #0b1120;
      border: 1px solid rgba(16, 185, 129, 0.35);
      border-radius: 18px;
      padding: 28px;
      box-shadow: 0 0 40px -10px rgba(16, 185, 129, 0.2);
      text-align: center;
    }
    .logo-wrap {
      width: 72px;
      height: 72px;
      margin: 0 auto 14px;
      border-radius: 18px;
      overflow: hidden;
      border: 2px solid rgba(96, 165, 250, 0.5);
      box-shadow: 0 10px 25px -5px rgba(37, 99, 235, 0.35);
    }
    .logo-wrap img {
      width: 100%;
      height: 100%;
      object-fit: cover;
      display: block;
    }
    .badge {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      background: rgba(16, 185, 129, 0.12);
      border: 1px solid rgba(16, 185, 129, 0.4);
      color: #34d399;
      padding: 6px 14px;
      border-radius: 999px;
      font-size: 13px;
      font-weight: 700;
      margin-bottom: 16px;
    }
    .dot {
      width: 9px;
      height: 9px;
      background: #10b981;
      border-radius: 50%;
      box-shadow: 0 0 10px #10b981;
    }
    h1 { font-size: 24px; font-weight: 800; color: #ffffff; margin-bottom: 6px; }
    p.sub { font-size: 13px; color: #94a3b8; margin-bottom: 20px; }
    .grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 10px;
      text-align: left;
      margin-bottom: 20px;
    }
    .stat {
      background: #050811;
      border: 1px solid #1e293b;
      border-radius: 12px;
      padding: 12px;
    }
    .stat-label { font-size: 11px; color: #64748b; text-transform: uppercase; }
    .stat-val { font-size: 14px; font-weight: 700; color: #e2e8f0; margin-top: 4px; }
    .url-box {
      background: #050811;
      border: 1px solid #1e293b;
      border-radius: 10px;
      padding: 10px 12px;
      font-size: 12px;
      color: #34d399;
      word-break: break-all;
      margin-bottom: 18px;
    }
    .btns {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      justify-content: center;
    }
    a.btn {
      text-decoration: none;
      font-size: 12px;
      font-weight: 700;
      padding: 10px 14px;
      border-radius: 10px;
      background: #1e293b;
      color: #e2e8f0;
      border: 1px solid #334155;
    }
    a.btn-primary {
      background: rgba(16, 185, 129, 0.15);
      color: #34d399;
      border-color: rgba(16, 185, 129, 0.4);
    }
  </style>
</head>
<body>
  <div class="card">
    <div class="logo-wrap"><img src="/assets/alixbot-logo.png" alt="AliXBot — by Ali Gillani" /></div>
    <div class="badge"><span class="dot"></span> HEROKU SERVER ONLINE • FULL SPEED</div>
    <h1>AliXBot — by Ali Gillani</h1>
    <p class="sub">24/7 Ali Gillani WhatsApp MD Bot engine running at full speed for multi-device pairing.</p>
    <div class="grid">
      <div class="stat">
        <div class="stat-label">WhatsApp Socket</div>
        <div class="stat-val">${botState.connected ? '🟢 Connected' : botState.connectionState === 'connecting' ? '🔄 Reconnecting...' : '🟡 Ready to Pair'}</div>
      </div>
      <div class="stat">
        <div class="stat-label">Privacy &amp; Security</div>
        <div class="stat-val">🔒 End-to-End Protected</div>
      </div>
      <div class="stat">
        <div class="stat-label">Server Uptime</div>
        <div class="stat-val">${uptimeStr}</div>
      </div>
      <div class="stat">
        <div class="stat-label">24/7 Keep-Alive</div>
        <div class="stat-val">${keepAliveEnabled ? '🟢 Enabled' : 'Paused'}</div>
      </div>
    </div>
    <div class="url-box">API Status: Online · Ready for Multi-Device Pairing</div>
    <div class="btns">
      <a class="btn btn-primary" href="/bot">📱 Open Pairing Portal</a>
    </div>
  </div>
</body>
</html>`;
}

async function startServer() {
  let viteServer: any = null;

  if (!isProd && !isExplicitHerokuOrApiOnly) {
    // Initialize Vite middleware concurrently with HMR/watcher disabled so port 3000
    // binds immediately without port 24678 WebSocket collisions or file-watcher startup delays.
    if (process.env.ENABLE_HMR !== 'true' && process.env.DISABLE_HMR === undefined) {
      process.env.DISABLE_HMR = 'true';
    }
    const viteReadyPromise = import('vite')
      .then(({ createServer }) =>
        createServer({
          server: {
            middlewareMode: true,
            allowedHosts: true,
            hmr: process.env.DISABLE_HMR === 'true' ? false : undefined,
            ws: process.env.DISABLE_HMR === 'true' ? false : undefined,
            watch: process.env.DISABLE_HMR === 'true' ? null : undefined,
          },
          appType: 'spa',
        })
      )
      .then((vite) => {
        viteServer = vite;
        return vite;
      })
      .catch((err) => {
        console.error('[MR ALI MD] Vite middleware init error:', err?.message || err);
        return null;
      });

    app.use((req, res, next) => {
      viteReadyPromise
        .then((vite) => {
          if (vite?.middlewares) {
            return vite.middlewares(req, res, next);
          }
          if (hasBuiltDistSpa) {
            return express.static(distDir)(req, res, () => {
              res.sendFile(path.join(distDir, 'index.html'));
            });
          }
          return next();
        })
        .catch(next);
    });
  } else if (!isHerokuProd && hasBuiltDistSpa) {
    // Serve built React SPA in generic/AI Studio production deployments
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    // On Heroku / API-only production: serve lightweight status & direct links to /bot and /bot/admin
    app.get('*', (req, res) => {
      const host = (req.headers['x-forwarded-host'] || req.headers.host || `localhost:${PORT}`) as string;
      const proto = (req.headers['x-forwarded-proto'] || req.protocol || 'https') as string;
      const originUrl = `${proto}://${host}`;
      if (req.headers.accept && req.headers.accept.includes('application/json') && !req.headers.accept.includes('text/html')) {
        return res.json(healthResponse());
      }
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.send(renderMinimalApiWorkingHtml(originUrl));
    });
  }

  const httpServer = app.listen(PORT, '0.0.0.0', () => {
    console.log(`[MR ALI MD] Heroku Full-Speed Bot & API Server bound immediately on http://0.0.0.0:${PORT}`);
  });

  httpServer.on('error', (err: any) => {
    console.error('[MR ALI MD] HTTP server socket error:', err?.message || err);
    if (err?.code === 'EADDRINUSE') {
      process.exit(1);
    }
  });

  // Prevent Heroku router (55s) / AWS ALB (60s) premature connection resets (random 502/503s)
  httpServer.keepAliveTimeout = 65_000;
  httpServer.headersTimeout = 66_000;

  async function initBackendModules() {
    try {
      const [
        routesMod,
        keepAliveMod,
        whatsappMod,
        clusterMod,
        dbMod,
        cloudMod,
      ] = await Promise.all([
        import('./src/server/routes.ts'),
        import('./src/server/keepAlive.ts'),
        import('./src/server/whatsapp.ts'),
        import('./src/server/clusterBalancer.ts'),
        import('./src/server/db.ts'),
        import('./src/server/sessionCloudSync.ts'),
      ]);

      apiRouterRef = routesMod.apiRouter;
      keepAliveServiceRef = keepAliveMod.keepAliveService;
      isPlaceholderUrlFn = keepAliveMod.isPlaceholderUrl;
      whatsappServiceRef = whatsappMod.whatsappService;
      getImageBufferCacheStatsFn = whatsappMod.getImageBufferCacheStats;
      clusterBalancerRef = clusterMod.clusterBalancer;
      botDbRef = dbMod.botDb;
      processBootInstanceId = cloudMod.PROCESS_BOOT_INSTANCE_ID;

      keepAliveMod.registerWhatsAppService(whatsappMod.whatsappService);
      keepAliveMod.keepAliveService.start();
      backendLoadError = null;
      backendReady = true;
    } catch (err: any) {
      backendLoadError = err instanceof Error ? err : new Error(String(err));
      console.error('[MR ALI MD] Backend module initialization notice:', backendLoadError.message);
    }
  }

  backendReadyPromise = initBackendModules();

  // Graceful handoff for Heroku dyno restarts (30s SIGTERM window): flush all primary & secondary
  // WhatsApp sessions to SQLite + encrypted Cloud Vault and close sockets cleanly so
  // the new container resumes every user immediately without 440 conflict or re-pairing.
  let shuttingDown = false;
  const handleShutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    const shutdownDeadlineMs = isHerokuProd ? 20_000 : 2_500;
    const forceExitTimer = setTimeout(() => {
      process.exit(0);
    }, shutdownDeadlineMs);
    if (typeof forceExitTimer.unref === 'function') forceExitTimer.unref();

    console.log(`[MR ALI MD] Received ${signal}. Flushing sessions & closing sockets cleanly...`);
    try {
      await Promise.allSettled([
        whatsappServiceRef && typeof whatsappServiceRef.gracefulShutdown === 'function'
          ? whatsappServiceRef.gracefulShutdown(signal)
          : Promise.resolve(),
        viteServer && typeof viteServer.close === 'function' ? viteServer.close() : Promise.resolve(),
      ]);
    } catch (err: any) {
      console.error('[MR ALI MD] Graceful shutdown error:', err?.message || err);
    }
    try {
      if (botDbRef && typeof botDbRef.close === 'function') {
        botDbRef.close();
      }
    } catch {}
    try {
      if (typeof (httpServer as any).closeAllConnections === 'function') {
        (httpServer as any).closeAllConnections();
      }
      httpServer.close(() => {
        clearTimeout(forceExitTimer);
        process.exit(0);
      });
      setTimeout(() => process.exit(0), 1000).unref();
    } catch {
      process.exit(0);
    }
  };

  process.on('SIGTERM', () => {
    void handleShutdown('SIGTERM');
  });
  process.on('SIGINT', () => {
    void handleShutdown('SIGINT');
  });
}

startServer().catch((err) => {
  console.error('[MR ALI MD] Failed to start server:', err);
  process.exit(1);
});
