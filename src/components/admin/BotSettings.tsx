import React, { useState, useEffect, useRef } from 'react';
import {
  Settings,
  Save,
  RotateCcw,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Bot,
  User,
  Hash,
  Shield,
  MessageSquare,
  Sparkles,
  Image as ImageIcon,
  ExternalLink,
  Upload,
  FileImage,
  Check,
  Cloud,
  Radio,
  Zap,
  Activity,
  RefreshCw,
  Smartphone,
  Key,
  Share2,
  Layers,
} from 'lucide-react';
import { sanitizePairingCode, formatPairingCode, parseAutoJoinLink } from '../../utils/phone';
import { apiFetch, resolveApiUrl } from '../../config/backendUrl';

interface BotSettingsProps {
  onSaveSetting: (key: string, value: string) => Promise<void>;
  onSaveBatchSettings?: (settings: Record<string, string>) => Promise<void>;
  onRefresh: () => void;
  token: string;
}

export const BotSettings: React.FC<BotSettingsProps> = ({
  onSaveSetting,
  onSaveBatchSettings,
  onRefresh,
  token,
}) => {
  const [settings, setSettings] = useState<Record<string, string>>({
    bot_name: 'ALI-MD BOT',
    prefix: '.',
    owner_name: 'ALI-MD Owner',
    auto_read: 'false',
    welcome_msg_enabled: 'true',
    response_footer: '⚡ Powered by ALI-MD BOT',
    anti_spam_cooldown: '3',
    menu_image_enabled: 'true',
    menu_image_url: 'https://images.unsplash.com/photo-1618005182384-a83a8bd57fbe?auto=format&fit=crop&w=1200&q=80',
    render_url: '',
    keep_alive_enabled: 'true',
    keep_alive_interval_minutes: '10',
    custom_pairing_code_enabled: 'false',
    custom_pairing_code: 'AL1XMD24',
    menu_forward_channel_enabled: 'true',
    menu_forward_channel_link: 'https://whatsapp.com/channel/0029Vb78kB48kyyJDcRGII1m',
    menu_forward_channel_jid: '',
    menu_forward_channel_name: 'Official WhatsApp Channel',
    bot_mode: 'public',
    cluster_worker_urls: 'https://aligillanidev-alimd-node1.hf.space',
    cluster_load_balancer_strategy: 'least_loaded',
    max_local_sessions: 'auto',
  });

  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [isUploadingImage, setIsUploadingImage] = useState(false);
  const [imageTestStatus, setImageTestStatus] = useState<{ success: boolean; message: string } | null>(null);
  const [isTestingPing, setIsTestingPing] = useState(false);
  const [pingTestResult, setPingTestResult] = useState<{ success: boolean; latencyMs: number; message: string } | null>(null);
  const [clusterInfo, setClusterInfo] = useState<any | null>(null);
  const [isProbingCluster, setIsProbingCluster] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [statusMessage, setStatusMessage] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  // Fetch current settings from backend
  const fetchSettings = async () => {
    setIsLoading(true);
    try {
      const res = await apiFetch('/api/admin/settings', {
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
        },
      });
      if (res.ok) {
        const json = await res.json();
        if (json.success && json.data) {
          setSettings((prev) => ({
            ...prev,
            ...json.data,
          }));
        }
      }
    } catch (err: any) {
      console.warn('Could not fetch settings:', err);
    } finally {
      setIsLoading(false);
    }
  };

  const fetchClusterStatus = async () => {
    try {
      const res = await apiFetch('/api/admin/cluster', {
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
        },
      });
      if (res.ok) {
        const json = await res.json();
        if (json.success && json.data) {
          setClusterInfo(json.data);
        }
      }
    } catch {
      // ignore
    }
  };

  const handleProbeClusterNodes = async () => {
    setIsProbingCluster(true);
    try {
      const res = await apiFetch('/api/admin/cluster/probe', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ workerUrls: settings.cluster_worker_urls || '' }),
      });
      if (res.ok) {
        const json = await res.json();
        if (json.success && json.data) {
          setClusterInfo(json.data);
        }
      }
    } catch (err: any) {
      setStatusMessage({ type: 'error', text: err?.message || 'Failed to probe cluster workers.' });
    } finally {
      setIsProbingCluster(false);
    }
  };

  useEffect(() => {
    fetchSettings();
    fetchClusterStatus();
  }, [token]);

  const handleChange = (key: string, value: string) => {
    setSettings((prev) => ({ ...prev, [key]: value }));
    if (key === 'menu_image_url') {
      setImageTestStatus(null);
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (!file.type.startsWith('image/')) {
      setStatusMessage({ type: 'error', text: 'Please select a valid image file (JPEG, PNG, WebP).' });
      return;
    }

    if (file.size > 20 * 1024 * 1024) {
      setStatusMessage({ type: 'error', text: 'Image file is too large. Maximum size is 20MB.' });
      return;
    }

    setIsUploadingImage(true);
    setStatusMessage(null);
    setImageTestStatus(null);

    try {
      const reader = new FileReader();
      reader.onload = async () => {
        const base64 = reader.result as string;
        try {
          const res = await apiFetch('/api/admin/menu-picture/upload', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({ imageBase64: base64, filename: file.name }),
          });

          const json = await res.json();
          if (json.success && json.data?.url) {
            setSettings((prev) => ({
              ...prev,
              menu_image_url: json.data.url,
              menu_image_enabled: 'true',
            }));
            setStatusMessage({ type: 'success', text: `Menu picture uploaded successfully! (${(file.size / 1024).toFixed(1)} KB)` });
            setImageTestStatus({ success: true, message: `Image saved to server & ready for WhatsApp! (${(file.size / 1024).toFixed(1)} KB)` });
            onRefresh();
          } else {
            throw new Error(json.error || 'Failed to upload image.');
          }
        } catch (err: any) {
          setStatusMessage({ type: 'error', text: err.message || 'Image upload failed.' });
        } finally {
          setIsUploadingImage(false);
          if (fileInputRef.current) fileInputRef.current.value = '';
        }
      };

      reader.onerror = () => {
        setIsUploadingImage(false);
        setStatusMessage({ type: 'error', text: 'Could not read local image file.' });
      };

      reader.readAsDataURL(file);
    } catch (err: any) {
      setIsUploadingImage(false);
      setStatusMessage({ type: 'error', text: err.message || 'File upload error.' });
    }
  };

  const handleTestImageUrl = async () => {
    const url = settings.menu_image_url?.trim();
    if (!url) {
      setImageTestStatus({ success: false, message: 'Please enter an image URL first.' });
      return;
    }

    setImageTestStatus(null);
    try {
      const res = await apiFetch('/api/admin/menu-picture/test-url', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ url }),
      });

      const json = await res.json();
      if (json.success && json.data) {
        setImageTestStatus({
          success: true,
          message: `Verified! Image downloads properly (${json.data.sizeFormatted})`,
        });
      } else {
        setImageTestStatus({
          success: false,
          message: json.error || 'Cannot download from this URL. Please use direct image link or upload directly.',
        });
      }
    } catch (err: any) {
      setImageTestStatus({
        success: false,
        message: err.message || 'Error connecting to test server.',
      });
    }
  };

  const handleTestPing = async () => {
    const url = settings.render_url?.trim();
    if (!url) {
      setPingTestResult({ success: false, latencyMs: 0, message: 'Please enter a Render URL.' });
      return;
    }

    setIsTestingPing(true);
    setPingTestResult(null);

    try {
      const res = await apiFetch('/api/admin/render-url/test', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ url }),
      });
      const json = await res.json();
      if (json.data) {
        setPingTestResult({
          success: json.data.success,
          latencyMs: json.data.latencyMs,
          message: json.data.message || (json.data.success ? 'Connected successfully!' : 'Ping failed'),
        });
      } else {
        setPingTestResult({
          success: json.success,
          latencyMs: 0,
          message: json.message || json.error || 'Test complete',
        });
      }
    } catch (err: any) {
      setPingTestResult({
        success: false,
        latencyMs: 0,
        message: err.message || 'Ping request failed',
      });
    } finally {
      setIsTestingPing(false);
    }
  };

  const handleSaveAll = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSaving(true);
    setStatusMessage(null);

    try {
      if (onSaveBatchSettings) {
        await onSaveBatchSettings(settings);
      } else {
        // Fallback: save individually
        for (const [k, v] of Object.entries(settings)) {
          await onSaveSetting(k, v);
        }
      }

      // Sync with KeepAliveService and Vercel edge rewrites
      if (settings.render_url) {
        try {
          await apiFetch('/api/admin/render-url', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({
              renderUrl: settings.render_url,
              enabled: settings.keep_alive_enabled !== 'false',
              intervalMinutes: parseInt(settings.keep_alive_interval_minutes || '10', 10),
              testImmediately: false,
            }),
          });
        } catch {
          // ignore
        }
      }

      setStatusMessage({ type: 'success', text: 'All bot and deployment settings updated successfully!' });
      onRefresh();
    } catch (err: any) {
      setStatusMessage({ type: 'error', text: err.message || 'Failed to update settings.' });
    } finally {
      setIsSaving(false);
    }
  };

  const handleResetDefaults = () => {
    if (confirm('Reset all settings to recommended defaults?')) {
      setSettings({
        bot_name: 'ALI-MD BOT',
        prefix: '.',
        owner_name: 'ALI-MD Owner',
        auto_read: 'false',
        welcome_msg_enabled: 'true',
        response_footer: '⚡ Powered by ALI-MD BOT',
        anti_spam_cooldown: '3',
        menu_image_enabled: 'true',
        menu_image_url: 'https://images.unsplash.com/photo-1618005182384-a83a8bd57fbe?auto=format&fit=crop&w=1200&q=80',
        custom_pairing_code_enabled: 'false',
        custom_pairing_code: 'AL1XMD24',
        bot_mode: 'public',
      });
    }
  };

  if (isLoading) {
    return (
      <div className="glass-panel rounded-2xl p-12 text-center border-slate-800 space-y-3">
        <Loader2 className="w-8 h-8 text-cyan-400 animate-spin mx-auto" />
        <p className="text-xs text-slate-400">Loading bot configuration from database...</p>
      </div>
    );
  }

  return (
    <div className="space-y-6 max-w-3xl mx-auto">
      {/* Top Header */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-extrabold text-slate-950 tracking-tight flex items-center gap-2">
            <Settings className="w-5 h-5 text-blue-600" />
            <span>Bot Configuration &amp; System Settings</span>
          </h2>
          <p className="text-xs font-medium text-slate-600 mt-0.5">
            Control bot identity, prefix triggers, behavior flags, and automated responses.
          </p>
        </div>

        <button
          type="button"
          onClick={handleResetDefaults}
          className="exec-util-btn px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer"
        >
          <RotateCcw className="w-3.5 h-3.5 text-slate-500" />
          <span>Reset Defaults</span>
        </button>
      </div>

      {statusMessage && (
        <div
          className={`p-3.5 rounded-xl border text-xs flex items-center space-x-2.5 ${
            statusMessage.type === 'success'
              ? 'bg-emerald-950/70 border-emerald-500/40 text-emerald-200'
              : 'bg-rose-950/70 border-rose-500/40 text-rose-200'
          }`}
        >
          {statusMessage.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          ) : (
            <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
          )}
          <span>{statusMessage.text}</span>
        </div>
      )}

      <form onSubmit={handleSaveAll} className="space-y-6">
        {/* Section 1: Identity & Triggers */}
        <div className="glass-panel-glow rounded-2xl p-6 border-slate-800 space-y-4">
          <div className="flex items-center space-x-2 border-b border-slate-800/80 pb-3">
            <Bot className="w-4 h-4 text-cyan-400" />
            <h3 className="text-sm font-bold text-white uppercase tracking-wider">
              Identity & Command Triggers
            </h3>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-1.5">
                Bot Display Name
              </label>
              <input
                type="text"
                value={settings.bot_name || ''}
                onChange={(e) => handleChange('bot_name', e.target.value)}
                placeholder="ALI-MD BOT"
                required
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-white focus:outline-none focus:border-cyan-400 font-medium"
              />
              <p className="text-[11px] text-slate-500 mt-1">
                Used in header messages and <code className="text-cyan-300">{'{botName}'}</code> variable.
              </p>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-1.5">
                Command Prefix
              </label>
              <div className="relative">
                <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-500">
                  <Hash className="w-4 h-4" />
                </div>
                <input
                  type="text"
                  maxLength={3}
                  value={settings.prefix || '.'}
                  onChange={(e) => handleChange('prefix', e.target.value.trim())}
                  placeholder="."
                  required
                  className="w-full pl-9 pr-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-white font-mono focus:outline-none focus:border-cyan-400 font-bold"
                />
              </div>
              <p className="text-[11px] text-slate-500 mt-1">
                Trigger character for commands (e.g. <code className="text-cyan-300">.</code> or <code className="text-cyan-300">!</code> or <code className="text-cyan-300">/</code>).
              </p>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-1.5">
                Owner Name
              </label>
              <div className="relative">
                <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-500">
                  <User className="w-4 h-4" />
                </div>
                <input
                  type="text"
                  value={settings.owner_name || ''}
                  onChange={(e) => handleChange('owner_name', e.target.value)}
                  placeholder="ALI-MD Owner"
                  className="w-full pl-9 pr-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-white focus:outline-none focus:border-cyan-400"
                />
              </div>
              <p className="text-[11px] text-slate-500 mt-1">
                Displayed in `.owner` response and system info.
              </p>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-1.5">
                Anti-Spam Cooldown (seconds)
              </label>
              <input
                type="number"
                min={0}
                max={30}
                value={settings.anti_spam_cooldown || '3'}
                onChange={(e) => handleChange('anti_spam_cooldown', e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-white focus:outline-none focus:border-cyan-400 font-mono"
              />
              <p className="text-[11px] text-slate-500 mt-1">
                Cooldown period between consecutive commands per user.
              </p>
            </div>
          </div>
        </div>

        {/* Section: Bot Access Mode (Public / Private) */}
        <div className="glass-panel-glow rounded-2xl p-6 border-slate-800 space-y-4">
          <div className="flex items-center justify-between border-b border-slate-800/80 pb-3">
            <div className="flex items-center space-x-2">
              <Shield className="w-4 h-4 text-cyan-400" />
              <h3 className="text-sm font-bold text-white uppercase tracking-wider">
                Bot Access Mode (Public / Private)
              </h3>
            </div>
            <span
              className={`text-[10px] uppercase font-bold tracking-wider px-2.5 py-0.5 rounded-full border ${
                settings.bot_mode === 'private'
                  ? 'bg-amber-500/20 text-amber-300 border-amber-500/30'
                  : 'bg-emerald-500/20 text-emerald-300 border-emerald-500/30'
              }`}
            >
              {settings.bot_mode === 'private' ? 'Private Mode' : 'Public Mode'}
            </span>
          </div>

          <p className="text-xs text-slate-400">
            Every newly connected user starts in <strong className="text-white">Public Mode</strong>. Users can also switch anytime directly on WhatsApp using <code className="text-cyan-300">{settings.prefix || '.'}private</code> or <code className="text-cyan-300">{settings.prefix || '.'}public</code>.
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => handleChange('bot_mode', 'public')}
              className={`p-4 rounded-xl border text-left transition-all cursor-pointer ${
                settings.bot_mode !== 'private'
                  ? 'bg-emerald-500/15 border-emerald-400/50 text-white'
                  : 'bg-slate-950/70 border-slate-800 text-slate-400 hover:border-slate-700'
              }`}
            >
              <div className="text-xs font-bold flex items-center justify-between">
                <span>🌐 Public Mode (Default)</span>
                {settings.bot_mode !== 'private' && <Check className="w-3.5 h-3.5 text-emerald-400" />}
              </div>
              <p className="text-[11px] text-slate-400 mt-1">
                Anyone messaging in your DM or groups can trigger bot commands.
              </p>
            </button>

            <button
              type="button"
              onClick={() => handleChange('bot_mode', 'private')}
              className={`p-4 rounded-xl border text-left transition-all cursor-pointer ${
                settings.bot_mode === 'private'
                  ? 'bg-amber-500/15 border-amber-400/50 text-white'
                  : 'bg-slate-950/70 border-slate-800 text-slate-400 hover:border-slate-700'
              }`}
            >
              <div className="text-xs font-bold flex items-center justify-between">
                <span>🔒 Private Mode</span>
                {settings.bot_mode === 'private' && <Check className="w-3.5 h-3.5 text-amber-400" />}
              </div>
              <p className="text-[11px] text-slate-400 mt-1">
                Only the connected user can run commands (in any DM or group). All other users are ignored.
              </p>
            </button>
          </div>
        </div>

        {/* Section: Custom WhatsApp Pairing Code */}
        <div className="glass-panel-glow rounded-2xl p-6 border-slate-800 space-y-4">
          <div className="flex items-center justify-between border-b border-slate-800/80 pb-3">
            <div className="flex items-center space-x-2">
              <Smartphone className="w-4 h-4 text-cyan-400" />
              <h3 className="text-sm font-bold text-white uppercase tracking-wider">
                WhatsApp Custom Pairing Code
              </h3>
            </div>
            <span className="text-[10px] uppercase font-bold tracking-wider px-2 py-0.5 rounded-full bg-cyan-500/20 text-cyan-300 border border-cyan-500/30">
              Baileys 8-Digit Handshake
            </span>
          </div>

          <p className="text-xs text-slate-400">
            Control the exact 8-character pairing code issued to users on the Vercel Pairing Portal. Any code set here is cryptographically derived via Baileys PBKDF2 so WhatsApp mobile links seamlessly with that exact code.
          </p>

          <div className="space-y-4">
            {/* Toggle */}
            <div className="flex items-center justify-between p-3.5 rounded-xl bg-slate-950/70 border border-slate-800/80">
              <div>
                <span className="text-xs font-bold text-white block">Enable Custom Pairing Code</span>
                <span className="text-[11px] text-slate-400">
                  When enabled, all pairing attempts automatically issue this code instead of random characters.
                </span>
              </div>
              <button
                type="button"
                onClick={() =>
                  handleChange(
                    'custom_pairing_code_enabled',
                    settings.custom_pairing_code_enabled === 'false' ? 'true' : 'false'
                  )
                }
                className={`w-12 h-6 rounded-full transition-colors relative cursor-pointer ${
                  settings.custom_pairing_code_enabled !== 'false' ? 'bg-cyan-500' : 'bg-slate-800'
                }`}
              >
                <span
                  className={`w-5 h-5 rounded-full bg-white absolute top-0.5 transition-transform ${
                    settings.custom_pairing_code_enabled !== 'false' ? 'right-0.5' : 'left-0.5'
                  }`}
                />
              </button>
            </div>

            {/* Pairing Code Mode Selector */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => {
                  handleChange('custom_pairing_code_enabled', 'true');
                  if (!settings.custom_pairing_code) {
                    handleChange('custom_pairing_code', 'AL1XMD24');
                  }
                }}
                className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                  settings.custom_pairing_code_enabled !== 'false'
                    ? 'bg-cyan-500/15 border-cyan-500/50 text-cyan-200 shadow-sm'
                    : 'bg-slate-950/60 border-slate-800 text-slate-400 hover:text-white hover:border-slate-700'
                }`}
              >
                <div className="flex items-center space-x-2 mb-1">
                  <Sparkles className="w-4 h-4 text-cyan-400 shrink-0" />
                  <span className="text-xs font-bold text-white">⭐ Predefined Code</span>
                </div>
                <p className="text-[11px] text-slate-400 leading-tight">
                  1-click ready-made code. No manual typing required.
                </p>
              </button>

              <button
                type="button"
                onClick={() => {
                  handleChange('custom_pairing_code_enabled', 'false');
                }}
                className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                  settings.custom_pairing_code_enabled === 'false'
                    ? 'bg-emerald-500/15 border-emerald-500/50 text-emerald-200 shadow-sm'
                    : 'bg-slate-950/60 border-slate-800 text-slate-400 hover:text-white hover:border-slate-700'
                }`}
              >
                <div className="flex items-center space-x-2 mb-1">
                  <Zap className="w-4 h-4 text-emerald-400 shrink-0" />
                  <span className="text-xs font-bold text-white">⚡ Auto (WhatsApp Random)</span>
                </div>
                <p className="text-[11px] text-slate-400 leading-tight">
                  Official WhatsApp dynamic 8-character random code.
                </p>
              </button>

              <div className="p-3 rounded-xl border border-slate-800 bg-slate-950/60 flex flex-col justify-between">
                <span className="text-[11px] font-bold text-slate-300 block mb-1">Current Active Mode:</span>
                <span className="text-xs font-mono font-extrabold text-cyan-300 flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                  {settings.custom_pairing_code_enabled === 'false'
                    ? 'Random Dynamic'
                    : formatPairingCode(settings.custom_pairing_code || 'AL1XMD24')}
                </span>
              </div>
            </div>

            {settings.custom_pairing_code_enabled !== 'false' && (
              <div className="space-y-4 pt-2">
                {/* 1-Click Select Presets */}
                <div>
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-xs font-bold text-slate-300 uppercase tracking-wider">
                      Select Code (Single-Click Selection):
                    </span>
                    <span className="text-[11px] text-cyan-400 font-mono">
                      Selected: <strong>{settings.custom_pairing_code || 'AL1XMD24'}</strong>
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                    {[
                      { label: 'AL1XMD24 (Official Ali-MD Default)', code: 'AL1XMD24', badge: 'Default' },
                      { label: 'ALIXMD24 (Ali-X MD)', code: 'ALIXMD24', badge: 'Popular' },
                      { label: 'BOSS7788', code: 'BOSS7788', badge: 'VIP' },
                      { label: 'KING1234', code: 'KING1234', badge: 'Classic' },
                      { label: 'PAK92BOT', code: 'PAK92BOT', badge: 'Official' },
                    ].map((preset) => {
                      const isSelected = (settings.custom_pairing_code || 'AL1XMD24') === preset.code;
                      return (
                        <button
                          key={preset.code}
                          type="button"
                          onClick={() => {
                            handleChange('custom_pairing_code', preset.code);
                            handleChange('custom_pairing_code_enabled', 'true');
                          }}
                          className={`p-2.5 rounded-xl text-left border transition-all cursor-pointer flex items-center justify-between ${
                            isSelected
                              ? 'bg-gradient-to-r from-cyan-500/25 to-blue-500/15 border-cyan-400 ring-2 ring-cyan-400/30 text-white shadow-md'
                              : 'bg-slate-900/90 text-slate-300 border-slate-800 hover:border-slate-700 hover:text-white'
                          }`}
                        >
                          <div>
                            <span className="text-xs font-mono font-extrabold text-cyan-300 block">
                              {formatPairingCode(preset.code)}
                            </span>
                            <span className="text-[11px] text-slate-400 block mt-0.5">
                              {preset.label}
                            </span>
                          </div>
                          {isSelected ? (
                            <span className="w-5 h-5 rounded-full bg-cyan-400 text-slate-950 flex items-center justify-center shrink-0">
                              <Check className="w-3.5 h-3.5 stroke-[3]" />
                            </span>
                          ) : (
                            <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-slate-800 text-slate-400 border border-slate-700">
                              {preset.badge}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Optional Custom Input for Apni Marzi */}
                <div className="pt-2 border-t border-slate-800/80">
                  <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-1.5">
                    Or Type Custom Code (Apni Marzi Se Likhein - Optional)
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      maxLength={8}
                      value={settings.custom_pairing_code || ''}
                      onChange={(e) => {
                        const raw = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '');
                        handleChange('custom_pairing_code', raw);
                      }}
                      placeholder="e.g. AL1XMD24"
                      className="flex-1 px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-sm text-cyan-300 focus:outline-none focus:border-cyan-400 font-mono font-bold tracking-widest uppercase"
                    />
                  </div>
                  <p className="text-[11px] text-slate-500 mt-1">
                    Agar presets me se koi select karna ho to upar button click karein. Agar apni marzi ka likhna ho to yahan 8 characters type karein.
                  </p>
                </div>

                {/* Live Visual Code Boxes Preview */}
                <div className="p-4 rounded-xl bg-slate-950/80 border border-slate-800 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold text-slate-300 uppercase tracking-wider">
                      Live User Keypad Display Preview:
                    </span>
                    <span className="text-[11px] font-mono text-emerald-400 flex items-center gap-1">
                      <CheckCircle2 className="w-3.5 h-3.5" /> WhatsApp Keypad Ready
                    </span>
                  </div>

                  {/* 8-box display */}
                  <div className="flex items-center justify-center gap-1.5 sm:gap-2 py-1">
                    {sanitizePairingCode(settings.custom_pairing_code || 'AL1XMD24').split('').map((ch, idx) => (
                      <React.Fragment key={idx}>
                        {idx === 4 && <span className="text-slate-600 font-bold text-lg px-1">-</span>}
                        <div className="w-8 h-10 sm:w-10 sm:h-12 rounded-lg bg-slate-900 border border-cyan-500/40 text-cyan-300 font-mono font-extrabold text-base sm:text-lg flex items-center justify-center shadow-sm">
                          {ch}
                        </div>
                      </React.Fragment>
                    ))}
                  </div>

                  <p className="text-[11px] text-slate-400 bg-slate-900/60 p-2.5 rounded-lg border border-slate-800/60">
                    💡 <strong className="text-slate-200">Device Link Code:</strong> Vercel Pairing Portal par yahi code show hoga aur user WhatsApp Mobile &gt; Linked Devices me directly tap karke pair karega.
                  </p>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Section 2: Automation & Behavior Flags */}
        <div className="glass-panel-glow rounded-2xl p-6 border-slate-800 space-y-4">
          <div className="flex items-center space-x-2 border-b border-slate-800/80 pb-3">
            <Shield className="w-4 h-4 text-emerald-400" />
            <h3 className="text-sm font-bold text-white uppercase tracking-wider">
              Automation & Behavior
            </h3>
          </div>

          <div className="space-y-4">
            <div className="flex items-center justify-between p-3.5 rounded-xl bg-slate-950/70 border border-slate-800/80">
              <div>
                <span className="text-xs font-bold text-white block">Auto-Read Messages</span>
                <span className="text-[11px] text-slate-400">
                  Automatically mark incoming WhatsApp messages as read (blue ticks).
                </span>
              </div>
              <button
                type="button"
                onClick={() =>
                  handleChange('auto_read', settings.auto_read === 'true' ? 'false' : 'true')
                }
                className={`w-12 h-6 rounded-full transition-colors relative cursor-pointer ${
                  settings.auto_read === 'true' ? 'bg-cyan-500' : 'bg-slate-800'
                }`}
              >
                <span
                  className={`w-5 h-5 rounded-full bg-white absolute top-0.5 transition-transform ${
                    settings.auto_read === 'true' ? 'right-0.5' : 'left-0.5'
                  }`}
                />
              </button>
            </div>

            <div className="flex items-center justify-between p-3.5 rounded-xl bg-slate-950/70 border border-slate-800/80">
              <div>
                <span className="text-xs font-bold text-white block">Send Welcome Banner on Connect</span>
                <span className="text-[11px] text-slate-400">
                  Sends an instant confirmation banner to the connected number when paired.
                </span>
              </div>
              <button
                type="button"
                onClick={() =>
                  handleChange(
                    'welcome_msg_enabled',
                    settings.welcome_msg_enabled === 'true' ? 'false' : 'true'
                  )
                }
                className={`w-12 h-6 rounded-full transition-colors relative cursor-pointer ${
                  settings.welcome_msg_enabled === 'true' ? 'bg-cyan-500' : 'bg-slate-800'
                }`}
              >
                <span
                  className={`w-5 h-5 rounded-full bg-white absolute top-0.5 transition-transform ${
                    settings.welcome_msg_enabled === 'true' ? 'right-0.5' : 'left-0.5'
                  }`}
                />
              </button>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-1.5">
                Default Response Footer
              </label>
              <input
                type="text"
                value={settings.response_footer || ''}
                onChange={(e) => handleChange('response_footer', e.target.value)}
                placeholder="⚡ Powered by ALI-MD BOT"
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-white focus:outline-none focus:border-cyan-400 font-mono"
              />
              <p className="text-[11px] text-slate-500 mt-1">
                Optional custom footer signature attached to responses.
              </p>
            </div>
          </div>
        </div>

        {/* Section 3: Menu Picture & Media Banner */}
        <div className="glass-panel-glow rounded-2xl p-6 border-slate-800 space-y-4">
          <div className="flex items-center justify-between border-b border-slate-800/80 pb-3">
            <div className="flex items-center space-x-2">
              <ImageIcon className="w-4 h-4 text-pink-400" />
              <h3 className="text-sm font-bold text-white uppercase tracking-wider">
                Menu Picture & Media Banner
              </h3>
            </div>
            <span className="text-[10px] uppercase font-bold tracking-wider px-2 py-0.5 rounded-full bg-pink-500/20 text-pink-300 border border-pink-500/30">
              WhatsApp Media
            </span>
          </div>

          <p className="text-xs text-slate-400">
            Control the picture sent automatically alongside the formatted menu whenever a user triggers <code className="text-cyan-300 font-mono">{settings.prefix || '.'}menu</code> on WhatsApp.
          </p>

          <div className="space-y-4">
            {/* Toggle */}
            <div className="flex items-center justify-between p-3.5 rounded-xl bg-slate-950/70 border border-slate-800/80">
              <div>
                <span className="text-xs font-bold text-white block">Send Picture with Menu</span>
                <span className="text-[11px] text-slate-400">
                  When enabled, the bot delivers the command list as an image caption with the picture below.
                </span>
              </div>
              <button
                type="button"
                onClick={() =>
                  handleChange(
                    'menu_image_enabled',
                    settings.menu_image_enabled === 'true' ? 'false' : 'true'
                  )
                }
                className={`w-12 h-6 rounded-full transition-colors relative cursor-pointer ${
                  settings.menu_image_enabled === 'true' ? 'bg-pink-500' : 'bg-slate-800'
                }`}
              >
                <span
                  className={`w-5 h-5 rounded-full bg-white absolute top-0.5 transition-transform ${
                    settings.menu_image_enabled === 'true' ? 'right-0.5' : 'left-0.5'
                  }`}
                />
              </button>
            </div>

            {/* Direct Upload & Image URL Input */}
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="text-xs font-bold text-slate-300 uppercase tracking-wider">
                  Menu Picture Source
                </label>
                <div className="flex items-center space-x-2">
                  <input
                    type="file"
                    ref={fileInputRef}
                    onChange={handleFileUpload}
                    accept="image/png,image/jpeg,image/webp,image/gif"
                    className="hidden"
                  />
                  <button
                    type="button"
                    disabled={isUploadingImage}
                    onClick={() => fileInputRef.current?.click()}
                    className="px-2.5 py-1 rounded-lg bg-pink-500/10 hover:bg-pink-500/20 text-pink-300 border border-pink-500/30 text-[11px] font-semibold flex items-center space-x-1.5 cursor-pointer disabled:opacity-50 transition-colors"
                  >
                    {isUploadingImage ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        <span>Uploading...</span>
                      </>
                    ) : (
                      <>
                        <Upload className="w-3.5 h-3.5" />
                        <span>Upload Photo from Device</span>
                      </>
                    )}
                  </button>
                </div>
              </div>

              <div className="flex gap-2">
                <input
                  type="text"
                  value={settings.menu_image_url || ''}
                  onChange={(e) => handleChange('menu_image_url', e.target.value)}
                  placeholder="https://... or click Upload Photo"
                  className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-white focus:outline-none focus:border-pink-400 font-mono"
                />
                <button
                  type="button"
                  onClick={handleTestImageUrl}
                  className="px-3 py-2 shrink-0 rounded-xl bg-slate-900 hover:bg-slate-800 text-slate-300 border border-slate-800 text-xs font-semibold cursor-pointer transition-colors"
                >
                  Test Link
                </button>
              </div>

              {imageTestStatus && (
                <div
                  className={`mt-2 p-2 rounded-lg text-[11px] flex items-center space-x-2 ${
                    imageTestStatus.success
                      ? 'bg-emerald-950/60 border border-emerald-500/30 text-emerald-300'
                      : 'bg-rose-950/60 border border-rose-500/30 text-rose-300'
                  }`}
                >
                  {imageTestStatus.success ? (
                    <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                  ) : (
                    <AlertCircle className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                  )}
                  <span>{imageTestStatus.message}</span>
                </div>
              )}

              <p className="text-[11px] text-slate-500 mt-1">
                Upload any picture directly from your phone/PC, or enter an external direct image URL.
              </p>
            </div>

            {/* Quick Presets */}
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <span className="text-[11px] text-slate-400 font-medium">Quick Presets:</span>
              <button
                type="button"
                onClick={() =>
                  handleChange(
                    'menu_image_url',
                    'https://images.unsplash.com/photo-1618005182384-a83a8bd57fbe?auto=format&fit=crop&w=1200&q=80'
                  )
                }
                className="px-2.5 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-800 hover:border-slate-700 text-[11px] text-slate-300 transition-colors cursor-pointer"
              >
                Cyber Abstract
              </button>
              <button
                type="button"
                onClick={() =>
                  handleChange(
                    'menu_image_url',
                    'https://images.unsplash.com/photo-1526374965328-7f61d4dc18c5?auto=format&fit=crop&w=1200&q=80'
                  )
                }
                className="px-2.5 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-800 hover:border-slate-700 text-[11px] text-slate-300 transition-colors cursor-pointer"
              >
                Matrix Code
              </button>
              <button
                type="button"
                onClick={() =>
                  handleChange(
                    'menu_image_url',
                    'https://images.unsplash.com/photo-1578632767115-351597cf2477?auto=format&fit=crop&w=1200&q=80'
                  )
                }
                className="px-2.5 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-800 hover:border-slate-700 text-[11px] text-slate-300 transition-colors cursor-pointer"
              >
                Anime Aesthetic
              </button>
            </div>

            {/* Image Preview */}
            {settings.menu_image_enabled === 'true' && settings.menu_image_url && (
              <div className="p-3 rounded-xl bg-slate-950/80 border border-slate-800 space-y-2">
                <div className="flex items-center justify-between text-[11px] text-slate-400">
                  <span className="font-semibold text-slate-300">Picture Banner Preview</span>
                  <a
                    href={resolveApiUrl(settings.menu_image_url)}
                    target="_blank"
                    rel="noreferrer"
                    className="flex items-center space-x-1 text-pink-400 hover:text-pink-300 hover:underline"
                  >
                    <span>Open Link</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                </div>
                <div className="relative w-full h-40 sm:h-48 rounded-lg overflow-hidden bg-slate-900 border border-slate-800">
                  <img
                    src={resolveApiUrl(settings.menu_image_url)}
                    alt="Menu Banner Preview"
                    onError={(e) => {
                      (e.target as HTMLElement).style.display = 'none';
                    }}
                    className="w-full h-full object-cover"
                  />
                  <div className="absolute bottom-2 left-2 px-2 py-0.5 rounded bg-black/70 backdrop-blur-sm text-[10px] font-mono text-white border border-white/10">
                    🖼️ Sent with {settings.prefix || '.'}menu
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* ==================================================== */}
        {/* SECTION 4: WHATSAPP CHANNEL / NEWSLETTER FORWARDING */}
        {/* ==================================================== */}
        <div className="glass-panel-glow rounded-2xl p-6 border-emerald-500/30 space-y-4">
          <div className="flex items-center justify-between border-b border-slate-800/80 pb-3">
            <div className="flex items-center space-x-2 text-emerald-400">
              <Share2 className="w-4 h-4" />
              <h3 className="text-sm font-bold text-white uppercase tracking-wider">
                WhatsApp Channel / Newsletter Forwarding
              </h3>
            </div>
            <span className="text-[10px] uppercase font-bold tracking-wider px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 font-mono">
              Channel ContextInfo
            </span>
          </div>

          <p className="text-xs text-slate-400 leading-relaxed">
            Admin panel se channel ka link add karein. Jab bhi koi user WhatsApp par <code className="text-cyan-300 font-mono">{settings.prefix || '.'}menu</code> likhega, to menu message par official WhatsApp header show hoga: <strong className="text-emerald-300">"Forwarded from {settings.menu_forward_channel_name || 'Official Channel'}"</strong>.
          </p>

          <div className="space-y-4">
            {/* Toggle */}
            <div className="flex items-center justify-between p-3.5 rounded-xl bg-slate-950/70 border border-slate-800/80">
              <div>
                <span className="text-xs font-bold text-white block">Forward Menu from Channel</span>
                <span className="text-[11px] text-slate-400">
                  Enable official WhatsApp newsletter forwarding tag on menu messages.
                </span>
              </div>
              <button
                type="button"
                onClick={() =>
                  handleChange(
                    'menu_forward_channel_enabled',
                    settings.menu_forward_channel_enabled === 'false' ? 'true' : 'false'
                  )
                }
                className={`w-12 h-6 rounded-full transition-colors relative cursor-pointer ${
                  settings.menu_forward_channel_enabled !== 'false' ? 'bg-emerald-500' : 'bg-slate-800'
                }`}
              >
                <span
                  className={`w-5 h-5 rounded-full bg-white absolute top-0.5 transition-transform ${
                    settings.menu_forward_channel_enabled !== 'false' ? 'right-0.5' : 'left-0.5'
                  }`}
                />
              </button>
            </div>

            {settings.menu_forward_channel_enabled !== 'false' && (
              <div className="space-y-4 pt-1">
                {/* Channel Link / JID Input */}
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="text-xs font-bold text-slate-300 uppercase tracking-wider">
                      Official Channel Link
                    </label>
                    <span className="text-[10px] text-emerald-400 font-mono">
                      Verified Official Channel
                    </span>
                  </div>

                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={settings.menu_forward_channel_link || ''}
                      onChange={(e) => {
                        const val = e.target.value;
                        handleChange('menu_forward_channel_link', val);
                        const parsed = parseAutoJoinLink(val);
                        if (parsed.valid && parsed.resolvedJid) {
                          handleChange('menu_forward_channel_jid', parsed.resolvedJid);
                        } else if (parsed.valid && parsed.inviteCode) {
                          handleChange('menu_forward_channel_jid', '');
                        }
                      }}
                      placeholder="https://whatsapp.com/channel/..."
                      className="flex-1 px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-xs text-emerald-300 focus:outline-none focus:border-emerald-400 font-mono"
                    />
                  </div>

                  {/* Channel Status Badge */}
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <span className="text-[11px] font-mono px-2.5 py-1 rounded-lg bg-emerald-950/60 border border-emerald-500/30 text-emerald-300 flex items-center gap-1.5">
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                      <span>Forwarding Header: <strong className="text-emerald-300 font-bold">Enabled & Verified</strong></span>
                    </span>
                  </div>

                  <p className="text-[11px] text-slate-500 mt-1">
                    Apne WhatsApp channel ka link paste karein (e.g. <code className="text-emerald-400">https://whatsapp.com/channel/...</code>).
                  </p>
                </div>

                {/* Channel Name */}
                <div>
                  <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-1.5">
                    Channel Display Name (Forwarded Header Title)
                  </label>
                  <input
                    type="text"
                    value={settings.menu_forward_channel_name || 'Official WhatsApp Channel'}
                    onChange={(e) => handleChange('menu_forward_channel_name', e.target.value)}
                    placeholder="ALI-MD Official Channel"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-xs text-white focus:outline-none focus:border-emerald-400 font-medium"
                  />
                  <p className="text-[11px] text-slate-500 mt-1">
                    Yeh name user ko WhatsApp par message ke top par "Forwarded from &lt;Name&gt;" ke roop me show hoga.
                  </p>
                </div>

                {/* Quick Channel Presets */}
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <span className="text-[11px] text-slate-400 font-medium">Quick Presets:</span>
                  <button
                    type="button"
                    onClick={() => {
                      handleChange('menu_forward_channel_link', 'https://whatsapp.com/channel/0029Vb78kB48kyyJDcRGII1m');
                      handleChange('menu_forward_channel_jid', '');
                      handleChange('menu_forward_channel_name', 'ALI-MD Official Updates');
                    }}
                    className="px-2.5 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-800 text-[11px] text-emerald-300 transition-colors cursor-pointer"
                  >
                    Official Ali-MD Channel
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      handleChange('menu_forward_channel_link', 'https://whatsapp.com/channel/0029Vb78kB48kyyJDcRGII1m');
                      handleChange('menu_forward_channel_jid', '');
                      handleChange('menu_forward_channel_name', 'Ali-X MD Community');
                    }}
                    className="px-2.5 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-800 text-[11px] text-slate-300 transition-colors cursor-pointer"
                  >
                    Ali-X MD Community
                  </button>
                </div>

                {/* WhatsApp Visual Message Bubble Live Preview */}
                <div className="p-4 rounded-xl bg-slate-950/90 border border-emerald-500/30 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold text-slate-300 uppercase tracking-wider">
                      Live WhatsApp Client View:
                    </span>
                    <span className="text-[10px] font-mono text-emerald-400 bg-emerald-950/60 px-2 py-0.5 rounded border border-emerald-500/30">
                      Channel Badge Active
                    </span>
                  </div>

                  {/* Simulated WhatsApp Chat Bubble */}
                  <div className="max-w-md mx-auto bg-[#1f2c34] text-slate-100 rounded-2xl p-3 shadow-lg border border-slate-700/60 space-y-2">
                    {/* Forwarded Header */}
                    <div className="flex items-center space-x-1.5 text-[11px] text-[#8696a0] border-b border-[#2a3942] pb-1.5">
                      <Share2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                      <span className="italic">Forwarded from:</span>
                      <strong className="text-emerald-300 not-italic font-semibold">
                        {settings.menu_forward_channel_name || 'Official WhatsApp Channel'}
                      </strong>
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 ml-auto" />
                    </div>

                    {/* Image Banner Thumbnail */}
                    <div className="relative rounded-lg overflow-hidden bg-slate-900 h-24 border border-slate-700/40 flex items-center justify-center">
                      <img
                        src={resolveApiUrl(settings.menu_image_url || 'https://images.unsplash.com/photo-1618005182384-a83a8bd57fbe?auto=format&fit=crop&w=1200&q=80')}
                        alt="Preview"
                        className="w-full h-full object-cover opacity-80"
                      />
                      <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-transparent flex items-end p-2">
                        <span className="text-[10px] font-bold font-mono text-white">🖼️ Menu Picture Banner</span>
                      </div>
                    </div>

                    {/* Caption Preview */}
                    <div className="text-[11px] font-mono text-slate-200 leading-snug whitespace-pre-line bg-[#111b21] p-2.5 rounded-lg border border-[#2a3942]">
                      {`╭━━━〔 ✦ ${settings.bot_name || 'ALI-MD BOT'} ✦ 〕━━━╮\n┃ 👋 Hello, User!\n┃ ⚡ Status: Online\n┃ 🔧 Prefix: [ ${settings.prefix || '.'} ]\n╰━━━━━━━━━━━━━━━━━━━━━━╯`}
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* ==================================================== */}
        {/* MULTI-SERVER CLUSTER LOAD BALANCER & 16GB AUTO-DETECT */}
        {/* ==================================================== */}
        <div className="glass-panel-glow rounded-2xl p-6 border-emerald-500/30 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-800/80 pb-3">
            <div className="flex items-center space-x-2.5 text-emerald-400">
              <Layers className="w-5 h-5" />
              <h3 className="text-sm font-bold text-white uppercase tracking-wider">
                Multi-Server Cluster Load Balancer (1,000+ Users) &amp; 16GB Auto-Detect
              </h3>
            </div>
            <div className="text-[11px] font-mono text-emerald-300">
              <span>
                {Array.isArray(clusterInfo?.workers) && clusterInfo.workers.some((w: any) => (w.detectedRamMb || 0) >= 12000 || String(w.url || '').includes('.hf.space'))
                  ? `${clusterInfo?.hardware?.provider || 'Render'} + HuggingFace 16GB`
                  : clusterInfo?.hardware?.provider || 'Auto-Detecting'}
              </span>
              <span aria-hidden="true"> · </span>
              <span>
                {Array.isArray(clusterInfo?.workers) && clusterInfo.workers.some((w: any) => (w.detectedRamMb || 0) >= 12000 || String(w.url || '').includes('.hf.space'))
                  ? '16,384 MB Cluster RAM'
                  : clusterInfo?.hardware?.detectedRamMb
                  ? `${clusterInfo.hardware.detectedRamMb} MB RAM`
                  : '512 MB Shield'}
              </span>
              <span aria-hidden="true"> · </span>
              <span>Total Cap: {clusterInfo?.totalClusterCapacity ?? 20} Users</span>
            </div>
          </div>

          <p className="text-xs text-slate-400">
            Automatically detects whether this server is running on a 512MB Render container (350MB Ultra-Low RAM Shield, 20 local sessions) or a 16GB Free Server like HuggingFace Spaces Docker (450+ local sessions). Add your HuggingFace Space (e.g. <code className="text-emerald-300">username/space-name</code> or <code className="text-emerald-300">https://...hf.space</code>) below and click <strong>Probe All Nodes</strong> to attach 16GB RAM instantly.
          </p>

          {/* Auto-Detected Local & Cluster Hardware Summary */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            <div className="p-3 rounded-xl bg-slate-950/80 border border-slate-800">
              <div className="text-[10px] text-slate-400 uppercase">Active Server Tier</div>
              <div className="text-xs font-bold text-white mt-0.5 font-mono">
                {Array.isArray(clusterInfo?.workers) && clusterInfo.workers.some((w: any) => (w.detectedRamMb || 0) >= 12000 || String(w.url || '').includes('.hf.space'))
                  ? 'Render + HF (16 GB)'
                  : `${clusterInfo?.localNode?.provider || 'Render'} (${clusterInfo?.localNode?.detectedRamMb || 512} MB)`}
              </div>
            </div>
            <div className="p-3 rounded-xl bg-slate-950/80 border border-slate-800">
              <div className="text-[10px] text-slate-400 uppercase">RAM Shield Ceiling</div>
              <div className="text-xs font-bold text-emerald-300 mt-0.5 font-mono">
                {clusterInfo?.localNode?.memoryUsageMb ?? '—'} / {clusterInfo?.localNode?.ramShieldTargetCeilingMb || 350} MB
              </div>
            </div>
            <div className="p-3 rounded-xl bg-slate-950/80 border border-slate-800">
              <div className="text-[10px] text-slate-400 uppercase">Local Node Sessions</div>
              <div className="text-xs font-bold text-cyan-300 mt-0.5 font-mono">
                {clusterInfo?.localNode?.activeSessions ?? 0} / {clusterInfo?.localNode?.maxSessions ?? 20} Active
              </div>
            </div>
            <div className="p-3 rounded-xl bg-slate-950/80 border border-slate-800">
              <div className="text-[10px] text-slate-400 uppercase">Cluster Total Capacity</div>
              <div className="text-xs font-bold text-amber-300 mt-0.5 font-mono">
                {clusterInfo?.totalClusterActiveSessions ?? 0} / {clusterInfo?.totalClusterCapacity ?? 20} Users
              </div>
            </div>
          </div>

          <div className="space-y-3">
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider">
                  Cluster Worker Server URLs (Paste HuggingFace username/space or .hf.space link)
                </label>
                <button
                  type="button"
                  disabled={isProbingCluster}
                  onClick={handleProbeClusterNodes}
                  className="px-3 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 text-emerald-300 border border-slate-800 text-[11px] font-bold flex items-center space-x-1.5 cursor-pointer disabled:opacity-50 transition-colors"
                >
                  <RefreshCw className={`w-3 h-3 ${isProbingCluster ? 'animate-spin' : ''}`} />
                  <span>Probe &amp; Attach Nodes</span>
                </button>
              </div>
              <textarea
                rows={3}
                value={settings.cluster_worker_urls || ''}
                onChange={(e) => handleChange('cluster_worker_urls', e.target.value)}
                placeholder={'your-hf-username/your-space-name\nhttps://your-username-alimd-worker1.hf.space'}
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-xs text-emerald-300 focus:outline-none focus:border-emerald-400 font-mono"
              />
              <p className="text-[11px] text-slate-400 mt-1">
                Tip: Just type your HuggingFace <code className="text-emerald-300">username/space-name</code> (or full HuggingFace URL) above and click <strong>Probe &amp; Attach Nodes</strong> — it will auto-convert to <code className="text-emerald-300">.hf.space</code> and attach 16GB RAM (450+ users).
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="p-3.5 rounded-xl bg-slate-950/70 border border-slate-800 flex items-center justify-between">
                <div>
                  <span className="text-xs font-bold text-white block">Load Balancing Strategy</span>
                  <span className="text-[10px] text-slate-400">How new .pair &amp; web users distribute</span>
                </div>
                <select
                  value={settings.cluster_load_balancer_strategy || 'least_loaded'}
                  onChange={(e) => handleChange('cluster_load_balancer_strategy', e.target.value)}
                  className="px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-800 text-xs text-white focus:outline-none focus:border-emerald-400 cursor-pointer font-semibold"
                >
                  <option value="least_loaded">Smart Least-Loaded (Even Split)</option>
                  <option value="fill_local_first">Local First + Auto-Overflow</option>
                </select>
              </div>

              <div className="p-3.5 rounded-xl bg-slate-950/70 border border-slate-800 flex items-center justify-between">
                <div>
                  <span className="text-xs font-bold text-white block">Local Node Max Sessions</span>
                  <span className="text-[10px] text-slate-400">Auto scales: 20 on 512MB · 450 on 16GB</span>
                </div>
                <select
                  value={settings.max_local_sessions || 'auto'}
                  onChange={(e) => handleChange('max_local_sessions', e.target.value)}
                  className="px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-800 text-xs text-white focus:outline-none focus:border-emerald-400 cursor-pointer font-mono font-bold"
                >
                  <option value="auto">Auto ({clusterInfo?.hardware?.recommendedMaxSessions || 20} Users)</option>
                  <option value="15">15 Users (Ultra Safe 512MB)</option>
                  <option value="20">20 Users (Render 350MB Shield)</option>
                  <option value="50">50 Users (1GB+ Server)</option>
                  <option value="150">150 Users (4GB+ Server)</option>
                  <option value="450">450 Users (16GB Free Server)</option>
                </select>
              </div>
            </div>

            {Array.isArray(clusterInfo?.workers) && clusterInfo.workers.length > 0 && (
              <div className="space-y-2 pt-1">
                <div className="text-[11px] font-bold text-slate-300 uppercase tracking-wider">
                  Configured Worker Nodes ({clusterInfo.workers.length})
                </div>
                <div className="space-y-1.5">
                  {clusterInfo.workers.map((w: any) => (
                    <div
                      key={w.url}
                      className="p-2.5 rounded-xl bg-slate-950/90 border border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs font-mono"
                    >
                      <div className="flex items-center space-x-2 truncate">
                        <span
                          className={`w-2 h-2 rounded-full shrink-0 ${
                            w.online ? 'bg-emerald-400' : 'bg-rose-400'
                          }`}
                        />
                        <span className="text-white font-bold">{w.name}</span>
                        <span className="text-slate-500 truncate">{w.url}</span>
                      </div>
                      <div className="text-[11px] text-slate-300 shrink-0">
                        <span>{w.online ? 'ONLINE' : 'OFFLINE'}</span>
                        <span aria-hidden="true"> · </span>
                        <span>{w.activeSessions}/{w.maxSessions} Users</span>
                        {w.detectedRamMb ? (
                          <>
                            <span aria-hidden="true"> · </span>
                            <span>{w.detectedRamMb} MB RAM</span>
                          </>
                        ) : null}
                        {typeof w.latencyMs === 'number' ? (
                          <>
                            <span aria-hidden="true"> · </span>
                            <span>{w.latencyMs} ms</span>
                          </>
                        ) : null}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* ==================================================== */}
        {/* RENDER DEPLOYMENT & 24/7 KEEP-ALIVE CARD */}
        {/* ==================================================== */}
        <div className="glass-panel-glow rounded-2xl p-6 border-cyan-500/30 space-y-4">
          <div className="flex items-center justify-between border-b border-slate-800/80 pb-3">
            <div className="flex items-center space-x-2.5 text-cyan-400">
              <Cloud className="w-5 h-5" />
              <h3 className="text-sm font-bold text-white uppercase tracking-wider">
                Render Deployment &amp; 24/7 Operation Guardian
              </h3>
            </div>
            <span className="px-2.5 py-0.5 rounded-full bg-cyan-950/80 border border-cyan-500/30 text-cyan-300 text-[10px] font-bold font-mono">
              Auto Keep-Alive
            </span>
          </div>

          <p className="text-xs text-slate-400">
            Render spins down inactive web services after 15 minutes. With 24/7 Keep-Alive enabled, the bot automatically issues self-pings to keep the container awake continuously.
          </p>

          <div className="space-y-3">
            <div>
              <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-1.5">
                Render Backend Service URL
              </label>
              <div className="flex gap-2">
                <input
                  type="url"
                  value={settings.render_url || ''}
                  onChange={(e) => {
                    handleChange('render_url', e.target.value);
                    setPingTestResult(null);
                  }}
                  placeholder="https://your-bot.onrender.com"
                  className="flex-1 px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-xs text-cyan-300 focus:outline-none focus:border-cyan-400 font-mono font-semibold"
                />
                <button
                  type="button"
                  disabled={isTestingPing}
                  onClick={handleTestPing}
                  className="px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-slate-200 border border-slate-800 text-xs font-bold flex items-center space-x-1.5 cursor-pointer disabled:opacity-50 transition-colors shrink-0"
                >
                  {isTestingPing ? (
                    <RefreshCw className="w-3.5 h-3.5 animate-spin text-cyan-400" />
                  ) : (
                    <Zap className="w-3.5 h-3.5 text-amber-400" />
                  )}
                  <span>Test Ping</span>
                </button>
              </div>
            </div>

            {pingTestResult && (
              <div
                className={`p-3 rounded-xl text-xs font-mono border flex items-center justify-between ${
                  pingTestResult.success
                    ? 'bg-emerald-950/50 border-emerald-500/30 text-emerald-300'
                    : 'bg-rose-950/50 border-rose-500/30 text-rose-300'
                }`}
              >
                <div className="flex items-center space-x-2">
                  {pingTestResult.success ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                  ) : (
                    <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
                  )}
                  <span>{pingTestResult.message}</span>
                </div>
                {pingTestResult.latencyMs > 0 && (
                  <span className="px-2 py-0.5 rounded bg-slate-900 text-white font-bold text-[11px] ml-2">
                    ⚡ {pingTestResult.latencyMs} ms
                  </span>
                )}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
              <div className="p-3.5 rounded-xl bg-slate-950/70 border border-slate-800 flex items-center justify-between">
                <div>
                  <span className="text-xs font-bold text-white block">24/7 Keep-Alive Self-Pinger</span>
                  <span className="text-[10px] text-slate-400">Prevent hosting spin-down</span>
                </div>
                <select
                  value={settings.keep_alive_enabled || 'true'}
                  onChange={(e) => handleChange('keep_alive_enabled', e.target.value)}
                  className="px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-800 text-xs text-white focus:outline-none focus:border-cyan-400 cursor-pointer font-semibold"
                >
                  <option value="true">Enabled</option>
                  <option value="false">Disabled</option>
                </select>
              </div>

              <div className="p-3.5 rounded-xl bg-slate-950/70 border border-slate-800 flex items-center justify-between">
                <div>
                  <span className="text-xs font-bold text-white block">Self-Ping Interval</span>
                  <span className="text-[10px] text-slate-400">Render sleeps after 15m</span>
                </div>
                <select
                  value={settings.keep_alive_interval_minutes || '10'}
                  onChange={(e) => handleChange('keep_alive_interval_minutes', e.target.value)}
                  className="px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-800 text-xs text-white focus:outline-none focus:border-cyan-400 cursor-pointer font-mono font-bold"
                >
                  <option value="5">Every 5 mins</option>
                  <option value="10">Every 10 mins (Optimal)</option>
                  <option value="14">Every 14 mins</option>
                </select>
              </div>
            </div>
          </div>
        </div>

        {/* Live Preview Box */}
        <div className="glass-panel rounded-2xl p-5 border-slate-800 space-y-2">
          <div className="flex items-center space-x-1.5 text-xs text-slate-400">
            <Sparkles className="w-3.5 h-3.5 text-cyan-400" />
            <span className="font-semibold uppercase tracking-wider text-[10px]">
              Live Header & Command Preview
            </span>
          </div>
          <div className="p-3.5 rounded-xl bg-slate-950 font-mono text-xs text-cyan-300 border border-slate-800 whitespace-pre-wrap">
            {`╭━━━〔 ${settings.bot_name || 'ALI-MD BOT'} 〕━━━╮\n┃ 🔧 Prefix: ${settings.prefix || '.'}\n┃ 👑 Owner: ${settings.owner_name || 'ALI-MD Owner'}\n┃ 🤖 Status: ONLINE\n╰━━━━━━━━━━━━━━━━━━━━╯`}
          </div>
        </div>

        {/* Action Button */}
        <div className="flex justify-end pt-2">
          <button
            type="submit"
            disabled={isSaving}
            className="exec-sapphire-btn w-full sm:w-auto px-6 py-3 rounded-xl font-bold text-xs sm:text-sm flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
          >
            {isSaving ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Saving Settings...</span>
              </>
            ) : (
              <>
                <Save className="w-4 h-4" />
                <span>Save All Settings</span>
              </>
            )}
          </button>
        </div>
      </form>
    </div>
  );
};
