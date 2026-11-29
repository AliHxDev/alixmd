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
}

const DEFAULT_CHANNEL_JID = '120363403978278535@newsletter';
const DEFAULT_CHANNEL_LINK = 'https://whatsapp.com/channel/120363403978278535@newsletter';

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

  return {
    botName,
    ownerName,
    newsletterJid,
    channelName,
    channelLink,
    forwardEnabled,
  };
}

/**
 * Scrubs third-party bot credits, foreign owner names, and foreign WhatsApp channel links
 * from outgoing plugin messages, replacing them with the user's own branding.
 */
export function sanitizeBrandText(raw: string, brand: BrandConfig): string {
  if (!raw || typeof raw !== 'string') return raw;
  const bot = brand.botName || 'MR ALI MD';
  const owner = brand.ownerName || bot;
  const chLink = brand.channelLink || DEFAULT_CHANNEL_LINK;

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
  ];

  for (const [pattern, replacement] of brandReplacements) {
    out = out.replace(pattern, replacement);
  }

  // Replace foreign WhatsApp channel links (keep user's own link intact)
  out = out.replace(/https?:\/\/whatsapp\.com\/channel\/[A-Za-z0-9@._-]+/gi, (match) => {
    if (match.toLowerCase() === chLink.toLowerCase()) return match;
    if (/\/(?:xxxx+|code|example)$/i.test(match)) return chLink;
    return chLink;
  });

  // Replace foreign hardcoded newsletter JIDs in raw text if any
  out = out.replace(/\b\d{12,}@newsletter\b/gi, (match) => {
    if (match === brand.newsletterJid) return match;
    return brand.newsletterJid;
  });

  return out;
}

/**
 * Sanitizes an outgoing Baileys sendMessage content payload:
 * - Scrubs foreign branding from text, caption, footer, and externalAdReply.
 * - Replaces any foreign newsletter JID with the user's own newsletterJid & channelName.
 * - Attaches the user's official channel forwarding header to command responses.
 */
export function sanitizeOutgoingPayload(content: any, brand: BrandConfig): any {
  if (!content || typeof content !== 'object') return content;

  // Never mutate protocol control frames (reactions, deletes, pins, edits, polls)
  if (content.react || content.delete || content.pin || content.poll) {
    return content;
  }

  const next: Record<string, any> = { ...content };

  if (typeof next.text === 'string') {
    next.text = sanitizeBrandText(next.text, brand);
  }
  if (typeof next.caption === 'string') {
    next.caption = sanitizeBrandText(next.caption, brand);
  }
  if (typeof next.footer === 'string') {
    next.footer = sanitizeBrandText(next.footer, brand);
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
      if (typeof ad.title === 'string') ad.title = sanitizeBrandText(ad.title, brand);
      if (typeof ad.body === 'string') ad.body = sanitizeBrandText(ad.body, brand);
      if (typeof ad.sourceUrl === 'string' && /whatsapp\.com\/channel\//i.test(ad.sourceUrl)) {
        ad.sourceUrl = brand.channelLink;
      }
      existingCtx.externalAdReply = ad;
    }

    if (brand.forwardEnabled && brand.newsletterJid && brand.newsletterJid.endsWith('@newsletter')) {
      existingCtx.forwardingScore = 999;
      existingCtx.isForwarded = true;
      existingCtx.forwardedNewsletterMessageInfo = {
        newsletterJid: brand.newsletterJid,
        newsletterName: brand.channelName || brand.botName,
        serverMessageId: 143,
      };
    } else if (existingCtx.forwardedNewsletterMessageInfo) {
      // Even if auto-inject is disabled, never leak a foreign newsletter JID
      existingCtx.forwardedNewsletterMessageInfo = {
        ...existingCtx.forwardedNewsletterMessageInfo,
        newsletterJid: brand.newsletterJid,
        newsletterName: brand.channelName || brand.botName,
      };
    }

    next.contextInfo = existingCtx;
  }

  return next;
}

/**
 * Sanitizes proto messages passed to sock.relayMessage (interactive messages, buttons, etc.)
 */
export function sanitizeOutgoingMessageProto(message: any, brand: BrandConfig): any {
  if (!message || typeof message !== 'object') return message;
  const clone = JSON.parse(JSON.stringify(message));

  const sanitizeSub = (node: any) => {
    if (!node || typeof node !== 'object') return;
    for (const k of Object.keys(node)) {
      if (typeof node[k] === 'string') {
        node[k] = sanitizeBrandText(node[k], brand);
      } else if (typeof node[k] === 'object') {
        sanitizeSub(node[k]);
      }
    }
    if (node.forwardedNewsletterMessageInfo) {
      node.forwardedNewsletterMessageInfo.newsletterJid = brand.newsletterJid;
      node.forwardedNewsletterMessageInfo.newsletterName = brand.channelName || brand.botName;
    }
  };

  sanitizeSub(clone);
  return clone;
}
