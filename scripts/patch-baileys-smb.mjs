import fs from 'fs';
import path from 'path';

const targetPath = path.resolve(
  process.cwd(),
  'node_modules',
  '@whiskeysockets',
  'baileys',
  'lib',
  'Utils',
  'validate-connection.js'
);

if (!fs.existsSync(targetPath)) {
  console.log('[patch-baileys-smb] Baileys validate-connection.js not found yet; skipping.');
} else {
  let src = fs.readFileSync(targetPath, 'utf-8');

  if (src.includes('SMB_ANDROID') && src.includes('SMBANDROID')) {
    console.log('[patch-baileys-smb] Baileys SMB_ANDROID Business companion patch already applied.');
  } else {
    let changed = false;

    const oldPlatformExpr = `platform: config.browser[1].toLocaleLowerCase().includes('android')
            ? proto.ClientPayload.UserAgent.Platform.ANDROID
            : proto.ClientPayload.UserAgent.Platform.WEB,`;

    const newPlatformExpr = `platform: config.browser[1].toLocaleLowerCase().includes('smbandroid')
            ? proto.ClientPayload.UserAgent.Platform.SMB_ANDROID
            : config.browser[1].toLocaleLowerCase().includes('android')
                ? proto.ClientPayload.UserAgent.Platform.ANDROID
                : proto.ClientPayload.UserAgent.Platform.WEB,`;

    if (src.includes(oldPlatformExpr)) {
      src = src.replace(oldPlatformExpr, newPlatformExpr);
      changed = true;
    }

    const oldPlatformTypeCheck = `if (platformType === 'ANDROID') {
        return proto.DeviceProps.PlatformType.ANDROID_PHONE;
    }`;

    const newPlatformTypeCheck = `if (platformType === 'ANDROID' || platformType === 'SMBANDROID') {
        return proto.DeviceProps.PlatformType.ANDROID_PHONE;
    }`;

    if (src.includes(oldPlatformTypeCheck)) {
      src = src.replace(oldPlatformTypeCheck, newPlatformTypeCheck);
      changed = true;
    }

    if (changed) {
      fs.writeFileSync(targetPath, src, 'utf-8');
      console.log('[patch-baileys-smb] Applied Baileys SMB_ANDROID Business Android companion patch.');
    } else {
      console.warn('[patch-baileys-smb] Expected Baileys validate-connection.js pattern not found; no changes made.');
    }
  }
}

// 2. Patch Baileys Socket/mex.js to safely parse binary/non-JSON w:mex newsletter responses
// Prevents: SyntaxError: Unexpected token ' ', " :12036340"... is not valid JSON
const mexPath = path.resolve(
  process.cwd(),
  'node_modules',
  '@whiskeysockets',
  'baileys',
  'lib',
  'Socket',
  'mex.js'
);

if (fs.existsSync(mexPath)) {
  let mexSrc = fs.readFileSync(mexPath, 'utf-8');
  if (mexSrc.includes('__ALIX_SAFE_MEX_PARSE__')) {
    console.log('[patch-baileys-smb] Baileys safe w:mex JSON parser patch already applied.');
  } else {
    const oldMexParse = `    if (child?.content) {
        const data = JSON.parse(child.content.toString());`;

    const newMexParse = `    if (child?.content) {
        // __ALIX_SAFE_MEX_PARSE__
        const __rawText = Buffer.isBuffer(child.content)
            ? child.content.toString('utf-8')
            : child.content instanceof Uint8Array
                ? Buffer.from(child.content.buffer, child.content.byteOffset, child.content.byteLength).toString('utf-8')
                : String(child.content);
        let data = null;
        try {
            data = JSON.parse(__rawText);
        } catch {
            const __firstBrace = __rawText.indexOf('{');
            const __lastBrace = __rawText.lastIndexOf('}');
            if (__firstBrace !== -1 && __lastBrace > __firstBrace) {
                try {
                    data = JSON.parse(__rawText.slice(__firstBrace, __lastBrace + 1));
                } catch {}
            }
            if (!data) {
                const __jidMatch = __rawText.match(/(120363\\d{8,20}@newsletter|\\d{14,22}@newsletter)/i);
                const __fallbackJid = __jidMatch ? __jidMatch[1].toLowerCase() : (variables?.newsletter_id || undefined);
                if (__fallbackJid) {
                    return { id: __fallbackJid, jid: __fallbackJid, __binaryResult: true, __rawText };
                }
                return { __binaryResult: true, __rawText };
            }
        }`;

    if (mexSrc.includes(oldMexParse)) {
      mexSrc = mexSrc.replace(oldMexParse, newMexParse);
      fs.writeFileSync(mexPath, mexSrc, 'utf-8');
      console.log('[patch-baileys-smb] Applied Baileys safe w:mex binary-fallback parser patch.');
    } else {
      console.warn('[patch-baileys-smb] Expected Baileys mex.js pattern not found; skipping mex patch.');
    }
  }
}

