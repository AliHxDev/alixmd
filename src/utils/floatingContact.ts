import { OWNER_PROFILE_IMAGE_URL } from './pairingPortal.ts';

export interface OwnerContactProfile {
  name: string;
  role: string;
  phone: string;
  whatsappMessage: string;
  channelUrl: string;
  websiteUrl: string;
  avatarUrl: string;
}

export const DEFAULT_OWNER_CONTACT: OwnerContactProfile = {
  name: 'Ali Gillani',
  role: 'Creator · AliXBot (MR ALI MD)',
  phone: '923402748529',
  whatsappMessage: 'Assalam-o-Alaikum Ali Gillani! I need help with AliXBot pairing.',
  channelUrl: 'https://whatsapp.com/channel/0029Vb78kB48kyyJDcRGII1m',
  websiteUrl: 'https://aligillani.dev',
  avatarUrl: OWNER_PROFILE_IMAGE_URL,
};

export function sanitizeContactDigits(phone: string | null | undefined): string {
  return String(phone || '').replace(/\D/g, '');
}

export function formatDisplayPhone(phone: string | null | undefined): string {
  const digits = sanitizeContactDigits(phone);
  if (!digits) return '+92 340 2748529';
  // Format Pakistani mobile numbers cleanly: +92 340 2748529
  if (digits.startsWith('92') && digits.length === 12) {
    return `+${digits.slice(0, 2)} ${digits.slice(2, 5)} ${digits.slice(5)}`;
  }
  return `+${digits}`;
}

export function buildWhatsAppChatUrl(
  phone: string | null | undefined,
  message?: string | null
): string {
  const digits = sanitizeContactDigits(phone) || DEFAULT_OWNER_CONTACT.phone;
  const text = String(message || '').trim();
  if (!text) return `https://wa.me/${digits}`;
  return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
}

export function mergeOwnerContactProfile(
  remote?: Partial<OwnerContactProfile> | null
): OwnerContactProfile {
  const cleanPhone = sanitizeContactDigits(remote?.phone);
  const rawName = String(remote?.name || '').trim();
  const isGenericDefaultName =
    !rawName ||
    rawName.toLowerCase() === 'ali-md owner' ||
    rawName.toLowerCase() === 'ali-md bot';
  const rawChannel = String(remote?.channelUrl || '').trim();
  const validChannel =
    rawChannel.startsWith('https://whatsapp.com/channel/') ||
    rawChannel.startsWith('https://chat.whatsapp.com/')
      ? rawChannel
      : DEFAULT_OWNER_CONTACT.channelUrl;
  const rawWebsite = String(remote?.websiteUrl || '').trim();
  const validWebsite =
    rawWebsite.startsWith('https://') || rawWebsite.startsWith('http://')
      ? rawWebsite
      : DEFAULT_OWNER_CONTACT.websiteUrl;

  return {
    name: isGenericDefaultName ? DEFAULT_OWNER_CONTACT.name : rawName,
    role: String(remote?.role || '').trim() || DEFAULT_OWNER_CONTACT.role,
    phone: cleanPhone.length >= 8 ? cleanPhone : DEFAULT_OWNER_CONTACT.phone,
    whatsappMessage:
      String(remote?.whatsappMessage || '').trim() || DEFAULT_OWNER_CONTACT.whatsappMessage,
    channelUrl: validChannel,
    websiteUrl: validWebsite,
    avatarUrl: String(remote?.avatarUrl || '').trim() || DEFAULT_OWNER_CONTACT.avatarUrl,
  };
}

export interface Point2D {
  x: number;
  y: number;
}

export interface ViewportSize {
  width: number;
  height: number;
}

export function getDefaultFloatingBallPosition(
  viewport: ViewportSize,
  ballSize = 56,
  margin = 20
): Point2D {
  return {
    x: Math.max(margin, viewport.width - ballSize - margin),
    y: Math.max(margin, viewport.height - ballSize - margin),
  };
}

export function clampFloatingBallPosition(
  pos: Point2D,
  viewport: ViewportSize,
  ballSize = 56,
  margin = 16
): Point2D {
  const maxX = Math.max(margin, viewport.width - ballSize - margin);
  const maxY = Math.max(margin, viewport.height - ballSize - margin);
  return {
    x: Math.min(Math.max(margin, pos.x), maxX),
    y: Math.min(Math.max(margin, pos.y), maxY),
  };
}

export function snapFloatingBallToEdge(
  pos: Point2D,
  viewport: ViewportSize,
  ballSize = 56,
  margin = 16
): Point2D {
  const clamped = clampFloatingBallPosition(pos, viewport, ballSize, margin);
  const centerX = clamped.x + ballSize / 2;
  const snappedX =
    centerX < viewport.width / 2
      ? margin
      : Math.max(margin, viewport.width - ballSize - margin);
  return {
    x: snappedX,
    y: clamped.y,
  };
}

export interface ContactPanelPlacement {
  left: number;
  top: number;
  originClass: string;
}

/**
 * Computes a guaranteed in-viewport anchor for the contact popover relative to the floating ball,
 * never overflowing horizontally or vertically on either desktop (1440px) or mobile (390px).
 */
export function resolveContactPanelPlacement(
  ballPos: Point2D,
  viewport: ViewportSize,
  options?: {
    ballSize?: number;
    panelWidth?: number;
    panelHeight?: number;
    gap?: number;
    margin?: number;
  }
): ContactPanelPlacement {
  const ballSize = options?.ballSize ?? 56;
  const margin = options?.margin ?? 12;
  const gap = options?.gap ?? 12;
  const panelWidth = Math.min(options?.panelWidth ?? 312, Math.max(240, viewport.width - margin * 2));
  const panelHeight = Math.min(options?.panelHeight ?? 356, Math.max(260, viewport.height - margin * 2));

  const ballCenterX = ballPos.x + ballSize / 2;
  const openLeftSide = ballCenterX >= viewport.width / 2;

  const rawLeft = openLeftSide ? ballPos.x + ballSize - panelWidth : ballPos.x;
  const left = Math.min(Math.max(margin, rawLeft), Math.max(margin, viewport.width - panelWidth - margin));

  const spaceAbove = ballPos.y - margin;
  const openAbove = spaceAbove >= panelHeight + gap || ballPos.y >= viewport.height / 2;
  const rawTop = openAbove ? ballPos.y - panelHeight - gap : ballPos.y + ballSize + gap;
  const top = Math.min(Math.max(margin, rawTop), Math.max(margin, viewport.height - panelHeight - margin));

  const originClass = openAbove
    ? openLeftSide
      ? 'origin-bottom-right'
      : 'origin-bottom-left'
    : openLeftSide
    ? 'origin-top-right'
    : 'origin-top-left';

  return { left, top, originClass };
}
