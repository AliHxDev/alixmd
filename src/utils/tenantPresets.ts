export interface TenantThemePresetDefinition {
  key: string;
  name: string;
  tagline: string;
  theme_mode: 'dark' | 'light';
  primary_color: string;
  secondary_color: string;
  accent_color: string;
  background_style: string;
  button_style: string;
  font_family: 'Plus Jakarta Sans' | 'Outfit' | 'Inter' | 'Space Grotesk' | 'JetBrains Mono';
}

export const TENANT_STUDIO_PRESETS: TenantThemePresetDefinition[] = [
  {
    key: 'obsidian-emerald',
    name: 'Obsidian Cyber Emerald',
    tagline: 'Dark carbon canvas with emerald & cyan aurora orbs',
    theme_mode: 'dark',
    primary_color: '#10b981',
    secondary_color: '#06b6d4',
    accent_color: '#34d399',
    background_style: 'obsidian',
    button_style: 'rounded-gradient',
    font_family: 'Plus Jakarta Sans',
  },
  {
    key: 'cyber-cyan',
    name: 'Cyber Matrix HUD',
    tagline: 'High-contrast cyan wireframe grid & terminal aura',
    theme_mode: 'dark',
    primary_color: '#06b6d4',
    secondary_color: '#3b82f6',
    accent_color: '#22d3ee',
    background_style: 'cyber-grid',
    button_style: 'pill-glow',
    font_family: 'JetBrains Mono',
  },
  {
    key: 'royal-gold',
    name: 'Royal Gold VIP',
    tagline: 'Luxury onyx vault with liquid 24K amber gold shimmer',
    theme_mode: 'dark',
    primary_color: '#f59e0b',
    secondary_color: '#eab308',
    accent_color: '#fbbf24',
    background_style: 'royal-vault',
    button_style: 'rounded-gradient',
    font_family: 'Outfit',
  },
  {
    key: 'linear-indigo',
    name: 'Cosmic Aurora Glass',
    tagline: 'Deep indigo & violet nebula with frosted glass cards',
    theme_mode: 'dark',
    primary_color: '#6366f1',
    secondary_color: '#8b5cf6',
    accent_color: '#818cf8',
    background_style: 'nebula-stars',
    button_style: 'rounded-gradient',
    font_family: 'Plus Jakarta Sans',
  },
  {
    key: 'whatsapp-native',
    name: 'WhatsApp Emerald Pro',
    tagline: 'Authentic WhatsApp forest dark with vibrant neon green',
    theme_mode: 'dark',
    primary_color: '#25d366',
    secondary_color: '#128c7e',
    accent_color: '#4ade80',
    background_style: 'whatsapp-matrix',
    button_style: 'pill-glow',
    font_family: 'Plus Jakarta Sans',
  },
  {
    key: 'crimson-forge',
    name: 'Crimson Esports Pro',
    tagline: 'Blazing ruby & fiery orange esports pairing frame',
    theme_mode: 'dark',
    primary_color: '#f43f5e',
    secondary_color: '#f97316',
    accent_color: '#fb7185',
    background_style: 'mesh-dark',
    button_style: 'rounded-gradient',
    font_family: 'Outfit',
  },
  {
    key: 'sunset-glass',
    name: 'Sunset Neon Rose',
    tagline: 'Vibrant magenta & coral glass gradient atmosphere',
    theme_mode: 'dark',
    primary_color: '#ec4899',
    secondary_color: '#f43f5e',
    accent_color: '#f472b6',
    background_style: 'sunset-aura',
    button_style: 'pill-glow',
    font_family: 'Space Grotesk',
  },
  {
    key: 'vercel-monochrome',
    name: 'Titanium Monochrome',
    tagline: 'Pure carbon black & crisp titanium architectural grid',
    theme_mode: 'dark',
    primary_color: '#f8fafc',
    secondary_color: '#94a3b8',
    accent_color: '#38bdf8',
    background_style: 'grid-carbon',
    button_style: 'sharp-minimal',
    font_family: 'Space Grotesk',
  },
  {
    key: 'arctic-frost',
    name: 'Arctic Frost Crystal',
    tagline: 'Crisp light frosted crystal with sapphire highlights',
    theme_mode: 'light',
    primary_color: '#2563eb',
    secondary_color: '#0891b2',
    accent_color: '#0284c7',
    background_style: 'arctic-crystal',
    button_style: 'rounded-gradient',
    font_family: 'Plus Jakarta Sans',
  },
  {
    key: 'daylight-clean',
    name: 'Emerald Studio Light',
    tagline: 'Clean alabaster daylight canvas with emerald clarity',
    theme_mode: 'light',
    primary_color: '#059669',
    secondary_color: '#0284c7',
    accent_color: '#10b981',
    background_style: 'clean-light',
    button_style: 'rounded-gradient',
    font_family: 'Plus Jakarta Sans',
  },
];

export const TENANT_BACKGROUND_STYLE_OPTIONS: Array<{ value: string; label: string }> = [
  { value: 'obsidian', label: 'Obsidian Aurora Orbs' },
  { value: 'cyber-grid', label: 'Cyber Matrix Grid' },
  { value: 'royal-vault', label: 'Royal VIP Vault' },
  { value: 'nebula-stars', label: 'Cosmic Indigo Nebula' },
  { value: 'whatsapp-matrix', label: 'WhatsApp Forest Pulse' },
  { value: 'mesh-dark', label: 'Crimson Mesh Gradient' },
  { value: 'sunset-aura', label: 'Sunset Neon Aura' },
  { value: 'grid-carbon', label: 'Carbon Architectural Grid' },
  { value: 'arctic-crystal', label: 'Arctic Frost Crystal (Light)' },
  { value: 'clean-light', label: 'Daylight Clean (Light)' },
];

export function normalizePresetKey(key?: string | null): string {
  const cleaned = String(key || '').trim();
  if (cleaned === 'vercel-mono') return 'vercel-monochrome';
  return cleaned || 'obsidian-emerald';
}

export function getPresetByKey(key?: string | null): TenantThemePresetDefinition {
  const normalized = normalizePresetKey(key);
  return (
    TENANT_STUDIO_PRESETS.find((p) => p.key === normalized) || TENANT_STUDIO_PRESETS[0]
  );
}

/**
 * Computes WCAG relative luminance from a 6-digit hex color and returns
 * a guaranteed high-contrast foreground text color (#061018 or #FFFFFF).
 */
export function getContrastTextForHex(hexColor: string): '#061018' | '#FFFFFF' {
  const clean = String(hexColor || '').trim().replace('#', '');
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return '#FFFFFF';
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  const linear = [r, g, b].map((c) =>
    c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)
  );
  const luminance = 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
  return luminance > 0.36 ? '#061018' : '#FFFFFF';
}
