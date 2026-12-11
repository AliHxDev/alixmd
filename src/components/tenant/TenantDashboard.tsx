import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  AlertCircle,
  Award,
  Bot,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  Gift,
  Image as ImageIcon,
  KeyRound,
  LayoutDashboard,
  Loader2,
  LogOut,
  MessageSquare,
  Moon,
  Palette,
  Plus,
  Power,
  RefreshCw,
  Save,
  Settings,
  ShieldCheck,
  Sliders,
  Smartphone,
  Sparkles,
  Sun,
  Trash2,
  Upload,
  User,
  Users,
  Wifi,
  WifiOff,
  Zap,
} from 'lucide-react';
import { apiFetch, buildMountedPath } from '../../config/backendUrl';
import {
  sanitizePairingCode,
  normalizePairingCodeDraft,
  formatPairingCode,
} from '../../utils/phone';
import {
  TenantPublicPairPage,
  writeCachedPublicTenant,
  type PublicTenantPayload,
} from './TenantPublicPairPage';
import {
  TENANT_STUDIO_PRESETS,
  TENANT_BACKGROUND_STYLE_OPTIONS,
  normalizePresetKey,
  type TenantThemePresetDefinition,
} from '../../utils/tenantPresets';
import type {
  TenantBotBehaviorConfig,
  TenantBotTemplatesConfig,
  TenantAutoReplyRule,
  TenantPairedDeviceDetail,
} from '../../types';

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
  | 'bot-controls'
  | 'customization'
  | 'channel'
  | 'connection'
  | 'account';

type ThemePreset = TenantThemePresetDefinition;

const DEFAULT_PRESETS: ThemePreset[] = TENANT_STUDIO_PRESETS;

const DEFAULT_BEHAVIOR_STATE: TenantBotBehaviorConfig = {
  prefix: '.',
  botMode: 'public',
  autoStatusView: false,
  autoStatusReact: false,
  autoStatusEmoji: '❤️',
  antiDelete: true,
  antiDeleteTarget: 'dm',
  autoTyping: false,
  autoRecord: false,
  autoRead: false,
  alwaysOnline: false,
};

const DEFAULT_TEMPLATES_STATE: TenantBotTemplatesConfig = {
  connectedMessage: '',
  menuFooter: '',
  menuBio: '',
  socialYoutube: '',
  socialInstagram: '',
  socialTiktok: '',
};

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
  const [shakeSection, setShakeSection] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  // Bot Settings Form State
  const [botName, setBotName] = useState<string>(bundle?.botConfig?.bot_name || '');
  const [ownerName, setOwnerName] = useState<string>(bundle?.botConfig?.owner_name || '');
  const [description, setDescription] = useState<string>(bundle?.botConfig?.description || '');
  const [whatsappNumber, setWhatsappNumber] = useState<string>(
    bundle?.botConfig?.whatsapp_number || ''
  );
  const [customSlug, setCustomSlug] = useState<string>(bundle?.botConfig?.custom_slug || '');
  const [customPairingCode, setCustomPairingCode] = useState<string>(
    bundle?.botConfig?.custom_pairing_code || ''
  );
  const [logoUrl, setLogoUrl] = useState<string>(bundle?.botConfig?.logo_url || '');

  // Per-Bot Behavior, Custom Templates & Auto-Reply Rules State
  const [behavior, setBehavior] = useState<TenantBotBehaviorConfig>(
    bundle?.botControls?.behavior || DEFAULT_BEHAVIOR_STATE
  );
  const [templates, setTemplates] = useState<TenantBotTemplatesConfig>(
    bundle?.botControls?.templates || DEFAULT_TEMPLATES_STATE
  );
  const [autoReplyRules, setAutoReplyRules] = useState<TenantAutoReplyRule[]>(
    Array.isArray(bundle?.botControls?.autoReplyRules) ? bundle.botControls.autoReplyRules : []
  );
  const [newRuleTrigger, setNewRuleTrigger] = useState<string>('');
  const [newRuleResponse, setNewRuleResponse] = useState<string>('');
  const [newRuleMatchMode, setNewRuleMatchMode] = useState<'contains' | 'exact'>('contains');
  const [autoReplySaving, setAutoReplySaving] = useState<boolean>(false);

  // Paired Devices & Live Stats State
  const [pairedDevices, setPairedDevices] = useState<TenantPairedDeviceDetail[]>(
    Array.isArray(bundle?.pairedDevices) ? bundle.pairedDevices : []
  );
  const [deviceActionPhone, setDeviceActionPhone] = useState<string | null>(null);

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
    normalizePresetKey(
      bundle?.customization?.preset_key ||
        bundle?.customization?.preset_name ||
        'obsidian-emerald'
    )
  );
  const [customLogoUrl, setCustomLogoUrl] = useState<string>(
    bundle?.customization?.custom_logo_url || bundle?.customization?.logo_url || ''
  );
  const [wallpaperUrl, setWallpaperUrl] = useState<string>(
    bundle?.customization?.wallpaper_url || ''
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

  // Account Settings State
  const [profileUsername, setProfileUsername] = useState<string>(bundle?.user?.username || '');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [showCurrentPassword, setShowCurrentPassword] = useState(false);
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmNewPassword, setShowConfirmNewPassword] = useState(false);

  const [newEmailInput, setNewEmailInput] = useState('');
  const [emailVerifyPassword, setEmailVerifyPassword] = useState('');
  const [showEmailVerifyPassword, setShowEmailVerifyPassword] = useState(false);
  const [emailVerifyCode, setEmailVerifyCode] = useState('');
  const [emailCodeHint, setEmailCodeHint] = useState<string | null>(null);
  const [emailStep, setEmailStep] = useState<'request' | 'confirm'>('request');

  const [showDeleteAccountModal, setShowDeleteAccountModal] = useState(false);
  const [deleteAccountPassword, setDeleteAccountPassword] = useState('');
  const [showDeletePassword, setShowDeletePassword] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const botLogoInputRef = useRef<HTMLInputElement | null>(null);
  const pageLogoInputRef = useRef<HTMLInputElement | null>(null);
  const wallpaperInputRef = useRef<HTMLInputElement | null>(null);

  const showNotice = (text: string, type: 'success' | 'error' = 'success') => {
    setToast({ text, type });
    setTimeout(() => setToast(null), 3800);
  };

  const triggerShake = () => {
    setShakeSection(false);
    requestAnimationFrame(() => setShakeSection(true));
    setTimeout(() => setShakeSection(false), 380);
  };

  const copyWithFeedback = (text: string, key: string, message: string) => {
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedId(key);
    showNotice(message, 'success');
    setTimeout(() => setCopiedId(null), 2000);
  };

  // Sync local state when bundle prop updates
  useEffect(() => {
    if (!bundle) return;
    setBotName(bundle.botConfig?.bot_name || '');
    setOwnerName(bundle.botConfig?.owner_name || '');
    setDescription(bundle.botConfig?.description || '');
    setWhatsappNumber(bundle.botConfig?.whatsapp_number || '');
    setCustomSlug(bundle.botConfig?.custom_slug || '');
    setCustomPairingCode(bundle.botConfig?.custom_pairing_code || '');
    setLogoUrl(bundle.botConfig?.logo_url || '');
    setChannelUrl(bundle.botConfig?.channel_url || '');
    setChannelForwarding(bundle.botConfig?.channel_forwarding_enabled !== 0);

    if (bundle.botControls) {
      if (bundle.botControls.behavior) {
        setBehavior({ ...DEFAULT_BEHAVIOR_STATE, ...bundle.botControls.behavior });
      }
      if (bundle.botControls.templates) {
        setTemplates({ ...DEFAULT_TEMPLATES_STATE, ...bundle.botControls.templates });
      }
      if (Array.isArray(bundle.botControls.autoReplyRules)) {
        setAutoReplyRules(bundle.botControls.autoReplyRules);
      }
    }
    if (Array.isArray(bundle.pairedDevices)) {
      setPairedDevices(bundle.pairedDevices);
    }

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
        normalizePresetKey(
          bundle.customization.preset_key ||
            bundle.customization.preset_name ||
            'obsidian-emerald'
        )
      );
      setCustomLogoUrl(
        bundle.customization.custom_logo_url || bundle.customization.logo_url || ''
      );
      setWallpaperUrl(bundle.customization.wallpaper_url || '');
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
      const [statusRes, devicesRes] = await Promise.all([
        apiFetch('/api/tenants/connection/status', {
          headers: { Authorization: `Bearer ${token}` },
        }),
        apiFetch('/api/tenants/devices', {
          headers: { Authorization: `Bearer ${token}` },
        }),
      ]);
      const statusJson = await statusRes.json().catch(() => ({}));
      if (statusRes.ok && statusJson.success && statusJson.data) {
        setConnStatus(statusJson.data);
      }
      const devicesJson = await devicesRes.json().catch(() => ({}));
      if (devicesRes.ok && devicesJson.success && devicesJson.data?.devices) {
        setPairedDevices(devicesJson.data.devices);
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
    const errors: Record<string, string> = {};
    if (botName.trim().length < 2) errors.botName = 'Enter a Bot Name (at least 2 characters).';
    if (ownerName.trim().length < 2) errors.ownerName = 'Enter an Owner Name (at least 2 characters).';
    if (whatsappNumber.replace(/[^\d]/g, '').length < 8) {
      errors.whatsappNumber = 'Enter a valid WhatsApp number with country code.';
    }
    if (customSlug.trim().length < 3) {
      errors.customSlug = 'Custom URL slug must be at least 3 characters.';
    }
    const rawCustomCode = customPairingCode.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (rawCustomCode && (rawCustomCode.length < 3 || rawCustomCode.length > 8)) {
      errors.customPairingCode = 'Custom pairing code must be 3 to 8 letters/numbers (or leave blank for random).';
    }
    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors);
      triggerShake();
      return;
    }
    setFieldErrors({});
    setSaving(true);
    try {
      const normalizedCustomCode = rawCustomCode ? sanitizePairingCode(rawCustomCode) : '';
      const res = await apiFetch('/api/tenants/bot-settings', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          botName: botName.trim(),
          ownerName: ownerName.trim(),
          description: description.trim(),
          whatsappNumber: whatsappNumber.replace(/[^\d]/g, ''),
          logoUrl,
          customSlug: customSlug.trim(),
          customPairingCode: normalizedCustomCode,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        throw new Error(json.message || json.error || 'Failed to update bot settings.');
      }
      onBundleUpdated(json.data);
      showNotice('Bot settings saved and isolated branding updated.');
    } catch (err: any) {
      showNotice(err?.message || 'Error saving bot settings.', 'error');
      triggerShake();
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
          wallpaperUrl,
          showChannelBanner,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        throw new Error(json.message || 'Failed to save web settings.');
      }
      onBundleUpdated(json.data);
      try {
        const updatedSlug = json.data?.botConfig?.custom_slug || bundle.botConfig?.custom_slug;
        const updatedCust = json.data?.pageCustomization || json.data?.customization;
        if (updatedSlug && updatedCust) {
          writeCachedPublicTenant(updatedSlug, {
            slug: updatedSlug,
            botName: json.data?.botConfig?.bot_name || bundle.botConfig?.bot_name || 'Bot',
            ownerName: json.data?.botConfig?.owner_name || bundle.botConfig?.owner_name || 'Owner',
            description: json.data?.botConfig?.description || bundle.botConfig?.description || '',
            logoUrl: updatedCust.logo_url || json.data?.botConfig?.logo_url || '',
            channelUrl: json.data?.botConfig?.channel_url || bundle.botConfig?.channel_url || '',
            channelName: json.data?.botConfig?.channel_name || bundle.botConfig?.channel_name || '',
            channelVerified: Boolean(json.data?.botConfig?.channel_url || bundle.botConfig?.channel_url),
            connectionMode: json.data?.botConfig?.connection_method || 'code',
            connectionStatus: json.data?.connection?.connection_status || 'ready',
            customPairingCode: json.data?.botConfig?.custom_pairing_code || '',
            hasCustomPairingCode: Boolean(json.data?.botConfig?.custom_pairing_code),
            customization: {
              page_title: updatedCust.page_title || pageTitle,
              page_heading: updatedCust.page_heading || pageHeading,
              page_description: updatedCust.page_description || pageDescription,
              primary_color: updatedCust.primary_color || primaryColor,
              secondary_color: updatedCust.secondary_color || secondaryColor,
              accent_color: updatedCust.accent_color || accentColor,
              background_style: updatedCust.background_style || backgroundStyle,
              button_style: updatedCust.button_style || buttonStyle,
              button_label: updatedCust.button_label || buttonLabel,
              font_family: updatedCust.font_family || fontFamily,
              theme_mode: updatedCust.theme_mode === 'light' ? 'light' : 'dark',
              preset_key: updatedCust.preset_key || updatedCust.preset_name || presetKey,
              custom_logo_url: updatedCust.custom_logo_url || updatedCust.logo_url || customLogoUrl,
              wallpaper_url: updatedCust.wallpaper_url || wallpaperUrl,
              show_channel_banner: updatedCust.show_channel_banner !== 0 ? 1 : 0,
            },
          });
        }
      } catch {}
      showNotice('Web settings and pairing site published!');
    } catch (err: any) {
      showNotice(err?.message || 'Error saving web settings.', 'error');
      triggerShake();
    } finally {
      setSaving(false);
    }
  };

  // Validate & Save Channel Settings
  const handleValidateChannel = async () => {
    if (!channelUrl.trim()) {
      setFieldErrors((p) => ({ ...p, channelUrl: 'Enter a WhatsApp Channel URL first.' }));
      triggerShake();
      return;
    }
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
        throw new Error(json.message || json.error || 'Invalid channel URL.');
      }
      setFieldErrors((p) => ({ ...p, channelUrl: '' }));
      setChannelPreview(json.data);
      setChannelUrl(json.data.normalizedUrl);
      showNotice(`Verified channel: ${json.data.name}`);
    } catch (err: any) {
      showNotice(err?.message || 'Channel validation failed.', 'error');
      triggerShake();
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
          channelJid: channelPreview?.resolvedJid || channelPreview?.jid || undefined,
          channelName: channelPreview?.name || undefined,
          channelForwardingEnabled: channelForwarding,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        throw new Error(json.message || json.error || 'Could not update channel settings.');
      }
      onBundleUpdated(json.data);
      showNotice('WhatsApp Channel configuration updated!');
    } catch (err: any) {
      showNotice(err?.message || 'Error updating channel settings.', 'error');
      triggerShake();
    } finally {
      setSaving(false);
    }
  };

  // Connection Actions
  const handleGenerateOwnerPairCode = async () => {
    setConnLoading(true);
    setConnPairCode(null);
    try {
      const cleanedConnCustom = customPairingCode.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
      const res = await apiFetch('/api/tenants/connection/reconnect', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          phoneNumber: connPhoneInput || whatsappNumber,
          ...(cleanedConnCustom.length >= 3
            ? { customCode: sanitizePairingCode(cleanedConnCustom) }
            : {}),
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
      triggerShake();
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

  // Save Per-Bot Behavior & Custom Templates
  const handleSaveBotControls = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setSaving(true);
    try {
      const res = await apiFetch('/api/tenants/bot-controls', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          behavior,
          templates,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        throw new Error(json.message || json.error || 'Could not save bot controls.');
      }
      onBundleUpdated(json.data);
      showNotice('Bot behavior, prefix, and message templates saved & synced to active sessions!');
    } catch (err: any) {
      showNotice(err?.message || 'Error saving bot controls.', 'error');
      triggerShake();
    } finally {
      setSaving(false);
    }
  };

  // Add Auto-Reply / Custom Command Rule
  const handleAddAutoReplyRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newRuleTrigger.trim() || !newRuleResponse.trim()) {
      showNotice('Enter both a trigger keyword/command and an auto-reply message.', 'error');
      triggerShake();
      return;
    }
    setAutoReplySaving(true);
    try {
      const res = await apiFetch('/api/tenants/auto-replies', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          trigger: newRuleTrigger.trim(),
          response: newRuleResponse.trim(),
          matchMode: newRuleMatchMode,
          enabled: true,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        throw new Error(json.message || json.error || 'Failed to add auto-reply rule.');
      }
      onBundleUpdated(json.data);
      setNewRuleTrigger('');
      setNewRuleResponse('');
      showNotice('Auto-reply / custom command rule added!');
    } catch (err: any) {
      showNotice(err?.message || 'Error adding auto-reply rule.', 'error');
      triggerShake();
    } finally {
      setAutoReplySaving(false);
    }
  };

  const handleToggleAutoReplyRule = async (ruleId: string, enabled: boolean) => {
    setAutoReplySaving(true);
    try {
      const res = await apiFetch(`/api/tenants/auto-replies/${encodeURIComponent(ruleId)}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ enabled }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        throw new Error(json.message || 'Could not toggle rule.');
      }
      onBundleUpdated(json.data);
      showNotice(enabled ? 'Auto-reply rule enabled.' : 'Auto-reply rule paused.');
    } catch (err: any) {
      showNotice(err?.message || 'Error updating rule.', 'error');
    } finally {
      setAutoReplySaving(false);
    }
  };

  const handleDeleteAutoReplyRule = async (ruleId: string) => {
    setAutoReplySaving(true);
    try {
      const res = await apiFetch(`/api/tenants/auto-replies/${encodeURIComponent(ruleId)}`, {
        method: 'DELETE',
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        throw new Error(json.message || 'Could not delete rule.');
      }
      onBundleUpdated(json.data);
      showNotice('Auto-reply rule deleted.');
    } catch (err: any) {
      showNotice(err?.message || 'Error deleting rule.', 'error');
    } finally {
      setAutoReplySaving(false);
    }
  };

  // Per-Device Reconnect / Disconnect / Remove Actions
  const handleDeviceReconnect = async (phone: string) => {
    setDeviceActionPhone(phone);
    setConnPairCode(null);
    try {
      const res = await apiFetch(`/api/tenants/devices/${encodeURIComponent(phone)}/reconnect`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({}),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        throw new Error(json.message || json.error || 'Could not reconnect device.');
      }
      if (json.data?.code) {
        setConnPairCode(json.data.code);
      }
      if (json.data?.bundle) {
        onBundleUpdated(json.data.bundle);
      }
      showNotice(`Pairing code generated for +${phone}! Enter it in WhatsApp Linked Devices.`);
      void fetchLiveConnectionStatus();
    } catch (err: any) {
      showNotice(err?.message || 'Device reconnect failed.', 'error');
    } finally {
      setDeviceActionPhone(null);
    }
  };

  const handleDeviceDisconnect = async (phone: string) => {
    setDeviceActionPhone(phone);
    try {
      const res = await apiFetch(`/api/tenants/devices/${encodeURIComponent(phone)}/disconnect`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({}),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        throw new Error(json.message || json.error || 'Could not disconnect device.');
      }
      if (json.data?.bundle) {
        onBundleUpdated(json.data.bundle);
      }
      showNotice(`Device +${phone} disconnected.`);
      void fetchLiveConnectionStatus();
    } catch (err: any) {
      showNotice(err?.message || 'Device disconnect failed.', 'error');
    } finally {
      setDeviceActionPhone(null);
    }
  };

  const handleDeviceRemove = async (phone: string) => {
    setDeviceActionPhone(phone);
    try {
      const res = await apiFetch(`/api/tenants/devices/${encodeURIComponent(phone)}`, {
        method: 'DELETE',
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        throw new Error(json.message || json.error || 'Could not remove device.');
      }
      if (json.data?.bundle) {
        onBundleUpdated(json.data.bundle);
      }
      showNotice(`Device +${phone} removed from your paired slots.`);
      void fetchLiveConnectionStatus();
    } catch (err: any) {
      showNotice(err?.message || 'Error removing device.', 'error');
    } finally {
      setDeviceActionPhone(null);
    }
  };

  // Account Settings Actions
  const handleUpdateProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!/^[a-zA-Z0-9_-]{3,28}$/.test(profileUsername.trim())) {
      setFieldErrors({ profileUsername: 'Username must be 3-28 characters.' });
      triggerShake();
      return;
    }
    setFieldErrors({});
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
      triggerShake();
    } finally {
      setSaving(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    const errors: Record<string, string> = {};
    if (!currentPassword) errors.currentPassword = 'Enter your current password.';
    if (newPassword.length < 6) errors.newPassword = 'New password must be at least 6 characters.';
    if (confirmNewPassword !== newPassword) errors.confirmNewPassword = 'Passwords do not match.';
    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors);
      triggerShake();
      return;
    }
    setFieldErrors({});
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
      triggerShake();
    } finally {
      setSaving(false);
    }
  };

  const handleEmailChangeFlow = async (e: React.FormEvent) => {
    e.preventDefault();
    const errors: Record<string, string> = {};
    if (emailStep === 'request') {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(newEmailInput.trim())) {
        errors.newEmailInput = 'Enter a valid email address.';
      }
      if (!emailVerifyPassword) errors.emailVerifyPassword = 'Enter your current password.';
    } else if (!emailVerifyCode.trim()) {
      errors.emailVerifyCode = 'Enter the 6-digit verification code.';
    }
    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors);
      triggerShake();
      return;
    }
    setFieldErrors({});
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
      triggerShake();
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteAccount = async () => {
    if (!deleteAccountPassword) return;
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
        throw new Error(json.message || json.error || 'Could not delete account.');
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

  const usernameHandle = bundle?.user?.username || 'creator';
  const slug = customSlug || bundle?.botConfig?.custom_slug || usernameHandle || 'bot';
  const originUrl =
    typeof window !== 'undefined' ? window.location.origin : 'https://alixbot.site';
  const publicPairUrl = `${originUrl}${buildMountedPath(`/pair/${slug}`)}`;
  const studioUrl = `${originUrl}${buildMountedPath('/dashboard')}`;
  const referralCreateUrl = `${originUrl}${buildMountedPath('/create')}?ref=${encodeURIComponent(usernameHandle)}`;
  const referralPairUrl = `${originUrl}${buildMountedPath(`/pair/${slug}`)}?ref=${encodeURIComponent(usernameHandle)}`;

  // Construct live preview payload for Web Settings
  const livePreviewPayload: PublicTenantPayload = {
    slug,
    botName: botName || 'Custom Bot',
    ownerName: ownerName || 'Bot Owner',
    description: description || 'Multi-Device WhatsApp Bot',
    logoUrl,
    channelUrl,
    channelName: bundle?.botConfig?.channel_name || `${botName || 'Official'} Channel`,
    channelVerified: Boolean(bundle?.botConfig?.channel_verified),
    customPairingCode: customPairingCode.trim()
      ? sanitizePairingCode(customPairingCode.trim())
      : '',
    hasCustomPairingCode: Boolean(customPairingCode.trim()),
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
      wallpaper_url: wallpaperUrl,
      show_channel_banner: showChannelBanner ? 1 : 0,
    },
  };

  const planTier = (bundle?.botControls?.plan?.tier || 'free').toUpperCase();
  const basePairedLimit = Number(bundle?.botControls?.plan?.maxPairedNumbers || 2);
  const referralCount = Number(bundle?.botControls?.referralCount || 0);
  const referralBonusSlots = Number(bundle?.botControls?.referralBonusSlots || 0);
  const effectivePairedLimit = Number(
    bundle?.botControls?.effectivePairedLimit || basePairedLimit + referralBonusSlots
  );
  const referredCreatorsList: Array<{
    userId: string;
    username: string;
    botName: string;
    slug: string;
    createdAt: string;
  }> = Array.isArray(bundle?.botControls?.referrals) ? bundle.botControls.referrals : [];

  const navItems: Array<{
    id: DashboardSection;
    label: string;
    icon: React.ReactNode;
  }> = [
    { id: 'overview', label: 'Bots & Referrals', icon: <LayoutDashboard className="w-4 h-4" /> },
    { id: 'bot-settings', label: 'Bot Settings', icon: <Settings className="w-4 h-4" /> },
    { id: 'bot-controls', label: 'Bot Controls', icon: <Sliders className="w-4 h-4" /> },
    { id: 'customization', label: 'Web Settings', icon: <Palette className="w-4 h-4" /> },
    { id: 'channel', label: 'Channel', icon: <MessageSquare className="w-4 h-4" /> },
    { id: 'connection', label: 'Connections', icon: <Wifi className="w-4 h-4" /> },
    { id: 'account', label: 'Account', icon: <User className="w-4 h-4" /> },
  ];

  return (
    <div className="sigma-studio-canvas min-h-screen text-[#0F172A] flex flex-col selection:bg-[#4338CA] selection:text-white">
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

      {/* Floating Header Bar (Aligned to exact max-w-6xl container as Studio tabs & body) */}
      <header className="sticky top-0 z-30 pt-3 sm:pt-4 max-w-6xl mx-auto w-full px-4 sm:px-6">
        <nav
          aria-label="ALIX CLOUD Studio Header"
          className="sigma-glass-nav w-full rounded-2xl px-4 sm:px-5 min-h-16 py-2.5 flex items-center justify-between gap-3"
        >
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={onBackToMainPortal}
              className="flex items-center gap-3 text-left cursor-pointer min-h-[44px] min-w-0 group"
              aria-label="ALIX CLOUD Studio Home"
            >
              {logoUrl ? (
                <img
                  src={logoUrl}
                  alt={botName || 'Bot Logo'}
                  className="w-9 h-9 rounded-xl object-cover border border-slate-200 shrink-0"
                />
              ) : (
                <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-[#0F172A] via-[#1E1B4B] to-[#4338CA] flex items-center justify-center text-white shadow-md shrink-0 ring-1 ring-indigo-500/20 group-hover:scale-105 transition-transform duration-200">
                  <Bot className="w-4.5 h-4.5 text-emerald-300" />
                </div>
              )}
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="font-extrabold text-sm sm:text-base tracking-tight text-[#0F172A] truncate">
                    AliXBot Studio
                  </span>
                  <span className="hidden md:inline-block text-[11px] font-semibold text-[#64748B] border-l border-slate-300 pl-2">
                    alixbot.site
                  </span>
                </div>
                <p className="text-[11px] text-[#64748B] truncate">
                  {botName || 'My Bot Workspace'}
                </p>
              </div>
            </button>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <span className="hidden sm:inline-block text-xs font-bold text-[#334155] px-2">
              @{usernameHandle}
            </span>
            <button
              type="button"
              onClick={() => onOpenPublicPair(slug)}
              className="sigma-primary-btn px-3.5 sm:px-4 min-h-[44px] rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span>Pair Site</span>
            </button>
            <button
              type="button"
              onClick={onLogout}
              className="sigma-secondary-btn px-3 min-h-[44px] rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
              aria-label="Logout"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Logout</span>
            </button>
          </div>
        </nav>
      </header>

      {/* Main Centered Studio Container (max-w-6xl mx-auto w-full) */}
      <main className="relative z-10 flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 pt-5 pb-12 space-y-6">
        {/* Centered Studio Tabs */}
        <div className="sigma-glass-card rounded-2xl p-1.5">
          {/* Desktop 7-Column Bar */}
          <div
            role="tablist"
            aria-label="Studio Sections"
            className="hidden md:grid md:grid-cols-7 gap-1"
          >
            {navItems.map((item) => {
              const isActive = activeSection === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  onClick={() => {
                    setActiveSection(item.id);
                    setFieldErrors({});
                  }}
                  className={`min-h-[44px] px-2.5 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition-all duration-150 cursor-pointer whitespace-nowrap min-w-0 ${
                    isActive
                      ? 'bg-[#0F172A] text-white shadow-sm'
                      : 'text-[#334155] hover:text-[#0F172A] hover:bg-slate-100/80'
                  }`}
                >
                  <span className="shrink-0">{item.icon}</span>
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}
          </div>

          {/* Mobile Responsive 2-Col / 3-Col Grid (Zero Horizontal Overflow) */}
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5 md:hidden">
            {navItems.map((item) => {
              const isActive = activeSection === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setActiveSection(item.id);
                    setFieldErrors({});
                  }}
                  className={`min-h-[44px] px-3 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                    isActive
                      ? 'bg-[#0F172A] text-white shadow-sm'
                      : 'bg-white/70 text-[#334155] hover:bg-white'
                  }`}
                >
                  {item.icon}
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* ================= TAB 1: BOTS & REFERRALS ================= */}
        {activeSection === 'overview' && (
          <div key="tab-overview" className="space-y-6 sigma-panel-enter">
            {/* Executive Hero Bot Summary Card */}
            <div className="alix-dark-showcase rounded-3xl p-6 sm:p-7 text-white flex flex-col sm:flex-row sm:items-center justify-between gap-5">
              <div className="flex items-center gap-4 min-w-0">
                {logoUrl ? (
                  <img
                    src={logoUrl}
                    alt={botName}
                    className="w-16 h-16 rounded-2xl object-cover border border-white/20 shrink-0 shadow-lg"
                  />
                ) : (
                  <div className="w-16 h-16 rounded-2xl bg-gradient-to-br from-[#4338CA] to-[#059669] flex items-center justify-center text-white font-extrabold shrink-0 shadow-lg ring-1 ring-white/20">
                    <Bot className="w-8 h-8" />
                  </div>
                )}
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <h1 className="text-xl sm:text-2xl font-extrabold text-white truncate">
                      {botName || 'My WhatsApp Bot'}
                    </h1>
                    <span
                      className={`inline-flex items-center gap-1.5 text-xs font-bold whitespace-nowrap shrink-0 ${
                        isLiveConnected ? 'text-emerald-300' : 'text-indigo-200'
                      }`}
                    >
                      <span
                        className={`w-2 h-2 rounded-full ${
                          isLiveConnected ? 'bg-emerald-400 animate-pulse' : 'bg-indigo-300'
                        }`}
                      />
                      <span>{isLiveConnected ? 'Online & Connected' : 'Ready to Pair'}</span>
                    </span>
                  </div>
                  <p className="text-xs sm:text-sm text-slate-300 mt-1">
                    Owner: <span className="font-semibold text-white">{ownerName}</span> ·{' '}
                    WhatsApp:{' '}
                    <span className="font-semibold text-emerald-300 tabular-nums">
                      +{whatsappNumber || 'Not configured'}
                    </span>{' '}
                    · Prefix:{' '}
                    <span className="font-mono font-bold text-indigo-200">{behavior.prefix}</span> (
                    {behavior.botMode.toUpperCase()})
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setActiveSection('bot-controls')}
                  className="px-4 min-h-[44px] rounded-xl bg-white text-[#0F172A] hover:bg-indigo-50 font-bold text-xs inline-flex items-center gap-1.5 cursor-pointer transition-all duration-200 hover:-translate-y-0.5 shadow-sm"
                >
                  <Sliders className="w-3.5 h-3.5 text-[#4338CA]" />
                  <span>Bot Controls</span>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveSection('customization')}
                  className="px-4 min-h-[44px] rounded-xl bg-white/10 hover:bg-white/20 border border-white/20 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                >
                  <Palette className="w-3.5 h-3.5 text-emerald-300" />
                  <span>Web Settings</span>
                </button>
                <button
                  type="button"
                  onClick={onOpenWizard}
                  className="px-4 min-h-[44px] rounded-xl bg-white/10 hover:bg-white/20 border border-white/20 text-white text-xs font-bold cursor-pointer transition-colors"
                >
                  Setup Wizard
                </button>
              </div>
            </div>

            {/* 4 KPI Cards with Staggered Entrance */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="sigma-glass-card alix-card-lift alix-stagger-1 rounded-2xl p-4 space-y-1">
                <div className="text-[11px] font-bold uppercase tracking-wider text-[#64748B]">
                  Connection Status
                </div>
                <div className="text-base font-extrabold text-[#0F172A]">
                  {isLiveConnected ? 'Online & Active' : 'Standby / Ready'}
                </div>
                <div className="text-xs text-[#334155] tabular-nums">
                  {connStatus?.connected_phone
                    ? `+${connStatus.connected_phone}`
                    : 'Awaiting device link'}
                </div>
              </div>

              <div className="sigma-glass-card alix-card-lift alix-stagger-2 rounded-2xl p-4 space-y-1">
                <div className="text-[11px] font-bold uppercase tracking-wider text-[#64748B]">
                  Public Pairing Slug
                </div>
                <div className="text-base font-extrabold text-[#4338CA] truncate">
                  /pair/{slug}
                </div>
                <div className="text-xs text-[#334155] truncate">
                  {bundle?.botConfig?.custom_pairing_code
                    ? `Code: ${formatPairingCode(bundle.botConfig.custom_pairing_code)}`
                    : `Prefix: ${behavior.prefix} · Mode: ${behavior.botMode.toUpperCase()}`}
                </div>
              </div>

              <div className="sigma-glass-card alix-card-lift alix-stagger-2 rounded-2xl p-4 space-y-1">
                <div className="text-[11px] font-bold uppercase tracking-wider text-[#64748B]">
                  WhatsApp Channel
                </div>
                <div className="text-base font-extrabold text-[#0F172A] truncate">
                  {channelUrl ? 'Configured' : 'Not Linked'}
                </div>
                <div className="text-xs text-[#334155] truncate">
                  {bundle?.botConfig?.channel_name || 'Optional channel badge'}
                </div>
              </div>

              <div className="sigma-glass-card alix-card-lift alix-stagger-3 rounded-2xl p-4 space-y-1">
                <div className="text-[11px] font-bold uppercase tracking-wider text-[#64748B]">
                  Plan &amp; Device Slots
                </div>
                <div className="text-base font-extrabold text-[#059669] tabular-nums">
                  {planTier} · {pairedDevices.length} / {effectivePairedLimit} Devices
                </div>
                <div className="text-xs text-[#334155]">
                  Base {basePairedLimit} + {referralBonusSlots} referral bonus
                </div>
              </div>
            </div>

            {/* Personalized Links + Dynamic Referral Card */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="sigma-glass-card alix-card-lift rounded-2xl p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-extrabold uppercase tracking-wider text-[#4338CA]">
                    Public Pairing Website
                  </span>
                  <ExternalLink className="w-4 h-4 text-[#64748B]" />
                </div>
                <div className="text-sm font-bold text-[#0F172A] break-all">{publicPairUrl}</div>
                <p className="text-xs text-[#334155]">
                  Share this link with users to let them pair with your branded WhatsApp bot portal.
                </p>
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    type="button"
                    aria-label="Copy Public Pairing Link"
                    onClick={() =>
                      copyWithFeedback(publicPairUrl, 'pair-link', 'Public pairing link copied!')
                    }
                    className="sigma-secondary-btn px-4 min-h-[44px] rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    {copiedId === 'pair-link' ? (
                      <Check className="w-3.5 h-3.5 text-emerald-600" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                    <span>Copy Pair URL</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenPublicPair(slug)}
                    className="sigma-primary-btn px-4 min-h-[44px] rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <span>Open Pair Site</span>
                    <ExternalLink className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {/* Dynamic Referral Program Card */}
              <div className="sigma-glass-card alix-card-lift rounded-2xl p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-extrabold uppercase tracking-wider text-[#059669] inline-flex items-center gap-1.5">
                    <Gift className="w-3.5 h-3.5" />
                    <span>Creator Referral Link (+1 Slot / Referral)</span>
                  </span>
                  <span className="text-xs font-extrabold text-[#4338CA] tabular-nums">
                    {referralCount} Referrals (+{referralBonusSlots} Slots)
                  </span>
                </div>
                <div className="text-sm font-bold text-[#0F172A] break-all">
                  {referralCreateUrl}
                </div>
                <p className="text-xs text-[#334155]">
                  Every creator who launches a bot via{' '}
                  <strong className="text-[#0F172A]">@{usernameHandle}</strong> automatically
                  unlocks <strong>+1 bonus device pairing slot</strong> for your bot.
                </p>
                {referredCreatorsList.length > 0 && (
                  <div className="p-2.5 rounded-xl bg-emerald-50/80 border border-emerald-200/80 text-xs text-emerald-900 space-y-1">
                    <div className="font-bold">Referred Bot Creators:</div>
                    <div className="flex flex-wrap gap-1.5">
                      {referredCreatorsList.slice(0, 6).map((item) => (
                        <span
                          key={item.userId}
                          className="px-2 py-0.5 rounded-md bg-white border border-emerald-200 font-semibold text-[11px]"
                        >
                          @{item.username} ({item.botName})
                        </span>
                      ))}
                    </div>
                  </div>
                )}
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    type="button"
                    aria-label="Copy Referral Link"
                    onClick={() =>
                      copyWithFeedback(
                        referralCreateUrl,
                        'ref-link',
                        'Referral link copied!'
                      )
                    }
                    className="sigma-secondary-btn px-4 min-h-[44px] rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    {copiedId === 'ref-link' ? (
                      <Check className="w-3.5 h-3.5 text-emerald-600" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                    <span>Copy Link</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      copyWithFeedback(
                        referralPairUrl,
                        'ref-pair-link',
                        'Pair referral link copied!'
                      )
                    }
                    className="sigma-secondary-btn px-4 min-h-[44px] rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    <span>Copy Pair Referral</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      copyWithFeedback(studioUrl, 'studio-link', 'Studio URL copied!')
                    }
                    className="sigma-secondary-btn px-3 min-h-[44px] rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <span>Studio URL</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ================= TAB 2: BOT SETTINGS ================= */}
        {activeSection === 'bot-settings' && (
          <form
            key="tab-bot-settings"
            noValidate
            onSubmit={handleSaveBotSettings}
            className={`sigma-glass-card rounded-3xl p-6 sm:p-8 space-y-6 sigma-panel-enter ${
              shakeSection ? 'sigma-shake' : ''
            }`}
          >
            <div>
              <h2 className="text-xl font-extrabold text-[#0F172A]">
                Bot Identity &amp; Settings
              </h2>
              <p className="text-xs sm:text-sm text-[#334155] mt-1">
                Update your bot name, owner name, WhatsApp number, logo, and public slug. Changes
                apply across your public pairing portal and active bot sessions.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label
                  htmlFor="dash-bot-name"
                  className="block text-xs font-bold uppercase tracking-wider text-[#334155]"
                >
                  Bot Name
                </label>
                <input
                  id="dash-bot-name"
                  type="text"
                  value={botName}
                  onChange={(e) => {
                    setBotName(e.target.value);
                    if (fieldErrors.botName) setFieldErrors((p) => ({ ...p, botName: '' }));
                  }}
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
                  htmlFor="dash-owner-name"
                  className="block text-xs font-bold uppercase tracking-wider text-[#334155]"
                >
                  Owner Name
                </label>
                <input
                  id="dash-owner-name"
                  type="text"
                  value={ownerName}
                  onChange={(e) => {
                    setOwnerName(e.target.value);
                    if (fieldErrors.ownerName) setFieldErrors((p) => ({ ...p, ownerName: '' }));
                  }}
                  className={`sigma-input w-full px-4 min-h-[46px] rounded-xl text-sm ${
                    fieldErrors.ownerName ? 'sigma-input-error' : ''
                  }`}
                />
                {fieldErrors.ownerName && (
                  <p className="text-xs font-medium text-rose-600">{fieldErrors.ownerName}</p>
                )}
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="dash-wa-number"
                  className="block text-xs font-bold uppercase tracking-wider text-[#334155]"
                >
                  Owner WhatsApp Number
                </label>
                <input
                  id="dash-wa-number"
                  type="tel"
                  value={whatsappNumber}
                  onChange={(e) => {
                    setWhatsappNumber(e.target.value);
                    if (fieldErrors.whatsappNumber) {
                      setFieldErrors((p) => ({ ...p, whatsappNumber: '' }));
                    }
                  }}
                  placeholder="e.g. 923001234567"
                  className={`sigma-input w-full px-4 min-h-[46px] rounded-xl text-sm ${
                    fieldErrors.whatsappNumber ? 'sigma-input-error' : ''
                  }`}
                />
                {fieldErrors.whatsappNumber && (
                  <p className="text-xs font-medium text-rose-600">{fieldErrors.whatsappNumber}</p>
                )}
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="dash-custom-slug"
                  className="block text-xs font-bold uppercase tracking-wider text-[#334155]"
                >
                  Custom URL Slug (/pair/:slug)
                </label>
                <input
                  id="dash-custom-slug"
                  type="text"
                  value={customSlug}
                  onChange={(e) => {
                    setCustomSlug(
                      e.target.value
                        .toLowerCase()
                        .replace(/[^a-z0-9_-]/g, '-')
                        .slice(0, 32)
                    );
                    if (fieldErrors.customSlug) setFieldErrors((p) => ({ ...p, customSlug: '' }));
                  }}
                  className={`sigma-input w-full px-4 min-h-[46px] rounded-xl text-sm font-semibold text-[#4338CA] ${
                    fieldErrors.customSlug ? 'sigma-input-error' : ''
                  }`}
                />
                {fieldErrors.customSlug && (
                  <p className="text-xs font-medium text-rose-600">{fieldErrors.customSlug}</p>
                )}
              </div>
            </div>

            {/* Creator Custom 8-Char Pairing Code */}
            <div className="p-4 sm:p-5 rounded-2xl bg-white border border-slate-200 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <label
                    htmlFor="dash-custom-pair-code"
                    className="block text-xs font-bold uppercase tracking-wider text-[#0F172A]"
                  >
                    Default Custom 8-Character Pairing Code (Optional)
                  </label>
                  <p className="text-xs text-[#64748B] mt-0.5">
                    Set your preferred 8-character code so anyone linking via your pairing page or{' '}
                    <span className="font-semibold text-[#334155]">.pair</span> command generates
                    this code automatically.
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
              <div className="flex flex-col sm:flex-row sm:items-center gap-3">
                <div className="relative flex-1">
                  <KeyRound className="w-4 h-4 text-[#64748B] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="dash-custom-pair-code"
                    type="text"
                    maxLength={8}
                    value={customPairingCode}
                    onChange={(e) => {
                      const next = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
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
                  <div className="px-4 py-2.5 rounded-xl bg-indigo-50 border border-indigo-200 text-xs font-mono font-bold text-[#4338CA] shrink-0">
                    Active Preview: {formatPairingCode(sanitizePairingCode(customPairingCode))}
                  </div>
                )}
              </div>
              {fieldErrors.customPairingCode ? (
                <p className="text-xs font-medium text-rose-600">{fieldErrors.customPairingCode}</p>
              ) : normalizePairingCodeDraft(customPairingCode).adjusted ? (
                <p className="text-[11px] font-medium text-[#4338CA]">
                  WhatsApp keypad note: letters 0/O become 8, I becomes 1, and U becomes V so the
                  code always validates on WhatsApp.
                </p>
              ) : null}
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="dash-description"
                className="block text-xs font-bold uppercase tracking-wider text-[#334155]"
              >
                Bot Description
              </label>
              <textarea
                id="dash-description"
                rows={3}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                className="sigma-input w-full px-4 py-3 rounded-xl text-sm"
              />
            </div>

            {/* Bot Logo Upload */}
            <div className="space-y-2">
              <span className="block text-xs font-bold uppercase tracking-wider text-[#334155]">
                Bot Logo (PNG, JPG, JPEG, WEBP)
              </span>
              <input
                ref={botLogoInputRef}
                type="file"
                accept="image/png,image/jpeg,image/jpg,image/webp"
                onChange={(e) => handleImageFileSelect(e, (url) => setLogoUrl(url))}
                className="hidden"
              />
              <div className="flex flex-wrap items-center gap-4 p-4 rounded-2xl bg-white border border-slate-200">
                {logoUrl ? (
                  <img
                    src={logoUrl}
                    alt="Bot Logo"
                    className="w-16 h-16 rounded-xl object-cover border border-slate-200"
                  />
                ) : (
                  <div className="w-16 h-16 rounded-xl bg-[#F1F5F9] border border-slate-200 flex items-center justify-center text-[#64748B]">
                    <ImageIcon className="w-6 h-6" />
                  </div>
                )}
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => botLogoInputRef.current?.click()}
                    className="sigma-secondary-btn px-4 min-h-[44px] rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>{logoUrl ? 'Change Logo' : 'Upload Logo'}</span>
                  </button>
                  {logoUrl && (
                    <button
                      type="button"
                      onClick={() => setLogoUrl('')}
                      className="px-4 min-h-[44px] rounded-xl bg-rose-50 hover:bg-rose-100 border border-rose-200 text-xs font-bold text-rose-700 inline-flex items-center gap-1.5 cursor-pointer"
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
                className="sigma-primary-btn px-6 min-h-[46px] rounded-xl font-bold text-xs sm:text-sm inline-flex items-center gap-2 cursor-pointer"
              >
                {saving ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Save className="w-4 h-4" />
                )}
                <span>Save Bot Settings</span>
              </button>
            </div>
          </form>
        )}

        {/* ================= TAB 2.5: BOT CONTROLS, TEMPLATES & AUTO-REPLIES ================= */}
        {activeSection === 'bot-controls' && (
          <div key="tab-bot-controls" className="space-y-6 sigma-panel-enter">
            {/* Section 1: Per-Bot Behavior & Prefix Controls */}
            <form
              noValidate
              onSubmit={handleSaveBotControls}
              className={`sigma-glass-card rounded-3xl p-6 sm:p-8 space-y-6 ${
                shakeSection ? 'sigma-shake' : ''
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-xl font-extrabold text-[#0F172A]">
                    Per-Bot Behavior &amp; Prefix Controls
                  </h2>
                  <p className="text-xs sm:text-sm text-[#334155] mt-1">
                    Configure default command prefix, public vs private access mode, and automated
                    WhatsApp behaviors for every number paired under your bot.
                  </p>
                </div>
                <button
                  type="submit"
                  disabled={saving}
                  className="sigma-primary-btn px-5 min-h-[44px] rounded-xl font-bold text-xs inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {saving ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Save className="w-4 h-4" />
                  )}
                  <span>Save Behavior &amp; Templates</span>
                </button>
              </div>

              {/* Command Prefix & Bot Access Mode */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                <div className="p-4 rounded-2xl bg-white border border-slate-200 space-y-3">
                  <div>
                    <div className="text-xs font-extrabold uppercase tracking-wider text-[#0F172A]">
                      Command Prefix
                    </div>
                    <p className="text-xs text-[#64748B] mt-0.5">
                      Choose the symbol used to trigger commands like{' '}
                      <code className="font-mono font-bold text-[#4338CA]">
                        {behavior.prefix}menu
                      </code>{' '}
                      or{' '}
                      <code className="font-mono font-bold text-[#4338CA]">
                        {behavior.prefix}ping
                      </code>
                      .
                    </p>
                  </div>
                  <div className="grid grid-cols-4 gap-2">
                    {(['.', '!', '#', '/'] as const).map((pref) => {
                      const active = behavior.prefix === pref;
                      return (
                        <button
                          key={pref}
                          type="button"
                          onClick={() => setBehavior((prev) => ({ ...prev, prefix: pref }))}
                          className={`min-h-[44px] rounded-xl font-mono text-base font-black border transition cursor-pointer ${
                            active
                              ? 'bg-[#0F172A] text-white border-[#0F172A] shadow-sm'
                              : 'bg-[#F8FAFC] text-[#334155] border-slate-200 hover:bg-slate-100'
                          }`}
                        >
                          {pref}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="p-4 rounded-2xl bg-white border border-slate-200 space-y-3">
                  <div>
                    <div className="text-xs font-extrabold uppercase tracking-wider text-[#0F172A]">
                      Command Access Mode
                    </div>
                    <p className="text-xs text-[#64748B] mt-0.5">
                      Control whether everyone in chats can use commands or only the paired owner.
                    </p>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setBehavior((prev) => ({ ...prev, botMode: 'public' }))}
                      className={`min-h-[44px] px-3 rounded-xl text-xs font-bold border transition cursor-pointer ${
                        behavior.botMode === 'public'
                          ? 'bg-[#059669] text-white border-[#059669] shadow-sm'
                          : 'bg-[#F8FAFC] text-[#334155] border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      Public (Everyone)
                    </button>
                    <button
                      type="button"
                      onClick={() => setBehavior((prev) => ({ ...prev, botMode: 'private' }))}
                      className={`min-h-[44px] px-3 rounded-xl text-xs font-bold border transition cursor-pointer ${
                        behavior.botMode === 'private'
                          ? 'bg-[#4338CA] text-white border-[#4338CA] shadow-sm'
                          : 'bg-[#F8FAFC] text-[#334155] border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      Private (Owner Only)
                    </button>
                  </div>
                </div>
              </div>

              {/* Automated Feature Toggles */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
                <label className="p-4 rounded-2xl bg-white border border-slate-200 flex items-start gap-3 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={behavior.autoStatusView}
                    onChange={(e) =>
                      setBehavior((p) => ({ ...p, autoStatusView: e.target.checked }))
                    }
                    className="mt-1 w-4 h-4 rounded accent-[#4338CA]"
                  />
                  <div>
                    <div className="text-xs font-bold text-[#0F172A]">Auto Status View</div>
                    <div className="text-[11px] text-[#64748B] mt-0.5">
                      Automatically view contact WhatsApp statuses immediately.
                    </div>
                  </div>
                </label>

                <div className="p-4 rounded-2xl bg-white border border-slate-200 space-y-2">
                  <label className="flex items-start gap-3 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={behavior.autoStatusReact}
                      onChange={(e) =>
                        setBehavior((p) => ({ ...p, autoStatusReact: e.target.checked }))
                      }
                      className="mt-1 w-4 h-4 rounded accent-[#4338CA]"
                    />
                    <div className="flex-1">
                      <div className="text-xs font-bold text-[#0F172A]">Auto Status React</div>
                      <div className="text-[11px] text-[#64748B] mt-0.5">
                        React to contact statuses with your custom emoji.
                      </div>
                    </div>
                  </label>
                  <div className="flex items-center gap-2 pl-7">
                    <span className="text-[11px] font-bold text-[#64748B]">Emoji:</span>
                    <input
                      type="text"
                      aria-label="Auto Status React Emoji"
                      maxLength={8}
                      value={behavior.autoStatusEmoji}
                      onChange={(e) =>
                        setBehavior((p) => ({ ...p, autoStatusEmoji: e.target.value || '❤️' }))
                      }
                      className="sigma-input w-20 px-2.5 py-1 rounded-lg text-xs text-center"
                    />
                  </div>
                </div>

                <div className="p-4 rounded-2xl bg-white border border-slate-200 space-y-2">
                  <label className="flex items-start gap-3 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={behavior.antiDelete}
                      onChange={(e) => setBehavior((p) => ({ ...p, antiDelete: e.target.checked }))}
                      className="mt-1 w-4 h-4 rounded accent-[#4338CA]"
                    />
                    <div className="flex-1">
                      <div className="text-xs font-bold text-[#0F172A]">Anti-Delete Recovery</div>
                      <div className="text-[11px] text-[#64748B] mt-0.5">
                        Recover deleted messages and forward them automatically.
                      </div>
                    </div>
                  </label>
                  <div className="flex items-center gap-2 pl-7">
                    <span className="text-[11px] font-bold text-[#64748B]">Target:</span>
                    <select
                      aria-label="Anti-Delete Recovery Target"
                      value={behavior.antiDeleteTarget}
                      onChange={(e) =>
                        setBehavior((p) => ({
                          ...p,
                          antiDeleteTarget: e.target.value === 'chat' ? 'chat' : 'dm',
                        }))
                      }
                      className="sigma-input px-2.5 py-1 rounded-lg text-xs font-semibold"
                    >
                      <option value="dm">Owner Private DM</option>
                      <option value="chat">Same Chat</option>
                    </select>
                  </div>
                </div>

                <label className="p-4 rounded-2xl bg-white border border-slate-200 flex items-start gap-3 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={behavior.autoTyping}
                    onChange={(e) => setBehavior((p) => ({ ...p, autoTyping: e.target.checked }))}
                    className="mt-1 w-4 h-4 rounded accent-[#4338CA]"
                  />
                  <div>
                    <div className="text-xs font-bold text-[#0F172A]">Auto-Typing Indicator</div>
                    <div className="text-[11px] text-[#64748B] mt-0.5">
                      Show typing presence when messages arrive.
                    </div>
                  </div>
                </label>

                <label className="p-4 rounded-2xl bg-white border border-slate-200 flex items-start gap-3 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={behavior.autoRecord}
                    onChange={(e) => setBehavior((p) => ({ ...p, autoRecord: e.target.checked }))}
                    className="mt-1 w-4 h-4 rounded accent-[#4338CA]"
                  />
                  <div>
                    <div className="text-xs font-bold text-[#0F172A]">
                      Auto-Recording Indicator
                    </div>
                    <div className="text-[11px] text-[#64748B] mt-0.5">
                      Show voice recording presence on incoming chats.
                    </div>
                  </div>
                </label>

                <label className="p-4 rounded-2xl bg-white border border-slate-200 flex items-start gap-3 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={behavior.autoRead}
                    onChange={(e) => setBehavior((p) => ({ ...p, autoRead: e.target.checked }))}
                    className="mt-1 w-4 h-4 rounded accent-[#4338CA]"
                  />
                  <div>
                    <div className="text-xs font-bold text-[#0F172A]">Auto-Read (Blue Tick)</div>
                    <div className="text-[11px] text-[#64748B] mt-0.5">
                      Mark incoming WhatsApp messages as read automatically.
                    </div>
                  </div>
                </label>

                <label className="p-4 rounded-2xl bg-white border border-slate-200 flex items-start gap-3 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={behavior.alwaysOnline}
                    onChange={(e) => setBehavior((p) => ({ ...p, alwaysOnline: e.target.checked }))}
                    className="mt-1 w-4 h-4 rounded accent-[#4338CA]"
                  />
                  <div>
                    <div className="text-xs font-bold text-[#0F172A]">Always Online Presence</div>
                    <div className="text-[11px] text-[#64748B] mt-0.5">
                      Maintain available presence while session is connected.
                    </div>
                  </div>
                </label>
              </div>

              {/* Section 2: Custom Connected & Menu Message Editor */}
              <div className="pt-4 border-t border-slate-200/80 space-y-5">
                <div>
                  <h3 className="text-lg font-extrabold text-[#0F172A]">
                    Custom Connected &amp; Menu Message Editor
                  </h3>
                  <p className="text-xs sm:text-sm text-[#334155] mt-1">
                    Personalize the &ldquo;Bot Connected&rdquo; message sent when any user links
                    via <span className="font-semibold text-[#4338CA]">/pair/{slug}</span>, plus
                    your custom bio, social links, and menu footer inside{' '}
                    <code className="font-mono font-bold text-[#0F172A]">{behavior.prefix}menu</code>
                    .
                  </p>
                </div>

                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label
                      htmlFor="ctrl-connected-msg"
                      className="block text-xs font-bold uppercase tracking-wider text-[#334155]"
                    >
                      Custom &ldquo;Bot Connected&rdquo; Welcome Text (Optional)
                    </label>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {(['{botName}', '{ownerName}', '{prefix}', '{channelUrl}'] as const).map(
                        (tokenTag) => (
                          <button
                            key={tokenTag}
                            type="button"
                            onClick={() =>
                              setTemplates((prev) => ({
                                ...prev,
                                connectedMessage: `${prev.connectedMessage}${
                                  prev.connectedMessage ? ' ' : ''
                                }${tokenTag}`,
                              }))
                            }
                            className="px-2 py-0.5 rounded-md bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 text-[11px] font-mono font-bold text-[#4338CA] cursor-pointer"
                          >
                            +{tokenTag}
                          </button>
                        )
                      )}
                    </div>
                  </div>
                  <textarea
                    id="ctrl-connected-msg"
                    rows={3}
                    value={templates.connectedMessage}
                    onChange={(e) =>
                      setTemplates((p) => ({ ...p, connectedMessage: e.target.value }))
                    }
                    placeholder="Example: Welcome to *{botName}* by {ownerName}! Type *{prefix}menu* to explore all commands."
                    className="sigma-input w-full p-3.5 rounded-xl text-sm"
                  />
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <label
                      htmlFor="ctrl-menu-bio"
                      className="block text-xs font-bold uppercase tracking-wider text-[#334155]"
                    >
                      Menu Bio / Creator Tagline
                    </label>
                    <input
                      id="ctrl-menu-bio"
                      type="text"
                      value={templates.menuBio}
                      onChange={(e) => setTemplates((p) => ({ ...p, menuBio: e.target.value }))}
                      placeholder="e.g. Official Multi-Device Automation by Ali"
                      className="sigma-input w-full px-4 min-h-[46px] rounded-xl text-sm"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label
                      htmlFor="ctrl-menu-footer"
                      className="block text-xs font-bold uppercase tracking-wider text-[#334155]"
                    >
                      Custom Menu Footer Signature
                    </label>
                    <input
                      id="ctrl-menu-footer"
                      type="text"
                      value={templates.menuFooter}
                      onChange={(e) => setTemplates((p) => ({ ...p, menuFooter: e.target.value }))}
                      placeholder={`e.g. Powered by ${botName || 'My Bot'} • 2026`}
                      className="sigma-input w-full px-4 min-h-[46px] rounded-xl text-sm"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div className="space-y-1.5">
                    <label
                      htmlFor="ctrl-social-yt"
                      className="block text-xs font-bold uppercase tracking-wider text-[#334155]"
                    >
                      YouTube Link (Shown in .menu)
                    </label>
                    <input
                      id="ctrl-social-yt"
                      type="url"
                      value={templates.socialYoutube}
                      onChange={(e) =>
                        setTemplates((p) => ({ ...p, socialYoutube: e.target.value }))
                      }
                      placeholder="https://youtube.com/@yourchannel"
                      className="sigma-input w-full px-4 min-h-[46px] rounded-xl text-xs"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label
                      htmlFor="ctrl-social-ig"
                      className="block text-xs font-bold uppercase tracking-wider text-[#334155]"
                    >
                      Instagram Link (Shown in .menu)
                    </label>
                    <input
                      id="ctrl-social-ig"
                      type="url"
                      value={templates.socialInstagram}
                      onChange={(e) =>
                        setTemplates((p) => ({ ...p, socialInstagram: e.target.value }))
                      }
                      placeholder="https://instagram.com/yourhandle"
                      className="sigma-input w-full px-4 min-h-[46px] rounded-xl text-xs"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label
                      htmlFor="ctrl-social-tt"
                      className="block text-xs font-bold uppercase tracking-wider text-[#334155]"
                    >
                      TikTok Link (Shown in .menu)
                    </label>
                    <input
                      id="ctrl-social-tt"
                      type="url"
                      value={templates.socialTiktok}
                      onChange={(e) =>
                        setTemplates((p) => ({ ...p, socialTiktok: e.target.value }))
                      }
                      placeholder="https://tiktok.com/@yourhandle"
                      className="sigma-input w-full px-4 min-h-[46px] rounded-xl text-xs"
                    />
                  </div>
                </div>

                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={saving}
                    className="sigma-primary-btn px-6 min-h-[46px] rounded-xl font-bold text-xs sm:text-sm inline-flex items-center gap-2 cursor-pointer"
                  >
                    {saving ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Save className="w-4 h-4" />
                    )}
                    <span>Save Behavior &amp; Templates</span>
                  </button>
                </div>
              </div>
            </form>

            {/* Section 3: No-Code Auto-Reply & Custom Commands Builder */}
            <div className="sigma-glass-card rounded-3xl p-6 sm:p-8 space-y-5">
              <div>
                <h2 className="text-xl font-extrabold text-[#0F172A]">
                  No-Code Auto-Reply &amp; Custom Commands Builder
                </h2>
                <p className="text-xs sm:text-sm text-[#334155] mt-1">
                  Create custom keyword rules or custom commands (e.g.{' '}
                  <code className="font-mono font-bold text-[#4338CA]">price</code>,{' '}
                  <code className="font-mono font-bold text-[#4338CA]">rates</code>, or{' '}
                  <code className="font-mono font-bold text-[#4338CA]">{behavior.prefix}plans</code>
                  ). Whenever a message matches, your bot automatically replies with your branded
                  card.
                </p>
              </div>

              <form
                noValidate
                onSubmit={handleAddAutoReplyRule}
                className="p-4 sm:p-5 rounded-2xl bg-white border border-slate-200 space-y-4"
              >
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <div className="space-y-1.5 md:col-span-2">
                    <label
                      htmlFor="ar-trigger"
                      className="block text-xs font-bold uppercase tracking-wider text-[#334155]"
                    >
                      Trigger Keyword or Custom Command
                    </label>
                    <input
                      id="ar-trigger"
                      type="text"
                      value={newRuleTrigger}
                      onChange={(e) => setNewRuleTrigger(e.target.value)}
                      placeholder="e.g. price, support, or plans"
                      className="sigma-input w-full px-4 min-h-[46px] rounded-xl text-sm"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label
                      htmlFor="ar-match-mode"
                      className="block text-xs font-bold uppercase tracking-wider text-[#334155]"
                    >
                      Match Mode
                    </label>
                    <select
                      id="ar-match-mode"
                      value={newRuleMatchMode}
                      onChange={(e) =>
                        setNewRuleMatchMode(e.target.value === 'exact' ? 'exact' : 'contains')
                      }
                      className="sigma-input w-full px-3 min-h-[46px] rounded-xl text-xs font-semibold"
                    >
                      <option value="contains">Contains Keyword / Command</option>
                      <option value="exact">Exact Match / Command Only</option>
                    </select>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="ar-response"
                    className="block text-xs font-bold uppercase tracking-wider text-[#334155]"
                  >
                    Automated Reply Text
                  </label>
                  <textarea
                    id="ar-response"
                    rows={2}
                    value={newRuleResponse}
                    onChange={(e) => setNewRuleResponse(e.target.value)}
                    placeholder="Enter the message your bot should send automatically..."
                    className="sigma-input w-full p-3.5 rounded-xl text-sm"
                  />
                </div>

                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={autoReplySaving}
                    className="sigma-primary-btn px-5 min-h-[44px] rounded-xl font-bold text-xs inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    {autoReplySaving ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Plus className="w-4 h-4" />
                    )}
                    <span>Add Auto-Reply Rule</span>
                  </button>
                </div>
              </form>

              {autoReplyRules.length === 0 ? (
                <div className="p-6 rounded-2xl bg-white/70 border border-dashed border-slate-300 text-center text-xs text-[#64748B]">
                  No custom auto-reply or command rules added yet. Add your first keyword rule
                  above.
                </div>
              ) : (
                <div className="space-y-2.5">
                  {autoReplyRules.map((rule) => (
                    <div
                      key={rule.id}
                      className="p-4 rounded-2xl bg-white border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-xs font-extrabold text-[#4338CA] bg-indigo-50 border border-indigo-200 px-2.5 py-0.5 rounded-md">
                            {rule.trigger}
                          </span>
                          <span className="text-[11px] font-bold uppercase tracking-wider text-[#64748B]">
                            {rule.matchMode === 'exact' ? 'Exact Match' : 'Contains'}
                          </span>
                          <span
                            className={`text-[11px] font-bold uppercase ${
                              rule.enabled ? 'text-emerald-700' : 'text-amber-700'
                            }`}
                          >
                            • {rule.enabled ? 'Active' : 'Paused'}
                          </span>
                        </div>
                        <p className="text-xs text-[#334155] break-words">{rule.response}</p>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          disabled={autoReplySaving}
                          onClick={() => handleToggleAutoReplyRule(rule.id, !rule.enabled)}
                          className="sigma-secondary-btn px-3 min-h-[38px] rounded-xl text-xs font-bold cursor-pointer"
                        >
                          {rule.enabled ? 'Pause' : 'Enable'}
                        </button>
                        <button
                          type="button"
                          disabled={autoReplySaving}
                          onClick={() => handleDeleteAutoReplyRule(rule.id)}
                          aria-label={`Delete rule ${rule.trigger}`}
                          className="px-3 min-h-[38px] rounded-xl bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>Delete</span>
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* ================= TAB 3: WEB SETTINGS + WALLPAPER + LIVE PREVIEW ================= */}
        {activeSection === 'customization' && (
          <div key="tab-web-settings" className="space-y-6 sigma-panel-enter">
            <form
              noValidate
              onSubmit={handleSaveCustomization}
              className={`sigma-glass-card rounded-3xl p-6 sm:p-8 space-y-6 ${
                shakeSection ? 'sigma-shake' : ''
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-xl font-extrabold text-[#0F172A]">
                    Web Settings &amp; Pairing Site Studio
                  </h2>
                  <p className="text-xs sm:text-sm text-[#334155] mt-1">
                    Customize every visual detail of{' '}
                    <span className="font-semibold text-[#4338CA]">/pair/{slug}</span> and inspect
                    the Live Preview below.
                  </p>
                </div>

                {/* Theme Mode Switch */}
                <div className="inline-flex rounded-xl bg-[#F1F5F9] border border-[#CBD5E1] p-1">
                  <button
                    type="button"
                    onClick={() => setThemeMode('dark')}
                    className={`px-3.5 min-h-[40px] rounded-lg text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition ${
                      themeMode === 'dark'
                        ? 'bg-[#0F172A] text-white shadow-sm'
                        : 'text-[#334155] hover:text-[#0F172A]'
                    }`}
                  >
                    <Moon className="w-3.5 h-3.5" />
                    <span>Dark Mode</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setThemeMode('light')}
                    className={`px-3.5 min-h-[40px] rounded-lg text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition ${
                      themeMode === 'light'
                        ? 'bg-[#0F172A] text-white shadow-sm'
                        : 'text-[#334155] hover:text-[#0F172A]'
                    }`}
                  >
                    <Sun className="w-3.5 h-3.5" />
                    <span>Light Mode</span>
                  </button>
                </div>
              </div>

              {/* Preset Themes Grid (10 Animated Templates) */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="block text-xs font-bold uppercase tracking-wider text-[#334155]">
                    Animated Website Templates (10 Presets)
                  </span>
                  <span className="text-[11px] font-semibold text-[#64748B]">
                    Click any template to preview live
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {DEFAULT_PRESETS.map((preset) => (
                    <button
                      key={preset.key}
                      type="button"
                      onClick={() => handleApplyPreset(preset)}
                      className={`p-3.5 min-h-[64px] rounded-xl border text-left transition cursor-pointer flex items-center justify-between gap-2.5 ${
                        presetKey === preset.key
                          ? 'bg-indigo-50 border-[#4338CA] text-[#0F172A] shadow-sm ring-1 ring-[#4338CA]/30'
                          : 'bg-white border-slate-200 text-[#334155] hover:border-slate-300'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-extrabold text-[#0F172A] truncate">
                          {preset.name}
                        </div>
                        <div className="text-[11px] text-[#64748B] truncate mt-0.5">
                          {preset.theme_mode === 'light' ? 'Light' : 'Dark'} · {preset.font_family}
                        </div>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <span
                          style={{ backgroundColor: preset.primary_color }}
                          className="w-4 h-4 rounded-full border border-slate-300 shadow-xs"
                        />
                        <span
                          style={{ backgroundColor: preset.secondary_color }}
                          className="w-4 h-4 rounded-full border border-slate-300 shadow-xs"
                        />
                      </div>
                    </button>
                  ))}
                </div>
              </div>

              {/* Text & Headings */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label
                    htmlFor="web-page-title"
                    className="block text-xs font-bold uppercase tracking-wider text-[#334155]"
                  >
                    Website Navbar Title
                  </label>
                  <input
                    id="web-page-title"
                    type="text"
                    value={pageTitle}
                    onChange={(e) => setPageTitle(e.target.value)}
                    placeholder="e.g. ALIX CLOUD PAIRING"
                    className="sigma-input w-full px-4 min-h-[46px] rounded-xl text-sm"
                  />
                </div>
                <div className="space-y-1.5">
                  <label
                    htmlFor="web-page-heading"
                    className="block text-xs font-bold uppercase tracking-wider text-[#334155]"
                  >
                    Hero Heading
                  </label>
                  <input
                    id="web-page-heading"
                    type="text"
                    value={pageHeading}
                    onChange={(e) => setPageHeading(e.target.value)}
                    placeholder="e.g. Connect to ALIX BOT"
                    className="sigma-input w-full px-4 min-h-[46px] rounded-xl text-sm"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="web-page-desc"
                  className="block text-xs font-bold uppercase tracking-wider text-[#334155]"
                >
                  Hero Description
                </label>
                <textarea
                  id="web-page-desc"
                  rows={2}
                  value={pageDescription}
                  onChange={(e) => setPageDescription(e.target.value)}
                  className="sigma-input w-full px-4 py-3 rounded-xl text-sm"
                />
              </div>

              {/* Color Pickers */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="space-y-1.5">
                  <label
                    htmlFor="web-primary-color"
                    className="block text-xs font-bold uppercase tracking-wider text-[#334155]"
                  >
                    Primary Color
                  </label>
                  <div className="flex items-center gap-2 bg-white border border-[#CBD5E1] rounded-xl px-3 min-h-[46px]">
                    <input
                      id="web-primary-color"
                      type="color"
                      value={primaryColor}
                      onChange={(e) => setPrimaryColor(e.target.value)}
                      className="w-7 h-7 rounded cursor-pointer bg-transparent border-0"
                    />
                    <input
                      type="text"
                      aria-label="Primary Color Hex"
                      value={primaryColor}
                      onChange={(e) => setPrimaryColor(e.target.value)}
                      className="flex-1 bg-transparent text-xs font-semibold text-[#0F172A] focus:outline-none"
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="web-secondary-color"
                    className="block text-xs font-bold uppercase tracking-wider text-[#334155]"
                  >
                    Secondary Color
                  </label>
                  <div className="flex items-center gap-2 bg-white border border-[#CBD5E1] rounded-xl px-3 min-h-[46px]">
                    <input
                      id="web-secondary-color"
                      type="color"
                      value={secondaryColor}
                      onChange={(e) => setSecondaryColor(e.target.value)}
                      className="w-7 h-7 rounded cursor-pointer bg-transparent border-0"
                    />
                    <input
                      type="text"
                      aria-label="Secondary Color Hex"
                      value={secondaryColor}
                      onChange={(e) => setSecondaryColor(e.target.value)}
                      className="flex-1 bg-transparent text-xs font-semibold text-[#0F172A] focus:outline-none"
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="web-accent-color"
                    className="block text-xs font-bold uppercase tracking-wider text-[#334155]"
                  >
                    Custom Accent Color
                  </label>
                  <div className="flex items-center gap-2 bg-white border border-[#CBD5E1] rounded-xl px-3 min-h-[46px]">
                    <input
                      id="web-accent-color"
                      type="color"
                      value={accentColor}
                      onChange={(e) => setAccentColor(e.target.value)}
                      className="w-7 h-7 rounded cursor-pointer bg-transparent border-0"
                    />
                    <input
                      type="text"
                      aria-label="Accent Color Hex"
                      value={accentColor}
                      onChange={(e) => setAccentColor(e.target.value)}
                      className="flex-1 bg-transparent text-xs font-semibold text-[#0F172A] focus:outline-none"
                    />
                  </div>
                </div>
              </div>

              {/* Background, Button Style, Font & Button Label */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="space-y-1.5">
                  <label
                    htmlFor="web-bg-style"
                    className="block text-xs font-bold uppercase tracking-wider text-[#334155]"
                  >
                    Background Style
                  </label>
                  <select
                    id="web-bg-style"
                    value={backgroundStyle}
                    onChange={(e) => setBackgroundStyle(e.target.value)}
                    className="sigma-input w-full px-3 min-h-[46px] rounded-xl text-xs font-semibold"
                  >
                    {TENANT_BACKGROUND_STYLE_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="web-button-style"
                    className="block text-xs font-bold uppercase tracking-wider text-[#334155]"
                  >
                    Button Style
                  </label>
                  <select
                    id="web-button-style"
                    value={buttonStyle}
                    onChange={(e) => setButtonStyle(e.target.value)}
                    className="sigma-input w-full px-3 min-h-[46px] rounded-xl text-xs font-semibold"
                  >
                    <option value="rounded-gradient">Rounded Gradient</option>
                    <option value="pill-glow">Pill Neon Glow</option>
                    <option value="sharp-minimal">Sharp Executive</option>
                    <option value="outline-glass">Glass Outline</option>
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="web-font-family"
                    className="block text-xs font-bold uppercase tracking-wider text-[#334155]"
                  >
                    Typography Font
                  </label>
                  <select
                    id="web-font-family"
                    value={fontFamily}
                    onChange={(e) => setFontFamily(e.target.value)}
                    className="sigma-input w-full px-3 min-h-[46px] rounded-xl text-xs font-semibold"
                  >
                    <option value="Plus Jakarta Sans">Plus Jakarta Sans</option>
                    <option value="Inter">Inter</option>
                    <option value="Space Grotesk">Space Grotesk</option>
                    <option value="Outfit">Outfit</option>
                    <option value="JetBrains Mono">JetBrains Mono</option>
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="web-button-label"
                    className="block text-xs font-bold uppercase tracking-wider text-[#334155]"
                  >
                    Action Button Text
                  </label>
                  <input
                    id="web-button-label"
                    type="text"
                    value={buttonLabel}
                    onChange={(e) => setButtonLabel(e.target.value)}
                    className="sigma-input w-full px-3 min-h-[46px] rounded-xl text-xs font-semibold"
                  />
                </div>
              </div>

              {/* Pairing Site Background Wallpaper Upload */}
              <div className="space-y-2 pt-2 border-t border-slate-200/80">
                <span className="block text-xs font-bold uppercase tracking-wider text-[#334155]">
                  Pairing Site Background Wallpaper
                </span>
                <input
                  ref={wallpaperInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/jpg,image/webp"
                  onChange={(e) => handleImageFileSelect(e, (url) => setWallpaperUrl(url))}
                  className="hidden"
                />
                <div className="rounded-2xl bg-white border border-dashed border-slate-300 p-5 flex flex-col sm:flex-row items-center justify-between gap-4">
                  <div className="flex items-center gap-4 min-w-0">
                    {wallpaperUrl ? (
                      <img
                        src={wallpaperUrl}
                        alt="Pairing Site Background Wallpaper Preview"
                        className="w-20 h-14 rounded-xl object-cover border border-slate-200 shrink-0"
                      />
                    ) : (
                      <div className="w-14 h-14 rounded-xl bg-[#F1F5F9] border border-slate-200 flex items-center justify-center text-[#64748B] shrink-0">
                        <ImageIcon className="w-6 h-6" />
                      </div>
                    )}
                    <div className="min-w-0">
                      <div className="text-sm font-bold text-[#0F172A]">
                        Click or tap to upload Pairing Site Background Wallpaper
                      </div>
                      <div className="text-xs text-[#64748B] mt-0.5">
                        Supports PNG, JPG, JPEG, and WEBP (max 5 MB). Rendered softly behind your
                        pairing card.
                      </div>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => wallpaperInputRef.current?.click()}
                      className="sigma-secondary-btn px-4 min-h-[44px] rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      <span>{wallpaperUrl ? 'Change Wallpaper' : 'Upload Wallpaper'}</span>
                    </button>
                    {wallpaperUrl && (
                      <button
                        type="button"
                        onClick={() => setWallpaperUrl('')}
                        className="px-4 min-h-[44px] rounded-xl bg-rose-50 hover:bg-rose-100 border border-rose-200 text-xs font-bold text-rose-700 inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Remove</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {/* Page Logo Override + Channel Banner Toggle */}
              <div className="flex flex-wrap items-center justify-between gap-4 pt-2 border-t border-slate-200/80">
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
                    className="sigma-secondary-btn px-4 min-h-[44px] rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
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
                      className="text-xs font-bold text-rose-600 hover:underline cursor-pointer min-h-[44px] px-2"
                    >
                      Reset to Bot Logo
                    </button>
                  )}
                </div>

                <label className="inline-flex items-center gap-2.5 text-xs font-semibold text-[#334155] cursor-pointer min-h-[44px]">
                  <input
                    type="checkbox"
                    checked={showChannelBanner}
                    onChange={(e) => setShowChannelBanner(e.target.checked)}
                    className="w-4 h-4 rounded accent-[#4338CA]"
                  />
                  <span>Show WhatsApp Channel Banner on Public Page</span>
                </label>
              </div>

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={saving}
                  className="sigma-primary-btn px-6 min-h-[46px] rounded-xl font-bold text-xs sm:text-sm inline-flex items-center gap-2 cursor-pointer"
                >
                  {saving ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Save className="w-4 h-4" />
                  )}
                  <span>Save Web Settings</span>
                </button>
              </div>
            </form>

            {/* REAL-TIME INTERACTIVE LIVE PREVIEW */}
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <div className="inline-flex items-center gap-2 text-xs uppercase tracking-wider text-[#4338CA] font-extrabold">
                  <Eye className="w-4 h-4" />
                  <span>Interactive Live Preview — /pair/{slug}</span>
                </div>
                <button
                  type="button"
                  onClick={() => onOpenPublicPair(slug)}
                  className="sigma-secondary-btn px-3.5 min-h-[40px] rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <span>Open Full Tab</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="rounded-3xl border border-slate-200 overflow-hidden shadow-xl">
                <TenantPublicPairPage
                  slug={slug}
                  previewOverride={livePreviewPayload}
                  isLivePreview={true}
                />
              </div>
            </div>
          </div>
        )}

        {/* ================= TAB 4: CHANNEL SETTINGS ================= */}
        {activeSection === 'channel' && (
          <form
            key="tab-channel"
            noValidate
            onSubmit={handleSaveChannelSettings}
            className={`sigma-glass-card rounded-3xl p-6 sm:p-8 space-y-5 sigma-panel-enter ${
              shakeSection ? 'sigma-shake' : ''
            }`}
          >
            <div>
              <h2 className="text-xl font-extrabold text-[#0F172A]">WhatsApp Channel Settings</h2>
              <p className="text-xs sm:text-sm text-[#334155] mt-1">
                Configure your official WhatsApp Channel URL and control whether your bot menus
                include your channel forwarding badge.
              </p>
            </div>

            <div className="space-y-2">
              <label
                htmlFor="dash-channel-url"
                className="block text-xs font-bold uppercase tracking-wider text-[#334155]"
              >
                WhatsApp Channel Link
              </label>
              <div className="flex flex-col sm:flex-row gap-2.5">
                <input
                  id="dash-channel-url"
                  type="url"
                  value={channelUrl}
                  onChange={(e) => {
                    setChannelUrl(e.target.value);
                    if (fieldErrors.channelUrl) setFieldErrors((p) => ({ ...p, channelUrl: '' }));
                  }}
                  placeholder="https://whatsapp.com/channel/0029Va..."
                  className={`sigma-input flex-1 px-4 min-h-[46px] rounded-xl text-sm ${
                    fieldErrors.channelUrl ? 'sigma-input-error' : ''
                  }`}
                />
                <button
                  type="button"
                  disabled={validatingChannel || !channelUrl.trim()}
                  onClick={handleValidateChannel}
                  className="sigma-secondary-btn px-4 min-h-[46px] rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  {validatingChannel ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <CheckCircle2 className="w-3.5 h-3.5 text-[#4338CA]" />
                  )}
                  <span>Validate Channel URL</span>
                </button>
              </div>
              {fieldErrors.channelUrl && (
                <p className="text-xs font-medium text-rose-600">{fieldErrors.channelUrl}</p>
              )}
            </div>

            {(channelPreview || bundle?.botConfig?.channel_url) && (
              <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200 flex items-center justify-between gap-3">
                <div>
                  <div className="text-xs font-extrabold text-[#0F172A]">
                    {channelPreview?.name ||
                      bundle?.botConfig?.channel_name ||
                      'Configured WhatsApp Channel'}
                  </div>
                  <div className="text-xs text-[#334155] mt-0.5">
                    Invite Code:{' '}
                    {channelPreview?.inviteCode ||
                      bundle?.botConfig?.channel_invite_code ||
                      'Verified'}
                  </div>
                </div>
                <span className="text-[11px] font-extrabold uppercase tracking-wider text-emerald-700">
                  Active Source
                </span>
              </div>
            )}

            <label className="flex items-start gap-3 p-4 rounded-2xl bg-white border border-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={channelForwarding}
                onChange={(e) => setChannelForwarding(e.target.checked)}
                className="mt-1 w-4 h-4 rounded accent-[#4338CA]"
              />
              <div>
                <div className="text-xs font-bold text-[#0F172A]">
                  Enable Supported Channel Badge &amp; Forwarding on Bot Replies
                </div>
                <div className="text-xs text-[#334155] mt-0.5">
                  When enabled, showcase and menu replies sent by your bot session include your
                  official WhatsApp Channel link and CTA button.
                </div>
              </div>
            </label>

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={saving}
                className="sigma-primary-btn px-6 min-h-[46px] rounded-xl font-bold text-xs sm:text-sm inline-flex items-center gap-2 cursor-pointer"
              >
                <Save className="w-4 h-4" />
                <span>Save Channel Settings</span>
              </button>
            </div>
          </form>
        )}

        {/* ================= TAB 5: CONNECTION MANAGEMENT & PAIRED DEVICES ================= */}
        {activeSection === 'connection' && (
          <div
            key="tab-connection"
            className="sigma-glass-card rounded-3xl p-6 sm:p-8 space-y-6 sigma-panel-enter"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-xl font-extrabold text-[#0F172A]">
                  WhatsApp Connection &amp; Multi-Device Manager
                </h2>
                <p className="text-xs sm:text-sm text-[#334155] mt-1">
                  Monitor every WhatsApp number paired with your bot, view live command and message
                  counters, and reconnect or disconnect devices individually.
                </p>
              </div>
              <button
                type="button"
                onClick={fetchLiveConnectionStatus}
                className="sigma-secondary-btn px-4 min-h-[44px] rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Refresh Live Stats</span>
              </button>
            </div>

            {/* Creator Plan & Device Slots Banner */}
            <div className="p-4 sm:p-5 rounded-2xl bg-gradient-to-r from-[#0F172A] via-[#1E1B4B] to-[#312E81] text-white flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-extrabold uppercase tracking-wider text-emerald-300">
                    Creator Plan: {planTier}
                  </span>
                  <span className="text-xs text-indigo-200">•</span>
                  <span className="text-xs font-bold text-white tabular-nums">
                    {pairedDevices.length} of {effectivePairedLimit} Paired Device Slots Used
                  </span>
                </div>
                <p className="text-xs text-slate-300">
                  Base Plan Limit: <strong>{basePairedLimit}</strong> devices · Referral Bonus:{' '}
                  <strong className="text-emerald-300">+{referralBonusSlots}</strong> slots (
                  {referralCount} referrals). Share your referral link in{' '}
                  <button
                    type="button"
                    onClick={() => setActiveSection('overview')}
                    className="underline font-bold text-white cursor-pointer"
                  >
                    Bots &amp; Referrals
                  </button>{' '}
                  to unlock more slots.
                </p>
              </div>
              <div className="text-right shrink-0">
                <div className="text-xl font-black tabular-nums text-emerald-300">
                  {pairedDevices.length} / {effectivePairedLimit}
                </div>
                <div className="text-[11px] uppercase tracking-wider text-indigo-200 font-bold">
                  Active Slots
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="p-4 rounded-2xl bg-white border border-slate-200">
                <div className="text-[11px] font-bold uppercase text-[#64748B]">Session Status</div>
                <div
                  className={`text-sm font-extrabold mt-1 flex items-center gap-1.5 ${
                    isLiveConnected ? 'text-emerald-700' : 'text-[#4338CA]'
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
                      <span>{connStatus?.status || 'Standby / Ready'}</span>
                    </>
                  )}
                </div>
              </div>

              <div className="p-4 rounded-2xl bg-white border border-slate-200">
                <div className="text-[11px] font-bold uppercase text-[#64748B]">
                  Linked WhatsApp Account
                </div>
                <div className="text-sm font-bold text-[#0F172A] mt-1 tabular-nums">
                  {connStatus?.connected_phone
                    ? `+${connStatus.connected_phone}`
                    : whatsappNumber
                    ? `+${whatsappNumber}`
                    : 'None'}
                </div>
              </div>

              <div className="p-4 rounded-2xl bg-white border border-slate-200">
                <div className="text-[11px] font-bold uppercase text-[#64748B]">
                  Assigned Cluster Node
                </div>
                <div className="text-sm font-bold text-[#059669] mt-1 truncate">
                  {connStatus?.node_id || 'Smart Auto Cluster'}
                </div>
              </div>
            </div>

            {connStatus?.last_error && (
              <div className="p-4 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700 flex items-start gap-2.5">
                <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                <div>
                  <div className="font-bold">Last Connection Diagnostic</div>
                  <div className="mt-0.5">{connStatus.last_error}</div>
                </div>
              </div>
            )}

            <div className="p-5 rounded-2xl bg-white border border-slate-200 space-y-4">
              <div className="text-xs font-extrabold text-[#0F172A] uppercase tracking-wider">
                Pair or Reconnect Owner WhatsApp Account
              </div>
              <div className="flex flex-col md:flex-row gap-3">
                <input
                  type="tel"
                  aria-label="Owner WhatsApp Number for Pairing"
                  value={connPhoneInput}
                  onChange={(e) => setConnPhoneInput(e.target.value)}
                  placeholder="Owner WhatsApp number (e.g. 923001234567)"
                  className="sigma-input flex-1 px-4 min-h-[46px] rounded-xl text-sm"
                />
                <input
                  type="text"
                  maxLength={8}
                  aria-label="Custom 8-Character Pairing Code"
                  value={customPairingCode}
                  onChange={(e) =>
                    setCustomPairingCode(
                      e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8)
                    )
                  }
                  placeholder="Custom Code (optional)"
                  className="sigma-input md:w-52 px-4 min-h-[46px] rounded-xl text-xs font-mono uppercase tracking-wider"
                />
                <button
                  type="button"
                  disabled={connLoading}
                  onClick={handleGenerateOwnerPairCode}
                  className="sigma-primary-btn px-5 min-h-[46px] rounded-xl font-bold text-xs inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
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
                  className="px-4 min-h-[46px] rounded-xl bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 font-bold text-xs inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <Power className="w-4 h-4" />
                  <span>Disconnect</span>
                </button>
              </div>

              {connPairCode && (
                <div className="p-4 rounded-xl bg-indigo-50 border border-indigo-200 text-center space-y-2">
                  <div className="text-xs font-bold uppercase text-[#4338CA]">
                    Enter This 8-Digit Code in WhatsApp → Linked Devices
                  </div>
                  <div className="text-2xl font-mono font-black tracking-widest text-[#0F172A] tabular-nums">
                    {connPairCode}
                  </div>
                </div>
              )}
            </div>

            {/* Per-Device Controls & Live Usage Stats Table */}
            <div className="space-y-3 pt-2">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-extrabold uppercase tracking-wider text-[#0F172A]">
                  Paired Devices &amp; Live Usage Stats ({pairedDevices.length})
                </h3>
                <span className="text-xs font-semibold text-[#64748B]">
                  Owner + numbers paired via /pair/{slug}
                </span>
              </div>

              {pairedDevices.length === 0 ? (
                <div className="p-6 rounded-2xl bg-white/80 border border-dashed border-slate-300 text-center text-xs text-[#64748B]">
                  No WhatsApp numbers paired yet. Generate an 8-digit pairing code above or via{' '}
                  <span className="font-bold text-[#4338CA]">/pair/{slug}</span>.
                </div>
              ) : (
                <div className="space-y-3">
                  {pairedDevices.map((dev) => {
                    const isBusy = deviceActionPhone === dev.phoneNumber;
                    return (
                      <div
                        key={dev.phoneNumber}
                        className="p-4 rounded-2xl bg-white border border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
                      >
                        <div className="space-y-1.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-extrabold text-[#0F172A] tabular-nums">
                              +{dev.phoneNumber}
                            </span>
                            <span className="text-[11px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-md bg-slate-100 text-[#334155]">
                              {dev.isOwnerPhone ? 'Owner Number' : `Linked via /pair/${slug}`}
                            </span>
                            <span
                              className={`text-xs font-bold inline-flex items-center gap-1 ${
                                dev.connected ? 'text-emerald-700' : 'text-amber-700'
                              }`}
                            >
                              <span
                                className={`w-2 h-2 rounded-full ${
                                  dev.connected ? 'bg-emerald-500 animate-pulse' : 'bg-amber-500'
                                }`}
                              />
                              <span>{dev.connected ? 'Connected' : 'Standby'}</span>
                            </span>
                          </div>

                          <div className="flex flex-wrap items-center gap-4 text-xs text-[#64748B] tabular-nums">
                            <span>
                              Commands Executed:{' '}
                              <strong className="text-[#0F172A]">
                                {dev.executedCommandsCount}
                              </strong>
                            </span>
                            <span>
                              Messages Processed:{' '}
                              <strong className="text-[#0F172A]">
                                {dev.processedMessagesCount}
                              </strong>
                            </span>
                            <span>
                              Node: <strong className="text-[#059669]">{dev.routedServerId || dev.routedNode}</strong>
                            </span>
                            {dev.lastActivityAt && (
                              <span>
                                Last Active:{' '}
                                <strong className="text-[#334155]">
                                  {new Date(dev.lastActivityAt).toLocaleTimeString([], {
                                    hour: '2-digit',
                                    minute: '2-digit',
                                  })}
                                </strong>
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleDeviceReconnect(dev.phoneNumber)}
                            className="sigma-secondary-btn px-3.5 min-h-[40px] rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                          >
                            {isBusy ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <RefreshCw className="w-3.5 h-3.5 text-[#4338CA]" />
                            )}
                            <span>Reconnect</span>
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleDeviceDisconnect(dev.phoneNumber)}
                            className="px-3.5 min-h-[40px] rounded-xl bg-amber-50 hover:bg-amber-100 border border-amber-200 text-amber-800 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                          >
                            <Power className="w-3.5 h-3.5" />
                            <span>Disconnect</span>
                          </button>
                          {!dev.isOwnerPhone && (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleDeviceRemove(dev.phoneNumber)}
                              className="px-3.5 min-h-[40px] rounded-xl bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              <span>Remove</span>
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}

        {/* ================= TAB 6: ACCOUNT SETTINGS ================= */}
        {activeSection === 'account' && (
          <div
            key="tab-account"
            className={`space-y-6 sigma-panel-enter ${shakeSection ? 'sigma-shake' : ''}`}
          >
            {/* Profile Username */}
            <form
              noValidate
              onSubmit={handleUpdateProfile}
              className="sigma-glass-card rounded-3xl p-6 space-y-4"
            >
              <h2 className="text-lg font-extrabold text-[#0F172A]">Profile Management</h2>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label
                    htmlFor="acc-username"
                    className="block text-xs font-bold uppercase tracking-wider text-[#334155]"
                  >
                    Username
                  </label>
                  <input
                    id="acc-username"
                    type="text"
                    value={profileUsername}
                    onChange={(e) => {
                      setProfileUsername(e.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, ''));
                      if (fieldErrors.profileUsername) {
                        setFieldErrors((p) => ({ ...p, profileUsername: '' }));
                      }
                    }}
                    className={`sigma-input w-full px-4 min-h-[46px] rounded-xl text-sm ${
                      fieldErrors.profileUsername ? 'sigma-input-error' : ''
                    }`}
                  />
                  {fieldErrors.profileUsername && (
                    <p className="text-xs font-medium text-rose-600">
                      {fieldErrors.profileUsername}
                    </p>
                  )}
                </div>
                <div className="space-y-1.5">
                  <label
                    htmlFor="acc-email"
                    className="block text-xs font-bold uppercase tracking-wider text-[#334155]"
                  >
                    Current Registered Email
                  </label>
                  <input
                    id="acc-email"
                    type="text"
                    disabled
                    value={bundle?.user?.email || ''}
                    className="sigma-input w-full px-4 min-h-[46px] rounded-xl text-sm bg-slate-100 text-[#64748B]"
                  />
                </div>
              </div>
              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={saving}
                  className="sigma-primary-btn px-5 min-h-[44px] rounded-xl font-bold text-xs cursor-pointer"
                >
                  Save Profile
                </button>
              </div>
            </form>

            {/* Change Password */}
            <form
              noValidate
              onSubmit={handleChangePassword}
              className="sigma-glass-card rounded-3xl p-6 space-y-4"
            >
              <h2 className="text-lg font-extrabold text-[#0F172A]">Change Password</h2>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="space-y-1.5">
                  <label
                    htmlFor="acc-cur-pw"
                    className="block text-xs font-bold uppercase tracking-wider text-[#334155]"
                  >
                    Current Password
                  </label>
                  <div className="relative">
                    <input
                      id="acc-cur-pw"
                      type={showCurrentPassword ? 'text' : 'password'}
                      value={currentPassword}
                      onChange={(e) => {
                        setCurrentPassword(e.target.value);
                        if (fieldErrors.currentPassword) {
                          setFieldErrors((p) => ({ ...p, currentPassword: '' }));
                        }
                      }}
                      className={`sigma-input w-full pl-4 pr-11 min-h-[46px] rounded-xl text-sm ${
                        fieldErrors.currentPassword ? 'sigma-input-error' : ''
                      }`}
                    />
                    <button
                      type="button"
                      onClick={() => setShowCurrentPassword((v) => !v)}
                      aria-label={
                        showCurrentPassword ? 'Hide current password' : 'Show current password'
                      }
                      className="absolute right-1 top-1/2 -translate-y-1/2 min-w-[40px] min-h-[40px] flex items-center justify-center text-[#64748B] hover:text-[#0F172A] cursor-pointer"
                    >
                      {showCurrentPassword ? (
                        <EyeOff className="w-4 h-4" />
                      ) : (
                        <Eye className="w-4 h-4" />
                      )}
                    </button>
                  </div>
                  {fieldErrors.currentPassword && (
                    <p className="text-xs font-medium text-rose-600">
                      {fieldErrors.currentPassword}
                    </p>
                  )}
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="acc-new-pw"
                    className="block text-xs font-bold uppercase tracking-wider text-[#334155]"
                  >
                    New Password
                  </label>
                  <div className="relative">
                    <input
                      id="acc-new-pw"
                      type={showNewPassword ? 'text' : 'password'}
                      value={newPassword}
                      onChange={(e) => {
                        setNewPassword(e.target.value);
                        if (fieldErrors.newPassword) {
                          setFieldErrors((p) => ({ ...p, newPassword: '' }));
                        }
                      }}
                      className={`sigma-input w-full pl-4 pr-11 min-h-[46px] rounded-xl text-sm ${
                        fieldErrors.newPassword ? 'sigma-input-error' : ''
                      }`}
                    />
                    <button
                      type="button"
                      onClick={() => setShowNewPassword((v) => !v)}
                      aria-label={showNewPassword ? 'Hide new password' : 'Show new password'}
                      className="absolute right-1 top-1/2 -translate-y-1/2 min-w-[40px] min-h-[40px] flex items-center justify-center text-[#64748B] hover:text-[#0F172A] cursor-pointer"
                    >
                      {showNewPassword ? (
                        <EyeOff className="w-4 h-4" />
                      ) : (
                        <Eye className="w-4 h-4" />
                      )}
                    </button>
                  </div>
                  {fieldErrors.newPassword && (
                    <p className="text-xs font-medium text-rose-600">{fieldErrors.newPassword}</p>
                  )}
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="acc-conf-pw"
                    className="block text-xs font-bold uppercase tracking-wider text-[#334155]"
                  >
                    Confirm New Password
                  </label>
                  <div className="relative">
                    <input
                      id="acc-conf-pw"
                      type={showConfirmNewPassword ? 'text' : 'password'}
                      value={confirmNewPassword}
                      onChange={(e) => {
                        setConfirmNewPassword(e.target.value);
                        if (fieldErrors.confirmNewPassword) {
                          setFieldErrors((p) => ({ ...p, confirmNewPassword: '' }));
                        }
                      }}
                      className={`sigma-input w-full pl-4 pr-11 min-h-[46px] rounded-xl text-sm ${
                        fieldErrors.confirmNewPassword ? 'sigma-input-error' : ''
                      }`}
                    />
                    <button
                      type="button"
                      onClick={() => setShowConfirmNewPassword((v) => !v)}
                      aria-label={
                        showConfirmNewPassword
                          ? 'Hide confirm new password'
                          : 'Show confirm new password'
                      }
                      className="absolute right-1 top-1/2 -translate-y-1/2 min-w-[40px] min-h-[40px] flex items-center justify-center text-[#64748B] hover:text-[#0F172A] cursor-pointer"
                    >
                      {showConfirmNewPassword ? (
                        <EyeOff className="w-4 h-4" />
                      ) : (
                        <Eye className="w-4 h-4" />
                      )}
                    </button>
                  </div>
                  {fieldErrors.confirmNewPassword && (
                    <p className="text-xs font-medium text-rose-600">
                      {fieldErrors.confirmNewPassword}
                    </p>
                  )}
                </div>
              </div>
              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={saving}
                  className="sigma-primary-btn px-5 min-h-[44px] rounded-xl font-bold text-xs cursor-pointer"
                >
                  Update Password
                </button>
              </div>
            </form>

            {/* Update Email with Verification */}
            <form
              noValidate
              onSubmit={handleEmailChangeFlow}
              className="sigma-glass-card rounded-3xl p-6 space-y-4"
            >
              <h2 className="text-lg font-extrabold text-[#0F172A]">
                Update Email Address (Verified)
              </h2>
              {emailStep === 'request' ? (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <label
                      htmlFor="acc-new-email"
                      className="block text-xs font-bold uppercase tracking-wider text-[#334155]"
                    >
                      New Email Address
                    </label>
                    <input
                      id="acc-new-email"
                      type="email"
                      value={newEmailInput}
                      onChange={(e) => {
                        setNewEmailInput(e.target.value);
                        if (fieldErrors.newEmailInput) {
                          setFieldErrors((p) => ({ ...p, newEmailInput: '' }));
                        }
                      }}
                      placeholder="new-email@example.com"
                      className={`sigma-input w-full px-4 min-h-[46px] rounded-xl text-sm ${
                        fieldErrors.newEmailInput ? 'sigma-input-error' : ''
                      }`}
                    />
                    {fieldErrors.newEmailInput && (
                      <p className="text-xs font-medium text-rose-600">
                        {fieldErrors.newEmailInput}
                      </p>
                    )}
                  </div>
                  <div className="space-y-1.5">
                    <label
                      htmlFor="acc-email-pw"
                      className="block text-xs font-bold uppercase tracking-wider text-[#334155]"
                    >
                      Current Account Password
                    </label>
                    <div className="relative">
                      <input
                        id="acc-email-pw"
                        type={showEmailVerifyPassword ? 'text' : 'password'}
                        value={emailVerifyPassword}
                        onChange={(e) => {
                          setEmailVerifyPassword(e.target.value);
                          if (fieldErrors.emailVerifyPassword) {
                            setFieldErrors((p) => ({ ...p, emailVerifyPassword: '' }));
                          }
                        }}
                        className={`sigma-input w-full pl-4 pr-11 min-h-[46px] rounded-xl text-sm ${
                          fieldErrors.emailVerifyPassword ? 'sigma-input-error' : ''
                        }`}
                      />
                      <button
                        type="button"
                        onClick={() => setShowEmailVerifyPassword((v) => !v)}
                        aria-label={
                          showEmailVerifyPassword ? 'Hide password' : 'Show password'
                        }
                        className="absolute right-1 top-1/2 -translate-y-1/2 min-w-[40px] min-h-[40px] flex items-center justify-center text-[#64748B] hover:text-[#0F172A] cursor-pointer"
                      >
                        {showEmailVerifyPassword ? (
                          <EyeOff className="w-4 h-4" />
                        ) : (
                          <Eye className="w-4 h-4" />
                        )}
                      </button>
                    </div>
                    {fieldErrors.emailVerifyPassword && (
                      <p className="text-xs font-medium text-rose-600">
                        {fieldErrors.emailVerifyPassword}
                      </p>
                    )}
                  </div>
                </div>
              ) : (
                <div className="space-y-3">
                  {emailCodeHint && (
                    <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">
                      Verification Code for {newEmailInput}: <strong>{emailCodeHint}</strong>
                    </div>
                  )}
                  <div className="space-y-1.5">
                    <label
                      htmlFor="acc-email-code"
                      className="block text-xs font-bold uppercase tracking-wider text-[#334155]"
                    >
                      Enter 6-Digit Verification Code
                    </label>
                    <input
                      id="acc-email-code"
                      type="text"
                      value={emailVerifyCode}
                      onChange={(e) => setEmailVerifyCode(e.target.value)}
                      className={`sigma-input w-full px-4 min-h-[46px] rounded-xl text-sm ${
                        fieldErrors.emailVerifyCode ? 'sigma-input-error' : ''
                      }`}
                    />
                    {fieldErrors.emailVerifyCode && (
                      <p className="text-xs font-medium text-rose-600">
                        {fieldErrors.emailVerifyCode}
                      </p>
                    )}
                  </div>
                </div>
              )}
              <div className="flex justify-end gap-2">
                {emailStep === 'confirm' && (
                  <button
                    type="button"
                    onClick={() => setEmailStep('request')}
                    className="sigma-secondary-btn px-4 min-h-[44px] rounded-xl text-xs font-bold cursor-pointer"
                  >
                    Cancel
                  </button>
                )}
                <button
                  type="submit"
                  disabled={saving}
                  className="sigma-primary-btn px-5 min-h-[44px] rounded-xl font-bold text-xs cursor-pointer"
                >
                  {emailStep === 'request' ? 'Send Verification Code' : 'Confirm & Update Email'}
                </button>
              </div>
            </form>

            {/* Danger Zone */}
            <div className="rounded-3xl bg-rose-50/90 border border-rose-200 p-6 flex flex-wrap items-center justify-between gap-4">
              <div>
                <h3 className="text-sm font-extrabold text-rose-800">
                  Delete Tenant Account &amp; Configuration
                </h3>
                <p className="text-xs text-rose-700 mt-0.5">
                  Permanently removes your bot configuration, public pairing slug, and account
                  records.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowDeleteAccountModal(true)}
                className="px-4 min-h-[44px] rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Delete Account</span>
              </button>
            </div>
          </div>
        )}
      </main>

      {/* Delete Account Confirmation Modal */}
      {showDeleteAccountModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-modal-title"
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div className="w-full max-w-md rounded-3xl bg-white border border-rose-200 p-6 space-y-4 shadow-2xl sigma-panel-enter">
            <h3 id="delete-modal-title" className="text-lg font-extrabold text-[#0F172A]">
              Confirm Account Deletion
            </h3>
            <p className="text-xs sm:text-sm text-[#334155]">
              Enter your current password to permanently delete your account and release{' '}
              <span className="font-bold text-rose-700">/pair/{slug}</span>.
            </p>
            <div className="relative">
              <input
                type={showDeletePassword ? 'text' : 'password'}
                aria-label="Password to confirm deletion"
                value={deleteAccountPassword}
                onChange={(e) => setDeleteAccountPassword(e.target.value)}
                placeholder="Enter your password"
                className="sigma-input w-full pl-4 pr-11 min-h-[46px] rounded-xl text-sm"
              />
              <button
                type="button"
                onClick={() => setShowDeletePassword((v) => !v)}
                aria-label={showDeletePassword ? 'Hide password' : 'Show password'}
                className="absolute right-1 top-1/2 -translate-y-1/2 min-w-[40px] min-h-[40px] flex items-center justify-center text-[#64748B] hover:text-[#0F172A] cursor-pointer"
              >
                {showDeletePassword ? (
                  <EyeOff className="w-4 h-4" />
                ) : (
                  <Eye className="w-4 h-4" />
                )}
              </button>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowDeleteAccountModal(false)}
                className="sigma-secondary-btn px-4 min-h-[44px] rounded-xl text-xs font-bold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!deleteAccountPassword || saving}
                onClick={handleDeleteAccount}
                className="px-4 min-h-[44px] rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs cursor-pointer disabled:opacity-50"
              >
                Permanently Delete
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Clean Footer with Author Attribution */}
      <footer className="relative z-10 border-t border-slate-200/80 py-4 px-4 sm:px-6 text-xs text-[#64748B] text-center bg-white/55 mt-auto">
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
