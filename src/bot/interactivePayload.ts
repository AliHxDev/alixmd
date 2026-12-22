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

/**
 * Returns true when the target JID belongs to the bot's own phone or LID
 * (self-chat), where `deviceSentMessage` delivers interactive cards directly
 * without needing a recipient `DELIVERY_ACK`.
 */
export function isRecipientSelfChat(
  remoteJid?: string | null,
  sockUser?: { id?: string | null; lid?: string | null } | null,
  fallbackPhone?: string | null
): boolean {
  const target = String(remoteJid || '').trim().toLowerCase();
  if (!target || target.endsWith('@g.us') || target.endsWith('@newsletter') || target === 'status@broadcast') {
    return false;
  }
  const stripDeviceAndHost = (val?: string | null): string =>
    String(val || '').trim().toLowerCase().split('@')[0].split(':')[0];

  const targetUser = stripDeviceAndHost(target);
  if (!targetUser) return false;

  const selfCandidates = [
    stripDeviceAndHost(sockUser?.id),
    stripDeviceAndHost(sockUser?.lid),
    String(fallbackPhone || '').replace(/\D/g, ''),
  ].filter(Boolean);

  return selfCandidates.includes(targetUser);
}

/**
 * Decides whether a relayed interactive card needs a plain-text fallback
 * so non-self recipients still receive the full pairing card when WhatsApp
 * filters or single-ticks `native_flow` / `cta_copy` messages.
 */
export function shouldTriggerInteractiveFallback(params: {
  delivered: boolean;
  errored?: boolean;
  isSelfChat: boolean;
}): boolean {
  if (params.delivered) return false;
  if (params.errored) return true;
  return !params.isSelfChat;
}

/**
 * Decides whether `.pair` should send a plain-text fallback card after relaying
 * an interactive card. Only falls back on an explicit delivery error so slow
 * `DELIVERY_ACK` receipts never produce duplicate messages.
 */
export function shouldSendPairFallbackOnOutcome(outcome: {
  delivered: boolean;
  errored?: boolean;
}): boolean {
  return Boolean(outcome?.errored && !outcome?.delivered);
}

