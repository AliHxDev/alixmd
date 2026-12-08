import sharp from 'sharp';

export const VIP_CARD_WIDTH = 1200;
export const VIP_CARD_HEIGHT = 520;

export const WELCOME_AVATAR_GEOMETRY = {
  size: 228,
  left: 84,
  top: 136,
  cx: 198,
  cy: 250,
} as const;

export const GOODBYE_AVATAR_GEOMETRY = {
  size: 220,
  left: 852,
  top: 112,
  cx: 962,
  cy: 222,
} as const;

export interface MemberCardParams {
  type: 'welcome' | 'goodbye';
  memberName: string;
  memberPhone: string;
  groupName: string;
  memberCount: number;
  botName: string;
  avatarBuffer?: Buffer | null;
  timestamp?: number | Date;
  dateTimeLabel?: string;
}

export type WelcomeCardParams = Omit<MemberCardParams, 'type'>;
export type GoodbyeCardParams = Omit<MemberCardParams, 'type'>;

function escapeXml(str: string): string {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function cleanWhitespace(str: string): string {
  return String(str || '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function truncateText(str: string, maxLen: number): string {
  const clean = cleanWhitespace(str);
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, Math.max(1, maxLen - 1)).trimEnd()}…`;
}

function fitFontSize(text: string, maxSize: number, minSize: number, softStartLen: number, maxLen: number): number {
  const len = cleanWhitespace(text).length;
  if (len <= softStartLen) return maxSize;
  if (len >= maxLen) return minSize;
  const ratio = (len - softStartLen) / Math.max(1, maxLen - softStartLen);
  return Math.round(maxSize - ratio * (maxSize - minSize));
}

function normalizePhoneDigits(phone: string): string {
  return String(phone || '').replace(/[^\d]/g, '').trim();
}

function isAuthenticMemberName(rawName: string, phoneDigits: string): boolean {
  const clean = cleanWhitespace(rawName);
  if (!clean || clean.length < 2) return false;
  const stripped = clean.replace(/^@+/, '').replace(/[^\d]/g, '');
  if (phoneDigits && stripped === phoneDigits) return false;
  if (/^@?\+?\d[\d\s-]{5,}$/.test(clean)) return false;
  const lower = clean.toLowerCase();
  if (lower === 'member' || lower === 'user' || lower === 'unknown' || lower === 'whatsapp member') {
    return false;
  }
  return true;
}

function extractMonogramInitials(name: string): string {
  const clean = cleanWhitespace(name).replace(/[^\p{L}\p{N}\s]/gu, ' ').trim();
  if (!clean) return '';
  const words = clean.split(/\s+/).filter(Boolean);
  if (words.length === 0) return '';
  if (words.length === 1) {
    return words[0].slice(0, 2).toUpperCase();
  }
  return `${words[0][0] || ''}${words[words.length - 1][0] || ''}`.toUpperCase();
}

function formatVipDateTime(timestamp?: number | Date, explicitLabel?: string): string {
  if (explicitLabel && cleanWhitespace(explicitLabel)) {
    return cleanWhitespace(explicitLabel);
  }
  const dt = timestamp instanceof Date ? timestamp : new Date(timestamp || Date.now());
  if (Number.isNaN(dt.getTime())) return '';
  try {
    const datePart = dt.toLocaleDateString('en-GB', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      timeZone: 'Asia/Karachi',
    });
    const timePart = dt.toLocaleTimeString('en-US', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
      timeZone: 'Asia/Karachi',
    });
    return `${datePart} • ${timePart}`;
  } catch {
    return '';
  }
}

async function prepareCircularAvatar(avatarBuffer: Buffer | null | undefined, size: number): Promise<Buffer | null> {
  if (!avatarBuffer || !Buffer.isBuffer(avatarBuffer) || avatarBuffer.length === 0) {
    return null;
  }
  try {
    const metadata = await sharp(avatarBuffer).metadata();
    if (!metadata || !metadata.width || !metadata.height) {
      return null;
    }
    const circleMask = Buffer.from(
      `<svg width="${size}" height="${size}" xmlns="http://www.w3.org/2000/svg">
        <circle cx="${size / 2}" cy="${size / 2}" r="${size / 2}" fill="#ffffff"/>
      </svg>`
    );
    return await sharp(avatarBuffer)
      .rotate()
      .resize(size, size, { fit: 'cover', position: 'centre' })
      .ensureAlpha()
      .composite([{ input: circleMask, blend: 'dest-in' }])
      .png()
      .toBuffer();
  } catch {
    return null;
  }
}

function buildFallbackAvatarSvg(options: {
  cx: number;
  cy: number;
  radius: number;
  clipId: string;
  gradId: string;
  accentPrimary: string;
  accentSecondary: string;
  initials: string;
}): string {
  const { cx, cy, radius, clipId, gradId, accentPrimary, accentSecondary, initials } = options;

  if (initials) {
    return `
      <clipPath id="${clipId}">
        <circle cx="${cx}" cy="${cy}" r="${radius}"/>
      </clipPath>
      <g clip-path="url(#${clipId})">
        <circle cx="${cx}" cy="${cy}" r="${radius}" fill="url(#${gradId})"/>
        <circle cx="${cx}" cy="${cy}" r="${radius - 10}" fill="none" stroke="${accentPrimary}" stroke-opacity="0.24" stroke-width="1.5"/>
        <text x="${cx}" y="${cy + 24}" text-anchor="middle" fill="#F8FAFC" font-family="Noto Sans, DejaVu Sans, Arial, sans-serif" font-size="72" font-weight="800" letter-spacing="4">${escapeXml(initials)}</text>
      </g>
    `;
  }

  // Refined dark-luxury portrait crest when neither DP nor real display name is available (never raw country-code digits)
  return `
    <clipPath id="${clipId}">
      <circle cx="${cx}" cy="${cy}" r="${radius}"/>
    </clipPath>
    <g clip-path="url(#${clipId})">
      <circle cx="${cx}" cy="${cy}" r="${radius}" fill="url(#${gradId})"/>
      <circle cx="${cx}" cy="${cy}" r="${radius - 10}" fill="none" stroke="${accentPrimary}" stroke-opacity="0.22" stroke-width="1.5"/>
      <circle cx="${cx}" cy="${cy - 24}" r="39" fill="#CBD5E1" fill-opacity="0.90"/>
      <path d="M ${cx - 72} ${cy + 100} C ${cx - 72} ${cy + 36}, ${cx + 72} ${cy + 36}, ${cx + 72} ${cy + 100} Z" fill="#CBD5E1" fill-opacity="0.88"/>
    </g>
  `;
}

function buildWelcomeSvg(params: {
  memberDisplay: string;
  handleText: string;
  hasSeparateName: boolean;
  groupDisplay: string;
  memberCountText: string;
  footerBrand: string;
  dateTimeText: string;
  hasCircularAvatar: boolean;
  initials: string;
}): string {
  const w = VIP_CARD_WIDTH;
  const h = VIP_CARD_HEIGHT;
  const { size, cx, cy } = WELCOME_AVATAR_GEOMETRY;
  const r = size / 2;

  const accentPrimary = '#10B981';
  const accentSecondary = '#06B6D4';
  const nameFontSize = params.hasSeparateName
    ? fitFontSize(params.memberDisplay, 34, 24, 18, 30)
    : fitFontSize(params.memberDisplay, 32, 24, 14, 24);
  const groupFontSize = fitFontSize(params.groupDisplay, 24, 18, 22, 36);

  const fallbackAvatarSvg = params.hasCircularAvatar
    ? ''
    : buildFallbackAvatarSvg({
        cx,
        cy,
        radius: r,
        clipId: 'welcomeAvatarClip',
        gradId: 'welcomeAvatarGrad',
        accentPrimary,
        accentSecondary,
        initials: params.initials,
      });

  const memberIdentityBlock = params.hasSeparateName
    ? `
      <text x="378" y="218" fill="#F8FAFC" font-family="Noto Sans, Noto Sans Arabic, DejaVu Sans, Arial, sans-serif" font-size="${nameFontSize}" font-weight="700">${escapeXml(params.memberDisplay)}</text>
      ${
        params.handleText
          ? `<text x="378" y="250" fill="#34D399" font-family="JetBrains Mono, DejaVu Sans Mono, monospace" font-size="19" font-weight="600">${escapeXml(params.handleText)}</text>`
          : ''
      }
      <text x="378" y="${params.handleText ? 284 : 254}" fill="#94A3B8" font-family="Noto Sans, DejaVu Sans, Arial, sans-serif" font-size="18" font-weight="500">Welcome to the family!</text>
    `
    : `
      <text x="378" y="226" fill="#34D399" font-family="JetBrains Mono, DejaVu Sans Mono, Noto Sans, sans-serif" font-size="${nameFontSize}" font-weight="700">${escapeXml(params.memberDisplay)}</text>
      <text x="378" y="266" fill="#94A3B8" font-family="Noto Sans, DejaVu Sans, Arial, sans-serif" font-size="19" font-weight="500">Welcome to the family!</text>
    `;

  return `
  <svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <linearGradient id="welcomeBg" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="#020612"/>
        <stop offset="48%" stop-color="#05131E"/>
        <stop offset="100%" stop-color="#031B1C"/>
      </linearGradient>
      <linearGradient id="welcomePanelGrad" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="#081322" stop-opacity="0.86"/>
        <stop offset="100%" stop-color="#040D17" stop-opacity="0.78"/>
      </linearGradient>
      <linearGradient id="welcomeAccent" x1="0%" y1="0%" x2="100%" y2="0%">
        <stop offset="0%" stop-color="#10B981"/>
        <stop offset="55%" stop-color="#14B8A6"/>
        <stop offset="100%" stop-color="#06B6D4"/>
      </linearGradient>
      <linearGradient id="welcomeRingGrad" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="#34D399"/>
        <stop offset="50%" stop-color="#06B6D4"/>
        <stop offset="100%" stop-color="#10B981"/>
      </linearGradient>
      <linearGradient id="welcomeBorderGrad" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="#10B981" stop-opacity="0.52"/>
        <stop offset="50%" stop-color="#06B6D4" stop-opacity="0.22"/>
        <stop offset="100%" stop-color="#34D399" stop-opacity="0.40"/>
      </linearGradient>
      <linearGradient id="welcomeAvatarGrad" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="#132A3A"/>
        <stop offset="100%" stop-color="#07131D"/>
      </linearGradient>
      <radialGradient id="welcomeAuraLeft" cx="17%" cy="48%" r="36%">
        <stop offset="0%" stop-color="#10B981" stop-opacity="0.28"/>
        <stop offset="55%" stop-color="#06B6D4" stop-opacity="0.10"/>
        <stop offset="100%" stop-color="#020612" stop-opacity="0"/>
      </radialGradient>
      <radialGradient id="welcomeAuraRight" cx="88%" cy="14%" r="38%">
        <stop offset="0%" stop-color="#06B6D4" stop-opacity="0.22"/>
        <stop offset="100%" stop-color="#020612" stop-opacity="0"/>
      </radialGradient>
      <radialGradient id="welcomeAvatarBackdrop" cx="50%" cy="50%" r="50%">
        <stop offset="0%" stop-color="#10B981" stop-opacity="0.34"/>
        <stop offset="70%" stop-color="#06B6D4" stop-opacity="0.10"/>
        <stop offset="100%" stop-color="#06B6D4" stop-opacity="0"/>
      </radialGradient>
    </defs>

    <!-- Canvas Background & Ambient Turquoise Lighting -->
    <rect width="${w}" height="${h}" fill="url(#welcomeBg)"/>
    <rect width="${w}" height="${h}" fill="url(#welcomeAuraLeft)"/>
    <rect width="${w}" height="${h}" fill="url(#welcomeAuraRight)"/>

    <!-- Subtle Architectural Grid Lines -->
    <g stroke="#38BDF8" stroke-opacity="0.045" stroke-width="1">
      <line x1="0" y1="104" x2="${w}" y2="104"/>
      <line x1="0" y1="208" x2="${w}" y2="208"/>
      <line x1="0" y1="312" x2="${w}" y2="312"/>
      <line x1="0" y1="416" x2="${w}" y2="416"/>
      <line x1="340" y1="0" x2="340" y2="${h}"/>
      <line x1="770" y1="0" x2="770" y2="${h}"/>
    </g>

    <!-- Main Luxury Glassmorphism Card -->
    <rect x="28" y="28" width="${w - 56}" height="${h - 56}" rx="28" fill="url(#welcomePanelGrad)" stroke="url(#welcomeBorderGrad)" stroke-width="1.6"/>
    <!-- Top Luminous Accent Strip -->
    <rect x="72" y="28" width="260" height="4" rx="2" fill="url(#welcomeAccent)"/>
    <circle cx="1142" cy="56" r="3" fill="#34D399" fill-opacity="0.7"/>
    <circle cx="1128" cy="56" r="2" fill="#22D3EE" fill-opacity="0.5"/>

    <!-- Left Avatar Stage -->
    <circle cx="${cx}" cy="${cy}" r="${r + 42}" fill="url(#welcomeAvatarBackdrop)"/>
    <circle cx="${cx}" cy="${cy}" r="${r + 22}" fill="none" stroke="#14B8A6" stroke-opacity="0.22" stroke-width="1.4" stroke-dasharray="6 7"/>
    <circle cx="${cx}" cy="${cy}" r="${r + 12}" fill="#040C16" stroke="url(#welcomeRingGrad)" stroke-width="4.5"/>
    ${fallbackAvatarSvg}

    <!-- Subtle Avatar Bottom Tag -->
    <rect x="${cx - 72}" y="${cy + r + 26}" width="144" height="28" rx="14" fill="#0B1F26" stroke="#10B981" stroke-opacity="0.45" stroke-width="1"/>
    <circle cx="${cx - 50}" cy="${cy + r + 40}" r="4" fill="#34D399"/>
    <text x="${cx + 8}" y="${cy + r + 44}" text-anchor="middle" fill="#A7F3D0" font-family="Noto Sans, DejaVu Sans, Arial, sans-serif" font-size="11" font-weight="700" letter-spacing="1.6">VIP ACCESS</text>

    <!-- Right Content Stage: Badge & Timestamp -->
    <rect x="378" y="64" width="234" height="32" rx="16" fill="#10B981" fill-opacity="0.14" stroke="#10B981" stroke-opacity="0.45" stroke-width="1.2"/>
    <path d="M 398 73 L 400.5 78 L 405.5 80 L 400.5 82 L 398 87 L 395.5 82 L 390.5 80 L 395.5 78 Z" fill="#34D399"/>
    <text x="504" y="84" text-anchor="middle" fill="#6EE7B7" font-family="Noto Sans, DejaVu Sans, Arial, sans-serif" font-size="12" font-weight="700" letter-spacing="1.8">NEW MEMBER JOINED</text>

    ${
      params.dateTimeText
        ? `<text x="1132" y="84" text-anchor="end" fill="#64748B" font-family="JetBrains Mono, DejaVu Sans Mono, monospace" font-size="12.5" font-weight="500">${escapeXml(params.dateTimeText)}</text>`
        : ''
    }

    <!-- Hero Heading -->
    <text x="376" y="154" fill="#FFFFFF" font-family="Noto Sans, DejaVu Sans, Arial, sans-serif" font-size="62" font-weight="800" letter-spacing="3">WELCOME</text>
    <rect x="378" y="168" width="108" height="4" rx="2" fill="url(#welcomeAccent)"/>

    <!-- Dynamic Member Identity -->
    ${memberIdentityBlock}

    <!-- Glassmorphism Group Info Dock -->
    <rect x="378" y="310" width="754" height="98" rx="18" fill="#0B1B2E" fill-opacity="0.78" stroke="#38BDF8" stroke-opacity="0.18" stroke-width="1.2"/>
    <line x1="896" y1="328" x2="896" y2="390" stroke="#334155" stroke-opacity="0.65" stroke-width="1.2"/>

    <text x="404" y="341" fill="#64748B" font-family="Noto Sans, DejaVu Sans, Arial, sans-serif" font-size="11.5" font-weight="700" letter-spacing="2">GROUP</text>
    <text x="404" y="376" fill="#F8FAFC" font-family="Noto Sans, Noto Sans Arabic, DejaVu Sans, Arial, sans-serif" font-size="${groupFontSize}" font-weight="700">${escapeXml(params.groupDisplay)}</text>

    <!-- Member Count Sub-panel -->
    <rect x="920" y="330" width="188" height="58" rx="12" fill="#062825" fill-opacity="0.72" stroke="#10B981" stroke-opacity="0.35" stroke-width="1"/>
    <text x="1014" y="352" text-anchor="middle" fill="#6EE7B7" font-family="Noto Sans, DejaVu Sans, Arial, sans-serif" font-size="10.5" font-weight="700" letter-spacing="1.8">COMMUNITY</text>
    <text x="1014" y="376" text-anchor="middle" fill="#FFFFFF" font-family="JetBrains Mono, DejaVu Sans Mono, monospace" font-size="16" font-weight="700" letter-spacing="0.8">${escapeXml(params.memberCountText)}</text>

    <!-- Bottom Luxury Footer -->
    <line x1="72" y1="436" x2="1128" y2="436" stroke="#1E293B" stroke-opacity="0.9" stroke-width="1"/>
    <circle cx="80" cy="462" r="4" fill="#10B981"/>
    <text x="94" y="466" fill="#94A3B8" font-family="Noto Sans, DejaVu Sans, Arial, sans-serif" font-size="12" font-weight="700" letter-spacing="2">VIP ELITE MEMBER SYSTEM</text>
    <text x="1128" y="466" text-anchor="end" fill="#64748B" font-family="JetBrains Mono, DejaVu Sans Mono, Noto Sans, sans-serif" font-size="12.5" font-weight="700" letter-spacing="1.4">${escapeXml(params.footerBrand)}</text>
  </svg>
  `;
}

function buildGoodbyeSvg(params: {
  memberDisplay: string;
  handleText: string;
  hasSeparateName: boolean;
  groupDisplay: string;
  memberCountText: string;
  footerBrand: string;
  dateTimeText: string;
  hasCircularAvatar: boolean;
  initials: string;
}): string {
  const w = VIP_CARD_WIDTH;
  const h = VIP_CARD_HEIGHT;
  const { size, cx, cy } = GOODBYE_AVATAR_GEOMETRY;
  const r = size / 2;

  const accentPrimary = '#EF4444';
  const accentSecondary = '#F97316';
  const nameFontSize = params.hasSeparateName
    ? fitFontSize(params.memberDisplay, 33, 23, 18, 30)
    : fitFontSize(params.memberDisplay, 31, 23, 14, 24);
  const groupFontSize = fitFontSize(params.groupDisplay, 24, 17, 26, 46);

  const fallbackAvatarSvg = params.hasCircularAvatar
    ? ''
    : buildFallbackAvatarSvg({
        cx,
        cy,
        radius: r,
        clipId: 'goodbyeAvatarClip',
        gradId: 'goodbyeAvatarGrad',
        accentPrimary,
        accentSecondary,
        initials: params.initials,
      });

  const memberIdentityBlock = params.hasSeparateName
    ? `
      <text x="76" y="218" fill="#FAFAFA" font-family="Noto Sans, Noto Sans Arabic, DejaVu Sans, Arial, sans-serif" font-size="${nameFontSize}" font-weight="700">${escapeXml(params.memberDisplay)}</text>
      ${
        params.handleText
          ? `<text x="76" y="250" fill="#FB923C" font-family="JetBrains Mono, DejaVu Sans Mono, monospace" font-size="19" font-weight="600">${escapeXml(params.handleText)}</text>`
          : ''
      }
      <text x="76" y="${params.handleText ? 284 : 254}" fill="#A1A1AA" font-family="Noto Sans, DejaVu Sans, Arial, sans-serif" font-size="18" font-weight="500">We hope to see you again!</text>
    `
    : `
      <text x="76" y="226" fill="#FB7185" font-family="JetBrains Mono, DejaVu Sans Mono, Noto Sans, sans-serif" font-size="${nameFontSize}" font-weight="700">${escapeXml(params.memberDisplay)}</text>
      <text x="76" y="266" fill="#A1A1AA" font-family="Noto Sans, DejaVu Sans, Arial, sans-serif" font-size="19" font-weight="500">We hope to see you again!</text>
    `;

  return `
  <svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <linearGradient id="goodbyeBg" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="#080607"/>
        <stop offset="52%" stop-color="#150A0E"/>
        <stop offset="100%" stop-color="#120B09"/>
      </linearGradient>
      <linearGradient id="goodbyePanelGrad" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="#150C10" stop-opacity="0.86"/>
        <stop offset="100%" stop-color="#0E090B" stop-opacity="0.82"/>
      </linearGradient>
      <linearGradient id="goodbyeAccent" x1="0%" y1="0%" x2="100%" y2="0%">
        <stop offset="0%" stop-color="#EF4444"/>
        <stop offset="55%" stop-color="#F43F5E"/>
        <stop offset="100%" stop-color="#F97316"/>
      </linearGradient>
      <linearGradient id="goodbyeSpineGrad" x1="0%" y1="0%" x2="0%" y2="100%">
        <stop offset="0%" stop-color="#F43F5E"/>
        <stop offset="100%" stop-color="#F97316"/>
      </linearGradient>
      <linearGradient id="goodbyeRingGrad" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="#FB7185"/>
        <stop offset="50%" stop-color="#EF4444"/>
        <stop offset="100%" stop-color="#F97316"/>
      </linearGradient>
      <linearGradient id="goodbyeBorderGrad" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="#F43F5E" stop-opacity="0.46"/>
        <stop offset="50%" stop-color="#52525B" stop-opacity="0.22"/>
        <stop offset="100%" stop-color="#F97316" stop-opacity="0.42"/>
      </linearGradient>
      <linearGradient id="goodbyeAvatarGrad" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="#271419"/>
        <stop offset="100%" stop-color="#120A0D"/>
      </linearGradient>
      <radialGradient id="goodbyeAuraRight" cx="81%" cy="42%" r="36%">
        <stop offset="0%" stop-color="#EF4444" stop-opacity="0.26"/>
        <stop offset="58%" stop-color="#F97316" stop-opacity="0.09"/>
        <stop offset="100%" stop-color="#080607" stop-opacity="0"/>
      </radialGradient>
      <radialGradient id="goodbyeAuraLeft" cx="14%" cy="82%" r="38%">
        <stop offset="0%" stop-color="#F97316" stop-opacity="0.16"/>
        <stop offset="100%" stop-color="#080607" stop-opacity="0"/>
      </radialGradient>
      <radialGradient id="goodbyeAvatarBackdrop" cx="50%" cy="50%" r="50%">
        <stop offset="0%" stop-color="#EF4444" stop-opacity="0.32"/>
        <stop offset="70%" stop-color="#F97316" stop-opacity="0.10"/>
        <stop offset="100%" stop-color="#F97316" stop-opacity="0"/>
      </radialGradient>
    </defs>

    <!-- Obsidian Charcoal Background & Subtle Crimson/Amber Lighting -->
    <rect width="${w}" height="${h}" fill="url(#goodbyeBg)"/>
    <rect width="${w}" height="${h}" fill="url(#goodbyeAuraRight)"/>
    <rect width="${w}" height="${h}" fill="url(#goodbyeAuraLeft)"/>

    <!-- Diagonal Editorial Accents -->
    <g stroke="#FDA4AF" stroke-opacity="0.045" stroke-width="1">
      <line x1="790" y1="0" x2="790" y2="${h}"/>
      <line x1="0" y1="108" x2="${w}" y2="108"/>
      <line x1="0" y1="312" x2="${w}" y2="312"/>
      <line x1="680" y1="0" x2="1080" y2="${h}"/>
    </g>

    <!-- Main Obsidian Glass Container -->
    <rect x="28" y="28" width="${w - 56}" height="${h - 56}" rx="28" fill="url(#goodbyePanelGrad)" stroke="url(#goodbyeBorderGrad)" stroke-width="1.6"/>
    <!-- Left Vertical Crimson/Amber Spine -->
    <rect x="28" y="74" width="5" height="220" rx="2.5" fill="url(#goodbyeSpineGrad)"/>

    <!-- Left Content Stage -->
    <rect x="76" y="64" width="256" height="32" rx="16" fill="#EF4444" fill-opacity="0.14" stroke="#F43F5E" stroke-opacity="0.45" stroke-width="1.2"/>
    <path d="M 96 73 L 98.5 78 L 103.5 80 L 98.5 82 L 96 87 L 93.5 82 L 88.5 80 L 93.5 78 Z" fill="#FB7185"/>
    <text x="212" y="84" text-anchor="middle" fill="#FDA4AF" font-family="Noto Sans, DejaVu Sans, Arial, sans-serif" font-size="12" font-weight="700" letter-spacing="1.7">MEMBER LEFT THE GROUP</text>

    <!-- Hero Heading -->
    <text x="74" y="154" fill="#FFFFFF" font-family="Noto Sans, DejaVu Sans, Arial, sans-serif" font-size="62" font-weight="800" letter-spacing="3">GOODBYE</text>
    <rect x="76" y="168" width="108" height="4" rx="2" fill="url(#goodbyeAccent)"/>

    <!-- Dynamic Member Identity -->
    ${memberIdentityBlock}

    <!-- Left Glassmorphism Group Info Dock -->
    <rect x="76" y="310" width="698" height="98" rx="18" fill="#1D1116" fill-opacity="0.80" stroke="#F43F5E" stroke-opacity="0.22" stroke-width="1.2"/>
    <text x="104" y="341" fill="#A1A1AA" font-family="Noto Sans, DejaVu Sans, Arial, sans-serif" font-size="11.5" font-weight="700" letter-spacing="2">GROUP</text>
    <text x="104" y="376" fill="#FAFAFA" font-family="Noto Sans, Noto Sans Arabic, DejaVu Sans, Arial, sans-serif" font-size="${groupFontSize}" font-weight="700">${escapeXml(params.groupDisplay)}</text>

    ${
      params.dateTimeText
        ? `<text x="750" y="341" text-anchor="end" fill="#71717A" font-family="JetBrains Mono, DejaVu Sans Mono, monospace" font-size="12" font-weight="500">${escapeXml(params.dateTimeText)}</text>`
        : ''
    }

    <!-- Right Avatar Departure Stage -->
    <circle cx="${cx}" cy="${cy}" r="${r + 42}" fill="url(#goodbyeAvatarBackdrop)"/>
    <circle cx="${cx}" cy="${cy}" r="${r + 22}" fill="none" stroke="#F97316" stroke-opacity="0.24" stroke-width="1.4" stroke-dasharray="10 6"/>
    <circle cx="${cx}" cy="${cy}" r="${r + 12}" fill="#12080B" stroke="url(#goodbyeRingGrad)" stroke-width="4.5"/>
    ${fallbackAvatarSvg}

    <!-- Member Count Glass Pill Below Avatar -->
    <rect x="${cx - 104}" y="${cy + r + 24}" width="208" height="44" rx="14" fill="#231015" fill-opacity="0.90" stroke="#F43F5E" stroke-opacity="0.40" stroke-width="1.2"/>
    <text x="${cx}" y="${cy + r + 51}" text-anchor="middle" fill="#FECDD3" font-family="JetBrains Mono, DejaVu Sans Mono, monospace" font-size="15.5" font-weight="700" letter-spacing="1.1">${escapeXml(params.memberCountText)}</text>

    <!-- Bottom Luxury Footer -->
    <line x1="76" y1="436" x2="1124" y2="436" stroke="#27272A" stroke-opacity="0.9" stroke-width="1"/>
    <circle cx="82" cy="462" r="4" fill="#EF4444"/>
    <text x="96" y="466" fill="#A1A1AA" font-family="Noto Sans, DejaVu Sans, Arial, sans-serif" font-size="12" font-weight="700" letter-spacing="2">VIP ELITE MEMBER SYSTEM</text>
    <text x="1124" y="466" text-anchor="end" fill="#71717A" font-family="JetBrains Mono, DejaVu Sans Mono, Noto Sans, sans-serif" font-size="12.5" font-weight="700" letter-spacing="1.4">${escapeXml(params.footerBrand)}</text>
  </svg>
  `;
}

export async function renderMemberCard(params: MemberCardParams): Promise<Buffer> {
  const isWelcome = params.type === 'welcome';
  const geometry = isWelcome ? WELCOME_AVATAR_GEOMETRY : GOODBYE_AVATAR_GEOMETRY;

  const phoneDigits = normalizePhoneDigits(params.memberPhone);
  const handleText = phoneDigits ? `@${phoneDigits}` : '';
  const hasRealName = isAuthenticMemberName(params.memberName, phoneDigits);

  const memberDisplay = hasRealName
    ? truncateText(params.memberName, 30)
    : handleText || truncateText(params.memberName || 'WhatsApp Member', 26);

  const groupDisplay = truncateText(params.groupName || 'WhatsApp Group', isWelcome ? 36 : 46);
  const memberCountText =
    typeof params.memberCount === 'number' && params.memberCount > 0
      ? `MEMBERS: ${params.memberCount}`
      : 'GROUP MEMBER';
  const cleanBot = cleanWhitespace(params.botName || 'ALI-MD BOT').toUpperCase();
  const footerBrand = `${truncateText(cleanBot, 24)} | VIP MEMBER SYSTEM`;
  const dateTimeText = formatVipDateTime(params.timestamp, params.dateTimeLabel);
  const initials = hasRealName ? extractMonogramInitials(params.memberName) : '';

  const circularAvatar = await prepareCircularAvatar(params.avatarBuffer, geometry.size);

  const svg = (isWelcome ? buildWelcomeSvg : buildGoodbyeSvg)({
    memberDisplay,
    handleText,
    hasSeparateName: hasRealName,
    groupDisplay,
    memberCountText,
    footerBrand,
    dateTimeText,
    hasCircularAvatar: Boolean(circularAvatar),
    initials,
  });

  const baseImage = sharp(Buffer.from(svg));
  if (circularAvatar) {
    return await baseImage
      .composite([{ input: circularAvatar, left: geometry.left, top: geometry.top }])
      .png({ compressionLevel: 7 })
      .toBuffer();
  }
  return await baseImage.png({ compressionLevel: 7 }).toBuffer();
}

export async function generateWelcomeCard(params: WelcomeCardParams): Promise<Buffer> {
  return renderMemberCard({ ...params, type: 'welcome' });
}

export async function generateGoodbyeCard(params: GoodbyeCardParams): Promise<Buffer> {
  return renderMemberCard({ ...params, type: 'goodbye' });
}

/**
 * Generates a high-resolution 1200x520 PNG Welcome / Goodbye card under the
 * VIP ELITE MEMBER SYSTEM identity.
 */
export async function generateMemberCard(params: MemberCardParams): Promise<Buffer> {
  return params.type === 'goodbye'
    ? generateGoodbyeCard(params)
    : generateWelcomeCard(params);
}
