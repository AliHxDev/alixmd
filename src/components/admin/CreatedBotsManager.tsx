import React, { useMemo, useState } from 'react';
import {
  Bot,
  Search,
  RefreshCw,
  ExternalLink,
  Copy,
  Check,
  Radio,
  KeyRound,
  Smartphone,
  Mail,
  User,
  Trash2,
  CheckCircle2,
  Clock,
  Link2,
  Sliders,
  ShieldCheck,
  Save,
  Gift,
} from 'lucide-react';
import type { AdminCreatedBotRecord } from '../../types.ts';

interface CreatedBotsManagerProps {
  tenants: AdminCreatedBotRecord[];
  isLoading: boolean;
  onRefresh: () => void;
  onDeleteTenant: (userId: string, label: string) => Promise<void>;
  onUpdateTenantPlan?: (
    userId: string,
    label: string,
    payload: { tier: 'free' | 'pro' | 'vip'; maxPairedNumbers: number; expiresAt: string }
  ) => Promise<void>;
}

export const CreatedBotsManager: React.FC<CreatedBotsManagerProps> = ({
  tenants,
  isLoading,
  onRefresh,
  onDeleteTenant,
  onUpdateTenantPlan,
}) => {
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'online' | 'wizard_ready' | 'pending'>('all');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [editingPlanId, setEditingPlanId] = useState<string | null>(null);
  const [savingPlanId, setSavingPlanId] = useState<string | null>(null);
  const [planDrafts, setPlanDrafts] = useState<
    Record<
      string,
      {
        tier: 'free' | 'pro' | 'vip';
        maxPairedNumbers: number;
        expiresAt: string;
      }
    >
  >({});

  const origin = typeof window !== 'undefined' ? window.location.origin : '';

  const buildPublicPairUrl = (slug: string): string => {
    const cleanSlug = String(slug || '').trim().toLowerCase();
    if (!cleanSlug) return '';
    if (typeof window !== 'undefined') {
      const path = window.location.pathname || '';
      const basePrefix = path.startsWith('/bot') ? '/bot' : '';
      return `${origin}${basePrefix}/pair/${cleanSlug}`;
    }
    return `/pair/${cleanSlug}`;
  };

  const handleCopy = (key: string, value: string) => {
    if (!value) return;
    navigator.clipboard?.writeText(value).catch(() => {});
    setCopiedKey(key);
    setTimeout(() => setCopiedKey((curr) => (curr === key ? null : curr)), 1800);
  };

  const handleDeleteClick = async (rec: AdminCreatedBotRecord) => {
    if (
      !confirm(
        `Remove created bot "@${rec.username}" (${rec.botName} • /pair/${rec.customSlug}) from the registry? This deletes their creator portal record.`
      )
    ) {
      return;
    }
    setDeletingId(rec.userId);
    try {
      await onDeleteTenant(rec.userId, `${rec.botName} (@${rec.username})`);
    } finally {
      setDeletingId(null);
    }
  };

  const getDraftForTenant = (rec: AdminCreatedBotRecord) => {
    const rawExp = rec.plan?.expiresAt;
    const formattedExp =
      typeof rawExp === 'number' && rawExp > 0
        ? new Date(rawExp).toISOString()
        : typeof rawExp === 'string'
        ? rawExp
        : '';
    return (
      planDrafts[rec.userId] || {
        tier: rec.plan?.tier || 'free',
        maxPairedNumbers: Number(
          rec.plan?.maxPairedLimit || (rec.plan as any)?.maxPairedNumbers || 2
        ),
        expiresAt: formattedExp,
      }
    );
  };

  const updateDraftForTenant = (
    rec: AdminCreatedBotRecord,
    patch: Partial<{ tier: 'free' | 'pro' | 'vip'; maxPairedNumbers: number; expiresAt: string }>
  ) => {
    const current = getDraftForTenant(rec);
    setPlanDrafts((prev) => ({
      ...prev,
      [rec.userId]: {
        ...current,
        ...patch,
      },
    }));
  };

  const handleSavePlan = async (rec: AdminCreatedBotRecord) => {
    if (!onUpdateTenantPlan) return;
    const draft = getDraftForTenant(rec);
    setSavingPlanId(rec.userId);
    try {
      await onUpdateTenantPlan(rec.userId, `${rec.botName} (@${rec.username})`, draft);
      setEditingPlanId(null);
    } finally {
      setSavingPlanId(null);
    }
  };

  const summary = useMemo(() => {
    let online = 0;
    let ready = 0;
    let totalPairedPhones = 0;
    for (const t of tenants) {
      if (t.liveConnected) online++;
      if (t.wizardCompleted) ready++;
      totalPairedPhones += t.pairedCount || 0;
    }
    return {
      total: tenants.length,
      online,
      ready,
      totalPairedPhones,
    };
  }, [tenants]);

  const filtered = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return tenants.filter((t) => {
      if (statusFilter === 'online' && !t.liveConnected) return false;
      if (statusFilter === 'wizard_ready' && !t.wizardCompleted) return false;
      if (statusFilter === 'pending' && t.wizardCompleted) return false;
      if (!q) return true;
      return (
        t.botName.toLowerCase().includes(q) ||
        t.ownerName.toLowerCase().includes(q) ||
        t.username.toLowerCase().includes(q) ||
        t.email.toLowerCase().includes(q) ||
        t.customSlug.toLowerCase().includes(q) ||
        t.whatsappNumber.toLowerCase().includes(q) ||
        t.connectedPhone.toLowerCase().includes(q) ||
        t.channelName.toLowerCase().includes(q) ||
        t.channelJid.toLowerCase().includes(q) ||
        t.pairedPhones.some((p) => p.toLowerCase().includes(q))
      );
    });
  }, [tenants, searchTerm, statusFilter]);

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-xl font-extrabold text-slate-950 tracking-tight">
              Created Bots &amp; Link 1 Registry
            </h2>
            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-blue-50 border border-blue-200/80 text-blue-700 text-[10px] font-bold">
              <Bot className="w-3 h-3" />
              <span>{summary.total} Total Created</span>
            </span>
          </div>
          <p className="text-xs font-medium text-slate-600 mt-0.5">
            Every bot created via Create Own Bot, along with its Link 1 (<code className="font-mono text-slate-800">/pair/:slug</code>), creator channel, custom pairing code, device limits, and paired numbers.
          </p>
        </div>

        <button
          type="button"
          onClick={onRefresh}
          disabled={isLoading}
          className="exec-util-btn px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50 min-h-[40px]"
        >
          <RefreshCw className={`w-3.5 h-3.5 text-blue-600 ${isLoading ? 'animate-spin' : ''}`} />
          <span>Refresh Registry</span>
        </button>
      </div>

      {/* Summary KPI strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="exec-glass rounded-2xl p-3.5">
          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 block">
            Created Bots
          </span>
          <span className="text-2xl font-extrabold text-slate-950 tabular-nums mt-1 block">
            {summary.total}
          </span>
        </div>
        <div className="exec-glass rounded-2xl p-3.5">
          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 block">
            Setup Completed
          </span>
          <span className="text-2xl font-extrabold text-blue-700 tabular-nums mt-1 block">
            {summary.ready}
          </span>
        </div>
        <div className="exec-glass rounded-2xl p-3.5">
          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 block">
            Live Connected
          </span>
          <span className="text-2xl font-extrabold text-emerald-700 tabular-nums mt-1 block">
            {summary.online}
          </span>
        </div>
        <div className="exec-glass rounded-2xl p-3.5">
          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 block">
            Link 1 Paired Numbers
          </span>
          <span className="text-2xl font-extrabold text-indigo-700 tabular-nums mt-1 block">
            {summary.totalPairedPhones}
          </span>
        </div>
      </div>

      {/* Search & Filters */}
      <div className="exec-glass rounded-2xl p-4 flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between">
        <div className="relative flex-1">
          <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none z-10 text-slate-400">
            <Search className="w-4 h-4" />
          </div>
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Search by bot name, @username, email, /pair/slug, phone number, or channel..."
            className="exec-input w-full pl-10 pr-4 py-2.5 rounded-xl text-xs font-semibold"
          />
        </div>

        <div className="grid grid-cols-4 sm:flex items-center gap-1 bg-slate-100/90 p-1 rounded-xl border border-slate-200/80 text-xs">
          {[
            { id: 'all', label: 'All' },
            { id: 'online', label: 'Online' },
            { id: 'wizard_ready', label: 'Ready' },
            { id: 'pending', label: 'Draft' },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setStatusFilter(tab.id as any)}
              className={`px-2.5 py-1.5 rounded-lg font-bold transition-colors cursor-pointer text-center ${
                statusFilter === tab.id
                  ? 'bg-slate-900 text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-950'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Created Bot Cards */}
      {filtered.length === 0 ? (
        <div className="exec-glass rounded-3xl p-12 text-center space-y-3">
          <div className="w-12 h-12 rounded-2xl bg-slate-100 border border-slate-200 flex items-center justify-center mx-auto text-slate-500">
            <Bot className="w-6 h-6" />
          </div>
          <h3 className="text-base font-extrabold text-slate-950">No Created Bots Found</h3>
          <p className="text-xs font-medium text-slate-600 max-w-md mx-auto">
            {tenants.length === 0
              ? 'No users have created a custom bot via /create yet. New bots and their Link 1 pairing details will appear here automatically.'
              : 'No created bots match your search or filter criteria.'}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4">
          {filtered.map((rec) => {
            const pairUrl = buildPublicPairUrl(rec.customSlug);
            const hasLogo = Boolean(rec.logoUrl);
            const planTier = (rec.plan?.tier || 'free').toUpperCase();
            const baseLimit = Number(rec.plan?.maxPairedNumbers || 2);
            const refBonus = Number(rec.referralBonusSlots || 0);
            const effectiveLimit = Number(rec.effectivePairedLimit || baseLimit + refBonus);
            const isPlanOpen = editingPlanId === rec.userId;
            const draft = getDraftForTenant(rec);

            return (
              <div key={rec.userId} className="exec-glass rounded-3xl p-5 sm:p-6 space-y-4">
                {/* Top row: Bot identity + status badges + actions */}
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                  <div className="flex items-start sm:items-center gap-3.5 min-w-0">
                    {hasLogo ? (
                      <img
                        src={rec.logoUrl}
                        alt={rec.botName}
                        className="w-12 h-12 rounded-2xl object-cover border border-slate-200 shrink-0 shadow-xs bg-slate-100"
                      />
                    ) : (
                      <div className="w-12 h-12 rounded-2xl exec-navy flex items-center justify-center text-blue-400 shrink-0 shadow-sm">
                        <Bot className="w-5 h-5" />
                      </div>
                    )}

                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-base sm:text-lg font-extrabold text-slate-950 tracking-tight truncate">
                          {rec.botName}
                        </h3>
                        <span
                          className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-bold border ${
                            rec.liveConnected
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200/80'
                              : rec.wizardCompleted
                              ? 'bg-blue-50 text-blue-700 border-blue-200/80'
                              : 'bg-amber-50 text-amber-800 border-amber-200/80'
                          }`}
                        >
                          <span
                            className={`w-1.5 h-1.5 rounded-full ${
                              rec.liveConnected
                                ? 'bg-emerald-500 animate-pulse'
                                : rec.wizardCompleted
                                ? 'bg-blue-500'
                                : 'bg-amber-500'
                            }`}
                          />
                          <span>
                            {rec.liveConnected
                              ? 'Live Connected'
                              : rec.wizardCompleted
                              ? 'Portal Ready'
                              : 'Setup Draft'}
                          </span>
                        </span>
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-slate-900 text-white text-[10px] font-bold">
                          <span>
                            {planTier} ({rec.pairedCount}/{effectiveLimit} Slots)
                          </span>
                        </span>
                        {rec.behavior && (
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-slate-100 border border-slate-200 text-slate-800 text-[10px] font-mono font-bold">
                            <span>
                              Prefix: {rec.behavior.prefix} • {rec.behavior.botMode.toUpperCase()}
                            </span>
                          </span>
                        )}
                        {rec.customPairingCode && (
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-indigo-50 border border-indigo-200/80 text-indigo-700 text-[10px] font-mono font-bold">
                            <KeyRound className="w-3 h-3" />
                            <span>Code: {rec.customPairingCode}</span>
                          </span>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600 font-medium">
                        <span className="inline-flex items-center gap-1">
                          <User className="w-3.5 h-3.5 text-slate-400" />
                          <span>
                            Owner: <strong className="text-slate-900">{rec.ownerName}</strong> (@{rec.username})
                          </span>
                        </span>
                        <span className="inline-flex items-center gap-1 break-all">
                          <Mail className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                          <span>{rec.email}</span>
                        </span>
                        {rec.referralCount ? (
                          <span className="inline-flex items-center gap-1 text-emerald-700 font-bold">
                            <Gift className="w-3.5 h-3.5" />
                            <span>
                              {rec.referralCount} Referrals (+{refBonus} Slots)
                            </span>
                          </span>
                        ) : null}
                      </div>
                    </div>
                  </div>

                  {/* Quick Actions */}
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {onUpdateTenantPlan && (
                      <button
                        type="button"
                        onClick={() =>
                          setEditingPlanId((curr) => (curr === rec.userId ? null : rec.userId))
                        }
                        className="exec-util-btn px-3 py-2 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer min-h-[38px]"
                      >
                        <Sliders className="w-3.5 h-3.5 text-indigo-600" />
                        <span>{isPlanOpen ? 'Close Plan Editor' : 'Plan & Limits'}</span>
                      </button>
                    )}
                    {pairUrl && (
                      <>
                        <button
                          type="button"
                          onClick={() => handleCopy(`link-${rec.userId}`, pairUrl)}
                          className="exec-util-btn px-3 py-2 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer min-h-[38px]"
                        >
                          {copiedKey === `link-${rec.userId}` ? (
                            <Check className="w-3.5 h-3.5 text-emerald-600" />
                          ) : (
                            <Copy className="w-3.5 h-3.5 text-blue-600" />
                          )}
                          <span>{copiedKey === `link-${rec.userId}` ? 'Copied Link 1' : 'Copy Link 1'}</span>
                        </button>
                        <a
                          href={pairUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="exec-sapphire-btn px-3 py-2 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 min-h-[38px]"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                          <span>Open Link 1</span>
                        </a>
                      </>
                    )}
                    <button
                      type="button"
                      onClick={() => handleDeleteClick(rec)}
                      disabled={deletingId === rec.userId}
                      className="px-3 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200/80 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 min-h-[38px]"
                      title="Delete created bot record"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>{deletingId === rec.userId ? 'Removing...' : 'Remove'}</span>
                    </button>
                  </div>
                </div>

                {/* Inline Admin Plan & Device Limit Editor */}
                {isPlanOpen && onUpdateTenantPlan && (
                  <div className="p-4 rounded-2xl bg-indigo-50/70 border border-indigo-200/80 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="text-xs font-extrabold uppercase tracking-wider text-slate-900 inline-flex items-center gap-1.5">
                        <ShieldCheck className="w-4 h-4 text-indigo-600" />
                        <span>Creator Plan &amp; Max Paired Numbers Limit</span>
                      </div>
                      <span className="text-[11px] font-semibold text-slate-600">
                        Effective Limit = Base Limit ({draft.maxPairedNumbers}) + Referral Bonus (
                        {refBonus}) = <strong>{draft.maxPairedNumbers + refBonus} Devices</strong>
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div>
                        <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-600 mb-1">
                          Creator Plan Tier
                        </label>
                        <select
                          aria-label={`Plan tier for ${rec.username}`}
                          value={draft.tier}
                          onChange={(e) => {
                            const nextTier = e.target.value as 'free' | 'pro' | 'vip';
                            const defaultMax =
                              nextTier === 'vip' ? 25 : nextTier === 'pro' ? 10 : 2;
                            updateDraftForTenant(rec, {
                              tier: nextTier,
                              maxPairedNumbers: defaultMax,
                            });
                          }}
                          className="exec-input w-full px-3 py-2 rounded-xl text-xs font-bold"
                        >
                          <option value="free">Free Plan (Default 2 Numbers)</option>
                          <option value="pro">Pro Plan (Default 10 Numbers)</option>
                          <option value="vip">VIP Enterprise (Default 25 Numbers)</option>
                        </select>
                      </div>

                      <div>
                        <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-600 mb-1">
                          Base Max Paired Numbers
                        </label>
                        <input
                          type="number"
                          min={1}
                          max={100}
                          aria-label={`Max paired numbers for ${rec.username}`}
                          value={draft.maxPairedNumbers}
                          onChange={(e) =>
                            updateDraftForTenant(rec, {
                              maxPairedNumbers: Math.max(
                                1,
                                Math.min(100, Number(e.target.value) || 1)
                              ),
                            })
                          }
                          className="exec-input w-full px-3 py-2 rounded-xl text-xs font-bold tabular-nums"
                        />
                      </div>

                      <div>
                        <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-600 mb-1">
                          Plan Expiry Date (Optional)
                        </label>
                        <div className="flex items-center gap-1.5">
                          <input
                            type="date"
                            aria-label={`Plan expiry date for ${rec.username}`}
                            value={draft.expiresAt ? draft.expiresAt.slice(0, 10) : ''}
                            onChange={(e) =>
                              updateDraftForTenant(rec, {
                                expiresAt: e.target.value
                                  ? new Date(`${e.target.value}T23:59:59.000Z`).toISOString()
                                  : '',
                              })
                            }
                            className="exec-input flex-1 px-3 py-2 rounded-xl text-xs font-semibold"
                          />
                          {draft.expiresAt && (
                            <button
                              type="button"
                              onClick={() => updateDraftForTenant(rec, { expiresAt: '' })}
                              className="px-2.5 py-2 rounded-xl bg-white border border-slate-200 text-[11px] font-bold text-slate-700 cursor-pointer"
                            >
                              Clear
                            </button>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="flex justify-end gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => setEditingPlanId(null)}
                        className="exec-util-btn px-3.5 py-1.5 rounded-xl text-xs font-bold cursor-pointer"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        disabled={savingPlanId === rec.userId}
                        onClick={() => handleSavePlan(rec)}
                        className="exec-sapphire-btn px-4 py-1.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                      >
                        <Save className="w-3.5 h-3.5" />
                        <span>
                          {savingPlanId === rec.userId ? 'Saving Plan...' : 'Save Creator Plan'}
                        </span>
                      </button>
                    </div>
                  </div>
                )}

                {/* Complete Link 1, Creator Number, Channel & Node Details Grid */}
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                  <div className="p-3 rounded-2xl bg-slate-50/90 border border-slate-200/70 min-w-0">
                    <span className="text-slate-500 font-bold text-[10px] uppercase tracking-wider flex items-center gap-1">
                      <Link2 className="w-3 h-3 text-blue-600" />
                      Link 1 (Public Portal)
                    </span>
                    <span className="font-mono font-bold text-blue-700 mt-1 block truncate" title={pairUrl}>
                      /pair/{rec.customSlug}
                    </span>
                  </div>

                  <div className="p-3 rounded-2xl bg-slate-50/90 border border-slate-200/70 min-w-0">
                    <span className="text-slate-500 font-bold text-[10px] uppercase tracking-wider flex items-center gap-1">
                      <Smartphone className="w-3 h-3 text-emerald-600" />
                      Creator Bot Number
                    </span>
                    <span className="font-mono font-bold text-slate-900 mt-1 block truncate">
                      {rec.whatsappNumber ? `+${rec.whatsappNumber}` : rec.connectedPhone ? `+${rec.connectedPhone}` : 'Not paired yet'}
                    </span>
                  </div>

                  <div className="p-3 rounded-2xl bg-slate-50/90 border border-slate-200/70 min-w-0">
                    <span className="text-slate-500 font-bold text-[10px] uppercase tracking-wider flex items-center gap-1">
                      <Radio className="w-3 h-3 text-sky-600" />
                      Creator Channel
                    </span>
                    {rec.channelUrl ? (
                      <div className="mt-1 space-y-0.5 min-w-0">
                        <span className="font-bold text-slate-900 block truncate">
                          {rec.channelName || 'Configured Channel'}
                        </span>
                        <span className="text-[10px] font-mono text-slate-500 block truncate">
                          {rec.channelJid || rec.channelUrl}
                        </span>
                      </div>
                    ) : (
                      <span className="text-slate-500 font-medium mt-1 block">None configured</span>
                    )}
                  </div>

                  <div className="p-3 rounded-2xl bg-slate-50/90 border border-slate-200/70 min-w-0">
                    <span className="text-slate-500 font-bold text-[10px] uppercase tracking-wider flex items-center gap-1">
                      <CheckCircle2 className="w-3 h-3 text-indigo-600" />
                      Link 1 Paired Devices ({rec.pairedCount}/{effectiveLimit})
                    </span>
                    {rec.pairedPhones.length > 0 ? (
                      <div className="flex flex-wrap gap-1 mt-1.5">
                        {rec.pairedPhones.slice(0, 6).map((phone) => (
                          <span
                            key={phone}
                            className="px-2 py-0.5 rounded-md bg-white border border-slate-200 text-slate-800 font-mono text-[10px] font-bold"
                          >
                            +{phone}
                          </span>
                        ))}
                        {rec.pairedPhones.length > 6 && (
                          <span className="px-2 py-0.5 rounded-md bg-slate-200 text-slate-700 font-mono text-[10px] font-bold">
                            +{rec.pairedPhones.length - 6} more
                          </span>
                        )}
                      </div>
                    ) : (
                      <span className="text-slate-500 font-medium mt-1 block">No devices paired yet</span>
                    )}
                  </div>
                </div>

                {/* Timestamps footer */}
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-medium text-slate-500 pt-1 border-t border-slate-200/60">
                  <span className="inline-flex items-center gap-1.5 font-mono tabular-nums">
                    <Clock className="w-3.5 h-3.5 text-blue-600" />
                    Created: {new Date(rec.createdAt).toLocaleString()}
                  </span>
                  <span className="font-mono text-[11px]">
                    Node: <strong className="text-slate-700">{rec.routedNode || 'Auto Cluster'}</strong> • Auto-Replies:{' '}
                    <strong className="text-slate-700">{rec.autoReplyCount || 0}</strong> • Forward:{' '}
                    <strong className="text-slate-700">{rec.channelForwardingEnabled ? 'Enabled' : 'Disabled'}</strong>
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

