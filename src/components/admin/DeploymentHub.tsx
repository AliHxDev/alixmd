import React, { useState, useEffect } from 'react';
import {
  Globe,
  Download,
  CheckCircle2,
  Copy,
  Check,
  Server,
  Cloud,
  Terminal,
  Smartphone,
  Sparkles,
  RefreshCw,
  AlertCircle,
  Radio,
  Zap,
  Activity,
  Clock,
  Save,
  CheckCircle,
} from 'lucide-react';
import { apiFetch, resolveApiUrl } from '../../config/backendUrl';

interface DeploymentHubProps {
  token: string;
}

interface KeepAliveData {
  renderUrl: string;
  enabled: boolean;
  intervalMinutes: number;
  lastPingAt: number | null;
  lastPingStatus: 'success' | 'failed' | 'idle';
  lastPingLatencyMs: number;
  lastPingError: string | null;
  totalPings: number;
  successfulPings: number;
  isRenderEnvironment: boolean;
  recentPings: Array<{
    timestamp: number;
    url: string;
    status: 'success' | 'failed';
    statusCode: number;
    latencyMs: number;
    message: string;
  }>;
}

export const DeploymentHub: React.FC<DeploymentHubProps> = ({ token }) => {
  const currentOrigin = 'https://alixmd-7de8.onrender.com';
  const [renderUrlInput, setRenderUrlInput] = useState(currentOrigin);
  const [keepAliveEnabled, setKeepAliveEnabled] = useState(true);
  const [intervalMinutes, setIntervalMinutes] = useState(10);
  const [keepAliveData, setKeepAliveData] = useState<KeepAliveData | null>(null);

  const [isLoadingSettings, setIsLoadingSettings] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [isTestingPing, setIsTestingPing] = useState(false);
  const [pingTestResult, setPingTestResult] = useState<{
    success: boolean;
    latencyMs: number;
    statusCode: number;
    message: string;
  } | null>(null);

  const [statusMessage, setStatusMessage] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  const [isCopied, setIsCopied] = useState<string | null>(null);
  const [isDownloading, setIsDownloading] = useState(false);

  // Live Pairing API Test State
  const [testPhone, setTestPhone] = useState('923261234567');
  const [isTesting, setIsTesting] = useState(false);
  const [testResult, setTestResult] = useState<any>(null);

  const copyToClipboard = (text: string, key: string) => {
    navigator.clipboard.writeText(text);
    setIsCopied(key);
    setTimeout(() => setIsCopied(null), 2000);
  };

  // Fetch current Render URL & Keep-Alive settings
  const fetchRenderSettings = async () => {
    setIsLoadingSettings(true);
    try {
      const res = await apiFetch('/api/admin/render-url', {
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
        },
      });
      if (res.ok) {
        const json = await res.json();
        if (json.success && json.data) {
          setKeepAliveData(json.data);
          setRenderUrlInput(json.data.renderUrl || currentOrigin);
          setKeepAliveEnabled(json.data.enabled !== false);
          setIntervalMinutes(json.data.intervalMinutes || 10);
        }
      }
    } catch (err: any) {
      console.warn('Could not fetch Render settings:', err);
    } finally {
      setIsLoadingSettings(false);
    }
  };

  useEffect(() => {
    fetchRenderSettings();
  }, [token]);

  // Save updated Render URL & Keep-Alive config
  const handleSaveRenderUrl = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setStatusMessage(null);
    setPingTestResult(null);

    const clean = renderUrlInput.trim();
    if (!clean) {
      setStatusMessage({ type: 'error', text: 'Render URL cannot be empty.' });
      return;
    }

    setIsSaving(true);
    try {
      const res = await apiFetch('/api/admin/render-url', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          renderUrl: clean,
          enabled: keepAliveEnabled,
          intervalMinutes,
          testImmediately: true,
        }),
      });

      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Failed to save Render URL settings.');
      }

      setKeepAliveData(json.data);
      if (json.data?.renderUrl) {
        setRenderUrlInput(json.data.renderUrl);
      }
      if (json.data?.immediateTest) {
        setPingTestResult(json.data.immediateTest);
      }

      setStatusMessage({
        type: 'success',
        text: 'Render URL & 24/7 Keep-Alive settings saved! Vercel rewrites synchronized.',
      });
    } catch (err: any) {
      setStatusMessage({ type: 'error', text: err.message || 'Error saving Render URL.' });
    } finally {
      setIsSaving(false);
    }
  };

  // Test ping connectivity
  const handleTestPing = async () => {
    setIsTestingPing(true);
    setPingTestResult(null);
    setStatusMessage(null);

    try {
      const res = await apiFetch('/api/admin/render-url/test', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ url: renderUrlInput.trim() }),
      });

      const json = await res.json();
      if (json.data) {
        setPingTestResult(json.data);
      } else {
        setPingTestResult({
          success: json.success,
          statusCode: res.status,
          latencyMs: 0,
          message: json.message || json.error || 'Test complete',
        });
      }
    } catch (err: any) {
      setPingTestResult({
        success: false,
        statusCode: 0,
        latencyMs: 0,
        message: err.message || 'Ping request failed',
      });
    } finally {
      setIsTestingPing(false);
    }
  };

  const handleDownloadZip = () => {
    setIsDownloading(true);
    window.location.href = resolveApiUrl('/api/download/bot-folder');
    setTimeout(() => setIsDownloading(false), 2000);
  };

  const handleRunPairingTest = async () => {
    setIsTesting(true);
    setTestResult(null);
    try {
      const res = await apiFetch('/api/pair', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({ phone: testPhone }),
      });

      const json = await res.json();
      setTestResult({
        status: res.status,
        ok: res.ok,
        data: json,
      });
    } catch (err: any) {
      setTestResult({
        status: 500,
        ok: false,
        data: { error: err.message },
      });
    } finally {
      setIsTesting(false);
    }
  };

  return (
    <div className="space-y-8 max-w-5xl mx-auto pb-12">
      {/* Header */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 border-b border-slate-800 pb-5">
        <div>
          <div className="flex items-center space-x-2">
            <h2 className="text-xl sm:text-2xl font-extrabold text-white flex items-center space-x-2.5">
              <Cloud className="w-6 h-6 text-cyan-400" />
              <span>Render Deployment &amp; 24/7 Keep-Alive Guardian</span>
            </h2>
            <span className="px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 text-[10px] font-bold uppercase tracking-wider">
              24/7 Active
            </span>
          </div>
          <p className="text-xs text-slate-400 mt-1">
            Manage your backend Render URL, monitor self-ping heartbeat, and prevent inactivity spin-downs on free-tier hosting.
          </p>
        </div>

        <button
          onClick={handleDownloadZip}
          disabled={isDownloading}
          className="px-4 py-2.5 rounded-xl font-bold text-xs bg-gradient-to-r from-cyan-400 to-emerald-400 hover:from-cyan-300 hover:to-emerald-300 text-slate-950 flex items-center space-x-2 shadow-lg shadow-cyan-500/20 cursor-pointer disabled:opacity-50 transition-all shrink-0"
        >
          {isDownloading ? (
            <RefreshCw className="w-4 h-4 animate-spin text-slate-950" />
          ) : (
            <Download className="w-4 h-4 text-slate-950" />
          )}
          <span>Download Vercel Pairing Site (ZIP)</span>
        </button>
      </div>

      {/* ==================================================== */}
      {/* 24/7 KEEP-ALIVE & RENDER URL MANAGEMENT CARD */}
      {/* ==================================================== */}
      <div className="glass-panel-glow rounded-3xl p-6 sm:p-8 border-cyan-500/30 space-y-6">
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 border-b border-slate-800/80 pb-4">
          <div className="flex items-center space-x-3">
            <div className="w-10 h-10 rounded-2xl bg-cyan-500/10 border border-cyan-500/30 flex items-center justify-center text-cyan-400 shadow-inner">
              <Activity className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm sm:text-base font-extrabold text-white flex items-center space-x-2">
                <span>Manage Render Deployment URL</span>
                <span className="px-2 py-0.5 rounded-full text-[10px] bg-cyan-950 text-cyan-300 border border-cyan-500/30 font-mono">
                  Database Synced
                </span>
              </h3>
              <p className="text-xs text-slate-400">
                Configure your public Render web service URL. The bot uses this for keep-alive self-pings and Vercel edge rewrites.
              </p>
            </div>
          </div>

          {/* Real-time Status Badge */}
          <div className="flex items-center space-x-2">
            <span
              className={`px-3 py-1 rounded-xl text-xs font-bold border flex items-center space-x-1.5 ${
                keepAliveEnabled
                  ? 'bg-emerald-950/60 border-emerald-500/40 text-emerald-300'
                  : 'bg-slate-900 border-slate-800 text-slate-400'
              }`}
            >
              <Radio
                className={`w-3.5 h-3.5 ${keepAliveEnabled ? 'text-emerald-400 animate-pulse' : 'text-slate-500'}`}
              />
              <span>{keepAliveEnabled ? '24/7 Keep-Alive Active' : 'Keep-Alive Paused'}</span>
            </span>
          </div>
        </div>

        {/* Status Notification Banner */}
        {statusMessage && (
          <div
            className={`p-3.5 rounded-2xl text-xs flex items-center space-x-2.5 ${
              statusMessage.type === 'success'
                ? 'bg-emerald-950/60 border border-emerald-500/40 text-emerald-200'
                : 'bg-rose-950/60 border border-rose-500/40 text-rose-200'
            }`}
          >
            {statusMessage.type === 'success' ? (
              <CheckCircle className="w-4 h-4 text-emerald-400 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
            )}
            <span className="font-medium">{statusMessage.text}</span>
          </div>
        )}

        {/* Form Inputs */}
        <form onSubmit={handleSaveRenderUrl} className="space-y-4">
          <div>
            <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-1.5">
              Configured Render Deployment URL
            </label>
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="url"
                value={renderUrlInput}
                onChange={(e) => setRenderUrlInput(e.target.value)}
                placeholder="https://your-bot-name.onrender.com"
                required
                className="flex-1 px-4 py-3 rounded-2xl bg-slate-950 border border-slate-800 text-xs sm:text-sm font-mono text-cyan-300 focus:outline-none focus:border-cyan-400 placeholder:text-slate-600 font-semibold"
              />
              <div className="flex space-x-2">
                <button
                  type="button"
                  disabled={isTestingPing}
                  onClick={handleTestPing}
                  className="px-4 py-3 rounded-2xl font-bold text-xs bg-slate-900 hover:bg-slate-800 text-slate-200 border border-slate-800 hover:border-slate-700 flex items-center space-x-1.5 cursor-pointer disabled:opacity-50 transition-colors shrink-0"
                >
                  {isTestingPing ? (
                    <RefreshCw className="w-4 h-4 animate-spin text-cyan-400" />
                  ) : (
                    <Zap className="w-4 h-4 text-amber-400" />
                  )}
                  <span>Test Ping</span>
                </button>

                <button
                  type="submit"
                  disabled={isSaving}
                  className="px-5 py-3 rounded-2xl font-bold text-xs bg-gradient-to-r from-cyan-400 to-emerald-400 hover:from-cyan-300 hover:to-emerald-300 text-slate-950 flex items-center space-x-1.5 shadow-md shadow-cyan-500/20 cursor-pointer disabled:opacity-50 transition-all shrink-0"
                >
                  {isSaving ? (
                    <>
                      <RefreshCw className="w-4 h-4 animate-spin text-slate-950" />
                      <span>Saving...</span>
                    </>
                  ) : (
                    <>
                      <Save className="w-4 h-4 text-slate-950" />
                      <span>Save &amp; Apply URL</span>
                    </>
                  )}
                </button>
              </div>
            </div>
            <p className="text-[11px] text-slate-500 mt-1.5">
              When saved, this URL is securely stored in SQLite database (<code className="text-slate-400">bot_settings</code>) and automatically syncs edge rewrites for your Vercel pairing site.
            </p>
          </div>

          {/* Test Ping Diagnostic Feedback Box */}
          {pingTestResult && (
            <div
              className={`p-3.5 rounded-2xl text-xs font-mono border flex items-center justify-between ${
                pingTestResult.success
                  ? 'bg-emerald-950/40 border-emerald-500/30 text-emerald-300'
                  : 'bg-rose-950/40 border-rose-500/30 text-rose-300'
              }`}
            >
              <div className="flex items-center space-x-2">
                {pingTestResult.success ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                ) : (
                  <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
                )}
                <span>
                  {pingTestResult.success ? 'Dyno Responsive & Awake' : 'Ping Failed'}:{' '}
                  <strong>{pingTestResult.message}</strong>
                </span>
              </div>
              {pingTestResult.latencyMs > 0 && (
                <span className="px-2 py-0.5 rounded-md bg-slate-900 border border-slate-800 text-[11px] font-bold text-white shrink-0 ml-2">
                  ⚡ {pingTestResult.latencyMs} ms
                </span>
              )}
            </div>
          )}

          {/* Keep-Alive Worker Controls */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2">
            {/* Toggle Card */}
            <div className="p-4 rounded-2xl bg-slate-950/70 border border-slate-800 flex items-center justify-between">
              <div>
                <span className="text-xs font-bold text-white block">
                  24/7 Self-Pinger Worker
                </span>
                <span className="text-[11px] text-slate-400 block mt-0.5">
                  Sends periodic HTTP requests to prevent Render free-tier sleep
                </span>
              </div>
              <label className="relative inline-flex items-center cursor-pointer ml-3">
                <input
                  type="checkbox"
                  checked={keepAliveEnabled}
                  onChange={(e) => setKeepAliveEnabled(e.target.checked)}
                  className="sr-only peer"
                />
                <div className="w-11 h-6 bg-slate-800 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-cyan-500" />
              </label>
            </div>

            {/* Interval Selector */}
            <div className="p-4 rounded-2xl bg-slate-950/70 border border-slate-800 flex items-center justify-between">
              <div>
                <span className="text-xs font-bold text-white block">
                  Self-Ping Frequency
                </span>
                <span className="text-[11px] text-slate-400 block mt-0.5">
                  Render sleeps after 15m. Default: 10m
                </span>
              </div>
              <select
                value={intervalMinutes}
                onChange={(e) => setIntervalMinutes(parseInt(e.target.value, 10))}
                className="px-3 py-1.5 rounded-xl bg-slate-900 border border-slate-800 text-xs text-white focus:outline-none focus:border-cyan-400 cursor-pointer font-bold font-mono"
              >
                <option value={5}>Every 5 mins</option>
                <option value={10}>Every 10 mins (Optimal)</option>
                <option value={14}>Every 14 mins</option>
              </select>
            </div>
          </div>
        </form>

        {/* Live Diagnostics Metrics */}
        {keepAliveData && (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2 text-xs">
            <div className="p-3.5 rounded-2xl bg-slate-950/60 border border-slate-800">
              <span className="text-slate-500 text-[10px] block uppercase font-bold tracking-wider">
                Total Self-Pings
              </span>
              <span className="text-base font-extrabold text-white font-mono mt-0.5 block">
                {keepAliveData.totalPings || 0}
              </span>
              <span className="text-[10px] text-emerald-400 font-semibold">
                {keepAliveData.successfulPings || 0} successful
              </span>
            </div>

            <div className="p-3.5 rounded-2xl bg-slate-950/60 border border-slate-800">
              <span className="text-slate-500 text-[10px] block uppercase font-bold tracking-wider">
                Last Heartbeat
              </span>
              <span className="text-base font-extrabold text-white font-mono mt-0.5 block">
                {keepAliveData.lastPingAt
                  ? new Date(keepAliveData.lastPingAt).toLocaleTimeString()
                  : 'Pending'}
              </span>
              <span className="text-[10px] text-slate-400">
                {keepAliveData.lastPingLatencyMs > 0 ? `${keepAliveData.lastPingLatencyMs}ms latency` : 'Waiting'}
              </span>
            </div>

            <div className="p-3.5 rounded-2xl bg-slate-950/60 border border-slate-800">
              <span className="text-slate-500 text-[10px] block uppercase font-bold tracking-wider">
                Uptime Guardian
              </span>
              <span className="text-base font-extrabold text-emerald-400 font-mono mt-0.5 block">
                100% Active
              </span>
              <span className="text-[10px] text-slate-400">Crash resilient</span>
            </div>

            <div className="p-3.5 rounded-2xl bg-slate-950/60 border border-slate-800">
              <span className="text-slate-500 text-[10px] block uppercase font-bold tracking-wider">
                Public Monitor URL
              </span>
              <span className="text-xs font-mono text-cyan-300 truncate block mt-1">
                /health
              </span>
              <span className="text-[10px] text-slate-400">Zero downtime path</span>
            </div>
          </div>
        )}
      </div>

      {/* ==================================================== */}
      {/* ARCHITECTURE OVERVIEW CARDS */}
      {/* ==================================================== */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        {/* Render Card */}
        <div className="glass-panel-glow rounded-2xl p-6 border-slate-800 space-y-4">
          <div className="flex items-center justify-between border-b border-slate-800/80 pb-3">
            <div className="flex items-center space-x-2.5 text-cyan-400 font-bold">
              <Server className="w-5 h-5" />
              <span className="text-sm uppercase tracking-wider text-white">Backend Host: Render.com</span>
            </div>
            <span className="px-2 py-0.5 rounded-md bg-cyan-950 text-cyan-300 border border-cyan-500/30 text-[10px] font-mono">
              Node.js + Baileys
            </span>
          </div>

          <div className="space-y-2 text-xs text-slate-300">
            <p><strong>Responsibilities on Render:</strong></p>
            <ul className="space-y-1 list-disc pl-4 text-slate-400 text-[11px]">
              <li>Runs the permanent WhatsApp Baileys connection worker.</li>
              <li>Runs the 24/7 self-pinger worker to prevent dyno freeze.</li>
              <li>Stores SQLite database (<code className="text-slate-300">bot.sqlite</code>) &amp; sessions.</li>
              <li>Hosts this authenticated <strong>Admin Control Panel</strong>.</li>
            </ul>
          </div>

          <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 space-y-1.5">
            <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">
              Active Public Service URL
            </span>
            <div className="flex items-center justify-between font-mono text-xs text-cyan-300">
              <span className="truncate">{renderUrlInput}</span>
              <button
                type="button"
                onClick={() => copyToClipboard(renderUrlInput, 'render_url')}
                className="ml-2 text-slate-400 hover:text-white cursor-pointer"
              >
                {isCopied === 'render_url' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              </button>
            </div>
          </div>
        </div>

        {/* Vercel Card */}
        <div className="glass-panel-glow rounded-2xl p-6 border-slate-800 space-y-4">
          <div className="flex items-center justify-between border-b border-slate-800/80 pb-3">
            <div className="flex items-center space-x-2.5 text-emerald-400 font-bold">
              <Globe className="w-5 h-5" />
              <span className="text-sm uppercase tracking-wider text-white">Frontend Host: Vercel</span>
            </div>
            <span className="px-2 py-0.5 rounded-md bg-emerald-950 text-emerald-300 border border-emerald-500/30 text-[10px] font-mono">
              React + Vite SPA
            </span>
          </div>

          <div className="space-y-2 text-xs text-slate-300">
            <p><strong>Responsibilities on Vercel:</strong></p>
            <ul className="space-y-1 list-disc pl-4 text-slate-400 text-[11px]">
              <li>Lightning-fast edge delivery for the user-facing pairing site.</li>
              <li>Clean phone number input with country codes &amp; auto-detection.</li>
              <li>Generates 8-digit Baileys code with live countdown.</li>
              <li className="text-emerald-400 font-semibold">100% Clean: No backend URLs or admin links exposed to visitors.</li>
            </ul>
          </div>

          <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 space-y-1.5">
            <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">
              Edge Proxy Rewrite Target
            </span>
            <div className="font-mono text-xs text-emerald-300 flex items-center justify-between">
              <span className="truncate">/api/* &rarr; {renderUrlInput}/api/*</span>
              <button
                type="button"
                onClick={() => copyToClipboard(renderUrlInput, 'env_var')}
                className="ml-2 text-slate-400 hover:text-white cursor-pointer"
              >
                {isCopied === 'env_var' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* ==================================================== */}
      {/* 24/7 OPERATION TIPS & EXTERNAL MONITORS */}
      {/* ==================================================== */}
      <div className="p-5 rounded-3xl bg-slate-950/70 border border-slate-800 space-y-3">
        <div className="flex items-center space-x-2 text-amber-400">
          <Clock className="w-4 h-4" />
          <h4 className="text-xs font-bold uppercase tracking-wider text-white">
            How 24/7 Operation Works on Render
          </h4>
        </div>
        <p className="text-xs text-slate-300 leading-relaxed">
          Render's free tier automatically pauses web services when no HTTP requests are received for 15 minutes. Our built-in Keep-Alive Guardian continuously issues a self-ping every <strong>{intervalMinutes} minutes</strong> to keep the dyno hot and active.
        </p>
        <div className="p-3 rounded-xl bg-slate-900 border border-slate-800 text-[11px] text-slate-400 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2">
          <span>
            Optional External Monitor Webhook:{' '}
            <strong className="text-cyan-300 font-mono">{renderUrlInput}/health</strong>
          </span>
          <button
            type="button"
            onClick={() => copyToClipboard(`${renderUrlInput}/health`, 'health_url')}
            className="text-xs text-cyan-400 hover:text-cyan-300 font-semibold cursor-pointer shrink-0"
          >
            {isCopied === 'health_url' ? 'Copied Health URL!' : 'Copy Health URL for UptimeRobot'}
          </button>
        </div>
      </div>

      {/* ==================================================== */}
      {/* STEP-BY-STEP DEPLOYMENT GUIDE */}
      {/* ==================================================== */}
      <div className="glass-panel rounded-2xl p-6 sm:p-8 border-slate-800 space-y-6">
        <div className="flex items-center space-x-2.5 text-cyan-400">
          <Terminal className="w-5 h-5" />
          <h3 className="text-base font-bold text-white uppercase tracking-wider">
            Step-by-Step Setup Guide (Render + Vercel)
          </h3>
        </div>

        <div className="space-y-4">
          {/* Step 1 */}
          <div className="p-4 rounded-xl bg-slate-950/70 border border-slate-800 space-y-2">
            <div className="flex items-center space-x-2">
              <span className="w-6 h-6 rounded-full bg-cyan-500/20 text-cyan-400 text-xs font-bold font-mono flex items-center justify-center">
                1
              </span>
              <h4 className="text-xs font-bold text-white uppercase tracking-wider">
                Deploy Backend on Render.com
              </h4>
            </div>
            <p className="text-xs text-slate-400 pl-8 leading-relaxed">
              Push your bot code to GitHub, then go to <strong>Render.com &gt; New Web Service</strong> and select your repository.
            </p>
            <div className="pl-8 pt-1 grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px] font-mono text-slate-300">
              <div className="p-2.5 rounded-lg bg-slate-900 border border-slate-800">
                <span className="text-slate-500 block">Build Command:</span>
                <code>npm install &amp;&amp; npm run build</code>
              </div>
              <div className="p-2.5 rounded-lg bg-slate-900 border border-slate-800">
                <span className="text-slate-500 block">Start Command:</span>
                <code>npm start</code>
              </div>
              <div className="p-2.5 rounded-lg bg-slate-900 border border-slate-800">
                <span className="text-slate-500 block">Health Check Path:</span>
                <code>/health</code>
              </div>
              <div className="p-2.5 rounded-lg bg-slate-900 border border-slate-800">
                <span className="text-slate-500 block">Environment Variable:</span>
                <code>ADMIN_PASSWORD=your_password</code>
              </div>
            </div>
          </div>

          {/* Step 2 */}
          <div className="p-4 rounded-xl bg-slate-950/70 border border-slate-800 space-y-2">
            <div className="flex items-center space-x-2">
              <span className="w-6 h-6 rounded-full bg-emerald-500/20 text-emerald-400 text-xs font-bold font-mono flex items-center justify-center">
                2
              </span>
              <h4 className="text-xs font-bold text-white uppercase tracking-wider">
                Deploy Pairing Website to Vercel (Direct GitHub Auto-Detect)
              </h4>
            </div>
            <p className="text-xs text-slate-400 pl-8 leading-relaxed">
              Connect this exact same GitHub repository directly to Vercel! Our configured root <code className="text-cyan-300 font-mono">vercel.json</code> and <code className="text-cyan-300 font-mono">vercel-build</code> script auto-detects and deploys the pairing portal automatically.
            </p>
            <ol className="pl-12 list-decimal text-xs text-slate-400 space-y-1.5">
              <li>
                In <strong>Vercel.com &gt; Add New Project</strong>, import this GitHub repository directly.
              </li>
              <li>
                <strong>Auto-Detection</strong>: Vercel reads the root <code className="text-cyan-300 font-mono">vercel.json</code> and compiles the pairing site automatically.
              </li>
              <li>
                Click <strong>Deploy</strong>. Your pairing portal is live with edge routing to your Render backend!
              </li>
            </ol>
          </div>

          {/* Step 3 */}
          <div className="p-4 rounded-xl bg-slate-950/70 border border-slate-800 space-y-2">
            <div className="flex items-center space-x-2">
              <span className="w-6 h-6 rounded-full bg-pink-500/20 text-pink-400 text-xs font-bold font-mono flex items-center justify-center">
                3
              </span>
              <h4 className="text-xs font-bold text-white uppercase tracking-wider">
                User Enters Phone &amp; Pairs Instantly
              </h4>
            </div>
            <p className="text-xs text-slate-400 pl-8 leading-relaxed">
              When a user visits your Vercel site and requests a pairing code:
            </p>
            <ul className="pl-12 list-disc text-xs text-slate-400 space-y-1">
              <li>The Vercel site sends a secure proxied API request to your Render backend: <code className="text-cyan-300">POST /api/pair</code>.</li>
              <li>Render calls Baileys <code className="text-cyan-300">requestPairingCode()</code> and returns the 8-digit code.</li>
              <li>User enters the code into WhatsApp: <strong>Settings &gt; Linked Devices &gt; Link with phone number</strong>.</li>
              <li>WhatsApp connects, and the bot remains connected 24/7!</li>
            </ul>
          </div>
        </div>
      </div>

      {/* Live Pairing API Tester */}
      <div className="glass-panel-glow rounded-2xl p-6 border-slate-800 space-y-4">
        <div className="flex items-center justify-between border-b border-slate-800 pb-3">
          <div className="flex items-center space-x-2 text-cyan-400">
            <Smartphone className="w-5 h-5" />
            <h3 className="text-sm font-bold text-white uppercase tracking-wider">
              Live Pairing API Diagnostic Test
            </h3>
          </div>
          <span className="text-[10px] text-slate-400 font-mono">
            Endpoint: POST /api/pair
          </span>
        </div>

        <p className="text-xs text-slate-400">
          Test whether your Render backend generates valid Baileys pairing codes right now.
        </p>

        <div className="flex flex-col sm:flex-row gap-2">
          <input
            type="tel"
            value={testPhone}
            onChange={(e) => setTestPhone(e.target.value)}
            placeholder="923261234567"
            className="flex-1 px-4 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-xs font-mono text-white focus:outline-none focus:border-cyan-400"
          />
          <button
            type="button"
            disabled={isTesting}
            onClick={handleRunPairingTest}
            className="px-5 py-2.5 rounded-xl font-bold text-xs bg-cyan-500 hover:bg-cyan-400 text-slate-950 flex items-center justify-center space-x-1.5 cursor-pointer disabled:opacity-50"
          >
            {isTesting ? (
              <>
                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                <span>Requesting Code...</span>
              </>
            ) : (
              <>
                <Terminal className="w-3.5 h-3.5" />
                <span>Test Pairing Endpoint</span>
              </>
            )}
          </button>
        </div>

        {testResult && (
          <div className="mt-3 p-3.5 rounded-xl bg-slate-950 border border-slate-800 text-xs font-mono space-y-1.5">
            <div className="flex items-center justify-between">
              <span className={testResult.ok ? 'text-emerald-400 font-bold' : 'text-rose-400 font-bold'}>
                HTTP {testResult.status} {testResult.ok ? 'SUCCESS' : 'ERROR'}
              </span>
              {testResult.data?.data?.formattedCode && (
                <span className="px-2 py-0.5 rounded bg-emerald-950 border border-emerald-500/30 text-emerald-300 font-bold text-sm">
                  Generated Code: {testResult.data.data.formattedCode}
                </span>
              )}
            </div>
            <pre className="text-[11px] text-slate-300 overflow-x-auto p-2 bg-slate-900 rounded-lg">
              {JSON.stringify(testResult.data, null, 2)}
            </pre>
          </div>
        )}
      </div>
    </div>
  );
};
