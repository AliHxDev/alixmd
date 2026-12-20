/**
 * Channel Auto-React & Multi-Emoji Booster Engine
 * =================================================
 * Powers:
 *  - .autochreact  -> Automatic 24/7 custom-emoji reactions on every new post in configured WhatsApp Channels
 *  - .chreactboost -> Instant multi-session multi-emoji boost on any channel post (link, latest post, or forwarded reply)
 *
 * Pure logic + socket-agnostic execution helpers so everything is 100% unit-testable.
 */

export const CHANNEL_AUTO_REACT_SETTING_KEY = 'channel_auto_react_config_v1';
export const DEFAULT_BOOST_EMOJIS = ['🔥', '❤️', '👑', '⚡'] as const;
export const MAX_CHANNEL_RULES = 40;
export const MAX_EMOJIS_PER_RULE = 16;

export interface ChannelAutoReactRule {
  jid: string;
  name: string;
  inviteCode: string;
  emojis: string[];
  enabled: boolean;
  allSessions: boolean;
  totalReactions: number;
  lastBoostAt: number;
  addedAt: number;
  baselineServerId?: number;
}

export interface ChannelAutoReactConfig {
  enabled: boolean;
  allSessions: boolean;
  defaultEmojis: string[];
  channels: ChannelAutoReactRule[];
}

export interface LiveBoostSession {
  number: string;
  sock: any;
}

export interface BoostPostResult {
  jid: string;
  serverId: string;
  totalSessions: number;
  reactedCount: number;
  emojiBreakdown: Record<string, number>;
  errors: Array<{ session: string; error: string }>;
}

const NEWSLETTER_JID_RE = /^(?:120363\d{8,20}|\d{14,22})@newsletter$/i;

/**
 * Splits packed or spaced/comma-separated emoji input (e.g. "🔥❤️👑⚡" or "🔥, ❤️ 👑 ⚡")
 * into a clean, deduplicated array of valid emoji graphemes.
 */
export function parseEmojiList(raw: string | string[] | null | undefined): string[] {
  const input = Array.isArray(raw) ? raw.join(' ') : String(raw || '');
  const trimmed = input.trim();
  if (!trimmed) return [];

  const cleaned = trimmed.replace(/[\s,|/]+/g, '');
  if (!cleaned) return [];

  let graphemes: string[] = [];
  if (typeof Intl !== 'undefined' && typeof (Intl as any).Segmenter === 'function') {
    const seg = new (Intl as any).Segmenter('en', { granularity: 'grapheme' });
    for (const part of seg.segment(cleaned)) {
      if (part?.segment) graphemes.push(part.segment);
    }
  } else {
    graphemes = Array.from(cleaned);
  }

  const out: string[] = [];
  const seen = new Set<string>();
  for (const g of graphemes) {
    const token = String(g || '').trim();
    if (!token) continue;
    // Must contain an Extended_Pictographic / Emoji code point (never plain ASCII letters/digits/symbols)
    if (!/\p{Extended_Pictographic}/u.test(token)) continue;
    if (seen.has(token)) continue;
    seen.add(token);
    out.push(token);
    if (out.length >= MAX_EMOJIS_PER_RULE) break;
  }
  return out;
}

export function normalizeNewsletterJidStrict(raw: string | null | undefined): string {
  const clean = String(raw || '').trim().toLowerCase();
  if (!clean) return '';
  if (NEWSLETTER_JID_RE.test(clean)) return clean;
  const m = clean.match(/(120363\d{8,20}@newsletter|\d{14,22}@newsletter)/i);
  return m ? m[1].toLowerCase() : '';
}

export function createDefaultChannelAutoReactConfig(): ChannelAutoReactConfig {
  return {
    enabled: false,
    allSessions: true,
    defaultEmojis: [...DEFAULT_BOOST_EMOJIS],
    channels: [],
  };
}

export function normalizeChannelAutoReactConfig(raw: unknown): ChannelAutoReactConfig {
  const base = createDefaultChannelAutoReactConfig();
  if (!raw) return base;

  let obj: any = raw;
  if (typeof raw === 'string') {
    try {
      obj = JSON.parse(raw);
    } catch {
      return base;
    }
  }
  if (!obj || typeof obj !== 'object') return base;

  const parsedDefaults = parseEmojiList(obj.defaultEmojis);
  const defaultEmojis = parsedDefaults.length > 0 ? parsedDefaults : [...DEFAULT_BOOST_EMOJIS];

  const channels: ChannelAutoReactRule[] = [];
  const seenJids = new Set<string>();
  if (Array.isArray(obj.channels)) {
    for (const item of obj.channels) {
      if (!item || typeof item !== 'object') continue;
      const jid = normalizeNewsletterJidStrict(item.jid);
      if (!jid || seenJids.has(jid)) continue;
      seenJids.add(jid);
      const emojis = parseEmojiList(item.emojis);
      channels.push({
        jid,
        name: String(item.name || '').trim().slice(0, 120) || 'WhatsApp Channel',
        inviteCode: String(item.inviteCode || '').trim().slice(0, 80),
        emojis: emojis.length > 0 ? emojis : [...defaultEmojis],
        enabled: item.enabled !== false,
        allSessions: item.allSessions !== false,
        totalReactions: Number.isFinite(Number(item.totalReactions)) ? Math.max(0, Math.floor(Number(item.totalReactions))) : 0,
        lastBoostAt: Number.isFinite(Number(item.lastBoostAt)) ? Math.max(0, Math.floor(Number(item.lastBoostAt))) : 0,
        addedAt: Number.isFinite(Number(item.addedAt)) && Number(item.addedAt) > 0 ? Math.floor(Number(item.addedAt)) : Date.now(),
        ...(Number.isFinite(Number(item.baselineServerId)) && Number(item.baselineServerId) >= 0
          ? { baselineServerId: Math.floor(Number(item.baselineServerId)) }
          : {}),
      });
      if (channels.length >= MAX_CHANNEL_RULES) break;
    }
  }

  return {
    enabled: Boolean(obj.enabled),
    allSessions: obj.allSessions !== false,
    defaultEmojis,
    channels,
  };
}

export function upsertChannelAutoReactRule(
  config: ChannelAutoReactConfig,
  input: {
    jid: string;
    name?: string;
    inviteCode?: string;
    emojis?: string[];
    enabled?: boolean;
    allSessions?: boolean;
    baselineServerId?: number;
  }
): { config: ChannelAutoReactConfig; rule: ChannelAutoReactRule; isNew: boolean } {
  const jid = normalizeNewsletterJidStrict(input.jid);
  if (!jid) {
    throw new Error('Invalid @newsletter JID.');
  }

  const next = normalizeChannelAutoReactConfig(config);
  const existingIdx = next.channels.findIndex((c) => c.jid === jid);
  const parsedEmojis = input.emojis && input.emojis.length > 0 ? parseEmojiList(input.emojis) : [];
  const validBaseline =
    typeof input.baselineServerId === 'number' && Number.isFinite(input.baselineServerId) && input.baselineServerId >= 0
      ? Math.floor(input.baselineServerId)
      : undefined;

  if (existingIdx >= 0) {
    const prev = next.channels[existingIdx];
    const updated: ChannelAutoReactRule = {
      ...prev,
      name: String(input.name || '').trim() || prev.name || 'WhatsApp Channel',
      inviteCode: String(input.inviteCode || '').trim() || prev.inviteCode,
      emojis: parsedEmojis.length > 0 ? parsedEmojis : prev.emojis,
      enabled: typeof input.enabled === 'boolean' ? input.enabled : true,
      allSessions: typeof input.allSessions === 'boolean' ? input.allSessions : prev.allSessions,
      addedAt: Date.now(),
      ...(validBaseline !== undefined ? { baselineServerId: validBaseline } : {}),
    };
    next.channels[existingIdx] = updated;
    next.enabled = true;
    return { config: next, rule: updated, isNew: false };
  }

  if (next.channels.length >= MAX_CHANNEL_RULES) {
    throw new Error(`Maximum ${MAX_CHANNEL_RULES} auto-react channels reached. Remove one first.`);
  }

  const rule: ChannelAutoReactRule = {
    jid,
    name: String(input.name || '').trim() || 'WhatsApp Channel',
    inviteCode: String(input.inviteCode || '').trim(),
    emojis: parsedEmojis.length > 0 ? parsedEmojis : [...next.defaultEmojis],
    enabled: input.enabled !== false,
    allSessions: input.allSessions !== false,
    totalReactions: 0,
    lastBoostAt: 0,
    addedAt: Date.now(),
    ...(validBaseline !== undefined ? { baselineServerId: validBaseline } : {}),
  };
  next.channels.push(rule);
  next.enabled = true;
  return { config: next, rule, isNew: true };
}

export function removeChannelAutoReactRule(
  config: ChannelAutoReactConfig,
  jidOrIndex: string | number
): { config: ChannelAutoReactConfig; removed: ChannelAutoReactRule | null } {
  const next = normalizeChannelAutoReactConfig(config);
  let idx = -1;

  if (typeof jidOrIndex === 'number' || /^\d{1,3}$/.test(String(jidOrIndex || '').trim())) {
    const oneBased = Number(jidOrIndex);
    if (Number.isInteger(oneBased) && oneBased >= 1 && oneBased <= next.channels.length) {
      idx = oneBased - 1;
    }
  }
  if (idx === -1) {
    const needle = String(jidOrIndex || '').trim().toLowerCase();
    const normJid = normalizeNewsletterJidStrict(needle);
    idx = next.channels.findIndex(
      (c) =>
        (normJid && c.jid === normJid) ||
        (c.inviteCode && c.inviteCode.toLowerCase() === needle) ||
        c.name.toLowerCase() === needle
    );
  }

  if (idx === -1) {
    return { config: next, removed: null };
  }
  const [removed] = next.channels.splice(idx, 1);
  return { config: next, removed };
}

export function findMatchingAutoReactRule(
  config: ChannelAutoReactConfig,
  jid: string | null | undefined
): ChannelAutoReactRule | null {
  if (!config?.enabled) return null;
  const norm = normalizeNewsletterJidStrict(jid);
  if (!norm) return null;
  const hit = config.channels.find((c) => c.jid === norm && c.enabled !== false);
  return hit || null;
}

/**
 * Extracts `{ jid, serverId }` from an incoming `@newsletter` Baileys message.
 * Returns `null` for reactions, revokes, protocol notices, or messages without a numeric post server_id
 * so auto-react NEVER reacts to a reaction or deletion event.
 */
export function extractNewsletterPostInfo(msg: any): { jid: string; serverId: string } | null {
  if (!msg || typeof msg !== 'object') return null;
  const remoteJid = normalizeNewsletterJidStrict(msg.key?.remoteJid);
  if (!remoteJid) return null;

  const rawContent = msg.message || {};
  const content =
    rawContent.ephemeralMessage?.message ||
    rawContent.viewOnceMessage?.message ||
    rawContent.viewOnceMessageV2?.message ||
    rawContent.viewOnceMessageV2Extension?.message ||
    rawContent;
  // Skip reactions, protocol deletes/edits, and empty stub notices
  if (content.reactionMessage || content.encReactionMessage) return null;
  if (content.protocolMessage && !content.conversation && !content.extendedTextMessage && !content.imageMessage && !content.videoMessage) {
    return null;
  }

  // Baileys 7.x sets `key.server_id` on decoded newsletter stanzas and `key.id` on plaintext newsletter updates
  const rawServerId =
    msg.key?.server_id ??
    msg.key?.serverId ??
    msg.key?.serverMessageId ??
    msg.server_id ??
    msg.serverId ??
    msg.serverMessageId ??
    (/^\d{1,12}$/.test(String(msg.key?.id || '').trim()) ? msg.key.id : '');

  const serverId = String(rawServerId || '').trim();
  if (!serverId || !/^\d{1,12}$/.test(serverId)) return null;

  return { jid: remoteJid, serverId };
}

/**
 * Picks an emoji cleanly across the custom emoji pool so:
 * - Multiple sessions distribute reactions evenly across all chosen emojis (🔥, ❤️, 👑, ⚡, ...)
 * - A single session rotates through emojis naturally across sequential posts using `postSeed`
 */
export function pickDistributedEmoji(
  emojis: string[],
  sessionIndex: number,
  postSeed: string | number = 0
): string {
  const pool = emojis && emojis.length > 0 ? emojis : [...DEFAULT_BOOST_EMOJIS];
  const seedStr = String(postSeed || '0');
  let hash = 0;
  for (let i = 0; i < seedStr.length; i++) {
    hash = (hash * 31 + seedStr.charCodeAt(i)) >>> 0;
  }
  const idx = (hash + Math.max(0, sessionIndex)) % pool.length;
  return pool[idx] || DEFAULT_BOOST_EMOJIS[0];
}

function isBenignFollowErr(err: unknown): boolean {
  const msg = String((err as any)?.message || err || '');
  return /409|already|following|Unexpected token|not valid JSON/i.test(msg);
}

function withBoostTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  if (!Number.isFinite(ms) || ms <= 0) return promise;
  let timer: NodeJS.Timeout | null = null;
  return Promise.race([
    promise,
    new Promise<T>((_, reject) => {
      timer = setTimeout(() => reject(new Error(label)), ms);
    }),
  ]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

function isFatalOrTimeoutReactErr(err: any): boolean {
  const msg = String(err?.message || err || '');
  return /timeout|timed out|connection closed|not connected|socket closed|stream errored|logged out|disconnect|401|403|404|429|rate.?limit/i.test(
    msg
  );
}

/**
 * Fires multi-session, multi-emoji reactions on a WhatsApp Channel post with bounded concurrency,
 * per-socket timeout protection, and an overall deadline budget so no hung session or large cluster
 * can stall delivery or trigger command timeouts.
 * Automatically retries once after `newsletterFollow(jid)` if a session wasn't subscribed yet.
 */
export async function boostChannelPostAcrossSessions(params: {
  jid: string;
  serverId: string;
  inviteCode?: string;
  emojis?: string[];
  sessions: LiveBoostSession[];
  sessionOffset?: number;
  minDelayMs?: number;
  maxDelayMs?: number;
  autoFollowOnRetry?: boolean;
  concurrency?: number;
  opTimeoutMs?: number;
  totalTimeoutMs?: number;
}): Promise<BoostPostResult> {
  const jid = normalizeNewsletterJidStrict(params.jid);
  const serverId = String(params.serverId || '').trim();
  const inviteCode = String(params.inviteCode || '').trim();
  const pool = parseEmojiList(params.emojis);
  const effectiveEmojis = pool.length > 0 ? pool : [...DEFAULT_BOOST_EMOJIS];
  const sessionOffset = Math.max(0, Math.floor(Number(params.sessionOffset || 0)));
  const minDelayMs = Math.max(0, Number(params.minDelayMs ?? 80));
  const maxDelayMs = Math.max(minDelayMs, Number(params.maxDelayMs ?? 220));
  const autoFollow = params.autoFollowOnRetry !== false;
  const opTimeoutMs = Math.max(400, Number(params.opTimeoutMs ?? 4500));
  const totalTimeoutMs =
    Number.isFinite(Number(params.totalTimeoutMs)) && Number(params.totalTimeoutMs) > 0
      ? Math.max(500, Number(params.totalTimeoutMs))
      : 0;
  const deadlineAt = totalTimeoutMs > 0 ? Date.now() + totalTimeoutMs : 0;
  const getRemainingMs = () => (deadlineAt > 0 ? deadlineAt - Date.now() : Number.POSITIVE_INFINITY);

  // Deduplicate live sessions by normalized phone number / socket object
  const uniqueSessions: LiveBoostSession[] = [];
  const seenNumbers = new Set<string>();
  const seenSocks = new Set<any>();
  for (const s of params.sessions || []) {
    if (!s?.sock || typeof s.sock.newsletterReactMessage !== 'function') continue;
    const cleanNum = String(s.number || '').replace(/\D/g, '');
    if (cleanNum && seenNumbers.has(cleanNum)) continue;
    if (seenSocks.has(s.sock)) continue;
    if (cleanNum) seenNumbers.add(cleanNum);
    seenSocks.add(s.sock);
    uniqueSessions.push({ number: cleanNum || `session_${uniqueSessions.length + 1}`, sock: s.sock });
  }

  const result: BoostPostResult = {
    jid,
    serverId,
    totalSessions: uniqueSessions.length,
    reactedCount: 0,
    emojiBreakdown: {},
    errors: [],
  };

  if (!jid || !serverId || uniqueSessions.length === 0) {
    return result;
  }

  const requestedConcurrency = Number.isFinite(Number(params.concurrency))
    ? Math.max(1, Math.floor(Number(params.concurrency)))
    : 8;
  const workerCount = Math.min(requestedConcurrency, uniqueSessions.length);
  let cursor = 0;

  const reactOneSession = async (sess: LiveBoostSession, idx: number, workerIndex: number) => {
    const emoji = pickDistributedEmoji(effectiveEmojis, idx + sessionOffset, serverId);

    if (idx > 0 && maxDelayMs > 0) {
      const remBeforeDelay = getRemainingMs();
      if (remBeforeDelay <= 250) {
        result.errors.push({ session: sess.number, error: 'Boost deadline reached' });
        return;
      }
      const baseWait = minDelayMs + Math.floor(Math.random() * (maxDelayMs - minDelayMs + 1));
      const staggerWait = idx < workerCount ? workerIndex * Math.min(90, Math.max(30, Math.floor(minDelayMs / 2))) : 0;
      const waitMs = Math.min(Math.max(baseWait, staggerWait), Math.max(0, remBeforeDelay - 400));
      if (waitMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, waitMs));
      }
    }

    const firstBudget = Math.min(opTimeoutMs, Math.max(350, getRemainingMs()));
    if (deadlineAt > 0 && getRemainingMs() <= 200) {
      result.errors.push({ session: sess.number, error: 'Boost deadline reached' });
      return;
    }

    try {
      await withBoostTimeout(
        Promise.resolve(sess.sock.newsletterReactMessage(jid, serverId, emoji)),
        firstBudget,
        'Reaction timeout'
      );
      result.reactedCount += 1;
      result.emojiBreakdown[emoji] = (result.emojiBreakdown[emoji] || 0) + 1;
    } catch (firstErr: any) {
      let recovered = false;
      let errorRecorded = false;
      const shouldRetryFollow =
        autoFollow &&
        typeof sess.sock.newsletterFollow === 'function' &&
        !isFatalOrTimeoutReactErr(firstErr) &&
        getRemainingMs() > 900;

      if (shouldRetryFollow) {
        try {
          if (inviteCode && typeof sess.sock.newsletterMetadata === 'function' && getRemainingMs() > 800) {
            await withBoostTimeout(
              Promise.resolve(sess.sock.newsletterMetadata('invite', inviteCode)),
              Math.min(2800, opTimeoutMs, Math.max(400, getRemainingMs() - 400)),
              'Channel metadata timeout'
            ).catch(() => {});
          }
          if (getRemainingMs() > 600) {
            await withBoostTimeout(
              Promise.resolve(sess.sock.newsletterFollow(jid)),
              Math.min(3500, opTimeoutMs, Math.max(400, getRemainingMs() - 300)),
              'Channel follow timeout'
            ).catch((fErr: any) => {
              if (!isBenignFollowErr(fErr)) throw fErr;
            });
          }
          if (minDelayMs > 0 && getRemainingMs() > 500) {
            await new Promise((resolve) => setTimeout(resolve, Math.min(150, Math.max(50, minDelayMs))));
          }
          const retryBudget = Math.min(opTimeoutMs, Math.max(350, getRemainingMs()));
          if (deadlineAt > 0 && getRemainingMs() <= 200) {
            throw new Error('Boost deadline reached');
          }
          await withBoostTimeout(
            Promise.resolve(sess.sock.newsletterReactMessage(jid, serverId, emoji)),
            retryBudget,
            'Reaction retry timeout'
          );
          result.reactedCount += 1;
          result.emojiBreakdown[emoji] = (result.emojiBreakdown[emoji] || 0) + 1;
          recovered = true;
        } catch (retryErr: any) {
          errorRecorded = true;
          result.errors.push({
            session: sess.number,
            error: String(retryErr?.message || firstErr?.message || 'Reaction failed').slice(0, 120),
          });
        }
      }
      if (!recovered && !errorRecorded) {
        result.errors.push({
          session: sess.number,
          error: String(firstErr?.message || 'Reaction failed').slice(0, 120),
        });
      }
    }
  };

  const runWorker = async (workerIndex: number) => {
    while (true) {
      if (deadlineAt > 0 && Date.now() >= deadlineAt) break;
      const idx = cursor++;
      if (idx >= uniqueSessions.length) break;
      await reactOneSession(uniqueSessions[idx], idx, workerIndex);
    }
  };

  const workersPromise = Promise.all(Array.from({ length: workerCount }, (_, wIdx) => runWorker(wIdx)));
  if (totalTimeoutMs > 0) {
    await Promise.race([
      workersPromise,
      new Promise<void>((resolve) => {
        const t = setTimeout(resolve, totalTimeoutMs + 150);
        if (t.unref) t.unref();
      }),
    ]);
  } else {
    await workersPromise;
  }
  return result;
}

export function mergeBoostResults(
  local: BoostPostResult,
  remotes: Array<Partial<BoostPostResult> | null | undefined>
): BoostPostResult {
  const merged: BoostPostResult = {
    jid: local.jid,
    serverId: local.serverId,
    totalSessions: Number(local.totalSessions || 0),
    reactedCount: Number(local.reactedCount || 0),
    emojiBreakdown: { ...(local.emojiBreakdown || {}) },
    errors: [...(local.errors || [])],
  };

  for (const r of remotes || []) {
    if (!r) continue;
    merged.totalSessions += Math.max(0, Number(r.totalSessions || 0));
    merged.reactedCount += Math.max(0, Number(r.reactedCount || 0));
    if (r.emojiBreakdown && typeof r.emojiBreakdown === 'object') {
      for (const [em, cnt] of Object.entries(r.emojiBreakdown)) {
        const n = Number(cnt || 0);
        if (n > 0) {
          merged.emojiBreakdown[em] = (merged.emojiBreakdown[em] || 0) + n;
        }
      }
    }
    if (Array.isArray(r.errors)) {
      for (const e of r.errors) {
        if (e && typeof e === 'object') {
          merged.errors.push({
            session: String(e.session || 'remote'),
            error: String(e.error || 'Reaction failed').slice(0, 120),
          });
        }
      }
    }
  }

  return merged;
}

/**
 * Extracts all valid numeric channel post server IDs (ascending, unique) from a
 * Baileys `newsletterFetchMessages` XML node or JSON response.
 */
export function extractNewsletterServerIds(node: any): number[] {
  if (!node || typeof node !== 'object') return [];
  const found = new Set<number>();
  const walk = (n: any, depth: number) => {
    if (!n || depth > 8) return;
    if (Array.isArray(n)) {
      for (const item of n) walk(item, depth + 1);
      return;
    }
    if (typeof n !== 'object') return;
    const rawSid = n.attrs?.server_id ?? n.server_id ?? n.serverMessageId ?? n.serverId;
    if (rawSid !== undefined && rawSid !== null) {
      const parsed = Number(rawSid);
      if (Number.isFinite(parsed) && parsed > 0 && parsed < 2_000_000_000) {
        found.add(Math.floor(parsed));
      }
    }
    if (n.content) walk(n.content, depth + 1);
    if (n.messages) walk(n.messages, depth + 1);
    if (n.data) walk(n.data, depth + 1);
  };
  walk(node, 0);
  return Array.from(found).sort((a, b) => a - b);
}

/**
 * Pure diff helper for the periodic permanent-channel watcher:
 * - On the first poll (`previousMaxId === undefined`), seeds a baseline without reacting to historical posts.
 * - On subsequent polls, returns up to `maxToReturn` newest post IDs strictly greater than `previousMaxId`.
 */
export function findNewChannelPostServerIds(
  fetchedIds: number[],
  previousMaxId: number | undefined,
  maxToReturn = 3
): { nextBaseline: number; newServerIds: number[] } {
  const valid = Array.from(
    new Set(
      (fetchedIds || [])
        .map((v) => Math.floor(Number(v)))
        .filter((v) => Number.isFinite(v) && v > 0 && v < 2_000_000_000)
    )
  ).sort((a, b) => a - b);

  if (previousMaxId === undefined || !Number.isFinite(previousMaxId) || previousMaxId < 0) {
    const baseline = valid.length > 0 ? valid[valid.length - 1] : 0;
    return { nextBaseline: baseline, newServerIds: [] };
  }

  const prev = Math.floor(previousMaxId);
  const newer = valid.filter((id) => id > prev);
  if (newer.length === 0) {
    return { nextBaseline: prev, newServerIds: [] };
  }
  const limit = Math.max(1, Math.floor(maxToReturn || 3));
  const capped = newer.length > limit ? newer.slice(newer.length - limit) : newer;
  return {
    nextBaseline: newer[newer.length - 1],
    newServerIds: capped,
  };
}

export function formatAutoReactStatusCard(
  config: ChannelAutoReactConfig,
  liveSessionCount: number,
  prefix = '.',
  botName = 'ALI-MD BOT',
  activeServerCount = 1
): string {
  const statusBadge = config.enabled ? '🟢 ACTIVE (24/7)' : '🔴 OFF';
  const serverTag = activeServerCount > 1 ? ` • ${activeServerCount} servers` : '';
  const modeLabel = config.allSessions
    ? `⚡ All Connected Sessions (${liveSessionCount} live${serverTag})`
    : '👤 Single Session Mode';

  const lines: string[] = [
    `╭───〔 🔥 *CHANNEL AUTO-REACT & BOOSTER* 〕`,
    `│ ⚡ *Status:* ${statusBadge}`,
    `│ 📡 *Mode:* ${modeLabel}`,
    `│ 🎯 *Default Emojis:* ${config.defaultEmojis.join(' ')}`,
    `│ 📢 *Active Channels:* ${config.channels.length}`,
  ];

  if (config.channels.length > 0) {
    lines.push(`├────────────────────────`);
    config.channels.forEach((ch, idx) => {
      const icon = ch.enabled ? '🟢' : '⚪';
      lines.push(
        `│ ${idx + 1}. ${icon} *${ch.name}*`,
        `│    🆔 \`${ch.jid}\``,
        `│    🎭 ${ch.emojis.join(' ')}  •  🔥 ${ch.totalReactions} boosts`
      );
    });
  } else {
    lines.push(`│ _No channels added yet._`);
  }

  lines.push(
    `╰────────────────────────`,
    ``,
    `📌 *Quick Commands:*`,
    `• \`${prefix}chreactboost set <channel-link> 🔥❤️👑⚡\` _(Permanent 24/7)_`,
    `• \`${prefix}chreactboost emojis <1|link> 🔥😍💯🚀\``,
    `• \`${prefix}chreactboost on\` / \`${prefix}chreactboost off\``,
    `• \`${prefix}chreactboost remove <1|link>\``,
    `• \`${prefix}chreactboost mode all\` / \`single\``,
    `• \`${prefix}chreactboost <post-link> 🔥❤️👑⚡\` _(Instant Boost!)_`,
    `• _Or reply to any forwarded channel post with \`${prefix}chreactboost\`_`,
    ``,
    `> ⚡ _Powered by ${botName}_`
  );

  return lines.join('\n');
}
