import React, { useState, useEffect, useCallback } from 'react';
import {
  Send,
  Smartphone,
  AlertCircle,
  CheckCircle2,
  Loader2,
  ShieldCheck,
  Users,
  User,
  Radio,
  Clock,
  Sparkles,
  RefreshCw,
  Lock,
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

interface ConnectedRecipient {
  phone?: string;
  jid: string;
  name?: string;
  isGroup: boolean;
  isPrimary?: boolean;
  serverId?: string;
  serverName?: string;
}

interface RecipientStats {
  total: number;
  groupsCount: number;
  contactsCount: number;
  recipients: ConnectedRecipient[];
}

export const MessageCenter: React.FC<MessageCenterProps> = ({
  token,
  connectedNumber,
  isConnected,
  onSendMessage,
  onBroadcastMessage,
}) => {
  // Mode: 'single' (Single Connected User Private Inbox) or 'broadcast' (All Connected Numbers Private Inbox)
  const [mode, setMode] = useState<'single' | 'broadcast'>('single');

  // Single recipient state
  const [recipient, setRecipient] = useState('');

  // Connected numbers audience state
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

  // Fetch connected numbers from Server 1 + all online Cluster Workers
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
      console.warn('[MESSAGE CENTER] Could not fetch connected user sessions:', err);
    } finally {
      setIsLoadingRecipients(false);
    }
  }, [token]);

  useEffect(() => {
    fetchRecipients();
  }, [fetchRecipients]);

  const connectedRecipients = recipientStats?.recipients || [];
  const totalConnectedUsers = recipientStats?.total ?? (isConnected ? 1 : 0);
  const hasAnyActiveSession = isConnected || totalConnectedUsers > 0;

  // Submit Single User Private Inbox Message
  const handleSingleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setStatusResult(null);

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
        message: `Message delivered directly to +${validation.normalized}'s private inbox (Self-DM)!`,
        details: res?.messageId
          ? `Message ID: ${res.messageId} • Sent via user's own session (never from another number)`
          : "Delivered into user's own private Self-DM inbox",
      });
      setMessageText('');
      fetchRecipients();
    } catch (err: any) {
      setStatusResult({
        type: 'error',
        message: err.message || 'Failed to dispatch private inbox message.',
      });
    } finally {
      setIsSending(false);
    }
  };

  // Submit Broadcast to All Connected Numbers (Private Self-DM Inbox)
  const handleBroadcastSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setStatusResult(null);

    if (!messageText.trim()) {
      setStatusResult({
        type: 'error',
        message: 'Broadcast message content cannot be empty.',
      });
      return;
    }

    const count = recipientStats?.total ?? 0;
    if (count === 0 && !isConnected) {
      setStatusResult({
        type: 'error',
        message: 'No connected WhatsApp numbers are currently online to receive the broadcast.',
      });
      return;
    }

    setIsSending(true);
    try {
      let result;
      if (onBroadcastMessage) {
        result = await onBroadcastMessage(messageText.trim(), 'all');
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
            targetType: 'all',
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
        message: `Private inbox broadcast delivered to ${result?.sent ?? 0} connected number(s)!`,
        details:
          result?.failed > 0
            ? `${result.failed} session(s) could not be reached.`
            : "Every connected user received the message inside their own private Self-DM ('You') inbox.",
        broadcastStats: {
          sent: result?.sent ?? 0,
          failed: result?.failed ?? 0,
          total: result?.total ?? count,
        },
      });
      setMessageText('');
      setConfirmBroadcast(false);
      fetchRecipients();
    } catch (err: any) {
      setStatusResult({
        type: 'error',
        message: err.message || 'Failed to dispatch broadcast to connected numbers.',
      });
    } finally {
      setIsSending(false);
    }
  };

  const normalizedTypedPhone = recipient.replace(/\D/g, '');

  return (
    <div className="space-y-6 max-w-3xl mx-auto">
      {/* Top Header */}
      <div>
        <h2 className="text-xl font-extrabold text-slate-950 tracking-tight">
          Private Inbox Message Dispatch
        </h2>
        <p className="text-xs font-medium text-slate-600 mt-0.5">
          Send a message to a single connected user or broadcast to all connected numbers directly inside each user&apos;s own private Self-DM inbox — never sent from another user&apos;s number.
        </p>
      </div>

      {/* Private Self-DM Routing & Connected Numbers Card */}
      <div className="glass-panel rounded-2xl p-4 sm:p-5 border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center space-x-3.5">
          <div className="w-10 h-10 rounded-xl bg-cyan-500/10 border border-cyan-500/30 text-cyan-400 flex items-center justify-center shrink-0">
            <Lock className="w-5 h-5" />
          </div>
          <div>
            <span className="text-[10px] text-cyan-400 uppercase tracking-wider font-bold block">
              Private Self-DM Routing (No Cross-Number Sending)
            </span>
            <span className="text-sm sm:text-base font-extrabold text-white">
              Each user receives messages in their own &ldquo;You&rdquo; Private Inbox
            </span>
            <span className="text-[11px] text-slate-400 block mt-0.5">
              {connectedNumber
                ? `Primary Node: +${connectedNumber} • ${totalConnectedUsers} Connected Number(s) Online`
                : `${totalConnectedUsers} Connected Number(s) Online Across Cluster`}
            </span>
          </div>
        </div>

        {/* Status Badge */}
        <div className="flex items-center space-x-2 shrink-0">
          <span
            className={`px-3 py-1 rounded-full text-xs font-bold border flex items-center space-x-1.5 ${
              hasAnyActiveSession
                ? 'bg-emerald-950/80 border-emerald-500/50 text-emerald-300'
                : 'bg-slate-900 border-cyan-500/30 text-cyan-300'
            }`}
          >
            <span
              className={`w-2 h-2 rounded-full animate-pulse ${
                hasAnyActiveSession ? 'bg-emerald-400' : 'bg-cyan-400'
              }`}
            />
            <span>
              {hasAnyActiveSession
                ? `${totalConnectedUsers} Connected`
                : 'Standby / Ready'}
            </span>
          </span>
        </div>
      </div>

      {/* Mode Switcher Tabs */}
      <div className="exec-glass grid grid-cols-2 p-1.5 rounded-2xl gap-1.5">
        <button
          type="button"
          onClick={() => {
            setMode('single');
            setStatusResult(null);
          }}
          className={`py-2.5 px-4 rounded-xl text-xs sm:text-sm font-bold flex items-center justify-center gap-2 transition-all cursor-pointer ${
            mode === 'single'
              ? 'bg-slate-900 text-white shadow-sm'
              : 'text-slate-700 hover:text-slate-950 hover:bg-slate-100/80'
          }`}
        >
          <User className={`w-4 h-4 ${mode === 'single' ? 'text-blue-400' : 'text-slate-500'}`} />
          <span>Single User (Private Inbox)</span>
        </button>

        <button
          type="button"
          onClick={() => {
            setMode('broadcast');
            setStatusResult(null);
            fetchRecipients();
          }}
          className={`py-2.5 px-4 rounded-xl text-xs sm:text-sm font-bold flex items-center justify-center gap-2 transition-all cursor-pointer ${
            mode === 'broadcast'
              ? 'bg-slate-900 text-white shadow-sm'
              : 'text-slate-700 hover:text-slate-950 hover:bg-slate-100/80'
          }`}
        >
          <Users className={`w-4 h-4 ${mode === 'broadcast' ? 'text-emerald-400' : 'text-slate-500'}`} />
          <span>All Connected Numbers</span>
          <span
            className={`px-2 py-0.5 rounded-md text-[10px] font-mono font-bold tabular-nums ${
              mode === 'broadcast' ? 'bg-white/15 text-white' : 'bg-slate-200/80 text-slate-700'
            }`}
          >
            {recipientStats?.total ?? 0}
          </span>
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
                  ✓ Delivered to Private Inbox: {statusResult.broadcastStats.sent}
                </span>
                {statusResult.broadcastStats.failed > 0 && (
                  <span className="text-rose-300">
                    ✕ Failed: {statusResult.broadcastStats.failed}
                  </span>
                )}
                <span className="text-slate-400">
                  Total Connected Target: {statusResult.broadcastStats.total}
                </span>
              </div>
            )}
          </div>
        </div>
      )}

      {/* MODE 1: SINGLE CONNECTED USER PRIVATE INBOX FORM */}
      {mode === 'single' && (
        <div className="glass-panel-glow rounded-2xl p-6 sm:p-7 border-slate-800 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="flex items-center space-x-2 text-cyan-400 text-xs font-bold uppercase tracking-wider">
              <User className="w-4 h-4" />
              <span>Single Connected User (Private Self-DM Inbox)</span>
            </div>

            <button
              type="button"
              onClick={fetchRecipients}
              disabled={isLoadingRecipients}
              className="inline-flex items-center space-x-1.5 text-xs text-slate-400 hover:text-cyan-400 transition-colors cursor-pointer self-start sm:self-auto"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isLoadingRecipients ? 'animate-spin' : ''}`} />
              <span>Refresh Connected Numbers ({connectedRecipients.length})</span>
            </button>
          </div>

          {/* Quick-Select Connected Numbers Pills */}
          <div className="space-y-2">
            <span className="block text-[11px] font-bold text-slate-300 uppercase tracking-wider">
              Quick-Select Connected User
            </span>
            {connectedRecipients.length > 0 ? (
              <div className="flex flex-wrap gap-2 max-h-36 overflow-y-auto p-2.5 rounded-xl bg-slate-950/80 border border-slate-800">
                {connectedRecipients.map((item) => {
                  const cleanPhone = (item.phone || item.jid.split('@')[0]).replace(/\D/g, '');
                  const isSelected = normalizedTypedPhone === cleanPhone;
                  return (
                    <button
                      key={cleanPhone}
                      type="button"
                      onClick={() => setRecipient(`+${cleanPhone}`)}
                      className={`px-3 py-1.5 rounded-xl text-xs font-mono font-bold border transition-all flex items-center gap-1.5 cursor-pointer ${
                        isSelected
                          ? 'bg-cyan-500/20 border-cyan-400 text-cyan-200 shadow-xs'
                          : 'bg-slate-900/90 border-slate-800 text-slate-300 hover:border-cyan-500/40 hover:text-white'
                      }`}
                    >
                      <span className="w-2 h-2 rounded-full bg-emerald-400 shrink-0" />
                      <span>+{cleanPhone}</span>
                      {item.serverName && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-800 text-slate-400 font-sans">
                          {item.serverName}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="p-3 rounded-xl bg-slate-950/70 border border-slate-800 text-xs text-slate-400">
                No active connected sessions detected right now. Once a user pairs their number, it will appear here for instant private inbox delivery.
              </div>
            )}
          </div>

          <form onSubmit={handleSingleSubmit} className="space-y-4">
            <div>
              <label
                htmlFor="single-recipient-input"
                className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-1.5"
              >
                Connected User WhatsApp Number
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
                  placeholder="Select above or enter connected number (e.g. +923001234567)"
                  required
                  disabled={isSending}
                  className="w-full pl-9 pr-3 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-xs font-mono text-white placeholder-slate-500 focus:outline-none focus:border-cyan-400 disabled:opacity-50"
                />
              </div>
              <p className="text-[11px] text-slate-400 mt-1">
                The message will be delivered inside this user&apos;s own private WhatsApp inbox (&ldquo;You&rdquo; / Message Yourself) using their own connected session — never from another number.
              </p>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label
                  htmlFor="single-message-input"
                  className="block text-xs font-bold text-slate-300 uppercase tracking-wider"
                >
                  Private Inbox Message Text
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
                placeholder="Type the message to deliver to this connected user's private inbox..."
                required
                disabled={isSending}
                className="w-full px-3 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-cyan-400 disabled:opacity-50 font-sans"
              />
            </div>

            <button
              type="submit"
              disabled={isSending || !recipient.trim() || !messageText.trim()}
              className="exec-sapphire-btn w-full py-3.5 px-4 rounded-2xl font-bold text-xs sm:text-sm disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2 cursor-pointer"
            >
              {isSending ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Delivering to User&apos;s Private Inbox...</span>
                </>
              ) : (
                <>
                  <Send className="w-4 h-4" />
                  <span>Send to User&apos;s Private Inbox (Self-DM)</span>
                </>
              )}
            </button>
          </form>

          {/* Security and Policy footer */}
          <div className="pt-4 border-t border-slate-800/80 flex items-center justify-between text-[11px] text-slate-500">
            <span className="flex items-center space-x-1">
              <ShieldCheck className="w-3.5 h-3.5 text-cyan-400" />
              <span>100% Self-Session Delivery • Never Sent From Another Number</span>
            </span>
            <span>Recorded in Server Audit Log</span>
          </div>
        </div>
      )}

      {/* MODE 2: BROADCAST TO ALL CONNECTED NUMBERS (PRIVATE INBOX) */}
      {mode === 'broadcast' && (
        <div className="glass-panel-glow rounded-2xl p-6 sm:p-7 border-cyan-500/30 space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="flex items-center space-x-2 text-cyan-300 text-xs font-bold uppercase tracking-wider">
              <Radio className="w-4 h-4 text-cyan-400 animate-pulse" />
              <span>Broadcast to All Connected Numbers (Private Inbox)</span>
            </div>

            <button
              type="button"
              onClick={fetchRecipients}
              disabled={isLoadingRecipients}
              className="inline-flex items-center space-x-1.5 text-xs text-slate-400 hover:text-cyan-400 transition-colors cursor-pointer self-start sm:self-auto"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isLoadingRecipients ? 'animate-spin' : ''}`} />
              <span>Refresh Connected Numbers</span>
            </button>
          </div>

          {/* Connected Numbers Summary Card */}
          <div className="p-4 rounded-xl bg-slate-950 border border-cyan-500/30 space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <span className="text-xs font-bold text-white block">
                  All Active Connected WhatsApp Numbers
                </span>
                <span className="text-[11px] text-slate-400">
                  Each connected number receives the broadcast in their own private Self-DM (&ldquo;You&rdquo;) inbox via their own session.
                </span>
              </div>
              <div className="text-2xl font-mono font-extrabold text-cyan-300 tabular-nums">
                {recipientStats?.total ?? 0}
              </div>
            </div>

            {connectedRecipients.length > 0 && (
              <div className="flex flex-wrap gap-1.5 pt-2 border-t border-slate-800/80 max-h-28 overflow-y-auto">
                {connectedRecipients.map((item) => {
                  const cleanPhone = (item.phone || item.jid.split('@')[0]).replace(/\D/g, '');
                  return (
                    <span
                      key={cleanPhone}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-800 text-[11px] font-mono text-emerald-300"
                    >
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                      <span>+{cleanPhone}</span>
                    </span>
                  );
                })}
              </div>
            )}
          </div>

          {/* Safe Private Self-DM Delivery Notice */}
          <div className="p-3.5 rounded-xl bg-slate-950/90 border border-cyan-900/40 text-xs flex items-start space-x-2.5 text-slate-300">
            <Clock className="w-4 h-4 text-cyan-400 shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              <p className="font-bold text-white">Zero Cross-Number Leaks & Anti-Ban Pacing</p>
              <p className="text-[11px] text-slate-400 leading-relaxed">
                Every message is dispatched exclusively through each user&apos;s own authenticated WhatsApp socket directly into their private inbox, with safe pacing across Server 1 and all cluster workers.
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
                  Broadcast Message for All Connected Numbers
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
                placeholder="Type your announcement to deliver into the private inbox of ALL connected numbers..."
                required
                disabled={isSending}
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
                disabled={isSending}
                className="w-4 h-4 rounded border-slate-700 bg-slate-900 text-cyan-500 focus:ring-cyan-400 cursor-pointer"
              />
              <label
                htmlFor="confirm-broadcast-checkbox"
                className="text-xs text-slate-300 cursor-pointer font-medium select-none"
              >
                I confirm sending this message to the private inbox of all{' '}
                <strong className="text-cyan-300 font-mono">
                  {recipientStats?.total ?? 0} connected number(s)
                </strong>
                .
              </label>
            </div>

            <button
              type="submit"
              disabled={
                isSending ||
                !messageText.trim() ||
                !confirmBroadcast ||
                (recipientStats?.total ?? 0) === 0
              }
              className="exec-emerald-btn w-full py-3.5 px-4 rounded-2xl font-bold text-xs sm:text-sm disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2 cursor-pointer"
            >
              {isSending ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>
                    Delivering to {recipientStats?.total ?? 0} Connected Private Inbox(es)...
                  </span>
                </>
              ) : (
                <>
                  <Radio className="w-4 h-4" />
                  <span>
                    Send to All Connected Numbers ({recipientStats?.total ?? 0} Private Inboxes)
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
