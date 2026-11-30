import sharp from 'sharp';

export interface MemberCardParams {
  type: 'welcome' | 'goodbye';
  memberName: string;
  memberPhone: string;
  groupName: string;
  memberCount: number;
  botName: string;
  avatarBuffer?: Buffer | null;
}

function escapeXml(str: string): string {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function truncateText(str: string, maxLen: number): string {
  const clean = String(str || '').replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, Math.max(1, maxLen - 1))}…`;
}

function getInitials(name: string, phone: string): string {
  const letters = String(name || '')
    .replace(/[^a-zA-Z0-9\s]/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (letters.length >= 2) {
    return `${letters[0][0]}${letters[1][0]}`.toUpperCase();
  }
  if (letters.length === 1 && letters[0].length >= 2) {
    return letters[0].slice(0, 2).toUpperCase();
  }
  const digits = String(phone || '').replace(/\D/g, '');
  return digits.slice(-2) || 'WA';
}

/**
 * Generates a high-contrast 960x420 PNG Welcome / Goodbye card featuring the
 * member's circular profile picture (or monogram fallback), group name, and member count.
 */
export async function generateMemberCard(params: MemberCardParams): Promise<Buffer> {
  const width = 960;
  const height = 420;
  const avatarSize = 184;
  const avatarX = 76;
  const avatarY = Math.round((height - avatarSize) / 2);

  const isWelcome = params.type === 'welcome';
  const accentPrimary = isWelcome ? '#10B981' : '#F43F5E';
  const accentSecondary = isWelcome ? '#06B6D4' : '#FB923C';
  const bgStart = isWelcome ? '#051513' : '#1A0810';
  const bgEnd = '#090D16';
  const badgeText = isWelcome ? 'NEW MEMBER JOINED' : 'MEMBER LEFT GROUP';
  const titleText = isWelcome ? 'WELCOME' : 'GOODBYE';
  const safeMember = escapeXml(truncateText(params.memberName || `+${params.memberPhone}`, 26));
  const safePhone = escapeXml(params.memberPhone ? `+${params.memberPhone.replace(/^\+/, '')}` : '');
  const safeGroup = escapeXml(truncateText(params.groupName || 'WhatsApp Group', 34));
  const safeBot = escapeXml(truncateText(params.botName || 'MR ALI MD', 26).toUpperCase());
  const memberBadge = params.memberCount > 0 ? `MEMBER #${params.memberCount}` : 'GROUP COMMUNITY';
  const initials = escapeXml(getInitials(params.memberName, params.memberPhone));

  let circularAvatar: Buffer | null = null;
  if (params.avatarBuffer && Buffer.isBuffer(params.avatarBuffer) && params.avatarBuffer.length > 0) {
    try {
      const circleMask = Buffer.from(
        `<svg width="${avatarSize}" height="${avatarSize}" xmlns="http://www.w3.org/2000/svg">
          <circle cx="${avatarSize / 2}" cy="${avatarSize / 2}" r="${avatarSize / 2}" fill="#ffffff"/>
        </svg>`
      );
      circularAvatar = await sharp(params.avatarBuffer)
        .resize(avatarSize, avatarSize, { fit: 'cover', position: 'centre' })
        .composite([{ input: circleMask, blend: 'dest-in' }])
        .png()
        .toBuffer();
    } catch {
      circularAvatar = null;
    }
  }

  const avatarCx = avatarX + avatarSize / 2;
  const avatarCy = avatarY + avatarSize / 2;
  const fallbackAvatarSvg = circularAvatar
    ? ''
    : `
      <circle cx="${avatarCx}" cy="${avatarCy}" r="${avatarSize / 2}" fill="url(#avatarGrad)"/>
      <text x="${avatarCx}" y="${avatarCy + 22}" text-anchor="middle" fill="#F8FAFC" font-family="DejaVu Sans, Arial, sans-serif" font-size="62" font-weight="800" letter-spacing="2">${initials}</text>
    `;

  const svg = `
  <svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <linearGradient id="bgGrad" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="${bgStart}"/>
        <stop offset="55%" stop-color="#0B1220"/>
        <stop offset="100%" stop-color="${bgEnd}"/>
      </linearGradient>
      <linearGradient id="accentGrad" x1="0%" y1="0%" x2="100%" y2="0%">
        <stop offset="0%" stop-color="${accentPrimary}"/>
        <stop offset="100%" stop-color="${accentSecondary}"/>
      </linearGradient>
      <linearGradient id="avatarGrad" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="${accentPrimary}"/>
        <stop offset="100%" stop-color="#1E293B"/>
      </linearGradient>
      <radialGradient id="glowLeft" cx="18%" cy="50%" r="40%">
        <stop offset="0%" stop-color="${accentPrimary}" stop-opacity="0.24"/>
        <stop offset="100%" stop-color="${accentPrimary}" stop-opacity="0"/>
      </radialGradient>
      <radialGradient id="glowRight" cx="88%" cy="18%" r="36%">
        <stop offset="0%" stop-color="${accentSecondary}" stop-opacity="0.18"/>
        <stop offset="100%" stop-color="${accentSecondary}" stop-opacity="0"/>
      </radialGradient>
    </defs>

    <!-- Background & Ambient Glow -->
    <rect width="${width}" height="${height}" rx="28" fill="url(#bgGrad)"/>
    <rect width="${width}" height="${height}" rx="28" fill="url(#glowLeft)"/>
    <rect width="${width}" height="${height}" rx="28" fill="url(#glowRight)"/>

    <!-- Subtle Architectural Grid -->
    <g stroke="#94A3B8" stroke-opacity="0.06" stroke-width="1">
      <line x1="0" y1="84" x2="${width}" y2="84"/>
      <line x1="0" y1="168" x2="${width}" y2="168"/>
      <line x1="0" y1="252" x2="${width}" y2="252"/>
      <line x1="0" y1="336" x2="${width}" y2="336"/>
      <line x1="312" y1="0" x2="312" y2="${height}"/>
      <line x1="636" y1="0" x2="636" y2="${height}"/>
    </g>

    <!-- Outer Framed Border & Top Accent Bar -->
    <rect x="16" y="16" width="${width - 32}" height="${height - 32}" rx="22" fill="none" stroke="${accentPrimary}" stroke-opacity="0.32" stroke-width="2"/>
    <rect x="44" y="16" width="220" height="5" rx="2.5" fill="url(#accentGrad)"/>

    <!-- Avatar Ring -->
    <circle cx="${avatarCx}" cy="${avatarCy}" r="${avatarSize / 2 + 12}" fill="none" stroke="${accentPrimary}" stroke-opacity="0.25" stroke-width="3"/>
    <circle cx="${avatarCx}" cy="${avatarCy}" r="${avatarSize / 2 + 5}" fill="none" stroke="url(#accentGrad)" stroke-width="4"/>
    ${fallbackAvatarSvg}

    <!-- Right Content Block -->
    <rect x="314" y="54" width="228" height="32" rx="16" fill="${accentPrimary}" fill-opacity="0.16" stroke="${accentPrimary}" stroke-opacity="0.45" stroke-width="1.2"/>
    <text x="428" y="75" text-anchor="middle" fill="${accentPrimary}" font-family="DejaVu Sans, Arial, sans-serif" font-size="13" font-weight="700" letter-spacing="1.6">${badgeText}</text>

    <text x="314" y="148" fill="#FFFFFF" font-family="DejaVu Sans, Arial, sans-serif" font-size="54" font-weight="800" letter-spacing="2.5">${titleText}</text>
    <text x="314" y="198" fill="#E2E8F0" font-family="DejaVu Sans, Arial, sans-serif" font-size="30" font-weight="700">${safeMember}</text>
    ${safePhone ? `<text x="314" y="232" fill="#94A3B8" font-family="DejaVu Sans, Arial, sans-serif" font-size="19" font-weight="500">${safePhone}</text>` : ''}

    <!-- Divider -->
    <line x1="314" y1="258" x2="906" y2="258" stroke="#334155" stroke-opacity="0.8" stroke-width="1.5"/>

    <!-- Group Info Row -->
    <text x="314" y="294" fill="#64748B" font-family="DejaVu Sans, Arial, sans-serif" font-size="13" font-weight="700" letter-spacing="1.5">GROUP</text>
    <text x="314" y="324" fill="#F8FAFC" font-family="DejaVu Sans, Arial, sans-serif" font-size="23" font-weight="700">${safeGroup}</text>

    <!-- Bottom Metadata Badges -->
    <rect x="314" y="348" width="186" height="32" rx="10" fill="#1E293B" stroke="#334155" stroke-width="1"/>
    <text x="407" y="369" text-anchor="middle" fill="#CBD5E1" font-family="DejaVu Sans, Arial, sans-serif" font-size="13" font-weight="700" letter-spacing="1">${escapeXml(memberBadge)}</text>

    <text x="906" y="369" text-anchor="end" fill="#64748B" font-family="DejaVu Sans, Arial, sans-serif" font-size="14" font-weight="700" letter-spacing="1.4">${safeBot}</text>
  </svg>
  `;

  const baseImage = sharp(Buffer.from(svg));
  if (circularAvatar) {
    return await baseImage
      .composite([{ input: circularAvatar, left: avatarX, top: avatarY }])
      .png({ compressionLevel: 7 })
      .toBuffer();
  }
  return await baseImage.png({ compressionLevel: 7 }).toBuffer();
}
