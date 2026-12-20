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
const loadedFilesCache = new Map(); // normalized relPath -> normalized command array
const lazyCommandsMap = new Map(); // lowercase name/alias -> normalized command
let lazyIndexMap = null; // lowercase name/alias -> relPath
let indexedKnownFiles = null; // Set<relPath>
let lastIncrementalScanAt = 0;

const COMMAND_INDEX_PATH = path.join(RUNTIME_DIR, 'commandIndex.json');

// Intentional fast-engine aliases from commands/download/song.js, commands/download/videos.js,
// and native channel lookup commands that should keep priority over legacy duplicates.
const PROTECTED_FAST_ALIASES = new Set(['song', 'play', 'music', 'mp3', 'ytv', 'video', 'chinfo', 'getcid']);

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

function normalizeRelPath(filePath) {
  return path.relative(ROOT_DIR, filePath).replace(/\\/g, '/');
}

function loadSingleFileNormalized(filePath) {
  const relPath = normalizeRelPath(filePath);
  if (loadedFilesCache.has(relPath)) {
    return loadedFilesCache.get(relPath);
  }
  const folderCategory = path.basename(path.dirname(filePath)).toLowerCase();
  const list = loadCjsCommandFile(filePath);
  const normalizedList = [];
  for (const item of list) {
    if (!item || !item.name || typeof item.execute !== 'function') continue;
    const cleanName = String(item.name).trim().toLowerCase();
    if (!cleanName) continue;
    normalizedList.push({
      ...item,
      name: cleanName,
      aliases: Array.isArray(item.aliases)
        ? item.aliases.map((a) => String(a).trim().toLowerCase()).filter(Boolean)
        : [],
      category: String(item.category || folderCategory || 'general').trim().toLowerCase(),
      description: String(item.description || item.desc || '').trim() || `${cleanName} command`,
      usage: String(item.usage || item.use || `.${cleanName}`).trim(),
      filePath: relPath,
      folderCategory,
    });
  }
  loadedFilesCache.set(relPath, normalizedList);
  return normalizedList;
}

function registerNormalizedIntoMap(targetMap, normalizedList, uniqueList) {
  for (const normalized of normalizedList) {
    const cleanName = normalized.name;
    const existingEntry = targetMap.get(cleanName);
    if (!existingEntry) {
      targetMap.set(cleanName, normalized);
      if (uniqueList) uniqueList.push(normalized);
    } else if (existingEntry.name !== cleanName && !PROTECTED_FAST_ALIASES.has(cleanName)) {
      targetMap.set(cleanName, normalized);
      if (uniqueList) uniqueList.push(normalized);
    }
    for (const alias of normalized.aliases) {
      if (!targetMap.has(alias)) {
        targetMap.set(alias, normalized);
      }
    }
  }
}

function ensureLazyIndex() {
  if (lazyIndexMap) return lazyIndexMap;
  try {
    if (fs.existsSync(COMMAND_INDEX_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(COMMAND_INDEX_PATH, 'utf8'));
      if (parsed && parsed.map && typeof parsed.map === 'object') {
        const map = new Map();
        const filesSet = new Set(Array.isArray(parsed.files) ? parsed.files : []);
        for (const [k, v] of Object.entries(parsed.map)) {
          if (k && typeof v === 'string' && v) {
            map.set(String(k).toLowerCase(), v);
            filesSet.add(v);
          }
        }
        lazyIndexMap = map;
        indexedKnownFiles = filesSet;
        return lazyIndexMap;
      }
    }
  } catch {
    // Fallback below if index missing or unreadable
  }
  return null;
}

function scanNewFilesIncremental() {
  const now = Date.now();
  if (now - lastIncrementalScanAt < 10_000) return false;
  lastIncrementalScanAt = now;
  const idx = ensureLazyIndex();
  if (!idx || !indexedKnownFiles) return false;
  const diskFiles = walkJsFiles(COMMANDS_DIR);
  let addedAny = false;
  for (const absPath of diskFiles) {
    const relPath = normalizeRelPath(absPath);
    if (indexedKnownFiles.has(relPath)) continue;
    indexedKnownFiles.add(relPath);
    try {
      const normalizedList = loadSingleFileNormalized(absPath);
      registerNormalizedIntoMap(lazyCommandsMap, normalizedList, null);
      for (const item of normalizedList) {
        if (!idx.has(item.name)) idx.set(item.name, relPath);
        for (const alias of item.aliases) {
          if (!idx.has(alias)) idx.set(alias, relPath);
        }
      }
      addedAny = true;
    } catch {
      // Ignore broken newly dropped file
    }
  }
  return addedAny;
}

function resolveFromLazyFile(cleanKey, relPath) {
  const absPath = path.resolve(ROOT_DIR, relPath);
  if (!fs.existsSync(absPath)) return undefined;
  try {
    const normalizedList = loadSingleFileNormalized(absPath);
    // Register primary commands from this file so exact matches take priority
    registerNormalizedIntoMap(lazyCommandsMap, normalizedList, null);
    let direct = lazyCommandsMap.get(cleanKey);
    if (direct && direct.filePath === relPath) return direct;
    // Match explicitly within this file if another alias from a different file collided earlier
    const exactInFile =
      normalizedList.find((c) => c.name === cleanKey) ||
      normalizedList.find((c) => c.aliases.includes(cleanKey));
    if (exactInFile) {
      lazyCommandsMap.set(cleanKey, exactInFile);
      return exactInFile;
    }
    return direct;
  } catch {
    return undefined;
  }
}

/**
 * O(1) lazy command resolver: looks up the exact plugin file in commandIndex.json (<1ms)
 * and compiles ONLY that single file (~2-5ms cold, <0.01ms warm), never freezing the
 * event loop by recompiling all 468 files on first command or user typos.
 */
function findFolderCommandFast(nameOrAlias, allowRefresh = false) {
  const clean = String(nameOrAlias || '')
    .trim()
    .toLowerCase()
    .replace(/^[\.\!\#\/\u06d4]+/, '');
  if (!clean) return undefined;

  if (cachedResult) {
    const hit = cachedResult.commandsMap.get(clean);
    if (hit) return hit;
    if (allowRefresh && scanNewFilesIncremental()) {
      const added = lazyCommandsMap.get(clean);
      if (added) {
        cachedResult.commandsMap.set(clean, added);
        return added;
      }
    }
    return undefined;
  }

  const warm = lazyCommandsMap.get(clean);
  if (warm) return warm;

  const idx = ensureLazyIndex();
  if (!idx) {
    return loadAllFolderCommands(false).commandsMap.get(clean);
  }

  let relPath = idx.get(clean);
  if (!relPath && FALLBACK_ALIASES[clean]) {
    const targetName = FALLBACK_ALIASES[clean];
    const targetHit = findFolderCommandFast(targetName, false);
    if (targetHit) {
      lazyCommandsMap.set(clean, targetHit);
      return targetHit;
    }
  }

  if (relPath) {
    const resolved = resolveFromLazyFile(clean, relPath);
    if (resolved) return resolved;
  }

  if (allowRefresh && scanNewFilesIncremental()) {
    const freshHit = lazyCommandsMap.get(clean);
    if (freshHit) return freshHit;
    const freshPath = idx.get(clean);
    if (freshPath) return resolveFromLazyFile(clean, freshPath);
  }

  return undefined;
}

function loadAllFolderCommands(force = false) {
  if (cachedResult && !force) return cachedResult;
  if (force) {
    loadedFilesCache.clear();
    lazyCommandsMap.clear();
  }

  const files = walkJsFiles(COMMANDS_DIR);
  const commandsMap = new Map();
  const uniqueCommands = [];
  const errors = [];

  for (const filePath of files) {
    try {
      const normalizedList = loadSingleFileNormalized(filePath);
      registerNormalizedIntoMap(commandsMap, normalizedList, uniqueCommands);
    } catch (err) {
      errors.push({
        file: normalizeRelPath(filePath),
        error: err && err.message ? err.message : String(err),
      });
    }
  }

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

function removeFolderCommandFile(relPathInput) {
  const relPath = String(relPathInput || '').replace(/\\/g, '/').replace(/^\/+/, '');
  if (!relPath) return false;
  let removed = false;
  const prevList = loadedFilesCache.get(relPath);
  if (prevList) {
    for (const item of prevList) {
      if (item && item.name) {
        if (lazyCommandsMap.get(item.name)?.filePath === relPath) {
          lazyCommandsMap.delete(item.name);
        }
        if (cachedResult?.commandsMap.get(item.name)?.filePath === relPath) {
          cachedResult.commandsMap.delete(item.name);
        }
      }
      if (Array.isArray(item?.aliases)) {
        for (const alias of item.aliases) {
          if (lazyCommandsMap.get(alias)?.filePath === relPath) {
            lazyCommandsMap.delete(alias);
          }
          if (cachedResult?.commandsMap.get(alias)?.filePath === relPath) {
            cachedResult.commandsMap.delete(alias);
          }
        }
      }
    }
    loadedFilesCache.delete(relPath);
    removed = true;
  }
  if (indexedKnownFiles) {
    indexedKnownFiles.delete(relPath);
  }
  if (lazyIndexMap) {
    for (const [k, v] of lazyIndexMap.entries()) {
      if (v === relPath) lazyIndexMap.delete(k);
    }
  }
  if (cachedResult && Array.isArray(cachedResult.commands)) {
    const before = cachedResult.commands.length;
    cachedResult.commands = cachedResult.commands.filter((c) => c && c.filePath !== relPath);
    if (cachedResult.commands.length !== before) {
      cachedResult.uniqueCount = cachedResult.commands.length;
      removed = true;
    }
  }
  return removed;
}

function reloadSingleFolderCommandFile(relPathInput) {
  const relPath = String(relPathInput || '').replace(/\\/g, '/').replace(/^\/+/, '');
  if (!relPath) return false;
  const absPath = path.resolve(ROOT_DIR, relPath);
  const commandsBase = path.resolve(ROOT_DIR, 'commands');
  if (!absPath.startsWith(commandsBase + path.sep) || !fs.existsSync(absPath)) {
    return removeFolderCommandFile(relPath);
  }
  removeFolderCommandFile(relPath);
  try {
    const normalizedList = loadSingleFileNormalized(absPath);
    loadedFilesCache.set(relPath, normalizedList);
    if (indexedKnownFiles) {
      indexedKnownFiles.add(relPath);
    }
    if (lazyIndexMap) {
      for (const item of normalizedList) {
        if (item.name) lazyIndexMap.set(item.name, relPath);
        if (Array.isArray(item.aliases)) {
          for (const alias of item.aliases) {
            lazyIndexMap.set(alias, relPath);
          }
        }
      }
    }
    for (const item of normalizedList) {
      if (item.name) lazyCommandsMap.set(item.name, item);
      if (Array.isArray(item.aliases)) {
        for (const alias of item.aliases) {
          lazyCommandsMap.set(alias, item);
        }
      }
      if (cachedResult) {
        if (item.name) cachedResult.commandsMap.set(item.name, item);
        if (Array.isArray(item.aliases)) {
          for (const alias of item.aliases) {
            cachedResult.commandsMap.set(alias, item);
          }
        }
        cachedResult.commands.push(item);
      }
    }
    if (cachedResult) {
      cachedResult.uniqueCount = cachedResult.commands.length;
    }
    return normalizedList.length > 0;
  } catch {
    return false;
  }
}

commandLoader.setCommandsGetter(() => loadAllFolderCommands().commandsMap);

module.exports = {
  loadAllFolderCommands,
  findFolderCommandFast,
  reloadSingleFolderCommandFile,
  removeFolderCommandFile,
  getCommandsMap: () => loadAllFolderCommands().commandsMap,
  getUniqueCommands: () => loadAllFolderCommands().commands,
  getLazyLoadedFileCount: () => loadedFilesCache.size,
};
