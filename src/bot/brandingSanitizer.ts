/**
 * Outgoing Branding & Official Channel Forwarding Sanitizer
 *
 * Ensures every command response across all 450+ plugins displays ONLY
 * the user's configured Bot Name / Owner Name and forwards from ONLY
 * the user's configured WhatsApp Channel (newsletterJid & channelLink).
 */

export interface BrandConfig {
  botName: string;
  ownerName: string;
  newsletterJid: string;
  channelName: string;
  channelLink: string;
  forwardEnabled: boolean;
  serverMessageId?: number;
  isTenantOverride?: boolean;
}

const DEFAULT_CHANNEL_JID = '';
const DEFAULT_CHANNEL_LINK = 'https://whatsapp.com/channel/0029Vb78kB48kyyJDcRGII1m';

export function buildBrandConfig(settings: Record<string, string | undefined> = {}): BrandConfig {
  const botName = (settings.bot_name || 'MR ALI MD').trim();
  const ownerName = (settings.owner_name || botName || 'MR ALI MD').trim();
  const newsletterJid = (
    settings.menu_forward_channel_jid ||
    settings.newsletter_jid ||
    DEFAULT_CHANNEL_JID
  ).trim();
  const channelLink = (
    settings.menu_forward_channel_link ||
    settings.channel_link ||
    DEFAULT_CHANNEL_LINK
  ).trim();
  const channelName = (
    settings.menu_forward_channel_name ||
    botName ||
    'MR ALI MD Official'
  ).trim();
  const forwardEnabled = settings.menu_forward_channel_enabled !== 'false';
  const rawServerMsgId = Number(settings.menu_forward_channel_server_msg_id || 0);
  const serverMessageId = Number.isFinite(rawServerMsgId) && rawServerMsgId > 0 ? Math.floor(rawServerMsgId) : undefined;

  return {
    botName,
    ownerName,
    newsletterJid,
    channelName,
    channelLink,
    forwardEnabled,
    serverMessageId,
    isTenantOverride: false,
  };
}

export function buildTenantBrandConfig(
  settings: Record<string, string | undefined> = {},
  tenantBrand: {
    botName?: string;
    ownerName?: string;
    channelUrl?: string;
    channelJid?: string;
    channelName?: string;
    channelForwardingEnabled?: boolean;
  } | null | undefined,
  sessionPrefs?: { customBotName?: string; customOwnerName?: string } | null
): BrandConfig {
  const base = buildBrandConfig(settings);
  if (!tenantBrand) return base;
  const botName = (sessionPrefs?.customBotName || tenantBrand.botName || base.botName).trim();
  const ownerName = (sessionPrefs?.customOwnerName || tenantBrand.ownerName || botName).trim();
  const rawChannelUrl = (tenantBrand.channelUrl || '').trim();
  const rawChannelJid = (tenantBrand.channelJid || '').trim();
  const channelName = (tenantBrand.channelName || botName || 'Official Channel').trim();
  return {
    ...base,
    botName,
    ownerName,
    channelLink: rawChannelUrl,
    newsletterJid: rawChannelJid.endsWith('@newsletter') ? rawChannelJid : '',
    channelName,
    forwardEnabled: tenantBrand.channelForwardingEnabled !== false && Boolean(rawChannelUrl || rawChannelJid),
    isTenantOverride: true,
  };
}

/**
 * Scrubs third-party bot credits, foreign owner names, and foreign WhatsApp channel links
 * from outgoing plugin messages, replacing them with the user's own branding.
 */
export function sanitizeBrandText(
  raw: string,
  brand: BrandConfig,
  opts: { preserveChannelData?: boolean } = {}
): string {
  if (!raw || typeof raw !== 'string') return raw;
  const bot = brand.botName || 'MR ALI MD';
  const owner = brand.ownerName || bot;
  const chLink = brand.isTenantOverride ? (brand.channelLink || '') : (brand.channelLink || DEFAULT_CHANNEL_LINK);

  let out = raw;

  // Replace foreign styled/plain bot & author names
  const brandReplacements: Array<[RegExp, string]> = [
    [/🌸\s*𝗣𝗼𝘄𝗲𝗿𝗲𝗱\s*𝗯𝘆\s*𝗠𝗜𝗦𝗛𝗨\s*𝗤𝗨𝗘𝗘𝗡\s*💖/gu, `⚡ Powered by ${bot}`],
    [/💖\s*𝗣𝗼𝘄𝗲𝗿𝗲𝗱\s*𝗯𝘆\s*𝗠𝗜𝗦𝗛𝗨\s*𝗤𝗨𝗘𝗘𝗡\s*🌸/gu, `⚡ Powered by ${bot}`],
    [/𝗣𝗼𝘄𝗲𝗿𝗲𝗱\s*𝗯𝘆\s*𝗠𝗜𝗦𝗛𝗨\s*𝗤𝗨𝗘𝗘𝗡/gu, `Powered by ${bot}`],
    [/𝗠𝗜𝗦𝗛𝗨\s*𝗤𝗨𝗘𝗘𝗡/gu, bot],
    [/MISHU\s*QUEEN/gi, bot],
    [/Only\s+(?:my\s+)?Queen\s+can\s+use\s+this[^\n]*/gi, `⛔ Only ${owner} can use this!`],
    [/Only\s+admins\s+and\s+Queen\s+can\s+use\s+this[^\n]*/gi, `⛔ Only admins and ${owner} can use this!`],
    [/Only\s+admins\s+and\s+Queen\s+can\s+create\s+polls[^\n]*/gi, `⛔ Only admins and ${owner} can create polls!`],
    [/Saved\s+by\s+Queen/gi, `Saved by ${bot}`],
    [/\bQueen\s+can\b/gi, `${bot} can`],
    [/\bQueen\s+command\b/gi, `${bot} command`],
    [/\bQueen\s+(?:Anita|Elisa|Ruva|Nima|Alya|Mishu)\b/gi, bot],
    [/©?\s*Powered by\s+(?:The\s+)?(?:TechX|𝙏𝙚𝙘𝙝𝙓)[\s-]*MD/gi, `⚡ Powered by ${bot}`],
    [/(?:Provided|Coded|Created)\s+by\s+(?:The\s+)?(?:TechX|𝙏𝙚𝙘𝙝𝙓)[\s-]*MD/gi, `Provided by ${owner}`],
    [/THE\s+TECHX[\s-]*MD/gi, bot],
    [/𝙏𝙚𝙘𝙝𝙓\s*𝙈𝘿/gu, bot],
    [/\bTechX[\s-]*MD\b/gi, bot],
    [/\bKHAN[\s-]*MD\b/gi, bot],
    [/\bJAWAD[\s-]*MD\b/gi, bot],
    [/\bJawadTech(?:X|XD)?\b/gi, owner],
    [/\bGiftedTech(?:\s*API)?\b/gi, owner],
    [/\bDavid\s*Cyril(?:\s*Tech)?\b/gi, owner],
    [/\bArslan[\s-]*(?:Tech|MD|API)?\b/gi, owner],
    [/\bmr_?unique_?hacker\b/gi, owner],
    [/\bKnight\s*Bot(?:\s*MD)?\b/gi, bot],
    [/\bKnightAPI\b/gi, bot],
    [/\bPrince\s*Tech(?:n)?\b/gi, owner],
    [/\bShaban[\s-]*(?:MD|Tech)?\b/gi, owner],
    [/\bFEI[\s-]*MD\b/gi, bot],
    [/💕⃝🕊️\s*Bot\s*💕⃝🕊️/gu, `✦ ${bot} ✦`],
    [/🦋⃟\s*Bot\s*🦋⃟‌?💙࿐?/gu, `⚡ ${bot}`],
    [/🌸\s*Bot\s*🌸/gu, `✦ ${bot} ✦`],
    [/Powered\s+by\s+Bot\b/gi, `Powered by ${bot}`],
    [/By\s+Bot\b/gi, `By ${owner}`],
    [/Powered\s+by\s+https?:\/\/luxurystudioweb\.com[^\s]*/gi, `Powered by ${bot}`],
    [/&\s*LuxuryStudioWeb/gi, `• ${owner}`],
    [/Powered\s+by\s+Nekos\.best\s*\+\s*waifu\.pics/gi, `Powered by ${bot}`],
    [/Generated\s+By\s+ＳＩＬＶＥＲ/giu, `Generated by ${bot}`],
    [/ＳＩＬＶＥＲ/gu, bot],
    [/𝙏𝙝𝙚\s+𝙏𝙚𝙘𝙝𝙓/gu, bot],
    [/\bCode\s*with\s*Usman\b/gi, owner],
    [/\bUsman[\s-]*(?:MD|Tech|Bot)\b/gi, bot],
    [/\n?👤\s*\*?Author:\*?\s*[^\n]+/gi, ''],
  ];

  for (const [pattern, replacement] of brandReplacements) {
    out = out.replace(pattern, replacement);
  }

  // When running under a creator's tenant bot, rewrite any hardcoded primary MR ALI MD / ALI-MD BOT / Ali Gillani references
  if (brand.isTenantOverride) {
    const tenantReplacements: Array<[RegExp, string]> = [
      [/https?:\/\/(?:www\.)?google\.com\/search\?q=Ali\+Gillani\+Bot[^\s]*/gi, ''],
      [/\bPowered\s+by\s+(?:MR\s+ALI\s+MD|ALI[\s-]+MD\s+BOT|ALI[\s-]+MD)\b/gi, `Powered by ${bot}`],
      [/\bMR\s+ALI\s+MD(?:\s+Official)?\b/gi, bot],
      [/\bALI[\s-]+MD\s+BOT\b/gi, bot],
      [/\bALI[\s-]+MD\s+Owner\b/gi, owner],
      [/\bALI[\s-]+MD\b/gi, bot],
      [/\bALI\s+MD\b/gi, bot],
      [/\bAli\s+Gillani(?:\s+Official)?\b/gi, owner],
    ];
    for (const [pattern, replacement] of tenantReplacements) {
      out = out.replace(pattern, replacement);
    }
  }

  if (!opts.preserveChannelData) {
    // Replace foreign WhatsApp channel links (keep user's own link intact)
    if (chLink) {
      out = out.replace(/https?:\/\/whatsapp\.com\/channel\/[A-Za-z0-9@._-]+/gi, (match) => {
        if (match.toLowerCase() === chLink.toLowerCase()) return match;
        if (/\/(?:xxxx+|code|example)$/i.test(match)) return chLink;
        return chLink;
      });
    } else if (brand.isTenantOverride) {
      // Tenant has no channel configured: never leave MR ALI MD's default channel link inside outputs
      out = out.replace(/https?:\/\/whatsapp\.com\/channel\/0029Vb78kB48kyyJDcRGII1m/gi, '');
    }

    // Replace foreign hardcoded newsletter JIDs in raw text if any (only when a valid replacement JID is known)
    if (brand.newsletterJid && brand.newsletterJid.endsWith('@newsletter')) {
      out = out.replace(/\b\d{12,}@newsletter\b/gi, (match) => {
        if (match === brand.newsletterJid) return match;
        return brand.newsletterJid;
      });
    }
  }

  return out;
}

export interface SanitizeOutgoingOptions {
  /**
   * When false, channel/newsletter forwarding headers (`forwardedNewsletterMessageInfo`,
   * `forwardingScore`, `isForwarded`) are stripped so realistic commands send natively.
   * When true or omitted, command responses carry official channel forwarding if enabled.
   */
  allowChannelForward?: boolean;
  /**
   * When true, preserves looked-up WhatsApp Channel invite links and @newsletter JIDs
   * in output text/captions (required for .getcid, .chinfo, .jid, .chid, etc.).
   */
  preserveChannelData?: boolean;
}

const PRESERVE_CHANNEL_DATA_COMMANDS = new Set([
  'getcid', 'cid', 'getchannelid', 'channelid',
  'chinfo', 'channelstats', 'jid', 'chid', 'chlink', 'chlinks',
  'chlist', 'chfind', 'chsubs', 'chposts', 'chadmins', 'chtop',
  'chexport', 'chfollow', 'chunfollow', 'chmute', 'chunmute',
  'chsave', 'chdel', 'chrename', 'chcount', 'wstalk',
  'autochreact', 'autochannelreact', 'chautoreact', 'channelautoreact', 'autochanreact',
  'chreactboost', 'chboost', 'channelboost', 'boostch', 'creactboost',
]);

export function shouldPreserveChannelData(commandName?: string): boolean {
  const cmd = String(commandName || '')
    .trim()
    .toLowerCase()
    .replace(/^[\.\!\#\/\u06d4]+/, '');
  return Boolean(cmd && PRESERVE_CHANNEL_DATA_COMMANDS.has(cmd));
}

const NEVER_FORWARD_COMMANDS = new Set([
  // Stickers & media conversion (must look native in chat)
  'sticker', 's', 'take', 'takepack', 'steal', 'crop', 'attp', 'ttp', 'toimg', 'simage',
  'stickermaker', 'wm', 'tomp3', 'toptt', 'toaudio', 'tovideo',
  'audiosticker', 'astick', 'saudio', 'stickeraudio', 'voicesticker', 'vsticker',
  'ssound', 'stickersound', 'soundsticker', 'stikersound', 'sfxsticker', 'stksound',
  'sfx', 'sounds', 'soundstk', 'addsound',
  'ali', 'alisticker', 'alisend', 'alireact', 'alidirect', 'alilottie', 'aliprem', 'aliofc',
  'lottie', 'lottie2', 'was2', 'premiumsticker', 'lottiesticker', 'sendlottie',
  'saveprem', 'sprem', 'setprem', 'saveprs', 'premsave',
  'prs', 'prs1', 'prs2', 'prs3', 'prs4', 'prs5', 'prs6', 'prs7', 'prs8', 'prs9', 'prs10',
  'prem', 'prem1', 'prem2', 'prem3', 'prem4', 'prem5', 'prem6', 'prem7', 'prem8', 'prem9', 'prem10',
  'sts', 'savesticker', 'rs', 'rs10', 'rs20', 'sreact', 'was', 'stssend', 'getsticker', 'sendsts',
  // Privacy, view-once, status, profile pictures, automation & owner controls
  'getpp', 'gettpp', 'dp', 'allpp', 'savepp', 'setpp',
  'vv', 'vv2', 'viewonce', 'viewonce2', 'autovv', 'antiviewonce',
  'save', 'ss', 'savestatus',
  'antidelete', 'antiedit', 'afk', 'mybot', 'pair', 'paircode', 'getcode', 'linkbot', 'linkdevice', 'getpair',
  'mode', 'public', 'private', 'self', 'setprefix', 'resetprefix', 'setbotname', 'setownername',
  'autoreact', 'autoread', 'autotyping', 'autorecord', 'alwaysonline', 'autostatus', 'autoview', 'autolike',
  'anticall', 'pmblocker', 'owner', 'sudo', 'block', 'unblock', 'restart', 'update', 'eval', 'exec',
  'cleartmp', 'join', 'leave', 'broadcast',
  // Core status & realistic daily utilities
  'ping', 'ping2', 'alive', 'uptime', 'runtime', 'server', 'speed', 'bot', 'info', 'weather', 'forecast',
  'translate', 'tr', 'tts', 'qr', 'createqr', 'readqr', 'ssweb', 'webshot', 'checknum', 'jid',
  'getcid', 'cid', 'getchannelid', 'channelid', 'chinfo', 'channelstats',
  'chid', 'chlink', 'chlinks', 'chlist', 'chfind', 'chsubs', 'chposts', 'chadmins', 'chtop', 'chexport',
  'chfollow', 'chunfollow', 'chmute', 'chunmute', 'chsave', 'chdel', 'chrename', 'chcount',
  'autochreact', 'autochannelreact', 'chautoreact', 'channelautoreact', 'autochanreact',
  'chreactboost', 'chboost', 'channelboost', 'boostch', 'creactboost',
  'inbox', 'tempmail', 'wiki', 'recipe', 'firstmessage', 'ocr', 'fetch', 'tool-fetch', 'pastebin',
  'shorturl', 'tinylink', 'github', 'gitstalk', 'ttstalk', 'igstalk', 'pubgstalk', 'wstalk', 'npm',
  'calc', 'math', 'currency', 'fx', 'crypto', 'btc', 'bmi',
  // Group admin & moderation
  'kick', 'ban', 'add', 'promote', 'demote', 'mute', 'unmute', 'open', 'close',
  'warn', 'warnings', 'resetwarn', 'tagall', 'hidetag', 'tag', 'totag',
  'delete', 'del', 'clean', 'gctime', 'linkgroup', 'grouplink', 'revoke', 'invite',
  'pending', 'requests', 'approve', 'reject', 'groupinfo', 'groupstats',
  'antilink', 'antibadword', 'antisticker', 'antitoxic', 'antitag', 'antimention', 'antigroupmention',
  'antigroupstatus', 'antispam', 'antibot', 'antifake', 'welcome', 'goodbye', 'setwelcome', 'setgoodbye',
  'chatbot', 'setname', 'setdesc', 'poll', 'vote',
  // Conversational AI
  'ai', 'gpt', 'gpt4', 'gpt5', 'gemini', 'claude', 'claudeai', 'deepseek', 'llama', 'copilot', 'bard',
  'metaai', 'perplexity', 'blackbox', 'askai',
]);

const ALWAYS_FORWARD_COMMANDS = new Set([
  // Menus & Showcase
  'menu', 'allmenu', 'swipemenu', 'cardsmenu', 'list', 'menuinfo', 'help', 'commands',
  // Channel & Broadcast
  'chcast', 'chemojis', 'wachannel', 'newsletter', 'cforward', 'channel',
  // Featured Info / Prayer / News / Quotes (text cards only — downloaded media uses bottom Follow Channel button!)
  'prayertime', 'prayer', 'namaz', 'ayah', 'quran', 'hadith', 'dua', 'azkar', 'tasbeeh', 'hijri',
  'gnews', 'news', 'technews', 'cricketnews', 'worldnews',
  'quote', 'quotes', 'wisdom', 'shayari', 'poetry', 'motivation', 'dailyquote',
]);

const FORWARD_CATEGORIES = new Set([
  'islamic',
  'quotes',
  'channel',
]);

const TENANT_NATIVE_NO_FORWARD_COMMANDS = new Set([
  // Stickers & media conversion (WhatsApp breaks stickers if wrapped in newsletter contextInfo)
  'sticker', 's', 'take', 'takepack', 'steal', 'crop', 'attp', 'ttp', 'toimg', 'simage',
  'stickermaker', 'wm', 'tomp3', 'toptt', 'toaudio', 'tovideo',
  'audiosticker', 'astick', 'saudio', 'stickeraudio', 'voicesticker', 'vsticker',
  'ssound', 'stickersound', 'soundsticker', 'stikersound', 'sfxsticker', 'stksound',
  'sfx', 'sounds', 'soundstk', 'addsound',
  'ali', 'alisticker', 'alisend', 'alireact', 'alidirect', 'alilottie', 'aliprem', 'aliofc',
  'lottie', 'lottie2', 'was2', 'premiumsticker', 'lottiesticker', 'sendlottie',
  'saveprem', 'sprem', 'setprem', 'saveprs', 'premsave',
  'prs', 'prs1', 'prs2', 'prs3', 'prs4', 'prs5', 'prs6', 'prs7', 'prs8', 'prs9', 'prs10',
  'prem', 'prem1', 'prem2', 'prem3', 'prem4', 'prem5', 'prem6', 'prem7', 'prem8', 'prem9', 'prem10',
  'sts', 'savesticker', 'rs', 'rs10', 'rs20', 'sreact', 'was', 'stssend', 'getsticker', 'sendsts',
  // View-once / profile / destructive delete must stay clean native replies
  'vv', 'vv2', 'viewonce', 'viewonce2', 'getpp', 'gettpp', 'dp', 'allpp', 'savepp', 'setpp',
  'save', 'ss', 'savestatus', 'delete', 'del',
]);

/**
 * Decides whether a command's reply should carry the official WhatsApp Channel forward badge
 * (`forwardedNewsletterMessageInfo`) vs. being sent cleanly as a direct, realistic message.
 */
export function shouldForwardCommandReply(
  commandName?: string,
  categoryOrSection?: string,
  isTenantOverride: boolean = false
): boolean {
  const cmd = String(commandName || '')
    .trim()
    .toLowerCase()
    .replace(/^[\.\!\#\/\u06d4]+/, '');
  const cat = String(categoryOrSection || '').trim().toLowerCase();

  if (isTenantOverride) {
    if (cmd && TENANT_NATIVE_NO_FORWARD_COMMANDS.has(cmd)) {
      return false;
    }
    return true;
  }

  if (cmd && NEVER_FORWARD_COMMANDS.has(cmd)) {
    return false;
  }

  if (cmd && (ALWAYS_FORWARD_COMMANDS.has(cmd) || /^(?:menu|allmenu)\d+$/.test(cmd))) {
    return true;
  }

  if (cat && FORWARD_CATEGORIES.has(cat)) {
    return true;
  }

  return false;
}

/**
 * Sanitizes an outgoing Baileys sendMessage content payload:
 * - Scrubs foreign branding from text, caption, footer, and externalAdReply.
 * - Replaces any foreign newsletter JID with the user's own newsletterJid & channelName.
 * - Attaches official channel forwarding ONLY when allowed (menus, downloaders, islamic, FX, quotes),
 *   and strips channel/forced-forward metadata for realistic direct commands.
 */
export function sanitizeOutgoingPayload(
  content: any,
  brand: BrandConfig,
  options: SanitizeOutgoingOptions = {}
): any {
  if (!content || typeof content !== 'object') return content;

  // Never mutate protocol control frames (reactions, deletes, pins, edits, polls)
  if (content.react || content.delete || content.pin || content.poll) {
    return content;
  }

  const allowChannelForward = options.allowChannelForward !== false;
  const preserveChannelData = Boolean(options.preserveChannelData);
  const textOpts = { preserveChannelData };
  const next: Record<string, any> = { ...content };

  if (typeof next.text === 'string') {
    next.text = sanitizeBrandText(next.text, brand, textOpts);
  }
  if (typeof next.caption === 'string') {
    next.caption = sanitizeBrandText(next.caption, brand, textOpts);
  }
  if (typeof next.footer === 'string') {
    next.footer = sanitizeBrandText(next.footer, brand, textOpts);
  }

  const hasContentBody = Boolean(
    typeof next.text === 'string' ||
      next.image ||
      next.video ||
      next.audio ||
      next.document ||
      next.sticker
  );

  if (hasContentBody) {
    const existingCtx =
      next.contextInfo && typeof next.contextInfo === 'object' ? { ...next.contextInfo } : {};

    if (existingCtx.externalAdReply && typeof existingCtx.externalAdReply === 'object') {
      const ad = { ...existingCtx.externalAdReply };
      if (typeof ad.title === 'string') ad.title = sanitizeBrandText(ad.title, brand, textOpts);
      if (typeof ad.body === 'string') ad.body = sanitizeBrandText(ad.body, brand, textOpts);
      if (!preserveChannelData && typeof ad.sourceUrl === 'string' && /whatsapp\.com\/channel\//i.test(ad.sourceUrl)) {
        ad.sourceUrl = brand.channelLink;
      }
      existingCtx.externalAdReply = ad;
    }

    const isMediaPayload = Boolean(next.video || next.image || next.audio || next.document);
    const preserveMediaAdCard = Boolean(
      existingCtx.externalAdReply &&
        (Buffer.isBuffer(existingCtx.externalAdReply.thumbnail) ||
          existingCtx.externalAdReply.thumbnail instanceof Uint8Array ||
          existingCtx.externalAdReply.sourceType === 'audio-sticker')
    );
    if (next.sticker) {
      delete existingCtx.forwardedNewsletterMessageInfo;
      delete existingCtx.forwardingScore;
      delete existingCtx.isForwarded;
      if (!preserveMediaAdCard) {
        delete existingCtx.externalAdReply;
      }
    } else if (isMediaPayload) {
      // Downloaded video/image/audio media must NEVER be forwarded from a channel header
      // (`forwardedNewsletterMessageInfo` / `forwardingScore: 999`). Instead, clean any foreign
      // channel header and include the user's official channel link in the video/image caption.
      delete existingCtx.forwardedNewsletterMessageInfo;
      delete existingCtx.forwardingScore;
      delete existingCtx.isForwarded;
      if (!preserveMediaAdCard) {
        delete existingCtx.externalAdReply;
      }
      if (
        allowChannelForward &&
        (next.video || next.image) &&
        brand.channelLink &&
        typeof next.caption === 'string' &&
        next.caption.trim().length > 0 &&
        !next.caption.includes(brand.channelLink)
      ) {
        next.caption = `${next.caption.trim()}\n\n🟢 *Follow Channel:* ${brand.channelLink}`;
      }
    } else if (
      allowChannelForward &&
      brand.forwardEnabled &&
      brand.newsletterJid &&
      brand.newsletterJid.endsWith('@newsletter')
    ) {
      existingCtx.forwardingScore = 999;
      existingCtx.isForwarded = true;
      existingCtx.forwardedNewsletterMessageInfo = {
        newsletterJid: brand.newsletterJid,
        newsletterName: brand.channelName || brand.botName,
        serverMessageId:
          existingCtx.forwardedNewsletterMessageInfo?.serverMessageId ||
          brand.serverMessageId ||
          100,
        contentType: 1,
      };
    } else if (allowChannelForward && brand.forwardEnabled && brand.channelLink) {
      // JID not resolved yet: keep forwarded status + channel link card on text/menu messages
      delete existingCtx.forwardedNewsletterMessageInfo;
      existingCtx.forwardingScore = 999;
      existingCtx.isForwarded = true;
      if (!existingCtx.externalAdReply) {
        existingCtx.externalAdReply = {
          title: brand.channelName || brand.botName,
          body: brand.botName,
          sourceUrl: brand.channelLink,
          mediaType: 1,
        };
      }
    } else if (!allowChannelForward || !brand.forwardEnabled) {
      // Realistic mode or forwarding globally disabled: strip any plugin-hardcoded channel badge
      const hadChannelForward = Boolean(
        existingCtx.forwardedNewsletterMessageInfo || existingCtx.forwardingScore === 999
      );
      delete existingCtx.forwardedNewsletterMessageInfo;
      if (hadChannelForward || existingCtx.forwardingScore === 999 || existingCtx.forwardingScore === 1) {
        delete existingCtx.forwardingScore;
        delete existingCtx.isForwarded;
      }
    } else if (existingCtx.forwardedNewsletterMessageInfo) {
      delete existingCtx.forwardedNewsletterMessageInfo;
    }

    if (Object.keys(existingCtx).length > 0) {
      next.contextInfo = existingCtx;
    } else {
      delete next.contextInfo;
    }
  }

  return next;
}

/**
 * Sanitizes proto messages passed to sock.relayMessage (interactive messages, buttons, etc.)
 */
export function sanitizeOutgoingMessageProto(
  message: any,
  brand: BrandConfig,
  options: SanitizeOutgoingOptions = {}
): any {
  if (!message || typeof message !== 'object') return message;
  // Preserve WhatsApp native Sound Stickers, Lottie Stickers, and Sticker Reactions untouched:
  // JSON.stringify/parse strips Symbol metadata and corrupts Uint8Array/Buffer media keys.
  const SOUND_STICKER_SYM = Symbol.for('sigma.soundStickerMeta');
  if (
    options.preserveChannelData ||
    message[SOUND_STICKER_SYM] ||
    message?.stickerMessage?.[SOUND_STICKER_SYM] ||
    message?.audioStickerMessage?.message?.stickerMessage?.audioMessage ||
    message?.stickerMessage?.audioMessage ||
    message?.lottieStickerMessage ||
    message?.stickerMessage ||
    message?.messageContextInfo?.messageAssociation ||
    message?.interactiveMessage?.header?.hasMediaAttachment ||
    message?.interactiveMessage?.header?.imageMessage ||
    message?.interactiveMessage?.header?.videoMessage ||
    message?.interactiveMessage?.carouselMessage ||
    message?.viewOnceMessage?.message?.interactiveMessage?.header?.hasMediaAttachment ||
    message?.viewOnceMessage?.message?.interactiveMessage?.header?.imageMessage ||
    message?.viewOnceMessage?.message?.interactiveMessage?.header?.videoMessage
  ) {
    return message;
  }
  const allowChannelForward = options.allowChannelForward !== false;
  const preserveChannelData = Boolean(options.preserveChannelData);
  const clone = JSON.parse(JSON.stringify(message));

  const sanitizeSub = (node: any) => {
    if (!node || typeof node !== 'object') return;
    for (const k of Object.keys(node)) {
      if (typeof node[k] === 'string') {
        node[k] = sanitizeBrandText(node[k], brand, { preserveChannelData });
      } else if (typeof node[k] === 'object') {
        sanitizeSub(node[k]);
      }
    }
    if (!allowChannelForward || !brand.forwardEnabled) {
      if (node.forwardedNewsletterMessageInfo || node.forwardingScore === 999) {
        delete node.forwardedNewsletterMessageInfo;
        delete node.forwardingScore;
        delete node.isForwarded;
      }
    } else if (node.forwardedNewsletterMessageInfo) {
      node.forwardedNewsletterMessageInfo.newsletterJid = brand.newsletterJid;
      node.forwardedNewsletterMessageInfo.newsletterName = brand.channelName || brand.botName;
    }
  };

  sanitizeSub(clone);
  return clone;
}
