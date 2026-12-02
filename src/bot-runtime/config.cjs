const fs = require('fs');
const path = require('path');

let dbGetter = null;
function setDbSettingsGetter(fn) {
  dbGetter = typeof fn === 'function' ? fn : null;
}

function getLiveSettings() {
  try {
    if (dbGetter) return dbGetter() || {};
  } catch {}
  return {};
}

const base = {
  botName: process.env.BOT_NAME || 'MR ALI MD',
  prefix: process.env.PREFIX || '.',
  ownerName: ['MR ALI MD'],
  ownerNumber: (process.env.OWNER_NUMBER || '923402748529')
    .split(',')
    .map((s) => s.trim().replace(/\D/g, ''))
    .filter(Boolean),
  sudoNumbers: (process.env.SUDO_NUMBERS || '')
    .split(',')
    .map((s) => s.trim().replace(/\D/g, ''))
    .filter(Boolean),
  packname: process.env.PACKNAME || 'MR ALI MD',
  version: '3.0.0',
  newsletterJid: process.env.NEWSLETTER_JID || '',
  channelLink: process.env.CHANNEL_LINK || 'https://whatsapp.com/channel/0029Vb78kB48kyyJDcRGII1m',
  channelName: process.env.CHANNEL_NAME || 'MR ALI MD OFFICIAL',
  newsletterName: process.env.NEWSLETTER_NAME || 'MR ALI MD OFFICIAL',
  groupLink: process.env.GROUP_LINK || 'https://chat.whatsapp.com',
  description: 'MR ALI MD WhatsApp Multi-Device Bot',
  dev: 'MR ALI MD',
  defaultCountryCode: process.env.DEFAULT_COUNTRY_CODE || '92',
  menuButtons: true,
  menuStyle: 'image',
  autoRecording: false,
  autoTyping: false,
  anticall: false,
  maxWarnings: 3,
  selfMode: false,
  channelAutoReact: true,
  channelReactions: ['❤️', '🔥', '👍'],
  updateZipUrl: process.env.UPDATE_ZIP_URL || '',
  maxSessions: Number(process.env.MAX_SESSIONS || 0),
  knightApiKey: process.env.KNIGHT_API_KEY || 'free',
  knightApiUrl: process.env.KNIGHT_API_URL || 'https://api.giftedtech.co.ke',
  princeApiKey: process.env.PRINCE_API_KEY || 'prince',
  princeApiUrl: process.env.PRINCE_API_URL || 'https://api.princetechn.com',
  social: {
    youtube: 'https://youtube.com',
    github: 'https://github.com',
  },
  apis: {
    giftedtech: {
      baseUrl: 'https://api.giftedtech.co.ke/api',
      apiKey: process.env.GIFTED_API_KEY || 'gifted',
    },
    princetechn: {
      baseUrl: 'https://api.princetechn.com/api',
      apiKey: process.env.PRINCE_API_KEY || 'prince',
    },
    siputzx: {
      baseUrl: 'https://api.siputzx.my.id/api',
    },
    davidcyril: {
      baseUrl: 'https://apis.davidcyriltech.my.id',
    },
  },
  messages: {
    wait: '⏳ Please wait...',
    owner: '⛔ This command is for the bot owner only.',
    group: '👥 This command can only be used in groups.',
    private: '💬 This command can only be used in private chat.',
    admin: '🛡️ This command requires group admin privileges.',
    botAdmin: '🤖 Please make me an admin first.',
    error: '❌ An error occurred. Please try again.',
  },
  js: {},
};

const config = {
  __base: base,
  setDbSettingsGetter,
  get botName() {
    return getLiveSettings().bot_name || base.botName;
  },
  set botName(v) {
    base.botName = v;
  },
  get BOT_NAME() {
    return this.botName;
  },
  get prefix() {
    return getLiveSettings().prefix || base.prefix || '.';
  },
  set prefix(v) {
    base.prefix = v;
  },
  get PREFIX() {
    return this.prefix;
  },
  get ownerName() {
    const live = getLiveSettings().owner_name;
    return live ? [live] : base.ownerName;
  },
  set ownerName(v) {
    base.ownerName = Array.isArray(v) ? v : [v];
  },
  get OWNER_NAME() {
    const o = this.ownerName;
    return Array.isArray(o) ? o[0] || 'MR ALI MD' : String(o || 'MR ALI MD');
  },
  get ownerNumber() {
    const live = getLiveSettings().owner_number;
    if (live) {
      const nums = String(live)
        .split(',')
        .map((s) => s.trim().replace(/\D/g, ''))
        .filter(Boolean);
      if (nums.length) return nums;
    }
    return base.ownerNumber;
  },
  set ownerNumber(v) {
    base.ownerNumber = Array.isArray(v) ? v : [v];
  },
  get OWNER_NUMBER() {
    return this.ownerNumber[0] || '';
  },
  get sudoNumbers() {
    return base.sudoNumbers;
  },
  set sudoNumbers(v) {
    base.sudoNumbers = Array.isArray(v) ? v : [v];
  },
  get packname() {
    return getLiveSettings().bot_name || base.packname;
  },
  set packname(v) {
    base.packname = v;
  },
  get version() {
    return base.version;
  },
  get newsletterJid() {
    const s = getLiveSettings();
    const candidate = s.menu_forward_channel_jid || s.newsletter_jid || base.newsletterJid || '';
    return candidate === '120363403978278535@newsletter' ? '' : candidate;
  },
  set newsletterJid(v) {
    base.newsletterJid = v;
  },
  get channelLink() {
    const s = getLiveSettings();
    const candidate = s.menu_forward_channel_link || s.channel_link || base.channelLink || '';
    if (
      !candidate ||
      candidate.includes('120363403978278535') ||
      candidate.includes('0029VaoRxGmJpe8lgCqT1T2h')
    ) {
      return 'https://whatsapp.com/channel/0029Vb78kB48kyyJDcRGII1m';
    }
    return candidate;
  },
  set channelLink(v) {
    base.channelLink = v;
  },
  get CHANNEL_LINK() {
    return this.channelLink;
  },
  get channelName() {
    const s = getLiveSettings();
    return s.menu_forward_channel_name || s.bot_name || base.channelName;
  },
  get newsletterName() {
    return this.channelName;
  },
  get GROUP_LINK() {
    return base.groupLink;
  },
  get DESCRIPTION() {
    return `${this.botName} WhatsApp Multi-Device Bot`;
  },
  get DEV() {
    return this.OWNER_NAME || base.dev;
  },
  get DEFAULT_COUNTRY_CODE() {
    return base.defaultCountryCode;
  },
  get menuButtons() {
    return base.menuButtons;
  },
  set menuButtons(v) {
    base.menuButtons = v;
  },
  get menuStyle() {
    return base.menuStyle;
  },
  set menuStyle(v) {
    base.menuStyle = v;
  },
  get autoRecording() {
    return base.autoRecording;
  },
  get autoTyping() {
    return base.autoTyping;
  },
  get anticall() {
    return base.anticall;
  },
  get maxWarnings() {
    return base.maxWarnings;
  },
  get selfMode() {
    const live = getLiveSettings().bot_mode;
    if (live === 'private') return true;
    if (live === 'public') return false;
    return base.selfMode;
  },
  set selfMode(v) {
    base.selfMode = Boolean(v);
  },
  get social() {
    return base.social;
  },
  get apis() {
    return base.apis;
  },
  get knightApiKey() {
    return base.knightApiKey;
  },
  get knightApiUrl() {
    return base.knightApiUrl;
  },
  get princeApiKey() {
    return base.princeApiKey;
  },
  get princeApiUrl() {
    return base.princeApiUrl;
  },
  get updateZipUrl() {
    return base.updateZipUrl;
  },
  get messages() {
    return base.messages;
  },
  get js() {
    return base.js;
  },
};

module.exports = config;
