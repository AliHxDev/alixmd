/**
 * ============================================================================
 * 🛡️ MR ALI MD — ADMIN PANEL ENGINE (aligillani.dev/bot/admin)
 * ============================================================================
 * Uses the shared `bot/config.js` (`window.BOT_CONFIG.BACKEND_API_URL`).
 */
(function () {
  const URL_STORAGE_KEY = 'ali_md_render_backend_url';
  const TOKEN_STORAGE_KEY = 'ali_md_admin_token';
  const cfg = window.BOT_CONFIG || window.ADMIN_CONFIG || {};

  function isPlaceholder(url) {
    return !url || url.includes('your-bot-backend.onrender.com');
  }

  function getBackendUrl() {
    const saved = (localStorage.getItem(URL_STORAGE_KEY) || '').trim().replace(/\/+$/, '');
    if (saved && /^https?:\/\//i.test(saved)) return saved;
    const fromCfg = String(cfg.BACKEND_API_URL || 'https://alixmd-7de8.onrender.com')
      .trim()
      .replace(/\/+$/, '');
    if (fromCfg && !isPlaceholder(fromCfg)) return fromCfg;
    return 'https://alixmd-7de8.onrender.com';
  }

  function setBackendUrl(url) {
    const clean = String(url || '').trim().replace(/\/+$/, '');
    if (clean) localStorage.setItem(URL_STORAGE_KEY, clean);
    else localStorage.removeItem(URL_STORAGE_KEY);
    updateEndpointBadge();
  }

  function apiUrl(path) {
    const base = getBackendUrl();
    return base ? `${base}${path}` : path;
  }

  function getToken() {
    return localStorage.getItem(TOKEN_STORAGE_KEY) || '';
  }

  function showToast(msg, isError) {
    const box = document.getElementById('toast-box');
    if (!box) return;
    box.textContent = msg;
    box.className = `fixed bottom-5 right-5 z-50 px-4 py-3 rounded-xl bg-slate-900 border ${
      isError ? 'border-rose-500/60 text-rose-300' : 'border-emerald-500/60 text-emerald-300'
    } text-xs font-semibold shadow-2xl`;
    box.classList.remove('hidden');
    setTimeout(() => box.classList.add('hidden'), 3500);
  }

  async function authFetch(path, options = {}) {
    const token = getToken();
    const headers = Object.assign(
      {
        Accept: 'application/json',
        'Content-Type': 'application/json'
      },
      options.headers || {}
    );
    if (token) headers['Authorization'] = `Bearer ${token}`;
    const res = await fetch(apiUrl(path), Object.assign({}, options, { headers }));
    if (res.status === 401) {
      localStorage.removeItem(TOKEN_STORAGE_KEY);
      showLoginView();
      throw new Error('Session expired. Please sign in again.');
    }
    return res;
  }

  // DOM References
  const viewLogin = document.getElementById('view-login');
  const viewDashboard = document.getElementById('view-dashboard');
  const btnLogout = document.getElementById('btn-logout');
  const headerEndpoint = document.getElementById('header-endpoint');

  const formLogin = document.getElementById('form-login');
  const loginBackendUrl = document.getElementById('login-backend-url');
  const loginPassword = document.getElementById('login-password');
  const loginError = document.getElementById('login-error');

  function updateEndpointBadge() {
    const base = getBackendUrl();
    headerEndpoint.textContent = `Render API: ${base || window.location.origin}`;
    if (loginBackendUrl) loginBackendUrl.value = base || cfg.BACKEND_API_URL || 'https://alixmd-7de8.onrender.com';
  }

  function showLoginView() {
    viewLogin.classList.remove('hidden');
    viewDashboard.classList.add('hidden');
    btnLogout.classList.add('hidden');
    updateEndpointBadge();
  }

  function showDashboardView() {
    viewLogin.classList.add('hidden');
    viewDashboard.classList.remove('hidden');
    btnLogout.classList.remove('hidden');
    updateEndpointBadge();
    loadAllAdminData();
  }

  // Top "Render URL" button
  document.getElementById('btn-api-modal').addEventListener('click', () => {
    const current = getBackendUrl() || cfg.BACKEND_API_URL || 'https://alixmd-7de8.onrender.com';
    const next = window.prompt('Enter your Render Bot Backend URL:', current);
    if (next !== null) {
      setBackendUrl(next);
      if (getToken()) loadAllAdminData();
    }
  });

  // Login Handler
  formLogin.addEventListener('submit', async (e) => {
    e.preventDefault();
    loginError.classList.add('hidden');
    const urlVal = (loginBackendUrl.value || '').trim().replace(/\/+$/, '');
    if (urlVal && !isPlaceholder(urlVal)) {
      setBackendUrl(urlVal);
    }

    try {
      const res = await fetch(apiUrl('/api/admin/login'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ password: loginPassword.value })
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Invalid password or Render server unreachable');
      }
      const token = json.token || (json.data && json.data.token);
      localStorage.setItem(TOKEN_STORAGE_KEY, token);
      showToast('✅ Logged in to Render Bot Admin!');
      showDashboardView();
    } catch (err) {
      loginError.textContent = `❌ ${err.message}`;
      loginError.classList.remove('hidden');
    }
  });

  btnLogout.addEventListener('click', () => {
    localStorage.removeItem(TOKEN_STORAGE_KEY);
    showLoginView();
  });

  // Tab Switching
  const tabButtons = document.querySelectorAll('.admin-tab');
  const tabSections = ['overview', 'commands', 'settings', 'send', 'logs'];
  tabButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = btn.getAttribute('data-tab');
      tabButtons.forEach((b) => {
        b.className =
          b.getAttribute('data-tab') === target
            ? 'admin-tab px-4 py-2 rounded-xl bg-emerald-500 text-slate-950 font-bold text-xs whitespace-nowrap cursor-pointer'
            : 'admin-tab px-4 py-2 rounded-xl bg-slate-900 text-slate-300 hover:bg-slate-800 text-xs whitespace-nowrap cursor-pointer';
      });
      tabSections.forEach((sec) => {
        const el = document.getElementById(`tab-${sec}`);
        if (el) {
          if (sec === target) el.classList.remove('hidden');
          else el.classList.add('hidden');
        }
      });
    });
  });

  function formatUptime(sec) {
    const s = Math.max(0, Math.floor(Number(sec) || 0));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    return `${h}h ${m}m ${s % 60}s`;
  }

  let cachedCommands = [];

  async function loadOverview() {
    try {
      const res = await authFetch('/api/admin/overview');
      const json = await res.json();
      if (!json.success || !json.data) return;
      const d = json.data;
      const status = d.status || {};
      const connected = status.connectionStatus === 'connected' || status.connected === true;

      document.getElementById('dash-status').textContent = connected ? '🟢 Connected' : '🟡 Disconnected';
      document.getElementById('dash-phone').textContent = status.phoneNumber ? `+${status.phoneNumber}` : 'No number linked';
      document.getElementById('dash-uptime').textContent = formatUptime(status.uptime || status.processUptimeSeconds || 0);
      document.getElementById('dash-ram').textContent = d.system?.memoryUsageMb ? `${Math.round(d.system.memoryUsageMb)} MB RAM` : 'Lightweight Mode';
      document.getElementById('dash-prefix').textContent = `Prefix: [ ${status.prefix || '.'} ]`;

      // Settings fields
      if (d.settings) {
        document.getElementById('set-bot-name').value = d.settings.bot_name || 'MR ALI MD';
        document.getElementById('set-owner-name').value = d.settings.owner_name || 'MR ALI';
        document.getElementById('set-prefix').value = d.settings.prefix || '.';
        document.getElementById('set-menu-img').value = d.settings.menu_image_url || '';
      }

      // Logs
      const logsEl = document.getElementById('logs-container');
      const logs = d.recentLogs || [];
      logsEl.innerHTML = logs.length
        ? logs
            .map(
              (l) =>
                `<div class="py-1 border-b border-slate-900"><span class="text-slate-500">[${new Date(l.timestamp).toLocaleTimeString()}]</span> <span class="text-emerald-400">${l.level || l.type || 'INFO'}</span>: ${l.message}</div>`
            )
            .join('')
        : '<div class="text-slate-500">No logs recorded yet.</div>';
    } catch (err) {
      console.warn('Overview fetch error:', err.message);
    }
  }

  async function loadCommands() {
    try {
      const res = await authFetch('/api/admin/commands');
      const json = await res.json();
      cachedCommands = json.data || [];
      document.getElementById('dash-cmd-count').textContent = String(cachedCommands.length);
      renderAdminCommands();
    } catch {}
  }

  function renderAdminCommands() {
    const q = (document.getElementById('admin-cmd-search').value || '').trim().toLowerCase();
    const listEl = document.getElementById('admin-cmd-list');
    const filtered = cachedCommands.filter(
      (c) => !q || c.name.toLowerCase().includes(q) || (c.category || '').toLowerCase().includes(q)
    );
    listEl.innerHTML = '';
    filtered.slice(0, 120).forEach((cmd) => {
      const item = document.createElement('div');
      item.className = 'p-3 rounded-xl bg-slate-950 border border-slate-800 flex items-center justify-between gap-2';
      item.innerHTML = `
        <div class="min-w-0">
          <div class="font-mono text-xs font-bold text-emerald-400">.${cmd.name}</div>
          <div class="text-[10px] text-slate-400 truncate">${cmd.category || 'General'} • ${cmd.description || ''}</div>
        </div>
        <button type="button" data-id="${cmd.id}" data-enabled="${cmd.enabled ? '1' : '0'}" class="toggle-cmd-btn px-2.5 py-1 rounded-lg text-[10px] font-bold cursor-pointer ${
          cmd.enabled ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30' : 'bg-slate-800 text-slate-400'
        }">
          ${cmd.enabled ? 'Enabled' : 'Disabled'}
        </button>
      `;
      item.querySelector('.toggle-cmd-btn').addEventListener('click', async () => {
        await authFetch(`/api/admin/commands/${cmd.id}`, {
          method: 'PUT',
          body: JSON.stringify({ enabled: !cmd.enabled })
        });
        loadCommands();
      });
      listEl.appendChild(item);
    });
  }

  document.getElementById('admin-cmd-search').addEventListener('input', renderAdminCommands);

  async function loadAutoJoins() {
    try {
      const res = await authFetch('/api/admin/auto-joins');
      const json = await res.json();
      const items = json.data || [];
      const list = document.getElementById('autojoin-list');
      list.innerHTML = '';
      items.forEach((item) => {
        const row = document.createElement('div');
        row.className = 'p-2.5 rounded-xl bg-slate-950 border border-slate-800 flex items-center justify-between gap-2';
        row.innerHTML = `
          <div class="truncate">
            <div class="font-semibold text-slate-200 truncate">${item.title || item.original_link}</div>
            <div class="text-[10px] font-mono text-slate-400 truncate">${item.resolved_jid || item.invite_code}</div>
          </div>
          <button type="button" class="text-rose-400 hover:text-rose-300 text-xs font-bold px-2 cursor-pointer">✕</button>
        `;
        row.querySelector('button').addEventListener('click', async () => {
          await authFetch(`/api/admin/auto-joins/${item.id}`, { method: 'DELETE' });
          loadAutoJoins();
        });
        list.appendChild(row);
      });
    } catch {}
  }

  async function loadKeepAlive() {
    try {
      const res = await authFetch('/api/admin/render-url');
      const json = await res.json();
      if (json.success && json.data) {
        document.getElementById('ka-render-url').value = json.data.renderUrl || getBackendUrl();
        document.getElementById('ka-interval').value = json.data.intervalMinutes || 4;
        document.getElementById('dash-keepalive').textContent = json.data.enabled ? '🟢 Active' : '⚪ Paused';
        document.getElementById('dash-pings').textContent = `${json.data.successfulPings || 0} Pings OK`;
      }
    } catch {}
  }

  function loadAllAdminData() {
    loadOverview();
    loadCommands();
    loadAutoJoins();
    loadKeepAlive();
  }

  // Controls Actions
  document.getElementById('btn-refresh-all').addEventListener('click', () => {
    loadAllAdminData();
    showToast('↻ Refreshed Render bot telemetry');
  });

  document.getElementById('btn-restart-bot').addEventListener('click', async () => {
    try {
      await authFetch('/api/admin/restart', { method: 'POST' });
      showToast('🔄 Render Bot socket restarting...');
      setTimeout(loadOverview, 2500);
    } catch (e) {
      showToast(e.message, true);
    }
  });

  document.getElementById('btn-logout-bot').addEventListener('click', async () => {
    try {
      await authFetch('/api/admin/disconnect', { method: 'POST' });
      showToast('🔌 WhatsApp session unlinked');
      setTimeout(loadOverview, 1500);
    } catch (e) {
      showToast(e.message, true);
    }
  });

  // Direct Admin Pairing Code
  document.getElementById('btn-admin-pair').addEventListener('click', async () => {
    const phone = (document.getElementById('admin-pair-phone').value || '').replace(/[^0-9]/g, '');
    const out = document.getElementById('admin-pair-output');
    if (phone.length < 10) {
      showToast('Enter valid phone number with country code', true);
      return;
    }
    out.textContent = 'Requesting...';
    out.classList.remove('hidden');
    try {
      const res = await fetch(apiUrl('/api/pair/code'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phoneNumber: phone })
      });
      const json = await res.json();
      if (!json.success) throw new Error(json.error || 'Failed');
      const code = json.code || (json.data && json.data.code);
      out.textContent = code.length === 8 ? `${code.slice(0, 4)}-${code.slice(4)}` : code;
      showToast('✅ Pairing code generated!');
    } catch (e) {
      out.textContent = 'Error';
      showToast(e.message, true);
    }
  });

  // Add Auto-Join
  document.getElementById('form-add-autojoin').addEventListener('submit', async (e) => {
    e.preventDefault();
    const link = document.getElementById('autojoin-link').value.trim();
    if (!link) return;
    try {
      await authFetch('/api/admin/auto-joins', {
        method: 'POST',
        body: JSON.stringify({ link, title: 'Official WA Channel/Group', enabled: true })
      });
      document.getElementById('autojoin-link').value = '';
      showToast('✅ Added to Auto-Join');
      loadAutoJoins();
    } catch (err) {
      showToast(err.message, true);
    }
  });

  document.getElementById('btn-run-autojoin').addEventListener('click', async () => {
    try {
      const res = await authFetch('/api/admin/auto-joins/run-now', { method: 'POST' });
      const json = await res.json();
      showToast(json.message || 'Auto-join executed');
    } catch (err) {
      showToast(err.message, true);
    }
  });

  // Add Custom Command
  document.getElementById('form-add-cmd').addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = document.getElementById('cmd-name').value.trim().replace(/^\./, '');
    const category = document.getElementById('cmd-cat').value.trim() || 'General';
    const response = document.getElementById('cmd-resp').value.trim();
    try {
      await authFetch('/api/admin/commands', {
        method: 'POST',
        body: JSON.stringify({
          name,
          category,
          description: `Custom command .${name}`,
          response,
          aliases: '',
          enabled: true
        })
      });
      document.getElementById('cmd-name').value = '';
      document.getElementById('cmd-resp').value = '';
      showToast(`✅ Saved command .${name}`);
      loadCommands();
    } catch (err) {
      showToast(err.message, true);
    }
  });

  // Save Bot Settings
  document.getElementById('form-bot-settings').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await authFetch('/api/admin/settings', {
        method: 'POST',
        body: JSON.stringify({
          bot_name: document.getElementById('set-bot-name').value.trim(),
          owner_name: document.getElementById('set-owner-name').value.trim(),
          prefix: document.getElementById('set-prefix').value.trim() || '.',
          menu_image_url: document.getElementById('set-menu-img').value.trim()
        })
      });
      showToast('✅ Bot settings saved on Render!');
      loadOverview();
    } catch (err) {
      showToast(err.message, true);
    }
  });

  // Save Keep-Alive
  document.getElementById('form-keepalive').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await authFetch('/api/admin/render-url', {
        method: 'POST',
        body: JSON.stringify({
          renderUrl: document.getElementById('ka-render-url').value.trim(),
          intervalMinutes: Number(document.getElementById('ka-interval').value) || 4,
          enabled: true,
          testImmediately: true
        })
      });
      showToast('⚡ 24/7 Keep-Alive updated & pinged!');
      loadKeepAlive();
    } catch (err) {
      showToast(err.message, true);
    }
  });

  // Send Direct Message
  document.getElementById('form-send-msg').addEventListener('submit', async (e) => {
    e.preventDefault();
    const to = document.getElementById('send-to').value.trim();
    const message = document.getElementById('send-text').value.trim();
    try {
      const res = await authFetch('/api/admin/messages/send', {
        method: 'POST',
        body: JSON.stringify({ to, message })
      });
      const json = await res.json();
      if (!json.success) throw new Error(json.error || 'Failed to send');
      document.getElementById('send-text').value = '';
      showToast('🚀 WhatsApp message sent!');
    } catch (err) {
      showToast(err.message, true);
    }
  });

  document.getElementById('btn-refresh-logs').addEventListener('click', loadOverview);

  // Initialize
  updateEndpointBadge();
  if (getToken()) {
    showDashboardView();
  } else {
    showLoginView();
  }
})();
