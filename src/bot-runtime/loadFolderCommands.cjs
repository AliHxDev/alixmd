const fs = require('fs');
const path = require('path');
const Module = require('module');
const { createRequire } = require('module');

const adapter = require('./utils/adapter.cjs');
const commandLoader = require('./utils/commandLoader.cjs');
const baileysBridge = require('./lib/baileysBridge.cjs');
const { createPluginAxios } = require('./utils/ytFallbackAxios.cjs');
const pluginAxios = createPluginAxios();

const ROOT_DIR = process.cwd();
const COMMANDS_DIR = path.join(ROOT_DIR, 'commands');
const RUNTIME_DIR = __dirname;

const INTERNAL_MAP = {
  'config': path.join(RUNTIME_DIR, 'config.cjs'),
  'config.js': path.join(RUNTIME_DIR, 'config.cjs'),
  'database': path.join(RUNTIME_DIR, 'database.cjs'),
  'database.js': path.join(RUNTIME_DIR, 'database.cjs'),
  'handler': path.join(RUNTIME_DIR, 'handler.cjs'),
  'handler.js': path.join(RUNTIME_DIR, 'handler.cjs'),
};

function resolveInternalModule(fromFile, request) {
  if (!request || typeof request !== 'string') return null;

  // Bare gifted-btns fallback wrapper if needed? Real gifted-btns works, but utils/gifted-btns routes to our wrapper
  if (!request.startsWith('.')) return null;

  const absTarget = path.resolve(path.dirname(fromFile), request);
  const rel = path.relative(ROOT_DIR, absTarget).replace(/\\/g, '/');

  if (INTERNAL_MAP[rel]) return INTERNAL_MAP[rel];

  const relClean = rel.replace(/\.js$/, '');
  if (relClean.startsWith('lib/') || relClean.startsWith('utils/')) {
    const candidate = path.join(RUNTIME_DIR, relClean + '.cjs');
    if (fs.existsSync(candidate)) return candidate;
  }

  // Fallback for static binary assets referenced relative to commands (e.g. ../../utils/bot_image.jpg)
  if (rel.endsWith('bot_image.jpg') || rel.endsWith('menu_default.mp4')) {
    const assetCandidate = path.join(RUNTIME_DIR, rel);
    if (fs.existsSync(assetCandidate)) return assetCandidate;
  }

  return null;
}

function loadCjsCommandFile(filePath) {
  const code = fs.readFileSync(filePath, 'utf8');
  const m = new Module(filePath);
  m.filename = filePath;
  m.paths = Module._nodeModulePaths(path.dirname(filePath));

  const realRequire = createRequire(filePath);
  m.require = function patchedRequire(req) {
    if (req === '@whiskeysockets/baileys') {
      return baileysBridge.getBaileys();
    }
    if (req === 'axios') {
      return pluginAxios;
    }
    if (req === 'node-fetch') {
      return async function pluginFetch(url, opts = {}) {
        const method = String(opts.method || 'GET').toUpperCase();
        const axCfg = {
          headers: opts.headers || {},
          timeout: opts.timeout || 25000,
          validateStatus: () => true,
        };
        const res = method === 'POST'
          ? await pluginAxios.post(String(url), opts.body, axCfg)
          : await pluginAxios.get(String(url), axCfg);
        const rawData = res.data;
        return {
          ok: res.status >= 200 && res.status < 300,
          status: res.status,
          headers: {
            get: (k) => res.headers?.[String(k || '').toLowerCase()] || null,
          },
          json: async () => (typeof rawData === 'string' ? JSON.parse(rawData) : rawData),
          text: async () => (typeof rawData === 'string' ? rawData : Buffer.isBuffer(rawData) ? rawData.toString('utf8') : JSON.stringify(rawData)),
          buffer: async () => (Buffer.isBuffer(rawData) ? rawData : Buffer.from(typeof rawData === 'string' ? rawData : JSON.stringify(rawData))),
          arrayBuffer: async () => {
            const b = Buffer.isBuffer(rawData) ? rawData : Buffer.from(typeof rawData === 'string' ? rawData : JSON.stringify(rawData));
            return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
          },
        };
      };
    }
    const mapped = resolveInternalModule(filePath, req);
    if (mapped) {
      return require(mapped);
    }
    return realRequire(req);
  };

  adapter.resetBuffer();
  m._compile(code, filePath);
  const exported = m.exports;
  const buffered = adapter.flush();

  if (Array.isArray(exported) && exported.length > 0) {
    return exported;
  }
  if (exported && typeof exported === 'object' && (exported.name || exported.pattern || typeof exported.execute === 'function')) {
    return [adapter.fromObject(exported)];
  }
  if (buffered.length > 0) {
    return buffered;
  }
  return [];
}

function walkJsFiles(dir) {
  const results = [];
  if (!fs.existsSync(dir)) return results;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkJsFiles(full));
    } else if (entry.isFile() && entry.name.endsWith('.js')) {
      results.push(full);
    }
  }
  return results.sort();
}

let cachedResult = null;

// Intentional fast-engine aliases from commands/download/song.js, commands/download/videos.js,
// and native channel lookup commands that should keep priority over legacy duplicates.
const PROTECTED_FAST_ALIASES = new Set(['song', 'play', 'music', 'mp3', 'ytv', 'video', 'chinfo', 'getcid']);

function loadAllFolderCommands(force = false) {
  if (cachedResult && !force) return cachedResult;

  const files = walkJsFiles(COMMANDS_DIR);
  const commandsMap = new Map();
  const uniqueCommands = [];
  const errors = [];

  for (const filePath of files) {
    const folderCategory = path.basename(path.dirname(filePath)).toLowerCase();
    try {
      const list = loadCjsCommandFile(filePath);
      for (const item of list) {
        if (!item || !item.name || typeof item.execute !== 'function') continue;
        const cleanName = String(item.name).trim().toLowerCase();
        if (!cleanName) continue;

        const normalized = {
          ...item,
          name: cleanName,
          aliases: Array.isArray(item.aliases)
            ? item.aliases.map((a) => String(a).trim().toLowerCase()).filter(Boolean)
            : [],
          category: String(item.category || folderCategory || 'general').trim().toLowerCase(),
          description: String(item.description || item.desc || '').trim() || `${cleanName} command`,
          usage: String(item.usage || item.use || `.${cleanName}`).trim(),
          filePath: path.relative(ROOT_DIR, filePath).replace(/\\/g, '/'),
          folderCategory,
        };

        const existingEntry = commandsMap.get(cleanName);
        if (!existingEntry) {
          commandsMap.set(cleanName, normalized);
          uniqueCommands.push(normalized);
        } else if (existingEntry.name !== cleanName && !PROTECTED_FAST_ALIASES.has(cleanName)) {
          // An earlier plugin only claimed cleanName as a secondary alias; let the primary command win
          commandsMap.set(cleanName, normalized);
          uniqueCommands.push(normalized);
        }
        for (const alias of normalized.aliases) {
          if (!commandsMap.has(alias)) {
            commandsMap.set(alias, normalized);
          }
        }
      }
    } catch (err) {
      errors.push({
        file: path.relative(ROOT_DIR, filePath).replace(/\\/g, '/'),
        error: err && err.message ? err.message : String(err),
      });
    }
  }

  // Safe typo/shorthand aliases if not claimed by any plugin
  const FALLBACK_ALIASES = {
    gettpp: 'getpp',
    getdp: 'getpp',
    dp: 'getpp',
    getcid: 'chinfo',
    cid: 'getcid',
    getchannelid: 'getcid',
    channelid: 'getcid',
    chinfo: 'getcid',
    channelstats: 'chinfo',
  };
  for (const [alias, targetName] of Object.entries(FALLBACK_ALIASES)) {
    if (!commandsMap.has(alias) && commandsMap.has(targetName)) {
      commandsMap.set(alias, commandsMap.get(targetName));
    }
  }

  cachedResult = {
    totalFiles: files.length,
    uniqueCount: uniqueCommands.length,
    commands: uniqueCommands,
    commandsMap,
    errors,
  };
  return cachedResult;
}

commandLoader.setCommandsGetter(() => loadAllFolderCommands().commandsMap);

module.exports = {
  loadAllFolderCommands,
  getCommandsMap: () => loadAllFolderCommands().commandsMap,
  getUniqueCommands: () => loadAllFolderCommands().commands,
};
