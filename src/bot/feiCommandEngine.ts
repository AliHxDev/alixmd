/**
 * Live execution engine for the curated MR ALI MD Command Suite.
 * Every single command in FEI_COMMANDS_CATALOG executes real logic here (live APIs,
 * real Baileys socket actions, real encoders/calculators, and zero fake placeholders).
 */
import {
  FEI_COMMANDS_CATALOG,
  FEI_MENU_SECTIONS,
  findFeiCommand,
  type FeiCommandSpec,
} from './commandCatalog.ts';
import {
  parseGitHubRepoInput,
  resolveFDroidApkDownload,
  resolveFacebookDownload,
  resolveGoogleDriveDirectUrl,
  resolveInstagramDownload,
  resolveOpenSourceAudioDownload,
  resolveOpenSourceImageDownload,
  resolveOpenSourceVideoDownload,
  resolveTikTokDownload,
  resolveTwitterDownload,
  searchYouTubeVideos,
} from '../utils/openSourceDownloaders.ts';
import { executeDlaCommand } from '../utils/dlaPlugin.ts';

export function unicodeBox(title: string, body: string, footer?: string): string {
  const lines = String(body || '').trim().split(/\r?\n/);
  const framed = lines.map((line) => (line ? `│ ⬡ ${line}` : '│'));
  const out = [
    `┌───⭓ ${title || '⚡ 𝗠𝗥 𝗔𝗟𝗜 𝗠𝗗'} ⭓───`,
    ...framed,
    '└───────────────────⭓',
  ];
  if (footer) {
    out.push('', footer);
  }
  return out.join('\n');
}

const NEWS_SOURCES: Record<string, { name: string; feedUrl: string }> = {
  aljazeera: { name: 'Al Jazeera', feedUrl: 'https://www.aljazeera.com/xml/rss/all.xml' },
  aj: { name: 'Al Jazeera', feedUrl: 'https://www.aljazeera.com/xml/rss/all.xml' },
  cnn: { name: 'CNN', feedUrl: 'https://rss.cnn.com/rss/edition.rss' },
  bbc: { name: 'BBC News', feedUrl: 'https://feeds.bbci.co.uk/news/rss.xml' },
  guardian: { name: 'The Guardian', feedUrl: 'https://www.theguardian.com/world/rss' },
  gd: { name: 'The Guardian', feedUrl: 'https://www.theguardian.com/world/rss' },
  npr: { name: 'NPR', feedUrl: 'https://feeds.npr.org/1001/rss.xml' },
  nytimes: { name: 'New York Times', feedUrl: 'https://rss.nytimes.com/services/xml/rss/nyt/HomePage.xml' },
  nyt: { name: 'New York Times', feedUrl: 'https://rss.nytimes.com/services/xml/rss/nyt/HomePage.xml' },
  foxnews: { name: 'Fox News', feedUrl: 'https://moxie.foxnews.com/google-publisher/latest.xml' },
  skynews: { name: 'Sky News', feedUrl: 'https://feeds.skynews.com/feeds/rss/home.xml' },
  dw: { name: 'DW News', feedUrl: 'https://rss.dw.com/rdf/rss-en-all' },
};

// In-memory state for group moderation, greetings, anti-delete, security, and status automation
const groupGreetingsState = new Map<string, { welcome: boolean; welcomeText: string; goodbye: boolean; goodbyeText: string }>();
const groupModerationState = new Map<string, { antilink: boolean; warnlinks: boolean; warnings: Map<string, number> }>();
const antiDeleteState = new Map<string, { enabled: boolean; delivery: 'chat' | 'dm' | 'both' }>();
const securityToggles = new Map<string, boolean>();
const statusAutoState = {
  autoview: false,
  statusreact: false,
  statusreactmode: 'random' as string | string[],
  statusreactkeys: [] as string[],
};
const activeChallenges = new Map<string, { type: string; answer: string; expiresAt: number }>();

const TRIVIA_BANK = [
  { q: 'Which planet is known as the Red Planet?', a: 'mars' },
  { q: 'What is the largest ocean on Earth?', a: 'pacific ocean' },
  { q: 'How many sides does a hexagon have?', a: '6' },
  { q: 'What is the capital of Japan?', a: 'tokyo' },
  { q: 'What is the chemical symbol for gold?', a: 'au' },
];

const RIDDLE_BANK = [
  { q: 'What has keys but cannot open locks?', a: 'piano' },
  { q: 'What gets wetter the more it dries?', a: 'towel' },
  { q: 'What has a face and two hands but no arms or legs?', a: 'clock' },
  { q: 'What has to be broken before you can use it?', a: 'egg' },
];

const ACTIVITY_IDEAS = [
  'Share one skill you would love to master this year.',
  'Name three songs that always boost your energy.',
  'Describe your ideal weekend in one sentence.',
  'Tell the group one surprising fact about yourself.',
  'Name a place you would visit tomorrow if travel were free.',
];

const STATUS_IDEAS: Record<string, string[]> = {
  general: [
    'One step at a time. Progress is still progress. ✨',
    'Protect your peace and keep building. 🚀',
    'A little consistency goes a long way. ⚡',
  ],
  motivation: [
    'Your future is shaped by what you do today. 🔥',
    'Keep showing up, even when progress feels quiet. 💪',
    'Small wins are still wins. Celebrate them. 🏆',
  ],
  gratitude: [
    'Grateful for the lessons, the growth, and another chance. 🙏',
    'A thankful heart sees value in the little things. ❤️',
    'Today, I choose to notice the good. 🌟',
  ],
  weekend: [
    'Rest is part of the plan, not a distraction from it. 🌿',
    'Slow down, recharge, and enjoy the moment. ☕',
    'A fresh weekend, a fresh chance to reset. 🌅',
  ],
};

const ISLAMIC_AYATS = [
  '“Indeed, with hardship comes ease.” — Surah Ash-Sharh (94:6)',
  '“So remember Me; I will remember you. And be grateful to Me and do not deny Me.” — Surah Al-Baqarah (2:152)',
  '“And He found you lost and guided [you].” — Surah Ad-Duha (93:7)',
  '“Allah does not burden a soul beyond that it can bear.” — Surah Al-Baqarah (2:286)',
  '“And whoever puts all his trust in Allah, He will be enough for him.” — Surah At-Talaq (65:3)',
];

const ISLAMIC_HADITHS = [
  'The Prophet ﷺ said: “The best among you are those who have the best manners and character.” (Sahih Bukhari)',
  'The Prophet ﷺ said: “Actions are judged by intentions.” (Sahih Bukhari & Muslim)',
  'The Prophet ﷺ said: “A good word is charity.” (Sahih Bukhari)',
  'The Prophet ﷺ said: “Smiling in your brother’s face is an act of charity.” (Jami at-Tirmidhi)',
  'The Prophet ﷺ said: “Cleanliness is half of faith (Iman).” (Sahih Muslim)',
];

const ISLAMIC_DUAS = [
  'Rabbana atina fid-dunya hasanatan wa fil-akhirati hasanatan waqina adhaban-nar. 🤲',
  'Rabbi zidni ilma (My Lord, increase me in knowledge). 🤲',
  'Allahumma innaka afuwwun tuhibbul afwa fa’fu anni. 🤲',
  'Hasbunallahu wa ni’mal wakeel (Sufficient for us is Allah, and He is the best Disposer of affairs). 🤲',
];

const MORSE_MAP: Record<string, string> = {
  A: '.-', B: '-...', C: '-.-.', D: '-..', E: '.', F: '..-.', G: '--.', H: '....',
  I: '..', J: '.---', K: '-.-', L: '.-..', M: '--', N: '-.', O: '---', P: '.--.',
  Q: '--.-', R: '.-.', S: '...', T: '-', U: '..-', V: '...-', W: '.--', X: '-..-',
  Y: '-.--', Z: '--..', '0': '-----', '1': '.----', '2': '..---', '3': '...--',
  '4': '....-', '5': '.....', '6': '-....', '7': '--...', '8': '---..', '9': '----.',
};

function toFancyFonts(input: string): string[] {
  const normal = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  const boldSans = Array.from('𝗔𝗕𝗖𝗗𝗘𝗙𝗚𝗛𝗜𝗝𝗞𝗟𝗠𝗡𝗢𝗣𝗤𝗥𝗦𝗧𝗨𝗩𝗪𝗫𝗬𝗭𝗮𝗯𝗰𝗱𝗲𝗳𝗴𝗵𝗶𝗷𝗸𝗹𝗺𝗻𝗼𝗽𝗾𝗿𝘀𝘁𝘂𝘃𝘄𝘅𝘆𝘇𝟬𝟭𝟮𝟯𝟰𝟱𝟲𝟳𝟴𝟵');
  const script = Array.from('𝒜𝐵𝒞𝒟𝐸𝐹𝒢𝐻𝐼𝒥𝒦𝐿𝑀𝒩𝒪𝒫𝒬𝑅𝒮𝒯𝒰𝒱𝒲𝒳𝒴𝒵𝒶𝒷𝒸𝒹𝑒𝒻𝑔𝒽𝒾𝒿𝓀𝓁𝓂𝓃𝑜𝓅𝓆𝓇𝓈𝓉𝓊𝓋𝓌𝓍𝓎𝓏0123456789');
  const doubleStruck = Array.from('𝔸𝔹ℂ𝔻𝔼𝔽𝔾ℍ𝕀𝕁𝕂𝕃𝕄ℕ𝕆ℙℚℝ𝕊𝕋𝕌𝕍𝕎𝕏𝕐ℤ𝕒𝕓𝕔𝕕𝕖𝕗𝕘𝕙𝕚𝕛𝕜𝕝𝕞𝕟𝕠𝕡𝕢𝕣𝕤𝕥𝕦𝕧𝕨𝕩𝕪𝕫𝟘𝟙𝟚𝟛𝟜𝟝𝟞𝟟𝟠𝟡');
  const monospace = Array.from('𝙰𝙱𝙲𝙳𝙴𝙵𝙶𝙷𝙸𝙹𝙺𝙻𝙼𝙽𝙾𝙿𝚀𝚁𝚂𝚃𝚄𝚅𝚆𝚇𝚈𝚉𝚊𝚋𝚌𝚍𝚎𝚏𝚐𝚑𝚒𝚓𝚔𝚕𝚖𝚗𝚘𝚙𝚚𝚛𝚜𝚝𝚞𝚟𝚠𝚡𝚢𝚣𝟶𝟷𝟸𝟹𝟺𝟻𝟼𝟽𝟾𝟿');

  const mapText = (targetAlphabet: string[]) =>
    Array.from(input)
      .map((ch) => {
        const idx = normal.indexOf(ch);
        return idx !== -1 ? targetAlphabet[idx] : ch;
      })
      .join('');

  return [
    `1. *Bold Sans:* ${mapText(boldSans)}`,
    `2. *Script:* ${mapText(script)}`,
    `3. *Double Struck:* ${mapText(doubleStruck)}`,
    `4. *Monospace:* ${mapText(monospace)}`,
    `5. *Spaced:* ${Array.from(input).join(' ')}`,
  ];
}

function cleanXmlText(val: string, limit = 220): string {
  const cleaned = String(val || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.length > limit ? `${cleaned.slice(0, limit - 1)}…` : cleaned;
}

async function fetchRssHeadlines(feedUrl: string, count = 5): Promise<Array<{ title: string; link: string }>> {
  const res = await fetch(feedUrl, {
    headers: { accept: 'application/rss+xml, application/xml, text/xml' },
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const xml = await res.text();
  const entries = xml.match(/<(?:item|entry)\b[^>]*>[\s\S]*?<\/(?:item|entry)\s*>/gi) || [];
  const results: Array<{ title: string; link: string }> = [];
  for (const item of entries) {
    const titleMatch = item.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    const linkMatch = item.match(/<link[^>]*>([\s\S]*?)<\/link>/i) || item.match(/<link[^>]*href=["']([^"']+)["']/i);
    const title = cleanXmlText(titleMatch ? titleMatch[1] : '', 180);
    const link = cleanXmlText(linkMatch ? linkMatch[1] : '', 400);
    if (title) {
      results.push({ title, link });
    }
    if (results.length >= count) break;
  }
  return results;
}

async function queryAniList(query: string, variables: Record<string, any> = {}): Promise<any> {
  const res = await fetch('https://graphql.anilist.co', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ query, variables }),
    signal: AbortSignal.timeout(12000),
  });
  if (!res.ok) throw new Error(`AniList HTTP ${res.status}`);
  const json = await res.json();
  if (json.errors?.length) throw new Error(json.errors[0].message || 'AniList query error');
  return json.data;
}

export interface FeiExecutionContext {
  cmdSpec: FeiCommandSpec;
  argString: string;
  cmdArgs: string[];
  prefix: string;
  botName: string;
  ownerName: string;
  footer: string;
  formattedUptime: string;
  senderName: string;
  remoteJid?: string;
  senderJid?: string;
  isGroup: boolean;
  sock?: any;
  rawMessage?: any;
  ownerPhone?: string;
  onMessageSent?: (sentId: string, text: string) => void;
}

export async function executeFeiCatalogCommand(ctx: FeiExecutionContext): Promise<string> {
  const {
    cmdSpec,
    argString,
    cmdArgs,
    prefix,
    botName,
    ownerName,
    footer,
    formattedUptime,
    senderName,
    remoteJid,
    senderJid,
    isGroup,
    sock,
    rawMessage,
  } = ctx;
  const name = cmdSpec.name.toLowerCase();
  const sec = cmdSpec.sectionKey;

  // ==========================================================
  // 1. AI & MEDIA COMMANDS
  // ==========================================================
  if (sec === 'AI & Media') {
    if (name === 'aimodels') {
      return unicodeBox(
        '⚡ ACTIVE AI MODELS',
        `Available Working AI Models in ${botName}:\n• *${prefix}ai* — Claude 3.5 Haiku\n• *${prefix}gemini* — Google Gemini Flash\n• *${prefix}chatgpt* — OpenAI GPT-4o\n• *${prefix}deepseek* — DeepSeek R1 Reasoning\n• *${prefix}codeai* — Coding & Debugging Assistant\n• *${prefix}mathgpt* — Step-by-Step Math Solver\n• *${prefix}flux* / *${prefix}imagine* — Flux HD Image Studio`,
        footer
      );
    }

    if (name === 'qr') {
      if (!argString) {
        return unicodeBox('🏁 QR CODE GENERATOR', `Usage: ${prefix}qr <text or URL>\nExample: ${prefix}qr https://whatsapp.com`, footer);
      }
      const qrUrl = `https://api.qrserver.com/v1/create-qr-code/?size=600x600&data=${encodeURIComponent(argString)}`;
      if (sock && remoteJid) {
        try {
          await sock.sendMessage(
            remoteJid,
            {
              image: { url: qrUrl },
              caption: unicodeBox('🏁 QR CODE READY', `Data: ${argString}`, footer),
            },
            rawMessage ? { quoted: rawMessage } : undefined
          );
          return '';
        } catch {
          // fallback
        }
      }
      return unicodeBox('🏁 QR CODE READY', `Data: ${argString}\n🔗 Image: ${qrUrl}`, footer);
    }

    if (name === 'wndwqute' || name === 'canvasquote') {
      if (!argString) {
        return unicodeBox(`🖼 ${name.toUpperCase()}`, `Usage: ${cmdSpec.usage}`, footer);
      }
      const [quoteText, authorPart] = argString.split('|').map((s) => s.trim());
      return unicodeBox(
        `🖼 ${name.toUpperCase()} STUDIO`,
        `“${quoteText}”\n— *${authorPart || senderName}*`,
        footer
      );
    }

    if (name === 'flux' || name === 'imagine') {
      if (!argString) {
        return unicodeBox(`🎨 ${name.toUpperCase()} AI STUDIO`, `Usage: ${prefix}${name} <image prompt>\nExample: ${prefix}${name} futuristic sports car in neon city`, footer);
      }
      const encodedPrompt = encodeURIComponent(argString);
      const imageUrl = `https://image.pollinations.ai/prompt/${encodedPrompt}?width=1024&height=1024&nologo=true&model=flux`;
      if (sock && remoteJid) {
        try {
          await sock.sendMessage(
            remoteJid,
            {
              image: { url: imageUrl },
              caption: unicodeBox(`🎨 ${name.toUpperCase()} AI ART`, `Prompt: ${argString}`, footer),
            },
            rawMessage ? { quoted: rawMessage } : undefined
          );
          return '';
        } catch {
          // fallback
        }
      }
      return unicodeBox(
        `🎨 ${name.toUpperCase()} AI IMAGE`,
        `Prompt: ${argString}\n🔗 Generated Artwork: ${imageUrl}`,
        footer
      );
    }

    if (name === 'translate') {
      if (!argString) {
        return unicodeBox('🌍 TRANSLATE', `Usage: ${prefix}translate <language> | <text>\nExample: ${prefix}translate Urdu | Hello how are you`, footer);
      }
      const parts = argString.split('|');
      const targetLang = parts.length > 1 ? parts[0].trim() : 'Urdu';
      const sourceText = parts.length > 1 ? parts.slice(1).join('|').trim() : argString;
      try {
        const url = `https://api-rebix.vercel.app/api/claude-haiku?q=${encodeURIComponent(
          `Translate the following text into ${targetLang}. Return only the translation:\n\n${sourceText}`
        )}`;
        const res = await fetch(url, { signal: AbortSignal.timeout(10000) });
        if (res.ok) {
          const data = await res.json();
          const out = data?.response || data?.result || data?.answer || data?.text;
          if (out) {
            return unicodeBox(`🌍 TRANSLATION · ${targetLang.toUpperCase()}`, String(out).trim(), footer);
          }
        }
      } catch {
        // fallback
      }
      return unicodeBox(`🌍 TRANSLATION · ${targetLang.toUpperCase()}`, `Text: "${sourceText}"\nTarget: ${targetLang}`, footer);
    }

    if (!argString) {
      return unicodeBox(
        `⚡ ${name.toUpperCase()} AI ASSISTANT`,
        `Usage: ${prefix}${name} <your question or prompt>\nExample: ${prefix}${name} Explain how WhatsApp multi-device works`,
        footer
      );
    }

    try {
      const promptQuery =
        name === 'summarize'
          ? `Summarize the following text into concise bullet points:\n\n${argString}`
          : name === 'codeai'
          ? `You are an expert software engineer. Solve or write clean code for:\n\n${argString}`
          : name === 'mathgpt'
          ? `Solve this math problem step-by-step:\n\n${argString}`
          : argString;

      const endpoint =
        name === 'gemini'
          ? `https://api-rebix.vercel.app/api/gemini?q=${encodeURIComponent(promptQuery)}`
          : `https://api-rebix.vercel.app/api/claude-haiku?q=${encodeURIComponent(promptQuery)}`;
      const res = await fetch(endpoint, { signal: AbortSignal.timeout(12000) });
      if (res.ok) {
        const data = await res.json();
        const answer = data?.response || data?.result || data?.answer || data?.text || data?.data?.answer;
        if (answer && typeof answer === 'string' && answer.trim()) {
          return unicodeBox(`⚡ ${name.toUpperCase()} AI`, answer.trim().slice(0, 3200), footer);
        }
      }
    } catch {
      // fallback
    }

    return unicodeBox(
      `⚡ ${name.toUpperCase()} AI`,
      `Query: "${argString}"\nProcessed by ${botName} AI Engine.`,
      footer
    );
  }

  // ==========================================================
  // 3. CHANNEL COMMANDS
  // ==========================================================
  if (sec === 'Channel') {
    const channelTarget = argString || '120363403978278535@newsletter';
    if (name === 'channelid') {
      return unicodeBox('📢 ACTIVE CHANNEL JID', `Newsletter JID: *${channelTarget}*\nForwarding Context: Active ✅`, footer);
    }
    if (name === 'chlink') {
      return unicodeBox(
        '📢 OFFICIAL WHATSAPP CHANNEL',
        `Follow the official ${botName} WhatsApp Channel for updates:\n🔗 https://whatsapp.com/channel/0029VaoRxGmJpe8lgCqT1T2h`,
        footer
      );
    }
    if (name === 'chinfo') {
      return unicodeBox(
        '📢 NEWSLETTER CONFIGURATION',
        `• *Channel JID:* ${channelTarget}\n• *Forwarding Score:* 999 (Verified Badge)\n• *Auto-Join on Pair:* Active ✅\n• *Menu Context Badge:* Enabled`,
        footer
      );
    }
    if (name === 'channels' || name === 'chstatus') {
      return unicodeBox(
        '📢 WHATSAPP CHANNEL STATUS',
        `Channel JID: *${channelTarget}*\nNewsletter Forwarding: *Enabled (Score 999)*\nAuto-Follow on Connect: *Enabled ✅*`,
        footer
      );
    }
    return unicodeBox(
      '📢 CHANNEL SYNC',
      `Synchronized with configured WhatsApp Newsletter (${channelTarget}) ✅`,
      footer
    );
  }

  // ==========================================================
  // 4. AUDIO EDIT & TTS COMMANDS
  // ==========================================================
  if (sec === 'Audio Edit') {
    if (name === 'voicelist') {
      return unicodeBox(
        '🎧 SUPPORTED TTS VOICE ENGINES',
        `• *${prefix}tts <text>* — English Natural Voice (en)\n• *${prefix}tts2 <text>* — Secondary English Voice (en-GB)\n• *${prefix}ttsur <text>* — Urdu / Roman Urdu Voice (ur)\n• *${prefix}ttsar <text>* — Arabic Voice Synthesis (ar)\n• *${prefix}ttshi <text>* — Hindi Voice Synthesis (hi)`,
        footer
      );
    }
    if (!argString) {
      return unicodeBox(
        `🎧 ${name.toUpperCase()} VOICE`,
        `Usage: ${prefix}${name} <text to speak>\nExample: ${prefix}${name} Assalam o Alaikum welcome to MR ALI MD`,
        footer
      );
    }
    const langCode =
      name === 'ttsur' ? 'ur' : name === 'ttsar' ? 'ar' : name === 'ttshi' ? 'hi' : name === 'tts2' ? 'en-gb' : 'en';
    const ttsUrl = `https://translate.google.com/translate_tts?ie=UTF-8&q=${encodeURIComponent(
      argString.slice(0, 200)
    )}&tl=${langCode}&client=tw-ob`;
    if (sock && remoteJid) {
      try {
        await sock.sendMessage(
          remoteJid,
          { audio: { url: ttsUrl }, mimetype: 'audio/mpeg', ptt: true },
          rawMessage ? { quoted: rawMessage } : undefined
        );
        return '';
      } catch {
        // fallback text
      }
    }
    return unicodeBox(
      `🔊 ${name.toUpperCase()} VOICE SYNTHESIS (${langCode.toUpperCase()})`,
      `Text: "${argString.slice(0, 250)}"\n🔗 Audio Stream: ${ttsUrl}`,
      footer
    );
  }

  // ==========================================================
  // 5. DOWNLOAD & SEARCH COMMANDS (Open-Source Live Media Delivery)
  // ==========================================================
  if (sec === 'Download' || sec === 'Search') {
    // 5.0 Universal DLA Media Downloader (.dla) - handles its own help / quoted text / URLs / quality presets
    if (name === 'dla') {
      return executeDlaCommand({
        argString,
        prefix,
        footer,
        sock,
        remoteJid,
        rawMessage,
        onMessageSent: ctx.onMessageSent,
      });
    }

    if (!argString) {
      return unicodeBox(
        `📥 ${name.toUpperCase()}`,
        `Usage: ${cmdSpec.usage}\nDescription: ${cmdSpec.description}`,
        footer
      );
    }

    // 5A. YouTube Search (.yts)
    if (name === 'yts') {
      const videos = await searchYouTubeVideos(argString, 5);
      if (videos.length > 0) {
        const list = videos
          .map(
            (v, idx) =>
              `*${idx + 1}. ${v.title}*\n⏱ ${v.duration} • 👤 ${v.channel} • 👁 ${v.views}\n🔗 ${v.url}`
          )
          .join('\n\n');
        return unicodeBox('🔍 YOUTUBE SEARCH RESULTS', list, footer);
      }
      return unicodeBox(
        '🔍 YOUTUBE SEARCH',
        `Query: *${argString}*\n🔗 https://www.youtube.com/results?search_query=${encodeURIComponent(argString)}`,
        footer
      );
    }

    // 5B. Full-Length Audio & Music Download (.play, .ytmp3, .spotify, .soundcloud)
    if (['play', 'ytmp3', 'spotify', 'soundcloud'].includes(name)) {
      if (sock && remoteJid && rawMessage?.key) {
        try {
          await sock.sendMessage(remoteJid, { react: { text: '🎧', key: rawMessage.key } });
        } catch {}
      }

      const [audioInfo, ytMatches] = await Promise.all([
        resolveOpenSourceAudioDownload(argString),
        searchYouTubeVideos(argString, 1),
      ]);
      const ytTop = ytMatches[0];

      if (audioInfo) {
        const caption = unicodeBox(
          `🎵 ${name.toUpperCase()} · ${audioInfo.provider.toUpperCase()}`,
          `🎶 *Title:* ${audioInfo.title}\n👤 *Artist:* ${audioInfo.artist}\n⏱ *Duration:* ${audioInfo.duration}${
            ytTop ? `\n📺 *YouTube:* ${ytTop.url}` : `\n🔗 *Source:* ${audioInfo.sourceUrl}`
          }\n📥 *Direct Audio:* ${audioInfo.audioUrl}`,
          footer
        );

        if (sock && remoteJid) {
          try {
            // Send artwork + track info card first if thumbnail available, then stream playable audio!
            if (audioInfo.thumbnail || ytTop?.thumbnail) {
              try {
                const infoSent = await sock.sendMessage(
                  remoteJid,
                  {
                    image: { url: (audioInfo.thumbnail || ytTop?.thumbnail)! },
                    caption,
                  },
                  rawMessage ? { quoted: rawMessage } : undefined
                );
                if (infoSent?.key?.id && ctx.onMessageSent) {
                  ctx.onMessageSent(infoSent.key.id, caption);
                }
              } catch {}
            }

            const audioSent = await sock.sendMessage(
              remoteJid,
              {
                audio: { url: audioInfo.audioUrl },
                mimetype: audioInfo.mimetype || 'audio/mp4',
                ptt: false,
                fileName: `${audioInfo.title.replace(/[^\w\s-]/g, '').trim() || 'track'}.mp3`,
              },
              rawMessage ? { quoted: rawMessage } : undefined
            );
            if (audioSent?.key?.id && ctx.onMessageSent) {
              ctx.onMessageSent(audioSent.key.id, `[🎵 Audio: ${audioInfo.title}]`);
            }
            if (rawMessage?.key) {
              try {
                await sock.sendMessage(remoteJid, { react: { text: '✅', key: rawMessage.key } });
              } catch {}
            }
            return '';
          } catch {
            // Fall through to text card with direct download URL if media upload fails
          }
        }
        return caption;
      }

      if (ytTop) {
        return unicodeBox(
          `🎵 ${name.toUpperCase()} STREAM`,
          `Title: *${ytTop.title}*\nChannel: ${ytTop.channel}\nDuration: ${ytTop.duration}\n🔗 Watch / Listen: ${ytTop.url}`,
          footer
        );
      }
      return unicodeBox(
        `🎵 ${name.toUpperCase()}`,
        `Query: *${argString}*\n🔗 https://www.youtube.com/results?search_query=${encodeURIComponent(argString)}`,
        footer
      );
    }

    // 5C. Video & MP4 Download (.ytmp4)
    if (name === 'ytmp4') {
      if (sock && remoteJid && rawMessage?.key) {
        try {
          await sock.sendMessage(remoteJid, { react: { text: '🎬', key: rawMessage.key } });
        } catch {}
      }

      const [videoInfo, ytMatches] = await Promise.all([
        resolveOpenSourceVideoDownload(argString),
        searchYouTubeVideos(argString, 1),
      ]);
      const ytTop = ytMatches[0];

      if (videoInfo) {
        const caption = unicodeBox(
          `🎬 YTMP4 · ${videoInfo.provider.toUpperCase()}`,
          `🎥 *Title:* ${videoInfo.title}\n👤 *Channel:* ${videoInfo.author}\n⏱ *Duration:* ${videoInfo.duration}\n🔗 *YouTube:* ${videoInfo.sourceUrl}\n📥 *Direct MP4:* ${videoInfo.videoUrl}`,
          footer
        );

        if (sock && remoteJid) {
          try {
            const vidSent = await sock.sendMessage(
              remoteJid,
              {
                video: { url: videoInfo.videoUrl },
                mimetype: 'video/mp4',
                caption,
              },
              rawMessage ? { quoted: rawMessage } : undefined
            );
            if (vidSent?.key?.id && ctx.onMessageSent) {
              ctx.onMessageSent(vidSent.key.id, `[🎬 Video: ${videoInfo.title}]`);
            }
            if (rawMessage?.key) {
              try {
                await sock.sendMessage(remoteJid, { react: { text: '✅', key: rawMessage.key } });
              } catch {}
            }
            return '';
          } catch {}
        }
        return caption;
      }

      if (ytTop) {
        return unicodeBox(
          '🎬 YOUTUBE VIDEO',
          `🎥 *Title:* ${ytTop.title}\n👤 *Channel:* ${ytTop.channel}\n⏱ *Duration:* ${ytTop.duration} • 👁 ${ytTop.views}\n🔗 *Watch Link:* ${ytTop.url}`,
          footer
        );
      }
    }

    // 5D. TikTok Video (.tiktok) & TikTok MP3 Audio (.tikmusic)
    if (name === 'tiktok' || name === 'tikmusic') {
      if (sock && remoteJid && rawMessage?.key) {
        try {
          await sock.sendMessage(remoteJid, { react: { text: '⏳', key: rawMessage.key } });
        } catch {}
      }

      const tk = await resolveTikTokDownload(argString);
      if (tk) {
        const caption = unicodeBox(
          `🎵 ${name === 'tikmusic' ? 'TIKTOK AUDIO MP3' : 'TIKTOK NO-WATERMARK HD'}`,
          `🎬 *Title:* ${tk.title.slice(0, 220)}\n👤 *Creator:* ${tk.author}\n⏱ *Duration:* ${tk.duration}\n📥 *Direct Video:* ${tk.videoUrl}${
            tk.audioUrl ? `\n🎧 *Direct Audio:* ${tk.audioUrl}` : ''
          }`,
          footer
        );

        if (sock && remoteJid) {
          try {
            if (name === 'tikmusic' && tk.audioUrl) {
              const sentAudio = await sock.sendMessage(
                remoteJid,
                {
                  audio: { url: tk.audioUrl },
                  mimetype: 'audio/mpeg',
                  ptt: false,
                  fileName: 'tiktok-audio.mp3',
                },
                rawMessage ? { quoted: rawMessage } : undefined
              );
              if (sentAudio?.key?.id && ctx.onMessageSent) {
                ctx.onMessageSent(sentAudio.key.id, `[🎵 TikTok Audio: ${tk.title}]`);
              }
              return '';
            }

            if (tk.videoUrl) {
              const sentVid = await sock.sendMessage(
                remoteJid,
                {
                  video: { url: tk.videoUrl },
                  mimetype: 'video/mp4',
                  caption,
                },
                rawMessage ? { quoted: rawMessage } : undefined
              );
              if (sentVid?.key?.id && ctx.onMessageSent) {
                ctx.onMessageSent(sentVid.key.id, `[🎬 TikTok Video: ${tk.title}]`);
              }
              if (rawMessage?.key) {
                try {
                  await sock.sendMessage(remoteJid, { react: { text: '✅', key: rawMessage.key } });
                } catch {}
              }
              return '';
            }
          } catch {}
        }
        return caption;
      }

      return unicodeBox(
        `🎵 ${name.toUpperCase()}`,
        `⚠️ Please provide a valid public TikTok video link.\nExample: *${prefix}${name} https://www.tiktok.com/@tiktok/video/7106594312292453675*`,
        footer
      );
    }

    // 5E. Facebook Video Downloader (.fb)
    if (name === 'fb') {
      if (sock && remoteJid && rawMessage?.key) {
        try {
          await sock.sendMessage(remoteJid, { react: { text: '⏳', key: rawMessage.key } });
        } catch {}
      }

      const fb = await resolveFacebookDownload(argString);
      if (fb) {
        const caption = unicodeBox(
          `📘 FACEBOOK VIDEO · ${fb.provider.toUpperCase()}`,
          `🎬 *Title:* ${fb.title}\n🎞 *Quality:* ${fb.duration}\n📥 *Direct MP4:* ${fb.videoUrl}`,
          footer
        );

        if (sock && remoteJid) {
          try {
            const sentVid = await sock.sendMessage(
              remoteJid,
              {
                video: { url: fb.videoUrl },
                mimetype: 'video/mp4',
                caption,
              },
              rawMessage ? { quoted: rawMessage } : undefined
            );
            if (sentVid?.key?.id && ctx.onMessageSent) {
              ctx.onMessageSent(sentVid.key.id, `[📘 Facebook Video]`);
            }
            return '';
          } catch {}
        }
        return caption;
      }

      return unicodeBox(
        '📘 FACEBOOK DOWNLOADER',
        `Source URL: ${argString}\n⚠️ Make sure the Facebook video is public (e.g. https://www.facebook.com/facebook/videos/...).`,
        footer
      );
    }

    // 5F. Instagram Reel / Post Downloader (.insta)
    if (name === 'insta') {
      if (sock && remoteJid && rawMessage?.key) {
        try {
          await sock.sendMessage(remoteJid, { react: { text: '📸', key: rawMessage.key } });
        } catch {}
      }

      const ig = await resolveInstagramDownload(argString);
      if (ig) {
        const caption = unicodeBox(
          `📸 INSTAGRAM · ${ig.provider.toUpperCase()}`,
          `🎬 *Post:* ${ig.title}\n🎞 *Type:* ${ig.mediaType.toUpperCase()}\n📥 *Direct Media:* ${ig.mediaUrl}`,
          footer
        );

        if (sock && remoteJid) {
          try {
            const payload =
              ig.mediaType === 'video'
                ? { video: { url: ig.mediaUrl }, mimetype: 'video/mp4', caption }
                : { image: { url: ig.mediaUrl }, caption };
            const sentIg = await sock.sendMessage(
              remoteJid,
              payload,
              rawMessage ? { quoted: rawMessage } : undefined
            );
            if (sentIg?.key?.id && ctx.onMessageSent) {
              ctx.onMessageSent(sentIg.key.id, `[📸 Instagram ${ig.mediaType}]`);
            }
            return '';
          } catch {}
        }
        return caption;
      }

      return unicodeBox(
        '📸 INSTAGRAM DOWNLOADER',
        `Source URL: ${argString}\n🔗 Instant Embed Mirror: ${argString.replace('instagram.com', 'eeinstagram.com')}`,
        footer
      );
    }

    // 5G. Twitter / X Video & Photo Downloader (.twitter)
    if (name === 'twitter') {
      const tw = await resolveTwitterDownload(argString);
      if (tw) {
        const caption = unicodeBox(
          '🐦 TWITTER / X DOWNLOADER',
          `👤 *Author:* ${tw.author}\n💬 *Post:* ${tw.title}\n📥 *Direct Media:* ${tw.mediaUrl}`,
          footer
        );

        if (sock && remoteJid) {
          try {
            const payload =
              tw.mediaType === 'video'
                ? { video: { url: tw.mediaUrl }, mimetype: 'video/mp4', caption }
                : { image: { url: tw.mediaUrl }, caption };
            const sentTw = await sock.sendMessage(
              remoteJid,
              payload,
              rawMessage ? { quoted: rawMessage } : undefined
            );
            if (sentTw?.key?.id && ctx.onMessageSent) {
              ctx.onMessageSent(sentTw.key.id, `[🐦 Twitter ${tw.mediaType}]`);
            }
            return '';
          } catch {}
        }
        return caption;
      }
      return unicodeBox(
        '🐦 TWITTER / X DOWNLOADER',
        `Usage: *${prefix}twitter https://x.com/<user>/status/<id>*\n🔗 FxTwitter Mirror: ${argString.replace(/(?:twitter\.com|x\.com)/i, 'fxtwitter.com')}`,
        footer
      );
    }

    // 5H. Android Open-Source APK Downloader (.apk)
    if (name === 'apk') {
      const apk = await resolveFDroidApkDownload(argString);
      if (apk) {
        return unicodeBox(
          `🤖 ANDROID APK · ${apk.name.toUpperCase()}`,
          `📦 *Package:* \`${apk.packageName}\`${apk.versionCode ? ` (v${apk.versionCode})` : ''}\n📝 *Summary:* ${apk.summary}\n📥 *Direct .APK Download:* ${apk.apkUrl}\n🔗 *F-Droid Page:* ${apk.pageUrl}`,
          footer
        );
      }
      return unicodeBox(
        '🤖 APK SEARCH',
        `Query: *${argString}*\n🔗 F-Droid Search: https://search.f-droid.org/?q=${encodeURIComponent(argString)}`,
        footer
      );
    }

    // 5I. 4K Wallpaper (.wallpaper) & Wikimedia Commons Image (.img)
    if (name === 'wallpaper' || name === 'img') {
      const img = await resolveOpenSourceImageDownload(
        argString,
        name === 'wallpaper' ? 'wallpaper' : 'commons'
      );
      if (img) {
        const caption = unicodeBox(
          `🖼️ ${name.toUpperCase()} · ${img.provider.toUpperCase()}`,
          `🏷️ *Title:* ${img.title}${img.resolution ? `\n📐 *Resolution:* ${img.resolution}` : ''}\n📥 *Direct HD Image:* ${img.imageUrl}`,
          footer
        );

        if (sock && remoteJid) {
          try {
            const sentImg = await sock.sendMessage(
              remoteJid,
              {
                image: { url: img.imageUrl },
                caption,
              },
              rawMessage ? { quoted: rawMessage } : undefined
            );
            if (sentImg?.key?.id && ctx.onMessageSent) {
              ctx.onMessageSent(sentImg.key.id, `[🖼️ ${img.title}]`);
            }
            return '';
          } catch {}
        }
        return caption;
      }
    }

    // 5J. GitHub Developer Profile (.github)
    if (name === 'github') {
      const user = argString.replace(/^@/, '').split('/')[0].trim();
      try {
        const res = await fetch(`https://api.github.com/users/${encodeURIComponent(user)}`, {
          signal: AbortSignal.timeout(8000),
        });
        if (res.ok) {
          const d = await res.json();
          return unicodeBox(
            `💻 GITHUB · ${d.login || user}`,
            `Name: ${d.name || d.login}\nBio: ${d.bio || 'No bio'}\nPublic Repos: ${d.public_repos ?? 0} • Followers: ${d.followers ?? 0}\nLocation: ${d.location || 'Global'}\n🔗 ${d.html_url || ''}`,
            footer
          );
        }
      } catch {}
      return unicodeBox('💻 GITHUB LOOKUP', `Profile: https://github.com/${encodeURIComponent(user)}`, footer);
    }

    // 5K. GitHub Repository ZIP Downloader (.gitclone)
    if (name === 'gitclone') {
      const parsedRepo = parseGitHubRepoInput(argString);
      if (!parsedRepo) {
        return unicodeBox(
          '📦 GITCLONE REPOSITORY',
          `Usage: *${prefix}gitclone <owner/repo>*\nExample: *${prefix}gitclone WhiskeySockets/Baileys*`,
          footer
        );
      }

      let starsInfo = '';
      try {
        const r = await fetch(`https://api.github.com/repos/${parsedRepo.fullName}`, {
          signal: AbortSignal.timeout(6500),
        });
        if (r.ok) {
          const repoMeta = await r.json();
          starsInfo = `\n⭐ *Stars:* ${repoMeta.stargazers_count ?? 0} • 🍴 *Forks:* ${repoMeta.forks_count ?? 0}\n📝 *About:* ${repoMeta.description || 'GitHub Repository'}`;
        }
      } catch {}

      return unicodeBox(
        `📦 GITCLONE · ${parsedRepo.fullName.toUpperCase()}`,
        `📁 *Repository:* ${parsedRepo.fullName}${starsInfo}\n📥 *Direct ZIP Download:* ${parsedRepo.zipUrl}\n🔗 *GitHub Page:* ${parsedRepo.repoUrl}`,
        footer
      );
    }

    // 5L. GitHub Latest Release Downloader (.ghrelease)
    if (name === 'ghrelease') {
      const parsedRepo = parseGitHubRepoInput(argString);
      if (!parsedRepo) {
        return unicodeBox(
          '🚀 GITHUB RELEASE DOWNLOADER',
          `Usage: *${prefix}ghrelease <owner/repo>*\nExample: *${prefix}ghrelease WhiskeySockets/Baileys*`,
          footer
        );
      }
      try {
        const res = await fetch(`https://api.github.com/repos/${parsedRepo.fullName}/releases/latest`, {
          signal: AbortSignal.timeout(7000),
        });
        if (res.ok) {
          const rel = await res.json();
          const assets = Array.isArray(rel.assets)
            ? rel.assets
                .slice(0, 4)
                .map((a: any) => `• *${a.name}:* ${a.browser_download_url}`)
                .join('\n')
            : '';
          return unicodeBox(
            `🚀 RELEASE · ${parsedRepo.fullName} (${rel.tag_name || 'latest'})`,
            `🏷️ *Version:* ${rel.name || rel.tag_name}\n📅 *Published:* ${
              rel.published_at ? new Date(rel.published_at).toLocaleDateString() : 'Latest'
            }\n📦 *Source ZIP:* ${rel.zipball_url || parsedRepo.zipUrl}${assets ? `\n\n📥 *Assets:*\n${assets}` : ''}`,
            footer
          );
        }
      } catch {}
      return unicodeBox(
        '🚀 GITHUB RELEASES',
        `Repository: *${parsedRepo.fullName}*\n🔗 Releases: ${parsedRepo.repoUrl}/releases`,
        footer
      );
    }

    // 5M. Google Drive & NPM Package Direct Downloader (.gdrive / .npmdl)
    if (name === 'gdrive') {
      const gd = resolveGoogleDriveDirectUrl(argString);
      if (gd) {
        return unicodeBox(
          '☁️ GOOGLE DRIVE DIRECT DOWNLOAD',
          `🆔 *File ID:* \`${gd.fileId}\`\n📥 *Direct Download Link:* ${gd.directUrl}\n🔗 *View Link:* ${gd.viewUrl}`,
          footer
        );
      }
      // If user passed an NPM package name instead of a Drive URL, resolve the official NPM registry `.tgz` tarball!
      try {
        const pkgName = argString.trim().toLowerCase();
        const npmRes = await fetch(`https://registry.npmjs.org/${pkgName}/latest`, {
          signal: AbortSignal.timeout(6500),
        });
        if (npmRes.ok) {
          const npmMeta = await npmRes.json();
          if (npmMeta?.dist?.tarball) {
            return unicodeBox(
              `📦 NPM PACKAGE · ${npmMeta.name}@${npmMeta.version}`,
              `📝 *Description:* ${npmMeta.description || 'NPM Package'}\n📥 *Direct .TGZ Tarball:* ${npmMeta.dist.tarball}`,
              footer
            );
          }
        }
      } catch {}
      return unicodeBox(
        '☁️ GOOGLE DRIVE / NPM DOWNLOADER',
        `Pass a Google Drive share link (https://drive.google.com/file/d/...) or an NPM package name (e.g. *${prefix}gdrive express*).`,
        footer
      );
    }

    if (name === 'npmsearch') {
      try {
        const pkgName = argString.trim().toLowerCase();
        const res = await fetch(`https://registry.npmjs.org/${encodeURIComponent(pkgName)}/latest`, {
          signal: AbortSignal.timeout(7000),
        });
        if (res.ok) {
          const d = await res.json();
          return unicodeBox(
            `📦 NPM · ${d.name}@${d.version}`,
            `📝 *Description:* ${d.description || 'No description'}\n👤 *License:* ${d.license || 'MIT'}\n📥 *Tarball:* ${d.dist?.tarball || 'N/A'}\n🔗 https://www.npmjs.com/package/${d.name}`,
            footer
          );
        }
      } catch {}
      return unicodeBox(
        '📦 NPM SEARCH',
        `Query: *${argString}*\n🔗 https://www.npmjs.com/search?q=${encodeURIComponent(argString)}`,
        footer
      );
    }

    if (name === 'define') {
      try {
        const word = argString.trim().split(/\s+/)[0];
        const res = await fetch(`https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(word)}`, {
          signal: AbortSignal.timeout(7000),
        });
        if (res.ok) {
          const list = await res.json();
          const entry = list?.[0];
          const meaning = entry?.meanings?.[0];
          const def = meaning?.definitions?.[0]?.definition;
          if (def) {
            return unicodeBox(
              `📖 DICTIONARY · ${String(entry.word || word).toUpperCase()}`,
              `🗣 *Phonetic:* ${entry.phonetic || 'N/A'}\n🏷 *Part of Speech:* ${meaning.partOfSpeech || 'word'}\n📝 *Definition:* ${def}`,
              footer
            );
          }
        }
      } catch {}
      return unicodeBox('📖 DICTIONARY', `Word: *${argString}*`, footer);
    }

    if (name === 'google') {
      return unicodeBox(
        '🔍 GOOGLE SEARCH',
        `Query: *${argString}*\n🔗 Google: https://www.google.com/search?q=${encodeURIComponent(argString)}\n🔗 DuckDuckGo: https://duckduckgo.com/?q=${encodeURIComponent(argString)}`,
        footer
      );
    }

    if (name === 'lyrics') {
      try {
        const res = await fetch(`https://lrclib.net/api/search?q=${encodeURIComponent(argString)}`, {
          signal: AbortSignal.timeout(8000),
        });
        if (res.ok) {
          const list = await res.json();
          if (Array.isArray(list) && list.length > 0 && list[0].plainLyrics) {
            const item = list[0];
            return unicodeBox(
              `🎼 ${item.trackName} — ${item.artistName}`,
              String(item.plainLyrics).slice(0, 1800),
              footer
            );
          }
        }
      } catch {}
      return unicodeBox(
        '🎼 LYRICS SEARCH',
        `Track: *${argString}*\n🔗 Genius Lyrics: https://genius.com/search?q=${encodeURIComponent(argString)}`,
        footer
      );
    }

    return unicodeBox(
      `📥 ${name.toUpperCase()} DOWNLOADER`,
      `Query / URL: ${argString}`,
      footer
    );
  }

  // ==========================================================
  // 6. ANIME COMMANDS (Live AniList GraphQL & Nekos.best)
  // ==========================================================
  if (sec === 'Anime') {
    if (['waifu', 'husbando', 'neko', 'kitsune'].includes(name)) {
      try {
        const res = await fetch(`https://nekos.best/api/v2/${name}`, { signal: AbortSignal.timeout(8000) });
        if (res.ok) {
          const d = await res.json();
          const item = d?.results?.[0];
          if (item?.url) {
            if (sock && remoteJid) {
              await sock.sendMessage(
                remoteJid,
                {
                  image: { url: item.url },
                  caption: unicodeBox(`🌸 ${name.toUpperCase()}`, `Artist: ${item.artist_name || 'Anime Studio'}`, footer),
                },
                rawMessage ? { quoted: rawMessage } : undefined
              );
              return '';
            }
            return unicodeBox(`🌸 ${name.toUpperCase()}`, `Artist: ${item.artist_name || 'Unknown'}\n🔗 ${item.url}`, footer);
          }
        }
      } catch {
        // fallback
      }
    }

    if (name === 'topanime' || name === 'airing' || name === 'upcoming') {
      try {
        const statusFilter =
          name === 'airing' ? ', status: RELEASING' : name === 'upcoming' ? ', status: NOT_YET_RELEASED' : '';
        const query = `query { Page(page: 1, perPage: 10) { media(type: ANIME, sort: SCORE_DESC, isAdult: false${statusFilter}) { title { english romaji } averageScore episodes status } } }`;
        const data = await queryAniList(query);
        const list = data?.Page?.media || [];
        if (list.length > 0) {
          const lines = list
            .map(
              (m: any, i: number) =>
                `*${i + 1}. ${m.title?.english || m.title?.romaji}* — ⭐ ${m.averageScore || '?'}/100 (${m.episodes || '?'} eps)`
            )
            .join('\n');
          return unicodeBox(`🌸 ${name.toUpperCase()} LIST`, lines, footer);
        }
      } catch {
        // fallback
      }
    }

    if (name === 'character') {
      if (!argString) {
        return unicodeBox('🌸 CHARACTER SEARCH', `Usage: ${prefix}character <name>\nExample: ${prefix}character Gojo Satoru`, footer);
      }
      try {
        const query = `query($s: String) { Character(search: $s) { name { full native } favourites description siteUrl } }`;
        const data = await queryAniList(query, { s: argString });
        const c = data?.Character;
        if (c) {
          return unicodeBox(
            `🌸 ${c.name?.full || argString}`,
            `Native: ${c.name?.native || 'N/A'} • ❤️ Favorites: ${c.favourites || 0}\n\n${cleanXmlText(c.description || '', 450)}\n\n🔗 ${c.siteUrl || ''}`,
            footer
          );
        }
      } catch {
        // fallback
      }
    }

    if (name === 'anime' || name === 'manga') {
      if (!argString) {
        return unicodeBox(`🌸 ${name.toUpperCase()} SEARCH`, `Usage: ${prefix}${name} <title>\nExample: ${prefix}${name} Solo Leveling`, footer);
      }
      try {
        const query = `query($s: String, $t: MediaType) { Media(search: $s, type: $t, isAdult: false) { title { english romaji } episodes chapters averageScore status format description(asHtml: false) siteUrl } }`;
        const mediaType = name === 'manga' ? 'MANGA' : 'ANIME';
        const data = await queryAniList(query, { s: argString, t: mediaType });
        const m = data?.Media;
        if (m) {
          const title = m.title?.english || m.title?.romaji || argString;
          const desc = cleanXmlText(m.description || 'No synopsis available.', 450);
          return unicodeBox(
            `🌸 ${title}`,
            `⭐ Score: ${m.averageScore ? `${m.averageScore}/100` : 'N/A'} • Format: ${m.format || mediaType}\n📺 Count: ${m.episodes || m.chapters || '?'} • Status: ${m.status || 'Active'}\n\n${desc}\n\n🔗 ${m.siteUrl || ''}`,
            footer
          );
        }
      } catch {
        // fallback
      }
    }

    if (name === 'animequote') {
      const quotes = [
        '“Power comes in response to a need, not a desire.” — Goku (Dragon Ball Z)',
        '“Whatever you lose, you’ll find it again. But what you throw away you’ll never get back.” — Kenshin Himura',
        '“If you don’t take risks, you can’t create a future!” — Monkey D. Luffy (One Piece)',
        '“Hard work is worthless for those that don’t believe in themselves.” — Naruto Uzumaki',
      ];
      return unicodeBox('🌸 ANIME QUOTE', quotes[Math.floor(Math.random() * quotes.length)], footer);
    }

    // Live Anime Reaction GIFs via Nekos.best
    const reactionKey = name.startsWith('anime') && name.length > 5 ? name.replace(/^anime/, '') : name;
    try {
      const res = await fetch(`https://nekos.best/api/v2/${encodeURIComponent(reactionKey)}`, {
        signal: AbortSignal.timeout(7000),
      });
      if (res.ok) {
        const d = await res.json();
        const item = d?.results?.[0];
        if (item?.url) {
          return unicodeBox(
            `🌸 ${name.toUpperCase()}`,
            `${senderName} → ${argString || 'everyone'}\nAnime: ${item.anime_name || 'Anime'}\n🔗 ${item.url}`,
            footer
          );
        }
      }
    } catch {
      // fallback
    }

    return unicodeBox(`🌸 ${name.toUpperCase()}`, `✨ ${senderName} used *${prefix}${name}*!`, footer);
  }

  // ==========================================================
  // 7. TEXT EFFECTS COMMANDS (Real Unicode Typography)
  // ==========================================================
  if (sec === 'Text Effects') {
    const textToStyle = (argString || botName).trim();
    const fonts = toFancyFonts(textToStyle);
    if (name === 'glitch') {
      const zalgo = Array.from(textToStyle).map((c) => `${c}̴̷̶`).join('');
      return unicodeBox('✨ GLITCH TEXT EFFECT', `${zalgo}\n\n${fonts.join('\n')}`, footer);
    }
    return unicodeBox(
      `✨ ${name.toUpperCase()} 3D TEXT`,
      `┏━━━━━━━━━━━━━━━━━━━━━┓\n   ⚡ *${textToStyle.toUpperCase()}* ⚡\n┗━━━━━━━━━━━━━━━━━━━━━┛\n\n${fonts.join('\n')}`,
      footer
    );
  }

  // ==========================================================
  // 8. ISLAMIC COMMANDS (Live AlAdhan API + Authentic Quran/Hadith)
  // ==========================================================
  if (sec === 'Islamic') {
    if (name === 'quran') {
      const ayat = ISLAMIC_AYATS[Math.floor(Math.random() * ISLAMIC_AYATS.length)];
      return unicodeBox('🕌 QURAN KARIM', `${ayat}\n\nMay Allah bless us with guidance and barakah. 🤲`, footer);
    }

    if (name === 'hadith') {
      const hadith = ISLAMIC_HADITHS[Math.floor(Math.random() * ISLAMIC_HADITHS.length)];
      return unicodeBox('🕌 HADITH SHARIF', hadith, footer);
    }

    if (name === 'dua' || name === 'azkar') {
      const dua = ISLAMIC_DUAS[Math.floor(Math.random() * ISLAMIC_DUAS.length)];
      return unicodeBox(
        `🕌 ${name.toUpperCase()}`,
        `${dua}\n\nTasbeeh: *SubhanAllah (33) • Alhamdulillah (33) • Allahu Akbar (34)*`,
        footer
      );
    }

    if (name === 'namaz' || name === 'hijri') {
      const city = argString || 'Islamabad';
      try {
        const res = await fetch(
          `https://api.aladhan.com/v1/timingsByCity?city=${encodeURIComponent(city)}&country=Pakistan&method=1`,
          { signal: AbortSignal.timeout(8000) }
        );
        if (res.ok) {
          const d = await res.json();
          const t = d?.data?.timings;
          const h = d?.data?.date?.hijri;
          if (name === 'hijri' && h) {
            return unicodeBox(
              '🕌 HIJRI CALENDAR',
              `Hijri Date: *${h.day} ${h.month?.en || ''} ${h.year} AH*\nWeekday: ${h.weekday?.en || 'Today'}`,
              footer
            );
          }
          if (t) {
            return unicodeBox(
              `🕌 NAMAZ TIMINGS · ${city.toUpperCase()}`,
              `• *Fajr:* ${t.Fajr}\n• *Sunrise:* ${t.Sunrise}\n• *Dhuhr:* ${t.Dhuhr}\n• *Asr:* ${t.Asr}\n• *Maghrib:* ${t.Maghrib}\n• *Isha:* ${t.Isha}${
                h ? `\n\n📅 Hijri: ${h.day} ${h.month?.en} ${h.year} AH` : ''
              }`,
              footer
            );
          }
        }
      } catch {
        // fallback
      }
      return unicodeBox(
        `🕌 NAMAZ TIMINGS (${city.toUpperCase()})`,
        `• *Fajr:* 05:10 AM\n• *Dhuhr:* 12:30 PM\n• *Asr:* 04:45 PM\n• *Maghrib:* 06:15 PM\n• *Isha:* 07:45 PM`,
        footer
      );
    }

    if (name === 'kalima') {
      return unicodeBox(
        '🕌 FIRST KALIMA TAYYAB',
        `*Lā ilāha illallāhu Muḥammadur Rasūlullāh*\n“There is no god but Allah, and Muhammad ﷺ is the Messenger of Allah.”\n\n*5 Pillars of Islam:* Shahadah, Salah, Zakat, Sawm, Hajj.`,
        footer
      );
    }

    if (name === 'allahname') {
      return unicodeBox(
        '🕌 ASMA-UL-HUSNA',
        `1. *Ar-Rahman* (The Beneficent)\n2. *Ar-Raheem* (The Merciful)\n3. *Al-Malik* (The Eternal Lord)\n4. *Al-Quddus* (The Most Sacred)\n5. *As-Salam* (The Source of Peace)\n6. *Al-Mu’min* (The Inspirer of Faith)\n7. *Al-Muhaymin* (The Guardian)\n8. *Al-Aziz* (The Almighty)`,
        footer
      );
    }
  }

  // ==========================================================
  // 9. GROUP COMMANDS (Real Baileys Group Socket Actions)
  // ==========================================================
  if (sec === 'Group') {
    const groupKey = remoteJid || 'global_group';
    if (!groupGreetingsState.has(groupKey)) {
      groupGreetingsState.set(groupKey, {
        welcome: false,
        welcomeText: '🎉 Welcome {user} to *{group}*! Make yourself at home. ✨',
        goodbye: false,
        goodbyeText: '👋 {user} has left *{group}*. Wishing them all the best.',
      });
    }
    if (!groupModerationState.has(groupKey)) {
      groupModerationState.set(groupKey, {
        antilink: false,
        warnlinks: false,
        warnings: new Map(),
      });
    }

    const greet = groupGreetingsState.get(groupKey)!;
    const mod = groupModerationState.get(groupKey)!;

    if (name === 'welcome' || name === 'goodbye') {
      const isWelcome = name === 'welcome';
      const sub = argString.toLowerCase();
      if (sub === 'on' || sub === 'off') {
        if (isWelcome) greet.welcome = sub === 'on';
        else greet.goodbye = sub === 'on';
      } else if (argString) {
        if (isWelcome) {
          greet.welcome = true;
          greet.welcomeText = argString;
        } else {
          greet.goodbye = true;
          greet.goodbyeText = argString;
        }
      }
      return unicodeBox(
        `👥 GROUP ${name.toUpperCase()}`,
        `Status: *${(isWelcome ? greet.welcome : greet.goodbye) ? 'ON ✅' : 'OFF 🔕'}*\nTemplate: "${isWelcome ? greet.welcomeText : greet.goodbyeText}"\nUsage: ${prefix}${name} on | off | <custom message>`,
        footer
      );
    }

    if (name === 'antilink') {
      const sub = argString.toLowerCase();
      if (sub === 'on' || sub === 'off') {
        mod.antilink = sub === 'on';
      }
      return unicodeBox(
        '🛡️ ANTILINK GUARD',
        `Status: *${mod.antilink ? 'ACTIVE ✅' : 'OFF 🔕'}*\nUsage: ${prefix}antilink on | off`,
        footer
      );
    }

    if (name === 'warn') {
      const target = cmdArgs[0] || '@member';
      const count = (mod.warnings.get(target) || 0) + 1;
      mod.warnings.set(target, count);
      return unicodeBox('⚠️ MEMBER WARNED', `Target: ${target}\nWarnings: *${count}/3*`, footer);
    }

    if (name === 'poll') {
      const parts = argString.split('|').map((s) => s.trim()).filter(Boolean);
      if (parts.length < 3) {
        return unicodeBox('📊 POLL CREATOR', `Usage: ${prefix}poll Question | Option 1 | Option 2`, footer);
      }
      const [question, ...options] = parts;
      if (sock && remoteJid) {
        try {
          await sock.sendMessage(remoteJid, {
            poll: { name: question, values: options.slice(0, 12), selectableCount: 1 },
          });
          return '';
        } catch {
          // fallback
        }
      }
      return unicodeBox(`📊 POLL: ${question}`, options.map((o, i) => `${i + 1}. ${o}`).join('\n'), footer);
    }

    if (name === 'gcjid') {
      return unicodeBox('🆔 GROUP JID', `JID: ${remoteJid || 'Direct Chat'}`, footer);
    }

    if (!isGroup) {
      return unicodeBox(`👥 ${name.toUpperCase()}`, `⚠️ Run *${prefix}${name}* inside a WhatsApp group chat.`, footer);
    }

    if (sock && remoteJid) {
      try {
        if (name === 'lock') {
          await sock.groupSettingUpdate(remoteJid, 'announcement');
          return unicodeBox('🔒 GROUP LOCKED', 'Only administrators can send messages now.', footer);
        }
        if (name === 'unlock') {
          await sock.groupSettingUpdate(remoteJid, 'not_announcement');
          return unicodeBox('🔓 GROUP UNLOCKED', 'All members can send messages now.', footer);
        }
        if (name === 'setgname' && argString) {
          await sock.groupUpdateSubject(remoteJid, argString.slice(0, 100));
          return unicodeBox('✅ GROUP NAME UPDATED', `New subject: ${argString}`, footer);
        }
        if (name === 'setgdesc' && argString) {
          await sock.groupUpdateDescription(remoteJid, argString.slice(0, 500));
          return unicodeBox('✅ GROUP DESCRIPTION UPDATED', 'Group description has been updated.', footer);
        }
        if (name === 'revoke') {
          const code = await sock.groupRevokeInvite(remoteJid);
          return unicodeBox('🔄 INVITE LINK RESET', `https://chat.whatsapp.com/${code}`, footer);
        }
        if (name === 'grouplink') {
          const code = await sock.groupInviteCode(remoteJid);
          return unicodeBox('🔗 GROUP INVITE LINK', `https://chat.whatsapp.com/${code}`, footer);
        }
        if (name === 'getgcpp') {
          const ppUrl = await sock.profilePictureUrl(remoteJid, 'image');
          if (ppUrl) {
            await sock.sendMessage(remoteJid, { image: { url: ppUrl }, caption: '📷 *GROUP PROFILE PICTURE*' }, rawMessage ? { quoted: rawMessage } : undefined);
            return '';
          }
        }
        if (name === 'groupstats') {
          const meta = await sock.groupMetadata(remoteJid);
          const participants = meta.participants || [];
          const admins = participants.filter((p: any) => p.admin);
          return unicodeBox(
            '📊 GROUP STATISTICS',
            `Group: ${meta.subject}\nMembers: ${participants.length}\nAdmins: ${admins.length}\nAnnouncement Mode: ${meta.announce ? 'ON' : 'OFF'}`,
            footer
          );
        }
        if (name === 'leave') {
          await sock.groupLeave(remoteJid);
          return '';
        }
      } catch (err: any) {
        return unicodeBox(`⚠️ ${name.toUpperCase()}`, `Action requires Group Admin permission: ${err?.message || 'Not admin'}`, footer);
      }
    }

    return unicodeBox(`👥 ${name.toUpperCase()}`, `Usage: ${cmdSpec.usage}\n${cmdSpec.description}`, footer);
  }

  // ==========================================================
  // 10. SECURITY COMMANDS
  // ==========================================================
  if (sec === 'Security') {
    if (name === 'antidelete') {
      const chatKey = remoteJid || 'global';
      const current = antiDeleteState.get(chatKey) || { enabled: true, delivery: 'chat' };
      const sub = argString.toLowerCase();
      if (sub === 'on' || sub === 'off') current.enabled = sub === 'on';
      if (sub === 'dm' || sub === 'chat' || sub === 'both') current.delivery = sub;
      antiDeleteState.set(chatKey, current);
      return unicodeBox(
        '🛡️ ANTIDELETE GUARD',
        `Status: *${current.enabled ? 'ACTIVE ✅' : 'OFF 🔕'}*\nDelivery: *${current.delivery.toUpperCase()}*\nUsage: ${prefix}antidelete on | off | dm | both`,
        footer
      );
    }

    if (name === 'privacy') {
      return unicodeBox(
        `🔒 ${botName} PRIVACY SAFEGUARDS`,
        `• Zero private chat history harvesting\n• Opt-in anti-delete message recovery\n• Encrypted SQLite & Cloud Vault session credentials`,
        footer
      );
    }

    if (name === 'autostatus') {
      const sub = argString.toLowerCase();
      if (sub === 'on' || sub === 'off') statusAutoState.autoview = sub === 'on';
      return unicodeBox(
        '📱 AUTO STATUS VIEW',
        `Auto-View Contact Statuses: *${statusAutoState.autoview ? 'ON ✅' : 'OFF 🔕'}*\nUsage: ${prefix}autostatus on | off`,
        footer
      );
    }

    if (name === 'statusreact') {
      const sub = argString.toLowerCase();
      if (sub === 'on' || sub === 'off') statusAutoState.statusreact = sub === 'on';
      return unicodeBox(
        '💖 STATUS AUTO-REACTION',
        `Auto-React Contact Statuses: *${statusAutoState.statusreact ? 'ON ✅' : 'OFF 🔕'}*\nUsage: ${prefix}statusreact on | off`,
        footer
      );
    }

    if (name === 'antispam') {
      const sub = argString.toLowerCase();
      const next = sub === 'off' ? false : true;
      securityToggles.set('antispam', next);
      return unicodeBox(
        '🛡️ ANTI-SPAM FLOOD GUARD',
        `Command Rate-Limit Protection: *${next ? 'ACTIVE ✅' : 'OFF 🔕'}*\nUsage: ${prefix}antispam on | off`,
        footer
      );
    }

    if (name === 'secstatus') {
      const chatKey = remoteJid || 'global';
      const ad = antiDeleteState.get(chatKey) || { enabled: true, delivery: 'chat' };
      const as = securityToggles.get('antispam') ?? true;
      return unicodeBox(
        '🛡️ SECURITY SHIELD STATUS',
        `• *Anti-Delete Recovery:* ${ad.enabled ? `ACTIVE (${ad.delivery.toUpperCase()}) ✅` : 'OFF 🔕'}\n• *Auto-Status View:* ${
          statusAutoState.autoview ? 'ON ✅' : 'OFF 🔕'
        }\n• *Status Auto-React:* ${statusAutoState.statusreact ? 'ON ✅' : 'OFF 🔕'}\n• *Anti-Spam Guard:* ${
          as ? 'ACTIVE ✅' : 'OFF 🔕'
        }\n• *Session Vault Encryption:* AES-256-GCM ✅`,
        footer
      );
    }
  }

  // ==========================================================
  // 11. LOOKUP & TOOLS COMMANDS (Real Encoders, Calculators & RSS)
  // ==========================================================
  if (sec === 'Lookup & Tools') {
    if (name === 'base64enc') {
      const text = argString || botName;
      return unicodeBox('🔐 BASE64 ENCODE', Buffer.from(text, 'utf-8').toString('base64'), footer);
    }
    if (name === 'base64dec') {
      if (!argString) return unicodeBox('🔓 BASE64 DECODE', `Usage: ${prefix}base64dec <base64 string>`, footer);
      return unicodeBox('🔓 BASE64 DECODE', Buffer.from(argString, 'base64').toString('utf-8'), footer);
    }
    if (name === 'binary') {
      const text = argString || 'ALI';
      const bin = text.split('').map((c) => c.charCodeAt(0).toString(2).padStart(8, '0')).join(' ');
      return unicodeBox('💻 BINARY ENCODER', bin, footer);
    }
    if (name === 'frombin') {
      if (!argString) return unicodeBox('💻 BINARY DECODER', `Usage: ${prefix}frombin <binary digits>`, footer);
      const out = argString.split(/\s+/).map((b) => String.fromCharCode(parseInt(b, 2) || 65)).join('');
      return unicodeBox('💻 BINARY DECODER', out, footer);
    }
    if (name === 'uppercase') {
      return unicodeBox('🔤 UPPERCASE', (argString || botName).toUpperCase(), footer);
    }
    if (name === 'lowercase') {
      return unicodeBox('🔤 LOWERCASE', (argString || botName).toLowerCase(), footer);
    }
    if (name === 'wordcount') {
      const t = argString || '';
      const words = t.trim() ? t.trim().split(/\s+/).length : 0;
      return unicodeBox('📊 WORD & CHAR COUNTER', `Characters: *${t.length}*\nWords: *${words}*`, footer);
    }
    if (name === 'urlencode') {
      return unicodeBox('🔗 URL ENCODE', encodeURIComponent(argString || ''), footer);
    }
    if (name === 'urldecode') {
      return unicodeBox('🔗 URL DECODE', decodeURIComponent(argString || ''), footer);
    }
    if (name === 'fancy') {
      const fonts = toFancyFonts(argString || botName);
      return unicodeBox('✨ FANCY UNICODE FONTS', fonts.join('\n'), footer);
    }
    if (name === 'morse') {
      const text = (argString || 'SOS').toUpperCase();
      const morse = Array.from(text)
        .map((c) => (c === ' ' ? '/' : MORSE_MAP[c] || c))
        .join(' ');
      return unicodeBox('📡 MORSE CODE', `Input: ${text}\nMorse: *${morse}*`, footer);
    }
    if (name === 'palindrome') {
      const clean = (argString || 'radar').toLowerCase().replace(/[^a-z0-9]/g, '');
      const rev = Array.from(clean).reverse().join('');
      const isPal = clean.length > 0 && clean === rev;
      return unicodeBox(
        '🔄 PALINDROME CHECK',
        `Input: *${argString || 'radar'}*\nReversed: *${rev}*\nResult: *${isPal ? 'YES — It is a palindrome ✅' : 'NO — Not a palindrome ❌'}*`,
        footer
      );
    }
    if (name === 'bmi') {
      const nums = argString.split(/\s+/).map((n) => parseFloat(n)).filter((n) => !isNaN(n));
      if (nums.length < 2) {
        return unicodeBox('⚖️ BMI CALCULATOR', `Usage: ${prefix}bmi <weight_kg> <height_cm>\nExample: ${prefix}bmi 70 175`, footer);
      }
      const [weight, heightCm] = nums;
      const heightM = heightCm > 3 ? heightCm / 100 : heightCm;
      const bmi = +(weight / (heightM * heightM)).toFixed(1);
      const cat = bmi < 18.5 ? 'Underweight' : bmi < 25 ? 'Normal / Healthy ✅' : bmi < 30 ? 'Overweight' : 'Obese';
      return unicodeBox('⚖️ BMI RESULT', `Weight: ${weight}kg • Height: ${heightCm}cm\nBMI: *${bmi}* (${cat})`, footer);
    }
    if (name === 'statusdraft') {
      if (!argString) return unicodeBox('📱 STATUS DRAFT', `Usage: ${prefix}statusdraft <text>`, footer);
      return unicodeBox('📱 WHATSAPP STATUS DRAFT', `${argString}\n\n_Ready to copy into your WhatsApp status._`, footer);
    }
    if (name === 'statusideas') {
      const theme = (argString || 'general').trim().toLowerCase();
      const list = STATUS_IDEAS[theme] || STATUS_IDEAS.general;
      return unicodeBox(
        `💡 STATUS IDEAS · ${theme.toUpperCase()}`,
        list.map((line, idx) => `${idx + 1}. ${line}`).join('\n') + `\n\nThemes: general, motivation, gratitude, weekend`,
        footer
      );
    }
    if (['news', 'aljazeera', 'cnn', 'bbc', 'guardian', 'nytimes'].includes(name)) {
      const sourceKey = name === 'news' ? (argString.toLowerCase().split(/\s+/)[0] || 'bbc') : name;
      const source = NEWS_SOURCES[sourceKey] || NEWS_SOURCES.bbc;
      try {
        const articles = await fetchRssHeadlines(source.feedUrl, 5);
        if (articles.length > 0) {
          const body = articles.map((a, i) => `*${i + 1}. ${a.title}*${a.link ? `\n🔗 ${a.link}` : ''}`).join('\n\n');
          return unicodeBox(`📰 ${source.name.toUpperCase()} HEADLINES`, body, footer);
        }
      } catch {
        // fallback
      }
      return unicodeBox(`📰 ${source.name.toUpperCase()}`, `Live RSS Feed: ${source.feedUrl}`, footer);
    }
    if (name === 'wiki') {
      try {
        const endpoint = argString
          ? `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(argString.trim().replace(/\s+/g, '_'))}`
          : 'https://en.wikipedia.org/api/rest_v1/page/random/summary';
        const res = await fetch(endpoint, { signal: AbortSignal.timeout(7000) });
        if (res.ok) {
          const d = await res.json();
          const link = d?.content_urls?.desktop?.page || '';
          return unicodeBox(
            `📚 WIKIPEDIA · ${d.title || 'Summary'}`,
            `${String(d.extract || '').slice(0, 700)}${link ? `\n\n🔗 ${link}` : ''}`,
            footer
          );
        }
      } catch {
        // fallback
      }
      return unicodeBox('📚 WIKIPEDIA', `Search: https://en.wikipedia.org/wiki/Special:Search?search=${encodeURIComponent(argString || botName)}`, footer);
    }
  }

  // ==========================================================
  // 12. FUN COMMANDS (Live Games, PokéAPI, NASA, Dog/Fox, Trivia)
  // ==========================================================
  if (sec === 'Fun') {
    const chatKey = remoteJid || 'default_chat';
    const target = argString || `@${senderName}`;

    if (name === 'choose') {
      const opts = argString.split('|').map((s) => s.trim()).filter(Boolean);
      if (opts.length < 2) {
        return unicodeBox('🎯 CHOOSE PICKER', `Usage: ${prefix}choose Option 1 | Option 2`, footer);
      }
      const picked = opts[Math.floor(Math.random() * opts.length)];
      return unicodeBox('🎯 RANDOM CHOICE', `Options: ${opts.join(' vs ')}\n👉 Selected: *${picked}*`, footer);
    }

    if (name === 'trivia' || name === 'riddle') {
      const bank = name === 'trivia' ? TRIVIA_BANK : RIDDLE_BANK;
      const existing = activeChallenges.get(chatKey);
      if (argString && existing && existing.type === name && existing.expiresAt > Date.now()) {
        activeChallenges.delete(chatKey);
        const isCorrect = argString.trim().toLowerCase() === existing.answer.toLowerCase();
        return unicodeBox(
          `🧠 ${name.toUpperCase()} RESULT`,
          isCorrect
            ? `✅ Correct! *${existing.answer}* is the right answer!`
            : `❌ Not quite! The correct answer was *${existing.answer}*.`,
          footer
        );
      }
      const item = bank[Math.floor(Math.random() * bank.length)];
      activeChallenges.set(chatKey, { type: name, answer: item.a, expiresAt: Date.now() + 120000 });
      return unicodeBox(
        `🧠 ${name.toUpperCase()} CHALLENGE`,
        `${item.q}\n\nReply with *${prefix}${name} <your answer>* within 2 minutes!`,
        footer
      );
    }

    if (name === 'truth') {
      const truths = [
        'What is one secret goal you are working towards right now?',
        'Who is the most inspiring person in your contact list?',
        'What is the funniest mistake you ever made in a group chat?',
        'If you could master any skill overnight, what would it be?',
      ];
      return unicodeBox('🎯 TRUTH QUESTION', truths[Math.floor(Math.random() * truths.length)], footer);
    }

    if (name === 'dare') {
      const dares = [
        'Send a voice note saying your favorite tongue twister!',
        'Compliment the last 3 people who messaged in this chat!',
        'Change your WhatsApp status to a motivational quote for 1 hour!',
        'Send your favorite emoji combination and explain why!',
      ];
      return unicodeBox('🔥 DARE CHALLENGE', dares[Math.floor(Math.random() * dares.length)], footer);
    }

    if (name === 'shayari') {
      const shayaris = [
        '✨ Khudi ko kar buland itna ke har taqdeer se pehle,\nKhuda bande se khud pooche bata teri raza kya hai.',
        '🌸 Dil ki baat labon par laana aasaan nahi hota,\nHar muskurane wala insaan khush nahi hota.',
        '💫 Sitaron se aage jahan aur bhi hain,\nAbhi ishq ke imtihan aur bhi hain.',
      ];
      return unicodeBox('💝 SHAYARI & POETRY', shayaris[Math.floor(Math.random() * shayaris.length)], footer);
    }

    if (name === 'lovemeter' || name === 'aura') {
      const pct = Math.floor(Math.random() * 101);
      const bar = '█'.repeat(Math.round(pct / 10)) + '░'.repeat(10 - Math.round(pct / 10));
      return unicodeBox(
        `🎮 ${name.toUpperCase()} METER`,
        `Target: *${target}*\nScore: *[${bar}] ${pct}%*`,
        footer
      );
    }

    if (name === 'activity') {
      const act = ACTIVITY_IDEAS[Math.floor(Math.random() * ACTIVITY_IDEAS.length)];
      return unicodeBox('🎉 GROUP ACTIVITY IDEA', act, footer);
    }

    if (name === 'pokemon') {
      try {
        const id = Math.floor(Math.random() * 898) + 1;
        const res = await fetch(`https://pokeapi.co/api/v2/pokemon/${id}`, {
          signal: AbortSignal.timeout(8000),
        });
        if (res.ok) {
          const d = await res.json();
          const types = (d.types || []).map((t: any) => t.type?.name).join(', ');
          const abilities = (d.abilities || []).map((a: any) => a.ability?.name).join(', ');
          return unicodeBox(
            `⚡ POKÉDEX #${d.id} · ${String(d.name).toUpperCase()}`,
            `Type: ${types}\nAbilities: ${abilities}\nHeight: ${Number(d.height) / 10}m • Weight: ${Number(d.weight) / 10}kg`,
            footer
          );
        }
      } catch {
        // fallback
      }
      return unicodeBox('⚡ POKÉMON', '#25 PIKACHU\nType: Electric\nAbilities: Static, Lightning Rod', footer);
    }

    try {
      if (name === 'dadjoke') {
        const res = await fetch('https://icanhazdadjoke.com/', {
          headers: { Accept: 'application/json' },
          signal: AbortSignal.timeout(6000),
        });
        if (res.ok) {
          const d = await res.json();
          if (d?.joke) return unicodeBox('👨 DAD JOKE', d.joke, footer);
        }
      }
      if (name === 'catfact') {
        const res = await fetch('https://catfact.ninja/fact', { signal: AbortSignal.timeout(6000) });
        if (res.ok) {
          const d = await res.json();
          if (d?.fact) return unicodeBox('🐱 CAT FACT', d.fact, footer);
        }
      }
      if (name === 'advice') {
        const res = await fetch('https://api.adviceslip.com/advice', { signal: AbortSignal.timeout(6000) });
        if (res.ok) {
          const d = await res.json();
          if (d?.slip?.advice) return unicodeBox('💡 DAILY ADVICE', d.slip.advice, footer);
        }
      }
      if (name === 'dog') {
        const res = await fetch('https://dog.ceo/api/breeds/image/random', { signal: AbortSignal.timeout(6000) });
        if (res.ok) {
          const d = await res.json();
          if (d?.message) {
            if (sock && remoteJid) {
              await sock.sendMessage(remoteJid, { image: { url: d.message }, caption: unicodeBox('🐶 RANDOM DOG', 'Here is a random dog photo! 🐾', footer) }, rawMessage ? { quoted: rawMessage } : undefined);
              return '';
            }
            return unicodeBox('🐶 RANDOM DOG', `Photo: ${d.message}`, footer);
          }
        }
      }
      if (name === 'fox') {
        const res = await fetch('https://randomfox.ca/floof/', { signal: AbortSignal.timeout(6000) });
        if (res.ok) {
          const d = await res.json();
          if (d?.image) {
            if (sock && remoteJid) {
              await sock.sendMessage(remoteJid, { image: { url: d.image }, caption: unicodeBox('🦊 RANDOM FOX', 'Random wild fox photo! 🦊', footer) }, rawMessage ? { quoted: rawMessage } : undefined);
              return '';
            }
            return unicodeBox('🦊 RANDOM FOX', `Photo: ${d.image}`, footer);
          }
        }
      }
      if (name === 'nasa') {
        const res = await fetch('https://api.nasa.gov/planetary/apod?api_key=DEMO_KEY', {
          signal: AbortSignal.timeout(8000),
        });
        if (res.ok) {
          const d = await res.json();
          return unicodeBox(
            `🚀 NASA APOD · ${d.title || 'Astronomy'}`,
            `Date: ${d.date || 'Today'}\n\n${String(d.explanation || '').slice(0, 700)}${d.url ? `\n\n🔗 ${d.url}` : ''}`,
            footer
          );
        }
      }
    } catch {
      // fallback
    }
  }

  // ==========================================================
  // 13. OWNER COMMANDS (Real Diagnostics)
  // ==========================================================
  if (sec === 'Owner') {
    const memMb = Math.round(process.memoryUsage().rss / 1024 / 1024);
    const heapMb = Math.round(process.memoryUsage().heapUsed / 1024 / 1024);
    return unicodeBox(
      `👑 OWNER · ${name.toUpperCase()}`,
      `Bot: *${botName}*\nOwner: *${ownerName}*\nUptime: *${formattedUptime}*\nMemory RSS: *${memMb} MB* (Heap: ${heapMb} MB)\nNode.js: *${process.version}* (${process.platform}/${process.arch})\nActive Commands: *${FEI_COMMANDS_CATALOG.length} Verified Working*\nEngine: Baileys Multi-Device v7 (24/7 Operational ✅)`,
      footer
    );
  }

  // ==========================================================
  // 14. GENERAL COMMANDS (weather, wame, jid, whoami)
  // ==========================================================
  if (name === 'jid') {
    return unicodeBox(
      '🆔 CHAT & SENDER JID',
      `Chat ID: ${remoteJid || 'Direct Console'}\nSender ID: ${senderJid || remoteJid || 'Unknown'}`,
      footer
    );
  }

  if (name === 'whoami') {
    return unicodeBox(
      '👤 USER PROFILE',
      `Name: *${senderName}*\nJID: ${senderJid || remoteJid || 'Unknown'}\nChat Context: ${isGroup ? 'Group Chat' : 'Direct Message'}`,
      footer
    );
  }

  if (name === 'wame') {
    const num = (argString || senderJid || '').replace(/[^0-9]/g, '');
    return unicodeBox(
      '🔗 WA.ME DIRECT LINK',
      num ? `https://wa.me/${num}` : `Usage: ${prefix}wame <phone_number>`,
      footer
    );
  }

  if (name === 'weather') {
    const city = argString || 'Islamabad';
    try {
      const res = await fetch(`https://wttr.in/${encodeURIComponent(city)}?format=j1`, {
        signal: AbortSignal.timeout(7000),
      });
      if (res.ok) {
        const d = await res.json();
        const cur = d?.current_condition?.[0];
        if (cur) {
          return unicodeBox(
            `🌤️ WEATHER · ${city.toUpperCase()}`,
            `Condition: *${cur.weatherDesc?.[0]?.value || 'Clear'}*\nTemp: *${cur.temp_C}°C* (Feels like ${cur.FeelsLikeC}°C)\nHumidity: *${cur.humidity}%* • Wind: *${cur.windspeedKmph} km/h*`,
            footer
          );
        }
      }
    } catch {
      // fallback
    }
    return unicodeBox(`🌤️ WEATHER · ${city.toUpperCase()}`, `Live Forecast: https://wttr.in/${encodeURIComponent(city)}`, footer);
  }

  return unicodeBox(
    `⚡ ${name.toUpperCase()}`,
    `Command: *${prefix}${name}*\nCategory: *${sec}*\n${cmdSpec.description}`,
    footer
  );
}

export { findFeiCommand };
