import React, { useEffect, useState, useCallback, useRef } from 'react';
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  Clock,
  Eye,
  Globe,
  Loader2,
  MessageSquare,
  RefreshCw,
  Save,
  ShieldCheck,
  Wrench,
} from 'lucide-react';
import { apiFetch } from '../../config/backendUrl';
import type { MaintenanceModeStatus } from '../../types';
import { MaintenancePage } from '../MaintenancePage';

interface MaintenanceSettingsProps {
  token: string;
  onStatusChanged?: (next: MaintenanceModeStatus) => void;
  onNotify?: (type: 'success' | 'error' | 'info' | 'warn', message: string) => void;
}

const MESSAGE_PRESETS = [
  'We are performing scheduled upgrades for faster performance. Existing bots remain online.',
  'Bot Creator is temporarily paused while we deploy new updates. Please check back soon.',
  'Scheduled infrastructure maintenance is in progress. No re-pairing is needed.',
];

export const MaintenanceSettings: React.FC<MaintenanceSettingsProps> = ({
  token,
  onStatusChanged,
  onNotify,
}) => {
  const [savedState, setSavedState] = useState<MaintenanceModeStatus>({
    websiteEnabled: false,
    creatorEnabled: false,
    message: '',
    eta: '',
    updatedAt: 0,
  });
  const [draft, setDraft] = useState<MaintenanceModeStatus>({
    websiteEnabled: false,
    creatorEnabled: false,
    message: '',
    eta: '',
    updatedAt: 0,
  });
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [savingToggle, setSavingToggle] = useState<'website' | 'creator' | null>(null);
  const [previewVariant, setPreviewVariant] = useState<'website' | 'creator' | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'warning' | 'error'; text: string } | null>(null);

  // Keep parent callbacks in refs so inline arrow functions in AdminDashboard never trigger infinite re-fetches
  const onStatusChangedRef = useRef(onStatusChanged);
  const onNotifyRef = useRef(onNotify);
  const requestSeqRef = useRef(0);

  useEffect(() => {
    onStatusChangedRef.current = onStatusChanged;
  }, [onStatusChanged]);

  useEffect(() => {
    onNotifyRef.current = onNotify;
  }, [onNotify]);

  const loadMaintenance = useCallback(async (showSpinner = true) => {
    const seq = ++requestSeqRef.current;
    if (showSpinner) {
      setIsLoading(true);
    }
    try {
      const res = await apiFetch('/api/admin/maintenance', {
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
        },
        cache: 'no-store',
      });
      const json = await res.json().catch(() => ({}));
      if (seq !== requestSeqRef.current) return;
      if (res.ok && json.success && json.data) {
        setSavedState(json.data);
        setDraft(json.data);
        onStatusChangedRef.current?.(json.data);
      } else {
        setFeedback({ type: 'error', text: json.error || 'Could not load maintenance status.' });
      }
    } catch (err: any) {
      if (seq !== requestSeqRef.current) return;
      setFeedback({ type: 'error', text: err?.message || 'Network error loading maintenance settings.' });
    } finally {
      if (seq === requestSeqRef.current) {
        setIsLoading(false);
      }
    }
  }, [token]);

  useEffect(() => {
    void loadMaintenance(true);
  }, [loadMaintenance]);

  const hasUnsavedChanges =
    draft.websiteEnabled !== savedState.websiteEnabled ||
    draft.creatorEnabled !== savedState.creatorEnabled ||
    draft.message.trim() !== savedState.message.trim() ||
    draft.eta.trim() !== savedState.eta.trim();

  const applyUpdate = async (
    payload: Partial<MaintenanceModeStatus>,
    successText: string,
    toggleTarget: 'website' | 'creator' | null = null
  ) => {
    const seq = ++requestSeqRef.current;
    setIsSaving(true);
    setSavingToggle(toggleTarget);
    setFeedback(null);
    try {
      const res = await apiFetch('/api/admin/maintenance', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify(payload),
      });
      const json = await res.json().catch(() => ({}));
      if (seq !== requestSeqRef.current) return false;
      if (!res.ok || !json.success || !json.data) {
        const msg = json.error || 'Failed to save maintenance settings.';
        setFeedback({ type: 'error', text: msg });
        onNotifyRef.current?.('error', msg);
        return false;
      }
      const next: MaintenanceModeStatus = json.data;
      setSavedState(next);
      setDraft((prev) =>
        toggleTarget
          ? {
              ...prev,
              websiteEnabled: next.websiteEnabled,
              creatorEnabled: next.creatorEnabled,
              updatedAt: next.updatedAt,
            }
          : next
      );
      onStatusChangedRef.current?.(next);
      if (json.cloudSynced === false) {
        const warnText =
          json.message ||
          'Saved locally — GitHub/Supabase sync failed, so this may reset on restart until sync succeeds.';
        setFeedback({ type: 'warning', text: warnText });
        onNotifyRef.current?.('warn', warnText);
      } else {
        setFeedback({ type: 'success', text: successText });
        onNotifyRef.current?.('success', successText);
      }
      return true;
    } catch (err: any) {
      if (seq !== requestSeqRef.current) return false;
      const msg = err?.message || 'Could not save maintenance settings.';
      setFeedback({ type: 'error', text: msg });
      onNotifyRef.current?.('error', msg);
      return false;
    } finally {
      if (seq === requestSeqRef.current) {
        setIsSaving(false);
        setSavingToggle(null);
      }
    }
  };

  const handleToggleWebsite = async () => {
    if (isSaving || isLoading) return;
    const nextEnabled = !savedState.websiteEnabled;
    await applyUpdate(
      { websiteEnabled: nextEnabled },
      nextEnabled
        ? 'Full Website Maintenance Mode is now ON.'
        : 'Full Website Maintenance Mode is now OFF.',
      'website'
    );
  };

  const handleToggleCreator = async () => {
    if (isSaving || isLoading) return;
    const nextEnabled = !savedState.creatorEnabled;
    await applyUpdate(
      { creatorEnabled: nextEnabled },
      nextEnabled
        ? 'Bot Creator Only Maintenance Mode is now ON.'
        : 'Bot Creator Only Maintenance Mode is now OFF.',
      'creator'
    );
  };

  const handleSave = async () => {
    await applyUpdate(
      {
        websiteEnabled: draft.websiteEnabled,
        creatorEnabled: draft.creatorEnabled,
        message: draft.message.trim(),
        eta: draft.eta.trim(),
      },
      'Maintenance mode settings saved and applied immediately.'
    );
  };

  const handleDisableAll = async () => {
    await applyUpdate(
      {
        websiteEnabled: false,
        creatorEnabled: false,
      },
      'All maintenance modes disabled. Website and Bot Creator are live.'
    );
  };

  const formatUpdatedAt = (ts: number) => {
    if (!ts) return 'Not modified yet';
    try {
      return new Date(ts).toLocaleString();
    } catch {
      return 'Recently updated';
    }
  };

  return (
    <div className="space-y-5">
      {previewVariant && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-3 sm:p-6 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-label="Maintenance Page Preview"
        >
          <div className="w-full max-w-2xl">
            <MaintenancePage
              variant={previewVariant}
              maintenance={draft}
              isPreview
              onClosePreview={() => setPreviewVariant(null)}
            />
          </div>
        </div>
      )}

      {/* Header & Live Status Summary */}
      <div className="exec-glass rounded-3xl p-5 sm:p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div className="flex items-start gap-3.5 min-w-0">
            <div className="w-11 h-11 rounded-2xl bg-slate-900 flex items-center justify-center shrink-0 shadow-xs">
              <Wrench className="w-5 h-5 text-amber-400" />
            </div>
            <div className="min-w-0">
              <h2 className="text-lg sm:text-xl font-extrabold text-slate-950 tracking-tight">
                Maintenance Mode Controls
              </h2>
              <p className="text-xs sm:text-sm text-slate-600 mt-0.5">
                Independently pause the full public website or only the Bot Creator studio.
                Admin access and live WhatsApp bots always remain online.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void loadMaintenance(true)}
              disabled={isLoading || isSaving}
              className="exec-util-btn px-3 py-2 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
            {(savedState.websiteEnabled || savedState.creatorEnabled) && (
              <button
                type="button"
                onClick={handleDisableAll}
                disabled={isSaving}
                className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-xs transition cursor-pointer disabled:opacity-60"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>Bring All Live</span>
              </button>
            )}
          </div>
        </div>

        {/* Live Status Strip */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div
            className={`rounded-2xl p-4 border flex items-center justify-between gap-3 ${
              savedState.websiteEnabled
                ? 'bg-amber-50 border-amber-300 text-amber-950'
                : 'bg-emerald-50/70 border-emerald-200 text-emerald-950'
            }`}
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <Globe
                className={`w-4 h-4 shrink-0 ${
                  savedState.websiteEnabled ? 'text-amber-600' : 'text-emerald-600'
                }`}
              />
              <div className="min-w-0">
                <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  Public Website
                </div>
                <div className="text-sm font-extrabold truncate">
                  {savedState.websiteEnabled ? 'Maintenance Active' : 'Live & Accepting Visitors'}
                </div>
              </div>
            </div>
            <span
              className={`px-2.5 py-1 rounded-lg text-[10px] font-extrabold uppercase tracking-wider shrink-0 ${
                savedState.websiteEnabled
                  ? 'bg-amber-500 text-slate-950'
                  : 'bg-emerald-600 text-white'
              }`}
            >
              {savedState.websiteEnabled ? 'ON' : 'OFF'}
            </span>
          </div>

          <div
            className={`rounded-2xl p-4 border flex items-center justify-between gap-3 ${
              savedState.creatorEnabled
                ? 'bg-indigo-50 border-indigo-300 text-indigo-950'
                : 'bg-emerald-50/70 border-emerald-200 text-emerald-950'
            }`}
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <Bot
                className={`w-4 h-4 shrink-0 ${
                  savedState.creatorEnabled ? 'text-indigo-600' : 'text-emerald-600'
                }`}
              />
              <div className="min-w-0">
                <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  Bot Creator Studio
                </div>
                <div className="text-sm font-extrabold truncate">
                  {savedState.creatorEnabled ? 'Maintenance Active' : 'Live & Open for Creators'}
                </div>
              </div>
            </div>
            <span
              className={`px-2.5 py-1 rounded-lg text-[10px] font-extrabold uppercase tracking-wider shrink-0 ${
                savedState.creatorEnabled
                  ? 'bg-indigo-600 text-white'
                  : 'bg-emerald-600 text-white'
              }`}
            >
              {savedState.creatorEnabled ? 'ON' : 'OFF'}
            </span>
          </div>
        </div>

        {feedback && (
          <div
            className={`rounded-2xl px-4 py-3 border text-xs font-semibold flex items-center gap-2 ${
              feedback.type === 'success'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : feedback.type === 'warning'
                  ? 'bg-amber-50 border-amber-300 text-amber-900'
                  : 'bg-rose-50 border-rose-200 text-rose-800'
            }`}
          >
            {feedback.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 shrink-0" />
            )}
            <span>{feedback.text}</span>
          </div>
        )}
      </div>

      {/* Independent Toggle Cards */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Card A: Full Website Maintenance */}
        <section className="exec-glass rounded-3xl p-5 sm:p-6 flex flex-col justify-between gap-4">
          <div className="space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3 min-w-0">
                <div className="w-10 h-10 rounded-xl bg-amber-50 border border-amber-200 text-amber-600 flex items-center justify-center shrink-0">
                  <Globe className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-base font-extrabold text-slate-950">
                    Full Website Maintenance Mode
                  </h3>
                  <p className="text-xs text-slate-600 mt-0.5">
                    Shows a maintenance page to all public visitors and blocks public pairing &amp;
                    creator APIs (HTTP 503).
                  </p>
                </div>
              </div>

              <button
                type="button"
                role="switch"
                aria-checked={savedState.websiteEnabled}
                aria-label="Toggle Full Website Maintenance Mode"
                data-testid="toggle-website-maintenance"
                disabled={isSaving || isLoading}
                onClick={() => void handleToggleWebsite()}
                className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full border transition-colors cursor-pointer disabled:opacity-60 ${
                  savedState.websiteEnabled
                    ? 'bg-amber-500 border-amber-600'
                    : 'bg-slate-200 border-slate-300'
                }`}
              >
                <span
                  className={`inline-flex h-5 w-5 transform items-center justify-center rounded-full bg-white shadow-sm transition-transform ${
                    savedState.websiteEnabled ? 'translate-x-6' : 'translate-x-1'
                  }`}
                >
                  {savingToggle === 'website' && (
                    <Loader2 className="w-3 h-3 animate-spin text-amber-600" />
                  )}
                </span>
              </button>
            </div>

            <div className="rounded-2xl bg-slate-50 border border-slate-200/80 p-3.5 space-y-2 text-xs text-slate-700">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>Admin Panel login &amp; controls stay 100% accessible.</span>
              </div>
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>Connected WhatsApp bots, sessions &amp; commands stay online.</span>
              </div>
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                <span>Blocks public pairing, QR, and Bot Creator user endpoints.</span>
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setPreviewVariant('website')}
            className="exec-util-btn w-full py-2.5 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <Eye className="w-3.5 h-3.5" />
            <span>Preview Website Maintenance Page</span>
          </button>
        </section>

        {/* Card B: Bot Creator Only Maintenance */}
        <section className="exec-glass rounded-3xl p-5 sm:p-6 flex flex-col justify-between gap-4">
          <div className="space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3 min-w-0">
                <div className="w-10 h-10 rounded-xl bg-indigo-50 border border-indigo-200 text-indigo-600 flex items-center justify-center shrink-0">
                  <Bot className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-base font-extrabold text-slate-950">
                    Bot Creator Only Maintenance Mode
                  </h3>
                  <p className="text-xs text-slate-600 mt-0.5">
                    Pauses only Bot Creator signup, login, wizard, and config edits while keeping
                    the main website &amp; existing bots live.
                  </p>
                </div>
              </div>

              <button
                type="button"
                role="switch"
                aria-checked={savedState.creatorEnabled}
                aria-label="Toggle Bot Creator Maintenance Mode"
                data-testid="toggle-creator-maintenance"
                disabled={isSaving || isLoading}
                onClick={() => void handleToggleCreator()}
                className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full border transition-colors cursor-pointer disabled:opacity-60 ${
                  savedState.creatorEnabled
                    ? 'bg-indigo-600 border-indigo-700'
                    : 'bg-slate-200 border-slate-300'
                }`}
              >
                <span
                  className={`inline-flex h-5 w-5 transform items-center justify-center rounded-full bg-white shadow-sm transition-transform ${
                    savedState.creatorEnabled ? 'translate-x-6' : 'translate-x-1'
                  }`}
                >
                  {savingToggle === 'creator' && (
                    <Loader2 className="w-3 h-3 animate-spin text-indigo-600" />
                  )}
                </span>
              </button>
            </div>

            <div className="rounded-2xl bg-slate-50 border border-slate-200/80 p-3.5 space-y-2 text-xs text-slate-700">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>Main pairing portal &amp; existing /pair/:slug pages stay live.</span>
              </div>
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>Existing created bots, logos &amp; WhatsApp sessions stay online.</span>
              </div>
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-indigo-600 shrink-0" />
                <span>Blocks /create, /signup, /login, /studio &amp; config write APIs.</span>
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setPreviewVariant('creator')}
            className="exec-util-btn w-full py-2.5 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <Eye className="w-3.5 h-3.5" />
            <span>Preview Bot Creator Maintenance Page</span>
          </button>
        </section>
      </div>

      {/* Custom Announcement & Estimated Completion */}
      <section className="exec-glass rounded-3xl p-5 sm:p-6 space-y-5">
        <div className="space-y-2">
          <label
            htmlFor="maintenance-message"
            className="text-xs font-bold uppercase tracking-wider text-slate-600 flex items-center gap-1.5"
          >
            <MessageSquare className="w-3.5 h-3.5 text-blue-600" />
            <span>Custom Announcement Message (Optional)</span>
          </label>
          <textarea
            id="maintenance-message"
            rows={3}
            maxLength={500}
            value={draft.message}
            onChange={(e) => setDraft((prev) => ({ ...prev, message: e.target.value }))}
            placeholder="Let visitors know what is being upgraded..."
            className="w-full px-3.5 py-2.5 rounded-xl bg-white border border-slate-300 focus:border-blue-500 focus:outline-none text-sm text-slate-900 placeholder:text-slate-400 resize-y"
          />
          <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
            {MESSAGE_PRESETS.map((preset, idx) => (
              <button
                key={idx}
                type="button"
                onClick={() => setDraft((prev) => ({ ...prev, message: preset }))}
                className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 border border-slate-200 text-[11px] font-semibold text-slate-700 transition cursor-pointer text-left"
              >
                Use Preset {idx + 1}
              </button>
            ))}
            <span className="ml-auto text-[11px] font-mono text-slate-400">
              {draft.message.length}/500
            </span>
          </div>
        </div>

        <div className="space-y-2">
          <label
            htmlFor="maintenance-eta"
            className="text-xs font-bold uppercase tracking-wider text-slate-600 flex items-center gap-1.5"
          >
            <Clock className="w-3.5 h-3.5 text-indigo-600" />
            <span>Estimated Completion / Return Time (Optional)</span>
          </label>
          <input
            id="maintenance-eta"
            type="text"
            maxLength={120}
            value={draft.eta}
            onChange={(e) => setDraft((prev) => ({ ...prev, eta: e.target.value }))}
            placeholder="e.g., Back online in ~30 minutes (or 8:00 PM PKT)"
            className="w-full px-3.5 py-2.5 rounded-xl bg-white border border-slate-300 focus:border-blue-500 focus:outline-none text-sm text-slate-900 placeholder:text-slate-400"
          />
        </div>

        <div className="pt-2 border-t border-slate-200/80 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="text-xs text-slate-500">
            Last saved: <span className="font-semibold text-slate-700">{formatUpdatedAt(savedState.updatedAt)}</span>
            {hasUnsavedChanges && (
              <span className="ml-2 px-2 py-0.5 rounded-md bg-amber-100 text-amber-800 font-bold text-[10px]">
                Unsaved changes
              </span>
            )}
          </div>

          <div className="flex items-center gap-2">
            {hasUnsavedChanges && (
              <button
                type="button"
                onClick={() => setDraft(savedState)}
                disabled={isSaving}
                className="exec-util-btn px-4 py-2.5 rounded-xl text-xs font-bold cursor-pointer"
              >
                Reset
              </button>
            )}
            <button
              type="button"
              onClick={handleSave}
              disabled={isSaving || isLoading}
              data-testid="save-maintenance-btn"
              className="px-5 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-extrabold inline-flex items-center gap-2 shadow-sm transition cursor-pointer disabled:opacity-60"
            >
              {isSaving ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Save className="w-4 h-4 text-emerald-400" />
              )}
              <span>{isSaving ? 'Saving...' : 'Save & Apply'}</span>
            </button>
          </div>
        </div>
      </section>
    </div>
  );
};
