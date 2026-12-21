import crypto from 'crypto';

export type InteractiveRelayVariant = 'native_flow' | 'carousel';

/**
 * Returns true when the destination JID is a 1:1 private chat (PN or LID),
 * where WhatsApp requires `{ tag: 'bot', attrs: { biz_bot: '1' } }` in `additionalNodes`
 * so native interactive flows and carousel cards render and deliver to recipients.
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
 * Picks the conversation-appropriate sender identity for `generateWAMessageFromContent`:
 * matches Baileys `relayMessage` by using the socket's LID identity inside `@lid` threads.
 */
export function resolveInteractiveUserJid(
  remoteJid?: string | null,
  sockUser?: { id?: string | null; lid?: string | null } | null,
  fallbackUserJid?: string | null
): string {
  const cleanRemote = String(remoteJid || '').trim().toLowerCase();
  const lid = String(sockUser?.lid || '').trim();
  const id = String(sockUser?.id || '').trim();
  const fallback = String(fallbackUserJid || '').trim();
  if (cleanRemote.endsWith('@lid') && lid) {
    return lid;
  }
  return id || lid || fallback || '123456789@s.whatsapp.net';
}

/**
 * Builds the XMPP `<biz>` + optional `<bot biz_bot="1"/>` nodes expected by WhatsApp
 * for interactive native-flow menus (`v: '9'`) and swipe carousels (`v: '2'`).
 */
export function buildInteractiveRelayAdditionalNodes(
  remoteJid?: string | null,
  variant: InteractiveRelayVariant = 'native_flow'
): Array<{ tag: string; attrs: Record<string, string>; content?: any[] }> {
  const nativeFlowVersion = variant === 'carousel' ? '2' : '9';
  const nodes: Array<{ tag: string; attrs: Record<string, string>; content?: any[] }> = [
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
              attrs: { v: nativeFlowVersion, name: 'mixed' },
            },
          ],
        },
      ],
    },
  ];

  if (isPrivateDirectChatJid(remoteJid)) {
    nodes.push({ tag: 'bot', attrs: { biz_bot: '1' } });
  }

  return nodes;
}

/**
 * Wraps an InteractiveMessage / CarouselMessage at top level (NO `viewOnceMessage` wrapper)
 * with a 32-byte `messageSecret` so WhatsApp recipients receive and ACK the stanza and
 * Baileys attaches valid reporting tokens + `deviceSentMessage` metadata.
 */
export function buildTopLevelInteractiveMessageContent(
  interactiveMessage: any,
  messageSecret?: Buffer
): {
  messageContextInfo: {
    deviceListMetadata: Record<string, never>;
    deviceListMetadataVersion: number;
    messageSecret: Buffer;
  };
  interactiveMessage: any;
} {
  const secret =
    messageSecret && Buffer.isBuffer(messageSecret) && messageSecret.length === 32
      ? messageSecret
      : crypto.randomBytes(32);

  return {
    messageContextInfo: {
      deviceListMetadata: {},
      deviceListMetadataVersion: 2,
      messageSecret: secret,
    },
    interactiveMessage,
  };
}
