export type InteractiveRelayVariant = 'native_flow' | 'carousel';

/**
 * Returns true when the destination JID is a 1:1 private chat (PN or LID).
 */
export function isPrivateDirectChatJid(remoteJid?: string | null): boolean {
  const clean = String(remoteJid || '').trim().toLowerCase();
  if (!clean) return false;
  if (
    clean.endsWith('@g.us') ||
    clean.endsWith('@broadcast') ||
    clean.endsWith('@newsletter') ||
    clean === 'status@broadcast'
  ) {
    return false;
  }
  return clean.endsWith('@s.whatsapp.net') || clean.endsWith('@lid') || !clean.includes('@');
}

/**
 * Resolves the sender user JID for `generateWAMessageFromContent` using the
 * socket's primary JID (`sock.user.id`), matching Baileys `sendMessage` and `gifted-btns`.
 */
export function resolveInteractiveUserJid(
  _remoteJid?: string | null,
  sockUser?: { id?: string | null; lid?: string | null } | null,
  fallbackUserJid?: string | null
): string {
  const id = String(sockUser?.id || '').trim();
  const fallback = String(fallbackUserJid || '').trim();
  const lid = String(sockUser?.lid || '').trim();
  return id || fallback || lid || '123456789@s.whatsapp.net';
}

/**
 * Builds the XMPP `<biz>` interactive native-flow node matching `gifted-btns`
 * and standard WhatsApp multi-device delivery (without `<bot biz_bot="1"/>`, which
 * causes non-Meta-AI clients to strip buttons or drop interactive messages).
 */
export function buildInteractiveRelayAdditionalNodes(
  _remoteJid?: string | null,
  _variant: InteractiveRelayVariant = 'native_flow'
): Array<{ tag: string; attrs: Record<string, string>; content?: any[] }> {
  return [
    {
      tag: 'biz',
      attrs: {},
      content: [
        {
          tag: 'interactive',
          attrs: { type: 'native_flow', v: '1' },
          content: [
            {
              tag: 'native_flow',
              attrs: { v: '9', name: 'mixed' },
            },
          ],
        },
      ],
    },
  ];
}

/**
 * Wraps an InteractiveMessage / CarouselMessage directly at top level (`{ interactiveMessage }`),
 * matching `gifted-btns` and `.pair` (NO `viewOnceMessage` wrapper and NO empty `deviceListMetadata`).
 */
export function buildTopLevelInteractiveMessageContent(
  interactiveMessage: any
): {
  interactiveMessage: any;
} {
  return {
    interactiveMessage,
  };
}

/**
 * Strips forwarding/ad-reply metadata (`forwardingScore`, `isForwarded`,
 * `externalAdReply`, `forwardedNewsletterMessageInfo`) from InteractiveMessage /
 * CarouselMessage `contextInfo` so recipients do not drop the interactive card
 * when combined with `quoted` reply context, while keeping `mentionedJid` etc.
 */
export function sanitizeInteractiveContextInfo(
  contextInfo?: any,
  mentions?: string[]
): any | undefined {
  const clean: Record<string, any> =
    contextInfo && typeof contextInfo === 'object' ? { ...contextInfo } : {};

  delete clean.forwardingScore;
  delete clean.isForwarded;
  delete clean.externalAdReply;
  delete clean.forwardedNewsletterMessageInfo;
  delete clean.forwardingSource;
  delete clean.businessMessageForwardInfo;

  if (Array.isArray(mentions) && mentions.length > 0) {
    clean.mentionedJid = [...mentions];
  }

  return Object.keys(clean).length > 0 ? clean : undefined;
}
