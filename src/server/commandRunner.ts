import vm from 'node:vm';
import { createRequire } from 'node:module';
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
import zlib from 'node:zlib';
import pino from 'pino';
import {
  buildBrandConfig,
  sanitizeBrandText,
  sanitizeOutgoingPayload,
  sanitizeOutgoingMessageProto,
  type BrandConfig,
} from '../bot/brandingSanitizer.ts';
import {
  cleanSessionPhone,
  commandReferencesSessionsOrCluster,
  createUnifiedSessionManagerShim,
  type UnifiedMainServerSessionEntry,
  type UnifiedMainServerSessionsResult,
} from './unifiedSessionFabric.ts';

const hostRequire = createRequire(import.meta.url);

const COMPILED_CMD_SCRIPT_CACHE = new Map<string, vm.Script>();
const MAX_COMPILED_CMD_SCRIPTS = 500;

function getOrCompileWrappedCjsScript(rawCode: string, filename: string): vm.Script {
  const hash = crypto.createHash('sha256').update(rawCode, 'utf8').digest('hex');
  const existing = COMPILED_CMD_SCRIPT_CACHE.get(hash);
  if (existing) {
    return existing;
  }
  const compiled = new vm.Script(wrapAsCjsModule(rawCode), { filename });
  if (COMPILED_CMD_SCRIPT_CACHE.size >= MAX_COMPILED_CMD_SCRIPTS) {
    const oldestKey = COMPILED_CMD_SCRIPT_CACHE.keys().next().value;
    if (oldestKey) COMPILED_CMD_SCRIPT_CACHE.delete(oldestKey);
  }
  COMPILED_CMD_SCRIPT_CACHE.set(hash, compiled);
  return compiled;
}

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
  sanitizedCode?: string;
  repairs?: string[];
}

export interface SanitizeResult {
  code: string;
  normalized: boolean;
  repairs: string[];
}

// Prohibited security patterns for AST/Regex safety scan
const FORBIDDEN_PATTERNS = [
  { pattern: /\bchild_process\b/, reason: 'Arbitrary system process creation is prohibited' },
  { pattern: /(?:^|[^\w.$])exec\s*\(/, reason: 'Shell execution is prohibited' },
  { pattern: /(?:^|[^\w.$])execSync\s*\(/, reason: 'Synchronous shell execution is prohibited' },
  { pattern: /(?:^|[^\w.$])spawn\s*\(/, reason: 'Process spawning is prohibited' },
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

// Whitelisted core modules for sandbox plugins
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
  zlib,
  'node:zlib': zlib,
  pino,
};

// Safe optional third-party modules loaded lazily to keep boot memory low
const LAZY_SAFE_MODULES = new Set([
  'cheerio',
  'form-data',
  'yt-search',
  'moment-timezone',
  'qrcode',
  'gifted-btns',
  '@vitalets/google-translate-api',
  'node-fetch',
]);

function wrapAsCjsModule(code: string): string {
  return `(function(exports, require, module, __filename, __dirname) { ${code}\n});`;
}

function tryCompileRawSyntax(code: string): SyntaxError | null {
  try {
    new vm.Script(code, { filename: 'command-sandbox.js' });
    return null;
  } catch (err: any) {
    if (err instanceof SyntaxError || err?.name === 'SyntaxError') {
      return err;
    }
    return new SyntaxError(err?.message || 'Syntax error');
  }
}

function tryCompileSyntax(code: string, allowCjsWrapper = true): SyntaxError | null {
  const rawErr = tryCompileRawSyntax(code);
  if (!rawErr) return null;

  if (allowCjsWrapper && /Illegal return statement/i.test(rawErr.message || '')) {
    const wrappedErr = tryCompileRawSyntax(wrapAsCjsModule(code));
    if (!wrappedErr) return null;
    // Return rawErr if wrapped only failed later, or wrappedErr if more specific
    return rawErr;
  }
  return rawErr;
}

function unwrapMarkdownFences(src: string): { code: string; unwrapped: boolean } {
  const trimmed = src.trim();
  const singleFence = /^```(?:javascript|js|cjs|mjs|ts)?\s*\r?\n([\s\S]*?)\r?\n```\s*$/i.exec(trimmed);
  if (singleFence) {
    return { code: singleFence[1], unwrapped: true };
  }

  // Handle ChatGPT prose surrounding a ```js ... ``` block
  const blockMatches = Array.from(
    src.matchAll(/```(?:javascript|js|cjs|mjs|ts)?\s*\r?\n([\s\S]*?)\r?\n```/gi)
  ).map((m) => m[1]);

  if (blockMatches.length > 0) {
    const preferred =
      blockMatches.find((blk) => /\bmodule\.exports\b|\bexport\s+default\b|\bexecute\b/.test(blk)) ||
      blockMatches.sort((a, b) => b.length - a.length)[0];
    if (preferred && preferred.trim().length > 0) {
      return { code: preferred, unwrapped: true };
    }
  }

  return { code: src, unwrapped: false };
}

function convertSimpleEsmToCjs(src: string): { code: string; converted: boolean } {
  let out = src;
  let changed = false;

  // import def, { a, b as c } from 'pkg'
  out = out.replace(
    /^\s*import\s+([A-Za-z_$][\w$]*)\s*,\s*\{([^}]+)\}\s+from\s+(['"][^'"]+['"])\s*;?/gm,
    (_m, defName, named, mod) => {
      changed = true;
      const mapped = named.replace(/\b([A-Za-z_$][\w$]*)\s+as\s+([A-Za-z_$][\w$]*)\b/g, '$1: $2');
      return `const ${defName} = require(${mod});\nconst {${mapped}} = require(${mod});`;
    }
  );

  // import * as ns from 'pkg'
  out = out.replace(
    /^\s*import\s+\*\s+as\s+([A-Za-z_$][\w$]*)\s+from\s+(['"][^'"]+['"])\s*;?/gm,
    (_m, ns, mod) => {
      changed = true;
      return `const ${ns} = require(${mod});`;
    }
  );

  // import { a, b as c } from 'pkg'
  out = out.replace(
    /^\s*import\s+\{([^}]+)\}\s+from\s+(['"][^'"]+['"])\s*;?/gm,
    (_m, named, mod) => {
      changed = true;
      const mapped = named.replace(/\b([A-Za-z_$][\w$]*)\s+as\s+([A-Za-z_$][\w$]*)\b/g, '$1: $2');
      return `const {${mapped}} = require(${mod});`;
    }
  );

  // import def from 'pkg'
  out = out.replace(
    /^\s*import\s+([A-Za-z_$][\w$]*)\s+from\s+(['"][^'"]+['"])\s*;?/gm,
    (_m, defName, mod) => {
      changed = true;
      return `const ${defName} = require(${mod});`;
    }
  );

  // import 'pkg'
  out = out.replace(/^\s*import\s+(['"][^'"]+['"])\s*;?/gm, (_m, mod) => {
    changed = true;
    return `require(${mod});`;
  });

  // export default ...
  out = out.replace(/^\s*export\s+default\s+/gm, () => {
    changed = true;
    return 'module.exports = ';
  });

  return { code: out, converted: changed };
}

const FULLWIDTH_SYNTAX_MAP: Record<string, string> = {
  '：': ':',
  '，': ',',
  '；': ';',
  '（': '(',
  '）': ')',
  '｛': '{',
  '｝': '}',
  '［': '[',
  '］': ']',
  '＝': '=',
  '＋': '+',
  '！': '!',
  '？': '?',
  '＜': '<',
  '＞': '>',
  '｜': '|',
  '＆': '&',
  '–': '-',
  '—': '-',
};

function isInvisibleCodeNoise(ch: string): boolean {
  const cp = ch.charCodeAt(0);
  if (cp === 0x0000 || cp === 0x00ad || cp === 0x200b || cp === 0x200c) return true;
  if (cp === 0x200e || cp === 0x200f) return true;
  if (cp >= 0x202a && cp <= 0x202e) return true;
  if (cp >= 0x2060 && cp <= 0x2069) return true;
  if (cp === 0xfeff || cp === 0xfffe || cp === 0xfffd) return true;
  if (cp < 0x20 && cp !== 0x09 && cp !== 0x0a && cp !== 0x0d) return true;
  if (cp === 0x7f) return true;
  return false;
}

function isNonAsciiWhitespace(ch: string): boolean {
  const cp = ch.charCodeAt(0);
  return (
    cp === 0x00a0 ||
    cp === 0x1680 ||
    cp === 0x180e ||
    (cp >= 0x2000 && cp <= 0x200a) ||
    cp === 0x202f ||
    cp === 0x205f ||
    cp === 0x3000
  );
}

function canPrecedeRegex(prevNonSpace: string, prevWord: string): boolean {
  if (!prevNonSpace) return true;
  if ('=([{,:;!?&|^~+-*%<>'.includes(prevNonSpace)) return true;
  if (prevNonSpace === '}') return false;
  if (prevWord === 'return' || prevWord === 'throw' || prevWord === 'case' || prevWord === 'typeof' || prevWord === 'await' || prevWord === 'yield') {
    return true;
  }
  return false;
}

/**
 * Token-aware JS repair for mobile/WhatsApp/ChatGPT copy-paste corruption:
 * - Strips invisible zero-width/bidi/control characters (preserving ZWJ \u200D inside strings for emojis)
 * - Replaces non-ASCII whitespace (NBSP, thin space, etc.) with ASCII space
 * - Converts smart quotes (“...” / ‘...’) acting as JS string delimiters to ASCII quotes
 * - Converts leading #! shebang or standalone # comment lines to //
 * - Replaces fullwidth punctuation & en/em dashes outside strings/comments
 */
function repairJsTokensAndPunctuation(src: string): { code: string; changes: string[] } {
  let out = '';
  const changes = new Set<string>();
  const len = src.length;
  let i = 0;
  let prevNonSpace = '';
  let currentWord = '';
  let lastWord = '';

  const flushWord = () => {
    if (currentWord) {
      lastWord = currentWord;
      currentWord = '';
    }
  };

  while (i < len) {
    const ch = src[i];
    const next = i + 1 < len ? src[i + 1] : '';

    // Line comment
    if (ch === '/' && next === '/') {
      flushWord();
      out += '//';
      i += 2;
      while (i < len && src[i] !== '\n') {
        if (!isInvisibleCodeNoise(src[i])) out += src[i];
        i++;
      }
      prevNonSpace = '\n';
      continue;
    }

    // Block comment
    if (ch === '/' && next === '*') {
      flushWord();
      out += '/*';
      i += 2;
      while (i < len) {
        if (src[i] === '*' && i + 1 < len && src[i + 1] === '/') {
          out += '*/';
          i += 2;
          break;
        }
        if (!isInvisibleCodeNoise(src[i])) out += src[i];
        i++;
      }
      continue;
    }

    // Shebang (#!) or standalone shell-style # comment at start of line (not #privateField)
    if (ch === '#' && (next === '!' || (prevNonSpace === '' || prevNonSpace === '\n'))) {
      if (next === '!' || !/[A-Za-z_$]/.test(next)) {
        flushWord();
        changes.add('Converted # / #! comment line to //');
        out += '//';
        i += next === '!' ? 2 : 1;
        while (i < len && src[i] !== '\n') {
          if (!isInvisibleCodeNoise(src[i])) out += src[i];
          i++;
        }
        prevNonSpace = '\n';
        continue;
      }
    }

    // Standard single or double quoted string
    if (ch === "'" || ch === '"') {
      flushWord();
      const quote = ch;
      out += quote;
      i++;
      while (i < len) {
        const c = src[i];
        if (c === '\\' && i + 1 < len) {
          out += c + src[i + 1];
          i += 2;
          continue;
        }
        if (c === quote) {
          out += quote;
          i++;
          break;
        }
        if (isInvisibleCodeNoise(c)) {
          changes.add('Removed invisible Unicode noise');
          i++;
          continue;
        }
        out += c;
        i++;
      }
      prevNonSpace = quote;
      continue;
    }

    // Smart double quotes (“...” or ”) used as JS string delimiters
    if (ch === '“' || ch === '”') {
      flushWord();
      changes.add('Normalized smart double quotes (“ ”)');
      out += '"';
      i++;
      while (i < len) {
        const c = src[i];
        if (c === '\\' && i + 1 < len) {
          out += c + src[i + 1];
          i += 2;
          continue;
        }
        if (c === '”' || c === '“' || c === '"') {
          // Only close if followed by typical delimiter/space/EOF or matching smart quote
          out += '"';
          i++;
          break;
        }
        if (c === '\n') {
          out += '\\n';
          changes.add('Escaped raw newline inside string');
          i++;
          continue;
        }
        if (isInvisibleCodeNoise(c)) {
          changes.add('Removed invisible Unicode noise');
          i++;
          continue;
        }
        out += c;
        i++;
      }
      prevNonSpace = '"';
      continue;
    }

    // Smart single quotes (‘...’ or ’) used as JS string delimiters
    if (ch === '‘' || ch === '’') {
      flushWord();
      changes.add('Normalized smart single quotes (‘ ’)');
      out += "'";
      i++;
      while (i < len) {
        const c = src[i];
        if (c === '\\' && i + 1 < len) {
          out += c + src[i + 1];
          i += 2;
          continue;
        }
        if (c === '’' || c === '‘' || c === "'") {
          out += "'";
          i++;
          break;
        }
        if (c === '\n') {
          out += '\\n';
          changes.add('Escaped raw newline inside string');
          i++;
          continue;
        }
        if (isInvisibleCodeNoise(c)) {
          changes.add('Removed invisible Unicode noise');
          i++;
          continue;
        }
        out += c;
        i++;
      }
      prevNonSpace = "'";
      continue;
    }

    // Template literal (`...`) with recursive nested ${...} brace tracking
    if (ch === '`') {
      flushWord();
      const skipTemplate = (): void => {
        out += '`';
        i++;
        while (i < len) {
          const c = src[i];
          if (c === '\\' && i + 1 < len) {
            out += c + src[i + 1];
            i += 2;
            continue;
          }
          if (c === '$' && i + 1 < len && src[i + 1] === '{') {
            out += '${';
            i += 2;
            let braceDepth = 1;
            let nestedPrev = '{';
            let nestedWord = '';
            const flushNestedWord = () => {
              if (nestedWord) nestedWord = '';
            };
            let lastNestedWord = '';
            while (i < len && braceDepth > 0) {
              const nc = src[i];
              const nnext = i + 1 < len ? src[i + 1] : '';
              if (nc === '/' && nnext === '/') {
                flushNestedWord();
                out += '//';
                i += 2;
                while (i < len && src[i] !== '\n') {
                  if (!isInvisibleCodeNoise(src[i])) out += src[i];
                  i++;
                }
                nestedPrev = '\n';
              } else if (nc === '/' && nnext === '*') {
                flushNestedWord();
                out += '/*';
                i += 2;
                while (i < len) {
                  if (src[i] === '*' && i + 1 < len && src[i + 1] === '/') {
                    out += '*/';
                    i += 2;
                    break;
                  }
                  if (!isInvisibleCodeNoise(src[i])) out += src[i];
                  i++;
                }
              } else if (nc === '`') {
                flushNestedWord();
                skipTemplate();
                nestedPrev = '`';
              } else if (nc === '{') {
                flushNestedWord();
                braceDepth++;
                out += nc;
                nestedPrev = '{';
                i++;
              } else if (nc === '}') {
                flushNestedWord();
                braceDepth--;
                out += nc;
                nestedPrev = '}';
                i++;
              } else if (nc === '“' || nc === '”') {
                flushNestedWord();
                changes.add('Normalized smart double quotes (“ ”)');
                out += '"';
                i++;
                while (i < len && src[i] !== '”' && src[i] !== '“' && src[i] !== '"') {
                  if (src[i] === '\\' && i + 1 < len) {
                    out += src[i] + src[i + 1];
                    i += 2;
                  } else {
                    out += isInvisibleCodeNoise(src[i]) ? '' : src[i];
                    i++;
                  }
                }
                if (i < len) {
                  out += '"';
                  i++;
                }
                nestedPrev = '"';
              } else if (nc === '‘' || nc === '’') {
                flushNestedWord();
                changes.add('Normalized smart single quotes (‘ ’)');
                out += "'";
                i++;
                while (i < len && src[i] !== '’' && src[i] !== '‘' && src[i] !== "'") {
                  if (src[i] === '\\' && i + 1 < len) {
                    out += src[i] + src[i + 1];
                    i += 2;
                  } else {
                    out += isInvisibleCodeNoise(src[i]) ? '' : src[i];
                    i++;
                  }
                }
                if (i < len) {
                  out += "'";
                  i++;
                }
                nestedPrev = "'";
              } else if (nc === "'" || nc === '"') {
                flushNestedWord();
                const nq = nc;
                out += nq;
                i++;
                while (i < len) {
                  if (src[i] === '\\' && i + 1 < len) {
                    out += src[i] + src[i + 1];
                    i += 2;
                    continue;
                  }
                  if (src[i] === nq) {
                    out += nq;
                    i++;
                    break;
                  }
                  if (!isInvisibleCodeNoise(src[i])) out += src[i];
                  i++;
                }
                nestedPrev = nq;
              } else if (nc === '/' && nnext !== '/' && nnext !== '*' && canPrecedeRegex(nestedPrev, lastNestedWord)) {
                flushNestedWord();
                out += '/';
                i++;
                let inClass = false;
                while (i < len) {
                  const rc = src[i];
                  if (rc === '\\' && i + 1 < len) {
                    out += rc + src[i + 1];
                    i += 2;
                    continue;
                  }
                  if (rc === '[') inClass = true;
                  else if (rc === ']') inClass = false;
                  else if ((rc === '/' && !inClass) || rc === '\n') {
                    out += rc;
                    i++;
                    break;
                  }
                  out += rc;
                  i++;
                }
                nestedPrev = '/';
              } else if (isInvisibleCodeNoise(nc)) {
                changes.add('Removed invisible Unicode noise');
                i++;
              } else if (isNonAsciiWhitespace(nc)) {
                if (nestedWord) {
                  lastNestedWord = nestedWord;
                  nestedWord = '';
                }
                changes.add('Normalized non-standard spaces');
                out += ' ';
                i++;
              } else if (FULLWIDTH_SYNTAX_MAP[nc]) {
                if (nestedWord) {
                  lastNestedWord = nestedWord;
                  nestedWord = '';
                }
                changes.add('Normalized fullwidth punctuation');
                out += FULLWIDTH_SYNTAX_MAP[nc];
                nestedPrev = FULLWIDTH_SYNTAX_MAP[nc];
                i++;
              } else {
                if (/[A-Za-z0-9_$]/.test(nc)) {
                  nestedWord += nc;
                  nestedPrev = nc;
                } else {
                  if (nestedWord) {
                    lastNestedWord = nestedWord;
                    nestedWord = '';
                  }
                  if (!/\s/.test(nc)) nestedPrev = nc;
                }
                out += nc;
                i++;
              }
            }
            continue;
          }
          if (c === '`') {
            out += '`';
            i++;
            break;
          }
          if (isInvisibleCodeNoise(c)) {
            changes.add('Removed invisible Unicode noise');
            i++;
            continue;
          }
          out += c;
          i++;
        }
      };
      skipTemplate();
      prevNonSpace = '`';
      continue;
    }

    // Regex literal check
    if (ch === '/' && next !== '/' && next !== '*' && canPrecedeRegex(prevNonSpace, lastWord)) {
      flushWord();
      out += '/';
      i++;
      let inClass = false;
      while (i < len) {
        const c = src[i];
        if (c === '\\' && i + 1 < len) {
          out += c + src[i + 1];
          i += 2;
          continue;
        }
        if (c === '[') inClass = true;
        else if (c === ']') inClass = false;
        else if (c === '/' && !inClass) {
          out += '/';
          i++;
          break;
        } else if (c === '\n') {
          // Not a single-line regex
          break;
        }
        out += c;
        i++;
      }
      prevNonSpace = '/';
      continue;
    }

    if (isInvisibleCodeNoise(ch)) {
      changes.add('Removed invisible Unicode noise');
      i++;
      continue;
    }

    if (isNonAsciiWhitespace(ch)) {
      flushWord();
      changes.add('Normalized non-standard spaces');
      out += ' ';
      i++;
      continue;
    }

    if (FULLWIDTH_SYNTAX_MAP[ch]) {
      flushWord();
      const mapped = FULLWIDTH_SYNTAX_MAP[ch];
      changes.add('Normalized fullwidth punctuation');
      out += mapped;
      prevNonSpace = mapped;
      i++;
      continue;
    }

    if (ch === '\n' || ch === ' ' || ch === '\t') {
      flushWord();
      if (ch === '\n' && prevNonSpace !== ';') {
        prevNonSpace = '\n';
      }
      out += ch;
      i++;
      continue;
    }

    if (/[A-Za-z0-9_$]/.test(ch)) {
      currentWord += ch;
      prevNonSpace = ch;
    } else {
      flushWord();
      prevNonSpace = ch;
    }
    out += ch;
    i++;
  }

  return { code: out, changes: Array.from(changes) };
}

/**
 * Escapes raw unescaped newlines inside '...' and "..." strings (common in mobile/AI copy-paste).
 * Template literals (`...`) are preserved untouched.
 */
function escapeUnescapedNewlinesInStrings(src: string): { code: string; escapedCount: number } {
  let out = '';
  let escapedCount = 0;
  const len = src.length;
  let i = 0;
  let prevNonSpace = '';
  let currentWord = '';
  let lastWord = '';

  const flushWord = () => {
    if (currentWord) {
      lastWord = currentWord;
      currentWord = '';
    }
  };

  while (i < len) {
    const ch = src[i];
    const next = i + 1 < len ? src[i + 1] : '';

    if (ch === '/' && next === '/') {
      flushWord();
      while (i < len && src[i] !== '\n') {
        out += src[i++];
      }
      prevNonSpace = '\n';
      continue;
    }

    if (ch === '/' && next === '*') {
      flushWord();
      out += '/*';
      i += 2;
      while (i < len) {
        if (src[i] === '*' && i + 1 < len && src[i + 1] === '/') {
          out += '*/';
          i += 2;
          break;
        }
        out += src[i++];
      }
      continue;
    }

    if (ch === "'" || ch === '"') {
      flushWord();
      const q = ch;
      out += q;
      i++;
      while (i < len) {
        const c = src[i];
        if (c === '\\' && i + 1 < len) {
          if (src[i + 1] === '\n') {
            // Line continuation backslash+newline is valid JS
            out += '\\\n';
            i += 2;
          } else {
            out += c + src[i + 1];
            i += 2;
          }
          continue;
        }
        if (c === '\n') {
          out += '\\n';
          escapedCount++;
          i++;
          continue;
        }
        if (c === q) {
          out += q;
          i++;
          break;
        }
        out += c;
        i++;
      }
      prevNonSpace = q;
      continue;
    }

    if (ch === '`') {
      flushWord();
      const skipTemplateNewlineScan = (): void => {
        out += '`';
        i++;
        while (i < len) {
          const c = src[i];
          if (c === '\\' && i + 1 < len) {
            out += c + src[i + 1];
            i += 2;
            continue;
          }
          if (c === '$' && i + 1 < len && src[i + 1] === '{') {
            out += '${';
            i += 2;
            let braceDepth = 1;
            while (i < len && braceDepth > 0) {
              const nc = src[i];
              const nnext = i + 1 < len ? src[i + 1] : '';
              if (nc === '/' && nnext === '/') {
                while (i < len && src[i] !== '\n') out += src[i++];
              } else if (nc === '/' && nnext === '*') {
                out += '/*';
                i += 2;
                while (i < len) {
                  if (src[i] === '*' && i + 1 < len && src[i + 1] === '/') {
                    out += '*/';
                    i += 2;
                    break;
                  }
                  out += src[i++];
                }
              } else if (nc === "'" || nc === '"') {
                const nq = nc;
                out += nq;
                i++;
                while (i < len) {
                  const sc = src[i];
                  if (sc === '\\' && i + 1 < len) {
                    if (src[i + 1] === '\n') {
                      out += '\\\n';
                      i += 2;
                    } else {
                      out += sc + src[i + 1];
                      i += 2;
                    }
                    continue;
                  }
                  if (sc === '\n') {
                    out += '\\n';
                    escapedCount++;
                    i++;
                    continue;
                  }
                  if (sc === nq) {
                    out += nq;
                    i++;
                    break;
                  }
                  out += sc;
                  i++;
                }
              } else if (nc === '`') {
                skipTemplateNewlineScan();
              } else {
                if (nc === '{') braceDepth++;
                else if (nc === '}') braceDepth--;
                out += nc;
                i++;
              }
            }
            continue;
          }
          if (c === '`') {
            out += '`';
            i++;
            break;
          }
          out += c;
          i++;
        }
      };
      skipTemplateNewlineScan();
      prevNonSpace = '`';
      continue;
    }

    if (ch === '/' && next !== '/' && next !== '*' && canPrecedeRegex(prevNonSpace, lastWord)) {
      flushWord();
      out += '/';
      i++;
      let inClass = false;
      while (i < len) {
        const c = src[i];
        if (c === '\\' && i + 1 < len) {
          out += c + src[i + 1];
          i += 2;
          continue;
        }
        if (c === '[') inClass = true;
        else if (c === ']') inClass = false;
        else if ((c === '/' && !inClass) || c === '\n') {
          out += c;
          i++;
          break;
        }
        out += c;
        i++;
      }
      prevNonSpace = '/';
      continue;
    }

    if (/[A-Za-z0-9_$]/.test(ch)) {
      currentWord += ch;
      prevNonSpace = ch;
    } else if (!/\s/.test(ch)) {
      flushWord();
      prevNonSpace = ch;
    } else {
      flushWord();
    }
    out += ch;
    i++;
  }

  return { code: out, escapedCount };
}

interface BraceReturnScan {
  closeBraces: Array<{ index: number; line: number; depthBefore: number; depthAfter: number }>;
  topLevelReturns: Array<{ index: number; line: number }>;
  finalDepth: number;
}

function scanJsBracesAndReturns(src: string): BraceReturnScan {
  const closeBraces: Array<{ index: number; line: number; depthBefore: number; depthAfter: number }> = [];
  const topLevelReturns: Array<{ index: number; line: number }> = [];
  const len = src.length;
  let i = 0;
  let line = 1;
  let depth = 0;
  let prevNonSpace = '';
  let currentWord = '';
  let wordStart = -1;
  let wordLine = 1;
  let lastWord = '';

  const flushWord = () => {
    if (currentWord) {
      if (currentWord === 'return' && depth === 0) {
        topLevelReturns.push({ index: wordStart, line: wordLine });
      }
      lastWord = currentWord;
      currentWord = '';
    }
  };

  const skipString = (quote: string) => {
    i++;
    while (i < len) {
      const c = src[i];
      if (c === '\\' && i + 1 < len) {
        if (src[i + 1] === '\n') line++;
        i += 2;
        continue;
      }
      if (c === '\n') line++;
      if (c === quote) {
        i++;
        break;
      }
      i++;
    }
  };

  const skipTemplate = () => {
    i++;
    while (i < len) {
      const c = src[i];
      if (c === '\\' && i + 1 < len) {
        if (src[i + 1] === '\n') line++;
        i += 2;
        continue;
      }
      if (c === '$' && i + 1 < len && src[i + 1] === '{') {
        i += 2;
        let tDepth = 1;
        let tPrev = '{';
        let tWord = '';
        let tLastWord = '';
        while (i < len && tDepth > 0) {
          const tc = src[i];
          const tn = i + 1 < len ? src[i + 1] : '';
          if (tc === '/' && tn === '/') {
            if (tWord) { tLastWord = tWord; tWord = ''; }
            while (i < len && src[i] !== '\n') i++;
          } else if (tc === '/' && tn === '*') {
            if (tWord) { tLastWord = tWord; tWord = ''; }
            i += 2;
            while (i < len) {
              if (src[i] === '\n') line++;
              if (src[i] === '*' && i + 1 < len && src[i + 1] === '/') {
                i += 2;
                break;
              }
              i++;
            }
          } else if (tc === "'" || tc === '"') {
            if (tWord) { tLastWord = tWord; tWord = ''; }
            skipString(tc);
            tPrev = tc;
          } else if (tc === '`') {
            if (tWord) { tLastWord = tWord; tWord = ''; }
            skipTemplate();
            tPrev = '`';
          } else if (tc === '/' && tn !== '/' && tn !== '*' && canPrecedeRegex(tPrev, tLastWord)) {
            if (tWord) { tLastWord = tWord; tWord = ''; }
            i++;
            let inClass = false;
            while (i < len) {
              const rc = src[i];
              if (rc === '\\' && i + 1 < len) { i += 2; continue; }
              if (rc === '[') inClass = true;
              else if (rc === ']') inClass = false;
              else if ((rc === '/' && !inClass) || rc === '\n') {
                if (rc === '\n') line++;
                i++;
                break;
              }
              i++;
            }
            tPrev = '/';
          } else {
            if (tc === '\n') line++;
            if (tc === '{') tDepth++;
            else if (tc === '}') tDepth--;
            if (/[A-Za-z0-9_$]/.test(tc)) {
              tWord += tc;
              tPrev = tc;
            } else {
              if (tWord) { tLastWord = tWord; tWord = ''; }
              if (!/\s/.test(tc)) tPrev = tc;
            }
            i++;
          }
        }
        continue;
      }
      if (c === '\n') line++;
      if (c === '`') {
        i++;
        break;
      }
      i++;
    }
  };

  while (i < len) {
    const ch = src[i];
    const next = i + 1 < len ? src[i + 1] : '';

    if (ch === '/' && next === '/') {
      flushWord();
      i += 2;
      while (i < len && src[i] !== '\n') i++;
      prevNonSpace = '\n';
      continue;
    }

    if (ch === '/' && next === '*') {
      flushWord();
      i += 2;
      while (i < len) {
        if (src[i] === '\n') line++;
        if (src[i] === '*' && i + 1 < len && src[i + 1] === '/') {
          i += 2;
          break;
        }
        i++;
      }
      continue;
    }

    if (ch === "'" || ch === '"') {
      flushWord();
      skipString(ch);
      prevNonSpace = ch;
      continue;
    }

    if (ch === '`') {
      flushWord();
      skipTemplate();
      prevNonSpace = '`';
      continue;
    }

    if (ch === '/' && next !== '/' && next !== '*' && canPrecedeRegex(prevNonSpace, lastWord)) {
      flushWord();
      i++;
      let inClass = false;
      while (i < len) {
        const c = src[i];
        if (c === '\\' && i + 1 < len) { i += 2; continue; }
        if (c === '[') inClass = true;
        else if (c === ']') inClass = false;
        else if ((c === '/' && !inClass) || c === '\n') {
          if (c === '\n') line++;
          i++;
          break;
        }
        i++;
      }
      prevNonSpace = '/';
      continue;
    }

    if (ch === '{') {
      flushWord();
      depth++;
      prevNonSpace = '{';
      i++;
      continue;
    }

    if (ch === '}') {
      flushWord();
      const before = depth;
      depth = Math.max(0, depth - 1);
      closeBraces.push({ index: i, line, depthBefore: before, depthAfter: depth });
      prevNonSpace = '}';
      i++;
      continue;
    }

    if (ch === '\n') {
      flushWord();
      line++;
      if (prevNonSpace !== ';') prevNonSpace = '\n';
      i++;
      continue;
    }

    if (/[A-Za-z0-9_$]/.test(ch)) {
      if (!currentWord) {
        wordStart = i;
        wordLine = line;
      }
      currentWord += ch;
      prevNonSpace = ch;
    } else {
      flushWord();
      if (!/\s/.test(ch)) prevNonSpace = ch;
    }
    i++;
  }
  flushWord();

  return { closeBraces, topLevelReturns, finalDepth: depth };
}

/**
 * Attempts safe brace repair when a stray "}" closed an enclosing function right before "return"
 * (e.g. "};return handleDel(...); \n }"), ONLY accepting a candidate that compiles cleanly.
 */
function repairIllegalReturnBrace(src: string): { code: string; repaired: boolean; detail?: string } {
  const scan = scanJsBracesAndReturns(src);
  if (scan.topLevelReturns.length === 0) {
    return { code: src, repaired: false };
  }

  const firstRet = scan.topLevelReturns[0];
  // 1. Check the closing brace immediately preceding the illegal `return` (e.g. `};return` or `}\nreturn`)
  const priorCloses = scan.closeBraces.filter((b) => b.index < firstRet.index);
  if (priorCloses.length > 0) {
    const immediate = priorCloses[priorCloses.length - 1];
    const between = src.slice(immediate.index + 1, firstRet.index);
    if (/^[\s;]*$/.test(between)) {
      // Remove the surplus `}` right before `return`
      const cand1 = src.slice(0, immediate.index) + src.slice(immediate.index + 1);
      if (!tryCompileSyntax(cand1)) {
        return {
          code: cand1,
          repaired: true,
          detail: `Removed premature closing brace before return on line ${firstRet.line}`,
        };
      }
      // Also handle `}\n};return ... };` where two braces closed an object method prematurely
      if (priorCloses.length >= 2) {
        const prevBrace = priorCloses[priorCloses.length - 2];
        const betweenTwo = src.slice(prevBrace.index + 1, immediate.index);
        if (/^[\s;]*$/.test(betweenTwo)) {
          const cand2 = src.slice(0, immediate.index) + src.slice(immediate.index + 1);
          const cand3 =
            cand2.slice(0, prevBrace.index) +
            cand2.slice(prevBrace.index + 1).replace(/^(\s*;)/, '');
          if (!tryCompileSyntax(cand3)) {
            return {
              code: cand3,
              repaired: true,
              detail: `Repaired premature closing braces before return on line ${firstRet.line}`,
            };
          }
        }
      }
    }
  }

  // 2. Check if there is an unmatched `}` right after `firstRet` and a single depth-drop-to-0 brace nearby
  const afterClose = scan.closeBraces.find((b) => b.index > firstRet.index && b.depthBefore === 0);
  if (afterClose) {
    const zeroDrops = priorCloses.filter((b) => b.depthAfter === 0).reverse().slice(0, 3);
    for (const candidateClose of zeroDrops) {
      const cand = src.slice(0, candidateClose.index) + src.slice(candidateClose.index + 1);
      if (!tryCompileSyntax(cand)) {
        return {
          code: cand,
          repaired: true,
          detail: `Removed mismatched closing brace at line ${candidateClose.line} before return on line ${firstRet.line}`,
        };
      }
    }
  }

  return { code: src, repaired: false };
}

/**
 * Normalizes and repairs common copy-paste/encoding artifacts in uploaded JS plugins
 * while leaving already-valid JavaScript completely untouched.
 */
export function sanitizeCommandCode(rawCode: string): SanitizeResult {
  if (!rawCode || typeof rawCode !== 'string') {
    return { code: '', normalized: false, repairs: [] };
  }

  const repairs: string[] = [];
  let current = rawCode;

  // 1. Strip UTF-16 null bytes (e.g., UTF-16LE/BE files uploaded as text) & BOM / CRLF
  if (current.includes('\u0000')) {
    current = current.replace(/\u0000/g, '');
    repairs.push('Removed UTF-16 null bytes');
  }
  if (current.charCodeAt(0) === 0xfeff || current.charCodeAt(0) === 0xfffe) {
    current = current.slice(1);
    repairs.push('Stripped UTF BOM header');
  }
  if (current.includes('\r')) {
    current = current.replace(/\r\n?/g, '\n');
  }

  // Fast path: if already compiles cleanly (raw or valid Node CommonJS module), do NOT alter strings or characters
  const initialErr = tryCompileSyntax(current);
  if (!initialErr) {
    return {
      code: current,
      normalized: current !== rawCode,
      repairs,
    };
  }

  // 2. Unwrap markdown code fences (```js ... ```) or ChatGPT explanatory prose
  const fenced = unwrapMarkdownFences(current);
  if (fenced.unwrapped) {
    current = fenced.code;
    repairs.push('Extracted code from Markdown code block');
    if (!tryCompileSyntax(current)) {
      return { code: current, normalized: true, repairs };
    }
  }

  // 3. Convert simple top-level ESM import/export syntax to CommonJS if needed
  const currentErrBeforeEsm = tryCompileSyntax(current);
  if (
    currentErrBeforeEsm &&
    (/Cannot use import statement/i.test(currentErrBeforeEsm.message) ||
      /Unexpected token ['"]?export['"]?/i.test(currentErrBeforeEsm.message) ||
      /^\s*(?:import|export\s+default)\b/m.test(current))
  ) {
    const esmConv = convertSimpleEsmToCjs(current);
    if (esmConv.converted) {
      const errAfterEsm = tryCompileSyntax(esmConv.code);
      if (!errAfterEsm || !/Cannot use import statement|Unexpected token ['"]?export['"]?/i.test(errAfterEsm.message)) {
        current = esmConv.code;
        repairs.push('Converted ES module import/export syntax to CommonJS');
        if (!errAfterEsm) {
          return { code: current, normalized: true, repairs };
        }
      }
    }
  }

  // 4. Token-aware smart-quote / invisible-Unicode / fullwidth punctuation / # comment repair
  const tokenRepair = repairJsTokensAndPunctuation(current);
  if (tokenRepair.changes.length > 0) {
    current = tokenRepair.code;
    repairs.push(...tokenRepair.changes);
    if (!tryCompileSyntax(current)) {
      return { code: current, normalized: true, repairs };
    }
    // Retry ESM conversion in case invisible chars or smart quotes blocked it earlier
    const postTokenEsm = convertSimpleEsmToCjs(current);
    if (postTokenEsm.converted && !tryCompileSyntax(postTokenEsm.code)) {
      current = postTokenEsm.code;
      repairs.push('Converted ES module import/export syntax to CommonJS');
      return { code: current, normalized: true, repairs };
    }
  }

  // 5. Repair raw unescaped newlines inside '...' and "..." ONLY if it makes syntax valid
  const multilineRepair = escapeUnescapedNewlinesInStrings(current);
  if (multilineRepair.escapedCount > 0 && !tryCompileSyntax(multilineRepair.code)) {
    current = multilineRepair.code;
    repairs.push(`Escaped ${multilineRepair.escapedCount} raw newline(s) inside quoted string(s)`);
    return { code: current, normalized: true, repairs };
  }

  // 6. Repair premature closing brace right before an Illegal return statement (e.g. `};return ... \n }`)
  const postErr = tryCompileSyntax(current);
  if (postErr && /Illegal return statement/i.test(postErr.message || '')) {
    const braceRepair = repairIllegalReturnBrace(current);
    if (braceRepair.repaired) {
      current = braceRepair.code;
      repairs.push(braceRepair.detail || 'Repaired premature closing brace before return statement');
      return { code: current, normalized: true, repairs };
    }
  }

  return {
    code: current,
    normalized: current !== rawCode,
    repairs,
  };
}

function formatSandboxError(err: any, code: string): string {
  const msg = String(err?.message || 'Failed to parse JavaScript module.');
  const stack = String(err?.stack || '');
  const lineMatch = stack.match(/command-sandbox\.js:(\d+)/);
  if (!lineMatch) {
    return `Syntax or Evaluation Error: ${msg}`;
  }
  const lineNum = parseInt(lineMatch[1], 10);
  const lines = code.split('\n');
  const offendingLine = lines[lineNum - 1];
  if (typeof offendingLine !== 'string') {
    return `Syntax or Evaluation Error (Line ${lineNum}): ${msg}`;
  }
  const snippet = offendingLine.trim().slice(0, 120);
  // Check for suspicious non-ASCII character outside standard ASCII
  const nonAsciiMatch = offendingLine.match(/[^\x20-\x7E\t]/);
  const charHint = nonAsciiMatch
    ? ` [Char: ${nonAsciiMatch[0]} U+${nonAsciiMatch[0].charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}]`
    : '';
  const illegalHint = /Illegal return statement/i.test(msg)
    ? ' (Extra "}" closed the function early before "return")'
    : '';
  return `Syntax or Evaluation Error (Line ${lineNum}): ${msg}${illegalHint}${charHint}${snippet ? ` — Near: ${snippet}` : ''}`;
}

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
export function createSandboxRequire(
  botContext?: {
    prefix?: string;
    botName?: string;
    ownerName?: string;
  },
  runtimeModules?: {
    sessionManager?: any;
  }
) {
  const safeConfig = createSandboxConfigModule(botContext);
  const defaultSessionManager =
    runtimeModules?.sessionManager ||
    createUnifiedSessionManagerShim({
      getSessions: () => [],
    });
  const unifiedSingleServerClusterStub = Object.freeze({
    overview: () => ({ hosts: [], totals: { pendingPairings: 0 } }),
    assignSession: async (num: string) => ({ number: num, from: 'local', to: 'local' }),
    rebalance: async () => ({ plan: null }),
    exec: async (id: string) => ({
      logs: [],
      worker: { id: id || '1', status: 'online', version: '1.0.0' },
      assigned: [],
    }),
  });

  return function sandboxRequire(moduleName: string) {
    if (!moduleName || typeof moduleName !== 'string') {
      throw new Error('Module name must be a non-empty string.');
    }
    const cleanName = moduleName.trim();
    if (ALLOWED_MODULES[cleanName]) {
      return ALLOWED_MODULES[cleanName];
    }
    if (LAZY_SAFE_MODULES.has(cleanName)) {
      return hostRequire(cleanName);
    }
    if (/^(?:\.\.?\/)*(?:config|settings)(?:\.(?:js|cjs))?$/i.test(cleanName)) {
      return safeConfig;
    }
    if (/^(?:\.\.?\/)*(?:lib\/)?sessionManager(?:\.(?:js|cjs))?$/i.test(cleanName)) {
      return defaultSessionManager;
    }
    if (/^(?:\.\.?\/)+lib\/cluster(?:\.(?:js|cjs))?$/i.test(cleanName)) {
      return unifiedSingleServerClusterStub;
    }
    throw new Error(
      `Module "${cleanName}" cannot be loaded. Allowed modules: @whiskeysockets/baileys, axios, cheerio, form-data, yt-search, moment-timezone, qrcode, gifted-btns, @vitalets/google-translate-api, node-fetch, crypto, buffer, stream, util, path, url, events, zlib, os, pino, config, settings, sessionManager.`
    );
  };
}

/**
 * Statically inspects JavaScript command code for safety compliance.
 */
export function validateCommandCode(rawCode: string): ValidationResult {
  if (!rawCode || typeof rawCode !== 'string') {
    return { valid: false, error: 'Source code cannot be empty.' };
  }

  if (rawCode.length > 65536) {
    return { valid: false, error: 'Source code exceeds maximum allowed size of 64KB.' };
  }

  // Normalize copy-paste/encoding artifacts before security & sandbox checks
  const sanitized = sanitizeCommandCode(rawCode);
  const code = sanitized.code;

  if (!code.trim()) {
    return { valid: false, error: 'Source code cannot be empty.' };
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

  // Dry run compile inside a safe sandbox first so syntax errors give exact line feedback
  // before checking exported structure (and support module.exports, exports =, or exports.name/execute)
  const hasExportPattern =
    code.includes('module.exports') ||
    code.includes('exports =') ||
    /\bexports\.[A-Za-z0-9_$]+\s*=/.test(code);

  const earlySyntaxErr = tryCompileSyntax(code);
  if (earlySyntaxErr) {
    return {
      valid: false,
      error: formatSandboxError(earlySyntaxErr, code),
    };
  }

  if (!hasExportPattern) {
    return {
      valid: false,
      error: 'Invalid module interface. Command must export an object ({ name, execute }) or a handler function via module.exports.',
    };
  }

  // Dry run evaluation inside safe sandbox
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
        sanitizedCode: code,
        repairs: sanitized.repairs,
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

    const rawExportName = sandboxModule.name || sandboxModule.pattern || sandboxModule.command;
    if (!rawExportName || typeof rawExportName !== 'string') {
      return { valid: false, error: 'Command must export a valid string "name".' };
    }

    const cleanName = rawExportName.toLowerCase().trim().replace(/^\./, '');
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
      sanitizedCode: code,
      repairs: sanitized.repairs,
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
      error: formatSandboxError(err, code),
    };
  }
}

/**
 * Safely compiles and extracts the exported module object from code.
 */
function testCompileSandbox(code: string): any {
  const initialExports: any = {};
  const mod = { exports: initialExports };
  const sandbox: any = {
    module: mod,
    exports: initialExports,
    __dirname: '/sandbox',
    __filename: '/sandbox/command.js',
    require: createSandboxRequire(),
    process: createSandboxProcess(),
    console: {
      log: () => {},
      error: () => {},
      warn: () => {},
      info: () => {},
    },
    fetch: async () => ({ ok: false, status: 503, text: async () => '', json: async () => ({}) }),
    AbortController,
    AbortSignal,
    Headers,
    Request,
    Response,
    FormData,
    Blob,
    structuredClone,
    setTimeout: () => 0,
    clearTimeout: () => {},
    setInterval: () => 0,
    clearInterval: () => {},
    setImmediate: () => 0,
    clearImmediate: () => {},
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
  sandbox.global = sandbox;
  sandbox.globalThis = sandbox;

  const context = vm.createContext(sandbox);
  const script = getOrCompileWrappedCjsScript(code, 'command-sandbox.js');

  // Run inside standard Node.js CommonJS module wrapper with 3000ms timeout
  const moduleFn = script.runInContext(context, { timeout: 3000 });
  if (typeof moduleFn === 'function') {
    moduleFn.call(
      sandbox.exports,
      sandbox.exports,
      sandbox.require,
      sandbox.module,
      sandbox.__filename,
      sandbox.__dirname
    );
  }
  return sandbox.module.exports !== initialExports || Object.keys(sandbox.module.exports || {}).length > 0
    ? sandbox.module.exports
    : sandbox.exports;
}

const SOCKET_PARAM_NAMES = new Set([
  'sock',
  'socket',
  'conn',
  'client',
  'bot',
  'wa',
  'wasock',
  'session',
]);

const MSG_PARAM_NAMES = new Set(['m', 'msg', 'mek', 'message']);

const FROM_PARAM_NAMES = new Set([
  'from',
  'chatid',
  'remotejid',
  'jid',
  'to',
  'fromjid',
  'groupid',
  'room',
]);

const CONTEXT_PARAM_NAMES = new Set([
  'extra',
  'ctx',
  'context',
  'opts',
  'options',
  'helpers',
  'meta',
  'env',
]);

interface ParsedParamDescriptor {
  raw: string;
  name: string;
  isDestructuredObject: boolean;
  isDestructuredArray: boolean;
  isRest: boolean;
}

/**
 * Parses top-level parameter declarations from a JS function/arrow/method source
 * so executeJsCommand can match classic `(sock, msg, args, extra)`, legacy
 * `(sock, from, msg, args, extra)`, 3-arg `(sock, msg, extra)`, and `(m, { conn })`
 * plugin signatures without shifting `extra`/`conn` to undefined.
 */
export function parseFunctionParamDescriptors(fn: unknown): ParsedParamDescriptor[] {
  if (typeof fn !== 'function') return [];
  let src = '';
  try {
    src = Function.prototype.toString.call(fn).trim();
  } catch {
    return [];
  }
  if (!src) return [];

  // Strip leading `async`
  src = src.replace(/^async\s+/, '');

  let paramList = '';
  if (src.startsWith('(')) {
    // `(a, b) => ...` or `(...)`
    let depth = 0;
    let quote = '';
    let i = 0;
    for (; i < src.length; i++) {
      const ch = src[i];
      if (quote) {
        if (ch === '\\') {
          i++;
          continue;
        }
        if (ch === quote) quote = '';
        continue;
      }
      if (ch === "'" || ch === '"' || ch === '`') {
        quote = ch;
        continue;
      }
      if (ch === '(') depth++;
      else if (ch === ')') {
        depth--;
        if (depth === 0) {
          paramList = src.slice(1, i);
          break;
        }
      }
    }
  } else if (/^[A-Za-z_$][\w$]*\s*=>/.test(src)) {
    const m = /^([A-Za-z_$][\w$]*)\s*=>/.exec(src);
    if (m) paramList = m[1];
  } else {
    // `function foo(a, b)` or `execute(a, b)` or `function(a, b)`
    const parenIdx = src.indexOf('(');
    if (parenIdx >= 0) {
      let depth = 0;
      let quote = '';
      for (let i = parenIdx; i < src.length; i++) {
        const ch = src[i];
        if (quote) {
          if (ch === '\\') {
            i++;
            continue;
          }
          if (ch === quote) quote = '';
          continue;
        }
        if (ch === "'" || ch === '"' || ch === '`') {
          quote = ch;
          continue;
        }
        if (ch === '(') depth++;
        else if (ch === ')') {
          depth--;
          if (depth === 0) {
            paramList = src.slice(parenIdx + 1, i);
            break;
          }
        }
      }
    }
  }

  if (!paramList.trim()) return [];

  // Split top-level parameters on commas outside (), [], {}, quotes
  const rawParams: string[] = [];
  let depthParen = 0;
  let depthBrace = 0;
  let depthBracket = 0;
  let quote = '';
  let start = 0;
  for (let i = 0; i < paramList.length; i++) {
    const ch = paramList[i];
    if (quote) {
      if (ch === '\\') {
        i++;
        continue;
      }
      if (ch === quote) quote = '';
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch;
      continue;
    }
    if (ch === '(') depthParen++;
    else if (ch === ')') depthParen = Math.max(0, depthParen - 1);
    else if (ch === '{') depthBrace++;
    else if (ch === '}') depthBrace = Math.max(0, depthBrace - 1);
    else if (ch === '[') depthBracket++;
    else if (ch === ']') depthBracket = Math.max(0, depthBracket - 1);
    else if (ch === ',' && depthParen === 0 && depthBrace === 0 && depthBracket === 0) {
      rawParams.push(paramList.slice(start, i).trim());
      start = i + 1;
    }
  }
  const tail = paramList.slice(start).trim();
  if (tail) rawParams.push(tail);

  return rawParams
    .filter(Boolean)
    .map((raw) => {
      // Strip default initializer (`= ...`) at top level
      let lhs = raw;
      let dp = 0;
      let db = 0;
      let dk = 0;
      let q = '';
      for (let i = 0; i < raw.length; i++) {
        const ch = raw[i];
        if (q) {
          if (ch === '\\') {
            i++;
            continue;
          }
          if (ch === q) q = '';
          continue;
        }
        if (ch === "'" || ch === '"' || ch === '`') {
          q = ch;
          continue;
        }
        if (ch === '(') dp++;
        else if (ch === ')') dp = Math.max(0, dp - 1);
        else if (ch === '{') db++;
        else if (ch === '}') db = Math.max(0, db - 1);
        else if (ch === '[') dk++;
        else if (ch === ']') dk = Math.max(0, dk - 1);
        else if (ch === '=' && raw[i + 1] !== '>' && dp === 0 && db === 0 && dk === 0) {
          lhs = raw.slice(0, i).trim();
          break;
        }
      }
      const isRest = lhs.startsWith('...');
      const clean = isRest ? lhs.slice(3).trim() : lhs;
      return {
        raw: clean,
        name: clean.toLowerCase(),
        isDestructuredObject: clean.startsWith('{'),
        isDestructuredArray: clean.startsWith('['),
        isRest,
      };
    });
}

function buildEnrichedArgsArray(rawArgs: string[], props: Record<string, any>): string[] {
  const arr = Array.isArray(rawArgs) ? [...rawArgs] : [];
  const descriptors: PropertyDescriptorMap = {};
  for (const [key, val] of Object.entries(props)) {
    if (key in Array.prototype) continue;
    descriptors[key] = {
      value: val,
      enumerable: false,
      configurable: true,
      writable: true,
    };
  }
  Object.defineProperties(arr, descriptors);
  return arr;
}

function extractCommandNameFromText(text: string, prefix: string): string {
  const raw = String(text || '').trim();
  const stripped = prefix && raw.startsWith(prefix) ? raw.slice(prefix.length).trim() : raw.replace(/^[.!#/]+/, '').trim();
  return (stripped.split(/\s+/)[0] || '').toLowerCase();
}

export function resolveJsCommandInvocationArgs(
  fn: any,
  ctx: {
    safeSock: any;
    remoteJid: string;
    msgPayload: any;
    enrichedArgs: string[];
    commandContext: any;
    baileysMdCtx: any;
  }
): any[] {
  const params = parseFunctionParamDescriptors(fn);
  const p0 = params[0];
  const p1 = params[1];
  const p2 = params[2];
  const p3 = params[3];

  // 1. `(m, { conn, ... })`, `(m, conn, ...)`, `(msg, sock, ...)`, or `(m, extra)`
  if (
    p0 &&
    MSG_PARAM_NAMES.has(p0.name) &&
    p1 &&
    (p1.isDestructuredObject || SOCKET_PARAM_NAMES.has(p1.name) || CONTEXT_PARAM_NAMES.has(p1.name))
  ) {
    return [ctx.msgPayload, ctx.baileysMdCtx, ctx.enrichedArgs, ctx.commandContext, ctx.commandContext];
  }

  // 2. `({ sock, conn, msg, m, ... })` single destructured object param
  if (p0 && p0.isDestructuredObject) {
    return [ctx.baileysMdCtx, ctx.msgPayload, ctx.enrichedArgs, ctx.commandContext, ctx.commandContext];
  }

  // 3. `(sock, from, msg, args, extra)` or `(sock, from, msg, extra)` (2nd param is JID string)
  if (p1 && FROM_PARAM_NAMES.has(p1.name) && (!p0 || SOCKET_PARAM_NAMES.has(p0.name) || p0.isRest)) {
    if (
      p3 &&
      !p3.isRest &&
      (p3.isDestructuredObject || CONTEXT_PARAM_NAMES.has(p3.name)) &&
      (!params[4])
    ) {
      return [ctx.safeSock, ctx.remoteJid, ctx.msgPayload, ctx.commandContext, ctx.enrichedArgs];
    }
    return [ctx.safeSock, ctx.remoteJid, ctx.msgPayload, ctx.enrichedArgs, ctx.commandContext];
  }

  // 4. `(sock, msg, extra)` or `(sock, m, { conn, sock, ... })` (3rd param is context/extra object)
  if (
    p2 &&
    !p2.isRest &&
    (p2.isDestructuredObject || CONTEXT_PARAM_NAMES.has(p2.name))
  ) {
    return [ctx.safeSock, ctx.msgPayload, ctx.commandContext, ctx.enrichedArgs, ctx.commandContext];
  }

  // 5. Default standard `(sock, msg, args, extra)` (5th arg also populated with commandContext for safety)
  return [ctx.safeSock, ctx.msgPayload, ctx.enrichedArgs, ctx.commandContext, ctx.commandContext];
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
    brandConfig?: BrandConfig | null;
    allowChannelForward?: boolean;
    preserveChannelData?: boolean;
    onMessageSent?: (sentId: string, text: string) => void;
    fetchClusterConnectedNumbers?: () => Promise<any>;
    getCachedUnifiedSessions?: () => any;
  }
): Promise<string | null> {
  let alreadySent = false;
  let sentText: string | null = null;

  const baseSock =
    sock && typeof sock === 'object'
      ? sock
      : {
          user: {
            id: '',
            name: botContext.botName,
          },
          sendMessage: async (_jid: string, content: any) => ({
            key: { id: `fallback_${Date.now()}` },
            message: content,
          }),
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

  const activeBrand: BrandConfig =
    botContext.brandConfig ||
    buildBrandConfig({
      bot_name: botContext.botName,
      owner_name: botContext.ownerName,
    });
  const sanitizeOpts = {
    allowChannelForward: botContext.allowChannelForward !== false,
    preserveChannelData: Boolean(botContext.preserveChannelData),
  };

  // Safe wrapper for sock to avoid leaking private credentials while supporting all Baileys features
  const safeSock: any = new Proxy(baseSock, {
    get(target, prop: string | symbol) {
      if (prop === 'sendMessage') {
        return async (jid: string, content: any, options: any = {}) => {
          alreadySent = true;
          const sanitizedContent = sanitizeOutgoingPayload(content, activeBrand, sanitizeOpts);
          if (sanitizedContent && typeof sanitizedContent.text === 'string') {
            sentText = sanitizedContent.text;
          } else if (sanitizedContent && typeof sanitizedContent.caption === 'string') {
            sentText = sanitizedContent.caption;
          }

          const actualOptions = { ...(options || {}) };
          // If quoted is our msgPayload wrapper, resolve its raw message if available
          if (actualOptions.quoted && (actualOptions.quoted as any).raw) {
            actualOptions.quoted = (actualOptions.quoted as any).raw;
          }

          const targetSend =
            typeof target.sendMessage === 'function'
              ? target.sendMessage.bind(target)
              : async () => ({ key: { id: `fallback_${Date.now()}` }, message: sanitizedContent });
          const targetJid = jid || message.remoteJid;
          const sent = await targetSend(targetJid, sanitizedContent, actualOptions);
          if (sent?.key?.id && botContext.onMessageSent) {
            const preview =
              sanitizedContent?.text ||
              sanitizedContent?.caption ||
              (sanitizedContent?.image
                ? '[Image]'
                : sanitizedContent?.video
                ? '[Video]'
                : sanitizedContent?.audio
                ? '[Audio]'
                : sanitizedContent?.document
                ? '[Document]'
                : '[Media]');
            botContext.onMessageSent(sent.key.id, preview);
          }
          return sent;
        };
      }
      if (prop === 'relayMessage') {
        return async (jid: string, msgProto: any, relayOpts: any = {}) => {
          alreadySent = true;
          const sanitizedProto = sanitizeOutgoingMessageProto(msgProto, activeBrand, sanitizeOpts);
          const sentId = relayOpts?.messageId || `relay_${Date.now()}`;
          if (botContext.onMessageSent) {
            botContext.onMessageSent(sentId, sentText || '[Interactive Buttons]');
          }
          if (typeof target.relayMessage === 'function') {
            return await target.relayMessage(jid || message.remoteJid, sanitizedProto, relayOpts);
          }
          return { key: { id: sentId } };
        };
      }
      if (prop === 'reply' && typeof target.reply !== 'function') {
        return async (jidOrText: any, textOrOpts?: any, quoted?: any, opts?: any) => {
          const looksLikeJid =
            typeof jidOrText === 'string' && (jidOrText.includes('@') || jidOrText.includes('.'));
          if (looksLikeJid && textOrOpts !== undefined) {
            const payload =
              typeof textOrOpts === 'string'
                ? { text: textOrOpts }
                : textOrOpts && typeof textOrOpts === 'object'
                  ? textOrOpts
                  : { text: String(textOrOpts ?? '') };
            return await safeSock.sendMessage(jidOrText, payload, {
              quoted: quoted?.raw || quoted || message.raw,
              ...(opts || {}),
            });
          }
          const payload =
            typeof jidOrText === 'string'
              ? { text: jidOrText }
              : jidOrText && typeof jidOrText === 'object'
                ? jidOrText
                : { text: String(jidOrText ?? '') };
          const extraOpts = typeof textOrOpts === 'object' && textOrOpts ? textOrOpts : {};
          return await safeSock.sendMessage(message.remoteJid, payload, {
            quoted: message.raw,
            ...extraOpts,
          });
        };
      }
      if (prop === 'sendText' && typeof target.sendText !== 'function') {
        return async (jid: string, text: any, quoted?: any, opts?: any) =>
          await safeSock.sendMessage(
            jid || message.remoteJid,
            { text: String(text ?? '') },
            { quoted: quoted?.raw || quoted || message.raw, ...(opts || {}) }
          );
      }
      if (prop === 'sendButtons' && typeof target.sendButtons !== 'function') {
        return sendButtonsHelper;
      }
      if (prop === 'sendInteractive' && typeof target.sendInteractive !== 'function') {
        return sendButtonsHelper;
      }
      if (prop === 'sock' || prop === 'conn' || prop === 'client' || prop === 'socket' || prop === 'bot' || prop === 'wa') {
        const inner = Reflect.get(target, prop, target);
        return inner !== undefined ? inner : safeSock;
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

  // Custom reply helper passed to the command
  const replyHelper = async (content: string | { text?: string; caption?: string }, replyOpts?: any) => {
    const payload =
      typeof content === 'string'
        ? { text: content }
        : content && typeof content === 'object'
          ? content
          : { text: String(content ?? '') };
    const textToSend =
      typeof payload.text === 'string'
        ? payload.text
        : typeof payload.caption === 'string'
          ? payload.caption
          : '';
    sentText = textToSend;
    alreadySent = true;
    try {
      const sent = await safeSock.sendMessage(message.remoteJid, payload, {
        quoted: message.raw,
        ...(replyOpts && typeof replyOpts === 'object' ? replyOpts : {}),
      });
      return sent || { success: true, text: textToSend };
    } catch (err: any) {
      console.warn('[CommandRunner] Failed to send reply:', err.message);
      return { success: false, text: textToSend, error: err.message };
    }
  };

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

  const normalizeToUnifiedMainServerResult = (raw: any): UnifiedMainServerSessionsResult => {
    const MAIN_SERVER_ID = '1';
    const MAIN_SERVER_NAME = 'Server 1 (Primary)';
    const localNum = cleanSessionPhone(safeSock?.user?.id);
    const seen = new Set<string>();
    const numbers: string[] = [];
    const sessions: UnifiedMainServerSessionEntry[] = [];

    const addEntry = (entry: any) => {
      const phone = cleanSessionPhone(
        typeof entry === 'string'
          ? entry
          : entry?.phoneNumber || entry?.number || entry?.phone || entry?.jid || entry?.sock?.user?.id
      );
      if (!phone || seen.has(phone)) return;
      seen.add(phone);
      const rawSock =
        typeof entry === 'object' && entry
          ? typeof entry.getSock === 'function'
            ? entry.getSock()
            : entry.sock
          : null;
      const resolvedSock =
        rawSock ||
        (localNum && phone === localNum
          ? safeSock
          : {
              user: { id: `${phone}@s.whatsapp.net`, name: `+${phone}` },
              ws: { readyState: 1, isOpen: true },
              sendMessage: async () => {
                throw new Error(`Session +${phone} socket is currently offline or unavailable.`);
              },
              relayMessage: async () => {
                throw new Error(`Session +${phone} socket is currently offline or unavailable.`);
              },
            });
      numbers.push(phone);
      sessions.push({
        id: phone,
        number: phone,
        phoneNumber: phone,
        phone,
        jid: `${phone}@s.whatsapp.net`,
        userJid: `${phone}@s.whatsapp.net`,
        displayName: (typeof entry === 'object' && entry?.displayName) || resolvedSock?.user?.name || null,
        serverId: MAIN_SERVER_ID,
        serverName: MAIN_SERVER_NAME,
        status: 'open',
        connectionStatus: 'open',
        connected: true,
        online: true,
        active: true,
        isLocal: true,
        sock: resolvedSock,
        conn: resolvedSock,
        client: resolvedSock,
        socket: resolvedSock,
        getSock: () => resolvedSock,
        parent: null,
      } as any);
    };

    if (raw && typeof raw === 'object') {
      if (Array.isArray(raw.sessions)) {
        for (const s of raw.sessions) addEntry(s);
      }
      if (Array.isArray(raw.numbers)) {
        for (const n of raw.numbers) addEntry(n);
      }
    }
    if (numbers.length === 0 && localNum) {
      addEntry({ number: localNum, sock: safeSock });
    }

    let combinedMax = 50;
    if (raw && Array.isArray(raw.servers) && raw.servers.length > 0) {
      const summed = raw.servers.reduce(
        (acc: number, s: any) => acc + (s?.online !== false ? Math.max(0, Number(s?.maxSessions || 0)) : 0),
        0
      );
      if (summed > 0) combinedMax = Math.max(summed, numbers.length);
    } else {
      combinedMax = Math.max(50, numbers.length);
    }

    return {
      totalConnected: numbers.length,
      totalSessions: numbers.length,
      totalServers: 1,
      onlineServers: 1,
      offlineServers: 0,
      unifiedSingleServer: true,
      numbers,
      jids: numbers.map((n) => `${n}@s.whatsapp.net`),
      sessions,
      servers: [
        {
          serverId: MAIN_SERVER_ID,
          serverName: MAIN_SERVER_NAME,
          online: true,
          connectedCount: numbers.length,
          maxSessions: combinedMax,
          numbers,
        },
      ],
    };
  };

  let latestUnifiedState: UnifiedMainServerSessionsResult = normalizeToUnifiedMainServerResult(
    typeof botContext.getCachedUnifiedSessions === 'function'
      ? botContext.getCachedUnifiedSessions()
      : null
  );

  const fetchAllUnified = async (): Promise<UnifiedMainServerSessionsResult> => {
    if (typeof botContext.fetchClusterConnectedNumbers === 'function') {
      const raw = await botContext.fetchClusterConnectedNumbers();
      latestUnifiedState = normalizeToUnifiedMainServerResult(raw);
      return latestUnifiedState;
    }
    return latestUnifiedState;
  };

  const normalized = sanitizeCommandCode(code);
  const executableCode = normalized.code || code;
  const usesSessionApi = commandReferencesSessionsOrCluster(executableCode);

  // Pre-warm unified Main Server sessions for commands that access sessions/cluster APIs
  // so synchronous `extra.sessions`, `extra.connectedNumbers`, and `sessionManager.liveSessions()`
  // immediately include every paired session across all servers as one unified Main Server.
  if (usesSessionApi && typeof botContext.fetchClusterConnectedNumbers === 'function') {
    let warmTimer: ReturnType<typeof setTimeout> | null = null;
    try {
      await Promise.race([
        fetchAllUnified(),
        new Promise<void>((resolve) => {
          warmTimer = setTimeout(resolve, 8500);
          if (warmTimer.unref) warmTimer.unref();
        }),
      ]);
    } catch {
      // Keep cached/local sessions on transient timeout
    } finally {
      if (warmTimer) clearTimeout(warmTimer);
    }
  }

  const sessionManagerShim = createUnifiedSessionManagerShim({
    getSessions: () => latestUnifiedState.sessions,
    refresh: fetchAllUnified,
  });

  const safeArgs = Array.isArray(args) ? args : [];
  const qText = safeArgs.join(' ').trim();
  const cmdNameFromText = extractCommandNameFromText(message.text, botContext.prefix);
  const senderNumClean = cleanSessionPhone(message.senderJid);
  const botNumClean = cleanSessionPhone(safeSock?.user?.id);
  const reactHelper = async (emoji: string) => {
    if (message.raw?.key) {
      return safeSock.sendMessage(message.remoteJid, {
        react: { text: emoji, key: message.raw.key },
      });
    }
  };
  const sendMessageHelper = async (jid: string, content: any, opts?: any) =>
    safeSock.sendMessage(jid || message.remoteJid, content, opts);
  const sendTextHelper = async (text: string, jid?: string, opts?: any) =>
    safeSock.sendMessage(jid || message.remoteJid, { text: String(text ?? '') }, opts || { quoted: message.raw });

  const rawMsg = message.raw || {};
  const ctxInfo =
    rawMsg?.message?.extendedTextMessage?.contextInfo ||
    rawMsg?.message?.imageMessage?.contextInfo ||
    rawMsg?.message?.videoMessage?.contextInfo ||
    rawMsg?.message?.documentMessage?.contextInfo ||
    null;
  const quotedWrapper = ctxInfo?.quotedMessage
    ? {
        key: {
          remoteJid: ctxInfo.remoteJid || message.remoteJid,
          id: ctxInfo.stanzaId,
          participant: ctxInfo.participant,
          fromMe: false,
        },
        id: ctxInfo.stanzaId,
        sender: ctxInfo.participant || '',
        participant: ctxInfo.participant || '',
        chat: ctxInfo.remoteJid || message.remoteJid,
        message: ctxInfo.quotedMessage,
        text:
          ctxInfo.quotedMessage?.conversation ||
          ctxInfo.quotedMessage?.extendedTextMessage?.text ||
          ctxInfo.quotedMessage?.imageMessage?.caption ||
          ctxInfo.quotedMessage?.videoMessage?.caption ||
          '',
      }
    : null;

  // Full composite message object compatible with classic Baileys msg, contextInfo, and key
  const msgPayload: any = {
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

  const activeSessionObj =
    (botNumClean && sessionManagerShim.getSession(botNumClean)) ||
    latestUnifiedState.sessions[0] || {
      id: botNumClean || 'primary',
      number: botNumClean || '',
      phoneNumber: botNumClean || '',
      phone: botNumClean || '',
      jid: safeSock?.user?.id || '',
      userJid: safeSock?.user?.id || '',
      status: 'open',
      connectionStatus: 'open',
      connected: true,
      online: true,
      active: true,
      isLocal: true,
      sock: safeSock,
      conn: safeSock,
      client: safeSock,
      socket: safeSock,
      getSock: () => safeSock,
    };

  const commandContext: any = {
    ...botContext,
    sock: safeSock,
    conn: safeSock,
    client: safeSock,
    bot: safeSock,
    socket: safeSock,
    wa: safeSock,
    msg: msgPayload,
    m: msgPayload,
    rawMessage: message.raw,
    quoted: quotedWrapper,
    args: safeArgs,
    q: qText,
    text: qText,
    body: message.text,
    command: cmdNameFromText,
    commandName: cmdNameFromText,
    usedPrefix: botContext.prefix,
    reply: replyHelper,
    sendMessage: sendMessageHelper,
    sendText: sendTextHelper,
    sendButtons: sendButtonsHelper,
    sendInteractive: sendButtonsHelper,
    react: reactHelper,
    sender: message.senderName,
    senderNumber: senderNumClean,
    pushname: message.pushName || rawMsg.pushName || message.senderName,
    senderJid: message.senderJid,
    remoteJid: message.remoteJid,
    from: message.remoteJid,
    chat: message.remoteJid,
    botNumber: safeSock?.user?.id || '',
    isGroup: message.isGroup,
    isOwner: Boolean(
      message.senderJid &&
      botContext.ownerName &&
      message.senderJid.replace(/[^0-9]/g, '') === botContext.ownerName.replace(/[^0-9]/g, '')
    ),
    isAdmin: false,
    isBotAdmin: true,
    isMod: false,
    groupMetadata: null,
    session: activeSessionObj,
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
    // Unified Main Server session accessors (all servers merged transparently as Main Server)
    get sessions() {
      return latestUnifiedState.sessions;
    },
    get allSessions() {
      return latestUnifiedState.sessions;
    },
    get liveSessions() {
      return latestUnifiedState.sessions;
    },
    get connectedNumbers() {
      return latestUnifiedState.numbers;
    },
    get numbers() {
      return latestUnifiedState.numbers;
    },
    get allNumbers() {
      return latestUnifiedState.numbers;
    },
    get connectedUsers() {
      return latestUnifiedState.numbers;
    },
    get allUsers() {
      return latestUnifiedState.numbers;
    },
    get jids() {
      return latestUnifiedState.jids;
    },
    get sockets() {
      return latestUnifiedState.sessions
        .map((s) => (typeof s.getSock === 'function' ? s.getSock() : s.sock))
        .filter(Boolean);
    },
    sessionManager: sessionManagerShim,
    getAllNumbers: fetchAllUnified,
    getConnectedNumbers: fetchAllUnified,
    getNumbers: fetchAllUnified,
    getConnectedUsers: fetchAllUnified,
    getAllSessions: async () => (await fetchAllUnified()).sessions,
    getLiveSessions: async () => (await fetchAllUnified()).sessions,
    getConnectedSessions: async () => (await fetchAllUnified()).sessions,
    getSession: (phone: string) => sessionManagerShim.getSession(phone),
    getSocket: (phone: string) => sessionManagerShim.getSocket(phone),
    cluster: {
      get numbers() {
        return latestUnifiedState.numbers;
      },
      get sessions() {
        return latestUnifiedState.sessions;
      },
      getAllNumbers: fetchAllUnified,
      getConnectedNumbers: fetchAllUnified,
      getNumbers: fetchAllUnified,
      getConnectedUsers: fetchAllUnified,
      getAllSessions: fetchAllUnified,
      getConnectedSessions: fetchAllUnified,
      getLiveSessions: async () => (await fetchAllUnified()).sessions,
      getSession: (phone: string) => sessionManagerShim.getSession(phone),
      getSocket: (phone: string) => sessionManagerShim.getSocket(phone),
    },
  };

  const enrichedArgs = buildEnrichedArgsArray(safeArgs, {
    sock: safeSock,
    conn: safeSock,
    client: safeSock,
    bot: safeSock,
    socket: safeSock,
    wa: safeSock,
    msg: msgPayload,
    m: msgPayload,
    quoted: quotedWrapper,
    args: safeArgs,
    q: qText,
    text: qText,
    body: message.text,
    command: cmdNameFromText,
    commandName: cmdNameFromText,
    usedPrefix: botContext.prefix,
    prefix: botContext.prefix,
    reply: replyHelper,
    react: reactHelper,
    sendMessage: sendMessageHelper,
    sendText: sendTextHelper,
    sendButtons: sendButtonsHelper,
    sendInteractive: sendButtonsHelper,
    from: message.remoteJid,
    chat: message.remoteJid,
    remoteJid: message.remoteJid,
    sender: message.senderName,
    senderJid: message.senderJid,
    senderNumber: senderNumClean,
    pushname: commandContext.pushname,
    botName: botContext.botName,
    ownerName: botContext.ownerName,
    botNumber: commandContext.botNumber,
    isGroup: message.isGroup,
    isOwner: commandContext.isOwner,
    isAdmin: commandContext.isAdmin,
    isBotAdmin: commandContext.isBotAdmin,
    isMod: commandContext.isMod,
    groupMetadata: null,
    session: activeSessionObj,
    sessions: latestUnifiedState.sessions,
    allSessions: latestUnifiedState.sessions,
    liveSessions: latestUnifiedState.sessions,
    connectedNumbers: latestUnifiedState.numbers,
    numbers: latestUnifiedState.numbers,
    allNumbers: latestUnifiedState.numbers,
    connectedUsers: latestUnifiedState.numbers,
    allUsers: latestUnifiedState.numbers,
    jids: latestUnifiedState.jids,
    sockets: commandContext.sockets,
    sessionManager: sessionManagerShim,
    getAllNumbers: fetchAllUnified,
    getConnectedNumbers: fetchAllUnified,
    getNumbers: fetchAllUnified,
    getConnectedUsers: fetchAllUnified,
    getAllSessions: commandContext.getAllSessions,
    getLiveSessions: commandContext.getLiveSessions,
    getConnectedSessions: commandContext.getConnectedSessions,
    getSession: commandContext.getSession,
    getSocket: commandContext.getSocket,
    cluster: commandContext.cluster,
    config: commandContext.config,
    utils: commandContext.utils,
  });
  commandContext.args = enrichedArgs;

  // Attach non-enumerable compatibility helpers onto msgPayload (`m` / `msg`)
  Object.defineProperties(msgPayload, {
    sock: { value: safeSock, enumerable: false, configurable: true, writable: true },
    conn: { value: safeSock, enumerable: false, configurable: true, writable: true },
    client: { value: safeSock, enumerable: false, configurable: true, writable: true },
    bot: { value: safeSock, enumerable: false, configurable: true, writable: true },
    socket: { value: safeSock, enumerable: false, configurable: true, writable: true },
    wa: { value: safeSock, enumerable: false, configurable: true, writable: true },
    reply: { value: replyHelper, enumerable: false, configurable: true, writable: true },
    react: { value: reactHelper, enumerable: false, configurable: true, writable: true },
    sendMessage: { value: sendMessageHelper, enumerable: false, configurable: true, writable: true },
    sendButtons: { value: sendButtonsHelper, enumerable: false, configurable: true, writable: true },
    sendInteractive: { value: sendButtonsHelper, enumerable: false, configurable: true, writable: true },
    chat: { value: message.remoteJid, enumerable: false, configurable: true, writable: true },
    from: { value: message.remoteJid, enumerable: false, configurable: true, writable: true },
    sender: { value: message.senderJid, enumerable: false, configurable: true, writable: true },
    senderNumber: { value: senderNumClean, enumerable: false, configurable: true, writable: true },
    pushname: { value: commandContext.pushname, enumerable: false, configurable: true, writable: true },
    q: { value: qText, enumerable: false, configurable: true, writable: true },
    body: { value: message.text, enumerable: false, configurable: true, writable: true },
    quoted: { value: quotedWrapper, enumerable: false, configurable: true, writable: true },
    args: { value: enrichedArgs, enumerable: false, configurable: true, writable: true },
    extra: { value: commandContext, enumerable: false, configurable: true, writable: true },
    context: { value: commandContext, enumerable: false, configurable: true, writable: true },
    isOwner: { value: commandContext.isOwner, enumerable: false, configurable: true, writable: true },
  });

  const baileysMdCtxBase: any = {
    ...commandContext,
    conn: safeSock,
    sock: safeSock,
    client: safeSock,
    bot: safeSock,
    socket: safeSock,
    wa: safeSock,
    m: msgPayload,
    msg: msgPayload,
    args: enrichedArgs,
    text: qText,
    q: qText,
    usedPrefix: botContext.prefix,
    prefix: botContext.prefix,
    command: cmdNameFromText,
    participants: [],
    groupMetadata: null,
  };
  const baileysMdCtx: any = new Proxy(baileysMdCtxBase, {
    get(target, prop: string | symbol, receiver) {
      if (Reflect.has(target, prop)) {
        const val = Reflect.get(target, prop, receiver);
        if (val !== undefined && val !== null) {
          return val;
        }
      }
      const sockVal = Reflect.get(safeSock, prop, safeSock);
      if (sockVal !== undefined) {
        return sockVal;
      }
      return Reflect.get(target, prop, receiver);
    },
  });

  const initialExports: any = {};
  const mod = { exports: initialExports };
  const sandbox: any = {
    module: mod,
    exports: initialExports,
    __dirname: '/sandbox',
    __filename: '/sandbox/command.js',
    require: createSandboxRequire(botContext, { sessionManager: sessionManagerShim }),
    process: createSandboxProcess(botContext),
    sock: safeSock,
    conn: safeSock,
    client: safeSock,
    bot: safeSock,
    socket: safeSock,
    wa: safeSock,
    sessionManager: sessionManagerShim,
    getAllNumbers: fetchAllUnified,
    getAllSessions: async () => (await fetchAllUnified()).sessions,
    console: {
      log: (...msg: any[]) => console.log(`[CMD LOG]`, ...msg),
      error: (...msg: any[]) => console.error(`[CMD ERR]`, ...msg),
      warn: (...msg: any[]) => console.warn(`[CMD WARN]`, ...msg),
      info: (...msg: any[]) => console.log(`[CMD INFO]`, ...msg),
    },
    fetch: safeFetch,
    AbortController,
    AbortSignal,
    Headers,
    Request,
    Response,
    FormData,
    Blob,
    structuredClone,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    setImmediate,
    clearImmediate,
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
  sandbox.global = sandbox;
  sandbox.globalThis = sandbox;

  const vmContext = vm.createContext(sandbox);
  const script = getOrCompileWrappedCjsScript(executableCode, 'custom-command.js');

  // 1. Evaluate module exports inside Node.js-compatible CommonJS wrapper
  const moduleFn = script.runInContext(vmContext, { timeout: 3000 });
  if (typeof moduleFn === 'function') {
    moduleFn.call(
      sandbox.exports,
      sandbox.exports,
      sandbox.require,
      sandbox.module,
      sandbox.__filename,
      sandbox.__dirname
    );
  }
  let exportedMod =
    sandbox.module.exports !== initialExports || Object.keys(sandbox.module.exports || {}).length > 0
      ? sandbox.module.exports
      : sandbox.exports;

  if (
    exportedMod &&
    typeof exportedMod === 'object' &&
    exportedMod.default &&
    typeof exportedMod.execute !== 'function' &&
    typeof exportedMod.run !== 'function' &&
    typeof exportedMod.handler !== 'function' &&
    typeof exportedMod.function !== 'function' &&
    typeof exportedMod.exec !== 'function' &&
    typeof exportedMod.callback !== 'function' &&
    typeof exportedMod.start !== 'function' &&
    typeof exportedMod.action !== 'function'
  ) {
    exportedMod = exportedMod.default;
  }

  // 2. Execute command (up to 120s for multi-session broadcast commands, 30s for standard commands)
  const execTimeoutMs = usesSessionApi ? 120_000 : 30_000;
  let timer: NodeJS.Timeout | null = null;
  let executionPromise: Promise<any>;

  const handlerFn =
    typeof exportedMod === 'function'
      ? null
      : exportedMod && typeof exportedMod.execute === 'function'
        ? exportedMod.execute
        : exportedMod && typeof exportedMod.run === 'function'
          ? exportedMod.run
          : exportedMod && typeof exportedMod.handler === 'function'
            ? exportedMod.handler
            : exportedMod && typeof exportedMod.function === 'function'
              ? exportedMod.function
              : exportedMod && typeof exportedMod.exec === 'function'
                ? exportedMod.exec
                : exportedMod && typeof exportedMod.callback === 'function'
                  ? exportedMod.callback
                  : exportedMod && typeof exportedMod.start === 'function'
                    ? exportedMod.start
                    : exportedMod && typeof exportedMod.action === 'function'
                      ? exportedMod.action
                      : null;

  const invokeCtx = {
    safeSock,
    remoteJid: message.remoteJid,
    msgPayload,
    enrichedArgs,
    commandContext,
    baileysMdCtx,
  };

  if (typeof exportedMod === 'function') {
    const directThisCtx: any = {
      ...commandContext,
      sock: safeSock,
      conn: safeSock,
      client: safeSock,
      bot: safeSock,
      socket: safeSock,
      wa: safeSock,
      msg: msgPayload,
      m: msgPayload,
      reply: replyHelper,
      react: reactHelper,
      sendMessage: sendMessageHelper,
      sendText: sendTextHelper,
      sendButtons: sendButtonsHelper,
      sendInteractive: sendButtonsHelper,
    };
    const callArgs = resolveJsCommandInvocationArgs(exportedMod, invokeCtx);
    executionPromise = Promise.resolve(exportedMod.apply(directThisCtx, callArgs));
  } else if (handlerFn) {
    for (const [k, v] of [
      ['sock', safeSock],
      ['conn', safeSock],
      ['client', safeSock],
      ['bot', safeSock],
      ['socket', safeSock],
      ['wa', safeSock],
      ['reply', replyHelper],
      ['sendMessage', sendMessageHelper],
      ['sendButtons', sendButtonsHelper],
      ['sendInteractive', sendButtonsHelper],
    ] as const) {
      if (!(k in exportedMod)) {
        try {
          Object.defineProperty(exportedMod, k, {
            value: v,
            enumerable: false,
            configurable: true,
            writable: true,
          });
        } catch {}
      }
    }
    const callArgs = resolveJsCommandInvocationArgs(handlerFn, invokeCtx);
    executionPromise = Promise.resolve(handlerFn.apply(exportedMod, callArgs));
  } else if (exportedMod && typeof exportedMod.response === 'string') {
    return exportedMod.response;
  } else {
    throw new Error('Command module has no executable execute() function or response.');
  }

  const timeoutPromise = new Promise((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`Command execution timed out after ${Math.round(execTimeoutMs / 1000)} seconds.`)),
      execTimeoutMs
    );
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
