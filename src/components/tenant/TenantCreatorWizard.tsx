import React, { useState, useRef } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Bot,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Image as ImageIcon,
  KeyRound,
  LayoutDashboard,
  Link2,
  Loader2,
  Lock,
  Mail,
  MessageSquare,
  Phone,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  User,
  Wand2,
} from 'lucide-react';
import { apiFetch } from '../../config/backendUrl';

export const TENANT_AUTH_TOKEN_KEY = 'ali_md_tenant_token';

interface TenantCreatorWizardProps {
  token: string | null;
  onAuthSuccess: (token: string, bundle: any) => void;
  onWizardCompleted: (bundle: any) => void;
  onOpenDashboard: () => void;
  onOpenPublicPair: (slug: string) => void;
  onBackToMainPortal: () => void;
  initialBundle?: any;
  initialAuthTab?: 'signup' | 'login';
}

export const TenantCreatorWizard: React.FC<TenantCreatorWizardProps> = ({
  token,
  onAuthSuccess,
  onWizardCompleted,
  onOpenDashboard,
  onOpenPublicPair,
  onBackToMainPortal,
  initialBundle,
  initialAuthTab = 'signup',
}) => {
  // Auth state
  const [authTab, setAuthTab] = useState<'signup' | 'login' | 'forgot'>(initialAuthTab);
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [resetCode, setResetCode] = useState('');
  const [demoResetCodeHint, setDemoResetCodeHint] = useState<string | null>(null);
  const [resetStage, setResetStage] = useState<'request' | 'confirm'>('request');
  const [authLoading, setAuthLoading] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authSuccessMsg, setAuthSuccessMsg] = useState<string | null>(null);

  // 5-Step Wizard state
  const [wizardStep, setWizardStep] = useState<1 | 2 | 3 | 4 | 5>(1);
  const [botName, setBotName] = useState<string>(
    initialBundle?.botConfig?.bot_name || ''
  );
  const [ownerName, setOwnerName] = useState<string>(
    initialBundle?.botConfig?.owner_name || initialBundle?.user?.username || ''
  );
  const [description, setDescription] = useState<string>(
    initialBundle?.botConfig?.description ||
      'Enterprise multi-device WhatsApp automation assistant.'
  );
  const [customSlug, setCustomSlug] = useState<string>(
    initialBundle?.botConfig?.custom_slug || initialBundle?.user?.username || ''
  );
  const [whatsappNumber, setWhatsappNumber] = useState<string>(
    initialBundle?.botConfig?.whatsapp_number || ''
  );
  const [connectionMode, setConnectionMode] = useState<string>(
    initialBundle?.botConfig?.connection_mode || 'companion_pairing'
  );
  const [logoUrl, setLogoUrl] = useState<string>(
    initialBundle?.botConfig?.logo_url || ''
  );
  const [channelUrl, setChannelUrl] = useState<string>(
    initialBundle?.botConfig?.channel_url || ''
  );
  const [channelPreview, setChannelPreview] = useState<{
    valid: boolean;
    normalizedUrl: string;
    inviteCode: string;
    name: string;
    jid: string;
    subscribers?: number;
  } | null>(
    initialBundle?.botConfig?.channel_url
      ? {
          valid: true,
          normalizedUrl: initialBundle.botConfig.channel_url,
          inviteCode: initialBundle.botConfig.channel_invite_code || '',
          name: initialBundle.botConfig.channel_name || 'Verified WhatsApp Channel',
          jid: initialBundle.botConfig.channel_jid || '',
        }
      : null
  );
  const [isEditingChannel, setIsEditingChannel] = useState<boolean>(
    !initialBundle?.botConfig?.channel_url
  );
  const [validatingChannel, setValidatingChannel] = useState(false);
  const [wizardError, setWizardError] = useState<string | null>(null);
  const [showConfirmModal, setShowConfirmModal] = useState(false);
  const [isCreatingBot, setIsCreatingBot] = useState(false);
  const [createdLinks, setCreatedLinks] = useState<{
    publicPairPath: string;
    dashboardPath: string;
    slug: string;
  } | null>(null);
  const [copiedKey, setCopiedKey] = useState<'pair' | 'dash' | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const sanitizeSlugDraft = (val: string) =>
    val
      .toLowerCase()
      .replace(/[^a-z0-9_-]/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 32);

  // Auth Submit Handlers
  const handleSignup = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setAuthSuccessMsg(null);
    setAuthLoading(true);
    try {
      const res = await apiFetch('/api/tenants/auth/signup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: username.trim(),
          email: email.trim(),
          password,
          confirmPassword,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        throw new Error(json.message || 'Sign up failed.');
      }
      const newToken = json.data.token;
      const bundle = json.data.bundle;
      setBotName(bundle?.botConfig?.bot_name || `${username.trim().toUpperCase()} MD`);
      setOwnerName(bundle?.botConfig?.owner_name || username.trim());
      setCustomSlug(bundle?.botConfig?.custom_slug || sanitizeSlugDraft(username.trim()));
      onAuthSuccess(newToken, bundle);
    } catch (err: any) {
      setAuthError(err?.message || 'Sign up failed.');
    } finally {
      setAuthLoading(false);
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setAuthSuccessMsg(null);
    setAuthLoading(true);
    try {
      const res = await apiFetch('/api/tenants/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          identifier: identifier.trim(),
          password,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        throw new Error(json.message || 'Login failed.');
      }
      const newToken = json.data.token;
      const bundle = json.data.bundle;
      if (bundle?.botConfig) {
        setBotName(bundle.botConfig.bot_name || '');
        setOwnerName(bundle.botConfig.owner_name || '');
        setDescription(bundle.botConfig.description || '');
        setCustomSlug(bundle.botConfig.custom_slug || '');
        setWhatsappNumber(bundle.botConfig.whatsapp_number || '');
        setLogoUrl(bundle.botConfig.logo_url || '');
        setChannelUrl(bundle.botConfig.channel_url || '');
      }
      onAuthSuccess(newToken, bundle);
    } catch (err: any) {
      setAuthError(err?.message || 'Login failed.');
    } finally {
      setAuthLoading(false);
    }
  };

  const handleForgotPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setAuthSuccessMsg(null);
    setAuthLoading(true);
    try {
      if (resetStage === 'request') {
        const res = await apiFetch('/api/tenants/auth/forgot-password', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: email.trim() }),
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok || !json.success) {
          throw new Error(json.message || 'Unable to generate reset code.');
        }
        setResetStage('confirm');
        if (json.data?.verificationCode) {
          setDemoResetCodeHint(json.data.verificationCode);
          setResetCode(json.data.verificationCode);
        }
        setAuthSuccessMsg('Verification code generated. Enter it below with your new password.');
      } else {
        const res = await apiFetch('/api/tenants/auth/reset-password', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            email: email.trim(),
            code: resetCode.trim(),
            newPassword: password,
            confirmPassword,
          }),
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok || !json.success) {
          throw new Error(json.message || 'Password reset failed.');
        }
        setAuthSuccessMsg('Password updated! You can now log in.');
        setAuthTab('login');
        setIdentifier(email.trim());
        setResetStage('request');
      }
    } catch (err: any) {
      setAuthError(err?.message || 'Password reset error.');
    } finally {
      setAuthLoading(false);
    }
  };

  // Logo File Upload (PNG, JPG, JPEG, WEBP <= 5MB)
  const handleLogoFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setWizardError(null);
    const file = e.target.files?.[0];
    if (!file) return;
    const allowedMime = ['image/png', 'image/jpeg', 'image/jpg', 'image/webp'];
    if (!allowedMime.includes(file.type.toLowerCase())) {
      setWizardError('Unsupported image format. Please upload PNG, JPG, JPEG, or WEBP.');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setWizardError('Logo image must be 5 MB or smaller.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setLogoUrl(reader.result);
      }
    };
    reader.readAsDataURL(file);
  };

  // Channel Validation
  const handleValidateChannel = async () => {
    setWizardError(null);
    if (!channelUrl.trim()) {
      setChannelPreview(null);
      return;
    }
    setValidatingChannel(true);
    try {
      const res = await apiFetch('/api/tenants/validate-channel', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ channelUrl: channelUrl.trim() }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        throw new Error(json.message || 'Invalid WhatsApp Channel URL.');
      }
      setChannelPreview(json.data);
      setChannelUrl(json.data.normalizedUrl);
      setIsEditingChannel(false);
    } catch (err: any) {
      setWizardError(err?.message || 'Could not validate WhatsApp Channel link.');
    } finally {
      setValidatingChannel(false);
    }
  };

  // Step Navigation Validation
  const handleNextStep = () => {
    setWizardError(null);
    if (wizardStep === 1) {
      if (botName.trim().length < 2) {
        setWizardError('Please enter a custom Bot Name (at least 2 characters).');
        return;
      }
      if (ownerName.trim().length < 2) {
        setWizardError('Please enter the Owner Name (at least 2 characters).');
        return;
      }
      const slug = sanitizeSlugDraft(customSlug || username || botName);
      if (slug.length < 3) {
        setWizardError('Custom slug must be at least 3 characters (letters, numbers, hyphens).');
        return;
      }
      setCustomSlug(slug);
      setWizardStep(2);
      return;
    }

    if (wizardStep === 2) {
      const digits = whatsappNumber.replace(/[^\d]/g, '');
      if (digits.length < 8 || digits.length > 15) {
        setWizardError(
          'Enter a valid owner WhatsApp number including country code (8–15 digits, e.g. 923001234567).'
        );
        return;
      }
      setWhatsappNumber(digits);
      setWizardStep(3);
      return;
    }

    if (wizardStep === 3) {
      setWizardStep(4);
      return;
    }

    if (wizardStep === 4) {
      if (channelUrl.trim() && !channelPreview?.valid) {
        const match = channelUrl
          .trim()
          .match(/^(?:https?:\/\/)?(?:www\.)?whatsapp\.com\/channel\/([A-Za-z0-9_-]{10,64})/i);
        if (!match) {
          setWizardError(
            'Enter a valid WhatsApp Channel URL (https://whatsapp.com/channel/...) or leave blank.'
          );
          return;
        }
      }
      setWizardStep(5);
      return;
    }
  };

  // Final Create Bot submission
  const handleConfirmCreateBot = async () => {
    if (!token) return;
    setWizardError(null);
    setIsCreatingBot(true);
    try {
      const res = await apiFetch('/api/tenants/wizard/complete', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          botName: botName.trim(),
          ownerName: ownerName.trim(),
          description: description.trim(),
          customSlug: sanitizeSlugDraft(customSlug),
          whatsappNumber: whatsappNumber.replace(/[^\d]/g, ''),
          connectionMode,
          logoUrl,
          channelUrl: channelUrl.trim(),
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        throw new Error(json.message || 'Could not save bot configuration.');
      }
      setShowConfirmModal(false);
      const bundle = json.data.bundle;
      const slug = bundle?.botConfig?.custom_slug || sanitizeSlugDraft(customSlug);
      setCreatedLinks({
        publicPairPath: json.data.links?.publicPairPath || `/pair/${slug}`,
        dashboardPath: json.data.links?.dashboardPath || '/dashboard',
        slug,
      });
      onWizardCompleted(bundle);
    } catch (err: any) {
      setShowConfirmModal(false);
      setWizardError(err?.message || 'Failed to finalize bot configuration.');
    } finally {
      setIsCreatingBot(false);
    }
  };

  const originUrl =
    typeof window !== 'undefined' ? window.location.origin : 'https://yourdomain.com';

  return (
    <div className="min-h-screen bg-[#090A0F] text-slate-100 flex flex-col justify-between selection:bg-emerald-500 selection:text-slate-950">
      {/* Ambient Radial Backdrop */}
      <div
        className="fixed inset-0 pointer-events-none z-0"
        style={{
          background:
            'radial-gradient(circle at 20% 10%, rgba(16, 185, 129, 0.11), transparent 45%), radial-gradient(circle at 80% 85%, rgba(99, 102, 241, 0.1), transparent 45%)',
        }}
      />

      {/* Top Header */}
      <header className="sticky top-0 z-30 border-b border-white/10 bg-[#090A0F]/85 backdrop-blur-md">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-emerald-400 to-cyan-500 flex items-center justify-center text-slate-950 font-black shadow-md">
              <Bot className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="font-extrabold text-sm sm:text-base tracking-tight text-white">
                  BOTMD STUDIO
                </span>
                <span className="px-2 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-500/35 text-emerald-300 font-mono text-[10px] font-bold">
                  MULTI-TENANT CLOUD
                </span>
              </div>
              <p className="text-[11px] text-slate-400 hidden sm:block">
                Create &amp; host your own personalized WhatsApp Bot instance
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {token && (
              <button
                type="button"
                onClick={onOpenDashboard}
                className="px-3.5 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-bold text-slate-200 inline-flex items-center gap-1.5 cursor-pointer transition"
              >
                <LayoutDashboard className="w-3.5 h-3.5 text-emerald-400" />
                <span>My Dashboard</span>
              </button>
            )}
            <button
              type="button"
              onClick={onBackToMainPortal}
              className="px-3 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-semibold text-slate-300 inline-flex items-center gap-1.5 cursor-pointer transition"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Main Pairing Hub</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="relative z-10 flex-1 max-w-3xl w-full mx-auto px-4 sm:px-6 py-8 sm:py-12">
        {!token ? (
          /* ================= AUTHENTICATION SCREEN ================= */
          <div className="space-y-6">
            <div className="text-center space-y-2">
              <div className="inline-flex items-center gap-2 px-3 py-1 rounded-md bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-xs font-mono font-semibold">
                <Sparkles className="w-3.5 h-3.5" />
                <span>WHATSAPP BOT CREATOR PLATFORM</span>
              </div>
              <h1 className="text-2xl sm:text-4xl font-extrabold tracking-tight text-white">
                Launch Your Own WhatsApp Bot
              </h1>
              <p className="text-sm text-slate-400 max-w-lg mx-auto">
                Register an account to configure your custom bot branding, logo, WhatsApp channel,
                public pairing link, and private management dashboard.
              </p>
            </div>

            <div className="rounded-2xl bg-[#11131C]/95 border border-white/10 p-6 sm:p-8 shadow-2xl space-y-6">
              {/* Tabs */}
              <div className="grid grid-cols-2 gap-2 p-1 rounded-xl bg-[#090A0F] border border-white/10">
                <button
                  type="button"
                  onClick={() => {
                    setAuthTab('signup');
                    setAuthError(null);
                    setAuthSuccessMsg(null);
                  }}
                  className={`py-2.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                    authTab === 'signup'
                      ? 'bg-emerald-500 text-slate-950 shadow'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  Create Account
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAuthTab('login');
                    setAuthError(null);
                    setAuthSuccessMsg(null);
                  }}
                  className={`py-2.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                    authTab === 'login' || authTab === 'forgot'
                      ? 'bg-emerald-500 text-slate-950 shadow'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  Login to Account
                </button>
              </div>

              {authError && (
                <div className="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs flex items-start gap-2.5">
                  <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                  <span>{authError}</span>
                </div>
              )}

              {authSuccessMsg && (
                <div className="p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-xs flex items-start gap-2.5">
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                  <div>
                    <div>{authSuccessMsg}</div>
                    {demoResetCodeHint && (
                      <div className="mt-1 font-mono font-bold text-emerald-200">
                        Verification Code: {demoResetCodeHint}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {authTab === 'signup' && (
                <form onSubmit={handleSignup} className="space-y-4">
                  <div className="space-y-1.5">
                    <label className="block text-xs font-semibold uppercase tracking-wider text-slate-300">
                      Username (@handle)
                    </label>
                    <div className="relative">
                      <User className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        required
                        value={username}
                        onChange={(e) =>
                          setUsername(e.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, ''))
                        }
                        placeholder="e.g. alimd"
                        className="w-full pl-10 pr-4 py-3 rounded-xl bg-[#090A0F] border border-white/15 focus:border-emerald-500 focus:outline-none text-sm font-mono text-white"
                      />
                    </div>
                    <p className="text-[11px] text-slate-500">
                      Your public pairing page will be at{' '}
                      <code className="text-emerald-400 font-mono">
                        /pair/{username || 'username'}
                      </code>
                    </p>
                  </div>

                  <div className="space-y-1.5">
                    <label className="block text-xs font-semibold uppercase tracking-wider text-slate-300">
                      Email Address
                    </label>
                    <div className="relative">
                      <Mail className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                      <input
                        type="email"
                        required
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="you@example.com"
                        className="w-full pl-10 pr-4 py-3 rounded-xl bg-[#090A0F] border border-white/15 focus:border-emerald-500 focus:outline-none text-sm text-white"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="space-y-1.5">
                      <label className="block text-xs font-semibold uppercase tracking-wider text-slate-300">
                        Password
                      </label>
                      <div className="relative">
                        <Lock className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                        <input
                          type="password"
                          required
                          minLength={6}
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          placeholder="Min. 6 characters"
                          className="w-full pl-10 pr-4 py-3 rounded-xl bg-[#090A0F] border border-white/15 focus:border-emerald-500 focus:outline-none text-sm text-white"
                        />
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <label className="block text-xs font-semibold uppercase tracking-wider text-slate-300">
                        Confirm Password
                      </label>
                      <div className="relative">
                        <Lock className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                        <input
                          type="password"
                          required
                          minLength={6}
                          value={confirmPassword}
                          onChange={(e) => setConfirmPassword(e.target.value)}
                          placeholder="Re-enter password"
                          className="w-full pl-10 pr-4 py-3 rounded-xl bg-[#090A0F] border border-white/15 focus:border-emerald-500 focus:outline-none text-sm text-white"
                        />
                      </div>
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={authLoading}
                    className="w-full py-3.5 px-5 rounded-xl bg-gradient-to-r from-emerald-500 to-cyan-500 hover:from-emerald-400 hover:to-cyan-400 text-slate-950 font-extrabold text-sm flex items-center justify-center gap-2 transition shadow-lg shadow-emerald-500/20 disabled:opacity-50 cursor-pointer"
                  >
                    {authLoading ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>Creating Account...</span>
                      </>
                    ) : (
                      <>
                        <span>Create Account &amp; Start Setup Wizard</span>
                        <ArrowRight className="w-4 h-4" />
                      </>
                    )}
                  </button>
                </form>
              )}

              {authTab === 'login' && (
                <form onSubmit={handleLogin} className="space-y-4">
                  <div className="space-y-1.5">
                    <label className="block text-xs font-semibold uppercase tracking-wider text-slate-300">
                      Email or Username
                    </label>
                    <div className="relative">
                      <User className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        required
                        value={identifier}
                        onChange={(e) => setIdentifier(e.target.value)}
                        placeholder="you@example.com or @username"
                        className="w-full pl-10 pr-4 py-3 rounded-xl bg-[#090A0F] border border-white/15 focus:border-emerald-500 focus:outline-none text-sm text-white"
                      />
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <label className="block text-xs font-semibold uppercase tracking-wider text-slate-300">
                        Password
                      </label>
                      <button
                        type="button"
                        onClick={() => {
                          setAuthTab('forgot');
                          setAuthError(null);
                          setAuthSuccessMsg(null);
                        }}
                        className="text-xs text-emerald-400 hover:underline cursor-pointer"
                      >
                        Forgot password?
                      </button>
                    </div>
                    <div className="relative">
                      <Lock className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                      <input
                        type="password"
                        required
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="Enter your password"
                        className="w-full pl-10 pr-4 py-3 rounded-xl bg-[#090A0F] border border-white/15 focus:border-emerald-500 focus:outline-none text-sm text-white"
                      />
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={authLoading}
                    className="w-full py-3.5 px-5 rounded-xl bg-gradient-to-r from-emerald-500 to-cyan-500 hover:from-emerald-400 hover:to-cyan-400 text-slate-950 font-extrabold text-sm flex items-center justify-center gap-2 transition shadow-lg shadow-emerald-500/20 disabled:opacity-50 cursor-pointer"
                  >
                    {authLoading ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>Signing In...</span>
                      </>
                    ) : (
                      <>
                        <span>Login to Bot Studio</span>
                        <ArrowRight className="w-4 h-4" />
                      </>
                    )}
                  </button>
                </form>
              )}

              {authTab === 'forgot' && (
                <form onSubmit={handleForgotPassword} className="space-y-4">
                  <div className="space-y-1.5">
                    <label className="block text-xs font-semibold uppercase tracking-wider text-slate-300">
                      Registered Email Address
                    </label>
                    <input
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="you@example.com"
                      className="w-full px-4 py-3 rounded-xl bg-[#090A0F] border border-white/15 focus:border-emerald-500 focus:outline-none text-sm text-white"
                    />
                  </div>

                  {resetStage === 'confirm' && (
                    <>
                      <div className="space-y-1.5">
                        <label className="block text-xs font-semibold uppercase tracking-wider text-slate-300">
                          6-Digit Verification Code
                        </label>
                        <input
                          type="text"
                          required
                          value={resetCode}
                          onChange={(e) => setResetCode(e.target.value)}
                          placeholder="123456"
                          className="w-full px-4 py-3 rounded-xl bg-[#090A0F] border border-white/15 focus:border-emerald-500 focus:outline-none text-sm font-mono text-white"
                        />
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div className="space-y-1.5">
                          <label className="block text-xs font-semibold uppercase tracking-wider text-slate-300">
                            New Password
                          </label>
                          <input
                            type="password"
                            required
                            value={password}
                            onChange={(e) => setPassword(e.target.value)}
                            placeholder="Min. 6 characters"
                            className="w-full px-4 py-3 rounded-xl bg-[#090A0F] border border-white/15 focus:border-emerald-500 focus:outline-none text-sm text-white"
                          />
                        </div>
                        <div className="space-y-1.5">
                          <label className="block text-xs font-semibold uppercase tracking-wider text-slate-300">
                            Confirm New Password
                          </label>
                          <input
                            type="password"
                            required
                            value={confirmPassword}
                            onChange={(e) => setConfirmPassword(e.target.value)}
                            placeholder="Re-enter password"
                            className="w-full px-4 py-3 rounded-xl bg-[#090A0F] border border-white/15 focus:border-emerald-500 focus:outline-none text-sm text-white"
                          />
                        </div>
                      </div>
                    </>
                  )}

                  <div className="flex items-center justify-between gap-3 pt-2">
                    <button
                      type="button"
                      onClick={() => {
                        setAuthTab('login');
                        setResetStage('request');
                      }}
                      className="px-4 py-2.5 rounded-xl bg-white/5 hover:bg-white/10 text-xs font-semibold text-slate-300 cursor-pointer"
                    >
                      Back to Login
                    </button>
                    <button
                      type="submit"
                      disabled={authLoading}
                      className="px-5 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-extrabold text-xs cursor-pointer"
                    >
                      {resetStage === 'request' ? 'Send Reset Code' : 'Reset Password'}
                    </button>
                  </div>
                </form>
              )}
            </div>
          </div>
        ) : createdLinks ? (
          /* ================= TWO PERSONALIZED LINKS SUCCESS SCREEN ================= */
          <div className="rounded-2xl bg-[#11131C]/95 border border-emerald-500/35 p-6 sm:p-8 shadow-2xl space-y-6 animate-fadeIn">
            <div className="text-center space-y-2">
              <div className="w-14 h-14 rounded-2xl bg-emerald-500/15 border border-emerald-500/40 flex items-center justify-center mx-auto text-emerald-400">
                <CheckCircle2 className="w-8 h-8" />
              </div>
              <h1 className="text-2xl sm:text-3xl font-extrabold text-white tracking-tight">
                Your Bot Platform Is Live!
              </h1>
              <p className="text-sm text-slate-400 max-w-md mx-auto">
                <span className="text-white font-semibold">{botName}</span> has been provisioned with
                isolated multi-tenant settings. Save your two personalized links below:
              </p>
            </div>

            <div className="grid grid-cols-1 gap-4">
              {/* LINK 1: PUBLIC PAIRING WEBSITE */}
              <div className="rounded-2xl bg-[#090A0F] border border-white/10 p-5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="px-2.5 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-500/35 text-emerald-300 font-mono text-[10px] font-bold">
                      LINK 1 • PUBLIC PAIRING WEBSITE
                    </span>
                  </div>
                  <span className="text-[11px] text-slate-400">Share with your users</span>
                </div>
                <div className="text-sm sm:text-base font-mono font-bold text-emerald-400 break-all">
                  {originUrl}
                  {createdLinks.publicPairPath}
                </div>
                <p className="text-xs text-slate-400">
                  Your branded public page where visitors can view your custom bot name, logo,
                  theme, and connect their WhatsApp account.
                </p>
                <div className="flex flex-wrap items-center gap-2.5 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard.writeText(`${originUrl}${createdLinks.publicPairPath}`);
                      setCopiedKey('pair');
                      setTimeout(() => setCopiedKey(null), 2000);
                    }}
                    className="px-4 py-2 rounded-xl bg-white/10 hover:bg-white/15 border border-white/10 text-xs font-bold text-white inline-flex items-center gap-1.5 cursor-pointer transition"
                  >
                    {copiedKey === 'pair' ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-400" />
                        <span>Copied Pairing URL</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        <span>Copy Pairing URL</span>
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenPublicPair(createdLinks.slug)}
                    className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer transition"
                  >
                    <span>Open Public Pairing Site</span>
                    <ExternalLink className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {/* LINK 2: PRIVATE ADMIN PANEL */}
              <div className="rounded-2xl bg-[#090A0F] border border-white/10 p-5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="px-2.5 py-0.5 rounded-md bg-cyan-500/15 border border-cyan-500/35 text-cyan-300 font-mono text-[10px] font-bold">
                    LINK 2 • PRIVATE ADMIN DASHBOARD
                  </span>
                  <span className="text-[11px] text-slate-400">Owner access only</span>
                </div>
                <div className="text-sm sm:text-base font-mono font-bold text-cyan-400 break-all">
                  {originUrl}
                  {createdLinks.dashboardPath}
                </div>
                <p className="text-xs text-slate-400">
                  Your private control center to customize your pairing website theme, manage
                  connections, update your WhatsApp channel, and edit bot settings.
                </p>
                <div className="flex flex-wrap items-center gap-2.5 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard.writeText(`${originUrl}${createdLinks.dashboardPath}`);
                      setCopiedKey('dash');
                      setTimeout(() => setCopiedKey(null), 2000);
                    }}
                    className="px-4 py-2 rounded-xl bg-white/10 hover:bg-white/15 border border-white/10 text-xs font-bold text-white inline-flex items-center gap-1.5 cursor-pointer transition"
                  >
                    {copiedKey === 'dash' ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-400" />
                        <span>Copied Dashboard URL</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        <span>Copy Dashboard URL</span>
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={onOpenDashboard}
                    className="px-4 py-2 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer transition"
                  >
                    <LayoutDashboard className="w-3.5 h-3.5" />
                    <span>Open Private Admin Dashboard</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        ) : (
          /* ================= 5-STEP BOT CREATION WIZARD ================= */
          <div className="space-y-6">
            {/* Stepper Progress Header */}
            <div className="rounded-2xl bg-[#11131C]/95 border border-white/10 p-5">
              <div className="flex items-center justify-between mb-3">
                <span className="text-xs font-mono uppercase tracking-wider text-emerald-400 font-bold">
                  STEP {wizardStep} OF 5
                </span>
                <span className="text-xs text-slate-400 font-semibold">
                  {wizardStep === 1 && 'Bot Information'}
                  {wizardStep === 2 && 'WhatsApp Configuration'}
                  {wizardStep === 3 && 'Bot Logo Branding'}
                  {wizardStep === 4 && 'WhatsApp Channel'}
                  {wizardStep === 5 && 'Review & Create'}
                </span>
              </div>
              <div className="grid grid-cols-5 gap-2">
                {[1, 2, 3, 4, 5].map((step) => (
                  <button
                    key={step}
                    type="button"
                    onClick={() => {
                      if (step < wizardStep) setWizardStep(step as any);
                    }}
                    className={`h-2 rounded-full transition-all ${
                      step <= wizardStep
                        ? 'bg-gradient-to-r from-emerald-400 to-cyan-400 cursor-pointer'
                        : 'bg-white/10'
                    }`}
                    aria-label={`Go to step ${step}`}
                  />
                ))}
              </div>
            </div>

            {/* Wizard Body Card */}
            <div className="rounded-2xl bg-[#11131C]/95 border border-white/10 p-6 sm:p-8 shadow-2xl space-y-6">
              {wizardError && (
                <div className="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs flex items-start gap-2.5">
                  <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                  <span>{wizardError}</span>
                </div>
              )}

              {/* STEP 1: BOT INFORMATION */}
              {wizardStep === 1 && (
                <div className="space-y-5">
                  <div>
                    <h2 className="text-xl font-extrabold text-white">
                      Step 1 — Bot Information
                    </h2>
                    <p className="text-xs sm:text-sm text-slate-400 mt-1">
                      Define your custom bot identity, owner display name, and public pairing URL
                      slug.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="space-y-1.5">
                      <label className="block text-xs font-semibold uppercase tracking-wider text-slate-300">
                        Custom Bot Name *
                      </label>
                      <input
                        type="text"
                        value={botName}
                        onChange={(e) => setBotName(e.target.value)}
                        placeholder="e.g. SAQIB MD BOT"
                        className="w-full px-4 py-3 rounded-xl bg-[#090A0F] border border-white/15 focus:border-emerald-500 focus:outline-none text-sm text-white"
                      />
                    </div>

                    <div className="space-y-1.5">
                      <label className="block text-xs font-semibold uppercase tracking-wider text-slate-300">
                        Owner Name *
                      </label>
                      <input
                        type="text"
                        value={ownerName}
                        onChange={(e) => setOwnerName(e.target.value)}
                        placeholder="e.g. Saqib Khan"
                        className="w-full px-4 py-3 rounded-xl bg-[#090A0F] border border-white/15 focus:border-emerald-500 focus:outline-none text-sm text-white"
                      />
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label className="block text-xs font-semibold uppercase tracking-wider text-slate-300">
                      Username / Custom Pairing Slug *
                    </label>
                    <div className="flex items-center rounded-xl bg-[#090A0F] border border-white/15 focus-within:border-emerald-500 overflow-hidden">
                      <span className="px-3.5 py-3 text-xs font-mono text-slate-400 bg-white/5 border-r border-white/10 select-none">
                        /pair/
                      </span>
                      <input
                        type="text"
                        value={customSlug}
                        onChange={(e) => setCustomSlug(sanitizeSlugDraft(e.target.value))}
                        placeholder="your-custom-slug"
                        className="flex-1 px-3.5 py-3 bg-transparent focus:outline-none text-sm font-mono text-emerald-400"
                      />
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label className="block text-xs font-semibold uppercase tracking-wider text-slate-300">
                      Bot Description
                    </label>
                    <textarea
                      rows={3}
                      value={description}
                      onChange={(e) => setDescription(e.target.value)}
                      placeholder="Describe what your WhatsApp bot does for visitors on your pairing page..."
                      className="w-full px-4 py-3 rounded-xl bg-[#090A0F] border border-white/15 focus:border-emerald-500 focus:outline-none text-sm text-white"
                    />
                  </div>
                </div>
              )}

              {/* STEP 2: WHATSAPP CONFIGURATION */}
              {wizardStep === 2 && (
                <div className="space-y-5">
                  <div>
                    <h2 className="text-xl font-extrabold text-white">
                      Step 2 — WhatsApp Configuration
                    </h2>
                    <p className="text-xs sm:text-sm text-slate-400 mt-1">
                      Enter the owner's WhatsApp number including country code and select your
                      supported connection method.
                    </p>
                  </div>

                  <div className="space-y-1.5">
                    <label className="block text-xs font-semibold uppercase tracking-wider text-slate-300">
                      Owner WhatsApp Number (With Country Code) *
                    </label>
                    <div className="relative">
                      <Phone className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                      <input
                        type="tel"
                        value={whatsappNumber}
                        onChange={(e) => setWhatsappNumber(e.target.value)}
                        placeholder="e.g. 923001234567"
                        className="w-full pl-10 pr-4 py-3 rounded-xl bg-[#090A0F] border border-white/15 focus:border-emerald-500 focus:outline-none text-sm font-mono text-white"
                      />
                    </div>
                    <p className="text-[11px] text-slate-400">
                      Include country code without <code className="font-mono">+</code> or spaces
                      (e.g. <code className="font-mono text-emerald-400">923001234567</code>).
                    </p>
                  </div>

                  <div className="space-y-2">
                    <label className="block text-xs font-semibold uppercase tracking-wider text-slate-300">
                      Authorized Connection Method
                    </label>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <button
                        type="button"
                        onClick={() => setConnectionMode('companion_pairing')}
                        className={`p-4 rounded-xl border text-left transition cursor-pointer ${
                          connectionMode === 'companion_pairing'
                            ? 'bg-emerald-500/10 border-emerald-500 text-white'
                            : 'bg-[#090A0F] border-white/10 text-slate-300 hover:border-white/25'
                        }`}
                      >
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-extrabold">
                            8-Digit Companion Pairing
                          </span>
                          <KeyRound className="w-4 h-4 text-emerald-400" />
                        </div>
                        <p className="text-[11px] text-slate-400 mt-1.5">
                          Official WhatsApp Linked Devices 8-digit pairing code handshake via your
                          personalized <code className="font-mono">/pair/{customSlug}</code> portal.
                        </p>
                      </button>

                      <button
                        type="button"
                        onClick={() => setConnectionMode('cloud_api')}
                        className={`p-4 rounded-xl border text-left transition cursor-pointer ${
                          connectionMode === 'cloud_api'
                            ? 'bg-emerald-500/10 border-emerald-500 text-white'
                            : 'bg-[#090A0F] border-white/10 text-slate-300 hover:border-white/25'
                        }`}
                      >
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-extrabold">
                            WhatsApp Business Cloud Mode
                          </span>
                          <ShieldCheck className="w-4 h-4 text-cyan-400" />
                        </div>
                        <p className="text-[11px] text-slate-400 mt-1.5">
                          Authorized WhatsApp Business integration with isolated session routing.
                        </p>
                      </button>
                    </div>
                  </div>

                  <div className="p-4 rounded-xl bg-emerald-500/10 border border-emerald-500/25 text-xs text-emerald-200 flex items-start gap-3">
                    <ShieldCheck className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
                    <div>
                      <div className="font-bold">Zero-Credential Security Guarantee</div>
                      <div className="text-emerald-200/80 mt-0.5">
                        We never collect SMS OTPs, personal passwords, or raw session tokens in
                        setup forms. Account linking happens strictly through WhatsApp Linked
                        Devices.
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* STEP 3: BOT LOGO */}
              {wizardStep === 3 && (
                <div className="space-y-5">
                  <div>
                    <h2 className="text-xl font-extrabold text-white">Step 3 — Bot Logo</h2>
                    <p className="text-xs sm:text-sm text-slate-400 mt-1">
                      Upload a custom logo for your bot menus and public pairing website (PNG, JPG,
                      JPEG, WEBP up to 5 MB).
                    </p>
                  </div>

                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/jpg,image/webp"
                    onChange={handleLogoFileChange}
                    className="hidden"
                  />

                  <div className="rounded-2xl bg-[#090A0F] border border-dashed border-white/20 p-6 flex flex-col items-center justify-center text-center space-y-4">
                    {logoUrl ? (
                      <>
                        <img
                          src={logoUrl}
                          alt="Bot Logo Preview"
                          className="w-28 h-28 rounded-2xl object-cover border-2 border-emerald-500/50 shadow-xl"
                        />
                        <div className="flex flex-wrap items-center justify-center gap-2.5">
                          <button
                            type="button"
                            onClick={() => fileInputRef.current?.click()}
                            className="px-4 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-bold text-white inline-flex items-center gap-1.5 cursor-pointer"
                          >
                            <Upload className="w-3.5 h-3.5" />
                            <span>Change Logo</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setLogoUrl('');
                              if (fileInputRef.current) fileInputRef.current.value = '';
                            }}
                            className="px-4 py-2 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-xs font-bold text-rose-300 inline-flex items-center gap-1.5 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>Remove Logo</span>
                          </button>
                        </div>
                      </>
                    ) : (
                      <>
                        <div className="w-16 h-16 rounded-2xl bg-white/5 border border-white/10 flex items-center justify-center text-slate-400">
                          <ImageIcon className="w-8 h-8" />
                        </div>
                        <div className="space-y-1">
                          <div className="text-sm font-bold text-white">
                            Upload your Bot Logo image
                          </div>
                          <div className="text-xs text-slate-400">
                            Supports PNG, JPG, JPEG, and WEBP (max 5 MB)
                          </div>
                        </div>
                        <div className="flex flex-wrap items-center justify-center gap-3">
                          <button
                            type="button"
                            onClick={() => fileInputRef.current?.click()}
                            className="px-4 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-extrabold text-xs inline-flex items-center gap-1.5 cursor-pointer"
                          >
                            <Upload className="w-3.5 h-3.5" />
                            <span>Choose Image File</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setWizardStep(4)}
                            className="px-4 py-2.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-semibold text-slate-300 cursor-pointer"
                          >
                            Skip This Step →
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                </div>
              )}

              {/* STEP 4: WHATSAPP CHANNEL */}
              {wizardStep === 4 && (
                <div className="space-y-5">
                  <div>
                    <h2 className="text-xl font-extrabold text-white">
                      Step 4 — WhatsApp Channel
                    </h2>
                    <p className="text-xs sm:text-sm text-slate-400 mt-1">
                      Link your official WhatsApp Channel URL for channel badge forwarding and your
                      public pairing page banner.
                    </p>
                  </div>

                  <div className="space-y-2">
                    <label className="block text-xs font-semibold uppercase tracking-wider text-slate-300">
                      WhatsApp Channel URL
                    </label>
                    <div className="flex flex-col sm:flex-row gap-2.5">
                      <div className="relative flex-1">
                        <Link2 className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                        <input
                          type="url"
                          disabled={!isEditingChannel && Boolean(channelPreview?.valid)}
                          value={channelUrl}
                          onChange={(e) => {
                            setChannelUrl(e.target.value);
                            setChannelPreview(null);
                          }}
                          placeholder="https://whatsapp.com/channel/0029Va..."
                          className="w-full pl-10 pr-4 py-3 rounded-xl bg-[#090A0F] border border-white/15 focus:border-emerald-500 focus:outline-none text-sm font-mono text-white disabled:opacity-60"
                        />
                      </div>
                      {!isEditingChannel && channelPreview?.valid ? (
                        <button
                          type="button"
                          onClick={() => setIsEditingChannel(true)}
                          className="px-4 py-3 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-bold text-white shrink-0 cursor-pointer"
                        >
                          Edit Channel Link
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={validatingChannel || !channelUrl.trim()}
                          onClick={handleValidateChannel}
                          className="px-4 py-3 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/40 text-emerald-300 text-xs font-bold shrink-0 inline-flex items-center justify-center gap-1.5 disabled:opacity-50 cursor-pointer"
                        >
                          {validatingChannel ? (
                            <>
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              <span>Validating...</span>
                            </>
                          ) : (
                            <>
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              <span>Validate &amp; Preview</span>
                            </>
                          )}
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Channel Live Preview Card */}
                  {channelPreview && channelPreview.valid && (
                    <div className="rounded-2xl bg-[#090A0F] border border-emerald-500/35 p-4 flex items-center justify-between gap-4">
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-10 h-10 rounded-xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center text-emerald-400 shrink-0">
                          <MessageSquare className="w-5 h-5" />
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="text-xs font-bold text-white truncate">
                              {channelPreview.name}
                            </span>
                            <span className="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300 font-mono text-[10px] font-bold">
                              Verified Link
                            </span>
                          </div>
                          <div className="text-[11px] font-mono text-slate-400 truncate mt-0.5">
                            Invite Code: {channelPreview.inviteCode}
                            {channelPreview.jid ? ` • JID: ${channelPreview.jid}` : ''}
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setIsEditingChannel(true)}
                        className="text-xs text-emerald-400 hover:underline font-semibold shrink-0 cursor-pointer"
                      >
                        Edit
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* STEP 5: REVIEW AND CREATE */}
              {wizardStep === 5 && (
                <div className="space-y-5">
                  <div>
                    <h2 className="text-xl font-extrabold text-white">
                      Step 5 — Review and Create
                    </h2>
                    <p className="text-xs sm:text-sm text-slate-400 mt-1">
                      Verify your complete bot configuration summary before provisioning your
                      personalized dashboard and pairing site.
                    </p>
                  </div>

                  <div className="rounded-2xl bg-[#090A0F] border border-white/10 divide-y divide-white/10">
                    <div className="p-4 flex items-center justify-between gap-4">
                      <div>
                        <div className="text-[11px] font-mono uppercase text-slate-400">
                          Bot Name &amp; Slug
                        </div>
                        <div className="text-sm font-bold text-white mt-0.5">
                          {botName}{' '}
                          <span className="text-xs font-mono text-emerald-400">
                            (/pair/{customSlug})
                          </span>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setWizardStep(1)}
                        className="text-xs text-emerald-400 hover:underline cursor-pointer"
                      >
                        Edit
                      </button>
                    </div>

                    <div className="p-4 flex items-center justify-between gap-4">
                      <div>
                        <div className="text-[11px] font-mono uppercase text-slate-400">
                          Owner Name
                        </div>
                        <div className="text-sm font-bold text-white mt-0.5">{ownerName}</div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setWizardStep(1)}
                        className="text-xs text-emerald-400 hover:underline cursor-pointer"
                      >
                        Edit
                      </button>
                    </div>

                    <div className="p-4 flex items-center justify-between gap-4">
                      <div>
                        <div className="text-[11px] font-mono uppercase text-slate-400">
                          Owner WhatsApp Number
                        </div>
                        <div className="text-sm font-mono font-bold text-emerald-400 mt-0.5">
                          +{whatsappNumber}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setWizardStep(2)}
                        className="text-xs text-emerald-400 hover:underline cursor-pointer"
                      >
                        Edit
                      </button>
                    </div>

                    <div className="p-4 flex items-center justify-between gap-4">
                      <div className="flex items-center gap-3">
                        <div>
                          <div className="text-[11px] font-mono uppercase text-slate-400">
                            Bot Logo
                          </div>
                          <div className="text-xs text-slate-300 mt-0.5">
                            {logoUrl ? 'Custom Logo Uploaded' : 'Default Dynamic Emblem'}
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-3">
                        {logoUrl && (
                          <img
                            src={logoUrl}
                            alt="Bot Logo"
                            className="w-10 h-10 rounded-xl object-cover border border-white/15"
                          />
                        )}
                        <button
                          type="button"
                          onClick={() => setWizardStep(3)}
                          className="text-xs text-emerald-400 hover:underline cursor-pointer"
                        >
                          Edit
                        </button>
                      </div>
                    </div>

                    <div className="p-4 flex items-center justify-between gap-4">
                      <div className="min-w-0">
                        <div className="text-[11px] font-mono uppercase text-slate-400">
                          WhatsApp Channel URL
                        </div>
                        <div className="text-xs font-mono text-slate-200 truncate mt-0.5">
                          {channelUrl || 'Not configured (can be added later)'}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setWizardStep(4)}
                        className="text-xs text-emerald-400 hover:underline shrink-0 cursor-pointer"
                      >
                        Edit
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* Bottom Wizard Navigation Buttons */}
              <div className="pt-4 border-t border-white/10 flex items-center justify-between gap-3">
                {wizardStep > 1 ? (
                  <button
                    type="button"
                    onClick={() => setWizardStep((s) => Math.max(1, s - 1) as any)}
                    className="px-4 py-2.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-bold text-slate-200 inline-flex items-center gap-1.5 cursor-pointer transition"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    <span>Previous Step</span>
                  </button>
                ) : (
                  <div />
                )}

                {wizardStep < 5 ? (
                  <button
                    type="button"
                    onClick={handleNextStep}
                    className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-emerald-500 to-cyan-500 hover:from-emerald-400 hover:to-cyan-400 text-slate-950 font-extrabold text-xs inline-flex items-center gap-1.5 cursor-pointer transition shadow-lg shadow-emerald-500/20"
                  >
                    <span>Continue to Step {wizardStep + 1}</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setShowConfirmModal(true)}
                    className="px-6 py-3 rounded-xl bg-gradient-to-r from-emerald-500 to-cyan-500 hover:from-emerald-400 hover:to-cyan-400 text-slate-950 font-extrabold text-xs sm:text-sm inline-flex items-center gap-2 cursor-pointer transition shadow-lg shadow-emerald-500/25"
                  >
                    <Wand2 className="w-4 h-4" />
                    <span>Finish &amp; Create Bot</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
      </main>

      {/* STEP 5 CONFIRMATION POPUP MODAL: "Your Bot Configuration Is Ready!" */}
      {showConfirmModal && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl bg-[#12151F] border border-emerald-500/40 p-6 sm:p-7 shadow-2xl space-y-5 text-center animate-fadeIn">
            <div className="w-12 h-12 rounded-2xl bg-emerald-500/15 border border-emerald-500/35 flex items-center justify-center mx-auto text-emerald-400">
              <Sparkles className="w-6 h-6" />
            </div>

            <div className="space-y-1.5">
              <h3 className="text-xl font-extrabold text-white">
                Your Bot Configuration Is Ready!
              </h3>
              <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
                We are ready to provision <span className="font-bold text-white">{botName}</span>{' '}
                under owner <span className="font-bold text-white">{ownerName}</span> and generate
                your public pairing portal at{' '}
                <code className="font-mono text-emerald-400">/pair/{customSlug}</code>.
              </p>
            </div>

            <div className="grid grid-cols-2 gap-3 pt-2">
              <button
                type="button"
                disabled={isCreatingBot}
                onClick={() => setShowConfirmModal(false)}
                className="py-3 px-4 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-bold text-slate-200 cursor-pointer transition"
              >
                Go Back
              </button>
              <button
                type="button"
                disabled={isCreatingBot}
                onClick={handleConfirmCreateBot}
                className="py-3 px-4 rounded-xl bg-gradient-to-r from-emerald-500 to-cyan-500 hover:from-emerald-400 hover:to-cyan-400 text-slate-950 font-extrabold text-xs inline-flex items-center justify-center gap-1.5 cursor-pointer transition shadow-lg shadow-emerald-500/25"
              >
                {isCreatingBot ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Creating...</span>
                  </>
                ) : (
                  <span>Create My Bot</span>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Footer */}
      <footer className="relative z-10 border-t border-white/10 py-4 px-4 sm:px-6 text-xs text-slate-500 text-center">
        Multi-Tenant WhatsApp Bot Creator &amp; Hosting Platform • End-to-End Isolated Workspace
      </footer>
    </div>
  );
};
