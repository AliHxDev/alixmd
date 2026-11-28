/**
 * View-Once media extraction, unwrapping, payload building, and bounded message store.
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
  footer: string = '⚡ Powered by MR ALI MD'
): Record<string, any> {
  const originalCaption = extracted.caption ? extracted.caption.slice(0, 750) : '';
  const label =
    extracted.kind === 'image'
      ? 'View-Once Photo Revealed'
      : extracted.kind === 'video'
      ? extracted.isPtv
        ? 'View-Once Video Note Revealed'
        : 'View-Once Video Revealed'
      : extracted.kind === 'audio'
      ? extracted.ptt
        ? 'View-Once Voice Note Revealed'
        : 'View-Once Audio Revealed'
      : 'View-Once Document Revealed';

  const captionParts = [`✅ *${label}*`];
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
 * Bounded LRU + TTL cache for incoming view-once messages.
 * Preserves full decryption metadata (`mediaKey`, `directPath`, `url`, `mimetype`, `ptt`)
 * in case WhatsApp strips those fields when a user later replies `.vv` to a view-once
 * photo, video, or voice note.
 */
export class ViewOnceMessageStore {
  private readonly store = new Map<string, StoredViewOnceEntry>();
  private readonly maxEntries: number;
  private readonly ttlMs: number;

  constructor(options: { maxEntries?: number; ttlMs?: number } = {}) {
    this.maxEntries = Math.max(10, options.maxEntries ?? 120);
    this.ttlMs = Math.max(60_000, options.ttlMs ?? 2 * 60 * 60 * 1000); // 2 hours
  }

  private makeKey(remoteJid: string, stanzaId: string): string {
    return `${normalizeBaseJid(remoteJid)}:${String(stanzaId || '').trim()}`;
  }

  public rememberMessage(msg: any, now: number = Date.now()): boolean {
    const remoteJid = msg?.key?.remoteJid;
    const msgId = msg?.key?.id;
    if (!remoteJid || !msgId || !msg?.message) return false;

    const extracted = extractViewOnceMedia(msg.message, { requireViewOnceFlag: true });
    if (!extracted) return false;

    const cacheKey = this.makeKey(remoteJid, msgId);
    if (this.store.has(cacheKey)) {
      this.store.delete(cacheKey);
    }

    this.store.set(cacheKey, {
      key: {
        remoteJid: String(remoteJid),
        id: String(msgId),
        fromMe: Boolean(msg.key?.fromMe),
        ...(msg.key?.participant ? { participant: String(msg.key.participant) } : {}),
      },
      message: msg.message,
      messageTimestamp: msg.messageTimestamp,
      storedAt: now,
    });

    // Evict expired or oldest entries
    for (const [k, v] of this.store.entries()) {
      if (now - v.storedAt > this.ttlMs) {
        this.store.delete(k);
      }
    }
    while (this.store.size > this.maxEntries) {
      const oldestKey = this.store.keys().next().value;
      if (!oldestKey) break;
      this.store.delete(oldestKey);
    }

    return true;
  }

  public get(remoteJid: string, stanzaId: string, now: number = Date.now()): StoredViewOnceEntry | null {
    if (!remoteJid || !stanzaId) return null;
    const cacheKey = this.makeKey(remoteJid, stanzaId);
    const entry = this.store.get(cacheKey);
    if (!entry) return null;
    if (now - entry.storedAt > this.ttlMs) {
      this.store.delete(cacheKey);
      return null;
    }
    return entry;
  }

  public size(): number {
    return this.store.size;
  }
}

export const viewOnceMessageStore = new ViewOnceMessageStore();
