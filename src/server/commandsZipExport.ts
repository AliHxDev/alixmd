import fs from 'fs';
import path from 'path';
import AdmZip from 'adm-zip';
import { FEI_COMMANDS_CATALOG, type FeiCommandSpec } from '../bot/commandCatalog.ts';
import type { DynamicCommand } from '../types.ts';

export interface UnifiedCommandCatalogEntry {
  name: string;
  aliases: string[];
  category: string;
  subGroup: string;
  usage: string;
  description: string;
  sourceType: 'catalog' | 'custom_db' | 'folder_file';
  fileName?: string;
}

export interface CommandsZipExportResult {
  zipBuffer: Buffer;
  fileName: string;
  totalCatalogCommands: number;
  totalFolderFiles: number;
  totalCustomDbCommands: number;
}

const EXTRA_CORE_COMMANDS: Array<{
  name: string;
  aliases: string[];
  category: string;
  description: string;
}> = [
  { name: 'autodl', aliases: ['autosocial', 'socialdl'], category: 'Downloader', description: 'Auto & direct downloader for TikTok, Instagram, Facebook & YouTube' },
  { name: 'cam', aliases: ['camlink'], category: 'Security', description: 'Generate consent-based security camera verification link' },
  { name: 'createlink', aliases: ['newlink', 'checkinlink'], category: 'Security', description: 'Generate a unique, secure consent-based check-in link' },
  { name: 'mylinks', aliases: ['links'], category: 'Security', description: 'Show check-in links created by the current user' },
  { name: 'linkinfo', aliases: ['checklink'], category: 'Security', description: 'Show check-in link details, status, expiry and submission count' },
  { name: 'linkstats', aliases: ['submissions'], category: 'Security', description: 'Show total visits and voluntarily submitted check-in information' },
  { name: 'deletelink', aliases: ['removelink', 'revokelink'], category: 'Security', description: 'Deactivate and invalidate a generated check-in link' },
];

/**
 * Merges all built-in catalog commands (1,215+), core commands, folder plugins,
 * and custom Admin DB commands into a single deduplicated list sorted strictly from A to Z.
 */
export function buildSortedCommandsIndexAtoZ(
  customCommands: Partial<DynamicCommand>[] = [],
  prefix: string = '.',
  folderEntries: Array<{ name: string; category: string; fileName: string }> = []
): UnifiedCommandCatalogEntry[] {
  const byName = new Map<string, UnifiedCommandCatalogEntry>();

  for (const spec of FEI_COMMANDS_CATALOG) {
    const cleanName = String(spec.name || '').trim().toLowerCase();
    if (!cleanName) continue;
    byName.set(cleanName, {
      name: cleanName,
      aliases: Array.isArray(spec.aliases) ? spec.aliases : [],
      category: spec.sectionKey || 'General',
      subGroup: spec.subGroup || spec.sectionKey || 'General',
      usage: spec.usage || `${prefix}${cleanName}`,
      description: spec.description || `${cleanName} command`,
      sourceType: 'catalog',
    });
  }

  for (const core of EXTRA_CORE_COMMANDS) {
    const cleanName = core.name.toLowerCase();
    if (!byName.has(cleanName)) {
      byName.set(cleanName, {
        name: cleanName,
        aliases: core.aliases,
        category: core.category,
        subGroup: core.category,
        usage: `${prefix}${cleanName}`,
        description: core.description,
        sourceType: 'catalog',
      });
    }
  }

  for (const f of folderEntries) {
    const cleanName = String(f.name || '').trim().toLowerCase();
    if (!cleanName || byName.has(cleanName)) continue;
    byName.set(cleanName, {
      name: cleanName,
      aliases: [],
      category: f.category || 'Plugin',
      subGroup: f.category || 'Plugin',
      usage: `${prefix}${cleanName}`,
      description: `${cleanName} plugin command`,
      sourceType: 'folder_file',
      fileName: f.fileName,
    });
  }

  for (const custom of customCommands) {
    const cleanName = String(custom.name || '').trim().toLowerCase();
    if (!cleanName) continue;
    const aliases = custom.aliases
      ? custom.aliases
          .split(',')
          .map((a) => a.trim())
          .filter(Boolean)
      : [];
    const existing = byName.get(cleanName);
    byName.set(cleanName, {
      name: cleanName,
      aliases: existing ? Array.from(new Set([...existing.aliases, ...aliases])) : aliases,
      category: custom.category || existing?.category || 'Custom',
      subGroup: existing?.subGroup || custom.category || 'Custom Commands',
      usage: existing?.usage || `${prefix}${cleanName}`,
      description: custom.description || existing?.description || 'Custom bot command',
      sourceType: 'custom_db',
      fileName: custom.file_name || `${cleanName}.js`,
    });
  }

  return Array.from(byName.values()).sort((a, b) => {
    const aIsAlpha = /^[a-z]/i.test(a.name);
    const bIsAlpha = /^[a-z]/i.test(b.name);
    if (aIsAlpha && !bIsAlpha) return -1;
    if (!aIsAlpha && bIsAlpha) return 1;
    return a.name.localeCompare(b.name, 'en', { sensitivity: 'base' });
  });
}

/**
 * Formats the complete A-to-Z Markdown & Plain-Text master reference sheets.
 */
export function formatCommandsAtoZMarkdown(
  entries: UnifiedCommandCatalogEntry[],
  options: { botName?: string; prefix?: string; totalFolderFiles?: number } = {}
): string {
  const botName = options.botName || 'MR ALI MD';
  const p = options.prefix || '.';

  const groupedByLetter = new Map<string, UnifiedCommandCatalogEntry[]>();
  for (const entry of entries) {
    const firstChar = (entry.name[0] || '#').toUpperCase();
    const letter = /^[A-Z]$/.test(firstChar) ? firstChar : '#';
    if (!groupedByLetter.has(letter)) {
      groupedByLetter.set(letter, []);
    }
    groupedByLetter.get(letter)!.push(entry);
  }

  const letters = Array.from(groupedByLetter.keys()).sort((a, b) => {
    if (a === '#') return 1;
    if (b === '#') return -1;
    return a.localeCompare(b);
  });

  const lines: string[] = [
    `# 📦 ${botName} — Complete Commands Archive (A to Z)`,
    ``,
    `- **Total Commands (A–Z):** ${entries.length}`,
    ...(options.totalFolderFiles !== undefined
      ? [`- **Command Plugin Files (.js):** ${options.totalFolderFiles}`]
      : []),
    `- **Active Prefix:** \`${p}\``,
    `- **Exported At:** ${new Date().toISOString()}`,
    ``,
    `## 🔤 Quick Alphabet Summary`,
    ``,
    letters.map((L) => `- **[${L}]**: ${groupedByLetter.get(L)!.length} commands`).join('\n'),
    ``,
    `---`,
    ``,
  ];

  for (const letter of letters) {
    const list = groupedByLetter.get(letter) || [];
    lines.push(`## 🅰️ Letter ${letter} (${list.length} Commands)`);
    lines.push(``);
    for (const cmd of list) {
      const aliasText =
        cmd.aliases.length > 0
          ? ` *(Aliases: ${cmd.aliases.map((a) => `\`${p}${a}\``).join(', ')})*`
          : '';
      lines.push(
        `- **\`${p}${cmd.name}\`**${aliasText} — **[${cmd.category}]** ${cmd.description} *(Usage: \`${cmd.usage}\`)*`
      );
    }
    lines.push(``);
  }

  return lines.join('\n');
}

function buildSynthesizedJsModule(entry: UnifiedCommandCatalogEntry): string {
  return `/**
 * ${entry.name.toUpperCase()} Command (${entry.category} • ${entry.subGroup})
 * Auto-exported from MR ALI MD Command Registry (A-to-Z Archive)
 */

module.exports = {
  name: ${JSON.stringify(entry.name)},
  aliases: ${JSON.stringify(entry.aliases)},
  category: ${JSON.stringify(entry.category.toLowerCase())},
  description: ${JSON.stringify(entry.description)},
  usage: ${JSON.stringify(entry.usage)},
};
`;
}

/**
 * Generates a complete ZIP archive buffer containing:
 * 1. All command plugin files from /commands/<category>/<file>.js
 * 2. An A-to-Z flat directory (commands-a-to-z/<letter>/<command>.js) covering every command A to Z
 * 3. All custom database commands from the Admin Panel (custom-db-commands/<command>.js)
 * 4. Core TypeScript/CJS command engines (core-engines/...)
 * 5. ALL-COMMANDS-A-TO-Z.md, ALL-COMMANDS-A-TO-Z.txt, and ALL-COMMANDS-A-TO-Z.json
 */
export function buildAllCommandsAtoZZip(params: {
  rootDir?: string;
  customCommands?: Partial<DynamicCommand>[];
  botName?: string;
  prefix?: string;
} = {}): CommandsZipExportResult {
  const rootDir = params.rootDir || process.cwd();
  const customCommands = params.customCommands || [];
  const botName = params.botName || 'MR ALI MD';
  const prefix = params.prefix || '.';

  const zip = new AdmZip();
  const commandsDir = path.resolve(rootDir, 'commands');

  let totalFolderFiles = 0;
  const standaloneFilesByCommandName = new Map<string, string>();
  const discoveredFolderEntries: Array<{ name: string; category: string; fileName: string }> = [];

  // 1. Add all /commands/<category>/<file>.js files sorted A-to-Z
  if (fs.existsSync(commandsDir)) {
    const categories = fs
      .readdirSync(commandsDir)
      .filter((item) => {
        const full = path.join(commandsDir, item);
        return fs.existsSync(full) && fs.statSync(full).isDirectory();
      })
      .sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' }));

    for (const cat of categories) {
      const catPath = path.join(commandsDir, cat);
      const files = fs
        .readdirSync(catPath)
        .filter((f) => f.endsWith('.js') || f.endsWith('.cjs') || f.endsWith('.mjs'))
        .sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' }));

      for (const file of files) {
        const fullFilePath = path.join(catPath, file);
        if (!fs.statSync(fullFilePath).isFile()) continue;
        const content = fs.readFileSync(fullFilePath);
        zip.addFile(`commands-by-category/${cat}/${file}`, content);
        totalFolderFiles++;

        const baseName = file.replace(/\.(c|m)?js$/i, '').toLowerCase();
        if (!standaloneFilesByCommandName.has(baseName)) {
          standaloneFilesByCommandName.set(baseName, content.toString('utf8'));
        }
        discoveredFolderEntries.push({
          name: baseName,
          category: cat,
          fileName: file,
        });
      }
    }
  }

  // 2. Add all custom dynamic commands from SQLite DB (sorted A-to-Z)
  const sortedCustom = [...customCommands].sort((a, b) =>
    String(a.name || '').localeCompare(String(b.name || ''), 'en', { sensitivity: 'base' })
  );
  for (const cmd of sortedCustom) {
    const cleanName = String(cmd.name || '').trim().toLowerCase();
    if (!cleanName) continue;
    const jsContent =
      cmd.source_code ||
      `module.exports = {\n  name: ${JSON.stringify(cmd.name)},\n  aliases: ${JSON.stringify(
        cmd.aliases ? cmd.aliases.split(',').map((a) => a.trim()).filter(Boolean) : []
      )},\n  category: ${JSON.stringify(cmd.category || 'General')},\n  description: ${JSON.stringify(
        cmd.description || ''
      )},\n  response: ${JSON.stringify(cmd.response || '')}\n};\n`;
    const buf = Buffer.from(jsContent, 'utf8');
    zip.addFile(`custom-db-commands/${cleanName}.js`, buf);
    if (!standaloneFilesByCommandName.has(cleanName)) {
      standaloneFilesByCommandName.set(cleanName, jsContent);
    }
  }

  // 3. Build complete A-to-Z unified catalog & populate commands-a-to-z/<Letter>/<command>.js
  const allEntriesAtoZ = buildSortedCommandsIndexAtoZ(customCommands, prefix, discoveredFolderEntries);

  for (const entry of allEntriesAtoZ) {
    const firstChar = (entry.name[0] || '#').toUpperCase();
    const letterFolder = /^[A-Z]$/.test(firstChar) ? firstChar : '0-9';
    const jsSource = standaloneFilesByCommandName.get(entry.name) || buildSynthesizedJsModule(entry);
    zip.addFile(`commands-a-to-z/${letterFolder}/${entry.name}.js`, Buffer.from(jsSource, 'utf8'));
  }

  // 4. Add Core Command Engines for full transparency
  const coreEngineRelPaths = [
    'src/bot/commands.ts',
    'src/bot/proCommands.ts',
    'src/bot/commandCatalog.ts',
    'src/bot/autoTiktok.ts',
    'src/bot/autoSocialDl.ts',
    'src/bot/sessionFeatures.ts',
    'src/bot-runtime/loadFolderCommands.cjs',
  ];
  for (const rel of coreEngineRelPaths) {
    const full = path.resolve(rootDir, rel);
    if (fs.existsSync(full) && fs.statSync(full).isFile()) {
      zip.addFile(`core-engines/${path.basename(rel)}`, fs.readFileSync(full));
    }
  }

  // 5. Add Master A-to-Z Documentation (Markdown, Plain Text, and JSON)
  const markdownDoc = formatCommandsAtoZMarkdown(allEntriesAtoZ, {
    botName,
    prefix,
    totalFolderFiles,
  });
  zip.addFile('ALL-COMMANDS-A-TO-Z.md', Buffer.from(markdownDoc, 'utf8'));

  const plainTextLines = allEntriesAtoZ.map(
    (c, idx) =>
      `${String(idx + 1).padStart(4, '0')}. ${prefix}${c.name}${
        c.aliases.length ? ` (aliases: ${c.aliases.map((a) => prefix + a).join(', ')})` : ''
      } [${c.category}] - ${c.description} | Usage: ${c.usage}`
  );
  const plainTextHeader = [
    `===================================================================`,
    ` ${botName} — COMPLETE A TO Z COMMANDS LIST (${allEntriesAtoZ.length} COMMANDS)`,
    `===================================================================`,
    ``,
    ...plainTextLines,
    ``,
  ].join('\n');
  zip.addFile('ALL-COMMANDS-A-TO-Z.txt', Buffer.from(plainTextHeader, 'utf8'));

  const jsonPayload = JSON.stringify(
    {
      botName,
      prefix,
      exportedAt: new Date().toISOString(),
      totalCatalogCommands: allEntriesAtoZ.length,
      totalFolderFiles,
      totalCustomDbCommands: sortedCustom.length,
      commands: allEntriesAtoZ,
    },
    null,
    2
  );
  zip.addFile('ALL-COMMANDS-A-TO-Z.json', Buffer.from(jsonPayload, 'utf8'));

  return {
    zipBuffer: zip.toBuffer(),
    fileName: 'MR-ALI-MD-All-Commands-A-to-Z.zip',
    totalCatalogCommands: allEntriesAtoZ.length,
    totalFolderFiles,
    totalCustomDbCommands: sortedCustom.length,
  };
}
