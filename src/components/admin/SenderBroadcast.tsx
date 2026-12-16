import React, { useEffect, useMemo, useState } from 'react';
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
  ArrowRight,
  Repeat,
} from 'lucide-react';
import type { ConnectedSession } from './ConnectedSessions.tsx';
import { apiFetch } from '../../config/backendUrl.ts';
import {
  normalizeBroadcastPhone,
  parseTargetPhoneInput,
  parseSenderBroadcastRepeatCount,
  validateSenderBroadcastRequest,
  DEFAULT_SENDER_BROADCAST_REPEAT_COUNT,
  MAX_SENDER_BROADCAST_MESSAGE_LENGTH,
  MAX_SENDER_BROADCAST_REPEAT_COUNT,
  type SenderBroadcastSummary,
} from '../../utils/senderBroadcast.ts';

const REPEAT_PRESETS = [1, 2, 3, 5, 10] as const;

interface SenderBroadcastProps {
  token: string;
  sessions: ConnectedSession[];
  isLoadingSessions: boolean;
  onRefreshSessions: () => Promise<void> | void;
}

interface BroadcastApiResponse extends SenderBroadcastSummary {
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
  const [selectedSenders, setSelectedSenders] = useState<string[]>([]);
  const [targetInput, setTargetInput] = useState('');
  const [messageText, setMessageText] = useState('');
  const [repeatCountInput, setRepeatCountInput] = useState<string>(
    String(DEFAULT_SENDER_BROADCAST_REPEAT_COUNT)
  );
  const [reportAfterSend, setReportAfterSend] = useState(true);
  const [blockAfterSend, setBlockAfterSend] = useState(true);
  const [deleteChatAfterSend, setDeleteChatAfterSend] = useState(true);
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
      const qDigits = q.replace(/\D/g, '');
      return (
        (qDigits.length > 0 && u.phoneNumber.includes(qDigits)) ||
        u.phoneNumber.includes(q) ||
        `+${u.phoneNumber}`.includes(q) ||
        Boolean(u.displayName && u.displayName.toLowerCase().includes(q)) ||
        Boolean(u.serverName && u.serverName.toLowerCase().includes(q)) ||
        Boolean(u.tenantBotName && u.tenantBotName.toLowerCase().includes(q))
      );
    });
  }, [uniqueUsers, searchTerm, statusFilter, serverFilter]);

  const selectedSenderSet = useMemo(() => new Set(selectedSenders), [selectedSenders]);
  const onlineUsers = useMemo(
    () => uniqueUsers.filter((u) => u.connectionStatus === 'open'),
    [uniqueUsers]
  );
  const filteredOnlineUsers = useMemo(
    () => filteredUsers.filter((u) => u.connectionStatus === 'open'),
    [filteredUsers]
  );

  const parsedTargets = useMemo(() => parseTargetPhoneInput(targetInput), [targetInput]);
  const parsedRepeat = useMemo(
    () => parseSenderBroadcastRepeatCount(repeatCountInput),
    [repeatCountInput]
  );
  const effectiveRepeatCount = parsedRepeat.valid ? parsedRepeat.value : 1;
  const totalPlannedMessages =
    selectedSenders.length * parsedTargets.validTargets.length * effectiveRepeatCount;

  // Automatically prune senders that went offline after a session refresh so disabled checkboxes never stay stuck
  useEffect(() => {
    if (isSending || uniqueUsers.length === 0) return;
    const onlineSet = new Set(onlineUsers.map((u) => u.phoneNumber));
    setSelectedSenders((prev) => {
      const next = prev.filter((p) => onlineSet.has(p));
      return next.length === prev.length ? prev : next;
    });
  }, [uniqueUsers, onlineUsers, isSending]);

  const toggleSender = (cleanPhone: string, isOnline: boolean) => {
    setFormError(null);
    setSelectedSenders((prev) => {
      if (prev.includes(cleanPhone)) {
        return prev.filter((p) => p !== cleanPhone);
      }
      if (!isOnline) return prev;
      return [...prev, cleanPhone];
    });
  };

  const handleSelectVisibleOnline = () => {
    setFormError(null);
    const phones = filteredOnlineUsers.map((u) => u.phoneNumber);
    setSelectedSenders((prev) => {
      const next = new Set(prev);
      for (const p of phones) next.add(p);
      return Array.from(next);
    });
  };

  const handleSelectAllOnline = () => {
    setFormError(null);
    setSelectedSenders(onlineUsers.map((u) => u.phoneNumber));
  };

  const handleClearSelection = () => {
    setFormError(null);
    setSelectedSenders([]);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setDeliveryResult(null);

    const validated = validateSenderBroadcastRequest({
      senderPhones: selectedSenders,
      targetPhones: targetInput,
      message: messageText,
      repeatCount: repeatCountInput,
    });

    if (!validated.valid) {
      setFormError(validated.error);
      return;
    }

    const senderWorkerHints: Record<string, string> = {};
    for (const sp of validated.senderPhones) {
      const matchedUser = uniqueUsers.find((u) => u.phoneNumber === sp);
      if (matchedUser?.workerUrl) {
        senderWorkerHints[sp] = matchedUser.workerUrl;
      }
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
          senderPhones: validated.senderPhones,
          targetPhones: validated.targetPhones,
          message: validated.message,
          repeatCount: validated.repeatCount,
          reportAfterSend,
          blockAfterSend,
          deleteChatAfterSend,
          ...(Object.keys(senderWorkerHints).length > 0 ? { senderWorkerHints } : {}),
        }),
      });

      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success || !json.data) {
        throw new Error(json.error || `Message dispatch failed (HTTP ${res.status}).`);
      }

      const data: BroadcastApiResponse = json.data;
      setDeliveryResult(data);
      if (data.sent > 0) {
        setMessageText('');
      } else {
        setFormError(
          data.errors?.[0] ||
            'Could not deliver the message from the selected connected user(s).'
        );
      }
    } catch (err: any) {
      setFormError(err?.message || 'Failed to send message.');
    } finally {
      setIsSending(false);
    }
  };

  const targetSummaryText = useMemo(() => {
    if (parsedTargets.validTargets.length === 0) return 'Not entered';
    if (parsedTargets.validTargets.length === 1) return `+${parsedTargets.validTargets[0]}`;
    return `${parsedTargets.validTargets.length} numbers (+${parsedTargets.validTargets[0]}...)`;
  }, [parsedTargets.validTargets]);

  return (
    <div className="space-y-5 max-w-4xl">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-extrabold text-slate-950 tracking-tight flex items-center gap-2">
            <Megaphone className="w-5 h-5 text-blue-600 shrink-0" />
            <span>Broadcast Dispatch</span>
          </h2>
          <p className="text-xs font-medium text-slate-600 mt-0.5">
            Select connected bot user(s) above to send from, enter the target WhatsApp number below, and send your message.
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

      {/* STEP 1 (TOP): Select Connected Bot User(s) to Send FROM */}
      <section
        aria-label="Connected Bot Users"
        className="exec-glass rounded-2xl p-4 sm:p-5 space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200/80">
          <div className="flex items-center gap-2">
            <Users className="w-4 h-4 text-blue-600 shrink-0" />
            <h3 className="text-sm font-extrabold text-slate-950">
              1. Select Connected Users (Send From)
            </h3>
            <span className="text-xs font-mono font-bold text-slate-600 tabular-nums">
              ({onlineUsers.length} online / {uniqueUsers.length} total)
            </span>
          </div>

          <span className="text-xs font-bold text-blue-700 font-mono tabular-nums">
            {selectedSenders.length} sender(s) selected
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
                placeholder="Search connected users by phone number, name, or server..."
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
                Online ({onlineUsers.length})
              </button>
            </div>
          </div>

          {/* Server Filter + Bulk Selection Controls */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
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
              {filteredOnlineUsers.length !== onlineUsers.length && (
                <button
                  type="button"
                  onClick={handleSelectVisibleOnline}
                  disabled={filteredOnlineUsers.length === 0}
                  className="exec-util-btn px-2.5 py-1.5 rounded-lg text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-45 whitespace-nowrap shrink-0"
                >
                  <CheckSquare className="w-3.5 h-3.5 text-blue-600" />
                  <span>Select Visible ({filteredOnlineUsers.length})</span>
                </button>
              )}
              <button
                type="button"
                onClick={handleSelectAllOnline}
                disabled={onlineUsers.length === 0}
                className="exec-util-btn px-2.5 py-1.5 rounded-lg text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-45 whitespace-nowrap shrink-0"
              >
                <CheckSquare className="w-3.5 h-3.5 text-blue-600" />
                <span>Select All Online ({onlineUsers.length})</span>
              </button>
              <button
                type="button"
                onClick={handleClearSelection}
                disabled={selectedSenders.length === 0}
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
          <div className="py-10 flex flex-col items-center justify-center gap-2 text-center">
            <Loader2 className="w-5 h-5 animate-spin text-blue-600" />
            <p className="text-xs font-semibold text-slate-600">Loading connected bot users...</p>
          </div>
        ) : filteredUsers.length === 0 ? (
          <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-7 text-center space-y-2">
            <p className="text-sm font-bold text-slate-900">
              {uniqueUsers.length === 0 ? 'No Connected Users Yet' : 'No Users Match Your Filter'}
            </p>
            <p className="text-xs text-slate-600 max-w-md mx-auto">
              {uniqueUsers.length === 0
                ? 'Once users pair their WhatsApp numbers with the bot, connected numbers appear here so you can select them as senders.'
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
          <div className="border border-slate-200/90 rounded-xl divide-y divide-slate-200/80 max-h-[340px] overflow-y-auto bg-white">
            {filteredUsers.map((user) => {
              const isSelected = selectedSenderSet.has(user.phoneNumber);
              const isOnline = user.connectionStatus === 'open';
              const checkboxId = `sb-sender-${user.phoneNumber}`;

              return (
                <div
                  key={user.phoneNumber}
                  className={`flex items-center justify-between gap-3 px-3.5 py-2.5 transition-colors ${
                    !isOnline
                      ? 'bg-slate-50/60 opacity-75'
                      : isSelected
                      ? 'bg-blue-50/75'
                      : 'hover:bg-slate-50/90'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0 flex-1">
                    <input
                      id={checkboxId}
                      type="checkbox"
                      checked={isSelected}
                      disabled={!isOnline && !isSelected}
                      onChange={() => toggleSender(user.phoneNumber, isOnline)}
                      className="w-4 h-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500 cursor-pointer disabled:cursor-not-allowed shrink-0"
                    />
                    <label
                      htmlFor={checkboxId}
                      className={`min-w-0 flex-1 select-none ${
                        isOnline || isSelected ? 'cursor-pointer' : 'cursor-not-allowed'
                      }`}
                    >
                      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
                        <span className="text-xs sm:text-sm font-mono font-bold text-slate-950 tabular-nums">
                          +{user.phoneNumber}
                        </span>
                        <span
                          className={`text-[11px] font-bold ${
                            isOnline ? 'text-emerald-700' : 'text-slate-500'
                          }`}
                        >
                          {isOnline ? 'Online (Ready to Send)' : 'Standby (Offline)'}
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

                  {isSelected && (
                    <span className="text-[11px] font-bold text-blue-700 shrink-0 whitespace-nowrap">
                      Selected Sender
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* STEP 2 & 3 (BOTTOM): Target Phone Number & Message Composer */}
      <section
        aria-label="Target Number and Message"
        className="exec-glass rounded-2xl p-4 sm:p-5 space-y-4"
      >
        <div className="pb-3 border-b border-slate-200/80">
          <h3 className="text-sm font-extrabold text-slate-950">
            2. Target Number &amp; Message
          </h3>
          <p className="text-[11px] font-medium text-slate-600 mt-0.5">
            Type any WhatsApp phone number below (target number does NOT need to be connected to the bot). If blocked, the sender unblocks first, sends your message(s), reports the number once before blocking, blocks the target, and deletes the chat.
          </p>
        </div>

        {formError && (
          <div
            role="alert"
            className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-xs space-y-2 text-rose-900"
          >
            <div className="flex items-start gap-2.5">
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <span className="font-semibold leading-relaxed">{formError}</span>
            </div>
            {deliveryResult && deliveryResult.sent === 0 && deliveryResult.results?.length > 1 && (
              <ul className="max-h-36 overflow-y-auto border-t border-rose-200/80 pt-2 space-y-1 text-[11px] font-mono">
                {deliveryResult.results.map((item, idx) => (
                  <li
                    key={`err-${item.senderPhone}-${item.targetPhone}-${idx}`}
                    className="flex flex-wrap items-center justify-between gap-2"
                  >
                    <span className="tabular-nums">
                      +{item.senderPhone} → +{item.targetPhone}
                      {item.serverName ? ` (${item.serverName})` : ''}
                    </span>
                    <span className="font-bold text-rose-700">{item.error || 'Failed'}</span>
                  </li>
                ))}
              </ul>
            )}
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
                  {(deliveryResult.repeatCount ?? 1) > 1
                    ? `Sent ${deliveryResult.totalMessagesSent ?? deliveryResult.sent} message(s) (${deliveryResult.repeatCount}× each) from ${deliveryResult.totalSenders} selected user(s)`
                    : `Sent ${deliveryResult.sent} of ${deliveryResult.totalAttempted} message(s) from ${deliveryResult.totalSenders} selected user(s)`}
                </p>
                <p className="text-[11px] text-emerald-800 font-medium">
                  Delivered to {deliveryResult.totalTargets} target number(s)
                  {deliveryResult.unblockedCount > 0
                    ? ` • ${deliveryResult.unblockedCount} unblocked first`
                    : ''}
                  {deliveryResult.reportedCount > 0
                    ? ` • ${deliveryResult.reportedCount} reported`
                    : ''}
                  {deliveryResult.blockedCount > 0
                    ? ` • ${deliveryResult.blockedCount} blocked after send`
                    : ''}
                  {deliveryResult.chatDeletedCount > 0
                    ? ` • ${deliveryResult.chatDeletedCount} chat(s) deleted`
                    : ''}
                  {deliveryResult.failed > 0 ? ` • ${deliveryResult.failed} failed` : ''}
                </p>
              </div>
            </div>

            {deliveryResult.results && deliveryResult.results.length > 0 && (
              <ul className="max-h-40 overflow-y-auto border-t border-emerald-200/80 pt-2 space-y-1 text-[11px] font-mono">
                {deliveryResult.results.map((item, idx) => {
                  const itemRepeat = item.repeatCount ?? deliveryResult.repeatCount ?? 1;
                  const itemSent = item.sentCount ?? (item.ok ? itemRepeat : 0);
                  const statusParts: string[] = [];
                  if (item.unblocked) statusParts.push('Unblocked');
                  statusParts.push(
                    itemRepeat > 1 ? `${itemSent}/${itemRepeat} Delivered` : 'Delivered'
                  );
                  if (item.reportedBeforeBlock) statusParts.push('Reported');
                  if (item.blockedAfterSend) statusParts.push('Blocked');
                  if (item.chatDeletedAfterSend) statusParts.push('Chat Deleted');
                  const okLabel =
                    statusParts.length <= 1
                      ? statusParts[0]
                      : `${statusParts.slice(0, -1).join(', ')} & ${statusParts[statusParts.length - 1]}`;

                  return (
                    <li
                      key={`${item.senderPhone}-${item.targetPhone}-${idx}`}
                      className="flex flex-wrap items-center justify-between gap-2"
                    >
                      <span className="tabular-nums">
                        +{item.senderPhone} → +{item.targetPhone}
                        {item.serverName ? ` (${item.serverName})` : ''}
                      </span>
                      <span
                        className={`font-bold ${
                          item.ok ? 'text-emerald-700' : 'text-rose-700'
                        }`}
                      >
                        {item.ok
                          ? item.error
                            ? `${okLabel} (${item.error})`
                            : okLabel
                          : `Failed: ${item.error || 'Error'}`}
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        )}

        <form onSubmit={handleSubmit} noValidate className="space-y-4">
          {/* Target Phone Number Input */}
          <div className="space-y-1.5">
            <label
              htmlFor="target-recipient-input"
              className="block text-xs font-bold text-slate-800"
            >
              Target WhatsApp Number(s) (To)
            </label>
            <div className="relative">
              <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-400">
                <Smartphone className="w-4 h-4" />
              </div>
              <input
                id="target-recipient-input"
                type="text"
                value={targetInput}
                onChange={(e) => {
                  setFormError(null);
                  setTargetInput(e.target.value);
                }}
                placeholder="Enter WhatsApp number with country code (e.g. +923001234567)"
                disabled={isSending}
                className="exec-input w-full pl-9 pr-3 py-2.5 rounded-xl text-xs font-mono font-semibold"
              />
            </div>

            {targetInput.trim().length === 0 ? (
              <p className="text-[11px] font-medium text-slate-500">
                Any valid WhatsApp number works (pairing/connecting the target number to the bot is NOT required). Separate multiple numbers with commas.
              </p>
            ) : parsedTargets.invalidTargets.length > 0 ? (
              <p className="text-[11px] font-semibold text-amber-700">
                Invalid format: {parsedTargets.invalidTargets.join(', ')} (use full country code, e.g. +923001234567).
              </p>
            ) : (
              <p className="text-[11px] font-semibold text-emerald-700 font-mono tabular-nums">
                Ready to send to {parsedTargets.validTargets.map((p) => `+${p}`).join(', ')}
              </p>
            )}
          </div>

          {/* Message Input */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="sender-broadcast-message"
                className="block text-xs font-bold text-slate-800"
              >
                Message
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
              rows={4}
              maxLength={MAX_SENDER_BROADCAST_MESSAGE_LENGTH}
              placeholder="Write the message to send from your selected connected user(s)..."
              disabled={isSending}
              className="exec-input w-full px-3 py-2.5 rounded-xl text-xs font-medium resize-y"
            />
          </div>

          {/* Message Repeat Limit */}
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label
                htmlFor="sender-broadcast-repeat-count"
                className="block text-xs font-bold text-slate-800"
              >
                Send Repeat Limit (Messages per Target)
              </label>
              <span className="text-[11px] font-mono text-slate-500 tabular-nums">
                1 – {MAX_SENDER_BROADCAST_REPEAT_COUNT}× per sender
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative w-28 shrink-0">
                <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-400">
                  <Repeat className="w-3.5 h-3.5" />
                </div>
                <input
                  id="sender-broadcast-repeat-count"
                  type="number"
                  min={1}
                  max={MAX_SENDER_BROADCAST_REPEAT_COUNT}
                  step={1}
                  inputMode="numeric"
                  value={repeatCountInput}
                  onChange={(e) => {
                    setFormError(null);
                    setRepeatCountInput(e.target.value);
                  }}
                  disabled={isSending}
                  className="exec-input w-full pl-8 pr-3 py-2 rounded-xl text-xs font-mono font-bold tabular-nums"
                />
              </div>

              <div
                className="flex flex-wrap items-center gap-1.5"
                role="group"
                aria-label="Quick repeat presets"
              >
                {REPEAT_PRESETS.map((preset) => {
                  const isActive = parsedRepeat.valid && parsedRepeat.value === preset;
                  return (
                    <button
                      key={preset}
                      type="button"
                      aria-label={`Send ${preset} ${preset === 1 ? 'time' : 'times'}`}
                      aria-pressed={isActive}
                      disabled={isSending}
                      onClick={() => {
                        setFormError(null);
                        setRepeatCountInput(String(preset));
                      }}
                      className={`px-2.5 py-1.5 rounded-lg text-xs font-mono font-bold transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap ${
                        isActive
                          ? 'bg-slate-900 text-white'
                          : 'bg-slate-100 text-slate-700 hover:bg-slate-200/80'
                      }`}
                    >
                      {preset}×
                    </button>
                  );
                })}
              </div>
            </div>

            {!parsedRepeat.valid ? (
              <p className="text-[11px] font-semibold text-amber-700">{parsedRepeat.error}</p>
            ) : effectiveRepeatCount > 1 ? (
              <p className="text-[11px] font-semibold text-blue-700">
                {reportAfterSend || blockAfterSend || deleteChatAfterSend
                  ? `The same message will be sent ${effectiveRepeatCount} times per sender before report/block/delete cleanup runs.`
                  : `The same message will be sent ${effectiveRepeatCount} times per sender to each target.`}
              </p>
            ) : (
              <p className="text-[11px] font-medium text-slate-500">
                Set how many times to send the same message (e.g. 2× or 3×).
              </p>
            )}
          </div>

          {/* Dispatch Summary Row */}
          <div className="rounded-xl bg-slate-50 border border-slate-200/80 px-3.5 py-2.5 text-xs flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2 text-slate-700">
              <span className="font-semibold">From:</span>
              <span className="font-mono font-bold text-blue-700 tabular-nums">
                {selectedSenders.length === 1
                  ? `+${selectedSenders[0]}`
                  : `${selectedSenders.length} selected user(s)`}
              </span>
              <ArrowRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <span className="font-semibold">To:</span>
              <span className="font-mono font-bold text-slate-950 tabular-nums">
                {targetSummaryText}
              </span>
              {parsedRepeat.valid && effectiveRepeatCount > 1 && (
                <span className="font-mono font-bold text-blue-700 tabular-nums">
                  • {effectiveRepeatCount}× each
                  {totalPlannedMessages > 0 ? ` (${totalPlannedMessages} total)` : ''}
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <label
                htmlFor="sb-report-before-block"
                className="inline-flex items-center gap-2 text-[11px] font-bold text-slate-700 cursor-pointer select-none"
              >
                <input
                  id="sb-report-before-block"
                  type="checkbox"
                  checked={reportAfterSend}
                  onChange={(e) => setReportAfterSend(e.target.checked)}
                  disabled={isSending}
                  className="w-3.5 h-3.5 rounded border-slate-300 text-blue-600 focus:ring-blue-500 cursor-pointer"
                />
                <span>
                  {blockAfterSend
                    ? 'Report number (1×) before blocking'
                    : 'Report number (1×) after sending'}
                </span>
              </label>

              <label
                htmlFor="sb-block-after-send"
                className="inline-flex items-center gap-2 text-[11px] font-bold text-slate-700 cursor-pointer select-none"
              >
                <input
                  id="sb-block-after-send"
                  type="checkbox"
                  checked={blockAfterSend}
                  onChange={(e) => setBlockAfterSend(e.target.checked)}
                  disabled={isSending}
                  className="w-3.5 h-3.5 rounded border-slate-300 text-blue-600 focus:ring-blue-500 cursor-pointer"
                />
                <span>Auto-block target after sending</span>
              </label>

              <label
                htmlFor="sb-delete-chat-after-send"
                className="inline-flex items-center gap-2 text-[11px] font-bold text-slate-700 cursor-pointer select-none"
              >
                <input
                  id="sb-delete-chat-after-send"
                  type="checkbox"
                  checked={deleteChatAfterSend}
                  onChange={(e) => setDeleteChatAfterSend(e.target.checked)}
                  disabled={isSending}
                  className="w-3.5 h-3.5 rounded border-slate-300 text-blue-600 focus:ring-blue-500 cursor-pointer"
                />
                <span>
                  {blockAfterSend ? 'Delete chat after blocking' : 'Delete chat after sending'}
                </span>
              </label>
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
                <span>
                  Sending {effectiveRepeatCount > 1 ? `${effectiveRepeatCount}× ` : ''}from{' '}
                  {selectedSenders.length} user(s)...
                </span>
              </>
            ) : (
              <>
                <Send className="w-4 h-4" />
                <span>
                  {parsedRepeat.valid && effectiveRepeatCount > 1
                    ? `Send Message (${effectiveRepeatCount}× each)`
                    : 'Send Message'}
                </span>
              </>
            )}
          </button>
        </form>
      </section>
    </div>
  );
};
