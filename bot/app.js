/**
 * ============================================================================
 * ⚡ MR ALI MD — LIGHTWEIGHT PAIRING PORTAL ENGINE (aligillani.dev/bot)
 * ============================================================================
 * Connects directly to the Render Backend URL configured in `bot/config.js`.
 */
(function () {
  const STORAGE_KEY = 'ali_md_render_backend_url';
  const cfg = window.BOT_CONFIG || {};

  // Verified Working Commands Catalog grouped by category
  const COMMAND_CATEGORIES = {
    'AI & Media': ['ai', 'gemini', 'chatgpt', 'deepseek', 'codeai', 'mathgpt', 'summarize', 'translate', 'flux', 'imagine', 'qr', 'vv', 'vv2', 'vc', 'autovv', 'wndwqute', 'canvasquote'],
    'Audio Edit': ['tts', 'tts2', 'bass', 'blown', 'deep', 'earrape', 'fast', 'fat', 'nightcore', 'reverse', 'robot', 'slow', 'smooth', 'chipmunk', 'vibrato', '8d', 'echo', 'reverb', 'vocalboost'],
    'Download': ['play', 'ytmp4', 'ytmp3', 'tiktok', 'ttmp3', 'fb', 'ig', 'pinterest', 'apk', 'gitclone', 'mediafire', 'twitter', 'capcut', 'gdrive', 'spotify'],
    'Search': ['yts', 'google', 'lyrics', 'github', 'weather', 'imdb', 'npm', 'dictionary', 'shazam'],
    'Anime': ['anime', 'manga', 'character', 'topanime', 'airing', 'upcoming', 'waifu', 'neko', 'husbando', 'kitsune', 'animequote', 'animehug', 'animepat', 'animekiss', 'animedance', 'animewave', 'animewink', 'animesmile', 'animecuddle', 'animehighfive'],
    'Text Effects': ['neon', 'matrix', 'blackpink', 'glitch', 'fire', 'ice', 'thunder', 'metallic', 'neonlight', 'blood', 'cyberpunk', 'gold', '3dtext', 'graffiti'],
    'Lookup & Tools': ['calc', 'base64', 'unbase64', 'binary', 'unbinary', 'urlencode', 'urldecode', 'wordcount', 'reverseword', 'fancy', 'morse', 'unmorse', 'palindrome', 'bmi', 'news', 'bbc', 'cnn', 'aljazeera', 'nytimes', 'guardian', 'wiki', 'password'],
    'General': ['menu', 'swipemenu', 'allmenu', 'alive', 'ping', 'runtime', 'owner', 'info', 'rules', 'socials', 'help', 'wame'],
    'Group': ['tagall', 'hidetag', 'admins', 'groupinfo', 'grouplink', 'revoke', 'kick', 'add', 'promote', 'demote', 'lock', 'unlock', 'setgname', 'setgdesc', 'getgcpp', 'groupstats', 'gcjid', 'antilink', 'welcome', 'goodbye', 'warn', 'poll', 'leave'],
    'Security': ['antidelete', 'antispam', 'antibot', 'antiviewonce', 'antifake', 'antitoxic', 'autostatus', 'autoread', 'autotyping', 'autorecording', 'alwaysonline', ' onlyadmins'],
    'Fun': ['joke', 'quote', 'fact', 'truth', 'dare', '8ball', 'flipcoin', 'roll', 'roast', 'compliment', 'pickup', 'riddle', 'ship', 'iq', 'gayrate', 'lovely', 'hack'],
    'Islamic': ['quran', 'ayat', 'hadith', 'dua', 'namaz', 'kalima', 'asmaulhusna', 'hijri', 'islamicfact', 'surah', 'tasbeeh', 'azkar', 'jumma', 'ramadan'],
    'Channel': ['channel', 'chr', 'achr', 'chjid', 'chinfo', 'followch'],
    'Owner': ['bothealth', 'serverinfo', 'sessions', 'setprefix', 'setbotname', 'broadcast', 'clearchat', 'block', 'unblock', 'join', 'restart']
  };

  function isPlaceholderBackend(url) {
    if (!url) return true;
    return url.includes('your-bot-backend.onrender.com') || url.includes('your-render-app');
  }

  function getBackendUrl() {
    const saved = (localStorage.getItem(STORAGE_KEY) || '').trim().replace(/\/+$/, '');
    if (saved && /^https?:\/\//i.test(saved)) return saved;

    const fromConfig = String(cfg.BACKEND_API_URL || '').trim().replace(/\/+$/, '');
    if (fromConfig && !isPlaceholderBackend(fromConfig)) {
      return fromConfig;
    }
    // Fallback to same-origin when hosted directly on Render or local preview
    return '';
  }

  function buildApiUrl(path) {
    const base = getBackendUrl();
    return base ? `${base}${path}` : path;
  }

  // DOM Elements
  const brandTitle = document.getElementById('brand-title');
  const navHomeLink = document.getElementById('nav-home-link');
  const channelLink = document.getElementById('channel-link');
  const adminLink = document.getElementById('admin-link');

  const serverDot = document.getElementById('server-dot');
  const serverText = document.getElementById('server-text');
  const statConnection = document.getElementById('stat-connection');
  const statPhone = document.getElementById('stat-phone');
  const statPrefix = document.getElementById('stat-prefix');
  const statUptime = document.getElementById('stat-uptime');
  const statEndpoint = document.getElementById('stat-endpoint');

  const tabCode = document.getElementById('tab-code');
  const tabQr = document.getElementById('tab-qr');
  const panelCode = document.getElementById('panel-code');
  const panelQr = document.getElementById('panel-qr');

  const phoneInput = document.getElementById('phone-input');
  const btnGetCode = document.getElementById('btn-get-code');
  const pairCodeDisplay = document.getElementById('pair-code-display');
  const codeStatusLabel = document.getElementById('code-status-label');
  const codeTimerBadge = document.getElementById('code-timer-badge');
  const btnCopyCode = document.getElementById('btn-copy-code');
  const btnResetCode = document.getElementById('btn-reset-code');
  const pairFeedback = document.getElementById('pair-feedback');

  const btnGetQr = document.getElementById('btn-get-qr');
  const qrImage = document.getElementById('qr-image');
  const qrPlaceholder = document.getElementById('qr-placeholder');
  const qrFeedback = document.getElementById('qr-feedback');

  const configModal = document.getElementById('config-modal');
  const btnOpenConfig = document.getElementById('btn-open-config');
  const btnCloseConfig = document.getElementById('btn-close-config');
  const inputBackendUrl = document.getElementById('input-backend-url');
  const btnSaveUrl = document.getElementById('btn-save-url');
  const btnResetUrl = document.getElementById('btn-reset-url');
  const btnRefreshStatus = document.getElementById('btn-refresh-status');

  // Apply Branding from config.js
  if (cfg.BOT_NAME && brandTitle) brandTitle.textContent = cfg.BOT_NAME;
  if (cfg.MAIN_WEBSITE_URL && navHomeLink) navHomeLink.href = cfg.MAIN_WEBSITE_URL;
  if (cfg.WA_CHANNEL_URL && channelLink) channelLink.href = cfg.WA_CHANNEL_URL;
  if (cfg.ADMIN_PANEL_URL && adminLink) {
    adminLink.href = cfg.ADMIN_PANEL_URL;
    adminLink.classList.remove('hidden');
  }

  let currentRawCode = '';
  let countdownTimer = null;

  function formatUptime(sec) {
    const s = Math.max(0, Math.floor(Number(sec) || 0));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const rem = s % 60;
    if (h > 0) return `${h}h ${m}m`;
    if (m > 0) return `${m}m ${rem}s`;
    return `${rem}s`;
  }

  function formatPairingCode(raw) {
    const clean = String(raw || '').replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
    if (clean.length === 8) return `${clean.slice(0, 4)}-${clean.slice(4)}`;
    return clean || '— — — —';
  }

  // Switch between 8-digit Code & Live QR
  tabCode.addEventListener('click', () => {
    tabCode.className = 'py-2.5 px-3 rounded-lg text-xs sm:text-sm font-bold transition bg-emerald-500 text-slate-950 shadow cursor-pointer';
    tabQr.className = 'py-2.5 px-3 rounded-lg text-xs sm:text-sm font-bold transition text-slate-400 hover:text-white cursor-pointer';
    panelCode.classList.remove('hidden');
    panelQr.classList.add('hidden');
  });

  tabQr.addEventListener('click', () => {
    tabQr.className = 'py-2.5 px-3 rounded-lg text-xs sm:text-sm font-bold transition bg-emerald-500 text-slate-950 shadow cursor-pointer';
    tabCode.className = 'py-2.5 px-3 rounded-lg text-xs sm:text-sm font-bold transition text-slate-400 hover:text-white cursor-pointer';
    panelQr.classList.remove('hidden');
    panelCode.classList.add('hidden');
  });

  // Quick country code buttons
  document.querySelectorAll('.prefix-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const prefix = btn.getAttribute('data-prefix') || '';
      const val = phoneInput.value.replace(/[^0-9]/g, '');
      if (!val.startsWith(prefix)) {
        phoneInput.value = prefix + val.replace(/^0+/, '');
      }
      phoneInput.focus();
    });
  });

  // Poll Live Render Bot Status
  async function checkBotStatus() {
    const base = getBackendUrl();
    statEndpoint.textContent = base || window.location.origin;

    if (!base && isPlaceholderBackend(cfg.BACKEND_API_URL) && window.location.hostname.includes('aligillani.dev')) {
      serverDot.className = 'w-2 h-2 rounded-full bg-amber-400';
      serverText.textContent = 'Set Render URL in bot/config.js';
      statConnection.textContent = 'Config Needed';
      return;
    }

    try {
      const res = await fetch(buildApiUrl('/api/status'), {
        headers: { Accept: 'application/json' }
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      const data = json.data || json;

      serverDot.className = 'w-2 h-2 rounded-full bg-emerald-400';
      const isConnected = data.connectionStatus === 'connected' || data.connected === true;
      serverText.textContent = isConnected ? 'Render Bot Connected' : 'Render API Online (Ready to Pair)';

      statConnection.textContent = isConnected ? '🟢 Connected' : '🟡 Ready for Pairing';
      statPhone.textContent = data.phoneNumber ? `+${data.phoneNumber}` : 'Not Linked';
      statPrefix.textContent = `[ ${data.prefix || '.'} ]`;
      statUptime.textContent = formatUptime(data.uptime || 0);

      // If QR is available in status and QR panel is open
      if (data.qr && qrImage && !panelQr.classList.contains('hidden')) {
        renderQrFromData(data.qr);
      }
    } catch (err) {
      serverDot.className = 'w-2 h-2 rounded-full bg-rose-500';
      serverText.textContent = 'Render Sleeping / Offline';
      statConnection.textContent = 'Waking up Render...';
    }
  }

  function startCountdown(seconds) {
    if (countdownTimer) clearInterval(countdownTimer);
    let remaining = seconds;
    codeTimerBadge.textContent = `Expires in ${remaining}s`;
    countdownTimer = setInterval(() => {
      remaining -= 1;
      if (remaining <= 0) {
        clearInterval(countdownTimer);
        codeTimerBadge.textContent = 'Expired — Request Again';
        codeStatusLabel.textContent = 'CODE EXPIRED';
      } else {
        codeTimerBadge.textContent = `Expires in ${remaining}s`;
      }
    }, 1000);
  }

  // Request 8-Digit Pairing Code from Render Backend
  btnGetCode.addEventListener('click', async () => {
    const cleanPhone = (phoneInput.value || '').replace(/[^0-9]/g, '');
    if (cleanPhone.length < 10 || cleanPhone.length > 15) {
      pairFeedback.textContent = '⚠️ Please enter a valid WhatsApp phone number with country code (10–15 digits, without +).';
      pairFeedback.className = 'text-xs text-amber-400 leading-relaxed';
      return;
    }

    btnGetCode.disabled = true;
    btnGetCode.textContent = '⏳ Requesting...';
    codeStatusLabel.textContent = 'CONTACTING RENDER SERVER...';
    pairFeedback.textContent = 'Connecting to Render backend and requesting real WhatsApp pairing code...';
    pairFeedback.className = 'text-xs text-slate-400 leading-relaxed';

    try {
      const res = await fetch(buildApiUrl('/api/pair/code'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json'
        },
        body: JSON.stringify({ phoneNumber: cleanPhone })
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || `Server responded with ${res.status}`);
      }

      const rawCode = json.code || (json.data && json.data.code) || '';
      currentRawCode = String(rawCode).replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
      pairCodeDisplay.textContent = formatPairingCode(currentRawCode);
      codeStatusLabel.textContent = `CODE FOR +${cleanPhone}`;
      btnCopyCode.disabled = false;
      startCountdown(60);

      pairFeedback.textContent = '✅ Pairing code generated! Open WhatsApp → Linked Devices → Link with phone number instead.';
      pairFeedback.className = 'text-xs text-emerald-400 leading-relaxed font-medium';
      checkBotStatus();
    } catch (err) {
      codeStatusLabel.textContent = 'REQUEST FAILED';
      pairFeedback.textContent = `❌ Could not generate code: ${err.message || 'Check your Render URL in bot/config.js'}`;
      pairFeedback.className = 'text-xs text-rose-400 leading-relaxed';
    } finally {
      btnGetCode.disabled = false;
      btnGetCode.textContent = '⚡ Get Pairing Code';
    }
  });

  // Copy Pairing Code
  btnCopyCode.addEventListener('click', () => {
    if (!currentRawCode) return;
    navigator.clipboard.writeText(currentRawCode);
    const oldText = btnCopyCode.textContent;
    btnCopyCode.textContent = '✅ Copied!';
    setTimeout(() => {
      btnCopyCode.textContent = oldText;
    }, 2000);
  });

  // Reset Pairing Code
  btnResetCode.addEventListener('click', () => {
    currentRawCode = '';
    if (countdownTimer) clearInterval(countdownTimer);
    pairCodeDisplay.textContent = '— — — —';
    codeStatusLabel.textContent = 'READY TO GENERATE';
    codeTimerBadge.textContent = 'Waiting';
    btnCopyCode.disabled = true;
    pairFeedback.textContent = 'Enter your number above and click Get Pairing Code.';
    pairFeedback.className = 'text-xs text-slate-400 leading-relaxed';
  });

  function renderQrFromData(qrData) {
    if (!qrData) return;
    if (qrData.startsWith('data:image/')) {
      qrImage.src = qrData;
    } else {
      qrImage.src = `https://api.qrserver.com/v1/create-qr-code/?size=260x260&data=${encodeURIComponent(qrData)}`;
    }
    qrImage.classList.remove('hidden');
    qrPlaceholder.classList.add('hidden');
  }

  // Request Live QR Code from Render Backend
  btnGetQr.addEventListener('click', async () => {
    btnGetQr.disabled = true;
    btnGetQr.textContent = '⏳ Fetching Live QR...';
    qrFeedback.textContent = 'Requesting fresh QR session from Render server...';

    try {
      const res = await fetch(buildApiUrl('/api/pair/qr'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json'
        }
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'QR code not ready yet, try again in 3 seconds.');
      }
      const qrPayload = json.qrDataUrl || json.qr || (json.data && (json.data.qrDataUrl || json.data.qr));
      if (qrPayload) {
        renderQrFromData(qrPayload);
        qrFeedback.textContent = '✅ Scan this QR code in WhatsApp → Linked Devices → Link a Device.';
      } else {
        qrFeedback.textContent = '⏳ Initializing WhatsApp socket... Click Generate Live QR again in 3 seconds.';
      }
    } catch (err) {
      qrFeedback.textContent = `❌ ${err.message || 'Could not load QR from Render backend.'}`;
    } finally {
      btnGetQr.disabled = false;
      btnGetQr.textContent = '🔄 Generate Live QR Code';
    }
  });

  // Config Modal Handlers
  btnOpenConfig.addEventListener('click', () => {
    inputBackendUrl.value = getBackendUrl() || cfg.BACKEND_API_URL || '';
    configModal.classList.remove('hidden');
  });

  btnCloseConfig.addEventListener('click', () => {
    configModal.classList.add('hidden');
  });

  btnSaveUrl.addEventListener('click', () => {
    const clean = (inputBackendUrl.value || '').trim().replace(/\/+$/, '');
    if (clean) {
      localStorage.setItem(STORAGE_KEY, clean);
    } else {
      localStorage.removeItem(STORAGE_KEY);
    }
    configModal.classList.add('hidden');
    checkBotStatus();
  });

  btnResetUrl.addEventListener('click', () => {
    localStorage.removeItem(STORAGE_KEY);
    inputBackendUrl.value = cfg.BACKEND_API_URL || '';
    configModal.classList.add('hidden');
    checkBotStatus();
  });

  btnRefreshStatus.addEventListener('click', () => {
    checkBotStatus();
  });

  // Render Verified Commands Explorer
  const cmdCategoriesEl = document.getElementById('cmd-categories');
  const cmdGridEl = document.getElementById('cmd-grid');
  const cmdSearchEl = document.getElementById('cmd-search');
  const cmdBadgeCount = document.getElementById('cmd-badge-count');
  const heroCmdCount = document.getElementById('hero-cmd-count');

  const allCommands = [];
  Object.keys(COMMAND_CATEGORIES).forEach((cat) => {
    COMMAND_CATEGORIES[cat].forEach((cmd) => {
      allCommands.push({ name: cmd.trim(), category: cat });
    });
  });

  if (cmdBadgeCount) cmdBadgeCount.textContent = `${allCommands.length} Cmds`;
  if (heroCmdCount) heroCmdCount.textContent = `${allCommands.length} Verified Commands`;

  let activeCategory = 'All';

  function renderCategoryPills() {
    const cats = ['All', ...Object.keys(COMMAND_CATEGORIES)];
    cmdCategoriesEl.innerHTML = '';
    cats.forEach((cat) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      const isSelected = cat === activeCategory;
      btn.className = isSelected
        ? 'px-3 py-1.5 rounded-xl bg-emerald-500 text-slate-950 font-bold text-xs whitespace-nowrap cursor-pointer'
        : 'px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-300 text-xs whitespace-nowrap cursor-pointer';
      btn.textContent = cat;
      btn.addEventListener('click', () => {
        activeCategory = cat;
        renderCategoryPills();
        renderCommands();
      });
      cmdCategoriesEl.appendChild(btn);
    });
  }

  function renderCommands() {
    const q = (cmdSearchEl.value || '').trim().toLowerCase().replace(/^\./, '');
    const filtered = allCommands.filter((item) => {
      if (activeCategory !== 'All' && item.category !== activeCategory) return false;
      if (!q) return true;
      return item.name.toLowerCase().includes(q) || item.category.toLowerCase().includes(q);
    });

    cmdGridEl.innerHTML = '';
    filtered.forEach((item) => {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'p-2.5 rounded-xl bg-slate-950/90 hover:bg-slate-900 border border-slate-800/90 hover:border-emerald-500/40 text-left transition group cursor-pointer';
      card.innerHTML = `
        <div class="font-mono text-xs font-bold text-emerald-400 group-hover:text-emerald-300">.${item.name}</div>
        <div class="text-[10px] text-slate-500 truncate mt-0.5">${item.category}</div>
      `;
      card.addEventListener('click', () => {
        navigator.clipboard.writeText(`.${item.name}`);
        card.querySelector('div').textContent = `✅ .${item.name}`;
        setTimeout(() => {
          card.querySelector('div').textContent = `.${item.name}`;
        }, 1200);
      });
      cmdGridEl.appendChild(card);
    });
  }

  cmdSearchEl.addEventListener('input', renderCommands);
  renderCategoryPills();
  renderCommands();

  // Initial status check + poll every 6s
  checkBotStatus();
  setInterval(checkBotStatus, 6000);
})();
