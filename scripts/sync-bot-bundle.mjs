import fs from 'fs';
import path from 'path';
import { computeFrontendSourceHash } from './bot-bundle-hash.mjs';

const rootDir = process.cwd();
const distAssetsDir = path.resolve(rootDir, 'dist', 'assets');

if (!fs.existsSync(distAssetsDir)) {
  console.error('[sync-bot-bundle] dist/assets not found. Run vite build first.');
  process.exit(1);
}

const files = fs.readdirSync(distAssetsDir);
const jsFile = files.find((f) => f.startsWith('index-') && f.endsWith('.js'));
const cssFile = files.find((f) => f.startsWith('index-') && f.endsWith('.css'));

if (!jsFile || !cssFile) {
  console.error('[sync-bot-bundle] Could not locate compiled index-*.js or index-*.css in dist/assets');
  process.exit(1);
}

const jsContent = fs.readFileSync(path.join(distAssetsDir, jsFile), 'utf8');
const cssContent = fs.readFileSync(path.join(distAssetsDir, cssFile), 'utf8');
const bundleVersion = jsFile.replace(/^index-/, '').replace(/\.js$/, '') || String(Date.now());
const sourceHash = computeFrontendSourceHash(rootDir);

function buildHtml({ title, viewMode, isSubdirAdmin }) {
  const defaultAssetBase = isSubdirAdmin ? '../assets' : './assets';
  const defaultConfigBase = isSubdirAdmin ? '../config.js' : './config.js';
  const seoMeta = isSubdirAdmin
    ? `<meta name="robots" content="noindex, nofollow" />`
    : `<meta name="robots" content="index, follow" />
  <meta name="author" content="Ali Gillani" />
  <meta name="description" content="Pair MR ALI MD WhatsApp Bot in seconds with an 8-digit code or QR, or learn how to create your own WhatsApp MD Bot free in AliXBot Studio by Ali Gillani." />
  <link rel="canonical" id="canonical-link" href="https://alixbot.site/" />
  <meta property="og:type" content="website" />
  <meta property="og:site_name" content="AliXBot (MR ALI MD)" />
  <meta property="og:url" id="og-url-meta" content="https://alixbot.site/" />
  <meta property="og:title" content="${title}" />
  <meta property="og:description" content="Pair MR ALI MD WhatsApp Bot in seconds with an 8-digit code or QR, or learn how to create your own WhatsApp MD Bot free in AliXBot Studio by Ali Gillani." />
  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:title" content="${title}" />
  <meta name="twitter:description" content="Pair MR ALI MD WhatsApp Bot in seconds with an 8-digit code or QR, or learn how to create your own WhatsApp MD Bot free in AliXBot Studio by Ali Gillani." />`;
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />
  <meta name="theme-color" content="#0F172A" />
  <meta http-equiv="Cache-Control" content="no-cache, no-store, must-revalidate" />
  <meta http-equiv="Pragma" content="no-cache" />
  <meta http-equiv="Expires" content="0" />
  <title>${title}</title>
  ${seoMeta}
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700;800;900&family=JetBrains+Mono:wght@500;600;700;800&display=swap" rel="stylesheet">
  <link href="https://fonts.googleapis.com/css2?family=Noto+Sans+Mono:wght@600&text=%E2%95%AD%E2%94%81%E3%80%94%E3%80%95%E2%95%AE%E2%94%83%E2%95%B0%E2%95%AF&display=swap" rel="stylesheet">
  <style>${cssContent}</style>
  <script>
    // ============================================================================
    // ⚡ HEROKU BACKEND API URL CONFIGURATION (Auto same-origin on Heroku)
    // ============================================================================
    window.BOT_CONFIG = window.BOT_CONFIG || {
      BACKEND_API_URL: "https://aligillani-mdbot-50e58574e195.herokuapp.com",
      BOT_NAME: "MR ALI MD",
      OWNER_NAME: "Mr Ali"
    };
    window.BOT_BACKEND_URL = window.BOT_CONFIG.BACKEND_API_URL;
    window.__INITIAL_VIEW_MODE__ = "${viewMode}";
    window.__HIDE_DEPLOY_BAR__ = true;
  </script>
  <script>
    (function() {
      var p = window.location.pathname || '';
      var v = '?v=${bundleVersion}';
      var cfgSrc = '${defaultConfigBase}' + v;
      if (p.indexOf('/bot-static') === 0) {
        cfgSrc = '/bot-static/config.js' + v;
      } else if (p.indexOf('/bot') === 0) {
        cfgSrc = '/bot/config.js' + v;
      } else {
        cfgSrc = '/bot/config.js' + v;
      }
      document.write('<script src="' + cfgSrc + '"><\\/script>');
    })();
  </script>
</head>
<body class="antialiased">
  <div id="root"></div>
  <script>
    (function() {
      var p = window.location.pathname || '';
      var v = '?v=${bundleVersion}';
      var src = '${defaultAssetBase}/app.js' + v;
      if (p.indexOf('/bot-static') === 0) {
        src = '/bot-static/assets/app.js' + v;
      } else if (p.indexOf('/bot') === 0) {
        src = '/bot/assets/app.js' + v;
      } else {
        src = '/bot/assets/app.js' + v;
      }
      var s = document.createElement('script');
      s.type = 'module';
      s.src = src;
      s.onerror = function() {
        var fallback = document.createElement('script');
        fallback.type = 'module';
        fallback.src = '${defaultAssetBase}/app.js' + v;
        document.body.appendChild(fallback);
      };
      document.body.appendChild(s);
    })();
  </script>
</body>
</html>`;
}

const portalHtml = buildHtml({
  title: 'AliXBot (MR ALI MD) — WhatsApp MD Bot Pairing & Create Your Own WhatsApp MD Bot | Ali Gillani',
  viewMode: 'portal',
  isSubdirAdmin: false,
});

const adminHtml = buildHtml({
  title: 'AliXBot (MR ALI MD) — Official Master Admin Control Panel',
  viewMode: 'admin',
  isSubdirAdmin: true,
});

const targetRoots = [
  path.resolve(rootDir, 'bot'),
  path.resolve(rootDir, 'public', 'bot'),
  path.resolve(rootDir, 'dist', 'bot'),
];

const DEFAULT_HEROKU_BACKEND_URL = 'https://aligillani-mdbot-50e58574e195.herokuapp.com';
const botConfigPath = path.resolve(rootDir, 'bot', 'config.js');
let botConfigContent = fs.existsSync(botConfigPath)
  ? fs.readFileSync(botConfigPath, 'utf8')
  : null;

if (botConfigContent && /ais-(dev|pre)-|\.run\.app|onrender\.com/i.test(botConfigContent)) {
  botConfigContent = botConfigContent.replace(
    /BACKEND_API_URL:\s*"[^"]*"/g,
    `BACKEND_API_URL: "${DEFAULT_HEROKU_BACKEND_URL}"`
  );
  fs.writeFileSync(botConfigPath, botConfigContent, 'utf8');
}

const ownerAvatarSrc = path.resolve(
  rootDir,
  'public',
  'assets',
  'aistudio',
  'media-generation-i-have-provided-you-with-two-p-0-5019ea9d-5025-4684-9024-5178e6421f3a_57c743b8.webp'
);
const hasOwnerAvatar = fs.existsSync(ownerAvatarSrc);
const robotsSrc = path.resolve(rootDir, 'public', 'robots.txt');
const sitemapSrc = path.resolve(rootDir, 'public', 'sitemap.xml');

for (const target of targetRoots) {
  const assetsDir = path.join(target, 'assets');
  const adminDir = path.join(target, 'admin');
  fs.mkdirSync(assetsDir, { recursive: true });
  fs.mkdirSync(adminDir, { recursive: true });

  // Clean up obsolete legacy standalone scripts if present
  for (const legacyFile of [path.join(target, 'app.js'), path.join(adminDir, 'app.js')]) {
    if (fs.existsSync(legacyFile)) {
      fs.unlinkSync(legacyFile);
    }
  }

  if (botConfigContent && target !== path.resolve(rootDir, 'bot')) {
    fs.writeFileSync(path.join(target, 'config.js'), botConfigContent, 'utf8');
  }

  if (hasOwnerAvatar) {
    fs.copyFileSync(ownerAvatarSrc, path.join(assetsDir, 'owner-avatar.webp'));
  }
  if (fs.existsSync(robotsSrc)) {
    fs.copyFileSync(robotsSrc, path.join(target, 'robots.txt'));
  }
  if (fs.existsSync(sitemapSrc)) {
    fs.copyFileSync(sitemapSrc, path.join(target, 'sitemap.xml'));
  }

  fs.writeFileSync(path.join(assetsDir, 'app.js'), jsContent, 'utf8');
  fs.writeFileSync(path.join(assetsDir, 'app.css'), cssContent, 'utf8');
  fs.writeFileSync(path.join(target, 'index.html'), portalHtml, 'utf8');
  fs.writeFileSync(path.join(adminDir, 'index.html'), adminHtml, 'utf8');
  fs.writeFileSync(path.join(target, '.source-hash'), `${sourceHash}\n`, 'utf8');
}

console.log(
  `[sync-bot-bundle] Synced exact React UI bundle (v=${bundleVersion}, src=${sourceHash}) to bot/, public/bot/, and dist/bot/`
);
