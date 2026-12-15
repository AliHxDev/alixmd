import React, { useMemo, useState } from 'react';
import {
  Megaphone,
  Search,
  RefreshCw,
  Send,
  Smartphone,
  Server,
  CheckCircle2,
  AlertCircle,
  Loader2,
  CheckSquare,
  Square,
  Users,
} from 'lucide-react';
import type { ConnectedSession } from './ConnectedSessions.tsx';
import { apiFetch } from '../../config/backendUrl.ts';
import {
  findSenderSessionMatch,
  normalizeBroadcastPhone,
  validateSenderBroadcastRequest,
  MAX_SENDER_BROADCAST_MESSAGE_LENGTH,
  type SenderBroadcastSummary,
} from '../../utils/senderBroadcast.ts';

interface SenderBroadcastProps {
  token: string;
  sessions: ConnectedSession[];
  isLoadingSessions: boolean;
  onRefreshSessions: () => Promise<void> | void;
}

interface BroadcastApiResponse extends SenderBroadcastSummary {
  serverName?: string;
  sentAt?: number;
}

export const SenderBroadcast: React.FC<SenderBroadcastProps> = ({
  token,
  sessions,
  isLoadingSessions,
  onRefreshSessions,
}) => {
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'online'>('all');
  const [serverFilter, setServerFilter] = useState<string>('all');
  const [selectedPhones, setSelectedPhones] = useState<string[]>([]);
  const [senderPhone, setSenderPhone] = useState('');
  const [messageText, setMessageText] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [deliveryResult, setDeliveryResult] = useState<BroadcastApiResponse | null>(null);

  const uniqueUsers = useMemo(() => {
    const byPhone = new Map<string, ConnectedSession>();
    for (const s of sessions) {
      const clean = normalizeBroadcastPhone(s.phoneNumber);
      if (!clean) continue;
      const existing = byPhone.get(clean);
      if (!existing || (existing.connectionStatus !== 'open' && s.connectionStatus === 'open')) {
        byPhone.set(clean, { ...s, phoneNumber: clean });
      }
    }
    return Array.from(byPhone.values()).sort((a, b) => {
      const aOpen = a.connectionStatus === 'open' ? 0 : 1;
      const bOpen = b.connectionStatus === 'open' ? 0 : 1;
      if (aOpen !== bOpen) return aOpen - bOpen;
      return a.phoneNumber.localeCompare(b.phoneNumber);
    });
  }, [sessions]);

  const serverTabs = useMemo(() => {
    const counts = new Map<string, { id: string; label: string; count: number }>();
    for (const u of uniqueUsers) {
      const sid = u.serverId || '1';
      const label = sid === '1' ? 'Server 1' : `Server ${sid}`;
      const prev = counts.get(sid);
      if (prev) {
        prev.count += 1;
      } else {
        counts.set(sid, { id: sid, label, count: 1 });
      }
    }
    return Array.from(counts.values()).sort((a, b) => Number(a.id) - Number(b.id));
  }, [uniqueUsers]);

  const filteredUsers = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return uniqueUsers.filter((u) => {
      if (statusFilter === 'online' && u.connectionStatus !== 'open') return false;
      const sid = u.serverId || '1';
      if (serverFilter !== 'all' && sid !== serverFilter) return false;
      if (!q) return true;
      return (
        u.phoneNumber.includes(q.replace(/\D/g, '') || q) ||
        `+${u.phoneNumber}`.includes(q) ||
        Boolean(u.displayName && u.displayName.toLowerCase().includes(q)) ||
        Boolean(u.serverName && u.serverName.toLowerCase().includes(q)) ||
        Boolean(u.tenantBotName && u.tenantBotName.toLowerCase().includes(q))
      );
    });
  }, [uniqueUsers, searchTerm, statusFilter, serverFilter]);

  const selectedSet = useMemo(() => new Set(selectedPhones), [selectedPhones]);
  const onlineUsersCount = useMemo(
    () => uniqueUsers.filter((u) => u.connectionStatus === 'open').length,
    [uniqueUsers]
  );

  const senderMatch = useMemo(
    () => findSenderSessionMatch(senderPhone, sessions),
    [senderPhone, sessions]
  );

  const toggleRecipient = (cleanPhone: string) => {
    setFormError(null);
    setSelectedPhones((prev) =>
      prev.includes(cleanPhone) ? prev.filter((p) => p !== cleanPhone) : [...prev, cleanPhone]
    );
  };

  const handleSelectAllVisible = () => {
    setFormError(null);
    const visiblePhones = filteredUsers.map((u) => u.phoneNumber);
    setSelectedPhones((prev) => {
      const next = new Set(prev);
      for (const p of visiblePhones) next.add(p);
      return Array.from(next);
    });
  };

  const handleSelectAllOnline = () => {
    setFormError(null);
    const onlinePhones = uniqueUsers
      .filter((u) => u.connectionStatus === 'open')
      .map((u) => u.phoneNumber);
    setSelectedPhones(onlinePhones);
  };

  const handleClearSelection = () => {
    setFormError(null);
    setSelectedPhones([]);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setDeliveryResult(null);

    const validated = validateSenderBroadcastRequest({
      senderPhone,
      recipients: selectedPhones,
      message: messageText,
    });

    if (!validated.valid) {
      setFormError(validated.error);
      return;
    }

    setIsSending(true);
    try {
      const res = await apiFetch('/api/admin/sender-broadcast', {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          senderPhone: validated.senderPhone,
          recipients: validated.recipients,
          message: validated.message,
        }),
      });

      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success || !json.data) {
        throw new Error(json.error || `Broadcast request failed (HTTP ${res.status}).`);
      }

      const data: BroadcastApiResponse = json.data;
      setDeliveryResult(data);
      if (data.sent > 0) {
        setMessageText('');
      } else {
        setFormError(
          data.errors?.[0] ||
            `Could not deliver broadcast from +${data.senderPhone} to selected user(s).`
        );
      }
    } catch (err: any) {
      const msg = err?.message || 'Failed to send broadcast.';
      setFormError(msg);
    } finally {
      setIsSending(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-extrabold text-slate-950 tracking-tight flex items-center gap-2">
            <Megaphone className="w-5 h-5 text-blue-600 shrink-0" />
            <span>Sender Broadcast</span>
          </h2>
          <p className="text-xs font-medium text-slate-600 mt-0.5">
            Select connected bot users below, enter any active connected bot number as sender, and send a broadcast directly from that number.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void onRefreshSessions()}
          disabled={isLoadingSessions}
          className="exec-util-btn px-3.5 py-2 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0 self-start sm:self-auto"
        >
          <RefreshCw className={`w-3.5 h-3.5 text-blue-600 ${isLoadingSessions ? 'animate-spin' : ''}`} />
          <span>Refresh Connected Users</span>
        </button>
      </div>

      {/* Main Split Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* LEFT COLUMN: All Connected Bot Users Selector */}
        <section
          aria-label="Connected Bot Users"
          className="lg:col-span-7 exec-glass rounded-2xl p-4 sm:p-5 space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200/80">
            <div className="flex items-center gap-2">
              <Users className="w-4 h-4 text-blue-600 shrink-0" />
              <h3 className="text-sm font-extrabold text-slate-950">
                Connected Bot Users
              </h3>
              <span className="text-xs font-mono font-bold text-slate-600 tabular-nums">
                ({onlineUsersCount} online / {uniqueUsers.length} total)
              </span>
            </div>

            <span className="text-xs font-bold text-blue-700 font-mono tabular-nums">
              {selectedPhones.length} selected
            </span>
          </div>

          {/* Search & Quick Filters */}
          <div className="space-y-2.5">
            <div className="flex flex-col sm:flex-row gap-2.5">
              <div className="relative flex-1 min-w-0">
                <label htmlFor="broadcast-user-search" className="sr-only">
                  Search connected bot users
                </label>
                <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-400">
                  <Search className="w-4 h-4" />
                </div>
                <input
                  id="broadcast-user-search"
                  type="text"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  placeholder="Search by phone number, name, or server..."
                  className="exec-input w-full pl-9 pr-3 py-2 rounded-xl text-xs font-semibold"
                />
              </div>

              <div className="grid grid-cols-2 gap-1 bg-slate-100 p-1 rounded-xl border border-slate-200/80 shrink-0">
                <button
                  type="button"
                  onClick={() => setStatusFilter('all')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer whitespace-nowrap ${
                    statusFilter === 'all'
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-600 hover:text-slate-950'
                  }`}
                >
                  All ({uniqueUsers.length})
                </button>
                <button
                  type="button"
                  onClick={() => setStatusFilter('online')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer whitespace-nowrap ${
                    statusFilter === 'online'
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-600 hover:text-slate-950'
                  }`}
                >
                  Online ({onlineUsersCount})
                </button>
              </div>
            </div>

            {/* Server Filter + Bulk Selection Actions */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <div className="flex flex-wrap items-center gap-1.5">
                {serverTabs.length > 1 && (
                  <>
                    <button
                      type="button"
                      onClick={() => setServerFilter('all')}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-colors cursor-pointer whitespace-nowrap ${
                        serverFilter === 'all'
                          ? 'bg-blue-600 text-white'
                          : 'bg-slate-100 text-slate-700 hover:bg-slate-200/80'
                      }`}
                    >
                      All Servers
                    </button>
                    {serverTabs.map((tab) => (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => setServerFilter(tab.id)}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-colors cursor-pointer whitespace-nowrap ${
                          serverFilter === tab.id
                            ? 'bg-blue-600 text-white'
                            : 'bg-slate-100 text-slate-700 hover:bg-slate-200/80'
                        }`}
                      >
                        {tab.label} ({tab.count})
                      </button>
                    ))}
                  </>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleSelectAllVisible}
                  disabled={filteredUsers.length === 0}
                  className="exec-util-btn px-2.5 py-1.5 rounded-lg text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-45 whitespace-nowrap shrink-0"
                >
                  <CheckSquare className="w-3.5 h-3.5 text-blue-600" />
                  <span>Select Visible ({filteredUsers.length})</span>
                </button>
                <button
                  type="button"
                  onClick={handleSelectAllOnline}
                  disabled={onlineUsersCount === 0}
                  className="exec-util-btn px-2.5 py-1.5 rounded-lg text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-45 whitespace-nowrap shrink-0"
                >
                  <span>Select Online ({onlineUsersCount})</span>
                </button>
                <button
                  type="button"
                  onClick={handleClearSelection}
                  disabled={selectedPhones.length === 0}
                  className="exec-util-btn px-2.5 py-1.5 rounded-lg text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-45 whitespace-nowrap shrink-0"
                >
                  <Square className="w-3.5 h-3.5 text-slate-500" />
                  <span>Clear</span>
                </button>
              </div>
            </div>
          </div>

          {/* Connected Users List */}
          {isLoadingSessions && uniqueUsers.length === 0 ? (
            <div className="py-12 flex flex-col items-center justify-center gap-2 text-center">
              <Loader2 className="w-5 h-5 animate-spin text-blue-600" />
              <p className="text-xs font-semibold text-slate-600">Loading connected bot users...</p>
            </div>
          ) : filteredUsers.length === 0 ? (
            <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-8 text-center space-y-2">
              <p className="text-sm font-bold text-slate-900">
                {uniqueUsers.length === 0
                  ? 'No Connected Users Yet'
                  : 'No Users Match Your Filter'}
              </p>
              <p className="text-xs text-slate-600 max-w-sm mx-auto">
                {uniqueUsers.length === 0
                  ? 'Once users pair their WhatsApp number with the bot, every connected number will appear here for selection.'
                  : 'Try clearing the search query or switching to All users.'}
              </p>
              {uniqueUsers.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchTerm('');
                    setStatusFilter('all');
                    setServerFilter('all');
                  }}
                  className="exec-util-btn px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer mt-1"
                >
                  Reset Filters
                </button>
              )}
            </div>
          ) : (
            <div className="border border-slate-200/90 rounded-xl divide-y divide-slate-200/80 max-h-[460px] overflow-y-auto bg-white">
              {filteredUsers.map((user) => {
                const isSelected = selectedSet.has(user.phoneNumber);
                const isOnline = user.connectionStatus === 'open';
                const checkboxId = `sb-recipient-${user.phoneNumber}`;

                return (
                  <div
                    key={user.phoneNumber}
                    className={`flex items-center justify-between gap-3 px-3.5 py-2.5 transition-colors ${
                      isSelected ? 'bg-blue-50/70' : 'hover:bg-slate-50/90'
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0 flex-1">
                      <input
                        id={checkboxId}
                        type="checkbox"
                        checked={isSelected}
                        onChange={() => toggleRecipient(user.phoneNumber)}
                        className="w-4 h-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500 cursor-pointer shrink-0"
                      />
                      <label
                        htmlFor={checkboxId}
                        className="min-w-0 flex-1 cursor-pointer select-none"
                      >
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                          <span className="text-xs sm:text-sm font-mono font-bold text-slate-950 tabular-nums">
                            +{user.phoneNumber}
                          </span>
                          <span
                            className={`text-[11px] font-bold ${
                              isOnline ? 'text-emerald-700' : 'text-slate-500'
                            }`}
                          >
                            {isOnline ? 'Online' : 'Standby'}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-x-2 text-[11px] text-slate-500 truncate">
                          {user.displayName && (
                            <span className="font-medium text-slate-700 truncate">
                              {user.displayName}
                            </span>
                          )}
                          <span className="inline-flex items-center gap-1">
                            <Server className="w-3 h-3 shrink-0" />
                            <span>{user.serverName || 'Server 1 (Primary)'}</span>
                          </span>
                        </div>
                      </label>
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        setFormError(null);
                        setSenderPhone(`+${user.phoneNumber}`);
                      }}
                      disabled={!isOnline}
                      aria-label={`Use +${user.phoneNumber} as sender`}
                      className="exec-util-btn px-2.5 py-1.5 rounded-lg text-[11px] font-bold cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap shrink-0"
                      title={
                        isOnline
                          ? `Fill +${user.phoneNumber} into Sender Number`
                          : 'Only online connected sessions can send'
                      }
                    >
                      Use as Sender
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* RIGHT COLUMN: Sender Number Input & Broadcast Composer */}
        <section
          aria-label="Broadcast Composer"
          className="lg:col-span-5 exec-glass rounded-2xl p-4 sm:p-5 space-y-4"
        >
          <div className="pb-3 border-b border-slate-200/80">
            <h3 className="text-sm font-extrabold text-slate-950">
              Sender &amp; Broadcast Message
            </h3>
            <p className="text-[11px] font-medium text-slate-600 mt-0.5">
              Type the connected bot number you want to send from, then send to your selected users.
            </p>
          </div>

          {formError && (
            <div
              role="alert"
              className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-xs flex items-start gap-2.5 text-rose-900"
            >
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <span className="font-semibold leading-relaxed">{formError}</span>
            </div>
          )}

          {deliveryResult && deliveryResult.sent > 0 && (
            <div
              role="status"
              className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs space-y-2 text-emerald-950"
            >
              <div className="flex items-start gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                <div>
                  <p className="font-extrabold">
                    Sent {deliveryResult.sent} of {deliveryResult.total} message(s) from +
                    {deliveryResult.senderPhone}
                  </p>
                  {deliveryResult.serverName && (
                    <p className="text-[11px] text-emerald-800 font-medium">
                      Dispatched via {deliveryResult.serverName}
                      {deliveryResult.failed > 0 ? ` • ${deliveryResult.failed} failed` : ''}
                    </p>
                  )}
                </div>
              </div>

              {deliveryResult.results && deliveryResult.results.length > 0 && (
                <ul className="max-h-36 overflow-y-auto border-t border-emerald-200/80 pt-2 space-y-1 text-[11px] font-mono">
                  {deliveryResult.results.map((item) => (
                    <li
                      key={item.phone}
                      className="flex items-center justify-between gap-2"
                    >
                      <span className="tabular-nums">+{item.phone}</span>
                      <span
                        className={`font-bold ${
                          item.ok ? 'text-emerald-700' : 'text-rose-700'
                        }`}
                      >
                        {item.ok ? 'Delivered' : `Failed: ${item.error || 'Error'}`}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            {/* Typed Sender Phone Number */}
            <div className="space-y-1.5">
              <label
                htmlFor="sender-broadcast-phone"
                className="block text-xs font-bold text-slate-800"
              >
                Send From Number (Bot Session)
              </label>
              <div className="relative">
                <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-400">
                  <Smartphone className="w-4 h-4" />
                </div>
                <input
                  id="sender-broadcast-phone"
                  type="tel"
                  value={senderPhone}
                  onChange={(e) => {
                    setFormError(null);
                    setSenderPhone(e.target.value);
                  }}
                  placeholder="Enter connected number (e.g. +923001234567)"
                  disabled={isSending}
                  className="exec-input w-full pl-9 pr-3 py-2.5 rounded-xl text-xs font-mono font-semibold"
                />
              </div>

              {/* Live Sender Session Match Status */}
              {senderMatch.matchStatus === 'online' && senderMatch.session && (
                <p className="text-[11px] font-semibold text-emerald-700">
                  Active session ready on {senderMatch.session.serverName || 'Server 1 (Primary)'}.
                </p>
              )}
              {senderMatch.matchStatus === 'standby' && senderMatch.session && (
                <p className="text-[11px] font-semibold text-amber-700">
                  +{senderMatch.normalizedSender} is currently Standby / Offline on{' '}
                  {senderMatch.session.serverName || 'Server 1'} and cannot send until reconnected.
                </p>
              )}
              {senderMatch.matchStatus === 'not_found' && (
                <p className="text-[11px] font-medium text-amber-700">
                  +{senderMatch.normalizedSender} is not listed in currently active connected sessions.
                </p>
              )}
              {senderMatch.matchStatus === 'invalid' && (
                <p className="text-[11px] font-medium text-slate-500">
                  Include full country code without leading 0 (e.g. +923001234567).
                </p>
              )}
            </div>

            {/* Broadcast Message Composer */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="sender-broadcast-message"
                  className="block text-xs font-bold text-slate-800"
                >
                  Broadcast Message
                </label>
                <span className="text-[11px] font-mono text-slate-500 tabular-nums">
                  {messageText.length} / {MAX_SENDER_BROADCAST_MESSAGE_LENGTH}
                </span>
              </div>
              <textarea
                id="sender-broadcast-message"
                value={messageText}
                onChange={(e) => {
                  setFormError(null);
                  setMessageText(e.target.value);
                }}
                rows={5}
                maxLength={MAX_SENDER_BROADCAST_MESSAGE_LENGTH}
                placeholder="Write the broadcast message to send to selected users..."
                disabled={isSending}
                className="exec-input w-full px-3 py-2.5 rounded-xl text-xs font-medium resize-y"
              />
            </div>

            {/* Dispatch Preview Bar */}
            <div className="rounded-xl bg-slate-50 border border-slate-200/80 px-3.5 py-2.5 text-xs flex flex-wrap items-center justify-between gap-2">
              <div className="text-slate-700">
                <span className="font-semibold">From: </span>
                <span className="font-mono font-bold text-slate-950 tabular-nums">
                  {senderMatch.normalizedSender ? `+${senderMatch.normalizedSender}` : 'Not set'}
                </span>
              </div>
              <div className="text-slate-700">
                <span className="font-semibold">Targets: </span>
                <span className="font-mono font-bold text-blue-700 tabular-nums">
                  {selectedPhones.length} user(s)
                </span>
              </div>
            </div>

            <button
              type="submit"
              disabled={isSending}
              className="exec-sapphire-btn w-full py-3 px-4 rounded-xl text-xs sm:text-sm font-bold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed whitespace-nowrap"
            >
              {isSending ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Sending Broadcast ({selectedPhones.length})...</span>
                </>
              ) : (
                <>
                  <Send className="w-4 h-4" />
                  <span>Send Broadcast ({selectedPhones.length})</span>
                </>
              )}
            </button>
          </form>
        </section>
      </div>
    </div>
  );
};
