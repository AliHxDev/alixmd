import { createRequire } from 'module';
import path from 'path';
import * as baileysModule from '@whiskeysockets/baileys';
import { botDb } from '../server/db.ts';
import { formatUptime } from '../utils/format.ts';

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

function getRuntime(): RuntimeBundle {
  if (cachedRuntime) return cachedRuntime;
  const runtimeRoot = path.resolve(process.cwd(), 'src', 'bot-runtime');
  const baileysBridge = require(path.join(runtimeRoot, 'lib', 'baileysBridge.cjs'));
  baileysBridge.setBaileys(baileysModule);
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

export function recordGroupActivity(chatId: string, senderJid: string): void {
  try {
    if (chatId && chatId.endsWith('@g.us') && senderJid) {
      getRuntime().groupstats.recordMessage(chatId, senderJid);
    }
  } catch {}
}

function wrapSocketForTracking(sock: any, onMessageSent?: (sentId: string, text: string) => void) {
  if (!sock) return sock;
  return new Proxy(sock, {
    get(target, prop, receiver) {
      if (prop === 'sendMessage') {
        return async (jid: string, content: any, sendOpts?: any) => {
          const sent = await target.sendMessage(jid, content, sendOpts);
          if (sent?.key?.id && onMessageSent) {
            const textPreview =
              typeof content?.text === 'string'
                ? content.text
                : typeof content?.caption === 'string'
                ? content.caption
                : '[Media Response]';
            onMessageSent(sent.key.id, textPreview);
          }
          return sent;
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
    msg,
    args,
    commandName,
    rawText,
    remoteJid,
    senderJid,
    senderName,
    ownerPhone,
    prefix,
    botName,
    ownerName,
    uptimeSec,
    onMessageSent,
  } = options;

  const isGroup = Boolean(remoteJid && remoteJid.endsWith('@g.us'));
  const senderNum = normalizeNum(senderJid);
  const botNum = normalizeNum(sock?.user?.id || ownerPhone);

  const configuredOwners = (Array.isArray(rt.config.ownerNumber)
    ? rt.config.ownerNumber
    : [rt.config.ownerNumber]
  ).map(normalizeNum);
  const sudoNums = [
    ...(rt.config.sudoNumbers || []).map(normalizeNum),
    ...(rt.database.getSudoUsers() || []).map(normalizeNum),
  ];

  const isGlobalOwner = Boolean(senderNum && configuredOwners.includes(senderNum));
  const isOwner = Boolean(
    msg?.key?.fromMe ||
      isGlobalOwner ||
      (botNum && senderNum && botNum === senderNum)
  );
  const isSudo = Boolean(isOwner || (senderNum && sudoNums.includes(senderNum)));

  let groupMetadata: any = null;
  let participants: any[] = [];
  let isAdmin = false;
  let isBotAdmin = false;

  if (isGroup && sock?.groupMetadata) {
    try {
      groupMetadata = await sock.groupMetadata(remoteJid);
      participants = Array.isArray(groupMetadata?.participants) ? groupMetadata.participants : [];
      const botLidNum = normalizeNum(sock?.user?.lid);

      for (const p of participants) {
        const pAdm = p.admin === 'admin' || p.admin === 'superadmin';
        if (!pAdm) continue;
        const pIdNum = normalizeNum(p.id);
        const pPhoneNum = normalizeNum(p.phoneNumber);
        const pLidNum = normalizeNum(p.lid);
        if (
          p.id === senderJid ||
          (senderNum && (pIdNum === senderNum || pPhoneNum === senderNum || pLidNum === senderNum))
        ) {
          isAdmin = true;
        }
        if (
          (botNum && (pIdNum === botNum || pPhoneNum === botNum)) ||
          (botLidNum && (pLidNum === botLidNum || pIdNum === botLidNum))
        ) {
          isBotAdmin = true;
        }
      }
    } catch {}
  }

  const proxiedSock = wrapSocketForTracking(sock, onMessageSent);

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
    const sent = await proxiedSock.sendMessage(remoteJid, payload, { quoted: msg, ...(replyOpts || {}) });
    return sent;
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
    sender: senderJid,
    senderJid,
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

  const result = await rt.sessionContext.runWithSession(
    {
      number: sessionNumber,
      sock: proxiedSock,
      getSock: () => proxiedSock,
    },
    async () => cmd.execute(proxiedSock, msg, args, extra)
  );

  if (typeof result === 'string' && result.trim() && capturedText === null && !proxiedSock?.sendMessage) {
    return result;
  }
  return capturedText;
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
  onMessageSent?: (sentId: string, text: string) => void;
}): Promise<boolean> {
  try {
    const rt = getRuntime();
    const { sock, msg, remoteJid, senderJid, senderName, ownerPhone, prefix, botName, ownerName, rawText, onMessageSent } = options;
    const proxiedSock = wrapSocketForTracking(sock, onMessageSent);
    const botNum = normalizeNum(sock?.user?.id || ownerPhone);
    const sessionNumber = normalizeNum(ownerPhone || botNum) || 'primary';
    const isGroup = Boolean(remoteJid && remoteJid.endsWith('@g.us'));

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
        const cleanTrim = String(rawText || '').trim();

        // 1. TicTacToe in-game moves (1-9 or surrender)
        if (/^[1-9]$/.test(cleanTrim) || /^(surrender|give up)$/i.test(cleanTrim)) {
          const ttt = rt.loader.loadAllFolderCommands().commandsMap.get('tictactoe');
          if (ttt && typeof ttt.handleTicTacToeMove === 'function') {
            const moved = await ttt.handleTicTacToeMove(proxiedSock, msg, extra);
            if (moved) return true;
          }
        }

        // 2. Auto-reply triggers (only if triggers exist)
        const triggers = rt.database.getGlobalSetting('autoreply_triggers');
        if (triggers && Object.keys(triggers).length > 0) {
          const ar = rt.loader.loadAllFolderCommands().commandsMap.get('autoreply');
          if (ar && typeof ar.handleMessage === 'function') {
            await ar.handleMessage(proxiedSock, msg, extra);
          }
        }

        // 3. First-message auto-responder (private chat when configured)
        const fm = rt.loader.loadAllFolderCommands().commandsMap.get('firstmessage');
        if (!isGroup && fm && typeof fm.handleMessage === 'function' && rt.database.getGlobalSetting('firstmessage_enabled')) {
          await fm.handleMessage(proxiedSock, msg, extra);
        }

        // 4. Anti-viewonce auto-forward
        const avo = rt.loader.loadAllFolderCommands().commandsMap.get('antiviewonce');
        if (avo && typeof avo.handleMessage === 'function' && (msg?.message?.viewOnceMessage || msg?.message?.viewOnceMessageV2)) {
          await avo.handleMessage(proxiedSock, msg, extra);
        }

        return false;
      }
    );
  } catch {
    return false;
  }
}
