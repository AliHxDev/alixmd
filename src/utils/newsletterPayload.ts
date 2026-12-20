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
const ESCAPED_NEWSLETTER_JID_REGEX = /(120363\d{8,20}|\d{14,22})(?:\\u0040|&#0*64;|&#x0*40;|%40)newsletter/i;
const NUMERIC_NEWSLETTER_ID_REGEX = /"(?:newsletter_?id|channel_?id)"\s*:\s*"?(120363\d{8,20})"?/i;

/**
 * Normalizes a WhatsApp channel invite code from either a bare code, a full URL
 * (`https://www.whatsapp.com/channel/0029Vb.../123?utm=...`), or a raw invite token.
 */
export function normalizeChannelInviteCode(raw?: string | null): string {
  const cleaned = String(raw || '').trim();
  if (!cleaned) return '';
  if (/@newsletter$/i.test(cleaned)) return '';
  const urlMatch = cleaned.match(/whatsapp\.com\/channel\/([a-zA-Z0-9_-]+)/i);
  if (urlMatch?.[1]) {
    return urlMatch[1].trim();
  }
  const stripped = cleaned.split('?')[0].split('#')[0].replace(/\/+$/, '').trim();
  const pathPart = stripped.includes('/') ? stripped.split('/').pop() || '' : stripped;
  return /^[a-zA-Z0-9_-]{6,64}$/.test(pathPart) && !/^\d{12,}$/.test(pathPart) ? pathPart : '';
}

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
 * Extracts the first valid WhatsApp `@newsletter` JID from any raw text, HTML, escaped JSON, or binary buffer.
 */
export function extractNewsletterJidFromText(text: string | null | undefined): string | undefined {
  if (!text || typeof text !== 'string') return undefined;
  const match = text.match(NEWSLETTER_JID_REGEX);
  if (match && match[1]) return match[1].toLowerCase();
  const escapedMatch = text.match(ESCAPED_NEWSLETTER_JID_REGEX);
  if (escapedMatch && escapedMatch[1]) return `${escapedMatch[1]}@newsletter`.toLowerCase();
  const numericMatch = text.match(NUMERIC_NEWSLETTER_ID_REGEX);
  if (numericMatch && numericMatch[1]) return `${numericMatch[1]}@newsletter`.toLowerCase();
  return undefined;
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

import { extractNewsletterFromMexPayload } from '../bot/autoTiktok';

export const GENERIC_CHANNEL_LABELS = new Set([
  'official whatsapp channel',
  'whatsapp channel',
  'official channel',
  'whatsapp',
  'whatsapp.com',
  'channel',
  'join whatsapp channel',
  'whatsapp messenger',
]);

export function isGenericChannelLabel(label?: string | null): boolean {
  const normalized = String(label || '').trim().toLowerCase();
  return !normalized || GENERIC_CHANNEL_LABELS.has(normalized);
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : _m;
    })
    .replace(/&#(\d+);/g, (_m, dec) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : _m;
    });
}

function normalizeExtractedWebChannelTitle(raw: string): string | undefined {
  let cleaned = decodeHtmlEntities(String(raw || ''))
    .replace(/\s+/g, ' ')
    .trim();
  cleaned = cleaned
    .replace(/\s*[-|•]\s*WhatsApp(?:\s+Channel)?$/i, '')
    .replace(/\s+on\s+WhatsApp$/i, '')
    .trim();
  if (!cleaned || isGenericChannelLabel(cleaned) || /^https?:\/\//i.test(cleaned)) {
    return undefined;
  }
  return cleaned;
}

/**
 * Extracts a channel display title from public WhatsApp channel HTML (`og:title` / `<title>`),
 * stripping branding suffixes and ignoring generic placeholders like `"WhatsApp"`.
 */
export function extractNewsletterWebPreviewTitle(html: string | null | undefined): string | undefined {
  if (!html || typeof html !== 'string') return undefined;

  const metaPatterns = [
    /<meta[^>]+(?:property|name)=["'](?:og:title|twitter:title)["'][^>]+content=["']([^"']+)["'][^>]*>/i,
    /<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["'](?:og:title|twitter:title)["'][^>]*>/i,
  ];
  for (const rx of metaPatterns) {
    const match = html.match(rx);
    if (match?.[1]) {
      const cleaned = normalizeExtractedWebChannelTitle(match[1]);
      if (cleaned) return cleaned;
    }
  }

  const titleMatch = html.match(/<title[^>]*>([^<]+)<\/title>/i);
  if (titleMatch?.[1]) {
    const cleaned = normalizeExtractedWebChannelTitle(titleMatch[1]);
    if (cleaned) return cleaned;
  }

  return undefined;
}

/**
 * Scans public WhatsApp channel preview HTML for an embedded `@newsletter` JID if present.
 */
export function extractNewsletterJidFromWebHtml(html: string | null | undefined): string | undefined {
  return extractNewsletterJidFromText(html);
}

export interface ChannelWebHint {
  name?: string;
  jid?: string;
}

/**
 * Best-effort HTTP fetch of `https://whatsapp.com/channel/<code>` to discover the real channel
 * display title (`og:title`) and/or embedded `@newsletter` JID when WhatsApp only exposes a generic
 * placeholder label locally. Never throws.
 */
export async function fetchChannelInviteWebHint(
  inviteCode: string,
  timeoutMs: number = 3500
): Promise<ChannelWebHint | null> {
  const cleanCode = normalizeChannelInviteCode(inviteCode) || String(inviteCode || '').trim();
  if (!cleanCode || typeof fetch !== 'function') return null;

  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), Math.max(800, timeoutMs)) : null;
  if (timer && typeof (timer as any).unref === 'function') (timer as any).unref();

  try {
    const res = await fetch(`https://whatsapp.com/channel/${encodeURIComponent(cleanCode)}`, {
      method: 'GET',
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
      },
      signal: controller?.signal,
    });
    if (!res.ok) return null;
    const html = await res.text();
    if (!html) return null;
    const name = extractNewsletterWebPreviewTitle(html);
    const jid = extractNewsletterJidFromWebHtml(html);
    if (!name && !jid) return null;
    return { name, jid };
  } catch {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function withRaceTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout')), Math.max(250, timeoutMs));
    if (typeof (timer as any).unref === 'function') (timer as any).unref();
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

async function raceFirstResolvedChannel(
  promises: Array<Promise<{ jid: string; name?: string } | null>>
): Promise<{ jid: string; name?: string } | null> {
  if (promises.length === 0) return null;
  return new Promise((resolve) => {
    let settled = false;
    let remaining = promises.length;
    let fallback: { jid: string; name?: string } | null = null;

    const finish = (val: { jid: string; name?: string } | null) => {
      if (settled) return;
      settled = true;
      resolve(val);
    };

    for (const p of promises) {
      Promise.resolve(p)
        .then((val) => {
          if (settled) return;
          if (val?.jid && val.name) {
            finish(val);
            return;
          }
          if (!fallback && val?.jid) {
            fallback = val;
          }
        })
        .catch(() => {})
        .finally(() => {
          remaining -= 1;
          if (!settled && remaining <= 0) {
            finish(fallback);
          }
        });
    }
  });
}

export const NEWSLETTER_METADATA_MEX_QUERY_IDS = [
  '6563316087068696',
  '6620195908089573',
  '29204558215804877',
] as const;

export const NEWSLETTER_SUBSCRIBED_MEX_QUERY_IDS = [
  '6388546374527196',
  '25216068121319194',
  '10051610751535867',
] as const;

export interface ResolveChannelInviteMultiStrategyOptions {
  expectedNames?: Array<string | null | undefined>;
  timeoutMs?: number;
  webHintFetcher?: (inviteCode: string, timeoutMs: number) => Promise<ChannelWebHint | null>;
}

/**
 * Resolves a WhatsApp Channel invite code (`0029Vb...`) into its `@newsletter` JID using parallel
 * Baileys + w:mex (both standard and `view_role: 'GUEST'`) + XML IQ queries, enriched by public
 * web preview title discovery for accurate `xwa2_newsletter_subscribed` fallback matching.
 */
export async function resolveChannelInviteMultiStrategyWithSocket(
  activeSock: any,
  inviteCode: string,
  options: ResolveChannelInviteMultiStrategyOptions = {}
): Promise<{ jid: string; name?: string } | null> {
  const rawInput = String(inviteCode || '').trim();
  if (!rawInput || !activeSock) return null;
  if (/@newsletter$/i.test(rawInput) && /^\d{12,}@newsletter$/i.test(rawInput)) {
    return { jid: rawInput.toLowerCase() };
  }
  const cleanCode = normalizeChannelInviteCode(rawInput) || rawInput;
  if (!cleanCode) return null;

  const requestedTimeout = Math.max(1500, Number(options.timeoutMs || 5000));
  const rateLimited = Boolean(
    typeof activeSock?.__alixIsRateLimited === 'function' && activeSock.__alixIsRateLimited()
  );
  const effectiveTimeoutMs = rateLimited ? Math.max(requestedTimeout, 9500) : requestedTimeout;

  const baseNames = (options.expectedNames || [])
    .map((n) => String(n || '').trim())
    .filter((n) => Boolean(n) && !isGenericChannelLabel(n));

  const webHintPromise: Promise<ChannelWebHint | null> = (
    options.webHintFetcher
      ? options.webHintFetcher(cleanCode, Math.min(effectiveTimeoutMs, 3500))
      : fetchChannelInviteWebHint(cleanCode, Math.min(effectiveTimeoutMs, 3500))
  ).catch(() => null);

  const runMexQuery = async (queryId: string, variables: Record<string, any>, opTimeoutMs: number): Promise<any> => {
    if (typeof activeSock?.query !== 'function') return null;
    const msgTag =
      typeof activeSock.generateMessageTag === 'function'
        ? activeSock.generateMessageTag()
        : `mex_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const iq = await withRaceTimeout(
      activeSock.query({
        tag: 'iq',
        attrs: {
          id: msgTag,
          type: 'get',
          to: 's.whatsapp.net',
          xmlns: 'w:mex',
        },
        content: [
          {
            tag: 'query',
            attrs: { query_id: queryId },
            content: Buffer.from(JSON.stringify({ variables }), 'utf-8'),
          },
        ],
      }),
      opTimeoutMs
    );
    const children = Array.isArray((iq as any)?.content) ? (iq as any).content : [];
    const resultNode = children.find((c: any) => c?.tag === 'result');
    if (resultNode?.content) {
      const safeParsed = parseMexPayloadSafely(resultNode.content);
      if (safeParsed.data) {
        return safeParsed.data;
      }
      return {
        id: safeParsed.extractedJid,
        jid: safeParsed.extractedJid,
        __rawText: safeParsed.rawText,
        __binaryResult: safeParsed.isBinaryFallback,
        iq,
      };
    }
    return iq;
  };

  // Phase 1a: Try Baileys built-in newsletterMetadata('invite', cleanCode) first (single lightweight IQ, zero burst 429)
  const primaryBudget = Math.max(effectiveTimeoutMs, rateLimited ? 9500 : 4500);
  if (typeof activeSock?.newsletterMetadata === 'function') {
    const primaryRes = await withRaceTimeout(
      activeSock.newsletterMetadata('invite', cleanCode),
      primaryBudget
    )
      .then((meta) => extractNewsletterFromMexPayload(meta, cleanCode, baseNames))
      .catch(() => null);
    if (primaryRes?.jid) {
      if (!primaryRes.name) {
        const webHint = await webHintPromise;
        if (webHint?.name) {
          return { jid: primaryRes.jid, name: webHint.name };
        }
      }
      return primaryRes;
    }
  }

  // Phase 1b: Race rotated MEX query IDs (standard + view_role: 'GUEST') and XML IQ fallback
  const stillRateLimited = Boolean(
    typeof activeSock?.__alixIsRateLimited === 'function' && activeSock.__alixIsRateLimited()
  );
  const phase1bBudget = Math.max(effectiveTimeoutMs, stillRateLimited ? 10500 : 6500);
  const phase1bTasks: Array<Promise<{ jid: string; name?: string } | null>> = [];

  if (typeof activeSock?.query === 'function') {
    for (const qid of NEWSLETTER_METADATA_MEX_QUERY_IDS) {
      phase1bTasks.push(
        runMexQuery(
          qid,
          {
            input: { key: cleanCode, type: 'INVITE' },
            fetch_creation_time: true,
            fetch_full_image: false,
            fetch_viewer_metadata: true,
          },
          phase1bBudget
        )
          .then((parsed) => extractNewsletterFromMexPayload(parsed, cleanCode, baseNames))
          .catch(() => null)
      );
      phase1bTasks.push(
        runMexQuery(
          qid,
          {
            input: { key: cleanCode, type: 'INVITE', view_role: 'GUEST' },
            fetch_creation_time: true,
            fetch_full_image: false,
            fetch_viewer_metadata: false,
          },
          phase1bBudget
        )
          .then((parsed) => extractNewsletterFromMexPayload(parsed, cleanCode, baseNames))
          .catch(() => null)
      );
    }

    // Classic XML newsletter invite IQ fallback (in parallel with MEX)
    const xmlTag =
      typeof activeSock.generateMessageTag === 'function'
        ? activeSock.generateMessageTag()
        : `nl_${Date.now()}`;
    phase1bTasks.push(
      withRaceTimeout(
        activeSock.query({
          tag: 'iq',
          attrs: {
            id: xmlTag,
            type: 'get',
            to: 's.whatsapp.net',
            xmlns: 'newsletter',
          },
          content: [{ tag: 'query', attrs: { type: 'invite', key: cleanCode } }],
        }),
        Math.min(phase1bBudget, 6000)
      )
        .then((iq) => extractNewsletterFromMexPayload(iq, cleanCode, baseNames))
        .catch(() => null)
    );
  }

  const phase1Winner = await raceFirstResolvedChannel(phase1bTasks);
  if (phase1Winner?.jid) {
    if (!phase1Winner.name) {
      const webHint = await webHintPromise;
      if (webHint?.name) {
        return { jid: phase1Winner.jid, name: webHint.name };
      }
    }
    return phase1Winner;
  }

  // Wait briefly for public web preview hint so Phase 2 has real channel title (e.g. "Ali Gillani")
  const webHint = await webHintPromise;
  if (webHint?.jid) {
    return { jid: webHint.jid, name: webHint.name };
  }

  const enrichedNames = Array.from(
    new Set(
      [webHint?.name, ...baseNames]
        .map((n) => String(n || '').trim())
        .filter((n) => Boolean(n) && !isGenericChannelLabel(n))
    )
  );

  // Phase 2: Race xwa2_newsletter_subscribed across query IDs IN PARALLEL (strict invite/name match required!)
  if (typeof activeSock?.query === 'function') {
    const phase2RateLimited = Boolean(
      typeof activeSock?.__alixIsRateLimited === 'function' && activeSock.__alixIsRateLimited()
    );
    const phase2Budget = Math.max(effectiveTimeoutMs, phase2RateLimited ? 9500 : 5000);
    const subscribedTasks = NEWSLETTER_SUBSCRIBED_MEX_QUERY_IDS.map((qid) =>
      runMexQuery(qid, {}, phase2Budget)
        .then((parsed) =>
          extractNewsletterFromMexPayload(parsed, cleanCode, enrichedNames, { requireMatch: true })
        )
        .catch(() => null)
    );
    const phase2Winner = await raceFirstResolvedChannel(subscribedTasks);
    if (phase2Winner?.jid) {
      return {
        jid: phase2Winner.jid,
        name: phase2Winner.name || webHint?.name,
      };
    }
  }

  return null;
}

