/**
 * View-Once media extraction, unwrapping, private DM target resolution,
 * payload building, and bounded cross-JID message store.
 * Supports WhatsApp view-once photos, videos, round video notes (ptv), voice notes (ptt),
 * audio clips, and documents — including messages wrapped in ephemeralMessage,
 * deviceSentMessage, viewOnceMessage, viewOnceMessageV2, and viewOnceMessageV2Extension.
 */

export type ViewOnceMediaKind = 'image' | 'video' | 'audio' | 'document';

export interface ExtractedViewOnceMedia {
  kind: ViewOnceMediaKind;
  media: any;
  isViewOnce: boolean;
  isPtv: boolean;
  mimetype: string;
  ptt: boolean;
  caption: string;
  seconds?: number;
  waveform?: Uint8Array;
  fileName?: string;
}

export interface QuotedContextResult {
  contextInfo: any;
  quotedMessage: any;
  stanzaId: string;
  participant?: string;
}

export interface StoredViewOnceEntry {
  key: {
    remoteJid: string;
    id: string;
    fromMe?: boolean;
    participant?: string;
  };
  message: any;
  messageTimestamp?: number | LongLike;
  storedAt: number;
}

type LongLike = { toNumber?: () => number } | number;

/**
 * Normalizes a JID by stripping device suffix (`:12`) for reliable equality checks.
 */
export function normalizeBaseJid(jid: string | null | undefined): string {
  if (!jid || typeof jid !== 'string') return '';
  const clean = jid.trim();
  const atIdx = clean.indexOf('@');
  if (atIdx === -1) return clean;
  const userPart = clean.slice(0, atIdx).split(':')[0];
  const domainPart = clean.slice(atIdx);
  return `${userPart}${domainPart}`;
}

/**
 * Extracts a clean `<digits>@s.whatsapp.net` phone JID from either a raw phone number
 * or a `@s.whatsapp.net` JID (deliberately ignoring `@lid` JIDs so LIDs are never turned
 * into invalid phone numbers).
 */
export function extractPhoneDmJid(value: string | null | undefined): string {
  if (!value || typeof value !== 'string') return '';
  const trimmed = value.trim();
  if (!trimmed) return '';
  if (trimmed.includes('@')) {
    if (!trimmed.endsWith('@s.whatsapp.net')) return '';
    const digits = trimmed.split('@')[0].split(':')[0].replace(/\D/g, '');
    return digits.length >= 7 && digits.length <= 15 ? `${digits}@s.whatsapp.net` : '';
  }
  const digits = trimmed.replace(/\D/g, '');
  return digits.length >= 7 && digits.length <= 15 ? `${digits}@s.whatsapp.net` : '';
}

/**
 * Resolves the exact private DM target JID for `.vv2` (stealth private view-once recovery)
 * so recovered media NEVER leaks back into the group or the other person's chat.
 *
 * - Owner (`fromMe: true`) in any group or friend's chat -> Owner's own Saved Messages DM (`<ownerPhone>@s.whatsapp.net`)
 * - Another user (`fromMe: false`) in a group -> that user's private DM (`participantAlt` / `participant` / `senderJid`)
 * - Another user (`fromMe: false`) in a 1-on-1 chat -> Owner's private Saved Messages DM (when distinct from chat)
 */
export function resolvePrivateVvTargetJid(params: {
  remoteJid: string;
  senderJid?: string;
  participantAlt?: string;
  participant?: string;
  fromMe?: boolean;
  ownerPhone?: string | null;
  sockUserId?: string | null;
  credsMeId?: string | null;
}): { targetJid: string; isSameChat: boolean } {
  const normalizedRemote = normalizeBaseJid(params.remoteJid);
  const isGroup = normalizedRemote.endsWith('@g.us');

  const ownerDmJid =
    extractPhoneDmJid(params.ownerPhone) ||
    extractPhoneDmJid(params.sockUserId) ||
    extractPhoneDmJid(params.credsMeId);

  const senderCandidates = [params.participantAlt, params.participant, params.senderJid];
  let senderDmJid = '';
  for (const candidate of senderCandidates) {
    const phoneJid = extractPhoneDmJid(candidate);
    if (phoneJid) {
      senderDmJid = phoneJid;
      break;
    }
  }
  if (!senderDmJid) {
    for (const candidate of senderCandidates) {
      const base = normalizeBaseJid(candidate);
      if (base && !base.endsWith('@g.us')) {
        senderDmJid = base;
        break;
      }
    }
  }

  let targetJid = '';
  if (params.fromMe) {
    targetJid = ownerDmJid || normalizedRemote;
  } else if (isGroup) {
    targetJid = senderDmJid || ownerDmJid || normalizedRemote;
  } else {
    targetJid = ownerDmJid || senderDmJid || normalizedRemote;
  }

  const normalizedTarget = normalizeBaseJid(targetJid);
  return {
    targetJid: normalizedTarget,
    isSameChat: Boolean(normalizedTarget && normalizedTarget === normalizedRemote),
  };
}

/**
 * Checks whether a WhatsApp media descriptor has a usable directPath or url for decryption.
 */
export function hasDownloadableMediaUrl(media: any): boolean {
  if (!media || typeof media !== 'object') return false;
  const directPath = typeof media.directPath === 'string' ? media.directPath.trim() : '';
  const url = typeof media.url === 'string' ? media.url.trim() : '';
  return Boolean(directPath || url);
}

/**
 * Recursively unwraps nested WhatsApp message envelopes (ephemeral, viewOnce v1/v2/v2Extension,
 * deviceSentMessage, documentWithCaptionMessage, editedMessage, associatedChildMessage)
 * and reports whether any view-once wrapper was encountered.
 */
export function unwrapNestedMessage(rawMsg: any): {
  inner: any;
  hadViewOnceWrapper: boolean;
} {
  let current = rawMsg;
  let hadViewOnceWrapper = false;

  for (let depth = 0; current && typeof current === 'object' && depth < 12; depth++) {
    if (current.viewOnceMessage?.message) {
      hadViewOnceWrapper = true;
      current = current.viewOnceMessage.message;
      continue;
    }
    if (current.viewOnceMessageV2?.message) {
      hadViewOnceWrapper = true;
      current = current.viewOnceMessageV2.message;
      continue;
    }
    if (current.viewOnceMessageV2Extension?.message) {
      hadViewOnceWrapper = true;
      current = current.viewOnceMessageV2Extension.message;
      continue;
    }
    if (current.ephemeralMessage?.message) {
      current = current.ephemeralMessage.message;
      continue;
    }
    if (current.deviceSentMessage?.message) {
      current = current.deviceSentMessage.message;
      continue;
    }
    if (current.documentWithCaptionMessage?.message) {
      current = current.documentWithCaptionMessage.message;
      continue;
    }
    if (current.editedMessage?.message) {
      current = current.editedMessage.message;
      continue;
    }
    if (current.associatedChildMessage?.message) {
      current = current.associatedChildMessage.message;
      continue;
    }
    break;
  }

  return { inner: current || null, hadViewOnceWrapper };
}

/**
 * Extracts `contextInfo` and `quotedMessage` from an incoming Baileys message,
 * properly unwrapping ephemeral/deviceSent containers first.
 */
export function extractQuotedContext(rawMessage: any): QuotedContextResult | null {
  if (!rawMessage?.message) return null;

  const { inner } = unwrapNestedMessage(rawMessage.message);
  if (!inner || typeof inner !== 'object') return null;

  const containers = [
    inner.extendedTextMessage,
    inner.imageMessage,
    inner.videoMessage,
    inner.audioMessage,
    inner.documentMessage,
    inner.buttonsResponseMessage,
    inner.listResponseMessage,
    inner.templateButtonReplyMessage,
    inner.interactiveResponseMessage,
  ];

  for (const container of containers) {
    const ctx = container?.contextInfo;
    if (ctx && (ctx.quotedMessage || ctx.stanzaId)) {
      return {
        contextInfo: ctx,
        quotedMessage: ctx.quotedMessage || null,
        stanzaId: String(ctx.stanzaId || ''),
        participant: ctx.participant ? String(ctx.participant) : undefined,
      };
    }
  }

  return null;
}

/**
 * Extracts view-once (or replied) media metadata from a WhatsApp message object.
 * Handles:
 * - imageMessage (photos)
 * - videoMessage & ptvMessage (videos & round video notes)
 * - audioMessage (voice notes with `ptt: true` + `audio/ogg; codecs=opus`, and regular audio)
 * - documentMessage
 */
export function extractViewOnceMedia(
  message: any,
  options: { requireViewOnceFlag?: boolean } = {}
): ExtractedViewOnceMedia | null {
  if (!message || typeof message !== 'object') return null;

  const { inner, hadViewOnceWrapper } = unwrapNestedMessage(message);
  if (!inner || typeof inner !== 'object') return null;

  let kind: ViewOnceMediaKind | null = null;
  let media: any = null;
  let isPtv = false;

  if (inner.imageMessage) {
    kind = 'image';
    media = inner.imageMessage;
  } else if (inner.videoMessage) {
    kind = 'video';
    media = inner.videoMessage;
  } else if (inner.ptvMessage) {
    kind = 'video';
    media = inner.ptvMessage;
    isPtv = true;
  } else if (inner.audioMessage) {
    kind = 'audio';
    media = inner.audioMessage;
  } else if (inner.documentMessage) {
    kind = 'document';
    media = inner.documentMessage;
  }

  if (!kind || !media) return null;

  const isViewOnce = Boolean(hadViewOnceWrapper || media.viewOnce === true);
  if (options.requireViewOnceFlag && !isViewOnce) {
    return null;
  }

  const ptt =
    kind === 'audio'
      ? media.ptt !== undefined
        ? Boolean(media.ptt)
        : Boolean(
            String(media.mimetype || '')
              .toLowerCase()
              .includes('ogg') || isViewOnce
          )
      : false;

  const defaultMime =
    kind === 'image'
      ? 'image/jpeg'
      : kind === 'video'
      ? 'video/mp4'
      : kind === 'audio'
      ? ptt
        ? 'audio/ogg; codecs=opus'
        : 'audio/mpeg'
      : 'application/octet-stream';

  return {
    kind,
    media,
    isViewOnce,
    isPtv,
    mimetype: String(media.mimetype || defaultMime),
    ptt,
    caption: String(media.caption || '').trim(),
    seconds: typeof media.seconds === 'number' && media.seconds > 0 ? media.seconds : undefined,
    waveform: media.waveform instanceof Uint8Array ? media.waveform : undefined,
    fileName: media.fileName ? String(media.fileName).slice(0, 180) : undefined,
  };
}

/**
 * Builds the exact Baileys message key for the quoted message so `downloadMediaMessage`
 * and `sock.updateMediaMessage` (re-upload requests) target the original view-once message.
 */
export function buildQuotedMessageKey(
  rawMessage: any,
  quotedCtx: QuotedContextResult,
  selfJids: Array<string | null | undefined> = []
): { remoteJid: string; id: string; fromMe: boolean; participant?: string } {
  const remoteJid = String(rawMessage?.key?.remoteJid || '');
  const participant = quotedCtx.participant || '';
  const normalizedSelf = new Set(selfJids.map(normalizeBaseJid).filter(Boolean));
  const normalizedParticipant = normalizeBaseJid(participant);
  const fromMe = Boolean(normalizedParticipant && normalizedSelf.has(normalizedParticipant));

  const key: { remoteJid: string; id: string; fromMe: boolean; participant?: string } = {
    remoteJid,
    id: quotedCtx.stanzaId || String(rawMessage?.key?.id || ''),
    fromMe,
  };
  if (participant) {
    key.participant = participant;
  }
  return key;
}

/**
 * Constructs a Baileys `sendMessage` payload for revealed view-once media.
 * Critically preserves `ptt: true` and `audio/ogg; codecs=opus` on voice notes so
 * WhatsApp Android/iOS/Web renders a playable voice message!
 */
export function buildRevealedMediaPayload(
  extracted: ExtractedViewOnceMedia,
  mediaSource: Buffer | { stream: any },
  footer: string = '⚡ Powered by MR ALI MD',
  options: { privateMode?: boolean; sourceLabel?: string } = {}
): Record<string, any> {
  const originalCaption = extracted.caption ? extracted.caption.slice(0, 750) : '';
  const prefixLabel = options.privateMode ? '🔒 *Private ' : '✅ *';
  const label =
    extracted.kind === 'image'
      ? 'View-Once Photo Revealed*'
      : extracted.kind === 'video'
      ? extracted.isPtv
        ? 'View-Once Video Note Revealed*'
        : 'View-Once Video Revealed*'
      : extracted.kind === 'audio'
      ? extracted.ptt
        ? 'View-Once Voice Note Revealed*'
        : 'View-Once Audio Revealed*'
      : 'View-Once Document Revealed*';

  const captionParts = [`${prefixLabel}${label}`];
  if (options.privateMode && options.sourceLabel) {
    captionParts.push(`💬 From: ${options.sourceLabel}`);
  }
  if (originalCaption) {
    captionParts.push(originalCaption);
  }
  if (footer) {
    captionParts.push(footer);
  }
  const caption = captionParts.join('\n\n');

  if (extracted.kind === 'image') {
    return {
      image: mediaSource,
      mimetype: extracted.mimetype || 'image/jpeg',
      caption,
    };
  }

  if (extracted.kind === 'video') {
    return {
      video: mediaSource,
      mimetype: extracted.mimetype || 'video/mp4',
      caption,
      ...(extracted.isPtv ? { ptv: true } : {}),
    };
  }

  if (extracted.kind === 'audio') {
    return {
      audio: mediaSource,
      mimetype: extracted.mimetype || (extracted.ptt ? 'audio/ogg; codecs=opus' : 'audio/mpeg'),
      ptt: extracted.ptt,
      ...(extracted.seconds ? { seconds: extracted.seconds } : {}),
      ...(extracted.waveform ? { waveform: extracted.waveform } : {}),
    };
  }

  return {
    document: mediaSource,
    mimetype: extracted.mimetype || 'application/octet-stream',
    fileName: extracted.fileName || 'view-once-file',
    caption,
  };
}

/**
 * Bounded LRU + TTL cache for incoming media / view-once messages.
 * Preserves full decryption metadata (`mediaKey`, `directPath`, `url`, `mimetype`, `ptt`)
 * in case WhatsApp strips those fields when a user later replies `.vv` or `.vv2`, AND
 * supports secondary lookup by `stanzaId` so `@lid` <-> `@s.whatsapp.net` JID switches
 * in Baileys v7 still find the exact cached original message.
 */
export class ViewOnceMessageStore {
  private readonly store = new Map<string, StoredViewOnceEntry>();
  private readonly byId = new Map<string, string>();
  private readonly maxEntries: number;
  private readonly ttlMs: number;

  constructor(options: { maxEntries?: number; ttlMs?: number } = {}) {
    this.maxEntries = Math.max(10, options.maxEntries ?? 150);
    this.ttlMs = Math.max(60_000, options.ttlMs ?? 3 * 60 * 60 * 1000); // 3 hours
  }

  private makeKey(remoteJid: string, stanzaId: string): string {
    return `${normalizeBaseJid(remoteJid)}:${String(stanzaId || '').trim()}`;
  }

  public rememberMessage(msg: any, now: number = Date.now()): boolean {
    const remoteJid = msg?.key?.remoteJid;
    const msgId = msg?.key?.id ? String(msg.key.id).trim() : '';
    if (!remoteJid || !msgId || !msg?.message) return false;

    // Cache view-once AND regular incoming media metadata (no raw binary bytes — ~2 KB each)
    // so even if WhatsApp strips viewOnce wrapper or directPath/url on reply, .vv/.vv2 always works!
    const extracted = extractViewOnceMedia(msg.message, { requireViewOnceFlag: false });
    if (!extracted) return false;
    // Only overwrite/cache if this message actually carries downloadable media metadata
    if (!hasDownloadableMediaUrl(extracted.media) && !extracted.media?.mediaKey) {
      return false;
    }

    const cacheKey = this.makeKey(remoteJid, msgId);
    if (this.store.has(cacheKey)) {
      this.store.delete(cacheKey);
    }

    this.store.set(cacheKey, {
      key: {
        remoteJid: String(remoteJid),
        id: msgId,
        fromMe: Boolean(msg.key?.fromMe),
        ...(msg.key?.participant ? { participant: String(msg.key.participant) } : {}),
      },
      message: msg.message,
      messageTimestamp: msg.messageTimestamp,
      storedAt: now,
    });
    this.byId.set(msgId, cacheKey);

    // Evict expired or oldest entries
    for (const [k, v] of this.store.entries()) {
      if (now - v.storedAt > this.ttlMs) {
        this.store.delete(k);
        if (this.byId.get(v.key.id) === k) {
          this.byId.delete(v.key.id);
        }
      }
    }
    while (this.store.size > this.maxEntries) {
      const oldestKey = this.store.keys().next().value;
      if (!oldestKey) break;
      const oldestEntry = this.store.get(oldestKey);
      this.store.delete(oldestKey);
      if (oldestEntry && this.byId.get(oldestEntry.key.id) === oldestKey) {
        this.byId.delete(oldestEntry.key.id);
      }
    }

    return true;
  }

  public get(remoteJid: string, stanzaId: string, now: number = Date.now()): StoredViewOnceEntry | null {
    const cleanId = String(stanzaId || '').trim();
    if (!cleanId) return null;

    let cacheKey = remoteJid ? this.makeKey(remoteJid, cleanId) : '';
    let entry = cacheKey ? this.store.get(cacheKey) : undefined;

    // Cross-JID fallback (handles Baileys v7 @lid <-> @s.whatsapp.net switches seamlessly)
    if (!entry) {
      const fallbackKey = this.byId.get(cleanId);
      if (fallbackKey) {
        cacheKey = fallbackKey;
        entry = this.store.get(fallbackKey);
      }
    }

    if (!entry) return null;
    if (now - entry.storedAt > this.ttlMs) {
      this.store.delete(cacheKey);
      if (this.byId.get(cleanId) === cacheKey) {
        this.byId.delete(cleanId);
      }
      return null;
    }
    return entry;
  }

  public size(): number {
    return this.store.size;
  }
}

export const viewOnceMessageStore = new ViewOnceMessageStore();
