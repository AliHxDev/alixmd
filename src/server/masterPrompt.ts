import fs from 'node:fs';
import path from 'node:path';
import { botDb } from './db.ts';

export interface MasterPromptMetadata {
  projectName: string;
  baileysVersion: string;
  nodeVersion: string;
  prefix: string;
  botName: string;
  ownerName: string;
  totalCommands: number;
  categories: string[];
  generatedAt: string;
}

/**
 * Generates the repo-aligned ProBoy-MD / Ali-MD Plugin Development Master Prompt.
 * Highly concise, powerful, and production-tested.
 */
export function generateMasterPrompt(): { prompt: string; metadata: MasterPromptMetadata } {
  // Determine Baileys version dynamically
  let baileysVersion = '^7.0.0-rc14';
  try {
    const pkgPath = path.resolve(process.cwd(), 'package.json');
    if (fs.existsSync(pkgPath)) {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
      baileysVersion = pkg.dependencies?.['@whiskeysockets/baileys'] || baileysVersion;
    }
  } catch {
    // fallback
  }

  const settings = botDb.getSettings();
  const configuredPrefix = settings.command_prefix || '.';
  const botName = settings.bot_name || 'ALI-MD BOT';
  const ownerName = settings.owner_name || 'ALI';
  const ownerNumber = settings.owner_number || '923261684315';
  const rawOwnerNum = ownerNumber.replace(/[^0-9]/g, '') || '923261684315';

  // Read registered categories and active commands
  const categoriesList = botDb.getCategories();
  const categoryNames = categoriesList.map((c) => c.name.toLowerCase());
  if (!categoryNames.includes('general')) categoryNames.unshift('general');
  if (!categoryNames.includes('media')) categoryNames.push('media');
  if (!categoryNames.includes('utility')) categoryNames.push('utility');
  if (!categoryNames.includes('owner')) categoryNames.push('owner');
  if (!categoryNames.includes('group')) categoryNames.push('group');

  const installedCommands = botDb.getCommands();
  const totalCommands = installedCommands.length;

  const metadata: MasterPromptMetadata = {
    projectName: 'ALI-MD BOT',
    baileysVersion,
    nodeVersion: process.version || 'v22.x',
    prefix: configuredPrefix,
    botName,
    ownerName,
    totalCommands,
    categories: Array.from(new Set(categoryNames)),
    generatedAt: new Date().toISOString(),
  };

  const prompt = `# ProBoy‑MD / ALI-MD BOT Plugin Development Master Prompt (Repo‑Aligned)

Use this document as a **single, all‑in‑one training prompt** for an AI (or a developer) to build **production‑ready ProBoy‑MD plugins** for this repository.

This guide is aligned with the current codebase (\`index.js\`, \`handler.js\`, \`database.js\`, \`config.js\`, \`commands/*\`, \`utils/*\`).

---

### 1) Project Architecture (How ProBoy‑MD / ALI-MD BOT Works)
- **Entry point**: \`index.js\`
  - Connects to WhatsApp via Baileys (\`@whiskeysockets/baileys\`, ${baileysVersion}) on Node.js (${metadata.nodeVersion})
  - Handles pairing/session bootstrapping (Session ID & Pair Code flow)
  - Dispatches message events into \`handler.js\`
  - Dispatches delete/revoke events into plugins that implement \`handleDelete\`
  - Calls optional plugin \`init(sock)\` once per boot
- **Command handler**: \`handler.js\`
  - Dynamically loads plugins from \`commands/**\`
  - Parses prefix commands (default \`${configuredPrefix}\` from \`config.js\`)
  - Enforces permission flags (\`ownerOnly\`, \`adminOnly\`, etc.)
  - Provides \`extra\` helpers (\`reply\`, \`react\`, etc.)
  - Calls optional plugin \`handleMessage(sock, msg, extra)\` on every message (for background features)
- **Persistence**: \`database.js\`
  - JSON storage inside \`./database/\`
  - Chat settings: \`getChatSettings(jid)\` / \`updateChatSettings(jid, patch)\`
  - Group settings: \`getGroupSettings(id)\` / \`updateGroupSettings(id, patch)\`
  - Global settings: \`getGlobalSetting(key)\` / \`setGlobalSetting(key, value)\`
- **Commands layout**:
\`\`\`
commands/
  general/
  media/
  owner/
  utility/
  ...
\`\`\`

---

### 2) Command Module Specification (Plugin Export)
Each plugin file exports one CommonJS object (\`module.exports\`):

**Required fields:**
- \`name\` (string): main command name without prefix (example: \`tiktok\`)
- \`category\` (string): folder/category label (example: \`media\`, \`general\`, \`utility\`)
- \`execute(sock, msg, args, extra)\` (async function): main command logic

**Optional fields (supported by this repo):**
- \`aliases\` (string[]): alternative command triggers
- \`description\` (string): help/menu summary
- \`usage\` (string): syntax example shown to user (e.g. \`${configuredPrefix}tiktok <url>\`)
- **Permission flags (booleans):**
  - \`ownerOnly\`, \`modOnly\`, \`groupOnly\`, \`privateOnly\`, \`adminOnly\`, \`botAdminNeeded\`
- **Background / event hooks (async functions):**
  - \`init(sock)\` → called once at boot
  - \`handleMessage(sock, msg, extra)\` → called on every incoming message
  - \`handleDelete(sock, payload)\` → called when a message is deleted/revoked
  - \`handleButtonResponse(sock, msg, extra)\` → called when an interactive button is clicked

---

### 3) execute() Signature (Repo‑Aligned extra)
\`\`\`javascript
async execute(sock, msg, args, extra)
\`\`\`

This repository passes these fields on \`extra\` (also aliased to \`context\`):
\`\`\`javascript
extra = {
  from,           // Target chat JID (...@s.whatsapp.net or ...@g.us)
  sender,         // Sender name or JID
  senderJid,      // Sender WhatsApp JID
  remoteJid,      // Equivalent to from
  isGroup,        // Boolean
  groupMetadata,  // Group info object (if in group)
  isOwner,        // Boolean (true if owner)
  isAdmin,        // Boolean (true if group admin)
  isBotAdmin,     // Boolean (true if bot is admin)
  isMod,          // Boolean (moderator flag)
  reply: async (text) => {},  // Sends reply auto-quoting incoming message
  react: async (emoji) => {}, // Sends reaction emoji (e.g. ⏳, ✅, ❌)

  // Unified Main-Server Sessions (ALL paired sessions across the bot work as if paired on the Main Server):
  sessions,       // Array of ALL live sessions: [{ number, phoneNumber, jid, status, isLocal: true, sock, getSock }]
  connectedNumbers, // Array of ALL connected phone numbers across the bot (e.g. ['92300...', ...])
  sessionManager, // Unified sessionManager ({ liveSessions(), list(), count(), getSession(num), getSocket(num) })
  getAllSessions: async () => [], // Refreshes and returns all live sessions (each with live sock/getSock)
  getAllNumbers: async () => ({ totalConnected, numbers, jids, sessions }),

  // Plugin independence:
  config,         // Active config object
  database,       // JSON database helpers
  utils: {
    getMessageContent, normalizeJidWithLid, normalizeJid, buildComparableIds
  }
}
\`\`\`

**Unified Single-Server Sessions (No Multi-Server Code Needed):**
- Every paired WhatsApp session is transparently exposed as if paired directly on the Main Server.
- Do **NOT** write separate worker/server detection logic — just iterate \`extra.connectedNumbers\` (to message users from the triggering \`sock\`) or \`extra.sessions\` / \`require('../../lib/sessionManager').liveSessions()\` (to invoke \`s.sock.sendMessage(...)\`, \`s.sock.newsletterReactMessage(...)\`, etc. across all paired sessions).

**Direct Messaging & Media via Baileys:**
- **Send Text**: \`await sock.sendMessage(extra.from, { text: "*Hello!*" }, { quoted: msg });\`
- **Send Reaction**: \`await sock.sendMessage(extra.from, { react: { text: "⏳", key: msg.key } });\`
- **Send Media**: \`await sock.sendMessage(extra.from, { image: { url: "https://..." }, caption: "Caption" }, { quoted: msg });\`
- Note: Both \`extra.reply\` and \`context.reply\` work seamlessly for quick replies.

---

### 4) Configuration (config.js)
Plugins can read:
- \`config.prefix\`, \`config.botName\`, \`config.ownerNumber\`, \`config.ownerName\`
- \`config.defaultGroupSettings\` (antilink, antiviewonce, antibot, welcome, etc.)
- \`config.messages.*\` (\`wait\`, \`success\`, \`error\`, \`ownerOnly\`, \`adminOnly\`, etc.)
- \`config.updateZipUrl\`, \`config.antideleteSettings\`

**Current config.js shape:**
\`\`\`javascript
module.exports = {
  ownerNumber: ['${rawOwnerNum}'],
  ownerName: ['${ownerName}'],
  botName: '${botName}',
  prefix: '${configuredPrefix}',
  sessionName: 'session',
  sessionID: process.env.SESSION_ID || '',
  newsletterJid: '120363403978278535@newsletter',
  updateZipUrl: 'https://github.com/proboy315/Ali-MD/archive/refs/heads/main.zip',
  packname: '${botName}',
  selfMode: false,
  autoRead: false,
  autoTyping: true,
  autoBio: false,
  autoSticker: false,
  autoReact: false,
  autoReactMode: 'bot',
  autoDownload: false,

  defaultGroupSettings: {
    antilink: false,
    antilinkAction: 'delete',
    antitag: false,
    antiviewonce: false,
    antibot: false,
    anticall: false,
    welcome: false,
    goodbye: false,
    antidelete: true
  },

  antideleteSettings: {
    enabled: true,
    dest: 'chat',
    statusDest: 'owner',
    bannerImageUrl: ''
  },

  messages: {
    wait: '⏳ Please wait...',
    success: '✅ Success!',
    error: '❌ Error occurred!',
    ownerOnly: '👑 This command is only for bot owner!',
    adminOnly: '🛡️ This command is only for group admins!',
    groupOnly: '👥 This command can only be used in groups!',
    privateOnly: '💬 This command can only be used in private chat!',
    botAdminNeeded: '🤖 Bot needs to be admin to execute this command!',
    invalidCommand: '❓ Invalid command! Type ${configuredPrefix}menu for help'
  },
  timezone: 'Asia/Karachi',
  maxWarnings: 3,
  social: {
    github: 'https://github.com/ALI-XMD'
  }
};
\`\`\`

---

### 5) Plugin Template (Skeleton & Production Standard)
Create file: \`commands/<category>/<name>.js\`

\`\`\`javascript
module.exports = {
  name: 'define',
  aliases: ['dict', 'meaning'],
  category: 'utility',
  description: 'Search English word definitions',
  usage: '${configuredPrefix}define <word>',

  // Permission flags (enforced automatically by handler.js):
  // ownerOnly: false,
  // adminOnly: false,
  // groupOnly: false,
  // botAdminNeeded: false,

  async execute(sock, msg, args, extra) {
    try {
      if (!args.length) {
        return extra.reply(\`❌ *Usage:* \${this.usage}\\n*Example:* \${extra.config?.prefix || '${configuredPrefix}'}define technology\`);
      }

      await extra.react('⏳');

      const word = args.join(' ').trim().toLowerCase();
      const res = await fetch(\`https://api.dictionaryapi.dev/api/v2/entries/en/\${encodeURIComponent(word)}\`, {
        signal: AbortSignal.timeout(10000)
      });

      if (!res.ok) {
        await extra.react('❌');
        return extra.reply(\`❌ Definition not found for "*\${word}*".\`);
      }

      const data = await res.json();
      const def = data[0]?.meanings?.[0]?.definitions?.[0]?.definition || 'No definition available.';
      const pos = data[0]?.meanings?.[0]?.partOfSpeech || 'n/a';

      const replyText = \`📖 *DICTIONARY: \${word.toUpperCase()}*\\n• *Type:* _\${pos}_\\n• *Meaning:* \${def}\\n\\n⚡ *Powered by ${botName}*\`;

      await extra.reply(replyText);
      await extra.react('✅');
    } catch (e) {
      await extra.react('❌');
      await extra.reply(\`❌ *Error:* \${e.message || 'Request failed'}\`);
    }
  }
};
\`\`\`

---

### 6) Real Working Examples (References in This Repo)
- TikTok Downloader: \`commands/media/tiktok.js\`
- Facebook Downloader: \`commands/media/facebook.js\`
- YouTube Downloader: \`commands/media/YouTube.js\`
- MediaFire Downloader: \`commands/media/mediafire.js\`
- CapCut Downloader: \`commands/media/capcut.js\`
- Google Drive Downloader: \`commands/media/gdrive.js\`
- Pinterest Downloader: \`commands/media/pinterest.js\`

**Best practices from these commands:**
1. Validate \`args\` immediately and return \`extra.reply(\`❌ Usage: \${this.usage}\`)\`
2. Provide instant feedback using \`await extra.react('⏳')\`
3. Use \`try { ... } catch (e) { await extra.reply(...); await extra.react('❌'); }\`
4. Keep button IDs namespaced when implementing interactive responses

---

### 7) Setup & Dev Notes
- Start the bot: \`npm start\`
- Pairing/session:
  - Bot supports Session ID format \`Ali-MD!<base64gzip>\`
  - Bot also supports Pair Code flow (phone number → pairing code printed to terminal)
- Database files live in: \`./database/\`

---

### 8) AI Output Expectations (When Generating Plugins)

When an AI generates a plugin for this repo, it must follow these exact instructions:

#### Phase 1: Clarification (Only if user request is vague)
Ask only essential questions:
1. What should the command do?
2. What command name and aliases?
3. Which category under commands/?

#### Phase 2: Final Plugin Output
Always provide:
1. **Command Name**: \`name\`
2. **Category**: \`category\` (choose from: \`${metadata.categories.join(', ')}\`)
3. **Usage**: Exact syntax (\`${configuredPrefix}command <args>\`)
4. **Complete, Working JavaScript Code**: A clean CommonJS block (\`module.exports = { ... }\`)
5. Choose correct folder/category under \`commands/\`
6. Provide \`name\`, \`category\`, and \`execute(sock, msg, args, extra)\`
7. Include \`usage\` and enforce argument checks
8. Use \`gifted-btns\` for buttons when needed
9. Use \`ab-downloader\` for supported media sources when needed
10. Be 100% compatible with existing \`handler.js\`, \`database.js\`, and \`config.js\` patterns
`;

  return { prompt, metadata };
}
