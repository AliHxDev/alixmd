import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Bot,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Eye,
  Image as ImageIcon,
  KeyRound,
  LayoutDashboard,
  Link2,
  Loader2,
  Lock,
  LogOut,
  Mail,
  MessageSquare,
  Palette,
  Phone,
  Power,
  RefreshCw,
  Save,
  Settings,
  ShieldCheck,
  Sparkles,
  Sun,
  Moon,
  Trash2,
  Upload,
  User,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { apiFetch } from '../../config/backendUrl';
import {
  TenantPublicPairPage,
  type PublicTenantPayload,
} from './TenantPublicPairPage';

interface TenantDashboardProps {
  token: string;
  bundle: any;
  onBundleUpdated: (nextBundle: any) => void;
  onLogout: () => void;
  onOpenPublicPair: (slug: string) => void;
  onOpenWizard: () => void;
  onBackToMainPortal: () => void;
}

type DashboardSection =
  | 'overview'
  | 'bot-settings'
  | 'customization'
  | 'channel'
  | 'connection'
  | 'account';

interface ThemePreset {
  key: string;
  name: string;
  theme_mode: 'dark' | 'light';
  primary_color: string;
  secondary_color: string;
  accent_color: string;
  background_style: string;
  button_style: string;
  font_family: string;
}

const DEFAULT_PRESETS: ThemePreset[] = [
  {
    key: 'obsidian-emerald',
    name: 'Obsidian Emerald',
    theme_mode: 'dark',
    primary_color: '#10b981',
    secondary_color: '#06b6d4',
    accent_color: '#34d399',
    background_style: 'mesh-dark',
    button_style: 'rounded-gradient',
    font_family: 'Plus Jakarta Sans',
  },
  {
    key: 'linear-indigo',
    name: 'Linear Indigo',
    theme_mode: 'dark',
    primary_color: '#6366f1',
    secondary_color: '#8b5cf6',
    accent_color: '#818cf8',
    background_style: 'radial-glow',
    button_style: 'sharp-minimal',
    font_family: 'Inter',
  },
  {
    key: 'vercel-mono',
    name: 'Vercel Monochrome',
    theme_mode: 'dark',
    primary_color: '#f8fafc',
    secondary_color: '#94a3b8',
    accent_color: '#38bdf8',
    background_style: 'grid-carbon',
    button_style: 'sharp-minimal',
    font_family: 'Space Grotesk',
  },
  {
    key: 'cyber-cyan',
    name: 'Cyber Cyan',
    theme_mode: 'dark',
    primary_color: '#06b6d4',
    secondary_color: '#3b82f6',
    accent_color: '#22d3ee',
    background_style: 'cyber-grid',
    button_style: 'pill-glow',
    font_family: 'JetBrains Mono',
  },
  {
    key: 'crimson-forge',
    name: 'Crimson Forge',
    theme_mode: 'dark',
    primary_color: '#f43f5e',
    secondary_color: '#fb923c',
    accent_color: '#fb7185',
    background_style: 'mesh-dark',
    button_style: 'rounded-gradient',
    font_family: 'Outfit',
  },
  {
    key: 'daylight-clean',
    name: 'Daylight Clean',
    theme_mode: 'light',
    primary_color: '#059669',
    secondary_color: '#0284c7',
    accent_color: '#10b981',
    background_style: 'clean-light',
    button_style: 'rounded-gradient',
    font_family: 'Plus Jakarta Sans',
  },
];

export const TenantDashboard: React.FC<TenantDashboardProps> = ({
  token,
  bundle,
  onBundleUpdated,
  onLogout,
  onOpenPublicPair,
  onOpenWizard,
  onBackToMainPortal,
}) => {
  const [activeSection, setActiveSection] = useState<DashboardSection>('overview');
  const [toast, setToast] = useState<{ text: string; type: 'success' | 'error' } | null>(null);
  const [saving, setSaving] = useState(false);

  // Bot Settings Form State
  const [botName, setBotName] = useState<string>(bundle?.botConfig?.bot_name || '');
  const [ownerName, setOwnerName] = useState<string>(bundle?.botConfig?.owner_name || '');
  const [description, setDescription] = useState<string>(bundle?.botConfig?.description || '');
  const [whatsappNumber, setWhatsappNumber] = useState<string>(
    bundle?.botConfig?.whatsapp_number || ''
  );
  const [customSlug, setCustomSlug] = useState<string>(bundle?.botConfig?.custom_slug || '');
  const [logoUrl, setLogoUrl] = useState<string>(bundle?.botConfig?.logo_url || '');

  // Pairing Website Customization State
  const [pageTitle, setPageTitle] = useState<string>(
    bundle?.customization?.page_title || bundle?.botConfig?.bot_name || ''
  );
  const [pageHeading, setPageHeading] = useState<string>(
    bundle?.customization?.page_heading || ''
  );
  const [pageDescription, setPageDescription] = useState<string>(
    bundle?.customization?.page_description || ''
  );
  const [primaryColor, setPrimaryColor] = useState<string>(
    bundle?.customization?.primary_color || '#10b981'
  );
  const [secondaryColor, setSecondaryColor] = useState<string>(
    bundle?.customization?.secondary_color || '#06b6d4'
  );
  const [accentColor, setAccentColor] = useState<string>(
    bundle?.customization?.accent_color || '#34d399'
  );
  const [backgroundStyle, setBackgroundStyle] = useState<string>(
    bundle?.customization?.background_style || 'mesh-dark'
  );
  const [buttonStyle, setButtonStyle] = useState<string>(
    bundle?.customization?.button_style || 'rounded-gradient'
  );
  const [buttonLabel, setButtonLabel] = useState<string>(
    bundle?.customization?.button_label || 'Generate 8-Digit Pairing Code'
  );
  const [fontFamily, setFontFamily] = useState<string>(
    bundle?.customization?.font_family || 'Plus Jakarta Sans'
  );
  const [themeMode, setThemeMode] = useState<'dark' | 'light'>(
    bundle?.customization?.theme_mode === 'light' ? 'light' : 'dark'
  );
  const [presetKey, setPresetKey] = useState<string>(
    bundle?.customization?.preset_key ||
      bundle?.customization?.preset_name ||
      'obsidian-emerald'
  );
  const [customLogoUrl, setCustomLogoUrl] = useState<string>(
    bundle?.customization?.custom_logo_url || bundle?.customization?.logo_url || ''
  );
  const [showChannelBanner, setShowChannelBanner] = useState<boolean>(
    bundle?.customization?.show_channel_banner !== 0
  );

  // Channel Settings State
  const [channelUrl, setChannelUrl] = useState<string>(bundle?.botConfig?.channel_url || '');
  const [channelForwarding, setChannelForwarding] = useState<boolean>(
    bundle?.botConfig?.channel_forwarding_enabled !== 0
  );
  const [channelPreview, setChannelPreview] = useState<any>(null);
  const [validatingChannel, setValidatingChannel] = useState(false);

  // Connection Management State
  const [connStatus, setConnStatus] = useState<any>(bundle?.connectionRecord || null);
  const [connPhoneInput, setConnPhoneInput] = useState<string>(
    bundle?.botConfig?.whatsapp_number || ''
  );
  const [connPairCode, setConnPairCode] = useState<string | null>(null);
  const [connLoading, setConnLoading] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Account Settings State
  const [profileUsername, setProfileUsername] = useState<string>(bundle?.user?.username || '');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [newEmailInput, setNewEmailInput] = useState('');
  const [emailVerifyPassword, setEmailVerifyPassword] = useState('');
  const [emailVerifyCode, setEmailVerifyCode] = useState('');
  const [emailCodeHint, setEmailCodeHint] = useState<string | null>(null);
  const [emailStep, setEmailStep] = useState<'request' | 'confirm'>('request');
  const [showDeleteAccountModal, setShowDeleteAccountModal] = useState(false);
  const [deleteAccountPassword, setDeleteAccountPassword] = useState('');

  const botLogoInputRef = useRef<HTMLInputElement | null>(null);
  const pageLogoInputRef = useRef<HTMLInputElement | null>(null);

  const showNotice = (text: string, type: 'success' | 'error' = 'success') => {
    setToast({ text, type });
    setTimeout(() => setToast(null), 4000);
  };

  // Sync local state when bundle prop updates
  useEffect(() => {
    if (!bundle) return;
    setBotName(bundle.botConfig?.bot_name || '');
    setOwnerName(bundle.botConfig?.owner_name || '');
    setDescription(bundle.botConfig?.description || '');
    setWhatsappNumber(bundle.botConfig?.whatsapp_number || '');
    setCustomSlug(bundle.botConfig?.custom_slug || '');
    setLogoUrl(bundle.botConfig?.logo_url || '');
    setChannelUrl(bundle.botConfig?.channel_url || '');
    setChannelForwarding(bundle.botConfig?.channel_forwarding_enabled !== 0);

    if (bundle.customization) {
      setPageTitle(bundle.customization.page_title || '');
      setPageHeading(bundle.customization.page_heading || '');
      setPageDescription(bundle.customization.page_description || '');
      setPrimaryColor(bundle.customization.primary_color || '#10b981');
      setSecondaryColor(bundle.customization.secondary_color || '#06b6d4');
      setAccentColor(bundle.customization.accent_color || '#34d399');
      setBackgroundStyle(bundle.customization.background_style || 'mesh-dark');
      setButtonStyle(bundle.customization.button_style || 'rounded-gradient');
      setButtonLabel(bundle.customization.button_label || 'Generate 8-Digit Pairing Code');
      setFontFamily(bundle.customization.font_family || 'Plus Jakarta Sans');
      setThemeMode(bundle.customization.theme_mode === 'light' ? 'light' : 'dark');
      setPresetKey(
        bundle.customization.preset_key ||
          bundle.customization.preset_name ||
          'obsidian-emerald'
      );
      setCustomLogoUrl(
        bundle.customization.custom_logo_url || bundle.customization.logo_url || ''
      );
      setShowChannelBanner(bundle.customization.show_channel_banner !== 0);
    }
    if (bundle.connectionRecord) {
      setConnStatus(bundle.connectionRecord);
    }
    if (bundle.user?.username) {
      setProfileUsername(bundle.user.username);
    }
  }, [bundle]);

  const fetchLiveConnectionStatus = useCallback(async () => {
    try {
      const res = await apiFetch('/api/tenants/connection/status', {
        headers: { Authorization: `Bearer ${token}` },
      });
      const json = await res.json().catch(() => ({}));
      if (res.ok && json.success && json.data) {
        setConnStatus(json.data);
      }
    } catch {
      // ignore transient poll errors
    }
  }, [token]);

  useEffect(() => {
    void fetchLiveConnectionStatus();
    const timer = setInterval(fetchLiveConnectionStatus, 6000);
    return () => clearInterval(timer);
  }, [fetchLiveConnectionStatus]);

  const handleImageFileSelect = (
    e: React.ChangeEvent<HTMLInputElement>,
    onLoaded: (dataUrl: string) => void
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const allowedMime = ['image/png', 'image/jpeg', 'image/jpg', 'image/webp'];
    if (!allowedMime.includes(file.type.toLowerCase())) {
      showNotice('Unsupported image format. Use PNG, JPG, JPEG, or WEBP.', 'error');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      showNotice('Image must be 5 MB or smaller.', 'error');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        onLoaded(reader.result);
      }
    };
    reader.readAsDataURL(file);
  };

  // Save Bot Settings
  const handleSaveBotSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await apiFetch('/api/tenants/bot-settings', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          botName,
          ownerName,
          description,
          whatsappNumber,
          logoUrl,
          customSlug,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        throw new Error(json.message || 'Failed to update bot settings.');
      }
      onBundleUpdated(json.data);
      showNotice('Bot settings saved and isolated branding updated.');
    } catch (err: any) {
      showNotice(err?.message || 'Error saving bot settings.', 'error');
    } finally {
      setSaving(false);
    }
  };

  // Apply Theme Preset
  const handleApplyPreset = (preset: ThemePreset) => {
    setPresetKey(preset.key);
    setThemeMode(preset.theme_mode);
    setPrimaryColor(preset.primary_color);
    setSecondaryColor(preset.secondary_color);
    setAccentColor(preset.accent_color);
    setBackgroundStyle(preset.background_style);
    setButtonStyle(preset.button_style);
    setFontFamily(preset.font_family);
  };

  // Save Pairing Website Customization
  const handleSaveCustomization = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await apiFetch('/api/tenants/customization', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          pageTitle,
          pageHeading,
          pageDescription,
          primaryColor,
          secondaryColor,
          accentColor,
          backgroundStyle,
          buttonStyle,
          buttonLabel,
          fontFamily,
          themeMode,
          presetKey,
          customLogoUrl,
          showChannelBanner,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        throw new Error(json.message || 'Failed to save customization.');
      }
      onBundleUpdated(json.data);
      showNotice('Public pairing website customization published!');
    } catch (err: any) {
      showNotice(err?.message || 'Error saving customization.', 'error');
    } finally {
      setSaving(false);
    }
  };

  // Validate & Save Channel Settings
  const handleValidateChannel = async () => {
    if (!channelUrl.trim()) return;
    setValidatingChannel(true);
    try {
      const res = await apiFetch('/api/tenants/validate-channel', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ channelUrl: channelUrl.trim() }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        throw new Error(json.message || 'Invalid channel URL.');
      }
      setChannelPreview(json.data);
      setChannelUrl(json.data.normalizedUrl);
      showNotice(`Verified channel: ${json.data.name}`);
    } catch (err: any) {
      showNotice(err?.message || 'Channel validation failed.', 'error');
    } finally {
      setValidatingChannel(false);
    }
  };

  const handleSaveChannelSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await apiFetch('/api/tenants/channel-settings', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          channelUrl: channelUrl.trim(),
          channelForwardingEnabled: channelForwarding,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        throw new Error(json.message || 'Could not update channel settings.');
      }
      onBundleUpdated(json.data);
      showNotice('WhatsApp Channel configuration updated!');
    } catch (err: any) {
      showNotice(err?.message || 'Error updating channel settings.', 'error');
    } finally {
      setSaving(false);
    }
  };

  // Connection Actions (Pair / Reconnect / Disconnect)
  const handleGenerateOwnerPairCode = async () => {
    setConnLoading(true);
    setConnPairCode(null);
    try {
      const res = await apiFetch('/api/tenants/connection/reconnect', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          phoneNumber: connPhoneInput || whatsappNumber,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        throw new Error(json.message || 'Failed to generate pairing code.');
      }
      setConnPairCode(json.data?.code || null);
      showNotice('8-digit pairing code generated! Enter it in WhatsApp Linked Devices.');
      void fetchLiveConnectionStatus();
    } catch (err: any) {
      showNotice(err?.message || 'Connection attempt failed.', 'error');
    } finally {
      setConnLoading(false);
    }
  };

  const handleDisconnectAccount = async () => {
    setConnLoading(true);
    try {
      const res = await apiFetch('/api/tenants/connection/disconnect', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({}),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        throw new Error(json.message || 'Disconnect failed.');
      }
      setConnPairCode(null);
      showNotice('WhatsApp session disconnected cleanly.');
      void fetchLiveConnectionStatus();
    } catch (err: any) {
      showNotice(err?.message || 'Disconnect failed.', 'error');
    } finally {
      setConnLoading(false);
    }
  };

  // Account Settings Actions
  const handleUpdateProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await apiFetch('/api/tenants/account/profile', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ username: profileUsername.trim() }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        throw new Error(json.message || 'Failed to update profile.');
      }
      onBundleUpdated(json.data);
      showNotice('Profile username updated!');
    } catch (err: any) {
      showNotice(err?.message || 'Could not update profile.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await apiFetch('/api/tenants/account/password', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          currentPassword,
          newPassword,
          confirmPassword: confirmNewPassword,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        throw new Error(json.message || 'Password change failed.');
      }
      setCurrentPassword('');
      setNewPassword('');
      setConfirmNewPassword('');
      showNotice('Account password updated securely.');
    } catch (err: any) {
      showNotice(err?.message || 'Could not update password.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleEmailChangeFlow = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      if (emailStep === 'request') {
        const res = await apiFetch('/api/tenants/account/email/request-change', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            newEmail: newEmailInput.trim(),
            currentPassword: emailVerifyPassword,
          }),
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok || !json.success) {
          throw new Error(json.message || 'Could not request email verification.');
        }
        setEmailStep('confirm');
        if (json.data?.verificationCode) {
          setEmailCodeHint(json.data.verificationCode);
          setEmailVerifyCode(json.data.verificationCode);
        }
        showNotice('Verification code generated! Confirm below to update email.');
      } else {
        const res = await apiFetch('/api/tenants/account/email/confirm-change', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            verificationCode: emailVerifyCode.trim(),
          }),
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok || !json.success) {
          throw new Error(json.message || 'Email verification failed.');
        }
        onBundleUpdated(json.data);
        setEmailStep('request');
        setNewEmailInput('');
        setEmailVerifyPassword('');
        setEmailVerifyCode('');
        setEmailCodeHint(null);
        showNotice('Email address verified and updated!');
      }
    } catch (err: any) {
      showNotice(err?.message || 'Email update error.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteAccount = async () => {
    setSaving(true);
    try {
      const res = await apiFetch('/api/tenants/account', {
        method: 'DELETE',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ password: deleteAccountPassword }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        throw new Error(json.message || 'Could not delete account.');
      }
      setShowDeleteAccountModal(false);
      onLogout();
    } catch (err: any) {
      showNotice(err?.message || 'Account deletion failed.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const isLiveConnected =
    connStatus?.liveConnected === true || connStatus?.status === 'connected';

  const slug = customSlug || bundle?.botConfig?.custom_slug || bundle?.user?.username || 'bot';
  const originUrl =
    typeof window !== 'undefined' ? window.location.origin : 'https://yourdomain.com';
  const publicPairUrl = `${originUrl}/pair/${slug}`;

  // Construct live preview payload for Section C
  const livePreviewPayload: PublicTenantPayload = {
    slug,
    botName: botName || 'Custom Bot',
    ownerName: ownerName || 'Bot Owner',
    description: description || 'Multi-Device WhatsApp Bot',
    logoUrl,
    channelUrl,
    channelName: bundle?.botConfig?.channel_name || `${botName || 'Official'} Channel`,
    channelVerified: Boolean(bundle?.botConfig?.channel_verified),
    connectionMode: bundle?.botConfig?.connection_mode || 'companion_pairing',
    connectionStatus: isLiveConnected ? 'connected' : 'ready',
    customization: {
      page_title: pageTitle || botName,
      page_heading: pageHeading || `Connect to ${botName}`,
      page_description: pageDescription || description,
      primary_color: primaryColor,
      secondary_color: secondaryColor,
      accent_color: accentColor,
      background_style: backgroundStyle,
      button_style: buttonStyle,
      button_label: buttonLabel,
      font_family: fontFamily,
      theme_mode: themeMode,
      preset_key: presetKey,
      custom_logo_url: customLogoUrl,
      show_channel_banner: showChannelBanner ? 1 : 0,
    },
  };

  const navItems: Array<{
    id: DashboardSection;
    label: string;
    icon: React.ReactNode;
  }> = [
    { id: 'overview', label: 'Overview', icon: <LayoutDashboard className="w-4 h-4" /> },
    { id: 'bot-settings', label: 'Bot Settings', icon: <Settings className="w-4 h-4" /> },
    {
      id: 'customization',
      label: 'Pairing Website Studio',
      icon: <Palette className="w-4 h-4" />,
    },
    {
      id: 'channel',
      label: 'Channel Settings',
      icon: <MessageSquare className="w-4 h-4" />,
    },
    {
      id: 'connection',
      label: 'Connection Management',
      icon: <Wifi className="w-4 h-4" />,
    },
    { id: 'account', label: 'Account Settings', icon: <User className="w-4 h-4" /> },
  ];

  return (
    <div className="min-h-screen bg-[#090A0F] text-slate-100 flex flex-col selection:bg-emerald-500 selection:text-slate-950">
      {/* Toast Notification */}
      {toast && (
        <div
          className={`fixed top-20 right-4 sm:right-6 z-50 px-4 py-3 rounded-xl border shadow-2xl text-xs font-bold flex items-center gap-2.5 animate-fadeIn max-w-[calc(100vw-2rem)] ${
            toast.type === 'error'
              ? 'bg-rose-950/95 border-rose-500/40 text-rose-200'
              : 'bg-emerald-950/95 border-emerald-500/40 text-emerald-200'
          }`}
        >
          {toast.type === 'error' ? (
            <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
          ) : (
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          )}
          <span>{toast.text}</span>
        </div>
      )}

      {/* Top Header */}
      <header className="sticky top-0 z-30 border-b border-white/10 bg-[#0D0F17]/90 backdrop-blur-md">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            {logoUrl ? (
              <img
                src={logoUrl}
                alt={botName}
                className="w-9 h-9 rounded-xl object-cover border border-white/15 shrink-0"
              />
            ) : (
              <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-emerald-400 to-cyan-500 flex items-center justify-center text-slate-950 font-black shrink-0">
                <Bot className="w-5 h-5" />
              </div>
            )}
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="font-extrabold text-sm sm:text-base text-white truncate">
                  {botName || 'My Bot Workspace'}
                </span>
                <span className="hidden sm:inline-flex px-2 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-500/35 text-emerald-300 font-mono text-[10px] font-bold">
                  @{bundle?.user?.username}
                </span>
              </div>
              <p className="text-[11px] text-slate-400 truncate">
                Tenant Owner Console • Isolated Configuration
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => onOpenPublicPair(slug)}
              className="px-3.5 py-2 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/40 text-emerald-300 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">/pair/{slug}</span>
              <span className="sm:hidden">Public Site</span>
            </button>
            <button
              type="button"
              onClick={onBackToMainPortal}
              className="px-3 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-semibold text-slate-300 inline-flex items-center gap-1.5 cursor-pointer transition"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span className="hidden md:inline">Main Hub</span>
            </button>
            <button
              type="button"
              onClick={onLogout}
              className="px-3 py-2 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/30 text-rose-300 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Logout</span>
            </button>
          </div>
        </div>

        {/* Mobile Horizontal Section Switcher */}
        <div className="lg:hidden border-t border-white/10 px-3 py-2 flex items-center gap-2 overflow-x-auto no-scrollbar">
          {navItems.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveSection(item.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap inline-flex items-center gap-1.5 shrink-0 cursor-pointer transition ${
                activeSection === item.id
                  ? 'bg-emerald-500 text-slate-950'
                  : 'bg-white/5 text-slate-300 hover:bg-white/10'
              }`}
            >
              {item.icon}
              <span>{item.label}</span>
            </button>
          ))}
        </div>
      </header>

      {/* Main Layout with Sidebar */}
      <div className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-6 sm:py-8 grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Desktop Sidebar */}
        <aside className="hidden lg:block lg:col-span-3 sticky top-24 space-y-4">
          <div className="rounded-2xl bg-[#11131C] border border-white/10 p-3 space-y-1">
            {navItems.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveSection(item.id)}
                className={`w-full px-3.5 py-2.5 rounded-xl text-xs font-bold flex items-center gap-3 transition cursor-pointer ${
                  activeSection === item.id
                    ? 'bg-emerald-500 text-slate-950 shadow-md'
                    : 'text-slate-300 hover:bg-white/5 hover:text-white'
                }`}
              >
                {item.icon}
                <span>{item.label}</span>
              </button>
            ))}
          </div>

          {/* Quick Public Pairing Link Box */}
          <div className="rounded-2xl bg-[#11131C] border border-white/10 p-4 space-y-3">
            <div className="text-[11px] font-mono uppercase tracking-wider text-slate-400 font-bold">
              Your Public Pairing Link
            </div>
            <div className="text-xs font-mono text-emerald-400 break-all">{publicPairUrl}</div>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard.writeText(publicPairUrl);
                  setCopiedKey('sidebar');
                  setTimeout(() => setCopiedKey(null), 2000);
                }}
                className="py-2 px-3 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-bold text-white inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                {copiedKey === 'sidebar' ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-400" />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    <span>Copy</span>
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={() => onOpenPublicPair(slug)}
                className="py-2 px-3 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/35 text-emerald-300 text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <span>Open</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </aside>

        {/* Section Content Area */}
        <section className="lg:col-span-9 space-y-6">
          {/* ================= SECTION A: OVERVIEW ================= */}
          {activeSection === 'overview' && (
            <div className="space-y-6">
              <div className="rounded-2xl bg-[#11131C] border border-white/10 p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="flex items-center gap-4">
                  {logoUrl ? (
                    <img
                      src={logoUrl}
                      alt={botName}
                      className="w-16 h-16 rounded-2xl object-cover border border-emerald-500/40"
                    />
                  ) : (
                    <div className="w-16 h-16 rounded-2xl bg-gradient-to-br from-emerald-400 to-cyan-500 flex items-center justify-center text-slate-950 font-black">
                      <Bot className="w-8 h-8" />
                    </div>
                  )}
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h1 className="text-xl sm:text-2xl font-extrabold text-white">{botName}</h1>
                      <span
                        className={`px-2.5 py-0.5 rounded-md text-[10px] font-mono font-bold border whitespace-nowrap shrink-0 ${
                          isLiveConnected
                            ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                            : 'bg-amber-500/15 border-amber-500/40 text-amber-300'
                        }`}
                      >
                        {isLiveConnected ? 'CONNECTED' : 'READY TO PAIR'}
                      </span>
                    </div>
                    <p className="text-xs sm:text-sm text-slate-400 mt-1">
                      Owner: <span className="text-slate-200 font-semibold">{ownerName}</span> •
                      WhatsApp: <span className="font-mono text-emerald-400">+{whatsappNumber || 'Not set'}</span>
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setActiveSection('customization')}
                    className="px-4 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-extrabold text-xs inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Palette className="w-3.5 h-3.5" />
                    <span>Customize Pairing Website</span>
                  </button>
                  <button
                    type="button"
                    onClick={onOpenWizard}
                    className="px-3.5 py-2.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-semibold text-slate-200 cursor-pointer"
                  >
                    Re-run Setup Wizard
                  </button>
                </div>
              </div>

              {/* 4 KPI Cards */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="rounded-2xl bg-[#11131C] border border-white/10 p-4 space-y-1">
                  <div className="text-[11px] font-mono uppercase text-slate-400">
                    Connection Status
                  </div>
                  <div className="text-base font-extrabold text-emerald-400">
                    {isLiveConnected ? 'Online & Active' : 'Standby / Ready'}
                  </div>
                  <div className="text-[11px] text-slate-500">
                    {connStatus?.connected_phone
                      ? `+${connStatus.connected_phone}`
                      : 'Awaiting device link'}
                  </div>
                </div>

                <div className="rounded-2xl bg-[#11131C] border border-white/10 p-4 space-y-1">
                  <div className="text-[11px] font-mono uppercase text-slate-400">
                    Public Pairing Slug
                  </div>
                  <div className="text-base font-mono font-extrabold text-white truncate">
                    /pair/{slug}
                  </div>
                  <div className="text-[11px] text-slate-500">Theme: {presetKey}</div>
                </div>

                <div className="rounded-2xl bg-[#11131C] border border-white/10 p-4 space-y-1">
                  <div className="text-[11px] font-mono uppercase text-slate-400">
                    WhatsApp Channel
                  </div>
                  <div className="text-base font-extrabold text-white truncate">
                    {channelUrl ? 'Configured' : 'Not Linked'}
                  </div>
                  <div className="text-[11px] text-slate-500 truncate">
                    {bundle?.botConfig?.channel_name || 'Optional newsletter badge'}
                  </div>
                </div>

                <div className="rounded-2xl bg-[#11131C] border border-white/10 p-4 space-y-1">
                  <div className="text-[11px] font-mono uppercase text-slate-400">
                    Tenant Isolation
                  </div>
                  <div className="text-base font-extrabold text-cyan-400">100% Isolated</div>
                  <div className="text-[11px] text-slate-500">
                    Dedicated branding &amp; session scope
                  </div>
                </div>
              </div>

              {/* Two Personalized Links Card */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="rounded-2xl bg-[#11131C] border border-white/10 p-5 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="px-2.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 font-mono text-[10px] font-bold">
                      LINK 1 • PUBLIC PAIRING WEBSITE
                    </span>
                    <ExternalLink className="w-4 h-4 text-slate-400" />
                  </div>
                  <div className="text-sm font-mono font-bold text-emerald-400 break-all">
                    {publicPairUrl}
                  </div>
                  <p className="text-xs text-slate-400">
                    Share this link with users to let them pair with your branded bot portal.
                  </p>
                  <div className="flex items-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard.writeText(publicPairUrl);
                        showNotice('Public pairing link copied!');
                      }}
                      className="px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-bold text-white inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Copy className="w-3.5 h-3.5" />
                      <span>Copy Link</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onOpenPublicPair(slug)}
                      className="px-3.5 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <span>Visit Site</span>
                      <ExternalLink className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                <div className="rounded-2xl bg-[#11131C] border border-white/10 p-5 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="px-2.5 py-0.5 rounded bg-cyan-500/15 text-cyan-300 font-mono text-[10px] font-bold">
                      LINK 2 • PRIVATE ADMIN DASHBOARD
                    </span>
                    <ShieldCheck className="w-4 h-4 text-cyan-400" />
                  </div>
                  <div className="text-sm font-mono font-bold text-cyan-400 break-all">
                    {originUrl}/dashboard
                  </div>
                  <p className="text-xs text-slate-400">
                    Your private owner console. Protected by your authenticated account session.
                  </p>
                  <div className="flex items-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard.writeText(`${originUrl}/dashboard`);
                        showNotice('Dashboard URL copied!');
                      }}
                      className="px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-bold text-white inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Copy className="w-3.5 h-3.5" />
                      <span>Copy Dashboard URL</span>
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* ================= SECTION B: BOT SETTINGS ================= */}
          {activeSection === 'bot-settings' && (
            <form
              onSubmit={handleSaveBotSettings}
              className="rounded-2xl bg-[#11131C] border border-white/10 p-6 space-y-5"
            >
              <div>
                <h2 className="text-lg font-extrabold text-white">Bot Identity &amp; Settings</h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  Update your bot name, owner name, WhatsApp number, logo, and public slug. Changes
                  automatically apply to all WhatsApp commands (<code className="font-mono">.menu</code>,
                  captions, footers) for your connected session.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label className="block text-xs font-semibold uppercase tracking-wider text-slate-300">
                    Bot Name
                  </label>
                  <input
                    type="text"
                    required
                    value={botName}
                    onChange={(e) => setBotName(e.target.value)}
                    className="w-full px-4 py-2.5 rounded-xl bg-[#090A0F] border border-white/15 focus:border-emerald-500 focus:outline-none text-sm text-white"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-semibold uppercase tracking-wider text-slate-300">
                    Owner Name
                  </label>
                  <input
                    type="text"
                    required
                    value={ownerName}
                    onChange={(e) => setOwnerName(e.target.value)}
                    className="w-full px-4 py-2.5 rounded-xl bg-[#090A0F] border border-white/15 focus:border-emerald-500 focus:outline-none text-sm text-white"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label className="block text-xs font-semibold uppercase tracking-wider text-slate-300">
                    Owner WhatsApp Number
                  </label>
                  <input
                    type="tel"
                    required
                    value={whatsappNumber}
                    onChange={(e) => setWhatsappNumber(e.target.value)}
                    placeholder="e.g. 923001234567"
                    className="w-full px-4 py-2.5 rounded-xl bg-[#090A0F] border border-white/15 focus:border-emerald-500 focus:outline-none text-sm font-mono text-white"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-semibold uppercase tracking-wider text-slate-300">
                    Custom URL Slug (/pair/:slug)
                  </label>
                  <input
                    type="text"
                    required
                    value={customSlug}
                    onChange={(e) =>
                      setCustomSlug(
                        e.target.value
                          .toLowerCase()
                          .replace(/[^a-z0-9_-]/g, '-')
                          .slice(0, 32)
                      )
                    }
                    className="w-full px-4 py-2.5 rounded-xl bg-[#090A0F] border border-white/15 focus:border-emerald-500 focus:outline-none text-sm font-mono text-emerald-400"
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
                  className="w-full px-4 py-2.5 rounded-xl bg-[#090A0F] border border-white/15 focus:border-emerald-500 focus:outline-none text-sm text-white"
                />
              </div>

              {/* Bot Logo Upload */}
              <div className="space-y-2">
                <label className="block text-xs font-semibold uppercase tracking-wider text-slate-300">
                  Bot Logo (PNG, JPG, JPEG, WEBP)
                </label>
                <input
                  ref={botLogoInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/jpg,image/webp"
                  onChange={(e) => handleImageFileSelect(e, (url) => setLogoUrl(url))}
                  className="hidden"
                />
                <div className="flex flex-wrap items-center gap-4 p-4 rounded-xl bg-[#090A0F] border border-white/10">
                  {logoUrl ? (
                    <img
                      src={logoUrl}
                      alt="Bot Logo"
                      className="w-16 h-16 rounded-xl object-cover border border-white/15"
                    />
                  ) : (
                    <div className="w-16 h-16 rounded-xl bg-white/5 border border-white/10 flex items-center justify-center text-slate-500">
                      <ImageIcon className="w-6 h-6" />
                    </div>
                  )}
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => botLogoInputRef.current?.click()}
                      className="px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-bold text-white inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      <span>{logoUrl ? 'Change Logo' : 'Upload Logo'}</span>
                    </button>
                    {logoUrl && (
                      <button
                        type="button"
                        onClick={() => setLogoUrl('')}
                        className="px-3.5 py-2 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 text-xs font-bold text-rose-300 inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Remove</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>

              <div className="pt-2 flex justify-end">
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-extrabold text-xs inline-flex items-center gap-2 cursor-pointer transition"
                >
                  {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                  <span>Save Bot Settings</span>
                </button>
              </div>
            </form>
          )}

          {/* ================= SECTION C: PAIRING WEBSITE CUSTOMIZATION + LIVE PREVIEW ================= */}
          {activeSection === 'customization' && (
            <div className="space-y-6">
              <form
                onSubmit={handleSaveCustomization}
                className="rounded-2xl bg-[#11131C] border border-white/10 p-6 space-y-6"
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-lg font-extrabold text-white">
                      Public Pairing Website Studio
                    </h2>
                    <p className="text-xs text-slate-400 mt-0.5">
                      Customize every visual detail of <code className="font-mono text-emerald-400">/pair/{slug}</code> and inspect the Live Preview below.
                    </p>
                  </div>

                  {/* Theme Mode Switch */}
                  <div className="inline-flex rounded-xl bg-[#090A0F] border border-white/10 p-1">
                    <button
                      type="button"
                      onClick={() => setThemeMode('dark')}
                      className={`px-3 py-1.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer ${
                        themeMode === 'dark'
                          ? 'bg-emerald-500 text-slate-950'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      <Moon className="w-3.5 h-3.5" />
                      <span>Dark Mode</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setThemeMode('light')}
                      className={`px-3 py-1.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer ${
                        themeMode === 'light'
                          ? 'bg-emerald-500 text-slate-950'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      <Sun className="w-3.5 h-3.5" />
                      <span>Light Mode</span>
                    </button>
                  </div>
                </div>

                {/* Preset Themes Grid */}
                <div className="space-y-2">
                  <label className="block text-xs font-semibold uppercase tracking-wider text-slate-300">
                    Professional Preset Themes
                  </label>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                    {DEFAULT_PRESETS.map((preset) => (
                      <button
                        key={preset.key}
                        type="button"
                        onClick={() => handleApplyPreset(preset)}
                        className={`p-3 rounded-xl border text-left transition cursor-pointer flex items-center justify-between ${
                          presetKey === preset.key
                            ? 'bg-emerald-500/10 border-emerald-500 text-white'
                            : 'bg-[#090A0F] border-white/10 text-slate-300 hover:border-white/25'
                        }`}
                      >
                        <div>
                          <div className="text-xs font-bold">{preset.name}</div>
                          <div className="text-[10px] text-slate-400 uppercase font-mono mt-0.5">
                            {preset.theme_mode} • {preset.font_family}
                          </div>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <span
                            style={{ backgroundColor: preset.primary_color }}
                            className="w-3.5 h-3.5 rounded-full border border-white/20"
                          />
                          <span
                            style={{ backgroundColor: preset.secondary_color }}
                            className="w-3.5 h-3.5 rounded-full border border-white/20"
                          />
                        </div>
                      </button>
                    ))}
                  </div>
                </div>

                {/* Text & Headings */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <label className="block text-xs font-semibold uppercase tracking-wider text-slate-300">
                      Website Navbar Title
                    </label>
                    <input
                      type="text"
                      value={pageTitle}
                      onChange={(e) => setPageTitle(e.target.value)}
                      placeholder="e.g. SAQIB MD PAIRING"
                      className="w-full px-3.5 py-2.5 rounded-xl bg-[#090A0F] border border-white/15 text-sm text-white"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label className="block text-xs font-semibold uppercase tracking-wider text-slate-300">
                      Hero Heading
                    </label>
                    <input
                      type="text"
                      value={pageHeading}
                      onChange={(e) => setPageHeading(e.target.value)}
                      placeholder="e.g. Connect to SAQIB MD"
                      className="w-full px-3.5 py-2.5 rounded-xl bg-[#090A0F] border border-white/15 text-sm text-white"
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-semibold uppercase tracking-wider text-slate-300">
                    Hero Description
                  </label>
                  <textarea
                    rows={2}
                    value={pageDescription}
                    onChange={(e) => setPageDescription(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[#090A0F] border border-white/15 text-sm text-white"
                  />
                </div>

                {/* Color Pickers */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div className="space-y-1.5">
                    <label className="block text-xs font-semibold uppercase tracking-wider text-slate-300">
                      Primary Color
                    </label>
                    <div className="flex items-center gap-2 bg-[#090A0F] border border-white/15 rounded-xl px-3 py-2">
                      <input
                        type="color"
                        value={primaryColor}
                        onChange={(e) => setPrimaryColor(e.target.value)}
                        className="w-7 h-7 rounded cursor-pointer bg-transparent border-0"
                      />
                      <input
                        type="text"
                        value={primaryColor}
                        onChange={(e) => setPrimaryColor(e.target.value)}
                        className="flex-1 bg-transparent font-mono text-xs text-white focus:outline-none"
                      />
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label className="block text-xs font-semibold uppercase tracking-wider text-slate-300">
                      Secondary Color
                    </label>
                    <div className="flex items-center gap-2 bg-[#090A0F] border border-white/15 rounded-xl px-3 py-2">
                      <input
                        type="color"
                        value={secondaryColor}
                        onChange={(e) => setSecondaryColor(e.target.value)}
                        className="w-7 h-7 rounded cursor-pointer bg-transparent border-0"
                      />
                      <input
                        type="text"
                        value={secondaryColor}
                        onChange={(e) => setSecondaryColor(e.target.value)}
                        className="flex-1 bg-transparent font-mono text-xs text-white focus:outline-none"
                      />
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label className="block text-xs font-semibold uppercase tracking-wider text-slate-300">
                      Custom Accent Color
                    </label>
                    <div className="flex items-center gap-2 bg-[#090A0F] border border-white/15 rounded-xl px-3 py-2">
                      <input
                        type="color"
                        value={accentColor}
                        onChange={(e) => setAccentColor(e.target.value)}
                        className="w-7 h-7 rounded cursor-pointer bg-transparent border-0"
                      />
                      <input
                        type="text"
                        value={accentColor}
                        onChange={(e) => setAccentColor(e.target.value)}
                        className="flex-1 bg-transparent font-mono text-xs text-white focus:outline-none"
                      />
                    </div>
                  </div>
                </div>

                {/* Background, Button Style, Font & Button Label */}
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                  <div className="space-y-1.5">
                    <label className="block text-xs font-semibold uppercase tracking-wider text-slate-300">
                      Background Style
                    </label>
                    <select
                      value={backgroundStyle}
                      onChange={(e) => setBackgroundStyle(e.target.value)}
                      className="w-full px-3 py-2.5 rounded-xl bg-[#090A0F] border border-white/15 text-xs text-white"
                    >
                      <option value="mesh-dark">Mesh Gradient</option>
                      <option value="radial-glow">Top Radial Glow</option>
                      <option value="cyber-grid">Cyber Grid Matrix</option>
                      <option value="grid-carbon">Carbon Minimal</option>
                      <option value="clean-light">Daylight Soft</option>
                    </select>
                  </div>

                  <div className="space-y-1.5">
                    <label className="block text-xs font-semibold uppercase tracking-wider text-slate-300">
                      Button Style
                    </label>
                    <select
                      value={buttonStyle}
                      onChange={(e) => setButtonStyle(e.target.value)}
                      className="w-full px-3 py-2.5 rounded-xl bg-[#090A0F] border border-white/15 text-xs text-white"
                    >
                      <option value="rounded-gradient">Rounded Gradient</option>
                      <option value="pill-glow">Pill Neon Glow</option>
                      <option value="sharp-minimal">Sharp Executive</option>
                      <option value="outline-glass">Glass Outline</option>
                    </select>
                  </div>

                  <div className="space-y-1.5">
                    <label className="block text-xs font-semibold uppercase tracking-wider text-slate-300">
                      Typography Font
                    </label>
                    <select
                      value={fontFamily}
                      onChange={(e) => setFontFamily(e.target.value)}
                      className="w-full px-3 py-2.5 rounded-xl bg-[#090A0F] border border-white/15 text-xs text-white"
                    >
                      <option value="Plus Jakarta Sans">Plus Jakarta Sans</option>
                      <option value="Inter">Inter</option>
                      <option value="Space Grotesk">Space Grotesk</option>
                      <option value="Outfit">Outfit</option>
                      <option value="JetBrains Mono">JetBrains Mono</option>
                    </select>
                  </div>

                  <div className="space-y-1.5">
                    <label className="block text-xs font-semibold uppercase tracking-wider text-slate-300">
                      Action Button Text
                    </label>
                    <input
                      type="text"
                      value={buttonLabel}
                      onChange={(e) => setButtonLabel(e.target.value)}
                      className="w-full px-3 py-2.5 rounded-xl bg-[#090A0F] border border-white/15 text-xs text-white"
                    />
                  </div>
                </div>

                {/* Page Logo Override + Channel Banner Toggle */}
                <div className="flex flex-wrap items-center justify-between gap-4 pt-2 border-t border-white/10">
                  <div className="flex items-center gap-3">
                    <input
                      ref={pageLogoInputRef}
                      type="file"
                      accept="image/png,image/jpeg,image/jpg,image/webp"
                      onChange={(e) => handleImageFileSelect(e, (url) => setCustomLogoUrl(url))}
                      className="hidden"
                    />
                    <button
                      type="button"
                      onClick={() => pageLogoInputRef.current?.click()}
                      className="px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-bold text-white inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      <span>
                        {customLogoUrl ? 'Change Page Logo Override' : 'Upload Page Logo Override'}
                      </span>
                    </button>
                    {customLogoUrl && (
                      <button
                        type="button"
                        onClick={() => setCustomLogoUrl('')}
                        className="text-xs text-rose-400 hover:underline cursor-pointer"
                      >
                        Reset to Bot Logo
                      </button>
                    )}
                  </div>

                  <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={showChannelBanner}
                      onChange={(e) => setShowChannelBanner(e.target.checked)}
                      className="rounded accent-emerald-500"
                    />
                    <span>Show WhatsApp Channel Banner on Public Page</span>
                  </label>
                </div>

                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={saving}
                    className="px-5 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-extrabold text-xs inline-flex items-center gap-2 cursor-pointer transition shadow-lg shadow-emerald-500/20"
                  >
                    {saving ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Save className="w-4 h-4" />
                    )}
                    <span>Publish Pairing Website Customization</span>
                  </button>
                </div>
              </form>

              {/* REAL-TIME INTERACTIVE LIVE PREVIEW */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <div className="inline-flex items-center gap-2 text-xs font-mono uppercase tracking-wider text-emerald-400 font-bold">
                    <Eye className="w-4 h-4" />
                    <span>Interactive Live Preview — /pair/{slug}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => onOpenPublicPair(slug)}
                    className="text-xs text-slate-300 hover:text-white inline-flex items-center gap-1 cursor-pointer"
                  >
                    <span>Open Full Tab</span>
                    <ExternalLink className="w-3.5 h-3.5" />
                  </button>
                </div>
                <div className="rounded-2xl border-2 border-emerald-500/35 overflow-hidden shadow-2xl">
                  <TenantPublicPairPage
                    slug={slug}
                    previewOverride={livePreviewPayload}
                    isLivePreview={true}
                  />
                </div>
              </div>
            </div>
          )}

          {/* ================= SECTION D: CHANNEL SETTINGS ================= */}
          {activeSection === 'channel' && (
            <form
              onSubmit={handleSaveChannelSettings}
              className="rounded-2xl bg-[#11131C] border border-white/10 p-6 space-y-5"
            >
              <div>
                <h2 className="text-lg font-extrabold text-white">WhatsApp Channel Settings</h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  Configure your official WhatsApp Channel URL and control whether your bot menus
                  include your channel forwarding badge.
                </p>
              </div>

              <div className="space-y-2">
                <label className="block text-xs font-semibold uppercase tracking-wider text-slate-300">
                  WhatsApp Channel Link
                </label>
                <div className="flex flex-col sm:flex-row gap-2.5">
                  <input
                    type="url"
                    value={channelUrl}
                    onChange={(e) => setChannelUrl(e.target.value)}
                    placeholder="https://whatsapp.com/channel/0029Va..."
                    className="flex-1 px-4 py-2.5 rounded-xl bg-[#090A0F] border border-white/15 text-sm font-mono text-white"
                  />
                  <button
                    type="button"
                    disabled={validatingChannel || !channelUrl.trim()}
                    onClick={handleValidateChannel}
                    className="px-4 py-2.5 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/40 text-emerald-300 text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    {validatingChannel ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <CheckCircle2 className="w-3.5 h-3.5" />
                    )}
                    <span>Validate Channel URL</span>
                  </button>
                </div>
              </div>

              {(channelPreview || bundle?.botConfig?.channel_url) && (
                <div className="p-4 rounded-xl bg-[#090A0F] border border-white/10 flex items-center justify-between gap-3">
                  <div>
                    <div className="text-xs font-bold text-white">
                      {channelPreview?.name ||
                        bundle?.botConfig?.channel_name ||
                        'Configured WhatsApp Channel'}
                    </div>
                    <div className="text-[11px] font-mono text-slate-400 mt-0.5">
                      Invite Code:{' '}
                      {channelPreview?.inviteCode ||
                        bundle?.botConfig?.channel_invite_code ||
                        'Verified'}
                    </div>
                  </div>
                  <span className="px-2.5 py-1 rounded-md bg-emerald-500/15 border border-emerald-500/35 text-emerald-300 font-mono text-[10px] font-bold">
                    ACTIVE SOURCE
                  </span>
                </div>
              )}

              <label className="flex items-start gap-3 p-4 rounded-xl bg-[#090A0F] border border-white/10 cursor-pointer">
                <input
                  type="checkbox"
                  checked={channelForwarding}
                  onChange={(e) => setChannelForwarding(e.target.checked)}
                  className="mt-1 rounded accent-emerald-500"
                />
                <div>
                  <div className="text-xs font-bold text-white">
                    Enable Supported Channel Badge &amp; Forwarding on Bot Replies
                  </div>
                  <div className="text-[11px] text-slate-400 mt-0.5">
                    When enabled, showcase and menu replies sent by your bot session include your
                    official WhatsApp Channel link and CTA button.
                  </div>
                </div>
              </label>

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-extrabold text-xs inline-flex items-center gap-2 cursor-pointer"
                >
                  <Save className="w-4 h-4" />
                  <span>Save Channel Settings</span>
                </button>
              </div>
            </form>
          )}

          {/* ================= SECTION E: CONNECTION MANAGEMENT ================= */}
          {activeSection === 'connection' && (
            <div className="rounded-2xl bg-[#11131C] border border-white/10 p-6 space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-lg font-extrabold text-white">
                    WhatsApp Connection Management
                  </h2>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Monitor your live WhatsApp session status, generate an 8-digit pairing code,
                    reconnect, or disconnect safely.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={fetchLiveConnectionStatus}
                  className="px-3 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-semibold text-slate-300 inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Refresh Status</span>
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="p-4 rounded-xl bg-[#090A0F] border border-white/10">
                  <div className="text-[11px] font-mono uppercase text-slate-400">
                    Session Status
                  </div>
                  <div
                    className={`text-sm font-extrabold mt-1 flex items-center gap-1.5 ${
                      isLiveConnected ? 'text-emerald-400' : 'text-amber-300'
                    }`}
                  >
                    {isLiveConnected ? (
                      <>
                        <Wifi className="w-4 h-4" />
                        <span>Connected &amp; Online</span>
                      </>
                    ) : (
                      <>
                        <WifiOff className="w-4 h-4" />
                        <span>{connStatus?.status || 'Disconnected / Standby'}</span>
                      </>
                    )}
                  </div>
                </div>

                <div className="p-4 rounded-xl bg-[#090A0F] border border-white/10">
                  <div className="text-[11px] font-mono uppercase text-slate-400">
                    Linked WhatsApp Account
                  </div>
                  <div className="text-sm font-mono font-bold text-white mt-1">
                    {connStatus?.connected_phone
                      ? `+${connStatus.connected_phone}`
                      : whatsappNumber
                      ? `+${whatsappNumber}`
                      : 'None'}
                  </div>
                </div>

                <div className="p-4 rounded-xl bg-[#090A0F] border border-white/10">
                  <div className="text-[11px] font-mono uppercase text-slate-400">
                    Assigned Cluster Node
                  </div>
                  <div className="text-sm font-mono font-bold text-cyan-400 mt-1 truncate">
                    {connStatus?.node_id || 'Smart Auto Cluster'}
                  </div>
                </div>
              </div>

              {connStatus?.last_error && (
                <div className="p-4 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-300 flex items-start gap-2.5">
                  <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                  <div>
                    <div className="font-bold">Last Connection Diagnostic</div>
                    <div className="mt-0.5">{connStatus.last_error}</div>
                  </div>
                </div>
              )}

              {/* Direct Owner Pairing / Reconnect Box */}
              <div className="p-5 rounded-2xl bg-[#090A0F] border border-white/10 space-y-4">
                <div className="text-xs font-bold text-white uppercase tracking-wider font-mono">
                  Pair or Reconnect Owner WhatsApp Account
                </div>
                <div className="flex flex-col sm:flex-row gap-3">
                  <input
                    type="tel"
                    value={connPhoneInput}
                    onChange={(e) => setConnPhoneInput(e.target.value)}
                    placeholder="Owner WhatsApp number (e.g. 923001234567)"
                    className="flex-1 px-4 py-2.5 rounded-xl bg-[#11131C] border border-white/15 text-sm font-mono text-white"
                  />
                  <button
                    type="button"
                    disabled={connLoading}
                    onClick={handleGenerateOwnerPairCode}
                    className="px-4 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-extrabold text-xs inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    {connLoading ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <KeyRound className="w-4 h-4" />
                    )}
                    <span>Generate 8-Digit Pairing Code</span>
                  </button>
                  <button
                    type="button"
                    disabled={connLoading}
                    onClick={handleDisconnectAccount}
                    className="px-4 py-2.5 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/35 text-rose-300 font-bold text-xs inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <Power className="w-4 h-4" />
                    <span>Disconnect</span>
                  </button>
                </div>

                {connPairCode && (
                  <div className="p-4 rounded-xl bg-emerald-500/10 border border-emerald-500/35 text-center space-y-2">
                    <div className="text-[11px] font-mono uppercase text-emerald-300 font-bold">
                      Enter This 8-Digit Code in WhatsApp → Linked Devices
                    </div>
                    <div className="text-2xl font-mono font-black tracking-widest text-white">
                      {connPairCode}
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* ================= SECTION F: ACCOUNT SETTINGS ================= */}
          {activeSection === 'account' && (
            <div className="space-y-6">
              {/* Profile Username */}
              <form
                onSubmit={handleUpdateProfile}
                className="rounded-2xl bg-[#11131C] border border-white/10 p-6 space-y-4"
              >
                <h2 className="text-lg font-extrabold text-white">Profile Management</h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <label className="block text-xs font-semibold uppercase tracking-wider text-slate-300">
                      Username
                    </label>
                    <input
                      type="text"
                      value={profileUsername}
                      onChange={(e) =>
                        setProfileUsername(e.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, ''))
                      }
                      className="w-full px-4 py-2.5 rounded-xl bg-[#090A0F] border border-white/15 text-sm font-mono text-white"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label className="block text-xs font-semibold uppercase tracking-wider text-slate-300">
                      Current Registered Email
                    </label>
                    <input
                      type="text"
                      disabled
                      value={bundle?.user?.email || ''}
                      className="w-full px-4 py-2.5 rounded-xl bg-[#090A0F] border border-white/10 text-sm text-slate-400"
                    />
                  </div>
                </div>
                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={saving}
                    className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-extrabold text-xs cursor-pointer"
                  >
                    Save Profile
                  </button>
                </div>
              </form>

              {/* Change Password */}
              <form
                onSubmit={handleChangePassword}
                className="rounded-2xl bg-[#11131C] border border-white/10 p-6 space-y-4"
              >
                <h2 className="text-lg font-extrabold text-white">Change Password</h2>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div className="space-y-1.5">
                    <label className="block text-xs font-semibold uppercase tracking-wider text-slate-300">
                      Current Password
                    </label>
                    <input
                      type="password"
                      required
                      value={currentPassword}
                      onChange={(e) => setCurrentPassword(e.target.value)}
                      className="w-full px-4 py-2.5 rounded-xl bg-[#090A0F] border border-white/15 text-sm text-white"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label className="block text-xs font-semibold uppercase tracking-wider text-slate-300">
                      New Password
                    </label>
                    <input
                      type="password"
                      required
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      className="w-full px-4 py-2.5 rounded-xl bg-[#090A0F] border border-white/15 text-sm text-white"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label className="block text-xs font-semibold uppercase tracking-wider text-slate-300">
                      Confirm New Password
                    </label>
                    <input
                      type="password"
                      required
                      value={confirmNewPassword}
                      onChange={(e) => setConfirmNewPassword(e.target.value)}
                      className="w-full px-4 py-2.5 rounded-xl bg-[#090A0F] border border-white/15 text-sm text-white"
                    />
                  </div>
                </div>
                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={saving}
                    className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-extrabold text-xs cursor-pointer"
                  >
                    Update Password
                  </button>
                </div>
              </form>

              {/* Update Email with Verification */}
              <form
                onSubmit={handleEmailChangeFlow}
                className="rounded-2xl bg-[#11131C] border border-white/10 p-6 space-y-4"
              >
                <h2 className="text-lg font-extrabold text-white">
                  Update Email Address (Verified)
                </h2>
                {emailStep === 'request' ? (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="space-y-1.5">
                      <label className="block text-xs font-semibold uppercase tracking-wider text-slate-300">
                        New Email Address
                      </label>
                      <input
                        type="email"
                        required
                        value={newEmailInput}
                        onChange={(e) => setNewEmailInput(e.target.value)}
                        placeholder="new-email@example.com"
                        className="w-full px-4 py-2.5 rounded-xl bg-[#090A0F] border border-white/15 text-sm text-white"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <label className="block text-xs font-semibold uppercase tracking-wider text-slate-300">
                        Current Account Password
                      </label>
                      <input
                        type="password"
                        required
                        value={emailVerifyPassword}
                        onChange={(e) => setEmailVerifyPassword(e.target.value)}
                        className="w-full px-4 py-2.5 rounded-xl bg-[#090A0F] border border-white/15 text-sm text-white"
                      />
                    </div>
                  </div>
                ) : (
                  <div className="space-y-3">
                    {emailCodeHint && (
                      <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-xs font-mono text-emerald-300">
                        Verification Code for {newEmailInput}: <strong>{emailCodeHint}</strong>
                      </div>
                    )}
                    <div className="space-y-1.5">
                      <label className="block text-xs font-semibold uppercase tracking-wider text-slate-300">
                        Enter 6-Digit Verification Code
                      </label>
                      <input
                        type="text"
                        required
                        value={emailVerifyCode}
                        onChange={(e) => setEmailVerifyCode(e.target.value)}
                        className="w-full px-4 py-2.5 rounded-xl bg-[#090A0F] border border-white/15 text-sm font-mono text-white"
                      />
                    </div>
                  </div>
                )}
                <div className="flex justify-end gap-2">
                  {emailStep === 'confirm' && (
                    <button
                      type="button"
                      onClick={() => setEmailStep('request')}
                      className="px-4 py-2 rounded-xl bg-white/5 text-xs text-slate-300 cursor-pointer"
                    >
                      Cancel
                    </button>
                  )}
                  <button
                    type="submit"
                    disabled={saving}
                    className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-extrabold text-xs cursor-pointer"
                  >
                    {emailStep === 'request'
                      ? 'Send Verification Code'
                      : 'Confirm & Update Email'}
                  </button>
                </div>
              </form>

              {/* Danger Zone: Logout & Delete Account */}
              <div className="rounded-2xl bg-rose-950/20 border border-rose-500/30 p-6 flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h3 className="text-sm font-extrabold text-rose-300">
                    Delete Tenant Account &amp; Configuration
                  </h3>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Permanently removes your bot configuration, public pairing slug, and account
                    records.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowDeleteAccountModal(true)}
                  className="px-4 py-2.5 rounded-xl bg-rose-500 hover:bg-rose-400 text-slate-950 font-extrabold text-xs inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Delete Account</span>
                </button>
              </div>
            </div>
          )}
        </section>
      </div>

      {/* Delete Account Confirmation Modal */}
      {showDeleteAccountModal && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl bg-[#12151F] border border-rose-500/40 p-6 space-y-4 shadow-2xl">
            <h3 className="text-lg font-extrabold text-white">Confirm Account Deletion</h3>
            <p className="text-xs text-slate-300">
              Enter your current password to permanently delete your account and release{' '}
              <code className="font-mono text-rose-400">/pair/{slug}</code>.
            </p>
            <input
              type="password"
              value={deleteAccountPassword}
              onChange={(e) => setDeleteAccountPassword(e.target.value)}
              placeholder="Enter your password"
              className="w-full px-4 py-2.5 rounded-xl bg-[#090A0F] border border-white/15 text-sm text-white"
            />
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowDeleteAccountModal(false)}
                className="px-4 py-2 rounded-xl bg-white/5 text-xs font-semibold text-slate-300 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!deleteAccountPassword || saving}
                onClick={handleDeleteAccount}
                className="px-4 py-2 rounded-xl bg-rose-500 hover:bg-rose-400 text-slate-950 font-extrabold text-xs cursor-pointer disabled:opacity-50"
              >
                Permanently Delete
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
