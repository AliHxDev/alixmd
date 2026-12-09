/**
 * Full Dynamic Command Catalog for MR ALI MD
 * Unified into 10 VIP Categories (1:1 parity with .swipemenu cards) covering
 * ALL 1,215+ active commands (folder plugins, pro tools, automation & mode controls).
 */
import catalogData from './folderCatalogData.json';

export interface FeiMenuSection {
  key: string;
  title: string;
  icon: string;
  badge: string;
  description: string;
}

export interface FeiCommandSpec {
  name: string;
  aliases: string[];
  sectionKey: string;
  subGroup?: string;
  subGroupIcon?: string;
  usage: string;
  description: string;
  badge: string;
  featured?: boolean;
}

export const UNIFIED_MENU_SECTIONS: FeiMenuSection[] = [
  {
    key: 'General',
    title: 'Core & Utility',
    icon: '🧭',
    badge: 'Core',
    description: 'Bot core, menu, pairing, weather, news, QR, search & daily utilities.',
  },
  {
    key: 'AI',
    title: 'AI & Developer',
    icon: '🤖',
    badge: 'AI',
    description: 'AI assistants, GPT, Gemini, Flux art generation, DNS & dev tools.',
  },
  {
    key: 'Download',
    title: 'Download & Media',
    icon: '📥',
    badge: 'Media',
    description: 'Auto/manual TikTok, IG, FB, YouTube, songs, videos, IMDB & audio FX.',
  },
  {
    key: 'Group',
    title: 'Group & Admin',
    icon: '🛡️',
    badge: 'Group',
    description: 'Kick, promote, antilink, antibadword, antisticker, gctime & schedules.',
  },
  {
    key: 'Fun',
    title: 'Fun & Games',
    icon: '🎭',
    badge: 'Fun',
    description: 'Jokes, puns, memes, roasts, mini-games, quotes & daily wisdom.',
  },
  {
    key: 'Islamic',
    title: 'Islamic & Explore',
    icon: '☪️',
    badge: 'Islamic',
    description: 'Quran ayah, Sahih al-Bukhari hadith, namaz times, anime & facts.',
  },
  {
    key: 'Textmaker',
    title: 'Logo & Media FX',
    icon: '🎨',
    badge: 'GFX/FX',
    description: '3D text logos, neon banners, image filters & video effects.',
  },
  {
    key: 'Convert',
    title: 'Convert & Math',
    icon: '🔄',
    badge: 'Tools',
    description: 'Sticker/media converters, calculators, math & date/time tools.',
  },
  {
    key: 'Texttools',
    title: 'Text & Finance',
    icon: '🔐',
    badge: 'Smart',
    description: 'Text styling, Base64/hash encoders, health, crypto & FX currency.',
  },
  {
    key: 'Owner',
    title: 'Owner & Automation',
    icon: '👑',
    badge: 'Owner',
    description: 'MyBot, mode, autoreact, antiedit, autovv, afk, autostatus & channels.',
  },
];

export const LEGACY_SECTION_TO_UNIFIED: Record<string, string> = {
  general: 'General',
  utility: 'General',
  ai: 'AI',
  dev: 'AI',
  download: 'Download',
  media: 'Download',
  audio: 'Download',
  group: 'Group',
  admin: 'Group',
  schedule: 'Group',
  fun: 'Fun',
  games: 'Fun',
  quotes: 'Fun',
  islamic: 'Islamic',
  anime: 'Islamic',
  random: 'Islamic',
  textmaker: 'Textmaker',
  imagefx: 'Textmaker',
  videofx: 'Textmaker',
  convert: 'Convert',
  math: 'Convert',
  timetools: 'Convert',
  texttools: 'Texttools',
  encode: 'Texttools',
  health: 'Texttools',
  finance: 'Texttools',
  owner: 'Owner',
  channel: 'Owner',
};

const SUBGROUP_BY_RAW_SECTION: Record<string, { label: string; icon: string }> = {
  general: { label: 'Core & Stickers', icon: '🧭' },
  utility: { label: 'Daily Utilities', icon: '🛠️' },
  ai: { label: 'AI Chat & Art', icon: '🤖' },
  dev: { label: 'Developer & DNS', icon: '💻' },
  download: { label: 'Social & Video DL', icon: '📥' },
  media: { label: 'Movies & Media', icon: '🎬' },
  audio: { label: 'Audio & Effects', icon: '🎧' },
  admin: { label: 'Anti-Spam & Security', icon: '🛡️' },
  group: { label: 'Admin & Group Tools', icon: '👥' },
  schedule: { label: 'Group Schedule', icon: '⏰' },
  fun: { label: 'Fun & Jokes', icon: '🎭' },
  games: { label: 'Mini-Games', icon: '🎮' },
  quotes: { label: 'Quotes & Wisdom', icon: '💬' },
  islamic: { label: 'Quran, Hadith & Namaz', icon: '☪️' },
  anime: { label: 'Anime & Waifu', icon: '👾' },
  random: { label: 'Facts & Explore', icon: '🎲' },
  textmaker: { label: '3D Text & Logos', icon: '🎨' },
  imagefx: { label: 'Image Filters & FX', icon: '🖼️' },
  videofx: { label: 'Video Effects', icon: '🎞️' },
  convert: { label: 'Media Converters', icon: '🔄' },
  math: { label: 'Math & Calculators', icon: '🧮' },
  timetools: { label: 'Date & Time', icon: '🕒' },
  texttools: { label: 'Text Styling', icon: '✍️' },
  encode: { label: 'Encode & Hash', icon: '🔐' },
  health: { label: 'Health & Fitness', icon: '❤️' },
  finance: { label: 'Crypto & Finance', icon: '💹' },
  owner: { label: 'Owner Controls', icon: '👑' },
  channel: { label: 'Channel & Broadcast', icon: '📢' },
};

const SECTION_BY_KEY = new Map<string, FeiMenuSection>(
  UNIFIED_MENU_SECTIONS.map((s) => [s.key.toLowerCase(), s])
);

export function normalizeSectionKey(rawKey: string | null | undefined): string {
  const clean = String(rawKey || '').trim().toLowerCase();
  if (!clean || clean === 'all') return 'All';
  if (clean === 'custom') return 'Custom';
  if (LEGACY_SECTION_TO_UNIFIED[clean]) {
    return LEGACY_SECTION_TO_UNIFIED[clean];
  }
  const byTitle = UNIFIED_MENU_SECTIONS.find(
    (s) => s.title.toLowerCase() === clean || s.title.toLowerCase().includes(clean)
  );
  if (byTitle) return byTitle.key;
  return String(rawKey || '').trim() || 'General';
}

function normalizeCommandUsage(name: string, aliases: string[] = [], rawUsage?: string): string {
  const cleanName = String(name || '').trim();
  const raw = String(rawUsage || '').trim();
  if (!raw) return `.${cleanName}`;
  const lowerRaw = raw.toLowerCase();
  const tokens = [cleanName, ...aliases].filter(Boolean).map((t) => t.toLowerCase());
  const hasPrefixChar = /^[\.\!\#\/\,]/.test(raw) || /\s[\.\!\#\/\,][a-z0-9]/i.test(raw);
  const containsToken = tokens.some((tok) => lowerRaw.includes(tok));

  if (hasPrefixChar || containsToken) {
    if (!/^[\.\!\#\/\,]/.test(raw) && tokens.some((tok) => lowerRaw === tok || lowerRaw.startsWith(`${tok} `))) {
      return `.${raw}`;
    }
    return raw;
  }

  return `.${cleanName} ${raw}`;
}

const CATALOG_METADATA_OVERRIDES: Record<
  string,
  Partial<Pick<FeiCommandSpec, 'usage' | 'description' | 'aliases' | 'sectionKey' | 'subGroup' | 'subGroupIcon' | 'featured'>>
> = {
  // General key highlights
  menu: { featured: true, description: 'Open main interactive bot menu or specific category' },
  swipemenu: { featured: true, description: 'Open 10-card swipeable carousel menu' },
  ping: { featured: true, description: 'Check live bot speed & response latency' },
  sticker: { featured: true, description: 'Convert image or video to WhatsApp sticker' },
  ssound: { featured: true, description: 'Create genuine WhatsApp Native Sound Stickers from preset SFX, song, voice note, or short video' },
  vv: { featured: true, description: 'Reveal replied view-once photo, video or audio' },
  vv2: { featured: true, description: 'Reveal view-once media privately into your DM' },
  save: { featured: true, description: 'Save replied WhatsApp status photo or video' },
  weather: { featured: true, description: 'Live weather forecast for any city' },
  translate: { featured: true, description: 'Translate text into any language' },

  // AI key highlights
  ai: { featured: true },
  gpt: { featured: true },
  gemini: { featured: true },

  // Download key highlights
  song: { featured: true },
  video: { featured: true },
  play: { featured: true },
  tiktok: { featured: true },
  ig: { featured: true },
  fb: { featured: true },
  yt: { featured: true },

  // Group key highlights
  kick: { featured: true },
  promote: { featured: true },
  demote: { featured: true },
  tagall: { featured: true },
  antilink: { featured: true },
  antibadword: { featured: true },
  antisticker: { featured: true },
  welcome: { featured: true },
  mute: { featured: true },
  unmute: { featured: true },

  // Fun & Games key highlights
  joke: { featured: true },
  meme: { featured: true },
  quote: { featured: true },
  tictactoe: { featured: true },
  truth: { featured: true },
  dare: { featured: true },

  // Textmaker / Convert / Texttools key highlights
  attp: { featured: true },
  neon: { featured: true },
  blur: { featured: true },
  toimg: { featured: true },
  tomp3: { featured: true },
  calc: { featured: true },
  fancy: { featured: true },
  b64enc: { featured: true },

  // Islamic key highlights
  quran: { featured: true },
  anime: { featured: true },

  // Owner & Automation
  autoreact: {
    aliases: ['areact', 'ar'],
    sectionKey: 'Owner',
    subGroup: 'VIP Automation & Privacy',
    subGroupIcon: '⚡',
    usage: '.autoreact <on/off/random/❤️/dm/group/set bot>',
    description: 'Auto-react to incoming messages with random VIP or fixed emoji',
    featured: true,
  },
  antidelete: {
    aliases: ['ad', 'antidel', 'antirevoke'],
    sectionKey: 'Owner',
    subGroup: 'VIP Automation & Privacy',
    subGroupIcon: '⚡',
    usage: '.antidelete <on/off/dm/chat>',
    description: 'Recover deleted text, photos, videos & voice notes',
    featured: true,
  },
  autostatus: {
    aliases: ['autostatusseen', 'autoseen', 'autoview', 'autoviewstatus', 'autolike', 'autostatusreply', 'autoreplystatus', 'autosave', 'autosavestatus', 'autostatussave', 'status', 'astatus', 'asv'],
    sectionKey: 'Owner',
    subGroup: 'VIP Automation & Privacy',
    subGroupIcon: '⚡',
    usage: '.autoseen <on/off> | .autolike <on/off> | .status save <on/off> | .autostatus reply <on/off/text>',
    description: 'Unified Auto Status Seen, Like, Reply & Auto Save controls',
    featured: true,
  },
  autoreply: {
    aliases: ['areply', 'replybot'],
    sectionKey: 'Owner',
    subGroup: 'VIP Automation & Privacy',
    subGroupIcon: '⚡',
    usage: '.autoreply <on/off/add k1, k2 | reply/bulk/list/del/dm/group>',
    description: 'Auto-reply automatically to single or bulk custom keywords in DMs & Groups',
    featured: true,
  },
  anticall: {
    aliases: ['ac'],
    sectionKey: 'Owner',
    subGroup: 'VIP Automation & Privacy',
    subGroupIcon: '⚡',
    usage: '.anticall <on/off/warn/block>',
    description: 'Auto-reject & warn/block incoming voice and video calls',
  },
  antibug: {
    aliases: ['anticrash', 'antilag', 'antivirtex', 'antivirus'],
    sectionKey: 'Owner',
    subGroup: 'VIP Automation & Privacy',
    subGroupIcon: '⚡',
    usage: '.antibug <on/off/warn/delete/kick/block/dm/group>',
    description: 'Protect DMs & Groups from Virtex, lag floods, zero-width & crash bug messages',
    featured: true,
  },
  bug: {
    aliases: ['testbug', 'bugtest', 'virtex', 'lagtest'],
    sectionKey: 'Owner',
    subGroup: 'VIP Automation & Privacy',
    subGroupIcon: '⚡',
    usage: '.bug [test]',
    description: 'Send a safe simulated Virtex/Zero-Width bug payload to test Anti-Bug shield',
    featured: true,
  },
  autoread: {
    aliases: ['aread', 'autoblue', 'bluetick', 'msgseen', 'autoseenmsg', 'seenmsg', 'readall'],
    sectionKey: 'Owner',
    subGroup: 'VIP Automation & Privacy',
    subGroupIcon: '⚡',
    usage: '.msgseen <on/off>',
    description: 'Auto-seen / blue-tick all incoming DM & group messages',
    featured: true,
  },
  autotyping: {
    aliases: ['atyping'],
    sectionKey: 'Owner',
    subGroup: 'VIP Automation & Privacy',
    subGroupIcon: '⚡',
    usage: '.autotyping <on/off>',
    description: 'Show typing indicator before answering messages',
  },
  afk: {
    aliases: ['away', 'busy'],
    sectionKey: 'Owner',
    subGroup: 'VIP Automation & Privacy',
    subGroupIcon: '⚡',
    usage: '.afk <reason|off>',
    description: 'Auto-reply with away reason & offline duration when busy',
    featured: true,
  },
  gctime: {
    aliases: ['gcmute', 'gcschedule', 'autotime'],
    sectionKey: 'Group',
    subGroup: 'Group Schedule',
    subGroupIcon: '⏰',
    usage: '.gctime <close 23:00 open 07:00 | close 30m | off>',
    description: 'Schedule daily or countdown auto-close & auto-open for groups',
    featured: true,
  },
  setprefix: {
    aliases: ['prefix', 'myprefix', 'changeprefix'],
    sectionKey: 'Owner',
    subGroup: 'Bot Mode & Setup',
    subGroupIcon: '⚙️',
    usage: '.setprefix <symbol|reset>',
    description: 'Set your personal bot command prefix (strictly enforced)',
    featured: true,
  },
  setbotname: {
    aliases: ['mybotname', 'botname'],
    sectionKey: 'Owner',
    subGroup: 'Bot Mode & Setup',
    subGroupIcon: '⚙️',
    usage: '.setbotname <name|reset>',
    description: 'Customize your personal bot branding display name',
  },
  mode: {
    aliases: ['botmode', 'privatemode', 'publicmode'],
    sectionKey: 'Owner',
    subGroup: 'Bot Mode & Setup',
    subGroupIcon: '⚙️',
    usage: '.mode <public/private>',
    description: 'View or switch bot access mode (Public / Private)',
    featured: true,
  },
  savestatus: {
    aliases: ['savesm', 'savest'],
    sectionKey: 'Owner',
    subGroup: 'VIP Automation & Privacy',
    subGroupIcon: '⚡',
    usage: '.savestatus [on/off] or reply .ss / .save',
    description: 'Save viewed WhatsApp status or auto-save every new status to your DM',
  },
};

const ADDED_PRO_COMMANDS: FeiCommandSpec[] = [
  { name: 'hadith', aliases: ['bukhari', 'hadees'], sectionKey: 'Islamic', usage: '.hadith [number]', description: 'Read authentic Sahih al-Bukhari Hadith', badge: 'Islamic', featured: true },
  { name: 'ayah', aliases: ['ayat', 'verse'], sectionKey: 'Islamic', usage: '.ayah [surah:ayah]', description: 'Quran Ayah with Arabic, Urdu & English translation', badge: 'Islamic', featured: true },
  { name: 'namaz', aliases: ['salat', 'prayertimes', 'azan'], sectionKey: 'Islamic', usage: '.namaz <city> [country]', description: 'Accurate daily Prayer / Namaz times for any city', badge: 'Islamic', featured: true },
  { name: 'crypto', aliases: ['coin', 'btcprice'], sectionKey: 'Texttools', usage: '.crypto <coin>', description: 'Live cryptocurrency prices in USD & PKR', badge: 'Smart', featured: true },
  { name: 'fx', aliases: ['rate', 'exchange'], sectionKey: 'Texttools', usage: '.fx <amount> <FROM> <TO>', description: 'Live foreign exchange currency converter', badge: 'Smart', featured: true },
  { name: 'imdb', aliases: ['film', 'movieinfo'], sectionKey: 'Download', usage: '.imdb <movie name>', description: 'Search IMDB movie ratings, cast & poster', badge: 'Media', featured: true },
  { name: 'tvshow', aliases: ['series', 'drama'], sectionKey: 'Download', usage: '.tvshow <series name>', description: 'Search TV shows & web series info', badge: 'Media' },
  { name: 'recipe', aliases: ['cook', 'meal'], sectionKey: 'General', usage: '.recipe <dish name>', description: 'Find dish recipes with ingredients & steps', badge: 'Core' },
  { name: 'gnews', aliases: ['headlines', 'breaking'], sectionKey: 'General', usage: '.gnews [topic]', description: 'Live breaking news headlines (Pakistan & World)', badge: 'Core', featured: true },
  { name: 'wordinfo', aliases: ['dict', 'meaning'], sectionKey: 'General', usage: '.wordinfo <word>', description: 'English dictionary definitions & phonetics', badge: 'Core' },
  { name: 'askai', aliases: ['smartai', 'askgpt'], sectionKey: 'AI', usage: '.askai <question>', description: 'Fast live AI assistant (supports reply context)', badge: 'AI', featured: true },
  { name: 'flux', aliases: ['artai', 'drawai', 'genimg'], sectionKey: 'AI', usage: '.flux <prompt>', description: 'Generate HD AI artwork from text prompts', badge: 'AI', featured: true },
  { name: 'mindfact', aliases: ['fact2', 'trivia2'], sectionKey: 'Islamic', usage: '.mindfact', description: 'Get an interesting verified random fact', badge: 'Islamic', featured: true },
  { name: 'nasa', aliases: ['apod', 'space'], sectionKey: 'General', usage: '.nasa', description: 'NASA Astronomy Picture of the Day with HD photo', badge: 'Core', featured: true },
  { name: 'country', aliases: ['countryinfo', 'nation'], sectionKey: 'General', usage: '.country <name>', description: 'Lookup country details, population, capital & flag', badge: 'Core', featured: true },
  { name: 'wisdom', aliases: ['lifeadvice', 'lifetip'], sectionKey: 'Fun', usage: '.wisdom', description: 'Get meaningful wisdom & life advice', badge: 'Fun', featured: true },
  { name: 'tinylink', aliases: ['shorturl2', 'makelink'], sectionKey: 'General', usage: '.tinylink <link>', description: 'Shorten long URLs using TinyURL', badge: 'Core', featured: true },
  { name: 'pun', aliases: ['jokes2', 'laugh'], sectionKey: 'Fun', usage: '.pun', description: 'Get a hilarious clean joke or pun', badge: 'Fun', featured: true },
  { name: 'dns', aliases: ['whois', 'lookup'], sectionKey: 'AI', usage: '.dns <domain>', description: 'Cloudflare DNS lookup for any domain', badge: 'AI', featured: true },
  { name: 'createqr', aliases: ['qr2', 'makeqr'], sectionKey: 'General', usage: '.createqr <text|link>', description: 'Generate a clean QR Code image', badge: 'Core', featured: true },

  // Complete VIP Automation, Mode & Downloader commands (ensuring every command is inside Menu & SwipeMenu)
  { name: 'autotiktok', aliases: ['att', 'autott', 'tiktokauto', 'ttauto'], sectionKey: 'Download', subGroup: 'Auto-Downloaders', subGroupIcon: '⚡', usage: '.autotiktok <on/off/dm/group/all>', description: 'Auto-download TikTok links in HD without watermark', badge: 'Media', featured: true },
  { name: 'autodl', aliases: ['adl', 'autoreels', 'autoig', 'autofb', 'autoyt', 'autosocial'], sectionKey: 'Download', subGroup: 'Auto-Downloaders', subGroupIcon: '⚡', usage: '.autodl <on/off/dm/group/all>', description: 'Auto-download Instagram Reels, Facebook videos & YouTube Shorts', badge: 'Media', featured: true },
  { name: 'mybot', aliases: ['botsettings', 'myconfig'], sectionKey: 'Owner', subGroup: 'Bot Mode & Setup', subGroupIcon: '⚙️', usage: '.mybot', description: 'View personal automation dashboard, mode, prefix & active features', badge: 'Owner', featured: true },
  { name: 'public', aliases: ['publicmode'], sectionKey: 'Owner', subGroup: 'Bot Mode & Setup', subGroupIcon: '⚙️', usage: '.public', description: 'Switch bot to Public Mode (allow commands in all chats)', badge: 'Owner', featured: true },
  { name: 'private', aliases: ['self', 'privatemode', 'selfmode'], sectionKey: 'Owner', subGroup: 'Bot Mode & Setup', subGroupIcon: '⚙️', usage: '.private', description: 'Switch bot to Private Mode (connected owner only)', badge: 'Owner', featured: true },
  { name: 'antiedit', aliases: ['aedit', 'antiedir', 'antiedits', 'editlog'], sectionKey: 'Owner', subGroup: 'VIP Automation & Privacy', subGroupIcon: '⚡', usage: '.antiedit <on/off/chat/dm/both>', description: 'Reveal original & edited messages whenever someone edits a message', badge: 'Owner', featured: true },
  { name: 'antibug', aliases: ['anticrash', 'antilag', 'antivirtex', 'antivirus'], sectionKey: 'Owner', subGroup: 'VIP Automation & Privacy', subGroupIcon: '⚡', usage: '.antibug <on/off/warn/delete/kick/block/dm/group>', description: 'Protect DMs & Groups from Virtex, lag floods, zero-width & crash bug messages', badge: 'Owner', featured: true },
  { name: 'bug', aliases: ['testbug', 'bugtest', 'virtex', 'lagtest'], sectionKey: 'Owner', subGroup: 'VIP Automation & Privacy', subGroupIcon: '⚡', usage: '.bug [test]', description: 'Send a safe simulated Virtex/Zero-Width bug payload to test Anti-Bug shield', badge: 'Owner', featured: true },
  { name: 'autovv', aliases: ['autoviewonce', 'antiviewonce', 'avo'], sectionKey: 'Owner', subGroup: 'VIP Automation & Privacy', subGroupIcon: '⚡', usage: '.autovv <on/off/dm/chat>', description: 'Auto-save incoming view-once photos, videos & voice notes', badge: 'Owner', featured: true },
  { name: 'alwaysonline', aliases: ['autoonline'], sectionKey: 'Owner', subGroup: 'VIP Automation & Privacy', subGroupIcon: '⚡', usage: '.alwaysonline <on/off>', description: 'Keep WhatsApp presence Always Online 24/7', badge: 'Owner' },
  { name: 'autorecord', aliases: ['autorecording', 'arecord', 'arecording'], sectionKey: 'Owner', subGroup: 'VIP Automation & Privacy', subGroupIcon: '⚡', usage: '.autorecord <on/off>', description: 'Show recording voice indicator when receiving messages', badge: 'Owner' },
  { name: 'ss', aliases: ['getstatus'], sectionKey: 'Owner', subGroup: 'VIP Automation & Privacy', subGroupIcon: '⚡', usage: '.ss (reply to status)', description: 'Quick shortcut to save any viewed WhatsApp status photo or video', badge: 'Owner' },
  { name: 'resetprefix', aliases: [], sectionKey: 'Owner', subGroup: 'Bot Mode & Setup', subGroupIcon: '⚙️', usage: '.resetprefix', description: 'Reset personal custom command prefix back to default', badge: 'Owner' },
  { name: 'setownername', aliases: ['myownername'], sectionKey: 'Owner', subGroup: 'Bot Mode & Setup', subGroupIcon: '⚙️', usage: '.setownername <name|reset>', description: 'Customize personal owner display name in menus & cards', badge: 'Owner' },
  { name: 'ssound', aliases: ['stickersound', 'soundsticker', 'stikersound', 'stickeraudio', 'saudio', 'sfxsticker', 'stksound', 'sfx', 'sounds', 'soundstk', 'addsound', 'audiosticker', 'voicesticker', 'astick', 'vsticker'], sectionKey: 'General', subGroup: 'Stickers & Media', subGroupIcon: '🎨', usage: '.ssound <preset|song|get> (reply to sticker, photo, video, or audio)', description: 'Create genuine WhatsApp Native Sound Stickers (preset SFX, song, voice note, or video)', badge: 'Core', featured: true },
  { name: 'saqib', aliases: ['saq', 'saqibsticker', 'saqsticker', 'saqibsend', 'saqsend', 'sendlottie', 'saqibdirect', 'saqdirect', 'saqibreact', 'saqreact', 'saqibofc', 'lottie2', 'was2', 'premiumsticker', 'lottiesticker'], sectionKey: 'General', subGroup: 'Stickers & Media', subGroupIcon: '🎨', usage: '.saqib [save <name> | info | <phone>] | .saqibsend | .saqibreact', description: 'Send or react with SAQIB Premium Lottie Animated Sticker', badge: 'Core', featured: true },
  { name: 'saveprem', aliases: ['sprem', 'setprem', 'saveprs', 'premsave'], sectionKey: 'General', subGroup: 'Stickers & Media', subGroupIcon: '🎨', usage: '.saveprem [1-10] (reply to sticker)', description: 'Save a sticker into your private Premium Sticker Vault (Slots 1-10)', badge: 'Core', featured: true },
  { name: 'prs', aliases: ['prs1', 'prs2', 'prs3', 'prs4', 'prs5', 'prs6', 'prs7', 'prs8', 'prs9', 'prs10', 'prem', 'prem1', 'prem2', 'prem3', 'prem4', 'prem5', 'prem6', 'prem7', 'prem8', 'prem9', 'prem10'], sectionKey: 'General', subGroup: 'Stickers & Media', subGroupIcon: '🎨', usage: '.prs [1-10 | list | del <slot>] | .prs1..10 | .prem1..10', description: 'React or send from your private Premium Sticker Slots 1-10', badge: 'Core', featured: true },
  { name: 'sts', aliases: ['savesticker'], sectionKey: 'General', subGroup: 'Stickers & Media', subGroupIcon: '🎨', usage: '.sts [name | list | del <name|num>] (reply to sticker)', description: 'Save a sticker to your personal Sticker React collection', badge: 'Core' },
  { name: 'rs', aliases: ['rs10', 'sreact', 'was'], sectionKey: 'General', subGroup: 'Stickers & Media', subGroupIcon: '🎨', usage: '.rs [name|num] [count 1-10] | .was [name] | .rs10', description: 'React to a replied message with your saved personal stickers', badge: 'Core' },
  { name: 'stssend', aliases: ['getsticker', 'sendsts'], sectionKey: 'General', subGroup: 'Stickers & Media', subGroupIcon: '🎨', usage: '.stssend [name | number]', description: 'Send a saved sticker from your personal collection as standalone', badge: 'Core' },
  { name: 'qibla', aliases: ['qibladir', 'kaabadir'], sectionKey: 'Islamic', usage: '.qibla <city>', description: 'Exact Qibla compass bearing & distance to Makkah for any city', badge: 'Islamic', featured: true },
  { name: 'netspeed', aliases: ['serverping', 'botbench'], sectionKey: 'General', usage: '.netspeed', description: 'Live server speed, latency, memory & CPU benchmark', badge: 'Core', featured: true },
  { name: 'vipbio', aliases: ['shortbio', 'coolbio'], sectionKey: 'Texttools', usage: '.vipbio [attitude|islamic|coding|aesthetic]', description: 'Generate stylish VIP bios for WhatsApp & Instagram', badge: 'Smart', featured: true },
  { name: 'rizzline', aliases: ['pickuplines', 'flirtline'], sectionKey: 'Fun', usage: '.rizzline [@user]', description: 'Get a smooth rizz / pickup line for fun chats', badge: 'Fun', featured: true },
  { name: 'colorinfo', aliases: ['hexcolor', 'rgbcolor'], sectionKey: 'General', usage: '.colorinfo <#10B981 or emerald>', description: 'Inspect any HEX or named color with RGB, luminance & complement', badge: 'Core', featured: true },
  { name: 'textstats', aliases: ['wordstats', 'analyzetext'], sectionKey: 'Texttools', usage: '.textstats <text or reply>', description: 'Analyze text for word count, characters, sentences & reading time', badge: 'Smart', featured: true },
  { name: 'pomodoro', aliases: ['studyplan', 'focusplan'], sectionKey: 'General', usage: '.pomodoro [minutes] [task]', description: 'Generate a structured Pomodoro study or deep-work focus schedule', badge: 'Core', featured: true },
  { name: 'ghprofile', aliases: ['githubuser', 'ghuser'], sectionKey: 'AI', usage: '.ghprofile <username>', description: 'Fetch live GitHub developer profile, public repos & followers', badge: 'AI', featured: true },
];

export const FEI_MENU_SECTIONS: FeiMenuSection[] = UNIFIED_MENU_SECTIONS;

export const FEI_COMMANDS_CATALOG: FeiCommandSpec[] = (() => {
  const base = (catalogData.commands as FeiCommandSpec[])
    .filter((cmd) => cmd.name.toLowerCase() !== 'autoview')
    .map((cmd) => {
      const ov = CATALOG_METADATA_OVERRIDES[cmd.name.toLowerCase()];
      const rawSecLower = String(cmd.sectionKey || '').trim().toLowerCase();
      const unifiedSection = normalizeSectionKey(ov?.sectionKey || cmd.sectionKey);
      const secMeta = SECTION_BY_KEY.get(unifiedSection.toLowerCase());
      const subMeta = SUBGROUP_BY_RAW_SECTION[rawSecLower];
      const aliases = ov?.aliases ? Array.from(new Set([...cmd.aliases, ...ov.aliases])) : cmd.aliases;
      const rawUsage = ov?.usage || cmd.usage;
      return {
        ...cmd,
        ...(ov || {}),
        aliases,
        sectionKey: unifiedSection,
        subGroup: ov?.subGroup || subMeta?.label || secMeta?.title || unifiedSection,
        subGroupIcon: ov?.subGroupIcon || subMeta?.icon || secMeta?.icon || '📂',
        badge: secMeta?.badge || cmd.badge,
        usage: normalizeCommandUsage(cmd.name, aliases, rawUsage),
      };
    });

  const seen = new Set(base.map((c) => c.name.toLowerCase()));
  for (const extra of ADDED_PRO_COMMANDS) {
    if (!seen.has(extra.name.toLowerCase())) {
      seen.add(extra.name.toLowerCase());
      const rawSecLower = String(extra.sectionKey || '').trim().toLowerCase();
      const unifiedSection = normalizeSectionKey(extra.sectionKey);
      const secMeta = SECTION_BY_KEY.get(unifiedSection.toLowerCase());
      const subMeta = SUBGROUP_BY_RAW_SECTION[rawSecLower];
      base.push({
        ...extra,
        sectionKey: unifiedSection,
        subGroup: extra.subGroup || subMeta?.label || secMeta?.title || unifiedSection,
        subGroupIcon: extra.subGroupIcon || subMeta?.icon || secMeta?.icon || '📂',
        badge: secMeta?.badge || extra.badge,
        usage: normalizeCommandUsage(extra.name, extra.aliases, extra.usage),
      });
    }
  }
  return base;
})();

export const FEI_COMMAND_LOOKUP: Map<string, FeiCommandSpec> = (() => {
  const map = new Map<string, FeiCommandSpec>();
  for (const cmd of FEI_COMMANDS_CATALOG) {
    if (!map.has(cmd.name.toLowerCase())) {
      map.set(cmd.name.toLowerCase(), cmd);
    }
    for (const alias of cmd.aliases) {
      if (!map.has(alias.toLowerCase())) {
        map.set(alias.toLowerCase(), cmd);
      }
    }
  }
  for (const [alias, target] of Object.entries({ gettpp: 'getpp', getdp: 'getpp', dp: 'getpp' })) {
    if (!map.has(alias) && map.has(target)) {
      map.set(alias, map.get(target)!);
    }
  }
  return map;
})();

export function findFeiCommand(nameOrAlias: string): FeiCommandSpec | undefined {
  const clean = String(nameOrAlias || '').trim().toLowerCase().replace(/^[\.\!\#\/\u06d4]+/, '');
  return FEI_COMMAND_LOOKUP.get(clean);
}

export function getFeiCommandsBySection(sectionKey: string): FeiCommandSpec[] {
  if (!sectionKey || sectionKey.toLowerCase() === 'all') {
    return FEI_COMMANDS_CATALOG;
  }
  const normalized = normalizeSectionKey(sectionKey).toLowerCase();
  return FEI_COMMANDS_CATALOG.filter((c) => c.sectionKey.toLowerCase() === normalized);
}
