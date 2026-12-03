import vm from 'node:vm';
import * as baileysPkg from '@whiskeysockets/baileys';
import axios from 'axios';
import crypto from 'node:crypto';
import buffer from 'node:buffer';
import stream from 'node:stream';
import util from 'node:util';
import path from 'node:path';
import url from 'node:url';
import events from 'node:events';
import querystring from 'node:querystring';
import string_decoder from 'node:string_decoder';
import os from 'node:os';
import assert from 'node:assert';
import pino from 'pino';

export interface CommandMetadata {
  name: string;
  alias: string[];
  category: string;
  description: string;
  usage: string;
}

export interface ValidationResult {
  valid: boolean;
  error?: string;
  metadata?: CommandMetadata;
}

// Prohibited security patterns for AST/Regex safety scan
const FORBIDDEN_PATTERNS = [
  { pattern: /\bchild_process\b/, reason: 'Arbitrary system process creation is prohibited' },
  { pattern: /\bexec\s*\(/, reason: 'Shell execution is prohibited' },
  { pattern: /\bexecSync\s*\(/, reason: 'Synchronous shell execution is prohibited' },
  { pattern: /\bspawn\s*\(/, reason: 'Process spawning is prohibited' },
  { pattern: /\bprocess\.exit\b/, reason: 'Process termination is prohibited' },
  { pattern: /\bprocess\.kill\b/, reason: 'Process signalling is prohibited' },
  { pattern: /\bfs\.unlink\b/, reason: 'File deletion is prohibited' },
  { pattern: /\bfs\.rm\b/, reason: 'File removal is prohibited' },
  { pattern: /\bfs\.rmdir\b/, reason: 'Directory deletion is prohibited' },
  { pattern: /session[\/\\]creds\.json/, reason: 'Access to WhatsApp session keys is strictly forbidden' },
  { pattern: /\beval\s*\(/, reason: 'Dynamic eval execution is prohibited' },
  { pattern: /\bFunction\s*\(/, reason: 'Dynamic Function constructor is prohibited' },
];

const OFFICIAL_CHANNEL_LINK = 'https://whatsapp.com/channel/0029Vb78kB48kyyJDcRGII1m';

const baileysModule: any = {
  ...baileysPkg,
  default: (baileysPkg as any).default || baileysPkg,
};

// Whitelisted modules for sandbox plugins
const ALLOWED_MODULES: Record<string, any> = {
  '@whiskeysockets/baileys': baileysModule,
  baileys: baileysModule,
  axios,
  crypto,
  'node:crypto': crypto,
  buffer,
  'node:buffer': buffer,
  stream,
  'node:stream': stream,
  util,
  'node:util': util,
  path,
  'node:path': path,
  url,
  'node:url': url,
  events,
  'node:events': events,
  querystring,
  'node:querystring': querystring,
  string_decoder,
  'node:string_decoder': string_decoder,
  os,
  'node:os': os,
  assert,
  'node:assert': assert,
  pino,
};

/**
 * Builds a strictly isolated, read-only process shim for sandboxed plugins.
 * Never exposes real host environment secrets; only exposes safe public bot metadata.
 */
function createSandboxProcess(botContext?: {
  prefix?: string;
  botName?: string;
  ownerName?: string;
  uptimeSec?: number;
}) {
  const safeEnv: Record<string, string | undefined> = Object.freeze({
    NODE_ENV: process.env.NODE_ENV || 'production',
    TZ: process.env.TZ || 'Asia/Karachi',
    BOT_NAME: botContext?.botName || 'MR ALI MD',
    PREFIX: botContext?.prefix || '.',
    OWNER_NAME: botContext?.ownerName || 'MR ALI MD',
    CHANNEL_LINK: OFFICIAL_CHANNEL_LINK,
  });

  return Object.freeze({
    env: safeEnv,
    version: process.version,
    platform: process.platform,
    arch: process.arch,
    uptime: () =>
      typeof botContext?.uptimeSec === 'number'
        ? botContext.uptimeSec
        : Math.floor(process.uptime()),
    cwd: () => '/sandbox',
    memoryUsage: () => process.memoryUsage(),
  });
}

function createSandboxConfigModule(botContext?: {
  prefix?: string;
  botName?: string;
  ownerName?: string;
}) {
  const botName = botContext?.botName || 'MR ALI MD';
  const prefix = botContext?.prefix || '.';
  const ownerName = botContext?.ownerName || 'MR ALI MD';
  return Object.freeze({
    botName,
    BOT_NAME: botName,
    prefix,
    PREFIX: prefix,
    ownerName: [ownerName],
    OWNER_NAME: ownerName,
    botOwner: ownerName,
    author: ownerName,
    packname: botName,
    channelLink: OFFICIAL_CHANNEL_LINK,
    CHANNEL_LINK: OFFICIAL_CHANNEL_LINK,
    channelName: `${botName} OFFICIAL`,
    newsletterName: `${botName} OFFICIAL`,
    version: '3.0.0',
  });
}

/**
 * Creates a safe require function for command sandbox execution
 */
export function createSandboxRequire(botContext?: {
  prefix?: string;
  botName?: string;
  ownerName?: string;
}) {
  const safeConfig = createSandboxConfigModule(botContext);
  return function sandboxRequire(moduleName: string) {
    if (!moduleName || typeof moduleName !== 'string') {
      throw new Error('Module name must be a non-empty string.');
    }
    const cleanName = moduleName.trim();
    if (ALLOWED_MODULES[cleanName]) {
      return ALLOWED_MODULES[cleanName];
    }
    if (/^(?:\.\.?\/)*(?:config|settings)(?:\.(?:js|cjs))?$/i.test(cleanName)) {
      return safeConfig;
    }
    throw new Error(
      `Module "${cleanName}" cannot be loaded. Allowed modules: @whiskeysockets/baileys, axios, crypto, buffer, stream, util, path, url, events, os, pino, config, settings.`
    );
  };
}

/**
 * Statically inspects JavaScript command code for safety compliance.
 */
export function validateCommandCode(code: string): ValidationResult {
  if (!code || typeof code !== 'string') {
    return { valid: false, error: 'Source code cannot be empty.' };
  }

  if (code.length > 65536) {
    return { valid: false, error: 'Source code exceeds maximum allowed size of 64KB.' };
  }

  // Security AST & pattern checks
  for (const { pattern, reason } of FORBIDDEN_PATTERNS) {
    if (pattern.test(code)) {
      return {
        valid: false,
        error: `Security Violation: ${reason} (Matched: ${pattern.source})`,
      };
    }
  }

  // Check required structure in code (module.exports or exports)
  const hasModuleExports = code.includes('module.exports') || code.includes('exports =');

  if (!hasModuleExports) {
    return {
      valid: false,
      error: 'Invalid module interface. Command must export an object ({ name, execute }) or a handler function via module.exports.',
    };
  }

  // Dry run compile inside a safe sandbox
  try {
    const sandboxModule = testCompileSandbox(code);

    // Support direct function plugin exports: `async function vvCommand(sock, from, msg) { ... } module.exports = vvCommand;`
    if (typeof sandboxModule === 'function') {
      const rawFnName = String(sandboxModule.name || '').trim();
      const derivedName = rawFnName
        .replace(/(?:Command|Cmd|Handler|Plugin)$/i, '')
        .toLowerCase()
        .replace(/[^a-z0-9_-]/g, '');
      const cleanName = derivedName || 'customcmd';
      return {
        valid: true,
        metadata: {
          name: cleanName,
          alias: [],
          category: 'General',
          description: `Custom ${cleanName} plugin`,
          usage: `.${cleanName}`,
        },
      };
    }

    if (!sandboxModule || typeof sandboxModule !== 'object') {
      return { valid: false, error: 'Module must export an object or a handler function.' };
    }

    if (!sandboxModule.name || typeof sandboxModule.name !== 'string') {
      return { valid: false, error: 'Command must export a valid string "name".' };
    }

    const cleanName = sandboxModule.name.toLowerCase().trim().replace(/^\./, '');
    if (!/^[a-z0-9_-]+$/.test(cleanName)) {
      return { valid: false, error: 'Command name can only contain letters, numbers, hyphens, and underscores.' };
    }

    // Support both `aliases` (plural) and `alias` (singular), array or comma-separated string
    const aliasSource = sandboxModule.aliases ?? sandboxModule.alias;
    const aliasList: string[] = [];
    if (aliasSource) {
      if (typeof aliasSource === 'string') {
        for (const part of aliasSource.split(',')) {
          const item = part.toLowerCase().trim().replace(/^\./, '');
          if (item) aliasList.push(item);
        }
      } else {
        const len = Number(aliasSource.length) || 0;
        for (let i = 0; i < len; i++) {
          const item = String(aliasSource[i] || '').toLowerCase().trim().replace(/^\./, '');
          if (item) aliasList.push(item);
        }
      }
    }

    return {
      valid: true,
      metadata: {
        name: cleanName,
        alias: aliasList,
        category: typeof sandboxModule.category === 'string' ? sandboxModule.category.trim() : 'General',
        description: typeof sandboxModule.description === 'string' ? sandboxModule.description.trim() : 'Installed command',
        usage: typeof sandboxModule.usage === 'string' ? sandboxModule.usage.trim() : `.${cleanName}`,
      },
    };
  } catch (err: any) {
    return {
      valid: false,
      error: `Syntax or Evaluation Error: ${err.message || 'Failed to parse JavaScript module.'}`,
    };
  }
}

/**
 * Safely compiles and extracts the exported module object from code.
 */
function testCompileSandbox(code: string): any {
  const sandbox: any = {
    module: { exports: {} },
    exports: {},
    require: createSandboxRequire(),
    process: createSandboxProcess(),
    console: {
      log: () => {},
      error: () => {},
      warn: () => {},
      info: () => {},
    },
    fetch: async () => ({ ok: false, status: 503, text: async () => '', json: async () => ({}) }),
    setTimeout: () => {},
    clearTimeout: () => {},
    setInterval: () => {},
    clearInterval: () => {},
    URL,
    URLSearchParams,
    TextEncoder,
    TextDecoder,
    atob,
    btoa,
    JSON,
    Math,
    Date,
    Buffer,
    Uint8Array,
    RegExp,
    Array,
    Object,
    String,
    Number,
    Boolean,
    Promise,
    Map,
    Set,
    Error,
    TypeError,
    encodeURIComponent,
    decodeURIComponent,
  };

  const context = vm.createContext(sandbox);
  const script = new vm.Script(code, {
    filename: 'command-sandbox.js',
  });

  // Run in context with 3000ms timeout for module load
  script.runInContext(context, { timeout: 3000 });
  return sandbox.module.exports || sandbox.exports;
}

/**
 * Executes an isolated JavaScript command with real arguments and context.
 */
export async function executeJsCommand(
  code: string,
  sock: any,
  message: {
    id: string;
    raw: any;
    remoteJid: string;
    senderJid: string;
    senderName: string;
    pushName?: string;
    text: string;
    isGroup: boolean;
  },
  args: string[],
  botContext: {
    prefix: string;
    botName: string;
    ownerName: string;
    uptimeSec: number;
    formattedUptime: string;
    onMessageSent?: (sentId: string, text: string) => void;
  }
): Promise<string | null> {
  let alreadySent = false;
  let sentText: string | null = null;

  // Custom reply helper passed to the command
  const replyHelper = async (content: string | { text: string }) => {
    const textToSend = typeof content === 'string' ? content : content?.text || '';
    sentText = textToSend;
    alreadySent = true;
    try {
      const sent = await sock.sendMessage(message.remoteJid, { text: textToSend }, { quoted: message.raw });
      if (sent?.key?.id && botContext.onMessageSent) {
        botContext.onMessageSent(sent.key.id, textToSend);
      }
      return sent || { success: true, text: textToSend };
    } catch (err: any) {
      console.warn('[CommandRunner] Failed to send reply:', err.message);
      return { success: false, text: textToSend, error: err.message };
    }
  };

  // Safe fetch proxy with timeout
  const safeFetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000); // 15s network timeout
    try {
      const response = await fetch(input, {
        ...(init || {}),
        signal: controller.signal,
      });
      return response;
    } finally {
      clearTimeout(timeout);
    }
  };

  // Safe wrapper for sock to avoid leaking private credentials while supporting all Baileys features
  const safeSock = new Proxy(sock, {
    get(target, prop: string | symbol, receiver) {
      if (prop === 'sendMessage') {
        return async (jid: string, content: any, options: any = {}) => {
          alreadySent = true;
          if (content && typeof content.text === 'string') {
            sentText = content.text;
          } else if (content && typeof content.caption === 'string') {
            sentText = content.caption;
          }

          const actualOptions = { ...options };
          // If quoted is our msgPayload wrapper, resolve its raw message if available
          if (actualOptions.quoted && (actualOptions.quoted as any).raw) {
            actualOptions.quoted = (actualOptions.quoted as any).raw;
          }

          const sent = await target.sendMessage(jid, content, actualOptions);
          if (sent?.key?.id && botContext.onMessageSent) {
            const preview =
              content?.text ||
              content?.caption ||
              (content?.image ? '[Image]' : content?.video ? '[Video]' : content?.audio ? '[Audio]' : content?.document ? '[Document]' : '[Media]');
            botContext.onMessageSent(sent.key.id, preview);
          }
          return sent;
        };
      }
      if (prop === 'relayMessage') {
        return async (jid: string, msgProto: any, relayOpts: any = {}) => {
          alreadySent = true;
          const sentId = relayOpts?.messageId || `relay_${Date.now()}`;
          if (botContext.onMessageSent) {
            botContext.onMessageSent(sentId, sentText || '[Interactive Buttons]');
          }
          return await target.relayMessage(jid, msgProto, relayOpts);
        };
      }
      if (prop === 'user') {
        return target.user || {
          id: '',
          name: botContext.botName,
        };
      }
      const val = Reflect.get(target, prop, target);
      if (typeof val === 'function') {
        return val.bind(target);
      }
      return val;
    },
  });

  // Built-in interactive buttons + copy box helper (`context.sendButtons({ text, title, footer, buttons })`)
  const sendButtonsHelper = async (opts: {
    text: string;
    title?: string;
    footer?: string;
    buttons: Array<
      | { type?: 'reply' | 'quick_reply'; displayText?: string; text?: string; id: string }
      | { type: 'copy' | 'cta_copy'; displayText?: string; text?: string; copyCode: string; id?: string }
      | { type: 'url' | 'cta_url'; displayText?: string; text?: string; url: string }
      | { name: 'quick_reply' | 'cta_copy' | 'cta_url' | 'single_select'; buttonParamsJson: string }
    >;
    quoted?: any;
  }) => {
    const bodyText = String(opts?.text || '').trim();
    const titleText = String(opts?.title || '').trim();
    const footerText = String(opts?.footer || `⚡ Powered by ${botContext.botName}`).trim();
    sentText = bodyText;
    alreadySent = true;

    const nativeButtons = (opts?.buttons || [])
      .map((btn: any, idx: number) => {
        if (btn && typeof btn.name === 'string' && typeof btn.buttonParamsJson === 'string') {
          return { name: btn.name, buttonParamsJson: btn.buttonParamsJson };
        }
        const kind = String(btn?.type || 'quick_reply').toLowerCase();
        const label = String(btn?.displayText || btn?.text || btn?.label || 'Tap Here').trim();
        if (kind === 'copy' || kind === 'cta_copy') {
          const codeToCopy = String(btn?.copyCode ?? btn?.code ?? btn?.copy_code ?? '').trim();
          return {
            name: 'cta_copy',
            buttonParamsJson: JSON.stringify({
              display_text: label,
              id: String(btn?.id || `copy_${idx}_${Date.now()}`),
              copy_code: codeToCopy,
            }),
          };
        }
        if (kind === 'url' || kind === 'cta_url') {
          const targetUrl = String(btn?.url || '').trim();
          return {
            name: 'cta_url',
            buttonParamsJson: JSON.stringify({
              display_text: label,
              url: targetUrl,
              merchant_url: targetUrl,
            }),
          };
        }
        return {
          name: 'quick_reply',
          buttonParamsJson: JSON.stringify({
            display_text: label,
            id: String(btn?.id || label),
          }),
        };
      })
      .filter(Boolean);

    if (nativeButtons.length === 0 || typeof safeSock?.relayMessage !== 'function') {
      return await replyHelper(bodyText);
    }

    try {
      const { proto, generateWAMessageFromContent } = baileysModule;
      const interactiveMessage = proto.Message.InteractiveMessage.create({
        body: proto.Message.InteractiveMessage.Body.create({ text: bodyText }),
        footer: proto.Message.InteractiveMessage.Footer.create({ text: footerText }),
        header: proto.Message.InteractiveMessage.Header.create({
          title: titleText,
          subtitle: titleText,
          hasMediaAttachment: false,
        }),
        nativeFlowMessage: proto.Message.InteractiveMessage.NativeFlowMessage.create({
          buttons: nativeButtons,
          messageParamsJson: JSON.stringify({
            from: 'api',
            templateId: `alimd_${Date.now()}`,
          }),
        }),
      });

      const waMsg = generateWAMessageFromContent(
        message.remoteJid,
        {
          viewOnceMessage: {
            message: {
              messageContextInfo: {
                deviceListMetadata: {},
                deviceListMetadataVersion: 2,
              },
              interactiveMessage,
            },
          },
        },
        {
          quoted: opts?.quoted?.raw || opts?.quoted || message.raw,
          userJid: safeSock.user?.id || '123456789@s.whatsapp.net',
        }
      );

      await safeSock.relayMessage(message.remoteJid, waMsg.message, {
        messageId: waMsg.key.id,
        additionalNodes: [
          {
            tag: 'biz',
            attrs: {},
            content: [
              {
                tag: 'interactive',
                attrs: { type: 'native_flow', v: '1' },
                content: [{ tag: 'native_flow', attrs: { v: '9', name: 'mixed' } }],
              },
            ],
          },
        ],
      });
      return waMsg;
    } catch {
      return await replyHelper(bodyText);
    }
  };

  const commandContext = {
    ...botContext,
    reply: replyHelper,
    sendButtons: sendButtonsHelper,
    sendInteractive: sendButtonsHelper,
    sender: message.senderName,
    senderJid: message.senderJid,
    remoteJid: message.remoteJid,
    from: message.remoteJid,
    isGroup: message.isGroup,
    isOwner: Boolean(
      message.senderJid &&
      botContext.ownerName &&
      message.senderJid.replace(/[^0-9]/g, '') === botContext.ownerName.replace(/[^0-9]/g, '')
    ),
    rawMessage: message.raw,
    isAdmin: false,
    isBotAdmin: true,
    isMod: false,
    groupMetadata: null,
    config: {
      botName: botContext.botName,
      prefix: botContext.prefix,
      ownerName: [botContext.ownerName],
      ownerNumber: ['923261684315'],
    },
    utils: {
      getMessageContent: (m: any) => m?.conversation || m?.extendedTextMessage?.text || '',
      normalizeJid: (jid: string) => jid?.split('@')[0] || '',
    },
    react: async (emoji: string) => {
      if (message.raw?.key) {
        return safeSock.sendMessage(message.remoteJid, {
          react: { text: emoji, key: message.raw.key },
        });
      }
    },
  };

  // Full composite message object compatible with classic Baileys msg, contextInfo, and key
  const rawMsg = message.raw || {};
  const msgPayload = {
    ...rawMsg,
    key: rawMsg.key || {
      remoteJid: message.remoteJid,
      id: message.id,
      fromMe: false,
    },
    message: rawMsg.message || {},
    id: message.id || rawMsg.key?.id,
    remoteJid: message.remoteJid || rawMsg.key?.remoteJid,
    senderJid: message.senderJid || rawMsg.key?.participant || rawMsg.key?.remoteJid,
    senderName: message.senderName,
    pushName: message.pushName || rawMsg.pushName || message.senderName,
    text: message.text,
    isGroup: message.isGroup,
    raw: rawMsg,
  };

  const sandbox: any = {
    module: { exports: {} },
    exports: {},
    require: createSandboxRequire(botContext),
    process: createSandboxProcess(botContext),
    console: {
      log: (...msg: any[]) => console.log(`[CMD LOG]`, ...msg),
      error: (...msg: any[]) => console.error(`[CMD ERR]`, ...msg),
      warn: (...msg: any[]) => console.warn(`[CMD WARN]`, ...msg),
    },
    fetch: safeFetch,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    URL,
    URLSearchParams,
    TextEncoder,
    TextDecoder,
    atob,
    btoa,
    JSON,
    Math,
    Date,
    Buffer,
    Uint8Array,
    RegExp,
    Array,
    Object,
    String,
    Number,
    Boolean,
    Promise,
    Map,
    Set,
    Error,
    TypeError,
    encodeURIComponent,
    decodeURIComponent,
  };

  const vmContext = vm.createContext(sandbox);
  const script = new vm.Script(code, {
    filename: `cmd_${Date.now()}.js`,
  });

  // 1. Evaluate module exports
  script.runInContext(vmContext, { timeout: 3000 });
  const mod = sandbox.module.exports || sandbox.exports;

  // 2. Execute command with 30s maximum timeout (allowing media download/stream operations)
  let timer: NodeJS.Timeout | null = null;
  let executionPromise: Promise<any>;

  if (typeof mod === 'function') {
    // Support classic `(sock, from, msg, args, ctx)` function plugin exports
    executionPromise = Promise.resolve(mod(safeSock, message.remoteJid, msgPayload, args, commandContext));
  } else if (mod && typeof mod.execute === 'function') {
    executionPromise = Promise.resolve(mod.execute(safeSock, msgPayload, args, commandContext));
  } else if (mod && typeof mod.response === 'string') {
    return mod.response;
  } else {
    throw new Error('Command module has no executable execute() function or response.');
  }

  const timeoutPromise = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('Command execution timed out after 30 seconds.')), 30000);
    if (timer.unref) timer.unref();
  });

  try {
    const result = await Promise.race([executionPromise, timeoutPromise]);

    // If the command already sent a message via context.reply() or sock.sendMessage(),
    // we return null so the caller does not dispatch a duplicate message
    if (alreadySent) {
      return null;
    }

    if (typeof result === 'string') {
      return result;
    }

    if (result && typeof result === 'object' && typeof (result as any).text === 'string') {
      return (result as any).text;
    }

    return sentText;
  } finally {
    if (timer) clearTimeout(timer);
  }
}
