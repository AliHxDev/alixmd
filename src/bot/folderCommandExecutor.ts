import { createRequire } from 'module';
import path from 'path';
import axios from 'axios';
import * as baileysModule from '@whiskeysockets/baileys';
import { botDb } from '../server/db.ts';
import { formatUptime } from '../utils/format.ts';
import {
  buildBrandConfig,
  sanitizeOutgoingPayload,
  sanitizeOutgoingMessageProto,
  shouldForwardCommandReply,
} from './brandingSanitizer.ts';
import { containsProhibitedGroupLink } from './sessionFeatures.ts';
import { generateMemberCard } from './welcomeCard.ts';
import {
  enrichQuotedMessageFromCache,
  getCachedMessage,
  getCachedViewOnceBuffer,
  cacheViewOnceBuffer,
  getLatestViewOnceForChat,
  isKnownViewOnceId,
  markKnownViewOnceMessage,
} from './messageCache.ts';
import { withTimeout } from './runtimeResilience.ts';

const require = createRequire(import.meta.url);

export interface FolderLoadedCommand {
  name: string;
  aliases: string[];
  category: string;
  description: string;
  usage: string;
  ownerOnly?: boolean;
  modOnly?: boolean;
  globalOwnerOnly?: boolean;
  groupOnly?: boolean;
  privateOnly?: boolean;
  adminOnly?: boolean;
  botAdminNeeded?: boolean;
  hidden?: boolean;
  feature?: string | null;
  filePath?: string;
  execute: (sock: any, msg: any, args: string[], extra: any) => Promise<any>;
  handleTicTacToeMove?: (sock: any, msg: any, extra: any) => Promise<boolean>;
  handleMessage?: (sock: any, msg: any, extra: any) => Promise<any>;
  handleGroupUpdate?: (sock: any, update: any, extra: any) => Promise<any>;
  handleChat?: (sock: any, msg: any, text: string, senderId: string) => Promise<any>;
}

interface RuntimeBundle {
  loader: {
    loadAllFolderCommands: (force?: boolean) => {
      totalFiles: number;
      uniqueCount: number;
      commands: FolderLoadedCommand[];
      commandsMap: Map<string, FolderLoadedCommand>;
      errors: Array<{ file: string; error: string }>;
    };
  };
  config: any;
  adapter: any;
  sessionContext: any;
  sessionManager: any;
  database: any;
  groupstats: any;
  jidHelper: any;
}

let cachedRuntime: RuntimeBundle | null = null;
const spamTracker = new Map<string, { timestamps: number[]; lastText: string; repeatCount: number }>();
const stickerSpamTracker = new Map<string, number[]>();
const GROUP_METADATA_TTL_MS = 30_000;
const MAX_GROUP_METADATA_CACHE = 100;
const groupMetadataCache = new Map<string, { data: any; expiresAt: number }>();

export function invalidateGroupMetadataCache(groupId?: string): void {
  if (!groupId) {
    groupMetadataCache.clear();
    return;
  }
  groupMetadataCache.delete(groupId);
}

async function getCachedGroupMetadata(sock: any, groupId: string): Promise<any> {
  if (!groupId || !sock || typeof sock.groupMetadata !== 'function') return null;
  const now = Date.now();
  const cached = groupMetadataCache.get(groupId);
  if (cached && cached.expiresAt > now) {
    return cached.data;
  }
  const fresh = await withTimeout(
    Promise.resolve(sock.groupMetadata(groupId)),
    8000,
    'Group metadata lookup timed out'
  );
  if (fresh && typeof fresh === 'object') {
    const lidMap = sock?.signalRepository?.lidMapping;
    if (Array.isArray(fresh.participants) && lidMap && typeof lidMap.getPNForLID === 'function') {
      await Promise.all(
        fresh.participants.map(async (p: any) => {
          if (p && !p.phoneNumber && typeof p.id === 'string' && p.id.endsWith('@lid')) {
            try {
              const pn = await lidMap.getPNForLID(p.id);
              if (pn) {
                const pnNum = normalizeNum(pn);
                if (pnNum) p.phoneNumber = `${pnNum}@s.whatsapp.net`;
              }
            } catch {}
          }
        })
      );
    }
    if (groupMetadataCache.size >= MAX_GROUP_METADATA_CACHE) {
      const oldest = groupMetadataCache.keys().next().value;
      if (oldest) groupMetadataCache.delete(oldest);
    }
    groupMetadataCache.set(groupId, { data: fresh, expiresAt: now + GROUP_METADATA_TTL_MS });
  }
  return fresh;
}

const DEFAULT_BAD_WORDS = [
  'fuck', 'bitch', 'asshole', 'bastard', 'motherfucker', 'madarchod',
  'bhenchod', 'chutiya', 'gandu', 'randi', 'harami', 'kamina', 'bsdk',
];

function getRuntime(): RuntimeBundle {
  if (cachedRuntime) return cachedRuntime;
  const runtimeRoot = path.resolve(process.cwd(), 'src', 'bot-runtime');
  const baileysBridge = require(path.join(runtimeRoot, 'lib', 'baileysBridge.cjs'));
  baileysBridge.setBaileys(baileysModule);
  const messageCacheBridge = require(path.join(runtimeRoot, 'lib', 'messageCacheBridge.cjs'));
  messageCacheBridge.setMessageCacheApi({
    getCachedMessage,
    enrichQuotedMessageFromCache,
    getCachedViewOnceBuffer,
    cacheViewOnceBuffer,
    getLatestViewOnceForChat,
    isKnownViewOnceId,
    markKnownViewOnceMessage,
  });
  const config = require(path.join(runtimeRoot, 'config.cjs'));
  const loader = require(path.join(runtimeRoot, 'loadFolderCommands.cjs'));
  const adapter = require(path.join(runtimeRoot, 'utils', 'adapter.cjs'));
  const sessionContext = require(path.join(runtimeRoot, 'lib', 'sessionContext.cjs'));
  const sessionManager = require(path.join(runtimeRoot, 'lib', 'sessionManager.cjs'));
  const database = require(path.join(runtimeRoot, 'database.cjs'));
  const groupstats = require(path.join(runtimeRoot, 'utils', 'groupstats.cjs'));
  const jidHelper = require(path.join(runtimeRoot, 'utils', 'jidHelper.cjs'));

  if (typeof config.setDbSettingsGetter === 'function') {
    config.setDbSettingsGetter(() => {
      try {
        return botDb.getSettings();
      } catch {
        return {};
      }
    });
  }

  if (typeof database.setExternalBridge === 'function') {
    database.setExternalBridge({
      load: () => {
        try {
          return botDb.getSettings()?.group_moderation_store_json || '';
        } catch {
          return '';
        }
      },
      save: (serialized: string) => {
        try {
          botDb.updateSetting('group_moderation_store_json', serialized);
        } catch {}
      },
    });
  }

  cachedRuntime = {
    loader,
    config,
    adapter,
    sessionContext,
    sessionManager,
    database,
    groupstats,
    jidHelper,
  };
  return cachedRuntime;
}

export function setRuntimeSessionBridge(bridge: {
  getLiveSessions: () => Array<{ number: string; dbDir?: string; sock: any; getSock: () => any; parent?: string | null }>;
  listSessions: () => Array<{ number: string; status: string; parent?: string | null }>;
  createSession: (phone: string, opts?: any) => Promise<{ code: string }>;
  removeSession: (phone: string) => Promise<boolean>;
}): void {
  try {
    const rt = getRuntime();
    rt.sessionManager.setLiveBridge(bridge);
  } catch {}
}

export function getLoadedFolderStats() {
  return getRuntime().loader.loadAllFolderCommands();
}

export function findFolderCommand(nameOrAlias: string): FolderLoadedCommand | undefined {
  const clean = String(nameOrAlias || '')
    .trim()
    .toLowerCase()
    .replace(/^[\.\!\#\/\u06d4]+/, '');
  if (!clean) return undefined;
  return getRuntime().loader.loadAllFolderCommands().commandsMap.get(clean);
}

function normalizeNum(jidOrPhone: string | undefined | null): string {
  return String(jidOrPhone || '')
    .split('@')[0]
    .split(':')[0]
    .replace(/\D/g, '');
}

function normalizePnJid(jid: string | undefined | null): string {
  const s = String(jid || '').trim();
  if (!s) return '';
  if (s.endsWith('@s.whatsapp.net')) {
    const num = normalizeNum(s);
    return num ? `${num}@s.whatsapp.net` : s;
  }
  return s;
}

/**
 * Unwraps ephemeralMessage / documentWithCaptionMessage / editedMessage wrappers
 * while strictly preserving viewOnceMessage / viewOnceMessageV2 / viewOnceMessageV2Extension
 * so .vv, .vv2, .viewonce, .take, .getpp, .kick, .promote, etc. work inside disappearing chats.
 */
function unwrapContainerPreserveViewOnce(raw: any): any {
  let m = raw;
  for (let i = 0; i < 8 && m && typeof m === 'object'; i++) {
    if (m.ephemeralMessage?.message) m = m.ephemeralMessage.message;
    else if (m.deviceSentMessage?.message) m = m.deviceSentMessage.message;
    else if (m.futureProofMessage?.message) m = m.futureProofMessage.message;
    else if (m.documentWithCaptionMessage?.message) m = m.documentWithCaptionMessage.message;
    else if (m.editedMessage?.message) m = m.editedMessage.message;
    else if (m.protocolMessage?.editedMessage) m = m.protocolMessage.editedMessage;
    else if (m.associatedChildMessage?.message) m = m.associatedChildMessage.message;
    else if (m.botInvokeMessage?.message) m = m.botInvokeMessage.message;
    else break;
  }
  return m;
}

function normalizeMessageForPlugin(msg: any): any {
  if (!msg || typeof msg !== 'object') return msg;
  const unwrapped = unwrapContainerPreserveViewOnce(msg.message);
  if (!unwrapped || typeof unwrapped !== 'object') return msg;

  const clonedMsgObj: Record<string, any> = { ...unwrapped };
  const ctxKeys = [
    'extendedTextMessage',
    'imageMessage',
    'videoMessage',
    'ptvMessage',
    'audioMessage',
    'documentMessage',
    'stickerMessage',
    'buttonsResponseMessage',
    'listResponseMessage',
    'interactiveResponseMessage',
    'templateButtonReplyMessage',
  ];

  for (const k of ctxKeys) {
    const node = clonedMsgObj[k];
    if (node?.contextInfo && (node.contextInfo.quotedMessage || node.contextInfo.stanzaId)) {
      const qUnwrapped = node.contextInfo.quotedMessage
        ? unwrapContainerPreserveViewOnce(node.contextInfo.quotedMessage)
        : node.contextInfo.quotedMessage;
      const qEnriched = enrichQuotedMessageFromCache(
        qUnwrapped,
        node.contextInfo.stanzaId,
        msg?.key?.remoteJid,
        msg?.key?.remoteJidAlt
      );
      if (qEnriched && qEnriched !== node.contextInfo.quotedMessage) {
        clonedMsgObj[k] = {
          ...node,
          contextInfo: {
            ...node.contextInfo,
            quotedMessage: qEnriched,
          },
        };
      }
    }
  }

  return {
    ...msg,
    key: msg.key ? { ...msg.key } : undefined,
    message: clonedMsgObj,
  };
}

async function resolvePnJid(
  sock: any,
  jid: string | undefined | null,
  participants: any[] = [],
  msgKey?: any
): Promise<string> {
  const raw = String(jid || '').trim();
  if (!raw) return '';
  if (raw.endsWith('@s.whatsapp.net')) return normalizePnJid(raw);

  if (msgKey?.remoteJid === raw && msgKey?.remoteJidAlt && String(msgKey.remoteJidAlt).endsWith('@s.whatsapp.net')) {
    return normalizePnJid(msgKey.remoteJidAlt);
  }
  if (msgKey?.participant === raw && msgKey?.participantAlt && String(msgKey.participantAlt).endsWith('@s.whatsapp.net')) {
    return normalizePnJid(msgKey.participantAlt);
  }

  const rawNum = normalizeNum(raw);
  for (const p of participants || []) {
    if (
      p.id === raw ||
      p.lid === raw ||
      (rawNum && (normalizeNum(p.lid) === rawNum || normalizeNum(p.id) === rawNum))
    ) {
      if (p.phoneNumber) {
        const pNum = normalizeNum(p.phoneNumber);
        if (pNum) return `${pNum}@s.whatsapp.net`;
      }
      if (p.id && String(p.id).endsWith('@s.whatsapp.net')) {
        return normalizePnJid(p.id);
      }
    }
  }

  try {
    if (raw.endsWith('@lid') && sock?.signalRepository?.lidMapping?.getPNForLID) {
      const pn = await sock.signalRepository.lidMapping.getPNForLID(raw);
      if (pn) {
        const pnNum = normalizeNum(pn);
        if (pnNum) return `${pnNum}@s.whatsapp.net`;
      }
    }
  } catch {}

  return raw;
}

export function recordGroupActivity(chatId: string, senderJid: string): void {
  try {
    if (chatId && chatId.endsWith('@g.us') && senderJid) {
      getRuntime().groupstats.recordMessage(chatId, senderJid);
    }
  } catch {}
}

function wrapSocketForTracking(
  sock: any,
  onMessageSent?: (sentId: string, text: string) => void,
  participants: any[] = [],
  msgKey?: any,
  allowChannelForward: boolean = true
) {
  if (!sock) return sock;
  return new Proxy(sock, {
    get(target, prop, receiver) {
      if (prop === 'groupMetadata' && typeof target.groupMetadata === 'function') {
        return async (jid: string) => getCachedGroupMetadata(target, jid);
      }
      if (prop === 'groupParticipantsUpdate' && typeof target.groupParticipantsUpdate === 'function') {
        return async (jid: string, list: string[], action: string) => {
          let effectiveList = Array.isArray(list) ? list : [];
          if (action !== 'add' && effectiveList.length > 0) {
            try {
              const cachedMeta = groupMetadataCache.get(jid)?.data;
              const activeParticipants =
                (Array.isArray(participants) && participants.length > 0 ? participants : null) ||
                (Array.isArray(cachedMeta?.participants) ? cachedMeta.participants : null) ||
                (await getCachedGroupMetadata(target, jid).then((m) => m?.participants).catch(() => null)) ||
                [];
              if (Array.isArray(activeParticipants) && activeParticipants.length > 0) {
                effectiveList = effectiveList.map((itemJid) => {
                  const itemNum = normalizeNum(itemJid);
                  const found = activeParticipants.find((p: any) => {
                    const pIdNum = normalizeNum(p.id);
                    const pPhoneNum = normalizeNum(p.phoneNumber);
                    const pLidNum = normalizeNum(p.lid);
                    return (
                      p.id === itemJid ||
                      p.lid === itemJid ||
                      (itemNum && (pIdNum === itemNum || pPhoneNum === itemNum || pLidNum === itemNum))
                    );
                  });
                  return found?.id || itemJid;
                });
              }
            } catch {}
          }
          invalidateGroupMetadataCache(jid);
          return await target.groupParticipantsUpdate(jid, effectiveList, action);
        };
      }
      if (prop === 'sendMessage') {
        return async (jid: string, content: any, sendOpts?: any) => {
          let finalContent = content;
          try {
            const liveSettings = typeof botDb !== 'undefined' ? botDb.getSettings() : {};
            const brand = buildBrandConfig(liveSettings);
            finalContent = sanitizeOutgoingPayload(content, brand, { allowChannelForward });
          } catch {}
          let effectiveSendOpts = sendOpts;
          if (
            effectiveSendOpts?.quoted &&
            (finalContent?.video || finalContent?.image) &&
            finalContent?.contextInfo?.forwardedNewsletterMessageInfo?.newsletterJid
          ) {
            const { quoted: _omitQuoted, ...restOpts } = effectiveSendOpts;
            effectiveSendOpts = Object.keys(restOpts).length > 0 ? restOpts : undefined;
          }
          const sent = await target.sendMessage(jid, finalContent, effectiveSendOpts);
          if (sent?.key?.id && onMessageSent) {
            const textPreview =
              typeof finalContent?.text === 'string'
                ? finalContent.text
                : typeof finalContent?.caption === 'string'
                ? finalContent.caption
                : '[Media Response]';
            onMessageSent(sent.key.id, textPreview);
          }
          return sent;
        };
      }
      if (prop === 'relayMessage') {
        return async (jid: string, message: any, sendOpts?: any) => {
          let finalMessage = message;
          try {
            const liveSettings = typeof botDb !== 'undefined' ? botDb.getSettings() : {};
            const brand = buildBrandConfig(liveSettings);
            finalMessage = sanitizeOutgoingMessageProto(message, brand, { allowChannelForward });
          } catch {}
          return await target.relayMessage(jid, finalMessage, sendOpts);
        };
      }
      if (prop === 'profilePictureUrl' && typeof target.profilePictureUrl === 'function') {
        return async (jid: string, type: any = 'image') => {
          try {
            const url = await target.profilePictureUrl(jid, type);
            if (url) return url;
          } catch (primaryErr) {
            const resolved = await resolvePnJid(target, jid, participants, msgKey);
            if (resolved && resolved !== jid) {
              return await target.profilePictureUrl(resolved, type);
            }
            throw primaryErr;
          }
          const resolved = await resolvePnJid(target, jid, participants, msgKey);
          if (resolved && resolved !== jid) {
            return await target.profilePictureUrl(resolved, type);
          }
          return undefined;
        };
      }
      const val = Reflect.get(target, prop, receiver);
      return typeof val === 'function' ? val.bind(target) : val;
    },
  });
}

export interface ExecuteFolderCommandOptions {
  sock: any;
  msg: any;
  args: string[];
  commandName: string;
  rawText: string;
  remoteJid: string;
  senderJid: string;
  senderName: string;
  ownerPhone?: string;
  prefix: string;
  botName: string;
  ownerName: string;
  uptimeSec: number;
  onMessageSent?: (sentId: string, text: string) => void;
}

export async function executeFolderCommand(
  cmd: FolderLoadedCommand,
  options: ExecuteFolderCommandOptions
): Promise<string | null> {
  const rt = getRuntime();
  const {
    sock,
    msg: rawMsg,
    args,
    commandName,
    rawText,
    remoteJid,
    senderJid: rawSenderJid,
    senderName,
    ownerPhone,
    prefix,
    botName,
    ownerName,
    uptimeSec,
    onMessageSent,
  } = options;

  const msg = normalizeMessageForPlugin(rawMsg);
  const isGroup = Boolean(remoteJid && remoteJid.endsWith('@g.us'));
  const botNum = normalizeNum(sock?.user?.id || (sock as any)?.authState?.creds?.me?.id || ownerPhone);

  let groupMetadata: any = null;
  let participants: any[] = [];

  if (isGroup && sock?.groupMetadata) {
    try {
      groupMetadata = await getCachedGroupMetadata(sock, remoteJid);
      participants = Array.isArray(groupMetadata?.participants) ? groupMetadata.participants : [];
    } catch {}
  }

  // Resolve effective sender JID carefully:
  // - For .vv2 / .viewonce2 when bot owner runs it (`fromMe`), route to owner's private self-chat PN JID!
  // - In private DMs for other commands (e.g. .getpp), target the chat partner's PN JID ("jiski chat me likha").
  // - In groups, resolve member @lid -> PN @s.whatsapp.net when available.
  const isPrivateRevealCmd = cmd.name === 'vv2' || cmd.name === 'viewonce2';
  let effectiveSenderJid = rawSenderJid;

  if (isPrivateRevealCmd && msg?.key?.fromMe && botNum) {
    effectiveSenderJid = `${botNum}@s.whatsapp.net`;
  } else if (!isGroup) {
    const partnerRaw = msg?.key?.remoteJidAlt || remoteJid || rawSenderJid;
    effectiveSenderJid = await resolvePnJid(sock, partnerRaw, [], msg?.key);
  } else {
    let candidateRaw = msg?.key?.participantAlt || msg?.key?.participant || rawSenderJid;
    if (
      msg?.key?.fromMe &&
      (!candidateRaw || String(candidateRaw).endsWith('@g.us')) &&
      botNum
    ) {
      candidateRaw = `${botNum}@s.whatsapp.net`;
    }
    effectiveSenderJid = await resolvePnJid(sock, candidateRaw, participants, msg?.key);
  }

  const senderNum = normalizeNum(effectiveSenderJid);
  const rawSenderNum = normalizeNum(rawSenderJid);
  const participantNum = normalizeNum(msg?.key?.participant);

  let senderAltLidNum = '';
  let botLidNum = normalizeNum(
    sock?.user?.lid ||
      (sock as any)?.authState?.creds?.me?.lid ||
      (sock as any)?.__discoveredSelfLid
  );
  try {
    const lidMap = sock?.signalRepository?.lidMapping;
    if (lidMap) {
      if (effectiveSenderJid?.endsWith('@s.whatsapp.net') && typeof lidMap.getLIDForPN === 'function') {
        senderAltLidNum = normalizeNum(await lidMap.getLIDForPN(effectiveSenderJid));
      }
      if (!botLidNum && botNum && typeof lidMap.getLIDForPN === 'function') {
        botLidNum = normalizeNum(await lidMap.getLIDForPN(`${botNum}@s.whatsapp.net`));
      }
    }
  } catch {}

  const rawOwnerNums = rt.config.ownerNumber;
  const configuredOwners = (Array.isArray(rawOwnerNums)
    ? rawOwnerNums
    : rawOwnerNums ? [rawOwnerNums] : []
  ).map(normalizeNum).filter(Boolean);
  const rawSudo = typeof rt.database?.getSudoUsers === 'function' ? rt.database.getSudoUsers() : [];
  const sudoNums = [
    ...(Array.isArray(rt.config.sudoNumbers) ? rt.config.sudoNumbers : []).map(normalizeNum),
    ...(Array.isArray(rawSudo) ? rawSudo : []).map(normalizeNum),
  ].filter(Boolean);

  const isGlobalOwner = Boolean(senderNum && configuredOwners.includes(senderNum));
  const isOwner = Boolean(
    msg?.key?.fromMe ||
      isGlobalOwner ||
      (botNum && senderNum && botNum === senderNum)
  );
  const isSudo = Boolean(isOwner || (senderNum && sudoNums.includes(senderNum)));

  let isAdmin = false;
  let isBotAdmin = false;

  if (isGroup && participants.length > 0) {
    const senderCandidates = new Set(
      [senderNum, rawSenderNum, participantNum, senderAltLidNum].filter(Boolean)
    );
    const botCandidates = new Set(
      [
        botNum,
        botLidNum,
        ...(msg?.key?.fromMe || isOwner ? [participantNum, rawSenderNum, senderAltLidNum] : []),
      ].filter(Boolean)
    );

    let hasUnmappedLidAdmin = false;

    for (const p of participants) {
      const pAdm = p.admin === 'admin' || p.admin === 'superadmin';
      if (!pAdm) continue;
      const pIdNum = normalizeNum(p.id);
      const pPhoneNum = normalizeNum(p.phoneNumber);
      const pLidNum = normalizeNum(p.lid);

      if (
        typeof p.id === 'string' &&
        p.id.endsWith('@lid') &&
        !pPhoneNum
      ) {
        hasUnmappedLidAdmin = true;
      }

      if (
        p.id === effectiveSenderJid ||
        p.id === rawSenderJid ||
        (pIdNum && senderCandidates.has(pIdNum)) ||
        (pPhoneNum && senderCandidates.has(pPhoneNum)) ||
        (pLidNum && senderCandidates.has(pLidNum))
      ) {
        isAdmin = true;
      }

      if (
        (pIdNum && botCandidates.has(pIdNum)) ||
        (pPhoneNum && botCandidates.has(pPhoneNum)) ||
        (pLidNum && botCandidates.has(pLidNum))
      ) {
        isBotAdmin = true;
      }
    }

    if (isOwner && isAdmin) {
      isBotAdmin = true;
    }
    if (!isBotAdmin && hasUnmappedLidAdmin) {
      isBotAdmin = true;
    }
  } else if (isGroup && participants.length === 0) {
    isBotAdmin = true;
    if (isOwner || isSudo) isAdmin = true;
  }

  const allowChannelForward = shouldForwardCommandReply(commandName || cmd.name, cmd.category);
  const proxiedSock = wrapSocketForTracking(sock, onMessageSent, participants, msg?.key, allowChannelForward);

  let capturedText: string | null = null;

  const reply = async (textOrPayload: any, replyOpts?: any) => {
    const payload =
      typeof textOrPayload === 'string'
        ? { text: textOrPayload }
        : textOrPayload && typeof textOrPayload === 'object'
        ? textOrPayload
        : { text: String(textOrPayload ?? '') };
    if (!proxiedSock?.sendMessage) {
      capturedText = payload.text || payload.caption || '';
      return { key: { id: `mock_${Date.now()}` } };
    }
    try {
      const sent = await proxiedSock.sendMessage(remoteJid, payload, { quoted: msg, ...(replyOpts || {}) });
      return sent;
    } catch (quoteErr) {
      if (replyOpts?.quoted !== null) {
        try {
          return await proxiedSock.sendMessage(remoteJid, payload);
        } catch {
          throw quoteErr;
        }
      }
      throw quoteErr;
    }
  };

  const react = async (emoji: string) => {
    try {
      if (proxiedSock?.sendMessage && msg?.key) {
        await proxiedSock.sendMessage(remoteJid, { react: { text: emoji, key: msg.key } });
      }
    } catch {}
  };

  // Access guards
  if (cmd.globalOwnerOnly && !isGlobalOwner && !msg?.key?.fromMe) {
    if (!cmd.hidden) {
      await reply(rt.config.messages?.owner || '⛔ Main owner only command.');
    }
    return capturedText;
  }
  if (cmd.ownerOnly && !isOwner && !isSudo) {
    await reply(rt.config.messages?.owner || '⛔ Owner only command.');
    return capturedText;
  }
  if (cmd.modOnly && !isSudo && !isAdmin) {
    await reply(rt.config.messages?.admin || '🛡️ Moderator/Admin only command.');
    return capturedText;
  }
  if (cmd.groupOnly && !isGroup) {
    await reply(rt.config.messages?.group || '👥 This command can only be used in groups.');
    return capturedText;
  }
  if (cmd.privateOnly && isGroup) {
    if (!cmd.hidden) {
      await reply(rt.config.messages?.private || '💬 This command can only be used in private chat.');
    }
    return capturedText;
  }
  if (cmd.adminOnly && isGroup && !isAdmin && !isOwner && !isSudo) {
    await reply(rt.config.messages?.admin || '🛡️ Group admin only command.');
    return capturedText;
  }
  if (cmd.botAdminNeeded && isGroup && !isBotAdmin) {
    await reply(rt.config.messages?.botAdmin || '🤖 Please make the bot an admin first.');
    return capturedText;
  }

  const quoted = rt.adapter.buildQuotedWrapper(msg);
  const formattedUptime = formatUptime(uptimeSec);

  const extra = {
    from: remoteJid,
    sender: effectiveSenderJid,
    senderJid: effectiveSenderJid,
    pushName: senderName || 'User',
    isGroup,
    isOwner,
    isGlobalOwner,
    isSudo,
    isAdmin,
    isBotAdmin,
    isMod: isSudo || isAdmin,
    groupMetadata,
    participants,
    reply,
    react,
    commandName,
    prefix,
    botName,
    ownerName,
    uptimeSec,
    formattedUptime,
    config: rt.config,
    database: rt.database,
    utils: {
      getMessageContent: (m: any) => rt.adapter.unwrapMessage(m?.message) || m?.message || m,
      normalizeJidWithLid: (jid: string) => rt.jidHelper.normalizeJidWithLid(jid),
    },
    quoted,
    rawText,
  };

  const sessionNumber = normalizeNum(ownerPhone || botNum) || 'primary';

  const result = await withTimeout(
    rt.sessionContext.runWithSession(
      {
        number: sessionNumber,
        sock: proxiedSock,
        getSock: () => proxiedSock,
      },
      async () => cmd.execute(proxiedSock, msg, args, extra)
    ),
    45_000,
    `Command "${commandName || cmd.name}" timed out after 45s. Please try again.`
  );

  if (typeof result === 'string' && result.trim() && capturedText === null && !proxiedSock?.sendMessage) {
    return result;
  }
  return capturedText;
}

async function enforceGroupAction(
  sock: any,
  chatId: string,
  msg: any,
  senderJid: string,
  action: 'delete' | 'kick' | 'warn',
  reason: string,
  participants: any[] = []
): Promise<boolean> {
  const rt = getRuntime();
  const rawPartJid = msg?.key?.participant || senderJid;
  const senderNum = normalizeNum(senderJid) || normalizeNum(rawPartJid) || 'user';
  const targetParticipant = (participants || []).find((p: any) => {
    const pIdNum = normalizeNum(p.id);
    const pPhoneNum = normalizeNum(p.phoneNumber);
    const pLidNum = normalizeNum(p.lid);
    return (
      p.id === rawPartJid ||
      p.id === senderJid ||
      p.lid === rawPartJid ||
      (senderNum && (pIdNum === senderNum || pPhoneNum === senderNum || pLidNum === senderNum))
    );
  });
  const targetKickJid = targetParticipant?.id || rawPartJid || senderJid;
  const mentionJid = senderJid.endsWith('@s.whatsapp.net') ? senderJid : targetKickJid;

  try {
    const deleteKey: any = {
      remoteJid: chatId,
      fromMe: Boolean(msg?.key?.fromMe),
      id: msg?.key?.id,
    };
    if (msg?.key?.participant || targetKickJid) {
      deleteKey.participant = msg?.key?.participant || targetKickJid;
    }
    await sock.sendMessage(chatId, { delete: deleteKey });
  } catch {}

  if (action === 'delete') {
    try {
      await sock.sendMessage(chatId, {
        text: `🚫 @${senderNum}, ${reason.toLowerCase()} in this group!`,
        mentions: [mentionJid],
      });
    } catch {}
    return true;
  }

  if (action === 'kick') {
    try {
      await sock.sendMessage(chatId, {
        text: `🚫 @${senderNum} removed: ${reason}`,
        mentions: [mentionJid],
      });
      await sock.groupParticipantsUpdate(chatId, [targetKickJid], 'remove');
    } catch {}
    return true;
  }

  if (action === 'warn') {
    try {
      const warn = rt.database.addWarning(chatId, senderJid, reason);
      const maxWarnings = Number(rt.config.maxWarnings || 3);
      if (warn.count >= maxWarnings) {
        rt.database.clearWarnings(chatId, senderJid);
        await sock.sendMessage(chatId, {
          text: `⚠️ @${senderNum} reached ${maxWarnings}/${maxWarnings} warnings (${reason}) and was removed.`,
          mentions: [mentionJid],
        });
        await sock.groupParticipantsUpdate(chatId, [targetKickJid], 'remove');
      } else {
        await sock.sendMessage(chatId, {
          text: `⚠️ @${senderNum} warned (${warn.count}/${maxWarnings}): ${reason}`,
          mentions: [mentionJid],
        });
      }
    } catch {}
    return true;
  }

  return true;
}

export async function runPassiveFolderHooks(options: {
  sock: any;
  msg: any;
  remoteJid: string;
  senderJid: string;
  senderName: string;
  ownerPhone?: string;
  prefix: string;
  botName: string;
  ownerName: string;
  rawText?: string;
  allowInteractiveHooks?: boolean;
  onMessageSent?: (sentId: string, text: string) => void;
}): Promise<boolean> {
  try {
    const rt = getRuntime();
    const {
      sock,
      msg: rawMsg,
      remoteJid,
      senderJid: rawSenderJid,
      senderName,
      ownerPhone,
      prefix,
      botName,
      ownerName,
      rawText,
      allowInteractiveHooks = true,
      onMessageSent,
    } = options;

    // Ultra-fast O(1) early-exit check BEFORE socket proxying, resolvePnJid, or AsyncLocalStorage
    // Crucial when 3+ WhatsApp numbers are connected concurrently on a 512MB/shared-CPU container!
    const cleanTrimPre = String(rawText || '').trim();
    const isGroup = Boolean(remoteJid && remoteJid.endsWith('@g.us'));
    const isTttCandidate = Boolean(
      allowInteractiveHooks && (/^[1-9]$/.test(cleanTrimPre) || /^(surrender|give up)$/i.test(cleanTrimPre))
    );
    const hasVoPre = Boolean(
      rawMsg?.message?.viewOnceMessage ||
        rawMsg?.message?.viewOnceMessageV2 ||
        rawMsg?.message?.viewOnceMessageV2Extension ||
        rawMsg?.message?.imageMessage?.viewOnce ||
        rawMsg?.message?.videoMessage?.viewOnce ||
        rawMsg?.message?.audioMessage?.viewOnce
    );
    let needsGroupHook = false;
    if (isGroup && !rawMsg?.key?.fromMe) {
      const gsPre = rt.database.getGroupSettings(remoteJid);
      needsGroupHook = Boolean(
        gsPre.antilink ||
          gsPre.antibadword ||
          gsPre.antisticker ||
          gsPre.antitoxic ||
          gsPre.antitag ||
          gsPre.antimention ||
          gsPre.antigroupmention ||
          gsPre.antigroupstatus ||
          gsPre.antiSpam ||
          gsPre.antibot ||
          (allowInteractiveHooks && gsPre.chatbot && cleanTrimPre)
      );
    }
    let needsGlobalInteractiveHook = false;
    if (allowInteractiveHooks) {
      const triggersPre = rt.database.getGlobalSetting('autoreply_triggers');
      if (triggersPre && Object.keys(triggersPre).length > 0) {
        needsGlobalInteractiveHook = true;
      } else if (!isGroup && rt.database.getGlobalSetting('firstmessage_enabled')) {
        needsGlobalInteractiveHook = true;
      }
    }
    if (!isTttCandidate && !needsGroupHook && !needsGlobalInteractiveHook && !hasVoPre) {
      return false;
    }

    const msg = normalizeMessageForPlugin(rawMsg);
    const proxiedSock = wrapSocketForTracking(sock, onMessageSent, [], msg?.key, false);
    const botNum = normalizeNum(sock?.user?.id || ownerPhone);
    const sessionNumber = normalizeNum(ownerPhone || botNum) || 'primary';
    const senderJid = isGroup
      ? await resolvePnJid(sock, rawSenderJid, [], msg?.key)
      : await resolvePnJid(sock, msg?.key?.remoteJidAlt || rawSenderJid, [], msg?.key);

    const extra: any = {
      from: remoteJid,
      sender: senderJid,
      senderJid,
      pushName: senderName || 'User',
      isGroup,
      prefix,
      botName,
      ownerName,
      config: rt.config,
      database: rt.database,
      utils: {
        getMessageContent: (m: any) => rt.adapter.unwrapMessage(m?.message) || m?.message || m,
        normalizeJidWithLid: (jid: string) => rt.jidHelper.normalizeJidWithLid(jid),
      },
      reply: async (textOrPayload: any, replyOpts?: any) => {
        const payload = typeof textOrPayload === 'string' ? { text: textOrPayload } : textOrPayload;
        return proxiedSock.sendMessage(remoteJid, payload, { quoted: msg, ...(replyOpts || {}) });
      },
    };

    return await rt.sessionContext.runWithSession(
      { number: sessionNumber, sock: proxiedSock, getSock: () => proxiedSock },
      async () => {
        const extNode = msg?.message?.extendedTextMessage;
        const captionText =
          msg?.message?.imageMessage?.caption ||
          msg?.message?.videoMessage?.caption ||
          msg?.message?.documentMessage?.caption ||
          '';
        const cleanTrim = String(rawText || captionText || extNode?.text || '').trim();
        const combinedLinkCandidate = [
          cleanTrim,
          captionText,
          extNode?.matchedText || '',
          extNode?.canonicalUrl || '',
        ]
          .filter(Boolean)
          .join(' ')
          .trim();
        const commandsMap = rt.loader.loadAllFolderCommands().commandsMap;

        // 1. TicTacToe in-game moves (1-9 or surrender)
        if (allowInteractiveHooks && (/^[1-9]$/.test(cleanTrim) || /^(surrender|give up)$/i.test(cleanTrim))) {
          const ttt = commandsMap.get('tictactoe');
          if (ttt && typeof ttt.handleTicTacToeMove === 'function') {
            const moved = await ttt.handleTicTacToeMove(proxiedSock, msg, extra);
            if (moved) return true;
          }
        }

        // 2. Group passive moderation protections & chatbot
        if (isGroup && !msg?.key?.fromMe) {
          const gs = rt.database.getGroupSettings(remoteJid);
          const anyGroupModEnabled = Boolean(
            gs.antilink ||
              gs.antibadword ||
              gs.antisticker ||
              gs.antitoxic ||
              gs.antitag ||
              gs.antimention ||
              gs.antigroupmention ||
              gs.antigroupstatus ||
              gs.antiSpam ||
              gs.antibot
          );

          let isSenderAdmin = false;
          let participants: any[] = [];
          if (anyGroupModEnabled && proxiedSock?.groupMetadata) {
            try {
              const meta = await proxiedSock.groupMetadata(remoteJid);
              participants = Array.isArray(meta?.participants) ? meta.participants : [];
              const sNum = normalizeNum(senderJid);
              const rawNum = normalizeNum(rawSenderJid);
              const partNum = normalizeNum(msg?.key?.participant);
              isSenderAdmin = participants.some((p: any) => {
                if (p.admin !== 'admin' && p.admin !== 'superadmin') return false;
                const pIdNum = normalizeNum(p.id);
                const pPhoneNum = normalizeNum(p.phoneNumber);
                const pLidNum = normalizeNum(p.lid);
                return (
                  p.id === senderJid ||
                  p.id === rawSenderJid ||
                  p.id === msg?.key?.participant ||
                  (sNum && (pIdNum === sNum || pPhoneNum === sNum || pLidNum === sNum)) ||
                  (rawNum && (pIdNum === rawNum || pPhoneNum === rawNum || pLidNum === rawNum)) ||
                  (partNum && (pIdNum === partNum || pPhoneNum === partNum || pLidNum === partNum))
                );
              });
            } catch {}
          }

          const sNum = normalizeNum(senderJid);
          const configuredOwners = (Array.isArray(rt.config.ownerNumber)
            ? rt.config.ownerNumber
            : [rt.config.ownerNumber]
          ).map(normalizeNum);
          const isExempt = Boolean(
            isSenderAdmin ||
              (sNum && configuredOwners.includes(sNum)) ||
              (botNum && sNum === botNum)
          );

          if (anyGroupModEnabled && !isExempt) {
            // Antigroupstatus
            if (gs.antigroupstatus && (msg?.message?.groupStatusMentionMessage || msg?.message?.statusMentionMessage)) {
              return enforceGroupAction(proxiedSock, remoteJid, msg, senderJid, gs.antigroupstatusAction || 'delete', 'Group status not allowed', participants);
            }

            // Antisticker & Anti-Sticker Spam
            if (gs.antisticker && msg?.message?.stickerMessage) {
              const stAction: 'delete' | 'kick' | 'warn' =
                gs.antistickerAction === 'kick' || gs.antistickerAction === 'warn'
                  ? gs.antistickerAction
                  : 'delete';
              if (gs.antistickerMode === 'spam') {
                const stKey = `${remoteJid}::${sNum || senderJid}`;
                const now = Date.now();
                const recent = (stickerSpamTracker.get(stKey) || []).filter((t) => now - t < 10_000);
                recent.push(now);
                stickerSpamTracker.set(stKey, recent);
                if (recent.length >= 3) {
                  stickerSpamTracker.set(stKey, []);
                  return enforceGroupAction(proxiedSock, remoteJid, msg, senderJid, stAction, 'Sticker spam is not allowed', participants);
                }
              } else {
                return enforceGroupAction(proxiedSock, remoteJid, msg, senderJid, stAction, 'Stickers are not allowed', participants);
              }
            }

            // Antilink (catches WhatsApp invites, Telegram, Discord, shortlinks, HTTP/WWW URLs in text, captions, or link previews)
            if (gs.antilink && combinedLinkCandidate && containsProhibitedGroupLink(combinedLinkCandidate)) {
              return enforceGroupAction(proxiedSock, remoteJid, msg, senderJid, gs.antilinkAction || 'delete', 'Links are not allowed', participants);
            }

            // Antibadword / Antitoxic
            if ((gs.antibadword || gs.antitoxic) && cleanTrim) {
              const lower = cleanTrim.toLowerCase();
              const customWords: string[] = Array.isArray(gs.badWords) ? gs.badWords : [];
              const mergedList = Array.from(new Set([...DEFAULT_BAD_WORDS, ...customWords]));
              if (mergedList.some((w) => new RegExp(`\\b${String(w).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(lower))) {
                return enforceGroupAction(proxiedSock, remoteJid, msg, senderJid, gs.antibadwordAction || 'delete', 'Inappropriate language', participants);
              }
            }

            // Antitag / Antigroupmention
            const mentions =
              msg?.message?.extendedTextMessage?.contextInfo?.mentionedJid ||
              msg?.message?.imageMessage?.contextInfo?.mentionedJid ||
              msg?.message?.videoMessage?.contextInfo?.mentionedJid ||
              [];
            if (
              (gs.antitag || gs.antimention || gs.antigroupmention) &&
              Array.isArray(mentions) &&
              mentions.length >= Math.max(5, Math.floor((participants.length || 10) * 0.5))
            ) {
              const act = gs.antitagAction || gs.antigroupmentionAction || 'delete';
              return enforceGroupAction(proxiedSock, remoteJid, msg, senderJid, act, 'Mass tagging is not allowed', participants);
            }

            // Antispam
            if (gs.antiSpam && cleanTrim) {
              const key = `${remoteJid}::${sNum || senderJid}`;
              const now = Date.now();
              const rec = spamTracker.get(key) || { timestamps: [], lastText: '', repeatCount: 0 };
              rec.timestamps = rec.timestamps.filter((t) => now - t < 8000);
              rec.timestamps.push(now);
              if (rec.lastText === cleanTrim) {
                rec.repeatCount += 1;
              } else {
                rec.lastText = cleanTrim;
                rec.repeatCount = 1;
              }
              if (spamTracker.size > 500) {
                const oldest = spamTracker.keys().next().value;
                if (oldest) spamTracker.delete(oldest);
              }
              spamTracker.set(key, rec);
              if (rec.timestamps.length >= 5 || rec.repeatCount >= 3) {
                rec.timestamps = [];
                rec.repeatCount = 0;
                return enforceGroupAction(proxiedSock, remoteJid, msg, senderJid, gs.antiSpamAction || 'warn', 'Spam detected', participants);
              }
            }
          }

          // Chatbot (reply or @mention of bot)
          if (allowInteractiveHooks && gs.chatbot && cleanTrim) {
            const cb = commandsMap.get('chatbot');
            const ctx = msg?.message?.extendedTextMessage?.contextInfo;
            const mentioned = ctx?.mentionedJid || [];
            const botMentioned = mentioned.some((j: string) => normalizeNum(j) === botNum || j === sock?.user?.lid);
            const repliedToBot = ctx?.participant && (normalizeNum(ctx.participant) === botNum || ctx.participant === sock?.user?.lid);
            if ((botMentioned || repliedToBot) && cb && typeof cb.handleChat === 'function') {
              await withTimeout(Promise.resolve(cb.handleChat(proxiedSock, msg, cleanTrim, senderJid)), 15_000, 'Chatbot hook timeout');
              return true;
            }
          }
        }

        // 3. Auto-reply triggers (only if triggers exist and interactive hooks allowed)
        if (allowInteractiveHooks) {
          const triggers = rt.database.getGlobalSetting('autoreply_triggers');
          if (triggers && Object.keys(triggers).length > 0) {
            const ar = commandsMap.get('autoreply');
            if (ar && typeof ar.handleMessage === 'function') {
              await withTimeout(Promise.resolve(ar.handleMessage(proxiedSock, msg, extra)), 12_000, 'Autoreply hook timeout');
            }
          }

          // 4. First-message auto-responder (private chat when configured)
          const fm = commandsMap.get('firstmessage');
          if (!isGroup && fm && typeof fm.handleMessage === 'function' && rt.database.getGlobalSetting('firstmessage_enabled')) {
            await withTimeout(Promise.resolve(fm.handleMessage(proxiedSock, msg, extra)), 12_000, 'Firstmessage hook timeout');
          }
        }

        // 5. Anti-viewonce auto-forward
        const avo = commandsMap.get('antiviewonce');
        const hasVo = Boolean(
          msg?.message?.viewOnceMessage ||
            msg?.message?.viewOnceMessageV2 ||
            msg?.message?.viewOnceMessageV2Extension ||
            msg?.message?.imageMessage?.viewOnce ||
            msg?.message?.videoMessage?.viewOnce ||
            msg?.message?.audioMessage?.viewOnce
        );
        if (avo && typeof avo.handleMessage === 'function' && hasVo) {
          await withTimeout(Promise.resolve(avo.handleMessage(proxiedSock, msg, extra)), 15_000, 'Anti-viewonce hook timeout');
        }

        return false;
      }
    );
  } catch {
    return false;
  }
}

export async function runGroupParticipantsHooks(options: {
  sock: any;
  update: { id: string; participants: any[]; action: string };
  ownerPhone?: string;
  onMessageSent?: (sentId: string, text: string) => void;
}): Promise<void> {
  try {
    const rt = getRuntime();
    const { sock, update, ownerPhone, onMessageSent } = options;
    const groupId = update?.id;
    if (!groupId || !groupId.endsWith('@g.us')) return;

    invalidateGroupMetadataCache(groupId);

    const gs = rt.database.getGroupSettings(groupId);
    if (!gs.antifake && !gs.welcome && !gs.goodbye) return;

    const proxiedSock = wrapSocketForTracking(sock, onMessageSent, [], undefined, false);
    const botNum = normalizeNum(sock?.user?.id || ownerPhone);
    const sessionNumber = normalizeNum(ownerPhone || botNum) || 'primary';

    let groupMetadata: any = null;
    try {
      if (proxiedSock?.groupMetadata) {
        groupMetadata = await proxiedSock.groupMetadata(groupId);
      }
    } catch {}

    await rt.sessionContext.runWithSession(
      { number: sessionNumber, sock: proxiedSock, getSock: () => proxiedSock },
      async () => {
        const isJoinAction = update.action === 'add' || update.action === 'invite';
        const isLeaveAction = update.action === 'remove' || update.action === 'leave';

        if (isJoinAction && gs.antifake) {
          const af = rt.loader.loadAllFolderCommands().commandsMap.get('antifake');
          if (af && typeof af.handleGroupUpdate === 'function') {
            await af.handleGroupUpdate(proxiedSock, update, { groupMetadata });
          }
        }

        const participantEntries = (update.participants || [])
          .map((p: any) => {
            if (typeof p === 'string') return { id: p, phoneNumber: '', lid: p.endsWith('@lid') ? p : '' };
            return {
              id: p?.id || p?.jid || p?.participant || p?.phoneNumber || '',
              phoneNumber: p?.phoneNumber || (typeof p?.id === 'string' && p.id.endsWith('@s.whatsapp.net') ? p.id : ''),
              lid: p?.lid || (typeof p?.id === 'string' && p.id.endsWith('@lid') ? p.id : ''),
            };
          })
          .filter((entry: any) => Boolean(entry.id));

        if (!participantEntries.length) return;

        const mergedParticipants = [
          ...(Array.isArray(groupMetadata?.participants) ? groupMetadata.participants : []),
          ...participantEntries,
        ];

        const fetchAvatarBuffer = async (targetJid: string): Promise<Buffer | null> => {
          try {
            if (typeof proxiedSock?.profilePictureUrl !== 'function') return null;
            const url = await proxiedSock.profilePictureUrl(targetJid, 'image').catch(() => null);
            if (!url || typeof url !== 'string') return null;
            const resp = await axios.get(url, { responseType: 'arraybuffer', timeout: 4500 });
            const buf = Buffer.from(resp.data);
            return buf.length > 0 ? buf : null;
          } catch {
            return null;
          }
        };

        const sessionPrefs = botDb.getSessionFeaturePrefs(ownerPhone || botNum);
        const effectiveBotName = sessionPrefs.customBotName || botDb.getSettings().bot_name || 'MR ALI MD';
        const memberCount = Array.isArray(groupMetadata?.participants) ? groupMetadata.participants.length : 0;

        if (isJoinAction && gs.welcome) {
          const groupName = groupMetadata?.subject || 'this group';
          const template = gs.welcomeMessage?.trim() || '👋 Welcome @user to *@group*!';
          for (const entry of participantEntries) {
            const directPn = entry.phoneNumber ? normalizePnJid(entry.phoneNumber) : '';
            const pnJid =
              directPn && directPn.endsWith('@s.whatsapp.net')
                ? directPn
                : await resolvePnJid(proxiedSock, entry.id, mergedParticipants);
            const memberPhone = pnJid.split('@')[0];
            const tag = `@${memberPhone}`;
            const text = template
              .replace(/@user|\{user\}/gi, tag)
              .replace(/@group|\{group\}/gi, groupName);
            const mentionJids = Array.from(new Set([pnJid, entry.id].filter(Boolean)));
            try {
              const avatarBuf = (await fetchAvatarBuffer(pnJid)) || (entry.id !== pnJid ? await fetchAvatarBuffer(entry.id) : null);
              const cardBuf = await generateMemberCard({
                type: 'welcome',
                memberName: tag,
                memberPhone,
                groupName,
                memberCount,
                botName: effectiveBotName,
                avatarBuffer: avatarBuf,
              });
              await proxiedSock.sendMessage(groupId, {
                image: cardBuf,
                caption: text,
                mentions: mentionJids,
              });
            } catch {
              await proxiedSock.sendMessage(groupId, { text, mentions: mentionJids });
            }
          }
        } else if (isLeaveAction && gs.goodbye) {
          const groupName = groupMetadata?.subject || 'this group';
          const template = gs.goodbyeMessage?.trim() || '👋 Goodbye @user from *@group*.';
          for (const entry of participantEntries) {
            const directPn = entry.phoneNumber ? normalizePnJid(entry.phoneNumber) : '';
            const pnJid =
              directPn && directPn.endsWith('@s.whatsapp.net')
                ? directPn
                : await resolvePnJid(proxiedSock, entry.id, mergedParticipants);
            const memberPhone = pnJid.split('@')[0];
            const tag = `@${memberPhone}`;
            const text = template
              .replace(/@user|\{user\}/gi, tag)
              .replace(/@group|\{group\}/gi, groupName);
            const mentionJids = Array.from(new Set([pnJid, entry.id].filter(Boolean)));
            try {
              const avatarBuf = (await fetchAvatarBuffer(pnJid)) || (entry.id !== pnJid ? await fetchAvatarBuffer(entry.id) : null);
              const cardBuf = await generateMemberCard({
                type: 'goodbye',
                memberName: tag,
                memberPhone,
                groupName,
                memberCount,
                botName: effectiveBotName,
                avatarBuffer: avatarBuf,
              });
              await proxiedSock.sendMessage(groupId, {
                image: cardBuf,
                caption: text,
                mentions: mentionJids,
              });
            } catch {
              await proxiedSock.sendMessage(groupId, { text, mentions: mentionJids });
            }
          }
        }
      }
    );
  } catch (err: any) {
    console.warn(`[groupParticipantsHook] ${err?.message || err}`);
  }
}
