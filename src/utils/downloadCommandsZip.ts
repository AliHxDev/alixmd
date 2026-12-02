import { FEI_COMMANDS_CATALOG } from '../bot/commandCatalog';
import { resolveApiUrl } from '../config/backendUrl';

const ZIP_FILENAME = 'MR-ALI-MD-All-Commands-A-to-Z.zip';

/**
 * CRC32 lookup table for browser fallback ZIP creation
 */
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

/**
 * Pure-browser STORE (uncompressed) ZIP archive builder fallback
 * used only if the backend server has not been redeployed with /api/download/all-commands-zip yet.
 */
function buildClientFallbackCommandsZip(prefix = '.'): Blob {
  const encoder = new TextEncoder();
  const files: Array<{ nameBytes: Uint8Array; dataBytes: Uint8Array; crc: number }> = [];

  const addTextFile = (pathName: string, content: string) => {
    const nameBytes = encoder.encode(pathName);
    const dataBytes = encoder.encode(content);
    files.push({
      nameBytes,
      dataBytes,
      crc: crc32(dataBytes),
    });
  };

  const sorted = [...FEI_COMMANDS_CATALOG].sort((a, b) => {
    const aAlpha = /^[a-z]/i.test(a.name);
    const bAlpha = /^[a-z]/i.test(b.name);
    if (aAlpha && !bAlpha) return -1;
    if (!aAlpha && bAlpha) return 1;
    return a.name.localeCompare(b.name, 'en', { sensitivity: 'base' });
  });

  const mdLines: string[] = [
    `# 📦 MR ALI MD — Complete Bot Commands (A to Z)`,
    ``,
    `- **Total Commands (A–Z):** ${sorted.length}`,
    `- **Prefix:** \`${prefix}\``,
    `- **Exported At:** ${new Date().toISOString()}`,
    ``,
    `---`,
    ``,
  ];

  const txtLines: string[] = [
    `===================================================================`,
    ` MR ALI MD — COMPLETE A TO Z COMMANDS LIST (${sorted.length} COMMANDS)`,
    `===================================================================`,
    ``,
  ];

  for (let i = 0; i < sorted.length; i++) {
    const cmd = sorted[i];
    const cleanName = String(cmd.name || '').trim().toLowerCase();
    if (!cleanName) continue;
    const firstChar = (cleanName[0] || '#').toUpperCase();
    const letterFolder = /^[A-Z]$/.test(firstChar) ? firstChar : '0-9';
    const aliases = Array.isArray(cmd.aliases) ? cmd.aliases : [];
    const category = cmd.sectionKey || 'General';
    const usage = cmd.usage || `${prefix}${cleanName}`;
    const description = cmd.description || `${cleanName} command`;

    const jsContent = `/**
 * ${cleanName.toUpperCase()} Command (${category})
 * Exported from MR ALI MD Command Registry (A-to-Z Archive)
 */
module.exports = {
  name: ${JSON.stringify(cleanName)},
  aliases: ${JSON.stringify(aliases)},
  category: ${JSON.stringify(category.toLowerCase())},
  description: ${JSON.stringify(description)},
  usage: ${JSON.stringify(usage)},
  async execute(sock, msg, args, context) {
    // Handled by MR ALI MD unified command engine
  }
};
`;
    addTextFile(`commands-a-to-z/${letterFolder}/${cleanName}.js`, jsContent);
    addTextFile(`commands-by-category/${category.toLowerCase()}/${cleanName}.js`, jsContent);

    mdLines.push(`- **\`${prefix}${cleanName}\`** — **[${category}]** ${description} *(Usage: \`${usage}\`)*`);
    txtLines.push(
      `${String(i + 1).padStart(4, '0')}. ${prefix}${cleanName} [${category}] - ${description} | Usage: ${usage}`
    );
  }

  addTextFile('ALL-COMMANDS-A-TO-Z.md', mdLines.join('\n'));
  addTextFile('ALL-COMMANDS-A-TO-Z.txt', txtLines.join('\n'));
  addTextFile(
    'ALL-COMMANDS-A-TO-Z.json',
    JSON.stringify(
      {
        botName: 'MR ALI MD',
        prefix,
        exportedAt: new Date().toISOString(),
        totalCommands: sorted.length,
        commands: sorted,
      },
      null,
      2
    )
  );

  // Assemble standard PKZIP container
  const localChunks: Uint8Array[] = [];
  const centralChunks: Uint8Array[] = [];
  let offset = 0;

  for (const file of files) {
    const nLen = file.nameBytes.length;
    const dLen = file.dataBytes.length;

    const localHeader = new Uint8Array(30 + nLen);
    const lv = new DataView(localHeader.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true); // UTF-8 flag
    lv.setUint16(8, 0, true); // STORE
    lv.setUint16(10, 0, true);
    lv.setUint16(12, 0, true);
    lv.setUint32(14, file.crc, true);
    lv.setUint32(18, dLen, true);
    lv.setUint32(22, dLen, true);
    lv.setUint16(26, nLen, true);
    lv.setUint16(28, 0, true);
    localHeader.set(file.nameBytes, 30);

    localChunks.push(localHeader, file.dataBytes);

    const centralHeader = new Uint8Array(46 + nLen);
    const cv = new DataView(centralHeader.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0, true);
    cv.setUint32(16, file.crc, true);
    cv.setUint32(20, dLen, true);
    cv.setUint32(24, dLen, true);
    cv.setUint16(28, nLen, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    centralHeader.set(file.nameBytes, 46);

    centralChunks.push(centralHeader);
    offset += localHeader.length + dLen;
  }

  let centralSize = 0;
  for (const c of centralChunks) centralSize += c.length;

  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, files.length, true);
  ev.setUint16(10, files.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  return new Blob([...localChunks, ...centralChunks, eocd] as unknown as BlobPart[], { type: 'application/zip' });
}

function saveBlobAsFile(blob: Blob, filename: string): void {
  const blobUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = blobUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(blobUrl), 8000);
}

/**
 * Downloads all bot commands from A to Z in a single .ZIP file.
 * Tries the local/same-origin backend endpoint first, then the configured Render backend URL,
 * and finally falls back to instant in-browser ZIP packaging so it works 100% offline or online.
 */
export async function triggerDownloadAllCommandsZip(options?: {
  token?: string | null;
  prefix?: string;
}): Promise<{ totalCommands: string }> {
  const headers: Record<string, string> = {};
  if (options?.token) {
    headers['Authorization'] = `Bearer ${options.token}`;
  }

  const candidateUrls = Array.from(
    new Set([
      '/api/download/all-commands-zip',
      ...(options?.token ? ['/api/admin/commands/export-zip'] : []),
      resolveApiUrl('/api/download/all-commands-zip'),
      ...(options?.token ? [resolveApiUrl('/api/admin/commands/export-zip')] : []),
    ])
  );

  for (const url of candidateUrls) {
    try {
      const res = await window.fetch(url, { method: 'GET', headers });
      const contentType = (res.headers.get('content-type') || '').toLowerCase();
      if (res.ok && (contentType.includes('zip') || contentType.includes('octet-stream'))) {
        const blob = await res.blob();
        if (blob.size > 1000) {
          saveBlobAsFile(blob, ZIP_FILENAME);
          const total = res.headers.get('X-Total-Commands') || `${FEI_COMMANDS_CATALOG.length}+`;
          return { totalCommands: total };
        }
      }
    } catch {
      // Try next candidate or client fallback
    }
  }

  // Guaranteed fallback: build full A-to-Z ZIP archive directly in the browser
  const fallbackBlob = buildClientFallbackCommandsZip(options?.prefix || '.');
  saveBlobAsFile(fallbackBlob, ZIP_FILENAME);
  return { totalCommands: String(FEI_COMMANDS_CATALOG.length) };
}
