/**
 * Safe parser and extractor for WhatsApp Newsletter / w:mex payloads.
 *
 * WhatsApp's `w:mex` GraphQL / Newsletter endpoints occasionally return binary or
 * control-byte-prefixed buffers (e.g., `\x12:12036340...@newsletter...` or `Uint8Array`)
 * instead of plain JSON text. Calling `JSON.parse()` directly throws:
 *   `SyntaxError: Unexpected token ' ', " :12036340"... is not valid JSON`
 *
 * All helpers in this module are pure, deterministic, and never throw on malformed or
 * binary payloads.
 */

export interface SafeMexParseResult {
  data: any | null;
  rawText: string;
  isBinaryFallback: boolean;
  extractedJid?: string;
}

export interface RichNewsletterMetadata {
  id: string;
  jid: string;
  name: string;
  description: string;
  subscribers: number;
  invite: string;
  verified: boolean;
  created: number;
  role: string;
  pictureUrl: string;
  state: string;
}

const NEWSLETTER_JID_REGEX = /(120363\d{8,20}@newsletter|\d{14,22}@newsletter)/i;
const NEWSLETTER_JID_GLOBAL_REGEX = /(120363\d{8,20}@newsletter|\d{14,22}@newsletter)/gi;

/**
 * Decodes Buffer, Uint8Array, ArrayBuffer, or string content safely into UTF-8 text.
 */
export function decodeBinaryContentToUtf8(content: unknown): string {
  if (content === null || content === undefined) return '';
  if (typeof content === 'string') return content;
  if (Buffer.isBuffer(content)) {
    return content.toString('utf8');
  }
  if (content instanceof Uint8Array) {
    return Buffer.from(content.buffer, content.byteOffset, content.byteLength).toString('utf8');
  }
  if (content instanceof ArrayBuffer) {
    return Buffer.from(content).toString('utf8');
  }
  if (ArrayBuffer.isView(content)) {
    return Buffer.from(content.buffer, content.byteOffset, content.byteLength).toString('utf8');
  }
  return String(content);
}

/**
 * Extracts the first valid WhatsApp `@newsletter` JID from any raw text or binary buffer.
 */
export function extractNewsletterJidFromText(text: string | null | undefined): string | undefined {
  if (!text || typeof text !== 'string') return undefined;
  const match = text.match(NEWSLETTER_JID_REGEX);
  return match && match[1] ? match[1].toLowerCase() : undefined;
}

/**
 * Extracts all unique `@newsletter` JIDs found in a string or binary buffer.
 */
export function extractAllNewsletterJidsFromText(text: string | null | undefined): string[] {
  if (!text || typeof text !== 'string') return [];
  const matches = text.match(NEWSLETTER_JID_GLOBAL_REGEX);
  if (!matches) return [];
  const unique = new Set<string>();
  for (const m of matches) {
    unique.add(m.toLowerCase());
  }
  return Array.from(unique);
}

/**
 * Safely parses a WhatsApp `w:mex` result payload without throwing `SyntaxError`.
 *
 * Strategy:
 * 1. Decode Buffer / Uint8Array / string to UTF-8 text.
 * 2. Attempt direct `JSON.parse()` if the trimmed text starts with `{` or `[`.
 * 3. If prefixed/suffixed with binary framing bytes, try extracting the outermost `{...}` JSON slice.
 * 4. If the payload is binary protobuf (e.g., `\x12:12036340...@newsletter...`), never throw —
 *    return `isBinaryFallback: true` with `extractedJid` populated if present.
 */
export function parseMexPayloadSafely(content: unknown): SafeMexParseResult {
  const rawText = decodeBinaryContentToUtf8(content);
  const trimmed = rawText.trim();

  if (!trimmed) {
    return { data: null, rawText, isBinaryFallback: false };
  }

  // Fast path: standard JSON object/array
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed);
      return {
        data: parsed,
        rawText,
        isBinaryFallback: false,
        extractedJid: extractNewsletterJidFromText(rawText),
      };
    } catch {
      // Fall through to embedded JSON / binary extraction
    }
  }

  // Fallback 1: JSON object embedded inside leading/trailing binary frame bytes
  const firstBrace = rawText.indexOf('{');
  const lastBrace = rawText.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    const candidate = rawText.slice(firstBrace, lastBrace + 1);
    try {
      const parsed = JSON.parse(candidate);
      return {
        data: parsed,
        rawText,
        isBinaryFallback: false,
        extractedJid: extractNewsletterJidFromText(rawText),
      };
    } catch {
      // Not valid JSON slice; fall through to binary extraction
    }
  }

  // Fallback 2: Raw binary protobuf / non-JSON payload (e.g. `\x12:12036340...@newsletter`)
  const extractedJid = extractNewsletterJidFromText(rawText);
  return {
    data: null,
    rawText,
    isBinaryFallback: true,
    extractedJid,
  };
}

/**
 * Resolves a WhatsApp picture object or directPath into an HTTPS URL when possible.
 */
export function resolveNewsletterPictureUrl(rawPicture: any, rawPreview?: any): string {
  const candidates = [rawPicture, rawPreview];
  for (const item of candidates) {
    if (!item) continue;
    if (typeof item === 'string') {
      const s = item.trim();
      if (/^https?:\/\//i.test(s)) return s;
      if (s.startsWith('/')) return `https://pps.whatsapp.net${s}`;
    } else if (typeof item === 'object') {
      const url = item.url || item.fullUrl || item.preview;
      if (typeof url === 'string' && /^https?:\/\//i.test(url.trim())) {
        return url.trim();
      }
      const dp = item.direct_path || item.directPath;
      if (typeof dp === 'string' && dp.trim()) {
        return dp.startsWith('http') ? dp.trim() : `https://pps.whatsapp.net${dp.startsWith('/') ? '' : '/'}${dp.trim()}`;
      }
    }
  }
  return '';
}

/**
 * Extracts normalized, rich newsletter metadata from any Baileys v7 / MEX / XML / binary payload.
 */
export function extractRichNewsletterMeta(
  payload: any,
  fallbackInviteCode?: string | null,
  fallbackJid?: string | null
): RichNewsletterMetadata | null {
  if (!payload && !fallbackJid) return null;

  // Handle raw Buffer / Uint8Array / string inputs directly
  if (typeof payload === 'string' || Buffer.isBuffer(payload) || payload instanceof Uint8Array) {
    const parsed = parseMexPayloadSafely(payload);
    if (parsed.data) {
      return extractRichNewsletterMeta(parsed.data, fallbackInviteCode, fallbackJid);
    }
    const jid = parsed.extractedJid || (fallbackJid && fallbackJid.endsWith('@newsletter') ? fallbackJid.toLowerCase() : '');
    if (!jid) return null;
    return {
      id: jid,
      jid,
      name: '',
      description: '',
      subscribers: 0,
      invite: String(fallbackInviteCode || '').trim(),
      verified: false,
      created: 0,
      role: '',
      pictureUrl: '',
      state: 'ACTIVE',
    };
  }

  // Walk nested objects to locate the richest newsletter node
  let bestNode: any = null;
  let bestScore = -1;
  let fallbackDiscoveredJid = '';

  const walk = (node: any, depth: number) => {
    if (!node || depth > 10) return;
    if (typeof node === 'string') {
      if (!fallbackDiscoveredJid) {
        fallbackDiscoveredJid = extractNewsletterJidFromText(node) || '';
      }
      return;
    }
    if (Buffer.isBuffer(node) || node instanceof Uint8Array) {
      if (!fallbackDiscoveredJid) {
        fallbackDiscoveredJid = extractNewsletterJidFromText(decodeBinaryContentToUtf8(node)) || '';
      }
      return;
    }
    if (Array.isArray(node)) {
      for (const item of node) walk(item, depth + 1);
      return;
    }
    if (typeof node !== 'object') return;

    const rawId = node.id || node.jid || node.newsletter_id || node.attrs?.jid || node.attrs?.id;
    const candidateJid =
      typeof rawId === 'string' && rawId.toLowerCase().endsWith('@newsletter')
        ? rawId.trim().toLowerCase()
        : '';

    const tm = node.thread_metadata || node.metadata || node;
    const hasName = Boolean(tm?.name?.text || (typeof tm?.name === 'string' && tm.name.trim()));
    const hasDesc = Boolean(tm?.description?.text || (typeof tm?.description === 'string' && tm.description.trim()));
    const hasSubs =
      tm?.subscribers_count !== undefined ||
      node.subscribers !== undefined ||
      node.subscriberCount !== undefined;
    const hasInvite = Boolean(tm?.invite || node.invite);

    if (candidateJid) {
      if (!fallbackDiscoveredJid) fallbackDiscoveredJid = candidateJid;
      const score =
        10 +
        (hasName ? 4 : 0) +
        (hasDesc ? 2 : 0) +
        (hasSubs ? 3 : 0) +
        (hasInvite ? 2 : 0) +
        (node.thread_metadata ? 3 : 0);
      if (score > bestScore) {
        bestScore = score;
        bestNode = node;
      }
    }

    for (const val of Object.values(node)) {
      if (val && (typeof val === 'object' || typeof val === 'string')) {
        walk(val, depth + 1);
      }
    }
  };

  walk(payload, 0);

  const target = bestNode || (payload && typeof payload === 'object' ? payload : {});
  const tm = target.thread_metadata || target.metadata || target;
  const rawId = target.id || target.jid || target.newsletter_id || target.attrs?.jid || target.attrs?.id || fallbackDiscoveredJid || fallbackJid || '';
  const finalJid =
    typeof rawId === 'string' && rawId.toLowerCase().endsWith('@newsletter')
      ? rawId.trim().toLowerCase()
      : extractNewsletterJidFromText(String(rawId)) || '';

  if (!finalJid) return null;

  const rawSubs = tm?.subscribers_count ?? target.subscribers ?? target.subscriberCount ?? 0;
  const parsedSubs = Number(rawSubs);
  const rawCreated = tm?.creation_time ?? target.creation_time ?? target.creationTime ?? target.created ?? 0;
  const parsedCreated = Number(rawCreated);
  const verificationRaw = String(tm?.verification || target.verification || '').toUpperCase();

  return {
    id: finalJid,
    jid: finalJid,
    name: String(
      tm?.name?.text ||
        (typeof tm?.name === 'string' ? tm.name : '') ||
        target.name?.text ||
        (typeof target.name === 'string' ? target.name : '') ||
        ''
    ).trim(),
    description: String(
      tm?.description?.text ||
        (typeof tm?.description === 'string' ? tm.description : '') ||
        target.description?.text ||
        (typeof target.description === 'string' ? target.description : '') ||
        ''
    ).trim(),
    subscribers: Number.isFinite(parsedSubs) && parsedSubs >= 0 ? parsedSubs : 0,
    invite: String(tm?.invite || target.invite || target.attrs?.invite || fallbackInviteCode || '').trim(),
    verified: verificationRaw === 'VERIFIED' || Boolean(target.verified),
    created: Number.isFinite(parsedCreated) && parsedCreated > 0 ? parsedCreated : 0,
    role: String(target.viewer_metadata?.role || target.role || '').trim(),
    pictureUrl: resolveNewsletterPictureUrl(tm?.picture || target.picture || target.image, tm?.preview || target.preview),
    state: String(target.state?.type || target.state || 'ACTIVE').trim(),
  };
}

/**
 * Checks whether a newsletter follow error is benign (already following, conflict,
 * or Baileys JSON.parse failure on a binary WhatsApp result stanza containing a newsletter JID).
 */
export function isBenignNewsletterFollowError(err: unknown): boolean {
  const errObj = err as any;
  const msg = `${errObj?.message || ''} ${errObj?.data || ''} ${errObj?.output?.statusCode || ''}`.toLowerCase();
  if (
    msg.includes('already') ||
    msg.includes('409') ||
    msg.includes('conflict') ||
    msg.includes('subscribed')
  ) {
    return true;
  }
  // WhatsApp returned a binary `<result>` containing the newsletter JID (e.g. `:12036340...`)
  // and unpatched Baileys `executeWMexQuery` threw `SyntaxError: Unexpected token ... is not valid JSON`
  if (
    (msg.includes('is not valid json') || msg.includes('unexpected token')) &&
    (msg.includes('120363') || msg.includes('newsletter'))
  ) {
    return true;
  }
  return false;
}
