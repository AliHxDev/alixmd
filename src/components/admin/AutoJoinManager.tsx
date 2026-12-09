import React, { useState, useEffect } from 'react';
import {
  Radio,
  Users,
  Plus,
  Trash2,
  CheckCircle2,
  AlertCircle,
  Clock,
  Loader2,
  ExternalLink,
  Copy,
  Check,
  Zap,
  RefreshCw,
  Sparkles,
  Link as LinkIcon,
  HelpCircle,
} from 'lucide-react';
import type { AutoJoinItem } from '../../types';
import { parseAutoJoinLink } from '../../utils/phone';
import { apiFetch } from '../../config/backendUrl';

interface AutoJoinManagerProps {
  token: string;
  onRefresh: () => void;
  isBotConnected?: boolean;
}

export const AutoJoinManager: React.FC<AutoJoinManagerProps> = ({
  token,
  onRefresh,
  isBotConnected = false,
}) => {
  const [items, setItems] = useState<AutoJoinItem[]>([]);
  const [autoJoinEnabled, setAutoJoinEnabled] = useState(true);
  const [isLoading, setIsLoading] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isRunningNow, setIsRunningNow] = useState(false);
  const [copiedId, setCopiedId] = useState<number | null>(null);

  // Form input
  const [linkInput, setLinkInput] = useState('');
  const [titleInput, setTitleInput] = useState('');
  const [statusMessage, setStatusMessage] = useState<{
    type: 'success' | 'error' | 'info';
    text: string;
  } | null>(null);

  // Live parsed preview of input
  const parsedPreview = linkInput.trim() ? parseAutoJoinLink(linkInput) : null;

  const safeReadJson = async (res: Response): Promise<any> => {
    const rawText = await res.text();
    if (!rawText || !rawText.trim()) return {};
    try {
      return JSON.parse(rawText);
    } catch {
      throw new Error(
        res.ok
          ? 'Server returned an unexpected response format. Please refresh and try again.'
          : `Request failed (HTTP ${res.status}). Please try again.`
      );
    }
  };

  const fetchItems = async () => {
    setIsLoading(true);
    try {
      const res = await apiFetch('/api/admin/auto-joins', {
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
        },
      });
      if (res.ok) {
        const json = await safeReadJson(res);
        if (json.success && json.data) {
          setItems(json.data.items || []);
          setAutoJoinEnabled(json.data.autoJoinEnabled !== false);
        }
      }
    } catch (err: any) {
      console.warn('Failed to load auto-join items:', err);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchItems();
  }, [token]);

  const handleCopyJid = async (id: number, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 2000);
    } catch {}
  };

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!linkInput.trim()) return;

    setIsSubmitting(true);
    setStatusMessage(null);

    try {
      const res = await apiFetch('/api/admin/auto-joins', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          link: linkInput.trim(),
          title: titleInput.trim() || undefined,
        }),
      });

      const json = await safeReadJson(res);
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Failed to add item');
      }

      setStatusMessage({
        type: 'success',
        text: `Successfully added ${json.data?.type === 'channel' ? 'Channel' : 'Group'}! ${
          isBotConnected ? 'Auto-joining for connected account now.' : 'Will automatically join upon connection.'
        }`,
      });
      setLinkInput('');
      setTitleInput('');
      await fetchItems();
      onRefresh();
    } catch (err: any) {
      setStatusMessage({ type: 'error', text: err.message || 'Error adding auto-join item.' });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleToggle = async (id: number, currentEnabled: number) => {
    const nextVal = currentEnabled !== 1;
    try {
      const res = await apiFetch(`/api/admin/auto-joins/${id}/toggle`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ enabled: nextVal }),
      });
      if (res.ok) {
        setItems((prev) =>
          prev.map((item) => (item.id === id ? { ...item, enabled: nextVal ? 1 : 0 } : item))
        );
      }
    } catch (err: any) {
      console.warn('Failed to toggle item:', err);
    }
  };

  const handleDelete = async (id: number, title?: string | null) => {
    if (!confirm(`Are you sure you want to remove "${title || 'this item'}" from auto-join?`)) return;

    try {
      const res = await apiFetch(`/api/admin/auto-joins/${id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        setItems((prev) => prev.filter((x) => x.id !== id));
        setStatusMessage({ type: 'info', text: 'Auto-join item removed.' });
      }
    } catch (err: any) {
      console.warn('Failed to delete item:', err);
    }
  };

  const handleRunNow = async () => {
    setIsRunningNow(true);
    setStatusMessage(null);
    try {
      const res = await apiFetch('/api/admin/auto-joins/run-now', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });
      const json = await safeReadJson(res);
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Failed to execute auto-join');
      }

      setStatusMessage({
        type: 'success',
        text: `Execution completed: Followed ${json.data?.followedChannels || 0} channel(s) and joined ${
          json.data?.joinedGroups || 0
        } group(s)!`,
      });
      await fetchItems();
      onRefresh();
    } catch (err: any) {
      setStatusMessage({ type: 'error', text: err.message || 'Auto-join execution failed' });
    } finally {
      setIsRunningNow(false);
    }
  };

  const handleToggleMasterSetting = async () => {
    const next = !autoJoinEnabled;
    try {
      await apiFetch('/api/admin/settings', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          key: 'auto_join_on_connect_enabled',
          value: next ? 'true' : 'false',
        }),
      });
      setAutoJoinEnabled(next);
      setStatusMessage({
        type: 'info',
        text: `Auto-join on connect ${next ? 'enabled' : 'disabled'}.`,
      });
    } catch (err: any) {
      console.warn('Failed to update setting:', err);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200/80 pb-4">
        <div>
          <div className="flex items-center gap-2.5">
            <Radio className="w-5 h-5 text-blue-600" />
            <h2 className="text-xl font-extrabold text-slate-950 tracking-tight">
              Auto-Join Channels &amp; Groups
            </h2>
            <span className="text-[11px] font-mono font-bold px-2.5 py-0.5 rounded-full bg-blue-50 text-blue-700 border border-blue-200/80 tabular-nums">
              {items.filter((x) => x.enabled === 1).length} Active
            </span>
          </div>
          <p className="text-xs font-medium text-slate-600 mt-1">
            Whenever a WhatsApp number pairs or connects to the bot, it automatically joins/follows these channels and groups.
          </p>
        </div>

        {/* Action Controls */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={isRunningNow || !isBotConnected}
            onClick={handleRunNow}
            title={!isBotConnected ? 'Bot must be connected to run manual join' : 'Test joining all enabled items now'}
            className="exec-util-btn px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-2 cursor-pointer disabled:opacity-50"
          >
            {isRunningNow ? (
              <RefreshCw className="w-3.5 h-3.5 animate-spin text-blue-600" />
            ) : (
              <Zap className="w-3.5 h-3.5 text-amber-500" />
            )}
            <span>Join Now</span>
          </button>
        </div>
      </div>

      {/* Status Alerts */}
      {statusMessage && (
        <div
          className={`p-3.5 rounded-xl text-xs flex items-center space-x-2.5 border ${
            statusMessage.type === 'success'
              ? 'bg-emerald-950/70 border-emerald-500/40 text-emerald-200'
              : statusMessage.type === 'error'
              ? 'bg-rose-950/70 border-rose-500/40 text-rose-200'
              : 'bg-cyan-950/70 border-cyan-500/40 text-cyan-200'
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

      {/* Master Automation Switch */}
      <div className="glass-panel rounded-2xl p-4 border-slate-800 flex items-center justify-between">
        <div>
          <span className="text-xs font-bold text-white block">Auto-Join on WhatsApp Bot Connect</span>
          <span className="text-[11px] text-slate-400">
            When enabled, every new WhatsApp connection immediately follows all configured channels and joins groups.
          </span>
        </div>
        <button
          type="button"
          onClick={handleToggleMasterSetting}
          className={`w-12 h-6 rounded-full transition-colors relative cursor-pointer ${
            autoJoinEnabled ? 'bg-cyan-500' : 'bg-slate-800'
          }`}
        >
          <span
            className={`w-5 h-5 rounded-full bg-white absolute top-0.5 transition-transform ${
              autoJoinEnabled ? 'right-0.5' : 'left-0.5'
            }`}
          />
        </button>
      </div>

      {/* Add New Channel / Group Card */}
      <div className="glass-panel-glow rounded-2xl p-6 border-slate-800 space-y-4">
        <div className="flex items-center space-x-2 border-b border-slate-800/80 pb-3">
          <Plus className="w-4 h-4 text-cyan-400" />
          <h3 className="text-sm font-bold text-white uppercase tracking-wider">
            Add WhatsApp Channel or Group
          </h3>
        </div>

        <form onSubmit={handleAdd} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-2">
              <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-1.5">
                Channel / Group Invite Link
              </label>
              <div className="relative">
                <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-500">
                  <LinkIcon className="w-4 h-4" />
                </div>
                <input
                  type="text"
                  value={linkInput}
                  onChange={(e) => setLinkInput(e.target.value)}
                  placeholder="https://whatsapp.com/channel/... or https://chat.whatsapp.com/..."
                  required
                  className="w-full pl-9 pr-3 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-xs text-white focus:outline-none focus:border-cyan-400 font-mono"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-1.5">
                Title / Label (Optional)
              </label>
              <input
                type="text"
                value={titleInput}
                onChange={(e) => setTitleInput(e.target.value)}
                placeholder="e.g. Official Channel"
                className="w-full px-3 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-xs text-white focus:outline-none focus:border-cyan-400"
              />
            </div>
          </div>

          {/* Live Parsing Preview */}
          {parsedPreview && (
            <div
              className={`p-3 rounded-xl text-xs font-mono border flex items-center justify-between ${
                parsedPreview.valid
                  ? 'bg-cyan-950/40 border-cyan-500/30 text-cyan-300'
                  : 'bg-rose-950/40 border-rose-500/30 text-rose-300'
              }`}
            >
              <div className="flex items-center space-x-2">
                {parsedPreview.valid ? (
                  <CheckCircle2 className="w-4 h-4 text-cyan-400 shrink-0" />
                ) : (
                  <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
                )}
                <span>
                  {parsedPreview.valid
                    ? `Detected: ${parsedPreview.type === 'channel' ? 'WhatsApp Channel' : 'Group'} • Verified Invite Link`
                    : parsedPreview.error}
                </span>
              </div>
              {parsedPreview.valid && (
                <span className="text-[10px] uppercase font-bold px-2 py-0.5 rounded bg-slate-900 text-cyan-300 shrink-0 ml-2">
                  {parsedPreview.displayHint}
                </span>
              )}
            </div>
          )}

          {/* Quick Preset Buttons */}
          <div>
            <span className="text-[11px] text-slate-400 font-medium block mb-1.5">Quick Presets:</span>
            <div className="flex flex-wrap gap-2">
              {[
                {
                  label: '120363403978278535@newsletter',
                  val: '120363403978278535@newsletter',
                  title: 'Official Channel',
                },
                {
                  label: 'https://whatsapp.com/channel/0029Va4K0PZ4Crfhj3P5kO2m',
                  val: 'https://whatsapp.com/channel/0029Va4K0PZ4Crfhj3P5kO2m',
                  title: 'Ali-MD Updates',
                },
              ].map((p) => (
                <button
                  key={p.label}
                  type="button"
                  onClick={() => {
                    setLinkInput(p.val);
                    if (!titleInput) setTitleInput(p.title);
                  }}
                  className="px-2.5 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 text-slate-300 border border-slate-800 text-[11px] font-mono cursor-pointer transition-colors"
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex justify-end pt-1">
            <button
              type="submit"
              disabled={isSubmitting || (parsedPreview !== null && !parsedPreview.valid)}
              className="exec-sapphire-btn px-5 py-2.5 rounded-xl font-bold text-xs flex items-center gap-2 cursor-pointer disabled:opacity-50"
            >
              {isSubmitting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Adding &amp; Resolving...</span>
                </>
              ) : (
                <>
                  <Plus className="w-4 h-4" />
                  <span>Add to Auto-Join List</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>

      {/* Configured List Card */}
      <div className="glass-panel-glow rounded-2xl p-6 border-slate-800 space-y-4">
        <div className="flex items-center justify-between border-b border-slate-800/80 pb-3">
          <h3 className="text-sm font-bold text-white uppercase tracking-wider">
            Configured Channels &amp; Groups ({items.length})
          </h3>
          <span className="text-[11px] text-slate-400">
            Automatic following occurs whenever bot connects
          </span>
        </div>

        {isLoading ? (
          <div className="text-center py-8">
            <Loader2 className="w-6 h-6 animate-spin text-cyan-400 mx-auto mb-2" />
            <p className="text-xs text-slate-400">Loading auto-join items...</p>
          </div>
        ) : items.length === 0 ? (
          <div className="text-center py-10 border border-dashed border-slate-800 rounded-xl space-y-2">
            <Radio className="w-8 h-8 text-slate-600 mx-auto" />
            <p className="text-xs text-slate-400">No channels or groups configured for auto-join yet.</p>
            <p className="text-[11px] text-slate-500">
              Paste a WhatsApp channel link or group link above to automatically join on connect.
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {items.map((item) => (
              <div
                key={item.id}
                className={`p-4 rounded-xl border transition-all ${
                  item.enabled === 1
                    ? 'bg-slate-950/70 border-slate-800/90 hover:border-slate-700'
                    : 'bg-slate-950/40 border-slate-900 opacity-60'
                }`}
              >
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  {/* Left: Icon & Title & JID */}
                  <div className="flex items-start space-x-3 min-w-0">
                    <div
                      className={`p-2 rounded-xl mt-0.5 ${
                        item.type === 'channel'
                          ? 'bg-cyan-500/10 text-cyan-400 border border-cyan-500/20'
                          : 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/20'
                      }`}
                    >
                      {item.type === 'channel' ? (
                        <Radio className="w-4 h-4" />
                      ) : (
                        <Users className="w-4 h-4" />
                      )}
                    </div>

                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center space-x-2">
                        <span className="text-xs font-bold text-white truncate">
                          {item.title || (item.type === 'channel' ? 'WhatsApp Channel' : 'WhatsApp Group')}
                        </span>
                        <span
                          className={`text-[9px] uppercase font-bold tracking-wider px-1.5 py-0.2 rounded border ${
                            item.type === 'channel'
                              ? 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30'
                              : 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                          }`}
                        >
                          {item.type === 'channel' ? 'Channel (Newsletter)' : 'Group'}
                        </span>
                      </div>

                      {/* Target Status & Link */}
                      <div className="flex flex-wrap items-center gap-2">
                        {item.resolved_jid ? (
                          <button
                            type="button"
                            onClick={() => handleCopyJid(item.id, item.resolved_jid!)}
                            title="Copy resolved JID"
                            className="text-[11px] font-mono font-medium text-emerald-400 bg-emerald-950/60 hover:bg-emerald-900/70 px-2 py-0.5 rounded-lg border border-emerald-500/30 flex items-center gap-1.5 cursor-pointer transition-colors"
                          >
                            <CheckCircle2 className="w-3 h-3 text-emerald-400 shrink-0" />
                            <span>{item.resolved_jid}</span>
                            {copiedId === item.id ? (
                              <Check className="w-3 h-3 text-emerald-300 shrink-0" />
                            ) : (
                              <Copy className="w-3 h-3 text-emerald-400/80 shrink-0" />
                            )}
                          </button>
                        ) : (
                          <span className="text-[10px] text-amber-400 font-mono bg-amber-500/10 px-2 py-0.5 rounded border border-amber-500/20 flex items-center gap-1">
                            <Clock className="w-3 h-3" /> Ready for connection
                          </span>
                        )}

                        <span className="text-[10px] text-slate-400 truncate max-w-xs font-mono">
                          {item.original_link}
                        </span>
                      </div>

                      {/* Status / Error description */}
                      {item.last_status && (
                        <div className="flex items-center space-x-2 text-[10px] pt-0.5">
                          {item.last_status === 'success' ? (
                            <span className="text-emerald-400 flex items-center space-x-1">
                              <CheckCircle2 className="w-3 h-3" />
                              <span>
                                Joined / Followed{' '}
                                {item.last_joined_at
                                  ? `at ${new Date(item.last_joined_at).toLocaleTimeString()}`
                                  : 'successfully'}
                              </span>
                            </span>
                          ) : item.last_status === 'failed' ? (
                            <span className="text-rose-400 flex items-center space-x-1">
                              <AlertCircle className="w-3 h-3" />
                              <span>{item.last_error || 'Join attempt failed'}</span>
                            </span>
                          ) : (
                            <span className="text-slate-400 flex items-center space-x-1">
                              <Clock className="w-3 h-3" />
                              <span>Pending auto-join on next connect</span>
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Right: Actions */}
                  <div className="flex items-center space-x-2 shrink-0 self-end sm:self-center">
                    {/* Toggle Switch */}
                    <button
                      type="button"
                      onClick={() => handleToggle(item.id, item.enabled)}
                      className={`w-10 h-5 rounded-full transition-colors relative cursor-pointer ${
                        item.enabled === 1 ? 'bg-cyan-500' : 'bg-slate-800'
                      }`}
                      title={item.enabled === 1 ? 'Disable this auto-join rule' : 'Enable this auto-join rule'}
                    >
                      <span
                        className={`w-4 h-4 rounded-full bg-white absolute top-0.5 transition-transform ${
                          item.enabled === 1 ? 'right-0.5' : 'left-0.5'
                        }`}
                      />
                    </button>

                    {/* Delete button */}
                    <button
                      type="button"
                      onClick={() => handleDelete(item.id, item.title)}
                      className="p-1.5 rounded-lg text-slate-500 hover:text-rose-400 hover:bg-rose-500/10 cursor-pointer transition-colors"
                      title="Remove"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
