import express from 'express';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import { apiRouter } from './src/server/routes.js';
import { keepAliveService, registerWhatsAppService, isPlaceholderUrl } from './src/server/keepAlive.ts';
import { whatsappService } from './src/server/whatsapp.ts';

dotenv.config({ override: true });

// Bridge WhatsApp socket presence with 24/7 KeepAlive worker
registerWhatsAppService(whatsappService);

// Process crash resilience: catch uncaught errors to ensure 24/7 continuous uptime
process.on('uncaughtException', (err: any) => {
  console.error('[ALI-MD BOT 24/7 Guardian] Caught uncaughtException:', err?.message || err);
});
process.on('unhandledRejection', (reason: any) => {
  console.error('[ALI-MD BOT 24/7 Guardian] Caught unhandledRejection:', reason?.message || reason);
});

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = parseInt(process.env.PORT || '3000', 10);
const isProd = process.env.NODE_ENV === 'production';

// Support larger image uploads (up to 25MB)
app.use(express.json({ limit: '25mb' }));
app.use(express.urlencoded({ extended: true, limit: '25mb' }));

// Ensure persistent uploads directory exists for custom menu pictures
const uploadsDir = path.resolve(process.cwd(), 'data', 'uploads');
if (!fs.existsSync(uploadsDir)) {
  fs.mkdirSync(uploadsDir, { recursive: true });
}
app.use('/uploads', express.static(uploadsDir));

// Public health check and ping endpoints for Render.com zero-downtime & external monitors
const healthResponse = () => ({
  status: 'ok',
  bot: 'ALI-MD BOT',
  timestamp: Date.now(),
  uptime: process.uptime(),
  keepAlive: keepAliveService.getStatus().enabled,
  service: '24/7 Active',
});

app.get('/health', (_req, res) => res.json(healthResponse()));
app.get('/ping', (_req, res) => res.json(healthResponse()));
app.get('/api/health', (_req, res) => res.json(healthResponse()));
app.get('/api/ping', (_req, res) => res.json(healthResponse()));

// CORS and Preflight handler for AI Studio iframe & proxy environments
app.use((req, res, next) => {
  res.header('Access-Control-Allow-Origin', '*');
  res.header('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  res.header('Access-Control-Allow-Headers', 'Origin, X-Requested-With, Content-Type, Accept, Authorization');
  if (req.method === 'OPTIONS') {
    return res.sendStatus(200);
  }
  next();
});

// Auto-detect public hosting domain (e.g. *.onrender.com) from incoming requests
app.use((req, _res, next) => {
  const host = (req.headers['x-forwarded-host'] || req.headers.host || '') as string;
  const proto = (req.headers['x-forwarded-proto'] || req.protocol || 'https') as string;
  if (host && host.includes('.onrender.com') && !isPlaceholderUrl(host)) {
    keepAliveService.updateAutoDetectedUrl(`${proto}://${host}`);
  }
  next();
});

// API endpoints
app.use('/api', apiRouter);

async function startServer() {
  if (!isProd) {
    // In development mode, mount Vite middlewares
    const { createServer } = await import('vite');
    const vite = await createServer({
      server: {
        middlewareMode: true,
        allowedHosts: true,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    // In production mode, serve built static files
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`[ALI-MD BOT] Server running on http://0.0.0.0:${PORT}`);
    // Start 24/7 Keep-Alive self-pinger worker
    keepAliveService.start();
  });
}

startServer().catch((err) => {
  console.error('[ALI-MD BOT] Failed to start server:', err);
  process.exit(1);
});
