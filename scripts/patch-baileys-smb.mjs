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
  process.exit(0);
}

let src = fs.readFileSync(targetPath, 'utf-8');

if (src.includes('SMB_ANDROID') && src.includes('SMBANDROID')) {
  console.log('[patch-baileys-smb] Baileys SMB_ANDROID Business companion patch already applied.');
  process.exit(0);
}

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
