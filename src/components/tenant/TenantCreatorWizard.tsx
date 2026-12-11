import React, { useState, useRef, useEffect } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Bot,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  Globe,
  HelpCircle,
  Image as ImageIcon,
  KeyRound,
  Layers,
  LayoutDashboard,
  Link2,
  Loader2,
  Lock,
  LogOut,
  Mail,
  MessageSquare,
  Phone,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  User,
  UserPlus,
  Wand2,
  X,
} from 'lucide-react';
import { apiFetch, buildMountedPath } from '../../config/backendUrl';
import {
  sanitizePairingCode,
  normalizePairingCodeDraft,
  formatPairingCode,
} from '../../utils/phone';
import { TENANT_STUDIO_PRESETS, getPresetByKey } from '../../utils/tenantPresets';
import { OWNER_PROFILE_IMAGE_URL } from '../../utils/pairingPortal';
import { writeCachedPublicTenant } from './TenantPublicPairPage';

export const TENANT_AUTH_TOKEN_KEY = 'ali_md_tenant_token';

interface TenantCreatorWizardProps {
  token: string | null;
  onAuthSuccess: (token: string, bundle: any) => void;
  onWizardCompleted: (bundle: any) => void;
  onOpenDashboard: () => void;
  onOpenPublicPair: (slug: string) => void;
  onBackToMainPortal: () => void;
  onLogout?: () => void;
  initialBundle?: any;
  initialAuthTab?: 'signup' | 'login';
  forceWizard?: boolean;
}

export const TenantCreatorWizard: React.FC<TenantCreatorWizardProps> = ({
  token,
  onAuthSuccess,
  onWizardCompleted,
  onOpenDashboard,
  onOpenPublicPair,
  onBackToMainPortal,
  onLogout,
  initialBundle,
  initialAuthTab = 'signup',
  forceWizard = false,
}) => {
  // Navigation & UI states
  const [authTab, setAuthTab] = useState<'signup' | 'login' | 'forgot'>(initialAuthTab);
  const [showSwitchAccountForm, setShowSwitchAccountForm] = useState(false);
  const [showHelpModal, setShowHelpModal] = useState(false);
  const [toast, setToast] = useState<{ text: string; type: 'success' | 'error' } | null>(null);
  const [shakeCard, setShakeCard] = useState(false);

  // Strictly isolated Sign Up state (never shares state with Login)
  const [signupUsername, setSignupUsername] = useState('');
  const [signupEmail, setSignupEmail] = useState('');
  const [signupPassword, setSignupPassword] = useState('');
  const [signupConfirmPassword, setSignupConfirmPassword] = useState('');
  const [showSignupPassword, setShowSignupPassword] = useState(false);
  const [showSignupConfirmPassword, setShowSignupConfirmPassword] = useState(false);

  // Strictly isolated Login state
  const [loginIdentifier, setLoginIdentifier] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [showLoginPassword, setShowLoginPassword] = useState(false);

  // Strictly isolated Forgot Password state
  const [forgotEmail, setForgotEmail] = useState('');
  const [resetCode, setResetCode] = useState('');
  const [forgotNewPassword, setForgotNewPassword] = useState('');
  const [forgotConfirmPassword, setForgotConfirmPassword] = useState('');
  const [showForgotNewPassword, setShowForgotNewPassword] = useState(false);
  const [showForgotConfirmPassword, setShowForgotConfirmPassword] = useState(false);
  const [demoResetCodeHint, setDemoResetCodeHint] = useState<string | null>(null);
  const [resetStage, setResetStage] = useState<'request' | 'confirm'>('request');

  // Auth feedback & field errors
  const [authLoading, setAuthLoading] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authSuccessMsg, setAuthSuccessMsg] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  // 5-Step Wizard state
  const [wizardStep, setWizardStep] = useState<1 | 2 | 3 | 4 | 5>(1);
  const [botName, setBotName] = useState<string>(initialBundle?.botConfig?.bot_name || '');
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
  const [customPairingCode, setCustomPairingCode] = useState<string>(
    initialBundle?.botConfig?.custom_pairing_code || ''
  );
  const [logoUrl, setLogoUrl] = useState<string>(initialBundle?.botConfig?.logo_url || '');
  const [selectedPresetKey, setSelectedPresetKey] = useState<string>(
    initialBundle?.customization?.preset_key ||
      initialBundle?.customization?.preset_name ||
      'obsidian-emerald'
  );
  const [channelUrl, setChannelUrl] = useState<string>(initialBundle?.botConfig?.channel_url || '');
  const [channelPreview, setChannelPreview] = useState<{
    valid: boolean;
    normalizedUrl: string;
    inviteCode: string;
    name: string;
    jid: string;
    resolvedJid?: string;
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
  const [referredByCode, setReferredByCode] = useState<string>(() => {
    if (typeof window === 'undefined') return '';
    try {
      const fromUrl = new URLSearchParams(window.location.search)
        .get('ref')
        ?.trim()
        .toLowerCase()
        .replace(/[^a-z0-9_-]/g, '')
        .slice(0, 32);
      if (fromUrl) {
        window.sessionStorage?.setItem('ali_md_referral_ref', fromUrl);
        return fromUrl;
      }
      return window.sessionStorage?.getItem('ali_md_referral_ref') || '';
    } catch {
      return '';
    }
  });

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setAuthTab(initialAuthTab);
  }, [initialAuthTab]);

  useEffect(() => {
    if (initialBundle?.botConfig && !showSwitchAccountForm) {
      setBotName(initialBundle.botConfig.bot_name || '');
      setOwnerName(initialBundle.botConfig.owner_name || initialBundle?.user?.username || '');
      setDescription(
        initialBundle.botConfig.description ||
          'Enterprise multi-device WhatsApp automation assistant.'
      );
      setCustomSlug(initialBundle.botConfig.custom_slug || initialBundle?.user?.username || '');
      setWhatsappNumber(initialBundle.botConfig.whatsapp_number || '');
      setConnectionMode(initialBundle.botConfig.connection_mode || 'companion_pairing');
      setCustomPairingCode(initialBundle.botConfig.custom_pairing_code || '');
      setLogoUrl(initialBundle.botConfig.logo_url || '');
      setChannelUrl(initialBundle.botConfig.channel_url || '');
    }
  }, [initialBundle, showSwitchAccountForm]);

  const showNotice = (text: string, type: 'success' | 'error' = 'success') => {
    setToast({ text, type });
    setTimeout(() => setToast(null), 3500);
  };

  const triggerShake = () => {
    setShakeCard(false);
    requestAnimationFrame(() => setShakeCard(true));
    setTimeout(() => setShakeCard(false), 380);
  };

  const sanitizeSlugDraft = (val: string) =>
    val
      .toLowerCase()
      .replace(/[^a-z0-9_-]/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 32);

  const switchAuthTab = (nextTab: 'signup' | 'login' | 'forgot') => {
    setAuthTab(nextTab);
    setAuthError(null);
    setAuthSuccessMsg(null);
    setFieldErrors({});
  };

  // Sign Up Submit Handler with custom inline validation
  const handleSignup = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setAuthSuccessMsg(null);
    const errors: Record<string, string> = {};

    const cleanUsername = signupUsername.trim();
    const cleanEmail = signupEmail.trim();
    if (!/^[a-zA-Z0-9_-]{3,28}$/.test(cleanUsername)) {
      errors.signupUsername = 'Username must be 3-28 characters (letters, numbers, _ or -).';
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      errors.signupEmail = 'Please enter a valid email address.';
    }
    if (signupPassword.length < 6) {
      errors.signupPassword = 'Password must be at least 6 characters.';
    }
    if (signupConfirmPassword !== signupPassword || !signupConfirmPassword) {
      errors.signupConfirmPassword = 'Passwords do not match.';
    }

    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors);
      triggerShake();
      return;
    }

    setFieldErrors({});
    setAuthLoading(true);
    try {
      const res = await apiFetch('/api/tenants/auth/signup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: cleanUsername,
          email: cleanEmail,
          password: signupPassword,
          confirmPassword: signupConfirmPassword,
          ...(referredByCode ? { referredBy: referredByCode } : {}),
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        throw new Error(json.message || json.error || 'Sign up failed.');
      }
      const newToken = json.data.token;
      const bundle = json.data.bundle;
      setBotName(bundle?.botConfig?.bot_name || `${cleanUsername.toUpperCase()} MD`);
      setOwnerName(bundle?.botConfig?.owner_name || cleanUsername);
      setCustomSlug(bundle?.botConfig?.custom_slug || sanitizeSlugDraft(cleanUsername));
      setShowSwitchAccountForm(false);
      setCreatedLinks(null);
      setWizardStep(1);
      onAuthSuccess(newToken, bundle);
      showNotice('Account created! Complete the 5-step setup wizard.');
    } catch (err: any) {
      setAuthError(err?.message || 'Sign up failed.');
      triggerShake();
    } finally {
      setAuthLoading(false);
    }
  };

  // Login Submit Handler with custom inline validation
  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setAuthSuccessMsg(null);
    const errors: Record<string, string> = {};

    if (!loginIdentifier.trim()) {
      errors.loginIdentifier = 'Enter your email address or username.';
    }
    if (!loginPassword) {
      errors.loginPassword = 'Enter your account password.';
    }

    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors);
      triggerShake();
      return;
    }

    setFieldErrors({});
    setAuthLoading(true);
    try {
      const res = await apiFetch('/api/tenants/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          identifier: loginIdentifier.trim(),
          password: loginPassword,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        throw new Error(json.message || json.error || 'Login failed.');
      }
      const newToken = json.data.token;
      const bundle = json.data.bundle;
      if (bundle?.botConfig) {
        setBotName(bundle.botConfig.bot_name || '');
        setOwnerName(bundle.botConfig.owner_name || '');
        setDescription(bundle.botConfig.description || '');
        setCustomSlug(bundle.botConfig.custom_slug || '');
        setWhatsappNumber(bundle.botConfig.whatsapp_number || '');
        setCustomPairingCode(bundle.botConfig.custom_pairing_code || '');
        setLogoUrl(bundle.botConfig.logo_url || '');
        setChannelUrl(bundle.botConfig.channel_url || '');
      }
      setShowSwitchAccountForm(false);
      onAuthSuccess(newToken, bundle);
      showNotice(`Welcome back, @${bundle?.user?.username || 'creator'}!`);
    } catch (err: any) {
      setAuthError(err?.message || 'Login failed.');
      triggerShake();
    } finally {
      setAuthLoading(false);
    }
  };

  // Forgot Password Handler with custom inline validation
  const handleForgotPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setAuthSuccessMsg(null);
    const errors: Record<string, string> = {};

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(forgotEmail.trim())) {
      errors.forgotEmail = 'Enter your registered email address.';
    }
    if (resetStage === 'confirm') {
      if (!resetCode.trim()) {
        errors.resetCode = 'Enter the 6-digit verification code.';
      }
      if (forgotNewPassword.length < 6) {
        errors.forgotNewPassword = 'New password must be at least 6 characters.';
      }
      if (forgotConfirmPassword !== forgotNewPassword) {
        errors.forgotConfirmPassword = 'Passwords do not match.';
      }
    }

    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors);
      triggerShake();
      return;
    }

    setFieldErrors({});
    setAuthLoading(true);
    try {
      if (resetStage === 'request') {
        const res = await apiFetch('/api/tenants/auth/forgot-password', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: forgotEmail.trim() }),
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok || !json.success) {
          throw new Error(json.message || json.error || 'Unable to generate reset code.');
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
            email: forgotEmail.trim(),
            code: resetCode.trim(),
            newPassword: forgotNewPassword,
            confirmPassword: forgotConfirmPassword,
          }),
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok || !json.success) {
          throw new Error(json.message || json.error || 'Password reset failed.');
        }
        setAuthSuccessMsg('Password updated! You can now sign in.');
        setAuthTab('login');
        setLoginIdentifier(forgotEmail.trim());
        setResetStage('request');
      }
    } catch (err: any) {
      setAuthError(err?.message || 'Password reset error.');
      triggerShake();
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
        throw new Error(json.message || json.error || 'Invalid WhatsApp Channel URL.');
      }
      setChannelPreview(json.data);
      setChannelUrl(json.data.normalizedUrl);
      setIsEditingChannel(false);
      showNotice('WhatsApp Channel link verified.');
    } catch (err: any) {
      setWizardError(err?.message || 'Could not validate WhatsApp Channel link.');
      triggerShake();
    } finally {
      setValidatingChannel(false);
    }
  };

  // Step Navigation Validation
  const handleNextStep = () => {
    setWizardError(null);
    const errors: Record<string, string> = {};

    if (wizardStep === 1) {
      if (botName.trim().length < 2) {
        errors.botName = 'Enter a custom Bot Name (at least 2 characters).';
      }
      if (ownerName.trim().length < 2) {
        errors.ownerName = 'Enter the Owner Name (at least 2 characters).';
      }
      const slug = sanitizeSlugDraft(customSlug || signupUsername || botName);
      if (slug.length < 3) {
        errors.customSlug = 'Custom slug must be at least 3 characters (letters, numbers, hyphens).';
      }
      if (Object.keys(errors).length > 0) {
        setFieldErrors(errors);
        setWizardError('Please fix the highlighted fields before continuing.');
        triggerShake();
        return;
      }
      setFieldErrors({});
      setCustomSlug(slug);
      setWizardStep(2);
      return;
    }

    if (wizardStep === 2) {
      const digits = whatsappNumber.replace(/[^\d]/g, '');
      const trimmedCode = customPairingCode.trim();
      const step2Errors: Record<string, string> = {};
      if (digits.length < 8 || digits.length > 15) {
        step2Errors.whatsappNumber =
          'Enter a valid owner WhatsApp number including country code (8-15 digits, e.g. 923001234567).';
      }
      if (trimmedCode && (trimmedCode.length < 3 || trimmedCode.length > 8)) {
        step2Errors.customPairingCode =
          'Custom pairing code must be 3–8 alphanumeric characters (or leave blank for random).';
      }
      if (Object.keys(step2Errors).length > 0) {
        setFieldErrors(step2Errors);
        setWizardError(
          step2Errors.whatsappNumber
            ? 'Valid owner WhatsApp number is required.'
            : 'Please fix the custom pairing code length.'
        );
        triggerShake();
        return;
      }
      setFieldErrors({});
      setWhatsappNumber(digits);
      if (trimmedCode) {
        setCustomPairingCode(sanitizePairingCode(trimmedCode));
      }
      setWizardStep(3);
      return;
    }

    if (wizardStep === 3) {
      setFieldErrors({});
      setWizardStep(4);
      return;
    }

    if (wizardStep === 4) {
      if (channelUrl.trim() && !channelPreview?.valid) {
        const match = channelUrl
          .trim()
          .match(/^(?:https?:\/\/)?(?:www\.)?whatsapp\.com\/channel\/([A-Za-z0-9_-]{10,64})/i);
        if (!match) {
          setFieldErrors({
            channelUrl: 'Enter a valid WhatsApp Channel URL (https://whatsapp.com/channel/...) or leave blank.',
          });
          setWizardError('Invalid WhatsApp Channel URL.');
          triggerShake();
          return;
        }
      }
      setFieldErrors({});
      setWizardStep(5);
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
          customPairingCode: customPairingCode.trim()
            ? sanitizePairingCode(customPairingCode.trim())
            : '',
          logoUrl,
          presetKey: selectedPresetKey,
          channelUrl: channelUrl.trim(),
          channelJid: channelPreview?.resolvedJid || channelPreview?.jid || undefined,
          channelName: channelPreview?.name || undefined,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        throw new Error(json.message || json.error || 'Could not save bot configuration.');
      }
      setShowConfirmModal(false);
      const bundle = json.data.bundle;
      const slug = bundle?.botConfig?.custom_slug || sanitizeSlugDraft(customSlug);
      const savedCust = bundle?.pageCustomization || bundle?.customization;
      if (slug && savedCust) {
        writeCachedPublicTenant(slug, {
          slug,
          botName: bundle?.botConfig?.bot_name || botName.trim(),
          ownerName: bundle?.botConfig?.owner_name || ownerName.trim(),
          description: bundle?.botConfig?.description || description.trim(),
          logoUrl: savedCust.logo_url || bundle?.botConfig?.logo_url || logoUrl || '',
          channelUrl: bundle?.botConfig?.channel_url || channelUrl.trim(),
          channelName: bundle?.botConfig?.channel_name || channelPreview?.name || botName.trim(),
          channelVerified: Boolean(bundle?.botConfig?.channel_url || channelUrl.trim()),
          connectionMode: bundle?.botConfig?.connection_method || connectionMode,
          connectionStatus: 'ready',
          customPairingCode: bundle?.botConfig?.custom_pairing_code || '',
          hasCustomPairingCode: Boolean(bundle?.botConfig?.custom_pairing_code),
          customization: {
            page_title: savedCust.page_title || `${botName.trim()} — Pairing Portal`,
            page_heading: savedCust.page_heading || `Connect to ${botName.trim()}`,
            page_description: savedCust.page_description || description.trim(),
            primary_color: savedCust.primary_color || '#10b981',
            secondary_color: savedCust.secondary_color || '#06b6d4',
            accent_color: savedCust.accent_color || '#34d399',
            background_style: savedCust.background_style || 'obsidian',
            button_style: savedCust.button_style || 'rounded-gradient',
            button_label: savedCust.button_label || 'Generate 8-Digit Pairing Code',
            font_family: savedCust.font_family || 'Plus Jakarta Sans',
            theme_mode: savedCust.theme_mode === 'light' ? 'light' : 'dark',
            preset_key: savedCust.preset_key || savedCust.preset_name || selectedPresetKey,
            custom_logo_url: savedCust.custom_logo_url || savedCust.logo_url || logoUrl || '',
            wallpaper_url: savedCust.wallpaper_url || '',
            show_channel_banner: savedCust.show_channel_banner !== 0 ? 1 : 0,
          },
        });
      }
      setCreatedLinks({
        publicPairPath: buildMountedPath(json.data.links?.publicPairPath || `/pair/${slug}`),
        dashboardPath: buildMountedPath(json.data.links?.dashboardPath || '/dashboard'),
        slug,
      });
      onWizardCompleted(bundle);
      showNotice('Your bot platform is live!');
    } catch (err: any) {
      setShowConfirmModal(false);
      setWizardError(err?.message || 'Failed to finalize bot configuration.');
      triggerShake();
    } finally {
      setIsCreatingBot(false);
    }
  };

  const originUrl =
    typeof window !== 'undefined' ? window.location.origin : 'https://alixbot.site';

  const isExistingCompletedAccount =
    Boolean(token) &&
    Boolean(initialBundle?.user) &&
    Boolean(initialBundle?.botConfig?.wizard_completed) &&
    !forceWizard &&
    !createdLinks &&
    !showSwitchAccountForm;

  const shouldShowAuthForms = !token || showSwitchAccountForm;

  const activeUserHandle = initialBundle?.user?.username || 'creator';
  const activeSlug =
    initialBundle?.botConfig?.custom_slug || initialBundle?.user?.username || 'bot';

  const previewSlug = sanitizeSlugDraft(
    (!shouldShowAuthForms ? customSlug : signupUsername) ||
      (isExistingCompletedAccount ? activeSlug : 'your-bot')
  );
  const previewBotName =
    (!shouldShowAuthForms ? botName.trim() : '') ||
    (isExistingCompletedAccount ? initialBundle?.botConfig?.bot_name : '') ||
    (signupUsername ? `${signupUsername.toUpperCase()} BOT` : 'ALIX PRO BOT');
  const previewOwner =
    (!shouldShowAuthForms ? ownerName.trim() : '') ||
    (isExistingCompletedAccount ? initialBundle?.botConfig?.owner_name : '') ||
    (signupUsername ? `@${signupUsername}` : 'Workspace Owner');

  return (
    <div className="sigma-studio-canvas min-h-screen flex flex-col justify-between text-[#0F172A] selection:bg-[#4338CA] selection:text-white">
      {/* Top-Right Toast Notification (below sticky navbar, never covers bottom-right CTAs) */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className={`fixed top-28 right-4 sm:right-6 z-50 px-4 py-3 rounded-xl border shadow-xl text-xs font-bold flex items-center gap-2.5 sigma-panel-enter max-w-[calc(100vw-2rem)] ${
            toast.type === 'error'
              ? 'bg-white border-rose-200 text-rose-700'
              : 'bg-white border-emerald-200 text-[#0F172A]'
          }`}
        >
          {toast.type === 'error' ? (
            <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
          ) : (
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
          )}
          <span>{toast.text}</span>
        </div>
      )}

      {/* Floating Executive Navbar */}
      <header className="sticky top-0 z-30 pt-3 sm:pt-4 px-4 sm:px-6">
        <nav
          aria-label="ALIX CLOUD Header Navigation"
          className="sigma-glass-nav max-w-6xl mx-auto rounded-2xl px-4 sm:px-5 min-h-16 py-2.5 flex items-center justify-between gap-3"
        >
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={onBackToMainPortal}
              className="flex items-center gap-3 text-left cursor-pointer group min-h-[44px]"
              aria-label="ALIX CLOUD Home"
            >
              <div className="w-9 h-9 rounded-xl overflow-hidden shadow-md shrink-0 ring-1 ring-indigo-500/20 group-hover:scale-105 transition-transform duration-200 bg-white">
                <img
                  src={OWNER_PROFILE_IMAGE_URL}
                  alt="AliXBot — by Ali Gillani"
                  className="w-full h-full object-cover block"
                />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="font-extrabold text-sm sm:text-base tracking-tight text-[#0F172A] truncate">
                    AliXBot — by Ali Gillani
                  </span>
                  <span className="hidden md:inline-block text-[11px] font-semibold text-[#64748B] border-l border-slate-300 pl-2">
                    alixbot.site
                  </span>
                </div>
                <p className="text-[11px] text-[#64748B] hidden sm:block truncate">
                  Free WhatsApp MD Bot Creator Studio
                </p>
              </div>
            </button>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            {token && initialBundle?.user ? (
              <>
                <span className="hidden sm:inline-block text-xs font-bold text-[#334155] px-2">
                  @{activeUserHandle}
                </span>
                <button
                  type="button"
                  onClick={onOpenDashboard}
                  className="sigma-primary-btn px-3.5 sm:px-4 min-h-[44px] rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <LayoutDashboard className="w-3.5 h-3.5" />
                  <span>Open Studio</span>
                </button>
                {onLogout && (
                  <button
                    type="button"
                    onClick={onLogout}
                    className="sigma-secondary-btn px-3 min-h-[44px] rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                    aria-label="Logout"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">Logout</span>
                  </button>
                )}
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => switchAuthTab('login')}
                  className="sigma-secondary-btn px-3.5 min-h-[44px] rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <span>Login</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowHelpModal(true)}
                  className="sigma-secondary-btn px-3.5 min-h-[44px] rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <HelpCircle className="w-3.5 h-3.5 text-[#4338CA]" />
                  <span>Guide</span>
                </button>
              </>
            )}
          </div>
        </nav>
      </header>

      {/* Main Content — Asymmetric 2-Column Executive Layout */}
      <main className="relative z-10 flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 pt-6 sm:pt-10 pb-12">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-7 lg:gap-8 items-start">
          {/* LEFT SHOWCASE COLUMN: Architectural Dark Panel + Live Preview (second on mobile so form comes first) */}
          <aside className="order-2 lg:order-1 lg:col-span-5 lg:sticky lg:top-24 alix-dark-showcase rounded-3xl p-6 sm:p-8 text-white space-y-6 alix-stagger-1">
            <div className="flex items-center justify-between gap-2 text-xs text-indigo-200/90 font-semibold">
              <span>AliXBot Studio</span>
              <span className="text-slate-400 font-medium">Multi-Tenant Builder</span>
            </div>

            <div className="space-y-2.5">
              <h1 className="alix-headline-balance text-2xl sm:text-3xl font-extrabold tracking-tight text-white leading-tight">
                {isExistingCompletedAccount
                  ? 'Your Dedicated Bot Studio Is Active'
                  : 'Launch Your Branded WhatsApp Bot'}
              </h1>
              <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
                Provision an isolated bot workspace with custom logo, WhatsApp channel verification,
                your own public pairing link, and private Studio control panel.
              </p>
            </div>

            {/* Live Interactive Portal Preview Card */}
            <div className="rounded-2xl bg-white/[0.06] border border-white/15 p-4 space-y-3.5 backdrop-blur-md">
              <div className="flex items-center justify-between gap-2 text-[11px] text-slate-300 border-b border-white/10 pb-2.5">
                <span className="font-mono font-semibold text-indigo-200 truncate">
                  {originUrl.replace(/^https?:\/\//, '')}
                  {buildMountedPath(`/pair/${previewSlug}`)}
                </span>
                <span className="text-emerald-300 font-bold shrink-0">Live Preview</span>
              </div>

              <div className="flex items-center gap-3.5">
                <div className="relative w-14 h-14 shrink-0 flex items-center justify-center">
                  <svg
                    viewBox="0 0 64 64"
                    className="w-14 h-14 alix-orbit-dash text-indigo-400/70"
                    fill="none"
                    aria-hidden="true"
                  >
                    <circle
                      cx="32"
                      cy="32"
                      r="29"
                      stroke="currentColor"
                      strokeWidth="1.5"
                      strokeDasharray="5 5"
                    />
                  </svg>
                  <div className="absolute inset-2 rounded-xl bg-white flex items-center justify-center shadow-lg overflow-hidden">
                    <img
                      src={logoUrl && !shouldShowAuthForms ? logoUrl : OWNER_PROFILE_IMAGE_URL}
                      alt="AliXBot — by Ali Gillani"
                      className="w-full h-full object-cover"
                    />
                  </div>
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-extrabold text-white truncate">{previewBotName}</div>
                  <div className="text-xs text-slate-300 truncate mt-0.5">
                    Owner: {previewOwner}
                  </div>
                  <div className="text-[11px] text-emerald-300 font-semibold mt-1">
                    {connectionMode === 'cloud_api' ? 'Cloud API Routing' : '8-Digit Companion Ready'}
                  </div>
                </div>
              </div>
            </div>

            {/* 3 Staggered Architectural Highlights */}
            <div className="space-y-3 pt-1">
              <div className="flex items-start gap-3 alix-stagger-1">
                <div className="w-8 h-8 rounded-xl bg-indigo-500/20 border border-indigo-400/25 flex items-center justify-center text-indigo-300 shrink-0 mt-0.5">
                  <Layers className="w-4 h-4" />
                </div>
                <div>
                  <div className="text-xs font-bold text-white">Strictly Isolated Workspaces</div>
                  <p className="text-[11px] text-slate-300 leading-relaxed">
                    Every creator receives dedicated bot settings, sessions, and analytics.
                  </p>
                </div>
              </div>

              <div className="flex items-start gap-3 alix-stagger-2">
                <div className="w-8 h-8 rounded-xl bg-emerald-500/20 border border-emerald-400/25 flex items-center justify-center text-emerald-300 shrink-0 mt-0.5">
                  <Globe className="w-4 h-4" />
                </div>
                <div>
                  <div className="text-xs font-bold text-white">Custom Public Pairing Portal</div>
                  <p className="text-[11px] text-slate-300 leading-relaxed">
                    Share your own branded pairing URL with custom wallpaper and palette.
                  </p>
                </div>
              </div>

              <div className="flex items-start gap-3 alix-stagger-3">
                <div className="w-8 h-8 rounded-xl bg-indigo-500/20 border border-indigo-400/25 flex items-center justify-center text-indigo-300 shrink-0 mt-0.5">
                  <ShieldCheck className="w-4 h-4" />
                </div>
                <div>
                  <div className="text-xs font-bold text-white">Zero-Credential Handshake</div>
                  <p className="text-[11px] text-slate-300 leading-relaxed">
                    Link WhatsApp devices safely via Linked Devices pairing code or QR.
                  </p>
                </div>
              </div>
            </div>
          </aside>

          {/* RIGHT WORKSPACE COLUMN (first on mobile for immediate interaction) */}
          <section className="order-1 lg:order-2 lg:col-span-7 w-full alix-stagger-2">
            {isExistingCompletedAccount ? (
              /* ================= CLEAN LOGGED-IN ACTIVE SESSION CARD ================= */
              <div className="sigma-glass-card alix-card-lift rounded-3xl p-6 sm:p-9 space-y-6 text-center sigma-panel-enter">
                <div className="w-14 h-14 rounded-2xl bg-gradient-to-br from-[#0F172A] to-[#4338CA] flex items-center justify-center mx-auto text-white shadow-lg alix-float-slow">
                  <Bot className="w-7 h-7 text-emerald-300" />
                </div>

                <div className="space-y-2">
                  <div className="inline-flex items-center gap-1.5 text-xs font-bold text-[#059669]">
                    <CheckCircle2 className="w-4 h-4" />
                    <span>Active Session · @{activeUserHandle}</span>
                  </div>
                  <h2 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-[#0F172A]">
                    {initialBundle?.botConfig?.bot_name || 'Your Bot Workspace'}
                  </h2>
                  <p className="text-sm text-[#334155] max-w-md mx-auto">
                    Your isolated WhatsApp bot instance is active and ready at{' '}
                    <span className="font-semibold text-[#4338CA]">/pair/{activeSlug}</span>.
                  </p>
                </div>

                <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-center gap-3 pt-1">
                  <button
                    type="button"
                    onClick={onOpenDashboard}
                    className="sigma-primary-btn px-6 min-h-[46px] rounded-xl text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <LayoutDashboard className="w-4 h-4" />
                    <span>Open Studio</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenPublicPair(activeSlug)}
                    className="sigma-secondary-btn px-6 min-h-[46px] rounded-xl text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <ExternalLink className="w-4 h-4" />
                    <span>Pair Site</span>
                  </button>
                </div>

                <div className="pt-4 border-t border-slate-200/80 flex flex-wrap items-center justify-center gap-4 text-xs">
                  <button
                    type="button"
                    onClick={() => {
                      setShowSwitchAccountForm(true);
                      switchAuthTab('signup');
                    }}
                    className="inline-flex items-center gap-1.5 font-semibold text-[#4338CA] hover:text-[#312E81] min-h-[44px] px-2 cursor-pointer transition-colors"
                  >
                    <UserPlus className="w-3.5 h-3.5" />
                    <span>Create another account or switch account</span>
                  </button>
                </div>
              </div>
            ) : shouldShowAuthForms ? (
              /* ================= AUTHENTICATION SCREEN (CREATE ACCOUNT / LOGIN) ================= */
              <div
                className={`sigma-glass-card rounded-3xl p-6 sm:p-8 space-y-6 min-h-[520px] ${
                  shakeCard ? 'sigma-shake' : ''
                }`}
              >
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <div className="text-[11px] font-bold uppercase tracking-wider text-[#4338CA]">
                      Creator Access
                    </div>
                    <h2 className="text-xl sm:text-2xl font-extrabold tracking-tight text-[#0F172A]">
                      {authTab === 'login'
                        ? 'Sign In to Your Studio'
                        : authTab === 'forgot'
                          ? 'Reset Account Password'
                          : 'Create Your Bot Account'}
                    </h2>
                  </div>
                  <div className="w-10 h-10 rounded-xl bg-indigo-50 border border-indigo-200/80 flex items-center justify-center text-[#4338CA] shrink-0">
                    <Sparkles className="w-5 h-5" />
                  </div>
                </div>

                {token && showSwitchAccountForm && (
                  <div className="flex items-center justify-between gap-3 px-4 py-2.5 rounded-xl bg-[#F1F5F9] border border-[#CBD5E1] text-xs text-[#334155]">
                    <span>
                      Currently signed in as{' '}
                      <strong className="text-[#0F172A]">@{activeUserHandle}</strong>
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowSwitchAccountForm(false)}
                      className="font-bold text-[#4338CA] hover:underline cursor-pointer min-h-[36px]"
                    >
                      Back to Active Session
                    </button>
                  </div>
                )}

                {/* Sliding Pill Segmented Tabs */}
                <div
                  role="tablist"
                  aria-label="Authentication Mode"
                  className="relative grid grid-cols-2 p-1 rounded-xl bg-[#F1F5F9] border border-[#CBD5E1]"
                >
                  <div
                    aria-hidden="true"
                    className={`absolute top-1 bottom-1 left-1 w-[calc(50%-4px)] rounded-lg bg-[#0F172A] shadow-sm transition-transform duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] ${
                      authTab === 'login' || authTab === 'forgot'
                        ? 'translate-x-full'
                        : 'translate-x-0'
                    }`}
                  />
                  <button
                    type="button"
                    role="tab"
                    aria-selected={authTab === 'signup'}
                    onClick={() => switchAuthTab('signup')}
                    className={`relative z-10 min-h-[44px] rounded-lg text-xs sm:text-sm font-bold transition-colors duration-200 cursor-pointer ${
                      authTab === 'signup' ? 'text-white' : 'text-[#334155] hover:text-[#0F172A]'
                    }`}
                  >
                    Create Account
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={authTab === 'login' || authTab === 'forgot'}
                    onClick={() => switchAuthTab('login')}
                    className={`relative z-10 min-h-[44px] rounded-lg text-xs sm:text-sm font-bold transition-colors duration-200 cursor-pointer ${
                      authTab === 'login' || authTab === 'forgot'
                        ? 'text-white'
                        : 'text-[#334155] hover:text-[#0F172A]'
                    }`}
                  >
                    Login
                  </button>
                </div>

              {authError && (
                <div
                  role="alert"
                  className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-medium flex items-start gap-2.5 sigma-panel-enter"
                >
                  <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  <span>{authError}</span>
                </div>
              )}

              {authSuccessMsg && (
                <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-medium flex items-start gap-2.5 sigma-panel-enter">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                  <div>
                    <div>{authSuccessMsg}</div>
                    {demoResetCodeHint && (
                      <div className="mt-1 font-bold text-emerald-900">
                        Verification Code: {demoResetCodeHint}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* CREATE ACCOUNT FORM */}
              {authTab === 'signup' && (
                <form
                  key="tab-signup"
                  noValidate
                  autoComplete="off"
                  onSubmit={handleSignup}
                  className="space-y-4 sigma-panel-enter"
                >
                  <div className="space-y-1.5">
                    <label
                      htmlFor="signup-username"
                      className="block text-xs font-bold uppercase tracking-wider text-[#334155]"
                    >
                      Username
                    </label>
                    <div className="relative">
                      <User className="w-4 h-4 text-[#64748B] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        id="signup-username"
                        name="signup_username"
                        type="text"
                        autoComplete="off"
                        value={signupUsername}
                        onChange={(e) => {
                          setSignupUsername(
                            e.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, '')
                          );
                          if (fieldErrors.signupUsername) {
                            setFieldErrors((prev) => ({ ...prev, signupUsername: '' }));
                          }
                        }}
                        placeholder="your username"
                        className={`sigma-input w-full pl-10 pr-4 min-h-[46px] rounded-xl text-sm ${
                          fieldErrors.signupUsername ? 'sigma-input-error' : ''
                        }`}
                      />
                    </div>
                    {fieldErrors.signupUsername ? (
                      <p className="text-xs font-medium text-rose-600">
                        {fieldErrors.signupUsername}
                      </p>
                    ) : (
                      <p className="text-xs text-[#64748B]">
                        Your public pairing page will be hosted at{' '}
                        <span className="font-semibold text-[#4338CA]">
                          /pair/{signupUsername || 'username'}
                        </span>
                      </p>
                    )}
                  </div>

                  <div className="space-y-1.5">
                    <label
                      htmlFor="signup-email"
                      className="block text-xs font-bold uppercase tracking-wider text-[#334155]"
                    >
                      Email Address
                    </label>
                    <div className="relative">
                      <Mail className="w-4 h-4 text-[#64748B] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        id="signup-email"
                        name="signup_email"
                        type="email"
                        autoComplete="off"
                        value={signupEmail}
                        onChange={(e) => {
                          setSignupEmail(e.target.value);
                          if (fieldErrors.signupEmail) {
                            setFieldErrors((prev) => ({ ...prev, signupEmail: '' }));
                          }
                        }}
                        placeholder="you@example.com"
                        className={`sigma-input w-full pl-10 pr-4 min-h-[46px] rounded-xl text-sm ${
                          fieldErrors.signupEmail ? 'sigma-input-error' : ''
                        }`}
                      />
                    </div>
                    {fieldErrors.signupEmail && (
                      <p className="text-xs font-medium text-rose-600">{fieldErrors.signupEmail}</p>
                    )}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="space-y-1.5">
                      <label
                        htmlFor="signup-password"
                        className="block text-xs font-bold uppercase tracking-wider text-[#334155]"
                      >
                        Password
                      </label>
                      <div className="relative">
                        <Lock className="w-4 h-4 text-[#64748B] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          id="signup-password"
                          name="signup_password"
                          type={showSignupPassword ? 'text' : 'password'}
                          autoComplete="new-password"
                          value={signupPassword}
                          onChange={(e) => {
                            setSignupPassword(e.target.value);
                            if (fieldErrors.signupPassword) {
                              setFieldErrors((prev) => ({ ...prev, signupPassword: '' }));
                            }
                          }}
                          placeholder="Min. 6 characters"
                          className={`sigma-input w-full pl-10 pr-11 min-h-[46px] rounded-xl text-sm ${
                            fieldErrors.signupPassword ? 'sigma-input-error' : ''
                          }`}
                        />
                        <button
                          type="button"
                          onClick={() => setShowSignupPassword((v) => !v)}
                          aria-label={showSignupPassword ? 'Hide password' : 'Show password'}
                          className="absolute right-1 top-1/2 -translate-y-1/2 min-w-[40px] min-h-[40px] flex items-center justify-center text-[#64748B] hover:text-[#0F172A] cursor-pointer"
                        >
                          {showSignupPassword ? (
                            <EyeOff className="w-4 h-4" />
                          ) : (
                            <Eye className="w-4 h-4" />
                          )}
                        </button>
                      </div>
                      {fieldErrors.signupPassword && (
                        <p className="text-xs font-medium text-rose-600">
                          {fieldErrors.signupPassword}
                        </p>
                      )}
                    </div>

                    <div className="space-y-1.5">
                      <label
                        htmlFor="signup-confirm-password"
                        className="block text-xs font-bold uppercase tracking-wider text-[#334155]"
                      >
                        Confirm Password
                      </label>
                      <div className="relative">
                        <Lock className="w-4 h-4 text-[#64748B] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          id="signup-confirm-password"
                          name="signup_confirm_password"
                          type={showSignupConfirmPassword ? 'text' : 'password'}
                          autoComplete="new-password"
                          value={signupConfirmPassword}
                          onChange={(e) => {
                            setSignupConfirmPassword(e.target.value);
                            if (fieldErrors.signupConfirmPassword) {
                              setFieldErrors((prev) => ({ ...prev, signupConfirmPassword: '' }));
                            }
                          }}
                          placeholder="Re-enter password"
                          className={`sigma-input w-full pl-10 pr-11 min-h-[46px] rounded-xl text-sm ${
                            fieldErrors.signupConfirmPassword ? 'sigma-input-error' : ''
                          }`}
                        />
                        <button
                          type="button"
                          onClick={() => setShowSignupConfirmPassword((v) => !v)}
                          aria-label={
                            showSignupConfirmPassword
                              ? 'Hide confirm password'
                              : 'Show confirm password'
                          }
                          className="absolute right-1 top-1/2 -translate-y-1/2 min-w-[40px] min-h-[40px] flex items-center justify-center text-[#64748B] hover:text-[#0F172A] cursor-pointer"
                        >
                          {showSignupConfirmPassword ? (
                            <EyeOff className="w-4 h-4" />
                          ) : (
                            <Eye className="w-4 h-4" />
                          )}
                        </button>
                      </div>
                      {fieldErrors.signupConfirmPassword && (
                        <p className="text-xs font-medium text-rose-600">
                          {fieldErrors.signupConfirmPassword}
                        </p>
                      )}
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={authLoading}
                    className="sigma-primary-btn w-full min-h-[48px] px-5 rounded-xl font-bold text-sm flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
                  >
                    {authLoading ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>Creating Account...</span>
                      </>
                    ) : (
                      <>
                        <span>Continue to Bot Setup</span>
                        <ArrowRight className="w-4 h-4" />
                      </>
                    )}
                  </button>

                  {/* Clean 5-step inline roadmap strip */}
                  <div className="pt-3 border-t border-slate-200/80 flex flex-wrap items-center justify-between gap-2 text-[11px] font-semibold text-[#64748B]">
                    {['1. Identity', '2. WhatsApp', '3. Logo', '4. Channel', '5. Launch'].map(
                      (label, idx, arr) => (
                        <React.Fragment key={label}>
                          <span className="text-[#334155]">{label}</span>
                          {idx < arr.length - 1 && (
                            <span aria-hidden="true" className="text-slate-300">
                              ·
                            </span>
                          )}
                        </React.Fragment>
                      )
                    )}
                  </div>
                </form>
              )}

              {/* LOGIN FORM */}
              {authTab === 'login' && (
                <form
                  key="tab-login"
                  noValidate
                  onSubmit={handleLogin}
                  className="space-y-4 sigma-panel-enter"
                >
                  <div className="space-y-1.5">
                    <label
                      htmlFor="login-identifier"
                      className="block text-xs font-bold uppercase tracking-wider text-[#334155]"
                    >
                      Email or Username
                    </label>
                    <div className="relative">
                      <User className="w-4 h-4 text-[#64748B] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        id="login-identifier"
                        name="login_identifier"
                        type="text"
                        autoComplete="username"
                        value={loginIdentifier}
                        onChange={(e) => {
                          setLoginIdentifier(e.target.value);
                          if (fieldErrors.loginIdentifier) {
                            setFieldErrors((prev) => ({ ...prev, loginIdentifier: '' }));
                          }
                        }}
                        placeholder="you@example.com or username"
                        className={`sigma-input w-full pl-10 pr-4 min-h-[46px] rounded-xl text-sm ${
                          fieldErrors.loginIdentifier ? 'sigma-input-error' : ''
                        }`}
                      />
                    </div>
                    {fieldErrors.loginIdentifier && (
                      <p className="text-xs font-medium text-rose-600">
                        {fieldErrors.loginIdentifier}
                      </p>
                    )}
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <label
                        htmlFor="login-password"
                        className="block text-xs font-bold uppercase tracking-wider text-[#334155]"
                      >
                        Password
                      </label>
                      <button
                        type="button"
                        onClick={() => switchAuthTab('forgot')}
                        className="text-xs font-semibold text-[#4338CA] hover:text-[#312E81] hover:underline cursor-pointer"
                      >
                        Forgot Password?
                      </button>
                    </div>
                    <div className="relative">
                      <Lock className="w-4 h-4 text-[#64748B] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        id="login-password"
                        name="login_password"
                        type={showLoginPassword ? 'text' : 'password'}
                        autoComplete="current-password"
                        value={loginPassword}
                        onChange={(e) => {
                          setLoginPassword(e.target.value);
                          if (fieldErrors.loginPassword) {
                            setFieldErrors((prev) => ({ ...prev, loginPassword: '' }));
                          }
                        }}
                        placeholder="Enter your password"
                        className={`sigma-input w-full pl-10 pr-11 min-h-[46px] rounded-xl text-sm ${
                          fieldErrors.loginPassword ? 'sigma-input-error' : ''
                        }`}
                      />
                      <button
                        type="button"
                        onClick={() => setShowLoginPassword((v) => !v)}
                        aria-label={showLoginPassword ? 'Hide password' : 'Show password'}
                        className="absolute right-1 top-1/2 -translate-y-1/2 min-w-[40px] min-h-[40px] flex items-center justify-center text-[#64748B] hover:text-[#0F172A] cursor-pointer"
                      >
                        {showLoginPassword ? (
                          <EyeOff className="w-4 h-4" />
                        ) : (
                          <Eye className="w-4 h-4" />
                        )}
                      </button>
                    </div>
                    {fieldErrors.loginPassword && (
                      <p className="text-xs font-medium text-rose-600">
                        {fieldErrors.loginPassword}
                      </p>
                    )}
                  </div>

                  <button
                    type="submit"
                    disabled={authLoading}
                    className="sigma-primary-btn w-full min-h-[48px] px-5 rounded-xl font-bold text-sm flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
                  >
                    {authLoading ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>Signing In...</span>
                      </>
                    ) : (
                      <>
                        <span>Sign In to Studio</span>
                        <ArrowRight className="w-4 h-4" />
                      </>
                    )}
                  </button>
                </form>
              )}

              {/* FORGOT PASSWORD FORM */}
              {authTab === 'forgot' && (
                <form
                  key="tab-forgot"
                  noValidate
                  onSubmit={handleForgotPassword}
                  className="space-y-4 sigma-panel-enter"
                >
                  <div className="space-y-1.5">
                    <label
                      htmlFor="forgot-email"
                      className="block text-xs font-bold uppercase tracking-wider text-[#334155]"
                    >
                      Registered Email Address
                    </label>
                    <input
                      id="forgot-email"
                      type="email"
                      value={forgotEmail}
                      onChange={(e) => setForgotEmail(e.target.value)}
                      placeholder="you@example.com"
                      className={`sigma-input w-full px-4 min-h-[46px] rounded-xl text-sm ${
                        fieldErrors.forgotEmail ? 'sigma-input-error' : ''
                      }`}
                    />
                    {fieldErrors.forgotEmail && (
                      <p className="text-xs font-medium text-rose-600">{fieldErrors.forgotEmail}</p>
                    )}
                  </div>

                  {resetStage === 'confirm' && (
                    <>
                      <div className="space-y-1.5">
                        <label
                          htmlFor="reset-code"
                          className="block text-xs font-bold uppercase tracking-wider text-[#334155]"
                        >
                          6-Digit Verification Code
                        </label>
                        <input
                          id="reset-code"
                          type="text"
                          value={resetCode}
                          onChange={(e) => setResetCode(e.target.value)}
                          placeholder="123456"
                          className={`sigma-input w-full px-4 min-h-[46px] rounded-xl text-sm ${
                            fieldErrors.resetCode ? 'sigma-input-error' : ''
                          }`}
                        />
                        {fieldErrors.resetCode && (
                          <p className="text-xs font-medium text-rose-600">
                            {fieldErrors.resetCode}
                          </p>
                        )}
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div className="space-y-1.5">
                          <label
                            htmlFor="forgot-new-password"
                            className="block text-xs font-bold uppercase tracking-wider text-[#334155]"
                          >
                            New Password
                          </label>
                          <div className="relative">
                            <input
                              id="forgot-new-password"
                              type={showForgotNewPassword ? 'text' : 'password'}
                              value={forgotNewPassword}
                              onChange={(e) => setForgotNewPassword(e.target.value)}
                              placeholder="Min. 6 characters"
                              className={`sigma-input w-full pl-4 pr-11 min-h-[46px] rounded-xl text-sm ${
                                fieldErrors.forgotNewPassword ? 'sigma-input-error' : ''
                              }`}
                            />
                            <button
                              type="button"
                              onClick={() => setShowForgotNewPassword((v) => !v)}
                              aria-label={
                                showForgotNewPassword ? 'Hide password' : 'Show password'
                              }
                              className="absolute right-1 top-1/2 -translate-y-1/2 min-w-[40px] min-h-[40px] flex items-center justify-center text-[#64748B] hover:text-[#0F172A] cursor-pointer"
                            >
                              {showForgotNewPassword ? (
                                <EyeOff className="w-4 h-4" />
                              ) : (
                                <Eye className="w-4 h-4" />
                              )}
                            </button>
                          </div>
                          {fieldErrors.forgotNewPassword && (
                            <p className="text-xs font-medium text-rose-600">
                              {fieldErrors.forgotNewPassword}
                            </p>
                          )}
                        </div>
                        <div className="space-y-1.5">
                          <label
                            htmlFor="forgot-confirm-password"
                            className="block text-xs font-bold uppercase tracking-wider text-[#334155]"
                          >
                            Confirm New Password
                          </label>
                          <div className="relative">
                            <input
                              id="forgot-confirm-password"
                              type={showForgotConfirmPassword ? 'text' : 'password'}
                              value={forgotConfirmPassword}
                              onChange={(e) => setForgotConfirmPassword(e.target.value)}
                              placeholder="Re-enter password"
                              className={`sigma-input w-full pl-4 pr-11 min-h-[46px] rounded-xl text-sm ${
                                fieldErrors.forgotConfirmPassword ? 'sigma-input-error' : ''
                              }`}
                            />
                            <button
                              type="button"
                              onClick={() => setShowForgotConfirmPassword((v) => !v)}
                              aria-label={
                                showForgotConfirmPassword ? 'Hide password' : 'Show password'
                              }
                              className="absolute right-1 top-1/2 -translate-y-1/2 min-w-[40px] min-h-[40px] flex items-center justify-center text-[#64748B] hover:text-[#0F172A] cursor-pointer"
                            >
                              {showForgotConfirmPassword ? (
                                <EyeOff className="w-4 h-4" />
                              ) : (
                                <Eye className="w-4 h-4" />
                              )}
                            </button>
                          </div>
                          {fieldErrors.forgotConfirmPassword && (
                            <p className="text-xs font-medium text-rose-600">
                              {fieldErrors.forgotConfirmPassword}
                            </p>
                          )}
                        </div>
                      </div>
                    </>
                  )}

                  <div className="flex items-center justify-between gap-3 pt-2">
                    <button
                      type="button"
                      onClick={() => {
                        switchAuthTab('login');
                        setResetStage('request');
                      }}
                      className="sigma-secondary-btn px-4 min-h-[44px] rounded-xl text-xs font-bold cursor-pointer"
                    >
                      Back to Login
                    </button>
                    <button
                      type="submit"
                      disabled={authLoading}
                      className="sigma-primary-btn px-5 min-h-[44px] rounded-xl font-bold text-xs cursor-pointer"
                    >
                      {resetStage === 'request' ? 'Send Reset Code' : 'Reset Password'}
                    </button>
                  </div>
                </form>
              )}
            </div>
        ) : createdLinks ? (
          /* ================= TWO PERSONALIZED LINKS SUCCESS SCREEN ================= */
          <div className="sigma-glass-card rounded-3xl p-6 sm:p-8 space-y-6 sigma-panel-enter">
            <div className="text-center space-y-2">
              <div className="w-14 h-14 rounded-2xl bg-emerald-50 border border-emerald-200 flex items-center justify-center mx-auto text-emerald-600">
                <CheckCircle2 className="w-8 h-8" />
              </div>
              <h2 className="text-2xl sm:text-3xl font-extrabold text-[#0F172A] tracking-tight">
                Your Bot Platform Is Live!
              </h2>
              <p className="text-sm text-[#334155] max-w-md mx-auto">
                <span className="font-bold text-[#0F172A]">{botName}</span> has been provisioned with
                isolated multi-tenant settings. Save your two personalized links below:
              </p>
            </div>

            <div className="grid grid-cols-1 gap-4">
              {/* LINK 1: PUBLIC PAIRING WEBSITE */}
              <div className="rounded-2xl bg-white border border-slate-200 p-5 space-y-3 shadow-sm">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-extrabold uppercase tracking-wider text-[#4338CA]">
                    Link 1 · Public Pairing Portal
                  </span>
                  <span className="text-xs text-[#64748B]">Share with visitors</span>
                </div>
                <div className="text-sm sm:text-base font-bold text-[#0F172A] break-all">
                  {originUrl}
                  {createdLinks.publicPairPath}
                </div>
                <p className="text-xs text-[#334155]">
                  Your branded public page where visitors can view your custom bot name, logo,
                  theme, and link their WhatsApp device.
                </p>
                <div className="flex flex-wrap items-center gap-2.5 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard.writeText(`${originUrl}${createdLinks.publicPairPath}`);
                      setCopiedKey('pair');
                      showNotice('Public pairing link copied!');
                      setTimeout(() => setCopiedKey(null), 2000);
                    }}
                    className="sigma-secondary-btn px-4 min-h-[44px] rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    {copiedKey === 'pair' ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-600" />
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
                    className="sigma-primary-btn px-4 min-h-[44px] rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <span>Open Pair Site</span>
                    <ExternalLink className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {/* LINK 2: PRIVATE STUDIO DASHBOARD */}
              <div className="rounded-2xl bg-white border border-slate-200 p-5 space-y-3 shadow-sm">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-extrabold uppercase tracking-wider text-[#0F172A]">
                    Link 2 · Private Studio Dashboard
                  </span>
                  <span className="text-xs text-[#64748B]">Owner access only</span>
                </div>
                <div className="text-sm sm:text-base font-bold text-[#0F172A] break-all">
                  {originUrl}
                  {createdLinks.dashboardPath}
                </div>
                <p className="text-xs text-[#334155]">
                  Your private Studio to customize your pairing site theme, wallpaper, referrals,
                  WhatsApp channel, and bot settings.
                </p>
                <div className="flex flex-wrap items-center gap-2.5 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard.writeText(`${originUrl}${createdLinks.dashboardPath}`);
                      setCopiedKey('dash');
                      showNotice('Studio URL copied!');
                      setTimeout(() => setCopiedKey(null), 2000);
                    }}
                    className="sigma-secondary-btn px-4 min-h-[44px] rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    {copiedKey === 'dash' ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-600" />
                        <span>Copied Studio URL</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        <span>Copy Studio URL</span>
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={onOpenDashboard}
                    className="sigma-primary-btn px-4 min-h-[44px] rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <LayoutDashboard className="w-3.5 h-3.5" />
                    <span>Open Studio</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        ) : (
          /* ================= 5-STEP BOT CREATION WIZARD ================= */
          <div className="space-y-6">
            {/* Stepper Progress Header */}
            <div className="sigma-glass-card rounded-2xl p-5">
              <div className="flex items-center justify-between mb-3">
                <span className="text-xs uppercase tracking-wider text-[#4338CA] font-extrabold tabular-nums">
                  Step {wizardStep} of 5
                </span>
                <span className="text-xs text-[#334155] font-bold">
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
                    className={`h-2.5 rounded-full transition-colors duration-200 ${
                      step <= wizardStep
                        ? 'bg-gradient-to-r from-[#0F172A] via-[#4338CA] to-[#059669] cursor-pointer'
                        : 'bg-slate-200'
                    }`}
                    aria-label={`Go to step ${step}`}
                  />
                ))}
              </div>
            </div>

            {/* Wizard Body Card */}
            <div
              className={`sigma-glass-card rounded-3xl p-6 sm:p-8 space-y-6 ${
                shakeCard ? 'sigma-shake' : ''
              }`}
            >
              {wizardError && (
                <div
                  role="alert"
                  className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-medium flex items-start gap-2.5 sigma-panel-enter"
                >
                  <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  <span>{wizardError}</span>
                </div>
              )}

              {/* STEP 1: BOT INFORMATION */}
              {wizardStep === 1 && (
                <div key="wizard-step-1" className="space-y-5 sigma-panel-enter">
                  <div>
                    <h2 className="text-xl font-extrabold text-[#0F172A]">
                      Step 1 — Bot Information
                    </h2>
                    <p className="text-xs sm:text-sm text-[#334155] mt-1">
                      Define your custom bot identity, owner display name, and public pairing URL
                      slug.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="space-y-1.5">
                      <label
                        htmlFor="wiz-bot-name"
                        className="block text-xs font-bold uppercase tracking-wider text-[#334155]"
                      >
                        Custom Bot Name *
                      </label>
                      <input
                        id="wiz-bot-name"
                        type="text"
                        value={botName}
                        onChange={(e) => {
                          setBotName(e.target.value);
                          if (fieldErrors.botName) {
                            setFieldErrors((p) => ({ ...p, botName: '' }));
                          }
                        }}
                        placeholder="e.g. ALIX PRO BOT"
                        className={`sigma-input w-full px-4 min-h-[46px] rounded-xl text-sm ${
                          fieldErrors.botName ? 'sigma-input-error' : ''
                        }`}
                      />
                      {fieldErrors.botName && (
                        <p className="text-xs font-medium text-rose-600">{fieldErrors.botName}</p>
                      )}
                    </div>

                    <div className="space-y-1.5">
                      <label
                        htmlFor="wiz-owner-name"
                        className="block text-xs font-bold uppercase tracking-wider text-[#334155]"
                      >
                        Owner Name *
                      </label>
                      <input
                        id="wiz-owner-name"
                        type="text"
                        value={ownerName}
                        onChange={(e) => {
                          setOwnerName(e.target.value);
                          if (fieldErrors.ownerName) {
                            setFieldErrors((p) => ({ ...p, ownerName: '' }));
                          }
                        }}
                        placeholder="e.g. Alex Carter"
                        className={`sigma-input w-full px-4 min-h-[46px] rounded-xl text-sm ${
                          fieldErrors.ownerName ? 'sigma-input-error' : ''
                        }`}
                      />
                      {fieldErrors.ownerName && (
                        <p className="text-xs font-medium text-rose-600">{fieldErrors.ownerName}</p>
                      )}
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label
                      htmlFor="wiz-custom-slug"
                      className="block text-xs font-bold uppercase tracking-wider text-[#334155]"
                    >
                      Custom Pairing Slug *
                    </label>
                    <div
                      className={`flex items-center rounded-xl bg-white border overflow-hidden focus-within:border-[#4338CA] ${
                        fieldErrors.customSlug ? 'border-rose-500' : 'border-[#CBD5E1]'
                      }`}
                    >
                      <span className="px-3.5 min-h-[46px] flex items-center text-xs font-bold text-[#64748B] bg-[#F1F5F9] border-r border-[#CBD5E1] select-none">
                        /pair/
                      </span>
                      <input
                        id="wiz-custom-slug"
                        type="text"
                        value={customSlug}
                        onChange={(e) => {
                          setCustomSlug(sanitizeSlugDraft(e.target.value));
                          if (fieldErrors.customSlug) {
                            setFieldErrors((p) => ({ ...p, customSlug: '' }));
                          }
                        }}
                        placeholder="your-custom-slug"
                        className="flex-1 px-3.5 min-h-[46px] bg-transparent focus:outline-none text-sm font-semibold text-[#4338CA]"
                      />
                    </div>
                    {fieldErrors.customSlug && (
                      <p className="text-xs font-medium text-rose-600">{fieldErrors.customSlug}</p>
                    )}
                  </div>

                  <div className="space-y-1.5">
                    <label
                      htmlFor="wiz-description"
                      className="block text-xs font-bold uppercase tracking-wider text-[#334155]"
                    >
                      Bot Description
                    </label>
                    <textarea
                      id="wiz-description"
                      rows={3}
                      value={description}
                      onChange={(e) => setDescription(e.target.value)}
                      placeholder="Describe what your WhatsApp bot does for visitors on your pairing page..."
                      className="sigma-input w-full px-4 py-3 rounded-xl text-sm"
                    />
                  </div>
                </div>
              )}

              {/* STEP 2: WHATSAPP CONFIGURATION */}
              {wizardStep === 2 && (
                <div key="wizard-step-2" className="space-y-5 sigma-panel-enter">
                  <div>
                    <h2 className="text-xl font-extrabold text-[#0F172A]">
                      Step 2 — WhatsApp Configuration
                    </h2>
                    <p className="text-xs sm:text-sm text-[#334155] mt-1">
                      Enter the owner WhatsApp number including country code and select your
                      connection method.
                    </p>
                  </div>

                  <div className="space-y-1.5">
                    <label
                      htmlFor="wiz-wa-number"
                      className="block text-xs font-bold uppercase tracking-wider text-[#334155]"
                    >
                      Owner WhatsApp Number (With Country Code) *
                    </label>
                    <div className="relative">
                      <Phone className="w-4 h-4 text-[#64748B] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        id="wiz-wa-number"
                        type="tel"
                        value={whatsappNumber}
                        onChange={(e) => {
                          setWhatsappNumber(e.target.value);
                          if (fieldErrors.whatsappNumber) {
                            setFieldErrors((p) => ({ ...p, whatsappNumber: '' }));
                          }
                        }}
                        placeholder="e.g. 923001234567"
                        className={`sigma-input w-full pl-10 pr-4 min-h-[46px] rounded-xl text-sm ${
                          fieldErrors.whatsappNumber ? 'sigma-input-error' : ''
                        }`}
                      />
                    </div>
                    {fieldErrors.whatsappNumber ? (
                      <p className="text-xs font-medium text-rose-600">
                        {fieldErrors.whatsappNumber}
                      </p>
                    ) : (
                      <p className="text-xs text-[#64748B]">
                        Include country code without + or spaces (e.g. 923001234567).
                      </p>
                    )}
                  </div>

                  <div className="space-y-2">
                    <span className="block text-xs font-bold uppercase tracking-wider text-[#334155]">
                      Authorized Connection Method
                    </span>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <button
                        type="button"
                        onClick={() => setConnectionMode('companion_pairing')}
                        className={`p-4 rounded-2xl border text-left transition cursor-pointer ${
                          connectionMode === 'companion_pairing'
                            ? 'bg-indigo-50/90 border-[#4338CA] text-[#0F172A] shadow-sm'
                            : 'bg-white border-slate-200 text-[#334155] hover:border-slate-300'
                        }`}
                      >
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-extrabold text-[#0F172A]">
                            8-Digit Companion Pairing
                          </span>
                          <KeyRound className="w-4 h-4 text-[#4338CA]" />
                        </div>
                        <p className="text-xs text-[#334155] mt-1.5">
                          Official WhatsApp Linked Devices 8-digit pairing handshake via your{' '}
                          <span className="font-semibold text-[#4338CA]">/pair/{customSlug}</span>{' '}
                          portal.
                        </p>
                      </button>

                      <button
                        type="button"
                        onClick={() => setConnectionMode('cloud_api')}
                        className={`p-4 rounded-2xl border text-left transition cursor-pointer ${
                          connectionMode === 'cloud_api'
                            ? 'bg-indigo-50/90 border-[#4338CA] text-[#0F172A] shadow-sm'
                            : 'bg-white border-slate-200 text-[#334155] hover:border-slate-300'
                        }`}
                      >
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-extrabold text-[#0F172A]">
                            WhatsApp Business Cloud Mode
                          </span>
                          <ShieldCheck className="w-4 h-4 text-[#059669]" />
                        </div>
                        <p className="text-xs text-[#334155] mt-1.5">
                          Authorized WhatsApp Business integration with isolated session routing.
                        </p>
                      </button>
                    </div>
                  </div>

                  {/* Optional Default Custom 8-Char Pairing Code */}
                  <div className="p-4 rounded-2xl bg-white border border-slate-200 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <label
                          htmlFor="wiz-custom-pair-code"
                          className="block text-xs font-bold uppercase tracking-wider text-[#0F172A]"
                        >
                          Default Custom 8-Character Pairing Code (Optional)
                        </label>
                        <p className="text-xs text-[#64748B] mt-0.5">
                          Set your own 8-character code (e.g. MYBOT123) so anyone pairing through
                          your link gets this code automatically.
                        </p>
                      </div>
                      {customPairingCode && (
                        <button
                          type="button"
                          onClick={() => {
                            setCustomPairingCode('');
                            if (fieldErrors.customPairingCode) {
                              setFieldErrors((p) => ({ ...p, customPairingCode: '' }));
                            }
                          }}
                          className="text-xs font-bold text-rose-600 hover:underline cursor-pointer min-h-[36px] px-2"
                        >
                          Use Random Code
                        </button>
                      )}
                    </div>
                    <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
                      <div className="relative flex-1">
                        <KeyRound className="w-4 h-4 text-[#64748B] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          id="wiz-custom-pair-code"
                          type="text"
                          maxLength={8}
                          value={customPairingCode}
                          onChange={(e) => {
                            const next = e.target.value
                              .toUpperCase()
                              .replace(/[^A-Z0-9]/g, '')
                              .slice(0, 8);
                            setCustomPairingCode(next);
                            if (fieldErrors.customPairingCode) {
                              setFieldErrors((p) => ({ ...p, customPairingCode: '' }));
                            }
                          }}
                          placeholder="e.g. AL1XBOT1 (leave blank for random)"
                          className={`sigma-input w-full pl-10 pr-4 min-h-[46px] rounded-xl text-sm font-mono uppercase tracking-wider ${
                            fieldErrors.customPairingCode ? 'sigma-input-error' : ''
                          }`}
                        />
                      </div>
                      {customPairingCode.trim().length >= 3 && (
                        <div className="px-3.5 py-2.5 rounded-xl bg-indigo-50 border border-indigo-200 text-xs font-mono font-bold text-[#4338CA] shrink-0">
                          Preview: {formatPairingCode(sanitizePairingCode(customPairingCode))}
                        </div>
                      )}
                    </div>
                    {fieldErrors.customPairingCode ? (
                      <p className="text-xs font-medium text-rose-600">
                        {fieldErrors.customPairingCode}
                      </p>
                    ) : normalizePairingCodeDraft(customPairingCode).adjusted ? (
                      <p className="text-[11px] font-medium text-[#4338CA]">
                        WhatsApp keypad note: letters 0/O become 8, I becomes 1, and U becomes V so
                        your code always works on WhatsApp.
                      </p>
                    ) : null}
                  </div>

                  <div className="p-4 rounded-xl bg-indigo-50/80 border border-indigo-200 text-xs text-[#0F172A] flex items-start gap-3">
                    <ShieldCheck className="w-5 h-5 text-[#4338CA] shrink-0 mt-0.5" />
                    <div>
                      <div className="font-bold">Zero-Credential Security Guarantee</div>
                      <div className="text-[#334155] mt-0.5">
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
                <div key="wizard-step-3" className="space-y-5 sigma-panel-enter">
                  <div>
                    <h2 className="text-xl font-extrabold text-[#0F172A]">Step 3 — Bot Logo</h2>
                    <p className="text-xs sm:text-sm text-[#334155] mt-1">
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

                  <div className="rounded-2xl bg-white border border-dashed border-slate-300 p-6 flex flex-col items-center justify-center text-center space-y-4">
                    {logoUrl ? (
                      <>
                        <img
                          src={logoUrl}
                          alt="Bot Logo Preview"
                          className="w-28 h-28 rounded-2xl object-cover border-2 border-[#4338CA] shadow-md"
                        />
                        <div className="flex flex-wrap items-center justify-center gap-2.5">
                          <button
                            type="button"
                            onClick={() => fileInputRef.current?.click()}
                            className="sigma-secondary-btn px-4 min-h-[44px] rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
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
                            className="px-4 min-h-[44px] rounded-xl bg-rose-50 hover:bg-rose-100 border border-rose-200 text-xs font-bold text-rose-700 inline-flex items-center gap-1.5 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>Remove Logo</span>
                          </button>
                        </div>
                      </>
                    ) : (
                      <>
                        <div className="w-16 h-16 rounded-2xl bg-[#F1F5F9] border border-slate-200 flex items-center justify-center text-[#64748B]">
                          <ImageIcon className="w-8 h-8" />
                        </div>
                        <div className="space-y-1">
                          <div className="text-sm font-bold text-[#0F172A]">
                            Upload your Bot Logo image
                          </div>
                          <div className="text-xs text-[#64748B]">
                            Supports PNG, JPG, JPEG, and WEBP (max 5 MB)
                          </div>
                        </div>
                        <div className="flex flex-wrap items-center justify-center gap-3">
                          <button
                            type="button"
                            onClick={() => fileInputRef.current?.click()}
                            className="sigma-primary-btn px-4 min-h-[44px] rounded-xl font-bold text-xs inline-flex items-center gap-1.5 cursor-pointer"
                          >
                            <Upload className="w-3.5 h-3.5" />
                            <span>Choose Image File</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setWizardStep(4)}
                            className="sigma-secondary-btn px-4 min-h-[44px] rounded-xl text-xs font-bold cursor-pointer"
                          >
                            Skip This Step
                          </button>
                        </div>
                      </>
                    )}
                  </div>

                  {/* Pairing Website Design Template Picker */}
                  <div className="space-y-2.5 pt-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h3 className="text-sm font-extrabold text-[#0F172A]">
                          Choose Your Pairing Website Template
                        </h3>
                        <p className="text-xs text-[#64748B]">
                          Visitors on /pair/{customSlug || 'your-bot'} get animated QR scan &amp;
                          8-digit code pairing in this style.
                        </p>
                      </div>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      {TENANT_STUDIO_PRESETS.map((preset) => {
                        const selected = selectedPresetKey === preset.key;
                        return (
                          <button
                            key={preset.key}
                            type="button"
                            onClick={() => setSelectedPresetKey(preset.key)}
                            className={`p-3 rounded-xl border text-left transition cursor-pointer flex items-center justify-between gap-2.5 ${
                              selected
                                ? 'bg-indigo-50/90 border-[#4338CA] text-[#0F172A] shadow-sm ring-1 ring-[#4338CA]/30'
                                : 'bg-white border-slate-200 text-[#334155] hover:border-slate-300'
                            }`}
                          >
                            <div className="min-w-0">
                              <div className="text-xs font-extrabold text-[#0F172A] truncate">
                                {preset.name}
                              </div>
                              <div className="text-[11px] text-[#64748B] truncate mt-0.5">
                                {preset.theme_mode === 'light' ? 'Light' : 'Dark'} · {preset.tagline}
                              </div>
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                              <span
                                style={{ backgroundColor: preset.primary_color }}
                                className="w-4 h-4 rounded-full border border-slate-300"
                              />
                              <span
                                style={{ backgroundColor: preset.secondary_color }}
                                className="w-4 h-4 rounded-full border border-slate-300"
                              />
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}

              {/* STEP 4: WHATSAPP CHANNEL */}
              {wizardStep === 4 && (
                <div key="wizard-step-4" className="space-y-5 sigma-panel-enter">
                  <div>
                    <h2 className="text-xl font-extrabold text-[#0F172A]">
                      Step 4 — WhatsApp Channel
                    </h2>
                    <p className="text-xs sm:text-sm text-[#334155] mt-1">
                      Link your official WhatsApp Channel URL for channel badge forwarding and your
                      public pairing page banner.
                    </p>
                  </div>

                  <div className="space-y-2">
                    <label
                      htmlFor="wiz-channel-url"
                      className="block text-xs font-bold uppercase tracking-wider text-[#334155]"
                    >
                      WhatsApp Channel URL (Optional)
                    </label>
                    <div className="flex flex-col sm:flex-row gap-2.5">
                      <div className="relative flex-1">
                        <Link2 className="w-4 h-4 text-[#64748B] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          id="wiz-channel-url"
                          type="url"
                          disabled={!isEditingChannel && Boolean(channelPreview?.valid)}
                          value={channelUrl}
                          onChange={(e) => {
                            setChannelUrl(e.target.value);
                            setChannelPreview(null);
                            if (fieldErrors.channelUrl) {
                              setFieldErrors((p) => ({ ...p, channelUrl: '' }));
                            }
                          }}
                          placeholder="https://whatsapp.com/channel/0029Va..."
                          className={`sigma-input w-full pl-10 pr-4 min-h-[46px] rounded-xl text-sm disabled:opacity-60 ${
                            fieldErrors.channelUrl ? 'sigma-input-error' : ''
                          }`}
                        />
                      </div>
                      {!isEditingChannel && channelPreview?.valid ? (
                        <button
                          type="button"
                          onClick={() => setIsEditingChannel(true)}
                          className="sigma-secondary-btn px-4 min-h-[46px] rounded-xl text-xs font-bold shrink-0 cursor-pointer"
                        >
                          Edit Channel Link
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={validatingChannel || !channelUrl.trim()}
                          onClick={handleValidateChannel}
                          className="sigma-secondary-btn px-4 min-h-[46px] rounded-xl text-xs font-bold shrink-0 inline-flex items-center justify-center gap-1.5 disabled:opacity-50 cursor-pointer"
                        >
                          {validatingChannel ? (
                            <>
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              <span>Validating...</span>
                            </>
                          ) : (
                            <>
                              <CheckCircle2 className="w-3.5 h-3.5 text-[#4338CA]" />
                              <span>Validate &amp; Preview</span>
                            </>
                          )}
                        </button>
                      )}
                    </div>
                    {fieldErrors.channelUrl && (
                      <p className="text-xs font-medium text-rose-600">{fieldErrors.channelUrl}</p>
                    )}
                  </div>

                  {channelPreview && channelPreview.valid && (
                    <div className="rounded-2xl bg-emerald-50 border border-emerald-200 p-4 flex items-center justify-between gap-4">
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-10 h-10 rounded-xl bg-white border border-emerald-200 flex items-center justify-center text-emerald-600 shrink-0">
                          <MessageSquare className="w-5 h-5" />
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-bold text-[#0F172A] truncate">
                              {channelPreview.name}
                            </span>
                            <span className="text-[10px] font-extrabold uppercase tracking-wide text-emerald-700">
                              Verified
                            </span>
                          </div>
                          <div className="text-xs text-[#334155] truncate mt-0.5">
                            Invite Code: {channelPreview.inviteCode}
                            {channelPreview.jid ? ` · JID: ${channelPreview.jid}` : ''}
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setIsEditingChannel(true)}
                        className="text-xs text-[#4338CA] hover:underline font-bold shrink-0 cursor-pointer"
                      >
                        Edit
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* STEP 5: REVIEW AND CREATE */}
              {wizardStep === 5 && (
                <div key="wizard-step-5" className="space-y-5 sigma-panel-enter">
                  <div>
                    <h2 className="text-xl font-extrabold text-[#0F172A]">
                      Step 5 — Review and Create
                    </h2>
                    <p className="text-xs sm:text-sm text-[#334155] mt-1">
                      Verify your complete bot configuration summary before provisioning your
                      personalized Studio and pairing site.
                    </p>
                  </div>

                  <div className="rounded-2xl bg-white border border-slate-200 divide-y divide-slate-200">
                    <div className="p-4 flex items-center justify-between gap-4">
                      <div>
                        <div className="text-[11px] uppercase font-bold text-[#64748B]">
                          Bot Name &amp; Slug
                        </div>
                        <div className="text-sm font-bold text-[#0F172A] mt-0.5">
                          {botName}{' '}
                          <span className="text-xs font-semibold text-[#4338CA]">
                            (/pair/{customSlug})
                          </span>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setWizardStep(1)}
                        className="text-xs font-bold text-[#4338CA] hover:underline cursor-pointer min-h-[36px] px-2"
                      >
                        Edit
                      </button>
                    </div>

                    <div className="p-4 flex items-center justify-between gap-4">
                      <div>
                        <div className="text-[11px] uppercase font-bold text-[#64748B]">
                          Owner Name
                        </div>
                        <div className="text-sm font-bold text-[#0F172A] mt-0.5">{ownerName}</div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setWizardStep(1)}
                        className="text-xs font-bold text-[#4338CA] hover:underline cursor-pointer min-h-[36px] px-2"
                      >
                        Edit
                      </button>
                    </div>

                    <div className="p-4 flex items-center justify-between gap-4">
                      <div>
                        <div className="text-[11px] uppercase font-bold text-[#64748B]">
                          Owner WhatsApp Number
                        </div>
                        <div className="text-sm font-bold text-[#0F172A] mt-0.5 tabular-nums">
                          +{whatsappNumber}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setWizardStep(2)}
                        className="text-xs font-bold text-[#4338CA] hover:underline cursor-pointer min-h-[36px] px-2"
                      >
                        Edit
                      </button>
                    </div>

                    <div className="p-4 flex items-center justify-between gap-4">
                      <div>
                        <div className="text-[11px] uppercase font-bold text-[#64748B]">
                          Default Pairing Code
                        </div>
                        <div className="text-sm font-bold text-[#0F172A] mt-0.5 font-mono">
                          {customPairingCode.trim()
                            ? formatPairingCode(sanitizePairingCode(customPairingCode))
                            : 'Auto Random 8-Digit Code'}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setWizardStep(2)}
                        className="text-xs font-bold text-[#4338CA] hover:underline cursor-pointer min-h-[36px] px-2"
                      >
                        Edit
                      </button>
                    </div>

                    <div className="p-4 flex items-center justify-between gap-4">
                      <div>
                        <div className="text-[11px] uppercase font-bold text-[#64748B]">
                          Bot Logo &amp; Website Template
                        </div>
                        <div className="text-xs font-medium text-[#334155] mt-0.5">
                          {logoUrl ? 'Custom Logo Uploaded' : 'Default Dynamic Emblem'} ·{' '}
                          <span className="font-bold text-[#4338CA]">
                            {getPresetByKey(selectedPresetKey).name}
                          </span>
                        </div>
                      </div>
                      <div className="flex items-center gap-3">
                        {logoUrl && (
                          <img
                            src={logoUrl}
                            alt="Bot Logo"
                            className="w-10 h-10 rounded-xl object-cover border border-slate-200"
                          />
                        )}
                        <button
                          type="button"
                          onClick={() => setWizardStep(3)}
                          className="text-xs font-bold text-[#4338CA] hover:underline cursor-pointer min-h-[36px] px-2"
                        >
                          Edit
                        </button>
                      </div>
                    </div>

                    <div className="p-4 flex items-center justify-between gap-4">
                      <div className="min-w-0">
                        <div className="text-[11px] uppercase font-bold text-[#64748B]">
                          WhatsApp Channel URL
                        </div>
                        <div className="text-xs font-medium text-[#334155] truncate mt-0.5">
                          {channelUrl || 'Not configured (can be added later)'}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setWizardStep(4)}
                        className="text-xs font-bold text-[#4338CA] hover:underline shrink-0 cursor-pointer min-h-[36px] px-2"
                      >
                        Edit
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* Bottom Wizard Navigation Buttons */}
              <div className="pt-4 border-t border-slate-200/80 flex items-center justify-between gap-3">
                {wizardStep > 1 ? (
                  <button
                    type="button"
                    onClick={() => setWizardStep((s) => Math.max(1, s - 1) as any)}
                    className="sigma-secondary-btn px-4 min-h-[44px] rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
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
                    className="sigma-primary-btn px-5 min-h-[44px] rounded-xl font-bold text-xs inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <span>Continue to Step {wizardStep + 1}</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setShowConfirmModal(true)}
                    className="sigma-primary-btn px-6 min-h-[46px] rounded-xl font-bold text-xs sm:text-sm inline-flex items-center gap-2 cursor-pointer"
                  >
                    <Wand2 className="w-4 h-4" />
                    <span>Finish &amp; Create Bot</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
          </section>
        </div>
      </main>

      {/* STEP 5 CONFIRMATION MODAL */}
      {showConfirmModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="confirm-modal-title"
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div className="w-full max-w-md rounded-3xl bg-white border border-slate-200 p-6 sm:p-7 shadow-2xl space-y-5 text-center sigma-panel-enter">
            <div className="w-12 h-12 rounded-2xl bg-indigo-50 border border-indigo-200 flex items-center justify-center mx-auto text-[#4338CA]">
              <Sparkles className="w-6 h-6" />
            </div>

            <div className="space-y-1.5">
              <h3 id="confirm-modal-title" className="text-xl font-extrabold text-[#0F172A]">
                Your Bot Configuration Is Ready!
              </h3>
              <p className="text-xs sm:text-sm text-[#334155] leading-relaxed">
                We are ready to provision <span className="font-bold text-[#0F172A]">{botName}</span>{' '}
                under owner <span className="font-bold text-[#0F172A]">{ownerName}</span> and
                generate your public pairing site at{' '}
                <span className="font-semibold text-[#4338CA]">/pair/{customSlug}</span>.
              </p>
            </div>

            <div className="grid grid-cols-2 gap-3 pt-2">
              <button
                type="button"
                disabled={isCreatingBot}
                onClick={() => setShowConfirmModal(false)}
                className="sigma-secondary-btn min-h-[46px] px-4 rounded-xl text-xs font-bold cursor-pointer"
              >
                Go Back
              </button>
              <button
                type="button"
                disabled={isCreatingBot}
                onClick={handleConfirmCreateBot}
                className="sigma-primary-btn min-h-[46px] px-4 rounded-xl font-bold text-xs inline-flex items-center justify-center gap-1.5 cursor-pointer"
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

      {/* HELP / QUICK START MODAL */}
      {showHelpModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="help-modal-title"
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div className="w-full max-w-md rounded-3xl bg-white border border-slate-200 p-6 shadow-2xl space-y-4 sigma-panel-enter">
            <div className="flex items-center justify-between">
              <h3 id="help-modal-title" className="text-lg font-extrabold text-[#0F172A]">
                ALIX CLOUD Quick Guide
              </h3>
              <button
                type="button"
                onClick={() => setShowHelpModal(false)}
                aria-label="Close help dialog"
                className="min-w-[40px] min-h-[40px] rounded-xl hover:bg-slate-100 flex items-center justify-center text-[#64748B] hover:text-[#0F172A] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-3 text-xs sm:text-sm text-[#334155]">
              <p>
                <strong className="text-[#0F172A]">1. Create an Account:</strong> Register with a
                unique username and email to isolate your bot configuration.
              </p>
              <p>
                <strong className="text-[#0F172A]">2. Complete the 5-Step Wizard:</strong> Set your
                bot name, WhatsApp number, logo, and optional WhatsApp Channel URL.
              </p>
              <p>
                <strong className="text-[#0F172A]">3. Customize in Studio:</strong> Tailor your
                public pairing website colors, typography, and background wallpaper in real time.
              </p>
            </div>
            <div className="pt-2 flex justify-end">
              <button
                type="button"
                onClick={() => setShowHelpModal(false)}
                className="sigma-primary-btn px-5 min-h-[44px] rounded-xl text-xs font-bold cursor-pointer"
              >
                Got It
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Clean Footer with Author Attribution */}
      <footer className="relative z-10 border-t border-slate-200/80 py-4 px-4 sm:px-6 text-xs text-[#64748B] text-center bg-white/55">
        <div className="max-w-5xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-2">
          <span>AliXBot Studio (MR ALI MD) · Multi-Tenant WhatsApp MD Bot Platform</span>
          <span>
            Built by{' '}
            <a
              href="https://aligillani.dev"
              target="_blank"
              rel="noopener noreferrer"
              className="font-bold text-[#0F172A] hover:text-[#4338CA] underline underline-offset-2"
            >
              Ali Gillani
            </a>{' '}
            ·{' '}
            <a
              href="https://alixbot.site"
              className="font-semibold text-[#334155] hover:text-[#4338CA]"
            >
              alixbot.site
            </a>
          </span>
        </div>
      </footer>
    </div>
  );
};
