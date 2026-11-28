import React, { useState, useEffect, useCallback } from 'react';
import {
  Send,
  Smartphone,
  MessageSquare,
  AlertCircle,
  CheckCircle2,
  Loader2,
  ShieldCheck,
  Users,
  User,
  Radio,
  Clock,
  Filter,
  Sparkles,
  Check,
  RefreshCw,
} from 'lucide-react';
import { validatePhoneNumber } from '../../utils/phone.ts';
import { apiFetch } from '../../config/backendUrl';

interface MessageCenterProps {
  token: string;
  connectedNumber: string | null;
  isConnected: boolean;
  onSendMessage: (recipient: string, message: string) => Promise<any>;
  onBroadcastMessage?: (message: string, targetType: 'all' | 'groups' | 'contacts') => Promise<any>;
}

interface RecipientStats {
  total: number;
  groupsCount: number;
  contactsCount: number;
  recipients: Array<{
    jid: string;
    name?: string;
    isGroup: boolean;
  }>;
}

export const MessageCenter: React.FC<MessageCenterProps> = ({
  token,
  connectedNumber,
  isConnected,
  onSendMessage,
  onBroadcastMessage,
}) => {
  // Mode: 'single' (Single Phone Number) or 'broadcast' (All Contacts / Groups)
  const [mode, setMode] = useState<'single' | 'broadcast'>('single');

  // Single recipient state
  const [recipient, setRecipient] = useState('');

  // Broadcast state
  const [broadcastTarget, setBroadcastTarget] = useState<'all' | 'groups' | 'contacts'>('all');
  const [recipientStats, setRecipientStats] = useState<RecipientStats | null>(null);
  const [isLoadingRecipients, setIsLoadingRecipients] = useState(false);
  const [confirmBroadcast, setConfirmBroadcast] = useState(false);

  // Common message content
  const [messageText, setMessageText] = useState('');
  const [isSending, setIsSending] = useState(false);

  // Result state
  const [statusResult, setStatusResult] = useState<{
    type: 'success' | 'error';
    message: string;
    details?: string;
    broadcastStats?: {
      sent: number;
      failed: number;
      total: number;
    };
  } | null>(null);

  // Fetch recipients audience stats
  const fetchRecipients = useCallback(async () => {
    setIsLoadingRecipients(true);
    try {
      const res = await apiFetch('/api/admin/messages/recipients', {
        headers: {
          Accept: 'application/json',
          Authorization: `Bearer ${token}`,
        },
      });
      if (res.ok) {
        const json = await res.json();
        if (json.success && json.data) {
          setRecipientStats(json.data);
        }
      }
    } catch (err) {
      console.warn('[MESSAGE CENTER] Could not fetch audience recipients:', err);
    } finally {
      setIsLoadingRecipients(false);
    }
  }, [token]);

  useEffect(() => {
    fetchRecipients();
  }, [fetchRecipients]);

  // Determine audience count based on selected target
  const getTargetAudienceCount = () => {
    if (!recipientStats) return 0;
    if (broadcastTarget === 'groups') return recipientStats.groupsCount;
    if (broadcastTarget === 'contacts') return recipientStats.contactsCount;
    return recipientStats.total;
  };

  // Submit Single Message
  const handleSingleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setStatusResult(null);

    if (!isConnected) {
      setStatusResult({
        type: 'error',
        message: 'WhatsApp session is in Standby mode. An active linked session is required to dispatch messages.',
      });
      return;
    }

    const validation = validatePhoneNumber(recipient);
    if (!validation.valid || !validation.normalized) {
      setStatusResult({
        type: 'error',
        message: validation.error || 'Invalid recipient phone number format.',
      });
      return;
    }

    if (!messageText.trim()) {
      setStatusResult({
        type: 'error',
        message: 'Message content cannot be empty.',
      });
      return;
    }

    setIsSending(true);
    try {
      const res = await onSendMessage(validation.normalized, messageText.trim());
      setStatusResult({
        type: 'success',
        message: `Message dispatched successfully to +${validation.normalized}!`,
        details: res?.messageId ? `Message ID: ${res.messageId}` : undefined,
      });
      setMessageText('');
    } catch (err: any) {
      setStatusResult({
        type: 'error',
        message: err.message || 'Failed to dispatch message.',
      });
    } finally {
      setIsSending(false);
    }
  };

  // Submit Broadcast to All
  const handleBroadcastSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setStatusResult(null);

    if (!isConnected) {
      setStatusResult({
        type: 'error',
        message: 'WhatsApp session is in Standby mode. Please link an active WhatsApp account first.',
      });
      return;
    }

    if (!messageText.trim()) {
      setStatusResult({
        type: 'error',
        message: 'Broadcast message content cannot be empty.',
      });
      return;
    }

    const count = getTargetAudienceCount();
    if (count === 0) {
      setStatusResult({
        type: 'error',
        message: 'No audience recipients found yet. Chats will populate automatically as messages are received.',
      });
      return;
    }

    setIsSending(true);
    try {
      let result;
      if (onBroadcastMessage) {
        result = await onBroadcastMessage(messageText.trim(), broadcastTarget);
      } else {
        const res = await apiFetch('/api/admin/messages/broadcast', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            message: messageText.trim(),
            targetType: broadcastTarget,
          }),
        });
        const json = await res.json();
        if (!res.ok || !json.success) {
          throw new Error(json.error || 'Failed to dispatch broadcast');
        }
        result = json.data;
      }

      setStatusResult({
        type: 'success',
        message: `Broadcast successfully sent to ${result?.sent ?? 0} recipient(s)!`,
        details: result?.failed > 0 ? `${result.failed} recipient(s) failed or were unreachable.` : 'All messages delivered without errors.',
        broadcastStats: {
          sent: result?.sent ?? 0,
          failed: result?.failed ?? 0,
          total: result?.total ?? count,
        },
      });
      setMessageText('');
      setConfirmBroadcast(false);
      // Refresh audience stats
      fetchRecipients();
    } catch (err: any) {
      setStatusResult({
        type: 'error',
        message: err.message || 'Failed to dispatch broadcast.',
      });
    } finally {
      setIsSending(false);
    }
  };

  return (
    <div className="space-y-6 max-w-3xl mx-auto">
      {/* Top Header */}
      <div>
        <h2 className="text-xl sm:text-2xl font-extrabold text-white">
          Message Dispatch Center
        </h2>
        <p className="text-xs text-slate-400">
          Send direct single WhatsApp messages or broadcast announcements to all contacts and groups.
        </p>
      </div>

      {/* Sending Identity & Session Status Card */}
      <div className="glass-panel rounded-2xl p-4 sm:p-5 border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center space-x-3.5">
          <div className="w-10 h-10 rounded-xl bg-cyan-500/10 border border-cyan-500/30 text-cyan-400 flex items-center justify-center shrink-0">
            <Smartphone className="w-5 h-5" />
          </div>
          <div>
            <span className="text-[10px] text-slate-400 uppercase tracking-wider font-bold block">
              Sending Identity
            </span>
            <span className="text-base font-extrabold text-white font-mono">
              {connectedNumber ? `+${connectedNumber}` : 'Ready for Connection'}
            </span>
          </div>
        </div>

        {/* Status Badge without any Disconnected/Offline words */}
        <div className="flex items-center space-x-2">
          <span
            className={`px-3 py-1 rounded-full text-xs font-bold border flex items-center space-x-1.5 ${
              isConnected
                ? 'bg-emerald-950/80 border-emerald-500/50 text-emerald-300'
                : 'bg-slate-900 border-cyan-500/30 text-cyan-300'
            }`}
          >
            {isConnected ? (
              <>
                <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                <span>Session Active</span>
              </>
            ) : (
              <>
                <span className="w-2 h-2 rounded-full bg-cyan-400 animate-pulse" />
                <span>Standby / Ready</span>
              </>
            )}
          </span>
        </div>
      </div>

      {/* Mode Switcher Tabs */}
      <div className="grid grid-cols-2 p-1.5 rounded-2xl bg-slate-950 border border-cyan-900/30 gap-1.5">
        <button
          type="button"
          onClick={() => {
            setMode('single');
            setStatusResult(null);
          }}
          className={`py-2.5 px-4 rounded-xl text-xs sm:text-sm font-bold flex items-center justify-center space-x-2 transition-all cursor-pointer ${
            mode === 'single'
              ? 'bg-cyan-500 text-slate-950 shadow-md shadow-cyan-500/20'
              : 'text-slate-400 hover:text-white hover:bg-slate-900/60'
          }`}
        >
          <User className="w-4 h-4" />
          <span>Single Number</span>
        </button>

        <button
          type="button"
          onClick={() => {
            setMode('broadcast');
            setStatusResult(null);
            fetchRecipients();
          }}
          className={`py-2.5 px-4 rounded-xl text-xs sm:text-sm font-bold flex items-center justify-center space-x-2 transition-all cursor-pointer ${
            mode === 'broadcast'
              ? 'bg-gradient-to-r from-cyan-400 to-emerald-400 text-slate-950 shadow-md shadow-cyan-500/20'
              : 'text-slate-400 hover:text-white hover:bg-slate-900/60'
          }`}
        >
          <Users className="w-4 h-4" />
          <span>Broadcast to All</span>
          {recipientStats && recipientStats.total > 0 && (
            <span
              className={`px-1.5 py-0.2 rounded-full text-[10px] font-mono ${
                mode === 'broadcast' ? 'bg-slate-950 text-cyan-300' : 'bg-slate-800 text-slate-300'
              }`}
            >
              {recipientStats.total}
            </span>
          )}
        </button>
      </div>

      {/* Result Status Banner */}
      {statusResult && (
        <div
          className={`p-4 rounded-2xl border text-xs flex items-start space-x-3 transition-all ${
            statusResult.type === 'success'
              ? 'bg-emerald-950/70 border-emerald-500/50 text-emerald-200'
              : 'bg-rose-950/70 border-rose-500/50 text-rose-200'
          }`}
        >
          {statusResult.type === 'success' ? (
            <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
          ) : (
            <AlertCircle className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
          )}
          <div className="space-y-1 flex-1">
            <p className="font-bold text-sm">{statusResult.message}</p>
            {statusResult.details && (
              <p className="text-[11px] font-mono opacity-90">{statusResult.details}</p>
            )}
            {statusResult.broadcastStats && (
              <div className="pt-2 flex items-center gap-4 text-[11px] font-mono">
                <span className="text-emerald-300">
                  ✓ Delivered: {statusResult.broadcastStats.sent}
                </span>
                {statusResult.broadcastStats.failed > 0 && (
                  <span className="text-rose-300">
                    ✕ Failed: {statusResult.broadcastStats.failed}
                  </span>
                )}
                <span className="text-slate-400">
                  Total Target: {statusResult.broadcastStats.total}
                </span>
              </div>
            )}
          </div>
        </div>
      )}

      {/* MODE 1: SINGLE RECIPIENT FORM */}
      {mode === 'single' && (
        <div className="glass-panel-glow rounded-2xl p-6 sm:p-7 border-slate-800 space-y-5">
          <div className="flex items-center space-x-2 text-cyan-400 text-xs font-bold uppercase tracking-wider">
            <User className="w-4 h-4" />
            <span>Direct WhatsApp Message Dispatch</span>
          </div>

          <form onSubmit={handleSingleSubmit} className="space-y-4">
            <div>
              <label
                htmlFor="single-recipient-input"
                className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-1.5"
              >
                Recipient WhatsApp Number
              </label>
              <div className="relative">
                <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-500">
                  <Smartphone className="w-4 h-4" />
                </div>
                <input
                  id="single-recipient-input"
                  type="tel"
                  value={recipient}
                  onChange={(e) => setRecipient(e.target.value)}
                  placeholder="e.g. +923177348529 or 923001234567"
                  required
                  disabled={isSending || !isConnected}
                  className="w-full pl-9 pr-3 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-xs font-mono text-white placeholder-slate-500 focus:outline-none focus:border-cyan-400 disabled:opacity-50"
                />
              </div>
              <p className="text-[11px] text-slate-400 mt-1">
                Enter phone number with international country code (e.g.{' '}
                <code className="text-cyan-300 font-mono">+92300...</code> or{' '}
                <code className="text-cyan-300 font-mono">+1...</code>).
              </p>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label
                  htmlFor="single-message-input"
                  className="block text-xs font-bold text-slate-300 uppercase tracking-wider"
                >
                  Message Text
                </label>
                <span className="text-[10px] text-slate-400 font-mono">
                  {messageText.length} / 4096 characters
                </span>
              </div>
              <textarea
                id="single-message-input"
                value={messageText}
                onChange={(e) => setMessageText(e.target.value)}
                rows={5}
                maxLength={4096}
                placeholder="Type your WhatsApp message here..."
                required
                disabled={isSending || !isConnected}
                className="w-full px-3 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-cyan-400 disabled:opacity-50 font-sans"
              />
            </div>

            <button
              type="submit"
              disabled={isSending || !isConnected || !recipient.trim() || !messageText.trim()}
              className="w-full py-3 px-4 rounded-xl font-bold text-xs sm:text-sm text-slate-950 bg-gradient-to-r from-cyan-400 to-cyan-300 hover:from-cyan-300 hover:to-cyan-200 active:scale-[0.98] transition-all disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center space-x-2 shadow-lg shadow-cyan-500/20 cursor-pointer"
            >
              {isSending ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Dispatching Message...</span>
                </>
              ) : (
                <>
                  <Send className="w-4 h-4" />
                  <span>Send WhatsApp Message</span>
                </>
              )}
            </button>
          </form>

          {/* Security and Policy footer */}
          <div className="pt-4 border-t border-slate-800/80 flex items-center justify-between text-[11px] text-slate-500">
            <span className="flex items-center space-x-1">
              <ShieldCheck className="w-3.5 h-3.5 text-cyan-400" />
              <span>Encrypted WhatsApp Protocol</span>
            </span>
            <span>Recorded in Server Audit Log</span>
          </div>
        </div>
      )}

      {/* MODE 2: BROADCAST TO ALL FORM */}
      {mode === 'broadcast' && (
        <div className="glass-panel-glow rounded-2xl p-6 sm:p-7 border-cyan-500/30 space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="flex items-center space-x-2 text-cyan-300 text-xs font-bold uppercase tracking-wider">
              <Radio className="w-4 h-4 text-cyan-400 animate-pulse" />
              <span>Mass Broadcast Dispatch Engine</span>
            </div>

            <button
              type="button"
              onClick={fetchRecipients}
              disabled={isLoadingRecipients}
              className="inline-flex items-center space-x-1.5 text-xs text-slate-400 hover:text-cyan-400 transition-colors cursor-pointer self-start sm:self-auto"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isLoadingRecipients ? 'animate-spin' : ''}`} />
              <span>Refresh Audience Count</span>
            </button>
          </div>

          {/* Audience Filter Selector */}
          <div className="space-y-2">
            <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider">
              Target Audience
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              {/* All */}
              <button
                type="button"
                onClick={() => setBroadcastTarget('all')}
                className={`p-3 rounded-xl border text-left transition-all cursor-pointer flex flex-col justify-between space-y-1 ${
                  broadcastTarget === 'all'
                    ? 'bg-cyan-950/60 border-cyan-400 text-white shadow-sm shadow-cyan-500/20'
                    : 'bg-slate-950 border-slate-800 text-slate-400 hover:border-slate-700'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold">All Chats & Contacts</span>
                  <Users className="w-4 h-4 text-cyan-400" />
                </div>
                <div className="text-lg font-mono font-extrabold text-cyan-300">
                  {recipientStats?.total ?? 0}
                </div>
                <span className="text-[10px] text-slate-400">Total discovered chats</span>
              </button>

              {/* Only Groups */}
              <button
                type="button"
                onClick={() => setBroadcastTarget('groups')}
                className={`p-3 rounded-xl border text-left transition-all cursor-pointer flex flex-col justify-between space-y-1 ${
                  broadcastTarget === 'groups'
                    ? 'bg-cyan-950/60 border-cyan-400 text-white shadow-sm shadow-cyan-500/20'
                    : 'bg-slate-950 border-slate-800 text-slate-400 hover:border-slate-700'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold">Only Group Chats</span>
                  <MessageSquare className="w-4 h-4 text-emerald-400" />
                </div>
                <div className="text-lg font-mono font-extrabold text-emerald-300">
                  {recipientStats?.groupsCount ?? 0}
                </div>
                <span className="text-[10px] text-slate-400">WhatsApp groups</span>
              </button>

              {/* Only Contacts */}
              <button
                type="button"
                onClick={() => setBroadcastTarget('contacts')}
                className={`p-3 rounded-xl border text-left transition-all cursor-pointer flex flex-col justify-between space-y-1 ${
                  broadcastTarget === 'contacts'
                    ? 'bg-cyan-950/60 border-cyan-400 text-white shadow-sm shadow-cyan-500/20'
                    : 'bg-slate-950 border-slate-800 text-slate-400 hover:border-slate-700'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold">Only Direct DMs</span>
                  <User className="w-4 h-4 text-indigo-400" />
                </div>
                <div className="text-lg font-mono font-extrabold text-indigo-300">
                  {recipientStats?.contactsCount ?? 0}
                </div>
                <span className="text-[10px] text-slate-400">Private direct numbers</span>
              </button>
            </div>
          </div>

          {/* Anti-spam safe notice */}
          <div className="p-3.5 rounded-xl bg-slate-950/90 border border-cyan-900/40 text-xs flex items-start space-x-2.5 text-slate-300">
            <Clock className="w-4 h-4 text-cyan-400 shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              <p className="font-bold text-white">Safe Anti-Ban Rate Limiting</p>
              <p className="text-[11px] text-slate-400 leading-relaxed">
                Messages are dispatched with a built-in 400ms jitter delay between each send to prevent WhatsApp rate-limit restrictions and temporary account flags.
              </p>
            </div>
          </div>

          {/* Form */}
          <form onSubmit={handleBroadcastSubmit} className="space-y-4">
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label
                  htmlFor="broadcast-message-input"
                  className="block text-xs font-bold text-slate-300 uppercase tracking-wider"
                >
                  Broadcast Announcement Message
                </label>
                <span className="text-[10px] text-slate-400 font-mono">
                  {messageText.length} / 4096 characters
                </span>
              </div>
              <textarea
                id="broadcast-message-input"
                value={messageText}
                onChange={(e) => setMessageText(e.target.value)}
                rows={6}
                maxLength={4096}
                placeholder="Type your official broadcast announcement to be dispatched to ALL recipients..."
                required
                disabled={isSending || !isConnected}
                className="w-full px-3 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-cyan-400 disabled:opacity-50 font-sans"
              />
            </div>

            {/* Confirmation Checkbox */}
            <div className="p-3 rounded-xl bg-slate-950/70 border border-slate-800 flex items-center space-x-2.5">
              <input
                id="confirm-broadcast-checkbox"
                type="checkbox"
                checked={confirmBroadcast}
                onChange={(e) => setConfirmBroadcast(e.target.checked)}
                disabled={isSending || !isConnected}
                className="w-4 h-4 rounded border-slate-700 bg-slate-900 text-cyan-500 focus:ring-cyan-400 cursor-pointer"
              />
              <label
                htmlFor="confirm-broadcast-checkbox"
                className="text-xs text-slate-300 cursor-pointer font-medium select-none"
              >
                I confirm sending this broadcast to all{' '}
                <strong className="text-cyan-300 font-mono">
                  {getTargetAudienceCount()} recipient(s)
                </strong>
                .
              </label>
            </div>

            <button
              type="submit"
              disabled={
                isSending ||
                !isConnected ||
                !messageText.trim() ||
                !confirmBroadcast ||
                getTargetAudienceCount() === 0
              }
              className="w-full py-3.5 px-4 rounded-xl font-bold text-xs sm:text-sm text-slate-950 bg-gradient-to-r from-cyan-400 via-teal-300 to-emerald-400 hover:from-cyan-300 hover:to-emerald-300 active:scale-[0.98] transition-all disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center space-x-2 shadow-lg shadow-cyan-500/20 cursor-pointer"
            >
              {isSending ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Broadcasting to {getTargetAudienceCount()} Recipient(s)...</span>
                </>
              ) : (
                <>
                  <Radio className="w-4 h-4" />
                  <span>
                    Send Broadcast to All ({getTargetAudienceCount()} Recipients)
                  </span>
                </>
              )}
            </button>
          </form>

          {/* Footer note */}
          <div className="pt-3 border-t border-slate-800/80 flex items-center justify-between text-[11px] text-slate-500">
            <span className="flex items-center space-x-1">
              <Sparkles className="w-3.5 h-3.5 text-cyan-400" />
              <span>Full WhatsApp Markdown Formatting Supported (*bold*, _italic_)</span>
            </span>
            <span>Logged in Audit Log</span>
          </div>
        </div>
      )}
    </div>
  );
};
